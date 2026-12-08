// O visual dos avisos do topo num lugar só: o cartão do celular (Header) e o do
// computador, do tablet e do painel (`sonner.tsx`) são o MESMO desenho. A cor
// de "deu certo" e "informação" é a da loja (`--primary`; no painel, a do
// tema); erro e alerta seguem vermelho e amarelo em qualquer loja.

export const SELO_DO_AVISO =
  "flex size-9 shrink-0 items-center justify-center rounded-xl";

const SELO_DA_LOJA =
  "bg-primary text-primary-foreground ring-1 ring-black/10 dark:ring-white/25";

export const COR_DO_SELO_DO_AVISO = {
  success: SELO_DA_LOJA,
  info: SELO_DA_LOJA,
  warning:
    "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  error: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300",
} as const;

export const CARTAO_DO_AVISO =
  "rounded-2xl border border-solid border-border bg-card text-card-foreground shadow-2xl";

// As classes do botão "cancelar" dos avisos (Sonner): o `Toaster` do app
// (`sonner.tsx`) as aplica ao `cancel` comum, e o aviso de rascunho que desenha
// o próprio botão (`cancel` em JSX, para o "Descartar" funcionar num aviso que
// não fecha por gesto) usa as mesmas.
export const CLASSES_DO_BOTAO_CANCELAR_DO_AVISO =
  "group-[.toast]:bg-muted group-[.toast]:text-foreground font-medium text-xs rounded-xl px-3 py-1.5";
