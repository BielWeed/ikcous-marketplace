import { LazyImage } from "@/components/LazyImage";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { dataNoFusoDaLoja } from "@/lib/data-da-loja";
import { nomePublicoDe } from "@/lib/nome-publico";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { cn } from "@/lib/utils";
import type { Review, View } from "@/types";
import { Check, ThumbsUp } from "lucide-react";
import { useRef, useState } from "react";
import { StarRating } from "./StarRating";

interface ReviewCardProps {
  review: Review;
  jaVotou?: boolean;
  userIdAtual?: string;
  // A união abaixo é deliberada: o chamador pode passar um handler síncrono
  // (void) ou um que devolve o resultado da gravação (Promise<boolean>), e os
  // dois já existem no código. Estreitar isso é mudança de contrato de uma prop
  // pública e pede revisão própria — não entra de carona num commit que existe
  // para destravar o lint.
  // biome-ignore lint/suspicious/noConfusingVoidType: ver o comentário acima
  onHelpful?: (reviewId: string) => void | Promise<boolean>;
  onNavigate?: (view: View, id?: string) => void;
}

export function ReviewCard({
  review,
  jaVotou,
  userIdAtual,
  onHelpful,
  onNavigate,
}: ReviewCardProps) {
  // Uma cópia guardada no navegador antes desta versão ainda pode ter o nome completo.
  const nomePublico = nomePublicoDe(review.customerName);
  const [votoLocal, setVotoLocal] = useState<"anterior" | "novo" | null>(
    jaVotou ? "anterior" : null,
  );
  // A leitura do hook acompanha login/logout e remontagem. O estado local
  // continua atendendo os chamadores que não fornecem a marcação do banco.
  const hasMarkedHelpful = jaVotou ?? votoLocal !== null;
  const votoEmVooRef = useRef(false);
  const [votoEmVoo, setVotoEmVoo] = useState(false);

  // Trava o botão só quando o voto VALEU (o hook marcaHelpful devolve
  // `false` quando o RPC falha e mantém o contador). Antes, a trava era
  // local e definitiva: um erro de rede deixava o botão morto e o voto
  // que o banco nunca gravou travado para sempre.
  const handleHelpful = async () => {
    if (hasMarkedHelpful || votoEmVooRef.current || !onHelpful) return;
    votoEmVooRef.current = true;
    setVotoEmVoo(true);
    try {
      const valeu = await onHelpful(review.id);
      if (valeu !== false) setVotoLocal("novo");
    } finally {
      votoEmVooRef.current = false;
      setVotoEmVoo(false);
    }
  };

  const handleUserClick = () => {
    if (onNavigate && review.userId) {
      onNavigate("user-profile", review.userId);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return dataNoFusoDaLoja(date, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  // Nome só com espaços não tem inicial (cai no "U"), e `Array.from` pega o
  // caractere inteiro — `charAt` partia emoji/símbolo astral ao meio.
  const getInitials = (name: string) => {
    const trimmed = name?.trim();
    if (!trimmed) return "U";
    const parts = trimmed.split(/\s+/);
    const primeira = Array.from(parts[0])[0];
    if (parts.length === 1) return primeira.toUpperCase();
    const ultima = Array.from(parts[parts.length - 1])[0];
    return (primeira + ultima).toUpperCase();
  };

  return (
    <div className="rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm transition-all duration-300 hover:shadow-md">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div
            onClick={handleUserClick}
            role={onNavigate && review.userId ? "button" : undefined}
            tabIndex={onNavigate && review.userId ? 0 : undefined}
            onKeyDown={(e) => {
              if (
                onNavigate &&
                review.userId &&
                (e.key === "Enter" || e.key === " ")
              ) {
                e.preventDefault();
                handleUserClick();
              }
            }}
            className={`flex-shrink-0 ${onNavigate && review.userId ? "cursor-pointer select-none transition-transform duration-200 active:scale-95" : ""}`}
          >
            <Avatar className="size-10 border border-zinc-200/50 shadow-sm transition-transform duration-300 hover:scale-105">
              <AvatarImage
                src={review.customerAvatar}
                className="object-cover"
              />
              <AvatarFallback className="flex select-none items-center justify-center bg-gradient-to-br from-zinc-100 to-zinc-200 text-xs font-bold text-zinc-700">
                {getInitials(nomePublico)}
              </AvatarFallback>
            </Avatar>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                onClick={handleUserClick}
                role={onNavigate && review.userId ? "button" : undefined}
                tabIndex={onNavigate && review.userId ? 0 : undefined}
                onKeyDown={(e) => {
                  if (
                    onNavigate &&
                    review.userId &&
                    (e.key === "Enter" || e.key === " ")
                  ) {
                    e.preventDefault();
                    handleUserClick();
                  }
                }}
                className={`min-w-0 truncate text-sm font-bold tracking-tight text-zinc-900 ${onNavigate && review.userId ? "cursor-pointer hover:underline" : ""}`}
              >
                {nomePublico}
              </span>
              {review.verified && (
                <span className="flex shrink-0 items-center gap-0.5 rounded-md border border-emerald-100/50 bg-emerald-50/70 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700">
                  <Check className="size-2.5" />
                  Verificado
                </span>
              )}
              {/* Caça 4 (V4): a avaliação ainda não aprovada só aparece para o
              autor e para quem administra -- o selo diz que ela ainda não é
              pública e não conta na nota. */}
              {review.status === "pendente" && (
                <span className="flex shrink-0 items-center gap-0.5 rounded-md border border-amber-100 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700">
                  Em análise
                </span>
              )}
            </div>
            <div className="mt-0.5">
              <StarRating rating={review.rating} size={11} readonly />
            </div>
          </div>
        </div>
        <span
          className={cn(
            "shrink-0 text-[10px] font-medium uppercase tracking-wider text-zinc-600",
            "lg:text-[11px]",
          )}
        >
          {formatDate(review.createdAt)}
        </span>
      </div>

      {/* Comment (opcional: avaliação só com estrelas não leva parágrafo) */}
      {nomeTemConteudoVisivel(review.comment) && (
        <p
          className={cn(
            "mb-4 mt-3 whitespace-pre-wrap break-words text-xs font-normal leading-relaxed text-zinc-600 md:text-sm",
            "lg:max-w-prose lg:text-sm",
          )}
        >
          {review.comment}
        </p>
      )}

      {/* Images */}
      {review.images && review.images.length > 0 && (
        <div className="scrollbar-hide mb-4 flex gap-2 overflow-x-auto pb-2">
          {review.images.map((image, index) => (
            <div
              key={index}
              className="group/img relative flex-shrink-0 overflow-hidden rounded-xl border border-zinc-100"
            >
              <LazyImage
                src={image}
                alt="Foto enviada pela cliente"
                className="size-16 object-cover transition-transform duration-300 group-hover/img:scale-105"
              />
            </div>
          ))}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-col gap-3">
        {/* Só avaliação publicada recebe voto: o banco recusa a que está em
            análise, e o botão ativo só devolvia erro. */}
        {review.status !== "pendente" &&
          (!userIdAtual || review.userId !== userIdAtual) && (
            <button
              onClick={handleHelpful}
              aria-disabled={hasMarkedHelpful || votoEmVoo}
              className={`flex min-h-11 w-fit items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider transition-all aria-disabled:cursor-default ${
                hasMarkedHelpful
                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                  : "border-secondary/20 bg-secondary/10 text-primary-legivel hover:bg-secondary/20 active:scale-95 aria-disabled:active:scale-100"
              }`}
            >
              <ThumbsUp
                className={`size-3 ${hasMarkedHelpful ? "fill-current" : ""}`}
              />
              {/* O contador vem do objeto confirmado pela releitura de
                useReviews.markHelpful — somar +1 aqui contava o clique duas
                vezes. */}
              <span>Útil ({review.helpful})</span>
            </button>
          )}

        <div role="status" className="sr-only">
          {votoLocal === "novo" && hasMarkedHelpful
            ? `Voto registrado. ${review.helpful} ${review.helpful === 1 ? "pessoa achou" : "pessoas acharam"} útil`
            : ""}
        </div>

        {review.merchantReply && (
          <div className="relative mt-1 rounded-2xl border border-zinc-100 bg-zinc-50/80 p-3.5 text-xs duration-300 animate-in slide-in-from-left-1">
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-primary" />
              <span className="text-[9px] font-black uppercase tracking-wider text-slate-800">
                Resposta da Loja
              </span>
            </div>
            <p
              className={cn(
                "whitespace-pre-wrap break-words font-medium italic leading-relaxed text-zinc-600",
                "lg:text-sm",
              )}
            >
              "{review.merchantReply}"
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
