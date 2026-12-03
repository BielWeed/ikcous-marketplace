// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * Plano C7 Bloco B — fatia B-F2 (B3 + B4 + B5 + B7 + B8 + B9):
 * integração de `exigencia-da-release.mjs` no portão `publicar-release.mjs` +
 * provas de ponta a ponta (todas as dependências são dublês; nenhuma rede,
 * nenhum CLI, nenhum banco real).
 *
 * O QUE ESTES TESTES PROVAM:
 *  - B3 (`contextoDaRelease`): calcula `exigencia` uma vez com `base` opcional;
 *    sem `base`, falha fechada (`vazia: false`) sem leituras extras na base;
 *    com `base` equivalente a `sha`, `vazia: true`; erro em `lerArquivoNoSha`
 *    ou arquivo ausente na base -> `vazia: false` sem derrubar `contextoDaRelease`.
 *  - B4 (`prontidaoDaLoja`): separa as 4 falhas de leitura (`ledger não lido`,
 *    `migrations da base não lidas`, `functions não listadas`, `download falhou`)
 *    em `falhasDeLeitura: string[]` e marca `falhaDeLeitura: true` na function
 *    cujo download falhou; faltas conhecidas (migration ausente no ledger,
 *    function ausente, verify_jwt divergente, conteúdo diferente, download vazio,
 *    base indefinida) NUNCA entram em `falhasDeLeitura`.
 *  - B5 (Regra 1): loja comum só com falha de leitura + exigência vazia +
 *    quarentena ligada -> pulada e avisada (`codigo: 0`, `bloqueios: []`,
 *    `avisos: [{ ref, nome, motivo }]`, `--promover` promove); bloqueia sempre
 *    quando exigência não é vazia, quarentena desligada/ausente/torta, loja é
 *    protegida (IKCOUS/Savy/canário), `lojasQueNuncaDormem` ou canário inválidos,
 *    `baseUnicaDaFrota` é null (SHAs divergentes ou 2 SHAs), há falta conhecida
 *    junto da falha de leitura, ou function não pronta sem falha de leitura.
 *    Múltiplas falhas de leitura na MESMA loja viram 1 único aviso e não geram
 *    falso bloco "Functions que faltam em loja".
 *  - B7 (Teto na troca do site): acima de `max(tetoDeLojas, ceil(tetoPercentual%
 *    × lojas ativas assinantes))`, todos os avisos voltam a ser bloqueios +
 *    bloqueio global "lojas puladas demais: problema da ferramenta ou da versão"
 *    e `avisos` fica vazio; denominador exclui adormecidas e lojas de teste;
 *    percentual arredonda para cima (100 -> 5, 101 -> 6).
 *  - B8 (Relatório e `--json`): seção "Lojas puladas nesta versão (continuam
 *    como estão; consertar depois)" aparece só com aviso, antes da seção 4;
 *    `resumoEmJson` traz `puladas: [{ ref, nome, motivo }]` (e `[]` sem aviso)
 *    sem vazar chave pública nem segredo.
 *  - B9 (`avaliarEnsaio`): lê o retorno real de `publicarRelease` com
 *    `codigo: 0`, `bloqueios: []`, `avisos: [...]` como `verde: true`; mantém
 *    `codigo: 0` com `bloqueios` não vazio como `verde: false`.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { avaliarEnsaio } from "../scripts/frota/orquestrador/frota.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import {
  arquivosEsperados,
  contextoDaRelease,
  prontidaoDaLoja,
  publicarRelease,
  resumoEmJson,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "a1580759629ae0568f76923a0daff6287a21f780";
const BASE = "07a12ddd33aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OUTRO = "b".repeat(40);
const TOPO = "c".repeat(40);
const IDENT = "e".repeat(64);
const DPL = "dpl_NovoC7B2";
const DPL_ANTERIOR = "dpl_AnteriorC7B2";
const AGORA = Date.parse("2026-12-03T12:00:00Z");

const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const LOJA_A = "lojacomumaabbbbbbbbb";

const ARQUIVO_NOTAS = "src/novidades/notas-das-versoes.json";
const NOTA_VALIDA = {
  titulo: "Atualização do app",
  novidades: [],
  correcoes: ["Correção só de interface."],
  melhorias: [],
};

/** Ref sintético de 20 letras para frotas de 20 a 105 lojas. */
function refSintetico(i) {
  const a = String.fromCharCode(97 + Math.floor(i / 26));
  const b = String.fromCharCode(97 + (i % 26));
  return `lojasinteticabdois${a}${b}`;
}

function chaveSintetica(ref) {
  return `sb_publishable_teste_${ref}`;
}

function tabelaDoLedger(versoes) {
  return [
    "",
    "   Local | Remote           | Time (UTC)            ",
    "  -------|------------------|-----------------------",
    ...versoes.map((v) => `   \` \`   | \`${v}\` | \`${v}\`      `),
    "",
  ].join("\n");
}

function versaoJson(sha = SHA, versao = "1.5.262") {
  return JSON.stringify({
    version: `${versao}-sha.${sha.slice(0, 7)}-identity.${IDENT}`,
    codeVersion: versao,
    codeSha: sha,
    identityRevision: IDENT,
    source: "database",
    promotable: true,
  });
}

function sondaAtiva(dominio, ref, titulo, sha = BASE) {
  return {
    dominio,
    chavePublica: chaveSintetica(ref),
    versao: { codeSha: sha },
    ficha: {
      status: 200,
      caderneta: "hit",
      titulo,
      refs: [ref],
      estavel: true,
    },
  };
}

