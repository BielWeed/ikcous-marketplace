import { paraCentavos } from "@/lib/financeiro";
import type { Order } from "@/types";

/**
 * Os números do resumo do topo da ficha do cliente (AdminUserDetailView),
 * calculados de UM lugar só.
 *
 * POR QUE ESTE ARQUIVO EXISTE
 *   A ficha já teve três contagens que não conversavam (auditoria de
 *   20/08/2026, achados 5 e 17): o card de pedidos contava tudo, o LTV
 *   filtrava só `cancelled`, e a lista de Clientes usava outra regra
 *   ainda. A regra que estava inline na view se mudou para cá na frente
 *   "ficha do cliente" (03/09) — que acrescentou ÚLTIMA COMPRA e TICKET
 *   MÉDIO ao resumo. Regra de dinheiro/contagem escrita em dois lugares
 *   diverge; agora os quatro números nascem desta função única, testada
 *   em tests/front/admin-ficha-cliente-resumo.test.tsx.
 *
 * AS REGRAS (fonte: o servidor, não a cabeça de ninguém)
 *
 *   1. Um pedido "conta" quando não foi cancelado nem devolvido — a MESMA
 *   regra que o servidor usa na lista de Clientes (`get_admin_customers_paged`,
 *   com `status NOT IN ('cancelled','returned')`).
 *
 *   Até 21/08/2026 a ficha tinha o card "Cesta / Pedidos" mostrando
 *   `orders.length` (tudo, cancelados incluídos) e o LTV filtrava só
 *   `cancelled` (esquecendo `returned`). Resultado medido: o mesmo cliente
 *   aparecia com "Pedidos 6" na lista e "Cesta / Pedidos 16" na ficha, sem
 *   nada explicando os 10 de diferença. Com 72 dos 83 pedidos daquele banco
 *   cancelados, isso valia para quase todo cliente com histórico.
 *
 *   A ABA de pedidos continua mostrando o histórico inteiro de propósito:
 *   é o número de linhas que a tabela abaixo dela lista. Trocar por 6 faria
 *   a aba mentir sobre o próprio conteúdo. O que sai daqui não é o segundo
 *   número — é o mistério, porque o card passa a dizer quantos ficaram fora.
 *
 *   2. O `as string` no `returned` não é gambiarra: `OrderStatus`
 *   (types/index.ts) lista cinco valores e não inclui `returned`, mas o
 *   `mappers.ts:247` faz `row.status as OrderStatus` — um cast, não uma
 *   validação. Se o banco devolver `returned`, o valor chega aqui em tempo
 *   de execução com o tipo mentindo sobre ele, e o TypeScript acha a
 *   comparação impossível. Hoje nenhum pedido do banco está nesse estado,
 *   então isto é defesa: o servidor filtra por `returned` na lista, e as
 *   contagens têm de continuar iguais no dia em que o status aparecer.
 *
 *   3. Dinheiro reconhecido: os IDs vêm do banco, pela mesma base de
 *   vendas do CRM (inclusive a exclusão de reembolso integral manual).
 *   A regra por status abaixo só é usada com um banco anterior à 20261412000000.
 *   A migration `20260823000000` (`ltv_do_cliente_conta_so_dinheiro_reconhecido`)
 *   trouxe o filtro de cobrança; a `20261021000000`
 *   (`receita_conta_so_dinheiro_que_entrou`) mudou a lista final: contam
 *   'pago', 'pago_apos_expirar' e 'recebido_na_entrega'. Ficam de fora —
 *   além de todo cancelado/devolvido — os pedidos com `payment_status`
 *   nulo, 'aguardando', 'recusado', 'expirado' e 'estornado'. Nulo DEIXOU
 *   de contar porque "pago na entrega" hoje é registrado explicitamente
 *   (RPC `registrar_pagamento_recebido`); até ali nulo era o único jeito
 *   de representar esse recebimento e por isso contava.
 *
 *   4. TICKET MÉDIO = total gasto ÷ pedidos COM dinheiro reconhecido.
 *   É a fórmula do ticket médio GLOBAL do painel (`get_admin_analytics_v2`:
 *   `avg_ticket := CASE WHEN total_ord > 0 THEN total_rev / total_ord ELSE 0`,
 *   onde numerador e denominador usam a MESMA base de dinheiro reconhecido),
 *   aplicada ao recorte deste cliente. O denominador NÃO é
 *   `pedidosQueContam.length` de propósito: a contagem de pedidos existe
 *   para bater com a coluna "Pedidos" da lista de Clientes (regra 1, sem
 *   filtro de cobrança), e usá-la aqui diluiria o ticket com pedido que
 *   ninguém pagou — o mesmo PIX pendente que o teste da tela de Clientes
 *   (admin-customers-ticket-medio.test.tsx) usa para flagrar ticket de
 *   fonte errada. Cliente sem nenhum pedido pago tem ticket medido como 0
 *   (o `ELSE 0` do servidor), não um traco de dado ausente.
 *
 *   5. ÚLTIMA COMPRA = data do pedido que conta MAIS RECENTE (regra 1, SEM
 *   filtro de cobrança) — a MESMA regra do `last_order_date` do servidor em
 *   `get_admin_customers_paged` ("orders_count e last_order_date continuam
 *   contando qualquer pedido não cancelado/devolvido"). Um PIX aguardando
 *   feito ontem prova que o cliente ESTÁ ativo; escondê-lo por falta de
 *   cobrança confirmada faria a ficha dizer "última compra em março" sobre
 *   alguém que comprou ontem. Sem pedido que conta, é `null` — a view mostra
 *   "—" e não inventa data.
 *
 *   6. BALCÃO DO MESMO WHATSAPP (17/11/2026, migration 20261403000000).
 *   O CRM atribui à conta as vendas de balcão (pedido SEM conta) feitas com o
 *   mesmo WhatsApp: R$ 100 na conta + R$ 100 no balcão = 2 pedidos / R$ 200.
 *   A lista de Clientes passou a somar a mesma coisa no servidor, e a ficha
 *   recebe o balcão num campo SEPARADO (`balcao_mesmo_whatsapp`: pedidos e
 *   total, já com a regra de identidade do CRM aplicada no servidor — a tela
 *   nunca decide quem é a mesma pessoa). Aqui ele entra assim:
 *     - total gasto = dinheiro da conta (regra 3) + total do balcão;
 *     - pedidos feitos = pedidos da conta que contam (regra 1) + pedidos do balcão;
 *     - valor médio = total gasto ÷ (pedidos pagos da conta + pedidos do balcão):
 *       o balcão do CRM já é só venda paga, então entra nos dois lados;
 *     - a ÚLTIMA COMPRA continua a da conta (o campo do balcão não traz data);
 *     - a ABA de pedidos continua só com os pedidos da conta.
 *   Servidor antigo (sem o campo), campo nulo, sem pedidos ou lixo: nada muda, a
 *   ficha fica exatamente como era. A view mostra a divisão ("R$ 100 pela
 *   conta + R$ 100 no balcão ou sem conta, com o mesmo WhatsApp") só quando o balcão é > 0.
 */

