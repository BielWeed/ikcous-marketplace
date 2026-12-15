import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useAvisarQueFechou } from "@/hooks/useCarenciaDeToque";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { ehEscapeSintetico } from "@/lib/escape-sintetico";
import { cn } from "@/lib/utils";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { HelpCircle, type LucideIcon, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";

/**
 * Folha do painel: diálogo acessível do admin (painel simples, B5).
 *
 * Fica SOBRE o Radix Dialog (já no bundle) e de propósito NÃO importa
 * `ui/dialog.tsx` nem `ui/sheet.tsx`: os dois são compartilhados com a loja e
 * o "Close" sr-only deles é contrato de teste. Aqui o botão de fechar tem o
 * nome "Fechar" de verdade.
 *
 * O que o Radix entrega de graça e antes faltava: `role="dialog"` nomeado
 * pelo título (`aria-labelledby`), Esc fecha, foco preso dentro da folha e
 * devolvido a quem abriu.
 *
 * No celular a folha sobe de baixo (cantos de cima redondos); a partir de
 * `sm` vira cartão centralizado. Controlada: quem decide `aberta` é o pai.
 *
 * Enquanto aberta, mantém `admin-modal-open` no body — o CSS usa a classe
 * para travar a rolagem dos contêineres do painel (`index.css`).
 */
export function FolhaDoPainel({
  aberta,
  onFechar,
  titulo,
  icone: Icone = HelpCircle,
  rodape,
  descricao,
  variante = "padrao",
  fecharDesabilitado = false,
  ignorarEscapeSintetico = false,
  sobreposicao,
  className,
  children,
}: {
  readonly aberta: boolean;
  readonly onFechar: () => void;
  readonly titulo: string;
  readonly icone?: LucideIcon;
  /** Faixa fixa embaixo da folha (botões de ação). */
  readonly rodape?: ReactNode;
  readonly descricao?: ReactNode;
  readonly variante?: "padrao" | "escolha";
  /** Bloqueia fechar pelo X, Esc ou toque fora (ex.: gravação em andamento). */
  readonly fecharDesabilitado?: boolean;
  /** Ignora o Escape sintético disparado pelo AdminLayout em transições. */
  readonly ignorarEscapeSintetico?: boolean;
  /** Camada interna acima da folha (ex.: pergunta de descarte); o fundo vira `inert`. */
  readonly sobreposicao?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const escolha = variante === "escolha";
  useAvisarQueFechou(aberta);
  const origemRef = useRef<HTMLElement | null>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const telaDeComputador = useTelaDeComputador();
  const { altura: teclado, alturaVisivel } = useAlturaDoTeclado();
  const comTeclado = !telaDeComputador && teclado > 0;
  useEffect(() => {
    if (
      !aberta ||
      (escolha && document.body.classList.contains("admin-modal-open"))
    )
      return;
    document.body.classList.add("admin-modal-open");
    return () => {
      document.body.classList.remove("admin-modal-open");
    };
  }, [aberta, escolha]);
  useEffect(() => {
    if (!aberta || telaDeComputador) return;
    let timer: number | undefined;
    const aoFocar = (evento: FocusEvent) => {
      const alvo = evento.target;
      if (!(alvo instanceof HTMLElement)) return;
      if (alvo.tagName !== "INPUT" && alvo.tagName !== "TEXTAREA") return;
      if (!alvo.closest("[data-folha-do-painel]")) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => alvo.scrollIntoView?.({ block: "nearest" }),
        150,
      );
    };
    document.addEventListener("focusin", aoFocar);
    return () => {
      document.removeEventListener("focusin", aoFocar);
      window.clearTimeout(timer);
    };
  }, [aberta, telaDeComputador]);
  useEffect(() => {
    if (!aberta || !comTeclado) return;
    const ativo = document.activeElement;
    if (!(ativo instanceof HTMLElement)) return;
    if (ativo.tagName !== "INPUT" && ativo.tagName !== "TEXTAREA") return;
    if (!ativo.closest("[data-folha-do-painel]")) return;
    ativo.scrollIntoView?.({ block: "nearest" });
  }, [aberta, comTeclado, teclado]);

  return (
    <DialogPrimitive.Root
      open={aberta}
      onOpenChange={(abrir) => {
        if (!abrir && !fecharDesabilitado) onFechar();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-slot={escolha ? "dialog-overlay" : undefined}
          className={cn(
            "fixed inset-0 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
            escolha
              ? "z-[130] bg-black/50"
              : "z-[100] bg-black/80 backdrop-blur-md",
          )}
        />
        <DialogPrimitive.Content
          onEscapeKeyDown={(evento) => {
            if (
              fecharDesabilitado ||
              (ignorarEscapeSintetico && ehEscapeSintetico(evento))
            ) {
              evento.preventDefault();
            }
          }}
          onPointerDownOutside={(evento) => {
            if (fecharDesabilitado) evento.preventDefault();
          }}
          onInteractOutside={(evento) => {
            if (fecharDesabilitado) evento.preventDefault();
          }}
          onOpenAutoFocus={(evento) => {
            origemRef.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            if (escolha) {
              evento.preventDefault();
              tituloRef.current?.focus();
            }
          }}
          onCloseAutoFocus={(evento) => {
            if (!origemRef.current?.isConnected) return;
            evento.preventDefault();
            origemRef.current.focus();
          }}
          data-folha-do-painel=""
          {...(descricao == null ? { "aria-describedby": undefined } : {})}
          style={
            comTeclado
              ? ({
                  "--teclado-da-folha": `${teclado}px`,
                  "--altura-da-folha": `calc(${alturaVisivel}px - 1rem)`,
                } as CSSProperties)
              : undefined
          }
          className={cn(
            "fixed inset-x-0 bottom-[var(--teclado-da-folha,0px)] flex max-h-[min(88dvh,var(--altura-da-folha,88dvh))] w-full flex-col overflow-hidden rounded-t-2xl border border-admin-border-strong bg-admin-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] text-left text-sm text-zinc-300 shadow-2xl outline-none",
            escolha ? "z-[130]" : "z-[100]",
            "data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
            comTeclado
              ? "lg:inset-auto lg:left-1/2 lg:top-1/2 lg:max-h-[85vh] lg:max-w-2xl lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-2xl lg:p-8 lg:pb-8 lg:data-[state=closed]:slide-out-to-bottom-0 lg:data-[state=open]:slide-in-from-bottom-0 lg:data-[state=closed]:zoom-out-95 lg:data-[state=open]:zoom-in-95"
              : "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:max-h-[85vh] sm:max-w-2xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:p-8 sm:pb-8 sm:data-[state=closed]:slide-out-to-bottom-0 sm:data-[state=open]:slide-in-from-bottom-0 sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95",
            className,
          )}
        >
          <div
            className={cn(
              "flex min-h-0 flex-auto flex-col",
              comTeclado && "overflow-y-auto",
            )}
          >
            {escolha ? (
              <>
                <div
                  aria-hidden="true"
                  className="mx-auto mb-4 h-1 w-10 shrink-0 rounded-full bg-zinc-600 sm:hidden"
                />
                <DialogPrimitive.Title
                  ref={tituloRef}
                  tabIndex={-1}
                  inert={!!sobreposicao}
                  className="text-xl font-bold leading-[26px] text-white outline-none"
                >
                  {titulo}
                </DialogPrimitive.Title>
              </>
            ) : (
              <div
                inert={!!sobreposicao}
                className="mb-4 flex shrink-0 items-center justify-between gap-3 border-b border-admin-border pb-4"
              >
                <DialogPrimitive.Title className="flex min-w-0 items-center gap-2 text-sm font-black uppercase tracking-[0.2em] text-admin-gold">
                  <Icone aria-hidden="true" className="size-5 shrink-0" />
                  <span className="min-w-0">{titulo}</span>
                </DialogPrimitive.Title>
                <DialogPrimitive.Close
                  aria-label="Fechar"
                  disabled={fecharDesabilitado}
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-solid border-admin-border-strong bg-admin-raised text-zinc-400 transition-colors hover:bg-admin-hover hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-gold disabled:pointer-events-none disabled:opacity-40"
                >
                  <X aria-hidden="true" className="size-5" />
                </DialogPrimitive.Close>
              </div>
            )}

            <div
              inert={!!sobreposicao}
              className={cn(
                "custom-scrollbar text-zinc-300",
                comTeclado
                  ? "flex-none overflow-visible"
                  : "min-h-0 flex-1 overflow-y-auto",
                escolha ? "mt-2 space-y-4" : "space-y-6 pb-6 pr-1 text-sm",
              )}
            >
              {descricao != null && (
                <DialogPrimitive.Description className="text-[15px] leading-[22px]">
                  {descricao}
                </DialogPrimitive.Description>
              )}
              {children}
            </div>

            {rodape != null && (
              <div
                inert={!!sobreposicao}
                className="flex shrink-0 justify-end border-t border-admin-border pt-4"
              >
                {rodape}
              </div>
            )}
          </div>
          {sobreposicao}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
