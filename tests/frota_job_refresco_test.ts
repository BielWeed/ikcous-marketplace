// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são refs e nomes de arquivo constantes do próprio arquivo. */
/**
 * scripts/frota/orquestrador/job/refresco.mjs — o refresco final do job da
 * frota (E2 T6u, SPEC-T6-FROTA-NO-JOB-01-12 com o REDESENHO B1).
 *
 * O QUE ESTES TESTES MEDEM, num GitHub, num transporte e num banco de mentira
 * (relógio falso, nenhum processo, nenhuma rede, nenhum gh):
 *  - loja PRONTA cuja ficha "a" tem MAIS de 3 h ganha 1 conferir por lote
 *    vencido (só leitura); ficha de 3 h ou menos, nenhum; loja que não é PRONTA
 *    (ou é o canário) nem é lida;
 *  - a loja só continua PRONTA se a ficha refeita voltar POSITIVA e for a do
 *    run que o refresco disparou. Refresco NEGATIVO, run que falha, INCERTO,
 *    dispatch recusado, leitura que falha, ficha que já estava NEGATIVA ou
 *    ledger sem versão = PARADA com motivo REFRESCO_NEGATIVO (e o código de
 *    saída não é 0);
 *  - prazo (B1): depois dos 300 min nada novo sai; ficha vencida que o refresco
 *    não alcançou (prazo, orçamento da API, limite do GitHub) NÃO é PRONTA
 *    (REFRESCO_NAO_ALCANCOU), o código de saída não é 0 e o resumo lista as
 *    lojas; nenhuma espera passa do prazo de FIM (315 min);
 *  - NUNCA `aplicar` nem `gravar_ledger`: o `api` do transporte é um espião, e
 *    todo POST de todo teste é conferido (só `conferir-banco-da-loja.yml`, só
 *    consulta/projeto/expected_sha);
 *  - gh só pelo embrulho: o refresco não importa nem chama gh/spawn/fetch
 *    (varredura do código) e nunca usa o `deps.rodarGh`/`deps.api` direto;
 *  - nada de token no retorno.
 */
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { dependenciasDoJob } from "../scripts/frota/orquestrador/job/deps-do-job.mjs";
import { PRAZO_DE_FIM_MS } from "../scripts/frota/orquestrador/job/janela.mjs";
import {
  COMECO_MAXIMO_DO_REFRESCO_MS,
  CONCORRENCIA_LEITURA_REFRESCO,
  EM_VOO_MAXIMO,
  EM_VOO_PADRAO,
  IDADE_MAXIMA_DA_FICHA_MS,
  MOTIVO_REFRESCO_NAO_ALCANCOU,
  MOTIVO_REFRESCO_NEGATIVO,
  WORKFLOW_DO_REFRESCO,
  disparoEhSoLeitura,
  refrescarFichas,
} from "../scripts/frota/orquestrador/job/refresco.mjs";
import {
  criarOrcamentoDaApi,
  criarRitmoDoTransporte,
} from "../scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs";
import {
  ARQUIVO_DO_LIVRO,
  criarLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import { contextoDaRelease } from "../scripts/frota/publicar-release.mjs";

const MIN = 60_000;
const HORA = 3_600_000;
/** O início do processo do job (inicioMs). */
const T0 = Date.parse("2026-12-01T12:00:00Z");
const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const TOPO = "3".repeat(40);
const RAMO = "claude/release-teste";
const V0 = "20260101000000";
const ARQ0 = `${V0}_base.sql`;
// inventado: o formato é o de um token, mas nenhum vale em lugar nenhum
const TOKEN = "token-da-org-inventado-0123456789";

const LOTES = [
  {
    a: "901a-conferir-o-algo-aplicado",
    b: "901b-antes-o-algo-ausente",
    versao: "20269010000000",
    arquivo: "20269010000000_algo.sql",
  },
  {
    a: "902a-conferir-o-outro-aplicado",
    b: "902b-antes-o-outro-ausente",
    versao: "20269020000000",
    arquivo: "20269020000000_outro.sql",
  },
];

/** Refs de 20 letras, inventados (o repositório é público). */
const letra = (i) => String.fromCharCode(97 + i).repeat(20);
const lojaN = (i, projetoComum) => {
  const projeto = projetoComum ?? `loja-${i}`;
  return {
    ref: letra(i),
    projeto,
    apelido: `Loja ${i}`,
    titulo: `Loja ${i}`,
    canario: false,
    canal: {
      nome: `Loja ${i}`,
      migrations: projeto,
      functions: projeto,
      functionsPublicaveis: [],
    },
  };
};

function relogioFalso(t0) {
  let t = t0;
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      t += ms;
    },
    andar: (ms) => {
      t += ms;
    },
  };
}

const iso = (t) => new Date(t).toISOString();
const resp = (status, corpo, headers = new Map()) => ({
  status,
  headers,
  corpo,
});

/**
 * O GitHub, o transporte e o banco das lojas de mentira. `op`:
 *   n                   quantas lojas (padrão 1)
 *   lotes               os lotes da release (padrão: o primeiro)
 *   projetoCompartilhado  todas as lojas no mesmo projeto (mesmo disparo)
 *   inicioApos          o relógio de agora, depois do início do processo (60 min)
 *   idade               (indice, consulta) → idade da ficha "a" em ms, ou null
 *                       (sem ficha); um número vale para todas (padrão 4 h)
 *   fichaNegativa       (indice, consulta) → a ficha pronta já diz ok_false
 *   bancoMudou          (indice) → consultas cujos objetos SUMIRAM depois da ficha
 *   ledgerSem           (indice) → versão que SUMIU do ledger
 *   estados             estado de cada loja na frota (padrão PRONTA)
 *   canarios            índices das lojas marcadas canário
 *   duracaoMs           quanto o run leva (30 s)
 *   nuncaTermina        o run nunca termina
 *   falhaConferir       (consulta, projeto) → o run termina failure
 *   aoPostar            (workflow, corpo) → resposta HTTP no lugar do dispatch
 *   alheioDepois        um conferir de FORA, mais novo, aparece quando o nosso termina
 *   migrationListFalha  (ref) → a leitura do ledger lança
 *   semVeredito         (consulta) → o conferir do refresco termina verde mas o log não traz
 *                       o VEREDITO (a releitura vê a ficha SEM_EVIDENCIA)
 *   migrationSemLote    nome de uma migration da release que NENHUM lote declara (o banco
 *                       nunca fica pronto: BANCO_NAO_PRONTO da loja.mjs)
 */
