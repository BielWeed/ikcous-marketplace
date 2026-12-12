// @vitest-environment jsdom
//
// Contador de favoritos pendentes em outra aba (lote 331): se outra aba já
// sincronizou e esvaziou a fila pendente no disco, o estado `pendingFavorites`
// desta aba não pode ficar preso em 1. Tanto acionar "Tentar agora"
// (`retentarPendentes`) quanto receber o aviso entre abas (`BroadcastChannel`
// ou evento `storage`) devem reler a fila do disco e zerar `pendingCount`.
import {
  FavoritesContext,
  FavoritesProvider,
} from "@/contexts/FavoritesContext";
import { type ContextType, act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CONTA = "conta-pendente-abas-1";
const CHAVE_DA_FILA = `ikcous_favorites_pendentes:${CONTA}`;

const mundo = vi.hoisted(() => ({
  // Objeto ESTÁVEL: um literal novo a cada render refaria o efeito de login.
  usuario: { id: "conta-pendente-abas-1" },
  upsert: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.usuario }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [
      {
        id: "p1",
        name: "Produto p1",
        price: 10,
        stock: 5,
        isActive: true,
        images: [],
      },
    ],
    loading: false,
    catalogoDaRedeAplicado: true,
    catalogoErro: null,
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: mundo.usuario } },
        error: null,
      }),
    },
    from: () => ({
      select: () => ({
        eq: () =>
          Promise.resolve({
            data: [{ product_id: "p1", created_at: "2026-01-01T00:00:00Z" }],
            error: null,
          }),
      }),
      upsert: mundo.upsert,
      delete: () => ({
        eq: () => ({
          eq: () => ({
            select: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      }),
    }),
    channel: () => ({
      on() {
        return this;
      },
      subscribe: () => ({}),
    }),
    removeChannel: () => Promise.resolve(),
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Contexto = NonNullable<ContextType<typeof FavoritesContext>>;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let armazem: Map<string, string>;
let ouvintesDoCanal: Set<(event: MessageEvent) => void>;
const observar = vi.fn<(valor: Contexto | undefined) => void>();
const atual = () => observar.mock.calls.at(-1)?.[0] as Contexto;

function Sonda() {
  observar(useContext(FavoritesContext));
  return null;
}

async function montarComUmPendente() {
  await act(async () => {
    raiz.render(
      <FavoritesProvider>
        <Sonda />
      </FavoritesProvider>,
    );
  });
  expect(atual().pendingCount).toBe(1);
}

beforeEach(() => {
  vi.clearAllMocks();
  // O envio do login falha: o item permanece na fila pendente desta aba.
  mundo.upsert.mockImplementation(async () => ({
    error: { message: "tempo esgotado" },
  }));
  armazem = new Map();
  armazem.set(CHAVE_DA_FILA, JSON.stringify([{ id: "p1" }]));
  vi.stubGlobal("localStorage", {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => armazem.set(chave, valor),
    removeItem: (chave: string) => armazem.delete(chave),
  });
  ouvintesDoCanal = new Set();
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      addEventListener(tipo: string, ouvinte: (event: MessageEvent) => void) {
        if (tipo === "message") ouvintesDoCanal.add(ouvinte);
      }
      removeEventListener(
        tipo: string,
        ouvinte: (event: MessageEvent) => void,
      ) {
        if (tipo === "message") ouvintesDoCanal.delete(ouvinte);
      }
      close() {}
    },
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("FavoritesContext — contador de pendentes zera quando a fila já esvaziou no disco", () => {
  it("Tentar agora (retentarPendentes) zera pendingCount sem chamar upsert quando a fila em disco está vazia", async () => {
    await montarComUmPendente();
    mundo.upsert.mockClear();

    // Outra aba já drenou e apagou a fila no disco.
    armazem.delete(CHAVE_DA_FILA);

    await act(async () => {
      await atual().retentarPendentes({ avisarFalha: true });
    });

    expect(atual().pendingCount).toBe(0);
    expect(mundo.upsert).not.toHaveBeenCalled();
  });

  it("aviso entre abas (BroadcastChannel favorites_update) relê a fila em disco e zera pendingCount", async () => {
    await montarComUmPendente();
    expect(ouvintesDoCanal.size).toBe(1);

    // Outra aba esvaziou a fila no disco e notificou pelo canal entre abas.
    armazem.delete(CHAVE_DA_FILA);

    await act(async () => {
      const evento = new MessageEvent("message", {
        data: { type: "favorites_update" },
      });
      for (const ouvinte of ouvintesDoCanal) {
        ouvinte(evento);
      }
    });

    expect(atual().pendingCount).toBe(0);
  });

  it("evento storage da outra aba na chave da fila zera pendingCount e ignora outras chaves", async () => {
    await montarComUmPendente();

    // Outra aba esvaziou a fila no disco.
    armazem.delete(CHAVE_DA_FILA);

    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: "outra_chave" }));
    });
    expect(atual().pendingCount).toBe(1);

    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: CHAVE_DA_FILA }));
    });
    expect(atual().pendingCount).toBe(0);
  });
});
