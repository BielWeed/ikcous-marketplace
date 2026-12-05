// @ts-nocheck
/**
 * AVISO AO LOJISTA: "o cliente cancelou o pedido" (14/10/2026).
 *
 * O DEFEITO. O cliente cancela pelo botão "Cancelar Pedido" e a loja não sabia:
 * nem push, nem item no sino. O pedido pago e não enviado tem a devolução do
 * dinheiro aberta na hora e feita pela rotina de 10 minutos sem ninguém
 * clicar; o lojista, sem saber, podia comprar etiqueta e despachar produto
 * cujo dinheiro já voltou.
 *
 * ONDE ISTO RODA, E POR QUÊ AQUI. Dentro da `reconciliar-pagamentos` (a rotina
 * de 10 minutos, canal com segredo próprio), num passo separado:
 *   - o banco não sabe mandar push (a chave VAPID só existe na edge) e o
 *     `pg_net` saiu da casa de propósito (20260820000100), então gatilho no
 *     banco não é opção;
 *   - o aviso de pedido novo vem do NAVEGADOR (`notify-new-order`); aqui o
 *     navegador é o do cliente, que pode fechar a aba — não serve de gatilho;
 *   - a rotina já tem o mecanismo do aviso ao lojista (`avisarAdminUmaVez`,
 *     reserva em `avisos_ao_lojista`, push a todo `role = 'admin'`).
 * O PREÇO, dito na cara: o aviso chega em até 10 minutos depois do clique.
 *
 * COMO DETECTA. Pelo HISTÓRICO do pedido (`marketplace_order_history`), que a
 * `pedido__mudar_status` — o ponto único do cancelamento, pelo painel, pelo
 * app do cliente e pela edge que anula a cobrança — grava com `created_by` =
 * quem cancelou. É "cliente" quando: a linha é de status `cancelled` (e não
 * um re-cancelamento), `created_by` é o próprio DONO do pedido, esse usuário
 * não é admin (admin que compra na própria loja não é "cliente cancelando"), o
 * pedido segue cancelado, e o pagamento entrou (pago, pago depois de
 * expirar, já estornado ou recebido na entrega) OU o pedido não tinha
 * pagamento online (nulo ou vazio: pagar na entrega) e o produto ainda não
 * saiu — a mesma regra do sino
 * do painel (`src/utils/avisos-do-lojista.ts`). Expiração do PIX e recusa
 * cancelam pedido com pagamento online NÃO pago e não avisam.
 *
 * `estornado` conta como pago de propósito: o passo do estorno (mais abaixo,
 * na mesma rotina) pode devolver o dinheiro ANTES de uma nova rodada deste
 * passo ter chance de avisar (se uma rodada falhou); sem isso o aviso morreria
 * em silêncio justo no caso em que o dinheiro já voltou.
 *
 * IDEMPOTÊNCIA. A chave é por EVENTO, não por pedido: `cancelado_pelo_cliente:
 * <id da linha do histórico>`. A mesma linha vista de novo (rotina rodando duas
 * vezes, reentrada) pede a mesma chave e a reserva segura o duplicado; o
 * cliente que reativou e cancelou de novo gerou OUTRA linha e avisa de novo.
 *
 * JANELA DE 2 H (lote-790; antes, 24 h). Se nenhum admin tem push, a reserva é
 * solta e a rotina tenta de novo a cada 10 minutos — sem janela, para sempre. Com
 * 24 h, o dia em que a lojista ligava o push virava uma rajada de "Cliente
 * cancelou" de pedidos de horas atrás, que ela já tinha visto no sino do painel.
 * Aviso de cancelamento só serve enquanto ainda dá tempo de não separar nem
 * despachar: depois de 2 h, fica o sino do painel, que mostra o cancelamento
 * por 24 h (`JANELA_DE_CANCELAMENTO_HORAS` em `src/utils/avisos-do-lojista.ts`).
 *
 * O QUE O AVISO CARREGA: só número, valor e nome do cliente (como o pedido
 * novo). Nada de CPF, endereço, telefone ou e-mail.
 *
 * Quem chama trata a falha deste módulo em try próprio: o aviso é um efeito, e
 * uma falha aqui nunca pode atrapalhar pagamento nem estorno.
 */
