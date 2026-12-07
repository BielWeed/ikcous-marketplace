// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes e fixtures do próprio arquivo, e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/frota-no-job.mjs — PARTE 4: o `main` real e o modo `--varrer`
 * (01/12/2026, tarefa T6v-4 da SPEC-T6-FROTA-NO-JOB-01-12; contratos em
 * CONTRATOS-T6J-T6V-01-12, blocos "noite 3" (T6v-4 --varrer), "noite 5"
 * (A-2) e "madrugada").
 *
 * O QUE ESTES TESTES MEDEM (a borda, não só o caminho feliz):
 *  - o `main` só monta as dependências DEPOIS das entradas válidas, e argumento
 *    desconhecido (typo de `--varrer`) é uso (2), nunca "roda a frota inteira";
 *  - `process.exit(código)` EXPLÍCITO, depois de esvaziar stdout/stderr, com um
 *    processo REAL cujo trabalho em fundo não termina (sem o exit ele ficaria
 *    pendurado até o tempo-limite do job);
 *  - as linhas `FROTA {...}` (linhasDoLog) saem no stdout, sem segredo;
 *  - qualquer exceção = código ≠ 0 (nunca 0), sem a mensagem do erro;
 *  - `inicioMs` é o do PROCESSO (agora − uptime), não o do `main`;
 *  - código 2 escreve uma linha no GITHUB_STEP_SUMMARY, em qualquer das portas;
 *  - `--varrer` com EXATAMENTE o ambiente do passo do YAML (sem FROTA_*), 0 só
 *    com varredura limpa E manifesto que bate com a pasta; 5 em qualquer outro
 *    caso (achado, segredo ausente/curto, arquivo fora da lista branca,
 *    manifesto adulterado, sem manifesto);
 *  - as dependências reais: `gh` sem o token da org no ambiente, topo lido pela
 *    API, `commitExiste` = `git cat-file -e <sha>^{commit}`, a prova do canário
 *    ligada SÓ ao GitHub (nunca ao livro);
 *  - `exigirRefrescoCoerente` só aceita "igual" ou "PRONTA → PARADA";
 *  - o rótulo do resumo e da linha FIM não diz "PRONTA · saída 3";
 *  - o ponto de entrada do leitor de trava (`deps.lerTrava`) chega à T6m, e só
 *    ele.
 *
 * Nenhuma rede, nenhum gh, nenhum supabase: tudo é dublê; os "tokens" são marcas.
 * Os subprocessos rodam o próprio `frota-no-job.mjs` sem credencial e com
 * dependências injetadas (ou sem nenhuma, quando a recusa vem antes delas).
 */
import { EventEmitter } from "node:events";
import * as fsReal from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  CODIGO_DE_VAZAMENTO,
  conferirManifestoDoArtefato,
  executarFrotaNoJob,
  exigirRefrescoCoerente,
  inicioDoProcesso,
  lerArgumentos,
  ligarProvaDoCanario,
  main,
  montarDependenciasReais,
  rodarComoPrograma,
  varrerOArtefato,
} from "../scripts/frota/frota-no-job.mjs";
import { apiPeloGh } from "../scripts/frota/orquestrador/disparar.mjs";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import { atualizarFrota } from "../scripts/frota/orquestrador/frota.mjs";
import { gravarManifesto } from "../scripts/frota/orquestrador/job/artefato.mjs";
import { montarInventarioDoJob } from "../scripts/frota/orquestrador/job/inventario-do-job.mjs";
import { conferirOrgAoVivo } from "../scripts/frota/orquestrador/job/org-ao-vivo.mjs";
import { gravarResumo } from "../scripts/frota/orquestrador/resumo.mjs";

const SHA = "a1".repeat(20);
const SHA_ANTERIOR = "b2".repeat(20);
const TOKEN_GH = "MARCA-TOKEN-DO-GITHUB_0001";
const TOKEN_LOJAS = "MARCA-TOKEN-SUPABASE|LOJAS_0002";
const RAMO = "refs/heads/claude/app-major-upgrade-wmc8x2";
const RAMO_CURTO = "claude/app-major-upgrade-wmc8x2";
const RUN_ID = 12345678901;
const IKCOUS = "cafkrminfnokvgjqtkle";
const DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const ORG = Object.freeze({
  slug: "qwertyuiopasdfghjklz",
  nome: "IKCOUS Lojas",
  chaveDoCofre: "org-ikcous-lojas",
  segredoDoGitHub: DA_ORG,
});
const PROVA_OK = Object.freeze({
  ok: true,
  prova: Object.freeze({
    ref: IKCOUS,
    sha: SHA,
    estado: "PRONTA",
    runId: 46254443286,
  }),
});
const URL_DO_PROGRAMA = new URL(
  "../scripts/frota/frota-no-job.mjs",
  import.meta.url,
);
const CAMINHO_DO_PROGRAMA = fileURLToPath(URL_DO_PROGRAMA);
const YAML = fsReal.readFileSync(
  new URL("../.github/workflows/frota.yml", import.meta.url),
  "utf8",
);

const refDe = (i) => {
  let n = i;
  let s = "";
  for (let k = 0; k < 18; k++) {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return `qq${s}`;
};
const UM = refDe(0);
const DOIS = refDe(1);

let CONTADOR = 0;
const pastaTemp = (nome) =>
  Deno.makeTempDirSync({ prefix: `frota-p4-${nome}-${++CONTADOR}-` });

// ------------------------------------------------------------ o mundo (lojas)

const assinante = (projeto, ref, segredoDoToken, apelido = projeto) => ({
  projeto,
  ref,
  classe: "assinante",
  apelido,
  segredoDoToken,
  functionsNomeadas: true,
  refDasFunctions: ref,
});
const canal = (nome, alvo, extra = {}) => ({
  nome,
  migrations: alvo,
  functions: alvo,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});
function mundo(refs) {
  const lojas = refs.map((ref, i) =>
    assinante(`loja-${i}`, ref, DA_ORG, `Loja ${i}`),
  );
  return {
    cadastro: {
      lojas: Object.fromEntries(
        [
          assinante(
            "ikcous-publicada",
            IKCOUS,
            "SUPABASE_ACCESS_TOKEN_IKCOUS",
            "CAF",
          ),
          ...lojas,
        ].map((l) => [l.projeto, l]),
      ),
    },
    canais: {
      canais: {
        [IKCOUS]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
        ...Object.fromEntries(
          refs.map((ref, i) => [ref, canal(`Loja ${i}`, `loja-${i}`)]),
        ),
      },
    },
    orgCentral: ORG,
  };
}
const listaDaOrg = (refs) =>
  JSON.stringify(
    refs.map((ref) => ({
      id: ref,
      ref,
      name: `projeto ${ref}`,
      organization_slug: ORG.slug,
    })),
  );

function relogioFalso() {
  const r = {
    t: 1_800_000_000_000,
    agora: () => r.t,
    dormir: async (ms) => {
      r.t += ms;
    },
  };
  return r;
}

function envBom(runner, muda = {}) {
  const env = {
    FROTA_SHA: SHA,
    FROTA_SHA_ANTERIOR: SHA_ANTERIOR,
    FROTA_CANARIO_PROVA: "46254443286",
    FROTA_LOGIN_CONFERIDO: "nao",
    FROTA_RESOLUCOES: "[]",
    FROTA_EM_VOO: "7",
    GITHUB_SHA: SHA,
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: RAMO,
    GITHUB_REPOSITORY: REPO_DA_FROTA,
    GITHUB_WORKFLOW_REF: `${REPO_DA_FROTA}/.github/workflows/frota.yml@${RAMO}`,
    GITHUB_RUN_ID: String(RUN_ID),
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_ACTOR: "BielWeed",
    RUNNER_TEMP: runner,
    GH_TOKEN: TOKEN_GH,
    SUPABASE_ACCESS_TOKEN_LOJAS: TOKEN_LOJAS,
    PATH: "/usr/bin:/bin",
    HOME: "/home/runner",
    ...muda,
  };
  return Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined),
  );
}

const lerTexto = (p) => fsReal.readFileSync(p, "utf8");

/** Saída falsa: o que o main imprime, em ordem, por canal. */
function saidaFalsa() {
  const s = { log: [], erro: [], tudo: [] };
  s.escreverLog = (t) => {
    s.log.push(t);
    s.tudo.push(["log", t]);
  };
  s.escreverErro = (t) => {
    s.erro.push(t);
    s.tudo.push(["erro", t]);
  };
  return s;
}

const refrescoNeutro = async ({ lojas }) => ({
  estado: "PRONTA",
  codigo: 0,
  lojas: lojas.map((l) => ({ ...l })),
  frescas: lojas.filter((l) => l.estado === "PRONTA").map((l) => l.ref),
  refrescadas: [],
  rebaixadas: [],
  naoAlcancadas: [],
  disparos: [],
  fechadoPor: null,
  linhasDoResumo: ["Refresco final das fichas (só leitura): 0 conferir."],
});

/**
 * O mundo da parte 4 para o job INTEIRO (executarFrotaNoJob de verdade, com
 * `atualizarFrota`, resumo e manifesto reais); o resto é dublê.
 */