function mundo(op = {}) {
  const lotes = op.lotes ?? [LOTES[0]];
  const n = op.n ?? 1;
  const relogio = relogioFalso(T0 + (op.inicioApos ?? 60 * MIN));
  const lojas = Array.from({ length: n }, (_, i) =>
    lojaN(i, op.projetoCompartilhado),
  );
  const banco = new Map(
    lojas.map((l) => [
      l.ref,
      {
        ledger: new Set([V0, ...lotes.map((x) => x.versao)]),
        objetos: new Set(lotes.map((x) => x.a)),
      },
    ]),
  );
  const refDoProjeto = new Map();
  for (const l of lojas)
    if (!refDoProjeto.has(l.projeto)) refDoProjeto.set(l.projeto, l.ref);
  const runs = [];
  const posts = [];
  const violacoes = [];
  const ghDireto = [];
  const leiturasDoLedger = [];
  let proximo = 5000;

  const tituloDe = (inputs) =>
    `conferir ${inputs.consulta} em ${inputs.projeto}`;
  const verediton = (consulta, ref, sha, okFalse) =>
    `passo\nVEREDITO-CONSULTA consulta=${consulta} ref=${ref} sha=${sha} linhas=5 ok_false=${okFalse} ok_nao_booleano=0\n`;
  /** Um conferir que já terminou (a ficha de antes do refresco). */
  const criarRunFeito = (inputs, inicio, okFalse) => {
    const ref = refDoProjeto.get(inputs.projeto);
    const run = {
      databaseId: proximo++,
      workflow: WORKFLOW_DO_REFRESCO,
      ref: RAMO,
      inputs: { ...inputs },
      displayTitle: tituloDe(inputs),
      headSha: inputs.expected_sha,
      inicio,
      createdAt: iso(inicio),
      updatedAt: iso(inicio + 20_000),
      status: "completed",
      conclusion: "success",
      log: verediton(inputs.consulta, ref, inputs.expected_sha, okFalse),
      deFora: true,
    };
    runs.push(run);
    return run;
  };
  const idadeDe = (i, consulta) => {
    if (typeof op.idade === "function") return op.idade(i, consulta);
    return op.idade ?? 4 * HORA;
  };
  // as fichas "a" de antes: uma por (projeto, lote), da 1ª loja do projeto
  lojas.forEach((l, i) => {
    if (refDoProjeto.get(l.projeto) !== l.ref) return;
    for (const lote of lotes) {
      const idade = idadeDe(i, lote.a);
      if (idade === null) continue;
      criarRunFeito(
        {
          consulta: lote.a,
          projeto: l.projeto,
          expected_sha: TOPO,
        },
        relogio.agora() - idade,
        op.fichaNegativa?.(i, lote.a) ? 3 : 0,
      );
    }
  });
  // o que mudou no banco DEPOIS das fichas
  lojas.forEach((l, i) => {
    for (const c of op.bancoMudou?.(i) ?? [])
      banco.get(l.ref).objetos.delete(c);
    const v = op.ledgerSem?.(i);
    if (v) banco.get(l.ref).ledger.delete(v);
  });

  const terminar = (run) => {
    run.status = "completed";
    run.updatedAt = iso(relogio.agora());
    const ref = refDoProjeto.get(run.inputs.projeto);
    const c = run.inputs.consulta;
    const lote = lotes.find((x) => x.a === c || x.b === c);
    const presente = banco.get(ref)?.objetos.has(lote?.a);
    run.log = op.semVeredito?.(c)
      ? "passo\n"
      : verediton(c, ref, run.headSha, presente ? 0 : 3);
    run.conclusion = op.falhaConferir?.(c, run.inputs.projeto)
      ? "failure"
      : "success";
    if (op.alheioDepois) {
      const outro = criarRunFeito(
        { ...run.inputs },
        run.inicio + 1000,
        presente ? 0 : 3,
      );
      outro.deFora = true;
    }
  };
  const avancar = () => {
    for (const r of [...runs])
      if (
        !r.deFora &&
        r.status !== "completed" &&
        !op.nuncaTermina &&
        relogio.agora() >= r.inicio + (op.duracaoMs ?? 30_000)
      )
        terminar(r);
  };
  const api = async ({ metodo, caminho, corpo }) => {
    avancar();
    const m =
      /^repos\/BielWeed\/ikcous-marketplace\/actions\/workflows\/([^/]+)\/dispatches$/.exec(
        caminho,
      );
    if (metodo === "POST" && m) {
      const workflow = m[1];
      posts.push({ workflow, inputs: { ...corpo.inputs } });
      // o ESPIÃO: nunca aplicar, nunca gravar o ledger
      if (
        workflow !== WORKFLOW_DO_REFRESCO ||
        "gravar_ledger" in corpo.inputs ||
        "confirmar" in corpo.inputs ||
        "migracoes" in corpo.inputs
      ) {
        violacoes.push({ workflow, inputs: { ...corpo.inputs } });
        return resp(422, { message: "o espião recusou" });
      }
      const outra = op.aoPostar?.(workflow, corpo, posts.length);
      if (outra) {
        if (outra instanceof Error) throw outra;
        return outra;
      }
      const run = {
        databaseId: proximo++,
        workflow,
        ref: RAMO,
        inputs: { ...corpo.inputs },
        displayTitle: tituloDe(corpo.inputs),
        headSha: corpo.inputs.expected_sha,
        inicio: relogio.agora(),
        createdAt: iso(relogio.agora()),
        updatedAt: iso(relogio.agora()),
        status: "in_progress",
        conclusion: null,
        log: "",
      };
      runs.push(run);
      return resp(200, {
        workflow_run_id: run.databaseId,
        run_url: null,
        html_url: null,
      });
    }
    const g =
      /^repos\/BielWeed\/ikcous-marketplace\/actions\/runs\/(\d+)$/.exec(
        caminho,
      );
    if (metodo === "GET" && g) {
      const run = runs.find((r) => r.databaseId === Number(g[1]));
      return resp(200, {
        id: run.databaseId,
        path: `.github/workflows/${run.workflow}`,
        head_branch: run.ref,
        head_sha: run.headSha,
        event: "workflow_dispatch",
        status: run.status,
      });
    }
    throw new Error(`chamada inesperada à API: ${metodo} ${caminho}`);
  };
  const lerRun = async (id) => {
    avancar();
    const r = runs.find((x) => x.databaseId === id);
    if (!r)
      throw Object.assign(new Error("não é deste processo"), { status: 404 });
    return {
      databaseId: r.databaseId,
      status: r.status,
      conclusion: r.conclusion,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      headSha: r.headSha,
      displayTitle: r.displayTitle,
      url: null,
    };
  };
  const deps = {
    listarMigrationsNoSha: async (sha) =>
      sha === BASE
        ? [ARQ0]
        : [
            ARQ0,
            ...lotes.map((l) => l.arquivo),
            ...(op.migrationSemLote ? [op.migrationSemLote] : []),
          ],
    listarFuncoesNoSha: async () => [],
    lerArquivoNoSha: (_sha, c) => (c === "supabase/config.toml" ? "" : null),
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => true,
    migrationList: async (ref) => {
      avancar();
      leiturasDoLedger.push(ref);
      if (op.migrationListFalha?.(ref)) throw new Error("supabase fora do ar");
      return JSON.stringify({
        migrations: [...banco.get(ref).ledger].map((v) => ({
          local: v,
          remote: v,
        })),
      });
    },
    listarRuns: async (workflow) => {
      avancar();
      return runs
        .filter((r) => r.workflow === workflow)
        .map((r) => ({
          databaseId: r.databaseId,
          displayTitle: r.displayTitle,
          headSha: r.headSha,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          conclusion: r.conclusion,
          status: r.status,
        }));
    },
    logDoRun: async (id) => runs.find((r) => r.databaseId === id).log,
    listarFuncoes: async () => {
      throw new Error("o refresco não lê functions");
    },
    baixarFuncao: async () => {
      throw new Error("o refresco não lê functions");
    },
  };
  const m = {
    relogio,
    api,
    lerRun,
    runs,
    posts,
    violacoes,
    ghDireto,
    leiturasDoLedger,
    lojas,
    banco,
    orcamentoFechado: null,
    /** As deps do job: as leituras do portão + o gh e o orçamento embrulhados. */
    depsDoJob: {
      ...deps,
      rodarGh: async (...args) => {
        ghDireto.push(args);
        throw new Error("o refresco não chama o gh direto");
      },
      api: async (...args) => {
        ghDireto.push(args);
        throw new Error("o refresco não chama a api do gh direto");
      },
      orcamento: { motivo: () => m.orcamentoFechado },
    },
    inventario: { lojas, canario: null, recusadas: [], problemas: [] },
    ensaio: {
      lojas: lojas.map((l) => ({ ref: l.ref, shasServidos: [BASE] })),
    },
    frotaLojas: lojas.map((l, i) => ({
      ref: l.ref,
      titulo: l.titulo,
      canario: op.canarios?.includes(i) ?? false,
      estado: op.estados?.[i] ?? "PRONTA",
      motivo: null,
      detalhe: null,
      versao: "RELEASE",
      passos: [],
      resolver: [],
    })),
    async release() {
      const canais = {
        ramoDaRelease: RAMO,
        validadeDaEvidenciaHoras: 6,
        canais: Object.fromEntries(lojas.map((l) => [l.ref, l.canal])),
        provasDeObjetos: lotes.map((l) => ({
          consulta: l.a,
          versoes: [l.versao],
          ausenciaConfirmadaPor: l.b,
          aplicarSozinho: true,
        })),
      };
      const contexto = await contextoDaRelease({
        sha: SHA,
        politica: { migrationsForaDaRelease: [] },
        canais,
        deps,
      });
      return { sha: SHA, canais, contexto, functions: [] };
    },
    /** Os POSTs como "conferir:consulta@projeto", na ordem. */
    sequencia: () =>
      posts.map((p) => `conferir:${p.inputs.consulta}@${p.inputs.projeto}`),
  };
  return m;
}

/** Todo POST do teste é só leitura: conferir, três inputs, o topo. */
function soLeitura(m) {
  assertEquals(m.violacoes, [], "o refresco tentou aplicar ou gravar o ledger");
  for (const p of m.posts) {
    assertEquals(p.workflow, "conferir-banco-da-loja.yml");
    assertEquals(Object.keys(p.inputs).sort(), [
      "consulta",
      "expected_sha",
      "projeto",
    ]);
    assertEquals(p.inputs.expected_sha, TOPO);
  }
  // o refresco nunca fala com o gh por conta própria
  assertEquals(m.ghDireto, [], "o refresco chamou o gh fora das leituras");
}

async function rodar(m, opcoes = {}) {
  const release = opcoes.release ?? (await m.release());
  const r = await refrescarFichas({
    lojas: m.frotaLojas,
    inventario: m.inventario,
    ensaio: m.ensaio,
    release,
    deps: m.depsDoJob,
    transporte: { api: m.api, lerRun: m.lerRun },
    relogio: m.relogio,
    ritmo: criarRitmoDoTransporte({ relogio: m.relogio }),
    inicioMs: T0,
    ...opcoes,
  });
  soLeitura(m);
  return r;
}

const estadosDe = (r) => r.lojas.map((l) => l.estado);
const motivosDe = (r) => r.lojas.map((l) => l.motivo);

// ------------------------------------------------------------ o que vence

