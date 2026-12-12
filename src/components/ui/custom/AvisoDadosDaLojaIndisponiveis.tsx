import { RefreshCw } from "lucide-react";

/**
 * Aviso nas telas do cliente quando a leitura da configuração da loja falhou
 * sem cópia salva no aparelho (`configIndisponivel` no StoreContext): evita
 * afirmar que a loja "ainda não preencheu" ou "ainda não cadastrou" dados que
 * podem existir no servidor, oferecendo uma releitura só da configuração.
 */
export function AvisoDadosDaLojaIndisponiveis({
  onTentarDeNovo,
  semBorda = false,
}: {
  readonly onTentarDeNovo: () => void;
  readonly semBorda?: boolean;
}) {
  return (
    <div
      role="alert"
      data-aviso-dados-da-loja-indisponiveis=""
      className={
        semBorda
          ? "flex flex-wrap items-center gap-3"
          : "flex flex-wrap items-center gap-3 rounded-[18px] border border-border bg-muted/30 p-4"
      }
    >
      <p className="min-w-0 flex-1 text-sm leading-relaxed text-foreground">
        Não conseguimos carregar os dados da loja agora.
      </p>
      <button
        type="button"
        onClick={onTentarDeNovo}
        className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RefreshCw aria-hidden="true" className="size-4 shrink-0" />
        Tentar de novo
      </button>
    </div>
  );
}