function montarP4({
  refs = [UM, DOIS],
  resultadoDaLoja = (ref) => ({ estado: "PRONTA", ref, passos: [] }),
  refresco = refrescoNeutro,
  aplicarEmAndamento = [],
  troca = {},
  envExtra = {},
  rel = relogioFalso(),
  atualizarFrotaImpl = atualizarFrota,
  gravaPasso = true,
  extraDeps = {},
} = {}) {
  const runner = pastaTemp("job");
  const pasta = path.join(runner, "frota");
  const pastaArt = path.join(runner, "frota-artefato");
  const passo = path.join(runner, "step-summary.md");
  const mundoReal = mundo(refs);
  const log = [];
  const args = {};
  const reg = (nome, ...a) => {
    log.push(nome);
    (args[nome] ??= []).push(a);
  };
  const estado = { aberturas: 0 };
  const livro = {
    listarRuns: async () => [],
    logDoRun: async () => "",
    concluir: () => {},
    registrar: () => {},
    escritores: () => [
      { runId: 777, attempt: 1, desde: "2026-12-01T10:00:00.000Z" },
    ],
    encerrar() {
      reg("livro.encerrar");
    },
  };
  const transporte = {
    api: async () => ({ status: 200, headers: new Map(), corpo: {} }),
    lerRun: async () => ({}),
    encerrar: async (o) => {
      reg("transporte.encerrar", o);
      return { motivo: "x", cancelados: [], aplicarEmAndamento };
    },
    emAndamento: () => 0,
  };
  const portao = Object.freeze({
    nome: "portao-falso",
    politica: { nome: "politica-falsa" },
    canais: { ramoDaRelease: RAMO_CURTO, validadeDaEvidenciaHoras: 6 },
    fetchImpl: null,
    lerArquivoNoSha: () => null,
    listarSegredos: async () => [],
    api: async () => ({
      status: 200,
      headers: new Map(),
      corpo: {
        resources: {
          core: {
            limit: 5000,
            remaining: 4900,
            reset: Math.floor((rel.t + 3_600_000) / 1000),
          },
        },
      },
    }),
    rodarGh: async () => "[]",
  });
  const abrirDiarioFalso = () => {
    estado.aberturas++;
    const n = estado.aberturas;
    return {
      diario: {
        estado: () => ({ sha: SHA, lojas: {} }),
        pendentes: () => [],
        fechar() {
          reg(`diario.fechar#${n}`);
        },
      },
    };
  };
  const cli = async () => ({ stdout: listaDaOrg(refs) });
  const base = {
    topoDoRamo: async () => SHA,
    commitExiste: async () => true,
    carregarLojas: () => mundoReal.cadastro,
    lerCanais: () => mundoReal.canais,
    carregarOrgCentral: () => mundoReal.orgCentral,
    montarInventarioDoJob,
    conferirOrgAoVivo: (a) =>
      conferirOrgAoVivo({ ...a, executarArquivo: async () => cli() }),
    rodarGh: async () => "[]",
    provarCanario: async () => PROVA_OK,
    restaurarParaOJob: async ({ destino }) => {
      fsReal.mkdirSync(destino, { recursive: true });
      return {
        estado: "RESTAURADO",
        runId: 777,
        fonteNoLivro: true,
        artefato: { nome: "a" },
        posteriores: [],
        escritores: [{ runId: 777 }],
        foraDoLivro: [],
        proveniencia: {
          runId: 777,
          fonteNoLivro: true,
          escritores: [{ runId: 777 }],
        },
        runsDoLivro: [777, RUN_ID],
        livro,
      };
    },
    abrirDiario: abrirDiarioFalso,
    fecharRestaurados: async () => ({ fechados: [], deixados: [] }),
    lerAppliesEmAndamentoDoLivro: async () => [],
    resolverAppliesIncertos: async (p) => {
      reg("resolverAppliesIncertos#params", p);
      return {
        resolvidos: [],
        parados: [],
        fechadosNoLivro: [],
        ignorados: [],
      };
    },
    aplicarResolucoes: async (p) => ({
      gravadas: p.resolucoes.map(({ id, como }) => ({ id, como })),
    }),
    dependenciasDoJob: () => portao,
    criarTransporte: () => transporte,
    contextoDaRelease: async () => ({
      funcoesDoSha: ["outra-function"],
      problemas: [],
      requeridas: [],
    }),
    pausaDoLogin: () => null,
    functionsDaRelease: () => [],
    sondarLojas: async () => ({ sondas: [] }),
    montarEnsaioDoJob: ({ inventario }) => ({
      ensaio: {
        codigo: 0,
        bloqueios: [],
        lojas: [inventario.canario, ...inventario.lojas.map((l) => l.ref)].map(
          (ref) => ({ ref, shasServidos: [SHA_ANTERIOR] }),
        ),
        lojasForaDoAr: [],
      },
      chavesPublicas: new Map([[UM, "chave-publica"]]),
      lojasDeFora: [],
    }),
    atualizarFrota: async (p) => atualizarFrotaImpl(p),
    atualizarLoja: async ({ loja }) => resultadoDaLoja(loja.ref),
    gravarResumo: (o) => gravarResumo(o),
    gravarManifesto: (p, c) => gravarManifesto(p, c),
    escreverResumoDoPasso: (caminho, texto) => {
      if (gravaPasso instanceof Error) throw gravaPasso;
      fsReal.appendFileSync(caminho, texto);
    },
    refrescarFichas: (p) => refresco(p),
  };
  const deps = {};
  for (const [nome, fn] of Object.entries({ ...base, ...troca })) {
    deps[nome] =
      typeof fn === "function"
        ? (...a) => {
            reg(nome, ...a);
            return fn(...a);
          }
        : fn;
  }
  Object.assign(deps, extraDeps);
  deps.relogio = rel;
  const env = envBom(runner, { GITHUB_STEP_SUMMARY: passo, ...envExtra });
  return { env, deps, log, args, runner, pasta, pastaArt, passo, transporte };
}

// ================================================================ ARGUMENTOS

Deno.test("lerArgumentos: sem argumento = a frota; `--varrer <pasta>` = varredura; qualquer outra coisa = uso (nunca a frota)", () => {
  assertEquals(lerArgumentos([]), { modo: "frota" });
  assertEquals(lerArgumentos(["--varrer", "/tmp/x"]), {
    modo: "varrer",
    pasta: "/tmp/x",
  });
  for (const torto of [
    ["--varrer"],
    ["--varrer", ""],
    ["--varrer", "a", "b"],
    ["--varre", "/tmp/x"], // typo: NÃO pode virar "rodar a frota inteira"
    ["--VARRER", "/tmp/x"],
    ["--frota"],
    ["x"],
    ["--varrer=/tmp/x"],
  ])
    assertEquals(lerArgumentos(torto).modo, "uso", JSON.stringify(torto));
  assertEquals(lerArgumentos(undefined).modo, "uso");
  assertEquals(lerArgumentos("--varrer").modo, "uso");
  assertEquals(lerArgumentos(["--varrer", 7]).modo, "uso");
});

Deno.test("main: argumento desconhecido = código 2, sem montar dependência nem rodar a frota, e a linha no step summary", async () => {
  const runner = pastaTemp("args");
  const passo = path.join(runner, "sumario.md");
  const s = saidaFalsa();
  let montou = 0;
  let rodou = 0;
  const codigo = await main({
    env: envBom(runner, { GITHUB_STEP_SUMMARY: passo }),
    argv: ["--varre", "/tmp/x"],
    log: s.escreverLog,
    erro: s.escreverErro,
    montarDeps: () => {
      montou++;
      return {};
    },
    executar: async () => {
      rodou++;
      return { ok: true, codigo: 0 };
    },
  });
  assertEquals(codigo, 2);
  assertEquals(montou, 0);
  assertEquals(rodou, 0);
  assertStringIncludes(lerTexto(passo), "código 2");
});

// ====================================================== AS ENTRADAS PRIMEIRO

Deno.test("main: entrada inválida = código 2 SEM montar nenhuma dependência e SEM rodar a frota (o main só monta depois das entradas válidas)", async () => {
  const runner = pastaTemp("entrada");
  const passo = path.join(runner, "sumario.md");
  const s = saidaFalsa();
  let montou = 0;
  let rodou = 0;
  const env = envBom(runner, {
    GITHUB_STEP_SUMMARY: passo,
    FROTA_SHA: "nao-e-sha",
  });
  const codigo = await main({
    env,
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    montarDeps: () => {
      montou++;
      return {};
    },
    executar: async () => {
      rodou++;
      return { ok: true, codigo: 0 };
    },
  });
  assertEquals(codigo, 2);
  assertEquals(montou, 0, "as dependências só nascem com entrada válida");
  assertEquals(rodou, 0);
  const texto = lerTexto(passo);
  assertStringIncludes(texto, "código 2");
  assertStringIncludes(texto, "ENTRADAS");
  assert(!texto.includes("nao-e-sha"), "nunca o valor recebido");
  assert(!JSON.stringify(s.tudo).includes("nao-e-sha"));
});

// ============================================================ O CAMINHO FELIZ

Deno.test("main: entrega as dependências + o inicioMs do PROCESSO à frota, imprime as linhas FROTA do fim (em ordem, sem segredo) e devolve o código", async () => {
  const runner = pastaTemp("feliz");
  const s = saidaFalsa();
  let recebido = null;
  let montadoCom = null;
  const marca = { nome: "dependencias-falsas" };
  const codigo = await main({
    env: envBom(runner),
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    agora: () => 5_000_000,
    uptime: () => 12.5,
    montarDeps: (env) => {
      montadoCom = env;
      return { marca };
    },
    executar: async (env, deps) => {
      recebido = { env, deps };
      return {
        ok: true,
        codigo: 0,
        linhasDoLog: [
          'FROTA {"evento":"FIM","codigo":0}',
          `FROTA {"nota":"${TOKEN_GH}"}`,
        ],
      };
    },
  });
  assertEquals(codigo, 0);
  assert(montadoCom.GH_TOKEN === TOKEN_GH);
  assertEquals(recebido.deps.marca, marca);
  // o início do PROCESSO: agora − uptime (12,5 s antes), nunca o instante do main
  assertEquals(recebido.deps.inicioMs, 5_000_000 - 12_500);
  assertEquals(s.log[0], 'FROTA {"evento":"FIM","codigo":0}');
  assertEquals(s.log.length, 2);
  assert(!s.log[1].includes(TOKEN_GH), "o segredo sai do log");
  assertStringIncludes(s.log[1], "[omitido]");
});

