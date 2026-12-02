// @vitest-environment jsdom
//
// CONTRATO da frente cls-home-0409 ("A HOME PARA DE PULAR", dossiê
// 20260904-2148): o CLS ~0,78 medido na vitrine vinha de conteúdo que
// "nascia depois" — banner, seções de lançamentos/ofertas/destaques e
// categorias entravam acima do Catálogo visível e empurravam tudo para
// baixo (87% do salto num bloco só). O conserto é RESERVA DE ESPAÇO: cada
// esqueleto espelha a geometria da contraparte carregada, e a troca
// esqueleto→real não desloca nada. Este teste trava os espelhos.
//
// Por que lê FONTE e não renderiza: HomeView arrasta hooks, supabase e
// framer-motion (mesma decisão da acess-onda1/onda2-contrato, cujo padrão
// este arquivo espelha). E altura em jsdom não existe (offsetHeight = 0) —
// o que se prova aqui é a GEOMETRIA declarada: as classes de proporção e
// padding do esqueleto são as mesmas do componente carregado.
//
// Quem mudar a geometria real (ProductCarousel, PremiumOffers, banner,
// barra de categorias) sem atualizar o espelho quebra aqui — e quem
// devolver o `return null` da seção durante o load também.
//
// RESSALVA 1 do PR #431 → DESENHO DA MEMÓRIA (frente cls-ressalva1-0409,
// laudo 6ab5s4 + mesa #476): esqueleto só onde há sinal de conteúdo —
// curada com productIds e new_arrivals sempre; offers/bestsellers
// derivadas por filtro reservam quando a MEMÓRIA da última visita dizia
// que havia conteúdo, e nada reservam quando dizia que não havia. O
// banner segue o mesmo princípio (memória dizia sem banner → esqueleto
// do banner não nasce). Primeira visita = aposta de hoje (develop).
import {
  ALTURA_CARTAO_LATERAL,
  ALTURA_SECAO_LATERAL,
} from "@/components/ui/custom/ofertas-lateral-altura";
import {
  ALTURA_CARTAO_DUPLO,
  ALTURA_SECAO_DUPLO,
  ALTURA_SECAO_DUPLO_UMA_FILEIRA,
} from "@/components/ui/custom/ofertas-lateral-duplo-altura";
import { describe, expect, it } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

// ── Caso comportamental (laudo edj3ka, E2): montar o HomeView DE VERDADE ──
// O teste de fonte acima é catraca contra deletar a guarda; este aqui prova
// o efeito no DOM — "sem ofertas → nenhum esqueleto de ofertas montado",
// literalmente. Mesmo padrão de produto-pausado-nao-aparece-na-vitrine.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, vi } from "vitest";

import type { Product, View } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// de produto-pausado-nao-aparece-na-vitrine.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const matchMediaStub = (consulta: string) => ({
  matches: false,
  media: consulta,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
});

let configDaLoja: Record<string, unknown> = {};
let configCarregada = true;
let catalogoComErro = false;
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: configDaLoja,
    isLoaded: configCarregada,
    catalogoErro: catalogoComErro,
  }),
}));

// Banners controláveis por caso: `bannersDaLoja.isLoaded` decide se o
// esqueleto do banner entra em cena (memória da última visita decide se
// ele NASCE).
let bannersDoMeio: unknown[] = [];
let posicoesComBannerPendente: ReadonlySet<string> | undefined;
let bannersDaLoja: { isLoaded: boolean; banners: unknown[] } = {
  isLoaded: true,
  banners: [],
};
vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    getBannersByPosition: (pos: string) => {
      if (pos === "home_top") return bannersDaLoja.banners;
      if (pos === "home_middle") return bannersDoMeio;
      return [];
    },
    isLoaded: bannersDaLoja.isLoaded,
    posicoesComBannerPendente,
  }),
}));

vi.mock("@/lib/supabase", () => {
  const consulta: Record<string, unknown> = {};
  consulta.select = () => consulta;
  consulta.eq = () => consulta;
  consulta.single = () => Promise.resolve({ data: null, error: null });
  return {
    supabase: {
      from: () => consulta,
      rpc: () => Promise.resolve({ data: false, error: null }),
      auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
      channel: () => ({
        on: () => ({ subscribe: () => ({}) }),
        subscribe: () => ({}),
      }),
      removeChannel: () => {},
    },
  };
});

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], isLoading: false }),
}));

vi.mock("@/components/ui/custom/CategoryFilter", () => ({
  CategoryFilter: () => null,
}));

vi.mock("@/components/ui/custom/ProductList", () => ({
  ProductList: () => null,
}));

// Marcador no lugar do cartão: o que se prova aqui é ONDE a home o desenha
// (com ou sem banner), não o texto dele.
vi.mock("@/components/ui/custom/FreeShippingBlock", () => ({
  FreeShippingBlock: () => <div data-testid="cartao-frete" />,
}));

vi.mock("@/components/ui/custom/ProductCarousel", () => ({
  ProductCarousel: ({ className }: { className?: string }) => (
    <div data-testid="carrossel-real" className={className} />
  ),
}));

