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

const RE_FAIXA_CREATED =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00\.\.\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00$/;

const valorDaOpcao = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const segundoDeIso = (texto) => Math.floor(Date.parse(texto) / 1000) * 1000;

/**
 * Dublê realista do GitHub CLI (`gh run list` / `gh run view`):
 * ordena do mais novo para o mais antigo, aplica `--created` inclusivo por
 * segundo no formato da busca do GitHub e respeita o teto de 1000 por busca.
 */
function ghComCreated(
  porWorkflowESha,
  {
    jobsPorId = {},
    ignoraCreated = false,
    createdVazio = false,
    teto = 1000,
  } = {},
) {
  const chamadas = [];
  const gh = async (args) => {
    chamadas.push(args);
    assert(
      args[0] === "run" && (args[1] === "list" || args[1] === "view"),
      `comando inesperado no dublê: ${JSON.stringify(args)}`,
    );
    if (args[1] === "view") {
      const id = args[2];
      return JSON.stringify({
        jobs: (jobsPorId[id] ?? []).map((name) => ({ name })),
      });
    }
    const w = valorDaOpcao(args, "--workflow");
    const sha = valorDaOpcao(args, "--commit");
    const limite = Number(valorDaOpcao(args, "--limit"));
    const created = valorDaOpcao(args, "--created");
    let lista = [...(porWorkflowESha[`${w}@${sha}`] ?? [])].sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        Number(b.databaseId) - Number(a.databaseId),
    );
    if (created !== undefined) {
      assert(
        RE_FAIXA_CREATED.test(created),
        `faixa --created fora do formato esperado: ${created}`,
      );
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      assert(de <= ate, `faixa --created invertida: ${created}`);
      if (createdVazio) lista = [];
      else if (!ignoraCreated)
        lista = lista.filter((r) => {
          const t = segundoDeIso(r.createdAt);
          return t >= de && t <= ate;
        });
    }
    return JSON.stringify(lista.slice(0, Math.min(limite, teto)));
  };
  return { gh, chamadas };
}

async function esperarErroComLimite(fn, contexto) {
  let erro = null;
  try {
    await fn();
  } catch (e) {
    erro = e;
  }
  assert(erro, `esperava erro (${contexto}), mas concluiu`);
  assertStringIncludes(
    erro.message.toLowerCase(),
    "limite",
    `erro sem 'limite' (${contexto}): ${erro.message}`,
  );
  return erro;
}

Deno.test("LIMITE_POR_LISTA: alinhado ao teto real de 1000 da API do GitHub", () => {
  assertEquals(LIMITE_POR_LISTA, 1000);
});

Deno.test("ghSoLeitura: aceita --created em run list e continua recusando gh api GET, --log e --log-failed", async () => {
  const chamadas = [];
  const gh = ghSoLeitura(async (args) => {
    chamadas.push(args);
    return "[]";
  });
  await gh([
    "run",
    "list",
    "--workflow",
    "conferir-banco-da-loja.yml",
    "--created",
    "2026-11-29T18:00:00+00:00..2026-11-29T18:30:00+00:00",
  ]);
  for (const proibido of [
    ["api", "repos/o/r/actions/runs"],
    ["api", "/repos/o/r/actions/workflows/x.yml/runs?per_page=100"],
    ["run", "view", "1", "--log-failed"],
    ["run", "list", "--log"],
    ["run", "list", "--log-failed"],
    ["run", "download", "1"],
    ["run", "delete", "1"],
  ]) {
    let recusou = false;
    try {
      await gh(proibido);
    } catch (e) {
      recusou = /só lê/.test(e.message);
    }
    assert(recusou, `não recusou ${JSON.stringify(proibido)}`);
  }
  assertEquals(chamadas.length, 1);
});

