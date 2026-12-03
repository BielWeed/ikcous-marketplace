// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste unitário: as chaves e dublês são controlados neste arquivo, nunca vêm de entrada remota. */
/**
 * Cancela da Base (`scripts/frota/conferir-base-livre.mjs`):
 * impede merge na base enquanto houver publicação da frota em curso
 * (tag `frota-publicando-*` ou run ativo de `frota.yml`).
 *
 * Dublês em memória: nenhuma chamada real ao GitHub nem processo `gh` real.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  PREFIXO_TAG_PUBLICANDO,
  STATUS_QUE_TRAVAM,
  TIMEOUT_MAXIMO_MS,
  conferirBaseLivre,
  main,
  parseArgs,
} from "../scripts/frota/conferir-base-livre.mjs";

const REPO_PADRAO = "BielWeed/ikcous-marketplace";
const TOKEN_SECRETO = `${["gh", "p_"].join("")}CancelaBaseSegredoTeste1234567890`;
const TOKEN_SECUNDARIO = `${["gh", "s_"].join("")}OutroSegredoEnv9876543210`;
const SHA12 = "2ee2b670ab41";

function respostaJson(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function respostaTexto(texto, { status = 200, headers = {} } = {}) {
  return new Response(texto, { status, headers });
}

function respostaGhHttp(body, { status = 200, headers = {} } = {}) {
  const linhasHeader = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
  const textoBody = typeof body === "string" ? body : JSON.stringify(body);
  return [
    `HTTP/2.0 ${status} ${status === 200 ? "OK" : "Error"}`,
    "content-type: application/json",
    ...linhasHeader,
    "",
    textoBody,
  ].join("\r\n");
}

function criarFetchMock({
  tags = [],
  fotoRuns = null,
  runsPorStatus = {},
  aoChamar,
} = {}) {
  const chamadas = [];
  const fetchFn = async (url, init) => {
    const u = String(url);
    chamadas.push({ url: u, init });
    if (aoChamar) {
      const custom = await aoChamar(u, init);
      if (custom !== undefined) return custom;
    }
    if (u.includes("/git/matching-refs/tags/frota-publicando-")) {
      return typeof tags === "function" ? tags(u, init) : respostaJson(tags);
    }
    const m = /\/actions\/workflows\/frota\.yml\/runs\?([^#]+)/.exec(u);
    if (m) {
      const qs = new URLSearchParams(m[1]);
      const status = qs.get("status");
      const page = Number(qs.get("page") ?? "1");
      if (status === null) {
        if (typeof fotoRuns === "function") {
          return fotoRuns({ page, url: u, init });
        }
        if (fotoRuns !== null) {
          return respostaJson(fotoRuns);
        }
        return respostaJson({ total_count: 0, workflow_runs: [] });
      }
      const handler = runsPorStatus[status];
      if (typeof handler === "function") return handler({ page, url: u, init });
      if (Array.isArray(handler)) {
        return respostaJson({
          total_count: handler.length,
          workflow_runs: page === 1 ? handler : [],
        });
      }
      return respostaJson({ total_count: 0, workflow_runs: [] });
    }
    return respostaTexto("Not Found", { status: 404 });
  };
  return { fetchFn, chamadas };
}

function criarCapturaIo() {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      out: (msg) => out.push(String(msg)),
      err: (msg) => err.push(String(msg)),
    },
  };
}

// ------------------------------------------------------------------ contratos

Deno.test("constantes exportadas conferem com o contrato da Cancela da Base", () => {
  assertEquals(PREFIXO_TAG_PUBLICANDO, "frota-publicando-");
  assertEquals(TIMEOUT_MAXIMO_MS, 300_000);
  assertEquals([...STATUS_QUE_TRAVAM].sort(), [
    "in_progress",
    "pending",
    "queued",
    "requested",
    "waiting",
  ]);
});

Deno.test("base livre: tags com ?per_page=100, foto de runs <= 100 e redirect: error -> BASE_LIVRE e exit 0", async () => {
  const { fetchFn, chamadas } = criarFetchMock();
  const res = await conferirBaseLivre({ fetch: fetchFn, token: TOKEN_SECRETO });
  assertEquals(res, {
    livre: true,
    motivo: "BASE_LIVRE",
    tagsPublicando: [],
    runsAtivos: [],
  });
  assert(
    chamadas.every((c) => c.init?.redirect === "error"),
    "todas as chamadas fetch devem usar redirect: error",
  );
  assert(
    chamadas.some((c) =>
      c.url.includes(
        `/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-?per_page=100`,
      ),
    ),
    "deve enviar ?per_page=100 na consulta de tags",
  );
  assert(
    chamadas.some((c) =>
      c.url.includes(
        `/repos/${REPO_PADRAO}/actions/workflows/frota.yml/runs?per_page=100&page=1`,
      ),
    ),
    "deve fazer a foto sem filtro de status primeiro",
  );
  // Com total_count === 0 na foto, não precisa gastar 5 chamadas por status
  assertEquals(chamadas.length, 2);

  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    fetch: fetchFn,
    env: { GH_TOKEN: TOKEN_SECRETO },
    executarGh: null,
    io: cap.io,
  });
  assertEquals(exit, 0);
  assertEquals(cap.err.length, 0);
  assertEquals(JSON.parse(cap.out.join("\n")), res);
});

Deno.test("tag frota-publicando-<sha12> ativa trava com PUBLICACAO_EM_CURSO e CLI exit 1", async () => {
  const tagNome = `${PREFIXO_TAG_PUBLICANDO}${SHA12}`;
  const { fetchFn } = criarFetchMock({
    tags: [
      {
        ref: `refs/tags/${tagNome}`,
        object: { sha: "a".repeat(40), type: "commit" },
      },
    ],
  });
  const res = await conferirBaseLivre({ fetch: fetchFn, token: TOKEN_SECRETO });
  assertEquals(res.livre, false);
  assertEquals(res.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(res.tagsPublicando, [tagNome]);
  assertEquals(res.runsAtivos, []);

  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    fetch: fetchFn,
    env: { GITHUB_TOKEN: TOKEN_SECRETO },
    executarGh: null,
    io: cap.io,
  });
  assertEquals(exit, 1);
  const json = JSON.parse(cap.out.join("\n"));
  assertEquals(json.livre, false);
  assertEquals(json.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(json.tagsPublicando, [tagNome]);
});

Deno.test("foto captura status desconhecido fora da lista e, com >100 runs, cada status em STATUS_QUE_TRAVAM trava com exit 1", async () => {
  // Cenário 1: foto encontra um status não-completed mesmo com total_count <= 100
  const { fetchFn: fetchFoto, chamadas: chamadasFoto } = criarFetchMock({
    fotoRuns: {
      total_count: 1,
      workflow_runs: [
        {
          id: 8888,
          status: "action_required",
          head_sha: "a".repeat(40),
        },
      ],
    },
  });
  const resFoto = await conferirBaseLivre({
    fetch: fetchFoto,
    token: TOKEN_SECRETO,
  });
  assertEquals(resFoto.livre, false);
  assertEquals(resFoto.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(
    resFoto.runsAtivos.map((r) => r.id),
    [8888],
  );
  assertEquals(chamadasFoto.length, 2);

  // Cenário 2: >100 runs na foto (100 completed na página 1) -> varre os 5 STATUS_QUE_TRAVAM
  const cemCompletos = Array.from({ length: 100 }, (_, i) => ({
    id: 500 + i,
    status: "completed",
  }));
  for (const status of STATUS_QUE_TRAVAM) {
    const { fetchFn, chamadas } = criarFetchMock({
      fotoRuns: { total_count: 120, workflow_runs: cemCompletos },
      runsPorStatus: {
        [status]: [
          {
            id: 9001,
            status,
            head_sha: "b".repeat(40),
            created_at: "2026-12-03T06:00:00Z",
            updated_at: "2026-12-03T06:01:00Z",
          },
        ],
      },
    });
    const cap = criarCapturaIo();
    const exit = await main(["--json"], {
      fetch: fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: cap.io,
    });
    assertEquals(exit, 1, `status ${status} deve devolver exit 1`);
    assert(
      chamadas.some((c) =>
        c.url.includes(`runs?status=${status}&per_page=100`),
      ),
      `deve consultar status ${status} quando foto > 100`,
    );
    const body = JSON.parse(cap.out.join("\n"));
    assertEquals(body.livre, false);
    assertEquals(body.motivo, "PUBLICACAO_EM_CURSO");
    assertEquals(body.runsAtivos.length, 1);
    assertEquals(body.runsAtivos[0].id, 9001);
    assertEquals(body.runsAtivos[0].status, status);
  }
});

Deno.test("run completed devolvido pela API é ignorado e base continua livre (exit 0)", async () => {
  const cemCompletos = Array.from({ length: 100 }, (_, i) => ({
    id: 100 + i,
    status: "completed",
  }));
  const { fetchFn } = criarFetchMock({
    fotoRuns: { total_count: 101, workflow_runs: cemCompletos },
    runsPorStatus: {
      in_progress: [
        {
          id: 777,
          status: "completed",
          conclusion: "success",
          head_sha: "c".repeat(40),
        },
      ],
    },
  });
  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    fetch: fetchFn,
    env: { GH_TOKEN: TOKEN_SECRETO },
    executarGh: null,
    io: cap.io,
  });
  assertEquals(exit, 0);
  const body = JSON.parse(cap.out.join("\n"));
  assertEquals(body, {
    livre: true,
    motivo: "BASE_LIVRE",
    tagsPublicando: [],
    runsAtivos: [],
  });
});

// ------------------------------------------------------------ falha fechada

Deno.test("redirect 302 e redirect: error rejeitado falham fechado com ERRO_CONSULTA e exit 2", async () => {
  const { fetchFn: fetch302, chamadas } = criarFetchMock({
    tags: () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.example.com" },
      }),
  });
  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    fetch: fetch302,
    env: { GH_TOKEN: TOKEN_SECRETO },
    executarGh: null,
    io: cap.io,
  });
  assertEquals(exit, 2);
  assertEquals(chamadas.length, 1);
  assertEquals(chamadas[0].init?.redirect, "error");
  const body = JSON.parse(cap.out.join("\n"));
  assertEquals(body.livre, false);
  assertEquals(body.motivo, "ERRO_CONSULTA");
  assertStringIncludes(body.erro, "302");
});

Deno.test("timeout com resposta.json() pendente falha fechado no prazo (50 ms) sem travar", async () => {
  const { fetchFn } = criarFetchMock({
    tags: () => ({
      status: 200,
      headers: new Headers(),
      json: () => new Promise(() => {}),
      body: { cancel: async () => {} },
    }),
  });
  const inicio = Date.now();
  const res = await conferirBaseLivre({
    fetch: fetchFn,
    token: TOKEN_SECRETO,
    timeoutMs: 50,
  });
  const duracao = Date.now() - inicio;
  assertEquals(res.livre, false);
  assertEquals(res.motivo, "ERRO_CONSULTA");
  assertStringIncludes(res.erro, "timeout");
  assert(duracao < 2000, `não deve travar (durou ${duracao} ms)`);
});

Deno.test("corpo acima do limite de tamanho falha fechado com ERRO_CONSULTA", async () => {
  const { fetchFn } = criarFetchMock({
    tags: () =>
      new Response("[]", {
        status: 200,
        headers: { "content-length": String(9 * 1024 * 1024) },
      }),
  });
  const res = await conferirBaseLivre({
    fetch: fetchFn,
    token: TOKEN_SECRETO,
  });
  assertEquals(res.livre, false);
  assertEquals(res.motivo, "ERRO_CONSULTA");
  assertStringIncludes(res.erro, "limite");
});

Deno.test("falha HTTP 500/403/JSON quebrado/timeout nas tags -> ERRO_CONSULTA, exit 2 e zero vazamento de corpo ou tokens", async () => {
  const segredoCorpo = "CORPO_REMOTO_SECRETO_NAO_ECOAR";
  const cenarios = [
    {
      nome: "HTTP 500 com corpo sensível e Basic/Bearer",
      tags: () =>
        respostaJson(
          {
            message: `${segredoCorpo} Basic dXNlcjpzZW5oYQ== Bearer ${TOKEN_SECRETO} ${TOKEN_SECUNDARIO}`,
          },
          { status: 500 },
        ),
    },
    {
      nome: "HTTP 403 forbidden",
      tags: () => respostaJson({ message: segredoCorpo }, { status: 403 }),
    },
    {
      nome: "JSON quebrado",
      tags: () => respostaTexto(`{invalido ${segredoCorpo}`, { status: 200 }),
    },
    {
      nome: "Corpo não-array",
      tags: () => respostaJson({ ref: "nao-array" }, { status: 200 }),
    },
    {
      nome: "Timeout via AbortError",
      tags: (_u, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(
              new DOMException(
                `Abortado com ${TOKEN_SECRETO} e ${TOKEN_SECUNDARIO}`,
                "AbortError",
              ),
            );
          });
        }),
    },
  ];

  for (const c of cenarios) {
    const { fetchFn } = criarFetchMock({ tags: c.tags });
    const cap = criarCapturaIo();
    const exit = await main(["--json", "--timeout-ms", "20"], {
      fetch: fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO, GITHUB_TOKEN: TOKEN_SECUNDARIO },
      executarGh: null,
      io: cap.io,
    });
    assertEquals(exit, 2, `${c.nome} deve sair com 2`);
    const saidaTotal = `${cap.out.join("\n")}\n${cap.err.join("\n")}`;
    assert(!saidaTotal.includes(TOKEN_SECRETO), `${c.nome}: vazou GH_TOKEN`);
    assert(
      !saidaTotal.includes(TOKEN_SECUNDARIO),
      `${c.nome}: vazou GITHUB_TOKEN`,
    );
    assert(
      !saidaTotal.includes(segredoCorpo),
      `${c.nome}: vazou corpo HTTP remoto cru`,
    );
    assert(!saidaTotal.includes("dXNlcjpzZW5oYQ=="), `${c.nome}: vazou Basic`);
    const body = JSON.parse(cap.out.join("\n"));
    assertEquals(body.livre, false, c.nome);
    assertEquals(body.motivo, "ERRO_CONSULTA", c.nome);
    assert(typeof body.erro === "string" && body.erro.length > 0, c.nome);
  }
});

Deno.test("falha HTTP 500/403/JSON quebrado/timeout nos runs -> ERRO_CONSULTA, exit 2 e zero vazamento de token", async () => {
  const segredoCorpo = "RUNS_CORPO_REMOTO_SECRETO";
  const cenarios = [
    {
      nome: "HTTP 500 nos runs",
      handler: () =>
        respostaTexto(`${segredoCorpo} ${TOKEN_SECRETO}`, { status: 500 }),
    },
    {
      nome: "HTTP 403 nos runs",
      handler: () => respostaJson({ message: segredoCorpo }, { status: 403 }),
    },
    {
      nome: "JSON quebrado nos runs",
      handler: () => respostaTexto("<html>502</html>", { status: 200 }),
    },
    {
      nome: "Sem workflow_runs",
      handler: () => respostaJson({ total_count: 0 }, { status: 200 }),
    },
    {
      nome: "Timeout nos runs",
      handler: ({ init }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(new Error(`timeout ${TOKEN_SECRETO}`));
          });
        }),
    },
  ];

  for (const c of cenarios) {
    const { fetchFn } = criarFetchMock({
      fotoRuns: c.handler,
    });
    const cap = criarCapturaIo();
    const exit = await main(["--json", "--timeout-ms", "20"], {
      fetch: fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: cap.io,
    });
    assertEquals(exit, 2, `${c.nome} deve sair com 2`);
    const saidaTotal = `${cap.out.join("\n")}\n${cap.err.join("\n")}`;
    assert(!saidaTotal.includes(TOKEN_SECRETO), `${c.nome}: vazou token`);
    assert(!saidaTotal.includes(segredoCorpo), `${c.nome}: vazou corpo cru`);
    const body = JSON.parse(cap.out.join("\n"));
    assertEquals(body.livre, false, c.nome);
    assertEquals(body.motivo, "ERRO_CONSULTA", c.nome);
  }
});

Deno.test("token ausente (sem GH_TOKEN/GITHUB_TOKEN e sem gh) falha fechado com ERRO_CONSULTA e exit 2", async () => {
  const { fetchFn, chamadas } = criarFetchMock();
  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    fetch: fetchFn,
    env: {},
    executarGh: null,
    io: cap.io,
  });
  assertEquals(exit, 2);
  assertEquals(chamadas.length, 0);
  const body = JSON.parse(cap.out.join("\n"));
  assertEquals(body.livre, false);
  assertEquals(body.motivo, "ERRO_CONSULTA");
  assertStringIncludes(body.erro.toLowerCase(), "token");
});

// -------------------------------------------------- paginação e filtro seguro

Deno.test("paginação em runs: percorre todas as páginas e trava quando acha run ativo na página 2", async () => {
  const pagina1 = Array.from({ length: 100 }, (_, i) => ({
    id: 1000 + i,
    status: "completed",
  }));
  const pagina2 = [
    { id: 2001, status: "in_progress", head_sha: "d".repeat(40) },
  ];
  const { fetchFn } = criarFetchMock({
    fotoRuns: { total_count: 101, workflow_runs: pagina1 },
    runsPorStatus: {
      in_progress: ({ page }) =>
        respostaJson({
          total_count: 101,
          workflow_runs: page === 1 ? pagina1 : pagina2,
        }),
    },
  });
  const res = await conferirBaseLivre({ fetch: fetchFn, token: TOKEN_SECRETO });
  assertEquals(res.livre, false);
  assertEquals(res.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(
    res.runsAtivos.map((r) => r.id),
    [2001],
  );
});

Deno.test("paginação inconsistente (total_count encolhe ou página vazia) falha fechado com ERRO_CONSULTA", async () => {
  const cem = Array.from({ length: 100 }, (_, i) => ({
    id: 3000 + i,
    status: "completed",
  }));
  const { fetchFn: fetchEncolhe } = criarFetchMock({
    fotoRuns: { total_count: 150, workflow_runs: cem },
    runsPorStatus: {
      queued: ({ page }) =>
        respostaJson({
          total_count: page === 1 ? 150 : 0,
          workflow_runs: page === 1 ? cem : [],
        }),
    },
  });
  const res1 = await conferirBaseLivre({
    fetch: fetchEncolhe,
    token: TOKEN_SECRETO,
  });
  assertEquals(res1.livre, false);
  assertEquals(res1.motivo, "ERRO_CONSULTA");

  const { fetchFn: fetchVazia } = criarFetchMock({
    fotoRuns: { total_count: 5, workflow_runs: [] },
  });
  const res2 = await conferirBaseLivre({
    fetch: fetchVazia,
    token: TOKEN_SECRETO,
  });
  assertEquals(res2.livre, false);
  assertEquals(res2.motivo, "ERRO_CONSULTA");
});

Deno.test("filtro seguro de tags: ignora tags fora do prefixo frota-publicando-", async () => {
  const { fetchFn } = criarFetchMock({
    tags: [
      { ref: "refs/tags/v1.5.262", object: { sha: "a".repeat(40) } },
      {
        ref: "refs/tags/frota-parar-1234567890ab",
        object: { sha: "a".repeat(40) },
      },
    ],
  });
  const res = await conferirBaseLivre({ fetch: fetchFn, token: TOKEN_SECRETO });
  assertEquals(res, {
    livre: true,
    motivo: "BASE_LIVRE",
    tagsPublicando: [],
    runsAtivos: [],
  });
});

Deno.test("deduplica runs ativos pelo id entre foto e consultas de status", async () => {
  const runDuplicado = {
    id: 5555,
    status: "in_progress",
    head_sha: "e".repeat(40),
  };
  const cem = Array.from({ length: 99 }, (_, i) => ({
    id: 6000 + i,
    status: "completed",
  }));
  const { fetchFn } = criarFetchMock({
    fotoRuns: { total_count: 105, workflow_runs: [runDuplicado, ...cem] },
    runsPorStatus: {
      queued: [runDuplicado],
      in_progress: [runDuplicado],
    },
  });
  const res = await conferirBaseLivre({ fetch: fetchFn, token: TOKEN_SECRETO });
  assertEquals(res.livre, false);
  assertEquals(res.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(res.runsAtivos.length, 1);
  assertEquals(res.runsAtivos[0].id, 5555);
});

// -------------------------------------------------- validação estrita --repo e --timeout-ms

Deno.test("parseArgs e conferirBaseLivre rejeitam --repo inválido, path traversal e timeout fora do teto (exit 2)", async () => {
  const ruins = [
    "",
    "so-um-nome",
    "../outro",
    "owner/..",
    "./repo",
    "owner/.",
    "owner/repo/extra",
    "owner/repo?foo=1",
    "owner/repo#frag",
    "owner/repo\\x",
    "owner/repo com espaco",
    "-owner/repo",
    "owner/-repo",
  ];
  for (const r of ruins) {
    assertThrows(
      () => parseArgs(["--repo", r]),
      Error,
      undefined,
      `parseArgs deve rejeitar ${JSON.stringify(r)}`,
    );
    const res = await conferirBaseLivre({
      repo: r,
      fetch: criarFetchMock().fetchFn,
      token: TOKEN_SECRETO,
    });
    assertEquals(res.livre, false);
    assertEquals(res.motivo, "ERRO_CONSULTA");

    const cap = criarCapturaIo();
    const exit = await main(["--json", "--repo", r], {
      fetch: criarFetchMock().fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: cap.io,
    });
    assertEquals(exit, 2, `CLI deve sair 2 para --repo ${JSON.stringify(r)}`);
  }

  // Teto de timeoutMs (<= 300_000 ms)
  assertThrows(() => parseArgs(["--timeout-ms", "300001"]));
  assertThrows(() => parseArgs(["--timeout-ms", "0"]));
  const resTimeoutAlto = await conferirBaseLivre({
    timeoutMs: 300_001,
    fetch: criarFetchMock().fetchFn,
    token: TOKEN_SECRETO,
  });
  assertEquals(resTimeoutAlto.livre, false);
  assertEquals(resTimeoutAlto.motivo, "ERRO_CONSULTA");

  // catch de parseArgs também sanitiza tokens presentes no env se aparecerem no erro
  const capSan = criarCapturaIo();
  const exitSan = await main(["--json", `--repo=${TOKEN_SECRETO}`], {
    env: { GH_TOKEN: TOKEN_SECRETO },
    executarGh: null,
    io: capSan.io,
  });
  assertEquals(exitSan, 2);
  assert(!capSan.out.join("\n").includes(TOKEN_SECRETO));

  assertEquals(parseArgs(["--repo", "org_1/repo.2-x", "--json"]), {
    repo: "org_1/repo.2-x",
    json: true,
    timeoutMs: 15_000,
    ajuda: false,
  });
});

// --------------------------------------------------------- fallback gh api -i

Deno.test("fallback via gh api -i consulta tags e runs, pagina Link, exige HTTP 200 e falha fechado sem vazar stderr", async () => {
  const chamadasGh = [];
  const executarGh = async (caminho) => {
    chamadasGh.push(caminho);
    if (caminho.includes("/git/matching-refs/tags/frota-publicando-")) {
      if (!caminho.includes("page=2")) {
        return respostaGhHttp([], {
          headers: {
            link: `<https://api.github.com/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-?per_page=100&page=2>; rel="next"`,
          },
        });
      }
      return respostaGhHttp([
        { ref: `refs/tags/${PREFIXO_TAG_PUBLICANDO}${SHA12}` },
      ]);
    }
    return respostaGhHttp({ total_count: 0, workflow_runs: [] });
  };

  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    env: {},
    executarGh,
    io: cap.io,
  });
  assertEquals(exit, 1);
  assertEquals(chamadasGh.length, 3);
  assert(
    chamadasGh[0].includes(
      "/git/matching-refs/tags/frota-publicando-?per_page=100",
    ),
  );
  assert(chamadasGh[1].includes("page=2"));
  assert(chamadasGh[2].includes("/actions/workflows/frota.yml/runs?"));

  const body = JSON.parse(cap.out.join("\n"));
  assertEquals(body.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(body.tagsPublicando, [`${PREFIXO_TAG_PUBLICANDO}${SHA12}`]);

  // HTTP != 200 no gh api -i falha fechado (exit 2) sem ecoar corpo
  const cap403 = criarCapturaIo();
  const exit403 = await main(["--json"], {
    env: {},
    executarGh: async () =>
      respostaGhHttp({ message: "SEGREDO_NO_GH_NAO_VAZA" }, { status: 403 }),
    io: cap403.io,
  });
  assertEquals(exit403, 2);
  assert(!cap403.out.join("\n").includes("SEGREDO_NO_GH_NAO_VAZA"));
  assertEquals(JSON.parse(cap403.out.join("\n")).motivo, "ERRO_CONSULTA");

  // Erro lançado no gh api falha fechado (exit 2)
  const capErro = criarCapturaIo();
  const exitErro = await main(["--json"], {
    env: {},
    executarGh: async () => {
      throw new Error("gh api falhou na consulta ao GitHub");
    },
    io: capErro.io,
  });
  assertEquals(exitErro, 2);
  const bodyErro = JSON.parse(capErro.out.join("\n"));
  assertEquals(bodyErro.livre, false);
  assertEquals(bodyErro.motivo, "ERRO_CONSULTA");
});

Deno.test("paginação de tags via Link rel=next e bloqueio estrito de Link hostil/path/credenciais", async () => {
  const { fetchFn: fetchPaginado } = criarFetchMock({
    tags: (url) => {
      if (!url.includes("page=2")) {
        return respostaJson([], {
          headers: {
            link: `<https://api.github.com/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-?per_page=100&page=2>; rel="next"`,
          },
        });
      }
      return respostaJson([
        { ref: `refs/tags/${PREFIXO_TAG_PUBLICANDO}${SHA12}` },
      ]);
    },
  });
  const res = await conferirBaseLivre({
    fetch: fetchPaginado,
    token: TOKEN_SECRETO,
  });
  assertEquals(res.livre, false);
  assertEquals(res.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(res.tagsPublicando, [`${PREFIXO_TAG_PUBLICANDO}${SHA12}`]);

  const linksRuins = [
    '<https://evil.example.com/steal>; rel="next"',
    `<https://${["usr", "pwd"].join(":")}@api.github.com/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-?page=2>; rel="next"`,
    `<https://api.github.com/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-extra?page=2>; rel="next"`,
  ];

  for (const linkHeader of linksRuins) {
    const { fetchFn: fetchHostil, chamadas } = criarFetchMock({
      tags: () => respostaJson([], { headers: { link: linkHeader } }),
    });
    const resHostil = await conferirBaseLivre({
      fetch: fetchHostil,
      token: TOKEN_SECRETO,
    });
    assertEquals(resHostil.livre, false);
    assertEquals(resHostil.motivo, "ERRO_CONSULTA");
    assertEquals(
      chamadas.length,
      1,
      `não deve seguir Link inválido (${linkHeader})`,
    );
    assert(!chamadas.some((c) => c.url.includes("evil.example.com")));
    assertStringIncludes(resHostil.erro, "Link");
  }
});

Deno.test("CLI sem --json imprime saída humana clara nos códigos 0, 1, 2 e --help", async () => {
  const capHelp = criarCapturaIo();
  assertEquals(await main(["--help"], { io: capHelp.io }), 0);
  assertStringIncludes(capHelp.out.join("\n"), "conferir-base-livre.mjs");

  const capLivre = criarCapturaIo();
  assertEquals(
    await main([], {
      fetch: criarFetchMock().fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: capLivre.io,
    }),
    0,
  );
  assertStringIncludes(capLivre.out.join("\n"), "BASE LIVRE");

  const capBloq = criarCapturaIo();
  assertEquals(
    await main([], {
      fetch: criarFetchMock({
        tags: [{ ref: `refs/tags/${PREFIXO_TAG_PUBLICANDO}${SHA12}` }],
      }).fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: capBloq.io,
    }),
    1,
  );
  assertStringIncludes(capBloq.err.join("\n"), "PUBLICACAO EM CURSO");

  const capErr = criarCapturaIo();
  assertEquals(
    await main(["--repo", "../bad"], {
      fetch: criarFetchMock().fetchFn,
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: capErr.io,
    }),
    2,
  );
  assertStringIncludes(capErr.err.join("\n"), "uso inválido");
});
