// @ts-nocheck
// ============================================================================
// Varredura do Mercado Pago — "o que o MP recebeu e o app não conhece" (02/12/2026)
//
// O DEFEITO: quando o banco volta de uma cópia de segurança, a venda paga depois da cópia some. O MP já
// recebeu "ok" do webhook e não reenvia; a conferência de 10 em 10 minutos só olha pedidos que EXISTEM; a
// lojista descobre pela cliente. Esta peça pergunta ao MP, uma vez por hora, as cobranças aprovadas dos
// últimos 3 dias e cruza com os pedidos do banco.
//
// O QUE ELA NUNCA FAZ: confirmar, recriar, cancelar ou devolver pedido, e marcar etapa da rodada como falha.
// Só ANOTA (a tabela `pagamentos_sem_registro`) e AVISA a lojista (uma vez por cobrança). Decisão do #2391 e
// do D18. Nunca chama `confirmar_pagamento`. Nunca loga o corpo de uma order (traz e-mail e CPF do pagador):
// o log leva só o resumo (vistas, completa, anomalias por tipo).
//
// SÓ COM A CHAVE DA LOJISTA (`origem === "lojista"`, como `checagem-da-chave-mp.ts`): com a chave da
// plataforma a busca veria as vendas de OUTRAS lojas e acusaria todas.
//
// A CLASSIFICAÇÃO (`classificarOrder`, função pura) e as 3 mudanças da emenda do crítico de desenho (02/12):
//   * o formato UUID da referência NÃO prova que a venda é desta loja: "sem pedido" só é acusado se o
//     `application_id` da cobrança for igual ao das cobranças que CASARAM com pedidos deste banco na mesma
//     varredura; se nenhuma casou, nada é acusado nessa rodada (`sem_prova_da_loja`);
//   * aprovada = `processed` E `status_detail` em `accredited|partially_refunded` E `type` "online";
//   * pedido pago conhecido = `paid_at` preenchido OU `payment_status` em pago, pago_apos_expirar, estornado,
//     recebido_na_entrega.
//   SUPOSIÇÃO a conferir no canário: "uma conta do Mercado Pago por loja" (a venda de outro canal da mesma
//   conta tem `application_id` diferente; por isso o texto do aviso diz "pode ser de outro canal da mesma conta").
// ============================================================================
import { vagaEmVerificacao } from "./mercadopago.ts";

/** Quanto tempo uma cobrança aprovada precisa ter de "assentada" antes de acusar (o webhook pode estar a caminho). */
export const MINUTOS_PARA_A_ORDER_ASSENTAR = 60;

/** As classes que acusam: viram anotação e aviso. As demais ficam no log (contadas, nunca com corpo). */
export const TIPOS_ACUSADOS_PELA_VARREDURA = [
  "aprovado_sem_pedido",
  "aprovado_sem_cobranca_gravada",
  "aprovado_nao_confirmado",
] as const;
export type TipoAcusadoPelaVarredura = (typeof TIPOS_ACUSADOS_PELA_VARREDURA)[number];

export type ClasseDaOrder =
  | TipoAcusadoPelaVarredura
  | "ok"
  | "fora_do_app"
  | "nao_aprovada"
  | "em_voo"
  | "outra_cobranca"
  | "recebido_na_entrega"
  | "sem_prova_da_loja";

