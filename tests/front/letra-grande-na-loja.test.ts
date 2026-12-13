// Contratos de classe/CSS da loja com a letra do celular aumentada (130% e
// 200%, 360 e 320 px). O jsdom não faz layout: o que se trava aqui é a regra
// que, medida num Chromium de verdade, mantém cada peça dentro da tela. A 100%
// cada uma resolve para o mesmo tamanho de antes (os tetos em px/vw só ganham
// quando a letra cresce).
import { readFileSync } from "node:fs";
import pix from "@/components/checkout/PagamentoOnline.tsx?raw";
import devolucao from "@/components/devolucao/SolicitarDevolucaoSheet.tsx?raw";
import carrinho from "@/components/ui/custom/CartItemsList.tsx?raw";
import categorias from "@/components/ui/custom/CategoryFilter.tsx?raw";
import folha from "@/components/ui/custom/FolhaDeOpcoes.tsx?raw";
import vitrine from "@/components/ui/custom/ProductCard.tsx?raw";
import quantidade from "@/components/ui/custom/QuantitySelector.tsx?raw";
import inicio from "@/views/customer/HomeView.tsx?raw";
import pedido from "@/views/customer/OrderDetailsView.tsx?raw";
import { type AtRule, type Rule, parse } from "postcss";
import { describe, expect, it } from "vitest";

const css = parse(readFileSync("src/index.css", "utf8"));

/** Declarações de `seletor` dentro do `@container` da barra do checkout. */
function naBarraEstreita(seletor: string): Record<string, string> {
  const achadas: Record<string, string> = {};
  css.walkAtRules("container", (consulta: AtRule) => {
    consulta.walkRules((regra: Rule) => {
      if (regra.selector !== seletor) return;
      regra.walkDecls((d) => {
        achadas[d.prop] = d.value;
      });
    });
  });
  return achadas;
}

describe("letra grande na loja", () => {
  it("carrinho: os dados descem para baixo da foto quando não cabem, e o botão da pílula tem teto pela tela", () => {
    expect(carrinho).toContain("relative z-10 flex flex-wrap gap-3");
    expect(carrinho).toContain("flex min-w-[min(100%,6rem)] flex-1 flex-col");
    expect(quantidade).toContain("size-[min(2.75rem,17vw)] shrink-0");
  });

  it("vitrine e PIX: o valor encolhe pela largura, sem piso em rem que estoura", () => {
    expect(vitrine).toContain("text-[length:min(14cqi,1.25rem)]");
    expect(pix).toContain("text-[length:min(1.875rem,11vw)]");
  });

  it("categorias e Filtros: no celular a altura é mínima, não fixa (o nome não some)", () => {
    expect(
      categorias.split("max-lg:h-auto max-lg:min-h-[80px]").length - 1,
    ).toBe(2);
    expect(inicio).toContain("max-lg:h-auto max-lg:min-h-[80px]");
    expect(inicio).toContain("max-lg:h-auto max-lg:min-h-[88px]");
  });

  it("pedido: rastreio e 'Você avaliou' descem de linha em vez de sair do cartão", () => {
    expect(pedido).toContain("mt-4 flex flex-wrap items-center gap-2");
    expect(pedido).toContain("min-w-[min(100%,3.5rem)] flex-1");
    expect(pedido).toContain("mb-4 flex flex-wrap items-center");
  });

  it("folha de opções: o botão desce inteiro e o seletor cresce com os próprios botões", () => {
    expect(folha).toContain("flex flex-wrap items-center gap-2.5");
    expect(folha).toContain("min-w-[min(100%,8rem)] flex-1");
    expect(quantidade).not.toContain("w-[116px]");
    // O rodapé da folha agora ocupa duas linhas: o corpo rola e a lista de
    // opções não pode ser esmagada até sumir.
    expect(folha).toContain("sticky bottom-0 shrink-0 bg-white");
    expect(folha).toContain("[@container_(max-width:16.99rem)]:shrink-0");
  });

  it("devolução: item, datas e rodapé quebram de linha", () => {
    expect(devolucao).toContain(
      "flex flex-wrap items-center gap-3 rounded-2xl",
    );
    expect(devolucao).toContain("min-w-[min(100%,3.25rem)] flex-1");
    expect(devolucao).toContain("flex flex-wrap items-center justify-between");
    expect(devolucao).toContain("flex shrink-0 flex-wrap gap-2 border-t");
  });

  it("checkout: com letra grande a barra fica compacta (Total numa linha, letra e botão com teto)", () => {
    const total = naBarraEstreita(".checkout-values > div:last-child");
    expect(total.display).toBe("flex");
    expect(total["flex-wrap"]).toBe("wrap");
    expect(
      naBarraEstreita(".checkout-values > div:last-child p:last-child")[
        "font-size"
      ],
    ).toBe("min(1.5rem, 9vw)");

    let botao = "";
    css.walkRules(".checkout-finalizar", (regra) => {
      botao += regra.toString();
    });
    expect(botao).toContain("min-h-[min(3rem,72px)]");
    expect(botao).toContain("text-[length:min(1rem,6vw)]");
  });
});
