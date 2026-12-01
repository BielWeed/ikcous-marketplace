// @vitest-environment jsdom
//
// VOLTAR À FICHA DO PRODUTO RELÊ SÓ AQUELE PRODUTO (loja grande, 01/12/2026).
//
// O DEFEITO: a cada volta à aba com a ficha aberta (até 1 a cada 30 s), o
// ProductView chamava `fetchProducts` -- o catálogo INTEIRO de novo, em
// páginas de 200 (1.500 produtos com 40 variações = vários MB no celular),
// mais duas serializações da lista inteira para comparar.
//
// O CONSERTO: `relerProduto(id)` do StoreContext lê UMA linha (por id, na
// mesma fonte do catálogo -- pública para a cliente, do painel para a
// lojista) e troca só ela na lista e no cofre offline. O resto do catálogo
// continua com a sincronização que já existe (motor de tempo real).
//
// O QUE ESTA SUÍTE TRAVA:
//   1. uma consulta só, por id, e nenhuma página do catálogo;
//   2. produto que mudou de preço/estoque aparece atualizado; os OUTROS
//      produtos mantêm a mesma identidade (os cards não redesenham);
//   3. produto pausado/excluído (a fonte não devolve a linha): sai da lista,
//      como sairia na releitura do catálogo inteiro -- e o App faz o resto;
//   4. lojista: lê do painel; pausado continua na lista, com isActive falso;
//   5. falha de rede: nada muda na tela nem no cofre;
//   6. releitura do catálogo inteiro em voo: a resposta dela (mais velha) não
//      desfaz o produto que acabou de ser relido.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";
import type { Product } from "@/types";

type Resposta = {
  data: unknown;
  error: { message: string; code?: string } | null;
};

type Consulta = {
  tabela: string;
  chamadas: Array<[string, unknown[]]>;
  responder: (resposta: Resposta) => void;
  promessa: Promise<Resposta>;
};

const controle = vi.hoisted(() => ({
  loading: false,
  admin: false,
  consultas: [] as Consulta[],
  put: vi.fn(),
  deleteById: vi.fn(),
  replaceAll: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isAdmin: controle.admin,
    loading: controle.loading,
    user: null,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: vi.fn().mockResolvedValue(null),
      getAll: vi.fn().mockResolvedValue([]),
      put: controle.put,
      deleteById: controle.deleteById,
      replaceAll: controle.replaceAll,
      setLastSync: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    }),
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

/** Construtor encadeável que ANOTA cada método chamado (eq, limit, order...). */
function construtor(consulta: Consulta): any {
  const alvo: any = () => undefined;
  const proxy: any = new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => void, erro: (e: unknown) => void) =>
          consulta.promessa.then(ok, erro);
      }
      return (...args: unknown[]) => {
        consulta.chamadas.push([String(prop), args]);
        return proxy;
      };
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      let responder!: (r: Resposta) => void;
      const promessa = new Promise<Resposta>((resolve) => {
        responder = resolve;
      });
      const consulta: Consulta = { tabela, chamadas: [], responder, promessa };
      if (tabela === "vw_produtos_public" || tabela === "vw_produtos_admin") {
        controle.consultas.push(consulta);
      } else {
        responder({ data: [], error: null });
      }
      return construtor(consulta);
    },
    rpc: () =>
      construtor({
        tabela: "rpc",
        chamadas: [],
        responder: () => {},
        promessa: Promise.resolve({ data: null, error: null }),
      }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function linha(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    nome: `Produto ${id}`,
    preco_venda: 20,
    estoque: 5,
    ativo: true,
    data_cadastro: "2026-01-01T00:00:00.000Z",
    product_variants: [],
    ...extra,
  };
}

const metodos = (c: Consulta) => c.chamadas.map(([m]) => m);

