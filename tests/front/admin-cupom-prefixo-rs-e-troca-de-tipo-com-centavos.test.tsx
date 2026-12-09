// @vitest-environment jsdom
//
// Dois tropeços do formulário de cupom com dinheiro:
//  1. Colar "R$ 50,00" no desconto fixo ou no mínimo de compra dava "Digite um
//     valor válido": o espaço depois do "R$" era recusado antes de o número ser
//     lido. O prefixo "R$" (com espaço comum ou espaço não separável) agora sai
//     antes da conta; "1 200,00" segue recusado (espaço no meio do número).
//  2. Cupom em % com 3+ casas (12,555), trocado para "R$ Fixo": o campo
//     mostrava "12,56", mas o valor guardado seguia 12.555 e o Salvar recusava
//     por excesso de casas, sem que redigitar "12,56" resolvesse. Ao trocar
//     para fixo o valor é arredondado para centavos, e ela salva o que vê.
import type { Coupon } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockCoupons: Coupon[] = [];
const updateCoupon = vi.fn();
const { toast } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    coupons: mockCoupons,
    addCoupon: vi.fn(),
    updateCoupon,
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { formasPagamentoEntrega: ["pix", "card", "cash"] },
  }),
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const cupom = (extra: Partial<Coupon>): Coupon =>
  ({
    id: "c1",
    code: "CUPOM",
    type: "fixed",
    value: 10,
    usageCount: 0,
    active: true,
    ...extra,
  }) as Coupon;

describe("AdminCouponFormView: prefixo R$ e troca de tipo com centavos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    updateCoupon.mockResolvedValue(undefined);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function abrir() {
    const { AdminCouponFormView } = await import(
      "@/views/admin/AdminCouponFormView"
    );
    await act(async () => {
      raiz.render(<AdminCouponFormView couponId="c1" onNavigate={vi.fn()} />);
    });
  }

  async function digitar(seletor: string, texto: string) {
    const campo = hospedeiro.querySelector(seletor) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      setter?.call(campo, texto);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  }

  async function clicar(rotulo: string) {
    const botao = Array.from(document.body.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").includes(rotulo),
    ) as HTMLButtonElement;
    await act(async () => {
      botao.click();
    });
  }

  const salvar = () => clicar("Salvar Cupom");

  for (const [rotulo, texto] of [
    ["R$ 50,00", "R$ 50,00"],
    ["R$ + espa\u00e7o n\u00e3o separ\u00e1vel + 50,00", "R$\u00a050,00"],
    ["R$50,00", "R$50,00"],
    ["r$ 50,00 min\u00fasculo", "r$ 50,00"],
  ] as const) {
    it(`desconto fixo ${rotulo} salva 50`, async () => {
      mockCoupons = [cupom({})];
      await abrir();
      await digitar("#coupon-value", texto);
      await salvar();
      expect(toast.error).not.toHaveBeenCalled();
      expect(updateCoupon).toHaveBeenCalledTimes(1);
      expect(updateCoupon.mock.calls[0][1].value).toBe(50);
    });

    it(`mínimo de compra ${rotulo} salva 50`, async () => {
      mockCoupons = [cupom({})];
      await abrir();
      await digitar("#coupon-min-purchase", texto);
      await salvar();
      expect(toast.error).not.toHaveBeenCalled();
      expect(updateCoupon).toHaveBeenCalledTimes(1);
      expect(updateCoupon.mock.calls[0][1].minPurchase).toBe(50);
    });
  }

  it('"1 200,00" continua recusado (espaço no meio do número)', async () => {
    mockCoupons = [cupom({})];
    await abrir();
    await digitar("#coupon-value", "1 200,00");
    await salvar();
    expect(toast.error).toHaveBeenCalledWith(
      "Digite um valor de desconto válido.",
    );
    expect(updateCoupon).not.toHaveBeenCalled();
  });

  it('"R$ 1 200,00" também continua recusado', async () => {
    mockCoupons = [cupom({})];
    await abrir();
    await digitar("#coupon-value", "R$ 1 200,00");
    await salvar();
    expect(updateCoupon).not.toHaveBeenCalled();
  });

  it("% com 3 casas, trocado para R$ Fixo, salva 12,56 sem erro", async () => {
    mockCoupons = [cupom({ type: "percentage", value: 10 })];
    await abrir();
    await digitar("#coupon-value", "12.555");
    await clicar("R$ Fixo");
    expect(
      (hospedeiro.querySelector("#coupon-value") as HTMLInputElement).value,
    ).toBe("12,56");
    await salvar();
    expect(toast.error).not.toHaveBeenCalled();
    expect(updateCoupon).toHaveBeenCalledTimes(1);
    expect(updateCoupon.mock.calls[0][1]).toMatchObject({
      type: "fixed",
      value: 12.56,
    });
  });

  it("% com até 2 casas, trocado para R$ Fixo, mantém o valor", async () => {
    mockCoupons = [cupom({ type: "percentage", value: 10 })];
    await abrir();
    await digitar("#coupon-value", "12.5");
    await clicar("R$ Fixo");
    await salvar();
    expect(toast.error).not.toHaveBeenCalled();
    expect(updateCoupon.mock.calls[0][1]).toMatchObject({
      type: "fixed",
      value: 12.5,
    });
  });
});