Deno.test("ficha de 3 h + 1 min: 1 conferir só leitura, e a loja continua PRONTA", async () => {
  const m = mundo({ idade: 3 * HORA + MIN });
  const r = await rodar(m);
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}@loja-0`]);
  assertEquals(estadosDe(r), ["PRONTA"]);
  assertEquals(
    r.refrescadas.map((x) => x.ref),
    [letra(0)],
  );
  assertEquals(r.rebaixadas, []);
  assertEquals(r.naoAlcancadas, []);
  assertEquals(r.codigo, 0);
  assertEquals(r.estado, "PRONTA");
  assertEquals(r.fechadoPor, null);
  assertEquals(r.disparos.length, 1);
  assertEquals(r.disparos[0].estado, "SUCESSO");
  assertEquals(r.disparos[0].lojas, [letra(0)]);
  // o passo do refresco fica anotado na loja
  const passo = r.lojas[0].passos.find((p) => p.etapa === "refresco");
  assertEquals(passo.consulta, LOTES[0].a);
  assertEquals(passo.workflow, WORKFLOW_DO_REFRESCO);
  assertEquals(passo.estado, "SUCESSO");
  assert(Number.isSafeInteger(passo.runId));
});

Deno.test("ficha de 2 h 59 min: nenhum conferir, a loja segue PRONTA e nem some da lista", async () => {
  const m = mundo({ idade: 3 * HORA - MIN });
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PRONTA"]);
  assertEquals(r.frescas, [letra(0)]);
  assertEquals(r.refrescadas, []);
  assertEquals(r.codigo, 0);
  assertEquals(r.disparos, []);
});

Deno.test("o limite é MAIS de 3 h: 3 h exatas não refaz, 3 h + 1 ms refaz", async () => {
  assertEquals(IDADE_MAXIMA_DA_FICHA_MS, 3 * HORA);
  const exata = mundo({ idade: 3 * HORA });
  await rodar(exata);
  assertEquals(exata.posts, []);
  const passou = mundo({ idade: 3 * HORA + 1 });
  await rodar(passou);
  assertEquals(passou.sequencia().length, 1);
});

Deno.test("só o lote vencido é refeito: 2 lotes vencidos = 2 conferir; 1 vencido e 1 fresco = 1", async () => {
  const dois = mundo({ lotes: LOTES, idade: 4 * HORA });
  const r2 = await rodar(dois);
  assertEquals(dois.sequencia().sort(), [
    `conferir:${LOTES[0].a}@loja-0`,
    `conferir:${LOTES[1].a}@loja-0`,
  ]);
  assertEquals(estadosDe(r2), ["PRONTA"]);
  assertEquals(r2.refrescadas[0].consultas.sort(), [LOTES[0].a, LOTES[1].a]);

  const um = mundo({
    lotes: LOTES,
    idade: (_i, c) => (c === LOTES[1].a ? 4 * HORA : 1 * HORA),
  });
  const r1 = await rodar(um);
  assertEquals(um.sequencia(), [`conferir:${LOTES[1].a}@loja-0`]);
  assertEquals(estadosDe(r1), ["PRONTA"]);
});

Deno.test("2 lojas vencidas em projetos diferentes = 1 conferir de cada uma (ficha é por loja)", async () => {
  const m = mundo({ n: 2 });
  const r = await rodar(m);
  assertEquals(m.sequencia().sort(), [
    `conferir:${LOTES[0].a}@loja-0`,
    `conferir:${LOTES[0].a}@loja-1`,
  ]);
  assertEquals(estadosDe(r), ["PRONTA", "PRONTA"]);
});

Deno.test("o MESMO conferir (mesmo lote, mesmo projeto) sai UMA vez para as duas lojas; a que a ficha não prova fica fora (falha fechada)", async () => {
  const m = mundo({ n: 2, projetoCompartilhado: "loja-x" });
  const r = await rodar(m);
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}@loja-x`]);
  assertEquals(r.disparos.length, 1);
  assertEquals(r.disparos[0].lojas.sort(), [letra(0), letra(1)]);
  // a ficha é do ref da 1ª; a 2ª (outro ref) não é provada por ela
  assertEquals(estadosDe(r), ["PRONTA", "PARADA"]);
  assertEquals(motivosDe(r), [null, MOTIVO_REFRESCO_NEGATIVO]);
});

Deno.test("só loja PRONTA que não é canário é lida: as outras voltam intactas, sem nenhuma leitura", async () => {
  const m = mundo({
    n: 5,
    estados: ["PARADA", "PRONTA", "FORA_DO_AR", "NAO_ABERTA", "RECUSADA"],
    canarios: [1],
  });
  const antes = JSON.parse(JSON.stringify(m.frotaLojas));
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(m.leiturasDoLedger, []);
  assertEquals(r.lojas, antes);
  assertEquals(r.codigo, 0);
  assertEquals(r.frescas, []);
});

Deno.test("não muda o que recebeu e a segunda chamada não dispara nada (idempotente)", async () => {
  const m = mundo({ n: 2 });
  const entrada = JSON.parse(JSON.stringify(m.frotaLojas));
  const r1 = await rodar(m);
  assertEquals(m.frotaLojas, entrada);
  assertEquals(m.posts.length, 2);
  m.relogio.andar(MIN);
  const r2 = await rodar(m);
  // as fichas refeitas têm minutos: nada a refazer
  assertEquals(m.posts.length, 2);
  assertEquals(estadosDe(r2), ["PRONTA", "PRONTA"]);
  assertEquals(r2.frescas.sort(), [letra(0), letra(1)]);
  assertEquals(estadosDe(r1), ["PRONTA", "PRONTA"]);
});

