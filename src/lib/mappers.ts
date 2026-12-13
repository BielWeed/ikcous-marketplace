import { nomeOuReserva, nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import type {
  Address,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Product,
  ProductVariant,
} from "@/types";
import type { Database } from "@/types/database.types";

// ProductRow removed as it was unused following view-aware refactor
type VariantRow = Database["public"]["Tables"]["product_variants"]["Row"];
type OrderRow = Database["public"]["Tables"]["marketplace_orders"]["Row"];
type OrderItemRow =
  Database["public"]["Tables"]["marketplace_order_items"]["Row"];

function extractProductImages(row: any): string[] {
  // `imagem_urls` é o DEFAULT `[]` da coluna com frequência: lista vazia (ou só
  // de entradas vazias) não pode apagar a capa em `imagem_url`. Vale a primeira
  // lista que tiver foto de verdade, na ordem imagem_urls, images, imagem_url.
  const listas: unknown[] = [row.imagem_urls, row.images, [row.imagem_url]];
  const sanitizedImages: string[] =
    listas
      .map((lista) =>
        Array.isArray(lista)
          ? lista.filter(
              (img: any): img is string =>
                typeof img === "string" && img.trim() !== "",
            )
          : [],
      )
      .find((lista) => lista.length > 0) ?? [];

  /*
    NÃO VOLTE A GRAMPEAR PRODUTO AQUI (CATALOGO-100, #44).

    Havia, exatamente neste ponto — ANTES de olhar `sanitizedImages` —, um
    `if (name?.includes("Aliança Luxo"))` que devolvia uma imagem hospedada na
    Amazon. Qualquer produto com esse nome tinha a foto trocada, ignorando a que
    a lojista subiu pelo painel.

    Este arquivo é um tradutor entre o formato do banco e o formato do app: o
    que ele decide vale para TODO produto de TODA loja, e este repositório é o
    molde que se clona por cliente. Um caso especial escrito aqui viaja junto e
    aparece na loja de alguém que nunca ouviu falar dele.

    A trava está em tests/front/mappers.test.ts.
  */
  if (sanitizedImages.length > 0) {
    return sanitizedImages;
  }
  return ["https://placehold.co/600x400?text=Sem+Imagem"];
}

/**
 * Converte número ou texto numérico em número finito (normalizando -0 para 0).
 * Rejeita null/undefined, texto vazio ou só de espaços, NaN, ±Infinity,
 * booleanos, arrays e objetos para evitar coerções silenciosas como Number("") === 0.
 */
function parseNumeroFinito(valor: unknown): number | undefined {
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) return undefined;
    return valor === 0 ? 0 : valor;
  }
  if (typeof valor === "string") {
    if (valor.trim() === "") return undefined;
    const n = Number(valor);
    if (!Number.isFinite(n)) return undefined;
    return n === 0 ? 0 : n;
  }
  return undefined;
}

function extractProductDimensions(row: any) {
  return {
    weightKg: parseNumeroFinito(row.peso_kg),
    widthCm: parseNumeroFinito(row.largura_cm),
    heightCm: parseNumeroFinito(row.altura_cm),
    lengthCm: parseNumeroFinito(row.comprimento_cm),
  };
}

/**
 * Maps a database product row to the application Product interface
 */
