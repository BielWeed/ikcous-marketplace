// @vitest-environment jsdom
//
// Cliques repetidos no mesmo tick em "Salvar Cupom" ou em "Salvar mesmo assim"
// não podem disparar duas gravações em paralelo (addCoupon duplicado ou
// updateCoupon com falso conflito otimista quando o desconto mudou).
import type { Coupon } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockCoupons: Coupon[] = [];
const updateCoupon = vi.fn();
const addCoupon = vi.fn();

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    coupons: mockCoupons,
    loading: false,
    addCoupon,
    updateCoupon,
    alcanceSuportado: false,
    alcanceSondado: true,
    listarClientesDoCupom: vi.fn(),
    definirClientesDoCupom: vi.fn(),
    buscarClientesParaCupom: vi.fn(),
    refreshCoupons: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { formasPagamentoEntrega: ["pix", "card", "cash"] },
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function adiada<T>() {
  let resolver!: (valor: T) => void;
  const promessa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const cupomBase = (extra: Partial<Coupon> = {}): Coupon => ({
  id: "c1",
  code: "PROMO10",
  type: "percentage",
  value: 10,
  usageCount: 0,
  active: true,
  ...extra,
});

describe("AdminCouponFormView — trava síncrona contra duplo clique", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
    mockCoupons = [];
    updateCoupon.mockReset();
    addCoupon.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    mockCoupons = [];
    vi.useRealTimers();
  });

  async function abrirTela(couponId?: string) {
    const { AdminCouponFormView } = await import(
      "@/views/admin/AdminCouponFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminCouponFormView couponId={couponId} onNavigate={vi.fn()} />,
      );
    });
  }

  function digitar(id: string, valor: string) {
    const el = hospedeiro.querySelector(id) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    setter?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }

  const botaoPorTexto = (texto: string) =>
    Array.from(document.body.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(texto),
    ) as HTMLButtonElement | undefined;

  it("duplo clique no mesmo tick em Salvar Cupom (novo) chama addCoupon só uma vez", async () => {
    const pendente = adiada<{ id: string } | null>();
    addCoupon.mockReturnValue(pendente.promessa);
    await abrirTela(undefined);

    await act(async () => {
      digitar("#coupon-code", "NATAL20");
      digitar("#coupon-value", "20");
    });

    const botao = botaoPorTexto("Salvar Cupom");
    expect(botao).toBeDefined();

    await act(async () => {
      botao?.click();
      botao?.click();
    });

    expect(addCoupon).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendente.resolver({ id: "novo-1" });
    });
  });

  it("duplo clique no mesmo tick em Salvar Cupom (edição com desconto mexido) chama updateCoupon só uma vez", async () => {
    const pendente = adiada<undefined>();
    updateCoupon.mockReturnValue(pendente.promessa);
    mockCoupons = [cupomBase()];
    await abrirTela("c1");

    await act(async () => {
      digitar("#coupon-value", "25");
    });

    const botao = botaoPorTexto("Salvar Cupom");
    await act(async () => {
      botao?.click();
      botao?.click();
    });

    expect(updateCoupon).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendente.resolver(undefined);
    });
  });

  it("duplo clique no mesmo tick em 'Salvar mesmo assim' dispara uma gravação só e desabilita o botão", async () => {
    const pendente = adiada<undefined>();
    updateCoupon.mockReturnValue(pendente.promessa);
    mockCoupons = [cupomBase()];
    await abrirTela("c1");

    await act(async () => {
      digitar("#coupon-valid-until", "2026-11-20");
    });
    await act(async () => {
      botaoPorTexto("Salvar Cupom")?.click();
    });

    const confirmar = botaoPorTexto("Salvar mesmo assim");
    expect(confirmar).toBeDefined();

    await act(async () => {
      confirmar?.click();
      confirmar?.click();
    });

    expect(updateCoupon).toHaveBeenCalledTimes(1);
    expect(botaoPorTexto("Salvar mesmo assim")).toBeUndefined();
    expect(botaoPorTexto("Salvando...")?.disabled).toBe(true);

    await act(async () => {
      pendente.resolver(undefined);
    });
  });
});
