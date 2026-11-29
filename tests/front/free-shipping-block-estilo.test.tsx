// @vitest-environment jsdom
import { FreeShippingBlock } from "@/components/ui/custom/FreeShippingBlock";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  config: {
    freeShippingMin: 150,
    freeShippingCardStyle: undefined as string | undefined,
    nationalShippingStrategy: "desligado",
    nationalShippingMin: 150,
    nationalBenefitScope: "todas",
    localDeliveryEnabled: true,
    enabledShippingMethods: undefined as string[] | undefined,
  },
  cartTotal: 129.9,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: estado.config }),
}));
vi.mock("@/contexts/CartContext", () => ({
  useCartContext: () => ({ cartTotal: estado.cartTotal }),
}));
// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("estilo do card de frete na Home", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    estado.config = {
      freeShippingMin: 150,
      freeShippingCardStyle: "compacto",
      nationalShippingStrategy: "desligado",
      nationalShippingMin: 150,
      nationalBenefitScope: "todas",
      localDeliveryEnabled: true,
      enabledShippingMethods: undefined,
    };
    estado.cartTotal = 129.9;
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(() => act(() => root.unmount()));
  function texto(elemento: Element | null) {
    return elemento?.textContent?.replace(/\s+/g, " ");
  }
  function montar() {
    act(() => root.render(<FreeShippingBlock />));
    return texto(container);
  }
  it("sem coluna continua completo, sem mudar o card atual", () => {
    estado.config.freeShippingCardStyle = undefined;
    expect(montar()).toContain("Falta pouquinho");
    expect(container.firstElementChild?.className).toContain("min-h-[172px]");
  });

  it.each(["compacto", "completo"])(
    "aviso %s explica o empate entre opções nacionais mais baratas",
    (estilo) => {
      estado.config.freeShippingCardStyle = estilo;
      estado.config.nationalShippingStrategy = "acima_de_valor";
      estado.config.nationalBenefitScope = "mais_barata";
      estado.cartTotal = 150;

      const conteudo = montar();
      expect(conteudo).toContain(
        "Entrega local grátis. Para envios nacionais, o frete é grátis na opção mais barata. Se houver empate, todas as mais baratas ficam grátis.",
      );
      expect(conteudo).not.toContain("Seu carrinho já ganhou entrega grátis!");
    },
  );

  it.each([
    ["compacto", "Já vale para o seu carrinho."],
    ["completo", "Seu carrinho já ganhou entrega grátis!"],
  ])(
    "meta atingida no card %s sem entrega própria limita o benefício",
    (estilo, semRessalva) => {
      estado.config.freeShippingCardStyle = estilo;
      estado.config.nationalShippingStrategy = "acima_de_valor";
      estado.config.nationalBenefitScope = "mais_barata";
      estado.config.localDeliveryEnabled = false;
      estado.cartTotal = 150;

      const conteudo = montar();
      expect(conteudo).not.toContain(semRessalva);
      expect(conteudo).not.toContain("Entrega local grátis.");
      expect(conteudo).toContain(
        "Para envios nacionais, o frete é grátis na opção mais barata. Se houver empate, todas as mais baratas ficam grátis.",
      );
    },
  );

  it.each([
    ["compacto", "Todo pedido"],
    ["completo", "Qualquer pedido"],
  ])(
    "sempre grátis em todas as opções no card %s depende do CEP",
    (estilo, inicio) => {
      estado.config.freeShippingCardStyle = estilo;
      estado.config.freeShippingMin = 0.01;
      estado.config.nationalShippingStrategy = "sempre";

      const conteudo = montar();
      expect(conteudo).not.toContain(`${inicio} sai com entrega grátis.`);
      expect(conteudo).toContain(
        `${inicio} sai com entrega grátis se houver envio para seu CEP.`,
      );
    },
  );

  it.each([
    ["compacto", "Já vale para o seu carrinho se houver envio para seu CEP."],
    [
      "completo",
      "Seu carrinho já ganhou entrega grátis se houver envio para seu CEP.",
    ],
  ])("meta atingida no card %s depende do CEP", (estilo, aviso) => {
    estado.config.freeShippingCardStyle = estilo;
    estado.config.nationalShippingStrategy = "acima_de_valor";
    estado.cartTotal = 150;

    expect(montar()).toContain(aviso);
  });

  it("o cartão completo sempre grátis só diz toda a loja no alcance todas", () => {
    estado.config.freeShippingCardStyle = "completo";
    estado.config.freeShippingMin = 0.01;
    estado.config.nationalShippingStrategy = "sempre";
    estado.config.nationalBenefitScope = "mais_barata";

    expect(montar()).not.toMatch(/toda a loja/i);
    expect(texto(container.querySelector("h3"))).toBe(
      "Frete grátis na opção mais barata",
    );

    estado.config.nationalBenefitScope = "todas";
    montar();
    expect(texto(container.querySelector("h3"))).toBe(
      "Frete grátis em toda a loja",
    );
  });

  it.each([
    [
      "compacto",
      "A opção mais barata sai grátis se houver envio para seu CEP.",
      "Todo pedido sai com entrega grátis se houver envio para seu CEP.",
    ],
    [
      "completo",
      "Se houver envio para seu CEP, a opção nacional mais barata sai grátis.",
      "Qualquer pedido sai com entrega grátis se houver envio para seu CEP.",
    ],
  ])(
    "sempre grátis no card %s respeita o alcance nacional",
    (estilo, restrito, todas) => {
      estado.config.freeShippingCardStyle = estilo;
      estado.config.freeShippingMin = 0.01;
      estado.config.nationalShippingStrategy = "sempre";
      estado.config.nationalBenefitScope = "mais_barata";

      const conteudo = montar();
      expect(conteudo).toContain(restrito);
      expect(conteudo).not.toContain(todas);

      estado.config.nationalBenefitScope = "todas";
      expect(montar()).toContain(todas);
    },
  );

  it.each(["compacto", "completo"])(
    "aviso %s não promete envio nacional sem transportadora",
    (estilo) => {
      estado.config.freeShippingCardStyle = estilo;
      estado.config.nationalShippingStrategy = "acima_de_valor";
      estado.config.nationalBenefitScope = "mais_barata";
      estado.config.enabledShippingMethods = ["store-pickup"];
      estado.cartTotal = 150;

      const conteudo = montar();
      expect(conteudo).toMatch(/frete grátis/i);
      expect(conteudo).not.toMatch(/envios? naciona(?:l|is)/i);
    },
  );

  for (const soLocal of [false, true]) {
    describe(soLocal ? "somente entrega local" : "regras iguais", () => {
      beforeEach(() => {
        estado.config.nationalShippingStrategy = soLocal
          ? "desligado"
          : "acima_de_valor";
      });

      function conferirAnel(liberado: boolean, percentual: number) {
        const anel = container.querySelector("svg");
        expect(anel?.getAttribute("aria-hidden")).toBe("true");
        expect(anel?.getAttribute("width")).toBe("40");
        expect(anel?.getAttribute("height")).toBe("40");
        expect(anel?.getAttribute("stroke-width")).toBe("3.5");
        expect(
          container.querySelector(liberado ? ".lucide-check" : ".lucide-truck"),
        ).not.toBeNull();
        const circulos = anel?.querySelectorAll("circle");
        // Progresso 0: só o trilho (sem arco, sem pontinho verde no topo).
        expect(circulos).toHaveLength(percentual > 0 ? 2 : 1);
        if (percentual <= 0) return;
        const arco = circulos?.[1];
        expect(arco?.getAttribute("r")).toBe("18.25");
        expect(arco?.getAttribute("cx")).toBe("-20");
        expect(arco?.getAttribute("cy")).toBe("20");
        expect(arco?.getAttribute("stroke-linecap")).toBe("round");
        expect(arco?.getAttribute("pathLength")).toBe("100");
        expect(arco?.getAttribute("stroke-dasharray")).toBe("100");
        expect(Number(arco?.getAttribute("stroke-dashoffset"))).toBeCloseTo(
          100 - percentual,
        );
      }

      for (const total of [129.9, 0, 211.7]) {
        it(`compacto com R$ ${total} comunica a meta sem valores com barra`, () => {
          estado.cartTotal = total;
          const conteudo = montar();
          expect(texto(container.querySelector("p"))).toBe(
            `Frete grátis${soLocal ? " na cidade" : ""}`,
          );
          expect(texto(container.querySelector("h3"))).toBe(
            total >= 150
              ? "Liberado"
              : total
                ? "Faltam R$ 20,10"
                : "Faltam R$ 150,00",
          );
          const meta =
            total >= 150
              ? soLocal
                ? "Já vale para o seu carrinho."
                : "Já vale para o seu carrinho se houver envio para seu CEP."
              : total
                ? "R$ 129,90 de R$ 150,00"
                : "Compras a partir de R$ 150,00";
          expect(texto(container.querySelector("p:last-child"))).toBe(meta);
          expect(conteudo).not.toContain("/");
          if (total >= 150) expect(conteudo).not.toContain("Faltam");

          const progresso = container.querySelector('[role="progressbar"]');
          expect(progresso?.contains(container.querySelector("svg"))).toBe(
            true,
          );
          expect(progresso?.getAttribute("aria-label")).toBe(
            "Progresso para o frete grátis",
          );
          expect(progresso?.getAttribute("aria-valuemin")).toBe("0");
          expect(progresso?.getAttribute("aria-valuemax")).toBe("100");
          expect(progresso?.getAttribute("aria-valuenow")).toBe(
            String(Math.floor(Math.min((total / 150) * 100, 100))),
          );
          expect(
            progresso?.getAttribute("aria-valuetext")?.replace(/\s/g, " "),
          ).toBe(
            `${total ? (total >= 150 ? "R$ 211,70" : "R$ 129,90") : "R$ 0,00"} de R$ 150,00 para o frete grátis`,
          );
          conferirAnel(total >= 150, Math.min((total / 150) * 100, 100));
        });
      }
      it("sempre grátis não inventa meta nem progressbar", () => {
        estado.config.freeShippingMin = 0.01;
        estado.config.nationalShippingStrategy = soLocal
          ? "desligado"
          : "sempre";
        estado.cartTotal = 0;
        expect(montar()).not.toMatch(/0,01|Faltam|\//);
        expect(texto(container.querySelector("p"))).toBe(
          `Frete grátis${soLocal ? " na cidade" : ""}`,
        );
        expect(texto(container.querySelector("h3"))).toBe("Liberado");
        expect(texto(container.querySelector("p:last-child"))).toBe(
          soLocal
            ? "Pedido com entrega local sai grátis."
            : "Todo pedido sai com entrega grátis se houver envio para seu CEP.",
        );
        expect(container.querySelector('[role="progressbar"]')).toBeNull();
        conferirAnel(true, 100);
      });
    });
  }

  it("compacto atingido continua respeitando o arredondamento em centavos", () => {
    estado.cartTotal = 149.999;
    expect(montar()).not.toContain("Faltam");
    expect(texto(container.querySelector("h3"))).toBe("Liberado");
    expect(
      container
        .querySelectorAll("circle")[1]
        ?.getAttribute("stroke-dashoffset"),
    ).toBe("0");
  });
  it.each([-20, Number.NaN])(
    "anel protege progresso inválido (%s): só o trilho, sem arco verde",
    (total) => {
      estado.cartTotal = total;
      montar();
      const circulos = container
        .querySelector("svg")!
        .querySelectorAll("circle");
      expect(circulos).toHaveLength(1);
      expect(circulos[0]?.getAttribute("stroke")).toBe("#27272A");
    },
  );
  it("ícone: caminhão cinza enquanto falta, check verde quando liberado", () => {
    estado.cartTotal = 10;
    montar();
    const caminhao = container.querySelector(".lucide-truck");
    expect(caminhao?.getAttribute("class")).toContain("text-zinc-400");
    expect(caminhao?.getAttribute("width")).toBe("18");
    estado.cartTotal = 150;
    montar();
    const check = container.querySelector(".lucide-check");
    expect(check?.getAttribute("class")).toContain("text-emerald-400");
    expect(check?.getAttribute("aria-hidden")).toBe("true");
  });
  it("cartão tem as medidas do desenho aprovado (66px, 18px, textos >= 11px)", () => {
    estado.cartTotal = 129.9;
    montar();
    const card = container.firstElementChild!;
    for (const c of [
      "min-h-[66px]",
      "rounded-[18px]",
      "gap-2.5",
      "px-3",
      "py-2",
    ])
      expect(card.className).toContain(c);
    expect(container.querySelector("p")?.className).toContain("text-[11px]");
    expect(container.querySelector("h3")?.className).toContain("text-base");
    expect(container.querySelector("p:last-child")?.className).toContain(
      "text-xs",
    );
  });
  it("compacto contém textos e valores grandes sem forçar largura mínima", () => {
    estado.config.freeShippingMin = 12345.67;
    estado.cartTotal = 1999.9;
    montar();
    const card = container.firstElementChild!;
    expect(card.className).toContain("w-full");
    expect(card.className).toContain("min-h-[66px]");
    expect(card.className).toContain("rounded-[18px]");
    const coluna = container.querySelector("h3")!.parentElement!;
    expect(coluna.className).toContain("min-w-0");
    // Contrato da Home: texto nunca é cortado; o cartão cresce (min-h).
    for (const linha of coluna.children)
      expect(linha.className).not.toMatch(/truncate|line-clamp|text-overflow/);
    expect(texto(container.querySelector("p:last-child"))).toBe(
      "R$ 1.999,90 de R$ 12.345,67",
    );
  });
  it("compacto não promete frete grátis quando a regra está desligada", () => {
    estado.config.freeShippingMin = 0;
    expect(montar()).toBe("");
  });
});
