// @vitest-environment jsdom
/**
 * AuthContext — boot resolvendo SEM sessão (sessão vencida ou revogada sem
 * emitir SIGNED_OUT):
 * 1. Visitante que nunca entrou com sacola e CEP: nunca perde nada e não toca
 *    em push.
 * 2. Offline / falha de rede (AuthRetryableFetchError), rate limit (429),
 *    token ainda guardado no storage para renovação futura ou timeout de 3s:
 *    nunca desloga nem apaga sacola, CEP, caches, rascunhos ou push.
 * 3. Sessão revogada/vencida (token removido pelo SDK antes ou durante
 *    getSession(), ou recusa definitiva 400/401/403, normal ou tardia): limpa
 *    estado React + clearLocalUserData() (sacola, CEP, caches, rascunhos,
 *    push) uma única vez, sem afetar filas por usuário.
 * 4. Login seguinte de outra conta (após boot limpo ou concorrente antes de o
 *    boot terminar): conta B não herda dados de A e a resposta tardia do boot
 *    não derruba B.
 */
import { PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO } from "@/lib/limpar-rascunhos-da-devolucao";
import {
  lerRascunhoDoCheckout,
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      getUser: vi.fn(),
      onAuthStateChange: vi.fn(),
      signOut: vi.fn(),
    },
    rpc: vi.fn(() => Promise.resolve({ data: false, error: null })),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({ data: null, error: { message: "sem perfil" } }),
        }),
      }),
    })),
  },
}));

