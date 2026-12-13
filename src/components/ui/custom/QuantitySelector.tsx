import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Minus, Plus } from "lucide-react";

import {
  DICA_DO_TETO_POR_PEDIDO,
  MAX_ITEM_QUANTITY,
} from "@/lib/limite-de-quantidade";

interface QuantitySelectorProps {
  quantity: number;
  maxQuantity: number;
  onChange: (quantity: number) => void;
  size?: "sm" | "md" | "folha" | "pill";
  /** Nome do produto: o grupo passa a dizer "Quantidade de X" e cada botão
   *  "Diminuir/Aumentar quantidade de X" ao leitor de tela. */
  produto?: string;
}

export function QuantitySelector({
  quantity,
  maxQuantity,
  onChange,
  size = "md",
  produto,
}: QuantitySelectorProps) {
  const reduzirMovimento = useReducedMotion();
  // sm: botao visual de 28px; o `before` invisivel de -inset-2 leva a area de
  // toque a 44px (8px por lado). Cabe sem sobrepor o vizinho: o numero entre
  // os dois botoes tem 32px (h-7 w-8), e cada area invade 8px dele.
  const buttonSize =
    size === "folha"
      ? "h-12 w-11 shrink-0"
      : size === "sm"
        ? "w-7 h-7 relative before:absolute before:-inset-2 before:content-['']"
        : size === "pill"
          ? // Teto pela tela: a pílula cabe no carrinho com a letra em 200%.
            "size-[min(2.75rem,17vw)] shrink-0"
          : "w-8 h-8 xs:w-9 xs:h-9";
  const iconSize = size === "sm" ? "w-3 h-3" : "w-3.5 h-3.5 xs:w-4 xs:h-4";
  const pillDisplaySize = quantity >= 100 ? "h-11 w-8" : "h-11 w-6";

  const handleDecrease = () => {
    if (quantity > 1) {
      onChange(quantity - 1);
    }
  };

  // O carrinho nunca guarda mais que o teto por item: o "+" para nele em vez de
  // deixar subir até o estoque e ser cortado depois, em silêncio.
  const limite = Math.min(maxQuantity, MAX_ITEM_QUANTITY);
  const travouNoTeto = quantity >= MAX_ITEM_QUANTITY && maxQuantity > limite;
  // Travou porque a quantidade JÁ É o estoque inteiro (o teto de 500 é o caso
  // acima). Sem estoque (`limite` 0) não há o que dizer: fica "Aumentar".
  const travouNoEstoque =
    !travouNoTeto &&
    limite >= 1 &&
    quantity >= limite &&
    limite === maxQuantity;
  const dicaDoMais = travouNoTeto
    ? DICA_DO_TETO_POR_PEDIDO
    : travouNoEstoque
      ? `Limite do estoque (${limite} ${limite === 1 ? "unidade" : "unidades"})`
      : "Aumentar";

  const handleIncrease = () => {
    if (quantity < limite) {
      onChange(quantity + 1);
    }
  };

  return (
    <div
      role="group"
      aria-label={produto ? `Quantidade de ${produto}` : "Quantidade"}
      className={
        size === "folha"
          ? // Largura = a dos próprios botões (116px com letra normal); fixa em px,
            // o "+" saía da caixa com a letra grande.
            "flex h-12 shrink-0 items-center rounded-[14px] bg-zinc-100"
          : size === "pill"
            ? "flex min-h-[52px] items-center rounded-full bg-muted p-1"
            : "flex items-center rounded-2xl border border-zinc-200/50 bg-zinc-100/50 p-1 backdrop-blur-sm"
      }
    >
      <button
        onClick={handleDecrease}
        aria-disabled={quantity <= 1}
        aria-label={
          produto ? `Diminuir quantidade de ${produto}` : "Diminuir quantidade"
        }
        type="button"
        title="Diminuir"
        className={`${buttonSize} flex items-center justify-center ${size === "pill" ? "rounded-full" : "rounded-xl"} ${size === "folha" ? "focus-visible:outline-2 focus-visible:outline-zinc-900" : size === "pill" ? "" : "border border-zinc-200/50 bg-white shadow-sm"} transition-all ${size === "pill" ? "hover:bg-background" : "hover:bg-zinc-50"} active:scale-90 aria-disabled:cursor-not-allowed aria-disabled:opacity-30`}
      >
        <Minus
          className={`${iconSize} ${size === "pill" ? "text-foreground" : "text-zinc-600"}`}
        />
      </button>

      {/* Laudo de acessibilidade 03/09, achado 6: o número animado troca de
          elemento a cada mudança (`key={quantity}`) e o leitor de tela nunca
          era avisado — apertar "+" não dizia nada. A região live fica no
          container PERSISTENTE (fora da animação) para o anúncio ser confiável,
          sem tocar no visual. */}
      <div
        aria-live="polite"
        className={`relative flex items-center justify-center overflow-hidden ${size === "folha" ? "h-12 w-7" : size === "pill" ? pillDisplaySize : size === "sm" ? "h-7 w-8" : "h-8 w-10 xs:h-9 xs:w-12"}`}
      >
        {size === "folha" || reduzirMovimento ? (
          <span
            className={
              size === "folha"
                ? "text-sm font-bold text-zinc-900"
                : `text-sm font-black ${size === "pill" ? "text-foreground" : "text-zinc-800"}`
            }
          >
            {quantity}
          </span>
        ) : (
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={quantity}
              initial={{ y: 8, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -8, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 22 }}
              className={`absolute text-sm font-black ${size === "pill" ? "text-foreground" : "text-zinc-800"}`}
            >
              {quantity}
            </motion.span>
          </AnimatePresence>
        )}
      </div>

      <button
        onClick={handleIncrease}
        aria-disabled={quantity >= limite}
        aria-label={
          produto ? `Aumentar quantidade de ${produto}` : "Aumentar quantidade"
        }
        type="button"
        title={dicaDoMais}
        className={`${buttonSize} flex items-center justify-center ${size === "pill" ? "rounded-full" : "rounded-xl"} ${size === "folha" ? "focus-visible:outline-2 focus-visible:outline-zinc-900" : size === "pill" ? "" : "border border-zinc-200/50 bg-white shadow-sm"} transition-all ${size === "pill" ? "hover:bg-background" : "hover:bg-zinc-50"} active:scale-90 aria-disabled:cursor-not-allowed aria-disabled:opacity-30`}
      >
        <Plus
          className={`${iconSize} ${size === "pill" ? "text-foreground" : "text-zinc-600"}`}
        />
      </button>
    </div>
  );
}
