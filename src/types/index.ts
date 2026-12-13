// Tipos do IKCOUS Marketplace - V2
import type { BrandingAssets } from "@/lib/storeIdentity";

export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  /**
   * Preco de custo. `null` e' a lojista limpando o campo de proposito
   * (ADMIN-050, #96) -- distinto de `undefined`, que significa "nao mexi".
   */
  costPrice?: number | null;
  originalPrice?: number | null;
  images: string[];
  category: string;
  stock: number;
  /** Estoque da linha de produtos, preservado antes da soma no Realtime. */
  estoqueDeBase?: number;
  /**
   * Limiar de "estoque baixo" deste produto. Nulo significa "use o padrao do
   * projeto" (5), a mesma regra do KPI Estoque Baixo do painel. ZERO e' uma
   * escolha valida do lojista, nao ausencia — por isso `number | null`, e por
   * isso quem le usa `??`, nunca `||`.
   */
  estoqueMinimo?: number | null;
  sold: number;
  isActive: boolean;
  isBestseller: boolean;
  freeShipping: boolean;
  createdAt: string;
  updatedAt?: string;
  createdTime?: number;
  rating?: number;
  reviewCount?: number;
  tags?: string[];
  variants?: ProductVariant[];
  /**
   * `true` quando a leitura das variações FALHOU ao montar este produto (faixa
   * de recomendações): `variants` vazio aí quer dizer "não sei", não "não
   * tem". O card não adiciona ao carrinho — abre a página do produto, onde a
   * escolha é obrigatória. Ausente = a lista de variações é confiável.
   */
  variantsUnavailable?: boolean;
  metaTitle?: string;
  metaDescription?: string;
  /** `null` = limpar o codigo; `undefined` = nao mexer. Ver [ADMIN-050, #96]. */
  sku?: string | null;
  /** Mesma convencao do sku acima: `null` = limpar o codigo de barras; `undefined` = nao mexer. */
  codigoBarras?: string | null;
  weightKg?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  lengthCm?: number | null;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku?: string;
  codigoBarras?: string;
  name: string;
  value: string;
  stockIncrement: number;
  stock?: number;
  priceOverride?: number;
  active: boolean;
  imageUrl?: string;
}

export interface Category {
  icone?: string | null;
  /** Path SVG escolhido no catálogo do painel (categorias.icone_forma); ganha de `icone`. */
  iconeForma?: string | null;
  id: string;
  name: string;
  slug: string;
  description?: string;
  isActive: boolean;
  createdAt: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  variantId?: string;
  /** Produto de cadastro antigo com DUAS escolhas separadas (cor + tamanho):
   *  `variantId` é a primeira, estas são as demais, na ordem do cadastro.
   *  Ausente na imensa maioria das linhas (src/lib/escolhas-do-item.ts). */
  outrasVariantIds?: string[];
  variantNames?: string;
  /** Epoch ms of the last local mutation — used for offline merge conflict resolution */
  lastModifiedAt?: number;
}

export interface Customer {
  id?: string;
  name: string;
  whatsapp: string;
  cpf?: string;
  email?: string;
  address?: string; // Legacy support or single address string
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  cep?: string;
  reference?: string | null;
  /**
   * Quem vai RECEBER o pedido, quando a cliente digitou um nome no endereço (`customer_data.address.recipient_name`,
   * migration 20261399997000). Só o retrato do pedido conta; ausente em pedido antigo e quando o nome veio vazio.
   * Quem decide se vale mostrar (só quando é outra pessoa) é `quemVaiReceberSeForOutro`.
   */
  recipientName?: string;
  total_spent?: number;
  order_count?: number;
  last_order?: string;
}

export interface UserProfile {
  name: string;
  whatsapp: string;
  email?: string;
  addresses: Address[];
  favoriteProducts: string[];
  orderHistory: string[];
  createdAt: string;
  role?: "admin" | "customer";
}

export interface Address {
  id: string;
  user_id: string;
  name: string; // Apelido do endereço
  recipient_name: string;
  cep: string;
  street: string;
  number: string;
  complement?: string | null;
  neighborhood: string;
  city: string;
  state: string;
  reference?: string | null;
  is_default: boolean | null;
}

export type OrderStatus =
  | "pending"
  | "processing"
  | "shipping"
  | "delivered"
  | "cancelled";
export type PaymentMethod = "pix" | "card" | "cash" | "online";

