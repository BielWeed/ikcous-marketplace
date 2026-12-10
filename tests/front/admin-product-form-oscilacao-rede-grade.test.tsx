// @vitest-environment jsdom
//
// Achado 4: oscilação de internet (`navigator.onLine` caindo para `false`
// durante o envio ou defasado de `isOffline`) ao salvar produto com variações
// nunca pode degradar para o caminho legado sem transação, sem
// `trocasDeValorComoOpcaoNova` e sem `baseUpdatedAt`. Deve abortar limpo com
// aviso de sem conexão, sem tocar no banco e preservando o rascunho na tela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  produto: {} as Record<string, any>,
  variacoes: [] as Record<string, any>[],
  chamadasRpcGrade: [] as any[],
  chamadasUpsert: [] as any[],
  chamadasInsert: [] as any[],
  chamadasDelete: [] as any[],
  conferirCodigo: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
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
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    error: banco.toastError,
    success: banco.toastSuccess,
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    rpc: async (nome: string, parametros: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return banco.conferirCodigo(parametros);
      }
      if (nome === "salvar_produto_com_grade") {
        banco.chamadasRpcGrade.push(structuredClone(parametros));
        return {
          data: {
            ultima_atualizacao: "2026-12-10T14:00:05.000000+00:00",
            apagadas: [],
            recusadas: [],
          },
          error: null,
        };
      }
      throw new Error(`RPC inesperada: ${nome}`);
    },
    from: (tabela: string) => {
      if (tabela === "product_variants") {
        return {
          select: () => ({
            eq: () =>
              Object.assign(
                Promise.resolve({
                  data: structuredClone(banco.variacoes),
                  error: null,
                }),
                {
                  in: async (_: string, ids: string[]) => ({
                    data: structuredClone(
                      banco.variacoes.filter((v) => ids.includes(v.id)),
                    ),
                    error: null,
                  }),
                },
              ),
            in: async () => ({ data: [], error: null }),
          }),
          upsert: async (linhas: unknown[]) => {
            banco.chamadasUpsert.push(structuredClone(linhas));
            return { error: null };
          },
          insert: async (linhas: unknown[]) => {
            banco.chamadasInsert.push(structuredClone(linhas));
            return { error: null };
          },
          delete: () => ({
            eq: () => ({
              select: async () => {
                banco.chamadasDelete.push(true);
                return { data: [{ id: "v-1" }], error: null };
              },
            }),
          }),
        };
      }
      if (tabela !== "vw_produtos_admin") {
        throw new Error(`Tabela inesperada: ${tabela}`);
      }
      return {
        select: () => {
          const consulta = {
            eq: () => consulta,
            is: () => consulta,
            single: async () => ({
              data: structuredClone(banco.produto),
              error: null,
            }),
            maybeSingle: async () => ({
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let host: HTMLDivElement;
const navegar = vi.fn();
let redeSpy: ReturnType<typeof vi.spyOn>;

async function digitar(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  expect(campo).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
  });
}

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")]
    .filter((b) => b.textContent?.trim() === texto)
    .at(-1) as HTMLButtonElement | undefined;
}

async function clicar(texto: string) {
  const botao = botaoPorTexto(texto);
  expect(botao).toBeDefined();
  await act(async () => {
    botao!.click();
    await new Promise((r) => setTimeout(r, 40));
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
        onSetDirty={vi.fn()}
        userId="lojista-1"
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

async function abrirEdicaoDaVariacao(valor: string) {
  const botao = host.querySelector<HTMLButtonElement>(
    `[aria-label="Editar variação ${valor}"]`,
  );
  expect(botao).not.toBeNull();
  await act(async () => {
    botao!.click();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  banco.chamadasRpcGrade = [];
  banco.chamadasUpsert = [];
  banco.chamadasInsert = [];
  banco.chamadasDelete = [];
  banco.conferirCodigo.mockReset();
  banco.conferirCodigo.mockResolvedValue({
    data: { encontrado: false },
    error: null,
  });
  banco.produto = {
    id: "p-1",
    nome: "Camiseta",
    descricao: "Algodão",
    preco_venda: 50,
    estoque: 5,
    categoria: "Geral",
    ativo: true,
    imagem_urls: [],
    ultima_atualizacao: "2026-12-10T14:00:00.000000+00:00",
  };
  banco.variacoes = [
    {
      id: "v-1",
      product_id: "p-1",
      name: "Tamanho",
      value: "M",
      stock_increment: 5,
      price_override: 60,
      codigo_barras: "7890000000001",
      active: true,
    },
  ];
  banco.refresh.mockResolvedValue(undefined);
  redeSpy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("AdminProductFormView — oscilação de rede não fura a transação da grade", () => {
  it("queda de navigator.onLine durante conferirCodigoNoBanco ao trocar 'M' -> 'GG' aborta limpo sem cair em upsertVariants", async () => {
    let liberarConferencia!: () => void;
    banco.conferirCodigo.mockImplementation(
      () =>
        new Promise((resolve) => {
          liberarConferencia = () =>
            resolve({ data: { encontrado: false }, error: null });
        }),
    );

    await montar();
    await abrirEdicaoDaVariacao("M");
    await digitar("variant-value", "GG");
    await digitar("variant-codigo-barras", "7890000000099");
    await clicar("Salvar variação");
    if (botaoPorTexto("Trocar o nome")) {
      await clicar("Trocar o nome");
    }

    // Inicia o salvar enquanto isOffline ainda é false; durante o await da
    // checagem de código de barras, navigator.onLine oscila para false.
    await act(async () => {
      botaoPorTexto("Salvar alterações")!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(banco.conferirCodigo).toHaveBeenCalledTimes(1);

    redeSpy.mockReturnValue(false);
    await act(async () => {
      liberarConferencia();
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(banco.chamadasRpcGrade).toHaveLength(0);
    expect(banco.chamadasUpsert).toHaveLength(0);
    expect(banco.chamadasInsert).toHaveLength(0);
    expect(banco.chamadasDelete).toHaveLength(0);
    expect(banco.variacoes[0].value).toBe("M");
    expect(banco.toastSuccess).not.toHaveBeenCalled();
    expect(banco.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/Sem conexão.*não foi salvo/),
    );
    expect(navegar).not.toHaveBeenCalled();
  });

  it("sem conexão no instante do clique (defasagem de isOffline) em edição só de preço próprio da variação aborta sem chamar upsertVariants", async () => {
    await montar();
    await abrirEdicaoDaVariacao("M");
    await digitar("variant-price", "75,00");
    await clicar("Salvar variação");

    redeSpy.mockReturnValue(false);
    await clicar("Salvar alterações");

    expect(banco.chamadasRpcGrade).toHaveLength(0);
    expect(banco.chamadasUpsert).toHaveLength(0);
    expect(banco.chamadasInsert).toHaveLength(0);
    expect(banco.chamadasDelete).toHaveLength(0);
    expect(banco.variacoes[0].price_override).toBe(60);
    expect(banco.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/Sem conexão.*não foi salvo/),
    );
    expect(navegar).not.toHaveBeenCalled();
  });
});
