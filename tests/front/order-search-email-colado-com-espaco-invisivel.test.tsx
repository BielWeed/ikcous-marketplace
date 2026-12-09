// @vitest-environment jsdom
/**
 * "Rastrear sem Conta" (OrderSearch) — e-mail colado com espaço invisível.
 *
 * Quem copia o e-mail do comprovante ou de uma mensagem leva, às vezes, um
 * espaço não separável (U+00A0) ou de largura zero (U+200B) na ponta. O
 * navegador só remove espaço comum de campo type="email": o endereço ficava
 * inválido e o envio do código era barrado sem explicação. A tela de entrada
 * (AuthView) já apara o que é COLADO; esta é a mesma regra neste campo
 * (tests/front/auth-email-colado-com-espaco-invisivel.test.tsx).
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateOrderOtp = vi.fn();
const fetchOrdersByOtp = vi.fn();

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ generateOrderOtp, fetchOrdersByOtp }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: () => {}, medium: () => {}, heavy: () => {} },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type TipoDeInsercao = "insertText" | "insertFromPaste";

function inserir(
  raiz: HTMLElement,
  placeholder: string,
  valor: string,
  tipo: TipoDeInsercao,
) {
  const campo = raiz.querySelector<HTMLInputElement>(
    `[placeholder="${placeholder}"]`,
  );
  if (!campo) throw new Error(`campo não encontrado: ${placeholder}`);
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(campo, valor);
  campo.dispatchEvent(
    new InputEvent("input", { bubbles: true, inputType: tipo }),
  );
}

describe("OrderSearch — e-mail colado com espaço invisível", () => {
  let host: HTMLDivElement;
  let raiz: Root;

  beforeEach(async () => {
    generateOrderOtp.mockReset().mockResolvedValue(true);
    fetchOrdersByOtp.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    const { OrderSearch } = await import("@/components/ui/custom/OrderSearch");
    await act(async () => {
      raiz.render(<OrderSearch onNavigate={() => {}} />);
    });
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((b) => b.textContent?.trim() === "Rastrear sem Conta")
        ?.click();
    });
  });
  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    host.remove();
  });

  const campoEmail = () =>
    host.querySelector<HTMLInputElement>('[placeholder="SEU E-MAIL"]')!;

  async function preencher(email: string, tipo: TipoDeInsercao) {
    await act(async () => {
      inserir(host, "SEU E-MAIL", email, tipo);
      inserir(host, "SEU WHATSAPP", "34999999999", "insertText");
      inserir(host, "6 FINAIS DO ID DO PEDIDO", "abcdef", "insertText");
    });
  }

  // requestSubmit passa pela validação do navegador, como o botão de verdade.
  const enviar = async () =>
    act(async () => {
      host.querySelector<HTMLFormElement>("form")?.requestSubmit();
      await Promise.resolve();
      await Promise.resolve();
    });

  it("colar o e-mail com espaço não separável no fim: o campo fica válido e o código é pedido para o endereço limpo", async () => {
    await preencher("cliente@teste.com\u{00A0}", "insertFromPaste");

    expect(campoEmail().value).toBe("cliente@teste.com");
    expect(campoEmail().checkValidity()).toBe(true);
    await enviar();
    expect(generateOrderOtp).toHaveBeenCalledExactlyOnceWith(
      "cliente@teste.com",
      "34999999999",
      "abcdef",
    );
  });

  it("apara espaços misturados nas duas pontas (a caixa baixa já era feita no envio)", async () => {
    await preencher(
      " \u{200B}\u{2007}Cliente@Teste.COM\u{202F}\u{FEFF}\u{200B} ",
      "insertFromPaste",
    );

    expect(campoEmail().value).toBe("Cliente@Teste.COM");
    await enviar();
    expect(generateOrderOtp).toHaveBeenCalledExactlyOnceWith(
      "cliente@teste.com",
      "34999999999",
      "abcdef",
    );
  });

  it("limite: espaço invisível NO MEIO do endereço não é corrigido em silêncio e o envio segue barrado", async () => {
    await preencher(
      "\u{200B}clien\u{200B}te@teste.com\u{00A0}",
      "insertFromPaste",
    );

    expect(campoEmail().value).toBe("clien\u{200B}te@teste.com");
    expect(campoEmail().checkValidity()).toBe(false);
    await enviar();
    expect(generateOrderOtp).not.toHaveBeenCalled();
  });

  it("limite: só o que é COLADO é aparado; o que é digitado fica como a pessoa digitou", async () => {
    await preencher("cliente@teste.com\u{00A0}", "insertText");

    expect(campoEmail().value).toBe("cliente@teste.com\u{00A0}");
    await enviar();
    expect(generateOrderOtp).not.toHaveBeenCalled();
  });

  it("controle: e-mail colado sem espaço nenhum segue como sempre", async () => {
    await preencher("cliente@teste.com", "insertFromPaste");

    await enviar();
    expect(generateOrderOtp).toHaveBeenCalledExactlyOnceWith(
      "cliente@teste.com",
      "34999999999",
      "abcdef",
    );
  });
});
