// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/restauracao.mjs — de qual run anterior o job
 * da frota restaura diário e livro (01/12/2026, tarefa T6i da
 * SPEC-T6-FROTA-NO-JOB-01-12, B2 do REDESENHO).
 *
 * O QUE ESTES TESTES MEDEM, com listas de mentira na forma da API REST
 * (nenhuma rede):
 *  - B2: restaura do run MAIS NOVO desta versão que tem artefato válido; os
 *    runs depois dele (sem artefato, artefato vencido) saem em
 *    `posteriores` (ficam FORA de runsDoLivro, contam como apply pela regra
 *    d); DESCONFIADO só quando nenhum run anterior teve artefato válido;
 *  - re-run (run_attempt > 1) com artefato -t1 válido É fonte, com
 *    `fonteNoLivro: false` (a T6j o deixa fora de runsDoLivro); sem
 *    artefato e MAIS NOVO que a fonte (ou sem fonte nenhuma) = RECUSA
 *    RERUN_SEM_ARTEFATO (o GitHub pode apagar o -t1 no re-run); run_attempt
 *    ilegível no escolhido, ou num run posterior sem artefato = RECUSA;
 *  - outro frota.yml em andamento ou na fila (de qualquer ramo/SHA) = RECUSA;
 *  - empate de created_at que decide a ordem = RECUSA;
 *  - run de outro SHA, ramo, evento ou workflow é ignorado (nem fonte, nem
 *    posterior);
 *  - artefato fora do padrão `frota-<sha>-run<id>-t1`, de tentativa ≠ 1,
 *    vencido, ou preso a outro run é ignorado;
 *  - lista torta, contexto torto, run atual ausente = RECUSA (falha fechada);
 *  - FRONTEIRA com a T6j: aqui só o METADADO. O manifesto (conteúdo) é
 *    conferido na T6j, que RECUSA se ele não bate — sem cair para um run
 *    mais velho (por isso o resultado não traz alternativas).
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  CAMINHO_DO_FROTA,
  escolherRestauracao,
  nomeDoArtefato,
} from "../scripts/frota/orquestrador/job/restauracao.mjs";

const SHA = "a1".repeat(20);
const OUTRO_SHA = "c3".repeat(20);
const BASE = "claude/app-major-upgrade-wmc8x2";
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const AGORA = Date.parse("2026-12-01T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const ID_ATUAL = 46254449000;
const MARCA = "ghp_MARCASEGREDO0123456789abcdef";

const CTX = Object.freeze({
  sha: SHA,
  base: BASE,
  runIdAtual: ID_ATUAL,
  agoraMs: AGORA,
});

/** Um run de frota.yml como a API REST lista (GET …/actions/runs). */
function run(id, horasAtras, campos = {}) {
  return {
    id,
    path: ".github/workflows/frota.yml",
    event: "workflow_dispatch",
    head_branch: BASE,
    head_sha: SHA,
    status: "completed",
    conclusion: "failure",
    run_attempt: 1,
    created_at: iso(AGORA - horasAtras * HORA),
    ...campos,
  };
}

const atual = (campos = {}) =>
  run(ID_ATUAL, 0.1, { status: "in_progress", conclusion: null, ...campos });

/** Um artefato como a API REST lista (GET …/actions/artifacts). */
function artefato(runId, campos = {}) {
  return {
    id: runId + 7,
    name: `frota-${SHA}-run${runId}-t1`,
    size_in_bytes: 1234,
    expired: false,
    created_at: iso(AGORA - HORA),
    expires_at: iso(AGORA + 2 * DIA),
    workflow_run: { id: runId, head_branch: BASE, head_sha: SHA },
    ...campos,
  };
}

const escolhe = (runs, arts, ctx = CTX) => escolherRestauracao(runs, arts, ctx);

function assertRestaura(r, runId, posteriores = [], fonteNoLivro = true) {
  assertEquals(r.estado, "RESTAURAR", JSON.stringify(r));
  assertEquals(r.runId, runId);
  assertEquals(r.posteriores, posteriores);
  assertEquals(r.fonteNoLivro, fonteNoLivro);
}

function assertRecusa(r, motivo) {
  assertEquals(r.estado, "RECUSA", JSON.stringify(r));
  assertEquals(r.motivo, motivo);
}

// ── caminho feliz ────────────────────────────────────────────────────────

Deno.test("nome do artefato: frota-<sha>-run<id>-t1", () => {
  assertEquals(nomeDoArtefato(SHA, 123), `frota-${SHA}-run123-t1`);
  assertEquals(CAMINHO_DO_FROTA, ".github/workflows/frota.yml");
});

Deno.test("escolhe o mais novo com artefato válido; o artefato vai junto", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  const r = escolhe(runs, [artefato(100), artefato(200)]);
  assertRestaura(r, 200, []);
  assertEquals(r.artefato, { id: 207, nome: `frota-${SHA}-run200-t1` });
});

