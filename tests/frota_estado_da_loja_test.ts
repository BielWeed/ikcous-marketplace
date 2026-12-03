// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo. */
/**
 * scripts/frota/estado-da-loja.mjs — o comando que decide e IMPRIME a única chamada SQL que muda o estado de uma loja
 * (plano L8, Lote 4). Todas as dependências são dublês: nenhuma rede, nenhum CLI, nenhum banco.
 *
 * O QUE ESTES TESTES MEDEM:
 *  - uso errado (ação, argumento, formato de id/ref/sha/motivo) sai 2 e não imprime SQL;
 *  - sem politica.json lojasQueNuncaDormem (ou vazia, ou com ref inválido) NADA sai, nem o --ver;
 *  - IKCOUS e Savy são recusadas em toda ação que muda, antes de qualquer leitura de rede;
 *  - --sha tem de ser a release que a produção serve (version.json no contrato); falha de rede = recusa;
 *  - --acordar roda a prontidão DAQUELA loja contra a release atual com base = a release em que ela dormiu; não pronta = os comandos de
 *    conserto dela e saída 1, sem a chamada da porta (o caso que dói: dormiu na A, a B trouxe migration nova);
 *  - a instrução impressa é UMA, com valores escapados e validade de 30 minutos pelo relógio injetado;
 *  - contextoDaRelease + prontidaoDaLoja (exportados do publicar-release.mjs) dão a prontidão de UMA loja.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  VALIDADE_MINUTOS,
  dependenciasDoComando,
  executar,
  lerEstadoLocalDaLoja,
  lerReleaseEmProducao,
  literal,
  sqlDaPorta,
  sqlDeVer,
} from "../scripts/frota/estado-da-loja.mjs";
import { SIM, criarEstadoEmArquivo } from "../scripts/frota/nova-loja.mjs";
import { REFS_NUNCA_TOCADAS } from "../scripts/frota/orquestrador/transporte-local.mjs";
import {
  arquivosEsperados,
  contextoDaRelease,
  prontidaoDaLoja,
} from "../scripts/frota/publicar-release.mjs";

const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const REF = "lojatesteaaaaaaaaaaa";
const LOJA = "loja-teste";
const SHA_A = "a".repeat(40); // a release em que a loja dormiu
const SHA_B = "b".repeat(40); // a release que a produção serve agora
const RUN_SHA = "c".repeat(40);
const TOPO = "d".repeat(40);
const IDENT = "e".repeat(64);
const AGORA = Date.parse("2026-11-26T03:00:00Z");
const M1 = "20261460000000";
const M2 = "20261470000000"; // a migration nova da release B
const LOTE_A = "99a-conferir-a-migration-nova-aplicado";
const LOTE_B = "99b-antes-a-migration-nova-ausente";
// O autor de verdade vai no motivo: o rastro do banco grava quem = session_user (postgres, pelo MCP).
const MOTIVO = "por Gabriel: assinatura vencida ha 7 dias (aviso enviado)";

const politicaBase = () => ({
  lojasSemBackendGerenciado: [],
  lojasQueNuncaDormem: [
    { ref: CAF, nome: "IKCOUS" },
    { ref: SAVY, nome: "Savy" },
  ],
  enderecosDeReserva: [
    "ickous-marketplace.vercel.app",
    "savycollection.vercel.app",
  ],
  migrationsForaDaRelease: [],
});
const canaisBase = () => ({
  ramoDaRelease: "claude/app-major-upgrade-wmc8x2",
  validadeDaEvidenciaHoras: 6,
  funcoesNaoPublicadas: [],
  provasDeObjetos: [
    { consulta: LOTE_A, versoes: [M2], ausenciaConfirmadaPor: LOTE_B },
  ],
  canais: {
    [REF]: {
      nome: "Loja Teste",
      migrations: "loja-teste",
      functions: "loja-teste",
      projetosNoMesmoBanco: [],
      functionsPublicaveis: ["criar-pagamento"],
    },
  },
});

// A release B mudou a function criar-pagamento (x = 1); na A ela era x = 0.
// conferir-frete é IGUAL nas duas (a release não a mudou); frete-novo só existe na B. Nenhuma das duas aparece na lista de functions do
// SHA a menos que o cenário peça (funcoesNoSha).
const ARVORE = {
  [SHA_A]: {
    "supabase/functions/criar-pagamento/index.ts": "export const x = 0;",
    "supabase/functions/conferir-frete/index.ts": "export const y = 2;",
    "supabase/config.toml": "",
  },
  [SHA_B]: {
    "supabase/functions/criar-pagamento/index.ts": "export const x = 1;",
    "supabase/functions/conferir-frete/index.ts": "export const y = 2;",
    "supabase/functions/frete-novo/index.ts": "export const z = 3;",
    "supabase/config.toml": "",
  },
};
const MIGRATIONS = {
  [SHA_A]: [`${M1}_a_loja_tem_estado_de_vida.sql`],
  [SHA_B]: [
    `${M1}_a_loja_tem_estado_de_vida.sql`,
    `${M2}_a_loja_muda_de_estado_so_pela_porta.sql`,
    `rollback-manual-${M2}_a_loja_muda_de_estado_so_pela_porta.sql`,
  ],
};
const pacote = () =>
  [
    ...arquivosEsperados("criar-pagamento", (c) => ARVORE[SHA_B][c] ?? null),
  ].map(([caminho, conteudo]) => ({ caminho, conteudo }));
/** A saída real do `supabase migration list` (tabela). */
const tabelaDoLedger = (versoes) =>
  [
    "   Local | Remote           | Time (UTC)            ",
    "  -------|------------------|-----------------------",
    ...versoes.map((v) => `   \` \`   | \`${v}\` | \`${v}\`      `),
    "",
  ].join("\n");

/** Dependências da prontidão (as do publicar-release.mjs), com estado ajustável por cenário. */
function depsDaRelease(ajuste = {}) {
  const estado = {
    ledger: [M1, M2],
    funcoesNoAr: [{ slug: "criar-pagamento", verify_jwt: true }],
    pacote: pacote(),
    evidencia: true,
    falhaNoLedger: null,
    falhaNasMigrations: null,
    funcoesNoSha: ["_shared", "criar-pagamento"],
    topo: TOPO,
    arvoreIgual: true,
    idadeDaEvidenciaMs: 3600 * 1000, // a conferência do banco foi criada há 1 h
    ...ajuste,
  };
  const chamadas = { migrationList: [], listarMigrationsNoSha: [] };
  return {
    chamadas,
    d: {
      listarMigrationsNoSha: async (sha) => {
        chamadas.listarMigrationsNoSha.push(sha);
        if (estado.falhaNasMigrations) throw estado.falhaNasMigrations;
        return (estado.migracoes ?? MIGRATIONS)[sha] ?? [];
      },
      listarFuncoesNoSha: async () => estado.funcoesNoSha,
      lerArquivoNoSha: (sha, caminho) => ARVORE[sha]?.[caminho] ?? null,
      topoDoRamo: async () => {
        if (estado.topo instanceof Error) throw estado.topo;
        return estado.topo;
      },
      arvoreIgual: async (x, y, caminhos) =>
        typeof estado.arvoreIgual === "function"
          ? estado.arvoreIgual(x, y, caminhos)
          : estado.arvoreIgual,
      migrationList: async (ref) => {
        chamadas.migrationList.push(ref);
        if (estado.falhaNoLedger) throw estado.falhaNoLedger;
        return tabelaDoLedger(estado.ledger);
      },
      listarFuncoes: async () => estado.funcoesNoAr,
      baixarFuncao: async () => estado.pacote,
      listarRuns: async (wf) =>
        wf === "conferir-banco-da-loja.yml" && estado.evidencia
          ? [
              {
                databaseId: 77,
                displayTitle: `conferir ${LOTE_A} em loja-teste`,
                headSha: RUN_SHA,
                createdAt: new Date(
                  AGORA - estado.idadeDaEvidenciaMs,
                ).toISOString(),
                conclusion: "success",
                status: "completed",
              },
            ]
          : [],
      logDoRun: async () =>
        `VEREDITO-CONSULTA consulta=${LOTE_A} ref=${estado.refDaProva ?? REF} sha=${RUN_SHA} linhas=4 ok_false=0 ok_nao_booleano=0\n`,
    },
  };
}

/** As dependências do comando; `lidas` conta as leituras de rede (version.json) e da prontidão. */
function deps({
  politica = politicaBase(),
  canais = canaisBase(),
  producao = SHA_B,
  release = {},
  reserva = null,
  // O que o estado local do nova-loja diz desta loja: null = loja SEM estado local (as antigas: IKCOUS, Savy, as de teste); um Error
  // = leitura que falha. `estadoLido` guarda os ids pedidos (fora de `lidas`, que vários testes comparam por inteiro).
  estadoLocal = null,
} = {}) {
  const lidas = { producao: 0, release: 0 };
  const estadoLido = [];
  const r = depsDaRelease(release);
  return {
    lidas,
    estadoLido,
    chamadas: r.chamadas,
    d: {
      politica,
      canais,
      agora: () => AGORA,
      lerEstadoNovaLoja: async (loja) => {
        estadoLido.push(loja);
        if (estadoLocal instanceof Error) throw estadoLocal;
        return estadoLocal;
      },
      lerReleaseEmProducao: async () => {
        lidas.producao++;
        if (producao instanceof Error) throw producao;
        return producao;
      },
      depsDaRelease: () => {
        lidas.release++;
        return r.d;
      },
      // A reserva da caderneta (passo --depois-de-mudar): sem dublê, qualquer uso é erro do teste.
      depsDaReserva:
        reserva?.fabrica ??
        (() => {
          throw new Error("depsDaReserva não devia ser chamado neste cenário");
        }),
    },
  };
}

const ADORMECER = [
  "--adormecer",
  "--loja",
  LOJA,
  "--ref",
  REF,
  "--sha",
  SHA_B,
  "--motivo",
  MOTIVO,
];
const ACORDAR = [
  "--acordar",
  "--loja",
  LOJA,
  "--ref",
  REF,
  "--base",
  SHA_A,
  "--sha",
  SHA_B,
  "--motivo",
  MOTIVO,
];
const ENCERRAR = [
  "--encerrar",
  "--loja",
  LOJA,
  "--ref",
  REF,
  "--sha",
  SHA_B,
  "--motivo",
  MOTIVO,
  "--confirmar",
  `ENCERRAR ${LOJA}`,
];
const VALIDO_ATE = new Date(AGORA + 30 * 60000).toISOString();
const temPorta = (r) => r.saida.some((l) => l.includes("frota_mudar_estado"));

// ---------------------------------------------------------------- uso errado (2)

for (const [nome, argv] of [
  ["sem ação", ["--loja", LOJA]],
  ["duas ações", ["--ver", "--adormecer"]],
  ["argumento desconhecido", ["--ver", "--tudo"]],
  ["opção sem valor", ["--ver", "--loja"]],
  ["opção repetida", [...ADORMECER, "--loja", LOJA]],
  ["adormecer sem motivo", ADORMECER.slice(0, -2)],
  ["acordar sem base", ACORDAR.filter((_, i) => i !== 5 && i !== 6)],
  ["encerrar sem confirmar", ENCERRAR.slice(0, -2)],
  [
    "adormecer não aceita --confirmar",
    [...ADORMECER, "--confirmar", `ENCERRAR ${LOJA}`],
  ],
  ["--ver não aceita --ref", ["--ver", "--ref", REF]],
  [
    "ref com maiúscula",
    ADORMECER.map((x) => (x === REF ? "LOJATESTEAAAAAAAAAAA" : x)),
  ],
  ["ref curto", ADORMECER.map((x) => (x === REF ? "abc" : x))],
  ["loja com espaço", ADORMECER.map((x) => (x === LOJA ? "loja teste" : x))],
  ["loja com aspas", ADORMECER.map((x) => (x === LOJA ? "a'b" : x))],
  ["sha curto", ADORMECER.map((x) => (x === SHA_B ? "b".repeat(39) : x))],
  ["sha maiúsculo", ADORMECER.map((x) => (x === SHA_B ? "B".repeat(40) : x))],
  [
    "motivo com aspas simples",
    ADORMECER.map((x) => (x === MOTIVO ? "venceu'; drop table x; --" : x)),
  ],
  ["motivo curto", ADORMECER.map((x) => (x === MOTIVO ? "ok" : x))],
  ["motivo de 201", ADORMECER.map((x) => (x === MOTIVO ? "a".repeat(201) : x))],
  [
    "motivo sem o autor",
    ADORMECER.map((x) =>
      x === MOTIVO ? "Assinatura vencida ha 7 dias (aviso enviado)" : x,
    ),
  ],
  [
    "motivo com autor vazio",
    ADORMECER.map((x) => (x === MOTIVO ? "por : assinatura vencida" : x)),
  ],
  [
    "motivo só com o autor",
    ADORMECER.map((x) => (x === MOTIVO ? "por Gabriel: " : x)),
  ],
  [
    "motivo com o autor sem os dois-pontos",
    ADORMECER.map((x) => (x === MOTIVO ? "por Gabriel assinatura vencida" : x)),
  ],
  ["--de inválido", [...ENCERRAR, "--de", "encerrada"]],
  // O `$` do fim dos formatos: um caractere a mais não pode entrar (mutantes S35 e S36 da caça 3).
  ["ref com 21 letras", ADORMECER.map((x) => (x === REF ? `${REF}x` : x))],
  ["sha com 41 hex", ADORMECER.map((x) => (x === SHA_B ? `${SHA_B}b` : x))],
  [
    "base com 41 hex",
    ACORDAR.map((x, i) => (i === 6 && x === SHA_A ? `${SHA_A}a` : x)),
  ],
]) {
  Deno.test(`uso errado (${nome}): sai 2, não imprime SQL e não lê a rede`, async () => {
    const { d, lidas } = deps();
    const r = await executar(argv, d);
    assertEquals(r.codigo, 2, r.erros.join("\n"));
    assertEquals(r.saida, []);
    assertEquals(lidas, { producao: 0, release: 0 });
  });
}

