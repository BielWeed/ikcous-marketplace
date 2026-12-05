// @vitest-environment jsdom
//
// Território 4 — Lote B (`CartContext.tsx` — Achado 3):
//   Isolamento completo de `lastSyncedCart`, `syncPending`, `gravacaoEmVooRef`,
//   `reenvioDevido`, `falhasSeguidas` e `timerDoReenvio` na troca de conta:
//   1. `lastSyncedCart` não vaza: Conta A grava [P1] -> logout -> visitante põe
//      [P1] -> login Conta B (vazia no banco) -> após 1s `sync_cart_atomic` É
//      chamado para Conta B com [P1].
//   2. `syncPending` + token (`Symbol`) não travam nem vazam: Conta A tem
//      `sync_cart_atomic` pendurado -> troca para Conta B -> gravação de B sai
//      imediatamente sem esperar os 20s de A; término tardio (sucesso, erro ou
//      estouro de prazo) da gravação de A NÃO solta `syncPending` de B, NÃO
//      altera `lastSyncedCart` e NÃO agenda retry em B.
//   3. `falhasSeguidas` e `timerDoReenvio` não vazam: 5+ falhas ou timer
//      pendente na Conta A são zerados/cancelados na troca para Conta B; a 1ª
//      falha temporária de B reagenda backoff normalmente.
//   4. Controle: ciclo rápido A -> null -> A com gravação antiga de A em voo
//      descarta o retorno antigo pelo `Symbol()`.
//   5. Borda: `getSession()` pendurado durante a troca de conta não grava nem
//      agenda retry na conta nova.
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import { PRAZO_DE_GRAVAR_O_CARRINHO_MS } from "@/lib/prazo-da-requisicao";
import type { Product } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "./duble-consulta-paginada";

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

type RpcCallLog = {
  userAtCall: string | null;
  productIds: string[];
};

const mundo = vi.hoisted(() => ({
  user: null as null | { id: string },
  authLoading: false,
  rpc: vi.fn(),
  rpcLog: [] as RpcCallLog[],
  getSessionImpl: null as
    | null
    | (() => Promise<{ data: { session: unknown } }>),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.user, loading: mundo.authLoading }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));
vi.mock("@/lib/catalogo-do-carrinho", () => ({
  montarCatalogo: () => ({}),
  aplicarCatalogoAoCarrinho: (itens: unknown[]) => itens,
  avisosDoCarrinho: async () => [],
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => Promise.resolve({ data: [], error: null }),
        in: comPaginacao(() => Promise.resolve({ data: [], error: null })),
      }),
    }),
    auth: {
      getSession: () => {
        if (mundo.getSessionImpl) return mundo.getSessionImpl();
        return Promise.resolve({
          data: { session: mundo.user ? { user: mundo.user } : null },
        });
      },
    },
    rpc: (...args: unknown[]) => {
      const params = args[1] as { p_cart_items?: { product_id: string }[] };
      mundo.rpcLog.push({
        userAtCall: mundo.user?.id ?? null,
        productIds: (params?.p_cart_items ?? []).map((i) => i.product_id),
      });
      return mundo.rpc(...args);
    },
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
    }),
    removeChannel: async () => {},
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 10,
    images: [],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

let ctxAtual: ReturnType<typeof useCartContext>;
function Sonda() {
  const ctx = useCartContext();
  useEffect(() => {
    ctxAtual = ctx;
  }, [ctx]);
  return null;
}