function sondaAdormecida(dominio, ref) {
  return {
    dominio,
    ficha: {
      status: 503,
      caderneta: "hit",
      porteiro: "adormecida",
      estado: "adormecida",
      refPorteiro: ref,
      refs: [],
      estavel: true,
    },
  };
}

/**
 * Monta um cenário completo e autocontido de `publicarRelease` com
 * exigência VAZIA por padrão (mesmas migrations, config.toml e functions entre
 * `BASE` e `SHA`, quarentena LIGADA por padrão para testar Bloco B).
 */
function montarCenario(opcoes = {}) {
  const {
    lojasExtras = [{ ref: LOJA_A, nome: "Loja Comum A", projeto: "loja-a" }],
    lojasAdormecidas = [],
    lojasDeTeste = [],
    incluirCanarioEmCaf = true,
    migrationsBase = ["20261190000000_init.sql", "20261192000000_cupons.sql"],
    migrationsSha = ["20261190000000_init.sql", "20261192000000_cupons.sql"],
    arvoreBaseExtra = {},
    arvoreShaExtra = {},
    shasPorRef = {},
    falhaLedger = new Set(),
    falhaListarFuncoes = new Set(),
    falhaDownload = new Map(), // ref -> Set(nomeFn)
    ledgerFaltando = new Map(), // ref -> string[] (substitui ledger)
    verifyJwtNoAr = new Map(), // ref -> Record<fn, boolean>
    noArOverride = new Map(), // ref -> Record<fn, Map | null | []>
    politicaExtra = {},
    canaisExtra = {},
  } = opcoes;
  const quarentena = Object.hasOwn(opcoes, "quarentena")
    ? opcoes.quarentena
    : { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 };
  const lojasQueNuncaDormem = Object.hasOwn(opcoes, "lojasQueNuncaDormem")
    ? opcoes.lojasQueNuncaDormem
    : [
        { ref: CAF, nome: "IKCOUS" },
        { ref: SAVY, nome: "Savy" },
      ];
  const canaisMapa = {
    [CAF]: {
      nome: "IKCOUS",
      ...(incluirCanarioEmCaf ? { canario: true } : {}),
      migrations: "ikcous-publicada",
      functions: "ikcous-publicada",
      functionsPublicaveis: ["criar-pagamento", "webhook-mercadopago"],
      enderecoDeReserva: "ickous-marketplace.vercel.app",
    },
    [SAVY]: {
      nome: "Savy",
      migrations: "savy",
      functions: "savy",
      functionsPublicaveis: ["criar-pagamento", "webhook-mercadopago"],
      enderecoDeReserva: "savycollection.vercel.app",
    },
  };
  for (const l of [...lojasExtras, ...lojasAdormecidas]) {
    canaisMapa[l.ref] = {
      nome: l.nome,
      ...(l.canario ? { canario: true } : {}),
      migrations: l.projeto,
      functions: l.projeto,
      functionsPublicaveis: ["criar-pagamento", "webhook-mercadopago"],
      enderecoDeReserva: `${l.projeto}.vercel.app`,
    };
  }
  const canais = {
    ramoDaRelease: "claude/app-major-upgrade-wmc8x2",
    funcoesNaoPublicadas: ["send-order-whatsapp"],
    validadeDaEvidenciaHoras: 6,
    provasDeObjetos: [],
    canais: canaisMapa,
    ...canaisExtra,
  };
  const politica = {
    projetoVercel: { id: "prj_X", escopo: "time-x" },
    lojasSemBackendGerenciado: lojasDeTeste.map((t) => ({
      ref: t.ref,
      nome: t.nome,
    })),
    ...(lojasQueNuncaDormem !== undefined ? { lojasQueNuncaDormem } : {}),
    enderecosEsperados: [],
    migrationsForaDaRelease: [],
    ...(quarentena !== undefined ? { quarentena } : {}),
    ...politicaExtra,
  };

  const tomlBase = [
    '[functions."criar-pagamento"]',
    "verify_jwt = true",
    '[functions."webhook-mercadopago"]',
    "verify_jwt = false",
    "",
  ].join("\n");
  const arvoreComum = {
    "scripts/frota/politica.json": JSON.stringify({
      migrationsForaDaRelease: politica.migrationsForaDaRelease ?? [],
    }),
    "scripts/frota/canais-de-backend.json": JSON.stringify({
      funcoesNaoPublicadas: canais.funcoesNaoPublicadas ?? [],
      canais: canais.canais,
    }),
    "supabase/migrations/20261190000000_init.sql":
      "CREATE TABLE t1 (id int);\n",
    "supabase/migrations/20261192000000_cupons.sql":
      "CREATE TABLE t2 (id int);\n",
    "supabase/config.toml": tomlBase,
    "supabase/functions/criar-pagamento/index.ts":
      'import { a } from "../_shared/mp.ts";\nexport const fn = () => a;\n',
    "supabase/functions/_shared/mp.ts": "export const a = 1;\n",
    "supabase/functions/webhook-mercadopago/index.ts": "export const wh = 1;\n",
    "supabase/functions/send-order-whatsapp/index.ts": "export const wa = 1;\n",
  };
  const arvore = {
    [BASE]: { ...arvoreComum, ...arvoreBaseExtra },
    [SHA]: {
      ...arvoreComum,
      [ARQUIVO_NOTAS]: JSON.stringify({ "1.5.262": NOTA_VALIDA }),
      ...arvoreShaExtra,
    },
  };
  const migrationsPorSha = {
    [BASE]: migrationsBase,
    [SHA]: migrationsSha,
  };

  const ativas = [
    { ref: CAF, nome: "IKCOUS", dominio: "ickous-marketplace.vercel.app" },
    { ref: SAVY, nome: "Savy", dominio: "savycollection.vercel.app" },
    ...lojasExtras.map((l) => ({
      ref: l.ref,
      nome: l.nome,
      dominio: `${l.projeto}.vercel.app`,
    })),
    ...lojasDeTeste.map((t) => ({
      ref: t.ref,
      nome: t.nome,
      dominio: `${t.projeto}.vercel.app`,
    })),
  ];

  const sondas = [];
  for (const a of ativas) {
    const shas = shasPorRef[a.ref] ?? [BASE];
    if (shas.length === 1) {
      sondas.push(sondaAtiva(a.dominio, a.ref, a.nome, shas[0]));
    } else {
      for (const [idx, s] of shas.entries()) {
        sondas.push(
          sondaAtiva(
            idx === 0 ? a.dominio : `alias-${idx}-${a.dominio}`,
            a.ref,
            a.nome,
            s,
          ),
        );
      }
    }
  }
  for (const d of lojasAdormecidas) {
    sondas.push(sondaAdormecida(`${d.projeto}.vercel.app`, d.ref));
  }

  const chamadas = { promover: [], lerBase: [] };
  const pacoteSha = (nome) =>
    arquivosEsperados(nome, (c) => arvore[SHA][c] ?? null);
  const versoesPadrao = migrationsSha
    .map((m) => /^(\d{13,14})_/.exec(m)?.[1])
    .filter(Boolean);

  const deps = {
    politica,
    canais,
    agora: () => AGORA,
    esperar: async () => {},
    fetchImpl: async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") {
        return new Response("<html></html>", {
          status: 503,
          headers: {
            "x-ikcous-porteiro": "sem-loja",
            "x-ikcous-caderneta": "miss",
          },
        });
      }
      return new Response(versaoJson(SHA, "1.5.262"), { status: 200 });
    },
    vercelApi: async () => ({
      id: DPL,
      url: "cand-c7.vercel.app",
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
    conferirFrota: async (_p, _sha, inventarioPronto) => {
      if (inventarioPronto) {
        return {
          ok: false,
          resultados: [
            ...ativas.map((a) => ({
              dominio: a.dominio,
              classe: "ENDERECO_ANTIGO",
            })),
            ...lojasAdormecidas.map((d) => ({
              dominio: `${d.projeto}.vercel.app`,
              classe: "ADORMECIDA",
            })),
          ],
          relatorio: "(antes)",
        };
      }
      return {
        ok: true,
        resultados: [],
        relatorio: "(depois)",
        vercel: { ok: true, producaoOficial: DPL },
      };
    },
    promover: async (id) => {
      chamadas.promover.push(id);
    },
    listarMigrationsNoSha: async (sha) => migrationsPorSha[sha] ?? [],
    listarFuncoesNoSha: async () => [
      "_shared",
      "criar-pagamento",
      "webhook-mercadopago",
      "send-order-whatsapp",
    ],
    lerArquivoNoSha: (sha, caminho) => {
      if (sha === BASE) chamadas.lerBase.push(caminho);
      return arvore[sha]?.[caminho] ?? null;
    },
    arvoreIgual: async (a, b, caminhos) => {
      if (a === TOPO || b === TOPO) return true;
      for (const c of caminhos) {
        if (c === "supabase/migrations") {
          const mA = migrationsPorSha[a] ?? [];
          const mB = migrationsPorSha[b] ?? [];
          if (mA.length !== mB.length || mA.some((x, i) => x !== mB[i]))
            return false;
          for (const f of mA) {
            const p = `supabase/migrations/${f}`;
            if ((arvore[a]?.[p] ?? null) !== (arvore[b]?.[p] ?? null))
              return false;
          }
          continue;
        }
        if ((arvore[a]?.[c] ?? null) !== (arvore[b]?.[c] ?? null)) return false;
      }
      return true;
    },
    topoDoRamo: async () => TOPO,
    listarRuns: async () => [],
    logDoRun: async () => "",
    migrationList: async (ref) => {
      if (falhaLedger.has(ref))
        throw new Error(`sem acesso ao ledger de ${ref}`);
      return tabelaDoLedger(ledgerFaltando.get(ref) ?? versoesPadrao);
    },
    listarFuncoes: async (ref) => {
      if (falhaListarFuncoes.has(ref))
        throw new Error(`API de functions indisponível para ${ref}`);
      const override = noArOverride.get(ref) ?? {};
      const vj = verifyJwtNoAr.get(ref) ?? {};
      const nomes = ["criar-pagamento", "webhook-mercadopago"].filter(
        (n) => override[n] !== null,
      );
      return nomes.map((slug) => ({
        slug,
        verify_jwt: vj[slug] ?? slug !== "webhook-mercadopago",
      }));
    },
    baixarFuncao: async (ref, nome) => {
      if (falhaDownload.get(ref)?.has(nome))
        throw new Error(`download HTTP 502 em ${nome}`);
      const override = noArOverride.get(ref)?.[nome];
      if (Array.isArray(override)) return override;
      const mapa = override instanceof Map ? override : pacoteSha(nome);
      return [...mapa].map(([caminho, conteudo]) => ({ caminho, conteudo }));
    },
  };

  return { deps, chamadas, politica, canais, arvore };
}

