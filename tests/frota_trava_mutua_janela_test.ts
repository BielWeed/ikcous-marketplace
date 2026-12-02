// @ts-nocheck
/**
 * A TRAVA MÚTUA NÃO TEM JANELA DE DATA (T12-6, 02/12/2026):
 * `scripts/frota/orquestrador/trava-mutua.mjs`.
 *
 * O commit 441934f92 pôs na lista do `frota.yml` um filtro `created=>=<agora - 6 h>`
 * com o argumento de que o job tem teto de 315 min. Estava errado de duas formas: o
 * `timeout-minutes` real do `frota.yml` é 330, e, pior, o run que ESPERA NA FILA
 * (`concurrency: frota-das-lojas`, `cancel-in-progress: false`) tem `created_at` antigo
 * e roda DEPOIS. A (00:00) roda até ~05:30; B (disparada 00:30) fica `pending`, abre
 * às 05:30 e roda até ~11:00: das 06:30 em diante o filtro não via a B em
 * `in_progress` e o apply/deploy à mão passava com a frota rodando. O mesmo valia para
 * um run esperando aprovação no environment `cofre-das-lojas`.
 *
 * Por isso a janela saiu das leituras POR ESTADO (requested, pending, waiting, queued,
 * in_progress): a lista de run que não terminou não cresce com o histórico, então
 * nada ali precisa de corte por data.
 *
 * O QUE ESTE TESTE AFIRMA (a borda, não só o caminho feliz):
 *  - [SEM_JANELA] nenhuma leitura (a foto, os cinco estados, os workflows que gravam na
 *    loja, a leitura com `desde`) leva `created=`; todas levam `per_page=100`;
 *  - [VELHO] o run que não terminou NUNCA é escondido pela idade: `in_progress` criado
 *    há 7 h e até há 40 h trava; `pending`/`waiting`/`queued`/`requested` criados há
 *    13 h travam; o cenário A/B da fila trava às 06:30, às 10:59 e a trava só solta
 *    com a B terminada;
 *  - [PAGINAR] lista com 2 páginas é lida até esgotar (o total decide);
 *  - [CORTADA] FALHA FECHADA: página curta com `total_count` maior e a seguinte vazia,
 *    total que ENCOLHE no meio (o corte de 1.000 do GitHub) e itens a MAIS que o total
 *    LANÇAM TRAVA_INDETERMINADA; nunca "livre" nem "lista completa".
 *
 * MUTANTES: cada defeito plantado de volta no TEXTO do módulo (copiado para uma
 * pasta temporária) tem de derrubar a chave certa de `verificarModulo`.
 */
import { pathToFileURL } from "node:url";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const CAMINHO_MODULO = join(RAIZ, "scripts/frota/orquestrador/trava-mutua.mjs");
const REPO = "BielWeed/ikcous-marketplace";
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const HORA = 3_600_000;
const AGORA_MS = Date.parse("2026-12-02T12:00:30.500Z");
const iso = (ms) => new Date(ms).toISOString();

const run = (o = {}) => ({
  id: 1001,
  status: "in_progress",
  conclusion: null,
  created_at: iso(AGORA_MS - HORA),
  updated_at: iso(AGORA_MS - HORA),
  ...o,
});

/**
 * Um "GitHub" de mentira que HONRA `created=>=` (como a API): filtra por `status`,
 * por `created` e fatia por `per_page`/`page`. `chamadas` guarda cada caminho.
 */
function servidor(porWorkflow, { total } = {}) {
  const chamadas = [];
  const ler = async (caminho) => {
    chamadas.push(caminho);
    const m =
      /^repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/?]+)\/runs\?(.*)$/.exec(
        caminho,
      );
    if (!m) throw new Error(`caminho inesperado: ${caminho}`);
    assertEquals(m[1], REPO);
    const q = new URLSearchParams(m[3]);
    const status = q.get("status");
    const criado = q.get("created");
    const porPagina = Number(q.get("per_page"));
    const pagina = Number(q.get("page"));
    assert(porPagina > 0 && pagina > 0, `per_page/page ilegíveis: ${caminho}`);
    const lista = porWorkflow[m[2]];
    if (lista === undefined) {
      const e = new Error("gh: Not Found (HTTP 404)");
      e.status = 404;
      throw e;
    }
    const corte = criado?.startsWith(">=") ? Date.parse(criado.slice(2)) : null;
    const todos = lista
      .filter((r) => !status || r.status === status)
      .filter((r) => corte === null || Date.parse(r.created_at) >= corte);
    return {
      total_count: total?.(status, todos, pagina) ?? todos.length,
      workflow_runs: todos.slice((pagina - 1) * porPagina, pagina * porPagina),
    };
  };
  return { ler, chamadas };
}