Deno.test("coletarRuns: menos de 1000 runs (350 runs, antes quebraria em 200) conclui em 1 chamada sem --created", async () => {
  const trezentosECinquenta = Array.from({ length: 350 }, (_, i) =>
    run(`conferir ${i}a em loja-${String(i % 50).padStart(2, "0")}`, i * 2, 10),
  );
  const { gh, chamadas } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: trezentosECinquenta,
  });
  const itens = await coletarRuns({ shas: [SHA_A], gh });
  assertEquals(itens.length, 350);
  const listasConferir = chamadas.filter(
    (a) =>
      a[1] === "list" &&
      valorDaOpcao(a, "--workflow") === "conferir-banco-da-loja.yml",
  );
  assertEquals(listasConferir.length, 1);
  assertEquals(
    chamadas.some((a) => a.includes("--created")),
    false,
  );
  assertEquals(medirRelease(itens).total.runs, 350);
});

Deno.test("coletarRuns: 1450 runs em 30 min pagina só por gh run list --created, deduplica fronteira e mede corretamente", async () => {
  // 1450 runs espalhados em 30 minutos (0..1799 s), com empates propositais de
  // segundo (inclusive na fronteira do corte de 1000) e um publicar antigo na fronteira.
  const runsConferir = Array.from({ length: 1450 }, (_, i) => {
    const seg =
      i >= 440 && i < 460
        ? 600 // 20 runs no mesmo segundo exatamente na fronteira dos 1000 mais novos
        : Math.floor((i * 1799) / 1449);
    const loja = `loja-${String(i % 300).padStart(3, "0")}`;
    return run(`conferir 1a em ${loja}`, seg, 15);
  });
  const idsEsperados = new Set(runsConferir.map((r) => r.databaseId));
  const { gh, chamadas } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: runsConferir,
  });

  const itens = await coletarRuns({ shas: [SHA_A], gh });
  assertEquals(itens.length, 1450);
  const idsColetados = new Set(itens.map((it) => it.run.databaseId));
  assertEquals(idsColetados.size, 1450);
  assertEquals(idsColetados, idsEsperados);

  const listasComCreated = chamadas.filter(
    (a) => a[1] === "list" && a.includes("--created"),
  );
  assert(
    listasComCreated.length >= 1,
    "esperava paginação com --created para 1450 runs",
  );
  assertEquals(
    chamadas.some((a) => a[0] === "api"),
    false,
  );

  // Ordem determinística: mesmo com entrada embaralhada, a ordem final é idêntica.
  const embaralhados = [...runsConferir].reverse();
  const { gh: gh2 } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: embaralhados,
  });
  const itens2 = await coletarRuns({ shas: [SHA_A], gh: gh2 });
  assertEquals(
    itens2.map((it) => it.run.databaseId),
    itens.map((it) => it.run.databaseId),
  );

  // Integração ponta a ponta com executar + medirRelease.
  const saidas = [];
  const { gh: gh3 } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: runsConferir,
  });
  const res = await executar(["--sha", SHA_A], {
    gh: gh3,
    escrever: (l) => saidas.push(l),
    agora: () => T0 + 3600_000,
  });
  assertEquals(res.codigo, 0);
  assertEquals(res.medicao.total.runs, 1450);
  assertEquals(res.medicao.lojas.length, 300);
  assertEquals(res.medicao.total.execucaoMs, 1450 * 15_000);
});

Deno.test("coletarRuns: publicar antigo na fronteira de paginação chama run view apenas uma vez", async () => {
  const runsPub = Array.from({ length: 1100 }, (_, i) => {
    const seg = i >= 95 && i < 105 ? 300 : Math.floor((i * 1200) / 1099);
    const titulo =
      i === 100
        ? TITULO_ANTIGO_DO_PUBLICAR
        : `publicar functions em loja-${String(i % 100).padStart(3, "0")}: fn`;
    return run(titulo, seg, 20);
  });
  const antigo = runsPub[100];
  const { gh, chamadas } = ghComCreated(
    { [`publicar-functions.yml@${SHA_A}`]: runsPub },
    { jobsPorId: { [String(antigo.databaseId)]: ["Publica em savy"] } },
  );
  const itens = await coletarRuns({ shas: [SHA_A], gh });
  assertEquals(itens.length, 1100);
  const views = chamadas.filter((a) => a[1] === "view");
  assertEquals(
    views.map((a) => a[2]),
    [String(antigo.databaseId)],
  );
  const m = medirRelease(itens);
  assert(m.lojas.some((l) => l.loja === "savy"));
});

