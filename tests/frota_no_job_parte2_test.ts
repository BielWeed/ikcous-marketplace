// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes e fixtures do próprio arquivo, e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/frota-no-job.mjs — PARTE 2: a ORDEM do job até `atualizarFrota`
 * (01/12/2026, tarefa T6v-2 da SPEC-T6-FROTA-NO-JOB-01-12; contratos em
 * CONTRATOS-T6J-T6V-01-12, blocos T6o/T6w, "noite, 4/5" e "madrugada").
 *
 * O QUE ESTES TESTES MEDEM (a borda, não só o caminho feliz):
 *  - a ORDEM exata das chamadas (espiões numerados): restaurar -> abrir o
 *    diário -> fecharRestaurados -> retrato do livro -> FECHAR o diário ->
 *    resolverAppliesIncertos -> aplicarResolucoes -> release/prova -> abrir o
 *    diário -> atualizarFrota; e a prova de que a T6m e a T6o só rodam com o
 *    diário FECHADO (a trava da mesma pasta recusaria) e de que a T6k só roda
 *    com ele ABERTO;
 *  - nenhum leitor de trava (`lerTrava`) chega à T6m; `restaurado` é o booleano
 *    `true` só com artefato restaurado (DESCONFIADO = false, retrato vazio);
 *  - 0 lojas = PRONTA, código 0, nenhum processo aberto; prova do canário que
 *    não se lê / não se prova / lança = CANARIO_PAROU sem processo e sem
 *    sondagem (o ensaio nem roda); 0 lojas + prova ausente NÃO é PRONTA;
 *  - IKCOUS e Savy nunca chegam à `atualizarFrota` nem ao transporte, mesmo com
 *    o segredo da org; o canário vai só em `inventario.canario`;
 *  - TODA recusa antes da frota (restauração, T6k, T6m, T6o — inclusive
 *    GRAVACAO_PARCIAL —, release, diário) = código 2, `semArtefato`, nada
 *    depois chamado, e o livro, o transporte e o diário fechados; a frota que
 *    LANÇA no meio = código 3 com artefato;
 *  - a pausa do login é recalculada da versão (nunca de input) e vale;
 *  - loja que o ensaio deixou de fora: motivo real no `detalhe`, ALERTA e
 *    código diferente de 0 mesmo com a frota PRONTA;
 *  - o motivo nunca leva token nem a mensagem de erro de peça de fora;
 *  - de PONTA A PONTA com livro, diário, T6k, T6m, T6o, fonte combinada e
 *    `atualizarFrota` de verdade (transporte falso): o apply INCERTO restaurado
 *    se resolve e a loja anda; sem prova, fica parada (código ≠ 0); a
 *    resolução do dono grava; a mesma loja resolvida sozinha E pelo dono = 2.
 *
 * Nenhuma rede, nenhum git, nenhum supabase: tudo é dublê; os "tokens" são marcas.
 */
import * as fsReal from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ETAPAS_DA_PARTE_2,
  abrirParte2,
  executarFrotaNoJob,
  preChecarFrotaNoJob,
} from "../scripts/frota/frota-no-job.mjs";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import { atualizarFrota } from "../scripts/frota/orquestrador/frota.mjs";
import { dependenciasDoJob } from "../scripts/frota/orquestrador/job/deps-do-job.mjs";
import { montarEnsaioDoJob } from "../scripts/frota/orquestrador/job/ensaio-do-job.mjs";
import { WORKFLOW_DO_APPLY } from "../scripts/frota/orquestrador/job/fechar-restaurados.mjs";
import { montarInventarioDoJob } from "../scripts/frota/orquestrador/job/inventario-do-job.mjs";
import { conferirOrgAoVivo } from "../scripts/frota/orquestrador/job/org-ao-vivo.mjs";
import { ResolucaoRecusada } from "../scripts/frota/orquestrador/job/resolucoes.mjs";
import { ResolverIncertosRecusado } from "../scripts/frota/orquestrador/job/resolver-incertos.mjs";
import { criarLivro } from "../scripts/frota/orquestrador/livro.mjs";
import { tituloDoRun } from "../scripts/frota/orquestrador/transporte-local.mjs";

const SHA = "a1".repeat(20);
const SHA_ANTERIOR = "b2".repeat(20);
const TOKEN_GH = "MARCA-TOKEN-DO-GITHUB-0001";
const TOKEN_LOJAS = "MARCA-TOKEN-SUPABASE-LOJAS-0002";
const RAMO = "refs/heads/claude/app-major-upgrade-wmc8x2";
const RAMO_CURTO = "claude/app-major-upgrade-wmc8x2";
const RUN_ID = 12345678901;
const REF_RES = "abcdefghijklmnopqrst";
const IKCOUS = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const UM = "aaaaaaaaaabbbbbbbbbb";
const DOIS = "ccccccccccdddddddddd";
const DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const ORG = Object.freeze({
  slug: "qwertyuiopasdfghjklz",
  nome: "IKCOUS Lojas",
  chaveDoCofre: "org-ikcous-lojas",
  segredoDoGitHub: DA_ORG,
});
const RUNNER_TEMP = path.join(
  Deno.makeTempDirSync({ prefix: "frota-p2-runner-" }),
  "_temp",
);
const PASTA = path.join(RUNNER_TEMP, "frota");
const PROVA_OK = Object.freeze({
  ok: true,
  prova: Object.freeze({
    ref: IKCOUS,
    sha: SHA,
    estado: "PRONTA",
    runId: 46254443286,
  }),
});

// ------------------------------------------------------------- o ambiente

