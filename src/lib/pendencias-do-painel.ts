/**
 * Pendências que pedem um ato da loja e não têm prazo de validade: o que só
 * some quando é RESOLVIDO. Antes, cada uma delas só aparecia dentro da ficha
 * ou sumia do sino pela idade, e o painel dizia "Tudo em dia".
 *
 * Lida pela lista de Notificações (`useAvisosDoLojista`), pela bolinha do sino
 * (`AdminLayout`) e pelo "Para fazer" do Início (`usePainelInicio`): a mesma
 * consulta nas três, para uma tela não desmentir a outra. Só leitura, com as
 * permissões que o administrador já tem (sem função nova no banco). Erro de
 * leitura LANÇA: nunca vira zero.
 *
 * Os textos moram aqui, e não em `@/utils/avisos-do-lojista`: aquele módulo
 * vai no pacote da vitrine.
 */
import { lerEstornosDosPedidos } from "@/hooks/useEstornosEmCursoDosPedidos";
import {
  type SituacaoDoPagoDepois,
  pagoDepoisPedeAcao,
} from "@/lib/aviso-do-pago-depois";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { supabase } from "@/lib/supabase";
import { formatCurrency } from "@/lib/utils";
import {
  valorDevolverAgora,
  valorDevolverAgoraDescontandoLedger,
} from "@/lib/valor-devolver-agora";
import type { Aviso } from "@/utils/avisos-do-lojista";

/** Quantos itens de cada pendência a lista de Notificações mostra. */
export const TETO_DE_PENDENCIAS = 100;

/** Contagem de uma pendência e o primeiro item dela (para o atalho direto). */
export interface ResumoDePendencia {
  total: number;
  id: string | null;
}

export interface AvisosDePendencia {
  avisos: Aviso[];
  /** Havia mais que o teto: a lista não está completa. */
  truncou: boolean;
}

interface Leitura<T> {
  linhas: T[];
  total: number;
  truncou: boolean;
}

/**
 * A regra do filtro é conferida de novo aqui (linha fora dela não vira aviso).
 * O total é o `count` do servidor, sem limite de página.
 */
function fechar<T>(
  resposta: { data: unknown; error: unknown; count: number | null },
  valeu: (linha: T) => boolean,
  limite: number,
): Leitura<T> {
  if (resposta.error) throw resposta.error;
  const brutas = (resposta.data ?? []) as T[];
  const linhas = brutas.filter(valeu);
  const total =
    typeof resposta.count === "number"
      ? Math.max(0, resposta.count - (brutas.length - linhas.length))
      : linhas.length;
  const truncou =
    typeof resposta.count === "number"
      ? total > linhas.length
      : brutas.length >= limite;
  return { linhas, total, truncou };
}

// A bolinha do sino só precisa do número: contagem `head`, sem linha nenhuma.
const SO_CONTAR = { count: "exact", head: true } as const;
const COM_TOTAL = { count: "exact" } as const;

function contagem(resposta: { error: unknown; count: number | null }): number {
  if (resposta.error) throw resposta.error;
  if (typeof resposta.count !== "number") {
    throw new Error("Contagem de pendências indisponível");
  }
  return resposta.count;
}

export function resumoDa(leitura: {
  linhas: ReadonlyArray<{ id: string }>;
  total: number;
}): ResumoDePendencia {
  return { total: leitura.total, id: leitura.linhas[0]?.id ?? null };
}

const nomeDe = (nome: string | null | undefined) =>
  (nome ?? "").trim() || "Cliente";

// ---------------------------------------------------------------------------
// 1. Reembolso de devolução CONCLUÍDA que o Mercado Pago não fez
// ---------------------------------------------------------------------------

interface ReembolsoParado {
  id: string;
  protocolo: string;
  status: string;
  resolucao_final: string | null;
  reembolso_manual: boolean;
  valor_reembolso: number | null;
  concluida_em: string | null;
  order_refunds: { status: string } | null;
  marketplace_orders: {
    customer_name: string | null;
    payment_status: string | null;
  } | null;
}

const PARADOS = ["falhou", "recusado"];
/** O pedido ainda está com o dinheiro da cliente (`estornado` = voltou tudo). */
const DINHEIRO_COM_A_LOJA = [
  "pago",
  "pago_apos_expirar",
  "recebido_na_entrega",
];

/**
 * A linha de reembolso ATUAL da devolução parou. Resolvido sai sozinho: a nova
 * tentativa troca o `refund_id` (a linha nova não está parada), "já devolvi
 * por fora" grava `reembolso_manual`, e pedido `estornado` já devolveu tudo.
 */
