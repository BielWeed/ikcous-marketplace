// @vitest-environment jsdom
//
// Blindagem RISCO ALTO L13 — `CartContext.tsx`:
//   - Achado 2: persistir no localStorage após destravar (falha ou safety timeout)
//     quando o carrinho mudou durante a carga inicial, sem gravar no boot do
//     visitante (inclusive StrictMode), sem sobrescrever `clearCart` e sem gravar
//     "[]" na troca de conta/logout.
//   - Achado 3: updater puro em `updateQuantity` e `clearCart` (sem toast/storage
//     duplicado em StrictMode) + `cartRef.current` atualizado sincronamente em
//     `updateQuantity`, `removeFromCart`, `clearCart` e `restaurarLinhaRemovida`.
//   - Achado 4: troca de conta/logout zera `cartRef.current` sincronamente (sem
//     vazar itens da conta anterior na leitura imediata) e incrementa
//     `geracaoDoCatalogoRef`, preservando a mesclagem convidado -> conta.
//   - Realtime Achado 1: `abrirAposSaidaDoCanal`/`registrarSaidaDoCanal`,
//     deps `[userId, isLeader]` via `authLoadingRef`/`syncFromDBRef`, guarda
//     `if (cancelado) return;` em `postgres_changes` e `cartBc.onmessage` (com
//     `cartBc.onmessage = null` antes de `close()`).
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import type { CartItem, Product } from "@/types";
import { StrictMode, act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "./duble-consulta-paginada";

const CHAVE_CARRINHO = "marketplace_cart_v1";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type FakeBc = {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage: (m: unknown) => void;
  close: () => void;
  fechado: boolean;
};

const mundo = vi.hoisted(() => ({
  user: null as null | { id: string },
  authLoading: false,
  isLeader: true,
  dbItems: [] as Record<string, unknown>[],
  segurarDbItems: false,
  dbItemsDeferred: null as null | Deferred<{ data: unknown[]; error: unknown }>,
  segurarProdutos: false,
  falharProdutos: false,
  produtosDeferreds: [] as Deferred<{ data: unknown[]; error: unknown }>[],
  produtosConsultados: [] as string[][],
  leiturasDoCarrinho: 0,
  canaisAbertos: [] as string[],
  removeChannelPromises: [] as Deferred<unknown>[],
  segurarRemoveChannel: false,
  ultimoOnPostgres: null as null | ((payload: unknown) => void),
  ultimaBc: null as null | FakeBc,
  mensagensBc: [] as unknown[],
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastWarning: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.user, loading: mundo.authLoading }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: mundo.isLeader }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: (...args: unknown[]) => mundo.toastError(...args),
    info: (...args: unknown[]) => mundo.toastInfo(...args),
    warning: (...args: unknown[]) => mundo.toastWarning(...args),
    success: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => {
          if (tabela === "cart_items") {
            mundo.leiturasDoCarrinho += 1;
            if (mundo.segurarDbItems) {
              const d = deferred<{ data: unknown[]; error: unknown }>();
              mundo.dbItemsDeferred = d;
              return d.promise;
            }
            return Promise.resolve({
              data: mundo.dbItems.slice(),
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        },
        in: comPaginacao((_col: string, ids: string[]) => {
          if (tabela === "product_variants") {
            return Promise.resolve({ data: [], error: null });
          }
          mundo.produtosConsultados.push([...ids]);
          if (mundo.falharProdutos) {
            return Promise.resolve({
              data: [],
              error: new Error("catalogo offline"),
            });
          }
          if (mundo.segurarProdutos) {
            const d = deferred<{ data: unknown[]; error: unknown }>();
            mundo.produtosDeferreds.push(d);
            return d.promise;
          }
          return Promise.resolve({
            data: ids.map((id) => ({
              id,
              nome: `Produto ${id}`,
              preco_venda: 10,
              estoque: 20,
              ativo: true,
              imagens: [],
            })),
            error: null,
          });
        }),
      }),
    }),
    auth: {
      getSession: async () => ({
        data: { session: mundo.user ? { user: mundo.user } : null },
      }),
    },
    rpc: (...args: unknown[]) => mundo.rpc(...args),
    channel: (nome: string) => {
      mundo.canaisAbertos.push(nome);
      const canal = {
        nome,
        on: (
          _tipo: unknown,
          _filtro: unknown,
          cb: (payload: unknown) => void,
        ) => {
          mundo.ultimoOnPostgres = cb;
          return canal;
        },
        subscribe: () => canal,
      };
      return canal;
    },
    removeChannel: () => {
      if (mundo.segurarRemoveChannel) {
        const d = deferred<unknown>();
        mundo.removeChannelPromises.push(d);
        return d.promise;
      }
      return Promise.resolve("ok");
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string, stock = 10, price = 10): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price,
    images: [],
    category: "geral",
    stock,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

let atual: ReturnType<typeof useCartContext>;
function Sonda() {
  const ctx = useCartContext();
  useEffect(() => {
    atual = ctx;
  }, [ctx]);
  return null;
}

describe("CartContext — blindagem L13 (persistência, updaters puros, troca de conta e realtime)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  let gravacoesCarrinho: number;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    armazem = new Map<string, string>();
    gravacoesCarrinho = 0;
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k === CHAVE_CARRINHO) gravacoesCarrinho += 1;
        armazem.set(k, v);
      },
      removeItem: (k: string) => {
        armazem.delete(k);
      },
      clear: () => {
        armazem.clear();
      },
    });
    mundo.user = null;
    mundo.authLoading = false;
    mundo.isLeader = true;
    mundo.dbItems = [];
    mundo.segurarDbItems = false;
    mundo.dbItemsDeferred = null;
    mundo.segurarProdutos = false;
    mundo.falharProdutos = false;
    mundo.produtosDeferreds = [];
    mundo.produtosConsultados = [];
    mundo.leiturasDoCarrinho = 0;
    mundo.canaisAbertos = [];
    mundo.removeChannelPromises = [];
    mundo.segurarRemoveChannel = false;
    mundo.ultimoOnPostgres = null;
    mundo.ultimaBc = null;
    mundo.mensagensBc = [];
    mundo.toastError.mockReset();
    mundo.toastInfo.mockReset();
    mundo.toastWarning.mockReset();
    mundo.rpc.mockReset();
    mundo.rpc.mockResolvedValue({ error: null });

    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: ((e: { data: unknown }) => void) | null = null;
        fechado = false;
        constructor() {
          mundo.ultimaBc = this;
        }
        postMessage(m: unknown) {
          mundo.mensagensBc.push(m);
        }
        close() {
          this.fechado = true;
        }
      },
    );

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    mundo.segurarRemoveChannel = false;
    act(() => raiz.unmount());
    for (const d of mundo.removeChannelPromises) {
      d.resolve("ok");
    }
    await Promise.resolve();
    await Promise.resolve();
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderizar(strict = false) {
    const arvore = (
      <CartProvider>
        <Sonda />
      </CartProvider>
    );
    await act(async () => {
      raiz.render(strict ? <StrictMode>{arvore}</StrictMode> : arvore);
    });
  }

  describe("Achado 2 — persistência local após destravar carga inicial", () => {
    it("item adicionado durante carga inicial é gravado no localStorage quando a leitura do banco falha", async () => {
      mundo.user = { id: "u1" };
      mundo.segurarDbItems = true;
      await renderizar();
      expect(atual.isLoading).toBe(true);

      // Edição enquanto syncLocked/isInitialLoad ainda estão ativos.
      await act(async () => {
        atual.addToCart(produto("p1"), 2);
      });
      expect(armazem.get(CHAVE_CARRINHO)).toBeUndefined();

      // A leitura do banco falha -> isLoading cai para false -> edição local DEVE ser persistida!
      await act(async () => {
        mundo.dbItemsDeferred?.reject(new Error("sem rede"));
        await Promise.resolve();
      });

      expect(atual.isLoading).toBe(false);
      const salvo = JSON.parse(
        armazem.get(CHAVE_CARRINHO) ?? "[]",
      ) as CartItem[];
      expect(salvo.map((i) => [i.product.id, i.quantity])).toEqual([["p1", 2]]);
    });

    it("item adicionado durante carga inicial é gravado no localStorage quando o safety timeout (8s) destrava", async () => {
      mundo.user = { id: "u1" };
      mundo.segurarDbItems = true;
      await renderizar();

      await act(async () => {
        atual.addToCart(produto("p2"), 1);
      });
      expect(armazem.get(CHAVE_CARRINHO)).toBeUndefined();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(8100);
      });

      expect(atual.isLoading).toBe(false);
      const salvo = JSON.parse(
        armazem.get(CHAVE_CARRINHO) ?? "[]",
      ) as CartItem[];
      expect(salvo.map((i) => i.product.id)).toEqual(["p2"]);
    });

    it("clearCart durante carga inicial cancela persistência pendente e não grava '[]' após destravar", async () => {
      mundo.user = { id: "u1" };
      mundo.segurarDbItems = true;
      await renderizar();

      await act(async () => {
        atual.addToCart(produto("p1"), 1);
      });
      await act(async () => {
        atual.clearCart({ silencioso: true });
      });
      expect(armazem.has(CHAVE_CARRINHO)).toBe(false);

      await act(async () => {
        mundo.dbItemsDeferred?.reject(new Error("sem rede"));
        await Promise.resolve();
      });

      expect(atual.isLoading).toBe(false);
      expect(armazem.has(CHAVE_CARRINHO)).toBe(false);
      expect(gravacoesCarrinho).toBe(0);
    });

    it("boot de visitante em StrictMode continua sem regravar localStorage", async () => {
      mundo.falharProdutos = true;
      const guardado = JSON.stringify([
        { product: produto("p1", 20, 10), quantity: 1, lastModifiedAt: 1 },
      ]);
      armazem.set(CHAVE_CARRINHO, guardado);
      gravacoesCarrinho = 0;

      await renderizar(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(gravacoesCarrinho).toBe(0);
      expect(armazem.get(CHAVE_CARRINHO)).toBe(guardado);
    });
  });

  describe("Achado 3 — updaters puros em StrictMode e cartRef síncrono", () => {
    it("em StrictMode, updateQuantity com estoque 0 e acima do estoque dispara toast.error UMA única vez", async () => {
      mundo.falharProdutos = true;
      armazem.set(
        CHAVE_CARRINHO,
        JSON.stringify([
          { product: produto("esgotado", 0), quantity: 1, lastModifiedAt: 1 },
          { product: produto("limitado", 2), quantity: 1, lastModifiedAt: 1 },
        ]),
      );
      await renderizar(true);
      mundo.toastError.mockClear();

      await act(async () => {
        atual.updateQuantity("limitado", 5);
      });
      expect(mundo.toastError).toHaveBeenCalledTimes(1);

      mundo.toastError.mockClear();
      await act(async () => {
        atual.updateQuantity("esgotado", 2);
      });
      expect(mundo.toastError).toHaveBeenCalledTimes(1);
      expect(atual.cart.map((i) => i.product.id)).toEqual(["limitado"]);
    });

    it("removeFromCart seguido de addToCart no mesmo tick enxerga cartRef atualizado", async () => {
      await renderizar();
      await act(async () => {
        atual.addToCart(produto("p1", 1), 1);
      });
      expect(atual.cart).toHaveLength(1);

      let entrou = -1;
      await act(async () => {
        atual.removeFromCart("p1");
        entrou = atual.addToCart(produto("p1", 1), 1);
      });

      expect(entrou).toBe(1);
      expect(atual.cart).toHaveLength(1);
      expect(atual.cart[0].quantity).toBe(1);
    });

    it("clearCart seguido de addToCart no mesmo tick enxerga cartRef limpo", async () => {
      await renderizar();
      await act(async () => {
        atual.addToCart(produto("p1", 1), 1);
      });

      let entrou = -1;
      await act(async () => {
        atual.clearCart({ silencioso: true });
        entrou = atual.addToCart(produto("p1", 1), 1);
      });

      expect(entrou).toBe(1);
      expect(atual.cart).toHaveLength(1);
    });

    it("dois cliques síncronos em Desfazer no mesmo tick só restauram uma vez", async () => {
      await renderizar();
      await act(async () => {
        atual.addToCart(produto("p1", 5), 2);
      });
      await act(async () => {
        atual.removeFromCart("p1", undefined, { comDesfazer: true });
      });

      const chamada = mundo.toastInfo.mock.calls.at(-1);
      const opcoes = chamada?.[1] as { action?: { onClick: () => void } };
      expect(opcoes?.action).toBeDefined();
      mundo.toastInfo.mockClear();

      await act(async () => {
        opcoes.action?.onClick();
        opcoes.action?.onClick();
      });

      expect(atual.cart).toHaveLength(1);
      expect(atual.cart[0].quantity).toBe(2);
      expect(mundo.toastInfo).toHaveBeenCalledWith(
        "Esse produto já está no carrinho.",
      );
    });
  });

  describe("Achado 4 — troca de conta zera cartRef e invalida catálogo em voo", () => {
    it("troca uA -> uB não consulta nem mistura itens da conta uA na leitura imediata de uB", async () => {
      mundo.user = { id: "uA" };
      mundo.dbItems = [
        {
          product_id: "pA",
          variant_id: "",
          quantity: 1,
          updated_at: new Date().toISOString(),
        },
      ];
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(atual.cart.map((i) => i.product.id)).toEqual(["pA"]);

      mundo.produtosConsultados = [];
      mundo.dbItems = [];
      mundo.user = { id: "uB" };
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(atual.cart).toEqual([]);
      expect(mundo.produtosConsultados).toEqual([]);
      expect(armazem.has(CHAVE_CARRINHO)).toBe(false);
    });

    it("logout uA -> convidado zera cartRef antes de syncFromDB e não consulta produtos de uA", async () => {
      mundo.user = { id: "uA" };
      mundo.dbItems = [
        {
          product_id: "pA",
          variant_id: "",
          quantity: 1,
          updated_at: new Date().toISOString(),
        },
      ];
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(atual.cart.map((i) => i.product.id)).toEqual(["pA"]);

      mundo.produtosConsultados = [];
      mundo.user = null;
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(atual.cart).toEqual([]);
      expect(mundo.produtosConsultados).toEqual([]);
      expect(armazem.has(CHAVE_CARRINHO)).toBe(false);
    });

    it("convidado -> conta preserva e mescla o carrinho do convidado", async () => {
      armazem.set(
        CHAVE_CARRINHO,
        JSON.stringify([
          { product: produto("pGuest"), quantity: 1, lastModifiedAt: 10 },
        ]),
      );
      await renderizar();
      expect(atual.cart.map((i) => i.product.id)).toEqual(["pGuest"]);

      mundo.user = { id: "uA" };
      mundo.dbItems = [
        {
          product_id: "pDB",
          variant_id: "",
          quantity: 1,
          updated_at: new Date().toISOString(),
        },
      ];
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(atual.cart.map((i) => i.product.id).sort()).toEqual([
        "pDB",
        "pGuest",
      ]);
    });

    it("renovarCarrinhoPeloCatalogo em voo é invalidado pela troca de conta (sem toast tardio de erro)", async () => {
      mundo.user = { id: "uA" };
      mundo.dbItems = [
        {
          product_id: "pA",
          variant_id: "",
          quantity: 1,
          updated_at: new Date().toISOString(),
        },
      ];
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      mundo.segurarProdutos = true;
      let promessaRenovar!: Promise<void>;
      await act(async () => {
        promessaRenovar = atual.renovarCarrinhoPeloCatalogo();
      });
      expect(mundo.produtosDeferreds).toHaveLength(1);

      // Troca de conta para uB enquanto a consulta de uA ainda está em voo.
      mundo.segurarProdutos = false;
      mundo.dbItems = [];
      mundo.user = { id: "uB" };
      await renderizar();
      mundo.toastInfo.mockClear();

      // A consulta antiga de uA falha depois da troca: NÃO pode avisar uB.
      await act(async () => {
        mundo.produtosDeferreds[0].reject(new Error("timeout"));
        await promessaRenovar;
      });

      expect(mundo.toastInfo).not.toHaveBeenCalled();
    });
  });

  describe("Realtime Achado 1 — saída ordenada, deps enxutas e guarda cancelado", () => {
    it("reabrir cart:${userId} aguarda removeChannel da saída anterior terminar", async () => {
      mundo.user = { id: "u1" };
      mundo.isLeader = true;
      mundo.segurarRemoveChannel = true;
      await renderizar();
      expect(mundo.canaisAbertos).toEqual(["cart:u1"]);

      // Perde liderança -> inicia removeChannel pendente.
      mundo.isLeader = false;
      await renderizar();
      expect(mundo.removeChannelPromises).toHaveLength(1);

      // Volta a ser líder ANTES de removeChannel resolver: NÃO deve abrir ainda!
      mundo.isLeader = true;
      await renderizar();
      expect(mundo.canaisAbertos).toEqual(["cart:u1"]);

      // Quando removeChannel finalmente termina, aí o canal novo abre.
      await act(async () => {
        mundo.removeChannelPromises[0].resolve("ok");
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mundo.canaisAbertos).toEqual(["cart:u1", "cart:u1"]);
    });

    it("mudar authLoading de true para false não derruba nem recria o canal realtime", async () => {
      mundo.user = { id: "u1" };
      mundo.authLoading = true;
      mundo.isLeader = true;
      await renderizar();
      expect(mundo.canaisAbertos).toEqual(["cart:u1"]);

      mundo.authLoading = false;
      await renderizar();
      expect(mundo.canaisAbertos).toEqual(["cart:u1"]);
    });

    it("callback tardio de postgres_changes após cleanup é ignorado (não relê nem publica no BroadcastChannel)", async () => {
      mundo.user = { id: "u1" };
      mundo.isLeader = true;
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      const onPostgres = mundo.ultimoOnPostgres;
      expect(onPostgres).toBeTypeOf("function");

      const leiturasAntes = mundo.leiturasDoCarrinho;
      mundo.mensagensBc = [];

      // Desmonta o provider -> cancelado = true.
      act(() => raiz.unmount());

      // Evento tardio do socket antigo chega depois do cleanup.
      onPostgres?.({ eventType: "UPDATE" });

      expect(mundo.leiturasDoCarrinho).toBe(leiturasAntes);
      expect(mundo.mensagensBc).toEqual([]);
    });

    it("aba secundária limpa cartBc.onmessage no cleanup e ignora mensagem tardia se handler for chamado", async () => {
      mundo.user = { id: "u1" };
      mundo.isLeader = false;
      await renderizar();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });

      const bc = mundo.ultimaBc;
      expect(bc?.onmessage).toBeTypeOf("function");
      const handlerCapturado = bc?.onmessage;
      const leiturasAntes = mundo.leiturasDoCarrinho;

      act(() => raiz.unmount());

      expect(bc?.onmessage).toBeNull();
      expect(bc?.fechado).toBe(true);

      handlerCapturado?.({ data: { type: "cart_update" } });
      expect(mundo.leiturasDoCarrinho).toBe(leiturasAntes);
    });
  });
});
