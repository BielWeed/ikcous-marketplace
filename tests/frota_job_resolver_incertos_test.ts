// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename, security/detect-object-injection -- teste: os caminhos são pastas temporárias criadas aqui, e as chaves indexadas são refs e ids constantes do próprio teste. */
/**
 * scripts/frota/orquestrador/job/resolver-incertos.mjs — a D11 e o B-1 (T6m da
 * SPEC-T6-FROTA-NO-JOB-01-12; B-1 do crítico de conjunto de 01/12/2026): o
 * apply INCERTO que veio de um job anterior se resolve sozinho pela
 * atomicidade do ledger, e o run dele é FECHADO NO LIVRO antes do conferir,
 * senão nenhuma ficha "a" nova valeria (a T4 faz apply em andamento vencer
 * qualquer ficha do mesmo banco).
 *
 * O QUE ESTES TESTES MEDEM (a borda, não só o caminho feliz):
 *  - o caminho inteiro com o portão de VERDADE (provaDoApply + evidenciaDaProva
 *    + fonte combinada da T4 + livro v2 + diário v1): run 1 deixa o apply
 *    incerto, run 2 restaura, fecha no livro, confere, resolve e a loja ANDA;
 *    e o controle: sem o fechamento a MESMA ficha volta SEM_EVIDENCIA;
 *  - a run 1 com o transporte local REAL (spawn dublê): saída 0 com log de
 *    1 MiB + 1 byte, e o `encerrar` com o filho vivo;
 *  - o contraexemplo: ledger sem a versão e sem trava = nunca "rodou"; a
 *    trava ocupada, ausente, ilegível ou que lança = continua parado;
 *  - o fechamento NUNCA vira sucesso, é só da PRÓPRIA loja, só de run virtual
 *    RESTAURADO (do retrato) e nunca de id real do GitHub;
 *  - a ficha tem de ser a do conferir que ESTE código disparou, posterior ao
 *    fechamento; o conferir é só leitura (nunca aplicar, nunca gravar_ledger);
 *  - resultado null não grava nada no diário; `usuario` e `host` são os do job;
 *  - apply restaurado FALHOU só entra na D11 com a marca ESTADO DESCONHECIDO, e
 *    só resolve para "rodou" (todas as versões no ledger + ficha POSITIVA); a
 *    marca é larga (o aplicar-migrations.cjs a imprime também nos bloqueios da
 *    impressão digital, que dizem "nada foi gravado"), então FALHOU NUNCA vira
 *    "nao-rodou" sozinho: o "nao-rodou" é só do INCERTO de fim desconhecido.
 */