Deno.test("a ordem da lista não importa (decide created_at)", () => {
  const runs = [atual(), run(200, 3), run(100, 5)];
  assertRestaura(escolhe(runs, [artefato(200), artefato(100)]), 200);
  // id maior mas criado antes: quem vale é created_at
  const r2 = escolhe(
    [run(300, 5), run(100, 3), atual()],
    [artefato(300), artefato(100)],
  );
  assertRestaura(r2, 100, []);
});

Deno.test("path com @ref (como a API devolve às vezes) é tirado", () => {
  const runs = [
    run(100, 5, { path: ".github/workflows/frota.yml@refs/heads/x" }),
    atual(),
  ];
  assertRestaura(escolhe(runs, [artefato(100)]), 100);
});

Deno.test("qualquer conclusão serve: o run que morreu no tempo-limite subiu o artefato", () => {
  for (const conclusion of ["success", "failure", "cancelled", "timed_out"]) {
    const runs = [run(100, 5, { conclusion }), atual()];
    assertRestaura(escolhe(runs, [artefato(100)]), 100);
  }
});

// ── B2 ───────────────────────────────────────────────────────────────────

Deno.test("B2: o run mais novo SEM artefato (recusou na entrada) não apaga o anterior", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  assertRestaura(escolhe(runs, [artefato(100)]), 100, [200]);
});

Deno.test("B2: vários posteriores sem artefato saem todos, em ordem de criação", () => {
  const runs = [run(100, 9), run(400, 2), run(200, 5), run(300, 4), atual()];
  assertRestaura(escolhe(runs, [artefato(100)]), 100, [200, 300, 400]);
});

Deno.test("B2: artefato vencido (expired) não vale; cai no anterior", () => {
  const runs = [run(100, 30), run(200, 3), atual()];
  const r = escolhe(runs, [artefato(100), artefato(200, { expired: true })]);
  assertRestaura(r, 100, [200]);
});

Deno.test("B2: expires_at no passado (ou agora) não vale, mesmo com expired=false", () => {
  const runs = [run(100, 30), run(200, 3), atual()];
  for (const expires_at of [iso(AGORA - 1), iso(AGORA)]) {
    const r = escolhe(runs, [artefato(100), artefato(200, { expires_at })]);
    assertRestaura(r, 100, [200]);
  }
});

Deno.test("B2: expires_at ausente, null ou ilegível = não vale", () => {
  const runs = [run(100, 30), run(200, 3), atual()];
  for (const expires_at of [undefined, null, "amanhã"]) {
    const r = escolhe(runs, [artefato(100), artefato(200, { expires_at })]);
    assertRestaura(r, 100, [200]);
  }
});

Deno.test("B2: DESCONFIADO só quando nenhum run anterior teve artefato válido", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  const r = escolhe(runs, [artefato(200, { expired: true })]);
  assertEquals(r.estado, "DESCONFIADO");
  assertEquals(r.motivo, "SEM_ARTEFATO_VALIDO");
  assertEquals(r.posteriores, [100, 200]);
  assertEquals(r.runId, undefined);
});

Deno.test("primeiro run da versão: DESCONFIADO sem posteriores", () => {
  const r = escolhe([atual()], []);
  assertEquals(r.estado, "DESCONFIADO");
  assertEquals(r.posteriores, []);
});

Deno.test("um run criado DEPOIS do atual e já terminado nunca é fonte; vai em posteriores", () => {
  const runs = [run(100, 5), atual(), run(ID_ATUAL + 5, -0.05)];
  const r = escolhe(runs, [artefato(100), artefato(ID_ATUAL + 5)]);
  assertRestaura(r, 100, [ID_ATUAL + 5]);
});

// ── outro frota.yml ativo ────────────────────────────────────────────────

Deno.test("outro frota.yml desta versão em andamento ou na fila = RECUSA", () => {
  for (const status of [
    "in_progress",
    "queued",
    "waiting",
    "pending",
    "requested",
  ]) {
    const runs = [
      run(100, 5),
      run(200, 3, { status, conclusion: null }),
      atual(),
    ];
    assertRecusa(escolhe(runs, [artefato(100)]), "OUTRO_FROTA_ATIVO");
  }
});

