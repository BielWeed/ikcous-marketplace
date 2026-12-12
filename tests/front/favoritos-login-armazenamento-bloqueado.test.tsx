// @vitest-environment jsdom
//
// Armazenamento bloqueado (modo privado do Safari / SecurityError) não pode
// derrubar o fim da sincronização dos favoritos no login: o aviso de sucesso e
// a releitura que atualiza os corações precisam rodar mesmo quando
// `localStorage.removeItem` lança `SecurityError`.
import {
  FavoritesContext,
  FavoritesProvider,
} from "@/contexts/FavoritesContext";
import type { Product } from "@/types";
import { type ContextType, act, useContext, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FAVORITES_KEY = "ikcous_favorites";

const mundo = vi.hoisted(() => ({
  usuario: null as { id: string } | null,
  linhas: new Set<string>(),
  selectChamadas: 0,
  toastErro: vi.fn(),
  toastSucesso: vi.fn(),
}));

const p1 = {
  id: "p1",
  name: "Produto p1",
  price: 10,
  stock: 5,
  isActive: true,
  images: [],
} as unknown as Product;

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.usuario }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [p1],
    loading: false,
    catalogoDaRedeAplicado: true,
    catalogoErro: null,
  }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => mundo.toastSucesso(...a),
    error: (...a: unknown[]) => mundo.toastErro(...a),
    warning: vi.fn(),
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: mundo.usuario ? { user: mundo.usuario } : null },
        error: null,
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    from: () => ({
      select: () => ({
        eq: (_col: string, uid: string) => {
          mundo.selectChamadas += 1;
          return Promise.resolve({
            data: [...mundo.linhas]
              .filter((k) => k.startsWith(`${uid}|`))
              .map((k) => ({
                product_id: k.split("|")[1],
                created_at: "2026-01-01T00:00:00Z",
              })),
            error: null,
          });
        },
      }),
      upsert: (
        entrada:
          | { user_id: string; product_id: string }
          | Array<{ user_id: string; product_id: string }>,
      ) => {
        const itens = Array.isArray(entrada) ? entrada : [entrada];
        for (const item of itens) {
          mundo.linhas.add(`${item.user_id}|${item.product_id}`);
        }
        return Promise.resolve({ data: [{}], error: null });
      },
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Ctx = NonNullable<ContextType<typeof FavoritesContext>>;
let ultimoCtx: Ctx | undefined;

function Sonda() {
  const ctx = useContext(FavoritesContext);
  useEffect(() => {
    ultimoCtx = ctx;
  });
  return null;
}

async function flush() {
  await act(async () => {
    for (let i = 0; i < 25; i++) await Promise.resolve();
  });
}

const erroDeSeguranca = () =>
  new DOMException("The operation is insecure.", "SecurityError");

// O `localStorage` do Node 25 não é uma Storage completa (ver
// setup-build-identity.ts): não dá para depender de `Storage.prototype`. O
// dublê abaixo é que lança, e é nele que os métodos são espionados.
class ArmazenamentoDeMentira {
  private readonly dados = new Map<string, string>();
  get length() {
    return this.dados.size;
  }
  getItem(chave: string) {
    return this.dados.get(chave) ?? null;
  }
  setItem(chave: string, valor: string) {
    this.dados.set(chave, String(valor));
  }
  removeItem(chave: string) {
    this.dados.delete(chave);
  }
  clear() {
    this.dados.clear();
  }
  key(indice: number) {
    return Array.from(this.dados.keys()).at(indice) ?? null;
  }
}

let armazenamento: ArmazenamentoDeMentira;

describe("FavoritesContext — login com localStorage bloqueado (SecurityError)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    armazenamento = new ArmazenamentoDeMentira();
    vi.stubGlobal("localStorage", armazenamento);
    mundo.usuario = null;
    mundo.linhas.clear();
    mundo.selectChamadas = 0;
    ultimoCtx = undefined;
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        addEventListener() {}
        removeEventListener() {}
        postMessage() {}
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <FavoritesProvider>
          <Sonda />
        </FavoritesProvider>,
      );
    });
  }

  it("com setItem e removeItem lançando SecurityError (modo privado), o fim do login ainda avisa e relê os favoritos", async () => {
    vi.spyOn(armazenamento, "setItem").mockImplementation(() => {
      throw erroDeSeguranca();
    });
    vi.spyOn(armazenamento, "removeItem").mockImplementation(() => {
      throw erroDeSeguranca();
    });

    await renderizar();
    await flush();

    await act(async () => {
      ultimoCtx!.toggleFavorite(p1);
    });
    await flush();
    expect(ultimoCtx?.isFavorite("p1")).toBe(true);
    mundo.toastSucesso.mockClear();

    mundo.usuario = { id: "A" };
    await renderizar();
    await flush();

    expect(mundo.toastSucesso).toHaveBeenCalledTimes(1);
    expect(mundo.toastSucesso).toHaveBeenCalledWith(
      "Seu favorito foi sincronizado.",
    );
    expect(mundo.toastErro).not.toHaveBeenCalled();
    expect(mundo.selectChamadas).toBe(2);
    expect(ultimoCtx?.isFavorite("p1")).toBe(true);
    expect(ultimoCtx?.favorites.map((p) => p.id)).toEqual(["p1"]);
  });

  it("com apenas removeItem lançando SecurityError, o login segue até o aviso de sucesso e a releitura", async () => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(["p1"]));
    await renderizar();
    await flush();
    expect(ultimoCtx?.isFavorite("p1")).toBe(true);

    vi.spyOn(armazenamento, "removeItem").mockImplementation(() => {
      throw erroDeSeguranca();
    });

    mundo.usuario = { id: "A" };
    await renderizar();
    await flush();

    expect(mundo.toastSucesso).toHaveBeenCalledTimes(1);
    expect(mundo.toastSucesso).toHaveBeenCalledWith(
      "Seu favorito foi sincronizado.",
    );
    expect(mundo.toastErro).not.toHaveBeenCalled();
    expect(mundo.selectChamadas).toBe(2);
    expect(ultimoCtx?.isFavorite("p1")).toBe(true);
    expect(ultimoCtx?.favorites.map((p) => p.id)).toEqual(["p1"]);
  });
});
