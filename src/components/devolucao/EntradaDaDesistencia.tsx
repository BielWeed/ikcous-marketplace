import { LimiteDePedaco } from "@/components/ui/custom/LimiteDePedaco";
import { lazyRetentavel } from "@/utils/lazyRetentavel";
import { ChevronRight, Undo2 } from "lucide-react";
import { Suspense, useRef, useState } from "react";

const Folha = lazyRetentavel(() =>
  import("@/components/devolucao/DesistirDaCompraSheet").then((m) => ({
    default: m.DesistirDaCompraSheet,
  })),
);

export function EntradaDaDesistencia({
  origem,
  whatsappDaLoja,
  onVerMeusPedidos,
}: {
  origem: "rastreio" | "sobre" | "pedido";
  whatsappDaLoja?: string | null;
  onVerMeusPedidos?: () => void;
}) {
  const gatilho = useRef<HTMLButtonElement>(null);
  const [aberta, setAberta] = useState(false);
  const [jaAbriu, setJaAbriu] = useState(false);

  return (
    <>
      <button
        type="button"
        ref={gatilho}
        aria-haspopup="dialog"
        onClick={() => {
          setJaAbriu(true);
          setAberta(true);
        }}
        className={
          origem === "pedido"
            ? "flex min-h-11 w-full items-center gap-3 border-b border-zinc-100 px-5 py-3.5 text-left text-sm font-semibold text-zinc-900 transition-colors last:border-b-0 hover:bg-zinc-50 active:bg-zinc-100"
            : `flex min-h-11 w-full items-center gap-3 p-3 text-left font-semibold ${
                origem === "rastreio"
                  ? "rounded-[14px] border border-input"
                  : "border-t border-border"
              }`
        }
      >
        <Undo2 aria-hidden="true" className="size-5 shrink-0" />
        <span className="flex-1">
          {origem === "rastreio" && (
            <span className="block text-xs font-normal text-muted-foreground">
              Pedido feito sem conta
            </span>
          )}
          <span
            className={
              origem === "rastreio" ? "underline underline-offset-2" : undefined
            }
          >
            {origem === "sobre"
              ? "Desistir de uma compra"
              : "Quero desistir da compra"}
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
      </button>
      {jaAbriu && (
        <LimiteDePedaco
          pedacos={[Folha]}
          resetKey={aberta}
          fallback={({ tentarDeNovo }) =>
            aberta ? (
              <div role="alert" className="space-y-1 p-3 text-sm">
                <p>Não foi possível abrir o formulário agora.</p>
                <button
                  type="button"
                  className="mr-4 min-h-11 underline"
                  onClick={tentarDeNovo}
                >
                  Tentar de novo
                </button>
                <button
                  type="button"
                  className="min-h-11 underline"
                  onClick={() => setAberta(false)}
                >
                  Fechar
                </button>
              </div>
            ) : null
          }
        >
          <Suspense
            fallback={
              <p role="status" className="p-3 text-sm">
                Abrindo formulário…
              </p>
            }
          >
            <Folha
              aberto={aberta}
              onFechar={() => setAberta(false)}
              voltarFoco={() => gatilho.current?.focus()}
              whatsappDaLoja={whatsappDaLoja}
              onVerMeusPedidos={onVerMeusPedidos}
            />
          </Suspense>
        </LimiteDePedaco>
      )}
    </>
  );
}
