import { usePushNotifications } from "@/hooks/usePushNotifications";
import type { View } from "@/types";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";

interface GuardaDosAvisosDoAparelhoProps {
  readonly currentView?: View;
}

/**
 * Montado no AdminLayout: mantém os avisos de pedido novo vivos em QUALQUER
 * tela do painel, não só no Início.
 *
 * Cuida dos efeitos sem toque do hook de push:
 *  - religar sozinho depois que a atualização obrigatória ou a recuperação de
 *    chunk desregistra o service worker (ou se a linha sumir no banco);
 *  - gravar a inscrição que o navegador trocou por conta própria.
 *
 * As regras são as do hook: só com conta, permissão já "granted" e o marcador
 * de que ESTA conta ligou os avisos neste aparelho; nunca pede permissão ao
 * navegador sozinho; nunca religa quem desligou de propósito.
 *
 * Quando a lojista tinha os avisos ligados neste aparelho mas ele ficou mudo
 * (religar automático falhou ou permissão foi removida/bloqueada), mostra uma
 * faixa discreta no painel (exceto no PDV em curso) para que ela nunca fique
 * sem avisos em silêncio fora da aba Início.
 */
export function GuardaDosAvisosDoAparelho({
  currentView,
}: GuardaDosAvisosDoAparelhoProps = {}) {
  const {
    subscription,
    isSupported,
    permission,
    sondado,
    religarFalhou,
    avisosEsperados,
    subscribe,
  } = usePushNotifications();
  const [religando, setReligando] = useState(false);

  const precisaAvisar =
    currentView !== "admin-pdv" &&
    sondado &&
    avisosEsperados &&
    (subscription === null || permission !== "granted") &&
    (religarFalhou || (isSupported && permission !== "granted"));

  if (!precisaAvisar) return null;

  const bloqueado = permission === "denied";

  const aoReligar = async () => {
    if (religando) return;
    setReligando(true);
    try {
      await subscribe();
    } catch {
      // O hook já informa o motivo no toast.
    } finally {
      setReligando(false);
    }
  };

  return (
    <div
      role="status"
      data-aviso-push-parou=""
      className="mx-5 my-2 flex shrink-0 flex-wrap items-center gap-3 rounded-2xl border border-rose-300/20 bg-[#2B151D] p-3 text-xs text-[#F5C1CC] lg:mx-auto lg:w-[calc(100%-2.5rem)] lg:max-w-[77.5rem]"
    >
      <TriangleAlert
        aria-hidden="true"
        className="size-5 shrink-0 text-[#FFA1B0]"
      />
      <div className="min-w-0 flex-1 basis-32">
        <p className="font-semibold">
          {bloqueado
            ? "Avisos de pedido bloqueados neste aparelho"
            : "Este aparelho parou de receber avisos de pedido"}
        </p>
        <p className="mt-1">
          {bloqueado
            ? "Libere as notificações nas configurações do navegador ou do aparelho para voltar a receber pedidos."
            : "Não foi possível religar automaticamente. Toque para ativar de novo."}
        </p>
      </div>
      {!bloqueado && (
        <button
          type="button"
          disabled={religando}
          onClick={() => void aoReligar()}
          className="min-h-11 rounded-xl border border-solid border-admin-border-strong bg-admin-raised px-4 font-semibold text-zinc-50 disabled:opacity-60"
        >
          {religando ? "Religando..." : "Religar avisos"}
        </button>
      )}
    </div>
  );
}
