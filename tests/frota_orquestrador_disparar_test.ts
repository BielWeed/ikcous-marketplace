// @ts-nocheck
/**
 * scripts/frota/orquestrador/disparar.mjs — dispara UM run do GitHub Actions
 * e devolve o id dele, sem nunca disparar duas vezes por engano (29/11/2026,
 * tarefa 6 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o disparo vai à API de dispatch com `return_run_details: true` (o corpo
 *    é { ref, inputs, return_run_details }) e o id do run vem da resposta;
 *    depois o run é LIDO e conferido: workflow, ramo, evento e o commit
 *    (expected_sha) têm de ser os pedidos, senão INCERTO (run alheio / ramo
 *    andou) — nunca DISPARADO;
 *  - apply (e backfill, que grava o ledger) NUNCA repete: resposta perdida,
 *    5xx e até limite do GitHub devolvem e param na primeira tentativa;
 *  - conferir/publicar repetem UMA vez, e só quando a API provou que nada foi
 *    criado (o limite do GitHub recusa antes de processar), depois de esperar
 *    o que ela pediu; 5xx e resposta perdida nunca repetem (não provam nada);
 *  - 403 de limite (x-ratelimit-remaining=0, retry-after, "rate limit" na
 *    mensagem) é diferente de 403 de permissão (RECUSADO, sem repetir);
 *  - ritmo: no máximo 30 disparos por minuto e 400 por hora, inclusive com
 *    várias lojas disparando ao mesmo tempo, e a repetição também conta;
 *  - uso errado (workflow fora da lista, ref ou inputs tortos) recusa ANTES
 *    de qualquer chamada;
 *  - o transporte real só roda `gh api … dispatches` / `gh api … runs/<id>` e
 *    lê o status e os cabeçalhos da saída do `-i`, inclusive no erro.
 *
 * Relógio e API são dublês: nenhuma rede, nenhum disparo, nenhum sleep real.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  DISPAROS_POR_HORA,
  DISPAROS_POR_MINUTO,
  ESPERA_MAXIMA_DO_LIMITE_MS,
  INPUTS_POR_WORKFLOW,
  REPO_DA_FROTA,
  WORKFLOWS_DISPARAVEIS,
  apiPeloGh,
  criarRitmo,
  dispararRun,
  disparoGrava,
  respostaDoGhIncluida,
} from "../scripts/frota/orquestrador/disparar.mjs";

const T0 = Date.parse("2026-11-29T18:00:00Z");
const ID = 46293016478;
const SHA = "a".repeat(40);
const RAMO = "claude/app-major-upgrade-wmc8x2";

function relogioFalso() {
  let t = T0;
  const sonos = [];
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      sonos.push(ms);
      t += ms;
    },
    andar: (ms) => {
      t += ms;
    },
    sonos,
    passou: () => t - T0,
  };
}

const APLICAR = {
  workflow: "aplicar-migrations.yml",
  ref: RAMO,
  inputs: {
    projeto: "savy",
    expected_sha: SHA,
    migracoes: "20261682000000_x.sql,20261683000000_y.sql",
  },
};
const CONFERIR = {
  workflow: "conferir-banco-da-loja.yml",
  ref: RAMO,
  inputs: { consulta: "235a-x", projeto: "savy", expected_sha: SHA },
};
const BACKFILL = {
  workflow: "conferir-banco-da-loja.yml",
  ref: RAMO,
  inputs: {
    consulta: "235a-x",
    projeto: "savy",
    expected_sha: SHA,
    gravar_ledger: "20261682000000-20261682000000",
    confirmar: "GRAVAR",
  },
};
const PUBLICAR = {
  workflow: "publicar-functions.yml",
  ref: RAMO,
  inputs: {
    projeto: "savy",
    functions: "criar-pagamento,send-push",
    expected_sha: SHA,
  },
};

const resp = (status, corpo = null, headers = {}) => ({
  status,
  headers: new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  ),
  corpo,
});
const criado = (id = ID) =>
  resp(200, {
    workflow_run_id: id,
    run_url: `https://api.github.com/repos/o/r/actions/runs/${id}`,
    html_url: `https://github.com/o/r/actions/runs/${id}`,
  });
const runDe = (disparo, extra = {}) =>
  resp(200, {
    id: ID,
    path: `.github/workflows/${disparo.workflow}`,
    head_branch: disparo.ref,
    head_sha: disparo.inputs.expected_sha ?? SHA,
    event: "workflow_dispatch",
    status: "queued",
    ...extra,
  });
const limite = (headers = { "x-ratelimit-remaining": "0" }) =>
  resp(403, { message: "API rate limit exceeded for user ID 1." }, headers);
/** Limite PRIMÁRIO (x-ratelimit-remaining=0) que libera em `segundos`. */
const primario = (segundos) =>
  limite({
    "x-ratelimit-remaining": "0",
    "x-ratelimit-reset": String(Math.floor(T0 / 1000) + segundos),
  });
const quebrou = (msg = "context deadline exceeded") => new Error(msg);

/**
 * API falsa: `postar` = respostas do POST de dispatch, na ordem; `ler` =
 * respostas do GET do run, na ordem (o último se repete). Erro = lança.
 */
