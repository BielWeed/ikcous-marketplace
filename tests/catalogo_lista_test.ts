// @ts-nocheck
/**
 * A lista do catálogo (scripts/catalogo/listaDoCatalogo.ts): o que a IA leu do
 * PDF ou das fotos, antes de a lojista aprovar. Um caso por recusa e por
 * pendência, porque cada um deles é dinheiro: preço inventado, ambíguo ou zero
 * é produto vendido pelo valor errado. Dados todos inventados.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  conferirLista,
  lerPreco,
} from "../scripts/catalogo/listaDoCatalogo.ts";

const REF = "refdalojanovaaaaaaaa";

const produto = (mais = {}) => ({
  numero: 1,
  nome: "Vestido Exemplo",
  preco: "49,90",
  estoque: 3,
  pesoKg: 0.4,
  larguraCm: 20,
  alturaCm: 5,
  comprimentoCm: 30,
  ...mais,
});
const lista = (...produtos) => ({ ref: REF, produtos });
const um = (mais) => conferirLista(lista(produto(mais))).itens[0];
const motivos = (item) => item.motivos.join(" | ");

Deno.test("preço: só o texto sem ambiguidade vira número", () => {
  for (const [texto, valor] of [
    ["49,90", 49.9],
    ["49.9", 49.9],
    ["49", 49],
    ["1299", 1299],
    ["1.299,90", 1299.9],
    ["R$ 1.299,00", 1299],
    [" 0,01 ", 0.01],
  ]) {
    assertEquals(lerPreco(texto), { valor }, String(texto));
  }
  for (const texto of [
    "1.299",
    "1,299",
    "1.299.000",
    "1,299.90",
    "49,999",
    "0",
    "0,00",
    "-5",
    "NaN",
    "Infinity",
    "grátis",
    "49,90 cada",
    "1e3",
  ]) {
    const r = lerPreco(texto);
    assert(r.valor === null && r.motivo, `${texto} passou como preço`);
  }
});

Deno.test("preço: número solto do JSON não vale (1.300 viraria 1,30)", () => {
  for (const n of [49.9, 1.3, 0, -1, Number.NaN]) {
    assertEquals(lerPreco(n).valor, null, String(n));
  }
});

Deno.test("preço ausente, zero, NaN, negativo ou ambíguo: PENDENTE, fora da carga e em faltam preços", () => {
  for (const preco of [undefined, null, "", "0", Number.NaN, "-1", "1.299"]) {
    const r = conferirLista(
      lista(produto({ preco }), produto({ numero: 2, nome: "Blusa" })),
    );
    assertEquals(r.itens[0].situacao, "pendente", String(preco));
    assertEquals(r.itens[0].preco, null);
    assertEquals(
      r.prontos.map((p) => p.numero),
      [2],
      "o pendente fica fora da carga",
    );
    assertEquals(
      r.faltamPrecos.map((p) => p.numero),
      [1],
    );
  }
});

Deno.test("estoque ausente: pendente; negativo, quebrado ou acima do teto: recusado", () => {
  for (const estoque of [undefined, null, ""]) {
    const i = um({ estoque });
    assertEquals(i.situacao, "pendente", String(estoque));
    assertEquals(i.estoque, null);
  }
  for (const estoque of [-1, 1.5, "dois", "1.000", Number.NaN]) {
    assertEquals(um({ estoque }).situacao, "recusado", String(estoque));
  }
  // o teto é o da TruthGate (10.000): prova de que ela está ligada
  const i = um({ estoque: 10001 });
  assertEquals(i.situacao, "recusado");
  assertStringIncludes(motivos(i), "stock_limit_exceeded");
  assertEquals(um({ estoque: 0 }).situacao, "pronto", "zero é informado");
});

Deno.test("preço original menor ou igual ao preço: recusado; ambíguo: pendente", () => {
  for (const precoOriginal of ["49,90", "40"]) {
    assertEquals(um({ precoOriginal }).situacao, "recusado", precoOriginal);
  }
  assertEquals(um({ precoOriginal: "1.299" }).situacao, "pendente");
  const ok = um({ precoOriginal: "59,90" });
  assertEquals(ok.situacao, "pronto");
  assertEquals(ok.precoOriginal, 59.9);
});

Deno.test("preço acima do teto do painel: recusado", () => {
  assertEquals(um({ preco: "10000000" }).situacao, "recusado");
});

Deno.test("variação sem nome ou sem valor: recusado", () => {
  for (const v of [
    { valor: "M", estoque: 1 },
    { nome: "Tamanho", estoque: 1 },
    { nome: " ", valor: "M", estoque: 1 },
  ]) {
    assertEquals(um({ variacoes: [v] }).situacao, "recusado");
  }
});

Deno.test("variação repetida no mesmo produto: recusado", () => {
  const i = um({
    variacoes: [
      { nome: "Tamanho", valor: "M", estoque: 1 },
      { nome: "tamanho", valor: " m ", estoque: 1 },
    ],
  });
  assertEquals(i.situacao, "recusado");
});

Deno.test("variação sem preço herda (null); preço presente exige > 0 e sem ambiguidade", () => {
  const herda = um({
    variacoes: [{ nome: "Tamanho", valor: "M", estoque: 2 }],
  });
  assertEquals(herda.situacao, "pronto");
  assertEquals(herda.variacoes[0].preco, null);
  for (const preco of ["0", "0,00", "-2", "1.299", 0, 12]) {
    const r = conferirLista(
      lista(
        produto({
          variacoes: [{ nome: "Tamanho", valor: "M", estoque: 2, preco }],
        }),
      ),
    );
    assertEquals(r.itens[0].situacao, "pendente", String(preco));
    assertEquals(r.prontos.length, 0);
    assertEquals(r.faltamPrecos.length, 1);
    assert(r.itens[0].variacoes[0].faltaPreco);
  }
});

Deno.test("estoque do produto com grade é a soma das variações; o número solto é ignorado com aviso", () => {
  const variacoes = [
    { nome: "Tamanho", valor: "P", estoque: 2 },
    { nome: "Tamanho", valor: "M", estoque: 5 },
  ];
  const sem = um({ estoque: undefined, variacoes });
  assertEquals(sem.situacao, "pronto");
  assertEquals(sem.estoque, 7);
  const solto = um({ estoque: 99, variacoes });
  assertEquals(solto.estoque, 7);
  assertStringIncludes(solto.avisos.join(" "), "ignorado");
  const falta = um({ variacoes: [{ nome: "Tamanho", valor: "P" }] });
  assertEquals(falta.situacao, "pendente");
});

Deno.test("SKU repetido (entre produtos ou variações): recusa todos os envolvidos", () => {
  const r = conferirLista(
    lista(
      produto({ sku: "ABC-1" }),
      produto({
        numero: 2,
        variacoes: [{ nome: "Cor", valor: "Azul", estoque: 1, sku: "abc-1 " }],
      }),
      produto({ numero: 3, sku: "OUTRO" }),
    ),
  );
  assertEquals(
    r.itens.map((i) => i.situacao),
    ["recusado", "recusado", "pronto"],
  );
});

Deno.test("código de barras: formato do painel e sem repetição", () => {
  assertEquals(um({ codigoBarras: "a!" }).situacao, "recusado");
  assertEquals(
    um({ codigoBarras: "789 000 000 001 7" }).codigoBarras,
    "7890000000017",
  );
  const r = conferirLista(
    lista(
      produto({ codigoBarras: "7890000000017" }),
      produto({ numero: 2, codigoBarras: "7890000000017" }),
    ),
  );
  assertEquals(
    r.itens.map((i) => i.situacao),
    ["recusado", "recusado"],
  );
});

Deno.test("categoria: nome reservado, sem letra ou longo demais é recusado", () => {
  for (const categoria of ["Todas", " all ", "✨✨", "x".repeat(81)]) {
    assertEquals(um({ categoria }).situacao, "recusado", categoria);
  }
  assertEquals(um({ categoria: "  Moda   Praia " }).categoria, "Moda Praia");
});

Deno.test("peso ou medidas ausentes: avisa, não bloqueia", () => {
  const tudo = um({
    pesoKg: undefined,
    larguraCm: undefined,
    alturaCm: undefined,
    comprimentoCm: undefined,
  });
  assertEquals(tudo.situacao, "pronto");
  assertStringIncludes(
    tudo.avisos.join(" "),
    "FALTA peso (o frete vai calcular 300 g, 15x15x15)",
  );
  assertStringIncludes(um({ pesoKg: undefined }).avisos.join(" "), "300 g");
  assertStringIncludes(
    um({ alturaCm: undefined }).avisos.join(" "),
    "FALTA medidas",
  );
  assertEquals(um({}).avisos, []);
  for (const pesoKg of [0, -1, "0,4", 5000]) {
    assertEquals(um({ pesoKg }).situacao, "recusado", String(pesoKg));
  }
});

Deno.test("foto: só caminho relativo dentro da pasta da lista", () => {
  assertEquals(um({ fotos: ["fotos/a.jpg"] }).fotos, ["fotos/a.jpg"]);
  for (const f of [
    "../fora.jpg",
    "fotos/../../x.jpg",
    "/etc/x.jpg",
    "C:\\x.jpg",
    "\\\\servidor\\x.jpg",
    "https://exemplo.test/x.jpg",
    "",
    7,
  ]) {
    assertEquals(um({ fotos: [f] }).situacao, "recusado", String(f));
  }
});

Deno.test("campo desconhecido (erro de digitação) recusa o item", () => {
  const i = um({ preco_original: "99" });
  assertEquals(i.situacao, "recusado");
  assertStringIncludes(motivos(i), "preco_original");
  assertEquals(um({ nome: "  " }).situacao, "recusado");
});

Deno.test("erro da lista inteira: nada fica pronto", () => {
  for (const ruim of [
    null,
    [],
    {},
    { produtos: [produto()] },
    { ref: "curto", produtos: [produto()] },
    { ref: REF, produtos: [] },
    { ref: REF, produtos: "x" },
    { ref: REF, produtos: [produto(), produto()] },
    { ref: REF, produtos: [produto({ numero: undefined })] },
    { ref: REF, produtos: [produto({ numero: 0 })] },
    { ref: REF, produtos: [produto()], loja: "x" },
  ]) {
    const r = conferirLista(ruim);
    assert(r.erros.length > 0, JSON.stringify(ruim));
    assertEquals(r.prontos, [], JSON.stringify(ruim));
  }
  assertEquals(conferirLista(lista(produto())).erros, []);
});

Deno.test("estoque acima do que o banco guarda (2147483647) é recusado", () => {
  const grade = (...estoques) =>
    estoques.map((estoque, i) => ({ nome: "T", valor: `v${i}`, estoque }));
  // sem preço o item nem chega à TruthGate: a recusa tem de ser da conferência
  for (const mais of [
    { estoque: 2147483648 },
    { estoque: "2147483648" },
    { variacoes: grade(2147483648) },
    { variacoes: grade(2147483647, 1) },
  ]) {
    const i = um({ preco: undefined, ...mais });
    assertEquals(i.situacao, "recusado", JSON.stringify(mais));
    assertStringIncludes(motivos(i), "2147483647");
  }
  const noLimite = um({ preco: undefined, estoque: 2147483647 });
  assertEquals(noLimite.situacao, "pendente");
});