import { EventEmitter } from "node:events";
import * as fsReal from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import {
  REPO_DA_FROTA,
  criarRitmo,
  dispararRun,
} from "../scripts/frota/orquestrador/disparar.mjs";
import { criarEvidenciaCombinada } from "../scripts/frota/orquestrador/evidencia-combinada.mjs";
import {
  WORKFLOW_DO_APPLY,
  fecharRestaurados,
  lerAppliesEmAndamentoDoLivro,
} from "../scripts/frota/orquestrador/job/fechar-restaurados.mjs";
import {
  CONCLUSAO_DO_FECHAMENTO,
  LOG_DO_FECHAMENTO,
  USUARIO_DA_AUTO_RESOLUCAO,
  resolverAppliesIncertos,
} from "../scripts/frota/orquestrador/job/resolver-incertos.mjs";
import {
  ID_BASE_DO_LIVRO,
  criarLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import {
  criarTransporteLocal,
  tituloDoRun,
} from "../scripts/frota/orquestrador/transporte-local.mjs";
import { provaDoApply } from "../scripts/frota/orquestrar-release.mjs";

const require = createRequire(import.meta.url);
const { validarCadastro } = require("../scripts/frota/lojas.cjs");
const { carregarOrgCentral } = require("../scripts/frota/org-central.cjs");

const SHA = "a".repeat(40);
const RAMO = "claude/app-major-upgrade-wmc8x2";
const REF = "nnnnnnnnnnnnnnnnnnnn"; // loja-norte
const REF_B = "ssssssssssssssssssss"; // loja-sul
const PROJETO = { [REF]: "loja-norte", [REF_B]: "loja-sul" };
const CONSULTA = "9a-fixture-aplicado";
const V1 = "20261201000000";
const V2 = "20261201000001";
const CONFERIR = "conferir-banco-da-loja.yml";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const HORA = 3_600_000;
const ID_REAL = 46_000_000_123;
const TOKEN = "token-da-org-inventado-0123456789";
const MARCA = "ESTADO DESCONHECIDO: a transação pode ter comitado";
// o final REAL da mensagem do aplicar-migrations.cjs (:443), depois do erro do banco
const FINAL_DO_ENVELOPE =
  "| ESTADO DESCONHECIDO: a transação pode ter comitado (timeout, rede ou HTTP caindo depois do envio) ou ter voltado inteira (RAISE antes do COMMIT). Este workflow não repete sozinho.";
// os bloqueios da impressão digital (impressao-digital.sql), com a marca no fim, como saem de verdade
const BLOQUEIOS_DA_IMPRESSAO_DIGITAL = {
  FP_DIVERGIU:
    "FP_DIVERGIU: a impressao digital de DEPOIS nao e a de ANTES no mesmo snapshot — o arquivo alterou dado existente. A transacao inteira volta, nada foi gravado.public.pedidos",
  FP_TABELA_AUSENTE:
    "FP_TABELA_AUSENTE: public.pedidos nao existe — impressao digital impossivel, nada foi aplicado.",
  FP_SEM_PK:
    "FP_SEM_PK: public.pedidos nao tem chave primaria — impressao digital impossivel, nada foi aplicado.",
};
const logDoBloqueio = (codigo) =>
  `FALHOU: FALHOU no apply de ${V1}_x.sql: error: ${BLOQUEIOS_DA_IMPRESSAO_DIGITAL[codigo]} ${FINAL_DO_ENVELOPE}
`;

const PASTAS = [];
const LIVROS = [];
function pasta(prefixo) {
  const p = Deno.makeTempDirSync({ prefix: `frota-job-incertos-${prefixo}-` });
  PASTAS.push(p);
  return p;
}
globalThis.addEventListener("unload", () => {
  for (const l of LIVROS) l.encerrar();
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});

/** Relógio que anda 1 s a cada leitura (o fim de um passo é sempre depois do começo). */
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

const veredito = (ref, okFalse = 0) =>
  `passo 1\nVEREDITO-CONSULTA consulta=${CONSULTA} ref=${ref} sha=${SHA} linhas=5 ok_false=${okFalse} ok_nao_booleano=0 rol=ok\nfim\n`;

const ghVazio = async (args) => {
  if (args[0] === "run" && args[1] === "list") return "[]";
  throw new Error("HTTP 404");
};

const inputsDoApply = (ref, migracoes = `${V1}_x.sql`) => ({
  projeto: PROJETO[ref],
  expected_sha: SHA,
  migracoes,
});

/** O ledger de uma loja real nunca é vazio: tem as migrations antigas (vazio = "não lido": versoesAplicadas lança). */
const ANTIGA = "20260101000000";
const textoDoLedger = (versoes) =>
  `Local | Remote | Time (UTC)\n${[ANTIGA, ...versoes].map((v) => ` ${v} | ${v} | 2026-12-01`).join("\n")}\n`;

// ----------------------------------------------------------- a run 1 (o morto)

/**
 * A execução ANTERIOR, que morreu: cada item de `applies` = { ref, migracoes?,
 * como: "em-andamento" | "failure" | "failure-<FP_CODIGO>" (o log real do
 * bloqueio da impressão digital, com a marca) | "failure-sem-marca" |
 * "log-recusado" | "success" }. O diário fica com o disparo EM_VOO (o job morreu antes de
 * anotar o fim) e o livro com o run `in_progress` ou concluído.
 */
function run1(applies) {
  const dirDiario = pasta("diario");
  const dirLivro = pasta("livro");
  const rel = relogioDe(T0);
  const caminho = path.join(dirLivro, "livro.json");
  const livro = criarLivro({ caminho, relogio: rel });
  const { diario } = abrirDiario({
    pasta: dirDiario,
    sha: SHA,
    pid: 100,
    host: "run 1",
    usuario: "job-anterior",
    processoVivo: () => false,
    relogio: rel,
  });
  const ids = [];
  for (const a of applies) {
    const inputs = inputsDoApply(a.ref, a.migracoes);
    const run = livro.registrar({
      workflow: WORKFLOW_DO_APPLY,
      displayTitle: tituloDoRun(WORKFLOW_DO_APPLY, inputs),
      headSha: SHA,
      inputs,
    });
    const id = diario.anotarDisparo(a.ref, {
      etapa: "aplicar",
      consulta: CONSULTA,
      disparo: { workflow: WORKFLOW_DO_APPLY, ref: RAMO, inputs },
    });
    diario.anotarRun(id, run.databaseId);
    if (a.como === "failure")
      livro.concluir(run.databaseId, {
        conclusion: "failure",
        log: `FALHOU: FALHOU no apply de x.sql | ${MARCA}\n`,
      });
    else if (a.como.startsWith("failure-FP_"))
      livro.concluir(run.databaseId, {
        conclusion: "failure",
        log: logDoBloqueio(a.como.slice("failure-".length)),
      });
    else if (a.como === "failure-sem-marca")
      livro.concluir(run.databaseId, {
        conclusion: "failure",
        log: "FALHOU: VERIFICAÇÃO: função de venda presencial sem EXECUTE\n",
      });
    else if (a.como === "log-recusado")
      livro.concluir(run.databaseId, {
        conclusion: "failure",
        log: "log recusado: o log tem 1048577 bytes, acima do limite de 1048576",
      });
    else if (a.como === "success")
      livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
    ids.push({ id, runId: run.databaseId, ref: a.ref });
  }
  livro.encerrar(); // o processo morreu
  diario.fechar();
  return { dirDiario, dirLivro, caminho, rel, ids };
}

// ----------------------------------------------------------- a run 2 (o novo)

const inventarioDe = (refs) => () => ({
  lojas: refs.map((ref) => ({
    ref,
    canal: { migrations: PROJETO[ref], projetosNoMesmoBanco: [] },
  })),
});

/** O transporte falso: registra o conferir no livro de verdade, e conta TODA chamada. */
function transporteFalso(
  livro,
  { ficha = {}, recusar = false, naoConcluir } = {},
) {
  const chamadas = [];
  const estados = new Map();
  const api = async ({ metodo, caminho, corpo }) => {
    chamadas.push({ metodo, caminho, corpo });
    const d = /workflows\/([^/]+)\/dispatches$/.exec(caminho);
    if (metodo === "POST" && d) {
      if (recusar)
        return { status: 422, headers: new Map(), corpo: { message: "no" } };
      const inputs = corpo.inputs;
      const run = livro.registrar({
        workflow: d[1],
        displayTitle: tituloDoRun(d[1], inputs),
        headSha: SHA,
        inputs,
      });
      const ref = Object.keys(PROJETO).find(
        (r) => PROJETO[r] === inputs.projeto,
      );
      if (naoConcluir) estados.set(run.databaseId, ["in_progress", null, d[1]]);
      else {
        livro.concluir(run.databaseId, {
          conclusion: "success",
          log: veredito(ref, ficha[ref] === "NEGATIVA" ? 1 : 0),
        });
        estados.set(run.databaseId, ["completed", "success", d[1]]);
      }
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
          head_branch: RAMO,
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
  const postsDeDispatch = () =>
    chamadas.filter((c) => c.metodo === "POST").map((c) => c.corpo);
  return { api, lerRun, chamadas, postsDeDispatch };
}

/**
 * A execução NOVA: restaura (livro e diário reabertos), fecha os restaurados
 * (T6k), cria a fonte combinada da T4 ANTES de qualquer passo, e deixa tudo
 * pronto para chamar `resolverAppliesIncertos`.
 */
async function run2(
  r1,
  { ledger = {}, ficha = {}, trava, travas, transporte = {}, refs } = {},
) {
  const rel = r1.rel;
  rel.t += HORA;
  const livro = criarLivro({ caminho: r1.caminho, relogio: rel });
  LIVROS.push(livro);
  const fonte = criarEvidenciaCombinada({
    livro,
    sha: SHA,
    rodarGh: ghVazio,
    relogio: rel,
    runsDoLivro: [900],
  });
  const retrato = await lerAppliesEmAndamentoDoLivro(livro, rel);
  const aberto = abrirDiario({
    pasta: r1.dirDiario,
    sha: SHA,
    pid: 101,
    host: "run 2",
    usuario: "restauracao",
    processoVivo: () => false,
    relogio: rel,
  }).diario;
  await fecharRestaurados({ diario: aberto, livro, relogio: rel });
  aberto.fechar();
  const m = {
    ...r1,
    rel,
    livro,
    fonte,
    retrato,
    ledger,
    trava,
    // `travas`: uma resposta por leitura (a 1ª antes do conferir, a 2ª depois; a última se repete),
    // ou uma função da ordem do que já aconteceu (a trava que MUDA com o tempo, não com a contagem)
    travas,
    lerTravaChamadas: [],
    // a ordem em que o job tocou o mundo: "trava", "conferir", "ledger"
    ordem: [],
  };
  m.transporte = transporteFalso(livro, { ficha, ...transporte });
  const todasAsRefs = refs ?? [...new Set(r1.ids.map((i) => i.ref))];
  m.deps = {
    inventario: inventarioDe(todasAsRefs),
    relogio: rel,
    portao: {
      canais: { ramoDaRelease: RAMO, validadeDaEvidenciaHoras: 6 },
      topoDoRamo: async () => SHA,
      arvoreIgual: async () => true,
      listarRuns: fonte.listarRuns,
      logDoRun: fonte.logDoRun,
      migrationList: async (ref) => {
        m.ordem.push("ledger");
        const v = m.ledger[ref];
        if (v === null || v === undefined) throw new Error("ledger ilegível");
        return textoDoLedger(v);
      },
    },
  };
  return m;
}

const chamar = (m, extra = {}) =>
  resolverAppliesIncertos({
    pasta: m.dirDiario,
    sha: SHA,
    ramo: RAMO,
    restaurado: true,
    host: "run 2",
    livro: m.livro,
    retrato: m.retrato,
    api: async (x) => {
      if (x.metodo === "POST" && /dispatches$/.test(x.caminho))
        m.ordem.push("conferir");
      return m.transporte.api(x);
    },
    lerRun: m.transporte.lerRun,
    ritmo: criarRitmo({ relogio: m.rel }),
    relogio: m.rel,
    lerTrava:
      m.trava === undefined && m.travas === undefined
        ? undefined
        : async (x) => {
            m.ordem.push("trava");
            m.lerTravaChamadas.push(x);
            const t =
              typeof m.travas === "function"
                ? m.travas(m.ordem)
                : m.travas
                  ? m.travas[
                      Math.min(m.lerTravaChamadas.length, m.travas.length) - 1
                    ]
                  : m.trava;
            if (t instanceof Error) throw t;
            return t;
          },
    deps: m.deps,
    ...extra,
  });

const LIVRE = { lida: true, livre: true };
const OCUPADA = { lida: true, livre: false };

const estadoDoDisco = (m) =>
  JSON.parse(Deno.readTextFileSync(path.join(m.dirDiario, "diario.json")));
const bytesDoDiario = (m) =>
  Deno.readTextFileSync(path.join(m.dirDiario, "diario.json"));
const disparoDe = (m, id) =>
  estadoDoDisco(m).lojas[id.split("#")[0]].disparos.find((d) => d.id === id);
const runDoLivro = async (m, runId) =>
  (
    await m.livro.listarRuns(WORKFLOW_DO_APPLY, {
      desde: 0,
      ate: Date.now() + 1e10,
    })
  ).find((r) => r.databaseId === runId);
const abrirParaVer = (m) =>
  abrirDiario({
    pasta: m.dirDiario,
    sha: SHA,
    pid: 102,
    host: "ver",
    usuario: "ver",
    processoVivo: () => false,
    relogio: m.rel,
  }).diario;

// ============================================================= o B-1 inteiro

Deno.test("B-1 (controle): SEM fechar o apply restaurado no livro, a ficha nova volta SEM_EVIDENCIA (o defeito é real)", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  // o conferir novo, direto pelo transporte falso, sem nenhum fechamento
  const d = await dispararRun({
    disparo: {
      workflow: CONFERIR,
      ref: RAMO,
      inputs: { consulta: CONSULTA, projeto: "loja-norte", expected_sha: SHA },
    },
    api: m.transporte.api,
    relogio: m.rel,
    ritmo: criarRitmo({ relogio: m.rel }),
  });
  assertEquals(d.estado, "DISPARADO");
  const disparo = estadoDoDisco(m).lojas[REF].disparos[0];
  const lida = await provaDoApply(disparo, { sha: SHA }, m.deps);
  assertEquals(lida.prova.estado, "SEM_EVIDENCIA");
});

Deno.test("B-1: run 1 deixa o apply incerto, run 2 restaura, fecha no livro, confere e RESOLVE (rodou); a loja ANDA", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  // antes: o diário pede alguém (INCERTO) e o run segue in_progress
  const { id, runId } = r1.ids[0];
  assertEquals(disparoDe(m, id).resultado.estado, "INCERTO");
  assertEquals((await runDoLivro(m, runId)).status, "in_progress");
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => [x.id, x.como]),
    [[id, "rodou"]],
  );
  assertEquals(r.parados, []);
  // o run foi fechado no livro: NUNCA com sucesso, e com o log de uma linha
  const fechado = await runDoLivro(m, runId);
  assertEquals(fechado.status, "completed");
  assertEquals(fechado.conclusion, CONCLUSAO_DO_FECHAMENTO);
  assertEquals(fechado.conclusion, "cancelled"); // o literal, não a constante
  assert(fechado.conclusion !== "success");
  assertEquals(await m.livro.logDoRun(runId), LOG_DO_FECHAMENTO);
  assertEquals(LOG_DO_FECHAMENTO.trim().split("\n").length, 1);
  assertStringIncludes(
    LOG_DO_FECHAMENTO,
    "fim desconhecido, resolvido pelo ledger",
  );
  // a resolução do diário: quem, como e a ficha que provou
  const d = disparoDe(m, id);
  assertEquals(d.resolucao.como, "rodou");
  assertEquals(d.resolucao.quem, `${USUARIO_DA_AUTO_RESOLUCAO}@run 2`);
  assertEquals(d.resolucao.prova.estado, "POSITIVA");
  assertEquals(d.resolucao.prova.ledger, { lido: true, doApply: [V1] });
  // A LOJA ANDA: nada pendente no diário
  const ver = abrirParaVer(m);
  assertEquals(ver.pendentes(), []);
  ver.fechar();
  // e o conferir foi SÓ LEITURA: um POST, do conferir, sem gravar_ledger
  const posts = m.transporte.postsDeDispatch();
  assertEquals(posts.length, 1);
  assertEquals(posts[0].inputs, {
    consulta: CONSULTA,
    projeto: "loja-norte",
    expected_sha: SHA,
  });
  assertEquals(posts[0].ref, RAMO);
  assertStringIncludes(
    m.transporte.chamadas[0].caminho,
    `/workflows/${CONFERIR}/`,
  );
});

