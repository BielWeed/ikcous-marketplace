// @vitest-environment jsdom
//
// Caça "relógio do aparelho errado" (02/12/2026), lacunas reais de `L6-20`:
// 1. Relógio ADIANTADO (>= ~58,5 min à frente do servidor): o GoTrue devolve
//    `expires_at` na hora do SERVIDOR e `expires_in` relativo (3600 s). O
//    `@supabase/auth-js` dá precedência ao `expires_at` do servidor — com o
//    aparelho 2 h adiantado, o token recém-emitido já nasce "vencido" para
//    `Date.now()`, disparando refresh em loop a cada pedido e a cada tick de
//    30 s, e derrubando a sessão localmente (`_removeSession`) em erro
//    não-retryable (ex.: 429) mesmo com o access token ainda válido no servidor.
//    Conserto: normalizar `expires_at` nas respostas 2xx de `/auth/v1/` usando
//    `expires_in` relativo + relógio local capturado ANTES da requisição.
// 2. Edge Functions (`/functions/v1/`, `verify_jwt = true`) sob relógio
//    ATRASADO: quando o JWT vence, o gateway responde `401` com
//    `{"code":401,"message":"Invalid JWT"}` (ou `{"msg":"Invalid JWT"}`), e não
//    `"JWT expired"` como no PostgREST. `fetchQueRenovaTokenVencido` passa a
//    reconhecer esse 401 do gateway exclusivamente em `/functions/v1/`, mantendo
//    todas as guardas (dono `sub`, deduplicação, prazo 15 s, no máximo 1 retry)
//    e preservando o contrato estrito de `/rest/v1/`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const URL_DA_LOJA = "https://exemplo.supabase.co";
const CHAVE_DA_SESSAO = "sb-exemplo-auth-token";
const SEGUNDO = 1_000;
const MINUTO = 60 * SEGUNDO;
const HORA = 60 * MINUTO;
const T0 = Date.parse("2026-12-02T12:00:00.000Z");

