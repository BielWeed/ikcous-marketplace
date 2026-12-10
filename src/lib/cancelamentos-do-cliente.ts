import { supabase } from "@/lib/supabase";
import {
  JANELA_DE_CANCELAMENTO_HORAS,
  type LinhaDeCancelamento,
  selecionarCancelamentosDoCliente,
} from "@/utils/avisos-do-lojista";

/**
 * Quantos cancelamentos da janela do sino (36 h) a leitura traz (os MAIS NOVOS).
 * Conta clientes E admin: o admin so sai depois, na selecao. Passando disto a
 * leitura devolve `truncou` e a tela avisa que a lista esta cortada.
 */
export const TETO_DE_CANCELAMENTOS = 100;

/**
 * 27/11/2026: horas a mais na leitura dos cancelamentos, pelo relogio da
 * lojista. O `desde` da janela de 24 h e calculado no APARELHO (a resposta do
 * banco nao traz a hora do servidor): com o relogio 3 h adiantado, os
 * cancelamentos feitos entre 21 h e 24 h atras sumiam do sino. 12 h cobre ate
 * o erro de AM/PM de um relogio acertado a mao.
 */
export const FOLGA_DO_RELOGIO_DA_LOJISTA_HORAS = 12;

export function inicioDaJanelaDeCancelamento(
  agora: number = Date.now(),
): string {
  return new Date(
    agora -
      (JANELA_DE_CANCELAMENTO_HORAS + FOLGA_DO_RELOGIO_DA_LOJISTA_HORAS) *
        3600 *
        1000,
  ).toISOString();
}

export async function lerLinhasDeCancelamento(): Promise<{
  linhas: LinhaDeCancelamento[];
  admins: Set<string>;
  truncou: boolean;
}> {
  const desde = inicioDaJanelaDeCancelamento();

  const { data, error, count } = await supabase
    .from("marketplace_order_history")
    .select(
      "id, order_id, old_status, created_by, created_at, marketplace_orders(id, user_id, customer_name, total, payment_status, status, cancelled_after_shipping, returned_to_seller_at, shipping_label_id, shipping_label_url, customer_data->>pickup_address)",
      { count: "exact" },
    )
    .eq("new_status", "cancelled")
    .not("created_by", "is", null)
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(TETO_DE_CANCELAMENTOS);
  if (error) throw error;

  const linhas = (data ?? []) as unknown as LinhaDeCancelamento[];
  // Comparado com as linhas LIDAS (antes de tirar as do admin): o teto e limite
  // da leitura. Sem numero na resposta, lista cheia conta como cortada: aqui ha
  // dinheiro a devolver, e falso alarme custa uma linha, omissao custa um
  // reembolso que ninguem viu.
  const truncou =
    typeof count === "number"
      ? count > linhas.length
      : linhas.length >= TETO_DE_CANCELAMENTOS;
  if (linhas.length === 0) {
    return { linhas, admins: new Set<string>(), truncou };
  }

  const autores = [
    ...new Set(
      linhas.map((l) => l.created_by).filter((id): id is string => !!id),
    ),
  ];
  const { data: perfis, error: erroPerfis } = await supabase
    .from("profiles")
    .select("id, role")
    .in("id", autores);
  if (erroPerfis) throw erroPerfis;

  const admins = new Set(
    ((perfis ?? []) as Array<{ id: string; role: string | null }>)
      .filter((perfil) => perfil.role === "admin")
      .map((perfil) => perfil.id),
  );
  return { linhas, admins, truncou };
}

/**
 * Quantos cancelamentos pela cliente de pedido pagar na entrega ja saido ainda
 * esperam "O produto voltou" (`situacao === "ja_saiu_sem_pagamento"`), para a
 * bolinha do sino: a MESMA leitura e a MESMA selecao da lista de Notificacoes.
 *
 * Primeiro uma contagem `head` barata no historico da janela: sem cancelamento
 * recente (caso mais comum), nada mais se le.
 */
export async function contarCancelamentosNaEntregaPendentes(): Promise<number> {
  const desde = inicioDaJanelaDeCancelamento();
  const { count, error } = await supabase
    .from("marketplace_order_history")
    .select("id", { count: "exact", head: true })
    .eq("new_status", "cancelled")
    .gte("created_at", desde);
  if (error) throw error;
  if (typeof count !== "number") {
    throw new Error("Contagem de cancelamentos na entrega indisponível");
  }
  if (count === 0) return 0;

  const { linhas, admins } = await lerLinhasDeCancelamento();
  return selecionarCancelamentosDoCliente(linhas, admins).filter(
    (cancelamento) => cancelamento.situacao === "ja_saiu_sem_pagamento",
  ).length;
}
