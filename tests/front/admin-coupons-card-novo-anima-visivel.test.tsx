// @vitest-environment jsdom
//
// Regressão da Peça 3 do Trem 8: em `motion-dom@12.34.1`, um filho
// `<motion.div variants={itemVariants}>` montado DEPOIS do container pai já ter
// animado para `visible` (ex.: `refreshCoupons(true)` silencioso no retorno à
// aba ou fetch após cache inicial) ficava preso em `opacity: 0` sob
// `<StrictMode>` quando não tinha `initial="hidden"` e `animate="visible"`
// próprios.
import type { Coupon } from "@/types";
import { StrictMode, act, useEffect, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estadoCupons = {
  lista: [] as Coupon[],
  ouvintes: new Set<() => void>(),
  definir(nova: Coupon[]) {
    this.lista = nova;
    for (const ouvir of this.ouvintes) ouvir();
  },
};

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => {
    const [, setTick] = useState(0);
    useEffect(() => {
      const ouvir = () => setTick((n) => n + 1);
      estadoCupons.ouvintes.add(ouvir);
      return () => {
        estadoCupons.ouvintes.delete(ouvir);
      };
    }, []);
    return {
      coupons: estadoCupons.lista,
      loading: false,
      erroDaListagem: null,
      updateCoupon: vi.fn(),
      deleteCoupon: vi.fn(),
      refreshCoupons: vi.fn(),
    };
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableCoupons: true },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function cupomFake(id: string, code: string): Coupon {
  return {
    id,
    code,
    type: "percentage",
    value: 10,
    usageCount: 0,
    active: true,
  };
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("AdminCouponsView — card novo em atualização silenciosa não fica preso em opacity 0", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estadoCupons.lista = [cupomFake("c1", "PRIMEIRO")];
    estadoCupons.ouvintes.clear();
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  it("cupom novo chegando sem remontar o container anima até opacity 1 sob StrictMode", async () => {
    const { AdminCouponsView } = await import("@/views/admin/AdminCouponsView");
    await act(async () => {
      raiz.render(
        <StrictMode>
          <AdminCouponsView active={true} onNavigate={vi.fn()} />
        </StrictMode>,
      );
    });
    for (let i = 0; i < 16; i++) {
      await act(async () => {
        await esperar(25);
      });
    }

    const cardInicial = hospedeiro
      .querySelector('[aria-label="Copiar código PRIMEIRO"]')
      ?.closest(".group") as HTMLElement | null;
    expect(cardInicial).not.toBeNull();
    expect(
      Number.parseFloat(cardInicial?.style.opacity || "1"),
    ).toBeGreaterThan(0.9);

    // Simula refreshCoupons(true) silencioso trazendo um cupom novo sem loading=true.
    await act(async () => {
      estadoCupons.definir([
        cupomFake("c1", "PRIMEIRO"),
        cupomFake("c2", "NOVO10"),
      ]);
    });
    for (let i = 0; i < 24; i++) {
      await act(async () => {
        await esperar(25);
      });
    }

    const cardNovo = hospedeiro
      .querySelector('[aria-label="Copiar código NOVO10"]')
      ?.closest(".group") as HTMLElement | null;
    expect(cardNovo).not.toBeNull();
    expect(Number.parseFloat(cardNovo?.style.opacity || "0")).toBeGreaterThan(
      0.9,
    );
  });
});
