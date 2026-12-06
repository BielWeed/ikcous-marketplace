import { LazyImage } from "@/components/LazyImage";
import { BotaoDeFavorito } from "@/components/ui/custom/BotaoDeFavorito";
import { useStore } from "@/contexts/StoreContext";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { carrosselPodeGirar } from "@/lib/carrossel-visivel";
import {
  CLASSE_PRECO_PROMOCIONAL_TEXTO_GRANDE,
  CLASSE_SELO_DESCONTO,
} from "@/lib/cor-do-preco-promocional";
import {
  type PromessasDeFrete,
  fraseDoSeloDeFreteGratis,
  promessasDeFrete,
} from "@/lib/estrategias-de-frete";
import type { LayoutDeOfertas } from "@/lib/layout-de-ofertas";
import { miniaturaDeCompra } from "@/lib/miniatura-de-compra";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { cn, formatCurrency } from "@/lib/utils";
import { produtoDisponivel } from "@/lib/vitrine";
import type { Product } from "@/types";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/utils/avisos-do-lojista";
import { triggerFlyingCartAnimation } from "@/utils/cartAnimation";
import { haptic } from "@/utils/haptic";
import useEmblaCarousel from "embla-carousel-react";
import { Check, Flame, Loader2, ShoppingCart, Truck } from "lucide-react";
import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { OfertasCompactasEsqueleto } from "./OfertasCompactasEsqueleto";
import { OfertasLateralDuploEsqueleto } from "./OfertasLateralDuploEsqueleto";
import { OfertasLateralEsqueleto } from "./OfertasLateralEsqueleto";
import { StarRating } from "./StarRating";
import { fileirasDaFaixa } from "./ofertas-lateral-duplo-altura";

export interface PremiumOffersProps {
  layout?: LayoutDeOfertas;
  className?: string;
  products: Product[];
  favorites: string[];
  onToggleFavorite: (product: Product) => void;
  onProductClick: (productId: string) => void;
  /** Devolve quantas unidades entraram (0 = nada): só se entrou há "Salvo!". */
  onAddToCart?: (product: Product) => unknown;
  onQuickBuy?: (product: Product) => void;
  title?: string;
  /** Vitrine escolhida à mão: mantém a ordem da lojista, sem reordenar por desconto. */
  ordemDaLojista?: boolean;
  /** Fora de Ofertas, mantém a sequência recebida e usa rótulos neutros. */
  vitrineDeOfertas?: boolean;
}

const OfertasCompactas = React.lazy(() => import("./OfertasCompactas"));
const OfertasLateral = React.lazy(() => import("./OfertasLateral"));
const OfertasLateralDuplo = React.lazy(() => import("./OfertasLateralDuplo"));

export const PremiumOffers = React.memo(function PremiumOffers(
  props: PremiumOffersProps,
) {
  const testId =
    props.vitrineDeOfertas === false
      ? "esqueleto-vitrine"
      : "esqueleto-ofertas";
  if (props.layout === "compacto")
    return (
      <React.Suspense fallback={<OfertasCompactasEsqueleto testId={testId} />}>
        <OfertasCompactas {...props} />
      </React.Suspense>
    );
  if (props.layout === "lateral")
    return (
      <React.Suspense fallback={<OfertasLateralEsqueleto testId={testId} />}>
        <OfertasLateral {...props} />
      </React.Suspense>
    );
  if (props.layout === "lateral-duplo")
    return (
      // Aqui as ofertas já estão na mão: o esqueleto reserva as fileiras que a faixa terá (1 oferta = 1 fileira).
      <React.Suspense
        fallback={
          <OfertasLateralDuploEsqueleto
            testId={testId}
            fileiras={fileirasDaFaixa(props.products.length)}
          />
        }
      >
        <OfertasLateralDuplo {...props} />
      </React.Suspense>
    );
  return <PremiumOffersPadrao {...props} />;
});

