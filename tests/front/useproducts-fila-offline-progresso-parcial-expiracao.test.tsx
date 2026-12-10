// @vitest-environment jsdom
//
// Defeito 1 (produtos): quando a trava de 2 min expira no meio de uma passada
// longa, os itens já gravados no banco (inclusive `stock`/`sold`) não podem
// ficar abandonados na fila com `baseUpdatedAt` antiga — na passada seguinte
// isso gerava falso conflito "NÃO foi aplicada" sobre uma edição já aplicada.
import {
  CHAVE_BASE_DA_FILA_DE_PRODUTOS,
  chaveDoUsuario,
} from "@/lib/fila-offline-por-usuario";
import { PRAZO_DA_TRAVA_DA_FILA_MS } from "@/lib/trava-entre-abas";
import type { Product } from "@/types";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "2026-12-02T10:00:00.123456+00:00";
const DONO = "lojista-1";
const CHAVE = chaveDoUsuario(CHAVE_BASE_DA_FILA_DE_PRODUTOS, DONO);

const mock = vi.hoisted(() => ({
  atrasoSessaoMs: 0,
  atrasoUpdateMs: 0,
  atrasoLeituraConflitoMs: 0,
  versoes: new Map<string, string>(),
  linhas: new Map<string, Record<string, unknown>>(),
  forcarVersaoAndadaIds: new Set<string>(),
  idsGravados: [] as string[],
  contadorVersao: 0,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: DONO }, isAdmin: true }),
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
      getSession: vi.fn(async () => {
        if (mock.atrasoSessaoMs > 0) {
          const atraso = mock.atrasoSessaoMs;
          await new Promise<void>((resolve) => setTimeout(resolve, atraso));
        }
        return { data: { session: { user: { id: DONO } } }, error: null };
      }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe: () => {} } },
      }),
    },
    from: () => ({
      select: () => {
        const filtros = new Map<string, unknown>();
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          is: () => consulta,
          maybeSingle: () => {
            const id = String(filtros.get("id"));
            const linha = mock.linhas.get(id);
            const resposta = {
              data: linha
                ? { ...linha, ultima_atualizacao: mock.versoes.get(id) }
                : null,
              error: null,
            };
            if (mock.atrasoLeituraConflitoMs > 0) {
              const atraso = mock.atrasoLeituraConflitoMs;
              return new Promise((resolve) =>
                setTimeout(() => resolve(resposta), atraso),
              );
            }
            return Promise.resolve(resposta);
          },
        };
        return consulta;
      },
      update: (payload: Record<string, unknown>) => {
        const filtros = new Map<string, unknown>();
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          is: () => consulta,
          select: () => {
            const id = String(filtros.get("id"));
            const versaoPedida = filtros.get("ultima_atualizacao");
            const executar = () => {
              if (mock.forcarVersaoAndadaIds.has(id) && versaoPedida === BASE) {
                mock.versoes.set(id, "2026-12-02T10:02:00.000000+00:00");
                return { data: [], error: null };
              }
              if (versaoPedida !== mock.versoes.get(id)) {
                return { data: [], error: null };
              }
              mock.contadorVersao += 1;
              const novaVersao = `2026-12-02T10:05:0${mock.contadorVersao}.000000+00:00`;
              mock.versoes.set(id, novaVersao);
              const linha = mock.linhas.get(id);
              if (linha) Object.assign(linha, payload);
              mock.idsGravados.push(id);
              return {
                data: [{ id, ultima_atualizacao: novaVersao }],
                error: null,
              };
            };
            if (mock.atrasoUpdateMs > 0) {
              const atraso = mock.atrasoUpdateMs;
              return new Promise((resolve) =>
                setTimeout(() => resolve(executar()), atraso),
              );
            }
            return Promise.resolve(executar());
          },
        };
        return consulta;
      },
    }),
  },
}));

