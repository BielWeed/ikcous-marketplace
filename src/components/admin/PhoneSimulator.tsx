import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import { MarkdownRenderer } from "@/components/ui/custom/MarkdownRenderer";
import { useStore } from "@/contexts/StoreContext";
import { useCamadaDeTelaCheia } from "@/hooks/useCamadaDeTelaCheia";
import {
  CLASSE_PRECO_PROMOCIONAL_FUNDO_ESCURO,
  CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
  CLASSE_SELO_DESCONTO,
} from "@/lib/cor-do-preco-promocional";
import {
  fraseDoSeloDeFreteGratis,
  promessasDeFrete,
} from "@/lib/estrategias-de-frete";
import { entregaPropriaLigada } from "@/lib/guarda-de-frete";
import { imagemRedimensionada, usarImagemOriginal } from "@/lib/imageUrl";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/lib/limiar-de-estoque";
import { percentualDeDesconto } from "@/lib/percentual-de-desconto";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { textoEstoqueBaixo } from "@/lib/texto-estoque-baixo";
import { cn } from "@/lib/utils";
import type { ProductVariant } from "@/types";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Check,
  Flame,
  Heart,
  Image as ImageIcon,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Truck,
  X,
} from "lucide-react";
import React, { memo } from "react";
import { createPortal } from "react-dom";

interface PhoneSimulatorProps {
  readonly onClose: () => void;
  readonly formData: {
    readonly name: string;
    readonly description: string;
    readonly price: string;
    readonly costPrice: string;
    readonly originalPrice: string;
    readonly stock: string;
    readonly category: string;
    readonly images: readonly string[];
    readonly freeShipping: boolean;
    readonly isBestseller: boolean;
    readonly isActive: boolean;
    readonly variants: readonly ProductVariant[];
  };
  readonly previewMode: "card" | "page";
  readonly setPreviewMode: (mode: "card" | "page") => void;
  readonly previewImgIndex: number;
  readonly setPreviewImgIndex: React.Dispatch<React.SetStateAction<number>>;
  readonly previewSelectedVariants: Record<string, string>;
  readonly setPreviewSelectedVariants: React.Dispatch<
    React.SetStateAction<Record<string, string>>
  >;
  readonly activeDetailTab: "description" | "reviews" | "questions";
  readonly setActiveDetailTab: (
    tab: "description" | "reviews" | "questions",
  ) => void;
}