/** O balcão que o CRM atribui à conta (campo `balcao_mesmo_whatsapp` da ficha). */
export interface BalcaoDoMesmoWhatsapp {
  pedidos: number;
  total: number;
}

const SEM_BALCAO: BalcaoDoMesmoWhatsapp = Object.freeze({
  pedidos: 0,
  total: 0,
});

/**
 * Lê o campo `balcao_mesmo_whatsapp` do retorno de `get_admin_user_detail`.
 * Ausente (servidor antigo), nulo, negativo, não numérico ou sem pedido: sem
 * balcão — a ficha segue como era, nunca quebra e nunca inventa dinheiro.
 * Total zero é válido: brinde com desconto de 100% também conta como pedido.
 */
export function lerBalcaoDoMesmoWhatsapp(
  valor: unknown,
): BalcaoDoMesmoWhatsapp {
  if (typeof valor !== "object" || valor === null) return SEM_BALCAO;
  const bruto = valor as { pedidos?: unknown; total?: unknown };
  const pedidos = Number(bruto.pedidos);
  const total = Number(bruto.total);
  if (!Number.isFinite(pedidos) || !Number.isFinite(total)) return SEM_BALCAO;
  if (Math.trunc(pedidos) < 1 || total < 0) return SEM_BALCAO;
  return { pedidos: Math.trunc(pedidos), total };
}