Deno.test("B-1 + ledger sem a versão + NEGATIVA + trava LIVRE = nao-rodou (nunca rodou); a loja anda para refazer", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, {
    ledger: { [REF]: [] },
    ficha: { [REF]: "NEGATIVA" },
    trava: LIVRE,
  });
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["nao-rodou"],
  );
  const d = disparoDe(m, r1.ids[0].id);
  assertEquals(d.resolucao.como, "nao-rodou");
  assertEquals(d.resolucao.prova.estado, "NEGATIVA");
  assertEquals(d.resolucao.prova.ledger, { lido: true, doApply: [] });
  assertEquals(m.lerTravaChamadas.length, 2, "antes e depois do conferir");
  assertEquals(m.lerTravaChamadas[0].ref, REF);
  assertEquals(m.lerTravaChamadas[0].projeto, "loja-norte");
});

Deno.test("contraexemplo: ledger sem a versão, ficha NEGATIVA e SEM leitor de trava = NÃO grava nada (nunca rodou, nunca nao-rodou) e a loja fica parada", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, {
    ledger: { [REF]: [] },
    ficha: { [REF]: "NEGATIVA" },
  });
  const antes = bytesDoDiario(m);
  const r = await chamar(m); // m.trava indefinido: lerTrava não passa
  assertEquals(r.resolvidos, []);
  assertEquals(r.parados.length, 1);
  assertEquals(r.parados[0].porque, "SEM_DECISAO_DO_LEDGER");
  assertEquals(bytesDoDiario(m), antes, "resultado null: o diário não muda");
  const ver = abrirParaVer(m);
  assertEquals(ver.pendentes().length, 1);
  ver.fechar();
});

for (const [nome, trava] of [
  ["ocupada (pg_locks tem a chave 20261201,1)", OCUPADA],
  ["não lida ({lida:false})", { lida: false, livre: true }],
  ["livre sem lida", { livre: true }],
  ["com `livre` em texto", { lida: true, livre: "true" }],
  ["lançando erro", new Error("sem rede")],
  ["null", null],
]) {
  Deno.test(`trava ${nome}: o "nao-rodou" NÃO sai (continua incerto/parado) e o diário fica byte a byte`, async () => {
    const r1 = run1([{ ref: REF, como: "em-andamento" }]);
    const m = await run2(r1, {
      ledger: { [REF]: [] },
      ficha: { [REF]: "NEGATIVA" },
      trava,
    });
    const antes = bytesDoDiario(m);
    const r = await chamar(m);
    assertEquals(r.resolvidos, []);
    assertEquals(r.parados[0].porque, "SEM_DECISAO_DO_LEDGER");
    assertEquals(bytesDoDiario(m), antes);
  });
}

// ---- a trava lida ANTES e DEPOIS do conferir (T6m, achado da revisão Opus de 01/12/2026):
// um apply ainda rodando no servidor enquanto o conferir lê (ledger vazio, ficha NEGATIVA) e que
// faz COMMIT antes da leitura da trava deixaria a trava livre e geraria um "nao-rodou" falso.
// Só as DUAS leituras, exatamente { lida: true, livre: true }, liberam o "nao-rodou".
const antesDoConferir = (ordem) => !ordem.includes("conferir");
const incertoNegativo = async (travas, extra = {}) => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, {
    ledger: { [REF]: [] },
    ficha: { [REF]: "NEGATIVA" },
    travas,
    ...extra,
  });
  const antes = bytesDoDiario(m);
  const r = await chamar(m);
  return { r1, m, r, antes };
};
const naoResolveEFicaParado = (x) => {
  assertEquals(x.r.resolvidos, []);
  assertEquals(x.r.parados.length, 1);
  assertEquals(x.r.parados[0].porque, "SEM_DECISAO_DO_LEDGER");
  assertEquals(
    bytesDoDiario(x.m),
    x.antes,
    "resultado null: o diário não muda",
  );
};

