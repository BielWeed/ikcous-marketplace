import { AlcaDaFolha } from "@/components/admin/primitivos/AlcaDaFolha";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import * as Dialog from "@radix-ui/react-dialog";
import { HelpCircle } from "lucide-react";
import { type ReactElement, type ReactNode, useEffect } from "react";

export const FOCO_CLIENTES =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300";
// `border-solid`: o index.css zera a borda de todo `<button>` (LOTE-780).
export const BOTAO_CLIENTES = `flex min-h-11 items-center justify-center gap-2 rounded-xl border border-solid border-admin-border bg-admin-raised px-3 py-2 text-xs font-semibold text-zinc-100 hover:bg-admin-hover ${FOCO_CLIENTES}`;

/** Folha local: conserva o foco, Esc e a trava de rolagem do painel. */
export function FolhaClientes({
  aberta,
  aoMudar,
  titulo,
  gatilho,
  children,
  ajuda = false,
  aoVoltarEmCamadaSeguinte,
}: {
  readonly aberta: boolean;
  readonly aoMudar: (aberta: boolean) => void;
  readonly titulo: string;
  readonly gatilho: ReactElement;
  readonly children: ReactNode;
  readonly ajuda?: boolean;
  /** Presente enquanto a confirmação aberta a partir da folha ocupa a mesma entrada de histórico. */
  readonly aoVoltarEmCamadaSeguinte?: () => unknown;
}) {
  useEffect(() => {
    if (!aberta) return;
    document.body.classList.add("admin-modal-open");
    return () => document.body.classList.remove("admin-modal-open");
  }, [aberta]);

  // O Voltar do aparelho fecha só a folha (ou a confirmação aberta a partir
  // dela, mantendo a MESMA entrada no histórico para evitar corrida com o
  // `history.back()` assíncrono — mesmo molde de BarraDeBusca.tsx).
  useVoltarFechaAFolha(aberta || !!aoVoltarEmCamadaSeguinte, () => {
    if (aoVoltarEmCamadaSeguinte) return aoVoltarEmCamadaSeguinte();
    aoMudar(false);
    return true;
  });

  return (
    <Dialog.Root open={aberta} onOpenChange={aoMudar}>
      <Dialog.Trigger asChild>{gatilho}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/80 data-[state=closed]:duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:[animation-duration:250ms]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="clientes-folha fixed inset-x-0 bottom-0 z-[100] flex max-h-[90dvh] flex-col rounded-t-3xl border border-admin-border bg-admin-raised p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] text-zinc-100 shadow-2xl outline-none data-[state=closed]:duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=open]:[animation-duration:250ms] sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:data-[state=closed]:fade-out-0 sm:data-[state=open]:fade-in-0 sm:data-[state=closed]:zoom-out-95 sm:data-[state=open]:zoom-in-95 sm:data-[state=closed]:slide-out-to-left-1/2 sm:data-[state=closed]:slide-out-to-top-1/2 sm:data-[state=open]:slide-in-from-left-1/2 sm:data-[state=open]:slide-in-from-top-1/2"
        >
          <AlcaDaFolha aoFechar={() => aoMudar(false)} className="sm:hidden" />
          <Dialog.Title className="mb-5 flex shrink-0 items-center gap-3 text-xl font-bold">
            {ajuda && (
              <HelpCircle
                aria-hidden="true"
                className="size-10 shrink-0 rounded-xl border border-violet-300/20 bg-violet-300/10 p-2 text-violet-300"
              />
            )}
            {titulo}
          </Dialog.Title>
          {ajuda && (
            <Dialog.Close className={`${BOTAO_CLIENTES} mb-5 w-full shrink-0`}>
              Fechar
            </Dialog.Close>
          )}
          <div className="custom-scrollbar min-h-0 overflow-y-auto text-sm leading-relaxed text-zinc-300">
            {children}
          </div>
          <Dialog.Close className={`${BOTAO_CLIENTES} mt-5 w-full shrink-0`}>
            {ajuda ? "Entendi" : "Fechar"}
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