Deno.test("coletarRuns: bisseção real quando subfaixa enche (>= 1000) e 2 segundos adjacentes (600 + 600) passam sem falso positivo", async () => {
  // Cenário 1: 2600 runs com pico de 1400 runs em 20 segundos (recuo em múltiplas faixas).
  const runsPico = [
    ...Array.from({ length: 800 }, (_, i) =>
      run(`aplicar em loja-${i % 200}: 1.sql`, i, 10),
    ),
    ...Array.from({ length: 1400 }, (_, i) =>
      run(`aplicar em loja-${i % 200}: 2.sql`, 1000 + (i % 20), 10),
    ),
    ...Array.from({ length: 400 }, (_, i) =>
      run(`aplicar em loja-${i % 200}: 3.sql`, 1500 + i, 10),
    ),
  ];
  const { gh, chamadas } = ghComCreated({
    [`aplicar-migrations.yml@${SHA_A}`]: runsPico,
  });
  const itens = await coletarRuns({ shas: [SHA_A], gh });
  assertEquals(itens.length, 2600);
  assertEquals(new Set(itens.map((it) => it.run.databaseId)).size, 2600);
  const faixasAplicar = chamadas.filter(
    (a) =>
      a[1] === "list" &&
      valorDaOpcao(a, "--workflow") === "aplicar-migrations.yml" &&
      a.includes("--created"),
  );
  assert(
    faixasAplicar.length >= 4,
    `esperava múltiplas divisões/bisseções, recebeu ${faixasAplicar.length}`,
  );

  // Cenário 2: subfaixa fechada cheia com runs distribuídos (servidor devolve
  // em ordem ASC, forçando bisseção no ponto médio sem perder nenhum run do meio).
  const runsBissecaoMedia = Array.from({ length: 2400 }, (_, i) =>
    run(`conferir 1a em loja-${i % 150}`, Math.floor(i / 4), 5),
  );
  const chamadasBissecao = [];
  const ghOrdemAsc = async (args) => {
    chamadasBissecao.push(args);
    if (valorDaOpcao(args, "--workflow") !== "conferir-banco-da-loja.yml")
      return "[]";
    const created = valorDaOpcao(args, "--created");
    let lista = [...runsBissecaoMedia];
    if (created !== undefined) {
      assert(RE_FAIXA_CREATED.test(created), `faixa inválida: ${created}`);
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      lista = lista.filter((r) => {
        const t = segundoDeIso(r.createdAt);
        return t >= de && t <= ate;
      });
    }
    // Ordem crescente + extremos nas pontas da 1ª busca para forçar bisseção no meio.
    lista.sort(
      (a, b) =>
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        Number(a.databaseId) - Number(b.databaseId),
    );
    if (created === undefined) {
      // Inclui o mais antigo e o mais novo na 1ª página, deixando runs perdidos no meio.
      const pontaMaisNova = lista[lista.length - 1];
      return JSON.stringify([...lista.slice(0, 999), pontaMaisNova]);
    }
    return JSON.stringify(lista.slice(0, 1000));
  };
  const itensAsc = await coletarRuns({ shas: [SHA_A], gh: ghOrdemAsc });
  assertEquals(itensAsc.length, 2400);
  assertEquals(new Set(itensAsc.map((it) => it.run.databaseId)).size, 2400);
  const faixasBissectadas = chamadasBissecao.filter(
    (a) =>
      valorDaOpcao(a, "--workflow") === "conferir-banco-da-loja.yml" &&
      a.includes("--created"),
  );
  assert(
    faixasBissectadas.length >= 5,
    `esperava bisseção no ponto médio em múltiplas subfaixas, recebeu ${faixasBissectadas.length}`,
  );

  // Cenário 3: 1200 runs em 2 segundos adjacentes (600 em T0, 600 em T0+1s).
  // Cada segundo tem < 1000 runs, logo divide em [T0..T0] e [T0+1s..T0+1s] e conclui.
  const doisSegundos = [
    ...Array.from({ length: 600 }, (_, i) =>
      run(`conferir 1a em loja-${i % 100}`, 0, 5),
    ),
    ...Array.from({ length: 600 }, (_, i) =>
      run(`conferir 1a em loja-${i % 100}`, 1, 5),
    ),
  ];
  const { gh: gh2 } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: doisSegundos,
  });
  const itens2 = await coletarRuns({ shas: [SHA_A], gh: gh2 });
  assertEquals(itens2.length, 1200);
  assertEquals(new Set(itens2.map((it) => it.run.databaseId)).size, 1200);
});

