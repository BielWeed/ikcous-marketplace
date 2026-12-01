// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes do próprio arquivo e de mapas fechados dos dublês. */
/**
 * scripts/frota/orquestrador/evidencia-combinada.mjs — o livro de runs
 * virtuais (o job da frota) e a lista REAL do GitHub numa fonte só, com a
 * assinatura listarRuns/logDoRun que o portão consome (E2 T4,
 * PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * O QUE ESTES TESTES MEDEM (quase tudo pelo caminho de verdade: a
 * prontidaoDaLoja do portão, que roda evidenciaDaProva e decidirLote):
 *  (a) apply REAL no GitHub depois de uma prova virtual do mesmo banco vence
 *      a prova = SEM_EVIDENCIA;
 *  (b) prova virtual com headSha ≠ SHA da versão = SEM_EVIDENCIA, mesmo com a
 *      árvore igual;
 *  (c) a janela estourada de QUALQUER das duas fontes = JANELA_ESTOUROU;
 *  (d) frota.yml em andamento ou na fila (lista real) = apply em execução em
 *      toda loja; frota.yml TERMINADO depois do início da prova também a
 *      derruba; só os runs que escreveram o livro (runsDoLivro) ficam de fora;
 *  (e) run virtual RESTAURADO ainda in_progress = INCERTO, nunca prova;
 *  (f) logDoRun vai ao livro com id do livro e ao gh com id do GitHub;
 *  cache: duas leituras em menos de 60 s = uma chamada ao gh; aos 60 s, nova;
 *  ordem: do mais novo ao mais antigo, sem perder run de nenhuma fonte.
 *
 * Livro de verdade numa pasta temporária; `gh` e relógio são dublês; nenhuma
 * rede, nenhum token.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import {
  TTL_DA_LISTA_REAL_MS,
  WORKFLOW_DA_FROTA,
  criarEvidenciaCombinada,
} from "../scripts/frota/orquestrador/evidencia-combinada.mjs";
import {
  ARQUIVO_DO_LIVRO,
  ID_BASE_DO_LIVRO,
  PASTA_DOS_LOGS,
  criarLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import {
  evidenciaDaProva,
  prontidaoDaLoja,
} from "../scripts/frota/publicar-release.mjs";
// namespace: sem o `export`, o teste falha na asserção, não no carregamento
import * as portao from "../scripts/frota/publicar-release.mjs";

const SHA = "a".repeat(40); // a versão
const SHA2 = "b".repeat(40);
const BASE = "c".repeat(40); // o que a loja serve hoje
const REF = "abcdefghijabcdefghij";
const PROJETO = "loja-a";
const CONSULTA = "9a-fixture-aplicado";
const VERSAO = "20261201000000";
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const MIN = 60_000;
const HORA = 3_600_000;
const TETO_DO_GITHUB = 1000;
const TITULO = `conferir ${CONSULTA} em ${PROJETO}`;

const valorDe = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const segundo = (iso) => Math.floor(Date.parse(iso) / 1000) * 1000;

/**
 * Dublê do `gh`: `run list` obedece --workflow/--created/--status/--limit com
 * o teto de 1000 (do mais novo ao mais antigo); `run view <id> --log` devolve
 * `logs[id]`. `runs` é mutável (o teste põe run novo entre leituras);
 * `falhar(args)` devolve um erro para lançar (rede) ou nada; `ignoraCreated`
 * lista o workflow sem aplicar o filtro de data.
 */
function ghFalso(runs = {}, { logs = {}, falhar, ignoraCreated = [] } = {}) {
  const chamadas = [];
  const rodarGh = async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    const erro = falhar?.(args);
    if (erro) throw erro;
    if (args[0] === "run" && args[1] === "view") {
      assertEquals(args.slice(3), ["--log", "--repo", REPO_DA_FROTA]);
      const log = logs[args[2]];
      if (log === undefined) throw new Error(`HTTP 404: run ${args[2]}`);
      return log;
    }
    assertEquals(args.slice(0, 2), ["run", "list"]);
    assertEquals(valorDe(args, "--repo"), REPO_DA_FROTA);
    const workflow = valorDe(args, "--workflow");
    const created = valorDe(args, "--created");
    const status = valorDe(args, "--status");
    let lista = [...(runs[workflow] ?? [])].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    if (created !== undefined && !ignoraCreated.includes(workflow)) {
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      lista = lista.filter(
        (r) => segundo(r.createdAt) >= de && segundo(r.createdAt) <= ate,
      );
    }
    if (status !== undefined) lista = lista.filter((r) => r.status === status);
    return JSON.stringify(
      lista.slice(
        0,
        Math.min(Number(valorDe(args, "--limit")), TETO_DO_GITHUB),
      ),
    );
  };
  const listas = (workflow) =>
    chamadas.filter(
      (c) => c.args[1] === "list" && valorDe(c.args, "--workflow") === workflow,
    ).length;
  return { chamadas, rodarGh, listas };
}

const relogioEm = (t) => {
  const r = { t, agora: () => r.t };
  return r;
};
const pasta = () => Deno.makeTempDirSync({ prefix: "evid-" });
const abrirLivro = (dir, relogio) =>
  criarLivro({ caminho: path.join(dir, ARQUIVO_DO_LIVRO), relogio });

