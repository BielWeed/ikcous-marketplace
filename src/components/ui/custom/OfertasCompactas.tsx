import { LazyImage } from "@/components/LazyImage";
import { BotaoDeFavorito } from "@/components/ui/custom/BotaoDeFavorito";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import {
  CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
  CLASSE_SELO_DESCONTO,
} from "@/lib/cor-do-preco-promocional";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/lib/limiar-de-estoque";
import { cn, formatCurrency, reaisComEspacoComum } from "@/lib/utils";
import type { Product } from "@/types";
import useEmblaCarousel from "embla-carousel-react";
import { Check, ImageIcon, Loader2, ShoppingCart } from "lucide-react";
import { useEffect, useState } from "react";
import {
  type PremiumOffersProps,
  ordenarOfertas,
  useAcoesDaOferta,
} from "./PremiumOffers";
import { SetasDaFaixaDeOfertas } from "./SetasDaFaixaDeOfertas";

/** O módulo só é baixado quando a vitrine de Ofertas escolheu Compacto. */
export default function OfertasCompactas({
  products,
  favorites,
  onToggleFavorite,
  onProductClick,
  onAddToCart,
  onQuickBuy,
  title: titulo,
  ordemDaLojista,
  vitrineDeOfertas = true,
  className,
}: PremiumOffersProps) {
  const title =
    titulo ?? (vitrineDeOfertas ? "Super Descontos" : "Produtos selecionados");
  const ofertas = ordenarOfertas(products, ordemDaLojista, vitrineDeOfertas);
  const rola = ofertas.length > 2;
  const [pagina, setPagina] = useState(0);
  const computador = useTelaDeComputador();
  const [ref, api] = useEmblaCarousel({
    align: "start",
    containScroll: "trimSnaps",
    slidesToScroll: 2,
    loop: false,
    active: rola,
  });
  useEffect(() => {
    if (!api) return;
    const selecionar = () => setPagina(api.selectedScrollSnap());
    selecionar();
    api.on("select", selecionar);
    api.on("reInit", selecionar);
    return () => {
      api.off("select", selecionar);
      api.off("reInit", selecionar);
    };
  }, [api]);
  if (ofertas.length === 0) return null;
  return (
    <section
      data-testid="ofertas-compactas"
      data-vitrine-ofertas="compactas"
      className={cn("relative min-h-[412px] bg-white py-4", className)}
    >
      <div
        className={cn(
          "mb-5 flex min-h-6 items-center justify-between gap-3 px-5 lg:px-0",
          // Reserva o canto das setas (só no computador) para o título não passar por baixo delas.
          computador && rola && "lg:pr-28",
        )}
      >
        <h2 className="min-w-0 break-words text-xl font-extrabold leading-6 tracking-tight text-zinc-950">
          {title}
        </h2>
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full text-emerald-700"
        >
          <svg viewBox="0 0 6 6" className="size-full" aria-hidden="true">
            <circle cx="3" cy="3" r="3" fill="currentColor" />
          </svg>
        </span>
      </div>
      <div
        ref={rola ? ref : undefined}
        className={cn(
          "ml-3 overflow-hidden min-[360px]:ml-5 lg:ml-0 lg:mr-0",
          !rola && "mr-3 min-[360px]:mr-5",
        )}
      >
        <div className="flex gap-2.5 py-1">
          {ofertas.map(({ product, discount }) => (
            <CartaoOfertaCompacta
              key={product.id}
              product={product}
              discount={discount}
              largura={ofertas.length === 1 ? 350 : 165}
              largo={ofertas.length === 1}
              rola={rola}
              vitrineDeOfertas={vitrineDeOfertas}
              isFavorite={favorites.includes(product.id)}
              onToggleFavorite={onToggleFavorite}
              onProductClick={onProductClick}
              onAddToCart={onAddToCart}
              onQuickBuy={onQuickBuy}
            />
          ))}
        </div>
      </div>
      <div className="mt-3 flex h-1.5 items-center justify-center gap-1.5">
        {rola &&
          Array.from({ length: Math.ceil(ofertas.length / 2) }, (_, i) => (
            <span
              key={i}
              data-pagina-ofertas
              aria-current={pagina === i ? "true" : undefined}
              aria-label={
                vitrineDeOfertas
                  ? `Página ${i + 1} de ofertas`
                  : `Página ${i + 1} de ${Math.ceil(ofertas.length / 2)}`
              }
              className={cn(
                "h-1.5 rounded-full",
                pagina === i ? "w-6 bg-zinc-950" : "w-1.5 bg-zinc-200",
              )}
            />
          ))}
      </div>
      <SetasDaFaixaDeOfertas
        api={api}
        itens={vitrineDeOfertas ? "ofertas" : "produtos"}
      />
    </section>
  );
}

