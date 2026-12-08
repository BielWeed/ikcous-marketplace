// @ts-nocheck
/**
 * O plano de carga (scripts/catalogo/planoDeCarga.ts): lista aprovada + o que a
 * loja tem hoje -> o que inserir, em ordem. É a peça que decide o que vai para
 * o banco, então o que ela trava: só insere o que não existe, nunca
 * sobrescreve, não mistura com conteúdo alheio (fora da loja entregue por
 * base, onde o do painel fica e não é duplicado) e repetir não duplica. Dados
 * inventados.
 */
import {
  assert,
  assertEquals,
  assertMatch,
  assertNotEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { assinaturaDaLista } from "../scripts/catalogo/assinaturaDaLista.ts";
import { idDoProduto, planoDeCarga } from "../scripts/catalogo/planoDeCarga.ts";
import { marcaDoNome } from "../src/lib/piramide-da-foto-nomes.ts";

const REF = "refdalojanovaaaaaaaa";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FOTOS = new Map([["fotos/a.jpg", "a".repeat(64)]]);

const LISTA = () => ({
  ref: REF,
  produtos: [
    {
      numero: 1,
      nome: "Vestido Exemplo",
      categoria: "Vestidos",
      preco: "49,90",
      precoOriginal: "59,90",
      fotos: ["fotos/a.jpg"],
      sku: "VEST-1",
      pesoKg: 0.4,
      larguraCm: 20,
      alturaCm: 5,
      comprimentoCm: 30,
      variacoes: [
        { nome: "Tamanho", valor: "P", estoque: 2, sku: "VEST-1-P" },
        { nome: "Tamanho", valor: "G", estoque: 3, preco: "55,00" },
      ],
    },
    {
      numero: 2,
      nome: "Blusa Exemplo",
      categoria: "vestidos",
      preco: "30",
      estoque: 4,
      codigoBarras: "7890000000017",
    },
    { numero: 3, nome: "Saia sem preço", estoque: 1 },
  ],
});

const VAZIA = () => ({
  temPedido: false,
  produtos: [],
  variacoes: [],
  categorias: [],
});

const planejar = (estado = VAZIA(), mais = {}) => {
  const lista = mais.lista ?? LISTA();
  return planoDeCarga({
    lista,
    fotos: FOTOS,
    ref: REF,
    estado,
    assinaturaAprovada: assinaturaDaLista(lista, FOTOS),
    ...mais,
  });
};

/** A loja depois de as operações darem certo (até a de número `ate`). */
function aplicar(operacoes, estado = VAZIA(), ate = operacoes.length) {
  for (const op of operacoes.slice(0, ate)) {
    if (op.tipo === "categoria") estado.categorias.push({ ...op.linha });
    if (op.tipo === "produto") {
      estado.produtos.push({
        peso_kg: 0.3,
        largura_cm: 15,
        altura_cm: 15,
        comprimento_cm: 15,
        deleted_at: null,
        ...structuredClone(op.linha),
      });
    }
    if (op.tipo === "variacao") estado.variacoes.push({ ...op.linha });
    if (op.tipo === "ligar") {
      estado.produtos.find((p) => p.id === op.id).ativo = true;
    }
  }
  return estado;
}
const tipos = (r) => r.operacoes.map((o) => `${o.tipo}:${o.numero ?? ""}`);
const recusa = (r, trecho) => {
  assertEquals(r.operacoes, [], "com problema não há operação nenhuma");
  assertStringIncludes(r.problemas.join(" | "), trecho);
};

Deno.test("loja vazia: categoria, foto, produto desligado, grade e só então liga", () => {
  const r = planejar();
  assertEquals(r.problemas, []);
  assertEquals(tipos(r), [
    "categoria:",
    "foto:1",
    "produto:1",
    "variacao:1",
    "variacao:1",
    "ligar:1",
    "produto:2",
    "ligar:2",
  ]);
  const [categoria, foto, produto, p, g, ligar, blusa] = r.operacoes;
  assertEquals(categoria.linha.nome, "Vestidos");
  assertEquals(categoria.linha.slug, "vestidos");
  assertEquals(produto.linha.ativo, false);
  assertEquals(produto.linha.preco_venda, 49.9);
  assertEquals(produto.linha.preco_original, 59.9);
  assertEquals(produto.linha.estoque, 5, "soma das variações");
  assertEquals(produto.linha.peso_kg, 0.4);
  // o nome EXATO da linha de categorias, nos dois produtos
  assertEquals(produto.linha.categoria, "Vestidos");
  assertEquals(blusa.linha.categoria, "Vestidos");
  assert(!("peso_kg" in blusa.linha), "peso ausente: vale o padrão do banco");
  assertEquals(p.linha.price_override, null, "sem preço herda o do produto");
  assertEquals(g.linha.price_override, 55);
  assertEquals(p.linha.product_id, produto.linha.id);
  assertEquals(ligar.variacoes, [p.linha.id, g.linha.id]);
  assertEquals(ligar.arquivos.length, 4);
  assertEquals(marcaDoNome(`${foto.base}-vw.jpg`)?.base, foto.base);
  assertEquals(produto.linha.imagem_urls, [
    `https://${REF}.supabase.co/storage/v1/object/public/products/${foto.base}-vw.jpg`,
  ]);
  assertEquals(produto.linha.imagem_url, produto.linha.imagem_urls[0]);
});

Deno.test("id fixo: o mesmo número na mesma loja, sempre o mesmo id", () => {
  const r = planejar();
  assertMatch(idDoProduto(REF, 1), UUID);
  assertEquals(r.operacoes[2].linha.id, idDoProduto(REF, 1));
  assertEquals(planejar().operacoes, r.operacoes);
  assertNotEquals(idDoProduto(REF, 2), idDoProduto(REF, 1));
  assertNotEquals(idDoProduto("outralojaaaaaaaaaaaa", 1), idDoProduto(REF, 1));
});

Deno.test("repetir com tudo gravado = zero operações", () => {
  const r = planejar(aplicar(planejar().operacoes));
  assertEquals(r.problemas, []);
  assertEquals(r.operacoes, []);
});

Deno.test("produto que já existe desligado não é ligado sem pedido", () => {
  const estado = aplicar(planejar().operacoes);
  estado.produtos[0].ativo = false; // a lojista desligou no painel
  const sem = planejar(estado);
  assertEquals(sem.problemas, []);
  assertEquals(sem.operacoes, []);
  assertEquals(sem.desligados, [{ numero: 1, nome: "Vestido Exemplo" }]);
  const com = planejar(estado, { ligarDesligados: [1] });
  assertEquals(tipos(com), ["ligar:1"]);
  assertEquals(com.desligados, []);
});

Deno.test("desligado sem pedido fica intocado; o novo da rodada liga normalmente", () => {
  // parou depois do produto 1 (desligado), antes da grade
  const r = planejar(aplicar(planejar().operacoes, VAZIA(), 3));
  assertEquals(r.problemas, []);
  assertEquals(tipos(r), ["produto:2", "ligar:2"]);
  assertEquals(r.desligados, [{ numero: 1, nome: "Vestido Exemplo" }]);
});

Deno.test("carga interrompida, com o pedido: insere só o que falta e liga", () => {
  const ops = planejar().operacoes;
  const com = { ligarDesligados: [1] };
  // parou depois do produto 1 (desligado), antes da grade
  const semGrade = planejar(aplicar(ops, VAZIA(), 3), com);
  assertEquals(semGrade.problemas, []);
  assertEquals(tipos(semGrade), [
    "variacao:1",
    "variacao:1",
    "ligar:1",
    "produto:2",
    "ligar:2",
  ]);
  // parou com a grade completa e o produto desligado
  const soLigar = planejar(aplicar(ops, VAZIA(), 5), com);
  assertEquals(tipos(soLigar), ["ligar:1", "produto:2", "ligar:2"]);
});

Deno.test("assinatura diferente recusa", () => {
  recusa(
    planejar(VAZIA(), { assinaturaAprovada: "0".repeat(64) }),
    "mudou depois da aprovação",
  );
  // um centavo depois da aprovação
  const aprovada = assinaturaDaLista(LISTA(), FOTOS);
  const lista = LISTA();
  lista.produtos[0].preco = "49,91";
  recusa(
    planejar(VAZIA(), { lista, assinaturaAprovada: aprovada }),
    "mudou depois da aprovação",
  );
  // foto trocada na pasta depois da aprovação
  recusa(
    planejar(VAZIA(), {
      fotos: new Map([["fotos/a.jpg", "b".repeat(64)]]),
      assinaturaAprovada: aprovada,
    }),
    "mudou depois da aprovação",
  );
});

Deno.test("lista de outra loja ou com erro recusa", () => {
  recusa(planejar(VAZIA(), { ref: "outralojaaaaaaaaaaaa" }), "--ref");
  const lista = LISTA();
  lista.produtos[1].numero = 1;
  recusa(planejar(VAZIA(), { lista }), "número repetido");
});

Deno.test("loja com pedido recusa", () => {
  recusa(planejar({ ...VAZIA(), temPedido: true }), "pedido");
});

Deno.test("produto ou variação fora do lote recusa", () => {
  const alheio = VAZIA();
  alheio.produtos.push({
    id: "11111111-1111-4111-8111-111111111111",
    nome: "Produto da casa",
    ativo: true,
  });
  recusa(planejar(alheio), "Produto da casa");

  const grade = aplicar(planejar().operacoes);
  grade.variacoes.push({
    id: "22222222-2222-4222-8222-222222222222",
    product_id: idDoProduto(REF, 1),
    name: "Tamanho",
    value: "XG",
    active: true,
  });
  recusa(planejar(grade), "XG");
});

Deno.test("SKU e código de barras são conferidos contra o banco", () => {
  const estado = VAZIA();
  estado.produtos.push({
    id: "11111111-1111-4111-8111-111111111111",
    nome: "Produto da casa",
    codigo: "vest-1-p",
    codigo_barras: "7890000000017",
  });
  const r = planejar(estado);
  recusa(r, "VEST-1-P");
  recusa(r, "7890000000017");
});

Deno.test("linha existente diferente: para, mostra a diferença e não sobrescreve", () => {
  for (const [mudar, trecho] of [
    [(e) => (e.produtos[0].preco_venda = 45), "preco_venda"],
    [(e) => (e.produtos[0].nome = "Outro nome"), "Outro nome"],
    [(e) => (e.produtos[0].estoque = 4), "estoque"],
    [(e) => (e.produtos[0].imagem_urls = []), "imagem_urls"],
    [(e) => (e.produtos[0].peso_kg = 2), "peso_kg"],
    [(e) => (e.produtos[0].deleted_at = "2026-12-09T00:00:00Z"), "apagado"],
    [(e) => (e.variacoes[1].price_override = 0), "price_override"],
    [(e) => (e.variacoes[0].stock_increment = 9), "stock_increment"],
    [(e) => (e.variacoes[0].active = false), "active"],
  ]) {
    const estado = aplicar(planejar().operacoes);
    mudar(estado);
    recusa(planejar(estado), trecho);
  }
});

Deno.test("produto ligado sem uma variação (apagada no painel) não é recriada", () => {
  const estado = aplicar(planejar().operacoes);
  estado.variacoes.pop();
  recusa(planejar(estado), "Tamanho G");
});

Deno.test("categoria existente é reaproveitada pelo slug, com o nome exato dela", () => {
  const estado = VAZIA();
  estado.categorias.push({
    id: "33333333-3333-4333-8333-333333333333",
    nome: "VESTIDOS",
    slug: "vestidos",
    ativo: false,
  });
  const r = planejar(estado);
  assertEquals(r.problemas, []);
  assert(r.operacoes.every((o) => o.tipo !== "categoria"));
  assertEquals(r.operacoes[1].linha.categoria, "VESTIDOS");
  assertStringIncludes(r.avisos.join(" "), "escondida");
});

Deno.test("pendente fica de fora; se já estiver na loja, para", () => {
  const r = planejar();
  assert(r.operacoes.every((o) => o.numero !== 3));
  const estado = aplicar(r.operacoes);
  estado.produtos.push({
    id: idDoProduto(REF, 3),
    nome: "Saia sem preço",
    preco_venda: 10,
    ativo: true,
  });
  recusa(planejar(estado), "nº 3");
});

Deno.test("--ligar-desligados liga só os números pedidos", () => {
  const estado = aplicar(planejar().operacoes);
  for (const p of estado.produtos) p.ativo = false;
  const r = planejar(estado, { ligarDesligados: [2] });
  assertEquals(r.problemas, []);
  assertEquals(tipos(r), ["ligar:2"]);
  assertEquals(r.desligados, [{ numero: 1, nome: "Vestido Exemplo" }]);
});

Deno.test("número fora do lote (ou item pendente) recusa tudo", () => {
  recusa(planejar(VAZIA(), { ligarDesligados: [9] }), "nº 9");
  recusa(planejar(VAZIA(), { ligarDesligados: [1, 3] }), "nº 3");
});

// ─── loja entregue por base: a lojista já usa o painel ──────────────────────

const PAINEL = "11111111-1111-4111-8111-111111111111";
const doPainel = (nome, mais = {}) => ({
  id: PAINEL,
  nome,
  ativo: true,
  deleted_at: null,
  ...mais,
});
const ENTREGUE = (mais = {}) => ({
  ...VAZIA(),
  entreguePorBase: true,
  ...mais,
});
const GRADE_DO_PAINEL = {
  id: "22222222-2222-4222-8222-222222222222",
  product_id: PAINEL,
  name: "Tamanho",
  value: "XG",
  active: true,
};

Deno.test("entregue por base: produto do painel e pedido viram aviso", () => {
  const r = planejar(
    ENTREGUE({
      temPedido: true,
      produtos: [doPainel("Produto da casa")],
      variacoes: [GRADE_DO_PAINEL],
    }),
  );
  assertEquals(r.problemas, []);
  assertEquals(r.operacoes, planejar().operacoes);
  assertEquals(r.repetidos, []);
  assertStringIncludes(r.avisos.join(" | "), "Produto da casa");
  assertStringIncludes(r.avisos.join(" | "), "pedido");
});

Deno.test("sem a prova de entrega, produto do painel e pedido recusam", () => {
  for (const entreguePorBase of [undefined, false, "true", 1]) {
    const casa = { ...VAZIA(), entreguePorBase };
    recusa(
      planejar({ ...casa, produtos: [doPainel("Produto da casa")] }),
      "Produto da casa",
    );
    recusa(planejar({ ...casa, temPedido: true }), "pedido");
    recusa(
      planejar({ ...casa, produtos: [doPainel("Vestido Exemplo")] }),
      "Vestido Exemplo",
    );
  }
});

Deno.test("entregue: item com o nome de um produto do painel fica de fora", () => {
  // acento, caixa, espaço e pontuação não fazem nome diferente; o SKU igual
  // (a lojista copiou do mesmo catálogo) não trava o resto
  const r = planejar(
    ENTREGUE({
      produtos: [doPainel("  VESTIDO -  Éxemplo ", { codigo: "VEST-1" })],
    }),
  );
  assertEquals(r.problemas, []);
  assertEquals(tipos(r), ["categoria:", "produto:2", "ligar:2"]);
  assertEquals(r.repetidos, [
    { numero: 1, nome: "Vestido Exemplo", noPainel: "  VESTIDO -  Éxemplo " },
  ]);
});

Deno.test("entregue: item de fora não deixa categoria vazia para trás", () => {
  const r = planejar(
    ENTREGUE({
      produtos: [
        doPainel("vestido exemplo"),
        doPainel("blusa exemplo", {
          id: "44444444-4444-4444-8444-444444444444",
        }),
      ],
    }),
  );
  assertEquals(r.problemas, []);
  assertEquals(r.operacoes, []);
  assertEquals(
    r.repetidos.map((i) => i.numero),
    [1, 2],
  );
});

Deno.test("entregue: produto apagado no painel não segura o nome", () => {
  const r = planejar(
    ENTREGUE({
      produtos: [
        doPainel("Vestido Exemplo", { deleted_at: "2026-12-09T00:00:00Z" }),
      ],
    }),
  );
  assertEquals(r.problemas, []);
  assertEquals(r.repetidos, []);
  assertEquals(r.operacoes, planejar().operacoes);
  assert(!r.avisos.join(" | ").includes("fora deste lote"));
});

Deno.test("entregue: o desligado do lote não liga por cima do nome repetido", () => {
  const estado = aplicar(planejar().operacoes, ENTREGUE(), 3);
  estado.produtos.push(doPainel("Vestido Exemplo"));
  for (const mais of [{}, { ligarDesligados: [1] }]) {
    const r = planejar(estado, mais);
    assertEquals(r.problemas, []);
    assertEquals(tipos(r), ["produto:2", "ligar:2"]);
    assertEquals(
      r.repetidos.map((i) => i.numero),
      [1],
    );
    assertEquals(r.desligados, []);
  }
});

Deno.test("entregue: repetir com tudo gravado continua sem operação", () => {
  const estado = aplicar(planejar().operacoes, ENTREGUE());
  estado.produtos.push(doPainel("Vestido Exemplo"));
  const r = planejar(estado);
  assertEquals(r.problemas, []);
  assertEquals(r.operacoes, []);
  assertEquals(r.repetidos, [], "o do lote já está ligado: nada fica de fora");
});

Deno.test("entregue: o resto das recusas continua valendo", () => {
  // produto do lote apagado no painel, com ou sem outro do mesmo nome
  for (const ativo of [true, false]) {
    const apagado = aplicar(planejar().operacoes, ENTREGUE());
    apagado.produtos[0].deleted_at = "2026-12-09T00:00:00Z";
    apagado.produtos[0].ativo = ativo;
    apagado.produtos.push(doPainel("Vestido Exemplo"));
    recusa(planejar(apagado), "apagado");
  }
  // variação estranha num produto DO LOTE
  const grade = aplicar(planejar().operacoes, ENTREGUE());
  grade.variacoes.push({
    ...GRADE_DO_PAINEL,
    product_id: idDoProduto(REF, 1),
  });
  recusa(planejar(grade), "XG");
  // SKU de um produto do painel com OUTRO nome
  recusa(
    planejar(
      ENTREGUE({
        produtos: [doPainel("Produto da casa", { codigo: "VEST-1" })],
      }),
    ),
    "VEST-1",
  );
  // linha do lote editada no painel
  const editada = aplicar(planejar().operacoes, ENTREGUE());
  editada.produtos[0].preco_venda = 45;
  recusa(planejar(editada), "preco_venda");
});
