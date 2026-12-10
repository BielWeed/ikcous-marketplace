// @vitest-environment jsdom
//
// Regressão (achado #6 — "Ajustar e Cortar" na foto do produto): o componente
// `ImageAdjuster` já suporta `perguntarAntesDeDescartar` e
// `solicitarFechamentoRef`, mas `AdminProductFormView` não passava nenhuma das
// duas props e chamava `fecharRecorte()` direto no Voltar físico. Assim,
// qualquer ajuste de zoom/giro/filtro era perdido sem confirmação ao tocar em
// Cancelar, Voltar do topo ou Voltar físico do celular.
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  fetchProduct: vi.fn(),
  uploadProductImages: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(true),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: mocks.uploadProductImages,
    fetchProduct: mocks.fetchProduct,
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: mocks.rpc } }));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FOTO = "https://fotos.fixture.invalid/original.webp";

const esperar = (ms = 30) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

function dialogoRecorte() {
  return document.body.querySelector<HTMLElement>(
    '[role="dialog"][aria-label="Ajustar imagem"]',
  );
}

function alertaDeDescarte() {
  return document.body.querySelector<HTMLElement>('[role="alertdialog"]');
}

function botaoEm(raiz: ParentNode, texto: string): HTMLButtonElement {
  const botao = [...raiz.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement | undefined;
  if (!botao) throw new Error(`Botão "${texto}" não encontrado.`);
  return botao;
}

describe("AdminProductFormView — 'Ajustar e Cortar' pergunta antes de descartar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let overrideAtual: (() => void) | null = null;
  const onSetBackOverride = vi.fn((fn: unknown) => {
    overrideAtual =
      typeof fn === "function"
        ? (fn as () => (() => void) | null)()
        : (fn as (() => void) | null);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    overrideAtual = null;
    mocks.rpc.mockResolvedValue({ data: { encontrado: false }, error: null });
    mocks.fetchProduct.mockResolvedValue({
      id: "produto-fixture",
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 10,
      sold: 0,
      category: "Geral",
      images: [FOTO],
      variants: [],
      isActive: true,
    });
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: false,
      media,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    window.history.replaceState(
      { view: "admin-product-form" },
      "",
      "/admin-product-form",
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarEAbrirRecorte() {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId="produto-fixture"
          userId="u-teste"
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await esperar();
    const abrir = document.querySelector<HTMLButtonElement>(
      'button[title="Ajustar e Cortar"]',
    );
    expect(abrir).not.toBeNull();
    await act(async () => {
      abrir!.click();
    });
    await esperar();
    expect(dialogoRecorte()).not.toBeNull();
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(overrideAtual).toBeInstanceOf(Function);
  }

  async function voltarFisico() {
    expect(window.history.state).toMatchObject({ modal: "produto" });
    window.history.replaceState(
      { view: "admin-product-form" },
      "",
      "/admin-product-form",
    );
    expect(overrideAtual).toBeInstanceOf(Function);
    await act(async () => {
      overrideAtual?.();
    });
    await esperar();
  }

  it("sem ajuste feito, Voltar físico e Cancelar fecham o recorte direto sem confirmação", async () => {
    await montarEAbrirRecorte();
    const voltarNoHistorico = vi.spyOn(window.history, "back");

    await voltarFisico();
    expect(alertaDeDescarte()).toBeNull();
    expect(dialogoRecorte()).toBeNull();
    expect(overrideAtual).toBeNull();
    expect(voltarNoHistorico).not.toHaveBeenCalled();

    // Reabre e fecha por Cancelar sem mexer em nada: também fecha direto.
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('button[title="Ajustar e Cortar"]')!
        .click();
    });
    await esperar();
    expect(dialogoRecorte()).not.toBeNull();

    await act(async () => {
      botaoEm(dialogoRecorte()!, "Cancelar").click();
    });
    await esperar();
    expect(alertaDeDescarte()).toBeNull();
    expect(dialogoRecorte()).toBeNull();
    expect(voltarNoHistorico).toHaveBeenCalledTimes(1);
    expect(overrideAtual).toBeInstanceOf(Function);
    await act(async () => overrideAtual?.());
    expect(overrideAtual).toBeNull();
  });

  it("com zoom ajustado, Voltar físico pergunta antes de descartar e repõe a entrada do histórico", async () => {
    await montarEAbrirRecorte();
    const voltarNoHistorico = vi.spyOn(window.history, "back");

    const aumentarZoom = dialogoRecorte()!.querySelector<HTMLButtonElement>(
      'button[aria-label="Aumentar zoom"]',
    );
    expect(aumentarZoom).not.toBeNull();
    await act(async () => {
      aumentarZoom!.click();
    });
    expect(dialogoRecorte()!.textContent).toContain("125%");

    // 1º Voltar físico: pede confirmação, mantém o recorte e repõe o histórico.
    await voltarFisico();
    expect(dialogoRecorte()).not.toBeNull();
    expect(alertaDeDescarte()?.textContent).toContain(
      "Descartar o que você escreveu?",
    );
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(voltarNoHistorico).not.toHaveBeenCalled();

    // 2º Voltar físico com a pergunta aberta: equivale a "Continuar editando".
    await voltarFisico();
    expect(alertaDeDescarte()).toBeNull();
    expect(dialogoRecorte()).not.toBeNull();
    expect(dialogoRecorte()!.textContent).toContain("125%");
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(voltarNoHistorico).not.toHaveBeenCalled();

    // 3º Voltar físico -> confirmar "Descartar" fecha só o recorte.
    await voltarFisico();
    expect(alertaDeDescarte()).not.toBeNull();
    await act(async () => {
      botaoEm(alertaDeDescarte()!, "Descartar").click();
    });
    await esperar();

    expect(alertaDeDescarte()).toBeNull();
    expect(dialogoRecorte()).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(voltarNoHistorico).toHaveBeenCalledTimes(1);
    expect(overrideAtual).toBeInstanceOf(Function);
    await act(async () => overrideAtual?.());
    expect(overrideAtual).toBeNull();
  });

  it("com giro aplicado, Cancelar e Voltar do cabeçalho também perguntam antes de descartar", async () => {
    await montarEAbrirRecorte();

    const girar = dialogoRecorte()!.querySelector<HTMLButtonElement>(
      'button[data-slot="ajuste-girar"]',
    );
    expect(girar).not.toBeNull();
    await act(async () => {
      girar!.click();
    });

    // Cancelar no rodapé -> pergunta -> Continuar editando mantém aberto.
    await act(async () => {
      botaoEm(dialogoRecorte()!, "Cancelar").click();
    });
    expect(alertaDeDescarte()).not.toBeNull();
    expect(dialogoRecorte()).not.toBeNull();

    await act(async () => {
      botaoEm(alertaDeDescarte()!, "Continuar editando").click();
    });
    expect(alertaDeDescarte()).toBeNull();
    expect(dialogoRecorte()).not.toBeNull();

    // Botão Voltar no topo -> pergunta -> Descartar fecha só o recorte.
    const voltarTopo = dialogoRecorte()!.querySelector<HTMLButtonElement>(
      'button[data-slot="ajuste-voltar"]',
    );
    expect(voltarTopo).not.toBeNull();
    await act(async () => {
      voltarTopo!.click();
    });
    expect(alertaDeDescarte()).not.toBeNull();

    const voltarNoHistorico = vi.spyOn(window.history, "back");
    await act(async () => {
      botaoEm(alertaDeDescarte()!, "Descartar").click();
    });
    await esperar();

    expect(alertaDeDescarte()).toBeNull();
    expect(dialogoRecorte()).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(voltarNoHistorico).toHaveBeenCalledTimes(1);
    expect(overrideAtual).toBeInstanceOf(Function);
    await act(async () => overrideAtual?.());
    expect(overrideAtual).toBeNull();
  });
});