/** O que a varredura lê do pedido no banco. */
export type PedidoDaVarredura = {
  id: string;
  gateway_payment_id: string | null;
  payment_status: string | null;
  paid_at: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ESTADOS_DE_PEDIDO_PAGO_CONHECIDO = ["pago", "pago_apos_expirar", "estornado", "recebido_na_entrega"];
const DETALHES_DE_COBRANCA_APROVADA = ["accredited", "partially_refunded"];

function ehUuid(valor: unknown): valor is string {
  return typeof valor === "string" && UUID.test(valor);
}

function numeroLegivel(valor: unknown): number | null {
  let n: number;
  if (typeof valor === "number") n = valor;
  else if (typeof valor === "string" && valor.trim() !== "") n = Number(valor.trim());
  else return null;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function registro(valor: unknown): Record<string, unknown> | null {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor as Record<string, unknown> : null;
}

/** O valor pago: `total_paid_amount`; se ilegível, `total_amount`; senão `null`. */
export function valorDaOrder(order: unknown): number | null {
  const o = registro(order);
  if (!o) return null;
  return numeroLegivel(o.total_paid_amount) ?? numeroLegivel(o.total_amount);
}

/** O `application_id` da cobrança como texto, ou `null`. */
export function applicationIdDaOrder(order: unknown): string | null {
  const id = registro(registro(order)?.integration_data)?.application_id;
  if (typeof id === "string") return id.trim() === "" ? null : id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

/** Pedido que o app JÁ sabe que está pago: `paid_at` preenchido OU um dos 4 estados. */
export function pedidoPagoConhecido(pedido: unknown): boolean {
  const p = registro(pedido);
  if (!p) return false;
  if (typeof p.paid_at === "string" && p.paid_at.trim() !== "") return true;
  return typeof p.payment_status === "string" && ESTADOS_DE_PEDIDO_PAGO_CONHECIDO.includes(p.payment_status);
}

/** Aprovada de verdade: processed + accredited/partially_refunded + online (reembolso total deixa processed/refunded). */
function ehAprovada(o: Record<string, unknown>): boolean {
  return o.status === "processed" && o.type === "online" &&
    typeof o.status_detail === "string" && DETALHES_DE_COBRANCA_APROVADA.includes(o.status_detail);
}

/** Os `application_id` das cobranças aprovadas que CASARAM com pedido deste banco (pedido existe e tem ESSA cobrança). */
export function applicationIdsQueCasaram(
  orders: unknown[],
  pedidosPorId: Map<string, PedidoDaVarredura>,
): Set<string> {
  const ids = new Set<string>();
  for (const bruta of orders ?? []) {
    const o = registro(bruta);
    if (!o || !ehUuid(o.external_reference) || !ehAprovada(o)) continue;
    const pedido = pedidosPorId.get(o.external_reference) ?? pedidosPorId.get(o.external_reference.toLowerCase());
    if (!pedido || typeof o.id !== "string" || pedido.gateway_payment_id !== o.id) continue;
    const app = applicationIdDaOrder(o);
    if (app !== null) ids.add(app);
  }
  return ids;
}

/**
 * Classifica UMA cobrança aprovada do MP contra o pedido do banco. Pura: sem rede, sem banco, sem relógio
 * próprio. `pedido` é `null` quando a leitura (que FUNCIONOU) não achou linha; quem chama nunca a chama
 * quando a leitura do banco falhou.
 */
export function classificarOrder(args: {
  order: unknown;
  pedido: PedidoDaVarredura | null | undefined;
  agoraMs: number;
  applicationIdsDaLoja: ReadonlySet<string>;
}): ClasseDaOrder {
  const o = registro(args.order);
  if (!o || !ehUuid(o.external_reference)) return "fora_do_app";
  if (!ehAprovada(o)) return "nao_aprovada";

  const atualizadaEm = typeof o.last_updated_date === "string" ? Date.parse(o.last_updated_date) : Number.NaN;
  if (!Number.isFinite(atualizadaEm) || args.agoraMs - atualizadaEm < MINUTOS_PARA_A_ORDER_ASSENTAR * 60_000) {
    return "em_voo";
  }

  const pedido = args.pedido ?? null;
  if (pedido === null) {
    if (args.applicationIdsDaLoja.size === 0) return "sem_prova_da_loja";
    const app = applicationIdDaOrder(o);
    return app !== null && args.applicationIdsDaLoja.has(app) ? "aprovado_sem_pedido" : "fora_do_app";
  }

  if (vagaEmVerificacao(pedido.gateway_payment_id)) return "em_voo";

  const pago = pedidoPagoConhecido(pedido);
  const mesmaCobranca = typeof o.id === "string" && pedido.gateway_payment_id === o.id;
  if (mesmaCobranca) {
    if (!pago) return "aprovado_nao_confirmado";
    return pedido.payment_status === "recebido_na_entrega" ? "recebido_na_entrega" : "ok";
  }
  return pago ? "outra_cobranca" : "aprovado_sem_cobranca_gravada";
}