const veredito = (sha, okFalse = 0) =>
  `passo 1\nVEREDITO-CONSULTA consulta=${CONSULTA} ref=${REF} sha=${sha} linhas=5 ok_false=${okFalse} ok_nao_booleano=0 rol=ok\nfim\n`;

/** Uma prova virtual: registra no instante atual do relógio e conclui 20 s depois. */
function provaVirtual(
  livro,
  relogio,
  { headSha = SHA, conclusion = "success", concluir = true } = {},
) {
  const run = livro.registrar({
    workflow: CONFERIR,
    displayTitle: TITULO,
    headSha,
    inputs: { consulta: CONSULTA, projeto: PROJETO, expected_sha: headSha },
  });
  if (!concluir) return run;
  relogio.t += 20_000;
  return livro.concluir(run.databaseId, {
    conclusion,
    log: veredito(headSha),
  });
}

/** Um run do GitHub no formato do `gh run list --json`. */
const runReal = (
  databaseId,
  displayTitle,
  createdAt,
  {
    status = "completed",
    conclusion = "success",
    headSha = SHA,
    dura = MIN,
  } = {},
) => ({
  databaseId,
  displayTitle,
  headSha,
  createdAt: new Date(createdAt).toISOString(),
  updatedAt: new Date(
    createdAt + (status === "completed" ? dura : 0),
  ).toISOString(),
  conclusion: status === "completed" ? conclusion : "",
  status,
});

/** A prontidão SÓ do banco, pelo portão de verdade, com a fonte combinada. */
async function prontidao(fonte, agora) {
  const r = await prontidaoDaLoja(
    { ref: REF, shasServidos: [BASE] },
    { migrations: PROJETO },
    {
      sha: SHA,
      topo: SHA,
      agora,
      partes: ["banco"],
      requeridas: [VERSAO],
      canais: {
        provasDeObjetos: [{ consulta: CONSULTA, versoes: [VERSAO] }],
        validadeDaEvidenciaHoras: 6,
      },
      deps: {
        migrationList: async () =>
          `Local | Remote | Time (UTC)\n ${VERSAO} | ${VERSAO} | 2026-12-01\n`,
        listarMigrationsNoSha: async () => [],
        arvoreIgual: async () => true,
        listarRuns: fonte.listarRuns,
        logDoRun: fonte.logDoRun,
      },
    },
  );
  assertEquals(r.lotes.length, 1, JSON.stringify(r.problemas));
  return r.lotes[0].prova;
}

/** Livro + gh + fonte, prontos; `relogio` é o MESMO para o livro e a fonte. */
function montar({
  runs = {},
  gh: opcoesGh = {},
  runsDoLivro,
  dir = pasta(),
} = {}) {
  const relogio = relogioEm(T0);
  const livro = abrirLivro(dir, relogio);
  const gh = ghFalso(runs, opcoesGh);
  const fonte = criarEvidenciaCombinada({
    livro,
    sha: SHA,
    rodarGh: gh.rodarGh,
    relogio,
    ...(runsDoLivro !== undefined ? { runsDoLivro } : {}),
  });
  return { relogio, livro, gh, fonte, dir };
}

// ------------------------------------------------------------ controle

Deno.test("combinada (controle): prova virtual verde, do SHA, sem apply depois = POSITIVA pelo portão", async () => {
  const m = montar({ runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] } });
  const prova = provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, m.relogio.t + MIN);
  assertEquals(r.estado, "POSITIVA", r.motivo);
  assertEquals(r.run.databaseId, prova.databaseId);
});

// ------------------------------------------------------------ (a)

Deno.test("(a) apply REAL no GitHub depois da prova virtual do mesmo banco vence a prova = SEM_EVIDENCIA", async () => {
  const runs = { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] };
  const m = montar({ runs });
  const prova = provaVirtual(m.livro, m.relogio);
  // o apply de fora começa 5 min depois da prova e termina
  const fora = runReal(
    46_254_443_286,
    `aplicar em ${PROJETO}: ${VERSAO}_x.sql`,
    Date.parse(prova.createdAt) + 5 * MIN,
  );
  runs[APLICAR].push(fora);
  m.relogio.t = T0 + 10 * MIN;
  const r = await prontidao(m.fonte, m.relogio.t);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `evidência vencida: apply ${fora.databaseId}`);
});

Deno.test("(a, controle) apply real TERMINADO antes da prova virtual, ou em outro banco, não vence a prova", async () => {
  const antes = runReal(
    46_254_440_000,
    `aplicar em ${PROJETO}: ${VERSAO}_x.sql`,
    T0 - 2 * HORA,
  );
  const outraLoja = runReal(
    46_254_450_000,
    `aplicar em loja-b: ${VERSAO}_x.sql`,
    T0 + 5 * MIN,
  );
  const m = montar({
    runs: { [APLICAR]: [antes, outraLoja], [WORKFLOW_DA_FROTA]: [] },
  });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + 10 * MIN);
  assertEquals(r.estado, "POSITIVA", r.motivo);
});