const PremiumOffersPadrao = React.memo(function PremiumOffersPadrao({
  products,
  favorites,
  onToggleFavorite,
  onProductClick,
  onAddToCart,
  onQuickBuy,
  title = "Super Descontos",
  ordemDaLojista,
}: PremiumOffersProps) {
  const { config } = useStore();
  // B3 do item 2 da fila (19/09) + T3 (23/09): o selo "Frete Grátis" do
  // herói obedece à MESMA promessa (local + nacional) do ProductCard-520,
  // derivada do MESMO config que já alimentava `showRating`.
  const promessasDaLoja = useMemo(() => promessasDeFrete(config), [config]);
  const { prefetchView } = usePrefetchOnHover();
  const [activeHeroIndex, setActiveHeroIndex] = useState(0);
  // Pausa da rotacao (WCAG 2.2.2, achado loja-ux-a11y-1): mouse em cima, foco
  // do teclado dentro, dedo tocando/arrastando, aba escondida ou sistema pedindo
  // menos movimento. Cada motivo tem o proprio booleano, para a saida de um nao
  // destravar outro (mouse sai com o foco ainda dentro continua parado).
  const [hoverAtivo, setHoverAtivo] = useState(false);
  const [focoAtivo, setFocoAtivo] = useState(false);
  const [toqueAtivo, setToqueAtivo] = useState(false);
  const [abaOculta, setAbaOculta] = useState(
    () => typeof document !== "undefined" && document.hidden,
  );
  const [menosMovimento, setMenosMovimento] = useState(false);
  const ultimoToqueEm = useRef(0);
  const isPaused =
    hoverAtivo || focoAtivo || toqueAtivo || abaOculta || menosMovimento;

  useEffect(() => {
    const aoMudarVisibilidade = () => setAbaOculta(document.hidden);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    return () =>
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
  }, []);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setMenosMovimento(mq.matches);
    const aoMudar = (e: MediaQueryListEvent) => setMenosMovimento(e.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", aoMudar);
      return () => mq.removeEventListener("change", aoMudar);
    }
    // Safari antigo nao tem addEventListener em MediaQueryList.
    mq.addListener(aoMudar);
    return () => mq.removeListener(aoMudar);
  }, []);

  // Initialize Embla Carousel for featured offers
  const [emblaRef, emblaApi] = useEmblaCarousel({
    loop: true,
    duration: 35,
    skipSnaps: false,
  });

  const onSelect = useCallback(() => {
    if (!emblaApi) return;
    setActiveHeroIndex(emblaApi.selectedScrollSnap());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return;

    // Use requestAnimationFrame to avoid synchronous state updates during render/mount
    const initialSelect = () => requestAnimationFrame(() => onSelect());
    initialSelect();

    emblaApi.on("select", onSelect);
    emblaApi.on("reInit", onSelect);

    return () => {
      emblaApi.off("select", onSelect);
      emblaApi.off("reInit", onSelect);
    };
  }, [emblaApi, onSelect]);

  // Auto-play timer for hero rotation
  useEffect(() => {
    if (isPaused || !emblaApi || products.length <= 1) return;

    const intervalId = setInterval(() => {
      // Home escondida (aba/tela de outra rota): não gira.
      if (!carrosselPodeGirar(emblaApi.rootNode?.())) return;
      emblaApi.scrollNext();
    }, 6000); // Rotate every 6 seconds

    return () => clearInterval(intervalId);
  }, [isPaused, emblaApi, products.length]);

  const handlePrefetchProductDetail = useCallback(() => {
    prefetchView("product-detail");
  }, [prefetchView]);

  const handleMouseEnter = useCallback(() => {
    // O navegador de celular emula mouseenter logo apos o toque e so manda o
    // mouseleave quando a pessoa toca em outro lugar: sem este filtro a
    // vitrine ficaria parada para sempre depois de um toque.
    if (Date.now() - ultimoToqueEm.current < 1000) return;
    setHoverAtivo(true);
  }, []);

  const handleMouseLeave = useCallback(() => {
    setHoverAtivo(false);
  }, []);

  const handleTouchStart = useCallback(() => {
    ultimoToqueEm.current = Date.now();
    setToqueAtivo(true);
  }, []);

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
    ultimoToqueEm.current = Date.now();
    if (e.touches.length === 0) setToqueAtivo(false);
  }, []);

  const handleFocus = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    // So o foco de TECLADO pausa: clicar/tocar numa bolinha tambem foca o botao
    // (Chrome), e a vitrine nao pode ficar parada depois que o mouse/dedo sai.
    // Se o navegador nao souber `:focus-visible`, trata como teclado (falha
    // do lado acessivel).
    let deTeclado = true;
    try {
      deTeclado = (e.target as Element).matches(":focus-visible");
    } catch {
      deTeclado = true;
    }
    // Atribui (nao so liga): foco que passa de um botao de teclado para um
    // clicado dentro do bloco nao deixa a vitrine parada.
    setFocoAtivo(deTeclado);
  }, []);

  const handleBlur = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null))
      setFocoAtivo(false);
  }, []);

  const selectHero = useCallback(
    (index: number) => {
      haptic.light();
      setActiveHeroIndex(index);
      if (emblaApi) {
        emblaApi.scrollTo(index, menosMovimento);
      }
    },
    [emblaApi, menosMovimento],
  );

  if (products.length === 0) return null;

  const sortedOffers = ordenarOfertas(products, ordemDaLojista);

  return (
    <div
      data-vitrine-ofertas="destaque"
      className="relative overflow-hidden bg-gradient-to-b from-zinc-50/20 via-zinc-50/10 to-transparent px-5 py-4 sm:px-6 lg:px-0"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Premium Micro-Dividers */}
      <div className="absolute left-0 top-0 h-px w-full bg-gradient-to-r from-transparent via-zinc-200/20 to-transparent" />
      <div className="absolute bottom-0 left-0 h-px w-full bg-gradient-to-r from-transparent via-zinc-200/10 to-transparent" />

      {/* Decorative Glow Elements */}
      <div className="pointer-events-none absolute left-1/4 top-0 size-64 -translate-y-1/2 rounded-full bg-secondary/10 blur-3xl" />
      <div className="pointer-events-none absolute bottom-0 right-1/4 size-80 translate-y-1/2 rounded-full bg-orange-100/5 blur-3xl" />

      {/* Compact Header: Single-Row Layout */}
      <div
        data-vitrine-cabecalho=""
        className="relative z-10 mb-4 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-1.5">
          <span className="relative flex size-2 shrink-0">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-secondary opacity-75" />
            <span className="relative inline-flex size-2 rounded-full bg-secondary" />
          </span>
          <h2 className="text-xl font-extrabold leading-none tracking-tight text-zinc-950 sm:text-2xl">
            {title}
          </h2>
        </div>

        {/* Ultra-Compact Countdown Timer Badge — APOSENTADO (laudo ofensiva
            3108, achado N8; decisão do Gabriel: "faça você"). O contador zera
            à meia-noite e recomeçava todos os dias: urgência fabricada, sem
            prazo real por trás. Se um dia as ofertas ganharem fim de
            verdade no banco, um contador pode voltar amarrado a esse dado. */}
      </div>

      {/* Main Grid: Hero Offer Carousel */}
      <div className="relative z-10 flex flex-col gap-6">
        {/* HERO OFFER CAROUSEL */}
        <div
          className="-mx-1 -my-3 w-full cursor-grab overflow-hidden px-1 py-3 active:cursor-grabbing lg:mx-auto lg:max-w-[800px]"
          ref={emblaRef}
        >
          <div className="flex">
            {sortedOffers.map((offer) => (
              <div
                key={offer.product.id}
                className="flex min-w-0 flex-[0_0_100%] flex-col p-1.5"
              >
                <HeroOfferCard
                  product={offer.product}
                  discount={offer.discount}
                  isFavorite={favorites.includes(offer.product.id)}
                  onToggleFavorite={onToggleFavorite}
                  onProductClick={onProductClick}
                  onAddToCart={onAddToCart}
                  onQuickBuy={onQuickBuy}
                  onMouseEnter={handlePrefetchProductDetail}
                  onTouchStart={handlePrefetchProductDetail}
                  showRating={config.enableReviews}
                  promessasDeFrete={promessasDaLoja}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Hero Offer Pagination Dots (Stripe/Apple Minimalist design) */}
        {sortedOffers.length > 1 && (
          <div className="mb-1 flex items-center justify-center">
            {sortedOffers.map((_, idx) => (
              <button
                key={idx}
                onClick={() => selectHero(idx)}
                className="group flex size-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                aria-label={`Ver oferta ${idx + 1}`}
                aria-current={idx === activeHeroIndex ? "true" : undefined}
              >
                <span
                  className={cn(
                    "h-1.5 rounded-full transition-all duration-300 ease-out",
                    idx === activeHeroIndex
                      ? "w-6 bg-primary shadow-sm"
                      : "w-1.5 bg-zinc-400 group-hover:bg-zinc-500",
                  )}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

/* ==========================================================================
   SUB-COMPONENT: HEROOFFERCARD
   ========================================================================== */
export function ordenarOfertas(
  products: Product[],
  ordemDaLojista = false,
  vitrineDeOfertas = true,
) {
  // Determine the Hero Deal: product with the highest percentage discount
  // UI-191 (G3): o desconto sai do preço de VITRINE (o menor entre as opções à
  // venda), não do preço-base: uma variação esgotada ou com preço próprio não
  // pode fabricar um "% OFF" que nenhuma opção à venda tem.
  const offerItems = products.map((p) => ({
    product: p,
    discount: precoDeVitrine(p).desconto,
  }));

  // Lançamentos/Destaques/curadas já chegam na ordem certa: nem o estoque pode trocá-la.
  if (!vitrineDeOfertas) return offerItems;

  // Disponível ANTES de esgotado (a Home já entrega assim, e a faixa não pode
  // desfazer: uma oferta esgotada com desconto maior abriria a faixa antes
  // das que a cliente consegue comprar); dentro de cada grupo, maior desconto
  // primeiro. `Array.prototype.sort` é estável: empate mantém a ordem recebida
  // (a que a lojista escolheu à mão no painel); `ordemDaLojista` (vitrine
  // escolhida à mão) mantém essa ordem também entre descontos diferentes.
  return [...offerItems].sort((a, b) => {
    const aDisponivel = produtoDisponivel(a.product) ? 1 : 0;
    const bDisponivel = produtoDisponivel(b.product) ? 1 : 0;
    if (aDisponivel !== bDisponivel) return bDisponivel - aDisponivel;
    return ordemDaLojista ? 0 : b.discount - a.discount;
  });
}

interface HeroOfferCardProps {
  product: Product;
  discount: number;
  isFavorite: boolean;
  onToggleFavorite: (product: Product) => void;
  onProductClick: (productId: string) => void;
  /** Devolve quantas unidades entraram (0 = nada): só se entrou há "Salvo!". */
  onAddToCart?: (product: Product) => unknown;
  onQuickBuy?: (product: Product) => void;
  onMouseEnter?: () => void;
  onTouchStart?: () => void;
  /** ADMIN-091 (#202): espelha `config.enableReviews`, lido uma vez pelo
   * `PremiumOffers` pai e repassado aqui. */
  showRating: boolean;
  /** B3 do item 2 da fila (19/09) + T3 (23/09): a promessa de frete grátis
   * da LOJA (ProductCard-520), lida uma vez pelo pai e repassada aqui — o
   * selo "Frete Grátis" do herói obedece à mesma regra do ProductCard. */
  promessasDeFrete: PromessasDeFrete;
}

/** Mesmas ações e preços nos dois desenhos; o Compacto não recalcula compra. */
export function useAcoesDaOferta({
  product,
  onProductClick,
  onAddToCart,
  onQuickBuy,
  onToggleFavorite,
}: Pick<
  HeroOfferCardProps,
  | "product"
  | "onProductClick"
  | "onAddToCart"
  | "onQuickBuy"
  | "onToggleFavorite"
>) {
  const [cartStatus, setCartStatus] = useState<"idle" | "loading" | "success">(
    "idle",
  );
  const cartStatusRef = useRef<"idle" | "loading" | "success">("idle");
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const produtoAnteriorRef = useRef(product.id);
  useEffect(() => {
    const timers = timersRef.current;
    if (produtoAnteriorRef.current !== product.id) {
      produtoAnteriorRef.current = product.id;
      cartStatusRef.current = "idle";
      setCartStatus("idle");
    }
    return () => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      cartStatusRef.current = "idle";
    };
  }, [product.id]);

  const handleCardClick = () => {
    haptic.light();
    onProductClick(product.id);
  };

  // A faixa de ofertas tem a PRÓPRIA cópia da lógica de adicionar/comprar --
  // não passa pelo ProductCard.tsx -- e tinha o mesmo defeito nos dois
  // botões: com variação ATIVA (Tamanho, Cor...), nenhum dos dois pode
  // adicionar ou ir direto para o checkout sem a escolha obrigatória.
  const hasActiveVariant = product.variants?.some((v) => v.active) ?? false;

  const handleAddToCartClick = (e: React.MouseEvent) => {
    e.stopPropagation();

    if (hasActiveVariant) {
      onProductClick(product.id);
      return;
    }

    if (cartStatusRef.current !== "idle") return;

    // Pede ao carrinho ANTES de comemorar: com o estoque já todo lá dentro
    // nada entra, e "Salvo!"/voo/vibração seriam mentira -- fica só o aviso
    // de estoque que o carrinho já deu.
    const entrou = onAddToCart?.(product);
    if (entrou === 0) return;

    cartStatusRef.current = "loading";
    setCartStatus("loading");

    const idLoading = setTimeout(() => {
      timersRef.current.delete(idLoading);
      cartStatusRef.current = "success";
      setCartStatus("success");
      const idSuccess = setTimeout(() => {
        timersRef.current.delete(idSuccess);
        cartStatusRef.current = "idle";
        setCartStatus("idle");
      }, 1500);
      timersRef.current.add(idSuccess);
    }, 600);
    timersRef.current.add(idLoading);

    haptic.medium();
    const startEl = (e.currentTarget as HTMLElement) || document.body;
    // A bolinha dura 0,75 s e mede 50 px: voa com a miniatura da compra (a
    // mesma do carrinho), não com o arquivo original. A original só entra se
    // a miniatura falhar.
    triggerFlyingCartAnimation(
      startEl,
      miniaturaDeCompra(product.images[0]),
      product.images[0],
    );
  };

  const handleQuickBuyClick = (e: React.MouseEvent) => {
    e.stopPropagation();

    if (hasActiveVariant) {
      onProductClick(product.id);
      return;
    }

    haptic.heavy();
    onQuickBuy?.(product);
  };

  const handleFavoriteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    haptic.medium();
    onToggleFavorite(product);
  };

  // Mesma conta do ProductCard (`precoDeVitrine`): o preço anunciado é o menor
  // entre as opções à venda; "De" e economia só existem se ele for menor que o
  // "De" do produto.
  const vitrine = precoDeVitrine(product);
  const savings = vitrine.economia;
  const precoAntigo = vitrine.precoOriginal;
  // A mesma pergunta da grade do catálogo e da ordenação (`produtoDisponivel`):
  // com Cor e Tamanho, um grupo inteiro zerado não deixa levar nada, mesmo
  // com `stock` (a soma das opções) positivo. Os quatro desenhos usam esta.
  const esgotado = !produtoDisponivel(product);
  return {
    esgotado,
    preco: vitrine.preco,
    aPartirDe: vitrine.aPartirDe,
    cartStatus,
    handleCardClick,
    hasActiveVariant,
    handleAddToCartClick,
    handleQuickBuyClick,
    handleFavoriteClick,
    savings,
    precoAntigo,
  };
}

function HeroOfferCard({
  product,
  discount,
  isFavorite,
  onToggleFavorite,
  onProductClick,
  onAddToCart,
  onQuickBuy,
  onMouseEnter,
  onTouchStart,
  showRating,
  promessasDeFrete: promessasDaLoja,
}: HeroOfferCardProps) {
  const {
    cartStatus,
    esgotado,
    handleCardClick,
    hasActiveVariant,
    handleAddToCartClick,
    handleQuickBuyClick,
    handleFavoriteClick,
    savings,
    precoAntigo,
    preco,
    aPartirDe,
  } = useAcoesDaOferta({
    product,
    onProductClick,
    onAddToCart,
    onQuickBuy,
    onToggleFavorite,
  });

  return (
    // B3 (laudo de acessibilidade, 08/09): mesmo raciocínio do ProductCard --
    // wrapper INTENCIONALMENTE não-interativo (sem role/tabIndex), teclado
    // servido pelo <button> do nome logo abaixo; onClick aqui é só
    // mouse/toque. eslint-disable no mesmo padrão de
    // AdminWhatsAppConfigView.tsx.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      onClick={handleCardClick}
      onMouseEnter={onMouseEnter}
      onTouchStart={onTouchStart}
      data-vitrine-destaque=""
      className="gpu-accelerated group relative flex h-full flex-1 cursor-pointer flex-col gap-4 overflow-hidden rounded-[2rem] border border-zinc-100/40 bg-gradient-to-br from-zinc-50/60 via-orange-50/15 to-white p-4 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_24px_48px_-15px_rgba(24,24,27,0.06)] active:scale-[0.995] sm:p-5"
    >
      {/* Floating Sparkle / Highlight elements */}
      <div className="pointer-events-none absolute right-0 top-0 size-32 rounded-full bg-secondary/10 blur-3xl" />
      <div className="pointer-events-none absolute bottom-0 left-0 size-24 rounded-full bg-amber-200/10 blur-3xl" />

      {/* Clean Premium Tag Header (Does NOT overlap image) */}
      <div className="relative z-10 flex w-full items-center justify-between gap-1.5 border-b border-zinc-100/50 pb-3">
        {discount > 0 && (
          <div className="flex select-none items-center rounded-full border border-zinc-200/30 bg-zinc-100/80 p-0.5 text-[10px] font-black uppercase tracking-wider shadow-sm transition-transform duration-300 group-hover:scale-[1.02]">
            <span className="flex items-center gap-1.5 rounded-full bg-primary px-3 py-0.5 text-primary-foreground shadow-[0_2px_4px_rgba(24,24,27,0.1)]">
              <Flame className="size-3 animate-pulse fill-primary-foreground text-primary-foreground" />
              Super Oferta
            </span>
            <span
              className={cn(
                "rounded-full px-3 py-0.5 font-black",
                CLASSE_SELO_DESCONTO,
              )}
            >
              {aPartirDe ? "até " : ""}
              {discount}% OFF
            </span>
          </div>
        )}

        {/* Favorite Button */}
        <BotaoDeFavorito
          nome={product.name}
          favorito={isFavorite}
          onClick={handleFavoriteClick}
        />
      </div>

      {/* Main columns for Image & Details */}
      <div className="z-10 flex flex-1 flex-col gap-4 sm:gap-5 md:flex-row">
        {/* Hero Image Container - Completely Clean! */}
        <div className="relative aspect-[4/3] w-full flex-shrink-0 overflow-hidden rounded-2xl border border-slate-100 bg-slate-100/40 shadow-inner md:aspect-square md:w-2/5">
          <LazyImage
            src={product.images[0]}
            alt={product.name}
            // Laudo 0109 (C1): sem `sizes` o LazyImage servia a imagem
            // ORIGINAL (medido no repo: banner chegava a 1340 kB) para um
            // card de ~40% da tela. O `sizes` é o que liga o srcSet.
            sizes="(min-width: 768px) 40vw, 92vw"
            className="size-full object-cover transition-transform ease-out group-hover:scale-[1.03]"
            style={{ transitionDuration: "1.2s" }}
          />
        </div>

        {/* Hero Content */}
        <div className="flex flex-1 flex-col justify-between py-0.5">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-secondary/20 bg-secondary/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-primary-legivel">
                {product.category}
              </span>
              {/* O selo só pode afirmar o que é verdade PARA ESTE produto
                  sob a promessa VIGENTE da loja — mesma regra e mesmo
                  motivo do ProductCard-520: `product.freeShipping` cru é
                  resíduo de campanha antiga quando a loja trocou de preset
                  sem desmarcar os produtos. T3 (23/09): a frase diz ONDE o
                  grátis vale quando local e nacional divergem. */}
              {(() => {
                const frase = fraseDoSeloDeFreteGratis(
                  promessasDaLoja,
                  product.freeShipping,
                );
                return (
                  frase && (
                    <div className="flex items-center gap-1 rounded-md border border-emerald-100/40 bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold text-emerald-800">
                      <Truck className="animate-bounce-subtle size-2.5 shrink-0" />
                      <span>{frase}</span>
                    </div>
                  )
                );
              })()}
            </div>

            {/* B3 (laudo de acessibilidade, 08/09): mesmo desenho do
                ProductCard -- o wrapper deixou de ser `role="button"` e o
                nome vira o único alvo focável, um <button> nativo dentro do
                <h3>. `stopPropagation` evita abrir o produto duas vezes. */}
            <h3 className="mb-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCardClick();
                }}
                className="line-clamp-2 w-full text-left text-lg font-extrabold leading-snug tracking-tight text-slate-900 transition-colors duration-300 [overflow-wrap:anywhere] group-hover:text-primary-legivel sm:text-xl"
              >
                {product.name}
              </button>
            </h3>

            {/* LOJA-01 (auditoria 26/08/2026): mesmo raciocínio de
                ProductCard.tsx -- `produtos.rating` nasce com DEFAULT 5 e
                nunca é recalculado, então só `reviewCount > 0` diz se
                existe avaliação de verdade por trás do número. ADMIN-091
                (#202): o interruptor de Avaliações da loja manda aqui.
                O selo "Alta Procura" que ficava ao lado saiu (14/10/2026):
                era fixo em TODO cartão, sem nenhum dado de demanda atrás --
                afirmava à cliente algo que a loja não sabe. */}
            {showRating && (product.reviewCount ?? 0) > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5 sm:gap-2">
                <StarRating rating={product.rating ?? 0} size={12} />
                <span className="text-[11px] font-bold text-slate-400">
                  ({product.reviewCount})
                </span>
              </div>
            )}

            {/* Price details with absolute premium styling */}
            <div className="mb-3.5 flex flex-wrap items-end gap-3">
              {precoAntigo ? (
                <div className="flex flex-col">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 line-through">
                    De: {formatCurrency(precoAntigo)}
                  </span>
                  {aPartirDe && (
                    <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      A partir de
                    </span>
                  )}
                  <span
                    className={cn(
                      "mt-0.5 text-xl font-black leading-none tracking-tighter sm:text-2xl",
                      CLASSE_PRECO_PROMOCIONAL_TEXTO_GRANDE,
                    )}
                  >
                    {aPartirDe ? "" : "Por: "}
                    {formatCurrency(preco)}
                  </span>
                </div>
              ) : (
                // Produto escolhido à mão na vitrine SEM preço promocional (ou
                // com "De" que não é maior que o atual): sem "De"/riscado --
                // não há preço antigo a mostrar --, só o preço atual, no
                // tamanho do "Por:" acima e na cor do preço simples do
                // ProductCard (verde é sinal de promoção, e aqui não há).
                <span className="flex flex-col">
                  {aPartirDe && (
                    <span className="mb-0.5 text-[10px] font-semibold uppercase leading-none tracking-wider text-slate-500">
                      A partir de
                    </span>
                  )}
                  <span className="text-xl font-black leading-none tracking-tighter text-slate-900 sm:text-2xl">
                    {formatCurrency(preco)}
                  </span>
                </span>
              )}
              {savings > 0 && (
                <div className="mb-0.5 rounded-md border border-emerald-200/30 bg-emerald-50 px-2 py-0.5 text-[11px] font-extrabold uppercase text-emerald-700">
                  Economize {aPartirDe ? "até " : ""}
                  {formatCurrency(savings)}
                </div>
              )}
            </div>

            {/* Só o estoque REAL. A barra "X% VENDIDO" que ficava aqui
                saiu (14/10/2026): `produtos.sold` é 0 em toda loja (nada o
                atualiza) e a conta fingia 3 vendas e prendia o resultado
                entre 60% e 95% -- porcentagem inventada, publicidade
                enganosa (CDC art. 37). "Apenas N restantes" só aparece com
                estoque baixo, pela mesma régua do card do produto (até
                LIMIAR_PADRAO_DE_ESTOQUE): com 60 unidades dizer "apenas 60"
                era falsa escassez. */}
            <div className="mb-4 max-w-sm text-[9px] font-extrabold uppercase tracking-wide text-slate-500">
              {esgotado
                ? "Sem estoque"
                : product.stock === 1
                  ? "Só resta 1!"
                  : product.stock <= LIMIAR_PADRAO_DE_ESTOQUE
                    ? `Apenas ${product.stock} restantes`
                    : null}
            </div>
          </div>

          {/* CTAs */}
          {/* Decisão do Gabriel (27/09/2026): dois botões dizendo a MESMA
              coisa ("Escolher opções") e fazendo a MESMA coisa (abrir o
              produto, ver os `if (hasActiveVariant)` dos dois handlers
              acima) é redundante -- com variação ativa, só o principal
              fica, e ocupa a largura inteira (`flex-[2]` sozinho num flex
              container já cresce para 100%, sem precisar de classe extra).
              Sem variação, os dois continuam lado a lado como sempre. */}
          <div className="flex gap-2">
            <button
              onClick={handleAddToCartClick}
              disabled={esgotado}
              aria-disabled={
                !esgotado && cartStatus !== "idle" ? true : undefined
              }
              className={cn(
                "flex-grow-2 flex-[2] min-h-11 py-2.5 px-3 rounded-full text-[10px] font-black uppercase tracking-wider transition-all active:scale-[0.97] shadow-sm flex items-center justify-center gap-1.5 border",
                esgotado
                  ? "bg-zinc-100 text-zinc-400 border-zinc-200/50 cursor-not-allowed shadow-none"
                  : cartStatus === "success"
                    ? "bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700"
                    : "bg-primary hover:opacity-90 text-primary-foreground border-primary shadow-black/10",
              )}
            >
              {cartStatus === "loading" && (
                <Loader2 className="size-3 animate-spin" />
              )}
              {cartStatus === "success" && <Check className="size-3" />}
              {cartStatus === "idle" && !esgotado && (
                <ShoppingCart className="animate-bounce-subtle size-3" />
              )}
              <span>
                {esgotado
                  ? "Esgotado"
                  : hasActiveVariant
                    ? "Escolher opções"
                    : cartStatus === "idle"
                      ? "Adicionar"
                      : cartStatus === "loading"
                        ? "Adicionando..."
                        : "Adicionado!"}
              </span>
            </button>

            {!hasActiveVariant && (
              <button
                onClick={handleQuickBuyClick}
                disabled={esgotado}
                className={cn(
                  "flex-grow-1 flex-[1] min-h-11 py-2.5 px-4 rounded-full text-[10px] font-black uppercase tracking-wider transition-all active:scale-[0.97] border shadow-sm",
                  esgotado
                    ? "bg-zinc-50 text-zinc-300 border-zinc-100 cursor-not-allowed shadow-none"
                    : "bg-secondary/10 hover:bg-secondary/20 text-primary-legivel border-secondary/20",
                )}
              >
                Comprar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
