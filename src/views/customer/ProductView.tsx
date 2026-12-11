import {
  COLUNA_FIXA_NO_COMPUTADOR,
  CONTAINER_DO_COMPUTADOR,
  ROTULO_NO_COMPUTADOR,
} from "@/components/desktop/medidas";
import { LinkDeTrocas } from "@/components/politicas/LinksDasPoliticas";
import { BotaoDeFavorito } from "@/components/ui/custom/BotaoDeFavorito";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { FileirasDeVariacao } from "@/components/ui/custom/FileirasDeVariacao";
import { FolhaDeOpcoes } from "@/components/ui/custom/FolhaDeOpcoes";
import { GaleriaDoProduto } from "@/components/ui/custom/GaleriaDoProduto";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { MarkdownRenderer } from "@/components/ui/custom/MarkdownRenderer";
import { ProductCard } from "@/components/ui/custom/ProductCard";
import { ProductCardSkeleton } from "@/components/ui/custom/ProductCardSkeleton";
import { ProductQA } from "@/components/ui/custom/ProductQA";
import { QuantitySelector } from "@/components/ui/custom/QuantitySelector";
import { ReviewCard } from "@/components/ui/custom/ReviewCard";
import { StarRating } from "@/components/ui/custom/StarRating";
import { SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { branding } from "@/config/branding";
import { useStore } from "@/contexts/StoreContext";
import { useArrastarParaFechar } from "@/hooks/useArrastarParaFechar";
import { useDeferredRender } from "@/hooks/useDeferredRender";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { useFavorites } from "@/hooks/useFavorites";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { useProducts } from "@/hooks/useProducts";
import { useRecomendacoesDeProduto } from "@/hooks/useRecomendacoesDeProduto";
import { useReviews } from "@/hooks/useReviews";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { arredondarMediaDeAvaliacoes } from "@/lib/arredondar-media-de-avaliacoes";
import { aoVoltarAAba } from "@/lib/atualizar-ao-voltar-a-aba";
import {
  CLASSE_PRECO_PROMOCIONAL_TEXTO_GRANDE,
  CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
  CLASSE_SELO_DESCONTO,
} from "@/lib/cor-do-preco-promocional";
import { cortarTexto } from "@/lib/cortar-texto";
import {
  chaveDaVariacao,
  ordenarPelaGrade,
  precoDaEscolha,
} from "@/lib/escolhas-do-item";
import {
  fraseDoSeloDeFreteGratis,
  promessasDeFrete,
} from "@/lib/estrategias-de-frete";
import { soFotosReais } from "@/lib/foto-do-produto";
import { entregaPropriaLigada } from "@/lib/guarda-de-frete";
import { imagemRedimensionada } from "@/lib/imageUrl";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { medirRodapeCliente } from "@/lib/medir-rodape-cliente";
import { montarMensagemDeCompartilhar } from "@/lib/mensagem-de-compartilhar";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { percentualDeDesconto } from "@/lib/percentual-de-desconto";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { resumoParaPrevia } from "@/lib/resumo-para-previa";
import { limparTelefoneBrasileiro } from "@/lib/telefone-br";
import { textoEstoqueBaixo, textoSoRestam } from "@/lib/texto-estoque-baixo";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import { cn, reaisComEspacoComum as reais } from "@/lib/utils";
import { produtoDisponivel } from "@/lib/vitrine";
import type { Product, ProductVariant, View } from "@/types";
import { dividirEmAtributos } from "@/utils/atributos-da-variacao";
import { triggerFlyingCartAnimation } from "@/utils/cartAnimation";
import { criarEixosDaVariacao, eixoEhCor } from "@/utils/eixos-da-variacao";
import {
  aplicarEscolhaDeVariacao,
  escolhaDasOpcoesUnicas,
  fileirasDeVariacao,
} from "@/utils/fileiras-de-variacao";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Flame,
  Share2,
  ShoppingCart,
  Star,
  Truck,
} from "lucide-react";
import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  useId,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

// Quantas avaliações a página lista de cada vez ("Ver mais avaliações" soma
// outra leva).
const AVALIACOES_POR_PAGINA = 10;

// Revisado na rodada 2 (Codex, 08/09, item 3): os botões Detalhes/
// Avaliações/Perguntas não são abas de verdade — as três seções ficam
// SEMPRE visíveis (rolagem de página), sem painel escondido, sem roving
// tabIndex, sem setas. O role de aba prometia um widget que não existe.
// Voltaram a ser <button> normais dentro de um <nav>, com aria-current no
// ativo e aria-controls ainda ligado à seção correspondente.
// `switch`, não lookup em objeto por chave dinâmica (`obj[tabId]` dispara o
// security/detect-object-injection do eslint — subiria a catraca do lint).
function painelDaAba(tabId: "description" | "reviews" | "questions"): string {
  switch (tabId) {
    case "description":
      return "details-section";
    case "reviews":
      return "reviews-section";
    case "questions":
      return "chat-section";
  }
}

function fotoDaCorNoModelo(
  modelo: ReturnType<typeof criarEixosDaVariacao>,
  escolha: Record<string, string>,
): string | undefined {
  const escolhido = new Map(Object.entries(escolha));
  return modelo.grupos.flatMap((g) =>
    g.linhas.filter(
      (l) =>
        l.variante.imageUrl &&
        g.eixos
          .filter(eixoEhCor)
          .some(
            (e) =>
              escolhido.has(e.nome) &&
              l.valores.at(e.indice) === escolhido.get(e.nome),
          ),
    ),
  )[0]?.variante.imageUrl;
}

interface ProductViewProps {
  product: Product;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onAddToCart: (
    quantity: number,
    variantId?: string,
    variantNames?: string,
    // Devolve quantas unidades entraram (0 = carrinho recusou); chamadores que
    // não informam devolvem void.
    // biome-ignore lint/suspicious/noConfusingVoidType: contrato antigo `=> void`
  ) => number | undefined | void;
  onBack: () => void;
  onProductClick?: (productId: string) => void;
  onAddToCartProduct?: (
    product: Product,
    quantity: number,
    variantId?: string,
    variantNames?: string,
  ) => unknown;
  onQuickBuy?: (product: Product, variantId?: string) => void;
  onNavigate?: (view: View, id?: string) => void;
  /** True quando o produto já veio de consulta individual na rede (não do cache local). */
  jaConferidoNaRede?: boolean;
}

