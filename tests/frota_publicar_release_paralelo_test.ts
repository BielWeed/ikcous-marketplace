// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/publicar-release.mjs — a PRONTIDÃO POR LOJA em paralelo.
 *
 * Auditoria de escala (25/11/2026, item B6): a etapa 3 do portão olhava uma
 * loja por vez (~16 comandos por loja, cada um com limite de 180 s), o que dá
 * 1 a 2 horas por ensaio com 60 lojas, e uma única falha de rede bloqueava a
 * publicação inteira. O conserto tem três partes, e cada teste abaixo cai se a
 * sua parte for tirada:
 *
 *  - até 8 lojas ao mesmo tempo (nunca mais; eram 4 até 01/12/2026), com o
 *    relatório e os bloqueios
 *    na MESMA ordem de antes e o mesmo veredito que o serial;
 *  - UMA nova tentativa, só para falha marcada como transitória (rede/tempo
 *    esgotado); falha real (migration faltando, acesso negado, erro de
 *    código) nunca é repetida, e a falha persistente continua BLOQUEANDO;
 *  - a lista de runs do GitHub lida UMA vez mesmo com várias lojas pedindo
 *    ao mesmo tempo (o cache guarda a promessa, não só o resultado).
 *
 * A janela de 1000 runs (B2) já entrou na base (#1857); aqui só se prova que
 * uma prova na posição 120 de 150 runs continua achada com 10 lojas.
 *
 * Todas as dependências são dublês com dados inventados: nenhuma rede, nenhum
 * CLI, nenhum banco.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  DOWNLOADS_EM_PARALELO_POR_LOJA,
  PRONTIDAO_LOJAS_EM_PARALELO,
  TETO_ESPERA_RETENTATIVA_MS,
  arquivosEsperadosNoSha,
  comRetentativaNasLeiturasCli,
  comUmaRetentativa,
  criarArvoreIgual,
  dependenciasReais,
  evidenciaDaProva,
  falhaDeComandoEhTransitoria,
  linhaDeProgressoDaProntidao,
  mapearEmParalelo,
  prontidaoDaLoja,
  publicarRelease,
  resumoEmJson,
  rodar,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const OUTRO = "3".repeat(40);
const TOPO = "4".repeat(40);
const IDENT = "e".repeat(64);
const DPL = "dpl_Novo123";
const DPL_ANTERIOR = "dpl_Anterior456";
const AGORA = Date.parse("2026-10-06T20:00:00Z");
const PROVA = "8e-conferir-92-a-202-aplicado";
const VERSAO_NOVA = "20261192000000";
const ARQUIVO_NOTAS = "src/novidades/notas-das-versoes.json";
const NOTA_VALIDA = {
  titulo: "Atualização do app",
  novidades: [],
  correcoes: ["Correções de estabilidade."],
  melhorias: [],
};

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Falha de rede como o `rodar` real a marca (`transitorio: true`). */
const falhaDeRede = (msg = "supabase link falhou: ECONNRESET") =>
  Object.assign(new Error(msg), { transitorio: true });

/** ref de 20 letras minúsculas por índice (o RE_REF do portão): 0 → "aaaa…aa". */
const refDe = (i) =>
  `${"a".repeat(18)}${String.fromCharCode(97 + Math.floor(i / 26))}${String.fromCharCode(97 + (i % 26))}`;
const nomeDe = (i) => `loja-${String(i + 1).padStart(2, "0")}`;

const tabelaDoLedger = (versoes) =>
  [
    "",
    "   Local | Remote           | Time (UTC)            ",
    "  -------|------------------|-----------------------",
    ...versoes.map((v) => `   \` \`   | \`${v}\` | \`${v}\`      `),
    "",
  ].join("\n");

/**
 * Cenário de N lojas, todas prontas: o ledger tem as duas migrations (a nova,
 * 20261192000000, não existe na base que a loja serve → exige prova de objetos
 * "conferir <PROVA> em loja-NN", um run verde por loja), as duas functions
 * estão em dia. `ajuste` troca o comportamento por loja; os contadores contam
 * as chamadas de cada dependência por loja e a concorrência de leitura.
 */
function montar(n, ajuste = {}) {
  const lojas = Array.from({ length: n }, (_, i) => ({
    ref: refDe(i),
    nome: nomeDe(i),
  }));
  const chamadas = {
    migrationList: {},
    listarFuncoes: {},
    baixar: {},
    listarRuns: 0,
    logDoRun: 0,
  };
  const conta = (grupo, chave) => {
    grupo[chave] = (grupo[chave] ?? 0) + 1;
  };
  let emVoo = 0;
  const concorrencia = { maximo: 0 };
  /** Envolve uma leitura por loja para medir quantas rodam ao mesmo tempo. */
  const medir = async (atraso, corpo) => {
    emVoo++;
    concorrencia.maximo = Math.max(concorrencia.maximo, emVoo);
    try {
      if (atraso) await esperar(atraso);
      return await corpo();
    } finally {
      emVoo--;
    }
  };
  const arvore = {
    [SHA]: {
      [ARQUIVO_NOTAS]: JSON.stringify({ "1.5.18": NOTA_VALIDA }),
      "supabase/functions/criar-pagamento/index.ts": "pagamento",
      "supabase/functions/webhook-mercadopago/index.ts": "webhook",
      "supabase/config.toml":
        '[functions."webhook-mercadopago"]\nverify_jwt = false\n',
    },
    [BASE]: {
      "supabase/functions/criar-pagamento/index.ts": "pagamento",
      "supabase/functions/webhook-mercadopago/index.ts": "webhook",
    },
  };
  const canais = {
    ramoDaRelease: "release",
    funcoesNaoPublicadas: [],
    validadeDaEvidenciaHoras: 6,
    provasDeObjetos: [
      { consulta: PROVA, versoes: [VERSAO_NOVA], backfillLedger: "92-202" },
    ],
    canais: Object.fromEntries(
      lojas.map((l) => [
        l.ref,
        {
          nome: l.nome,
          migrations: l.nome,
          functions: l.nome,
          projetosNoMesmoBanco: [],
          functionsPublicaveis: ["criar-pagamento"],
        },
      ]),
    ),
  };
  const sondas = [
    ...lojas.map((l) => ({
      dominio: `${l.nome}.vercel.app`,
      versao: { codeSha: BASE },
      ficha: {
        status: 200,
        caderneta: "hit",
        titulo: l.nome,
        refs: [l.ref],
        estavel: true,
      },
    })),
    {
      dominio: "manut.vercel.app",
      ficha: { status: 503, caderneta: "miss", refs: [] },
    },
  ];
  const runsDeConferir = lojas.map((l, i) => ({
    databaseId: 100 + i,
    displayTitle: `conferir ${PROVA} em ${l.nome}`,
    headSha: OUTRO,
    createdAt: "2026-10-06T19:00:00Z",
    updatedAt: "2026-10-06T19:05:00Z",
    conclusion: "success",
    status: "completed",
  }));
  const logDe = (i) =>
    `VEREDITO-CONSULTA consulta=${PROVA} ref=${lojas[i].ref} sha=${OUTRO} linhas=61 ok_false=0 ok_nao_booleano=0 rol=ok\n`;
  const indiceDoRef = (ref) => lojas.findIndex((l) => l.ref === ref);
  const pacote = (nome) => ({
    nome,
    conteudo: arvore[SHA][`supabase/functions/${nome}/index.ts`],
  });

  const d = {
    politica: {
      projetoVercel: { id: "prj_X", time: "team_Y" },
      lojasSemBackendGerenciado: [],
      enderecosEsperados: [
        { dominio: "manut.vercel.app", estado: "manutencao" },
      ],
      migrationsForaDaRelease: [],
    },
    canais,
    agora: () => AGORA,
    esperaDeRetentativaMs: 0,
    ...(ajuste.lojasEmParalelo !== undefined
      ? { lojasEmParalelo: ajuste.lojasEmParalelo }
      : {}),
    fetchImpl: async (url) => {
      const u = new URL(url);
      if (u.pathname === "/")
        return new Response("<html></html>", {
          status: 503,
          // O porteiro do candidato: a caderneta não conhece o endereço (miss).
          headers: {
            "x-ikcous-porteiro": "sem-loja",
            "x-ikcous-caderneta": "miss",
          },
        });
      return new Response(
        JSON.stringify({
          version: `1.5.18-sha.${SHA.slice(0, 7)}-identity.${IDENT}`,
          codeVersion: "1.5.18",
          codeSha: SHA,
          identityRevision: IDENT,
          source: "database",
          promotable: true,
        }),
        { status: 200 },
      );
    },
    vercelApi: async () => ({
      id: DPL,
      url: "cand.vercel.app",
      target: "production",
      readyState: "READY",
      projectId: "prj_X",
    }),
    inventariar: async () => ({
      origem: "vercel",
      completo: true,
      motivoParcial: null,
      dominios: sondas.map((s) => s.dominio),
      vercel: { ok: true, producaoOficial: DPL_ANTERIOR },
      sondas,
    }),
    conferirFrota: async () => ({
      ok: false,
      resultados: sondas.map((s) => ({ dominio: s.dominio, classe: "OK" })),
      relatorio: "(antes)",
    }),
    promover: async () => {},
    listarMigrationsNoSha: async (sha) =>
      sha === SHA
        ? ["20261190000000_a.sql", `${VERSAO_NOVA}_b.sql`]
        : ["20261190000000_a.sql"],
    listarFuncoesNoSha: async () => ["criar-pagamento", "webhook-mercadopago"],
    lerArquivoNoSha: (sha, caminho) => arvore[sha]?.[caminho] ?? null,
    arvoreIgual: async () => true,
    topoDoRamo: async () => TOPO,
    listarRuns: async (wf) => {
      if (wf === "conferir-banco-da-loja.yml") {
        chamadas.listarRuns++;
        const falha = ajuste.falhaDeRuns?.(chamadas.listarRuns);
        if (falha) throw falha;
        return runsDeConferir;
      }
      return [];
    },
    logDoRun: async (id) => {
      chamadas.logDoRun++;
      return logDe(Number(id) - 100);
    },
    migrationList: async (ref) => {
      conta(chamadas.migrationList, ref);
      return medir(ajuste.atrasoDoLedger?.(indiceDoRef(ref)) ?? 5, async () => {
        const falha = ajuste.falhaDoLedger?.(
          indiceDoRef(ref),
          chamadas.migrationList[ref],
        );
        if (falha) throw falha;
        const versoes = ajuste.ledgerDa?.(indiceDoRef(ref)) ?? [
          "20261190000000",
          VERSAO_NOVA,
        ];
        return tabelaDoLedger(versoes);
      });
    },
    listarFuncoes: async (ref) => {
      conta(chamadas.listarFuncoes, ref);
      const falha = ajuste.falhaDeListarFuncoes?.(
        indiceDoRef(ref),
        chamadas.listarFuncoes[ref],
      );
      if (falha) throw falha;
      return [
        { slug: "criar-pagamento", verify_jwt: true },
        {
          slug: "webhook-mercadopago",
          verify_jwt: ajuste.verifyJwtDoWebhook?.(indiceDoRef(ref)) ?? false,
        },
      ];
    },
    baixarFuncao: async (ref, nome) => {
      conta(chamadas.baixar, `${ref}:${nome}`);
      const falha = ajuste.falhaDeBaixar?.(
        indiceDoRef(ref),
        nome,
        chamadas.baixar[`${ref}:${nome}`],
      );
      if (falha) throw falha;
      const p = pacote(nome);
      const conteudo = ajuste.conteudoBaixado?.(indiceDoRef(ref), nome);
      return [
        {
          caminho: `supabase/functions/${nome}/index.ts`,
          conteudo: conteudo ?? p.conteudo,
        },
      ];
    },
  };
  return { d, chamadas, concorrencia, lojas };
}

const executar = (d) =>
  publicarRelease({ sha: SHA, deploymentId: DPL, promover: false }, d);

const titulosDasLojas = (relatorio) =>
  [...relatorio.matchAll(/^### (loja-\d+) /gm)].map((m) => m[1]);

// ====================================================================
// controle: o cenário base está PRONTO (sem isso, os testes abaixo seriam
// vazios: "bloqueado" por qualquer motivo parece sucesso de teste)
// ====================================================================

Deno.test("paralelo: controle — 10 lojas prontas dão PRONTO, sem bloqueio, e cada loja foi lida", async () => {
  const { d, chamadas, lojas } = montar(10);
  const r = await executar(d);
  assertEquals(r.bloqueios, []);
  assertEquals(r.codigo, 0);
  assertStringIncludes(r.relatorio, "PRONTO");
  for (const l of lojas) assertEquals(chamadas.migrationList[l.ref], 1);
  assertEquals(PRONTIDAO_LOJAS_EM_PARALELO, 8);
});

// ====================================================================
// (b) concorrência: teto de 8, ordem estável
// ====================================================================

Deno.test("paralelo: 20 lojas leem no máximo 8 ao mesmo tempo (e de fato 8), e o relatório sai na ORDEM do inventário mesmo com a primeira loja mais lenta", async () => {
  const { d, concorrencia } = montar(20, {
    // a loja 1 é a mais lenta: no paralelo, termina por último
    atrasoDoLedger: (i) => (i === 0 ? 60 : 10),
  });
  const r = await executar(d);
  assertEquals(r.codigo, 0, JSON.stringify(r.bloqueios));
  assertEquals(concorrencia.maximo, 8, "tem de usar 8 e nunca passar de 8");
  assertEquals(
    titulosDasLojas(r.relatorio),
    Array.from({ length: 20 }, (_, i) => nomeDe(i)),
  );
});

Deno.test("paralelo: os bloqueios saem na ordem das lojas, intercalados como no serial, mesmo com a loja 1 terminando por último", async () => {
  const { d } = montar(8, {
    atrasoDoLedger: (i) => (i === 0 ? 60 : 5),
    // lojas 1, 4 e 7 sem a migration nova no ledger
    ledgerDa: (i) =>
      [0, 3, 6].includes(i)
        ? ["20261190000000"]
        : ["20261190000000", VERSAO_NOVA],
  });
  const r = await executar(d);
  assertEquals(r.codigo, 1);
  const alvos = [...new Set(r.bloqueios.map((b) => b.alvo))];
  assertEquals(
    alvos.map((a) => /loja-\d+/.exec(a)[0]),
    ["loja-01", "loja-04", "loja-07"],
  );
});

Deno.test("paralelo: o limite pedido em deps.lojasEmParalelo vale (1 = serial) e um valor inválido ou maior que o teto cai no padrão 8", async () => {
  for (const [pedido, esperado] of [
    [1, 1],
    [2, 2],
    ["abc", 8],
    [0, 8],
    [10, 8],
    [-3, 8],
  ]) {
    const { d, concorrencia } = montar(20, { lojasEmParalelo: pedido });
    const r = await executar(d);
    assertEquals(r.codigo, 0);
    assertEquals(concorrencia.maximo, esperado, `pedido ${pedido}`);
  }
});

// ====================================================================
// (c) progresso por loja: stderr, nunca stdout nem o resultado (01/12/2026)
//
// Com 300 lojas o ensaio leva mais de uma hora e não escrevia NADA até o fim:
// ninguém sabia se estava andando ou travado. Cada loja lida agora emite UMA
// linha por `deps.progresso` (nas dependências reais, o stderr). O relatório
// (stdout), o JSON e o veredito são os mesmos de antes.
// ====================================================================

const LINHA_DE_PROGRESSO =
  /^prontidão (\d+)\/(\d+) ([a-z]{20}) (ok|BLOQUEIO) em \d+(?:\.\d)?s$/;

/** Roda o cenário recolhendo as linhas de progresso que o portão emitiu. */
async function comProgresso(n, ajuste = {}, extra = {}) {
  const linhas = [];
  const { d, ...resto } = montar(n, ajuste);
  d.progresso = (linha) => linhas.push(linha);
  Object.assign(d, extra);
  const r = await executar(d);
  return { r, linhas, d, ...resto };
}

Deno.test("progresso: uma linha por loja, na forma curta, com n/total crescendo de 1 até o total", async () => {
  const { r, linhas, lojas } = await comProgresso(12);
  assertEquals(r.codigo, 0, JSON.stringify(r.bloqueios));
  assertEquals(linhas.length, 12);
  const lidas = linhas.map((l) => LINHA_DE_PROGRESSO.exec(l));
  for (const [i, m] of lidas.entries())
    assert(m, `linha fora da forma curta: ${linhas[i]}`);
  assertEquals(
    lidas.map((m) => Number(m[1])),
    Array.from({ length: 12 }, (_, i) => i + 1),
  );
  for (const m of lidas) assertEquals(m[2], "12");
  // cada loja aparece uma vez, identificada só pelo ref (nada além disso)
  assertEquals(lidas.map((m) => m[3]).sort(), lojas.map((l) => l.ref).sort());
  for (const m of lidas) assertEquals(m[4], "ok");
});

Deno.test("progresso: loja que bloqueia sai como BLOQUEIO e as outras como ok, com o mesmo veredito de antes", async () => {
  const ajuste = {
    // lojas 3 e 7 sem a migration nova no ledger
    ledgerDa: (i) =>
      i === 2 || i === 6 ? ["20261190000000"] : ["20261190000000", VERSAO_NOVA],
  };
  const { r, linhas, lojas } = await comProgresso(9, ajuste);
  const semProgresso = await executar(montar(9, ajuste).d);
  assertEquals(r.codigo, 1);
  const estado = new Map(
    linhas.map((l) => {
      const m = LINHA_DE_PROGRESSO.exec(l);
      assert(m, l);
      return [m[3], m[4]];
    }),
  );
  for (const [i, l] of lojas.entries())
    assertEquals(
      estado.get(l.ref),
      i === 2 || i === 6 ? "BLOQUEIO" : "ok",
      `loja ${i + 1}`,
    );
  // a linha de progresso não muda nada do que o portão decide
  assertEquals(r.codigo, semProgresso.codigo);
  assertEquals(r.bloqueios, semProgresso.bloqueios);
  assertEquals(r.relatorio, semProgresso.relatorio);
});

Deno.test("progresso: o relatório (stdout), o JSON e o código são IDÊNTICOS com e sem progresso, e a linha não vaza para o relatório", async () => {
  const ajuste = {
    ledgerDa: (i) =>
      i === 1 ? ["20261190000000"] : ["20261190000000", VERSAO_NOVA],
  };
  const { r, linhas } = await comProgresso(6, ajuste);
  const sem = await executar(montar(6, ajuste).d);
  assertEquals(linhas.length, 6);
  assertEquals(r.relatorio, sem.relatorio);
  assertEquals(resumoEmJson(r, "t"), resumoEmJson(sem, "t"));
  assertEquals(r.codigo, sem.codigo);
  for (const l of linhas) assert(!r.relatorio.includes(l), l);
  assert(!r.relatorio.includes("prontidão 1/"));
});

Deno.test("progresso: sem deps.progresso não escreve nada (quem monta as dependências escolhe o destino)", async () => {
  const escritas = [];
  const original = process.stderr.write;
  process.stderr.write = (...a) => {
    escritas.push(String(a[0]));
    return true;
  };
  try {
    const r = await executar(montar(5).d);
    assertEquals(r.codigo, 0);
  } finally {
    process.stderr.write = original;
  }
  assertEquals(
    escritas.filter((e) => e.includes("prontidão")),
    [],
  );
});

Deno.test("progresso: se o destino da linha QUEBRAR, o portão decide igual (a linha nunca bloqueia nem libera)", async () => {
  const ajuste = {
    ledgerDa: (i) =>
      i === 0 ? ["20261190000000"] : ["20261190000000", VERSAO_NOVA],
  };
  const { d } = montar(6, ajuste);
  d.progresso = () => {
    throw new Error("stderr fechado");
  };
  const quebrado = await executar(d);
  const normal = await executar(montar(6, ajuste).d);
  assertEquals(quebrado.codigo, normal.codigo);
  assertEquals(quebrado.bloqueios, normal.bloqueios);
  assertEquals(quebrado.relatorio, normal.relatorio);
  assertEquals(quebrado.codigo, 1);
});

Deno.test("progresso: a falha de leitura numa loja continua derrubando o portão (sem linha de ok para ela)", async () => {
  const { d } = montar(6);
  const linhas = [];
  d.progresso = (l) => linhas.push(l);
  const lerOriginal = d.lerArquivoNoSha;
  d.lerArquivoNoSha = (sha, caminho) => {
    if (caminho === "supabase/functions/criar-pagamento/index.ts")
      throw new Error("leitura do git quebrou");
    return lerOriginal(sha, caminho);
  };
  await assertRejects(() => executar(d), Error, "leitura do git quebrou");
  assertEquals(linhas, []);
});

Deno.test("progresso: loja só-front (lojasSemBackendGerenciado) não conta no total nem emite linha", async () => {
  const { d, lojas } = montar(5);
  d.politica.lojasSemBackendGerenciado = [{ ref: lojas[2].ref }];
  const linhas = [];
  d.progresso = (l) => linhas.push(l);
  await executar(d);
  const lidas = linhas.map((l) => LINHA_DE_PROGRESSO.exec(l));
  for (const [i, m] of lidas.entries()) assert(m, linhas[i]);
  assertEquals(lidas.length, 4);
  for (const m of lidas) assertEquals(m[2], "4");
  assert(!lidas.some((m) => m[3] === lojas[2].ref));
});

Deno.test("progresso: o tempo da loja vem do relógio injetado, em segundos com uma casa", async () => {
  let agoraMs = 1_000_000;
  const { d } = montar(3, { lojasEmParalelo: 1 });
  d.relogioMs = () => agoraMs;
  const lerLedger = d.migrationList;
  // cada loja "leva" 2,5 s de relógio
  d.migrationList = async (ref) => {
    agoraMs += 2500;
    return lerLedger(ref);
  };
  const linhas = [];
  d.progresso = (l) => linhas.push(l);
  await executar(d);
  assertEquals(linhas.length, 3);
  for (const l of linhas) assertStringIncludes(l, " em 2.5s");
});

Deno.test("progresso: o identificador é só o ref (nunca o nome, o domínio, token ou URL), e caractere estranho do inventário não passa", async () => {
  const sujo = "abcdefghij\x1b[31mXYZ klmnopqrst";
  const l = linhaDeProgressoDaProntidao({
    indice: 0,
    total: 1,
    ref: sujo,
    pront: { problemas: [], funcoes: [] },
    ms: 1234,
  });
  assertEquals(l.includes("\x1b"), false);
  assertEquals(l.includes(" klm"), false);
  assertEquals(l.split("\n").length, 1);
  assertEquals(
    linhaDeProgressoDaProntidao({
      indice: 2,
      total: 9,
      ref: refDe(3),
      pront: { problemas: ["x"], funcoes: [] },
      ms: 12_345,
    }),
    `prontidão 3/9 ${refDe(3)} BLOQUEIO em 12.3s`,
  );
  assertEquals(
    linhaDeProgressoDaProntidao({
      indice: 0,
      total: 9,
      ref: refDe(0),
      pront: { problemas: [], funcoes: [{ estado: "NAO_PRONTA" }] },
      ms: 0,
    }),
    `prontidão 1/9 ${refDe(0)} BLOQUEIO em 0.0s`,
  );
  assertEquals(
    linhaDeProgressoDaProntidao({
      indice: 0,
      total: 9,
      ref: refDe(0),
      pront: { problemas: [], funcoes: [{ estado: "DERIVA_ANTIGA" }] },
      ms: 400,
    }),
    `prontidão 1/9 ${refDe(0)} ok em 0.4s`,
  );
  // loja sem canal (pront nulo): o portão a bloqueia depois, a linha também
  assertEquals(
    linhaDeProgressoDaProntidao({
      indice: 0,
      total: 1,
      ref: refDe(0),
      pront: null,
      ms: 0,
    }),
    `prontidão 1/1 ${refDe(0)} BLOQUEIO em 0.0s`,
  );
});

Deno.test("progresso real: dependenciasReais escreve a linha no STDERR e nada no stdout", async () => {
  const err = [];
  const out = [];
  const origErr = process.stderr.write;
  const origOut = process.stdout.write;
  process.stderr.write = (...a) => {
    err.push(String(a[0]));
    return true;
  };
  process.stdout.write = (...a) => {
    out.push(String(a[0]));
    return true;
  };
  try {
    await comDependenciasReais(async (reais) => {
      assertEquals(typeof reais.progresso, "function");
      reais.progresso(`prontidão 1/2 ${refDe(0)} ok em 1.0s`);
    });
  } finally {
    process.stderr.write = origErr;
    process.stdout.write = origOut;
  }
  assertEquals(err, [`prontidão 1/2 ${refDe(0)} ok em 1.0s\n`]);
  assertEquals(out, []);
});

// ====================================================================
// (d) mesmo veredito que o serial
// ====================================================================

Deno.test("paralelo: o resultado com 12 lojas é IDÊNTICO ao serial (relatório, bloqueios e código), com falhas misturadas", async () => {
  const ajuste = {
    atrasoDoLedger: (i) => (i % 3 === 0 ? 30 : 4),
    // loja 3: migration faltando; loja 6: verify_jwt errado; loja 9: ledger sem acesso
    ledgerDa: (i) =>
      i === 2 ? ["20261190000000"] : ["20261190000000", VERSAO_NOVA],
    // loja 6: o webhook no ar exige JWT, o config.toml do SHA diz que não
    verifyJwtDoWebhook: (i) => i === 5,
    falhaDoLedger: (i) => (i === 8 ? new Error("sem acesso ao projeto") : null),
  };
  const serial = await executar(
    montar(12, { ...ajuste, lojasEmParalelo: 1 }).d,
  );
  const quatro = await executar(
    montar(12, { ...ajuste, lojasEmParalelo: 4 }).d,
  );
  const padrao = await executar(montar(12, ajuste).d);
  assert(serial.bloqueios.length >= 3, "o cenário tem de bloquear de verdade");
  assertEquals(serial.codigo, 1);
  for (const par of [quatro, padrao]) {
    assertEquals(par.codigo, serial.codigo);
    assertEquals(par.bloqueios, serial.bloqueios);
    assertEquals(par.relatorio, serial.relatorio);
  }
});

Deno.test("paralelo: com todas as lojas prontas, serial e paralelo dão o mesmo relatório (30 lojas)", async () => {
  const serial = await executar(montar(30, { lojasEmParalelo: 1 }).d);
  const paralelo = await executar(montar(30).d);
  assertEquals(serial.codigo, 0);
  assertEquals(paralelo.relatorio, serial.relatorio);
});

// ====================================================================
// (c) nova tentativa: só rede/tempo esgotado, uma vez só
// ====================================================================

Deno.test("retentativa: falha de rede UMA vez no ledger de uma loja → 1 nova tentativa e passa; as outras lojas não são repetidas", async () => {
  const { d, chamadas, lojas } = montar(6, {
    falhaDoLedger: (i, tentativa) =>
      i === 2 && tentativa === 1 ? falhaDeRede() : null,
  });
  const r = await executar(d);
  assertEquals(r.bloqueios, []);
  assertEquals(r.codigo, 0);
  assertEquals(chamadas.migrationList[lojas[2].ref], 2);
  for (const i of [0, 1, 3, 4, 5])
    assertEquals(chamadas.migrationList[lojas[i].ref], 1);
});

Deno.test("retentativa: falha de rede PERSISTENTE → exatamente 2 tentativas (sem laço), a loja BLOQUEIA e as outras seguem", async () => {
  const { d, chamadas, lojas } = montar(6, {
    falhaDoLedger: (i) =>
      i === 2 ? falhaDeRede("supabase link falhou: ETIMEDOUT") : null,
  });
  const r = await executar(d);
  assertEquals(r.codigo, 1);
  assertEquals(chamadas.migrationList[lojas[2].ref], 2);
  const motivos = r.bloqueios
    .filter((b) => b.alvo.includes(lojas[2].ref))
    .map((b) => b.motivo);
  assertEquals(motivos.length, 1);
  assertStringIncludes(motivos[0], "ledger não lido");
  assertStringIncludes(motivos[0], "ETIMEDOUT");
  assertStringIncludes(motivos[0], "nova tentativa");
  // nenhuma outra loja foi bloqueada
  assertEquals(
    r.bloqueios.filter((b) => !b.alvo.includes(lojas[2].ref)),
    [],
  );
});

Deno.test("retentativa: falha REAL (sem a marca de transitória) NÃO é repetida e bloqueia", async () => {
  const { d, chamadas, lojas } = montar(5, {
    falhaDoLedger: (i) =>
      i === 1 ? new Error("supabase link falhou: Invalid access token") : null,
  });
  const r = await executar(d);
  assertEquals(r.codigo, 1);
  assertEquals(chamadas.migrationList[lojas[1].ref], 1, "sem nova tentativa");
  assertEquals(
    r.bloqueios.filter((b) => b.alvo.includes(lojas[1].ref)).length,
    1,
  );
});

Deno.test("retentativa: migration FALTANDO no ledger não é erro de leitura: lê UMA vez, bloqueia, e não repete nada", async () => {
  const { d, chamadas, lojas } = montar(5, {
    ledgerDa: (i) =>
      i === 3 ? ["20261190000000"] : ["20261190000000", VERSAO_NOVA],
  });
  const r = await executar(d);
  assertEquals(r.codigo, 1);
  assertEquals(chamadas.migrationList[lojas[3].ref], 1);
  const motivos = r.bloqueios
    .filter((b) => b.alvo.includes(lojas[3].ref))
    .map((b) => b.motivo);
  assert(motivos.length >= 1);
  assertStringIncludes(motivos.join(" | "), VERSAO_NOVA);
  assertEquals(
    r.bloqueios.filter((b) => !b.alvo.includes(lojas[3].ref)),
    [],
  );
});

Deno.test("retentativa: download de function com falha de rede UMA vez passa na 2ª; persistente vira 'download falhou' e BLOQUEIA", async () => {
  const uma = montar(4, {
    falhaDeBaixar: (i, nome, tentativa) =>
      i === 1 && nome === "criar-pagamento" && tentativa === 1
        ? falhaDeRede("supabase functions falhou: i/o timeout")
        : null,
  });
  const r1 = await executar(uma.d);
  assertEquals(r1.bloqueios, []);
  assertEquals(uma.chamadas.baixar[`${uma.lojas[1].ref}:criar-pagamento`], 2);

  const sempre = montar(4, {
    falhaDeBaixar: (i, nome) =>
      i === 1 && nome === "criar-pagamento"
        ? falhaDeRede("supabase functions falhou: i/o timeout")
        : null,
  });
  const r2 = await executar(sempre.d);
  assertEquals(r2.codigo, 1);
  assertEquals(
    sempre.chamadas.baixar[`${sempre.lojas[1].ref}:criar-pagamento`],
    2,
  );
  assertStringIncludes(
    r2.bloqueios.map((b) => b.motivo).join(" | "),
    "download falhou",
  );
});

Deno.test("retentativa: listar functions com falha de rede UMA vez passa; falha real vira bloqueio sem repetir", async () => {
  const uma = montar(3, {
    falhaDeListarFuncoes: (i, t) => (i === 0 && t === 1 ? falhaDeRede() : null),
  });
  assertEquals((await executar(uma.d)).bloqueios, []);
  assertEquals(uma.chamadas.listarFuncoes[uma.lojas[0].ref], 2);

  const real = montar(3, {
    falhaDeListarFuncoes: (i) => (i === 0 ? new Error("boom") : null),
  });
  const r = await executar(real.d);
  assertEquals(r.codigo, 1);
  assertEquals(real.chamadas.listarFuncoes[real.lojas[0].ref], 1);
});

Deno.test("retentativa: a lista de runs do GitHub com falha de rede UMA vez é lida de novo; a prova da loja não vira 'não lida'", async () => {
  const { d, chamadas } = montar(4, {
    falhaDeRuns: (chamada) =>
      chamada === 1
        ? falhaDeRede("gh run falhou: HTTP 502: Bad Gateway")
        : null,
  });
  const r = await executar(d);
  assertEquals(r.bloqueios, []);
  assertEquals(r.codigo, 0);
  assert(chamadas.listarRuns >= 2, "a leitura que falhou foi repetida");
});

// ====================================================================
// fail-closed: exceção inesperada continua derrubando o portão
// ====================================================================

Deno.test("paralelo: exceção inesperada numa loja REJEITA o portão (nada é promovido), só depois de todas as leituras em curso terminarem", async () => {
  const { d, concorrencia } = montar(8);
  const lerOriginal = d.lerArquivoNoSha;
  // só a leitura do pacote esperado de uma function dentro da prontidão joga
  d.lerArquivoNoSha = (sha, caminho) => {
    if (caminho === "supabase/functions/criar-pagamento/index.ts")
      throw new Error("leitura do git quebrou");
    return lerOriginal(sha, caminho);
  };
  await assertRejects(() => executar(d), Error, "leitura do git quebrou");
  // ninguém ficou lendo no escuro depois da rejeição
  await esperar(80);
  assert(concorrencia.maximo <= PRONTIDAO_LOJAS_EM_PARALELO);
});

// ====================================================================
// peças: mapearEmParalelo, comUmaRetentativa, classificação da falha
// ====================================================================

Deno.test("mapearEmParalelo: devolve na ORDEM da entrada, respeita o limite e aceita lista vazia", async () => {
  assertEquals(await mapearEmParalelo([], 4, async (x) => x), []);
  let emVoo = 0;
  let maximo = 0;
  const saida = await mapearEmParalelo(
    [50, 5, 5, 5, 5, 5, 5],
    3,
    async (ms, i) => {
      emVoo++;
      maximo = Math.max(maximo, emVoo);
      await esperar(ms);
      emVoo--;
      return `${i}:${ms}`;
    },
  );
  assertEquals(saida, ["0:50", "1:5", "2:5", "3:5", "4:5", "5:5", "6:5"]);
  assertEquals(maximo, 3);
});

Deno.test("mapearEmParalelo: com falhas espera TODAS terminarem e rejeita com a PRIMEIRA falha na ordem da entrada (não a primeira no tempo)", async () => {
  const terminadas = [];
  await assertRejects(
    () =>
      mapearEmParalelo([0, 1, 2, 3, 4], 5, async (x) => {
        if (x === 1) {
          await esperar(40);
          throw new Error("falha do item 1");
        }
        if (x === 3) throw new Error("falha do item 3 (mais rápida)");
        await esperar(10);
        terminadas.push(x);
        return x;
      }),
    Error,
    "falha do item 1",
  );
  assertEquals(terminadas.sort(), [0, 2, 4]);
});

Deno.test("comUmaRetentativa: transitória 1x → 2 chamadas e devolve; 2x → rejeita após 2 chamadas; não transitória → 1 chamada", async () => {
  let n = 0;
  assertEquals(
    await comUmaRetentativa(
      async () => {
        n++;
        if (n === 1) throw falhaDeRede();
        return "ok";
      },
      { esperaMs: 0 },
    ),
    "ok",
  );
  assertEquals(n, 2);

  n = 0;
  await assertRejects(
    () =>
      comUmaRetentativa(
        async () => {
          n++;
          throw falhaDeRede("ECONNRESET");
        },
        { esperaMs: 0 },
      ),
    Error,
    "ECONNRESET",
  );
  assertEquals(n, 2);

  n = 0;
  await assertRejects(
    () =>
      comUmaRetentativa(
        async () => {
          n++;
          throw new Error("real");
        },
        { esperaMs: 0 },
      ),
    Error,
    "real",
  );
  assertEquals(n, 1);

  // marca só vale com `transitorio === true` exato (string/1 não valem)
  n = 0;
  await assertRejects(() =>
    comUmaRetentativa(
      async () => {
        n++;
        throw Object.assign(new Error("x"), { transitorio: "true" });
      },
      { esperaMs: 0 },
    ),
  );
  assertEquals(n, 1);
});

Deno.test("falhaDeComandoEhTransitoria: tempo esgotado e rede SIM; token inválido, 401/404, comando ausente, saída estourada e erro desconhecido NÃO", () => {
  const timeout = { killed: true, signal: "SIGTERM", code: null };
  assertEquals(falhaDeComandoEhTransitoria(timeout, ""), true);
  for (const s of [
    "Error: connect ECONNRESET 1.2.3.4:443",
    "dial tcp: lookup api.supabase.com: i/o timeout",
    "Get https://x: net/http: TLS handshake timeout",
    "HTTP 502: Bad Gateway (https://api.github.com/repos/x/actions/runs)",
    "HTTP 429: API rate limit exceeded",
    "unexpected status 503: upstream unavailable",
    "getaddrinfo EAI_AGAIN api.supabase.com",
    "read tcp 1.2.3.4: connection reset by peer",
    "unexpected EOF",
  ]) {
    assertEquals(
      falhaDeComandoEhTransitoria({ code: 1 }, s),
      true,
      `devia ser transitória: ${s}`,
    );
  }
  for (const s of [
    "Invalid access token format",
    "HTTP 401: Bad credentials",
    "HTTP 404: Not Found",
    "HTTP 403: Resource not accessible by integration",
    "Cannot find project ref. Have you run supabase link?",
    'relation "x" does not exist',
    "",
  ]) {
    assertEquals(
      falhaDeComandoEhTransitoria({ code: 1 }, s),
      false,
      `NÃO devia ser transitória: ${s}`,
    );
  }
  assertEquals(falhaDeComandoEhTransitoria({ code: "ENOENT" }, ""), false);
  assertEquals(
    falhaDeComandoEhTransitoria(
      { killed: true, code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" },
      "",
    ),
    false,
  );
  assertEquals(falhaDeComandoEhTransitoria(undefined, undefined), false);
});

// ====================================================================
// listarRuns real: cache da PROMESSA (várias lojas pedindo juntas)
// ====================================================================

async function comDependenciasReais(corpo, opcoes) {
  if (Deno.build.os !== "windows")
    return await corpo(dependenciasReais(opcoes));
  const dir = Deno.makeTempDirSync();
  Deno.mkdirSync(`${dir}/node_modules/vercel/dist`, { recursive: true });
  Deno.writeTextFileSync(`${dir}/vercel.cmd`, "");
  Deno.writeTextFileSync(`${dir}/node_modules/vercel/dist/vc.js`, "");
  const antes = Deno.env.get("PATH") ?? "";
  Deno.env.set("PATH", `${dir};${antes}`);
  try {
    return await corpo(dependenciasReais(opcoes));
  } finally {
    Deno.env.set("PATH", antes);
    Deno.removeSync(dir, { recursive: true });
  }
}

Deno.test("listarRuns real: 4 lojas pedindo a lista ao MESMO tempo geram UMA chamada ao gh", async () => {
  let chamadas = 0;
  const rodarGh = async () => {
    chamadas++;
    await esperar(20);
    return JSON.stringify([{ databaseId: 1 }]);
  };
  await comDependenciasReais(
    async (reais) => {
      const listas = await Promise.all(
        [1, 2, 3, 4].map(() => reais.listarRuns("conferir-banco-da-loja.yml")),
      );
      for (const l of listas) assertEquals(l, [{ databaseId: 1 }]);
    },
    { rodarGh },
  );
  assertEquals(chamadas, 1);
});

Deno.test("listarRuns real: falha NÃO fica guardada no cache — a nova tentativa chama o gh de novo e a lista boa passa a valer", async () => {
  let chamadas = 0;
  const rodarGh = async () => {
    chamadas++;
    await esperar(5);
    if (chamadas === 1) throw falhaDeRede("gh run falhou: HTTP 502");
    return JSON.stringify([{ databaseId: 7 }]);
  };
  await comDependenciasReais(
    async (reais) => {
      await assertRejects(
        () => reais.listarRuns("conferir-banco-da-loja.yml"),
        Error,
        "HTTP 502",
      );
      assertEquals(await reais.listarRuns("conferir-banco-da-loja.yml"), [
        { databaseId: 7 },
      ]);
      // e agora sim em cache
      await reais.listarRuns("conferir-banco-da-loja.yml");
    },
    { rodarGh },
  );
  assertEquals(chamadas, 2);
});

// ====================================================================
// (a) a prova certa numa lista longa (janela de 1000 já está na base)
// ====================================================================

Deno.test("prova: 10 lojas, 150 runs de conferência — a prova na posição 126 é achada, e o run MAIS NOVO do título decide (vermelho novo vence verde antigo)", async () => {
  const lojas = Array.from({ length: 10 }, (_, i) => nomeDe(i));
  const runs = [];
  // 15 rodadas de 10 lojas, da mais nova (posição 0) para a mais antiga (149).
  // loja-07 e loja-08 só têm run do título certo a partir da rodada 12 (posição
  // >= 120, fora da janela antiga de 100); antes disso há runs de OUTRA consulta.
  // loja-07: verde na rodada 12. loja-08: vermelho na 12 e verde na 13.
  for (let rodada = 0; rodada < 15; rodada++) {
    for (const loja of lojas) {
      const i = runs.length;
      const soDeOutraConsulta =
        (loja === "loja-07" || loja === "loja-08") && rodada < 12;
      runs.push({
        databaseId: 1000 + i,
        displayTitle: `conferir ${soDeOutraConsulta ? "8a-outra" : PROVA} em ${loja}`,
        headSha: OUTRO,
        createdAt: new Date(AGORA - 60_000 - i * 60_000).toISOString(),
        updatedAt: new Date(AGORA - 30_000 - i * 60_000).toISOString(),
        conclusion: loja === "loja-08" && rodada === 12 ? "failure" : "success",
        status: "completed",
      });
    }
  }
  assertEquals(runs.length, 150);
  const posicaoDe = (loja) =>
    runs.findIndex((r) => r.displayTitle === `conferir ${PROVA} em ${loja}`);
  assertEquals(posicaoDe("loja-07"), 126);
  assert(
    posicaoDe("loja-07") >= 120,
    "a prova tem de estar fora dos 100 primeiros",
  );
  const lidos = [];
  // como o `gh run list --limit N` real: devolve só os N primeiros
  const rodarGh = async (args) => {
    const workflow = args[args.indexOf("--workflow") + 1];
    if (workflow !== "conferir-banco-da-loja.yml") return "[]"; // sem apply nenhum
    const limite = Number(args[args.indexOf("--limit") + 1]);
    lidos.push(limite);
    return JSON.stringify(runs.slice(0, limite));
  };
  await comDependenciasReais(
    async (reais) => {
      // o ref do veredito é o do projeto Supabase (20 letras), não o nome da loja
      const refDaLoja = (loja) => refDe(Number(loja.slice(-2)) - 1);
      const prova = (loja) =>
        evidenciaDaProva({
          consulta: PROVA,
          projeto: loja,
          projetosNoMesmoBanco: [],
          ref: refDaLoja(loja),
          sha: SHA,
          topo: TOPO,
          validadeHoras: 6,
          agora: AGORA,
          deps: {
            listarRuns: reais.listarRuns,
            arvoreIgual: async () => true,
            logDoRun: async () =>
              `VEREDITO-CONSULTA consulta=${PROVA} ref=${refDaLoja(loja)} sha=${OUTRO} linhas=5 ok_false=0 ok_nao_booleano=0 rol=ok
`,
          },
        });
      const sete = await prova("loja-07");
      assertEquals(sete.ok, true, sete.motivo);
      const oito = await prova("loja-08");
      assertEquals(oito.ok, false);
      assertStringIncludes(oito.motivo, "terminou failure");
      const dez = await prova("loja-10");
      assertEquals(dez.ok, true, dez.motivo);
    },
    { rodarGh },
  );
  assertEquals(lidos.length, 1, "a lista é lida uma vez só para as provas");
  assert(lidos[0] >= 150, `janela de ${lidos[0]} runs não cobre os 150`);
});

Deno.test("comUmaRetentativa: respeita Retry-After (segundos e data HTTP) com teto seguro de 30s e ignora valores inválidos", async () => {
  const medir = async (erro, opcoes = {}) => {
    const esperas = [];
    let n = 0;
    const res = await comUmaRetentativa(
      async () => {
        n++;
        if (n === 1) throw erro;
        return "ok";
      },
      {
        esperaMs: 0,
        dormir: async (ms) => {
          esperas.push(ms);
        },
        agora: () => AGORA,
        ...opcoes,
      },
    );
    assertEquals(res, "ok");
    assertEquals(n, 2);
    return esperas;
  };

  assertEquals(
    await medir(
      Object.assign(new Error("HTTP 429; Retry-After: 6"), {
        transitorio: true,
      }),
    ),
    [6000],
  );
  assertEquals(
    await medir(
      Object.assign(new Error("HTTP 429"), {
        transitorio: true,
        retryAfter: "90",
      }),
    ),
    [30_000],
  );
  assertEquals(
    await medir(
      Object.assign(new Error("HTTP 429"), {
        transitorio: true,
        retryAfter: new Date(AGORA + 12_000).toUTCString(),
      }),
    ),
    [12_000],
  );
  assertEquals(
    await medir(
      Object.assign(new Error("HTTP 429"), {
        transitorio: true,
        retryAfter: "lixo",
      }),
      { esperaMs: 150 },
    ),
    [150],
  );
  assertEquals(TETO_ESPERA_RETENTATIVA_MS, 30_000);
});

Deno.test("comRetentativaNasLeiturasCli: idempotente (nunca retenta 2x2=4 quando aplicado duas vezes ou dentro de publicarRelease) e preserva objeto sem funções CLI", async () => {
  const semFuncoes = { marca: "portao", canais: {} };
  assertEquals(comRetentativaNasLeiturasCli(semFuncoes), semFuncoes);
  assertEquals(Object.keys(comRetentativaNasLeiturasCli(semFuncoes)), [
    "marca",
    "canais",
  ]);

  let chamadas = 0;
  const base = {
    migrationList: async () => {
      chamadas++;
      throw falhaDeRede("supabase link falhou: HTTP 502");
    },
    outraLeitura: async () => {
      throw falhaDeRede("nao envolve fora das 4 leituras CLI");
    },
  };
  const uma = comRetentativaNasLeiturasCli(base, { esperaMs: 0 });
  const duas = comRetentativaNasLeiturasCli(uma, { esperaMs: 0 });
  await assertRejects(
    () => duas.migrationList(refDe(0)),
    Error,
    "nova tentativa",
  );
  assertEquals(chamadas, 2, "aplicar duas vezes nunca vira 4 tentativas");
  // outraLeitura não é das 4 leituras CLI: não foi embrulhada
  assertEquals(uma.outraLeitura, base.outraLeitura);

  // passando deps já embrulhados por comRetentativaNasLeiturasCli para publicarRelease: também fica em 2 tentativas
  const {
    d,
    chamadas: ch,
    lojas,
  } = montar(2, {
    falhaDoLedger: (i) =>
      i === 0 ? falhaDeRede("supabase link falhou: ETIMEDOUT") : null,
  });
  const preEmbrulhado = comRetentativaNasLeiturasCli(d, { esperaMs: 0 });
  const r = await executar(preEmbrulhado);
  assertEquals(r.codigo, 1);
  assertEquals(
    ch.migrationList[lojas[0].ref],
    2,
    "publicarRelease não embrulha de novo quem já tem retentativa",
  );
});

// ====================================================================
// T54-A: downloads paralelos por loja (teto 4) + cache de arvoreIgual
// e arquivosEsperados (sem nunca pular baixarFuncao)
// ====================================================================

Deno.test("T54-A prontidaoDaLoja: baixa até 4 functions em paralelo por loja, mantém ordem exata de funcoes e falhasDeLeitura e não pula function inalterada", async () => {
  assertEquals(DOWNLOADS_EM_PARALELO_POR_LOJA, 4);
  assertEquals(PRONTIDAO_LOJAS_EM_PARALELO, 8);

  const nomes = [
    "fn-1",
    "fn-2",
    "fn-3",
    "fn-4",
    "fn-5",
    "fn-6",
    "fn-7",
    "fn-8",
  ];
  const arvore = { [SHA]: {}, [BASE]: {} };
  for (const n of nomes) {
    arvore[SHA][`supabase/functions/${n}/index.ts`] =
      `export const n = "${n}";`;
    arvore[BASE][`supabase/functions/${n}/index.ts`] =
      `export const n = "${n}";`;
  }
  const atraso = {
    "fn-1": 60,
    "fn-2": 45,
    "fn-5": 5,
    "fn-6": 10,
    "fn-7": 25,
    "fn-8": 20,
  };
  let emVoo = 0;
  let maxEmVoo = 0;
  const baixadas = [];

  const deps = {
    migrationList: async () => tabelaDoLedger(["20261190000000"]),
    listarMigrationsNoSha: async () => ["20261190000000_a.sql"],
    lerArquivoNoSha: (sha, caminho) => arvore[sha]?.[caminho] ?? null,
    listarFuncoes: async () => [
      { slug: "fn-1", verify_jwt: true },
      { slug: "fn-2", verify_jwt: true },
      // fn-3 ausente do ar (não baixa)
      { slug: "fn-4", verify_jwt: false }, // verify_jwt divergente (não baixa)
      { slug: "fn-5", verify_jwt: true },
      { slug: "fn-6", verify_jwt: true },
      { slug: "fn-7", verify_jwt: true },
      { slug: "fn-8", verify_jwt: true },
    ],
    baixarFuncao: async (_ref, nome) => {
      baixadas.push(nome);
      emVoo++;
      maxEmVoo = Math.max(maxEmVoo, emVoo);
      try {
        await esperar(atraso[nome] ?? 10);
        if (nome === "fn-2") throw new Error("falha lenta fn-2");
        if (nome === "fn-5") throw new Error("falha rapida fn-5");
        // fn-6 tem drift manual mesmo sendo idêntica entre BASE e SHA!
        const conteudo =
          nome === "fn-6"
            ? 'export const n = "drift-manual";'
            : arvore[SHA][`supabase/functions/${nome}/index.ts`];
        return [{ caminho: `supabase/functions/${nome}/index.ts`, conteudo }];
      } finally {
        emVoo--;
      }
    },
  };

  const r = await prontidaoDaLoja(
    { ref: refDe(0), shasServidos: [BASE] },
    { nome: "loja-01", migrations: "loja-01", functions: "loja-01" },
    {
      sha: SHA,
      deps,
      requeridas: ["20261190000000"],
      funcoesDoSha: nomes,
      verifyJwt: {},
      canais: { provasDeObjetos: [] },
      agora: AGORA,
      topo: TOPO,
    },
  );

  assertEquals(
    maxEmVoo,
    4,
    "deve baixar em paralelo respeitando exatamente o teto de 4 por loja",
  );
  // Nenhuma function presente com verify_jwt ok foi pulada, mesmo igual entre BASE e SHA
  assertEquals([...baixadas].sort(), [
    "fn-1",
    "fn-2",
    "fn-5",
    "fn-6",
    "fn-7",
    "fn-8",
  ]);
  // Ordem 100% determinística idêntica a funcoesDoSha
  assertEquals(
    r.funcoes.map((f) => [f.nome, f.estado]),
    [
      ["fn-1", "EM_DIA"],
      ["fn-2", "NAO_PRONTA"],
      ["fn-3", "DERIVA_ANTIGA"],
      ["fn-4", "NAO_PRONTA"],
      ["fn-5", "NAO_PRONTA"],
      ["fn-6", "DERIVA_ANTIGA"],
      ["fn-7", "EM_DIA"],
      ["fn-8", "EM_DIA"],
    ],
  );
  // fn-2 terminou em 45ms e fn-5 em 5ms, mas falhasDeLeitura sai na ordem de funcoesDoSha
  assertEquals(r.falhasDeLeitura, [
    "function fn-2: download falhou: falha lenta fn-2",
    "function fn-5: download falhou: falha rapida fn-5",
  ]);
  // Lista vazia de functions não falha nem baixa nada
  const vazia = await prontidaoDaLoja(
    { ref: refDe(0), shasServidos: [BASE] },
    { nome: "loja-01", migrations: "loja-01", functions: "loja-01" },
    {
      sha: SHA,
      deps,
      requeridas: ["20261190000000"],
      funcoesDoSha: [],
      verifyJwt: {},
      canais: { provasDeObjetos: [] },
      agora: AGORA,
      topo: TOPO,
    },
  );
  assertEquals(vazia.funcoes, []);
  assertEquals(vazia.falhasDeLeitura, []);

  // Com base desconhecida (loja servindo 0 SHAs), drift manual em fn-6 vira NAO_PRONTA
  const semBase = await prontidaoDaLoja(
    { ref: refDe(0), shasServidos: [] },
    { nome: "loja-01", migrations: "loja-01", functions: "loja-01" },
    {
      sha: SHA,
      deps,
      requeridas: ["20261190000000"],
      funcoesDoSha: ["fn-6"],
      verifyJwt: {},
      canais: { provasDeObjetos: [] },
      agora: AGORA,
      topo: TOPO,
    },
  );
  assertEquals(semBase.funcoes[0].nome, "fn-6");
  assertEquals(semBase.funcoes[0].estado, "NAO_PRONTA");
});

Deno.test("T54-A arvoreIgual: memoiza exit 0 e exit 1 com deduplicação in-flight, e NÃO envenena cache em exit 128, timeout ou exceção", async () => {
  const chamadas = [];
  let falhar128UmaVez = true;
  let falharTransitorioUmaVez = true;
  let falharSincronoUmaVez = true;

  const rodarGit = (args) => {
    chamadas.push(args.join(" "));
    const a = args[2];
    const b = args[3];
    if (a === SHA && b === BASE) {
      return esperar(20).then(() => "");
    }
    if (a === SHA && b === OUTRO) {
      return esperar(20).then(() => {
        throw Object.assign(new Error("git diff falhou"), { codigoSaida: 1 });
      });
    }
    if (a === SHA && b === TOPO) {
      if (falhar128UmaVez) {
        falhar128UmaVez = false;
        return esperar(10).then(() => {
          throw Object.assign(new Error("git diff falhou: fatal: bad object"), {
            codigoSaida: 128,
          });
        });
      }
      return Promise.resolve("");
    }
    if (a === BASE && b === OUTRO) {
      if (falharTransitorioUmaVez) {
        falharTransitorioUmaVez = false;
        return esperar(10).then(() => {
          throw Object.assign(new Error("git diff falhou: timeout"), {
            transitorio: true,
            killed: true,
          });
        });
      }
      return Promise.resolve("");
    }
    if (a === BASE && b === TOPO) {
      if (falharSincronoUmaVez) {
        falharSincronoUmaVez = false;
        throw new Error("falha sincrona no spawn");
      }
      return Promise.resolve("");
    }
    return Promise.resolve("");
  };

  await comDependenciasReais(
    async (reais) => {
      // 1) exit 0 concorrente: 4 chamadas simultâneas + 1 posterior → 1 chamada ao git
      const caminhos = ["supabase/migrations"];
      const iguais = await Promise.all([
        reais.arvoreIgual(SHA, BASE, caminhos),
        reais.arvoreIgual(SHA, BASE, caminhos),
        reais.arvoreIgual(SHA, BASE, caminhos),
        reais.arvoreIgual(SHA, BASE, caminhos),
      ]);
      // mutar o array original não pode afetar a chave nem o cache
      caminhos.push("outro");
      assertEquals(iguais, [true, true, true, true]);
      assertEquals(
        await reais.arvoreIgual(SHA, BASE, ["supabase/migrations"]),
        true,
      );
      assertEquals(
        chamadas.filter((c) => c.includes(`${SHA} ${BASE}`)).length,
        1,
      );

      // 2) exit 1 concorrente: 3 chamadas simultâneas + 1 posterior → 1 chamada ao git
      const diferentes = await Promise.all([
        reais.arvoreIgual(SHA, OUTRO, ["supabase/functions"]),
        reais.arvoreIgual(SHA, OUTRO, ["supabase/functions"]),
        reais.arvoreIgual(SHA, OUTRO, ["supabase/functions"]),
      ]);
      assertEquals(diferentes, [false, false, false]);
      assertEquals(
        await reais.arvoreIgual(SHA, OUTRO, ["supabase/functions"]),
        false,
      );
      assertEquals(
        chamadas.filter((c) => c.includes(`${SHA} ${OUTRO}`)).length,
        1,
      );

      // 3) exit 128 concorrente (commit ausente antes de git fetch): NÃO fica em cache nem preso em in-flight!
      const concorrentes128 = await Promise.all([
        reais.arvoreIgual(SHA, TOPO, ["supabase/migrations"]),
        reais.arvoreIgual(SHA, TOPO, ["supabase/migrations"]),
      ]);
      assertEquals(concorrentes128, [false, false]);
      assertEquals(
        await reais.arvoreIgual(SHA, TOPO, ["supabase/migrations"]),
        true,
        "após git fetch (exit 0), deve reexecutar e devolver true",
      );
      // agora sim o true está em cache
      assertEquals(
        await reais.arvoreIgual(SHA, TOPO, ["supabase/migrations"]),
        true,
      );
      assertEquals(
        chamadas.filter((c) => c.includes(`${SHA} ${TOPO}`)).length,
        2,
      );

      // 4) timeout / transitorio: NÃO fica em cache
      assertEquals(
        await reais.arvoreIgual(BASE, OUTRO, ["supabase/migrations"]),
        false,
      );
      assertEquals(
        await reais.arvoreIgual(BASE, OUTRO, ["supabase/migrations"]),
        true,
      );
      assertEquals(
        chamadas.filter((c) => c.includes(`${BASE} ${OUTRO}`)).length,
        2,
      );

      // 5) exceção síncrona no spawn: NÃO fica presa em in-flight nem em cache
      assertEquals(
        await reais.arvoreIgual(BASE, TOPO, ["supabase/migrations"]),
        false,
      );
      assertEquals(
        await reais.arvoreIgual(BASE, TOPO, ["supabase/migrations"]),
        true,
      );
      assertEquals(
        chamadas.filter((c) => c.includes(`${BASE} ${TOPO}`)).length,
        2,
      );

      // 6) entradas inválidas devolvem false sem chamar git
      const antes = chamadas.length;
      assertEquals(await reais.arvoreIgual("curto", BASE, ["a"]), false);
      assertEquals(await reais.arvoreIgual(SHA, BASE, null), false);
      assertEquals(await reais.arvoreIgual(SHA, BASE, [123]), false);
      assertEquals(chamadas.length, antes);
    },
    { rodarGit },
  );
});

Deno.test("T54-A rodar + git real: distingue exit 0, exit 1 e exit 128 (bad object) pelo codigoSaida real", async () => {
  const dir = Deno.makeTempDirSync({ prefix: "t54a-git-" });
  const env = {
    ...Deno.env.toObject(),
    GIT_AUTHOR_NAME: "Teste",
    GIT_AUTHOR_EMAIL: "teste@example.com",
    GIT_COMMITTER_NAME: "Teste",
    GIT_COMMITTER_EMAIL: "teste@example.com",
  };
  const g = (args) => rodar("git", ["-C", dir, ...args], { env });
  try {
    await g(["init", "-q"]);
    Deno.writeTextFileSync(`${dir}/a.txt`, "v1\n");
    await g(["add", "a.txt"]);
    await g(["commit", "-q", "-m", "c1"]);
    const c1 = (await g(["rev-parse", "HEAD"])).trim();
    Deno.writeTextFileSync(`${dir}/a.txt`, "v2\n");
    await g(["add", "a.txt"]);
    await g(["commit", "-q", "-m", "c2"]);
    const c2 = (await g(["rev-parse", "HEAD"])).trim();

    // exit 0
    await g(["diff", "--quiet", c1, c1, "--", "a.txt"]);
    // exit 1 (diferença real)
    const e1 = await assertRejects(() =>
      g(["diff", "--quiet", c1, c2, "--", "a.txt"]),
    );
    assertEquals(e1.codigoSaida, 1);
    // exit 128 (commit ausente)
    const e128 = await assertRejects(() =>
      g(["diff", "--quiet", "0".repeat(40), c2, "--", "a.txt"]),
    );
    assertEquals(e128.codigoSaida, 128);

    // fio completo com criarArvoreIgual sobre git real: exit 0 e exit 1 memoizam, exit 128 não
    let chamadasGit = 0;
    const arvoreIgualReal = criarArvoreIgual((args) => {
      chamadasGit++;
      return g(args);
    });
    assertEquals(await arvoreIgualReal(c1, c1, ["a.txt"]), true);
    assertEquals(await arvoreIgualReal(c1, c1, ["a.txt"]), true);
    assertEquals(chamadasGit, 1);
    assertEquals(await arvoreIgualReal(c1, c2, ["a.txt"]), false);
    assertEquals(await arvoreIgualReal(c1, c2, ["a.txt"]), false);
    assertEquals(chamadasGit, 2);
    assertEquals(await arvoreIgualReal("0".repeat(40), c2, ["a.txt"]), false);
    assertEquals(await arvoreIgualReal("0".repeat(40), c2, ["a.txt"]), false);
    assertEquals(chamadasGit, 4, "exit 128 real não fica em cache");
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

// Windows: a linha de comando para em 32.767 caracteres (CreateProcessW). Em
// 08/12/2026 a lista da prontidão (migrations + consultas de prova) passou
// disso, o git nem abriu (ENAMETOOLONG) e a trava dizia que o topo era diferente.
const CAMINHOS_LONGOS = Array.from(
  { length: 409 },
  (_, i) => `scripts/publicacao/consultas/${"x".repeat(60)}-${i}.sql`,
);

/** Dublê do git: guarda os caminhos de cada chamada e falha onde `falhar` mandar. */
function gitEmLotes(falhar = () => null) {
  const lotes = [];
  const executar = (args) => {
    assertEquals(args.slice(0, 5), ["diff", "--quiet", SHA, BASE, "--"]);
    lotes.push(args.slice(5));
    const erro = falhar(lotes.length);
    return erro ? Promise.reject(erro) : Promise.resolve("");
  };
  return { lotes, executar };
}

const saiuCom = (codigoSaida) =>
  Object.assign(new Error("git diff falhou"), { codigoSaida });

Deno.test("arvoreIgual em lotes: 409 caminhos longos vão em lotes de até 100, todos, em ordem, uma vez só", async () => {
  assert(CAMINHOS_LONGOS.join(" ").length > 32767);
  const git = gitEmLotes();
  const arvoreIgual = criarArvoreIgual(git.executar);
  const concorrentes = await Promise.all([
    arvoreIgual(SHA, BASE, CAMINHOS_LONGOS),
    arvoreIgual(SHA, BASE, CAMINHOS_LONGOS),
  ]);
  assertEquals(concorrentes, [true, true]);
  assertEquals(
    git.lotes.map((l) => l.length),
    [100, 100, 100, 100, 9],
  );
  assertEquals(git.lotes.flat(), CAMINHOS_LONGOS);
  assertEquals(await arvoreIgual(SHA, BASE, CAMINHOS_LONGOS), true);
  assertEquals(git.lotes.length, 5, "o true fica em cache");
});

Deno.test("arvoreIgual em lotes: exit 1 no 3º lote dá false, para ali e fica em cache", async () => {
  const git = gitEmLotes((n) => (n === 3 ? saiuCom(1) : null));
  const arvoreIgual = criarArvoreIgual(git.executar);
  assertEquals(await arvoreIgual(SHA, BASE, CAMINHOS_LONGOS), false);
  assertEquals(git.lotes.length, 3, "não chama os lotes seguintes");
  assertEquals(await arvoreIgual(SHA, BASE, CAMINHOS_LONGOS), false);
  assertEquals(git.lotes.length, 3, "o false determinístico não relê");
});

Deno.test("arvoreIgual em lotes: erro que não é exit 1 no 2º lote dá false e NÃO fica em cache", async () => {
  const git = gitEmLotes((n) => (n === 2 ? saiuCom(128) : null));
  const arvoreIgual = criarArvoreIgual(git.executar);
  assertEquals(await arvoreIgual(SHA, BASE, CAMINHOS_LONGOS), false);
  assertEquals(git.lotes.length, 2);
  assertEquals(await arvoreIgual(SHA, BASE, CAMINHOS_LONGOS), true);
  assertEquals(git.lotes.length, 7, "recomeça do 1º lote");
  assertEquals(git.lotes.slice(2).flat(), CAMINHOS_LONGOS);
});

Deno.test('arvoreIgual em lotes: pathspec mágico (":...") não se divide, e lista vazia é uma chamada só', async () => {
  const comExclude = [
    ...CAMINHOS_LONGOS.slice(0, 150),
    ":(exclude)supabase/migrations/x.sql",
  ];
  const magico = gitEmLotes();
  assertEquals(
    await criarArvoreIgual(magico.executar)(SHA, BASE, comExclude),
    true,
  );
  assertEquals(magico.lotes, [comExclude]);

  const vazia = gitEmLotes();
  assertEquals(await criarArvoreIgual(vazia.executar)(SHA, BASE, []), true);
  assertEquals(vazia.lotes, [[]]);
});

Deno.test("T54-A arquivosEsperados em cache: 10 lojas no mesmo SHA lêem cada function 1 vez só, com isolamento total entre leitores distintos e proteção contra mutação", async () => {
  const { d } = montar(10);
  const lerOriginal = d.lerArquivoNoSha;
  const leituras = new Map();
  d.lerArquivoNoSha = (sha, caminho) => {
    const chave = `${sha}:${caminho}`;
    leituras.set(chave, (leituras.get(chave) ?? 0) + 1);
    return lerOriginal(sha, caminho);
  };

  const r = await executar(d);
  assertEquals(r.codigo, 0, JSON.stringify(r.bloqueios));
  // 10 lojas compartilham SHA e BASE: cada function é lida 1 única vez (nunca 10x!)
  assertEquals(
    leituras.get(`${SHA}:supabase/functions/criar-pagamento/index.ts`),
    1,
  );
  assertEquals(
    leituras.get(`${BASE}:supabase/functions/criar-pagamento/index.ts`),
    1,
  );

  // Diretamente em prontidaoDaLoja: 10 lojas com o mesmo leitor lêem exatamente 1x por (sha, nome)
  let leiturasPront = 0;
  const leitorCompartilhado = (sha, caminho) => {
    leiturasPront++;
    return lerOriginal(sha, caminho);
  };
  const depsPront = {
    migrationList: async () => tabelaDoLedger(["20261190000000"]),
    listarMigrationsNoSha: async () => ["20261190000000_a.sql"],
    lerArquivoNoSha: leitorCompartilhado,
    listarFuncoes: async () => [{ slug: "criar-pagamento", verify_jwt: true }],
    baixarFuncao: async () => [
      {
        caminho: "supabase/functions/criar-pagamento/index.ts",
        conteudo: "pagamento",
      },
    ],
  };
  for (let i = 0; i < 10; i++) {
    const p = await prontidaoDaLoja(
      { ref: refDe(i), shasServidos: [BASE] },
      { nome: nomeDe(i), migrations: nomeDe(i), functions: nomeDe(i) },
      {
        sha: SHA,
        deps: depsPront,
        requeridas: ["20261190000000"],
        funcoesDoSha: ["criar-pagamento"],
        verifyJwt: {},
        canais: { provasDeObjetos: [] },
        agora: AGORA,
        topo: TOPO,
      },
    );
    assertEquals(p.funcoes[0].estado, "EM_DIA");
  }
  // 1 leitura para SHA + 1 leitura para BASE = 2 (para 10 lojas!)
  assertEquals(leiturasPront, 2);

  // Isolamento + imutabilidade direta via helper arquivosEsperadosNoSha
  let chamadasA = 0;
  let chamadasB = 0;
  const leitorA = (_sha, c) => {
    chamadasA++;
    return c === "supabase/functions/f/index.ts" ? "vA" : null;
  };
  const leitorB = (_sha, c) => {
    chamadasB++;
    return c === "supabase/functions/f/index.ts" ? "vB" : null;
  };
  const m1 = arquivosEsperadosNoSha(leitorA, SHA, "f");
  m1.set("supabase/functions/f/index.ts", "MUTADO");
  m1.clear();
  const m2 = arquivosEsperadosNoSha(leitorA, SHA, "f");
  const m3 = arquivosEsperadosNoSha(leitorB, SHA, "f");
  assertEquals(chamadasA, 1, "mesmo leitor usa cache");
  assertEquals(chamadasB, 1, "leitor distinto é 100% isolado");
  assertEquals(m2.get("supabase/functions/f/index.ts"), "vA");
  assertEquals(m3.get("supabase/functions/f/index.ts"), "vB");

  // Erro no leitor não fica em cache
  let falhar = true;
  let tentativas = 0;
  const leitorComErro = () => {
    tentativas++;
    if (falhar) {
      falhar = false;
      throw new Error("falha passageira");
    }
    return "recuperado";
  };
  let erro = null;
  try {
    arquivosEsperadosNoSha(leitorComErro, SHA, "f");
  } catch (e) {
    erro = e;
  }
  assertStringIncludes(String(erro?.message), "falha passageira");
  const recuperado = arquivosEsperadosNoSha(leitorComErro, SHA, "f");
  assertEquals(recuperado.get("supabase/functions/f/index.ts"), "recuperado");
  assertEquals(tentativas, 2);
});