Deno.test("(a) apply real EM ANDAMENTO (mesmo criado antes da prova virtual) vence a prova", async () => {
  const andando = runReal(
    46_254_440_001,
    `aplicar em ${PROJETO}: ${VERSAO}_x.sql`,
    T0 - 30 * MIN,
    { status: "in_progress" },
  );
  const m = montar({ runs: { [APLICAR]: [andando], [WORKFLOW_DA_FROTA]: [] } });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${andando.databaseId}`);
});

// ------------------------------------------------------------ (b)

Deno.test("(b) prova virtual com headSha ≠ SHA da versão = SEM_EVIDENCIA, mesmo com a árvore igual (arvoreIgual true)", async () => {
  const m = montar({ runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] } });
  const prova = provaVirtual(m.livro, m.relogio, { headSha: SHA2 });
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "headSha");
  // e direto na fonte: o log dessa prova não sai
  const e = await assertRejects(() => m.fonte.logDoRun(prova.databaseId));
  assertEquals(e.code, "SEM_EVIDENCIA");
  // nem pelo evidenciaDaProva cru (sem o catch da prontidão): rejeita, nunca POSITIVA/NEGATIVA
  const cru = await evidenciaDaProva({
    consulta: CONSULTA,
    projeto: PROJETO,
    ref: REF,
    sha: SHA,
    topo: SHA,
    validadeHoras: 6,
    agora: T0 + MIN,
    deps: {
      listarRuns: m.fonte.listarRuns,
      logDoRun: m.fonte.logDoRun,
      arvoreIgual: async () => true,
    },
  }).then(
    (v) => ({ v }),
    (erro) => ({ erro }),
  );
  assertEquals(cru.v, undefined, JSON.stringify(cru.v));
  assertEquals(cru.erro.code, "SEM_EVIDENCIA");
});

Deno.test("(b) log de run virtual que a fonte nunca listou não sai (o commit dele não foi visto)", async () => {
  const m = montar();
  const prova = provaVirtual(m.livro, m.relogio);
  const e = await assertRejects(() => m.fonte.logDoRun(prova.databaseId));
  assertEquals(e.code, "SEM_EVIDENCIA");
  assertEquals(m.gh.chamadas.length, 0);
});

// ------------------------------------------------------------ (c)

Deno.test("(c) a lista REAL estoura (o GitHub ignora o filtro de data) = JANELA_ESTOUROU, e a prova virtual verde não salva", async () => {
  const muitos = [];
  for (let i = 0; i < 1200; i++)
    muitos.push(
      runReal(
        1_000_000 + i,
        `conferir 1a-x em loja-${i % 70}`,
        T0 - 10 * HORA - i * 1000,
      ),
    );
  const m = montar({
    runs: { [CONFERIR]: muitos, [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] },
    gh: { ignoraCreated: [CONFERIR] },
  });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "JANELA_ESTOUROU", r.motivo);
  const e = await assertRejects(() =>
    m.fonte.listarRuns(CONFERIR, { desde: T0 - HORA, ate: T0 + HORA }),
  );
  assertEquals(e.code, "JANELA_ESTOUROU");
});

Deno.test("(c) o LIVRO estoura (1000+ runs no mesmo segundo) = JANELA_ESTOUROU, com a lista real limpa", async () => {
  const dir = pasta();
  // livro v2 (T6a): o índice com sha256/bytes e um logs/<id>.log por run
  Deno.mkdirSync(path.join(dir, PASTA_DOS_LOGS));
  const log = new TextEncoder().encode("x\n");
  const logSha256 = createHash("sha256").update(log).digest("hex");
  const runs = [];
  for (let i = 0; i < 1001; i++) {
    const databaseId = ID_BASE_DO_LIVRO + 1 + i;
    const logArquivo = `${PASTA_DOS_LOGS}/${databaseId}.log`;
    Deno.writeFileSync(path.join(dir, logArquivo), log);
    runs.push({
      databaseId,
      workflow: CONFERIR,
      displayTitle: `conferir 1a-x em loja-${i % 70}`,
      headSha: SHA,
      inputs: {},
      status: "completed",
      conclusion: "success",
      createdAt: new Date(T0 - 5 * MIN).toISOString(),
      updatedAt: new Date(T0 - 4 * MIN).toISOString(),
      logArquivo,
      logSha256,
      logBytes: log.length,
    });
  }
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 2, escritores: [], runs }),
  );
  const m = montar({
    dir,
    runs: { [CONFERIR]: [], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] },
  });
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "JANELA_ESTOUROU", r.motivo);
});

Deno.test("(c) a lista de frota.yml estoura = JANELA_ESTOUROU (sem ela não se sabe se há frota rodando)", async () => {
  const frotas = [];
  for (let i = 0; i < 1200; i++)
    frotas.push(runReal(2_000_000 + i, "frota", T0 - 10 * HORA - i * 1000));
  const m = montar({
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: frotas },
    gh: { ignoraCreated: [WORKFLOW_DA_FROTA] },
  });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "JANELA_ESTOUROU", r.motivo);
});

// ------------------------------------------------------------ (d)

for (const status of [
  "queued",
  "in_progress",
  "waiting",
  "pending",
  "requested",
]) {
  Deno.test(`(d) frota.yml ${status} na lista real = apply em execução em TODA loja: a prova virtual verde vira SEM_EVIDENCIA`, async () => {
    const frota = runReal(46_300_000_000, "frota 1.5.240", T0 - 2 * MIN, {
      status,
    });
    const m = montar({ runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [frota] } });
    provaVirtual(m.livro, m.relogio);
    const r = await prontidao(m.fonte, T0 + MIN);
    assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
    assertStringIncludes(r.motivo, `apply ${frota.databaseId}`);
  });
}

Deno.test("(d) o frota.yml antigo, ainda na fila e atrás de 1200 runs terminados, também conta", async () => {
  const frotas = [];
  for (let i = 0; i < 1200; i++)
    frotas.push(runReal(2_000_000 + i, "frota", T0 - HORA - i * 1000));
  const velho = runReal(1_999_999, "frota antiga", T0 - 40 * 24 * HORA, {
    status: "queued",
  });
  frotas.push(velho);
  const m = montar({ runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: frotas } });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${velho.databaseId}`);
});

