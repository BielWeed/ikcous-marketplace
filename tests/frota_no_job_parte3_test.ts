// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes e fixtures do próprio arquivo, e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/frota-no-job.mjs — PARTE 3: o fim do job (01/12/2026, tarefa
 * T6v-3 da SPEC-T6-FROTA-NO-JOB-01-12; contratos em CONTRATOS-T6J-T6V-01-12,
 * blocos "Artefato e manifesto", "T6u -> T6v-3", "madrugada" e "manha, 6").
 *
 * O QUE ESTES TESTES MEDEM (a borda, não só o caminho feliz):
 *  - a ORDEM do fim (espiões numerados): atualizarFrota -> refrescarFichas ->
 *    transporte.encerrar -> diario.fechar -> livro.encerrar -> gravarResumo ->
 *    gravarManifesto (o refresco antes do encerrar; o manifesto por último);
 *  - a JANELA dos 270 min: a loja que a janela não deixou abrir é NAO_ABERTA,
 *    o estado é FROTA_DIVIDIDA e a saída é 1 (nunca 0), com o refresco ainda
 *    rodando para as lojas PRONTA; tag de parar, ramo que andou e leitura que
 *    falha fecham do mesmo jeito (falha fechada);
 *  - o PRAZO de 315 min: frota (ou refresco) que não termina é encerrada à
 *    força, e o resumo e o manifesto saem mesmo assim;
 *  - o REFRESCO: argumentos, `valoresSecretos`, código = max, exceção = loja
 *    PRONTA vira PARADA e a saída nunca é 0, refresco que mente é recusado;
 *  - o RESUMO: ordenado por gravidade, TODAS as lojas paradas com motivo,
 *    detalhe e conserto, Markdown escapado, alertas, teto de tamanho,
 *    GITHUB_STEP_SUMMARY, e segredo nunca presente;
 *  - o ARTEFATO: pasta SÓ DO ARTEFATO (lista branca), só com `semArtefato`
 *    falso, depois de soltar a trava e encerrar o transporte;
 *  - a GUARDA do código 3 cobre TODO o trecho depois da frota;
 *  - o livro com apply em andamento (INCERTO) ou ilegível = 3;
 *  - o retorno é dado simples (sem Map/Set/Date) e de PONTA A PONTA com livro,
 *    diário, frota e manifesto de verdade.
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
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import {
  abrirParte2,
  executarFrotaNoJob,
  montarResumoMd,
  ordenarPorGravidade,
  preChecarFrotaNoJob,
} from "../scripts/frota/frota-no-job.mjs";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import { atualizarFrota } from "../scripts/frota/orquestrador/frota.mjs";
import {
  gravarManifesto,
  lerManifesto,
} from "../scripts/frota/orquestrador/job/artefato.mjs";
import { montarInventarioDoJob } from "../scripts/frota/orquestrador/job/inventario-do-job.mjs";
import { conferirOrgAoVivo } from "../scripts/frota/orquestrador/job/org-ao-vivo.mjs";
import { criarLivro } from "../scripts/frota/orquestrador/livro.mjs";
import { gravarResumo } from "../scripts/frota/orquestrador/resumo.mjs";
import { tituloDoRun } from "../scripts/frota/orquestrador/transporte-local.mjs";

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
const MIN = 60_000;
const PROVA_OK = Object.freeze({
  ok: true,
  prova: Object.freeze({
    ref: IKCOUS,
    sha: SHA,
    estado: "PRONTA",
    runId: 46254443286,
  }),
});
const HOSTIL =
  "linha1\n# TITULO FALSO | col <img src=x onerror=alert(1)> [clique](http://evil.example/x) @bielweed ``` fim";

// ---------------------------------------------------------- o mundo (lojas)

/** Um ref de 20 letras por índice, em ordem alfabética (longe dos refs fixos). */
const refDe = (i) => {
  let n = i;
  let s = "";
  for (let k = 0; k < 18; k++) {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return `qq${s}`;
};
const REFS = (n) => Array.from({ length: n }, (_, i) => refDe(i));
const UM = refDe(0);
const DOIS = refDe(1);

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

// ------------------------------------------------------------ o ambiente

let CONTADOR = 0;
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
const existe = (p) => fsReal.existsSync(p);

/** Refresco que não muda nada: tudo PRONTA continua PRONTA. */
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
 * O mundo da parte 3: tudo espião. A `atualizarFrota`, a janela, o resumo e o
 * manifesto são os de VERDADE; o refresco (salvo `semRefresco`), a loja, o
 * transporte, o ensaio e a prova do canário são dublês.
 */
function montarP3({
  restauracao = "RESTAURADO",
  refs = [UM, DOIS],
  lojasDeFora = [],
  resultadoDaLoja = (ref) => ({ estado: "PRONTA", ref, passos: [] }),
  pendentes = [],
  emVoo = "7",
  refresco = refrescoNeutro,
  semRefresco = false,
  troca = {},
  envExtra = {},
  portaoExtra = {},
  rel = relogioFalso(),
  atualizarFrotaImpl = atualizarFrota,
  escritores = [{ runId: 777, attempt: 1, desde: "2026-12-01T10:00:00.000Z" }],
  preparar = () => {},
  runsDoLivro = [],
  aplicarEmAndamento = [],
  timers = null,
  gravaPasso = true,
  resolucoes = [],
} = {}) {
  const runner = Deno.makeTempDirSync({ prefix: `frota-p3-${++CONTADOR}-` });
  const pasta = path.join(runner, "frota");
  const pastaArt = path.join(runner, "frota-artefato");
  const passo = path.join(runner, "step-summary.md");
  const mundoReal = mundo(refs);
  const log = [];
  const args = {};
  const passoTexto = [];
  const estado = { diarioAberto: false, aberturas: 0, livroEncerrado: 0 };
  const reg = (nome, ...a) => {
    log.push(nome);
    (args[nome] ??= []).push(a);
  };
  const livro = {
    listarRuns: async () => runsDoLivro,
    logDoRun: async () => "",
    concluir: () => {},
    registrar: () => {},
    escritores: () => escritores,
    encerrar() {
      reg("livro.encerrar");
      estado.livroEncerrado++;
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
    rodarGh: async (a) => {
      reg("portao.rodarGh", a);
      return "[]";
    },
    ...portaoExtra,
  });
  const abrirDiarioFalso = (o) => {
    estado.aberturas++;
    const n = estado.aberturas;
    reg(`abrirDiario#${n}`, o);
    estado.diarioAberto = true;
    return {
      diario: {
        nome: `diario#${n}`,
        estado: () => ({ sha: SHA, lojas: {} }),
        pendentes: () => {
          if (pendentes instanceof Error) throw pendentes;
          return pendentes;
        },
        fechar() {
          reg(`diario.fechar#${n}`);
          estado.diarioAberto = false;
        },
      },
    };
  };
  const proveniencia = {
    runId: 777,
    fonteNoLivro: true,
    escritores: [{ runId: 777 }],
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
      preparar(destino);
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
    fecharRestaurados: async () => ({ fechados: [], deixados: [] }),
    lerAppliesEmAndamentoDoLivro: async () => [],
    resolverAppliesIncertos: async () => ({
      resolvidos: [],
      parados: [],
      fechadosNoLivro: [],
      ignorados: [],
    }),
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
      chavesPublicas: new Map([[UM, "chave-publica"]]),
      lojasDeFora,
    }),
    atualizarFrota: async (p) => atualizarFrotaImpl(p),
    atualizarLoja: async ({ loja }) => resultadoDaLoja(loja.ref),
    gravarResumo: (o) => gravarResumo(o),
    gravarManifesto: (p, c) => gravarManifesto(p, c),
    escreverResumoDoPasso: (caminho, texto) => {
      passoTexto.push(texto);
      if (gravaPasso instanceof Error) throw gravaPasso;
      fsReal.appendFileSync(caminho, texto);
    },
  };
  if (!semRefresco) base.refrescarFichas = (p) => refresco(p);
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
  deps.relogio = rel;
  if (timers) deps.temporizador = timers.temporizador;
  const env = envBom(runner, {
    FROTA_EM_VOO: emVoo,
    FROTA_RESOLUCOES: JSON.stringify(resolucoes),
    GITHUB_STEP_SUMMARY: passo,
    ...envExtra,
  });
  return {
    env,
    deps,
    log,
    args,
    estado,
    livro,
    transporte,
    portao,
    rel,
    runner,
    pasta,
    pastaArt,
    passo,
    passoTexto,
  };
}

/** Temporizador falso: `dispara(n)` (n = 1, 2, …) diz quais já nascem vencidos. */
function temporizadores(dispara = () => false) {
  const t = { ms: [], cancelados: 0, nascidos: 0 };
  t.temporizador = (ms) => {
    t.nascidos++;
    t.ms.push(ms);
    return {
      promessa: dispara(t.nascidos) ? Promise.resolve() : new Promise(() => {}),
      cancelar: () => {
        t.cancelados++;
      },
    };
  };
  return t;
}

const SEMPRE_ABERTA = { estado: "PRONTA" };
void SEMPRE_ABERTA;

/** As posições (no log) de cada nome, que têm de crescer. */
function emOrdem(log, nomes) {
  const pos = nomes.map((n) => log.indexOf(n));
  for (const [i, p] of pos.entries())
    assert(p >= 0, `faltou "${nomes[i]}" no log: ${log.join(" > ")}`);
  for (let i = 1; i < pos.length; i++)
    assert(
      pos[i - 1] < pos[i],
      `"${nomes[i - 1]}" devia vir antes de "${nomes[i]}": ${log.join(" > ")}`,
    );
}

const refsDoLog = (m) => (m.args.atualizarLoja ?? []).map(([p]) => p.loja.ref);
const resumoMd = (m) => lerTexto(path.join(m.pasta, "resumo.md"));
const lojaDe = (r, ref) => r.resultado.lojas.find((l) => l.ref === ref);

// =============================================================== A ORDEM