function reembolsosParados(
  colunas: string,
  opcoes: typeof SO_CONTAR | typeof COM_TOTAL,
) {
  return supabase
    .from("devolucoes")
    .select(colunas, opcoes)
    .eq("status", "concluida")
    .eq("resolucao_final", "reembolso")
    .eq("reembolso_manual", false)
    .in("order_refunds.status", PARADOS)
    .in("marketplace_orders.payment_status", DINHEIRO_COM_A_LOJA);
}

export async function contarReembolsosParados(): Promise<number> {
  return contagem(
    await reembolsosParados(
      "id, order_refunds!inner(status), marketplace_orders!inner(payment_status)",
      SO_CONTAR,
    ),
  );
}

export async function lerReembolsosParados(limite = TETO_DE_PENDENCIAS) {
  const resposta = await reembolsosParados(
    "id, protocolo, status, resolucao_final, reembolso_manual, valor_reembolso, concluida_em, order_refunds!inner(status), marketplace_orders!inner(customer_name, payment_status)",
    COM_TOTAL,
  )
    .order("concluida_em", { ascending: true })
    .limit(limite);
  return fechar<ReembolsoParado>(
    resposta as never,
    (d) =>
      d.status === "concluida" &&
      d.resolucao_final === "reembolso" &&
      !d.reembolso_manual &&
      PARADOS.includes(d.order_refunds?.status ?? "") &&
      DINHEIRO_COM_A_LOJA.includes(d.marketplace_orders?.payment_status ?? ""),
    limite,
  );
}

export async function buscarAvisosDeReembolsosParados(): Promise<AvisosDePendencia> {
  const { linhas, truncou } = await lerReembolsosParados();
  return {
    truncou,
    avisos: linhas.map((d) => ({
      id: `devolucao:reembolso:${d.id}`,
      tipo: "devolucao",
      titulo: `Confira o reembolso da devolução ${d.protocolo}`,
      detalhe: `${nomeDe(d.marketplace_orders?.customer_name)} — ${formatCurrency(Number(d.valor_reembolso) || 0)}. Abra a devolução para conferir`,
      quando: d.concluida_em ?? "",
      destino: { view: "admin-devolucoes", id: d.id },
      contaNoCracha: true,
    })),
  };
}

// ---------------------------------------------------------------------------
// 2. Devolução que espera a loja depois de aprovada
// ---------------------------------------------------------------------------

interface DevolucaoAFazer {
  id: string;
  protocolo: string;
  status: string;
  metodo_retorno: string;
  recebida_em: string | null;
  aprovada_em: string | null;
  marketplace_orders: { customer_name: string | null } | null;
}

/** `recebida` (falta concluir) e `aprovada` em que a LOJA faz a coleta. */
function devolucoesAFazer(
  colunas: string,
  opcoes: typeof SO_CONTAR | typeof COM_TOTAL,
) {
  return supabase
    .from("devolucoes")
    .select(colunas, opcoes)
    .or("status.eq.recebida,and(status.eq.aprovada,metodo_retorno.eq.coleta)");
}

export async function contarDevolucoesAFazer(): Promise<number> {
  return contagem(await devolucoesAFazer("id", SO_CONTAR));
}