/**
 * Espelha a CHECK constraint marketplace_orders_payment_status_check, criada
 * na migration 20260807000000. Mudar aqui sem mudar lá (ou o contrário) é como
 * o pedido fica com estado que o banco recusa.
 */
export type PaymentStatus =
  | "aguardando"
  | "pago"
  | "recusado"
  | "expirado"
  | "estornado"
  | "pago_apos_expirar"
  | "recebido_na_entrega";

/**
 * De onde a venda veio. `online` é a loja (checkout); `presencial` é o balcão
 * (PDV). A coluna é `marketplace_orders.canal`, NOT NULL DEFAULT 'online'
 * (migration 20261160000000) — pedido antigo nenhum fica sem canal.
 */
export type CanalDaVenda = "online" | "presencial";

export interface OrderItem {
  /**
   * Id da linha do pedido (`marketplace_order_items.id`). É o que liga esta
   * linha à folha de devolução (`order_item_id`), para dizer a cor/tamanho de
   * cada uma. Ausente em pedido montado no app antes de ir ao banco e em
   * cópia guardada antiga.
   */
  id?: string;
  productId: string;
  variantId?: string;
  variacaoNomeNaCompra?: string | null;
  variacaoValorNaCompra?: string | null;
  name: string;
  price: number;
  quantity: number;
  image: string;
  /**
   * `false` quando a consulta do pedido trouxe o produto (`product`) e ele veio
   * vazio: o produto foi excluído ou está pausado (a leitura só mostra produto
   * ativo), então não há o que avaliar. Ausente quando a consulta nem fez a
   * junção — sem a prova, nada é escondido.
   */
  productVisible?: boolean;
}

export interface Order {
  id: string;
  userId?: string;
  customer: Customer;
  items: OrderItem[];
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  paymentMethod: PaymentMethod;
  /** Cobrança do Mercado Pago ligada ao pedido; `null`/ausente = nenhuma
   * conhecida. */
  gatewayPaymentId?: string | null;
  /** Forma online efetivamente cobrada; ausente em cache antigo. */
  metodoOnline?: "pix" | "credito" | "debito" | null;
  /** Parcelas do crédito (1..12); null quando não gravadas. */
  parcelas?: number | null;
  status: OrderStatus;
  /**
   * Estado da cobrança online (webhook do Mercado Pago). Os 64 pedidos
   * históricos têm `NULL` na coluna, e o mapper é fiel a isso — `null`
   * significa "sem cobrança online", não é traduzido aqui. Ver
   * PaymentStatusBadge para a tradução de exibição.
   */
  paymentStatus?: PaymentStatus | null;
  /** Vencimento da cobrança online, quando presente na leitura. */
  expiraEm?: string;
  /** Motivo público do último cancelamento, vindo da consulta por código. */
  canceladoPorFaltaDeConfirmacao?: boolean;
  notes?: string;
  couponCode?: string;
  createdAt: string;
  updatedAt: string;
  trackingCode?: string;
  /** Id da etiqueta de envio comprada no Melhor Envio; ausente = ainda sem etiqueta. */
  shippingLabelId?: string;
  /** Link de impressão da etiqueta; a edge o grava DEPOIS do id. Ausente = ainda sem link. */
  shippingLabelUrl?: string;
  /** true quando o pedido já estava enviado no momento do cancelamento. */
  cancelledAfterShipping: boolean;
  /** quando o lojista confirmou que o produto voltou. null = ainda não voltou. */
  returnedToSellerAt?: string | null;
  /** Quando a loja confirmou que recebeu o pagamento na entrega. NULL = não confirmado. */
  pagamentoRecebidoEm?: string | null;
  /** Qual admin confirmou o recebimento. */
  pagamentoRecebidoPor?: string | null;
  /**
   * De onde a venda veio. Opcional porque existe `Order` sem a chave em
   * RUNTIME: o cache de pedidos do cliente em localStorage gravado por versão
   * anterior do app é hidratado sem passar pelo mapper (useOrders). Regra para
   * todo consumidor: ramifique por `canal === "presencial"`, nunca por
   * `=== "online"` — ausente é online.
   */
  canal?: CanalDaVenda;
  /** Qual admin registrou a venda no balcão. NULL em venda online. */
  vendedorId?: string | null;
  /**
   * Retirada na loja (release 1.5.3): a cliente busca o pedido no endereço
   * físico da loja. Derivado do retrato `customer_data.pickup_address` que a
   * RPC v23/v24 grava SÓ para `store-pickup` — opcional pelo mesmo motivo do
   * `canal` (cache antigo hidratado sem o mapper): ausente = entrega.
   */
  retiradaNaLoja?: boolean;
  /** Id canônico do snapshot customer_data.shipping_option_id; ausente em cache antigo. */
  shippingOptionId?: string | null;
  /** O endereço da loja no momento da compra (retrato, aparado). */
  enderecoDeRetirada?: string | null;
  /**
   * Retirada SEM cópia do endereço de casa no pedido (a RPC não copia em
   * `store-pickup`, migration 20261399997000): o endereço em `customer` veio
   * do cadastro ATUAL da conta (JOIN `user_addresses`), não da compra. A ficha
   * o rotula como atual e o recibo não o imprime. Ausente = como antes.
   */
  enderecoDoCadastroAtual?: boolean;
  /**
   * Achado 1 da revisão de risco de 26/09/2026 (rodada 2): soma dos
   * reembolsos de devoluções JÁ CONCLUÍDAS com `reembolso_manual = true`
   * deste pedido — dinheiro que já saiu da loja pelo caminho da devolução,
   * antes de qualquer "Já devolvi" do balde de estorno. Vem de
   * `get_admin_orders_cancelados_recentes` (redefinida em 20261175000000).
   * Opcional pelo mesmo motivo dos campos acima (cache antigo sem o mapper).
   */
  valorDevolvidoPorDevolucao?: number;
  /**
   * Achado A4 da revisão de risco de 26/09/2026 (rodada 3): total já
   * confirmado no ledger de estorno (`marketplace_orders.valor_estornado`,
   * somado só em `concluir_estorno` quando o Mercado Pago aprova) — dinheiro
   * que já saiu por ESSE caminho, distinto do reembolso manual acima.
   */
  valorEstornado?: number;
}

