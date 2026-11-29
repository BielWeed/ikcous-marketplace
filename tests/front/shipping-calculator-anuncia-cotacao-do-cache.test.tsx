// @vitest-environment jsdom
import { contextoDaLojaParaFrete } from "@/contexts/ContextoDoFreteDaLoja";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CartItem } from "@/types";

const invoke = vi.fn();
vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { freeShippingMin: 0 }, isLoaded: true }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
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

describe("ShippingCalculator — anúncio da cotação reaproveitada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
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

  async function montar() {
    const { ShippingCalculator } = await import(
      "@/components/ui/custom/ShippingCalculator"
    );

    await act(async () => {
      raiz.render(
        <ShippingCalculator
          cart={carrinho}
          selectedOption={null}
          onSelectOption={() => {}}
          cepDestino={cepDestinoAtual}
          destino={{
            apelido: "Casa",
            resumo: "Rua das Flores, 10 — Centro, Manaus/AM · CEP 69000-000",
          }}
        />,
      );
    });
    return hospedeiro;
  }

  const cepDestinoAtual = "69000000";

  async function escoar() {
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  it("anuncia as entregas e a retirada do cache depois de validar a revisão", async () => {
    const revisao = "rev-atual";
    // Só a consulta da revisão responde. A cotação pela rede não pode
    // preencher a região de anúncio e mascarar um cache silencioso.
    invoke.mockImplementation(
      (_nome: string, opcoes: { body?: { action?: string } }) =>
        opcoes?.body?.action === "revisao_config_frete"
          ? Promise.resolve({ data: { revisaoConfig: revisao }, error: null })
          : Promise.resolve({
              data: null,
              error: { message: "Cotação pela rede bloqueada" },
            }),
    );
    armazem.set(
      "ikcous_shipping_cache_v2_69000000",
      JSON.stringify({
        contexto: contextoDaLojaParaFrete(undefined),
        assinatura: "prod-1::1:100:0",
        gravadoEm: Date.now(),
        revisaoConfig: revisao,
        opcoes: [
          { id: "pac", name: "PAC", price: 20, deliveryDays: 5 },
          { id: "sedex", name: "SEDEX", price: 30, deliveryDays: 2 },
          {
            id: "store-pickup",
            name: "Retirada na loja",
            price: 0,
            deliveryDays: 0,
          },
        ],
      }),
    );

    await montar();
    await escoar();

    expect(invoke).toHaveBeenCalledExactlyOnceWith("calculate-shipping", {
      body: { action: "revisao_config_frete" },
    });
    expect(
      hospedeiro.querySelector('[role="status"].sr-only')?.textContent,
    ).toBe(
      "2 opções de entrega para o CEP 69000-000. Retirada na loja disponível.",
    );
  });
});
