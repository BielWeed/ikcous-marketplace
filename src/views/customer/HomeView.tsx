import { RodapeDasPoliticas } from "@/components/politicas/RodapeDasPoliticas";
import { AvisoDePedidoAguardandoPagamentoDaConta } from "@/components/ui/custom/AvisoDePedidoAguardandoPagamentoDaConta";
import { BannerCarousel } from "@/components/ui/custom/BannerCarousel";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { CategoryFilter } from "@/components/ui/custom/CategoryFilter";
import {
  FaixaDeCatalogoParcial,
  TEXTO_DA_FAIXA_DE_COPIA_SEM_CONFERENCIA,
  TEXTO_DA_ORDEM_DE_CATALOGO_PARCIAL,
} from "@/components/ui/custom/FaixaDeCatalogoParcial";
import { useStore } from "@/contexts/StoreContext";
import { useBanners } from "@/hooks/useBanners";
import { useCategories } from "@/hooks/useCategories";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import {
  pontuadorDaBusca,
  produtoCombinaComBusca,
} from "@/lib/busca-de-produtos";
import { categoriaValidaDaHome } from "@/lib/categoria-valida-da-home";
import { semMetaDeFreteGratis } from "@/lib/estrategias-de-frete";
import { mesmaCategoria } from "@/lib/gestao-de-categorias";
import { identidadeLegalDaLoja } from "@/lib/identidade-legal-da-loja";
import {
  type LayoutDeVitrine,
  normalizarLayoutDeVitrine,
} from "@/lib/layout-de-ofertas";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { nomeOuReserva, nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { ordenacaoValida, ordenarListaDaHome } from "@/lib/ordenacao-da-home";
import { cn } from "@/lib/utils";
import {
  destaquesDaVitrine,
  lancamentosDaVitrine,
  ofertasDaVitrine,
} from "@/lib/vitrine-do-painel";
import { linkWhatsappDoCliente } from "@/lib/whatsapp-do-cliente";
import type { Product, SortOption, StoreConfig, View } from "@/types";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Clock,
  LayoutGrid,
  PackageSearch,
  RotateCw,
  SlidersHorizontal,
} from "lucide-react";
import React, { useCallback, useState, useMemo } from "react";

import { FreeShippingBlock } from "@/components/ui/custom/FreeShippingBlock";
import { InfoBlockCarousel } from "@/components/ui/custom/InfoBlockCarousel";
import { OfertasCompactasEsqueleto } from "@/components/ui/custom/OfertasCompactasEsqueleto";
import { OfertasLateralDuploEsqueleto } from "@/components/ui/custom/OfertasLateralDuploEsqueleto";
import { OfertasLateralEsqueleto } from "@/components/ui/custom/OfertasLateralEsqueleto";
import { PremiumOffers } from "@/components/ui/custom/PremiumOffers";
import { ProductCardSkeleton } from "@/components/ui/custom/ProductCardSkeleton";
import { ProductCarousel } from "@/components/ui/custom/ProductCarousel";
import { ProductList } from "@/components/ui/custom/ProductList";
import { fileirasDaFaixa } from "@/components/ui/custom/ofertas-lateral-duplo-altura";
import { Skeleton } from "@/components/ui/skeleton";
import { branding } from "@/config/branding";
import { buildIdentity } from "@/config/buildIdentity";
import { LIMITE_MAX_ITENS_CARROSSEL } from "@/config/carrossel";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import {
  gravarMemoriaDaHome,
  useMemoriaDaHome,
} from "@/hooks/useMemoriaDaHome";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { haptic } from "@/utils/haptic";
import "./home-desktop.css";

const MENSAGEM_DA_VITRINE_VAZIA =
  "Olá! Vi a vitrine da loja e queria saber quando tem novidades.";

const SECOES_PADRAO: NonNullable<StoreConfig["homeSections"]> = [
  { id: "new_arrivals", title: "Últimos Lançamentos", active: true },
  { id: "offers", title: "Ofertas Imperdíveis", active: true },
  { id: "bestsellers", title: "Destaques em Alta", active: true },
];

interface HomeViewProps {
  products: Product[];
  favorites: string[];
  onToggleFavorite: (product: Product) => void;
  onProductClick: (productId: string) => void;
  onNavigate: (view: View, id?: string) => void;
  searchQuery: string;
  onAddToCart?: (
    product: Product,
    quantity?: number,
    variantId?: string,
    variantNames?: string,
  ) => unknown;
  onQuickBuy?: (product: Product, variantId?: string) => void;
  isLoading?: boolean;
  scrollProgress?: number;
  selectedProductId?: string;
  selectedCategory: string;
  onCategoryChange: (category: string) => void;
  sortBy: SortOption;
  onSortByChange: (sort: SortOption) => void;
  onHeaderDockChange?: (isDocked: boolean) => void;
  /** A cliente logada (vinda do App): sem ela, nada do aviso de pagamento. */
  userId?: string;
  /**
   * O Início é a tela atual. Ele fica montado escondido depois da primeira
   * visita; escondido, o aviso de pagamento não lê e relê ao voltar.
   */
  isActive?: boolean;
}