Deno.test("main: o leitor de trava real escreve no log do job POR QUE não leu (403 do token sem `database_read`), sem o token", async () => {
  const runner = pastaTemp("diag-trava");
  const s = saidaFalsa();
  let fetches = 0;
  const codigo = await main({
    env: envBom(runner),
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    dependencias: {
      rodar: async () => "",
      trava: {
        resolverRef: (projeto) => (projeto === "loja-0" ? UM : undefined),
        dormir: async () => {},
        fetchImpl: async () => {
          fetches++;
          return {
            status: 403,
            url: "",
            text: async () =>
              JSON.stringify({ message: `forbidden ${TOKEN_LOJAS}` }),
          };
        },
      },
    },
    executar: async (_env, deps) => {
      // dois pedidos da mesma loja: a linha sai uma vez só
      const a = await deps.lerTrava({
        ref: UM,
        projeto: "loja-0",
        disparo: `${UM}#1`,
      });
      const b = await deps.lerTrava({
        ref: UM,
        projeto: "loja-0",
        disparo: `${UM}#2`,
      });
      return { ok: a.lida === false && b.lida === false, codigo: 0 };
    },
  });
  assertEquals(codigo, 0);
  assertEquals(fetches, 2);
  const tudo = s.tudo.map(([, t]) => t);
  const diag = tudo.filter((t) => t.includes("CONSULTA_FALHOU"));
  assertEquals(diag.length, 1, JSON.stringify(tudo));
  assertStringIncludes(diag[0], UM);
  const texto = tudo.join(" | ");
  assert(!texto.includes(TOKEN_LOJAS), "o token fora do log");
  assert(!texto.includes("forbidden"), "o corpo do 403 fora do log");
});

Deno.test("inicioDoProcesso: o instante em que o processo NASCEU (agora − uptime), arredondado em ms", () => {
  assertEquals(
    inicioDoProcesso({ agora: () => 1_000_000, uptime: () => 3.0004 }),
    1_000_000 - 3000,
  );
  assertEquals(
    inicioDoProcesso({ agora: () => 1_000_000, uptime: () => 0 }),
    1_000_000,
  );
  const real = inicioDoProcesso();
  assert(real <= Date.now() && real > Date.now() - 24 * 3_600_000);
});

// ==================================================== O CÓDIGO QUE SAI

Deno.test("main: devolve o código da frota (1, 3, 4 passam como estão); 0 só com ok:true", async () => {
  for (const c of [1, 2, 3, 4]) {
    const runner = pastaTemp("cod");
    const codigo = await main({
      env: envBom(runner),
      argv: [],
      log: () => {},
      erro: () => {},
      montarDeps: () => ({}),
      executar: async () => ({
        ok: c === 3 || c === 4 || c === 1,
        codigo: c,
        etapa: "X",
        motivo: "m",
      }),
    });
    assertEquals(codigo, c);
  }
});

Deno.test("main: resposta fora do contrato (código inteiro 0..4, e 0 só com ok:true) = 3, nunca 0", async () => {
  const tortas = [
    undefined,
    null,
    "0",
    {},
    { ok: true },
    { ok: true, codigo: "0" },
    { ok: true, codigo: 0.5 },
    { ok: true, codigo: -1 },
    { ok: true, codigo: 9 },
    { ok: true, codigo: 5 }, // o 5 é só do --varrer
    { ok: false, codigo: 0 }, // "0" sem ok:true
    { ok: false },
  ];
  for (const r of tortas) {
    const runner = pastaTemp("torta");
    const codigo = await main({
      env: envBom(runner),
      argv: [],
      log: () => {},
      erro: () => {},
      montarDeps: () => ({}),
      executar: async () => r,
    });
    assertEquals(codigo, 3, JSON.stringify(r));
  }
});

Deno.test("main: a frota que LANÇA = código 3 (nunca 0, nunca propaga), a mensagem do erro não sai e o step summary diz", async () => {
  const runner = pastaTemp("lanca");
  const passo = path.join(runner, "sumario.md");
  const s = saidaFalsa();
  const codigo = await main({
    env: envBom(runner, { GITHUB_STEP_SUMMARY: passo }),
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    montarDeps: () => ({}),
    executar: async () => {
      throw Object.assign(new Error(`falhou com ${TOKEN_LOJAS}`), {
        code: "ECONNRESET",
      });
    },
  });
  assertEquals(codigo, 3);
  const tudo = JSON.stringify(s.tudo) + lerTexto(passo);
  assert(!tudo.includes(TOKEN_LOJAS), "a mensagem do erro não é impressa");
  assertStringIncludes(tudo, "ECONNRESET");
  assertStringIncludes(lerTexto(passo), "código 3");
});

Deno.test("main: a montagem das dependências que LANÇA = código 2 (nada rodou), sem a mensagem do erro", async () => {
  const runner = pastaTemp("montagem");
  const passo = path.join(runner, "sumario.md");
  const s = saidaFalsa();
  let rodou = 0;
  const codigo = await main({
    env: envBom(runner, { GITHUB_STEP_SUMMARY: passo }),
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    montarDeps: () => {
      throw new Error(`gh ausente ${TOKEN_GH}`);
    },
    executar: async () => {
      rodou++;
      return { ok: true, codigo: 0 };
    },
  });
  assertEquals(codigo, 2);
  assertEquals(rodou, 0);
  assert(!(JSON.stringify(s.tudo) + lerTexto(passo)).includes(TOKEN_GH));
  assertStringIncludes(lerTexto(passo), "código 2");
});

Deno.test("main: um getter que lança no ambiente também vira código ≠ 0 (nenhuma exceção escapa)", async () => {
  const env = {};
  Object.defineProperty(env, "FROTA_SHA", {
    get() {
      throw new Error("getter hostil");
    },
    enumerable: true,
  });
  const codigo = await main({
    env,
    argv: [],
    log: () => {},
    erro: () => {},
    montarDeps: () => ({}),
    executar: async () => ({ ok: true, codigo: 0 }),
  });
  assert(codigo !== 0 && Number.isInteger(codigo));
});

// ===================================================== CÓDIGO 2: STEP SUMMARY

Deno.test("código 2 que vem da frota (recusa da parte 1 ou 2) escreve UMA linha no step summary, com a etapa e o motivo escapado, e uma linha de erro no log", async () => {
  const runner = pastaTemp("dois");
  const passo = path.join(runner, "sumario.md");
  const s = saidaFalsa();
  const codigo = await main({
    env: envBom(runner, { GITHUB_STEP_SUMMARY: passo }),
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    montarDeps: () => ({}),
    executar: async () => ({
      ok: false,
      codigo: 2,
      etapa: "RESTAURACAO",
      motivo: "recusada <img src=x> [clique](http://x) @dono |",
      semArtefato: true,
    }),
  });
  assertEquals(codigo, 2);
  const texto = lerTexto(passo);
  assertEquals(texto.trim().split("\n").length, 1, "uma linha só");
  assertStringIncludes(texto, "código 2");
  assertStringIncludes(texto, "RESTAURACAO");
  assert(!texto.includes("<img"), "Markdown escapado");
  assert(!texto.includes("@dono"));
  assert(s.erro.some((l) => l.includes("RESTAURACAO")));
});

Deno.test("código 2: sem GITHUB_STEP_SUMMARY, ou com o summary que não grava, o código continua 2 (a linha é melhor esforço)", async () => {
  for (const env of [
    envBom(pastaTemp("sem")),
    envBom(pastaTemp("ruim"), {
      GITHUB_STEP_SUMMARY: path.join(
        pastaTemp("ruim2"),
        "nao",
        "existe",
        "s.md",
      ),
    }),
  ]) {
    const codigo = await main({
      env,
      argv: [],
      log: () => {},
      erro: () => {},
      montarDeps: () => ({}),
      executar: async () => ({
        ok: false,
        codigo: 2,
        etapa: "TOPO",
        motivo: "o ramo andou",
      }),
    });
    assertEquals(codigo, 2);
  }
});

Deno.test("o segredo no motivo do código 2 não chega ao step summary nem ao log", async () => {
  const runner = pastaTemp("segredo2");
  const passo = path.join(runner, "sumario.md");
  const s = saidaFalsa();
  await main({
    env: envBom(runner, { GITHUB_STEP_SUMMARY: passo }),
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    montarDeps: () => ({}),
    executar: async () => ({
      ok: false,
      codigo: 2,
      etapa: "TOPO",
      motivo: `eco ${TOKEN_GH} e ${TOKEN_LOJAS}`,
    }),
  });
  const tudo = JSON.stringify(s.tudo) + lerTexto(passo);
  assert(!tudo.includes(TOKEN_GH) && !tudo.includes(TOKEN_LOJAS));
});

// ====================================================== O JOB INTEIRO PELO MAIN

Deno.test("main com a frota de VERDADE (dependências dublês): código 0, as linhas FROTA saem e o resumo existe", async () => {
  const m = montarP4();
  const s = saidaFalsa();
  const codigo = await main({
    env: m.env,
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    inicioMs: m.deps.relogio.agora(),
    montarDeps: () => m.deps,
  });
  assertEquals(codigo, 0, s.erro.join("\n"));
  assert(s.log.length >= 1 && s.log.every((l) => l.startsWith("FROTA ")));
  const fim = JSON.parse(s.log.at(-1).slice("FROTA ".length));
  assertEquals(fim.evento, "FIM");
  assertEquals(fim.codigo, 0);
  assertEquals(fim.estado, "PRONTA");
  assert(fsReal.existsSync(path.join(m.pasta, "resumo.md")));
  assert(fsReal.existsSync(path.join(m.pastaArt, "manifesto.json")));
});

