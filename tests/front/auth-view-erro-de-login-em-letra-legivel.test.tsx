// @vitest-environment jsdom
//
// Caça da cliente de 55 a 65 anos (02/12/2026), achado 4: o erro de login --
// a linha que ela mais vai ver ao errar a senha digitada às cegas -- saía em
// 10 px, MAIÚSCULO e com letras espaçadas, a linha mais difícil de ler da tela.
// Agora sai em 14 px, com a frase escrita como frase. A mesma faixa vale para o
// aviso do link vencido, que usava o mesmo estilo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const login = vi.fn();

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    login,
    signUp: vi.fn(),
    resetPassword: vi.fn(),
    updatePassword: vi.fn(),
    resendConfirmationEmail: vi.fn(),
    isPasswordRecovery: false,
    setIsPasswordRecovery: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AuthView -- o erro de login se lê sem esforço", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    login.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  it("e-mail ou senha incorretos aparece em letra de 14 px, sem maiúscula forçada nem letras espaçadas", async () => {
    login.mockResolvedValue({ success: false, error: { status: 400 } });
    const { AuthView } = await import("@/views/shared/AuthView");
    await act(async () => {
      raiz.render(<AuthView onNavigate={vi.fn()} />);
    });
    await act(async () => {
      digitar("email", "alguem@example.com");
      digitar("password", "senha-errada-1");
    });
    const form = document.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.requestSubmit();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const alerta = [...document.querySelectorAll('[role="alert"]')].find((el) =>
      /incorretos/i.test(el.textContent ?? ""),
    );
    expect(alerta).toBeDefined();
    const classes = (alerta as HTMLElement).className.split(" ");
    expect(classes).toContain("text-sm");
    expect(classes).not.toContain("text-[10px]");
    expect(classes).not.toContain("uppercase");
    expect(classes).not.toContain("tracking-widest");
  });

  it("o aviso do link vencido usa a mesma letra legível (lido do fonte: só nasce com o link do e-mail)", async () => {
    const { readFileSync } = await import("node:fs");
    const fonte = readFileSync("src/views/shared/AuthView.tsx", "utf8");
    const aviso = fonte.match(
      /role="alert"\s*className="([^"]*)"\s*>\s*\{avisoDoLink\}/,
    );
    expect(aviso).not.toBeNull();
    const classes = aviso![1].split(" ");
    expect(classes).toContain("text-sm");
    expect(classes).not.toContain("text-[10px]");
    expect(classes).not.toContain("uppercase");
  });
});