Deno.test("motivo de exatamente 200 caracteres com acento, número e pontuação permitida passa", async () => {
  const motivo = `por Gabriel: loja não pagou (2 avisos): ${"á".repeat(160)}`;
  assertEquals(motivo.length, 200);
  const { d } = deps();
  const r = await executar(
    ADORMECER.map((x) => (x === MOTIVO ? motivo : x)),
    d,
  );
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertStringIncludes(r.saida[0], `p_motivo => '${motivo}'`);
});

// ---------------------------------------------------------------- política (1, recusa TUDO)

for (const [nome, ajuste] of [
  ["sem lojasQueNuncaDormem", (p) => (p.lojasQueNuncaDormem = undefined)],
  ["lojasQueNuncaDormem vazia", (p) => (p.lojasQueNuncaDormem = [])],
  [
    "lojasQueNuncaDormem não é lista",
    (p) => (p.lojasQueNuncaDormem = { ref: CAF }),
  ],
  ["ref inválido na lista", (p) => (p.lojasQueNuncaDormem = [{ ref: "CAF" }])],
]) {
  for (const argv of [["--ver"], ADORMECER, ACORDAR, ENCERRAR]) {
    Deno.test(`política ${nome}: ${argv[0]} é recusado (1) sem SQL e sem rede`, async () => {
      const politica = politicaBase();
      ajuste(politica);
      const { d, lidas } = deps({ politica });
      const r = await executar(argv, d);
      assertEquals(r.codigo, 1);
      assertEquals(r.saida, []);
      assertStringIncludes(r.erros.join("\n"), "lojasQueNuncaDormem");
      assertEquals(lidas, { producao: 0, release: 0 });
    });
  }
}

for (const [nome, ref] of [
  ["IKCOUS", CAF],
  ["Savy", SAVY],
]) {
  for (const base of [ADORMECER, ACORDAR, ENCERRAR]) {
    Deno.test(`${nome} nunca dorme: ${base[0]} é recusado antes de qualquer leitura`, async () => {
      const { d, lidas } = deps();
      const r = await executar(
        base.map((x) => (x === REF ? ref : x)),
        d,
      );
      assertEquals(r.codigo, 1);
      assertEquals(r.saida, []);
      assertStringIncludes(r.erros.join("\n"), "nunca dorme");
      assertEquals(lidas, { producao: 0, release: 0 });
    });
  }
}

// ---------------------------------------------------------------- --ver

Deno.test("--ver: UMA instrução só de leitura, sem supabase_url nem publishable_key, 20 últimas do histórico", async () => {
  const { d, lidas } = deps();
  const r = await executar(["--ver"], d);
  assertEquals(r.codigo, 0);
  assertEquals(r.saida.length, 1);
  const sql = r.saida[0];
  assertEquals(sql, sqlDeVer(undefined));
  assert(sql.startsWith("select "), sql);
  assertEquals(sql.split(";").length, 2, "um statement só");
  assert(!/supabase_url|publishable_key|frota_segredo/.test(sql), sql);
  assert(
    !/\b(insert|update|delete|frota_mudar_estado|set_config)\b/i.test(sql),
    sql,
  );
  assertStringIncludes(sql, "limit 20");
  assertStringIncludes(
    sql,
    "from public.frota_estado_historico hi order by hi.id desc limit 20",
  );
  assertEquals(lidas, { producao: 0, release: 0 });
});

Deno.test("--ver --loja filtra as lojas e o histórico pela mesma loja (literal escapado)", async () => {
  const { d } = deps();
  const r = await executar(["--ver", "--loja", LOJA], d);
  assertEquals(r.codigo, 0);
  assertStringIncludes(r.saida[0], `where fl.id = '${LOJA}'`);
  assertStringIncludes(r.saida[0], `where hi.loja_id = '${LOJA}'`);
});

// ---------------------------------------------------------------- release em produção

Deno.test("--sha diferente da release servida em produção: recusa (1), sem SQL", async () => {
  const { d } = deps({ producao: SHA_A });
  const r = await executar(ADORMECER, d);
  assertEquals(r.codigo, 1);
  assertEquals(r.saida, []);
  assertStringIncludes(r.erros.join("\n"), SHA_A);
});

Deno.test("falha de rede ao ler a release em produção: recusa (1), nunca imprime a chamada", async () => {
  for (const argv of [ADORMECER, ACORDAR, ENCERRAR]) {
    const { d, lidas } = deps({ producao: new TypeError("fetch failed") });
    const r = await executar(argv, d);
    assertEquals(r.codigo, 1, argv[0]);
    assertEquals(r.saida, []);
    assertStringIncludes(r.erros.join("\n"), "fetch failed");
    assertEquals(
      lidas.release,
      0,
      "sem a release em produção a prontidão nem começa",
    );
  }
});

// ---------------------------------------------------------------- adormecer e encerrar

Deno.test("adormecer: UMA chamada da porta, de ativa para adormecida, sem base nem confirmação, válida por 30 minutos", async () => {
  const { d, lidas } = deps();
  const r = await executar(ADORMECER, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(VALIDADE_MINUTOS, 30);
  assertEquals(r.saida, [
    `select * from public.frota_mudar_estado(p_id => '${LOJA}', p_ref => '${REF}', p_de => 'ativa', p_para => 'adormecida', p_sha => '${SHA_B}', p_base => null, p_motivo => '${MOTIVO}', p_confirmacao => null, p_valido_ate => '${VALIDO_ATE}'::timestamptz);`,
  ]);
  assertEquals(
    lidas,
    { producao: 1, release: 0 },
    "adormecer não roda prontidão",
  );
});

Deno.test("encerrar: exige a frase exata ENCERRAR <id>; sai de adormecida por padrão e de ativa com --de ativa", async () => {
  for (const errada of [
    `ENCERRAR ${LOJA} `,
    `encerrar ${LOJA}`,
    "ENCERRAR outra-loja",
    "ENCERRAR",
  ]) {
    const { d, lidas } = deps();
    const r = await executar(
      ENCERRAR.map((x) => (x === `ENCERRAR ${LOJA}` ? errada : x)),
      d,
    );
    assertEquals(r.codigo, 1, errada);
    assertEquals(r.saida, []);
    assertEquals(lidas.producao, 0);
  }
  const { d } = deps();
  const r = await executar(ENCERRAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertStringIncludes(
    r.saida[0],
    "p_de => 'adormecida', p_para => 'encerrada'",
  );
  assertStringIncludes(r.saida[0], `p_confirmacao => 'ENCERRAR ${LOJA}'`);
  assertStringIncludes(r.saida[0], "p_base => null");
  const r2 = await executar([...ENCERRAR, "--de", "ativa"], deps().d);
  assertEquals(r2.codigo, 0);
  assertStringIncludes(r2.saida[0], "p_de => 'ativa', p_para => 'encerrada'");
});

// ---------------------------------------------------------------- acordar

Deno.test("acordar loja PRONTA (ledger com a migration nova e prova fresca): UMA chamada da porta com a base; prontidão lida com a base", async () => {
  const { d, lidas, chamadas } = deps();
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, [
    `select * from public.frota_mudar_estado(p_id => '${LOJA}', p_ref => '${REF}', p_de => 'adormecida', p_para => 'ativa', p_sha => '${SHA_B}', p_base => '${SHA_A}', p_motivo => '${MOTIVO}', p_confirmacao => null, p_valido_ate => '${VALIDO_ATE}'::timestamptz);`,
  ]);
  assertEquals(lidas, { producao: 1, release: 1 });
  assertEquals(chamadas.migrationList, [REF], "o ledger DESTA loja foi lido");
  assert(
    chamadas.listarMigrationsNoSha.includes(SHA_A),
    "a base é a release em que a loja dormiu",
  );
});

Deno.test("O CASO QUE DÓI: a loja dormiu na release A, a B trouxe migration nova, o banco dela não tem — NÃO acorda; imprime só o conserto DELA", async () => {
  const { d } = deps({ release: { ledger: [M1], evidencia: false } });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1);
  assert(!temPorta(r), r.saida.join("\n"));
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "NÃO PRONTA");
  assertStringIncludes(erros, M2);
  const cmds = r.saida.filter((l) => l.startsWith("gh "));
  assert(cmds.length >= 1, r.saida.join("\n"));
  for (const c of cmds) {
    assertStringIncludes(c, '-f "projeto=loja-teste"');
    assertStringIncludes(c, `-f "expected_sha=${TOPO}"`);
  }
  assert(
    !r.saida.join("\n").includes("ikcous-publicada") &&
      !r.saida.join("\n").includes("savy"),
    "nenhum comando de outra loja",
  );
});

Deno.test("acordar com a migration no ledger mas SEM prova fresca de objetos: não acorda", async () => {
  const { d } = deps({ release: { evidencia: false } });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1);
  assert(!temPorta(r));
  assertStringIncludes(r.saida.join("\n"), `consulta=${LOTE_A}`);
});

Deno.test("acordar com function da release velha no ar: não acorda e pede a publicação da function", async () => {
  const velho = pacote().map((a) => ({
    ...a,
    conteudo: "export const x = 0;",
  }));
  const { d } = deps({ release: { pacote: velho } });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1);
  assert(!temPorta(r));
  assertStringIncludes(r.erros.join("\n"), "function criar-pagamento");
  assertStringIncludes(r.saida.join("\n"), "publicar-functions.yml");
});

// Function que FALTA na loja e que a release NÃO mudou (DERIVA_ANTIGA com `ausente`): não impede o acordar, mas o comando de publicá-la
// sai — antes ela ficava sem comando para sempre, porque o conserto só era impresso para loja NÃO pronta. O comando vai no AVISO (stderr):
// o stdout continua sendo UMA instrução só, a que se roda pelo MCP.
const CMD_FRETE = `gh workflow run publicar-functions.yml --ref "claude/app-major-upgrade-wmc8x2" -f "projeto=loja-teste" -f "functions=conferir-frete" -f "expected_sha=${TOPO}"`;
const SQL_ACORDAR = `select * from public.frota_mudar_estado(p_id => '${LOJA}', p_ref => '${REF}', p_de => 'adormecida', p_para => 'ativa', p_sha => '${SHA_B}', p_base => '${SHA_A}', p_motivo => '${MOTIVO}', p_confirmacao => null, p_valido_ate => '${VALIDO_ATE}'::timestamptz);`;
const comFreteNoSha = {
  funcoesNoSha: ["_shared", "criar-pagamento", "conferir-frete"],
};
const canaisQuePublicamFrete = () => {
  const canais = canaisBase();
  canais.canais[REF].functionsPublicaveis = [
    "criar-pagamento",
    "conferir-frete",
  ];
  return canais;
};
const ghDe = (linhas) => linhas.filter((l) => l.startsWith("gh "));

Deno.test("acordar loja PRONTA sem uma function que a release não mudou (publicável): acorda, e o aviso traz o comando de publicá-la", async () => {
  const { d } = deps({
    canais: canaisQuePublicamFrete(),
    release: comFreteNoSha,
  });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  // o stdout é SÓ a instrução da porta: nenhum gh misturado ao SQL que vai ao MCP
  assertEquals(r.saida, [SQL_ACORDAR]);
  assertEquals(ghDe(r.erros), [CMD_FRETE]);
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "conferir-frete");
  assertStringIncludes(erros, "não impedem o acordar");
  assertStringIncludes(erros, "Para publicá-las");
  assert(!erros.includes("NÃO PRONTA"), erros);
});

Deno.test("acordar loja PRONTA sem uma function inalterada que o canal NÃO publica: acorda, sem comando gh, e o aviso diz por quê sem prometer comando", async () => {
  const { d } = deps({ release: comFreteNoSha });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, [SQL_ACORDAR]);
  assertEquals(ghDe(r.erros), []);
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "functions conferir-frete faltam nesta loja");
  assert(!erros.includes("Para publicá-las"), erros);
  assertStringIncludes(erros, "Nenhuma tem comando de publicar daqui");
});