Deno.test("main: a exceção que escapa do FIM do job (resumo que lança com a trava já solta) vira código ≠ 0 e nunca 0", async () => {
  // loja `null` na lista: o montarResumoMd lança DEPOIS de a trava e o transporte fecharem
  const frotaQueDevolveLojaNula = async () => ({
    estado: "PARADA",
    codigo: 1,
    sha: SHA,
    emVoo: 7,
    canario: IKCOUS,
    lojas: [null],
    parada: null,
    problemas: [],
    recusadas: [],
  });
  // sem o try do main, é a executarFrotaNoJob que lança (o estado que o main guarda)
  const solta = montarP4({ atualizarFrotaImpl: frotaQueDevolveLojaNula });
  let lancou = false;
  try {
    await executarFrotaNoJob(solta.env, solta.deps);
  } catch {
    lancou = true;
  }
  assert(lancou, "a premissa: o fim do job pode lançar (resumo)");
  const m = montarP4({ atualizarFrotaImpl: frotaQueDevolveLojaNula });
  const s = saidaFalsa();
  const codigo = await main({
    env: m.env,
    argv: [],
    log: s.escreverLog,
    erro: s.escreverErro,
    inicioMs: m.deps.relogio.agora(),
    montarDeps: () => m.deps,
  });
  assertEquals(codigo, 3);
  assertStringIncludes(lerTexto(m.passo), "código 3");
});

// ============================================== process.exit EXPLÍCITO (real)

Deno.test("rodarComoPrograma: esvazia stdout e stderr ANTES de sair, e sai UMA vez com o código do main", async () => {
  const passos = [];
  await rodarComoPrograma({
    env: envBom(pastaTemp("sair")),
    argv: [],
    lerEntradas: () => ({ ok: true }),
    montarDeps: () => ({}),
    executar: async () => ({ ok: true, codigo: 1, linhasDoLog: [] }),
    log: () => {},
    erro: () => {},
    esvaziar: async () => {
      passos.push("esvaziar");
    },
    sair: (c) => {
      passos.push(`sair(${c})`);
    },
  });
  assertEquals(passos, ["esvaziar", "sair(1)"]);
});

Deno.test("rodarComoPrograma: main que explode por fora = sai com 3, nunca 0, e ainda assim sai", async () => {
  const passos = [];
  await rodarComoPrograma({
    env: envBom(pastaTemp("sair2")),
    argv: [],
    main: async () => {
      throw new Error("fora do try");
    },
    esvaziar: async () => {
      passos.push("esvaziar");
    },
    sair: (c) => {
      passos.push(`sair(${c})`);
    },
  });
  assertEquals(passos, ["esvaziar", "sair(3)"]);
});

Deno.test("rodarComoPrograma: esvaziar que trava ou lança não impede a saída", async () => {
  const passos = [];
  await rodarComoPrograma({
    env: envBom(pastaTemp("sair3")),
    argv: [],
    main: async () => 1,
    esvaziar: async () => {
      throw new Error("pipe quebrado");
    },
    sair: (c) => {
      passos.push(`sair(${c})`);
    },
  });
  assertEquals(passos, ["sair(1)"]);
});

async function rodarNode(args, { env, tempoMs = 20_000 } = {}) {
  const cmd = new Deno.Command("node", {
    args,
    env,
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(tempoMs),
  });
  const r = await cmd.output();
  return {
    code: r.code,
    out: new TextDecoder().decode(r.stdout),
    err: new TextDecoder().decode(r.stderr),
  };
}
const ambienteMinimo = () => ({
  PATH: Deno.env.get("PATH") ?? "",
  SystemRoot: Deno.env.get("SystemRoot") ?? "",
  TEMP: Deno.env.get("TEMP") ?? "",
});

Deno.test("PROCESSO REAL: com trabalho em fundo que nunca termina, o processo SAI com o código da frota (process.exit explícito) e o stdout chega inteiro", async () => {
  const pasta = pastaTemp("real-exit");
  const script = path.join(pasta, "pendurado.mjs");
  fsReal.writeFileSync(
    script,
    `import { rodarComoPrograma } from ${JSON.stringify(URL_DO_PROGRAMA.href)};
setInterval(() => {}, 1000); // o que o Promise.race não cancela: segura o processo
await rodarComoPrograma({
  env: {},
  argv: [],
  lerEntradas: () => ({ ok: true }),
  montarDeps: () => ({}),
  executar: async () => {
    setInterval(() => {}, 1000);
    return { ok: true, codigo: 1, linhasDoLog: ['FROTA {"evento":"FIM","codigo":1}'] };
  },
});
`,
  );
  const r = await rodarNode([script], { env: ambienteMinimo() });
  assertEquals(r.code, 1, r.err);
  assertStringIncludes(r.out, 'FROTA {"evento":"FIM","codigo":1}');
});

Deno.test("PROCESSO REAL: `node frota-no-job.mjs` sem nenhuma entrada = código 2, sem tocar rede nem gh, e a linha de motivo no stderr", async () => {
  const r = await rodarNode([CAMINHO_DO_PROGRAMA], { env: ambienteMinimo() });
  assertEquals(r.code, 2, r.err);
  assertStringIncludes(r.err, "ENTRADAS");
});

Deno.test("PROCESSO REAL: `--varrer` com EXATAMENTE o ambiente do passo do YAML: pasta limpa = 0; token no log = 5 sem eco do valor", async () => {
  const pasta = montarPastaDoArtefato("real");
  const env = { ...ambienteMinimo(), ...segredosDoYaml(pasta) };
  const limpa = await rodarNode([CAMINHO_DO_PROGRAMA, "--varrer", pasta], {
    env,
  });
  assertEquals(limpa.code, 0, limpa.err + limpa.out);
  // agora o vazamento: o token da org dentro de um log
  fsReal.writeFileSync(path.join(pasta, "logs", "2.log"), `x ${TOKEN_LOJAS} y`);
  const suja = await rodarNode([CAMINHO_DO_PROGRAMA, "--varrer", pasta], {
    env,
  });
  assertEquals(suja.code, 5, suja.err + suja.out);
  assertStringIncludes(suja.out + suja.err, "logs/2.log");
  assert(!(suja.out + suja.err).includes(TOKEN_LOJAS));
});

// ============================================================ O MODO --varrer

/** O bloco do passo do YAML com este nome (até o próximo `- name:` / `- uses:`). */
function blocoDoPasso(titulo) {
  const i = YAML.indexOf(`- name: ${titulo}`);
  assert(i >= 0, `o passo "${titulo}" não está no frota.yml`);
  const resto = YAML.slice(i + 1);
  const f = resto.search(/\n {6}- (name|uses):/);
  return f < 0 ? YAML.slice(i) : YAML.slice(i, i + 1 + f);
}
function envDoBloco(bloco) {
  const linhas = bloco.split(/\r?\n/);
  const inicio = linhas.findIndex((l) => l === "        env:");
  assert(inicio >= 0, "o passo não tem bloco env");
  const env = {};
  for (const l of linhas.slice(inicio + 1)) {
    if (!l.startsWith("          ")) break; // 10 espaços: ainda dentro do env
    const [k, ...v] = l.trim().split(": ");
    env[k] = v.join(": ");
  }
  return env;
}
const PASSO_DA_FROTA =
  "Publica a versao em todas as lojas (unico passo com o programa e o segredo da org)";
const PASSO_DA_VARREDURA = "Varre o artefato atras de segredo antes de subir";

/** O ambiente que o passo `--varrer` do YAML REALMENTE entrega (e nada mais). */
function ambienteDoPassoDeVarredura(pastaDoArtefato) {
  const env = {};
  for (const [k, v] of Object.entries(
    envDoBloco(blocoDoPasso(PASSO_DA_VARREDURA)),
  ))
    env[k] = v
      .replace("${{ runner.temp }}", path.dirname(pastaDoArtefato))
      .replace("${{ github.token }}", TOKEN_GH)
      .replace(
        "${{ secrets.SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS }}",
        TOKEN_LOJAS,
      );
  return env;
}

/** Uma pasta de artefato como a da frota monta: diário, livro, logs e o manifesto de verdade. */
function montarPastaDoArtefato(nome) {
  const runner = pastaTemp(`art-${nome}`);
  const pasta = path.join(runner, "frota-artefato");
  fsReal.mkdirSync(path.join(pasta, "logs"), { recursive: true });
  fsReal.writeFileSync(path.join(pasta, "diario.json"), '{"versao":1}\n');
  fsReal.writeFileSync(path.join(pasta, "livro.json"), '{"versao":2}\n');
  fsReal.writeFileSync(path.join(pasta, "logs", "1.log"), "apply ok\n");
  gravarManifesto(pasta, {
    sha: SHA,
    runId: RUN_ID,
    attempt: 1,
    escritores: [
      { runId: RUN_ID, attempt: 1, desde: "2026-12-01T10:00:00.000Z" },
    ],
  });
  return pasta;
}

/** O que o runner SEMPRE põe no ambiente de um passo (não são as entradas FROTA_*). */
const AMBIENTE_DO_RUNNER = Object.freeze({
  GITHUB_SHA: SHA,
  GITHUB_RUN_ID: String(RUN_ID),
});
const segredosDoYaml = (pasta) => ({
  ...ambienteDoPassoDeVarredura(pasta),
  ...AMBIENTE_DO_RUNNER,
});

