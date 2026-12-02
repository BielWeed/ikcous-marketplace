// @ts-nocheck
/**
 * ANTES DE CRESCER, limite 1 (01/12/2026): as listas de runs do `frota.yml` que
 * a frota lê com 150-300 lojas. Nada de rede: o `gh` é um dublê que imita o
 * GitHub (filtro por status e por head_sha; com filtro o GitHub NÃO devolve
 * mais de 1.000 resultados por consulta, e o `total_count` segue contando tudo).
 *
 * O QUE ESTES TESTES MEDEM (a borda, e cada um tem o mutante que o derruba):
 *  - `frotasAtivas` (o orquestrador antes de disparar): com 2.500 frota.yml no
 *    histórico NÃO lança mais (antes o run 1.001 travava toda execução para
 *    sempre) e acha o run em andamento mesmo que ele esteja na posição 2.400 da
 *    lista (a leitura "só as 1.000 páginas mais novas" o perderia: falso
 *    "nenhum ativo", o furo perigoso);
 *  - lista pequena continua custando UMA chamada (não se paga o que não precisa);
 *  - o que não se leu inteiro nunca vira "vazio": status com mais de 1.000,
 *    página curta com `total_count` maior, leitura que falha e item torto
 *    LANÇAM; estado que a lista não conhece, entre os 100 mais novos, TRAVA;
 *  - `lerRunsDaFrota` (a restauração do job): acima do teto de 30 páginas a
 *    lista não é mais recusada de cara, é lida por SHA e por status (os runs que
 *    a escolha usa), e continua recusando (LISTA_INCOMPLETA) quando até a
 *    leitura filtrada passa do teto do GitHub.
 */
