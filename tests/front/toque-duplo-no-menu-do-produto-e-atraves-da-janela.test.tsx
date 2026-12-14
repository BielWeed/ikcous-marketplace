// @vitest-environment jsdom
//
// Dois casos de toque duplo na lista de Produtos do painel, com o menu e as
// janelas de verdade (Radix):
// 1. o menu do cartão (e a confirmação de excluir) nasce sob o dedo, e o
//    segundo toque caía no "Pausar", que grava na hora;
// 2. o toque duplo em "Fechar"/"Cancelar" fechava a janela no 1º toque e o 2º
//    acertava o "Pausar" do cartão que estava por baixo.
// O jsdom não calcula posição: o que se mede é que o botão de baixo gravava.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  toggleProductStatus: vi.fn(),
  produtos: ["a", "b"].map((id) => ({
    id,
    name: `Produto ${id}`,
    isActive: true,
    stock: 2,
    price: 20,
    category: "Geral",
    images: [],
    variants: [],
  })),
}));

// A lista não muda ao pausar: aqui a guarda da lista não ajuda.
vi.mock("@/hooks/useProducts", () => {
  const estavel = {
    products: h.produtos,
    loading: false,
    loadProducts: vi.fn(async () => ({ products: h.produtos, total: 2 })),
    toggleProductStatus: h.toggleProductStatus,
    deleteProduct: vi.fn(),
    addProduct: vi.fn(),
  };
  return { useProducts: () => estavel };
});
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: null,
    fetchExecutiveSummary: vi.fn().mockResolvedValue(null),
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
let agora = 10_000;

beforeEach(async () => {
  vi.clearAllMocks();
  h.toggleProductStatus.mockResolvedValue(true);
  // Só anda para a frente entre os testes, como o relógio de verdade.
  agora += 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => agora);
  vi.stubGlobal("ResizeObserver", ObservadorFalso);
  vi.stubGlobal("IntersectionObserver", ObservadorFalso);
  Element.prototype.scrollIntoView = vi.fn();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
  const { AdminProductsView } = await import("@/views/admin/AdminProductsView");
  await act(async () =>
    raiz.render(<AdminProductsView onNavigate={vi.fn()} active />),
  );
  passar(1000);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function passar(ms: number) {
  agora += ms;
}

/** `detail` 1+ é dedo/mouse; 0 é teclado e leitor de tela. */
async function tocar(alvo: HTMLElement, detail = 1) {
  await act(async () => {
    alvo.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail }),
    );
  });
}

const porRotulo = (rotulo: string) =>
  hospedeiro.querySelector<HTMLButtonElement>(
    `button[aria-label="${rotulo}"]`,
  )!;

/** Como o dedo abre o menu do cartão: no clique, não no contato. */
async function abrirMenu(id: string) {
  const gatilho = porRotulo(`Ações de Produto ${id}`);
  const contato = new MouseEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(contato, "pointerType", { value: "touch" });
  await act(async () => {
    gatilho.dispatchEvent(contato);
  });
  await tocar(gatilho);
}

const itemDoMenu = (texto: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) =>
    i.textContent?.includes(texto),
  )!;

const daConfirmacao = (texto: string) =>
  [
    ...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button'),
  ].find((b) => b.textContent?.trim() === texto)!;

describe("o menu do cartão nasce sob o dedo", () => {
  it.each([
    [50, 2],
    [449, 1],
  ])(
    "'Pausar Produto' ignora o toque %i ms depois de abrir",
    async (ms, detail) => {
      await abrirMenu("a");
      passar(ms);
      await tocar(itemDoMenu("Pausar Produto"), detail);
      expect(h.toggleProductStatus).not.toHaveBeenCalled();
      expect(document.querySelector('[role="menu"]')).not.toBeNull();
    },
  );

  it("aos 450 ms o mesmo item pausa e fecha o menu", async () => {
    await abrirMenu("a");
    passar(450);
    await tocar(itemDoMenu("Pausar Produto"));
    expect(h.toggleProductStatus).toHaveBeenCalledWith("a", true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("teclado (detail 0) pausa na hora", async () => {
    await abrirMenu("a");
    await tocar(itemDoMenu("Pausar Produto"), 0);
    expect(h.toggleProductStatus).toHaveBeenCalledWith("a", true);
  });
});

describe("a confirmação de excluir nasce sob o dedo", () => {
  beforeEach(async () => {
    await abrirMenu("a");
    passar(1000);
    await tocar(itemDoMenu("Excluir Produto"));
  });

  it("'Pausar em vez de excluir' não grava no toque duplo, e grava depois", async () => {
    passar(200);
    await tocar(daConfirmacao("Pausar em vez de excluir"));
    expect(h.toggleProductStatus).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    passar(250);
    await tocar(daConfirmacao("Pausar em vez de excluir"));
    expect(h.toggleProductStatus).toHaveBeenCalledWith("a", true);
  });
});

describe("o segundo toque não atravessa a janela que fecha", () => {
  const fecharPeloMenu = async () => {
    await abrirMenu("a");
    passar(1000);
    await tocar(itemDoMenu("Fechar"));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  };
  const fecharPeloCancelar = async () => {
    await abrirMenu("a");
    passar(1000);
    await tocar(itemDoMenu("Excluir Produto"));
    passar(1000);
    await tocar(daConfirmacao("Cancelar"));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  };

  it.each([
    ["'Fechar' do menu", fecharPeloMenu],
    ["'Cancelar' da exclusão", fecharPeloCancelar],
  ])(
    "depois de %s, o 'Pausar' de baixo espera 450 ms",
    async (_nome, fechar) => {
      await fechar();
      passar(200);
      await tocar(porRotulo("Pausar Produto b"));
      expect(h.toggleProductStatus).not.toHaveBeenCalled();
      passar(250);
      await tocar(porRotulo("Pausar Produto b"));
      expect(h.toggleProductStatus).toHaveBeenCalledWith("b", true);
    },
  );

  it("teclado (detail 0) pausa logo depois de fechar", async () => {
    await fecharPeloMenu();
    await tocar(porRotulo("Pausar Produto b"), 0);
    expect(h.toggleProductStatus).toHaveBeenCalledWith("b", true);
  });
});
