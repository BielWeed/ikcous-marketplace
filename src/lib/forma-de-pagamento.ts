// Um rótulo SÓ para a forma de pagamento de um pedido (defeito D4 da
// investigação do balcão, 28/09/2026). Antes, cada tela dizia uma coisa: a
// planilha chamava `card` de "Crédito Seguro" e `online` de "Outro"; a ficha
// do pedido chamava `card` de "Cartão de crédito". O mesmo `payment_method`
// quer dizer coisas diferentes no site e no balcão — por isso o canal entra
// na conta. É só TEXTO de exibição: o valor gravado em
// `marketplace_orders.payment_method` e o filtro de quais pedidos aparecem
// não passam por aqui.
//
// A edge tem a sua própria tabela, em português sem acento, para o e-mail e o
// WhatsApp (`supabase/functions/_shared/pedido.ts`, `rotuloDoPagamento`): é
// outro runtime (Deno) e outro registro de voz (fala com o cliente). As duas
// concordam no que importa — cartão no balcão é "na maquininha", cartão do
// site é "na entrega".

/** Por onde o cliente paga pelo app: PIX ou cartão. */
export type MetodoOnline = "pix" | "cartao";

export interface FormaDoPedido {
  readonly paymentMethod: string | null | undefined;
  /** `marketplace_orders.metodo_online` (pix | credito | debito). A tela de
   * pedidos ainda não o carrega: ausente = "não sei qual foi". */
  readonly metodoOnline?: string | null;
  /** Ramifica por `presencial`, nunca por `online` — ausente é site. */
  readonly canal?: string | null;
  /** Retirada na loja: quem paga na hora de buscar não paga "na entrega". */
  readonly retiradaNaLoja?: boolean | null;
  /** `marketplace_orders.total`. Só decide o caso "sem valor a pagar"
   * (`pedidoSemValorAPagar`); ausente = "não sei", e o rótulo é o de sempre. */
  readonly total?: number | null;
}

/** O que as telas dizem no lugar da forma de pagamento quando a compra fechou
 * em R$ 0,00 (cupom de 100%). Texto de exibição — o servidor segue gravando o
 * pedido como "pagar na entrega" e isto não muda. */
export const ROTULO_SEM_VALOR_A_PAGAR = "Sem valor a pagar";

/**
 * O pedido foi pago no PIX (pelo site, ou gravado com a forma `pix`)? Decide
 * as frases da cliente que não podem falar em cartão nem em contestação: a
 * ficha do pedido e "Meus pedidos". Forma desconhecida não conta como PIX.
 */
export function ePixOnline({
  paymentMethod,
  metodoOnline,
}: {
  readonly paymentMethod: string | null | undefined;
  readonly metodoOnline?: string | null;
}): boolean {
  return (
    paymentMethod === "pix" ||
    (paymentMethod === "online" && metodoOnline === "pix")
  );
}

export function avisoDeJurosDoParcelamento(
  parcelas: number | null | undefined,
) {
  const aviso = "Juros do parcelamento, se houver, vêm na fatura.";
  return parcelas == null
    ? aviso
    : `Parcelado em ${parcelas}x no cartão. ${aviso}`;
}

/**
 * A ÚNICA decisão de "este pedido não tem nada a pagar" nas telas (decisão do
 * dono, 15/10/2026). Em centavos: 0,004 de ponto flutuante é zero, 0,01 não.
 * Total ausente, nulo ou que não é número NUNCA conta — na dúvida o pedido
 * segue com o rótulo de antes, nunca vira "sem valor" por falta de dado.
 */
