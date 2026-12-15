import { branding } from "@/config/branding";
import { useStore } from "@/contexts/StoreContext";
import { useAddresses } from "@/hooks/useAddresses";
import { useAuth } from "@/hooks/useAuth";
import { useCart } from "@/hooks/useCart";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { useIrAoCarrinhoRelido } from "@/hooks/useIrAoCarrinhoRelido";
import { useOrders } from "@/hooks/useOrders";
import { useProducts } from "@/hooks/useProducts";
import { useReleituraDosEnderecosAoVoltar } from "@/hooks/useReleituraDosEnderecosAoVoltar";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { atingiuOMinimo } from "@/lib/atingiu-o-minimo";
import { haChaveDoPedidoVigente } from "@/lib/chave-do-pedido";
import {
  enderecoDeEntregaEfetivo,
  resumoDoEndereco,
} from "@/lib/endereco-de-entrega";
import { chaveDaLinha } from "@/lib/escolhas-do-item";
import type { PromessaDeCanal } from "@/lib/estrategias-de-frete";
import { promessasDeFrete } from "@/lib/estrategias-de-frete";
import {
  ehModalidadeDaLoja,
  ehRetiradaNaLoja,
  pagamentoIncompativelComFrete,
} from "@/lib/guarda-de-frete";
import {
  FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS,
  fatosDoPedidoPossivel,
  formasNaEntregaOferecidas,
  lojaAindaNaoRecebePedido,
} from "@/lib/loja-se-preparando";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { usePagamentoPeloAppNaSessao } from "@/lib/pagamento-pelo-app-na-sessao";
import { precoVendido } from "@/lib/preco-vendido";
import {
  FRASE_TETO_DE_UNIDADES_DO_VISITANTE,
  LIMITE_DE_UNIDADES_DO_VISITANTE,
} from "@/lib/recusaDoPedido";
import {
  EVENTO_RETRATO_LIMPO,
  PRAZO_DO_RETRATO_MS,
  lerRetratoDoConvidado,
  limparRetratoDoConvidado,
  retratoVenceu,
  textoDoRetrato,
} from "@/lib/retrato-do-convidado";
import { cn, formatCurrency } from "@/lib/utils";
import type { CartItem, Order, Product, View } from "@/types";
import { haptic } from "@/utils/haptic";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  usePresence,
} from "framer-motion";
import { ArrowRight, ShieldCheck, Sparkles, Truck } from "lucide-react";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
// Sub-components
import { AddressList } from "@/components/ui/custom/AddressList";
import { AvisoDePedidoAguardandoPagamentoDaConta } from "@/components/ui/custom/AvisoDePedidoAguardandoPagamentoDaConta";
import { AvisoLojaSePreparando } from "@/components/ui/custom/AvisoLojaSePreparando";
import {
  CarrinhoSalvoNaoLido,
  FaixaCarrinhoSalvoNaoLido,
} from "@/components/ui/custom/CarrinhoSalvoNaoLido";
import { CartFooterSummary } from "@/components/ui/custom/CartFooterSummary";
import { CartItemsList } from "@/components/ui/custom/CartItemsList";
import { ConsultaSemContaNaConta } from "@/components/ui/custom/ConsultaSemContaNaConta";
import { EmptyCart } from "@/components/ui/custom/EmptyCart";
import {
  AvisoDeFreteGratis,
  semMetaDeFreteGratis,
} from "@/components/ui/custom/FreeShippingBlock";
import { OrderList } from "@/components/ui/custom/OrderList";
import { OrderSearch } from "@/components/ui/custom/OrderSearch";
import { PedidoQueNaoApareceAqui } from "@/components/ui/custom/PedidoQueNaoApareceAqui";
import {
  ShippingCalculator,
  type StatusDaCotacao,
} from "@/components/ui/custom/ShippingCalculator";
import type { EstadoDaBarraDeFrete } from "@/components/ui/custom/ShippingProgress";
import { ShippingProgress } from "@/components/ui/custom/ShippingProgress";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useDeferredRender } from "@/hooks/useDeferredRender";
import "./carrinho-desktop.css";
import "./pedidos-lista-desktop.css";

// A régua da sub-aba "Em andamento" — contadores, filtro e a escolha da aba
// que abre com os pedidos achados usam a MESMA, senão a aba aberta e a lista
// divergem (foi assim que o pedido achado pelo código sumia atrás de "Nenhum
// pedido em andamento").
//
// "new" entra de propósito: é o valor histórico que o CHECK do banco ainda
// aceita (o `OrderStatus` do type não o lista). O cartão da lista o mostra como
// "recebido" (1ª etapa, "A loja já recebeu seu pedido"), igual a "pending" —
// classificá-lo em Histórico contradizia o próprio cartão.
const STATUS_EM_ANDAMENTO: string[] = [
  "new",
  "pending",
  "processing",
  "shipping",
];
const pedidoEmAndamento = (pedido: Order) =>
  STATUS_EM_ANDAMENTO.includes(pedido.status);
const abaDosPedidos = (pedidos: Order[]): "active" | "history" =>
  pedidos.some(pedidoEmAndamento) ? "active" : "history";

interface CartViewProps {
  cart?: CartItem[];
  onUpdateQuantity?: (
    productId: string,
    quantity: number,
    variantId?: string,
  ) => void;
  onRemove?: (productId: string, variantId?: string) => void;
  onNavigate: (view: View, id?: string) => void;
  initialTab?: "cart" | "orders";
  isActive?: boolean;
}

/**
 * Decide o que a lista de pedidos vira depois de uma recarga.
 *
 * POR QUE EXISTE: toda `fetchUserOrders` aborta a busca anterior
 * (useOrders:862-865) e a busca abortada devolve `[]` EM SILÊNCIO
 * (useOrders:912-919). Desde o #321 a recarga por visibilidade dispara isso
 * sozinha quando a pessoa volta ao app — e tocar em "Meus Pedidos" dentro da
 * janela do timer é o fluxo exato de quem voltou do pagamento PIX. Gravar o
 * `[]` da corrida perdida apagava da tela uma lista que o banco nunca apagou.
 *
 * A REGRA (padrão da casa, OrderDetailsView:303): recarga vazia com lista em
 * memória mantém o que está na tela — melhor um dado de um segundo atrás do
 * que piscar para "nenhum pedido" por causa de uma resposta abortada. O vazio
 * GENUÍNO continua fluindo quando não havia nada em memória (primeira carga),
 * e recarga com conteúdo sempre substitui. Preso por teste em
 * `cart-view-lista-de-pedidos-resiste-a-recarga-vazia.test.tsx` — função pura
 * de propósito, pelo mesmo motivo do `decidirSaidaDoCheckout` (#328): montar
 * a view inteira no teste arrasta o mundo e, medido neste ambiente, pendura o
 * `act` (aba orders + jsdom + framer-motion).
 *
 * DESDE o laudo #3 (onda 2, 03/09) a lista do usuário LOGADO não passa mais
 * por aqui: ela vive no estado do hook `useOrders` (vivo por realtime) e o
 * próprio hook não grava o `[]` de uma busca abortada (useOrders.ts:970-977).
 * A função fica exportada para o caminho do convidado/futuro reuso e para o
 * teste que documenta a lição da corrida abortada.
 */
export const mesclarListaAposRecarga = <T,>(
  atual: T[],
  nova: T[] | null | undefined,
): T[] => {
  const lista = nova || [];
  return lista.length > 0 || atual.length === 0 ? lista : atual;
};

/**
 * Achado CartView-328: com o preset "desligado" (ou "por_produto" sem item
 * marcado) o carrinho renderizava `ShippingProgress` do mesmo jeito,
 * passando progressPercent=0 e amountToFree=0 — e o componente, que não
 * distingue "zero porque falta tudo" de "zero porque não existe meta",
 * imprimia "META FRETE GRÁTIS ... Faltam R$ 0,00". Só existe meta de VALOR
 * na estratégia "acima_de_valor"; "desligado" e "por_produto" sem marcação
 * não têm limiar nenhum para anunciar. Quando o frete já está garantido
 * (`freteGratis` — inclui "sempre" e "por_produto" com item marcado) o
 * bloco também deve aparecer, só que para comemorar "Liberado", não para
 * uma meta.
 *
 * FRETE V3 (T3, 23/09/2026): o segundo parâmetro deixou de ser
 * `freeShippingMin` (só o canal local) — vira `temMetaPorValor`, já
 * decidido pelo chamador para o canal da MODALIDADE ESCOLHIDA (local ou
 * nacional, via `promessasDeFrete`): a meta que faz sentido mostrar depende
 * de qual delas está na mesa, nunca mais só da local.
 *
 * Função pura exportada pelo mesmo motivo de `mesclarListaAposRecarga`
 * acima: montar a `CartView` inteira no teste arrasta o mundo (useOrders,
 * useProducts, realtime...) só para exercitar uma decisão de booleano.
 */
export function deveExibirMetaDeFreteGratis(
  freteGratis: boolean,
  temMetaPorValor: boolean,
): boolean {
  return freteGratis || temMetaPorValor;
}

/**
 * O ESTADO da barra de progresso (`ShippingProgress`) — os dois defeitos que
 * esta função fecha (T3-2, 23/09/2026, revisão pós-T3):
 *
 * CASO A (retirada): `store-pickup` chega SEMPRE com preço 0 da edge — o
 * preço zero dela é a NATUREZA da retirada, não a meta de valor tendo sido
 * batida (ver `precoFinalDaOpcao`, estrategias-de-frete.ts: a regra local
 * aplicada num preço já 0 continua 0, com QUALQUER preset). Com retirada
 * escolhida e a meta de valor do canal LOCAL ainda não alcançada, o estado
 * certo é "meta" (progresso real) — nunca "liberado". Se a meta de valor JÁ
 * foi alcançada, "liberado" continua valendo: a promessa é real, a
 * retirada só a antecipa.
 *
 * CORREÇÃO (revisão Opus, 23/09/2026): retirada + "sempre"/"por_produto"
 * marcado (canal SEM meta de valor) NÃO chega a esta função na tela — o
 * PRÓPRIO CARTÃO fica ESCONDIDO nesse caso, não "liberado". O portão de
 * exibição (`deveExibirMetaDeFreteGratis`, chamado pelo `CartView` antes de
 * montar `ShippingProgress`) recebe `freteGratis && !ehRetirada` (falso,
 * porque é retirada) e `temMetaPorValor` (falso, porque "sempre"/
 * "por_produto" não são "acima_de_valor") — os dois falsos escondem o
 * cartão. Se esta função FOR chamada com esses parâmetros (ela aceita
 * qualquer `estrategiaDoCanal`, sem essa guarda), devolve "liberado" — a
 * promessa daquele preset é real —, mas isso é comportamento de função
 * pura sem chamador hoje, não o que a tela mostra.
 *
 * CASO B (nacional "mais_barata"): a meta de valor pode estar batida
 * (`subtotal >= minimoDoCanal`) sem que a OPÇÃO ESCOLHIDA seja a
 * beneficiada — o alcance "mais_barata" só zera a mais barata; as demais
 * mantêm o preço cheio (contrato §3: front nunca recalcula, só lê o preço
 * final que a edge já mandou). Meta batida + opção escolhida cobrando
 * (`precoDaOpcaoEscolhida > 0`) NUNCA pode virar "liberado" nem "meta" (que
 * mostraria "Faltam R$ 0,00", mentira): "gratis_so_na_mais_barata" avisa que
 * o grátis é só na mais barata; "meta_atingida_sem_gratis" cobre o alcance
 * "todas" residual (cotação nacional desatualizada — caso raro, texto
 * neutro sem prometer o grátis para a opção escolhida).
 *
 * Função pura pelo mesmo motivo de `deveExibirMetaDeFreteGratis` logo
 * acima: decisão de dinheiro se prova em unit test que discrimina, não
 * colada na árvore de JSX.
 */
export function estadoDaBarraDeFrete(args: {
  /** Veredito único do CartContext: preço final da opção escolhida é 0. */
  freteGratis: boolean;
  /** `ehRetiradaNaLoja(selectedShippingOption?.id)`. */
  ehRetirada: boolean;
  estrategiaDoCanal: PromessaDeCanal["estrategia"];
  /** Só significa algo quando `estrategiaDoCanal === "acima_de_valor"`. */
  minimoDoCanal: number;
  nationalBenefitScope: "mais_barata" | "todas";
  subtotal: number;
  /** Preço final da opção escolhida (`null` = sem opção/indefinido). */
  precoDaOpcaoEscolhida: number | null;
}): EstadoDaBarraDeFrete {
  const temMetaPorValor = args.estrategiaDoCanal === "acima_de_valor";
  const metaBatida =
    temMetaPorValor && atingiuOMinimo(args.subtotal, args.minimoDoCanal);

  // CASO A: retirada com meta de valor em jogo e ainda não batida — o preço
  // 0 da retirada não conta.
  if (args.ehRetirada && temMetaPorValor && !metaBatida) {
    return "meta";
  }

  const opcaoCobra =
    args.precoDaOpcaoEscolhida != null && args.precoDaOpcaoEscolhida > 0;

  // CASO B: meta batida, mas a opção escolhida ainda cobra — o alcance
  // decide a frase, nunca "liberado" nem "Faltam R$ 0,00".
  if (metaBatida && opcaoCobra) {
    return args.nationalBenefitScope === "mais_barata"
      ? "gratis_so_na_mais_barata"
      : "meta_atingida_sem_gratis";
  }

  if (args.freteGratis) return "liberado";

  return "meta";
}