/**
 * O histórico do `frota.yml`: 100 runs TERMINADOS mais novos que qualquer run velho. A
 * "foto" (a lista sem filtro, só os 100 mais novos) fica inteira dentro dele, e o run
 * que ainda não terminou só aparece nas leituras POR ESTADO: é o que isola o defeito.
 */
const historico = () =>
  Array.from({ length: 100 }, (_, i) =>
    run({
      id: 5000 + i,
      status: "completed",
      conclusion: "success",
      created_at: iso(AGORA_MS - (i + 1) * 60_000),
      updated_at: iso(AGORA_MS - (i + 1) * 60_000),
    }),
  );

const exigir = (condicao, mensagem) => {
  if (!condicao) throw new Error(mensagem);
};

/** Cada afirmação roda isolada: devolve as CHAVES das que falharam. */
async function verificarModulo(m) {
  const falhas = [];
  const afirmar = async (chave, corpo) => {
    try {
      await corpo();
    } catch (e) {
      falhas.push({ chave, mensagem: String(e?.message ?? e) });
    }
  };
  const lanca = async (corpo, quem) => {
    try {
      await corpo();
    } catch (e) {
      exigir(
        e?.code === "TRAVA_INDETERMINADA",
        `${quem}: lançou ${e?.code}/${e?.message}, esperava TRAVA_INDETERMINADA`,
      );
      return;
    }
    throw new Error(`${quem}: deveria lançar TRAVA_INDETERMINADA e seguiu`);
  };
  const consultar = (srv, extra = {}) =>
    m.consultarTrava({
      ler: srv.ler,
      workflows: ["frota.yml"],
      // o relógio fixo no "agora" do teste: o módulo sem janela o ignora; o antigo (com a janela de 6 h)
      // o usaria, e é assim que este teste falha contra ele
      agora: () => AGORA_MS,
      ...extra,
    });

  await afirmar("SEM_JANELA", async () => {
    const srv = servidor({ "frota.yml": [] });
    exigir((await consultar(srv)).livre === true, "lista vazia deve ser livre");
    // a foto e os cinco estados: seis leituras, NENHUMA com filtro de data, todas com per_page=100
    exigir(srv.chamadas.length === 6, `leituras: ${srv.chamadas.length}`);
    for (const c of srv.chamadas) {
      exigir(!c.includes("created"), `leitura com filtro de data: ${c}`);
      exigir(c.includes("per_page=100"), `leitura sem per_page=100: ${c}`);
    }
    // os workflows que gravam na loja, também sem filtro de data
    const gravam = servidor({
      "aplicar-migrations.yml": [],
      "publicar-functions.yml": [],
    });
    await m.consultarTrava({
      ler: gravam.ler,
      workflows: ["aplicar-migrations.yml", "publicar-functions.yml"],
    });
    exigir(
      gravam.chamadas.length > 0 &&
        gravam.chamadas.every((c) => !c.includes("created")),
      `workflow que grava recebeu filtro de data: ${gravam.chamadas[0]}`,
    );
    // com `desde` (a prova): o terminado depois dela conta, e um filtro de criação o esconderia
    const comDesde = servidor({ "frota.yml": [] });
    await consultar(comDesde, { desde: iso(AGORA_MS - HORA) });
    exigir(
      comDesde.chamadas.length > 0 &&
        comDesde.chamadas.every((c) => !c.includes("created")),
      `a leitura com desde recebeu filtro de data: ${comDesde.chamadas[0]}`,
    );
  });

  await afirmar("VELHO", async () => {
    // criado há 7 h e ainda in_progress: TRAVA (era o defeito: a B da fila começa horas depois de criada)
    for (const horas of [7, 12, 40]) {
      const velho = servidor({
        "frota.yml": [
          ...historico(),
          run({ id: 1, created_at: iso(AGORA_MS - horas * HORA) }),
        ],
      });
      const t = await consultar(velho);
      exigir(
        t.livre === false && t.runs[0].id === 1,
        `run in_progress criado há ${horas} h não travou: o filtro de data voltou`,
      );
    }
    // run que não terminou, criado há 13 h, em QUALQUER estado de espera: trava
    for (const status of ["pending", "waiting", "queued", "requested"]) {
      const espera = servidor({
        "frota.yml": [
          ...historico(),
          run({ id: 2, status, created_at: iso(AGORA_MS - 13 * HORA) }),
        ],
      });
      const t = await consultar(espera);
      exigir(
        t.livre === false && t.runs[0].id === 2 && t.runs[0].status === status,
        `run ${status} criado há 13 h não travou`,
      );
    }
    // o cenário da fila (A 00:00-05:30, B criada 00:30 e rodando 05:30-11:00): a trava vê a B; terminada a B, solta
    const criadaB = Date.parse("2026-12-02T00:30:00Z");
    const B = (extra) => run({ id: 77, created_at: iso(criadaB), ...extra });
    const srvB = servidor({ "frota.yml": [...historico(), B()] });
    const tB = await consultar(srvB);
    exigir(
      tB.livre === false && tB.runs[0].id === 77,
      "a B em in_progress (criada às 00:30, rodando às 06:30 ou 10:59) não foi vista",
    );
    const terminada = servidor({
      "frota.yml": [
        ...historico(),
        B({
          status: "completed",
          conclusion: "success",
          updated_at: "2026-12-02T11:00:00Z",
        }),
      ],
    });
    exigir(
      (await consultar(terminada)).livre === true,
      "a B terminada não deveria travar sem `desde`",
    );
    // a fila recém-criada também trava
    const fila = servidor({
      "frota.yml": [
        run({ id: 5, status: "queued", created_at: iso(AGORA_MS - 1000) }),
      ],
    });
    exigir(
      (await consultar(fila)).livre === false,
      "queued recente deveria travar",
    );
  });

  await afirmar("PAGINAR", async () => {
    // 130 na fila: duas páginas (100 + 30), lidas até esgotar
    const muitos = Array.from({ length: 130 }, (_, i) =>
      run({ id: 7000 + i, status: "queued" }),
    );
    const srv = servidor({ "frota.yml": muitos });
    const t = await consultar(srv);
    exigir(t.runs.length === 130, `leu ${t.runs.length} de 130`);
    exigir(
      srv.chamadas.some(
        (c) => /status=queued/.test(c) && /page=2(&|$)/.test(c),
      ),
      "nunca pediu a página 2",
    );
  });

  await afirmar("CORTADA", async () => {
    const fila = (n) =>
      Array.from({ length: n }, (_, i) =>
        run({ id: 9000 + i, status: "queued" }),
      );
    // página curta (60) com total 100: a 2ª página vem vazia = lista cortada
    const curta = servidor(
      { "frota.yml": fila(60) },
      { total: (status, todos) => (status === "queued" ? 100 : todos.length) },
    );
    await lanca(() => consultar(curta), "página curta com total maior");
    // e para na 2ª página vazia: não segue até o teto de páginas só para desistir lá
    exigir(
      curta.chamadas.filter((c) => /status=queued/.test(c)).length === 2,
      `página vazia com total maior: leu ${curta.chamadas.filter((c) => /status=queued/.test(c)).length} páginas, devia parar na 2ª`,
    );
    // total que ENCOLHE no meio, para um número que o já lido alcança (120 itens, total 150 e depois
    // 120): sem a guarda da queda a lista fecharia "completa" com 120 de 150
    const encolhe = servidor(
      { "frota.yml": fila(120) },
      {
        total: (status, todos, pagina) =>
          status === "queued" ? (pagina === 1 ? 150 : 120) : todos.length,
      },
    );
    await lanca(() => consultar(encolhe), "total que encolhe para o lido");
    // o corte de 1.000 do GitHub: a página seguinte vem com total 0 e nenhum item
    const corte1000 = servidor(
      { "frota.yml": fila(100) },
      {
        total: (status, todos, pagina) =>
          status === "queued" ? (pagina === 1 ? 150 : 0) : todos.length,
      },
    );
    await lanca(() => consultar(corte1000), "total 0 depois da página 1");
    // itens a MAIS que o total (5 itens, total 3): resposta que não é válida
    const mais = servidor(
      { "frota.yml": fila(5) },
      { total: (status, todos) => (status === "queued" ? 3 : todos.length) },
    );
    await lanca(() => consultar(mais), "itens a mais que o total");
    // a página 2 com total ilegível
    const torta = {
      ler: async (c) => {
        if (/status=queued/.test(c) && /page=2/.test(c))
          return { total_count: "x", workflow_runs: [] };
        const lista = /status=queued/.test(c) ? fila(100) : [];
        return {
          total_count: /status=queued/.test(c) ? 130 : 0,
          workflow_runs: lista,
        };
      },
    };
    await lanca(() => consultar(torta), "total ilegível na 2ª página");
    // e a leitura que falha continua sendo erro
    await lanca(
      () =>
        consultar({
          ler: async () => {
            throw new Error("gh: boom (HTTP 502)");
          },
        }),
      "leitura que falha",
    );
  });

  return falhas;
}