Deno.test("acordar loja PRONTA sem function inalterada, mas com o topo ilegível ou com functions diferentes da release: acorda, NENHUM comando gh", async () => {
  for (const [nome, ajuste, trecho] of [
    // sem migration nova na release (A = B no banco): nenhuma prova pede o topo, e a loja fica pronta com ele ilegível
    [
      "topo ilegível",
      {
        topo: new Error("git falhou"),
        migracoes: { [SHA_A]: MIGRATIONS[SHA_B], [SHA_B]: MIGRATIONS[SHA_B] },
      },
      "não foi lido",
    ],
    // só as functions do topo diferem (o banco e as provas continuam iguais)
    [
      "topo com outras functions",
      {
        arvoreIgual: (_x, _y, caminhos) =>
          !caminhos.includes("supabase/functions"),
      },
      "nenhum comando de functions",
    ],
  ]) {
    const { d } = deps({
      canais: canaisQuePublicamFrete(),
      release: { ...comFreteNoSha, ...ajuste },
    });
    const r = await executar(ACORDAR, d);
    assertEquals(r.codigo, 0, `${nome}: ${r.erros.join("\n")}`);
    assertEquals(r.saida, [SQL_ACORDAR], nome);
    assertEquals(ghDe(r.erros), [], nome);
    assertStringIncludes(r.erros.join("\n"), trecho, nome);
    assert(!r.erros.join("\n").includes("Para publicá-las"), nome);
  }
});

Deno.test("acordar: function PRESENTE com deriva antiga (conteúdo velho que a release não mudou) continua sem aviso e sem comando", async () => {
  // conferir-frete no ar, com o pacote de criar-pagamento (diferente, mas nada que a release mudou)
  const { d: dPresente } = deps({
    canais: canaisQuePublicamFrete(),
    release: {
      ...comFreteNoSha,
      funcoesNoAr: [
        { slug: "criar-pagamento", verify_jwt: true },
        { slug: "conferir-frete", verify_jwt: true },
      ],
    },
  });
  const r = await executar(ACORDAR, dPresente);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, [SQL_ACORDAR]);
  assertEquals(ghDe(r.erros), []);
  assert(!r.erros.join("\n").includes("conferir-frete"), r.erros.join("\n"));
  // controle do mesmo cenário com a function AUSENTE: o aviso existe
  const { d: dAusente } = deps({
    canais: canaisQuePublicamFrete(),
    release: comFreteNoSha,
  });
  const ausente = await executar(ACORDAR, dAusente);
  assertEquals(ghDe(ausente.erros), [CMD_FRETE]);
});

Deno.test("acordar sem uma function que a release CRIOU (mudou): não acorda, e o comando de publicá-la vai com o conserto", async () => {
  const canais = canaisBase();
  canais.canais[REF].functionsPublicaveis = ["criar-pagamento", "frete-novo"];
  const { d } = deps({
    canais,
    release: { funcoesNoSha: ["_shared", "criar-pagamento", "frete-novo"] },
  });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1);
  assert(!temPorta(r), r.saida.join("\n"));
  assertStringIncludes(r.erros.join("\n"), "function frete-novo");
  assertStringIncludes(r.saida.join("\n"), '-f "functions=frete-novo"');
});

Deno.test("acordar com falha de rede na prontidão (ledger ilegível ou árvore da release ilegível): recusa, sem a chamada", async () => {
  for (const release of [
    { falhaNoLedger: new Error("ECONNRESET") },
    { falhaNasMigrations: new Error("git falhou") },
  ]) {
    const { d } = deps({ release });
    const r = await executar(ACORDAR, d);
    assertEquals(r.codigo, 1, JSON.stringify(Object.keys(release)));
    assert(!temPorta(r));
  }
});

Deno.test("acordar loja SEM canal de backend: recusa (não há como conferir nem consertar o banco dela)", async () => {
  const canais = canaisBase();
  delete canais.canais[REF];
  const { d, lidas } = deps({ canais });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1);
  assert(!temPorta(r));
  assertStringIncludes(r.erros.join("\n"), "canal de backend");
  assertEquals(lidas.release, 0);
});

Deno.test("NUNCA PÔR PARA DORMIR O QUE NÃO SE ACORDA: adormecer e encerrar loja SEM canal de backend são recusados com a MESMA razão do acordar, antes de qualquer leitura", async () => {
  const semCanal = () => {
    const canais = canaisBase();
    delete canais.canais[REF];
    return canais;
  };
  const doAcordar = await executar(ACORDAR, deps({ canais: semCanal() }).d);
  const razao = doAcordar.erros.find((l) => l.includes("canal de backend"));
  assert(razao, doAcordar.erros.join("\n"));
  for (const argv of [ADORMECER, ENCERRAR, [...ENCERRAR, "--de", "ativa"]]) {
    const { d, lidas } = deps({ canais: semCanal() });
    const r = await executar(argv, d);
    assertEquals(r.codigo, 1, `${argv[0]}: ${r.erros.join("\n")}`);
    assert(!temPorta(r), r.saida.join("\n"));
    assertEquals(r.saida, []);
    assertEquals(r.erros, [razao], argv[0]);
    assertEquals(lidas, { producao: 0, release: 0 }, argv[0]);
  }
});

Deno.test("loja em lojasSemBackendGerenciado (só front) dorme e acorda sem canal, como no publicar-release", async () => {
  const canais = canaisBase();
  delete canais.canais[REF];
  const politica = politicaBase();
  politica.lojasSemBackendGerenciado = [{ ref: REF, nome: "só front" }];
  for (const argv of [ADORMECER, ENCERRAR, ACORDAR]) {
    const { d, lidas } = deps({ canais, politica });
    const r = await executar(argv, d);
    assertEquals(r.codigo, 0, `${argv[0]}: ${r.erros.join("\n")}`);
    assert(temPorta(r));
    assertEquals(lidas.release, 0, argv[0]);
  }
});

Deno.test("motivo sem o autor: o erro diz o formato (por <nome>: ...) e por quê (o banco grava quem = postgres)", async () => {
  const { d } = deps();
  const r = await executar(
    ADORMECER.map((x) => (x === MOTIVO ? "Assinatura vencida" : x)),
    d,
  );
  assertEquals(r.codigo, 2);
  const erro = r.erros.join("\n");
  assertStringIncludes(erro, '"por <nome>: <motivo>"');
  assertStringIncludes(erro, "postgres");
});

Deno.test("reabrir encerrada: só com REABRIR <id> exato; sem ele o comando acorda de adormecida (a porta recusa se estiver encerrada)", async () => {
  const { d } = deps();
  const errado = await executar(
    [...ACORDAR, "--confirmar", "REABRIR outra"],
    d,
  );
  assertEquals(errado.codigo, 1);
  assertEquals(errado.saida, []);
  const certo = await executar(
    [...ACORDAR, "--confirmar", `REABRIR ${LOJA}`],
    deps().d,
  );
  assertEquals(certo.codigo, 0, certo.erros.join("\n"));
  assertStringIncludes(
    certo.saida[0],
    "p_de => 'encerrada', p_para => 'ativa'",
  );
  assertStringIncludes(certo.saida[0], `p_confirmacao => 'REABRIR ${LOJA}'`);
  assertStringIncludes(certo.saida[0], `p_base => '${SHA_A}'`);
});

// ---------------------------------------------------------------- depois de acordar (a corrida com a publicação)
// 10:00 a instrução de acordar sai para a release A (pronta); 10:10 a frota publica a B com migration nova; 10:20 alguém roda a
// instrução das 10:00: a porta aceita (ela não sabe qual release está no ar) e a loja volta servindo a B com o banco pronto só para a A.

const DEPOIS = [
  "--depois-de-acordar",
  "--loja",
  LOJA,
  "--ref",
  REF,
  "--sha",
  SHA_A,
  "--base",
  SHA_A,
];

Deno.test("acordar: a mensagem da instrução manda rodar o --depois-de-acordar com os argumentos exatos, como passo obrigatório", async () => {
  const { d } = deps();
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  const msg = r.erros.find((l) => l.startsWith("Instrução válida até"));
  assert(msg, r.erros.join("\n"));
  assertStringIncludes(msg, "OBRIGATÓRIO");
  assertStringIncludes(
    msg,
    `node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja ${LOJA} --ref ${REF} --sha ${SHA_B} --base ${SHA_A}`,
  );
  // adormecer não acorda nada: sem o passo pós-acordar
  const ad = await executar(ADORMECER, deps().d);
  assert(!ad.erros.join("\n").includes("--depois-de-acordar"));
});

Deno.test("depois de acordar, release igual à da instrução: OK (0), a prontidão da impressão vale e nada mais é lido", async () => {
  const { d, lidas } = deps({ producao: SHA_A });
  const r = await executar(DEPOIS, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, []);
  assertStringIncludes(r.erros.join("\n"), "OK");
  assertEquals(lidas, { producao: 1, release: 0 });
});

Deno.test("depois de acordar, a release MUDOU e a loja está pronta para a nova: OK (0) com aviso; prontidão lida contra a release ATUAL", async () => {
  const { d, lidas, chamadas } = deps({ producao: SHA_B });
  const r = await executar(DEPOIS, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assert(!temPorta(r), r.saida.join("\n"));
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "AVISO");
  assertStringIncludes(erros, SHA_B);
  assertEquals(lidas, { producao: 1, release: 1 });
  assertEquals(chamadas.migrationList, [REF]);
  assert(
    chamadas.listarMigrationsNoSha.includes(SHA_B),
    "a prontidão é para a release que está no ar agora",
  );
});

Deno.test("O CASO QUE DÓI: depois de acordar a release mudou (B trouxe migration nova) e o banco não tem: CRÍTICO, saída 1, conserto DELA e o adormecer de volta", async () => {
  const { d } = deps({
    producao: SHA_B,
    release: { ledger: [M1], evidencia: false },
  });
  const r = await executar(DEPOIS, d);
  assertEquals(r.codigo, 1);
  assert(!temPorta(r), r.saida.join("\n"));
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "CRÍTICO");
  assertStringIncludes(erros, "no ar");
  assertStringIncludes(erros, M2);
  assertStringIncludes(
    erros,
    `node scripts/frota/estado-da-loja.mjs --adormecer --loja ${LOJA} --ref ${REF} --sha ${SHA_B}`,
  );
  const cmds = r.saida.filter((l) => l.startsWith("gh "));
  assert(cmds.length >= 1, r.saida.join("\n"));
  for (const c of cmds) assertStringIncludes(c, '-f "projeto=loja-teste"');
  // A loja JÁ está no ar: nada do texto do --acordar ("não acorda", "nada foi impresso").
  assertStringIncludes(erros, "JÁ está no ar");
  assert(!erros.includes("Nada foi impresso"), erros);
  assert(!erros.includes("não acorda"), erros);
});

Deno.test("depois de acordar, prontidão ilegível (ledger ou árvore da release) com a release mudada: falha (1), nunca OK, com o texto de quem JÁ está no ar", async () => {
  for (const release of [
    { falhaNoLedger: new Error("ECONNRESET") },
    { falhaNasMigrations: new Error("git falhou") },
  ]) {
    const { d } = deps({ producao: SHA_B, release });
    const r = await executar(DEPOIS, d);
    const nome = JSON.stringify(Object.keys(release));
    assertEquals(r.codigo, 1, nome);
    const erros = r.erros.join("\n");
    assertStringIncludes(erros, "CRÍTICO");
    assert(!/^OK/m.test(erros), erros);
    assertStringIncludes(erros, "JÁ está no ar");
    assert(!erros.includes("sem ela a loja não acorda"), erros);
    assert(!erros.includes("Nada foi impresso"), erros);
  }
});

Deno.test("depois de acordar, produção ilegível: falha (1), nunca OK, e a prontidão nem começa", async () => {
  const { d, lidas } = deps({ producao: new TypeError("fetch failed") });
  const r = await executar(DEPOIS, d);
  assertEquals(r.codigo, 1);
  assertEquals(r.saida, []);
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "fetch failed");
  assertStringIncludes(erros, "CRÍTICO");
  assertEquals(lidas.release, 0);
});

Deno.test("depois de acordar: uso errado (sem --base, sem --sha, com --motivo) sai 2 sem ler a rede", async () => {
  for (const argv of [
    DEPOIS.slice(0, -2),
    DEPOIS.filter((_, i) => i !== 5 && i !== 6),
    [...DEPOIS, "--motivo", MOTIVO],
  ]) {
    const { d, lidas } = deps();
    const r = await executar(argv, d);
    assertEquals(r.codigo, 2, argv.join(" "));
    assertEquals(lidas, { producao: 0, release: 0 });
  }
});

// ---------------------------------------------------------------- peças

Deno.test("literal: dobra a aspa simples, null vira null e caractere nulo é recusado", () => {
  assertEquals(literal("d'Ávila"), "'d''Ávila'");
  assertEquals(literal(null), "null");
  assertEquals(literal(undefined), "null");
  let erro = null;
  try {
    literal("a\0b");
  } catch (e) {
    erro = e;
  }
  assert(erro, "caractere nulo recusado");
  // Mesmo que um valor com aspas escapasse da validação, a instrução continua sendo UMA chamada.
  const sql = sqlDaPorta({
    loja: "x');drop table t;--",
    ref: REF,
    de: "ativa",
    para: "adormecida",
    sha: SHA_B,
    base: null,
    motivo: "m",
    confirmacao: null,
    validoAte: VALIDO_ATE,
  });
  assertStringIncludes(sql, "p_id => 'x'');drop table t;--'");
});