export interface Review {
  id: string;
  productId: string;
  userId?: string;
  customerName: string;
  customerAvatar?: string;
  rating: number;
  comment: string;
  images?: string[];
  verified: boolean;
  // Item 8 do laudo de 29/08: moderação REAL. Ausente = 'publicada'
  // (avaliações antigas e dublês de teste); 'pendente' só é visível ao
  // autor e ao admin (policy da 20261031000000).
  status?: "publicada" | "pendente";
  helpful: number;
  merchantReply?: string;
  createdAt: string;
}

/** Quem vê e quem usa o cupom (migration 20261208000000). */
export type AlcanceDoCupom = "codigo" | "vitrine" | "exclusivo";

/** Uma conta na lista de um cupom exclusivo (painel). Mora aqui, e não no hook,
 * para o componente do formulário não depender do hook só por um tipo. */
export interface ClienteDoCupom {
  readonly id: string;
  readonly nome: string | null;
  readonly email: string | null;
}

export interface Coupon {
  id: string;
  code: string;
  type: "percentage" | "fixed";
  value: number;
  minPurchase?: number;
  usageLimit?: number;
  usageCount: number | null;
  validUntil?: string;
  active: boolean;
  /** 'codigo' = secreto (só quem digita); 'vitrine' = o checkout mostra a
   * todos; 'exclusivo' = só as contas escolhidas veem e usam. */
  alcance?: AlcanceDoCupom;
}

export interface Banner {
  id: string;
  imageUrl: string;
  /** Arte de computador; ausente usa a imagem de celular, inclusive em banners antigos. */
  desktopImageUrl?: string | null;
  title: string | null;
  link?: string;
  position: "home_top" | "home_middle" | "home_bottom";
  active: boolean;
  order: number | null;
  subtitle?: string;
  titleColor?: string;
  subtitleColor?: string;
  buttonText?: string;
  buttonBgColor?: string;
  buttonTextColor?: string;
  fontFamily?: string;
  overlayColor?: string;
  overlayOpacity?: number;
  badgeText?: string;
  templateType?: string;
  productId?: string;
  startDate?: string | null;
  endDate?: string | null;
  showTextOverlay?: boolean;
}

