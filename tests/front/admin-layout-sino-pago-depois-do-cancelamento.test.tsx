// @vitest-environment jsdom
//
// A bolinha do sino (AdminLayout) conta o pedido cancelado cujo pagamento
// chegou depois (`pago_apos_expirar`) — a MESMA regra da lista de
// Notificações (`@/lib/pagos-depois-do-cancelamento`). Sem isto, o PIX pago
// depois que a varredura cancelou o pedido vencido não acendia nada. Quando a
// devolução sai, o pagamento vira `estornado` e a bolinha apaga.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ pagosDepois: 0 }));

function criarBuilder() {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: any = {};
  for (const nome of ["select", "eq", "in", "gte", "is", "or"]) {
    // eslint-disable-next-line security/detect-object-injection -- chave de uma lista fixa de métodos do dublê
    builder[nome] = vi.fn((...argumentos: unknown[]) => {
      calls.push([nome, ...argumentos]);
      return builder;
    });
  }
  const pedeOsPagosDepois = () =>
    calls.some(
      (c) => c[0] === "eq" && c[1] === "status" && c[2] === "cancelled",
    ) &&
    calls.some(
      (c) =>
        c[0] === "eq" &&
        c[1] === "payment_status" &&
        c[2] === "pago_apos_expirar",
    );
  builder.maybeSingle = vi.fn(() => Promise.resolve({ data: null }));
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve({
      count: pedeOsPagosDepois() ? estado.pagosDepois : 0,
      error: null,
    }).then(resolve, reject);
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => criarBuilder()),
    rpc: vi.fn((nome: string) =>
      Promise.resolve({
        data:
          nome === "admin_devolucoes_listar"
            ? { total: 0, itens: [], contagem: { solicitada: 0 } }
            : { total_count: 0 },
        error: null,
      }),
    ),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Cada passo num `act` próprio: dentro de um `act` só, o React segura a
// pintura até ele terminar e a condição sobre o DOM nunca mudaria.
async function esperarAte(condicao: () => boolean, timeoutMs = 5000) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(`condição não ficou verdadeira em ${timeoutMs}ms`);
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

describe("AdminLayout — pagamento que chegou depois do cancelamento acende o sino", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.pagosDepois = 0;
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montarSino() {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-dashboard" onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    const sino = hospedeiro.querySelector(
      'header button[aria-label^="Notificações"]',
    );
    expect(sino).toBeTruthy();
    return sino as HTMLButtonElement;
  }

  it("um pedido pago depois de cancelado acende; devolvido (estornado), apaga", async () => {
    estado.pagosDepois = 1;
    const sino = await montarSino();
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.getAttribute("aria-label")).toBe(
      "Notificações, há avisos para conferir",
    );

    // A devolução saiu: o pedido deixa de ser `pago_apos_expirar`.
    estado.pagosDepois = 0;
    act(() => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    });
    await esperarAte(() => sino.querySelector("span") === null);
    expect(sino.getAttribute("aria-label")).toBe("Notificações");
  });

  it("controle: nada pago depois de cancelado, nada pendente — o sino não acende", async () => {
    const sino = await montarSino();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(sino.querySelector("span")).toBeNull();
  });
});