Deno.test("trava OCUPADA antes do conferir e LIVRE depois (o apply comitou no meio) = INCERTO, nunca nao-rodou", async () => {
  // o apply segura a trava enquanto o conferir não saiu e comita (solta) logo depois: a trava só
  // está livre NO TEMPO depois do conferir (por isso é função da ordem, não da contagem)
  const x = await incertoNegativo((o) =>
    antesDoConferir(o) ? OCUPADA : LIVRE,
  );
  naoResolveEFicaParado(x);
  assertEquals(x.m.transporte.postsDeDispatch().length, 1, "o conferir saiu");
});

Deno.test("trava LIVRE antes do conferir e OCUPADA depois = INCERTO, nunca nao-rodou", async () => {
  // livre até o conferir; um apply que começa depois dele segura a trava
  const x = await incertoNegativo((o) =>
    antesDoConferir(o) ? LIVRE : OCUPADA,
  );
  naoResolveEFicaParado(x);
  assertEquals(x.m.lerTravaChamadas.length, 2);
});

Deno.test("trava LIVRE antes e LIVRE depois + ledger vazio + ficha NEGATIVA = nao-rodou", async () => {
  const x = await incertoNegativo([LIVRE, LIVRE]);
  assertEquals(
    x.r.resolvidos.map((y) => y.como),
    ["nao-rodou"],
  );
  assertEquals(disparoDe(x.m, x.r1.ids[0].id).resolucao.como, "nao-rodou");
  assertEquals(x.m.lerTravaChamadas.length, 2);
  for (const c of x.m.lerTravaChamadas) {
    assertEquals(c.ref, REF);
    assertEquals(c.projeto, "loja-norte");
  }
});

Deno.test("a ordem das chamadas: trava, conferir, (ledger lido), trava - a 2ª leitura vem DEPOIS do ledger", async () => {
  const x = await incertoNegativo([LIVRE, LIVRE]);
  const o = x.m.ordem;
  assertEquals(o.filter((e) => e === "conferir").length, 1);
  assertEquals(o.filter((e) => e === "trava").length, 2);
  assertEquals(o[0], "trava", `a 1ª leitura abre a ordem: ${o.join(",")}`);
  assertEquals(
    o[1],
    "conferir",
    `...e o conferir vem logo depois: ${o.join(",")}`,
  );
  assertEquals(
    o[o.length - 1],
    "trava",
    `...e a última coisa é a 2ª leitura: ${o.join(",")}`,
  );
  assert(
    o.includes("ledger"),
    "o ledger foi lido entre o conferir e a 2ª leitura da trava",
  );
  assert(o.lastIndexOf("ledger") < o.lastIndexOf("trava"));
});

// 1ª leitura ruim: o conferir AINDA sai (o "rodou" não depende da trava e precisa dele), mas o
// "nao-rodou" não sai por nada, e a 2ª leitura nem se faz (a leitura de antes já fechou a porta)
for (const [nome, antes] of [
  ["lançando erro", new Error("sem rede")],
  ["{lida:false}", { lida: false, livre: true }],
  ["null", null],
  ["sem `lida`", { livre: true }],
  ["`livre` em texto", { lida: true, livre: "true" }],
  ["ocupada", OCUPADA],
]) {
  Deno.test(`1ª leitura da trava ${nome} e a 2ª LIVRE = INCERTO: o conferir sai, a 2ª leitura não se faz`, async () => {
    const x = await incertoNegativo([antes, LIVRE]);
    naoResolveEFicaParado(x);
    assertEquals(x.m.transporte.postsDeDispatch().length, 1);
    assertEquals(x.m.lerTravaChamadas.length, 1);
  });
}

for (const [nome, depois] of [
  ["lançando erro", new Error("sem rede")],
  ["{lida:false}", { lida: false, livre: true }],
  ["null", null],
  ["sem `lida`", { livre: true }],
  ["`livre` em texto", { lida: true, livre: "true" }],
]) {
  Deno.test(`2ª leitura da trava ${nome} e a 1ª LIVRE = INCERTO`, async () => {
    const x = await incertoNegativo([LIVRE, depois]);
    naoResolveEFicaParado(x);
    assertEquals(x.m.lerTravaChamadas.length, 2);
  });
}

Deno.test("1ª leitura da trava ruim NÃO tira o rodou: todas as versões no ledger + POSITIVA resolvem, com UMA leitura só", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, {
    ledger: { [REF]: [V1] },
    travas: [new Error("sem rede"), OCUPADA],
  });
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou"],
  );
  assertEquals(m.lerTravaChamadas.length, 1, "o ledger completo não pede a 2ª");
});

Deno.test("trava ocupada NÃO atrapalha o rodou: todas as versões no ledger + POSITIVA são COMMITs feitos", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] }, trava: OCUPADA });
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou"],
  );
});

Deno.test("ledger com a versão mas ficha NEGATIVA (contradição) = parado; ledger PARCIAL (2 arquivos, 1 no ledger) = parado; ledger ilegível = parado", async () => {
  for (const [ledger, ficha, migracoes] of [
    [[V1], "NEGATIVA", `${V1}_x.sql`],
    [[V1], "POSITIVA", `${V1}_x.sql,${V2}_y.sql`],
    [null, "POSITIVA", `${V1}_x.sql`],
  ]) {
    const r1 = run1([{ ref: REF, como: "em-andamento", migracoes }]);
    const m = await run2(r1, {
      ledger: { [REF]: ledger },
      ficha: { [REF]: ficha },
      trava: LIVRE,
    });
    const antes = bytesDoDiario(m);
    const r = await chamar(m);
    assertEquals(r.resolvidos, [], JSON.stringify(ledger));
    assertEquals(r.parados.length, 1);
    assertEquals(bytesDoDiario(m), antes);
  }
});

Deno.test("ledger com TODAS as versões de um apply de 2 arquivos + POSITIVA = rodou", async () => {
  const r1 = run1([
    { ref: REF, como: "em-andamento", migracoes: `${V1}_x.sql,${V2}_y.sql` },
  ]);
  const m = await run2(r1, { ledger: { [REF]: [V1, V2] } });
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou"],
  );
});

Deno.test("migracoes fora do padrão (rollback-manual, sem versão) = parado: o ledger não se monta (versoes ≠ migracoes)", async () => {
  for (const migracoes of [
    "rollback-manual-20261201000000_x.sql",
    `${V1}_x.sql,coisa.sql`,
    "",
  ]) {
    const r1 = run1([{ ref: REF, como: "em-andamento", migracoes }]);
    const m = await run2(r1, { ledger: { [REF]: [V1] } });
    const antes = bytesDoDiario(m);
    const r = await chamar(m);
    assertEquals(r.resolvidos, [], migracoes);
    assertEquals(r.parados[0].porque, "MIGRACOES_FORA_DO_PADRAO");
    assertEquals(bytesDoDiario(m), antes);
    assertEquals(m.transporte.chamadas, [], "nem o conferir é disparado");
  }
});

// ===================================================== o fechamento do livro