export interface StoreConfig {
  freeShippingMin: number;
  freeShippingCardStyle: "completo" | "compacto";
  shippingFee: number;
  /** WhatsApp da loja. Vazio/`null` = a loja não configurou — o botão de contato some, nunca aponta para número inventado (20261033000000). */
  whatsappNumber: string | null;
  shareText: string;
  /** Expediente exibido na vitrine. Vazio/`null` = a loja não disse — o app omite, nunca inventa (laudo caça-bugs 30/08 + migration 20261033000000). */
  businessHours?: string | null;
  enableReviews: boolean;
  enableCoupons: boolean;
  logoUrl?: string | null;
  secondaryColor?: string | null;
  accentColor?: string | null;
  brandingAssets?: BrandingAssets | null;
  primaryColor?: string;
  themeMode?: "light" | "dark" | "glass";
  realTimeSalesAlerts?: boolean;
  pushMarketingEnabled?: boolean;
  minAppVersion?: string;
  /** Nome da loja exibido ao cliente. Ausente ou `null` = a loja não configurou. */
  storeName?: string | null;
  /** Cidade de onde a loja opera. Ausente ou `null` = não configurado; a tela omite o trecho. */
  storeCity?: string | null;
  /** UF de onde a loja opera. Ausente ou `null` = não configurado. */
  storeState?: string | null;
  /**
   * Endereço de texto que alimenta o mapa da página Sobre a Loja (20261167).
   * Ausente/`null` = a loja não disse — o mapa cai para o CEP de frete e
   * depois para cidade/UF, como antes da coluna existir.
   */
  storeAddress?: string | null;
  /**
   * Texto "Sobre a loja" exibido na página Sobre a Loja (peça 24), gravado
   * como HTML simples (parágrafos) pela tela do painel desde a migration
   * 20261167000000. A página pública sanitiza com DOMPurify no render;
   * ausente/`null` = o bloco não existe na tela — a tela omite, nunca
   * inventa.
   */
  storeDescription?: string | null;
  /**
   * Quem é a loja para a cliente (migration 20261239), tudo OPCIONAL: razão
   * social (ou nome do titular), CNPJ ou CPF (só dígitos/letras, sem máscara,
   * DV conferido pelo app) e e-mail de atendimento. Ausente/`null` = a loja
   * não disse — nenhuma tela inventa nem mostra no lugar.
   */
  storeLegalName?: string | null;
  storeLegalDocument?: string | null;
  storeSupportEmail?: string | null;
  originCep?: string;
  shippingProvider?: "flat_fee" | "melhor_envio" | "frenet" | "superfrete";
  enabledShippingMethods?: string[];
  shippingCoverage?: "local" | "national";
  localDeliveryFee?: number;
  /**
   * "Como entrego na minha cidade" (16/10/2026, colunas
   * `store_config.local_delivery_enabled` e `local_delivery_days`): a entrega
   * própria está ligada (padrão `true`) e em quantos dias ela chega (0 a 30,
   * padrão 1). Desligada = "Só retiro": a retirada vale para qualquer CEP
   * (o modo sai de `modoDaEntregaNaCidade`, em `src/lib/guarda-de-frete.ts`
   * — nunca recombine estes campos com a lista de métodos por conta
   * própria). OPCIONAIS: banco sem as colunas (ou sem a migration) lê como
   * o padrão de hoje, e o StoreContext preenche sempre.
   */
  localDeliveryEnabled?: boolean;
  localDeliveryDays?: number;
  localCepRange?: string;
  /**
   * ESTRATÉGIAS DE FRETE NACIONAL (23/09/2026, migration
   * 20261171000000_o_frete_nacional_ganha_estrategia_propria.sql): a mesma
   * ideia dos presets locais (`freeShippingMin`), mas para transportadora —
   * `desligado` (preço cheio), `acima_de_valor` (grátis a partir de
   * `nationalShippingMin`), `sempre`, `por_produto` (item marcado
   * `freeShipping`) ou `desconto_na_mais_barata` (percentual/fixo só na(s)
   * opção(ões) de menor preço cheio). Fonte única em
   * `src/lib/estrategias-de-frete.ts` — o front NUNCA recalcula o preço
   * nacional, só lê `ShippingOption.price`/`precoCheio` (já finais, vindos
   * da edge). NÃO OPCIONAL: o StoreContext preenche sempre, com o ESPELHO
   * LEGADO de `freeShippingMin` quando as colunas ainda não existem no
   * banco (contrato do plano de 23/09).
   */
  nationalShippingStrategy: EstrategiaDeFreteNacional;
  /** `>= 0`. Só usado quando a estratégia é `acima_de_valor` (>0) ou como piso opcional de `desconto_na_mais_barata` (0 = sem mínimo). */
  nationalShippingMin: number;
  /** `null` fora da estratégia `desconto_na_mais_barata`. */
  nationalDiscountType: "percentual" | "fixo" | null;
  /** `>= 0`. Só usado em `desconto_na_mais_barata`. */
  nationalDiscountValue: number;
  /** Alcance do GRÁTIS nacional (`sempre`/`por_produto`/`acima_de_valor`): `mais_barata` beneficia só as opções de menor preço cheio; `todas`, todas as nacionais. O desconto (`desconto_na_mais_barata`) é sempre `mais_barata` por definição da própria estratégia. */
  nationalBenefitScope: "mais_barata" | "todas";
  homeSections?: {
    id: string;
    title: string;
    active: boolean;
    type?: "new_arrivals" | "offers" | "bestsellers" | "custom";
    maxItems?: number;
    layout?: "padrao" | "compacto" | "lateral" | "lateral-duplo";
    productIds?: string[];
    isCustom?: boolean;
  }[];
  /**
   * Formas de pagamento NA ENTREGA/RETIRADA que a loja aceita (migration
   * 20261174000000, coluna `store_config.formas_pagamento_entrega`).
   * "online" (PIX pelo app) não entra aqui — continua em `pagamentoOnline`,
   * lido pela ficha da loja (`pagamentoOnlineLigado()`), nunca por este
   * campo. NÃO OPCIONAL: ausente/inválido no dado lido é tratado como as
   * três (`["pix","card","cash"]`) por quem lê — mesma régua de
   * `nationalShippingStrategy` (loja velha, sem a coluna, não muda de
   * comportamento sozinha). Ordem CANÔNICA sempre pix, card, cash — o
   * servidor preserva a ordem que o front manda (StoreContext,
   * `TIPO_DAS_COLUNAS_STORE_CONFIG`, "texto_array": comparação sensível a
   * ordem).
   */
  formasPagamentoEntrega: ("pix" | "card" | "cash")[];
  /**
   * Loja pronta (20261652000000): a lojista confirmou a entrega na cidade e as
   * formas na entrega que a loja nova trouxe de fábrica? `false` = coluna
   * presente e vazia (falta o "Está certo"). Ausente = banco sem a coluna ou
   * config ainda não lida: vale confirmado. Fora do `defaultStoreConfig` de
   * propósito — o padrão inventaria um estado que o banco não disse.
   */
  entregaConfirmada?: boolean;
  pagamentoConfirmado?: boolean;
  // 20261655000000: o que a loja OFERECE agora (a vitrine le os booleanos da
  // leitura publica; o painel deriva das datas acima). Ausente = liberado.
  entregaLocalLiberada?: boolean;
  pagamentoNaEntregaLiberado?: boolean;
  // 20261150000000: espelho vivo de `v_store_config` (`pagamento_online` e
  // `mp_public_key`), para não congelar na ficha velha do HTML em cache.
  // Ausente = leitura do banco ainda não chegou ou falhou (vale a ficha).
  pagamentoOnline?: boolean;
  mpPublicKey?: string | null;
}

