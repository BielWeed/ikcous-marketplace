// @ts-nocheck
/**
 * A página que a lojista abre no celular para aprovar o catálogo
 * (scripts/catalogo/paginaDeRevisao.ts). Tudo o que vem da lista é texto lido
 * de PDF e foto: entra escapado. O que falta aparece como "FALTA", nunca como
 * zero. Dados inventados.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { conferirLista } from "../scripts/catalogo/listaDoCatalogo.ts";
import { paginaDeRevisao } from "../scripts/catalogo/paginaDeRevisao.ts";

const REF = "refdalojanovaaaaaaaa";
const FOTO = "data:image/webp;base64,UklGRhoAAABXRUJQ";
const SIG = "f".repeat(64);

const produto = (mais = {}) => ({
  numero: 1,
  nome: "Vestido Exemplo",
  preco: "1.299,90",
  estoque: 3,
  fontePreco: "catalogo.pdf, página 2",
  fotos: ["fotos/a.jpg"],
  pesoKg: 0.4,
  larguraCm: 20,
  alturaCm: 5,
  comprimentoCm: 30,
  ...mais,
});
const pagina = (produtos, fotos = new Map([["fotos/a.jpg", FOTO]])) =>
  paginaDeRevisao(conferirLista({ ref: REF, produtos }), {
    assinatura: SIG,
    fotos,
  });
const cartoes = (html) => html.match(/<article[\s\S]*?<\/article>/g) ?? [];

Deno.test("um cartão por produto, com o número fixo, foto, preço e fonte", () => {
  const html = pagina([
    produto({ numero: 7 }),
    produto({ numero: 3, nome: "Blusa", preco: undefined }),
    produto({ numero: 9, nome: "Saia", preco: "10", precoOriginal: "5" }),
  ]);
  const c = cartoes(html);
  assertEquals(c.length, 3);
  assertStringIncludes(c[0], "Nº 3");
  assertStringIncludes(c[1], "Nº 7");
  assertStringIncludes(c[2], "Nº 9");
  assertStringIncludes(c[1], `src="${FOTO}"`);
  assertStringIncludes(c[1], "R$ 1.299,90");
  assertStringIncludes(c[1], "catalogo.pdf, página 2");
  assertStringIncludes(c[2], "NÃO VAI PARA A LOJA");
  assert(!c[1].includes("NÃO VAI PARA A LOJA"));
  assertStringIncludes(html, SIG);
});

Deno.test('o que falta aparece como FALTA, nunca como "R$ 0,00"', () => {
  const html = pagina([
    produto({ preco: "0", estoque: undefined }),
    produto({ numero: 2, preco: "R$ 0,00" }),
    produto({
      numero: 3,
      variacoes: [{ nome: "Tamanho", valor: "M", estoque: 1, preco: "0,00" }],
    }),
  ]);
  const c = cartoes(html);
  assertStringIncludes(c[0], "FALTA PREÇO");
  assertStringIncludes(c[0], "FALTA ESTOQUE");
  assertStringIncludes(c[1], "FALTA PREÇO");
  assertStringIncludes(c[2], "FALTA PREÇO");
  assert(!/R\$\s*0,00/.test(html), "apareceu R$ 0,00");
});

Deno.test("grade: cada variação com estoque e preço (ou o do produto)", () => {
  const html = pagina([
    produto({
      preco: "50",
      variacoes: [
        { nome: "Tamanho", valor: "P", estoque: 2 },
        { nome: "Tamanho", valor: "G", estoque: 4, preco: "55,00" },
      ],
    }),
  ]);
  assertStringIncludes(html, "Tamanho P");
  assertStringIncludes(html, "mesmo preço do produto");
  assertStringIncludes(html, "R$ 55,00");
  assertStringIncludes(html, "Estoque: 6");
});

Deno.test("peso ausente e sem foto aparecem no cartão", () => {
  const html = pagina([
    produto({
      fotos: [],
      pesoKg: undefined,
      larguraCm: undefined,
      alturaCm: undefined,
      comprimentoCm: undefined,
    }),
  ]);
  assertStringIncludes(
    html,
    "FALTA peso (o frete vai calcular 300 g, 15x15x15)",
  );
  assertStringIncludes(html, "SEM FOTO");
});

Deno.test("todo texto da lista é escapado", () => {
  const ataque = `"><script>alert(1)</script><img src=x onerror=a() '`;
  const html = pagina([
    produto({
      nome: ataque,
      descricao: ataque,
      categoria: `a ${ataque}`,
      fontePreco: ataque,
      sku: ataque,
      variacoes: [{ nome: ataque, valor: ataque, estoque: 1 }],
      [ataque]: 1,
    }),
  ]);
  assert(!html.includes("<script"), "script cru na página");
  assert(!html.includes("<img src=x"), "img crua na página");
  assertStringIncludes(html, "&lt;script&gt;");
  assertStringIncludes(html, "&quot;&gt;");
  assertStringIncludes(html, "&#39;");
});

Deno.test("só foto embutida de imagem vira src", () => {
  for (const url of [
    "javascript:alert(1)",
    "https://exemplo.test/x.png",
    'data:image/png;base64,AAAA" onerror="x',
    "data:text/html;base64,PHNjcmlwdD4=",
  ]) {
    const html = pagina([produto()], new Map([["fotos/a.jpg", url]]));
    assert(!html.includes("<img"), url);
    assertStringIncludes(html, "SEM FOTO");
  }
});

Deno.test("legível no celular", () => {
  const html = pagina([produto()]);
  assertStringIncludes(html, '<meta charset="utf-8">');
  assertStringIncludes(
    html,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
  );
  assertStringIncludes(html, "max-width:100%");
  assertStringIncludes(html, "overflow-wrap:anywhere");
});

Deno.test("erro da lista inteira aparece no alto", () => {
  const html = pagina([produto(), produto()]);
  assertStringIncludes(html, "número repetido: 1");
});

Deno.test("o cartão mostra o peso, as medidas e o código de barras que serão gravados", () => {
  const [c, grade, sem] = cartoes(
    pagina([
      produto({ pesoKg: 5, codigoBarras: "789 000 000 001 7" }),
      produto({
        numero: 2,
        pesoKg: 0.4,
        variacoes: [
          { nome: "Cor", valor: "Azul", estoque: 1, codigoBarras: "ABC-123" },
        ],
      }),
      produto({
        numero: 3,
        pesoKg: undefined,
        larguraCm: 12.5,
        alturaCm: undefined,
        comprimentoCm: undefined,
      }),
    ]),
  );
  assertStringIncludes(c, "Peso: 5 kg");
  assertStringIncludes(
    c,
    "Medidas: largura 20 cm, altura 5 cm, comprimento 30 cm",
  );
  assertStringIncludes(c, "Código de barras: 7890000000017");
  assertStringIncludes(grade, "Peso: 0,4 kg");
  assertStringIncludes(grade, "código de barras ABC-123");
  assertStringIncludes(sem, "Medidas: largura 12,5 cm</p>");
  assert(!sem.includes("Peso:"), "peso ausente fica só no FALTA");
});