function apiFalsa({ postar = [], ler = [] }) {
  const posts = [...postar];
  const leituras = [...ler];
  const chamadas = [];
  const api = async (pedido) => {
    chamadas.push(structuredClone(pedido));
    const fila = pedido.metodo === "POST" ? posts : leituras;
    if (fila.length === 0)
      throw new Error(`chamada sem resposta: ${pedido.caminho}`);
    const item = fila.length > 1 ? fila.shift() : fila[0];
    if (item instanceof Error) throw item;
    return structuredClone(item);
  };
  return {
    api,
    chamadas,
    posts: () => chamadas.filter((c) => c.metodo === "POST"),
  };
}

async function disparar(disparo, respostas, opcoes = {}) {
  const relogio = opcoes.relogio ?? relogioFalso();
  const f = apiFalsa(respostas);
  const r = await dispararRun({
    disparo,
    api: f.api,
    relogio,
    ritmo: opcoes.ritmo ?? criarRitmo({ relogio }),
  });
  return { r, f, relogio };
}

// ------------------------------------------------------------ o caminho

Deno.test("dispararRun: POST na API de dispatch com return_run_details=true; o id vem da resposta e o run é conferido", async () => {
  const { r, f } = await disparar(APLICAR, {
    postar: [criado()],
    ler: [runDe(APLICAR)],
  });
  assertEquals(r.estado, "DISPARADO");
  assertEquals(r.runId, ID);
  assertEquals(r.tentativas, 1);
  assertStringIncludes(r.htmlUrl, String(ID));
  const [post, get] = f.chamadas;
  assertEquals(post.metodo, "POST");
  assertEquals(
    post.caminho,
    `repos/${REPO_DA_FROTA}/actions/workflows/aplicar-migrations.yml/dispatches`,
  );
  assertEquals(post.corpo, {
    ref: RAMO,
    inputs: APLICAR.inputs,
    return_run_details: true,
  });
  assertEquals(get.metodo, "GET");
  assertEquals(get.caminho, `repos/${REPO_DA_FROTA}/actions/runs/${ID}`);
  assertEquals(f.chamadas.length, 2);
});

Deno.test("dispararRun: cada um dos workflows da lista dispara e confere", async () => {
  for (const d of [APLICAR, CONFERIR, BACKFILL, PUBLICAR]) {
    const { r } = await disparar(d, { postar: [criado()], ler: [runDe(d)] });
    assertEquals(r.estado, "DISPARADO", d.workflow);
  }
  assert(WORKFLOWS_DISPARAVEIS.includes("aplicar-migrations.yml"));
  assert(!WORKFLOWS_DISPARAVEIS.some((w) => /promo|deploy|release/.test(w)));
});

// ----------------------------------------- apply ambíguo NUNCA repete

Deno.test("apply ambíguo: resposta perdida (rede/timeout) = INCERTO/RESPOSTA_PERDIDA, um POST só", async () => {
  for (const d of [APLICAR, BACKFILL]) {
    const { r, f } = await disparar(d, { postar: [quebrou(), criado()] });
    assertEquals(r.estado, "INCERTO", d.inputs.consulta ?? d.workflow);
    assertEquals(r.motivo, "RESPOSTA_PERDIDA");
    assertEquals(r.runId, null);
    assertEquals(f.posts().length, 1, "nunca repete sozinho");
    assertStringIncludes(r.detalhe, "deadline");
  }
});

Deno.test("apply ambíguo: 5xx no dispatch = INCERTO/ERRO_DO_SERVIDOR, um POST só", async () => {
  for (const s of [500, 502, 503, 504]) {
    const { r, f } = await disparar(APLICAR, {
      postar: [resp(s, { message: "Server Error" }), criado()],
    });
    assertEquals(r.estado, "INCERTO", String(s));
    assertEquals(r.motivo, "ERRO_DO_SERVIDOR");
    assertEquals(r.http, s);
    assertEquals(f.posts().length, 1);
  }
});

Deno.test("apply: nem o limite do GitHub repete (LIMITE, um POST só, com quando dá para tentar)", async () => {
  for (const d of [APLICAR, BACKFILL]) {
    const { r, f, relogio } = await disparar(d, {
      postar: [limite({ "retry-after": "30" }), criado()],
    });
    assertEquals(r.estado, "LIMITE", d.workflow);
    assertEquals(r.http, 403);
    assertEquals(r.esperarMs, 30_000);
    assertEquals(f.posts().length, 1);
    assertEquals(relogio.sonos, [], "nem espera: devolve na hora");
  }
});

// --------------------------- conferir/publicar: repete 1 vez, só com prova

Deno.test("conferir/publicar: 5xx e resposta perdida também NÃO repetem (não provam que nada foi criado)", async () => {
  for (const d of [CONFERIR, PUBLICAR]) {
    for (const item of [resp(502), quebrou()]) {
      const { r, f } = await disparar(d, { postar: [item, criado()] });
      assertEquals(r.estado, "INCERTO", d.workflow);
      assertEquals(f.posts().length, 1);
    }
  }
});

Deno.test("conferir/publicar: limite PRIMÁRIO do GitHub (nada criado) espera o x-ratelimit-reset e repete UMA vez", async () => {
  for (const d of [CONFERIR, PUBLICAR]) {
    const { r, f, relogio } = await disparar(d, {
      postar: [primario(45), criado()],
      ler: [runDe(d)],
    });
    assertEquals(r.estado, "DISPARADO", d.workflow);
    assertEquals(r.tentativas, 2);
    assertEquals(f.posts().length, 2);
    assertEquals(relogio.sonos, [45_000]);
  }
});

