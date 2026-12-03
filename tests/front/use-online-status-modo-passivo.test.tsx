// @vitest-environment jsdom
//
// Escala 300 (Lote B1): `useOnlineStatus({ passivo: true })` na vitrine fora
// do checkout. Usa store passiva separada (apenas `navigator.onLine` e eventos
// `online`/`offline` de `window`), com ZERO `fetch` e ZERO `setInterval`.

import type { Address, CartItem } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function importarHookLimpo() {
  vi.resetModules();
  vi.doUnmock("@/hooks/useOnlineStatus");
  return import("@/hooks/useOnlineStatus");
}

const ENDERECO_EXEMPLO: Address = {
  id: "end-1",
  user_id: "usr-1",
  name: "Casa",
  recipient_name: "Maria Silva",
  cep: "38500-000",
  street: "Rua das Flores",
  number: "100",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: null,
  is_default: true,
};

const CARRINHO_EXEMPLO: CartItem[] = [
  {
    product: {
      id: "prod-1",
      name: "Camiseta Teste",
      description: "",
      price: 79.9,
      images: [],
      category: "Roupas",
      stock: 5,
      sold: 0,
      isActive: true,
      isBestseller: false,
      freeShipping: false,
      createdAt: new Date(0).toISOString(),
    },
    quantity: 1,
  },
];

