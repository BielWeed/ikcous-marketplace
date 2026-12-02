//
// Contraste do texto pequeno (WCAG AA, 4,5:1) — caça de acessibilidade de
// 02/12/2026, achados BAIXA de cor. Quatro textos pequenos sobre fundo
// branco usavam um tom que mede menos de 4,5:1:
//
//   - "Desconto" no resumo do pedido do celular (red-500, 3,76:1);
//   - "+ Ver outras opções" do frete no CARRINHO (zinc-400, 2,56:1);
//   - "Limpar Tudo" do filtro da busca (red-500, 3,76:1);
//   - "Sincronizando endereços..." do checkout (zinc-400, 2,56:1).
//
// Cada um troca para um tom do MESMO matiz que passa (red-700 6,47:1,
// zinc-600 7,73:1). Le o FONTE (mesma decisao de
// `celular-estreito-rodape-contraste-toque.test.ts`): as telas arrastam
// hooks, supabase e framer-motion, e o que se prova aqui e a marcacao.
import { describe, expect, it } from "vitest";

const FONTES = import.meta.glob<string>(
  [
    "/src/views/customer/CheckoutView.tsx",
    "/src/views/customer/SearchView.tsx",
    "/src/components/ui/custom/ShippingCalculator.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
);

const MAPA_FONTES = new Map(Object.entries(FONTES));

function fonte(caminho: string): string {
  const texto = MAPA_FONTES.get(caminho);
  expect(texto, `falta o fonte de ${caminho}`).toBeDefined();
  return (texto as string).replace(/\r\n/g, "\n");
}

const CHECKOUT = fonte("/src/views/customer/CheckoutView.tsx");
const BUSCA = fonte("/src/views/customer/SearchView.tsx");
const FRETE = fonte("/src/components/ui/custom/ShippingCalculator.tsx");

// Paleta do Tailwind v3 usada pelo projeto.
const PALETA = new Map<string, string>(
  Object.entries({
    "zinc-400": "#a1a1aa",
    "zinc-600": "#52525b",
    "red-500": "#ef4444",
    "red-700": "#b91c1c",
    white: "#ffffff",
  }),
);

function canal(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
function luminancia(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * canal((n >> 16) & 255) +
    0.7152 * canal((n >> 8) & 255) +
    0.0722 * canal(n & 255)
  );
}
function contraste(a: string, b: string): number {
  const la = luminancia(PALETA.get(a) as string);
  const lb = luminancia(PALETA.get(b) as string);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// A classe do elemento cujo texto (primeiro filho) e `texto`.
function classeDe(codigo: string, abertura: RegExp): string {
  const achado = codigo.match(abertura)?.[1];
  expect(achado, `nao achei o elemento ${abertura}`).toBeDefined();
  return achado as string;
}

describe("contraste do texto pequeno: nada abaixo de 4,5:1 nos quatro achados", () => {
  it("as trocas de tom medem 4,5:1 ou mais sobre branco; os tons antigos nao", () => {
    expect(contraste("red-500", "white")).toBeLessThan(4.5);
    expect(contraste("zinc-400", "white")).toBeLessThan(4.5);
    expect(contraste("red-700", "white")).toBeGreaterThanOrEqual(4.5);
    expect(contraste("zinc-600", "white")).toBeGreaterThanOrEqual(4.5);
  });

  it("'Desconto' do resumo do celular usa red-700, nao red-500", () => {
    const classe = classeDe(
      CHECKOUT,
      /className="([^"]*)">\s*<span>Desconto<\/span>/,
    );
    expect(classe).toContain("text-red-700");
    expect(classe).not.toContain("text-red-500");
  });

  it("'+ Ver outras opções' do carrinho usa zinc-600 e o hover escurece, nao zinc-400", () => {
    // O ramo do carrinho e o segundo literal do ternario `modoResumo`.
    const carrinho = classeDe(
      FRETE,
      /:\s*"(w-full select-none py-1 text-center text-\[10px\][^"]*)"/,
    );
    expect(carrinho).toContain("text-zinc-600");
    expect(carrinho).toContain("hover:text-zinc-900");
    expect(carrinho).not.toContain("text-zinc-400");
    // So a cor mudou: tamanho e alvo de toque do carrinho ficam como eram.
    expect(carrinho).toContain("text-[10px]");
    expect(carrinho).toContain("py-1");
    expect(carrinho).toContain("md:min-h-11");
  });

  it("'Limpar Tudo' da busca usa red-700, nao red-500", () => {
    const classe = classeDe(BUSCA, /className="([^"]*)"\s*>\s*Limpar Tudo/);
    expect(classe).toContain("text-red-700");
    expect(classe).not.toContain("text-red-500");
    // O botao mora em SheetContent (`bg-background`): em loja de tema
    // escuro o fundo e #09090b e red-700 so mede 3,07:1; o par `dark:`
    // (red-400, 7,19:1) cobre esse caso, como em CheckoutView.
    expect(classe).toContain("dark:text-red-400");
    expect(classe).toContain("min-h-11");
  });

  it("'Sincronizando endereços...' do checkout usa zinc-600, nao zinc-400", () => {
    const classe = classeDe(
      CHECKOUT,
      /className="([^"]*)">\s*Sincronizando endereços\.\.\./,
    );
    expect(classe).toContain("text-zinc-600");
    expect(classe).not.toContain("text-zinc-400");
  });
});
