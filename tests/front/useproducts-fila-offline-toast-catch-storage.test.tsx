// @vitest-environment jsdom
//
// Paridade L14/Trem 15 (`src/hooks/useProducts.ts`, `sincronizarFilaDoUsuario`):
// 1. Se a persistência da fila final no `localStorage` (`setItem` ou
//    `removeItem`) lançar (ex.: `QuotaExceededError` / `SecurityError`) DEPOIS
//    de abrir `toast.loading`, o `catch (e)` não pode deixar o toast
//    "Sincronizando..." preso na tela.
// 2. Com `estaAtiva() === true`, substitui o loading por `toast.error(..., { id: toastId })`.
// 3. Com `estaAtiva() === false` (trava expirou antes de concluir a gravação),
//    dispensa o loading com `toast.dismiss(toastId)` e NUNCA exibe `toast.error`.
// 4. Quando o erro ocorre antes de `toast.loading` (ou `toastId === undefined`),
//    não chama `toast.error` nem `toast.dismiss(undefined)`.
import { PRAZO_DA_TRAVA_DA_FILA_MS } from "@/lib/trava-entre-abas";
import type { Product } from "@/types";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "2026-12-03T10:00:00.123456+00:00";
const VERSAO_NOVA = "2026-12-03T10:05:00.654321+00:00";
const DONO = "lojista-1";
const CHAVE = `products_offline_updates_queue:${DONO}`;

const mock = vi.hoisted(() => ({
  erroUpdate: null as unknown,
  aoSetItem: null as null | ((chave: string, valor: string) => void),
  aoRemoveItem: null as null | ((chave: string) => void),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "toast-prod-sync"),
    dismiss: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));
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
    from: () => ({
      update: () => {
        const filtros = new Map<string, unknown>();
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          is: () => consulta,
          select: () => {
            const id = String(filtros.get("id"));
            if (mock.erroUpdate) {
              return Promise.resolve({ data: null, error: mock.erroUpdate });
            }
            return Promise.resolve({
              data: [{ id, ultima_atualizacao: VERSAO_NOVA }],
              error: null,
            });
          },
        };
        return consulta;
      },
    }),
  },
}));

function itemProduto(id: string, updates: Partial<Product> = { price: 35 }) {
  return {
    id,
    productName: "Caneca",
    updates,
    baseCampos: { price: 30 },
    timestamp: Date.now(),
    baseUpdatedAt: BASE,
  };
}

async function carregarSync() {
  vi.resetModules();
  const modulo = await import("@/hooks/useProducts");
  return modulo._syncOfflineUpdatesParaTeste;
}

describe("fila offline de produtos — toast de carregamento não fica preso no catch do storage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const armazenamento = new Map<string, string>();
    mock.erroUpdate = null;
    mock.aoSetItem = null;
    mock.aoRemoveItem = null;
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazenamento.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        mock.aoSetItem?.(chave, valor);
        armazenamento.set(chave, valor);
      },
      removeItem: (chave: string) => {
        mock.aoRemoveItem?.(chave);
        armazenamento.delete(chave);
      },
      clear: () => armazenamento.clear(),
    });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    Reflect.deleteProperty(navigator, "locks");
    vi.clearAllMocks();
    vi.mocked(toast.loading).mockReturnValue("toast-prod-sync");
  });

  afterEach(() => {
    localStorage.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("setItem lançando QuotaExceededError com estaAtiva() === true substitui o toast de loading por toast.error no mesmo id", async () => {
    const sync = await carregarSync();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    // Falha transitória no servidor deixa `filaFinal.length > 0`, forçando `localStorage.setItem`.
    mock.erroUpdate = { message: "Service Unavailable", code: "503" };
    mock.aoSetItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };

    const resultado = await sync(DONO);

    expect(resultado).toBe(false);
    expect(toast.loading).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), {
      id: "toast-prod-sync",
    });
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("removeItem lançando SecurityError ao limpar fila vazia com estaAtiva() === true substitui o loading por toast.error no mesmo id", async () => {
    const sync = await carregarSync();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.aoRemoveItem = () => {
      throw new DOMException("Storage bloqueado", "SecurityError");
    };

    const resultado = await sync(DONO);

    expect(resultado).toBe(false);
    expect(toast.loading).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), {
      id: "toast-prod-sync",
    });
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("setItem lançando QuotaExceededError depois de a trava expirar (!estaAtiva()) chama apenas toast.dismiss(toastId) e NUNCA toast.error", async () => {
    const sync = await carregarSync();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.erroUpdate = { message: "Service Unavailable", code: "503" };
    mock.aoSetItem = () => {
      // Simula a trava expirando antes do tratamento no catch (passou dos 120 s).
      vi.setSystemTime(Date.now() + PRAZO_DA_TRAVA_DA_FILA_MS + 1);
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };

    const resultado = await sync(DONO);

    expect(resultado).toBe(false);
    expect(toast.loading).toHaveBeenCalledTimes(1);
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith("toast-prod-sync");
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("erro antes de abrir toast.loading (JSON corrompido) não chama toast.error nem toast.dismiss", async () => {
    const sync = await carregarSync();
    localStorage.setItem(CHAVE, "{json-invalido");

    const resultado = await sync(DONO);

    expect(resultado).toBe(false);
    expect(toast.loading).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it("se toast.loading devolver undefined, o catch não chama toast.error nem toast.dismiss(undefined)", async () => {
    const sync = await carregarSync();
    vi.mocked(toast.loading).mockReturnValue(undefined as unknown as string);
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.erroUpdate = { message: "Service Unavailable", code: "503" };
    mock.aoSetItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };

    const resultado = await sync(DONO);

    expect(resultado).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.dismiss).not.toHaveBeenCalled();
  });
});
