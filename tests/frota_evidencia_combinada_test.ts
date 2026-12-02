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
 *  cache: duas leituras em menos de 60 s = uma chamada ao gh; aos 60 s, uma
 *      sentinela (1 requisição) e a lista só é relida se mudou (seção "a cota");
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
  VIDA_MAXIMA_DA_LISTA_REAL_MS,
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
 * `logs[id]`; `api repos/…/actions/workflows/<arquivo>/runs?per_page=1` (a
 * sentinela da cota) devolve `total_count` + o run mais novo, como o GitHub.
 * `runs` é mutável (o teste põe run novo entre leituras); `falhar(args)`
 * devolve um erro para lançar (rede) ou nada; `ignoraCreated` lista o
 * workflow sem aplicar o filtro de data; `depois(args)` roda DEPOIS de a
 * resposta existir e ANTES de ela voltar (run que nasce no meio da leitura).
 *
 * `custo` conta as requisições que o GitHub cobra do token (medido em
 * 01/12/2026 com `gh api rate_limit` antes e depois): `run list` = 1 (resolve
 * o workflow) + 1 por página de 100 (1000 runs = 11; 342 = 5; 43 = 2);
 * `run view --log` = 1; `api` = 1.
 */
function ghFalso(
  runs = {},
  { logs = {}, falhar, ignoraCreated = [], depois } = {},
) {
  const chamadas = [];
  const estado = { custo: 0 };
  const ordenados = (workflow) =>
    [...(runs[workflow] ?? [])].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
  const rodarGh = async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    const erro = falhar?.(args);
    if (erro) throw erro;
    const responder = (texto) => {
      depois?.(args);
      return texto;
    };
    if (args[0] === "run" && args[1] === "view") {
      assertEquals(args.slice(3), ["--log", "--repo", REPO_DA_FROTA]);
      estado.custo += 1;
      const log = logs[args[2]];
      if (log === undefined) throw new Error(`HTTP 404: run ${args[2]}`);
      return responder(log);
    }
    if (args[0] === "api") {
      assertEquals(args.length, 2);
      const m =
        /^repos\/(.+)\/actions\/workflows\/([^/]+)\/runs\?per_page=1$/.exec(
          args[1],
        );
      assert(m, `api inesperada: ${args[1]}`);
      assertEquals(m[1], REPO_DA_FROTA);
      estado.custo += 1;
      const todos = ordenados(m[2]);
      return responder(
        JSON.stringify({
          total_count: todos.length,
          workflow_runs: todos.slice(0, 1).map((r) => ({
            id: r.databaseId,
            status: r.status,
            conclusion: r.conclusion,
            created_at: r.createdAt,
            updated_at: r.updatedAt,
          })),
        }),
      );
    }
    assertEquals(args.slice(0, 2), ["run", "list"]);
    assertEquals(valorDe(args, "--repo"), REPO_DA_FROTA);
    const workflow = valorDe(args, "--workflow");
    const created = valorDe(args, "--created");
    const status = valorDe(args, "--status");
    let lista = ordenados(workflow);
    if (created !== undefined && !ignoraCreated.includes(workflow)) {
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      lista = lista.filter(
        (r) => segundo(r.createdAt) >= de && segundo(r.createdAt) <= ate,
      );
    }
    if (status !== undefined) lista = lista.filter((r) => r.status === status);
    const devolvidos = lista.slice(
      0,
      Math.min(Number(valorDe(args, "--limit")), TETO_DO_GITHUB),
    );
    estado.custo += 1 + Math.max(1, Math.ceil(devolvidos.length / 100));
    return responder(JSON.stringify(devolvidos));
  };
  const listas = (workflow) =>
    chamadas.filter(
      (c) => c.args[1] === "list" && valorDe(c.args, "--workflow") === workflow,
    ).length;
  const sentinelas = (workflow) =>
    chamadas.filter(
      (c) =>
        c.args[0] === "api" &&
        c.args[1].includes(`/actions/workflows/${workflow}/runs`),
    ).length;
  return {
    chamadas,
    rodarGh,
    listas,
    sentinelas,
    get custo() {
      return estado.custo;
    },
  };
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
  sentinela = true,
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
    // o JOB liga a conferência por sentinela (deps-do-job.mjs); o padrão não
    ...(sentinela ? { vidaMaximaDaLista: VIDA_MAXIMA_DA_LISTA_REAL_MS } : {}),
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