// ------------------------------------------------------------ o módulo real

const real = await import(pathToFileURL(CAMINHO_MODULO).href);

Deno.test({
  name: "janela da trava mútua: o módulo real passa em todas as afirmações",
  ...SEM_SANITIZAR,
}, async () => {
  const falhas = await verificarModulo(real);
  assertEquals(falhas, [], `falharam: ${JSON.stringify(falhas, null, 2)}`);
});

// ------------------------------------------------------------------ mutantes

const FONTE = Deno.readTextFileSync(CAMINHO_MODULO).replace(/\r\n/g, "\n");
const URL_REAL = pathToFileURL(CAMINHO_MODULO).href;
let contador = 0;

async function carregarMutante(fonte) {
  const pasta = await Deno.makeTempDir({ prefix: "trava-janela-mutante-" });
  const arquivo = join(pasta, `m${++contador}.mjs`);
  const reescrito = fonte
    .replaceAll("import.meta.url", JSON.stringify(URL_REAL))
    .replace(
      /from "\.\/([^"]+)"/g,
      (_, nome) =>
        `from ${JSON.stringify(new URL(`./${nome}`, URL_REAL).href)}`,
    );
  Deno.writeTextFileSync(arquivo, reescrito);
  try {
    return await import(`${pathToFileURL(arquivo).href}?m=${contador}`);
  } finally {
    try {
      Deno.removeSync(pasta, { recursive: true });
    } catch {
      /* limpeza de melhor esforço */
    }
  }
}

