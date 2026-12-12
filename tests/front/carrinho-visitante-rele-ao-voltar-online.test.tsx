// @vitest-environment jsdom
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import {
  criarGerenciadorDeChave,
  impressaoDaCompra,
} from "@/lib/chave-do-pedido";
import { mapProductFromDB } from "@/lib/mappers";
import type { CartItem, Product } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "./duble-consulta-paginada";

type Linha = Record<string, unknown>;

const PRODUTO_ID = "11111111-1111-4111-8111-111111111111";
const INSTANTE = 1_760_000_000_000;

const mundo = vi.hoisted(() => ({
  catalogo: [] as Array<Record<string, unknown>>,
  leiturasDoCatalogo: 0,
  avisos: [] as string[],
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

function idsDe(valor: unknown): string[] {
  return Array.isArray(valor) ? valor.map(String) : [];
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => Promise.resolve({ data: [], error: null }),
        in: comPaginacao(async (_coluna: string, ids: unknown) => {
          if (tabela === "vw_produtos_public") {
            mundo.leiturasDoCatalogo += 1;
            const pedidos = idsDe(ids);
            return {
              data: mundo.catalogo.filter((l) =>
                pedidos.includes(String(l.id)),
              ),
              error: null,
            };
          }
          return { data: [], error: null };
        }),
      }),
    }),
    rpc: () => Promise.resolve({ error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: null } }),
    },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => Promise.resolve(),
  },
}));

vi.mock("sonner", () => {
  const registrar = (m: unknown) => {
    mundo.avisos.push(String(m));
  };
  return {
    toast: Object.assign(vi.fn(registrar), {
      error: registrar,
      info: registrar,
      success: registrar,
      warning: registrar,
    }),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function linha(extra: Linha = {}): Linha {
  return {
    id: PRODUTO_ID,
    nome: "Blusa Estampada",
    preco_venda: 59.9,
    estoque: 5,
    ativo: true,
    imagens: [],
    categoria: "geral",
    ...extra,
  };
}

function produtoSalvo(extra: Linha = {}): Product {
  return mapProductFromDB({
    ...linha(),
    ...extra,
    product_variants: [],
  });
}

function itemSalvo(produto: Product, quantity: number): CartItem {
  return { product: produto, quantity, lastModifiedAt: INSTANTE };
}

function impressaoDoCarrinho(cart: CartItem[]) {
  return impressaoDaCompra({
    items: cart.map((i) => ({
      product_id: i.product.id,
      variant_id: undefined,
      quantity: i.quantity,
    })),
    totalAmount: 59.9,
    shippingCost: 0,
    paymentMethod: "entrega",
  });
}

let atual: { cart: CartItem[] };

function Sonda() {
  const { cart } = useCartContext();
  useEffect(() => {
    atual = { cart };
  }, [cart]);
  return null;
}

describe("CartContext — visitante relê a sacola ao voltar online", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => void armazem.set(k, v),
      removeItem: (k: string) => void armazem.delete(k),
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage = null;
        postMessage() {}
        close() {}
      },
    );
    mundo.catalogo = [linha()];
    mundo.leiturasDoCatalogo = 0;
    mundo.avisos = [];
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function esperar(ms = 60) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  }

  async function montar(salvos: CartItem[]) {
    localStorage.setItem("marketplace_cart_v1", JSON.stringify(salvos));
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda />
        </CartProvider>,
      );
    });
    await esperar();
  }

  async function voltarOnline() {
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await esperar();
  }

  it("visitante com item na sacola relê ao voltar a internet", async () => {
    await montar([itemSalvo(produtoSalvo(), 3)]);
    const leiturasAntes = mundo.leiturasDoCatalogo;
    expect(atual.cart[0]?.quantity).toBe(3);

    mundo.catalogo = [linha({ estoque: 1 })];
    await voltarOnline();

    expect(mundo.leiturasDoCatalogo).toBeGreaterThan(leiturasAntes);
    expect(atual.cart).toHaveLength(1);
    expect(atual.cart[0]?.quantity).toBe(1);
    expect(atual.cart[0]?.product.stock).toBe(1);
  });

  it("com pedido pendente vigente não relê ao voltar a internet", async () => {
    await montar([itemSalvo(produtoSalvo({ estoque: 1 }), 1)]);
    const gerente = criarGerenciadorDeChave(localStorage);
    gerente.chavePara(impressaoDoCarrinho(atual.cart));
    const leiturasAntes = mundo.leiturasDoCatalogo;

    mundo.catalogo = [linha({ estoque: 0 })];
    await voltarOnline();

    expect(mundo.leiturasDoCatalogo).toBe(leiturasAntes);
    expect(atual.cart).toHaveLength(1);
    expect(atual.cart[0]?.quantity).toBe(1);
    expect(mundo.avisos).toEqual([]);
  });

  it("sacola vazia não consulta ao voltar a internet", async () => {
    await montar([]);
    const leiturasAntes = mundo.leiturasDoCatalogo;

    await voltarOnline();

    expect(mundo.leiturasDoCatalogo).toBe(leiturasAntes);
  });
});