export function mapProductFromDB(
  row: any, // Accepts both raw DB row and View row
): Product {
  try {
    if (!row) throw new Error("Product row is null");

    // Support both Table (nome, preco_venda, etc) and View (name, price, etc)
    const name = row.nome || row.name || "Produto sem nome";
    const price =
      parseNumeroFinito(row.preco_venda) ?? parseNumeroFinito(row.price) ?? 0;
    const description = row.descricao || row.description || "";
    const rawCusto = row.custo ?? row.cost_price;
    const costPrice = parseNumeroFinito(rawCusto);
    const stock = parseNumeroFinito(row.estoque ?? row.stock) ?? 0;

    const images = extractProductImages(row);
    const category = row.categoria || row.category || "Geral";
    const isActive = row.ativo ?? row.is_active ?? true;
    const freeShipping = !!(row.frete_gratis ?? row.free_shipping);
    const isBestseller = !!(row.is_bestseller ?? row.is_bestseller); // Same name usually

    const { weightKg, widthCm, heightCm, lengthCm } =
      extractProductDimensions(row);

    const createdAt =
      row.data_cadastro || row.created_at || "1970-01-01T00:00:00.000Z";
    const updatedAt = row.ultima_atualizacao || row.updated_at || createdAt;
    const createdTime = new Date(createdAt).getTime();

    // Quem manda no catálogo é a lojista: o nome vem exatamente como ela
    // cadastrou, sem reescrita silenciosa no código. Já existiu um `if` aqui
    // trocando "boobie goods"/"Boobie Goods" por "Bobbie Goods".

    const variantStock =
      Array.isArray(row.product_variants) &&
      row.product_variants.some((v: any) => v.active)
        ? row.product_variants.reduce(
            (acc: number, v: any) =>
              acc +
              (v.active ? (parseNumeroFinito(v.stock_increment) ?? 0) : 0),
            0,
          )
        : stock;

    const parsedOriginalPrice = parseNumeroFinito(row.preco_original);
    const originalPrice =
      parsedOriginalPrice !== undefined && parsedOriginalPrice > 0
        ? parsedOriginalPrice
        : undefined;

    return {
      id: row.id,
      name,
      description,
      price,
      costPrice,
      originalPrice,
      images,
      category,
      stock: variantStock,
      estoqueMinimo: parseNumeroFinito(row.estoque_minimo) ?? null,
      sold: Number(row.sold) || 0,
      isActive,
      isBestseller,
      freeShipping,
      createdAt,
      updatedAt,
      createdTime,
      // Sem avaliação nenhuma o padrão é 5 estrelas; mas nota 0 de quem JÁ
      // tem avaliações é nota real e não pode virar 5.
      rating:
        row.rating != null && (row.rating || Number(row.review_count) > 0)
          ? Number(row.rating)
          : 5,
      reviewCount: row.review_count ? Number(row.review_count) : 0,
      tags: Array.isArray(row.tags) ? row.tags : [],
      metaTitle: row.meta_title || undefined,
      metaDescription: row.meta_description || undefined,
      sku: row.codigo || row.sku || undefined,
      codigoBarras: row.codigo_barras || undefined,
      variants: Array.isArray(row.product_variants)
        ? row.product_variants.map(mapVariantFromDB)
        : [],
      weightKg,
      widthCm,
      heightCm,
      lengthCm,
    };
  } catch (err) {
    console.error("[Mapper] Critical error mapping product:", err, row);
    return {
      id: row?.id || `error-${Date.now()}`,
      name: "Erro ao carregar",
      description: "",
      price: 0,
      costPrice: 0,
      images: ["https://placehold.co/600x400?text=Erro+de+Dados"],
      category: "Erro",
      stock: 0,
      sold: 0,
      isActive: false,
      isBestseller: false,
      freeShipping: false,
      createdAt: "1970-01-01T00:00:00.000Z",
      createdTime: 0,
      rating: 0,
      reviewCount: 0,
      tags: [],
      variants: [],
    };
  }
}

function parsePriceOverride(valor: unknown): number | undefined {
  if (typeof valor === "number") {
    if (!Number.isFinite(valor) || valor < 0) return undefined;
    return valor === 0 ? 0 : valor;
  }
  if (typeof valor === "string") {
    if (valor.trim() === "") return undefined;
    const n = Number(valor);
    if (!Number.isFinite(n) || n < 0) return undefined;
    return n === 0 ? 0 : n;
  }
  return undefined;
}

/**
 * Maps a database variant row to the application ProductVariant interface
 */
export function mapVariantFromDB(row: VariantRow): ProductVariant {
  return {
    id: row.id,
    productId: row.product_id,
    sku: row.sku || undefined,
    codigoBarras: row.codigo_barras || undefined,
    name: row.name || "Padrão",
    value: row.value || "",
    stockIncrement: Number(row.stock_increment) || 0,
    // Laudo 31/08 (menor E, achado BLOQUEANTE da revisão do PR #370): o
    // `? :` tratava override ZERO como ausência — o zero do banco virava
    // undefined ANTES de chegar a `precoVendido`, e a variação-brinde volta
    // a ser exibida pelo preço cheio depois de qualquer recarga. Só
    // null/undefined, texto vazio/inválido ou número negativo/não-finito é
    // ausência de verdade; 0 e "0" continuam sendo brinde válido.
    priceOverride: parsePriceOverride(row.price_override),
    active: row.active ?? true,
    imageUrl: (row as any).image_url || undefined,
  };
}

/** customer_data sem o CPF do destinatário — ver o uso em mapOrderFromDB. */
function semCpf(dados: Record<string, unknown>): Record<string, unknown> {
  const { cpf: _cpfFicaNoBanco, ...resto } = dados;
  return resto;
}

/**
 * Endereço da loja gravado no pedido de RETIRADA NA LOJA (aparado), ou "" se
 * o pedido é de entrega. Fonte única da regra "este pedido é retirada": o
 * mapper e quem lê a linha crua do banco (realtime do painel) usam esta.
 */
