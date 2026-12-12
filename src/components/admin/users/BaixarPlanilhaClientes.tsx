import { useAuth } from "@/hooks/useAuth";
import { Download, LoaderCircle } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

export function BaixarPlanilhaClientes({
  offline,
}: {
  readonly offline: boolean;
}) {
  const { user, isAdmin, contaAindaTemAcessoAdmin } = useAuth();
  const conta = isAdmin ? user?.id : undefined;
  const [gerando, setGerando] = useState(false);
  const emVoo = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      emVoo.current?.abort();
    },
    [conta],
  );

  async function baixar() {
    if (!conta || offline || emVoo.current) return;
    const controle = new AbortController();
    emVoo.current = controle;
    const podeContinuar = () =>
      !controle.signal.aborted && contaAindaTemAcessoAdmin(conta);

    setGerando(true);
    try {
      const { exportarClientesPlanilha } = await import(
        "@/lib/exportar-clientes-planilha"
      );
      if (!podeContinuar()) return;
      const formato = await exportarClientesPlanilha({
        conta,
        sinal: controle.signal,
        podeContinuar,
      });
      if (!podeContinuar()) return;
      if (formato === "vazio")
        toast.warning("Nenhum cliente cadastrado para exportar.");
      else
        toast.success(
          "Planilha gerada com todos os clientes (sem o filtro da tela). Confira os downloads do seu aparelho.",
        );
    } catch {
      if (podeContinuar())
        toast.error("Não foi possível baixar a planilha. Tente novamente.");
    } finally {
      emVoo.current = null;
      setGerando(false);
    }
  }

  if (!conta) return null;
  const carregando = gerando;
  const Icone = carregando ? LoaderCircle : Download;
  return (
    <button
      type="button"
      aria-label={
        carregando
          ? "Gerando planilha"
          : "Baixar planilha com todos os clientes (sem o filtro da tela)"
      }
      aria-busy={carregando}
      title={
        offline
          ? "Conecte-se para baixar a planilha de clientes"
          : "Baixar planilha com todos os clientes da lista, sem filtros"
      }
      disabled={offline || carregando}
      onClick={() => void baixar()}
      className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-2xl border border-solid border-admin-border bg-admin-raised px-2.5 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold disabled:opacity-50"
    >
      <Icone
        aria-hidden="true"
        className={carregando ? "size-5 animate-spin" : "size-5"}
      />
      <span className="hidden sm:inline">
        {carregando ? "Gerando…" : "Baixar planilha"}
      </span>
    </button>
  );
}
