// @vitest-environment jsdom
//
// Achado 5 — Recarga silenciosa da lista (`loadOrders(..., silent = true)`)
// ignorava `pedidosQueNaoSaemDaPaginaRef`: quando um pedido novo ou a saída de
// outro pedido empurrava o 12º cartão para a posição 13 (na página 1 ou em
// páginas seguintes), a recarga silenciosa removia esse cartão e desmontava o
// diálogo aberto nele no meio da operação.
//
// Harness no molde de use-orders-realtime-insert-segura-cartao-com-janela-aberta.test.tsx.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const fromMock = vi.fn();
let aoEventoRealtime: ((payload: unknown) => unknown) | null = null;

function linha(id: string) {
  return {
    id,
    status: "pending",
    customer_name: "Cliente Teste",
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  };
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: vi.fn() },
    rpc,
    from: (...args: unknown[]) => fromMock(...args),
    channel: () => ({
      on: (_e: string, _f: unknown, handler: (payload: unknown) => unknown) => {
        aoEventoRealtime = handler;
        return { subscribe: () => ({}) };
      },
      subscribe: () => ({}),
      unsubscribe: () => {},
    }),
    removeChannel: () => {},
  },
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: () => {} }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Visto {
  totalOrders: number;
  ids: string[];
  carregar: (
    page?: number,
    pageSize?: number,
    status?: string,
    search?: string,
    startDate?: string,
    endDate?: string,
    silent?: boolean,
  ) => Promise<{ orders: { id: string }[]; total: number }>;
}

let visto: Visto;
let host: HTMLDivElement;
let raiz: Root;
let comJanelaAberta = new Set<string>();

async function montar() {
  const { useOrders } = await import("@/hooks/useOrders");
  function Sonda() {
    const { loadOrders, totalOrders, orders } = useOrders(true, true, {
      pedidosQueNaoSaemDaPagina: () => comJanelaAberta,
    });
    useEffect(() => {
      visto = {
        totalOrders,
        ids: orders.map((o) => o.id),
        carregar: loadOrders as Visto["carregar"],
      };
    });
    return null;
  }
  await act(async () => {
    raiz.render(<Sonda />);
  });
}

function carregaPagina(ids: string[], totalCount: number) {
  rpc.mockImplementationOnce(() => ({
    abortSignal: () =>
      Promise.resolve({
        data: { data: ids.map((id) => linha(id)), total_count: totalCount },
        error: null,
      }),
  }));
}

function consultaPendente(ids: string[], totalCount: number) {
  let liberar!: () => void;
  const resposta = new Promise<{ data: unknown; error: null }>((resolve) => {
    liberar = () =>
      resolve({
        data: { data: ids.map((id) => linha(id)), total_count: totalCount },
        error: null,
      });
  });
  rpc.mockImplementationOnce(() => ({ abortSignal: () => resposta }));
  return liberar;
}

function chegaInsertPeloRealtime(id: string) {
  fromMock.mockImplementationOnce(() => ({
    select: () => ({
      eq: () => ({
        single: () => Promise.resolve({ data: linha(id), error: null }),
      }),
    }),
  }));
  return act(async () => {
    aoEventoRealtime!({ eventType: "INSERT", new: { id } });
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
}

const DOZE = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
const PAGINA_2 = ["m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x"];

beforeEach(() => {
  vi.resetModules();
  comJanelaAberta = new Set();
  aoEventoRealtime = null;
  const armazem = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => armazem.get(k) ?? null,
    setItem: (k: string, v: string) => void armazem.set(k, v),
    removeItem: (k: string) => void armazem.delete(k),
  });
  rpc.mockReset();
  fromMock.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    raiz.unmount();
  });
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Achado 5 — recarga silenciosa mantém o cartão com janela aberta na página", () => {
  it("página 1: recarga silenciosa sem o 12º cartão mantém-no no fim até a janela fechar", async () => {
    await montar();
    carregaPagina(DOZE, 25);
    await act(async () => {
      await visto.carregar(0, 12, "open");
    });
    expect(visto.ids).toEqual(DOZE);

    comJanelaAberta = new Set(["l"]);
    // Novo pedido empurrou "l" para a posição 13 (fora da página 1 devolvida pela RPC).
    carregaPagina(["novo", ...DOZE.slice(0, 11)], 26);
    await act(async () => {
      await visto.carregar(0, 12, "open", "", "", "", true);
    });

    expect(visto.ids).toEqual(["novo", ...DOZE.slice(0, 11), "l"]);

    // Quando a janela fecha, a recarga silenciosa seguinte volta aos 12 da página.
    comJanelaAberta = new Set();
    carregaPagina(["novo", ...DOZE.slice(0, 11)], 26);
    await act(async () => {
      await visto.carregar(0, 12, "open", "", "", "", true);
    });
    expect(visto.ids).toEqual(["novo", ...DOZE.slice(0, 11)]);
  });

  it("página 2: INSERT pelo realtime dispara recarga silenciosa e mantém o último cartão com janela aberta", async () => {
    vi.useFakeTimers();
    await montar();
    carregaPagina(PAGINA_2, 24);
    await act(async () => {
      await visto.carregar(1, 12, "open");
    });
    expect(visto.ids).toEqual(PAGINA_2);

    comJanelaAberta = new Set(["x"]);
    // Na página 2, o INSERT dispara recarga silenciosa debounced que traz ["l", "m".."w"].
    carregaPagina(["l", ...PAGINA_2.slice(0, 11)], 25);
    await chegaInsertPeloRealtime("novo-na-pagina-1");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    expect(visto.ids).toEqual(["l", ...PAGINA_2.slice(0, 11), "x"]);
  });

  it("página 1 com pedido chegando no voo da recarga silenciosa: o corte de limiteDaPagina preserva o cartão seguro", async () => {
    await montar();
    carregaPagina(DOZE, 25);
    await act(async () => {
      await visto.carregar(0, 12, "all");
    });
    comJanelaAberta = new Set(["l"]);

    const liberar = consultaPendente(DOZE, 25);
    let recarga!: Promise<unknown>;
    await act(async () => {
      recarga = visto.carregar(0, 12, "all", "", "", "", true);
    });

    await chegaInsertPeloRealtime("novo");
    expect(visto.ids).toEqual(["novo", ...DOZE.slice(0, 11), "l"]);

    await act(async () => {
      liberar();
      await recarga;
    });

    expect(visto.ids).toEqual(["novo", ...DOZE.slice(0, 11), "l"]);
  });

  it("controle: troca explícita de página (silent = false) não carrega cartão da página 1 para a página 2", async () => {
    await montar();
    carregaPagina(DOZE, 24);
    await act(async () => {
      await visto.carregar(0, 12, "all");
    });
    comJanelaAberta = new Set(["l"]);

    carregaPagina(PAGINA_2, 24);
    await act(async () => {
      await visto.carregar(1, 12, "all", "", "", "", false);
    });

    expect(visto.ids).toEqual(PAGINA_2);
    expect(visto.ids).not.toContain("l");
  });
});
