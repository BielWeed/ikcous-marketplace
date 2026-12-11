// @vitest-environment jsdom
//
// Regressão: em AuthView (Cadastro e Esqueci a senha), o Voltar do Android deve
// voltar para Entrar preservando o e-mail digitado, em vez de sair de /auth —
// sem atrapalhar a recuperação de senha (link válido ou vinda do painel) nem o
// login com Google.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  login: vi.fn(),
  signUp: vi.fn(),
  resetPassword: vi.fn(),
  resendConfirmationEmail: vi.fn(),
  updatePassword: vi.fn(),
  logout: vi.fn(),
  loginComGoogle: vi.fn(),
  isPasswordRecovery: false,
  estadoDaRecuperacao: "inativo" as const,
  setIsPasswordRecovery: vi.fn(),
  linkDeRecuperacaoVencido: false,
  limparLinkDeRecuperacaoVencido: vi.fn(),
  linkDeConfirmacaoVencido: false,
  limparLinkDeConfirmacaoVencido: vi.fn(),
  mensagemRetornoGoogle: null as string | null,
  restaurarDestinoGoogle: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://loja-falsa.supabase.co",
  lerChaveSupabase: () => "chave-publica-falsa",
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// @ts-expect-error flag de testes do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const espera = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("AuthView — Voltar do Android no Cadastro e Esqueci a senha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    auth.user = null;
    auth.isPasswordRecovery = false;
    auth.linkDeRecuperacaoVencido = false;
    auth.loginComGoogle.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ external: { google: true } }),
      }),
    );
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla Chrome");
    globalThis.history.replaceState({ view: "home" }, "", "/");
    globalThis.history.pushState(
      { view: "auth", from: "home", requested: "checkout" },
      "",
      "/auth",
    );
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    globalThis.history.replaceState(null, "", "/");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const botao = (texto: string) =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    );

  const digitarEmail = async (valor: string) => {
    const campo = hospedeiro.querySelector<HTMLInputElement>("#email");
    expect(campo).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setter.call(campo!, valor);
      campo!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const apertarVoltar = async () => {
    await act(async () => {
      globalThis.history.back();
      await espera(60);
    });
    await act(async () => {
      await espera(60);
    });
  };

  const montar = async () => {
    const { AuthView } = await import("@/views/shared/AuthView");
    await act(async () => {
      raiz.render(<AuthView onNavigate={vi.fn()} />);
    });
  };

  it("no Cadastro, Voltar do Android volta para Entrar sem apagar o e-mail e preserva o destino para o Google", async () => {
    await montar();
    await digitarEmail("maria@exemplo.com");

    await act(async () => {
      botao("CADASTRO")!.click();
    });

    expect(hospedeiro.textContent).toContain("FINALIZAR REGISTRO");
    // O destino de retorno do login com Google continua no history.state.
    expect(globalThis.history.state).toMatchObject({
      view: "auth",
      from: "home",
      requested: "checkout",
      folhaDePolitica: true,
    });
    expect(botao("Continuar com Google")).toBeDefined();

    await apertarVoltar();

    expect(globalThis.location.pathname).toBe("/auth");
    expect(hospedeiro.textContent).toContain("ENTRAR AGORA");
    expect(hospedeiro.querySelector<HTMLInputElement>("#email")?.value).toBe(
      "maria@exemplo.com",
    );

    // Próximo Voltar do Android já sai da tela de login normalmente.
    await apertarVoltar();
    expect(globalThis.location.pathname).toBe("/");
  });

  it("em Esqueci a senha, Voltar do Android volta para Entrar sem apagar o e-mail", async () => {
    await montar();
    await digitarEmail("joao@exemplo.com");

    await act(async () => {
      botao("Esqueceu?")!.click();
    });

    expect(hospedeiro.textContent).toContain("SOLICITAR LINK");
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();

    expect(globalThis.location.pathname).toBe("/auth");
    expect(hospedeiro.textContent).toContain("ENTRAR AGORA");
    expect(hospedeiro.querySelector<HTMLInputElement>("#email")?.value).toBe(
      "joao@exemplo.com",
    );
  });

  it("voltar para Entrar pelo botão de baixo consome a entrada extra sem deixar toque morto", async () => {
    await montar();
    await act(async () => {
      botao("CADASTRO")!.click();
    });
    await act(async () => {
      botao("Entrar")!.click();
      await espera(80);
    });

    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();
    await apertarVoltar();
    expect(globalThis.location.pathname).toBe("/");
  });

  it("recuperação vinda do painel (?modo=recuperar&origem=painel) não intercepta o Voltar", async () => {
    globalThis.history.replaceState(
      { view: "admin-login" },
      "",
      "/admin-login",
    );
    globalThis.history.pushState(
      { view: "auth", from: "admin-login" },
      "",
      "/auth?modo=recuperar&origem=painel",
    );

    await montar();

    expect(hospedeiro.textContent).toContain("SOLICITAR LINK");
    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();

    await apertarVoltar();
    expect(globalThis.location.pathname).toBe("/admin-login");
  });

  it("fluxo de recuperação válido (isPasswordRecovery) não empurra histórico nem apaga o hash", async () => {
    auth.isPasswordRecovery = true;
    globalThis.history.replaceState(
      { view: "auth" },
      "",
      "/auth?type=recovery#access_token=tok-1&type=recovery",
    );
    const pushSpy = vi.spyOn(globalThis.history, "pushState");

    await montar();

    expect(pushSpy).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain("ATUALIZAR SENHA");
    expect(globalThis.location.hash).toBe("#access_token=tok-1&type=recovery");
  });
});
