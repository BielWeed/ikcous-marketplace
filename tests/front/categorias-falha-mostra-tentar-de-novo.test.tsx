// @vitest-environment jsdom
//
// Lote 1.5.315 (frente A): quando a leitura das categorias falha na primeira
// visita (sem cópia salva no aparelho) e as tentativas automáticas acabam
// (1 + 3), a faixa não pode ficar só com "Todas" como se a loja não tivesse
// categorias. O hook `useCategories` passa a expor `erro`, e a faixa
// `CategoryFilter` mostra um botão pequeno "Tentar de novo" ao lado de "Todas"
// que chama `fetchCategories()` (religando as tentativas do zero). Com
// categorias carregadas (ou numa loja realmente sem categorias), nada muda.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Product } from "@/types";

const rede = vi.hoisted(() => ({
  resposta: { data: null as unknown, error: null as unknown },
  consultas: [] as number[],
  copiaSalva: [] as unknown[],
}));

const avisos = vi.hoisted(() => ({ erro: vi.fn() }));
const vibracao = vi.hoisted(() => ({ light: vi.fn() }));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: avisos.erro, info: vi.fn() },
}));
vi.mock("@/utils/haptic", () => ({ haptic: { light: vibracao.light } }));
vi.mock("@/hooks/useDataVault", () => ({ useSyncListener: () => {} }));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: async () => ({
      getAll: async () => rede.copiaSalva,
      replaceAll: async () => {},
      setLastSync: async () => {},
    }),
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        order: () => {
          rede.consultas.push(Date.now());
          return Promise.resolve(rede.resposta);
        },
      }),
    }),
  },
}));

