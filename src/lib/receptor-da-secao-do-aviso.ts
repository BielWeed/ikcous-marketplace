/**
 * Lado do APP do toque num aviso do celular que aponta para uma seção de
 * Ajustes (`/admin-settings?id=email`) com Ajustes já aberto. O Service Worker
 * não navega a janela (recarregar apagaria a chave ou a senha digitada): foca e
 * manda `TIPO_ABRIR_SECAO_DOS_AJUSTES`; a tela abre a seção por dentro, sem
 * trocar de endereço. Mensagem desconhecida é ignorada.
 */
import { TIPO_ABRIR_SECAO_DOS_AJUSTES } from "./alvo-do-aviso";

/** Devolve a função que remove o ouvinte. */
export function instalarReceptorDaSecaoDoAviso(
  abrirSecao: (secao: string) => void,
): () => void {
  const servico =
    typeof navigator === "undefined" ? undefined : navigator.serviceWorker;
  if (!servico) return () => {};

  const aoReceber = (event: MessageEvent) => {
    const { tipo, secao } = (event.data ?? {}) as {
      tipo?: unknown;
      secao?: unknown;
    };
    if (tipo !== TIPO_ABRIR_SECAO_DOS_AJUSTES) return;
    if (typeof secao === "string") abrirSecao(secao);
  };

  servico.addEventListener("message", aoReceber as EventListener);
  return () =>
    servico.removeEventListener("message", aoReceber as EventListener);
}
