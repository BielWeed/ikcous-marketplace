// Balcão: a lojista bipa um produto que tem variações (camisa P e camisa M),
// escolhe uma na folha de variações, bipa de novo e escolhe a outra. Cada
// variação é uma peça diferente na prateleira, com preço e estoque próprios:
// precisam virar DUAS linhas no cupom. Se virassem a mesma linha (a chave do
// item sem o id da variação), a venda cobraria o preço do P pelo M e o estoque
// baixado seria o da variação errada. Nenhum teste escolhia duas variações do
// mesmo produto em sequência: trocar o id da variação por `null` na chave do
// item passava em toda a suíte.
//
// Pura, como `venda-presencial-bipe-de-variacao.test.ts`: roda em `node`, o
// relógio é um número passado à mão.
import { describe, expect, it } from "vitest";

import {
  type EstadoDaVenda,
  type OpcaoDeVariacao,
  type RespostaDoCodigo,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  reducerDaVenda,
  subtotalDaVenda,
} from "@/hooks/useVendaPresencial";

const CODIGO_DO_PRODUTO = "789555";

const opcaoP: OpcaoDeVariacao = {
  variant_id: "var-camisa-p",
  nome: "Tamanho",
  valor: "P",
  preco: 49.9,
  estoque: 5,
  imagem: "camisa-p.jpg",
  codigo_barras: null,
};

const opcaoM: OpcaoDeVariacao = {
  variant_id: "var-camisa-m",
  nome: "Tamanho",
  valor: "M",
  preco: 59.9,
  estoque: 3,
  imagem: "camisa-m.jpg",
  codigo_barras: null,
};

// O código de barras é o do produto (a camisa), não o de uma variação: a RPC
// devolve a lista de opções e a lojista escolhe na folha.
const respostaDaCamisa: RespostaDoCodigo = {
  encontrado: true,
  origem: "produto",
  codigo: CODIGO_DO_PRODUTO,
  produto: {
    id: "prod-camisa",
    nome: "Camisa Listrada",
    ativo: true,
    preco_venda: 50,
    estoque: 0,
    imagem: "camisa.jpg",
    codigo_barras: CODIGO_DO_PRODUTO,
    tem_variantes: true,
  },
  variante: null,
  preco: null,
  estoque: 0,
  variacoes: [opcaoP, opcaoM],
};

function bipar(estado: EstadoDaVenda, em: number): EstadoDaVenda {
  return reducerDaVenda(estado, {
    tipo: "codigo_resolvido",
    codigo: CODIGO_DO_PRODUTO,
    resposta: respostaDaCamisa,
    em,
    deTeclado: true,
  });
}

function escolher(
  estado: EstadoDaVenda,
  opcao: OpcaoDeVariacao,
  em: number,
): EstadoDaVenda {
  return reducerDaVenda(estado, { tipo: "variacao_escolhida", opcao, em });
}

const estadoBase = () => estadoInicialDaVenda(() => "chave-fixa-de-teste");

describe("folha de variações — duas variações do mesmo produto no mesmo cupom", () => {
  it("escolher P e depois M dá DUAS linhas, cada uma com o preço, o estoque e a chave da sua variação", () => {
    let estado = bipar(estadoBase(), 0);
    expect(estado.etapa).toBe("escolha_de_variacao");
    estado = escolher(estado, opcaoP, 1);
    expect(estado.etapa).toBe("cupom");
    estado = bipar(estado, 2);
    expect(estado.etapa).toBe("escolha_de_variacao");
    estado = escolher(estado, opcaoM, 3);

    expect(estado.aviso).toBeNull();
    expect(estado.itens).toHaveLength(2);
    expect(estado.itens.map((i) => i.variantId)).toEqual([
      "var-camisa-p",
      "var-camisa-m",
    ]);
    expect(estado.itens.map((i) => i.chave)).toEqual([
      chaveDoItemDoCupom("prod-camisa", "var-camisa-p"),
      chaveDoItemDoCupom("prod-camisa", "var-camisa-m"),
    ]);
    expect(estado.itens.map((i) => i.variacao)).toEqual([
      "Tamanho P",
      "Tamanho M",
    ]);
    expect(estado.itens.map((i) => i.preco)).toEqual([49.9, 59.9]);
    expect(estado.itens.map((i) => i.estoque)).toEqual([5, 3]);
    expect(estado.itens.map((i) => i.quantidade)).toEqual([1, 1]);
    // 49,90 + 59,90: cada peça cobrada pelo preço da sua variação.
    expect(subtotalDaVenda(estado.itens)).toBe(109.8);
  });

  it("escolher a MESMA variação duas vezes soma a quantidade numa linha só (controle: a chave junta o que é igual)", () => {
    let estado = bipar(estadoBase(), 0);
    estado = escolher(estado, opcaoP, 1);
    estado = bipar(estado, 2);
    estado = escolher(estado, opcaoP, 3);

    expect(estado.itens).toHaveLength(1);
    expect(estado.itens[0]).toMatchObject({
      variantId: "var-camisa-p",
      quantidade: 2,
      preco: 49.9,
    });
    expect(subtotalDaVenda(estado.itens)).toBe(99.8);
  });
});