Deno.test("lerReleaseEmProducao: version.json de TODOS os endereços, no contrato e iguais; fora disso lança", async () => {
  const versao = (sha, extra = {}) =>
    JSON.stringify({
      version: `1.5.240-sha.${sha.slice(0, 7)}-identity.${IDENT}`,
      codeVersion: "1.5.240",
      codeSha: sha,
      identityRevision: IDENT,
      source: "database",
      promotable: true,
      ...extra,
    });
  const pedidos = [];
  const fetchDe = (porDominio) => async (url, init) => {
    pedidos.push({ url, init });
    const host = new URL(url).hostname;
    const r = porDominio[host];
    if (r instanceof Error) throw r;
    return new Response(r.corpo, { status: r.status ?? 200 });
  };
  const p = politicaBase();
  const ok = {
    "ickous-marketplace.vercel.app": { corpo: versao(SHA_B) },
    "savycollection.vercel.app": { corpo: versao(SHA_B) },
  };
  assertEquals(
    await lerReleaseEmProducao(p, { fetchImpl: fetchDe(ok), agora: AGORA }),
    SHA_B,
  );
  assertEquals(pedidos.length, 2);
  for (const x of pedidos) {
    assertEquals(x.init.cache, "no-store");
    assertEquals(x.init.redirect, "manual");
    assertStringIncludes(x.url, "/version.json?t=");
  }
  for (const [nome, porDominio] of [
    [
      "releases diferentes",
      { ...ok, "savycollection.vercel.app": { corpo: versao(SHA_A) } },
    ],
    [
      "HTTP 503",
      { ...ok, "savycollection.vercel.app": { corpo: "x", status: 503 } },
    ],
    ["não é JSON", { ...ok, "savycollection.vercel.app": { corpo: "<html>" } }],
    [
      "fora do contrato",
      {
        ...ok,
        "savycollection.vercel.app": {
          corpo: versao(SHA_B, { promotable: "true" }),
        },
      },
    ],
    [
      "rede",
      { ...ok, "savycollection.vercel.app": new TypeError("fetch failed") },
    ],
  ])
    await assertRejects(
      () =>
        lerReleaseEmProducao(p, {
          fetchImpl: fetchDe(porDominio),
          agora: AGORA,
        }),
      Error,
      undefined,
      nome,
    );
  await assertRejects(() =>
    lerReleaseEmProducao(
      { ...p, enderecosDeReserva: [] },
      { fetchImpl: fetchDe(ok) },
    ),
  );
});

// ---------------------------------------------------------------- prontidão de UMA loja (exportada do publicar-release)

Deno.test("contextoDaRelease + prontidaoDaLoja: UMA loja pronta não tem problema; com o ledger sem a migration nova, falta ela e o lote pede prova", async () => {
  const canais = canaisBase();
  const politica = politicaBase();
  const loja = {
    ref: REF,
    titulo: "Loja Teste",
    dominios: [],
    shasServidos: [SHA_A],
  };
  for (const [nome, ajuste, esperaPronta] of [
    ["pronta", {}, true],
    ["sem a migration nova", { ledger: [M1], evidencia: false }, false],
  ]) {
    const { d } = depsDaRelease(ajuste);
    const ctx = await contextoDaRelease({
      sha: SHA_B,
      politica,
      canais,
      deps: d,
    });
    assertEquals(ctx.requeridas, [M1, M2], nome);
    assertEquals(ctx.topo, TOPO);
    assertEquals(ctx.problemas, []);
    assertEquals(
      ctx.ctxConserto.nomesPorVersao.get(M2),
      `${M2}_a_loja_muda_de_estado_so_pela_porta.sql`,
    );
    const pront = await prontidaoDaLoja(loja, canais.canais[REF], {
      sha: SHA_B,
      deps: d,
      requeridas: ctx.requeridas,
      funcoesDoSha: ctx.funcoesDoSha,
      verifyJwt: ctx.verifyJwt,
      canais,
      agora: AGORA,
      topo: ctx.topo,
    });
    assertEquals(
      pront.problemas.length === 0,
      esperaPronta,
      `${nome}: ${pront.problemas.join("; ")}`,
    );
    assertEquals(pront.faltamMigrations, esperaPronta ? [] : [M2], nome);
    assertEquals(
      pront.funcoes.map((f) => f.estado),
      ["EM_DIA"],
      nome,
    );
  }
});

/** A prontidão de UMA loja com `extra` no ctx; conta as leituras das functions. */
async function prontidaoCom(ajuste, extra = {}) {
  const canais = canaisBase();
  const { d } = depsDaRelease(ajuste);
  const ctx = await contextoDaRelease({
    sha: SHA_B,
    politica: politicaBase(),
    canais,
    deps: d,
  });
  // as leituras das functions contam só DEPOIS do contexto da release (que lê o config.toml)
  const lidasDeFunctions = { listarFuncoes: 0, baixarFuncao: 0, arquivo: 0 };
  const listar = d.listarFuncoes;
  d.listarFuncoes = async (...a) => {
    lidasDeFunctions.listarFuncoes++;
    if (ajuste.falhaNasFuncoes) throw ajuste.falhaNasFuncoes;
    return listar(...a);
  };
  const baixar = d.baixarFuncao;
  d.baixarFuncao = async (...a) => {
    lidasDeFunctions.baixarFuncao++;
    return baixar(...a);
  };
  const lerArquivo = d.lerArquivoNoSha;
  d.lerArquivoNoSha = (...a) => {
    lidasDeFunctions.arquivo++;
    return lerArquivo(...a);
  };
  const loja = {
    ref: REF,
    titulo: "Loja Teste",
    dominios: [],
    shasServidos: [SHA_A],
  };
  const pront = await prontidaoDaLoja(loja, canais.canais[REF], {
    sha: SHA_B,
    deps: d,
    requeridas: ctx.requeridas,
    funcoesDoSha: ctx.funcoesDoSha,
    verifyJwt: ctx.verifyJwt,
    canais,
    agora: AGORA,
    topo: ctx.topo,
    ...extra,
  });
  return { pront, lidasDeFunctions };
}

Deno.test("prontidaoDaLoja {partes:['banco']}: o banco sai IGUAL ao padrão, sem nenhuma leitura de functions, e a resposta diz que só o banco foi lido", async () => {
  for (const [nome, ajuste] of [
    ["pronta", {}],
    ["sem a migration nova", { ledger: [M1], evidencia: false }],
    ["ledger ilegível", { falhaNoLedger: new Error("rede caiu") }],
    // functions que não listam: no padrão é problema; só do banco, não é lida
    ["functions fora", { falhaNasFuncoes: new Error("cli caiu") }],
  ]) {
    const padrao = await prontidaoCom(ajuste);
    const soBanco = await prontidaoCom(ajuste, { partes: ["banco"] });
    assertEquals(
      soBanco.lidasDeFunctions,
      { listarFuncoes: 0, baixarFuncao: 0, arquivo: 0 },
      nome,
    );
    assert(padrao.lidasDeFunctions.listarFuncoes > 0, nome);
    const { funcoes, problemas, falhasDeLeitura, partes, ...banco } =
      soBanco.pront;
    const {
      funcoes: fPadrao,
      problemas: pPadrao,
      falhasDeLeitura: flPadrao,
      ...bancoPadrao
    } = padrao.pront;
    assertEquals(banco, bancoPadrao, nome);
    assertEquals(partes, ["banco"], nome);
    assertEquals(funcoes, [], nome);
    // os problemas e falhas de leitura do banco são os mesmos, na mesma ordem; só os de functions somem
    assertEquals(
      problemas,
      pPadrao.filter((p) => !p.startsWith("functions não listadas")),
      nome,
    );
    assertEquals(
      falhasDeLeitura,
      flPadrao.filter((p) => !p.startsWith("functions não listadas")),
      nome,
    );
    assert(fPadrao.length > 0 || pPadrao.length > problemas.length, nome);
  }
});

Deno.test("prontidaoDaLoja: sem `partes` a resposta é a de sempre (sem o campo partes); com as duas partes, o mesmo conteúdo", async () => {
  const padrao = await prontidaoCom({ ledger: [M1], evidencia: false });
  assertEquals(Object.hasOwn(padrao.pront, "partes"), false);
  const duas = await prontidaoCom(
    { ledger: [M1], evidencia: false },
    { partes: ["functions", "banco"] },
  );
  const { partes, ...resto } = duas.pront;
  assertEquals(partes, ["banco", "functions"]);
  assertEquals(resto, padrao.pront);
});

Deno.test("prontidaoDaLoja: `partes` errada é recusada antes de qualquer leitura (vazia, só functions, desconhecida, repetida, não lista)", async () => {
  for (const partes of [
    [],
    ["functions"],
    ["front"],
    ["banco", "banco"],
    "banco",
    null,
  ]) {
    const { d } = depsDaRelease();
    let leituras = 0;
    for (const k of ["migrationList", "listarMigrationsNoSha", "listarFuncoes"])
      d[k] = async () => {
        leituras++;
        return [];
      };
    await assertRejects(
      () =>
        prontidaoDaLoja(
          { ref: REF, titulo: "x", dominios: [], shasServidos: [SHA_A] },
          canaisBase().canais[REF],
          {
            sha: SHA_B,
            deps: d,
            requeridas: [M1, M2],
            funcoesDoSha: [],
            verifyJwt: {},
            canais: canaisBase(),
            agora: AGORA,
            topo: TOPO,
            partes,
          },
        ),
      Error,
      "partes",
    );
    assertEquals(leituras, 0, JSON.stringify(partes));
  }
});

Deno.test("contextoDaRelease: topo ilegível vira problema (não exceção) e desliga as comparações de árvore", async () => {
  const { d } = depsDaRelease();
  d.topoDoRamo = async () => "nao-e-sha";
  const ctx = await contextoDaRelease({
    sha: SHA_B,
    politica: politicaBase(),
    canais: canaisBase(),
    deps: d,
  });
  assertEquals(ctx.topo, null);
  assertEquals(ctx.topoBancoIgual, false);
  assertEquals(ctx.topoFunctionsIgual, false);
  assertEquals(ctx.problemas.length, 1);
  assertStringIncludes(ctx.problemas[0].motivo, "não lido");
});

// ---------------------------------------------------------------- T10: o portão vê o frota.yml
// O portão de acordar/--depois-de-acordar lê as fichas "a" da loja. Sem `frota: { sha }` ele não vê o apply feito por dentro do
// frota.yml e trata prova antiga como fresca (FALHA ABERTA): a montagem das dependências tem de levar o SHA da release.

Deno.test("T10: o --acordar pede as dependências da release PASSANDO o --sha dela (a que a prova vale)", async () => {
  const pedidos = [];
  const { d } = deps();
  const original = d.depsDaRelease;
  d.depsDaRelease = (...args) => {
    pedidos.push(args);
    return original(...args);
  };
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(pedidos, [[SHA_B]]);
  // e o --depois-de-acordar também: a prova vale para a release que a produção serve AGORA (aqui a B, diferente da instrução A)
  pedidos.length = 0;
  await executar(DEPOIS, d);
  assertEquals(pedidos, [[SHA_B]]);
});

Deno.test("T10: dependenciasDoComando monta o portão COM `frota: { sha }` — sem isso o portão não enxerga apply do frota.yml", () => {
  const montagens = [];
  const portao = { marca: "portao" };
  const dc = dependenciasDoComando({
    fabricarPortao: (opcoes) => {
      montagens.push(opcoes);
      return portao;
    },
  });
  assertEquals(montagens, [], "nada é montado antes de pedir (o --ver não lê)");
  assertEquals(dc.depsDaRelease(SHA_B), portao);
  assertEquals(montagens, [{ frota: { sha: SHA_B } }]);
});

Deno.test("T10: depsDaRelease sem sha válido LANÇA (nunca monta portão cego ao frota.yml) e a prontidão vira RECUSADO", async () => {
  // a montagem real (sem dublê) recusa sha torto: dependenciasReais({ frota }) pede os 40 hex
  const real = dependenciasDoComando();
  for (const sha of [undefined, null, "abc", SHA_B.toUpperCase()])
    assertThrows(() => real.depsDaRelease(sha), Error, "sha");
  // montar o portão falhou: a loja não acorda, e nada é impresso para o banco
  const { d } = deps();
  d.depsDaRelease = () => {
    throw new Error("portão sem sha");
  };
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1);
  assertStringIncludes(r.erros.join("\n"), "RECUSADO");
  assertEquals(r.saida.length, 0);
});

// ---------------------------------------------------------------- caça de mutantes 3 (02/12): o que ficou sem guarda

