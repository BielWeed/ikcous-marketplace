// @vitest-environment jsdom
//
// Regressões do Achado 1 — recuperação de senha no navegador fora do PWA:
// 1) Com outra Conta B em cache no navegador, abrir o link da Conta A em rede
//    lenta NUNCA pode hidratar Conta B, preencher o e-mail oculto de B,
//    liberar "ATUALIZAR SENHA" nem chamar `updateUser`/`signOut` sobre B;
//    e quando a sessão de A chegar por `SIGNED_IN` (sem/antes de
//    `PASSWORD_RECOVERY`), o modo de troca segue ativo para A (sem derrubar
//    para o Perfil) e os dados locais de B são limpos.
// 2) Sem sessão em cache em rede fraca ou falha transitória, a tela mostra
//    validação / erro de conexão com "TENTAR NOVAMENTE" — nunca libera envio
//    prematuro nem acusa "Este link expirou ou já foi usado".
import { act, useContext, useEffect } from "react";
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
      setSession: vi.fn(),
      exchangeCodeForSession: vi.fn(),
      signOut: vi.fn(),
      updateUser: vi.fn(),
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
              error: { message: "não usado neste teste" },
            }),
        }),
      }),
    })),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja Teste",
      storeCity: "Sao Paulo",
      storeState: "SP",
    },
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function criarArmazemFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, String(valor));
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

/** JWT de fixture (sem assinatura real) contendo apenas `sub` no payload. */
function jwtFicticio(sub: string): string {
  const codificar = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
  return `${codificar({ alg: "HS256", typ: "JWT" })}.${codificar({ sub })}.assinatura-teste`;
}