Deno.test("YAML: o passo da frota e o da varredura recebem a MESMA pasta do artefato (FROTA_PASTA_DO_ARTEFATO) e o upload sobe essa pasta", () => {
  const frota = envDoBloco(blocoDoPasso(PASSO_DA_FROTA));
  const varre = envDoBloco(blocoDoPasso(PASSO_DA_VARREDURA));
  assertEquals(
    frota.FROTA_PASTA_DO_ARTEFATO,
    "${{ runner.temp }}/frota-artefato",
  );
  assertEquals(varre.FROTA_PASTA_DO_ARTEFATO, frota.FROTA_PASTA_DO_ARTEFATO);
  assertStringIncludes(YAML, "path: ${{ runner.temp }}/frota-artefato");
  assertStringIncludes(
    blocoDoPasso(PASSO_DA_FROTA),
    "run: node scripts/frota/frota-no-job.mjs\n",
  );
  assertStringIncludes(
    blocoDoPasso(PASSO_DA_VARREDURA),
    'node scripts/frota/frota-no-job.mjs --varrer "$FROTA_PASTA_DO_ARTEFATO"',
  );
});

Deno.test("YAML (A-2): o passo `--varrer` NÃO recebe nenhuma entrada FROTA_* (só a pasta e os dois segredos)", () => {
  const chaves = Object.keys(
    envDoBloco(blocoDoPasso(PASSO_DA_VARREDURA)),
  ).sort();
  assertEquals(chaves, [
    "FROTA_PASTA_DO_ARTEFATO",
    "GH_TOKEN",
    "SUPABASE_ACCESS_TOKEN_LOJAS",
  ]);
});

Deno.test("--varrer com EXATAMENTE o ambiente do YAML (sem FROTA_SHA etc.): não lê nem valida entradas, não monta dependência e dá 0", async () => {
  const pasta = montarPastaDoArtefato("a2");
  const env = segredosDoYaml(pasta);
  assertEquals(
    Object.keys(env).filter(
      (k) => k.startsWith("FROTA_") && k !== "FROTA_PASTA_DO_ARTEFATO",
    ),
    [],
  );
  const s = saidaFalsa();
  let montou = 0;
  let rodou = 0;
  let leu = 0;
  const codigo = await main({
    env,
    argv: ["--varrer", pasta],
    log: s.escreverLog,
    erro: s.escreverErro,
    lerEntradas: () => {
      leu++;
      return { ok: false, motivo: "NAO_DEVIA_LER" };
    },
    montarDeps: () => {
      montou++;
      return {};
    },
    executar: async () => {
      rodou++;
      return { ok: true, codigo: 0 };
    },
  });
  assertEquals(codigo, 0, s.tudo.join("\n"));
  assertEquals([leu, montou, rodou], [0, 0, 0]);
  assertStringIncludes(s.log.join("\n"), "limpa");
});

Deno.test("--varrer: o valor exato do token da org num log = 5; o achado diz arquivo e posição e NUNCA o valor", async () => {
  const pasta = montarPastaDoArtefato("achado");
  fsReal.writeFileSync(
    path.join(pasta, "logs", "9.log"),
    `abc\nlinha com ${TOKEN_LOJAS} no meio\n`,
  );
  // o manifesto não bate mais com a pasta (log novo), mas o achado vem de qualquer jeito
  const s = saidaFalsa();
  const codigo = await main({
    env: segredosDoYaml(pasta),
    argv: ["--varrer", pasta],
    log: s.escreverLog,
    erro: s.escreverErro,
  });
  assertEquals(codigo, CODIGO_DE_VAZAMENTO);
  const tudo = s.tudo.map((x) => x[1]).join("\n");
  assertStringIncludes(tudo, "logs/9.log");
  assertStringIncludes(tudo, "SUPABASE_ACCESS_TOKEN_LOJAS");
  assert(!tudo.includes(TOKEN_LOJAS) && !tudo.includes(TOKEN_GH));
});

Deno.test("--varrer: o GH_TOKEN em base64 num log = 5 (varredura de artefato cobre o que a de texto não cobre)", () => {
  const pasta = montarPastaDoArtefato("b64");
  fsReal.writeFileSync(
    path.join(pasta, "logs", "1.log"),
    `x ${btoa(`prefixo-${TOKEN_GH}-fim`)} y`,
  );
  const r = varrerOArtefato(pasta, segredosDoYaml(pasta));
  assertEquals(r.codigo, 5);
  assert(!r.linhas.join("\n").includes(TOKEN_GH));
});

Deno.test("--varrer: segredo ausente, vazio ou curto = 5 (não dá para varrer de verdade), nunca 0", () => {
  const pasta = montarPastaDoArtefato("curto");
  const base = segredosDoYaml(pasta);
  for (const muda of [
    { GH_TOKEN: undefined },
    { GH_TOKEN: "" },
    { GH_TOKEN: "curto" },
    { SUPABASE_ACCESS_TOKEN_LOJAS: undefined },
    { SUPABASE_ACCESS_TOKEN_LOJAS: "1234567890abcde" }, // 15
  ]) {
    const env = { ...base, ...muda };
    const r = varrerOArtefato(pasta, env);
    assertEquals(r.codigo, 5, JSON.stringify(Object.keys(muda)));
  }
});

Deno.test("--varrer: pasta que não existe ou que é arquivo = 5", () => {
  const env = segredosDoYaml(pastaTemp("x"));
  const r1 = varrerOArtefato(path.join(pastaTemp("nada"), "nao-existe"), env);
  assertEquals(r1.codigo, 5);
  const arquivo = path.join(pastaTemp("arq"), "a.txt");
  fsReal.writeFileSync(arquivo, "x");
  assertEquals(varrerOArtefato(arquivo, env).codigo, 5);
});

Deno.test("--varrer: sem a pasta (argumento ausente) = uso, código 2, nada varrido", async () => {
  const s = saidaFalsa();
  const codigo = await main({
    env: segredosDoYaml(pastaTemp("y")),
    argv: ["--varrer"],
    log: s.escreverLog,
    erro: s.escreverErro,
  });
  assertEquals(codigo, 2);
});

Deno.test("--varrer: qualquer exceção do modo = 5 (o artefato não sobe), nunca propaga e nunca 0", async () => {
  const pasta = montarPastaDoArtefato("explode");
  const s = saidaFalsa();
  const env = {};
  Object.defineProperty(env, "GH_TOKEN", {
    get() {
      throw new Error("getter hostil");
    },
    enumerable: true,
  });
  const codigo = await main({
    env,
    argv: ["--varrer", pasta],
    log: s.escreverLog,
    erro: s.escreverErro,
  });
  assertEquals(codigo, 5);
});

// ----- o manifesto (CONTRATOS noite 3, mutante n5 do revisor da T7)

Deno.test("manifesto: pasta e manifesto de verdade (gravarManifesto) conferem e devolvem os nomes", () => {
  const pasta = montarPastaDoArtefato("ok");
  const r = conferirManifestoDoArtefato(pasta);
  assertEquals(r.arquivos, ["diario.json", "livro.json", "logs/1.log"]);
  const v = varrerOArtefato(pasta, segredosDoYaml(pasta));
  assertEquals(v.codigo, 0, v.linhas.join("\n"));
});

for (const [nome, estraga] of [
  [
    "um passo extra copiou o resumo.md para a pasta",
    (p) => fsReal.writeFileSync(path.join(p, "resumo.md"), "# resumo"),
  ],
  [
    "um passo extra copiou um loja-<ref>.md",
    (p) => fsReal.writeFileSync(path.join(p, "loja-aaaa.md"), "x"),
  ],
  [
    "a trava.json foi parar na pasta",
    (p) => fsReal.writeFileSync(path.join(p, "trava.json"), "{}"),
  ],
  [
    "passos/ foi copiada para a pasta",
    (p) => {
      fsReal.mkdirSync(path.join(p, "passos", "1"), { recursive: true });
      fsReal.writeFileSync(
        path.join(p, "passos", "1", "resumo-do-passo.md"),
        "x",
      );
    },
  ],
  [
    "um arquivo estranho dentro de logs/",
    (p) => fsReal.writeFileSync(path.join(p, "logs", "x.txt"), "x"),
  ],
  [
    "um log novo que o manifesto não conhece",
    (p) => fsReal.writeFileSync(path.join(p, "logs", "7.log"), "novo"),
  ],
  [
    "um log foi adulterado depois do manifesto (mesmo tamanho)",
    (p) => fsReal.writeFileSync(path.join(p, "logs", "1.log"), "apply XX\n"),
  ],
  [
    "um log foi trocado por outro de tamanho diferente",
    (p) => fsReal.writeFileSync(path.join(p, "logs", "1.log"), "muito maior\n"),
  ],
  [
    "o diário foi adulterado depois do manifesto",
    (p) => fsReal.writeFileSync(path.join(p, "diario.json"), '{"versao":9}\n'),
  ],
  [
    "um arquivo do manifesto sumiu da pasta",
    (p) => fsReal.unlinkSync(path.join(p, "livro.json")),
  ],
  [
    "o manifesto sumiu",
    (p) => fsReal.unlinkSync(path.join(p, "manifesto.json")),
  ],
  [
    "o manifesto não é JSON",
    (p) => fsReal.writeFileSync(path.join(p, "manifesto.json"), "{ nao e json"),
  ],
  [
    "o manifesto lista um nome fora da lista branca",
    (p) => {
      const m = JSON.parse(lerTexto(path.join(p, "manifesto.json")));
      m.arquivos["resumo.md"] = { sha256: "0".repeat(64), bytes: 1 };
      fsReal.writeFileSync(path.join(p, "manifesto.json"), JSON.stringify(m));
    },
  ],
  [
    "o manifesto diz o sha256 de outro conteúdo",
    (p) => {
      const m = JSON.parse(lerTexto(path.join(p, "manifesto.json")));
      m.arquivos["diario.json"].sha256 = "f".repeat(64);
      fsReal.writeFileSync(path.join(p, "manifesto.json"), JSON.stringify(m));
    },
  ],
  [
    "o manifesto diz bytes diferentes do arquivo",
    (p) => {
      const m = JSON.parse(lerTexto(path.join(p, "manifesto.json")));
      m.arquivos["diario.json"].bytes += 1;
      fsReal.writeFileSync(path.join(p, "manifesto.json"), JSON.stringify(m));
    },
  ],
  [
    "o manifesto tem um campo a mais",
    (p) => {
      const m = JSON.parse(lerTexto(path.join(p, "manifesto.json")));
      m.extra = true;
      fsReal.writeFileSync(path.join(p, "manifesto.json"), JSON.stringify(m));
    },
  ],
]) {
  Deno.test(`--varrer: ${nome} = 5, e o artefato NÃO sobe (a lista branca vale no upload)`, async () => {
    const pasta = montarPastaDoArtefato("n5");
    estraga(pasta);
    const s = saidaFalsa();
    const codigo = await main({
      env: segredosDoYaml(pasta),
      argv: ["--varrer", pasta],
      log: s.escreverLog,
      erro: s.escreverErro,
    });
    assertEquals(codigo, 5, s.tudo.map((x) => x[1]).join("\n"));
  });
}