Deno.test("coletarRuns: falha fechado com 'limite' quando --created é ignorado, devolve vazio ou há createdAt inválido", async () => {
  const milEDuzentos = Array.from({ length: 1200 }, (_, i) =>
    run(`conferir 1a em loja-${i % 100}`, i, 5),
  );
  // (a1) Servidor ignora --created e devolve runs fora da faixa pedida
  const { gh: ghIgnora, chamadas: chIgnora } = ghComCreated(
    { [`conferir-banco-da-loja.yml@${SHA_A}`]: milEDuzentos },
    { ignoraCreated: true },
  );
  await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: ghIgnora }),
    "ignora --created",
  );
  assert(
    chIgnora.some((a) => a.includes("--created")),
    "precisa ter tentado paginar com --created antes de recusar",
  );

  // (a2) Servidor devolve [] quando --created é passado (conferência cruzada)
  const { gh: ghVazio, chamadas: chVazio } = ghComCreated(
    { [`conferir-banco-da-loja.yml@${SHA_A}`]: milEDuzentos },
    { createdVazio: true },
  );
  await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: ghVazio }),
    "--created vazio",
  );
  assert(
    chVazio.some((a) => a.includes("--created")),
    "precisa ter tentado paginar com --created antes de detectar vazio",
  );

  // (a3) createdAt ausente/inválido numa lista cheia
  const comDataInvalida = milEDuzentos
    .slice(0, 1000)
    .map((r, i) => (i === 500 ? { ...r, createdAt: "invalida" } : r));
  const { gh: ghDataRuim } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: comDataInvalida,
  });
  const erroData = await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: ghDataRuim }),
    "createdAt inválido",
  );
  assertStringIncludes(erroData.message, "createdAt");
});

Deno.test("coletarRuns: falha fechado com 'limite' quando >= 1000 runs caem no mesmo segundo (1 s)", async () => {
  // Caso 1: todos os 1050 runs no mesmo segundo
  const mesmoSegundo = Array.from({ length: 1050 }, (_, i) =>
    run(`conferir 1a em loja-${i % 100}`, 500, 5),
  );
  const { gh: gh1 } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: mesmoSegundo,
  });
  const erro1 = await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: gh1 }),
    "todos no mesmo segundo",
  );
  assertStringIncludes(erro1.message, "mesmo segundo");

  // Caso 2: 200 runs em T0+120s e 1050 runs no mesmo segundo T0+60s
  // (a 1ª chamada tem intervalo > 1s, entra na paginação e encontra o segundo estourado)
  const misto = [
    ...Array.from({ length: 1050 }, (_, i) =>
      run(`conferir 1a em loja-${i % 100}`, 60, 5),
    ),
    ...Array.from({ length: 200 }, (_, i) =>
      run(`conferir 1a em loja-${i % 100}`, 120, 5),
    ),
  ];
  const { gh: gh2, chamadas: ch2 } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: misto,
  });
  const erro2 = await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: gh2 }),
    "segundo estourado após 1ª chamada",
  );
  assertStringIncludes(erro2.message, "mesmo segundo");
  assert(
    ch2.some((a) => a.includes("--created")),
    "precisa ter entrado na paginação com --created",
  );

  // Via executar(): sai 1 com "limite" e nunca grava relatório parcial em disco.
  const saidas = [];
  let gravou = false;
  const { gh: ghExec } = ghComCreated({
    [`conferir-banco-da-loja.yml@${SHA_A}`]: mesmoSegundo,
  });
  const res = await executar(
    ["--sha", SHA_A, "--saida", "parcial.md", "--json", "parcial.json"],
    {
      gh: ghExec,
      escrever: (l) => saidas.push(l),
      gravar: () => {
        gravou = true;
      },
    },
  );
  assertEquals(res.codigo, 1);
  assertEquals(gravou, false);
  assertStringIncludes(saidas.join("\n").toLowerCase(), "limite");
});