Deno.test("outro frota.yml ativo de OUTRO SHA, ramo ou evento também recusa", () => {
  for (const campos of [
    { head_sha: OUTRO_SHA },
    { head_branch: "outro-ramo" },
    { event: "push" },
  ]) {
    const runs = [
      run(100, 5),
      run(200, 3, { status: "queued", conclusion: null, ...campos }),
      atual(),
    ];
    assertRecusa(escolhe(runs, [artefato(100)]), "OUTRO_FROTA_ATIVO");
  }
});

Deno.test("status ausente ou estranho conta como ativo (falha fechada)", () => {
  for (const status of [undefined, null, "", "Completed"]) {
    const runs = [run(100, 5), run(200, 3, { status }), atual()];
    assertRecusa(escolhe(runs, [artefato(100)]), "OUTRO_FROTA_ATIVO");
  }
});

Deno.test("o próprio run atual em andamento não recusa; outro workflow em andamento também não", () => {
  const runs = [
    run(100, 5),
    run(150, 1, {
      path: ".github/workflows/aplicar-migrations.yml",
      status: "in_progress",
    }),
    atual(),
  ];
  assertRestaura(escolhe(runs, [artefato(100)]), 100);
});

// ── empate de created_at ─────────────────────────────────────────────────

Deno.test("empate de created_at entre dois candidatos = RECUSA", () => {
  const runs = [run(100, 3), run(200, 3), atual()];
  assertRecusa(
    escolhe(runs, [artefato(100), artefato(200)]),
    "EMPATE_DE_CRIACAO",
  );
});

Deno.test("empate do escolhido com um run sem artefato = RECUSA (não dá para saber quem é posterior)", () => {
  const runs = [run(50, 9), run(100, 3), run(200, 3), atual()];
  assertRecusa(
    escolhe(runs, [artefato(50), artefato(100)]),
    "EMPATE_DE_CRIACAO",
  );
});

Deno.test("empate com o run atual = RECUSA", () => {
  const runs = [run(100, 5), run(200, 0.1), atual()];
  assertRecusa(
    escolhe(runs, [artefato(100), artefato(200)]),
    "EMPATE_DE_CRIACAO",
  );
});

Deno.test("empate entre runs mais velhos que o escolhido não importa", () => {
  const runs = [run(50, 9), run(60, 9), run(100, 3), atual()];
  assertRestaura(escolhe(runs, [artefato(50), artefato(100)]), 100);
});

Deno.test("created_at ilegível num run desta versão = RECUSA", () => {
  for (const created_at of [undefined, null, "ontem", ""]) {
    const runs = [run(100, 5), run(200, 3, { created_at }), atual()];
    assertRecusa(escolhe(runs, [artefato(100)]), "DATA_ILEGIVEL");
  }
});

// ── tentativa 2 ──────────────────────────────────────────────────────────

Deno.test("re-run com artefato -t1 válido É fonte (o diário da tentativa 1 vem), mas fica fora do livro", () => {
  // cenário do bloqueio: o 200 falhou um apply na tentativa 1 (FALHA_ANTERIOR
  // no diário, artefato -t1 no ar); o dono clicou Re-run; a tentativa 2
  // recusou na entrada (D7) e não subiu nada. O 300 tem de restaurar do 200,
  // senão o apply que falhou repete sozinho (D-1).
  for (const run_attempt of [2, 3]) {
    const runs = [run(100, 5), run(200, 3, { run_attempt }), atual()];
    const r = escolhe(runs, [artefato(100), artefato(200)]);
    assertRestaura(r, 200, [], false);
    assertEquals(r.artefato, { id: 207, nome: `frota-${SHA}-run200-t1` });
  }
});

// A GUARDA (rodada c): o GitHub pode apagar o artefato -t1 depois de um
// re-run (as fontes se contradizem). Re-run MAIS NOVO que a fonte, sem -t1
// válido, reabriria em silêncio o caso do D-1: RECUSA.

