// @vitest-environment jsdom
//
// Blindagem L14 da fila offline de produtos (`src/hooks/useProducts.ts`):
// 1. `aguardarComPrazo` em `sessaoAindaEhDoDono` (:596), UPDATE principal
//    (:667), releitura de conflito em `vw_produtos_admin` (:375) e UPDATE de
//    resolução em `produtos` (:420).
// 2. `estaAtiva()` impedindo escrita no storage, novas consultas e toasts após
//    `PRAZO_DA_TRAVA_DA_FILA_MS` (120 s).
// 3. Mescla final (:763-789) filtrando `remainingQueue` e `naoTentados` por
//    itens ainda presentes em `filaFresca` quando legível (fila esvaziada não
//    ressuscita, JSON corrompido segue preservando).
// 4. `updateProduct` offline (:2312-2366) valida/grava `localStorage` ANTES da
//    mutação otimista e retorna `undefined` com `toast.error` no `catch`, sem
//    fallthrough para o caminho online.
import { paradasPelaRede } from "@/lib/religar-fila-offline";
import { PRAZO_DA_TRAVA_DA_FILA_MS } from "@/lib/trava-entre-abas";
import type { Product } from "@/types";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "2026-12-02T10:00:00.123456+00:00";
const VERSAO_NOVA = "2026-12-02T10:05:00.654321+00:00";
const DONO = "lojista-1";
const CHAVE = `products_offline_updates_queue:${DONO}`;

