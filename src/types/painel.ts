/**
 * Tipos de domínio do Início do painel (`admin-dashboard`).
 *
 * As RPCs `painel_inicio()` e `assinatura_da_loja_ler()` devolvem `jsonb`
 * (em `database.types.ts` elas são `Json`) — o contrato mora em
 * `docs/superpowers/plans/2026-09-26-painel-cartao-e-devolucoes.md`, seções
 * "CRM e Início" e "Financeiro". Quem converte o `Json` nestes tipos é o
 * parser defensivo de `src/lib/crm.ts` (`lerPainelInicio`,
 * `lerAssinaturaDaLoja`): campo ausente ou fora da forma vira `null`
 * ("não sei"), nunca zero inventado.
 */

export interface PontoDaSerieDiaria {
  /** `YYYY-MM-DD` no fuso America/Sao_Paulo. */
  readonly dia: string;
  readonly receita: number;
}

export interface PainelInicio {
  readonly hoje: {
    readonly receita: number | null;
    /** Receita do app (canal `online`). */
    readonly online: number | null;
    /** Receita do balcão (canal `presencial`). */
    readonly presencial: number | null;
    readonly pedidos: number | null;
    /** Receita do MESMO dia da semana, sete dias atrás. */
    readonly receitaSemanaPassada: number | null;
  };
  readonly mes: {
    readonly receita: number | null;
    readonly receitaMesAnterior: number | null;
    readonly pedidos: number | null;
    readonly ticketMedio: number | null;
    /** Receita − custo dos itens (o do dia da venda quando existe; senão o cadastro de hoje). */
    readonly lucroEstimado: number | null;
    /**
     * Receita líquida do mês, a MESMA do `fin_dre` do período do lucro (a base da
     * "Margem líquida" do Financeiro). Ausente/`null` num banco que ainda não tem
     * a migration 20261402000000: a tela cai na conta antiga (lucro ÷ receita).
     */
    readonly receitaLiquida?: number | null;
  };
  /**
   * Dinheiro que a lojista ainda deve devolver: pedido pago e cancelado cujo
   * reembolso não saiu (a conta da lista "Devolver agora" da tela de Pedidos).
   * `null`/ausente = banco sem a migration 20261402000000: o cartão não aparece.
   */
  readonly dinheiroADevolver?: {
    readonly valor: number | null;
    readonly pedidos: number | null;
    /**
     * Pedidos em que o saldo da ficha ficou abaixo da conta da lista: parte do
     * dinheiro PODE já ter saído (estorno que falhou mas pode ter passado no
     * Mercado Pago, ou devolução por fora parcial) e o `valor` já não conta
     * essa parte. Ausente = banco sem a migration 20261688000000 (tela de sempre).
     */
    readonly pedidosEmDuvida?: number | null;
  } | null;
  readonly saldoTotal: number | null;
  readonly aReceber7d: number | null;
  readonly aPagar7d: number | null;
  /** Quantidade de contas a pagar já vencidas. */
  readonly contasVencidas: number | null;
  readonly pendencias: {
    readonly pedidosParaPreparar: number | null;
    readonly devolucoesAbertas: number | null;
    readonly caixaAberto: boolean;
    readonly estoqueBaixo: number | null;
  };
  readonly serie14d: readonly PontoDaSerieDiaria[];
}

export type StatusDaAssinatura =
  | "ativa"
  | "teste"
  | "pendente"
  | "atrasada"
  | "suspensa"
  | "cancelada";

export interface AssinaturaDaLoja {
  readonly plano: string | null;
  /** `null` quando o banco mandou um status fora do contrato. */
  readonly status: StatusDaAssinatura | null;
  readonly valorMensal: number | null;
  readonly ciclo: string | null;
  readonly inicioEm: string | null;
  readonly proximaCobrancaEm: string | null;
  readonly testeAte: string | null;
  /**
   * Dia em que os pedidos pela loja pausam se o teste acabou sem pagamento
   * (`pausa_em`, mandado pela gestão). Banco sem a coluna: `null`.
   */
  readonly pausaEm: string | null;
  readonly recursos: readonly string[];
  /** Só `https://` — qualquer outro esquema é descartado no parser. */
  readonly gerenciarUrl: string | null;
  readonly suporteWhatsapp: string | null;
  readonly atualizadoEm: string | null;
}

/**
 * A loja aceita pedido NOVO pela vitrine agora? Resposta do banco
 * (`situacao_das_vendas_da_loja()`, migration 20261600000000), lida por
 * `lerSituacaoDasVendas`. É a única fonte que enxerga a chave
 * `pausa_de_vendas.vale_pela_assinatura`: a assinatura sozinha não diz se a
 * pausa vale. `null` no lugar dela = "não sei" (loja sem a função, rede).
 */
export interface SituacaoDasVendas {
  readonly aceita: boolean;
  /** `manutencao`, `vendas_pausadas` ou `null` (aceita). */
  readonly motivo: string | null;
  /** `YYYY-MM-DD` em que a pausa passou a valer; só com `vendas_pausadas`. */
  readonly pausadaDesde: string | null;
}