export function enderecoDeRetiradaDoCustomerData(
  customerData: unknown,
): string {
  const pickup = (customerData as { pickup_address?: unknown } | null)
    ?.pickup_address;
  return typeof pickup === "string" ? pickup.trim() : "";
}

/**
 * Maps a database order row to the application Order interface
 */
export function mapOrderFromDB(
  row: OrderRow & {
    items?: OrderItemRow[];
    address?: Address;
    cancelado_por_falta_de_confirmacao?: unknown;
  },
): Order {
  const customerData = (row.customer_data as any) || {};

  // O endereço do pedido é o da COMPRA (laudo 02/09, achado #4 — onda 2):
  // o snapshot gravado no `customer_data` (`addressData`, ou `address`-objeto —
  // o formato que a RPC create_marketplace_order_v24 grava em
  // jsonb_build_object('address', p_address_data)) é verdade de compra e vence
  // SEMPRE. Antes, o JOIN vivo (`row.address`, o endereço ATUAL do perfil)
  // vinha primeiro: editar/apagar o endereço no perfil reescrevia/apagava o
  // "Endereço de Entrega" de pedido antigo — comprovante e mediação de disputa
  // perdiam a verdade. Sem snapshot, o JOIN continua sendo usado
  // (comportamento de hoje preservado). Prendado por
  // tests/front/mappers-endereco-snapshot-vence.test.ts.
  // RETIRADA NA LOJA (migration 20261169000000): a RPC grava o retrato do
  // endereço da loja em `customer_data.pickup_address` SÓ quando o pedido é
  // `store-pickup` (e só aceita a retirada com endereço preenchido). É o
  // único marcador persistido — vale o retrato, nunca o endereço atual da
  // loja (a loja pode mudar de endereço depois).
  const enderecoDeRetirada = enderecoDeRetiradaDoCustomerData(customerData);

  const addressSource =
    customerData.addressData ||
    (typeof customerData.address === "object" ? customerData.address : null) ||
    row.address ||
    customerData ||
    {};

  // QUEM VAI RECEBER (migration 20261399997000): o nome que a cliente digitou no endereço da compra. Só o RETRATO do
  // pedido conta (`addressData` ou `address`-objeto), nunca o JOIN `row.address`: no pedido sem retrato o endereço vivo
  // da conta pode ter sido editado depois da compra, e não há como saber que nome estava lá NA compra.
  const retrato =
    customerData.addressData ||
    (typeof customerData.address === "object" ? customerData.address : null);
  const recipientName =
    typeof retrato?.recipient_name === "string"
      ? retrato.recipient_name.trim()
      : "";

  return {
    id: row.id,
    userId: row.user_id || undefined,
    customer: {
      // CPF DO DESTINATÁRIO (migration 20261172): `customer_data.cpf` fica
      // no BANCO (quem consome é a etiqueta, no servidor). O pedido mapeado
      // aqui vai para o cache de pedidos no `localStorage` (useOrders), e
      // CPF nunca entra em storage do navegador — por isso ele é retirado
      // do espalhamento. Nenhuma tela lê `customer.cpf`.
      ...semCpf(customerData),
      // Nome só de espaços (pedido antigo) é nome em branco: o `||` o
      // tomava por nome e a mensagem de WhatsApp abria "Olá    !".
      name: nomeOuReserva(
        nomeTemConteudoVisivel(row.customer_name)
          ? row.customer_name
          : typeof customerData?.name === "string"
            ? customerData.name
            : "",
        "Cliente",
      ),
      whatsapp: customerData?.whatsapp || customerData?.phone || "",
      address:
        addressSource.street ||
        customerData.address_text ||
        (typeof customerData.address === "string"
          ? customerData.address
          : "") ||
        "",
      number: addressSource.number || customerData.number || "",
      complement: addressSource.complement || customerData.complement || "",
      neighborhood:
        addressSource.neighborhood || customerData.neighborhood || "",
      city: addressSource.city || customerData.city || "",
      state: addressSource.state || customerData.state || "",
      cep: addressSource.cep || customerData.cep || "",
      reference: addressSource.reference || customerData.reference || "",
      ...(recipientName ? { recipientName } : {}),
    },
    items:
      row.items?.map((item) => {
        const productData = (item as any).product;
        // O join veio (a chave existe) e o produto não: excluído ou pausado.
        const produtoNaoVisivel = "product" in item && productData == null;
        const fallbackImage =
          productData?.imagem_urls && productData.imagem_urls.length > 0
            ? productData.imagem_urls[0]
            : productData?.imagem_url || item.image_url || "";

        return {
          // Só quando a linha veio do banco com o id (a folha de devolução liga
          // por ele); sem id a chave nem existe, como era antes.
          ...(item.id ? { id: item.id } : {}),
          productId: item.product_id || "",
          variantId: item.variant_id || undefined,
          ...(item.variacao_nome_na_compra != null &&
          item.variacao_valor_na_compra != null
            ? {
                variacaoNomeNaCompra: item.variacao_nome_na_compra,
                variacaoValorNaCompra: item.variacao_valor_na_compra,
              }
            : {}),
          name: item.product_name || "",
          price: Number(item.price || 0),
          quantity: Number(item.quantity || 1),
          image: fallbackImage,
          ...(produtoNaoVisivel ? { productVisible: false } : {}),
        };
      }) || [],
    total: Number(row.total ?? (row as any).total_amount ?? 0),
    subtotal: Number(row.subtotal || 0),
    shipping: Number(row.shipping || 0),
    discount: Number(row.discount || 0),
    paymentMethod: (row.payment_method as PaymentMethod) || "cash",
    metodoOnline: (row.metodo_online as Order["metodoOnline"]) ?? null,
    parcelas: row.parcelas ?? null,
    gatewayPaymentId: row.gateway_payment_id ?? null,
    // Fiel à coluna: `null` continua `null`, não vira "sem_cobranca" aqui.
    // Quem traduz é o PaymentStatusBadge (src/components/admin/orders/OrderStatusBadge.tsx).
    paymentStatus: row.payment_status as PaymentStatus | null,
    ...(row.expires_at ? { expiraEm: row.expires_at } : {}),
    status: (row.status as OrderStatus) || "pending",
    ...(row.cancelado_por_falta_de_confirmacao === true
      ? { canceladoPorFaltaDeConfirmacao: true }
      : {}),
    notes: row.notes || undefined,
    couponCode: row.coupon_code || undefined,
    trackingCode: row.tracking_code || undefined,
    shippingLabelId: row.shipping_label_id || undefined,
    shippingLabelUrl: row.shipping_label_url || undefined,
    // Colunas da migration 20260970000000 (Task 1, em paralelo): ainda não
    // regeneradas em database.types.ts, por isso o cast — igual ao total_amount acima.
    cancelledAfterShipping: (row as any).cancelled_after_shipping === true,
    returnedToSellerAt: (row as any).returned_to_seller_at ?? null,
    // Colunas da migration 20261020000000: ainda não regeneradas em
    // database.types.ts, por isso o cast — igual às duas linhas acima.
    pagamentoRecebidoEm: (row as any).pagamento_recebido_em ?? null,
    pagamentoRecebidoPor: (row as any).pagamento_recebido_por ?? null,
    // Colunas da migration 20261160000000 (canal da venda, PDV). Ao contrário
    // das quatro linhas acima, estas duas JÁ estão tipadas em OrderRow, então
    // o acesso é direto: o compilador é a trava se a coluna mudar de nome.
    // Qualquer valor fora de "presencial" (inclusive ausência) vira "online".
    // get_orders_by_otp_v2 não devolve a coluna, mas a venda de balcão grava
    // `customer_data.canal` (20261280000000) e esse campo chega: vale também.
    canal:
      row.canal === "presencial" || customerData.canal === "presencial"
        ? "presencial"
        : "online",
    vendedorId: row.vendedor_id ?? null,
    shippingOptionId:
      typeof customerData.shipping_option_id === "string"
        ? customerData.shipping_option_id
        : null,
    retiradaNaLoja: enderecoDeRetirada !== "",
    enderecoDeRetirada: enderecoDeRetirada || null,
    // Retirada sem retrato do endereço: o que estiver em `customer` saiu do
    // JOIN `row.address`, o cadastro de HOJE (ver Order.enderecoDoCadastroAtual).
    ...(enderecoDeRetirada !== "" && !retrato && row.address
      ? { enderecoDoCadastroAtual: true }
      : {}),
    // Achado 1 da revisão de 26/09/2026 (rodada 2): coluna de
    // get_admin_orders_cancelados_recentes (20261175000000, ainda não
    // regenerada em database.types.ts, por isso o cast — igual às colunas
    // acima). Ausente nos demais carregadores de pedido (cache antigo,
    // outras RPCs) — o valor 0 é o correto ali: nada devolvido por devolução.
    valorDevolvidoPorDevolucao: Number(
      (row as any).valor_devolvido_por_devolucao ?? 0,
    ),
    // Achado A4 (revisão 26/09/2026, rodada 3): o "Devolver agora" também
    // precisa saber o que já saiu pelo ledger CONFIRMADO (order_refunds
    // concluído), não só pela devolução manual — coluna real da tabela,
    // sem cast (diferente da de cima, que só existe nesta RPC).
    valorEstornado: Number(row.valor_estornado ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