Deno.test("ficha mais velha que a validade (7 h) não é ficha: refaz e a loja segue PRONTA", async () => {
  const m = mundo({ idade: 7 * HORA });
  const r = await rodar(m);
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}@loja-0`]);
  assertEquals(estadosDe(r), ["PRONTA"]);
});

// ------------------------------------------- o refresco que não volta POSITIVA

Deno.test("refresco NEGATIVO (o banco mudou depois da ficha): PARADA/REFRESCO_NEGATIVO, código 1, e o resumo diz qual loja", async () => {
  const m = mundo({
    n: 2,
    bancoMudou: (i) => (i === 0 ? [LOTES[0].a] : []),
  });
  const r = await rodar(m);
  assertEquals(m.posts.length, 2);
  assertEquals(estadosDe(r), ["PARADA", "PRONTA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO, null]);
  assertStringIncludes(r.lojas[0].detalhe, LOTES[0].a);
  assertEquals(r.rebaixadas.length, 1);
  assertEquals(r.rebaixadas[0].ref, letra(0));
  assertEquals(r.rebaixadas[0].motivo, MOTIVO_REFRESCO_NEGATIVO);
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  const resumo = r.linhasDoResumo.join("\n");
  assertStringIncludes(resumo, "Loja 0");
  assertStringIncludes(resumo, letra(0));
  assertStringIncludes(resumo, MOTIVO_REFRESCO_NEGATIVO);
  // a que está boa não é acusada
  assert(!resumo.includes(letra(1)));
});

Deno.test("conferir que termina com falha: REFRESCO_NEGATIVO (falha não repete e não deixa PRONTA)", async () => {
  const m = mundo({ falhaConferir: () => true });
  const r = await rodar(m);
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "failure");
  assertEquals(r.codigo, 1);
});

Deno.test("conferir que não termina no prazo (INCERTO): REFRESCO_NEGATIVO", async () => {
  const m = mundo({ nuncaTermina: true });
  const r = await rodar(m);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "PRAZO");
  assertEquals(r.codigo, 1);
});

Deno.test("dispatch recusado pelo transporte (422): REFRESCO_NEGATIVO", async () => {
  const m = mundo({
    aoPostar: () => resp(422, { message: "loja fora da org" }),
  });
  const r = await rodar(m);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "RECUSADO");
  assertEquals(r.codigo, 1);
});

Deno.test("resposta perdida do dispatch (INCERTO): REFRESCO_NEGATIVO", async () => {
  const m = mundo({ aoPostar: () => new Error("socket hang up") });
  const r = await rodar(m);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertStringIncludes(r.lojas[0].detalhe, "INCERTO");
});

Deno.test("a leitura da ficha falha numa loja: só ela vira REFRESCO_NEGATIVO; a outra é refeita e segue PRONTA", async () => {
  const m = mundo({
    n: 2,
    migrationListFalha: (ref) => ref === letra(1),
  });
  const r = await rodar(m);
  assertEquals(estadosDe(r), ["PRONTA", "PARADA"]);
  assertEquals(motivosDe(r), [null, MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[1].detalhe, "o ledger da loja não foi lido");
  assertStringIncludes(r.lojas[1].detalhe, "supabase fora do ar");
  // nada saiu para a loja que não se leu
  assertEquals(m.sequencia(), [`conferir:${LOTES[0].a}@loja-0`]);
  assertEquals(r.codigo, 1);
});

Deno.test("a ficha já estava NEGATIVA: nenhum conferir, REFRESCO_NEGATIVO direto", async () => {
  const m = mundo({ idade: 1 * HORA, fichaNegativa: () => true });
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertEquals(r.codigo, 1);
});

Deno.test("o ledger perdeu uma versão: nunca se conserta aqui (nenhum aplicar, nenhum conferir) e a loja sai de PRONTA", async () => {
  const m = mundo({
    ledgerSem: () => LOTES[0].versao,
    bancoMudou: () => [LOTES[0].a],
  });
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(m.violacoes, []);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, LOTES[0].versao);
  assertEquals(r.codigo, 1);
});

Deno.test("outro conferir (de fora), mais novo, vence o nosso na releitura: RUN_ALHEIO = REFRESCO_NEGATIVO", async () => {
  const m = mundo({ alheioDepois: true });
  const r = await rodar(m);
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "alheio");
});

Deno.test("loja sem os SHAs que serve no ensaio: não há base para a leitura, REFRESCO_NEGATIVO", async () => {
  const m = mundo();
  m.ensaio.lojas = [];
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(m.leiturasDoLedger, []);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "SHAs");
});

Deno.test("topo sem as mesmas migrations da release: o portão não dá comando, e sem comando a loja não fica PRONTA", async () => {
  const m = mundo();
  const release = await m.release();
  release.contexto = {
    ...release.contexto,
    ctxConserto: { ...release.contexto.ctxConserto, topoBancoIgual: false },
  };
  const r = await rodar(m, { release });
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
});

// ------------------------------------------------------------------ prazo

Deno.test("aos 300 min nada novo sai: a loja de ficha vencida NÃO é PRONTA, a fresca segue, e o resumo lista a que ficou", async () => {
  assertEquals(COMECO_MAXIMO_DO_REFRESCO_MS, 300 * MIN);
  const m = mundo({
    n: 2,
    inicioApos: 300 * MIN,
    idade: (i) => (i === 0 ? 4 * HORA : 2 * HORA),
  });
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PARADA", "PRONTA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NAO_ALCANCOU, null]);
  assertEquals(r.naoAlcancadas.length, 1);
  assertEquals(r.naoAlcancadas[0].ref, letra(0));
  assertEquals(r.naoAlcancadas[0].consultas, [LOTES[0].a]);
  assertEquals(r.rebaixadas, []);
  assertEquals(r.fechadoPor.motivo, "COMECO_DO_REFRESCO");
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  const resumo = r.linhasDoResumo.join("\n");
  assertStringIncludes(resumo, "Loja 0");
  assertStringIncludes(resumo, letra(0));
  assertStringIncludes(resumo, MOTIVO_REFRESCO_NAO_ALCANCOU);
  assert(!resumo.includes(letra(1)));
});

Deno.test("um minuto antes dos 300 o conferir ainda sai", async () => {
  const m = mundo({ inicioApos: 300 * MIN - 1 });
  const r = await rodar(m);
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PRONTA"]);
  assertEquals(r.codigo, 0);
});

Deno.test("estoura NO MEIO: o 1º conferir sai aos 297 min, passa dos 300, e as lojas que faltam ficam NÃO PRONTAS", async () => {
  const m = mundo({ n: 3, inicioApos: 297 * MIN, duracaoMs: 5 * MIN });
  const r = await rodar(m, { emVoo: 1 });
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PRONTA", "PARADA", "PARADA"]);
  assertEquals(motivosDe(r), [
    null,
    MOTIVO_REFRESCO_NAO_ALCANCOU,
    MOTIVO_REFRESCO_NAO_ALCANCOU,
  ]);
  assertEquals(
    r.naoAlcancadas.map((x) => x.ref),
    [letra(1), letra(2)],
  );
  assertEquals(r.codigo, 1);
});

Deno.test("a vez no ritmo demora e cruza os 300 min: nada é chamado (NAO_SAIU) e a loja não é PRONTA", async () => {
  const m = mundo({ inicioApos: 295 * MIN });
  const ritmoLento = {
    vez: async () => {
      m.relogio.andar(10 * MIN);
    },
  };
  const r = await rodar(m, { ritmo: ritmoLento });
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NAO_ALCANCOU]);
  assertEquals(r.codigo, 1);
});

Deno.test("nenhuma espera passa do prazo de FIM: conferir parado que sai aos 299 min não é esperado além do fim", async () => {
  // com os valores de verdade o começo (300) + a espera da etapa (15) dão
  // exatamente o fim (315): o teto existe para o dia em que um deles mudar
  assertEquals(PRAZO_DE_FIM_MS, 315 * MIN);
  assertEquals(COMECO_MAXIMO_DO_REFRESCO_MS + 15 * MIN, PRAZO_DE_FIM_MS);
  const m = mundo({ inicioApos: 299 * MIN, nuncaTermina: true });
  const r = await rodar(m, { fimMs: 305 * MIN });
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "PRAZO");
  assert(
    m.relogio.agora() - T0 <= 305 * MIN,
    `o refresco passou do fim: ${(m.relogio.agora() - T0) / MIN} min`,
  );
  assertEquals(r.codigo, 1);
});

Deno.test("a espera termina verde BEM NO fim: reler a ficha já passaria do prazo, então a loja fica NÃO PRONTA", async () => {
  // dispara aos 299 min; o fim é aos 305; o run leva 6 min e termina às 305
  const m = mundo({ inicioApos: 299 * MIN, duracaoMs: 6 * MIN });
  const r = await rodar(m, { fimMs: 305 * MIN });
  assertEquals(m.posts.length, 1);
  assertEquals(m.runs.at(-1).status, "completed");
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NAO_ALCANCOU]);
  assertEquals(r.codigo, 1);
});

Deno.test("o ledger perde uma versão DURANTE o refresco: o conferir deu verde, a releitura vê o ledger e a loja não é PRONTA", async () => {
  const m = mundo({
    aoPostar: () => {
      m.banco.get(letra(0)).ledger.delete(LOTES[0].versao);
      return null;
    },
  });
  const r = await rodar(m);
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "banco não está pronto");
  assertEquals(m.violacoes, []);
});

Deno.test("o fim vale também para quem lê: aos 316 min nenhuma loja é lida e todas ficam NÃO PRONTAS", async () => {
  const m = mundo({ n: 3, inicioApos: 316 * MIN, idade: 1 * HORA });
  const r = await rodar(m);
  assertEquals(m.leiturasDoLedger, []);
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PARADA", "PARADA", "PARADA"]);
  assertEquals(motivosDe(r), Array(3).fill(MOTIVO_REFRESCO_NAO_ALCANCOU));
  assertEquals(r.codigo, 1);
});

Deno.test("o GitHub recusou por cota (403): nenhuma leitura nem conferir, as lojas ficam NÃO PRONTAS e o motivo vai ao resumo", async () => {
  const m = mundo({ n: 2 });
  m.orcamentoFechado = {
    motivo: "ORCAMENTO_DA_API",
    cota: true,
    detalhe: "o GitHub recusou por limite de requisições (HTTP 403)",
  };
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(m.leiturasDoLedger, []);
  assertEquals(estadosDe(r), ["PARADA", "PARADA"]);
  assertEquals(motivosDe(r), Array(2).fill(MOTIVO_REFRESCO_NAO_ALCANCOU));
  assertEquals(r.fechadoPor.motivo, "ORCAMENTO_DA_API");
  assertStringIncludes(r.linhasDoResumo.join("\n"), "ORCAMENTO_DA_API");
  assertEquals(r.codigo, 1);
});

Deno.test("o orçamento fecha DEPOIS do 1º conferir: o resto não sai", async () => {
  const m = mundo({
    n: 3,
    aoPostar: () => {
      m.orcamentoFechado = {
        motivo: "ORCAMENTO_DA_API",
        cota: true,
        detalhe: "cota",
      };
      return null;
    },
  });
  const r = await rodar(m, { emVoo: 1 });
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PRONTA", "PARADA", "PARADA"]);
  assertEquals(r.naoAlcancadas.length, 2);
});

Deno.test("o orçamento abaixo do PISO (sem recusa do GitHub) NÃO fecha o refresco: a cota que sobra é para a ficha final", async () => {
  const m = mundo({ n: 2 });
  m.orcamentoFechado = {
    motivo: "ORCAMENTO_DA_API",
    cota: false,
    restante: 90,
    detalhe: "restam 90 requisições, abaixo do piso de 150",
  };
  const r = await rodar(m);
  assertEquals(m.posts.length, 2);
  assertEquals(estadosDe(r), ["PRONTA", "PRONTA"]);
  assertEquals(r.fechadoPor, null);
  assertEquals(r.codigo, 0);
});

Deno.test("cota do GitHub estourada + ficha NEGATIVA de verdade: continua REFRESCO_NEGATIVO (a cota só explica o que é sem evidência)", async () => {
  const m = mundo({
    bancoMudou: () => [LOTES[0].a],
    aoPostar: () => {
      m.orcamentoFechado = {
        motivo: "ORCAMENTO_DA_API",
        cota: true,
        detalhe: "cota",
      };
      return null;
    },
  });
  const r = await rodar(m);
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertEquals(r.naoAlcancadas, []);
});

Deno.test("cota estourada com UMA ficha sem evidência e OUTRA NEGATIVA na mesma loja: continua REFRESCO_NEGATIVO — a ficha negativa é da loja; só a loja com TODAS as pendências sem evidência vira NÃO ALCANÇADA", async () => {
  const estourarNoSegundoPost = (m) => (_workflow, _corpo, posts) => {
    if (posts === 2)
      m.orcamentoFechado = {
        motivo: "ORCAMENTO_DA_API",
        cota: true,
        detalhe: "cota",
      };
    return null;
  };
  // (a) lote 1 sem VEREDITO (sem evidência) + lote 2 com o banco que divergiu (NEGATIVA)
  const a = mundo({
    lotes: LOTES,
    semVeredito: (c) => c === LOTES[0].a,
    bancoMudou: () => [LOTES[1].a],
    aoPostar: (...args) => estourarNoSegundoPost(a)(...args),
  });
  const ra = await rodar(a);
  assertEquals(a.posts.length, 2);
  assertEquals(estadosDe(ra), ["PARADA"]);
  assertEquals(motivosDe(ra), [MOTIVO_REFRESCO_NEGATIVO]);
  assertEquals(ra.naoAlcancadas, []);
  assertEquals(ra.rebaixadas.length, 1);
  // o detalhe traz AS DUAS pendências: nada some da frase
  assertStringIncludes(ra.lojas[0].detalhe, LOTES[0].a);
  assertStringIncludes(ra.lojas[0].detalhe, LOTES[1].a);
  assertEquals(ra.codigo, 1);

  // (b) controle: as duas fichas SEM evidência e a cota estourada = NÃO ALCANÇADA
  const b = mundo({
    lotes: LOTES,
    semVeredito: () => true,
    aoPostar: (...args) => estourarNoSegundoPost(b)(...args),
  });
  const rb = await rodar(b);
  assertEquals(b.posts.length, 2);
  assertEquals(motivosDe(rb), [MOTIVO_REFRESCO_NAO_ALCANCOU]);
  assertEquals(rb.rebaixadas, []);
  assertEquals(rb.codigo, 1);

  // (c) controle: as mesmas fichas sem evidência, mas SEM cota = REFRESCO_NEGATIVO
  const c = mundo({ lotes: LOTES, semVeredito: () => true });
  const rc = await rodar(c);
  assertEquals(motivosDe(rc), [MOTIVO_REFRESCO_NEGATIVO]);
  assertEquals(rc.naoAlcancadas, []);
});

Deno.test("banco que o portão NÃO aceita (migration da release sem lote declarado) com todas as fichas FRESCAS: a loja NÃO sai FRESCA nem o código 0 — REFRESCO_NEGATIVO 'o banco não está pronto', nenhum conferir", async () => {
  const m = mundo({
    idade: 1 * HORA,
    migrationSemLote: "20269990000000_sem_lote.sql",
  });
  const r = await rodar(m);
  assertEquals(m.posts, []);
  assertEquals(r.frescas, []);
  assertEquals(estadosDe(r), ["PARADA"]);
  assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO]);
  assertStringIncludes(r.lojas[0].detalhe, "o banco não está pronto");
  assertEquals(r.rebaixadas.length, 1);
  assertEquals(r.codigo, 1);
  // controle: sem a migration sem lote, as mesmas fichas frescas saem FRESCAS e o código é 0
  const ok = mundo({ idade: 1 * HORA });
  const rok = await rodar(ok);
  assertEquals(rok.frescas, [ok.lojas[0].ref]);
  assertEquals(estadosDe(rok), ["PRONTA"]);
  assertEquals(rok.codigo, 0);
});

Deno.test("o portão pede um disparo que NÃO é só leitura (apply, gravar_ledger, chave a mais): o refresco recusa DENTRO dele — REFRESCO_NEGATIVO, nenhum POST, disparos 0", async () => {
  const disparoDe = (workflow, inputs) => ({ workflow, ref: RAMO, inputs });
  const base = (c, projeto) => ({
    consulta: c,
    projeto,
    expected_sha: TOPO,
  });
  const maus = {
    apply: (_c, p) =>
      disparoDe("aplicar-migrations.yml", {
        projeto: p,
        expected_sha: TOPO,
        migracoes: "20269010000000_algo.sql",
      }),
    "conferir com gravar_ledger": (c, p) =>
      disparoDe("conferir-banco-da-loja.yml", {
        ...base(c, p),
        gravar_ledger: "20269010000000",
        confirmar: "GRAVAR",
      }),
    "conferir com chave a mais": (c, p) =>
      disparoDe("conferir-banco-da-loja.yml", { ...base(c, p), extra: "x" }),
    "workflow de functions": (c, p) =>
      disparoDe("publicar-functions.yml", { ...base(c, p) }),
  };
  for (const [porque, montar] of Object.entries(maus)) {
    const m = mundo();
    const chamadas = [];
    const r = await rodar(m, {
      passosDeConserto: (loja, pront, canal) => {
        chamadas.push(pront.lotes.map((l) => l.consulta));
        return pront.lotes.map((l) => ({
          loja: loja.ref,
          parte: "banco",
          etapa: "conferir",
          consulta: l.consulta,
          nota: "passo de mentira",
          disparos: [montar(l.consulta, canal.migrations)],
        }));
      },
    });
    assertEquals(chamadas, [[LOTES[0].a]], porque);
    assertEquals(m.posts, [], porque);
    assertEquals(r.disparos, [], porque);
    assertEquals(estadosDe(r), ["PARADA"], porque);
    assertEquals(motivosDe(r), [MOTIVO_REFRESCO_NEGATIVO], porque);
    assertStringIncludes(r.lojas[0].detalhe, "não é só leitura", porque);
    assertEquals(r.codigo, 1, porque);
  }
  // controle: o mesmo portão injetado, devolvendo o conferir só leitura de sempre, dispara
  const ok = mundo();
  const rok = await rodar(ok, {
    passosDeConserto: (loja, pront, canal) =>
      pront.lotes.map((l) => ({
        loja: loja.ref,
        parte: "banco",
        etapa: "conferir",
        consulta: l.consulta,
        nota: "ok",
        disparos: [
          disparoDe(WORKFLOW_DO_REFRESCO, base(l.consulta, canal.migrations)),
        ],
      })),
  });
  assertEquals(ok.posts.length, 1);
  assertEquals(estadosDe(rok), ["PRONTA"]);
  // passosDeConserto que não é função é uso errado
  await assertRejects(
    () => rodar(mundo(), { passosDeConserto: "não é função" }),
    Error,
    "passosDeConserto, se vier, precisa ser uma função",
  );
});

Deno.test("o limite do GitHub recusa o dispatch (nada foi criado): a janela fecha e a loja não é PRONTA, sem virar falha dela", async () => {
  const m = mundo({
    n: 2,
    aoPostar: () =>
      resp(
        429,
        { message: "You have exceeded a secondary rate limit" },
        new Map([["retry-after", "3600"]]),
      ),
  });
  const r = await rodar(m, { emVoo: 1 });
  assertEquals(m.posts.length, 1);
  assertEquals(estadosDe(r), ["PARADA", "PARADA"]);
  assertEquals(motivosDe(r), Array(2).fill(MOTIVO_REFRESCO_NAO_ALCANCOU));
  assertEquals(r.fechadoPor.motivo, "ORCAMENTO_DA_API");
  assertEquals(r.rebaixadas, []);
});

// ---------------------------------------------- só leitura, gh, sem segredo

Deno.test("só leitura: um banco com TUDO errado (ledger sem versão, objetos ausentes, ficha negativa) nunca gera aplicar nem gravar_ledger", async () => {
  const m = mundo({
    n: 3,
    lotes: LOTES,
    ledgerSem: () => LOTES[0].versao,
    bancoMudou: () => [LOTES[0].a, LOTES[1].a],
    fichaNegativa: () => true,
    idade: 5 * HORA,
  });
  const r = await rodar(m);
  assertEquals(m.violacoes, []);
  assertEquals(m.posts, []);
  assertEquals(estadosDe(r), ["PARADA", "PARADA", "PARADA"]);
});

Deno.test("disparoEhSoLeitura: só o conferir com consulta, projeto e expected_sha passa", () => {
  const ok = {
    workflow: "conferir-banco-da-loja.yml",
    ref: RAMO,
    inputs: { consulta: "x", projeto: "p", expected_sha: TOPO },
  };
  assertEquals(disparoEhSoLeitura(ok), true);
  assertEquals(
    disparoEhSoLeitura({ ...ok, workflow: "aplicar-migrations.yml" }),
    false,
  );
  assertEquals(
    disparoEhSoLeitura({ ...ok, workflow: "publicar-functions.yml" }),
    false,
  );
  assertEquals(
    disparoEhSoLeitura({
      ...ok,
      inputs: { ...ok.inputs, gravar_ledger: "72-74", confirmar: "GRAVAR" },
    }),
    false,
  );
  assertEquals(
    disparoEhSoLeitura({
      ...ok,
      inputs: { ...ok.inputs, gravar_ledger: "nao" },
    }),
    false,
  );
  assertEquals(
    disparoEhSoLeitura({ ...ok, inputs: { ...ok.inputs, migracoes: "a.sql" } }),
    false,
  );
  assertEquals(disparoEhSoLeitura(null), false);
  assertEquals(WORKFLOW_DO_REFRESCO, "conferir-banco-da-loja.yml");
});

Deno.test("gh só pelo embrulho: o refresco não importa gh, spawn nem fetch (varredura do código) e só lê dos módulos esperados", () => {
  const fonte = Deno.readTextFileSync(
    new URL("../scripts/frota/orquestrador/job/refresco.mjs", import.meta.url),
  );
  const codigo = fonte
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  for (const proibido of [
    /child_process/,
    /\bspawn\b/,
    /\bexecFile\b/,
    /\bexecSync\b/,
    /\brodar\s*\(/,
    /\bapiPeloGh\b/,
    /\blerRunPeloGh\b/,
    /\bfetch\s*\(/,
    /\bDeno\./,
    /["'`]gh["'`]/,
  ])
    assert(
      !proibido.test(codigo),
      `o refresco não pode ter ${proibido}: gh só pelo embrulho do job`,
    );
  const imports = [...codigo.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  assertEquals(
    imports.sort(),
    [
      "../../publicar-release.mjs",
      "../diario.mjs",
      "../disparar.mjs",
      "../esperar.mjs",
      "./janela.mjs",
    ].sort(),
  );
});