Deno.test("(e, texto) o INCERTO do run restaurado diz a saída verdadeira (versão nova) e não manda 'concluir no livro', que não existe", async () => {
  const dir = pasta();
  const antes = relogioEm(T0 - 10 * MIN);
  const anterior = abrirLivro(dir, antes);
  const morto = provaVirtual(anterior, antes, { concluir: false });
  anterior.encerrar();
  const real = runReal(46_254_000_000, TITULO, T0 - HORA);
  const m = montar({
    dir,
    runs: { [CONFERIR]: [real], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] },
    gh: { logs: { [String(real.databaseId)]: veredito(SHA) } },
  });
  await prontidao(m.fonte, T0 + MIN);
  const e = await assertRejects(() => m.fonte.logDoRun(morto.databaseId));
  assertEquals(e.code, "INCERTO");
  // diz o que aconteceu, que preencher a resolução não destrava, e a saída
  assertStringIncludes(e.message, "ninguém sabe como terminou");
  assertStringIncludes(e.message, "preencher a resolução não destrava");
  assertStringIncludes(e.message, "publicar uma versão nova");
  // o comando que não existe e a instrução que mandava rodar em círculo
  assertEquals(e.message.includes("concluir no livro"), false);
  assertEquals(e.message.includes("resolver à mão"), false);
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

Deno.test(`cache: duas leituras em menos de ${TTL_DA_LISTA_REAL_MS / 1000} s = UMA chamada ao gh; aos ${TTL_DA_LISTA_REAL_MS / 1000} s, a lista só é relida se o GitHub mudou`, async () => {
  assertEquals(TTL_DA_LISTA_REAL_MS, 60_000);
  const runs = { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] };
  const m = montar({ runs });
  const janela = (t) => ({ desde: t - 7 * HORA, ate: t + HORA });
  await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  m.relogio.t += 59_999;
  await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 1);
  // aos 60 s sem run novo: só a sentinela (a lista guardada continua valendo)
  m.relogio.t += 1;
  await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 1);
  // aos 60 s COM run novo: a lista é lida de novo
  runs[CONFERIR].push(runReal(102, TITULO, m.relogio.t - 1000));
  m.relogio.t += 60_000;
  const lista = await m.fonte.listarRuns(CONFERIR, janela(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 2);
  assertEquals(lista.length, 2);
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
      // a sentinela (api) é só a impressão; a falha que importa é a da lista
      falhar: (args) => {
        if (caiu || args[1] !== "list") return null;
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

// ------------------------------------------------------------ a cota do token
//
// O GITHUB_TOKEN do job dá 1.000 requisições por hora ao repositório, e cada
// `gh run list` custa 1 + uma por página de 100 (medido 01/12/2026: conferir =
// 1.335 runs → 11 só para a leitura sem filtro; aplicar = 342 → 5). Reler as
// três listas a cada 60 s gastava ~20 por minuto. Agora, passados os 60 s, a
// fonte faz UMA chamada por workflow (a sentinela: `total_count` + o run mais
// novo) e só relê a lista se algo mudou, se a lista tinha run em andamento, ou
// depois de 15 min. Falha FECHADA: na dúvida, lê de novo.

const janelaConferir = (t) => ({ desde: t - 7 * HORA, ate: t + HORA });
const DIA = 24 * HORA;
const janelaApply = (t) => ({
  desde: t - 65 * DIA - 7 * HORA,
  ate: t + HORA,
  emAndamento: true,
});

/** Histórico de verdade (medido 01/12/2026): 1.335 conferir (43 em 7 h), 342 aplicar, 1 frota. */
function historicoReal(idDaFrota) {
  const conferir = [];
  for (let i = 0; i < 1335; i++) {
    const quando =
      i < 43 ? T0 - (i + 1) * 9 * MIN : T0 - 8 * HORA - i * 5 * MIN;
    conferir.push(runReal(2_000_000 + i, `conferir x em loja-h${i}`, quando));
  }
  const aplicar = [];
  for (let i = 0; i < 342; i++)
    aplicar.push(
      runReal(
        3_000_000 + i,
        `aplicar em loja-h${i}: x.sql`,
        T0 - (i + 1) * 4.7 * HORA,
      ),
    );
  return {
    [CONFERIR]: conferir,
    [APLICAR]: aplicar,
    [WORKFLOW_DA_FROTA]: [
      runReal(idDaFrota, "frota", T0 - 5 * MIN, { status: "in_progress" }),
    ],
  };
}

/** A decisão de UMA loja, pelo portão de verdade (evidenciaDaProva). */
async function evidenciaDaLoja(m, projeto) {
  const titulo = `conferir ${CONSULTA} em ${projeto}`;
  const run = m.livro.registrar({
    workflow: CONFERIR,
    displayTitle: titulo,
    headSha: SHA,
    inputs: { consulta: CONSULTA, projeto, expected_sha: SHA },
  });
  m.relogio.t += 20_000;
  m.livro.concluir(run.databaseId, {
    conclusion: "success",
    log: veredito(SHA),
  });
  return evidenciaDaProva({
    consulta: CONSULTA,
    projeto,
    ref: REF,
    sha: SHA,
    topo: SHA,
    validadeHoras: 6,
    agora: m.relogio.t,
    deps: {
      listarRuns: m.fonte.listarRuns,
      logDoRun: m.fonte.logDoRun,
      arvoreIgual: async () => true,
    },
  });
}

Deno.test("cota: 60 lojas, uma a cada 70 s, gastam ≥ 3× menos requisições do GitHub que reler as listas a cada 60 s", async () => {
  const ID_DA_FROTA = 46_000_000_000;
  const m = montar({
    runs: historicoReal(ID_DA_FROTA),
    runsDoLivro: [ID_DA_FROTA],
  });
  for (let i = 0; i < 60; i++) {
    m.relogio.t += 50_000; // + 20 s da prova = 70 s por loja
    const r = await evidenciaDaLoja(m, `loja-${i}`);
    assertEquals(r.estado, "POSITIVA", `loja ${i}: ${r.motivo}`);
  }
  // ANTES (a leitura cheia a cada 60 s): 60 lojas × (13 + 5 + 2) = 1.200
  // pedidos (a conta dos 20 por minuto medida no job). Agora: uma leitura
  // cheia por workflow no começo e a cada 15 min, e uma chamada por workflow
  // nos 60 s.
  assert(
    m.gh.custo * 3 <= 1200,
    `custo ${m.gh.custo} requisições: não é ≥ 3× menor que 1.200`,
  );
});

Deno.test("PC (sem vidaMaximaDaLista): a conferência é DESLIGADA — aos 60 s a lista é relida e a sentinela nem é chamada", async () => {
  const runs = { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] };
  const m = montar({ runs, sentinela: false });
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  m.relogio.t += TTL_DA_LISTA_REAL_MS - 1;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 1);
  m.relogio.t += 1;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 2, "aos 60 s relê, como antes");
  assertEquals(m.gh.sentinelas(CONFERIR), 0, "nenhuma sentinela no PC");
});

