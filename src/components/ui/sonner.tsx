import { ALTURA_DO_CABECALHO_DO_COMPUTADOR } from "@/components/desktop/medidas";
import {
  CLASSES_DO_BOTAO_CANCELAR_DO_AVISO,
  COR_DO_SELO_DO_AVISO,
  SELO_DO_AVISO,
} from "@/components/ui/classes-do-aviso";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const RECUO_ABAIXO_DO_CABECALHO = "calc(var(--safe-area-top, 0px) + 64px)";

const selo = (cor: string, Icone: typeof InfoIcon) => (
  <span className={`${SELO_DO_AVISO} ${cor}`}>
    <Icone className="size-4.5" />
  </span>
);

const Toaster = ({ position, ...props }: ToasterProps) => {
  const computador = useTelaDeComputador();

  return (
    <Sonner
      theme="system"
      className="toaster group"
      position={position || "top-center"}
      duration={4500}
      offset={{
        top: computador
          ? ALTURA_DO_CABECALHO_DO_COMPUTADOR + 16
          : RECUO_ABAIXO_DO_CABECALHO,
      }}
      // Sonner 2 ignora o `--offset` do style abaixo: até 600 px de largura vale
      // `mobileOffset` (padrão 16 px) e acima disso `offset` (padrão 24 px).
      // Sem os dois, o aviso nascia em cima do cabeçalho (painel no celular,
      // busca da loja no tablet).
      mobileOffset={{ top: RECUO_ABAIXO_DO_CABECALHO }}
      icons={{
        success: selo(COR_DO_SELO_DO_AVISO.success, CircleCheckIcon),
        info: selo(COR_DO_SELO_DO_AVISO.info, InfoIcon),
        warning: selo(COR_DO_SELO_DO_AVISO.warning, TriangleAlertIcon),
        error: selo(COR_DO_SELO_DO_AVISO.error, OctagonXIcon),
        loading: (
          <span className={`${SELO_DO_AVISO} bg-muted text-muted-foreground`}>
            <Loader2Icon className="size-4.5 animate-spin" />
          </span>
        ),
      }}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:!gap-2.5 group-[.toaster]:!p-2.5 group-[.toaster]:!pr-4 group-[.toaster]:text-[13px] group-[.toaster]:font-semibold",
          icon: "!m-0 !size-9",
          title: "leading-snug",
          description:
            "group-[.toast]:!text-muted-foreground text-xs font-normal",
          actionButton:
            "group-[.toast]:!bg-primary group-[.toast]:!text-primary-foreground min-h-11 !rounded-xl !px-3 text-xs font-bold ring-1 ring-black/10 dark:ring-white/25",
          cancelButton: CLASSES_DO_BOTAO_CANCELAR_DO_AVISO,
        },
      }}
      style={
        {
          "--offset": "calc(var(--safe-area-top, 0px) + 64px)",
          "--normal-bg": "hsl(var(--card))",
          "--normal-text": "hsl(var(--card-foreground))",
          "--normal-border": "hsl(var(--border))",
          "--border-radius": "1rem",
          "--toast-svg-margin-start": "0px",
          "--toast-svg-margin-end": "0px",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
