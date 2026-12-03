// @vitest-environment jsdom
//
// Painel > Cupons:
//  - `copiadoTimerRef` em `handleCopyCode` substitui o timer anterior ao copiar
//    outro cupom antes dos 2 s, limpa ao desativar a aba (`!active`) e no
//    unmount.
import type { Coupon } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const h = vi.hoisted(() => ({
  coupons: [] as Coupon[],
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    coupons: h.coupons,
    loading: false,
    erroDaListagem: null,
    updateCoupon: vi.fn(),
    deleteCoupon: vi.fn(),
    refreshCoupons: vi.fn(),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableCoupons: true },
    isLoaded: true,
    updateConfig: vi.fn(),
    refresh: vi.fn(),
    configIndisponivel: false,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({ toast: h.toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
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

describe("AdminCouponsView — substituição e cleanup de copiadoTimerRef", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    Object.defineProperty(window.navigator, "clipboard", {
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      configurable: true,
    });
    h.coupons = [cupomFake("c-1", "PRIMEIRO10"), cupomFake("c-2", "SEGUNDO20")];
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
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
    vi.restoreAllMocks();
    vi.useRealTimers();
    Reflect.deleteProperty(window.navigator, "clipboard");
    vi.unstubAllGlobals();
    h.coupons = [];
  });

  afterAll(async () => {
    expect(vi.isFakeTimers()).toBe(false);
    expect(vi.isMockFunction(globalThis.setTimeout)).toBe(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1);
    });
  });

  async function renderizar(active: boolean) {
    const { AdminCouponsView } = await import("@/views/admin/AdminCouponsView");
    await act(async () => {
      raiz.render(<AdminCouponsView active={active} onNavigate={vi.fn()} />);
    });
  }

  function botaoCopiar(code: string) {
    return hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="Copiar código ${code}"]`,
    );
  }

  function estaComCheck(code: string) {
    return Boolean(botaoCopiar(code)?.querySelector(".text-emerald-300"));
  }

  it("copiar segundo cupom antes de 2s substitui o timer anterior sem apagar o novo check antes da hora", async () => {
    await renderizar(true);

    await act(async () => {
      botaoCopiar("PRIMEIRO10")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(estaComCheck("PRIMEIRO10")).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    await act(async () => {
      botaoCopiar("SEGUNDO20")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(estaComCheck("SEGUNDO20")).toBe(true);

    // t = 2100ms (passou dos 2000ms do 1o clique, mas só 600ms desde o 2o clique)
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
    expect(estaComCheck("SEGUNDO20")).toBe(true);

    // Passados os 2000ms do 2o clique, o check apaga
    await act(async () => {
      vi.advanceTimersByTime(1400);
    });
    expect(estaComCheck("SEGUNDO20")).toBe(false);
  });

  it("desativar a aba (!active) limpa o timer pendente e não apaga uma cópia feita ao voltar", async () => {
    await renderizar(true);

    await act(async () => {
      botaoCopiar("PRIMEIRO10")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(estaComCheck("PRIMEIRO10")).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    await renderizar(false);
    expect(estaComCheck("PRIMEIRO10")).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    await renderizar(true);

    await act(async () => {
      botaoCopiar("SEGUNDO20")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(estaComCheck("SEGUNDO20")).toBe(true);

    // t = 2100ms desde o 1o clique (1100ms desde o 2o): sem cleanup, o timer do 1o clique apagaria SEGUNDO20
    await act(async () => {
      vi.advanceTimersByTime(1100);
    });
    expect(estaComCheck("SEGUNDO20")).toBe(true);
  });

  it("unmount com timer de cópia pendente chama clearTimeout com o timer da cópia", async () => {
    const setSpy = vi.spyOn(globalThis, "setTimeout");
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    await renderizar(true);
    setSpy.mockClear();

    await act(async () => {
      botaoCopiar("PRIMEIRO10")?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(estaComCheck("PRIMEIRO10")).toBe(true);
    const indice = setSpy.mock.calls.findIndex(([, delay]) => delay === 2000);
    expect(indice).toBeGreaterThanOrEqual(0);
    const handleCopiado = setSpy.mock.results.at(indice)?.value;
    clearSpy.mockClear();

    await act(async () => {
      raiz.unmount();
    });

    expect(clearSpy).toHaveBeenCalledWith(handleCopiado);
  });

  it("unmount com clipboard writeText ainda pendente não agenda timer nem atualiza estado após desmontar", async () => {
    const erroDeConsole = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    let resolverClipboard!: () => void;
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolverClipboard = resolve;
        }),
    );
    Object.defineProperty(window.navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const setSpy = vi.spyOn(globalThis, "setTimeout");
    try {
      await renderizar(true);
      setSpy.mockClear();

      await act(async () => {
        botaoCopiar("PRIMEIRO10")?.click();
      });
      expect(writeText).toHaveBeenCalledWith("PRIMEIRO10");
      expect(setSpy.mock.calls.some(([, delay]) => delay === 2000)).toBe(false);

      await act(async () => {
        raiz.unmount();
      });

      await act(async () => {
        resolverClipboard();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(setSpy.mock.calls.some(([, delay]) => delay === 2000)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(h.toast.success).not.toHaveBeenCalled();
      expect(h.toast.error).not.toHaveBeenCalled();
      expect(erroDeConsole).not.toHaveBeenCalled();
    } finally {
      setSpy.mockRestore();
      erroDeConsole.mockRestore();
    }
  });
});
