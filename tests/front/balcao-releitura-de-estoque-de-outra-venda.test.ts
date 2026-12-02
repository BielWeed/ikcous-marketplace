import {
  type ItemDoCupom,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  reducerDaVenda,
} from "@/hooks/useVendaPresencial";
import { expect, it } from "vitest";

it("a releitura de estoque da venda limpa não muda o limite da mesma peça na venda nova", async () => {
  const chave = chaveDoItemDoCupom("produto-1", null);
  // As duas leituras cabem no mesmo milissegundo: a idade sozinha não
  // distingue as vendas. Só a identidade do cupom deve barrar a resposta.
  const lidoEm = 1_000;
  const peca: ItemDoCupom = {
    chave,
    productId: "produto-1",
    variantId: null,
    nome: "Camiseta Lisa",
    variacao: null,
    preco: 39.9,
    quantidade: 1,
    estoque: 10,
    estoqueLidoEm: lidoEm,
    imagem: "",
  };
  const adicionar = {
    tipo: "item_adicionado_manualmente",
    item: peca,
    em: lidoEm,
  } as const;
  let venda = reducerDaVenda(
    estadoInicialDaVenda(() => "venda-a"),
    adicionar,
  );
  const vendaDaConsulta = venda.chaveDeIdempotencia;
  const consulta = Promise.withResolvers<ReadonlyMap<string, number>>();
  const aplicarResposta = consulta.promise.then((estoques) => {
    venda = reducerDaVenda(venda, {
      tipo: "estoques_atualizados",
      chaveDeIdempotencia: vendaDaConsulta,
      estoques,
      lidoEm,
    });
  });

  venda = reducerDaVenda(venda, { tipo: "cupom_limpo", novaChave: "venda-b" });
  expect(venda.itens).toHaveLength(0);
  venda = reducerDaVenda(venda, adicionar);
  expect(venda.itens[0]?.estoque).toBe(10);

  consulta.resolve(new Map([[chave, 0]]));
  await aplicarResposta;

  expect(venda.itens[0]?.estoque).toBe(10);
});
