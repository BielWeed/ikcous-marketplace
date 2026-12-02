// @vitest-environment jsdom
// Caça "relógio do aparelho errado" (02/12/2026), achado 2: o supabase-js decide
// que o login ainda vale comparando o `expires_at` do SERVIDOR com o `Date.now()`
// do APARELHO. Aparelho atrasado em D minutos (PC de balcão sem hora automática,
// celular com hora manual): o token já venceu no servidor, o aparelho acha que
// tem D minutos de sobra, não renova, e todo pedido sai com token vencido
// (PostgREST: 401 `PGRST301`/"JWT expired") -- a pessoa fica logada e a tela
// quebrada até o relógio do aparelho "alcançar" o vencimento.
//
// O cliente é o REAL (`@/lib/supabase`, supabase-js instalado); só o `fetch` é
// trocado por um servidor de mentira que tem o PRÓPRIO relógio (30 min à frente
// do aparelho) e que recusa token vencido pelo relógio dele.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const URL_DA_LOJA = "https://exemplo.supabase.co";
const CHAVE_DA_SESSAO = "sb-exemplo-auth-token";
const MINUTO = 60_000;
/** O aparelho está 30 minutos ATRASADO em relação ao servidor. */
const APARELHO_ATRASADO_MS = 30 * MINUTO;
const T0 = Date.parse("2026-12-02T12:00:00.000Z");

type Pedido = { url: string; bearer: string; corpo: string | null };

const servidor = {
  /** token -> instante (hora do SERVIDOR) em que vence. */
  validade: new Map<string, number>(),
  pedidosRest: [] as Pedido[],
  renovacoes: 0,
  /** O que o servidor de login responde ao pedido de renovar. */
  renovar: "ok" as "ok" | "recusa",
  /** O que o PostgREST responde quando o token está vencido. */
  corpo401: { code: "PGRST301", message: "JWT expired" } as Record<
    string,
    string
  >,
  /** O token novo que o servidor entrega (ele mesmo já nasce vencido se `vencido`). */
  tokenNovoJaVencido: false,
  /** Segura as respostas dos pedidos da tabela "devolucoes" (a lenta) até alguém chamar `soltar`. */
  portao: Promise.resolve(),
  soltar: () => {},
};

