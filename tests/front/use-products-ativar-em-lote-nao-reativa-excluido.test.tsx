// @vitest-environment jsdom
//
// Dois aparelhos com o painel aberto. O B exclui um produto (`deleted_at`
// preenchido, `ativo` falso). O A, com a lista velha, ativa em lote esse mesmo
// produto. O UPDATE em lote não filtrava os excluídos: o produto excluído
// voltava a `ativo = true` no banco. `updateProduct` e a exclusão já filtram
// `deleted_at IS NULL`; o lote tem de fazer o mesmo.
//
// Dublê de banco com estado: o UPDATE só mexe nas linhas que passam por TODOS
// os filtros da cadeia (`.in` e `.is`), e o `.select("id")` devolve só essas.
import { useProducts } from "@/hooks/useProducts";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type LinhaDoBanco = { id: string; ativo: boolean; deleted_at: string | null };

const mock = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  fetchProductsContext: vi.fn().mockResolvedValue(undefined),
  banco: [] as LinhaDoBanco[],
  linhas: [] as any[],
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: mock.fetchProductsContext,
  }),
}));
vi.mock("@/lib/mappers", () => ({
  mapProductFromDB: (row: any) => ({
    id: row.id,
    name: row.nome,
    description: "",
    price: 10,
    stock: 1,
    category: "Geral",
    images: [],
    isActive: row.ativo ?? true,
    isBestseller: false,
    freeShipping: false,
    sold: 0,
    variants: [],
    createdAt: "2026-01-01T00:00:00.000Z",
  }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: mock.toastSuccess,
    error: mock.toastError,
    loading: vi.fn(),
  },
}));

/** UPDATE que só aplica `valores` às linhas que passam por todos os filtros. */
function atualizar(valores: Partial<LinhaDoBanco>) {
  const filtros: Array<(l: LinhaDoBanco) => boolean> = [];
  const aplicar = () => {
    const mexidas = mock.banco.filter((l) => filtros.every((f) => f(l)));
    for (const l of mexidas) Object.assign(l, valores);
    return mexidas.map((l) => ({ id: l.id }));
  };
  // Só as colunas que o lote filtra; outra coluna é erro do dublê, não do hook.
  const coluna = (l: LinhaDoBanco, nome: string) => {
    if (nome === "id") return l.id;
    if (nome === "deleted_at") return l.deleted_at;
    throw new Error(`dublê não conhece a coluna ${nome}`);
  };
  const cadeia: any = {
    in: (nome: string, valoresDoIn: unknown[]) => {
      filtros.push((l) => valoresDoIn.includes(coluna(l, nome)));
      return cadeia;
    },
    // `eq` com `null` NÃO é `IS NULL`: no PostgREST vira `coluna=eq.null`, e
    // em SQL `coluna = NULL` nunca é verdadeiro. O dublê tratava os dois como
    // iguais, e trocar o `.is("deleted_at", null)` do lote por `.eq` passava
    // (mutante vivo do trem-256). Agora `eq null` não casa com linha nenhuma.
    eq: (nome: string, valor: unknown) => {
      filtros.push((l) => valor !== null && coluna(l, nome) === valor);
      return cadeia;
    },
    is: (nome: string, valor: null) => {
      filtros.push((l) => coluna(l, nome) === valor);
      return cadeia;
    },
    select: () => Promise.resolve({ data: aplicar(), error: null }),
  };
  return cadeia;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => ({
      abortSignal: () =>
        Promise.resolve({
          data: { data: mock.linhas, total_count: mock.linhas.length },
          error: null,
        }),
    }),
    from: () => ({
      update: (valores: Partial<LinhaDoBanco>) => atualizar(valores),
    }),
    auth: { refreshSession: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let api: ReturnType<typeof useProducts>;
let raiz: Root;
let host: HTMLDivElement;
function Sonda() {
  const produtos = useProducts({ autoFetch: false });
  useEffect(() => {
    api = produtos;
  });
  return null;
}
// A lista deste aparelho é velha: mostra os dois pausados e nenhum excluído.
const linhaDaLista = (id: string) => ({
  id,
  nome: `Produto ${id}`,
  preco_venda: 10,
  estoque: 1,
  imagem_urls: [],
  ativo: false,
  product_variants: [],
});
const noBanco = (id: string) => mock.banco.find((l) => l.id === id);

beforeEach(async () => {
  vi.clearAllMocks();
  mock.fetchProductsContext.mockResolvedValue(undefined);
  // p1 está pausado; p2 foi EXCLUÍDO por outro aparelho.
  mock.banco = [
    { id: "p1", ativo: false, deleted_at: null },
    { id: "p2", ativo: false, deleted_at: "2026-11-29T12:00:00.000Z" },
  ];
  mock.linhas = [linhaDaLista("p1"), linhaDaLista("p2")];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
  await act(async () => raiz.render(<Sonda />));
  await act(async () => {
    await api.loadProducts(0, 10);
  });
});
afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("ativar em lote com lista velha", () => {
  it("o produto excluído por outro aparelho NÃO volta a ficar ativo; o vivo ativa", async () => {
    await act(async () => {
      await api.updateProductsStatus(["p1", "p2"], true);
    });

    expect(noBanco("p2")).toEqual({
      id: "p2",
      ativo: false,
      deleted_at: "2026-11-29T12:00:00.000Z",
    });
    expect(noBanco("p1")?.ativo).toBe(true);
  });

  it("só havia o excluído no lote: nada muda, NÃO diz 'Status atualizado'", async () => {
    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await api.updateProductsStatus(["p2"], true);
    });

    expect(noBanco("p2")?.ativo).toBe(false);
    expect(resultado).toBe(false);
    expect(mock.toastSuccess).not.toHaveBeenCalled();
    expect(mock.toastError).toHaveBeenCalledTimes(1);
    expect(String(mock.toastError.mock.calls[0][0])).toMatch(
      /nada foi alterado/i,
    );
  });
});