export const HomeView = React.memo(function HomeView({
  products,
  favorites,
  onToggleFavorite,
  onProductClick,
  onNavigate,
  searchQuery,
  onAddToCart,
  onQuickBuy,
  isLoading = false,
  scrollProgress = 0,
  selectedProductId,
  selectedCategory: categoriaPedida,
  onCategoryChange,
  sortBy: sortByPedido,
  onSortByChange,
  onHeaderDockChange,
  userId,
  isActive = true,
}: HomeViewProps) {
  // Valor que não é uma ordenação de hoje (ex.: o antigo "sold", de quando
  // existia "Mais Vendidos") cai em Relevância, em vez de ordenar por nada.
  const sortBy = ordenacaoValida(sortByPedido);
  const {
    config,
    isLoaded: configLoaded,
    catalogoErro,
    catalogoParcial,
    fetchProducts,
  } = useStore();
  // 1ª visita de loja grande (StoreContext): `products` é só a 1ª página e o
  // resto ainda baixa (ou falhou). A lista aparece já; a contagem e o "nenhum
  // produto" esperam o catálogo inteiro.
  const listaParcial = catalogoParcial === true;
  // Parcial E uma página seguinte falhou: a cliente precisa saber que vê só
  // parte da loja (baixando sem falha, a lista completa sozinha, sem aviso).
  const listaIncompleta = listaParcial && catalogoErro;
  // Sem internet quem avisa é o cabeçalho; o caso sem aviso nenhum era o
  // aparelho "com internet" e a loja sem responder.
  const semInternet = useOnlineStatus({ passivo: true });
  const [showSortMenu, setShowSortMenu] = useState(false);
  // "Tentar de novo" do catálogo: enquanto a consulta roda, o botão avisa e
  // não aceita toque repetido.
  const [tentandoCatalogo, setTentandoCatalogo] = useState(false);
  const tentandoCatalogoRef = React.useRef(false);
  const tentarCatalogoDeNovo = useCallback(async () => {
    if (tentandoCatalogoRef.current) return;
    tentandoCatalogoRef.current = true;
    setTentandoCatalogo(true);
    try {
      await fetchProducts();
    } finally {
      tentandoCatalogoRef.current = false;
      setTentandoCatalogo(false);
    }
  }, [fetchProducts]);
  // Laudo de acessibilidade 05/09 (onda 3, item B5): guarda o botão que abriu
  // o menu de ordenar para devolver o foco a ele quando o Esc fechar.
  const sortButtonRef = React.useRef<HTMLButtonElement>(null);
  // Rodada 2 (Codex, 08/09, item 2): o listener de Escape vivia no
  // listbox, mas ele nunca RECEBIA foco — Esc não fazia nada até a
  // pessoa tabular até uma opção. O menu agora se autofoca ao abrir.
  const listboxOrdenarRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (showSortMenu) {
      listboxOrdenarRef.current?.focus();
    }
  }, [showSortMenu]);
  const {
    categories,
    isLoading: isLoadingCategories,
    erro: erroCategorias,
    fetchCategories,
  } = useCategories();
  const tentarCategoriasDeNovo = useCallback(() => {
    void fetchCategories();
  }, [fetchCategories]);
  // O endereço pode pedir uma categoria que a loja não tem (link velho de
  // banner): nesse caso a vitrine mostra "Todas" em vez de ficar vazia.
  const selectedCategory = categoriaValidaDaHome(
    categoriaPedida,
    categories,
    isLoadingCategories,
  );
  // Quando as categorias já carregaram e o filtro aceito difere do pedido
  // (ex.: "Geral" ou categoria escondida caindo em "Todas"), avisa o App uma
  // vez para alinhar o estado e o endereço sem criar laço.
  const aoMudarCategoriaRef = React.useRef(onCategoryChange);
  React.useEffect(() => {
    aoMudarCategoriaRef.current = onCategoryChange;
  });
  React.useEffect(() => {
    if (!isActive || isLoadingCategories) return;
    if (selectedCategory === categoriaPedida) return;
    aoMudarCategoriaRef.current(selectedCategory);
  }, [isActive, isLoadingCategories, selectedCategory, categoriaPedida]);
  const {
    getBannersByPosition,
    isLoaded: bannersLoaded,
    posicoesComBannerPendente,
  } = useBanners();
  const sentinelRef = React.useRef<HTMLDivElement>(null);
  const tituloCatalogoRef = React.useRef<HTMLHeadingElement>(null);
  const computador = useTelaDeComputador();
  // Memória da última visita (desenho da frente cls-ressalva1-0409): lida
  // NO PRIMEIRO RENDER (localStorage síncrono) — decide a reserva do banner
  // e das seções derivadas por filtro antes de qualquer paint.
  const memoriaDaUltimaVisita = useMemoriaDaHome();
  const secoesDaHome = config.homeSections ?? SECOES_PADRAO;
  const layoutDaSecao = (section: (typeof secoesDaHome)[number]) =>
    configLoaded
      ? normalizarLayoutDeVitrine(section.layout)
      : (memoriaDaUltimaVisita?.vitrines?.[section.id]?.layout ??
        (section.id === "offers"
          ? memoriaDaUltimaVisita?.layoutOfertas
          : undefined) ??
        "padrao");
  const layoutOfertas = layoutDaSecao(
    secoesDaHome.find((s) => s.id === "offers") ?? SECOES_PADRAO[1],
  );

  React.useEffect(() => {
    if (!onHeaderDockChange || !isActive) return;

    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const scrollContainer =
      sentinel.closest(".admin-tab-pane") || sentinel.closest("main") || null;
    if (!scrollContainer) return;

    let isDocked = false;
    let rafId: number | null = null;

    const readDocked = () =>
      sentinel.getBoundingClientRect().top <=
      scrollContainer.getBoundingClientRect().top;

    const checkDock = () => {
      // Sentinel is docked if its top coordinate is less than or equal to the container's top coordinate
      const currentlyDocked = readDocked();

      if (currentlyDocked !== isDocked) {
        isDocked = currentlyDocked;
        onHeaderDockChange(currentlyDocked);
      }

      return currentlyDocked;
    };

    // Check initial layout docking state
    if (checkDock()) {
      // Em React, o efeito do filho roda antes do useEffect([currentView]) do
      // App (que zera isHeaderDocked ao trocar de tela). Quando a Home reabre
      // já rolada, reconfirmamos no próximo frame para resgatar o estado do pai.
      rafId = globalThis.requestAnimationFrame(() => {
        rafId = null;
        const currentlyDocked = readDocked();
        isDocked = currentlyDocked;
        onHeaderDockChange(currentlyDocked);
      });
    }

    scrollContainer.addEventListener("scroll", checkDock, { passive: true });
    globalThis.addEventListener("resize", checkDock);

    return () => {
      if (rafId !== null) globalThis.cancelAnimationFrame(rafId);
      scrollContainer.removeEventListener("scroll", checkDock);
      globalThis.removeEventListener("resize", checkDock);
    };
  }, [onHeaderDockChange, isActive]);

  const topBanners = getBannersByPosition("home_top");
  const middleBanners = getBannersByPosition("home_middle");
  const bottomBanners = getBannersByPosition("home_bottom");
  const topBannerPendente = posicoesComBannerPendente?.has("home_top") ?? false;
  const middleBannerPendente =
    posicoesComBannerPendente?.has("home_middle") ?? false;
  const bottomBannerPendente =
    posicoesComBannerPendente?.has("home_bottom") ?? false;

  // Removed derived uniqueCategories logic in favor of useCategories hook

  // A lojista pausa um produto para tirá-lo da prateleira (`ativo = false` no
  // banco). Sem este filtro ele continua na vitrine, com preço e estoque, dando
  // para clicar -- e a MESMA tela já se contradiz, porque a busca
  // (SearchBar.tsx:119 e :173) sempre filtrou. Um ponto só: as listas abaixo
  // derivam desta, então nenhuma pode esquecer o filtro.
  // Card inteligente (02/09): leva a escolha de opções feita NO CARD até o
  // addToCart real, que já aceita variante desde o App. Peça 18 (14/09):
  // repassa também a QUANTIDADE escolhida na folha (padrão 1).
  const handleAddToCartWithVariants = useCallback(
    (
      product: Product,
      variantId: string | undefined,
      variantNames: string,
      quantity = 1,
    ) => {
      return onAddToCart?.(product, quantity, variantId, variantNames);
    },
    [onAddToCart],
  );

  // Um espaço (ou vários, ou só caractere invisível) na caixinha do topo é busca VAZIA: toda a Home usa
  // este termo aparado, para banners, vitrines, título e filtro concordarem.
  const termoDaBusca = nomeTemConteudoVisivel(searchQuery)
    ? searchQuery.trim()
    : "";

  const produtosAVenda = useMemo(
    () => products.filter((p) => p.isActive),
    [products],
  );

  const filteredProducts = useMemo(() => {
    // Precise filtering logic
    let result = [...produtosAVenda];

    // Filter by category
    if (selectedCategory && selectedCategory !== "Todas") {
      result = result.filter((p) =>
        mesmaCategoria(p.category, selectedCategory),
      );
    }

    // Filter by search query
    if (termoDaBusca) {
      // Palavra por palavra, em qualquer ordem, ignorando acento e plural
      // simples (`produtoCombinaComBusca`): "bolsa preta" acha "Bolsa Grande
      // Preta". `description` pode vir nula do banco; a regra aguenta.
      result = result.filter((p) => produtoCombinaComBusca(p, termoDaBusca));
    }

    // "Relevância" na busca é a MESMA pontuação da caixinha do topo (nome
    // igual > começa com > contém > palavra > categoria > descrição). Sem
    // busca não há o que pontuar e vale a ordem do catálogo.
    const pontuar = termoDaBusca ? pontuadorDaBusca(termoDaBusca) : null;
    const pontos = pontuar
      ? new Map(result.map((p) => [p.id, pontuar(p)]))
      : null;

    // Disponível antes de esgotado, depois a ordenação escolhida (preço e
    // disponibilidade calculados uma vez por produto: loja grande).
    ordenarListaDaHome(result, sortBy, pontos);

    return result;
  }, [produtosAVenda, selectedCategory, termoDaBusca, sortBy]);

  // A busca do topo olha a loja INTEIRA (é o que a caixinha conta). Ao COMEÇAR
  // ou trocar a busca com uma categoria marcada, a categoria volta para
  // "Todas": senão "Ver todos os resultados" mostrava menos do que a caixinha
  // prometeu (ou "Nenhum produto agora"). Só reage a MUDANÇA da busca: tocar
  // numa categoria depois de buscar é escolha da cliente e fica.
  //
  // E leva ao topo dos resultados: a busca esconde banners e vitrines, a página
  // encolhe e quem buscava com ela rolada ficava no FIM da lista, sem ver os
  // mais relevantes. "instant": "auto" herdaria o scroll-smooth da tela, e a
  // cada letra a rolagem para o mesmo lugar não se acumula. (`?.` porque o
  // jsdom dos testes não implementa `scrollIntoView`.)
  const buscaAnterior = React.useRef(termoDaBusca);
  React.useEffect(() => {
    const mudou = buscaAnterior.current !== termoDaBusca;
    buscaAnterior.current = termoDaBusca;
    if (!mudou || !termoDaBusca) return;
    if (selectedCategory !== "Todas") onCategoryChange("Todas");
    document
      .getElementById("catalogo")
      ?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, [termoDaBusca, selectedCategory, onCategoryChange]);

  // A lista reinicia ao trocar categoria ou ordem: a cliente precisa ver
  // seus primeiros produtos, não a posição antiga no fim do catálogo.
  const filtroAnterior = React.useRef({ selectedCategory, sortBy });
  React.useEffect(() => {
    const anterior = filtroAnterior.current;
    filtroAnterior.current = { selectedCategory, sortBy };
    if (
      anterior.selectedCategory === selectedCategory &&
      anterior.sortBy === sortBy
    )
      return;
    document
      .getElementById("catalogo")
      ?.scrollIntoView?.({ block: "start", behavior: "instant" });
  }, [selectedCategory, sortBy]);

  const newArrivals = useMemo(() => {
    // As três faixas automáticas (Lançamentos, Ofertas, Destaques) vêm de
    // src/lib/vitrine-do-painel.ts — a MESMA regra que a prévia do painel usa:
    // só produto À VENDA e com foto de verdade, mais novo primeiro. O esgotado
    // e o sem foto seguem no Catálogo (`filteredProducts`), que não passa por aqui.
    return (
      lancamentosDaVitrine(produtosAVenda)
        // LIMITE_MAX_ITENS_CARROSSEL, nunca literal: o 6 fixo travava a vitrine
        // abaixo do que o seletor de maxItems promete (defeito 20260825-1050).
        // O corte real por seção continua no render, pelo `max` escolhido.
        .slice(0, LIMITE_MAX_ITENS_CARROSSEL)
    );
  }, [produtosAVenda]);

  // Ofertas e Destaques: a MESMA regra do preview do painel
  // (src/lib/vitrine-do-painel.ts). A escolha NÃO pode depender da posição na
  // lista -- ela muda com o cache e o Realtime --, então vale o critério da
  // vitrine (com estoque primeiro, mais novo primeiro, id no empate). UI-191
  // (G3): oferta é preço de VITRINE abaixo do "De" -- o menor entre as opções
  // à venda --, não o preço-base do produto.
  const offerProducts = useMemo(
    () => ofertasDaVitrine(produtosAVenda).slice(0, LIMITE_MAX_ITENS_CARROSSEL),
    [produtosAVenda],
  );

  const bestsellerProducts = useMemo(
    () =>
      destaquesDaVitrine(produtosAVenda).slice(0, LIMITE_MAX_ITENS_CARROSSEL),
    [produtosAVenda],
  );

  // Render e memória usam a MESMA lista, já cortada pelo máximo de cada vitrine.
  const secoesComProdutos = useMemo(() => {
    const productMap = new Map(produtosAVenda.map((p) => [p.id, p]));
    return secoesDaHome.map((section) => {
      const max = section.maxItems ?? 6;
      const lista = section.productIds?.length
        ? section.productIds
            .map((id) => productMap.get(id))
            .filter((p): p is Product => Boolean(p))
        : section.id === "offers"
          ? offerProducts
          : section.id === "bestsellers"
            ? bestsellerProducts
            : newArrivals;
      return { section, secProducts: lista.slice(0, max) };
    });
  }, [
    secoesDaHome,
    produtosAVenda,
    offerProducts,
    bestsellerProducts,
    newArrivals,
  ]);
  const vitrinesDaVisita = useMemo(
    () =>
      Object.fromEntries(
        secoesComProdutos.map(({ section, secProducts }) => [
          section.id,
          {
            layout: normalizarLayoutDeVitrine(section.layout),
            qtd: secProducts.length,
          },
        ]),
      ),
    [secoesComProdutos],
  );
  // Campos legados continuam sendo gravados para versões anteriores do app.
  const qtdOfertasNaFaixa =
    vitrinesDaVisita.offers?.qtd ?? Math.min(6, offerProducts.length);

  // Grava a memória desta visita (frente cls-ressalva1-0409): quando dados
  // E banners resolveram, os três booleanos da home viva viram o snapshot
  // que a PRÓXIMA visita lê no primeiro render para reservar espaço certo.
  // Sem isto a próxima visita cai na aposta da 1ª visita (comportamento de
  // hoje) — memória é otimização, nunca fonte de verdade.
  React.useEffect(() => {
    // Carga que FALHOU não é "a loja ficou sem conteúdo": a lista vem vazia
    // por causa da rede e gravar isso apagaria a memória da última visita boa.
    if (catalogoErro) return;
    if (topBannerPendente || middleBannerPendente) return;
    if (isLoading || !bannersLoaded || !configLoaded) return;
    gravarMemoriaDaHome({
      temBanner: topBanners.length > 0,
      temBannerMeio: middleBanners.length > 0,
      temOfertas: offerProducts.length > 0,
      temBestsellers: bestsellerProducts.length > 0,
      temLancamentos: newArrivals.length > 0,
      vitrines: vitrinesDaVisita,
      layoutOfertas,
      qtdOfertas: qtdOfertasNaFaixa,
    });
  }, [
    catalogoErro,
    isLoading,
    bannersLoaded,
    topBannerPendente,
    middleBannerPendente,
    configLoaded,
    layoutOfertas,
    vitrinesDaVisita,
    qtdOfertasNaFaixa,
    topBanners.length,
    middleBanners.length,
    offerProducts.length,
    bestsellerProducts.length,
    newArrivals.length,
  ]);

  const sortOptions: {
    value: SortOption;
    label: string;
    icon: React.ElementType;
  }[] = [
    { value: "default", label: "Relevância", icon: SlidersHorizontal },
    { value: "price-asc", label: "Menor preço", icon: ArrowDown },
    { value: "price-desc", label: "Maior preço", icon: ArrowUp },
  ];
  const rotuloFiltros =
    sortBy === "default"
      ? "Filtros"
      : `Filtros, ordenado por ${sortOptions.find((option) => option.value === sortBy)?.label}`;

  // A cidade da loja vem do StoreConfig, não do código. `undefined` = a
  // loja ainda não configurou, e o trecho de localização some inteiro — sem
  // vírgula, travessão ou "|" solto no lugar dela.
  const cidadeLoja = config.storeCity
    ? config.storeState
      ? `${config.storeCity}, ${config.storeState}`
      : config.storeCity
    : undefined;

  // "Entrega expressa" saiu: não existe entrega expressa neste app — é a
  // mesma classe de mentira que o PR #225 já tinha tirado do carrinho, só
  // que esta sobreviveu escondida atrás do `cidadeLoja ? ... : ...` (a Tarefa
  // 6 só olhou as linhas 217/222/224 e ninguém reparou nesta). O frete grátis
  // fica quando está ligado (`freeShippingMin > 0`, a régua do cartão da home).
  //
  // A cidade do TÍTULO afirma onde a loja ESTÁ e não muda com a cobertura;
  // a do OG afirma PARA ONDE ela entrega ("frete grátis em <cidade>") — por
  // isso só existe com cobertura LOCAL (#525): loja nacional com cidade
  // preenchida mostra a frase sem cidade em vez de restringir a entrega à
  // sede.
  const cidadeDeEntrega =
    config.shippingCoverage === "local" &&
    config.freeShippingMin > 0 &&
    !semMetaDeFreteGratis(config)
      ? cidadeLoja
      : undefined;
  const homeDescription = cidadeDeEntrega
    ? `Descubra produtos exclusivos com frete grátis em ${cidadeDeEntrega}.`
    : "Descubra produtos exclusivos.";
  // Mesma preferência do Header: o nome que o lojista gravou no banco vem
  // antes da identidade compilada.
  const nomeDaLoja = config.storeName?.trim() || branding.appName;
  const homeSocialTitle = nomeDaLoja;
  const homeLogo = new URL(
    buildIdentity.localUrls.og,
    globalThis.location.origin,
  ).href;

  useDocumentMeta({
    title: cidadeLoja ? `${nomeDaLoja} | ${cidadeLoja}` : nomeDaLoja,
    names: {
      // "Entrega ultrarrápida" e "troca garantida" saíram: não existe fluxo
      // de troca (issues #46 e #108, ambas abertas) nem entrega ultrarrápida
      // — é a mesma mentira que o PR #225 já tinha tirado do carrinho.
      description: cidadeLoja
        ? `Produtos e novidades de ${nomeDaLoja} em ${cidadeLoja}`
        : `Produtos e novidades de ${nomeDaLoja}`,
      "twitter:card": "summary_large_image",
      "twitter:title": homeSocialTitle,
      "twitter:description": homeDescription,
      "twitter:image": homeLogo,
    },
    properties: {
      "og:title": homeSocialTitle,
      "og:description": homeDescription,
      "og:type": "website",
      "og:image": homeLogo,
      "og:url": globalThis.location.origin,
    },
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: nomeDaLoja,
      url: globalThis.location.origin,
    },
    jsonLdId: "home-structured-data",
  });

  // ── CLS da home (frente cls-home-0409, dossiê 2148) ─────────────────────
  // O bloco de frete grátis da home entra com altura estável desde a
  // primeira pintura: enquanto o config da loja não chegou, um esqueleto
  // de 172px ocupa a altura mínima do cartão real. Sem isto, o bloco
  // "aparece depois" e empurra os lançamentos
  // — o segundo maior salto medido (0,074 do "Últimos Lançamentos").
  // Trade-off conhecido: loja que DESLIGOU o frete grátis paga um recuo
  // de ~172px quando o config chega (o default de fábrica é min 350, e o
  // caso medido da vitrine — loja COM frete — fica em Δ=0 de ponta a
  // ponta).
  const blocoFrete = configLoaded ? (
    <InfoBlockCarousel>
      <FreeShippingBlock onNavigate={onNavigate} />
    </InfoBlockCarousel>
  ) : (
    <div data-home-frete="" className="relative mt-2 w-full px-4 lg:px-0">
      <div
        data-reserva-frete=""
        className={`${config.freeShippingCardStyle === "compacto" ? "h-[66px] rounded-[18px]" : "h-[172px] rounded-[24px]"} w-full animate-pulse bg-zinc-100`}
      />
    </div>
  );

  // Loja SEM banner no topo: o cartão aparece mesmo assim (o painel promete
  // "aparece na página inicial"). Só depois de a configuração chegar — sem
  // esqueleto, para a loja que não usa frete grátis não reservar 172px à toa.
  const blocoFreteSemBanner =
    configLoaded && config.freeShippingMin > 0 ? (
      <div data-home-faixa="frete" className="mb-2 w-full">
        {blocoFrete}
      </div>
    ) : null;

  const estiloFrete =
    config.freeShippingCardStyle === "compacto" ? "compacto" : "amplo";

  const atalhoCatalogo = computador ? (
    <div data-home-atalho-catalogo="">
      <span data-home-atalho-icone="" aria-hidden="true">
        <LayoutGrid size={20} />
      </span>
      <div>
        <h2>Explore a loja</h2>
        <p>Veja os produtos e filtre por categoria.</p>
      </div>
      <button
        type="button"
        aria-controls="catalogo"
        onClick={() => {
          const titulo = tituloCatalogoRef.current;
          if (!titulo) return;
          titulo.focus({ preventScroll: true });
          titulo.scrollIntoView?.({ block: "start", behavior: "instant" });
        }}
      >
        Ver catálogo <ArrowRight size={16} aria-hidden="true" />
      </button>
    </div>
  ) : null;

  return (
    <div
      data-home-vitrine=""
      className="pb-customer min-h-full lg:[container-type:inline-size]"
    >
      {/* Laudo de acessibilidade 05/09 (onda 3, item B1): a home começava em
          h2 — sem h1 nenhum na página, o leitor de tela nunca anuncia o
          nome da loja como título do documento. sr-only: zero pixel muda. */}
      <h1 className="sr-only">{nomeDaLoja}</h1>
      {/* O Pix que ficou para trás (27/11/2026): o app instalado reabre no
          Início, e o pedido esperando pagamento não aparecia em lugar
          nenhum. Só para a cliente logada, lido do banco e sob demanda. */}
      <AvisoDePedidoAguardandoPagamentoDaConta
        userId={userId}
        onNavigate={onNavigate}
        ativo={isActive}
        className="mx-3 mb-2 mt-3 sm:mx-4 lg:mx-0"
      />
      {/* Lista incompleta (02/12/2026): 1ª página na tela e uma página seguinte
          falhou. Fica no topo, onde a cliente vê sem rolar; tocar retoma de
          onde parou (StoreContext), sem apagar o que já está na tela. */}
      {listaIncompleta && (
        <FaixaDeCatalogoParcial
          tentando={tentandoCatalogo || isLoading}
          onTentarDeNovo={tentarCatalogoDeNovo}
          className="mx-3 mb-2 mt-3 sm:mx-4 lg:mx-0"
        />
      )}
      {/* Cópia do aparelho sem resposta da loja (12/12/2026). Com o catálogo
          filtrado vazio, o bloco de erro lá embaixo já avisa. */}
      {catalogoErro &&
        !listaParcial &&
        !semInternet &&
        filteredProducts.length > 0 && (
          <FaixaDeCatalogoParcial
            testId="faixa-copia-sem-conferencia"
            texto={TEXTO_DA_FAIXA_DE_COPIA_SEM_CONFERENCIA}
            tentando={tentandoCatalogo || isLoading}
            onTentarDeNovo={tentarCatalogoDeNovo}
            className="mx-3 mb-2 mt-3 sm:mx-4 lg:mx-0"
          />
        )}
      {/* Top Banners - Full Width */}
      {!termoDaBusca &&
        (topBanners.length === 0 && (!bannersLoaded || topBannerPendente) ? (
          // Memória da última visita (frente cls-ressalva1-0409, laudo
          // 6ab5s4): loja cuja última visita NÃO tinha banner não ganha
          // esqueleto — quando `bannersLoaded` confirmar o vazio, nada
          // colapsa (o colapso do esqueleto em loja sem banner era o
          // defeito dominante medido: 0,33-0,53 de CLS). Sem memória
          // (1ª visita) a aposta continua a de hoje: esqueleto.
          !topBannerPendente &&
          memoriaDaUltimaVisita !== null &&
          !memoriaDaUltimaVisita.temBanner ? (
            blocoFreteSemBanner
          ) : (
            // Laudo de acessibilidade 03/09, achado 12: o banner vazio era
            // silêncio para leitor de tela — role="status" + sr-only
            // anunciam "Carregando banners" sem mudar o visual.
            //
            // CLS (frente cls-home-0409): o esqueleto usa a MESMA geometria
            // do BannerCarousel real (`aspect-[2/1]`, largura máxima de
            // 1040px no md). Antes era `h-[200px] sm:h-[400px]` — desalinhado
            // em toda largura — e tudo abaixo pulava quando o banner chegava.
            // O wrapper `mb-2` espelha o do banner real, e o bloco de frete
            // já entra aqui (esqueleto → real sem mudar de altura), para a
            // troca banner esqueleto→real ser 1:1.
            <div
              data-testid="esqueleto-banner"
              data-home-faixa="topo"
              data-estilo-frete={estiloFrete}
              className="mb-2 w-full"
            >
              <div
                role="status"
                className="flex aspect-[2/1] w-full animate-pulse items-center justify-center bg-zinc-100 md:mx-auto md:max-w-[1040px] lg:aspect-[4/1] lg:h-auto lg:max-w-none lg:rounded-3xl"
              >
                <span className="sr-only">Carregando banners</span>
                <div className="size-8 animate-spin rounded-full border-4 border-zinc-200 border-t-primary" />
              </div>
              {atalhoCatalogo}
              {blocoFrete}
            </div>
          )
        ) : topBanners.length > 0 ? (
          <div
            data-home-faixa="topo"
            data-estilo-frete={estiloFrete}
            className="relative mb-2 w-full"
          >
            <BannerCarousel
              banners={topBanners}
              autoPlay={true}
              interval={5000}
              primeiraSemFade
            />

            {atalhoCatalogo}
            {blocoFrete}
          </div>
        ) : (
          blocoFreteSemBanner
        ))}

      {/* Recently Viewed - Removed and moved to Profile */}

      {/* Dynamic Showcases / Carousels */}
      {!termoDaBusca &&
        secoesComProdutos.map(({ section, secProducts }) => {
          if (!section.active) return null;
          const layout = layoutDaSecao(section);
          // Padrão conserva o desenho de CADA seção: só Ofertas usa o herói.
          const usaDesenhoDeOfertas =
            section.id === "offers" || layout !== "padrao";
          const titulo = nomeOuReserva(
            section.title,
            SECOES_PADRAO.find((s) => s.id === section.id)?.title ??
              "Produtos selecionados",
          );

          // CLS (frente cls-home-0409, dossiê 2148): enquanto os produtos
          // carregam, a seção não pode simplesmente NÃO existir — quando
          // ela nasce, empurra o Catálogo visível centenas de pixels para
          // baixo (87% do salto medido, 0,676). O esqueleto replica o
          // padding/estrutura da seção real, então a troca esqueleto→real
          // não desloca o que está abaixo. Depois de carregado, seção sem
          // conteúdo continua sem renderizar NADA (comportamento de antes).
          //
          // RESSALVA 1 do PR #431 → desenho da MEMÓRIA (laudo 6ab5s4,
          // mesa #476, contrato final do hub): offers e bestsellers nascem
          // de FILTRO sobre os produtos (`originalPrice > price`,
          // `isBestseller`) — antes dos dados chegarem, o único sinal é a
          // MEMÓRIA da última visita (localStorage síncrono, lido no
          // primeiro render). Regra: seção curada (`productIds`) e
          // new_arrivals sempre reservam (conteúdo previsível); derivadas
          // por filtro reservam quando a última visita TINHA conteúdo
          // (troca esqueleto→real 1:1, zero nascimento) e não reservam
          // nada quando a última visita NÃO tinha (nada nasce, nada
          // morre). Primeira visita (sem memória) = aposta de hoje
          // (develop): esqueleto — ninguém piora em relação ao build
          // atual; quem VOLTA fica estável nas duas pontas.
          //
          // Lançamentos (e vitrine personalizada automática) também nascem de
          // filtro desde que só mostram produto à venda e com foto: loja que
          // ficou sem nenhum não pode ver o esqueleto nascer e sumir. Memória
          // ausente ou de versão anterior (`temLancamentos` indefinido) segue
          // reservando, como sempre.
          const secaoCurada =
            !!section.productIds && section.productIds.length > 0;
          const derivadaPorFiltro = !secaoCurada;
          const ultimaVisitaTinhaConteuto =
            section.id === "offers"
              ? memoriaDaUltimaVisita?.temOfertas
              : section.id === "bestsellers"
                ? memoriaDaUltimaVisita?.temBestsellers
                : memoriaDaUltimaVisita?.temLancamentos;

          if (secProducts.length === 0) {
            if (!isLoading) return null;
            if (derivadaPorFiltro && ultimaVisitaTinhaConteuto === false)
              return null;
            return usaDesenhoDeOfertas ? (
              <SecaoOfertasEsqueleto
                key={section.id}
                layout={layout}
                quantidade={
                  memoriaDaUltimaVisita?.vitrines?.[section.id]?.qtd ??
                  (section.id === "offers"
                    ? memoriaDaUltimaVisita?.qtdOfertas
                    : undefined)
                }
                vitrineDeOfertas={section.id === "offers"}
              />
            ) : (
              <SecaoCarrosselEsqueleto key={section.id} />
            );
          }

          if (usaDesenhoDeOfertas) {
            return (
              <PremiumOffers
                key={section.id}
                layout={layout}
                title={section.id === "offers" ? section.title : titulo}
                products={secProducts}
                ordemDaLojista={section.id !== "offers" || secaoCurada}
                vitrineDeOfertas={section.id === "offers"}
                className={cn(
                  "lg:px-0",
                  section.id === "bestsellers" && "bg-zinc-50/50",
                )}
                favorites={favorites}
                onToggleFavorite={onToggleFavorite}
                onProductClick={onProductClick}
                onAddToCart={onAddToCart}
                onQuickBuy={onQuickBuy}
              />
            );
          }

          return (
            <ProductCarousel
              key={section.id}
              title={section.title}
              products={secProducts}
              favorites={favorites}
              onToggleFavorite={onToggleFavorite}
              onProductClick={onProductClick}
              onAddToCart={onAddToCart}
              onAddToCartWithVariants={handleAddToCartWithVariants}
              onQuickBuy={onQuickBuy}
              className={cn(
                "lg:px-0 lg:[&_.snap-mandatory>div]:w-[calc((100%-48px)/4)] xl:[&_.snap-mandatory>div]:w-[calc((100%-64px)/5)]",
                section.id === "bestsellers" && "bg-zinc-50/50",
              )}
              selectedProductId={selectedProductId}
            />
          );
        })}

      {/* Middle Banners - Full Width */}
      {!termoDaBusca &&
        (middleBanners.length === 0 &&
        (!bannersLoaded || middleBannerPendente) ? (
          !middleBannerPendente &&
          memoriaDaUltimaVisita?.temBannerMeio === false ? null : (
            <div data-home-faixa="banner" className="w-full py-4">
              <div
                data-testid="esqueleto-banner-meio"
                className="aspect-[2/1] w-full animate-pulse bg-zinc-100 md:mx-auto md:max-w-[1040px] lg:aspect-[4/1] lg:h-auto lg:max-w-none lg:rounded-3xl"
              />
            </div>
          )
        ) : middleBanners.length > 0 ? (
          <div data-home-faixa="banner" className="w-full py-4">
            <BannerCarousel banners={middleBanners} autoPlay={false} />
          </div>
        ) : null)}

      {/* All Products */}
      <div data-home-catalogo="" className="p-3 sm:p-4 lg:px-0 lg:py-6">
        <h2
          id="catalogo"
          ref={tituloCatalogoRef}
          tabIndex={-1}
          className="mb-8 scroll-mt-16 text-3xl font-black leading-none tracking-tighter text-zinc-900 dark:text-zinc-100"
        >
          {termoDaBusca ? "Resultados da busca" : "Catálogo"}
        </h2>

        {/* Sentinel for sticky docking detection */}
        <div
          ref={sentinelRef}
          data-home-catalogo-sentinela=""
          className="pointer-events-none h-0 w-full opacity-0"
        />

        {/* Uma só lista de categorias: faixa no celular, barra lateral no desktop. */}
        <div
          data-home-filtros=""
          role={computador ? "complementary" : undefined}
          aria-label={
            computador ? "Categorias e filtros do catálogo" : undefined
          }
          className={cn(
            "sticky top-[-2px] z-40 -mx-3 px-3 sm:-mx-4 sm:px-4 pb-1.5 pt-0 bg-background/95 backdrop-blur flex flex-col transition-all duration-200 mb-1.5 gpu-accelerated",
            "lg:mx-0 lg:px-0 lg:static",
            scrollProgress > 20
              ? "shadow-sm border-b border-zinc-200/60"
              : "border-b border-transparent",
          )}
        >
          {computador && <h3 data-home-titulo-categorias="">Categorias</h3>}
          <p
            data-testid="resultado-categoria"
            aria-live="polite"
            className="sr-only"
          >
            <span className="font-bold">{selectedCategory}</span>
            <span className="text-muted-foreground">
              {isLoading
                ? " · Carregando produtos…"
                : listaParcial
                  ? ""
                  : ` · ${filteredProducts.length} ${filteredProducts.length === 1 ? "produto" : "produtos"}`}
            </span>
          </p>
          <div
            data-testid="faixa-categorias-filtros"
            className="flex h-[88px] items-start max-lg:h-auto max-lg:min-h-[88px] lg:w-fit lg:max-w-full"
          >
            <div
              data-home-categorias=""
              className="min-w-0 flex-1 lg:flex-initial"
            >
              <CategoryFilter
                categories={categories}
                selectedCategory={selectedCategory}
                onCategoryChange={onCategoryChange}
                isLoading={(isLoading && !listaParcial) || isLoadingCategories}
                vertical={computador}
                erro={erroCategorias}
                onTentarDeNovo={tentarCategoriasDeNovo}
              />
            </div>
            <div
              data-home-divisor-filtros=""
              aria-hidden="true"
              className="mx-2 mt-1 h-12 w-px shrink-0 bg-border"
            />
            <div
              data-home-controle-filtros=""
              className="relative shrink-0 py-1"
              onBlur={(e) => {
                if (
                  showSortMenu &&
                  !e.currentTarget.contains(e.relatedTarget)
                ) {
                  setShowSortMenu(false);
                }
              }}
            >
              <button
                ref={sortButtonRef}
                onMouseDown={(e) => {
                  if (showSortMenu) e.preventDefault();
                }}
                onClick={() => {
                  haptic.light();
                  setShowSortMenu(!showSortMenu);
                }}
                // Rodada 2 (Codex, 08/09, item 2): antes de tabular até
                // uma opção, o próprio gatilho já responde ao Esc.
                onKeyDown={(e) => {
                  if (e.key === "Escape" && showSortMenu) {
                    setShowSortMenu(false);
                  }
                }}
                className="flex h-[80px] w-[68px] flex-col items-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95 max-lg:h-auto max-lg:min-h-[80px]"
                data-home-botao-filtros=""
                aria-expanded={showSortMenu}
                aria-haspopup="listbox"
                aria-label={rotuloFiltros}
                title={rotuloFiltros}
              >
                <span className="relative flex size-12 shrink-0 items-center justify-center rounded-2xl border border-border bg-card text-muted-foreground">
                  <SlidersHorizontal aria-hidden="true" className="size-6" />
                  {sortBy !== "default" && (
                    <span
                      aria-hidden="true"
                      data-testid="ordenacao-ativa"
                      className="absolute right-1 top-1 size-2 rounded-full bg-foreground"
                    />
                  )}
                </span>
                <span className="mt-1.5 text-xs font-medium text-muted-foreground">
                  Filtros
                </span>
              </button>

              {showSortMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowSortMenu(false)}
                    role="button"
                    aria-label="Fechar menu"
                    tabIndex={-1}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        setShowSortMenu(false);
                      }
                    }}
                  />
                  <div
                    ref={listboxOrdenarRef}
                    data-home-menu-filtros=""
                    className="absolute right-0 top-full z-50 mt-1.5 w-56 rounded-3xl border border-white/20 bg-white/95 p-2 shadow-2xl backdrop-blur-2xl duration-300 animate-in fade-in zoom-in"
                    role="listbox"
                    // Sem isso, em alguns navegadores o blur desmonta a
                    // opção antes de ela receber o clique.
                    onMouseDown={(e) => e.preventDefault()}
                    // tabIndex={-1}: programaticamente focável (exigência
                    // do jsx-a11y para role interativo com onKeyDown) sem
                    // entrar na ordem de Tab — quem navega chega pelas
                    // opções (role="option") dentro dele. Rodada 2 (Codex,
                    // 08/09, item 2): o próprio -1 também é o que permite
                    // o .focus() programático do useEffect logo acima.
                    tabIndex={-1}
                    // Laudo de acessibilidade 05/09 (onda 3, item B5): o
                    // Esc vivia no overlay acima (tabIndex={-1}, nunca
                    // alcançado por teclado — o bug real). A escuta que
                    // funciona de verdade mora aqui, ligada aos itens
                    // focáveis do próprio menu, e devolve o foco a quem
                    // abriu.
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setShowSortMenu(false);
                        sortButtonRef.current?.focus();
                      }
                    }}
                  >
                    <div className="mb-1 border-b border-zinc-50 px-4 py-2">
                      <span className="text-[11px] font-black uppercase tracking-widest text-zinc-600">
                        Ordenar por
                      </span>
                    </div>
                    {sortOptions.map((option) => {
                      const Icon = option.icon;
                      return (
                        <button
                          key={option.value}
                          role="option"
                          aria-selected={sortBy === option.value}
                          onClick={() => {
                            onSortByChange(option.value);
                            setShowSortMenu(false);
                            sortButtonRef.current?.focus();
                          }}
                          className={`flex min-h-11 w-full items-center justify-between rounded-2xl px-4 py-3 text-[11px] font-black uppercase tracking-widest transition-all ${
                            sortBy === option.value
                              ? "translate-x-1 bg-primary text-primary-foreground"
                              : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <Icon className="size-4" />
                            {option.label}
                          </div>
                          {sortBy === option.value && (
                            <div className="size-1.5 animate-pulse rounded-full bg-white" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        <div data-home-resultados="">
          {catalogoErro && filteredProducts.length === 0 && !isLoading ? (
            <div
              role="alert"
              data-home-estado-catalogo=""
              className="relative z-10 mt-16 rounded-[2.5rem] border border-zinc-100 bg-zinc-50/50 px-4 py-20 text-center"
            >
              <div className="mx-auto mb-6 flex size-20 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-zinc-100">
                <PackageSearch className="size-10 text-zinc-300" />
              </div>
              <h3 className="mb-2 text-xl font-bold tracking-tight text-zinc-900">
                {products.length > 0
                  ? "Não conseguimos atualizar a loja agora"
                  : "Não conseguimos carregar os produtos"}
              </h3>
              <p className="mx-auto mb-6 max-w-[240px] text-sm leading-relaxed text-zinc-500">
                {products.length > 0
                  ? "Pode haver produtos novos que ainda não aparecem. Toque em Tentar de novo."
                  : navigator.onLine === false
                    ? "Confira sua internet e tente de novo."
                    : "A loja não respondeu agora. Tente de novo em instantes."}
              </p>
              <button
                type="button"
                onClick={tentarCatalogoDeNovo}
                disabled={tentandoCatalogo}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold text-zinc-900 underline underline-offset-2 hover:bg-zinc-100 disabled:opacity-60"
              >
                <RotateCw
                  aria-hidden="true"
                  className={cn("size-3.5", tentandoCatalogo && "animate-spin")}
                />
                {tentandoCatalogo ? "Tentando..." : "Tentar de novo"}
              </button>
            </div>
          ) : filteredProducts.length === 0 && !isLoading ? (
            <div
              data-home-estado-catalogo=""
              className="relative z-10 mt-16 rounded-[2.5rem] border border-zinc-100 bg-zinc-50/50 px-4 py-20 text-center italic"
            >
              <div className="mx-auto mb-6 flex size-20 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-zinc-100">
                <PackageSearch className="size-10 text-zinc-300" />
              </div>
              <h3 className="mb-2 text-xl font-bold tracking-tight text-zinc-900">
                {termoDaBusca || selectedCategory !== "Todas"
                  ? "Nenhum produto agora"
                  : "Nenhum produto disponível agora"}
              </h3>
              {(termoDaBusca || selectedCategory !== "Todas") && (
                <p className="mx-auto max-w-[200px] text-sm leading-relaxed text-zinc-500">
                  {!termoDaBusca &&
                  categories.some(
                    (c) => c.isActive && c.name === selectedCategory,
                  )
                    ? "Ainda não há produtos nesta categoria."
                    : "Tente buscar por outro termo ou mudar a categoria."}
                </p>
              )}
              {/* Só onde a frase "Nenhum produto disponível agora" aparece:
                  quem chegou pelo link ou pela bio e não achou nada fala com a
                  loja. O `open` roda no próprio toque (Safari bloqueia depois
                  de um await). */}
              {!termoDaBusca &&
                selectedCategory === "Todas" &&
                lojaTemWhatsapp(config.whatsappNumber) && (
                  <BotaoWhatsapp
                    className="mx-auto mt-6 h-auto min-h-12 max-w-xs whitespace-normal py-2 not-italic"
                    onClick={() => {
                      haptic.light();
                      const link = linkWhatsappDoCliente(config.whatsappNumber);
                      if (link)
                        abrirWhatsapp(
                          `${link}?text=${encodeURIComponent(MENSAGEM_DA_VITRINE_VAZIA)}`,
                        );
                    }}
                  >
                    Falar com a loja no WhatsApp
                  </BotaoWhatsapp>
                )}
            </div>
          ) : (
            <>
              {/* Preço só decide entre o que já chegou: quando o resto vem, a
                  lista pode reordenar. Avisa, sem travar a ordenação. */}
              {listaParcial &&
                (sortBy === "price-asc" || sortBy === "price-desc") && (
                  <p
                    data-testid="ordem-so-entre-os-carregados"
                    className="mb-2 text-xs text-zinc-600"
                  >
                    {TEXTO_DA_ORDEM_DE_CATALOGO_PARCIAL}
                  </p>
                )}
              <ProductList
                products={filteredProducts}
                resetKey={JSON.stringify([
                  selectedCategory,
                  termoDaBusca,
                  sortBy,
                ])}
                // Meia lista com resultado aparece; sem resultado, esqueleto até o
                // resto chegar (o termo pode estar numa página que não chegou).
                isLoading={
                  isLoading && !(listaParcial && filteredProducts.length > 0)
                }
                favorites={favorites}
                onToggleFavorite={onToggleFavorite}
                onProductClick={onProductClick}
                onAddToCart={onAddToCart}
                onAddToCartWithVariants={handleAddToCartWithVariants}
                onQuickBuy={onQuickBuy}
                selectedProductId={selectedProductId}
              />
            </>
          )}
        </div>
      </div>

      {!termoDaBusca &&
        (bottomBanners.length > 0 ? (
          <div data-home-faixa="banner" className="w-full py-4">
            <BannerCarousel
              banners={bottomBanners}
              autoPlay={true}
              interval={8000}
            />
          </div>
        ) : bottomBannerPendente ? (
          <div data-home-faixa="banner" className="w-full py-4">
            <div
              data-testid="esqueleto-banner-rodape"
              className="aspect-[2/1] w-full animate-pulse bg-zinc-100 md:mx-auto md:max-w-[1040px] lg:aspect-[4/1] lg:h-auto lg:max-w-none lg:rounded-3xl"
            />
          </div>
        ) : null)}

      {/* Item 6 do laudo "o que falta" (29/08): o painel promete "Informa aos
          clientes no PWA" e o horário nunca chegava — o dado existia no
          config (business_hours), nada o exibia. Bloco discreto no fim da
          vitrine, só quando a lojista preencheu. */}
      {config.businessHours?.trim() && (
        <div
          data-home-horario=""
          className="relative z-10 mx-3 mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-2xl border border-zinc-100 bg-zinc-50/50 px-4 py-2 text-center sm:mx-4 lg:mx-0"
        >
          <p className="flex items-center justify-center gap-1.5 text-xs font-bold text-zinc-700">
            <Clock className="size-3.5 text-admin-gold" />
            Horário de atendimento
          </p>
          <p className="min-w-0 break-words text-xs leading-snug text-zinc-500">
            {config.businessHours}
          </p>
        </div>
      )}

      {/* Termos, Privacidade e Trocas: a cliente precisa achá-los ANTES de
          comprar ou cadastrar (LGPD e CDC). Sempre presentes — não dependem
          de a lojista ter preenchido horário ou contato. */}
      <RodapeDasPoliticas
        onNavigate={onNavigate}
        identidade={identidadeLegalDaLoja(config)}
      />
    </div>
  );
});

// ── Esqueletos de seção (CLS da home, frente cls-home-0409) ────────────────
// Cada classe de padding/altura abaixo espelha byte a byte a contraparte
// real (ProductCarousel / PremiumOffers): o esqueleto ocupa EXATAMENTE o
// lugar que a seção carregada vai ocupar, para a troca não deslocar o
// Catálogo que está na viewport. Mudou a geometria da seção real? Este
// espelho precisa acompanhar — o teste home-nao-pula-contrato trava isso.

/** Espelho do ProductCarousel (new_arrivals, bestsellers e seções custom). */
function SecaoCarrosselEsqueleto() {
  return (
    <div
      data-testid="esqueleto-carrossel"
      data-vitrine-produtos=""
      className="overflow-hidden px-5 py-4 sm:px-6 lg:px-0"
    >
      {/* Mesmo header do real: mb-6 + h2 text-3xl leading-[0.9] = 27px. */}
      <div className="mb-6 flex flex-col">
        <Skeleton className="h-[27px] w-56" />
      </div>
      {/* Mesma faixa do real: -mx-6, scroll com pb-2 e padding lateral 24px,
          card w-[260px] com py-2. */}
      <div className="relative -mx-6">
        <div
          className="flex pb-2"
          style={{ paddingLeft: "24px", paddingRight: "24px" }}
        >
          <div className="w-[260px] flex-shrink-0 py-2 lg:w-[calc((100%-48px)/4)] xl:w-[calc((100%-64px)/5)]">
            <ProductCardSkeleton />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Espelho do PremiumOffers (seção offers): header compacto + card herói. */
function SecaoOfertasEsqueleto({
  layout,
  quantidade,
  vitrineDeOfertas,
}: {
  layout: LayoutDeVitrine;
  quantidade?: number;
  vitrineDeOfertas: boolean;
}) {
  const testId = vitrineDeOfertas ? "esqueleto-ofertas" : "esqueleto-vitrine";
  // A reserva de 392px mínimos é a mesma do fallback lazy do Compacto.
  if (layout === "compacto")
    return <OfertasCompactasEsqueleto testId={testId} />;
  if (layout === "lateral") return <OfertasLateralEsqueleto testId={testId} />;
  if (layout === "lateral-duplo")
    return (
      <OfertasLateralDuploEsqueleto
        testId={testId}
        fileiras={fileirasDaFaixa(quantidade)}
      />
    );
  return (
    // data-testid: âncora do teste comportamental "sem ofertas → nenhum
    // esqueleto de ofertas montado" (laudo edj3ka, E2) — sem efeito visual.
    <div
      data-testid="esqueleto-ofertas"
      data-vitrine-ofertas="destaque"
      className="px-5 py-4 sm:px-6 lg:px-0"
    >
      {/* Header do real: mb-4 + dot size-2 + h2 text-xl leading-none = 20px. */}
      <div
        data-vitrine-cabecalho=""
        className="mb-4 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-zinc-200" />
          <Skeleton className="h-5 w-40" />
        </div>
      </div>
      <div className="flex flex-col gap-6">
        {/* Mesma moldura do embla real: -mx-1 -my-3 px-1 py-3 + p-1.5. */}
        <div className="-mx-1 -my-3 w-full px-1 py-3 lg:mx-auto lg:max-w-[800px]">
          <div className="flex">
            <div className="flex min-w-0 flex-[0_0_100%] flex-col p-1.5">
              <HeroOfertaEsqueleto />
            </div>
          </div>
        </div>
        {/* Dots do real: cada bolinha mora num botao de 44 px (size-11) + mb-1. */}
        <div className="mb-1 flex items-center justify-center">
          <span className="flex size-11 items-center justify-center">
            <span className="h-1.5 w-6 rounded-full bg-zinc-200" />
          </span>
          <span className="flex size-11 items-center justify-center">
            <span className="size-1.5 rounded-full bg-zinc-200" />
          </span>
        </div>
      </div>
    </div>
  );
}

/** Espelho do HeroOfferCard (mobile: imagem 4/3 em cima, conteúdo embaixo). */
function HeroOfertaEsqueleto() {
  return (
    <div className="flex flex-col gap-4 rounded-[2rem] border border-zinc-100/40 p-4 sm:p-5">
      {/* Tag header do real: border-b pb-3 + linha de 44px (botão do coração,
          size-11) = 57px. O min-h-11 vai no contêiner interno porque o de fora
          tem border-box (padding e borda entram na conta). */}
      <div className="flex w-full items-center justify-center border-b border-zinc-100/50 pb-3">
        <div className="flex min-h-11 w-full items-center justify-center">
          <Skeleton className="h-[21px] w-44 rounded-full" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-4 md:flex-row">
        {/* Imagem do real: aspect-[4/3] w-full (md: aspect-square md:w-2/5). */}
        <Skeleton className="aspect-[4/3] w-full rounded-2xl md:aspect-square md:w-2/5" />
        {/* Conteúdo do real: mesmas margens (mb-1.5/3/3.5/4) e alturas de
            linha — categoria ~20, título 2 linhas ~50, selos ~20, preço
            De/Por ~40, barra de escassez, CTAs py-2.5. */}
        <div className="flex flex-1 flex-col justify-between py-0.5">
          <div>
            <Skeleton className="mb-1.5 h-5 w-28" />
            <Skeleton className="mb-1.5 h-[50px] w-full" />
            <Skeleton className="mb-3 h-5 w-36 rounded-full" />
            <Skeleton className="mb-3.5 h-10 w-48" />
            <div className="mb-4 space-y-1">
              <Skeleton className="h-3.5 w-full rounded-full" />
              <Skeleton className="h-1.5 w-full rounded-full" />
            </div>
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-11 flex-[2] rounded-full" />
            <Skeleton className="h-11 flex-1 rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}
