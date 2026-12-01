// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/medir-tempo-da-release.mjs — quanto tempo uma release levou para
 * chegar ao banco e às functions de cada loja (29/11/2026, tarefa 1 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - a etapa e a loja saem do TÍTULO do run, os mesmos títulos que o portão
 *    usa como evidência (`conferir <consulta> em <projeto>`,
 *    `aplicar em <projeto>: ...`, `publicar functions em <projeto>: ...`);
 *    o publicar antigo, sem título próprio, cai para o nome do job
 *    (`Publica em <projeto>`); título desconhecido vira "sem loja", nunca some;
 *  - as contas: execução (início → fim de cada run), fila (criado → início),
 *    janela (primeiro disparo → último fim) e tempo PARADO entre runs (a janela
 *    menos a união dos intervalos, para que dois runs em paralelo não contem
 *    em dobro);
 *  - as bordas: nenhum run, o mesmo run duas vezes (dois --sha iguais), run em
 *    andamento (fora das somas, listado), run que falhou (conta e é listado),
 *    data ilegível (fora das somas, listado);
 *  - a coleta SÓ LÊ: o gh que ela recebe recusa qualquer subcomando que não
 *    seja `run list` / `run view`; lista que enche o limite é recusada (não se
 *    mede release pela metade calado);
 *  - o comando: --sha obrigatório e de 40 hex (2 = uso errado), saída 1 quando
 *    não há run nenhum.
 *
 * Dublês com dados inventados: nenhuma rede, nenhum gh de verdade.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  LIMITE_POR_LISTA,
  TITULO_ANTIGO_DO_PUBLICAR,
  WORKFLOWS_DA_RELEASE,
  classificarRun,
  coletarRuns,
  executar,
  formatarDuracao,
  formatarMarkdown,
  ghSoLeitura,
  lerArgumentos,
  medirRelease,
} from "../scripts/frota/medir-tempo-da-release.mjs";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const T0 = Date.parse("2026-11-29T18:00:00Z");
const iso = (segundos) => new Date(T0 + segundos * 1000).toISOString();

let proximoId = 1000;
/** Um run completo, com fila de `fila` s e execução de `dura` s, criado em `em` s. */
function run(
  titulo,
  em,
  dura,
  { fila = 0, conclusion = "success", ...resto } = {},
) {
  return {
    databaseId: proximoId++,
    displayTitle: titulo,
    createdAt: iso(em),
    startedAt: iso(em + fila),
    updatedAt: iso(em + fila + dura),
    status: "completed",
    conclusion,
    ...resto,
  };
}
const item = (workflow, r, jobs) => ({ workflow, run: r, jobs });

// ------------------------------------------------------------ classificarRun

Deno.test("classificarRun: os três títulos do portão viram etapa + loja", () => {
  assertEquals(
    classificarRun("conferir-banco-da-loja.yml", {
      displayTitle: "conferir 233a-conferir-x-aplicado em ikcous-publicada",
    }),
    {
      etapa: "conferir",
      loja: "ikcous-publicada",
      detalhe: "233a-conferir-x-aplicado",
    },
  );
  assertEquals(
    classificarRun("aplicar-migrations.yml", {
      displayTitle: "aplicar em savy: 20261682000000_so_avalia.sql",
    }),
    { etapa: "aplicar", loja: "savy", detalhe: "20261682000000_so_avalia.sql" },
  );
  assertEquals(
    classificarRun("publicar-functions.yml", {
      displayTitle: "publicar functions em savy: criar-pagamento send-push",
    }),
    { etapa: "functions", loja: "savy", detalhe: "criar-pagamento send-push" },
  );
});

Deno.test("classificarRun: o publicar ANTIGO (sem run-name) acha a loja pelo nome do job; sem job legível fica sem loja", () => {
  const antigo = { displayTitle: TITULO_ANTIGO_DO_PUBLICAR };
  assertEquals(
    classificarRun("publicar-functions.yml", antigo, ["Publica em savy"]),
    { etapa: "functions", loja: "savy", detalhe: "" },
  );
  for (const jobs of [
    null,
    [],
    ["outra coisa"],
    ["Publica em savy", "Publica em ikcous-publicada"],
  ])
    assertEquals(
      classificarRun("publicar-functions.yml", antigo, jobs).loja,
      null,
      JSON.stringify(jobs),
    );
});