Deno.test("conferir: limite primário espera até o x-ratelimit-reset; dois limites seguidos = LIMITE (2 POSTs, nunca 3)", async () => {
  const reset = String(Math.floor(T0 / 1000) + 90);
  const { r, f, relogio } = await disparar(CONFERIR, {
    postar: [
      limite({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }),
      limite({ "retry-after": "10" }),
      criado(),
    ],
  });
  assertEquals(relogio.sonos, [90_000]);
  assertEquals(r.estado, "LIMITE");
  assertEquals(r.tentativas, 2);
  assertEquals(f.posts().length, 2);
});

Deno.test("conferir: limite primário com espera maior que o teto NÃO repete (LIMITE na hora)", async () => {
  const { r, f, relogio } = await disparar(CONFERIR, {
    postar: [primario(ESPERA_MAXIMA_DO_LIMITE_MS / 1000 + 1), criado()],
  });
  assertEquals(r.estado, "LIMITE");
  assertEquals(f.posts().length, 1);
  assertEquals(relogio.sonos, []);
});

Deno.test("limite SECUNDÁRIO (retry-after, só a mensagem, 429 sem cabeçalho, remaining=0 com a mensagem de secundário) NÃO repete: LIMITE na hora", async () => {
  for (const d of [CONFERIR, PUBLICAR]) {
    for (const item of [
      limite({ "retry-after": "45" }),
      resp(403, {
        message: "You have exceeded a secondary rate limit. Please wait.",
      }),
      resp(429, {}),
      resp(
        403,
        { message: "You have exceeded a secondary rate limit." },
        { "x-ratelimit-remaining": "0", "retry-after": "30" },
      ),
    ]) {
      const { r, f, relogio } = await disparar(d, {
        postar: [item, criado()],
        ler: [runDe(d)],
      });
      const onde = `${d.workflow} ${JSON.stringify(item.corpo)}`;
      assertEquals(r.estado, "LIMITE", onde);
      assertEquals(f.posts().length, 1, onde);
      assertEquals(relogio.sonos, [], onde);
      assert(r.esperarMs > 0, onde);
    }
  }
});

Deno.test("429 é limite (mesmo sem cabeçalho)", async () => {
  const { r } = await disparar(APLICAR, { postar: [resp(429, {})] });
  assertEquals(r.estado, "LIMITE");
  assertEquals(r.http, 429);
});

// ---------------------------------------------- 403 de permissão e 4xx

Deno.test("403 de PERMISSÃO (sem limite) = RECUSADO, nunca repete, nem no conferir", async () => {
  for (const d of [APLICAR, CONFERIR]) {
    const { r, f } = await disparar(d, {
      postar: [
        resp(
          403,
          { message: "Resource not accessible by integration" },
          { "x-ratelimit-remaining": "4000" },
        ),
        criado(),
      ],
    });
    assertEquals(r.estado, "RECUSADO", d.workflow);
    assertEquals(r.http, 403);
    assertStringIncludes(r.detalhe, "not accessible");
    assertEquals(f.posts().length, 1);
  }
});

Deno.test("4xx (401, 404, 422) = RECUSADO com a mensagem, sem repetir", async () => {
  for (const s of [401, 404, 422]) {
    const { r, f } = await disparar(CONFERIR, {
      postar: [resp(s, { message: `erro ${s}` }), criado()],
    });
    assertEquals(r.estado, "RECUSADO", String(s));
    assertEquals(r.http, s);
    assertEquals(f.posts().length, 1);
  }
});

// ------------------------------------------- o id e o run alheio

Deno.test("2xx sem id de run (204, corpo sem workflow_run_id, id torto) = INCERTO/SEM_ID: um run pode existir", async () => {
  for (const item of [
    resp(204, null),
    resp(200, {}),
    resp(200, { workflow_run_id: "46293016478" }),
    resp(200, { workflow_run_id: -1 }),
  ]) {
    const { r, f } = await disparar(APLICAR, { postar: [item, criado()] });
    assertEquals(r.estado, "INCERTO");
    assertEquals(r.motivo, "SEM_ID");
    assertEquals(f.posts().length, 1);
  }
});

Deno.test("run alheio: workflow, ramo ou evento diferentes do pedido = INCERTO/RUN_ALHEIO com o id", async () => {
  for (const extra of [
    { path: ".github/workflows/publicar-functions.yml" },
    { head_branch: "main" },
    { event: "push" },
    { id: ID + 1 },
  ]) {
    const { r } = await disparar(APLICAR, {
      postar: [criado()],
      ler: [runDe(APLICAR, extra)],
    });
    assertEquals(r.estado, "INCERTO", JSON.stringify(extra));
    assertEquals(r.motivo, "RUN_ALHEIO");
    assertEquals(r.runId, ID);
  }
});

Deno.test("o run nasceu noutro commit que o expected_sha = INCERTO/RAMO_ANDOU", async () => {
  const { r } = await disparar(APLICAR, {
    postar: [criado()],
    ler: [runDe(APLICAR, { head_sha: "b".repeat(40) })],
  });
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "RAMO_ANDOU");
  assertEquals(r.runId, ID);
});