import { codigoSeguroDoErro } from "./erro-seguro.ts";
import { etiquetasCanceladasNoHistorico } from "./etiqueta-cancelada-no-historico.ts";
import { formatarBRL, numeroDoPedido } from "./pedido.ts";

export type Aviso = { title: string; body: string; url: string };

/** Quanto tempo depois do cancelamento a rotina ainda tenta avisar (lote-790: 2 h). */
export const JANELA_HORAS = 2;
/**
 * Quanto a rotina ESPERA o passo inteiro (leituras + todos os pushes), em ms.
 * O push service pode aceitar a conexao e nao responder, e o `fetch` do
 * web-push nao tem teto: sem este limite o passo prenderia a fila de estornos
 * que vem logo depois. Limite no passo todo, e nao por aviso, para o tempo
 * total nao crescer com o numero de eventos. Passado o teto o passo segue em
 * segundo plano (`comTempoLimite`) e a reserva do aviso expira sozinha.
 */
export const TETO_DO_PASSO_MS = 10000;
/** Teto de linhas de histórico lidas por rodada (as mais recentes primeiro). */
export const LIMITE_POR_RODADA = 100;

/** `pago_apos_expirar` e `estornado` entram: ver o cabeçalho. */
const PAGAMENTO_QUE_ENTROU = ["pago", "pago_apos_expirar", "estornado", "recebido_na_entrega"];
const DEVOLUCAO_COMBINADA = "devolução combinada com a cliente";
/**
 * 27/11/2026 (caça): a cliente pode cancelar pedido em `processing` que JÁ TEM
 * etiqueta paga no Melhor Envio (`shipping_label_id`). Cancelar o pedido não
 * cancela a etiqueta: o saldo segue gasto, e o pacote pode já estar no correio
 * mesmo com o pedido ainda em `processing`. Só entra quando o produto NÃO saiu
 * pelo que o app sabe (no "já saiu" a etiqueta já foi usada). Mesma frase do
 * sino do painel (`src/utils/avisos-do-lojista.ts`); mudou aqui, mude lá.
 * Etiqueta que o histórico de envio já viu CANCELADA no Melhor Envio não leva
 * a frase (`etiqueta-cancelada-no-historico.ts`): o valor já voltou.
 */
export const FRASE_DA_ETIQUETA_PAGA =
  "Esse pedido já tinha etiqueta de envio: se ainda não postou, cancele a etiqueta no Melhor Envio para recuperar o valor; se já postou, fale com a cliente.";

export type ResumoDosCancelamentos = {
  candidatos: number;
  avisados: number;
  ignorados: number;
  falhas: number;
};

const SEM_RESUMO: ResumoDosCancelamentos = { candidatos: 0, avisados: 0, ignorados: 0, falhas: 0 };

/**
 * O texto do aviso não promete o que o banco não faz:
 *   - já enviado: a devolução do dinheiro é manual e só depois do produto voltar;
 *   - retirada com histórico de saída: a loja só precisa confirmar o retorno se estiver pendente;
 *   - recebido na entrega: devolução combinada com a cliente;
 *   - pago depois do cancelamento: não há devolução aberta por este caminho;
 *   - pago e não enviado: o banco abre a devolução e a rotina a faz sozinha.
 * E, se o produto não saiu mas a etiqueta já tinha sido paga, a frase da
 * etiqueta (`FRASE_DA_ETIQUETA_PAGA`) vem depois da orientação — menos quando
 * o id dela está em `etiquetasCanceladas` (o histórico de envio já a viu
 * cancelada no Melhor Envio). Sem o conjunto, nenhuma conta como cancelada.
 */
