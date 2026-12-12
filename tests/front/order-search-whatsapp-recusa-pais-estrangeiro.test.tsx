// @vitest-environment jsdom
import { MENSAGEM_TELEFONE_ESTRANGEIRO } from "@/lib/telefone-br";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    generateOrderOtp: vi.fn(),
    fetchOrdersByOtp: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: () => {}, medium: () => {}, heavy: () => {} },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(el: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("OrderSearch — recusa WhatsApp de outro país na entrada", () => {
  let host: HTMLDivElement;
  let raiz: Root;

  beforeEach(async () => {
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
    act(() => raiz.unmount());
    host.remove();
  });

  const campoWhatsapp = () =>
    host.querySelector<HTMLInputElement>('[placeholder="SEU WHATSAPP"]')!;

  it("recusa +51 987 654 321 sem virar (51) 98765-4321 e limpa ao colar +55", async () => {
    const campo = campoWhatsapp();

    await act(async () => {
      digitar(campo, "+51 987 654 321");
    });

    expect(campo.value).toBe("");
    expect(campo.value).not.toBe("(51) 98765-4321");
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    const idErro = campo.getAttribute("aria-describedby") ?? "";
    const erro = document.getElementById(idErro);
    expect(erro?.getAttribute("role")).toBe("alert");
    expect(erro?.textContent?.trim()).toBe(MENSAGEM_TELEFONE_ESTRANGEIRO);

    await act(async () => {
      digitar(campo, "+55 34 99999-1234");
    });

    expect(campo.value).toBe("(34) 99999-1234");
    expect(campo.hasAttribute("aria-invalid")).toBe(false);
    expect(campo.hasAttribute("aria-describedby")).toBe(false);
    expect(erro?.isConnected).toBe(false);
  });

  it("preserva o número já digitado ao colar número estrangeiro e aceita +55 (011)", async () => {
    const campo = campoWhatsapp();

    await act(async () => {
      digitar(campo, "+55 34 99999-1234");
    });
    expect(campo.value).toBe("(34) 99999-1234");

    await act(async () => {
      digitar(campo, "+51 987 654 321");
    });

    expect(campo.value).toBe("(34) 99999-1234");
    const erro = document.getElementById(
      campo.getAttribute("aria-describedby") ?? "",
    );
    expect(erro?.textContent?.trim()).toBe(MENSAGEM_TELEFONE_ESTRANGEIRO);

    await act(async () => {
      digitar(campo, "+55 (011) 99999-8888");
    });

    expect(campo.value).toBe("(11) 99999-8888");
    expect(campo.hasAttribute("aria-invalid")).toBe(false);
    expect(erro?.isConnected).toBe(false);
  });
});