Deno.test("encerrar com --de adormecida (o padrão dito por extenso) é aceito e imprime a mesma transição (mutante S34)", async () => {
  const r = await executar([...ENCERRAR, "--de", "adormecida"], deps().d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertStringIncludes(
    r.saida[0],
    "p_de => 'adormecida', p_para => 'encerrada'",
  );
});

const HORA = 3600 * 1000;

Deno.test("S22: --acordar com a única conferência do banco VENCIDA (7 h, validade 6 h) NÃO acorda: NÃO PRONTA, sem a chamada da porta", async () => {
  // O banco da loja tem a migration (ledger) mas a prova dos objetos dela é velha: sem prova fresca a loja que paga não reabre.
  const { d } = deps({ release: { idadeDaEvidenciaMs: 7 * HORA } });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assert(!temPorta(r), r.saida.join("\n"));
  assertStringIncludes(r.erros.join("\n"), "NÃO PRONTA");
  assertStringIncludes(r.erros.join("\n"), "nas últimas 6 h");
});

Deno.test("S22: a prova é medida pelo relógio INJETADO de agora: conferência de 1 h que envelhece (relógio 6 h depois) deixa de valer", async () => {
  const fresca = deps();
  assertEquals(
    (await executar(ACORDAR, fresca.d)).codigo,
    0,
    "controle: a de 1 h vale",
  );
  // 5 h de idade (dentro das 6 h): ainda vale — o teste não passa só porque tudo é recusado
  const quase = deps({ release: { idadeDaEvidenciaMs: 5 * HORA } });
  const rQuase = await executar(ACORDAR, quase.d);
  assertEquals(rQuase.codigo, 0, rQuase.erros.join("\n"));
  assertEquals(rQuase.saida, [SQL_ACORDAR]);
  // o mesmo run (1 h), com o relógio andando 6 h: 7 h de idade, vencida
  const velha = deps();
  velha.d.agora = () => AGORA + 6 * HORA;
  const rVelha = await executar(ACORDAR, velha.d);
  assertEquals(rVelha.codigo, 1, rVelha.erros.join("\n"));
  assert(!temPorta(rVelha), rVelha.saida.join("\n"));
  assertStringIncludes(rVelha.erros.join("\n"), "NÃO PRONTA");
});

Deno.test("S22: --depois-de-acordar também usa o relógio de agora: prova vencida com a release mudada é CRÍTICO (1), nunca OK", async () => {
  const { d } = deps({
    producao: SHA_B,
    release: { idadeDaEvidenciaMs: 7 * HORA },
  });
  const r = await executar(DEPOIS, d);
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assertStringIncludes(r.erros.join("\n"), "CRÍTICO");
  assert(!/^OK/m.test(r.erros.join("\n")), r.erros.join("\n"));
});

Deno.test("S18: a lista lojasSemBackendGerenciado com OUTRO ref não torna esta loja 'só front': o --acordar roda a prontidão e recusa banco sem a migration", async () => {
  const OUTRA = "outralojaaaaaaaaaaaa";
  assertEquals(OUTRA.length, 20);
  const politica = politicaBase();
  politica.lojasSemBackendGerenciado = [
    { ref: OUTRA, nome: "só front, outra loja" },
  ];
  // o banco desta loja NÃO tem a migration da release B e não há prova: se a prontidão for pulada, a loja que paga acordaria
  const { d, lidas, chamadas } = deps({
    politica,
    release: { ledger: [M1], evidencia: false },
  });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assert(!temPorta(r), r.saida.join("\n"));
  assertStringIncludes(r.erros.join("\n"), "NÃO PRONTA");
  assertStringIncludes(r.erros.join("\n"), M2);
  assertEquals(lidas.release, 1, "a prontidão foi lida");
  assertEquals(chamadas.migrationList, [REF]);
});

Deno.test("S18: com OUTRO ref na lista de só front, a loja SEM canal de backend continua recusada em acordar, adormecer e encerrar", async () => {
  const OUTRA = "outralojaaaaaaaaaaaa";
  const canais = canaisBase();
  delete canais.canais[REF];
  const politica = politicaBase();
  politica.lojasSemBackendGerenciado = [{ ref: OUTRA, nome: "outra" }];
  for (const argv of [ACORDAR, ADORMECER, ENCERRAR]) {
    const { d, lidas } = deps({ canais, politica });
    const r = await executar(argv, d);
    assertEquals(r.codigo, 1, `${argv[0]}: ${r.erros.join("\n")}`);
    assert(!temPorta(r), `${argv[0]}: ${r.saida.join("\n")}`);
    assertStringIncludes(r.erros.join("\n"), "canal de backend");
    assertEquals(lidas.release, 0, argv[0]);
  }
});

// ---------------------------------------------------------------- --depois-de-mudar (a reserva da caderneta acompanha a loja que saiu ou voltou)
// A reserva é montada pelo AR de agora (o porteiro guarda a decisão por até 60 s) e só leva loja ativa. Regravar antes do porteiro refletir
// a mudança devolve a reserva velha: por isso o passo tem a trava de "a loja já saiu (ou voltou) do ar" e o aviso de esperar mais de 60 s.
// Tudo por dublê: nenhum CLI da Vercel, nenhuma store, nenhuma credencial.

const REF2 = `outraloja${"b".repeat(11)}`;
const DOM = "loja-teste.exemplo.test";
const DOM2 = "outra-loja.exemplo.test";
const CHAVE = "sb_publishable_teste_loja";
const ID_STORE = "ecfg_inventadoparateste";
const mudar = (para = "adormecida", extra = []) => [
  "--depois-de-mudar",
  "--loja",
  LOJA,
  "--ref",
  REF,
  "--para",
  para,
  "--sha",
  SHA_B,
  ...extra,
];
const cmdMudar = (para = "adormecida") =>
  `node scripts/frota/estado-da-loja.mjs --depois-de-mudar --loja ${LOJA} --ref ${REF} --para ${para} --sha ${SHA_B}`;
const politicaReserva = (id = ID_STORE) => ({
  ...politicaBase(),
  projetoVercel: { time: "team_inventadoparateste" },
  enderecosEsperados: [],
  reservaDaCaderneta: { globalConfigId: id, chave: "reserva_v1" },
});
const canaisReserva = () => {
  const c = canaisBase();
  c.canais[REF2] = { nome: "Outra Loja" };
  return c;
};
const sondaAtiva = (dominio, ref) => ({
  dominio,
  versao: null,
  ficha: {
    status: 200,
    caderneta: "hit",
    refs: [ref],
    estavel: true,
    titulo: "Loja",
  },
  chavePublica: CHAVE,
  errosPagina: [],
  amostras: [],
});
const sondaFora = (dominio, ref, estado = "adormecida") => {
  const a = {
    status: estado === "adormecida" ? 503 : 410,
    caderneta: null,
    porteiro: estado,
    estado,
    refPorteiro: ref,
    refs: [],
    titulo: null,
  };
  return {
    dominio,
    ficha: { ...a, estavel: true },
    chavePublica: null,
    amostras: [a, a, a],
  };
};
const inventarioDa = (sondas, completo = true) => ({
  origem: completo ? "vercel" : "reserva",
  completo,
  motivoParcial: completo ? null : "sem --vercel",
  dominios: sondas.map((s) => s.dominio),
  vercel: completo ? { ok: true } : null,
  sondas,
});
/** O ar DEPOIS de a loja dormir (o porteiro já reflete) e o ar de ANTES (a loja ainda servida). */
const arComALojaFora = (estado = "adormecida") =>
  inventarioDa([sondaFora(DOM, REF, estado), sondaAtiva(DOM2, REF2)]);
const arComALojaNoAr = () =>
  inventarioDa([sondaAtiva(DOM, REF), sondaAtiva(DOM2, REF2)]);
const entrada = (ref) => ({ u: `https://${ref}.supabase.co`, k: CHAVE });
const reservaGravada = (hosts) => ({
  v: 1,
  gerada_em: "2026-11-25T10:00:00.000Z",
  sha: SHA_A,
  hosts,
});
const reservaComAsDuas = () =>
  reservaGravada({ [DOM]: entrada(REF), [DOM2]: entrada(REF2) });
const reservaSoComALoja2 = () => reservaGravada({ [DOM2]: entrada(REF2) });

/** O dublê da Vercel: a store em memória e o registro de tudo o que o passo pediu. */
function reservaDuble({
  inventario = arComALojaFora(),
  atual = reservaComAsDuas(),
  falhaFabrica = null,
  falhaInventario = null,
  falhaGet = null,
  falhaPatch = null,
} = {}) {
  const reg = {
    fabrica: 0,
    inventariar: 0,
    gets: 0,
    patches: [],
    valor: atual,
  };
  const api = {
    get: async () => {
      reg.gets++;
      if (falhaGet) throw falhaGet;
      return reg.valor === null
        ? null
        : { key: "reserva_v1", value: reg.valor };
    },
    patch: async (_caminho, corpo) => {
      if (falhaPatch) throw falhaPatch;
      reg.patches.push(corpo);
      reg.valor = corpo.items[0].value;
      return { status: "ok" };
    },
  };
  return {
    reg,
    fabrica: () => {
      reg.fabrica++;
      if (falhaFabrica) throw falhaFabrica;
      return {
        inventariar: async () => {
          reg.inventariar++;
          if (falhaInventario) throw falhaInventario;
          return inventario;
        },
        api,
      };
    },
  };
}
const dMudar = (reserva, politica = politicaReserva()) =>
  deps({ politica, canais: canaisReserva(), reserva }).d;

Deno.test("depois de mudar, reserva DESLIGADA (globalConfigId null): UMA linha, sai 0 e não monta nem grava nada", async () => {
  const dub = reservaDuble();
  const r = await executar(mudar(), dMudar(dub, politicaReserva(null)));
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, []);
  assertEquals(r.erros.length, 1, r.erros.join("\n"));
  assertStringIncludes(r.erros[0], "DESLIGADA");
  assertEquals(
    dub.reg.fabrica,
    0,
    "nem as dependências da Vercel são montadas",
  );
  assertEquals(dub.reg.gets, 0);
  assertEquals(dub.reg.patches, []);
});

Deno.test("depois de mudar, loja que dormiu (o porteiro já reflete): a reserva é regravada SEM ela, sai 0 e diz o que mudou", async () => {
  const dub = reservaDuble();
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, []);
  assertEquals(dub.reg.patches.length, 1);
  const gravada = dub.reg.patches[0].items[0];
  assertEquals(gravada.operation, "upsert");
  assertEquals(gravada.key, "reserva_v1");
  // a loja que saiu NÃO está na reserva montada; a outra continua, com a mesma conexão
  assertEquals(Object.keys(gravada.value.hosts), [DOM2]);
  assertEquals(gravada.value.hosts[DOM2], entrada(REF2));
  assert(!JSON.stringify(gravada.value).includes(REF), "a loja que saiu vazou");
  assertEquals(gravada.value.sha, SHA_B);
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "OK");
  assertStringIncludes(erros, `- sai: ${DOM}`);
  assertStringIncludes(erros, "Gravada e conferida na releitura");
});

Deno.test("depois de mudar, a loja que ENCERROU também sai da reserva (estado encerrada, HTTP 410)", async () => {
  const dub = reservaDuble({ inventario: arComALojaFora("encerrada") });
  const r = await executar(mudar("encerrada"), dMudar(dub));
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(Object.keys(dub.reg.patches[0].items[0].value.hosts), [DOM2]);
});

Deno.test("depois de mudar, a loja que ACORDOU volta para a reserva (o ar já a serve)", async () => {
  const dub = reservaDuble({
    inventario: arComALojaNoAr(),
    atual: reservaSoComALoja2(),
  });
  const r = await executar(mudar("ativa"), dMudar(dub));
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(
    Object.keys(dub.reg.patches[0].items[0].value.hosts).sort(),
    [DOM, DOM2].sort(),
  );
  assertStringIncludes(r.erros.join("\n"), `- entra: ${DOM}`);
});

Deno.test("depois de mudar, rodar DUAS vezes: a segunda acha a reserva igual e não grava (idempotente, não gasta a cota de gravações)", async () => {
  const dub = reservaDuble();
  const d = dMudar(dub);
  assertEquals((await executar(mudar(), d)).codigo, 0);
  const segunda = await executar(mudar(), d);
  assertEquals(segunda.codigo, 0, segunda.erros.join("\n"));
  assertEquals(dub.reg.patches.length, 1, "só a primeira grava");
  assertStringIncludes(segunda.erros.join("\n"), "em dia");
});

Deno.test("depois de mudar, a loja que NÃO era obrigatória fora do ar: a loja adormecida não trava a reserva (a lista de obrigatórias sai sem ela)", async () => {
  // REF está em canais-de-backend.json (obrigatória) e dormiu: sem tirá-la da lista, a gravação seria RECUSADA por "falta a loja obrigatória".
  const dub = reservaDuble();
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assert(!r.erros.join("\n").includes("obrigatória"), r.erros.join("\n"));
});

Deno.test("depois de mudar, O CASO QUE DÓI: rodou cedo (o porteiro ainda serve a loja): NÃO regrava, sai 1 e manda esperar mais de 60 s", async () => {
  // a reserva montada do ar de agora ainda leva a loja que dormiu: sair 0 aqui seria dizer "reserva em dia" com a loja encerrada dentro dela
  const dub = reservaDuble({
    inventario: arComALojaNoAr(),
    atual: reservaComAsDuas(),
  });
  for (const para of ["adormecida", "encerrada"]) {
    const r = await executar(mudar(para), dMudar(dub));
    assertEquals(r.codigo, 1, para);
    const erros = r.erros.join("\n");
    assertStringIncludes(erros, "NÃO foi regravada");
    assertStringIncludes(erros, "60 s");
    assertStringIncludes(erros, LOJA);
    assertEquals(r.saida, [cmdMudar(para)]);
  }
  assertEquals(dub.reg.patches, [], "nada é gravado com a loja ainda no ar");
});

