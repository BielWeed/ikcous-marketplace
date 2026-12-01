// @vitest-environment jsdom
//
// Duplicar produto copia cada foto para um arquivo próprio da cópia ANTES de
// gravar o produto novo. Se uma cópia falhava no meio (a 3a de 5 fotos), as já
// copiadas ficavam no armazenamento sem produto nenhum apontando para elas --
// e cada "duplicar de novo" criava outro lote com nomes novos. Agora, falhou
// na etapa das fotos (nenhum produto foi criado), as cópias JÁ feitas (e as
// que terminarem depois) são apagadas. Falhou ao GRAVAR a cópia: não se sabe
// se o produto existe, então nada é apagado.
//
// Storage é DUBLÊ: nada fala com o Supabase de verdade.
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  storageRemove: vi.fn(),
  addProduct: vi.fn(),
  loadProducts: vi.fn(),
  copiar: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

const BASE = "https://proj.supabase.co/storage/v1/object/public/products/";
const ORIGEM_1 = `${BASE}11111111-1111-4111-8111-111111111111-vw.jpg`;
const ORIGEM_2 = `${BASE}22222222-2222-4222-8222-222222222222.jpg`;
const ORIGEM_3 = `${BASE}33333333-3333-4333-8333-333333333333.jpg`;
const COPIA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COPIA_1 = `11111111-1111-4111-8111-111111111111_copia_${COPIA}-vw.jpg`;
const COPIA_2 = `22222222-2222-4222-8222-222222222222_copia_${COPIA}.jpg`;

const produtoTeste = {
  id: "prod-1",
  name: "Produto Teste",
  category: "Geral",
  images: [ORIGEM_1, ORIGEM_2, ORIGEM_3],
  isActive: true,
  stock: 10,
  price: 100,
  costPrice: 50,
};

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [produtoTeste],
    fetchProduct: async () => produtoTeste,
    loading: false,
    deleteProduct: vi.fn(),
    toggleProductStatus: vi.fn(),
    addProduct: h.addProduct,
    loadProducts: h.loadProducts,
    copiarImagemParaDuplicacao: h.copiar,
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { storage: { from: () => ({ remove: h.storageRemove }) } },
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], addCategory: vi.fn() }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
// O menu do cartão abre por ponteiro, que o jsdom não faz: renderiza os itens direto.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
    disabled,
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock("sonner", () => ({
  toast: { success: h.toastSuccess, error: h.toastError, loading: vi.fn() },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 30) => new Promise<void>((r) => setTimeout(r, ms));

describe("AdminProductsView: duplicar que falha não deixa cópia de foto sobrando", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("VITE_SUPABASE_URL", "https://proj.supabase.co");
    h.storageRemove.mockResolvedValue({ data: [], error: null });
    h.loadProducts.mockResolvedValue({ products: [produtoTeste], total: 1 });
    h.addProduct.mockResolvedValue({ id: "copia-1" });
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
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
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AdminProductsView } = await import(
      "@/views/admin/AdminProductsView"
    );
    await act(async () => {
      raiz.render(<AdminProductsView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await esperar();
    });
  }
  const botao = (rotulo: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) =>
        b.getAttribute("aria-label") === rotulo ||
        b.textContent?.trim() === rotulo,
    );
  const itemDuplicar = () =>
    [...hospedeiro.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Duplicar Produto"),
    );

  async function duplicar() {
    await act(async () => {
      itemDuplicar()?.click();
      await esperar();
    });
    await act(async () => {
      botao("Duplicar Produto: confirmar duplicação")?.click();
      await esperar(60);
    });
  }

  const apagados = () => h.storageRemove.mock.calls.flatMap((c) => c[0]);

  /** A 3a foto falha; a 2a termina DEPOIS da falha (rede lenta). */
  function copiaQueFalhaNaTerceira() {
    let soltarSegunda!: () => void;
    h.copiar.mockImplementation((url: string) => {
      if (url === ORIGEM_1) return Promise.resolve(`${BASE}${COPIA_1}`);
      if (url === ORIGEM_2)
        return new Promise<string>((r) => {
          soltarSegunda = () => r(`${BASE}${COPIA_2}`);
        });
      return Promise.reject(new Error("storage/unexpected_failure"));
    });
    return () => soltarSegunda();
  }

  it("a 3a foto falha: as cópias já feitas (com as 3 reduzidas) e a que chega depois são apagadas", async () => {
    const soltarSegunda = copiaQueFalhaNaTerceira();
    await montar();
    await duplicar();
    expect(h.addProduct).not.toHaveBeenCalled();
    await act(async () => {
      soltarSegunda();
      await esperar();
    });
    expect(apagados().sort()).toEqual(
      [
        COPIA_1,
        `11111111-1111-4111-8111-111111111111_copia_${COPIA}-240.webp`,
        `11111111-1111-4111-8111-111111111111_copia_${COPIA}-480.webp`,
        `11111111-1111-4111-8111-111111111111_copia_${COPIA}-960.webp`,
        COPIA_2,
      ].sort(),
    );
    // A original de nenhuma foto sai.
    expect(apagados()).not.toContain(
      "11111111-1111-4111-8111-111111111111-vw.jpg",
    );
    expect(apagados()).not.toContain(
      "22222222-2222-4222-8222-222222222222.jpg",
    );
  });

  it("falhou ao GRAVAR a cópia (o produto pode existir): nenhuma foto é apagada", async () => {
    h.copiar.mockImplementation(async (url: string) =>
      url === ORIGEM_1 ? `${BASE}${COPIA_1}` : `${BASE}${COPIA_2}`,
    );
    h.addProduct.mockRejectedValue(new Error("violou uma regra"));
    await montar();
    await duplicar();
    await act(async () => {
      await esperar();
    });
    expect(h.addProduct).toHaveBeenCalled();
    expect(h.storageRemove).not.toHaveBeenCalled();
  });

  it("cópia que devolveu o PRÓPRIO endereço (foto de fora do armazenamento) nunca é apagada", async () => {
    h.copiar.mockImplementation((url: string) =>
      url === ORIGEM_3
        ? Promise.reject(new Error("falhou"))
        : Promise.resolve(url),
    );
    await montar();
    await duplicar();
    await act(async () => {
      await esperar();
    });
    expect(h.storageRemove).not.toHaveBeenCalled();
  });
});
