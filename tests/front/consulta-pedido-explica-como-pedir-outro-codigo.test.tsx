// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { OrderSearch } from "@/components/ui/custom/OrderSearch";

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ generateOrderOtp: async () => true }),
}));
vi.mock("@/utils/haptic", () => ({ haptic: { light: () => {} } }));

it("depois de enviar o código, diz a verdade sobre os 2 envios do dia, pede para esperar e não manda reenviar à toa", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const tela = document.createElement("div");
  document.body.appendChild(tela);
  const raiz = createRoot(tela);
  const botao = (texto: string) =>
    [...tela.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
  try {
    await act(async () => {
      raiz.render(<OrderSearch abrirNoRastreio onNavigate={vi.fn()} />);
    });
    await act(async () => {
      for (const [placeholder, valor] of [
        ["SEU E-MAIL", "pessoa@example.com"],
        ["SEU WHATSAPP", "11999999999"],
        ["6 FINAIS DO ID DO PEDIDO", "abcdef"],
      ]) {
        const campo = tela.querySelector(`[placeholder="${placeholder}"]`);
        if (!campo) throw new Error(`Campo não encontrado: ${placeholder}`);
        Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        )?.set?.call(campo, valor);
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => botao("Enviar Código")?.click());
    expect(tela.textContent).toContain(
      "Código enviado para pessoa@example.com",
    );
    expect(botao("Voltar")).toBeDefined();
    // O servidor dá 2 envios de código por dia a pedido de visitante
    // (`v_teto_por_pedido_visitante`, migration 20261680000000:34), conta
    // cada reenvio, inclusive o do mesmo código, e a janela anda por até 24 h
    // (linha 134). A tela não pode mandar "reenviar" como se fosse de graça.
    expect(tela.textContent).toContain(
      "Não chegou? Confira o spam ou lixo eletrônico e espere alguns minutos antes de pedir outro. Um pedido feito sem conta tem só 2 envios de código por dia, e cada novo envio conta, mesmo que repita o mesmo código. Por isso não toque em Voltar e Enviar Código à toa. Se o envio falhar por um instante, essa tentativa também pode ser gasta. Se já usou os 2, o limite pode levar até 24 horas para liberar: fale com a loja.",
    );
    expect(tela.textContent).not.toContain("Para reenviar, toque em Voltar");
    await act(async () => botao("Voltar")?.click());
    expect(botao("Enviar Código")).toBeDefined();
  } finally {
    act(() => raiz.unmount());
    tela.remove();
    vi.unstubAllGlobals();
  }
});