Deno.test("o fechamento é só do apply da PRÓPRIA loja INCERTO: run de loja cujo diário diz outra coisa, ou sem disparo no diário, fica in_progress", async () => {
  const r1 = run1([
    { ref: REF, como: "em-andamento" },
    { ref: REF_B, como: "em-andamento" },
  ]);
  // o diário da loja B diz FALHOU (e não INCERTO) para um run que o livro tem em andamento:
  // contradição que não se fecha
  const ab = abrirDiario({
    pasta: r1.dirDiario,
    sha: SHA,
    pid: 100,
    host: "x",
    usuario: "x",
    processoVivo: () => false,
    relogio: r1.rel,
  }).diario;
  ab.fechar();
  const m = await run2(r1, { ledger: { [REF]: [V1], [REF_B]: [V1] } });
  // troca à mão no diário: B vira FALHOU simples (como o T6k nunca faria)
  const est = estadoDoDisco(m);
  est.lojas[REF_B].disparos[0].resultado = {
    estado: "FALHOU",
    motivo: null,
    conclusao: "failure",
  };
  Deno.writeTextFileSync(
    path.join(m.dirDiario, "diario.json"),
    `${JSON.stringify(est, null, 2)}\n`,
  );
  // e um run órfão do livro sem disparo nenhum no diário
  const orfao = m.livro.registrar({
    workflow: WORKFLOW_DO_APPLY,
    displayTitle: tituloDoRun(WORKFLOW_DO_APPLY, inputsDoApply(REF)),
    headSha: SHA,
    inputs: inputsDoApply(REF),
  });
  const retratoComOrfao = await lerAppliesEmAndamentoDoLivro(m.livro, m.rel);
  const r = await chamar(m, { retrato: retratoComOrfao });
  assertEquals(
    r.fechadosNoLivro.map((x) => x.id),
    [r1.ids[0].id],
  );
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "completed");
  assertEquals((await runDoLivro(m, r1.ids[1].runId)).status, "in_progress");
  assertEquals((await runDoLivro(m, orfao.databaseId)).status, "in_progress");
});

Deno.test("run in_progress que NÃO está no retrato (nasceu depois: é do job NOVO) nunca é fechado", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  // o retrato foi tirado ANTES de qualquer passo: aqui o simulamos vazio, como
  // se o run em andamento fosse deste job
  const r = await chamar(m, { retrato: [] });
  assertEquals(r.fechadosNoLivro, []);
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "in_progress");
  assertEquals(
    m.transporte.chamadas,
    [],
    "sem run fechado não há conferir: a ficha seria SEM_EVIDENCIA",
  );
  assertEquals(r.parados[0].porque, "RUN_EM_ANDAMENTO_NAO_FECHADO");
});

Deno.test("id REAL do GitHub (< 2^52) INCERTO nunca é fechado nem conferido", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const est = estadoDoDisco(m);
  est.lojas[REF].disparos[0].runId = ID_REAL;
  Deno.writeTextFileSync(
    path.join(m.dirDiario, "diario.json"),
    `${JSON.stringify(est, null, 2)}\n`,
  );
  const antes = bytesDoDiario(m);
  const r = await chamar(m);
  assertEquals(r.fechadosNoLivro, []);
  assertEquals(r.resolvidos, []);
  assertEquals(m.transporte.chamadas, []);
  assertEquals(bytesDoDiario(m), antes);
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "in_progress");
});

Deno.test("ficha de run do livro cujo TÍTULO não é o do disparo (outros inputs) é recusada: RUN_NAO_E_DO_DISPARO, sem conferir e sem gravar, mesmo com o ledger dizendo `rodou`", async () => {
  for (const mudanca of [
    { migracoes: `${V2}_outro.sql` }, // outro arquivo: o título do run do livro não bate
    { projeto: PROJETO[REF_B] }, // outra loja
  ]) {
    const r1 = run1([{ ref: REF, como: "em-andamento" }]);
    const m = await run2(r1, { ledger: { [REF]: [V2] }, ficha: {} });
    // o run do livro já TERMINOU (senão pararia por outro motivo: em andamento não fechado)
    m.livro.concluir(r1.ids[0].runId, {
      conclusion: "cancelled",
      log: "terminou sem confirmar\n",
    });
    // e o diário passa a pedir OUTRA coisa que a do run: título diferente
    const est = estadoDoDisco(m);
    Object.assign(est.lojas[REF].disparos[0].inputs, mudanca);
    Deno.writeTextFileSync(
      path.join(m.dirDiario, "diario.json"),
      `${JSON.stringify(est, null, 2)}\n`,
    );
    const antes = bytesDoDiario(m);
    const caso = JSON.stringify(mudanca);
    const r = await chamar(m, { retrato: [] });
    assertEquals(r.resolvidos, [], caso);
    assertEquals(r.parados, [], caso);
    assertEquals(
      r.ignorados.map((x) => x.porque),
      ["RUN_NAO_E_DO_DISPARO"],
      caso,
    );
    assertEquals(m.transporte.chamadas, [], `${caso}: nem o conferir sai`);
    assertEquals(bytesDoDiario(m), antes, caso);
  }
});

Deno.test("o fechamento NUNCA produz sucesso:conclusão não é success mesmo quando o ledger confirma tudo", async () => {
  // a constante é LITERALMENTE "cancelled": `neutral` e `skipped` o GitHub trata como "passou"
  assertEquals(CONCLUSAO_DO_FECHAMENTO, "cancelled");
  assert(CONCLUSAO_DO_FECHAMENTO !== "success");
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  await chamar(m);
  const f = await runDoLivro(m, r1.ids[0].runId);
  assert(f.conclusion !== "success");
  // e o que ficou GRAVADO no livro, em disco, é o literal (não a constante comparada a si mesma)
  assertEquals(f.conclusion, "cancelled");
  const emDisco = JSON.parse(Deno.readTextFileSync(m.caminho));
  assertStringIncludes(JSON.stringify(emDisco), '"conclusion":"cancelled"');
  // e relido numa execução seguinte pelo vocabulário do esperar.mjs: nunca SUCESSO
  const { esperarRun } = await import(
    "../scripts/frota/orquestrador/esperar.mjs"
  );
  const w = await esperarRun({
    id: f.databaseId,
    etapa: "aplicar",
    lerRun: async () => ({
      databaseId: f.databaseId,
      status: f.status,
      conclusion: f.conclusion,
    }),
    relogio: {
      agora: () => 0,
      dormir: () => {
        throw new Error("não espera");
      },
    },
  });
  assert(w.estado !== "SUCESSO");
});

Deno.test("o fechamento do livro NÃO vale como prova sozinho: sem o conferir (ficha) o run fechado não resolve nada", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  // o conferir é recusado pela API: nenhuma ficha nasce
  const m = await run2(r1, {
    ledger: { [REF]: [V1] },
    transporte: { recusar: true },
  });
  const antes = estadoDoDisco(m);
  const r = await chamar(m);
  assertEquals(r.fechadosNoLivro.length, 1, "o livro foi fechado");
  assertEquals(r.resolvidos, [], "mas nada se resolve sem a ficha nova");
  assertEquals(r.parados[0].porque, "CONFERIR_NAO_SAIU");
  assertEquals(estadoDoDisco(m), antes);
});

Deno.test("conferir que não termina (PRAZO) = parado, nada gravado no diário", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, {
    ledger: { [REF]: [V1] },
    transporte: { naoConcluir: true },
  });
  const antes = estadoDoDisco(m);
  const r = await chamar(m);
  assertEquals(r.resolvidos, []);
  assertEquals(r.parados[0].porque, "CONFERIR_NAO_TERMINOU");
  assertEquals(estadoDoDisco(m), antes);
});

// ================================================== a ficha e quem a prova

const provaFalsa = (m, mudar) => async (d, a, deps) => {
  const real = await provaDoApply(d, a, deps);
  return mudar(real, m);
};

Deno.test("ficha ANTERIOR ao fechamento do livro não vale (mesmo com o runId do conferir disparado e depois do disparo do diário)", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  m.deps.provaDoApply = provaFalsa(m, (real) => ({
    ...real,
    // depois do disparo do diário, mas ANTES do fechamento (que é de agora)
    prova: { ...real.prova, criadoEm: new Date(T0 + 60_000).toISOString() },
  }));
  const antes = estadoDoDisco(m);
  const r = await chamar(m);
  assertEquals(r.resolvidos, []);
  assertEquals(r.parados[0].porque, "FICHA_ANTERIOR_AO_FECHAMENTO");
  assertEquals(estadoDoDisco(m), antes);
});