Deno.test("PC: re-run manual de um apply ANTIGO (nada muda na impressão) é visto aos 60 s", async () => {
  const antigo = runReal(500, "aplicar em loja-q: a", T0 - 5 * HORA);
  const recente = runReal(501, "aplicar em loja-q: b", T0 - HORA);
  const m = montar({
    runs: { [APLICAR]: [recente, antigo] },
    sentinela: false,
  });
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  Object.assign(antigo, {
    status: "in_progress",
    conclusion: "",
    updatedAt: new Date(m.relogio.t).toISOString(),
  });
  const lista = await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(lista.find((r) => r.databaseId === 500).status, "in_progress");
});

Deno.test("uso errado: vidaMaximaDaLista menor que 60 s ou fora de inteiro recusa", () => {
  const base = {
    livro: { listarRuns() {}, logDoRun() {} },
    sha: SHA,
    rodarGh: async () => "",
  };
  for (const v of [0, 59_999, -1, 1.5, "900000", Number.NaN])
    assertThrows(
      () => criarEvidenciaCombinada({ ...base, vidaMaximaDaLista: v }),
      Error,
      "vidaMaximaDaLista",
    );
  criarEvidenciaCombinada({ ...base, vidaMaximaDaLista: TTL_DA_LISTA_REAL_MS });
});

