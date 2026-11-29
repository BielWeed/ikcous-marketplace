// @vitest-environment jsdom
//
// Caça 9, item 2 — na visão "N produtos sem custo" a lojista exclui um
// produto que NÃO está na página carregada de `useProducts` (a visão guarda a
// própria lista, varrendo todas as páginas). `deleteProduct` procurava o
// produto só em `localProducts` e lançava "Produto não encontrado": a tela
// SEMPRE dizia "Erro ao excluir produto" e nada era excluído. O teste da visão
// usa um dublê de `useProducts`, por isso nunca pegou.
//
// Aqui o hook é o REAL; só o Supabase é simulado (mesmo molde de
// use-products-delete-fases.test.tsx). O produto a excluir não está em
// `products` (a página carregada tem outro produto).
import { useProducts } from "@/hooks/useProducts";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Chamada =
  | { tipo: "update"; tabela: string; payload: any; id: string }
  | { tipo: "select"; tabela: string; colunas: string; filtros: unknown[] }
  | { tipo: "copy"; from: string; to: string };

const mock = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  fetchProductsContext: vi.fn().mockResolvedValue(undefined),
  ordem: [] as Chamada[],
  produtoFora: null as null | {
    id: string;
    imagem_urls: string[] | null;
    imagem_url: string | null;
    deleted_at: string | null;
  },
  erroAoExcluir: null as null | { message: string },
  variacoesFora: {
    data: [] as Array<{ id: string; image_url: string | null }>,
    error: null as null | { message: string },
  },
  rpcRowsAdmin: [] as any[],
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true }),
}));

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
    price: row.preco_venda,
    stock: row.estoque,
    category: "Geral",
    images: row.imagem_urls || [],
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

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string) => {
      if (nome === "get_admin_products_paged") {
        return {
          abortSignal: () =>
            Promise.resolve({
              data: {
                data: mock.rpcRowsAdmin,
                total_count: mock.rpcRowsAdmin.length,
              },
              error: null,
            }),
        };
      }
      throw new Error(`RPC não mockada neste teste: ${nome}`);
    },
    from: (tabela: string) => ({
      select: (colunas: string) => {
        const filtros: unknown[] = [];
        const registrar = () =>
          mock.ordem.push({ tipo: "select", tabela, colunas, filtros });
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.push([coluna, valor]);
            if (tabela === "product_variants") {
              registrar();
              return Object.assign(
                Promise.resolve(mock.variacoesFora),
                consulta,
              );
            }
            return consulta;
          },
          maybeSingle: async () => {
            registrar();
            return { data: mock.produtoFora, error: null };
          },
        };
        return consulta;
      },
      update: (payload: any) => {
        let id = "";
        let soSeAtivo = false;
        const executar = async () => {
          mock.ordem.push({ tipo: "update", tabela, payload, id });
          if (payload.deleted_at && mock.erroAoExcluir)
            return { data: null, error: mock.erroAoExcluir };
          const row = mock.produtoFora;
          if (!row || id !== row.id || (soSeAtivo && row.deleted_at !== null)) {
            return { data: [], error: null };
          }
          Object.assign(row, payload);
          return { data: [{ ...row }], error: null };
        };
        const query = {
          eq: (coluna: string, valor: string) => {
            if (coluna === "id") id = valor;
            return query;
          },
          is: (coluna: string, valor: unknown) => {
            soSeAtivo = coluna === "deleted_at" && valor === null;
            return query;
          },
          filter: () => query,
          select: executar,
          // biome-ignore lint/suspicious/noThenProperty: simula a consulta aguardável do PostgREST.
          then: (
            resolve: (value: unknown) => unknown,
            reject: (error: unknown) => unknown,
          ) => executar().then(resolve, reject),
        };
        return query;
      },
    }),
    storage: {
      from: () => ({
        copy: async (from: string, to: string) => {
          mock.ordem.push({ tipo: "copy", from, to });
          return { error: null };
        },
        getPublicUrl: (path: string) => ({
          data: {
            publicUrl: `https://proj.supabase.co/storage/v1/object/public/products/${path}`,
          },
        }),
      }),
    },
    auth: { refreshSession: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type ApiUseProducts = ReturnType<typeof useProducts>;

function Sonda({ onReady }: { onReady: (api: ApiUseProducts) => void }) {
  const api = useProducts({ autoFetch: false });
  useEffect(() => {
    onReady(api);
  });
  return null;
}

const FOTO =
  "https://proj.supabase.co/storage/v1/object/public/products/foto-fora.jpg";
const FOTO_VARIACAO =
  "https://proj.supabase.co/storage/v1/object/public/products/variacao-fora.jpg";

const produtoDaPagina = {
  id: "prod-na-pagina",
  nome: "Produto da página",
  preco_venda: 10,
  estoque: 2,
  imagem_urls: [],
  ativo: true,
};

describe("useProducts.deleteProduct — produto fora da página carregada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let apiRef: ApiUseProducts | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mock.fetchProductsContext.mockResolvedValue(undefined);
    mock.ordem.length = 0;
    mock.produtoFora = {
      id: "prod-fora",
      imagem_urls: [FOTO],
      imagem_url: FOTO,
      deleted_at: null,
    };
    mock.erroAoExcluir = null;
    mock.variacoesFora = {
      data: [{ id: "var-fora", image_url: FOTO_VARIACAO }],
      error: null,
    };
    mock.rpcRowsAdmin = [produtoDaPagina];
    apiRef = undefined;
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    consoleErrorSpy.mockRestore();
  });

  async function montarECarregar() {
    await act(async () => {
      raiz.render(
        <Sonda
          onReady={(api) => {
            apiRef = api;
          }}
        />,
      );
    });
    await act(async () => {
      await apiRef!.loadProducts(0, 10);
    });
  }

  it("exclui (deleted_at) o produto que não está na página e guarda as fotos dele", async () => {
    await montarECarregar();
    expect(apiRef!.products.map((p) => p.id)).toEqual(["prod-na-pagina"]);

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-fora");
    });

    expect(resultado).toBe(true);
    expect(mock.toastError).not.toHaveBeenCalled();
    expect(mock.toastSuccess).toHaveBeenCalledWith("Produto removido");

    const apagou = mock.ordem.find(
      (c) =>
        c.tipo === "update" && c.tabela === "produtos" && c.id === "prod-fora",
    ) as Extract<Chamada, { tipo: "update" }> | undefined;
    expect(apagou).toBeDefined();
    // A regra de exclusão não mudou: marca deleted_at e desativa.
    expect(apagou!.payload.ativo).toBe(false);
    expect(apagou!.payload.deleted_at).toBeTruthy();

    // A mesma regra de mídia do produto da página: as fotos vão para backup/
    // DEPOIS do soft-delete confirmado.
    const indiceDoUpdate = mock.ordem.indexOf(apagou!);
    const copias = mock.ordem
      .map((c, i) => (c.tipo === "copy" ? i : -1))
      .filter((i) => i >= 0);
    expect(copias).toHaveLength(2);
    expect(Math.min(...copias)).toBeGreaterThan(indiceDoUpdate);

    // A página carregada fica como estava.
    expect(apiRef!.products.map((p) => p.id)).toEqual(["prod-na-pagina"]);
  });

  it("produto antigo com imagem_urls nulo e capa só em imagem_url também tem a capa guardada", async () => {
    await montarECarregar();
    mock.produtoFora = {
      id: "prod-fora",
      imagem_urls: null,
      imagem_url: FOTO,
      deleted_at: null,
    };
    mock.variacoesFora = { data: [], error: null };

    await act(async () => {
      await apiRef!.deleteProduct("prod-fora");
    });

    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(1);
  });

  it("consulta as variações do produto fora da página só depois de confirmar a exclusão", async () => {
    await montarECarregar();
    await act(async () => {
      await apiRef!.deleteProduct("prod-fora");
    });

    expect(mock.ordem[0]).toMatchObject({ tipo: "update", id: "prod-fora" });
    expect(mock.ordem[1]).toEqual({
      tipo: "select",
      tabela: "product_variants",
      colunas: "image_url",
      filtros: [["product_id", "prod-fora"]],
    });
  });

  it("lista Sem custo desatualizada não repete a exclusão nem troca sua data original", async () => {
    await montarECarregar();
    const dataOriginal = "2026-11-26T19:00:00.000Z";
    mock.produtoFora!.deleted_at = dataOriginal;

    await act(async () => {
      expect(await apiRef!.deleteProduct("prod-fora")).toBe(false);
    });

    expect(mock.produtoFora?.deleted_at).toBe(dataOriginal);
    expect(mock.toastSuccess).not.toHaveBeenCalled();
    expect(mock.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/já foi excluído/),
      expect.anything(),
    );
    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(0);
  });

  it("produto que não existe mais: o update sem linhas não anuncia exclusão e a página fica intacta", async () => {
    await montarECarregar();
    mock.produtoFora = null;

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-fantasma");
    });

    expect(resultado).toBe(false);
    expect(mock.toastError).toHaveBeenCalledOnce();
    expect(mock.toastSuccess).not.toHaveBeenCalled();
    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(0);
    expect(apiRef!.products.map((p) => p.id)).toEqual(["prod-na-pagina"]);
  });

  it("falha ao excluir o produto fora da página: erro, sem copiar mídia", async () => {
    await montarECarregar();
    mock.erroAoExcluir = { message: "sem conexão" };

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-fora");
    });

    expect(resultado).toBe(false);
    expect(mock.toastError).toHaveBeenCalledWith("Erro ao excluir produto");
    expect(mock.produtoFora?.deleted_at).toBeNull();
    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(0);
  });

  it("falha na leitura das variações não desfaz a exclusão já confirmada", async () => {
    await montarECarregar();
    mock.variacoesFora = { data: [], error: { message: "sem conexão" } };

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-fora");
    });

    expect(resultado).toBe(true);
    expect(mock.produtoFora?.deleted_at).toBeTruthy();
    expect(mock.toastError).not.toHaveBeenCalled();
    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(1);
  });
});