Deno.test("sem segredo no retorno: o valor do token e qualquer coisa com cara de segredo ficam de fora", async () => {
  const m = mundo({
    n: 2,
    aoPostar: (_wf, _corpo, n) =>
      n === 1
        ? new Error(`gh falhou com ${TOKEN} e sbp_${"a".repeat(30)}`)
        : null,
  });
  const r = await rodar(m, { valoresSecretos: [TOKEN] });
  const texto = JSON.stringify(r);
  assert(!texto.includes(TOKEN), "o token apareceu no retorno");
  assert(!texto.includes("sbp_"), "o sbp_ apareceu no retorno");
  assertEquals(estadosDe(r), ["PARADA", "PRONTA"]);
  assertStringIncludes(r.lojas[0].detalhe, "INCERTO");
});

Deno.test("sem segredo no retorno: o valor EXATO do token sai da mensagem mesmo sem ter cara de segredo, e o resto da mensagem fica", async () => {
  const m = mundo({
    aoPostar: () => new Error(`o gh disse: credencial ${TOKEN} recusada`),
  });
  const r = await rodar(m, { valoresSecretos: [TOKEN] });
  const texto = JSON.stringify(r);
  assert(!texto.includes(TOKEN), "o token apareceu no retorno");
  assertStringIncludes(r.lojas[0].detalhe, "***");
  assertStringIncludes(r.lojas[0].detalhe, "recusada");
});