Deno.test("coletarRuns: falha fechado com 'limite' em estagnação (sem novos databaseId) ou excesso de faixas", async () => {
  // (c1) Estagnação: dublê devolve os MESMOS 1000 databaseId com createdAt
  // ajustado para dentro da faixa pedida (zero progresso de novos IDs).
  const idsFixos = Array.from({ length: 1000 }, (_, i) => 500_000 + i);
  let chamadasEstagnacao = 0;
  const ghEstagnado = async (args) => {
    if (valorDaOpcao(args, "--workflow") !== "conferir-banco-da-loja.yml")
      return "[]";
    chamadasEstagnacao += 1;
    const created = valorDaOpcao(args, "--created");
    const [de, ate] = created
      ? created.split("..").map((s) => Date.parse(s))
      : [T0, T0 + 3600_000];
    const span = Math.max(1000, ate - de);
    const lista = idsFixos.map((id, i) => {
      const t = de + Math.floor((i * span) / 1000);
      const tIso = new Date(t).toISOString();
      return {
        databaseId: id,
        displayTitle: `conferir 1a em loja-${i % 50}`,
        createdAt: tIso,
        startedAt: tIso,
        updatedAt: new Date(t + 5000).toISOString(),
        status: "completed",
        conclusion: "success",
      };
    });
    return JSON.stringify(lista);
  };
  await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: ghEstagnado }),
    "estagnação de databaseId",
  );
  assert(
    chamadasEstagnacao >= 2 && chamadasEstagnacao <= 5,
    `estagnação fora do esperado: ${chamadasEstagnacao} chamadas`,
  );

  // (c2) Estagnação pura sem mudar createdAt: na 2ª chamada devolve 1000
  // cópias válidas de um run já visto na fronteira (mesmo databaseId e mesmo createdAt).
  const baseFronteira = Array.from({ length: 1000 }, (_, i) =>
    run(`conferir 1a em loja-${i % 50}`, i, 5),
  );
  let chamadasDup = 0;
  const ghDuplicado = async (args) => {
    if (valorDaOpcao(args, "--workflow") !== "conferir-banco-da-loja.yml")
      return "[]";
    chamadasDup += 1;
    if (!args.includes("--created")) return JSON.stringify(baseFronteira);
    return JSON.stringify(Array.from({ length: 1000 }, () => baseFronteira[0]));
  };
  await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: ghDuplicado }),
    "estagnação com cópias do mesmo databaseId na fronteira",
  );
  assertEquals(chamadasDup, 2);

  // (c3) Excesso de faixas: gerador infinito sempre devolve 1000 runs NOVOS
  // dentro de qualquer faixa pedida (aborta ao bater no teto seguro de chamadas).
  let idSintetico = 9_000_000;
  let chamadasInfinitas = 0;
  const ghInfinito = async (args) => {
    if (valorDaOpcao(args, "--workflow") !== "conferir-banco-da-loja.yml")
      return "[]";
    chamadasInfinitas += 1;
    const created = valorDaOpcao(args, "--created");
    const [de, ate] = created
      ? created.split("..").map((s) => Date.parse(s))
      : [T0 - 100 * 86_400_000, T0];
    const span = Math.max(1000, ate - de);
    const lista = Array.from({ length: 1000 }, (_, i) => {
      const t = de + Math.floor((i * span) / 999);
      const tIso = new Date(t).toISOString();
      return {
        databaseId: idSintetico++,
        displayTitle: `conferir 1a em loja-${i % 50}`,
        createdAt: tIso,
        startedAt: tIso,
        updatedAt: new Date(t + 5000).toISOString(),
        status: "completed",
        conclusion: "success",
      };
    });
    return JSON.stringify(lista);
  };
  await esperarErroComLimite(
    () => coletarRuns({ shas: [SHA_A], gh: ghInfinito }),
    "excesso de faixas/chamadas",
  );
  assert(
    chamadasInfinitas > 10 && chamadasInfinitas <= 200,
    `excesso de faixas fora da janela esperada: ${chamadasInfinitas} chamadas`,
  );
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