Deno.test("depois de mudar, a loja que acordou mas o porteiro ainda a serve fechada: sai 1 sem gravar (ela ficaria fora da reserva)", async () => {
  const dub = reservaDuble({
    inventario: arComALojaFora(),
    atual: reservaSoComALoja2(),
  });
  const r = await executar(mudar("ativa"), dMudar(dub));
  assertEquals(r.codigo, 1);
  assertEquals(dub.reg.patches, []);
  assertEquals(r.saida, [cmdMudar("ativa")]);
});

Deno.test("depois de mudar, gravação FALHA (recusada pela Vercel ou sem a cota): sai 1 com o comando exato para o dono rodar", async () => {
  for (const falhaPatch of [
    new Error("vercel api falhou: HTTP 500"),
    Object.assign(new Error("402 payment required"), { cota: true }),
  ]) {
    const dub = reservaDuble({ falhaPatch });
    const r = await executar(mudar(), dMudar(dub));
    assertEquals(r.codigo, 1, falhaPatch.message);
    assertEquals(r.saida, [cmdMudar()]);
    const erros = r.erros.join("\n");
    assertStringIncludes(erros, "NÃO foi regravada");
    assertStringIncludes(erros, LOJA);
    assert(!erros.startsWith("OK"), erros);
  }
});

// Caça de mutação (02/12/2026): passar `indeterminados: []` a `gravarReserva` não derrubava teste. O caso que SÓ essa trava pega: um
// endereço da loja com o BANCO fora do ar (o porteiro responde 503 "banco-indisponivel", sem ref). A conferência do ar
// (`lojasDoInventario`) o põe de lado sem recusar; o `classificarEndereco` o chama de indeterminado — e gravar agora tiraria esse
// endereço da reserva calado, justo quando a caderneta pode estar caindo.
const DOM3 = "loja-do-banco-fora.exemplo.test";
const sondaBancoFora = (dominio) => {
  const a = {
    status: 503,
    caderneta: "hit",
    porteiro: "banco-indisponivel",
    estado: null,
    refPorteiro: null,
    refs: [],
    titulo: null,
  };
  return {
    dominio,
    ficha: { ...a, estavel: true },
    chavePublica: null,
    amostras: [a, a, a],
  };
};

Deno.test("depois de mudar, um OUTRO endereço com o banco fora do ar (indeterminado): NÃO regrava, sai 1, diz qual endereço e nada é gravado", async () => {
  const dub = reservaDuble({
    inventario: inventarioDa([
      sondaFora(DOM, REF),
      sondaAtiva(DOM2, REF2),
      sondaBancoFora(DOM3),
    ]),
  });
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "NÃO foi regravada");
  assertStringIncludes(erros, DOM3);
  assertStringIncludes(erros, "indeterminado");
  assertEquals(r.saida, [cmdMudar()]);
  assertEquals(
    dub.reg.patches,
    [],
    "nada é gravado com um endereço indeterminado",
  );
  assert(!erros.startsWith("OK"), erros);
});

Deno.test("CONTROLE do indeterminado: o mesmo ar SEM o endereço de banco fora regrava normalmente", async () => {
  const dub = reservaDuble({
    inventario: inventarioDa([sondaFora(DOM, REF), sondaAtiva(DOM2, REF2)]),
  });
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(dub.reg.patches.length, 1);
});

Deno.test("depois de mudar, a reserva atual NÃO lida (sem login na Vercel, por exemplo): sai 1, sem gravar, com o comando", async () => {
  const dub = reservaDuble({
    falhaGet: new Error("vercel api falhou: not logged in"),
  });
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 1);
  assertEquals(dub.reg.patches, []);
  assertEquals(r.saida, [cmdMudar()]);
  assertStringIncludes(r.erros.join("\n"), "not logged in");
});

Deno.test("depois de mudar, FALTA CREDENCIAL (CLI da Vercel ausente na montagem, ou a sonda falha): sai 1 com o comando e o pedido de login", async () => {
  for (const ajuste of [
    { falhaFabrica: new Error("CLI vercel não encontrado no PATH") },
    { falhaInventario: new Error("vercel api falhou: sem credencial") },
  ]) {
    const dub = reservaDuble(ajuste);
    const r = await executar(mudar(), dMudar(dub));
    const nome = JSON.stringify(Object.keys(ajuste));
    assertEquals(r.codigo, 1, nome);
    assertEquals(r.saida, [cmdMudar()], nome);
    const erros = r.erros.join("\n");
    assertStringIncludes(erros, "vercel login");
    assertStringIncludes(erros, "NÃO foi regravada");
    assertEquals(dub.reg.patches, []);
  }
});

Deno.test("depois de mudar, inventário PARCIAL: sai 1 sem gravar (faltaria loja na reserva)", async () => {
  const dub = reservaDuble({
    inventario: inventarioDa(
      [sondaFora(DOM, REF), sondaAtiva(DOM2, REF2)],
      false,
    ),
  });
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 1);
  assertEquals(dub.reg.patches, []);
  assertStringIncludes(r.erros.join("\n"), "PARCIAL");
});

Deno.test("depois de mudar, endereço INDETERMINADO no ar (sonda sem resposta): sai 1 sem gravar, a reserva não encolhe calada", async () => {
  const dub = reservaDuble({
    inventario: inventarioDa([
      sondaFora(DOM, REF),
      sondaAtiva(DOM2, REF2),
      { dominio: "mudo.exemplo.test", ficha: null, amostras: [] },
    ]),
  });
  const r = await executar(mudar(), dMudar(dub));
  assertEquals(r.codigo, 1);
  assertEquals(dub.reg.patches, []);
  assertStringIncludes(r.erros.join("\n"), "mudo.exemplo.test");
});

Deno.test("depois de mudar, configuração da reserva fora do formato: sai 1 (não é 'desligada') sem montar nada", async () => {
  const dub = reservaDuble();
  const r = await executar(mudar(), dMudar(dub, politicaReserva("ecfg torto")));
  assertEquals(r.codigo, 1);
  assertEquals(dub.reg.fabrica, 0);
  assertEquals(r.saida, [cmdMudar()]);
});

for (const [nome, ref] of [
  ["IKCOUS", CAF],
  ["Savy", SAVY],
]) {
  Deno.test(`depois de mudar: ${nome} nunca dorme, então o passo recusa (1) antes de qualquer leitura`, async () => {
    const dub = reservaDuble();
    const r = await executar(
      mudar().map((x) => (x === REF ? ref : x)),
      dMudar(dub),
    );
    assertEquals(r.codigo, 1);
    assertStringIncludes(r.erros.join("\n"), "nunca dorme");
    assertEquals(dub.reg.fabrica, 0);
  });
}

Deno.test("depois de mudar: uso errado (sem --para, --para inválido, sem --sha, com --motivo) sai 2 sem montar nada", async () => {
  const sem = (nome) => {
    const a = mudar();
    const i = a.indexOf(nome);
    a.splice(i, 2);
    return a;
  };
  for (const argv of [
    sem("--para"),
    sem("--sha"),
    sem("--ref"),
    sem("--loja"),
    mudar("dormindo"),
    mudar("adormecida", ["--motivo", MOTIVO]),
    mudar("adormecida", ["--base", SHA_A]),
  ]) {
    const dub = reservaDuble();
    const r = await executar(argv, dMudar(dub));
    assertEquals(r.codigo, 2, argv.join(" "));
    assertEquals(dub.reg.fabrica, 0);
  }
});

// A instrução que muda o estado NÃO basta: a reserva precisa acompanhar. A mensagem diz isso como passo OBRIGATÓRIO.
for (const [nome, argv, para] of [
  ["adormecer", ADORMECER, "adormecida"],
  ["encerrar", ENCERRAR, "encerrada"],
  ["acordar", ACORDAR, "ativa"],
]) {
  Deno.test(`${nome}: a mensagem manda rodar o --depois-de-mudar (OBRIGATÓRIO) com os argumentos exatos e esperar MAIS de 60 s`, async () => {
    const { d } = deps();
    const r = await executar(argv, d);
    assertEquals(r.codigo, 0, r.erros.join("\n"));
    const msg = r.erros.find((l) => l.startsWith("Instrução válida até"));
    assert(msg, r.erros.join("\n"));
    assertStringIncludes(msg, "OBRIGATÓRIO");
    assertStringIncludes(msg, cmdMudar(para));
    assertStringIncludes(msg, "MAIS de 60 s");
    assertStringIncludes(msg, "reserva");
    // a instrução continua sendo UMA só, e o SQL não ganhou nada
    assertEquals(r.saida.length, 1);
    assert(temPorta(r));
  });
}

Deno.test("acordar mantém os DOIS passos obrigatórios: o --depois-de-acordar (banco da loja) e o --depois-de-mudar (reserva)", async () => {
  const r = await executar(ACORDAR, deps().d);
  const msg = r.erros.find((l) => l.startsWith("Instrução válida até"));
  assertStringIncludes(msg, "--depois-de-acordar");
  assertStringIncludes(msg, "--depois-de-mudar");
});

Deno.test("dependenciasDoComando: as dependências da reserva só são montadas quando pedidas (o --ver e o --adormecer não procuram o CLI da Vercel)", () => {
  const dc = dependenciasDoComando({ fabricarPortao: () => ({}) });
  assertEquals(typeof dc.depsDaReserva, "function");
});

// ---------------------------------------------------------------- --depois-de-mudar: a trava é por ENDEREÇO, não por ref (revisão Opus do 7afe2f8c4)
// O porteiro guarda a decisão por endereço e por instância (até 60 s): com a loja em dois endereços, um pode já ter refletido e o outro
// ainda não. O ar é lido com a MESMA função do publicar-release (lojasDoInventario); ref ativo num endereço e fora em outro, ou duas
// linhas da caderneta com o mesmo project_ref, não fecham e o passo recusa (sai 1) em vez de dizer "OK".

const DOM_B = "teste2.exemplo.test";
const DOM_IRMA = "irma.exemplo.test";
const DOM_SAVY = "savy.exemplo.test";
const sondaMiss = (dominio) => ({
  dominio,
  ficha: { status: 404, caderneta: "miss", refs: [], estavel: true },
  chavePublica: null,
  amostras: [],
});
/** Roda o passo e confirma o que importa nos cenários de recusa: sai 1, nada gravado, o comando para repetir, o motivo no texto. */
async function recusado(para, sondas, atual, motivos) {
  const dub = reservaDuble({ inventario: inventarioDa(sondas), atual });
  const r = await executar(mudar(para), dMudar(dub));
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assertEquals(dub.reg.patches, [], "nada pode ser gravado");
  assertEquals(r.saida, [cmdMudar(para)]);
  const erros = r.erros.join("\n");
  assertStringIncludes(erros, "NÃO foi regravada");
  for (const m of motivos) assertStringIncludes(erros, m);
  assert(!erros.includes("OK:"), erros);
}

Deno.test("cenário B: acordar com a loja em DOIS endereços, um já ativo e o outro ainda no cache de fora do ar: recusa (1) e não grava", async () => {
  // antes: bastava UM endereço do ref na reserva para liberar, e o outro ficava fora dela em silêncio com saída 0
  await recusado(
    "ativa",
    [sondaAtiva(DOM, REF), sondaFora(DOM_B, REF), sondaAtiva(DOM2, REF2)],
    reservaSoComALoja2(),
    [`ativa em ${DOM}`, `adormecida em ${DOM_B}`, "repetir a conferência"],
  );
});

Deno.test("cenário C: adormecer com o ref DIVIDIDO (outra linha da caderneta com o mesmo project_ref segue ativa): recusa (1) e diz o que fazer de verdade", async () => {
  await recusado(
    "adormecida",
    [sondaFora(DOM, REF), sondaAtiva(DOM_IRMA, REF), sondaAtiva(DOM2, REF2)],
    reservaComAsDuas(),
    [`ativa em ${DOM_IRMA}`, "--ver", "defeito de cadastro", "à mão"],
  );
});

Deno.test("cenário D: acordar com o ref DIVIDIDO, antes de o porteiro refletir (a irmã ativa NÃO libera a trava): recusa (1)", async () => {
  await recusado(
    "ativa",
    [sondaFora(DOM, REF), sondaAtiva(DOM_IRMA, REF), sondaAtiva(DOM2, REF2)],
    reservaSoComALoja2(),
    [`ativa em ${DOM_IRMA}`],
  );
});

Deno.test("cenário E: ref dividido e a irmã ativa responde miss (sem-loja): recusa (1), a reserva não encolhe calada", async () => {
  await recusado(
    "adormecida",
    [sondaFora(DOM, REF), sondaMiss(DOM_IRMA), sondaAtiva(DOM2, REF2)],
    reservaComAsDuas(),
    [DOM_IRMA, "não é loja legível"],
  );
});

Deno.test("cenário A: a Savy (lojasQueNuncaDormem) responde adormecida no ar (incidente): recusa (1), nunca sai da reserva como se fosse decisão", async () => {
  await recusado(
    "adormecida",
    [sondaFora(DOM, REF), sondaAtiva(DOM2, REF2), sondaFora(DOM_SAVY, SAVY)],
    reservaGravada({
      [DOM]: entrada(REF),
      [DOM2]: entrada(REF2),
      [DOM_SAVY]: entrada(SAVY),
    }),
    ["lojasQueNuncaDormem", SAVY, "adormecida", DOM_SAVY],
  );
});

