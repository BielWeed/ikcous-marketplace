// @vitest-environment jsdom
//
// lote-752 (29/11/2026): o elo entre a QUEDA da sessão e o aviso do checkout.
// A limpeza do logout (`clearLocalUserData`, chamada no SIGNED_OUT e no
// logout) anota se havia uma tela de pagamento da conta aberta naquele
// instante — ANTES de o App remontar o checkout como visitante. O checkout de
// visitante lê a anotação (checkout-sessao-cai-com-o-pix-na-tela.test.tsx).
// Harness copiado de admin-cache-limpa-no-logout.test.tsx.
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
      resetPasswordForEmail: vi.fn(),
      resend: vi.fn(),
    },
    rpc: vi.fn(),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: null,
              error: { message: "não usado nestes testes" },
            }),
        }),
      }),
    })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão de
// auth-logout-cleanup.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Snapshot {
  userId: string | null;
  logout: () => Promise<void>;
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
    user: { id: string } | null;
    logout: () => Promise<void>;
  };
  aoAtualizar({
    userId: ctx.user?.id ?? null,
    logout: ctx.logout,
  });
  return null;
}

function ultimoEstado(
  aoAtualizar: ReturnType<typeof vi.fn>,
): Snapshot | undefined {
  const chamadas = aoAtualizar.mock.calls;
  return chamadas.at(-1)?.[0];
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// Node 25 pisa em `localStorage` global antes do jsdom — mesmo contorno de
// auth-logout-cleanup.test.tsx.
function criarLocalStorageFake() {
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

function sessaoDe(userId: string) {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `tok-${userId}`,
  };
}

describe("AuthContext — a queda da sessão anota se havia pagamento da conta na tela (lote-752)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Provider logado em "user-a"; o módulo da anotação é a MESMA instância
   * que o AuthContext importou (mesmo ciclo de `resetModules`). */
  async function montarLogado() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const anotacao = await import(
      "@/lib/pagamento-na-tela-quando-a-sessao-cai"
    );
    const { supabase } = await import("@/lib/supabase");
    (
      supabase.auth.getSession as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ data: { session: null }, error: null });
    (supabase.rpc as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: null,
    });
    let callback: AuthChangeCallback = () => {};
    (
      supabase.auth.onAuthStateChange as unknown as ReturnType<typeof vi.fn>
    ).mockImplementation((cb: AuthChangeCallback) => {
      callback = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    const aoAtualizar = vi.fn();
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      callback("SIGNED_IN", sessaoDe("user-a"));
      await esperarMicrotarefas();
    });
    return { anotacao, callback: () => callback, aoAtualizar };
  }

  it("SIGNED_OUT com a tela de pagamento da conta aberta: anota o aviso", async () => {
    const { anotacao, callback, aoAtualizar } = await montarLogado();
    expect(ultimoEstado(aoAtualizar)?.userId).toBe("user-a");
    anotacao.registrarPagamentoDaContaNaTela();
    expect(anotacao.haAvisoDeSessaoQueCaiu()).toBe(false);

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(ultimoEstado(aoAtualizar)?.userId).toBeNull();
    expect(anotacao.haAvisoDeSessaoQueCaiu()).toBe(true);
  });

  it("SIGNED_OUT sem tela de pagamento aberta: nenhum aviso", async () => {
    const { anotacao, callback } = await montarLogado();
    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });
    expect(anotacao.haAvisoDeSessaoQueCaiu()).toBe(false);
  });

  it("a tela que fechou antes da queda dá baixa: nenhum aviso", async () => {
    const { anotacao, callback } = await montarLogado();
    const baixa = anotacao.registrarPagamentoDaContaNaTela();
    baixa();
    baixa(); // baixa repetida não deixa o contador negativo
    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });
    expect(anotacao.haAvisoDeSessaoQueCaiu()).toBe(false);
    anotacao.registrarPagamentoDaContaNaTela();
    anotacao.anotarSessaoQueCaiu();
    expect(anotacao.haAvisoDeSessaoQueCaiu()).toBe(true);
  });

  it("logout() com o signOut falhando (limpa direto, sem evento) também anota", async () => {
    const { anotacao, aoAtualizar } = await montarLogado();
    const { supabase } = await import("@/lib/supabase");
    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });
    anotacao.registrarPagamentoDaContaNaTela();
    const estado = ultimoEstado(aoAtualizar)!;
    await act(async () => {
      await estado.logout();
      await esperarMicrotarefas();
    });
    expect(anotacao.haAvisoDeSessaoQueCaiu()).toBe(true);
  });
});
