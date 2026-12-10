// @vitest-environment jsdom
//
// Defeito 2 (iPhone instalado como PWA, notch / Dynamic Island):
// O Header desloca a barra para baixo com `paddingTop: var(--safe-area-top)` e
// o backdrop da busca já compensava `var(--header-height)+var(--safe-area-top)`,
// mas o cartão branco de sugestões (z-[100]) omitia `var(--safe-area-top)` tanto
// no `top` quanto no `maxHeight` com teclado aberto — abrindo por cima do input
// de busca e do botão "X" de limpar.
// jsdom não calcula layout: aqui se provam as classes e o style aplicados.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const teclado = vi.hoisted(() => ({
  estado: { altura: 0, alturaVisivel: 0 },
}));
vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => teclado.estado,
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    loadingProducts: false,
    catalogoErro: false,
    fetchProducts: vi.fn(),
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], isLoading: false }),
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("SearchBar — cartão de sugestões respeita --safe-area-top (PWA iPhone)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    teclado.estado = { altura: 0, alturaVisivel: 0 };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function abrirSugestoes() {
    const { SearchBar } = await import("@/components/ui/custom/SearchBar");
    await act(async () => {
      raiz.render(<SearchBar value="bo" onChange={() => {}} />);
    });
    const campo = hospedeiro.querySelector("input");
    expect(campo).not.toBeNull();
    await act(async () => {
      campo!.focus();
      campo!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    const veu = hospedeiro.querySelector<HTMLElement>(
      "button[aria-label='Fechar busca']",
    );
    expect(veu).not.toBeNull();
    const cartao = veu!.nextElementSibling as HTMLElement | null;
    expect(cartao).not.toBeNull();
    return { veu: veu!, cartao: cartao! };
  }

  it("o cartão nasce abaixo do cabeçalho + safe-area-top (nunca por cima do input)", async () => {
    const { veu, cartao } = await abrirSugestoes();
    const tokensDoCartao = cartao.className.split(/\s+/);

    expect(veu.className.split(/\s+/)).toContain(
      "top-[calc(var(--header-height)+var(--safe-area-top))]",
    );
    expect(tokensDoCartao).toContain(
      "top-[calc(var(--header-height)+var(--safe-area-top)+6px)]",
    );
    expect(tokensDoCartao).not.toContain(
      "top-[calc(var(--header-height)+6px)]",
    );
  });

  it("com teclado aberto, maxHeight também desconta --safe-area-top", async () => {
    teclado.estado = { altura: 300, alturaVisivel: 500 };
    const { cartao } = await abrirSugestoes();

    expect(cartao.style.maxHeight).toContain("500px");
    expect(cartao.style.maxHeight).toContain("var(--header-height)");
    expect(cartao.style.maxHeight).toContain("var(--safe-area-top)");
    expect(cartao.style.maxHeight).toContain("72vh");
  });

  it("sem teclado aberto, maxHeight segue apenas a classe max-h-[72vh]", async () => {
    const { cartao } = await abrirSugestoes();

    expect(cartao.style.maxHeight).toBe("");
    expect(cartao.className.split(/\s+/)).toContain("max-h-[72vh]");
  });
});