Deno.test("cota: depois de 60 s sem run novo a fonte só confere (1 chamada por workflow) e NÃO relê a lista", async () => {
  const m = montar({ runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] } });
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 1);
  const antes = m.gh.custo;
  m.relogio.t += TTL_DA_LISTA_REAL_MS - 1;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.custo, antes, "dentro dos 60 s: nenhuma chamada");
  m.relogio.t += 1;
  const lista = await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(lista.length, 1);
  assertEquals(m.gh.listas(CONFERIR), 1, "a lista não foi relida");
  assertEquals(m.gh.custo, antes + 1, "uma conferência de 1 requisição");
  // e os 60 s seguintes contam da conferência
  m.relogio.t += TTL_DA_LISTA_REAL_MS - 1;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.custo, antes + 1, "a conferência renovou o prazo");
});

Deno.test("cota: o run que o PRÓPRIO job cria (livro) aparece na hora, com a lista real guardada e zero chamadas", async () => {
  const m = montar({
    runs: { [CONFERIR]: [], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] },
  });
  assertEquals((await evidenciaDaLoja(m, "loja-a")).estado, "POSITIVA");
  const antes = m.gh.custo;
  // a loja B nasce dentro dos 60 s: a prova dela é do livro, que nunca é guardado
  const b = await evidenciaDaLoja(m, "loja-b");
  assertEquals(b.estado, "POSITIVA", b.motivo);
  assertEquals(m.gh.custo, antes, "nem a lista real foi tocada");
});

Deno.test("cota: apply REAL criado depois da leitura é visto na primeira conferência depois dos 60 s e vence a prova", async () => {
  const runs = { [CONFERIR]: [], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] };
  const m = montar({ runs });
  assertEquals((await evidenciaDaLoja(m, "loja-a")).estado, "POSITIVA");
  runs[APLICAR].push(
    runReal(46_254_443_999, "aplicar em loja-b: x.sql", m.relogio.t + 1000, {
      status: "in_progress",
    }),
  );
  // dentro dos 60 s ainda não (o mesmo preço de sempre, fechado pela trava mútua)
  m.relogio.t += 10_000;
  assertEquals((await evidenciaDaLoja(m, "loja-b")).estado, "POSITIVA");
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const r = await evidenciaDaLoja(m, "loja-b");
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "apply 46254443999");
  assertEquals(
    m.gh.listas(APLICAR),
    2,
    "a sentinela viu o run novo e a lista foi relida",
  );
});

Deno.test("cota: evidência com mais de 6 h continua recusada com a lista guardada e a conferência igual", async () => {
  const real = runReal(101, TITULO, T0 - 5 * HORA - 50 * MIN, {
    headSha: SHA,
  });
  const runs = {
    [CONFERIR]: [real],
    [APLICAR]: [],
    [WORKFLOW_DA_FROTA]: [],
  };
  const m = montar({
    runs,
    gh: { logs: { 101: veredito(SHA) } },
  });
  const decidir = () =>
    evidenciaDaProva({
      consulta: CONSULTA,
      projeto: PROJETO,
      ref: REF,
      sha: SHA,
      topo: SHA,
      validadeHoras: 6,
      agora: m.relogio.t,
      deps: {
        listarRuns: m.fonte.listarRuns,
        logDoRun: m.fonte.logDoRun,
        arvoreIgual: async () => true,
      },
    });
  assertEquals((await decidir()).estado, "POSITIVA");
  // 11 min depois a prova tem 6 h 01 min: a lista guardada (conferida, igual) NÃO a ressuscita
  m.relogio.t += 11 * MIN;
  const lidas = m.gh.listas(CONFERIR);
  const r = await decidir();
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "nas últimas 6 h");
  assertEquals(
    m.gh.listas(CONFERIR),
    lidas,
    "a decisão saiu da lista guardada",
  );
  assert(m.gh.sentinelas(CONFERIR) >= 2, "e foi conferida, não só guardada");
});

