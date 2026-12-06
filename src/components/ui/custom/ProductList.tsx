import { GRADE_DE_PRODUTOS_NO_COMPUTADOR } from "@/components/desktop/medidas";
import { useStore } from "@/contexts/StoreContext";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { promessasDeFrete } from "@/lib/estrategias-de-frete";
import { cn } from "@/lib/utils";
import type { Product } from "@/types";
import { haptic } from "@/utils/haptic";
import { motion, useReducedMotion } from "framer-motion";
import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import { ProductCard } from "./ProductCard";
import { ProductCardSkeleton } from "./ProductCardSkeleton";

// Invólucro leve de cada card (index.css: `content-visibility: auto` fora dos
// aparelhos com mouse). Literal aqui e na SearchView, sem módulo próprio: um
// arquivo compartilhado virava pedaço de bundle importado também pelo painel.
const CARTAO_DA_VITRINE = "vitrine-cartao";

interface ProductListProps {
  products: Product[];
  /** Reinicia a paginação quando muda; ausente, reinicia ao trocar products. */
  resetKey?: string;
  isLoading: boolean;
  favorites: string[];
  onToggleFavorite: (product: Product) => void;
  onProductClick: (productId: string) => void;
  /** Devolve quantas unidades entraram (0 = nada): o card só celebra se entrou. */
  onAddToCart?: (product: Product) => unknown;
  /** Card inteligente (02/09): presente, o card escolhe opções nele mesmo. */
  onAddToCartWithVariants?: (
    product: Product,
    variantId: string | undefined,
    variantNames: string,
    quantity?: number,
  ) => unknown;
  onQuickBuy?: (product: Product) => void;
  selectedProductId?: string;
}

export const ProductList = React.memo(function ProductList({
  products,
  resetKey,
  isLoading,
  favorites,
  onToggleFavorite,
  onProductClick,
  onAddToCart,
  onAddToCartWithVariants,
  onQuickBuy,
  selectedProductId,
}: ProductListProps) {
  const reduzirMovimento = useReducedMotion();
  const { config } = useStore();
  // B3 do item 2 da fila (19/09): o selo "Frete Grátis" do card obedece ao
  // preset da LOJA (ProductCard-520), derivado do MESMO config que já
  // alimentava `showRating` — mesmo padrão do ProductView.
  const promessasDaLoja = useMemo(() => promessasDeFrete(config), [config]);
  const { prefetchView } = usePrefetchOnHover();
  const [visibleCount, setVisibleCount] = useState(12);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const resetDependency = resetKey ?? products;

  useEffect(() => {
    setVisibleCount(12);
  }, [resetDependency]);

  const observerTargetRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (observerRef.current) {
        observerRef.current.disconnect();
        observerRef.current = null;
      }

      if (node) {
        const mainContainer = node.closest("main") || null;
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries[0].isIntersecting) {
              setVisibleCount((prev) => Math.min(prev + 12, products.length));
            }
          },
          {
            root: mainContainer,
            threshold: 0.1,
            rootMargin: "300px",
          },
        );
        observer.observe(node);
        observerRef.current = observer;
      }
    },
    [products.length],
  );

  useEffect(() => {
    return () => {
      if (observerRef.current) {
        observerRef.current.disconnect();
      }
    };
  }, []);

  const handleToggleFavorite = useCallback(
    (product: Product) => {
      haptic.medium();
      onToggleFavorite(product);
    },
    [onToggleFavorite],
  );

  const handleProductClick = useCallback(
    (id: string) => {
      haptic.light();
      onProductClick(id);
    },
    [onProductClick],
  );

  const handleAddToCart = useCallback(
    (product: Product) => {
      const entrou = onAddToCart?.(product);
      if (entrou !== 0) haptic.success();
      return entrou;
    },
    [onAddToCart],
  );

  const handleAddToCartWithVariants = useCallback(
    (
      product: Product,
      variantId: string | undefined,
      variantNames: string,
      quantity?: number,
    ) => {
      // A quantidade escolhida na folha de opções segue até o carrinho
      // (antes era descartada aqui e entrava sempre 1).
      const entrou = onAddToCartWithVariants?.(
        product,
        variantId,
        variantNames,
        quantity,
      );
      if (entrou !== 0) haptic.success();
      return entrou;
    },
    [onAddToCartWithVariants],
  );

  const handleQuickBuy = useCallback(
    (product: Product) => {
      haptic.success();
      onQuickBuy?.(product);
    },
    [onQuickBuy],
  );

  const handlePrefetchProductDetail = useCallback(() => {
    prefetchView("product-detail");
  }, [prefetchView]);

  if (isLoading) {
    return (
      // Laudo de acessibilidade 03/09, achado 12 (ajuste do revisor): UMA
      // única região de status para o grid inteiro — o skeleton em si nunca
      // renderiza sozinho (a vitrine monta 8 cópias, produto 4, favoritos
      // 4) e 8 regiões aria-live idênticas enfileirariam falas repetidas
      // no leitor de tela (anti-padrão APG). Visual intacto.
      <div
        role="status"
        data-vitrine-grade=""
        className={cn(
          "grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4",
          GRADE_DE_PRODUTOS_NO_COMPUTADOR,
          "lg:gap-x-6 lg:gap-y-10",
        )}
      >
        <span className="sr-only">Carregando produtos</span>
        {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <ProductCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div
        data-vitrine-grade=""
        className={cn(
          "grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4",
          GRADE_DE_PRODUTOS_NO_COMPUTADOR,
          "lg:gap-x-6 lg:gap-y-10",
        )}
      >
        {products.slice(0, visibleCount).map((product, index) => (
          <motion.div
            key={product.id}
            initial={reduzirMovimento ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduzirMovimento ? undefined : { opacity: 0, scale: 0.95 }}
            transition={
              reduzirMovimento
                ? { duration: 0 }
                : {
                    duration: 0.24,
                    ease: [0.16, 1, 0.3, 1],
                  }
            }
            // A Home fica montada escondida enquanto a ficha está aberta: sem
            // o invólucro leve, voltar recalculava o estilo de todos os cards.
            className={cn("flex h-full flex-col", CARTAO_DA_VITRINE)}
          >
            <ProductCard
              product={product}
              isFavorite={favorites.includes(product.id)}
              onToggleFavorite={handleToggleFavorite}
              onClick={handleProductClick}
              onAddToCart={handleAddToCart}
              onAddToCartWithVariants={
                onAddToCartWithVariants
                  ? handleAddToCartWithVariants
                  : undefined
              }
              onQuickBuy={handleQuickBuy}
              onMouseEnter={handlePrefetchProductDetail}
              onTouchStart={handlePrefetchProductDetail}
              priority={index < 4}
              selectedProductId={selectedProductId}
              showRating={config.enableReviews}
              promessasDeFrete={promessasDaLoja}
            />
          </motion.div>
        ))}
      </div>

      {visibleCount < products.length && (
        <div
          ref={observerTargetRef}
          className="flex h-20 items-center justify-center"
        >
          <div className="size-6 animate-spin rounded-full border-2 border-zinc-900 border-t-transparent" />
        </div>
      )}
    </div>
  );
});