Deno.test("ficha NO MESMO INSTANTE do fechamento também não vale (posterior = estritamente depois)", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  m.deps.provaDoApply = provaFalsa(m, async (real, mm) => {
    const f = await runDoLivro(mm, r1.ids[0].runId);
    return { ...real, prova: { ...real.prova, criadoEm: f.updatedAt } };
  });
  const r = await chamar(m);
  assertEquals(r.resolvidos, []);
  assertEquals(r.parados[0].porque, "FICHA_ANTERIOR_AO_FECHAMENTO");
});

Deno.test("ficha de OUTRO run que não o conferir que este código disparou = parado", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  m.deps.provaDoApply = provaFalsa(m, (real) => ({
    ...real,
    prova: { ...real.prova, runId: real.prova.runId + 1 },
  }));
  const antes = estadoDoDisco(m);
  const r = await chamar(m);
  assertEquals(r.resolvidos, []);
  assertEquals(r.parados[0].porque, "FICHA_DE_OUTRO_RUN");
  assertEquals(estadoDoDisco(m), antes);
});

Deno.test("ficha SEM_EVIDENCIA (não conclusiva) = parado como SEM_DECISAO_DO_LEDGER, não como ficha de outro run", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  m.deps.provaDoApply = provaFalsa(m, (real) => ({
    ...real,
    prova: {
      ...real.prova,
      estado: "SEM_EVIDENCIA",
      runId: null,
      criadoEm: null,
    },
  }));
  const antes = estadoDoDisco(m);
  const r = await chamar(m);
  assertEquals(r.resolvidos, []);
  assertEquals(r.parados[0].porque, "SEM_DECISAO_DO_LEDGER");
  assertEquals(estadoDoDisco(m), antes);
});

Deno.test("provaDoApply devolvendo `problema` ou lançando = parado (SEM_PROVA), nada gravado", async () => {
  for (const prova of [
    async () => ({ problema: "o inventário não foi lido" }),
    async () => {
      throw new Error("estourou");
    },
    async () => null,
  ]) {
    const r1 = run1([{ ref: REF, como: "em-andamento" }]);
    const m = await run2(r1, { ledger: { [REF]: [V1] } });
    m.deps.provaDoApply = prova;
    const antes = estadoDoDisco(m);
    const r = await chamar(m);
    assertEquals(r.resolvidos, []);
    assertEquals(r.parados[0].porque, "SEM_PROVA");
    assertEquals(estadoDoDisco(m), antes);
  }
});

Deno.test("o conferir é SÓ LEITURA: só o workflow conferir, nunca aplicar, nunca gravar_ledger nem confirmar, em todo cenário", async () => {
  const r1 = run1([
    { ref: REF, como: "em-andamento" },
    { ref: REF_B, como: "failure" },
  ]);
  const m = await run2(r1, { ledger: { [REF]: [V1], [REF_B]: [V1] } });
  await chamar(m);
  const posts = m.transporte.postsDeDispatch();
  assertEquals(posts.length, 2);
  for (const p of posts) {
    assert(!Object.hasOwn(p.inputs, "gravar_ledger"));
    assert(!Object.hasOwn(p.inputs, "confirmar"));
    assertEquals(Object.keys(p.inputs).sort(), [
      "consulta",
      "expected_sha",
      "projeto",
    ]);
  }
  for (const c of m.transporte.chamadas)
    assert(!c.caminho.includes("aplicar-migrations"), c.caminho);
  for (const c of m.transporte.chamadas)
    assert(!c.caminho.includes("publicar-functions"), c.caminho);
  assert(c0(m).caminho.startsWith(`repos/${REPO_DA_FROTA}/actions/`));
});
const c0 = (m) => m.transporte.chamadas[0];

// ============================================== apply restaurado FALHOU (T6w)

Deno.test("apply restaurado `failure` COM a marca ESTADO DESCONHECIDO e o ledger dizendo que o banco mudou NÃO fica FALHOU simples: rodou", async () => {
  const r1 = run1([{ ref: REF, como: "failure" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  assertEquals(disparoDe(m, r1.ids[0].id).resultado.estado, "FALHOU"); // a T6k
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou"],
  );
  assertEquals(r.fechadosNoLivro, [], "já estava concluído: nada a fechar");
  assertEquals(disparoDe(m, r1.ids[0].id).resolucao.como, "rodou");
});

// A marca "ESTADO DESCONHECIDO" é larga: o aplicar-migrations.cjs (:443) a imprime para
// QUALQUER erro do envelope que não seja da trava, inclusive os bloqueios da impressão
// digital, cuja própria mensagem diz "nada foi gravado". A prova BEGIN/ROLLBACK roda SEM
// a impressão digital, então uma migration que altera linhas existentes passa nela e
// falha sempre igual no envelope. Se o FALHOU virasse "nao-rodou", a loja voltaria a
// disparar o mesmo apply a cada job (fere a D-1: falha não se repete sozinha).
for (const codigo of Object.keys(BLOQUEIOS_DA_IMPRESSAO_DIGITAL)) {
  Deno.test(`FALHOU com o log REAL de ${codigo} (a marca + "nada foi gravado"), ledger vazio, NEGATIVA e trava LIVRE = NÃO resolve (null): a loja segue parada, e a 2ª passada também`, async () => {
    const r1 = run1([{ ref: REF, como: `failure-${codigo}` }]);
    // o log gravado é o real: tem a marca E o bloqueio
    const m = await run2(r1, {
      ledger: { [REF]: [] },
      ficha: { [REF]: "NEGATIVA" },
      trava: LIVRE,
    });
    const log = await m.livro.logDoRun(r1.ids[0].runId);
    assertStringIncludes(log, "ESTADO DESCONHECIDO");
    assertStringIncludes(log, codigo);
    assertEquals(disparoDe(m, r1.ids[0].id).resultado.estado, "FALHOU");
    const antes = bytesDoDiario(m);
    for (const passada of [1, 2]) {
      const r = await chamar(m);
      assertEquals(r.resolvidos, [], `passada ${passada}`);
      assertEquals(r.parados.length, 1, `passada ${passada}`);
      assertEquals(r.parados[0].porque, "SEM_DECISAO_DO_LEDGER");
      assertEquals(bytesDoDiario(m), antes, "nada gravado no diário");
      assertEquals(disparoDe(m, r1.ids[0].id).resolucao, undefined);
    }
    // nada de apply: todo disparo desta peça é o conferir (só leitura), nunca o apply de novo
    for (const p of m.transporte.postsDeDispatch())
      assertEquals(Object.keys(p.inputs).sort(), [
        "consulta",
        "expected_sha",
        "projeto",
      ]);
    for (const c of m.transporte.chamadas)
      assert(!c.caminho.includes(WORKFLOW_DO_APPLY), c.caminho);
  });
}

Deno.test("FALHOU com a marca: o ÚNICO desfecho automático é o rodou; ledger vazio+POSITIVA, completo+NEGATIVA, parcial+POSITIVA e ledger ilegível = null (trava LIVRE em todos)", async () => {
  for (const [ledger, ficha, migracoes] of [
    [[], "POSITIVA", `${V1}_x.sql`],
    [[V1], "NEGATIVA", `${V1}_x.sql`],
    [[V1], "POSITIVA", `${V1}_x.sql,${V2}_y.sql`],
    [[], "NEGATIVA", `${V1}_x.sql,${V2}_y.sql`],
    [null, "POSITIVA", `${V1}_x.sql`],
  ]) {
    const r1 = run1([{ ref: REF, como: "failure", migracoes }]);
    const m = await run2(r1, {
      ledger: { [REF]: ledger },
      ficha: { [REF]: ficha },
      trava: LIVRE,
    });
    const antes = bytesDoDiario(m);
    const r = await chamar(m);
    const caso = JSON.stringify([ledger, ficha, migracoes]);
    assertEquals(r.resolvidos, [], caso);
    assertEquals(r.parados.length, 1, caso);
    assertEquals(bytesDoDiario(m), antes, caso);
  }
});

Deno.test("INCERTO de fim desconhecido (de verdade) segue podendo ser nao-rodou, mas o MESMO ledger vazio+NEGATIVA+trava LIVRE num FALHOU não", async () => {
  const r1 = run1([
    { ref: REF, como: "em-andamento" },
    { ref: REF_B, como: "failure" },
  ]);
  const m = await run2(r1, {
    ledger: { [REF]: [], [REF_B]: [] },
    ficha: { [REF]: "NEGATIVA", [REF_B]: "NEGATIVA" },
    trava: LIVRE,
  });
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => [x.loja, x.como]),
    [[REF, "nao-rodou"]],
  );
  assertEquals(
    r.parados.map((x) => [x.loja, x.porque]),
    [[REF_B, "SEM_DECISAO_DO_LEDGER"]],
  );
  // o leitor de trava só foi chamado para o INCERTO (as duas leituras, antes e depois do conferir)
  assertEquals(
    m.lerTravaChamadas.map((x) => x.ref),
    [REF, REF],
  );
});