Deno.test("classificarRun: título desconhecido, de outro workflow ou forjado com quebra de linha fica sem loja", () => {
  assertEquals(
    classificarRun("conferir-banco-da-loja.yml", {
      displayTitle: "Conferir banco",
    }).loja,
    null,
  );
  assertEquals(
    classificarRun("conferir-banco-da-loja.yml", {
      displayTitle: "conferir 1a em savy\naplicar em savy: x",
    }).loja,
    null,
  );
  // o título do apply num run do conferir não vira apply
  assertEquals(
    classificarRun("conferir-banco-da-loja.yml", {
      displayTitle: "aplicar em savy: x",
    }).loja,
    null,
  );
  assertEquals(
    classificarRun("ci.yml", { displayTitle: "conferir a em savy" }),
    null,
  );
});

// --------------------------------------------------------------- medirRelease

Deno.test("medirRelease: soma execução e fila por loja e etapa, e a janela vai do primeiro disparo ao último fim", () => {
  const m = medirRelease([
    item("conferir-banco-da-loja.yml", run("conferir 1b em loja-a", 0, 20)),
    item(
      "aplicar-migrations.yml",
      run("aplicar em loja-a: 1.sql", 60, 40, { fila: 5 }),
    ),
    item("conferir-banco-da-loja.yml", run("conferir 1a em loja-a", 120, 15)),
    item(
      "publicar-functions.yml",
      run("publicar functions em loja-b: x", 200, 50),
    ),
  ]);
  const a = m.lojas.find((l) => l.loja === "loja-a");
  assertEquals(a.runs, 3);
  assertEquals(a.etapas.conferir, { runs: 2, execucaoMs: 35_000, filaMs: 0 });
  assertEquals(a.etapas.aplicar, {
    runs: 1,
    execucaoMs: 40_000,
    filaMs: 5_000,
  });
  assertEquals(a.janelaMs, 135_000); // 0 -> 135
  assertEquals(a.ocupadoMs, 20_000 + 45_000 + 15_000);
  assertEquals(a.paradoMs, 135_000 - 80_000);
  const b = m.lojas.find((l) => l.loja === "loja-b");
  assertEquals(b.etapas.functions.runs, 1);
  assertEquals(m.total.runs, 4);
  assertEquals(m.total.janelaMs, 250_000);
  assertEquals(m.total.execucaoMs, 125_000);
  assertEquals(m.total.inicio, iso(0));
  assertEquals(m.total.fim, iso(250));
  // ordem: quem começou primeiro
  assertEquals(
    m.lojas.map((l) => l.loja),
    ["loja-a", "loja-b"],
  );
});

Deno.test("medirRelease: dois runs em PARALELO não contam o tempo ocupado em dobro", () => {
  const m = medirRelease([
    item("conferir-banco-da-loja.yml", run("conferir 1a em loja-a", 0, 60)),
    item("conferir-banco-da-loja.yml", run("conferir 1a em loja-b", 30, 60)),
  ]);
  assertEquals(m.total.janelaMs, 90_000);
  assertEquals(m.total.ocupadoMs, 90_000);
  assertEquals(m.total.paradoMs, 0);
  assertEquals(m.total.execucaoMs, 120_000);
});

Deno.test("medirRelease: nenhum run = medição vazia, sem NaN nem data inventada", () => {
  const m = medirRelease([]);
  assertEquals(m.lojas, []);
  assertEquals(m.total.runs, 0);
  assertEquals(m.total.janelaMs, 0);
  assertEquals(m.total.inicio, null);
  assertEquals(m.total.fim, null);
});

Deno.test("medirRelease: o mesmo run duas vezes (dois --sha iguais) conta uma vez só", () => {
  const r = run("conferir 1a em loja-a", 0, 10);
  const m = medirRelease([
    item("conferir-banco-da-loja.yml", r),
    item("conferir-banco-da-loja.yml", { ...r }),
  ]);
  assertEquals(m.total.runs, 1);
  assertEquals(m.total.execucaoMs, 10_000);
});

Deno.test("medirRelease: run em andamento e run com data ilegível ficam FORA das somas e são listados", () => {
  const andando = {
    ...run("aplicar em loja-a: 2.sql", 100, 0),
    status: "in_progress",
    conclusion: "",
  };
  const ilegivel = {
    ...run("conferir 2a em loja-a", 50, 10),
    updatedAt: "ontem",
  };
  const m = medirRelease([
    item("conferir-banco-da-loja.yml", run("conferir 1a em loja-a", 0, 10)),
    item("aplicar-migrations.yml", andando),
    item("conferir-banco-da-loja.yml", ilegivel),
  ]);
  assertEquals(m.total.runs, 1);
  assertEquals(m.total.execucaoMs, 10_000);
  assertEquals(
    m.emAndamento.map((r) => r.databaseId),
    [andando.databaseId],
  );
  assertEquals(
    m.ilegiveis.map((r) => r.databaseId),
    [ilegivel.databaseId],
  );
});