// ============================================================================
// B3 — contextoDaRelease calcula `exigencia` uma vez (com `base` opcional)
// ============================================================================

Deno.test("B3: contextoDaRelease com base equivalente devolve exigencia.vazia === true; sem base ou com erro de leitura -> false", async () => {
  const { deps, chamadas, politica, canais } = montarCenario();

  // Sem `base` (compatibilidade com chamadores antigos): falha fechada e sem leituras extras na base.
  const semBase = await contextoDaRelease({ sha: SHA, politica, canais, deps });
  assertEquals(semBase.exigencia.vazia, false);
  assert(semBase.exigencia.itens.length > 0);
  assertEquals(chamadas.lerBase, []);

  // Com `base` equivalente a `sha`: exigência vazia.
  const comBase = await contextoDaRelease({
    sha: SHA,
    base: BASE,
    politica,
    canais,
    deps,
  });
  assertEquals(comBase.exigencia, { vazia: true, itens: [] });

  // Com `lerArquivoNoSha` lançando na leitura da `base`: contextoDaRelease NÃO lança, exigência = false.
  const lerOriginal = deps.lerArquivoNoSha;
  const comErroBase = await contextoDaRelease({
    sha: SHA,
    base: BASE,
    politica,
    canais,
    deps: {
      ...deps,
      lerArquivoNoSha: (s, c) => {
        if (s === BASE && c === "supabase/config.toml")
          throw new Error("git show falhou na base");
        return lerOriginal(s, c);
      },
    },
  });
  assertEquals(comErroBase.exigencia.vazia, false);
  assertStringIncludes(comErroBase.exigencia.itens.join(" "), "git show");
});