/** As 5 estratégias de `store_config.national_shipping_strategy` — mesmos nomes do CHECK da migration 20261171000000. */
export type EstrategiaDeFreteNacional =
  | "desligado"
  | "acima_de_valor"
  | "sempre"
  | "por_produto"
  | "desconto_na_mais_barata";

/**
 * O carimbo que a edge grava em TODA opção NACIONAL (nunca em
 * `local-delivery`/`store-pickup`): as 5 colunas de `store_config` lidas no
 * instante da cotação. A RPC do pedido compara este carimbo com a config
 * ATUAL da loja — divergiu, `FRETE_COTACAO_DESATUALIZADA` (recota).
 */
export interface EstrategiaNacionalDaOpcao {
  estrategia: EstrategiaDeFreteNacional;
  minimo: number;
  tipoDesconto: "percentual" | "fixo" | null;
  valorDesconto: number;
  alcance: "mais_barata" | "todas";
}

export interface ShippingOption {
  id: string;
  name: string;
  /**
   * Preço FINAL. Em opção NACIONAL, já sai da edge com grátis/desconto
   * aplicados — o front NUNCA recalcula (fonte única: `estrategias-de-frete.ts`).
   * Em `local-delivery`/`store-pickup` é o preço CHEIO (a regra local, que
   * SEMPRE foi calculada no front, continua sendo — `precoFinalDaOpcao`).
   */
  price: number;
  deliveryDays: number;
  provider: string;
  /**
   * Só em opção NACIONAL: o preço da transportadora ANTES da estratégia
   * (para riscar/mostrar economia). Ausente em local/retirada/grátis e em
   * opção cotada por edge anterior a 23/09/2026.
   */
  precoCheio?: number;
  /** Só em opção NACIONAL — ver `EstrategiaNacionalDaOpcao`. */
  estrategiaNacional?: EstrategiaNacionalDaOpcao;
  /**
   * Só na retirada na loja (id `store-pickup`, release 1.5.3): o endereço
   * físico REAL da loja (`store_config.store_address`, aparado) que a edge
   * calculate-shipping manda junto. A tela mostra "Retire em: …" com ele.
   */
  pickupAddress?: string;
  /**
   * CAMPOS NOVOS DA 1.5.7 (vários provedores ao mesmo tempo —
   * CONTRATO-1.5.7.md §2 e R1-7). Ausentes em opção local/retirada/grátis e
   * em pedido antigo (id sem sufixo, cotado antes desta release).
   */
  /** Nome da transportadora, ex. "Loggi", "Correios" (só nacional). */
  transportadora?: string;
  /** Nome do serviço na transportadora, ex. "Express", "PAC". */
  servico?: string;
  /** Rótulo do provedor para a tela, ex. "Melhor Envio", "SuperFrete", "Frenet". */
  provedorRotulo?: string;
  /**
   * EMENDA R3 do CONTRATO-1.5.7.md: campo opcional que a tela NÃO mostra —
   * só preserva ao repassar a opção adiante (ex.: no envelope do cache do
   * navegador). Quem decide algo com ele é o servidor, nunca esta tela.
   */
  revisaoCredenciais?: string;
}