Deno.test("medirRelease: run que FALHOU conta no tempo (o tempo foi gasto) e é listado; título sem loja também", () => {
  const falhou = run("aplicar em loja-a: 1.sql", 0, 30, {
    conclusion: "failure",
  });
  const semLoja = run("Conferir banco", 40, 5);
  const m = medirRelease([
    item("aplicar-migrations.yml", falhou),
    item("conferir-banco-da-loja.yml", semLoja),
  ]);
  assertEquals(m.total.runs, 2);
  assertEquals(m.total.execucaoMs, 35_000);
  assertEquals(
    m.naoSucesso.map((r) => r.databaseId),
    [falhou.databaseId],
  );
  assertEquals(
    m.lojas.map((l) => l.loja),
    ["loja-a", "(sem loja)"],
  );
});

// ------------------------------------------------------------ formatação

Deno.test("formatarDuracao: horas, minutos e segundos legíveis", () => {
  assertEquals(formatarDuracao(0), "0 s");
  assertEquals(formatarDuracao(18_400), "18 s");
  assertEquals(formatarDuracao(4 * 60_000 + 12_000), "4 min 12 s");
  assertEquals(
    formatarDuracao(3_600_000 + 5 * 60_000 + 3_000),
    "1 h 05 min 03 s",
  );
});

Deno.test("formatarMarkdown: traz total, cada loja, cada etapa e as listas de exceção", () => {
  const m = medirRelease([
    item("conferir-banco-da-loja.yml", run("conferir 1a em loja-a", 0, 20)),
    item(
      "aplicar-migrations.yml",
      run("aplicar em loja-a: 1.sql", 30, 40, { conclusion: "failure" }),
    ),
  ]);
  const md = formatarMarkdown(m, { shas: [SHA_A], geradoEm: iso(999) });
  assertStringIncludes(md, SHA_A);
  assertStringIncludes(md, "| loja-a |");
  assertStringIncludes(md, "Janela total");
  assertStringIncludes(md, "1 min 10 s");
  assertStringIncludes(md, "não terminaram em sucesso");
  assert(!md.includes("NaN"));
});

// ------------------------------------------------------------- coleta

Deno.test("ghSoLeitura: só `run list` e `run view` passam; qualquer outro subcomando é recusado antes de rodar", async () => {
  const chamadas = [];
  const gh = ghSoLeitura(async (args) => {
    chamadas.push(args);
    return "[]";
  });
  await gh(["run", "list", "--workflow", "x.yml"]);
  await gh(["run", "view", "1", "--json", "jobs"]);
  for (const proibido of [
    ["workflow", "run", "aplicar-migrations.yml"],
    ["run", "rerun", "1"],
    ["run", "cancel", "1"],
    ["run", "view", "1", "--log"],
    ["api", "-X", "POST", "x"],
    ["pr", "merge", "1"],
    // segundo termo "list"/"view", mas não é run: só a guarda do `run` pega
    ["secret", "list"],
    ["variable", "view", "X"],
    [],
  ]) {
    let recusou = false;
    try {
      await gh(proibido);
    } catch (e) {
      recusou = /só lê/.test(e.message);
    }
    assert(recusou, `não recusou ${JSON.stringify(proibido)}`);
  }
  assertEquals(chamadas.length, 2);
});

/** gh falso: `run list` devolve por (workflow, sha); `run view` devolve os jobs por id. */
function ghFalso(porWorkflowESha, jobsPorId = {}) {
  const chamadas = [];
  const gh = async (args) => {
    chamadas.push(args);
    if (args[1] === "list") {
      const w = args[args.indexOf("--workflow") + 1];
      const sha = args[args.indexOf("--commit") + 1];
      return JSON.stringify(porWorkflowESha[`${w}@${sha}`] ?? []);
    }
    const id = args[2];
    return JSON.stringify({
      jobs: (jobsPorId[id] ?? []).map((name) => ({ name })),
    });
  };
  return { gh, chamadas };
}