describe("CartContext — troca de conta zera sync, token de gravação e reenvio", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T10:00:00.000Z"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => void armazem.set(k, v),
      removeItem: (k: string) => void armazem.delete(k),
      clear: () => void armazem.clear(),
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
      },
    );

    mundo.user = null;
    mundo.authLoading = false;
    mundo.rpc.mockReset();
    mundo.rpc.mockResolvedValue({ error: null });
    mundo.rpcLog = [];
    mundo.getSessionImpl = null;

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function renderizar() {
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

  function proximaRpcEmVoo() {
    const d = deferred<{ error: unknown }>();
    mundo.rpc.mockReturnValueOnce(d.promise);
    return d;
  }

  it("lastSyncedCart não vaza: Conta A grava [P1], faz logout, visitante põe [P1] e loga na Conta B -> sync_cart_atomic É chamado para Conta B", async () => {
    const instanteBase = new Date("2026-12-03T10:00:00.000Z");
    const p1 = produto("P1");

    // 1. Conta A entra e grava [P1] com lastModifiedAt = instanteBase.
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    vi.setSystemTime(instanteBase);
    await act(async () => {
      ctxAtual.addToCart(p1, 1);
    });
    await avancar(1100);

    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);

    // 2. Logout (convidado).
    mundo.user = null;
    await renderizar();
    await avancar(50);

    // 3. Visitante põe [P1] com o mesmo retrato serializado (ex.: relógio/timestamp igual).
    vi.setSystemTime(instanteBase);
    await act(async () => {
      ctxAtual.addToCart(p1, 1);
    });
    expect(ctxAtual.cart.map((i) => i.product.id)).toEqual(["P1"]);

    // 4. Visitante entra na Conta B (vazia no banco): DEVE gravar [P1] em Conta B!
    mundo.user = { id: "uB" };
    await renderizar();
    await avancar(1500);

    expect(mundo.rpcLog).toEqual([
      { userAtCall: "uA", productIds: ["P1"] },
      { userAtCall: "uB", productIds: ["P1"] },
    ]);
  });

  it("syncPending + token: gravação pendurada de A não trava B, e término tardio de A (sucesso) não solta syncPending de B", async () => {
    const rpcA = proximaRpcEmVoo();
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);

    // Troca para Conta B enquanto rpcA ainda está pendurada.
    const rpcB = proximaRpcEmVoo();
    mundo.user = { id: "uB" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P2"), 1);
    });
    // Sai em ~1s SEM esperar PRAZO_DE_GRAVAR_O_CARRINHO_MS (20s) de A!
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([
      { userAtCall: "uA", productIds: ["P1"] },
      { userAtCall: "uB", productIds: ["P2"] },
    ]);

    // Gravação antiga de A resolve tarde com SUCESSO enquanto rpcB ainda está em voo.
    await act(async () => {
      rpcA.resolve({ error: null });
      await Promise.resolve();
      await Promise.resolve();
    });

    // Conta B adiciona P3 enquanto rpcB continua em voo: NÃO pode disparar
    // outra gravação paralela (prova que rpcA não soltou syncPending de B).
    await act(async () => {
      ctxAtual.addToCart(produto("P3"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toHaveLength(2);

    // Quando rpcB finalmente termina, o reenvio devido leva [P2, P3].
    await act(async () => {
      rpcB.resolve({ error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    await avancar(1500);

    expect(mundo.rpcLog).toHaveLength(3);
    expect(mundo.rpcLog[2].userAtCall).toBe("uB");
    expect(mundo.rpcLog[2].productIds.slice().sort()).toEqual(["P2", "P3"]);
  });

  it("rejeição tardia de A (entra no catch) não arma timerDoReenvio nem dispara retry na Conta B", async () => {
    const rpcA = proximaRpcEmVoo();
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);

    // Troca para Conta B vazia (lastSyncedCart === "", diferente de "[]"):
    // se o catch da linha 1930 vazasse sem `aindaEhDona()`, armaria
    // `timerDoReenvio` e enviaria `{ userAtCall: "uB", productIds: [] }`.
    mundo.user = { id: "uB" };
    await renderizar();
    // Deixa o safetyTimeout (8s) da montagem de B expirar sem estourar os 20s de rpcA.
    await avancar(8_500);
    expect(mundo.rpcLog).toHaveLength(1);
    // Apenas o timer de 20s do aguardarComPrazo de rpcA segue ativo.
    expect(vi.getTimerCount()).toBe(1);

    // Gravação antiga de A REJEITA (cai direto no `catch` de syncToDB).
    await act(async () => {
      rpcA.reject(new Error("falha de rede tardia da conta A"));
      await Promise.resolve();
      await Promise.resolve();
    });

    // Nenhum `timerDoReenvio` pode ter sido armado em B.
    expect(vi.getTimerCount()).toBe(0);

    // Avança além do backoff base + debounce: nenhuma RPC sai para B.
    await avancar(5_000);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);
  });

  it("estouro de prazo (20s) de gravação pendurada de A após troca para Conta B não arma timerDoReenvio nem envia RPC em B", async () => {
    // rpcA nunca resolve nem rejeita: quem rejeita é `aguardarComPrazo` aos 20s.
    proximaRpcEmVoo();
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);

    // Troca para Conta B vazia (`lastSyncedCart === ""`).
    mundo.user = { id: "uB" };
    await renderizar();
    await avancar(50);
    expect(mundo.rpcLog).toHaveLength(1);

    // Avança exatamente o prazo de gravação (20s): `aguardarComPrazo` rejeita
    // e cai no `catch` de syncToDB; sem `aindaEhDona()`, armaria `timerDoReenvio`.
    await avancar(PRAZO_DE_GRAVAR_O_CARRINHO_MS);
    expect(vi.getTimerCount()).toBe(0);

    // Avança mais 10s (backoff + debounce): nenhuma RPC extra dispara em B.
    await avancar(10_000);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);
  });

  it("falhasSeguidas não vaza: após 6 falhas em A (teto de 5 reenvios), a 1ª falha em B reagenda backoff normalmente", async () => {
    mundo.rpc.mockResolvedValue({ error: { message: "servidor fora" } });
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    // 1 envio inicial (1s) + 5 reenvios (2+1, 4+1, 8+1, 16+1, 30+1 = 65s).
    await avancar(70_000);
    const chamadasDeA = mundo.rpcLog.filter(
      (c) => c.userAtCall === "uA",
    ).length;
    expect(chamadasDeA).toBe(6);

    // Mais 60s em A: confirma que o teto de 5 reenvios esgotou em A.
    await avancar(60_000);
    expect(mundo.rpcLog.filter((c) => c.userAtCall === "uA").length).toBe(6);

    // Troca para Conta B: 1ª chamada falha, 2ª chamada sucede.
    mundo.rpc.mockReset();
    mundo.rpc
      .mockResolvedValueOnce({ error: { message: "falha passageira B" } })
      .mockResolvedValueOnce({ error: null });

    mundo.user = { id: "uB" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P2"), 1);
    });
    // 1ª tentativa de B (1s) falha -> backoff base de 2s -> reenvio (1s) = 4s.
    await avancar(5_000);

    const chamadasDeB = mundo.rpcLog.filter((c) => c.userAtCall === "uB");
    expect(chamadasDeB).toEqual([
      { userAtCall: "uB", productIds: ["P2"] },
      { userAtCall: "uB", productIds: ["P2"] },
    ]);
  });

  it("timerDoReenvio pendente da Conta A é cancelado na troca para Conta B e não dispara envio em B", async () => {
    mundo.rpc.mockResolvedValueOnce({
      error: { message: "falha temporaria A" },
    });
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    // 1ª chamada de A falha e arma timerDoReenvio para 2s.
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);

    // Antes dos 2s do retry de A, troca para Conta B (vazia, sem alterações).
    await avancar(500);
    mundo.rpc.mockResolvedValue({ error: null });
    mundo.user = { id: "uB" };
    await renderizar();

    // Avança 10s: o timer antigo de A foi cancelado e não dispara nada em B.
    await avancar(10_000);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);
  });

  it("controle: ciclo rápido A -> null -> A descarta retorno tardio da gravação anterior pelo Symbol()", async () => {
    const rpcA1 = proximaRpcEmVoo();
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([{ userAtCall: "uA", productIds: ["P1"] }]);

    // Logout e relogin rápido na MESMA Conta A.
    mundo.user = null;
    await renderizar();
    await avancar(50);

    const rpcA2 = proximaRpcEmVoo();
    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    // Nova sessão de A adiciona P2 -> dispara rpcA2 imediatamente.
    await act(async () => {
      ctxAtual.addToCart(produto("P2"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toEqual([
      { userAtCall: "uA", productIds: ["P1"] },
      { userAtCall: "uA", productIds: ["P2"] },
    ]);

    // Retorno antigo rpcA1 chega tarde (mesmo com userId === "uA"):
    // NÃO pode liberar syncPending de rpcA2 nem provocar envio paralelo!
    await act(async () => {
      rpcA1.resolve({ error: null });
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      ctxAtual.addToCart(produto("P3"), 1);
    });
    await avancar(1100);
    // Continua com apenas 2 chamadas RPC porque rpcA2 ainda é a dona!
    expect(mundo.rpcLog).toHaveLength(2);

    // Ao concluir rpcA2, o reenvio devido leva [P2, P3].
    await act(async () => {
      rpcA2.resolve({ error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    await avancar(1500);

    expect(mundo.rpcLog).toHaveLength(3);
    expect(mundo.rpcLog[2].productIds.slice().sort()).toEqual(["P2", "P3"]);
  });

  it("getSession() pendurado durante troca de conta descarta o envio antigo sem chamar sync_cart_atomic nem agendar retry em B", async () => {
    const sessaoA = deferred<{ data: { session: unknown } }>();
    mundo.getSessionImpl = () => sessaoA.promise;

    mundo.user = { id: "uA" };
    await renderizar();
    await avancar(50);

    await act(async () => {
      ctxAtual.addToCart(produto("P1"), 1);
    });
    await avancar(1100);
    expect(mundo.rpcLog).toHaveLength(0);

    // Troca para Conta B antes de getSession() resolver.
    mundo.getSessionImpl = null;
    mundo.user = { id: "uB" };
    await renderizar();
    await avancar(50);

    // getSession() antigo de A resolve tarde com sessão de A:
    // DEVE ser descartado pelo token/conta sem chamar rpc!
    await act(async () => {
      sessaoA.resolve({ data: { session: { user: { id: "uA" } } } });
      await Promise.resolve();
      await Promise.resolve();
    });

    await avancar(5_000);
    expect(mundo.rpcLog).toHaveLength(0);
  });
});
