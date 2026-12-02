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
// do aparelho) e que recusa token vencido pelo relógio dele. Os tokens têm o
// formato de verdade (três partes, `sub` no meio) porque a regra lê o dono.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const URL_DA_LOJA = "https://exemplo.supabase.co";
const CHAVE_DA_SESSAO = "sb-exemplo-auth-token";
const MINUTO = 60_000;
/** O aparelho está 30 minutos ATRASADO em relação ao servidor. */
const APARELHO_ATRASADO_MS = 30 * MINUTO;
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
/** O n-ésimo token que o servidor de login entrega ao renovar a conta u1. */
const tokenNovo = (n: number) => jwt("u1", `novo-${n}`);

type Pedido = { url: string; bearer: string; corpo: string | null };

const servidor = {
  /** token -> instante (hora do SERVIDOR) em que vence. */
  validade: new Map<string, number>(),
  pedidosRest: [] as Pedido[],
  renovacoes: 0,
  /** O que o servidor de login responde ao pedido de renovar. */
  renovar: "ok" as "ok" | "recusa" | "pendura",
  /** De quem é a sessão que a renovação devolve. */
  usuarioDaRenovacao: "u1",
  /** O status e o corpo com que o PostgREST recusa token vencido. */
  statusDoErro: 401,
  corpoDoErro: { code: "PGRST301", message: "JWT expired" } as Record<
    string,
    string
  >,
  /** O token novo que o servidor entrega (ele mesmo já nasce vencido se `vencido`). */
  tokenNovoJaVencido: false,
  /** Segura as respostas da tabela "devolucoes" (a lenta) até alguém chamar `soltar`. */
  portao: Promise.resolve(),
  soltar: () => {},
  /** Segura a renovação (`renovar: "pendura"`) até alguém chamar `soltarRenovacao`. */
  portaoDaRenovacao: Promise.resolve(),
  soltarRenovacao: () => {},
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
    if (servidor.renovar === "pendura") await servidor.portaoDaRenovacao;
    if (servidor.renovar !== "ok") {
      return json(
        { code: "refresh_token_not_found", message: "Invalid Refresh Token" },
        400,
      );
    }
    const novo = jwt(
      servidor.usuarioDaRenovacao,
      `novo-${servidor.renovacoes}`,
    );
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
        id: servidor.usuarioDaRenovacao,
        aud: "authenticated",
        app_metadata: {},
        user_metadata: {},
      },
    });
  }
  if (url.includes("/auth/v1/user")) {
    // O servidor de login também fala "JWT expired" -- e NUNCA passa pela regra.
    return json(servidor.corpoDoErro, 401);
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
        ? json(servidor.corpoDoErro, servidor.statusDoErro)
        : json([{ id: 1 }]);
    // Rede lenta: a resposta deste pedido só chega quando o teste soltar.
    if (url.includes("/devolucoes")) await servidor.portao;
    return resposta;
  }
  return json({}, 404);
}

/** A sessão como o supabase-js a guarda no armazenamento do navegador. */
function sessaoGuardada(
  token: string,
  renovacao: string,
  userId: string,
  vence: number,
) {
  return JSON.stringify({
    access_token: token,
    refresh_token: renovacao,
    token_type: "bearer",
    expires_in: 60,
    expires_at: Math.floor(vence / 1000),
    user: {
      id: userId,
      aud: "authenticated",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    },
  });
}