function definirValorDeCampo(input: HTMLInputElement, valor: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  descriptor?.set?.call(input, valor);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

interface Snapshot {
  user: { id: string; email?: string } | null;
  isPasswordRecovery: boolean;
  estadoDaRecuperacao: string;
  linkDeRecuperacaoVencido: boolean;
  updatePassword: (novaSenha: string) => Promise<boolean>;
}

describe("Recuperação de senha — conta certa e rede fraca", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("sem-rede-no-teste")),
    );
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    window.history.replaceState({}, "", "/");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    window.history.replaceState({}, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar({
    endereco,
    getSessionImpl,
    esperarTick = true,
  }: {
    endereco: string;
    getSessionImpl: () => Promise<unknown>;
    esperarTick?: boolean;
  }) {
    window.history.replaceState({}, "", endereco);
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { AuthView } = await import("@/views/shared/AuthView");
    const { supabase } = await import("@/lib/supabase");
    const { toast } = await import("sonner");

    vi.mocked(supabase.auth.getSession).mockImplementation(
      getSessionImpl as never,
    );
    vi.mocked(supabase.auth.getUser).mockResolvedValue({
      data: { user: null },
      error: null,
    } as never);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: false,
      error: null,
    } as never);

    let emitirAuth: (evento: string, sessao: unknown) => Promise<void> =
      async () => {};
    vi.mocked(supabase.auth.onAuthStateChange).mockImplementation(
      (callback: any) => {
        emitirAuth = async (evento, sessao) => {
          await callback(evento, sessao);
        };
        return {
          data: {
            subscription: {
              id: "assinatura-teste",
              callback,
              unsubscribe: vi.fn(),
            },
          },
        };
      },
    );

    let ultimo: Snapshot | undefined;
    const onNavigate = vi.fn();
    const onSuccess = vi.fn();

    function Sonda() {
      const ctx = useContext(AuthContext);
      const retrato: Snapshot = {
        user: ctx.user as Snapshot["user"],
        isPasswordRecovery: ctx.isPasswordRecovery,
        estadoDaRecuperacao: ctx.estadoDaRecuperacao,
        linkDeRecuperacaoVencido: ctx.linkDeRecuperacaoVencido,
        updatePassword: ctx.updatePassword,
      };
      useEffect(() => {
        ultimo = retrato;
      });
      return null;
    }

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda />
          <AuthView onNavigate={onNavigate} onSuccess={onSuccess} />
        </AuthProvider>,
      );
    });
    if (esperarTick) {
      await act(async () => {
        await esperarMicrotarefas();
      });
    }

    return {
      supabase,
      toast: toast as unknown as {
        error: ReturnType<typeof vi.fn>;
        success: ReturnType<typeof vi.fn>;
      },
      onNavigate,
      onSuccess,
      estado: () => ultimo as Snapshot,
      emitir: async (evento: string, sessao: unknown) => {
        await act(async () => {
          await emitirAuth(evento, sessao);
          await Promise.resolve();
        });
      },
    };
  }

  it("Cenário 1a: com Conta B em cache e link da Conta A pendente na rede, não hidrata B, não libera o botão e bloqueia updatePassword", async () => {
    localStorage.setItem(
      "sb-teste-auth-token",
      JSON.stringify({
        access_token: "token-cache-conta-b",
        user: { id: "conta-b", email: "conta-b@exemplo.com" },
      }),
    );

    const tokenA = jwtFicticio("conta-a");
    const { supabase, estado } = await montar({
      endereco: `/auth?type=recovery#access_token=${tokenA}&refresh_token=ref-a&type=recovery`,
      getSessionImpl: () => new Promise(() => {}),
    });

    expect(estado().isPasswordRecovery).toBe(true);
    expect(estado().estadoDaRecuperacao).toBe("validando");
    expect(estado().user).toBeNull();
    expect(hospedeiro.textContent).toContain("Nova Senha");
    expect(hospedeiro.textContent).toContain(
      "Confirmando seu link de recuperação",
    );
    expect(
      hospedeiro.querySelector(
        'input[type="email"][value="conta-b@exemplo.com"]',
      ),
    ).toBeNull();
    expect(hospedeiro.querySelector("form")).toBeNull();
    expect(hospedeiro.textContent).not.toContain("ATUALIZAR SENHA");
    // Não grava marca aberta (`uid: null`) enquanto Conta B está no localStorage:
    // recarregar antes de A validar não pode colocar Conta B em recuperação.
    const { recuperacaoEmAndamento } = await import(
      "@/lib/recuperacao-de-senha-em-andamento"
    );
    expect(recuperacaoEmAndamento("conta-b")).toBe(false);

    let trocou = true;
    await act(async () => {
      trocou = await estado().updatePassword("NovaSenhaSegura1");
    });

    expect(trocou).toBe(false);
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("Cenário 1b: ignora INITIAL_SESSION/TOKEN_REFRESHED da Conta B; quando SIGNED_IN da Conta A chega sem PASSWORD_RECOVERY, mantém Nova Senha para A e limpa dados locais de B", async () => {
    localStorage.setItem(
      "sb-teste-auth-token",
      JSON.stringify({
        access_token: "token-cache-conta-b",
        user: { id: "conta-b", email: "conta-b@exemplo.com" },
      }),
    );
    localStorage.setItem("ikcous_last_shipping_cep", "01001000");

    const sessaoB = {
      access_token: "token-cache-conta-b",
      user: { id: "conta-b", email: "conta-b@exemplo.com" },
    };
    const tokenA = jwtFicticio("conta-a");
    const sessaoA = {
      access_token: tokenA,
      user: { id: "conta-a", email: "conta-a@exemplo.com" },
    };

    const { supabase, estado, emitir, onSuccess } = await montar({
      endereco: `/auth?type=recovery#access_token=${tokenA}&refresh_token=ref-a&type=recovery`,
      getSessionImpl: () =>
        Promise.resolve({ data: { session: sessaoB }, error: null }),
    });

    // getSession devolveu a Conta B velha do cache: rejeitada.
    expect(estado().user).toBeNull();
    expect(estado().estadoDaRecuperacao).toBe("validando");

    await emitir("INITIAL_SESSION", sessaoB);
    await emitir("TOKEN_REFRESHED", {
      ...sessaoB,
      access_token: "token-renovado-conta-b",
    });
    expect(estado().user).toBeNull();
    expect(estado().isPasswordRecovery).toBe(true);
    expect(estado().estadoDaRecuperacao).toBe("validando");
    expect(onSuccess).not.toHaveBeenCalled();

    // Chega SIGNED_IN da Conta A SEM/ANTES de PASSWORD_RECOVERY.
    await emitir("SIGNED_IN", sessaoA);
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(estado().isPasswordRecovery).toBe(true);
    expect(estado().estadoDaRecuperacao).toBe("pronta");
    expect(estado().user?.id).toBe("conta-a");
    expect(onSuccess).not.toHaveBeenCalled();
    expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();

    const emailOculto = hospedeiro.querySelector<HTMLInputElement>(
      'input[type="email"][name="email"]',
    );
    expect(emailOculto?.value).toBe("conta-a@exemplo.com");

    const campoSenha = hospedeiro.querySelector<HTMLInputElement>("#password");
    const campoConfirmacao = hospedeiro.querySelector<HTMLInputElement>(
      "#password-confirmacao",
    );
    const botaoSalvar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    );
    expect(campoSenha).not.toBeNull();
    expect(campoConfirmacao).not.toBeNull();
    expect(botaoSalvar?.disabled).toBe(false);
    expect(botaoSalvar?.textContent).toContain("ATUALIZAR SENHA");

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: sessaoA as never },
      error: null,
    });
    vi.mocked(supabase.auth.updateUser).mockResolvedValue({
      data: { user: sessaoA.user },
      error: null,
    } as never);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: null,
    } as never);

    await act(async () => {
      definirValorDeCampo(campoSenha!, "NovaSenhaSegura1");
      definirValorDeCampo(campoConfirmacao!, "NovaSenhaSegura1");
    });
    await act(async () => {
      hospedeiro
        .querySelector("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      await esperarMicrotarefas();
    });

    expect(supabase.auth.updateUser).toHaveBeenCalledWith({
      password: "NovaSenhaSegura1",
    });
    expect(onSuccess).toHaveBeenCalledWith("recuperacao");
  });

  it("Defesa em profundidade: se outra aba trocar a sessão para Conta B antes do envio, updatePassword aborta sem chamar updateUser", async () => {
    const tokenA = jwtFicticio("conta-a");
    const sessaoA = {
      access_token: tokenA,
      user: { id: "conta-a", email: "conta-a@exemplo.com" },
    };
    const sessaoB = {
      access_token: "token-outra-aba-b",
      user: { id: "conta-b", email: "conta-b@exemplo.com" },
    };

    const { supabase, toast, estado, emitir } = await montar({
      endereco: `/auth?type=recovery#access_token=${tokenA}&refresh_token=ref-a&type=recovery`,
      getSessionImpl: () =>
        Promise.resolve({ data: { session: null }, error: null }),
    });

    await emitir("PASSWORD_RECOVERY", sessaoA);
    expect(estado().estadoDaRecuperacao).toBe("pronta");

    // Simula outra aba sobrescrevendo a sessão ativa no cliente antes do envio.
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: sessaoB as never },
      error: null,
    });

    let resultado = true;
    await act(async () => {
      resultado = await estado().updatePassword("NovaSenhaSegura1");
    });

    expect(resultado).toBe(false);
    expect(estado().isPasswordRecovery).toBe(false);
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/conta ativa mudou/i),
    );
  });

  it("Cenário 2a: sem cache em rede lenta (> 3 s), continua validando sem acusar link expirado e desbloqueia quando a sessão do link chega", async () => {
    vi.useFakeTimers();
    const tokenA = jwtFicticio("conta-a");
    const sessaoA = {
      access_token: tokenA,
      user: { id: "conta-a", email: "conta-a@exemplo.com" },
    };

    const { estado, emitir, toast } = await montar({
      endereco: `/auth?type=recovery#access_token=${tokenA}&refresh_token=ref-a&type=recovery`,
      getSessionImpl: () => new Promise(() => {}),
      esperarTick: false,
    });

    // Passa do timeout de 3 s do boot, mas segue dentro do prazo de 15 s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });

    expect(estado().isPasswordRecovery).toBe(true);
    expect(estado().estadoDaRecuperacao).toBe("validando");
    expect(estado().linkDeRecuperacaoVencido).toBe(false);
    expect(hospedeiro.textContent).not.toContain("ATUALIZAR SENHA");
    expect(hospedeiro.textContent).not.toMatch(/expirou|já foi usado/i);
    expect(toast.error).not.toHaveBeenCalled();

    // Sessão do link chega aos 5 s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await emitir("PASSWORD_RECOVERY", sessaoA);

    expect(estado().estadoDaRecuperacao).toBe("pronta");
    expect(estado().user?.id).toBe("conta-a");
    expect(hospedeiro.textContent).toContain("ATUALIZAR SENHA");
    expect(
      hospedeiro.querySelector<HTMLInputElement>('input[type="email"]')?.value,
    ).toBe("conta-a@exemplo.com");
  });

  it("Cenário 2b: falha transitória de rede na validação mostra aviso de conexão e TENTAR NOVAMENTE sem acusar link expirado, recuperando via setSession", async () => {
    const tokenA = jwtFicticio("conta-a");
    const sessaoA = {
      access_token: tokenA,
      user: { id: "conta-a", email: "conta-a@exemplo.com" },
    };

    const { supabase, estado } = await montar({
      endereco: `/auth?type=recovery#access_token=${tokenA}&refresh_token=ref-a&type=recovery`,
      getSessionImpl: () =>
        Promise.resolve({
          data: { session: null },
          error: {
            name: "AuthRetryableFetchError",
            status: 0,
            message: "Failed to fetch",
          },
        }),
    });

    expect(estado().isPasswordRecovery).toBe(true);
    expect(estado().estadoDaRecuperacao).toBe("erro-rede");
    expect(estado().linkDeRecuperacaoVencido).toBe(false);
    expect(hospedeiro.textContent).toMatch(/instabilidade na conexão/i);
    expect(hospedeiro.textContent).not.toMatch(/expirou|já foi usado/i);

    const botaoTentar = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("TENTAR NOVAMENTE"),
    );
    expect(botaoTentar).toBeDefined();

    vi.mocked(supabase.auth.setSession).mockResolvedValue({
      data: { session: sessaoA, user: sessaoA.user },
      error: null,
    } as never);

    await act(async () => {
      botaoTentar?.click();
      await esperarMicrotarefas();
    });

    expect(supabase.auth.setSession).toHaveBeenCalledWith({
      access_token: tokenA,
      refresh_token: "ref-a",
    });
    expect(estado().estadoDaRecuperacao).toBe("pronta");
    expect(estado().user?.id).toBe("conta-a");
    expect(hospedeiro.textContent).toContain("ATUALIZAR SENHA");
  });

  it("Controle: recusa definitiva 403 do servidor ao revalidar encaminha para Recuperar com aviso de link expirado", async () => {
    const tokenA = jwtFicticio("conta-a");

    const { supabase, estado } = await montar({
      endereco: `/auth?type=recovery#access_token=${tokenA}&refresh_token=ref-a&type=recovery`,
      getSessionImpl: () =>
        Promise.resolve({
          data: { session: null },
          error: {
            name: "AuthRetryableFetchError",
            status: 0,
            message: "Failed to fetch",
          },
        }),
    });

    const botaoTentar = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("TENTAR NOVAMENTE"),
    );
    expect(botaoTentar).toBeDefined();

    vi.mocked(supabase.auth.setSession).mockResolvedValue({
      data: { session: null, user: null },
      error: {
        status: 403,
        code: "otp_expired",
        message: "Token expired",
      },
    } as never);

    await act(async () => {
      botaoTentar?.click();
      await esperarMicrotarefas();
    });

    expect(estado().isPasswordRecovery).toBe(false);
    expect(hospedeiro.textContent).toContain("Recuperar");
    expect(hospedeiro.textContent).toMatch(/expirou ou já foi usado/i);
  });
});