/** Cobranças que significam dinheiro que entrou de verdade (regra 3). */
const DINHEIRO_RECONHECIDO: readonly string[] = [
  "pago",
  "pago_apos_expirar",
  "recebido_na_entrega",
];

export interface ResumoFichaCliente {
  /** Pedidos não cancelados/devolvidos — a base da CONTAGEM (regra 1). */
  pedidosQueContam: Order[];
  /** Dos que contam, os com dinheiro reconhecido — a base do DINHEIRO (regra 3). */
  pedidosPagos: Order[];
  /** Quantos do histórico ficaram fora da contagem (cancelado/devolvido). */
  pedidosDescartados: number;
  /**
   * Dos descartados, os pagos fora do fluxo ('pago_apos_expirar' com o pedido
   * já cancelado: PIX pago depois de vencer OU pedido cancelado pago depois):
   * o dinheiro ENTROU, mas o pedido não conta. A ficha os separa de "fora da
   * conta" para a lojista não responder à cliente que não recebeu — o selo
   * "Pago fora do fluxo" está na aba.
   */
  pagosDepoisDeVencer: number;
  /** Soma do dinheiro reconhecido (regra 3). */
  totalGasto: number;
  /** Total gasto ÷ pedidos pagos; 0 quando não há pedido pago (regra 4). */
  ticketMedio: number;
  /** Dinheiro reconhecido SÓ da conta (regra 3), sem o balcão (regra 6). */
  totalDaConta: number;
  /** O balcão do mesmo WhatsApp que entrou no total (regra 6); 0 e 0 sem balcão. */
  balcao: BalcaoDoMesmoWhatsapp;
  /** Pedidos da conta que contam + pedidos do balcão (regras 1 e 6). */
  totalDePedidos: number;
  /** Data do pedido que conta mais recente; null se nunca comprou (regra 5). */
  ultimaCompra: Date | null;
}

export function calcularResumoFicha(
  orders: Order[],
  balcaoDoMesmoWhatsapp: BalcaoDoMesmoWhatsapp = SEM_BALCAO,
  idsPagosDaConta: ReadonlySet<string> | null = null,
): ResumoFichaCliente {
  const balcao = lerBalcaoDoMesmoWhatsapp(balcaoDoMesmoWhatsapp);
  const pedidosQueContam = orders.filter(
    (o) => o.status !== "cancelled" && (o.status as string) !== "returned",
  );

  const pedidosPagos = pedidosQueContam.filter(
    (o) =>
      idsPagosDaConta?.has(o.id) ??
      DINHEIRO_RECONHECIDO.includes(o.paymentStatus ?? ""),
  );

  const totalDaConta = pedidosPagos.reduce((sum, o) => sum + o.total, 0);
  const totalGasto = totalDaConta + balcao.total;

  const pagosNoTotal = pedidosPagos.length + balcao.pedidos;
  const centavosParaOMedio = pedidosPagos.reduce(
    (soma, pedido) => soma + paraCentavos(pedido.total),
    paraCentavos(balcao.total),
  );
  const ticketMedio =
    pagosNoTotal > 0 ? Math.round(centavosParaOMedio / pagosNoTotal) / 100 : 0;

  const ultimaCompra = pedidosQueContam.reduce<Date | null>(
    (maisRecente, o) => {
      const data = new Date(o.createdAt);
      if (Number.isNaN(data.getTime())) return maisRecente;
      if (maisRecente === null || data > maisRecente) return data;
      return maisRecente;
    },
    null,
  );

  const pagosDepoisDeVencer = orders.filter(
    (o) =>
      !pedidosQueContam.includes(o) && o.paymentStatus === "pago_apos_expirar",
  ).length;

  return {
    pedidosQueContam,
    pedidosPagos,
    pedidosDescartados: orders.length - pedidosQueContam.length,
    pagosDepoisDeVencer,
    totalGasto,
    ticketMedio,
    totalDaConta,
    balcao,
    totalDePedidos: pedidosQueContam.length + balcao.pedidos,
    ultimaCompra,
  };
}