function linhaBanco(id: string, estoque: number, preco: number) {
  return {
    id,
    nome: `Produto ${id}`,
    descricao: "Descrição",
    preco_venda: preco,
    custo: 10,
    preco_original: null,
    estoque,
    sold: 0,
    categoria: "Casa",
    ativo: true,
    deleted_at: null,
  };
}

function itemProduto(
  id: string,
  updates: Partial<Product>,
  baseCampos: Partial<Product>,
) {
  return {
    id,
    productName: `Produto ${id}`,
    updates,
    baseCampos,
    timestamp: Date.now(),
    baseUpdatedAt: BASE,
  };
}

async function carregarSync() {
  vi.resetModules();
  const modulo = await import("@/hooks/useProducts");
  return modulo._syncOfflineUpdatesParaTeste;
}

describe("fila offline de produtos — progresso parcial sobrevive à expiração da trava", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const armazenamento = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazenamento.get(chave) ?? null,
      setItem: (chave: string, valor: string) =>
        armazenamento.set(chave, valor),
      removeItem: (chave: string) => armazenamento.delete(chave),
      clear: () => armazenamento.clear(),
    });
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    Reflect.deleteProperty(navigator, "locks");
    mock.atrasoSessaoMs = 0;
    mock.atrasoUpdateMs = 0;
    mock.atrasoLeituraConflitoMs = 0;
    mock.versoes = new Map([
      ["p-estoque", BASE],
      ["p-preco", BASE],
      ["p-lento", BASE],
    ]);
    mock.linhas = new Map([
      ["p-estoque", linhaBanco("p-estoque", 8, 30)],
      ["p-preco", linhaBanco("p-preco", 10, 30)],
      ["p-lento", linhaBanco("p-lento", 10, 30)],
    ]);
    mock.forcarVersaoAndadaIds = new Set();
    mock.idsGravados = [];
    mock.contadorVersao = 0;
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("produto de estoque gravado antes da trava vencer no item seguinte não vira falso conflito na passada seguinte", async () => {
    const sync = await carregarSync();
    const itens = [
      itemProduto("p-estoque", { stock: 5 }, { stock: 8 }),
      itemProduto("p-preco", { price: 35 }, { price: 30 }),
      itemProduto("p-lento", { price: 42 }, { price: 30 }),
    ];
    localStorage.setItem(CHAVE, JSON.stringify(itens));

    // p-estoque (sessão 14 s + update 19 s = 33 s),
    // p-preco   (sessão 14 s + update 19 s = 33 s -> t = 66 s, restam 54 s >= 30 s),
    // p-lento   (versão andada: 14 s + 19 s + 14 s + 19 s = 66 s -> cruza 120 s em 132 s).
    mock.atrasoSessaoMs = 14_000;
    mock.atrasoUpdateMs = 19_000;
    mock.atrasoLeituraConflitoMs = 14_000;
    mock.forcarVersaoAndadaIds.add("p-lento");

    const primeiraPassada = sync(DONO);
    await vi.advanceTimersByTimeAsync(PRAZO_DA_TRAVA_DA_FILA_MS + 15_000);
    expect(await primeiraPassada).toBe(false);

    // Os dois primeiros já foram gravados e saíram da fila sob a trava ativa.
    expect(mock.linhas.get("p-estoque")?.estoque).toBe(5);
    expect(mock.linhas.get("p-preco")?.preco_venda).toBe(35);
    const restante = JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as {
      id: string;
    }[];
    expect(restante.map((i) => i.id)).toEqual(["p-lento"]);

    // Na passada seguinte (rede normalizada), só o pendente roda e ZERO falso
    // aviso "NÃO foi aplicada" aparece sobre o estoque já gravado.
    mock.atrasoSessaoMs = 0;
    mock.atrasoUpdateMs = 0;
    mock.atrasoLeituraConflitoMs = 0;
    mock.forcarVersaoAndadaIds.clear();
    vi.mocked(toast.warning).mockClear();

    expect(await sync(DONO)).toBe(true);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
  });
});