/** [descrição, trecho do módulo, trecho que o substitui, chave que tem de falhar]. */
const MUTANTES = [
  [
    "o filtro de data volta nas leituras por estado (esconde o run velho da fila)",
    "`status=${status}&`",
    "`status=${status}&created=>=2026-12-02T06:00:30Z&`",
    "VELHO",
  ],
  [
    "o filtro de data volta na leitura sem estado (a foto)",
    'const filtro = status === FOTO ? "" :',
    'const filtro = status === FOTO ? "created=>=2026-12-02T06:00:30Z&" :',
    "SEM_JANELA",
  ],
  [
    "o run `in_progress` deixa de travar (só o terminado importa)",
    'if (r.status !== "completed") return true;',
    'if (r.status !== "completed") return r.status !== "in_progress";',
    "VELHO",
  ],
  [
    "página curta com total maior é aceita como completa (a página vazia não lança)",
    "if (runs.length === 0 && lidos.length < total)",
    "if (false)",
    "CORTADA",
  ],
  [
    "total que encolhe no meio da leitura é aceito",
    "if (maiorTotal !== null && total < maiorTotal)",
    "if (false)",
    "CORTADA",
  ],
  [
    "itens a mais que o total são aceitos",
    "if (lidos.length > total)",
    "if (false)",
    "CORTADA",
  ],
  [
    "só a 1ª página é lida (a paginação até esgotar some)",
    "if (lidos.length >= total || status === FOTO) return lidos;",
    "return lidos;",
    "PAGINAR",
  ],
];

Deno.test({
  name: "janela da trava mútua: cada defeito plantado derruba a afirmação certa",
  ...SEM_SANITIZAR,
}, async () => {
  for (const [descricao, de, para, chave] of MUTANTES) {
    assert(FONTE.includes(de), `o trecho do mutante não existe mais: ${de}`);
    const m = await carregarMutante(FONTE.replace(de, para));
    const falhas = (await verificarModulo(m)).map((f) => f.chave);
    assert(
      falhas.includes(chave),
      `mutante "${descricao}" não derrubou ${chave} (derrubou: ${JSON.stringify(falhas)})`,
    );
  }
});