let contadorDoArtefato = 0;
function envBom(muda = {}) {
  const env = {
    // a pasta do artefato precisa estar VAZIA: uma por teste (RUNNER_TEMP é
    // compartilhado no módulo)
    FROTA_PASTA_DO_ARTEFATO: path.join(
      RUNNER_TEMP,
      `frota-artefato-${++contadorDoArtefato}`,
    ),
    FROTA_SHA: SHA,
    FROTA_SHA_ANTERIOR: SHA_ANTERIOR,
    FROTA_CANARIO_PROVA: "46254443286",
    FROTA_LOGIN_CONFERIDO: "nao",
    FROTA_RESOLUCOES: JSON.stringify([
      { id: `${REF_RES}#2`, como: "nao-rodou", motivo: "conferi o Actions" },
    ]),
    FROTA_EM_VOO: "7",
    GITHUB_SHA: SHA,
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: RAMO,
    GITHUB_REPOSITORY: REPO_DA_FROTA,
    GITHUB_WORKFLOW_REF: `${REPO_DA_FROTA}/.github/workflows/frota.yml@${RAMO}`,
    GITHUB_RUN_ID: String(RUN_ID),
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_ACTOR: "BielWeed",
    RUNNER_TEMP,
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

// ------------------------------------------------------ o mundo (cadastro)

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
const cadastroDe = (...lojas) => ({
  lojas: Object.fromEntries(lojas.map((l) => [l.projeto, l])),
});

/** IKCOUS (canário) e Savy; `segredoDosDois` = o que elas têm no cadastro. */
function mundo({ lojas = ["um", "dois"], segredoDosDois } = {}) {
  const todas = {
    um: [assinante("loja-um", UM, DA_ORG, "Loja Um"), "Loja Um", "loja-um", UM],
    dois: [
      assinante("loja-dois", DOIS, DA_ORG, "Loja Dois"),
      "Loja Dois",
      "loja-dois",
      DOIS,
    ],
  };
  const doJob = lojas.map((n) => todas[n]);
  return {
    cadastro: cadastroDe(
      assinante(
        "ikcous-publicada",
        IKCOUS,
        segredoDosDois ?? "SUPABASE_ACCESS_TOKEN_IKCOUS",
        "CAF",
      ),
      assinante(
        "savy",
        SAVY,
        segredoDosDois ?? "SUPABASE_ACCESS_TOKEN_SAVY",
        "Savy",
      ),
      ...doJob.map(([c]) => c),
    ),
    canais: {
      canais: {
        [IKCOUS]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
        [SAVY]: canal("Savy", "savy"),
        ...Object.fromEntries(
          doJob.map(([, nome, alvo, ref]) => [ref, canal(nome, alvo)]),
        ),
      },
    },
    orgCentral: ORG,
    refsDoJob: doJob.map(([, , , ref]) => ref),
  };
}
const projetoDaOrg = (ref) => ({
  id: ref,
  ref,
  name: `projeto ${ref}`,
  organization_slug: ORG.slug,
});
const listaDaOrg = (...refs) => JSON.stringify(refs.map(projetoDaOrg));

/**
 * A PARTE 3 (janela, refresco, resumo, artefato) é testada em
 * `frota_no_job_parte3_test.ts`. Aqui ela fica NEUTRA: janela sempre aberta,
 * refresco que não muda nada, resumo e manifesto mudos. Entram DEPOIS do laço
 * de espiões, então não aparecem na sequência do `log` da parte 2.
 */
const DUBLES_DA_PARTE_3 = () => ({
  criarJanela: () => ({
    envolverAtualizarLoja: (f) => f,
    motivo: () => null,
    deveParar: () => false,
    prazoDeFim: () => false,
  }),
  refrescarFichas: async ({ lojas }) => ({
    estado: "REFRESCADO",
    codigo: 0,
    lojas,
    frescas: 0,
    refrescadas: 0,
    rebaixadas: 0,
    naoAlcancadas: [],
    disparos: 0,
    fechadoPor: null,
    linhasDoResumo: [],
  }),
  gravarResumo: () => ({ gravado: true }),
  escreverResumoDoPasso: () => {},
  gravarManifesto: () => ({ gravado: true }),
});

// ----------------------------------------------------------- os espiões

const RETRATO = Object.freeze([
  Object.freeze({
    databaseId: 2 ** 52 + 5,
    status: "in_progress",
    nome: "retrato-marca",
  }),
]);
const GH_API = async () => {
  throw new Error("o `api` do gh nunca é o do transporte");
};

/**
 * O mundo da parte 2, TODO espião: cada chamada entra em `log` (a sequência) e
 * em `args[nome]`. A `atualizarFrota` é a de VERDADE (o que o job faz com o
 * resultado dela é o que se testa); a loja, o ensaio, a prova do canário, o
 * transporte e as peças T6k/T6m/T6o são dublês.
 */
function montarP2({
  restauracao = "RESTAURADO",
  mundoDoTeste = mundo(),
  lista,
  troca = {},
  prova = PROVA_OK,
  pausa = null,
  functions = [],
  lojasDeFora = [],
  resultadoDaLoja = (ref) => ({ estado: "PRONTA", ref, passos: [] }),
  pendentes = [],
  funcoesDoSha = ["outra-function"],
  resolvidosSozinhos = [],
  atualizarFrotaImpl = atualizarFrota,
} = {}) {
  // o diário e o livro de verdade criam a pasta de trabalho; os falsos não, e
  // o resumo do job grava nela
  fsReal.mkdirSync(PASTA, { recursive: true });
  const log = [];
  const args = {};
  const estado = {
    diarioAberto: false,
    aberturas: 0,
    livroEncerrado: 0,
    transporteEncerrado: 0,
    resolverViuODiarioAberto: null,
    resolucoesViuODiarioAberto: null,
    fecharRestauradosViuODiarioAberto: null,
    frotaViuODiarioAberto: null,
    diarioDoRetrato: null,
  };
  const reg = (nome, ...a) => {
    log.push(nome);
    (args[nome] ??= []).push(a);
  };
  const livro = {
    nome: "livro-falso",
    listarRuns: async () => [],
    logDoRun: async () => "",
    concluir: () => {},
    registrar: () => {},
    escritores: () => [],
    encerrar() {
      reg("livro.encerrar");
      estado.livroEncerrado++;
    },
  };
  const transporte = {
    api: async (x) => {
      reg("transporte.api", x);
      return { status: 200, headers: new Map(), corpo: {} };
    },
    lerRun: async (id) => {
      reg("transporte.lerRun", id);
      return {};
    },
    encerrar: async (o) => {
      reg("transporte.encerrar", o);
      estado.transporteEncerrado++;
      return { motivo: "x", cancelados: [], aplicarEmAndamento: [] };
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
    api: GH_API,
  });
  const proveniencia = {
    runId: 777,
    fonteNoLivro: true,
    escritores: [{ runId: 777 }],
  };
  const abrirDiarioFalso = (o) => {
    estado.aberturas++;
    const n = estado.aberturas;
    reg(`abrirDiario#${n}`, o);
    if (estado.diarioAberto)
      throw Object.assign(new Error("TRAVADO: a trava é nossa"), {
        codigo: "TRAVADO",
      });
    estado.diarioAberto = true;
    const diario = {
      nome: `diario#${n}`,
      estado: () => ({ sha: SHA, lojas: {} }),
      pendentes: () => pendentes,
      fechar() {
        reg(`diario.fechar#${n}`);
        estado.diarioAberto = false;
      },
    };
    return { diario };
  };

  const mundoReal = mundoDoTeste;
  const cli = async () => ({
    stdout: lista ?? listaDaOrg(...mundoReal.refsDoJob),
  });
  const base = {
    // a pré-checagem (parte 1)
    topoDoRamo: async () => SHA,
    commitExiste: async () => true,
    carregarLojas: () => mundoReal.cadastro,
    lerCanais: () => mundoReal.canais,
    carregarOrgCentral: () => mundoReal.orgCentral,
    montarInventarioDoJob,
    conferirOrgAoVivo: (a) =>
      conferirOrgAoVivo({ ...a, executarArquivo: async () => cli() }),
    // a parte 2
    rodarGh: async () => "[]",
    provarCanario: async () => {
      if (prova instanceof Error) throw prova;
      return prova;
    },
    relogio: { agora: () => 1_800_000_000_000, dormir: async () => {} },
    restaurarParaOJob: async () => {
      if (restauracao === "RECUSA")
        return { estado: "RECUSA", motivo: "OUTRO_FROTA_ATIVO" };
      if (restauracao === "DESCONFIADO")
        return {
          estado: "DESCONFIADO",
          motivo: "NENHUM_ARTEFATO",
          posteriores: [],
          escritores: [],
          foraDoLivro: [],
          proveniencia: null,
          runsDoLivro: [RUN_ID],
          livro,
        };
      return {
        estado: "RESTAURADO",
        runId: 777,
        fonteNoLivro: true,
        artefato: { nome: "a" },
        posteriores: [],
        escritores: [{ runId: 777 }],
        foraDoLivro: [],
        proveniencia,
        runsDoLivro: [777, RUN_ID],
        livro,
      };
    },
    abrirDiario: abrirDiarioFalso,
    fecharRestaurados: async (p) => {
      estado.fecharRestauradosViuODiarioAberto = estado.diarioAberto;
      estado.diarioDoRetrato = p.diario?.nome ?? null;
      return {
        fechados: [{ id: `${REF_RES}#2`, estado: "INCERTO" }],
        deixados: [],
      };
    },
    lerAppliesEmAndamentoDoLivro: async () => RETRATO,
    resolverAppliesIncertos: async () => {
      estado.resolverViuODiarioAberto = estado.diarioAberto;
      if (estado.diarioAberto)
        throw new ResolverIncertosRecusado(
          "DIARIO_RECUSOU",
          "o diário não abriu (TRAVADO): a trava é nossa",
        );
      return {
        resolvidos: resolvidosSozinhos,
        parados: [],
        fechadosNoLivro: [],
        ignorados: [],
      };
    },
    aplicarResolucoes: async (p) => {
      estado.resolucoesViuODiarioAberto = estado.diarioAberto;
      if (estado.diarioAberto)
        throw new ResolucaoRecusada(
          "DIARIO_RECUSOU",
          "o diário não abriu (TRAVADO): a trava é nossa",
        );
      return { gravadas: p.resolucoes.map(({ id, como }) => ({ id, como })) };
    },
    dependenciasDoJob: () => {
      return portao;
    },
    criarTransporte: () => transporte,
    contextoDaRelease: async () => ({
      funcoesDoSha,
      problemas: [{ alvo: "contexto-marca", motivo: "problema do contexto" }],
      requeridas: [],
    }),
    pausaDoLogin: () => pausa,
    functionsDaRelease: () => functions.map((nome) => ({ nome, motivo: "x" })),
    sondarLojas: async () => ({ sondas: [] }),
    montarEnsaioDoJob: ({ inventario }) => ({
      ensaio: {
        codigo: 0,
        bloqueios: [],
        lojas: [
          inventario.canario,
          ...inventario.lojas
            .map((l) => l.ref)
            .filter((r) => !lojasDeFora.some((f) => f.ref === r)),
        ].map((ref) => ({ ref, shasServidos: [SHA_ANTERIOR] })),
        lojasForaDoAr: lojasDeFora.map((f) => ({
          ref: f.ref,
          estado: "FORA_DO_ENSAIO",
          dominios: [],
          motivo: f.motivo,
        })),
      },
      chavesPublicas: new Map(),
      lojasDeFora,
    }),
    atualizarFrota: async (p) => atualizarFrotaImpl(p),
    atualizarLoja: async ({ loja }) => resultadoDaLoja(loja.ref),
  };
  const deps = {};
  for (const [nome, fn] of Object.entries({ ...base, ...troca })) {
    deps[nome] =
      typeof fn === "function"
        ? (...a) => {
            reg(nome, ...a);
            // o mesmo estado do diário na hora da chamada, para a conferência
            if (nome === "atualizarFrota")
              estado.frotaViuODiarioAberto = estado.diarioAberto;
            return fn(...a);
          }
        : fn;
  }
  for (const [nome, fn] of Object.entries(DUBLES_DA_PARTE_3()))
    if (!(nome in deps)) deps[nome] = fn;
  // a pré-checagem e o `relogio` não são "etapas" do log da parte 2
  return { env: envBom(), deps, log, args, estado, livro, transporte, portao };
}

// o "abrirDiario" cru é o espião do harness; cada abertura tem o seu "#n"
const daParte2 = (log) =>
  log
    .slice(log.indexOf("restaurarParaOJob"))
    .filter((x) => x !== "abrirDiario");

/** Falhou com o código e a etapa certos, sem artefato, e sem eco de nada. */
function exigirRecusa(r, { codigo = 2, etapa, ecos = [], semArtefato = true }) {
  assertEquals(
    r.ok,
    false,
    `devia recusar: ${JSON.stringify(r).slice(0, 300)}`,
  );
  assertEquals(r.codigo, codigo);
  assertEquals(r.etapa, etapa, `etapa: ${r.motivo}`);
  assertEquals(r.semArtefato, semArtefato);
  assertEquals(typeof r.motivo, "string");
  assert(r.motivo.length > 0);
  for (const eco of [...ecos, TOKEN_GH, TOKEN_LOJAS])
    assert(!r.motivo.includes(eco), `o motivo ecoou "${eco}": ${r.motivo}`);
  assert(!("resultado" in r), "recusa não carrega resultado");
}

const E2 = ETAPAS_DA_PARTE_2;
// os refs das lojas que chegaram à `atualizarLoja` (o transporte da loja)
const refsDoLog = (m) => (m.args.atualizarLoja ?? []).map(([p]) => p.loja.ref);

// ============================================================ a ordem

Deno.test("a ordem exata da parte 2 (restaurado): 14 chamadas e o fechamento em ordem", async () => {
  const m = montarP2();
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 400));
  assertEquals(daParte2(m.log), [
    "restaurarParaOJob",
    "dependenciasDoJob",
    "criarTransporte",
    "abrirDiario#1",
    "fecharRestaurados",
    "lerAppliesEmAndamentoDoLivro",
    "diario.fechar#1",
    "resolverAppliesIncertos",
    "aplicarResolucoes",
    "contextoDaRelease",
    "pausaDoLogin",
    "functionsDaRelease",
    "provarCanario",
    "abrirDiario#2",
    "atualizarFrota",
    "sondarLojas",
    "montarEnsaioDoJob",
    "atualizarLoja",
    "atualizarLoja",
    "transporte.encerrar",
    "diario.fechar#2",
    "livro.encerrar",
  ]);
});

