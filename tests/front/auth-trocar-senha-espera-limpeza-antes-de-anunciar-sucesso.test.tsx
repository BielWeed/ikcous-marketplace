// @vitest-environment jsdom
//
// Regressão: em rede lenta, `updatePassword` disparava o toast verde de sucesso
// e desligava `isPasswordRecovery` ANTES de esperar `encerrarOutrasSessoesDaConta`
// (até 30 s). O toast sumia enquanto o spinner seguia girando e os campos
// ficavam travados, e `AuthView` sem `?origem=painel` desmontava antes do
// retorno de `updatePassword`.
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
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      updateUser: vi.fn(),
      resend: vi.fn(),
      resetPasswordForEmail: vi.fn(),
    },
    rpc: vi.fn(),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: null,
              error: { message: "não usado neste teste" },
            }),
        }),
      }),
    })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function criarArmazemFake() {
  const dados = new Map<string, string>();
  return {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      dados.set(chave, valor);
    },
    removeItem: (chave: string) => {
      dados.delete(chave);
    },
    clear: () => {
      dados.clear();
    },
    key: (index: number) => Array.from(dados.keys()).at(index) ?? null,
    get length() {
      return dados.size;
    },
  };
}

interface Snapshot {
  isPasswordRecovery: boolean;
  updatePassword: (novaSenha: string) => Promise<boolean>;
}

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: React.Context<any>;
  readonly aoAtualizar: (snapshot: Snapshot) => void;
}) {
  const ctx = useContext(authContext) as Snapshot;
  aoAtualizar({
    isPasswordRecovery: ctx.isPasswordRecovery,
    updatePassword: ctx.updatePassword,
  });
  return null;
}

describe("updatePassword — não anuncia sucesso nem desliga isPasswordRecovery antes da limpeza terminar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    window.history.replaceState(null, "", "/auth?type=recovery");
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    window.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  async function montar() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    const { toast } = await import("sonner");

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: {
        session: {
          access_token: "token-teste",
          user: { id: "user-1" },
        } as never,
      },
      error: null,
    });
    vi.mocked(supabase.auth.getUser).mockResolvedValue({
      data: { user: { id: "user-1" } as never },
      error: null,
    });
    vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    } as unknown as ReturnType<typeof supabase.auth.onAuthStateChange>);

    let ultimo: Snapshot | undefined;
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda
            authContext={AuthContext}
            aoAtualizar={(snap) => {
              ultimo = snap;
            }}
          />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    return {
      supabase,
      toast,
      lerEstado: () => ultimo as Snapshot,
    };
  }

  it("enquanto signOut({ scope: 'others' }) pende, toast.success não dispara e isPasswordRecovery segue true", async () => {
    const { supabase, toast, lerEstado } = await montar();
    expect(lerEstado().isPasswordRecovery).toBe(true);

    vi.mocked(supabase.auth.updateUser).mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    } as never);

    let resolverSignOut!: (valor: { error: null }) => void;
    vi.mocked(supabase.auth.signOut).mockReturnValue(
      new Promise<{ error: null }>((resolve) => {
        resolverSignOut = resolve;
      }) as never,
    );

    const deleteOk = vi.fn().mockResolvedValue({ error: null });
    vi.mocked(supabase.from).mockImplementation(((tabela: string) => {
      if (tabela === "push_subscriptions") {
        const encadeavel: Record<string, unknown> = {};
        encadeavel.eq = () => encadeavel;
        encadeavel.neq = () => encadeavel;
        // biome-ignore lint/suspicious/noThenProperty: mock thenable do Supabase
        encadeavel.then = (
          onFulfilled: (v: unknown) => unknown,
          onRejected?: (e: unknown) => unknown,
        ) => deleteOk().then(onFulfilled, onRejected);
        return { delete: () => encadeavel };
      }
      return {
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      };
    }) as never);

    let resultado: boolean | undefined;
    let promessa!: Promise<boolean>;
    await act(async () => {
      promessa = lerEstado()
        .updatePassword("NovaSenhaSegura1")
        .then((valor) => {
          resultado = valor;
          return valor;
        });
      await esperarMicrotarefas();
    });

    expect(supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({
      scope: "others",
    });
    expect(resultado).toBeUndefined();
    expect(toast.success).not.toHaveBeenCalled();
    expect(lerEstado().isPasswordRecovery).toBe(true);

    await act(async () => {
      resolverSignOut({ error: null });
      await promessa;
    });

    expect(resultado).toBe(true);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(lerEstado().isPasswordRecovery).toBe(false);
  });

  it("enquanto DELETE push_subscriptions pende, toast.success ainda não dispara e isPasswordRecovery segue true", async () => {
    const { supabase, toast, lerEstado } = await montar();
    expect(lerEstado().isPasswordRecovery).toBe(true);

    vi.mocked(supabase.auth.updateUser).mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    } as never);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: null,
    } as never);

    let resolverDelete!: (valor: { error: null }) => void;
    const deletePendente = new Promise<{ error: null }>((resolve) => {
      resolverDelete = resolve;
    });
    vi.mocked(supabase.from).mockImplementation(((tabela: string) => {
      if (tabela === "push_subscriptions") {
        const encadeavel: Record<string, unknown> = {};
        encadeavel.eq = () => encadeavel;
        encadeavel.neq = () => encadeavel;
        // biome-ignore lint/suspicious/noThenProperty: mock thenable do Supabase
        encadeavel.then = (
          onFulfilled: (v: unknown) => unknown,
          onRejected?: (e: unknown) => unknown,
        ) => deletePendente.then(onFulfilled, onRejected);
        return { delete: () => encadeavel };
      }
      return {
        select: () => ({
          eq: () => ({
            single: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      };
    }) as never);

    let resultado: boolean | undefined;
    let promessa!: Promise<boolean>;
    await act(async () => {
      promessa = lerEstado()
        .updatePassword("NovaSenhaSegura1")
        .then((valor) => {
          resultado = valor;
          return valor;
        });
      await esperarMicrotarefas();
    });

    expect(resultado).toBeUndefined();
    expect(toast.success).not.toHaveBeenCalled();
    expect(lerEstado().isPasswordRecovery).toBe(true);

    await act(async () => {
      resolverDelete({ error: null });
      await promessa;
    });

    expect(resultado).toBe(true);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(lerEstado().isPasswordRecovery).toBe(false);
  });
});