/** Entra no app com o token A, que o servidor vai considerar vencido em 1 min. */
async function abrirOAppLogado() {
  const venceA = horaDoServidor() + MINUTO;
  servidor.validade.set(TOKEN_A, venceA);
  localStorage.setItem(
    CHAVE_DA_SESSAO,
    sessaoGuardada(TOKEN_A, "rt-A", "u1", venceA),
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
    servidor.usuarioDaRenovacao = "u1";
    servidor.statusDoErro = 401;
    servidor.corpoDoErro = { code: "PGRST301", message: "JWT expired" };
    servidor.tokenNovoJaVencido = false;
    servidor.portao = new Promise<void>((resolver) => {
      servidor.soltar = resolver;
    });
    servidor.portaoDaRenovacao = new Promise<void>((resolver) => {
      servidor.soltarRenovacao = resolver;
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
    servidor.soltarRenovacao();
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
    expect(data.session?.access_token).toBe(TOKEN_A);
    expect(servidor.renovacoes).toBe(0);
  });

  it("recebe 401 'JWT expired': renova UMA vez e repete o pedido com o token novo", async () => {
    const cliente = await doisMinutosDepois();

    const { data, error } = await cliente.from("produtos").select("id");

    expect(error).toBeNull();
    expect(data).toEqual([{ id: 1 }]);
    expect(servidor.renovacoes).toBe(1);
    expect(servidor.pedidosRest.map((p) => p.bearer)).toEqual([
      TOKEN_A,
      tokenNovo(1),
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
    expect(doLento.map((p) => p.bearer)).toEqual([TOKEN_A, tokenNovo(1)]);
  });

  describe("troca de conta no meio do caminho (identidade)", () => {
    it("outra aba entrou na conta B: o pedido da conta A, com o cabeçalho fixado de propósito, NÃO é repetido com o token de B", async () => {
      const cliente = await doisMinutosDepois();
      // Outra aba grava a conta B no mesmo armazenamento.
      const venceB = horaDoServidor() + 60 * MINUTO;
      servidor.validade.set(TOKEN_B, venceB);
      localStorage.setItem(
        CHAVE_DA_SESSAO,
        sessaoGuardada(TOKEN_B, "rt-B", "u2", venceB),
      );

      // Criar pedido "como a conta A" (o app fixa o token da conta no cabeçalho).
      const { data, error } = await cliente
        .rpc("read_store_identity")
        .setHeader("Authorization", `Bearer ${TOKEN_A}`);

      expect(data).toBeNull();
      expect(error?.code).toBe("PGRST301");
      expect(servidor.pedidosRest.map((p) => p.bearer)).toEqual([TOKEN_A]);
      expect(servidor.renovacoes).toBe(0);
    });

    it("a renovação devolve a sessão de OUTRA conta: não repete", async () => {
      servidor.usuarioDaRenovacao = "u2";
      const cliente = await doisMinutosDepois();

      const { error } = await cliente.from("produtos").select("id");

      expect(error?.code).toBe("PGRST301");
      expect(servidor.renovacoes).toBe(1);
      expect(servidor.pedidosRest.map((p) => p.bearer)).toEqual([TOKEN_A]);
    });

    it("token sem dono legível (não é um JWT com `sub`): nem renova nem repete", async () => {
      const cliente = await doisMinutosDepois();
      // A sessão guardada tem um token opaco (sem `sub`), vencido no servidor.
      const vence = horaDoServidor() + 60 * MINUTO;
      servidor.validade.set("token-opaco", 0);
      localStorage.setItem(
        CHAVE_DA_SESSAO,
        sessaoGuardada("token-opaco", "rt-opaco", "u1", vence),
      );

      const { error } = await cliente.from("produtos").select("id");

      expect(error?.code).toBe("PGRST301");
      expect(servidor.renovacoes).toBe(0);
      expect(servidor.pedidosRest).toHaveLength(1);
    });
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

  it("o servidor de login NÃO responde: passados 15 s o pedido segue com a resposta original", async () => {
    servidor.renovar = "pendura";
    const cliente = await doisMinutosDepois();
    // Daqui em diante o relógio do teste é falso também para os prazos.
    vi.useFakeTimers({
      now: T0 + 2 * MINUTO,
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    let resposta: Awaited<ReturnType<typeof consulta>> | undefined;
    const consulta = () => cliente.from("produtos").select("id");
    const pedido = consulta().then((r) => {
      resposta = r;
      return r;
    });
    await vi.waitFor(() => expect(servidor.renovacoes).toBe(1));
    expect(resposta).toBeUndefined();

    await vi.advanceTimersByTimeAsync(14_000);
    expect(resposta).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_500);
    const { error } = await pedido;

    expect(error?.code).toBe("PGRST301");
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
    servidor.corpoDoErro = { code: "42501", message: "permission denied" };
    const cliente = await doisMinutosDepois();

    const { error } = await cliente.from("produtos").select("id");

    expect(error?.code).toBe("42501");
    expect(servidor.renovacoes).toBe(0);
    expect(servidor.pedidosRest).toHaveLength(1);
  });

  it.each([
    [{ code: "PGRST301", message: "JWT invalid" }],
    [{ code: "PGRST301", message: "JWSError JWSInvalidSignature" }],
    [{ code: "PGRST302", message: "Anonymous access is disabled" }],
  ])(
    "401 de token INVÁLIDO (%j, não vencido): não renova nem repete",
    async (corpo) => {
      servidor.corpoDoErro = corpo;
      const cliente = await doisMinutosDepois();

      const { error } = await cliente.from("produtos").select("id");

      expect(error?.code).toBe(corpo.code);
      expect(servidor.renovacoes).toBe(0);
      expect(servidor.pedidosRest).toHaveLength(1);
    },
  );

  it("resposta 400 dizendo 'jwt expired' (assim o Storage responde): não é 401, não renova", async () => {
    servidor.statusDoErro = 400;
    servidor.corpoDoErro = { code: "400", message: "jwt expired" };
    const cliente = await doisMinutosDepois();

    const { error } = await cliente.from("produtos").select("id");

    expect(error).not.toBeNull();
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