import {
  assert,
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { frotasAtivas } from "../scripts/frota/orquestrador/disparo-da-frota.mjs";
import {
  PAGINAS_MAXIMAS_DE_RUNS,
  lerRunsDaFrota,
} from "../scripts/frota/orquestrador/job/restauracao.mjs";

const SHA = "a".repeat(40);
const OUTRO = "b".repeat(40);
const T0 = Date.parse("2026-12-01T12:00:00Z");
const TETO_COM_FILTRO = 1000;

const run = (id, status, over = {}) => ({
  id,
  status,
  conclusion: status === "completed" ? "success" : null,
  head_sha: OUTRO,
  head_branch: "base",
  event: "workflow_dispatch",
  path: ".github/workflows/frota.yml",
  run_attempt: 1,
  created_at: new Date(T0 - id * 1000).toISOString(),
  ...over,
});

/** `n` runs terminados, do mais novo ao mais antigo (ids altos = novos). */
const historico = (n, base = 100_000) =>
  Array.from({ length: n }, (_, i) => run(base - i, "completed"));

/** O GitHub de mentira: a lista de um workflow, com filtro e o corte de 1.000 sob filtro. */
function githubFalso(todos, { totalFalso, quebra } = {}) {
  const chamadas = [];
  let maiorPaginaFiltrada = 0;
  const rodarGh = async (args) => {
    chamadas.push(args[1]);
    if (quebra?.(args[1])) throw new Error("gh api falhou: HTTP 502");
    const url = new URL(`https://x/${args[1]}`);
    const q = (k) => url.searchParams.get(k);
    let lista = todos;
    const comFiltro = ["status", "head_sha", "branch", "event"].some(
      (k) => q(k) !== null,
    );
    if (q("status") !== null)
      lista = lista.filter((r) => r.status === q("status"));
    if (q("head_sha") !== null)
      lista = lista.filter((r) => r.head_sha === q("head_sha"));
    const total = lista.length;
    if (comFiltro) lista = lista.slice(0, TETO_COM_FILTRO);
    const por = Number(q("per_page"));
    const pagina = Number(q("page"));
    if (comFiltro) {
      maiorPaginaFiltrada = Math.max(maiorPaginaFiltrada, pagina);
      // medido no GitHub (01/12/2026): depois do corte de 1.000 a página 11 filtrada
      // vem com total_count 0 e nenhum item
      if (pagina > TETO_COM_FILTRO / por)
        return JSON.stringify({ total_count: 0, workflow_runs: [] });
    }
    const corpo = {
      total_count: totalFalso?.(args[1], total) ?? total,
      workflow_runs: lista.slice((pagina - 1) * por, pagina * por),
    };
    return JSON.stringify(corpo);
  };
  return { rodarGh, chamadas, maiorPaginaFiltrada: () => maiorPaginaFiltrada };
}

const ids = (r) => r.map((x) => x.id);

// ---------------------------------------------------------------- frotasAtivas

Deno.test("frotasAtivas: com 2.500 frota.yml no histórico NÃO lança e acha o ativo que está na posição 2.400", async () => {
  const todos = historico(2500);
  todos[3] = run(77_001, "queued");
  todos[2400] = run(77_002, "waiting");
  const gh = githubFalso(todos);
  const r = await frotasAtivas({ rodarGh: gh.rodarGh });
  assertEquals(ids(r).sort(), [77_001, 77_002]);
  // sem aumentar muito as chamadas: a foto + os 5 estados, uma página cada
  assert(gh.chamadas.length <= 8, `chamadas: ${gh.chamadas.length}`);
});

Deno.test("frotasAtivas: o ativo MAIS ANTIGO da lista (depois de 1.000 runs) não escapa", async () => {
  const todos = historico(1500);
  todos.push(run(1, "in_progress"));
  const r = await frotasAtivas({ rodarGh: githubFalso(todos).rodarGh });
  assertEquals(ids(r), [1]);
});

Deno.test("frotasAtivas: lista pequena custa UMA chamada só (como antes)", async () => {
  const todos = [run(5, "queued"), run(4, "completed"), run(3, "completed")];
  const gh = githubFalso(todos);
  const r = await frotasAtivas({ rodarGh: gh.rodarGh });
  assertEquals(ids(r), [5]);
  assertEquals(gh.chamadas.length, 1);
});

Deno.test("frotasAtivas: lista de 100 exatos (página cheia, nada além) fecha com a foto e o total", async () => {
  const gh = githubFalso(historico(100));
  assertEquals(await frotasAtivas({ rodarGh: gh.rodarGh }), []);
  assertEquals(gh.chamadas.length, 1);
});

Deno.test("frotasAtivas: um estado com mais de 1.000 runs LANÇA (a lista cortada nunca vira 'nenhum ativo')", async () => {
  const todos = [
    ...Array.from({ length: 1200 }, (_, i) => run(90_000 - i, "queued")),
    ...historico(300),
  ];
  await assertRejects(
    () => frotasAtivas({ rodarGh: githubFalso(todos).rodarGh }),
    Error,
    "não se lê inteira",
  );
});

Deno.test("frotasAtivas: nunca pede a página 11 de uma consulta filtrada (o GitHub corta em 1.000 e responde total_count 0)", async () => {
  const todos = [
    ...Array.from({ length: 1200 }, (_, i) => run(90_000 - i, "queued")),
    ...historico(300),
  ];
  const gh = githubFalso(todos);
  await assertRejects(
    () => frotasAtivas({ rodarGh: gh.rodarGh }),
    Error,
    "não se lê inteira",
  );
  assertEquals(gh.maiorPaginaFiltrada(), 10);
});

Deno.test("frotasAtivas: total_count que ENCOLHE no meio da leitura (o 0 da página depois do corte) = lista cortada, LANÇA (nunca completa)", async () => {
  const completos = historico(100);
  const rodarGh = async (args) => {
    const url = new URL(`https://x/${args[1]}`);
    const status = url.searchParams.get("status");
    const pagina = Number(url.searchParams.get("page"));
    if (status === null)
      return JSON.stringify({ total_count: 500, workflow_runs: completos });
    if (status === "queued" && pagina === 1)
      return JSON.stringify({
        total_count: 500,
        workflow_runs: Array.from({ length: 100 }, (_, i) =>
          run(50_000 - i, "completed"),
        ),
      });
    if (status === "queued")
      return JSON.stringify({ total_count: 0, workflow_runs: [] });
    return JSON.stringify({ total_count: 0, workflow_runs: [] });
  };
  await assertRejects(
    () => frotasAtivas({ rodarGh }),
    Error,
    "não se lê inteira",
  );
});

Deno.test("frotasAtivas: página CURTA com total_count maior (resposta cortada) não vira 'vazio'", async () => {
  // a foto diz 500 e traz 60: não é a lista inteira, então se lê por estado
  const completos = historico(60);
  const rodarGh = async (args) => {
    const url = new URL(`https://x/${args[1]}`);
    const status = url.searchParams.get("status");
    if (status === null)
      return JSON.stringify({ total_count: 500, workflow_runs: completos });
    if (status === "in_progress")
      return JSON.stringify({
        total_count: 1,
        workflow_runs: [run(42, "in_progress")],
      });
    return JSON.stringify({ total_count: 0, workflow_runs: [] });
  };
  assertEquals(ids(await frotasAtivas({ rodarGh })), [42]);
  // e se a leitura por estado também vem cortada, LANÇA
  const cortada = async (args) => {
    const url = new URL(`https://x/${args[1]}`);
    const status = url.searchParams.get("status");
    if (status === null)
      return JSON.stringify({ total_count: 500, workflow_runs: completos });
    return JSON.stringify({
      total_count: status === "queued" ? 7 : 0,
      workflow_runs: status === "queued" ? [run(9, "queued")] : [],
    });
  };
  await assertRejects(
    () => frotasAtivas({ rodarGh: cortada }),
    Error,
    "não se lê inteira",
  );
});

Deno.test("frotasAtivas: estado que a lista não conhece, entre os 100 mais novos, TRAVA (nunca 'livre')", async () => {
  const todos = historico(400);
  todos[5] = run(88_000, "estado_novo_do_github");
  const r = await frotasAtivas({ rodarGh: githubFalso(todos).rodarGh });
  assertEquals(ids(r), [88_000]);
});

Deno.test("frotasAtivas: a leitura que falha em UM estado LANÇA; item torto LANÇA", async () => {
  const todos = historico(300);
  await assertRejects(
    () =>
      frotasAtivas({
        rodarGh: githubFalso(todos, {
          quebra: (c) => c.includes("status=waiting"),
        }).rodarGh,
      }),
    Error,
  );
  const torto = async (args) => {
    const status = new URL(`https://x/${args[1]}`).searchParams.get("status");
    return JSON.stringify({
      total_count: status === null ? 300 : 1,
      workflow_runs:
        status === null ? historico(100) : [{ id: "x", status: "queued" }],
    });
  };
  await assertRejects(
    () => frotasAtivas({ rodarGh: torto }),
    Error,
    "frota.yml",
  );
});

Deno.test("frotasAtivas: o mesmo run em duas leituras (foto e estado) conta UMA vez", async () => {
  const todos = historico(300);
  todos[1] = run(66_000, "queued");
  const r = await frotasAtivas({ rodarGh: githubFalso(todos).rodarGh });
  assertEquals(ids(r), [66_000]);
});

// ---------------------------------------------------------------- lerRunsDaFrota

Deno.test("lerRunsDaFrota: lista dentro do teto = a lista inteira, sem filtro (como sempre foi)", async () => {
  const todos = [...historico(130), run(5, "in_progress", { head_sha: SHA })];
  const gh = githubFalso(todos);
  const r = await lerRunsDaFrota({ rodarGh: gh.rodarGh, sha: SHA });
  assertEquals(r.length, 131);
  assert(gh.chamadas.every((c) => !/status=|head_sha=/.test(c)));
});

Deno.test("lerRunsDaFrota: acima do teto de páginas lê por SHA e por estado e traz o que a escolha usa", async () => {
  const todos = historico(PAGINAS_MAXIMAS_DE_RUNS * 100 + 400);
  // desta versão, terminado, na posição 3.300 (fora das 30 páginas)
  todos[3300] = run(55_001, "completed", { head_sha: SHA });
  // de outra versão e ainda andando, na posição 3.200
  todos[3200] = run(55_002, "queued");
  // o run atual
  todos[1] = run(55_003, "in_progress", { head_sha: SHA });
  const gh = githubFalso(todos);
  const r = await lerRunsDaFrota({ rodarGh: gh.rodarGh, sha: SHA });
  const lidos = new Set(ids(r));
  for (const esperado of [55_001, 55_002, 55_003])
    assert(lidos.has(esperado), `faltou o run ${esperado}`);
  assertEquals(ids(r).length, lidos.size, "run repetido na lista");
  // não leu 30 páginas à toa: o total_count da 1ª já dizia que passa do teto
  assert(gh.chamadas.length <= 10, `chamadas: ${gh.chamadas.length}`);
});

Deno.test("lerRunsDaFrota: se até a leitura por SHA passa do teto do GitHub, RECUSA (LISTA_INCOMPLETA)", async () => {
  const todos = [
    ...Array.from({ length: 1200 }, (_, i) =>
      run(90_000 - i, "completed", { head_sha: SHA }),
    ),
    ...historico(PAGINAS_MAXIMAS_DE_RUNS * 100 + 10, 50_000),
  ];
  const e = await lerRunsDaFrota({
    rodarGh: githubFalso(todos).rodarGh,
    sha: SHA,
  }).then(
    () => null,
    (x) => x,
  );
  assertEquals(e?.motivo, "LISTA_INCOMPLETA");
});

Deno.test("lerRunsDaFrota: estado com mais de 1.000 RECUSA (nunca lista cortada)", async () => {
  const todos = [
    ...Array.from({ length: 1100 }, (_, i) => run(90_000 - i, "queued")),
    ...historico(PAGINAS_MAXIMAS_DE_RUNS * 100 + 10, 50_000),
  ];
  const e = await lerRunsDaFrota({
    rodarGh: githubFalso(todos).rodarGh,
    sha: SHA,
  }).then(
    () => null,
    (x) => x,
  );
  assertEquals(e?.motivo, "LISTA_INCOMPLETA");
});

Deno.test("lerRunsDaFrota: página CURTA com total_count maior (dentro do teto) RECUSA em vez de aceitar a lista pela metade", async () => {
  const rodarGh = async () =>
    JSON.stringify({ total_count: 250, workflow_runs: historico(40) });
  const e = await lerRunsDaFrota({ rodarGh, sha: SHA }).then(
    () => null,
    (x) => x,
  );
  assertEquals(e?.motivo, "LISTA_INCOMPLETA");
});

Deno.test("lerRunsDaFrota: o gh que falha em um estado da leitura filtrada não vira lista (lança)", async () => {
  const todos = historico(PAGINAS_MAXIMAS_DE_RUNS * 100 + 10);
  await assertRejects(
    () =>
      lerRunsDaFrota({
        rodarGh: githubFalso(todos, {
          quebra: (c) => c.includes("status=pending"),
        }).rodarGh,
        sha: SHA,
      }),
    Error,
  );
});

Deno.test("lerRunsDaFrota: nunca pede a página 11 de uma consulta filtrada", async () => {
  const todos = [
    ...Array.from({ length: 1050 }, (_, i) =>
      run(90_000 - i, "completed", { head_sha: SHA }),
    ),
    ...historico(PAGINAS_MAXIMAS_DE_RUNS * 100 + 10, 50_000),
  ];
  const gh = githubFalso(todos);
  await lerRunsDaFrota({ rodarGh: gh.rodarGh, sha: SHA }).then(
    () => null,
    (x) => x,
  );
  assert(
    gh.maiorPaginaFiltrada() <= 10,
    `pediu a página ${gh.maiorPaginaFiltrada()}`,
  );
});

Deno.test("lerRunsDaFrota: total_count que ENCOLHE no meio da leitura = RECUSA LISTA_INCOMPLETA (nunca lista completa pela metade)", async () => {
  // 1ª página: 100 itens e total 500; depois o GitHub responde total_count 0 e nada
  const rodarGh = async (args) => {
    const pagina = Number(
      new URL(`https://x/${args[1]}`).searchParams.get("page"),
    );
    return JSON.stringify(
      pagina === 1
        ? { total_count: 500, workflow_runs: historico(100) }
        : { total_count: 0, workflow_runs: [] },
    );
  };
  const e = await lerRunsDaFrota({ rodarGh, sha: SHA }).then(
    () => null,
    (x) => x,
  );
  assertEquals(e?.motivo, "LISTA_INCOMPLETA");
});

// ------------------------- total_count que ENCOLHE mas ainda cobre o que já se leu

/**
 * O `total_count` cai de 250 para 200 entre as duas páginas e a 2ª página traz 100 itens:
 * 200 lidos, total 200. A guarda "itens a mais que o total" NÃO pega (200 não passa de 200),
 * e sem a guarda do encolhimento a lista fecharia "completa" com um total que o próprio
 * GitHub desmentiu no meio da leitura. O 500 → 0 dos testes de cima é pego pelas DUAS guardas
 * (0 itens lidos 100 > 0), por isso não isola esta.
 */
const gh250Depois200 = async (args) => {
  const url = new URL(`https://x/${args[1]}`);
  const pagina = Number(url.searchParams.get("page"));
  return JSON.stringify(
    pagina === 1
      ? { total_count: 250, workflow_runs: historico(100) }
      : { total_count: 200, workflow_runs: historico(100, 50_000) },
  );
};

Deno.test("frotasAtivas: total_count que encolhe de 250 para 200 com 200 itens lidos (o encolhimento que ainda cobre o lido) = lista incompleta, LANÇA — nunca 'completa'", async () => {
  await assertRejects(
    () => frotasAtivas({ rodarGh: gh250Depois200 }),
    Error,
    "não se lê inteira",
  );
});

Deno.test("lerRunsDaFrota: total_count que encolhe de 250 para 200 com 200 itens lidos RECUSA LISTA_INCOMPLETA — nunca 200 itens como lista inteira", async () => {
  const e = await lerRunsDaFrota({ rodarGh: gh250Depois200, sha: SHA }).then(
    () => null,
    (x) => x,
  );
  assertEquals(e?.motivo, "LISTA_INCOMPLETA");
});

Deno.test("lerRunsDaFrota e frotasAtivas: CONTROLE, o mesmo par de páginas com o total ESTÁVEL em 200 fecha a lista (o teste de cima só falha pelo encolhimento)", async () => {
  const estavel = async (args) => {
    const pagina = Number(
      new URL(`https://x/${args[1]}`).searchParams.get("page"),
    );
    return JSON.stringify({
      total_count: 200,
      workflow_runs: pagina === 1 ? historico(100) : historico(100, 50_000),
    });
  };
  const lista = await lerRunsDaFrota({ rodarGh: estavel, sha: SHA });
  assertEquals(lista.length, 200);
  // frotasAtivas: a foto (1 página) não fecha 200; cada estado lê as 2 páginas e fecha
  assertEquals(await frotasAtivas({ rodarGh: estavel }), []);
});

// ------------------------------------- total_count que não se lê no meio da leitura

/**
 * Os jeitos de o `total_count` não se ler (o GitHub sempre manda inteiro, mas "o que
 * não se leu nunca vira nenhum ativo"): nulo, ausente, texto, negativo, fracionário.
 * Cada um vira o PEDAÇO do corpo que o dublê mistura na página.
 *
 * ATENÇÃO ao que cada caso exercita (os testes abaixo põem o total ruim na PÁGINA 2,
 * depois de um 500 legível): nulo, ausente, texto e fracionário caem na guarda de "total
 * ilegível depois de legível"; o NEGATIVO é um inteiro seguro, então é lido como número e
 * cai na guarda de "total que encolhe" (-1 < 500), não na do ilegível. Quem exercita a
 * regra "itens a mais que o total" é a PÁGINA 1 cheia com total ruim, mais abaixo.
 */
const TOTAIS_QUE_NAO_SE_LEEM = {
  nulo: { total_count: null },
  ausente: {},
  texto: { total_count: "500" },
  negativo: { total_count: -1 },
  fracionario: { total_count: 3.5 },
};

/**
 * `frotasAtivas`: a foto diz 500 (e traz 100); o estado `queued` traz a página 1 com
 * total 500 e a página 2 CURTA (1 run `queued`) com o `total_count` de `pedaco`.
 */
const ghDeTotalIlegivelNaPagina2 = (pedaco) => async (args) => {
  const url = new URL(`https://x/${args[1]}`);
  const status = url.searchParams.get("status");
  const pagina = Number(url.searchParams.get("page"));
  if (status === null)
    return JSON.stringify({ total_count: 500, workflow_runs: historico(100) });
  if (status === "queued" && pagina === 1)
    return JSON.stringify({
      total_count: 500,
      workflow_runs: Array.from({ length: 100 }, (_, i) =>
        run(50_000 - i, "completed"),
      ),
    });
  if (status === "queued")
    return JSON.stringify({
      ...pedaco,
      workflow_runs: [run(7, "queued")],
    });
  return JSON.stringify({ total_count: 0, workflow_runs: [] });
};

for (const [nome, pedaco] of Object.entries(TOTAIS_QUE_NAO_SE_LEEM)) {
  Deno.test(`frotasAtivas: página 1 com total 500 e página 2 CURTA com total ${nome} = lista incompleta, LANÇA (nunca 'completa')`, async () => {
    await assertRejects(
      () => frotasAtivas({ rodarGh: ghDeTotalIlegivelNaPagina2(pedaco) }),
      Error,
      "não se lê inteira",
    );
  });

  Deno.test(`lerRunsDaFrota: página 1 com total 500 e página 2 CURTA com total ${nome} RECUSA LISTA_INCOMPLETA (nunca 101 itens como lista inteira)`, async () => {
    const rodarGh = async (args) => {
      const pagina = Number(
        new URL(`https://x/${args[1]}`).searchParams.get("page"),
      );
      return JSON.stringify(
        pagina === 1
          ? { total_count: 500, workflow_runs: historico(100) }
          : { ...pedaco, workflow_runs: [run(7, "queued")] },
      );
    };
    const e = await lerRunsDaFrota({ rodarGh, sha: SHA }).then(
      () => null,
      (x) => x,
    );
    assertEquals(e?.motivo, "LISTA_INCOMPLETA");
  });
}

// ------------------------------- página 1 cheia com total MENOR que os itens já lidos

/**
 * A PRIMEIRA página vem cheia (100 itens) e o `total_count` diz menos que isso (-1, 0, 5):
 * itens a mais que o total nunca é resposta válida, então a lista NÃO está completa
 * (antes, `itens.length >= total` fechava a lista na hora e `frotasAtivas` devolvia
 * "nenhum ativo" sem ver o run da fila). Cada total vira o corpo da página.
 */
const TOTAIS_MENORES_QUE_A_PAGINA = { "-1": -1, "0": 0, "5": 5 };

for (const [nome, total] of Object.entries(TOTAIS_MENORES_QUE_A_PAGINA)) {
  Deno.test(`frotasAtivas: página 1 com 100 itens e total ${nome} = lista incompleta, LANÇA (nunca 'nenhum ativo')`, async () => {
    // toda consulta (foto e cada estado) responde igual: nada se lê inteiro
    const rodarGh = async () =>
      JSON.stringify({ total_count: total, workflow_runs: historico(100) });
    await assertRejects(
      () => frotasAtivas({ rodarGh }),
      Error,
      "não se lê inteira",
    );
  });

  Deno.test(`frotasAtivas: foto com 100 itens e total ${nome} NÃO esconde o run da fila (lê por estado e o acha)`, async () => {
    const rodarGh = async (args) => {
      const status = new URL(`https://x/${args[1]}`).searchParams.get("status");
      if (status === null)
        return JSON.stringify({
          total_count: total,
          workflow_runs: historico(100),
        });
      return JSON.stringify(
        status === "queued"
          ? { total_count: 1, workflow_runs: [run(31_337, "queued")] }
          : { total_count: 0, workflow_runs: [] },
      );
    };
    assertEquals(ids(await frotasAtivas({ rodarGh })), [31_337]);
  });

  Deno.test(`lerRunsDaFrota: página 1 com 100 itens e total ${nome} RECUSA LISTA_INCOMPLETA (nunca os 100 mais novos como lista inteira)`, async () => {
    const rodarGh = async () =>
      JSON.stringify({ total_count: total, workflow_runs: historico(100) });
    const e = await lerRunsDaFrota({ rodarGh, sha: SHA }).then(
      () => null,
      (x) => x,
    );
    assertEquals(e?.motivo, "LISTA_INCOMPLETA");
  });
}

Deno.test("frotasAtivas: CONTROLE, 0 itens com total 0 é lista vazia VÁLIDA (uma chamada)", async () => {
  const chamadas = [];
  const rodarGh = async (args) => {
    chamadas.push(args[1]);
    return JSON.stringify({ total_count: 0, workflow_runs: [] });
  };
  assertEquals(await frotasAtivas({ rodarGh }), []);
  assertEquals(chamadas.length, 1);
});

Deno.test("lerRunsDaFrota: CONTROLE, 0 itens com total 0 é lista vazia VÁLIDA", async () => {
  const rodarGh = async () =>
    JSON.stringify({ total_count: 0, workflow_runs: [] });
  assertEquals(await lerRunsDaFrota({ rodarGh, sha: SHA }), []);
});

Deno.test("lerRunsDaFrota: CONTROLE, 100 itens com total 100 fecha a lista (uma chamada, sem filtro)", async () => {
  const chamadas = [];
  const rodarGh = async (args) => {
    chamadas.push(args[1]);
    return JSON.stringify({ total_count: 100, workflow_runs: historico(100) });
  };
  assertEquals((await lerRunsDaFrota({ rodarGh, sha: SHA })).length, 100);
  assertEquals(chamadas.length, 1);
});

Deno.test("frotasAtivas: CONTROLE, sem NENHUM total legível desde a página 1, a leitura segue como hoje (página curta fecha a lista)", async () => {
  const rodarGh = async (args) => {
    const url = new URL(`https://x/${args[1]}`);
    const status = url.searchParams.get("status");
    const pagina = Number(url.searchParams.get("page"));
    if (status === null)
      return JSON.stringify({
        total_count: 500,
        workflow_runs: historico(100),
      });
    if (status === "queued")
      return JSON.stringify({
        workflow_runs:
          pagina === 1
            ? Array.from({ length: 100 }, (_, i) =>
                run(50_000 - i, "completed"),
              )
            : [run(7, "queued")],
      });
    return JSON.stringify({ total_count: 0, workflow_runs: [] });
  };
  assertEquals(ids(await frotasAtivas({ rodarGh })), [7]);
});

Deno.test("lerRunsDaFrota: CONTROLE, sem NENHUM total legível desde a página 1, a leitura segue como hoje (página curta fecha a lista)", async () => {
  const rodarGh = async (args) => {
    const pagina = Number(
      new URL(`https://x/${args[1]}`).searchParams.get("page"),
    );
    return JSON.stringify({
      workflow_runs: pagina === 1 ? historico(100) : [run(7, "queued")],
    });
  };
  const r = await lerRunsDaFrota({ rodarGh, sha: SHA });
  assertEquals(r.length, 101);
});
