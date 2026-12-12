/**
 * Leitura local da sessão usada para decidir se um 404 terminal da edge
 * `criar-pagamento` é pedido alheio/inexistente ou a janela em que a renovação
 * do login falhou e a chamada saiu só com a chave pública.
 *
 * - `sem_sessao`: o SDK leu o armazenamento e NÃO há sessão (a renovação do
 *   token falhou e ele a descartou). Única resposta que autoriza dizer
 *   "sua sessão venceu".
 * - `com_sessao`: há sessão com token. O 404 fala do pedido, não da pessoa.
 * - `nao_sei`: o SDK lançou, demorou mais que o prazo ou devolveu algo torto.
 *   "Não sei" NUNCA vira "sua sessão venceu": a frase antiga fica como estava.
 */
export type SituacaoDaSessao = "sem_sessao" | "com_sessao" | "nao_sei";

/**
 * 404 com `terminal: true` literal vindo de `criar-pagamento`. É o único
 * status terminal em que a edge confunde sessão perdida (chamada só com a
 * chave pública) com pedido alheio ou inexistente.
 */
export function erroDe404Terminal(erro: unknown): boolean {
  const e = erro as { httpStatus?: unknown; terminal?: unknown } | null;
  return e?.httpStatus === 404 && e?.terminal === true;
}

/**
 * Regra pura (síncrona) compartilhada entre envios e consultas de
 * `criar-pagamento`:
 * - 401 é sempre sessão (o gateway barra antes de a função rodar);
 * - 404 com `terminal: true` só é sessão quando a leitura local CONFIRMOU
 *   `"sem_sessao"` (`"com_sessao"`, `"nao_sei"` e ausente ficam como estavam).
 */
export function erroIndicaSessaoVencida(
  erro: unknown,
  sessao?: SituacaoDaSessao,
): boolean {
  const e = erro as { httpStatus?: unknown; terminal?: unknown } | null;
  if (e?.httpStatus === 401) return true;
  return erroDe404Terminal(erro) && sessao === "sem_sessao";
}
