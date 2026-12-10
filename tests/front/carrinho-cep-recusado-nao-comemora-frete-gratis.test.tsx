// @vitest-environment jsdom
//
// Defeito 2 (Carrinho): quando o CEP está recusado (`statusDoFrete === "erro"`,
// ex.: "Esta loja entrega apenas na região dela.") ou sem nenhuma opção
// (`statusDoFrete === "vazio"`, ex.: "Esta loja ainda não entrega neste CEP"),
// o CartView não pode comemorar "Frete Grátis Liberado!" nem "Faltam R$ X"
// logo abaixo do aviso de indisponibilidade.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StatusDaCotacao } from "@/components/ui/custom/ShippingCalculator";

const estado = vi.hoisted(() => ({
  config: {
    shippingFee: 10,
    freeShippingMin: 350,
    shippingCoverage: "local",
    freeShippingCardStyle: "completo",
  } as Record<string, unknown>,
  total: 400,
  user: { id: "cliente-1" } as { id: string } | null,
  freteIndefinido: true,
  shippingCep: "01001-000" as string | null,
  statusDoFrete: "erro" as StatusDaCotacao,
  mensagemDaCalculadora: "Esta loja entrega apenas na região dela.",
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: estado.config, isLoaded: true }),
}));

vi.mock("@/contexts/CartContext", () => ({
  useCartContext: () => ({ cartTotal: estado.total }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: estado.user
      ? [
          {
            id: "end-1",
            name: "Casa",
            cep: "01001-000",
            street: "Praça da Sé",
            number: "1",
            neighborhood: "Sé",
            city: "São Paulo",
            state: "SP",
            isDefault: true,
          },
        ]
      : [],
    fetchAddresses: async () => {},
    loading: false,
    erroAoCarregar: false,
  }),
}));

vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [
      {
        product: {
          id: "prod-1",
          name: "Vestido Teste",
          description: "",
          price: estado.total,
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
    ],
    shippingFee: 10,
    freteIndefinido: estado.freteIndefinido,
    freteGratis: false,
    cartTotal: estado.total,
    updateQuantity: vi.fn(),
    removeFromCart: vi.fn(),
    clearCart: vi.fn(),
    selectedShippingOption: null,
    setSelectedShippingOption: vi.fn(),
    shippingCep: estado.shippingCep,
    setShippingCep: vi.fn(),
    enderecoSelecionadoId: null,
    setEnderecoSelecionadoId: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    fetchUserOrders: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: estado.user }),
}));

vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));

vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div data-testid="itens" />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", async () => {
  const { useEffect } = await import("react");
  return {
    ShippingCalculator: ({
      onStatusChange,
    }: {
      readonly onStatusChange?: (status: StatusDaCotacao) => void;
    }) => {
      useEffect(() => {
        onStatusChange?.(estado.statusDoFrete);
      }, [onStatusChange]);
      return (
        <div data-testid="calculadora">{estado.mensagemDaCalculadora}</div>
      );
    },
  };
});
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => <div data-testid="progresso">progresso</div>,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => <div data-testid="pedidos" />,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => <div data-testid="busca-pedido" />,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({
  EmptyCart: () => <div data-testid="carrinho-vazio" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replaceAll(String.fromCharCode(160), " ").replace(/\s+/g, " ");

describe("CartView — com CEP recusado ou sem opção, não comemora frete grátis", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.config = {
      shippingFee: 10,
      freeShippingMin: 350,
      shippingCoverage: "local",
      freeShippingCardStyle: "completo",
    };
    estado.total = 400;
    estado.user = { id: "cliente-1" };
    estado.freteIndefinido = true;
    estado.shippingCep = "01001-000";
    estado.statusDoFrete = "erro";
    estado.mensagemDaCalculadora = "Esta loja entrega apenas na região dela.";
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizarCarrinho() {
    const { CartView } = await import("@/views/customer/CartView");
    await act(async () => {
      raiz.render(<CartView onNavigate={() => {}} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    return normalizar(hospedeiro.textContent);
  }

  it.each([
    ["erro", "Esta loja entrega apenas na região dela."],
    ["vazio", "Esta loja ainda não entrega neste CEP."],
  ] as const)(
    "status %s acima da meta: não mostra 'Frete Grátis Liberado!' abaixo da recusa",
    async (status, mensagem) => {
      estado.statusDoFrete = status;
      estado.mensagemDaCalculadora = mensagem;
      estado.total = 400;

      const texto = await renderizarCarrinho();

      expect(texto).toContain(mensagem);
      expect(texto).not.toContain("Frete Grátis");
      expect(texto).not.toContain("Liberado");
    },
  );

  it.each([
    ["erro", "Esta loja entrega apenas na região dela.", "completo"],
    ["vazio", "Esta loja ainda não entrega neste CEP.", "compacto"],
  ] as const)(
    "status %s abaixo da meta (%s): não mostra 'Faltam R$ X' nem 'Falta pouquinho'",
    async (status, mensagem, estilo) => {
      estado.statusDoFrete = status;
      estado.mensagemDaCalculadora = mensagem;
      estado.total = 300;
      estado.config = { ...estado.config, freeShippingCardStyle: estilo };

      const texto = await renderizarCarrinho();

      expect(texto).toContain(mensagem);
      expect(texto).not.toContain("Falta pouquinho");
      expect(texto).not.toContain("Faltam R$");
      expect(texto).not.toContain("R$ 50,00");
    },
  );

  it("convidada com CEP recusado também não vê o cartão de frete grátis", async () => {
    estado.user = null;
    estado.statusDoFrete = "erro";
    estado.total = 400;

    const texto = await renderizarCarrinho();

    expect(texto).toContain("Esta loja entrega apenas na região dela.");
    expect(texto).not.toContain("Frete Grátis");
    expect(texto).not.toContain("Liberado");
  });

  it("controle: sem destino informado ('sem-destino'), o aviso de frete grátis continua aparecendo", async () => {
    estado.user = null;
    estado.shippingCep = null;
    estado.statusDoFrete = "sem-destino";
    estado.mensagemDaCalculadora = "";
    estado.total = 300;

    const texto = await renderizarCarrinho();

    expect(texto).toContain("R$ 50,00");
    expect(texto).toContain("frete grátis");
  });
});
