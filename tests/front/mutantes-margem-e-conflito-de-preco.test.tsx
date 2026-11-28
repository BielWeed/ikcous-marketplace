// @vitest-environment jsdom
import type { Product } from "@/types";
import {
  type VariacaoComparavel,
  precosDaGradeEmConflito,
} from "@/utils/campos-mexidos-do-produto";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let usandoLista = false;
// A lista recebe uma grade legada mesmo quando uma linha vem com estoque nulo.
type ProdutoDaLista = Omit<Product, "variants"> & {
  variants: ReturnType<typeof variante>[];
};
let produtosMock: ProdutoDaLista[] = [];
vi.mock("@/hooks/useProducts", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/hooks/useProducts")>();
  return {
    ...original,
    useProducts: () =>
      usandoLista
        ? {
            products: produtosMock,
            loading: false,
            deleteProduct: vi.fn(),
            toggleProductStatus: vi.fn(),
            addProduct: vi.fn(),
            loadProducts: async () => ({
              products: produtosMock,
              total: produtosMock.length,
            }),
            copiarImagemParaDuplicacao: async (url: string) => url,
          }
        : original.useProducts(),
  };
});

const fetchExecutiveSummary = vi.fn().mockResolvedValue(null);
vi.mock("@/hooks/useAnalytics", () => ({
  clearAnalyticsCache: vi.fn(),
  useAnalytics: () => ({
    stats: { inventory: { totalCost: 300, totalValue: 690.5 } },
    fetchExecutiveSummary,
  }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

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
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));
class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const banco = vi.hoisted(() => ({
  produto: {} as Record<string, unknown>,
  variacoes: [] as Record<string, unknown>[],
  gravacoes: 0,
  versao: 0,
  toastError: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "lojista-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: banco.refresh,
    config: { shippingCoverage: "national" },
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("sonner", () => ({
  toast: {
    error: banco.toastError,
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

function avancarVersao() {
  banco.produto.ultima_atualizacao = `2026-10-21T13:00:0${++banco.versao}.123456+00:00`;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    rpc: async (
      nome: string,
      parametros: { p_base_atualizado_em: unknown },
    ) => {
      expect(nome).toBe("salvar_produto_com_grade");
      if (
        parametros.p_base_atualizado_em !== banco.produto.ultima_atualizacao
      ) {
        return { data: null, error: { code: "PRD01" } };
      }
      banco.gravacoes++;
      throw new Error("A tentativa com versão antiga não deveria gravar.");
    },
    from: (tabela: string) => {
      if (tabela === "product_variants") {
        return {
          select: () => ({
            eq: async () => ({
              data: structuredClone(banco.variacoes),
              error: null,
            }),
          }),
        };
      }
      if (tabela !== "vw_produtos_admin")
        throw new Error(`Tabela inesperada: ${tabela}`);
      return {
        select: () => {
          const consulta = {
            eq: () => consulta,
            is: () => consulta,
            single: async () => ({
              data: structuredClone(banco.produto),
              error: null,
            }),
          };
          return consulta;
        },
      };
    },
  },
}));

const navegar = vi.fn();
const marcarSujo = vi.fn();
let raiz: Root;
let host: HTMLDivElement;

async function digitar(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  expect(campo).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(300);
  });
}
async function salvar() {
  await act(async () => {
    const botao = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Salvar alterações",
    );
    expect(botao?.disabled).toBe(false);
    botao!.click();
    await vi.advanceTimersByTimeAsync(30);
  });
}
async function montar() {
  const { AdminProductFormView } = await import(
    "@/views/admin/AdminProductFormView"
  );
  await act(async () => {
    raiz.render(
      <AdminProductFormView
        productId="p-1"
        onNavigate={navegar}
        onSetDirty={marcarSujo}
        userId="lojista-1"
      />,
    );
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  usandoLista = false;
  produtosMock = [];
  banco.produto = {
    id: "p-1",
    nome: "Camiseta",
    descricao: "Algodão",
    preco_venda: 89.9,
    estoque: 10,
    categoria: "Geral",
    ativo: true,
    imagem_urls: [],
    ultima_atualizacao: "2026-10-21T13:00:00.123456+00:00",
  };
  banco.variacoes = [];
  banco.gravacoes = 0;
  banco.versao = 0;
  banco.refresh.mockResolvedValue(undefined);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const armazenamento = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (chave: string) => armazenamento.get(chave) ?? null,
    setItem: (chave: string, valor: string) => armazenamento.set(chave, valor),
    removeItem: (chave: string) => armazenamento.delete(chave),
    clear: () => armazenamento.clear(),
  });
  vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});
afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStorage.clear();
});