// ------------------------------------------------------------ uso errado

Deno.test("uso errado lança ANTES de qualquer leitura ou disparo", async () => {
  const casos = [
    ["sem lojas", (o) => ({ ...o, lojas: null })],
    ["sem inventário", (o) => ({ ...o, inventario: null })],
    ["sem ensaio", (o) => ({ ...o, ensaio: null })],
    ["sem release", (o) => ({ ...o, release: { sha: SHA } })],
    [
      "deps sem o orçamento do job",
      (o) => ({ ...o, deps: { ...o.deps, orcamento: undefined } }),
    ],
    [
      "deps sem o rodarGh embrulhado",
      (o) => ({ ...o, deps: { ...o.deps, rodarGh: undefined } }),
    ],
    [
      "deps sem a api embrulhada",
      (o) => ({ ...o, deps: { ...o.deps, api: undefined } }),
    ],
    [
      "deps sem listarRuns",
      (o) => ({ ...o, deps: { ...o.deps, listarRuns: undefined } }),
    ],
    [
      "sem a api do transporte",
      (o) => ({ ...o, transporte: { lerRun: o.transporte.lerRun } }),
    ],
    [
      "sem o lerRun do transporte",
      (o) => ({ ...o, transporte: { api: o.transporte.api } }),
    ],
    ["sem relógio", (o) => ({ ...o, relogio: null })],
    ["sem ritmo", (o) => ({ ...o, ritmo: null })],
    ["inicioMs torto", (o) => ({ ...o, inicioMs: "ontem" })],
    ["emVoo 0", (o) => ({ ...o, emVoo: 0 })],
    ["emVoo negativo", (o) => ({ ...o, emVoo: -1 })],
    ["emVoo não inteiro", (o) => ({ ...o, emVoo: 2.5 })],
    ["emVoo NaN", (o) => ({ ...o, emVoo: Number.NaN })],
    ["emVoo acima do máximo", (o) => ({ ...o, emVoo: EM_VOO_MAXIMO + 1 })],
    ["idade máxima zero", (o) => ({ ...o, idadeMaximaMs: 0 })],
    ["começo depois do fim", (o) => ({ ...o, comecoMaximoMs: 400 * MIN })],
    [
      "valoresSecretos que não é lista",
      (o) => ({ ...o, valoresSecretos: TOKEN }),
    ],
  ];
  for (const [nome, mudar] of casos) {
    const m = mundo();
    const base = {
      lojas: m.frotaLojas,
      inventario: m.inventario,
      ensaio: m.ensaio,
      release: await m.release(),
      deps: m.depsDoJob,
      transporte: { api: m.api, lerRun: m.lerRun },
      relogio: m.relogio,
      ritmo: criarRitmoDoTransporte({ relogio: m.relogio }),
      inicioMs: T0,
    };
    const antes = m.leiturasDoLedger.length;
    await assertRejects(() => refrescarFichas(mudar(base)), Error, "", nome);
    assertEquals(m.posts, [], nome);
    assertEquals(m.leiturasDoLedger.length, antes, nome);
  }
});

// ------------------------------------------- escala 300: concorrência

/** Mede quantos conferires da Fase 2 ficam simultaneamente em voo (POST → completed). */
function medirEmVooFase2(m) {
  const ativos = new Set();
  let max = 0;
  return {
    ativos,
    maxEmVoo: () => max,
    transporte: {
      api: async (req) => {
        const r = await m.api(req);
        if (
          req.metodo === "POST" &&
          r?.status === 200 &&
          Number.isSafeInteger(r?.corpo?.workflow_run_id)
        ) {
          ativos.add(r.corpo.workflow_run_id);
          if (ativos.size > max) max = ativos.size;
        }
        return r;
      },
      lerRun: async (id) => {
        const r = await m.lerRun(id);
        if (r?.status === "completed") ativos.delete(id);
        return r;
      },
    },
  };
}

Deno.test("escala 300: constantes de concorrência (leitura 16, emVoo padrão 10, teto 20), marcos intactos e borda de emVoo 20/21", async () => {
  assertEquals(CONCORRENCIA_LEITURA_REFRESCO, 16);
  assertEquals(EM_VOO_PADRAO, 10);
  assertEquals(EM_VOO_MAXIMO, 20);
  assertEquals(IDADE_MAXIMA_DA_FICHA_MS, 3 * HORA);
  assertEquals(COMECO_MAXIMO_DO_REFRESCO_MS, 300 * MIN);
  assertEquals(PRAZO_DE_FIM_MS, 315 * MIN);

  // borda aceita: emVoo === 20
  const ok20 = mundo();
  const r20 = await rodar(ok20, { emVoo: 20 });
  assertEquals(r20.codigo, 0);
  assertEquals(estadosDe(r20), ["PRONTA"]);
  assertEquals(ok20.posts.length, 1);

  // borda recusada: emVoo === 21 (antes de qualquer leitura ou disparo)
  const ruim21 = mundo();
  await assertRejects(
    () => rodar(ruim21, { emVoo: 21 }),
    Error,
    "emVoo precisa ser um inteiro de 1 a 20",
  );
  assertEquals(ruim21.leiturasDoLedger, []);
  assertEquals(ruim21.posts, []);
});