Deno.test("(a) re-run MAIS NOVO que a fonte e sem -t1 válido = RECUSA RERUN_SEM_ARTEFATO", () => {
  for (const arts200 of [
    [],
    [artefato(200, { name: `frota-${SHA}-run200-t2` })],
    [artefato(200, { expired: true })],
    [artefato(200, { workflow_run: { id: 100 } })],
  ]) {
    for (const run_attempt of [2, 3]) {
      const runs = [run(100, 5), run(200, 3, { run_attempt }), atual()];
      const r = escolhe(runs, [artefato(100), ...arts200]);
      assertRecusa(r, "RERUN_SEM_ARTEFATO");
      assert(r.detalhe.includes("200"), r.detalhe);
    }
  }
});

Deno.test("(a) o detalhe só leva o id, nunca texto do GitHub", () => {
  const runs = [
    run(100, 5),
    run(200, 3, { run_attempt: 2, head_branch: BASE, display_title: MARCA }),
    atual(),
  ];
  const r = escolhe(runs, [artefato(100)]);
  assertRecusa(r, "RERUN_SEM_ARTEFATO");
  assert(!JSON.stringify(r).includes(MARCA));
});

Deno.test("(a) vale também para o re-run criado depois do atual e já terminado", () => {
  const runs = [
    run(100, 5),
    atual(),
    run(ID_ATUAL + 5, -0.05, { run_attempt: 2 }),
  ];
  assertRecusa(escolhe(runs, [artefato(100)]), "RERUN_SEM_ARTEFATO");
});

Deno.test("(b) o mesmo re-run COM -t1 válido: RESTAURAR dele, fonteNoLivro false", () => {
  const runs = [run(100, 5), run(200, 3, { run_attempt: 2 }), atual()];
  assertRestaura(escolhe(runs, [artefato(100), artefato(200)]), 200, [], false);
});

Deno.test("(c) re-run mais VELHO que a fonte não interfere", () => {
  const runs = [
    run(100, 5, { run_attempt: 2 }),
    run(200, 3),
    run(150, 9, { run_attempt: null }),
    atual(),
  ];
  assertRestaura(escolhe(runs, [artefato(200)]), 200, []);
});

Deno.test("(d) nenhuma fonte e um re-run sem -t1 = RECUSA, não DESCONFIADO", () => {
  const runs = [run(100, 5), run(200, 3, { run_attempt: 2 }), atual()];
  assertRecusa(escolhe(runs, []), "RERUN_SEM_ARTEFATO");
  // sozinho também
  assertRecusa(
    escolhe([run(200, 3, { run_attempt: 2 }), atual()], []),
    "RERUN_SEM_ARTEFATO",
  );
});

Deno.test("(e) nenhuma fonte e nenhum re-run: DESCONFIADO, como sempre", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  const r = escolhe(runs, []);
  assertEquals(r.estado, "DESCONFIADO");
  assertEquals(r.posteriores, [100, 200]);
});

Deno.test("(f) re-run de outra versão (SHA, ramo, evento, workflow) é ignorado", () => {
  for (const campos of [
    { head_sha: OUTRO_SHA },
    { head_branch: "outro-ramo" },
    { event: "push" },
    { path: ".github/workflows/outro.yml" },
  ]) {
    const runs = [
      run(100, 5),
      run(200, 3, { run_attempt: 2, ...campos }),
      atual(),
    ];
    assertRestaura(escolhe(runs, [artefato(100)]), 100, []);
    const sem = [run(200, 3, { run_attempt: 2, ...campos }), atual()];
    assertEquals(escolhe(sem, []).estado, "DESCONFIADO");
  }
});

Deno.test("re-run escolhido com posteriores normais: fonteNoLivro false e os posteriores saem", () => {
  const runs = [
    run(200, 5, { run_attempt: 2 }),
    run(300, 3),
    run(400, 2),
    atual(),
  ];
  assertRestaura(escolhe(runs, [artefato(200)]), 200, [300, 400], false);
});

Deno.test("re-run escolhido e outro re-run depois dele sem -t1 = RECUSA", () => {
  const runs = [
    run(200, 5, { run_attempt: 2 }),
    run(400, 2, { run_attempt: 2 }),
    atual(),
  ];
  assertRecusa(escolhe(runs, [artefato(200)]), "RERUN_SEM_ARTEFATO");
});

Deno.test("run_attempt ilegível no run que seria escolhido = RECUSA (falha fechada)", () => {
  for (const run_attempt of [undefined, null, "1", 0, -1, 1.5]) {
    const runs = [run(100, 5), run(200, 3, { run_attempt }), atual()];
    assertRecusa(
      escolhe(runs, [artefato(100), artefato(200)]),
      "TENTATIVA_ILEGIVEL",
    );
  }
});

