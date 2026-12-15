// @vitest-environment jsdom
//
// Cadastro de produto com grade (variações): bordas de dinheiro, estoque e SKU
// no hook `useProducts`. Cada caso abaixo era um defeito possível que NENHUM
// teste pegava (prova por mutação, 15/12/2026): o código podia ser trocado por
// uma versão errada e a suíte inteira continuava verde.
//
//   - preço próprio ZERO (brinde) da variação, no cadastro novo e no Duplicar:
//     precisa chegar ao banco como 0; virar "sem preço próprio" cobraria o
//     preço cheio da peça que era de graça;
//   - estoque ZERO de produto sem variação precisa ser gravado: ficar de fora
//     do envio deixa a vitrine vendendo com o estoque antigo;
//   - variação com estoque ZERO, salva sem a versão-base do produto, é recusada
//     como a de estoque 3: senão apaga a reposição feita em outro aparelho;
//   - SKU repetido com espaço na ponta ("CAM" e " CAM") é visto como repetido,
//     com a mensagem clara, antes de gravar;
//   - passar o SKU de uma variação para outra limpa a antiga ANTES, na mesma
//     chamada: o banco recusa SKU repetido linha a linha e o salvar inteiro cairia.
//
// Molde: use-products-sku-de-variacao-repetido-diz-o-motivo.test.tsx e
// use-products-editar-sem-mexer-no-estoque-passa-do-teto.test.tsx.
import { useProducts } from "@/hooks/useProducts";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  produto: {} as any,
  rpc: vi.fn(),
  atualizar: vi.fn(),
  insercoes: [] as { tabela: string; payload: any }[],
  resultados: {} as Record<string, { data?: any; error?: any }>,
  erro: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "u-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [banco.produto],
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: banco.erro,
    info: banco.info,
    loading: vi.fn(),
  },
}));
vi.mock("@/lib/mappers", () => ({
  mapProductFromDB: (linha: any) => ({
    ...linha,
    variants: linha.product_variants ?? linha.variants,
  }),
  mapVariantFromDB: (linha: any) => linha,
}));

