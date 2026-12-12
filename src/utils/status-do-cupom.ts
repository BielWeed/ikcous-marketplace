/**
 * O que a tela de Cupons (AdminCouponsView) AFIRMA sobre um cupom vencido.
 *
 * POR QUE ISTO ERA UM DEFEITO
 *   Auditoria do painel do lojista, lote 1 ("as duas promessas falsas"). A
 *   tela promete, por escrito, que "após esse prazo, o cupom é desativado
 *   automaticamente pelo sistema". Um cupom com `valid_until` no passado
 *   continuava com o selo verde "Ativo" e continuava contado no indicador
 *   "Cupons Ativos" — mesmo o servidor já recusando esse cupom, tanto na
 *   validação (`validate_coupon_secure_v2`) quanto no fechamento do pedido.
 *   O defeito era só o rótulo e a contagem, nunca o comportamento.
 *
 * A REGRA
 *   `active` é a chavinha — o desligamento MANUAL, decidido por quem opera a
 *   loja. Vencimento é derivado da data, nunca gravado como um terceiro
 *   estado no banco. As duas coisas podem discordar (cupom desligado na
 *   chavinha E vencido), e quando isso acontece a intenção declarada da
 *   chavinha ganha: o rótulo é "Inativo", não "Expirado".
 *
 *   O corte de vencimento espelha o que os RPCs de checkout já aplicam
 *   (`supabase/migrations/20260821000200_cupom_sem_limite_e_ilimitado.sql`,
 *   `... AND (valid_until IS NULL OR valid_until > now())`): um cupom deixa
 *   de valer no instante exato de `valid_until`, não um segundo depois.
 *
 * O QUE ESTA FUNÇÃO NÃO FAZ
 *   Não decide o texto do selo sozinha nem estiliza nada — só classifica.
 *   O componente é quem liga o rótulo à cor e ao ícone.
 */

/** O que já chegou do banco sobre um cupom — só os campos que decidem o
 * rótulo importam aqui. */
export interface CupomParaStatus {
  active: boolean;
  validUntil?: string | null;
  /** Teto de usos. Ausente, nulo ou 0 = sem limite (como no checkout). */
  usageLimit?: number | null;
  usageCount?: number | null;
  /** Valor do desconto. Quando informado e <= 0 ou não numérico, o checkout
   * recusa o cupom e ele não pode aparecer como "Ativo". */
  value?: number | null;
}

export type RotuloDeCupom = "Ativo" | "Inativo" | "Expirado" | "Esgotado";

/**
 * O banco histórico ainda aceita `value <= 0`, mas o formulário e o checkout
 * recusam qualquer valor que não seja número finito positivo.
 */
export function cupomTemValorInvalido(valor: unknown): boolean {
  const numero =
    typeof valor === "string" && valor.trim() !== "" ? Number(valor) : valor;
  return typeof numero !== "number" || !Number.isFinite(numero) || numero <= 0;
}

/**
 * Um cupom sem `validUntil` nunca expira. Com `validUntil`, expira no
 * instante em que essa data chega — `<=`, não `<`, para casar com o
 * `> now()` que os RPCs de checkout exigem para aceitar o cupom.
 */
export function cupomEstaExpirado(
  validUntil: string | null | undefined,
  agora: Date = new Date(),
): boolean {
  if (!validUntil) return false;
  const prazo = new Date(validUntil).getTime();
  if (Number.isNaN(prazo)) return false;
  return prazo <= agora.getTime();
}

/**
 * Um cupom com teto de usos esgota quando os usos chegam ao teto. Sem teto
 * (ausente, nulo ou 0) nunca esgota — a mesma regra do checkout
 * (`usage_limit IS NOT NULL AND usage_limit > 0 AND usage_count >= usage_limit`,
 * `supabase/migrations/20261203000000_cupons_desligados_nao_dao_desconto.sql`):
 * o servidor já recusa o cupom nesse ponto ("Cupom atingiu o limite de uso").
 */
export function cupomEstaEsgotado(
  usageLimit: number | null | undefined,
  usageCount: number | null | undefined,
): boolean {
  if (usageLimit == null || !(usageLimit > 0)) return false;
  return (usageCount ?? 0) >= usageLimit;
}

/**
 * O rótulo que a tela mostra. A chavinha manual (`active`) vence qualquer
 * outra leitura: um cupom desligado é "Inativo" mesmo se também estiver
 * vencido ou esgotado. Um cupom LIGADO e vencido vira "Expirado" (a data é a
 * primeira checagem do servidor); LIGADO, no prazo e com os usos no teto vira
 * "Esgotado"; LIGADO, no prazo e dentro do teto mas com valor <= 0 ou não
 * numérico (cupom legado recusado pelo checkout) vira "Inativo".
 */
export function rotuloDoCupom(
  cupom: CupomParaStatus,
  agora: Date = new Date(),
): RotuloDeCupom {
  if (!cupom.active) return "Inativo";
  if (cupomEstaExpirado(cupom.validUntil, agora)) return "Expirado";
  if (cupomEstaEsgotado(cupom.usageLimit, cupom.usageCount)) return "Esgotado";
  if ("value" in cupom && cupomTemValorInvalido(cupom.value)) return "Inativo";
  return "Ativo";
}