export function montarAvisoDeCancelamento(
  pedido: {
    id: string;
    customer_name?: unknown;
    total?: unknown;
    total_amount?: unknown;
    payment_status?: unknown;
    cancelled_after_shipping?: unknown;
    pickup_address?: unknown;
    returned_to_seller_at?: string | null;
    shipping_label_id?: unknown;
  },
  historico: { old_status?: unknown },
  etiquetasCanceladas: ReadonlySet<string> = new Set(),
): Aviso {
  const valor = pedido.total ?? pedido.total_amount;
  const cliente = String(pedido.customer_name ?? "").trim() || "cliente sem nome";
  const estavaNaEtapaDeSaida = historico.old_status === "shipping";
  const jaSaiu = estavaNaEtapaDeSaida ||
    pedido.cancelled_after_shipping === true;
  const retiradaComHistoricoDeSaida = jaSaiu &&
    typeof pedido.pickup_address === "string" &&
    pedido.pickup_address.trim() !== "";
  const recebidoNaEntrega = pedido.payment_status === "recebido_na_entrega";
  const frase = !pedido.payment_status && !jaSaiu
    ? "sem pagamento pelo app: não separe nem envie"
    : retiradaComHistoricoDeSaida
    ? `${
      estavaNaEtapaDeSaida
        ? "o pedido estava pronto para retirada"
        : "pedido de retirada na loja"
    }: ${
      pedido.returned_to_seller_at
        ? "o retorno do produto já foi confirmado no painel"
        : 'confirme que o produto está na loja antes de tocar em "O produto voltou"'
    }`
    : jaSaiu && !(recebidoNaEntrega && pedido.returned_to_seller_at)
    ? "pago, o produto já saiu: avise o transporte"
    : recebidoNaEntrega
    ? ""
    : pedido.payment_status === "pago_apos_expirar"
    ? "pago depois do cancelamento: confira o pedido"
    : "pago, o reembolso é automático";
  const orientacao = recebidoNaEntrega
    ? (frase ? `${frase}; ${DEVOLUCAO_COMBINADA}` : DEVOLUCAO_COMBINADA)
    : frase;
  const tinhaEtiquetaPaga = !jaSaiu &&
    typeof pedido.shipping_label_id === "string" &&
    pedido.shipping_label_id.trim() !== "" &&
    !etiquetasCanceladas.has(pedido.shipping_label_id);
  return {
    title: "Cliente cancelou o pedido",
    body: `${numeroDoPedido(pedido.id)} · ${formatarBRL(valor)} · ${cliente} — ${orientacao}${
      tinhaEtiquetaPaga ? `. ${FRASE_DA_ETIQUETA_PAGA}` : ""
    }`,
    url: `/admin-orders?id=${encodeURIComponent(pedido.id)}`,
  };
}

/**
 * Etiquetas já canceladas no Melhor Envio, por pedido, lidas do histórico de
 * envio — só dos pedidos que TÊM etiqueta (sem nenhum, nem lê). Falha aqui NÃO
 * derruba o aviso: o cancelamento do cliente é o recado principal, e sem
 * saber se a etiqueta foi cancelada o lado seguro é manter "cancele a
 * etiqueta" (o pior caso é a lojista conferir uma etiqueta já cancelada).
 */
async function lerEtiquetasCanceladas(
  supabase: any,
  pedidos: Array<{ id: string; shipping_label_id?: unknown }>,
  rotulo: string,
): Promise<Map<string, Set<string>>> {
  const porPedido = new Map<string, Set<string>>();
  const comEtiqueta = pedidos
    .filter((p) => typeof p.shipping_label_id === "string" && p.shipping_label_id.trim() !== "")
    .map((p) => p.id);
  if (comEtiqueta.length === 0) return porPedido;
  try {
    const { data, error } = await supabase
      .from("order_shipping_events")
      .select("order_id, event_type, payload")
      .in("order_id", comEtiqueta)
      .eq("event_type", "rastreio_consultado");
    if (error) throw error;
    const eventosPorPedido = new Map<string, unknown[]>();
    for (const evento of data ?? []) {
      const lista = eventosPorPedido.get(evento.order_id) ?? [];
      lista.push(evento);
      eventosPorPedido.set(evento.order_id, lista);
    }
    for (const [pedidoId, eventos] of eventosPorPedido) {
      porPedido.set(pedidoId, etiquetasCanceladasNoHistorico(eventos));
    }
  } catch (erro) {
    console.error(`${rotulo}: leitura do histórico de envio falhou; o aviso mantém a frase da etiqueta`, {
      erro: codigoSeguroDoErro(erro),
    });
  }
  return porPedido;
}