// ----- de ONDE é o manifesto: o sha e o run DESTE job (GITHUB_SHA, GITHUB_RUN_ID)

Deno.test("manifesto: de outro run ou de outro commit = 5 (a pasta tem de ser DESTE job)", () => {
  const pasta = montarPastaDoArtefato("identidade");
  const env = segredosDoYaml(pasta);
  assertEquals(varrerOArtefato(pasta, env).codigo, 0);
  const outroRun = varrerOArtefato(pasta, {
    ...env,
    GITHUB_RUN_ID: String(RUN_ID + 1),
  });
  assertEquals(outroRun.codigo, 5);
  assertStringIncludes(
    outroRun.linhas.join("\n"),
    "outro commit ou de outro run",
  );
  const outroSha = varrerOArtefato(pasta, {
    ...env,
    GITHUB_SHA: "c3".repeat(20),
  });
  assertEquals(outroSha.codigo, 5);
});

Deno.test("manifesto: GITHUB_SHA ou GITHUB_RUN_ID ausentes ou tortos = 5 (nunca 'confere' sem saber de onde é)", () => {
  const pasta = montarPastaDoArtefato("identidade2");
  const env = segredosDoYaml(pasta);
  for (const muda of [
    { GITHUB_SHA: undefined },
    { GITHUB_SHA: "abc" },
    { GITHUB_SHA: SHA.toUpperCase() },
    { GITHUB_RUN_ID: undefined },
    { GITHUB_RUN_ID: "" },
    { GITHUB_RUN_ID: "0" },
    { GITHUB_RUN_ID: "-3" },
    { GITHUB_RUN_ID: "1.5" },
    { GITHUB_RUN_ID: "abc" },
  ]) {
    const r = varrerOArtefato(pasta, { ...env, ...muda });
    assertEquals(r.codigo, 5, JSON.stringify(muda));
    // a recusa tem de vir da guarda do FORMATO (não só de a comparação com o
    // manifesto falhar por acaso): é ela que não deixa um valor torto virar "confere"
    assertStringIncludes(
      r.linhas.join("\n"),
      "não vieram no formato certo",
      JSON.stringify(muda),
    );
  }
});

Deno.test("conferirManifestoDoArtefato sem identidade vale o que o manifesto declara (uso direto)", () => {
  const pasta = montarPastaDoArtefato("identidade3");
  assertEquals(conferirManifestoDoArtefato(pasta).arquivos.length, 3);
  assertEquals(
    conferirManifestoDoArtefato(pasta, { sha: SHA, runId: RUN_ID }).arquivos
      .length,
    3,
  );
});

// ==================================================== AS DEPENDÊNCIAS REAIS

function ghEGit() {
  const chamadas = [];
  const respostas = new Map();
  const rodar = async (comando, args, opcoes = {}) => {
    chamadas.push({ comando, args, opcoes });
    const chave = `${comando} ${args.join(" ")}`;
    for (const [padrao, r] of respostas) {
      if (chave.includes(padrao)) {
        if (r instanceof Error) throw r;
        return typeof r === "function" ? r(chave) : r;
      }
    }
    throw new Error(`sem resposta para ${chave}`);
  };
  return { chamadas, respostas, rodar };
}

/** Um `spawn` falso: registra a chamada e responde como um filho que termina. */
function spawnFalso({
  stdout = "",
  stderr = "",
  codigo = 0,
  sinal = null,
} = {}) {
  const chamadas = [];
  const gerar = (cmd, args, opcoes) => {
    const filho = new EventEmitter();
    filho.stdout = new EventEmitter();
    filho.stderr = new EventEmitter();
    filho.stdin = {
      end: (entrada) => {
        filho.entrada = entrada;
        queueMicrotask(() => {
          filho.stdout.emit("data", stdout);
          filho.stderr.emit("data", stderr);
          filho.emit("close", sinal ? null : codigo, sinal);
        });
      },
    };
    chamadas.push({ cmd, args, opcoes, filho });
    return filho;
  };
  return { gerar, chamadas };
}

Deno.test("deps reais: o `gh api -i` (a cota, a janela, o refresco) roda SEM o token da org no ambiente, com o resto do contrato do ghComEntrada", async () => {
  const sp = spawnFalso({ stdout: "saida", stderr: "err", codigo: 0 });
  const d = montarDependenciasReais(envBom("/tmp/r", { OUTRA: "valor" }), {
    rodar: async () => "",
    spawn: sp.gerar,
  });
  assertEquals(typeof d.executarGhDaApi, "function");
  const r = await d.executarGhDaApi(["api", "-i", "x"], "corpo");
  assertEquals(r, { stdout: "saida", stderr: "err", codigo: 0 });
  const c = sp.chamadas[0];
  assertEquals(c.cmd, "gh");
  assertEquals(c.args, ["api", "-i", "x"]);
  assertEquals(c.filho.entrada, "corpo");
  assertEquals(c.opcoes.windowsHide, true);
  assertEquals(c.opcoes.timeout, 60_000);
  assert(
    c.opcoes.env !== undefined,
    "sem `env` o filho herdaria o processo inteiro",
  );
  assertEquals(c.opcoes.env.GH_TOKEN, TOKEN_GH);
  assertEquals(c.opcoes.env.OUTRA, "valor");
  assert(!("SUPABASE_ACCESS_TOKEN_LOJAS" in c.opcoes.env));
  assert(!JSON.stringify(c.opcoes.env).includes(TOKEN_LOJAS));
  // sem entrada: stdin fechado vazio
  await d.executarGhDaApi(["api", "-i", "y"]);
  assertEquals(sp.chamadas[1].filho.entrada, "");
});

Deno.test("deps reais: o `gh api -i` morto por sinal (prazo) REJEITA — a resposta se perdeu", async () => {
  const sp = spawnFalso({ sinal: "SIGTERM" });
  const d = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: async () => "",
    spawn: sp.gerar,
  });
  let lancou = false;
  try {
    await d.executarGhDaApi(["api", "-i", "x"]);
  } catch (e) {
    lancou = true;
    assertStringIncludes(String(e.message), "SIGTERM");
  }
  assert(lancou);
});

Deno.test("deps reais: a `api` do job (apiPeloGh em cima dela) lê o rate_limit sem o token da org no ambiente do gh", async () => {
  const sp = spawnFalso({
    stdout:
      'HTTP/2.0 200 OK\nx-ratelimit-remaining: 4000\n\n{"resources":{"core":{"remaining":4000}}}',
  });
  const d = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: async () => "",
    spawn: sp.gerar,
  });
  const api = apiPeloGh(d.executarGhDaApi);
  const r = await api({
    metodo: "GET",
    caminho: `repos/${REPO_DA_FROTA}/rate_limit`,
  });
  assertEquals(r.status, 200);
  assertEquals(sp.chamadas[0].args, [
    "api",
    "-i",
    "--method",
    "GET",
    `repos/${REPO_DA_FROTA}/rate_limit`,
  ]);
  assert(!("SUPABASE_ACCESS_TOKEN_LOJAS" in sp.chamadas[0].opcoes.env));
});

Deno.test("o job entrega o executarGhDaApi das dependências reais ao dependenciasDoJob (o `deps.api` da cota nasce dele)", async () => {
  const sp = spawnFalso();
  const reais = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: async () => "",
    spawn: sp.gerar,
  });
  const m = montarP4({ extraDeps: { executarGhDaApi: reais.executarGhDaApi } });
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.dependenciasDoJob[0];
  assert(p.executarGhDaApi === reais.executarGhDaApi);
  await p.executarGhDaApi(["api", "-i", "z"], null);
  assert(!("SUPABASE_ACCESS_TOKEN_LOJAS" in sp.chamadas[0].opcoes.env));
});

Deno.test("deps reais: o gh roda SEM o token da org no ambiente do filho (mantém o GH_TOKEN) e sempre como `gh`", async () => {
  const f = ghEGit();
  f.respostas.set("api x", "ok");
  const d = montarDependenciasReais(envBom("/tmp/r", { OUTRA: "valor" }), {
    rodar: f.rodar,
  });
  await d.rodarGh(["api", "x"], { timeout: 5 });
  const c = f.chamadas[0];
  assertEquals(c.comando, "gh");
  assertEquals(c.opcoes.timeout, 5);
  assertEquals(c.opcoes.env.GH_TOKEN, TOKEN_GH);
  assertEquals(c.opcoes.env.OUTRA, "valor");
  assert(
    !("SUPABASE_ACCESS_TOKEN_LOJAS" in c.opcoes.env),
    "o gh não precisa do token da org",
  );
  assert(!JSON.stringify(c.opcoes.env).includes(TOKEN_LOJAS));
});

