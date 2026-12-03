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
import { conferirFrota } from "../scripts/frota/conferir-frota.mjs";
import { avaliarEnsaio } from "../scripts/frota/orquestrador/frota.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import {
  CODIGO_INCERTO,
  arquivosEsperados,
  cadernetaForaDepoisDoPromote,
  contextoDaRelease,
  incertezaDepoisDoPromote,
  motivoDoBancoForaAntes,
  problemasAntesDoPromote,
  prontidaoDaLoja,
  publicarRelease,
  resumoEmJson,
  sondarBancoDaLoja,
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

// ============================================================================
// B6 (B-F3) — bancoFora com exigência vazia + quarentena ligada (4 elos)
// ============================================================================

function sondaBancoFora(dominio, sha = BASE, { caderneta = "hit" } = {}) {
  const amostra = {
    status: 503,
    caderneta,
    porteiro: "banco-indisponivel",
    estado: null,
    refPorteiro: null,
    refs: [],
  };
  return {
    dominio,
    ...(sha !== null ? { versao: { codeSha: sha } } : {}),
    amostras: [amostra, amostra, amostra],
    ficha: { ...amostra, estavel: true },
  };
}

/**
 * Monta cenário completo para B6 (bancoFora antes e depois do promote), com
 * suporte opcional à reserva da caderneta (Elo 3) e pós-promote realista (Elo 4).
 */