Deno.test("a ordem do fim: atualizarFrota, refresco, encerrar (transporte, diário, livro), resumo, manifesto — nessa ordem", async () => {
  const m = montarP3();
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 400));
  emOrdem(m.log, [
    "atualizarFrota",
    "refrescarFichas",
    "transporte.encerrar",
    "diario.fechar#2",
    "livro.encerrar",
    "gravarResumo",
    "gravarManifesto",
  ]);
  // o transporte ainda vivo quando o refresco roda (ele dispara pelo transporte)
  assertEquals(m.args["transporte.encerrar"].length, 1);
});

Deno.test("o refresco roda ANTES do encerrar e DEPOIS da frota mesmo com FROTA_DIVIDIDA (loja parada ao lado de uma PRONTA)", async () => {
  const m = montarP3({
    emVoo: "1",
    resultadoDaLoja: (ref) =>
      ref === UM
        ? { estado: "PRONTA", ref, passos: [] }
        : {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: "x",
            passos: [],
          },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.codigo, 1);
  emOrdem(m.log, ["atualizarFrota", "refrescarFichas", "transporte.encerrar"]);
});

Deno.test("sem nenhuma loja PRONTA não há o que refrescar: o refresco nem é chamado (e 0 lojas segue PRONTA, código 0)", async () => {
  const m = montarP3({ refs: [] });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.estado, "PRONTA");
  assertEquals(r.codigo, 0);
  assert(!m.log.includes("refrescarFichas"));
  const par = montarP3({
    resultadoDaLoja: (ref) => ({
      estado: "PARADA",
      ref,
      motivo: "RUN_FALHOU",
      detalhe: "x",
      passos: [],
    }),
  });
  await executarFrotaNoJob(par.env, par.deps);
  assert(!par.log.includes("refrescarFichas"), "nenhuma PRONTA");
});

// ============================================================ O REFRESCO

Deno.test("o refresco recebe o que o job sabe: lojas da frota, inventário, ensaio, release, o portão, o transporte, o MESMO ritmo, inicioMs, emVoo e os dois tokens", async () => {
  const m = montarP3({ emVoo: "3" });
  const inicio = m.rel.t;
  await executarFrotaNoJob(m.env, m.deps);
  const [p] = m.args.refrescarFichas[0];
  assertEquals(
    p.lojas.map((l) => l.ref),
    [UM, DOIS],
  );
  assertEquals(
    p.inventario.lojas.map((l) => l.ref),
    [UM, DOIS],
  );
  assert(
    p.inventario.lojas.every((l) => l.canal),
    "cada loja leva o canal",
  );
  assertEquals(p.ensaio.lojas.find((l) => l.ref === UM).shasServidos, [
    SHA_ANTERIOR,
  ]);
  assertEquals(p.release.sha, SHA);
  assert(Array.isArray(p.release.contexto.requeridas));
  assert(p.deps === m.portao, "as dependências do portão do job");
  assert(p.transporte.api === m.transporte.api);
  assert(p.transporte.lerRun === m.transporte.lerRun);
  assert(
    p.ritmo === m.args.atualizarFrota[0][0].ritmo,
    "o MESMO ritmo da frota",
  );
  assert(p.relogio === m.rel);
  assertEquals(p.inicioMs, inicio);
  assertEquals(p.emVoo, 3);
  assertEquals(p.valoresSecretos, [TOKEN_LOJAS, TOKEN_GH]);
  assert(!("disjuntor" in p), "NÃO passa o disjuntor da frota");
});