Deno.test("apply restaurado `failure` SEM a marca (ex.: a VERIFICAÇÃO depois do commit falhou) segue FALHOU: nem conferir, nem resolver", async () => {
  for (const como of ["failure-sem-marca", "log-recusado"]) {
    const r1 = run1([{ ref: REF, como }]);
    const m = await run2(r1, { ledger: { [REF]: [V1] } });
    const antes = bytesDoDiario(m);
    const r = await chamar(m);
    assertEquals(r.resolvidos, [], como);
    assertEquals(m.transporte.chamadas, [], `${como}: nenhum disparo`);
    assertEquals(bytesDoDiario(m), antes);
    assertEquals(disparoDe(m, r1.ids[0].id).resultado.estado, "FALHOU");
  }
});

Deno.test("apply restaurado SUCESSO (livro `completed success`) não é incerto: intocado, nenhum conferir", async () => {
  const r1 = run1([{ ref: REF, como: "success" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const antes = bytesDoDiario(m);
  const r = await chamar(m);
  assertEquals(r.resolvidos, []);
  assertEquals(m.transporte.chamadas, []);
  assertEquals(bytesDoDiario(m), antes);
});

// ================================================= retomada, ordem e idempotência

Deno.test("resultado null numa passada, trava livre na seguinte: a 2ª passada resolve SEM fechar de novo (o run já está fechado com o log do T6m)", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, {
    ledger: { [REF]: [] },
    ficha: { [REF]: "NEGATIVA" },
    trava: OCUPADA,
  });
  const a = await chamar(m);
  assertEquals(a.resolvidos, []);
  assertEquals(a.fechadosNoLivro.length, 1);
  // a transação do Supabase terminou: a trava soltou e (nada comitou)
  m.trava = LIVRE;
  const retrato2 = await lerAppliesEmAndamentoDoLivro(m.livro, m.rel);
  assertEquals(retrato2, [], "o run já não está em andamento");
  // com o retrato VELHO (o da run 2, ainda com o run) também não fecha duas vezes
  const b = await chamar(m, { retrato: m.retrato });
  assertEquals(b.fechadosNoLivro, [], "não fecha duas vezes");
  assertEquals(b.parados, [], "e o run já fechado não é erro");
  assertEquals(
    b.resolvidos.map((x) => x.como),
    ["nao-rodou"],
  );
});

Deno.test("rodar duas vezes depois de resolvido = nada a fazer: nenhuma chamada, diário byte a byte", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  await chamar(m);
  const depois = bytesDoDiario(m);
  const n = m.transporte.chamadas.length;
  const r = await chamar(m, { retrato: [] });
  assertEquals(r, {
    resolvidos: [],
    parados: [],
    fechadosNoLivro: [],
    ignorados: r.ignorados,
    conferirsDisparados: 0,
    conferirsReaproveitados: 0,
  });
  assertEquals(m.transporte.chamadas.length, n);
  assertEquals(bytesDoDiario(m), depois);
});

Deno.test("apply já resolvido à mão com o run ainda in_progress: o livro é FECHADO (senão trava a ficha), sem conferir e sem mexer no diário", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const ab = abrirDiario({
    pasta: m.dirDiario,
    sha: SHA,
    pid: 103,
    host: "x",
    usuario: "dono",
    processoVivo: () => false,
    relogio: m.rel,
  }).diario;
  ab.resolverIncerto(r1.ids[0].id, { comoFoi: "conferi o Actions" });
  ab.fechar();
  const antes = bytesDoDiario(m);
  const r = await chamar(m);
  assertEquals(
    r.fechadosNoLivro.map((x) => x.id),
    [r1.ids[0].id],
  );
  assertEquals(r.fechadosNoLivro[0].apenasFechou, true);
  assertEquals(r.resolvidos, []);
  assertEquals(m.transporte.chamadas, []);
  assertEquals(bytesDoDiario(m), antes);
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "completed");
});

Deno.test("dois applies INCERTOS no MESMO banco: os dois são fechados ANTES do 1º conferir (senão um trava a ficha do outro) e os dois resolvem", async () => {
  const r1 = run1([
    { ref: REF, como: "em-andamento", migracoes: `${V1}_x.sql` },
    { ref: REF, como: "em-andamento", migracoes: `${V2}_y.sql` },
  ]);
  const m = await run2(r1, { ledger: { [REF]: [V1, V2] } });
  const r = await chamar(m);
  assertEquals(r.fechadosNoLivro.length, 2);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou", "rodou"],
  );
  const ver = abrirParaVer(m);
  assertEquals(ver.pendentes(), []);
  ver.fechar();
});

Deno.test("duas lojas: uma resolve e a outra fica parada (ledger parcial); a parada não leva a outra junto", async () => {
  const r1 = run1([
    { ref: REF, como: "em-andamento" },
    { ref: REF_B, como: "em-andamento", migracoes: `${V1}_x.sql,${V2}_y.sql` },
  ]);
  const m = await run2(r1, { ledger: { [REF]: [V1], [REF_B]: [V1] } });
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.loja),
    [REF],
  );
  assertEquals(
    r.parados.map((x) => x.loja),
    [REF_B],
  );
  assertEquals(disparoDe(m, r1.ids[1].id).resolucao, undefined);
});

// ====================================================== entradas e identidade

Deno.test("sem diário restaurado (restaurado:false, ou diario.json ausente): devolve vazio, não abre diário, não chama nada", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const r = await chamar(m, { restaurado: false });
  assertEquals(r.resolvidos, []);
  assertEquals(m.transporte.chamadas, []);
  const vazia = pasta("vazia");
  const r2 = await chamar(m, { pasta: vazia });
  assertEquals(r2.resolvidos, []);
  assertEquals(fsReal.readdirSync(vazia), [], "não criou diário vazio");
});

Deno.test("diário da pasta travado por outro processo = lança com codigo 2 (a T6v não pode segurá-lo)", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const preso = abrirDiario({
    pasta: m.dirDiario,
    sha: SHA,
    pid: 4242,
    host: "outra-maquina",
    usuario: "x",
    relogio: m.rel,
  }).diario;
  try {
    const e = await assertRejects(() => chamar(m));
    assertEquals(e.codigo, 2);
    assertEquals(e.motivo, "DIARIO_RECUSOU");
  } finally {
    preso.fechar();
  }
  assertEquals(m.transporte.chamadas, []);
  assertEquals(
    (await runDoLivro(m, r1.ids[0].runId)).status,
    "in_progress",
    "nada foi fechado",
  );
});

