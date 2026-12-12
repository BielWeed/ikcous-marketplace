// @vitest-environment jsdom
//
// Fila offline de produtos (`src/hooks/useProducts.ts`,
// `sincronizarFilaDoUsuario`): quando `localStorage.getItem` lança
// `SecurityError`, a leitura deve ficar dentro do `try` — a função não pode
// rejeitar (o que gerava `unhandledRejection` no efeito `online`) e deve
// devolver `false` (mesmo valor de quando não há fila).
import { setImmediate as proximoCicloReal } from "node:timers/promises";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DONO = "lojista-1";

const toastMock = vi.hoisted(() => ({
  loading: vi.fn(() => "toast-prod-sync"),
  dismiss: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: null,
    products: [],
    loadingProducts: false,
    catalogoDaRedeAplicado: true,
    catalogoErro: null,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: DONO }, isAdmin: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: DONO } } },
        error: null,
      })),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    from: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function carregarModulo() {
  vi.resetModules();
  const [modulo, operacaoSensivel] = await Promise.all([
    import("@/hooks/useProducts"),
    import("@/lib/atualizacao/operacao-sensivel"),
  ]);
  return {
    ...modulo,
    haOperacaoSensivel: operacaoSensivel.haOperacaoSensivel,
  };
}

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

describe("fila offline de produtos — leitura do localStorage bloqueada", () => {
  beforeEach(() => {
    armazenamento = new ArmazenamentoDeMentira();
    vi.stubGlobal("localStorage", armazenamento);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    Reflect.deleteProperty(navigator, "locks");
    vi.clearAllMocks();
    toastMock.loading.mockReturnValue("toast-prod-sync");
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("com localStorage.getItem lançando SecurityError, não rejeita e devolve false", async () => {
    const { _syncOfflineUpdatesParaTeste, haOperacaoSensivel } =
      await carregarModulo();
    const erro = new DOMException(
      "The operation is insecure.",
      "SecurityError",
    );
    const getItemSpy = vi
      .spyOn(armazenamento, "getItem")
      .mockImplementation(() => {
        throw erro;
      });

    const resultado = await _syncOfflineUpdatesParaTeste(DONO);

    expect(resultado).toBe(false);
    expect(toastMock.loading).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
    expect(toastMock.dismiss).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(haOperacaoSensivel()).toBe(false);
    expect(console.error).toHaveBeenCalledWith(
      "[Offline Sync] Error parsing offline updates queue:",
      erro,
    );

    // A trava do módulo foi solta após a falha e uma chamada seguinte funciona.
    getItemSpy.mockRestore();
    expect(await _syncOfflineUpdatesParaTeste(DONO)).toBe(false);
  });

  it("no efeito online do useProducts, localStorage.getItem lançando não gera unhandledRejection", async () => {
    const { useProducts } = await carregarModulo();
    const rejeicoes: unknown[] = [];
    const ouvirRejeicao = (motivo: unknown) => {
      rejeicoes.push(motivo);
    };
    process.on("unhandledRejection", ouvirRejeicao);
    vi.spyOn(armazenamento, "getItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    });

    function Sonda() {
      useProducts({ autoFetch: false });
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const raiz: Root = createRoot(host);
    try {
      await act(async () => {
        raiz.render(<Sonda />);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      await act(async () => {
        await proximoCicloReal();
        await proximoCicloReal();
      });

      expect(rejeicoes).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvirRejeicao);
      act(() => raiz.unmount());
      host.remove();
    }
  });
});