Deno.test("run_attempt ilegível num run posterior à fonte e SEM artefato = RECUSA (não se descarta em silêncio)", () => {
  for (const run_attempt of [undefined, null, "1", 0, -1, 1.5]) {
    const runs = [run(100, 5), run(200, 3, { run_attempt }), atual()];
    const r = escolhe(runs, [artefato(100)]);
    assertRecusa(r, "TENTATIVA_ILEGIVEL");
    assert(r.detalhe.includes("200"), r.detalhe);
  }
});

Deno.test("run_attempt ilegível sem nenhuma fonte = RECUSA, não DESCONFIADO", () => {
  const runs = [run(200, 3, { run_attempt: null }), atual()];
  assertRecusa(escolhe(runs, []), "TENTATIVA_ILEGIVEL");
});

Deno.test("run_attempt ilegível num run MAIS VELHO que a fonte não interfere", () => {
  const runs = [run(100, 5, { run_attempt: null }), run(200, 3), atual()];
  assertRestaura(escolhe(runs, [artefato(200)]), 200, []);
});

Deno.test("artefato de tentativa diferente de 1 é ignorado", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  const arts = [
    artefato(100),
    artefato(200, { name: `frota-${SHA}-run200-t2` }),
  ];
  assertRestaura(escolhe(runs, arts), 100, [200]);
});

// ── run de outra versão / workflow ───────────────────────────────────────

Deno.test("run de outro SHA, ramo, evento ou workflow é ignorado (nem fonte, nem posterior)", () => {
  for (const campos of [
    { head_sha: OUTRO_SHA },
    { head_branch: "outro-ramo" },
    { event: "push" },
    { path: ".github/workflows/frota-velho.yml" },
    { path: ".github/workflows/sub/frota.yml" },
  ]) {
    const runs = [run(100, 5), run(200, 3, campos), atual()];
    const r = escolhe(runs, [artefato(100), artefato(200)]);
    assertRestaura(r, 100, []);
  }
});

// ── nome do artefato ─────────────────────────────────────────────────────

Deno.test("nome fora do padrão frota-<sha>-run<id>-t1 é ignorado", () => {
  for (const name of [
    `frota-${SHA}-run200-t1.zip`,
    `xfrota-${SHA}-run200-t1`,
    `frota-${OUTRO_SHA}-run200-t1`,
    `frota-${SHA.toUpperCase()}-run200-t1`,
    `frota-${SHA}-run100-t1`, // nome de outro run, preso ao 200
    `frota-${SHA}-run0200-t1`,
    `frota-${SHA}-run200-t01`,
    `frota-${SHA}-run200`,
    "diario",
  ]) {
    const runs = [run(100, 5), run(200, 3), atual()];
    const r = escolhe(runs, [artefato(100), artefato(200, { name })]);
    assertRestaura(r, 100, [200]);
  }
});

Deno.test("artefato preso a outro run, ou sem workflow_run, é ignorado", () => {
  for (const workflow_run of [
    undefined,
    null,
    { id: 100, head_branch: BASE, head_sha: SHA },
    { id: "200", head_branch: BASE, head_sha: SHA },
    { id: 200, head_branch: BASE, head_sha: OUTRO_SHA },
    { id: 200, head_branch: "outro-ramo", head_sha: SHA },
  ]) {
    const runs = [run(100, 5), run(200, 3), atual()];
    const r = escolhe(runs, [artefato(100), artefato(200, { workflow_run })]);
    assertRestaura(r, 100, [200]);
  }
});

Deno.test("artefato com id torto é ignorado", () => {
  for (const id of ["207", 0, -1, 1.5, null]) {
    const runs = [run(100, 5), run(200, 3), atual()];
    const r = escolhe(runs, [artefato(100), artefato(200, { id })]);
    assertRestaura(r, 100, [200]);
  }
});

Deno.test("dois artefatos válidos para o run escolhido = RECUSA (qual?)", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  const arts = [artefato(100), artefato(200), artefato(200, { id: 999 })];
  assertRecusa(escolhe(runs, arts), "ARTEFATO_DUPLICADO");
});

Deno.test("artefato válido de run que não está na lista não vira fonte", () => {
  const runs = [run(100, 5), atual()];
  const r = escolhe(runs, [artefato(100), artefato(250)]);
  assertRestaura(r, 100, []);
});

// ── fronteira com a T6j ──────────────────────────────────────────────────