// Dublês leves para o cenário integrado da HomeView (sem dublar useCategories
// nem CategoryFilter: os dois rodam de verdade).
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    catalogoErro: false,
    fetchProducts: vi.fn(async () => {}),
  }),
}));
vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [],
    loading: false,
    getBannersByPosition: () => [],
  }),
}));
vi.mock("@/hooks/useDocumentMeta", () => ({
  useDocumentMeta: () => ({}),
}));
vi.mock("framer-motion", async () => {
  const React = await import("react");
  const PROPS = new Set(["layoutId", "transition", "initial", "animate"]);
  const motion = new Proxy({} as Record<string, unknown>, {
    get: (_alvo, tag) =>
      typeof tag === "string"
        ? ({ children, ...resto }: Record<string, unknown>) =>
            React.createElement(
              tag,
              Object.fromEntries(
                Object.entries(resto).filter(([k]) => !PROPS.has(k)),
              ),
              children as React.ReactNode,
            )
        : undefined,
  });
  return {
    motion,
    AnimatePresence: ({ children }: { children?: React.ReactNode }) => children,
    useReducedMotion: () => true,
  };
});
vi.mock("@/components/ui/custom/BannerCarousel", () => ({
  BannerCarousel: () => null,
}));
vi.mock("@/components/ui/custom/FreeShippingBlock", () => ({
  FreeShippingBlock: () => null,
}));
vi.mock("@/components/ui/custom/InfoBlockCarousel", () => ({
  InfoBlockCarousel: () => null,
}));
vi.mock("@/components/ui/custom/PremiumOffers", () => ({
  PremiumOffers: () => null,
}));
vi.mock("@/components/ui/custom/ProductCarousel", () => ({
  ProductCarousel: () => null,
}));
vi.mock("@/components/ui/custom/ProductList", () => ({
  ProductList: () => <div data-testid="product-list" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FALHA_DE_REDE = {
  message: "TypeError: Failed to fetch",
  details: "",
  hint: "",
  code: "",
};

const umaCategoria = (
  name: string,
  extra: Partial<Category> = {},
): Category => ({
  id: `id-${name}`,
  name,
  slug: name.toLowerCase(),
  isActive: true,
  createdAt: "2026-10-01T00:00:00Z",
  ...extra,
});

function categoriaDoBanco(id: string, nome: string) {
  return {
    id,
    nome,
    slug: nome.toLowerCase(),
    descricao: "",
    ativo: true,
    created_at: "2026-10-01T00:00:00Z",
  };
}

const PRODUTO_DA_HOME = {
  id: "p1",
  name: "Camisa Azul",
  description: "",
  price: 59.9,
  images: [],
  category: "Camisas",
  stock: 5,
  isActive: true,
  createdAt: "2026-10-01T00:00:00Z",
} as unknown as Product;

function botaoTentarDeNovo(escopo: ParentNode): HTMLButtonElement | null {
  return (
    Array.from(escopo.querySelectorAll<HTMLButtonElement>("button")).find(
      (botao) => botao.textContent?.includes("Tentar de novo"),
    ) ?? null
  );
}

describe("CategoryFilter — falha ao carregar categorias mostra 'Tentar de novo'", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    vibracao.light.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function renderizarFaixa(props: {
    categories: Category[];
    erro?: boolean;
    onTentarDeNovo?: () => void;
    isLoading?: boolean;
  }) {
    const { CategoryFilter } = await import(
      "@/components/ui/custom/CategoryFilter"
    );
    await act(async () => {
      raiz.render(
        <CategoryFilter
          categories={props.categories}
          selectedCategory="Todas"
          onCategoryChange={() => {}}
          isLoading={props.isLoading}
          erro={props.erro}
          onTentarDeNovo={props.onTentarDeNovo}
        />,
      );
    });
  }

  it("lista vazia + erro: mostra 'Tentar de novo' ao lado de 'Todas' e chama a releitura", async () => {
    const onTentarDeNovo = vi.fn();
    await renderizarFaixa({
      categories: [],
      erro: true,
      onTentarDeNovo,
    });

    const botoes = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    );
    expect(botoes.map((b) => b.textContent?.trim())).toEqual([
      "Todas",
      "Tentar de novo",
    ]);

    await act(async () => {
      botaoTentarDeNovo(hospedeiro)?.click();
    });

    expect(vibracao.light).toHaveBeenCalledTimes(1);
    expect(onTentarDeNovo).toHaveBeenCalledTimes(1);
  });

  it("lista com itens: mesmo com erro verdadeiro, não mostra botão 'Tentar de novo'", async () => {
    await renderizarFaixa({
      categories: [umaCategoria("Camisas")],
      erro: true,
      onTentarDeNovo: vi.fn(),
    });

    expect(botaoTentarDeNovo(hospedeiro)).toBeNull();
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Selecionar categoria Camisas"]',
      ),
    ).not.toBeNull();
  });

  it("lista vazia sem erro (loja realmente sem categorias): sem botão 'Tentar de novo'", async () => {
    await renderizarFaixa({
      categories: [],
      erro: false,
      onTentarDeNovo: vi.fn(),
    });

    expect(botaoTentarDeNovo(hospedeiro)).toBeNull();
  });

  it("depois de sucesso: botão 'Tentar de novo' some e categorias aparecem", async () => {
    const onTentarDeNovo = vi.fn();
    await renderizarFaixa({
      categories: [],
      erro: true,
      onTentarDeNovo,
    });
    expect(botaoTentarDeNovo(hospedeiro)).not.toBeNull();

    await renderizarFaixa({
      categories: [umaCategoria("Bonés"), umaCategoria("Camisas")],
      erro: false,
      onTentarDeNovo,
    });

    expect(botaoTentarDeNovo(hospedeiro)).toBeNull();
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Selecionar categoria Bonés"]',
      ),
    ).not.toBeNull();
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Selecionar categoria Camisas"]',
      ),
    ).not.toBeNull();
  });
});

