import { describe, expect, it } from "vitest";

import { dicaDoDescontoPorOpcao } from "@/lib/dica-desconto-por-opcao";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";

interface OpcaoDeTeste {
  name: string;
  value: string;
  active: boolean;
  stockIncrement?: number;
  priceOverride?: number | null;
}

const opcao = (
  value: string,
  extra: Partial<OpcaoDeTeste> = {},
): OpcaoDeTeste => ({
  name: "Tamanho",
  value,
  active: true,
  stockIncrement: 5,
  ...extra,
});

describe("dicaDoDescontoPorOpcao", () => {
  it("(a) sem variação devolve null", () => {
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 120,
        variacoes: [],
      }),
    ).toBeNull();

    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 120,
      }),
    ).toBeNull();
  });

  it("(b) 'De' maior que a opção barata com estoque devolve a dica de estoque", () => {
    const dica = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        opcao("Mini", { priceOverride: 70, stockIncrement: 5 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });

    expect(dica).toEqual({
      opcao: "Mini",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção Mini tiver estoque.",
    });
  });

  it("(b2) 'De' maior que o base mas só a opção barata gera desconto (demais acima do 'De')", () => {
    const dica = dicaDoDescontoPorOpcao({
      preco: 50,
      precoOriginal: 70,
      variacoes: [
        opcao("Mini", { priceOverride: 30, stockIncrement: 3 }),
        opcao("Kit", { priceOverride: 90, stockIncrement: 5 }),
      ],
    });

    expect(dica).toEqual({
      opcao: "Mini",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção Mini tiver estoque.",
    });
  });

  it("(b3) quando uma opção no preço base também dá desconto, a promoção não depende só da mais barata", () => {
    expect(
      dicaDoDescontoPorOpcao({
        preco: 50,
        precoOriginal: 70,
        variacoes: [
          opcao("Mini", { priceOverride: 30, stockIncrement: 5 }),
          opcao("Normal", { stockIncrement: 5 }),
        ],
      }),
    ).toBeNull();

    expect(
      dicaDoDescontoPorOpcao({
        preco: 50,
        precoOriginal: 70,
        variacoes: [
          opcao("Mini", { priceOverride: 30, stockIncrement: 0 }),
          opcao("Normal", { stockIncrement: 5 }),
        ],
      }),
    ).toBeNull();
  });

  it("(c) opção barata esgotada devolve o aviso de esgotada (estoque 0 ou ausente)", () => {
    const esgotadaZero = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        opcao("Mini", { priceOverride: 70, stockIncrement: 0 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });

    expect(esgotadaZero).toEqual({
      opcao: "Mini",
      esgotada: true,
      texto:
        "Agora a loja não mostra esta promoção: a opção Mini está esgotada.",
    });

    const esgotadaSemCampo = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        { name: "Tamanho", value: "Mini", active: true, priceOverride: 70 },
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });

    expect(esgotadaSemCampo).toEqual({
      opcao: "Mini",
      esgotada: true,
      texto:
        "Agora a loja não mostra esta promoção: a opção Mini está esgotada.",
    });
  });

  it("(c2) se a mais barata esgotou mas outra barata ainda mantém o desconto, cita a que vende", () => {
    const dica = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        opcao("Mini", { priceOverride: 70, stockIncrement: 0 }),
        opcao("Médio", { priceOverride: 80, stockIncrement: 2 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });

    expect(dica).toEqual({
      opcao: "Médio",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção Médio tiver estoque.",
    });
  });

  it("(d) preço base já é o menor devolve null", () => {
    expect(
      dicaDoDescontoPorOpcao({
        preco: 50,
        precoOriginal: 70,
        variacoes: [
          opcao("P", { stockIncrement: 5 }),
          opcao("G", { priceOverride: 90, stockIncrement: 5 }),
        ],
      }),
    ).toBeNull();

    expect(
      dicaDoDescontoPorOpcao({
        preco: 50,
        precoOriginal: 70,
        variacoes: [opcao("Kit", { priceOverride: 90, stockIncrement: 5 })],
      }),
    ).toBeNull();
  });

  it("(e) variação inativa ou de grupo secundário não conta", () => {
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 90,
        variacoes: [
          opcao("Mini", {
            priceOverride: 70,
            active: false,
            stockIncrement: 5,
          }),
          opcao("Normal", { stockIncrement: 5 }),
        ],
      }),
    ).toBeNull();

    // Grupo principal é "Cor" ("Cor" < "Tamanho"); "Tamanho" é secundário.
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 90,
        variacoes: [
          opcao("Azul", { name: "Cor", stockIncrement: 5 }),
          opcao("Mini", {
            name: "Tamanho",
            priceOverride: 70,
            stockIncrement: 5,
          }),
        ],
      }),
    ).toBeNull();

    // Quando o grupo principal também tem opção barata, cita a dele.
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 90,
        variacoes: [
          opcao("Mini", {
            name: "Tamanho",
            priceOverride: 50,
            stockIncrement: 5,
          }),
          opcao("Azul", { name: "Cor", priceOverride: 80, stockIncrement: 5 }),
        ],
      }),
    ).toEqual({
      opcao: "Azul",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção Azul tiver estoque.",
    });
  });

  it("(f) priceOverride 0 vale como preço (>= 0), igual ao precosPossiveis", () => {
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 90,
        variacoes: [
          opcao("Brinde", { priceOverride: 0, stockIncrement: 1 }),
          opcao("Normal", { stockIncrement: 5 }),
        ],
      }),
    ).toEqual({
      opcao: "Brinde",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção Brinde tiver estoque.",
    });

    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 0.5,
        variacoes: [
          opcao("Brinde", { priceOverride: -0, stockIncrement: 0 }),
          opcao("Normal", { stockIncrement: 5 }),
        ],
      }),
    ).toEqual({
      opcao: "Brinde",
      esgotada: true,
      texto:
        "Agora a loja não mostra esta promoção: a opção Brinde está esgotada.",
    });

    // Negativo e NaN são inválidos e caem no preço base.
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 90,
        variacoes: [
          opcao("Invalida", { priceOverride: -10, stockIncrement: 5 }),
          opcao("NaN", { priceOverride: Number.NaN, stockIncrement: 5 }),
        ],
      }),
    ).toBeNull();
  });

  it("(g) 'De' menor ou igual ao preço (ou ausente/inválido) devolve null", () => {
    const base = {
      preco: 100,
      variacoes: [
        opcao("Mini", { priceOverride: 70, stockIncrement: 5 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    };

    expect(dicaDoDescontoPorOpcao({ ...base, precoOriginal: 70 })).toBeNull();
    expect(dicaDoDescontoPorOpcao({ ...base, precoOriginal: 60 })).toBeNull();
    expect(dicaDoDescontoPorOpcao({ ...base, precoOriginal: 0 })).toBeNull();
    expect(dicaDoDescontoPorOpcao({ ...base, precoOriginal: null })).toBeNull();
    expect(dicaDoDescontoPorOpcao({ ...base })).toBeNull();
    expect(
      dicaDoDescontoPorOpcao({ ...base, precoOriginal: Number.NaN }),
    ).toBeNull();
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 70.004,
        variacoes: [opcao("Mini", { priceOverride: 70.001 })],
      }),
    ).toBeNull();
  });

  it("(h) opções baratas empatadas citam a primeira por ordem do formulário", () => {
    const comEstoque = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        opcao("PP", { priceOverride: 70, stockIncrement: 3 }),
        opcao("Mini", { priceOverride: 70, stockIncrement: 8 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });
    expect(comEstoque).toEqual({
      opcao: "PP",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção PP tiver estoque.",
    });

    const todasEsgotadas = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        opcao("PP", { priceOverride: 70, stockIncrement: 0 }),
        opcao("Mini", { priceOverride: 70, stockIncrement: 0 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });
    expect(todasEsgotadas).toEqual({
      opcao: "PP",
      esgotada: true,
      texto: "Agora a loja não mostra esta promoção: a opção PP está esgotada.",
    });

    // Quando só a segunda empatada tem estoque, a promoção continua viva por ela.
    const segundaComEstoque = dicaDoDescontoPorOpcao({
      preco: 100,
      precoOriginal: 90,
      variacoes: [
        opcao("PP", { priceOverride: 70, stockIncrement: 0 }),
        opcao("Mini", { priceOverride: 70, stockIncrement: 4 }),
        opcao("Normal", { stockIncrement: 5 }),
      ],
    });
    expect(segundaComEstoque).toEqual({
      opcao: "Mini",
      esgotada: false,
      texto: "Este desconto só aparece enquanto a opção Mini tiver estoque.",
    });
  });

  it("(i) produto esgotado por inteiro (outro grupo sem estoque) não dá dica: a vitrine ignora estoque", () => {
    // Cor "Azul" (principal) sem estoque na barata e "Tamanho" inteiro esgotado:
    // `precoDeVitrine` cai para o menor preço sem olhar estoque e MOSTRA a
    // promoção (com "Esgotado" por cima) — dizer "a loja não mostra" seria falso.
    const variacoes = [
      opcao("Azul", { name: "Cor", priceOverride: 70, stockIncrement: 0 }),
      opcao("Vermelho", { name: "Cor", stockIncrement: 5 }),
      opcao("P", { name: "Tamanho", stockIncrement: 0 }),
      opcao("G", { name: "Tamanho", stockIncrement: 0 }),
    ];
    expect(
      precoDeVitrine({ price: 100, originalPrice: 90, variants: variacoes })
        .precoOriginal,
    ).toBe(90);
    expect(
      dicaDoDescontoPorOpcao({ preco: 100, precoOriginal: 90, variacoes }),
    ).toBeNull();

    // Com estoque em todos os grupos, a mesma barata esgotada volta a dar dica.
    const comEstoqueNoOutroGrupo = variacoes.map((v) =>
      v.name === "Tamanho" && v.value === "G" ? { ...v, stockIncrement: 3 } : v,
    );
    expect(
      precoDeVitrine({
        price: 100,
        originalPrice: 90,
        variants: comEstoqueNoOutroGrupo,
      }).precoOriginal,
    ).toBeNull();
    expect(
      dicaDoDescontoPorOpcao({
        preco: 100,
        precoOriginal: 90,
        variacoes: comEstoqueNoOutroGrupo,
      }),
    ).toEqual({
      opcao: "Azul",
      esgotada: true,
      texto:
        "Agora a loja não mostra esta promoção: a opção Azul está esgotada.",
    });
  });
});
