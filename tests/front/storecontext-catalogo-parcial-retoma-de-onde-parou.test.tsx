// @vitest-environment jsdom
//
// LOJA GRANDE, 1ª VISITA: PÁGINA SEGUINTE FALHOU -> A TENTATIVA CONTINUA DE
// ONDE PAROU (02/12/2026).
//
// O DEFEITO: com a 1ª página na tela (lista PARCIAL) e uma página seguinte
// falhando, `lerCatalogoEmPaginas` devolvia erro e NENHUMA linha, e cada
// tentativa (as 3 automáticas, o "Tentar de novo") recomeçava da página 1:
// no 3G ruim a cliente refazia o mesmo caminho e podia nunca chegar ao fim. E
// quando a rede voltava ninguém tentava de novo.
//
// O CONSERTO, medido aqui:
//   1. a falha na 2ª página guarda a 1ª; "Tentar de novo" (`fetchProducts`)
//      pede só o que vem DEPOIS da última chave lida (não a página 1), sem
//      repetir produto e sem apagar o que já está na tela;
//   2. falha na 3ª página: a retomada parte da chave da 2ª, e as 400 linhas
//      que a tela já tinha continuam lá o tempo todo;
//   3. a rede voltando (`online`) retoma SOZINHA, uma vez; sem lista
//      incompleta, o evento não faz nada;
//   4. durante a retomada `loadingProducts` volta a ficar verdadeiro (a faixa
//      da vitrine vira "Tentando de novo");
//   5. páginas lidas há mais de 5 minutos NÃO são reaproveitadas (preço e
//      estoque envelhecem): recomeça da página 1.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";
import type { Product } from "@/types";

type Resposta = {
  data: Record<string, unknown>[] | null;
  error: { message: string } | null;
};

const controle = vi.hoisted(() => {
  const criarConsulta = () => {
    let responder!: (resposta: Resposta) => void;
    const promessa = new Promise<Resposta>((resolve) => {
      responder = resolve;
    });
    return { promessa, responder, filtros: [] as string[] };
  };
  return {
    criarConsulta,
    consultas: [] as ReturnType<typeof criarConsulta>[],
    replaceAll: vi.fn(),
    setLastSync: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false, loading: true, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getById: vi.fn().mockResolvedValue(null),
      getAll: vi.fn(async () => []),
      getAllOrThrow: vi.fn(async () => []),
      put: vi.fn().mockResolvedValue(undefined),
      replaceAll: controle.replaceAll,
      setLastSync: controle.setLastSync,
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

// Igual ao construtor dos testes vizinhos, mas anota o filtro do `.or()`: é
// ele que diz DE ONDE a página continua.
function construtorEncadeavel(
  obterResultado: () => Promise<Resposta>,
  filtros: string[],
): any {
  const alvo: any = () => construtorEncadeavel(obterResultado, filtros);
  return new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "then") {
        return (
          resolve: (v: unknown) => void,
          rejeitar: (e: unknown) => void,
        ) => obterResultado().then(resolve, rejeitar);
      }
      if (prop === "or") {
        return (filtro: string) => {
          filtros.push(filtro);
          return construtorEncadeavel(obterResultado, filtros);
        };
      }
      return () => construtorEncadeavel(obterResultado, filtros);
    },
    apply() {
      return construtorEncadeavel(obterResultado, filtros);
    },
  });
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "vw_produtos_public" || tabela === "vw_produtos_admin") {
        const consulta = controle.criarConsulta();
        controle.consultas.push(consulta);
        return construtorEncadeavel(() => consulta.promessa, consulta.filtros);
      }
      return construtorEncadeavel(async () => ({ data: [], error: null }), []);
    },
    rpc: () =>
      construtorEncadeavel(async () => ({ data: null, error: null }), []),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const POR_PAGINA = 200;

