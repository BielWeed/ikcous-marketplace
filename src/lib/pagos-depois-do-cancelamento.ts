import { lerEstornosDosPedidos } from "@/hooks/useEstornosEmCursoDosPedidos";
import {
  type SituacaoDoPagoDepois,
  detalheDoPagoDepois,
  pagoDepoisPedeAcao,
} from "@/lib/aviso-do-pago-depois";
import { supabase } from "@/lib/supabase";
import {
  valorDevolverAgora,
  valorDevolverAgoraDescontandoLedger,
} from "@/lib/valor-devolver-agora";
import type { PagoDepoisDoCancelamento } from "@/utils/avisos-do-lojista";

/**
 * "Pago depois do cancelamento" — pedido CANCELADO cujo pagamento chegou
 * depois (`payment_status = 'pago_apos_expirar'`, gravado por
 * `confirmar_pagamento`). Caso típico: o PIX vence, a varredura cancela o
 * pedido e a cliente paga depois. A varredura não grava histórico com autor,
 * então a fonte de cancelamentos do sino (`marketplace_order_history`) nunca
 * via este pedido, e o dinheiro ficava parado sem nenhum aviso.
 *
 * Nada é devolvido sozinho aqui: a lojista devolve pelo "Devolver R$ …" da
 * ficha (`GuiaDoPagamentoQueNaoFechou`).
 *
 * O VALOR (revisão de 29/11/2026): devolução PARCIAL mantém
 * `pago_apos_expirar` — `concluir_estorno` só grava `estornado` quando o
 * acumulado em `valor_estornado` chega ao total (20261270000000). Mandar
 * devolver o total fazia quem paga por PIX do banco pagar a mais. A régua é a
 * da lista "Devolver ao cliente" (`baldeDeEstorno` + AlertasCancelados), UMA
 * regra só:
 *   - `valorDevolverAgora` (total − `valor_estornado`) decide se o pedido
 *     entra: nada a devolver, não aparece. `valorDevolvidoPorDevolucao`
 *     (devolução de produto com reembolso manual) é 0 aqui por construção: a
 *     devolução de produto exige pedido ENTREGUE, e este pedido foi cancelado
 *     sem nunca sair;
 *   - o que está em curso no Mercado Pago vem de `order_refunds`, pela MESMA
 *     leitura da lista (`lerEstornosDosPedidos`), e é descontado
 *     (`valorDevolverAgoraDescontandoLedger`). Em andamento, o aviso diz
 *     isso e não manda devolver; leitura que falhou também não manda;
 *   - EM DÚVIDA (LOTE-753c): a ficha desconta também o que PODE ter saído
 *     (linha `falhou`/`recusado`, `order_refund__pode_ter_saido`) e o
 *     devolvido "por fora" em parte (`pedido__saldo_a_estornar`,
 *     20261241000000). Esta leitura não refaz essa conta: o pedido em dúvida
 *     (`emDuvida` da mesma leitura) pede ato SEM valor — "abra o pedido".
 *
 * Lida pela lista de Notificações (`useAvisosDoLojista`) e pela bolinha do
 * sino (`AdminLayout`), com a mesma pergunta de "pede ato" (`pagoDepoisPedeAcao`,
 * em `@/lib/aviso-do-pago-depois`, com o texto):
 * duas contagens diferentes para a mesma pergunta seria pior que nenhuma.
 */

/** Teto da leitura: a tela é "o que falta fazer", não um relatório. */
export const TETO_DE_PAGOS_DEPOIS = 100;

interface LinhaDoPedido {
  id: string;
  customer_name: string | null;
  total: number | null;
  valor_estornado: number | null;
  paid_at: string | null;
  updated_at: string;
  status: string | null;
  payment_status: string | null;
}

// Dinheiro em CENTAVOS inteiros antes de somar (a régua de valor-devolver-agora).
const centavos = (valor: number) => Math.round(valor * 100);