const mock = vi.hoisted(() => ({
  sessaoId: "lojista-1" as string | null,
  travarSessao: false,
  travarLeituraConflito: false,
  travarUpdatePrincipal: false,
  travarUpdateConflito: false,
  atrasoUpdateMs: 0,
  forcarVersaoAndada: false,
  erroUpdate: null as unknown,
  updatesProdutos: 0,
  updatesViewAdmin: 0,
  leiturasViewAdmin: 0,
  aoAtualizarProduto: null as null | ((id: string) => void),
  products: [] as Product[],
  falhaSetItem: null as Error | null,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: mock.products,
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
    rpc: () => ({
      abortSignal: async () => ({
        data: {
          data: [
            {
              id: "p1",
              nome: "Caneca",
              descricao: "Caneca de porcelana",
              preco_venda: 30,
              custo: 12,
              preco_original: null,
              estoque: 8,
              sold: 0,
              categoria: "Casa",
              ativo: true,
              deleted_at: null,
              created_at: BASE,
              ultima_atualizacao: BASE,
            },
          ],
          total_count: 1,
        },
        error: null,
      }),
    }),
    auth: {
      getSession: vi.fn(async () => {
        if (mock.travarSessao) return new Promise<never>(() => {});
        return {
          data: {
            session: mock.sessaoId ? { user: { id: mock.sessaoId } } : null,
          },
          error: null,
        };
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    from: (tabela: string) => ({
      select: () => {
        const consulta = {
          eq: () => consulta,
          is: () => consulta,
          maybeSingle: () => {
            if (tabela === "vw_produtos_admin") mock.leiturasViewAdmin += 1;
            if (mock.travarLeituraConflito) return new Promise<never>(() => {});
            return Promise.resolve({
              data: {
                id: "p1",
                nome: "Caneca",
                descricao: "Caneca de porcelana",
                preco_venda: 30,
                custo: 12,
                preco_original: null,
                estoque: 7,
                sold: 1,
                categoria: "Casa",
                ativo: true,
                deleted_at: null,
                ultima_atualizacao: VERSAO_NOVA,
              },
              error: null,
            });
          },
        };
        return consulta;
      },
      update: () => {
        const filtros = new Map<string, unknown>();
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          is: () => consulta,
          select: () => {
            if (tabela === "vw_produtos_admin") {
              mock.updatesViewAdmin += 1;
              return {
                single: async () => ({ data: null, error: null }),
                maybeSingle: async () => ({ data: null, error: null }),
              };
            }
            const id = String(filtros.get("id"));
            const versaoPedida = filtros.get("ultima_atualizacao");
            mock.updatesProdutos += 1;
            mock.aoAtualizarProduto?.(id);

            const ehConflito = versaoPedida === VERSAO_NOVA;
            if (!ehConflito && mock.travarUpdatePrincipal) {
              return new Promise<never>(() => {});
            }
            if (ehConflito && mock.travarUpdateConflito) {
              return new Promise<never>(() => {});
            }
            if (mock.atrasoUpdateMs > 0) {
              const atraso = mock.atrasoUpdateMs;
              return new Promise((resolve) => {
                setTimeout(() => {
                  resolve({
                    data: [{ id, ultima_atualizacao: VERSAO_NOVA }],
                    error: mock.erroUpdate,
                  });
                }, atraso);
              });
            }
            if (mock.erroUpdate) {
              return Promise.resolve({ data: null, error: mock.erroUpdate });
            }
            if (!ehConflito && mock.forcarVersaoAndada) {
              return Promise.resolve({ data: [], error: null });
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

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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

async function carregarModulo() {
  vi.resetModules();
  const [modulo, religador] = await Promise.all([
    import("@/hooks/useProducts"),
    import("@/lib/religar-fila-offline"),
  ]);
  return {
    ...modulo,
    paradasDaInstancia: religador.paradasPelaRede,
  };
}

describe("fila offline de produtos — prazos, expiração, mescla e erro no localStorage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const armazenamento = new Map<string, string>();
    mock.falhaSetItem = null;
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazenamento.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        if (mock.falhaSetItem) throw mock.falhaSetItem;
        armazenamento.set(chave, valor);
      },
      removeItem: (chave: string) => armazenamento.delete(chave),
      clear: () => armazenamento.clear(),
    });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    Reflect.deleteProperty(navigator, "locks");
    paradasPelaRede.clear();
    mock.sessaoId = DONO;
    mock.travarSessao = false;
    mock.travarLeituraConflito = false;
    mock.travarUpdatePrincipal = false;
    mock.travarUpdateConflito = false;
    mock.atrasoUpdateMs = 0;
    mock.forcarVersaoAndada = false;
    mock.erroUpdate = null;
    mock.updatesProdutos = 0;
    mock.updatesViewAdmin = 0;
    mock.leiturasViewAdmin = 0;
    mock.aoAtualizarProduto = null;
    mock.products = [
      {
        id: "p1",
        name: "Caneca",
        price: 30,
        stock: 8,
        description: "Caneca de porcelana",
        category: "Casa",
        images: [],
        sold: 0,
        isActive: true,
        isBestseller: false,
        freeShipping: false,
        createdAt: BASE,
        updatedAt: BASE,
      },
    ];
    vi.clearAllMocks();
  });

  afterEach(() => {
    paradasPelaRede.clear();
    localStorage.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sessaoAindaEhDoDono pendurada estoura prazo de 15 s, preserva a fila, marca parada por rede e libera a trava", async () => {
    const { _syncOfflineUpdatesParaTeste, paradasDaInstancia } =
      await carregarModulo();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.travarSessao = true;

    let concluida = false;
    const passada = _syncOfflineUpdatesParaTeste(DONO).then((r) => {
      concluida = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(14_999);
    expect(concluida).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await passada).toBe(false);
    expect(concluida).toBe(true);
    expect(mock.updatesProdutos).toBe(0);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
    expect(toast.dismiss).toHaveBeenCalledWith("toast-prod-sync");
    expect(paradasDaInstancia.has(CHAVE)).toBe(true);

    mock.travarSessao = false;
    expect(await _syncOfflineUpdatesParaTeste(DONO)).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("UPDATE principal pendurado estoura prazo de 20 s, mantém item na fila e libera próxima tentativa", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.travarUpdatePrincipal = true;

    let concluida = false;
    const passada = _syncOfflineUpdatesParaTeste(DONO).then((r) => {
      concluida = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(19_999);
    expect(concluida).toBe(false);
    expect(mock.updatesProdutos).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(await passada).toBe(false);
    expect(concluida).toBe(true);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
    expect(toast.error).toHaveBeenCalledTimes(1);

    mock.travarUpdatePrincipal = false;
    expect(await _syncOfflineUpdatesParaTeste(DONO)).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("releitura de conflito (vw_produtos_admin) pendurada estoura prazo de 15 s e devolve o item à fila", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.forcarVersaoAndada = true;
    mock.travarLeituraConflito = true;

    let concluida = false;
    const passada = _syncOfflineUpdatesParaTeste(DONO).then((r) => {
      concluida = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(14_999);
    expect(concluida).toBe(false);
    expect(mock.leiturasViewAdmin).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(await passada).toBe(false);
    expect(concluida).toBe(true);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("UPDATE de resolução de conflito (produtos) pendurado estoura prazo de 20 s e devolve o item à fila", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.forcarVersaoAndada = true;
    mock.travarUpdateConflito = true;

    let concluida = false;
    const passada = _syncOfflineUpdatesParaTeste(DONO).then((r) => {
      concluida = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(19_999);
    expect(concluida).toBe(false);
    expect(mock.updatesProdutos).toBe(2);

    await vi.advanceTimersByTimeAsync(1);
    expect(await passada).toBe(false);
    expect(concluida).toBe(true);
    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("estaAtiva() impede escrita no storage, novos envios e toasts depois de 120 s", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    // 8 itens × 18 s = 144 s (> 120 s), sem estourar o prazo de 20 s por item.
    const itens = Array.from({ length: 8 }, (_, i) =>
      itemProduto(`p-lento-${i}`),
    );
    localStorage.setItem(CHAVE, JSON.stringify(itens));
    mock.atrasoUpdateMs = 18_000;

    const passadaAntiga = _syncOfflineUpdatesParaTeste(DONO);
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS);

    // Nova passada assume com a fila substituída por um item rápido.
    mock.atrasoUpdateMs = 0;
    localStorage.setItem(CHAVE, JSON.stringify([itemProduto("p-rapido")]));
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.warning).mockClear();

    expect(await _syncOfflineUpdatesParaTeste(DONO)).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.success).toHaveBeenCalledTimes(1);

    // A antiga acorda depois do prazo: não envia mais, não mexe no storage,
    // nem emite toast de sucesso/erro/aviso.
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.warning).mockClear();
    const updatesAposNova = mock.updatesProdutos;

    await vi.advanceTimersByTimeAsync(25_000);
    expect(await passadaAntiga).toBe(false);
    expect(mock.updatesProdutos).toBe(updatesAposNova);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("mescla final: remainingQueue NÃO ressuscita item já removido de filaFresca legível", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.erroUpdate = { message: "Internal Server Error", code: "500" };
    mock.aoAtualizarProduto = () => {
      // Outra aba já sincronizou e removeu a fila.
      localStorage.removeItem(CHAVE);
    };

    await _syncOfflineUpdatesParaTeste(DONO);

    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("mescla final: naoTentados NÃO ressuscita item já removido de filaFresca legível após troca de sessão", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    const p1 = itemProduto("p1");
    const p2 = itemProduto("p2");
    localStorage.setItem(CHAVE, JSON.stringify([p1, p2]));
    mock.aoAtualizarProduto = (id) => {
      if (id === "p1") {
        // Outra aba já esvaziou a fila e a sessão trocou antes de p2.
        localStorage.removeItem(CHAVE);
        mock.sessaoId = "outro-admin";
      }
    };

    await _syncOfflineUpdatesParaTeste(DONO);

    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("mescla final: com JSON corrompido no storage, remainingQueue continua preservado", async () => {
    const { _syncOfflineUpdatesParaTeste } = await carregarModulo();
    const item = itemProduto("p1");
    localStorage.setItem(CHAVE, JSON.stringify([item]));
    mock.erroUpdate = { message: "Internal Server Error", code: "500" };
    mock.aoAtualizarProduto = () => {
      localStorage.setItem(CHAVE, "{corrompido");
    };

    await _syncOfflineUpdatesParaTeste(DONO);

    expect(JSON.parse(localStorage.getItem(CHAVE) ?? "null")).toEqual([item]);
  });

  describe("updateProduct offline — valida/grava localStorage antes do otimista e nunca cai no caminho online", () => {
    async function montarSondaPainel() {
      const { useProducts } = await carregarModulo();
      let api: ReturnType<typeof useProducts> | undefined;
      function Sonda() {
        const atual = useProducts({ autoFetch: false });
        useEffect(() => {
          api = atual;
        });
        return null;
      }
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      await act(async () => {
        root.render(<Sonda />);
      });
      // Carrega a lista do painel online para popular `localProducts` e `cachedAdminProducts`.
      await act(async () => {
        await api?.loadProducts(0, 10);
      });
      expect(api?.products.find((p) => p.id === "p1")?.price).toBe(30);
      return {
        api: () => api as ReturnType<typeof useProducts>,
        desmontar: () => {
          act(() => root.unmount());
          host.remove();
        },
      };
    }

    it("setItem lançando QuotaExceededError: retorna undefined, avisa com toast.error, não aplica otimista e não chama Supabase", async () => {
      const { api, desmontar } = await montarSondaPainel();
      try {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        mock.falhaSetItem = new DOMException(
          "Quota exceeded",
          "QuotaExceededError",
        );

        let retorno: unknown = "sentinela";
        await act(async () => {
          retorno = await api().updateProduct("p1", { price: 42 });
        });

        expect(retorno).toBeUndefined();
        expect(api().products.find((p) => p.id === "p1")?.price).toBe(30);
        expect(mock.updatesViewAdmin).toBe(0);
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(toast.info).not.toHaveBeenCalled();
      } finally {
        desmontar();
      }
    });

    it.each(["{json-quebrado", "{}", "null"])(
      "fila offline inválida no storage (%s): retorna undefined, avisa com toast.error, não aplica otimista e não chama Supabase",
      async (valorInvalido) => {
        const { api, desmontar } = await montarSondaPainel();
        try {
          vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
          localStorage.setItem(CHAVE, valorInvalido);

          let retorno: unknown = "sentinela";
          await act(async () => {
            retorno = await api().updateProduct("p1", { price: 42 });
          });

          expect(retorno).toBeUndefined();
          expect(api().products.find((p) => p.id === "p1")?.price).toBe(30);
          expect(mock.updatesViewAdmin).toBe(0);
          expect(toast.error).toHaveBeenCalledTimes(1);
          expect(toast.info).not.toHaveBeenCalled();
        } finally {
          desmontar();
        }
      },
    );
  });
});