// "R$ 1.234,56" que só quebra entre o "R$" e o número (27/11/2026): no cartão de
// 145 px (celular de 320-359 px, fonte em 130%) o `break-words` picava o número
// ("R$ 1.23" / "4,56"). O espaço depois do "R$" é comum e o número fica inteiro.
function PrecoInteiro({ valor }: { valor: number }) {
  const texto = reaisComEspacoComum(valor);
  const corte = texto.indexOf(" ") + 1;
  return (
    <>
      {texto.slice(0, corte)}
      <span className="whitespace-nowrap">{texto.slice(corte)}</span>
    </>
  );
}

function CartaoOfertaCompacta({
  product,
  discount,
  largura,
  largo,
  rola,
  vitrineDeOfertas,
  isFavorite,
  onToggleFavorite,
  onProductClick,
  onAddToCart,
  onQuickBuy,
}: Pick<
  PremiumOffersProps,
  "onToggleFavorite" | "onProductClick" | "onAddToCart" | "onQuickBuy"
> & {
  product: Product;
  discount: number;
  largura: number;
  largo: boolean;
  rola: boolean;
  vitrineDeOfertas: boolean;
  isFavorite: boolean;
}) {
  const {
    cartStatus,
    esgotado,
    handleCardClick,
    handleAddToCartClick,
    handleFavoriteClick,
    hasActiveVariant,
    savings,
    precoAntigo,
    preco,
    aPartirDe,
  } = useAcoesDaOferta({
    product,
    onToggleFavorite,
    onProductClick,
    onAddToCart,
    onQuickBuy,
  });
  const { prefetchView } = usePrefetchOnHover();
  // As regras de QUANDO cada selo existe (e o texto dele) valem para os dois
  // desenhos; só o lugar muda. Cartão estreito (09/12/2026, desenho aprovado
  // pelo dono): o "% OFF" é uma pílula pequena na MESMA linha do "De: R$ ..."
  // riscado e o estoque vira texto pequeno logo abaixo do preço, sem moldura;
  // as duas linhas têm altura reservada (cartões da faixa com a mesma altura).
  // Cartão largo (uma oferta só, foto ao lado): a pílula também mora na linha
  // do preço antigo; o estoque segue como texto corrido, como sempre foi.
  const temDesconto = Boolean(precoAntigo) && discount > 0;
  const temEstoque = esgotado || product.stock <= LIMIAR_PADRAO_DE_ESTOQUE;
  const textoDoDesconto = `${aPartirDe ? "até " : ""}${discount}% OFF`;
  const textoDoEstoque = esgotado
    ? "Esgotado"
    : product.stock === 1
      ? "Resta 1!"
      : `Restam ${product.stock}`;
  // O cartão é sempre branco (não há modo escuro nele): texto escuro legível (AA).
  const selo = temDesconto ? (
    <span
      data-selo-desconto
      className={cn(
        "inline-flex h-5 shrink-0 select-none items-center whitespace-nowrap rounded-full border px-2 text-[11px] font-bold leading-none",
        CLASSE_SELO_DESCONTO,
      )}
    >
      {textoDoDesconto}
    </span>
  ) : null;
  const estoque = temEstoque ? (
    <span className="text-[11px] font-bold leading-4 text-red-800">
      {textoDoEstoque}
    </span>
  ) : null;
  const estoqueCompacto = temEstoque ? (
    <span
      className={cn(
        "text-[11px] font-bold leading-[14px]",
        esgotado ? "text-red-800" : "text-amber-800",
      )}
    >
      {textoDoEstoque}
    </span>
  ) : null;
  const rotuloCompra = esgotado
    ? "Esgotado"
    : hasActiveVariant
      ? "Escolher opções"
      : cartStatus === "success"
        ? "Adicionado"
        : cartStatus === "loading"
          ? "Adicionando"
          : "Adicionar";
  return (
    <article
      data-oferta-compacta={product.id}
      style={{ width: largura }}
      onMouseEnter={() => prefetchView("product-detail")}
      onTouchStart={() => prefetchView("product-detail")}
      className={cn(
        "relative flex min-w-0 max-w-full rounded-[20px] border border-zinc-200 bg-white",
        largo
          ? "lg:!w-[440px]"
          : "lg:!w-[calc((100%-30px)/4)] xl:!w-[calc((100%-40px)/5)] lg:max-w-[280px]",
        largo ? "min-h-[290px] flex-row gap-4 p-3" : "min-h-[310px] flex-col",
        rola && "shrink-0 max-[359px]:!w-[145px]",
      )}
    >
      <div
        data-foto-oferta
        className={cn(
          "relative shrink-0 overflow-hidden bg-zinc-100",
          largo
            ? "min-h-[264px] w-[44%] self-stretch rounded-[14px]"
            : "h-[136px] w-full rounded-t-[19px] lg:h-auto lg:aspect-[4/3]",
        )}
      >
        {product.images[0] ? (
          <LazyImage
            src={product.images[0]}
            alt={product.name}
            sizes="165px"
            className="size-full object-cover"
          />
        ) : (
          <div
            data-sem-foto
            className="flex size-full min-h-[136px] flex-col items-center justify-center gap-2 text-zinc-500"
          >
            <ImageIcon aria-hidden="true" className="size-6" />
            <span className="text-xs">Sem foto</span>
          </div>
        )}
        {esgotado && (
          <div className="pointer-events-none absolute inset-0 bg-white/70" />
        )}
        <BotaoDeFavorito
          nome={product.name}
          favorito={isFavorite}
          onClick={handleFavoriteClick}
          className="absolute right-1 top-1 z-20"
        />
      </div>
      <div className={cn("flex min-w-0 flex-1 flex-col", !largo && "p-2.5")}>
        <h3
          className={cn(
            "mb-1.5 min-h-8 break-words text-[13px] font-medium leading-4 text-zinc-950",
            largo && "mb-auto pb-3",
            // Sem saber o nome antes dos dados, o esqueleto só pode reservar duas linhas fixas.
            !vitrineDeOfertas && !largo && "line-clamp-2 h-8",
          )}
        >
          {product.name}
        </h3>
        <div
          data-linha-preco-antigo
          className={cn(
            "flex items-center justify-between gap-1.5",
            largo ? "min-h-5" : "h-5",
          )}
        >
          <span className="min-w-0 truncate text-[11px] leading-[14px] text-zinc-500 line-through">
            {precoAntigo ? (
              <>
                {/* O "De:" só fala ao leitor de tela: na tela ele roubava ~20 px e cortava
                    preços de quatro dígitos ("R$ 1.299,00") ao lado do selo. */}
                <span className="sr-only">De: </span>
                {formatCurrency(precoAntigo)}
              </>
            ) : null}
          </span>
          {selo}
        </div>
        {aPartirDe && (
          <span className="text-[11px] font-medium leading-[14px] text-zinc-500">
            A partir de
          </span>
        )}
        <span
          data-preco-oferta
          className={cn(
            "break-words text-[22px] font-extrabold leading-7 tracking-tight",
            esgotado
              ? "text-zinc-950"
              : precoAntigo
                ? CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO
                : "text-slate-900",
          )}
        >
          <PrecoInteiro valor={preco} />
        </span>
        {largo && savings > 0 && (
          <span
            className={cn(
              "mt-2 break-words text-[11px] font-bold leading-4",
              CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
            )}
          >
            Economize {aPartirDe ? "até " : ""}
            {formatCurrency(savings)}
          </span>
        )}
        {largo && <div className="mt-2">{estoque}</div>}
        {/* Linha do estoque com altura reservada: vazia, não muda o cartão. */}
        {!largo && (
          <div data-estoque-oferta className="h-3.5 leading-[14px]">
            {estoqueCompacto}
          </div>
        )}
        {/* O que sobra de altura (nome de 3 linhas no vizinho) fica ENTRE o
            estoque e o botão: os botões da faixa continuam na mesma linha. */}
        {!largo && <div aria-hidden="true" className="flex-1" />}
        <button
          type="button"
          onClick={handleAddToCartClick}
          data-compra-oferta
          aria-label={
            esgotado
              ? `Esgotado: ${product.name}`
              : hasActiveVariant
                ? `Escolher opções de ${product.name}`
                : cartStatus === "success"
                  ? `Adicionado ao carrinho: ${product.name}`
                  : `${rotuloCompra} ${product.name} ao carrinho`
          }
          disabled={esgotado}
          aria-disabled={!esgotado && cartStatus !== "idle" ? true : undefined}
          className={cn(
            "relative z-10 mt-2 flex min-h-11 min-w-11 w-full shrink-0 items-center justify-center gap-1 rounded-xl border px-2 py-2 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-zinc-950 focus-visible:ring-offset-2",
            esgotado
              ? "border-zinc-100 bg-zinc-100 text-zinc-500"
              : cartStatus === "success"
                ? "border-zinc-200 bg-white text-emerald-700"
                : "border-zinc-950 bg-zinc-950 text-white",
          )}
        >
          {cartStatus === "success" ? (
            <Check aria-hidden="true" className="size-4 shrink-0" />
          ) : cartStatus === "loading" ? (
            <Loader2
              aria-hidden="true"
              className="size-4 shrink-0 animate-spin"
            />
          ) : !esgotado && !hasActiveVariant ? (
            <ShoppingCart aria-hidden="true" className="size-[18px] shrink-0" />
          ) : null}
          <span aria-live="polite">{rotuloCompra}</span>
        </button>
      </div>
      <button
        type="button"
        aria-label={`Ver ${product.name}`}
        onClick={handleCardClick}
        className="absolute inset-0 min-h-11 min-w-11 rounded-[20px] focus-visible:ring-2 focus-visible:ring-zinc-950"
      />
    </article>
  );
}