Deno.test("cota: lista com run EM ANDAMENTO nunca é conferida pela sentinela: aos 60 s lê de novo (o run termina sem mexer no mais novo)", async () => {
  const outra = runReal(300, "conferir x em loja-z", T0 - 5 * MIN);
  const emCurso = runReal(100, TITULO, T0 - 20 * MIN, {
    status: "in_progress",
  });
  const runs = {
    [CONFERIR]: [outra, emCurso],
    [APLICAR]: [],
    [WORKFLOW_DA_FROTA]: [],
  };
  const m = montar({ runs, gh: { logs: { 100: veredito(SHA) } } });
  const decidir = () =>
    evidenciaDaProva({
      consulta: CONSULTA,
      projeto: PROJETO,
      ref: REF,
      sha: SHA,
      topo: SHA,
      validadeHoras: 6,
      agora: m.relogio.t,
      deps: {
        listarRuns: m.fonte.listarRuns,
        logDoRun: m.fonte.logDoRun,
        arvoreIgual: async () => true,
      },
    });
  const a = await decidir();
  assertEquals(a.estado, "SEM_EVIDENCIA");
  assertStringIncludes(a.motivo, "ainda não terminou");
  // o run em curso termina; o MAIS NOVO (300) continua exatamente igual
  m.relogio.t += 30_000;
  Object.assign(emCurso, {
    status: "completed",
    conclusion: "success",
    updatedAt: new Date(m.relogio.t).toISOString(),
  });
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const b = await decidir();
  assertEquals(b.estado, "POSITIVA", b.motivo);
  assertEquals(m.gh.listas(CONFERIR), 2);
});

Deno.test("cota: sentinela que falha, ou volta torta, não vale como 'igual': a lista é lida de novo (falha fechada)", async () => {
  for (const falha of ["rede", "torta", "sem-total"]) {
    const runs = { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] };
    let quebrar = false;
    const m = montar({
      runs,
      gh: {
        falhar: (args) =>
          quebrar && args[0] === "api" && falha === "rede"
            ? new Error("gh api falhou: rede")
            : null,
      },
    });
    if (falha !== "rede") {
      const original = m.gh.rodarGh;
      m.gh.rodarGh = async (args, o) => {
        const saida = await original(args, o);
        if (!quebrar || args[0] !== "api") return saida;
        return falha === "torta"
          ? "{nao e json"
          : JSON.stringify({ workflow_runs: [] });
      };
    }
    const fonte = criarEvidenciaCombinada({
      livro: m.livro,
      sha: SHA,
      rodarGh: m.gh.rodarGh,
      relogio: m.relogio,
      vidaMaximaDaLista: VIDA_MAXIMA_DA_LISTA_REAL_MS,
    });
    await fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
    quebrar = true;
    m.relogio.t += TTL_DA_LISTA_REAL_MS;
    const lista = await fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
    assertEquals(lista.length, 1, falha);
    assertEquals(m.gh.listas(CONFERIR), 2, `${falha}: relê a lista`);
  }
});

