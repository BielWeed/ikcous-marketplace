// @vitest-environment jsdom
//
// A busca inicial do catálogo falhou (`catalogoErro = true`), e depois o
// sincronizador em tempo real entrega os produtos no cofre (`onSync` para
// `products`): `catalogoErro` precisa voltar a `false` (mesmo padrão de
// `configIndisponivel` no ouvinte de `store_config`), senão uma busca sem
// resultado continua exibindo "Não conseguimos atualizar a loja" em vez de
// "Nenhum produto".
import { StoreProvider, useStore } from "@/contexts/StoreContext";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PRODUTO_1 = "44444444-4444-4444-8444-444444444444";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false, loading: false, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

const rede = vi.hoisted(() => ({
  produtosResposta: { data: null as unknown, error: null as unknown },
  consultasProdutos: 0,
  produtosNoCofre: [] as Array<{ id: string; name: string }>,
  ouvintes: [] as Array<(evento: unknown) => void>,
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn<() => Promise<unknown>>().mockImplementation(async () => ({
      getById: vi.fn<() => Promise<null>>().mockResolvedValue(null),
      getAll: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
      getAllOrThrow: vi
        .fn<() => Promise<unknown[]>>()
        .mockImplementation(async () => rede.produtosNoCofre),
      put: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      replaceAll: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      setLastSync: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      clear: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    })),
  },
}));

vi.mock("@/lib/realtimeSyncEngine", () => ({
  RealtimeSyncEngine: {
    start: vi.fn<() => () => void>(() => () => {}),
    onSync: vi.fn<(cb: (evento: unknown) => void) => () => void>((cb) => {
      rede.ouvintes.push(cb);
      return () => {};
    }),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
    info: vi.fn<() => void>(),
    loading: vi.fn<() => void>(),
  },
}));

function construtorEncadeavel(resultado: () => unknown): unknown {
  const alvo = (): unknown => construtorEncadeavel(resultado);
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
          rede.consultasProdutos += 1;
          return rede.produtosResposta;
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

type Retrato = {
  produtos: Array<{ id: string }>;
  catalogoErro: boolean;
};

describe("StoreContext — catalogoErro limpa no sync de produtos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let retrato: { atual: Retrato | null };

  function Espiao() {
    const { products, catalogoErro } = useStore();
    useEffect(() => {
      retrato.atual = {
        produtos: products as Array<{ id: string }>,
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
    rede.produtosResposta = { data: null, error: FALHA_DE_REDE };
    rede.consultasProdutos = 0;
    rede.produtosNoCofre = [];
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

  it("sync entrega produtos após falha: limpa catalogoErro", async () => {
    await montar();
    expect(retrato.atual?.catalogoErro).toBe(true);
    expect(retrato.atual?.produtos).toEqual([]);
    expect(rede.ouvintes.length).toBeGreaterThan(0);

    rede.produtosNoCofre = [{ id: PRODUTO_1, name: "Camiseta" }];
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

    expect(retrato.atual?.produtos.map((p) => p.id)).toEqual([PRODUTO_1]);
    expect(retrato.atual?.catalogoErro).toBe(false);

    const consultasAntes = rede.consultasProdutos;
    await avancar(10 * 60_000);
    expect(rede.consultasProdutos).toBe(consultasAntes);
  });

  it("sync com cofre vazio não limpa catalogoErro após falha", async () => {
    await montar();
    expect(retrato.atual?.catalogoErro).toBe(true);

    rede.produtosNoCofre = [];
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

    expect(retrato.atual?.produtos).toEqual([]);
    expect(retrato.atual?.catalogoErro).toBe(true);
  });
});