Deno.test("--para encerrada com o ar ainda adormecida (ou o contrário): o --para não bate com o ar, recusa (1)", async () => {
  await recusado(
    "encerrada",
    [sondaFora(DOM, REF, "adormecida"), sondaAtiva(DOM2, REF2)],
    reservaComAsDuas(),
    ["adormecida", "encerrada"],
  );
  await recusado(
    "adormecida",
    [sondaFora(DOM, REF, "encerrada"), sondaAtiva(DOM2, REF2)],
    reservaComAsDuas(),
    ["encerrada", "adormecida"],
  );
});

Deno.test("adormecer sem NENHUM endereço da loja fora do ar no inventário (ela nem aparece): recusa (1), ausência não é prova", async () => {
  await recusado("adormecida", [sondaAtiva(DOM2, REF2)], reservaComAsDuas(), [
    "nenhum endereço da loja respondeu fora do ar",
  ]);
});

Deno.test("a loja em DOIS endereços, os dois já fora do ar (adormecer) ou os dois já ativos (acordar): o passo regrava e sai 0", async () => {
  const dubFora = reservaDuble({
    inventario: inventarioDa([
      sondaFora(DOM, REF),
      sondaFora(DOM_B, REF),
      sondaAtiva(DOM2, REF2),
    ]),
    atual: reservaGravada({
      [DOM]: entrada(REF),
      [DOM_B]: entrada(REF),
      [DOM2]: entrada(REF2),
    }),
  });
  const a = await executar(mudar(), dMudar(dubFora));
  assertEquals(a.codigo, 0, a.erros.join("\n"));
  assertEquals(Object.keys(dubFora.reg.patches[0].items[0].value.hosts), [
    DOM2,
  ]);
  const dubAtiva = reservaDuble({
    inventario: inventarioDa([
      sondaAtiva(DOM, REF),
      sondaAtiva(DOM_B, REF),
      sondaAtiva(DOM2, REF2),
    ]),
    atual: reservaSoComALoja2(),
  });
  const b = await executar(mudar("ativa"), dMudar(dubAtiva));
  assertEquals(b.codigo, 0, b.erros.join("\n"));
  assertEquals(
    Object.keys(dubAtiva.reg.patches[0].items[0].value.hosts).sort(),
    [DOM, DOM_B, DOM2].sort(),
  );
});

Deno.test("política SEM o bloco reservaDaCaderneta: erro de configuração (1), como o --gravar; só o null explícito é 'desligada' (0)", async () => {
  const politica = politicaReserva();
  politica.reservaDaCaderneta = undefined;
  const dub = reservaDuble();
  const r = await executar(mudar(), dMudar(dub, politica));
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assertEquals(r.saida, [cmdMudar()]);
  assertStringIncludes(r.erros.join("\n"), "reservaDaCaderneta");
  assertEquals(dub.reg.fabrica, 0);
  assertEquals(dub.reg.patches, []);
  // o null explícito continua desligada
  const nulo = await executar(
    mudar(),
    dMudar(reservaDuble(), politicaReserva(null)),
  );
  assertEquals(nulo.codigo, 0);
});

// ---------------------------------------------------------------- 02/12: o --acordar só acorda loja nova com banco, segredos e login conferidos
// A caça de 02/12 (achado 3) provou que o --acordar conferia migrations, objetos e functions, mas não os passos `segredos`, `login`
// e `banco` do nova-loja: a loja subia sem MP_CHAVES_ENCRYPTION_KEY e sem a reconciliação (Pix com aviso perdido nunca virava pedido
// pago). Regra: loja COM estado local do nova-loja (<pasta>/<loja>.json) e algum desses três diferente de SIM = recusa, ANTES de ler
// a rede. Loja SEM estado local (as antigas) segue como sempre. Estado ilegível = recusa (falha fechada). Saída explícita:
// --sem-conferir-passos "<por que>", que vai para o motivo gravado no histórico da caderneta.

const EM = "2026-12-02T10:00:00.000Z";
/** O estado local de uma loja nova; `passos` troca o veredito de cada passo (um passo ausente = nunca rodou). */
const estadoNovo = (passos = {}) => {
  const todos = { banco: SIM, segredos: SIM, login: SIM, ...passos };
  const saida = {};
  for (const [nome, veredito] of Object.entries(todos))
    if (veredito !== undefined) saida[nome] = { veredito, em: EM };
  return { versao: 1, slug: LOJA, passos: saida };
};
const doPassoPendente = (nome) => [
  "RECUSADO",
  LOJA,
  nome,
  `node scripts/frota/nova-loja.mjs conferir --loja ${LOJA} --aplicar`,
  "--sem-conferir-passos",
];

for (const passo of ["segredos", "login", "banco"]) {
  Deno.test(`loja nova com ${passo} NÃO: --acordar recusa (1), diz o passo e o comando de conferir, sem SQL e sem ler a rede`, async () => {
    const { d, lidas, estadoLido } = deps({
      estadoLocal: estadoNovo({ [passo]: "NÃO" }),
    });
    const r = await executar(ACORDAR, d);
    assertEquals(r.codigo, 1, r.erros.join("\n"));
    assertEquals(r.saida, []);
    assert(!temPorta(r));
    const texto = r.erros.join("\n");
    for (const t of doPassoPendente(passo)) assertStringIncludes(texto, t);
    // só o passo pendente é citado como pendente (os outros dois estão SIM)
    for (const outro of ["segredos", "login", "banco"].filter(
      (x) => x !== passo,
    ))
      assert(!texto.includes(`- ${outro}:`), `${outro} aparece: ${texto}`);
    assertEquals(estadoLido, [LOJA]);
    assertEquals(
      lidas,
      { producao: 0, release: 0 },
      "a checagem é local e vem antes da rede",
    );
  });
}

Deno.test("loja nova com segredos que NUNCA rodou (passo ausente) ou INCERTO: recusa, e cada um diz o seu estado", async () => {
  const ausente = await executar(
    ACORDAR,
    deps({ estadoLocal: estadoNovo({ segredos: undefined }) }).d,
  );
  assertEquals(ausente.codigo, 1, ausente.erros.join("\n"));
  assertStringIncludes(ausente.erros.join("\n"), "- segredos: ainda não rodou");
  const incerto = await executar(
    ACORDAR,
    deps({ estadoLocal: estadoNovo({ login: "INCERTO" }) }).d,
  );
  assertEquals(incerto.codigo, 1, incerto.erros.join("\n"));
  assertStringIncludes(incerto.erros.join("\n"), "- login: INCERTO");
});

Deno.test("loja nova com os três passos pendentes: a recusa lista os três, e a mensagem explica a saída para quem montou a loja em OUTRO PC", async () => {
  const r = await executar(
    ACORDAR,
    deps({
      estadoLocal: estadoNovo({
        banco: undefined,
        segredos: "NÃO",
        login: "INCERTO",
      }),
    }).d,
  );
  assertEquals(r.codigo, 1);
  const texto = r.erros.join("\n");
  for (const t of ["- banco:", "- segredos:", "- login:", "OUTRO PC"])
    assertStringIncludes(texto, t);
  // o que cada falta custa, em palavras simples
  assertStringIncludes(texto, "Pix");
});

Deno.test("loja nova com banco, segredos e login SIM: acorda como sempre (UMA chamada da porta, prontidão lida)", async () => {
  const { d, lidas, estadoLido } = deps({ estadoLocal: estadoNovo() });
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(r.saida, [
    `select * from public.frota_mudar_estado(p_id => '${LOJA}', p_ref => '${REF}', p_de => 'adormecida', p_para => 'ativa', p_sha => '${SHA_B}', p_base => '${SHA_A}', p_motivo => '${MOTIVO}', p_confirmacao => null, p_valido_ate => '${VALIDO_ATE}'::timestamptz);`,
  ]);
  assertEquals(lidas, { producao: 1, release: 1 });
  assertEquals(estadoLido, [LOJA]);
});

Deno.test("loja nova: outros passos do nova-loja pendentes (marca, functions...) NÃO barram o --acordar; só banco, segredos e login contam", async () => {
  const e = estadoNovo();
  e.passos.functions = { veredito: "NÃO", em: EM };
  e.passos["criar-dona"] = { veredito: "INCERTO", em: EM };
  const r = await executar(ACORDAR, deps({ estadoLocal: e }).d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
});

Deno.test("loja ANTIGA sem estado local (IKCOUS dev, Savy-like, de teste): o --acordar sai IGUAL a hoje, byte a byte, e a única leitura nova é a do estado", async () => {
  const antes = deps();
  const rAntes = await executar(ACORDAR, antes.d); // estadoLocal null = sem estado
  assertEquals(rAntes.codigo, 0, rAntes.erros.join("\n"));
  assertEquals(antes.estadoLido, [LOJA]);
  assertEquals(antes.lidas, { producao: 1, release: 1 });
  assertEquals(rAntes.saida, [
    `select * from public.frota_mudar_estado(p_id => '${LOJA}', p_ref => '${REF}', p_de => 'adormecida', p_para => 'ativa', p_sha => '${SHA_B}', p_base => '${SHA_A}', p_motivo => '${MOTIVO}', p_confirmacao => null, p_valido_ate => '${VALIDO_ATE}'::timestamptz);`,
  ]);
  // e as mesmas conferências de antes continuam valendo: sem estado local, o banco atrasado ainda barra
  const atrasada = await executar(
    ACORDAR,
    deps({ release: { ledger: [M1], evidencia: false } }).d,
  );
  assertEquals(atrasada.codigo, 1);
  assertStringIncludes(atrasada.erros.join("\n"), "NÃO PRONTA");
});

Deno.test("lojas de TESTE de REFS_NUNCA_TOCADAS (Almeida, Brand Meliz, Space) sem estado local: o --acordar delas sai como hoje", async () => {
  const nunca = new Set(politicaBase().lojasQueNuncaDormem.map((l) => l.ref));
  const refsDeTeste = Object.keys(REFS_NUNCA_TOCADAS).filter(
    (r) => !nunca.has(r),
  );
  assert(refsDeTeste.length >= 3, "a lista fixa deve ter as 3 lojas de teste");
  for (const ref of refsDeTeste) {
    const canais = canaisBase();
    canais.canais[ref] = canais.canais[REF];
    const { d, estadoLido } = deps({ canais, release: { refDaProva: ref } });
    const r = await executar(
      ACORDAR.map((x) => (x === REF ? ref : x)),
      d,
    );
    assertEquals(r.codigo, 0, `${ref}: ${r.erros.join("\n")}`);
    assertEquals(estadoLido, [LOJA]);
    assert(temPorta(r));
  }
});

Deno.test("estado local ILEGÍVEL (a leitura lança) ou torto (formato fora do esperado): recusa (1) com mensagem clara, nunca acorda (falha fechada)", async () => {
  const lancando = deps({
    estadoLocal: new Error(
      "Estado: o arquivo X\\loja-teste.json não está no formato esperado. Confira (ou apague, se a loja ainda não tem projeto) e rode de novo.",
    ),
  });
  const r = await executar(ACORDAR, lancando.d);
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assertEquals(r.saida, []);
  assertEquals(lancando.lidas, { producao: 0, release: 0 });
  const texto = r.erros.join("\n");
  for (const t of [
    "RECUSADO",
    "estado local",
    LOJA,
    "não está no formato esperado",
    "--sem-conferir-passos",
  ])
    assertStringIncludes(texto, t);
  // leitura que devolve lixo: texto, número, lista, objeto sem `passos`, `passos` que não é objeto, e undefined (nunca é "sem estado")
  for (const lixo of [
    "SIM",
    7,
    [],
    {},
    { versao: 1, slug: LOJA },
    { versao: 1, slug: LOJA, passos: null },
    { versao: 1, slug: LOJA, passos: [] },
  ]) {
    const { d, lidas } = deps({ estadoLocal: lixo });
    const x = await executar(ACORDAR, d);
    assertEquals(x.codigo, 1, `${JSON.stringify(lixo)}: ${x.erros.join("\n")}`);
    assertEquals(x.saida, []);
    assertStringIncludes(x.erros.join("\n"), "RECUSADO");
    assertEquals(lidas, { producao: 0, release: 0 });
  }
  // `undefined` também (a leitura "não achou" é null; undefined é leitor quebrado e nunca vale como "sem estado")
  const { d: semResposta } = deps();
  semResposta.lerEstadoNovaLoja = async () => undefined;
  const u = await executar(ACORDAR, semResposta);
  assertEquals(u.codigo, 1, u.erros.join("\n"));
  assertEquals(u.saida, []);
});

Deno.test("o passo com veredito torto no estado (não é exatamente SIM): conta como pendente", async () => {
  for (const torto of ["sim", " SIM", "SIM ", "Sim", true, null, 1, {}]) {
    const e = estadoNovo();
    e.passos.segredos = { veredito: torto, em: EM };
    const r = await executar(ACORDAR, deps({ estadoLocal: e }).d);
    assertEquals(
      r.codigo,
      1,
      `${JSON.stringify(torto)}: ${r.erros.join("\n")}`,
    );
    assertStringIncludes(r.erros.join("\n"), "- segredos:");
  }
});

Deno.test("dependências SEM o leitor do estado local: o --acordar recusa (nunca presume 'loja antiga')", async () => {
  const { d } = deps();
  d.lerEstadoNovaLoja = undefined;
  const r = await executar(ACORDAR, d);
  assertEquals(r.codigo, 1, r.erros.join("\n"));
  assertEquals(r.saida, []);
  assertStringIncludes(r.erros.join("\n"), "estado local");
});

Deno.test('saída explícita --sem-conferir-passos "<por que>": acorda loja nova incompleta SEM ler o estado, e o motivo do pulo vai gravado no motivo da porta', async () => {
  const razao = "loja montada em outro PC, conferida la";
  const { d, estadoLido, lidas } = deps({
    estadoLocal: estadoNovo({ segredos: "NÃO" }),
  });
  const r = await executar([...ACORDAR, "--sem-conferir-passos", razao], d);
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  assertEquals(estadoLido, [], "com a saída explícita o estado nem é lido");
  assertEquals(
    lidas,
    { producao: 1, release: 1 },
    "as conferências de banco continuam",
  );
  const motivoGravado = `${MOTIVO} (sem conferir os passos do nova-loja: ${razao})`;
  assertEquals(r.saida, [
    `select * from public.frota_mudar_estado(p_id => '${LOJA}', p_ref => '${REF}', p_de => 'adormecida', p_para => 'ativa', p_sha => '${SHA_B}', p_base => '${SHA_A}', p_motivo => '${motivoGravado}', p_confirmacao => null, p_valido_ate => '${VALIDO_ATE}'::timestamptz);`,
  ]);
  const texto = r.erros.join("\n");
  assertStringIncludes(texto, "AVISO");
  assertStringIncludes(texto, razao);
  // também resolve o estado ilegível
  const torto = await executar(
    [...ACORDAR, "--sem-conferir-passos", razao],
    deps({ estadoLocal: new Error("Estado: ilegível") }).d,
  );
  assertEquals(torto.codigo, 0, torto.erros.join("\n"));
});

Deno.test("a saída explícita NÃO pula o resto: banco atrasado continua barrando mesmo com --sem-conferir-passos", async () => {
  const { d } = deps({ release: { ledger: [M1], evidencia: false } });
  const r = await executar(
    [...ACORDAR, "--sem-conferir-passos", "montada em outro PC"],
    d,
  );
  assertEquals(r.codigo, 1);
  assert(!temPorta(r));
  assertStringIncludes(r.erros.join("\n"), "NÃO PRONTA");
});

for (const [nome, argv] of [
  ["sem o motivo do pulo", [...ACORDAR, "--sem-conferir-passos"]],
  ["motivo do pulo curto", [...ACORDAR, "--sem-conferir-passos", "ok"]],
  [
    "motivo do pulo com aspas",
    [...ACORDAR, "--sem-conferir-passos", "x'; drop table y; --"],
  ],
  [
    "motivo + pulo passam de 200 caracteres (a caderneta recusaria)",
    [...ACORDAR, "--sem-conferir-passos", "a".repeat(120)],
  ],
  [
    "repetido",
    [
      ...ACORDAR,
      "--sem-conferir-passos",
      "outro pc",
      "--sem-conferir-passos",
      "outro pc",
    ],
  ],
  ["adormecer não aceita", [...ADORMECER, "--sem-conferir-passos", "outro pc"]],
  ["encerrar não aceita", [...ENCERRAR, "--sem-conferir-passos", "outro pc"]],
  [
    "--depois-de-acordar não aceita",
    [
      "--depois-de-acordar",
      "--loja",
      LOJA,
      "--ref",
      REF,
      "--sha",
      SHA_B,
      "--base",
      SHA_A,
      "--sem-conferir-passos",
      "outro pc",
    ],
  ],
]) {
  Deno.test(`--sem-conferir-passos (${nome}): uso errado (2), sem SQL e sem rede`, async () => {
    const { d, lidas, estadoLido } = deps();
    const r = await executar(argv, d);
    assertEquals(r.codigo, 2, r.erros.join("\n"));
    assertEquals(r.saida, []);
    assertEquals(lidas, { producao: 0, release: 0 });
    assertEquals(estadoLido, []);
  });
}

Deno.test("--sem-conferir-passos com motivo + pulo em EXATAMENTE 200 caracteres passa (limite da caderneta)", async () => {
  const sufixo = " (sem conferir os passos do nova-loja: )";
  const razao = "a".repeat(200 - MOTIVO.length - sufixo.length);
  const r = await executar(
    [...ACORDAR, "--sem-conferir-passos", razao],
    deps().d,
  );
  assertEquals(r.codigo, 0, r.erros.join("\n"));
  const motivo = /p_motivo => '([^']*)'/.exec(r.saida[0])[1];
  assertEquals(motivo.length, 200);
});

