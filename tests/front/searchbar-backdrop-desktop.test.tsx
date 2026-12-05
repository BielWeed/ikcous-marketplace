// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

// @ts-expect-error flag de teste interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const BACKDROP_NO_CELULAR =
  "backdrop-blur-xs fixed inset-x-0 bottom-0 top-[calc(var(--header-height)+var(--safe-area-top))] z-[80] w-full cursor-default border-none bg-black/25 p-0 text-left duration-200 animate-in fade-in";

const semPrefixo = (classes: string) =>
  classes
    .split(/\s+/)
    .filter((c) => c && !c.includes(":"))
    .join(" ");

describe("SearchBar — posicionamento do backdrop no desktop", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function abrirBusca() {
    const { SearchBar } = await import("@/components/ui/custom/SearchBar");
    function Wrapper() {
      const [valor, setValor] = useState("bo");
      return <SearchBar value={valor} onChange={setValor} />;
    }
    await act(async () => {
      raiz.render(<Wrapper />);
    });
    const campo = hospedeiro.querySelector("input")!;
    await act(async () => {
      campo.focus();
      campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    const veu = hospedeiro.querySelector<HTMLElement>(
      "button[aria-label='Fechar busca']",
    );
    expect(veu).not.toBeNull();
    return veu!;
  }

  it("aplica lg:top-[73px] alinhado a altura do cabecalho desktop sem portal e sem quebrar classes moveis", async () => {
    const cabecalho = readFileSync(
      "src/components/desktop/CabecalhoDoComputador.tsx",
      "utf8",
    );
    expect(cabecalho).toContain("lg:min-h-[73px]");

    const veu = await abrirBusca();
    const tokens = veu.className.split(/\s+/);
    expect(tokens).toContain("lg:top-[73px]");
    expect(tokens).toContain("fixed");
    expect(semPrefixo(veu.className)).toBe(BACKDROP_NO_CELULAR);
    expect(veu.parentElement).toBe(hospedeiro.firstElementChild);
  }, 15000);

  it("clicar no backdrop fecha o dropdown normalmente", async () => {
    const veu = await abrirBusca();
    await act(async () => {
      veu.click();
    });
    expect(
      hospedeiro.querySelector("button[aria-label='Fechar busca']"),
    ).toBeNull();
  }, 15000);
});
