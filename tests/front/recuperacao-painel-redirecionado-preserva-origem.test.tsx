// @vitest-environment jsdom
//
// Regressão: ao abrir `/admin` ou `/admin-*` sem sessão, `App.tsx` redireciona
// para `/auth` gravando `requested` no `history.state` sem `?origem=painel` na
// query string. Antes, `resetPassword` olhava apenas `window.location.search`,
// então a lojista lia a mensagem da cliente ("Avise a loja para ela resolver")
// em lojas sem gancho de e-mail e perdia `origem=painel` no `redirectTo`.
import {
  MENSAGEM_RECUPERACAO_ENVIO_DA_LOJA_FALHOU_PAINEL,
  MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO,
  MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO_PAINEL,
} from "@/lib/falha-de-envio-de-email";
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

interface ResultadoRecuperacao {
  success: boolean;
  status: "success" | "error";
  message?: string;
}

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: React.Context<any>;
  readonly aoAtualizar: (
    resetPassword: (email: string) => Promise<ResultadoRecuperacao>,
  ) => void;
}) {
  const ctx = useContext(authContext) as {
    resetPassword: (email: string) => Promise<ResultadoRecuperacao>;
  };
  aoAtualizar(ctx.resetPassword);
  return null;
}

const LOJA_SEM_ENVIO = {
  code: "email_address_not_authorized",
  status: 400,
  message: "email address not authorized",
};

const FALHA_ENVIO_DA_LOJA = {
  status: 500,
  message: "Error sending recovery email",
};

describe("resetPassword — redirecionamento do painel (/admin*) preserva origem=painel", () => {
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

  async function montar() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });
    vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    } as unknown as ReturnType<typeof supabase.auth.onAuthStateChange>);

    let resetPassword!: (email: string) => Promise<ResultadoRecuperacao>;
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda
            authContext={AuthContext}
            aoAtualizar={(fn) => {
              resetPassword = fn;
            }}
          />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    return { supabase, resetPassword };
  }

  it.each(["admin", "admin-orders", "admin-settings"])(
    "em /auth com history.state.requested=%s: loja sem envio mostra frase do painel e redirectTo inclui origem=painel",
    async (rotaDoPainel) => {
      const { supabase, resetPassword } = await montar();
      window.history.replaceState(
        { view: "auth", requested: rotaDoPainel },
        "",
        "/auth",
      );

      vi.mocked(supabase.auth.resetPasswordForEmail).mockResolvedValueOnce({
        data: {},
        error: LOJA_SEM_ENVIO,
      } as never);

      let resultado!: ResultadoRecuperacao;
      await act(async () => {
        resultado = await resetPassword("lojista@exemplo.test");
      });

      expect(resultado.success).toBe(false);
      expect(resultado.message).toBe(
        MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO_PAINEL,
      );
      expect(resultado.message).not.toMatch(/avise a loja/i);

      const opcoes = vi.mocked(supabase.auth.resetPasswordForEmail).mock
        .calls[0]?.[1];
      const urlDeRetorno = new URL(String(opcoes?.redirectTo));
      expect(urlDeRetorno.pathname).toBe("/auth");
      expect(urlDeRetorno.searchParams.get("type")).toBe("recovery");
      expect(urlDeRetorno.searchParams.get("origem")).toBe("painel");
    },
  );

  it("em /auth com history.state.requested='admin-orders': falha do gancho de e-mail também usa a frase do painel", async () => {
    const { supabase, resetPassword } = await montar();
    window.history.replaceState(
      {
        view: "auth",
        requested: "admin-orders",
        id: "9c05a94e-e8ba-4aed-9bbc-d76c0427f7f5",
      },
      "",
      "/auth",
    );

    vi.mocked(supabase.auth.resetPasswordForEmail).mockResolvedValueOnce({
      data: {},
      error: {
        code: "hook_timeout",
        status: 422,
        message: "Failed to reach hook",
      },
    } as never);

    let resultado!: ResultadoRecuperacao;
    await act(async () => {
      resultado = await resetPassword("lojista@exemplo.test");
    });

    expect(resultado.success).toBe(false);
    expect(resultado.message).toBe(
      MENSAGEM_RECUPERACAO_ENVIO_DA_LOJA_FALHOU_PAINEL,
    );
  });

  it.each([
    [
      "cliente vinda do perfil",
      { view: "auth", requested: "profile" },
      "/auth",
    ],
    ["entrada direta sem requested", { view: "auth" }, "/auth"],
    [
      "outra página com requested=admin",
      { view: "profile", requested: "admin" },
      "/profile",
    ],
  ])(
    "CONTROLE (%s): mantém frase de cliente e redirectTo sem origem=painel",
    async (_caso, state, caminho) => {
      const { supabase, resetPassword } = await montar();
      window.history.replaceState(state, "", caminho);

      vi.mocked(supabase.auth.resetPasswordForEmail).mockResolvedValueOnce({
        data: {},
        error: LOJA_SEM_ENVIO,
      } as never);

      let resultado!: ResultadoRecuperacao;
      await act(async () => {
        resultado = await resetPassword("cliente@exemplo.test");
      });

      expect(resultado.message).toBe(MENSAGEM_RECUPERACAO_LOJA_SEM_ENVIO);
      const opcoes = vi.mocked(supabase.auth.resetPasswordForEmail).mock
        .calls[0]?.[1];
      const urlDeRetorno = new URL(String(opcoes?.redirectTo));
      expect(urlDeRetorno.searchParams.get("origem")).toBeNull();
    },
  );
});