Deno.test("escala 300: Fases 1 e 3 atingem concorrência > 8 e <= 16 sem pular lojas recentes, preservando ordem determinística e rebaixamento fail-closed", async () => {
  const total = 24;
  const m = mundo({
    n: total,
    // 0..19 vencidas (4 h); 20..23 recentes (1 h)
    idade: (i) => (i < 20 ? 4 * HORA : 1 * HORA),
    // loja 2 (vencida) diverge na Fase 3; loja 5 falha leitura na Fase 1;
    // loja 22 (recente!) perdeu versão no ledger -> Fase 1 nunca pula loja recente
    bancoMudou: (i) => (i === 2 ? [LOTES[0].a] : []),
    migrationListFalha: (ref) => ref === letra(5),
    ledgerSem: (i) => (i === 22 ? LOTES[0].versao : null),
  });

  const indicePorRef = new Map(m.lojas.map((l, i) => [l.ref, i]));
  let fase1Ativos = 0;
  let fase1Max = 0;
  const fase1Refs = [];
  let fase3Ativos = 0;
  let fase3Max = 0;
  const fase3Refs = [];
  const originalMigrationList = m.depsDoJob.migrationList;
  m.depsDoJob.migrationList = async (ref) => {
    const ehFase3 = m.posts.length > 0;
    if (ehFase3) {
      fase3Ativos += 1;
      if (fase3Ativos > fase3Max) fase3Max = fase3Ativos;
      fase3Refs.push(ref);
    } else {
      fase1Ativos += 1;
      if (fase1Ativos > fase1Max) fase1Max = fase1Ativos;
      fase1Refs.push(ref);
    }
    // lojas de índice menor esperam mais ticks para terminar FORA DE ORDEM
    const ticks = total - indicePorRef.get(ref) + 2;
    for (let k = 0; k < ticks; k++) await Promise.resolve();
    try {
      return await originalMigrationList(ref);
    } finally {
      if (ehFase3) fase3Ativos -= 1;
      else fase1Ativos -= 1;
    }
  };

  const r = await rodar(m);

  // concorrência real > 8 e <= 16 nas duas fases de leitura
  assert(
    fase1Max > 8 && fase1Max <= CONCORRENCIA_LEITURA_REFRESCO,
    `Fase 1 devia atingir > 8 e <= 16 leituras em paralelo (atingiu ${fase1Max})`,
  );
  assertEquals(fase1Max, 16);
  assert(
    fase3Max > 8 && fase3Max <= CONCORRENCIA_LEITURA_REFRESCO,
    `Fase 3 devia atingir > 8 e <= 16 leituras em paralelo (atingiu ${fase3Max})`,
  );
  assertEquals(fase3Max, 16);

  // Fase 1 leu TODAS as 24 lojas PRONTA (inclusive as 4 recentes 20..23)
  assertEquals(new Set(fase1Refs).size, 24);
  for (let i = 20; i < 24; i++) {
    assert(fase1Refs.includes(letra(i)), `Fase 1 pulou loja recente ${i}`);
  }
  // Fase 3 releu exatamente as 19 vencidas legíveis (0..19 exceto 5)
  assertEquals(new Set(fase3Refs).size, 19);

  // ordem determinística preservada em todas as saídas apesar do término fora de ordem
  assertEquals(
    r.lojas.map((l) => l.ref),
    m.lojas.map((l) => l.ref),
  );
  assertEquals(r.frescas, [letra(20), letra(21), letra(23)]);
  assertEquals(
    r.rebaixadas.map((x) => x.ref),
    [letra(2), letra(5), letra(22)],
  );
  assertEquals(
    r.rebaixadas.map((x) => x.motivo),
    [
      MOTIVO_REFRESCO_NEGATIVO,
      MOTIVO_REFRESCO_NEGATIVO,
      MOTIVO_REFRESCO_NEGATIVO,
    ],
  );
  const esperadasRefrescadas = Array.from({ length: 20 }, (_, i) => i)
    .filter((i) => i !== 2 && i !== 5)
    .map((i) => letra(i));
  assertEquals(
    r.refrescadas.map((x) => x.ref),
    esperadasRefrescadas,
  );
  const esperadosProjetos = Array.from({ length: 20 }, (_, i) => i)
    .filter((i) => i !== 5)
    .map((i) => `loja-${i}`);
  assertEquals(
    r.disparos.map((d) => d.projeto),
    esperadosProjetos,
  );
  assertEquals(r.naoAlcancadas, []);
  assertEquals(r.codigo, 1);
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  const resumo = r.linhasDoResumo.join("\n");
  assertStringIncludes(resumo, letra(2));
  assertStringIncludes(resumo, letra(5));
  assertStringIncludes(resumo, letra(22));
  assert(!resumo.includes(letra(0)));
  assert(!resumo.includes(letra(20)));
});

Deno.test("escala 300: Fase 2 sem emVoo explícito usa padrão 10 e com { emVoo: 1 } mantém estritamente maxEmVoo === 1", async () => {
  // sem emVoo explícito -> padrão 10
  const mPadrao = mundo({ n: 24 });
  const medidorPadrao = medirEmVooFase2(mPadrao);
  const rPadrao = await rodar(mPadrao, {
    transporte: medidorPadrao.transporte,
  });
  assertEquals(medidorPadrao.maxEmVoo(), 10);
  assertEquals(medidorPadrao.maxEmVoo(), EM_VOO_PADRAO);
  assertEquals(medidorPadrao.ativos.size, 0);
  assertEquals(rPadrao.codigo, 0);
  assertEquals(rPadrao.estado, "PRONTA");
  assertEquals(rPadrao.disparos.length, 24);
  assertEquals(rPadrao.refrescadas.length, 24);

  // { emVoo: 1 } explícito -> estritamente serializado
  const mUm = mundo({ n: 6 });
  const medidorUm = medirEmVooFase2(mUm);
  const rUm = await rodar(mUm, {
    emVoo: 1,
    transporte: medidorUm.transporte,
  });
  assertEquals(medidorUm.maxEmVoo(), 1);
  assertEquals(medidorUm.ativos.size, 0);
  assertEquals(rUm.codigo, 0);
  assertEquals(rUm.estado, "PRONTA");
  assertEquals(rUm.disparos.length, 6);
  assertEquals(rUm.refrescadas.length, 6);
});

Deno.test("escala 300: Fase 2 com { emVoo: 20 } atinge 20 em voo e respeita o corte de prazo aos 300 min", async () => {
  // caminho normal com 24 lojas vencidas -> atinge exatamente 20 em voo
  const m20 = mundo({ n: 24 });
  const medidor20 = medirEmVooFase2(m20);
  const r20 = await rodar(m20, {
    emVoo: 20,
    transporte: medidor20.transporte,
  });
  assertEquals(medidor20.maxEmVoo(), 20);
  assertEquals(medidor20.maxEmVoo(), EM_VOO_MAXIMO);
  assertEquals(medidor20.ativos.size, 0);
  assertEquals(r20.codigo, 0);
  assertEquals(r20.estado, "PRONTA");
  assertEquals(r20.disparos.length, 24);
  assertEquals(
    r20.refrescadas.map((x) => x.ref),
    m20.lojas.map((l) => l.ref),
  );

  // corte de prazo aos 300 min: onda de 20 sai aos 298 min, relógio cruza 300 min,
  // e as 4 restantes não são disparadas (REFRESCO_NAO_ALCANCOU)
  const mPrazo = mundo({ n: 24, inicioApos: 298 * MIN, duracaoMs: 3 * MIN });
  const medidorPrazo = medirEmVooFase2(mPrazo);
  const rPrazo = await rodar(mPrazo, {
    emVoo: 20,
    transporte: medidorPrazo.transporte,
  });
  assertEquals(medidorPrazo.maxEmVoo(), 20);
  assertEquals(mPrazo.posts.length, 20);
  assertEquals(rPrazo.refrescadas.length, 20);
  assertEquals(
    rPrazo.naoAlcancadas.map((x) => x.ref),
    [letra(20), letra(21), letra(22), letra(23)],
  );
  assertEquals(rPrazo.rebaixadas, []);
  assertEquals(rPrazo.fechadoPor.motivo, "COMECO_DO_REFRESCO");
  assertEquals(rPrazo.codigo, 1);
  assertEquals(rPrazo.estado, "FROTA_DIVIDIDA");
});

Deno.test("escala 300: Fase 2 com { emVoo: 20 } respeita fechamento por cota (HTTP 429) no meio da onda", async () => {
  const mCota = mundo({
    n: 24,
    aoPostar: (_wf, _corpo, numPost) => {
      if (numPost === 12) {
        mCota.orcamentoFechado = {
          motivo: "ORCAMENTO_DA_API",
          cota: true,
          detalhe: "o GitHub recusou por limite de requisições (HTTP 429)",
        };
        return resp(
          429,
          { message: "You have exceeded a secondary rate limit" },
          new Map([["retry-after", "3600"]]),
        );
      }
      return null;
    },
  });
  const medidorCota = medirEmVooFase2(mCota);
  const rCota = await rodar(mCota, {
    emVoo: 20,
    transporte: medidorCota.transporte,
  });
  assertEquals(mCota.posts.length, 12);
  assertEquals(medidorCota.maxEmVoo(), 11);
  assertEquals(rCota.fechadoPor.motivo, "ORCAMENTO_DA_API");
  assertEquals(rCota.rebaixadas, []);
  assertEquals(rCota.refrescadas.length, 11);
  assertEquals(rCota.naoAlcancadas.length, 13);
  assertEquals(rCota.codigo, 1);
  assertEquals(rCota.estado, "FROTA_DIVIDIDA");
});

// ------------------------------------------- integração: as deps de verdade

/** A sentinela da cota da evidência combinada (1 requisição por workflow). */
const RE_SENTINELA =
  /^repos\/[^/]+\/[^/]+\/actions\/workflows\/([^/]+)\/runs\?per_page=1$/;

