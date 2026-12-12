// @vitest-environment jsdom
//
// Lote 358 (1): pedido antigo de retirada sem cópia própria do endereço no
// pedido (o mapper cai no JOIN vivo `user_addresses` e marca
// `enderecoDoCadastroAtual: true`). A tela da cliente não pode mostrar o
// endereço residencial atual como se fosse da compra:
// - em OrderList: não concatenar o bairro em retirada (`retiradaNaLoja`) nem
//   quando `enderecoDoCadastroAtual` for verdadeiro;
// - em OrderDetailsView: omitir o bloco do endereço residencial quando
//   `retiradaNaLoja && enderecoDoCadastroAtual`, e rotular
//   "Seu endereço atual (cadastro)" quando `enderecoDoCadastroAtual` for
//   verdadeiro fora de retirada.
import { mapOrderFromDB } from "@/lib/mappers";
import type { Address, Order } from "@/types";
import type { Database } from "@/types/database.types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type OrderRow = Database["public"]["Tables"]["marketplace_orders"]["Row"];

const ENDERECO_DA_LOJA = "Rua da Loja, 100 — Centro";

const ENDERECO_ATUAL_DA_CONTA: Address = {
  id: "end-atual",
  user_id: "u-1",
  name: "Casa",
  recipient_name: "Joana Atual",
  cep: "38500-999",
  street: "Rua Nova do Cadastro",
  number: "999",
  complement: "Casa 2",
  neighborhood: "Bairro Atual da Conta",
  city: "Cidade Atual",
  state: "MG",
  reference: "",
  is_default: true,
};

const PEDIDO_BASE_ROW: OrderRow = {
  address_id: "end-atual",
  canal: "online",
  cancelled_after_shipping: false,
  confirmation_email_sent_at: null,
  coupon_code: null,
  coupon_id: null,
  coupon_usage_returned: false,
  created_at: "2026-08-01T10:00:00.000Z",
  customer_data: {},
  customer_name: "Joana Atual",
  customer_phone: null,
  discount: 0,
  estorno_manual_registrado_em: null,
  expires_at: null,
  gateway_payment_id: null,
  id: "11111111-2222-3333-4444-555555555555",
  idempotency_key: null,
  metodo_online: null,
  notes: null,
  observation: null,
  pagamento_recebido_em: null,
  pagamento_recebido_por: null,
  paid_at: null,
  parcelas: null,
  payment_method: "cash",
  payment_status: null,
  returned_to_seller_at: null,
  shipping: 0,
  shipping_cost: null,
  shipping_label_id: null,
  shipping_label_url: null,
  status: "processing",
  stock_returned_at: null,
  subtotal: 100,
  tentativas_de_pagamento: 0,
  total: 100,
  total_amount: null,
  tracking_code: null,
  updated_at: "2026-08-01T11:00:00.000Z",
  user_id: "u-1",
  valor_estornado: 0,
  vendedor_id: null,
};

const ITEM_BASE = {
  productId: "prod-1",
  name: "Blusa Teste",
  price: 100,
  quantity: 1,
  image: "",
};

const estado = vi.hoisted(() => ({
  pedido: null as unknown as Order,
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [estado.pedido],
    fetchUserOrders: vi.fn().mockResolvedValue([estado.pedido]),
    updateOrderStatus: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, whatsappNumber: "34999999999" },
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ in: () => Promise.resolve({ data: [], error: null }) }),
      }),
    }),
  },
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoMapeado(
  extra: Partial<OrderRow> & { address?: Address } = {},
): Order {
  const mapeado = mapOrderFromDB({ ...PEDIDO_BASE_ROW, ...extra });
  return { ...mapeado, items: [ITEM_BASE] };
}

