import { Ticket } from "lucide-react";
import { SECUNDARIO } from "./apresentacao";

interface CupomNaoEncontradoProps {
  readonly onVoltar: () => void;
}

export function CupomNaoEncontrado({ onVoltar }: CupomNaoEncontradoProps) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center bg-admin-bg px-5 text-center text-white">
      <div className="flex size-16 items-center justify-center rounded-full border border-admin-border bg-white/5">
        <Ticket aria-hidden="true" className="size-8 text-zinc-300" />
      </div>
      <h2 className="mt-6 text-lg font-bold text-zinc-100">
        Cupom não encontrado
      </h2>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-zinc-400">
        Este cupom pode ter sido excluído ou o endereço está incorreto.
      </p>
      <div className="mt-5">
        <button type="button" onClick={onVoltar} className={SECUNDARIO}>
          Voltar
        </button>
      </div>
    </div>
  );
}