Deno.test("REABRIR uma encerrada (--confirmar) também passa pela conferência dos passos", async () => {
  const reabrir = [...ACORDAR, "--confirmar", `REABRIR ${LOJA}`];
  const barrada = await executar(
    reabrir,
    deps({ estadoLocal: estadoNovo({ login: "NÃO" }) }).d,
  );
  assertEquals(barrada.codigo, 1, barrada.erros.join("\n"));
  assertStringIncludes(barrada.erros.join("\n"), "- login:");
  const ok = await executar(reabrir, deps({ estadoLocal: estadoNovo() }).d);
  assertEquals(ok.codigo, 0, ok.erros.join("\n"));
});

Deno.test("só o --acordar lê o estado local: adormecer, encerrar, --depois-de-acordar, --depois-de-mudar e --ver não o leem nem são barrados por ele", async () => {
  const depois = [
    "--depois-de-acordar",
    "--loja",
    LOJA,
    "--ref",
    REF,
    "--sha",
    SHA_B,
    "--base",
    SHA_A,
  ];
  for (const argv of [ADORMECER, ENCERRAR, depois, ["--ver"]]) {
    const { d, estadoLido } = deps({
      estadoLocal: estadoNovo({ segredos: "NÃO", login: "NÃO", banco: "NÃO" }),
    });
    const r = await executar(argv, d);
    assertEquals(r.codigo, 0, `${argv[0]}: ${r.erros.join("\n")}`);
    assertEquals(estadoLido, [], argv[0]);
  }
});

Deno.test("IKCOUS e Savy continuam recusadas pela política ANTES de qualquer leitura (o estado local nem é lido)", async () => {
  for (const ref of [CAF, SAVY]) {
    const { d, estadoLido, lidas } = deps({ estadoLocal: estadoNovo() });
    const r = await executar(
      ACORDAR.map((x) => (x === REF ? ref : x)),
      d,
    );
    assertEquals(r.codigo, 1);
    assertStringIncludes(r.erros.join("\n"), "nunca dorme");
    assertEquals(estadoLido, []);
    assertEquals(lidas, { producao: 0, release: 0 });
  }
});

// ---- o leitor REAL do estado local (o mesmo arquivo que o nova-loja grava), numa pasta temporária: nunca a do dono

async function pastaTemporaria() {
  return await Deno.makeTempDir({ prefix: "estado-da-loja-teste-" });
}

Deno.test("lerEstadoLocalDaLoja: arquivo gravado pelo PRÓPRIO nova-loja (o veredito SIM é o do nova-loja) é lido e libera o --acordar", async () => {
  const pasta = await pastaTemporaria();
  try {
    await criarEstadoEmArquivo({ pasta }).gravar(LOJA, estadoNovo());
    const lido = await lerEstadoLocalDaLoja(LOJA, { pasta });
    assertEquals(lido.passos.segredos.veredito, SIM);
    const dc = dependenciasDoComando({ pastaDoEstado: pasta });
    const { d } = deps();
    d.lerEstadoNovaLoja = dc.lerEstadoNovaLoja;
    const r = await executar(ACORDAR, d);
    assertEquals(r.codigo, 0, r.erros.join("\n"));
    // e com o segredos NÃO gravado pelo nova-loja, o mesmo caminho real recusa
    await criarEstadoEmArquivo({ pasta }).gravar(
      LOJA,
      estadoNovo({ segredos: "NÃO" }),
    );
    const r2 = await executar(ACORDAR, d);
    assertEquals(r2.codigo, 1, r2.erros.join("\n"));
    assertStringIncludes(r2.erros.join("\n"), "- segredos: NÃO");
  } finally {
    await Deno.remove(pasta, { recursive: true });
  }
});

Deno.test("lerEstadoLocalDaLoja: SEM arquivo da loja = sem estado local (null); pasta que nem existe também", async () => {
  const pasta = await pastaTemporaria();
  try {
    assertEquals(await lerEstadoLocalDaLoja(LOJA, { pasta }), null);
    // outra loja com estado não conta para esta
    await criarEstadoEmArquivo({ pasta }).gravar("outra-loja", {
      ...estadoNovo(),
      slug: "outra-loja",
    });
    assertEquals(await lerEstadoLocalDaLoja(LOJA, { pasta }), null);
    assertEquals(
      await lerEstadoLocalDaLoja(LOJA, { pasta: `${pasta}\\nao-existe` }),
      null,
    );
  } finally {
    await Deno.remove(pasta, { recursive: true });
  }
});

Deno.test("lerEstadoLocalDaLoja: arquivo TORTO (json quebrado, campo fora da lista, loja de outro nome) LANÇA — nunca vira 'sem estado'", async () => {
  const pasta = await pastaTemporaria();
  try {
    for (const conteudo of [
      "{ isto não é json",
      "",
      JSON.stringify({ versao: 1, slug: LOJA, passos: {}, extra: 1 }),
      JSON.stringify({ versao: 1, slug: "outra", passos: {} }),
      JSON.stringify({
        versao: 1,
        slug: LOJA,
        passos: { segredos: { veredito: "TALVEZ", em: EM } },
      }),
      "null",
    ]) {
      await Deno.writeTextFile(`${pasta}/${LOJA}.json`, conteudo);
      await assertRejects(
        () => lerEstadoLocalDaLoja(LOJA, { pasta }),
        Error,
        "formato",
      );
      // e o comando inteiro recusa, com a saída explícita na mensagem
      const dc = dependenciasDoComando({ pastaDoEstado: pasta });
      const { d } = deps();
      d.lerEstadoNovaLoja = dc.lerEstadoNovaLoja;
      const r = await executar(ACORDAR, d);
      assertEquals(r.codigo, 1, `${conteudo}: ${r.erros.join("\n")}`);
      assertStringIncludes(r.erros.join("\n"), "--sem-conferir-passos");
    }
  } finally {
    await Deno.remove(pasta, { recursive: true });
  }
});

Deno.test("lerEstadoLocalDaLoja: id que o nova-loja nunca cria (fora de RE_PROJETO) = sem estado local, sem tocar no disco; máquina sem LOCALAPPDATA idem", async () => {
  // pasta que NÃO existe e é inválida de propósito: se tocasse no disco, lançaria
  for (const id of ["a".repeat(50), "1loja", "x", "loja_x", "LOJA"]) {
    assertEquals(
      await lerEstadoLocalDaLoja(id, { pasta: "relativa/invalida" }),
      null,
      id,
    );
  }
  assertEquals(await lerEstadoLocalDaLoja(LOJA, { env: {} }), null);
  assertEquals(
    await lerEstadoLocalDaLoja(LOJA, { env: { LOCALAPPDATA: "relativo" } }),
    null,
  );
});

Deno.test("dependenciasDoComando: depsDaRelease envolve leituras CLI idempotentes com retentativa para erro transitório e não retenta erro não-transitório", async () => {
  const tentativas = { migrationList: 0, listarFuncoes: 0, baixarFuncao: 0 };
  const transitorio = (msg) =>
    Object.assign(new Error(msg), { transitorio: true });
  const dc = dependenciasDoComando({
    esperaDeRetentativaMs: 0,
    fabricarPortao: () => ({
      migrationList: async () => {
        if (++tentativas.migrationList === 1)
          throw transitorio("supabase link falhou: HTTP 503");
        return "[]";
      },
      listarFuncoes: async () => {
        if (++tentativas.listarFuncoes === 1)
          throw transitorio("supabase functions falhou: ETIMEDOUT");
        return [];
      },
      baixarFuncao: async () => {
        if (++tentativas.baixarFuncao === 1)
          throw transitorio("supabase functions falhou: HTTP 429");
        return [];
      },
    }),
  });
  const portao = dc.depsDaRelease(SHA_B);
  assertEquals(await portao.migrationList(REF), "[]");
  assertEquals(await portao.listarFuncoes(REF), []);
  assertEquals(await portao.baixarFuncao(REF, "send-otp-email"), []);
  assertEquals(tentativas, {
    migrationList: 2,
    listarFuncoes: 2,
    baixarFuncao: 2,
  });

  // erro não-transitório não retenta
  let n = 0;
  const dc2 = dependenciasDoComando({
    esperaDeRetentativaMs: 0,
    fabricarPortao: () => ({
      listarFuncoes: async () => {
        n++;
        throw new Error("HTTP 403: Forbidden");
      },
    }),
  });
  await assertRejects(
    () => dc2.depsDaRelease(SHA_B).listarFuncoes(REF),
    Error,
    "403",
  );
  assertEquals(n, 1);
});