/**
 * Quem ativa "Reduzir movimento" no aparelho não vê o deslize entre Carrinho e
 * Meus pedidos (0,38 s). `reducedMotion="user"` faz o Framer trocar só as
 * animações de posição por salto; fica AQUI, e não na raiz do app, porque o
 * Framer é carregado sob demanda e a raiz não pode puxá-lo na abertura
 * (`perf-entrada-sem-animacao-no-1o-paint`). Preso por
 * `app-respeita-movimento-reduzido.test.ts`.
 */
export function CartView(
  props: CartViewProps & {
    onAddToCart?: (product: Product, quantity?: number) => void;
  },
) {
  return (
    <MotionConfig reducedMotion="user">
      <ConteudoDoCarrinho {...props} />
    </MotionConfig>
  );
}

function ConteudoDoCarrinho({
  cart: propCart,
  onUpdateQuantity: propOnUpdateQuantity,
  onRemove: propOnRemove,
  onNavigate,
  onAddToCart,
  initialTab = "cart",
  isActive = true,
}: CartViewProps & {
  onAddToCart?: (product: Product, quantity?: number) => void;
}) {
  const { config, isLoaded: configDaLojaCarregada } = useStore();
  const onlineLigado = usePagamentoPeloAppNaSessao(config.pagamentoOnline);
  // 20261655000000: a loja nova que ainda não confirmou o pagamento na entrega
  // não o oferece (a lista vem vazia, como a da loja que só vende pelo app).
  const [primeiraFormaNaEntrega] = formasNaEntregaOferecidas(config);
  // Nenhuma forma na entrega/retirada: a loja só recebe pelo app (exige conta).
  const soPeloApp = primeiraFormaNaEntrega === undefined;
  // Pedir conta "porque o pagamento é feito pelo app" só vale com o app ligado:
  // a loja nova nasce sem ele e sem forma na entrega (lote 746) — entrar na
  // conta não abre forma nenhuma, e o aviso do topo já diz o que acontece.
  const pedeContaParaPagarPeloApp = soPeloApp && onlineLigado;
  // Enquanto a configuração da loja ainda carrega (`isLoaded === false`), não
  // trava a finalização: numa loja normal o botão não pode piscar desabilitado.
  const lojaSePreparando =
    configDaLojaCarregada !== false &&
    lojaAindaNaoRecebePedido(fatosDoPedidoPossivel(config, onlineLigado));
  const { getFreeShippingEligibleProducts } = useProducts();
  const {
    cart: ctxCart,
    isLoading: lendoOCarrinhoSalvo,
    carrinhoSalvoNaoLido,
    relerCarrinhoSalvo,
    shippingFee: ctxShippingFee,
    freteIndefinido,
    freteGratis,
    cartTotal,
    updateQuantity,
    removeFromCart,
    clearCart,
    selectedShippingOption,
    freteEscolhidoPelaCliente,
    setSelectedShippingOption,
    shippingCep,
    setShippingCep,
    enderecoSelecionadoId,
    enderecoEscolhidoPelaCliente,
    setEnderecoSelecionadoId,
  } = useCart();

  const { user } = useAuth();

  const cart = propCart ?? ctxCart;
  const onUpdateQuantity = propOnUpdateQuantity ?? updateQuantity;

  // O DESTINO DO FRETE É O ENDEREÇO DE ENTREGA: o escolhido
  // (`enderecoSelecionadoId`, compartilhado com o checkout) ou, na falta, o
  // principal do cadastro — a MESMA função que o CheckoutView usa. Não há
  // campo de CEP no carrinho: sem endereço, a calculadora pede o cadastro e
  // o "Finalizar Compra" continua livre (o endereço também pode ser
  // informado na finalização). O convidado não tem cadastro: o destino dele
  // é o CEP da última cotação feita no checkout, se houver.
  const {
    addresses,
    fetchAddresses,
    loading: enderecosCarregando,
    erroAoCarregar: enderecosNaoCarregaram,
  } = useAddresses();
  // Mesmo critério do checkout (`contaSemEnderecoSalvo` em CheckoutView.tsx):
  // lista vazia só significa "conta sem endereço" quando a leitura do servidor
  // terminou com sucesso para ESTA conta — nunca durante carregamento nem em
  // falha de leitura.
  const [enderecosLidosDaConta, setEnderecosLidosDaConta] = useState<
    string | null
  >(null);
  const contaSemEnderecoSalvo =
    !!user &&
    enderecosLidosDaConta === user.id &&
    addresses.length === 0 &&
    !enderecosCarregando &&
    !enderecosNaoCarregaram;
  const lerEnderecosDaConta = useCallback(() => {
    const idDaConta = user?.id;
    return fetchAddresses({
      aoLer: () => {
        if (idDaConta) setEnderecosLidosDaConta(idDaConta);
      },
    });
  }, [user?.id, fetchAddresses]);
  // Lista vazia NÃO prova "sem endereço": num aparelho sem lista guardada, é
  // também o que sobra enquanto a leitura roda ou depois que ela falhou. Só
  // com a leitura terminada e boa é que "Cadastrar endereço" é verdade
  // (mesmo tratamento do checkout).
  const lendoOsEnderecos = enderecosCarregando && addresses.length === 0;
  const enderecosFalharam =
    !enderecosCarregando && enderecosNaoCarregaram && addresses.length === 0;
  const enderecoDestino = user
    ? enderecoDeEntregaEfetivo(
        addresses,
        enderecoSelecionadoId,
        enderecoEscolhidoPelaCliente,
      )
    : undefined;
  const cepDoDestino = user
    ? (enderecoDestino?.cep ?? null)
    : (shippingCep ?? null);
  const [escolhendoEndereco, setEscolhendoEndereco] = useState(false);
  const sairDaFolhaPorNavegacao = useVoltarFechaAFolha(
    Boolean(user) && escolhendoEndereco && addresses.length > 0,
    () => setEscolhendoEndereco(false),
  );

  // O efeito depende do ID da conta, não do objeto `user`: este pode mudar de
  // identidade a cada render sem a conta mudar, e a leitura voltaria a rodar.
  const usuarioId = user?.id;
  useEffect(() => {
    if (usuarioId) {
      lerEnderecosDaConta();
    }
  }, [usuarioId, lerEnderecosDaConta]);
  // A aba fica montada no fundo: outro aparelho pode ter mudado o endereço
  // (e portanto o frete) enquanto ela estava escondida ou o app em segundo plano.
  useReleituraDosEnderecosAoVoltar(user?.id, isActive, fetchAddresses);

  // Escolha automática (feita pelo checkout, não por toque da cliente) acompanha
  // a troca do endereço principal assim que a lista atualiza.
  useEffect(() => {
    if (
      !user ||
      !enderecoSelecionadoId ||
      enderecoEscolhidoPelaCliente !== false
    ) {
      return;
    }
    const principal = addresses.find((a) => a.is_default);
    if (principal && principal.id !== enderecoSelecionadoId) {
      setEnderecoSelecionadoId(principal.id, "automatica");
    }
  }, [
    user,
    addresses,
    enderecoSelecionadoId,
    enderecoEscolhidoPelaCliente,
    setEnderecoSelecionadoId,
  ]);

  // Conta com lista de endereços CONFIRMADA vazia (ex.: apagou o único
  // endereço em outra tela): limpa o frete de ENTREGA guardado para o total
  // voltar a "A calcular". Preserva retirada na loja (CEP não depende de
  // endereço salvo) e nunca limpa durante carregamento ou em erro.
  // SÓ com o carrinho à frente (`isActive`): esta aba fica montada atrás do
  // checkout, e ali a conta sem endereço salvo cota e escolhe frete pelo CEP
  // digitado (retirada na loja) — o carrinho de fundo não pode desfazer a
  // cotação do checkout nem apagar o CEP dela. Ao voltar, o efeito roda de novo.
  useEffect(() => {
    if (!isActive || !contaSemEnderecoSalvo) return;
    if (
      selectedShippingOption &&
      !ehRetiradaNaLoja(selectedShippingOption.id)
    ) {
      setSelectedShippingOption(null);
      setShippingCep(null);
    }
  }, [
    isActive,
    contaSemEnderecoSalvo,
    selectedShippingOption,
    setSelectedShippingOption,
    setShippingCep,
  ]);

  const [activeTab, setActiveTab] = useState<"cart" | "orders">(initialTab);
  const computador = useTelaDeComputador();
  const pedidosSemAbas = computador && activeTab === "orders";
  const idTituloDaTela = useId();
  const idAvisoLojaSePreparando = useId();

  // Remoção pela lixeira: espera 300 ms pela animação de saída. O Map guarda
  // os metadados da entrada para permitir cancelar (unmount, troca de conta,
  // clearCart, linha já removida) ou concluir sincronamente ao ir ao checkout
  // ou sair da aba do carrinho — evitando item fantasma ou cobrança indevida.
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const timersDeRemocaoRef = useRef<
    Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        productId: string;
        variantId?: string;
      }
    >
  >(new Map());
  const focoAoRemoverRef = useRef<{
    origem: HTMLElement;
    chave: string;
    indice: number;
  } | null>(null);
  const usuarioAnteriorRemocaoRef = useRef<string | undefined>(usuarioId);

  const cancelarRemocoesPendentes = useCallback(() => {
    const timers = timersDeRemocaoRef.current;
    if (timers.size > 0) {
      for (const entrada of timers.values()) clearTimeout(entrada.timer);
      timers.clear();
    }
    focoAoRemoverRef.current = null;
    setRemovingId((atual) => (atual === null ? atual : null));
    setRemovingIds((atual) => (atual.size === 0 ? atual : new Set()));
  }, []);

  const concluirRemocoesPendentes = useCallback((): Set<string> => {
    const timers = timersDeRemocaoRef.current;
    const concluidas = new Set<string>();
    if (timers.size === 0) return concluidas;
    const pendentes = Array.from(timers.entries());
    timers.clear();
    for (const [key, entrada] of pendentes) {
      clearTimeout(entrada.timer);
      concluidas.add(key);
    }
    focoAoRemoverRef.current = null;
    setRemovingId((atual) => (atual === null ? atual : null));
    setRemovingIds((atual) => (atual.size === 0 ? atual : new Set()));
    for (const [, entrada] of pendentes) {
      if (propOnRemove) propOnRemove(entrada.productId, entrada.variantId);
      else
        removeFromCart(entrada.productId, entrada.variantId, {
          comDesfazer: true,
        });
    }
    return concluidas;
  }, [propOnRemove, removeFromCart]);

  // FINALIZAR RELÊ PREÇO E ESTOQUE (r60-b). Numa aba que nunca ficou escondida
  // nada relê o catálogo, e o carrinho guarda um retrato do produto: sem isto a
  // cliente chegava ao checkout com o total velho e só o último toque (recusa
  // do servidor) a avisava. A leitura tem teto (`relerOCarrinhoComTeto`) e, se
  // falhar ou pendurar, segue ao checkout como antes — o servidor confere o
  // total de qualquer jeito. Pedido já enviado e sem resposta (chave vigente):
  // não relê, porque a leitura explícita aplica o catálogo ao carrinho, gira a
  // chave e o próximo "Finalizar" criaria um SEGUNDO pedido.
  const irAoCarrinhoRelido = useIrAoCarrinhoRelido();
  const indoAoCheckoutRef = useRef(false);
  const releituraIdRef = useRef(0);
  const [estadoDaReleitura, setEstadoDaReleitura] = useState<
    "ociosa" | "relendo" | "terminou"
  >("ociosa");
  useEffect(() => {
    if (isActive && activeTab === "cart") return;
    releituraIdRef.current += 1;
    indoAoCheckoutRef.current = false;
    setEstadoDaReleitura("ociosa");
    if (usuarioAnteriorRemocaoRef.current === usuarioId) {
      concluirRemocoesPendentes();
    }
  }, [isActive, activeTab, usuarioId, concluirRemocoesPendentes]);
  useEffect(() => {
    if (!lojaSePreparando) return;
    releituraIdRef.current += 1;
    indoAoCheckoutRef.current = false;
    setEstadoDaReleitura("ociosa");
  }, [lojaSePreparando]);
  useEffect(() => {
    if (estadoDaReleitura !== "terminou") return;
    setEstadoDaReleitura("ociosa");
    indoAoCheckoutRef.current = false;
    // A promessa pode resolver antes de o React aplicar a remoção dos itens.
    // Decide com o carrinho atualizado, sem arrastar quem já saiu desta tela
    // ou trocou de aba.
    if (!isActive || activeTab !== "cart" || lojaSePreparando) return;
    const removidas = concluirRemocoesPendentes();
    const sobrouItem = cart.some(
      (item) =>
        item?.product?.id &&
        !removidas.has(`${item.product.id}-${chaveDaLinha(item) || "default"}`),
    );
    if (cart.length > 0 && (removidas.size === 0 || sobrouItem)) {
      onNavigate("checkout");
    }
  }, [
    estadoDaReleitura,
    isActive,
    activeTab,
    lojaSePreparando,
    cart,
    onNavigate,
    concluirRemocoesPendentes,
  ]);
  const irAoCheckout = () => {
    if (lojaSePreparando || indoAoCheckoutRef.current) return;
    const removidas = concluirRemocoesPendentes();
    if (removidas.size > 0) {
      const sobrouItem = cart.some(
        (item) =>
          item?.product?.id &&
          !removidas.has(
            `${item.product.id}-${chaveDaLinha(item) || "default"}`,
          ),
      );
      if (!sobrouItem) return;
    }
    if (haChaveDoPedidoVigente(user?.id ?? null)) {
      onNavigate("checkout");
      return;
    }
    indoAoCheckoutRef.current = true;
    const minhaRodada = ++releituraIdRef.current;
    setEstadoDaReleitura("relendo");
    irAoCarrinhoRelido(() => {
      if (releituraIdRef.current !== minhaRodada) return;
      setEstadoDaReleitura("terminou");
    });
  };

  // "Cadastrar endereço" leva à tela de endereço; o que for criado lá chega
  // aqui pela lista compartilhada do `useAddresses`. O endereço NOVO passa a
  // ser o de entrega — foi para entregar nele que a pessoa o cadastrou a
  // partir do carrinho. `null` = não há cadastro iniciado daqui.
  const idsAntesDoCadastroRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const antes = idsAntesDoCadastroRef.current;
    if (!antes) return;
    const novo = addresses.find((a) => !antes.has(a.id));
    if (!novo) return;
    idsAntesDoCadastroRef.current = null;
    setEnderecoSelecionadoId(novo.id, "cliente");
  }, [addresses, setEnderecoSelecionadoId]);
  // Voltou ao carrinho: o cadastro iniciado daqui já terminou (salvo — e aí
  // o efeito acima, que roda antes, já escolheu o novo) ou foi abandonado.
  // Sem apagar a marca, um endereço cadastrado DEPOIS pelo Perfil viraria o
  // de entrega sem a cliente escolher.
  useEffect(() => {
    if (isActive) idsAntesDoCadastroRef.current = null;
  }, [isActive]);
  // Foco de quem fecha a folha pelo teclado (Esc/X/escolha): volta ao
  // "Trocar". Desligado quando a saída é o formulário ou a aba sai de foco.
  const botaoTrocarRef = useRef<HTMLButtonElement>(null);
  const devolverFocoAoTrocarRef = useRef(true);
  // Aba fora de foco (checkout ou formulário por cima): o seletor de
  // endereço não fica aberto por trás nem reabre sozinho na volta.
  useEffect(() => {
    if (!isActive) {
      devolverFocoAoTrocarRef.current = false;
      setEscolhendoEndereco(false);
    }
  }, [isActive]);

  const cadastrarEndereco = () => {
    haptic.light();
    idsAntesDoCadastroRef.current = new Set(addresses.map((a) => a.id));
    devolverFocoAoTrocarRef.current = false;
    sairDaFolhaPorNavegacao();
    setEscolhendoEndereco(false);
    onNavigate("address-form");
  };
  // Onda 2, laudo 02/09 #3: a aba "Meus Pedidos" deriva da lista VIVA do
  // hook — o mesmo estado que o realtime alimenta (handleRealtimeUpdate/
  // Insert/Delete em useOrders.ts:1247-1279). Antes a view copiava a lista
  // para um estado local na entrada da aba e ficava congelada até sair e
  // voltar. Prendado por tests/front/cart-aba-pedidos-viva.test.tsx.
  // `ordersLoadError`: a consulta falhou (rede/servidor) — a aba mostra "Não
  // conseguimos carregar" com "Tentar de novo" em vez de "Nenhum pedido".
  // `?? null` porque dublês de teste anteriores ao campo devolvem `undefined`.
  const {
    fetchUserOrders,
    orders: pedidosVivos,
    ordersLoadError: erroDosPedidos,
    loading: carregandoPedidos,
    temMaisPedidosDoCliente,
    carregandoMaisPedidosDoCliente,
    erroCarregarMaisPedidosDoCliente,
    carregarMaisPedidosDoCliente,
  } = useOrders(true, false);
  const [isPresent] = usePresence();
  const isReady = useDeferredRender(80);
  const isSummaryReady = useDeferredRender(380);

  const nomeConfigurado = config.storeName?.trim() ?? "";
  const nomeDaLoja = nomeTemConteudoVisivel(nomeConfigurado)
    ? nomeConfigurado
    : branding.appName;
  // A tela fica montada ao sair: retirar o título da pilha restaura o da Home.
  useDocumentMeta({
    title: isActive
      ? `${activeTab === "orders" ? "Meus pedidos" : "Carrinho"} — ${nomeDaLoja}`
      : undefined,
  });

  // A aba só acompanha o `initialTab` com a tela VISÍVEL. Esta tela fica
  // montada por baixo do detalhe do pedido (o App passa `initialTab="cart"` e
  // `isActive=false`): trocar de aba ali e voltar depois faria o efeito de
  // "rolar ao topo" (abaixo) apagar a posição que o App restaura na volta.
  const faixaDeAbasRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isActive) return;
    setActiveTab(initialTab);
  }, [initialTab, isActive]);

  useLayoutEffect(() => {
    if (!isActive) return;
    const faixa = faixaDeAbasRef.current;
    if (!faixa) return;

    // Voltar/Avançar troca a seleção sem remontar a faixa. Só acompanha
    // a troca se a aba que ficou inativa ainda estiver com o foco.
    const inativa = faixa.querySelector('[role="tab"][aria-selected="false"]');
    if (inativa === document.activeElement) {
      faixa
        .querySelector<HTMLButtonElement>(`#tab-${activeTab}`)
        ?.focus({ preventScroll: true });
    }
  }, [activeTab, computador, isActive]);

  // Directional Tab Transitions
  const [tabDirection, setTabDirection] = useState<number>(0);
  const [prevTab, setPrevTab] = useState<"cart" | "orders">(activeTab);

  if (activeTab !== prevTab) {
    setTabDirection(activeTab === "orders" ? 1 : -1);
    setPrevTab(activeTab);
  }

  const tabVariants = {
    enter: (dir: number) => ({
      x: dir > 0 ? 30 : dir < 0 ? -30 : 0,
      opacity: 0,
    }),
    center: {
      x: 0,
      opacity: 1,
    },
    exit: (dir: number) => ({
      x: dir > 0 ? -30 : dir < 0 ? 30 : 0,
      opacity: 0,
    }),
  };

  // Orders State — local só do MODO CONVIDADO (busca de OrderSearch +
  // rastreio salvo em sessionStorage). Para usuário logado a lista da aba é
  // a do hook, viva (laudo #3, onda 2).
  const [pedidosConvidado, setPedidosConvidado] = useState<Order[]>([]);
  const orders = user ? pedidosVivos : pedidosConvidado;
  const [buscaDaAbaEmAndamento, setIsLoadingOrders] = useState(false);
  // O retorno da espera cancelada não encerra a leitura que a substituiu.
  // O hook mantém o carregando até a consulta mais nova responder.
  const isLoadingOrders =
    buscaDaAbaEmAndamento || (Boolean(user) && Boolean(carregandoPedidos));
  // A primeira busca dos pedidos da conta já respondeu? A busca só arranca
  // depois do `useDeferredRender` (~80 ms) e `isLoadingOrders` nasce falso:
  // sem isto, aparelho sem cache dizia "Nenhum pedido" por um instante antes
  // de carregar. "Nenhum pedido" só vale DEPOIS da primeira resposta.
  const [primeiraBuscaFeita, setPrimeiraBuscaFeita] = useState(false);
  const [orderViewMode, setOrderViewMode] = useState<"user" | "guest">(
    user ? "user" : "guest",
  );
  const [ordersTab, setOrdersTab] = useState<"active" | "history">("active");
  // A sub-aba já foi decidida (pela busca do rastreio, pela primeira lista da
  // conta ou por um toque da pessoa)? Enquanto não, a aba abre onde os pedidos
  // estão — quem só tem pedido entregue/cancelado não cai em "Nenhum pedido em
  // andamento" com o pedido escondido no Histórico. Decide UMA vez e nunca
  // puxa de volta quem escolheu — a única reabertura é a de compra nova
  // (bloco "Compra nova depois da decisão", mais abaixo).
  const [abaDecidida, setAbaDecidida] = useState(false);
  // A pessoa tocou numa sub-aba NESTA visita à tela de pedidos? Vale só
  // enquanto ela está olhando a lista (zera quando a tela sai de foco): é o que
  // impede um pedido novo de arrancá-la da aba que ela escolheu de propósito.
  const [tocouNestaVisita, setTocouNestaVisita] = useState(false);
  const trocarAbaDosPedidos = (aba: "active" | "history") => {
    setAbaDecidida(true);
    setTocouNestaVisita(true);
    setOrdersTab(aba);
  };
  // Ids dos pedidos da conta que a tela já viu. Pedido EM ANDAMENTO que ela
  // nunca tinha visto é compra nova: ver o bloco que reabre "Em andamento".
  const [idsVistos, setIdsVistos] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // Horário do retrato do rastreio sem conta que está na lista (`null` = retrato
  // antigo, sem horário) e contador que REMONTA a busca em "Consultar de novo".
  const [retratoEm, setRetratoEm] = useState<number | null>(null);
  const [buscaDoRastreio, setBuscaDoRastreio] = useState(0);
  // A lista do rastreio sem conta saiu da tela porque o retrato venceu (15 min):
  // a tela explica e manda consultar de novo, em vez de sumir sem dizer nada.
  const [retratoSaiuDaTela, setRetratoSaiuDaTela] = useState(false);
  // Conta que abriu a consulta do pedido feito sem conta (27/11/2026). Vale só
  // para ESTA conta: sair ou trocar de conta fecha a consulta sem efeito.
  const [consultaAbertaPara, setConsultaAbertaPara] = useState<string | null>(
    null,
  );
  const consultaSemContaAberta =
    Boolean(user) && consultaAbertaPara === user?.id;
  // Sair da conta fecha a consulta de vez: entrar de novo, mesmo na mesma
  // conta, começa com a lista e não com a busca da visita anterior.
  if (!user && consultaAbertaPara !== null) setConsultaAbertaPara(null);
  // Convidado sem pedidos: quem avisa e oferece "Entrar" é o OrderSearch de
  // cima. Conta sem pedidos com a consulta aberta: a consulta ocupa o lugar
  // da lista vazia.
  const mostrarListaDePedidos =
    (Boolean(user) || orders.length > 0) &&
    !(consultaSemContaAberta && orders.length === 0);

  // Directional Orders Sub-tab Transitions
  const [ordersTabDirection, setOrdersTabDirection] = useState<number>(0);
  const [prevOrdersTab, setPrevOrdersTab] = useState<"active" | "history">(
    ordersTab,
  );

  if (ordersTab !== prevOrdersTab) {
    setOrdersTabDirection(ordersTab === "history" ? 1 : -1);
    setPrevOrdersTab(ordersTab);
  }

  // Conta logada, nada em memória e nenhuma resposta ainda: é "carregando".
  const carregandoPrimeiraVez =
    Boolean(user) && pedidosVivos.length === 0 && !primeiraBuscaFeita;

  // Primeira lista com pedidos que a pessoa ainda não escolheu como ver. Conta
  // logada espera a primeira resposta do servidor (antes dela a lista pode ser
  // só o cache do aparelho); o rastreio guardado do convidado já vale na hora.
  if (!abaDecidida && orders.length > 0 && (!user || primeiraBuscaFeita)) {
    setAbaDecidida(true);
    setOrdersTab(abaDosPedidos(orders));
  }

  // A escolha por toque não atravessa a saída da tela (checkout, detalhe, outra
  // aba): na volta, ela é uma visita nova.
  if (tocouNestaVisita && (!isActive || activeTab !== "orders")) {
    setTocouNestaVisita(false);
  }

  // Compra nova depois da decisão: a aba abriu sozinha em "Histórico" (conta
  // só com pedido entregue/cancelado) e a pessoa comprou de novo — o pedido
  // novo só existe em "Em andamento". Sem isto ela cai no Histórico, só com
  // pedidos antigos, e acha que a compra não foi registrada. A decisão
  // automática é reaberta só para um pedido em andamento que a tela nunca viu
  // (por id: a lista que pisca vazia e volta não conta como novo) e nunca
  // contra quem tocou numa aba nesta visita e está olhando a lista agora.
  if (user && orders.some((o) => !idsVistos.has(o.id))) {
    const chegouPedidoEmAndamento =
      abaDecidida &&
      idsVistos.size > 0 &&
      orders.some((o) => !idsVistos.has(o.id) && pedidoEmAndamento(o));
    const lendoPorEscolha =
      tocouNestaVisita && isActive && activeTab === "orders";
    setIdsVistos(new Set([...idsVistos, ...orders.map((o) => o.id)]));
    if (
      chegouPedidoEmAndamento &&
      ordersTab === "history" &&
      !lendoPorEscolha
    ) {
      setOrdersTab("active");
    }
  }

  const { activeOrdersCount, historyOrdersCount } = useMemo(() => {
    let active = 0;
    let history = 0;
    orders.forEach((o) => {
      if (pedidoEmAndamento(o)) {
        active++;
      } else {
        history++;
      }
    });
    return { activeOrdersCount: active, historyOrdersCount: history };
  }, [orders]);
  const sufixoMaisPedidos =
    user && temMaisPedidosDoCliente && !consultaSemContaAberta ? "+" : "";
  const contagemEmAndamento = `${activeOrdersCount}${sufixoMaisPedidos}`;
  const contagemHistorico = `${historyOrdersCount}${sufixoMaisPedidos}`;

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const isActive = pedidoEmAndamento(o);
      return ordersTab === "active" ? isActive : !isActive;
    });
  }, [orders, ordersTab]);

  // "Consultar de novo" (aqui ou nos detalhes do pedido) apagou o retrato: esta
  // tela fica montada o tempo todo, então esvazia a lista guardada em memória e
  // remonta a busca do zero, já na aba "Rastrear sem Conta".
  useEffect(() => {
    const aoLimpar = () => {
      setPedidosConvidado([]);
      setRetratoEm(null);
      setRetratoSaiuDaTela(false);
      setBuscaDoRastreio((n) => n + 1);
    };
    globalThis.addEventListener(EVENTO_RETRATO_LIMPO, aoLimpar);
    return () => globalThis.removeEventListener(EVENTO_RETRATO_LIMPO, aoLimpar);
  }, []);

  // O retrato venceu (15 min) com a lista ainda na memória da tela: esta tela
  // fica montada o tempo todo, e só o aparelho soltava o dado — a lista velha
  // seguia à vista e "Ver detalhes" caía em "Entre na conta" para quem nunca
  // teve conta. A lista sai da memória no mesmo instante (mesma régua do
  // aparelho: `retratoVenceu`) e a tela manda consultar de novo.
  //
  // Três gatilhos para o mesmo esvaziamento, porque o relógio sozinho não basta:
  // o `setTimeout` do navegador pode dormir com o aparelho (volta à aba, troca de
  // `isActive`/`activeTab`) e a volta ao primeiro plano (`visibilitychange`) é o
  // que o acorda sem a pessoa trocar de aba.
  //
  // Só vale para o que tem horário (`retratoEm`): a lista de uma consulta recém
  // feita com o aparelho sem armazenamento vive na memória e segue valendo até o
  // prazo, como antes. Conta aberta não passa por aqui (a lista dela é viva).
  useEffect(() => {
    // Entrou numa conta: o aviso de "saiu da tela" é do convidado e não volta
    // quando a pessoa sair da conta depois.
    if (user) {
      setRetratoSaiuDaTela(false);
      return;
    }
    if (retratoEm === null || pedidosConvidado.length === 0) return;
    const esvaziar = () => {
      setPedidosConvidado([]);
      setRetratoEm(null);
      setRetratoSaiuDaTela(true);
      // Remonta a busca do zero (mesmo gesto do "Consultar de novo"): o
      // formulário não pode ficar no passo do código com o e-mail, o WhatsApp e
      // o código antigos na tela depois de a tela dizer que eles saíram.
      setBuscaDoRastreio((n) => n + 1);
      // A leitura apaga o retrato vencido do aparelho, se ainda estiver lá.
      lerRetratoDoConvidado();
    };
    if (retratoVenceu(retratoEm)) {
      esvaziar();
      return;
    }
    const aoVoltarAoPrimeiroPlano = () => {
      if (document.visibilityState === "visible" && retratoVenceu(retratoEm)) {
        esvaziar();
      }
    };
    document.addEventListener("visibilitychange", aoVoltarAoPrimeiroPlano);
    const faltam = retratoEm + PRAZO_DO_RETRATO_MS - Date.now();
    const relogio = setTimeout(esvaziar, faltam + 1);
    return () => {
      clearTimeout(relogio);
      document.removeEventListener("visibilitychange", aoVoltarAoPrimeiroPlano);
    };
  }, [user, retratoEm, pedidosConvidado.length, isActive, activeTab]);

  useEffect(() => {
    // `isActive` entra aqui porque a aba não troca mais por baixo do detalhe
    // (efeito do `initialTab`): é o voltar à tela que refaz a leitura.
    if (!isReady || !isActive) return;
    if (activeTab === "orders") {
      if (user) {
        setIsLoadingOrders(true);
        // A lista não é mais copiada para cá: `fetchUserOrders` atualiza o
        // estado do hook (useOrders.ts:952-954) e a aba deriva dele — é isso
        // que faz o realtime alcançar a aba (laudo #3, onda 2). Na corrida
        // perdida de recarga, o próprio hook NÃO grava o `[]` do aborto
        // (useOrders.ts:970-977), então a lista em tela não pisca.
        fetchUserOrders().then(() => {
          setIsLoadingOrders(false);
          setPrimeiraBuscaFeita(true);
          setOrderViewMode("user");
        });
      } else {
        setOrderViewMode("guest");
        // Retrato vencido (ou sem horário, formato antigo) volta null: já foi apagado.
        const retrato = lerRetratoDoConvidado();
        if (retrato && retrato.pedidos.length > 0) {
          setPedidosConvidado(retrato.pedidos);
          setRetratoEm(retrato.consultadoEm);
          setRetratoSaiuDaTela(false);
        }
      }
    }
  }, [user, fetchUserOrders, activeTab, isReady, isActive]);

  // "Tentar de novo" da lista de pedidos: refaz a leitura do servidor. O hook
  // limpa o erro quando a resposta vem ok e o mantém se falhar de novo.
  const devolverFocoDoRetryRef = useRef(false);
  const tentarCarregarPedidosDeNovo = useCallback(() => {
    devolverFocoDoRetryRef.current = true;
    setIsLoadingOrders(true);
    fetchUserOrders().then(() => {
      setIsLoadingOrders(false);
      setPrimeiraBuscaFeita(true);
    });
  }, [fetchUserOrders]);

  // Foco de quem tocou em "Tentar de novo": se a leitura falhar de novo, o
  // botão continua montado (a OrderList o mantém, "Carregando…") e o foco
  // fica nele. Se der certo, o botão sai de cena — o foco vai para o painel
  // da aba (tabIndex -1, estável), em vez de cair no corpo da página.
  useEffect(() => {
    if (!devolverFocoDoRetryRef.current || isLoadingOrders) return;
    devolverFocoDoRetryRef.current = false;
    if (!erroDosPedidos) document.getElementById("painel-orders")?.focus();
  }, [isLoadingOrders, erroDosPedidos]);

  useEffect(() => {
    const getScrollElement = () => document.querySelector("main");

    const initialMain = getScrollElement();
    if (initialMain) {
      initialMain.scrollTop = 0;
    }

    // Handle micro-delays for React lazy-load mounts and Framer-Motion transition settle times
    const rafHandle = requestAnimationFrame(() => {
      const el = getScrollElement();
      if (el) el.scrollTop = 0;
    });

    const timer1 = setTimeout(() => {
      const el = getScrollElement();
      if (el) el.scrollTop = 0;
    }, 50);

    const timer2 = setTimeout(() => {
      const el = getScrollElement();
      if (el) el.scrollTop = 0;
    }, 150);

    return () => {
      cancelAnimationFrame(rafHandle);
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [activeTab]);

  const subtotal = useMemo(
    () =>
      cart.reduce((sum, item) => {
        if (!item?.product) return sum;
        // Laudo 31/08 (menor E): regra única do preço em preco-vendido.ts —
        // `||` cobrava o preço cheio de variação com override ZERO.
        // T29-01: produto com `price: 0` e variação com `priceOverride > 0`
        // precisa somar normalmente; dado corrompido sem número finito
        // (`undefined`, `NaN`, `Infinity`) fica fora da soma.
        const preco = precoVendido(
          item.product,
          item.product.variants?.find((v) => v.id === item.variantId),
        );
        if (!Number.isFinite(preco)) return sum;
        return sum + preco * (item.quantity || 0);
      }, 0),
    [cart],
  );

  const cartCount = useMemo(
    () => cart.reduce((sum, item) => sum + (item.quantity || 0), 0),
    [cart],
  );

  // SEM CONTA, o que vale para ESTE carrinho (regras do checkout): o motivo que
  // já obriga a entrar; sem nenhum, paga na hora de receber e a frase diz o que
  // só a conta libera. Só texto — quem barra é o checkout e o servidor.
  const motivoDaConta = pedeContaParaPagarPeloApp
    ? "Nesta loja o pagamento é feito pelo app, por isso é preciso entrar na sua conta para finalizar."
    : cartCount > LIMITE_DE_UNIDADES_DO_VISITANTE
      ? FRASE_TETO_DE_UNIDADES_DO_VISITANTE
      : onlineLigado &&
          selectedShippingOption &&
          !ehModalidadeDaLoja(selectedShippingOption.id)
        ? "Com a entrega escolhida, o pagamento é feito pelo app: entre na sua conta para finalizar."
        : null;
  // Loja que só entrega na região não leva o pedido para fora nem com conta.
  const oQueSoAContaLibera =
    config.shippingCoverage === "local"
      ? "pagar agora pelo app"
      : "pagar agora pelo app ou receber fora da cidade";
  const fraseSemConta = onlineLigado
    ? `Sem conta, você paga na hora de receber. Para ${oQueSoAContaLibera}, entre na conta.`
    : "Sem conta, você paga na hora de receber.";

  // T3 (23/09): a promessa que vale para a barra de progresso é a do CANAL
  // da modalidade ESCOLHIDA (local ou nacional) — nunca mais só a local.
  // Sem escolha, o resultado não é exibido (a `ShippingProgress` só monta
  // com `!freteIndefinido`, mais abaixo), então o default "nacional" aqui é
  // inofensivo.
  const promessaDoCanalEscolhido = useMemo(() => {
    const promessas = promessasDeFrete(config);
    return ehModalidadeDaLoja(selectedShippingOption?.id)
      ? promessas.local
      : promessas.nacional;
  }, [config, selectedShippingOption?.id]);

  // FRETE RECALCULANDO: mudou a quantidade, a calculadora espera o debounce e
  // recota MANTENDO a opção escolhida — o preço dela é do carrinho anterior.
  // Enquanto ela diz "cotando", frete e Total ficam "A calcular" (mesma regra
  // do checkout, `freteEmCotacao` em CheckoutView.tsx); sem isso o Total
  // somava o frete (ou o "GRÁTIS") da quantidade antiga ao subtotal novo.
  const [statusDoFrete, setStatusDoFrete] = useState<StatusDaCotacao>("ocioso");
  const freteEmCotacao = cart.length > 0 && statusDoFrete === "cotando";
  const freteIndisponivelNoCep =
    statusDoFrete === "erro" || statusDoFrete === "vazio";

  const {
    progressPercent,
    amountToFree,
    shipping,
    total,
    savings,
    isNearlyThere,
  } = useMemo(() => {
    if (cart.length === 0)
      return {
        progressPercent: 0,
        amountToFree: 0,
        shipping: 0,
        total: 0,
        savings: 0,
        isNearlyThere: false,
      };

    // FRETE V2 (onda D-1, 03/09): o grátis do carrinho é o VEREDITO ÚNICO do
    // CartContext (`freteGratis` — presets de presets-de-frete-gratis.ts,
    // modelo exclusivo). Até hoje este memo mantinha a cópia ANTIGA da regra,
    // morta duas vezes aqui:
    //  1. leitura INCONDICIONAL de `product.freeShipping` (mostrava
    //     "Economizou"/grátis com item marcado mesmo com o preset desligado
    //     — a marcação só vale dentro do preset "por_produto");
    //  2. trava `&& !!user` no limiar (convidado tem o MESMO direito do
    //     logado — a entrega dele é local e o frete local entra na mesma
    //     regra; lição #53: regra copiada diverge).
    //
    // REVISÃO A3 (frete v2, 03/09): `savings` ZEROU nos dois caminhos. Ele
    // comparava contra `config.shippingFee` — a taxa fixa que MORREU nesta
    // branch (campo órfão no banco; o edge não cota mais por ela), então
    // "Economizou R$ X" media a economia contra um preço que não existe. O
    // que de fato deixaria de ser cobrado é a cotação/entrega local — e, com
    // o grátis ativo, não há cotação em mãos para citar número nenhum. Sem
    // número honesto, sem número: o selo diz "Frete grátis aplicado".
    //
    // Barra de progresso segue o limiar da MODALIDADE ESCOLHIDA (T3, 23/09
    // — antes só existia a regra local; agora local e nacional têm
    // estratégias independentes, e o limiar certo é o do canal que está de
    // fato na mesa). SEM trava de login (mesmo padrão do CartReminder na
    // frente B). "desligado" e "por_produto" não têm barra de valor — quem
    // comunica o grátis por produto é a marcação no produto.
    const isRuleActive =
      promessaDoCanalEscolhido.estrategia === "acima_de_valor";
    const meta = promessaDoCanalEscolhido.minimo;

    // CASO A (revisão Opus, pós-T3, 23/09): `store-pickup` chega SEMPRE com
    // preço 0 da edge — isso não é a meta de VALOR batida (a retirada é
    // grátis por natureza, com QUALQUER preset). Sem esta guarda, o atalho
    // `freteGratis` abaixo mostrava 100%/"Faltam R$ 0,00" para uma loja cuja
    // meta local a cliente ainda não alcançou. Só pula o atalho quando a
    // retirada está em jogo E existe meta de valor E ela AINDA não foi
    // batida — meta já batida (ou canal sem meta de valor, "sempre"/
    // "por_produto") continua no atalho: a promessa ali é real.
    const ehRetiradaEscolhida = ehRetiradaNaLoja(selectedShippingOption?.id);
    const retiradaComMetaNaoBatida =
      ehRetiradaEscolhida && isRuleActive && !atingiuOMinimo(subtotal, meta);

    if (freteGratis && !retiradaComMetaNaoBatida) {
      return {
        progressPercent: 100,
        amountToFree: 0,
        shipping: freteEmCotacao ? null : 0,
        total: freteEmCotacao ? null : subtotal,
        savings: 0,
        isNearlyThere: false,
      };
    }

    // Em CENTAVOS inteiros, como o resto do app (`atingiuOMinimo`): 10,10 +
    // 10,20 soma 20.299999999999997 em reais crus, e a comparação crua dizia
    // "Adicione mais R$ 0,00" e 99% com a meta de R$ 20,30 já batida (visível
    // quando a opção escolhida não recebe o grátis). Meta batida = 100% e nada
    // falta; senão `metaC` é maior que `subC`, logo maior que zero.
    const subC = Math.round(subtotal * 100);
    const metaC = Math.round(meta * 100);
    const metaBatida = isRuleActive && atingiuOMinimo(subtotal, meta);
    const progress = !isRuleActive
      ? 0
      : metaBatida
        ? 100
        : Math.min((subC / metaC) * 100, 100);
    const diff = isRuleActive ? Math.max(0, (metaC - subC) / 100) : 0;
    // FRETE INDEFINIDO (laudo caça-bugs 30/08, achado 7): com provedor de
    // cotação real e nenhuma cotação escolhida, `ctxShippingFee` é o chute de
    // fábrica — exibir `null` ("A calcular") e NÃO somar frete ao total.
    // REVISÃO A3: `save` zerou junto — comparava contra `config.shippingFee`,
    // o preço morto da taxa fixa (ver o comentário acima).
    const ship = freteIndefinido || freteEmCotacao ? null : ctxShippingFee;
    // TOTAL SÓ FECHA COM FRETE CONHECIDO: com `ship === null` o que existe é
    // "produtos, frete zero" — número que a cliente leria como total e que o
    // checkout (que já não fecha total sem frete) contradiria. `null` aqui
    // vira "A calcular" nos dois resumos. Frete 0 conhecido (retirada na
    // loja, grátis, transportadora a R$ 0) NÃO é `null` e segue fechado.
    const tot = ship === null ? null : subtotal + ship;
    const save = 0;
    const nearly = Boolean(isRuleActive && progress >= 70 && progress < 100);

    return {
      progressPercent: isRuleActive ? progress : 0,
      amountToFree: diff,
      shipping: ship,
      total: tot,
      savings: save,
      isNearlyThere: nearly,
    };
  }, [
    subtotal,
    promessaDoCanalEscolhido,
    freteGratis,
    cart.length,
    ctxShippingFee,
    freteIndefinido,
    freteEmCotacao,
    selectedShippingOption?.id,
  ]);

  const freeShippingProducts = useMemo(() => {
    return getFreeShippingEligibleProducts(
      cart.filter((i) => i?.product?.id).map((i) => i.product.id),
    );
  }, [cart, getFreeShippingEligibleProducts]);

  // UI-191 (G10): a pergunta de "esvaziar" é a caixa de confirmação da casa
  // (AlertDialog), não o `confirm()` do navegador -- que numa loja instalada
  // aparece com o endereço do site e o visual do sistema. Mesma ação: só
  // `clearCart()`, só depois do "sim".
  const [confirmandoEsvaziar, setConfirmandoEsvaziar] = useState(false);
  useVoltarFechaAFolha(confirmandoEsvaziar, () =>
    setConfirmandoEsvaziar(false),
  );
  // A caixa abre por ESTADO (sem AlertDialogTrigger): o Radix não tem gatilho
  // para devolver o foco e ele cairia no body. Guardamos quem estava focado ao
  // abrir (o botão "Esvaziar carrinho") e o devolvemos em `onCloseAutoFocus`.
  const focoAoEsvaziarRef = useRef<HTMLElement | null>(null);
  const confirmouEsvaziarRef = useRef(false);
  const handleClearCart = useCallback(() => {
    const ativo = document.activeElement;
    focoAoEsvaziarRef.current = ativo instanceof HTMLElement ? ativo : null;
    setConfirmandoEsvaziar(true);
  }, []);

  const regiaoDoCarrinhoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pendente = focoAoRemoverRef.current;
    if (!pendente) return;
    const linhas = cart.filter((item) => item?.product?.id);
    if (
      linhas.some(
        (item) =>
          `${item.product.id}-${chaveDaLinha(item) || "default"}` ===
          pendente.chave,
      )
    )
      return;
    focoAoRemoverRef.current = null;
    // A remoção espera 300ms: se a pessoa já foi a outro controle, não puxar de volta.
    if (
      document.activeElement !== pendente.origem &&
      document.activeElement !== document.body
    )
      return;
    const proxima = linhas[Math.min(pendente.indice, linhas.length - 1)];
    const chave = proxima
      ? `${proxima.product.id}-${chaveDaLinha(proxima) || "default"}`
      : null;
    const destino = chave
      ? [
          ...(regiaoDoCarrinhoRef.current?.querySelectorAll<HTMLButtonElement>(
            "[data-remover-item]",
          ) ?? []),
        ].find((botao) => botao.dataset.removerItem === chave)
      : regiaoDoCarrinhoRef.current?.querySelector<HTMLElement>(
          "[data-carrinho-vazio]",
        );
    destino?.focus();
  }, [cart]);

  useEffect(() => {
    const timers = timersDeRemocaoRef.current;
    return () => {
      for (const entrada of timers.values()) clearTimeout(entrada.timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (usuarioAnteriorRemocaoRef.current === usuarioId) return;
    usuarioAnteriorRemocaoRef.current = usuarioId;
    cancelarRemocoesPendentes();
  }, [usuarioId, cancelarRemocoesPendentes]);

  useEffect(() => {
    const timers = timersDeRemocaoRef.current;
    if (timers.size === 0) return;
    const chavesNoCarrinho = new Set(
      cart
        .filter((item) => item?.product?.id)
        .map((item) => `${item.product.id}-${chaveDaLinha(item) || "default"}`),
    );
    const removidas: string[] = [];
    for (const [key, entrada] of timers.entries()) {
      if (!chavesNoCarrinho.has(key)) {
        clearTimeout(entrada.timer);
        timers.delete(key);
        removidas.push(key);
      }
    }
    if (removidas.length === 0) return;
    setRemovingIds((atual) => {
      const proximo = new Set(atual);
      let mudou = false;
      for (const key of removidas) {
        if (proximo.delete(key)) mudou = true;
      }
      return mudou ? proximo : atual;
    });
    setRemovingId((atual) =>
      atual !== null && removidas.includes(atual) ? null : atual,
    );
  }, [cart]);

  const cartRef = useRef(cart);
  useLayoutEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const handleRemove = useCallback(
    (productId: string, variantId?: string) => {
      const key = `${productId}-${variantId || "default"}`;
      if (timersDeRemocaoRef.current.has(key)) return;
      const ativo = document.activeElement;
      if (ativo instanceof HTMLElement && ativo.dataset.removerItem === key) {
        focoAoRemoverRef.current = {
          origem: ativo,
          chave: key,
          indice: cartRef.current
            .filter((item) => item?.product?.id)
            .findIndex(
              (item) =>
                `${item.product.id}-${chaveDaLinha(item) || "default"}` === key,
            ),
        };
      }
      setRemovingId(key);
      setRemovingIds((atual) => {
        if (atual.has(key)) return atual;
        const proximo = new Set(atual);
        proximo.add(key);
        return proximo;
      });
      const timer = setTimeout(() => {
        if (timersDeRemocaoRef.current.get(key)?.timer !== timer) return;
        timersDeRemocaoRef.current.delete(key);
        setRemovingIds((atual) => {
          if (!atual.has(key)) return atual;
          const proximo = new Set(atual);
          proximo.delete(key);
          return proximo;
        });
        setRemovingId((atual) => (atual === key ? null : atual));
        // A lixeira é o fluxo que pede o aviso com "Desfazer" (UI-170): quem
        // injeta o próprio `onRemove` segue com o contrato de antes.
        if (propOnRemove) propOnRemove(productId, variantId);
        else removeFromCart(productId, variantId, { comDesfazer: true });
      }, 300);
      timersDeRemocaoRef.current.set(key, { timer, productId, variantId });
    },
    [propOnRemove, removeFromCart],
  );
  function navegarAbasPeloTeclado(evento: KeyboardEvent<HTMLButtonElement>) {
    if (evento.altKey || evento.ctrlKey || evento.metaKey || evento.shiftKey)
      return;
    let destino: string;
    switch (evento.key) {
      case "Home":
        destino = "tab-cart";
        break;
      case "End":
        destino = "tab-orders";
        break;
      case "ArrowLeft":
      case "ArrowRight":
        destino =
          evento.currentTarget.id === "tab-cart" ? "tab-orders" : "tab-cart";
        break;
      default:
        return;
    }
    evento.preventDefault();
    const aba =
      evento.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
        `#${destino}`,
      );
    if (aba && aba !== evento.currentTarget) {
      aba.focus();
      aba.click();
    }
  }

  // Caça 4 (C5): a retirada na loja chega com preço 0 por natureza -- os dois
  // resumos (computador e rodapé do celular) dizem "Retirada na loja" e não
  // anunciam "frete grátis", que seria promessa que a loja pode não ter.
  const retiradaEscolhida = ehRetiradaNaLoja(selectedShippingOption?.id);
  const freteIncompativelComPagamentoNaEntrega =
    !onlineLigado &&
    primeiraFormaNaEntrega !== undefined &&
    pagamentoIncompativelComFrete({
      temOpcaoSelecionada: !!selectedShippingOption,
      ehEntregaLocal: ehModalidadeDaLoja(selectedShippingOption?.id),
      paymentMethod: primeiraFormaNaEntrega,
      pagamentoOnlineLigado: onlineLigado,
    });
  // Sem app, o visitante não tem o que ouvir quando também não dá para pagar ao
  // receber: nenhuma forma na entrega, ou uma entrega que exige o app.
  const mostraConviteSemConta =
    !lojaSePreparando &&
    !(soPeloApp && !onlineLigado) &&
    !freteIncompativelComPagamentoNaEntrega;
  return (
    <div
      ref={regiaoDoCarrinhoRef}
      data-carrinho-desktop={activeTab === "cart" ? "tela" : undefined}
      data-pedidos-sem-abas={pedidosSemAbas ? "" : undefined}
      className="pb-customer-summary flex min-h-full flex-col bg-background text-foreground"
    >
      {/* Laudo de acessibilidade 05/09 (onda 3, item B1): o carrinho não
          tinha NENHUM heading — leitor de tela sem título de página.
          sr-only: zero pixel muda. Rodada 2 (Codex, 08/09, item 4): com
          initialTab="orders" a tela visível é "Meus Pedidos", mas o h1
          continuava dizendo "Carrinho" — agora acompanha a aba ativa. */}
      {pedidosSemAbas && <p data-pedidos-selo="">Área do cliente</p>}
      <h1
        id={idTituloDaTela}
        tabIndex={pedidosSemAbas ? -1 : undefined}
        data-pedidos-titulo=""
        className="sr-only"
      >
        {activeTab === "orders"
          ? pedidosSemAbas
            ? "Meus pedidos"
            : "Meus Pedidos"
          : "Carrinho"}
      </h1>
      {pedidosSemAbas && (
        <p data-pedidos-descricao="">
          Acompanhe suas compras e consulte seu histórico.
        </p>
      )}
      {/* No computador, Carrinho e Meus pedidos já têm acesso separado no cabeçalho. */}
      {!computador && (
        <div className="sticky top-[-2px] z-50 bg-background/95 px-4 py-3 backdrop-blur-md min-[380px]:px-5 lg:mx-auto lg:w-full lg:px-8 lg:has-[#tab-orders[aria-selected=true]]:min-w-[min(100%,1280px)] lg:has-[#tab-cart[aria-selected=true]]:max-w-7xl lg:has-[#tab-orders[aria-selected=true]]:max-w-[1216px] 2xl:has-[#tab-cart[aria-selected=true]]:max-w-[1440px] 2xl:has-[#tab-orders[aria-selected=true]]:max-w-[1440px]">
          <div
            className="relative flex overflow-hidden rounded-2xl bg-muted/60 p-1"
            role="tablist"
            ref={faixaDeAbasRef}
          >
            <motion.div
              aria-hidden="true"
              className="absolute inset-y-1 rounded-xl bg-foreground"
              initial={false}
              animate={{
                left: activeTab === "cart" ? "4px" : "50%",
                width: "calc(50% - 4px)",
              }}
              transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
            />

            <button
              id="tab-cart"
              role="tab"
              aria-selected={activeTab === "cart"}
              aria-controls="painel-cart"
              tabIndex={activeTab === "cart" ? 0 : -1}
              onKeyDown={navegarAbasPeloTeclado}
              onClick={() => {
                haptic.light();
                setActiveTab("cart");
                onNavigate("cart");
              }}
              className={cn(
                "relative z-10 h-11 flex-1 rounded-xl px-3 text-[15px] font-semibold transition-colors duration-300",
                activeTab === "cart"
                  ? "text-background"
                  : "text-muted-foreground",
              )}
            >
              Carrinho ({cartCount})
            </button>

            <button
              id="tab-orders"
              role="tab"
              aria-selected={activeTab === "orders"}
              aria-controls="painel-orders"
              tabIndex={activeTab === "orders" ? 0 : -1}
              onKeyDown={navegarAbasPeloTeclado}
              onClick={() => {
                haptic.light();
                setActiveTab("orders");
                onNavigate("orders");
              }}
              className={cn(
                "relative z-10 h-11 flex-1 rounded-xl px-3 text-[15px] font-semibold transition-colors duration-300",
                activeTab === "orders"
                  ? "text-background"
                  : "text-muted-foreground",
              )}
            >
              Meus pedidos
            </button>
          </div>
        </div>
      )}

      <div
        data-carrinho-peca="corpo"
        className="relative flex w-full flex-1 flex-col overflow-hidden lg:overflow-visible"
      >
        <AnimatePresence mode="wait" initial={false} custom={tabDirection}>
          {activeTab === "cart" ? (
            <motion.div
              key="cart-content"
              id="painel-cart"
              role={computador ? "region" : "tabpanel"}
              aria-labelledby={computador ? idTituloDaTela : "tab-cart"}
              custom={tabDirection}
              variants={tabVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{
                x: { ease: [0.16, 1, 0.3, 1], duration: 0.38 },
                opacity: { duration: 0.2 },
              }}
              className="flex w-full flex-1 flex-col"
            >
              {/* O carrinho foi esvaziado na criação do pedido: o Pix que
                  ficou esperando é lembrado aqui também. */}
              {cart.length === 0 && (
                <AvisoDePedidoAguardandoPagamentoDaConta
                  userId={user?.id}
                  onNavigate={onNavigate}
                  ativo={isActive}
                  className="mx-4 mt-4 min-[380px]:mx-5 md:mx-auto md:w-full md:max-w-md"
                />
              )}
              {cart.length === 0 ? (
                <div
                  data-carrinho-vazio
                  role="region"
                  aria-label="Carrinho"
                  tabIndex={-1}
                  className="flex flex-1 items-center justify-center"
                >
                  {/* Lendo o carrinho salvo da conta: ainda não dá para dizer
                      "vazio" (caça 11-D #6). `isLoading` termina sempre — o
                      `finally` da leitura e o tempo-limite de 8 s. */}
                  {lendoOCarrinhoSalvo && !propCart ? (
                    <div
                      role="status"
                      className="flex flex-col items-center gap-3 px-6 py-16"
                    >
                      <Skeleton className="h-4 w-40" />
                      <p className="text-sm text-muted-foreground">
                        Carregando seu carrinho…
                      </p>
                    </div>
                  ) : carrinhoSalvoNaoLido && !propCart ? (
                    // A leitura destravou sem conseguir ler o carrinho da
                    // conta: lista vazia NÃO é "carrinho vazio" (a cliente
                    // acharia que perdeu o que salvou). Cai sozinha quando a
                    // releitura (automática ou o botão) dá certo.
                    <CarrinhoSalvoNaoLido
                      onTentarDeNovo={relerCarrinhoSalvo}
                      onSair={() => {
                        haptic.medium();
                        onNavigate("home");
                      }}
                      rotuloDoSair="Explorar Produtos"
                    />
                  ) : (
                    <EmptyCart onNavigate={onNavigate} />
                  )}
                </div>
              ) : (
                <div
                  data-carrinho-peca="grade"
                  className="mx-auto flex w-full max-w-7xl flex-col items-stretch gap-6 px-4 pb-6 pt-1 min-[380px]:px-5 lg:flex-row lg:items-start lg:gap-8 lg:px-8 lg:py-6 2xl:max-w-[1440px]"
                >
                  {/* Coluna Esquerda: Itens, Frete Grátis e Checkout Convidado */}
                  <div
                    data-carrinho-peca="itens"
                    className="w-full min-w-0 flex-1 space-y-6"
                  >
                    {carrinhoSalvoNaoLido && !propCart && (
                      <FaixaCarrinhoSalvoNaoLido
                        onTentarDeNovo={relerCarrinhoSalvo}
                      />
                    )}
                    {/* 20261655000000: a loja nova que ainda não tem como
                        receber pedido nenhum avisa no TOPO, antes do checkout. */}
                    {lojaSePreparando && <AvisoLojaSePreparando cart={cart} />}
                    <CartItemsList
                      cart={cart}
                      removingId={removingId}
                      removingIds={removingIds}
                      onUpdateQuantity={onUpdateQuantity}
                      onRemove={handleRemove}
                      handleClearCart={handleClearCart}
                    />

                    {/* FRETE V2 (onda D-1): o grátis agora é o veredito
                        único do CartContext (`freteGratis` — a cópia antiga
                        `hasFreeShippingItem` lia a marcação incondicional e
                        escondia a calculadora mesmo com o preset desligado).
                        CORREÇÃO CartView-495 (15/09): a calculadora NÃO
                        soma mais `&& !freteGratis` na condição. No preset
                        "por_produto" o `freteGratis` do CartContext lê a
                        marcação `product.freeShipping` do SNAPSHOT do
                        carrinho (localStorage) — a RPC do pedido lê
                        `produtos.frete_gratis` FRESCO do banco na hora de
                        fechar (20261081000000:294-318) e recusa o pedido
                        pedindo uma opção de entrega (:324-326) quando os
                        dois discordam. Esconder a calculadora enquanto o
                        cliente ACHA que é grátis tirava dele a única chance
                        de deixar um `shipping_option_id` pronto para esse
                        caso. A própria `ShippingCalculator` já lê o mesmo
                        `freteGratis` (via `useCartState`) e se rotula
                        sozinha como "GRÁTIS" nesse estado — ver
                        shipping-calculator-frete-gratis-fonte-unica.test.tsx —,
                        então nada muda visualmente quando os dois lados
                        concordam; só passa a existir uma saída quando
                        discordam. */}
                    {/* Uma calculadora cotando por vez: o carrinho continua
                        montado atrás do checkout (aba mantida viva), e o
                        checkout tem a própria. Fora da aba, esta desmonta —
                        o lacre do desmonte descarta a resposta em voo. */}
                    {cart.length > 0 && isActive && (
                      <div data-carrinho-peca="frete" className="space-y-3">
                        <ShippingCalculator
                          key={user?.id ?? "convidado"}
                          contaDoCliente={user?.id ?? null}
                          cart={cart}
                          selectedOption={selectedShippingOption}
                          selecaoEscolhidaPelaCliente={
                            freteEscolhidoPelaCliente
                          }
                          onSelectOption={setSelectedShippingOption}
                          onCepValidated={setShippingCep}
                          onStatusChange={setStatusDoFrete}
                          cepDestino={cepDoDestino}
                          cepDaSelecao={shippingCep}
                          destino={
                            enderecoDestino
                              ? {
                                  apelido: enderecoDestino.name,
                                  resumo: resumoDoEndereco(enderecoDestino),
                                }
                              : null
                          }
                          mensagemSemDestino={
                            !user
                              ? "O frete é calculado pelo endereço de entrega, que você informa na finalização da compra."
                              : lendoOsEnderecos
                                ? "Carregando seus endereços…"
                                : enderecosFalharam
                                  ? "Não conseguimos carregar seus endereços agora."
                                  : "Cadastre um endereço para ver o frete e o prazo — ou continue e informe o endereço na finalização."
                          }
                          acaoDoEndereco={
                            !user ||
                            lendoOsEnderecos ? null : enderecosFalharam ? (
                              <button
                                type="button"
                                onClick={() => void lerEnderecosDaConta()}
                                className="min-h-11 select-none rounded-xl border border-solid border-border bg-background px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-muted"
                              >
                                Tentar de novo
                              </button>
                            ) : addresses.length > 0 ? (
                              <button
                                ref={botaoTrocarRef}
                                type="button"
                                aria-haspopup="dialog"
                                aria-expanded={escolhendoEndereco}
                                onClick={() => {
                                  haptic.light();
                                  devolverFocoAoTrocarRef.current = true;
                                  setEscolhendoEndereco(true);
                                }}
                                className="min-h-11 select-none rounded-xl border border-solid border-border bg-background px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-muted"
                              >
                                Trocar
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={cadastrarEndereco}
                                className="min-h-11 select-none rounded-xl bg-foreground px-3 text-[13px] font-semibold text-background transition-colors hover:bg-foreground/90"
                              >
                                Cadastrar endereço
                              </button>
                            )
                          }
                        />
                        {freteIncompativelComPagamentoNaEntrega && (
                          <p
                            role="alert"
                            data-carrinho-peca="frete-incompativel"
                            className="rounded-xl border border-border bg-muted p-3 text-sm text-foreground"
                          >
                            Esta entrega precisa de pagamento pelo app, que esta
                            loja não oferece agora. Escolha outra entrega ou
                            fale com a loja.
                          </p>
                        )}
                        {/* SELETOR DE ENDEREÇO EM FOLHA (22/09, relato da
                            cliente no celular): o painel antigo nascia NO
                            FLUXO, logo abaixo do card de frete — com o
                            carrinho rolado até o fim, ele caía atrás do
                            rodapé fixo Total/Finalizar e da navegação, e
                            nada rolava até ele (medido: só o endereço já
                            escolhido ficava à vista; os outros e o "Novo
                            endereço" ficavam cobertos). A folha modal é
                            portalada no body em z-[130], ACIMA dos dois
                            rodapés; a lista rola DENTRO dela e o
                            "Cadastrar novo endereço" fica no rodapé da
                            folha, sempre à vista. Prova geométrica em
                            tests/e2e/jornada-trocar-endereco-carrinho.spec.ts. */}
                        <Sheet
                          open={
                            Boolean(user) &&
                            escolhendoEndereco &&
                            addresses.length > 0
                          }
                          onOpenChange={setEscolhendoEndereco}
                        >
                          <SheetContent
                            side="bottom"
                            data-carrinho-desktop="dialogo"
                            data-carrinho-peca="endereco"
                            data-testid="seletor-endereco-entrega"
                            className="mx-auto max-h-[85dvh] gap-0 rounded-t-3xl sm:max-w-md"
                            // A folha abre por ESTADO (sem SheetTrigger): o
                            // Radix não tem gatilho para devolver o foco e
                            // ele cairia no body. Volta ao "Trocar" — exceto
                            // quando a saída é o formulário de endereço ou
                            // a aba saiu de foco (botão desmontado).
                            onCloseAutoFocus={(evento) => {
                              evento.preventDefault();
                              const botao = botaoTrocarRef.current;
                              if (
                                devolverFocoAoTrocarRef.current &&
                                botao?.isConnected
                              ) {
                                botao.focus();
                              }
                            }}
                          >
                            <SheetHeader className="shrink-0 px-5 pb-3 pr-12 pt-5">
                              <SheetTitle className="text-base font-bold tracking-tight text-foreground">
                                Entregar em
                              </SheetTitle>
                              <SheetDescription className="text-[13px] text-muted-foreground">
                                Escolha onde receber o pedido. O frete é
                                recalculado para o endereço escolhido.
                              </SheetDescription>
                            </SheetHeader>
                            <div
                              data-testid="seletor-endereco-lista"
                              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-3"
                            >
                              <AddressList
                                addresses={addresses}
                                selectable
                                compact
                                selectedId={enderecoDestino?.id}
                                onSelect={(endereco) => {
                                  haptic.light();
                                  // Compara com o id GUARDADO, não com o
                                  // efetivo: se o guardado aponta para um
                                  // endereço que sumiu da lista, o carrinho
                                  // mostra o principal como "Selecionado" —
                                  // tocá-lo tem de trocar o id morto pelo
                                  // dele, ou o checkout envia um addressId
                                  // que não existe. Se a escolha atual era
                                  // automática (`=== false`), tocar no mesmo
                                  // id promove a escolha para explícita da
                                  // cliente. Mesmo id já explícito: só fecha.
                                  if (
                                    endereco.id !== enderecoSelecionadoId ||
                                    enderecoEscolhidoPelaCliente === false
                                  ) {
                                    setEnderecoSelecionadoId(
                                      endereco.id,
                                      "cliente",
                                    );
                                  }
                                  setEscolhendoEndereco(false);
                                }}
                              />
                            </div>
                            {/* Rodapé FIXO da folha: fora da área que rola,
                                com a área segura do aparelho (mesma
                                variável dos rodapés da casa). */}
                            <SheetFooter className="mt-0 shrink-0 border-t border-border bg-background px-5 pb-[calc(0.75rem+var(--safe-area-bottom,env(safe-area-inset-bottom,0px)))] pt-3">
                              <button
                                type="button"
                                onClick={cadastrarEndereco}
                                className="flex h-12 w-full select-none items-center justify-center rounded-2xl border border-dashed border-input text-[13px] font-semibold text-foreground transition-colors hover:bg-muted"
                              >
                                + Cadastrar novo endereço
                              </button>
                            </SheetFooter>
                          </SheetContent>
                        </Sheet>
                      </div>
                    )}

                    {/* Frete indefinido esconde o cartão de progresso: com
                        `shipping ?? 0` ele anunciava "Frete VIP Liberado" em
                        verde enquanto o rodapé dizia "A calcular" — duas
                        frases opostas na mesma tela (revisão da frente
                        horário-e-convidado, achado baixa). O frete sendo
                        RECOTADO (`freteEmCotacao`) também: a opção na mesa é
                        da quantidade anterior, e o "liberado" dela
                        contradiria o "A calcular" do resumo. */}
                    {user &&
                      cart.length > 0 &&
                      !freteIndefinido &&
                      !freteEmCotacao &&
                      !freteIndisponivelNoCep &&
                      // Só retirada e sem transportadora: a meta salva antes
                      // não vale para entrega nenhuma (a retirada já é grátis).
                      !semMetaDeFreteGratis(config) &&
                      deveExibirMetaDeFreteGratis(
                        // MENOR (revisão Opus, pós-T3): retirada na loja
                        // (`store-pickup`) SEMPRE chega a R$ 0 da edge — o
                        // preço zero dela não é a promessa da loja tendo
                        // batido. Sem esta guarda, uma loja com o grátis
                        // DESLIGADO ainda comemorava "Frete Grátis Liberado"
                        // assim que a cliente escolhia retirar. A barra de
                        // meta por valor (`temMetaPorValor`, abaixo) continua
                        // igual — ela não depende de retirada.
                        freteGratis &&
                          !ehRetiradaNaLoja(selectedShippingOption?.id),
                        promessaDoCanalEscolhido.estrategia ===
                          "acima_de_valor",
                      ) && (
                        <ShippingProgress
                          estado={estadoDaBarraDeFrete({
                            freteGratis,
                            ehRetirada: ehRetiradaNaLoja(
                              selectedShippingOption?.id,
                            ),
                            estrategiaDoCanal:
                              promessaDoCanalEscolhido.estrategia,
                            minimoDoCanal: promessaDoCanalEscolhido.minimo,
                            nationalBenefitScope: config.nationalBenefitScope,
                            subtotal,
                            precoDaOpcaoEscolhida: shipping,
                          })}
                          savings={savings}
                          progressPercent={progressPercent}
                          amountToFree={amountToFree}
                          isNearlyThere={isNearlyThere}
                          freeShippingProducts={freeShippingProducts}
                          onAddToCart={onAddToCart}
                          deferred={!isReady}
                          onNavigate={onNavigate}
                        />
                      )}

                    {/* Sem frete cotado (convidada, ou logada que ainda não
                        escolheu a entrega) o cartão de progresso acima não
                        existe — e o carrinho ficava mudo sobre frete grátis
                        enquanto a Home dizia "Liberado" ou "Faltam R$ X"
                        (medição de 30/10/2026). Aqui entra o MESMO aviso da
                        Home (mesmo componente, mesma conta, limite da
                        configuração da loja). Só informa: não mexe no frete
                        nem no total. Com frete cotado e logada segue só o
                        cartão de antes (sem aviso duplicado), e a retirada
                        na loja não fala de frete grátis. */}
                    {cart.length > 0 &&
                      (!user || freteIndefinido) &&
                      !freteIndisponivelNoCep &&
                      !ehRetiradaNaLoja(selectedShippingOption?.id) && (
                        <AvisoDeFreteGratis cartTotal={cartTotal} />
                      )}

                    {!user && cart.length > 0 && (
                      <div
                        data-carrinho-peca="convidado"
                        className="rounded-[18px] border border-border bg-muted/30 p-5"
                      >
                        {/* Header */}
                        <div className="mb-5 flex items-center gap-3">
                          <div className="flex size-11 items-center justify-center rounded-xl bg-foreground text-background">
                            <Sparkles className="size-5" />
                          </div>
                          <div>
                            <h3 className="text-[15px] font-semibold text-foreground">
                              Opções de Compra
                            </h3>
                            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                              Rápido e Seguro
                            </p>
                          </div>
                        </div>

                        {/* Options/Benefits List */}
                        <div
                          data-carrinho-peca="tipos-compra"
                          className="mb-5 space-y-4 border-t border-border pt-4"
                        >
                          <div className="flex gap-3">
                            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
                              <Truck className="size-4 text-foreground/70" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[13px] font-semibold text-foreground">
                                Entrar na conta
                              </p>
                              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                                {/* FRETE V2 (onda D-1, 03/09): a promessa
                                    "e ativar o frete grátis (acima de
                                    R$ X)" morreu com a trava de login da
                                    regra — convidado tem o MESMO direito
                                    do logado (frente B no CartContext;
                                    mesmo corte do "Faça login para
                                    liberar o Frete VIP" no CartReminder).
                                    "Acumular pontos" nunca existiu no app.
                                    Prometer ao convidado que o login
                                    libera o que ele JÁ ganha é promessa
                                    falsa. */}
                                Entre na sua conta para salvar seus itens.
                              </p>
                            </div>
                          </div>

                          {mostraConviteSemConta && (
                            <div className="flex gap-3">
                              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
                                <Sparkles className="size-4 text-foreground/70" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-foreground">
                                  {motivoDaConta
                                    ? "Entre para finalizar"
                                    : "Comprar como Convidado"}
                                </p>
                                <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
                                  {/* Só promete o que vale (caça 11-D #3). */}
                                  {motivoDaConta ?? fraseSemConta}
                                </p>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Button Actions */}
                        <div
                          data-carrinho-peca="acoes-compra"
                          className="flex flex-col gap-3"
                        >
                          <button
                            onClick={() => {
                              haptic.medium();
                              onNavigate("auth" as any);
                            }}
                            className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl bg-foreground text-[15px] font-semibold text-card transition-colors hover:bg-foreground/90 active:scale-[0.98]"
                          >
                            Entrar na conta
                            <ArrowRight className="size-5" />
                          </button>

                          {!lojaSePreparando && (
                            <>
                              <div className="flex items-center justify-center gap-3">
                                <div className="h-px flex-1 bg-border" />
                                <span className="text-[13px] text-muted-foreground">
                                  ou se preferir
                                </span>
                                <div className="h-px flex-1 bg-border" />
                              </div>

                              <button
                                onClick={() => {
                                  haptic.light();
                                  irAoCheckout();
                                }}
                                className="h-[52px] w-full rounded-2xl border border-solid border-border bg-background text-[15px] font-semibold text-foreground transition-colors hover:bg-muted active:scale-[0.98]"
                              >
                                {motivoDaConta
                                  ? "Ver o pedido antes de entrar"
                                  : "Continuar como Convidado"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Coluna Direita: Resumo do Pedido (Desktop Only) */}
                  <div
                    data-carrinho-peca="resumo"
                    className="sticky top-24 hidden w-full shrink-0 space-y-5 rounded-[18px] border border-border bg-background p-6 lg:top-[88px] lg:block lg:w-[380px]"
                  >
                    <div>
                      <h3 className="mb-1 text-lg font-bold tracking-tight text-foreground">
                        Resumo do Pedido
                      </h3>
                      <p
                        data-carrinho-peca="contagem-do-resumo"
                        className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground"
                      >
                        {cartCount}{" "}
                        {cartCount > 1
                          ? "itens selecionados"
                          : "item selecionado"}
                      </p>
                    </div>

                    <div className="space-y-3 border-t border-border pt-4">
                      <div className="flex items-center justify-between text-[15px]">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-semibold text-foreground">
                          {formatCurrency(subtotal)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-[15px]">
                        <span className="text-muted-foreground">Frete</span>
                        <span
                          className={cn(
                            "font-semibold",
                            retiradaEscolhida
                              ? "text-foreground"
                              : shipping === 0
                                ? "text-emerald-700 dark:text-emerald-400"
                                : shipping === null
                                  ? "text-muted-foreground"
                                  : "text-foreground",
                          )}
                        >
                          {retiradaEscolhida
                            ? "Retirada na loja"
                            : shipping === 0
                              ? "GRÁTIS"
                              : shipping === null
                                ? "A calcular"
                                : formatCurrency(shipping)}
                        </span>
                      </div>

                      {shipping === 0 && !retiradaEscolhida && (
                        <div className="flex items-center justify-between text-[15px]">
                          <span className="text-muted-foreground">Bônus</span>
                          <span className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                            <Sparkles className="size-3.5" />
                            Frete Grátis
                          </span>
                        </div>
                      )}

                      {amountToFree > 0 &&
                        !retiradaEscolhida &&
                        !freteIndefinido &&
                        !freteIndisponivelNoCep && (
                          <p className="flex items-start gap-2 rounded-[14px] border border-border p-3 text-[13px] leading-snug text-foreground">
                            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
                            <span>
                              Adicione mais{" "}
                              <span className="font-bold">
                                {formatCurrency(amountToFree)}
                              </span>{" "}
                              para garantir{" "}
                              <span className="font-bold">Frete Grátis</span>!
                            </span>
                          </p>
                        )}
                    </div>

                    <div className="flex items-end justify-between gap-3 border-t border-border pt-4">
                      <div>
                        <span className="mb-1 block font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                          Total
                        </span>
                        {/* Região viva SÓ no valor (o rodapé do celular faz o
                            mesmo): este painel e o rodapé se escondem com
                            `display: none`, então só um fala por vez. */}
                        <span
                          role="status"
                          aria-atomic="true"
                          className="text-2xl font-bold tracking-tight text-foreground"
                        >
                          {total === null
                            ? "A calcular"
                            : formatCurrency(total)}
                        </span>
                      </div>
                      {shipping === 0 && !retiradaEscolhida && (
                        /* REVISÃO A3 (frete v2, 03/09): o selo dizia
                           "Economizou R$ X" contra `config.shippingFee` —
                           preço morto da taxa fixa. Sem cotação alternativa
                           em mãos não há número honesto: só o fato. */
                        <span className="flex items-center gap-1.5 pb-1 text-[13px] font-medium text-emerald-700 dark:text-emerald-400">
                          <span className="size-1.5 rounded-full bg-emerald-500" />
                          Frete grátis aplicado
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={lojaSePreparando}
                      aria-describedby={
                        lojaSePreparando ? idAvisoLojaSePreparando : undefined
                      }
                      onClick={() => {
                        if (lojaSePreparando) return;
                        haptic.medium();
                        irAoCheckout();
                      }}
                      className="flex h-[52px] w-full items-center justify-center gap-3 rounded-2xl bg-foreground text-[15px] font-semibold text-background transition-colors hover:bg-foreground/90 active:scale-[0.98] lg:disabled:cursor-not-allowed lg:disabled:opacity-60"
                    >
                      Finalizar Compra
                      <ArrowRight className="size-5" />
                    </button>
                    {lojaSePreparando && (
                      <p
                        id={idAvisoLojaSePreparando}
                        className="lg:text-[13px] lg:leading-snug lg:text-muted-foreground"
                      >
                        {FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS}
                      </p>
                    )}

                    {/*
                      SÓ ENTRA AQUI O QUE A LOJA CUMPRE.

                      Havia mais dois selos até 18/08/2026, e os dois descreviam
                      recurso inexistente: "Envio expresso e código de rastreio
                      automático" (não há envio expresso, e o rastreio é digitado
                      à mão pela lojista no painel) e "Garantia de devolução fácil
                      em até 7 dias" (não existe fluxo de devolução — os status
                      são a #108, a política é a #46, ambas abertas).

                      Selo de confiança que promete o que não existe não gera
                      reclamação: gera cliente que paga, espera, não recebe e some.
                      Antes de acrescentar um selo novo aqui, exija o caminho que
                      o cumpre — a trava está em
                      tests/front/cart-view-promessas-que-a-loja-nao-cumpre.test.tsx.
                    */}
                    <div className="space-y-3 border-t border-border pt-4">
                      {/* Só o que a loja cumpre: com pagamento pelo app, quem
                          processa é o Mercado Pago; só na entrega, a cliente
                          paga direto à loja. Sem nenhum dos dois (loja se
                          preparando), nada a prometer. */}
                      {(onlineLigado || !soPeloApp) && (
                        <div className="flex items-center gap-3 text-muted-foreground">
                          <ShieldCheck className="size-4 flex-shrink-0" />
                          <span className="text-[13px] leading-tight">
                            {onlineLigado
                              ? "Pagamento pelo app processado pelo Mercado Pago."
                              : "Você paga na entrega, direto para a loja."}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="orders-content"
              id="painel-orders"
              tabIndex={-1}
              role={pedidosSemAbas ? "region" : "tabpanel"}
              aria-labelledby={pedidosSemAbas ? idTituloDaTela : "tab-orders"}
              custom={tabDirection}
              variants={tabVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{
                x: { ease: [0.16, 1, 0.3, 1], duration: 0.38 },
                opacity: { duration: 0.2 },
              }}
              className="flex w-full flex-1 flex-col px-4 pb-6 pt-0 focus:outline-none min-[380px]:px-5 lg:mx-auto lg:min-w-[min(100%,1280px)] lg:max-w-[1216px] lg:px-8 lg:pt-6 2xl:max-w-[1440px]"
            >
              {!user && retratoSaiuDaTela && orders.length === 0 && (
                <div
                  data-testid="aviso-retrato-venceu"
                  role="status"
                  className="mb-4 rounded-2xl border border-solid border-border bg-background px-4 py-3 text-[13px] font-medium text-foreground"
                >
                  Por segurança, os pedidos que você consultou saem da tela
                  depois de 15 minutos. Consulte de novo com o seu e-mail e o
                  código do pedido.
                </div>
              )}

              {user && consultaSemContaAberta && (
                <ConsultaSemContaNaConta
                  key={user.id}
                  onNavigate={onNavigate}
                  whatsappDaLoja={config.whatsappNumber}
                  onFechar={() => {
                    setConsultaAbertaPara(null);
                    document.getElementById("painel-orders")?.focus();
                  }}
                />
              )}

              {orderViewMode === "guest" && (
                <OrderSearch
                  key={buscaDoRastreio}
                  onNavigate={onNavigate}
                  whatsappDaLoja={config.whatsappNumber}
                  abrirNoRastreio={buscaDoRastreio > 0}
                  onOrdersFound={(foundOrders) => {
                    setPedidosConvidado(foundOrders);
                    // Acabou de consultar: o retrato é de agora (OrderSearch o
                    // gravou neste instante) e a lista abre na aba onde os
                    // pedidos achados estão, não atrás de "Nenhum pedido em
                    // andamento".
                    setRetratoEm(Date.now());
                    setRetratoSaiuDaTela(false);
                    trocarAbaDosPedidos(abaDosPedidos(foundOrders));
                  }}
                />
              )}

              {/* Rastreio sem conta: a lista é o retrato do que o servidor
                  respondeu na consulta e não atualiza sozinha — diz de que
                  hora é e deixa consultar de novo. */}
              {!user && orders.length > 0 && (
                <div
                  data-testid="aviso-retrato-do-convidado"
                  data-pedidos-retrato=""
                  className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-solid border-border bg-background px-4 py-3"
                >
                  <p className="flex min-w-0 flex-1 items-start gap-2 text-[13px] font-medium text-foreground">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500"
                    />
                    <span className="min-w-0">{textoDoRetrato(retratoEm)}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      haptic.light();
                      limparRetratoDoConvidado();
                    }}
                    className="min-h-11 rounded-xl bg-foreground px-4 text-sm font-bold text-background transition-all active:scale-95"
                  >
                    Consultar de novo
                  </button>
                </div>
              )}

              {/* Os botões ficam enquanto a lista é relida em segundo plano:
                  com pedidos na tela eles não esperam a rede, e sumir e voltar
                  empurrava os cartões para baixo. */}
              {orders.length > 0 && (
                <div
                  data-pedidos-filtros=""
                  className="mb-4 flex flex-wrap gap-2"
                >
                  <button
                    aria-pressed={ordersTab === "active"}
                    onClick={() => {
                      haptic.light();
                      trocarAbaDosPedidos("active");
                    }}
                    className={cn(
                      "h-11 rounded-xl border border-solid px-4 text-[15px] font-semibold transition-colors",
                      ordersTab === "active"
                        ? "border-foreground bg-foreground text-background"
                        : "border-border text-foreground/80 hover:bg-muted",
                    )}
                  >
                    Em andamento ({contagemEmAndamento})
                  </button>

                  <button
                    aria-pressed={ordersTab === "history"}
                    onClick={() => {
                      haptic.light();
                      trocarAbaDosPedidos("history");
                    }}
                    className={cn(
                      "h-11 rounded-xl border border-solid px-4 text-[15px] font-semibold transition-colors",
                      ordersTab === "history"
                        ? "border-foreground bg-foreground text-background"
                        : "border-border text-foreground/80 hover:bg-muted",
                    )}
                  >
                    Histórico ({contagemHistorico})
                  </button>
                </div>
              )}

              {/* No computador a faixa "Em andamento / Histórico" (44 px + 16
                  px de respiro) só aparece depois que a lista chega. Enquanto
                  ela carrega, este espaço (vazio, sem altura no celular)
                  reserva o lugar: o invólucro da lista não desce 60 px
                  quando a faixa entra. */}
              {user &&
                orders.length === 0 &&
                !erroDosPedidos &&
                (isLoadingOrders || carregandoPrimeiraVez) && (
                  <div aria-hidden="true" className="lg:mb-4 lg:h-11" />
                )}

              <div
                data-pedidos-lista-corpo=""
                className="relative flex w-full flex-1 flex-col overflow-hidden"
              >
                <AnimatePresence
                  mode="wait"
                  initial={false}
                  custom={ordersTabDirection}
                >
                  <motion.div
                    key={ordersTab}
                    custom={ordersTabDirection}
                    variants={tabVariants}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    transition={{
                      x: { type: "spring", stiffness: 350, damping: 35 },
                      opacity: { duration: 0.18 },
                    }}
                    className="flex w-full flex-1 flex-col"
                  >
                    {/* Convidado sem pedidos: quem já avisa e oferece "Entrar"
                        é o bloco de cima (OrderSearch). O "Histórico
                        Protegido ... Acesse" da lista repetia o aviso sem
                        botão nenhum. */}
                    {mostrarListaDePedidos && (
                      <OrderList
                        orders={filteredOrders}
                        isLoadingOrders={
                          isLoadingOrders || carregandoPrimeiraVez
                        }
                        onNavigate={onNavigate}
                        isGuest={!user}
                        loadError={user ? (erroDosPedidos ?? null) : null}
                        onRetry={tentarCarregarPedidosDeNovo}
                        hasAnyOrders={orders.length > 0}
                        whatsappDaLoja={config.whatsappNumber}
                        onConsultarSemConta={
                          user
                            ? () => {
                                haptic.light();
                                setConsultaAbertaPara(user.id);
                              }
                            : undefined
                        }
                        emptyTitle={
                          orders.length > 0
                            ? ordersTab === "active"
                              ? "Nenhum pedido em andamento"
                              : "Nenhum pedido no histórico"
                            : undefined
                        }
                        emptyDescription={
                          orders.length > 0
                            ? ordersTab === "active"
                              ? "Seus pedidos concluídos ou cancelados estão em Histórico."
                              : "Seus pedidos em andamento estão na aba Em andamento."
                            : undefined
                        }
                        emptyAction={
                          orders.length > 0
                            ? {
                                label:
                                  ordersTab === "active"
                                    ? "Ver histórico"
                                    : "Ver pedidos em andamento",
                                onClick: () => {
                                  haptic.light();
                                  trocarAbaDosPedidos(
                                    ordersTab === "active"
                                      ? "history"
                                      : "active",
                                  );
                                },
                              }
                            : undefined
                        }
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>

              {/* Paginação da cliente: exibe apenas quando há mais páginas no
                  servidor além das já carregadas nesta sessão. Fica fora das
                  sub-abas para servir tanto "Em andamento" quanto "Histórico"
                  sem duplicar controles. */}
              {user &&
                orders.length > 0 &&
                !consultaSemContaAberta &&
                temMaisPedidosDoCliente &&
                carregarMaisPedidosDoCliente && (
                  <div
                    data-pedidos-paginacao=""
                    className="mt-4 flex flex-col items-center gap-2"
                  >
                    {erroCarregarMaisPedidosDoCliente && (
                      <p
                        role="alert"
                        className="text-center text-sm font-medium text-amber-700 dark:text-amber-400"
                      >
                        {erroCarregarMaisPedidosDoCliente}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        haptic.light();
                        setTocouNestaVisita(true);
                        void carregarMaisPedidosDoCliente();
                      }}
                      disabled={Boolean(carregandoMaisPedidosDoCliente)}
                      aria-busy={Boolean(carregandoMaisPedidosDoCliente)}
                      className="min-h-11 rounded-2xl border border-solid border-border bg-background px-5 text-sm font-semibold text-foreground transition-colors hover:bg-muted active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {carregandoMaisPedidosDoCliente
                        ? "Carregando..."
                        : erroCarregarMaisPedidosDoCliente
                          ? "Tentar novamente"
                          : "Carregar mais pedidos"}
                    </button>
                  </div>
                )}

              {/* Rodapé fixo da conta COM pedidos (27/11/2026): o pedido que
                  não aparece na lista tem caminho também aqui, não só na
                  lista vazia (que já o oferece — sem repetir). Fica fora das
                  abas: não some ao trocar "Em andamento"/"Histórico". Com a
                  consulta aberta ele sai: ela já está na tela. */}
              {user && orders.length > 0 && !consultaSemContaAberta && (
                <p
                  data-pedidos-ajuda=""
                  className="mx-auto mt-6 max-w-[300px] text-center text-sm leading-relaxed text-muted-foreground"
                >
                  <PedidoQueNaoApareceAqui
                    whatsappDaLoja={config.whatsappNumber}
                    onConsultarOutraConta={() => {
                      haptic.light();
                      setConsultaAbertaPara(user.id);
                    }}
                  />
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AlertDialog
        open={confirmandoEsvaziar}
        onOpenChange={setConfirmandoEsvaziar}
      >
        <AlertDialogContent
          data-carrinho-desktop="dialogo"
          data-carrinho-peca="esvaziar"
          overlayClassName="z-[130]"
          className="z-[130] sm:max-w-sm"
          onCloseAutoFocus={(evento) => {
            evento.preventDefault();
            const confirmou = confirmouEsvaziarRef.current;
            confirmouEsvaziarRef.current = false;
            const vazio = confirmou
              ? regiaoDoCarrinhoRef.current?.querySelector<HTMLElement>(
                  "[data-carrinho-vazio]",
                )
              : null;
            const origem = focoAoEsvaziarRef.current;
            const destino = vazio ?? (origem?.isConnected ? origem : null);
            destino?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Esvaziar o carrinho?</AlertDialogTitle>
            <AlertDialogDescription>
              Todos os produtos saem do carrinho. Você pode adicioná-los de novo
              quando quiser.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">Manter</AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                confirmouEsvaziarRef.current = true;
                cancelarRemocoesPendentes();
                clearCart();
              }}
            >
              Esvaziar carrinho
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AnimatePresence>
        {isActive &&
          isPresent &&
          activeTab === "cart" &&
          cart.length > 0 &&
          isSummaryReady && (
            <CartFooterSummary
              cartCount={cartCount}
              shipping={shipping}
              retiradaNaLoja={retiradaEscolhida}
              subtotal={subtotal}
              total={total}
              conferindoCarrinho={
                !lojaSePreparando && estadoDaReleitura !== "ociosa"
              }
              lojaSePreparando={lojaSePreparando}
              onNavigate={(view) =>
                view === "checkout" ? irAoCheckout() : onNavigate(view)
              }
            />
          )}
      </AnimatePresence>
    </div>
  );
}
