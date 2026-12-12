// @vitest-environment jsdom
import { AuthView } from "@/views/shared/AuthView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

const signUp = vi.fn();
const resetPassword = vi.fn();

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    login: vi.fn(),
    signUp,
    resetPassword,
    updatePassword: vi.fn(),
    resendConfirmationEmail: vi.fn(),
    isPasswordRecovery: false,
    setIsPasswordRecovery: vi.fn(),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/google-login", () => ({
  googleLigadoNestaLoja: async () => false,
  navegadorInternoDaMeta: () => false,
  mensagemComDicaGoogle: (mensagem: string) => mensagem,
}));

vi.mock("@/lib/passkey-login", () => ({
  passkeyLigadoNestaLoja: async () => false,
  mensagemDoErroDePasskey: () => "",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CLASSES_DA_RAIZ =
  "pb-customer relative flex min-h-full w-full flex-shrink-0 flex-col items-center justify-center overflow-hidden overflow-clip bg-white p-6";

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botaoPorTexto(host: HTMLElement, texto: string): HTMLButtonElement {
  const botao = [...host.querySelectorAll("button")].find(
    (elemento) => elemento.textContent?.trim() === texto,
  );
  expect(botao, `botão "${texto}" deveria existir`).toBeDefined();
  return botao as HTMLButtonElement;
}

describe("AuthView — telas 'Verifique seu e-mail' rolam no celular", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    signUp.mockReset().mockResolvedValue(true);
    resetPassword.mockReset().mockResolvedValue({
      success: true,
      status: "success",
      message:
        "Se este e-mail estiver cadastrado, enviamos um link de recuperação.",
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("pós-cadastro: min-h-full, pb-customer e overflow-clip", async () => {
    await act(async () => root.render(<AuthView onNavigate={vi.fn()} />));
    await act(async () => botaoPorTexto(host, "CADASTRO").click());
    await act(async () => {
      digitar("fullName", "Pessoa Teste");
      digitar("phone", "11999999999");
      digitar("email", "pessoa@example.com");
      digitar("password", "senha12345");
    });
    await act(async () => botaoPorTexto(host, "FINALIZAR REGISTRO").click());

    const pagina = host.firstElementChild as HTMLElement;
    expect(pagina.dataset.acessoDesktop).toBe("cliente");
    expect(pagina.dataset.acessoEstado).toBe("confirmacao");
    // No celular o conteúdo pode passar da altura do <main>: `min-h-full`
    // deixa a raiz crescer para o <main> rolar, `pb-customer` libera espaço
    // acima da BottomNav fixa e `overflow-clip` recorta os brilhos sem criar
    // outro contêiner de rolagem (`overflow-hidden` fica só como reserva).
    expect(classesDoCelular(pagina.className)).toBe(CLASSES_DA_RAIZ);
    expect(pagina.classList.contains("h-full")).toBe(false);
    expect(pagina.classList.contains("min-h-full")).toBe(true);
    expect(pagina.classList.contains("pb-customer")).toBe(true);
    expect(pagina.classList.contains("overflow-clip")).toBe(true);
    expect(pagina.classList.contains("justify-center")).toBe(true);
    expect(host.textContent).toContain("Verifique seu e-mail");
    expect(botaoPorTexto(host, "Retornar ao Login")).toBeDefined();
    expect(botaoPorTexto(host, "Reenviar em 60s")).toBeDefined();
    expect(botaoPorTexto(host, "Explorar a loja")).toBeDefined();
  });

  it("pós-recuperação: min-h-full, pb-customer e overflow-clip", async () => {
    await act(async () => root.render(<AuthView onNavigate={vi.fn()} />));
    await act(async () => botaoPorTexto(host, "Esqueceu?").click());
    await act(async () => digitar("email", "pessoa@example.com"));
    await act(async () => botaoPorTexto(host, "SOLICITAR LINK").click());

    const pagina = host.firstElementChild as HTMLElement;
    expect(pagina.dataset.acessoDesktop).toBe("cliente");
    expect(pagina.dataset.acessoEstado).toBe("link-recuperacao");
    expect(classesDoCelular(pagina.className)).toBe(CLASSES_DA_RAIZ);
    expect(pagina.classList.contains("h-full")).toBe(false);
    expect(pagina.classList.contains("min-h-full")).toBe(true);
    expect(pagina.classList.contains("pb-customer")).toBe(true);
    expect(pagina.classList.contains("overflow-clip")).toBe(true);
    expect(pagina.classList.contains("justify-center")).toBe(true);
    expect(host.textContent).toContain("Verifique seu e-mail");
    expect(botaoPorTexto(host, "Voltar para o Login")).toBeDefined();
    expect(botaoPorTexto(host, "Reenviar link")).toBeDefined();
    expect(botaoPorTexto(host, "Corrigir e-mail")).toBeDefined();
  });
});