export async function avisarCancelamentosDoCliente(args: {
  supabase: any;
  /** `avisarAdminUmaVez` já amarrado ao push: nunca lança. */
  avisar: (chave: string, aviso: Aviso) => Promise<void>;
  agora?: () => number;
  rotulo?: string;
}): Promise<ResumoDosCancelamentos> {
  const { supabase, avisar } = args;
  const rotulo = args.rotulo ?? "reconciliar-pagamentos";
  const agora = args.agora ? args.agora() : Date.now();
  const desde = new Date(agora - JANELA_HORAS * 3600 * 1000).toISOString();

  const { data: linhas, error: erroHistorico } = await supabase
    .from("marketplace_order_history")
    .select("id, order_id, old_status, created_by, created_at")
    .eq("new_status", "cancelled")
    .not("created_by", "is", null)
    .gte("created_at", desde)
    .order("created_at", { ascending: false })
    .limit(LIMITE_POR_RODADA);
  if (erroHistorico) throw erroHistorico;

  const candidatos = linhas ?? [];
  if (candidatos.length === 0) return { ...SEM_RESUMO };

  const idsDosPedidos = [...new Set(candidatos.map((l) => l.order_id))];
  const idsDosAutores = [...new Set(candidatos.map((l) => l.created_by))];

  const { data: pedidos, error: erroPedidos } = await supabase
    .from("marketplace_orders")
    .select(
      "id, user_id, customer_name, total, total_amount, payment_status, status, cancelled_after_shipping, returned_to_seller_at, shipping_label_id, customer_data->>pickup_address",
    )
    .in("id", idsDosPedidos);
  if (erroPedidos) throw erroPedidos;

  // Sem esta leitura não há como excluir o admin: falha lança, ninguém é
  // avisado "no escuro" (e a próxima rodada tenta de novo).
  const { data: perfis, error: erroPerfis } = await supabase
    .from("profiles")
    .select("id, role")
    .in("id", idsDosAutores);
  if (erroPerfis) throw erroPerfis;

  const pedidoPorId = new Map((pedidos ?? []).map((p) => [p.id, p]));
  // Autor sem perfil não é admin por nenhuma das fontes que a `is_admin_atual`
  // exige juntas (auth.users E profiles): só pode cancelar o que é seu.
  const admins = new Set((perfis ?? []).filter((p) => p.role === "admin").map((p) => p.id));

  const canceladasPorPedido = await lerEtiquetasCanceladas(supabase, pedidos ?? [], rotulo);

  const resumo: ResumoDosCancelamentos = { candidatos: candidatos.length, avisados: 0, ignorados: 0, falhas: 0 };

  for (const linha of candidatos) {
    try {
      const pedido = pedidoPorId.get(linha.order_id);
      // Mesma regra do sino do painel (`selecionarCancelamentosDoCliente`): sem
      // pagamento online (nulo/vazio) so avisa se o produto ainda nao saiu.
      const jaSaiu = linha.old_status === "shipping" || pedido?.cancelled_after_shipping === true;
      const pagamentoOk = pedido && (pedido.payment_status
        ? PAGAMENTO_QUE_ENTROU.includes(pedido.payment_status)
        : !jaSaiu);
      const ehCancelamentoDoCliente = pedido &&
        linha.old_status !== "cancelled" &&
        linha.created_by === pedido.user_id &&
        !admins.has(linha.created_by) &&
        pedido.status === "cancelled" &&
        pagamentoOk;
      if (!ehCancelamentoDoCliente) {
        resumo.ignorados++;
        continue;
      }
      await avisar(
        `cancelado_pelo_cliente:${linha.id}`,
        montarAvisoDeCancelamento(pedido, linha, canceladasPorPedido.get(pedido.id)),
      );
      resumo.avisados++;
    } catch (erro) {
      console.error(`${rotulo}: aviso de cancelamento do cliente falhou`, {
        historico: linha.id,
        erro: codigoSeguroDoErro(erro),
      });
      resumo.falhas++;
    }
  }
  return resumo;
}
