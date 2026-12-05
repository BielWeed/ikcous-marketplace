// A tela Avisos na Black Friday (29/11/2026): com 80 pedidos a preparar, o
// cartão "a cliente cancelou o pedido pago" ficava a ~6.000 px de rolagem,
// depois de 80 cartões de pedido. Risco de despachar pedido cancelado ou de
// esquecer de devolver o dinheiro.
//
// O que este arquivo prende (a ordem da TELA, sem mexer no que conta no sino):
// 1. Cancelamento da cliente vem ANTES de tudo, num grupo próprio.
// 2. Pagamento que chegou depois do cancelamento (devolva o dinheiro) vem
//    antes dos pedidos a preparar.
// 3. Com mais de 5 pedidos a preparar, só os 5 MAIS ANTIGOS viram cartão; o
//    resto vira o número do cartão-resumo "Mais N".
// 4. O total de "Precisa de você" continua contando todos os itens.
import { describe, expect, it } from "vitest";

import { PEDIDOS_EM_CARTAO, organizarAvisosNaTela } from "@/lib/avisos-na-tela";
import { type Aviso, montarAvisos } from "@/utils/avisos-do-lojista";

function pedidos(quantidade: number) {
  // Dia 1 é o mais antigo. Datas distintas, em ordem crescente.
  return Array.from({ length: quantidade }, (_, indice) => {
    const dia = String(indice + 1).padStart(2, "0");
    return {
      id: `ped-${dia}`,
      customer_name: `Cliente ${dia}`,
      total: 100,
      created_at: `2026-10-${dia}T12:00:00.000Z`,
    };
  });
}

function blackFriday(quantidadeDePedidos: number): Aviso[] {
  return montarAvisos({
    pedidos: pedidos(quantidadeDePedidos),
    cancelamentosDoCliente: [
      {
        id: "h1",
        order_id: "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b",
        customer_name: "Nina",
        total: 179.9,
        created_at: "2026-11-28T08:40:00.000Z",
        situacao: "reembolso_automatico",
      },
    ],
    pagosDepoisDoCancelamento: [
      {
        id: "pago-depois-1",
        customer_name: "Bia",
        total: 50,
        paid_at: "2026-11-28T09:00:00.000Z",
        updated_at: "2026-11-28T09:00:00.000Z",
        detalhe: "R$ 50,00 a devolver",
        pede_acao: true,
      },
    ],
    pedidosDePrivacidadeAbertos: 1,
    perguntasPendentes: 2,
    avaliacoes: [],
    produtos: [],
  });
}

const tipos = (avisos: readonly Aviso[]) => avisos.map((aviso) => aviso.tipo);

describe("organizarAvisosNaTela — o urgente aparece antes dos pedidos", () => {
  it("mostra 5 cartões de pedido", () => {
    expect(PEDIDOS_EM_CARTAO).toBe(5);
  });

  it("com 80 pedidos, o cancelamento sai no grupo de cima e o 'devolva' vem antes dos pedidos", () => {
    const tela = organizarAvisosNaTela(blackFriday(80));

    expect(tipos(tela.cancelados)).toEqual(["cancelamento"]);
    expect(tipos(tela.precisaDeVoce)).toEqual([
      "privacidade",
      "pago_depois",
      "pedido",
      "pedido",
      "pedido",
      "pedido",
      "pedido",
      "pergunta",
    ]);
    // O cancelamento não entra no "Precisa de você": não conta no sino.
    expect(tipos(tela.precisaDeVoce)).not.toContain("cancelamento");
    expect(tipos(tela.deOlho)).toEqual([]);
  });

  it("os 5 cartões são os 5 pedidos MAIS ANTIGOS, e o resumo conta o resto", () => {
    const tela = organizarAvisosNaTela(blackFriday(80));

    const ids = tela.precisaDeVoce
      .filter((aviso) => aviso.tipo === "pedido")
      .map((aviso) => aviso.id)
      .sort();
    expect(ids).toEqual([
      "pedido:ped-01",
      "pedido:ped-02",
      "pedido:ped-03",
      "pedido:ped-04",
      "pedido:ped-05",
    ]);
    expect(tela.pedidosNoResumo).toBe(75);
  });

  it("o total de 'Precisa de você' conta todos os itens, inclusive os pedidos do resumo", () => {
    const avisos = blackFriday(80);
    const tela = organizarAvisosNaTela(avisos);

    // privacidade + pago depois + 80 pedidos + perguntas = 83 (o mesmo que conta no sino).
    expect(tela.totalPrecisaDeVoce).toBe(83);
    expect(tela.totalPrecisaDeVoce).toBe(
      avisos.filter((aviso) => aviso.contaNoCracha).length,
    );
  });

  it("com 6 pedidos, sobra 1 no resumo (a fronteira)", () => {
    const tela = organizarAvisosNaTela(blackFriday(6));

    expect(tela.pedidosNoResumo).toBe(1);
    expect(
      tela.precisaDeVoce.filter((aviso) => aviso.tipo === "pedido"),
    ).toHaveLength(5);
    // O que ficou de fora é o MAIS NOVO (dia 6).
    expect(tela.precisaDeVoce.map((aviso) => aviso.id)).not.toContain(
      "pedido:ped-06",
    );
  });

  it("com exatamente 5 pedidos, todos viram cartão e não há resumo", () => {
    const tela = organizarAvisosNaTela(blackFriday(5));

    expect(
      tela.precisaDeVoce.filter((aviso) => aviso.tipo === "pedido"),
    ).toHaveLength(5);
    expect(tela.pedidosNoResumo).toBe(0);
  });

  it("sem pedidos, não há resumo e o urgente continua na frente", () => {
    const tela = organizarAvisosNaTela(blackFriday(0));

    expect(tela.pedidosNoResumo).toBe(0);
    expect(tipos(tela.cancelados)).toEqual(["cancelamento"]);
    expect(tipos(tela.precisaDeVoce)).toEqual([
      "privacidade",
      "pago_depois",
      "pergunta",
    ]);
    expect(tela.totalPrecisaDeVoce).toBe(3);
  });

  it("o pago depois com devolução só em andamento (não conta no sino) fica em De olho, com o estoque", () => {
    const avisos = montarAvisos({
      pedidos: pedidos(2),
      pagosDepoisDoCancelamento: [
        {
          id: "pago-depois-2",
          customer_name: null,
          total: 50,
          paid_at: "2026-11-28T09:00:00.000Z",
          updated_at: "2026-11-28T09:00:00.000Z",
          detalhe: "Devolução em andamento",
          pede_acao: false,
        },
      ],
      perguntasPendentes: 0,
      avaliacoes: [],
      produtos: [
        {
          id: "prod-1",
          name: "Caneta",
          stock: 0,
          estoqueMinimo: null,
          created_at: "2026-10-01T00:00:00.000Z",
        },
      ],
    });
    const tela = organizarAvisosNaTela(avisos);

    expect(tipos(tela.deOlho)).toEqual(["pago_depois", "estoque"]);
    expect(tipos(tela.precisaDeVoce)).toEqual(["pedido", "pedido"]);
    expect(tela.cancelados).toEqual([]);
  });

  it("não altera a lista que recebeu (o retrato do hook)", () => {
    const avisos = Object.freeze(blackFriday(80));
    const antes = JSON.stringify(avisos);

    organizarAvisosNaTela(avisos);

    expect(JSON.stringify(avisos)).toBe(antes);
  });
});
