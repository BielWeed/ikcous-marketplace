import {
  type SituacaoDaSessao,
  erroDe404Terminal,
  erroIndicaSessaoVencida,
} from "@/lib/erro-de-sessao-do-pagamento";
import { supabase } from "@/lib/supabase";
import { comPrazo } from "@/utils/com-prazo";

export type { SituacaoDaSessao };

/**
 * O que o aparelho sabe, AGORA, sobre a sessão da pessoa — para decidir qual
 * frase mostrar quando uma edge function responde "não encontrado" (404) ou
 * "sem permissão" (403): sem sessão, a chamada saiu só com a chave pública da
 * loja e o servidor não tem como saber de quem é o pedido; com sessão, o
 * pedido é mesmo alheio (ou não existe).
 *
 * - `sem_sessao`: o SDK leu o armazenamento e NÃO há sessão (a renovação do
 *   token falhou e ele a descartou). Única resposta que autoriza dizer
 *   "sua sessão venceu".
 * - `com_sessao`: há sessão com token. O 404 fala do pedido, não da pessoa.
 * - `nao_sei`: o SDK lançou, demorou mais que o prazo ou devolveu algo torto.
 *   "Não sei" NUNCA vira "sua sessão venceu": a frase antiga fica como estava.
 */

/** Leitura local do SDK; o prazo só protege a tela de uma trava de leitura. */
const PRAZO_DA_LEITURA_DA_SESSAO_MS = 5_000;

/**
 * Frase de quem tentou CANCELAR um pedido pela edge com a sessão perdida.
 * Não afirma se o pedido foi cancelado: a edge responde 404 antes de olhar o
 * estado do pedido, então uma resposta perdida numa tentativa anterior, ou um
 * cancelamento feito pela loja em outro aparelho, também chega aqui (revisão
 * Opus de 02/12). Por isso manda conferir o pedido antes de tentar de novo.
 * A parte da sessão segue o molde de `AVISO_PIX_SEM_SESSAO`
 * (PagamentoOnline.tsx), a frase da verificação do PIX.
 */
export const MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR =
  "Sua sessão venceu. Entre de novo e confira o pedido antes de tentar cancelar outra vez.";

export async function situacaoDaSessao(): Promise<SituacaoDaSessao> {
  try {
    const { data } = await comPrazo(
      supabase.auth.getSession(),
      PRAZO_DA_LEITURA_DA_SESSAO_MS,
    );
    const sessao = data?.session;
    if (sessao === null) return "sem_sessao";
    if (
      sessao &&
      typeof sessao.access_token === "string" &&
      sessao.access_token !== ""
    ) {
      return "com_sessao";
    }
    return "nao_sei";
  } catch {
    return "nao_sei";
  }
}

/**
 * Regra única (assíncrona) compartilhada entre envios e consultas de
 * `criar-pagamento`: 401 já responde `true` sem ler o armazenamento; 404 com
 * `terminal: true` consulta `situacaoDaSessao()` e só devolve `true` se
 * confirmar `"sem_sessao"`. Qualquer outro erro devolve `false` sem tocar na
 * sessão.
 */
export async function erroDaEdgeESessaoVencida(
  erro: unknown,
): Promise<boolean> {
  if (erroIndicaSessaoVencida(erro)) return true;
  if (!erroDe404Terminal(erro)) return false;
  return erroIndicaSessaoVencida(erro, await situacaoDaSessao());
}