/**
 * O refresco ligado às dependências REAIS do job (dependenciasDoJob, T6r) e a
 * um livro de verdade numa pasta temporária: o `gh` e o CLI do Supabase são
 * dublês, e o transporte é um dublê que grava no livro (como o T3). Prova que
 * (1) todo gh passa pelo embrulho do orçamento e (2) o 403 de cota no meio do
 * refresco NÃO vira falha da loja.
 */
function integrado({ cotaDepoisDoDisparo = false } = {}) {
  const relogio = relogioFalso(T0 + 60 * MIN);
  const dir = Deno.makeTempDirSync({ prefix: "refresco-int-" });
  globalThis.addEventListener("unload", () =>
    Deno.removeSync(dir, { recursive: true }),
  );
  const livro = criarLivro({
    caminho: path.join(dir, ARQUIVO_DO_LIVRO),
    relogio,
  });
  const lote = LOTES[0];
  const loja = lojaN(0);
  const REF = loja.ref;
  const posts = [];
  const ghChamadas = [];
  const idAntigo = 46_000_000_001;
  const antigo = {
    databaseId: idAntigo,
    displayTitle: `conferir ${lote.a} em ${loja.projeto}`,
    headSha: SHA,
    createdAt: iso(relogio.agora() - 4 * HORA),
    updatedAt: iso(relogio.agora() - 4 * HORA + 20_000),
    conclusion: "success",
    status: "completed",
  };
  const veredito = `VEREDITO-CONSULTA consulta=${lote.a} ref=${REF} sha=${SHA} linhas=5 ok_false=0 ok_nao_booleano=0\n`;
  const ghCru = async (args) => {
    ghChamadas.push(args);
    if (cotaDepoisDoDisparo && posts.length > 0)
      throw Object.assign(
        new Error("gh: HTTP 403: API rate limit exceeded for installation"),
        { status: 403 },
      );
    if (args[0] === "run" && args[1] === "view") return veredito;
    // a sentinela da cota (evidencia-combinada): uma requisição, total + o mais novo
    const sentinela = RE_SENTINELA.exec(args[0] === "api" ? args[1] : "");
    if (sentinela) {
      const lista = sentinela[1] === WORKFLOW_DO_REFRESCO ? [antigo] : [];
      return JSON.stringify({
        total_count: lista.length,
        workflow_runs: lista.map((r) => ({
          id: r.databaseId,
          status: r.status,
          conclusion: r.conclusion,
          updated_at: r.updatedAt,
        })),
      });
    }
    assertEquals(args.slice(0, 2), ["run", "list"]);
    const wf = args[args.indexOf("--workflow") + 1];
    return JSON.stringify(wf === WORKFLOW_DO_REFRESCO ? [antigo] : []);
  };
  const cliCru = async (args) => {
    if (args[0] === "migration")
      return JSON.stringify({
        migrations: [V0, lote.versao].map((v) => ({ local: v, remote: v })),
      });
    return "";
  };
  const fakeGit = {
    listarMigrationsNoSha: async (sha) =>
      sha === BASE ? [ARQ0] : [ARQ0, lote.arquivo],
    listarFuncoesNoSha: async () => [],
    lerArquivoNoSha: (_s, c) => (c === "supabase/config.toml" ? "" : null),
    arvoreIgual: async () => true,
  };
  const orcamento = criarOrcamentoDaApi({ relogio });
  const deps = dependenciasDoJob({
    sha: SHA,
    livro,
    relogio,
    runIdAtual: 1_234_567,
    tokenDaOrg: TOKEN,
    ambiente: { PATH: "/usr/bin", HOME: "/home/runner" },
    rodarGh: ghCru,
    rodarSupabase: cliCru,
    orcamento,
    sobrescritas: fakeGit,
  });
  // o transporte de mentira: grava no livro e conclui depois de `duracao`
  const inicios = new Map();
  const duracao = 90_000;
  const tituloDe = (i) => `conferir ${i.consulta} em ${i.projeto}`;
  const api = async ({ metodo, caminho, corpo }) => {
    const wf =
      /\/actions\/workflows\/([^/]+)\/dispatches$/.exec(caminho)?.[1] ?? null;
    if (metodo === "POST" && wf) {
      posts.push({ workflow: wf, inputs: { ...corpo.inputs } });
      const run = livro.registrar({
        workflow: wf,
        displayTitle: tituloDe(corpo.inputs),
        headSha: SHA,
        inputs: corpo.inputs,
      });
      inicios.set(run.databaseId, relogio.agora());
      return resp(200, { workflow_run_id: run.databaseId });
    }
    const g = /\/actions\/runs\/(\d+)$/.exec(caminho);
    if (metodo === "GET" && g)
      return resp(200, {
        id: Number(g[1]),
        path: `.github/workflows/${WORKFLOW_DO_REFRESCO}`,
        head_branch: RAMO,
        event: "workflow_dispatch",
        head_sha: SHA,
      });
    throw new Error(`chamada inesperada: ${metodo} ${caminho}`);
  };
  const doLivro = async (id) =>
    (await livro.listarRuns(WORKFLOW_DO_REFRESCO)).find(
      (r) => r.databaseId === id,
    );
  const lerRun = async (id) => {
    if (
      relogio.agora() >= inicios.get(id) + duracao &&
      (await doLivro(id))?.status === "in_progress"
    )
      livro.concluir(id, { conclusion: "success", log: veredito });
    return { ...(await doLivro(id)), url: null };
  };
  const release = async () => {
    const canais = {
      ramoDaRelease: RAMO,
      validadeDaEvidenciaHoras: 6,
      canais: { [REF]: loja.canal },
      provasDeObjetos: [
        {
          consulta: lote.a,
          versoes: [lote.versao],
          ausenciaConfirmadaPor: lote.b,
          aplicarSozinho: true,
        },
      ],
    };
    const contexto = await contextoDaRelease({
      sha: SHA,
      politica: { migrationsForaDaRelease: [] },
      canais,
      // o topo do ramo é o SHA da release (o job confere isso antes)
      deps: { ...fakeGit, topoDoRamo: async () => SHA },
    });
    return { sha: SHA, canais, contexto, functions: [] };
  };
  return {
    relogio,
    orcamento,
    livro,
    posts,
    ghChamadas,
    async rodar() {
      return refrescarFichas({
        lojas: [
          {
            ref: REF,
            titulo: loja.titulo,
            canario: false,
            estado: "PRONTA",
            motivo: null,
            detalhe: null,
            versao: "RELEASE",
            passos: [],
            resolver: [],
          },
        ],
        inventario: { lojas: [loja], canario: null },
        ensaio: { lojas: [{ ref: REF, shasServidos: [BASE] }] },
        release: await release(),
        deps,
        transporte: { api, lerRun },
        relogio,
        ritmo: criarRitmoDoTransporte({ relogio }),
        inicioMs: T0,
        valoresSecretos: [TOKEN],
      });
    },
  };
}

Deno.test("integrado: ficha velha do GitHub + conferir no livro virtual = loja PRONTA, e todo gh passou pelo embrulho", async () => {
  const w = integrado();
  const r = await w.rodar();
  assertEquals(r.lojas[0].estado, "PRONTA", JSON.stringify(r));
  assertEquals(w.posts.length, 1);
  assertEquals(w.posts[0].workflow, WORKFLOW_DO_REFRESCO);
  assertEquals(Object.keys(w.posts[0].inputs).sort(), [
    "consulta",
    "expected_sha",
    "projeto",
  ]);
  // o gh foi chamado (lista de runs e log da ficha antiga), só por run list/view
  // e pela sentinela da cota (api …/workflows/<arquivo>/runs?per_page=1)
  assert(w.ghChamadas.length > 0, "a leitura da evidência devia usar o gh");
  for (const a of w.ghChamadas)
    assert(
      (a[0] === "run" && (a[1] === "list" || a[1] === "view")) ||
        (a[0] === "api" && RE_SENTINELA.test(a[1])),
      `gh fora do esperado: ${a.slice(0, 2).join(" ")}`,
    );
  // o run do refresco está no livro, concluído, e foi ele que decidiu a ficha
  const noLivro = await w.livro.listarRuns(WORKFLOW_DO_REFRESCO);
  assertEquals(noLivro.length, 1);
  assertEquals(noLivro[0].status, "completed");
  assertEquals(r.refrescadas.length, 1);
  assertEquals(w.orcamento.motivo(), null);
});

Deno.test("integrado: o 403 de cota do GitHub no meio do refresco fecha o orçamento e a loja fica NÃO ALCANÇADA, nunca REFRESCO_NEGATIVO", async () => {
  const w = integrado({ cotaDepoisDoDisparo: true });
  const r = await w.rodar();
  assertEquals(w.posts.length, 1);
  assertEquals(w.orcamento.motivo()?.cota, true);
  assertEquals(r.lojas[0].estado, "PARADA");
  assertEquals(r.lojas[0].motivo, MOTIVO_REFRESCO_NAO_ALCANCOU);
  assertEquals(r.rebaixadas, []);
  assertEquals(r.naoAlcancadas.length, 1);
  assertEquals(r.codigo, 1);
  assert(!JSON.stringify(r).includes(TOKEN));
});