const variante = (
  name: string,
  value: string,
  priceOverride: number,
  stockIncrement: number | null,
) => ({
  id: `var-${value}`,
  productId: "prod-1",
  name,
  value,
  active: true,
  priceOverride,
  stockIncrement,
});

async function montarLista(
  variantes: ReturnType<typeof variante>[],
  stock: number,
) {
  usandoLista = true;
  localStorage.setItem("admin_products_view_mode", "detailed");
  produtosMock = [
    {
      id: "prod-1",
      name: "Vestido midi",
      description: "",
      category: "Vestidos",
      images: [],
      isActive: true,
      isBestseller: false,
      freeShipping: false,
      createdAt: "2026-10-21T13:00:00Z",
      sold: 0,
      stock,
      price: 100,
      costPrice: 50,
      estoqueMinimo: null,
      variants: variantes,
    },
  ];
  const { AdminProductsView } = await import("@/views/admin/AdminProductsView");
  await act(async () =>
    raiz.render(<AdminProductsView onNavigate={navegar} active />),
  );
  expect(host.textContent).toContain("Vestido midi");
}

function conferirMargemERetorno(margem: string, retorno: string) {
  expect(host.querySelector("[data-margem]")?.textContent).toBe(margem);
  expect(host.querySelector("[data-lucro-sobre-custo]")?.textContent).toBe(
    retorno,
  );
}

describe("margem na grade legada com Cor e Tamanho", () => {
  it("não conta a cor mais cara na média se seu estoque é nulo", async () => {
    await montarLista(
      [
        variante("Cor", "Azul", 60, 2),
        variante("Cor", "Rosa", 300, null),
        variante("Tamanho", "P", 100, 2),
      ],
      4,
    );
    conferirMargemERetorno("16,7%", "20,0%");
  });

  it("usa o preço próprio zero de uma cor com estoque em vez do preço base", async () => {
    await montarLista(
      [
        variante("Cor", "Azul", 0, 2),
        variante("Cor", "Rosa", 200, 2),
        variante("Tamanho", "P", 100, 2),
      ],
      6,
    );
    conferirMargemERetorno("50,0%", "100,0%");
  });

  it("mostra travessão na margem e no retorno quando só Tamanho tem estoque", async () => {
    await montarLista(
      [variante("Cor", "Azul", 60, 0), variante("Tamanho", "P", 100, 2)],
      2,
    );
    conferirMargemERetorno("—", "—");
  });
});

const tamanho = (extra: Partial<VariacaoComparavel> = {}) => ({
  id: "v-m",
  name: "Tamanho",
  value: "M",
  sku: null,
  codigoBarras: null,
  stockIncrement: 3,
  priceOverride: 89.9 as number | null,
  active: true,
  imageUrl: null,
  ...extra,
});

it("detecta conflito quando o preço aberto era zero, o digitado é automático e o banco tem R$ 50", () => {
  expect(
    precosDaGradeEmConflito(
      [tamanho({ priceOverride: null })],
      [tamanho({ priceOverride: 0 })],
      [tamanho({ priceOverride: 50 })],
    ),
  ).toEqual([{ id: "v-m", atual: 50 }]);
});

it("mostra R$ 0,00 como preço atual da variação em conflito, não automático", async () => {
  banco.variacoes = [
    {
      id: "v-m",
      product_id: "p-1",
      name: "Tamanho",
      value: "M",
      stock_increment: 10,
      price_override: 89.9,
      active: true,
    },
  ];
  await montar();
  const linha = host.querySelector('[data-testid="variante-cadastrada"]');
  const editar = linha?.closest("div.group")?.querySelector("button");
  expect(editar).toBeDefined();
  await act(async () => editar!.click());
  await digitar("variant-price", "79,90");
  const salvarVariacao = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Salvar variação",
  );
  expect(salvarVariacao).toBeDefined();
  await act(async () => salvarVariacao!.click());

  banco.variacoes[0].price_override = 0;
  avancarVersao();
  await salvar();

  expect(banco.gravacoes).toBe(0);
  const aviso = host
    .querySelector('[role="alert"]')
    ?.textContent?.replace(/\s+/g, " ");
  expect(aviso).toContain("M · Atual: R$ 0,00 · Digitado: R$ 79,90");
});