export const PhoneSimulator = memo(function PhoneSimulator({
  onClose,
  formData,
  previewMode,
  setPreviewMode,
  previewImgIndex,
  setPreviewImgIndex,
  previewSelectedVariants,
  setPreviewSelectedVariants,
}: PhoneSimulatorProps) {
  const { config } = useStore();
  // Mesma regra do card da loja: o selo só afirma o que a loja dá hoje.
  const seloDeFrete = fraseDoSeloDeFreteGratis(
    promessasDeFrete(config),
    formData.freeShipping,
  );

  const [failedImages, setFailedImages] = React.useState<
    Record<string, boolean>
  >({});
  const [failedBgImages, setFailedBgImages] = React.useState<
    ReadonlySet<string>
  >(() => new Set());
  const colunaMiniaturasRef = React.useRef<HTMLDivElement>(null);

  const selectedVariant = React.useMemo(() => {
    // Find the first active variant matching selected values
    return (formData.variants || []).find((v) => {
      if (!v.active) return false;
      return previewSelectedVariants[v.name] === v.value;
    });
  }, [formData.variants, previewSelectedVariants]);

  const precoBase = Number.parseFloat(formData.price || "0");
  const precoBaseValido = Number.isFinite(precoBase) ? precoBase : 0;
  const precoOriginalInformado = formData.originalPrice
    ? Number.parseFloat(formData.originalPrice)
    : null;
  const precoDoCartao = precoDeVitrine({
    price: precoBaseValido,
    originalPrice: precoOriginalInformado,
    variants: [...formData.variants],
  });

  // Na página da loja (`ProductView`), antes de escolher uma variação vale
  // `precoDeVitrine`; depois de escolher, vale a variação selecionada.
  const precoDaPagina = selectedVariant
    ? (selectedVariant.priceOverride ?? precoBaseValido)
    : precoDoCartao.preco;
  const aPartirDeNaPagina = !selectedVariant && precoDoCartao.aPartirDe;
  const precoOriginalDaPagina = selectedVariant
    ? precoOriginalInformado !== null &&
      Number.isFinite(precoOriginalInformado) &&
      Math.round(precoOriginalInformado * 100) > Math.round(precoDaPagina * 100)
      ? precoOriginalInformado
      : null
    : precoDoCartao.precoOriginal;

  // Percentual do selo "% OFF", já arredondado. 0 = sem selo: De 100 por 99,70
  // arredonda para 0 e o cartão da loja não mostra "0% OFF" (`discount > 0`).
  const percentualDoSelo = selectedVariant
    ? precoOriginalDaPagina !== null
      ? percentualDeDesconto(precoOriginalDaPagina, precoDaPagina)
      : 0
    : precoDoCartao.desconto;

  const validImages = React.useMemo(() => {
    const baseImages = (formData.images || []).filter(
      (img) => img && !failedImages[img],
    );
    if (selectedVariant?.imageUrl && !failedImages[selectedVariant.imageUrl]) {
      return [
        selectedVariant.imageUrl,
        ...baseImages.filter((img) => img !== selectedVariant.imageUrl),
      ];
    }
    return baseImages;
  }, [formData.images, selectedVariant, failedImages]);

  // Reset image carousel index when selected variant changes to show its custom image
  React.useEffect(() => {
    setPreviewImgIndex(0);
  }, [selectedVariant, setPreviewImgIndex]);

  const handleImageError = React.useCallback((imgUrl: string) => {
    setFailedImages((prev) => ({ ...prev, [imgUrl]: true }));
  }, []);

  const indiceAtivo =
    previewImgIndex < validImages.length ? previewImgIndex : 0;
  const fotoAtual = validImages.at(indiceAtivo) ?? validImages[0];

  React.useEffect(() => {
    const coluna = colunaMiniaturasRef.current;
    if (!coluna || coluna.scrollHeight <= coluna.clientHeight) return;
    const ativa = coluna.children.item(indiceAtivo) as HTMLElement | null;
    if (!ativa) return;
    const margem = 2;
    const topoDaAtiva = ativa.offsetTop - margem;
    const fundoDaAtiva = ativa.offsetTop + ativa.offsetHeight + margem;
    let destino: number | null = null;
    if (topoDaAtiva < coluna.scrollTop) {
      destino = Math.max(0, topoDaAtiva);
    } else if (fundoDaAtiva > coluna.scrollTop + coluna.clientHeight) {
      destino = fundoDaAtiva - coluna.clientHeight;
    }
    if (destino === null) return;
    coluna.scrollTo?.({ top: destino, behavior: "smooth" });
  }, [indiceAtivo, validImages.length]);

  // Lock body scroll when simulator is open
  React.useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, []);

  // Diálogo de verdade: foco entra e volta, Esc fecha e o Tab não anda pela
  // tela de baixo.
  const camadaRef = useCamadaDeTelaCheia<HTMLDivElement>(onClose);

  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      ref={camadaRef}
      role="dialog"
      aria-modal="true"
      aria-label="Simulador do aplicativo"
      tabIndex={-1}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[100] flex flex-col bg-background/80 text-foreground outline-none backdrop-blur-xl"
    >
      {/* Barra de cima: segue o tema do painel (Escuro, Claro ou Confortável)
          pelos tokens, sem verde de marca — o celular abaixo é que tem tema fixo. */}
      <div className="flex items-center justify-between gap-3 border-b border-solid border-border bg-card/90 px-4 pb-3 pt-[calc(0.75rem+var(--safe-area-top,0px))] backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden size-10 shrink-0 items-center justify-center rounded-full border border-solid border-border bg-muted text-muted-foreground sm:flex">
            <Smartphone aria-hidden="true" className="size-5" />
          </div>
          <div className="min-w-0">
            <h3 className="line-clamp-2 text-sm font-semibold leading-4 text-foreground sm:leading-5">
              {/* No celular só cabe "Simulador" ao lado das duas abas e do
                  fechar: a frase inteira era cortada em "Simulador do…". */}
              <span
                data-testid="titulo-curto-do-simulador"
                className="sm:hidden"
              >
                Simulador
              </span>
              <span
                data-testid="titulo-longo-do-simulador"
                className="hidden sm:inline"
              >
                Simulador do Aplicativo
              </span>
            </h3>
            <p className="hidden truncate text-xs leading-4 text-muted-foreground sm:block">
              Prévia em Tempo Real
            </p>
          </div>
        </div>

        {/* Controls & Close */}
        <div className="flex shrink-0 items-center gap-2">
          {/* Toggle Selector — selecionado em neutro de alto contraste */}
          <div className="flex items-center gap-1 rounded-full border border-solid border-border bg-muted p-1">
            <button
              type="button"
              aria-pressed={previewMode === "card"}
              onClick={() => setPreviewMode("card")}
              className={cn(
                "h-11 min-w-[64px] cursor-pointer rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                previewMode === "card"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Card
            </button>
            <button
              type="button"
              aria-pressed={previewMode === "page"}
              onClick={() => setPreviewMode("page")}
              className={cn(
                "h-11 min-w-[64px] cursor-pointer rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                previewMode === "page"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Página
            </button>
          </div>

          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar o simulador"
            className="flex size-11 cursor-pointer items-center justify-center rounded-full border border-solid border-border bg-muted text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
      </div>

      {/* Modal Simulator Body — o celular mantém o tema fixo (é a loja da cliente). */}
      <div
        data-tema-fixo=""
        className="flex flex-1 items-center justify-center overflow-y-auto p-6 md:p-12"
      >
        <motion.div
          initial={{ scale: 0.95, y: 15 }}
          animate={{ scale: 1, y: 0 }}
          exit={{ scale: 0.95, y: 15 }}
          transition={{ type: "spring", damping: 25, stiffness: 350 }}
          className="relative flex w-full max-w-sm justify-center"
        >
          {/* Phone frame styling wrapper (premium aesthetics) */}
          <div className="relative rounded-[3.25rem] border border-admin-border bg-zinc-900 p-4 shadow-[0_25px_60px_rgba(0,0,0,0.8)]">
            {/* Speaker / Notch simulator */}
            <div className="absolute left-1/2 top-6 z-20 flex h-4 w-24 -translate-x-1/2 items-center justify-center rounded-full bg-zinc-950">
              <div className="h-1 w-8 rounded-full bg-zinc-850" />
              <div className="ml-2 size-1.5 rounded-full bg-zinc-900" />
            </div>

            {/* Live Content Screen */}
            <div className="relative flex flex-col overflow-hidden rounded-[2.5rem] border border-admin-border bg-zinc-950 text-left">
              {previewMode === "card" ? (
                <div className="relative flex w-[240px] flex-col overflow-hidden bg-zinc-50/5 text-left shadow-2xl transition-all duration-300">
                  {/* Image Container */}
                  <div className="relative aspect-[4/5] overflow-hidden bg-admin-surface">
                    {validImages.length > 0 ? (
                      <img
                        src={validImages[0]}
                        alt={formData.name || "Sem nome"}
                        className="size-full object-cover"
                        onError={() => handleImageError(validImages[0])}
                      />
                    ) : (
                      <div className="flex size-full flex-col items-center justify-center gap-2 bg-zinc-950/80 text-zinc-600">
                        <ImageIcon className="size-8 opacity-20" />
                        <span className="text-[8px] font-black uppercase tracking-widest opacity-40">
                          Sem imagem
                        </span>
                      </div>
                    )}

                    {/* Floating Badges — só estoque baixo/esgotado sobre a foto;
                    "% OFF" e "EM ALTA" moram nas linhas do preço anterior e da
                    categoria, espelhando o ProductCard de grade. */}
                    {!(
                      Number.parseInt(formData.stock) > LIMIAR_PADRAO_DE_ESTOQUE
                    ) && (
                      <div className="absolute left-3 top-3 flex max-w-[calc(100%-48px)] flex-wrap items-center gap-1.5">
                        {/* Stock Badge */}
                        {Number.parseInt(formData.stock) > 0 ? (
                          <div className="flex shrink-0 select-none items-center gap-1 whitespace-nowrap rounded-full border border-amber-200/60 bg-amber-50/90 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-amber-700 shadow-sm backdrop-blur-md">
                            <span className="relative flex size-1 shrink-0">
                              <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-400 opacity-75" />
                              <span className="relative inline-flex size-1 rounded-full bg-amber-500" />
                            </span>
                            <span>
                              {textoEstoqueBaixo(
                                Number.parseInt(formData.stock),
                              )}
                            </span>
                          </div>
                        ) : (
                          <div className="flex shrink-0 select-none items-center gap-1 whitespace-nowrap rounded-full border border-zinc-200/60 bg-zinc-100/90 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-zinc-500 shadow-sm backdrop-blur-md">
                            <span className="size-1 shrink-0 rounded-full bg-zinc-400" />
                            <span>Esgotado</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Content */}
                  <div className="flex flex-1 flex-col gap-1.5 border-t border-admin-border bg-zinc-950 p-3.5">
                    <div className="space-y-0.5">
                      <div
                        className={cn(
                          "flex min-w-0 items-center gap-1.5",
                          seloDeFrete && "flex-wrap",
                        )}
                      >
                        <p
                          className={cn(
                            "min-w-0 truncate text-[8px] font-bold uppercase tracking-widest text-zinc-500",
                            seloDeFrete &&
                              (formData.isBestseller
                                ? "grow basis-[calc(100%-4rem)]"
                                : "max-w-[65%]"),
                          )}
                        >
                          {formData.category || "Categoria"}
                        </p>
                        {formData.isBestseller && (
                          <span className="ml-auto flex shrink-0 select-none items-center gap-0.5 whitespace-nowrap rounded border border-admin-border bg-zinc-900/95 px-1 text-[8px] font-extrabold uppercase leading-none tracking-wider text-white">
                            <Flame
                              aria-hidden="true"
                              className="size-2 shrink-0 fill-orange-400 text-orange-400"
                            />
                            <span>EM ALTA</span>
                          </span>
                        )}
                        {seloDeFrete && (
                          <div className="flex shrink-0 items-center gap-1 rounded-md border border-emerald-50/20 bg-emerald-50/10 px-1.5 py-0.5 text-[7px] font-black text-emerald-400">
                            <Truck className="size-2 shrink-0" />
                            <span className="truncate">{seloDeFrete}</span>
                          </div>
                        )}
                      </div>

                      <h3 className="line-clamp-2 min-h-8 text-xs font-black leading-snug text-white">
                        {formData.name || "Nome do produto"}
                      </h3>
                    </div>

                    {/* Price */}
                    <div className="mt-auto flex items-end pt-1">
                      <div className="flex w-full min-w-0 flex-col">
                        {precoDoCartao.precoOriginal !== null ? (
                          <div className="flex min-w-0 flex-col">
                            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[8px] font-bold uppercase leading-none tracking-wider text-zinc-500">
                              <span className="sr-only">De: </span>
                              <span className="whitespace-nowrap line-through">
                                R${" "}
                                {precoDoCartao.precoOriginal.toLocaleString(
                                  "pt-BR",
                                  {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  },
                                )}
                              </span>
                              {precoDoCartao.desconto > 0 && (
                                <span
                                  className={cn(
                                    "shrink-0 select-none whitespace-nowrap rounded border px-1 py-0.5 text-[8px] font-extrabold uppercase leading-none tracking-wider",
                                    CLASSE_SELO_DESCONTO,
                                  )}
                                >
                                  {precoDoCartao.aPartirDe ? "até " : ""}
                                  {precoDoCartao.desconto}% OFF
                                </span>
                              )}
                            </div>
                            <span
                              className={cn(
                                "mt-1 text-xs font-black leading-none tracking-tight",
                                CLASSE_PRECO_PROMOCIONAL_FUNDO_ESCURO,
                              )}
                            >
                              {precoDoCartao.aPartirDe
                                ? "A partir de "
                                : "Por: "}
                              R${" "}
                              {precoDoCartao.preco.toLocaleString("pt-BR", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs font-black leading-none tracking-tight text-white">
                            {precoDoCartao.aPartirDe && "A partir de "}
                            R${" "}
                            {precoDoCartao.preco.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="scrollbar-none relative flex h-[520px] w-[280px] flex-col overflow-y-auto rounded-[2rem] border border-zinc-200 bg-white text-left text-zinc-950 shadow-2xl [&::-webkit-scrollbar]:hidden">
                  {/* Simulated Phone Header Gallery */}
                  <div className="relative aspect-square shrink-0 overflow-hidden bg-[#F8F9FA]">
                    <div className="relative isolate flex size-full items-center justify-center overflow-hidden">
                      {fotoAtual ? (
                        <>
                          <img
                            src={fotoAtual}
                            alt={formData.name || "Prévia da foto do produto"}
                            className="relative z-[1] h-full w-auto max-w-full object-contain"
                            onError={() => handleImageError(fotoAtual)}
                          />
                          {!failedBgImages.has(fotoAtual) && (
                            <img
                              key={`fundo-${fotoAtual}`}
                              src={imagemRedimensionada(fotoAtual, {
                                width: 200,
                                quality: 80,
                              })}
                              alt=""
                              aria-hidden="true"
                              draggable={false}
                              loading={indiceAtivo === 0 ? "eager" : "lazy"}
                              decoding="async"
                              onError={(event) => {
                                if (
                                  usarImagemOriginal(
                                    event.currentTarget,
                                    fotoAtual,
                                  )
                                ) {
                                  return;
                                }
                                setFailedBgImages((prev) => {
                                  if (prev.has(fotoAtual)) return prev;
                                  const next = new Set(prev);
                                  next.add(fotoAtual);
                                  return next;
                                });
                              }}
                              className="pointer-events-none absolute inset-0 z-0 size-full scale-110 select-none object-cover opacity-60 blur-2xl"
                            />
                          )}
                        </>
                      ) : (
                        <div className="flex size-full flex-col items-center justify-center gap-1 bg-zinc-50 text-zinc-400">
                          <ImageIcon className="size-6 opacity-30" />
                          <span className="text-[7px] font-black uppercase tracking-widest opacity-50">
                            Sem imagem
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Header overlay actions */}
                    <div className="absolute left-4 top-4 z-10 flex size-7 items-center justify-center rounded-full bg-white/85 text-zinc-700 shadow-sm backdrop-blur-md">
                      <ArrowLeft className="size-4" />
                    </div>
                    <div className="absolute right-4 top-4 z-10 flex gap-2">
                      <div className="flex size-7 items-center justify-center rounded-full bg-white/85 text-zinc-700 shadow-sm backdrop-blur-md">
                        <Heart className="size-4 text-zinc-400" />
                      </div>
                      <div className="flex size-7 items-center justify-center rounded-full bg-white/85 text-zinc-700 shadow-sm backdrop-blur-md">
                        <Share2 className="size-4" />
                      </div>
                    </div>

                    {/* Coluna de miniaturas na lateral esquerda (espelho da galeria real) */}
                    {validImages.length > 1 && (
                      <div
                        ref={colunaMiniaturasRef}
                        className="scrollbar-hide absolute left-2 top-1/2 z-10 flex max-h-[calc(100%-96px)] -translate-y-1/2 flex-col gap-1.5 overflow-y-auto overscroll-y-contain p-0.5"
                      >
                        {validImages.map((img, idx) => (
                          <button
                            key={`${img}-${idx}`}
                            type="button"
                            aria-label={`Foto ${idx + 1} de ${validImages.length}`}
                            aria-current={
                              idx === indiceAtivo ? "true" : undefined
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewImgIndex(idx);
                            }}
                            className={cn(
                              "relative size-8 shrink-0 cursor-pointer rounded-lg border-2 bg-zinc-50 shadow-sm transition-colors",
                              "after:absolute after:-inset-1 after:content-['']",
                              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-legivel focus-visible:ring-offset-1",
                              idx === indiceAtivo
                                ? "border-primary-legivel"
                                : "border-white",
                            )}
                          >
                            <span className="block size-full overflow-hidden rounded-md">
                              <img
                                src={imagemRedimensionada(img, {
                                  width: 200,
                                  quality: 80,
                                })}
                                alt=""
                                draggable={false}
                                loading="lazy"
                                decoding="async"
                                onError={(event) => {
                                  usarImagemOriginal(event.currentTarget, img);
                                }}
                                className="size-full object-cover"
                              />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Simulated Content Body */}
                  <div className="flex flex-1 flex-col gap-3 bg-white p-4">
                    {/* Breadcrumb / Category */}
                    <span className="block text-[8px] font-black uppercase tracking-wider text-zinc-400">
                      Início &gt; {formData.category || "Categoria"}
                    </span>

                    {/* Badges row */}
                    <div className="flex flex-wrap gap-1.5">
                      {percentualDoSelo > 0 && (
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[8px] font-extrabold uppercase tracking-wider shadow-sm backdrop-blur-md",
                            CLASSE_SELO_DESCONTO,
                          )}
                        >
                          {aPartirDeNaPagina ? "até " : ""}
                          {percentualDoSelo}% OFF
                        </span>
                      )}
                      {formData.isBestseller && (
                        <span className="flex items-center gap-1 rounded-full border border-admin-border bg-zinc-900/95 px-2 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-white shadow-sm backdrop-blur-md">
                          <Flame className="size-2.5 fill-orange-400 text-orange-400" />
                          EM ALTA
                        </span>
                      )}
                      {seloDeFrete && (
                        <span className="flex items-center gap-1 rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-emerald-700 shadow-sm">
                          <Truck className="size-2.5 text-emerald-600" />
                          {seloDeFrete}
                        </span>
                      )}
                    </div>

                    {/* Product Name */}
                    <h1 className="text-sm font-black leading-snug tracking-tight text-zinc-900">
                      {formData.name || "Nome do produto"}
                    </h1>

                    {/* Price Details */}
                    {precoOriginalDaPagina !== null ? (
                      <div className="flex flex-col">
                        <span className="text-[8px] font-black uppercase leading-none tracking-widest text-zinc-400">
                          De:{" "}
                          <span className="line-through">
                            R${" "}
                            {precoOriginalDaPagina.toLocaleString("pt-BR", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "mt-1 text-base font-black leading-none tracking-tighter",
                            CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
                          )}
                        >
                          {aPartirDeNaPagina ? "A partir de " : "Por: "}R${" "}
                          {precoDaPagina.toLocaleString("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                    ) : (
                      <span className="text-base font-black leading-none tracking-tighter text-zinc-900">
                        {aPartirDeNaPagina && "A partir de "}R${" "}
                        {precoDaPagina.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    )}

                    {/* Variants Grade Selection */}
                    {Object.entries(
                      formData.variants.reduce(
                        (acc, v) => {
                          if (!v.active) return acc;
                          if (!acc[v.name]) acc[v.name] = [];
                          acc[v.name].push(v);
                          return acc;
                        },
                        {} as Record<string, ProductVariant[]>,
                      ),
                    ).map(([name, values]) => (
                      <div key={name} className="mt-1 space-y-1.5">
                        <span className="ml-0.5 block text-[8px] font-black uppercase tracking-widest text-zinc-400">
                          Selecione {name}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {values.map((v) => {
                            const isSelected =
                              previewSelectedVariants[name] === v.value;

                            // Calculate stock for variant v in preview mode
                            const tentativeSelected = Object.entries(
                              previewSelectedVariants,
                            )
                              .map(([gName, val]) => {
                                if (gName === name) return v;
                                return formData.variants?.find(
                                  (varObj) =>
                                    varObj.name === gName &&
                                    varObj.value === val,
                                );
                              })
                              .filter(Boolean);

                            if (!previewSelectedVariants[name]) {
                              tentativeSelected.push(v);
                            }

                            const variantStock = Math.min(
                              ...tentativeSelected.map(
                                (varObj) => varObj?.stockIncrement || 0,
                              ),
                            );

                            return (
                              <button
                                key={v.id}
                                type="button"
                                onClick={() =>
                                  setPreviewSelectedVariants((prev) => ({
                                    ...prev,
                                    [name]: v.value,
                                  }))
                                }
                                className={cn(
                                  "px-2.5 py-1 text-[9px] font-black rounded-xl border transition-all flex items-center gap-1 cursor-pointer",
                                  isSelected
                                    ? "border-zinc-900 bg-zinc-900 text-white"
                                    : "border-zinc-100 bg-zinc-50 text-zinc-500 hover:border-zinc-200",
                                )}
                              >
                                {v.imageUrl && (
                                  <img
                                    src={v.imageUrl}
                                    alt=""
                                    className="size-3.5 rounded-full bg-white object-cover shadow-sm"
                                  />
                                )}
                                <span>{v.value}</span>
                                <span
                                  className={cn(
                                    "text-[7px] font-semibold opacity-70 ml-0.5",
                                    isSelected
                                      ? "text-white/80"
                                      : "text-zinc-400",
                                  )}
                                >
                                  (
                                  {variantStock > 0
                                    ? `${variantStock} un.`
                                    : "Esgotado"}
                                  )
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    {/* Stock Banner */}
                    {(() => {
                      const selectedVariantObjects = Object.entries(
                        previewSelectedVariants,
                      )
                        .map(([name, value]) =>
                          formData.variants?.find(
                            (v) => v.name === name && v.value === value,
                          ),
                        )
                        .filter(Boolean);

                      const activeVariants =
                        formData.variants?.filter((v) => v.active) || [];
                      const hasVariants = activeVariants.length > 0;
                      const baseStock = Number.parseInt(formData.stock) || 0;

                      const currentStock = hasVariants
                        ? selectedVariantObjects.length > 0
                          ? Math.min(
                              ...selectedVariantObjects.map(
                                (v) => v?.stockIncrement || 0,
                              ),
                            )
                          : activeVariants.reduce(
                              (acc, v) => acc + (v.stockIncrement || 0),
                              0,
                            )
                        : baseStock;

                      const isOutOfStock = currentStock === 0;
                      const isLowStock =
                        currentStock <= LIMIAR_PADRAO_DE_ESTOQUE &&
                        currentStock > 0;

                      return (
                        <div
                          className={cn(
                            "flex items-center gap-1.5 p-2 rounded-xl text-[9px] font-bold mt-1 border",
                            isOutOfStock
                              ? "bg-zinc-100 border-zinc-200 text-zinc-500"
                              : isLowStock
                                ? "bg-red-50 border-red-100 text-red-600"
                                : "bg-green-50 border-green-100 text-green-600",
                          )}
                        >
                          {isOutOfStock ? (
                            <>
                              <ShieldCheck className="size-3.5 text-zinc-400" />
                              <span>Produto Esgotado</span>
                            </>
                          ) : isLowStock ? (
                            <>
                              <Flame className="size-3.5" />
                              <span>{textoEstoqueBaixo(currentStock)}</span>
                            </>
                          ) : (
                            <>
                              <Check className="size-3.5" />
                              <span>Em estoque ({currentStock} un.)</span>
                            </>
                          )}
                        </div>
                      );
                    })()}

                    {/* Purchase Actions Container */}
                    <div className="mt-1 flex w-full shrink-0 gap-2">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-emerald-100 bg-emerald-50 text-emerald-600">
                        <IconeWhatsapp className="size-4" />
                      </div>
                      <div className="flex h-9 flex-1 items-center justify-center gap-1 rounded-xl bg-zinc-900 text-[9px] font-black uppercase tracking-wider text-white">
                        <ShoppingCart className="size-3.5" />
                        <span>Adicionar ao Carrinho</span>
                      </div>
                    </div>

                    {/* Só a descrição: avaliações e perguntas de exemplo saíram,
                        porque um produto novo não tem nenhuma. */}
                    <div className="shrink-0 pb-4">
                      <div className="mt-1 text-[9px] font-medium leading-relaxed text-zinc-600">
                        {formData.description ? (
                          <MarkdownRenderer content={formData.description} />
                        ) : (
                          <p className="italic text-zinc-400">
                            Nenhuma descrição informada.
                          </p>
                        )}
                        {/* Espelha o bloco de beneficios da pagina real
                                (ProductView.tsx): "Troca garantida" saiu de
                                la porque nao existe fluxo de troca/devolucao
                                neste app (issues #46 e #108 seguem abertas),
                                e o selo de entrega usa a cidade da loja, se
                                configurada -- nunca "local" numa loja com
                                cobertura nacional (#571). */}
                        <div className="mt-3 space-y-1.5 border-t border-zinc-100 pt-3">
                          {config.storeCity &&
                            config.shippingCoverage === "local" &&
                            entregaPropriaLigada(
                              config.localDeliveryEnabled,
                            ) && (
                              <div className="flex items-center gap-1.5 text-[8px] text-zinc-500">
                                <Truck className="size-3.5 text-zinc-400" />
                                <span>
                                  Entrega em {config.storeCity}
                                  {config.storeState
                                    ? `, ${config.storeState}`
                                    : ""}
                                </span>
                              </div>
                            )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </motion.div>,
    document.body,
  );
});