export function pedidoSemValorAPagar(pedido: {
  readonly total?: number | null;
  readonly subtotal?: number | null;
  readonly discount?: number | null;
  readonly shipping?: number | null;
}): boolean {
  const centavos = (valor: number | null | undefined) =>
    typeof valor === "number" && Number.isFinite(valor)
      ? Math.round(valor * 100)
      : null;
  if (centavos(pedido.total) !== 0) return false;
  // A conta tem de bater: o mapper (`mapOrderFromDB`) devolve `total` 0 para
  // linha SEM a coluna, e isso não pode virar "sem valor a pagar" num pedido
  // que tem produtos e frete. Quando subtotal, desconto e frete existem no
  // objeto, subtotal - desconto + frete tem de dar zero também; se algum
  // faltar, não há o que conferir e vale o total.
  const subtotal = centavos(pedido.subtotal);
  const desconto = centavos(pedido.discount);
  const frete = centavos(pedido.shipping);
  if (subtotal === null || desconto === null || frete === null) return true;
  return subtotal - desconto + frete === 0;
}

/**
 * O momento em que o dinheiro troca de mão nos pedidos que não pagam pelo app:
 * "entrega" ou, quando a cliente vai buscar na loja, "retirada". Só TEXTO — o
 * valor gravado (`recebido_na_entrega`, `payment_method`) é o mesmo nos dois.
 */
export function momentoDoPagamentoNaMao(
  retiradaNaLoja?: boolean | null,
): "entrega" | "retirada" {
  return retiradaNaLoja ? "retirada" : "entrega";
}

function rotuloDoPagamentoPeloSite(metodoOnline: string | null | undefined) {
  switch (metodoOnline) {
    case "pix":
      return "PIX pelo site";
    case "credito":
      return "Cartão de crédito pelo site";
    case "debito":
      return "Cartão de débito pelo site";
    default:
      // Sem `metodo_online` não dá para afirmar PIX: com o cartão ligado na
      // loja, "PIX pelo site" mentiria. "Pagamento pelo site" é verdade
      // sempre — e já não é o "Outro" que não dizia nada.
      return "Pagamento pelo site";
  }
}

export function rotuloDaFormaDoPedido(pedido: FormaDoPedido): string {
  if (pedidoSemValorAPagar(pedido)) return ROTULO_SEM_VALOR_A_PAGAR;
  const noBalcao = pedido.canal === "presencial";
  switch (pedido.paymentMethod) {
    case "cash":
      return "Dinheiro";
    case "pix":
      return "PIX Instantâneo";
    case "card":
      return noBalcao
        ? "Cartão na maquininha"
        : `Cartão na ${momentoDoPagamentoNaMao(pedido.retiradaNaLoja)}`;
    case "online":
      return rotuloDoPagamentoPeloSite(pedido.metodoOnline);
    default:
      return "Outro";
  }
}

/**
 * O rótulo do PAINEL da lojista: o de `rotuloDaFormaDoPedido` e, quando foi
 * cartão de crédito pelo site em mais de uma parcela, " em Nx" no fim. A cliente
 * lê "Parcelado em 3x no cartão" na tela dela; a lojista, que confere a venda
 * com o extrato do Mercado Pago (3 parcelas), precisa ler o mesmo. Débito, PIX,
 * crédito à vista, cartão da entrega e compra de R$ 0,00 ficam EXATAMENTE como
 * em `rotuloDaFormaDoPedido`, que NÃO muda: ele também desenha a tela da cliente.
 * `parcelas` ausente, 1, quebrado ou que não é número não vira "em Nx".
 */
export function rotuloDaFormaDoPedidoParaALojista(
  pedido: FormaDoPedido & { readonly parcelas?: number | null },
): string {
  const rotulo = rotuloDaFormaDoPedido(pedido);
  const { parcelas } = pedido;
  if (
    pedido.paymentMethod !== "online" ||
    pedido.metodoOnline !== "credito" ||
    pedidoSemValorAPagar(pedido) ||
    typeof parcelas !== "number" ||
    !Number.isInteger(parcelas) ||
    parcelas <= 1
  ) {
    return rotulo;
  }
  return `${rotulo} em ${parcelas}x`;
}
