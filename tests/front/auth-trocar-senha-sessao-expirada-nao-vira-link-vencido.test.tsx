// @vitest-environment jsdom
//
// Regressão: sessão expirada ao trocar a senha logada (Perfil > Segurança e
// conta) devolvia `AuthSessionMissingError` em `updatePassword`, que mentia
// "Este link expirou ou já foi usado" e acendia `linkDeRecuperacaoVencido`,
// expulsando a lojista para `/auth` no modo "Recuperar senha".
//
// Só quando o fluxo É recuperação (`isPasswordRecovery === true`) esse erro
// significa link vencido; fora dela, é sessão expirada e não pode acender
// `linkDeRecuperacaoVencido`.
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
  updatePassword: (novaSenha: string) => Promise<boolean>;
  isPasswordRecovery: boolean;
  linkDeRecuperacaoVencido: boolean;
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
    updatePassword: ctx.updatePassword,
    isPasswordRecovery: ctx.isPasswordRecovery,
    linkDeRecuperacaoVencido: ctx.linkDeRecuperacaoVencido,
  });
  return null;
}

describe("updatePassword — AuthSessionMissingError fora de recuperação não vira link expirado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    window.history.replaceState(null, "", "/");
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
  });

  async function montar(endereco: string) {
    window.history.replaceState(null, "", endereco);
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    const { toast } = await import("sonner");

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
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

  it("em /account-settings (fora de recuperação): avisa que a sessão expirou e NÃO acende linkDeRecuperacaoVencido", async () => {
    const { supabase, toast, lerEstado } = await montar("/account-settings");
    expect(lerEstado().isPasswordRecovery).toBe(false);

    vi.mocked(supabase.auth.updateUser).mockResolvedValue({
      data: { user: null },
      error: {
        name: "AuthSessionMissingError",
        message: "Auth session missing!",
        status: 400,
      },
    } as never);

    let resultado = true;
    await act(async () => {
      resultado = await lerEstado().updatePassword("NovaSenhaSegura1");
    });

    expect(resultado).toBe(false);
    expect(lerEstado().linkDeRecuperacaoVencido).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    const frase = String(vi.mocked(toast.error).mock.calls[0]?.[0] ?? "");
    expect(frase).toMatch(/sessão expirou/i);
    expect(frase).not.toMatch(/link expirou|novo link/i);
  });

  it("CONTROLE: em /auth?type=recovery (fluxo real de recuperação) continua acusando link expirado e acende linkDeRecuperacaoVencido", async () => {
    const { supabase, toast, lerEstado } = await montar("/auth?type=recovery");
    expect(lerEstado().isPasswordRecovery).toBe(true);

    vi.mocked(supabase.auth.updateUser).mockResolvedValue({
      data: { user: null },
      error: {
        name: "AuthSessionMissingError",
        message: "Auth session missing!",
        status: 400,
      },
    } as never);

    let resultado = true;
    await act(async () => {
      resultado = await lerEstado().updatePassword("NovaSenhaSegura1");
    });

    expect(resultado).toBe(false);
    expect(lerEstado().isPasswordRecovery).toBe(false);
    expect(lerEstado().linkDeRecuperacaoVencido).toBe(true);
    expect(toast.error).toHaveBeenCalledWith(
      "Este link expirou ou já foi usado. Peça um novo link.",
    );
  });
});