Deno.test("a leitura do run (só leitura) tenta de novo no passageiro; 3 falhas = INCERTO/RUN_NAO_CONFERIDO com o id", async () => {
  const bom = await disparar(CONFERIR, {
    postar: [criado()],
    ler: [resp(502), quebrou(), runDe(CONFERIR)],
  });
  assertEquals(bom.r.estado, "DISPARADO");
  assertEquals(
    bom.f.posts().length,
    1,
    "repetir a LEITURA nunca repete o POST",
  );

  const ruim = await disparar(CONFERIR, {
    postar: [criado()],
    ler: [resp(502), quebrou(), resp(503), runDe(CONFERIR)],
  });
  assertEquals(ruim.r.estado, "INCERTO");
  assertEquals(ruim.r.motivo, "RUN_NAO_CONFERIDO");
  assertEquals(ruim.r.runId, ID);
  assertEquals(ruim.f.posts().length, 1);

  const recusou = await disparar(CONFERIR, {
    postar: [criado()],
    ler: [resp(404, { message: "Not Found" }), runDe(CONFERIR)],
  });
  assertEquals(recusou.r.motivo, "RUN_NAO_CONFERIDO");
  assertEquals(recusou.f.chamadas.length, 2, "4xx na leitura não insiste");
});

Deno.test("a leitura do run no LIMITE dorme o que o GitHub pede (não 5 s); pedido maior que o teto não lê antes da hora", async () => {
  const bom = await disparar(CONFERIR, {
    postar: [criado()],
    ler: [limite({ "retry-after": "120" }), runDe(CONFERIR)],
  });
  assertEquals(bom.r.estado, "DISPARADO");
  assertEquals(bom.relogio.sonos, [120_000]);
  assertEquals(bom.f.posts().length, 1);

  const reset = await disparar(APLICAR, {
    postar: [criado()],
    ler: [primario(200), runDe(APLICAR)],
  });
  assertEquals(reset.r.estado, "DISPARADO");
  assertEquals(reset.relogio.sonos, [200_000]);

  const longo = await disparar(CONFERIR, {
    postar: [criado()],
    ler: [primario(ESPERA_MAXIMA_DO_LIMITE_MS / 1000 + 1), runDe(CONFERIR)],
  });
  assertEquals(longo.r.estado, "INCERTO");
  assertEquals(longo.r.motivo, "RUN_NAO_CONFERIDO");
  assertEquals(longo.r.runId, ID);
  assertEquals(longo.relogio.sonos, [], "não dorme nem lê antes do reset");
  assertEquals(longo.f.chamadas.length, 2, "um POST e uma leitura");
});

Deno.test("owner/repo FIXOS: o caminho nunca leva {owner}/{repo} (o gh resolveria pelo diretório); `repo` explícito do chamador vale e é validado", async () => {
  assertEquals(REPO_DA_FROTA, "BielWeed/ikcous-marketplace");
  const { f } = await disparar(CONFERIR, {
    postar: [criado()],
    ler: [runDe(CONFERIR)],
  });
  for (const c of f.chamadas) {
    assert(!c.caminho.includes("{"), c.caminho);
    assert(c.caminho.startsWith(`repos/${REPO_DA_FROTA}/`), c.caminho);
  }
  const relogio = relogioFalso();
  const outro = apiFalsa({ postar: [criado()], ler: [runDe(CONFERIR)] });
  const r = await dispararRun({
    disparo: CONFERIR,
    api: outro.api,
    relogio,
    ritmo: criarRitmo({ relogio }),
    repo: "dono-x/repo.y",
  });
  assertEquals(r.estado, "DISPARADO");
  assert(
    outro.chamadas.every((c) => c.caminho.startsWith("repos/dono-x/repo.y/")),
  );
  for (const repo of [
    "{owner}/{repo}",
    "so-dono",
    "a/b/c",
    "",
    "a/..",
    "../b",
    null,
  ]) {
    const g = apiFalsa({ postar: [criado()], ler: [runDe(CONFERIR)] });
    await assertRejects(
      () =>
        dispararRun({
          disparo: CONFERIR,
          api: g.api,
          relogio,
          ritmo: criarRitmo({ relogio }),
          repo,
        }),
      Error,
      "repo",
    );
    assertEquals(g.chamadas.length, 0, String(repo));
  }
  // o transporte também recusa o caminho com marcador, antes de rodar o gh
  let rodou = 0;
  const api = apiPeloGh(async () => {
    rodou++;
    return { stdout: "HTTP/2.0 200 OK\r\n\r\n{}", stderr: "", codigo: 0 };
  });
  await assertRejects(
    () =>
      api({ metodo: "GET", caminho: "repos/{owner}/{repo}/actions/runs/1" }),
    Error,
    "{owner}",
  );
  assertEquals(rodou, 0);
});

