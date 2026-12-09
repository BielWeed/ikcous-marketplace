// @vitest-environment jsdom
//
// E-mail colado com espaço invisível na entrada do PAINEL (AdminLoginView).
//
// Quem copia o e-mail de um documento ou mensagem leva junto, às vezes, um
// espaço não separável (U+00A0) ou de largura zero (U+200B) na ponta. O
// navegador só remove espaço comum de campo type="email": o endereço ficava
// inválido e o botão Entrar não fazia nada, sem dizer por quê. A tela da
// cliente (AuthView) já apara o que é COLADO; esta é a mesma regra no painel
// (tests/front/auth-email-colado-com-espaco-invisivel.test.tsx).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { login } = vi.hoisted(() => ({ login: vi.fn() }));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ login }) }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type TipoDeInsercao = "insertText" | "insertFromPaste";

function inserir(id: string, valor: string, tipo: TipoDeInsercao) {
  const campo = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(campo, valor);
  campo.dispatchEvent(
    new InputEvent("input", { bubbles: true, inputType: tipo }),
  );
}

describe("AdminLoginView — e-mail colado com espaço invisível", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    login.mockReset().mockResolvedValue({ success: true });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { AdminLoginView } = await import("@/views/admin/AdminLoginView");
    await act(async () =>
      raiz.render(<AdminLoginView onLogin={vi.fn()} onNavigate={vi.fn()} />),
    );
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  const campoEmail = () =>
    document.getElementById("admin-email") as HTMLInputElement;

  // Clique real no botão: disparar "submit" direto pularia a validação.
  const entrar = async () =>
    act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click();
    });

  it("colar o e-mail com espaço não separável no fim: o campo fica válido e o login recebe o endereço limpo", async () => {
    await act(async () => {
      inserir("admin-password", "senha12345", "insertText");
      inserir("admin-email", "lojista@example.com\u{00A0}", "insertFromPaste");
    });

    expect(campoEmail().value).toBe("lojista@example.com");
    expect(campoEmail().checkValidity()).toBe(true);
    await entrar();
    expect(login).toHaveBeenCalledExactlyOnceWith(
      "lojista@example.com",
      "senha12345",
      "admin",
    );
  });

  it("apara espaços misturados nas duas pontas e preserva as maiúsculas", async () => {
    await act(async () => {
      inserir("admin-password", "senha12345", "insertText");
      inserir(
        "admin-email",
        " \u{200B}\u{2007}Loja+A@Example.com\u{202F}\u{FEFF}\u{200B} ",
        "insertFromPaste",
      );
    });

    await entrar();
    expect(login).toHaveBeenCalledExactlyOnceWith(
      "Loja+A@Example.com",
      "senha12345",
      "admin",
    );
  });

  it("limite: espaço invisível NO MEIO do endereço não é corrigido em silêncio e o envio segue barrado", async () => {
    await act(async () => {
      inserir("admin-password", "senha12345", "insertText");
      inserir(
        "admin-email",
        "\u{200B}lo\u{200B}jista@example.com\u{00A0}",
        "insertFromPaste",
      );
    });

    expect(campoEmail().value).toBe("lo\u{200B}jista@example.com");
    expect(campoEmail().checkValidity()).toBe(false);
    await entrar();
    expect(login).not.toHaveBeenCalled();
  });

  it("limite: só o que é COLADO é aparado; o que é digitado fica como a pessoa digitou", async () => {
    await act(async () => {
      inserir("admin-password", "senha12345", "insertText");
      inserir("admin-email", "lojista@example.com\u{00A0}", "insertText");
    });

    expect(campoEmail().value).toBe("lojista@example.com\u{00A0}");
    await entrar();
    expect(login).not.toHaveBeenCalled();
  });

  it("controle: e-mail colado sem espaço nenhum entra como sempre", async () => {
    await act(async () => {
      inserir("admin-password", "senha12345", "insertText");
      inserir("admin-email", "lojista@example.com", "insertFromPaste");
    });

    await entrar();
    expect(login).toHaveBeenCalledExactlyOnceWith(
      "lojista@example.com",
      "senha12345",
      "admin",
    );
  });
});