export interface WaitlistItem {
  id: string;
  productId: string;
  customerName: string;
  whatsapp: string;
  notified: boolean;
  createdAt: string;
}

export type View =
  | "home"
  | "search"
  | "product"
  | "cart"
  | "checkout"
  | "favorites"
  | "profile"
  | "orders"
  | "order-details"
  | "recently-viewed"
  | "login"
  | "admin-login"
  | "auth"
  | "admin-dashboard"
  | "admin-products"
  | "admin-product-form"
  | "admin-fornecedores"
  | "admin-orders"
  | "admin-pdv"
  | "admin-crm"
  | "admin-financeiro"
  | "admin-devolucoes"
  | "admin-coupons"
  | "admin-coupon-form"
  | "admin-banners"
  | "admin-carousels"
  | "admin-app-color"
  | "admin-free-shipping-card"
  | "admin-shipping"
  | "admin-shipping-national"
  | "admin-settings"
  | "admin-reviews"
  | "admin-qa"
  | "admin-customers"
  | "admin-user-detail"
  | "admin-push"
  | "admin-notifications"
  | "admin-whatsapp-config"
  | "admin-about-store"
  | "admin-sros"
  | "referral"
  | "account-settings"
  | "notifications"
  | "admin"
  | "product-detail"
  | "address-form"
  | "user-profile"
  | "about-store"
  | "terms"
  | "privacy"
  | "returns-policy";

export type SortOption = "default" | "price-asc" | "price-desc";

export interface DashboardSummary {
  today: {
    revenue: number;
    count: number;
    pending: number;
    revenueTrend?: number;
    countTrend?: number;
  };
  month: {
    revenue: number;
    count: number;
    pending?: number;
    revenueTrend?: number;
    countTrend?: number;
  };
  executive?: {
    revenue30d: number;
    orders30d: number;
    revenueTrend: number;
    ordersTrend: number;
    avgTicket: number;
    avgTicketTrend: number;
    activeCustomers: number;
    activeCustomersTrend: number;
  };
  averageTicket: number;
  revenueHistory: {
    date: string;
    full_date: string;
    revenue: number;
    orders?: number;
    profit?: number;
    cost_sold?: number;
  }[];
  topProducts: {
    product_id: string;
    name: string;
    quantity: number;
    total: number;
    image: string;
  }[];
  inventoryAlerts: number;
  inventory?: {
    totalCost: number;
    totalValue: number;
    totalRevenue?: number;
    revenueWithoutCost?: number;
    productsWithoutCost?: number;
    productsWithCost?: number;
  };
}

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: "order" | "system" | "promotion" | "delivery" | "aviso" | "sucesso";
  read: boolean;
  created_at: string;
  action_url?: string;
  order_id?: string;
  /** `dados.evento` do aviso (ex.: `estorno_manual_registrado`), quando há. */
  evento?: string;
}

export interface NotificationContextType {
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}
