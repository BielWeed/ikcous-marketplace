// @vitest-environment jsdom
//
// Quando o cofre local (IndexedDB) falha ao abrir, `DataVault.init()` tenta de
// novo com esperas crescentes (~1,75 s) antes de rejeitar; o `catch` de
// `loadFromVault` ainda tenta abrir o cofre mais uma vez para limpar as stores
// (~3,5 s no total). Se a rede já entregou o catálogo nesse meio-tempo, o
// `catch` NÃO pode religar `loadingProducts` para `true` — senão a busca fica
// presa em "Carregando busca…" para sempre, sem ninguém para desligar depois.
//
// Render real do StoreProvider (mesmo molde de
// store-context-catalogo-com-rede-falhando-avisa.test.tsx).
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false, loading: false, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

const estado = vi.hoisted(() => ({
  atrasoDoCofreMs: 1_750,
  rejeicoesInit: 0,
  respostaProdutos: {
    data: [] as unknown[],
    error: null as unknown,
  },
  proximaProdutos: null as Promise<unknown> | null,
  proximaConfig: null as Promise<unknown> | null,
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockImplementation(
      () =>
        new Promise((_, reject) => {
          setTimeout(() => {
            estado.rejeicoesInit += 1;
            reject(
              new DOMException("IndexedDB indisponível", "InvalidStateError"),
            );
          }, estado.atrasoDoCofreMs);
        }),
    ),
  },
}));

vi.mock("@/lib/realtimeSyncEngine", () => ({
  RealtimeSyncEngine: {
    start: vi.fn(() => () => {}),
    onSync: vi.fn(() => () => {}),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));

function construtorEncadeavel(resultado: () => unknown): unknown {
  const alvo: any = () => construtorEncadeavel(resultado);
  return new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "then") {
        return (
          resolve: (v: unknown) => void,
          rejeitar: (e: unknown) => void,
        ) => Promise.resolve(resultado()).then(resolve, rejeitar);
      }
      return () => construtorEncadeavel(resultado);
    },
    apply() {
      return construtorEncadeavel(resultado);
    },
  });
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "vw_produtos_public") {
        return construtorEncadeavel(() => {
          if (estado.proximaProdutos) {
            const lenta = estado.proximaProdutos;
            estado.proximaProdutos = null;
            return lenta;
          }
          return estado.respostaProdutos;
        });
      }
      if (tabela === "v_store_config") {
        return construtorEncadeavel(() => {
          if (estado.proximaConfig) {
            const lenta = estado.proximaConfig;
            estado.proximaConfig = null;
            return lenta;
          }
          return {
            data: null,
            error: { code: "PGRST116", message: "sem linha" },
          };
        });
      }
      return construtorEncadeavel(() => ({ data: [], error: null }));
    },
    rpc: () => construtorEncadeavel(() => ({ data: null, error: null })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Retrato = {
  products: { id: string }[];
  loadingProducts: boolean;
  isLoaded: boolean;
  catalogoErro: boolean;
};

function produtoDoBanco(id: string) {
  return {
    id,
    nome: `Produto ${id}`,
    preco_venda: 25,
    estoque: 4,
    data_cadastro: "2026-11-01T12:00:00.123456+00:00",
  };
}

describe("StoreContext — cofre que falha não religa o carregando", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let retrato: { atual: Retrato | null };

  function Espiao() {
    const { products, loadingProducts, isLoaded, catalogoErro } = useStore();
    useEffect(() => {
      retrato.atual = {
        products: products as { id: string }[],
        loadingProducts,
        isLoaded,
        catalogoErro,
      };
    });
    return null;
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function montar() {
    await act(async () => {
      raiz.render(
        <StoreProvider>
          <Espiao />
        </StoreProvider>,
      );
    });
    await avancar(50);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    estado.atrasoDoCofreMs = 1_750;
    estado.rejeicoesInit = 0;
    estado.respostaProdutos = {
      data: [produtoDoBanco("p1"), produtoDoBanco("p2")],
      error: null,
    };
    estado.proximaProdutos = null;
    estado.proximaConfig = null;
    retrato = { atual: null };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("rede entrega na hora e o cofre rejeita depois (~1,75 s + limpeza): loadingProducts segue falso e os produtos continuam na tela", async () => {
    await montar();

    // A rede já respondeu enquanto o cofre ainda tenta abrir.
    expect(retrato.atual?.loadingProducts).toBe(false);
    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(estado.rejeicoesInit).toBe(0);

    // Primeira rejeição (~1,75 s) dispara a tentativa de limpar o cofre no catch.
    await avancar(2_000);
    expect(estado.rejeicoesInit).toBeGreaterThanOrEqual(1);
    expect(retrato.atual?.loadingProducts).toBe(false);
    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p1", "p2"]);

    // Segunda rejeição (~3,5 s totais) conclui o catch de loadFromVault.
    await avancar(2_000);
    expect(estado.rejeicoesInit).toBeGreaterThanOrEqual(2);
    expect(retrato.atual?.loadingProducts).toBe(false);
    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(retrato.atual?.isLoaded).toBe(true);
    expect(retrato.atual?.catalogoErro).toBe(false);
  });

  it("rede mais lenta que a falha do cofre: libera o isLoaded, mantém carregando até a rede chegar e depois desliga", async () => {
    let entregarProdutos: (valor: unknown) => void = () => {};
    estado.proximaProdutos = new Promise((resolve) => {
      entregarProdutos = resolve;
    });
    estado.proximaConfig = new Promise(() => {});

    await montar();
    expect(retrato.atual?.loadingProducts).toBe(true);
    expect(retrato.atual?.isLoaded).toBe(false);

    // Cofre falha por completo (~3,5 s): o fallback libera isLoaded, mas o
    // catálogo continua carregando porque a rede ainda não respondeu.
    await avancar(4_000);
    expect(estado.rejeicoesInit).toBeGreaterThanOrEqual(2);
    expect(retrato.atual?.isLoaded).toBe(true);
    expect(retrato.atual?.loadingProducts).toBe(true);

    // Rede entrega depois: catálogo aparece e loadingProducts desliga.
    await act(async () => {
      entregarProdutos({ data: [produtoDoBanco("p3")], error: null });
    });
    await avancar(50);

    expect(retrato.atual?.loadingProducts).toBe(false);
    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p3"]);
  });

  it("desmontar antes de o cofre terminar de falhar não deixa atualização tardia quebrar", async () => {
    estado.proximaConfig = new Promise(() => {});
    await montar();
    expect(retrato.atual?.isLoaded).toBe(false);

    act(() => {
      raiz.unmount();
    });
    // Recria a raiz para o afterEach não desmontar a mesma duas vezes.
    raiz = createRoot(hospedeiro);

    await expect(avancar(5_000)).resolves.toBeUndefined();
    expect(estado.rejeicoesInit).toBeGreaterThanOrEqual(2);
    expect(retrato.atual?.isLoaded).toBe(false);
  });
});
