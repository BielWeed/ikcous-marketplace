// @vitest-environment jsdom
import {
  CHAVE_DO_RASCUNHO_DA_VENDA,
  type ItemDoCupom,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { chaveDoUsuario } from "@/lib/fila-offline-por-usuario";
import { AdminPdvView } from "@/views/admin/AdminPdvView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const OPERADOR_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VENDA_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PRODUTO_ID = "11111111-1111-4111-8111-111111111111";
const VARIANTE_ID = "22222222-2222-4222-8222-222222222222";

const { rpcMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    functions: { invoke: vi.fn().mockResolvedValue({ error: null }) },
  },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: OPERADOR_ID }, isAdmin: true }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/lib/situacao-do-caixa", () => ({
  consultarSituacaoDoCaixa: () => Promise.resolve("aberto"),
}));
vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: () => null,
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const CHAVE_SALVA = chaveDoUsuario(CHAVE_DO_RASCUNHO_DA_VENDA, OPERADOR_ID);

function botaoPorTexto(
  alvo: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...alvo.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function itemDoCupom(variantId: string | null): ItemDoCupom {
  return {
    chave: chaveDoItemDoCupom(PRODUTO_ID, variantId),
    productId: PRODUTO_ID,
    variantId,
    nome: "Camiseta Lisa",
    variacao: variantId ? "Tamanho M" : null,
    preco: 49.9,
    quantidade: 1,
    estoque: 5,
    estoqueLidoEm: 1_000,
    imagem: "",
  };
}

describe("AdminPdvView — releitura zera item que não voltou ativo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let dados: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    dados = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => dados.get(k) ?? null,
      setItem: (k: string, v: string) => void dados.set(k, v),
      removeItem: (k: string) => void dados.delete(k),
    });
    rpcMock.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarERegistrar(
    item: ItemDoCupom,
    respostaBusca: { data: unknown; error: unknown },
  ): Promise<void> {
    const rascunho = serializarRascunho({
      ...estadoInicialDaVenda(() => VENDA_ID),
      etapa: "fechamento",
      itens: [item],
      pagamento: "cash",
    });
    dados.set(CHAVE_SALVA, rascunho);

    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "registrar_venda_presencial") {
        return {
          data: null,
          error: {
            code: "22023",
            message:
              "Estoque insuficiente para o produto Camiseta Lisa" +
              " (Disponível: 0, Solicitado: 1)",
          },
        };
      }
      if (nome === "get_admin_products_paged") {
        return respostaBusca;
      }
      return { data: null, error: null };
    });

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} active />);
    });
    await avancar();

    const registrar = botaoPorTexto(hospedeiro, "Registrar venda")!;
    expect(registrar.disabled).toBe(false);
    await act(async () => {
      registrar.click();
    });
    await avancar(400);
  }

  function estoqueNoRascunho(): number | undefined {
    const bruto = dados.get(CHAVE_SALVA);
    if (!bruto) return undefined;
    const salvo = JSON.parse(bruto) as { itens: ItemDoCupom[] };
    return salvo.itens[0]?.estoque;
  }

  it("peça pausada que não volta ativa vira estoque 0 e trava", async () => {
    await montarERegistrar(itemDoCupom(null), {
      data: { data: [], total_count: 0 },
      error: null,
    });

    expect(estoqueNoRascunho()).toBe(0);
    expect(botaoPorTexto(hospedeiro, "Registrar venda")?.disabled).toBe(true);
    expect(hospedeiro.textContent).toContain("sem estoque");
  });

  it("variação desligada na releitura vira estoque 0 e trava", async () => {
    await montarERegistrar(itemDoCupom(VARIANTE_ID), {
      data: {
        data: [
          {
            id: PRODUTO_ID,
            nome: "Camiseta Lisa",
            preco_venda: 49.9,
            estoque: 5,
            product_variants: [
              {
                id: VARIANTE_ID,
                name: "Tamanho",
                value: "M",
                stock_increment: 5,
                active: false,
              },
            ],
          },
        ],
        total_count: 1,
      },
      error: null,
    });

    expect(estoqueNoRascunho()).toBe(0);
    expect(botaoPorTexto(hospedeiro, "Registrar venda")?.disabled).toBe(true);
    expect(hospedeiro.textContent).toContain("sem estoque");
  });

  it("produto simples que ganhou variação ativa vira estoque 0", async () => {
    await montarERegistrar(itemDoCupom(null), {
      data: {
        data: [
          {
            id: PRODUTO_ID,
            nome: "Camiseta Lisa",
            preco_venda: 49.9,
            estoque: 5,
            product_variants: [
              {
                id: VARIANTE_ID,
                name: "Tamanho",
                value: "M",
                stock_increment: 5,
                active: true,
              },
            ],
          },
        ],
        total_count: 1,
      },
      error: null,
    });

    expect(estoqueNoRascunho()).toBe(0);
    expect(botaoPorTexto(hospedeiro, "Registrar venda")?.disabled).toBe(true);
  });

  it("falha de rede na releitura não inventa estoque 0", async () => {
    await montarERegistrar(itemDoCupom(null), {
      data: null,
      error: { message: "falha de rede" },
    });

    expect(estoqueNoRascunho()).toBe(5);
    expect(botaoPorTexto(hospedeiro, "Registrar venda")?.disabled).toBe(false);
  });
});