function base64url(valor: unknown): string {
  return btoa(JSON.stringify(valor))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function jwt(sub: string, rotulo: string): string {
  return `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ sub, rotulo })}.assinatura`;
}

const TOKEN_A = jwt("u1", "A");
const TOKEN_B = jwt("u2", "B");
const tokenNovo = (n: number) => jwt("u1", `novo-${n}`);

type Pedido = { url: string; bearer: string; corpo: string | null };

const servidor = {
  /** Diferença `horaDoServidor - Date.now()` em ms (negativa = aparelho adiantado). */
  desvioMs: -2 * HORA,
  validade: new Map<string, number>(),
  pedidosRest: [] as Pedido[],
  pedidosEdge: [] as Pedido[],
  logins: 0,
  renovacoes: 0,
  renovarStatus: 200 as 200 | 400 | 429,
  usuarioDaRenovacao: "u1",
  atrasoNoTokenMs: 0,
  tokenNovoJaVencido: false,
  corpoDoErroEdge: { code: 401, message: "Invalid JWT" } as Record<
    string,
    unknown
  >,
  corpoDoErroRest: { code: "PGRST301", message: "JWT expired" } as Record<
    string,
    unknown
  >,
};

function horaDoServidor(): number {
  return Date.now() + servidor.desvioMs;
}

function bearerDe(init: RequestInit | undefined): string {
  const h = new Headers(init?.headers);
  return (h.get("authorization") ?? "").replace(/^Bearer /i, "");
}

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function respostaDeSessao(
  userId: string,
  rotulo: string,
  refreshToken: string,
) {
  const token = jwt(userId, rotulo);
  const vence = servidor.tokenNovoJaVencido
    ? horaDoServidor() - MINUTO
    : horaDoServidor() + HORA;
  servidor.validade.set(token, vence);
  return json({
    access_token: token,
    refresh_token: refreshToken,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(vence / 1000),
    user: {
      id: userId,
      aud: "authenticated",
      app_metadata: {},
      user_metadata: {},
    },
  });
}

async function servidorDeMentira(
  entrada: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = String(entrada instanceof Request ? entrada.url : entrada);
  if (url.includes("/auth/v1/token")) {
    if (servidor.atrasoNoTokenMs > 0) {
      vi.setSystemTime(Date.now() + servidor.atrasoNoTokenMs);
    }
    if (url.includes("grant_type=password")) {
      servidor.logins++;
      return respostaDeSessao("u1", `login-${servidor.logins}`, "rt-login");
    }
    servidor.renovacoes++;
    if (servidor.renovarStatus === 429) {
      return json(
        {
          code: "over_request_rate_limit",
          message: "Request rate limit reached",
        },
        429,
      );
    }
    if (servidor.renovarStatus === 400) {
      return json(
        { code: "refresh_token_not_found", message: "Invalid Refresh Token" },
        400,
      );
    }
    return respostaDeSessao(
      servidor.usuarioDaRenovacao,
      `novo-${servidor.renovacoes}`,
      `rt-novo-${servidor.renovacoes}`,
    );
  }
  if (url.includes("/auth/v1/logout")) {
    return new Response(null, { status: 204 });
  }
  if (url.includes("/auth/v1/user")) {
    return json({ id: "u1", aud: "authenticated" }, 200);
  }
  if (url.includes("/functions/v1/")) {
    const bearer = bearerDe(init);
    servidor.pedidosEdge.push({
      url,
      bearer,
      corpo: typeof init?.body === "string" ? init.body : null,
    });
    const vence = servidor.validade.get(bearer);
    if (vence !== undefined && vence <= horaDoServidor()) {
      return json(servidor.corpoDoErroEdge, 401);
    }
    return json({ ok: true, cobranca: "pix-123" }, 200);
  }
  if (url.includes("/rest/v1/")) {
    const bearer = bearerDe(init);
    servidor.pedidosRest.push({
      url,
      bearer,
      corpo: typeof init?.body === "string" ? init.body : null,
    });
    const vence = servidor.validade.get(bearer);
    if (vence !== undefined && vence <= horaDoServidor()) {
      return json(servidor.corpoDoErroRest, 401);
    }
    return json([{ id: 1 }], 200);
  }
  return json({}, 404);
}

function sessaoGuardada(
  token: string,
  renovacao: string,
  userId: string,
  venceMs: number,
) {
  return JSON.stringify({
    access_token: token,
    refresh_token: renovacao,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(venceMs / 1000),
    user: {
      id: userId,
      aud: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    },
  });
}

describe("supabase.ts — relógio adiantado e Edge Functions 401 Invalid JWT", () => {
  let supabase:
    | Awaited<typeof import("@/lib/supabase")>["supabase"]
    | undefined;

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    servidor.desvioMs = -2 * HORA;
    servidor.validade.clear();
    servidor.pedidosRest = [];
    servidor.pedidosEdge = [];
    servidor.logins = 0;
    servidor.renovacoes = 0;
    servidor.renovarStatus = 200;
    servidor.usuarioDaRenovacao = "u1";
    servidor.atrasoNoTokenMs = 0;
    servidor.tokenNovoJaVencido = false;
    servidor.corpoDoErroEdge = { code: 401, message: "Invalid JWT" };
    servidor.corpoDoErroRest = { code: "PGRST301", message: "JWT expired" };
    vi.stubEnv("VITE_SUPABASE_URL", URL_DA_LOJA);
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
    vi.stubGlobal("fetch", vi.fn(servidorDeMentira));
    vi.stubGlobal(
      "Worker",
      class {
        postMessage() {}
        terminate() {}
        addEventListener() {}
      },
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
  });

  afterEach(async () => {
    await supabase?.auth.dispose();
    supabase = undefined;
    vi.useRealTimers();
    localStorage.clear();
  });

  async function importarCliente() {
    const mod = await import("@/lib/supabase");
    supabase = mod.supabase;
    return mod.supabase;
  }

  describe("relógio do aparelho adiantado (+2 h à frente do servidor)", () => {
    it("login com relógio +2 h adiantado: consultas seguintes NÃO disparam loop de refresh", async () => {
      const cliente = await importarCliente();

      const { data: loginData, error: loginError } =
        await cliente.auth.signInWithPassword({
          email: "cliente@exemplo.com",
          password: "senha-de-teste-valida",
        });

      expect(loginError).toBeNull();
      expect(loginData.session?.access_token).toBe(jwt("u1", "login-1"));
      // expires_at calibrado na régua do aparelho (~T0 + 1 h), não no passado local.
      expect(loginData.session?.expires_at).toBe(
        Math.floor((T0 + HORA) / 1000),
      );
      expect(servidor.renovacoes).toBe(0);

      // Várias leituras de sessão e consultas REST não renovam nada antes do prazo.
      await cliente.auth.getSession();
      const r1 = await cliente.from("produtos").select("id");
      const r2 = await cliente.from("categorias").select("id");
      const r3 = await cliente.from("banners").select("id");

      expect([r1.error, r2.error, r3.error]).toEqual([null, null, null]);
      expect(servidor.renovacoes).toBe(0);
      expect(servidor.pedidosRest.map((p) => p.bearer)).toEqual([
        jwt("u1", "login-1"),
        jwt("u1", "login-1"),
        jwt("u1", "login-1"),
      ]);
    });

    it("auto-refresh tick com relógio +2 h adiantado: 0 renovações em 10 min e 1 renovação perto de 59 min", async () => {
      vi.useFakeTimers({
        now: T0,
        toFake: [
          "Date",
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
        ],
      });
      const cliente = await importarCliente();
      await cliente.auth.signInWithPassword({
        email: "cliente@exemplo.com",
        password: "senha-de-teste-valida",
      });
      await cliente.auth.startAutoRefresh();

      // 20 ticks de 30 s (10 minutos): nenhuma renovação.
      await vi.advanceTimersByTimeAsync(10 * MINUTO);
      expect(servidor.renovacoes).toBe(0);

      // Mais 49 minutos (59 min no total, dentro da margem de 90 s): renova 1 vez.
      await vi.advanceTimersByTimeAsync(49 * MINUTO);
      expect(servidor.renovacoes).toBe(1);

      // Próximos 10 minutos com o token novo calibrado: volta a ficar quieto.
      await vi.advanceTimersByTimeAsync(10 * MINUTO);
      expect(servidor.renovacoes).toBe(1);
    });

    it("sessão antiga no localStorage com expires_at do servidor e relógio +2 h adiantado: renova UMA vez e estabiliza", async () => {
      const venceServidor = horaDoServidor() + HORA;
      servidor.validade.set(TOKEN_A, venceServidor);
      localStorage.setItem(
        CHAVE_DA_SESSAO,
        sessaoGuardada(TOKEN_A, "rt-A", "u1", venceServidor),
      );
      const cliente = await importarCliente();

      // Primeira leitura percebe expires_at antigo, renova 1 vez e recalibra.
      const { data } = await cliente.auth.getSession();
      expect(data.session?.access_token).toBe(tokenNovo(1));
      expect(servidor.renovacoes).toBe(1);

      // Consultas seguintes usam o token calibrado sem renovar de novo.
      await cliente.from("produtos").select("id");
      await cliente.from("produtos").select("id");
      await cliente.from("produtos").select("id");
      expect(servidor.renovacoes).toBe(1);
    });

    it("renovação proativa bate em 429 faltando 30 s com relógio +2 h adiantado: NÃO desloga enquanto o access token ainda vale", async () => {
      const cliente = await importarCliente();
      await cliente.auth.signInWithPassword({
        email: "cliente@exemplo.com",
        password: "senha-de-teste-valida",
      });

      // Avança para 59 min 30 s (dentro de EXPIRY_MARGIN_MS = 90 s, mas access token ainda vivo por 30 s).
      vi.setSystemTime(T0 + 59 * MINUTO + 30 * SEGUNDO);
      servidor.renovarStatus = 429;

      const { data, error } = await cliente.auth.getSession();

      expect(error).toBeNull();
      expect(data.session?.access_token).toBe(jwt("u1", "login-1"));
      expect(localStorage.getItem(CHAVE_DA_SESSAO)).not.toBeNull();
      expect(servidor.renovacoes).toBe(1);
    });

    it("latência de rede de 10 s no /auth/v1/token: usa o relógio ANTES da requisição para nunca superestimar a validade", async () => {
      servidor.atrasoNoTokenMs = 10 * SEGUNDO;
      const cliente = await importarCliente();

      const { data } = await cliente.auth.signInWithPassword({
        email: "cliente@exemplo.com",
        password: "senha-de-teste-valida",
      });

      // T0 (início do pedido) + 3600 s, não T0 + 10 s + 3600 s.
      expect(data.session?.expires_at).toBe(Math.floor((T0 + HORA) / 1000));
    });

    it("relógio +2 h adiantado corrigido pelo NTP depois do login: 401 recupera e recalibra para a nova hora", async () => {
      const cliente = await importarCliente();
      await cliente.auth.signInWithPassword({
        email: "cliente@exemplo.com",
        password: "senha-de-teste-valida",
      });

      // 61 minutos reais depois, o NTP corrigiu o relógio do aparelho para a hora real.
      // Hora real agora é T0_real + 61 min = (T0 - 2 h) + 61 min.
      servidor.desvioMs = 0;
      vi.setSystemTime(T0 - 2 * HORA + 61 * MINUTO);

      // O aparelho acha que falta quase 2 h (pela calibração antiga), mas o servidor recusa 401.
      const { data, error } = await cliente.from("produtos").select("id");

      expect(error).toBeNull();
      expect(data).toEqual([{ id: 1 }]);
      expect(servidor.renovacoes).toBe(1);

      // A sessão nova já ficou calibrada para o relógio corrigido.
      const { data: sessao } = await cliente.auth.getSession();
      expect(sessao.session?.expires_at).toBe(
        Math.floor((T0 - 2 * HORA + 61 * MINUTO + HORA) / 1000),
      );
    });

    it("respostas 204 (/auth/v1/logout), /auth/v1/user e erro 400 de /auth/v1/token passam intactas", async () => {
      const cliente = await importarCliente();
      await cliente.auth.signInWithPassword({
        email: "cliente@exemplo.com",
        password: "senha-de-teste-valida",
      });

      const userRes = await cliente.auth.getUser();
      expect(userRes.error).toBeNull();
      expect(userRes.data.user?.id).toBe("u1");

      servidor.renovarStatus = 400;
      const refreshErr = await cliente.auth.refreshSession();
      expect(refreshErr.error).not.toBeNull();

      const outRes = await cliente.auth.signOut({ scope: "others" });
      expect(outRes.error).toBeNull();
    });
  });

  describe("Edge Functions (/functions/v1/) sob relógio atrasado (-30 min)", () => {
    async function abrirComTokenVencidoNoServidor() {
      servidor.desvioMs = 30 * MINUTO;
      const venceA = horaDoServidor() + MINUTO;
      servidor.validade.set(TOKEN_A, venceA);
      localStorage.setItem(
        CHAVE_DA_SESSAO,
        sessaoGuardada(TOKEN_A, "rt-A", "u1", venceA),
      );
      const cliente = await importarCliente();
      await cliente.auth.getSession();
      // 2 minutos depois: TOKEN_A já venceu no servidor, mas o aparelho acha que tem 29 min.
      vi.setSystemTime(T0 + 2 * MINUTO);
      return cliente;
    }

    it.each([
      ["code+message do gateway", { code: 401, message: "Invalid JWT" }],
      ["msg do gateway", { msg: "Invalid JWT" }],
      ["message JWT expired", { message: "JWT expired" }],
    ])(
      "functions.invoke recebe 401 (%s): renova UMA vez e repete com o mesmo corpo",
      async (_rotulo, corpoDoErro) => {
        servidor.corpoDoErroEdge = corpoDoErro;
        const cliente = await abrirComTokenVencidoNoServidor();

        const { data, error } = await cliente.functions.invoke(
          "criar-pagamento",
          { body: { pedidoId: "pedido-1", metodo: "pix" } },
        );

        expect(error).toBeNull();
        expect(data).toEqual({ ok: true, cobranca: "pix-123" });
        expect(servidor.renovacoes).toBe(1);
        expect(servidor.pedidosEdge).toHaveLength(2);
        expect(servidor.pedidosEdge.map((p) => p.bearer)).toEqual([
          TOKEN_A,
          tokenNovo(1),
        ]);
        expect(servidor.pedidosEdge[1].corpo).toBe(
          servidor.pedidosEdge[0].corpo,
        );
        expect(servidor.pedidosEdge[0].corpo).toContain("pedido-1");
      },
    );

    it("várias chamadas concorrentes a /functions/v1/ com 401 Invalid JWT: uma única renovação serve a todas", async () => {
      const cliente = await abrirComTokenVencidoNoServidor();

      const resultados = await Promise.all([
        cliente.functions.invoke("criar-pagamento", { body: { a: 1 } }),
        cliente.functions.invoke("send-push", { body: { b: 2 } }),
        cliente.functions.invoke("melhor-envio-etiqueta", { body: { c: 3 } }),
      ]);

      expect(resultados.map((r) => r.error)).toEqual([null, null, null]);
      expect(servidor.renovacoes).toBe(1);
      expect(servidor.pedidosEdge).toHaveLength(6);
    });

    it.each([
      [
        "erro de admin da própria edge",
        { erro: "Não autorizado: apenas administradores devolvem dinheiro." },
      ],
      ["error genérico da edge", { error: "Não autorizado." }],
      ["chave inválida", { message: "Invalid API key" }],
      [
        "texto arbitrário contendo invalid jwt",
        { message: "Invalid JWT detectado na descrição do item" },
      ],
    ])(
      "401 da PRÓPRIA Edge Function (%s): NÃO renova nem repete",
      async (_rotulo, corpoDoErro) => {
        servidor.corpoDoErroEdge = corpoDoErro;
        const cliente = await abrirComTokenVencidoNoServidor();

        const { error } = await cliente.functions.invoke("estornar-pagamento", {
          body: { pedidoId: "pedido-1" },
        });

        expect(error).not.toBeNull();
        expect(servidor.renovacoes).toBe(0);
        expect(servidor.pedidosEdge).toHaveLength(1);
      },
    );

    it("troca de conta no meio do caminho em /functions/v1/: pedido de A NÃO repete com token de B", async () => {
      servidor.usuarioDaRenovacao = "u2";
      const cliente = await abrirComTokenVencidoNoServidor();

      const { error } = await cliente.functions.invoke("criar-pagamento", {
        body: { pedidoId: "pedido-1" },
      });

      expect(error).not.toBeNull();
      expect(servidor.renovacoes).toBe(1);
      expect(servidor.pedidosEdge.map((p) => p.bearer)).toEqual([TOKEN_A]);
    });

    it("outra aba já trocou para a conta B: pedido fixado com token de A em /functions/v1/ NÃO repete", async () => {
      const cliente = await abrirComTokenVencidoNoServidor();
      const venceB = horaDoServidor() + HORA;
      servidor.validade.set(TOKEN_B, venceB);
      localStorage.setItem(
        CHAVE_DA_SESSAO,
        sessaoGuardada(TOKEN_B, "rt-B", "u2", venceB),
      );

      const { error } = await cliente.functions.invoke("criar-pagamento", {
        headers: { Authorization: `Bearer ${TOKEN_A}` },
        body: { pedidoId: "pedido-1" },
      });

      expect(error).not.toBeNull();
      expect(servidor.renovacoes).toBe(0);
      expect(servidor.pedidosEdge.map((p) => p.bearer)).toEqual([TOKEN_A]);
    });

    it("token opaco sem sub em /functions/v1/ recebendo 401 Invalid JWT: não renova nem repete", async () => {
      const cliente = await abrirComTokenVencidoNoServidor();
      const vence = horaDoServidor() + HORA;
      servidor.validade.set("token-opaco", 0);
      localStorage.setItem(
        CHAVE_DA_SESSAO,
        sessaoGuardada("token-opaco", "rt-opaco", "u1", vence),
      );

      const { error } = await cliente.functions.invoke("criar-pagamento", {
        body: { pedidoId: "pedido-1" },
      });

      expect(error).not.toBeNull();
      expect(servidor.renovacoes).toBe(0);
      expect(servidor.pedidosEdge).toHaveLength(1);
    });

    it("token novo também devolve 401 Invalid JWT em /functions/v1/: repete no máximo UMA vez", async () => {
      servidor.tokenNovoJaVencido = true;
      const cliente = await abrirComTokenVencidoNoServidor();

      const { error } = await cliente.functions.invoke("criar-pagamento", {
        body: { pedidoId: "pedido-1" },
      });

      expect(error).not.toBeNull();
      expect(servidor.renovacoes).toBe(1);
      expect(servidor.pedidosEdge).toHaveLength(2);
    });

    it("controle negativo em /rest/v1/: 401 Invalid JWT NÃO renova (só /functions/v1/ aceita)", async () => {
      servidor.corpoDoErroRest = { code: 401, message: "Invalid JWT" };
      const cliente = await abrirComTokenVencidoNoServidor();

      const { error } = await cliente.from("produtos").select("id");

      expect(error).not.toBeNull();
      expect(servidor.renovacoes).toBe(0);
      expect(servidor.pedidosRest).toHaveLength(1);
    });
  });
});