Deno.test("inputs: só os listados por workflow; permitir_reaplicar e qualquer outro recusam ANTES de qualquer chamada", async () => {
  assertEquals(
    Object.keys(INPUTS_POR_WORKFLOW).sort(),
    [...WORKFLOWS_DISPARAVEIS].sort(),
  );
  assert(
    !Object.values(INPUTS_POR_WORKFLOW).some((l) =>
      l.includes("permitir_reaplicar"),
    ),
  );
  const tortos = [
    { ...APLICAR, inputs: { ...APLICAR.inputs, permitir_reaplicar: "true" } },
    { ...APLICAR, inputs: { ...APLICAR.inputs, permitir_reaplicar: "false" } },
    { ...CONFERIR, inputs: { ...CONFERIR.inputs, ikcous_publicado: "true" } },
    { ...CONFERIR, inputs: { ...CONFERIR.inputs, migracoes: "x.sql" } },
    { ...PUBLICAR, inputs: { ...PUBLICAR.inputs, consulta: "235a-x" } },
    {
      workflow: "rodar-na-nuvem.yml",
      ref: RAMO,
      inputs: { suite: "unit", projeto: "savy" },
    },
  ];
  for (const d of tortos) {
    const f = apiFalsa({ postar: [criado()], ler: [runDe(d)] });
    const relogio = relogioFalso();
    await assertRejects(
      () =>
        dispararRun({
          disparo: d,
          api: f.api,
          relogio,
          ritmo: criarRitmo({ relogio }),
        }),
      Error,
      "input",
      JSON.stringify(d.inputs),
    );
    assertEquals(f.chamadas.length, 0, JSON.stringify(d.inputs));
  }
  // os listados passam (inclusive os do backfill e da suíte na nuvem)
  const nuvem = {
    workflow: "rodar-na-nuvem.yml",
    ref: RAMO,
    inputs: { ref: RAMO, suite: "unit", arquivo: "", marca: "medicao" },
  };
  for (const d of [APLICAR, CONFERIR, BACKFILL, PUBLICAR, nuvem]) {
    const { r } = await disparar(d, { postar: [criado()], ler: [runDe(d)] });
    assertEquals(r.estado, "DISPARADO", d.workflow);
  }
});

// --------------------------------------------------------- uso errado

Deno.test("uso errado recusa ANTES de qualquer chamada", async () => {
  const tortos = [
    { ...CONFERIR, workflow: "promover.yml" },
    { ...CONFERIR, workflow: "../x.yml" },
    { ...CONFERIR, ref: "" },
    { ...CONFERIR, ref: "a..b" },
    { ...CONFERIR, ref: "-f" },
    { ...CONFERIR, ref: "ramo com espaço" },
    { ...CONFERIR, inputs: { consulta: 1 } },
    { ...CONFERIR, inputs: { "con sulta": "x" } },
    { ...CONFERIR, inputs: null },
    {
      ...CONFERIR,
      inputs: Object.fromEntries(
        Array.from({ length: 26 }, (_, i) => [`k${i}`, "v"]),
      ),
    },
    null,
  ];
  for (const d of tortos) {
    const f = apiFalsa({ postar: [criado()], ler: [runDe(CONFERIR)] });
    const relogio = relogioFalso();
    await assertRejects(
      () =>
        dispararRun({
          disparo: d,
          api: f.api,
          relogio,
          ritmo: criarRitmo({ relogio }),
        }),
      Error,
      undefined,
      JSON.stringify(d),
    );
    assertEquals(f.chamadas.length, 0, JSON.stringify(d));
  }
});

// --------------------------------------------------------------- ritmo

Deno.test("ritmo: no máximo 30 por minuto — o 31º espera o primeiro sair da janela", async () => {
  assertEquals(DISPAROS_POR_MINUTO, 30);
  const relogio = relogioFalso();
  const ritmo = criarRitmo({ relogio });
  for (let i = 0; i < 30; i++) await ritmo.vez();
  assertEquals(relogio.sonos, [], "os 30 primeiros não esperam");
  await ritmo.vez();
  assertEquals(relogio.passou(), 60_000);
});

Deno.test("ritmo: no máximo 400 por hora, mesmo respeitando os 30 por minuto", async () => {
  assertEquals(DISPAROS_POR_HORA, 400);
  const relogio = relogioFalso();
  const ritmo = criarRitmo({ relogio });
  const instantes = [];
  for (let i = 0; i < 401; i++) {
    await ritmo.vez();
    instantes.push(relogio.passou());
  }
  // a cada minuto entram 30: o 400º entra no minuto 13; o 401º só quando o
  // primeiro sair da janela de 1 hora
  assert(instantes[399] < 3_600_000);
  assertEquals(instantes[400], 3_600_000);
  for (const [i, agora] of instantes.entries()) {
    const naHora = instantes.filter(
      (t) => t <= agora && t > agora - 3_600_000,
    ).length;
    const noMinuto = instantes.filter(
      (t) => t <= agora && t > agora - 60_000,
    ).length;
    assert(naHora <= 400, `hora estourada no ${i}`);
    assert(noMinuto <= 30, `minuto estourado no ${i}`);
  }
});

/**
 * Relógio para esperas SIMULTÂNEAS: dormir() agenda e um laço anda o tempo
 * até o próximo despertar só depois que todo o resto rodou (no relogioFalso,
 * cada sono somaria ao mesmo relógio, como se as esperas fossem em fila).
 */
function relogioAgendado() {
  let t = T0;
  let timers = [];
  return {
    agora: () => t,
    dormir: (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      return new Promise((ok) => timers.push({ quando: t + ms, ok }));
    },
    passou: () => t - T0,
    async rodar(promessa) {
      let fim = false;
      promessa.then(
        () => (fim = true),
        () => (fim = true),
      );
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 0));
        if (fim) return await promessa;
        if (timers.length === 0) throw new Error("travou sem despertar");
        t = Math.max(t, Math.min(...timers.map((x) => x.quando)));
        const agora = timers.filter((x) => x.quando <= t);
        timers = timers.filter((x) => x.quando > t);
        for (const x of agora) x.ok();
      }
    },
  };
}

