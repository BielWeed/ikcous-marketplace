// @vitest-environment jsdom
//
// PRIMEIRA visita com a rede falhando: a consulta do catálogo falhava, o
// contexto só escrevia no console, desligava o "carregando" e deixava a lista
// vazia -- a vitrine dizia "Nenhum produto agora" como se a loja não vendesse
// nada. O conserto acrescenta ao contexto `catalogoErro` (a falha NÃO é mais
// invisível), faz até 3 novas tentativas automáticas com espera crescente
// (nunca laço infinito). Quem já tem cópia salva no aparelho continua vendo os
// produtos e, sem resposta do servidor, ganha UMA releitura moderada (12/12/2026).
//
// Render de verdade do StoreProvider (react-dom/client + jsdom), mesmo padrão
// de store-context-vitrine-nao-declara-sucesso-sem-conferir.test.tsx: dublê de
// contexto não prova o que o provider faz com a resposta da rede.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";

vi.mock("@/hooks/useAuth", () => ({
  // Cliente comum (não lojista): é o caminho da primeira visita pelo link.
  useAuth: () => ({ isAdmin: false, loading: false, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

const rede = vi.hoisted(() => ({
  // O que a consulta pública de produtos devolve agora (mutado por teste).
  resposta: {
    data: null as unknown,
    error: null as unknown,
  },
  // Quando (relógio do teste) cada consulta pública de produtos foi feita.
  consultas: [] as number[],
  // Resposta que SÓ chega quando o teste mandar (uma consulta lenta): vale
  // para a próxima consulta pública e é consumida por ela.
  proxima: null as Promise<unknown> | null,
  // Cópia salva no aparelho (IndexedDB) -- o que o cliente que já visitou vê.
  copiaSalva: [] as unknown[],
  // Cofre lento: a cópia só chega depois deste tempo (0 = na hora).
  atrasoDaCopiaMs: 0,
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockImplementation(async () => ({
      getById: vi.fn().mockResolvedValue(null),
      getAll: vi.fn().mockImplementation(async () => {
        if (rede.atrasoDaCopiaMs > 0) {
          await new Promise((r) => setTimeout(r, rede.atrasoDaCopiaMs));
        }
        return rede.copiaSalva;
      }),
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
    onSync: vi.fn(() => () => {}),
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
          if (rede.proxima) {
            const lenta = rede.proxima;
            rede.proxima = null;
            return lenta;
          }
          return rede.resposta;
        });
      }
      return construtorEncadeavel(() => ({ data: [], error: null }));
    },
    rpc: () => construtorEncadeavel(() => ({ data: null, error: null })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// O que a vitrine lê do contexto -- `catalogoErro` é o campo NOVO.
type Retrato = {
  products: { id: string }[];
  loadingProducts: boolean;
  catalogoErro: boolean | undefined;
  fetchProducts: () => Promise<void>;
  relerProduto: (id: string) => Promise<void>;
  produtoReleituraErro: string | null | undefined;
};

const FALHA_DE_REDE = {
  message: "TypeError: Failed to fetch",
  details: "",
  hint: "",
  code: "",
};

function produtoDoBanco(id: string) {
  return { id, nome: `Produto ${id}`, preco_venda: 10, estoque: 5 };
}

describe("StoreContext — rede falhando na consulta do catálogo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let retrato: { atual: Retrato | null };

  function Espiao() {
    const { products, loadingProducts, fetchProducts, ...resto } = useStore();
    const catalogoErro = (resto as { catalogoErro?: boolean }).catalogoErro;
    useEffect(() => {
      retrato.atual = {
        products: products as { id: string }[],
        loadingProducts,
        catalogoErro,
        fetchProducts,
        relerProduto: resto.relerProduto,
        produtoReleituraErro: resto.produtoReleituraErro,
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
    // deixa o efeito de montagem e as promessas do cofre assentarem
    await avancar(50);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    rede.resposta = { data: null, error: FALHA_DE_REDE };
    rede.consultas = [];
    rede.proxima = null;
    rede.copiaSalva = [];
    rede.atrasoDaCopiaMs = 0;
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

  it("primeira visita sem rede: o contexto AVISA a falha em vez de parecer loja vazia", async () => {
    await montar();

    expect(retrato.atual?.products).toEqual([]);
    expect(retrato.atual?.loadingProducts).toBe(false);
    expect(retrato.atual?.catalogoErro).toBe(true);
  });

  it("loja realmente sem produtos (consulta ok, lista vazia) NÃO é erro", async () => {
    rede.resposta = { data: [], error: null };
    await montar();

    expect(retrato.atual?.products).toEqual([]);
    expect(retrato.atual?.catalogoErro).toBe(false);
  });

  it("a rede volta na nova tentativa automática: a loja aparece e o aviso some", async () => {
    await montar();
    expect(retrato.atual?.catalogoErro).toBe(true);

    rede.resposta = { data: [produtoDoBanco("p1")], error: null };
    await avancar(10_000);

    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p1"]);
    expect(retrato.atual?.catalogoErro).toBe(false);
  });

  it("rede que NÃO volta: no máximo 3 novas tentativas, com espera crescente, e para", async () => {
    await montar();
    await avancar(10 * 60_000);

    // 1 consulta inicial + no máximo 3 automáticas -- nunca laço infinito.
    expect(rede.consultas.length).toBe(4);
    const anteriores = rede.consultas.slice(0, -1);
    const esperas = rede.consultas
      .slice(1)
      .map((t, i) => t - Number(anteriores.at(i)));
    expect(esperas[1]).toBeGreaterThan(esperas[0] as number);
    expect(esperas[2]).toBeGreaterThan(esperas[1] as number);
    // passou muito tempo e continua sem consultar de novo
    await avancar(10 * 60_000);
    expect(rede.consultas.length).toBe(4);
    expect(retrato.atual?.catalogoErro).toBe(true);
  });

  it("toque manual em 'Tentar de novo' consulta na hora e ganha novo fôlego depois do teto", async () => {
    await montar();
    await avancar(10 * 60_000);
    expect(rede.consultas.length).toBe(4);

    rede.resposta = { data: [produtoDoBanco("p2")], error: null };
    await act(async () => {
      await retrato.atual?.fetchProducts();
    });
    await avancar(50);

    expect(rede.consultas.length).toBe(5);
    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p2"]);
    expect(retrato.atual?.catalogoErro).toBe(false);
  });

  it("toque manual que falha de novo devolve o fôlego: mais 3 tentativas automáticas, e para", async () => {
    await montar();
    await avancar(10 * 60_000);
    expect(rede.consultas.length).toBe(4);

    await act(async () => {
      await retrato.atual?.fetchProducts();
    });
    await avancar(10 * 60_000);

    // 4 + 1 manual + 3 automáticas -- e nada além disso
    expect(rede.consultas.length).toBe(8);
    expect(retrato.atual?.catalogoErro).toBe(true);
  });

  it("falha ATRASADA de uma consulta velha não acende o aviso por cima de uma que já deu certo", async () => {
    await montar();

    let falharDepois: () => void = () => {};
    rede.proxima = new Promise((resolve) => {
      falharDepois = () => resolve({ data: null, error: FALHA_DE_REDE });
    });
    const velha = retrato.atual?.fetchProducts();

    rede.resposta = { data: [produtoDoBanco("p1")], error: null };
    await act(async () => {
      await retrato.atual?.fetchProducts();
    });
    expect(retrato.atual?.catalogoErro).toBe(false);

    await act(async () => {
      falharDepois();
      await velha;
    });
    await avancar(10 * 60_000);

    expect(retrato.atual?.products.map((p) => p.id)).toEqual(["p1"]);
    expect(retrato.atual?.catalogoErro).toBe(false);
    // 1 (montagem) + 2 (velha e nova); a velha não agenda tentativa nenhuma
    expect(rede.consultas.length).toBe(3);
  });

  it.each([false, true])(
    "sucesso antigo (vazio: %s) não substitui o catálogo mais recente",
    async (vazio) => {
      rede.resposta = { data: [], error: null };
      await montar();
      let responder: (valor: unknown) => void = () => {};
      rede.proxima = new Promise((resolve) => {
        responder = resolve;
      });
      const antiga = retrato.atual?.fetchProducts();
      rede.resposta = {
        data: [{ ...produtoDoBanco("p1"), preco_venda: 30, estoque: 9 }],
        error: null,
      };
      await act(async () => {
        await retrato.atual?.fetchProducts();
      });
      await act(async () => {
        responder({
          data: vazio ? [] : [produtoDoBanco("p1")],
          error: null,
        });
        await antiga;
      });
      expect(retrato.atual?.products).toMatchObject([
        { id: "p1", price: 30, stock: 9 },
      ]);
      expect(retrato.atual?.catalogoErro).toBe(false);
    },
  );

  describe("cópia do aparelho e servidor sem responder", () => {
    // Conecta e nunca responde: só o prazo da página (25 s) encerra.
    const PENDURADO = new Promise<never>(() => {}) as never;
    const copia = [{ id: "velho", name: "Produto salvo" }];

    beforeEach(() => {
      rede.copiaSalva = copia;
      rede.resposta = PENDURADO;
    });

    const ids = () => retrato.atual?.products.map((p) => p.id);

    it("a cópia fica na tela, a falha é avisada e há UMA releitura automática, nunca mais", async () => {
      await montar();
      await avancar(26_000);
      expect(ids()).toEqual(["velho"]);
      expect(retrato.atual?.catalogoErro).toBe(true);
      expect(rede.consultas.length).toBe(1);

      // a releitura espera: não sai em cima da falha
      await avancar(20_000);
      expect(rede.consultas.length).toBe(1);
      await avancar(15_000);
      expect(rede.consultas.length).toBe(2);

      await avancar(10 * 60_000);
      expect(rede.consultas.length).toBe(2);
      expect(ids()).toEqual(["velho"]);
      expect(retrato.atual?.catalogoErro).toBe(true);
    });

    it("o servidor volta na releitura: preço novo entra e o aviso some", async () => {
      await montar();
      await avancar(26_000);
      rede.resposta = { data: [produtoDoBanco("p1")], error: null };
      await avancar(31_000);

      expect(ids()).toEqual(["p1"]);
      expect(retrato.atual?.catalogoErro).toBe(false);
    });

    it("a cópia chega DEPOIS da falha rápida: a releitura acontece do mesmo jeito", async () => {
      rede.resposta = { data: null, error: FALHA_DE_REDE };
      rede.atrasoDaCopiaMs = 500;
      await montar();
      // em dois passos: o React só monta o relógio quando o `act` fecha
      await avancar(1_000);
      expect(ids()).toEqual(["velho"]);
      await avancar(10 * 60_000);

      expect(ids()).toEqual(["velho"]);
      expect(rede.consultas.length).toBe(2);
    });

    it("depois de um sucesso, uma falha nova ganha de novo a sua releitura", async () => {
      await montar();
      await avancar(26_000);
      rede.resposta = { data: [produtoDoBanco("p1")], error: null };
      await avancar(31_000);
      expect(rede.consultas.length).toBe(2);

      rede.resposta = { data: null, error: FALHA_DE_REDE };
      await act(async () => {
        await retrato.atual?.fetchProducts();
      });
      await avancar(10 * 60_000);
      // 2 + a manual que falhou + UMA automática
      expect(rede.consultas.length).toBe(4);
    });

    it("rede que volta (`online`) relê na hora, sem esperar", async () => {
      await montar();
      await avancar(26_000);
      rede.resposta = { data: [produtoDoBanco("p1")], error: null };
      await act(async () => {
        window.dispatchEvent(new Event("online"));
      });
      await avancar(50);

      expect(rede.consultas.length).toBe(2);
      expect(ids()).toEqual(["p1"]);
      // o que deu certo cancela a releitura que estava marcada
      await avancar(10 * 60_000);
      expect(rede.consultas.length).toBe(2);
    });

    it("`online` repetido e relógio não empilham consultas sobre uma em voo", async () => {
      await montar();
      await avancar(26_000);
      for (let i = 0; i < 5; i += 1) {
        await act(async () => {
          window.dispatchEvent(new Event("online"));
        });
      }
      expect(rede.consultas.length).toBe(2);
    });

    it("toque manual em voo na hora do relógio: não sai uma segunda consulta por cima", async () => {
      await montar();
      await avancar(26_000);
      await avancar(20_000);
      await act(async () => {
        void retrato.atual?.fetchProducts();
      });
      expect(rede.consultas.length).toBe(2);
      // o relógio da releitura vence com a manual ainda pendurada
      await avancar(15_000);
      expect(rede.consultas.length).toBe(2);
    });

    it("aparelho sem internet na hora da releitura: não consulta à toa", async () => {
      await montar();
      await avancar(26_000);
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      await avancar(10 * 60_000);
      expect(rede.consultas.length).toBe(1);
    });

    it("a releitura do catálogo que também falha não engole o aviso da ficha do produto", async () => {
      await montar();
      await avancar(26_000);
      await avancar(20_000);
      // a ficha abre e confere só este produto; o relógio do catálogo vence
      // com essa conferência ainda pendurada
      await act(async () => {
        void retrato.atual?.relerProduto("velho");
      });
      await avancar(15_000);
      expect(rede.consultas.length).toBe(3);
      await avancar(15_000);

      expect(retrato.atual?.produtoReleituraErro).toBe("velho");
    });

    it("desmontar cancela a releitura marcada", async () => {
      await montar();
      await avancar(26_000);
      act(() => {
        raiz.unmount();
      });
      await avancar(10 * 60_000);

      expect(rede.consultas.length).toBe(1);
      raiz = createRoot(hospedeiro);
    });
  });

  it("desmontar o provider cancela a nova tentativa pendente", async () => {
    await montar();
    act(() => {
      raiz.unmount();
    });
    await avancar(10 * 60_000);

    expect(rede.consultas.length).toBe(1);
    // afterEach desmonta de novo -- recria a raiz para não duplicar o unmount
    raiz = createRoot(hospedeiro);
  });
});