export async function buscarPagosDepoisDoCancelamento(): Promise<{
  pedidos: PagoDepoisDoCancelamento[];
  truncou: boolean;
}> {
  // Os mais antigos primeiro: é o dinheiro que espera há mais tempo.
  const { data, error, count } = await supabase
    .from("marketplace_orders")
    .select(
      "id, customer_name, total, valor_estornado, paid_at, updated_at, status, payment_status",
      { count: "exact" },
    )
    .eq("status", "cancelled")
    .eq("payment_status", "pago_apos_expirar")
    .order("paid_at", { ascending: true, nullsFirst: false })
    .limit(TETO_DE_PAGOS_DEPOIS);
  if (error) throw error;

  const linhas = (data ?? []) as LinhaDoPedido[];
  // A tela confere a mesma regra do filtro: linha fora dela não vira aviso.
  // E a mesma porta do balde: nada mais a devolver, não entra.
  const candidatas = linhas.filter(
    (linha) =>
      linha.status === "cancelled" &&
      linha.payment_status === "pago_apos_expirar" &&
      valorDevolverAgora(paraRegua(linha)) > 0,
  );

  // O que o Mercado Pago está devolvendo (ou acabou de devolver). Falhou =
  // `null`: o aviso aparece sem mandar devolver.
  const ledger =
    candidatas.length > 0
      ? await lerEstornosDosPedidos(candidatas.map((linha) => linha.id))
      : null;

  const pedidos: PagoDepoisDoCancelamento[] = [];
  const empurrar = (linha: LinhaDoPedido, situacao: SituacaoDoPagoDepois) => {
    pedidos.push({
      id: linha.id,
      customer_name: linha.customer_name,
      total: linha.total,
      paid_at: linha.paid_at,
      updated_at: linha.updated_at,
      detalhe: detalheDoPagoDepois(situacao),
      pede_acao: pagoDepoisPedeAcao(situacao),
    });
  };
  for (const linha of candidatas) {
    const regua = paraRegua(linha);
    const situacao = ledger?.get(linha.id);
    if (!situacao || situacao.tipo !== "conferido") {
      empurrar(linha, {
        total: linha.total,
        valor_a_devolver: valorDevolverAgora(regua),
        em_andamento: 0,
        sem_confirmacao: 0,
        devolucao_conferida: false,
        em_duvida: false,
      });
      continue;
    }
    if (situacao.emDuvida) {
      empurrar(linha, {
        total: linha.total,
        valor_a_devolver: 0,
        em_andamento: 0,
        sem_confirmacao: 0,
        devolucao_conferida: true,
        em_duvida: true,
      });
      continue;
    }
    const valorADevolver = valorDevolverAgoraDescontandoLedger(regua, situacao);
    const emAndamento =
      (centavos(situacao.pedidoPeloApp) + centavos(situacao.sistema)) / 100;
    // Concluiu entre as duas leituras e nada mais anda: nada a mostrar.
    if (
      valorADevolver <= 0 &&
      emAndamento <= 0 &&
      situacao.semConfirmacao <= 0
    ) {
      continue;
    }
    empurrar(linha, {
      total: linha.total,
      valor_a_devolver: valorADevolver,
      em_andamento: emAndamento,
      sem_confirmacao: situacao.semConfirmacao,
      devolucao_conferida: true,
      em_duvida: false,
    });
  }

  return {
    pedidos,
    // Só lista cheia pode estar cortada. Sem número na resposta, lista cheia
    // conta como cortada: é dinheiro a devolver, e omissão custa mais que uma
    // linha a mais.
    truncou:
      linhas.length >= TETO_DE_PAGOS_DEPOIS &&
      (typeof count !== "number" || count > linhas.length),
  };
}

function paraRegua(linha: LinhaDoPedido) {
  return {
    total: Number(linha.total) || 0,
    valorEstornado: Number(linha.valor_estornado) || 0,
  };
}

/**
 * Quantos pedidos pedem um ato agora, para a bolinha do sino: a MESMA leitura
 * e a MESMA pergunta da lista (`pagoDepoisPedeAcao`). Antes, uma contagem
 * `head` barata: sem nenhum `pago_apos_expirar` (o caso de quase toda loja),
 * nada mais se lê. Resposta sem número é FALHA, nunca "zero": há dinheiro a
 * devolver. Lista cortada no teto conta pelo menos 1: o que ficou fora dela
 * não foi conferido, e omissão custa mais que uma bolinha a mais.
 */
export async function contarPagosDepoisDoCancelamento(): Promise<number> {
  const { count, error } = await supabase
    .from("marketplace_orders")
    .select("id", { count: "exact", head: true })
    .eq("status", "cancelled")
    .eq("payment_status", "pago_apos_expirar");
  if (error) throw error;
  if (typeof count !== "number") {
    throw new Error(
      "Contagem de pagamentos depois do cancelamento indisponível",
    );
  }
  if (count === 0) return 0;
  const { pedidos, truncou } = await buscarPagosDepoisDoCancelamento();
  const pedemAcao = pedidos.filter((pedido) => pedido.pede_acao).length;
  return truncou ? Math.max(pedemAcao, 1) : pedemAcao;
}
