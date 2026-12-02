// @ts-nocheck
/**
 * A JANELA DE 6 HORAS DA TRAVA MÚTUA (T12, 02/12/2026):
 * `scripts/frota/orquestrador/trava-mutua.mjs`.
 *
 * O `frota.yml` do GitHub só cresce (um run por disparo, retenção de meses). A
 * trava lia a lista do workflow inteira; agora, para o `frota.yml`, ela pede só os
 * runs CRIADOS nas últimas 6 horas (`created=>=<ISO>`): o job da frota tem teto de
 * 315 min (5 h 15), então um run vivo sempre é mais novo que a janela. Um run mais
 * velho que a janela e ainda `in_progress` NÃO trava (o teto de 315 min o encerra).
 *
 * O QUE ESTE TESTE AFIRMA (a borda, não só o caminho feliz):
 *  - [JANELA] toda leitura do `frota.yml` (a foto e os cinco estados) leva
 *    `created=>=` com o instante de agora menos 6 h, cortado ao segundo para BAIXO
 *    (janela maior, nunca menor); `per_page=100`; a constante é de 6 h e cobre o
 *    teto do job;
 *  - [SO_O_FROTA] os outros workflows (os que gravam na loja) e a leitura com
 *    `desde` (a prova) NÃO levam o filtro: a janela é só da lista da frota;
 *  - [VELHO] run `in_progress` criado há 7 h não trava; criado há 5 h 15 trava; criado
 *    no instante exato do corte trava (o filtro é inclusivo);
 *  - [PAGINAR] lista com 2 páginas é lida até esgotar (o total decide);
 *  - [CORTADA] FALHA FECHADA: página curta com `total_count` maior e a seguinte vazia,
 *    total que ENCOLHE no meio (o corte de 1.000 do GitHub), itens a MAIS que o total
 *    e relógio ilegível LANÇAM TRAVA_INDETERMINADA; nunca "livre" nem "lista completa".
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
/** O corte esperado: agora - 6 h, ao segundo para baixo. */
const CORTE = "2026-12-02T06:00:30Z";
const agoraFixo = () => AGORA_MS;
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
      agora: agoraFixo,
      ...extra,
    });

  await afirmar("JANELA", async () => {
    exigir(
      m.JANELA_DA_TRAVA_MS === 6 * HORA,
      `a janela é ${m.JANELA_DA_TRAVA_MS}, devia ser 6 h`,
    );
    exigir(
      m.JANELA_DA_TRAVA_MS > 315 * 60_000,
      "a janela não cobre o teto de 315 min do job",
    );
    const srv = servidor({ "frota.yml": [] });
    exigir((await consultar(srv)).livre === true, "lista vazia deve ser livre");
    // a foto e os cinco estados: seis leituras, TODAS com o corte e per_page=100
    exigir(srv.chamadas.length === 6, `leituras: ${srv.chamadas.length}`);
    for (const c of srv.chamadas) {
      exigir(
        c.includes(`created=>=${CORTE}`),
        `leitura sem o corte de 6 h (${CORTE}): ${c}`,
      );
      exigir(c.includes("per_page=100"), `leitura sem per_page=100: ${c}`);
    }
    // o corte é ao segundo para BAIXO: 12:00:30.999 -> 06:00:30 (nunca 06:00:31)
    const srv2 = servidor({ "frota.yml": [] });
    await consultar(srv2, {
      agora: () => Date.parse("2026-12-02T12:00:30.999Z"),
    });
    exigir(
      srv2.chamadas.every((c) => c.includes(`created=>=${CORTE}&`)),
      `o corte não foi cortado para baixo: ${srv2.chamadas[0]}`,
    );
  });

  await afirmar("SO_O_FROTA", async () => {
    // os workflows que gravam na loja: sem filtro de data (o apply pode ser longo)
    const gravam = servidor({
      "aplicar-migrations.yml": [],
      "publicar-functions.yml": [],
    });
    await m.consultarTrava({
      ler: gravam.ler,
      workflows: ["aplicar-migrations.yml", "publicar-functions.yml"],
      agora: agoraFixo,
    });
    exigir(
      gravam.chamadas.length > 0 &&
        gravam.chamadas.every((c) => !c.includes("created=")),
      `workflow que grava recebeu filtro de data: ${gravam.chamadas[0]}`,
    );
    // misturados: só o frota.yml leva o corte
    const mistos = servidor({ "frota.yml": [], "aplicar-migrations.yml": [] });
    await m.consultarTrava({
      ler: mistos.ler,
      workflows: ["frota.yml", "aplicar-migrations.yml"],
      agora: agoraFixo,
    });
    for (const c of mistos.chamadas)
      exigir(
        c.includes("/frota.yml/") === c.includes("created=>="),
        `filtro no workflow errado: ${c}`,
      );
    // com `desde` (a prova): o terminado depois dela conta, e o filtro de criação o esconderia
    const comDesde = servidor({ "frota.yml": [] });
    await consultar(comDesde, { desde: iso(AGORA_MS - HORA) });
    exigir(
      comDesde.chamadas.length > 0 &&
        comDesde.chamadas.every((c) => !c.includes("created=")),
      `a leitura com desde recebeu filtro de data: ${comDesde.chamadas[0]}`,
    );
  });

  await afirmar("VELHO", async () => {
    // criado há 7 h e ainda in_progress: fora da janela, não trava (o teto de 315 min o encerra)
    const velho = servidor({
      "frota.yml": [run({ id: 1, created_at: iso(AGORA_MS - 7 * HORA) })],
    });
    exigir(
      (await consultar(velho)).livre === true,
      "run de 7 h atrás travou: a janela não valeu",
    );
    // criado há 5 h 15 (o teto do job): trava
    const noTeto = servidor({
      "frota.yml": [run({ id: 2, created_at: iso(AGORA_MS - 315 * 60_000) })],
    });
    const t = await consultar(noTeto);
    exigir(
      t.livre === false && t.runs[0].id === 2,
      "run de 5 h 15 atrás deveria travar",
    );
    // criado no instante exato do corte (06:00:30): trava (inclusivo)
    const nobordo = servidor({
      "frota.yml": [run({ id: 3, created_at: "2026-12-02T06:00:30Z" })],
    });
    exigir(
      (await consultar(nobordo)).livre === false,
      "run criado no instante do corte deveria travar (o filtro é >=)",
    );
    // um segundo antes do corte: fora
    const antes = servidor({
      "frota.yml": [run({ id: 4, created_at: "2026-12-02T06:00:29Z" })],
    });
    exigir(
      (await consultar(antes)).livre === true,
      "run criado um segundo antes do corte não devia travar",
    );
    // a fila (queued) recém-criada também trava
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
    exigir(
      srv.chamadas
        .filter((c) => /status=queued/.test(c))
        .every((c) => c.includes("created=>=")),
      "a página 2 saiu sem o filtro de data",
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
    // o relógio não se lê: sem janela não há leitura (nunca "sem filtro" calado)
    for (const ruim of [
      () => Number.NaN,
      () => Number.POSITIVE_INFINITY,
      () => "x",
    ])
      await lanca(
        () => consultar(servidor({ "frota.yml": [] }), { agora: ruim }),
        `relógio ilegível ${String(ruim())}`,
      );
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

Deno.test({
  name: "janela da trava mútua: sem `agora` injetado usa o relógio de verdade (o corte é de ~6 h atrás)",
  ...SEM_SANITIZAR,
}, async () => {
  const srv = servidor({ "frota.yml": [] });
  const antes = Date.now();
  await real.consultarTrava({ ler: srv.ler, workflows: ["frota.yml"] });
  const depois = Date.now();
  const m = /created=>=([0-9TZ:-]+)&/.exec(srv.chamadas[0]);
  assert(m, `sem filtro: ${srv.chamadas[0]}`);
  const corte = Date.parse(m[1]);
  assert(
    corte >= antes - 6 * HORA - 1000 && corte <= depois - 6 * HORA,
    `corte ${m[1]} fora de agora - 6 h`,
  );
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
    "o filtro `created` some (a lista volta a ser a inteira)",
    "created=>=${",
    "creado=>=${",
    "JANELA",
  ],
  [
    "a janela vira 1 h em vez de 6",
    "export const JANELA_DA_TRAVA_MS = 6 * 60 * 60_000;",
    "export const JANELA_DA_TRAVA_MS = 1 * 60 * 60_000;",
    "JANELA",
  ],
  [
    "o corte arredonda para CIMA (janela menor que 6 h)",
    "Math.floor((agoraMs - JANELA_DA_TRAVA_MS) / 1000)",
    "Math.ceil((agoraMs - JANELA_DA_TRAVA_MS) / 1000)",
    "JANELA",
  ],
  [
    "o filtro vale para QUALQUER workflow (também os que gravam na loja)",
    "workflow === WORKFLOW_DA_FROTA && desdeMs === null",
    "desdeMs === null",
    "SO_O_FROTA",
  ],
  [
    "o filtro vale também com `desde` (esconde o terminado depois da prova)",
    "workflow === WORKFLOW_DA_FROTA && desdeMs === null",
    "workflow === WORKFLOW_DA_FROTA",
    "SO_O_FROTA",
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
    "relógio ilegível vira 'sem filtro' calado em vez de recusar",
    "if (!Number.isFinite(agoraMs))",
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