Deno.test("FRONTEIRA: só o metadado decide; manifesto é da T6j e o resultado não traz alternativa", () => {
  // o artefato do 200 pode ter manifesto torto: daqui não se vê. A T6j
  // confere e RECUSA — nunca volta aqui para pegar o 100.
  const runs = [run(100, 5), run(200, 3), atual()];
  const r = escolhe(runs, [artefato(100), artefato(200, { size_in_bytes: 0 })]);
  assertRestaura(r, 200, []);
  assertEquals(Object.keys(r).sort(), [
    "artefato",
    "estado",
    "fonteNoLivro",
    "posteriores",
    "runId",
  ]);
});

// ── falha fechada ────────────────────────────────────────────────────────

Deno.test("run atual ausente da lista = RECUSA", () => {
  assertRecusa(escolhe([run(100, 5)], [artefato(100)]), "RUN_ATUAL_AUSENTE");
});

Deno.test("run atual de outra versão/ramo/evento/workflow = RECUSA", () => {
  for (const campos of [
    { head_sha: OUTRO_SHA },
    { head_branch: "x" },
    { event: "push" },
    { path: ".github/workflows/outro.yml" },
  ]) {
    assertRecusa(
      escolhe([run(100, 5), atual(campos)], [artefato(100)]),
      "RUN_ATUAL_ALHEIO",
    );
  }
});

Deno.test("run atual com created_at ilegível = RECUSA", () => {
  assertRecusa(
    escolhe([run(100, 5), atual({ created_at: "x" })], [artefato(100)]),
    "DATA_ILEGIVEL",
  );
});

Deno.test("id repetido na lista de frota.yml = RECUSA", () => {
  const runs = [run(100, 5), run(100, 5), atual()];
  assertRecusa(escolhe(runs, [artefato(100)]), "LISTA_ILEGIVEL");
});

Deno.test("frota.yml com id torto = RECUSA", () => {
  for (const id of ["100", 0, -1, 1.5, 2 ** 53, null]) {
    const runs = [run(100, 5), run(id, 3), atual()];
    assertRecusa(escolhe(runs, [artefato(100)]), "LISTA_ILEGIVEL");
  }
});

Deno.test("listas que não são listas, ou item que não é objeto = RECUSA", () => {
  const ok = [run(100, 5), atual()];
  assertRecusa(escolhe(null, []), "LISTA_ILEGIVEL");
  assertRecusa(escolhe({}, []), "LISTA_ILEGIVEL");
  assertRecusa(escolhe(ok, null), "LISTA_ILEGIVEL");
  assertRecusa(escolhe(ok, "x"), "LISTA_ILEGIVEL");
  assertRecusa(escolhe([...ok, null], []), "LISTA_ILEGIVEL");
  assertRecusa(escolhe(ok, [artefato(100), 7]), "LISTA_ILEGIVEL");
});

Deno.test("contexto torto = RECUSA", () => {
  const runs = [run(100, 5), atual()];
  for (const ctx of [
    null,
    { ...CTX, sha: "abc" },
    { ...CTX, sha: SHA.toUpperCase() },
    { ...CTX, base: "" },
    { ...CTX, base: 7 },
    { ...CTX, runIdAtual: "1" },
    { ...CTX, runIdAtual: 0 },
    { ...CTX, runIdAtual: 2 ** 52 },
    { ...CTX, agoraMs: Number.NaN },
    { ...CTX, agoraMs: undefined },
  ]) {
    assertRecusa(escolhe(runs, [artefato(100)], ctx), "CONTEXTO_INVALIDO");
  }
});

Deno.test("o detalhe da recusa nunca ecoa texto vindo do GitHub", () => {
  const runs = [
    run(100, 5),
    run(200, 3, {
      status: "queued",
      display_title: MARCA,
      head_branch: MARCA,
    }),
    atual(),
  ];
  const r = escolhe(runs, [artefato(100)]);
  assertRecusa(r, "OUTRO_FROTA_ATIVO");
  assert(!JSON.stringify(r).includes(MARCA));
  const r2 = escolhe([run(100, 5, { created_at: MARCA }), atual()], []);
  assertRecusa(r2, "DATA_ILEGIVEL");
  assert(!JSON.stringify(r2).includes(MARCA));
});

Deno.test("é pura: não muda as listas recebidas", () => {
  const runs = [run(100, 5), run(200, 3), atual()];
  const arts = [artefato(100)];
  const antes = JSON.stringify([runs, arts]);
  escolhe(runs, arts);
  assertEquals(JSON.stringify([runs, arts]), antes);
});
