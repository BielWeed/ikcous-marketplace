// Lote 339 (B): pedido legado com 0 itens não pode gerar a linha "Itens: "
// vazia na mensagem do mototáxi (nem no caminho completo nem no caminho curto).
import { mensagemMototaxi } from "@/components/admin/minha-loja/contato";
import type { Order } from "@/types";
import { describe, expect, it } from "vitest";

const PREFIXO_DO_LINK = 33;
const TETO_DO_LINK = 1800;

function pedido(extra: Partial<Order> = {}): Order {
  return {
    id: "c35ce4dd-9876-4321-8123-abcdef3884be",
    shippingOptionId: "local-delivery",
    customer: {
      name: "Cliente fictícia",
      whatsapp: "11912345678",
      address: "Rua Inventada",
      number: "12",
      complement: "apto 4",
      neighborhood: "Centro",
      city: "São Paulo",
      state: "SP",
      cep: "01000-000",
      reference: "portão azul",
    },
    items: [],
    subtotal: 50,
    shipping: 8,
    discount: 0,
    total: 58,
    paymentMethod: "cash",
    status: "processing",
    createdAt: "",
    updatedAt: "",
    cancelledAfterShipping: false,
    ...extra,
  };
}

describe("mensagemMototaxi — pedido legado sem itens", () => {
  it("no caminho completo omite a linha 'Itens:' sem deixar linha em branco", () => {
    const mensagem = mensagemMototaxi(pedido(), "Loja fictícia");
    expect(mensagem).toBe(
      [
        "Entrega — Pedido #3884BE",
        "Cliente: Cliente fictícia",
        "Telefone: 11912345678",
        "Endereço: Rua Inventada, 12, apto 4",
        "Centro · São Paulo/SP · CEP 01000-000",
        "Referência: portão azul",
        "Cobrar na entrega: R$ 58,00 (Dinheiro)",
        "Loja: Loja fictícia",
      ].join("\n"),
    );
    expect(mensagem).not.toContain("Itens:");
    expect(mensagem.split("\n").every((linha) => linha.length > 0)).toBe(true);
  });

  it("no caminho curto (>1800 chars) também omite 'Itens:' sem resumo", () => {
    const mensagem = mensagemMototaxi(
      pedido({ notes: "ç".repeat(300) }),
      "Loja fictícia",
    );
    const tamanhoDoLink = PREFIXO_DO_LINK + encodeURIComponent(mensagem).length;
    expect(tamanhoDoLink).toBeLessThanOrEqual(TETO_DO_LINK);
    expect(mensagem).not.toContain("Itens:");
    expect(mensagem).not.toContain("veja o pedido no painel");
    expect(mensagem).toContain("Entrega — Pedido #3884BE");
    expect(mensagem).toContain("Cobrar na entrega: R$ 58,00 (Dinheiro)");
    expect(mensagem).toContain("Loja: Loja fictícia");
  });

  it("controle: com itens continua incluindo a linha 'Itens: ...' no caminho completo", () => {
    const mensagem = mensagemMototaxi(
      pedido({
        items: [
          {
            productId: "p",
            name: "Caneca",
            quantity: 2,
            price: 25,
            image: "",
          },
        ],
      }),
      "Loja fictícia",
    );
    expect(mensagem).toContain("Itens: 2× Caneca");
  });

  it("item com nome vazio usa 'Produto' como nome reserva", () => {
    const item = {
      productId: "11111111-1111-4111-8111-111111111111",
      name: "",
      quantity: 1,
      price: 25,
      image: "",
    };
    expect(mensagemMototaxi(pedido({ items: [item] }), "Loja")).toContain(
      "Itens: 1× Produto",
    );
    expect(
      mensagemMototaxi(pedido({ items: [{ ...item, name: "   " }] }), "Loja"),
    ).toContain("Itens: 1× Produto");
  });
});