export const ProductView = React.memo(function ProductView({
  product,
  isFavorite,
  onToggleFavorite,
  onAddToCart,
  onProductClick,
  onAddToCartProduct,
  onQuickBuy,
  onNavigate,
  jaConferidoNaRede,
}: ProductViewProps) {
  const isReady = useDeferredRender(220);
  const [quantity, setQuantity] = useState(1);
  const [cartStatus, setCartStatus] = useState<"idle" | "loading" | "success">(
    "idle",
  );
  const cartStatusRef = useRef<"idle" | "loading" | "success">("idle");
  // Relógios do botão Adicionar (750 ms "Adicionando" -> "Adicionado", 1500 ms
  // -> "Adicionar"). Ficam guardados para serem cancelados ao desmontar ou ao
  // trocar o produto: sem isso, o relógio dispara com a tela já fechada ou
  // em cima do novo produto.
  const cartStatusTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = cartStatusTimersRef.current;
    cartStatusRef.current = "idle";
    setCartStatus("idle");
    return () => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      cartStatusRef.current = "idle";
    };
  }, [product.id]);
  // Plano B do "Compartilhar": se o menu do aparelho falha E a cópia também, o
  // link vai para um campo selecionável da própria página (como o código Pix).
  // No celular o Sonner some e a cápsula do topo só mostra descrição em texto,
  // e é um botão (texto de botão não se seleciona); o link num elemento do
  // aviso nunca chegava à cliente. Objeto novo a cada falha: a segunda falha
  // seguida também leva o foco ao campo.
  const [linkParaCopiar, setLinkParaCopiar] = useState<{ url: string } | null>(
    null,
  );
  const campoDoLinkRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (linkParaCopiar) campoDoLinkRef.current?.focus();
  }, [linkParaCopiar]);

  const [activeTab, setActiveTab] = useState<
    "description" | "reviews" | "questions"
  >("description");
  // Fileira com UMA opção só (e com estoque) já nasce marcada: não há o que
  // escolher. É só o valor inicial -- a tela remonta a cada produto (a `key` do
  // App) --, então não há efeito para rodar em laço nem para sobrescrever o que
  // a cliente escolher depois.
  const [selectedVariants, setSelectedVariants] = useState<
    Record<string, string>
  >(() => escolhaDasOpcoesUnicas(product.variants));
  const [folhaAberta, setFolhaAberta] = useState(false);
  // A barrinha da folha também arrasta para baixo (o gesto de todas as folhas).
  const arrastoDaAlca = useArrastarParaFechar(() => setFolhaAberta(false));
  const { zerarGuarda: zerarGuardaDaAlca } = arrastoDaAlca;
  useEffect(() => {
    if (folhaAberta) zerarGuardaDaAlca();
  }, [folhaAberta, zerarGuardaDaAlca]);
  // O que a última escolha SOLTOU do outro lado ("Opção desmarcada: Tamanho P"), para
  // o leitor de tela: a tela muda sozinha e quem não vê não perceberia.
  const [avisoDaEscolha, setAvisoDaEscolha] = useState("");
  // A pessoa tocou em "Adicionar" sem escolher a opção: a linha que falta (na
  // página, na folha e no atalho da barra) fica em alerta até ela escolher.
  const [tentouSemEscolher, setTentouSemEscolher] = useState(false);
  const idDoAvisoDaEscolha = useId();
  const idDasFileirasDaPagina = useId();
  const escolhaDaBarraRef = useRef<HTMLButtonElement>(null);
  const [editandoPergunta, setEditandoPergunta] = useState(false);

  const {
    config,
    products,
    loadingProducts,
    catalogoErro,
    catalogoDaRedeAplicado,
    produtoReleituraErro,
    relerProduto,
  } = useStore();
  const {
    reviews,
    loading: loadingReviews,
    erroDaListagemProduto,
    produtoRespondido,
    resumoDasAvaliacoes,
    getReviewsByProduct,
    carregandoMaisAvaliacoes,
    carregarMaisAvaliacoes,
    markHelpful,
    votosUteis,
    userIdAtual,
    subscribeToReviews,
  } = useReviews();
  const { trackRecommendationClick, fetchRecommendations, fetchProducts } =
    useProducts({ autoFetch: false });
  const { isFavorite: checkFavorite, toggleFavorite } = useFavorites();
  // Laudo 0109 (C1): o preload das recomendações passa pelo prefetchImage,
  // que tem a guarda de rede lenta — 4 imagens pesadas sem o cliente pedir
  // em 3G é o defeito; em rede boa, aquecer o scroll-down é o benefício.
  const { prefetchImage } = usePrefetchOnHover();

  const handleToggleFavorite = useCallback(
    (p: Product) => {
      toggleFavorite(p);
    },
    [toggleFavorite],
  );

  const handleAddToCartFromCard = useCallback(
    (p: Product, e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (onAddToCartProduct) return onAddToCartProduct(p, 1);
      onAddToCart(1, undefined);
      return undefined;
    },
    [onAddToCart, onAddToCartProduct],
  );

  // Card inteligente (02/09): os relacionados também escolhem opções no
  // próprio card — a escolha vai para o addToCart global via prop do App.
  const handleAddToCartWithVariantsFromCard = useCallback(
    (
      p: Product,
      variantId: string | undefined,
      variantNames: string,
      quantity = 1,
    ) => {
      return onAddToCartProduct?.(p, quantity, variantId, variantNames);
    },
    [onAddToCartProduct],
  );

  const handleQuickBuyFromCard = useCallback(
    (p: Product, e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (onQuickBuy) {
        onQuickBuy(p, undefined);
      }
    },
    [onQuickBuy],
  );

  const handleProductClick = useCallback(
    (productId: string) => {
      trackRecommendationClick(productId, "product_view");
      if (onProductClick) {
        onProductClick(productId);
      } else {
        globalThis.location.href = `?product=${productId}`;
      }
    },
    [onProductClick, trackRecommendationClick],
  );

  const detailsSectionRef = useRef<HTMLDivElement>(null);
  const reviewsSectionRef = useRef<HTMLDivElement>(null);
  const chatSectionRef = useRef<HTMLDivElement>(null);
  const isScrollingRef = useRef(false);
  const scrollTimeoutRef = useRef<number | null>(null);

  const scrollToSection = (
    sectionId: "description" | "reviews" | "questions",
  ) => {
    const sectionMap = {
      description: detailsSectionRef.current,
      reviews: reviewsSectionRef.current,
      questions: chatSectionRef.current,
    };
    const target = sectionMap[sectionId];
    const mainElement = document.querySelector("main");
    if (target && mainElement) {
      const headerHeight = 52;
      const tabBarHeight = 48;
      const totalOffset = headerHeight + tabBarHeight;

      const rect = target.getBoundingClientRect();
      const mainRect = mainElement.getBoundingClientRect();
      const targetScrollTop =
        mainElement.scrollTop + (rect.top - mainRect.top) - totalOffset + 10;

      mainElement.scrollTo({
        top: targetScrollTop,
        behavior: "smooth",
      });
    }
  };

  const handleTabClick = (tabId: "description" | "reviews" | "questions") => {
    setActiveTab(tabId);
    isScrollingRef.current = true;

    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }

    scrollToSection(tabId);

    scrollTimeoutRef.current = setTimeout(() => {
      isScrollingRef.current = false;
    }, 800) as any;
  };

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, []);

  const [scrolled, setScrolled] = useState(false);
  const stickySentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mainElement = document.querySelector("main");
    if (!mainElement) return;

    const handleScrollSpy = () => {
      const sentinelEl = stickySentinelRef.current;
      if (sentinelEl) {
        const rect = sentinelEl.getBoundingClientRect();
        const shouldBeScrolled = rect.top <= 53;
        setScrolled((prev) =>
          prev !== shouldBeScrolled ? shouldBeScrolled : prev,
        );
      }

      if (isScrollingRef.current) return;

      const headerHeight = 52;
      const tabBarHeight = 48;
      // Distância ao topo do <main> (a área que rola) em que a seção "chegou":
      // 90 px do pouso do clique (`scrollToSection`: totalOffset - 10) + 30 de
      // folga para os dois lados. Medido num Chromium de verdade: o <main>
      // começa em y=121 no computador (cabeçalho de 121 px) e y=53 no celular,
      // e o pouso do clique deixa a seção a 90 px DO TOPO DO <main> (211 px da
      // janela no PC, 143 no celular). (Antes da 1.5.195: 121 e 211; hoje o
      // cabeçalho do PC tem 73 e o <main> começa em y=73, seção a 163 px da
      // janela. A conta abaixo é relativa ao <main>, então não muda.) Comparar a posição da janela com este
      // limite deixava uma zona morta de 91 px no PC (23 no celular): clicar
      // em "Avaliações" e rolar 8 px devolvia o destaque para "Detalhes".
      const offsetThreshold = headerHeight + tabBarHeight + 20;
      const mainTop = mainElement.getBoundingClientRect().top;

      const detailsEl = detailsSectionRef.current;
      const reviewsEl = reviewsSectionRef.current;
      const chatEl = chatSectionRef.current;

      // ADMIN-090 (#101): com o interruptor desligado, `reviewsEl` nunca
      // monta -- tratar a seção ausente como "ainda não alcançada", não
      // abortar o scroll-spy inteiro. A guarda existia para ref ainda não
      // montada, não para uma seção que sumiu por decisão de produto.
      if (!detailsEl || !chatEl) return;

      const chatTop = chatEl.getBoundingClientRect().top - mainTop;
      const reviewsTop = reviewsEl
        ? reviewsEl.getBoundingClientRect().top - mainTop
        : null;

      let currentActive: "description" | "reviews" | "questions" =
        "description";

      if (chatTop <= offsetThreshold) {
        currentActive = "questions";
      } else if (reviewsTop !== null && reviewsTop <= offsetThreshold) {
        currentActive = "reviews";
      } else {
        currentActive = "description";
      }

      setActiveTab(currentActive);
    };

    mainElement.addEventListener("scroll", handleScrollSpy, { passive: true });
    handleScrollSpy();

    return () => {
      mainElement.removeEventListener("scroll", handleScrollSpy);
    };
  }, [product.id]);

  const recsRef = useRef<HTMLDivElement>(null);
  const [recsVisible, setRecsVisible] = useState(false);

  // Defeito da prova de rua (01/09): o buscador troca de identidade a cada
  // troca de `products` no contexto; com ele como dependência do efeito, a
  // busca reiniciava antes de concluir e a seção ficava em skeleton eterno.
  // O hook mantém o buscador por ref e diferencia "buscando" de "vazio".
  const {
    recomendacoes: recomendacoesGuardadas,
    carregando: loadingRecs,
    consultado: recsConsultado,
    recarregar: recarregarRecomendacoes,
  } = useRecomendacoesDeProduto(product.id, recsVisible, fetchRecommendations);

  const catalogoConfirmado =
    catalogoDaRedeAplicado && !loadingProducts && !catalogoErro;
  const [idsDaReleitura, setIdsDaReleitura] = useState("");
  const respostaJaRelida = useRef<Product[] | null>(null);

  // Uma falha da própria releitura não reabilita os itens que a motivaram.
  const recommendations = useMemo(() => {
    if (!catalogoConfirmado && !idsDaReleitura) return recomendacoesGuardadas;
    const ids = new Set(idsDaReleitura.split(","));
    return recomendacoesGuardadas.filter(
      (recomendado) =>
        (!catalogoConfirmado && !ids.has(recomendado.id)) ||
        products.some((p) => p.id === recomendado.id && p.isActive),
    );
  }, [catalogoConfirmado, idsDaReleitura, products, recomendacoesGuardadas]);

  useEffect(() => {
    if (
      !catalogoConfirmado ||
      recomendacoesGuardadas.length === recommendations.length ||
      respostaJaRelida.current === recomendacoesGuardadas
    )
      return;

    const visiveis = new Set(recommendations);
    const chaveAusentes = recomendacoesGuardadas
      .filter((item) => !visiveis.has(item))
      .map((item) => item.id)
      .join(",");
    // Marcar antes da consulta: o catálogo pode mudar sem chegar outra resposta.
    respostaJaRelida.current = recomendacoesGuardadas;
    setIdsDaReleitura(chaveAusentes);
    void fetchProducts();
  }, [
    catalogoConfirmado,
    fetchProducts,
    recomendacoesGuardadas,
    recommendations,
  ]);

  // A lojista pode pausar o produto, ou mudar preço/estoque, em outro aparelho
  // com a ficha aberta: ao voltar a ela, relê ESTE produto (pausado/removido
  // sai da lista e o App leva a cliente para a Home, como antes) E as
  // recomendações — elas moram em estado próprio do hook e, sem isto, os cards
  // seguiam com o preço de antes, inclusive para comprar.
  // Só o produto aberto (01/12/2026): era o catálogo INTEIRO (`fetchProducts`),
  // vários MB numa loja grande no celular a cada volta; o resto do catálogo
  // fica com a sincronização que já existe (motor de tempo real, que também
  // roda ao voltar à aba). No máximo uma vez por janela de 30 s.
  // `recarregarRecomendacoes` é estável (ref no hook): não reinscreve.
  useEffect(
    () =>
      aoVoltarAAba(() => {
        recarregarRecomendacoes();
        return relerProduto(product.id);
      }),
    [relerProduto, product.id, recarregarRecomendacoes],
  );

  // Cliente recorrente que abre o link do produto vindo do cache offline
  // (DataVault) enquanto o catálogo inteiro ainda baixa ou falhou: confere na
  // hora só este produto na rede, tirando item pausado/excluído em centenas de
  // ms sem esperar todas as páginas do catálogo.
  const fichaMontadaRef = useRef(true);
  useEffect(() => {
    fichaMontadaRef.current = true;
    return () => {
      fichaMontadaRef.current = false;
    };
  }, []);
  const [conferindoProduto, setConferindoProduto] = useState(false);
  const conferindoProdutoRef = useRef(false);
  const jaConferiuNaMontagemRef = useRef<string | null>(null);
  useEffect(() => {
    if (catalogoDaRedeAplicado !== false || jaConferidoNaRede) return;
    if (typeof relerProduto !== "function") return;
    if (jaConferiuNaMontagemRef.current === product.id) return;
    jaConferiuNaMontagemRef.current = product.id;
    void Promise.resolve(relerProduto(product.id)).catch(() => {});
  }, [catalogoDaRedeAplicado, jaConferidoNaRede, product.id, relerProduto]);

  const conferenciaDoProdutoFalhou = produtoReleituraErro === product.id;
  useEffect(() => {
    if (!conferenciaDoProdutoFalhou || typeof relerProduto !== "function")
      return;
    const aoVoltarARede = () => {
      void Promise.resolve(relerProduto(product.id)).catch(() => {});
    };
    window.addEventListener("online", aoVoltarARede);
    return () => window.removeEventListener("online", aoVoltarARede);
  }, [conferenciaDoProdutoFalhou, product.id, relerProduto]);

  const tentarConferirProdutoDeNovo = useCallback(async () => {
    if (conferindoProdutoRef.current || typeof relerProduto !== "function")
      return;
    conferindoProdutoRef.current = true;
    setConferindoProduto(true);
    try {
      await relerProduto(product.id);
    } catch {
      // StoreContext já sinaliza a falha via `produtoReleituraErro`.
    } finally {
      conferindoProdutoRef.current = false;
      if (fichaMontadaRef.current) setConferindoProduto(false);
    }
  }, [product.id, relerProduto]);

  useEffect(() => {
    setRecsVisible(false);
  }, [product.id]);

  // Caça 30 (06/11): produto com centenas de avaliações listava todas de uma
  // vez. Mostra 10 e o botão "Ver mais avaliações" soma mais 10; a nota e as
  // barras seguem sobre a lista completa. Volta a 10 ao trocar de produto.
  const [avaliacoesVisiveis, setAvaliacoesVisiveis] = useState(
    AVALIACOES_POR_PAGINA,
  );
  useEffect(() => {
    setAvaliacoesVisiveis(AVALIACOES_POR_PAGINA);
  }, [product.id]);

  useEffect(() => {
    const mainElement = document.querySelector("main");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setRecsVisible(true);
          observer.disconnect();
        }
      },
      { root: mainElement, threshold: 0.01, rootMargin: "300px" },
    );

    const currentRef = recsRef.current;
    if (currentRef) {
      observer.observe(currentRef);
    }

    return () => {
      observer.disconnect();
    };
  }, [product.id]);

  useEffect(() => {
    // ADMIN-090 (#102): com o interruptor desligado nada do que volta é
    // renderizado -- não gastar consulta ao banco nem assinatura de tempo
    // real por visita de produto. `config.enableReviews` entra nas
    // dependências para religar a busca se o flag voltar sem recarregar.
    if (!config.enableReviews) return;

    getReviewsByProduct(product.id);

    const unsubscribe = subscribeToReviews(() => {
      getReviewsByProduct(product.id, { silencioso: true });
    }, product.id);

    return () => {
      unsubscribe();
    };
  }, [
    product.id,
    config.enableReviews,
    getReviewsByProduct,
    subscribeToReviews,
  ]);

  // Preload das imagens da primeira fileira de recomendações, para o
  // scroll-down ser instantâneo.
  // Laudo 0109 (C1): era `img.src = r.images[0]` cru — 4 ORIGINAIS
  // (vários MB cada) baixadas só de a seção existir. Agora: a mesma
  // largura que o card pede (640, o `src` padrão do LazyImage) e a
  // guarda de rede lenta de prefetchImage.
  useEffect(() => {
    if (!recsVisible || recommendations.length === 0) return;
    recommendations.slice(0, 4).forEach((r) => {
      if (r.images?.[0] && typeof window !== "undefined") {
        prefetchImage(imagemRedimensionada(r.images[0], { width: 640 }));
      }
    });
  }, [recsVisible, recommendations, prefetchImage]);

  // Calculate average rating and count on the fly based on fetched reviews, with fallbacks from mapped product view
  // Caça 4 (V4): quem está logado também lê a avaliação AINDA NÃO APROVADA
  // (a do próprio autor e, para quem administra, todas). Ela aparece na lista
  // com o selo "Em análise", mas não entra na nota, na contagem nem nas
  // barras. Sem `status` = publicada (vitrine pública, avaliações antigas).
  const avaliacoesPublicadas = reviews.filter(
    (r) => (r.status ?? "publicada") === "publicada",
  );
  // Loja grande (26/11/2026): a lista traz só as mais recentes. Com mais no
  // banco (`temMais`), a nota, a contagem e as barras vêm da contagem do
  // banco por estrela; sem ela (falhou ou ainda vem), dos números do
  // catálogo — nunca das avaliações que a lista trouxe.
  const resumoDoBanco =
    resumoDasAvaliacoes?.productId === product.id && resumoDasAvaliacoes.temMais
      ? resumoDasAvaliacoes
      : null;
  const porNotaDoBanco = resumoDoBanco?.porNota ?? null;
  const totalDoBanco = porNotaDoBanco?.reduce((acc, n) => acc + n, 0) ?? 0;
  // Lista vazia: só a consulta que JÁ respondeu a esvazia de verdade; antes
  // (ou se falhou) vale a contagem do produto.
  const reviewCount = resumoDoBanco
    ? porNotaDoBanco
      ? totalDoBanco
      : (product.reviewCount ?? 0)
    : reviews.length > 0 || produtoRespondido === product.id
      ? avaliacoesPublicadas.length
      : (product.reviewCount ?? 0);
  const averageRating = resumoDoBanco
    ? porNotaDoBanco
      ? arredondarMediaDeAvaliacoes(
          porNotaDoBanco.reduce((acc, n, i) => acc + n * (i + 1), 0),
          totalDoBanco,
        )
      : (product.rating ?? 5)
    : avaliacoesPublicadas.length > 0
      ? arredondarMediaDeAvaliacoes(
          avaliacoesPublicadas.reduce((acc, r) => acc + r.rating, 0),
          avaliacoesPublicadas.length,
        )
      : reviews.length > 0
        ? 0
        : (product.rating ?? 5);
  const temPublicadas = resumoDoBanco
    ? reviewCount > 0
    : avaliacoesPublicadas.length > 0;
  // Só há avaliação em análise (a da própria cliente): nada de "(0)" nem de
  // "Sem avaliações ainda" em cima do comentário que ela acabou de enviar.
  const soEmAnalise = !temPublicadas && reviews.length > 0;
  const notaComVirgula = averageRating.toFixed(1).replace(".", ",");

  const modeloDeEixos = useMemo(
    () => criarEixosDaVariacao(product.variants ?? []),
    [product.variants],
  );
  const { fileiras, variante } = useMemo(
    () => fileirasDeVariacao(product.variants, selectedVariants),
    [product.variants, selectedVariants],
  );
  const variantGroups = Object.fromEntries(
    fileiras.map((f) => [f.nome, f.valores]),
  );
  const pendentes = tentouSemEscolher
    ? fileiras.filter((f) => !selectedVariants[f.nome]).map((f) => f.nome)
    : [];
  const escolhaPendente = pendentes.length > 0;
  // Tudo escolhido: o alerta cumpriu o papel. Desmarcar depois não o traz de
  // volta -- só um novo toque em "Adicionar" sem escolher.
  const faltaAlgo = fileiras.some((f) => !selectedVariants[f.nome]);
  useEffect(() => {
    if (!faltaAlgo) setTentouSemEscolher(false);
  }, [faltaAlgo]);
  const legadoIndependente = useMemo(
    () =>
      new Set(product.variants?.filter((v) => v.active).map((v) => v.name))
        .size > 1,
    [product.variants],
  );
  const variantesDoLegado = useCallback(
    (escolha: Record<string, string>) =>
      Object.entries(escolha)
        .map(([name, value]) =>
          product.variants?.find(
            (v) => v.active && v.name === name && v.value === value,
          ),
        )
        .filter((v): v is ProductVariant => !!v),
    [product.variants],
  );
  const selectedVariantObjects = useMemo(
    () =>
      legadoIndependente
        ? variantesDoLegado(selectedVariants)
        : variante
          ? [variante]
          : [],
    [legadoIndependente, selectedVariants, variante, variantesDoLegado],
  );

  // Laudo 31/08 (menor E): `||` tratava o override ZERO como ausência — o
  // preço exibido de uma variação-brinde era o do produto. `??` só cai no
  // acumulado quando a variação não tem override de verdade (null/undefined),
  // a mesma semântica do COALESCE do servidor.
  //
  // O preço mostrado é o da variação PRINCIPAL (a primeira pela ordem fixa):
  // a mesma que vai ao carrinho e que o servidor cobra. O ajuste de uma outra
  // escolha nunca é cobrado, então também não é mostrado.
  const currentPrice = precoDaEscolha(product, selectedVariantObjects);
  // Antes de a cliente escolher, a página diz o MESMO que o card da vitrine
  // (menor preço à venda, "A partir de", "De" e % OFF só se forem reais), em
  // vez do preço base. Escolhida a variação, vale `currentPrice`.
  // A escolha parcial restringe a vitrine às combinações ainda possíveis.
  // Não altera o preço calculado nem a identidade enviada ao carrinho.
  const escolhasParciais = Object.entries(selectedVariants);
  const linhasDaVitrine =
    !legadoIndependente && escolhasParciais.length > 0
      ? product.variants?.filter(
          (v) =>
            v.active &&
            escolhasParciais.every(([nome, valor]) =>
              dividirEmAtributos(v.name, v.value).some(
                (atributo) =>
                  atributo.name === nome && atributo.value === valor,
              ),
            ),
        )
      : product.variants;
  // Cadastro antigo, escolha incompleta SEM o grupo principal (o que o servidor
  // cobra): o ajuste do outro grupo é um preço que nenhuma combinação paga.
  const principalDoLegado = ordenarPelaGrade(
    product.variants?.filter((v) => v.active) ?? [],
  )[0]?.name;
  const semOPrincipal =
    legadoIndependente &&
    faltaAlgo &&
    !selectedVariantObjects.some((v) => v.name === principalDoLegado);
  const vitrine =
    selectedVariantObjects.length === 0 || semOPrincipal
      ? precoDeVitrine({ ...product, variants: linhasDaVitrine })
      : null;
  const precoExibido = vitrine ? vitrine.preco : currentPrice;
  const originalExibido = vitrine
    ? vitrine.precoOriginal
    : product.originalPrice;
  // Estoque que a cliente pode levar com UMA escolha de variações (o menor
  // entre as escolhidas; sem escolha, o do produto). Separado de `currentStock`
  // para a troca de variação conferir a escolha NOVA antes de renderizar.
  const variantesDaEscolha = (
    escolha: Record<string, string>,
  ): ProductVariant[] => {
    if (escolha === selectedVariants) return selectedVariantObjects;
    if (legadoIndependente) return variantesDoLegado(escolha);
    const escolhida = fileirasDeVariacao(product.variants, escolha).variante;
    return escolhida ? [escolhida] : [];
  };
  const estoqueDaEscolha = (escolha: Record<string, string>): number => {
    if (Object.keys(variantGroups).length === 0) return product.stock;
    const escolhidos = new Map(Object.entries(escolha));
    if (legadoIndependente) {
      const fileirasDaEscolha =
        escolha === selectedVariants
          ? fileiras
          : fileirasDeVariacao(product.variants, escolha).fileiras;
      if (fileirasDaEscolha.length === 0) return product.stock;
      // Grupos independentes (ex.: Cor e Tamanho em linhas separadas): a
      // cliente precisa de 1 unidade de cada grupo, então o limite real é o
      // menor entre o valor escolhido (ou o maior disponível do grupo). Se um
      // grupo zerou, o limite é 0 — nunca a soma das outras variantes.
      return Math.min(
        ...fileirasDaEscolha.map((f) => {
          const valor = escolhidos.get(f.nome);
          if (valor !== undefined) {
            return f.valores.find((v) => v.valor === valor)?.estoque ?? 0;
          }
          return f.valores.reduce((maior, v) => Math.max(maior, v.estoque), 0);
        }),
      );
    }
    const resolvido =
      escolha === selectedVariants
        ? { fileiras, variante }
        : fileirasDeVariacao(product.variants, escolha);
    if (resolvido.variante) {
      return resolvido.variante.stockIncrement || 0;
    }
    // Escolha PARCIAL (só o tamanho, sem a cor): cada valor marcado já traz o
    // estoque das combinações que ainda cabem; vale o menor deles. Sem
    // nenhuma marcação vale a soma da primeira fileira (ou o total do produto
    // quando não há fileira ativa).
    const marcados = resolvido.fileiras.flatMap((f) =>
      f.valores
        .filter((v) => v.valor === escolhidos.get(f.nome))
        .map((v) => v.estoque),
    );
    if (marcados.length > 0) return Math.min(...marcados);
    const primeiraFileira = resolvido.fileiras.at(0);
    return primeiraFileira
      ? primeiraFileira.valores.reduce((soma, v) => soma + v.estoque, 0)
      : product.stock;
  };
  const currentStock = estoqueDaEscolha(selectedVariants);

  // Foto da COR escolhida mesmo sem linha completa (só a cor, sem o tamanho):
  // a primeira linha ativa com foto cujo valor no eixo de cor bate com a
  // escolha. A foto da cor costuma estar numa linha só da grade. Mesma regra
  // do card da vitrine (`fotoDaCor` do ProductCard).
  const fotoDaCorEscolhida = (escolha: Record<string, string>) =>
    fotoDaCorNoModelo(modeloDeEixos, escolha);
  const fotosApontadasPelaSelecao = useMemo(() => {
    const dasLinhas = selectedVariantObjects
      .map((v) => v.imageUrl)
      .filter((url): url is string => !!url);
    if (dasLinhas.length > 0) return dasLinhas;
    const daCor = fotoDaCorNoModelo(modeloDeEixos, selectedVariants);
    return daCor ? [daCor] : [];
  }, [modeloDeEixos, selectedVariantObjects, selectedVariants]);
  // A foto que a escolha aponta: a da variação escolhida e, sem ela, a da cor.
  const fotosQueAEscolhaAponta = (
    escolha: Record<string, string>,
  ): string[] => {
    if (escolha === selectedVariants) return fotosApontadasPelaSelecao;
    const dasLinhas = variantesDaEscolha(escolha)
      .map((v) => v.imageUrl)
      .filter((url): url is string => !!url);
    if (dasLinhas.length > 0) return dasLinhas;
    const daCor = fotoDaCorEscolhida(escolha);
    return daCor ? [daCor] : [];
  };

  const fotosReais = useMemo(
    () => soFotosReais(product.images),
    [product.images],
  );
  // As fotos da galeria: as do produto e, se uma variação escolhida aponta
  // uma foto que o produto não tem mais, essa foto no fim. A variação com
  // foto NÃO esconde as outras -- só leva a galeria até a dela.
  const fotosDaGaleria = useMemo(() => {
    const extras = fotosApontadasPelaSelecao.filter(
      (url) => !fotosReais.includes(url),
    );
    return [...fotosReais, ...new Set(extras)];
  }, [fotosApontadasPelaSelecao, fotosReais]);
  const fotosDaEscolha = (escolha: Record<string, string>): string[] => {
    if (escolha === selectedVariants) return fotosDaGaleria;
    const extras = fotosQueAEscolhaAponta(escolha).filter(
      (url) => !fotosReais.includes(url),
    );
    return [...fotosReais, ...new Set(extras)];
  };
  // Onde a galeria para para uma escolha (-1: a escolha não aponta foto).
  const posicaoDaFotoDaEscolha = (escolha: Record<string, string>) => {
    const apontadas = fotosQueAEscolhaAponta(escolha);
    const foto = apontadas[0];
    if (!foto) return -1;
    if (escolha === selectedVariants) return fotosDaGaleria.indexOf(foto);
    const extras = apontadas.filter((url) => !fotosReais.includes(url));
    return [...fotosReais, ...new Set(extras)].indexOf(foto);
  };
  // Opção única já marcada ao abrir: a galeria nasce na foto dela.
  const [currentImageIndex, setCurrentImageIndex] = useState(() =>
    Math.max(posicaoDaFotoDaEscolha(selectedVariants), 0),
  );
  // A faixa pode encolher (foto extra some ao desmarcar a variação).
  const indiceDaFoto = Math.min(
    currentImageIndex,
    Math.max(fotosDaGaleria.length - 1, 0),
  );

  // A URL identifica a foto ligada à escolha, mesmo se foi reaberta à mão.
  const galeriaMostraFotoDaEscolha = (escolha: Record<string, string>) =>
    fotosQueAEscolhaAponta(escolha).some(
      (foto) => foto === fotosDaGaleria.at(indiceDaFoto),
    );

  // ESCOLHER uma variação (usado pelos botões da página e pelo menu da barra
  // fixa de baixo). A quantidade já escolhida nunca passa do estoque da
  // combinação nova: a cliente que pediu 5 do vermelho (10) e troca para o
  // azul (2) fica com 2 e é avisada, em vez de a tela mostrar 5 e o carrinho
  // cortar depois. Havendo foto para a nova escolha, a galeria vai até ela.
  const escolherVariante = (grupo: string, valor: string) => {
    // Valor sem estoque em combinação nenhuma: nada muda. Valor só apagado pela
    // combinação atual (existe em outra): entra e solta o que deixou de combinar
    // -- a escolha nunca fica incoerente e a compra segue exigindo uma linha
    // completa com estoque (`variante`).
    const proxima = aplicarEscolhaDeVariacao(
      product.variants ?? [],
      selectedVariants,
      grupo,
      valor,
    );
    if (!proxima) return;
    const mantidas = new Map(Object.entries(proxima));
    const soltas = Object.entries(selectedVariants)
      .filter(([nome]) => nome !== grupo && !mantidas.has(nome))
      .map(([nome, escolhido]) => `${nome} ${escolhido}`);
    setAvisoDaEscolha(
      soltas.length === 0
        ? ""
        : soltas.length === 1
          ? `Opção desmarcada: ${soltas[0]}`
          : `Opções desmarcadas: ${soltas.join(" e ")}`,
    );
    setSelectedVariants(proxima);
    const posicao = posicaoDaFotoDaEscolha(proxima);
    if (posicao >= 0) setCurrentImageIndex(posicao);
    else if (galeriaMostraFotoDaEscolha(selectedVariants))
      setCurrentImageIndex(0);
    const estoque = estoqueDaEscolha(proxima);
    if (estoque > 0 && quantity > estoque) {
      setQuantity(estoque);
      toast.warning(textoSoRestam(estoque), {
        description: `Ajustamos a quantidade para ${estoque}.`,
      });
    }
  };
  // Página e folha desmarcam ao tocar de novo: permite sair de combinações
  // incompatíveis sem escolher outra opção pela cliente.
  const alternarVariante = (grupo: string, valor: string) => {
    if (selectedVariants[grupo] !== valor) {
      escolherVariante(grupo, valor);
      return;
    }
    // Opção única já marcada: tocar nela é confirmar, não desfazer. Desmarcar
    // devolveria o "Falta escolher" por uma fileira que não tem outra opção.
    if (fileiras.find((f) => f.nome === grupo)?.valores.length === 1) return;
    const proxima = Object.fromEntries(
      Object.entries(selectedVariants).filter(([nome]) => nome !== grupo),
    );
    setSelectedVariants(proxima);
    if (
      galeriaMostraFotoDaEscolha(selectedVariants) &&
      !galeriaMostraFotoDaEscolha(proxima)
    ) {
      setCurrentImageIndex(Math.max(posicaoDaFotoDaEscolha(proxima), 0));
      return;
    }

    // Uma foto extra pode sair antes da foto exibida e mudar sua posição.
    const fotoAtual = fotosDaGaleria.at(indiceDaFoto);
    if (!fotoAtual) return;
    const posicao = fotosDaEscolha(proxima).indexOf(fotoAtual);
    if (posicao >= 0) setCurrentImageIndex(posicao);
  };
  const variantImage = fotosApontadasPelaSelecao[0];
  const fotoDaMiniatura = soFotosReais([
    variantImage,
    ...(product.images ?? []),
  ])[0];
  const miniaturaReduzida = imagemRedimensionada(fotoDaMiniatura, {
    width: 200,
  });

  // A quantidade nunca passa do estoque da variação VIVA: 5 num tamanho com
  // 10, trocar para um com 2, tem que descer para 2 -- sem isso o "+" trava
  // em 5, a página diz "Adicionado" e o carrinho recusa ("Apenas 2
  // unidades"). Mesma regra do card (ProductCard). Só desce, nunca sobe.
  useEffect(() => {
    setQuantity((atual) => Math.min(atual, Math.max(currentStock, 1)));
  }, [currentStock]);

  const isLowStock = currentStock <= 3 && currentStock > 0;
  const escolhaIndisponivel =
    Object.entries(selectedVariants).some(([name, value]) => {
      const fileira = fileiras.find((f) => f.nome === name);
      // Fileira que sumiu por inteiro (a lojista desligou todas as opções
      // dela com a página aberta): não há o que escolher, então a escolha
      // velha guardada aqui não vale nem trava -- nunca vai ao carrinho
      // (`selectedVariantObjects` só olha o que ainda existe).
      if (!fileira) return false;
      return !fileira.valores.some((v) => v.valor === value);
    }) ||
    (fileiras.length > 0 &&
      fileiras.every((f) => selectedVariants[f.nome]) &&
      !variante);
  // Grupo com TODAS as opções desligadas não trava a compra: o servidor, o
  // carrinho e o card seguem vendendo pelo produto base. Só trava a opção
  // ESCOLHIDA que deixou de existir numa fileira que continua na tela.
  const variacaoIndisponivel = escolhaIndisponivel;
  // Cadastro antigo com grupos separados (Cor e Tamanho): se UM grupo não tem
  // nenhuma opção com estoque, nenhuma combinação se compra, mesmo que o
  // outro grupo tenha unidades. Mesma conta de `disponivel` das fileiras.
  const grupoSemEstoque = useMemo(
    () =>
      fileirasDeVariacao(product.variants).fileiras.some((f) =>
        f.valores.every((v) => !v.disponivel),
      ),
    [product.variants],
  );
  // Pausado pela lojista com a ficha aberta: nada de compra.
  const produtoPausado = product.isActive === false;
  const indisponivel = variacaoIndisponivel || produtoPausado;
  const isOutOfStock = currentStock <= 0 || indisponivel || grupoSemEstoque;
  // Só esconde o atalho da barra fixa quando não há nenhuma variação comprável
  // (pausado ou grupo inteiro zerado). Se só a opção escolhida sumiu, a barra
  // continua deixando abrir a folha para trocar para outra opção em estoque.
  const podeEscolherNaBarra =
    fileiras.length > 0 && !produtoPausado && !grupoSemEstoque;
  const discount = originalExibido
    ? percentualDeDesconto(originalExibido, precoExibido)
    : 0;

  // ProductCard-520 + T3 (23/09): `product.freeShipping` só é verdade
  // DENTRO do preset "por_produto" (local OU nacional) ou em "sempre" de
  // qualquer um dos dois canais -- mesmo raciocínio de ProductCard.tsx.
  // Fora disso a marcação pode ser resíduo de campanha antiga que a loja já
  // desligou; sem esta guarda a folha do produto anunciava grátis que o
  // carrinho (que já obedece a regra por modalidade) ia cobrar.
  const promessasDaLoja = useMemo(() => promessasDeFrete(config), [config]);
  // IMPORTANTE (revisão Opus, pós-T3): o selo mostrava "Grátis" sem
  // qualificar onde vale — mesmo defeito que os outros 6 pontos de selo já
  // tinham corrigido com `fraseDoSeloDeFreteGratis` (esta folha era o único
  // que ainda faltava). `null` = nenhum canal promete para ESTE produto —
  // mesmo critério que `produtoTemFreteGratisPrometido` usava.
  const fraseDoSelo = fraseDoSeloDeFreteGratis(
    promessasDaLoja,
    product.freeShipping,
  );

  const handleAddToCart = (
    e?: React.MouseEvent<HTMLButtonElement>,
  ): boolean => {
    if (isOutOfStock) return false;
    const statusAtual = cartStatusRef.current;
    if (statusAtual !== "idle") {
      toast.info(
        statusAtual === "success"
          ? "Adicionado ao carrinho"
          : "Adicionando ao carrinho",
        {
          description:
            "Aguarde o botão voltar a Adicionar para incluir outra opção.",
        },
      );
      return false;
    }

    const missingVariations = Object.keys(variantGroups).filter(
      (groupName) => !selectedVariants[groupName],
    );

    if (missingVariations.length > 0) {
      // O título fica curto e fixo para nunca truncar -- o nome do grupo
      // que falta mora na descrição, que tem espaço de sobra e quebra em
      // várias linhas. Antes era o contrário: o grupo ficava no fim de um
      // título que cortava com reticências, e a pessoa nunca descobria o
      // que faltava escolher.
      const artigoEOpcao =
        missingVariations.length === 1 ? "a opção de" : "as opções de";
      setTentouSemEscolher(true);
      toast.warning("Falta escolher", {
        description: `Escolha ${artigoEOpcao} ${missingVariations.join(", ")} antes de adicionar ao carrinho.`,
      });
      // Na página o aviso sozinho deixava o foco no "Adicionar": leva-o à 1ª
      // opção habilitada do 1º grupo que falta, como a folha faz no celular
      // (`focarEscolhaDaFolha`). Com a folha aberta, o foco é dela.
      if (!folhaAberta) {
        const [primeiroQueFalta] = missingVariations;
        const indice = fileiras.findIndex((f) => f.nome === primeiroQueFalta);
        const linhas = document
          .getElementById(idDasFileirasDaPagina)
          ?.querySelectorAll(':scope > [role="group"]');
        linhas
          ?.item(indice)
          ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
          ?.focus();
      }
      return false;
    }

    // Produto de cadastro antigo com cor e tamanho separados: as DUAS
    // escolhas vão para o carrinho, na ordem do cadastro (e não na ordem dos
    // toques, senão Azul-depois-P e P-depois-Azul seriam duas linhas). O
    // primeiro id segue sendo o que o pedido envia e o preço lê; a chave
    // composta só diz QUAL combinação é esta linha (escolhas-do-item.ts).
    const escolhasDaLinha = ordenarPelaGrade(selectedVariantObjects);
    const variantNames = escolhasDaLinha
      .map((v) => `${v.name}: ${v.value}`)
      .join(", ");
    const imgSrc = miniaturaReduzida;

    // Pede ao carrinho ANTES de comemorar (mesmo critério do ProductCard): se
    // nada entrou (estoque já todo no carrinho), não anima nem fica verde --
    // o aviso de estoque do carrinho é a única resposta.
    const entrou = onAddToCart(
      quantity,
      chaveDaVariacao(
        escolhasDaLinha[0]?.id,
        escolhasDaLinha.slice(1).map((v) => v.id),
      ) || undefined,
      variantNames,
    );
    if (entrou === 0) return false;

    cartStatusRef.current = "loading";
    setCartStatus("loading");

    const adicionadoTimerId = setTimeout(() => {
      cartStatusTimersRef.current.delete(adicionadoTimerId);
      cartStatusRef.current = "success";
      setCartStatus("success");
      const idleTimerId = setTimeout(() => {
        cartStatusTimersRef.current.delete(idleTimerId);
        cartStatusRef.current = "idle";
        setCartStatus("idle");
      }, 1500);
      cartStatusTimersRef.current.add(idleTimerId);
    }, 750);
    cartStatusTimersRef.current.add(adicionadoTimerId);

    if (e?.currentTarget) {
      triggerFlyingCartAnimation(e.currentTarget, imgSrc);
    }
    return true;
  };

  const urlDoProduto = `${globalThis.location?.origin || "https://ickous-marketplace.vercel.app"}/product-detail?id=${encodeURIComponent(product.id)}`;
  const compartilhandoRef = useRef(false);

  const handleShare = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (compartilhandoRef.current) return;
    compartilhandoRef.current = true;
    try {
      // Tentativa nova = campo do plano B de uma falha anterior sai da página.
      setLinkParaCopiar(null);
      // O texto de compartilhar vem dos presets de Minha loja (mensagem pronta
      // com [nome], [preco] e [link]); a regra de montagem é a MESMA da prévia
      // que a lojista aprova (`montarMensagemDeCompartilhar`). Preço segue a
      // escolha na página; só a opção esgotada não pode fazer o produto inteiro
      // parecer esgotado (o link abre sem opção escolhida).
      const soAEscolhaEsgotou =
        isOutOfStock && !produtoPausado && produtoDisponivel(product);
      const vitrineDoLink = soAEscolhaEsgotou
        ? precoDeVitrine(product)
        : vitrine;
      const {
        texto: textoDoShare,
        temLink: temMarcadorDeLink,
        completa: textoParaCopiar,
      } = montarMensagemDeCompartilhar(config.shareText, {
        nome: product.name,
        preco: reais(vitrineDoLink?.preco ?? precoExibido),
        link: urlDoProduto,
        aPartirDe: Boolean(vitrineDoLink?.aPartirDe),
        esgotado: isOutOfStock && !soAEscolhaEsgotou,
      });
      const shareData = {
        title: product.name,
        text: textoDoShare,
        url: urlDoProduto,
      };

      const copiarOLink = async () => {
        try {
          await navigator.clipboard.writeText(textoParaCopiar);
          toast.success("Link copiado!", {
            description:
              "O link do produto foi copiado para a área de transferência.",
          });
        } catch {
          setLinkParaCopiar({ url: shareData.url });
          toast.error("Não consegui copiar", {
            description:
              "Seu navegador bloqueou a cópia. O link está no campo logo abaixo do nome do produto: toque nele e copie.",
          });
        }
      };

      if (navigator.share) {
        try {
          // O menu de compartilhar do celular (WhatsApp no Android, por
          // exemplo) costuma juntar `text` e `url` numa mensagem só. Quando o
          // modelo da lojista já trouxe [link], a URL está dentro do texto —
          // mandá-la também no campo `url` a repetiria. Sem [link], o texto
          // não tem URL e ela segue no campo `url`, uma vez só.
          await navigator.share(
            temMarcadorDeLink
              ? { title: shareData.title, text: shareData.text }
              : shareData,
          );
        } catch (err) {
          // Cancelar a folha do aparelho (AbortError) é escolha da cliente:
          // silêncio. Qualquer outra falha da folha cai na cópia do link, o
          // mesmo caminho de quem não tem menu de compartilhar.
          if ((err as { name?: string } | null)?.name === "AbortError") {
            console.log("Share cancelled");
            return;
          }
          await copiarOLink();
        }
      } else {
        await copiarOLink();
      }
    } finally {
      compartilhandoRef.current = false;
    }
  };

  const handleWhatsApp = () => {
    const variantInfo = selectedVariantObjects
      .flatMap((v) => {
        const nome = textoSemControlesDeDirecao(v.name).trim();
        const valor = textoSemControlesDeDirecao(v.value).trim();
        if (!nomeTemConteudoVisivel(nome) || !nomeTemConteudoVisivel(valor)) {
          return [];
        }
        return [`${nome}: ${valor}`];
      })
      .join(", ");
    // Escolha incompleta: o preço da tela é "a partir de", que nenhuma
    // combinação paga. Por escrito à lojista só vai o preço de uma escolha
    // completa; antes disso a conversa é uma dúvida, sem preço.
    const precoNaMensagem = faltaAlgo ? "" : ` - ${reais(currentPrice)}`;
    const nomeNaMensagem = cortarTexto(product.name, 120);
    const message = `Olá! Tenho interesse no produto: ${nomeNaMensagem}${variantInfo ? ` (${variantInfo})` : ""}${precoNaMensagem}`;
    let phone = limparTelefoneBrasileiro(config.whatsappNumber);
    if (phone.length === 11 || phone.length === 10) {
      phone = `55${phone}`;
    }
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    abrirWhatsapp(url);
  };

  // Schema.org JSON-LD
  const structuredData = {
    "@context": "https://schema.org/",
    "@type": "Product",
    name: product.name,
    ...(fotosReais.length > 0 && { image: fotosReais }),
    description: product.description,
    sku: product.id,
    offers: {
      "@type": "Offer",
      url: globalThis.location.href,
      priceCurrency: "BRL",
      price: precoExibido,
      availability: isOutOfStock
        ? "https://schema.org/OutOfStock"
        : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
    },
    // ADMIN-090 (#101): com o interruptor "Avaliações dos Clientes"
    // desligado, o JSON-LD não pode publicar aggregateRating para os
    // buscadores — era o único gate que faltava além da UI.
    ...(config.enableReviews &&
      reviewCount > 0 && {
        aggregateRating: {
          "@type": "AggregateRating",
          ratingValue: averageRating.toFixed(1),
          reviewCount: reviewCount,
        },
      }),
  };

  const metaDescription =
    product.metaDescription || resumoParaPrevia(product.description ?? "", 150);
  const metaTitle = product.metaTitle || product.name;
  const nomeDaLoja = config.storeName?.trim() || branding.appName;
  const metaImage = fotosReais[0] || "";

  useDocumentMeta({
    title: product.metaTitle || `${product.name} | ${nomeDaLoja}`,
    names: {
      description: metaDescription,
      "twitter:card": "summary_large_image",
      "twitter:title": metaTitle,
      "twitter:description": metaDescription,
      "twitter:image": metaImage,
    },
    properties: {
      "og:title": metaTitle,
      "og:description": metaDescription,
      "og:image": metaImage,
      "og:type": "product",
      "og:url": urlDoProduto,
    },
    jsonLd: structuredData,
    jsonLdId: "product-structured-data",
  });

  const temWhatsapp = lojaTemWhatsapp(config.whatsappNumber);
  const opcoesEscolhidasNaBarra =
    scrolled && variante
      ? fileiras.map((f) => selectedVariants[f.nome]).join(" · ")
      : null;

  return (
    <div
      data-produto-desktop="tela"
      className={cn(
        "pb-customer relative min-h-full bg-background text-foreground",
        // lg:pb-0 (revisão F3, 28/09): no desktop o rodapé da loja fecha a
        // página -- o respiro do pb-customer vira vão morto em cima dele.
        // lg:shrink-0 (F3, 29/09): o wrapper da cliente (App.tsx, size-full +
        // min-h-full em flex-col) espreme a raiz da view até o piso de
        // min-h-full (1 viewport) com flex-shrink, enquanto o conteúdo
        // transborda por baixo. Com o rodapé da loja (F1) montado como irmão
        // DEPOIS da view, dentro do mesmo container de rolagem, ele caía no
        // MEIO da página -- a descrição rolava por baixo do bloco preto.
        // Recusando o encolhimento no desktop, a raiz volta a medir o
        // conteúdo inteiro e o rodapé desenha depois de tudo.
        "lg:shrink-0 lg:pb-0",
      )}
    >
      <div
        data-produto-peca="grade"
        className={cn(
          CONTAINER_DO_COMPUTADOR,
          "lg:grid lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-x-12 lg:gap-y-8 lg:pt-8 xl:grid-cols-[minmax(0,1fr)_440px]",
        )}
      >
        {/* Image Gallery */}
        <div
          data-produto-peca="galeria"
          className="mx-4 mt-4 overflow-hidden rounded-[28px] lg:col-start-1 lg:row-start-1 lg:mx-0 lg:mt-0 lg:min-w-0"
        >
          <GaleriaDoProduto
            fotos={fotosDaGaleria}
            nome={product.name}
            indice={indiceDaFoto}
            onMudarIndice={setCurrentImageIndex}
            acoes={
              <div
                data-produto-peca="acoes-foto"
                className="absolute right-4 top-4 z-10 flex gap-2"
              >
                {/* Laudo de acessibilidade 03/09, achado 2: o botão tem nome
                    (o mesmo padrão do "Compartilhar" ao lado). */}
                <BotaoDeFavorito
                  nome={product.name}
                  rotulo={
                    isFavorite
                      ? "Remover dos favoritos"
                      : "Adicionar aos favoritos"
                  }
                  favorito={isFavorite}
                  onClick={() => onToggleFavorite()}
                />
                <button
                  onClick={handleShare}
                  aria-label="Compartilhar"
                  className="grid size-11 shrink-0 place-items-center rounded-full border border-zinc-200 bg-white text-zinc-950 shadow-sm outline-none transition-transform active:scale-90 focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white dark:focus-visible:ring-white lg:hover:bg-muted"
                >
                  <Share2 aria-hidden="true" className="block size-5" />
                </button>
              </div>
            }
          />
        </div>
        {/* Product Info */}
        <div className={cn("px-5 py-4", "lg:contents")}>
          <div
            data-produto-peca="compra"
            className={cn(
              COLUNA_FIXA_NO_COMPUTADOR,
              "lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:min-w-0 lg:rounded-3xl lg:border lg:border-border lg:bg-background lg:p-8",
              // Elevação discreta no desktop: o cartão de compra é o ponto
              // de ação da página -- a sombra o destaca do fundo sem peso
              // (spec §3.1: cartões arredondados, sem blocos pesados).
              "lg:shadow-[0_1px_2px_rgba(0,0,0,0.03),0_16px_40px_-12px_rgba(0,0,0,0.08)]",
            )}
          >
            {/* Breadcrumbs */}
            <nav
              data-produto-peca="caminho"
              aria-label="Caminho"
              className={cn(
                "scrollbar-hide mb-1 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap text-[11px] font-bold uppercase tracking-widest text-muted-foreground",
                "lg:mb-2 lg:gap-2",
              )}
            >
              <button
                type="button"
                onClick={() => onNavigate?.("home")}
                className="min-h-11 rounded-sm py-2 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Início
              </button>
              <ChevronRight className="size-2.5" />
              <span
                className={cn(
                  // A categoria vem do banco com caixa variada ("brinquedo",
                  // "TÊNIS FEMININO") -- o capitalize uniformiza o rastro no
                  // desktop sem tocar no dado (achado da prévia de 29/09).
                  "lg:capitalize",
                )}
              >
                {product.category}
              </span>
              <ChevronRight className="size-2.5" />
              <span
                className={cn(
                  "max-w-[150px] truncate text-foreground",
                  "lg:max-w-[260px]",
                )}
              >
                {product.name}
              </span>
            </nav>

            <div className="mb-3 space-y-1.5">
              <h1 className="break-words text-2xl font-black leading-tight tracking-tight text-foreground lg:text-3xl">
                {product.name}
              </h1>
              {config.enableReviews && reviewCount > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <StarRating rating={averageRating} size={12} />
                  <span className="text-xs font-medium text-muted-foreground">
                    {notaComVirgula} ({reviewCount})
                  </span>
                </div>
              )}
            </div>

            {linkParaCopiar && (
              <div className="mb-3 space-y-1.5 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <p
                  role="status"
                  aria-live="polite"
                  className="text-sm text-zinc-700"
                >
                  Não consegui copiar sozinho. Segure no link abaixo, selecione
                  e copie.
                </p>
                <textarea
                  ref={campoDoLinkRef}
                  readOnly
                  aria-label="Link do produto para copiar manualmente"
                  value={linkParaCopiar.url}
                  onFocus={(e) => e.currentTarget.select()}
                  rows={3}
                  className="w-full resize-none break-all rounded-lg border border-zinc-200 bg-white p-2 font-mono text-sm text-zinc-900"
                />
              </div>
            )}

            {conferenciaDoProdutoFalhou && (
              <div
                role="status"
                data-produto-peca="aviso-desatualizado"
                className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 text-[13px] leading-5 text-amber-800 dark:text-amber-300"
              >
                <p className="py-2">
                  Não conseguimos conferir este produto agora. Preço e
                  disponibilidade podem estar desatualizados.
                </p>
                <button
                  type="button"
                  disabled={conferindoProduto}
                  onClick={() => {
                    void tentarConferirProdutoDeNovo();
                  }}
                  className="min-h-11 shrink-0 rounded-xl px-2 font-bold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {conferindoProduto ? "Conferindo…" : "Tentar de novo"}
                </button>
              </div>
            )}

            {/* A divisória separa o preço dos controles, mesmo sem variações. */}
            <div
              data-produto-peca="valor"
              className="mb-4 space-y-2 border-b border-border pb-4 lg:mb-5"
            >
              {vitrine?.aPartirDe && (
                <p className="text-xs font-semibold text-muted-foreground">
                  A partir de
                </p>
              )}
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span
                  className={cn(
                    "min-w-0 break-words text-[30px] font-bold leading-tight tracking-tight tabular-nums lg:text-4xl",
                    originalExibido && originalExibido > precoExibido
                      ? cn(
                          CLASSE_PRECO_PROMOCIONAL_TEXTO_GRANDE,
                          "dark:text-emerald-400",
                        )
                      : "text-foreground",
                  )}
                >
                  {reais(precoExibido)}
                </span>
                {originalExibido && originalExibido > precoExibido && (
                  <span className="min-w-0 break-words text-sm font-medium text-muted-foreground line-through">
                    De: {reais(originalExibido)}
                  </span>
                )}
                {discount > 0 && (
                  <span
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase",
                      CLASSE_SELO_DESCONTO,
                    )}
                  >
                    {vitrine?.aPartirDe ? "até " : ""}
                    {discount}% OFF
                  </span>
                )}
              </div>

              <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    isOutOfStock
                      ? "bg-muted-foreground"
                      : isLowStock
                        ? "bg-amber-600 dark:bg-amber-400"
                        : "bg-emerald-600 dark:bg-emerald-400",
                  )}
                />
                <span
                  className={
                    isOutOfStock
                      ? "text-muted-foreground"
                      : isLowStock
                        ? "text-amber-800 dark:text-amber-300"
                        : "text-emerald-700 dark:text-emerald-400"
                  }
                >
                  {isOutOfStock
                    ? produtoPausado
                      ? "Indisponível"
                      : "Esgotado"
                    : isLowStock
                      ? textoEstoqueBaixo(currentStock)
                      : `Em estoque: ${currentStock}`}
                </span>
              </div>

              {(product.isBestseller || fraseDoSelo) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {product.isBestseller && (
                    <span className="flex items-center gap-1 rounded-md border border-amber-100 bg-amber-50 px-2 py-0.5 text-[11px] font-bold uppercase text-amber-700">
                      <Flame className="size-3 fill-orange-500/20 text-orange-500" />
                      EM ALTA
                    </span>
                  )}
                  {fraseDoSelo && (
                    <span className="flex items-center gap-1 rounded-md border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold uppercase text-emerald-700">
                      <Truck className="animate-bounce-subtle size-3 text-emerald-600" />
                      {fraseDoSelo}
                    </span>
                  )}
                </div>
              )}
            </div>

            {fileiras.length > 0 && (
              <FileirasDeVariacao
                id={idDasFileirasDaPagina}
                fileiras={fileiras}
                escolha={selectedVariants}
                onEscolher={alternarVariante}
                pendentes={pendentes}
                aviso={avisoDaEscolha}
                naFicha
              />
            )}

            {indisponivel && (
              <p role="status" className="mb-3 text-sm text-muted-foreground">
                {produtoPausado ? (
                  "Produto indisponível no momento"
                ) : (
                  <>
                    Esta opção não está mais disponível. Escolha outra para
                    continuar.
                  </>
                )}
              </p>
            )}

            {/* O carrinho não divide a linha com os controles de apoio. */}
            <div
              data-produto-peca="fitas-compra"
              className="mb-5 flex flex-col gap-3 lg:mb-6"
            >
              {(!isOutOfStock || temWhatsapp) && (
                <div className="flex flex-wrap items-end justify-between gap-2">
                  {!isOutOfStock && (
                    <div className="space-y-1.5">
                      <p className="text-sm font-semibold">Quantidade</p>
                      <QuantitySelector
                        quantity={quantity}
                        maxQuantity={currentStock}
                        onChange={setQuantity}
                        size="pill"
                      />
                    </div>
                  )}

                  {temWhatsapp && (
                    <BotaoWhatsapp
                      onClick={handleWhatsApp}
                      title="Dúvidas no WhatsApp"
                      aria-label="Dúvidas no WhatsApp"
                      className="ms-auto size-auto min-h-[52px] gap-1.5 rounded-xl px-3 py-2 text-sm shadow-none [&>svg]:size-4"
                    >
                      WhatsApp
                    </BotaoWhatsapp>
                  )}
                </div>
              )}

              <button
                data-produto-peca="adicionar"
                onClick={handleAddToCart}
                aria-label={
                  !isOutOfStock && cartStatus === "idle"
                    ? "Adicionar ao carrinho"
                    : undefined
                }
                // Esgotado é PERMANENTE: `disabled` de verdade. "Adicionando…"/
                // "Adicionado" é passageiro: `aria-disabled` mantém o botão na
                // ordem de foco (com `disabled` o foco caía no body e o leitor
                // de tela ficava mudo). O bloqueio do clique duplo é a guarda
                // `cartStatus !== "idle"` em `handleAddToCart`.
                disabled={isOutOfStock}
                aria-disabled={
                  !isOutOfStock && cartStatus !== "idle" ? true : undefined
                }
                className={cn(
                  "flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-center text-sm font-bold leading-tight text-primary-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  cartStatus === "idle"
                    ? "bg-primary enabled:hover:shadow-md active:scale-[0.98]"
                    : "bg-primary/80",
                  // "Adicionado" pinta de verde (não é a cor da loja): o texto
                  // sobre o verde é branco, não o da cor da loja. 700 e não
                  // 600: com a frase à vista, o branco sobre 600 dá 3,77:1
                  // (AA pede 4,5:1 para texto pequeno); sobre 700 dá 5,48:1.
                  cartStatus === "success" &&
                    "bg-emerald-700 text-white shadow-emerald-200",
                  isOutOfStock &&
                    "bg-zinc-100 text-zinc-600 cursor-not-allowed hover:bg-zinc-100 shadow-none active:scale-100",
                )}
              >
                {isOutOfStock ? (
                  indisponivel ? (
                    "Indisponível"
                  ) : (
                    "Esgotado"
                  )
                ) : cartStatus === "loading" ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="size-4 flex-shrink-0 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground"
                    />
                    <span className="sr-only">Adicionando…</span>
                  </>
                ) : cartStatus === "success" ? (
                  <>
                    <Check
                      aria-hidden="true"
                      className="size-4 flex-shrink-0 duration-300 animate-in zoom-in"
                    />
                    {/* Texto à vista (02/12/2026): só o ✓ não dizia à cliente
                        que o item entrou, e ela tocava de novo. */}
                    <span>Adicionado ao carrinho</span>
                  </>
                ) : (
                  "Adicionar ao Carrinho"
                )}
              </button>
              {/* Região viva SEMPRE montada e invisível (sr-only): fala o
                  "Adicionado ao carrinho" que o leitor de tela não ouvia
                  (remover já era falado, pelo toast). Nasce vazia -- leitor
                  só anuncia mudança em região que já estava na árvore --, e
                  acompanha o MESMO "Adicionado" (✓) que quem enxerga vê. Fora
                  do fluxo (sr-only é absoluto): o layout da linha não muda. */}
              <span role="status" aria-live="polite" className="sr-only">
                {cartStatus === "success"
                  ? `Adicionado ao carrinho: ${product.name}`
                  : ""}
              </span>
            </div>
            {/* A cliente que vai comprar acha as regras de troca AQUI, sem
                sair da página: abre em folha, então o tamanho e a cor que
                ela escolheu ficam como estão. Discreto de propósito. */}
            <LinkDeTrocas className="text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </div>
          <div
            className={cn(
              "lg:col-start-1 lg:row-start-2 lg:min-w-0",
              // Respiro de fim de página no desktop: quando o rodapé da loja
              // (F1) está integrado, ele desenha depois desta coluna -- o
              // pb-24 garante que a última fileira de relacionados não cole
              // no bloco preto.
              "lg:pb-24",
            )}
          >
            {/* Sentinel for tab bar stickiness */}
            <div
              ref={stickySentinelRef}
              className="pointer-events-none h-0 w-full opacity-0"
            />

            {/* Luxury Segmented Tabs - iOS Style & STICKY */}
            <div
              data-produto-peca="barra-secoes"
              className={cn(
                "sticky top-0 z-40 transition-all duration-300 -mx-5 px-5 py-1 flex flex-col border-b mb-4",
                scrolled
                  ? "bg-white/80 backdrop-blur-md border-zinc-200/60 shadow-sm"
                  : "bg-transparent border-transparent",
                // Desktop: as margens negativas do celular sangravam a barra
                // sticky para fora da coluna de conteúdo. O border-t abre a
                // seção de leitura (abas + descrição) com um traço próprio,
                // separada da galeria e da compra (diagnóstico Codex 29/09:
                // "abas e conteúdo soltos, sem separação visual").
                "lg:mx-0 lg:px-0 lg:mb-6 lg:border-t lg:border-zinc-100 lg:pt-3",
              )}
            >
              <nav
                aria-label="Seções do produto"
                className={cn(
                  "mx-auto flex w-full max-w-[290px] items-center gap-0.5 rounded-full border border-zinc-200/40 bg-zinc-100/60 p-0.5",
                  // Desktop (prévia 29/09): a pílula flutuante de 360px
                  // parecia um controle perdido dentro da coluna de 732px.
                  // Abas de site: linha inteira, separador embaixo e a seção
                  // ativa marcada por traço preto (o pill vira o traço abaixo).
                  "lg:mx-0 lg:max-w-none",
                )}
              >
                {[
                  { id: "description", label: "Detalhes" },
                  // ADMIN-090 (#101): com o interruptor desligado, a aba
                  // "Avaliações" some da vitrine — não só o pill do admin.
                  ...(config.enableReviews
                    ? [
                        {
                          id: "reviews",
                          label: soEmAnalise
                            ? "Avaliações"
                            : `Avaliações (${reviewCount})`,
                        },
                      ]
                    : []),
                  { id: "questions", label: "Perguntas" },
                ].map((tab) => {
                  const isActive = activeTab === tab.id;
                  const tabId = tab.id as
                    | "description"
                    | "reviews"
                    | "questions";
                  return (
                    <button
                      key={tab.id}
                      aria-current={isActive ? "true" : undefined}
                      aria-controls={painelDaAba(tabId)}
                      onClick={() => handleTabClick(tab.id as any)}
                      // Laudo 05/09, M3: `outline-none` apagava o anel de foco
                      // sem repor — padrão do BottomNav (onda 1 do laudo 03/09).
                      className={cn(
                        "relative min-h-11 min-w-0 flex-1 rounded-full px-2 py-2 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        // Respiro vertical maior no desktop: o rótulo não gruda
                        // no traço de underline que o pill desenha embaixo.
                        "lg:px-2 lg:pb-3 lg:pt-2 lg:text-[11px]",
                      )}
                    >
                      {isActive && (
                        <motion.div
                          data-produto-peca="indicador-secao"
                          layoutId="activeDetailTabPill"
                          className={cn(
                            "absolute inset-0 z-0 rounded-full border border-zinc-200/50 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.06)]",
                            // Desktop: o pill branco vira um TRAÇO preto
                            // rente ao separador -- indicador clássico de aba
                            // de site, na largura do rótulo ativo.
                            "lg:rounded-full",
                          )}
                          transition={{
                            type: "spring",
                            stiffness: 380,
                            damping: 30,
                          }}
                        />
                      )}
                      <span
                        className={cn(
                          "relative z-10 transition-colors duration-300",
                          isActive
                            ? "text-zinc-950 font-extrabold"
                            : "text-zinc-500 hover:text-zinc-800",
                        )}
                      >
                        {tab.label}
                      </span>
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Sequential Sections */}
            <div
              id="details-section"
              data-produto-peca="secao"
              ref={detailsSectionRef}
              className="mb-12 scroll-mt-[64px]"
            >
              <div className="duration-300 animate-in fade-in slide-in-from-bottom-2">
                <MarkdownRenderer
                  content={product.description || ""}
                  className="lg:max-w-prose lg:text-base"
                />

                {/* Benefits */}
                {/* "Troca garantida em até 24h após entrega" foi removida daqui:
                não existe fluxo de troca/devolução neste app (issues #46 e
                #108 seguem abertas), então a promessa era falsa. */}
                <div className="mt-6 space-y-3">
                  {/* Sem cidade configurada, ou com cobertura NACIONAL — em que
                  "Entrega em <cidade>" leria como exclusividade e seria falso
                  (#571, mesmo gate do #525) — o bloco inteiro (ícone e texto)
                  não é renderizado. Fail-closed: só cobertura "local" mostra.
                  Loja "Só retirada" (entrega própria desligada, o painel grava
                  `localDeliveryEnabled=false` sem mexer na cobertura) também
                  não mostra: ela não entrega em casa, só aceita retirada. */}
                  {config.storeCity &&
                    config.shippingCoverage === "local" &&
                    entregaPropriaLigada(config.localDeliveryEnabled) &&
                    config.entregaLocalLiberada !== false && (
                      <div
                        data-produto-peca="beneficio"
                        className="flex items-center gap-3 text-sm text-gray-700"
                      >
                        <div
                          className={cn(
                            "flex size-8 items-center justify-center rounded-full bg-gray-100",
                            "lg:size-9 lg:bg-zinc-100",
                          )}
                        >
                          <Truck className="size-4" />
                        </div>
                        <span>
                          Entrega em {config.storeCity}
                          {config.storeState ? `, ${config.storeState}` : ""}
                        </span>
                      </div>
                    )}
                  {/* "Envio rapido" saiu daqui: nao existe envio rapido/expresso
                  neste app, a mesma promessa ja removida de CartView.tsx e
                  HomeView.tsx. E o selo so aparece com `!isOutOfStock` -- sem
                  essa guarda, a mesma tela dizia "Esgotado" no topo (linhas
                  922-947, `isOutOfStock`) e "em estoque" aqui embaixo, para o
                  mesmo produto (achado ProductView-1253). */}
                  {!isOutOfStock && (
                    <div
                      data-produto-peca="beneficio"
                      className="flex items-center gap-3 text-sm text-gray-700"
                    >
                      <div
                        className={cn(
                          "flex size-8 items-center justify-center rounded-full bg-gray-100",
                          "lg:size-9 lg:bg-zinc-100",
                        )}
                      >
                        <ShoppingCart className="size-4" />
                      </div>
                      <span>Produto em estoque</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ADMIN-090 (#101): com o interruptor desligado, a seção inteira
            some da vitrine — nota, distribuição e lista de comentários. */}
            {config.enableReviews && (
              <div
                id="reviews-section"
                data-produto-peca="secao"
                ref={reviewsSectionRef}
                className="mb-12 scroll-mt-[64px] border-t border-zinc-100 pt-8"
              >
                <div className="space-y-4 duration-300 animate-in fade-in slide-in-from-bottom-2">
                  <div className="mb-6 flex items-center justify-between">
                    <div>
                      <h2
                        className={cn(
                          "text-lg font-extrabold tracking-tight text-zinc-900",
                          "lg:text-3xl",
                        )}
                      >
                        Avaliações
                      </h2>
                      <p
                        className={cn(
                          "mt-0.5 text-[11px] font-semibold uppercase tracking-widest text-zinc-600",
                          ROTULO_NO_COMPUTADOR,
                        )}
                      >
                        {reviewCount > 0
                          ? `${reviewCount} ${reviewCount === 1 ? "opinião" : "opiniões"} dos consumidores`
                          : soEmAnalise
                            ? reviews.length === 1
                              ? "Avaliação em análise"
                              : "Avaliações em análise"
                            : "Sem avaliações ainda"}
                      </p>
                    </div>
                  </div>

                  <span role="status" className="sr-only">
                    {loadingReviews ? "Carregando Avaliações..." : ""}
                  </span>
                  {loadingReviews ? (
                    <div
                      aria-hidden="true"
                      className="flex flex-col items-center py-12 text-center"
                    >
                      <div className="mb-3 size-8 animate-spin rounded-full border-[3px] border-zinc-100 border-t-zinc-950" />
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        Carregando Avaliações...
                      </span>
                    </div>
                  ) : erroDaListagemProduto ? (
                    <div
                      role="alert"
                      className="rounded-3xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-800"
                    >
                      <p>{erroDaListagemProduto}</p>
                      <button
                        type="button"
                        onClick={() => getReviewsByProduct(product.id)}
                        className="mt-3 min-h-11 rounded-xl border border-red-200 px-4 font-bold"
                      >
                        Tentar de novo
                      </button>
                    </div>
                  ) : reviews.length === 0 ? (
                    <div className="flex items-center gap-3 rounded-2xl border border-border bg-muted/30 px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="flex shrink-0 text-[#E4A11B]"
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star key={n} className="size-4 fill-none" />
                        ))}
                      </div>
                      <div>
                        <p className="text-sm font-bold text-foreground">
                          Ainda sem avaliações
                        </p>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Quem comprou e recebeu pode avaliar nos detalhes do
                          pedido.
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Resumo das avaliações: cartão claro e fino, em duas
                          colunas (nota + estrelas | barras). Cores por token do
                          tema; só as estrelas levam o dourado. O contêiner fala
                          a nota e o total de uma vez (role="img"); as barras
                          repetem os mesmos números e ficam mudas. */}
                      {temPublicadas && (
                        <div
                          data-produto-peca="resumo-avaliacoes"
                          role="img"
                          aria-label={`Nota ${notaComVirgula} de 5, baseada em ${reviewCount} ${
                            reviewCount === 1 ? "avaliação" : "avaliações"
                          }`}
                          className="mb-6 flex items-center gap-6 rounded-2xl border border-border/70 bg-background px-5 py-4 text-foreground md:max-w-xl md:gap-8"
                        >
                          {/* Coluna da nota */}
                          <div className="shrink-0">
                            <span
                              data-produto-peca="nota"
                              className="block text-[44px] font-medium tabular-nums leading-none tracking-tight text-foreground"
                            >
                              {notaComVirgula}
                            </span>
                            <StarRating
                              rating={averageRating}
                              size={14}
                              readonly
                              className="mt-2 [&_.fill-yellow-400]:fill-[#D9A21B] [&_.text-yellow-400]:text-[#D9A21B]"
                            />
                            <span className="mt-1.5 block text-xs text-muted-foreground">
                              {reviewCount}{" "}
                              {reviewCount === 1 ? "avaliação" : "avaliações"}
                            </span>
                          </div>

                          {/* Coluna das barras — com mais no banco e sem a
                              contagem por estrela, não há barra honesta. */}
                          {(!resumoDoBanco || porNotaDoBanco) && (
                            <div
                              data-produto-peca="barras-nota"
                              aria-hidden="true"
                              className="min-w-0 flex-1 space-y-1.5"
                            >
                              {[5, 4, 3, 2, 1].map((star) => {
                                const count = porNotaDoBanco
                                  ? (porNotaDoBanco.at(star - 1) ?? 0)
                                  : avaliacoesPublicadas.filter(
                                      (r) => r.rating === star,
                                    ).length;
                                const percentage =
                                  reviewCount > 0
                                    ? (count / reviewCount) * 100
                                    : 0;
                                return (
                                  <div
                                    key={star}
                                    className="group/row flex items-center gap-2.5"
                                  >
                                    <span className="w-2.5 text-xs tabular-nums text-muted-foreground">
                                      {star}
                                    </span>
                                    <div
                                      data-produto-peca="trilho-nota"
                                      className="h-[3px] flex-1 overflow-hidden rounded-full bg-muted"
                                    >
                                      <div
                                        className="h-full rounded-full bg-foreground transition-[width] duration-500 ease-out"
                                        style={{ width: `${percentage}%` }}
                                      />
                                    </div>
                                    <span
                                      className={cn(
                                        "w-7 text-right text-xs tabular-nums",
                                        count > 0
                                          ? "text-foreground/80"
                                          : "text-muted-foreground",
                                      )}
                                    >
                                      {count}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="space-y-4">
                        {reviews.slice(0, avaliacoesVisiveis).map((review) => (
                          <ReviewCard
                            key={review.id}
                            review={review}
                            jaVotou={votosUteis?.has(review.id)}
                            userIdAtual={userIdAtual}
                            onHelpful={markHelpful}
                            onNavigate={onNavigate}
                          />
                        ))}
                      </div>
                      {(reviews.length > avaliacoesVisiveis ||
                        resumoDoBanco) && (
                        <button
                          type="button"
                          onClick={() => {
                            const proximo =
                              avaliacoesVisiveis + AVALIACOES_POR_PAGINA;
                            setAvaliacoesVisiveis(proximo);
                            // Passou das que já chegaram: a próxima leva
                            // vem do banco.
                            if (resumoDoBanco && proximo > reviews.length) {
                              void carregarMaisAvaliacoes(product.id);
                            }
                          }}
                          disabled={carregandoMaisAvaliacoes}
                          aria-busy={carregandoMaisAvaliacoes}
                          className="mt-4 min-h-11 w-full rounded-xl border border-zinc-200 px-4 text-sm font-bold text-zinc-900 transition-colors hover:bg-zinc-50 disabled:cursor-wait disabled:opacity-60"
                        >
                          {carregandoMaisAvaliacoes
                            ? "Carregando avaliações..."
                            : "Ver mais avaliações"}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            <div
              id="chat-section"
              data-produto-peca="secao"
              ref={chatSectionRef}
              onFocusCapture={(e) => {
                if (
                  e.target instanceof HTMLInputElement ||
                  e.target instanceof HTMLTextAreaElement
                )
                  setEditandoPergunta(true);
              }}
              onBlurCapture={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget))
                  setEditandoPergunta(false);
              }}
              className="mb-6 scroll-mt-[64px] border-t border-zinc-100 pt-8"
            >
              <div className="duration-300 animate-in fade-in slide-in-from-bottom-2">
                <ProductQA
                  productId={product.id}
                  nomeDaLoja={nomeDaLoja}
                  onNavigate={onNavigate}
                />
              </div>
            </div>

            {/* Recommendations - Magazine Style. Defeito da prova de rua (01/09):
            busca concluída e vazia esconde a seção INTEIRA — título com
            grid vazio convidava a nada. */}
            <div ref={recsRef} aria-hidden="true" />
            {(!recsConsultado || recommendations.length > 0) && (
              <div
                data-produto-peca="relacionados"
                className="mt-20 border-t border-zinc-100 pt-10"
              >
                <div
                  className={cn(
                    "mb-10 flex flex-col items-center text-center",
                    // Desktop: título de seção alinhado à esquerda, na
                    // régua da coluna de conteúdo (prévia 29/09: centrado
                    // numa coluna estreita, parecia deslocado).
                    "lg:mb-8 lg:items-start lg:text-left",
                  )}
                >
                  <h2 className="text-3xl font-black leading-none tracking-tighter text-zinc-900">
                    Você também pode gostar
                  </h2>
                </div>
                <div
                  className={cn(
                    "-mx-4 grid grid-cols-2 gap-2 px-2",
                    "lg:mx-0 lg:grid-cols-3 lg:gap-5 lg:px-0",
                  )}
                >
                  {!isReady || loadingRecs
                    ? Array(4)
                        .fill(0)
                        .map((_, i) => <ProductCardSkeleton key={i} />)
                    : recommendations.map((p) => (
                        <ProductCard
                          key={p.id}
                          product={p}
                          isFavorite={checkFavorite(p.id)}
                          onToggleFavorite={handleToggleFavorite}
                          onAddToCart={handleAddToCartFromCard}
                          onAddToCartWithVariants={
                            handleAddToCartWithVariantsFromCard
                          }
                          onQuickBuy={handleQuickBuyFromCard}
                          onClick={handleProductClick}
                          showRating={config.enableReviews}
                          promessasDeFrete={promessasDaLoja}
                        />
                      ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <FolhaDeOpcoes
        aberta={folhaAberta}
        onMudar={setFolhaAberta}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          escolhaDaBarraRef.current?.focus();
        }}
        className="mx-auto max-h-[85dvh] gap-0 rounded-t-3xl sm:max-w-md"
      >
        <button
          type="button"
          aria-label="Fechar opções"
          onClick={() => {
            if (arrastoDaAlca.engoliuClique()) return;
            setFolhaAberta(false);
          }}
          onPointerDown={arrastoDaAlca.aoApertar}
          className="group flex min-h-11 w-full shrink-0 touch-none items-center justify-center focus-visible:!outline-none"
        >
          {/* O foco de teclado contorna só a alça, não a faixa inteira. */}
          <span className="flex h-5 w-14 items-center justify-center rounded-full outline-offset-2 group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-ring">
            <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
          </span>
        </button>
        <div
          className={cn(
            "min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 pb-[calc(20px+var(--safe-area-bottom,0px))]",
            "lg:flex-1",
          )}
        >
          <SheetTitle className="break-words text-lg font-bold">
            {product.name}
          </SheetTitle>
          <SheetDescription>
            Escolha as opções para adicionar ao carrinho.
          </SheetDescription>
          {!!originalExibido && originalExibido > precoExibido && (
            <span className="text-sm text-muted-foreground line-through">
              De: {reais(originalExibido)}
            </span>
          )}
          <div className="flex items-baseline gap-2">
            {vitrine?.aPartirDe && (
              <span className="text-xs font-bold uppercase text-zinc-500">
                A partir de
              </span>
            )}
            <p
              className={cn(
                "text-xl font-bold",
                originalExibido && originalExibido > precoExibido
                  ? CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO
                  : "text-foreground",
              )}
            >
              {reais(precoExibido)}
            </p>
          </div>
          <FileirasDeVariacao
            fileiras={fileiras}
            escolha={selectedVariants}
            onEscolher={alternarVariante}
            pendentes={pendentes}
            aviso={avisoDaEscolha}
            naFicha
          />
          {!isOutOfStock && (
            <QuantitySelector
              quantity={quantity}
              maxQuantity={currentStock}
              onChange={setQuantity}
              size="pill"
            />
          )}
          <button
            type="button"
            disabled={isOutOfStock}
            aria-disabled={cartStatus !== "idle" || undefined}
            onClick={(e) => {
              if (handleAddToCart(e)) setFolhaAberta(false);
            }}
            className={cn(
              "min-h-[52px] w-full rounded-full bg-primary px-4 py-3 text-sm font-bold text-primary-foreground disabled:opacity-40",
              "lg:sticky lg:bottom-0 lg:z-10",
            )}
          >
            {isOutOfStock
              ? indisponivel
                ? "Indisponível"
                : "Esgotado"
              : "Adicionar ao Carrinho"}
          </button>
        </div>
      </FolhaDeOpcoes>
      {typeof window !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {scrolled && !editandoPergunta && (
              <motion.div
                ref={medirRodapeCliente}
                initial={{ y: 100, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 100, opacity: 0 }}
                transition={{ type: "spring", stiffness: 260, damping: 24 }}
                // De 768 a 1023 px a barra se centraliza por `mx-auto`, SEM
                // transform: este elemento anima `y`, o framer-motion escreve
                // `transform` inline e isso apagaria qualquer `-translate-x-1/2`
                // (medido: a barra saía 64 px pela direita em 768 px).
                className={cn(
                  "bottom-docked-navigation fixed inset-x-3 z-50 mb-2 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-background p-2 shadow-[0_6px_20px_rgba(11,11,12,0.12)] md:inset-x-0 md:mx-auto md:w-[calc(100%-32px)] md:max-w-md",
                  "lg:hidden",
                )}
              >
                <div className="flex min-w-0 flex-[1_1_11rem] flex-wrap items-center gap-2">
                  <div className="flex min-w-0 max-w-full items-center gap-2">
                    {fotoDaMiniatura ? (
                      <ImagemComFallback
                        src={miniaturaReduzida}
                        original={fotoDaMiniatura}
                        alt={product.name}
                        className="size-8 shrink-0 rounded-lg border border-border object-cover min-[360px]:size-10"
                      />
                    ) : (
                      <div
                        role="img"
                        aria-label={product.name}
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted min-[360px]:size-10"
                      >
                        <span className="text-center text-[10px] leading-tight text-muted-foreground">
                          Sem foto
                        </span>
                      </div>
                    )}
                    <div className="min-w-0">
                      {vitrine?.aPartirDe && (
                        <span className="block text-xs font-semibold leading-tight text-muted-foreground">
                          A partir de
                        </span>
                      )}
                      <p
                        className={cn(
                          "break-words text-base font-bold leading-tight tracking-tight tabular-nums min-[360px]:text-lg",
                          originalExibido && originalExibido > precoExibido
                            ? cn(
                                CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
                                "dark:text-emerald-400",
                              )
                            : "text-foreground",
                        )}
                      >
                        {reais(precoExibido)}
                      </p>
                    </div>
                  </div>
                  {podeEscolherNaBarra && (
                    <div className="min-w-0 flex-[1_1_3.25rem] text-center">
                      <button
                        ref={escolhaDaBarraRef}
                        type="button"
                        onClick={() => setFolhaAberta(true)}
                        aria-haspopup="dialog"
                        aria-expanded={folhaAberta}
                        aria-label={
                          opcoesEscolhidasNaBarra
                            ? `Opções: ${opcoesEscolhidasNaBarra}`
                            : undefined
                        }
                        aria-describedby={
                          escolhaPendente ? idDoAvisoDaEscolha : undefined
                        }
                        className={cn(
                          "inline-flex min-h-11 w-full min-w-11 max-w-32 items-center justify-center gap-1.5 rounded-lg border border-solid border-foreground/45 bg-muted/40 px-1.5 py-1 text-center text-xs font-bold leading-tight [overflow-wrap:anywhere] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring min-[360px]:justify-between min-[360px]:px-2 min-[360px]:text-left",
                          escolhaPendente
                            ? "text-red-700 dark:text-red-400"
                            : "text-foreground",
                        )}
                      >
                        <span className="min-w-0">
                          {opcoesEscolhidasNaBarra && (
                            <span
                              aria-hidden="true"
                              className="hidden text-[10px] font-semibold text-muted-foreground min-[360px]:block"
                            >
                              Opções
                            </span>
                          )}
                          <span className="block">
                            {opcoesEscolhidasNaBarra ??
                              `Escolher ${fileiras.map((f) => f.nome.toLowerCase()).join(" e ")}`}
                          </span>
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className="hidden size-3.5 shrink-0 min-[360px]:block"
                        />
                      </button>
                      {escolhaPendente && (
                        <span id={idDoAvisoDaEscolha} className="sr-only">
                          Falta escolher a opção antes de adicionar ao carrinho.
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isOutOfStock}
                  aria-label={
                    !isOutOfStock && cartStatus === "idle"
                      ? "Adicionar ao carrinho"
                      : undefined
                  }
                  aria-disabled={cartStatus !== "idle" || undefined}
                  onClick={(e) => {
                    if (fileiras.length > 0 && !variante) {
                      setTentouSemEscolher(true);
                      setFolhaAberta(true);
                      return;
                    }
                    handleAddToCart(e);
                  }}
                  className={cn(
                    "ml-auto inline-flex min-h-11 max-w-full shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold leading-tight text-primary-foreground [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-[359px]:grow",
                    cartStatus === "idle"
                      ? "bg-primary enabled:hover:shadow-md"
                      : "bg-primary/80",
                    cartStatus === "success" && "bg-emerald-700 text-white",
                    isOutOfStock &&
                      "bg-zinc-100 text-zinc-600 cursor-not-allowed hover:bg-zinc-100",
                  )}
                >
                  {isOutOfStock ? (
                    indisponivel ? (
                      "Indisponível"
                    ) : (
                      "Esgotado"
                    )
                  ) : cartStatus === "loading" ? (
                    "Adicionando…"
                  ) : cartStatus === "success" ? (
                    "Adicionado"
                  ) : (
                    <>
                      <ShoppingCart
                        aria-hidden="true"
                        className="hidden size-4 shrink-0 min-[360px]:block"
                      />
                      Adicionar
                    </>
                  )}
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
});
