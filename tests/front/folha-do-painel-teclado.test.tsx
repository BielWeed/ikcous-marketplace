// @vitest-environment jsdom
// FolhaDoPainel: abaixo de lg, sobe acima do teclado virtual e limita a altura
// à área visível usando `useAlturaDoTeclado` (por variáveis CSS, sem `bottom`
// nem `maxHeight` inline); no computador (>= 1024px) nada muda.
import { FolhaDoPainel } from "@/components/admin/primitivos/FolhaDoPainel";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mockTeclado = 0;
let mockVisivel = 0;
let mockComputador = false;

vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => ({
    altura: mockTeclado,
    alturaVisivel: mockVisivel,
  }),
}));
vi.mock("@/hooks/useTelaDeComputador", () => ({
  useTelaDeComputador: () => mockComputador,
}));

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  mockTeclado = 0;
  mockVisivel = 0;
  mockComputador = false;
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function montar() {
  act(() => {
    raiz.render(
      <FolhaDoPainel
        aberta
        onFechar={() => {}}
        titulo="Novo fornecedor"
        rodape={<button type="button">Salvar</button>}
      >
        <input aria-label="Nome" />
      </FolhaDoPainel>,
    );
  });
}

function folha(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-folha-do-painel]");
  if (!el) throw new Error("FolhaDoPainel não montou");
  return el;
}

describe("FolhaDoPainel — teclado virtual abaixo de lg", () => {
  it("com teclado aberto no celular, publica as variáveis e adia a centralização sm: para lg:", () => {
    mockTeclado = 300;
    mockVisivel = 340;
    montar();
    expect(folha().style.getPropertyValue("--teclado-da-folha")).toBe("300px");
    expect(folha().style.getPropertyValue("--altura-da-folha")).toBe(
      "calc(340px - 1rem)",
    );
    expect(folha().style.bottom).toBe("");
    expect(folha().style.maxHeight).toBe("");
    const classes = folha().className.split(/\s+/);
    expect(classes).toContain("bottom-[var(--teclado-da-folha,0px)]");
    expect(classes).toContain(
      "max-h-[min(88dvh,var(--altura-da-folha,88dvh))]",
    );
    expect(classes).not.toContain("sm:top-1/2");
    expect(classes).toContain("lg:top-1/2");
  });

  it("sem teclado ou no computador (>= 1024px), não define variáveis e mantém sm:", () => {
    montar();
    expect(folha().style.getPropertyValue("--teclado-da-folha")).toBe("");
    expect(folha().style.getPropertyValue("--altura-da-folha")).toBe("");
    expect(folha().className.split(/\s+/)).toContain("sm:top-1/2");

    mockComputador = true;
    mockTeclado = 300;
    mockVisivel = 340;
    montar();
    expect(folha().style.getPropertyValue("--teclado-da-folha")).toBe("");
    expect(folha().style.getPropertyValue("--altura-da-folha")).toBe("");
    expect(folha().className.split(/\s+/)).toContain("sm:top-1/2");
  });

  it("ao focar um campo no celular, traz o campo à vista após ~150ms", () => {
    vi.useFakeTimers();
    montar();
    const campo = folha().querySelector<HTMLInputElement>("input")!;
    const rolar = vi.fn();
    campo.scrollIntoView = rolar;
    act(() => {
      campo.focus();
      campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });
    expect(rolar).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });
});
