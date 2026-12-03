// @vitest-environment jsdom
//
// L19b-2 — AdminCouponFormView:
// 1) RascunhosBufferizados: digitação em LocalBufferedInput marca dirty antes dos 200ms.
// 2) onSetDirtyRef + cleanup []: troca de referência de onSetDirty não dispara
//    onSetDirty(false) espúrio; o unmount chama o callback mais recente com false.
import { AdminCouponFormView } from "@/views/admin/AdminCouponFormView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    coupons: [],
    loading: false,
    addCoupon: vi.fn(),
    updateCoupon: vi.fn(),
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

function digitar(campo: HTMLInputElement, valor: string) {
  act(() => {
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("AdminCouponFormView — rascunho bufferizado, callback ref e unmount", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  it("marca onSetDirty(true) antes dos 200ms de debounce ao digitar no código", () => {
    const onSetDirty = vi.fn<(dirty: boolean) => void>();
    act(() => {
      raiz.render(
        <AdminCouponFormView onNavigate={vi.fn()} onSetDirty={onSetDirty} />,
      );
    });

    expect(onSetDirty).toHaveBeenLastCalledWith(false);
    onSetDirty.mockClear();

    const campoCodigo = hospedeiro.querySelector(
      "#coupon-code",
    ) as HTMLInputElement;
    expect(campoCodigo).toBeTruthy();
    digitar(campoCodigo, "PROMO");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
  });

  it("não dispara onSetDirty(false) ao trocar referência do callback e limpa no unmount", () => {
    const spy1 = vi.fn<(dirty: boolean) => void>();
    const spy2 = vi.fn<(dirty: boolean) => void>();

    act(() => {
      raiz.render(
        <AdminCouponFormView onNavigate={vi.fn()} onSetDirty={spy1} />,
      );
    });

    const campoCodigo = hospedeiro.querySelector(
      "#coupon-code",
    ) as HTMLInputElement;
    digitar(campoCodigo, "DESCONTO15");
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(spy1).toHaveBeenLastCalledWith(true);
    spy1.mockClear();

    act(() => {
      raiz.render(
        <AdminCouponFormView onNavigate={vi.fn()} onSetDirty={spy2} />,
      );
    });

    expect(spy1).not.toHaveBeenCalledWith(false);
    expect(spy2).not.toHaveBeenCalledWith(false);

    act(() => {
      raiz.unmount();
    });
    expect(spy2).toHaveBeenLastCalledWith(false);
  });
});