function montarCenarioBancoFora(opcoes = {}) {
  const {
    refsBancoFora = new Set([LOJA_A]),
    dominiosBancoForaExtras = [], // [{ dominio, sha?, caderneta?, achadosAntes? }]
    refsSumidos = new Set(), // lojas sumidas sem bancoFora
    shaBancoFora = new Map(), // ref -> sha | null
    cadernetaBancoFora = new Map(), // ref -> "hit" | "reserva"
    achadosExtrasAntes = new Map(), // dominio -> achado[]
    posBancoVoltou = new Set(), // refs cujo banco voltou 200 depois do promote
    posBancoForaNovos = new Set(), // refs que estavam 200 antes e caem 503 depois
    posBancoForaModo = "banco-indisponivel", // "banco-indisponivel" | "endereco-antigo" | "loja-trocada" | "sumiu-dominio"
    sondarBanco = undefined,
    reservaConfigurada = false,
    reservaNaStore = undefined, // null | doc v1 (se undefined e configurada, monta com todas)
    reservaFalhaLeitura = null,
    sondasExtras = [], // sondas arbitrárias (ex: endereço indeterminado extra)
    ...resto
  } = opcoes;

  const base = montarCenario(resto);
  const { politica, deps } = base;
  const lojasExtras = resto.lojasExtras ?? [
    { ref: LOJA_A, nome: "Loja Comum A", projeto: "loja-a" },
  ];
  const lojasAdormecidas = resto.lojasAdormecidas ?? [];
  const lojasDeTeste = resto.lojasDeTeste ?? [];
  const todas = [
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
  const resultadosAntes = [];
  const shasPorRef = resto.shasPorRef ?? {};
  for (const l of todas) {
    if (refsSumidos.has(l.ref)) continue;
    if (refsBancoFora.has(l.ref)) {
      const sha = shaBancoFora.has(l.ref) ? shaBancoFora.get(l.ref) : BASE;
      const cad = cadernetaBancoFora.get(l.ref) ?? "hit";
      sondas.push(sondaBancoFora(l.dominio, sha, { caderneta: cad }));
      const achados = [
        ...(cad === "reserva"
          ? [{ classe: "CADERNETA_NA_RESERVA", motivo: "abriu pela reserva" }]
          : []),
        { classe: "BANCO_INDISPONIVEL", motivo: "banco fora do ar" },
        ...(sha && sha !== SHA
          ? [{ classe: "ENDERECO_ANTIGO", motivo: "serve versão antiga" }]
          : []),
        ...(achadosExtrasAntes.get(l.dominio) ?? []),
      ];
      resultadosAntes.push({
        dominio: l.dominio,
        classe:
          cad === "reserva"
            ? "CADERNETA_NA_RESERVA"
            : sha && sha !== SHA
              ? "ENDERECO_ANTIGO"
              : "BANCO_INDISPONIVEL",
        achados,
        ...(sha ? { versao: { codeSha: sha } } : {}),
      });
      continue;
    }
    const shas = shasPorRef[l.ref] ?? [BASE];
    for (const [idx, s] of shas.entries()) {
      const dom = idx === 0 ? l.dominio : `alias-${idx}-${l.dominio}`;
      sondas.push(sondaAtiva(dom, l.ref, l.nome, s));
      resultadosAntes.push({
        dominio: dom,
        classe: "ENDERECO_ANTIGO",
        achados: [{ classe: "ENDERECO_ANTIGO", motivo: "serve versão antiga" }],
        versao: { codeSha: s },
      });
    }
  }
  for (const extra of dominiosBancoForaExtras) {
    const sha = Object.hasOwn(extra, "sha") ? extra.sha : BASE;
    const cad = extra.caderneta ?? "hit";
    sondas.push(sondaBancoFora(extra.dominio, sha, { caderneta: cad }));
    resultadosAntes.push({
      dominio: extra.dominio,
      classe: sha && sha !== SHA ? "ENDERECO_ANTIGO" : "BANCO_INDISPONIVEL",
      achados: [
        { classe: "BANCO_INDISPONIVEL", motivo: "banco fora do ar" },
        ...(sha && sha !== SHA
          ? [{ classe: "ENDERECO_ANTIGO", motivo: "serve versão antiga" }]
          : []),
        ...(extra.achadosAntes ?? []),
      ],
      ...(sha ? { versao: { codeSha: sha } } : {}),
    });
  }
  for (const d of lojasAdormecidas) {
    const dom = `${d.projeto}.vercel.app`;
    sondas.push(sondaAdormecida(dom, d.ref));
    resultadosAntes.push({
      dominio: dom,
      classe: "ADORMECIDA",
      achados: [{ classe: "ADORMECIDA", motivo: "adormecida" }],
    });
  }
  for (const sx of sondasExtras) {
    sondas.push(sx);
    resultadosAntes.push({
      dominio: sx.dominio,
      classe: "ENDERECO_ANTIGO",
      achados: [{ classe: "ENDERECO_ANTIGO", motivo: "serve versão antiga" }],
      versao: { codeSha: BASE },
    });
  }

  const chamadasReserva = [];
  const esperas = [];
  let naStore = null;
  if (reservaConfigurada) {
    politica.projetoVercel = {
      id: "prj_X",
      time: "team_TesteC7",
      escopo: "time-x",
    };
    politica.reservaDaCaderneta = {
      globalConfigId: "ecfg_c7b3teste123",
      chave: "reserva_v1",
    };
    if (reservaNaStore !== undefined) {
      naStore = reservaNaStore;
    } else {
      const hosts = {};
      for (const l of todas) {
        hosts[l.dominio] = {
          u: `https://${l.ref}.supabase.co`,
          k: chaveSintetica(l.ref),
        };
      }
      naStore = {
        v: 1,
        gerada_em: new Date(AGORA - 3600_000).toISOString(),
        sha: BASE,
        hosts,
      };
    }
    deps.fetchImpl = async (url) => {
      const u = new URL(url);
      if (u.pathname === "/") {
        return new Response("<html></html>", {
          status: 503,
          headers: {
            "x-ikcous-porteiro": "sem-loja",
            "x-ikcous-caderneta": "miss",
            "x-ikcous-reserva": "ligada",
          },
        });
      }
      return new Response(versaoJson(SHA, "1.5.262"), { status: 200 });
    };
    deps.reservaApi = {
      get: async (caminho) => {
        chamadasReserva.push(["GET", caminho]);
        if (reservaFalhaLeitura) throw new Error(reservaFalhaLeitura);
        return naStore === null ? null : { key: "reserva_v1", value: naStore };
      },
      patch: async (caminho, corpo) => {
        chamadasReserva.push(["PATCH", caminho, corpo]);
        naStore = corpo.items[0].value;
        return {};
      },
    };
    deps.esperar = async (ms) => {
      esperas.push(ms);
    };
  }

  deps.inventariar = async () => ({
    origem: "vercel",
    completo: true,
    motivoParcial: null,
    dominios: sondas.map((s) => s.dominio),
    vercel: { ok: true, producaoOficial: DPL_ANTERIOR },
    sondas,
  });

  const chamadasConferir = [];
  deps.conferirFrota = async (_p, _sha, inventarioPronto, opts = {}) => {
    chamadasConferir.push({ antes: Boolean(inventarioPronto), opts });
    if (inventarioPronto) {
      return {
        ok: false,
        resultados: resultadosAntes,
        relatorio: "(antes)",
      };
    }
    const resultadosDepois = [];
    const lojasNaoSondadas = [];
    const dominiosNaoSondados = [];
    for (const l of todas) {
      if (refsSumidos.has(l.ref)) continue;
      const aindaFora =
        (refsBancoFora.has(l.ref) && !posBancoVoltou.has(l.ref)) ||
        posBancoForaNovos.has(l.ref);
      if (aindaFora) {
        if (refsBancoFora.has(l.ref) && posBancoForaModo === "sumiu-dominio") {
          dominiosNaoSondados.push(l.dominio);
          lojasNaoSondadas.push({ ref: l.ref, nome: l.nome });
          continue;
        }
        if (
          refsBancoFora.has(l.ref) &&
          posBancoForaModo === "endereco-antigo"
        ) {
          resultadosDepois.push({
            dominio: l.dominio,
            classe: "ENDERECO_ANTIGO",
            achados: [
              { classe: "BANCO_INDISPONIVEL", motivo: "banco fora do ar" },
              { classe: "ENDERECO_ANTIGO", motivo: "ainda serve BASE" },
            ],
            deploymentId: DPL,
          });
          lojasNaoSondadas.push({ ref: l.ref, nome: l.nome });
          continue;
        }
        if (refsBancoFora.has(l.ref) && posBancoForaModo === "loja-trocada") {
          resultadosDepois.push({
            dominio: l.dominio,
            classe: "LOJA_TROCADA",
            achados: [{ classe: "LOJA_TROCADA", motivo: "isolamento falhou" }],
            deploymentId: DPL,
          });
          continue;
        }
        resultadosDepois.push({
          dominio: l.dominio,
          classe: "BANCO_INDISPONIVEL",
          achados: [{ classe: "BANCO_INDISPONIVEL", motivo: "banco fora" }],
          deploymentId: DPL,
        });
        lojasNaoSondadas.push({ ref: l.ref, nome: l.nome });
        continue;
      }
      resultadosDepois.push({
        dominio: l.dominio,
        classe: "OK",
        achados: [],
        deploymentId: DPL,
      });
    }
    const temFalha =
      lojasNaoSondadas.length > 0 ||
      dominiosNaoSondados.length > 0 ||
      resultadosDepois.some((r) => r.classe !== "OK");
    return {
      ok: !temFalha,
      resultados: resultadosDepois,
      relatorio: "(depois)",
      vercel: { ok: true, producaoOficial: DPL },
      inventario: { completo: true },
      cobertura: { lojasNaoSondadas, dominiosNaoSondados },
    };
  };

  if (sondarBanco !== undefined) deps.sondarBanco = sondarBanco;

  return {
    ...base,
    chamadasReserva,
    esperas,
    chamadasConferir,
    obterStore: () => naStore,
  };
}

Deno.test("B6 (unit): motivoDoBancoForaAntes mantém texto original por padrão, adapta quando pulada e explica recusa quando bloqueada", () => {
  const dom = "loja-a.vercel.app";
  const padrao = motivoDoBancoForaAntes(dom);
  assertStringIncludes(
    padrao,
    `o banco da loja em ${dom} está fora do ar (pausado pelo Supabase ou incidente)`,
  );
  assertStringIncludes(
    padrao,
    "A loja NÃO é pulada: ela voltaria com o front novo sobre o banco velho.",
  );
  assertStringIncludes(padrao, '"Restore project"');
  assertStringIncludes(padrao, "node scripts/frota/acordar-projeto.mjs");
  assertStringIncludes(
    padrao,
    "node scripts/frota/estado-da-loja.mjs --adormecer",
  );
  assertEquals(motivoDoBancoForaAntes(dom, { pulada: false }), padrao);

  const pulada = motivoDoBancoForaAntes(dom, { pulada: true });
  assertStringIncludes(pulada, `o banco da loja em ${dom} está fora do ar`);
  assertStringIncludes(pulada, "Loja pulada nesta versão");
  assertStringIncludes(pulada, "não exige nada novo");
  assert(!pulada.includes("NÃO é pulada"), pulada);

  const recusada = motivoDoBancoForaAntes(dom, {
    pulada: false,
    motivoDaRecusa: "é loja protegida (canário ou lojasQueNuncaDormem)",
  });
  assertStringIncludes(
    recusada,
    "A loja NÃO é pulada (é loja protegida (canário ou lojasQueNuncaDormem)).",
  );
  assert(!recusada.includes("front novo sobre o banco velho"), recusada);
  assertStringIncludes(recusada, '"Restore project"');
});

Deno.test("B6 (unit): problemasAntesDoPromote aceita BANCO_INDISPONIVEL só nos domínios permitidos e mantém bloqueio em qualquer outro achado ou entrada torta", () => {
  const res = (dominio, achados, extra = {}) => ({
    dominio,
    classe: achados[0]?.classe ?? "BANCO_INDISPONIVEL",
    achados,
    versao: { codeSha: BASE },
    ...extra,
  });
  const conf = {
    resultados: [
      res("loja-a.vercel.app", [
        { classe: "BANCO_INDISPONIVEL", motivo: "banco fora" },
        { classe: "ENDERECO_ANTIGO", motivo: "serve BASE" },
      ]),
      res("savycollection.vercel.app", [
        { classe: "BANCO_INDISPONIVEL", motivo: "banco fora" },
      ]),
    ],
  };

  // Sem opção: os dois bloqueiam (comportamento de hoje)
  assertEquals(problemasAntesDoPromote(conf, SHA).length, 2);

  // Allowlist só para loja-a: loja-a passa, savy continua bloqueando
  const p = problemasAntesDoPromote(conf, SHA, {
    aceitarBancoForaEm: new Set(["loja-a.vercel.app"]),
  });
  assertEquals(p.length, 1, JSON.stringify(p));
  assertStringIncludes(p[0], "savycollection.vercel.app: BANCO_INDISPONIVEL");

  // Achado vazio com classe BANCO_INDISPONIVEL: só passa se na allowlist
  const semAchados = {
    resultados: [
      { dominio: "loja-a.vercel.app", classe: "BANCO_INDISPONIVEL" },
    ],
  };
  assertEquals(problemasAntesDoPromote(semAchados, SHA).length, 1);
  assertEquals(
    problemasAntesDoPromote(semAchados, SHA, {
      aceitarBancoForaEm: ["loja-a.vercel.app"],
    }),
    [],
  );

  // Qualquer outro achado no MESMO domínio (CADERNETA_NA_RESERVA, LOJA_TROCADA,
  // INALCANCAVEL, CANONICO_INVALIDO, ESTADO_INESPERADO, BUILD_DIVERGENTE no SHA)
  // CONTINUA bloqueando mesmo com o domínio na allowlist!
  for (const extraAchado of [
    { classe: "CADERNETA_NA_RESERVA", motivo: "reserva" },
    { classe: "LOJA_TROCADA", motivo: "outro ref" },
    { classe: "INALCANCAVEL", motivo: "version.json 500" },
    { classe: "CANONICO_INVALIDO", motivo: "redirect errado" },
    { classe: "ESTADO_INESPERADO", motivo: "http 500" },
  ]) {
    const r = problemasAntesDoPromote(
      {
        resultados: [
          res("loja-a.vercel.app", [
            { classe: "BANCO_INDISPONIVEL", motivo: "banco fora" },
            extraAchado,
          ]),
        ],
      },
      SHA,
      { aceitarBancoForaEm: new Set(["loja-a.vercel.app"]) },
    );
    assertEquals(r.length, 1, `${extraAchado.classe}: ${JSON.stringify(r)}`);
    assertStringIncludes(r[0], extraAchado.classe);
  }

  // Entrada torta em aceitarBancoForaEm -> falha fechada (bloqueia tudo)
  for (const torta of [true, "loja-a.vercel.app", 123, { a: 1 }]) {
    const r = problemasAntesDoPromote(conf, SHA, {
      aceitarBancoForaEm: torta,
    });
    assertEquals(r.length, 2, `torta=${JSON.stringify(torta)}`);
  }
});

Deno.test("B6 (unit): incertezaDepoisDoPromote e cadernetaForaDepoisDoPromote reconhecem loja que já estava bancoFora antes do promote sem afrouxar outras falhas", () => {
  const pos = (
    resultados,
    lojasNaoSondadas = [],
    dominiosNaoSondados = [],
  ) => ({
    ok: false,
    resultados,
    vercel: { ok: true },
    inventario: { completo: true },
    cobertura: { lojasNaoSondadas, dominiosNaoSondados },
  });
  const lojasAntes = [
    { ref: CAF, titulo: "IKCOUS", dominios: ["ickous-marketplace.vercel.app"] },
    { ref: SAVY, titulo: "Savy", dominios: ["savycollection.vercel.app"] },
  ];
  const bancoForaAntes = [
    { ref: LOJA_A, titulo: "Loja Comum A", dominios: ["loja-a.vercel.app"] },
  ];
  const posLojaA = pos(
    [
      {
        dominio: "loja-a.vercel.app",
        classe: "BANCO_INDISPONIVEL",
        achados: [{ classe: "BANCO_INDISPONIVEL", motivo: "banco fora" }],
        deploymentId: DPL,
      },
    ],
    [{ ref: LOJA_A, nome: "Loja Comum A" }],
  );

  // Sem bancoForaAntes: continua null (invariante existente preservado)
  assertEquals(incertezaDepoisDoPromote(posLojaA, DPL, lojasAntes), null);

  // Com bancoForaAntes: devolve bancoFora (não null!)
  assertEquals(
    incertezaDepoisDoPromote(posLojaA, DPL, lojasAntes, bancoForaAntes),
    { semResposta: [], bancoFora: ["loja-a.vercel.app"] },
  );

  // Se outra loja sumiu (CAF) sem bancoFora dela: volta null
  const sumiuCaf = pos(posLojaA.resultados, [
    { ref: LOJA_A, nome: "Loja Comum A" },
    { ref: CAF, nome: "IKCOUS" },
  ]);
  assertEquals(
    incertezaDepoisDoPromote(sumiuCaf, DPL, lojasAntes, bancoForaAntes),
    null,
  );

  // Se loja-a.vercel.app sumiu do inventário: volta null
  const sumiuDom = pos([], [{ ref: LOJA_A }], ["loja-a.vercel.app"]);
  assertEquals(
    incertezaDepoisDoPromote(sumiuDom, DPL, lojasAntes, bancoForaAntes),
    null,
  );

  // cadernetaForaDepoisDoPromote: caderneta na reserva em CAF + bancoFora em LOJA_A (já fora antes)
  const posCad = pos(
    [
      {
        dominio: "ickous-marketplace.vercel.app",
        classe: "CADERNETA_NA_RESERVA",
        achados: [{ classe: "CADERNETA_NA_RESERVA", motivo: "reserva" }],
        ficha: { refs: [CAF] },
        deploymentId: DPL,
      },
      {
        dominio: "loja-a.vercel.app",
        classe: "BANCO_INDISPONIVEL",
        achados: [{ classe: "BANCO_INDISPONIVEL", motivo: "banco fora" }],
        deploymentId: DPL,
      },
    ],
    [{ ref: LOJA_A, nome: "Loja Comum A" }],
  );
  assertEquals(cadernetaForaDepoisDoPromote(posCad, DPL, lojasAntes), null);
  assertEquals(
    cadernetaForaDepoisDoPromote(posCad, DPL, lojasAntes, bancoForaAntes),
    {
      naReserva: ["ickous-marketplace.vercel.app"],
      bancoFora: ["loja-a.vercel.app"],
    },
  );
});

Deno.test("B6 (Elo 1+2+4): loja comum com bancoFora + exigência vazia + quarentena ligada -> ensaio 0 (avisos/relatório/JSON) e promote cai em INCERTO (código 3) sem rollback", async () => {
  const { deps, chamadas, chamadasConferir } = montarCenarioBancoFora();

  // 1. Ensaio (sem --promover): código 0, loja em avisos, seção de puladas antes da seção 4
  const ensaio = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: false },
    deps,
  );
  assertEquals(ensaio.codigo, 0, ensaio.relatorio);
  assertEquals(ensaio.bloqueios, []);
  assertEquals(ensaio.avisos.length, 1);
  assertEquals(ensaio.avisos[0].ref, LOJA_A);
  assertEquals(ensaio.avisos[0].nome, "Loja Comum A");
  assertStringIncludes(ensaio.avisos[0].motivo, "loja-a.vercel.app");
  assertStringIncludes(ensaio.avisos[0].motivo, "Loja pulada nesta versão");
  assertEquals(chamadas.promover, []);
  const posPuladas = ensaio.relatorio.indexOf(
    "## Lojas puladas nesta versão (continuam como estão; consertar depois)",
  );
  const posPronto = ensaio.relatorio.indexOf("## 4. PRONTO");
  assert(posPuladas >= 0 && posPronto > posPuladas, ensaio.relatorio);

  const jsonTexto = resumoEmJson(ensaio, "2026-12-03T12:00:00.000Z");
  const json = JSON.parse(jsonTexto);
  assertEquals(json.puladas.length, 1);
  assertEquals(json.puladas[0].ref, LOJA_A);
  assert(!jsonTexto.includes("sb_publishable_"));

  // 2. Promote (--promover): promove 1 vez e pós-promote com LOJA_A ainda 503
  //    cai em INCERTO (código 3), SEM FALHOU e SEM vercel rollback!
  const pub = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: true },
    deps,
  );
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(pub.codigo, CODIGO_INCERTO, pub.relatorio);
  assertEquals(pub.bloqueios, []);
  assertEquals(pub.avisos.length, 1);
  assertStringIncludes(pub.relatorio, "**INCERTO.**");
  assertStringIncludes(
    pub.relatorio,
    `a loja Loja Comum A (${LOJA_A}) está com o banco fora do ar em loja-a.vercel.app`,
  );
  assertStringIncludes(pub.relatorio, "antes do promote");
  assert(!pub.relatorio.includes("**FALHOU.**"), pub.relatorio);
  assert(!pub.relatorio.includes("vercel rollback"), pub.relatorio);
  assert(!pub.relatorio.includes("confirmou o banco fora: ."), pub.relatorio);
  // dominiosDeLojasAntes passado à conferência pós-promote inclui o domínio bancoFora pulado
  const posCall = chamadasConferir.find((c) => !c.antes);
  assert(
    posCall?.opts?.dominiosDeLojasAntes?.includes("loja-a.vercel.app"),
    JSON.stringify(posCall),
  );
});