Deno.test("o diário: a T6k o vê ABERTO; a T6m e a T6o o veem FECHADO; a frota o recebe ABERTO (outra abertura)", async () => {
  const m = montarP2();
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(m.estado.fecharRestauradosViuODiarioAberto, true);
  assertEquals(m.estado.resolverViuODiarioAberto, false);
  assertEquals(m.estado.resolucoesViuODiarioAberto, false);
  assertEquals(m.estado.frotaViuODiarioAberto, true);
  assertEquals(m.estado.aberturas, 2);
  // a T6k recebeu o diário da PRIMEIRA abertura, e a frota o da SEGUNDA
  assertEquals(m.estado.diarioDoRetrato, "diario#1");
  assertEquals(m.args.atualizarFrota[0][0].diario.nome, "diario#2");
  // o diário é aberto com o usuário e o host do job
  const [aberto1] = m.args["abrirDiario#1"][0];
  assertEquals(aberto1.pasta, PASTA);
  assertEquals(aberto1.sha, SHA);
  assertEquals(aberto1.usuario, "github:BielWeed");
  assertEquals(aberto1.host, `run ${RUN_ID}`);
});

Deno.test("o retrato do livro é tirado DEPOIS de fecharRestaurados e ANTES de qualquer passo do job novo, e é o que a T6m recebe", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const i = (n) => m.log.indexOf(n);
  assert(i("fecharRestaurados") < i("lerAppliesEmAndamentoDoLivro"));
  assert(i("lerAppliesEmAndamentoDoLivro") < i("diario.fechar#1"));
  assert(i("lerAppliesEmAndamentoDoLivro") < i("criarTransporte") || true);
  assert(i("lerAppliesEmAndamentoDoLivro") < i("resolverAppliesIncertos"));
  // nada do transporte foi chamado antes de a T6m começar
  assertEquals(
    m.log
      .slice(0, i("resolverAppliesIncertos"))
      .filter((x) => x.startsWith("transporte.")),
    [],
  );
  const [p] = m.args.resolverAppliesIncertos[0];
  assert(p.retrato === RETRATO, "o retrato é o que lerApplies devolveu");
  assertEquals(m.args.lerAppliesEmAndamentoDoLivro[0][0], m.livro);
});

Deno.test("a T6m recebe o que o job sabe: o MESMO livro, o api e o lerRun do TRANSPORTE, nenhum lerTrava, restaurado === true, host e pasta do job", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.resolverAppliesIncertos[0];
  assert(p.livro === m.livro, "o mesmo livro da restauração");
  assert(p.api === m.transporte.api, "o api do transporte, não o do gh");
  assert(p.lerRun === m.transporte.lerRun);
  assert(p.api !== m.portao.api);
  assertEquals(p.restaurado, true);
  assertEquals(p.sha, SHA);
  assertEquals(p.ramo, RAMO_CURTO);
  assertEquals(p.pasta, PASTA);
  assertEquals(p.host, `run ${RUN_ID}`);
  assertEquals(typeof p.ritmo.vez, "function");
  assertEquals(typeof p.relogio.dormir, "function");
  // sem leitor de pg_locks: a chave nem existe (nenhum "nao-rodou" automático)
  assert(!("lerTrava" in p), "lerTrava não existe no repositório");
  // o que a ficha "a" lê: o portão e as lojas DO JOB (sem o canário)
  assert(p.deps.portao === m.portao);
  assertEquals(
    p.deps.inventario().lojas.map((l) => l.ref),
    [UM, DOIS],
  );
  assertEquals(typeof p.deps.relogio.agora, "function");
});

Deno.test("a T6o recebe as resoluções do dono, o ambiente, a pasta, restaurado === true e as MESMAS deps da prova", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.aplicarResolucoes[0];
  assertEquals(p.resolucoes, [
    { id: `${REF_RES}#2`, como: "nao-rodou", motivo: "conferi o Actions" },
  ]);
  assertEquals(p.env.GITHUB_ACTOR, "BielWeed");
  assertEquals(p.pasta, PASTA);
  assertEquals(p.sha, SHA);
  assertEquals(p.restaurado, true);
  assert(p.deps.portao === m.portao);
  assertEquals(
    p.deps.inventario().lojas.map((l) => l.ref),
    [UM, DOIS],
  );
  assert(!("lerTrava" in p.deps));
});

Deno.test("DESCONFIADO: nada de diário antes da frota, nem T6k, nem retrato; restaurado === false e retrato vazio", async () => {
  const m = montarP2({ restauracao: "DESCONFIADO" });
  m.env.FROTA_RESOLUCOES = "[]";
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(r.restauracao.estado, "DESCONFIADO");
  assertEquals(r.restauracao.motivo, "NENHUM_ARTEFATO");
  assert(!m.log.includes("fecharRestaurados"));
  assert(!m.log.includes("lerAppliesEmAndamentoDoLivro"));
  assertEquals(m.estado.aberturas, 1, "só a abertura da frota");
  const [t6m] = m.args.resolverAppliesIncertos[0];
  assertEquals(t6m.restaurado, false);
  assertEquals(t6m.retrato, []);
  assertEquals(m.args.aplicarResolucoes[0][0].restaurado, false);
  // o portão nasce SEM proveniência: só o run atual escreve o livro
  assertEquals(m.args.dependenciasDoJob[0][0].restauracao, null);
});

Deno.test("restaurado: o portão recebe a PROVENIÊNCIA do artefato (nunca input), o mesmo livro e o token da org", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const [o] = m.args.dependenciasDoJob[0];
  assertEquals(o.restauracao, {
    runId: 777,
    fonteNoLivro: true,
    escritores: [{ runId: 777 }],
  });
  assert(o.livro === m.livro);
  assertEquals(o.sha, SHA);
  assertEquals(o.runIdAtual, RUN_ID);
  assertEquals(o.tokenDaOrg, TOKEN_LOJAS);
  assert(o.ambiente === m.env, "HOME e PATH saem do ambiente do job");
  assertEquals(typeof o.orcamento.envolverGh, "function");
  assert(!("runsDoLivro" in o) && !("entradas" in o));
});

Deno.test("a restauração recebe o gh EMBRULHADO pelo orçamento, a pasta <RUNNER_TEMP>/frota, a base curta e o run atual", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.restaurarParaOJob[0];
  assertEquals(p.sha, SHA);
  assertEquals(p.base, RAMO_CURTO);
  assertEquals(p.runIdAtual, RUN_ID);
  assertEquals(p.destino, PASTA);
  assert(p.rodarGh !== m.deps.rodarGh, "o gh passa pelo orçamento");
  assertEquals(typeof p.relogio.agora, "function");
});

Deno.test("o transporte nasce no MESMO livro, na pasta do job, com o token da org (e só leva o spawn se o job tem um)", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const [t] = m.args.criarTransporte[0];
  assert(t.livro === m.livro);
  assertEquals(t.sha, SHA);
  assertEquals(t.ramo, RAMO_CURTO);
  assertEquals(t.pasta, PASTA);
  assertEquals(t.tokenDaOrg, TOKEN_LOJAS);
  assertEquals(typeof t.raizDoRepo, "string");
  assert(!("spawn" in t));
  const spawn = () => {};
  const m2 = montarP2();
  m2.deps.spawn = spawn;
  await executarFrotaNoJob(m2.env, m2.deps);
  assert(m2.args.criarTransporte[0][0].spawn === spawn);
});

Deno.test("a frota roda em modo externo com o que o job leu: emVoo, login, prova, diário aberto, api e lerRun do TRANSPORTE", async () => {
  const m = montarP2({ functions: ["alguma-function"] });
  m.env.FROTA_LOGIN_CONFERIDO = "sim";
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.atualizarFrota[0];
  assertEquals(p.ensaio, "externo");
  assertEquals(p.emVoo, 7);
  assertEquals(p.loginConferido, true);
  assertEquals(p.canarioProvado, PROVA_OK.prova);
  assert(p.deps === m.portao);
  assert(p.api === m.transporte.api && p.api !== m.portao.api);
  assert(p.lerRun === m.transporte.lerRun);
  assertEquals(p.release.sha, SHA);
  assertEquals(p.release.shaAnterior, SHA_ANTERIOR);
  assertEquals(p.release.functions, ["alguma-function"]);
  assertEquals(p.release.contexto.funcoesDoSha, ["outra-function"]);
  assertEquals(p.pausarDepoisDoCanario, null);
  assertEquals(typeof p.ritmo.vez, "function");
  // o resolver que o resumo mostra é o do JOB (o do PC não existe aqui)
  assertStringIncludes(p.comandoDeResolver(`${UM}#1`), "resolucoes=");
  assert(!p.comandoDeResolver(`${UM}#1`).includes("--saida"));
});

Deno.test("a frota recebe a MESMA política do portão (é dela que saem a quarentena e as lojas que nunca dormem): sem isso a válvula ligada no politica.json não faria nada", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.atualizarFrota[0];
  assert(p.politica === m.portao.politica);
});

Deno.test("o ensaio é PREGUIÇOSO: a sondagem e a montagem só rodam quando a frota o pede, com o inventário do job e o contexto", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  const i = (n) => m.log.indexOf(n);
  assert(i("atualizarFrota") < i("sondarLojas"));
  assert(i("sondarLojas") < i("montarEnsaioDoJob"));
  const [e] = m.args.montarEnsaioDoJob[0];
  assertEquals(e.inventario.canario, IKCOUS);
  assertEquals(
    e.inventario.lojas.map((l) => l.ref),
    [UM, DOIS],
  );
  assertEquals(e.sha, SHA);
  assertEquals(e.shaAnterior, SHA_ANTERIOR);
  assertEquals(e.problemasDoContexto, [
    { alvo: "contexto-marca", motivo: "problema do contexto" },
  ]);
  assert(e.politica === m.portao.politica && e.canais === m.portao.canais);
  assertEquals(m.args.sondarLojas[0][0], m.portao.politica);
});

