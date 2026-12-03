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
  conferirBaseLivre,
  main,
  parseArgs,
} from "../scripts/frota/conferir-base-livre.mjs";

const REPO_PADRAO = "BielWeed/ikcous-marketplace";
const TOKEN_SECRETO = `${["gh", "p_"].join("")}CancelaBaseSegredoTeste1234567890`;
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

function criarFetchMock({ tags = [], runsPorStatus = {}, aoChamar } = {}) {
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
      const status = qs.get("status") ?? "";
      const page = Number(qs.get("page") ?? "1");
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
  assertEquals([...STATUS_QUE_TRAVAM].sort(), [
    "in_progress",
    "pending",
    "queued",
    "requested",
    "waiting",
  ]);
});

Deno.test("base livre: tags vazias e nenhum run ativo -> livre: true, BASE_LIVRE e CLI exit 0", async () => {
  const { fetchFn, chamadas } = criarFetchMock();
  const res = await conferirBaseLivre({ fetch: fetchFn, token: TOKEN_SECRETO });
  assertEquals(res, {
    livre: true,
    motivo: "BASE_LIVRE",
    tagsPublicando: [],
    runsAtivos: [],
  });
  assert(
    chamadas.some((c) =>
      c.url.includes(
        `/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-`,
      ),
    ),
  );
  for (const s of STATUS_QUE_TRAVAM) {
    assert(
      chamadas.some((c) =>
        c.url.includes(
          `/repos/${REPO_PADRAO}/actions/workflows/frota.yml/runs?status=${s}`,
        ),
      ),
      `deve consultar status ${s}`,
    );
  }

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

Deno.test("cada status em STATUS_QUE_TRAVAM em frota.yml trava com PUBLICACAO_EM_CURSO e exit 1", async () => {
  for (const status of STATUS_QUE_TRAVAM) {
    const { fetchFn } = criarFetchMock({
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
    const body = JSON.parse(cap.out.join("\n"));
    assertEquals(body.livre, false);
    assertEquals(body.motivo, "PUBLICACAO_EM_CURSO");
    assertEquals(body.runsAtivos.length, 1);
    assertEquals(body.runsAtivos[0].id, 9001);
    assertEquals(body.runsAtivos[0].status, status);
  }
});

Deno.test("run completed devolvido pela API é ignorado e base continua livre (exit 0)", async () => {
  const { fetchFn } = criarFetchMock({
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

Deno.test("falha HTTP 500/403/JSON quebrado/timeout nas tags -> ERRO_CONSULTA, exit 2 e zero vazamento de token", async () => {
  const cenarios = [
    {
      nome: "HTTP 500 com token na mensagem",
      tags: () =>
        respostaJson(
          {
            message: `Erro interno usando ${TOKEN_SECRETO} Bearer ${TOKEN_SECRETO}`,
          },
          { status: 500 },
        ),
    },
    {
      nome: "HTTP 403 forbidden",
      tags: () => respostaJson({ message: "Forbidden" }, { status: 403 }),
    },
    {
      nome: "JSON quebrado",
      tags: () => respostaTexto("{invalido", { status: 200 }),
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
              new DOMException(`Abortado com ${TOKEN_SECRETO}`, "AbortError"),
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
      env: { GH_TOKEN: TOKEN_SECRETO },
      executarGh: null,
      io: cap.io,
    });
    assertEquals(exit, 2, `${c.nome} deve sair com 2`);
    const saidaTotal = `${cap.out.join("\n")}\n${cap.err.join("\n")}`;
    assert(
      !saidaTotal.includes(TOKEN_SECRETO),
      `${c.nome}: não pode vazar token`,
    );
    const body = JSON.parse(cap.out.join("\n"));
    assertEquals(body.livre, false, c.nome);
    assertEquals(body.motivo, "ERRO_CONSULTA", c.nome);
    assert(typeof body.erro === "string" && body.erro.length > 0, c.nome);
  }
});

Deno.test("falha HTTP 500/403/JSON quebrado/timeout nos runs -> ERRO_CONSULTA, exit 2 e zero vazamento de token", async () => {
  const cenarios = [
    {
      nome: "HTTP 500 nos runs",
      handler: () => respostaTexto(`boom ${TOKEN_SECRETO}`, { status: 500 }),
    },
    {
      nome: "HTTP 403 nos runs",
      handler: () =>
        respostaJson({ message: "API rate limit exceeded" }, { status: 403 }),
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
      runsPorStatus: { queued: c.handler },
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
    runsPorStatus: {
      queued: () => respostaJson({ total_count: 5, workflow_runs: [] }),
    },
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

Deno.test("deduplica runs ativos pelo id entre consultas de status", async () => {
  const runDuplicado = {
    id: 5555,
    status: "in_progress",
    head_sha: "e".repeat(40),
  };
  const { fetchFn } = criarFetchMock({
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

// -------------------------------------------------- validação estrita --repo

Deno.test("parseArgs e conferirBaseLivre rejeitam --repo inválido e path traversal (exit 2)", async () => {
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

  assertEquals(parseArgs(["--repo", "org_1/repo.2-x", "--json"]), {
    repo: "org_1/repo.2-x",
    json: true,
    timeoutMs: 15_000,
    ajuda: false,
  });
});

// --------------------------------------------------------- fallback gh api

Deno.test("fallback via executarGh funciona quando token não está no env e falha fechado em erro", async () => {
  const chamadasGh = [];
  const executarGh = async (caminho) => {
    chamadasGh.push(caminho);
    if (caminho.includes("/git/matching-refs/tags/frota-publicando-")) {
      return [{ ref: `refs/tags/${PREFIXO_TAG_PUBLICANDO}${SHA12}` }];
    }
    return { total_count: 0, workflow_runs: [] };
  };
  const cap = criarCapturaIo();
  const exit = await main(["--json"], {
    env: {},
    executarGh,
    io: cap.io,
  });
  assertEquals(exit, 1);
  assert(chamadasGh.length >= 1);
  const body = JSON.parse(cap.out.join("\n"));
  assertEquals(body.motivo, "PUBLICACAO_EM_CURSO");
  assertEquals(body.tagsPublicando, [`${PREFIXO_TAG_PUBLICANDO}${SHA12}`]);

  const capErro = criarCapturaIo();
  const exitErro = await main(["--json"], {
    env: {},
    executarGh: async () => {
      throw new Error("gh: not logged in");
    },
    io: capErro.io,
  });
  assertEquals(exitErro, 2);
  const bodyErro = JSON.parse(capErro.out.join("\n"));
  assertEquals(bodyErro.livre, false);
  assertEquals(bodyErro.motivo, "ERRO_CONSULTA");
});

Deno.test("paginação de tags via Link rel=next e bloqueio de Link fora do endpoint", async () => {
  const { fetchFn: fetchPaginado } = criarFetchMock({
    tags: (url) => {
      if (!url.includes("page=2")) {
        return respostaJson([], {
          headers: {
            link: `<https://api.github.com/repos/${REPO_PADRAO}/git/matching-refs/tags/frota-publicando-?page=2>; rel="next"`,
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

  const { fetchFn: fetchHostil } = criarFetchMock({
    tags: () =>
      respostaJson([], {
        headers: {
          link: '<https://evil.example.com/steal>; rel="next"',
        },
      }),
  });
  const resHostil = await conferirBaseLivre({
    fetch: fetchHostil,
    token: TOKEN_SECRETO,
  });
  assertEquals(resHostil.livre, false);
  assertEquals(resHostil.motivo, "ERRO_CONSULTA");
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