Deno.test("B6 (Elo 4 bordas pós-promote): banco volta (0), outra loja cai com banco 200 (FALHOU+rollback), outra loja cai com banco 540 (INCERTO), ou bancoFora serve SHA velho/some (FALHOU+rollback)", async () => {
  // 1. Banco da loja pulada volta durante o promote -> código 0
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      posBancoVoltou: new Set([LOJA_A]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 0, r.relatorio);
    assertEquals(r.bloqueios, []);
    assertEquals(r.avisos.length, 1);
  }

  // 2. LOJA_A já era bancoFora antes, MAS SAVY (que estava 200 antes!) cai para
  //    503 depois do promote com banco respondendo 200 (bug do front novo!) -> FALHOU + rollback!
  {
    const pedidosSonda = [];
    const { deps, chamadas } = montarCenarioBancoFora({
      posBancoForaNovos: new Set([SAVY]),
      sondarBanco: (url, chave) =>
        sondarBancoDaLoja(url, chave, {
          timeoutMs: 50,
          fetchImpl: async (u) => {
            pedidosSonda.push(u);
            return new Response("[]", { status: 200 });
          },
        }),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 1, r.relatorio);
    assertStringIncludes(r.relatorio, "**FALHOU.**");
    assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
    assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
    assert(
      pedidosSonda.some((u) => u.includes(SAVY)),
      JSON.stringify(pedidosSonda),
    );
  }

  // 3. LOJA_A já era bancoFora antes E SAVY cai depois com sonda direta 540 (pausada) -> INCERTO (3), sem rollback
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      posBancoForaNovos: new Set([SAVY]),
      sondarBanco: (url, chave) =>
        sondarBancoDaLoja(url, chave, {
          timeoutMs: 50,
          fetchImpl: async () => new Response("[]", { status: 540 }),
        }),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, CODIGO_INCERTO, r.relatorio);
    assertStringIncludes(r.relatorio, "**INCERTO.**");
    assertStringIncludes(r.relatorio, "HTTP 540");
    assertStringIncludes(r.relatorio, "antes do promote");
    assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  }

  // 4. Pós-promote com ENDERECO_ANTIGO, LOJA_TROCADA ou domínio sumido em LOJA_A -> FALHOU + rollback!
  for (const modo of ["endereco-antigo", "loja-trocada", "sumiu-dominio"]) {
    const { deps, chamadas } = montarCenarioBancoFora({
      posBancoForaModo: modo,
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 1, `modo=${modo}\n${r.relatorio}`);
    assertStringIncludes(r.relatorio, "**FALHOU.**", `modo=${modo}`);
    assertStringIncludes(
      r.relatorio,
      `vercel rollback ${DPL_ANTERIOR} --yes`,
      `modo=${modo}`,
    );
    assert(!r.relatorio.includes("**INCERTO.**"), `modo=${modo}`);
  }
});