Deno.test("coletarRuns: lê os três workflows em cada SHA, filtra por commit e busca o job só do publicar antigo", async () => {
  const antigo = run(TITULO_ANTIGO_DO_PUBLICAR, 300, 40);
  const novo = run("publicar functions em savy: x", 400, 40);
  const conferir = run("conferir 1a em savy", 0, 10);
  const { gh, chamadas } = ghFalso(
    {
      [`conferir-banco-da-loja.yml@${SHA_A}`]: [conferir],
      [`publicar-functions.yml@${SHA_B}`]: [antigo, novo],
    },
    { [String(antigo.databaseId)]: ["Publica em ikcous-publicada"] },
  );
  const itens = await coletarRuns({ shas: [SHA_A, SHA_B], gh });
  assertEquals(itens.length, 3);
  const lista = chamadas.filter((a) => a[1] === "list");
  assertEquals(lista.length, WORKFLOWS_DA_RELEASE.length * 2);
  for (const a of lista) {
    assert(a.includes("--commit"));
    assertEquals(a[a.indexOf("--limit") + 1], String(LIMITE_POR_LISTA));
  }
  const views = chamadas.filter((a) => a[1] === "view");
  assertEquals(
    views.map((a) => a[2]),
    [String(antigo.databaseId)],
  );
  const m = medirRelease(itens);
  assertEquals(m.lojas.map((l) => l.loja).sort(), ["ikcous-publicada", "savy"]);
});

Deno.test("coletarRuns: lista que enche o limite é recusada (release medida pela metade não sai calada)", async () => {
  const cheia = Array.from({ length: LIMITE_POR_LISTA }, (_, i) =>
    run(`conferir ${i}a em savy`, i, 1),
  );
  const { gh } = ghFalso({ [`conferir-banco-da-loja.yml@${SHA_A}`]: cheia });
  let erro = null;
  try {
    await coletarRuns({ shas: [SHA_A], gh });
  } catch (e) {
    erro = e;
  }
  assert(erro, "não recusou");
  assertStringIncludes(erro.message, "limite");
});

// ------------------------------------------------------------- comando

Deno.test("lerArgumentos: --sha obrigatório, 40 hex minúsculos, repetível e sem duplicata; opção desconhecida recusa", () => {
  assertEquals(lerArgumentos(["--sha", SHA_A]).shas, [SHA_A]);
  assertEquals(
    lerArgumentos([
      "--sha",
      SHA_A,
      "--sha",
      SHA_B,
      "--sha",
      SHA_A,
      "--saida",
      "x.md",
    ]),
    { shas: [SHA_A, SHA_B], saida: "x.md", json: null },
  );
  for (const ruim of [
    [],
    ["--sha"],
    ["--sha", "abc"],
    ["--sha", SHA_A.toUpperCase()],
    ["--sha", SHA_A, "--promover"],
    ["--saida", "x.md"],
  ])
    assertThrows(
      () => lerArgumentos(ruim),
      Error,
      undefined,
      JSON.stringify(ruim),
    );
});

Deno.test("executar: uso errado sai 2 sem chamar o gh; nenhum run sai 1; medição sai 0 e escreve o markdown", async () => {
  const saidas = [];
  const escrever = (l) => saidas.push(l);
  let chamou = false;
  const ghQueNaoPodeRodar = async () => {
    chamou = true;
    return "[]";
  };
  assertEquals(
    (await executar(["--sha", "x"], { gh: ghQueNaoPodeRodar, escrever }))
      .codigo,
    2,
  );
  assertEquals(chamou, false);

  const vazio = ghFalso({});
  assertEquals(
    (await executar(["--sha", SHA_A], { gh: vazio.gh, escrever })).codigo,
    1,
  );
  assertStringIncludes(saidas.join("\n"), "nenhum run");

  const gravados = {};
  const cheio = ghFalso({
    [`aplicar-migrations.yml@${SHA_A}`]: [run("aplicar em savy: 1.sql", 0, 30)],
  });
  const r = await executar(
    ["--sha", SHA_A, "--saida", "m.md", "--json", "m.json"],
    {
      gh: cheio.gh,
      escrever,
      gravar: (arquivo, texto) => {
        gravados[arquivo] = texto;
      },
      agora: () => T0,
    },
  );
  assertEquals(r.codigo, 0);
  assertStringIncludes(gravados["m.md"], "| savy |");
  assertEquals(JSON.parse(gravados["m.json"]).total.runs, 1);
});

Deno.test("executar: gh que falha (rede, login) sai 1 com o motivo, sem exceção", async () => {
  const saidas = [];
  const r = await executar(["--sha", SHA_A], {
    gh: async () => {
      throw new Error("gh: HTTP 502");
    },
    escrever: (l) => saidas.push(l),
  });
  assertEquals(r.codigo, 1);
  assertStringIncludes(saidas.join("\n"), "HTTP 502");
});