function horaDoServidor() {
  return Date.now() + APARELHO_ATRASADO_MS;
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

async function servidorDeMentira(
  entrada: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = String(entrada instanceof Request ? entrada.url : entrada);
  if (url.includes("/auth/v1/token")) {
    servidor.renovacoes++;
    if (servidor.renovar === "recusa") {
      return json(
        { code: "refresh_token_not_found", message: "Invalid Refresh Token" },
        400,
      );
    }
    const novo = `tok-novo-${servidor.renovacoes}`;
    const vence = servidor.tokenNovoJaVencido
      ? horaDoServidor() - MINUTO
      : horaDoServidor() + 60 * MINUTO;
    servidor.validade.set(novo, vence);
    return json({
      access_token: novo,
      refresh_token: `rt-novo-${servidor.renovacoes}`,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(vence / 1000),
      user: {
        id: "u1",
        aud: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    });
  }
  if (url.includes("/auth/v1/user")) {
    // O servidor de login também fala "JWT expired" -- e NUNCA passa pela regra.
    return json(servidor.corpo401, 401);
  }
  if (url.includes("/rest/v1/")) {
    const bearer = bearerDe(init);
    servidor.pedidosRest.push({
      url,
      bearer,
      corpo: typeof init?.body === "string" ? init.body : null,
    });
    const vence = servidor.validade.get(bearer);
    const resposta =
      vence !== undefined && vence <= horaDoServidor()
        ? json(servidor.corpo401, 401)
        : json([{ id: 1 }]);
    // Rede lenta: a resposta deste pedido só chega quando o teste soltar.
    if (url.includes("/devolucoes")) await servidor.portao;
    return resposta;
  }
  return json({}, 404);
}

/** Entra no app com o token A, que o servidor vai considerar vencido em 1 min. */
async function abrirOAppLogado() {
  const venceA = horaDoServidor() + MINUTO;
  servidor.validade.set("tok-A", venceA);
  localStorage.setItem(
    CHAVE_DA_SESSAO,
    JSON.stringify({
      access_token: "tok-A",
      refresh_token: "rt-A",
      token_type: "bearer",
      expires_in: 60,
      expires_at: Math.floor(venceA / 1000),
      user: {
        id: "u1",
        aud: "authenticated",
        app_metadata: {},
        user_metadata: {},
        created_at: "2026-01-01T00:00:00Z",
      },
    }),
  );
  const { supabase } = await import("@/lib/supabase");
  // Deixa o supabase-js terminar de ler a sessão guardada.
  await supabase.auth.getSession();
  return supabase;
}

describe("relógio do aparelho atrasado: token vencido no servidor", () => {
  let supabase: Awaited<ReturnType<typeof abrirOAppLogado>> | undefined;

  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    servidor.validade.clear();
    servidor.pedidosRest = [];
    servidor.renovacoes = 0;
    servidor.renovar = "ok";
    servidor.corpo401 = { code: "PGRST301", message: "JWT expired" };
    servidor.tokenNovoJaVencido = false;
    servidor.portao = new Promise<void>((resolver) => {
      servidor.soltar = resolver;
    });
    vi.stubEnv("VITE_SUPABASE_URL", URL_DA_LOJA);
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
    vi.stubGlobal("fetch", vi.fn(servidorDeMentira));
    // O cliente do app liga o realtime com `worker: true`; o jsdom não tem
    // Worker, e aqui ninguém assina canal (só a checagem de existência importa).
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
    await supabase?.auth.stopAutoRefresh();
    supabase = undefined;
    vi.useRealTimers();
    localStorage.clear();
  });

  /** O app ficou aberto: 2 min depois, o token A já venceu NO SERVIDOR. */
  async function doisMinutosDepois() {
    supabase = await abrirOAppLogado();
    vi.setSystemTime(T0 + 2 * MINUTO);
    return supabase;
  }

  it("o aparelho acha que o token vale (a premissa do defeito)", async () => {
    const cliente = await doisMinutosDepois();
    const { data } = await cliente.auth.getSession();
    // Se o supabase-js já renovasse sozinho, o achado nem existiria.
    expect(data.session?.access_token).toBe("tok-A");
    expect(servidor.renovacoes).toBe(0);
  });

  it("recebe 401 'JWT expired': renova UMA vez e repete o pedido com o token novo", async () => {
    const cliente = await doisMinutosDepois();

    const { data, error } = await cliente.from("produtos").select("id");

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 1 }]);
    expect(servidor.renovacoes).toBe(1);
    expect(servidor.pedidosRest.map((p) => p.bearer)).toEqual([
      "tok-A",
      "tok-novo-1",
    ]);
  });

  it("repete o pedido com o MESMO corpo (gravação não muda de conteúdo)", async () => {
    const cliente = await doisMinutosDepois();

    const { error } = await cliente
      .from("produtos")
      .insert({ nome: "Camiseta azul", preco_venda: 59.9 });

    expect(error).toBeNull();
    expect(servidor.pedidosRest).toHaveLength(2);
    expect(servidor.pedidosRest[1].corpo).toBe(servidor.pedidosRest[0].corpo);
    expect(servidor.pedidosRest[0].corpo).toContain("Camiseta azul");
  });

  it("várias telas pedindo ao mesmo tempo: uma única renovação serve a todas", async () => {
    const cliente = await doisMinutosDepois();

    const respostas = await Promise.all([
      cliente.from("coupons").select("*"),
      cliente.from("profiles").select("*"),
      cliente.from("favorites").select("*"),
    ]);

    expect(respostas.map((r) => r.error)).toEqual([null, null, null]);
    expect(servidor.renovacoes).toBe(1);
  });

  it("a resposta lenta chega DEPOIS de outra tela já ter renovado: só repete, sem renovar de novo", async () => {
    const cliente = await doisMinutosDepois();

    // Sai com o token A, mas a resposta (401) demora na rede.
    // (o `.then` é o que dispara: a consulta do supabase-js só sai quando lida)
    const lento = cliente
      .from("devolucoes")
      .select("id")
      .then((resultado) => resultado);
    await vi.waitFor(() => expect(servidor.pedidosRest).toHaveLength(1));
    // Outra tela pede, recebe o 401 e renova.
    const rapido = await cliente.from("produtos").select("id");
    expect(rapido.error).toBeNull();
    expect(servidor.renovacoes).toBe(1);

    servidor.soltar();
    const { error } = await lento;

    expect(error).toBeNull();
    expect(servidor.renovacoes).toBe(1);
    const doLento = servidor.pedidosRest.filter((p) =>
      p.url.includes("/devolucoes"),
    );
    expect(doLento.map((p) => p.bearer)).toEqual(["tok-A", "tok-novo-1"]);
  });

  it("401 do próprio servidor de login (/auth/v1): não entra na regra, sem renovar nem travar", async () => {
    const cliente = await doisMinutosDepois();

    const { error } = await cliente.auth.getUser();

    expect(error).not.toBeNull();
    expect(servidor.renovacoes).toBe(0);
  });

  it("o servidor de login recusa renovar: devolve o 401 original, sem laço", async () => {
    servidor.renovar = "recusa";
    const cliente = await doisMinutosDepois();

    const { data, error } = await cliente.from("produtos").select("id");

    expect(data).toBeNull();
    expect(error?.code).toBe("PGRST301");
    expect(servidor.renovacoes).toBe(1);
    expect(servidor.pedidosRest).toHaveLength(1);
  });

  it("o token novo também chega vencido: repete só uma vez, não entra em laço", async () => {
    servidor.tokenNovoJaVencido = true;
    const cliente = await doisMinutosDepois();

    const { error } = await cliente.from("produtos").select("id");

    expect(error?.code).toBe("PGRST301");
    expect(servidor.pedidosRest).toHaveLength(2);
    expect(servidor.renovacoes).toBe(1);
  });

  it("401 que NÃO é de token vencido (sem permissão): não renova nem repete", async () => {
    servidor.corpo401 = { code: "42501", message: "permission denied" };
    const cliente = await doisMinutosDepois();

    const { error } = await cliente.from("produtos").select("id");

    expect(error?.code).toBe("42501");
    expect(servidor.renovacoes).toBe(0);
    expect(servidor.pedidosRest).toHaveLength(1);
  });

  it("relógio certo e token no prazo: nenhuma renovação extra, um pedido só", async () => {
    supabase = await abrirOAppLogado();
    // Sem avançar o tempo: o token A ainda vale no servidor.

    const { error } = await supabase.from("produtos").select("id");

    expect(error).toBeNull();
    expect(servidor.renovacoes).toBe(0);
    expect(servidor.pedidosRest).toHaveLength(1);
  });
});