Deno.test("cota: sentinela que falhou ou veio torta NA LEITURA (sem impressão) nunca é 'igual' depois: aos 60 s a lista é lida de novo", async () => {
  for (const falha of ["rede", "torta", "sem-total"]) {
    const original = ghFalso({
      [CONFERIR]: [runReal(101, TITULO, T0 - HORA)],
    });
    let quebrar = true;
    const rodarGh = async (args, o) => {
      if (quebrar && args[0] === "api") {
        if (falha === "rede") throw new Error("gh api falhou: rede");
        original.chamadas.push({ args, opcoes: o });
        return falha === "torta"
          ? "{nao e json"
          : JSON.stringify({ workflow_runs: [] });
      }
      return original.rodarGh(args, o);
    };
    const relogio = relogioEm(T0);
    const fonte = criarEvidenciaCombinada({
      livro: abrirLivro(pasta(), relogio),
      sha: SHA,
      rodarGh,
      relogio,
      vidaMaximaDaLista: VIDA_MAXIMA_DA_LISTA_REAL_MS,
    });
    await fonte.listarRuns(CONFERIR, janelaConferir(relogio.t));
    relogio.t += TTL_DA_LISTA_REAL_MS;
    await fonte.listarRuns(CONFERIR, janelaConferir(relogio.t)); // a sentinela continua quebrada
    assertEquals(original.listas(CONFERIR), 2, `${falha}: sem impressão relê`);
    quebrar = false; // volta a responder: a leitura seguinte já nasce com impressão
    relogio.t += TTL_DA_LISTA_REAL_MS;
    await fonte.listarRuns(CONFERIR, janelaConferir(relogio.t));
    assertEquals(
      original.listas(CONFERIR),
      3,
      `${falha}: relê e agora tem impressão`,
    );
    relogio.t += TTL_DA_LISTA_REAL_MS;
    await fonte.listarRuns(CONFERIR, janelaConferir(relogio.t));
    assertEquals(
      original.listas(CONFERIR),
      3,
      `${falha}: com impressão só confere`,
    );
  }
});

Deno.test("cota: o run mais novo RE-EXECUTADO e concluído de novo (só o updated_at muda) faz reler a lista", async () => {
  const novo = runReal(500, "aplicar em loja-q: a", T0 - HORA);
  const m = montar({ runs: { [APLICAR]: [novo] } });
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  novo.updatedAt = new Date(m.relogio.t).toISOString();
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(m.gh.listas(APLICAR), 2);
});

Deno.test("cota: o run mais novo RE-EXECUTADO (mesmo id e mesmo total, outro estado) faz reler a lista", async () => {
  const novo = runReal(500, "aplicar em loja-q: a", T0 - HORA);
  const runs = {
    [APLICAR]: [novo, runReal(499, "aplicar em loja-q: b", T0 - 2 * HORA)],
  };
  const m = montar({ runs });
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  // o re-run põe o mesmo run de volta em andamento, com updated_at novo
  Object.assign(novo, {
    status: "in_progress",
    conclusion: "",
    updatedAt: new Date(m.relogio.t).toISOString(),
  });
  const lista = await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(m.gh.listas(APLICAR), 2);
  assertEquals(lista.find((r) => r.databaseId === 500).status, "in_progress");
});

Deno.test("cota: run APAGADO (total_count muda, o mais novo é o mesmo) também faz reler a lista", async () => {
  const runs = {
    [APLICAR]: [
      runReal(500, "aplicar em loja-q: a", T0 - HORA),
      runReal(499, "aplicar em loja-q: b", T0 - 2 * HORA),
    ],
  };
  const m = montar({ runs });
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  runs[APLICAR].pop();
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const lista = await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(lista.length, 1);
  assertEquals(m.gh.listas(APLICAR), 2);
});

Deno.test("cota: a lista tem vida máxima de 15 min; a conferência igual não a estica", async () => {
  assertEquals(VIDA_MAXIMA_DA_LISTA_REAL_MS, 15 * MIN);
  const m = montar({ runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] } });
  const t0 = m.relogio.t;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(t0));
  for (let t = t0 + MIN; t < t0 + 15 * MIN; t += MIN) {
    m.relogio.t = t;
    await m.fonte.listarRuns(CONFERIR, janelaConferir(t));
  }
  assertEquals(m.gh.listas(CONFERIR), 1, "até 14 min: só sentinelas");
  m.relogio.t = t0 + 15 * MIN - 1;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 1, "um ms antes dos 15 min ainda vale");
  m.relogio.t = t0 + 15 * MIN;
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  assertEquals(m.gh.listas(CONFERIR), 2, "aos 15 min lê de novo");
});

Deno.test("cota: a impressão é tirada ANTES da leitura (run que nasce no meio dela aparece na conferência seguinte)", async () => {
  const runs = { [CONFERIR]: [], [APLICAR]: [], [WORKFLOW_DA_FROTA]: [] };
  let nasceu = false;
  const m = montar({
    runs,
    gh: {
      depois: (args) => {
        // logo DEPOIS de a lista do aplicar ser respondida, um apply de fora nasce
        if (!nasceu && args[1] === "list" && args.includes(APLICAR)) {
          nasceu = true;
          runs[APLICAR].push(
            runReal(46_254_444_111, "aplicar em loja-b: x.sql", T0 + 1000, {
              status: "in_progress",
            }),
          );
        }
      },
    },
  });
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assert(nasceu);
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const lista = await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assert(
    lista.some((r) => r.databaseId === 46_254_444_111),
    "o apply que nasceu no meio da leitura tem de aparecer",
  );
});

