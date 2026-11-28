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
}: {
  origem: "rastreio" | "sobre";
  whatsappDaLoja?: string | null;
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
        className={`flex min-h-11 w-full items-center gap-3 p-3 text-left font-semibold ${
          origem === "rastreio"
            ? "rounded-[14px] border border-input"
            : "border-t border-border"
        }`}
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
            {origem === "rastreio"
              ? "Quero desistir da compra"
              : "Desistir de uma compra"}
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
            />
          </Suspense>
        </LimiteDePedaco>
      )}
    </>
  );
}