// ============================================================================
// B4 — prontidaoDaLoja separa as 4 falhas de leitura de faltas conhecidas
// ============================================================================

Deno.test("B4: prontidaoDaLoja preenche falhasDeLeitura para as 4 falhas de leitura e marca falhaDeLeitura:true na function", async () => {
  const loja = {
    ref: LOJA_A,
    titulo: "Loja Comum A",
    dominios: ["loja-a.vercel.app"],
    shasServidos: [BASE],
  };

  // 1. Falha no ledger
  {
    const { deps, politica, canais } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
    });
    const ctx = await contextoDaRelease({ sha: SHA, politica, canais, deps });
    const pront = await prontidaoDaLoja(loja, canais.canais[LOJA_A], {
      sha: SHA,
      deps,
      requeridas: ctx.requeridas,
      funcoesDoSha: ctx.funcoesDoSha,
      verifyJwt: ctx.verifyJwt,
      canais,
      agora: AGORA,
      topo: ctx.topo,
    });
    assertEquals(pront.ledgerLido, false);
    assertEquals(pront.falhasDeLeitura.length, 1);
    assertStringIncludes(pront.falhasDeLeitura[0], "ledger não lido");
    assert(pront.problemas.includes(pront.falhasDeLeitura[0]));
  }

  // 2. Falha ao listar migrations da base
  {
    const { deps, politica, canais } = montarCenario();
    const ctx = await contextoDaRelease({ sha: SHA, politica, canais, deps });
    const listarOrig = deps.listarMigrationsNoSha;
    const pront = await prontidaoDaLoja(loja, canais.canais[LOJA_A], {
      sha: SHA,
      deps: {
        ...deps,
        listarMigrationsNoSha: async (s) => {
          if (s === BASE) throw new Error("git ls-tree da base falhou");
          return listarOrig(s);
        },
      },
      requeridas: ctx.requeridas,
      funcoesDoSha: ctx.funcoesDoSha,
      verifyJwt: ctx.verifyJwt,
      canais,
      agora: AGORA,
      topo: ctx.topo,
    });
    assert(
      pront.falhasDeLeitura.some((m) => m.includes("migrations da base")),
      JSON.stringify(pront.falhasDeLeitura),
    );
    assert(
      pront.problemas.some((m) => m.includes("migrations da base")),
      JSON.stringify(pront.problemas),
    );
  }

  // 3. Falha ao listar functions da loja
  {
    const { deps, politica, canais } = montarCenario({
      falhaListarFuncoes: new Set([LOJA_A]),
    });
    const ctx = await contextoDaRelease({ sha: SHA, politica, canais, deps });
    const pront = await prontidaoDaLoja(loja, canais.canais[LOJA_A], {
      sha: SHA,
      deps,
      requeridas: ctx.requeridas,
      funcoesDoSha: ctx.funcoesDoSha,
      verifyJwt: ctx.verifyJwt,
      canais,
      agora: AGORA,
      topo: ctx.topo,
    });
    assertEquals(pront.falhasDeLeitura.length, 1);
    assertStringIncludes(pront.falhasDeLeitura[0], "functions não listadas");
    assert(pront.problemas.includes(pront.falhasDeLeitura[0]));
  }

  // 4. Falha no download de uma function
  {
    const { deps, politica, canais } = montarCenario({
      falhaDownload: new Map([[LOJA_A, new Set(["criar-pagamento"])]]),
    });
    const ctx = await contextoDaRelease({ sha: SHA, politica, canais, deps });
    const pront = await prontidaoDaLoja(loja, canais.canais[LOJA_A], {
      sha: SHA,
      deps,
      requeridas: ctx.requeridas,
      funcoesDoSha: ctx.funcoesDoSha,
      verifyJwt: ctx.verifyJwt,
      canais,
      agora: AGORA,
      topo: ctx.topo,
    });
    assertEquals(pront.falhasDeLeitura.length, 1);
    assertStringIncludes(
      pront.falhasDeLeitura[0],
      "function criar-pagamento: download falhou",
    );
    const fn = pront.funcoes.find((f) => f.nome === "criar-pagamento");
    assertEquals(fn.estado, "NAO_PRONTA");
    assertEquals(fn.falhaDeLeitura, true);
    const outra = pront.funcoes.find((f) => f.nome === "webhook-mercadopago");
    assertEquals(outra.falhaDeLeitura, undefined);
  }

  // Controle negativo: falta conhecida (migration faltando, verify_jwt errado, download vazio, base 2 SHAs) NÃO entra em falhasDeLeitura
  {
    const { deps, politica, canais } = montarCenario({
      ledgerFaltando: new Map([[LOJA_A, ["20261190000000"]]]),
      verifyJwtNoAr: new Map([[LOJA_A, { "criar-pagamento": false }]]),
      noArOverride: new Map([[LOJA_A, { "webhook-mercadopago": [] }]]),
    });
    const ctx = await contextoDaRelease({ sha: SHA, politica, canais, deps });
    const pront = await prontidaoDaLoja(
      { ...loja, shasServidos: [BASE, OUTRO] },
      canais.canais[LOJA_A],
      {
        sha: SHA,
        deps,
        requeridas: ctx.requeridas,
        funcoesDoSha: ctx.funcoesDoSha,
        verifyJwt: ctx.verifyJwt,
        canais,
        agora: AGORA,
        topo: ctx.topo,
      },
    );
    assertEquals(pront.falhasDeLeitura, []);
    assert(pront.problemas.length > 0);
    assert(pront.faltamMigrations.includes("20261192000000"));
    for (const f of pront.funcoes) {
      assertEquals(f.falhaDeLeitura, undefined);
    }
  }
});