function encadear(resultado: { data?: any; error?: any }) {
  const chain: any = Promise.resolve(resultado);
  chain.eq = () => chain;
  chain.in = () => chain;
  chain.is = () => chain;
  chain.select = () => chain;
  chain.single = () => Promise.resolve(resultado);
  chain.maybeSingle = () => Promise.resolve(resultado);
  return chain;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: banco.rpc,
    from: (tabela: string) => ({
      select: () =>
        encadear(
          banco.resultados[`${tabela}:select`] ?? {
            data: tabela === "product_variants" ? [] : banco.produto,
            error: null,
          },
        ),
      insert: (payload: any) => {
        banco.insercoes.push({ tabela, payload });
        return encadear(
          banco.resultados[`${tabela}:insert`] ?? { data: {}, error: null },
        );
      },
      update: (dados: unknown) => {
        banco.atualizar(dados);
        return encadear({ data: banco.produto, error: null });
      },
      upsert: () => encadear({ data: [], error: null }),
    }),
    storage: { from: () => ({ copy: vi.fn(), getPublicUrl: vi.fn() }) },
    auth: { refreshSession: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let api: ReturnType<typeof useProducts>;
let raiz: Root;
let host: HTMLDivElement;
function Sonda({ automatico = false }: { automatico?: boolean }) {
  // `automatico`: os produtos vêm da lista da loja (StoreContext), como na tela real.
  const produtos = useProducts({ autoFetch: automatico });
  useEffect(() => {
    api = produtos;
  });
  return null;
}

const BASE = "2026-10-21T13:00:00.123456+00:00";
const NOVA = "2026-10-21T13:00:01.654321+00:00";

async function montar(online: boolean, automatico = false) {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  await act(async () => raiz.render(<Sonda automatico={automatico} />));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  banco.insercoes.length = 0;
  banco.resultados = {};
  banco.produto = {
    id: "p-1",
    name: "Camiseta",
    price: 50,
    stock: 10,
    images: [],
    updatedAt: BASE,
  };
  banco.rpc.mockResolvedValue({
    data: { ultima_atualizacao: NOVA, apagadas: [], recusadas: [] },
    error: null,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});
afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  vi.restoreAllMocks();
  localStorage.clear();
});

const variante = (extra: Record<string, unknown>) => ({
  id: `temp-${Math.random()}`,
  productId: "",
  name: "Tamanho",
  value: "P",
  stockIncrement: 1,
  active: true,
  ...extra,
});

describe("cadastro novo e Duplicar: o preço próprio ZERO (brinde) da variação não se perde", () => {
  it("zero segue 0, sem preço próprio segue null, preço próprio segue o número", async () => {
    banco.resultados["vw_produtos_admin:insert"] = {
      data: { id: "prod-novo" },
      error: null,
    };
    banco.resultados["product_variants:insert"] = { data: [], error: null };
    await montar(false);

    await act(async () => {
      try {
        await api.addProduct({
          name: "Camiseta",
          description: "Algodao",
          price: 50,
          stock: 2,
          images: [] as string[],
          variants: [
            variante({ value: "P", priceOverride: 0 }),
            variante({ value: "M", priceOverride: 12.5 }),
            variante({ value: "G" }),
          ],
        } as any);
      } catch {
        /* o que interessa é o corpo do insert da grade */
      }
    });

    const insercao = banco.insercoes.find(
      (i) => i.tabela === "product_variants",
    );
    expect(insercao).toBeDefined();
    expect(insercao?.payload.map((v: any) => v.price_override)).toEqual([
      0,
      12.5,
      null,
    ]);
  });
});

describe("zerar o estoque de um produto sem variação chega ao banco", () => {
  it("updateProduct online grava estoque 0 (não some do envio)", async () => {
    await montar(true);
    await act(async () => {
      await api.updateProduct("p-1", { stock: 0 });
    });
    expect(banco.atualizar).toHaveBeenCalledTimes(1);
    expect(banco.atualizar).toHaveBeenCalledWith({ estoque: 0 });
  });

  it("salvarProdutoComGrade manda estoque 0 no patch da RPC", async () => {
    await montar(true);
    await act(async () => {
      await api.salvarProdutoComGrade(
        "p-1",
        { stock: 0 },
        { baseUpdatedAt: BASE, variantes: [], apagar: [] },
      );
    });
    expect(banco.rpc).toHaveBeenCalledTimes(1);
    const [nome, args] = banco.rpc.mock.calls[0];
    expect(nome).toBe("salvar_produto_com_grade");
    expect(args.p_produto).toEqual({ estoque: 0 });
  });
});

describe("estoque de variação ZERO também exige a versão-base do produto", () => {
  it("sem baseUpdatedAt: recusa antes da RPC (estoque 3 e estoque 0 se comportam igual)", async () => {
    await montar(true);
    for (const estoque of [3, 0]) {
      banco.rpc.mockClear();
      let recusou: unknown;
      await act(async () => {
        try {
          await api.salvarProdutoComGrade(
            "p-1",
            {},
            {
              variantes: [
                {
                  id: "v-1",
                  productId: "p-1",
                  name: "Tamanho",
                  value: "M",
                  stockIncrement: estoque,
                  active: true,
                },
              ],
              apagar: [],
            },
          );
        } catch (e) {
          recusou = e;
        }
      });
      expect(recusou, `estoque ${estoque}`).toBeDefined();
      expect(String((recusou as Error).message)).toMatch(
        /vers[aã]o do estoque/i,
      );
      expect(banco.rpc, `estoque ${estoque}`).not.toHaveBeenCalled();
    }
  });
});

describe("SKU repetido na grade é visto mesmo com espaço na ponta", () => {
  it("'CAM' e ' CAM' são o MESMO SKU: recusa antes de gravar o produto", async () => {
    await montar(false);
    let recusou: unknown;
    await act(async () => {
      try {
        await api.addProduct({
          name: "Camiseta",
          description: "Algodao",
          price: 50,
          stock: 2,
          images: [] as string[],
          variants: [
            variante({ value: "P", sku: "CAM" }),
            variante({ value: "M", sku: " CAM" }),
          ],
        } as any);
      } catch (e) {
        recusou = e;
      }
    });
    expect(recusou).toBeDefined();
    expect(
      banco.insercoes.filter((i) => i.tabela === "vw_produtos_admin"),
    ).toHaveLength(0);
    expect(String(banco.erro.mock.calls[0]?.[0])).toMatch(/mais de uma varia/i);
  });
});

describe("passar o SKU de uma variação para outra, que fica sem SKU, não quebra o salvar", () => {
  it("A (1ª da lista) assume o SKU 'X' que era da B (2ª), e a B fica sem SKU: a B é limpa ANTES, na mesma RPC", async () => {
    banco.produto = {
      ...banco.produto,
      variants: [
        {
          id: "v-a",
          productId: "p-1",
          name: "Tamanho",
          value: "P",
          sku: "AA",
          stockIncrement: 1,
          active: true,
        },
        {
          id: "v-b",
          productId: "p-1",
          name: "Tamanho",
          value: "M",
          sku: "X",
          stockIncrement: 1,
          active: true,
        },
      ],
    };
    await montar(true, true);
    await act(async () => {
      await api.salvarProdutoComGrade(
        "p-1",
        {},
        {
          baseUpdatedAt: BASE,
          variantes: [
            {
              id: "v-a",
              productId: "p-1",
              name: "Tamanho",
              value: "P",
              sku: "X",
              stockIncrement: 1,
              active: true,
            },
            {
              id: "v-b",
              productId: "p-1",
              name: "Tamanho",
              value: "M",
              sku: undefined,
              stockIncrement: 1,
              active: true,
            },
          ],
          apagar: [],
        },
      );
    });

    expect(banco.rpc).toHaveBeenCalledTimes(1);
    const lote = banco.rpc.mock.calls[0][1].p_variantes as any[];
    // O banco atualiza linha a linha e o índice de SKU não é adiado: sem a limpeza da B no
    // começo, gravar a A com 'X' bate na B, que ainda tem 'X' (23505) e o salvar inteiro cai.
    expect(lote).toHaveLength(3);
    expect(lote[0]).toMatchObject({
      id: "v-b",
      sku: null,
      codigo_barras: null,
    });
    expect(lote[0]).not.toHaveProperty("stock_increment");
    expect(lote[1]).toMatchObject({ id: "v-a", sku: "X" });
    expect(lote[2]).toMatchObject({ id: "v-b", sku: null });
  });
});