Deno.test("cota: a janela que a leitura conferida NÃO cobre lê de novo (desde mais antigo, emAndamento novo)", async () => {
  const m = montar({
    runs: { [APLICAR]: [runReal(500, "aplicar em loja-q: a", T0 - HORA)] },
  });
  await m.fonte.listarRuns(APLICAR, { desde: T0 - HORA, ate: T0 + HORA });
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  await m.fonte.listarRuns(APLICAR, {
    desde: m.relogio.t - HORA,
    ate: m.relogio.t + HORA,
  });
  assertEquals(m.gh.listas(APLICAR), 1, "mesma cobertura: só conferiu");
  await m.fonte.listarRuns(APLICAR, {
    desde: m.relogio.t - 3 * HORA,
    ate: m.relogio.t + HORA,
  });
  assertEquals(m.gh.listas(APLICAR), 2, "desde mais antigo que o guardado");
  await m.fonte.listarRuns(APLICAR, {
    desde: m.relogio.t - HORA,
    ate: m.relogio.t + HORA,
    emAndamento: true,
  });
  assertEquals(m.gh.listas(APLICAR), 3, "emAndamento que a guardada não tinha");
});

Deno.test("cota: duas lojas pedindo ao MESMO tempo, passados os 60 s, dividem UMA sentinela", async () => {
  const m = montar({ runs: { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] } });
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  const antes = m.gh.sentinelas(CONFERIR);
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const j = janelaConferir(m.relogio.t);
  await Promise.all([
    m.fonte.listarRuns(CONFERIR, j),
    m.fonte.listarRuns(CONFERIR, j),
    m.fonte.listarRuns(CONFERIR, j),
  ]);
  assertEquals(m.gh.sentinelas(CONFERIR), antes + 1);
  assertEquals(m.gh.listas(CONFERIR), 1);
});

Deno.test("cota: a mudança vista pela sentinela faz UMA releitura para todos que esperavam", async () => {
  const runs = { [CONFERIR]: [runReal(101, TITULO, T0 - HORA)] };
  const m = montar({ runs });
  await m.fonte.listarRuns(CONFERIR, janelaConferir(m.relogio.t));
  runs[CONFERIR].push(runReal(102, TITULO, T0 + 1000));
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const j = janelaConferir(m.relogio.t);
  const [a, b] = await Promise.all([
    m.fonte.listarRuns(CONFERIR, j),
    m.fonte.listarRuns(CONFERIR, j),
  ]);
  assertEquals(a.length, 2);
  assertEquals(b.length, 2);
  assertEquals(m.gh.listas(CONFERIR), 2);
});

Deno.test("cota: o JANELA_ESTOUROU nunca é 'conferido': passados os 60 s lê de novo, sem sentinela", async () => {
  const muitos = [];
  for (let i = 0; i < 1200; i++)
    muitos.push(runReal(1_000_000 + i, "x", T0 - 10 * HORA - i * 1000));
  const m = montar({
    runs: { [CONFERIR]: muitos },
    gh: { ignoraCreated: [CONFERIR] },
  });
  const janela = { desde: T0 - HORA, ate: T0 + HORA };
  await assertRejects(() => m.fonte.listarRuns(CONFERIR, janela));
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  const sentinelas = m.gh.sentinelas(CONFERIR);
  const listas = m.gh.listas(CONFERIR);
  await assertRejects(() => m.fonte.listarRuns(CONFERIR, janela));
  assert(m.gh.listas(CONFERIR) > listas, "lê de novo");
  assertEquals(
    m.gh.sentinelas(CONFERIR),
    sentinelas + 1,
    "só a da leitura nova",
  );
});

