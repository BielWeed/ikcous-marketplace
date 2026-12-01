// BUSCA DE LOJA GRANDE NÃO TRAVA POR LETRA (01/12/2026).
//
// O DEFEITO: cada letra digitada varre o catálogo inteiro, e para CADA produto
// `produtoCombinaComBusca` normalizava de novo nome, categoria, descrição
// (centenas de caracteres), código e as 40 variações -- ~155 ms por letra com
// 1.500 produtos (medido 30/11), e a caixinha do topo ~280 ms.
//
// O CONSERTO: o texto de busca de cada produto é normalizado UMA vez e
// guardado num WeakMap pelo PRÓPRIO objeto do produto (quando o produto muda,
// a lista recebe um objeto novo, e o texto é refeito). O resultado da busca
// tem de ser IDÊNTICO ao de antes.
//
// O QUE ESTA SUÍTE TRAVA:
//   1. igualdade: para um catálogo de casos (acento, código, código de
//      variação, variação sem estoque/desligada, termo de 1 letra, plural,
//      apóstrofo, percentual, 0 resultado, busca vazia), os ids achados e a
//      pontuação de cada produto são os de antes do conserto (congelados aqui),
//      na primeira passada e na segunda (com o texto já guardado);
//   2. digitar letra por letra normaliza o texto de cada produto uma vez só;
//   3. produto trocado por outro objeto (nome novo) é relido -- nada de
//      resultado velho.
import { afterEach, describe, expect, it, vi } from "vitest";

const contagem = vi.hoisted(() => ({ textos: [] as unknown[] }));

vi.mock("@/lib/utils", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/utils")>();
  return {
    ...original,
    normalizeText: (texto: string | null | undefined) => {
      contagem.textos.push(texto);
      return original.normalizeText(texto);
    },
  };
});

import {
  pontuadorDaBusca,
  produtoCombinaComBusca,
} from "@/lib/busca-de-produtos";

const CATALOGO = [
  {
    id: "p1",
    name: "Calça Jeans Azul",
    category: "Calças",
    description: null,
    sku: "CJ-001",
    variants: [
      { value: "38", sku: "CJ-001-38", active: true, stockIncrement: 2 },
      { value: "40", sku: "CJ-001-40", active: true, stockIncrement: 0 },
    ],
  },
  {
    id: "p2",
    name: "Camiseta Básica Preta",
    category: "Camisetas",
    description: "Algodão penteado",
    sku: "CB-77",
    variants: [
      { value: "M", sku: null, active: true, stockIncrement: 1 },
      { value: "GG", sku: "CB-77-GG", active: false, stockIncrement: 5 },
    ],
  },
  {
    id: "p3",
    name: "Anel de Prata",
    category: "Acessórios",
    description: "Anéis delicados d’água",
    sku: "AN-1",
  },
  {
    id: "p4",
    name: "Pão de Mel",
    category: "Doces",
    description: "Caixa com 6 unidades, 50% cacau",
    sku: null,
  },
  {
    id: "p5",
    name: "Bolsa Grande Preta",
    category: "Bolsas",
    description: "Couro legítimo",
    sku: "BG",
    variants: [
      { value: "Preto / M", sku: "BG-PM", active: true, stockIncrement: 3 },
    ],
  },
  {
    id: "p6",
    name: "Colares Coração",
    category: "Acessórios",
    description: "",
    sku: "COL-9",
  },
  {
    id: "p7",
    name: "Guarda-Chuva",
    category: "Casa",
    description: "Fácil de abrir",
    sku: "GC",
  },
];
const TERMOS = [
  "",
  "   ",
  "calca",
  "CALÇA",
  "calcas",
  "cj-001",
  "CJ-001-38",
  "40",
  "38",
  "m",
  "c",
  "ca",
  "preta",
  "bolsa preta",
  "preta bolsa",
  "aneis",
  "anel",
  "paes",
  "pao",
  "xyzq",
  "gg",
  "de",
  "dagua",
  "d'agua",
  "50%",
  "colar",
  "guarda chuva",
  "guarda-chuva",
  "facil",
  "faceis",
  "acessorios",
  "bg",
  "BG-PM",
  "algodao",
  "camisetas preta",
  "z",
];

