// @ts-nocheck
/**
 * Lote T43-A — blindagens de risco alto na edge `credenciais-email`:
 *   - T43-01: `lerJsonLimitado(req, 32 * 1024)` (413 quando grande, inclusive
 *     chunked sem Content-Length) + validação de objeto plano ANTES de
 *     `conferirDono` (400 para [], null, 123, etc.).
 *   - T43-04: `comTempoLimite` (4 s) em todas as chamadas PostgREST
 *     (`lerDonoDaLoja`, `lerRegistroEmail`, `lerSaudeDoEnvio`,
 *     `gravarSaudeDoEnvio`, `gravarRegistroEmail`, `gravarResultadoDoTesteEmail`,
 *     `removerRegistroEmail`) sem vazamento de timers.
 *   - T43-06: `createClient(...)` dentro de `try/catch` devolvendo 503 com CORS.
 *
 * Nenhuma rede real; senhas e chaves são fixtures falsas legíveis.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "https://deno.land/std@0.177.0/testing/time.ts";
import {
  CHAVE_SETTINGS_EMAIL,
  CHAVE_SETTINGS_SAUDE,
} from "../_shared/email-da-loja.ts";
import {
  bancoFalso,
  capturandoLogs,
  CHAVE_CIFRA_TESTE,
  env,
  registroCifrado,
} from "../_shared/email-da-loja_fixtures.ts";
import { handler } from "./index.ts";

const COFRE = { MP_CHAVES_ENCRYPTION_KEY: CHAVE_CIFRA_TESTE };
const T0 = Date.parse("2026-12-03T12:00:00.000Z");
const SALVAR_BOM = {
  acao: "salvar",
  usuario: "nova.loja@gmail.com",
  senha: "abcdefghijklmnop",
};

function reqJson(corpo: unknown, headersExtra: Record<string, string> = {}): Request {
  return new Request("http://local/credenciais-email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer jwt-admin-t43a",
      ...headersExtra,
    },
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });
}

function exigirCorsEJson(resp: Response, rotulo: string) {
  assertEquals(resp.headers.get("Access-Control-Allow-Origin"), "*", rotulo);
  assertStringIncludes(
    (resp.headers.get("Access-Control-Allow-Headers") ?? "").toLowerCase(),
    "authorization",
    rotulo,
  );
  assertEquals(resp.headers.get("Content-Type"), "application/json", rotulo);
}

// ── T43-01: limite de 32 KiB + objeto plano ANTES de conferirDono ───────────

Deno.test("T43-01: corpo > 32 KiB por Content-Length ou stream chunked devolve 413 com CORS antes de conferirDono e sem tocar banco", async () => {
  let chamadasDono = 0;
  const supabaseIntocavel = new Proxy(
    {},
    {
      get() {
        throw new Error("não pode tocar banco com corpo > 32 KiB");
      },
    },
  );

  // 1) Content-Length declarado acima de 32 KiB
  const grande = JSON.stringify({ acao: "salvar", preenchimento: "x".repeat(33 * 1024) });
  const rCl = await handler(
    new Request("http://local/credenciais-email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(new TextEncoder().encode(grande).byteLength),
        Authorization: "Bearer jwt-admin-t43a",
      },
      body: grande,
    }),
    {
      supabase: supabaseIntocavel,
      adminAtual: async () => "uid-admin",
      donoAtual: async () => {
        chamadasDono++;
        return "uid-outro";
      },
      env: env(COFRE),
    },
  );
  assertEquals(rCl.status, 413);
  exigirCorsEJson(rCl, "413 content-length");
  assertEquals(chamadasDono, 0);

  // 2) Stream chunked sem Content-Length: interrompido logo após passar de 32 KiB
  let chunksLidos = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksLidos++;
      if (chunksLidos > 20) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(8 * 1024).fill(97));
    },
  });
  const rChunked = await handler(
    new Request("http://local/credenciais-email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt-admin-t43a",
      },
      body: stream,
    }),
    {
      supabase: supabaseIntocavel,
      adminAtual: async () => "uid-admin",
      donoAtual: async () => {
        chamadasDono++;
        return "uid-outro";
      },
      env: env(COFRE),
    },
  );
  assertEquals(rChunked.status, 413);
  exigirCorsEJson(rChunked, "413 chunked");
  assert(chunksLidos <= 6, `stream deveria ter sido cancelado cedo, leu ${chunksLidos} chunks`);
  assertEquals(chamadasDono, 0);

  // 3) Borda exata: 32_768 bytes passa na leitura de tamanho
  const base = '{"acao":"status","pad":"';
  const sufixo = '"}';
  const exatamente32k = `${base}${"a".repeat(32 * 1024 - base.length - sufixo.length)}${sufixo}`;
  assertEquals(new TextEncoder().encode(exatamente32k).byteLength, 32 * 1024);
  const rExato = await handler(reqJson(exatamente32k), {
    supabase: bancoFalso(),
    adminAtual: async () => "uid-admin",
    donoAtual: async () => null,
    env: env(COFRE),
  });
  assertEquals(rExato.status, 200);
});

Deno.test("T43-01: corpos não-objeto ([], null, 123, true, string) devolvem 400 ANTES de conferirDono mesmo para admin nomeado", async () => {
  const naoObjetos = ["[]", "[1,2]", "null", "123", "0", "true", "false", '"status"'];
  for (const cru of naoObjetos) {
    let chamadasDono = 0;
    const supabaseIntocavel = new Proxy(
      {},
      {
        get() {
          throw new Error(`não pode tocar banco para corpo ${cru}`);
        },
      },
    );
    const resp = await handler(reqJson(cru), {
      supabase: supabaseIntocavel,
      adminAtual: async () => "uid-nomeado",
      donoAtual: async () => {
        chamadasDono++;
        return "uid-dono";
      },
      env: env(COFRE),
    });
    assertEquals(resp.status, 400, cru);
    exigirCorsEJson(resp, cru);
    assertEquals(await resp.json(), { erro: "Corpo inválido: esperado JSON." }, cru);
    assertEquals(chamadasDono, 0, `${cru}: não pode consultar dono`);
  }
});

// ── T43-04: comTempoLimite nas 7 chamadas PostgREST ─────────────────────────

function bancoPenduravel(config: {
  registro?: unknown;
  saude?: unknown;
  pendurarDono?: boolean;
  pendurarLeituraChave?: string;
  pendurarEscritaChave?: string;
  pendurarUpdateChave?: string;
  pendurarDeleteChave?: string;
} = {}) {
  const base = bancoFalso({
    registro: config.registro as any,
    saude: config.saude as any,
  });
  const fromOriginal = base.from.bind(base);
  base.from = (tabela: string) => {
    if (tabela === "dono_da_loja") {
      return {
        select() {
          if (config.pendurarDono) return new Promise(() => {});
          return Promise.resolve({ data: [{ user_id: "uid-admin" }], error: null });
        },
      };
    }
    const orig = fromOriginal(tabela);
    return {
      ...orig,
      select(colunas: string) {
        const q = orig.select(colunas);
        return {
          eq(coluna: string, valor: string) {
            const q2 = q.eq(coluna, valor);
            return {
              maybeSingle() {
                if (config.pendurarLeituraChave === valor) return new Promise(() => {});
                return q2.maybeSingle();
              },
            };
          },
        };
      },
      upsert(linha: { key: string; value: string }, opcoes: unknown) {
        if (config.pendurarEscritaChave === linha.key) return new Promise(() => {});
        return orig.upsert(linha, opcoes);
      },
      update(linha: { value: string }) {
        const filtros = new Map<string, string>();
        const consulta = {
          eq(coluna: string, valor: string) {
            filtros.set(coluna, valor);
            return consulta;
          },
          select() {
            return consulta;
          },
          maybeSingle() {
            const chave = filtros.get("key");
            if (config.pendurarUpdateChave === chave) return new Promise(() => {});
            const atual = base.estado.valores.get(chave);
            if (atual === undefined || atual !== filtros.get("value")) {
              return Promise.resolve({ data: null, error: null });
            }
            base.estado.valores.set(chave, linha.value);
            return Promise.resolve({ data: { key: chave }, error: null });
          },
        };
        return consulta;
      },
      delete() {
        const d = orig.delete();
        return {
          eq(coluna: string, valor: string) {
            if (config.pendurarDeleteChave === valor) return new Promise(() => {});
            return d.eq(coluna, valor);
          },
        };
      },
    };
  };
  return base;
}

Deno.test("T43-04: lerDonoDaLoja pendurado -> cortado em 503 falha-fechada sem chamar Google", async () => {
  const banco = bancoPenduravel({ pendurarDono: true });
  let chamouVerificar = false;
  let resp!: Response;
  await capturandoLogs(async () => {
    resp = await handler(reqJson(SALVAR_BOM), {
      supabase: banco,
      adminAtual: async () => "uid-admin",
      env: env(COFRE),
      agora: () => T0,
      tempoDoBancoMs: 20,
      verificarRemetente: async () => {
        chamouVerificar = true;
      },
    });
  });
  assertEquals(resp.status, 503);
  assertEquals(chamouVerificar, false);
});

Deno.test("T43-04: lerRegistroEmail pendurado em status e testar -> cortado em 500 com log tempo_esgotado", async () => {
  for (const acao of ["status", "testar"] as const) {
    const banco = bancoPenduravel({ pendurarLeituraChave: CHAVE_SETTINGS_EMAIL });
    let resp!: Response;
    const logs = await capturandoLogs(async () => {
      resp = await handler(reqJson({ acao }), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
        tempoDoBancoMs: 20,
      });
    });
    assertEquals(resp.status, 500, acao);
    exigirCorsEJson(resp, acao);
    assertStringIncludes(logs, "tempo_esgotado", acao);
  }
});

Deno.test("T43-04: lerSaudeDoEnvio pendurado em status (fail-open 200 saude=null) e em reservarTentativa (500 sem falar com Google)", async () => {
  // 1) status -> 200 com saude null
  {
    const banco = bancoPenduravel({
      registro: await registroCifrado(),
      pendurarLeituraChave: CHAVE_SETTINGS_SAUDE,
    });
    const resp = await handler(reqJson({ acao: "status" }), {
      supabase: banco,
      adminAtual: async () => "uid-admin",
      donoAtual: async () => null,
      env: env(COFRE),
      agora: () => T0,
      tempoDoBancoMs: 20,
    });
    assertEquals(resp.status, 200);
    assertEquals((await resp.json()).saude, null);
  }

  // 2) salvar (reservarTentativa) -> 500 e não chama Google
  {
    const banco = bancoPenduravel({ pendurarLeituraChave: CHAVE_SETTINGS_SAUDE });
    let chamouGoogle = false;
    let resp!: Response;
    await capturandoLogs(async () => {
      resp = await handler(reqJson(SALVAR_BOM), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
        tempoDoBancoMs: 20,
        verificarRemetente: async () => {
          chamouGoogle = true;
        },
      });
    });
    assertEquals(resp.status, 500);
    assertEquals(chamouGoogle, false);
  }
});

Deno.test("T43-04: gravarSaudeDoEnvio, gravarRegistroEmail, gravarResultadoDoTesteEmail e removerRegistroEmail pendurados são cortados sem leak", async () => {
  // 1) gravarSaudeDoEnvio pendurado na reserva -> 500 e não chama Google
  {
    const banco = bancoPenduravel({ pendurarEscritaChave: CHAVE_SETTINGS_SAUDE });
    let chamouGoogle = false;
    let resp!: Response;
    await capturandoLogs(async () => {
      resp = await handler(reqJson(SALVAR_BOM), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
        tempoDoBancoMs: 20,
        verificarRemetente: async () => {
          chamouGoogle = true;
        },
      });
    });
    assertEquals(resp.status, 500);
    assertEquals(chamouGoogle, false);
  }

  // 2) gravarRegistroEmail pendurado no salvar -> 500
  {
    const banco = bancoPenduravel({ pendurarEscritaChave: CHAVE_SETTINGS_EMAIL });
    let resp!: Response;
    await capturandoLogs(async () => {
      resp = await handler(reqJson(SALVAR_BOM), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
        tempoDoBancoMs: 20,
        verificarRemetente: async () => {},
      });
    });
    assertEquals(resp.status, 500);
  }

  // 3) gravarResultadoDoTesteEmail pendurado no testar -> 500
  {
    const banco = bancoPenduravel({
      registro: await registroCifrado(),
      pendurarUpdateChave: CHAVE_SETTINGS_EMAIL,
    });
    let resp!: Response;
    await capturandoLogs(async () => {
      resp = await handler(reqJson({ acao: "testar" }), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
        tempoDoBancoMs: 20,
        enviarEmail: async () => ({ origem: "painel" }),
      });
    });
    assertEquals(resp.status, 500);
  }

  // 4) removerRegistroEmail pendurado no remover -> 500
  {
    const banco = bancoPenduravel({
      registro: await registroCifrado(),
      pendurarDeleteChave: CHAVE_SETTINGS_EMAIL,
    });
    let resp!: Response;
    await capturandoLogs(async () => {
      resp = await handler(reqJson({ acao: "remover" }), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
        tempoDoBancoMs: 20,
      });
    });
    assertEquals(resp.status, 500);
  }
});

Deno.test("T43-04: sem tempoDoBancoMs injetado o corte PostgREST padrão é em 4_000 ms (relógio falso)", async () => {
  const tempo = new FakeTime();
  try {
    const banco = bancoPenduravel({ pendurarDeleteChave: CHAVE_SETTINGS_EMAIL });
    let resposta: Response | null = null;
    const origErr = console.error;
    console.error = () => {};
    try {
      handler(reqJson({ acao: "remover" }), {
        supabase: banco,
        adminAtual: async () => "uid-admin",
        donoAtual: async () => null,
        env: env(COFRE),
        agora: () => T0,
      }).then((r) => {
        resposta = r;
      });
      await tempo.tickAsync(3_999);
      for (let i = 0; i < 20; i++) await Promise.resolve();
      assertEquals(resposta, null, "aos 3.999 ms ainda aguarda o banco");
      await tempo.tickAsync(1);
      for (let i = 0; i < 20; i++) await Promise.resolve();
      assert(resposta !== null, "aos 4.000 ms corta o banco pendurado");
      assertEquals(resposta.status, 500);
    } finally {
      console.error = origErr;
    }
  } finally {
    tempo.restore();
  }
});

// ── T43-06: createClient dentro de try/catch devolvendo 503 com CORS ────────

Deno.test("T43-06: falha ao criar client do Supabase devolve 503 com CORS e log sanitizado", async () => {
  const chaves = [
    "SUPABASE_URL",
    "SUPABASE_SECRET_KEYS",
    "SUPABASE_SERVICE_ROLE_KEY",
  ];
  const anteriores = chaves.map((k) => [k, Deno.env.get(k)] as const);
  for (const k of chaves) Deno.env.delete(k);
  try {
    let resp!: Response;
    const logs = await capturandoLogs(async () => {
      resp = await handler(reqJson({ acao: "status" }), {
        adminAtual: async () => "uid-admin",
        env: env(COFRE),
      });
    });
    assertEquals(resp.status, 503);
    exigirCorsEJson(resp, "createClient 503");
    const corpo = await resp.json();
    assert(typeof corpo.erro === "string" && corpo.erro.length > 0);
    assertStringIncludes(logs, "[credenciais-email]");
    assertEquals(logs.includes("supabaseUrl is required"), false);
  } finally {
    for (const [k, v] of anteriores) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
});

// ── T43-A bordas extras: auth pré-corpo, timeout+abort na porta de admin e log fechado ──

Deno.test("T43-01 borda: sem admin (sem Authorization), corpo > 32 KiB devolve 401 com CORS ANTES de ler req.body", async () => {
  const supabaseIntocavel = new Proxy(
    {},
    {
      get() {
        throw new Error("não pode tocar banco sem admin");
      },
    },
  );
  let leuStream = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        leuStream = true;
        controller.enqueue(new Uint8Array(64 * 1024).fill(97));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const req = new Request("http://local/credenciais-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: stream,
  });
  const resp = await handler(req, {
    supabase: supabaseIntocavel,
    donoAtual: () => Promise.reject(new Error("não pode consultar dono")),
    env: env(COFRE),
  });
  assertEquals(resp.status, 401);
  exigirCorsEJson(resp, "sem Authorization");
  assertEquals(req.bodyUsed, false, "não pode consumir req.body antes da porta de admin");
  assertEquals(leuStream, false, "não pode ler stream antes da porta de admin");
  await req.body?.cancel().catch(() => {});
});

Deno.test("T43-04 borda: porta de admin pendurada (Auth) aborta fetch, devolve 503 com CORS e log tempo_esgotado sem ler req.body", async () => {
  const envAntes = [
    ["SUPABASE_URL", Deno.env.get("SUPABASE_URL")],
    ["SUPABASE_PUBLISHABLE_KEYS", Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")],
    ["SUPABASE_SECRET_KEYS", Deno.env.get("SUPABASE_SECRET_KEYS")],
  ] as const;
  Deno.env.set("SUPABASE_URL", "https://supa-fake.local");
  Deno.env.set("SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-fake" }));
  Deno.env.set("SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-fake" }));

  let abortouFetch = false;
  const fetchPendurado: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        abortouFetch = true;
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    });

  const req = reqJson(SALVAR_BOM);
  let teto: ReturnType<typeof setTimeout> | undefined;
  try {
    let resp!: Response;
    const logs = await capturandoLogs(async () => {
      resp = await Promise.race([
        handler(req, {
          fetchImpl: fetchPendurado,
          tempoDoBancoMs: 25,
          env: env(COFRE),
        }),
        new Promise<never>((_, rejeitar) => {
          teto = setTimeout(
            () => rejeitar(new Error("porta de admin pendurada não foi cortada no prazo")),
            500,
          );
        }),
      ]).finally(() => clearTimeout(teto));
    });
    assertEquals(resp.status, 503);
    exigirCorsEJson(resp, "adminAtual timeout 503");
    assertEquals(abortouFetch, true, "timeout na porta de admin deve abortar o fetch do Auth");
    assertEquals(req.bodyUsed, false, "timeout na porta de admin não pode consumir req.body");
    assertStringIncludes(logs, "tempo_esgotado");
  } finally {
    clearTimeout(teto);
    for (const [k, v] of envAntes) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
});

Deno.test("T43-05 borda: erro com prefixo storage_ arbitrário no catch geral loga 'inesperada' sem vazar texto", async () => {
  let resp!: Response;
  const logs = await capturandoLogs(async () => {
    resp = await handler(reqJson({ acao: "remover" }), {
      supabase: {
        from() {
          return {
            delete() {
              return {
                eq() {
                  return Promise.reject(new Error("storage_SENHA_SECRETA_NAO_VAZA"));
                },
              };
            },
          };
        },
      },
      adminAtual: async () => "uid-admin",
      donoAtual: async () => null,
      env: env(COFRE),
    });
  });
  assertEquals(resp.status, 500);
  exigirCorsEJson(resp, "storage arbitrario");
  assertStringIncludes(logs, "(inesperada)");
  assertEquals(logs.includes("storage_SENHA_SECRETA_NAO_VAZA"), false);
});