export async function buscarAvisosDeDevolucoesAFazer(): Promise<AvisosDePendencia> {
  const limite = TETO_DE_PENDENCIAS;
  const resposta = await devolucoesAFazer(
    "id, protocolo, status, metodo_retorno, recebida_em, aprovada_em, marketplace_orders(customer_name)",
    COM_TOTAL,
  )
    .order("created_at", { ascending: true })
    .limit(limite);
  const { linhas, truncou } = fechar<DevolucaoAFazer>(
    resposta as never,
    (d) =>
      d.status === "recebida" ||
      (d.status === "aprovada" && d.metodo_retorno === "coleta"),
    limite,
  );
  return {
    truncou,
    avisos: linhas.map((d) => {
      const recebida = d.status === "recebida";
      const nome = nomeDe(d.marketplace_orders?.customer_name);
      return {
        id: `devolucao:fazer:${d.id}`,
        tipo: "devolucao",
        titulo: recebida
          ? `Devolução ${d.protocolo} recebida: falta concluir`
          : `Devolução ${d.protocolo}: falta fazer a coleta`,
        detalhe: recebida
          ? `${nome} — confira o produto e conclua a devolução`
          : `${nome} — busque o produto e marque como recebido`,
        quando: (recebida ? d.recebida_em : d.aprovada_em) ?? "",
        destino: { view: "admin-devolucoes", id: d.id },
        contaNoCracha: true,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// 3. Pedido cancelado depois de sair: "O produto voltou" por tocar
// ---------------------------------------------------------------------------

interface ProdutoParaVoltar {
  id: string;
  customer_name: string | null;
  status: string;
  cancelled_after_shipping: boolean;
  returned_to_seller_at: string | null;
  updated_at: string;
  pickup_address: string | null;
}

/** A mesma regra de `precisaConfirmarRetornoDoProduto` (tela de Pedidos). */
function produtosParaVoltar(
  colunas: string,
  opcoes: typeof SO_CONTAR | typeof COM_TOTAL,
) {
  return supabase
    .from("marketplace_orders")
    .select(colunas, opcoes)
    .eq("status", "cancelled")
    .eq("cancelled_after_shipping", true)
    .is("returned_to_seller_at", null);
}

export async function contarProdutosParaVoltar(): Promise<number> {
  return contagem(await produtosParaVoltar("id", SO_CONTAR));
}

export async function lerProdutosParaVoltar(limite = TETO_DE_PENDENCIAS) {
  const resposta = await produtosParaVoltar(
    "id, customer_name, status, cancelled_after_shipping, returned_to_seller_at, updated_at, customer_data->>pickup_address",
    COM_TOTAL,
  )
    .order("updated_at", { ascending: true })
    .limit(limite);
  return fechar<ProdutoParaVoltar>(
    resposta as never,
    (p) =>
      p.status === "cancelled" &&
      p.cancelled_after_shipping === true &&
      !p.returned_to_seller_at,
    limite,
  );
}

export async function buscarAvisosDeProdutosParaVoltar(): Promise<{
  avisos: Array<Aviso & { pedidoId: string }>;
  truncou: boolean;
}> {
  const { linhas, truncou } = await lerProdutosParaVoltar();
  return {
    truncou,
    avisos: linhas.map((p) => {
      const retirada = Boolean(p.pickup_address?.trim());
      const nome = nomeDe(p.customer_name);
      return {
        pedidoId: p.id,
        id: `devolucao:voltar:${p.id}`,
        tipo: "devolucao",
        titulo: `Pedido #${numeroDoPedido(p.id)} cancelado: ${retirada ? "falta repor o estoque" : "o produto ainda não voltou"}`,
        detalhe: retirada
          ? `${nome} — o produto não saiu da loja: toque em "O produto voltou" na lista de cancelados`
          : `${nome} — quando ele voltar, toque em "O produto voltou" na lista de cancelados`,
        quando: p.updated_at,
        destino: {
          view: "admin-orders",
          id: p.id,
          noPainelDeCancelados: true,
        },
        contaNoCracha: true,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// 4. Dinheiro de pedido cancelado (o `pago_apos_expirar` tem leitura própria,
//    `@/lib/pagos-depois-do-cancelamento`)
// ---------------------------------------------------------------------------

const PAGAMENTO_A_DEVOLVER = ["pago", "recebido_na_entrega"];
/** Fora do que ainda espera o produto voltar. */
const SEM_PRODUTO_NA_RUA =
  "cancelled_after_shipping.eq.false,returned_to_seller_at.not.is.null";

interface PedidoComDinheiro {
  id: string;
  customer_name: string | null;
  total: number | null;
  valor_estornado: number | null;
  status: string;
  payment_status: string | null;
  payment_method: string | null;
  cancelled_after_shipping: boolean | null;
  returned_to_seller_at: string | null;
  updated_at: string;
  devolucoes: Array<{
    status: string;
    reembolso_manual: boolean;
    valor_reembolso: number | null;
  }> | null;
}

/** A mesma conta de "Devolver agora" (total − já devolvido por fora e pelo MP). */
function paraRegua(p: PedidoComDinheiro) {
  const porDevolucao = (p.devolucoes ?? []).reduce(
    (soma, d) =>
      d.status === "concluida" && d.reembolso_manual
        ? soma + Math.round((Number(d.valor_reembolso) || 0) * 100)
        : soma,
    0,
  );
  return {
    total: Number(p.total) || 0,
    valorEstornado: Number(p.valor_estornado) || 0,
    valorDevolvidoPorDevolucao: porDevolucao / 100,
  };
}

/**
 * A ficha só tem a devolução para pagamento pelo app (a mesma condição do
 * `EstornoCard` em `OrderDetail`). Pago na mão, o "Já devolvi ao cliente" está
 * no painel de cancelados da lista, e é para lá que o aviso leva.
 */
function detalheDoDinheiro(s: SituacaoDoPagoDepois, naFicha: boolean): string {
  const falta = formatCurrency(s.valor_a_devolver);
  const botao = 'toque em "Já devolvi ao cliente" na lista de cancelados';
  if (!s.devolucao_conferida) {
    return `${falta} — não deu para conferir se já há devolução em andamento: ${naFicha ? "abra o pedido" : "confira"} antes de devolver`;
  }
  if (s.em_duvida) {
    return `Parte do dinheiro pode já ter saído: ${naFicha ? "abra o pedido e confira" : "confira"} quanto falta antes de devolver`;
  }
  if (s.sem_confirmacao > 0) {
    return `O Mercado Pago não confirmou a devolução: confira ${naFicha ? "no pedido " : ""}antes de devolver por outro meio`;
  }
  if (Math.round(s.valor_a_devolver * 100) < Math.round((s.total ?? 0) * 100)) {
    return `Falta devolver ${falta}: ${naFicha ? "abra o pedido" : `depois ${botao}`}`;
  }
  return naFicha
    ? `${falta} — abra o pedido para devolver`
    : `${falta} — devolva e ${botao}`;
}

function dinheiroDeCancelado(
  colunas: string,
  opcoes: typeof SO_CONTAR | typeof COM_TOTAL,
) {
  return supabase
    .from("marketplace_orders")
    .select(colunas, opcoes)
    .eq("status", "cancelled")
    .in("payment_status", PAGAMENTO_A_DEVOLVER)
    .or(SEM_PRODUTO_NA_RUA);
}

export async function buscarAvisosDeDinheiroADevolver(): Promise<{
  avisos: Array<Aviso & { pedidoId: string }>;
  truncou: boolean;
}> {
  const resposta = await dinheiroDeCancelado(
    "id, customer_name, total, valor_estornado, status, payment_status, payment_method, cancelled_after_shipping, returned_to_seller_at, updated_at, devolucoes(status, reembolso_manual, valor_reembolso)",
    COM_TOTAL,
  )
    .order("updated_at", { ascending: true })
    .limit(TETO_DE_PENDENCIAS);
  const { linhas, truncou } = fechar<PedidoComDinheiro>(
    resposta as never,
    (p) =>
      p.status === "cancelled" &&
      PAGAMENTO_A_DEVOLVER.includes(p.payment_status ?? "") &&
      !(p.cancelled_after_shipping && !p.returned_to_seller_at),
    TETO_DE_PENDENCIAS,
  );
  const candidatos = linhas.filter((p) => valorDevolverAgora(paraRegua(p)) > 0);
  // Falhou = `null`: o aviso aparece sem mandar devolver.
  const ledger =
    candidatos.length > 0
      ? await lerEstornosDosPedidos(candidatos.map((p) => p.id))
      : null;

  const avisos: Array<Aviso & { pedidoId: string }> = [];
  for (const p of candidatos) {
    const regua = paraRegua(p);
    const lido = ledger?.get(p.id);
    const conferido = lido?.tipo === "conferido" ? lido : null;
    const situacao: SituacaoDoPagoDepois = {
      total: regua.total,
      valor_a_devolver: conferido
        ? valorDevolverAgoraDescontandoLedger(regua, conferido)
        : valorDevolverAgora(regua),
      em_andamento: conferido ? conferido.pedidoPeloApp + conferido.sistema : 0,
      sem_confirmacao: conferido?.semConfirmacao ?? 0,
      devolucao_conferida: Boolean(conferido),
      em_duvida: conferido?.emDuvida ?? false,
    };
    // Devolução só em andamento não pede nada: some quando termina.
    if (!pagoDepoisPedeAcao(situacao)) continue;
    const nome = (p.customer_name ?? "").trim();
    const naFicha =
      p.payment_method === "online" && p.payment_status === "pago";
    const conferir =
      !situacao.devolucao_conferida ||
      situacao.em_duvida ||
      situacao.sem_confirmacao > 0;
    avisos.push({
      pedidoId: p.id,
      id: `pago_depois:devolver:${p.id}`,
      tipo: "pago_depois",
      titulo: `Pedido #${numeroDoPedido(p.id)}${nome ? ` de ${nome}` : ""} cancelado: ${conferir ? "confira a devolução do dinheiro" : "devolva o dinheiro"}`,
      detalhe: detalheDoDinheiro(situacao, naFicha),
      quando: p.updated_at,
      destino: {
        view: "admin-orders",
        id: p.id,
        ...(naFicha ? {} : { noPainelDeCancelados: true as const }),
      },
      contaNoCracha: true,
    });
  }
  return { avisos, truncou };
}

/**
 * Para a bolinha do sino. Antes, uma contagem `head` barata: sem pedido
 * cancelado e pago (quase toda loja), nada mais se lê. Lista cortada conta
 * pelo menos 1.
 */
export async function contarDinheiroADevolver(): Promise<number> {
  if (contagem(await dinheiroDeCancelado("id", SO_CONTAR)) === 0) return 0;
  const { avisos, truncou } = await buscarAvisosDeDinheiroADevolver();
  return truncou ? Math.max(avisos.length, 1) : avisos.length;
}
