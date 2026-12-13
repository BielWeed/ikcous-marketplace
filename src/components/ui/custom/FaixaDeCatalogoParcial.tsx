import { cn } from "@/lib/utils";
import { RotateCw } from "lucide-react";

/**
 * Lista INCOMPLETA da vitrine (02/12/2026): 1ª visita de loja com mais de 200
 * produtos, a 1ª página está na tela e uma página seguinte falhou
 * (`catalogoParcial` e `catalogoErro` no StoreContext). Sem aviso, a cliente
 * acha que a loja só tem o que está vendo. A faixa é UM botão: tocar nela
 * chama `onTentarDeNovo` (`fetchProducts`, que continua de onde parou). Fica
 * na tela durante a nova tentativa, só trocando o texto, para a página não
 * pular.
 */
export const TEXTO_DA_FAIXA_DE_CATALOGO_PARCIAL =
  "Estamos mostrando só parte da loja. Toque para tentar de novo.";

/**
 * Mesma faixa, outro caso (12/12/2026): a tela mostra o catálogo guardado no
 * aparelho e a loja não respondeu — preço e estoque podem ser de outra visita.
 */
export const TEXTO_DA_FAIXA_DE_COPIA_SEM_CONFERENCIA =
  "Preços e estoque podem estar desatualizados. Toque para tentar de novo.";

/** Linha curta sob a ordenação por preço enquanto a lista é parcial. */
export const TEXTO_DA_ORDEM_DE_CATALOGO_PARCIAL =
  "Ordenado só entre os produtos já carregados";

export function FaixaDeCatalogoParcial({
  tentando,
  onTentarDeNovo,
  className,
  texto = TEXTO_DA_FAIXA_DE_CATALOGO_PARCIAL,
  testId = "faixa-catalogo-parcial",
}: Readonly<{
  tentando: boolean;
  onTentarDeNovo: () => void;
  className?: string;
  texto?: string;
  testId?: string;
}>) {
  return (
    <div data-testid={testId} role="status" className={className}>
      <button
        type="button"
        onClick={onTentarDeNovo}
        disabled={tentando}
        aria-busy={tentando}
        className={cn(
          "flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-solid border-amber-300 bg-amber-50 px-4 py-2 text-center text-sm font-semibold text-amber-950",
          "hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70",
          "dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100 dark:hover:bg-amber-950/60",
        )}
      >
        <RotateCw
          aria-hidden="true"
          className={cn("size-4 shrink-0", tentando && "animate-spin")}
        />
        <span>{tentando ? "Tentando de novo…" : texto}</span>
      </button>
    </div>
  );
}
