// @vitest-environment jsdom
//
// Regressão: em `modoResumo` (checkout), quando há aviso de cotação parcial ou
// incompleta (com uma opção já selecionada e o resumo recolhido), o aviso e o
// botão "Tentar de novo" não podem ficar escondidos atrás do resumo recolhido.
import { act, useEffect, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ID_RETIRADA_NA_LOJA } from "@/lib/guarda-de-frete";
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
    price: 50,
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

function carrinho(): CartItem[] {
  return [{ product: produto(), quantity: 1 }];
}

const PAC: ShippingOption = {
  id: "melhor-envio-1",
  name: "Entrega econômica",
  price: 26.41,
  deliveryDays: 8,
  provider: "melhor_envio",
  transportadora: "Correios",
  servico: "PAC",
  provedorRotulo: "Melhor Envio",
};

const SEDEX: ShippingOption = {
  id: "melhor-envio-2",
  name: "Entrega expressa",
  price: 54.88,
  deliveryDays: 4,
  provider: "melhor_envio",
  transportadora: "Correios",
  servico: "SEDEX",
  provedorRotulo: "Melhor Envio",
};

const RETIRADA: ShippingOption = {
  id: ID_RETIRADA_NA_LOJA,
  name: "Retirar na loja",
  price: 0,
  deliveryDays: 0,
  provider: "pickup",
  pickupAddress: "Rua das Flores, 100 - Centro",
};

const AVISO_PARCIAL =
  "Algumas transportadoras não responderam agora. Toque em Tentar de novo para ver todas as opções.";
const AVISO_INCOMPLETA =
  "Não conseguimos calcular a entrega agora. Tente de novo em instantes ou retire na loja.";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("ShippingCalculator — modoResumo mostra aviso e Tentar de novo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  const pai = {
    selecionada: null as ShippingOption | null,
  };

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
    pai.selecionada = null;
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

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
  }

  async function montar(bloqueado = false) {
    const { ShippingCalculator } = await import(
      "@/components/ui/custom/ShippingCalculator"
    );
    function PaiDeEstadoReal() {
      const [itens] = useState<CartItem[]>(carrinho());
      const [selecionada, setSelecionada] = useState<ShippingOption | null>(
        null,
      );
      const [cepDaSelecao, setCepDaSelecao] = useState<string | null>(null);
      useEffect(() => {
        pai.selecionada = selecionada;
      }, [selecionada]);
      return (
        <ShippingCalculator
          cart={itens}
          selectedOption={selecionada}
          onSelectOption={setSelecionada}
          cepDestino="01001000"
          cepDaSelecao={cepDaSelecao}
          onCepValidated={setCepDaSelecao}
          modoResumo
          bloqueado={bloqueado}
        />
      );
    }
    await act(async () => {
      raiz.render(<PaiDeEstadoReal />);
    });
    await drenar();
  }

  function botaoDe(nome: string) {
    return [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(nome),
    );
  }

  it("cotacaoParcial com opção auto-selecionada: aviso e Tentar de novo aparecem junto com o resumo recolhido", async () => {
    invoke.mockResolvedValue({
      data: {
        options: [SEDEX],
        cotacaoIncompleta: false,
        cotacaoParcial: true,
        revisaoConfig: "rev-1",
      },
      error: null,
    });

    await montar();

    expect(pai.selecionada?.id).toBe(SEDEX.id);
    expect(
      hospedeiro.querySelector('[data-testid="opcao-de-frete-escolhida"]'),
    ).not.toBeNull();
    expect(botaoDe("Trocar")).toBeDefined();
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toBe(
      AVISO_PARCIAL,
    );
    const tentar = botaoDe("Tentar de novo");
    expect(tentar).toBeDefined();
    expect(tentar?.disabled).toBe(false);
  });

  it("clicar em Tentar de novo a partir do resumo recota e limpa o aviso quando volta completa", async () => {
    invoke
      .mockResolvedValueOnce({
        data: {
          options: [SEDEX],
          cotacaoIncompleta: false,
          cotacaoParcial: true,
          revisaoConfig: "rev-1",
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          options: [PAC, SEDEX],
          cotacaoIncompleta: false,
          cotacaoParcial: false,
          revisaoConfig: "rev-1",
        },
        error: null,
      });

    await montar();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toBe(
      AVISO_PARCIAL,
    );

    const tentar = botaoDe("Tentar de novo") as HTMLButtonElement;
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar.click();
    });
    await drenar();

    expect(invoke).toHaveBeenCalledTimes(2);
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(botaoDe("Tentar de novo")).toBeUndefined();
    expect(pai.selecionada?.id).toBe(PAC.id);
    expect(
      hospedeiro.querySelector('[data-testid="opcao-de-frete-escolhida"]')
        ?.textContent,
    ).toContain("Entrega econômica");
  });

  it("cotacaoIncompleta com retirada escolhida no resumo recolhido: mantém o aviso e o botão Tentar de novo visíveis", async () => {
    invoke.mockResolvedValue({
      data: {
        options: [RETIRADA],
        cotacaoIncompleta: true,
        revisaoConfig: "rev-1",
      },
      error: null,
    });

    await montar();
    expect(pai.selecionada).toBeNull();
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toBe(
      AVISO_INCOMPLETA,
    );

    await act(async () => {
      botaoDe("Retirar na loja")?.click();
    });
    await drenar();

    expect(pai.selecionada?.id).toBe(RETIRADA.id);
    expect(
      hospedeiro.querySelector('[data-testid="opcao-de-frete-escolhida"]'),
    ).not.toBeNull();
    expect(botaoDe("Trocar")).toBeDefined();
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toBe(
      AVISO_INCOMPLETA,
    );
    expect(botaoDe("Tentar de novo")).toBeDefined();
  });

  it("com bloqueado={true}, Tentar de novo aparece no resumo mas fica desabilitado", async () => {
    invoke.mockResolvedValue({
      data: {
        options: [SEDEX],
        cotacaoIncompleta: false,
        cotacaoParcial: true,
        revisaoConfig: "rev-1",
      },
      error: null,
    });

    await montar(true);

    const tentar = botaoDe("Tentar de novo") as HTMLButtonElement;
    expect(tentar).toBeDefined();
    expect(tentar.disabled).toBe(true);
  });

  it("controle: cotação completa em modoResumo não mostra aviso nem Tentar de novo", async () => {
    invoke.mockResolvedValue({
      data: {
        options: [PAC, SEDEX],
        cotacaoIncompleta: false,
        cotacaoParcial: false,
        revisaoConfig: "rev-1",
      },
      error: null,
    });

    await montar();

    expect(
      hospedeiro.querySelector('[data-testid="opcao-de-frete-escolhida"]'),
    ).not.toBeNull();
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(botaoDe("Tentar de novo")).toBeUndefined();
  });
});
