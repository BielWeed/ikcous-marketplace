// @vitest-environment jsdom
// No celular a folha do Financeiro sobe junto com o teclado: o campo e o
// botão principal ficam acima dele, em vez de cobertos.
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FolhaFinanceira } from "@/components/admin/financeiro/FolhaFinanceira";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let mockLarga = false;
let mockTeclado = 0;
let mockVisivel = 0;
vi.mock("@/hooks/useFinanceiro", () => ({
  useTelaLarga: () => mockLarga,
}));
vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => ({
    altura: mockTeclado,
    alturaVisivel: mockVisivel,
  }),
}));

let raiz: Root;
let contedor: HTMLDivElement;

function montar() {
  act(() => {
    raiz.render(
      <FolhaFinanceira
        titulo="Abrir caixa"
        aoFechar={() => {}}
        rodape={<button type="button">Abrir caixa</button>}
      >
        <input aria-label="Dinheiro na gaveta" inputMode="numeric" />
      </FolhaFinanceira>,
    );
  });
}

function folha(): HTMLElement {
  const el = document.querySelector<HTMLElement>('[data-slot="sheet-content"]');
  if (!el) throw new Error("folha não montou");
  return el;
}

beforeEach(() => {
  mockLarga = false;
  mockTeclado = 0;
  mockVisivel = 0;
  contedor = document.createElement("div");
  document.body.appendChild(contedor);
  raiz = createRoot(contedor);
});

afterEach(() => {
  act(() => raiz.unmount());
  contedor.remove();
  vi.useRealTimers();
});

describe("FolhaFinanceira com teclado", () => {
  it("no celular, teclado de 320px sobe a folha 320px e limita a altura à área visível", () => {
    mockTeclado = 320;
    mockVisivel = 480;
    montar();
    expect(folha().style.bottom).toBe("320px");
    expect(folha().style.maxHeight).toBe("calc(480px - 1rem)");
  });

  it("no celular, sem teclado, não desloca nada", () => {
    montar();
    expect(folha().style.bottom).toBe("");
    expect(folha().style.maxHeight).toBe("");
  });

  it("no computador (folha pela direita) o teclado não muda nada", () => {
    mockLarga = true;
    mockTeclado = 320;
    montar();
    expect(folha().style.bottom).toBe("");
  });

  it("ao focar um campo, ele é trazido à vista depois de ~150ms", () => {
    vi.useFakeTimers();
    montar();
    const campo = document.querySelector<HTMLInputElement>("input");
    if (!campo) throw new Error("campo não montou");
    const rolar = vi.fn();
    campo.scrollIntoView = rolar;
    act(() => {
      campo.focus();
    });
    expect(rolar).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("refaz a rolagem quando o teclado termina de abrir com o campo em foco", () => {
    vi.useFakeTimers();
    montar();
    const campo = document.querySelector<HTMLInputElement>("input");
    if (!campo) throw new Error("campo não montou");
    const rolar = vi.fn();
    campo.scrollIntoView = rolar;
    act(() => {
      campo.focus();
    });
    expect(rolar).not.toHaveBeenCalled();
    mockTeclado = 320;
    mockVisivel = 480;
    montar();
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("com teclado aberto no celular, cabeçalho e rodapé rolam junto com o corpo e a dica some", () => {
    mockTeclado = 320;
    mockVisivel = 300;
    montar();
    const fluxo = folha().querySelector<HTMLElement>(
      "[data-folha-financeira-fluxo]",
    );
    const corpo = folha().querySelector<HTMLElement>(
      "[data-folha-financeira-corpo]",
    );
    const dica = folha().querySelector<HTMLElement>(
      "[data-folha-financeira-dica]",
    );
    expect(folha().className.split(/\s+/)).toContain("overflow-hidden");
    expect(fluxo?.className.split(/\s+/)).toContain("overflow-y-auto");
    expect(corpo?.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["flex-none", "overflow-visible"]),
    );
    expect(dica?.className.split(/\s+/)).toContain("hidden");
  });

  it("sem teclado no celular ou no computador, só o corpo rola (visual preservado)", () => {
    montar();
    const fluxo = folha().querySelector<HTMLElement>(
      "[data-folha-financeira-fluxo]",
    );
    const corpo = folha().querySelector<HTMLElement>(
      "[data-folha-financeira-corpo]",
    );
    expect(fluxo?.className.split(/\s+/)).not.toContain("overflow-y-auto");
    expect(corpo?.className.split(/\s+/)).toContain("overflow-y-auto");

    mockLarga = true;
    mockTeclado = 320;
    mockVisivel = 300;
    montar();
    expect(
      folha()
        .querySelector<HTMLElement>("[data-folha-financeira-fluxo]")
        ?.className.split(/\s+/),
    ).not.toContain("overflow-y-auto");
  });

  it("em tela baixa abaixo de lg (celular deitado sem teclado), CSS deixa cabeçalho e rodapé rolarem juntos", () => {
    const css = postcss.parse(readFileSync("src/index.css", "utf8"));
    let achouFluxo = false;
    let achouCorpo = false;
    css.walkAtRules("media", (media) => {
      if (media.params !== "(width < 1024px) and (height <= 500px)") return;
      media.walkRules((regra) => {
        if (
          regra.selector ===
          "[data-folha-financeira] [data-folha-financeira-fluxo]"
        ) {
          regra.walkDecls("overflow-y", (d) => {
            if (d.value === "auto") achouFluxo = true;
          });
        }
        if (
          regra.selector ===
          "[data-folha-financeira] [data-folha-financeira-corpo]"
        ) {
          let flexNone = false;
          let overflowVisible = false;
          regra.walkDecls((d) => {
            if (d.prop === "flex" && d.value === "none") flexNone = true;
            if (d.prop === "overflow-y" && d.value === "visible")
              overflowVisible = true;
          });
          if (flexNone && overflowVisible) achouCorpo = true;
        }
      });
    });
    expect(achouFluxo).toBe(true);
    expect(achouCorpo).toBe(true);
  });

  it("ao fechar, devolve o foco ao botão que abriu a folha", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    function Tela() {
      const [aberta, setAberta] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setAberta(true)}>
            Abrir folha
          </button>
          {aberta ? (
            <FolhaFinanceira
              titulo="Abrir caixa"
              aoFechar={() => setAberta(false)}
            >
              <input aria-label="Valor" />
            </FolhaFinanceira>
          ) : null}
        </>
      );
    }
    act(() => {
      raiz.render(<Tela />);
    });
    const gatilho = contedor.querySelector<HTMLButtonElement>("button");
    if (!gatilho) throw new Error("gatilho não montou");
    act(() => {
      gatilho.focus();
      gatilho.click();
    });
    expect(folha().contains(document.activeElement)).toBe(true);
    const fechar = folha().querySelector<HTMLButtonElement>(
      '[aria-label="Fechar"]',
    );
    if (!fechar) throw new Error("fechar não montou");
    await act(async () => {
      fechar.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(document.activeElement).toBe(gatilho);
  });
});