Deno.test("entradas tortas lançam (codigo 2) antes de qualquer leitura ou chamada", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  for (const mudanca of [
    { sha: "curto" },
    { ramo: "" },
    { host: "" },
    { host: "run\n2" },
    { retrato: "x" },
    { livro: {} },
    { api: undefined },
    { lerRun: undefined },
    { ritmo: {} },
    { relogio: {} },
    { lerTrava: "x" },
    { pasta: "" },
  ]) {
    const e = await assertRejects(
      () => chamar(m, mudanca),
      Error,
      "",
      JSON.stringify(Object.keys(mudanca)),
    );
    assertEquals(e.codigo, 2, JSON.stringify(Object.keys(mudanca)));
  }
  assertEquals(m.transporte.chamadas, []);
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "in_progress");
});

Deno.test("o usuário gravado é o do job e o host é o informado (a resolução fica auditável)", async () => {
  assertEquals(USUARIO_DA_AUTO_RESOLUCAO, "frota-no-job (ledger atômico)");
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  await chamar(m, { host: "run 987654" });
  assertEquals(
    disparoDe(m, r1.ids[0].id).resolucao.quem,
    "frota-no-job (ledger atômico)@run 987654",
  );
  assertStringIncludes(disparoDe(m, r1.ids[0].id).resolucao.motivo, "D11");
});

Deno.test("o motivo gravado cabe no diário (≤ 500) e não tem controle nem segredo", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  await chamar(m);
  const motivo = disparoDe(m, r1.ids[0].id).resolucao.motivo;
  assert(motivo.length <= 500);
  assert(!/[\p{Cc}\p{Cf}]/u.test(motivo));
});

// ===================================== run 1 com o transporte local de verdade

const CADASTRO = validarCadastro({
  lojas: {
    "loja-norte": {
      ref: REF,
      classe: "assinante",
      apelido: "Norte",
      segredoDoToken: carregarOrgCentral().segredoDoGitHub,
      functionsNomeadas: false,
    },
  },
});

class FilhoFalso extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.fechado = false;
  }
  escrever(texto) {
    this.stdout.emit("data", new TextEncoder().encode(texto));
  }
  terminar(codigo = 0, sinal = null) {
    if (this.fechado) return;
    this.fechado = true;
    this.emit("close", codigo, sinal);
  }
}

function transporteReal(livro, dirPasta, _rel, { automatico = null } = {}) {
  let pid = 5000;
  const filhos = [];
  const spawn = (comando, args) => {
    const f = new FilhoFalso(++pid);
    filhos.push({ comando, args, f });
    if (automatico)
      setTimeout(() => {
        automatico(f);
      }, 0);
    return f;
  };
  const raiz = pasta("raiz");
  fsReal.mkdirSync(path.join(raiz, "supabase"), { recursive: true });
  const t = criarTransporteLocal({
    sha: SHA,
    ramo: RAMO,
    raizDoRepo: raiz,
    pasta: dirPasta,
    livro,
    tokenDaOrg: TOKEN,
    spawn,
    cadastro: CADASTRO,
    ambienteBase: { PATH: "/bin", HOME: "/h" },
    // o SIGKILL do grupo fecha o filho (sinal), como no sistema de verdade
    matarGrupo: (pid, sinal) =>
      filhos.find((x) => x.f.pid === pid)?.f.terminar(null, sinal),
    eco: () => {},
  });
  return { t, filhos };
}

/** Uma run 1 inteira com o transporte real: o apply sai do loja.mjs (diário + dispararRun). */
async function run1ComTransporte(cenario) {
  const dirDiario = pasta("diario");
  const dirLivro = pasta("livro");
  const rel = relogioDe(T0);
  const caminho = path.join(dirLivro, "livro.json");
  const livro = criarLivro({ caminho, relogio: rel });
  const { diario } = abrirDiario({
    pasta: dirDiario,
    sha: SHA,
    pid: 100,
    host: "run 1",
    usuario: "job-anterior",
    processoVivo: () => false,
    relogio: rel,
  });
  const { t, filhos } = transporteReal(livro, pasta("passos"), rel);
  const inputs = inputsDoApply(REF);
  const id = diario.anotarDisparo(REF, {
    etapa: "aplicar",
    consulta: CONSULTA,
    disparo: { workflow: WORKFLOW_DO_APPLY, ref: RAMO, inputs },
  });
  const d = await dispararRun({
    disparo: { workflow: WORKFLOW_DO_APPLY, ref: RAMO, inputs },
    api: t.api,
    relogio: rel,
    ritmo: criarRitmo({ relogio: rel }),
  });
  assertEquals(d.estado, "DISPARADO");
  diario.anotarRun(id, d.runId);
  await cenario({ t, filhos, d });
  // o job morre: nada mais é anotado (nem o fim do disparo)
  livro.encerrar();
  diario.fechar();
  return {
    dirDiario,
    dirLivro,
    caminho,
    rel,
    ids: [{ id, runId: d.runId, ref: REF }],
  };
}

const escoar = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((ok) => setTimeout(ok, 0));
};

Deno.test("E2E (T6w): run 1 com o apply que SAI 0 e log de 1 MiB + 1 byte (o banco mudou) -> run 2 resolve pelo ledger (rodou) e a loja anda", async () => {
  const r1 = await run1ComTransporte(async ({ filhos }) => {
    filhos[0].f.escrever("x".repeat(1024 * 1024 + 1));
    filhos[0].f.terminar(0);
    await escoar();
  });
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  assertEquals(disparoDe(m, r1.ids[0].id).resultado.estado, "INCERTO");
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "in_progress");
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou"],
  );
  const ver = abrirParaVer(m);
  assertEquals(ver.pendentes(), []);
  ver.fechar();
});

Deno.test("E2E: run 1 com o apply MORTO pelo encerrar (filho vivo) -> run 2 vê que NADA comitou (ledger vazio, NEGATIVA, trava livre) e libera o refazer (nao-rodou)", async () => {
  const r1 = await run1ComTransporte(async ({ t }) => {
    await t.encerrar({ motivo: "prazo do job", esperaMs: 0 });
  });
  const m = await run2(r1, {
    ledger: { [REF]: [] },
    ficha: { [REF]: "NEGATIVA" },
    trava: LIVRE,
  });
  assertEquals((await runDoLivro(m, r1.ids[0].runId)).status, "in_progress");
  const r = await chamar(m);
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["nao-rodou"],
  );
});

Deno.test("E2E: o conferir da run 2 sai pelo transporte REAL (filho do conferir, ambiente sem gravar_ledger) e a ficha vale", async () => {
  const r1 = await run1ComTransporte(async ({ filhos }) => {
    filhos[0].f.escrever("x".repeat(1024 * 1024 + 1));
    filhos[0].f.terminar(0);
    await escoar();
  });
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const filhos = [];
  const real = transporteReal(m.livro, pasta("passos2"), m.rel, {
    automatico: (f) => {
      f.escrever(veredito(REF));
      f.terminar(0);
    },
  });
  filhos.push(real.filhos);
  const r = await chamar(m, { api: real.t.api, lerRun: real.t.lerRun });
  assertEquals(
    r.resolvidos.map((x) => x.como),
    ["rodou"],
  );
  assertEquals(real.filhos.length, 1);
  assertEquals(real.filhos[0].args, ["scripts/publicacao/conferir-banco.cjs"]);
});

// =============================================== ordem do job (T6k -> T6m)

Deno.test("fechar-restaurados na hora errada fecharia o disparo do job NOVO: a ordem é restaurar -> fechar -> T6m, e o diário aberto por quem chama o T6m já tem o INCERTO", async () => {
  const r1 = run1([{ ref: REF, como: "em-andamento" }]);
  const m = await run2(r1, { ledger: { [REF]: [V1] } });
  const est = estadoDoDisco(m).lojas[REF].disparos[0];
  assertEquals(est.situacao, "TERMINOU");
  assertEquals(est.resultado.motivo, "JOB_ANTERIOR_MORREU");
  assert(ehIdSeguro(est.runId));
});
const ehIdSeguro = (id) => Number.isSafeInteger(id) && id >= ID_BASE_DO_LIVRO;
