// @vitest-environment jsdom
//
// 1ª VISITA DE LOJA GRANDE: A VITRINE MOSTRA A PRIMEIRA PÁGINA SEM ESPERAR O
// CATÁLOGO INTEIRO.
//
// O DEFEITO (caça "vitrine de loja grande", 01/12/2026): com o cofre offline
// vazio, `buscarProdutos` só entregava produto à tela depois de baixar TODAS as
// páginas (200 por vez, até 50 páginas, 25 s de prazo cada). Loja de 1.000+
// produtos no 3G = dezenas de segundos de esqueleto, e a cliente que chegou
// pelo link do Instagram desiste.
//
// O CONSERTO, medido aqui:
//   1. com a 2ª página atrasada, a tela já tem os produtos da 1ª (lista
//      PARCIAL: `catalogoParcial` verdadeiro e `loadingProducts` continua
//      verdadeiro -- quem conclui "nenhum produto" pelo fim do carregamento
//      segue esperando), e o cofre NÃO é gravado;
//   2. quando a 2ª chega, os da 1ª continuam na mesma ordem, os novos entram
//      depois, nada repete, e só então o cofre é gravado (inteiro) e o
//      registro do catálogo em voo fecha;
//   3. falha no meio: a lista parcial continua na tela, o cofre não é gravado,
//      e a próxima tentativa automática roda MESMO com produto na tela (antes
//      ela desistia: "já há cópia salva") e completa o catálogo;
//   4. cofre cheio (2ª visita): continua instantâneo e a 1ª página NÃO troca
//      a cópia inteira por meia lista;
//   5. loja pequena (uma página só): nada de estado parcial;
//   6. lojista (fonte do painel): sem lista parcial (contagens do painel).
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, useStore } from "@/contexts/StoreContext";
import { catalogoEmVoo } from "@/lib/deposito-do-catalogo";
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
    return { promessa, responder };
  };
  return {
    criarConsulta,
    loading: true,
    admin: false,
    consultas: [] as ReturnType<typeof criarConsulta>[],
    cofre: [] as unknown[],
    ouvintes: [] as ((evento: unknown) => void)[],
    replaceAll: vi.fn(),
    setLastSync: vi.fn().mockResolvedValue(undefined),
  };
});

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
      getAll: vi.fn(async (loja: string) =>
        loja === "products" ? controle.cofre : [],
      ),
      getAllOrThrow: vi.fn(async (loja: string) =>
        loja === "products" ? controle.cofre : [],
      ),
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
    onSync: vi.fn((ouvinte: (evento: unknown) => void) => {
      controle.ouvintes.push(ouvinte);
      return () => {};
    }),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));