Deno.test("cota: o frota.yml do PRÓPRIO job em andamento (runsDoLivro) não torna a lista volátil; outro frota.yml em andamento, sim", async () => {
  const proprio = runReal(46_000_000_001, "frota", T0 - 5 * MIN, {
    status: "in_progress",
  });
  const runs = { [APLICAR]: [], [WORKFLOW_DA_FROTA]: [proprio] };
  const m = montar({ runs, runsDoLivro: [proprio.databaseId] });
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(
    m.gh.listas(WORKFLOW_DA_FROTA),
    1,
    "o do próprio job não força releitura",
  );
  // outro frota.yml na fila: vira volátil e é relido a cada 60 s
  runs[WORKFLOW_DA_FROTA].unshift(
    runReal(46_000_000_002, "frota", m.relogio.t, { status: "queued" }),
  );
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(m.gh.listas(WORKFLOW_DA_FROTA), 2, "a sentinela viu o run novo");
  m.relogio.t += TTL_DA_LISTA_REAL_MS;
  await m.fonte.listarRuns(APLICAR, janelaApply(m.relogio.t));
  assertEquals(
    m.gh.listas(WORKFLOW_DA_FROTA),
    3,
    "run em andamento de fora: relê",
  );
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

// ------------- caça de mutantes (2ª rodada, 02/12): a guarda (d) mora no módulo

Deno.test("(d) o frota.yml em andamento de ANTES do `desde` entra na lista de applies qualquer que seja o emAndamento do chamador (a guarda é do módulo, não de quem chama)", async () => {
  // 1.200 frota.yml terminados dentro da janela (a leitura passa a ser por
  // faixa de data: abaixo de 1.000 o GitHub devolve a história inteira e a
  // diferença some) + um na fila e um rodando de 40 dias atrás + um terminado
  // de 40 dias atrás (esse, fora da faixa, nunca entra)
  const frotas = [];
  for (let i = 0; i < 1200; i++)
    frotas.push(runReal(2_000_000 + i, "frota", T0 - 5 * MIN - i * 1000));
  const naFila = runReal(1_999_998, "frota antiga", T0 - 40 * 24 * HORA, {
    status: "queued",
  });
  const rodando = runReal(1_999_999, "frota antiga", T0 - 40 * 24 * HORA, {
    status: "in_progress",
  });
  const terminado = runReal(1_999_997, "frota antiga", T0 - 40 * 24 * HORA);
  frotas.push(naFila, rodando, terminado);
  const janela = { desde: T0 - HORA, ate: T0 };
  for (const pedido of [
    { ...janela, emAndamento: false },
    { ...janela, emAndamento: undefined },
    janela,
    { ...janela, emAndamento: true },
  ]) {
    const m = montar({ runs: { [APLICAR]: [], [WORKFLOW_DA_FROTA]: frotas } });
    const lista = await m.fonte.listarRuns(APLICAR, pedido);
    const ids = new Set(lista.map((r) => r.databaseId));
    const onde = JSON.stringify(pedido);
    assert(ids.has(rodando.databaseId), `rodando, ${onde}`);
    assert(ids.has(naFila.databaseId), `na fila, ${onde}`);
    assertEquals(ids.has(terminado.databaseId), false, `terminado: ${onde}`);
    for (const id of [rodando.databaseId, naFila.databaseId]) {
      const r = lista.find((x) => x.databaseId === id);
      assertStringIncludes(r.displayTitle, `${WORKFLOW_DA_FROTA} ${r.status}:`);
      assert(!/aplicar em/.test(r.displayTitle), "apply SEM alvo");
    }
  }
});

Deno.test("o mesmo id de run duas vezes na lista combinada recusa tudo (ID_DO_GITHUB_INVALIDO): a lista não afirma o que se repete", async () => {
  const m = montar({
    runs: {
      [CONFERIR]: [
        runReal(46_300_000_500, TITULO, T0 - HORA),
        runReal(46_300_000_500, TITULO, T0 - 2 * HORA),
      ],
    },
  });
  const e = await assertRejects(() => m.fonte.listarRuns(CONFERIR));
  assertEquals(e.code, "ID_DO_GITHUB_INVALIDO");
  assertStringIncludes(e.message, "46300000500");
});