Deno.test("o refresco rebaixa uma loja (REFRESCO_NEGATIVO): ela é PARADA, o estado vira FROTA_DIVIDIDA e a saída é 1; a loja do refresco substitui a da frota", async () => {
  const m = montarP3({
    refresco: async ({ lojas }) => ({
      ...(await refrescoNeutro({ lojas })),
      estado: "FROTA_DIVIDIDA",
      codigo: 1,
      lojas: lojas.map((l) =>
        l.ref === DOIS
          ? {
              ...l,
              estado: "PARADA",
              motivo: "REFRESCO_NEGATIVO",
              detalhe: "a ficha refeita voltou NEGATIVA",
            }
          : l,
      ),
      rebaixadas: [{ ref: DOIS, motivo: "REFRESCO_NEGATIVO", detalhe: "d" }],
      linhasDoResumo: ["- Loja 1: saiu de PRONTA, REFRESCO_NEGATIVO — d"],
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.codigo, 1);
  assertEquals(lojaDe(r, DOIS).estado, "PARADA");
  assertEquals(lojaDe(r, DOIS).motivo, "REFRESCO_NEGATIVO");
  assertEquals(lojaDe(r, UM).estado, "PRONTA");
  assertStringIncludes(resumoMd(m), "REFRESCO_NEGATIVO");
});

Deno.test("ficha vencida que o refresco NÃO alcançou: a loja não é PRONTA e a saída não é 0", async () => {
  const m = montarP3({
    refresco: async ({ lojas }) => ({
      ...(await refrescoNeutro({ lojas })),
      estado: "FROTA_DIVIDIDA",
      codigo: 1,
      lojas: lojas.map((l) => ({
        ...l,
        estado: "PARADA",
        motivo: "REFRESCO_NAO_ALCANCOU",
        detalhe: "passaram os 300 min",
      })),
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assert(r.resultado.lojas.every((l) => l.estado === "PARADA"));
});

Deno.test("o código é o MAIOR entre a frota e o refresco: refresco que diz 1 com as lojas ainda PRONTA não sai 0", async () => {
  const m = montarP3({
    refresco: async (p) => ({ ...(await refrescoNeutro(p)), codigo: 1 }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
});

Deno.test("refresco que LANÇA: as lojas PRONTA viram PARADA (REFRESCO_NAO_ALCANCOU), saída 3 e nada se perde (resumo, manifesto, tudo fechado)", async () => {
  const m = montarP3({
    refresco: async () => {
      throw new Error(`MARCA-ECO-REFRESCO ${TOKEN_LOJAS}`);
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.codigo, 3);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  for (const l of r.resultado.lojas) {
    assertEquals(l.estado, "PARADA");
    assertEquals(l.motivo, "REFRESCO_NAO_ALCANCOU");
  }
  assert(!JSON.stringify(r).includes("MARCA-ECO-REFRESCO"));
  assert(!JSON.stringify(r).includes(TOKEN_LOJAS));
  assert(m.log.includes("gravarResumo") && m.log.includes("gravarManifesto"));
  assert(m.log.includes("livro.encerrar"));
});

Deno.test("refresco que devolve forma torta (sem lojas, lojas a menos, código estranho) = o mesmo que lançar: nunca 0", async () => {
  for (const lixo of [
    null,
    {},
    { estado: "PRONTA", codigo: 0 },
    { estado: "PRONTA", codigo: 0, lojas: [] },
    {
      estado: "PRONTA",
      codigo: 7,
      lojas: [
        { ref: UM, estado: "PRONTA" },
        { ref: DOIS, estado: "PRONTA" },
      ],
    },
  ]) {
    const m = montarP3({ refresco: async () => lixo });
    const r = await executarFrotaNoJob(m.env, m.deps);
    assertEquals(r.ok, true);
    assertEquals(r.codigo, 3, JSON.stringify(lixo));
    assert(r.resultado.lojas.every((l) => l.estado === "PARADA"));
  }
});

Deno.test("refresco que PROMOVE uma loja parada a PRONTA é recusado (defeito dele, nunca confiado)", async () => {
  const m = montarP3({
    emVoo: "1",
    resultadoDaLoja: (ref) =>
      ref === UM
        ? { estado: "PRONTA", ref, passos: [] }
        : {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: "x",
            passos: [],
          },
    refresco: async ({ lojas }) => ({
      ...(await refrescoNeutro({ lojas })),
      lojas: lojas.map((l) => ({ ...l, estado: "PRONTA" })),
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  assertEquals(lojaDe(r, DOIS).estado, "PARADA");
  assertEquals(
    lojaDe(r, UM).estado,
    "PARADA",
    "e a PRONTA, sem prova, também não",
  );
});

Deno.test("o refresco REAL com o portão que o job tem aqui recusa uso errado: nunca 0, nunca PRONTA", async () => {
  const m = montarP3({ semRefresco: true });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.codigo, 3);
  assert(r.resultado.lojas.every((l) => l.estado === "PARADA"));
});

// ===================================================== A JANELA (270 min)

Deno.test("janela dos 270 min fechada antes da 2ª loja: a 2ª é NAO_ABERTA, FROTA_DIVIDIDA, saída 1, e o refresco ainda roda para a PRONTA", async () => {
  const rel = relogioFalso();
  const m = montarP3({
    rel,
    emVoo: "1",
    resultadoDaLoja: (ref) => {
      if (ref === UM) rel.t += 271 * MIN; // a 1ª termina depois dos 270 min
      return { estado: "PRONTA", ref, passos: [] };
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.codigo, 1, "a janela nunca vira 0");
  assertEquals(lojaDe(r, UM).estado, "PRONTA");
  assertEquals(lojaDe(r, DOIS).estado, "NAO_ABERTA");
  assertStringIncludes(String(lojaDe(r, DOIS).detalhe), "270");
  assertEquals(
    refsDoLog(m),
    [UM],
    "a loja que não abriu nunca chega à loja.mjs",
  );
  assertEquals(r.janela.motivo, "JANELA_DO_JOB");
  assert(
    m.log.includes("refrescarFichas"),
    "as PRONTA ainda precisam de ficha",
  );
  assert(r.linhasDoLog.join("\n").includes("JANELA_DO_JOB"));
  assertStringIncludes(resumoMd(m), "JANELA_DO_JOB");
});

Deno.test("janela fechada ANTES da 1ª loja: todas NAO_ABERTA, nenhuma loja aberta, saída 1, sem refresco (nada PRONTA)", async () => {
  const rel = relogioFalso();
  const m = montarP3({
    rel,
    troca: {
      montarEnsaioDoJob: ({ inventario }) => {
        rel.t += 280 * MIN;
        return {
          ensaio: {
            codigo: 0,
            bloqueios: [],
            lojas: [
              inventario.canario,
              ...inventario.lojas.map((l) => l.ref),
            ].map((ref) => ({ ref, shasServidos: [SHA_ANTERIOR] })),
            lojasForaDoAr: [],
          },
          chavesPublicas: new Map(),
          lojasDeFora: [],
        };
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(refsDoLog(m), []);
  assert(r.resultado.lojas.every((l) => l.estado === "NAO_ABERTA"));
  assert(!m.log.includes("refrescarFichas"));
});

Deno.test("a tag de parar fecha a janela: SINAL_DE_PARAR, NAO_ABERTA, saída 1 (e a tag lida é a frota-parar-<sha12> no repositório da frota)", async () => {
  const lidas = [];
  const m = montarP3({
    portaoExtra: {
      rodarGh: async (a) => {
        lidas.push(a);
        return JSON.stringify([
          { ref: `refs/tags/frota-parar-${SHA.slice(0, 12)}` },
        ]);
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  assertEquals(r.janela.motivo, "SINAL_DE_PARAR");
  assert(r.resultado.lojas.every((l) => l.estado === "NAO_ABERTA"));
  assertEquals(refsDoLog(m), []);
  assertEquals(lidas.length >= 1, true);
  assertStringIncludes(lidas[0].join(" "), REPO_DA_FROTA);
  assertStringIncludes(lidas[0].join(" "), `frota-parar-${SHA.slice(0, 12)}`);
});

Deno.test("outra tag com o mesmo começo NÃO é o sinal; lista vazia deixa a frota andar", async () => {
  const m = montarP3({
    portaoExtra: {
      rodarGh: async () =>
        JSON.stringify([
          { ref: `refs/tags/frota-parar-${SHA.slice(0, 12)}-outra` },
        ]),
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 0);
  assertEquals(r.janela, null);
});

Deno.test("leitura da tag que falha (gh sem resposta, JSON torto, não é lista): a janela FECHA (falha fechada), nada abre", async () => {
  for (const rodarGh of [
    async () => {
      throw new Error("gh caiu");
    },
    async () => "não é json",
    async () => JSON.stringify({ ref: "x" }),
  ]) {
    const m = montarP3({ portaoExtra: { rodarGh } });
    const r = await executarFrotaNoJob(m.env, m.deps);
    assertEquals(r.codigo, 1);
    assertEquals(r.janela.motivo, "LEITURA_DA_TAG_FALHOU");
    assertEquals(refsDoLog(m), []);
  }
});

Deno.test("o ramo andou durante o job: RAMO_ANDOU fecha a janela, saída 1", async () => {
  let leituras = 0;
  const m = montarP3({
    troca: {
      topoDoRamo: async () => (++leituras === 1 ? SHA : "c3".repeat(20)),
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  assertEquals(r.janela.motivo, "RAMO_ANDOU");
  assertEquals(refsDoLog(m), []);
});

Deno.test("loja fora do ensaio continua como a T6v-2: motivo real, NÃO adormecida; a janela fechada não a toca", async () => {
  const rel = relogioFalso();
  const motivo = "não foi sondada: loja-1 não respondeu";
  const m = montarP3({
    rel,
    refs: [UM, DOIS, refDe(2)],
    emVoo: "1",
    lojasDeFora: [{ ref: DOIS, alvo: `Loja 1 (${DOIS})`, motivo }],
    resultadoDaLoja: (ref) => {
      if (ref === UM) rel.t += 271 * MIN;
      return { estado: "PRONTA", ref, passos: [] };
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  assertEquals(lojaDe(r, DOIS).estado, "FORA_DO_AR");
  assertEquals(lojaDe(r, DOIS).motivo, "FORA_DO_ENSAIO");
  assertStringIncludes(lojaDe(r, DOIS).detalhe, motivo);
  assertEquals(lojaDe(r, refDe(2)).estado, "NAO_ABERTA");
  assertEquals(
    r.alertas.some((a) => a.tipo === "LOJAS_FORA_DO_ENSAIO"),
    true,
  );
});

// ====================================================== O PRAZO (315 min)

Deno.test("prazo de 315 min com a frota ainda rodando: o transporte é encerrado, o resumo e o manifesto saem, código 3, com artefato", async () => {
  const t = temporizadores((n) => n === 1);
  const m = montarP3({
    timers: t,
    atualizarFrotaImpl: () => new Promise(() => {}), // nunca termina
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 3);
  assertEquals(r.etapa, "FROTA");
  assertEquals(r.semArtefato, false);
  assertStringIncludes(r.motivo, "315");
  assert(m.log.includes("transporte.encerrar"));
  assert(m.log.includes("gravarResumo") && m.log.includes("gravarManifesto"));
  assert(!m.log.includes("refrescarFichas"));
  assert(existe(path.join(m.pastaArt, "manifesto.json")));
  assertEquals(t.cancelados, 1, "o temporizador sempre é cancelado");
});

Deno.test("o prazo é medido do INÍCIO do processo: o temporizador nasce com o que falta até 315 min", async () => {
  const t = temporizadores();
  const rel = relogioFalso();
  const m = montarP3({ timers: t, rel });
  const inicio = rel.t;
  m.deps.relogio = rel;
  rel.t += 40 * MIN; // o job já gastou 40 min antes da frota (pré-checagem, restauração)
  m.deps.inicioMs = inicio;
  await executarFrotaNoJob(m.env, m.deps);
  assertEquals(t.ms[0], 315 * MIN - 40 * MIN);
  assertEquals(t.cancelados, t.nascidos, "nenhum temporizador sobra aceso");
});

Deno.test("prazo de 315 min DURANTE o refresco: as lojas PRONTA viram PARADA (REFRESCO_NAO_ALCANCOU), saída 1, o resto é gravado", async () => {
  const t = temporizadores((n) => n === 2);
  const m = montarP3({
    timers: t,
    refresco: () => new Promise(() => {}),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  for (const l of r.resultado.lojas) {
    assertEquals(l.estado, "PARADA");
    assertEquals(l.motivo, "REFRESCO_NAO_ALCANCOU");
    assertStringIncludes(l.detalhe, "315");
  }
  emOrdem(m.log, [
    "refrescarFichas",
    "transporte.encerrar",
    "gravarResumo",
    "gravarManifesto",
  ]);
});

// ======================================================= O RESUMO

/** 8 lojas: 2 PRONTA, 1 PARADA, 3 NAO_ABERTA, 1 fora do ensaio, 1 PARADA depois. */
Deno.test("gravarResumo recebe as lojas ORDENADAS POR GRAVIDADE: paradas, fora do ensaio, NAO_ABERTA, prontas", async () => {
  const refs = REFS(7);
  const m = montarP3({
    refs,
    emVoo: "1",
    lojasDeFora: [{ ref: refs[5], alvo: "x", motivo: "sem chave pública" }],
    resultadoDaLoja: (ref) =>
      ref === refs[2]
        ? {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: "boom",
            passos: [],
          }
        : { estado: "PRONTA", ref, passos: [] },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const [{ resultado }] = m.args.gravarResumo[0];
  const [{ pasta }] = m.args.gravarResumo[0];
  void pasta;
  const ordem = resultado.lojas.map((l) => `${l.estado}/${l.motivo ?? ""}`);
  assertEquals(
    resultado.lojas.map((l) => l.ref),
    [refs[2], refs[5], refs[3], refs[4], refs[6], refs[0], refs[1]],
    ordem.join(" ; "),
  );
  assertEquals(resultado.lojas[0].estado, "PARADA");
  assertEquals(resultado.lojas[1].motivo, "FORA_DO_ENSAIO");
  assertEquals(resultado.lojas[2].estado, "NAO_ABERTA");
  assertEquals(resultado.lojas[5].estado, "PRONTA");
  // o resumo.md lista nessa ordem (as seções, pela ordem de gravidade)
  const md = resumoMd(m);
  const pos = (t) => {
    const i = md.indexOf(t);
    assert(i >= 0, `faltou a seção "${t}"`);
    return i;
  };
  assert(pos("## Lojas que PARARAM") < pos("## Fora do ensaio"));
  assert(pos("## Fora do ensaio") < pos("## Não abertas"));
  assert(pos("## Não abertas") < pos("## PRONTA"));
  const secao = (t) => md.slice(pos(t), md.indexOf("\n## ", pos(t) + 3));
  assertStringIncludes(secao("## Lojas que PARARAM"), refs[2]);
  assertStringIncludes(secao("## Fora do ensaio"), refs[5]);
  assertStringIncludes(secao("## Não abertas"), refs[3]);
  assertStringIncludes(secao("## PRONTA"), refs[0]);
});

Deno.test("5 lojas PARADA: TODAS aparecem no resumo.md com motivo, detalhe e conserto (não só a que parou a frota)", async () => {
  const refs = REFS(5);
  const m = montarP3({
    refs,
    emVoo: "7",
    resultadoDaLoja: (ref) => ({
      estado: "PARADA",
      ref,
      motivo: `MOTIVO_${refs.indexOf(ref)}`,
      detalhe: `detalhe-unico-${refs.indexOf(ref)}`,
      passos: [],
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  const md = resumoMd(m);
  for (const [i, ref] of refs.entries()) {
    assertStringIncludes(md, ref);
    assertStringIncludes(md, `MOTIVO_${i}`);
    assertStringIncludes(md, `detalhe-unico-${i}`);
  }
  // o conserto de cada uma: rodar de novo
  const conserto = (md.match(/Conserto/g) ?? []).length;
  assert(conserto >= 5, `um conserto por loja parada (veio ${conserto})`);
  assertStringIncludes(md, "gh workflow run frota.yml");
  assertStringIncludes(md, `sha=${SHA}`);
});

Deno.test("ALERTA AO DONO ponta a ponta (a atualizarFrota de VERDADE, quarentena ligada): 1 loja local para, a frota segue, o resumo.md e o step summary abrem com o alerta, o resumo.json traz a quarentena e o job sai 1", async () => {
  const refs = REFS(6);
  const ruim = refs[2];
  const m = montarP3({
    refs,
    emVoo: "1",
    portaoExtra: {
      politica: {
        ...lerPolitica(),
        quarentena: { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 },
      },
    },
    resultadoDaLoja: (ref) =>
      ref === ruim
        ? {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: "o run falhou",
            passo: { etapa: "aplicar", consulta: "c", nota: "n" },
            evidencia: {},
            passos: [],
          }
        : { estado: "PRONTA", ref, passos: [] },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1, "continua vermelho: o e-mail do GitHub avisa");
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  const md = resumoMd(m);
  assertEquals(
    md.split("\n").filter((l) => l.startsWith("## "))[0],
    "## ATENÇÃO — precisa de você",
  );
  assertStringIncludes(md, ruim);
  assertStringIncludes(md, "RUN_FALHOU");
  assertStringIncludes(md, "**O app novo NÃO foi promovido.**");
  assertStringIncludes(md, "Em quarentena: a frota seguiu sem esta loja.");
  assertStringIncludes(md, "docs/runbooks/frota-parou-no-meio.md");
  // o mesmo texto vai ao step summary (o que o GitHub mostra no e-mail e na página do run)
  assertStringIncludes(m.passoTexto.join(""), "## ATENÇÃO — precisa de você");
  // o resumo.json traz os dados
  const json = JSON.parse(lerTexto(path.join(m.pasta, "resumo.json")));
  assertEquals(
    json.quarentena.map((q) => q.ref),
    [ruim],
  );
  assert(
    Array.isArray(json.quarentena[0].comandos) &&
      json.quarentena[0].comandos.length > 0,
    "quarentena traz os comandos da loja",
  );
  const linhasMd = md.split("\n");
  const cabecalhoRuim = linhasMd.findIndex(
    (l) => l.startsWith("### ") && l.includes(ruim),
  );
  assert(cabecalhoRuim >= 0, `seção da loja ${ruim} no resumo.md`);
  const linhasDepois = linhasMd.slice(cabecalhoRuim + 1);
  const fimDaSecao = linhasDepois.findIndex(
    (l) => l.startsWith("### ") || l.startsWith("## "),
  );
  const secaoRuim = (
    fimDaSecao >= 0 ? linhasDepois.slice(0, fimDaSecao) : linhasDepois
  ).join("\n");
  for (const comando of json.quarentena[0].comandos) {
    assertStringIncludes(secaoRuim, comando);
  }
  assert(!secaoRuim.includes("# conferir no Actions"), secaoRuim);
  assertEquals(json.disjuntorGeral, null);
  // as outras 5 lojas seguiram
  assertEquals(refsDoLog(m).length, 6);
});

Deno.test("ALERTA AO DONO ponta a ponta: o disjuntor ABRE (mesmo erro em 2 lojas) e o alerta explica em português simples; quarentena DESLIGADA = resumo sem alerta", async () => {
  const refs = REFS(6);
  const falha = (ref) => ({
    estado: "PARADA",
    ref,
    motivo: "RUN_FALHOU",
    detalhe: "o run falhou",
    passo: { etapa: "aplicar", consulta: "c", nota: "n" },
    evidencia: {},
    passos: [],
  });
  const m = montarP3({
    refs,
    emVoo: "1",
    portaoExtra: {
      politica: {
        ...lerPolitica(),
        quarentena: { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 },
      },
    },
    resultadoDaLoja: (ref) =>
      ref === refs[1] || ref === refs[2]
        ? falha(ref)
        : { estado: "PRONTA", ref, passos: [] },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  const md = resumoMd(m);
  assertEquals(
    md.split("\n").filter((l) => l.startsWith("## "))[0],
    "## ATENÇÃO — precisa de você",
  );
  assertStringIncludes(md, "2 lojas pararam");
  assertStringIncludes(md, "o mesmo erro apareceu em 2 ou mais lojas");
  assertStringIncludes(md, "A frota parou de abrir lojas novas.");
  // desligada: o mesmo cenário NÃO tem alerta e a 1ª parada fecha a janela
  const hoje = montarP3({
    refs,
    emVoo: "1",
    resultadoDaLoja: (ref) =>
      ref === refs[1] || ref === refs[2]
        ? falha(ref)
        : { estado: "PRONTA", ref, passos: [] },
  });
  const rh = await executarFrotaNoJob(hoje.env, hoje.deps);
  assertEquals(rh.codigo, 1);
  const mdHoje = resumoMd(hoje);
  assert(!mdHoje.includes("ATENÇÃO"));
  assert(!mdHoje.includes("quarentena"));
  assertEquals(refsDoLog(hoje).length, 2, "a 1ª parada fechou a janela");
});

Deno.test("ALERTA AO DONO no JOB (CASO 1): uma loja vai para a quarentena e outra LANÇA — o resumo.md diz 2 lojas, que a frota parou, e a loja que fechou a janela aparece", async () => {
  const refs = REFS(8);
  const m = montarP3({
    refs,
    emVoo: "1",
    portaoExtra: {
      politica: {
        ...lerPolitica(),
        quarentena: { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 },
      },
    },
    resultadoDaLoja: (ref) => {
      if (ref === refs[2]) throw new Error("explodiu");
      return ref === refs[1]
        ? {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: "o run falhou",
            passo: { etapa: "aplicar", consulta: "c", nota: "n" },
            evidencia: {},
            passos: [],
          }
        : { estado: "PRONTA", ref, passos: [] };
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 1);
  const md = resumoMd(m);
  const alerta = md.split("## Alertas")[0].split("## Lojas que PARARAM")[0];
  assertEquals(
    md.split("\n").filter((l) => l.startsWith("## "))[0],
    "## ATENÇÃO — precisa de você",
  );
  assertStringIncludes(alerta, "2 lojas pararam");
  assertStringIncludes(alerta, refs[1]);
  assertStringIncludes(alerta, refs[2]);
  assertStringIncludes(alerta, "A frota parou de abrir lojas novas.");
  assertStringIncludes(alerta, "erro inesperado");
  assert(!md.includes("A frota não parou"));
});

Deno.test("Markdown escapado: detalhe, motivo do dono, título, alerta e comandos não viram link, HTML, menção, título nem fecham o bloco de código", async () => {
  const m = montarP3({
    refs: [UM, DOIS],
    emVoo: "1",
    resolucoes: [{ id: `${UM}#1`, como: "rodou", motivo: HOSTIL }],
    resultadoDaLoja: (ref) => ({
      estado: "PARADA",
      ref,
      motivo: "ERRO",
      detalhe: HOSTIL,
      passos: [],
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  for (const completo of [resumoMd(m), m.passoTexto.join("\n")]) {
    assert(completo.length > 0);
    // o bloco de código nunca é fechado por texto de fora: cercas em par
    const cercas = (completo.match(/```/g) ?? []).length;
    assertEquals(cercas % 2, 0, "bloco de código aberto sem fechar");
    // dentro do bloco tudo é texto inerte; o resto é o que o GitHub renderiza
    const texto = completo.replace(/^```[\s\S]*?^```$/gm, "");
    assert(!texto.includes("<img"), "HTML cru");
    assertStringIncludes(texto, "&lt;img");
    assert(!texto.includes("](http"), "link vivo");
    assert(!/@bielweed/.test(texto), "menção viva");
    assertStringIncludes(texto, "&#64;bielweed");
    assert(!/^# TITULO FALSO/m.test(texto), "título injetado");
    assert(!/(?<!\\)\|/.test(texto), "barra vertical solta (quebra tabela)");
  }
});

Deno.test("os alertas aparecem no resumo: lojas fora do ensaio, recusadas do cadastro e fora da org ao vivo", async () => {
  const refs = [UM, DOIS, refDe(2)];
  const m = montarP3({
    refs,
    lista: undefined,
    lojasDeFora: [
      { ref: DOIS, alvo: `Loja 1 (${DOIS})`, motivo: "fora do ar de verdade" },
    ],
    troca: {
      conferirOrgAoVivo: (a) =>
        conferirOrgAoVivo({
          ...a,
          executarArquivo: async () => ({ stdout: listaDaOrg([UM, DOIS]) }),
        }),
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const tipos = r.alertas.map((a) => a.tipo).sort();
  assertEquals(tipos, ["FORA_DA_ORG_AO_VIVO", "LOJAS_FORA_DO_ENSAIO"]);
  const md = resumoMd(m);
  assertStringIncludes(md, "LOJAS_FORA_DO_ENSAIO");
  assertStringIncludes(md, "FORA_DA_ORG_AO_VIVO");
  assertStringIncludes(md, "fora do ar de verdade");
  assertStringIncludes(md, refDe(2));
});

Deno.test("RECUSADAS_DO_CADASTRO aparece no resumo com o ref e o motivo", async () => {
  const m = montarP3({ refs: [UM, DOIS] });
  // uma loja que o cadastro tem e o job recusa por um motivo que NÃO é o desenho
  const cadastro = m.deps.carregarLojas();
  const intrusa = assinante("loja-x", refDe(9), "OUTRO_SEGREDO", "Loja X");
  cadastro.lojas["loja-x"] = intrusa;
  m.deps.carregarLojas = () => cadastro;
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(
    r.alertas.some((a) => a.tipo === "RECUSADAS_DO_CADASTRO"),
    true,
  );
  const md = resumoMd(m);
  assertStringIncludes(md, "RECUSADAS_DO_CADASTRO");
  assertStringIncludes(md, refDe(9));
});

Deno.test("300 lojas (a frota para na 1ª parada: 140 PRONTA, as paradas em voo, o resto NAO_ABERTA): o resumo cabe abaixo de 1 MiB e traz TODAS as paradas", async () => {
  const refs = REFS(300);
  const m = montarP3({
    refs,
    emVoo: "10",
    resultadoDaLoja: (ref) => {
      const i = refs.indexOf(ref);
      return i >= 140 && i < 150
        ? {
            estado: "PARADA",
            ref,
            motivo: "RUN_FALHOU",
            detalhe: `falha ${i}: ${"x".repeat(150)}`,
            passos: [],
          }
        : { estado: "PRONTA", ref, passos: [] };
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const md = resumoMd(m);
  const bytes = new TextEncoder().encode(md).length;
  assert(bytes < 1024 * 1024, `resumo.md com ${bytes} bytes`);
  const passo = new TextEncoder().encode(m.passoTexto.join("")).length;
  assert(passo < 1024 * 1024, `step summary com ${passo} bytes`);
  const paradas = r.resultado.lojas.filter((l) => l.estado === "PARADA");
  assert(paradas.length >= 1, "alguma parou");
  for (const l of paradas) assertStringIncludes(md, l.detalhe);
  assert(
    r.resultado.lojas.filter((l) => l.estado === "NAO_ABERTA").length >= 100,
  );
  assertEquals(r.estado, "FROTA_DIVIDIDA");
});

/** Dados de um resumo grande para o corte por tamanho (sem rodar o job). */
function dadosGrandes() {
  const refs = REFS(300);
  const lojas = refs.map((ref, i) => ({
    ref,
    titulo: `Loja ${i}`,
    estado: i < 5 ? "PARADA" : i < 205 ? "PRONTA" : "NAO_ABERTA",
    motivo: i < 5 ? "RUN_FALHOU" : i < 205 ? null : "JANELA_DO_JOB",
    detalhe: i < 5 ? `parada-${i}` : null,
    versao: "ANTERIOR",
    passos: [],
  }));
  return {
    estado: "FROTA_DIVIDIDA",
    codigo: 1,
    sha: SHA,
    emVoo: 5,
    canario: IKCOUS,
    lojas: ordenarPorGravidade(lojas),
    parada: null,
    alertas: [],
    janela: null,
    refresco: null,
    resolucoes: [],
    livro: { emAndamento: [], aplicarEmAndamento: [], ilegivel: null },
    retomada: "gh workflow run frota.yml",
    motivoDoJob: null,
  };
}

Deno.test("resumo acima do teto: corta as PRONTA e diz quantas, mas mantém TODAS as paradas; teto minúsculo corta o texto e avisa", () => {
  const d = dadosGrandes();
  const cheio = montarResumoMd(d, { limite: 10_000_000 });
  const tam = (t) => new TextEncoder().encode(t).length;
  assertStringIncludes(cheio, d.lojas.find((l) => l.estado === "PRONTA").ref);
  // um teto que o texto cheio não cabe, mas sem as PRONTA cabe
  const limite = tam(cheio) - 2000;
  const cortado = montarResumoMd(d, { limite });
  assert(tam(cortado) <= limite, `${tam(cortado)} > ${limite}`);
  assertStringIncludes(cortado, "200 lojas PRONTA omitidas");
  for (let i = 0; i < 5; i++) assertStringIncludes(cortado, `parada-${i}`);
  assert(!cortado.includes(d.lojas.find((l) => l.estado === "PRONTA").ref));
  // teto minúsculo: o texto é cortado e o corte é dito
  const minimo = montarResumoMd(d, { limite: 1500 });
  assert(tam(minimo) <= 1500);
  assertStringIncludes(minimo, "cortado");
});

Deno.test("o teto de tamanho chega ao job (limiteDoResumoBytes) e vale também para o step summary", async () => {
  const refs = REFS(30);
  const m = montarP3({
    refs,
    emVoo: "10",
    resultadoDaLoja: (ref) => ({ estado: "PRONTA", ref, passos: [] }),
  });
  m.deps.limiteDoResumoBytes = 1200;
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const tam = (t) => new TextEncoder().encode(t).length;
  assert(tam(resumoMd(m)) <= 1200);
  assert(tam(m.passoTexto.join("")) <= 1200 + 1);
  const ruim = montarP3();
  ruim.deps.limiteDoResumoBytes = -3;
  const rr = await executarFrotaNoJob(ruim.env, ruim.deps);
  assertEquals(rr.codigo, 2);
});

Deno.test("o mesmo texto vai ao GITHUB_STEP_SUMMARY; sem a variável, nada é escrito e o job segue", async () => {
  const m = montarP3();
  await executarFrotaNoJob(m.env, m.deps);
  assertEquals(m.args.escreverResumoDoPasso.length, 1);
  assertEquals(m.args.escreverResumoDoPasso[0][0], m.passo);
  assertEquals(lerTexto(m.passo).trim(), resumoMd(m).trim());
  const sem = montarP3({ envExtra: { GITHUB_STEP_SUMMARY: undefined } });
  const r = await executarFrotaNoJob(sem.env, sem.deps);
  assertEquals(r.ok, true);
  assertEquals(r.codigo, 0);
  assert(!sem.log.includes("escreverResumoDoPasso"));
});

Deno.test("resumo que não grava (gravarResumo lança) ou step summary que falha: saída ≥ 1 (ninguém veria as paradas), o artefato sai igual", async () => {
  const a = montarP3({
    troca: {
      gravarResumo: () => {
        throw new Error(`disco cheio ${TOKEN_GH}`);
      },
    },
  });
  const ra = await executarFrotaNoJob(a.env, a.deps);
  assertEquals(ra.ok, true);
  assert(ra.codigo >= 1);
  assertEquals(ra.resumo.gravado, false);
  assert(!JSON.stringify(ra).includes(TOKEN_GH));
  assert(existe(path.join(a.pastaArt, "manifesto.json")));
  const b = montarP3({ gravaPasso: new Error("sem espaço") });
  const rb = await executarFrotaNoJob(b.env, b.deps);
  assert(rb.codigo >= 1);
  assertEquals(rb.resumoDoPasso.gravado, false);
});

Deno.test("SEGREDO: o token em todo campo (detalhe, título, motivo do dono, alerta, conserto, refresco) nunca chega ao resumo, ao json, aos loja-*.md, ao step summary, ao manifesto nem ao retorno", async () => {
  const refs = [UM, DOIS];
  const segredos = `${TOKEN_LOJAS} e ${TOKEN_GH}`;
  const m = montarP3({
    refs,
    emVoo: "1",
    resolucoes: [
      { id: `${UM}#1`, como: "rodou", motivo: `conferi ${segredos}` },
    ],
    lojasDeFora: [],
    resultadoDaLoja: (ref) => ({
      estado: "PARADA",
      ref,
      motivo: "ERRO",
      detalhe: `o filho disse ${segredos}`,
      passos: [{ etapa: "conferir", estado: segredos }],
    }),
    refresco: async (p) => ({
      ...(await refrescoNeutro(p)),
      linhasDoResumo: [`linha do refresco com ${segredos}`],
    }),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  const arquivos = [];
  const varrer = (dir) => {
    for (const nome of fsReal.readdirSync(dir)) {
      const p = path.join(dir, nome);
      if (fsReal.statSync(p).isDirectory()) varrer(p);
      else arquivos.push(p);
    }
  };
  varrer(m.pasta);
  varrer(m.pastaArt);
  arquivos.push(m.passo);
  assert(arquivos.length >= 3);
  const tudo = [
    ...arquivos.map(lerTexto),
    JSON.stringify(r),
    m.passoTexto.join(""),
  ];
  for (const texto of tudo)
    for (const s of [
      TOKEN_LOJAS,
      TOKEN_GH,
      "SUPABASE|LOJAS",
      "SUPABASE\\|LOJAS",
      "DO\\_GITHUB",
      "DO-GITHUB_0001",
    ])
      assert(!texto.includes(s), `"${s}" vazou`);
});

// ====================================================== O ARTEFATO

/** Enche a pasta de trabalho com o que o job de verdade deixa lá. */
function encherATrabalho(pasta) {
  fsReal.mkdirSync(path.join(pasta, "logs"), { recursive: true });
  fsReal.mkdirSync(path.join(pasta, "passos", "5"), { recursive: true });
  fsReal.writeFileSync(path.join(pasta, "diario.json"), '{"d":1}\n');
  fsReal.writeFileSync(path.join(pasta, "livro.json"), '{"l":1}\n');
  fsReal.writeFileSync(
    path.join(pasta, "logs", "4503599627370501.log"),
    "log\n",
  );
  fsReal.writeFileSync(
    path.join(pasta, "logs", "4503599627370501.log.tmp-9-1"),
    "sobra\n",
  );
  fsReal.writeFileSync(
    path.join(pasta, "passos", "5", "resumo-do-passo.md"),
    "x\n",
  );
  fsReal.writeFileSync(path.join(pasta, "trava.json"), "{}\n");
  fsReal.writeFileSync(path.join(pasta, "loja-aaaaaaaaaaaaaaaaaaaa.md"), "x\n");
}
const listaRec = (dir, pre = "") =>
  fsReal
    .readdirSync(dir)
    .flatMap((n) =>
      fsReal.statSync(path.join(dir, n)).isDirectory()
        ? listaRec(path.join(dir, n), `${pre}${n}/`)
        : [`${pre}${n}`],
    )
    .sort();

Deno.test("o artefato é uma pasta SÓ DELE: diário, livro, logs e manifesto; nada de passos/, resumo, loja-*.md, trava.json nem sobra de temporário", async () => {
  const m = montarP3({ preparar: encherATrabalho });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(listaRec(m.pastaArt), [
    "diario.json",
    "livro.json",
    "logs/4503599627370501.log",
    "manifesto.json",
  ]);
  // a gravarManifesto recebeu a pasta DO ARTEFATO, não a de trabalho
  assertEquals(m.args.gravarManifesto[0][0], m.pastaArt);
  // a de trabalho segue com tudo (o resumo mora nela)
  assert(existe(path.join(m.pasta, "resumo.md")));
  assert(existe(path.join(m.pasta, "passos", "5", "resumo-do-passo.md")));
  assertEquals(r.artefato.gravado, true);
  assertEquals(r.artefato.pasta, m.pastaArt);
  // o manifesto passa no leitor único
  const man = lerManifesto(path.join(m.pastaArt, "manifesto.json"), {
    sha: SHA,
    runId: RUN_ID,
  });
  assertEquals(Object.keys(man.arquivos).sort(), [
    "diario.json",
    "livro.json",
    "logs/4503599627370501.log",
  ]);
});

Deno.test("o manifesto leva o sha, o run, a tentativa 1 e os escritores do livro", async () => {
  const m = montarP3({ preparar: encherATrabalho });
  await executarFrotaNoJob(m.env, m.deps);
  const [, cab] = m.args.gravarManifesto[0];
  assertEquals(cab.sha, SHA);
  assertEquals(cab.runId, RUN_ID);
  assertEquals(cab.attempt, 1);
  assertEquals(cab.escritores, [
    { runId: 777, attempt: 1, desde: "2026-12-01T10:00:00.000Z" },
  ]);
});

Deno.test("a pasta do artefato vem de FROTA_PASTA_DO_ARTEFATO quando o YAML a passa", async () => {
  const outra = path.join(
    Deno.makeTempDirSync({ prefix: "frota-p3-art-" }),
    "meu-artefato",
  );
  const m = montarP3({ envExtra: { FROTA_PASTA_DO_ARTEFATO: outra } });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.artefato.pasta, outra);
  assert(existe(path.join(outra, "manifesto.json")));
  assert(!existe(m.pastaArt));
});

Deno.test("a trava do diário já foi solta e o transporte encerrado quando o artefato é montado (a cópia vem depois de encerrar)", async () => {
  const m = montarP3({ preparar: encherATrabalho });
  let travaViva = null;
  const gravar = m.deps.gravarManifesto;
  m.deps.gravarManifesto = (...a) => {
    travaViva = m.estado.diarioAberto;
    return gravar(...a);
  };
  await executarFrotaNoJob(m.env, m.deps);
  assertEquals(travaViva, false);
  emOrdem(m.log, [
    "transporte.encerrar",
    "diario.fechar#2",
    "livro.encerrar",
    "gravarManifesto",
  ]);
});

Deno.test("recusa na entrada ou na pré-checagem (código 2, semArtefato): nenhum manifesto, nenhuma pasta de artefato, nenhum resumo", async () => {
  const m = montarP3({ envExtra: { FROTA_SHA: "curto" } });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 2);
  assertEquals(r.semArtefato, true);
  assert(!m.log.includes("gravarManifesto"));
  assert(!m.log.includes("gravarResumo"));
  assert(!existe(m.pastaArt));
  // a recusa da parte 2 (restauração) idem
  const p2 = montarP3({
    troca: {
      restaurarParaOJob: async () => ({
        estado: "RECUSA",
        motivo: "OUTRO_FROTA_ATIVO",
      }),
    },
  });
  const r2 = await executarFrotaNoJob(p2.env, p2.deps);
  assertEquals(r2.codigo, 2);
  assertEquals(r2.semArtefato, true);
  assert(!p2.log.includes("gravarManifesto"));
  assert(!existe(p2.pastaArt));
});

Deno.test("a frota que LANÇA (código 3): o artefato é montado do disco, o refresco NÃO roda e há resumo mínimo", async () => {
  const m = montarP3({
    preparar: encherATrabalho,
    atualizarFrotaImpl: async () => {
      throw new Error(`MARCA-ECO ${TOKEN_GH}`);
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 3);
  assertEquals(r.semArtefato, false);
  assert(!m.log.includes("refrescarFichas"));
  assertEquals(listaRec(m.pastaArt), [
    "diario.json",
    "livro.json",
    "logs/4503599627370501.log",
    "manifesto.json",
  ]);
  assert(existe(path.join(m.pasta, "resumo.md")));
  assertStringIncludes(resumoMd(m), "3");
  assert(!JSON.stringify(r).includes(TOKEN_GH));
  assert(!resumoMd(m).includes(TOKEN_GH));
  emOrdem(m.log, ["livro.encerrar", "gravarManifesto"]);
});

Deno.test("diario.json que é PASTA (ou outra coisa estranha) no lugar do arquivo: o artefato é recusado, saída 3, e o resumo sai", async () => {
  const m = montarP3({
    preparar: (pasta) => fsReal.mkdirSync(path.join(pasta, "diario.json")),
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.codigo, 3);
  assertEquals(r.artefato.gravado, false);
  assert(!existe(path.join(m.pastaArt, "manifesto.json")));
  assert(existe(path.join(m.pasta, "resumo.md")));
});

Deno.test("link simbólico no lugar do livro.json: recusado (o link continua link, nunca é seguido)", async () => {
  const m = montarP3({
    preparar: (pasta) => {
      const alvo = path.join(pasta, "..", "alvo-externo.json");
      fsReal.writeFileSync(alvo, '{"segredo":"x"}\n');
      try {
        fsReal.symlinkSync(alvo, path.join(pasta, "livro.json"));
      } catch {
        // sem permissão de link neste Windows: o caso vira inofensivo (não há link)
      }
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  const copiado = path.join(m.pastaArt, "livro.json");
  if (existe(copiado)) {
    assert(
      fsReal.lstatSync(copiado).isSymbolicLink() === false ||
        r.artefato.gravado === false,
      "o link tem de ser recusado, nunca virar arquivo comum",
    );
    assert(
      !(
        fsReal.lstatSync(copiado).isFile() &&
        lerTexto(copiado).includes("segredo")
      ),
      "o conteúdo do alvo do link foi copiado",
    );
  }
  assertEquals(typeof r.codigo, "number");
});

Deno.test("pasta do artefato inválida (relativa, dentro da pasta de trabalho, não vazia): artefato recusado e saída 3, nunca apaga nada", async () => {
  for (const muda of [
    () => ({ FROTA_PASTA_DO_ARTEFATO: "relativa/artefato" }),
    (m) => ({ FROTA_PASTA_DO_ARTEFATO: path.join(m.pasta, "dentro") }),
    (m) => ({ FROTA_PASTA_DO_ARTEFATO: m.pasta }),
  ]) {
    const m = montarP3();
    m.env = { ...m.env, ...muda(m) };
    const r = await executarFrotaNoJob(m.env, m.deps);
    assertEquals(r.ok, true);
    assertEquals(r.codigo, 3);
    assertEquals(r.artefato.gravado, false);
    assert(!m.log.includes("gravarManifesto"));
  }
  const m = montarP3();
  fsReal.mkdirSync(m.pastaArt, { recursive: true });
  fsReal.writeFileSync(path.join(m.pastaArt, "sobra.txt"), "x");
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  assert(existe(path.join(m.pastaArt, "sobra.txt")), "nada foi apagado");
});

Deno.test("gravarManifesto que lança: saída 3, o resumo já saiu, sem eco da mensagem", async () => {
  const m = montarP3({
    troca: {
      gravarManifesto: () => {
        throw new Error(`MARCA-MANIFESTO ${TOKEN_GH}`);
      },
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  assertEquals(r.artefato.gravado, false);
  assert(!JSON.stringify(r).includes("MARCA-MANIFESTO"));
  emOrdem(m.log, ["gravarResumo", "gravarManifesto"]);
});

// ================================================ A GUARDA DO CÓDIGO 3

Deno.test("diario.pendentes() que lança DEPOIS da frota: código 3 com artefato (antes saía 2 sem artefato com lojas já tocadas)", async () => {
  const m = montarP3({ pendentes: new Error("diário quebrou") });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 3);
  assertEquals(r.etapa, "FROTA");
  assertEquals(r.semArtefato, false);
  assert(m.log.includes("gravarManifesto"));
  assert(m.log.includes("livro.encerrar"));
});

Deno.test("o trecho final (lojas de fora com forma torta) que lança: código 3 com artefato", async () => {
  const m = montarP3({
    troca: {
      montarEnsaioDoJob: ({ inventario }) => ({
        ensaio: {
          codigo: 0,
          bloqueios: [],
          lojas: [
            inventario.canario,
            ...inventario.lojas.map((l) => l.ref),
          ].map((ref) => ({ ref, shasServidos: [SHA_ANTERIOR] })),
          lojasForaDoAr: [],
        },
        chavesPublicas: new Map(),
        lojasDeFora: [null],
      }),
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, false);
  assertEquals(r.codigo, 3);
  assertEquals(r.semArtefato, false);
});

Deno.test("resultado da frota com um getter que lança (limparProfundo estoura): código 3 com artefato", async () => {
  const m = montarP3({
    atualizarFrotaImpl: async (p) => {
      const r = await atualizarFrota(p);
      Object.defineProperty(r, "bomba", {
        enumerable: true,
        get() {
          throw new Error("bomba");
        },
      });
      return r;
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  assertEquals(r.semArtefato, false);
});

// ============================================================ O LIVRO

Deno.test("apply EM ANDAMENTO no livro depois de encerrar (INCERTO): código 3", async () => {
  const m = montarP3({
    runsDoLivro: [
      { databaseId: 2 ** 52 + 9, status: "in_progress", conclusion: "" },
    ],
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(r.codigo, 3);
  assertEquals(r.livro.emAndamento.length >= 1, true);
  assertStringIncludes(resumoMd(m), "INCERTO");
});

Deno.test("o transporte devolve apply morto pelo encerrar: código 3", async () => {
  const m = montarP3({ aplicarEmAndamento: [2 ** 52 + 3] });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  assertEquals(r.livro.aplicarEmAndamento, [2 ** 52 + 3]);
});

Deno.test("livro que recusa ler (segredo no log, índice ilegível): código 3, nunca 0, sem eco", async () => {
  const m = montarP3();
  m.livro.listarRuns = async () => {
    throw Object.assign(new Error(`LIVRO_ILEGIVEL ${TOKEN_GH}`), {
      codigo: "LIVRO_ILEGIVEL",
    });
  };
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 3);
  assert(!JSON.stringify(r).includes(TOKEN_GH));
});

Deno.test("livro limpo (só runs concluídos): nada muda e a saída é 0", async () => {
  const m = montarP3({
    runsDoLivro: [
      { databaseId: 2 ** 52 + 9, status: "completed", conclusion: "success" },
    ],
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 0);
  assertEquals(r.livro.emAndamento, []);
});

// ====================================================== O RETORNO

Deno.test("o retorno é dado simples: sobrevive a JSON.stringify/parse igual, sem Map, Set ou Date, e leva o que tem de levar", async () => {
  const m = montarP3({
    lojasDeFora: [{ ref: DOIS, alvo: "x", motivo: "sem chave" }],
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(JSON.parse(JSON.stringify(r)), r);
  const andar = (v, caminho = "r") => {
    assert(!(v instanceof Map), `Map em ${caminho}`);
    assert(!(v instanceof Set), `Set em ${caminho}`);
    assert(!(v instanceof Date), `Date em ${caminho}`);
    if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) andar(x, `${caminho}.${k}`);
  };
  andar(r);
  assertEquals(r.lojasDeFora.length, 1);
  assertEquals(r.lojasDeFora[0].ref, DOIS);
  assertEquals(r.ensaio.lojasDeFora.length, 1);
  assert(Array.isArray(r.linhasDoLog) && r.linhasDoLog.length >= 1);
  assert(r.linhasDoLog.every((l) => l.startsWith("FROTA ")));
});

Deno.test("Map, Set e Date que entram pelo ensaio saem como dado simples (JSON igual, sem instância especial)", async () => {
  const m = montarP3();
  const ensaioOriginal = m.deps.montarEnsaioDoJob;
  m.deps.montarEnsaioDoJob = (p) => {
    const r = ensaioOriginal(p);
    return {
      ...r,
      ensaio: {
        ...r.ensaio,
        vistas: new Map([["a", 1]]),
        conjunto: new Set([1, 2]),
        quando: new Date(0),
      },
    };
  };
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.ok, true);
  assertEquals(JSON.parse(JSON.stringify(r)), r);
  const andar = (v, caminho = "r") => {
    assert(!(v instanceof Map), `Map em ${caminho}`);
    assert(!(v instanceof Set), `Set em ${caminho}`);
    assert(!(v instanceof Date), `Date em ${caminho}`);
    if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) andar(x, `${caminho}.${k}`);
  };
  andar(r);
  assertEquals(r.ensaio.ensaio.vistas, { a: 1 });
  assertEquals(r.ensaio.ensaio.conjunto, [1, 2]);
  assertEquals(r.ensaio.ensaio.quando, "1970-01-01T00:00:00.000Z");
});

Deno.test("o segredo que cai num campo de CÓDIGO (ref, canário) também não chega ao resumo (a varredura final)", () => {
  const d = dadosGrandes();
  const segredo = "segredoquepareceref1234";
  d.lojas[0].ref = segredo;
  d.canario = segredo;
  const md = montarResumoMd(d, { segredos: [segredo] });
  assert(!md.includes(segredo), "o segredo apareceu no resumo");
  assertStringIncludes(md, "Frota das lojas");
});

Deno.test("abrirParte2 sozinha não faz o fim: sem resumo, sem manifesto; quem chama é dono do encerrar", async () => {
  const m = montarP3();
  const pre = await preChecarFrotaNoJob(m.env, m.deps);
  const aberta = await abrirParte2(pre, m.env, m.deps);
  assertEquals(aberta.resultado.ok, true);
  assert(
    m.log.includes("refrescarFichas"),
    "o refresco é do 'depois da frota'",
  );
  assert(!m.log.includes("transporte.encerrar"));
  assert(!m.log.includes("gravarResumo"));
  await aberta.encerrar();
});

// ==================================================== PONTA A PONTA

/** O job com livro, diário, frota, resumo e manifesto DE VERDADE; transporte e loja falsos. */
function jobDePontaAPonta({
  refs = [UM, DOIS],
  emVoo = "1",
  rel = relogioFalso(),
  lojaStub,
  refresco = refrescoNeutro,
} = {}) {
  const runner = Deno.makeTempDirSync({
    prefix: `frota-p3-e2e-${++CONTADOR}-`,
  });
  const pasta = path.join(runner, "frota");
  const m0 = mundo(refs);
  let livro = null;
  const env = envBom(runner, {
    FROTA_EM_VOO: emVoo,
    GITHUB_STEP_SUMMARY: path.join(runner, "step.md"),
  });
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
        executarArquivo: async () => ({ stdout: listaDaOrg(refs) }),
      }),
    rodarGh: async () => "[]",
    relogio: rel,
    restaurarParaOJob: async ({ destino, relogio }) => {
      fsReal.mkdirSync(destino, { recursive: true });
      livro = criarLivro({
        caminho: path.join(destino, "livro.json"),
        relogio,
      });
      livro.registrarEscritor({ runId: RUN_ID, attempt: 1 });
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
    },
    dependenciasDoJob: () => ({
      nome: "portao",
      politica: {},
      canais: { validadeDaEvidenciaHoras: 6 },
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
    }),
    criarTransporte: () => ({
      api: async () => ({ status: 200, headers: new Map(), corpo: {} }),
      lerRun: async () => ({}),
      encerrar: async () => ({ cancelados: [], aplicarEmAndamento: [] }),
      emAndamento: () => 0,
    }),
    provarCanario: async () => PROVA_OK,
    contextoDaRelease: async () => ({
      funcoesDoSha: ["x-function"],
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
      chavesPublicas: new Map(),
      lojasDeFora: [],
    }),
    atualizarLoja: async (p) => {
      const { loja, diario } = p;
      const inputs = {
        consulta: "c-fixture",
        projeto: `proj-${loja.ref}`,
        expected_sha: SHA,
      };
      const wf = "conferir-banco-da-loja.yml";
      const id = diario.anotarDisparo(loja.ref, {
        etapa: "conferir",
        consulta: "c-fixture",
        disparo: { workflow: wf, ref: RAMO_CURTO, inputs },
      });
      const run = livro.registrar({
        workflow: wf,
        displayTitle: tituloDoRun(wf, inputs),
        headSha: SHA,
        inputs,
      });
      diario.anotarRun(id, run.databaseId);
      livro.concluir(run.databaseId, {
        conclusion: "success",
        log: "VEREDITO ok\n",
      });
      diario.anotarFim(id, { estado: "SUCESSO" });
      return lojaStub
        ? lojaStub(loja.ref, rel)
        : { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
    refrescarFichas: refresco,
  };
  return {
    env,
    deps,
    runner,
    pasta,
    pastaArt: path.join(runner, "frota-artefato"),
    rel,
  };
}

Deno.test("PONTA A PONTA: 2 lojas PRONTA, diário e livro de verdade, resumo, artefato válido pelo leitor único do manifesto, saída 0", async () => {
  const j = jobDePontaAPonta();
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 500));
  assertEquals(r.codigo, 0);
  assertEquals(r.estado, "PRONTA");
  assertEquals(r.semArtefato, false);
  const nomes = listaRec(j.pastaArt);
  assertEquals(nomes.includes("diario.json"), true);
  assertEquals(nomes.includes("livro.json"), true);
  assertEquals(nomes.includes("manifesto.json"), true);
  assertEquals(nomes.filter((n) => n.startsWith("logs/")).length, 2);
  assertEquals(
    nomes.filter(
      (n) =>
        !["diario.json", "livro.json", "manifesto.json"].includes(n) &&
        !n.startsWith("logs/"),
    ),
    [],
  );
  const man = lerManifesto(path.join(j.pastaArt, "manifesto.json"), {
    sha: SHA,
    runId: RUN_ID,
  });
  assertEquals(
    man.escritores.map((e) => e.runId),
    [RUN_ID],
  );
  const diario = JSON.parse(lerTexto(path.join(j.pastaArt, "diario.json")));
  assertEquals(Object.keys(diario.lojas).sort(), [UM, DOIS]);
  assert(!existe(path.join(j.pastaArt, "trava.json")));
  assert(!existe(path.join(j.pasta, "trava.json")), "a trava foi solta");
  assertStringIncludes(lerTexto(path.join(j.pasta, "resumo.md")), "PRONTA");
  assertStringIncludes(lerTexto(path.join(j.runner, "step.md")), "PRONTA");
});

Deno.test("PONTA A PONTA: a janela fecha no meio (relógio): a loja que não abriu fica NAO_ABERTA SEM disparo no diário, saída 1, artefato válido", async () => {
  const rel = relogioFalso();
  const j = jobDePontaAPonta({
    rel,
    lojaStub: (ref) => {
      if (ref === UM) rel.t += 271 * MIN;
      return { estado: "PRONTA", ref, passos: [] };
    },
  });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 500));
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(lojaDe(r, DOIS).estado, "NAO_ABERTA");
  const diario = JSON.parse(lerTexto(path.join(j.pastaArt, "diario.json")));
  assertEquals(
    Object.keys(diario.lojas),
    [UM],
    "a loja que não abriu não deixa disparo",
  );
  lerManifesto(path.join(j.pastaArt, "manifesto.json"), {
    sha: SHA,
    runId: RUN_ID,
  });
  const md = lerTexto(path.join(j.pasta, "resumo.md"));
  assertStringIncludes(md, DOIS);
  assertStringIncludes(md, "NAO_ABERTA");
  assert(md.indexOf(DOIS) < md.indexOf(UM), "NAO_ABERTA vem antes das PRONTA");
});

Deno.test("PONTA A PONTA: o refresco que rebaixa chega ao resumo e ao código, e o artefato continua válido", async () => {
  const j = jobDePontaAPonta({
    refresco: async ({ lojas }) => ({
      ...(await refrescoNeutro({ lojas })),
      estado: "FROTA_DIVIDIDA",
      codigo: 1,
      lojas: lojas.map((l) =>
        l.ref === UM
          ? {
              ...l,
              estado: "PARADA",
              motivo: "REFRESCO_NEGATIVO",
              detalhe: "ficha refeita NEGATIVA",
            }
          : l,
      ),
    }),
  });
  const r = await executarFrotaNoJob(j.env, j.deps);
  assertEquals(r.codigo, 1);
  assertEquals(lojaDe(r, UM).motivo, "REFRESCO_NEGATIVO");
  const md = lerTexto(path.join(j.pasta, "resumo.md"));
  assertStringIncludes(md, "ficha refeita NEGATIVA");
  lerManifesto(path.join(j.pastaArt, "manifesto.json"), {
    sha: SHA,
    runId: RUN_ID,
  });
  const man = JSON.parse(lerTexto(path.join(j.pastaArt, "manifesto.json")));
  const arq = lerTexto(path.join(j.pastaArt, "diario.json"));
  assert(arq.length > 0 && man.arquivos["diario.json"].bytes === arq.length);
});

// o código de saída é um inteiro entre 0 e 4 (o 5 é só da varredura)
Deno.test("o código de saída é sempre um inteiro de 0 a 4 (o 5 é só do --varrer)", async () => {
  for (const o of [
    {},
    { pendentes: [{ id: `${UM}#1`, loja: UM, oQueFazer: "RESOLVER" }] },
    { refresco: async () => null },
  ]) {
    const m = montarP3(o);
    const r = await executarFrotaNoJob(m.env, m.deps);
    assert(Number.isInteger(r.codigo) && r.codigo >= 0 && r.codigo <= 4);
  }
});

// ------------------------------------------------- as conferências do resolver no resumo (T12)

/** Dados pequenos de resumo (sem rodar o job): o resumo antigo, sem o campo `conferencias`. */
function dadosPequenos() {
  const d = dadosGrandes();
  return { ...d, lojas: d.lojas.slice(0, 6) };
}
const LINHA_DAS_CONFERENCIAS = (n, m) =>
  `Conferências: ${n} disparadas, ${m} reaproveitadas`;

Deno.test("conferências: sem o campo, ou com 0 e 0, o resumo.md é BYTE A BYTE o antigo", () => {
  const antigo = montarResumoMd(dadosPequenos());
  assertEquals(
    montarResumoMd({
      ...dadosPequenos(),
      conferencias: { disparadas: 0, reaproveitadas: 0 },
    }),
    antigo,
  );
  assertEquals(
    montarResumoMd({ ...dadosPequenos(), conferencias: undefined }),
    antigo,
  );
  assertEquals(
    montarResumoMd({ ...dadosPequenos(), conferencias: null }),
    antigo,
  );
  assert(!antigo.includes("Conferências"));
});

Deno.test("conferências: com números, UMA linha curta junto da contagem das lojas, e só ela muda", () => {
  const antigo = montarResumoMd(dadosPequenos());
  const novo = montarResumoMd({
    ...dadosPequenos(),
    conferencias: { disparadas: 3, reaproveitadas: 2 },
  });
  const linha = LINHA_DAS_CONFERENCIAS(3, 2);
  assertEquals(novo.split(linha).length, 2, "a linha aparece UMA vez");
  // tirada a linha (e a linha em branco que a segue), sobra exatamente o resumo antigo
  assertEquals(novo.replace(`${linha}\n\n`, ""), antigo);
  // na seção de estado: depois da contagem das lojas e antes de qualquer seção "##"
  const iLinha = novo.indexOf(linha);
  assert(novo.indexOf("Lojas: ") < iLinha);
  assert(iLinha < novo.indexOf("##"));
  // só reaproveitadas, ou só disparadas, também aparece (a soma é o que decide)
  assertStringIncludes(
    montarResumoMd({
      ...dadosPequenos(),
      conferencias: { disparadas: 0, reaproveitadas: 4 },
    }),
    LINHA_DAS_CONFERENCIAS(0, 4),
  );
});

Deno.test("conferências: valor torto (texto, negativo, fracionário, NaN, infinito) não entra no resumo.md: vale como ausente", () => {
  const antigo = montarResumoMd(dadosPequenos());
  for (const torto of [
    { disparadas: "3", reaproveitadas: "2" },
    { disparadas: -1, reaproveitadas: 0 },
    { disparadas: 1.5, reaproveitadas: 0 },
    { disparadas: Number.NaN, reaproveitadas: Number.NaN },
    { disparadas: Number.POSITIVE_INFINITY, reaproveitadas: 0 },
    { disparadas: "**x**\n# sequestro", reaproveitadas: 1e21 },
    "texto",
    [],
  ])
    assertEquals(
      montarResumoMd({ ...dadosPequenos(), conferencias: torto }),
      antigo,
      JSON.stringify(torto),
    );
});

Deno.test("conferências, de ponta a ponta: o que o resolver contou chega ao resumo.md e ao resumo.json (campos numéricos)", async () => {
  const m = montarP3({
    troca: {
      resolverAppliesIncertos: async () => ({
        resolvidos: [],
        parados: [],
        fechadosNoLivro: [],
        ignorados: [],
        conferirsDisparados: 4,
        conferirsReaproveitados: 1,
      }),
    },
  });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 0);
  assertStringIncludes(resumoMd(m), LINHA_DAS_CONFERENCIAS(4, 1));
  assertStringIncludes(m.passoTexto.join(""), LINHA_DAS_CONFERENCIAS(4, 1));
  const json = JSON.parse(lerTexto(path.join(m.pasta, "resumo.json")));
  assertEquals(json.conferirsDisparados, 4);
  assertEquals(json.conferirsReaproveitados, 1);
});

Deno.test("conferências, de ponta a ponta: resolver que não contou (campos ausentes) = 0 e 0 no resumo.json, e nenhuma linha no resumo.md", async () => {
  const m = montarP3();
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, 0);
  assert(!resumoMd(m).includes("Conferências"));
  const json = JSON.parse(lerTexto(path.join(m.pasta, "resumo.json")));
  assertEquals(json.conferirsDisparados, 0);
  assertEquals(json.conferirsReaproveitados, 0);
  assertEquals(typeof json.conferirsDisparados, "number");
});

Deno.test("conferências: campo torto vindo do resolver vira 0 no resumo.json (nunca texto)", async () => {
  const m = montarP3({
    troca: {
      resolverAppliesIncertos: async () => ({
        resolvidos: [],
        parados: [],
        fechadosNoLivro: [],
        ignorados: [],
        conferirsDisparados: "muitos",
        conferirsReaproveitados: -3,
      }),
    },
  });
  await executarFrotaNoJob(m.env, m.deps);
  const json = JSON.parse(lerTexto(path.join(m.pasta, "resumo.json")));
  assertEquals(json.conferirsDisparados, 0);
  assertEquals(json.conferirsReaproveitados, 0);
  assert(!resumoMd(m).includes("Conferências"));
});

// ------------------------------------- o job parou pelo teto de conferir: o resumo diz que e de proposito (T12-6)

const FRASE_DO_TETO =
  "O job fez 15 pedidos de conferência e parou de propósito (limite de segurança). Rode de novo: ele continua de onde parou.";
const PARADO_PELO_TETO = {
  id: `${UM}#1`,
  loja: UM,
  porque: "TETO_DE_CONFERIR_DO_JOB",
  detalhe: "já saíram 15 conferir neste job (o teto)",
};
const resolverComParados = (parados) => ({
  resolverAppliesIncertos: async () => ({
    resolvidos: [],
    parados,
    fechadosNoLivro: [],
    ignorados: [],
    conferirsDisparados: 15,
    conferirsReaproveitados: 0,
  }),
});

Deno.test("teto de conferir: com a marca ligada, UMA frase fixa entra na seção de estado e só ela muda; sem a marca (ou torta), o resumo.md é BYTE A BYTE o antigo", () => {
  const antigo = montarResumoMd(dadosPequenos());
  const novo = montarResumoMd({
    ...dadosPequenos(),
    parouPeloTetoDeConferir: true,
  });
  assertEquals(novo.split(FRASE_DO_TETO).length, 2, "a frase aparece UMA vez");
  assertEquals(
    novo.replace(
      `${FRASE_DO_TETO}

`,
      "",
    ),
    antigo,
  );
  assert(novo.indexOf("Lojas: ") < novo.indexOf(FRASE_DO_TETO));
  assert(novo.indexOf(FRASE_DO_TETO) < novo.indexOf("##"));
  // só `true` liga: nada que apenas pareça verdadeiro conta
  for (const torto of [false, undefined, null, "true", 1, {}, []])
    assertEquals(
      montarResumoMd({ ...dadosPequenos(), parouPeloTetoDeConferir: torto }),
      antigo,
      JSON.stringify(torto),
    );
});

Deno.test("teto de conferir, de ponta a ponta: parado pelo teto = a frase no resumo.md e no resumo do passo, e o código de saída NÃO muda", async () => {
  const controle = montarP3({ troca: resolverComParados([]) });
  const rc = await executarFrotaNoJob(controle.env, controle.deps);
  const m = montarP3({ troca: resolverComParados([PARADO_PELO_TETO]) });
  const r = await executarFrotaNoJob(m.env, m.deps);
  assertEquals(r.codigo, rc.codigo, "o teto não rebaixa nem sobe o código");
  assertEquals(r.estado, rc.estado);
  assertStringIncludes(resumoMd(m), FRASE_DO_TETO);
  assertStringIncludes(m.passoTexto.join(""), FRASE_DO_TETO);
  assert(!resumoMd(controle).includes("parou de propósito"));
});

Deno.test("teto de conferir: só o motivo TETO_DE_CONFERIR_DO_JOB liga a frase; outro motivo, lista vazia, ausente ou entrada torta não", async () => {
  for (const parados of [
    [{ id: `${UM}#1`, loja: UM, porque: "OUTRO_MOTIVO", detalhe: null }],
    [{ id: `${UM}#1`, loja: UM, porque: "teto_de_conferir_do_job" }],
    [],
    undefined,
    "TETO_DE_CONFERIR_DO_JOB",
    [null, 3, "x", { porque: { toString: () => "TETO_DE_CONFERIR_DO_JOB" } }],
  ]) {
    const m = montarP3({ troca: resolverComParados(parados) });
    await executarFrotaNoJob(m.env, m.deps);
    assert(
      !resumoMd(m).includes("parou de propósito"),
      JSON.stringify(parados),
    );
  }
  // uma entrada torta ao lado de uma certa não esconde a certa
  const m = montarP3({
    troca: resolverComParados([null, PARADO_PELO_TETO]),
  });
  await executarFrotaNoJob(m.env, m.deps);
  assertStringIncludes(resumoMd(m), FRASE_DO_TETO);
});

void gravarManifesto;
void abrirDiario;