describe("useOnlineStatus({ passivo: true }) — modo passivo sem sonda periódica", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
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
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function lido(id: string): string {
    return (document.querySelector(`[data-testid="${id}"]`) as HTMLElement)
      .textContent as string;
  }

  it("dispara 0 fetch no mount e em 60_000 ms, reagindo na hora a offline e online", async () => {
    const { useOnlineStatus } = await importarHookLimpo();

    function SondaPassiva() {
      const offline = useOnlineStatus({ passivo: true });
      return <span data-testid="passivo">{String(offline)}</span>;
    }

    const fetchMock = vi.fn().mockResolvedValue({ status: 200 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();

    await act(async () => {
      raiz.render(<SondaPassiva />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(lido("passivo")).toBe("false");
    expect(fetchMock).toHaveBeenCalledTimes(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(0);

    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(lido("passivo")).toBe("true");
    expect(fetchMock).toHaveBeenCalledTimes(0);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(lido("passivo")).toBe("false");
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("lê navigator.onLine = false já no mount sem disparar fetch", async () => {
    const { useOnlineStatus } = await importarHookLimpo();

    function SondaPassiva() {
      const offline = useOnlineStatus({ passivo: true });
      return <span data-testid="passivo">{String(offline)}</span>;
    }

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);

    await act(async () => {
      raiz.render(<SondaPassiva />);
    });

    expect(lido("passivo")).toBe("true");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cleanup remove os listeners de window ao desmontar o último assinante passivo", async () => {
    const { useOnlineStatus } = await importarHookLimpo();

    function SondaPassiva({ id }: { id: string }) {
      const offline = useOnlineStatus({ passivo: true });
      return <span data-testid={id}>{String(offline)}</span>;
    }

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    await act(async () => {
      raiz.render(
        <>
          <SondaPassiva id="p1" />
          <SondaPassiva id="p2" />
        </>,
      );
    });

    expect(fetchMock).toHaveBeenCalledTimes(0);

    const onlineHandlers = addSpy.mock.calls
      .filter(([ev]) => ev === "online")
      .map(([, fn]) => fn);
    const offlineHandlers = addSpy.mock.calls
      .filter(([ev]) => ev === "offline")
      .map(([, fn]) => fn);

    expect(onlineHandlers.length).toBe(1);
    expect(offlineHandlers.length).toBe(1);

    // Sai o primeiro assinante: ainda resta p2, listeners permanecem ativos.
    await act(async () => {
      raiz.render(<SondaPassiva id="p2" />);
    });

    expect(
      removeSpy.mock.calls.some(
        ([ev, fn]) => ev === "online" && fn === onlineHandlers[0],
      ),
    ).toBe(false);
    expect(
      removeSpy.mock.calls.some(
        ([ev, fn]) => ev === "offline" && fn === offlineHandlers[0],
      ),
    ).toBe(false);

    // Sai o último assinante: os dois listeners precisam ser removidos.
    await act(async () => {
      raiz.unmount();
    });

    expect(
      removeSpy.mock.calls.some(
        ([ev, fn]) => ev === "online" && fn === onlineHandlers[0],
      ),
    ).toBe(true);
    expect(
      removeSpy.mock.calls.some(
        ([ev, fn]) => ev === "offline" && fn === offlineHandlers[0],
      ),
    ).toBe(true);
  });

  it("useOnlineStatus() sem argumento continua disparando a sonda ativa normalmente", async () => {
    const { useOnlineStatus } = await importarHookLimpo();

    function SondaAtiva() {
      const offline = useOnlineStatus();
      return <span data-testid="ativo">{String(offline)}</span>;
    }

    const fetchMock = vi.fn().mockResolvedValue({ status: 200 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.useFakeTimers();

    await act(async () => {
      raiz.render(<SondaAtiva />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(lido("ativo")).toBe("false");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("consumidores da vitrine fora do checkout chamam useOnlineStatus({ passivo: true })", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.doUnmock("@/hooks/useOnlineStatus");
    vi.doUnmock("@/lib/supabase");
    vi.doUnmock("@/hooks/useAuth");
    vi.doUnmock("@/contexts/CartContext");
    vi.doUnmock("@/contexts/StoreContext");
    vi.doUnmock("@/utils/haptic");
    vi.doUnmock("@/hooks/useVoltarFechaAFolha");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function prepararSpyDoHook() {
    vi.resetModules();
    const chamadas: unknown[][] = [];
    const fetchMock = vi.fn().mockResolvedValue({ status: 200 } as Response);
    vi.stubGlobal("fetch", fetchMock);

    vi.doMock("@/hooks/useOnlineStatus", async () => {
      const real = await vi.importActual<
        typeof import("@/hooks/useOnlineStatus")
      >("@/hooks/useOnlineStatus");
      return {
        ...real,
        useOnlineStatus: (...args: unknown[]) => {
          chamadas.push(args);
          return real.useOnlineStatus(
            ...(args as [Parameters<typeof real.useOnlineStatus>[0]]),
          );
        },
      };
    });

    vi.doMock("@/lib/supabase", () => ({
      supabase: { functions: { invoke: vi.fn() } },
    }));
    vi.doMock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
    vi.doMock("@/contexts/CartContext", () => ({
      useCartState: () => ({ freteGratis: false }),
    }));
    vi.doMock("@/contexts/StoreContext", () => ({
      useStore: () => ({
        config: {
          freeShippingMin: 0,
          storeName: "Loja Teste",
          storeCity: "Monte Carmelo",
          storeState: "MG",
        },
        isLoaded: true,
      }),
    }));
    vi.doMock("@/utils/haptic", () => ({
      haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
    }));
    vi.doMock("@/hooks/useVoltarFechaAFolha", () => ({
      useVoltarFechaAFolha: () => {},
    }));

    return { chamadas, fetchMock };
  }

  it("ShippingCalculator chama useOnlineStatus({ passivo: true }) com 0 sondas", async () => {
    vi.useFakeTimers();
    const { chamadas, fetchMock } = await prepararSpyDoHook();
    const { ShippingCalculator } = await import(
      "@/components/ui/custom/ShippingCalculator"
    );

    await act(async () => {
      raiz.render(
        <ShippingCalculator
          cart={CARRINHO_EXEMPLO}
          selectedOption={null}
          onSelectOption={() => {}}
          cepDestino=""
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(chamadas[0]).toEqual([{ passivo: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("AddressList chama useOnlineStatus({ passivo: true }) com 0 sondas", async () => {
    vi.useFakeTimers();
    const { chamadas, fetchMock } = await prepararSpyDoHook();
    const { AddressList } = await import("@/components/ui/custom/AddressList");

    await act(async () => {
      raiz.render(<AddressList addresses={[ENDERECO_EXEMPLO]} showMaps />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(chamadas[0]).toEqual([{ passivo: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it("AboutStoreView chama useOnlineStatus({ passivo: true }) com 0 sondas", async () => {
    vi.useFakeTimers();
    const { chamadas, fetchMock } = await prepararSpyDoHook();
    const { AboutStoreView } = await import("@/views/customer/AboutStoreView");

    await act(async () => {
      raiz.render(<AboutStoreView />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(chamadas[0]).toEqual([{ passivo: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });
});