Deno.test("B6 (Elo 1+2 controles de bloqueio): exigência não vazia, quarentena desligada/torta, Savy, IKCOUS, canário, domínio não mapeado, SHA diferente, CADERNETA_NA_RESERVA, duplicado e outra loja sumida", async () => {
  // 1. Com exigência (1 migration nova) -> bloqueia com o TEXTO DE HOJE!
  {
    const { deps, chamadas } = montarCenarioBancoFora({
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
    assert(
      r.bloqueios.some((b) =>
        b.motivo.includes(
          "A loja NÃO é pulada: ela voltaria com o front novo sobre o banco velho.",
        ),
      ),
      JSON.stringify(r.bloqueios),
    );
  }

  // 2. Quarentena desligada / ausente / torta -> bloqueia com o texto de hoje
  for (const q of [
    { ativa: false, tetoDeLojas: 3, tetoPercentual: 5 },
    undefined,
    { ativa: true, tetoDeLojas: 0, tetoPercentual: 5 },
  ]) {
    const { deps, chamadas } = montarCenarioBancoFora({ quarentena: q });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, `q=${JSON.stringify(q)}`);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
    assert(
      r.bloqueios.some((b) =>
        b.motivo.includes(
          "A loja NÃO é pulada: ela voltaria com o front novo sobre o banco velho.",
        ),
      ),
    );
  }

  // 3. Savy (lojasQueNuncaDormem) com bancoFora + exigência vazia -> BLOQUEIA sempre
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      refsBancoFora: new Set([SAVY]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
    assert(
      r.bloqueios.some(
        (b) =>
          b.alvo.includes("savycollection.vercel.app") &&
          b.motivo.includes("NÃO é pulada"),
      ),
      JSON.stringify(r.bloqueios),
    );
  }

  // 4. IKCOUS (canário + lojasQueNuncaDormem) com bancoFora -> BLOQUEIA sempre
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      refsBancoFora: new Set([CAF]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // 5. Canário customizado (fora de lojasQueNuncaDormem) com bancoFora -> BLOQUEIA
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      incluirCanarioEmCaf: false,
      lojasExtras: [
        {
          ref: LOJA_A,
          nome: "Canario Custom",
          projeto: "loja-a",
          canario: true,
        },
      ],
      refsBancoFora: new Set([LOJA_A]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // 6. Savy responde 200 no alias padrão MAS um domínio extra (ex: savycollection.com.br)
  //    responde 503 banco-indisponivel -> NÃO mapeado -> BLOQUEIA (falha fechada!)
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      refsBancoFora: new Set(),
      dominiosBancoForaExtras: [{ dominio: "savycollection.com.br" }],
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
    assert(
      r.bloqueios.some((b) => b.alvo.includes("savycollection.com.br")),
      JSON.stringify(r.bloqueios),
    );
  }

  // 7. Domínio bancoFora serve SHA diferente de baseDaFrota (OUTRO) ou sem version.json -> BLOQUEIA
  for (const shaDom of [OUTRO, null]) {
    const { deps, chamadas } = montarCenarioBancoFora({
      shaBancoFora: new Map([[LOJA_A, shaDom]]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, `shaDom=${String(shaDom)}`);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // 8. bancoFora junto de CADERNETA_NA_RESERVA (caderneta central caindo) ou LOJA_TROCADA -> BLOQUEIA
  for (const ajuste of [
    { cadernetaBancoFora: new Map([[LOJA_A, "reserva"]]) },
    {
      achadosExtrasAntes: new Map([
        [
          "loja-a.vercel.app",
          [{ classe: "LOJA_TROCADA", motivo: "isolamento quebrado" }],
        ],
      ]),
    },
  ]) {
    const { deps, chamadas } = montarCenarioBancoFora(ajuste);
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // 9. Dois canais declarando o mesmo enderecoDeReserva -> ambíguo -> BLOQUEIA
  {
    const LOJA_B = refSintetico(60);
    const { deps, chamadas } = montarCenarioBancoFora({
      lojasExtras: [
        { ref: LOJA_A, nome: "Loja A", projeto: "loja-a" },
        { ref: LOJA_B, nome: "Loja B", projeto: "loja-a" },
      ],
      refsBancoFora: new Set([LOJA_A]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // 10. LOJA_A responde ativa em um endereço E bancoFora no enderecoDeReserva -> contraditório -> BLOQUEIA
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      refsBancoFora: new Set(),
      lojasExtras: [{ ref: LOJA_A, nome: "Loja A", projeto: "loja-a" }],
      sondasExtras: [],
      dominiosBancoForaExtras: [{ dominio: "loja-a.vercel.app" }],
    });
    // Ajusta o endereço ativo da LOJA_A para um domínio customizado para que
    // loja-a.vercel.app fique só no bancoFora e LOJA_A já esteja em refsSondados
    const invOrig = deps.inventariar;
    deps.inventariar = async () => {
      const inv = await invOrig();
      const filtradas = inv.sondas.map((s) =>
        s.dominio === "loja-a.vercel.app" && s.ficha?.status === 200
          ? { ...s, dominio: "loja-a-custom.com.br" }
          : s,
      );
      return {
        ...inv,
        dominios: filtradas.map((s) => s.dominio),
        sondas: filtradas,
      };
    };
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(r.avisos, []);
    assertEquals(chamadas.promover, []);
  }

  // 11. LOJA_A está em bancoFora (pulada), MAS outra loja LOJA_B sumiu sem bancoFora -> BLOQUEIA por LOJA_B!
  {
    const LOJA_B = refSintetico(61);
    const { deps, chamadas } = montarCenarioBancoFora({
      lojasExtras: [
        { ref: LOJA_A, nome: "Loja Comum A", projeto: "loja-a" },
        { ref: LOJA_B, nome: "Loja Sumida B", projeto: "loja-b" },
      ],
      refsBancoFora: new Set([LOJA_A]),
      refsSumidos: new Set([LOJA_B]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(chamadas.promover, []);
    assert(
      r.bloqueios.some(
        (b) =>
          b.motivo.includes("Loja Sumida B") &&
          b.motivo.includes("não foi sondada"),
      ),
      JSON.stringify(r.bloqueios),
    );
  }
});

Deno.test("B6 (Elo 3 passoDaReserva): reserva configurada preserva entrada atual sem gravar (ensaio e promote) e falha fechado se store vazia, domínio ausente, ref trocado, nova loja ou outro indeterminado", async () => {
  // 1. Reserva atual já tem CAF, SAVY e LOJA_A válidos -> ensaio 0 e promote 3 (INCERTO), ZERO PATCH!
  {
    const { deps, chamadas, chamadasReserva, esperas, obterStore } =
      montarCenarioBancoFora({
        reservaConfigurada: true,
      });
    const ensaio = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(ensaio.codigo, 0, ensaio.relatorio);
    assertEquals(ensaio.bloqueios, []);
    assertEquals(ensaio.avisos.length, 1);
    assertEquals(
      chamadasReserva.filter(([m]) => m === "PATCH").length,
      0,
      "ensaio nunca grava",
    );
    assertStringIncludes(ensaio.relatorio, "Preservada sem gravar");

    const pub = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(pub.codigo, CODIGO_INCERTO, pub.relatorio);
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(
      chamadasReserva.filter(([m]) => m === "PATCH").length,
      0,
      "promote NÃO pode sobrescrever nem encolher a reserva enquanto há bancoFora",
    );
    assertEquals(esperas, []);
    assert(
      Object.hasOwn(obterStore().hosts, "loja-a.vercel.app"),
      "loja-a.vercel.app permanece preservada na store",
    );
  }

  // 2. Store vazia (null) -> BLOQUEIA no ensaio e no promote, ZERO PATCH
  for (const promover of [false, true]) {
    const { deps, chamadas, chamadasReserva } = montarCenarioBancoFora({
      reservaConfigurada: true,
      reservaNaStore: null,
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover },
      deps,
    );
    assertEquals(r.codigo, 1, `promover=${promover}\n${r.relatorio}`);
    assertEquals(chamadas.promover, []);
    assertEquals(chamadasReserva.filter(([m]) => m === "PATCH").length, 0);
  }

  // 3. Reserva atual NÃO tem loja-a.vercel.app -> BLOQUEIA, ZERO PATCH
  {
    const { deps, chamadas, chamadasReserva } = montarCenarioBancoFora({
      reservaConfigurada: true,
      reservaNaStore: {
        v: 1,
        gerada_em: new Date(AGORA - 3600_000).toISOString(),
        sha: BASE,
        hosts: {
          "ickous-marketplace.vercel.app": {
            u: `https://${CAF}.supabase.co`,
            k: chaveSintetica(CAF),
          },
          "savycollection.vercel.app": {
            u: `https://${SAVY}.supabase.co`,
            k: chaveSintetica(SAVY),
          },
        },
      },
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover, []);
    assertEquals(chamadasReserva.filter(([m]) => m === "PATCH").length, 0);
  }

  // 4. Reserva atual tem loja-a.vercel.app apontando para OUTRO ref (SAVY!) -> BLOQUEIA, ZERO PATCH
  {
    const { deps, chamadas, chamadasReserva } = montarCenarioBancoFora({
      reservaConfigurada: true,
      reservaNaStore: {
        v: 1,
        gerada_em: new Date(AGORA - 3600_000).toISOString(),
        sha: BASE,
        hosts: {
          "ickous-marketplace.vercel.app": {
            u: `https://${CAF}.supabase.co`,
            k: chaveSintetica(CAF),
          },
          "savycollection.vercel.app": {
            u: `https://${SAVY}.supabase.co`,
            k: chaveSintetica(SAVY),
          },
          "loja-a.vercel.app": {
            u: `https://${SAVY}.supabase.co`,
            k: chaveSintetica(SAVY),
          },
        },
      },
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover, []);
    assertEquals(chamadasReserva.filter(([m]) => m === "PATCH").length, 0);
  }

  // 5. Uma nova loja ativa entrou (lista mudou!) enquanto LOJA_A está bancoFora -> BLOQUEIA, ZERO PATCH
  {
    const LOJA_NOVA = refSintetico(62);
    const { deps, chamadas, chamadasReserva } = montarCenarioBancoFora({
      lojasExtras: [
        { ref: LOJA_A, nome: "Loja Comum A", projeto: "loja-a" },
        { ref: LOJA_NOVA, nome: "Loja Nova", projeto: "loja-nova" },
      ],
      refsBancoFora: new Set([LOJA_A]),
      reservaConfigurada: true,
      reservaNaStore: {
        v: 1,
        gerada_em: new Date(AGORA - 3600_000).toISOString(),
        sha: BASE,
        hosts: {
          "ickous-marketplace.vercel.app": {
            u: `https://${CAF}.supabase.co`,
            k: chaveSintetica(CAF),
          },
          "savycollection.vercel.app": {
            u: `https://${SAVY}.supabase.co`,
            k: chaveSintetica(SAVY),
          },
          "loja-a.vercel.app": {
            u: `https://${LOJA_A}.supabase.co`,
            k: chaveSintetica(LOJA_A),
          },
        },
      },
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover, []);
    assertEquals(chamadasReserva.filter(([m]) => m === "PATCH").length, 0);
  }

  // 6. Outro endereço indeterminado (além do bancoFora) OU falha na leitura da store -> BLOQUEIA, ZERO PATCH
  {
    const { deps, chamadas, chamadasReserva } = montarCenarioBancoFora({
      reservaConfigurada: true,
      sondasExtras: [
        {
          dominio: "instavel.vercel.app",
          chavePublica: chaveSintetica(CAF),
          versao: { codeSha: BASE },
          ficha: {
            status: 200,
            caderneta: "hit",
            titulo: "IKCOUS",
            refs: [CAF],
            estavel: undefined,
          },
        },
      ],
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover, []);
    assertEquals(chamadasReserva.filter(([m]) => m === "PATCH").length, 0);
  }
  {
    const { deps, chamadas, chamadasReserva } = montarCenarioBancoFora({
      reservaConfigurada: true,
      reservaFalhaLeitura: "store fora do ar",
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover, []);
    assertEquals(chamadasReserva.filter(([m]) => m === "PATCH").length, 0);
  }
});

Deno.test("B6+B7 (teto compartilhado): bancoFora soma com falhasDeLeitura no mesmo teto, denominador conta ativas + bancoFora (sem adormecidas nem teste) e estouro devolve todos para bloqueios", async () => {
  const dezoito = Array.from({ length: 18 }, (_, i) => ({
    ref: refSintetico(i),
    nome: `Loja ${i + 1}`,
    projeto: `loja-${i + 1}`,
  }));

  // 20 lojas ativas: 3 bancoFora -> passa (teto 3)
  {
    const { deps } = montarCenarioBancoFora({
      lojasExtras: dezoito,
      refsBancoFora: new Set([dezoito[0].ref, dezoito[1].ref, dezoito[2].ref]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r.codigo, 0, r.relatorio);
    assertEquals(r.bloqueios, []);
    assertEquals(r.avisos.length, 3);
  }

  // 20 lojas ativas: 4 bancoFora -> estoura teto (4 > 3), volta tudo para bloqueios + teto global
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      lojasExtras: dezoito,
      refsBancoFora: new Set([
        dezoito[0].ref,
        dezoito[1].ref,
        dezoito[2].ref,
        dezoito[3].ref,
      ]),
    });
    const r = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r.codigo, 1);
    assertEquals(chamadas.promover, []);
    assertEquals(r.avisos, []);
    assert(
      r.bloqueios.some(
        (b) =>
          b.motivo.includes("lojas puladas demais") &&
          b.motivo.includes("4 de 20 lojas ativas, teto 3"),
      ),
      JSON.stringify(r.bloqueios),
    );
    assert(
      r.bloqueios.some((b) => b.alvo === "banco da loja em loja-1.vercel.app"),
      JSON.stringify(r.bloqueios),
    );
    assert(!r.relatorio.includes("Lojas puladas nesta versão"));
  }

  // Misto em 20 ativas: 2 bancoFora + 1 falhaLedger = 3 -> passa; 2 bancoFora + 2 falhaLedger = 4 -> estoura!
  {
    const { deps } = montarCenarioBancoFora({
      lojasExtras: dezoito,
      refsBancoFora: new Set([dezoito[0].ref, dezoito[1].ref]),
      falhaLedger: new Set([dezoito[2].ref]),
    });
    const r3 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r3.codigo, 0, r3.relatorio);
    assertEquals(r3.avisos.length, 3);
  }
  {
    const { deps, chamadas } = montarCenarioBancoFora({
      lojasExtras: dezoito,
      refsBancoFora: new Set([dezoito[0].ref, dezoito[1].ref]),
      falhaLedger: new Set([dezoito[2].ref, dezoito[3].ref]),
    });
    const r4 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: true },
      deps,
    );
    assertEquals(r4.codigo, 1);
    assertEquals(chamadas.promover, []);
    assertEquals(r4.avisos, []);
    assert(
      r4.bloqueios.some((b) => b.alvo === "banco da loja em loja-1.vercel.app"),
    );
    assert(r4.bloqueios.some((b) => b.ref === dezoito[2].ref));
    assert(
      r4.bloqueios.some((b) =>
        b.motivo.includes("4 de 20 lojas ativas, teto 3"),
      ),
    );
  }

  // 101 ativas (CAF + SAVY + 99) + 60 adormecidas + 5 teste:
  // 6 bancoFora -> denominador é 101 (teto 6), NÃO 95 (teto 5) e NÃO 166 (teto 9)!
  const noventaENove = Array.from({ length: 99 }, (_, i) => ({
    ref: refSintetico(i),
    nome: `Cem ${i + 1}`,
    projeto: `cem-${i + 1}`,
  }));
  const sessentaDormindo = Array.from({ length: 60 }, (_, i) => ({
    ref: refSintetico(110 + i),
    nome: `Dormindo ${i + 1}`,
    projeto: `dormindo-${i + 1}`,
  }));
  const cincoTeste = Array.from({ length: 5 }, (_, i) => ({
    ref: refSintetico(180 + i),
    nome: `Teste ${i + 1}`,
    projeto: `teste-${i + 1}`,
  }));
  {
    const { deps } = montarCenarioBancoFora({
      lojasExtras: noventaENove,
      lojasAdormecidas: sessentaDormindo,
      lojasDeTeste: cincoTeste,
      refsBancoFora: new Set(noventaENove.slice(0, 6).map((l) => l.ref)),
    });
    const r6 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r6.codigo, 0, r6.relatorio);
    assertEquals(r6.avisos.length, 6);
  }
  {
    const { deps } = montarCenarioBancoFora({
      lojasExtras: noventaENove,
      lojasAdormecidas: sessentaDormindo,
      lojasDeTeste: cincoTeste,
      refsBancoFora: new Set(noventaENove.slice(0, 7).map((l) => l.ref)),
    });
    const r7 = await publicarRelease(
      { sha: SHA, deploymentId: DPL, promover: false },
      deps,
    );
    assertEquals(r7.codigo, 1);
    assertEquals(r7.avisos, []);
    assert(
      r7.bloqueios.some((b) =>
        b.motivo.includes("7 de 101 lojas ativas, teto 6"),
      ),
      JSON.stringify(r7.bloqueios),
    );
  }
});

Deno.test("B6 (integração com conferirFrota REAL): ensaio 0 e promote código 3 (INCERTO, sem rollback) sem divergência de contrato", async () => {
  const { deps, chamadas } = montarCenario();
  const dominios = [
    "ickous-marketplace.vercel.app",
    "savycollection.vercel.app",
    "loja-a.vercel.app",
  ];
  let promovido = false;
  const montarInv = (shaAtual, dplAtual) => ({
    origem: "vercel",
    completo: true,
    motivoParcial: null,
    dominios,
    vercel: {
      ok: true,
      producaoOficial: dplAtual,
      porDominio: Object.fromEntries(
        dominios.map((d) => [d, { deploymentId: dplAtual }]),
      ),
    },
    sondas: [
      {
        dominio: "ickous-marketplace.vercel.app",
        chavePublica: chaveSintetica(CAF),
        versao: JSON.parse(versaoJson(shaAtual, "1.5.262")),
        ficha: {
          status: 200,
          caderneta: "hit",
          porteiro: "ok",
          titulo: "IKCOUS",
          refs: [CAF],
          publicUrl: "https://ickous-marketplace.vercel.app",
          estavel: true,
        },
        amostras: [
          {
            status: 200,
            caderneta: "hit",
            porteiro: "ok",
            titulo: "IKCOUS",
            refs: [CAF],
          },
        ],
      },
      {
        dominio: "savycollection.vercel.app",
        chavePublica: chaveSintetica(SAVY),
        versao: JSON.parse(versaoJson(shaAtual, "1.5.262")),
        ficha: {
          status: 200,
          caderneta: "hit",
          porteiro: "ok",
          titulo: "Savy",
          refs: [SAVY],
          publicUrl: "https://savycollection.vercel.app",
          estavel: true,
        },
        amostras: [
          {
            status: 200,
            caderneta: "hit",
            porteiro: "ok",
            titulo: "Savy",
            refs: [SAVY],
          },
        ],
      },
      {
        dominio: "loja-a.vercel.app",
        versao: JSON.parse(versaoJson(shaAtual, "1.5.262")),
        ficha: {
          status: 503,
          caderneta: "hit",
          porteiro: "banco-indisponivel",
          estado: null,
          refPorteiro: null,
          refs: [],
          estavel: true,
        },
        amostras: [
          {
            status: 503,
            caderneta: "hit",
            porteiro: "banco-indisponivel",
            estado: null,
            refPorteiro: null,
            refs: [],
          },
        ],
      },
    ],
  });

  deps.inventariar = async () => montarInv(BASE, DPL_ANTERIOR);
  deps.promover = async (id) => {
    chamadas.promover.push(id);
    promovido = true;
  };
  deps.conferirFrota = (politica, sha, inventarioPronto, opts = {}) =>
    conferirFrota(politica, {
      sha,
      pedirVercel: true,
      inventarioPronto:
        inventarioPronto ??
        montarInv(promovido ? SHA : BASE, promovido ? DPL : DPL_ANTERIOR),
      lojasObrigatorias: opts.lojasObrigatorias ?? [],
      dominiosDeLojasAntes: opts.dominiosDeLojasAntes ?? [],
      fetchImpl: async (url) => {
        if (String(url).includes(CAF))
          return new Response(JSON.stringify([{ store_name: "IKCOUS" }]), {
            status: 200,
          });
        if (String(url).includes(SAVY))
          return new Response(JSON.stringify([{ store_name: "Savy" }]), {
            status: 200,
          });
        return new Response("[]", { status: 540 });
      },
    });

  const ensaio = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: false },
    deps,
  );
  assertEquals(ensaio.codigo, 0, ensaio.relatorio);
  assertEquals(ensaio.bloqueios, []);
  assertEquals(ensaio.avisos.length, 1);
  assertEquals(ensaio.avisos[0].ref, LOJA_A);

  const pub = await publicarRelease(
    { sha: SHA, deploymentId: DPL, promover: true },
    deps,
  );
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(pub.codigo, CODIGO_INCERTO, pub.relatorio);
  assertEquals(pub.bloqueios, []);
  assertStringIncludes(pub.relatorio, "**INCERTO.**");
  assert(!pub.relatorio.includes("**FALHOU.**"), pub.relatorio);
  assert(!pub.relatorio.includes("vercel rollback"), pub.relatorio);
});
