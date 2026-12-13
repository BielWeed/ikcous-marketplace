import { FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS } from "@/lib/loja-se-preparando";
import { medirRodapeCliente } from "@/lib/medir-rodape-cliente";
import { cn, formatCurrency } from "@/lib/utils";
import type { View } from "@/types";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";

interface CartFooterSummaryProps {
  cartCount: number;
  /** `null` = frete indefinido (cotação real ainda não escolhida): a barra
   *  diz "entra depois" em vez de um valor chutado (laudo caça-bugs 30/08). */
  shipping: number | null;
  /** Retirada na loja escolhida: o rodapé diz "Retirada na loja" em vez de
   *  "GRÁTIS" (a retirada chega a R$ 0 por natureza, não é frete grátis). */
  retiradaNaLoja?: boolean;
  /** Valor das peças: é o que aparece, rotulado "Subtotal", enquanto o total
   *  não fecha. */
  subtotal: number;
  /** `null` = total ainda não fecha (frete sem valor): o rodapé mostra o
   *  subtotal no lugar, na MESMA linha — a altura da barra não muda quando o
   *  frete fica pronto. Nunca chamar o subtotal de "Total". */
  total: number | null;
  conferindoCarrinho?: boolean;
  lojaSePreparando?: boolean;
  onNavigate: (view: View) => void;
}

const ROTULO_DA_CONFERENCIA = "Conferindo preços e estoque…";

export function CartFooterSummary({
  cartCount,
  shipping,
  retiradaNaLoja = false,
  subtotal,
  total,
  conferindoCarrinho = false,
  lojaSePreparando = false,
  onNavigate,
}: CartFooterSummaryProps) {
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const idAvisoLojaSePreparando = useId();
  const conferindo = !lojaSePreparando && conferindoCarrinho;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;

    let rafId: number;
    const handleResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const activeEl = document.activeElement;
        const isInputActive =
          activeEl &&
          ((activeEl.tagName === "INPUT" &&
            ![
              "button",
              "submit",
              "checkbox",
              "radio",
              "file",
              "image",
              "range",
              "hidden",
              "reset",
            ].includes(activeEl.getAttribute("type") || "")) ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.getAttribute("contenteditable") === "true");
        const keyboardActive =
          isInputActive && viewport.height < window.innerHeight * 0.85;
        setIsKeyboardOpen(!!keyboardActive);
      });
    };

    viewport.addEventListener("resize", handleResize);
    return () => {
      cancelAnimationFrame(rafId);
      viewport.removeEventListener("resize", handleResize);
    };
  }, []);

  if (typeof document === "undefined" || !document.body || isKeyboardOpen)
    return null;

  return createPortal(
    <div
      ref={medirRodapeCliente}
      className="bottom-docked-navigation fixed inset-x-0 z-[110] md:left-1/2 md:right-auto md:w-full md:max-w-md md:-translate-x-1/2 lg:hidden"
    >
      <motion.div
        initial={{ y: "100%", opacity: 0.5 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: "100%", opacity: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="w-full border-t border-border bg-background/95 backdrop-blur-md md:rounded-b-none md:rounded-t-[18px] md:border-x md:border-b-0 md:border-t md:border-border"
      >
        <div className="mx-auto flex max-w-screen-xl flex-wrap items-center justify-between gap-x-4 gap-y-3 p-4 min-[380px]:px-5">
          {/* Visual context */}
          <div className="cart-summary-context hidden w-full items-baseline justify-between gap-2 md:flex">
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
              Seu Carrinho
            </span>
            <span className="text-[13px] font-semibold text-foreground">
              {cartCount} it{cartCount > 1 ? "ens" : "em"} selecionado
              {cartCount > 1 ? "s" : ""}
            </span>
          </div>

          {/* Total & Frete */}
          <div className="flex min-w-0 flex-col">
            <span className="font-mono text-[11px] uppercase leading-none tracking-[0.12em] text-muted-foreground">
              {total === null ? "Subtotal" : "Total"}
            </span>
            {/* Região viva SÓ no valor: o leitor de tela lê o total novo
                inteiro quando a quantidade muda, sem repetir o rótulo nem o
                frete. `role="status"` já é aria-live="polite". */}
            <p
              role="status"
              aria-atomic="true"
              className="mt-1.5 text-2xl font-bold leading-none tracking-tight text-foreground"
            >
              {total === null ? (
                <>
                  {/* A região viva lê só o valor: sem isto o leitor de tela
                      ouviria o subtotal como se fosse o total. */}
                  <span className="sr-only">Subtotal sem o frete: </span>
                  {formatCurrency(subtotal)}
                </>
              ) : (
                formatCurrency(total)
              )}
            </p>
            <p
              className={cn(
                "mt-1.5 flex items-center gap-1.5 text-[13px] font-medium leading-none",
                shipping === 0 && !retiradaNaLoja
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-muted-foreground",
              )}
            >
              {shipping === 0 && !retiradaNaLoja && (
                <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
              )}
              <span>Frete</span>{" "}
              <span
                className={
                  shipping === 0 && !retiradaNaLoja
                    ? "lowercase"
                    : "font-semibold"
                }
              >
                {retiradaNaLoja
                  ? "Retirada na loja"
                  : shipping === 0
                    ? "GRÁTIS"
                    : shipping === null
                      ? "entra depois"
                      : formatCurrency(shipping)}
              </span>
            </p>
          </div>

          {/* O total tem um anúncio próprio; a conferência é anunciada fora do botão ocupado. */}
          <span aria-live="polite" className="sr-only">
            {conferindo ? ROTULO_DA_CONFERENCIA : null}
          </span>
          {/* Main Action */}
          <button
            type="button"
            disabled={lojaSePreparando}
            aria-describedby={
              lojaSePreparando ? idAvisoLojaSePreparando : undefined
            }
            aria-busy={conferindo || undefined}
            onClick={() => {
              if (lojaSePreparando) return;
              onNavigate("checkout");
            }}
            className="flex h-[52px] min-w-0 flex-1 basis-[184px] items-center justify-center gap-3 rounded-2xl bg-foreground px-5 text-[15px] font-semibold text-background transition-colors hover:bg-foreground/90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {conferindo ? (
              <span className="leading-tight">{ROTULO_DA_CONFERENCIA}</span>
            ) : (
              <>
                Finalizar compra
                <ArrowRight className="size-5 shrink-0" />
              </>
            )}
          </button>
          {lojaSePreparando && (
            <p
              id={idAvisoLojaSePreparando}
              className="w-full text-[13px] leading-snug text-muted-foreground"
            >
              {FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS}
            </p>
          )}
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}