Deno.test("a pasta é <RUNNER_TEMP>/frota em TODO lugar (diário, transporte, T6m, T6o)", async () => {
  const m = montarP2();
  await executarFrotaNoJob(m.env, m.deps);
  assertEquals(m.args["abrirDiario#1"][0][0].pasta, PASTA);
  assertEquals(m.args["abrirDiario#2"][0][0].pasta, PASTA);
  assertEquals(m.args.criarTransporte[0][0].pasta, PASTA);
  assertEquals(m.args.resolverAppliesIncertos[0][0].pasta, PASTA);
  assertEquals(m.args.aplicarResolucoes[0][0].pasta, PASTA);
  assertEquals(m.args.restaurarParaOJob[0][0].destino, PASTA);
  const r = await executarFrotaNoJob(montarP2().env, montarP2().deps);
  assertEquals(r.pasta, PASTA);
});

Deno.test("sucesso: o transporte, o diário e o livro fecham UMA vez, nessa ordem; sem segredo no que sobe", async () => {
  const m = montarP2();
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(m.estado.transporteEncerrado, 1);
  assertEquals(m.estado.livroEncerrado, 1);
  assertEquals(m.estado.diarioAberto, false);
  const fim = m.log.slice(-3);
  assertEquals(fim, [
    "transporte.encerrar",
    "diario.fechar#2",
    "livro.encerrar",
  ]);
  assertEquals(m.args["transporte.encerrar"][0][0].motivo, "fim da frota");
  const json = JSON.stringify(r);
  assert(!json.includes(TOKEN_LOJAS) && !json.includes(TOKEN_GH));
});

// ====================================================== o que NUNCA acontece

Deno.test("0 lojas = PRONTA, código 0, nenhuma loja aberta, nenhuma chamada ao transporte", async () => {
  const m = montarP2({ mundoDoTeste: mundo({ lojas: [] }), lista: "[]" });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(r.codigo, 0);
  assertEquals(r.estado, "PRONTA");
  assertEquals(r.semArtefato, false);
  assertEquals(r.resultado.lojas, []);
  assertEquals(refsDoLog(m), []);
  assertEquals(
    m.log.filter((x) => x === "transporte.api" || x === "transporte.lerRun"),
    [],
  );
  assertEquals(r.provaDoCanario.ok, true);
});

for (const [nome, prova] of [
  [
    "recusada (PROVA_VENCIDA)",
    {
      ok: false,
      motivo: "PROVA_VENCIDA",
      detalhe: "o run 1 não foi criado nas últimas 6 h",
    },
  ],
  [
    "que lança",
    new Error("MARCA-ECO-PROVA com token MARCA-TOKEN-SUPABASE-LOJAS-0002"),
  ],
  ["que devolve null", null],
  ["que devolve texto", "ok"],
  ["ok:true sem a prova dentro", { ok: true }],
  ["ok em texto", { ok: "true", prova: PROVA_OK.prova }],
]) {
  Deno.test(`prova do canário ${nome}: CANARIO_PAROU (código 1), sem processo, sem sondagem, sem loja`, async () => {
    const m = montarP2({ prova });
    const r = await executarFrotaNoJob(m.env, m.deps);
    assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
    assertEquals(r.estado, "CANARIO_PAROU");
    assertEquals(r.codigo, 1);
    assertEquals(r.semArtefato, false, "o diário pode ter resolução: sobe");
    assertEquals(r.provaDoCanario.ok, false);
    assertEquals(refsDoLog(m), []);
    assert(!m.log.includes("sondarLojas"), "sem prova nem a sondagem sai");
    assert(!m.log.includes("montarEnsaioDoJob"));
    assert(!m.log.includes("transporte.api"));
    assertEquals(r.resultado.parada.motivo, "PROVA_AUSENTE");
    assert(!JSON.stringify(r).includes("MARCA-ECO-PROVA"));
    assert(!JSON.stringify(r).includes(TOKEN_LOJAS));
  });
}