Deno.test("ritmo: várias lojas pedindo vez AO MESMO TEMPO não furam os 30 por minuto", async () => {
  const relogio = relogioAgendado();
  const ritmo = criarRitmo({ relogio });
  const instantes = [];
  await relogio.rodar(
    Promise.all(
      Array.from({ length: 70 }, async () => {
        await ritmo.vez();
        instantes.push(relogio.passou());
      }),
    ),
  );
  instantes.sort((a, b) => a - b);
  assertEquals(instantes.length, 70);
  assertEquals(instantes.filter((t) => t === 0).length, 30);
  assertEquals(instantes.at(-1), 120_000, "os 10 últimos no minuto 2");
  for (const t of instantes) {
    const noMinuto = instantes.filter((x) => x <= t && x > t - 60_000).length;
    assert(noMinuto <= 30, `minuto estourado em ${t}: ${noMinuto}`);
  }
});

Deno.test("ritmo: a repetição do conferir também gasta vez", async () => {
  const relogio = relogioFalso();
  const pedidos = [];
  const ritmo = {
    vez: async () => {
      pedidos.push(relogio.passou());
    },
  };
  const f = apiFalsa({
    postar: [primario(5), criado()],
    ler: [runDe(CONFERIR)],
  });
  const r = await dispararRun({
    disparo: CONFERIR,
    api: f.api,
    relogio,
    ritmo,
  });
  assertEquals(r.estado, "DISPARADO");
  assertEquals(pedidos.length, 2);
});

// ------------------------------------------------------- o gh de verdade

Deno.test("respostaDoGhIncluida: lê status, cabeçalhos (sem caixa) e corpo da saída do `gh api -i`", () => {
  const ok = respostaDoGhIncluida(
    'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\nX-Ratelimit-Remaining: 4245\r\n\r\n{"workflow_run_id":46293016478,"run_url":"u","html_url":"h"}',
  );
  assertEquals(ok.status, 200);
  assertEquals(ok.headers.get("x-ratelimit-remaining"), "4245");
  assertEquals(ok.corpo.workflow_run_id, 46293016478);

  const vazio = respostaDoGhIncluida("HTTP/2.0 204 No Content\r\nA: b\r\n\r\n");
  assertEquals(vazio.status, 204);
  assertEquals(vazio.corpo, null);

  assertEquals(respostaDoGhIncluida("gh: not logged in"), null);
  assertEquals(respostaDoGhIncluida(""), null);
});

Deno.test("apiPeloGh: só `gh api -i --method …` com o corpo pelo stdin; erro HTTP do gh ainda devolve status e cabeçalhos", async () => {
  const chamadas = [];
  const api = apiPeloGh(async (args, entrada) => {
    chamadas.push({ args, entrada });
    return {
      stdout:
        'HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: 1795987911\r\n\r\n{"message":"API rate limit exceeded"}',
      stderr: "gh: API rate limit exceeded (HTTP 403)",
      codigo: 1,
    };
  });
  const r = await api({
    metodo: "POST",
    caminho: `repos/${REPO_DA_FROTA}/actions/workflows/conferir-banco-da-loja.yml/dispatches`,
    corpo: { ref: RAMO, inputs: { a: "b" }, return_run_details: true },
  });
  assertEquals(r.status, 403);
  assertEquals(r.headers.get("x-ratelimit-remaining"), "0");
  const { args, entrada } = chamadas[0];
  assertEquals(args.slice(0, 4), ["api", "-i", "--method", "POST"]);
  assert(args.includes("--input"));
  assertEquals(args[args.indexOf("--input") + 1], "-");
  assertEquals(JSON.parse(entrada).return_run_details, true);
  assert(!args.some((a) => /^workflow$|^run$|rerun|cancel/.test(a)));

  const ler = apiPeloGh(async (args, entrada) => {
    chamadas.push({ args, entrada });
    return { stdout: "HTTP/2.0 200 OK\r\n\r\n{}", stderr: "", codigo: 0 };
  });
  await ler({
    metodo: "GET",
    caminho: `repos/${REPO_DA_FROTA}/actions/runs/1`,
  });
  assertEquals(chamadas[1].entrada, null, "GET não manda corpo");
  assert(!chamadas[1].args.includes("--input"));
});

Deno.test("apiPeloGh: sem linha de status (gh caiu antes ou a rede caiu) LANÇA — o disparo vira INCERTO, nunca RECUSADO", async () => {
  const api = apiPeloGh(async () => ({
    stdout: "",
    stderr: "error connecting to api.github.com",
    codigo: 1,
  }));
  await assertRejects(
    () => api({ metodo: "POST", caminho: "x", corpo: {} }),
    Error,
    "connecting",
  );
});

// ------------- a frota parou ENQUANTO a loja esperava a vez (revisão do #2317)

Deno.test("antesDoPost: conferido DEPOIS da vez no ritmo e antes do POST — a frota que parou na fila não deixa o disparo sair (NAO_SAIU, nenhuma chamada)", async () => {
  let fechou = false;
  const ordem = [];
  // o ritmo só libera depois que outra loja fechou a janela
  const ritmo = {
    vez: async () => {
      ordem.push("vez");
      fechou = true;
    },
  };
  const relogio = relogioFalso();
  const f = apiFalsa({ postar: [criado()], ler: [runDe(APLICAR)] });
  const r = await dispararRun({
    disparo: APLICAR,
    api: f.api,
    relogio,
    ritmo,
    antesDoPost: () => {
      ordem.push("antesDoPost");
      return fechou;
    },
  });
  assertEquals(r.estado, "NAO_SAIU");
  assertEquals(r.motivo, "FROTA_PAROU");
  assertEquals(r.runId, null);
  assertEquals(f.chamadas, []);
  assertEquals(ordem, ["vez", "antesDoPost"]);
  // sem o gancho (ou devolvendo falso) o disparo sai como sempre
  const g = apiFalsa({ postar: [criado()], ler: [runDe(APLICAR)] });
  const s = await dispararRun({
    disparo: APLICAR,
    api: g.api,
    relogio,
    ritmo: criarRitmo({ relogio }),
    antesDoPost: () => false,
  });
  assertEquals(s.estado, "DISPARADO");
  // gancho que não é função é uso errado, antes de qualquer chamada
  await assertRejects(
    () =>
      dispararRun({
        disparo: APLICAR,
        api: g.api,
        relogio,
        ritmo: criarRitmo({ relogio }),
        antesDoPost: true,
      }),
    Error,
    "antesDoPost",
  );
});

