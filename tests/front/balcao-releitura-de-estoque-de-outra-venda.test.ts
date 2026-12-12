import {
  type ItemDoCupom,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  reducerDaVenda,
  vendaPodeSerRegistrada,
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

it("na mesma venda, releitura zerada bloqueia o registro", () => {
  const produtoId = "11111111-1111-4111-8111-111111111111";
  const vendaId = "22222222-2222-4222-8222-222222222222";
  const chave = chaveDoItemDoCupom(produtoId, null);
  const peca: ItemDoCupom = {
    chave,
    productId: produtoId,
    variantId: null,
    nome: "Camiseta Lisa",
    variacao: null,
    preco: 39.9,
    quantidade: 1,
    estoque: 5,
    estoqueLidoEm: 1_000,
    imagem: "",
  };
  let venda = reducerDaVenda(
    estadoInicialDaVenda(() => vendaId),
    { tipo: "item_adicionado_manualmente", item: peca, em: 1_000 },
  );
  venda = reducerDaVenda(venda, {
    tipo: "pagamento_escolhido",
    pagamento: "cash",
  });
  expect(vendaPodeSerRegistrada(venda)).toEqual({ ok: true });

  venda = reducerDaVenda(venda, {
    tipo: "estoques_atualizados",
    chaveDeIdempotencia: vendaId,
    estoques: new Map([[chave, 0]]),
    lidoEm: 2_000,
  });

  expect(venda.itens[0]?.estoque).toBe(0);
  expect(vendaPodeSerRegistrada(venda).ok).toBe(false);
});