Deno.test("deps reais: topoDoRamo lê o ref pela API do repositório da frota e só aceita commit de 40 hex", async () => {
  const f = ghEGit();
  const d = montarDependenciasReais(envBom("/tmp/r"), { rodar: f.rodar });
  f.respostas.set(
    `repos/${REPO_DA_FROTA}/git/ref/heads/${RAMO_CURTO}`,
    JSON.stringify({ object: { type: "commit", sha: SHA } }),
  );
  assertEquals(await d.topoDoRamo(RAMO_CURTO), SHA);
  assertEquals(f.chamadas[0].args[0], "api");
  // não é commit (tag anotada), sha torto, JSON torto, ramo com caractere estranho
  for (const resposta of [
    JSON.stringify({ object: { type: "tag", sha: SHA } }),
    JSON.stringify({ object: { type: "commit", sha: "abc" } }),
    JSON.stringify({}),
    "<html>",
  ]) {
    f.respostas.set(
      `repos/${REPO_DA_FROTA}/git/ref/heads/${RAMO_CURTO}`,
      resposta,
    );
    let lancou = false;
    try {
      await d.topoDoRamo(RAMO_CURTO);
    } catch {
      lancou = true;
    }
    assert(lancou, resposta);
  }
  for (const ramo of ["a b", "a;b", "$(x)", "", "../x y"]) {
    let lancou = false;
    const antes = f.chamadas.length;
    try {
      await d.topoDoRamo(ramo);
    } catch {
      lancou = true;
    }
    assert(lancou, ramo);
    assertEquals(f.chamadas.length, antes, "nenhum gh para ramo inválido");
  }
});

Deno.test("deps reais: commitExiste = `git -C <raiz> cat-file -e <sha>^{commit}`; sai do git = false; formato torto = false sem chamar o git", async () => {
  const f = ghEGit();
  const d = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: f.rodar,
    raiz: "/raiz/do/repo",
  });
  f.respostas.set("cat-file -e", "");
  assertEquals(await d.commitExiste(SHA_ANTERIOR), true);
  const c = f.chamadas[0];
  assertEquals(c.comando, "git");
  assertEquals(c.args, [
    "-C",
    "/raiz/do/repo",
    "cat-file",
    "-e",
    `${SHA_ANTERIOR}^{commit}`,
  ]);
  assert(!("SUPABASE_ACCESS_TOKEN_LOJAS" in c.opcoes.env));
  f.respostas.set("cat-file -e", new Error("fatal: Not a valid object name"));
  assertEquals(await d.commitExiste(SHA_ANTERIOR), false);
  const antes = f.chamadas.length;
  for (const torto of ["", "abc", "--help", `${SHA}\n`, null, undefined, 7])
    assertEquals(await d.commitExiste(torto), false);
  assertEquals(f.chamadas.length, antes);
});

Deno.test("deps reais: o cadastro, os canais, a org-central, o inventário e a org ao vivo são os módulos de verdade (caminhos que resolvem)", () => {
  const d = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: async () => "",
  });
  for (const nome of [
    "topoDoRamo",
    "commitExiste",
    "carregarLojas",
    "lerCanais",
    "carregarOrgCentral",
    "montarInventarioDoJob",
    "conferirOrgAoVivo",
    "rodarGh",
    "executarGhDaApi",
    "provarCanario",
  ])
    assertEquals(typeof d[nome], "function", nome);
  assert(d.montarInventarioDoJob === montarInventarioDoJob);
  // os arquivos versionados do repositório (cadastro e org-central), só leitura
  const cad = d.carregarLojas();
  assert(Object.keys(cad.lojas).length > 0);
  const org = d.carregarOrgCentral();
  assertEquals(typeof org.segredoDoGitHub, "string");
  const canais = d.lerCanais();
  assertEquals(typeof canais.ramoDaRelease, "string");
});

Deno.test("deps reais: NÃO leva provaDeBoot (a da parte 2 usa as chaves do ensaio) nem lerTagDeParar (usa o gh embrulhado pelo orçamento); lerTrava é o leitor real só com o token da org, e o que vier de fora prevalece", () => {
  const d = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: async () => "",
  });
  assert(!("provaDeBoot" in d), "provaDeBoot: o default da parte 2");
  assert(
    !("lerTagDeParar" in d),
    "lerTagDeParar: o default usa o gh do orçamento",
  );
  // com o token da org no ambiente (o envBom traz) o leitor real é ligado
  // (a prova do transporte está em frota_job_transporte_da_trava_test.ts)
  assertEquals(typeof d.lerTrava, "function");
  // sem o token, a chave fica de fora como sempre foi
  const semToken = montarDependenciasReais(
    envBom("/tmp/r", { SUPABASE_ACCESS_TOKEN_LOJAS: undefined }),
    { rodar: async () => "" },
  );
  assertEquals(semToken.lerTrava, undefined);
  const leitor = async () => ({ lida: true, livre: true });
  const d2 = montarDependenciasReais(envBom("/tmp/r"), {
    rodar: async () => "",
    lerTrava: leitor,
  });
  assert(d2.lerTrava === leitor);
});

// ----------------------------------------------------- a prova do canário

function montarProva({ lotes = [], requeridas = [], naBase = [] } = {}) {
  const chamadas = { dependenciasReais: [], evidencia: [], provar: [] };
  const rodarGhDoPortao = async (args) => {
    chamadas.gh = (chamadas.gh ?? []).concat([args]);
    return JSON.stringify({ id: Number(args[1].split("/").at(-1)) });
  };
  const soGitHub = {
    listarRuns: async () => ["so-github"],
    logDoRun: async () => "log-so-github",
  };
  const portao = {
    nome: "portao",
    rodarGh: rodarGhDoPortao,
    listarRuns: async () => ["COM-LIVRO"],
    logDoRun: async () => "log-com-livro",
    lerArquivoNoSha: () => "arquivo",
    arvoreIgual: async () => true,
    listarMigrationsNoSha: async (sha) => {
      chamadas.migracoesDo = sha;
      return naBase.map((v) => `${v}_x.sql`);
    },
    canais: { provasDeObjetos: lotes },
  };
  const contexto = {
    topo: SHA,
    funcoesDoSha: ["criar-pagamento"],
    requeridas,
    problemas: [],
  };
  const ligada = ligarProvaDoCanario({
    dependenciasReais: (o) => {
      chamadas.dependenciasReais.push(o);
      return soGitHub;
    },
    evidenciaDaProva: async (a) => {
      chamadas.evidencia.push(a);
      return { ok: true, estado: "POSITIVA" };
    },
    functionsDaRelease: async (a) => {
      chamadas.fdr = a;
      return [{ nome: "criar-pagamento" }];
    },
    provarCanario: async (a) => {
      chamadas.provar.push(a);
      return { ok: true, prova: PROVA_OK.prova };
    },
  });
  return { ligada, chamadas, portao, contexto, soGitHub };
}
const argsDaProva = (m) => ({
  sha: SHA,
  shaAnterior: SHA_ANTERIOR,
  runIdProva: 46254443286,
  validadeHoras: 6,
  agora: 1_800_000_000_000,
  portao: m.portao,
  contexto: m.contexto,
});

Deno.test("prova do canário real: lê o run pela API REST do repositório da frota, pelo gh EMBRULHADO do portão, só com id inteiro seguro", async () => {
  const m = montarProva();
  const r = await m.ligada(argsDaProva(m));
  assertEquals(r.ok, true);
  const a = m.chamadas.provar[0];
  assertEquals(a.sha, SHA);
  assertEquals(a.shaAnterior, SHA_ANTERIOR);
  assertEquals(a.runIdProva, 46254443286);
  assertEquals(a.validadeHoras, 6);
  assertEquals(a.agora, 1_800_000_000_000);
  const run = await a.lerRun(46254443286);
  assertEquals(run.id, 46254443286);
  assertEquals(m.chamadas.gh[0], [
    "api",
    `repos/${REPO_DA_FROTA}/actions/runs/46254443286`,
  ]);
  for (const torto of [0, -1, 1.5, "7", "../x", Number.NaN, 2 ** 60]) {
    let lancou = false;
    try {
      await a.lerRun(torto);
    } catch {
      lancou = true;
    }
    assert(lancou, String(torto));
  }
});

Deno.test("prova do canário real: a ficha 'a' e a lista de runs vêm SÓ do GitHub (nunca da fonte combinada com o livro) e o gh é o do portão", async () => {
  const m = montarProva({
    lotes: [{ consulta: "9a-x", versoes: ["20261201000001"] }],
    requeridas: ["20261201000001"],
  });
  await m.ligada(argsDaProva(m));
  // a `dependenciasReais` recebeu o gh do portão e um supabase que não pode ser usado
  const d = m.chamadas.dependenciasReais[0];
  assert(d.rodarGh === m.portao.rodarGh);
  let lancou = false;
  try {
    await d.rodarSupabase(["x"]);
  } catch {
    lancou = true;
  }
  assert(lancou, "a prova do canário não fala com o CLI do Supabase");
  const a = m.chamadas.provar[0];
  assertEquals(await a.listarRuns("publicar-functions.yml", {}), ["so-github"]);
  await a.evidenciaDaProva({
    consulta: "9a-x",
    projeto: "ikcous-publicada",
    ref: IKCOUS,
    sha: SHA,
    validadeHoras: 6,
    agora: 1,
  });
  const e = m.chamadas.evidencia[0];
  assertEquals(e.consulta, "9a-x");
  assertEquals(e.topo, SHA);
  assertEquals(await e.deps.listarRuns(), ["so-github"], "nunca ['COM-LIVRO']");
  assertEquals(await e.deps.logDoRun(1), "log-so-github");
  assert(e.deps.arvoreIgual === m.portao.arvoreIgual, "o resto é do portão");
});