Deno.test("(d, controle) frota.yml TERMINADO não trava a prova", async () => {
  const frota = runReal(46_300_000_000, "frota 1.5.239", T0 - 3 * HORA);
  const m = montar({ runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [frota] } });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "POSITIVA", r.motivo);
});

Deno.test("(d) o run que hospeda a fonte (runsDoLivro) fica de fora; OUTRO frota.yml na fila continua contando", async () => {
  const proprio = runReal(46_300_000_001, "frota 1.5.240", T0 - 5 * MIN, {
    status: "in_progress",
  });
  const naFila = runReal(46_300_000_002, "frota 1.5.240", T0 - MIN, {
    status: "queued",
  });
  const so = montar({
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [proprio] },
    runsDoLivro: [proprio.databaseId],
  });
  provaVirtual(so.livro, so.relogio);
  assertEquals((await prontidao(so.fonte, T0 + MIN)).estado, "POSITIVA");

  const dois = montar({
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [proprio, naFila] },
    runsDoLivro: [proprio.databaseId],
  });
  provaVirtual(dois.livro, dois.relogio);
  const r = await prontidao(dois.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${naFila.databaseId}`);
});

/**
 * O livro escrito por OUTRO run (restauração): o frota.yml P registrou e
 * concluiu a prova em t1 = T0 − 40 min e morreu; a fonte nasce agora, em T0,
 * no run R que restaurou o livro de P.
 */
function livroRestauradoDeP() {
  const dir = pasta();
  const emP = relogioEm(T0 - 40 * MIN);
  const anterior = abrirLivro(dir, emP);
  const prova = provaVirtual(anterior, emP);
  anterior.encerrar(); // a execução P acabou; a seguinte reabre o mesmo livro
  return { dir, prova, t1: Date.parse(prova.createdAt) };
}

Deno.test("(d) a sonda: OUTRO frota.yml (fora de runsDoLivro) que TERMINOU depois do início da prova vence a prova = SEM_EVIDENCIA", async () => {
  const { dir, t1 } = livroRestauradoDeP();
  const P = runReal(46_300_000_010, "frota 1.5.240", t1 - 5 * MIN, {
    status: "completed",
    conclusion: "failure",
    dura: 10 * MIN,
  });
  const R = runReal(46_300_000_012, "frota 1.5.240", T0 - MIN, {
    status: "in_progress",
  });
  // Q começou antes da prova e terminou 35 min depois dela: pode ter
  // aplicado na loja por dentro do livro DELE, que esta fonte não vê
  const Q = runReal(46_300_000_011, "frota 1.5.240", t1 - 2 * MIN, {
    dura: 37 * MIN,
  });
  assertEquals(Date.parse(Q.updatedAt), t1 + 35 * MIN);
  for (const runsDoLivro of [
    [P.databaseId, R.databaseId],
    new Set([P.databaseId, R.databaseId]),
    undefined, // regra literal: todo frota.yml conta
  ]) {
    const m = montar({
      dir,
      runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [P, Q, R] },
      runsDoLivro,
    });
    const r = await prontidao(m.fonte, T0 + MIN);
    assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
    assertStringIncludes(r.motivo, `${Q.databaseId}`);
    m.livro.encerrar(); // uma instância por arquivo: a próxima volta reabre o mesmo
  }
  // e o frota.yml terminado entra na lista de applies com os horários REAIS
  const m = montar({
    dir,
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [P, Q, R] },
    runsDoLivro: [P.databaseId, R.databaseId],
  });
  const applies = await m.fonte.listarRuns(APLICAR, { emAndamento: true });
  const [q] = applies.filter((x) => x.databaseId === Q.databaseId);
  assertEquals(
    [q.status, q.createdAt, q.updatedAt],
    [Q.status, Q.createdAt, Q.updatedAt],
  );
  assert(!/^aplicar em /.test(q.displayTitle), "sem alvo: vale em toda loja");
  assertEquals(
    applies.filter(
      (x) => x.databaseId === P.databaseId || x.databaseId === R.databaseId,
    ),
    [],
    "os runs do livro ficam fora",
  );
});

Deno.test("(d) os runs que ESCREVERAM o livro (runsDoLivro) não travam a própria prova, nem terminados depois dela", async () => {
  const { dir, t1 } = livroRestauradoDeP();
  // P terminou (falhou) 30 min depois de concluir a prova; R hospeda agora
  const P = runReal(46_300_000_020, "frota 1.5.240", t1 - 5 * MIN, {
    conclusion: "failure",
    dura: 35 * MIN,
  });
  const R = runReal(46_300_000_021, "frota 1.5.240", T0 - MIN, {
    status: "in_progress",
  });
  const m = montar({
    dir,
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [P, R] },
    runsDoLivro: [P.databaseId, R.databaseId],
  });
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "POSITIVA", r.motivo);
  m.livro.encerrar(); // uma instância por arquivo: a próxima fonte reabre o mesmo
  // o mesmo P fora do conjunto (só R) = conta
  const so = montar({
    dir,
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [P, R] },
    runsDoLivro: R.databaseId, // um id só (compatível com o runProprio antigo)
  });
  const s = await prontidao(so.fonte, T0 + MIN);
  assertEquals(s.estado, "SEM_EVIDENCIA", s.motivo);
  assertStringIncludes(s.motivo, `apply ${P.databaseId}`);
});

Deno.test("(d, controle) OUTRO frota.yml que terminou ANTES do início da prova não atrapalha", async () => {
  const { dir, t1 } = livroRestauradoDeP();
  const Q = runReal(46_300_000_030, "frota 1.5.239", t1 - 50 * MIN, {
    dura: 49 * MIN,
  });
  const R = runReal(46_300_000_031, "frota 1.5.240", T0 - MIN, {
    status: "in_progress",
  });
  const m = montar({
    dir,
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [Q, R] },
    runsDoLivro: [R.databaseId],
  });
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "POSITIVA", r.motivo);
});

Deno.test("(d) frota.yml EM ANDAMENTO fora de runsDoLivro continua travando (criado antes da prova)", async () => {
  const { dir, t1 } = livroRestauradoDeP();
  const Q = runReal(46_300_000_040, "frota 1.5.240", t1 - 3 * HORA, {
    status: "in_progress",
  });
  const R = runReal(46_300_000_041, "frota 1.5.240", T0 - MIN, {
    status: "in_progress",
  });
  const m = montar({
    dir,
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [Q, R] },
    runsDoLivro: [R.databaseId],
  });
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${Q.databaseId}`);
});

