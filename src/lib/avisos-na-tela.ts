import type { Aviso } from "@/utils/avisos-do-lojista";

/**
 * Quantos pedidos a preparar a tela Avisos mostra em cartão (os MAIS
 * ANTIGOS). O resto vira um cartão-resumo "Mais N pedidos esperando".
 *
 * Por que existe (29/11/2026): na Black Friday, com 80 pedidos esperando, a
 * tela desenhava 80 cartões de pedido antes do cartão "a cliente cancelou o
 * pedido pago" — a ~6.000 px de rolagem. Risco de despachar pedido cancelado
 * ou de esquecer de devolver o dinheiro. A lista inteira mora em Pedidos.
 */
export const PEDIDOS_EM_CARTAO = 5;

export interface AvisosNaTela {
  /**
   * Cancelamentos feitos pela cliente: não separe nem envie. Vêm antes de
   * tudo, num grupo próprio, porque NÃO contam no sino (não têm "feito" que os
   * faça sumir, ver `montarAvisos`) e por isso não entram em "Precisa de você".
   */
  cancelados: Aviso[];
  /**
   * Os cartões de "Precisa de você", na ordem da tela: privacidade, o
   * pagamento que chegou depois do cancelamento (devolva o dinheiro), os
   * pedidos a preparar (no máximo `PEDIDOS_EM_CARTAO`) e o resto na ordem do
   * montador.
   */
  precisaDeVoce: Aviso[];
  /** Quantos itens "Precisa de você" tem, contando os pedidos do resumo. */
  totalPrecisaDeVoce: number;
  /** Pedidos a preparar que ficaram fora dos cartões (o "Mais N"). */
  pedidosNoResumo: number;
  /** O que não conta no sino e não é cancelamento (estoque, devolução em andamento). */
  deOlho: Aviso[];
}

/**
 * Organiza a lista do hook para a tela. Só ORDEM e agrupamento: não muda
 * nenhum aviso, nem o que conta no sino (essa conta é do banco e do montador).
 */
export function organizarAvisosNaTela(
  avisos: readonly Aviso[],
  limiteDePedidos: number = PEDIDOS_EM_CARTAO,
): AvisosNaTela {
  const cancelados = avisos.filter((aviso) => aviso.tipo === "cancelamento");
  const pendencias = avisos.filter(
    (aviso) => aviso.contaNoCracha && aviso.tipo !== "cancelamento",
  );
  const deOlho = avisos.filter(
    (aviso) => !aviso.contaNoCracha && aviso.tipo !== "cancelamento",
  );

  const pedidos = pendencias.filter((aviso) => aviso.tipo === "pedido");
  // Os mais antigos são os que mais urgem (e os que a leitura do hook traz
  // quando corta no teto). `sort` estável: empate fica na ordem do montador.
  const maisAntigos = new Set(
    [...pedidos]
      .sort((a, b) => a.quando.localeCompare(b.quando))
      .slice(0, limiteDePedidos),
  );
  const pedidosEmCartao = pedidos.filter((aviso) => maisAntigos.has(aviso));

  return {
    cancelados,
    precisaDeVoce: [
      ...pendencias.filter((aviso) => aviso.tipo === "privacidade"),
      ...pendencias.filter((aviso) => aviso.tipo === "pago_depois"),
      ...pedidosEmCartao,
      ...pendencias.filter(
        (aviso) =>
          aviso.tipo !== "privacidade" &&
          aviso.tipo !== "pago_depois" &&
          aviso.tipo !== "pedido",
      ),
    ],
    totalPrecisaDeVoce: pendencias.length,
    pedidosNoResumo: pedidos.length - pedidosEmCartao.length,
    deOlho,
  };
}
