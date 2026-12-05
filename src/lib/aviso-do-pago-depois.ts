import { formatCurrency } from "@/lib/utils";
import { TERMO_EM_ANDAMENTO } from "@/lib/valor-devolver-agora";

/**
 * O texto e a pergunta "pede ato?" do aviso "pago depois do cancelamento"
 * (`@/lib/pagos-depois-do-cancelamento`), montados na LEITURA. Moram aqui, e
 * não em `@/utils/avisos-do-lojista`, porque aquele módulo vai no pacote da
 * vitrine (ela usa `LIMIAR_PADRAO_DE_ESTOQUE`): texto e régua do painel lá
 * dentro pesavam no JS que toda cliente baixa.
 */
export interface SituacaoDoPagoDepois {
  total: number | null;
  /** O que ainda falta o lojista devolver (já descontado o que saiu e o que
   * o Mercado Pago está devolvendo). */
  valor_a_devolver: number;
  /** Em andamento no Mercado Pago (pedida pelo app ou disputa aberta pelo MP). */
  em_andamento: number;
  /** Em andamento sem confirmação (5+ tentativas): pode ter saído ou não. */
  sem_confirmacao: number;
  /** `false` = a leitura de `order_refunds` falhou: não se sabe o que está
   * em curso, e o aviso não manda devolver. */
  devolucao_conferida: boolean;
  /** Há devolução que PODE já ter saído e o valor que falta é do servidor
   * (linha parada que pode ter saído, ou devolvida "por fora" em parte —
   * `emDuvida` de `useEstornosEmCursoDosPedidos`). O aviso pede ato, mas
   * NUNCA cita valor a devolver: manda abrir o pedido (LOTE-753c). */
  em_duvida: boolean;
}

/**
 * O aviso pede um ato do lojista agora? A MESMA pergunta para o crachá da
 * lista e para a bolinha do sino (`contarPagosDepoisDoCancelamento`).
 * Devolução só em andamento, sem resto, não pede nada: some quando termina.
 */
export function pagoDepoisPedeAcao(situacao: SituacaoDoPagoDepois): boolean {
  return (
    !situacao.devolucao_conferida ||
    situacao.em_duvida ||
    situacao.valor_a_devolver > 0 ||
    situacao.sem_confirmacao > 0
  );
}

const reais = (valor: number | null) => formatCurrency(valor ?? 0);

export function detalheDoPagoDepois(situacao: SituacaoDoPagoDepois): string {
  const contexto = "o pagamento chegou com o pedido já cancelado";
  const falta = reais(situacao.valor_a_devolver);
  if (!situacao.devolucao_conferida) {
    return `${falta} — ${contexto}. Não deu para conferir se já há devolução em andamento: abra o pedido antes de devolver`;
  }
  if (situacao.em_duvida) {
    // Sem valor nenhum: a conta que vale é a da ficha (o servidor desconta o
    // que pode ter saído e o que foi devolvido por fora; esta leitura não).
    return "Uma devolução deste pedido pode já ter saído (o Mercado Pago não confirmou, ou parte foi devolvida por fora) e o pagamento chegou com o pedido já cancelado: abra o pedido para conferir quanto ainda falta antes de devolver";
  }
  if (situacao.em_andamento > 0 || situacao.sem_confirmacao > 0) {
    const partes: string[] = [];
    if (situacao.em_andamento > 0) {
      // Vale para a devolução pedida pelo app e para a disputa aberta pelo
      // próprio Mercado Pago (`sistema`): os dois prendem este valor.
      partes.push(
        `${TERMO_EM_ANDAMENTO}: ${reais(situacao.em_andamento)} no Mercado Pago, não devolva este valor de novo`,
      );
    }
    if (situacao.sem_confirmacao > 0) {
      partes.push(
        `${TERMO_EM_ANDAMENTO} sem confirmação: ${reais(situacao.sem_confirmacao)} — confira no painel do Mercado Pago antes de devolver por outro meio`,
      );
    }
    if (situacao.valor_a_devolver > 0) {
      partes.push(`ainda faltam ${falta}: abra o pedido antes de devolver`);
    }
    return partes.join(". ");
  }
  // Devolução parcial mantém `pago_apos_expirar`: o valor é o que FALTA.
  const centavosDoTotal = Math.round((situacao.total ?? 0) * 100);
  if (Math.round(situacao.valor_a_devolver * 100) < centavosDoTotal) {
    return `Falta devolver ${falta} de ${reais(situacao.total)} — ${contexto}: devolva só o que falta`;
  }
  return `${falta} — ${contexto}: devolva o dinheiro`;
}