Deno.test("ritmo semeado com os disparos da última hora (execução anterior): rodar de novo logo depois de gastar 400 NÃO começa do zero", async () => {
  const relogio = relogioFalso();
  const agora = relogio.agora();
  // 400 disparos nos últimos 50 min e 10 de mais de uma hora atrás (não contam)
  const jaDisparados = [
    ...Array.from({ length: 10 }, (_, i) => agora - 3_700_000 - i),
    ...Array.from({ length: 400 }, (_, i) => agora - 3_000_000 + i * 1000),
  ];
  const ritmo = criarRitmo({ relogio, jaDisparados });
  await ritmo.vez();
  // o mais velho dos 400 (agora - 3.000.000) sai da janela em 600.000 ms
  assertEquals(relogio.passou(), 600_000);
  // sem semente, a primeira vez não espera
  const r2 = relogioFalso();
  await criarRitmo({ relogio: r2 }).vez();
  assertEquals(r2.passou(), 0);
  assertThrows(
    () => criarRitmo({ relogio, jaDisparados: ["x"] }),
    Error,
    "jaDisparados",
  );
});

// ------------------------------------------- T10: o frota.yml na lista branca

const FROTA = {
  workflow: "frota.yml",
  ref: RAMO,
  inputs: {
    sha: SHA,
    sha_anterior: "b".repeat(40),
    canario_prova: "46293016400",
    login_conferido: "nao",
    resolucoes: "[]",
    em_voo: "5",
  },
};
const runDaFrota = (disparo, extra = {}) =>
  resp(200, {
    id: ID,
    path: `.github/workflows/${disparo.workflow}`,
    head_branch: disparo.ref,
    head_sha: disparo.inputs.sha,
    event: "workflow_dispatch",
    status: "queued",
    ...extra,
  });

Deno.test("T10: frota.yml está na lista branca e dispara com os seis inputs dele — nem um a mais", async () => {
  assert(WORKFLOWS_DISPARAVEIS.includes("frota.yml"));
  assertEquals([...INPUTS_POR_WORKFLOW["frota.yml"]].sort(), [
    "canario_prova",
    "em_voo",
    "login_conferido",
    "resolucoes",
    "sha",
    "sha_anterior",
  ]);
  const { r, f } = await disparar(FROTA, {
    postar: [criado()],
    ler: [runDaFrota(FROTA)],
  });
  assertEquals(r.estado, "DISPARADO");
  assertEquals(f.posts().length, 1);
  assertEquals(
    f.posts()[0].caminho,
    `repos/${REPO_DA_FROTA}/actions/workflows/frota.yml/dispatches`,
  );
  assertEquals(f.posts()[0].corpo.inputs, FROTA.inputs);
  // as outras listas continuam fechadas: workflow que não é da lista segue recusado
  for (const w of ["frota-2.yml", "promover.yml", "deploy.yml", "Frota.yml"]) {
    const d = { ...FROTA, workflow: w };
    const g = apiFalsa({ postar: [criado()], ler: [runDaFrota(d)] });
    const relogio = relogioFalso();
    await assertRejects(
      () =>
        dispararRun({
          disparo: d,
          api: g.api,
          relogio,
          ritmo: criarRitmo({ relogio }),
        }),
      Error,
      "fora da lista",
    );
    assertEquals(g.chamadas.length, 0, w);
  }
});

Deno.test("T10: input de frota.yml fora dos seis (expected_sha, permitir_reaplicar, projeto) recusa ANTES de qualquer chamada", async () => {
  for (const extra of [
    { expected_sha: SHA },
    { permitir_reaplicar: "true" },
    { projeto: "savy" },
  ]) {
    const d = { ...FROTA, inputs: { ...FROTA.inputs, ...extra } };
    const g = apiFalsa({ postar: [criado()], ler: [runDaFrota(d)] });
    const relogio = relogioFalso();
    await assertRejects(
      () =>
        dispararRun({
          disparo: d,
          api: g.api,
          relogio,
          ritmo: criarRitmo({ relogio }),
        }),
      Error,
      "input",
    );
    assertEquals(g.chamadas.length, 0);
  }
});

Deno.test("T10: frota.yml sem `sha` de 40 hex nos inputs recusa antes de chamar (sem ele o commit do run não se confere)", async () => {
  for (const sha of [undefined, "abc", SHA.toUpperCase(), `${SHA}0`]) {
    const { sha: _semSha, ...semSha } = FROTA.inputs;
    const inputs = sha === undefined ? semSha : { ...FROTA.inputs, sha };
    const d = { ...FROTA, inputs };
    const g = apiFalsa({ postar: [criado()], ler: [runDaFrota(FROTA)] });
    const relogio = relogioFalso();
    await assertRejects(
      () =>
        dispararRun({
          disparo: d,
          api: g.api,
          relogio,
          ritmo: criarRitmo({ relogio }),
        }),
      Error,
      "sha",
    );
    assertEquals(g.chamadas.length, 0, String(sha));
  }
});

