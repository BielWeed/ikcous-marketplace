// @vitest-environment jsdom
//
// Token vencido + servidor de login em 503: `getSession()` responde sem sessão
// com erro de rede e a RLS devolve `cart_items` = `[]` sem erro. Esse vazio
// NÃO confirma que a conta não tem carrinho: `syncFromDB` chama
// `confirmarListaVaziaDaConta`, trata como falha de leitura, mantém a gravação
// travada (nenhum `sync_cart_atomic` por cima do banco) e acende
// `carrinhoSalvoNaoLido` até a sessão voltar e a releitura mesclar o banco.
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import type { Product } from "@/types";
import { AuthRetryableFetchError } from "@supabase/supabase-js";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "./duble-consulta-paginada";

type Linha = Record<string, unknown>;
type RespostaRpc = { error: null };
type ChamadaRpc = (
  nome: string,
  args: { p_cart_items: Linha[] },
) => Promise<RespostaRpc>;

const T = 1_760_000_000_000;
const CONTA_U = "11111111-1111-4111-8111-111111111111";
const ITEM_A = "22222222-2222-4222-8222-222222222222";
const ITEM_B = "33333333-3333-4333-8333-333333333333";

const mundo = vi.hoisted(() => ({
  usuario: null as null | { id: string },
  sessaoValida: false,
  itensNoBanco: [] as Linha[],
  catalogo: [] as Linha[],
  leiturasDoCarrinho: 0,
  rpc: vi.fn<ChamadaRpc>(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.usuario, loading: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn<() => void>(),
    success: vi.fn<() => void>(),
    info: vi.fn<() => void>(),
    warning: vi.fn<() => void>(),
  },
}));
vi.mock("@/lib/catalogo-do-carrinho", () => ({
  montarCatalogo: () => ({}),
  aplicarCatalogoAoCarrinho: (itens: unknown[]) => itens,
  avisosDoCarrinho: async () => [],
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: async () => {
          mundo.leiturasDoCarrinho += 1;
          // Sem sessão ativa, a consulta sai com a chave pública e a RLS
          // devolve `[]` sem erro — exatamente o cenário do defeito.
          if (!mundo.sessaoValida) {
            return { data: [], error: null };
          }
          return { data: mundo.itensNoBanco, error: null };
        },
        in: comPaginacao(async () => {
          if (tabela === "vw_produtos_public") {
            return { data: mundo.catalogo, error: null };
          }
          return { data: [], error: null };
        }),
      }),
    }),
    auth: {
      getSession: async () => {
        if (!mundo.sessaoValida) {
          return {
            data: { session: null },
            error: new AuthRetryableFetchError("Service Unavailable", 503),
          };
        }
        return {
          data: {
            session: mundo.usuario
              ? { user: mundo.usuario, access_token: "token-conta-u" }
              : null,
          },
          error: null,
        };
      },
    },
    rpc: mundo.rpc,
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: async () => {},
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string): Product {
  return {
    id,
    name: id,
    price: 10,
    images: [],
    stock: 10,
  } as unknown as Product;
}

function linhaDoCatalogo(id: string): Linha {
  return {
    id,
    nome: id,
    preco_venda: 10,
    estoque: 10,
    ativo: true,
    imagens: [],
    categoria: "geral",
  };
}

function linhaDoBanco(productId: string, quantity: number): Linha {
  return {
    product_id: productId,
    variant_id: "",
    quantity,
    updated_at: new Date(T).toISOString(),
  };
}

const observar = vi.fn<(ctx: ReturnType<typeof useCartContext>) => void>();
function Sonda() {
  observar(useCartContext());
  return null;
}

const atual = () => observar.mock.calls.at(-1)![0];
const quantidades = () =>
  Object.fromEntries(atual().cart.map((i) => [i.product.id, i.quantity]));

function ultimaGravacao(): Record<string, number> {
  const chamada = mundo.rpc.mock.calls.at(-1);
  expect(chamada).toBeDefined();
  expect(chamada![0]).toBe("sync_cart_atomic");
  const itens = chamada![1].p_cart_items;
  return Object.fromEntries(
    itens.map((i) => [i.product_id as string, i.quantity as number]),
  );
}

describe("CartContext — lista vazia sem sessão não apaga o salvo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    mundo.usuario = { id: CONTA_U };
    mundo.sessaoValida = false;
    mundo.itensNoBanco = [linhaDoBanco(ITEM_B, 2)];
    mundo.catalogo = [linhaDoCatalogo(ITEM_A), linhaDoCatalogo(ITEM_B)];
    mundo.leiturasDoCarrinho = 0;
    mundo.rpc.mockResolvedValue({ error: null });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const valores = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => valores.get(k) ?? null,
      setItem: (k: string, v: string) => void valores.set(k, v),
      removeItem: (k: string) => void valores.delete(k),
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage = null;
        postMessage() {}
        close() {}
      },
    );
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

  async function desenhar() {
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda />
        </CartProvider>,
      );
    });
  }

  async function avancar(ms: number) {
    for (let t = 0; t < ms; t += 500) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(Math.min(500, ms - t));
      });
    }
  }

  it("login 503 com lista vazia: nunca grava sem o item B", async () => {
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([
        { product: produto(ITEM_A), quantity: 1, lastModifiedAt: T },
      ]),
    );

    await desenhar();
    await avancar(2_500);

    expect(mundo.leiturasDoCarrinho).toBeGreaterThanOrEqual(1);
    expect(atual().carrinhoSalvoNaoLido).toBe(true);
    expect(mundo.rpc).not.toHaveBeenCalled();

    await act(async () => atual().updateQuantity(ITEM_A, 3));
    await avancar(1_500);
    expect(mundo.rpc).not.toHaveBeenCalled();

    mundo.sessaoValida = true;
    await avancar(15_000);

    expect(atual().carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [ITEM_A]: 3, [ITEM_B]: 2 });
    expect(mundo.rpc).toHaveBeenCalled();
    for (const [nome, args] of mundo.rpc.mock.calls) {
      expect(nome).toBe("sync_cart_atomic");
      expect(args.p_cart_items.some((i) => i.product_id === ITEM_B)).toBe(true);
    }
    expect(ultimaGravacao()).toEqual({ [ITEM_A]: 3, [ITEM_B]: 2 });
  });

  it("aparelho vazio na falha: carrinhoSalvoNaoLido fica true", async () => {
    await desenhar();
    await avancar(100);

    expect(atual().isLoading).toBe(false);
    expect(atual().cart).toEqual([]);
    expect(atual().carrinhoSalvoNaoLido).toBe(true);
    expect(mundo.rpc).not.toHaveBeenCalled();

    mundo.sessaoValida = true;
    await avancar(10_000);

    expect(atual().carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [ITEM_B]: 2 });
  });

  it("controle: lista vazia com sessão de U grava o local", async () => {
    mundo.sessaoValida = true;
    mundo.itensNoBanco = [];
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([
        { product: produto(ITEM_A), quantity: 1, lastModifiedAt: T },
      ]),
    );

    await desenhar();
    await avancar(2_000);

    expect(atual().carrinhoSalvoNaoLido).toBe(false);
    expect(mundo.rpc).toHaveBeenCalledTimes(1);
    expect(ultimaGravacao()).toEqual({ [ITEM_A]: 1 });
  });
});