describe("StoreContext — relerProduto (volta à ficha do produto)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let atual: {
    products: Product[];
    relerProduto: (id: string) => Promise<void>;
    fetchProducts: () => Promise<void>;
  };

  function Capturador() {
    const contexto = useStore();
    useEffect(() => {
      atual = contexto;
    });
    return null;
  }

  async function assentar() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <StoreProvider>
          <Capturador />
        </StoreProvider>,
      );
    });
    await assentar();
  }

  async function responder(indice: number, resposta: Resposta) {
    const consulta = controle.consultas.at(indice);
    if (!consulta) throw new Error(`Consulta ${indice} não iniciada`);
    await act(async () => {
      consulta.responder(resposta);
      await consulta.promessa;
    });
    await assentar();
  }

  /** Abre a loja com o catálogo [p1, p2] já aplicado. */
  async function abrirLoja() {
    await renderizar();
    expect(controle.consultas).toHaveLength(1);
    await responder(0, { data: [linha("p1"), linha("p2")], error: null });
    expect(atual.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    controle.put.mockClear();
    controle.deleteById.mockClear();
    controle.replaceAll.mockClear();
  }

  /** Dispara a releitura e devolve a promessa (a consulta fica pendente). */
  function relerSemResponder(id: string) {
    return atual.relerProduto(id);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    controle.loading = false;
    controle.admin = false;
    controle.consultas = [];
    controle.put.mockResolvedValue(undefined);
    controle.deleteById.mockResolvedValue(undefined);
    controle.replaceAll.mockResolvedValue(undefined);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
      for (const consulta of controle.consultas) {
        consulta.responder({ data: [], error: null });
      }
    });
    await vi.advanceTimersByTimeAsync(0);
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("uma consulta só, por id, sem página do catálogo; o preço novo aparece e o outro produto não muda", async () => {
    await abrirLoja();
    const p2Antes = atual.products.find((p) => p.id === "p2");

    const releitura = relerSemResponder("p1");
    expect(controle.consultas).toHaveLength(2);
    const consulta = controle.consultas[1];
    expect(consulta.tabela).toBe("vw_produtos_public");
    expect(consulta.chamadas).toContainEqual(["eq", ["id", "p1"]]);
    expect(metodos(consulta)).not.toContain("limit");
    expect(metodos(consulta)).not.toContain("order");
    expect(metodos(consulta)).not.toContain("or");

    await responder(1, {
      data: linha("p1", { preco_venda: 35, estoque: 1 }),
      error: null,
    });
    await act(async () => {
      await releitura;
    });

    // Nenhuma outra leitura de produto aconteceu.
    expect(controle.consultas).toHaveLength(2);
    const p1 = atual.products.find((p) => p.id === "p1");
    expect(p1?.price).toBe(35);
    expect(p1?.stock).toBe(1);
    expect(atual.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(atual.products.find((p) => p.id === "p2")).toBe(p2Antes);
    // Cofre offline: só aquele produto, nada de regravar o catálogo.
    expect(controle.put).toHaveBeenCalledTimes(1);
    expect(controle.put).toHaveBeenCalledWith(
      "products",
      expect.objectContaining({ id: "p1", price: 35 }),
    );
    expect(controle.replaceAll).not.toHaveBeenCalledWith(
      "products",
      expect.anything(),
    );
  });

  it("produto pausado/excluído (a fonte pública não devolve a linha): sai da lista e do cofre", async () => {
    await abrirLoja();

    const releitura = relerSemResponder("p1");
    await responder(1, { data: null, error: null });
    await act(async () => {
      await releitura;
    });

    expect(atual.products.map((p) => p.id)).toEqual(["p2"]);
    expect(controle.deleteById).toHaveBeenCalledWith("products", "p1");
    expect(controle.put).not.toHaveBeenCalled();
  });

  it("produto que não mudou: a lista fica com a MESMA identidade (nada redesenha)", async () => {
    await abrirLoja();
    const antes = atual.products;

    const releitura = relerSemResponder("p1");
    await responder(1, { data: linha("p1"), error: null });
    await act(async () => {
      await releitura;
    });

    expect(atual.products).toBe(antes);
  });

  it("falha de rede: nada muda na tela nem no cofre", async () => {
    await abrirLoja();
    const antes = atual.products;

    const releitura = relerSemResponder("p1");
    await responder(1, { data: null, error: { message: "network" } });
    await act(async () => {
      await releitura;
    });

    expect(atual.products).toBe(antes);
    expect(controle.put).not.toHaveBeenCalled();
    expect(controle.deleteById).not.toHaveBeenCalled();
  });

  it("lojista: lê do painel (sem os excluídos); pausado continua na lista com isActive falso", async () => {
    controle.admin = true;
    await abrirLoja();
    expect(controle.consultas[0].tabela).toBe("vw_produtos_admin");

    const releitura = relerSemResponder("p1");
    const consulta = controle.consultas[1];
    expect(consulta.tabela).toBe("vw_produtos_admin");
    expect(consulta.chamadas).toContainEqual(["eq", ["id", "p1"]]);
    expect(consulta.chamadas).toContainEqual(["is", ["deleted_at", null]]);

    await responder(1, { data: linha("p1", { ativo: false }), error: null });
    await act(async () => {
      await releitura;
    });

    expect(atual.products.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(atual.products.find((p) => p.id === "p1")?.isActive).toBe(false);
  });

  it("catálogo inteiro em voo: a resposta dele (mais velha) não desfaz o produto relido", async () => {
    await abrirLoja();

    // Uma releitura do catálogo começa (ex.: "Tentar de novo")...
    let catalogo!: Promise<void>;
    await act(async () => {
      catalogo = atual.fetchProducts();
    });
    expect(controle.consultas).toHaveLength(2);

    // ...e a do produto, que larga depois, responde antes com o preço novo.
    const releitura = relerSemResponder("p1");
    expect(controle.consultas).toHaveLength(3);
    await responder(2, { data: linha("p1", { preco_venda: 50 }), error: null });
    await act(async () => {
      await releitura;
    });
    expect(atual.products.find((p) => p.id === "p1")?.price).toBe(50);

    // O catálogo chega com a foto de antes do preço novo.
    await responder(1, { data: [linha("p1"), linha("p2")], error: null });
    await act(async () => {
      await catalogo;
    });
    expect(atual.products.find((p) => p.id === "p1")?.price).toBe(50);
  });

  it("releitura do catálogo que LARGA depois da do produto vence: a resposta do produto é descartada", async () => {
    await abrirLoja();

    const releitura = relerSemResponder("p1");
    let catalogo!: Promise<void>;
    await act(async () => {
      catalogo = atual.fetchProducts();
    });
    expect(controle.consultas).toHaveLength(3);

    await responder(2, {
      data: [linha("p1", { preco_venda: 60 }), linha("p2")],
      error: null,
    });
    await act(async () => {
      await catalogo;
    });
    // A do produto chega por último, mas largou ANTES do catálogo.
    await responder(1, { data: linha("p1", { preco_venda: 40 }), error: null });
    await act(async () => {
      await releitura;
    });

    expect(atual.products.find((p) => p.id === "p1")?.price).toBe(60);
    expect(controle.put).not.toHaveBeenCalled();
  });
});
