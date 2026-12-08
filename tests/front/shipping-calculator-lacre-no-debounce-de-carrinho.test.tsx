// @vitest-environment jsdom
//
// Lacre de sequência durante a janela de debounce de mudança do carrinho em
// `ShippingCalculator.tsx` (`useEffect([cartSignature])`):
// - Quando o carrinho muda de 1 un para 3 un com uma cotação de 1 un ainda em
//   voo, o lacre `reqRef` precisa subir SINCRONAMENTE antes do cache ser
//   apagado e antes do debounce de 700 ms disparar.
// - Sem esse incremento síncrono, a resposta tardia (sucesso ou erro) da
//   cotação de 1 un que pousa aos 200 ms ainda enxerga `meuId === reqRef`,
//   derruba o spinner (`"cotando"`), envia opção velha a `onSelectOption`,
//   regrava o cache ou mostra erro falso na tela.
// - Quando `cart.length === 0` (com destino adotado válido), chamar
//   `invalidarCotacao()` limpa o spinner e aposenta a cotação em voo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CartItem, Product, ShippingOption } from "@/types";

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
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

function produto(): Product {
  return {
    id: "prod-1",
    name: "Blusa Teste",
    description: "",
    price: 100,
    images: [],
    category: "Roupas",
    stock: 50,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

function carrinhoComQuantidade(quantidade: number): CartItem[] {
  return [{ product: produto(), quantity: quantidade }];
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("ShippingCalculator — lacre síncrono no debounce ao mudar o carrinho", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  let selecionadas: Array<ShippingOption | null>;
  let statusLog: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    armazem = new Map<string, string>();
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
    selecionadas = [];
    statusLog = [];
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
    vi.useRealTimers();
  });

  async function pintar(cart: CartItem[], cep = "69000000") {
    const { ShippingCalculator } = await import(
      "@/components/ui/custom/ShippingCalculator"
    );
    await act(async () => {
      raiz.render(
        <ShippingCalculator
          cart={cart}
          selectedOption={null}
          onSelectOption={(opt) => selecionadas.push(opt)}
          cepDestino={cep}
          onStatusChange={(s) => statusLog.push(s)}
        />,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  const calculando = () =>
    hospedeiro.querySelector('div[role="status"]')?.textContent ?? null;

  it("(a) cotação A (1 un) em voo respondendo com sucesso aos 200 ms após mudar para 3 un mantém spinner/cotando, não envia opção antiga nem grava cache e deixa 3 un vencer aos 700 ms", async () => {
    let resolverA!: (v: unknown) => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverA = resolve;
        }),
    );

    await pintar(carrinhoComQuantidade(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(calculando()).toContain("Calculando frete");
    expect(statusLog.at(-1)).toBe("cotando");

    // Prepara resposta da cotação B (3 un) que só será disparada após 700 ms.
    invoke.mockImplementationOnce(() =>
      Promise.resolve({
        data: {
          options: [
            {
              id: "melhorenvio-pac",
              name: "PAC",
              price: 30,
              deliveryDays: 7,
            },
          ],
        },
        error: null,
      }),
    );

    // Carrinho muda de 1 un -> 3 un com A ainda em voo.
    await pintar(carrinhoComQuantidade(3));
    expect(invoke).toHaveBeenCalledTimes(1);

    // Aos 200 ms (dentro do debounce de 700 ms), A responde com sucesso (R$ 10).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
      resolverA({
        data: {
          options: [
            {
              id: "melhorenvio-pac",
              name: "PAC",
              price: 10,
              deliveryDays: 7,
            },
          ],
        },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Spinner e status "cotando" permanecem ativos; nada antigo foi selecionado ou cacheado.
    expect(calculando()).toContain("Calculando frete");
    expect(statusLog.at(-1)).toBe("cotando");
    expect(selecionadas).toHaveLength(0);
    expect(armazem.get("ikcous_shipping_cache_69000000")).toBeUndefined();

    // Aos 700 ms completos (+500 ms), dispara a cotação de 3 un e vence.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(statusLog.at(-1)).toBe("pronto");
    expect(calculando()).toBeNull();
    expect(selecionadas).toHaveLength(1);
    expect(selecionadas[0]?.price).toBe(30);
    expect(hospedeiro.textContent).toContain("30,00");
    expect(hospedeiro.textContent).not.toContain("10,00");
  });

  it("(b) cotação A (1 un) em voo respondendo com erro aos 200 ms após mudar para 3 un não mostra erro/alert e deixa a cotação nova resolver", async () => {
    let rejeitarA!: (erro: Error) => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejeitarA = reject;
        }),
    );

    await pintar(carrinhoComQuantidade(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(statusLog.at(-1)).toBe("cotando");

    invoke.mockImplementationOnce(() =>
      Promise.resolve({
        data: {
          options: [
            {
              id: "melhorenvio-sedex",
              name: "SEDEX",
              price: 45,
              deliveryDays: 2,
            },
          ],
        },
        error: null,
      }),
    );

    await pintar(carrinhoComQuantidade(3));

    // Aos 200 ms, cotação A falha com erro.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
      rejeitarA(new Error("Falha obsoleta"));
      await Promise.resolve();
      await Promise.resolve();
    });

    // Nenhum alerta/erro visível, spinner continua e status segue "cotando".
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Não foi possível calcular");
    expect(calculando()).toContain("Calculando frete");
    expect(statusLog.at(-1)).toBe("cotando");
    expect(selecionadas).toHaveLength(0);

    // Aos 700 ms, a cotação de 3 un dispara e resolve sem erro.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(statusLog.at(-1)).toBe("pronto");
    expect(selecionadas).toHaveLength(1);
    expect(selecionadas[0]?.price).toBe(45);
    expect(hospedeiro.textContent).toContain("45,00");
  });

  it("(c) esvaziar o carrinho com cotação em voo invalida a cotação e não prende o spinner", async () => {
    let resolverA!: (v: unknown) => void;
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverA = resolve;
        }),
    );

    await pintar(carrinhoComQuantidade(1));
    expect(calculando()).toContain("Calculando frete");
    expect(statusLog.at(-1)).toBe("cotando");

    // Carrinho fica vazio antes de A voltar.
    await pintar([]);

    expect(statusLog.at(-1)).toBe("ocioso");
    expect(calculando()).toBeNull();

    // Mesmo se A responder depois, não escreve opção nem erro; e ao readicionar
    // item depois, o spinner não volta preso por A nem usa resultado antigo.
    await act(async () => {
      resolverA({
        data: {
          options: [
            {
              id: "melhorenvio-pac",
              name: "PAC",
              price: 10,
              deliveryDays: 7,
            },
          ],
        },
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(selecionadas).toHaveLength(0);
    expect(armazem.get("ikcous_shipping_cache_69000000")).toBeUndefined();
  });
});
