// @vitest-environment jsdom
//
// No 3G lento a calculadora não pode declarar "sem conexão" nem travar o
// pedido antes de tentar chamar `calculate-shipping`. Com o modo passivo na
// vitrine (`useOnlineStatus({ passivo: true })`), a calculadora não dispara
// sonda periódica em `/rest/v1/banners` — reage apenas ao estado offline real
// do navegador (`navigator.onLine === false` / evento `offline`):
//   - rede LENTA (sem queda do navegador): a cotação sai, o frete aparece e 0
//     sondas periódicas são disparadas;
//   - sem rede de verdade (`navigator.onLine = false` + evento `offline`):
//     "Sem conexão", sem chamar a função.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CartItem } from "@/types";

const invoke = vi.fn();
vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/contexts/CartContext", () => ({
  useCartState: () => ({ freteGratis: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { freeShippingMin: 0 }, isLoaded: true }),
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

const carrinho: CartItem[] = [
  {
    product: {
      id: "prod-1",
      name: "Blusa Teste",
      description: "",
      price: 100,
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Rede lenta: pendente até o prazo da sonda abortar (como o `fetch` real). */
function fetchPendenteAteAbortar() {
  return vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      }),
  );
}

describe("ShippingCalculator — rede lenta ainda cota o frete", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let status: string[];

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("VITE_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "chave-de-teste");
    vi.useFakeTimers();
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
    invoke.mockReset();
    status = [];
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

  async function renderizar(cepDestino: string) {
    const { ShippingCalculator } = await import(
      "@/components/ui/custom/ShippingCalculator"
    );
    await act(async () => {
      raiz.render(
        <ShippingCalculator
          cart={carrinho}
          selectedOption={null}
          onSelectOption={() => {}}
          cepDestino={cepDestino}
          onStatusChange={(s) => status.push(s)}
        />,
      );
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("em modo passivo na vitrine, não dispara sonda periódica e a cotação AINDA sai normalmente", async () => {
    const fetchMock = fetchPendenteAteAbortar();
    vi.stubGlobal("fetch", fetchMock);
    invoke.mockResolvedValue({
      data: {
        options: [
          { id: "melhorenvio-pac", name: "PAC", price: 10, deliveryDays: 7 },
        ],
      },
      error: null,
    });

    // A tela já está aberta por 15s+ sem disparar sonda periódica em `banners`.
    await renderizar("");
    await avancar(3500 + 1500 + 3500 + 15_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();

    await renderizar("69000000");
    await avancar(0);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(hospedeiro.textContent).not.toContain("Sem conexão");
    expect(hospedeiro.textContent).toContain("PAC");
    expect(status.at(-1)).toBe("pronto");
  });

  it("controle: offline real do navegador (navigator.onLine = false + evento offline) — 'Sem conexão' e a função nem é chamada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await renderizar("");
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });

    await renderizar("69000000");
    await avancar(0);

    expect(hospedeiro.textContent).toContain("Sem conexão com a internet.");
    expect(invoke).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