function linha(n: number) {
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

function linhas(de: number, ate: number) {
  return Array.from({ length: ate - de + 1 }, (_, i) => linha(de + i));
}

const ids = (lista: { id: string }[]) => lista.map((p) => p.id);

describe("StoreContext — lista parcial retoma de onde parou", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let tela: {
    produtos: Product[];
    carregando: boolean;
    parcial: boolean | undefined;
    erro: boolean;
    fetchProducts: () => Promise<void>;
  };
  /** Toda lista que a tela já mostrou: nenhum instante pode ter menos que o anterior. */
  let tamanhos: number[];

  function Capturador() {
    const { products, loadingProducts, catalogoParcial, catalogoErro } =
      useStore();
    const { fetchProducts } = useStore();
    useEffect(() => {
      tela = {
        produtos: products,
        carregando: loadingProducts,
        parcial: catalogoParcial,
        erro: catalogoErro,
        fetchProducts,
      };
      tamanhos.push(products.length);
    }, [
      products,
      loadingProducts,
      catalogoParcial,
      catalogoErro,
      fetchProducts,
    ]);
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

  /** Primeira página OK, segunda falha: lista parcial + erro, sem tentativa em voo. */
  async function chegarAteAFalhaDaSegunda() {
    await renderizar();
    await responder(0, { data: linhas(1, POR_PAGINA), error: null });
    await responder(1, { data: null, error: { message: "network" } });
  }

  async function tentarDeNovo() {
    await act(async () => {
      void tela.fetchProducts();
    });
    await assentar();
  }

  const chaveDe = (n: number) => linha(n).data_cadastro;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    controle.consultas = [];
    controle.replaceAll.mockImplementation(async () => {});
    controle.setLastSync.mockResolvedValue(undefined);
    tamanhos = [];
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

  it("falha na 2ª página: a lista fica parcial e com erro (o que a vitrine usa para avisar)", async () => {
    await chegarAteAFalhaDaSegunda();

    expect(tela.produtos).toHaveLength(POR_PAGINA);
    expect(tela.parcial).toBe(true);
    expect(tela.erro).toBe(true);
    expect(tela.carregando).toBe(false);
  });

  it("'Tentar de novo' retoma DEPOIS da última chave lida: não pede a página 1, não repete, não apaga", async () => {
    await chegarAteAFalhaDaSegunda();
    const naTelaAntes = ids(tela.produtos);
    expect(controle.consultas).toHaveLength(2);

    await tentarDeNovo();

    // A 3ª consulta é a continuação: filtro de chave do 200º produto, e a
    // página 1 (consulta sem filtro) NÃO foi pedida de novo.
    expect(controle.consultas).toHaveLength(3);
    const filtro = controle.consultas[2].filtros.join("|");
    expect(filtro).toContain(chaveDe(POR_PAGINA));
    expect(filtro).toContain("p0200");
    expect(controle.consultas[2].filtros).toHaveLength(1);
    // Enquanto a retomada corre, a lista que já estava na tela continua ali.
    expect(ids(tela.produtos)).toEqual(naTelaAntes);
    expect(tela.carregando).toBe(true);

    await responder(2, { data: linhas(POR_PAGINA + 1, 230), error: null });

    const depois = ids(tela.produtos);
    expect(depois).toEqual(ids(linhas(1, 230)));
    expect(new Set(depois).size).toBe(depois.length);
    expect(tela.parcial).toBe(false);
    expect(tela.erro).toBe(false);
    expect(tela.carregando).toBe(false);
    // Nunca a lista da tela encolheu no caminho.
    expect(tamanhos).toEqual([...tamanhos].sort((a, b) => a - b));
    // E o cofre recebe o catálogo inteiro uma vez só.
    const gravacoes = controle.replaceAll.mock.calls.filter(
      ([loja]) => loja === "products",
    );
    expect(gravacoes).toHaveLength(1);
    expect(ids(gravacoes[0][1] as Product[])).toEqual(depois);
  });

  it("falha na 3ª página: retoma da chave da 2ª, com as 400 linhas já baixadas", async () => {
    await renderizar();
    await responder(0, { data: linhas(1, POR_PAGINA), error: null });
    await responder(1, {
      data: linhas(POR_PAGINA + 1, 2 * POR_PAGINA),
      error: null,
    });
    await responder(2, { data: null, error: { message: "network" } });
    expect(tela.parcial).toBe(true);
    expect(tela.erro).toBe(true);

    await tentarDeNovo();

    expect(controle.consultas).toHaveLength(4);
    const filtro = controle.consultas[3].filtros.join("|");
    expect(filtro).toContain(chaveDe(2 * POR_PAGINA));
    expect(filtro).toContain("p0400");

    await responder(3, { data: linhas(2 * POR_PAGINA + 1, 410), error: null });
    expect(ids(tela.produtos)).toEqual(ids(linhas(1, 410)));
    expect(tela.parcial).toBe(false);
  });

  it("a tentativa automática (2 s) também continua de onde parou", async () => {
    await chegarAteAFalhaDaSegunda();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    expect(controle.consultas).toHaveLength(3);
    expect(controle.consultas[2].filtros.join("|")).toContain("p0200");
  });

  it("a retomada falha de novo: o que a tela tinha continua, e a próxima ainda parte da mesma chave", async () => {
    await chegarAteAFalhaDaSegunda();
    await tentarDeNovo();
    await responder(2, { data: null, error: { message: "network" } });

    expect(tela.produtos).toHaveLength(POR_PAGINA);
    expect(tela.parcial).toBe(true);
    expect(tela.erro).toBe(true);
    expect(tela.carregando).toBe(false);

    await tentarDeNovo();
    expect(controle.consultas).toHaveLength(4);
    expect(controle.consultas[3].filtros.join("|")).toContain("p0200");
  });

  it("a rede voltando (online) retoma sozinha, UMA vez, a partir da chave", async () => {
    await chegarAteAFalhaDaSegunda();
    expect(controle.consultas).toHaveLength(2);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();

    expect(controle.consultas).toHaveLength(3);
    expect(controle.consultas[2].filtros.join("|")).toContain("p0200");

    // Outro `online` com a retomada em voo não abre uma segunda consulta.
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();
    expect(controle.consultas).toHaveLength(3);

    await responder(2, { data: linhas(POR_PAGINA + 1, 215), error: null });
    expect(tela.produtos).toHaveLength(215);
    expect(tela.parcial).toBe(false);
  });

  it("catálogo inteiro na tela: o evento online não consulta nada", async () => {
    await renderizar();
    await responder(0, { data: linhas(1, 3), error: null });
    expect(controle.consultas).toHaveLength(1);
    expect(tela.parcial).toBe(false);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();

    expect(controle.consultas).toHaveLength(1);
  });

  it("lista parcial ainda baixando (sem falha): o evento online não abre consulta em cima", async () => {
    await renderizar();
    await responder(0, { data: linhas(1, POR_PAGINA), error: null });
    expect(tela.parcial).toBe(true);
    expect(tela.erro).toBe(false);
    expect(controle.consultas).toHaveLength(2); // a 2ª página em voo

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();

    expect(controle.consultas).toHaveLength(2);
  });

  it("páginas lidas há mais de 5 minutos não são reaproveitadas: recomeça da página 1", async () => {
    await chegarAteAFalhaDaSegunda();

    vi.setSystemTime(Date.now() + 6 * 60_000);
    await tentarDeNovo();

    expect(controle.consultas).toHaveLength(3);
    // Página 1: consulta SEM filtro de chave.
    expect(controle.consultas[2].filtros).toHaveLength(0);
    // Enquanto recomeça após expirar, loadingProducts liga (faixa mostra
    // "Tentando de novo…") e um evento `online` não abre consulta sobreposta.
    expect(tela.carregando).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();
    expect(controle.consultas).toHaveLength(3);
  });

  it("consulta superada não contamina as páginas guardadas para retomada", async () => {
    await renderizar();
    await responder(0, { data: linhas(1, POR_PAGINA), error: null });
    // Consulta 1 (página 2 da 1ª chamada) fica pendurada; uma nova tentativa a supera.
    await tentarDeNovo();
    expect(controle.consultas).toHaveLength(3);
    // A tentativa nova também falha na página 2 sem gravar progresso novo.
    await responder(2, { data: null, error: { message: "network" } });

    // Agora a consulta superada (1) responde com um produto velho/removido.
    await responder(1, {
      data: [{ ...linha(9999), preco_venda: 999 }],
      error: null,
    });

    // Ao retomar e concluir o catálogo, o item da consulta superada NÃO pode aparecer.
    await tentarDeNovo();
    expect(controle.consultas).toHaveLength(4);
    await responder(3, { data: linhas(POR_PAGINA + 1, 210), error: null });

    expect(ids(tela.produtos)).toEqual(ids(linhas(1, 210)));
    expect(tela.produtos.find((p) => p.id === "p9999")).toBeUndefined();
  });
});