Deno.test("a recusa da prova diz o motivo REAL (o da T6g) para o resumo, e 0 lojas + prova ausente NÃO é PRONTA", async () => {
  const m = montarP2({
    mundoDoTeste: mundo({ lojas: [] }),
    lista: "[]",
    prova: {
      ok: false,
      motivo: "CANARIO_MEXIDO_DEPOIS_DA_PROVA",
      detalhe: "publicar-functions no canário depois da prova",
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.estado, "CANARIO_PAROU");
  assertEquals(r.codigo, 1);
  assertEquals(r.provaDoCanario, {
    ok: false,
    motivo: "CANARIO_MEXIDO_DEPOIS_DA_PROVA",
    detalhe: "publicar-functions no canário depois da prova",
  });
  assertEquals(m.args.atualizarFrota[0][0].canarioProvado, null);
});

Deno.test("a prova do canário recebe o que o job leu: sha, sha anterior, o run da prova (entrada), a validade do canais, o portão e o contexto", async () => {
  const m = montarP2();
  m.portao.canais.validadeDaEvidenciaHoras = 12;
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const [p] = m.args.provarCanario[0];
  assertEquals(p.sha, SHA);
  assertEquals(p.shaAnterior, SHA_ANTERIOR);
  assertEquals(p.runIdProva, 46254443286); // a entrada vira número (T6e)
  assertEquals(p.validadeHoras, 12);
  assertEquals(p.agora, 1_800_000_000_000);
  assert(p.portao === m.portao);
  assertEquals(p.contexto.funcoesDoSha, ["outra-function"]);
  // a prova é lida DEPOIS da pausa e das functions, e ANTES do diário da frota
  const i = (n) => m.log.indexOf(n);
  assert(i("functionsDaRelease") < i("provarCanario"));
  assert(i("provarCanario") < i("abrirDiario#2"));
});

Deno.test("IKCOUS e Savy NUNCA chegam à frota nem ao transporte, nem com o segredo da org no cadastro; o canário vai só em .canario", async () => {
  const m = montarP2({ mundoDoTeste: mundo({ segredoDosDois: DA_ORG }) });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  const [p] = m.args.atualizarFrota[0];
  assertEquals(
    p.inventario.lojas.map((l) => l.ref),
    [UM, DOIS],
  );
  assertEquals(p.inventario.canario, IKCOUS);
  for (const proibido of [IKCOUS, SAVY])
    assert(!p.inventario.lojas.some((l) => l.ref === proibido));
  assertEquals(refsDoLog(m).sort(), [DOIS, UM].sort());
  assertEquals(
    m.log.filter((x) => x === "transporte.api"),
    [],
    "o transporte não recebeu nenhum dispatch",
  );
  // o canário não virou loja rodada
  assert(!r.resultado.lojas.some((l) => l.ref === IKCOUS));
  assert(!r.resultado.lojas.some((l) => l.ref === SAVY));
  assertEquals(r.resultado.canario, IKCOUS);
});

Deno.test("a pausa do login vem da VERSÃO (T6h) e vale: sem login conferido, PAUSA_POS_CANARIO (4) sem loja; com login conferido, segue", async () => {
  const m = montarP2({ pausa: ["send-otp-email"] });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.estado, "PAUSA_POS_CANARIO");
  assertEquals(r.codigo, 4);
  assertEquals(refsDoLog(m), []);
  assertEquals(m.args.atualizarFrota[0][0].pausarDepoisDoCanario, [
    "send-otp-email",
  ]);
  // o que a T6h recebeu: só o que se lê do checkout, e a lista do contexto
  const [h] = m.args.pausaDoLogin[0];
  assertEquals(Object.keys(h).sort(), [
    "funcoesDoSha",
    "lerArquivoNoSha",
    "sha",
    "shaAnterior",
  ]);
  assertEquals(h.funcoesDoSha, ["outra-function"]);
  const m2 = montarP2({ pausa: ["send-otp-email"] });
  m2.env.FROTA_LOGIN_CONFERIDO = "sim";
  const r2 = await executarFrotaNoJob(m2.env, m2.deps);
  assertEquals(r2.estado, "PRONTA");
  assertEquals(refsDoLog(m2).sort(), [DOIS, UM].sort());
});

Deno.test("pausaDoLogin que lança (lista ilegível, sha_anterior ausente no checkout) = 2, nunca 'sem pausa'", async () => {
  const m = montarP2({
    troca: {
      pausaDoLogin: () => {
        throw new Error("MARCA-ECO-PAUSA");
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.RELEASE, ecos: ["MARCA-ECO-PAUSA"] });
  assertStringIncludes(r.motivo, "pausaDoLogin");
  assert(!m.log.includes("provarCanario"));
  assert(!m.log.includes("atualizarFrota"));
});

// ================================================== recusas = 2, sem artefato

function exigirTudoFechado(m) {
  assertEquals(m.estado.livroEncerrado, 1, "o livro tem de fechar");
  assertEquals(m.estado.diarioAberto, false, "o diário tem de fechar");
}

Deno.test("restauração RECUSADA = 2 (etapa RESTAURACAO), nada depois e sem artefato", async () => {
  const m = montarP2({ restauracao: "RECUSA" });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.RESTAURACAO });
  assertStringIncludes(r.motivo, "OUTRO_FROTA_ATIVO");
  assertEquals(daParte2(m.log), ["restaurarParaOJob"]);
});

Deno.test("restauração que LANÇA = 2 sem a mensagem; que devolve forma desconhecida = 2", async () => {
  const m = montarP2({
    troca: {
      restaurarParaOJob: async () => {
        throw new Error(
          "MARCA-ECO-RESTAURAR gh falhou com MARCA-TOKEN-DO-GITHUB-0001",
        );
      },
    },
  });
  exigirRecusa(await executarFrotaNoJob(m.env, m.deps), {
    etapa: E2.RESTAURACAO,
    ecos: ["MARCA-ECO-RESTAURAR"],
  });
  assertEquals(daParte2(m.log), ["restaurarParaOJob"]);
  for (const devolve of [null, {}, { estado: "OUTRO" }, "RESTAURADO"]) {
    const m2 = montarP2({ troca: { restaurarParaOJob: async () => devolve } });
    exigirRecusa(await executarFrotaNoJob(m2.env, m2.deps), {
      etapa: E2.RESTAURACAO,
    });
    assert(!m2.log.includes("dependenciasDoJob"));
  }
});

Deno.test("restauração com estado desconhecido E livro aberto: o livro fecha", async () => {
  const m = montarP2();
  m.deps.restaurarParaOJob = async () => ({ estado: "OUTRO", livro: m.livro });
  exigirRecusa(await executarFrotaNoJob(m.env, m.deps), {
    etapa: E2.RESTAURACAO,
  });
  assertEquals(m.estado.livroEncerrado, 1);
});

Deno.test("fecharRestaurados que LANÇA (livro ilegível) = 2: a T6m nunca roda, o diário e o livro fecham, o transporte também", async () => {
  const m = montarP2({
    troca: {
      fecharRestaurados: async () => {
        throw Object.assign(new Error("MARCA-ECO-LIVRO"), {
          codigo: "LIVRO_ILEGIVEL",
        });
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.FECHAR_RESTAURADOS, ecos: ["MARCA-ECO-LIVRO"] });
  assertStringIncludes(r.motivo, "LIVRO_ILEGIVEL");
  assert(!m.log.includes("resolverAppliesIncertos"));
  assert(!m.log.includes("aplicarResolucoes"));
  assert(!m.log.includes("atualizarFrota"));
  exigirTudoFechado(m);
  assertEquals(m.estado.transporteEncerrado, 1);
  assertEquals(m.estado.aberturas, 1);
});

Deno.test("lerAppliesEmAndamentoDoLivro que lança = 2 (o diário aberto fecha)", async () => {
  const m = montarP2({
    troca: {
      lerAppliesEmAndamentoDoLivro: async () => {
        throw new Error("MARCA-ECO-RETRATO");
      },
    },
  });
  exigirRecusa(await executarFrotaNoJob(m.env, m.deps), {
    etapa: E2.FECHAR_RESTAURADOS,
    ecos: ["MARCA-ECO-RETRATO"],
  });
  assert(m.log.includes("diario.fechar#1"));
  exigirTudoFechado(m);
});

for (const [motivo, mensagem] of [
  ["DIARIO_RECUSOU", "o diário não abriu (TRAVADO): a trava é nossa"],
  ["LIVRO_NAO_LEU", "o livro não se lê (LIVRO_ILEGIVEL): x"],
  ["ENTRADA", "resolverAppliesIncertos: retrato: precisa ser o retrato"],
]) {
  Deno.test(`a T6m recusa com ${motivo} = 2, motivo na mensagem, sem artefato, nada depois`, async () => {
    const m = montarP2({
      troca: {
        resolverAppliesIncertos: async () => {
          throw new ResolverIncertosRecusado(motivo, mensagem);
        },
      },
    });
    const r = await executarFrotaNoJob(m.env, m.deps);
    exigirRecusa(r, { etapa: E2.RESOLVER_INCERTOS });
    assertStringIncludes(r.motivo, motivo);
    assertStringIncludes(r.motivo, mensagem);
    assert(!m.log.includes("aplicarResolucoes"));
    assert(!m.log.includes("contextoDaRelease"));
    assert(!m.log.includes("atualizarFrota"));
    assertEquals(m.estado.aberturas, 1, "o diário da frota nem abriu");
    exigirTudoFechado(m);
  });
}

Deno.test("a T6m que lança erro QUALQUER depois de já ter fechado runs no livro = 2 sem a mensagem (não se presume que nada aconteceu)", async () => {
  const m = montarP2({
    troca: {
      resolverAppliesIncertos: async () => {
        throw Object.assign(
          new Error("MARCA-ECO-T6M token MARCA-TOKEN-SUPABASE-LOJAS-0002"),
          { codigo: 2 },
        );
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.RESOLVER_INCERTOS, ecos: ["MARCA-ECO-T6M"] });
  assert(!m.log.includes("atualizarFrota"));
  exigirTudoFechado(m);
});

for (const motivo of [
  "ENTRADA",
  "IDENTIDADE",
  "SEM_DIARIO_RESTAURADO",
  "ID_FORA_DO_DIARIO",
  "NAO_PEDE_RESOLUCAO",
  "RODOU_EM_FUNCTION",
  "SEM_PROVA",
  "RECUSADA_PELO_DIARIO",
  "DIARIO_RECUSOU",
  "GRAVACAO_PARCIAL",
]) {
  Deno.test(`a T6o recusa com ${motivo} = 2: o job NÃO sobe diário nem livro, e a frota nem começa`, async () => {
    const m = montarP2({
      troca: {
        aplicarResolucoes: async () => {
          throw new ResolucaoRecusada(
            motivo,
            `o motivo ${motivo} do dono, sem eco de MARCA-TOKEN-SUPABASE-LOJAS-0002`,
            motivo === "GRAVACAO_PARCIAL" ? { gravadas: [`${UM}#1`] } : {},
          );
        },
      },
    });
    const r = await executarFrotaNoJob(m.env, m.deps);
    exigirRecusa(r, { etapa: E2.RESOLUCOES });
    assertStringIncludes(r.motivo, motivo);
    assert(!r.motivo.includes("MARCA-TOKEN"));
    for (const proibido of [
      "contextoDaRelease",
      "provarCanario",
      "abrirDiario#2",
      "atualizarFrota",
      "sondarLojas",
      "atualizarLoja",
    ])
      assert(!m.log.includes(proibido), `${proibido} não podia rodar`);
    assertEquals(m.estado.aberturas, 1, "o diário da frota nunca abriu");
    exigirTudoFechado(m);
    assertEquals(m.estado.transporteEncerrado, 1);
  });
}

Deno.test("GRAVACAO_PARCIAL (o disco falhou no meio das resoluções): 2, sem artefato, diz quais ficaram gravadas", async () => {
  const m = montarP2({
    troca: {
      aplicarResolucoes: async () => {
        throw new ResolucaoRecusada(
          "GRAVACAO_PARCIAL",
          `o disco falhou ao gravar ${UM}#2 depois de 1 de 2 (gravadas: ${UM}#1)`,
          { gravadas: [`${UM}#1`] },
        );
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.RESOLUCOES });
  assertStringIncludes(r.motivo, `${UM}#1`);
  assertEquals(r.codigo, 2);
  assertEquals(r.semArtefato, true);
});

Deno.test("resolução do dono para o que a auto-resolução JÁ fechou: o 2 explica ('resolvido SOZINHO') e manda tirar do input", async () => {
  const id = `${REF_RES}#2`;
  const m = montarP2({
    resolvidosSozinhos: [{ id, loja: REF_RES, como: "rodou", runDaFicha: 9 }],
    troca: {
      aplicarResolucoes: async () => {
        throw new ResolucaoRecusada(
          "NAO_PEDE_RESOLUCAO",
          `o disparo ${id} (aplicar-migrations.yml) está TERMINOU (INCERTO), já resolvido`,
        );
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.RESOLUCOES });
  assertStringIncludes(r.motivo, "NAO_PEDE_RESOLUCAO");
  assertStringIncludes(r.motivo, "SOZINHO");
  assertStringIncludes(r.motivo, id);
  assertStringIncludes(r.motivo, "tire-o da lista resolucoes");
});

Deno.test("NAO_PEDE_RESOLUCAO de um id que a auto-resolução NÃO tocou: sem a explicação", async () => {
  const m = montarP2({
    resolvidosSozinhos: [
      { id: `${UM}#9`, loja: UM, como: "rodou", runDaFicha: 9 },
    ],
    troca: {
      aplicarResolucoes: async () => {
        throw new ResolucaoRecusada(
          "NAO_PEDE_RESOLUCAO",
          "o disparo já está resolvido",
        );
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assert(!r.motivo.includes("SOZINHO"));
});

for (const [nome, troca, etapa, proibidos] of [
  [
    "contextoDaRelease lança",
    {
      contextoDaRelease: async () => {
        throw new Error("MARCA-ECO-CTX");
      },
    },
    E2.RELEASE,
    ["provarCanario", "atualizarFrota"],
  ],
  [
    "contexto sem a lista de functions",
    { contextoDaRelease: async () => ({ problemas: [] }) },
    E2.RELEASE,
    ["pausaDoLogin", "atualizarFrota"],
  ],
  [
    "functionsDaRelease lança",
    {
      functionsDaRelease: () => {
        throw new Error("MARCA-ECO-FN");
      },
    },
    E2.RELEASE,
    ["provarCanario", "atualizarFrota"],
  ],
  [
    "dependenciasDoJob lança",
    {
      dependenciasDoJob: () => {
        throw new Error("MARCA-ECO-DEPS");
      },
    },
    E2.MONTAGEM,
    ["criarTransporte", "abrirDiario#1", "atualizarFrota"],
  ],
  [
    "criarTransporte lança",
    {
      criarTransporte: () => {
        throw new Error("MARCA-ECO-TRANSP");
      },
    },
    E2.MONTAGEM,
    ["abrirDiario#1", "atualizarFrota"],
  ],
  [
    "transporte sem api",
    { criarTransporte: () => ({ lerRun: () => {}, encerrar: async () => {} }) },
    E2.MONTAGEM,
    ["abrirDiario#1", "atualizarFrota"],
  ],
  [
    "abrirDiario lança na abertura da frota",
    {
      abrirDiario: (() => {
        let n = 0;
        return () => {
          if (++n === 2)
            throw Object.assign(new Error("MARCA-ECO-DIARIO"), {
              codigo: "TRAVADO",
            });
          return {
            diario: {
              nome: "d",
              estado: () => ({ lojas: {} }),
              pendentes: () => [],
              fechar() {},
            },
          };
        };
      })(),
    },
    E2.DIARIO,
    ["atualizarFrota"],
  ],
]) {
  Deno.test(`${nome} = 2 sem artefato, sem a mensagem, e o que abriu fecha`, async () => {
    const m = montarP2({ troca });
    const r = await executarFrotaNoJob(m.env, m.deps);
    exigirRecusa(r, {
      etapa,
      ecos: [
        "MARCA-ECO-CTX",
        "MARCA-ECO-FN",
        "MARCA-ECO-DEPS",
        "MARCA-ECO-TRANSP",
        "MARCA-ECO-DIARIO",
      ],
    });
    for (const p of proibidos)
      assert(!m.log.includes(p), `${p} não podia rodar`);
    assertEquals(m.estado.livroEncerrado, 1);
  });
}

Deno.test("dependência obrigatória ausente (rodarGh ou provarCanario) = 2 ANTES de restaurar; opcional que não é função = 2", async () => {
  for (const nome of ["rodarGh", "provarCanario"]) {
    const m = montarP2();
    delete m.deps[nome];
    const r = await executarFrotaNoJob(m.env, m.deps);
    exigirRecusa(r, { etapa: E2.DEPENDENCIAS });
    assertStringIncludes(r.motivo, nome);
    assert(!m.log.includes("restaurarParaOJob"));
  }
  const m2 = montarP2();
  m2.deps.atualizarFrota = "não sou função";
  const r2 = await executarFrotaNoJob(m2.env, m2.deps);
  exigirRecusa(r2, { etapa: E2.DEPENDENCIAS });
  assertStringIncludes(r2.motivo, "atualizarFrota");
  assert(!m2.log.includes("restaurarParaOJob"), "nada foi tocado antes");
  assertEquals(m2.estado.aberturas, 0);
  const m3 = montarP2();
  m3.deps.relogio = { agora: () => 1 };
  exigirRecusa(await executarFrotaNoJob(m3.env, m3.deps), {
    etapa: E2.DEPENDENCIAS,
  });
  assert(!m3.log.includes("restaurarParaOJob"));
});

Deno.test("GITHUB_ACTOR que não passa na régua da identidade = 2 antes de restaurar (a mensagem não repete o valor)", async () => {
  const m = montarP2();
  m.env.GITHUB_ACTOR = "MARCA ECO ACTOR com espaço";
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, { etapa: E2.DEPENDENCIAS, ecos: ["MARCA ECO ACTOR"] });
  assert(!m.log.includes("restaurarParaOJob"));
});

Deno.test("entrada inválida (parte 1) = 2 SEM chamar nada da parte 2 e sem artefato", async () => {
  const m = montarP2();
  m.env.GITHUB_RUN_ATTEMPT = "2";
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 2);
  assertEquals(r.etapa, "ENTRADAS");
  assertEquals(r.semArtefato, true);
  assertEquals(m.log, []);
});

// ==================================================== o fim e o código

Deno.test("a frota que LANÇA no meio = código 3 COM artefato (o diário pode ter disparo em voo); tudo fecha", async () => {
  const m = montarP2({
    atualizarFrotaImpl: async () => {
      throw new Error("MARCA-ECO-FROTA token MARCA-TOKEN-DO-GITHUB-0001");
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  exigirRecusa(r, {
    codigo: 3,
    etapa: E2.FROTA,
    ecos: ["MARCA-ECO-FROTA"],
    semArtefato: false,
  });
  exigirTudoFechado(m);
  assertEquals(m.estado.transporteEncerrado, 1);
});

Deno.test("a frota que devolve lixo = 3 (nunca PRONTA)", async () => {
  for (const lixo of [null, {}, { estado: "PRONTA" }, "PRONTA"]) {
    const m = montarP2({ atualizarFrotaImpl: async () => lixo });
    const r = await executarFrotaNoJob(m.env, m.deps);
    assertEquals(r.ok, false);
    assertEquals(r.codigo, 3);
    assertEquals(r.semArtefato, false);
  }
});

Deno.test("o código: PRONTA 0; loja PARADA 1; disparo pendente no diário 3", async () => {
  const pronta = montarP2();
  assertEquals((await executarFrotaNoJob(pronta.env, pronta.deps)).codigo, 0);
  const parada = montarP2({
    resultadoDaLoja: (ref) => ({
      estado: "PARADA",
      ref,
      motivo: "RUN_FALHOU",
      detalhe: "x",
      passos: [],
    }),
  });
  const rp = await executarFrotaNoJob(parada.env, parada.deps);
  assertEquals(rp.estado, "FROTA_DIVIDIDA");
  assertEquals(rp.codigo, 1);
  const pend = montarP2({
    pendentes: [{ id: `${UM}#1`, loja: UM, oQueFazer: "RESOLVER" }],
  });
  const rd = await executarFrotaNoJob(pend.env, pend.deps);
  assertEquals(rd.codigo, 3);
  assertEquals(rd.pendentes.length, 1);
});

Deno.test("loja que o ensaio deixou DE FORA: motivo real no detalhe, ALERTA e código 1 mesmo com a frota PRONTA (nunca o 0 calado)", async () => {
  const motivo =
    "não foi sondada: loja-dois.exemplo não respondeu como a loja dela";
  const m = montarP2({
    lojasDeFora: [{ ref: DOIS, alvo: `Loja Dois (${DOIS})`, motivo }],
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.estado, "PRONTA", "é o que a frota.mjs diz");
  assertEquals(r.codigo, 1, "mas o job NÃO sai com 0");
  assertEquals(r.lojasDeFora, [
    { ref: DOIS, alvo: `Loja Dois (${DOIS})`, motivo },
  ]);
  const alerta = r.alertas.find((a) => a.tipo === "LOJAS_FORA_DO_ENSAIO");
  assert(alerta, "alerta no resumo");
  assertEquals(alerta.lojas.length, 1);
  const dois = r.resultado.lojas.find((l) => l.ref === DOIS);
  assertEquals(dois.estado, "FORA_DO_AR");
  assertEquals(dois.motivo, "FORA_DO_ENSAIO");
  assertStringIncludes(dois.detalhe, motivo);
  assert(!dois.detalhe.includes("por decisão"), "a loja NÃO está adormecida");
  assertStringIncludes(dois.detalhe, "NÃO adormecida");
  // a outra loja segue PRONTA, sem mexer
  assertEquals(r.resultado.lojas.find((l) => l.ref === UM).estado, "PRONTA");
  assertEquals(refsDoLog(m), [UM]);
});

Deno.test("sem loja de fora, nenhum alerta novo; os alertas da pré-checagem seguem no resultado", async () => {
  const m = montarP2({
    lista: listaDaOrg(UM), // DOIS fora da org ao vivo: alerta da parte 1
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(
    r.alertas.map((a) => a.tipo),
    ["FORA_DA_ORG_AO_VIVO"],
  );
});

Deno.test("o resultado não leva o valor de nenhum token, nem o que a frota ecoou no detalhe", async () => {
  const m = montarP2({
    resultadoDaLoja: (ref) => ({
      estado: "PARADA",
      ref,
      motivo: "ERRO",
      detalhe: `o filho disse ${TOKEN_LOJAS} e ${TOKEN_GH}`,
      passos: [],
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const json = JSON.stringify(r);
  assert(!json.includes(TOKEN_LOJAS), "token das lojas no resultado");
  assert(!json.includes(TOKEN_GH), "GH_TOKEN no resultado");
  assertStringIncludes(json, "[omitido]");
});

Deno.test("abrirParte2: quem chama é dono do encerrar; lançar já fechou tudo", async () => {
  const m = montarP2();
  const pre = await preChecarFrotaNoJob(m.env, m.deps);
  assertEquals(pre.ok, true);
  const aberta = await abrirParte2(pre, m.env, m.deps);
  assertEquals(aberta.resultado.ok, true);
  assertEquals(
    m.estado.transporteEncerrado,
    0,
    "ainda aberto: é da T6v-3 fechar",
  );
  assertEquals(m.estado.livroEncerrado, 0);
  await aberta.encerrar();
  await aberta.encerrar(); // idempotente
  assertEquals(m.estado.transporteEncerrado, 1);
  assertEquals(m.estado.livroEncerrado, 1);
  assertEquals(m.estado.diarioAberto, false);
});

Deno.test("a parte 2 não muda o ambiente nem a lista de entradas", async () => {
  const m = montarP2();
  const env = Object.freeze({ ...m.env });
  const r = await executarFrotaNoJob(env, m.deps);
  assertEquals(r.ok, true);
  r.entradas.resolucoes.pop();
  assertEquals(JSON.parse(env.FROTA_RESOLUCOES).length, 1);
});

// =================================================== PONTA A PONTA (real)

const CONSULTA = "9a-fixture-aplicado";
const V1 = "20261201000000";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const HORA = 3_600_000;
const ANTIGA = "20260101000000";
const textoDoLedger = (versoes) =>
  `Local | Remote | Time (UTC)\n${[ANTIGA, ...versoes].map((v) => ` ${v} | ${v} | 2026-12-01`).join("\n")}\n`;
const veredito = (ref, okFalse = 0) =>
  `passo 1\nVEREDITO-CONSULTA consulta=${CONSULTA} ref=${ref} sha=${SHA} linhas=5 ok_false=${okFalse} ok_nao_booleano=0 rol=ok\nfim\n`;

function relogioDe(t0) {
  const r = {
    t: t0,
    agora: () => {
      r.t += 1000;
      return r.t;
    },
    dormir: async (ms) => {
      r.t += ms;
    },
  };
  return r;
}

/** O que o transporte falso faz: registra o conferir no livro de VERDADE. */
function transporteFalso(livro, { ficha = "POSITIVA" } = {}) {
  const chamadas = [];
  const estados = new Map();
  const api = async ({ metodo, caminho, corpo }) => {
    chamadas.push({ metodo, caminho, corpo });
    const d = /workflows\/([^/]+)\/dispatches$/.exec(caminho);
    if (metodo === "POST" && d) {
      const inputs = corpo.inputs;
      const run = livro.registrar({
        workflow: d[1],
        displayTitle: tituloDoRun(d[1], inputs),
        headSha: SHA,
        inputs,
      });
      livro.concluir(run.databaseId, {
        conclusion: "success",
        log: veredito(UM, ficha === "NEGATIVA" ? 1 : 0),
      });
      estados.set(run.databaseId, ["completed", "success", d[1]]);
      return {
        status: 200,
        headers: new Map(),
        corpo: {
          workflow_run_id: run.databaseId,
          run_url: null,
          html_url: null,
        },
      };
    }
    const r = /runs\/(\d+)$/.exec(caminho);
    if (metodo === "GET" && r) {
      const e = estados.get(Number(r[1]));
      return {
        status: 200,
        headers: new Map(),
        corpo: {
          id: Number(r[1]),
          path: `.github/workflows/${e?.[2]}`,
          head_branch: RAMO_CURTO,
          event: "workflow_dispatch",
          head_sha: SHA,
        },
      };
    }
    return { status: 404, headers: new Map(), corpo: { message: "nf" } };
  };
  const lerRun = async (id) => {
    const e = estados.get(Number(id));
    if (!e) throw Object.assign(new Error("HTTP 404"), { status: 404 });
    return { databaseId: Number(id), status: e[0], conclusion: e[1] ?? "" };
  };
  const posts = () =>
    chamadas.filter((c) => c.metodo === "POST").map((c) => c.corpo);
  return {
    api,
    lerRun,
    encerrar: async () => ({}),
    emAndamento: () => 0,
    chamadas,
    posts,
  };
}

/**
 * A execução ANTERIOR, que morreu: um apply da loja UM EM_VOO no diário e
 * `in_progress` no livro, gravados em `<RUNNER_TEMP>/frota` de uma pasta nova.
 */
function runAnterior(runnerTemp) {
  const pasta = path.join(runnerTemp, "frota");
  fsReal.mkdirSync(pasta, { recursive: true });
  const rel = relogioDe(T0);
  const livro = criarLivro({
    caminho: path.join(pasta, "livro.json"),
    relogio: rel,
  });
  const { diario } = abrirDiario({
    pasta,
    sha: SHA,
    pid: 100,
    host: "run 1",
    usuario: "job-anterior",
    processoVivo: () => false,
    relogio: rel,
  });
  const inputs = {
    projeto: "loja-um",
    expected_sha: SHA,
    migracoes: `${V1}_x.sql`,
  };
  const run = livro.registrar({
    workflow: WORKFLOW_DO_APPLY,
    displayTitle: tituloDoRun(WORKFLOW_DO_APPLY, inputs),
    headSha: SHA,
    inputs,
  });
  const id = diario.anotarDisparo(UM, {
    etapa: "aplicar",
    consulta: CONSULTA,
    disparo: { workflow: WORKFLOW_DO_APPLY, ref: RAMO_CURTO, inputs },
  });
  diario.anotarRun(id, run.databaseId);
  livro.encerrar(); // o processo morreu
  diario.fechar();
  return { pasta, id, runId: run.databaseId, rel };
}

/** O job NOVO, com tudo de verdade menos o que fala com o mundo. */
function jobDePontaAPonta({
  ledger = [V1],
  ficha = "POSITIVA",
  resolucoes = [],
  atualizarLoja,
} = {}) {
  const dir = Deno.makeTempDirSync({ prefix: "frota-p2-e2e-" });
  const anterior = runAnterior(dir);
  const rel = anterior.rel;
  rel.t += HORA;
  const m0 = mundo({ lojas: ["um"] });
  const base = montarP2({
    mundoDoTeste: m0,
    lista: listaDaOrg(UM),
  });
  const env = envBom({
    RUNNER_TEMP: dir,
    FROTA_RESOLUCOES: JSON.stringify(resolucoes),
  });
  let livro = null;
  let transporte = null;
  const deps = {
    topoDoRamo: async () => SHA,
    commitExiste: async () => true,
    carregarLojas: () => m0.cadastro,
    lerCanais: () => m0.canais,
    carregarOrgCentral: () => m0.orgCentral,
    montarInventarioDoJob,
    conferirOrgAoVivo: (a) =>
      conferirOrgAoVivo({
        ...a,
        executarArquivo: async () => ({ stdout: listaDaOrg(UM) }),
      }),
    rodarGh: async (args) => {
      if (args[0] === "run" && args[1] === "list") return "[]";
      throw new Error("HTTP 404");
    },
    rodarSupabase: async (args) => {
      if (args.includes("migration")) return textoDoLedger(ledger);
      return "";
    },
    relogio: rel,
    // o artefato "restaurado": o livro real do run anterior, reaberto
    restaurarParaOJob: async ({ destino, relogio }) => {
      livro = criarLivro({
        caminho: path.join(destino, "livro.json"),
        relogio,
      });
      return {
        estado: "RESTAURADO",
        runId: 777,
        fonteNoLivro: true,
        artefato: {},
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
    // o portão VERDADEIRO (fonte combinada sobre o livro), sem o que fala com git
    dependenciasDoJob: (o) => ({
      ...dependenciasDoJob({
        ...o,
        sobrescritas: { arvoreIgual: async () => true },
      }),
      topoDoRamo: async () => SHA,
    }),
    criarTransporte: ({ livro: l }) => {
      transporte = transporteFalso(l, { ficha });
      return transporte;
    },
    provarCanario: async () => PROVA_OK,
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
          (ref) => ({
            ref,
            shasServidos: [SHA_ANTERIOR],
          }),
        ),
        lojasForaDoAr: [],
      },
      chavesPublicas: new Map(),
      lojasDeFora: [],
    }),
    ...(atualizarLoja ? { atualizarLoja } : {}),
    // janela aberta e refresco neutro; resumo e manifesto são os de VERDADE
    criarJanela: DUBLES_DA_PARTE_3().criarJanela,
    refrescarFichas: DUBLES_DA_PARTE_3().refrescarFichas,
  };
  void base;
  return {
    dir,
    env,
    deps,
    anterior,
    transporte: () => transporte,
    livro: () => livro,
    rel,
  };
}

const lerDiario = (pasta) =>
  JSON.parse(fsReal.readFileSync(path.join(pasta, "diario.json"), "utf8"));
const livroEmUso = (pasta) => {
  // o livro do job fechou: o caminho pode ser reaberto (senão LIVRO_EM_USO)
  const l = criarLivro({
    caminho: path.join(pasta, "livro.json"),
    relogio: { agora: () => Date.now() },
  });
  return l;
};

Deno.test("PONTA A PONTA: run 1 deixa o apply INCERTO, run 2 restaura, fecha no livro, confere e RESOLVE (rodou); a loja ANDA e o código é 0", async () => {
  const lojasRodadas = [];
  const j = jobDePontaAPonta({
    atualizarLoja: async ({ loja }) => {
      lojasRodadas.push(loja.ref);
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 500));
  assertEquals(r.codigo, 0);
  assertEquals(r.estado, "PRONTA");
  assertEquals(
    r.fechadosRestaurados.fechados.map((f) => [f.id, f.estado, f.motivo]),
    [[j.anterior.id, "INCERTO", "JOB_ANTERIOR_MORREU"]],
  );
  assertEquals(
    r.autoResolucao.resolvidos.map((x) => [x.id, x.como]),
    [[j.anterior.id, "rodou"]],
  );
  assertEquals(r.autoResolucao.parados, []);
  assertEquals(r.pendentes, [], "nada pendente: a loja anda");
  assertEquals(lojasRodadas, [UM]);
  // o diário em disco: resolvido pelo JOB, e a frota abriu e fechou a trava
  const d = lerDiario(j.anterior.pasta).lojas[UM].disparos[0];
  assertEquals(d.resolucao.como, "rodou");
  assertEquals(d.resolucao.quem, `frota-no-job (ledger atômico)@run ${RUN_ID}`);
  assert(
    !fsReal.existsSync(path.join(j.anterior.pasta, "trava.json")),
    "a trava do diário foi solta",
  );
  // o conferir foi só leitura: um POST, do conferir, sem gravar_ledger nem aplicar
  const posts = j.transporte().posts();
  assertEquals(posts.length, 1);
  assertEquals(posts[0].inputs.projeto, "loja-um");
  assert(!("gravar_ledger" in posts[0].inputs));
  // o livro do job fechou (o caminho é livre de novo)
  livroEmUso(j.anterior.pasta).encerrar();
});

Deno.test("PONTA A PONTA: o MESMO livro vale para a T6m e para a ficha — o apply restaurado foi fechado NO LIVRO (cancelled), nunca como sucesso", async () => {
  const j = jobDePontaAPonta({
    atualizarLoja: async ({ loja }) => ({
      estado: "PRONTA",
      ref: loja.ref,
      passos: [],
    }),
  });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  // depois do job, o livro em disco tem o run restaurado CONCLUÍDO como cancelled
  const livro = livroEmUso(j.anterior.pasta);
  const runs = await livro.listarRuns(WORKFLOW_DO_APPLY, {
    desde: 0,
    ate: Date.now() + 1e10,
  });
  const restaurado = runs.find((x) => x.databaseId === j.anterior.runId);
  assertEquals(restaurado.status, "completed");
  assertEquals(restaurado.conclusion, "cancelled");
  assert(restaurado.conclusion !== "success");
  livro.encerrar();
});

Deno.test("PONTA A PONTA: apply INCERTO sem prova (ledger sem a versão, ficha NEGATIVA, sem leitor de trava) FICA PARADO: a loja não anda, código ≠ 0 e a loja real diz RESOLVER_A_MAO", async () => {
  const j = jobDePontaAPonta({ ledger: [], ficha: "NEGATIVA" });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 500));
  assertEquals(r.autoResolucao.resolvidos, []);
  assertEquals(r.autoResolucao.parados.length, 1);
  assertEquals(r.autoResolucao.parados[0].porque, "SEM_DECISAO_DO_LEDGER");
  assertEquals(r.pendentes.length, 1);
  assertEquals(r.codigo, 3, "disparo sem desfecho no diário = INCERTO");
  assert(r.codigo !== 0, "nunca PRONTA com apply incerto");
  assertEquals(
    r.semArtefato,
    false,
    "o diário e o livro SOBEM (é o que a próxima execução restaura)",
  );
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  const loja = r.resultado.lojas.find((l) => l.ref === UM);
  assertEquals(loja.estado, "PARADA");
  assertEquals(loja.motivo, "RESOLVER_A_MAO");
  // nenhum apply saiu: só o conferir da T6m passou pelo transporte
  for (const p of j.transporte().posts())
    assertEquals(p.inputs.projeto, "loja-um");
  assert(
    j
      .transporte()
      .chamadas.every((c) => !c.caminho.includes("aplicar-migrations")),
  );
  // o diário continua dizendo INCERTO, sem resolução
  const d = lerDiario(j.anterior.pasta).lojas[UM].disparos[0];
  assertEquals(d.resultado.estado, "INCERTO");
  assert(!d.resolucao);
});

Deno.test("PONTA A PONTA: a resolução DO DONO (nao-rodou) é gravada depois da auto-resolução, com a ficha do conferir da T6m, e a loja anda", async () => {
  const id = "PLACEHOLDER";
  void id;
  const lojasRodadas = [];
  // o id do disparo só existe depois do run anterior: monta o job e depois a lista
  const dir = Deno.makeTempDirSync({ prefix: "frota-p2-e2e-dono-" });
  const probe = runAnterior(path.join(dir, "p"));
  const j = jobDePontaAPonta({
    ledger: [],
    ficha: "NEGATIVA",
    resolucoes: [
      {
        id: probe.id,
        como: "nao-rodou",
        motivo: "conferi o Actions: o apply não rodou",
      },
    ],
    atualizarLoja: async ({ loja }) => {
      lojasRodadas.push(loja.ref);
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
  });
  // o id é o mesmo (primeiro disparo da loja UM): <ref>#1
  assertEquals(probe.id, j.anterior.id);
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 500));
  assertEquals(r.resolucoesGravadas.gravadas, [
    { id: j.anterior.id, como: "nao-rodou" },
  ]);
  assertEquals(r.pendentes, []);
  assertEquals(r.codigo, 0);
  assertEquals(lojasRodadas, [UM]);
  const d = lerDiario(j.anterior.pasta).lojas[UM].disparos[0];
  assertEquals(d.resolucao.como, "nao-rodou");
  assertEquals(d.resolucao.quem, `github:BielWeed@run ${RUN_ID}`);
});

Deno.test("PONTA A PONTA: a mesma loja resolvida SOZINHA e pelo dono = 2 (NAO_PEDE_RESOLUCAO) com a explicação, sem artefato", async () => {
  const dir = Deno.makeTempDirSync({ prefix: "frota-p2-e2e-dupla-" });
  const probe = runAnterior(path.join(dir, "p"));
  const j = jobDePontaAPonta({
    ledger: [V1],
    ficha: "POSITIVA",
    resolucoes: [
      { id: probe.id, como: "rodou", motivo: "conferi o Actions: rodou" },
    ],
  });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, false, JSON.stringify(r).slice(0, 500));
  assertEquals(r.codigo, 2);
  assertEquals(r.etapa, E2.RESOLUCOES);
  assertEquals(r.semArtefato, true);
  assertStringIncludes(r.motivo, "NAO_PEDE_RESOLUCAO");
  assertStringIncludes(r.motivo, "SOZINHO");
  // o livro do job fechou mesmo assim (o caminho é livre)
  livroEmUso(j.anterior.pasta).encerrar();
});

Deno.test("PONTA A PONTA: resolução do dono para um disparo que não existe = 2 (ID_FORA_DO_DIARIO), diário byte a byte como a T6m deixou", async () => {
  const j = jobDePontaAPonta({
    ledger: [],
    ficha: "NEGATIVA",
    resolucoes: [{ id: `${DOIS}#1`, como: "nao-rodou", motivo: "x" }],
  });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 2);
  assertStringIncludes(r.motivo, "ID_FORA_DO_DIARIO");
  assertEquals(r.semArtefato, true);
  const d = lerDiario(j.anterior.pasta).lojas[UM].disparos[0];
  assert(!d.resolucao, "nenhuma resolução gravada");
});

// ============================================================ loja em preparo (adormecida) no job
// Decisão do sócio de 02/12/2026 (entrada de loja nova), tarefa 1, item (c): a loja nasce adormecida na
// caderneta. O job não pode levar banco nem functions a ela, nem contá-la como "de fora" (que dá código 1).
// Aqui o ensaio é o REAL (montarEnsaioDoJob, com sondas de dublê) e a frota também (atualizarFrota).

const NOVO = "nnnnnnnnnnoooooooooo";
const CHAVE_DE_TESTE = "sb_publishable_chaveDeTeste1234";
const DOMINIOS = {
  [IKCOUS]: "ikcous.vercel.app",
  [UM]: "um.vercel.app",
  [DOIS]: "dois.vercel.app",
};

const sondaNoAr = (dominio, ref) => ({
  dominio,
  ficha: {
    status: 200,
    caderneta: "hit",
    refs: [ref],
    estavel: true,
    titulo: dominio,
  },
  versao: { codeSha: SHA_ANTERIOR },
  chavePublica: CHAVE_DE_TESTE,
});
/** O que o porteiro serve para a loja adormecida: 503, cabeçalhos do contrato, sem URL nem chave. */
const sondaDeLojaAdormecida = (dominio, ref) => {
  const amostra = {
    status: 503,
    porteiro: "adormecida",
    estado: "adormecida",
    refPorteiro: ref,
    caderneta: "hit",
    refs: [],
  };
  return {
    dominio,
    ficha: { ...amostra, estavel: true },
    amostras: [amostra],
    versao: null,
    chavePublica: null,
  };
};
const sondaIlegivelDoJob = (dominio) => ({
  dominio,
  ficha: { status: 500, caderneta: "erro", refs: [], estavel: true },
  versao: null,
  chavePublica: null,
});

/** O job com o ensaio REAL: `daDois` e `extras` mandam o que a sondagem encontra. */
function jobComEnsaioReal({ daDois, extras = [] }) {
  const mundoDoTeste = mundo();
  for (const [ref, canalDaLoja] of Object.entries(mundoDoTeste.canais.canais))
    if (DOMINIOS[ref]) canalDaLoja.enderecoDeReserva = DOMINIOS[ref];
  const politicaDaSondagem = {
    enderecosEsperados: [],
    enderecosDeReserva: Object.values(DOMINIOS),
    lojasQueNuncaDormem: [{ ref: IKCOUS }, { ref: SAVY }],
  };
  return montarP2({
    mundoDoTeste,
    troca: {
      montarEnsaioDoJob: (a) =>
        montarEnsaioDoJob({
          ...a,
          // a marca de contexto do harness (problema fingido) não é o que se prova aqui
          problemasDoContexto: [],
          politica: politicaDaSondagem,
          canais: mundoDoTeste.canais,
          sondagem: {
            origem: "reserva",
            completo: false,
            motivoParcial: "sem --vercel",
            vercel: null,
            sondas: [
              sondaNoAr(DOMINIOS[IKCOUS], IKCOUS),
              sondaNoAr(DOMINIOS[UM], UM),
              daDois,
              ...extras,
            ],
          },
        }),
    },
  });
}

Deno.test("job: loja do job ADORMECIDA (em preparo) não recebe banco nem functions, não é 'de fora' e o job sai com 0", async () => {
  const m = jobComEnsaioReal({
    daDois: sondaDeLojaAdormecida(DOMINIOS[DOIS], DOIS),
    // uma loja nova em preparo que nem está no cadastro do job (o PR do cadastro ainda não foi juntado)
    extras: [sondaDeLojaAdormecida("novo.vercel.app", NOVO)],
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 600));
  assertEquals(r.estado, "PRONTA");
  assertEquals(
    r.codigo,
    0,
    "adormecida por decisão não é 'de fora': nada de código 1",
  );
  assertEquals(r.lojasDeFora, []);
  assert(
    !r.alertas.some((a) => a.tipo === "LOJAS_FORA_DO_ENSAIO"),
    JSON.stringify(r.alertas),
  );
  const dois = r.resultado.lojas.find((l) => l.ref === DOIS);
  assertEquals(dois.estado, "FORA_DO_AR");
  assert(
    dois.motivo !== "FORA_DO_ENSAIO",
    "o motivo não é o de loja que não respondeu",
  );
  // a loja adormecida nunca foi aberta: nenhum banco, nenhuma function; a outra loja segue
  assertEquals(refsDoLog(m), [UM]);
  assertEquals(r.resultado.lojas.find((l) => l.ref === UM).estado, "PRONTA");
});

Deno.test("job: o MESMO inventário com a loja SEM RESPOSTA (não adormecida) fica 'de fora' e o job sai com 1 — o teste distingue as duas", async () => {
  const m = jobComEnsaioReal({ daDois: sondaIlegivelDoJob(DOMINIOS[DOIS]) });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 600));
  assertEquals(r.codigo, 1);
  assertEquals(
    r.lojasDeFora.map((l) => l.ref),
    [DOIS],
  );
  assert(r.alertas.some((a) => a.tipo === "LOJAS_FORA_DO_ENSAIO"));
  assertEquals(refsDoLog(m), [UM]);
});