Deno.test("prova do canário real: as functions que a versão muda saem de `functionsDaRelease` com as functions do SHA e o leitor de arquivo do portão", async () => {
  const m = montarProva();
  await m.ligada(argsDaProva(m));
  const a = m.chamadas.provar[0];
  const nomes = await a.functionsDaRelease(SHA, SHA_ANTERIOR);
  assertEquals(nomes, [{ nome: "criar-pagamento" }]);
  assertEquals(m.chamadas.fdr.sha, SHA);
  assertEquals(m.chamadas.fdr.shaAnterior, SHA_ANTERIOR);
  assertEquals(m.chamadas.fdr.funcoesDoSha, ["criar-pagamento"]);
  assert(m.chamadas.fdr.lerArquivoNoSha === m.portao.lerArquivoNoSha);
});

Deno.test("prova do canário real: só exige ficha dos lotes com migration NOVA em relação ao sha anterior e que valem para o canário (soNosRefs)", async () => {
  const m = montarProva({
    lotes: [
      { consulta: "velho", versoes: ["20261101000001"] },
      { consulta: "novo", versoes: ["20261201000001", "20261201000002"] },
      {
        consulta: "so-da-savy",
        versoes: ["20261201000003"],
        soNosRefs: ["gnjsrucsmjkajijrakzr"],
      },
      {
        consulta: "so-do-canario",
        versoes: ["20261201000004"],
        soNosRefs: [IKCOUS],
      },
      { consulta: "sem-versao-da-release", versoes: ["20269999999999"] },
    ],
    requeridas: [
      "20261101000001",
      "20261201000001",
      "20261201000003",
      "20261201000004",
    ],
    naBase: ["20261101000001"],
  });
  await m.ligada(argsDaProva(m));
  const lotes = await m.chamadas.provar[0].lotesDaVersao();
  assertEquals(m.chamadas.migracoesDo, SHA_ANTERIOR);
  assertEquals(
    lotes.map((l) => l.consulta),
    ["novo", "so-do-canario"],
  );
});

Deno.test("prova do canário real: `canais` ou `provasDeObjetos` ausentes = a leitura de lotes LANÇA (falha fechada), nunca 'nenhum lote'", async () => {
  for (const canais of [
    undefined,
    {},
    { provasDeObjetos: "x" },
    { provasDeObjetos: null },
  ]) {
    const m = montarProva({ requeridas: ["20261201000001"] });
    if (canais === undefined) m.portao.canais = undefined;
    else m.portao.canais = canais;
    await m.ligada(argsDaProva(m));
    let lancou = false;
    try {
      await m.chamadas.provar[0].lotesDaVersao();
    } catch {
      lancou = true;
    }
    assert(lancou, JSON.stringify(canais));
  }
  // lista vazia de verdade é válida: nenhum lote exigido
  const ok = montarProva({ lotes: [] });
  await ok.ligada(argsDaProva(ok));
  assertEquals(await ok.chamadas.provar[0].lotesDaVersao(), []);
});

Deno.test("prova do canário real: lista de migrations do sha anterior que não se lê = a leitura de lotes LANÇA (a prova recusa com LOTES_ILEGIVEIS), nunca 'nenhum lote'", async () => {
  const m = montarProva({ lotes: [{ consulta: "x", versoes: ["1"] }] });
  m.portao.listarMigrationsNoSha = async () => {
    throw new Error("git sumiu");
  };
  await m.ligada(argsDaProva(m));
  let lancou = false;
  try {
    await m.chamadas.provar[0].lotesDaVersao();
  } catch {
    lancou = true;
  }
  assert(lancou);
});

// ===================================================== exigirRefrescoCoerente

const lojaDe = (estado, ref = UM) => ({ ref, estado });
const refrescoCom = (estados, refs = [UM, DOIS]) => ({
  codigo: 0,
  lojas: estados.map((e, i) => lojaDe(e, refs[i])),
});

Deno.test("exigirRefrescoCoerente: aceita só 'estado igual' ou 'PRONTA → PARADA'", () => {
  const antes = [lojaDe("PRONTA", UM), lojaDe("PARADA", DOIS)];
  // igual
  exigirRefrescoCoerente(refrescoCom(["PRONTA", "PARADA"]), antes);
  // PRONTA → PARADA
  exigirRefrescoCoerente(refrescoCom(["PARADA", "PARADA"]), antes);
  // as outras lojas: NAO_ABERTA e FORA_DO_AR ficam como estão
  exigirRefrescoCoerente(refrescoCom(["NAO_ABERTA", "FORA_DO_AR"]), [
    lojaDe("NAO_ABERTA", UM),
    lojaDe("FORA_DO_AR", DOIS),
  ]);
});

for (const [de, para] of [
  ["PARADA", "PRONTA"],
  ["NAO_ABERTA", "PRONTA"],
  ["NAO_ABERTA", "PARADA"],
  ["PARADA", "NAO_ABERTA"],
  ["PRONTA", "NAO_ABERTA"],
  ["PRONTA", "FORA_DO_AR"],
  ["PRONTA", "RECUSADA"],
  ["PRONTA", "FROTA_DIVIDIDA"],
  ["PARADA", "FORA_DO_AR"],
  ["FORA_DO_AR", "PARADA"],
  ["PRONTA", "qualquer coisa"],
]) {
  Deno.test(`exigirRefrescoCoerente: ${de} → ${para} é recusado (o refresco só REBAIXA PRONTA para PARADA)`, () => {
    let lancou = false;
    try {
      exigirRefrescoCoerente(refrescoCom([para, "PARADA"]), [
        lojaDe(de, UM),
        lojaDe("PARADA", DOIS),
      ]);
    } catch {
      lancou = true;
    }
    assert(lancou, `${de} → ${para}`);
  });
}

Deno.test("refresco que muda PRONTA → NAO_ABERTA no job inteiro: a loja vira PARADA REFRESCO_NAO_ALCANCOU e a saída não é 0", async () => {
  const m = montarP4({
    refresco: async ({ lojas }) => ({
      ...(await refrescoNeutro({ lojas })),
      lojas: lojas.map((l) => ({ ...l, estado: "NAO_ABERTA" })),
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  // o refresco que mente é RECUSADO (código 3, "lançou"), e as PRONTA caem para PARADA
  assertEquals(r.codigo, 3);
  const doJob = r.resultado.lojas.filter((l) => l.canario !== true);
  assert(doJob.length >= 2);
  for (const l of doJob) {
    assertEquals(l.estado, "PARADA");
    assertEquals(l.motivo, "REFRESCO_NAO_ALCANCOU");
  }
});

// ================================================== O RÓTULO DO ESTADO (9)

const fimDoLog = (r) => JSON.parse(r.linhasDoLog.at(-1).slice("FROTA ".length));

Deno.test("código 3 vindo só do FIM (livro com apply em andamento): o resumo e a linha FIM dizem INCERTO, não 'PRONTA · saída 3'; o código segue 3", async () => {
  const m = montarP4({ aplicarEmAndamento: [2 ** 52 + 3] });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  const md = lerTexto(path.join(m.pasta, "resumo.md"));
  assert(!md.includes("PRONTA** · saída **3"), md.split("\n")[2]);
  assertStringIncludes(md, "Estado: INCERTO");
  assertStringIncludes(md, "saída **3**");
  // o que a frota terminou continua dito (sem enganar)
  assertStringIncludes(md, "a frota terminou PRONTA");
  const fim = fimDoLog(r);
  assertEquals(fim.estado, "INCERTO");
  assertEquals(fim.codigo, 3);
  assertEquals(fim.livroIncerto, true);
});

Deno.test("código 3 vindo do artefato que não montou: a linha FIM diz INCERTO", async () => {
  const m = montarP4({
    troca: {
      gravarManifesto: () => {
        throw new Error("disco cheio");
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  const fim = fimDoLog(r);
  assertEquals(fim.estado, "INCERTO");
  assertEquals(fim.artefato, false);
});

Deno.test("o rótulo não muda onde a frota já deu o código: PRONTA·0, PARADA·1 e FROTA_DIVIDIDA·1 ficam como estão", async () => {
  const pronta = montarP4();
  const r0 = await executarFrotaNoJob(pronta.env, pronta.deps);
  assertEquals(r0.codigo, 0);
  assertStringIncludes(
    lerTexto(path.join(pronta.pasta, "resumo.md")),
    "Estado: PRONTA** · saída **0",
  );
  assertEquals(fimDoLog(r0).estado, "PRONTA");

  const parada = montarP4({
    envExtra: { FROTA_EM_VOO: "1" },
    resultadoDaLoja: (ref) =>
      ref === UM
        ? {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: "x",
            passos: [],
          }
        : { estado: "PRONTA", ref, passos: [] },
  });
  const r1 = await executarFrotaNoJob(parada.env, parada.deps);
  assertEquals(r1.codigo, 1);
  const md = lerTexto(path.join(parada.pasta, "resumo.md"));
  assert(md.includes("saída **1**"));
  assert(!md.includes("Estado: INCERTO"));
  assert(fimDoLog(r1).estado !== "INCERTO");
});

// ================================================== O PONTO DO LEITOR DE TRAVA

Deno.test("lerTrava declarado: se vier nas dependências, chega ao resolverAppliesIncertos (o único ponto), e só ele", async () => {
  const leitor = async () => ({ lida: true, livre: true });
  const m = montarP4({ extraDeps: { lerTrava: leitor } });
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args["resolverAppliesIncertos#params"][0];
  assert(p.lerTrava === leitor);
  assert(!("lerTrava" in m.args.aplicarResolucoes[0][0].deps));
});

Deno.test("lerTrava ausente: a chave nem existe (nenhum 'nao-rodou' automático sai)", async () => {
  const m = montarP4();
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args["resolverAppliesIncertos#params"][0];
  assert(!("lerTrava" in p));
});

Deno.test("lerTrava que não é função = recusa de dependência (código 2) antes de tocar em qualquer coisa", async () => {
  const m = montarP4({ extraDeps: { lerTrava: "x" } });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 2);
  assertEquals(r.etapa, "DEPENDENCIAS");
  assertEquals(m.args.restaurarParaOJob, undefined);
});