// ============================================================================
// B5 — Regra 1: só falha de leitura + exigência vazia + quarentena ligada
// ============================================================================

Deno.test("B5 (1): ledger ilegível + exigência vazia + quarentena ligada -> código 0, loja em avisos, e --promover promove", async () => {
  const { deps, chamadas } = montarCenario({
    falhaLedger: new Set([LOJA_A]),
  });

  // Ensaio (sem --promover)
  const ensaio = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: false },
    deps,
  );
  assertEquals(ensaio.codigo, 0);
  assertEquals(ensaio.bloqueios, []);
  assertEquals(ensaio.avisos.length, 1);
  assertEquals(ensaio.avisos[0].ref, LOJA_A);
  assertEquals(ensaio.avisos[0].nome, "Loja Comum A");
  assertStringIncludes(ensaio.avisos[0].motivo, "ledger não lido");
  assertEquals(chamadas.promover, []);

  // Com --promover: promove 1 vez, código 0 e mantém avisos
  const pub = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: true },
    deps,
  );
  assertEquals(pub.codigo, 0);
  assertEquals(pub.bloqueios, []);
  assertEquals(pub.avisos.length, 1);
  assertEquals(chamadas.promover, [DPL]);
});

Deno.test("B5 (2, 3, 4): controles de bloqueio — migration nova, quarentena desligada/torta, Savy e IKCOUS/canário", async () => {
  // (2) Mesma loja com 1 migration nova na versão -> código 1, nada promovido
  {
    const { deps, chamadas } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
      migrationsSha: [
        "20261190000000_init.sql",
        "20261192000000_cupons.sql",
        "20261701000000_nova.sql",
      ],
      arvoreShaExtra: {
        "supabase/migrations/20261701000000_nova.sql":
          "CREATE TABLE t3 (id int);\n",
      },
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
    assert(r.bloqueios.some((b) => b.ref === LOJA_A));
  }

  // (3) Quarentena desligada, ausente ou torta -> código 1 (como hoje)
  for (const q of [
    { ativa: false, tetoDeLojas: 3, tetoPercentual: 5 },
    undefined,
    { ativa: true, tetoDeLojas: 0, tetoPercentual: 5 },
    { ativa: true, tetoDeLojas: 3, tetoPercentual: 150 },
    "ativa",
  ]) {
    const { deps, chamadas } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
      quarentena: q,
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, `quarentena=${JSON.stringify(q)}`);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // (4) Savy (lojasQueNuncaDormem) com ledger ilegível + vazia + ligada -> código 1
  {
    const { deps, chamadas } = montarCenario({
      falhaLedger: new Set([SAVY]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
    assert(r.bloqueios.some((b) => b.ref === SAVY));
  }

  // (4b) IKCOUS (canário + lojasQueNuncaDormem) com ledger ilegível -> código 1
  {
    const { deps } = montarCenario({ falhaLedger: new Set([CAF]) });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assert(r.bloqueios.some((b) => b.ref === CAF));
  }

  // (4c) Canário que NÃO está em lojasQueNuncaDormem -> também bloqueia sempre
  {
    const { deps } = montarCenario({
      incluirCanarioEmCaf: false,
      lojasExtras: [
        {
          ref: LOJA_A,
          nome: "Canario Novo",
          projeto: "can-novo",
          canario: true,
        },
      ],
      falhaLedger: new Set([LOJA_A]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assert(r.bloqueios.some((b) => b.ref === LOJA_A));
  }
});

Deno.test("B5 (5, 6, 7, 8, 9): falta conhecida, function alterada, download vazio, múltiplas falhas na mesma loja e entradas tortas", async () => {
  // (5) Falta conhecida de migration no ledger E functions não listadas -> código 1 (invariante #2)
  {
    const { deps } = montarCenario({
      ledgerFaltando: new Map([[LOJA_A, ["20261190000000"]]]),
      falhaListarFuncoes: new Set([LOJA_A]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assert(r.bloqueios.some((b) => b.ref === LOJA_A));
  }

  // (6) Download falha numa function que a versão mudou -> exigência não vazia -> código 1
  {
    const { deps } = montarCenario({
      falhaDownload: new Map([[LOJA_A, new Set(["criar-pagamento"])]]),
      arvoreShaExtra: {
        "supabase/functions/criar-pagamento/index.ts":
          'import { a } from "../_shared/mp.ts";\nexport const fn = () => a + 1;\n',
      },
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
  }

  // (7) Ledger ilegível + verify_jwt errado OU download vazio -> código 1 (não é só falha de leitura)
  for (const ajuste of [
    {
      falhaLedger: new Set([LOJA_A]),
      verifyJwtNoAr: new Map([[LOJA_A, { "criar-pagamento": false }]]),
    },
    {
      falhaLedger: new Set([LOJA_A]),
      noArOverride: new Map([[LOJA_A, { "criar-pagamento": [] }]]),
    },
  ]) {
    const { deps } = montarCenario(ajuste);
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
  }

  // (8) Múltiplas falhas de leitura na MESMA loja (ledger + 2 downloads) -> 1 único aviso, código 0, sem falso "Functions que faltam"
  {
    const { deps } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
      falhaDownload: new Map([
        [LOJA_A, new Set(["criar-pagamento", "webhook-mercadopago"])],
      ]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 0);
    assertEquals(r.bloqueios, []);
    assertEquals(r.avisos.length, 1);
    assertStringIncludes(r.avisos[0].motivo, "ledger não lido");
    assertStringIncludes(r.avisos[0].motivo, "criar-pagamento");
    assertStringIncludes(r.avisos[0].motivo, "webhook-mercadopago");
    assert(!r.relatorio.includes("Functions que faltam em loja"));
  }

  // (9a) baseUnicaDaFrota null (duas lojas servindo SHAs diferentes ou 1 loja com 2 SHAs) -> código 1
  for (const shasPorRef of [{ [SAVY]: [OUTRO] }, { [LOJA_A]: [BASE, OUTRO] }]) {
    const { deps } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
      shasPorRef,
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
  }

  // (9b) Falha fechada: lojasQueNuncaDormem ausente/vazia/torta ou canário ausente/duplicado -> nunca pula
  for (const ajuste of [
    { lojasQueNuncaDormem: undefined },
    { lojasQueNuncaDormem: [] },
    { lojasQueNuncaDormem: [{ ref: "curto" }] },
    { incluirCanarioEmCaf: false },
    {
      lojasExtras: [
        { ref: LOJA_A, nome: "Loja A", projeto: "loja-a" },
        {
          ref: refSintetico(99),
          nome: "Segundo Canario",
          projeto: "can2",
          canario: true,
        },
      ],
    },
  ]) {
    const { deps } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
      ...ajuste,
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
  }
});

// ============================================================================
// B7 — Teto também na troca do site
// ============================================================================

Deno.test("B7: 20 lojas ativas -> 3 avisos passam (código 0); 4 avisos voltam a ser bloqueios + bloqueio global do teto (código 1)", async () => {
  const dezoito = Array.from({ length: 18 }, (_, i) => ({
    ref: refSintetico(i),
    nome: `Loja ${i + 1}`,
    projeto: `loja-${i + 1}`,
  }));

  // 3 falhas de leitura em 20 ativas (teto = max(3, ceil(5% * 20)) = 3) -> código 0
  {
    const { deps } = montarCenario({
      lojasExtras: dezoito,
      falhaLedger: new Set([dezoito[0].ref, dezoito[1].ref, dezoito[2].ref]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 0);
    assertEquals(r.bloqueios, []);
    assertEquals(r.avisos.length, 3);
  }

  // 4 falhas de leitura em 20 ativas -> estoura teto (4 > 3) -> código 1
  {
    const quatro = [
      dezoito[0].ref,
      dezoito[1].ref,
      dezoito[2].ref,
      dezoito[3].ref,
    ];
    const { deps, chamadas } = montarCenario({
      lojasExtras: dezoito,
      falhaLedger: new Set(quatro),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(chamadas.promover, []);
    assertEquals(r.avisos, []);
    // Todos os 4 voltaram a ser bloqueios de prontidão + 1 bloqueio global do teto
    for (const ref of quatro) {
      assert(
        r.bloqueios.some((b) => b.ref === ref && b.origem === "prontidao"),
        `ref ${ref} deveria ter voltado para bloqueios`,
      );
    }
    const bloqueioTeto = r.bloqueios.find((b) =>
      b.motivo.includes(
        "lojas puladas demais: problema da ferramenta ou da versão",
      ),
    );
    assert(bloqueioTeto, JSON.stringify(r.bloqueios));
    assertEquals(bloqueioTeto.origem, undefined);
    // Seção "Lojas puladas" NÃO deve aparecer quando o teto estourou
    assert(!r.relatorio.includes("Lojas puladas nesta versão"));
  }
});

Deno.test("B7: denominador exclui adormecidas e lojas de teste; percentual arredonda para cima (100 -> 5, 101 -> 6)", async () => {
  // 20 ativas assinantes + 60 adormecidas + 5 lojas de teste:
  // denominador TEM de ser 20 (teto 3), NÃO 85 (que daria teto 5!).
  const dezoito = Array.from({ length: 18 }, (_, i) => ({
    ref: refSintetico(i),
    nome: `Ativa ${i + 1}`,
    projeto: `ativa-${i + 1}`,
  }));
  const sessentaDormindo = Array.from({ length: 60 }, (_, i) => ({
    ref: refSintetico(30 + i),
    nome: `Dormindo ${i + 1}`,
    projeto: `dormindo-${i + 1}`,
  }));
  const cincoTeste = Array.from({ length: 5 }, (_, i) => ({
    ref: refSintetico(100 + i),
    nome: `Teste ${i + 1}`,
    projeto: `teste-${i + 1}`,
  }));
  {
    const { deps } = montarCenario({
      lojasExtras: dezoito,
      lojasAdormecidas: sessentaDormindo,
      lojasDeTeste: cincoTeste,
      falhaLedger: new Set([
        dezoito[0].ref,
        dezoito[1].ref,
        dezoito[2].ref,
        dezoito[3].ref,
      ]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assert(
      r.bloqueios.some((b) =>
        b.motivo.includes(
          "lojas puladas demais: problema da ferramenta ou da versão",
        ),
      ),
    );
  }

  // 100 ativas assinantes (CAF + SAVY + 98): teto = max(3, ceil(5)) = 5
  const noventaEOito = Array.from({ length: 98 }, (_, i) => ({
    ref: refSintetico(i),
    nome: `Cem ${i + 1}`,
    projeto: `cem-${i + 1}`,
  }));
  {
    const { deps } = montarCenario({
      lojasExtras: noventaEOito,
      falhaLedger: new Set(noventaEOito.slice(0, 5).map((l) => l.ref)),
    });
    const r5 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r5.codigo, 0);
    assertEquals(r5.avisos.length, 5);
  }
  {
    const { deps } = montarCenario({
      lojasExtras: noventaEOito,
      falhaLedger: new Set(noventaEOito.slice(0, 6).map((l) => l.ref)),
    });
    const r6 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r6.codigo, 1);
    assertEquals(r6.avisos, []);
  }

  // 101 ativas assinantes (CAF + SAVY + 99): teto = max(3, ceil(5.05)) = 6
  const noventaENove = [
    ...noventaEOito,
    { ref: refSintetico(98), nome: "Cem 99", projeto: "cem-99" },
  ];
  {
    const { deps } = montarCenario({
      lojasExtras: noventaENove,
      falhaLedger: new Set(noventaENove.slice(0, 6).map((l) => l.ref)),
    });
    const r6 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r6.codigo, 0);
    assertEquals(r6.avisos.length, 6);
  }
  {
    const { deps } = montarCenario({
      lojasExtras: noventaENove,
      falhaLedger: new Set(noventaENove.slice(0, 7).map((l) => l.ref)),
    });
    const r7 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r7.codigo, 1);
    assertEquals(r7.avisos, []);
  }

  // Teto customizado em politica.quarentena (1 loja / 1 % em 20 -> teto 1)
  {
    const { deps: deps1 } = montarCenario({
      lojasExtras: dezoito,
      quarentena: { ativa: true, tetoDeLojas: 1, tetoPercentual: 1 },
      falhaLedger: new Set([dezoito[0].ref]),
    });
    const r1 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps1,
    );
    assertEquals(r1.codigo, 0);
    assertEquals(r1.avisos.length, 1);

    const { deps: deps2 } = montarCenario({
      lojasExtras: dezoito,
      quarentena: { ativa: true, tetoDeLojas: 1, tetoPercentual: 1 },
      falhaLedger: new Set([dezoito[0].ref, dezoito[1].ref]),
    });
    const r2 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps2,
    );
    assertEquals(r2.codigo, 1);
    assertEquals(r2.avisos, []);
    assert(
      r2.bloqueios.some((b) =>
        b.motivo.includes(
          "lojas puladas demais: problema da ferramenta ou da versão",
        ),
      ),
    );
  }
});

Deno.test("B5+B8 (borda mista): loja comum com falha de leitura vai para avisos enquanto outra com falta conhecida bloqueia (código 1, seção de puladas antes da seção 4)", async () => {
  const LOJA_B = refSintetico(55);
  const { deps } = montarCenario({
    lojasExtras: [
      { ref: LOJA_A, nome: "Loja A", projeto: "loja-a" },
      { ref: LOJA_B, nome: "Loja B", projeto: "loja-b" },
    ],
    falhaLedger: new Set([LOJA_A]),
    ledgerFaltando: new Map([[LOJA_B, ["20261190000000"]]]),
  });
  const r = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: false },
    deps,
  );
  assertEquals(r.codigo, 1);
  assertEquals(r.avisos.length, 1);
  assertEquals(r.avisos[0].ref, LOJA_A);
  assert(r.bloqueios.some((b) => b.ref === LOJA_B));
  assert(!r.bloqueios.some((b) => b.ref === LOJA_A));
  const posPuladas = r.relatorio.indexOf(
    "## Lojas puladas nesta versão (continuam como estão; consertar depois)",
  );
  const posBloqueado = r.relatorio.indexOf("## 4. BLOQUEADO");
  assert(posPuladas >= 0 && posBloqueado > posPuladas);
});

// ============================================================================
// B8 — Relatório e `--json` mostram as puladas sem segredo/chave
// ============================================================================

Deno.test("B8: relatório traz seção de puladas só com aviso (antes da seção 4) e resumoEmJson traz puladas sem chave nem segredo", async () => {
  // Sem aviso: seção NÃO aparece e JSON traz puladas: []
  {
    const { deps } = montarCenario();
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 0);
    assertEquals(r.avisos, []);
    assert(!r.relatorio.includes("Lojas puladas nesta versão"));
    const jsonTexto = resumoEmJson(r, "2026-12-03T12:00:00.000Z");
    const json = JSON.parse(jsonTexto);
    assertEquals(json.puladas, []);
    assert(!jsonTexto.includes("sb_publishable_"));
  }

  // Com aviso: seção aparece ANTES da seção 4; JSON tem puladas: [{ ref, nome, motivo }] sem chave
  {
    const { deps } = montarCenario({
      falhaLedger: new Set([LOJA_A]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 0);
    const tituloPuladas =
      "## Lojas puladas nesta versão (continuam como estão; consertar depois)";
    const posPuladas = r.relatorio.indexOf(tituloPuladas);
    const posSecao4 = r.relatorio.indexOf("## 4.");
    assert(posPuladas >= 0, r.relatorio);
    assert(
      posSecao4 > posPuladas,
      "seção de puladas deve vir antes da seção 4",
    );
    assertStringIncludes(r.relatorio, LOJA_A);
    assertStringIncludes(r.relatorio, "Loja Comum A");
    assert(!r.relatorio.includes(chaveSintetica(LOJA_A)));
    assert(!r.relatorio.includes(chaveSintetica(CAF)));

    const jsonTexto = resumoEmJson(r, "2026-12-03T12:00:00.000Z");
    const json = JSON.parse(jsonTexto);
    assertEquals(json.puladas.length, 1);
    assertEquals(Object.keys(json.puladas[0]).sort(), [
      "motivo",
      "nome",
      "ref",
    ]);
    assertEquals(json.puladas[0].ref, LOJA_A);
    assertEquals(json.puladas[0].nome, "Loja Comum A");
    assertStringIncludes(json.puladas[0].motivo, "ledger não lido");
    assert(!jsonTexto.includes("sb_publishable_"));
  }

  // resumoEmJson defensivo: sem `avisos` devolve `[]`; filtra campos extras para não vazar nada
  {
    const semAvisos = JSON.parse(resumoEmJson({ codigo: 1, lojas: [] }, "x"));
    assertEquals(semAvisos.puladas, []);
    const comExtra = JSON.parse(
      resumoEmJson(
        {
          codigo: 0,
          bloqueios: [],
          avisos: [
            {
              ref: LOJA_A,
              nome: "Loja A",
              motivo: "ledger não lido",
              segredo: "NAO-PODE-SAIR",
            },
          ],
          lojas: [],
        },
        "x",
      ),
    );
    assertEquals(comExtra.puladas, [
      { ref: LOJA_A, nome: "Loja A", motivo: "ledger não lido" },
    ]);
  }
});

// ============================================================================
// B9 — O job (`avaliarEnsaio`) lê o ensaio com avisos como verde
// ============================================================================

Deno.test("B9: avaliarEnsaio lê ensaio real de publicarRelease com codigo 0, bloqueios [] e avisos [...] como verde; codigo 0 com bloqueio continua vermelho", async () => {
  const { deps, canais } = montarCenario({
    falhaLedger: new Set([LOJA_A]),
  });
  const ensaio = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: false },
    deps,
  );
  assertEquals(ensaio.codigo, 0);
  assertEquals(ensaio.bloqueios, []);
  assertEquals(ensaio.avisos.length, 1);

  const inventario = montarInventario({
    cadastro: {
      lojas: {
        "ikcous-publicada": {
          projeto: "ikcous-publicada",
          ref: CAF,
          classe: "assinante",
          apelido: "IKCOUS",
          segredoDoToken: "SUPABASE_ACCESS_TOKEN_CAF",
          functionsNomeadas: true,
          refDasFunctions: CAF,
        },
        savy: {
          projeto: "savy",
          ref: SAVY,
          classe: "assinante",
          apelido: "Savy",
          segredoDoToken: "SUPABASE_ACCESS_TOKEN_SAVY",
          functionsNomeadas: true,
          refDasFunctions: SAVY,
        },
        "loja-a": {
          projeto: "loja-a",
          ref: LOJA_A,
          classe: "assinante",
          apelido: "Loja Comum A",
          segredoDoToken: "SUPABASE_ACCESS_TOKEN_A",
          functionsNomeadas: true,
          refDasFunctions: LOJA_A,
        },
      },
    },
    canais,
  });

  const avaliado = avaliarEnsaio(ensaio, inventario);
  assertEquals(avaliado.verde, true, JSON.stringify(avaliado.problemas));
  assertEquals(avaliado.problemas, []);

  // Controle: nunca afrouxar "código 0 com bloqueio"
  const contraditorio = avaliarEnsaio(
    {
      ...ensaio,
      codigo: 0,
      bloqueios: [{ alvo: "frota", motivo: "bloqueio real" }],
    },
    inventario,
  );
  assertEquals(contraditorio.verde, false);
  assert(
    contraditorio.problemas.some((p) => p.includes("pronto e traz bloqueio")),
  );
});