Deno.test("(d) runsDoLivro vazio = regra literal: o próprio frota.yml em andamento trava a prova", async () => {
  const R = runReal(46_300_000_050, "frota 1.5.240", T0 - MIN, {
    status: "in_progress",
  });
  const m = montar({
    runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [R] },
    runsDoLivro: [],
  });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${R.databaseId}`);
});

Deno.test("(d) a lista de frota.yml que não se lê (rede) nunca vira 'nenhuma frota': a prova não vale", async () => {
  const m = montar({
    runs: { [APLICAR]: [] },
    gh: {
      falhar: (args) =>
        valorDe(args, "--workflow") === WORKFLOW_DA_FROTA
          ? new Error("gh run falhou: HTTP 502")
          : null,
    },
  });
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "502");
});

// ------------------------------------------------------------ (e)

Deno.test("(e) run virtual RESTAURADO ainda in_progress = INCERTO: não vale como prova, nem esconde atrás dele a prova real antiga", async () => {
  const dir = pasta();
  // a execução anterior registrou o conferir e morreu antes de concluir
  const antes = relogioEm(T0 - 10 * MIN);
  const anterior = abrirLivro(dir, antes);
  const morto = provaVirtual(anterior, antes, {
    concluir: false,
  });
  anterior.encerrar(); // o processo morreu: o livro dele já não escreve
  // uma prova REAL verde mais antiga que ele
  const real = runReal(46_254_000_000, TITULO, T0 - HORA);
  const m = montar({
    dir,
    runs: { [CONFERIR]: [real], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] },
    gh: { logs: { [String(real.databaseId)]: veredito(SHA) } },
  });
  const r = await prontidao(m.fonte, T0 + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, String(morto.databaseId));
  const [listado] = (await m.fonte.listarRuns(CONFERIR)).filter(
    (x) => x.databaseId === morto.databaseId,
  );
  assertEquals(
    listado.status,
    "in_progress",
    "a lista não esconde nem troca o estado",
  );
  assertEquals(m.fonte.ehIncerto(listado), true);
  const e = await assertRejects(() => m.fonte.logDoRun(morto.databaseId));
  assertEquals(e.code, "INCERTO");
});

Deno.test("(e, controle) run registrado DEPOIS de a fonte nascer, em andamento, é só 'em andamento' (não INCERTO)", async () => {
  const m = montar({ runs: { [CONFERIR]: [] } });
  m.relogio.t += 1000;
  const vivo = provaVirtual(m.livro, m.relogio, { concluir: false });
  const [listado] = await m.fonte.listarRuns(CONFERIR);
  assertEquals(listado.databaseId, vivo.databaseId);
  assertEquals(m.fonte.ehIncerto(listado), false);
  const e = await assertRejects(() => m.fonte.logDoRun(vivo.databaseId));
  assertEquals(e.codigo, "RUN_EM_ANDAMENTO");
  // run do GitHub nunca é INCERTO por esta regra
  assertEquals(
    m.fonte.ehIncerto(runReal(7, TITULO, T0 - HORA, { status: "in_progress" })),
    false,
  );
});

Deno.test("(e) APPLY virtual restaurado em andamento trava a prova do banco dele (o apply pode ter gravado)", async () => {
  const dir = pasta();
  const antes = relogioEm(T0 - 10 * MIN);
  const livroAntes = abrirLivro(dir, antes);
  livroAntes.registrar({
    workflow: APLICAR,
    displayTitle: `aplicar em ${PROJETO}: ${VERSAO}_x.sql`,
    headSha: SHA,
    inputs: {
      projeto: PROJETO,
      expected_sha: SHA,
      migracoes: `${VERSAO}_x.sql`,
    },
  });
  livroAntes.encerrar(); // o processo morreu: o livro dele já não escreve
  const m = montar({ dir, runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] } });
  m.relogio.t += 1000;
  provaVirtual(m.livro, m.relogio);
  const r = await prontidao(m.fonte, m.relogio.t + MIN);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "evidência vencida");
});

// ------------------------------------------------------------ (f)

Deno.test("(f) logDoRun: id do livro vai ao livro (zero gh); id do GitHub vai ao gh run view --log no repositório da frota", async () => {
  const real = runReal(46_254_000_001, TITULO, T0 - HORA);
  const m = montar({
    runs: { [CONFERIR]: [real] },
    gh: { logs: { [String(real.databaseId)]: "log do github\n" } },
  });
  const prova = provaVirtual(m.livro, m.relogio);
  await m.fonte.listarRuns(CONFERIR);
  const antes = m.gh.chamadas.length;
  assertEquals(await m.fonte.logDoRun(prova.databaseId), veredito(SHA));
  assertEquals(m.gh.chamadas.length, antes, "id do livro nunca chama o gh");
  assertEquals(await m.fonte.logDoRun(real.databaseId), "log do github\n");
  const ultima = m.gh.chamadas.at(-1).args;
  assertEquals(ultima, [
    "run",
    "view",
    String(real.databaseId),
    "--log",
    "--repo",
    REPO_DA_FROTA,
  ]);
  // o id em texto (como chega de JSON) roteia igual
  assertEquals(await m.fonte.logDoRun(String(prova.databaseId)), veredito(SHA));
});

Deno.test("(f) id inválido (0, negativo, texto, fracionário) recusa sem chamar o gh", async () => {
  const m = montar();
  for (const id of [0, -5, "abc", 1.5, Number.NaN, null]) {
    await assertRejects(() => m.fonte.logDoRun(id));
  }
  assertEquals(m.gh.chamadas.length, 0);
});

Deno.test("(f) id do GitHub no espaço do livro (≥ 2^52) recusa a lista inteira: o roteamento ficaria ambíguo", async () => {
  const m = montar({
    runs: { [CONFERIR]: [runReal(ID_BASE_DO_LIVRO + 7, TITULO, T0 - HORA)] },
  });
  const e = await assertRejects(() => m.fonte.listarRuns(CONFERIR));
  assertEquals(e.code, "ID_DO_GITHUB_INVALIDO");
});

// ------------------------------------------------------------ ordem

Deno.test("ordem: do mais novo ao mais antigo, juntando as duas fontes sem perder nenhum run (e o empate de horário fica com o id maior)", async () => {
  const reais = [
    runReal(101, "conferir 1a em loja-x", T0 - 50 * MIN),
    runReal(102, "conferir 1a em loja-y", T0 - 20 * MIN),
    runReal(103, "conferir 1a em loja-z", T0 + 10 * MIN),
    runReal(104, "conferir 1a em loja-w", T0 + 30 * MIN),
  ];
  const m = montar({ runs: { [CONFERIR]: reais } });
  m.relogio.t = T0 - 30 * MIN;
  const v1 = provaVirtual(m.livro, m.relogio); // T0 - 30 min
  m.relogio.t = T0 + 10 * MIN;
  const v2 = m.livro.registrar({
    workflow: CONFERIR,
    displayTitle: "conferir 1a em loja-v",
    headSha: SHA,
  }); // empata com o 103
  m.relogio.t = T0 + 40 * MIN;
  const lista = await m.fonte.listarRuns(CONFERIR, {
    desde: T0 - 2 * HORA,
    ate: T0 + 2 * HORA,
  });
  assertEquals(
    lista.map((r) => r.databaseId),
    [104, v2.databaseId, 103, 102, v1.databaseId, 101],
  );
  for (const r of lista)
    assertEquals(Object.keys(r).sort(), [
      "conclusion",
      "createdAt",
      "databaseId",
      "displayTitle",
      "headSha",
      "status",
      "updatedAt",
    ]);
});

Deno.test("ordem: a lista devolvida é cópia — mexer nela não muda o cache nem o livro", async () => {
  const m = montar({ runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] } });
  const a = await m.fonte.listarRuns(CONFERIR);
  a[0].status = "mexido";
  a.push({ databaseId: 1 });
  const b = await m.fonte.listarRuns(CONFERIR);
  assertEquals(b.length, 1);
  assertEquals(b[0].status, "completed");
  assertEquals(m.gh.listas(CONFERIR), 1);
});

// ------------------------------------------------------------ cache

Deno.test(`cache: duas leituras em menos de ${TTL_DA_LISTA_REAL_MS / 1000} s = UMA chamada ao gh; aos ${TTL_DA_LISTA_REAL_MS / 1000} s, nova chamada`, async () => {
  assertEquals(TTL_DA_LISTA_REAL_MS, 60_000);
  const m = montar({ runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] } });
  const janela = (t) => ({ desde: t - 7 * HORA, ate: t + HORA });
  await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  m.relogio.t += 59_999;
  await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 1);
  m.relogio.t += 1;
  await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 2);
});

Deno.test("cache: duas lojas pelo portão dentro de 60 s = uma leitura por workflow; o apply real que nasce no meio só aparece depois dos 60 s", async () => {
  const runs = { [CONFERIR]: [], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] };
  const m = montar({ runs });
  provaVirtual(m.livro, m.relogio);
  m.relogio.t += 10_000;
  assertEquals((await prontidao(m.fonte, m.relogio.t)).estado, "POSITIVA");
  // apply de fora nasce agora; dentro dos 60 s a fonte ainda usa a lista lida
  runs[APLICAR].push(
    runReal(
      46_254_443_999,
      `aplicar em ${PROJETO}: x.sql`,
      m.relogio.t + 1000,
      {
        status: "in_progress",
      },
    ),
  );
  m.relogio.t += 30_000;
  assertEquals((await prontidao(m.fonte, m.relogio.t)).estado, "POSITIVA");
  for (const w of [CONFERIR, APLICAR, WORKFLOW_DA_FROTA])
    assertEquals(m.gh.listas(w), 1, w);
  // passados os 60 s da leitura, o apply aparece e vence a prova
  m.relogio.t += 30_000;
  const r = await prontidao(m.fonte, m.relogio.t);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "apply 46254443999");
  assertEquals(m.gh.listas(APLICAR), 2);
});

Deno.test("cache: a janela pedida que a leitura guardada NÃO cobre lê de novo (desde mais antigo, emAndamento novo)", async () => {
  const m = montar({ runs: { [APLICAR]: [] } });
  await m.fonte.listarRuns(APLICAR, { desde: T0 - HORA, ate: T0 + HORA });
  await m.fonte.listarRuns(APLICAR, { desde: T0 - 2 * HORA, ate: T0 + HORA });
  assertEquals(m.gh.listas(APLICAR), 2, "desde mais antigo");
  await m.fonte.listarRuns(APLICAR, {
    desde: T0 - HORA,
    ate: T0 + HORA,
    emAndamento: true,
  });
  assertEquals(m.gh.listas(APLICAR), 3, "emAndamento que a guardada não tinha");
  await m.fonte.listarRuns(APLICAR, { desde: T0 - HORA, ate: T0 + HORA });
  assertEquals(
    m.gh.listas(APLICAR),
    3,
    "a guardada (com emAndamento) cobre a sem",
  );
});

Deno.test("cache: falha de rede não fica guardada (a nova leitura chama o gh de novo e vale)", async () => {
  let caiu = false;
  const m = montar({
    runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] },
    gh: {
      falhar: () => {
        if (caiu) return null;
        caiu = true;
        return Object.assign(new Error("gh run falhou: rede"), {
          transitorio: true,
        });
      },
    },
  });
  const e = await assertRejects(() => m.fonte.listarRuns(CONFERIR));
  assertEquals(e.transitorio, true, "a marca da nova tentativa do portão sobe");
  const lista = await m.fonte.listarRuns(CONFERIR);
  assertEquals(lista.length, 1);
  assertEquals(m.gh.listas(CONFERIR), 2);
});

Deno.test("cache: o JANELA_ESTOUROU fica guardado para a MESMA janela dentro dos 60 s", async () => {
  const muitos = [];
  for (let i = 0; i < 1200; i++)
    muitos.push(runReal(1_000_000 + i, "x", T0 - 10 * HORA - i * 1000));
  const m = montar({
    runs: { [CONFERIR]: muitos },
    gh: { ignoraCreated: [CONFERIR] },
  });
  const janela = { desde: T0 - HORA, ate: T0 + HORA };
  await assertRejects(() => m.fonte.listarRuns(CONFERIR, janela));
  const n = m.gh.listas(CONFERIR);
  await assertRejects(() => m.fonte.listarRuns(CONFERIR, janela));
  assertEquals(m.gh.listas(CONFERIR), n);
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  await assertRejects(() => m.fonte.listarRuns(CONFERIR, janela));
  assert(m.gh.listas(CONFERIR) > n, "passados os 60 s, lê de novo");
});

Deno.test("cache: leituras ao MESMO tempo dividem uma chamada ao gh", async () => {
  const m = montar({ runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] } });
  const [a, b] = await Promise.all([
    m.fonte.listarRuns(CONFERIR),
    m.fonte.listarRuns(CONFERIR),
  ]);
  assertEquals(a, b);
  assertEquals(m.gh.listas(CONFERIR), 1);
});

// ------------------------------------------------------------ uso errado

Deno.test("uso errado: sem livro, sem SHA de 40 hex, runsDoLivro fora do formato, runProprio antigo ou workflow estranho = recusa antes de ler", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrirLivro(dir, relogio);
  const gh = ghFalso();
  const base = { livro, sha: SHA, rodarGh: gh.rodarGh, relogio };
  assertThrows(() => criarEvidenciaCombinada({ ...base, livro: undefined }));
  assertThrows(() => criarEvidenciaCombinada({ ...base, sha: "abc" }));
  assertThrows(() =>
    criarEvidenciaCombinada({ ...base, sha: SHA.toUpperCase() }),
  );
  for (const id of [0, -1, "123", ID_BASE_DO_LIVRO + 1, 1.5, Number.NaN]) {
    assertThrows(() => criarEvidenciaCombinada({ ...base, runsDoLivro: id }));
    assertThrows(() =>
      criarEvidenciaCombinada({ ...base, runsDoLivro: [101, id] }),
    );
  }
  for (const forma of ["101", { 101: true }, true])
    assertThrows(() =>
      criarEvidenciaCombinada({ ...base, runsDoLivro: forma }),
    );
  // o nome antigo nunca some em silêncio (viraria "todo frota.yml conta")
  const e = assertThrows(() =>
    criarEvidenciaCombinada({ ...base, runProprio: 101 }),
  );
  assertStringIncludes(e.message, "runsDoLivro");
  // as formas aceitas: um id só, lista, Set, vazio e ausente
  for (const runsDoLivro of [101, [101, 102], new Set([101]), [], null])
    criarEvidenciaCombinada({ ...base, runsDoLivro });
  const fonte = criarEvidenciaCombinada(base);
  for (const w of ["", "--repo", "../x.yml", "x"])
    await assertRejects(() => fonte.listarRuns(w));
  assertEquals(gh.chamadas.length, 0);
});

// ------------------------------------------------------------ o gh real

Deno.test("gh real: é o rodar do portão (importado de publicar-release, sem cópia do execFile)", () => {
  const fonte = Deno.readTextFileSync(
    new URL(
      "../scripts/frota/orquestrador/evidencia-combinada.mjs",
      import.meta.url,
    ),
  ).replace(/\r/g, "");
  assert(
    /import\s*\{[^}]*\brodar\b[^}]*\}\s*from\s*"\.\.\/publicar-release\.mjs"/.test(
      fonte,
    ),
    "evidencia-combinada importa o rodar de publicar-release.mjs",
  );
  assertStringIncludes(fonte, 'rodar("gh", args, opcoes)');
  // a cópia não volta: nenhum execFile próprio
  assert(!fonte.includes("node:child_process"), "sem child_process próprio");
  assert(!/\bexecFile\s*\(/.test(fonte), "sem execFile próprio");
});

Deno.test("gh real: o rodar marca a falha de rede como transitória e corta a mensagem na última linha (200 caracteres), sem imprimir nada", async () => {
  const rodar = portao.rodar;
  assertEquals(typeof rodar, "function", "publicar-release exporta o rodar");
  const deno = Deno.execPath();
  const nome = path.basename(deno);
  const env = { ...Deno.env.toObject(), DENO_NO_UPDATE_CHECK: "1" };
  const impressos = [];
  const { log, error, warn } = console;
  console.log = (...a) => impressos.push(a);
  console.error = (...a) => impressos.push(a);
  console.warn = (...a) => impressos.push(a);
  try {
    const longa = `ECONNRESET ${"x".repeat(300)}`;
    const rede = await assertRejects(() =>
      rodar(
        deno,
        [
          "eval",
          `console.error("primeira linha"); console.error(${JSON.stringify(longa)}); Deno.exit(1)`,
        ],
        { env },
      ),
    );
    assertEquals(rede.message, `${nome} eval falhou: ${longa.slice(0, 200)}`);
    assertEquals(rede.transitorio, true, "rede = o portão repete uma vez");

    const dura = await assertRejects(() =>
      rodar(
        deno,
        [
          "eval",
          'console.error("x"); console.error("permissão negada"); Deno.exit(1)',
        ],
        { env },
      ),
    );
    assertEquals(dura.message, `${nome} eval falhou: permissão negada`);
    assertEquals(dura.transitorio, undefined, "falha dura não se repete");

    assertEquals(
      await rodar(deno, ["eval", 'console.log("ok")'], { env }),
      "ok\n",
    );
  } finally {
    console.log = log;
    console.error = error;
    console.warn = warn;
  }
  assertEquals(impressos, [], "nenhum log impresso");
});
