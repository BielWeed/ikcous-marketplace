// @vitest-environment jsdom
//
// Lote 335 (item A): quando a 1ª página do catálogo falha e o motor de tempo
// real recupera o catálogo gravando no cofre (`useSyncListener(["products"])`),
// o StoreContext precisa desligar `catalogoErro` e confirmar
// `catalogoDaRedeAplicado` — espelhando o `fetchProducts` bem-sucedido. Sem
// isso, a busca sem resultado fica presa em "Não conseguimos atualizar a loja
// agora", a Home não grava a memória da visita e as recomendações do produto
// não se confirmam. Se o cofre vier vazio, o erro NÃO pode ser desligado.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";
import type { Product } from "@/types";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false, loading: false, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

const rede = vi.hoisted(() => ({
  resposta: {
    data: null as unknown,
    error: null as unknown,
  },
  // Fila opcional de respostas por consulta (para simular 1ª página OK + 2ª com falha).
  filaDeRespostas: [] as Array<{ data: unknown; error: unknown }>,
  consultas: [] as number[],
  // Conteúdo do cofre IndexedDB (lido em `loadFromVault` e no `useSyncListener`).
  cofre: [] as Product[],
  // Callbacks registrados via `RealtimeSyncEngine.onSync`.
  ouvintes: [] as Array<(evento: unknown) => void>,
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockImplementation(async () => ({
      getById: vi.fn().mockResolvedValue(null),
      getAll: vi.fn().mockImplementation(async () => rede.cofre),
      getAllOrThrow: vi.fn().mockImplementation(async () => rede.cofre),
      put: vi.fn().mockResolvedValue(undefined),
      replaceAll: vi.fn().mockResolvedValue(undefined),
      setLastSync: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    })),
  },
}));

vi.mock("@/lib/realtimeSyncEngine", () => ({
  RealtimeSyncEngine: {
    start: vi.fn(() => () => {}),
    onSync: vi.fn((cb: (evento: unknown) => void) => {
      rede.ouvintes.push(cb);
      return () => {};
    }),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));

function construtorEncadeavel(resultado: () => unknown) {
  const alvo: any = () => construtorEncadeavel(resultado);
  return new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => resolve(resultado());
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
          rede.consultas.push(Date.now());
          const proxima = rede.filaDeRespostas.shift();
          return proxima ?? rede.resposta;
        });
      }
      return construtorEncadeavel(() => ({ data: [], error: null }));
    },
    rpc: () => construtorEncadeavel(() => ({ data: null, error: null })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FALHA_DE_REDE = {
  message: "TypeError: Failed to fetch",
  details: "",
  hint: "",
  code: "",
};

const POR_PAGINA = 200;

function produtoDoCofre(id: string): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 25,
    images: [],
    category: "Geral",
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function linhaDoBanco(n: number) {
  const id = `p${String(n).padStart(4, "0")}`;
  return {
    id,
    nome: `Produto ${id}`,
    preco_venda: 20,
    estoque: 5,
    ativo: true,
    data_cadastro: new Date(Date.UTC(2026, 0, 1) - n * 60_000).toISOString(),
    product_variants: [],
  };
}

type Retrato = {
  products: Product[];
  catalogoErro: boolean;
  catalogoParcial: boolean | undefined;
  catalogoDaRedeAplicado: boolean;
};

describe("StoreContext — ouvinte de tempo real limpa erro e confirma rede", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let retrato: { atual: Retrato | null };

  function Espiao() {
    const { products, catalogoErro, catalogoParcial, catalogoDaRedeAplicado } =
      useStore();
    useEffect(() => {
      retrato.atual = {
        products,
        catalogoErro,
        catalogoParcial,
        catalogoDaRedeAplicado,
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

  async function dispararSyncDeProdutos() {
    await act(async () => {
      for (const ouvir of rede.ouvintes) {
        ouvir({
          table: "produtos",
          store: "products",
          eventType: "UPDATE",
        });
      }
    });
    await avancar(50);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    rede.resposta = { data: null, error: FALHA_DE_REDE };
    rede.filaDeRespostas = [];
    rede.consultas = [];
    rede.cofre = [];
    rede.ouvintes = [];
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("1ª página falha e motor grava produtos no cofre: desliga catalogoErro, confirma catalogoDaRedeAplicado e para novas tentativas", async () => {
    await montar();

    expect(retrato.atual?.products).toEqual([]);
    expect(retrato.atual?.catalogoErro).toBe(true);
    expect(retrato.atual?.catalogoDaRedeAplicado).toBe(false);
    expect(rede.ouvintes.length).toBeGreaterThan(0);

    rede.cofre = [produtoDoCofre("p1"), produtoDoCofre("p2")];
    await dispararSyncDeProdutos();

    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(retrato.atual?.catalogoErro).toBe(false);
    expect(retrato.atual?.catalogoDaRedeAplicado).toBe(true);

    // O catálogo já chegou pelo motor: o temporizador de retry foi cancelado.
    const consultasAntes = rede.consultas.length;
    await avancar(10 * 60_000);
    expect(rede.consultas.length).toBe(consultasAntes);
  });

  it("ouvinte dispara com lista vazia no cofre: NÃO desliga catalogoErro nem confirma catalogoDaRedeAplicado", async () => {
    await montar();

    expect(retrato.atual?.catalogoErro).toBe(true);
    expect(retrato.atual?.catalogoDaRedeAplicado).toBe(false);

    rede.cofre = [];
    await dispararSyncDeProdutos();

    expect(retrato.atual?.products).toEqual([]);
    expect(retrato.atual?.catalogoErro).toBe(true);
    expect(retrato.atual?.catalogoDaRedeAplicado).toBe(false);
  });

  it("catálogo parcial (2ª página falhou) recuperado pelo motor: desliga catalogoParcial e catalogoErro e confirma catalogoDaRedeAplicado", async () => {
    rede.filaDeRespostas = [
      {
        data: Array.from({ length: POR_PAGINA }, (_, i) => linhaDoBanco(i + 1)),
        error: null,
      },
      { data: null, error: FALHA_DE_REDE },
    ];
    await montar();

    expect(retrato.atual?.products).toHaveLength(POR_PAGINA);
    expect(retrato.atual?.catalogoParcial).toBe(true);
    expect(retrato.atual?.catalogoErro).toBe(true);
    expect(retrato.atual?.catalogoDaRedeAplicado).toBe(false);

    rede.cofre = Array.from({ length: POR_PAGINA + 10 }, (_, i) =>
      produtoDoCofre(`p${i + 1}`),
    );
    await dispararSyncDeProdutos();

    expect(retrato.atual?.products).toHaveLength(POR_PAGINA + 10);
    expect(retrato.atual?.catalogoParcial).toBe(false);
    expect(retrato.atual?.catalogoErro).toBe(false);
    expect(retrato.atual?.catalogoDaRedeAplicado).toBe(true);
  });
});