Deno.test("T10: o run que nasceu em OUTRO commit que o `sha` do frota.yml é INCERTO/RAMO_ANDOU (o expected_sha da frota é o sha dela)", async () => {
  const { r } = await disparar(FROTA, {
    postar: [criado()],
    ler: [runDaFrota(FROTA, { head_sha: "c".repeat(40) })],
  });
  assertEquals(r.estado, "INCERTO");
  assertEquals(r.motivo, "RAMO_ANDOU");
  assertEquals(r.runId, ID);
});

Deno.test("T10: frota.yml GRAVA nas lojas e NUNCA repete: nem no limite primário (que repetiria o conferir) — um POST só", async () => {
  assertEquals(disparoGrava(FROTA), true);
  const { r, f, relogio } = await disparar(FROTA, {
    postar: [primario(5), criado()],
    ler: [runDaFrota(FROTA)],
  });
  assertEquals(r.estado, "LIMITE");
  assertEquals(f.posts().length, 1);
  assertEquals(relogio.sonos, []);
  for (const item of [resp(502), quebrou()]) {
    const g = await disparar(FROTA, { postar: [item, criado()] });
    assertEquals(g.r.estado, "INCERTO");
    assertEquals(g.f.posts().length, 1);
  }
  // o conferir segue repetindo no limite primário (a regra velha não mudou)
  assertEquals(disparoGrava(CONFERIR), false);
});

// ------------- caça de mutantes (2ª rodada, 02/12): o que só o frota.yml provava

Deno.test("apply e backfill do ledger NUNCA repetem — nem no limite PRIMÁRIO do GitHub (que repetiria o conferir): LIMITE, um POST só, sem dormir", async () => {
  // disparoGrava é a única porta: sem a linha do apply ou sem o ramo do
  // gravar_ledger, o limite primário (nada criado) faria o 2º POST de um
  // workflow que grava no banco da loja
  assertEquals(disparoGrava(APLICAR), true);
  assertEquals(disparoGrava(BACKFILL), true);
  assertEquals(disparoGrava(CONFERIR), false);
  assertEquals(disparoGrava(PUBLICAR), false);
  for (const d of [APLICAR, BACKFILL]) {
    const { r, f, relogio } = await disparar(d, {
      postar: [primario(5), criado()],
      ler: [runDe(d)],
    });
    assertEquals(r.estado, "LIMITE", d.workflow);
    assertEquals(r.http, 403);
    assertEquals(r.esperarMs, 5_000);
    assertEquals(r.tentativas, 1);
    assertEquals(f.posts().length, 1, `${d.workflow}: um POST só`);
    assertEquals(relogio.sonos, [], `${d.workflow}: nem espera`);
  }
});

Deno.test("conferir: dois limites PRIMÁRIOS seguidos = LIMITE com exatamente 2 POSTs (a repetição é UMA, nunca duas)", async () => {
  const { r, f, relogio } = await disparar(CONFERIR, {
    postar: [primario(5), primario(5), criado()],
    ler: [runDe(CONFERIR)],
  });
  assertEquals(r.estado, "LIMITE");
  assertEquals(r.tentativas, 2);
  assertEquals(f.posts().length, 2, "o 3º POST nunca sai");
  assertEquals(relogio.sonos, [5_000], "dorme só entre o 1º e o 2º");
});

Deno.test("resposta da API sem status inteiro é INCERTO/ERRO_DO_SERVIDOR (um run pode existir), nunca RECUSADO", async () => {
  for (const d of [CONFERIR, APLICAR]) {
    for (const item of [{}, { status: "403" }, { status: null }]) {
      const { r, f } = await disparar(d, { postar: [item, criado()] });
      assertEquals(
        r.estado,
        "INCERTO",
        `${d.workflow} ${JSON.stringify(item)}`,
      );
      assertEquals(r.motivo, "ERRO_DO_SERVIDOR");
      assertEquals(r.http, null);
      assertEquals(f.posts().length, 1);
    }
  }
});

Deno.test("ritmo semeado com a lista FORA de ordem: o mais velho é o que conta (a espera é a mesma da lista em ordem)", async () => {
  const relogio = relogioFalso();
  const agora = relogio.agora();
  const emOrdem = [
    ...Array.from({ length: 10 }, (_, i) => agora - 3_700_000 - i),
    ...Array.from({ length: 400 }, (_, i) => agora - 3_000_000 + i * 1000),
  ];
  // do mais novo ao mais velho: quem lesse `instantes[0]` pegaria o mais novo
  const ritmo = criarRitmo({ relogio, jaDisparados: [...emOrdem].reverse() });
  await ritmo.vez();
  assertEquals(relogio.passou(), 600_000);
  // e uma lista embaralhada dá o mesmo que a em ordem
  const r2 = relogioFalso();
  const embaralhada = emOrdem
    .filter((_, i) => i % 2)
    .concat(emOrdem.filter((_, i) => !(i % 2)));
  await criarRitmo({ relogio: r2, jaDisparados: embaralhada }).vez();
  assertEquals(r2.passou(), 600_000);
});
