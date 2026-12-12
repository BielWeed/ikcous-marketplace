// @vitest-environment jsdom
import { MENSAGEM_TELEFONE_ESTRANGEIRO } from "@/lib/telefone-br";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    login: vi.fn(),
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
  useStore: () => ({
    config: { storeCity: "Sao Paulo", storeState: "SP" },
  }),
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

describe("AuthView — recusa WhatsApp de outro país na entrada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { AuthView } = await import("@/views/shared/AuthView");
    await act(async () => raiz.render(<AuthView onNavigate={vi.fn()} />));
    const botaoCadastro = [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "CADASTRO",
    );
    await act(async () => botaoCadastro?.click());
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  const campo = () => document.getElementById("phone") as HTMLInputElement;

  it("recusa +51 987 654 321 sem mascarar como DDD 51 e limpa ao colar +55", async () => {
    await act(async () => digitar("phone", "+51 987 654 321"));

    expect(campo().value).toBe("");
    expect(campo().value).not.toBe("(51) 98765-4321");
    expect(campo().getAttribute("aria-invalid")).toBe("true");
    expect(campo().getAttribute("aria-describedby")).toBe("phone-erro");
    expect(document.getElementById("phone-erro")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => digitar("phone", "+55 34 99999-1234"));

    expect(campo().value).toBe("(34) 99999-1234");
    expect(campo().getAttribute("aria-invalid")).toBe("false");
    expect(campo().getAttribute("aria-describedby")).toBeNull();
    expect(document.getElementById("phone-erro")).toBeNull();
  });

  it("mantém o número já preenchido ao colar outro país e aceita +55 (011)", async () => {
    await act(async () => digitar("phone", "+55 34 99999-1234"));
    expect(campo().value).toBe("(34) 99999-1234");

    await act(async () => digitar("phone", "+51 987 654 321"));

    expect(campo().value).toBe("(34) 99999-1234");
    expect(document.getElementById("phone-erro")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => digitar("phone", "+55 (011) 99999-8888"));

    expect(campo().value).toBe("(11) 99999-8888");
    expect(document.getElementById("phone-erro")).toBeNull();
  });
});