vi.mock("@/lib/inscricao-de-push-da-conta", async (original) => {
  const real =
    await original<typeof import("@/lib/inscricao-de-push-da-conta")>();
  return {
    ...real,
    cancelarInscricaoDaConta: vi.fn(real.cancelarInscricaoDaConta),
    soltarInscricaoDoAparelho: vi.fn(async () => {}),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Snapshot {
  hasSession: boolean;
  userId: string | null;
  loading: boolean;
  adminStatus: "unknown" | "admin" | "not-admin";
}

type AuthChangeCallback = (
  event: string,
  session: unknown,
) => void | Promise<void>;

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: React.Context<any>;
  readonly aoAtualizar: (snapshot: Snapshot) => void;
}) {
  const ctx = useContext(authContext) as {
    session: unknown;
    user: { id: string } | null;
    loading: boolean;
    adminStatus: "unknown" | "admin" | "not-admin";
  };
  aoAtualizar({
    hasSession: !!ctx.session,
    userId: ctx.user?.id ?? null,
    loading: ctx.loading,
    adminStatus: ctx.adminStatus,
  });
  return null;
}

function criarArmazemFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

function sessaoDe(
  userId: string,
  expiresAt = Math.floor(Date.now() / 1000) + 3600,
) {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `tok-${userId}`,
    refresh_token: `ref-${userId}`,
    expires_at: expiresAt,
  };
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function adiar<T>() {
  let resolver!: (valor: T) => void;
  const promessa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const CHAVE_AUTH = "sb-teste-auth-token";
const CHAVE_CONTA_ATIVA = "ikcous_conta_ativa_aparelho";
const PEDIDO_A = "11111111-1111-4111-8111-111111111111";

function semearDadosDaConta(
  userId: string,
  opcoes: {
    comToken?: boolean;
    tokenVencido?: boolean;
    comMarca?: boolean;
  } = {},
) {
  const { comToken = true, tokenVencido = true, comMarca = true } = opcoes;
  if (comToken) {
    const expira = tokenVencido
      ? Math.floor(Date.now() / 1000) - 7200
      : Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(CHAVE_AUTH, JSON.stringify(sessaoDe(userId, expira)));
  }
  if (comMarca) {
    localStorage.setItem(CHAVE_CONTA_ATIVA, userId);
  }
  localStorage.setItem(
    "marketplace_cart_v1",
    JSON.stringify([{ product: { id: "prod-a" }, quantity: 2 }]),
  );
  localStorage.setItem(
    "marketplace_cart_account_tombstones_v1",
    JSON.stringify({ uid: userId, marcas: [] }),
  );
  localStorage.setItem(
    "marketplace_cart_confirmado_v1",
    JSON.stringify({ uid: userId, entradas: ["prod-a-=2"] }),
  );
  localStorage.setItem("ikcous_last_shipping_cep", "01310-100");
  localStorage.setItem("ikcous_shipping_cache_01310100", "[]");
  localStorage.setItem(`ikcous_orders_cache_${userId}`, '[{"id":"ped-a"}]');
  localStorage.setItem(`ikcous_addresses_cache_${userId}`, '[{"cep":"01310"}]');
  localStorage.setItem(`ikcous_is_admin_${userId}`, "false");
  localStorage.setItem(`orders_offline_updates_queue:${userId}`, "[]");
  salvarRascunhoDoCheckout(sessionStorage, {
    ...rascunhoVazio(),
    nome: "Ana Anterior",
    whatsapp: "34999990001",
    contaDosDados: userId,
    cupom: null,
    contaDoCupom: null,
  });
  sessionStorage.setItem(
    `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}${userId}:${PEDIDO_A}`,
    JSON.stringify({ motivo: "Rascunho privado de A" }),
  );
}

describe("AuthContext — boot sem sessão limpa dados de conta revogada/removida sem falso positivo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarProvider() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    const push = await import("@/lib/inscricao-de-push-da-conta");
    let callbackAuth: AuthChangeCallback = () => {};
    vi.mocked(supabase.auth.onAuthStateChange).mockImplementation(((
      cb: AuthChangeCallback,
    ) => {
      callbackAuth = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);
    vi.mocked(supabase.auth.getUser).mockResolvedValue({
      data: { user: null },
      error: null,
    } as never);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: false,
      error: null,
    } as never);

    const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
    const renderizar = async () => {
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
    };
    const ultimo = () => {
      const ultima = aoAtualizar.mock.calls.at(-1);
      if (!ultima) throw new Error("Sonda não renderizou");
      return ultima[0];
    };
    return {
      supabase,
      soltarPush: vi.mocked(push.soltarInscricaoDoAparelho),
      renderizar,
      emitir: async (evento: string, sessao: unknown) => {
        await act(async () => {
          await callbackAuth(evento, sessao);
        });
      },
      ultimo,
    };
  }

  it("1. visitante com sacola e CEP: boot sem sessão + INITIAL_SESSION(null) NUNCA apaga a sacola nem toca em push", async () => {
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([{ product: { id: "prod-visitante" }, quantity: 1 }]),
    );
    localStorage.setItem("ikcous_last_shipping_cep", "38500-000");
    localStorage.setItem("ikcous_shipping_cache_38500000", "[]");

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await renderizar();
    await act(async () => {
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    await emitir("INITIAL_SESSION", null);
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(ultimo().hasSession).toBe(false);
    expect(ultimo().userId).toBeNull();
    expect(ultimo().loading).toBe(false);
    expect(localStorage.getItem("marketplace_cart_v1")).toContain(
      "prod-visitante",
    );
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBe("38500-000");
    expect(localStorage.getItem("ikcous_shipping_cache_38500000")).toBe("[]");
    expect(soltarPush).not.toHaveBeenCalled();
  });

  it("2. offline com sessão vencida (AuthRetryableFetchError + INITIAL_SESSION(null)): NÃO desloga nem apaga sacola, CEP, caches, rascunhos ou push", async () => {
    semearDadosDaConta("conta-a", { comToken: true, tokenVencido: true });

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    } as never);

    await renderizar();
    await emitir("INITIAL_SESSION", null);
    await act(async () => {
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(ultimo().hasSession).toBe(true);
    expect(ultimo().userId).toBe("conta-a");
    expect(ultimo().loading).toBe(false);
    expect(localStorage.getItem(CHAVE_AUTH)).not.toBeNull();
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("prod-a");
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBe("01310-100");
    expect(localStorage.getItem("ikcous_orders_cache_conta-a")).not.toBeNull();
    expect(lerRascunhoDoCheckout(sessionStorage)?.nome).toBe("Ana Anterior");
    expect(soltarPush).not.toHaveBeenCalled();
  });

  it("2b. rate limit 429 ou renovação pendente (token ainda no storage): NÃO desloga nem apaga nada", async () => {
    semearDadosDaConta("conta-a", { comToken: true, tokenVencido: true });

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: new AuthApiError(
        "Too Many Requests",
        429,
        "over_request_rate_limit",
      ),
    } as never);

    await renderizar();
    await act(async () => {
      await esperarMicrotarefas();
    });
    await emitir("INITIAL_SESSION", null);

    expect(ultimo().hasSession).toBe(true);
    expect(ultimo().userId).toBe("conta-a");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("prod-a");
    expect(soltarPush).not.toHaveBeenCalled();
  });

  it("2c. getSession() sem erro mas token ainda guardado no storage (renovação ainda vai ser tentada): NÃO desloga nem apaga nada", async () => {
    semearDadosDaConta("conta-a", { comToken: true, tokenVencido: true });

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await renderizar();
    await emitir("INITIAL_SESSION", null);
    await act(async () => {
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(ultimo().hasSession).toBe(true);
    expect(ultimo().userId).toBe("conta-a");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("prod-a");
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBe("01310-100");
    expect(soltarPush).not.toHaveBeenCalled();
  });

  it("3. sessão revogada/vencida (SDK removeu sb-*-auth-token durante getSession e resolveu null + INITIAL_SESSION sem SIGNED_OUT): limpa todos os dados locais de A uma única vez", async () => {
    semearDadosDaConta("conta-a", { comToken: true, tokenVencido: true });

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    vi.mocked(supabase.auth.getSession).mockImplementation(async () => {
      // Simula GoTrueClient._removeSession() ao receber 400 refresh_token_not_found.
      localStorage.removeItem(CHAVE_AUTH);
      return { data: { session: null }, error: null };
    });

    await renderizar();
    await act(async () => {
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    // SDK também emite INITIAL_SESSION(null) sem SIGNED_OUT.
    await emitir("INITIAL_SESSION", null);
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(ultimo().hasSession).toBe(false);
    expect(ultimo().userId).toBeNull();
    expect(ultimo().loading).toBe(false);
    expect(ultimo().adminStatus).toBe("not-admin");
    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
    expect(
      localStorage.getItem("marketplace_cart_account_tombstones_v1"),
    ).toBeNull();
    expect(localStorage.getItem("marketplace_cart_confirmado_v1")).toBeNull();
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();
    expect(localStorage.getItem("ikcous_shipping_cache_01310100")).toBeNull();
    expect(localStorage.getItem("ikcous_orders_cache_conta-a")).toBeNull();
    expect(localStorage.getItem("ikcous_addresses_cache_conta-a")).toBeNull();
    expect(localStorage.getItem("ikcous_is_admin_conta-a")).toBeNull();
    expect(localStorage.getItem(CHAVE_CONTA_ATIVA)).toBeNull();
    expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
    expect(
      sessionStorage.getItem(
        `${PREFIXO_DO_RASCUNHO_DA_DEVOLUCAO}conta-a:${PEDIDO_A}`,
      ),
    ).toBeNull();
    expect(soltarPush).toHaveBeenCalledTimes(1);
    // Trabalho por usuário continua preservado, como no Sair.
    expect(
      localStorage.getItem("orders_offline_updates_queue:conta-a"),
    ).not.toBeNull();
  });

  it("3b. sessão revogada com recusa definitiva 400 em getSession() (inclusive tardia após 3s): limpa estado, token e dados locais", async () => {
    vi.useFakeTimers();
    semearDadosDaConta("conta-a", { comToken: true, tokenVencido: true });

    const { supabase, soltarPush, renderizar, ultimo } = await montarProvider();
    const getSessionAdiado = adiar<{
      data: { session: null };
      error: AuthApiError;
    }>();
    vi.mocked(supabase.auth.getSession).mockReturnValue(
      getSessionAdiado.promessa as never,
    );

    await renderizar();
    // Passa do timeout de 3s: enquanto pendente, NÃO pode limpar nada.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(ultimo().userId).toBe("conta-a");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("prod-a");
    expect(soltarPush).not.toHaveBeenCalled();

    // Agora a resposta tardia chega recusando o refresh token.
    await act(async () => {
      getSessionAdiado.resolver({
        data: { session: null },
        error: new AuthApiError(
          "Invalid Refresh Token: Refresh Token Not Found",
          400,
          "refresh_token_not_found",
        ),
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(ultimo().hasSession).toBe(false);
    expect(ultimo().userId).toBeNull();
    expect(localStorage.getItem(CHAVE_AUTH)).toBeNull();
    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();
    expect(localStorage.getItem("ikcous_orders_cache_conta-a")).toBeNull();
    expect(soltarPush).toHaveBeenCalledTimes(1);
  });

  it("3c. SDK removeu sb-*-auth-token ANTES de AuthProvider montar (restou só a marca/resíduo de conta): boot limpa todos os dados de A", async () => {
    semearDadosDaConta("conta-a", { comToken: false, comMarca: true });

    const { supabase, soltarPush, renderizar, ultimo } = await montarProvider();
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });

    await renderizar();
    await act(async () => {
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(ultimo().hasSession).toBe(false);
    expect(ultimo().userId).toBeNull();
    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();
    expect(localStorage.getItem("ikcous_orders_cache_conta-a")).toBeNull();
    expect(localStorage.getItem(CHAVE_CONTA_ATIVA)).toBeNull();
    expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
    expect(soltarPush).toHaveBeenCalledTimes(1);
  });

  it("4. login seguinte de OUTRA conta após sessão revogada no boot: nada de A vaza para B, e a sacola nova de B como visitante é preservada", async () => {
    semearDadosDaConta("conta-a", { comToken: true, tokenVencido: true });

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    vi.mocked(supabase.auth.getSession).mockImplementation(async () => {
      localStorage.removeItem(CHAVE_AUTH);
      return { data: { session: null }, error: null };
    });

    await renderizar();
    await act(async () => {
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();
    expect(soltarPush).toHaveBeenCalledTimes(1);

    // Próxima pessoa (B) navega sem conta, coloca item dela na sacola e entra em B.
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([{ product: { id: "prod-novo-b" }, quantity: 1 }]),
    );
    await emitir("SIGNED_IN", sessaoDe("conta-b"));
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(ultimo().userId).toBe("conta-b");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain(
      "prod-novo-b",
    );
    expect(localStorage.getItem("marketplace_cart_v1")).not.toContain("prod-a");
    expect(localStorage.getItem("ikcous_orders_cache_conta-a")).toBeNull();
    expect(localStorage.getItem(CHAVE_CONTA_ATIVA)).toBe("conta-b");
  });

  it("4b. login concorrente de conta B antes de getSession() resolver (token de A já removido antes do mount): limpa dados de A e resposta tardia do boot não derruba B", async () => {
    semearDadosDaConta("conta-a", { comToken: false, comMarca: true });

    const { supabase, soltarPush, renderizar, emitir, ultimo } =
      await montarProvider();
    const getSessionAdiado = adiar<{ data: { session: null }; error: null }>();
    vi.mocked(supabase.auth.getSession).mockReturnValue(
      getSessionAdiado.promessa as never,
    );

    await renderizar();
    await act(async () => {
      await esperarMicrotarefas();
    });

    // Conta B faz login antes de o boot antigo terminar.
    await emitir("SIGNED_IN", sessaoDe("conta-b"));
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(ultimo().userId).toBe("conta-b");
    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();
    expect(localStorage.getItem("ikcous_orders_cache_conta-a")).toBeNull();
    expect(lerRascunhoDoCheckout(sessionStorage)).toBeNull();
    expect(localStorage.getItem(CHAVE_CONTA_ATIVA)).toBe("conta-b");
    expect(soltarPush).toHaveBeenCalledTimes(1);

    // Agora o getSession() antigo resolve null: NÃO pode derrubar B nem limpar o que B gravou.
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([{ product: { id: "prod-da-b" }, quantity: 1 }]),
    );
    await act(async () => {
      getSessionAdiado.resolver({ data: { session: null }, error: null });
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(ultimo().hasSession).toBe(true);
    expect(ultimo().userId).toBe("conta-b");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("prod-da-b");
    expect(localStorage.getItem(CHAVE_CONTA_ATIVA)).toBe("conta-b");
  });
});