const FONTES_HOME = import.meta.glob<string>("/src/views/customer/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

const FONTES_COMPONENTES = import.meta.glob<string>(
  "/src/components/**/*.tsx",
  { query: "?raw", import: "default", eager: true },
);

const FONTES_HOOKS = import.meta.glob<string>("/src/hooks/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});

const FONTES: Record<string, string> = {
  ...FONTES_HOME,
  ...FONTES_COMPONENTES,
  ...FONTES_HOOKS,
};

function fonte(caminho: string): string {
  // Acesso por CONTEÚDO, não por índice: FONTES com chave em variável
  // dispara `security/detect-object-injection` e subia o teto do
  // lint-ratchet. Padrão da casa (a-fabrica-do-whatsapp-morre-na-coluna):
  // Object.entries + find.
  const par = Object.entries(FONTES).find(([chave]) => chave === caminho);
  expect(par, `falta o fonte de ${caminho}`).toBeDefined();
  return par ? par[1] : "";
}

const HOME = "/src/views/customer/HomeView.tsx";
const PRODUCT_LIST = "/src/components/ui/custom/ProductList.tsx";
const PRODUCT_CARD = "/src/components/ui/custom/ProductCard.tsx";
const PRODUCT_CARD_SKELETON =
  "/src/components/ui/custom/ProductCardSkeleton.tsx";
const CATEGORY_FILTER = "/src/components/ui/custom/CategoryFilter.tsx";
const BANNER_CAROUSEL = "/src/components/ui/custom/BannerCarousel.tsx";
const PRODUCT_CAROUSEL = "/src/components/ui/custom/ProductCarousel.tsx";
const PREMIUM_OFFERS = "/src/components/ui/custom/PremiumOffers.tsx";
const INFO_BLOCK = "/src/components/ui/custom/InfoBlockCarousel.tsx";
const FREE_SHIPPING_BLOCK = "/src/components/ui/custom/FreeShippingBlock.tsx";

describe("o glob casou os arquivos da home (nada de prova vazia)", () => {
  const esperados = [
    HOME,
    PRODUCT_LIST,
    PRODUCT_CARD,
    PRODUCT_CARD_SKELETON,
    CATEGORY_FILTER,
    BANNER_CAROUSEL,
    PRODUCT_CAROUSEL,
    PREMIUM_OFFERS,
    INFO_BLOCK,
    FREE_SHIPPING_BLOCK,
  ];
  it("os 10 fontes existem no glob", () => {
    for (const caminho of esperados) {
      expect(FONTES, `falta o fonte de ${caminho}`).toHaveProperty(caminho);
    }
  });
});

describe("banner do topo: o esqueleto tem a geometria do banner real", () => {
  // 30/10/2026 (medição da vitrine da Savy): a arte de 1200x600 (2:1, o que o
  // painel recomenda) aparecia cortada porque a caixa era 4:1 do tablet para
  // cima e tinha altura mínima fixa de 200px no celular. Agora a caixa é 2:1
  // em toda largura, sem altura mínima; no computador ela para de crescer em
  // 1040px de largura (520px de altura) para não empurrar o catálogo para fora
  // da primeira tela.
  it("o banner real é 2/1 em toda largura, sem altura mínima e com largura máxima no computador", () => {
    const real = fonte(BANNER_CAROUSEL);
    expect(real).toContain("aspect-[2/1]");
    expect(real).toContain("md:max-w-[1040px]");
    expect(real).not.toContain("md:aspect-[4/1]");
    expect(real).not.toContain("minHeight");
  });

  it("o esqueleto do banner na home replica a mesma geometria", () => {
    const home = fonte(HOME);
    expect(home).toContain("aspect-[2/1]");
    expect(home).toContain("md:max-w-[1040px]");
    expect(home).not.toContain("md:aspect-[4/1]");
    expect(home).not.toMatch(/minHeight: "200px"/);
  });
});

describe("bloco de frete: altura estável da primeira pintura ao config", () => {
  it("esqueleto e os dois ramos do cartão reservam 172px sem cortar texto", () => {
    const home = fonte(HOME);
    const frete = fonte(FREE_SHIPPING_BLOCK);
    expect(home).toMatch(/const blocoFrete = configLoaded \?/);
    expect(home).toContain('config.freeShippingCardStyle === "compacto"');
    expect(home).toContain(
      '"h-[66px] rounded-[18px]" : "h-[172px] rounded-[24px]"',
    );
    expect(frete).toContain("min-h-[66px]");
    expect(frete).toContain("rounded-[18px]");
    expect(home).toContain("w-full animate-pulse bg-zinc-100");
    expect(frete.match(/min-h-\[172px\]/g)).toHaveLength(2);
    expect(frete).toContain("size-10");
    expect(frete).not.toMatch(/truncate|line-clamp|text-overflow/);
  });

  it("o bloco real carregado continua vindo pelo InfoBlockCarousel", () => {
    const home = fonte(HOME);
    expect(home).toMatch(
      /<InfoBlockCarousel>\s*<FreeShippingBlock onNavigate=\{onNavigate\} \/>\s*<\/InfoBlockCarousel>/,
    );
    // O esqueleto do frete espelha o wrapper do InfoBlockCarousel real
    // (mt-2 + px-4) para a troca não mudar nem margem.
    const info = fonte(INFO_BLOCK);
    expect(info).toContain('className="relative mt-2 w-full px-4 lg:px-0"');
    expect(home).toContain('className="relative mt-2 w-full px-4 lg:px-0"');
  });
});

describe("seções da home: esqueleto durante o load (87% do salto)", () => {
  it("seção vazia durante o load renderiza ESQUELETO, não null", () => {
    const home = fonte(HOME);
    // O ramo antigo era `if (secProducts.length === 0) return null;` —
    // a seção nascia depois do load e empurrava o Catálogo ~0,676 de CLS.
    // (Ressalva 1: este ramo agora é alcançável só com sinal de conteúdo
    // — ver describe abaixo.)
    expect(home).toMatch(
      /if \(secProducts\.length === 0\) \{\s*\n\s*if \(!isLoading\) return null;/,
    );
    expect(home).toContain(
      "<SecaoOfertasEsqueleto\n                key={section.id}\n                layout={layout}",
    );
    expect(home).toContain("<SecaoCarrosselEsqueleto key={section.id} />");
  });

  it("memória dizia sem ofertas → nenhum esqueleto de ofertas montado (laudo 6ab5s4)", () => {
    const home = fonte(HOME);
    // offers/bestsellers nascem de FILTRO sobre os produtos: o único sinal
    // antes dos dados é a MEMÓRIA da última visita (localStorage síncrono,
    // lido no primeiro render). A última visita sem ofertas = a próxima
    // também não reserva — o esqueleto de ~600px não nasce para morrer.
    // Primeira visita (sem memória) reserva: aposta de hoje (develop).
    expect(home).toMatch(
      /const secaoCurada =\s*\n\s*!!section\.productIds && section\.productIds\.length > 0;/,
    );
    // Desde que Lançamentos só mostra produto à venda e com foto, ele também
    // nasce de filtro: a seção não curada, qualquer que seja, consulta a memória.
    expect(home).toContain("const derivadaPorFiltro = !secaoCurada;");
    expect(home).toMatch(
      /const ultimaVisitaTinhaConteuto =\s*\n\s*section\.id === "offers"\s*\n\s*\? memoriaDaUltimaVisita\?\.temOfertas\s*\n\s*: section\.id === "bestsellers"\s*\n\s*\? memoriaDaUltimaVisita\?\.temBestsellers\s*\n\s*: memoriaDaUltimaVisita\?\.temLancamentos;/,
    );
    // A guarda devolve null DEPOIS do !isLoading e ANTES de qualquer
    // esqueleto: a ordem no fonte é parte do contrato (guarda solta no
    // fim não protege ninguém).
    const idxIsLoading = home.indexOf("if (!isLoading) return null;");
    const idxGuarda = home.indexOf(
      "if (derivadaPorFiltro && ultimaVisitaTinhaConteuto === false)",
    );
    const idxEsqueletoOfertas = home.indexOf(
      "<SecaoOfertasEsqueleto\n                key={section.id}\n                layout={layout}",
    );
    expect(idxIsLoading).toBeGreaterThan(-1);
    expect(idxGuarda).toBeGreaterThan(idxIsLoading);
    expect(idxEsqueletoOfertas).toBeGreaterThan(idxGuarda);
  });

  it("banner: memória dizia sem banner → esqueleto do banner não nasce", () => {
    const home = fonte(HOME);
    // O colapso do esqueleto do banner em loja sem banner é o defeito
    // dominante medido (0,33-0,53 de CLS, ressalva 2 do laudo 2228): quem
    // já visitou a loja e ela não tinha banner não ganha o esqueleto —
    // quando `bannersLoaded` confirmar o vazio, nada colapsa.
    expect(home).toMatch(
      /memoriaDaUltimaVisita !== null &&\s*!memoriaDaUltimaVisita\.temBanner \?\s*\(\s*blocoFreteSemBanner\s*\) : \(/,
    );
    // E a memória é gravada quando dados e banners da visita resolveram.
    expect(home).toMatch(
      /if \(isLoading \|\| !bannersLoaded \|\| !configLoaded\) return;\s*\n\s*gravarMemoriaDaHome\(\{/,
    );
    // Parecer b7yj9l: memória tem validade (7 dias) — velha demais é
    // descartada e a home cai na aposta de hoje.
    const hook = fonte("/src/hooks/useMemoriaDaHome.ts");
    expect(hook).toMatch(/VALIDADE_MS = 7 \* 24 \* 60 \* 60 \* 1000/);
    expect(hook).toMatch(
      /if \(Date\.now\(\) - gravadoEm > VALIDADE_MS\) return null;/,
    );
  });

  it("seção curada (productIds) e new_arrivals continuam reservando espaço", () => {
    const home = fonte(HOME);
    // Conteúdo PREVISÍVEL mantém esqueleto: curada tem productIds
    // escolhidos pela lojista; new_arrivals acompanha o Catálogo (se a
    // loja tem produto ativo, tem lançamentos). O esqueleto de ofertas
    // segue vivo para a offers CURADA — a troca esqueleto→PremiumOffers
    // real continua 1:1.
    expect(home).toMatch(
      /section\.productIds && section\.productIds\.length > 0/,
    );
    expect(home).toContain("function SecaoOfertasEsqueleto(");
    expect(home).toContain("function SecaoCarrosselEsqueleto() {");
  });

  it("esqueleto de carrossel espelha o padding do ProductCarousel real", () => {
    const home = fonte(HOME);
    const real = fonte(PRODUCT_CAROUSEL);
    // Container real: px-5 sm:px-6 py-4; header: mb-6; faixa: pb-2;
    // card: w-[260px] com py-2 — tudo presente no esqueleto.
    expect(real).toContain('"px-5 sm:px-6 py-4 overflow-hidden"');
    expect(home).toContain('"overflow-hidden px-5 py-4 sm:px-6 lg:px-0"');
    expect(real).toContain('"mb-6 flex flex-col"');
    expect(home).toContain('"mb-6 flex flex-col"');
    expect(real).toContain("scroll-smooth pb-2");
    expect(home).toContain('"flex pb-2"');
    expect(real).toContain('"flex-shrink-0 w-[260px] py-2 flex flex-col"');
    expect(home).toContain(
      '"w-[260px] flex-shrink-0 py-2 lg:w-[calc((100%-48px)/4)] xl:w-[calc((100%-64px)/5)]"',
    );
  });

  it("esqueleto de ofertas espelha a moldura do PremiumOffers real", () => {
    const home = fonte(HOME);
    const real = fonte(PREMIUM_OFFERS);
    // O container real carrega as classes de padding no meio de um
    // bg-gradient (string maior); o esqueleto as replica literal.
    expect(real).toContain("px-5 py-4 sm:px-6");
    expect(home).toContain('"px-5 py-4 sm:px-6 lg:px-0"');
    // Header compacto (mb-4 + text-xl leading-none = 20px → h-5) e a
    // moldura do embla (-mx-1 -my-3 px-1 py-3 + p-1.5).
    expect(real).toContain('"relative z-10 mb-4 flex items-center');
    expect(home).toContain('"mb-4 flex items-center justify-between gap-3"');
    expect(real).toContain('"-mx-1 -my-3 w-full cursor-grab');
    expect(home).toContain(
      '"-mx-1 -my-3 w-full px-1 py-3 lg:mx-auto lg:max-w-[800px]"',
    );
    expect(real).toContain('"flex min-w-0 flex-[0_0_100%] flex-col p-1.5"');
    expect(home).toContain('"flex min-w-0 flex-[0_0_100%] flex-col p-1.5"');
    // Dots: cada bolinha dentro de um alvo de toque de 44 px (size-11) + mb-1;
    // o esqueleto reserva a mesma altura para a tela nao pular.
    expect(real).toContain('"mb-1 flex items-center justify-center"');
    expect(home).toContain('"mb-1 flex items-center justify-center"');
    expect(real).toContain("size-11 items-center justify-center");
    expect(home).toContain('"flex size-11 items-center justify-center"');
  });

  it("cabeçalho do esqueleto do hero reserva os 44px do botão (coração) do real", () => {
    // jsdom não mede layout; a medição em pixels (real 57px = botão 44 +
    // pb-3 12 + borda 1) foi feita à parte, em navegador. Aqui se prova
    // que o esqueleto declara as mesmas classes de altura/padding.
    const home = fonte(HOME);
    const real = fonte(PREMIUM_OFFERS);
    const botao = fonte("/src/components/ui/custom/BotaoDeFavorito.tsx");
    expect(botao).toContain("size-11");
    expect(real).toContain("border-b border-zinc-100/50 pb-3");
    const esq = home.slice(home.indexOf("function HeroOfertaEsqueleto"));
    expect(esq).toContain("border-b border-zinc-100/50 pb-3");
    expect(esq).toMatch(
      /<div className="flex min-h-11 w-full items-center justify-center">\s*<Skeleton className="h-\[21px\] w-44 rounded-full" \/>/,
    );
  });
});

describe("catálogo: o esqueleto do card reserva a mesma proporção do real", () => {
  it("a grade de esqueletos mora no ProductList com a mesma classe da grade real", () => {
    const src = fonte(PRODUCT_LIST);
    expect(src).toMatch(/if \(isLoading\) \{/);
    expect(src).toContain("[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (");
    // A grade de esqueleto e a grade real compartilham a MESMA classe de
    // grid (2 colunas no mobile) — mesma largura de card, mesma coluna.
    expect(src).toContain(
      '"grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4"',
    );
  });

  it("imagem do esqueleto e imagem do card real têm a MESMA proporção 4/5", () => {
    const skel = fonte(PRODUCT_CARD_SKELETON);
    const real = fonte(PRODUCT_CARD);
    expect(skel).toContain("aspect-[4/5]");
    expect(real).toContain("relative aspect-[4/5]");
  });
});

describe("barra de categorias: altura estável sem dados", () => {
  it("o esqueleto dos blocos espelha a altura dos botões reais", () => {
    const src = fonte(CATEGORY_FILTER);
    // Wrapper do esqueleto = wrapper real (flex w-full items-center).
    expect(src).toMatch(
      /<div\s+role="status"\s+className="flex w-full items-center"/,
    );
    // Faixa compartilhada e blocos de 80px nos dois estados.
    expect(src.split("className={FAIXA}").length - 1).toBe(2);
    expect(src.split("h-[80px] w-[68px]").length - 1).toBe(2);
    expect(src.split("size-12").length - 1).toBe(2);
    expect(src.split("rounded-2xl").length - 1).toBe(2);
    expect(src).toContain("overscroll-x-contain");
  });
});

// ── Comportamental (laudo edj3ka E2 + desenho da memória 6ab5s4): montar ───
// o HomeView de verdade e olhar o DOM. O teste de fonte acima é a catraca;
// este é a prova de efeito — quem volta à loja não vê esqueleto nascer para
// morrer; primeira visita vê exatamente o que o build de hoje mostra.
describe("memória da última visita, comportamental: o DOM durante o load", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    configDaLoja = {};
    configCarregada = true;
    catalogoComErro = false;
    bannersDaLoja = { isLoaded: true, banners: [] };
    bannersDoMeio = [];
    posicoesComBannerPendente = undefined;
    // O jsdom deste runner não entrega localStorage funcional (o hook lê
    // dentro de try/catch e cairia sempre em "1ª visita"): um fake por
    // caso dá o storage que os casos de memória precisam.
    const dados = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => dados.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        dados.set(chave, String(valor));
      },
      removeItem: (chave: string) => {
        dados.delete(chave);
      },
    });
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("matchMedia", matchMediaStub);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    window.localStorage.removeItem("ikcous_home_memoria");
    vi.unstubAllGlobals();
  });

  const semearMemoria = (memoria: {
    temBanner: boolean;
    temBannerMeio?: unknown;
    temOfertas: boolean;
    temBestsellers: boolean;
    layoutOfertas?: "padrao" | "compacto" | "lateral" | "lateral-duplo";
    qtdOfertas?: unknown;
  }) => {
    window.localStorage.setItem(
      "ikcous_home_memoria",
      JSON.stringify({ ...memoria, gravadoEm: Date.now() }),
    );
  };

  const montar = async (products: Product[], isLoading = false) => {
    const { HomeView } = await import("@/views/customer/HomeView");
    await act(async () => {
      raiz.render(
        <HomeView
          products={products}
          favorites={[]}
          onToggleFavorite={() => {}}
          onProductClick={() => {}}
          onNavigate={(_view: View) => {}}
          searchQuery=""
          isLoading={isLoading}
          selectedCategory="Todas"
          onCategoryChange={() => {}}
          sortBy="default"
          onSortByChange={() => {}}
        />,
      );
    });
  };

  const criarProduto = (
    overrides: Partial<Product> & { id: string },
  ): Product => ({
    name: overrides.id,
    description: "produto de teste",
    price: 100,
    images: ["https://cdn.exemplo/foto.jpg"],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  });

  it.each([0, 1, 2, 3, 4])(
    "%i produtos: carrossel vazio some, poucos produtos começam alinhados ao título",
    async (quantidade) => {
      configDaLoja = {
        homeSections: [
          { id: "new_arrivals", title: "Novidades", active: true },
        ],
      };
      await montar(
        Array.from({ length: quantidade }, (_, i) =>
          criarProduto({ id: String(i) }),
        ),
      );
      const carrossel = hospedeiro.querySelector<HTMLElement>(
        '[data-testid="carrossel-real"]',
      );
      if (quantidade === 0) {
        expect(carrossel).toBeNull();
      } else {
        expect(carrossel).not.toBeNull();
        expect(
          carrossel?.className.includes(
            "lg:[&_.snap-mandatory]:justify-center",
          ),
        ).toBe(false);
      }
    },
  );

  const esqueletoDeOfertas = () =>
    hospedeiro.querySelector<HTMLElement>('[data-testid="esqueleto-ofertas"]');
  const esqueletoDeCarrossel = () =>
    hospedeiro.querySelector('[data-testid="esqueleto-carrossel"]');
  const esqueletoDeBanner = () =>
    hospedeiro.querySelector('[data-testid="esqueleto-banner"]');

  it.each([
    ["home_top", "esqueleto-banner"],
    ["home_middle", "esqueleto-banner-meio"],
    ["home_bottom", "esqueleto-banner-rodape"],
  ])(
    "reserva %s enquanto o único produto é consultado e solta se pausado",
    async (posicao, idDaReserva) => {
      semearMemoria({
        temBanner: false,
        temBannerMeio: false,
        temOfertas: false,
        temBestsellers: false,
      });
      bannersDaLoja = { isLoaded: true, banners: [] };
      posicoesComBannerPendente = new Set([posicao]);
      await montar([]);

      const reserva = () =>
        hospedeiro.querySelector(`[data-testid="${idDaReserva}"]`);
      expect(reserva()).not.toBeNull();
      const geometria = reserva()?.matches(".w-full.animate-pulse")
        ? reserva()
        : reserva()?.firstElementChild;
      expect(geometria?.className).toContain("aspect-[2/1]");
      expect(geometria?.className).toContain("lg:aspect-[4/1]");
      expect(
        hospedeiro.querySelector('[aria-label="Destaques e Promoções"]'),
      ).toBeNull();

      posicoesComBannerPendente = undefined;
      await montar([]);
      expect(reserva()).toBeNull();
    },
  );

  it.each([
    ["home_top", "temBanner"],
    ["home_middle", "temBannerMeio"],
  ])(
    "só grava que não há banner em %s depois da consulta",
    async (posicao, campo) => {
      semearMemoria({
        temBanner: true,
        temBannerMeio: true,
        temOfertas: false,
        temBestsellers: false,
      });
      const memoria = () =>
        JSON.parse(window.localStorage.getItem("ikcous_home_memoria") ?? "{}");

      posicoesComBannerPendente = new Set([posicao]);
      await montar([]);
      expect(memoria()).toHaveProperty(campo, true);

      // A consulta terminou sem um produto que possa aparecer.
      posicoesComBannerPendente = undefined;
      await montar([]);
      expect(memoria()).toHaveProperty(campo, false);
    },
  );

  it("mostra o banner de categoria sem esperar outro de produto na mesma posição", async () => {
    bannersDaLoja = {
      isLoaded: true,
      banners: [
        {
          id: "categoria",
          title: "Bolsas",
          imageUrl: "https://example.com/bolsas.jpg",
          link: "/?category=Bolsas",
          position: "home_top",
          active: true,
        },
      ],
    };
    posicoesComBannerPendente = new Set(["home_top"]);
    await montar([]);
    expect(esqueletoDeBanner()).toBeNull();
    expect(
      hospedeiro.querySelector('[aria-label="1 de 1: Bolsas"]'),
    ).not.toBeNull();
  });

  it.each([
    [false, false],
    [true, true],
    [undefined, true],
    ["false", true],
  ])(
    "memória de banner do meio %s: reserva espaço = %s",
    async (temBannerMeio, reserva) => {
      semearMemoria({
        temBanner: false,
        temBannerMeio,
        temOfertas: false,
        temBestsellers: false,
      });
      bannersDaLoja = { isLoaded: false, banners: [] };
      await montar([]);
      const esqueleto = hospedeiro.querySelector(
        '[data-testid="esqueleto-banner-meio"]',
      );
      expect(esqueleto !== null).toBe(reserva);
      if (reserva) {
        expect(esqueleto?.className).toContain("aspect-[2/1]");
        expect(esqueleto?.className).toContain("w-full");
        expect(esqueleto?.className).toContain("md:max-w-[1040px]");
        expect(classesDoCelular(esqueleto?.className ?? "")).not.toContain(
          "rounded-",
        );
        expect(esqueleto?.parentElement?.className).toBe("w-full py-4");
      }
    },
  );

  it("banner do meio recebido da rede aparece mesmo com memória vazia e atualiza a próxima visita", async () => {
    semearMemoria({
      temBanner: false,
      temBannerMeio: false,
      temOfertas: false,
      temBestsellers: false,
    });
    bannersDaLoja = { isLoaded: false, banners: [] };
    await montar([]);
    expect(
      hospedeiro.querySelector(
        '[role="region"][aria-label="Destaques e Promoções"]',
      ),
    ).toBeNull();
    bannersDoMeio = [
      {
        id: "banner-meio",
        title: "Novidades do meio da loja",
        imageUrl: "https://example.com/banner-meio.jpg",
        position: "home_middle",
        active: true,
        order: 1,
      },
    ];
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([]);
    expect(
      hospedeiro.querySelector(
        '[role="region"][aria-label="Destaques e Promoções"] [aria-label="1 de 1: Novidades do meio da loja"]',
      ),
    ).not.toBeNull();
    expect(
      JSON.parse(window.localStorage.getItem("ikcous_home_memoria")!)
        .temBannerMeio,
    ).toBe(true);
  });

  it("grava ausência de banner do meio quando a rede resolve", async () => {
    await montar([]);
    expect(
      JSON.parse(window.localStorage.getItem("ikcous_home_memoria")!)
        .temBannerMeio,
    ).toBe(false);
  });

  it("1ª visita (sem memória): esqueleto de ofertas nasce — aposta de hoje (develop)", async () => {
    // Primeira visita: localStorage sem snapshot. O comportamento é o do
    // build atual da develop: banner e ofertas reservam espaço otimista.
    bannersDaLoja = { isLoaded: false, banners: [] };
    await montar([], true);

    expect(esqueletoDeOfertas()).not.toBeNull();
    expect(esqueletoDeCarrossel()).not.toBeNull();
    expect(esqueletoDeBanner()).not.toBeNull();
  });

  it("Compacto reserva 392 px mínimos já no primeiro desenho sem config, pela memória síncrona", async () => {
    configCarregada = false;
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
      layoutOfertas: "compacto",
    });
    await montar([], true);
    expect(esqueletoDeOfertas()?.className).toContain("min-h-[392px]");
    expect(
      esqueletoDeOfertas()?.querySelectorAll("[data-cartao-esqueleto]"),
    ).toHaveLength(3);
    expect(
      esqueletoDeOfertas()?.querySelector("[data-cartao-esqueleto]")?.className,
    ).toContain("min-h-[290px]");
    expect(
      JSON.parse(window.localStorage.getItem("ikcous_home_memoria")!)
        .layoutOfertas,
    ).toBe("compacto");
    configDaLoja = {
      homeSections: [
        { id: "offers", title: "Ofertas", active: true, layout: "compacto" },
      ],
    };
    configCarregada = true;
    await montar([], true);
    expect(esqueletoDeOfertas()?.className).toContain("min-h-[392px]");
  });

  it("Lateral reserva o mesmo espaço do cartão Lateral já no primeiro desenho (memória e config)", async () => {
    configCarregada = false;
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
      layoutOfertas: "lateral",
    });
    await montar([], true);
    expect(esqueletoDeOfertas()?.style.minHeight).toBe(
      `${ALTURA_SECAO_LATERAL}px`,
    );
    expect(
      esqueletoDeOfertas()?.querySelector<HTMLElement>(
        "[data-cartao-esqueleto]",
      )?.style.height,
    ).toBe(`${ALTURA_CARTAO_LATERAL}px`);
    configDaLoja = {
      homeSections: [
        { id: "offers", title: "Ofertas", active: true, layout: "lateral" },
      ],
    };
    configCarregada = true;
    await montar([], true);
    expect(esqueletoDeOfertas()?.style.minHeight).toBe(
      `${ALTURA_SECAO_LATERAL}px`,
    );
  });

  it("layout desconhecido na config cai no Padrão", async () => {
    configDaLoja = {
      homeSections: [
        { id: "offers", title: "Ofertas", active: true, layout: "xyz" },
      ],
    };
    configCarregada = true;
    await montar([], true);
    expect(esqueletoDeOfertas()?.style.minHeight).not.toBe(
      `${ALTURA_SECAO_LATERAL}px`,
    );
    expect(esqueletoDeOfertas()?.className).not.toContain("min-h-[392px]");
  });

  it("sem memória nem config mantém o Padrão; config Compacta reserva 392 px mínimos", async () => {
    configCarregada = false;
    await montar([], true);
    expect(esqueletoDeOfertas()?.className).not.toContain("min-h-[392px]");
    configDaLoja = {
      homeSections: [
        { id: "offers", title: "Ofertas", active: true, layout: "compacto" },
      ],
    };
    configCarregada = true;
    await montar([], true);
    expect(esqueletoDeOfertas()?.className).toContain("min-h-[392px]");
  });

  it("a config resolvida vence a memória e grava o novo layout para a próxima visita", async () => {
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
      layoutOfertas: "compacto",
    });
    configDaLoja = {
      homeSections: [
        { id: "offers", title: "Ofertas", active: true, layout: "padrao" },
      ],
    };
    await montar([], true);
    expect(esqueletoDeOfertas()?.className).not.toContain("min-h-[392px]");
    await montar([criarProduto({ id: "p", originalPrice: 130 })], false);
    expect(
      JSON.parse(window.localStorage.getItem("ikcous_home_memoria")!)
        .layoutOfertas,
    ).toBe("padrao");
  });

  it("config não resolvida não apaga a memória Compacta mesmo com produtos e banners prontos", async () => {
    configCarregada = false;
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
      layoutOfertas: "compacto",
    });
    await montar([criarProduto({ id: "p", originalPrice: 130 })], false);
    expect(
      JSON.parse(window.localStorage.getItem("ikcous_home_memoria")!)
        .layoutOfertas,
    ).toBe("compacto");
  });

  it("volta a loja SEM ofertas e SEM banner: nenhum esqueleto de ofertas/banner nasce", async () => {
    // Quem volta não vê nada nascer para morrer: a memória dizia que não
    // tinha banner nem ofertas — os esqueletos não montam; quando os dados
    // confirmarem o vazio, NADA colapsa. O carrossel de lançamentos segue
    // reservando (new_arrivals tem sinal de conteúdo) — controle negativo.
    semearMemoria({
      temBanner: false,
      temOfertas: false,
      temBestsellers: false,
    });
    bannersDaLoja = { isLoaded: false, banners: [] };
    await montar([], true);

    expect(esqueletoDeOfertas()).toBeNull();
    expect(esqueletoDeBanner()).toBeNull();
    expect(esqueletoDeCarrossel()).not.toBeNull();
  });

  it("loja SEM banner (confirmado pela rede): o cartão de frete grátis aparece na página inicial", async () => {
    configDaLoja = { freeShippingMin: 350 };
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([]);

    expect(
      hospedeiro.querySelector('[data-testid="cartao-frete"]'),
    ).not.toBeNull();
  });

  it("loja SEM banner pela memória da última visita: o cartão aparece sem esperar a rede", async () => {
    configDaLoja = { freeShippingMin: 350 };
    semearMemoria({
      temBanner: false,
      temOfertas: false,
      temBestsellers: false,
    });
    bannersDaLoja = { isLoaded: false, banners: [] };
    await montar([], true);

    expect(esqueletoDeBanner()).toBeNull();
    expect(
      hospedeiro.querySelector('[data-testid="cartao-frete"]'),
    ).not.toBeNull();
  });

  it("loja SEM banner e SEM frete grátis: a página não ganha caixa vazia no lugar do cartão", async () => {
    configDaLoja = { freeShippingMin: 0 };
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([]);

    expect(hospedeiro.querySelector('[data-testid="cartao-frete"]')).toBeNull();
    expect(hospedeiro.querySelector(".mb-2.w-full:empty")).toBeNull();
  });

  it("loja SEM banner e configuração ainda não chegou: nada de cartão nem de esqueleto (a página não reserva o que talvez não exista)", async () => {
    configCarregada = false;
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([]);

    expect(hospedeiro.querySelector('[data-testid="cartao-frete"]')).toBeNull();
    expect(hospedeiro.querySelector(".animate-pulse.bg-zinc-100")).toBeNull();
  });

  it("volta a loja COM ofertas: esqueleto de ofertas reserva (troca 1:1, sem nascimento)", async () => {
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
    });
    bannersDaLoja = { isLoaded: false, banners: [] };
    await montar([], true);

    expect(esqueletoDeOfertas()).not.toBeNull();
  });

  it("com ofertas na mão: a seção real nasce, sem esqueleto", async () => {
    // Dados já chegaram (products é prop): a seção offers renderiza o
    // PremiumOffers de verdade, com o título — nunca o esqueleto.
    const comOferta = criarProduto({ id: "p-oferta", originalPrice: 130 });
    await montar([comOferta], true);

    expect(hospedeiro.textContent).toContain("Ofertas Imperdíveis");
    expect(esqueletoDeOfertas()).toBeNull();
  });

  it("memória velha (mais de 7 dias) é descartada — cai na aposta de hoje", async () => {
    // Parecer b7yj9l: memória velha é a que mais mente (lojista criou
    // banner/promoção desde então). Sem validade, o estado divergente
    // duraria para sempre; com 7 dias, o pior caso dura uma semana.
    window.localStorage.setItem(
      "ikcous_home_memoria",
      JSON.stringify({
        temBanner: false,
        temOfertas: false,
        temBestsellers: false,
        gravadoEm: Date.now() - 8 * 24 * 60 * 60 * 1000,
      }),
    );
    bannersDaLoja = { isLoaded: false, banners: [] };
    await montar([], true);

    // Memória expirada = 1ª visita: esqueleto de ofertas nasce (aposta de
    // hoje), igual ao develop.
    expect(esqueletoDeOfertas()).not.toBeNull();
  });

  it("memória sem gravadoEm (ou corrompida) é descartada — falha FECHADA (laudo 1ejbs7, R2)", async () => {
    // O laudo pediu o endurecimento: registro sem gravadoEm, truncado ou
    // gravado por versão anterior NÃO pode sobreviver à validade. O disco
    // falha fechado (`Number(memo.gravadoEm) || 0` → 0 → "muito velho" →
    // null); este teste trava a regressão.
    for (const bruto of [
      JSON.stringify({
        temBanner: false,
        temOfertas: false,
        temBestsellers: false,
      }),
      '{"temBanner":false,"temOfertas"', // truncado
    ]) {
      window.localStorage.setItem("ikcous_home_memoria", bruto);
      bannersDaLoja = { isLoaded: false, banners: [] };
      await montar([], true);

      // Inválida = 1ª visita: aposta de hoje.
      expect(esqueletoDeOfertas()).not.toBeNull();
    }
  });

  // ── Lateral em duas fileiras: a faixa tem 2 fileiras (318px) com 2+ ofertas e 1 fileira (206px) com 1 só;
  // quem decide o esqueleto, antes dos dados chegarem, é a memória da última visita (quantas ofertas havia).
  const memoriaGravada = () =>
    JSON.parse(window.localStorage.getItem("ikcous_home_memoria") ?? "{}");
  const configDuplo = (extra: Record<string, unknown> = {}) => {
    configDaLoja = {
      homeSections: [
        {
          id: "offers",
          title: "Ofertas",
          active: true,
          layout: "lateral-duplo",
          ...extra,
        },
      ],
    };
  };

  it("Lateral em duas fileiras, 1ª visita sem quantidade na memória: reserva as duas fileiras (318px)", async () => {
    configCarregada = false;
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
      layoutOfertas: "lateral-duplo",
    });
    await montar([], true);
    expect(esqueletoDeOfertas()?.style.minHeight).toBe(
      `${ALTURA_SECAO_DUPLO}px`,
    );
    const cartoes = esqueletoDeOfertas()?.querySelectorAll<HTMLElement>(
      "[data-cartao-esqueleto]",
    );
    expect(cartoes).toHaveLength(4);
    expect(cartoes?.[0].style.height).toBe(`${ALTURA_CARTAO_DUPLO}px`);
  });

  it("Lateral em duas fileiras: a última visita tinha 1 oferta -> o esqueleto reserva UMA fileira (206px), a página não pula", async () => {
    configCarregada = false;
    semearMemoria({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
      layoutOfertas: "lateral-duplo",
      qtdOfertas: 1,
    });
    await montar([], true);
    expect(esqueletoDeOfertas()?.style.minHeight).toBe(
      `${ALTURA_SECAO_DUPLO_UMA_FILEIRA}px`,
    );
    expect(
      esqueletoDeOfertas()?.querySelectorAll("[data-cartao-esqueleto]"),
    ).toHaveLength(1);
  });

  it.each([2, 3, 9])(
    "Lateral em duas fileiras: a última visita tinha %i ofertas -> duas fileiras (318px)",
    async (qtd) => {
      configCarregada = false;
      semearMemoria({
        temBanner: false,
        temOfertas: true,
        temBestsellers: false,
        layoutOfertas: "lateral-duplo",
        qtdOfertas: qtd,
      });
      await montar([], true);
      expect(esqueletoDeOfertas()?.style.minHeight).toBe(
        `${ALTURA_SECAO_DUPLO}px`,
      );
    },
  );

  it.each([["x"], [-1], [null], [0], [1.5], [Number.NaN]])(
    "memória com quantidade inválida (%j) é ignorada: aposta das duas fileiras, sem erro",
    async (qtd) => {
      configCarregada = false;
      semearMemoria({
        temBanner: false,
        temOfertas: true,
        temBestsellers: false,
        layoutOfertas: "lateral-duplo",
        qtdOfertas: qtd,
      });
      await montar([], true);
      expect(esqueletoDeOfertas()?.style.minHeight).toBe(
        `${ALTURA_SECAO_DUPLO}px`,
      );
    },
  );

  it("config com layout lateral-duplo reserva o esqueleto novo mesmo sem memória", async () => {
    configDuplo();
    configCarregada = true;
    await montar([], true);
    expect(esqueletoDeOfertas()?.style.minHeight).toBe(
      `${ALTURA_SECAO_DUPLO}px`,
    );
  });

  it("a visita carregada grava o layout e QUANTAS ofertas a faixa mostrou (1, várias, e o corte do maxItems)", async () => {
    configDuplo();
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([criarProduto({ id: "a", originalPrice: 130 })], false);
    expect(memoriaGravada()).toMatchObject({
      layoutOfertas: "lateral-duplo",
      temOfertas: true,
      qtdOfertas: 1,
    });
    const cinco = ["a", "b", "c", "d", "e"].map((id) =>
      criarProduto({ id, originalPrice: 130 }),
    );
    await montar(cinco, false);
    expect(memoriaGravada().qtdOfertas).toBe(5);
    // A lojista limitou a faixa a 1 item: o que aparece é 1, não 5.
    configDuplo({ maxItems: 1 });
    await montar(cinco, false);
    expect(memoriaGravada().qtdOfertas).toBe(1);
    // Faixa curada à mão: conta os escolhidos que estão à venda (o pausado não aparece).
    configDuplo({ productIds: ["a", "b", "inexistente"] });
    await montar(cinco, false);
    expect(memoriaGravada().qtdOfertas).toBe(2);
  });

  it("sem nenhuma oferta a memória grava 0 e a próxima visita não reserva esqueleto de ofertas", async () => {
    configDuplo();
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([criarProduto({ id: "sem-oferta" })], false);
    expect(memoriaGravada()).toMatchObject({
      temOfertas: false,
      qtdOfertas: 0,
    });
  });

  it("carga que FALHOU (catalogoErro) não apaga a memória da última visita", async () => {
    // Rede caiu: o catálogo vem vazio, mas isso não é "a loja não tem
    // ofertas". Regravar aqui trocaria os três true por false e a próxima
    // visita (já com rede) perderia o esqueleto reservado -- salto de layout.
    semearMemoria({
      temBanner: true,
      temOfertas: true,
      temBestsellers: true,
    });
    catalogoComErro = true;
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([], false);

    expect(memoriaGravada()).toMatchObject({
      temBanner: true,
      temOfertas: true,
      temBestsellers: true,
    });
  });

  it("controle: carga que deu CERTO e veio vazia grava a ausência (sem erro)", async () => {
    semearMemoria({
      temBanner: true,
      temOfertas: true,
      temBestsellers: true,
    });
    catalogoComErro = false;
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([], false);

    expect(memoriaGravada()).toMatchObject({
      temBanner: false,
      temOfertas: false,
      temBestsellers: false,
    });
  });

  it("a visita carregada grava a memória para a próxima", async () => {
    // isLoading=false + banners carregados: os três booleanos da home viva
    // viram o snapshot da próxima visita.
    const comOferta = criarProduto({ id: "p-oferta", originalPrice: 130 });
    bannersDaLoja = { isLoaded: true, banners: [] };
    await montar([comOferta], false);

    const bruto = window.localStorage.getItem("ikcous_home_memoria");
    expect(bruto).not.toBeNull();
    expect(JSON.parse(bruto!)).toMatchObject({
      temBanner: false,
      temOfertas: true,
      temBestsellers: false,
    });
  });
});