describe("Retirada e enderecoDoCadastroAtual na conta da cliente", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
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

  async function renderizarLista(pedido: Order) {
    const { OrderList } = await import("@/components/ui/custom/OrderList");
    await act(async () => {
      raiz.render(<OrderList orders={[pedido]} onNavigate={() => {}} />);
    });
    return hospedeiro.textContent ?? "";
  }

  async function renderizarDetalhe(pedido: Order) {
    estado.pedido = pedido;
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={pedido.id}
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    return (hospedeiro.textContent ?? "").replace(/\s/g, " ");
  }

  describe("OrderList — bairro não entra em retirada nem em endereço do cadastro atual", () => {
    it("pedido antigo de retirada com endereço do cadastro atual não concatena o bairro", async () => {
      const pedido = pedidoMapeado({
        address: ENDERECO_ATUAL_DA_CONTA,
        customer_data: { pickup_address: ENDERECO_DA_LOJA },
      });
      expect(pedido.retiradaNaLoja).toBe(true);
      expect(pedido.enderecoDoCadastroAtual).toBe(true);

      const texto = await renderizarLista(pedido);
      expect(texto).toContain("1 item · Dinheiro");
      expect(texto).not.toContain("Bairro Atual da Conta");
    });

    it("pedido de retirada com snapshot próprio também não concatena bairro residencial", async () => {
      const pedido = pedidoMapeado({
        customer_data: {
          pickup_address: ENDERECO_DA_LOJA,
          address: {
            street: "Rua da Compra",
            number: "10",
            neighborhood: "Bairro da Compra",
            city: "Monte Carmelo",
            state: "MG",
            cep: "38500-000",
          },
        },
      });
      expect(pedido.retiradaNaLoja).toBe(true);
      expect(pedido.enderecoDoCadastroAtual).toBeUndefined();

      const texto = await renderizarLista(pedido);
      expect(texto).toContain("1 item · Dinheiro");
      expect(texto).not.toContain("Bairro da Compra");
    });

    it("pedido com enderecoDoCadastroAtual verdadeiro fora de retirada não concatena o bairro", async () => {
      const pedido: Order = {
        ...pedidoMapeado({ address: ENDERECO_ATUAL_DA_CONTA }),
        retiradaNaLoja: false,
        enderecoDoCadastroAtual: true,
      };
      const texto = await renderizarLista(pedido);
      expect(texto).toContain("1 item · Dinheiro");
      expect(texto).not.toContain("Bairro Atual da Conta");
    });

    it("controle: pedido de entrega comum continua concatenando o bairro", async () => {
      const pedido = pedidoMapeado({
        customer_data: {
          address: {
            street: "Rua da Compra",
            number: "10",
            neighborhood: "Centro",
            city: "Monte Carmelo",
            state: "MG",
            cep: "38500-000",
          },
        },
      });
      const texto = await renderizarLista(pedido);
      expect(texto).toContain("1 item · Dinheiro · Centro");
    });
  });

  describe("OrderDetailsView — rótulo de cadastro atual e omissão na retirada", () => {
    it("pedido antigo de retirada com enderecoDoCadastroAtual omite o bloco residencial atual", async () => {
      const pedido = pedidoMapeado({
        address: ENDERECO_ATUAL_DA_CONTA,
        customer_data: { pickup_address: ENDERECO_DA_LOJA },
      });
      expect(pedido.retiradaNaLoja).toBe(true);
      expect(pedido.enderecoDoCadastroAtual).toBe(true);

      const texto = await renderizarDetalhe(pedido);
      expect(texto).toContain("Retirada na loja");
      expect(texto).toContain(`Retire em: ${ENDERECO_DA_LOJA}`);
      expect(texto).not.toContain("Seu endereço");
      expect(texto).not.toContain("Seu endereço atual (cadastro)");
      expect(texto).not.toContain("Rua Nova do Cadastro");
      expect(texto).not.toContain("Bairro Atual da Conta");
      expect(texto).not.toContain("38500-999");
      expect(texto).not.toContain("Joana Atual");
    });

    it("pedido não-retirada com enderecoDoCadastroAtual rotula 'Seu endereço atual (cadastro)'", async () => {
      const pedido: Order = {
        ...pedidoMapeado({ address: ENDERECO_ATUAL_DA_CONTA }),
        retiradaNaLoja: false,
        enderecoDoCadastroAtual: true,
      };
      const texto = await renderizarDetalhe(pedido);
      expect(texto).toContain("Seu endereço atual (cadastro)");
      expect(texto).not.toContain("Endereço de entrega");
      expect(texto).toContain("Joana Atual");
      expect(texto).toContain("Rua Nova do Cadastro, 999");
    });

    it("controle: retirada com snapshot próprio continua exibindo 'Seu endereço' e os dados da compra", async () => {
      const pedido = pedidoMapeado({
        address: ENDERECO_ATUAL_DA_CONTA,
        customer_data: {
          pickup_address: ENDERECO_DA_LOJA,
          address: {
            street: "Rua Antiga da Compra",
            number: "12",
            neighborhood: "Bairro da Compra",
            city: "Monte Carmelo",
            state: "MG",
            cep: "38500-100",
          },
        },
      });
      expect(pedido.retiradaNaLoja).toBe(true);
      expect(pedido.enderecoDoCadastroAtual).toBeUndefined();

      const texto = await renderizarDetalhe(pedido);
      expect(texto).toContain(`Retire em: ${ENDERECO_DA_LOJA}`);
      expect(texto).toContain("Seu endereço");
      expect(texto).not.toContain("Seu endereço atual (cadastro)");
      expect(texto).toContain("Rua Antiga da Compra, 12");
      expect(texto).not.toContain("Rua Nova do Cadastro");
    });

    it("controle: entrega comum continua rotulando 'Endereço de entrega'", async () => {
      const pedido = pedidoMapeado({
        customer_data: {
          address: {
            street: "Rua da Entrega",
            number: "50",
            neighborhood: "Centro",
            city: "Monte Carmelo",
            state: "MG",
            cep: "38500-000",
          },
        },
      });
      const texto = await renderizarDetalhe(pedido);
      expect(texto).toContain("Endereço de entrega");
      expect(texto).not.toContain("Seu endereço atual (cadastro)");
      expect(texto).toContain("Rua da Entrega, 50");
    });
  });
});