describe("useCategories + HomeView — erro após esgotar tentativas e releitura do zero", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );
    rede.resposta = { data: null, error: FALHA_DE_REDE };
    rede.consultas = [];
    rede.copiaSalva = [];
    avisos.erro.mockClear();
    vibracao.light.mockClear();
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("erro só liga quando as 4 tentativas acabam; fetchCategories religa do zero e limpa ao ter sucesso", async () => {
    const { useCategories } = await import("@/hooks/useCategories");
    let estado = {
      nomes: [] as string[],
      erro: false,
      fetchCategories: async () => {},
    };

    function Espiao() {
      const { categories, erro, fetchCategories } = useCategories();
      useEffect(() => {
        estado = {
          nomes: categories.map((c) => c.name),
          erro,
          fetchCategories: () => fetchCategories(),
        };
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Espiao />);
    });
    await avancar(50);

    // 1ª falha: ainda há tentativas automáticas agendadas, então `erro` segue falso.
    expect(rede.consultas).toHaveLength(1);
    expect(estado.erro).toBe(false);

    // Esgota as 3 automáticas (1 s + 2 s + 4 s).
    await avancar(10_000);
    expect(rede.consultas).toHaveLength(4);
    expect(estado.nomes).toEqual([]);
    expect(estado.erro).toBe(true);

    // Nova tentativa manual ainda com o servidor fora do ar: religa +3 automáticas do zero.
    await act(async () => {
      await estado.fetchCategories();
    });
    expect(rede.consultas).toHaveLength(5);
    expect(estado.erro).toBe(false);

    await avancar(10_000);
    expect(rede.consultas).toHaveLength(8);
    expect(estado.erro).toBe(true);

    // Servidor volta: nova tentativa manual traz categorias e zera o erro.
    rede.resposta = {
      data: [
        categoriaDoBanco("c1", "Camisas"),
        categoriaDoBanco("c2", "Bonés"),
      ],
      error: null,
    };
    await act(async () => {
      await estado.fetchCategories();
    });

    expect(rede.consultas).toHaveLength(9);
    expect(estado.nomes).toEqual(["Bonés", "Camisas"]);
    expect(estado.erro).toBe(false);
  });

  it("loja realmente sem categorias (consulta ok, lista vazia): erro permanece falso", async () => {
    rede.resposta = { data: [], error: null };
    const { useCategories } = await import("@/hooks/useCategories");
    let erroAtual = true;

    function Espiao() {
      const { erro } = useCategories();
      useEffect(() => {
        erroAtual = erro;
      });
      return null;
    }

    await act(async () => {
      raiz.render(<Espiao />);
    });
    await avancar(10_000);

    expect(rede.consultas).toHaveLength(1);
    expect(erroAtual).toBe(false);
  });

  it("HomeView: após falha das categorias mostra 'Tentar de novo' ao lado de 'Todas' e o botão some quando carrega", async () => {
    const { HomeView } = await import("@/views/customer/HomeView");

    await act(async () => {
      raiz.render(
        <HomeView
          products={[PRODUTO_DA_HOME]}
          favorites={[]}
          onToggleFavorite={vi.fn()}
          onProductClick={vi.fn()}
          onNavigate={vi.fn()}
          searchQuery=""
          isLoading={false}
          selectedCategory="Todas"
          onCategoryChange={vi.fn()}
          sortBy="default"
          onSortByChange={vi.fn()}
        />,
      );
    });
    await avancar(50);

    const faixa = () => {
      const elemento = hospedeiro.querySelector<HTMLElement>(
        '[data-testid="faixa-categorias-filtros"]',
      );
      expect(elemento).not.toBeNull();
      return elemento ?? hospedeiro;
    };

    // Ainda tentando automaticamente: sem botão de erro.
    expect(botaoTentarDeNovo(faixa())).toBeNull();

    // Esgota 1 s + 2 s + 4 s.
    await avancar(1_000);
    await avancar(2_000);
    await avancar(4_000);
    await avancar(50);

    expect(rede.consultas).toHaveLength(4);
    const botao = botaoTentarDeNovo(faixa());
    expect(botao).not.toBeNull();

    // Servidor volta e a cliente toca em "Tentar de novo" na faixa de categorias.
    rede.resposta = {
      data: [
        categoriaDoBanco("c1", "Camisas"),
        categoriaDoBanco("c2", "Bonés"),
      ],
      error: null,
    };

    await act(async () => {
      botao?.click();
    });
    await avancar(50);

    expect(rede.consultas).toHaveLength(5);
    expect(botaoTentarDeNovo(faixa())).toBeNull();
    expect(
      faixa().querySelector(
        'button[aria-label="Selecionar categoria Camisas"]',
      ),
    ).not.toBeNull();
    expect(
      faixa().querySelector('button[aria-label="Selecionar categoria Bonés"]'),
    ).not.toBeNull();
  });
  // Duas telas montadas ao mesmo tempo (ex.: faixa da Home e outra tela que
  // também lê as categorias). Cada uma anota o que mostra e expõe a releitura.
  async function montarDuasTelas() {
    const { useCategories } = await import("@/hooks/useCategories");
    const telas = {
      a: {
        nomes: [] as string[],
        erro: false,
        ler: async (_silenciosa = false, _forcar = false) => {},
      },
      b: {
        nomes: [] as string[],
        erro: false,
        ler: async (_silenciosa = false, _forcar = false) => {},
      },
    };
    function Tela({ id }: { id: "a" | "b" }) {
      const { categories, erro, fetchCategories } = useCategories();
      useEffect(() => {
        Object.assign(id === "a" ? telas.a : telas.b, {
          nomes: categories.map((c) => c.name),
          erro,
          ler: (silenciosa = false, forcar = false) =>
            fetchCategories(silenciosa, forcar),
        });
      });
      return null;
    }
    await act(async () => {
      raiz.render(
        <>
          <Tela id="a" />
          <Tela id="b" />
        </>,
      );
    });
    return telas;
  }

  it("duas telas montadas: 'Tentar de novo' numa delas entrega a lista também à outra", async () => {
    const telas = await montarDuasTelas();
    await avancar(10_000);
    // Uma consulta só atende as duas, e as duas mostram o erro.
    expect(telas.a.erro).toBe(true);
    expect(telas.b.erro).toBe(true);

    rede.resposta = {
      data: [categoriaDoBanco("c1", "Camisas")],
      error: null,
    };
    const antes = rede.consultas.length;
    await act(async () => {
      await telas.a.ler();
    });
    await avancar(50);

    expect(rede.consultas.length).toBe(antes + 1);
    expect(telas.a.nomes).toEqual(["Camisas"]);
    expect(telas.b.nomes).toEqual(["Camisas"]);
    expect(telas.a.erro).toBe(false);
    expect(telas.b.erro).toBe(false);
  });

  it("sem laço: esgotadas as tentativas, nenhuma consulta nova sai sozinha", async () => {
    await montarDuasTelas();
    await avancar(10_000);
    const depois = rede.consultas.length;
    expect(depois).toBe(4);

    await avancar(120_000);

    expect(rede.consultas.length).toBe(depois);
  });

  it("o erro não passa para a próxima visita: remontar começa sem erro e relê do zero", async () => {
    const { useCategories } = await import("@/hooks/useCategories");
    // Cada desenho da tela anota o `erro` que ela leu (inclusive o primeiro).
    const leituras: boolean[] = [];
    function Tela() {
      const { erro } = useCategories();
      leituras.push(erro);
      return null;
    }

    await act(async () => {
      raiz.render(<Tela />);
    });
    await avancar(10_000);
    expect(rede.consultas).toHaveLength(4);

    // Sai da tela (a última a usar o hook) e volta com a rede ainda fora do ar.
    await act(async () => {
      raiz.render(null);
    });
    const desenhosAntesDeVoltar = leituras.length;
    await act(async () => {
      raiz.render(<Tela />);
    });

    // Primeiro desenho da nova visita: sem erro herdado da anterior.
    expect(leituras.at(desenhosAntesDeVoltar)).toBe(false);
    await avancar(50);
    // E a nova visita relê (1 consulta nova + o fôlego recomeça do zero).
    expect(rede.consultas).toHaveLength(5);
  });

  it("releitura silenciosa de uma tela não troca a lista da outra (cada tela relê a sua)", async () => {
    rede.resposta = {
      data: [categoriaDoBanco("c1", "Camisas")],
      error: null,
    };
    const telas = await montarDuasTelas();
    await avancar(50);
    expect(telas.a.nomes).toEqual(["Camisas"]);
    expect(telas.b.nomes).toEqual(["Camisas"]);

    rede.resposta = {
      data: [
        categoriaDoBanco("c1", "Camisas"),
        categoriaDoBanco("c2", "Bonés"),
      ],
      error: null,
    };
    await act(async () => {
      await telas.a.ler(true, true);
    });
    await avancar(50);

    expect(telas.a.nomes).toEqual(["Bonés", "Camisas"]);
    expect(telas.b.nomes).toEqual(["Camisas"]);
  });
});
