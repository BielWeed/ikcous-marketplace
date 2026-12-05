// @ts-nocheck
/**
 * Lote T43-A — blindagens de risco alto na edge `credenciais-mercado-pago`:
 *   - T43-01: teto explícito de comprimento (<= 1024 chars) em accessToken e
 *     webhookSecret (além do limite de 32 KiB e auth pré-corpo em
 *     index_corpo_nao_objeto_test.ts).
 *   - T43-04: orçamento compartilhado único (14 s) no `salvar` +
 *     `testarConfirmandoARecusa` em `recusaDaTrocaDeConta` (falha-fechada 409
 *     em 401/403 espúrio ou orçamento insuficiente) + `comTempoLimite` (4 s)
 *     em todas as chamadas DB/RPC sem vazamento de timers.
 *   - T43-05: sanitização fechada (`codigoSeguroDoErro`) em todos os
 *     `console.error`, impedindo vazamento de `err.message`/payloads brutos.
 *   - T43-06: `createClient(...)` dentro de `try/catch` devolvendo 503 com CORS.
 *
 * Nenhuma rede real; chaves e tokens são fixtures falsas legíveis.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "https://deno.land/std@0.177.0/testing/time.ts";

const URL_SUPA_TESTE = "https://supa-fake.local";
const ID_ADMIN = "admin-t43a-fixture";
const PUBLIC_KEY = "APP_USR-11111111-1111-4111-8111-111111111111";
const TOKEN_PF = "APP_USR-token-fixture-pf-1111";
const TOKEN_PJ = "APP_USR-token-fixture-pj-2222";
const WEBHOOK = "segredo-notificacoes-t43a-7777";
const CHAVE_CIFRA = btoa(
  String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 11) % 256)),
);

const CONTA_PF = { id: 111111, nickname: "LOJAPF", tags: ["normal"], site_id: "MLB" };
const CONTA_PJ = { id: 222222, nickname: "LOJAPJ", tags: ["normal"], site_id: "MLB" };
const PEDIDOS_ABERTOS = [
  { order_id: "pedido-t43a-1", gateway_payment_id: "ORD01T43AFIXTURE1" },
];

const fetchNativo = globalThis.fetch;
const fetchAdminFalso: typeof fetch = (input) => {
  const url = String(input instanceof Request ? input.url : input);
  const resp = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  if (url.includes("/auth/v1/user")) {
    return Promise.resolve(
      resp({
        id: ID_ADMIN,
        email: "admin@teste.local",
        aud: "authenticated",
        role: "authenticated",
        app_metadata: { provider: "email", role: "admin" },
      }),
    );
  }
  if (url.includes("/rest/v1/profiles")) {
    return Promise.resolve(resp({ id: ID_ADMIN, role: "admin" }));
  }
  return Promise.resolve(new Response(JSON.stringify({ message: "fora" }), { status: 404 }));
};

globalThis.fetch = fetchAdminFalso;
const { handler } = await (async () => {
  try {
    return await import("./index.ts");
  } finally {
    globalThis.fetch = fetchNativo;
  }
})();

async function comAmbiente<T>(
  extra: Record<string, string | undefined>,
  fn: () => Promise<T>,
): Promise<T> {
  const padrao: Record<string, string | undefined> = {
    SUPABASE_URL: URL_SUPA_TESTE,
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "anon-fixture" }),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "service-fixture" }),
    MP_CHAVES_ENCRYPTION_KEY: CHAVE_CIFRA,
    MP_SANDBOX_PAYER_EMAIL: "",
    ...extra,
  };
  const anteriores = Object.keys(padrao).map((k) => [k, Deno.env.get(k)] as const);
  for (const [k, v] of Object.entries(padrao)) {
    if (v === undefined) Deno.env.delete(k);
    else Deno.env.set(k, v);
  }
  const fetchAnterior = globalThis.fetch;
  globalThis.fetch = fetchAdminFalso;
  try {
    return await fn();
  } finally {
    globalThis.fetch = fetchAnterior;
    for (const [k, v] of anteriores) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

async function capturandoConsole<T>(
  fn: () => Promise<T>,
): Promise<{ resultado: T; erros: string[]; avisos: string[]; tudo: string }> {
  const erros: string[] = [];
  const avisos: string[] = [];
  const outros: string[] = [];
  const orig = {
    error: console.error,
    warn: console.warn,
    log: console.log,
    info: console.info,
  };
  const fmt = (args: unknown[]) =>
    args.map((a) => (typeof a === "string" ? a : String(a))).join(" ");
  console.error = (...a: unknown[]) => void erros.push(fmt(a));
  console.warn = (...a: unknown[]) => void avisos.push(fmt(a));
  console.log = (...a: unknown[]) => void outros.push(fmt(a));
  console.info = (...a: unknown[]) => void outros.push(fmt(a));
  try {
    const resultado = await fn();
    return {
      resultado,
      erros,
      avisos,
      tudo: [...erros, ...avisos, ...outros].join("\n"),
    };
  } finally {
    Object.assign(console, orig);
  }
}

function criarBanco(opcoes: {
  pendurarLeituraRegistro?: boolean;
  pendurarUpsert?: boolean;
  pendurarLeituraFicha?: boolean;
  pendurarEscritaFicha?: boolean;
  pendurarReversaoFicha?: boolean;
  pendurarFila?: boolean;
  pendurarDono?: boolean;
  fila?: { data: unknown; error: unknown };
  erroUpsert?: { code?: string; message: string } | null;
  erroEscritaFicha?: { code?: string; message: string } | null;
  erroLeituraRegistro?: { code?: string; message: string } | null;
  onFila?: () => void;
} = {}) {
  const estado = {
    valor: null as string | null,
    loja: { pagamento_online: false, mp_public_key: null as string | null },
    upserts: [] as unknown[],
    updatesLoja: [] as unknown[],
    escritasFicha: 0,
    falhaUpsertNaProxima: false,
    pendurarUpsertAgora: opcoes.pendurarUpsert ?? false,
    pendurarEscritaFichaAgora: opcoes.pendurarEscritaFicha ?? false,
    pendurarReversaoFichaAgora: opcoes.pendurarReversaoFicha ?? false,
    pendurarLeituraRegistroAgora: opcoes.pendurarLeituraRegistro ?? false,
    pendurarLeituraFichaAgora: opcoes.pendurarLeituraFicha ?? false,
    pendurarFilaAgora: opcoes.pendurarFila ?? false,
    pendurarDonoAgora: opcoes.pendurarDono ?? false,
    fila: opcoes.fila ?? { data: [], error: null },
    erroUpsert: opcoes.erroUpsert ?? null,
    erroEscritaFicha: opcoes.erroEscritaFicha ?? null,
    erroLeituraRegistro: opcoes.erroLeituraRegistro ?? null,
  };

  const appSettings = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    maybeSingle() {
      if (estado.pendurarLeituraRegistroAgora) return new Promise(() => {});
      if (estado.erroLeituraRegistro) {
        return Promise.resolve({ data: null, error: estado.erroLeituraRegistro });
      }
      return Promise.resolve({
        data: estado.valor === null ? null : { value: estado.valor },
        error: null,
      });
    },
    upsert(linha: { value: string }) {
      if (estado.pendurarUpsertAgora) return new Promise(() => {});
      if (estado.falhaUpsertNaProxima || estado.erroUpsert) {
        return Promise.resolve({
          error: estado.erroUpsert ?? { code: "42501", message: "SEGREDO_UPSERT_BRUTO" },
        });
      }
      estado.upserts.push(linha);
      estado.valor = linha.value;
      return Promise.resolve({ error: null });
    },
  };

  const storeConfig = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    maybeSingle() {
      if (estado.pendurarLeituraFichaAgora) return new Promise(() => {});
      return Promise.resolve({ data: { ...estado.loja }, error: null });
    },
    update(campos: Record<string, unknown>) {
      estado.updatesLoja.push({ ...campos });
      estado.escritasFicha++;
      const numeroEscrita = estado.escritasFicha;
      return {
        eq() {
          return {
            select() {
              if (estado.pendurarEscritaFichaAgora) return new Promise(() => {});
              if (estado.pendurarReversaoFichaAgora && numeroEscrita >= 2) {
                return new Promise(() => {});
              }
              if (estado.erroEscritaFicha) {
                return Promise.resolve({ data: null, error: estado.erroEscritaFicha });
              }
              Object.assign(estado.loja, campos);
              return Promise.resolve({ data: [{ id: 1 }], error: null });
            },
          };
        },
      };
    },
  };

  const donoTabela = {
    select() {
      if (estado.pendurarDonoAgora) return new Promise(() => {});
      return Promise.resolve({ data: [{ user_id: ID_ADMIN }], error: null });
    },
  };

  return {
    estado,
    cliente: {
      from(tabela: string) {
        if (tabela === "app_settings") return appSettings;
        if (tabela === "store_config") return storeConfig;
        if (tabela === "dono_da_loja") return donoTabela;
        throw new Error(`tabela inesperada: ${tabela}`);
      },
      rpc(nome: string) {
        assertEquals(nome, "pagamentos_a_reconciliar");
        opcoes.onFila?.();
        if (estado.pendurarFilaAgora) return new Promise(() => {});
        return Promise.resolve(estado.fila);
      },
    },
  };
}

function requisicao(corpo: unknown): Request {
  return new Request("http://local/credenciais-mercado-pago", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer jwt-admin-t43a",
    },
    body: JSON.stringify(corpo),
  });
}

async function semearLojaPf(banco: ReturnType<typeof criarBanco>) {
  const resp = await handler(
    requisicao({
      acao: "salvar",
      public_key: PUBLIC_KEY,
      access_token: TOKEN_PF,
      webhook_secret: WEBHOOK,
    }),
    {
      supabase: banco.cliente,
      donoAtual: async () => ID_ADMIN,
      esperar: async () => {},
      buscar: async () =>
        new Response(JSON.stringify(CONTA_PF), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    },
  );
  assertEquals(resp.status, 200);
  banco.estado.upserts.length = 0;
  banco.estado.updatesLoja.length = 0;
  banco.estado.escritasFicha = 0;
}

// ── T43-01: teto explícito de comprimento (<= 1024 chars) ────────────────────

Deno.test("T43-01: access_token e webhook_secret > 1024 chars devolvem 400 sem tocar banco nem MP (1024 exatos passa na validação)", async () => {
  await comAmbiente({}, async () => {
    const supabaseIntocavel = new Proxy(
      {},
      {
        get() {
          throw new Error("não pode tocar banco com segredo > 1024 chars");
        },
      },
    );
    let chamadasMp = 0;
    const buscarIntocavel = () => {
      chamadasMp++;
      return Promise.reject(new Error("não pode chamar MP"));
    };

    const token1025 = `APP_USR-${"a".repeat(1025 - "APP_USR-".length)}`;
    assertEquals(token1025.length, 1025);
    const rToken = await handler(
      requisicao({
        acao: "salvar",
        public_key: PUBLIC_KEY,
        access_token: token1025,
      }),
      {
        supabase: supabaseIntocavel,
        donoAtual: async () => ID_ADMIN,
        buscar: buscarIntocavel,
      },
    );
    assertEquals(rToken.status, 400);
    assertEquals(rToken.headers.get("Access-Control-Allow-Origin"), "*");
    assertEquals(chamadasMp, 0);

    const webhook1025 = "w".repeat(1025);
    const rWebhook = await handler(
      requisicao({
        acao: "salvar",
        public_key: PUBLIC_KEY,
        access_token: TOKEN_PF,
        webhook_secret: webhook1025,
      }),
      {
        supabase: supabaseIntocavel,
        donoAtual: async () => ID_ADMIN,
        buscar: buscarIntocavel,
      },
    );
    assertEquals(rWebhook.status, 400);
    assertEquals(rWebhook.headers.get("Access-Control-Allow-Origin"), "*");
    assertEquals(chamadasMp, 0);

    // Borda inclusiva: exatamente 1024 chars nos dois segredos passa.
    const banco = criarBanco();
    const token1024 = `APP_USR-${"a".repeat(1024 - "APP_USR-".length)}`;
    const webhook1024 = "w".repeat(1024);
    assertEquals(token1024.length, 1024);
    assertEquals(webhook1024.length, 1024);
    const rOk = await handler(
      requisicao({
        acao: "salvar",
        public_key: PUBLIC_KEY,
        access_token: token1024,
        webhook_secret: webhook1024,
      }),
      {
        supabase: banco.cliente,
        donoAtual: async () => ID_ADMIN,
        esperar: async () => {},
        buscar: async () =>
          new Response(JSON.stringify(CONTA_PF), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      },
    );
    assertEquals(rOk.status, 200);
  });
});

// ── T43-04: troca de conta usa testarConfirmandoARecusa + orçamento único ───

Deno.test("T43-04: 401/403 espúrio no token antigo (seguido de 200 de outra conta) com fila cheia -> 409 e nada salvo (nunca libera com 1 único 401/403)", async () => {
  await comAmbiente({}, async () => {
    for (const statusEspurio of [401, 403] as const) {
      const banco = criarBanco();
      await semearLojaPf(banco);
      const registroAntes = banco.estado.valor;
      const fichaAntes = { ...banco.estado.loja };
      banco.estado.fila = { data: PEDIDOS_ABERTOS, error: null };

      let consultasAntigo = 0;
      const esperas: number[] = [];
      let agoraMs = 1_000_000;
      const buscar = async (_url: string, init?: RequestInit) => {
        const bearer = String(new Headers(init?.headers).get("Authorization"));
        if (bearer === `Bearer ${TOKEN_PJ}`) {
          agoraMs += 300;
          return new Response(JSON.stringify(CONTA_PJ), { status: 200 });
        }
        assertEquals(bearer, `Bearer ${TOKEN_PF}`);
        consultasAntigo++;
        agoraMs += 300;
        if (consultasAntigo === 1) {
          return new Response(JSON.stringify({ message: "glitch" }), { status: statusEspurio });
        }
        return new Response(JSON.stringify(CONTA_PF), { status: 200 });
      };

      const { resultado: resp } = await capturandoConsole(() =>
        handler(
          requisicao({
            acao: "salvar",
            public_key: PUBLIC_KEY,
            access_token: TOKEN_PJ,
            webhook_secret: WEBHOOK,
          }),
          {
            supabase: banco.cliente,
            donoAtual: async () => ID_ADMIN,
            buscar,
            relogio: () => agoraMs,
            esperar: async (ms: number) => {
              esperas.push(ms);
              agoraMs += ms;
            },
          },
        )
      );

      assertEquals(resp.status, 409, `status espúrio ${statusEspurio} não pode liberar troca`);
      const corpo = await resp.json();
      assertStringIncludes(corpo.erro, "outra conta");
      assertStringIncludes(corpo.erro, "Nada foi salvo.");
      assertEquals(consultasAntigo, 2, "deve confirmar a recusa com segunda chamada");
      assertEquals(esperas, [3000]);
      assertEquals(banco.estado.upserts, []);
      assertEquals(banco.estado.updatesLoja, []);
      assertEquals(banco.estado.valor, registroAntes);
      assertEquals(banco.estado.loja, fichaAntes);
    }
  });
});

Deno.test("T43-04: 401 no token antigo seguido de 500/rede -> semResposta=true -> 409 'incerta' e nada salvo", async () => {
  await comAmbiente({}, async () => {
    const banco = criarBanco();
    await semearLojaPf(banco);
    const registroAntes = banco.estado.valor;
    banco.estado.fila = { data: PEDIDOS_ABERTOS, error: null };

    let consultasAntigo = 0;
    let agoraMs = 1_000_000;
    const buscar = async (_url: string, init?: RequestInit) => {
      const bearer = String(new Headers(init?.headers).get("Authorization"));
      if (bearer === `Bearer ${TOKEN_PJ}`) {
        agoraMs += 200;
        return new Response(JSON.stringify(CONTA_PJ), { status: 200 });
      }
      consultasAntigo++;
      agoraMs += 200;
      if (consultasAntigo === 1) return new Response("{}", { status: 401 });
      return new Response("{}", { status: 500 });
    };

    const { resultado: resp } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PJ,
          webhook_secret: WEBHOOK,
        }),
        {
          supabase: banco.cliente,
          donoAtual: async () => ID_ADMIN,
          buscar,
          relogio: () => agoraMs,
          esperar: async (ms: number) => {
            agoraMs += ms;
          },
        },
      )
    );

    assertEquals(resp.status, 409);
    const corpo = await resp.json();
    assertStringIncludes(corpo.erro, "não consegui confirmar");
    assertStringIncludes(corpo.erro, "Nada foi salvo.");
    assertEquals(consultasAntigo, 2);
    assertEquals(banco.estado.valor, registroAntes);
  });
});

Deno.test("T43-04 orçamento compartilhado: menos de 2_000 ms restantes antes da 1a chamada do token antigo -> 0 chamadas ao token antigo e 409 falha-fechada", async () => {
  await comAmbiente({}, async () => {
    const banco = criarBanco();
    await semearLojaPf(banco);
    const registroAntes = banco.estado.valor;
    banco.estado.fila = { data: PEDIDOS_ABERTOS, error: null };

    let agoraMs = 1_000_000;
    let consultasNovo = 0;
    let consultasAntigo = 0;
    const buscar = async (_url: string, init?: RequestInit) => {
      const bearer = String(new Headers(init?.headers).get("Authorization"));
      if (bearer === `Bearer ${TOKEN_PJ}`) {
        consultasNovo++;
        if (consultasNovo === 1) {
          agoraMs += 6_000;
          return new Response("{}", { status: 401 });
        }
        // Espera consumiu +3_000 ms (9_000 ms) e a 2a tentativa consumiu +3_500 ms (12_500 ms):
        // restam apenas 1_500 ms (< 2_000 ms) do orçamento único de 14_000 ms.
        agoraMs += 3_500;
        return new Response(JSON.stringify(CONTA_PJ), { status: 200 });
      }
      consultasAntigo++;
      return new Response("{}", { status: 401 });
    };

    const { resultado: resp } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PJ,
          webhook_secret: WEBHOOK,
        }),
        {
          supabase: banco.cliente,
          donoAtual: async () => ID_ADMIN,
          buscar,
          relogio: () => agoraMs,
          esperar: async (ms: number) => {
            agoraMs += ms;
          },
        },
      )
    );

    assertEquals(resp.status, 409);
    const corpo = await resp.json();
    assertStringIncludes(corpo.erro, "não consegui confirmar");
    assertStringIncludes(corpo.erro, "Nada foi salvo.");
    assertEquals(consultasNovo, 2);
    assertEquals(consultasAntigo, 0, "sem >= 2_000 ms de orçamento, não chama MP nem libera");
    assertEquals(banco.estado.valor, registroAntes);
    assertEquals(banco.estado.upserts, []);
  });
});

Deno.test("T43-04 orçamento compartilhado: sobra >= 2_000 ms para 1a chamada do token antigo mas insuficiente (< 4_000 ms) para confirmar 1o 401 -> 409 falha-fechada sem 2a chamada", async () => {
  await comAmbiente({}, async () => {
    const banco = criarBanco();
    await semearLojaPf(banco);
    const registroAntes = banco.estado.valor;
    banco.estado.fila = { data: PEDIDOS_ABERTOS, error: null };

    let agoraMs = 1_000_000;
    const prazosAntigo: Array<number | undefined> = [];
    const esperas: number[] = [];
    const buscar = async (_url: string, init?: RequestInit, tempoMs?: number) => {
      const bearer = String(new Headers(init?.headers).get("Authorization"));
      if (bearer === `Bearer ${TOKEN_PJ}`) {
        // Consome 8_500 ms -> restam 5_500 ms para o token antigo.
        agoraMs += 8_500;
        return new Response(JSON.stringify(CONTA_PJ), { status: 200 });
      }
      prazosAntigo.push(tempoMs);
      agoraMs += 500; // restam 5_000 ms; menos 3_000 ms espera = 2_000 ms < 4_000 ms mínimo.
      return new Response("{}", { status: 401 });
    };

    const { resultado: resp } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PJ,
          webhook_secret: WEBHOOK,
        }),
        {
          supabase: banco.cliente,
          donoAtual: async () => ID_ADMIN,
          buscar,
          relogio: () => agoraMs,
          esperar: async (ms: number) => {
            esperas.push(ms);
            agoraMs += ms;
          },
        },
      )
    );

    assertEquals(resp.status, 409);
    const corpo = await resp.json();
    assertStringIncludes(corpo.erro, "não consegui confirmar");
    assertStringIncludes(corpo.erro, "Nada foi salvo.");
    assertEquals(prazosAntigo, [5_500], "1a chamada do token antigo deve respeitar o orçamento restante");
    assertEquals(esperas, [], "não espera à toa quando não cabe a conferência de 4 s");
    assertEquals(banco.estado.valor, registroAntes);
  });
});

Deno.test("T43-04 orçamento compartilhado: token antigo 401 + 401 dentro do orçamento restante libera troca (200) sem ultrapassar 14 s", async () => {
  await comAmbiente({}, async () => {
    let agoraMs = 1_000_000;
    const banco = criarBanco({
      onFila: () => {
        agoraMs += 500;
      },
    });
    await semearLojaPf(banco);
    banco.estado.fila = { data: PEDIDOS_ABERTOS, error: null };

    const inicio = agoraMs;
    const prazosAntigo: Array<number | undefined> = [];
    const buscar = async (_url: string, init?: RequestInit, tempoMs?: number) => {
      const bearer = String(new Headers(init?.headers).get("Authorization"));
      if (bearer === `Bearer ${TOKEN_PJ}`) {
        agoraMs += 1_000;
        return new Response(JSON.stringify(CONTA_PJ), { status: 200 });
      }
      prazosAntigo.push(tempoMs);
      agoraMs += 500;
      return new Response("{}", { status: 401 });
    };

    const { resultado: resp } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PJ,
          webhook_secret: WEBHOOK,
        }),
        {
          supabase: banco.cliente,
          donoAtual: async () => ID_ADMIN,
          buscar,
          relogio: () => agoraMs,
          esperar: async (ms: number) => {
            agoraMs += ms;
          },
        },
      )
    );

    assertEquals(resp.status, 200);
    // 14_000 - 1_000 (novo) - 500 (fila) = 12_500 -> 1a tentativa capped a 7_000;
    // depois 12_500 - 500 (1a) - 3_000 (espera) = 9_000 -> 2a tentativa capped a 8_000.
    assertEquals(prazosAntigo, [7_000, 8_000]);
    assert(agoraMs - inicio <= 14_000, `tempo total estourou 14 s: ${agoraMs - inicio}`);
  });
});

// ── T43-04: comTempoLimite nas chamadas DB/RPC em credenciais-mercado-pago ──

Deno.test("T43-04 DB timeout: pagamentos_a_reconciliar pendurado -> 503 falha-fechada sem gravar nada", async () => {
  await comAmbiente({}, async () => {
    const banco = criarBanco();
    await semearLojaPf(banco);
    const registroAntes = banco.estado.valor;
    banco.estado.pendurarFilaAgora = true;

    const { resultado: resp, erros } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PJ,
          webhook_secret: WEBHOOK,
        }),
        {
          supabase: banco.cliente,
          donoAtual: async () => ID_ADMIN,
          esperar: async () => {},
          tempoLimiteDbMs: 25,
          buscar: async () => new Response(JSON.stringify(CONTA_PJ), { status: 200 }),
        },
      )
    );

    assertEquals(resp.status, 503);
    assertStringIncludes((await resp.json()).erro, "nada foi alterado");
    assertEquals(banco.estado.valor, registroAntes);
    assert(erros.join("\n").includes("tempo_esgotado"), erros.join("\n"));
  });
});

Deno.test("T43-04 DB timeout: lerDonoDaLoja pendurado -> 503 falha-fechada sem tocar registro nem MP", async () => {
  await comAmbiente({}, async () => {
    const banco = criarBanco({ pendurarDono: true });
    let chamouMp = false;
    const { resultado: resp } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PF,
        }),
        {
          supabase: banco.cliente,
          tempoLimiteDbMs: 25,
          buscar: async () => {
            chamouMp = true;
            return new Response(JSON.stringify(CONTA_PF), { status: 200 });
          },
        },
      )
    );

    assertEquals(resp.status, 503);
    assertStringIncludes((await resp.json()).erro, "nada foi alterado");
    assertEquals(chamouMp, false);
  });
});

Deno.test("T43-04 DB timeout: lerRegistroMp, lerFichaDaLoja, escreverNaFichaDaLoja e gravarRegistro pendurados são cortados sem leak", async () => {
  await comAmbiente({}, async () => {
    // 1) lerRegistroMp pendurado em `ler` -> 500 + tempo_esgotado
    {
      const banco = criarBanco({ pendurarLeituraRegistro: true });
      const { resultado: resp, erros } = await capturandoConsole(() =>
        handler(requisicao({ acao: "ler" }), {
          supabase: banco.cliente,
          tempoLimiteDbMs: 20,
        })
      );
      assertEquals(resp.status, 500);
      assertEquals(resp.headers.get("Access-Control-Allow-Origin"), "*");
      assert(erros.join("\n").includes("tempo_esgotado"), erros.join("\n"));
    }

    // 2) lerFichaDaLoja pendurado em `ler` -> 500 + tempo_esgotado
    {
      const banco = criarBanco({ pendurarLeituraFicha: true });
      const { resultado: resp, erros } = await capturandoConsole(() =>
        handler(requisicao({ acao: "ler" }), {
          supabase: banco.cliente,
          tempoLimiteDbMs: 20,
        })
      );
      assertEquals(resp.status, 500);
      assert(erros.join("\n").includes("tempo_esgotado"), erros.join("\n"));
    }

    // 3) escreverNaFichaDaLoja pendurado em `salvar` -> 500 com recado da ficha e nada no registro
    {
      const banco = criarBanco({ pendurarEscritaFicha: true });
      const { resultado: resp, erros } = await capturandoConsole(() =>
        handler(
          requisicao({
            acao: "salvar",
            public_key: PUBLIC_KEY,
            access_token: TOKEN_PF,
            webhook_secret: WEBHOOK,
          }),
          {
            supabase: banco.cliente,
            donoAtual: async () => ID_ADMIN,
            tempoLimiteDbMs: 20,
            buscar: async () => new Response(JSON.stringify(CONTA_PF), { status: 200 }),
          },
        )
      );
      assertEquals(resp.status, 500);
      assertStringIncludes((await resp.json()).erro, "ficha da loja");
      assertEquals(banco.estado.upserts, []);
      assert(erros.join("\n").includes("tempo_esgotado"), erros.join("\n"));
    }

    // 4) gravarRegistro pendurado em `salvar` + reversão da ficha também pendurada -> 500 honesto
    {
      const banco = criarBanco({
        pendurarUpsert: true,
        pendurarReversaoFicha: true,
      });
      const { resultado: resp, erros } = await capturandoConsole(() =>
        handler(
          requisicao({
            acao: "salvar",
            public_key: PUBLIC_KEY,
            access_token: TOKEN_PF,
            webhook_secret: WEBHOOK,
          }),
          {
            supabase: banco.cliente,
            donoAtual: async () => ID_ADMIN,
            tempoLimiteDbMs: 20,
            buscar: async () => new Response(JSON.stringify(CONTA_PF), { status: 200 }),
          },
        )
      );
      assertEquals(resp.status, 500);
      assertStringIncludes((await resp.json()).erro, "devolver a ficha da loja");
      assert(erros.join("\n").includes("tempo_esgotado"), erros.join("\n"));
    }
  });
});

Deno.test("T43-04 DB timeout padrão: sem tempoLimiteDbMs injetado o corte é em 4_000 ms (relógio falso, sem dormir)", async () => {
  const tempo = new FakeTime();
  try {
    await comAmbiente({}, async () => {
      const banco = criarBanco({ pendurarLeituraRegistro: true });
      let resposta: Response | null = null;
      const origErr = console.error;
      console.error = () => {};
      try {
        handler(requisicao({ acao: "ler" }), { supabase: banco.cliente }).then((r) => {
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
    });
  } finally {
    tempo.restore();
  }
});

// ── T43-05: sanitização fechada dos logs de erro ────────────────────────────

Deno.test("T43-05: console.error nunca vaza err.message/payload bruto e sempre registra código seguro", async () => {
  await comAmbiente({}, async () => {
    // 1) Falha na leitura da fila (pagamentos_a_reconciliar) com erro SQL + texto sensível
    {
      const banco = criarBanco();
      await semearLojaPf(banco);
      banco.estado.fila = {
        data: null,
        error: { code: "57014", message: "SEGREDO_RPC_APP_USR_NAO_PODE_VAZAR" },
      };
      const { resultado: resp, tudo } = await capturandoConsole(() =>
        handler(
          requisicao({
            acao: "salvar",
            public_key: PUBLIC_KEY,
            access_token: TOKEN_PJ,
            webhook_secret: WEBHOOK,
          }),
          {
            supabase: banco.cliente,
            donoAtual: async () => ID_ADMIN,
            buscar: async () => new Response(JSON.stringify(CONTA_PJ), { status: 200 }),
          },
        )
      );
      assertEquals(resp.status, 503);
      assertStringIncludes(tudo, "[credenciais-mp] troca de conta:");
      assertStringIncludes(tudo, "57014");
      assertEquals(tudo.includes("SEGREDO_RPC_APP_USR_NAO_PODE_VAZAR"), false);
    }

    // 2) Falha na ficha da loja (salvar) com mensagem sensível
    {
      const banco = criarBanco({
        erroEscritaFicha: { code: "42501", message: "SEGREDO_FICHA_NAO_PODE_VAZAR" },
      });
      const { resultado: resp, tudo } = await capturandoConsole(() =>
        handler(
          requisicao({
            acao: "salvar",
            public_key: PUBLIC_KEY,
            access_token: TOKEN_PF,
            webhook_secret: WEBHOOK,
          }),
          {
            supabase: banco.cliente,
            donoAtual: async () => ID_ADMIN,
            buscar: async () => new Response(JSON.stringify(CONTA_PF), { status: 200 }),
          },
        )
      );
      assertEquals(resp.status, 500);
      assertStringIncludes(tudo, "[credenciais-mp] ficha da loja recusou a Public Key:");
      assertEquals(tudo.includes("SEGREDO_FICHA_NAO_PODE_VAZAR"), false);
    }

    // 3) Falha no gravarRegistro após a ficha gravar com mensagem sensível
    {
      const banco = criarBanco({
        erroUpsert: { code: "42501", message: "SEGREDO_UPSERT_NAO_PODE_VAZAR" },
      });
      const { resultado: resp, tudo } = await capturandoConsole(() =>
        handler(
          requisicao({
            acao: "salvar",
            public_key: PUBLIC_KEY,
            access_token: TOKEN_PF,
            webhook_secret: WEBHOOK,
          }),
          {
            supabase: banco.cliente,
            donoAtual: async () => ID_ADMIN,
            buscar: async () => new Response(JSON.stringify(CONTA_PF), { status: 200 }),
          },
        )
      );
      assertEquals(resp.status, 500);
      assertStringIncludes(tudo, "[credenciais-mp] gravarRegistro falhou");
      assertStringIncludes(tudo, "42501");
      assertEquals(tudo.includes("SEGREDO_UPSERT_NAO_PODE_VAZAR"), false);
    }

    // 4) Catch geral: erro de leitura do registro com mensagem sensível
    {
      const banco = criarBanco({
        erroLeituraRegistro: { code: "PGRST301", message: "SEGREDO_CATCH_GERAL_NAO_PODE_VAZAR" },
      });
      const { resultado: resp, tudo } = await capturandoConsole(() =>
        handler(requisicao({ acao: "ler" }), { supabase: banco.cliente })
      );
      assertEquals(resp.status, 500);
      assertStringIncludes(tudo, "[credenciais-mp] Falha interna:");
      assertEquals(tudo.includes("SEGREDO_CATCH_GERAL_NAO_PODE_VAZAR"), false);
    }
  });
});

// ── T43-06: createClient dentro de try/catch devolvendo 503 com CORS ────────

Deno.test("T43-06: falha ao criar client do Supabase devolve 503 limpo com CORS e log sanitizado", async () => {
  await comAmbiente(
    {
      SUPABASE_URL: "",
      SUPABASE_SECRET_KEYS: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
    },
    async () => {
      const { resultado: resp, tudo } = await capturandoConsole(() =>
        handler(requisicao({ acao: "ler" }), {
          adminAtual: async () => ID_ADMIN,
        })
      );
      assertEquals(resp.status, 503);
      assertEquals(resp.headers.get("Access-Control-Allow-Origin"), "*");
      assertEquals(resp.headers.get("Content-Type"), "application/json");
      const corpo = await resp.json();
      assert(typeof corpo.erro === "string" && corpo.erro.length > 0);
      assertStringIncludes(tudo, "[credenciais-mp]");
      assertEquals(tudo.includes("supabaseUrl is required"), false);
    },
  );
});

// ── T43-A bordas extras: timeout+abort no admin, campos não-string e clock skew ──

Deno.test("T43-04 borda: porta de admin pendurada (Auth) aborta fetch, devolve 503 com CORS e log tempo_esgotado sem ler req.body", async () => {
  await comAmbiente({}, async () => {
    let abortouFetch = false;
    const fetchPendurado: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          abortouFetch = true;
          reject(new DOMException("aborted", "AbortError"));
        }, { once: true });
      });

    const req = requisicao({ acao: "ler" });
    let teto: ReturnType<typeof setTimeout> | undefined;
    const { resultado: resp, tudo } = await capturandoConsole(() =>
      Promise.race([
        handler(req, {
          fetchImpl: fetchPendurado,
          tempoLimiteDbMs: 25,
        }),
        new Promise<never>((_, rejeitar) => {
          teto = setTimeout(
            () => rejeitar(new Error("porta de admin pendurada não foi cortada no prazo")),
            500,
          );
        }),
      ]).finally(() => clearTimeout(teto))
    );
    assertEquals(resp.status, 503);
    assertEquals(resp.headers.get("Access-Control-Allow-Origin"), "*");
    assertEquals(resp.headers.get("Content-Type"), "application/json");
    assertEquals(abortouFetch, true, "timeout na porta de admin deve abortar o fetch do Auth");
    assertEquals(req.bodyUsed, false, "timeout na porta de admin não pode consumir req.body");
    assertStringIncludes(tudo, "tempo_esgotado");
  });
});

Deno.test("T43-01 borda: public_key, access_token ou webhook_secret não-string devolvem 400 sem gravar '[object Object]' nem tocar banco/MP", async () => {
  await comAmbiente({}, async () => {
    const supabaseIntocavel = new Proxy(
      {},
      {
        get() {
          throw new Error("não pode tocar banco com campo não-string");
        },
      },
    );
    const payloads = [
      { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_PF, webhook_secret: { a: 1 } },
      { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_PF, webhook_secret: ["12345678"] },
      { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_PF, webhook_secret: 12345678 },
      { acao: "salvar", public_key: { pk: PUBLIC_KEY }, access_token: TOKEN_PF },
      { acao: "salvar", public_key: PUBLIC_KEY, access_token: [TOKEN_PF] },
    ];
    for (const corpo of payloads) {
      const resp = await handler(requisicao(corpo), {
        supabase: supabaseIntocavel,
        donoAtual: async () => ID_ADMIN,
        buscar: () => Promise.reject(new Error("não pode chamar MP")),
      });
      assertEquals(resp.status, 400, JSON.stringify(corpo));
      assertEquals(resp.headers.get("Access-Control-Allow-Origin"), "*");
    }
  });
});

Deno.test("T43-04 borda: recuo de relógio (clock skew negativo) nunca infla orçamento do salvar acima de 14 s", async () => {
  await comAmbiente({}, async () => {
    const banco = criarBanco();
    await semearLojaPf(banco);
    const registroAntes = banco.estado.valor;
    banco.estado.fila = { data: PEDIDOS_ABERTOS, error: null };

    let agoraMs = 1_000_000;
    let chamadasAntigo = 0;
    const buscar = async (_url: string, init?: RequestInit) => {
      const bearer = String(new Headers(init?.headers).get("Authorization"));
      if (bearer === `Bearer ${TOKEN_PJ}`) {
        // Simula NTP voltando o relógio 10 segundos para trás durante o salvar.
        agoraMs -= 10_000;
        return new Response(JSON.stringify(CONTA_PJ), { status: 200 });
      }
      chamadasAntigo++;
      // 1a chamada do token antigo leva 11 s no relógio: com orçamento capado em 14 s,
      // sobram 3 s (menos 3 s de espera = 0 < 4 s mínimo) -> NÃO pode tentar 2a chamada
      // nem liberar a troca. Sem a guarda de recuo, o orçamento inflava para 24 s.
      agoraMs += 11_000;
      return new Response("{}", { status: 401 });
    };

    const { resultado: resp } = await capturandoConsole(() =>
      handler(
        requisicao({
          acao: "salvar",
          public_key: PUBLIC_KEY,
          access_token: TOKEN_PJ,
          webhook_secret: WEBHOOK,
        }),
        {
          supabase: banco.cliente,
          donoAtual: async () => ID_ADMIN,
          buscar,
          relogio: () => agoraMs,
          esperar: async (ms: number) => {
            agoraMs += ms;
          },
        },
      )
    );

    assertEquals(resp.status, 409, "orçamento inflado por clock skew não pode liberar troca");
    assertEquals(chamadasAntigo, 1, "não pode iniciar 2a tentativa além do orçamento de 14 s");
    assertEquals(banco.estado.valor, registroAntes);
  });
});