function construtorEncadeavel(obterResultado: () => Promise<Resposta>): any {
  const alvo: any = () => construtorEncadeavel(obterResultado);
  return new Proxy(alvo, {
    get(_t, prop) {
      if (prop === "then") {
        return (
          resolve: (v: unknown) => void,
          rejeitar: (e: unknown) => void,
        ) => obterResultado().then(resolve, rejeitar);
      }
      return () => construtorEncadeavel(obterResultado);
    },
    apply() {
      return construtorEncadeavel(obterResultado);
    },
  });
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "vw_produtos_public" || tabela === "vw_produtos_admin") {
        const consulta = controle.criarConsulta();
        controle.consultas.push(consulta);
        return construtorEncadeavel(() => consulta.promessa);
      }
      return construtorEncadeavel(async () => ({ data: [], error: null }));
    },
    rpc: () => construtorEncadeavel(async () => ({ data: null, error: null })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const POR_PAGINA = 200;

/** Linha da view; `n` maior = cadastrado antes (a consulta vem do mais novo). */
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

function gravacoesDoCatalogo() {
  return controle.replaceAll.mock.calls.filter(([loja]) => loja === "products");
}

describe("StoreContext — 1ª visita mostra a 1ª página sem esperar o catálogo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let tela: {
    produtos: Product[];
    carregando: boolean;
    parcial: boolean | undefined;
    erro: boolean;
  };

  function Capturador() {
    const { products, loadingProducts, catalogoParcial, catalogoErro } =
      useStore();
    useEffect(() => {
      tela = {
        produtos: products,
        carregando: loadingProducts,
        parcial: catalogoParcial,
        erro: catalogoErro,
      };
    }, [products, loadingProducts, catalogoParcial, catalogoErro]);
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

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    controle.loading = true;
    controle.admin = false;
    controle.consultas = [];
    controle.cofre = [];
    controle.ouvintes = [];
    controle.replaceAll.mockImplementation(async () => {});
    controle.setLastSync.mockResolvedValue(undefined);
    tela = { produtos: [], carregando: true, parcial: undefined, erro: false };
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

  it("com a 2ª página atrasada, a tela já tem a 1ª, ainda 'carregando' e sem gravar o cofre", async () => {
    await renderizar();
    const primeira = linhas(1, POR_PAGINA);
    await responder(0, { data: primeira, error: null });

    expect(controle.consultas).toHaveLength(2); // a 2ª página já foi pedida
    expect(ids(tela.produtos)).toEqual(ids(primeira));
    expect(tela.parcial).toBe(true);
    expect(tela.carregando).toBe(true);
    expect(gravacoesDoCatalogo()).toHaveLength(0);
    expect(catalogoEmVoo()).toBe(true);
  });

  it("quando a 2ª chega, os da 1ª ficam na mesma ordem, os novos entram depois e nada repete", async () => {
    await renderizar();
    const primeira = linhas(1, POR_PAGINA);
    await responder(0, { data: primeira, error: null });
    const naTelaAntes = ids(tela.produtos);

    // A 2ª página repete o último da 1ª (data de cadastro mexida entre as
    // duas leituras): ele não pode aparecer duas vezes.
    const segunda = [linha(POR_PAGINA), ...linhas(POR_PAGINA + 1, 250)];
    await responder(1, { data: segunda, error: null });

    const depois = ids(tela.produtos);
    expect(depois.slice(0, POR_PAGINA)).toEqual(naTelaAntes);
    expect(depois).toEqual(ids(linhas(1, 250)));
    expect(new Set(depois).size).toBe(depois.length);
    expect(tela.parcial).toBe(false);
    expect(tela.carregando).toBe(false);
    expect(tela.erro).toBe(false);

    // Só agora o cofre recebe o catálogo -- inteiro.
    expect(gravacoesDoCatalogo()).toHaveLength(1);
    expect(ids(gravacoesDoCatalogo()[0][1] as Product[])).toEqual(depois);
    expect(catalogoEmVoo()).toBe(false);
  });

  it("falha no meio: a lista parcial fica, o cofre não é gravado e a próxima tentativa completa", async () => {
    await renderizar();
    const primeira = linhas(1, POR_PAGINA);
    await responder(0, { data: primeira, error: null });
    await responder(1, { data: null, error: { message: "network" } });

    expect(ids(tela.produtos)).toEqual(ids(primeira));
    expect(tela.parcial).toBe(true);
    expect(tela.erro).toBe(true);
    expect(tela.carregando).toBe(false);
    expect(gravacoesDoCatalogo()).toHaveLength(0);
    expect(catalogoEmVoo()).toBe(false);

    // 1ª tentativa automática (2 s): tem produto na tela, mas é meia lista.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    // (02/12/2026) A tentativa CONTINUA da página 2: a 1ª já foi baixada e
    // está na tela, então a 3ª consulta é a que traz o resto (o recomeço da
    // página 1 está provado ao contrário em
    // storecontext-catalogo-parcial-retoma-de-onde-parou.test.tsx).
    expect(controle.consultas).toHaveLength(3);
    expect(ids(tela.produtos)).toEqual(ids(primeira));
    await responder(2, { data: linhas(POR_PAGINA + 1, 230), error: null });

    expect(ids(tela.produtos)).toEqual(ids(linhas(1, 230)));
    expect(tela.parcial).toBe(false);
    expect(tela.erro).toBe(false);
    expect(gravacoesDoCatalogo()).toHaveLength(1);
  });

  it("cofre cheio (2ª visita): instantâneo, e a 1ª página não troca a cópia inteira por meia lista", async () => {
    const copia = linhas(1, 230).map((l) => ({
      id: l.id,
      name: l.nome,
      price: 20,
      stock: 5,
      isActive: true,
      images: [],
      category: "Geral",
      createdAt: l.data_cadastro,
    }));
    controle.cofre = copia;
    await renderizar();
    expect(ids(tela.produtos)).toEqual(ids(copia));
    expect(tela.carregando).toBe(false);

    await responder(0, { data: linhas(1, POR_PAGINA), error: null });
    expect(ids(tela.produtos)).toEqual(ids(copia));
    expect(tela.parcial).toBe(false);
    expect(tela.carregando).toBe(false);

    await responder(1, { data: linhas(POR_PAGINA + 1, 240), error: null });
    expect(ids(tela.produtos)).toEqual(ids(linhas(1, 240)));
    expect(tela.parcial).toBe(false);
  });

  it("loja pequena (uma página só): nada de estado parcial", async () => {
    await renderizar();
    await responder(0, { data: linhas(1, 3), error: null });

    expect(controle.consultas).toHaveLength(1);
    expect(ids(tela.produtos)).toEqual(ids(linhas(1, 3)));
    expect(tela.parcial).toBe(false);
    expect(tela.carregando).toBe(false);
    expect(gravacoesDoCatalogo()).toHaveLength(1);
  });

  it("tentativa depois de falhar na 1ª página: a meia lista volta a dizer 'carregando'", async () => {
    await renderizar();
    await responder(0, { data: null, error: { message: "network" } });
    expect(tela.carregando).toBe(false);
    expect(tela.erro).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await responder(1, { data: linhas(1, POR_PAGINA), error: null });

    // Sem isto a busca concluiria "nenhum produto" sobre a meia lista.
    expect(tela.produtos).toHaveLength(POR_PAGINA);
    expect(tela.parcial).toBe(true);
    expect(tela.carregando).toBe(true);
  });

  it("releitura do cofre com a meia lista na tela: cofre vazio não apaga a vitrine; cofre cheio a completa", async () => {
    await renderizar();
    const primeira = linhas(1, POR_PAGINA);
    await responder(0, { data: primeira, error: null });

    // Rodada do motor sem registro (catchUp, aviso de outra aba) relê o cofre.
    const avisarReleitura = async () => {
      await act(async () => {
        for (const ouvinte of controle.ouvintes) {
          ouvinte({ store: "products", eventType: "catchUp" });
        }
      });
      await assentar();
    };
    await avisarReleitura();
    expect(ids(tela.produtos)).toEqual(ids(primeira));
    expect(tela.parcial).toBe(true);

    // Outra aba gravou o catálogo inteiro: ele vale, e a lista deixa de ser parcial.
    controle.cofre = linhas(1, 230).map((l) => ({ id: l.id, isActive: true }));
    await avisarReleitura();
    expect(tela.produtos).toHaveLength(230);
    expect(tela.parcial).toBe(false);
  });

  it("lojista cuja fonte do painel falhou e caiu na pública: a meia lista não aparece", async () => {
    controle.admin = true;
    controle.loading = false;
    await renderizar();
    await responder(0, { data: null, error: { message: "PGRST205" } });
    await responder(1, { data: linhas(1, POR_PAGINA), error: null });

    expect(tela.produtos).toHaveLength(0);
    expect(tela.parcial).toBe(false);

    await responder(2, { data: linhas(POR_PAGINA + 1, 205), error: null });
    expect(tela.produtos).toHaveLength(205);
  });

  it("lojista (fonte do painel): a meia lista não aparece", async () => {
    controle.admin = true;
    controle.loading = false;
    await renderizar();
    await responder(0, { data: linhas(1, POR_PAGINA), error: null });

    expect(tela.produtos).toHaveLength(0);
    expect(tela.parcial).toBe(false);
    expect(tela.carregando).toBe(true);

    await responder(1, { data: linhas(POR_PAGINA + 1, 210), error: null });
    expect(tela.produtos).toHaveLength(210);
    expect(tela.carregando).toBe(false);
  });
});