// Congelado com o codigo de ANTES do conserto (base 1.5.256), termo a termo.
const ESPERADO: Record<
  string,
  { ids: string[]; pontos: Record<string, number> }
> = {
  "38": {
    ids: ["p1"],
    pontos: {
      p1: 5,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "40": {
    ids: [],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "": {
    ids: ["p1", "p2", "p3", "p4", "p5", "p6", "p7"],
    pontos: {
      p1: 115,
      p2: 115,
      p3: 115,
      p4: 115,
      p5: 115,
      p6: 115,
      p7: 115,
    },
  },
  "   ": {
    ids: ["p1", "p2", "p3", "p4", "p5", "p6", "p7"],
    pontos: {
      p1: 115,
      p2: 115,
      p3: 115,
      p4: 115,
      p5: 115,
      p6: 115,
      p7: 115,
    },
  },
  calca: {
    ids: ["p1"],
    pontos: {
      p1: 145,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  CALÇA: {
    ids: ["p1"],
    pontos: {
      p1: 145,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  calcas: {
    ids: ["p1"],
    pontos: {
      p1: 75,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "cj-001": {
    ids: ["p1"],
    pontos: {
      p1: 221,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "CJ-001-38": {
    ids: ["p1"],
    pontos: {
      p1: 256,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  m: {
    ids: ["p2", "p5"],
    pontos: {
      p1: 0,
      p2: 110,
      p3: 0,
      p4: 75,
      p5: 10,
      p6: 0,
      p7: 0,
    },
  },
  c: {
    ids: [],
    pontos: {
      p1: 150,
      p2: 150,
      p3: 45,
      p4: 45,
      p5: 5,
      p6: 150,
      p7: 120,
    },
  },
  ca: {
    ids: ["p1", "p2", "p3", "p4", "p6", "p7"],
    pontos: {
      p1: 145,
      p2: 145,
      p3: 5,
      p4: 5,
      p5: 0,
      p6: 70,
      p7: 40,
    },
  },
  preta: {
    ids: ["p2", "p5"],
    pontos: {
      p1: 0,
      p2: 70,
      p3: 0,
      p4: 0,
      p5: 70,
      p6: 0,
      p7: 0,
    },
  },
  "bolsa preta": {
    ids: ["p5"],
    pontos: {
      p1: 0,
      p2: 20,
      p3: 0,
      p4: 0,
      p5: 55,
      p6: 0,
      p7: 0,
    },
  },
  "preta bolsa": {
    ids: ["p5"],
    pontos: {
      p1: 0,
      p2: 20,
      p3: 0,
      p4: 0,
      p5: 55,
      p6: 0,
      p7: 0,
    },
  },
  aneis: {
    ids: ["p3"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 25,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  anel: {
    ids: ["p3"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 105,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  paes: {
    ids: ["p4"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 20,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  pao: {
    ids: ["p4"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 105,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  xyzq: {
    ids: [],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  gg: {
    ids: [],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  de: {
    ids: ["p3", "p4", "p5", "p7"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 75,
      p4: 75,
      p5: 70,
      p6: 0,
      p7: 5,
    },
  },
  dagua: {
    ids: ["p3"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 5,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "d'agua": {
    ids: ["p3"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 5,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "50%": {
    ids: ["p4"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 5,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  colar: {
    ids: ["p6"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 105,
      p7: 0,
    },
  },
  "guarda chuva": {
    ids: ["p7"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 40,
    },
  },
  "guarda-chuva": {
    ids: ["p7"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 140,
    },
  },
  facil: {
    ids: ["p7"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 5,
    },
  },
  faceis: {
    ids: ["p7"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  acessorios: {
    ids: ["p3", "p6"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 55,
      p4: 0,
      p5: 0,
      p6: 55,
      p7: 0,
    },
  },
  bg: {
    ids: ["p5"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 186,
      p6: 0,
      p7: 0,
    },
  },
  "BG-PM": {
    ids: ["p5"],
    pontos: {
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 221,
      p6: 0,
      p7: 0,
    },
  },
  algodao: {
    ids: ["p2"],
    pontos: {
      p1: 0,
      p2: 5,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
  "camisetas preta": {
    ids: ["p2"],
    pontos: {
      p1: 0,
      p2: 55,
      p3: 0,
      p4: 0,
      p5: 20,
      p6: 0,
      p7: 0,
    },
  },
  z: {
    ids: [],
    pontos: {
      p1: 70,
      p2: 0,
      p3: 0,
      p4: 0,
      p5: 0,
      p6: 0,
      p7: 0,
    },
  },
};

const ESPERADO_POR_TERMO = new Map(Object.entries(ESPERADO));

/** Cópia funda: objetos NOVOS, sem nada guardado de outro teste. */
const catalogoNovo = () =>
  CATALOGO.map((p) => ({
    ...p,
    variants: p.variants?.map((v) => ({ ...v })),
  }));

function resultado(catalogo: ReturnType<typeof catalogoNovo>, termo: string) {
  const pontuar = pontuadorDaBusca(termo);
  const pontos: Record<string, number> = {};
  for (const p of catalogo) pontos[p.id] = pontuar(p);
  return {
    ids: catalogo
      .filter((p) => produtoCombinaComBusca(p, termo))
      .map((p) => p.id),
    pontos,
  };
}

afterEach(() => {
  contagem.textos.length = 0;
});

describe("busca: resultado idêntico ao de antes do texto memorizado", () => {
  it("cada termo acha os mesmos produtos, com a mesma pontuação, na 1a e na 2a passada", () => {
    const catalogo = catalogoNovo();
    for (const passada of [1, 2]) {
      for (const termo of TERMOS) {
        expect(
          { passada, termo, ...resultado(catalogo, termo) },
          `termo "${termo}" (passada ${passada})`,
        ).toEqual({ passada, termo, ...ESPERADO_POR_TERMO.get(termo) });
      }
    }
  });
});

describe("busca: o texto de cada produto é normalizado uma vez só", () => {
  it("digitar c, ca, cal, calc, calca normaliza o nome e a descrição de cada produto UMA vez", () => {
    const catalogo = catalogoNovo();
    contagem.textos.length = 0;
    for (const termo of ["c", "ca", "cal", "calc", "calca"]) {
      catalogo.filter((p) => produtoCombinaComBusca(p, termo));
    }
    for (const p of catalogo) {
      const vezesDoNome = contagem.textos.filter((t) => t === p.name).length;
      expect(vezesDoNome, `nome de ${p.id}`).toBe(1);
      if (p.description) {
        const vezes = contagem.textos.filter((t) => t === p.description).length;
        expect(vezes, `descrição de ${p.id}`).toBe(1);
      }
    }
  });

  it("a pontuação também não renormaliza o produto a cada letra", () => {
    const catalogo = catalogoNovo();
    contagem.textos.length = 0;
    for (const termo of ["p", "pr", "pre", "pret", "preta"]) {
      const pontuar = pontuadorDaBusca(termo);
      for (const p of catalogo) pontuar(p);
    }
    for (const p of catalogo) {
      const vezesDoNome = contagem.textos.filter((t) => t === p.name).length;
      expect(vezesDoNome, `nome de ${p.id}`).toBe(1);
    }
  });

  it("produto trocado por outro objeto (nome novo) é relido: nada de resultado velho", () => {
    const catalogo = catalogoNovo();
    expect(produtoCombinaComBusca(catalogo[0], "calca")).toBe(true);
    expect(pontuadorDaBusca("calca")(catalogo[0])).toBe(
      ESPERADO.calca.pontos.p1,
    );

    // A lojista renomeou: a lista recebe um objeto NOVO (estado imutável).
    const renomeado = { ...catalogo[0], name: "Saia Midi", category: "Saias" };
    expect(produtoCombinaComBusca(renomeado, "calca")).toBe(false);
    expect(produtoCombinaComBusca(renomeado, "saia")).toBe(true);
    expect(pontuadorDaBusca("calca")(renomeado)).toBe(0);
    expect(pontuadorDaBusca("saia")(renomeado)).toBeGreaterThan(0);
    // O objeto antigo continua respondendo pelo que ele é.
    expect(produtoCombinaComBusca(catalogo[0], "calca")).toBe(true);
  });
});
