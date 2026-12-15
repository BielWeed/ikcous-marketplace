import {
  BotaoDoCartao,
  PainelDoCartao,
} from "@/components/checkout/AvisoDoCartao";
import {
  AcaoDeResumo,
  CartaoDeResumo,
  QuadradinhoDoIcone,
} from "@/components/checkout/CartoesDeResumo";
import { ConviteDoComprovante } from "@/components/checkout/ConviteDoComprovante";
import {
  AvisoDeCupomNaBarra,
  CuponsDoCheckout,
} from "@/components/checkout/CuponsDoCheckout";
import type { CartaoEmCurso } from "@/components/checkout/PagamentoComCartao";
import {
  AVISO_PIX_SEM_SESSAO,
  AvisoDePixEncerrado,
  type CategoriaErroPagamento,
  PagamentoOnline,
  type ResultadoDaLeituraPix,
} from "@/components/checkout/PagamentoOnline";
import { TituloQueRecebeOFoco } from "@/components/checkout/TituloQueRecebeOFoco";
import {
  type DesfechoQueLiberaARetomada,
  type PontoDePartidaDaVerificacao,
  VerificacaoDoPagamento,
} from "@/components/checkout/VerificacaoDoPagamento";
import { COLUNA_FIXA_NO_COMPUTADOR } from "@/components/desktop/medidas";
import {
  IconeCartao,
  IconeDinheiro,
  IconePix,
} from "@/components/icons/IconesDePagamento";
import { FraseDeAceite } from "@/components/politicas/LinksDasPoliticas";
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
import { Button } from "@/components/ui/button";
import {
  AddressForm,
  type AlteracoesDoEndereco,
  type DadosDoFormularioDeEndereco,
  type EnderecoInicialDoRascunho,
} from "@/components/ui/custom/AddressForm";
import { AddressList } from "@/components/ui/custom/AddressList";
import { AvisoDadosDaLojaIndisponiveis } from "@/components/ui/custom/AvisoDadosDaLojaIndisponiveis";
import { AvisoDePedidoAguardandoPagamentoDaConta } from "@/components/ui/custom/AvisoDePedidoAguardandoPagamentoDaConta";
import {
  AvisoLojaSePreparando,
  FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS,
} from "@/components/ui/custom/AvisoLojaSePreparando";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import {
  CarrinhoSalvoNaoLido,
  FaixaCarrinhoSalvoNaoLido,
} from "@/components/ui/custom/CarrinhoSalvoNaoLido";
import { HEADER_CENTER_SLOT_ID } from "@/components/ui/custom/Header";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { LinkNaoSeiMeuCep } from "@/components/ui/custom/LinkNaoSeiMeuCep";
import { SaidaDaRecusa } from "@/components/ui/custom/SaidaDaRecusa";
import {
  ShippingCalculator,
  type StatusDaCotacao,
  chaveDoCacheDeFrete,
} from "@/components/ui/custom/ShippingCalculator";
import { useStore } from "@/contexts/StoreContext";
import {
  type ConfrontoDaEdicaoDoEndereco,
  useAddresses,
} from "@/hooks/useAddresses";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useAuth } from "@/hooks/useAuth";
import { formatarCep, useBuscaCep } from "@/hooks/useBuscaCep";
import { useCart } from "@/hooks/useCart";
import { useConfigDoCartao } from "@/hooks/useConfigDoCartao";
import { useCoupons } from "@/hooks/useCoupons";
import { useCuponsDoCheckout } from "@/hooks/useCuponsDoCheckout";
import { useDeferredRender } from "@/hooks/useDeferredRender";
import { useEconomiaDoFreteExibida } from "@/hooks/useEconomiaDoFreteExibida";
import { useIrAoCarrinhoRelido } from "@/hooks/useIrAoCarrinhoRelido";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import {
  ErroCancelamentoNaoConcluido,
  mensagemAmigavelErroAtualizacaoStatus,
  useOrders,
} from "@/hooks/useOrders";
import { useReleituraDosEnderecosAoVoltar } from "@/hooks/useReleituraDosEnderecosAoVoltar";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  localStorageSeguro,
  sessionStorageSeguro,
} from "@/lib/armazenamento-seguro";
import {
  AVISO_DE_ACEITE_DA_CONTA,
  AVISO_DE_ACEITE_DA_VISITANTE,
} from "@/lib/aviso-de-aceite-da-visitante";
import { cepEhLocal } from "@/lib/cep-local";
import {
  type GerenciadorDeChaveDaCompra,
  type ReciboDaCompra,
  armazenamentoDaChaveDoPedido,
  criarGerenciadorDeChave,
  haChaveDoPedidoVigente,
  impressaoDaCompra,
  ocultarImpressaoDaCompra,
} from "@/lib/chave-do-pedido";
import { ehRecusaDeCupomInexistente } from "@/lib/codigo-do-cupom";
import {
  type ConfigDoCartao,
  cartaoLigado,
  esquecerConfigDoCartao,
  lerConfigDoCartao,
  rotuloDaOpcaoDeCartao,
} from "@/lib/config-do-cartao";
import { cortarTexto } from "@/lib/cortar-texto";
import {
  cpfValido,
  formatarCpf,
  mascararCpfParaExibicao,
  somenteDigitosDoCpf,
} from "@/lib/cpf";
import {
  gravarCpfDaConta,
  lerCpfDaConta,
  mensagemFalhaCpf,
} from "@/lib/cpf-da-conta";
import { descartarPendenteDaConta } from "@/lib/cpf-pendente-do-cadastro";
import {
  type OrigemDaEscolhaDoEndereco,
  enderecoDeEntregaEfetivo,
  resumoDoEndereco,
} from "@/lib/endereco-de-entrega";
import {
  AVISO_CANCELAMENTO_DO_CHECKOUT_EM_CURSO,
  AVISO_CARTAO_DO_CHECKOUT_NO_AR,
  AVISO_ENVIO_DO_CHECKOUT_EM_CURSO,
  marcarEnvioDoCheckout,
} from "@/lib/envio-do-checkout-em-curso";
import {
  assinaturaDosItens,
  chaveDaLinha,
  notaDasEscolhas,
} from "@/lib/escolhas-do-item";
import {
  type MetodoOnline,
  ROTULO_SEM_VALOR_A_PAGAR,
  avisoDeJurosDoParcelamento,
  pedidoSemValorAPagar,
  rotuloDaFormaDoPedido,
} from "@/lib/forma-de-pagamento";
import {
  capaDeReservaDoItem,
  fotoDoItemDoCarrinho,
} from "@/lib/foto-do-item-do-carrinho";
import { ehMarcadorDeFoto } from "@/lib/foto-do-produto";
import {
  conferirFreteEscolhidoComACotacao,
  ehModalidadeDaLoja,
  ehRetiradaNaLoja,
  entregaPropriaLigada,
  finalizarBloqueadoPorFrete,
  formaDePagamentoDesligadaNaLoja,
  modoDaEntregaNaCidade,
  pagamentoIncompativelComFrete,
  primeiraFormaDePagamentoDisponivel,
  retiradaLivreParaQualquerCep,
} from "@/lib/guarda-de-frete";
import { imagemRedimensionada, usarImagemOriginal } from "@/lib/imageUrl";
import {
  MAX_LINHAS_DO_CARRINHO,
  avisoDeLinhasDemais,
} from "@/lib/limite-de-quantidade";
import {
  fatosDoPedidoPossivel,
  formasNaEntregaOferecidas,
  lojaAindaNaoRecebePedido,
} from "@/lib/loja-se-preparando";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { medirRodapeCliente } from "@/lib/medir-rodape-cliente";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import {
  formasDePagamentoParaTotalZero,
  saidaDoTotalZero,
  textoDoPedidoSemValor,
} from "@/lib/pagamento-com-total-zero";
import {
  esquecerAvisoDeSessaoQueCaiu,
  haAvisoDeSessaoQueCaiu,
  registrarPagamentoDaContaNaTela,
} from "@/lib/pagamento-na-tela-quando-a-sessao-cai";
import {
  marcarPagamentoPeloAppRecusado,
  usePagamentoPeloAppNaSessao,
} from "@/lib/pagamento-pelo-app-na-sessao";
import {
  AVISO_PIX_CONTINUA_ABERTO_AO_VOLTAR,
  esquecerPedidoPendenteDoCheckout,
  guardarPedidoPendenteDoCheckout,
} from "@/lib/pedido-pendente-do-checkout";
import {
  type PedidoCongelado,
  guardarPedidoSemResposta,
  lerPedidoSemResposta,
  limparPedidoSemResposta,
} from "@/lib/pedido-sem-resposta";
import {
  podeRetomarPagamento,
  statusPodeRetomarPagamento,
} from "@/lib/pode-retomar-pagamento";
import {
  PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { precoVendido } from "@/lib/preco-vendido";
import {
  type RascunhoDoCheckout,
  dadosDoRascunhoValemPara,
  lerRascunhoDoCheckout,
  limparRascunhoDoCheckout,
  rascunhoTemConteudo,
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import { limparRascunhoDoEndereco } from "@/lib/rascunho-do-endereco";
import {
  esquecerReciboDoCheckout,
  guardarReciboDoCheckout,
  lerReciboDoCheckout,
  lerReciboDoCheckoutNaEntrada,
} from "@/lib/recibo-do-checkout";
import { cotacaoValeParaDestino, soDigitos } from "@/lib/reconciliacao-de-cep";
import {
  type AcaoDeRecusa,
  CODIGO_SESSAO_DO_PEDIDO_AUSENTE,
  FRASE_TETO_DE_UNIDADES_DO_VISITANTE,
  LIMITE_DE_UNIDADES_DO_VISITANTE,
  type RecusaDoPedido,
  classificarRecusaDoPedido,
  ehRecusaDeTokenDoPostgrest,
} from "@/lib/recusaDoPedido";
import { relerAConfigDaLoja } from "@/lib/reler-config-da-loja";
import { limparRetiradaEscolhida } from "@/lib/retirada-escolhida";
import {
  buscarRevisaoConfigFrete,
  descartarCacheDeFreteDoNavegador,
} from "@/lib/revisao-do-frete";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { supabase } from "@/lib/supabase";
import {
  MENSAGEM_TELEFONE_ESTRANGEIRO,
  celularBrasileiroCompleto,
  limparTelefoneBrasileiro,
  mascaraWhatsappBr,
  mensagemDeWhatsappIncompleto,
  telefoneEstrangeiroNaEntrada,
} from "@/lib/telefone-br";
import {
  AVISO_ENDERECO_DA_RETIRADA,
  NOTA_AUTOMATICA_DA_RETIRADA,
} from "@/lib/texto-da-retirada";
import { PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO } from "@/lib/texto-estorno-do-cliente";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import { criarTravaDeEnvio } from "@/lib/travaDeEnvio";
import {
  normalizarUf,
  siglaDaUfColada,
  ufBrasileiraValida,
} from "@/lib/uf-brasileira";
import { arredondarParaCentavos, cn, formatCurrency } from "@/lib/utils";
import type {
  Address,
  CartItem,
  Customer,
  PaymentMethod,
  PaymentStatus,
  ShippingOption,
  View,
} from "@/types";
import { haptic } from "@/utils/haptic";
import { zodResolver } from "@hookform/resolvers/zod";
import confetti from "canvas-confetti";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  usePresence,
} from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  FileText,
  Info,
  Loader2,
  Lock,
  MapPin,
  Phone,
  Plus,
  Sparkles,
  User,
} from "lucide-react";
import {
  type ComponentType,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";

// F4 (fase 3 dos pagamentos, 04/10/2026): quanto a retomada espera a leitura
// do pedido antes de avisar que não deu. Local (e não `comTempoLimite` de
// PagamentoOnline): a leitura é um query builder do supabase-js, não uma
// Promise, e este arquivo não importa nada de PagamentoOnline além do
// componente e dos tipos.
const TEMPO_LIMITE_DA_LEITURA_DA_RETOMADA_MS = 15_000;

// Intervalo da verificação periódica da tela do PIX (ver o useEffect de
// polling, no corpo do componente) — extraído para constante porque o teto
// de segurança abaixo é derivado DELE (contagem de ticks, não de relógio).
const INTERVALO_VERIFICACAO_PAGAMENTO_MS = 10_000;

// Mesma espera mínima da lista de cartões (`useCuponsDoCheckout.ts`): voltar à
// aba em menos de 20 s não repete `validateCoupon` para o mesmo cupom aplicado.
const INTERVALO_RECONFERENCIA_CUPOM_MS = 20_000;

// Teto de segurança da verificação periódica da tela do PIX. NÃO é o
// critério normal de parada — esse é o `payment_status` terminal do pedido
// (ver `verificarPagamento`, no useEffect). Isto é só para não consultar
// para sempre um pedido que ninguém vai pagar depois que a reserva expira.
//
// De onde vem o número: a varredura do prazo roda a cada 5 minutos
// (`supabase/migrations/20260807000001_agenda_expiracao.sql:12`,
// `*/5 * * * *`) e o webhook do Mercado Pago levou ~90s no incidente real
// de 16/08/2026 que motivou a correção original (CHECKOUT-090) — 60 min de
// vida (a partir de quando esta tela monta, perto de quando expires_at é
// carimbado) dão folga generosa sobre esse pior caso medido. NÃO reduza
// este número sem entender por que ele existe.
//
// Por que é CONTAGEM DE TICKS, e não relógio (2ª correção, achado
// BLOQUEANTE da revisão de 16/08/2026 — a MESMA classe de defeito
// reaparecendo por outra porta): a 1ª correção trocou "prazo vencido"
// (`expires_at <= Date.now()`) por "estado terminal", mas manteve um teto
// de segurança que comparava `Date.now()` do NAVEGADOR do cliente com
// `expires_at`, um instante gravado pelo SERVIDOR. Num aparelho com o
// relógio adiantado em δ, a parada acontece em `expires_at + 30min − δ` —
// com δ maior que ~28 min (nada incomum: fuso mal configurado, relógio de
// hardware sem NTP), o polling morre ANTES do webhook conseguir gravar, e o
// cliente que pagou fica preso na tela do QR. Contar TICKS do próprio
// `setInterval` mede o mesmo relógio nas DUAS pontas — não há nada do
// servidor para comparar, então não há divergência de relógio para
// explorar. `expires_at` continua sendo lido na consulta (é o único caminho
// até `pago_apos_expirar`), só deixou de decidir quando parar.
const TETO_TICKS_VERIFICACAO_PAGAMENTO =
  (60 * 60 * 1000) / INTERVALO_VERIFICACAO_PAGAMENTO_MS; // 60 min / 10s = 360 ticks

// B3 da revisão de risco pré-publicação (26/09/2026, PR #666): texto EXATO do
// 409 que `criar-pagamento/index.ts` devolve quando o cartão ainda está em
// análise/3DS e o cliente pede PIX por cima (grep pela mesma frase no arquivo
// da edge). Serve de RESERVA para quando o corpo não traz o campo
// `cartaoEmAnalise` (edge antiga, ou versão ainda sem a marca) — a detecção
// principal é pelo campo (useOrders.ts propaga `.cartaoEmAnalise` do 409),
// nunca o contrário: a mensagem pode mudar, o campo não.
const MENSAGEM_CARTAO_EM_ANALISE_409 =
  "Há um pagamento com cartão em análise para este pedido.";

// B1/B3, rodada 2 da revisão de risco pré-publicação (26/09/2026): texto
// EXATO do achado N7 (`criar-pagamento/index.ts`) — a corrida do "cartão
// órfão" perdida contra o webhook. Cobre `processing` (pode nem ter
// capturado ainda) e `processed` (capturado); nos dois casos "pode ter sido
// cobrado" é verdade, então NUNCA oferece PIX nem "Cancelar pedido" aqui —
// os dois arriscam dinheiro sobre uma cobrança que pode já existir. Mesma
// função de RESERVA que `MENSAGEM_CARTAO_EM_ANALISE_409`, acima: a edge JÁ
// manda `cartaoEmAnalise` para este caso (a partir do commit `bf15876f` da
// edge — corrigido no addendum da rodada 6, o comentário aqui dizia o
// contrário) — esta constante só entra em jogo como reserva para uma loja
// ainda rodando uma edge anterior a esse commit.
const MENSAGEM_CARTAO_TALVEZ_COBRADO_409 =
  "Seu cartão pode ter sido cobrado; a loja vai conferir e confirmar o pedido em breve.";

// Lacuna L1 (02/10/2026): a tentativa de cartão morreu por prova (vaga solta
// pela RPC) e o pedido fechou depois. "Não foi concluído", nunca "não foi
// aprovado" (o 3DS só vencido também solta a vaga — veredito A2, item 4), e
// nunca "nada foi cobrado".
const MENSAGEM_CARTAO_NAO_CONCLUIDO_PRAZO_ACABOU =
  "O pagamento com cartão não foi concluído, e o prazo para pagar este pedido acabou.";
const MENSAGEM_CARTAO_NAO_CONCLUIDO_PEDIDO_CANCELADO =
  "O pagamento com cartão não foi concluído, e este pedido foi cancelado.";

interface CheckoutFormValues {
  name: string;
  whatsapp: string;
  cep?: string;
  street?: string;
  number?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  complement?: string;
  /**
   * CPF do destinatário (checkout compacto + CPF, 23/09/2026) — só exigido
   * quando a entrega escolhida é por TRANSPORTADORA (o Melhor Envio exige
   * `to.document` para emitir a etiqueta). NUNCA persistido no rascunho da
   * sessão (ver o comentário grande em rascunho-do-checkout.ts) — vive só
   * aqui, no estado do próprio formulário.
   */
  cpf?: string;
}

/** Os campos de endereço que a busca de CEP preenche (e o cliente pode editar). */
type CampoDoEnderecoDoCep = "street" | "neighborhood" | "city" | "state";
const CAMPOS_DO_ENDERECO_DO_CEP: readonly CampoDoEnderecoDoCep[] = [
  "street",
  "neighborhood",
  "city",
  "state",
];
const CAMPOS_DE_ENDERECO_DO_VISITANTE: ReadonlySet<string> = new Set([
  "cep",
  "street",
  "number",
  "neighborhood",
  "city",
  "state",
  "complement",
]);

function rascunhoTemEnderecoDoVisitante(r: RascunhoDoCheckout): boolean {
  return (
    r.enderecoDoVisitante === true ||
    (r.contaDosDados === null &&
      (nomeTemConteudoVisivel(r.numero) ||
        nomeTemConteudoVisivel(r.complemento)))
  );
}

function extrairRascunhoDeEndereco(
  valores: Pick<
    CheckoutFormValues,
    | "cep"
    | "street"
    | "number"
    | "neighborhood"
    | "city"
    | "state"
    | "complement"
  >,
  { incluirCep = true }: { incluirCep?: boolean } = {},
): EnderecoInicialDoRascunho | undefined {
  const limpar = (valor?: string) =>
    valor && nomeTemConteudoVisivel(valor) ? valor.trim() : "";
  const cepDigitos = incluirCep ? soDigitos(valores.cep ?? "").slice(0, 8) : "";
  const cep = cepDigitos ? formatarCep(cepDigitos).formatado : "";
  const street = limpar(valores.street);
  const number = limpar(valores.number);
  const neighborhood = limpar(valores.neighborhood);
  const city = limpar(valores.city);
  const stateLimpo = limpar(valores.state);
  const state = stateLimpo ? normalizarUf(stateLimpo) : "";
  const complement = limpar(valores.complement);
  if (
    !cep &&
    !street &&
    !number &&
    !neighborhood &&
    !city &&
    !state &&
    !complement
  ) {
    return undefined;
  }
  return {
    cep,
    street,
    number,
    neighborhood,
    city,
    state,
    complement,
  };
}

// Ordem de tabulação do formulário. Usada para levar o foco ao PRIMEIRO campo
// com erro quando o pedido é recusado por preenchimento (laudo de
// acessibilidade 03/09, achado 1): o leitor de tela cai no campo já marcado
// com `aria-invalid` e anuncia a mensagem ligada por `aria-describedby`.
// `satisfies` quebra a compilação se um campo renomear e a lista envelhecer.
const ORDEM_CAMPOS_FOCO = [
  "name",
  "whatsapp",
  "cpf",
  "cep",
  "number",
  "street",
  "neighborhood",
  "city",
  "state",
] as const satisfies readonly (keyof CheckoutFormValues)[];

/**
 * Tetos dos campos de texto do formulário do visitante — os MESMOS do
 * endereço da conta (`AddressForm.tsx`: nome 120, rua 200, número 20, bairro
 * 120; a conta não limita a cidade, aqui vale 120 como o bairro). Sem eles, um
 * texto colado de 2 mil caracteres ia inteiro para o pedido, a ficha, a
 * etiqueta e o recibo. O `maxLength` do <input> trava a digitação; o schema
 * barra o que entra por fora dele (colar, preenchimento automático).
 */
const TETO_NOME_DO_CHECKOUT = 120;
const TETO_RUA_DO_CHECKOUT = 200;
const TETO_NUMERO_DO_CHECKOUT = 20;
const TETO_BAIRRO_DO_CHECKOUT = 120;
const TETO_CIDADE_DO_CHECKOUT = 120;
const avisoDeTeto = (teto: number) => `Máximo de ${teto} caracteres`;

/** O que o visitante lê no lugar dos campos de endereço quando retira na loja. */
const FRASE_RETIRADA_SEM_ENDERECO =
  "Retirada na loja: não precisamos do seu endereço";

/**
 * Qual campo do formulário cada <input> da seção "Seus dados e entrega"
 * desenha. É por ele que o `onBlur` da seção (um só, na `<div>`) descobre de
 * qual campo a pessoa acabou de sair.
 */
const CAMPO_DO_INPUT: ReadonlyMap<string, keyof CheckoutFormValues> = new Map([
  ["checkout-name", "name"],
  ["checkout-tel", "whatsapp"],
  ["checkout-cpf", "cpf"],
  ["guest-cep", "cep"],
  ["checkout-cep-conta", "cep"],
  ["guest-number", "number"],
  ["guest-street", "street"],
  ["guest-neighborhood", "neighborhood"],
  ["guest-city", "city"],
  ["guest-state", "state"],
]);

/**
 * Decide QUAL saída a tela oferece para a recusa que o banco deu no último
 * clique.
 *
 * É uma função pura exportada de propósito: montar a `CheckoutView` inteira num
 * teste arrasta `useAuth`, `useOrders`, `useCoupons`, confetti e Supabase, e
 * nada disso participa desta decisão. O teste que prende as onze recusas
 * (`tests/front/checkout-oferece-saida-na-recusa.test.tsx`) exercita esta função,
 * não a view.
 *
 * Hoje ela só acrescenta UMA regra própria antes de delegar — o valor de
 * existir continua sendo o ponto de costura ficar nomeado e testável. Se um
 * dia a tela precisar de mais uma regra que só ela conhece (por exemplo: sem
 * cupom aplicado, `remover_cupom` não faz sentido), é aqui que ela entra, e
 * o teste já está montado.
 */
const decidirSaidaDaTela = (error: unknown): RecusaDoPedido => {
  if (
    (error as { code?: string } | null)?.code === "TOTAL_DO_PEDIDO_INDISPONIVEL"
  ) {
    return {
      acao: "conferir_antes",
      resultado: "criado",
      mensagem:
        "O pedido foi criado, mas não conseguimos conferir o valor final. Abra Meus pedidos e retome o pagamento.",
    };
  }
  if ((error as { code?: string } | null)?.code === "PEDIDO_SEM_RESPOSTA") {
    return {
      acao: "conferir_antes",
      resultado: "incerto",
      mensagem:
        "O servidor demorou para responder. O pedido pode ter sido criado: confira seus pedidos ou fale com a loja antes de tentar novamente.",
    };
  }
  if (ehFalhaDeRedeAntesDoEnvio(error)) {
    // Sem rede o POST não chega ao servidor (ou a resposta não volta), e
    // `classificarRecusaDoPedido` mandaria esse `code` vazio para o caso
    // genérico `conferir_antes` (achado offline, 15/09/2026), que TRAVA o
    // botão e manda "confira se ele já apareceu" — o conselho errado para o
    // convidado, que não tem lista de pedidos para conferir. Tentar de novo é
    // SEGURO desde 08/09/2026: a chave de idempotência (chave-do-pedido.ts) é
    // a mesma para a mesma compra, e a RPC devolve o pedido já nascido em vez
    // de criar outro. `tentar_de_novo` já existe e já NÃO trava o botão
    // (aguardandoConferenciaDaRecusa só olha `conferir_antes`, mais abaixo);
    // a mensagem é PRÓPRIA, não uma das `REGRAS` de recusaDoPedido.ts, porque
    // o banco nunca escreveu esta frase — ela fala do cliente, não do pedido.
    // O toast do catch usa ESTA mesma frase (ver handleSubmitEvent): toast e
    // painel nunca podem dizer coisas opostas sobre a mesma falha.
    //
    // A frase NÃO promete "não sai em dobro": quem chega aqui TEM CONTA (a
    // convidada é desviada para `reenviar_mesma_compra` em
    // `decidirSaidaDoCheckout`, que congela a compra e garante a mesma chave).
    // Com conta não há compra congelada — se a resposta se perdeu depois de o
    // pedido ser gravado e o cupom ou o total mudou, a chave gira e o servidor
    // cria um segundo pedido. Por isso manda conferir Meus pedidos primeiro.
    return {
      acao: "tentar_de_novo",
      resultado: "incerto",
      mensagem:
        "Sem conexão — não sabemos se o pedido foi confirmado. Antes de tentar de novo, confira em Meus pedidos se ele já aparece; se não aparecer, é só tentar de novo.",
    };
  }
  return classificarRecusaDoPedido(error);
};

/** Dinheiro do resumo e da barra: "R$ 1.299,90". Espaço comum depois do "R$" (o `formatCurrency` põe um espaço que não quebra linha). */
const reais = (valor: number) => formatCurrency(valor).replace("\u00a0", " ");

const LIMITE_DA_OBSERVACAO = 500;

function lerValorParaTrocoEmCentavos(texto: string): number {
  // V\u00edrgula ou ponto para centavos; tamb\u00e9m aceita milhar no formato pt-BR.
  // Converte as duas partes separadamente, sem calcular com fra\u00e7\u00f5es de real.
  const entrada = texto.trim().replace(/^R\$\s*/i, "");
  // eslint-disable-next-line security/detect-unsafe-regex -- Cada grupo de milhar tem um ponto e três dígitos, sem divisão ambígua.
  const normalizada = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(entrada)
    ? entrada.replace(/\./g, "")
    : entrada;
  // eslint-disable-next-line security/detect-unsafe-regex -- As duas faixas têm tamanho limitado e são separadas por pontuação.
  if (!/^\d{1,9}(?:[,.]\d{1,2})?$/.test(normalizada)) return Number.NaN;
  const [inteira, decimal = ""] = normalizada.split(/[,.]/);
  return Number(inteira) * 100 + Number(decimal.padEnd(2, "0"));
}

function mesmoEnderecoDeEntrega(a: Address, b: Address | undefined) {
  return (
    b !== undefined &&
    a.id === b.id &&
    a.cep === b.cep &&
    a.street === b.street &&
    a.number === b.number &&
    (a.complement ?? "") === (b.complement ?? "") &&
    a.neighborhood === b.neighborhood &&
    a.city === b.city &&
    a.state === b.state &&
    (a.recipient_name ?? "") === (b.recipient_name ?? "") &&
    (a.reference ?? "").trim() === (b.reference ?? "").trim()
  );
}

/** Sessão do Supabase vencida na hora de finalizar (caça 7): o pedido não sai como anônimo. */
const MENSAGEM_SESSAO_EXPIRADA =
  "Sua sessão expirou. Entre de novo para finalizar o pedido.";

/**
 * Sessão vencida quando uma tentativa anterior pode ter criado o pedido: manda
 * conferir Meus pedidos ANTES de finalizar de novo. A mesma frase serve à RPC
 * recusada por sessão e à conferência que barra o "Tentar de novo".
 */
const MENSAGEM_SESSAO_VENCIDA_COM_PEDIDO_INCERTO =
  "Sua sessão venceu. Entre de novo e confira Meus pedidos antes de finalizar: uma tentativa anterior pode ter criado o pedido.";

/** A sessão não pôde ser conferida por falta de internet: o pedido não sai, mas a conta não caiu. */
const MENSAGEM_SEM_CONEXAO_AO_FINALIZAR =
  "Sem conexão agora. Seu carrinho está guardado; tente de novo em instantes.";

/**
 * A VISITANTE que finaliza e acha uma sessão no aparelho (caça 28/11/2026):
 * outra aba entrou numa conta, ou o login vencido do próprio aparelho renovou
 * quando a internet voltou (a biblioteca não apaga a sessão quando a renovação
 * falha por rede, e a tela tratava a pessoa como visitante). Ela não tinha
 * sessão para "expirar", e "Entrar" a levaria ao login já logada. Nada sai numa
 * conta que ela não viu: a renovação avisa o AuthContext, a tela passa a
 * mostrar a conta (com o rascunho preenchido) e ela finaliza de novo vendo-a.
 */
const MENSAGEM_LOGIN_MUDOU_NA_VISITANTE =
  "O login deste aparelho mudou enquanto você finalizava. Nada foi enviado: confira na tela se está comprando com ou sem conta e finalize de novo.";

/**
 * A conferência da sessão ANTES de enviar um pedido — a mesma no "Finalizar" e
 * no "Tentar de novo" da compra congelada (caça 28/11/2026: o reenvio só olhava
 * a conta da TELA, e o token que vai na RPC é o da sessão do aparelho naquele
 * instante). `contaEsperada` é o dono da compra (`null` = visitante: só vale a
 * sessão VAZIA). No sucesso, o token conferido vai apenas em memória à RPC.
 *
 * Segue o contrato de `sessaoAindaEhDoDono`: falha ao ler a sessão (ou demora
 * além do prazo) = NÃO envia. O que falhou só muda a frase: renovar o token
 * sem internet, ou o prazo estourar, é falta de rede (`semRede`); sessão
 * ausente ou de outra pessoa é "entre de novo" para a conta e "o login mudou"
 * para a visitante. Exportada para os testes, como `decidirSaidaDoCheckout`.
 */
export async function conferirSessaoAntesDoEnvio(
  contaEsperada: string | null,
): Promise<
  | { recusa: null; tokenDaConta?: string }
  | { recusa: RecusaDoPedido; semRede: boolean }
> {
  let semRede = false;
  let tokenDaConta: string | undefined;
  const sessaoVale = await aguardarComPrazo(
    sessaoAindaEhDoDono(
      contaEsperada,
      () => {
        semRede = true;
      },
      (token) => {
        tokenDaConta = token;
      },
    ),
    PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
    () => new Error("A conferência da sessão demorou demais."),
  ).catch(() => {
    semRede = true;
    return false;
  });
  if (sessaoVale) return { recusa: null, tokenDaConta };
  if (semRede) {
    return {
      semRede,
      recusa: {
        acao: "tentar_de_novo",
        mensagem: MENSAGEM_SEM_CONEXAO_AO_FINALIZAR,
      },
    };
  }
  if (contaEsperada === null) {
    return {
      semRede,
      recusa: {
        acao: "tentar_de_novo",
        mensagem: MENSAGEM_LOGIN_MUDOU_NA_VISITANTE,
      },
    };
  }
  // Caça "promessas" (29/11/2026): a chave de um envio anterior ainda vigente
  // (sem resposta, ou recusado há pouco) quer dizer que o pedido PODE já ter
  // nascido. Só a frase muda: a saída continua "entrar na conta", nada é
  // enviado e a chave fica intacta (só leitura).
  return {
    semRede,
    recusa: haChaveDoPedidoVigente(contaEsperada)
      ? {
          acao: "entrar_na_conta",
          resultado: "incerto",
          mensagem: MENSAGEM_SESSAO_VENCIDA_COM_PEDIDO_INCERTO,
        }
      : { acao: "entrar_na_conta", mensagem: MENSAGEM_SESSAO_EXPIRADA },
  };
}

const RECUSA_ENDERECO_NAO_CONFIRMADO: RecusaDoPedido = {
  acao: "tentar_de_novo",
  mensagem: "Não consegui confirmar o endereço. Tente de novo.",
};

/**
 * A frase de quem compra SEM CONTA quando não se sabe se o pedido chegou. É
 * honesta nos dois sentidos: promete o reenvio da MESMA compra e a garantia de
 * que ela não sai em dobro — e não manda "conferir seus pedidos", que ela não
 * tem como fazer.
 */
const MENSAGEM_DE_REENVIO_SEM_CONTA =
  "O pedido não foi confirmado. Toque em “Tentar de novo”: reenviamos exatamente a mesma compra e, se ela já tiver chegado à loja, o pedido não sai em dobro.";

/**
 * `conferir_antes` + quem compra SEM CONTA. A saída antiga ("Ver meus
 * pedidos") leva a uma busca que exige e-mail e o número do pedido — a
 * convidada nunca tem nenhum dos dois (o formulário não pede e-mail e o número
 * nunca chegou), então ela travava no botão e desistia. Reenviar a MESMA
 * compra é seguro: a chave de idempotência é a mesma e o banco devolve o
 * pedido que já nasceu (create_marketplace_order_v23/v24, passo 0).
 *
 * Fica de fora o P0001 COM texto: aí o banco respondeu e o `RAISE EXCEPTION`
 * garante que o pedido NÃO nasceu — reenviar o mesmo payload só repetiria a
 * recusa. Para quem tem conta nada muda (`semConta` falso).
 */
export const decidirSaidaDoCheckout = (
  error: unknown,
  opcoes: { semConta?: boolean; pedidoPodeTerSidoCriado?: boolean } = {},
): RecusaDoPedido => {
  const codigo = (error as { code?: unknown } | null)?.code;
  if (
    ehRecusaDeTokenDoPostgrest(codigo) ||
    codigo === CODIGO_SESSAO_DO_PEDIDO_AUSENTE
  ) {
    if (!opcoes.pedidoPodeTerSidoCriado)
      return classificarRecusaDoPedido(error);
    // A recusa impede ESTE envio, não prova o que ocorreu no anterior.
    return {
      acao: "entrar_na_conta",
      resultado: "incerto",
      mensagem: MENSAGEM_SESSAO_VENCIDA_COM_PEDIDO_INCERTO,
    };
  }
  const saida = decidirSaidaDaTela(error);
  if (
    !opcoes.semConta ||
    (saida.acao !== "conferir_antes" && !ehFalhaDeRedeAntesDoEnvio(error))
  )
    return saida;
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const bancoRespondeu =
    detalhes.code === "P0001" &&
    typeof detalhes.message === "string" &&
    detalhes.message !== "";
  if (bancoRespondeu) return saida;
  return {
    acao: "reenviar_mesma_compra",
    resultado: "incerto",
    mensagem: MENSAGEM_DE_REENVIO_SEM_CONTA,
  };
};

const mensagemDoAvisoDePedido = (
  saida: RecusaDoPedido,
  mensagem = saida.mensagem,
): string => (saida.resultado ? mensagem : `Falha no Pedido: ${mensagem}`);

/**
 * Prova de que a falha é de REDE — o fetch nunca chegou a existir ou o
 * navegador sabe que está sem internet —, nunca uma resposta do servidor.
 *
 * `code === "P0001"` COM `message` prova o oposto: a chamada chegou ao
 * Postgres e ele respondeu com `RAISE EXCEPTION` (que reverte a transação
 * inteira) — aí o pedido definitivamente não nasceu por um motivo que o
 * banco já escreveu, e isso vale mesmo que `navigator.onLine` esteja
 * mentindo pela corrida entre a resposta chegar e o evento `offline`
 * disparar. Por isso este caso sai cedo, ANTES de olhar `navigator.onLine`.
 *
 * As duas provas de rede, qualquer uma basta:
 *   - `navigator.onLine === false` no instante da recusa;
 *   - a assinatura exata que o postgrest-js devolve quando o PRÓPRIO fetch
 *     lança (confirmado em node_modules/@supabase/postgrest-js/dist/
 *     index.cjs:356-364, o mesmo trecho citado por `mensagemAmigavelErroPedido`
 *     em useOrders.ts): `code` vazio E `message` começando pelo NOME da
 *     exceção do fetch (`TypeError: Failed to fetch`, `AbortError: ...`).
 *     Um corpo de resposta HTTP sem `code` (502/504 de gateway, por exemplo)
 *     nunca chega com esse prefixo — só um texto cru, então não casa aqui.
 */
const PREFIXO_DE_EXCECAO_DE_FETCH =
  /^(TypeError|FetchError|AbortError|NetworkError):/;

const ehFalhaDeRedeAntesDoEnvio = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const mensagem = typeof detalhes.message === "string" ? detalhes.message : "";

  if (codigo === "P0001" && mensagem) return false;

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }

  return codigo === "" && PREFIXO_DE_EXCECAO_DE_FETCH.test(mensagem);
};

/**
 * Prazo em dias da nota, com a MESMA regra do `prazoDaOpcao` do carrinho
 * (ShippingCalculator): plural certo, e "úteis" só para transportadora — o
 * prazo da entrega própria (provider "local") é digitado em "dias" pela
 * lojista. A nota vai crua para as "Observações do pedido" da ficha.
 */
const prazoEmDiasDaNota = (
  option: Pick<ShippingOption, "deliveryDays" | "provider">,
): string => {
  const plural = option.deliveryDays > 1;
  if (option.provider === "local") {
    return `${option.deliveryDays} ${plural ? "dias" : "dia"}`;
  }
  return `${option.deliveryDays} ${plural ? "dias úteis" : "dia útil"}`;
};

/**
 * A nota do pedido para a opção de frete escolhida (release 1.5.7,
 * CONTRATO-1.5.7.md R1-4): prazo 0 é "no mesmo dia" — o valor CANÔNICO do
 * servidor —, nunca "0 dias" (um prazo que não existe para quem lê a nota
 * depois, lojista ou cliente). Pura e exportada pelo mesmo motivo de
 * `decidirSaidaDoCheckout`: testável sem montar a tela inteira.
 *
 * O frete grátis por produto (`free-shipping-promo`, provider "free") sai da
 * edge com `deliveryDays: 3` FIXO, sem transportadora cotada — o carrinho já
 * esconde esse prazo; a nota também não o grava. O parêntese "(Prazo: ...)"
 * fica, porque quem lê a nota (ficha do pedido, etiqueta) exige a frase inteira.
 */
export const notaDoFreteEscolhido = (
  option: Pick<
    ShippingOption,
    "id" | "name" | "deliveryDays" | "pickupAddress" | "provider"
  > | null,
): string | undefined => {
  if (!option) return undefined;
  if (ehRetiradaNaLoja(option.id)) {
    // A nota é enviada antes de o banco gravar o endereço do pedido.
    return NOTA_AUTOMATICA_DA_RETIRADA;
  }
  const prazo =
    option.id === "free-shipping-promo" || option.provider === "free"
      ? "não calculado"
      : option.deliveryDays === 0
        ? "no mesmo dia"
        : prazoEmDiasDaNota(option);
  return `Frete Escolhido: ${option.name} (Prazo: ${prazo})`;
};

function previsaoDaOpcao(option: ShippingOption | null): string | undefined {
  if (
    !option ||
    ehRetiradaNaLoja(option.id) ||
    option.id === "free-shipping-promo" ||
    option.provider === "free" ||
    !Number.isInteger(option.deliveryDays) ||
    option.deliveryDays < 0
  ) {
    return undefined;
  }
  return option.deliveryDays === 0
    ? "no mesmo dia"
    : `até ${prazoEmDiasDaNota(option)}`;
}

/**
 * EMENDA R3-4 (CONTRATO-1.5.7.md §9): a RPC recusa com este marcador exato
 * na mensagem quando a lojista mudou a configuração de frete DEPOIS que a
 * cotação escolhida foi gravada — o cache do servidor foi apagado (R2-2) e
 * o id/preço escolhido não bate mais com nada válido. Por TEXTO, não por
 * SQLSTATE: a RPC usa `RAISE EXCEPTION` sem `USING ERRCODE` (mesma razão de
 * `recusaDoPedido.ts`). `includes`, não igualdade exata: o banco pode
 * prefixar/sufixar a frase com contexto sem que o sinal deixe de valer.
 */
const MARCADOR_DE_FRETE_DESATUALIZADO = "FRETE_COTACAO_DESATUALIZADA";

const ehErroDeFreteDesatualizado = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as { message?: unknown };
  const mensagem = typeof detalhes.message === "string" ? detalhes.message : "";
  return mensagem.includes(MARCADOR_DE_FRETE_DESATUALIZADO);
};

/**
 * Só esquece a chave de idempotência quando a recusa é provadamente definitiva
 * (regra do banco, `P0001` com mensagem) E esta chave nasceu NESTA tentativa
 * (nunca reutilizada de tentativa anterior incerta nem reenvio congelado).
 * Nunca esquece em rede/timeout, `conferir_antes`, `reenviar_mesma_compra`,
 * `TOTAL_DO_PEDIDO_INDISPONIVEL` ou resultado incerto/criado.
 */
export const podeEsquecerChaveNaRecusa = (
  error: unknown,
  saida: RecusaDoPedido,
  opcoes: { reenvio: boolean; chaveReutilizada: boolean },
): boolean => {
  if (opcoes.reenvio || opcoes.chaveReutilizada) return false;
  if (
    saida.acao === "reenviar_mesma_compra" ||
    saida.resultado === "incerto" ||
    saida.resultado === "criado"
  ) {
    return false;
  }
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  if (detalhes.code !== "P0001") return false;
  if (typeof detalhes.message !== "string" || detalhes.message.trim() === "") {
    return false;
  }
  if (ehErroDeFreteDesatualizado(error)) return true;
  return saida.acao !== "conferir_antes";
};

/**
 * FORMAS DE PAGAMENTO POR LOJA (25/09/2026, migration 20261174000000): mesma
 * corrida rara do frete acima, do lado do pagamento — a lojista desliga uma
 * forma ENTRE a checagem local e o clique chegar à RPC. Por TEXTO, não por
 * SQLSTATE (mesma razão do marcador de frete acima e de `recusaDoPedido.ts`):
 * `includes`, não igualdade exata, pelo mesmo motivo — o banco pode
 * prefixar/sufixar a frase sem que o sinal deixe de valer.
 */
const MARCADOR_DE_FORMA_DE_PAGAMENTO_DESLIGADA =
  "Esta forma de pagamento não está disponível nesta loja";

const ehErroDeFormaDePagamentoDesligada = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as { message?: unknown };
  const mensagem = typeof detalhes.message === "string" ? detalhes.message : "";
  return mensagem.includes(MARCADOR_DE_FORMA_DE_PAGAMENTO_DESLIGADA);
};

/**
 * CUPONS DESLIGADOS (issue #645, 08/10/2026, migration 20261203000000): a
 * lojista desliga a chave `enable_coupons` com o cupom já aplicado numa aba
 * aberta — a RPC recusa com esta frase (a regra irmã em `recusaDoPedido.ts`
 * leva a "Tirar o cupom"). Por TEXTO e `includes`, mesma razão dos marcadores
 * acima. Aqui serve só para pedir a config NOVA, para a tela parar de
 * oferecer o campo de cupom.
 */
const MARCADOR_DE_CUPONS_DESLIGADOS = "Os cupons estão desativados nesta loja";

const ehErroDeCuponsDesligados = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as { message?: unknown };
  const mensagem = typeof detalhes.message === "string" ? detalhes.message : "";
  return mensagem.includes(MARCADOR_DE_CUPONS_DESLIGADOS);
};

/**
 * O TOTAL DIVERGENTE (passo 6 da `create_marketplace_order_v24`, migration
 * 20261399997000): a RPC recalcula subtotal, frete e desconto e recusa com
 * esta frase quando o total enviado não fecha. Ela não diz QUAL parte mudou —
 * o cálculo só vai no DETAIL. Por TEXTO e `includes`, mesma razão dos
 * marcadores acima.
 */
const MARCADOR_DE_TOTAL_DIVERGENTE = "Os valores do pedido mudaram";

const ehErroDeTotalDivergente = (error: unknown): boolean => {
  const detalhes = (error ?? {}) as { message?: unknown };
  const mensagem = typeof detalhes.message === "string" ? detalhes.message : "";
  return mensagem.includes(MARCADOR_DE_TOTAL_DIVERGENTE);
};

/**
 * Extrai o subtotal calculado pela RPC do `DETAIL` de "Os valores do pedido
 * mudaram" (`Calculado: %s (subtotal %s + frete %s - desconto %s)`).
 * Devolve `null` quando o detalhe não vem ou não tem número legível: só pula a
 * releitura do cupom sobre o subtotal velho quando o servidor provou que o
 * subtotal mudou.
 */
const MARCADOR_SUBTOTAL_NO_DETAIL_INICIO = "(subtotal ";
const MARCADOR_SUBTOTAL_NO_DETAIL_FIM = " + frete";

const subtotalConferidoPeloServidor = (error: unknown): number | null => {
  const detalhes = (error ?? {}) as { details?: unknown; detail?: unknown };
  const texto =
    typeof detalhes.details === "string"
      ? detalhes.details
      : typeof detalhes.detail === "string"
        ? detalhes.detail
        : "";
  if (!texto) return null;
  const inicio = texto.indexOf(MARCADOR_SUBTOTAL_NO_DETAIL_INICIO);
  if (inicio === -1) return null;
  const aposInicio = inicio + MARCADOR_SUBTOTAL_NO_DETAIL_INICIO.length;
  const fim = texto.indexOf(MARCADOR_SUBTOTAL_NO_DETAIL_FIM, aposInicio);
  if (fim === -1) return null;
  const trecho = texto.slice(aposInicio, fim).trim();
  if (!trecho) return null;
  const valor = Number(trecho);
  return Number.isFinite(valor) && valor >= 0 ? valor : null;
};

/**
 * O CUPOM MUDOU ENQUANTO A CLIENTE FINALIZAVA (caça 27/11/2026): a lojista
 * editou o cupom com o checkout aberto e a RPC, que relê o cupom, recusou pelo
 * total. Recebe a releitura do cupom feita DEPOIS da recusa e devolve a frase
 * do cupom — ou `null` quando a releitura não prova que foi ele (desconto
 * igual: o motivo foi preço ou frete; sem resposta: não se sabe), e aí fica a
 * frase de sempre. As duas saídas levam a "Tirar o cupom": quem quiser
 * finalizar com o desconto novo só confere o total e toca em Finalizar.
 */
const recusaDoCupomQueMudou = (
  codigo: string,
  descontoDaTela: number,
  releitura: { valid: boolean; discount: number; networkError?: boolean },
): RecusaDoPedido | null => {
  if (releitura.networkError) return null;
  if (!releitura.valid) {
    return {
      acao: "remover_cupom",
      mensagem: `O cupom ${codigo} mudou enquanto você finalizava e não vale mais. Tire o cupom para finalizar sem ele.`,
    };
  }
  if (Math.round(releitura.discount * 100) === Math.round(descontoDaTela * 100))
    return null;
  return {
    acao: "remover_cupom",
    mensagem: `O cupom ${codigo} mudou enquanto você finalizava. Conferimos de novo: o desconto agora é de ${reais(releitura.discount)}. Confira o total e finalize de novo, ou tire o cupom.`,
  };
};

/**
 * Para ONDE cada ação leva. Tabela, e não cadeia de `if`, pelo mesmo motivo do
 * `ROTULO_DA_ACAO` no componente: `Record<AcaoDeRecusa, …>` **para de compilar**
 * no dia em que `AcaoDeRecusa` ganhar um caso novo, em vez de deixá-lo cair num
 * `default` silencioso — que é o beco que este trabalho inteiro existe para
 * fechar.
 *
 * Seis das onze levam ao CARRINHO porque é lá que o problema se resolve de
 * fato: quantidade, variação, item indisponível e a cotação do frete são
 * todos editáveis lá, e nenhum deles é editável na tela do checkout.
 */
type DestinoDaRecusa =
  | "carrinho"
  | "cupom"
  | "endereco"
  | "conta"
  | "pedidos"
  | "reenviar"
  | "so_fechar";

const DESTINO_DA_ACAO: Record<AcaoDeRecusa, DestinoDaRecusa> = {
  reconferir_carrinho: "carrinho",
  recotar_frete: "carrinho",
  ajustar_estoque: "carrinho",
  remover_item: "carrinho",
  escolher_variacao: "carrinho",
  trocar_entrega: "carrinho",
  // Re-review do commit 3c90059d: `trocar_pagamento` é o mapeamento CERTO
  // para a recusa de forma de pagamento desligada — não `trocar_entrega`
  // (vai ao carrinho, botão que fala de entrega) nem `tentar_de_novo`
  // (fingiria que o banco não escreveu texto nomeado). O destino é o mesmo
  // `so_fechar` de `tentar_de_novo`: fecha o painel, mantém a pessoa NO
  // checkout, onde `refresh({ onlyConfig: true })` já recarregou a config e
  // o fallback `primeiraFormaDePagamentoDisponivel` já trocou o método
  // sozinho. Ver o comentário completo em `recusaDoPedido.ts`.
  trocar_pagamento: "so_fechar",
  remover_cupom: "cupom",
  trocar_endereco: "endereco",
  // Item 3c (12/09/2026): mesmo destino do aviso "Entrega fora da cidade é
  // só com conta" já existente nesta tela (`convidadoForaDaCidade`, mais
  // abaixo) — entrar ou criar conta.
  entrar_na_conta: "conta",
  conferir_antes: "pedidos",
  // Loja em manutenção ou com as vendas pausadas (gatilho da migration
  // 20261600000000): o pedido não nasceu e nada na tela resolve. Fecha o
  // painel, o carrinho fica, e o Finalizar NÃO trava (fora de
  // `aguardandoConferenciaDaRecusa`): a pessoa tenta de novo quando quiser.
  aguardar_a_loja: "so_fechar",
  // Quem compra SEM CONTA: reenvia a compra CONGELADA da tentativa sem
  // resposta (nunca remonta do formulário). Ver `reenviarPedidoCongelado`.
  reenviar_mesma_compra: "reenviar",
  // 🔴 `tentar_de_novo` NÃO reenvia sozinho. O botão "Finalizar Pedido"
  // continua na tela e é a pessoa que decide apertá-lo de novo. Reenviar por
  // conta própria transformaria um clique em dois pedidos no dia em que a
  // classificação errasse — exatamente o estrago que este trabalho evita.
  tentar_de_novo: "so_fechar",
};

/**
 * O mesmo conteúdo como `Map`, gerado a partir do `Record` acima — mesma fonte,
 * não uma segunda. O `eslint-plugin-security` não distingue um `Record`
 * exaustivo de um dicionário arbitrário e acusa `detect-object-injection` em
 * toda indexação dinâmica; `Map.get` não é indexação para ele. Mesmo padrão de
 * `OrderStatusBadge.tsx` e `SaidaDaRecusa.tsx`.
 */
const DESTINO_POR_ACAO = new Map(
  Object.entries(DESTINO_DA_ACAO) as [AcaoDeRecusa, DestinoDaRecusa][],
);

// Até 3 miniaturas na barra superior; a partir do 4º produto DISTINTO a
// última vira "+N" (pedido do Gabriel, D1 refinado, 12/09/2026).
const MAX_MINIATURAS_DO_GATILHO = 3;

/** Foto do resumo é um quadradinho de 24-48 px: o Storage manda a miniatura em vez do original. */
const miniaturaDoResumo = (foto: string | undefined, largura: number) =>
  foto
    ? imagemRedimensionada(foto, { width: largura, quality: 70 })
    : undefined;

/** Loja sem CEP de origem: quem resolve é a loja. Uma frase só, usada na seção
 * de entrega e na região `status` da barra. */
const FRASE_LOJA_SEM_FRETE =
  "Esta loja ainda não calcula o frete pelo app. Fale com a loja.";
/** A mesma situação quando a loja nem cadastrou um contato: sem "Fale com a loja" solto. */
const FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO =
  "Esta loja ainda não calcula o frete pelo app e não cadastrou um contato aqui. Procure a loja pelos canais em que você a conheceu.";

/** Cupom aplicado cuja conferência não respondeu: o Finalizar fica travado até a cliente decidir. */
const AVISO_CUPOM_SEM_CONFERENCIA =
  "Não deu para conferir o desconto do cupom agora. Remova o cupom para finalizar sem ele, ou remova e aplique o código de novo.";

interface GatilhoDoResumoDoPedidoProps {
  readonly cart: CartItem[];
  readonly isOpen: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
  readonly triggerRef: React.Ref<HTMLButtonElement>;
}

/**
 * Gatilho portado (`createPortal`) para o centro da barra superior
 * (`HEADER_CENTER_SLOT_ID` do Header). Só EXIBE o que o CheckoutView já
 * calculou — nenhuma conta de carrinho/frete/total nasce aqui, e o Header
 * não sabe que este componente existe.
 *
 * Carrinho vazio (recarregar /checkout depois de finalizar o pedido): não
 * renderiza nada — cenário real e alcançável, mesmo tratamento que o
 * "Finalizar Pedido" antigo já dava (`disabled`, nunca quebrar).
 */
function GatilhoDoResumoDoPedido({
  cart,
  isOpen,
  disabled = false,
  onToggle,
  triggerRef,
}: GatilhoDoResumoDoPedidoProps) {
  if (cart.length === 0) return null;

  // Produtos DISTINTOS (por id do produto, não por variante/linha do
  // carrinho) — duas linhas do mesmo produto em variações diferentes
  // mostram UMA miniatura, não duas.
  const idsVistos = new Set<string>();
  const produtosDistintos: CartItem[] = [];
  for (const item of cart) {
    if (!idsVistos.has(item.product.id)) {
      idsVistos.add(item.product.id);
      produtosDistintos.push(item);
    }
  }

  const temOverflow = produtosDistintos.length > MAX_MINIATURAS_DO_GATILHO;
  const miniaturas = temOverflow
    ? produtosDistintos.slice(0, MAX_MINIATURAS_DO_GATILHO - 1)
    : produtosDistintos.slice(0, MAX_MINIATURAS_DO_GATILHO);
  const overflowCount = produtosDistintos.length - miniaturas.length;

  const quantidadeTotal = cart.reduce((soma, item) => soma + item.quantity, 0);
  const itensTexto =
    quantidadeTotal === 1 ? "1 item" : `${quantidadeTotal} itens`;
  const verMaisTexto = isOpen ? "ver menos" : "ver mais";
  return (
    <button
      type="button"
      ref={triggerRef}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        haptic.light();
        onToggle();
      }}
      aria-expanded={isOpen}
      className={cn(
        "flex min-w-0 max-w-full items-center gap-1 rounded-full py-1 pl-1 pr-2 transition-colors hover:bg-zinc-50 active:scale-95",
        "lg:hidden",
      )}
    >
      <span className="flex shrink-0 items-center">
        {miniaturas.map((item, indice) => {
          // Produto sem foto: círculo neutro — NUNCA `<img src="">` (um
          // `src` vazio dispara requisição para a própria URL da página).
          const foto = item.product.images?.[0];
          return (
            <span
              key={item.product.id}
              aria-hidden="true"
              className={cn(
                "relative size-6 shrink-0 overflow-hidden rounded-full border-2 border-white bg-zinc-100",
                indice > 0 && "-ml-2.5",
              )}
            >
              {foto && !ehMarcadorDeFoto(foto) && (
                <img
                  key={foto}
                  src={miniaturaDoResumo(foto, 96)}
                  onError={(e) => {
                    if (!usarImagemOriginal(e.currentTarget, foto)) {
                      e.currentTarget.hidden = true;
                    }
                  }}
                  alt=""
                  className="size-full object-cover"
                />
              )}
            </span>
          );
        })}
        {temOverflow && (
          <span className="relative -ml-2.5 flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-white bg-zinc-900 text-[9px] font-bold text-white">
            +{overflowCount}
          </span>
        )}
      </span>
      {/* Achado 3 do bloqueante (12/09/2026): texto em DUAS LINHAS
          (empilhado), não lado a lado — cabe no orçamento de ≤140px do
          Header independente da largura da logo da loja (antes o espaço só
          "sobrava" porque a logo desta loja tem 32px; com uma logo de
          100px, medido a 375px, o "ver mais" cortava no meio). */}
      <span className="flex min-w-0 shrink flex-col items-start justify-center gap-0 overflow-hidden leading-tight">
        <span className="max-w-full truncate text-[10px] font-semibold text-zinc-700">
          {itensTexto}
        </span>
        <span className="flex max-w-full items-center gap-0.5 text-[10px] font-bold text-zinc-500">
          {verMaisTexto}
          <ChevronDown
            className={cn(
              "size-2.5 shrink-0 transition-transform",
              isOpen && "rotate-180",
            )}
          />
        </span>
      </span>
      <span className="sr-only">, toque para ver os detalhes do pedido</span>
    </button>
  );
}

/**
 * Tira o cupom (e o dono dele) do rascunho da sessão. Chamado quando o cupom
 * guardado ali é de uma conta que não está mais na tela: o código de um
 * exclusivo não fica esperando no armazenamento da aba (frente B).
 */
function esquecerCupomDoRascunho(): void {
  const rascunho = lerRascunhoDoCheckout(sessionStorageSeguro());
  if (!rascunho?.cupom) return;
  salvarRascunhoDoCheckout(sessionStorageSeguro(), {
    ...rascunho,
    cupom: null,
    contaDoCupom: null,
  });
}

interface CheckoutViewProps {
  readonly cart?: CartItem[];
  readonly subtotal?: number;
  readonly shipping?: number;
  readonly total?: number;
  readonly onClearCart?: () => void;
  readonly onNavigate: (view: View, productId?: string) => void;
  readonly onSetBackOverride: (override: (() => void) | null) => void;
  // Frente 10 (29/09/2026): id do pedido cujo pagamento está sendo retomado
  // do card do pedido — liga a tela de pagamento DIRETO, sem carrinho.
  readonly retomarPedidoId?: string;
  // Recarga (04/10/2026): o `retomarPedidoId` veio do registro da aba
  // (pedido-pendente-do-checkout.ts), não de um toque do cliente — o pedido
  // que a leitura prova não ser dele, não existir ou não ser de pagamento
  // online sai de cena calado, e o pago entre a saída e a volta mostra a
  // confirmação.
  readonly retomadaDaRecarga?: boolean;
}

/**
 * A tela é recriada a CADA troca de conta (`key` = quem está logado). No app
 * real o `App.tsx` já monta o checkout com `key` por conta; esta chave aqui é
 * a DEFESA de dentro do módulo: nenhuma instância da tela atravessa de uma
 * pessoa para outra, mesmo que alguém a monte sem a chave (testes, outro
 * ponto de entrada). Estado do formulário, rascunho em memória e marcas de
 * "a cliente mexeu" nascem de novo para quem entrou.
 */
export function CheckoutView(props: CheckoutViewProps) {
  const { user } = useAuth();
  // `reducedMotion="user"`: quem pediu "Reduzir movimento" não vê a barra de
  // finalização deslizar. Aqui e não na raiz do app: o Framer é carregado sob
  // demanda (`perf-entrada-sem-animacao-no-1o-paint`).
  return (
    <MotionConfig reducedMotion="user">
      <CheckoutViewDaConta key={user?.id ?? "convidado"} {...props} />
    </MotionConfig>
  );
}

// Exportada SÓ para os testes que provam o comportamento de UMA instância
// atravessando uma queda de sessão (a tela de pagamento aberta que perde a
// conta); o app monta sempre `CheckoutView`, acima.
export function CheckoutViewDaConta({
  cart: propCart,
  subtotal: propSubtotal,
  shipping: propShipping,
  total: propTotal,
  onClearCart: propOnClearCart,
  onNavigate,
  onSetBackOverride,
  retomarPedidoId: retomarPedidoIdRecebido,
  retomadaDaRecarga = false,
}: CheckoutViewProps) {
  const {
    config,
    isLoaded: storeConfigLoaded,
    configIndisponivel = false,
    refresh: refreshStoreConfig,
  } = useStore();
  const [isPresent] = usePresence();
  const isReady = useDeferredRender(380);
  // Só o destino do portal muda: lista, valores, avisos e Finalizar continuam
  // sendo os mesmos nós e o mesmo handler. O formulário/Brick não se move.
  const telaDeComputador = useTelaDeComputador();
  const tecladoAberto = useAlturaDoTeclado().altura > 0;
  const [conferenciaDoCupomFalhou, setConferenciaDoCupomFalhou] =
    useState(false);
  const [tentativaDeConferenciaDoCupom, setTentativaDeConferenciaDoCupom] =
    useState(0);
  const [cupomRemovidoAuto, setCupomRemovidoAuto] = useState<{
    readonly codigo: string;
    readonly porMinimo: boolean;
    readonly versao: number;
  } | null>(null);
  const [colunaDoResumo, setColunaDoResumo] = useState<HTMLElement | null>(
    null,
  );
  // Desmontar o aside na tela de pagamento não deve disparar outro render.
  const definirColunaDoResumo = useCallback((el: HTMLElement | null) => {
    if (el) setColunaDoResumo(el);
  }, []);
  const {
    cart: ctxCart,
    isLoading: lendoOCarrinhoSalvo,
    carrinhoSalvoNaoLido,
    relerCarrinhoSalvo,
    cartTotal: ctxSubtotal,
    shippingFee: ctxShipping,
    clearCart: ctxClearCart,
    concluirCompra,
    removeFromCart,
    addToCart,
    selectedShippingOption,
    freteEscolhidoPelaCliente,
    shippingCep,
    setSelectedShippingOption,
    setShippingCep,
    // D1: o endereço ESCOLHIDO mora no CartContext — fonte compartilhada
    // com o carrinho, cuja calculadora aponta para o CEP deste endereço.
    enderecoSelecionadoId: selectedAddressId,
    enderecoEscolhidoPelaCliente,
    setEnderecoSelecionadoId: setSelectedAddressId,
    freteIndefinido: ctxFreteIndefinido,
    freteGratis,
  } = useCart();
  const irAoCarrinhoRelido = useIrAoCarrinhoRelido();

  const cart = propCart ?? ctxCart;
  const carrinhoAtualRef = useRef(cart);
  const montadoRef = useRef(true);
  useLayoutEffect(() => {
    carrinhoAtualRef.current = cart;
  }, [cart]);
  useLayoutEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  const subtotal = propSubtotal ?? ctxSubtotal;
  const shipping = propShipping ?? ctxShipping;
  // Laudo 31/08 (nota 3 da revisão do PR #367): com frete indefinido o
  // fallback R$ 15 não é preço — o total exibido não o soma (o carrinho
  // diz "A calcular"; nenhum pedido nasce nesse estado, o Finalizar
  // está travado).
  const total =
    propTotal ?? ctxSubtotal + (ctxFreteIndefinido ? 0 : ctxShipping);
  // Pedido concluído limpa o carrinho em silêncio: o aviso "Carrinho limpo" é
  // só de quando a pessoa esvazia, não vai por cima da tela de sucesso.
  const onClearCart =
    propOnClearCart ?? (() => ctxClearCart({ silencioso: true }));

  // A MODALIDADE DO FRETE (regra do dono, 21/09/2026): envio por
  // TRANSPORTADORA (Melhor Envio/Frenet — qualquer id que não seja
  // "local-delivery") exige pagamento ANTECIPADO; entrega local preserva as
  // modalidades que a loja permite na entrega. O contrato é o ID, nunca o
  // preço nem o texto: frete grátis de transportadora (price 0) continua
  // transportadora, e entrega local grátis continua local — mesma
  // classificação da RPC viva (create_marketplace_order_v23/v24, que só
  // reconhece "local-delivery" e cotação resolvida no servidor).
  // `selectedShippingOption` pode ser null (frete ainda não escolhido):
  // modalidade DESCONHECIDA — `ehEntregaLocal` vira false e a regra nova não
  // esconde o grupo "Na entrega" (escondê-lo com frete grátis legítimo
  // permitiria submit com meio oculto); nesse estado quem decide a
  // disponibilidade é a `finalizarBloqueadoPorFrete`, e a RPC recusa pedido
  // com opção ausente.
  // RETIRADA NA LOJA (release 1.5.3): "store-pickup" também é modalidade da
  // LOJA (a cliente busca no endereço dela) — pagamento segue as regras da
  // entrega local, igual à RPC v23/v24 (ramo 2-ter, sem restrição de meio).
  const ehEntregaLocal = ehModalidadeDaLoja(selectedShippingOption?.id);
  const ehRetirada = ehRetiradaNaLoja(selectedShippingOption?.id);
  // CPF DO DESTINATÁRIO (checkout compacto + CPF, 23/09/2026): o Melhor
  // Envio exige `to.document` (CPF, pessoa física) para inserir o frete no
  // carrinho e emitir a etiqueta de envio nacional
  // (docs.melhorenvio.com.br/reference/inserir-fretes-no-carrinho) — só
  // entra na conta quando a modalidade é TRANSPORTADORA. Sem opção
  // escolhida ainda, a modalidade é DESCONHECIDA — mesma régua de
  // `ehEntregaLocal`/`ehRetirada` acima — e o campo não é exigido: quem
  // trava o Finalizar nesse estado é `semFreteSelecionado`, mais abaixo.
  const exigeCpfDoDestinatario =
    !!selectedShippingOption && !ehEntregaLocal && !ehRetirada;
  // CHECKOUT-090: realtime ligado (antes `useOrders(false, true)` desligava
  // o efeito inteiro na primeira linha de useOrders.ts — nenhuma assinatura
  // era criada, e a tela do PIX nunca soube que o pedido tinha sido pago) e
  // `isAdmin` corrigido para `false` — esta é a tela do CLIENTE, e o valor
  // antigo (`true`) só era inofensivo porque `enabled=false` desligava tudo
  // antes de chegar a importar. `createOrder` não lê `isAdmin` em nenhum
  // ramo (useOrders.ts); `updateOrderStatus` passa a validar de verdade
  // (só cancela pedido `pending`), mas o único uso daqui
  // (handleCancelarPedidoESairDoPagamento) já embrulha a chamada num
  // try/catch que relê o pedido depois — uma recusa cliente-side cai no
  // mesmo caminho que uma recusa da RPC.
  //
  // `onRealtimeEvent` recebe o payload CRU do Postgres (não o `Order`
  // mapeado) — é o único lugar que carrega `payment_status`: o
  // `handleRealtimeUpdate` interno de useOrders.ts só copia `status` e
  // `trackingCode` para o array `orders`, nunca `payment_status`. Fecha
  // sobre `orderId`/`setStatusPagamentoPix`, declarados mais abaixo no
  // corpo do componente — seguro porque este callback só é INVOCADO de
  // forma assíncrona, depois que o componente já terminou de renderizar (e
  // as duas ligações já existem), nunca durante a construção da função.
  const { createOrder, updateOrderStatus } = useOrders(true, false, {
    onRealtimeEvent: (payload: any) => {
      if (payload?.eventType !== "UPDATE") return;
      const pedidoAtualizado = payload.new;
      if (
        !pedidoAtualizado ||
        !pedidoAcompanhado ||
        pedidoAtualizado.id !== pedidoAcompanhado
      )
        return;
      if (
        pedidoAtualizado.status === "cancelled" &&
        pedidoAtualizado.payment_status === "pago"
      ) {
        setStatusPagamentoPix("pedido-cancelado");
      } else if (pedidoAtualizado.payment_status === "pago") {
        setParcelamentoConfirmado(parcelamentoDoCreditoPago(pedidoAtualizado));
        setStatusPagamentoPix((atual) =>
          atual === "pedido-cancelado" ? atual : "confirmado",
        );
      } else if (pedidoAtualizado.payment_status === "pago_apos_expirar") {
        setParcelamentoConfirmado(parcelamentoDoCreditoPago(pedidoAtualizado));
        setStatusPagamentoPix("fora-do-prazo");
      } else if (
        pedidoAtualizado.payment_status === "recusado" ||
        pedidoAtualizado.payment_status === "estornado"
      ) {
        setStatusPagamentoPix("nao-concluido");
      } else {
        // O pedido venceu e o aviso chegou pelo canal ao vivo: a tela do PIX
        // encerra pela MESMA transição da consulta periódica
        // (`verificarPagamento`: o pedido morto no servidor), sem esperar a
        // consulta — que pode estar lenta ou falhando. Só quando nenhum
        // estado final (pago, tardio, recusado) já ocupa a tela, e a
        // verificação continua: o pagamento tardio ainda vira "pago fora do
        // prazo".
        if (
          pedidoAtualizado.payment_status === "expirado" &&
          statusPagamentoPix === null
        ) {
          setPedidoMortoNoServidorId(pedidoAcompanhado);
        }
        if (
          pedidoAtualizado.gateway_payment_id === null &&
          (cartaoEmCursoRef.current?.orderId === pedidoAtualizado.id ||
            cartaoEncerradoRef.current?.orderId === pedidoAtualizado.id)
        ) {
          // C6 (P1): a vaga vazia no realtime é só uma DICA — o evento pode
          // ser a soltura de uma tentativa ANTERIOR chegando atrasada. Quem
          // decide é uma leitura NOVA da vaga (`verificarPagamento`).
          // Lacuna L1b: a tentativa que o C6 já encerrou também pede a
          // leitura — é ela que descobre o pedido fechado depois da recusa.
          lerAVagaAgoraRef.current?.();
        }
      }
    },
  });
  const { validateCoupon } = useCoupons();
  const {
    user,
    profile: perfilQueOAuthEntregou,
    loading: authLoading,
    fetchProfile,
  } = useAuth();
  // O PERFIL SÓ VALE SE FOR DA CONTA QUE ESTÁ LOGADA. O AuthContext entrega
  // `user` e `profile` em estados separados: na troca de conta, na saída com
  // sessão vencida e numa resposta atrasada, o perfil de OUTRA pessoa pode
  // vir junto com a conta de agora. `get_my_complete_profile` devolve o `id`
  // e filtra por `auth.uid()`, então a conferência é pelo dono do dado, na
  // hora do uso — sem depender da ordem em que os efeitos rodam. Perfil sem
  // `id` ou de outra conta = ainda não chegou o da conta de agora.
  const perfilDaConta =
    user && perfilQueOAuthEntregou?.id === user.id
      ? perfilQueOAuthEntregou
      : null;
  const perfilAtualRef = useRef(perfilDaConta);
  useEffect(() => {
    perfilAtualRef.current = perfilDaConta;
  }, [perfilDaConta]);
  // CHECKOUT-070 (#197): sinal de rede para o cancelamento do pagamento
  // falho — mesmo hook já usado por ShippingCalculator, sem mecanismo novo.
  const isOffline = useOnlineStatus();
  const {
    addresses,
    erroAoCarregar: enderecosNaoCarregaram,
    fetchAddresses,
    addAddress,
    updateAddress,
    loading: addressesLoading,
  } = useAddresses();
  // RETIRADA COM CONTA PEDE SÓ O CEP (26/11/2026, decisão do sócio a pedido do
  // dono): a conta cuja lista de endereços o SERVIDOR confirmou vazia digita o
  // CEP, como a visitante, para cotar o frete e poder retirar na loja. Lista
  // vazia sem essa confirmação (leitura em voo, leitura que falhou, primeiro
  // render antes dela) não prova que a conta não tem endereço: ali a tela segue
  // como antes, e o CEP de um endereço que ainda vai chegar não é trocado.
  const [enderecosLidosDaConta, setEnderecosLidosDaConta] = useState<
    string | null
  >(null);
  const contaSemEnderecoSalvo =
    !!user &&
    enderecosLidosDaConta === user.id &&
    addresses.length === 0 &&
    !addressesLoading &&
    !enderecosNaoCarregaram;
  const lerEnderecosDaConta = useCallback(() => {
    const idDaConta = user?.id;
    return fetchAddresses({
      aoLer: () => {
        if (idDaConta) setEnderecosLidosDaConta(idDaConta);
      },
    });
  }, [user?.id, fetchAddresses]);

  const formatWhatsApp = (value: string, anterior?: string) =>
    mascaraWhatsappBr(value, anterior);

  // Só o perfil CONFERIDO da conta de agora (`perfilDaConta`): nunca o
  // `user_metadata` como plano B (as chaves não batem — o cadastro grava
  // full_name/phone, o checkout lê name/whatsapp) e nunca o perfil de outra
  // pessoa. Enquanto o perfil da conta não chega, o formulário fica VAZIO.
  const getDefaultWhatsApp = () => {
    const whatsapp = perfilDaConta?.whatsapp;
    return whatsapp ? formatWhatsApp(whatsapp) : "";
  };

  // CHECKOUT COMPACTO (23/09/2026): resumo do WhatsApp para o cartão
  // recolhido — mantém DDD e os 4 últimos dígitos (o que a pessoa
  // reconhece de relance), esconde o miolo.
  const abreviarWhatsapp = (formatado: string) => {
    const numbers = formatado.replaceAll(/\D/g, "");
    if (numbers.length < 10) return formatado || "—";
    const ddd = numbers.slice(0, 2);
    const ultimos4 = numbers.slice(-4);
    return `(${ddd}) *****-${ultimos4}`;
  };

  const dynamicSchema = useMemo(() => {
    return z
      .object({
        name: z
          .string()
          .trim()
          .min(1, "Nome é obrigatório")
          .refine(nomeTemConteudoVisivel, "Nome é obrigatório")
          .max(TETO_NOME_DO_CHECKOUT, avisoDeTeto(TETO_NOME_DO_CHECKOUT)),
        whatsapp: z.string(),
        cep: z.string().optional(),
        street: z.string().optional(),
        number: z.string().optional(),
        neighborhood: z.string().optional(),
        city: z.string().optional(),
        state: z.string().transform(normalizarUf).optional(),
        complement: z.string().max(100).optional(),
        cpf: z.string().optional(),
      })
      .superRefine((data, ctx) => {
        // WHATSAPP = CELULAR COMPLETO (DDD + 9 + 8), contado em DÍGITOS pela
        // MESMA função que o resumo/botão usam (`faltaWhatsapp`): a régua
        // antiga media o texto formatado (`min(14)`), e 10 dígitos já enchem
        // 14 caracteres na máscara — o Finalizar abria com número inexistente.
        if (!celularBrasileiroCompleto(data.whatsapp)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: mensagemDeWhatsappIncompleto(data.whatsapp),
            path: ["whatsapp"],
          });
        }
        // CPF só é exigido com transportadora (ver o comentário grande de
        // `exigeCpfDoDestinatario`, acima) — `cpfValido` já cobre "vazio",
        // "menos de 11 dígitos" e "dígito verificador errado" na MESMA
        // função que o campo usa para colorir a borda e que o submit usa
        // para travar: nunca duas réguas para o mesmo campo.
        if (exigeCpfDoDestinatario && !cpfValido(data.cpf ?? "")) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Informe um CPF válido para a entrega por transportadora",
            path: ["cpf"],
          });
        }
        // A conta sem endereço salvo que vai RETIRAR informa o CEP no mesmo
        // campo e com a mesma régua da visitante (`contaSemEnderecoSalvo`).
        if (!user || (contaSemEnderecoSalvo && ehRetirada)) {
          // 8 DÍGITOS, não 8 caracteres: "1234-678" tem 8 caracteres e 7
          // dígitos — passava na régua antiga e virava endereço não
          // entregável no pedido (laudo caça-bugs 30/08, achado 11).
          if (!data.cep || data.cep.replace(/\D/g, "").length !== 8) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Digite os 8 números do CEP.",
              path: ["cep"],
            });
          }
        }
        // RETIRADA NA LOJA (12/11/2026): o visitante que vai buscar no balcão
        // só informa o CEP (acima) — a opção "Retirar na loja" nasce da
        // cotação por CEP, e o banco só exige o CEP na retirada (não lê rua,
        // número, bairro, cidade nem estado). Os campos continuam no
        // formulário (escondidos, sem apagar o que foi digitado): voltar para
        // a entrega os traz de volta preenchidos e exigidos.
        if (!user && !ehRetirada) {
          // Os tetos só valem aqui, no formulário do VISITANTE: quem tem conta
          // usa o endereço salvo, que já nasceu com teto no AddressForm, e um
          // valor residual comprido nestes campos não pode prendê-lo.
          if (!data.street || !nomeTemConteudoVisivel(data.street)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Rua é obrigatória",
              path: ["street"],
            });
          } else if (data.street.length > TETO_RUA_DO_CHECKOUT) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: avisoDeTeto(TETO_RUA_DO_CHECKOUT),
              path: ["street"],
            });
          }
          if (!data.number || !nomeTemConteudoVisivel(data.number)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Número do imóvel. Se não tiver número, digite S/N.",
              path: ["number"],
            });
          } else if (data.number.length > TETO_NUMERO_DO_CHECKOUT) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: avisoDeTeto(TETO_NUMERO_DO_CHECKOUT),
              path: ["number"],
            });
          }
          if (
            !data.neighborhood ||
            !nomeTemConteudoVisivel(data.neighborhood)
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Bairro é obrigatório",
              path: ["neighborhood"],
            });
          } else if (data.neighborhood.length > TETO_BAIRRO_DO_CHECKOUT) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: avisoDeTeto(TETO_BAIRRO_DO_CHECKOUT),
              path: ["neighborhood"],
            });
          }
          if (!data.city || !nomeTemConteudoVisivel(data.city)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Cidade é obrigatória",
              path: ["city"],
            });
          } else if (data.city.length > TETO_CIDADE_DO_CHECKOUT) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: avisoDeTeto(TETO_CIDADE_DO_CHECKOUT),
              path: ["city"],
            });
          }
          if (!ufBrasileiraValida(data.state)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: "Estado inválido",
              path: ["state"],
            });
          }
        }
      });
  }, [user, exigeCpfDoDestinatario, ehRetirada, contaSemEnderecoSalvo]);

  const form = useForm<CheckoutFormValues>({
    resolver: zodResolver(dynamicSchema),
    defaultValues: {
      cpf: "",
      name: perfilDaConta?.full_name || "",
      whatsapp: getDefaultWhatsApp(),
      cep: localStorageSeguro().getItem("ikcous_last_shipping_cep") || "",
      city: "",
      state: "",
    },
    mode: "onChange",
  });

  // QUANDO A MENSAGEM DE ERRO APARECE (30/10/2026) — só isso, nunca O QUE vale.
  // A validação (o schema, o `isValid`, o que apaga o Finalizar) roda sobre o
  // formulário inteiro o tempo todo e não mudou. O que mudou é a TELA: um
  // campo só mostra o erro depois que a pessoa SAIU dele (`camposSaidos`) ou
  // depois que ela tentou continuar (`tentouAvancar`, aí todos de uma vez).
  // Antes, digitar só o CEP escolhia uma transportadora, o CPF virava
  // obrigatório e a revalidação do formulário inteiro (`form.trigger()`, mais
  // abaixo) enchia de vermelho nome, WhatsApp, CPF e número que a cliente nem
  // tinha tocado.
  const [camposSaidos, setCamposSaidos] = useState<
    ReadonlySet<keyof CheckoutFormValues>
  >(() => new Set());
  const [tentouAvancar, setTentouAvancar] = useState(false);
  const [editandoUf, setEditandoUf] = useState(false);
  const [whatsappEstrangeiroErro, setWhatsappEstrangeiroErro] = useState(false);
  const erroDoCampo = (campo: keyof CheckoutFormValues) => {
    if (campo === "state" && editandoUf) return undefined;
    if (campo === "whatsapp" && whatsappEstrangeiroErro) {
      return { message: MENSAGEM_TELEFONE_ESTRANGEIRO };
    }
    const erro = form.getFieldState(campo, form.formState).error;
    return erro && (tentouAvancar || camposSaidos.has(campo))
      ? erro
      : undefined;
  };
  // Saiu do campo: ele passa a poder mostrar o erro. O blur não revalida no
  // modo `onChange`, então o erro DESTE campo é calculado agora — sem isso, um
  // campo nunca validado (nada o revalidou antes) sairia sem mensagem.
  const sairDoCampo = (idDoInput: string) => {
    const campo = CAMPO_DO_INPUT.get(idDoInput);
    if (!campo) return;
    setCamposSaidos((antes) =>
      antes.has(campo) ? antes : new Set(antes).add(campo),
    );
    void form.trigger(campo);
  };
  // Tentou continuar: todos os erros obrigatórios aparecem, inclusive os dos
  // campos que ainda não foram validados (por isso o `trigger` completo).
  const mostrarTodosOsErros = () => {
    setEditandoUf(false);
    setTentouAvancar(true);
    void form.trigger();
  };

  // CHECKOUT COMPACTO + CPF (23/09/2026): `exigeCpfDoDestinatario` entra na
  // conta do `dynamicSchema` (superRefine), mas react-hook-form só REVALIDA
  // um campo quando ELE muda (digitação, blur, submit) — trocar a opção de
  // frete (transportadora ⇄ local/retirada) não toca o campo `cpf` nem
  // nenhum outro, então `formState.isValid` ficava PARADO no valor de antes
  // da troca. Sentido que mais dói: sair de transportadora sem CPF de volta
  // para entrega local prendia o Finalizar desabilitado por uma exigência
  // que TINHA acabado de deixar de existir — provado por
  // `checkout-compacto-e-cpf.test.tsx` ("CPF inválido BLOQUEIA o Finalizar
  // com transportadora, e NÃO bloqueia com entrega local"). `form.trigger`
  // sem argumento revalida o formulário INTEIRO contra o schema atual; os
  // campos ainda vazios passam a carregar erro no estado do formulário (o
  // mesmo que o `mode: "onChange"` já faria ao primeiro toque).
  // RETIRADA NA LOJA (12/11/2026): `ehRetirada` entra na mesma conta pelo mesmo
  // motivo — para o visitante, marcar ou desmarcar a retirada liga/desliga a
  // exigência de rua, número, bairro, cidade e estado sem tocar nenhum campo.
  // `contaSemEnderecoSalvo` idem: a confirmação da lista vazia liga a exigência
  // do CEP da conta na retirada.
  const exigeCpfMontadoRef = useRef(false);
  useEffect(() => {
    // SÓ depois do primeiro paint: no MOUNT, `form.trigger()` validaria o
    // formulário inteiro contra um schema que ele ainda não tocou —
    // acenderia erro vermelho (nome/WhatsApp/endereço vazios) numa tela que
    // a pessoa acabou de abrir, sem digitar nada. O gatilho real é só a
    // MUDANÇA de exigência depois de montado (troca de opção de frete).
    if (!exigeCpfMontadoRef.current) {
      exigeCpfMontadoRef.current = true;
      return;
    }
    form.trigger();
  }, [exigeCpfDoDestinatario, ehRetirada, contaSemEnderecoSalvo, form]);

  // O CPF MORA NA CONTA (23/09/2026): logado, ao montar, se o campo ainda
  // está vazio, tenta preencher com o CPF já gravado na conta —
  // `lerCpfDaConta` é best-effort (nunca lança; falha vira "campo continua
  // vazio", nunca um erro na tela). NUNCA abre a seção sozinho: só
  // `form.setValue`, sem tocar `identificacaoAbertaManual` — a seção
  // nasce recolhida de qualquer forma (ver comentário grande de
  // `identificacaoExpandida`, acima). `contaTemCpf` guarda o resultado
  // da leitura para a gravação pós-pedido, mais abaixo: só persiste se a
  // conta ESTAVA sem CPF (nunca sobrescreve um CPF que já existia por um
  // motivo qualquer — essa decisão é só do Perfil).
  //
  // Revisão de segurança + dono (23/09/2026): o campo é o CPF do
  // DESTINATÁRIO, que pode ser um terceiro (presente). Por isso a gravação
  // na conta só acontece com a confirmação explícita
  // `salvarCpfNaConta` ("Este CPF é meu…"), desmarcada por padrão; o CPF
  // do pedido continua indo no pedido de qualquer forma. `contaTemCpf` é
  // estado (a caixa só aparece quando a conta está sem CPF) e volta a
  // `null` na troca de usuário, junto com a confirmação — o resultado de
  // uma conta nunca vale para a outra.
  const [contaTemCpf, setContaTemCpf] = useState<boolean | null>(null);
  const [salvarCpfNaConta, setSalvarCpfNaConta] = useState(false);
  useEffect(() => {
    setContaTemCpf(null);
    setSalvarCpfNaConta(false);
    if (!user) return;
    let cancelado = false;
    void (async () => {
      const resultado = await lerCpfDaConta();
      if (cancelado || !resultado.ok) return;
      const digitos = resultado.cpf ?? "";
      setContaTemCpf(digitos.length > 0);
      if (digitos && !form.getValues("cpf")) {
        // A leitura da conta pode terminar depois da seleção do frete.
        // Sem revalidar, o CPF aparece preenchido mas isValid continua falso.
        form.setValue("cpf", formatarCpf(digitos).formatado, {
          shouldValidate: true,
        });
      }
    })();
    return () => {
      cancelado = true;
    };
    // `form` de propósito fora do array: só ao montar por usuário — refazer
    // a cada digitação sobrescreveria o que a pessoa acabou de apagar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // CUPOM DO RASCUNHO À ESPERA DA CONTA (frente B): o rascunho devolve só o
  // código e o DONO dele. Quem decide se o cupom volta é o efeito "cupom
  // pendente do rascunho", mais abaixo — a conta só é conhecida quando a
  // autenticação termina, que pode ser DEPOIS da config da loja.
  const cupomPendenteDoRascunhoRef = useRef<{
    codigo: string;
    conta: string | null;
  } | null>(null);
  const [troco, setTroco] = useState<{
    valor: string;
    restaurado: boolean;
  } | null>(null);
  const trocoParaRascunhoRef = useRef<string | undefined>(undefined);
  const trocoPendenteDoRascunhoRef = useRef<{
    valor: string;
    conta: RascunhoDoCheckout["contaDosDados"];
  } | null>(null);
  const atualizarTroco = useCallback(
    (valor: string | null, restaurado = false) => {
      if (
        valor === null &&
        (trocoParaRascunhoRef.current !== undefined ||
          trocoPendenteDoRascunhoRef.current !== null)
      ) {
        // Mesmo quando o troco era o único dado, não deixe o valor antigo voltar.
        const armazenamento = sessionStorageSeguro();
        const rascunho = lerRascunhoDoCheckout(armazenamento);
        if (rascunho?.trocoPara !== undefined) {
          salvarRascunhoDoCheckout(armazenamento, {
            ...rascunho,
            trocoPara: undefined,
          });
        }
      }
      trocoPendenteDoRascunhoRef.current = null;
      trocoParaRascunhoRef.current = valor ?? undefined;
      setTroco(valor === null ? null : { valor, restaurado });
    },
    [],
  );
  const hasInitializedRef = useRef(false);
  // DE QUEM SÃO o nome e o WhatsApp que estão na tela (id da conta; `null` =
  // convidado; `undefined` = a autenticação ainda não disse quem é — nada é
  // gravado no rascunho nesse intervalo, para nunca etiquetar dado de uma
  // conta como de convidado). Mantido pelo efeito "de quem são nome e
  // WhatsApp", mais abaixo, e semeado pelo init quando a conta já é conhecida.
  const donoDosDadosRef = useRef<string | null | undefined>(undefined);
  const dadosDoVisitanteAlteradosEmRef = useRef<number | undefined>(undefined);
  // Só reaproveita no cadastro "Novo endereço" o endereço que a própria
  // visitante digitou neste aparelho — nunca CEP residual do localStorage nem
  // dados de outra conta.
  const enderecoDigitadoPeloVisitanteRef = useRef(false);
  const [temEnderecoDoVisitante, setTemEnderecoDoVisitante] = useState(false);
  const [cepDoVisitantePresente, setCepDoVisitantePresente] = useState(true);
  const marcarEdicaoDoVisitante = () => {
    if (donoDosDadosRef.current === null) {
      dadosDoVisitanteAlteradosEmRef.current = Date.now();
    }
  };
  const marcarEnderecoDoVisitante = () => {
    if (donoDosDadosRef.current === null) {
      enderecoDigitadoPeloVisitanteRef.current = true;
      setTemEnderecoDoVisitante(true);
      setCepDoVisitantePresente(true);
    }
  };
  const editarTroco = (valor: string | null) => {
    marcarEdicaoDoVisitante();
    atualizarTroco(valor);
  };
  // O rascunho (inteiro) de uma CONTA que chegou antes de a autenticação
  // dizer quem entrou: só se aplica se for a mesma conta.
  const dadosPendentesDoRascunhoRef = useRef<{
    rascunho: RascunhoDoCheckout;
    dono: string | null | undefined;
  } | null>(null);
  useEffect(() => {
    if (storeConfigLoaded && !hasInitializedRef.current) {
      // O RASCUNHO É LIDO ANTES DE QUALQUER form.reset E ANTES DE ABRIR A
      // TRAVA (corrida achada pela revisão do PR #374): `form.reset` emite
      // SINCRONAMENTE para a assinatura do `form.watch`, e o callback grava
      // rascunho — com a trava já aberta, o reset de defaults gravava um
      // rascunho só-de-CEP POR CIMA do rascunho cheio antes da leitura
      // (acontece quando a view monta antes da config da loja chegar — F5
      // com IndexedDB lento). Lendo primeiro na memória, qualquer gravação
      // transitória dos resets é substituída, logo depois, pela gravação dos
      // valores restaurados.
      const rascunho = lerRascunhoDoCheckout(sessionStorageSeguro());
      dadosDoVisitanteAlteradosEmRef.current =
        rascunho?.dadosDoVisitanteAlteradosEm;
      // Revisão de segurança (23/09/2026): quando a config da loja chega
      // DEPOIS de `get_my_cpf`, os resets abaixo apagavam o CPF que a conta
      // acabou de preencher. O valor atual do campo (nunca o rascunho — CPF
      // não entra no rascunho) atravessa os resets.
      const cpfJaCarregado = form.getValues("cpf") || "";
      hasInitializedRef.current = true;
      // Quem é a conta de agora, já na hora de gravar os resets abaixo (o
      // rascunho regravado leva o dono dos dados).
      const contaDeAgora = user?.id ?? null;
      if (donoDosDadosRef.current === undefined && !authLoading) {
        donoDosDadosRef.current = contaDeAgora;
      }
      if (!form.formState.isDirty) {
        // Cidade e estado nascem vazios em QUALQUER cobertura de entrega —
        // a cobertura decide para onde a loja entrega, nunca onde o cliente
        // mora. O ternário de `isNational` que existia aqui preenchia os
        // dois com "Monte Carmelo"/"MG" na cobertura local.
        form.reset({
          cpf: cpfJaCarregado,
          name: perfilDaConta?.full_name || "",
          whatsapp: getDefaultWhatsApp(),
          cep: localStorageSeguro().getItem("ikcous_last_shipping_cep") || "",
          city: "",
          state: "",
        });

        // RASCUNHO DA SESSÃO (laudo ofensiva 3108, N7): o que a pessoa já
        // digitou num checkout desta sessão volta POR CIMA do reset — voltar
        // ao carrinho para conferir qualquer coisa não custa mais redigitar
        // o formulário inteiro e perder o cupom. O cupom volta só o CÓDIGO,
        // revalidado contra o subtotal atual no efeito logo abaixo; o que
        // deixou de valer não volta mentindo.
        if (rascunho && rascunhoTemConteudo(rascunho)) {
          // O RASCUNHO INTEIRO É DE UMA PESSOA (dado de cliente): nome,
          // WhatsApp, CEP, endereço e observações. Ele sabe de QUEM são
          // (`contaDosDados`) e só volta para a mesma conta (ou, se foi
          // convidado que digitou, para quem entrou no meio da compra); de
          // outra conta ele é DESCARTADO e vale o perfil de quem está aqui.
          // Com a autenticação ainda carregando e dono de conta, fica
          // pendente até o efeito de conta decidir.
          const donoDosDados = rascunho.contaDosDados;
          const adiarRascunho = authLoading && donoDosDados !== null;
          if (adiarRascunho) {
            dadosPendentesDoRascunhoRef.current = {
              rascunho,
              dono: donoDosDados,
            };
          }
          const rascunhoVale =
            !adiarRascunho &&
            dadosDoRascunhoValemPara(donoDosDados, contaDeAgora);
          if (rascunhoVale && rascunhoTemEnderecoDoVisitante(rascunho)) {
            enderecoDigitadoPeloVisitanteRef.current = true;
            setTemEnderecoDoVisitante(true);
            setCepDoVisitantePresente(Boolean(rascunho.cep));
          }
          if (rascunho.trocoPara !== undefined) {
            trocoPendenteDoRascunhoRef.current = {
              valor: rascunho.trocoPara,
              conta: donoDosDados,
            };
          }
          const doRascunho = rascunhoVale
            ? rascunho
            : {
                ...rascunho,
                nome: "",
                whatsapp: "",
                cep: "",
                rua: "",
                numero: "",
                bairro: "",
                cidade: "",
                estado: "",
                complemento: "",
                notas: "",
              };
          form.reset({
            // CPF NUNCA vem do rascunho (ver o comentário grande em
            // rascunho-do-checkout.ts) — este reset restaura endereço/nome/
            // WhatsApp/cupom da sessão anterior; o CPF só mantém o que já
            // estava no campo (o da conta, se chegou antes), nunca o
            // rascunho.
            cpf: cpfJaCarregado,
            name: doRascunho.nome || perfilDaConta?.full_name || "",
            whatsapp: doRascunho.whatsapp || getDefaultWhatsApp(),
            cep:
              doRascunho.cep ||
              localStorageSeguro().getItem("ikcous_last_shipping_cep") ||
              "",
            street: doRascunho.rua,
            number: doRascunho.numero,
            neighborhood: doRascunho.bairro,
            city: doRascunho.cidade,
            state: doRascunho.estado,
            complement: doRascunho.complemento,
          });
          if (rascunhoVale) {
            setNotes(rascunho.notas);
            trocoParaRascunhoRef.current = rascunho.trocoPara;
            // O dono dos campos de endereço passa a ser o CEP do rascunho —
            // mesmo contrato da semente de `ikcous_last_shipping_cep` acima.
            if (rascunho.cep) {
              cepAssociadoRef.current = formatarCep(rascunho.cep).limpo;
            }
          }
          // O cupom volta SÓ o código: o efeito de revalidação do E1
          // (logo abaixo, [codigoDoCupom, subtotal]) decide em seguida —
          // válido atualiza o desconto; inválido sai com o motivo na tela.
          // Frente B (28/09/2026): o cupom só volta para a MESMA conta que o
          // aplicou — o código de um cupom exclusivo nunca aparece na tela
          // de outra conta que abra o checkout nesta aba. Fica pendente até
          // o efeito "cupom pendente do rascunho" decidir.
          if (rascunho.cupom) {
            cupomPendenteDoRascunhoRef.current = {
              codigo: rascunho.cupom,
              conta: rascunho.contaDoCupom ?? null,
            };
          }
        }
      }
    }
  }, [storeConfigLoaded, perfilDaConta, user]);

  // Troca de conta com o checkout aberto (frente B): o cupom aplicado por
  // uma CONTA sai quando outra entra (ou quando ela sai) — exclusivo não passa
  // de mão em mão. Convidado → conta NÃO é troca: cupom de convidado nunca é
  // exclusivo (o servidor recusa exclusivo para anon), e o funil manda o
  // convidado entrar na conta no meio do checkout — o cupom dele fica e é
  // revalidado para a conta nova. A primeira resolução da autenticação
  // também não conta.
  const contaAnteriorRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (authLoading) return;
    const agora = user?.id ?? null;
    const antes = contaAnteriorRef.current;
    contaAnteriorRef.current = agora;
    if (antes === undefined || antes === null || antes === agora) return;
    cupomPendenteDoRascunhoRef.current = null;
    cupomConferidoRef.current = null;
    ultimaConferenciaDoCupomRef.current = 0;
    cupomDoPedidoParaRestaurarRef.current = null;
    setConferenciaDoCupomFalhou(false);
    setCupomRemovidoAuto(null);
    setAppliedCoupon(null);
    setCouponError("");
    atualizarTroco(null);
    // O código da conta que saiu não fica esperando no armazenamento da aba.
    esquecerCupomDoRascunho();
  }, [authLoading, user, atualizarTroco]);

  // Cupom pendente do rascunho: devolvido só quando a conta é conhecida E é a
  // mesma que o aplicou. Declarado DEPOIS do efeito de init — no mesmo commit
  // em que a config chega, roda logo depois dele.
  // - cupom de convidado (conta null) volta para qualquer um — não é
  //   exclusivo, e a revalidação confere o valor para a conta de agora;
  // - cupom de uma conta com a autenticação ainda SEM usuário (sessão que
  //   chega tarde, ou sessão perdida) fica pendente, escondido;
  // - cupom de outra conta é descartado, inclusive do rascunho.
  useEffect(() => {
    if (!storeConfigLoaded || authLoading) return;
    const pendente = cupomPendenteDoRascunhoRef.current;
    if (!pendente) return;
    const agora = user?.id ?? null;
    if (pendente.conta !== null && agora === null) return;
    cupomPendenteDoRascunhoRef.current = null;
    if (pendente.conta === null || pendente.conta === agora) {
      setAppliedCoupon({ code: pendente.codigo, discount: 0, conta: agora });
    } else {
      esquecerCupomDoRascunho();
    }
  }, [storeConfigLoaded, authLoading, user]);

  // A quem os campos de endereço pertencem: ao CEP completo que a busca
  // preencheu ou que estava no campo quando a cliente digitou à mão. O
  // CEP também pode nascer preenchido da visita anterior ou do rascunho.
  const cepAssociadoRef = useRef<string | null>(
    (() => {
      const cepDaVisitaAnterior = localStorageSeguro().getItem(
        "ikcous_last_shipping_cep",
      );
      return cepDaVisitaAnterior
        ? formatarCep(cepDaVisitaAnterior).limpo
        : null;
    })(),
  );
  // CEP da busca em voo, gravado pelo `onChange` do campo ANTES de chamar
  // `buscarCep` — ver o comentário equivalente em AddressForm.tsx.
  const cepEmBuscaRef = useRef<string>("");

  // Campos de endereço que o cliente digitou À MÃO desde que completou o CEP
  // atual (zera quando ele completa outro CEP — ver o `onChange` do campo).
  // A busca pode levar até ~8 s (3 provedores, num 3G) e, nesse tempo, o
  // formulário continua aberto: rua, bairro, cidade e UF seguem editáveis
  // (só o CEP trava). Sem esta marca, a resposta atrasada apagava o que o
  // cliente acabou de digitar — o CI pegou isto depois que o #761 abriu a
  // busca para toda loja ("expected 'São Paulo' to be 'Cidade Teste'").
  // Só o `onChange` do usuário marca (via `register`); `setValue` da própria
  // busca não passa por lá, então um campo PREENCHIDO pela busca anterior não
  // conta como editado e a busca nova pode trocá-lo.
  //
  // O AddressForm (cadastro de conta) não precisa desta marca: enquanto a
  // busca roda ele esconde os campos (`mostrarCampos` exige `!buscandoCep`),
  // então não há digitação possível no meio da espera. Aqui o formulário fica
  // aberto, e é a marca que faz o papel desse esconde.
  const camposEditadosAMaoRef = useRef<Set<CampoDoEnderecoDoCep>>(new Set());

  // `register` do campo de endereço, com a marca de "editado à mão".
  const registrarCampoDoEndereco = (campo: CampoDoEnderecoDoCep) =>
    form.register(campo, {
      onChange: () => {
        if (campo === "state") setEditandoUf(true);
        camposEditadosAMaoRef.current.add(campo);
        const cepVigente = soDigitos(form.getValues("cep") ?? "");
        if (cepVigente.length === 8) cepAssociadoRef.current = cepVigente;
      },
    });

  // Busca de CEP do checkout de convidado — mesma implementação do
  // AddressForm, atrás de useBuscaCep (#184 corrida, #185 timeout, #186
  // abort no desmonte). Campo que o ViaCEP não devolveu (CEP de localidade
  // única) só é limpo se pertencia a um CEP DIFERENTE do que acabou de
  // responder — ver AddressForm.tsx para o mecanismo completo.
  //
  // A resposta só ESCREVE (preenche ou limpa) um campo que o cliente não
  // editou à mão desde o CEP atual. Campo editado e depois esvaziado não tem
  // valor do cliente a proteger: a busca o preenche.
  const escreverCampoDoCep = (campo: CampoDoEnderecoDoCep, valor: string) => {
    const digitadoPeloCliente =
      camposEditadosAMaoRef.current.has(campo) &&
      (form.getValues(campo) ?? "").trim() !== "";
    if (digitadoPeloCliente) return;
    form.setValue(campo, valor, { shouldValidate: true });
  };

  const {
    buscando: isSearchingCep,
    buscar: buscarCep,
    resultado: resultadoCep,
  } = useBuscaCep(
    (endereco) => {
      const cepDaResposta = cepEmBuscaRef.current;
      const eraDeOutroCep =
        cepAssociadoRef.current !== null &&
        cepAssociadoRef.current !== cepDaResposta;

      const escrever = escreverCampoDoCep;

      if (endereco.logradouro) {
        escrever("street", endereco.logradouro);
      } else if (eraDeOutroCep) {
        escrever("street", "");
      }
      if (endereco.bairro) {
        escrever("neighborhood", endereco.bairro);
      } else if (eraDeOutroCep) {
        escrever("neighborhood", "");
      }
      if (endereco.localidade) escrever("city", endereco.localidade);
      if (endereco.uf) escrever("state", endereco.uf);

      cepAssociadoRef.current = cepDaResposta;
    },
    { semCamposDeEndereco: ehRetirada },
  );

  // A busca do CEP NOVO falhou (não achou, demorou ou está fora do ar): o que
  // estava em rua/bairro/cidade/UF veio da busca do CEP ANTERIOR (ou de um
  // rascunho dele) e não pode seguir misturado com o CEP novo — o pedido
  // sairia com o CEP B e a cidade A. Mesma limpeza do AddressForm (efeito de
  // `resultadoCep`), por cima da regra de `escreverCampoDoCep`: o que o
  // cliente digitou à mão neste CEP fica. Sem CEP associado (`null`), nada
  // se limpa. Depois de limpar, o dono volta a `null`.
  useEffect(() => {
    if (!resultadoCep || resultadoCep.tipo === "achou") return;
    if (
      cepAssociadoRef.current !== null &&
      cepAssociadoRef.current !== cepEmBuscaRef.current
    ) {
      for (const campo of CAMPOS_DO_ENDERECO_DO_CEP) {
        escreverCampoDoCep(campo, "");
      }
      cepAssociadoRef.current = null;
    }
    // `escreverCampoDoCep` só lê refs e `form`, que é estável: o efeito
    // depende apenas do desfecho da busca.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultadoCep]);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("pix");
  // CARTÃO PELO APP (Fase 3.5, 26/09/2026): PIX e cartão pelo app são o
  // MESMO `payment_method: "online"` para o pedido (mesma RPC, mesma reserva
  // de 30 min, mesma chave de idempotência) — o que muda é só a tela depois
  // que o pedido nasce. Por isso o submétodo mora num estado à parte e só
  // vale enquanto `paymentMethod === "online"` (ver `metodoOnlineEfetivo`).
  // Toda seleção AUTOMÁTICA de "online" (transportadora, fallback da loja)
  // volta para PIX — cartão só por escolha explícita do cliente.
  const [metodoOnline, setMetodoOnline] = useState<MetodoOnline>("pix");
  // A config do cartão tem ESTADO (carregando | erro | pronto) — ver
  // useConfigDoCartao. `configDoCartao` só existe em "pronto": `null` aqui
  // significa "sem cartão para oferecer AGORA" e continua sendo o que o
  // PagamentoOnline recebe enquanto a config não está pronta (carregando ou
  // erro), como sempre recebeu. Quem decide o que MOSTRAR enquanto não está
  // pronto é `estadoDoCartao`: lista parcial nunca se apresenta como final, e
  // erro de leitura nunca se apresenta como "cartão desligado".
  // O pagamento pelo app vale NESTA sessão? A ficha do boot, menos a recusa
  // do servidor (a loja desligou com o checkout aberto — ver
  // `pagamento-pelo-app-na-sessao.ts`). Toda decisão desta tela sobre o
  // "No app" lê daqui, nunca direto da ficha.
  const onlineLigado = usePagamentoPeloAppNaSessao(config.pagamentoOnline);
  const estadoDoCartao = useConfigDoCartao(onlineLigado);
  const [configDoCartaoRelida, setConfigDoCartaoRelida] = useState<{
    readonly base: typeof estadoDoCartao;
    readonly config: ConfigDoCartao | null;
  } | null>(null);
  const configDoCartao =
    configDoCartaoRelida !== null &&
    configDoCartaoRelida.base === estadoDoCartao
      ? configDoCartaoRelida.config
      : estadoDoCartao.estado === "pronto"
        ? estadoDoCartao.config
        : null;
  const cartaoDisponivel = onlineLigado && configDoCartao !== null;
  const metodoOnlineEfetivo: MetodoOnline =
    paymentMethod === "online" && metodoOnline === "cartao" && cartaoDisponivel
      ? "cartao"
      : "pix";
  // A forma de pagamento VIVA (eixo + submétodo), atualizada a cada render —
  // irmã de `freteVivoRef`, abaixo: o envio leva a forma do clique, e um efeito
  // (a loja desligou a forma, a sessão caiu) pode trocá-la durante a espera.
  const formaVivaRef = useRef("");
  formaVivaRef.current = `${paymentMethod}:${metodoOnlineEfetivo}`;
  const [notes, setNotes] = useState("");
  const valorParaTroco = troco?.valor ?? null;
  const trocoVivoRef = useRef<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // A opção de frete VIVA, atualizada a cada render. O envio roda numa
  // closure do clique em "Finalizar" (modalidade e frete de ANTES dos
  // `await`s): antes de a RPC sair, `handleSubmitEvent` compara com esta —
  // trocar entrega x retirada durante a espera não pode gravar o pedido antigo.
  const freteVivoRef = useRef(selectedShippingOption);
  freteVivoRef.current = selectedShippingOption;
  // A recusa que o banco deu no último clique, quando deu. `null` é o estado
  // normal — o painel só existe depois de uma recusa e some assim que a pessoa
  // age ou fecha.
  // Só o pedido de quem está AGORA no checkout (a visitante que o enviou):
  // outra pessoa que entra na mesma aba nunca vê o painel nem o nome dela no
  // "Falar com a loja" (caça 27/11/2026). A troca de conta recria esta tela
  // (`key` em `CheckoutView`), então esta leitura acontece de novo para quem
  // entrou — inclusive a própria visitante, que a tela não distingue de outra
  // pessoa (o reenvio de convidada sob uma conta já era recusado).
  const [pedidoRestaurado] = useState(() =>
    lerPedidoSemResposta(user?.id ?? null),
  );
  const [recusaDoUltimoClique, setRecusaDoUltimoClique] = useState<
    (RecusaDoPedido & { codigoDoCupomRecusado?: string }) | null
  >(() =>
    pedidoRestaurado
      ? {
          acao: "reenviar_mesma_compra",
          mensagem: MENSAGEM_DE_REENVIO_SEM_CONTA,
        }
      : null,
  );
  /** Ver `criarTravaDeEnvio`: fecha o botao no tique do clique (#27). */
  const travaDeEnvioRef = useRef(criarTravaDeEnvio());
  // FOCO DEPOIS DA RECUSA (27/11/2026): o "Finalizar" fica `disabled` durante
  // o envio, e o navegador devolve ao <body> o foco de um botão que apaga.
  // Recusado DEPOIS de uma espera, o teclado e o leitor de tela ficavam sem
  // lugar. O envio marca aqui para onde o foco vai — o que explica o problema
  // — e o efeito abaixo o leva lá depois que `isSubmitting` desliga e a tela
  // nova existe. Objeto novo a cada recusa: duas iguais seguidas disparam.
  type AlvoDoFocoDaRecusa =
    | "recusa"
    | "valores"
    | "pagamento"
    | "troco"
    | "dados";
  const [focoAposRecusa, setFocoAposRecusa] = useState<{
    alvo: AlvoDoFocoDaRecusa;
  } | null>(null);
  const levarFocoAoProblema = (alvo: AlvoDoFocoDaRecusa) =>
    setFocoAposRecusa({ alvo });
  useEffect(() => {
    if (!focoAposRecusa || isSubmitting) return;
    setFocoAposRecusa(null);
    // Só resgata o foco PERDIDO (no <body>, ou ainda no Finalizar): quem já
    // foi para outro campo durante a espera fica onde está.
    const ativo = document.activeElement;
    if (
      ativo &&
      ativo !== document.body &&
      ativo.getAttribute("aria-label") !== "Finalizar pedido"
    )
      return;
    const { alvo } = focoAposRecusa;
    // A forma marcada agora (ou, sem nenhuma, a opção que o Tab alcança).
    const formaDePagamento = () =>
      document.querySelector<HTMLElement>(
        '[role="radiogroup"][aria-label="Meio de pagamento"] [role="radio"][aria-checked="true"]',
      ) ??
      document.querySelector<HTMLElement>(
        '[role="radiogroup"][aria-label="Meio de pagamento"] [role="radio"][tabindex="0"]',
      );
    const destino =
      alvo === "recusa"
        ? document.getElementById("checkout-saida-da-recusa")
        : alvo === "valores"
          ? document.getElementById("checkout-valores-do-pedido")
          : alvo === "dados"
            ? document.getElementById("cabecalho-dados-e-entrega")
            : alvo === "troco"
              ? (document.getElementById("checkout-valor-para-troco") ??
                formaDePagamento())
              : formaDePagamento();
    destino?.focus();
  }, [focoAposRecusa, isSubmitting]);
  // A CHAVE DA COMPRA (laudo 31/08, A1 — metade cliente da idempotência do
  // pedido; a metade servidor é a migration 20261038000000). Gera um uuid
  // POR COMPRA — impressão digital de itens+frete+cupom+total+CEP — repete
  // a chave na retentativa (rede caiu DEPOIS do commit: o segundo clique
  // legítimo recebe o pedido que JÁ nasceu, não um gêmeo) e esquece no
  // sucesso. Morando em localStorage, com a conta no nome e 30 min de validade,
  // sobrevive a recarregar a página E a fechar e abrir o app (caça 7, 26/10);
  // impressão nova (compra diferente) gira outra.
  const gerenteDaChaveRef = useRef<{
    conta: string | null;
    gerente: GerenciadorDeChaveDaCompra;
  } | null>(null);
  // Um gerente por CONTA: o registro leva o dono no nome, e quem compra
  // (convidado ou conta) decide de qual registro a chave sai.
  const gerenteDaChaveDe = (conta: string | null) => {
    if (gerenteDaChaveRef.current?.conta !== conta) {
      gerenteDaChaveRef.current = {
        conta,
        gerente: criarGerenciadorDeChave(
          armazenamentoDaChaveDoPedido(),
          undefined,
          { dono: conta },
        ),
      };
    }
    return gerenteDaChaveRef.current.gerente;
  };
  const [reciboPendente, setReciboPendente] = useState<{
    recibo: ReciboDaCompra;
    segundos: number;
  } | null>(null);
  const botaoFinalizarRef = useRef<HTMLButtonElement>(null);
  useVoltarFechaAFolha(
    reciboPendente !== null && cart.length > 0,
    () => setReciboPendente(null),
    true,
  );
  // Sobrevive à recarga: o catálogo pode ter reduzido o carrinho nesse meio-tempo.
  const pedidoCongeladoRef = useRef<PedidoCongelado | null>(pedidoRestaurado);
  const [showSuccess, setShowSuccess] = useState(false);
  const [orderId, setOrderId] = useState("");
  // O prazo NÃO é estado daqui — chega do banco pela resposta da edge
  // function, dentro do PagamentoOnline (ver comentário lá).
  const [aguardandoPagamento, setAguardandoPagamento] = useState(false);
  // Caça "voltar do navegador" (27/11/2026): um envio do cartão espera a
  // resposta do banco, avisado pela tela do cartão (`onCartaoNoAr`). Segura o
  // Voltar e a navegação como o envio do pedido (`isSubmitting`) — sair agora
  // desmontaria a tela do cartão e a resposta seria descartada.
  const [cartaoNoAr, setCartaoNoAr] = useState(false);
  // CHECKOUT-090: estado exclusivo, não booleanos independentes
  // — dois booleanos podem divergir (os dois `true` ao mesmo tempo, ou os
  // dois `false` quando um dos dois status chegou), e essa divergência é
  // exatamente o defeito que esta tarefa existe para impedir. `null` é o
  // QR ainda valendo; os outros são finais, sem caminho de volta a `null`.
  // 'nao-concluido' é a recusa ou o estorno confirmado pelo servidor.
  //
  // 'confirmado' é o `payment_status === 'pago'` de sempre.
  //
  // 'fora-do-prazo' é `payment_status === 'pago_apos_expirar'`. Achado 1 da
  // revisão (16/08/2026): esse status NÃO é pagamento legítimo do ponto de
  // vista do pedido — é o que a varredura do prazo grava quando o
  // pagamento chega DEPOIS da reserva vencer, e nesse caminho o pedido já
  // foi marcado `status='cancelled'` e o estoque já foi devolvido ANTES
  // (supabase/migrations/20260807000000_reserva_com_expiracao.sql:113-116).
  // A spec do webhook confirma que esse status "não toca estoque nem
  // status" (docs/superpowers/specs/2026-08-07-fase-3-webhook-design.md:79)
  // e ninguém automático reativa o pedido: o lojista recebe o push "Pagamento
  // fora do fluxo" e devolve o valor pelo painel. Mostrar "a loja já está
  // preparando seu pedido" aqui seria mentir sobre um pedido cancelado — a
  // tela própria deste estado (PagamentoForaDoPrazoView, abaixo) diz que o
  // dinheiro entrou, que o prazo venceu, que o pedido não vai seguir e que a
  // loja entra em contato para devolver o valor.
  //
  // Confirmado por dois caminhos independentes — o evento de realtime
  // (onRealtimeEvent, acima) e a verificação periódica (useEffect abaixo,
  // rede de segurança contra WebSocket caído). 'pedido-cancelado' conserva
  // a notícia do cancelamento, mesmo se chegar uma confirmação antiga.
  const [statusPagamentoPix, setStatusPagamentoPix] = useState<
    "confirmado" | "fora-do-prazo" | "nao-concluido" | "pedido-cancelado" | null
  >(null);
  const [parcelamentoConfirmado, setParcelamentoConfirmado] =
    useState<ParcelamentoConfirmado>(null);
  // F1 (04/10/2026): o SERVIDOR já gravou este pedido como morto
  // (`expirado`, ou `aguardando` + `cancelled`) — a tela do PIX deixa de
  // mostrar QR e "Copiar código" como válidos (o banco recusaria o código).
  // Guarda o PEDIDO a que pertence (mesmo desenho de
  // `pedidoComCobrancaIncerta`). Só o servidor decide, nunca o relógio do
  // aparelho; e a verificação periódica NÃO para por causa disto: o pagamento
  // que chega depois ainda vira "pago fora do prazo".
  const [pedidoMortoNoServidorId, setPedidoMortoNoServidorId] = useState<
    string | null
  >(null);
  // CHECKOUT-050: falha da criação da cobrança precisa ficar NA TELA — um
  // toast (2500ms, sonner.tsx) some antes do cliente sair de olhar o botão
  // "Pagar", no rodapé, para o topo. `categoria` decide se existe "Tentar de
  // novo" (ver CategoriaErroPagamento em PagamentoOnline.tsx): nunca
  // reclassificada aqui por texto de mensagem, só repassada como o
  // PagamentoOnline mandou.
  //
  // `cartaoEmAnalise` (achado B3, reforçado na rodada 2, 26/09/2026):
  // detectado pelo `sinal` que a tela manda (SinalDeErroPagamento) OU, como
  // reserva, pela MESMA mensagem exata (MENSAGEM_CARTAO_EM_ANALISE_409 ou
  // MENSAGEM_CARTAO_TALVEZ_COBRADO_409) — funciona antes e depois da edge
  // mandar o sinal. Cancelar o pedido ou pagar de novo por PIX enquanto o
  // banco ainda pode ter cobrado o cartão é dinheiro em risco.
  //
  // `semCobranca` (achado B1, rodada 2): só `true` quando o `sinal` diz que
  // NENHUM POST de cartão pode ter chegado à edge (ou que a edge cancela a
  // vaga sozinha ao pedir PIX) — é a ÚNICA situação em que "Pagar com PIX" é
  // seguro na caixa de erro. Falha FECHADA: sem sinal, `semCobranca` fica
  // `false` (nunca inferido do texto — ao contrário do `cartaoEmAnalise`,
  // não há frase curada que garanta "não houve cobrança").
  const [erroPagamento, setErroPagamento] = useState<{
    mensagem: string;
    categoria: CategoriaErroPagamento;
    cartaoEmAnalise: boolean;
    semCobranca: boolean;
    pagamentoPausado?: boolean;
    // Lacuna L1 (02/10/2026): o erro que NASCE de uma leitura do banco (sem
    // toque nenhum do cliente) troca a tela sozinho — ele vai num
    // `role="alert"` para o leitor de tela anunciar a troca. Caça de leitor
    // de tela (27/11/2026): o erro do formulário (PIX/cartão) também troca a
    // tela inteira e passou a ser anunciado.
    anunciar?: boolean;
  } | null>(null);
  // Achado 1 (BLOQUEANTE, rodada 3 da revisão de risco pré-publicação,
  // 26/09/2026): `cartaoEmAnalise` acima é julgado POR ERRO — a sequência que
  // quebra isso: (1) um 502 ambíguo do POST de cartão (o Mercado Pago pode
  // ter aprovado, a resposta se perdeu); (2) o cliente toca "Tentar de novo";
  // (3) a segunda tentativa falha numa validação LOCAL, marcada
  // `semCobranca` corretamente — mas SÓ para ESTE erro; (4) "Pagar com PIX"
  // reaparece, e a edge antiga cria o PIX na vaga vazia: duas cobranças
  // vivas. Este marcador é POR PEDIDO: uma vez `true`, nenhum erro seguinte —
  // nem um `semCobranca` legítimo — desmarca.
  //
  // Achado 6 (menor, rodada 4): este comentário chegou a prometer que o
  // efeito abaixo "reseta num pedido novo" — mas `orderId` só é atribuído
  // UMA vez por pedido nesta função (`grep setOrderId`: uma chamada só), e
  // não há caminho de UI para reaproveitar o MESMO `<CheckoutView>` montado
  // num segundo pedido depois deste marcador travar "Cancelar pedido" (essa
  // é justamente a intenção: sem saída fácil de volta ao formulário). O
  // efeito é escrito por completude/defesa (se algum dia existir um caminho
  // de `orderId` mudar sem desmontar, ele já reseta certo) — mas hoje é
  // MORTO: nenhum teste alcança a transição de `orderId` dentro de UM mount
  // só, e um teste que remova este efeito continua passando (prova: mutação
  // "sem reset" na rodada 4 — os mesmos 10 testes, incluindo o de isolamento
  // entre pedidos, seguem verdes). Mantido mesmo assim (custo zero, nunca
  // erra) — ver `tests/front/checkout-view-cartao-erro-oferece-pix-e-em-
  // analise.test.tsx`, teste "(d)", que prova ISOLAMENTO ENTRE SESSÕES de
  // checkout (dois `<CheckoutView>` distintos), não a transição de `orderId`
  // dentro de um mount só.
  //
  // C6 (P2, 02/10/2026): o efeito de reset por `orderId` deixou de ser morto
  // — e passou a APAGAR a marca. A saída "Pagar com PIX" da verificação, na
  // retomada, marca o pedido e liga `orderId` ("" → pedido) no MESMO toque;
  // o efeito rodava depois e zerava a marca, e "Cancelar pedido" voltava
  // sobre um cartão 3DS que podia estar vivo. Agora a marca guarda O PEDIDO a
  // que pertence (o mesmo desenho de `recusas`, em PagamentoOnline): vale só
  // para ele, e um pedido diferente nasce sem marca sem precisar de efeito.
  const [pedidoComCobrancaIncerta, setPedidoComCobrancaIncerta] = useState<
    string | null
  >(null);
  const pedidoTemCobrancaIncerta =
    orderId !== "" && pedidoComCobrancaIncerta === orderId;
  // ── C6 (P1, achado B1, 02/10/2026): a recusa DEPOIS do 3DS aparece ──────
  // A tentativa de cartão em curso (avisada pela tela do cartão, só com o
  // token de cerca — o `paymentId` da resposta 200) e o número da leitura da
  // vaga em que o aviso chegou. Ref, não estado: só a verificação periódica
  // lê, e o aviso não muda nada na tela.
  const leiturasDaVagaRef = useRef(0);
  const cartaoEmCursoRef = useRef<
    (CartaoEmCurso & { readonly desdeLeitura: number }) | null
  >(null);
  // A leitura da vaga provou que a tentativa terminou sem pagamento — a tela
  // do cartão vira a recusa "não foi concluído" (chave pedido + token de
  // cerca: a marca de uma order nunca encerra outra).
  const [cartaoEncerrado, setCartaoEncerrado] = useState<CartaoEmCurso | null>(
    null,
  );
  // Atalho para uma leitura avulsa do pedido, pelo realtime ou pelo Pix.
  const lerAVagaAgoraRef = useRef<
    | ((pedidoEsperado?: string) => Promise<ResultadoDaLeituraPix> | undefined)
    | null
  >(null);
  const [pedidoComSessaoRecusada, setPedidoComSessaoRecusada] = useState<
    string | null
  >(null);
  // ── Lacuna L1 (02/10/2026): soltura da vaga e DEPOIS o pedido fechado ───
  // A tentativa que a leitura da vaga já encerrou (C6). Depois da recusa, a
  // tela do cartão desarma a tentativa (a etapa "recusado" não está em
  // `ETAPAS_COM_CARTAO_EM_CURSO`), mas a recusa continua na tela com "Tentar
  // outro cartão"/"Pagar com PIX" — se o pedido fechar em seguida, os dois só
  // levariam a 409 terminal (L1b). Este ref deixa a leitura reconhecer que a
  // vaga vazia de um pedido fechado é a MESMA tentativa provada morta. Sai de
  // cena quando a tentativa muda (outro token armado) ou em QUALQUER troca
  // para o PIX (A1.1, revisão do front) — sem isso, com a vaga do PIX solta e
  // o pedido fechado, a tela do PIX ganharia a frase do CARTÃO:
  // - NECESSÁRIA na tela do cartão (`onTrocarParaPix`) e na caixa vermelha:
  //   ali o pedido pode não ter marca de cobrança incerta, e só a limpeza
  //   impede a frase (testes "TROCA PARA O PIX" e "CAMINHO PARA O PIX —
  //   caixa vermelha");
  // - DEFESA EM PROFUNDIDADE na verificação (`pagarComPixDepoisDaVerificacao`)
  //   e na escolha da forma (`escolherFormaDaRetomada`): hoje esses caminhos
  //   só chegam com o pedido JÁ marcado com cobrança incerta, e a guarda da
  //   marca na regra L1 já impede a frase (testes "GUARDA DE REGRESSÃO"). A
  //   limpeza passa a ser necessária se alguém afrouxar essa guarda ou criar
  //   um caminho até a escolha da forma sem marcar o pedido.
  const cartaoEncerradoRef = useRef<CartaoEmCurso | null>(null);
  // Espelho da marca de cobrança incerta (`pedidoComCobrancaIncerta`, acima)
  // para a verificação periódica, que vive fora do render. Pedido com
  // cobrança incerta nunca ganha "não foi concluído" pela leitura da vaga:
  // existe uma tentativa cujo desfecho a tela NÃO conhece.
  //
  // A1.1 (revisão financeira): o espelho é gravado NO MESMO PONTO da marca
  // (`marcarCobrancaIncerta`), não num efeito — o efeito roda um commit
  // depois, e uma leitura que terminasse entre a marca e o commit ainda via
  // o pedido sem marca (prova: teste "JANELA DO COMMIT" em
  // lacuna-l1-soltura-expiracao.test.tsx). O efeito fica só como rede: se
  // algum caminho futuro gravar o estado sem passar por
  // `marcarCobrancaIncerta`, o espelho ainda alcança o estado no commit.
  const pedidoComCobrancaIncertaRef = useRef<string | null>(null);
  const marcarCobrancaIncerta = useCallback((pedido: string) => {
    pedidoComCobrancaIncertaRef.current = pedido;
    setPedidoComCobrancaIncerta(pedido);
  }, []);
  useEffect(() => {
    pedidoComCobrancaIncertaRef.current = pedidoComCobrancaIncerta;
  }, [pedidoComCobrancaIncerta]);
  const registrarCartaoEmCurso = useCallback((cartao: CartaoEmCurso | null) => {
    cartaoEmCursoRef.current = cartao
      ? { ...cartao, desdeLeitura: leiturasDaVagaRef.current }
      : null;
    if (
      cartao &&
      cartaoEncerradoRef.current !== null &&
      (cartaoEncerradoRef.current.orderId !== cartao.orderId ||
        cartaoEncerradoRef.current.paymentId !== cartao.paymentId)
    ) {
      cartaoEncerradoRef.current = null;
    }
    // Higiene: uma tentativa NOVA (outro pedido ou outro token) tira de
    // cena a marca da anterior. A garantia não é esta linha — é o token na
    // comparação da tela do cartão —, mas a marca velha não fica rodando.
    if (cartao) {
      setCartaoEncerrado((atual) =>
        atual !== null &&
        (atual.orderId !== cartao.orderId ||
          atual.paymentId !== cartao.paymentId)
          ? null
          : atual,
      );
    }
  }, []);
  // C5 (front B2, 02/10/2026): o POST de cartão DESTA sessão voltou sem order
  // confirmada (`sem_registro`, `aguardando` sem `paymentId`, 503
  // `indisponivel`) — a tela vira a verificação do C4 a partir dessa
  // resposta, em vez de "em análise pelo banco". Os erros ambíguos do cartão
  // (sinal `cartaoEmAnalise`, ou sem sinal em modo cartão) vão para a MESMA
  // verificação pelo `erroPagamento` — ver `verificacaoNaSessao`, no ramo do
  // pagamento.
  const [cobrancaEmDuvida, setCobrancaEmDuvida] = useState<{
    readonly pontoDePartida: PontoDePartidaDaVerificacao;
  } | null>(null);
  // CHECKOUT-070 (#197): saída para pagamento falho. `isCancelandoPedido`
  // trava o botão contra clique repetido (cancelar duas vezes bateria na
  // guarda de status da RPC, mas evitar a segunda viagem de rede evita até
  // o erro). `erroCancelamento` é o mesmo padrão de `erroPagamento`: banner
  // fixo na tela, não toast — um toast (2500ms) some antes do cliente ler.
  const [isCancelandoPedido, setIsCancelandoPedido] = useState(false);
  const isCancelandoPedidoRef = useRef(false);
  const [erroCancelamento, setErroCancelamento] = useState<string | null>(null);
  // Lote r64-a (acessibilidade): enquanto cancela, o botão fica desabilitado e
  // o navegador larga o foco dele (cai no corpo da página). Quando a tentativa
  // termina com erro, o foco volta ao botão — ou, se a falha trocou o botão por
  // outra saída (guarda do cartão), à última ação da caixa. Só se o foco estava
  // perdido: quem foi para outro lugar enquanto esperava não é puxado de volta.
  const caixaDoErroRef = useRef<HTMLDivElement>(null);
  const botaoCancelarRef = useRef<HTMLButtonElement>(null);
  // Caça de leitor de tela (27/11/2026): o erro do pagamento SUBSTITUI o
  // formulário (ou o "Tentar de novo" que a pessoa acabou de tocar) e o foco
  // caía no corpo da página. O texto do erro (caixa vermelha ou âmbar) vira o
  // alvo. Só se o foco estava perdido: mesma regra do cancelar, abaixo.
  const textoDoErroDoPagamentoRef = useRef<HTMLParagraphElement>(null);
  // Um canal só (lote 486): o erro que RECEBE o foco já é lido por causa do
  // foco; com `role="alert"` no mesmo texto, VoiceOver/NVDA leem duas vezes.
  // O erro que levou o foco perde o alerta; o que chega com o foco em outro
  // lugar vivo fala pelo alerta. Layout effect: o alerta sai antes de o
  // navegador montar a árvore do leitor de tela.
  const [erroQueRecebeuOFoco, setErroQueRecebeuOFoco] =
    useState<typeof erroPagamento>(null);
  useLayoutEffect(() => {
    if (!erroPagamento) return;
    const ativo = document.activeElement;
    if (ativo && ativo !== document.body && document.contains(ativo)) return;
    const texto = textoDoErroDoPagamentoRef.current;
    texto?.focus({ preventScroll: true });
    if (texto && document.activeElement === texto)
      setErroQueRecebeuOFoco(erroPagamento);
  }, [erroPagamento]);
  const erroFalaPeloFoco =
    erroPagamento !== null && erroQueRecebeuOFoco === erroPagamento;
  const devolverFocoDoCancelarRef = useRef(false);
  // Conta cada tentativa: sem rede o erro nasce no mesmo gesto do clique, e
  // limpar e repor a MESMA frase não muda nada na tela — o leitor de tela só fala
  // o que ENTRA nela. A chave refaz o aviso a cada tentativa.
  const [tentativasDeCancelar, setTentativasDeCancelar] = useState(0);
  useEffect(() => {
    if (
      isCancelandoPedido ||
      !erroCancelamento ||
      !devolverFocoDoCancelarRef.current
    )
      return;
    devolverFocoDoCancelarRef.current = false;
    const ativo = document.activeElement;
    const perdeuOFoco =
      !ativo ||
      ativo === document.body ||
      ativo === botaoCancelarRef.current ||
      !document.contains(ativo);
    if (!perdeuOFoco) return;
    const acoes = caixaDoErroRef.current?.querySelectorAll("button") ?? [];
    (botaoCancelarRef.current ?? acoes[acoes.length - 1])?.focus({
      preventScroll: true,
    });
  }, [isCancelandoPedido, erroCancelamento, tentativasDeCancelar]);
  // Achado 1, rodada 6 da revisão de risco pré-publicação (26/09/2026,
  // migration 80 — outra frente): a própria RPC já recusou este pedido com
  // P0001 dizendo que o cartão pode estar em confirmação — isso É a prova de
  // que "Cancelar pedido" bateria na mesma recusa de novo. DIFERENTE de
  // `pedidoTemCobrancaIncerta` (acima): aquele também esconde "Pagar com
  // PIX", que o servidor ACEITA mesmo com essa guarda ligada (o caso da URL
  // de desafio 3DS inválida, achado 3 opcional da rodada 5). Este marcador
  // só esconde o botão de cancelar — nada mais. Sem `useEffect` de reset por
  // `orderId`: mesmo raciocínio já registrado no comentário de
  // `pedidoTemCobrancaIncerta` (a mutação da rodada 4 provou que esse
  // caminho nunca é alcançado nesta função) — `useState(false)` já nasce
  // limpo a cada mount/pedido novo, sem precisar de um efeito para provar o
  // óbvio uma segunda vez.
  const [
    cancelamentoBloqueadoPelaGuardaDoCartao,
    setCancelamentoBloqueadoPelaGuardaDoCartao,
  ] = useState(false);
  // Valor relido do pedido gravado: limpar o carrinho não altera o total que
  // o cabeçalho mostra e que o Brick recebe.
  const [valorDoPedido, setValorDoPedido] = useState(0);
  const [valorFinalDiferenteDoCarrinho, setValorFinalDiferenteDoCarrinho] =
    useState(false);
  // Só para MOSTRAR "O valor mudou de A para B": o total que o carrinho exibia
  // no instante do envio (`pedido.valor`). Nenhum cálculo lê isto.
  const [valorDoCarrinhoAntes, setValorDoCarrinhoAntes] = useState<
    number | null
  >(null);
  // Limpar a compra derruba a opção de frete. A confirmação usa a compra
  // congelada no envio e só mostra a previsão para o pedido correspondente.
  const [resumoDoPedido, setResumoDoPedido] = useState<{
    id: string;
    paymentMethod: string | null;
    ehRetirada: boolean;
    discount: number | undefined;
    previsaoDeEntrega: string | undefined;
  } | null>(null);
  const previsaoDeEntrega =
    resumoDoPedido?.id === orderId
      ? resumoDoPedido.previsaoDeEntrega
      : undefined;
  // Mesmo motivo: o submétodo (PIX ou cartão) do pedido que JÁ nasceu. Sem
  // o congelamento, um efeito que mexe em `paymentMethod` depois do submit
  // (a sessão que cai rebaixa "online" para "pix") trocaria a tela do
  // cartão por uma cobrança PIX criada sozinha.
  const [metodoDoPedido, setMetodoDoPedido] = useState<MetodoOnline>("pix");
  // Recarga (04/10/2026): o pedido que veio do registro da aba e que a
  // leitura provou não ser deste cliente, não existir ou não ser de pagamento
  // online sai de cena CALADO — daqui em diante o checkout é o de sempre, e
  // nenhum caminho que lê `retomarPedidoId` (a verificação, a escolha da
  // forma, o "Pagar com PIX" da verificação) enxerga o id descartado.
  const [retomadaDescartada, setRetomadaDescartada] = useState<string | null>(
    null,
  );
  const retomarPedidoId =
    retomarPedidoIdRecebido !== undefined &&
    retomarPedidoIdRecebido !== retomadaDescartada
      ? retomarPedidoIdRecebido
      : undefined;
  // O dono que a leitura da recarga confere (e de quem é o registro da aba).
  const idDoUsuarioDaRetomada = user?.id;
  // Recarga: pago entre a saída e a volta — a tela de confirmado, nada monta.
  // Carrega o PEDIDO, o USUÁRIO e o VALOR a que pertence (o mesmo invariante
  // de `falhaDaRetomada`): só vale enquanto a retomada e o usuário forem
  // esses — outra retomada (ou outra conta) na mesma instância nunca herda a
  // confirmação, nem o valor, de um pedido anterior.
  //
  // `foraDoPrazo` (r55-d): o pagamento chegou DEPOIS de a reserva vencer
  // (`pago_apos_expirar`) — a mesma identidade, outra tela (PagamentoForaDoPrazoView,
  // "a loja vai devolver"), nunca o texto genérico de "não está aguardando".
  const [confirmacaoDaRecarga, setConfirmacaoDaRecarga] = useState<{
    readonly pedidoId: string;
    readonly userId: string;
    readonly valor: number;
    readonly tipo: "confirmado" | "fora-do-prazo" | "pedido-cancelado";
    readonly parcelamento: ParcelamentoConfirmado;
  } | null>(null);
  // Recarga sobre pedido expirado (ou cancelado aguardando) de pagamento online:
  // mantém o acompanhamento ligado para pegar `pago_apos_expirar` sem montar
  // `<PagamentoOnline>` (evitando POST à edge em pedido já encerrado).
  const [pedidoMortoNaRecarga, setPedidoMortoNaRecarga] = useState<{
    readonly pedidoId: string;
    readonly eraPix: boolean;
  } | null>(null);
  const retomadaJaPaga =
    confirmacaoDaRecarga !== null &&
    retomarPedidoId !== undefined &&
    confirmacaoDaRecarga.pedidoId === retomarPedidoId &&
    idDoUsuarioDaRetomada !== undefined &&
    confirmacaoDaRecarga.userId === idDoUsuarioDaRetomada;
  // F4: `"falhou"` mostra a mensagem; `"relendo"` é o intervalo entre o toque
  // em "Tentar de novo" e a resposta (a mensagem fica, sem o botão, em vez de
  // piscar o checkout vazio). `tentativaDaRetomada` refaz a leitura.
  //
  // R3 (revisão): o estado carrega o PEDIDO a que pertence (mesmo desenho de
  // `pedidoComCobrancaIncerta`) — se `retomarPedidoId` mudar, o aviso do
  // pedido A não fica por cima da leitura do B, sem precisar de efeito.
  const [falhaDaRetomada, setFalhaDaRetomada] = useState<{
    readonly pedido: string;
    readonly estado: "falhou" | "relendo";
  } | null>(null);
  const retomadaFalhouNaLeitura =
    falhaDaRetomada !== null && falhaDaRetomada.pedido === retomarPedidoId
      ? falhaDaRetomada.estado
      : null;
  const [tentativaDaRetomada, setTentativaDaRetomada] = useState(0);
  // Janela da PRIMEIRA leitura do pedido retomado (16/10/2026). A leitura leva
  // até `TEMPO_LIMITE_DA_LEITURA_DA_RETOMADA_MS`, e enquanto ela está em voo
  // NENHUM dos estados de retomada abaixo está ligado — a tela era o
  // formulário de pedido NOVO com o carrinho cheio, e um toque em "Finalizar"
  // criava um SEGUNDO pedido (estoque reservado de novo, cobrança duplicável).
  // UM estado explícito diz quando a janela fecha: o pedido cuja primeira
  // leitura já teve QUALQUER desfecho (resposta, falha, estouro do tempo,
  // pedido descartado). O pedido vem junto (mesmo desenho de
  // `falhaDaRetomada`): outro `retomarPedidoId` na mesma instância reabre a
  // janela só para ele. Nunca volta a `false` para o mesmo pedido — o "Tentar
  // de novo" já tem a tela dele (`retomadaFalhouNaLeitura`).
  const [
    pedidoComPrimeiraLeituraConcluida,
    setPedidoComPrimeiraLeituraConcluida,
  ] = useState<string | null>(null);
  const leituraDaRetomadaPendente =
    retomarPedidoId !== undefined &&
    pedidoComPrimeiraLeituraConcluida !== retomarPedidoId;
  // ── Frente 10 (missão de pagamentos, 29/09/2026): RETOMADA ──────────────
  // O cliente que sai do checkout antes de pagar voltava pelo card do pedido
  // (OrderDetailsView → "Retomar pagamento") e caía num checkout de CARRINHO
  // (vazio — o pedido já nasceu). Com `retomarPedidoId`, este componente
  // nasce DIRETO na tela de pagamento do pedido existente: `orderId` +
  // `aguardandoPagamento` ligam o early-return de sempre (`Finalize o
  // pagamento`), e o PagamentoOnline chama a MESMA edge — o servidor é quem
  // decide o que é seguro: reconsulta e devolve o MESMO QR se a cobrança
  // vive, cria outra com chave de tentativa nova se a anterior morreu, e
  // 409 terminal se o pedido não é mais cobrável (a tela já trata o
  // terminal). Nunca cobrança duplicada, nunca pedido perdido.
  //
  // F4 (04/10/2026): a leitura que NÃO volta — erro, estouro de tempo ou
  // pedido que não aparece (não existe, ou a RLS não deixa ler) — antes caía
  // calada num checkout de carrinho vazio. Agora vira `retomadaFalhouNaLeitura`
  // (mensagem com "Tentar de novo" e "Ver meus pedidos", mais abaixo). Nada
  // monta nem cobra sem a leitura: tudo o que liga o pagamento continua
  // DEPOIS de `data` chegar. Uma leitura por toque, sem repetição automática.
  useEffect(() => {
    if (!retomarPedidoId) return;
    const pedidoRetomado = retomarPedidoId;
    let vivo = true;
    // Só a PRIMEIRA saída vale: o estouro e a resposta correm lado a lado, e
    // a resposta que chega depois do aviso não liga cobrança por baixo da
    // mensagem (o cliente decide no "Tentar de novo").
    let respondeu = false;
    // Toda saída da primeira leitura (e só ela) fecha a janela em que a tela
    // não sabe ainda o que o pedido é (`leituraDaRetomadaPendente`).
    const fecharAJanela = () =>
      setPedidoComPrimeiraLeituraConcluida(pedidoRetomado);
    const relogio = setTimeout(
      () => falhar(),
      TEMPO_LIMITE_DA_LEITURA_DA_RETOMADA_MS,
    );
    const falhar = () => {
      if (!vivo || respondeu) return;
      respondeu = true;
      clearTimeout(relogio);
      setFalhaDaRetomada({ pedido: pedidoRetomado, estado: "falhou" });
      fecharAJanela();
    };
    // P1 da revisão da PR #711 (29/09/2026): NADA liga antes da leitura do
    // método REAL do pedido. `metodoDoPedido` nasce "pix"; se
    // orderId/aguardandoPagamento ligassem aqui, um pedido de CARTÃO em
    // desafio 3DS montaria o PagamentoComPix — cujo efeito de MONTAGEM
    // dispara `criarPagamento` PIX — e a edge leria como troca de método,
    // cancelando a order de cartão no Mercado Pago. Valor, método, orderId
    // e aguardandoPagamento ligam JUNTOS, DEPOIS da leitura; leitura sem
    // resposta não liga nada (a retomada fica parada, nada monta, nada
    // dispara).
    supabase
      .from("marketplace_orders")
      .select(
        "total, metodo_online, gateway_payment_id, payment_status, status, user_id, parcelas, expires_at",
      )
      .eq("id", retomarPedidoId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!vivo || respondeu) return;
        // Recarga: o id veio do registro da aba, não de um toque — o que não
        // é pedido de pagamento online DESTE cliente sai de cena calado
        // (`retomadaDescartada`), e o checkout segue o fluxo de sempre. Erro
        // de leitura NÃO é descarte: o aviso com "Tentar de novo" de sempre.
        const descartarCalado = () => {
          respondeu = true;
          clearTimeout(relogio);
          setFalhaDaRetomada(null);
          setRetomadaDescartada(pedidoRetomado);
          fecharAJanela();
        };
        if (retomadaDaRecarga && !error && !data) {
          descartarCalado();
          return;
        }
        if (error || !data) {
          falhar();
          return;
        }
        const linhaRetomada = data as {
          user_id?: unknown;
          payment_status?: unknown;
          status?: unknown;
        };
        const dono =
          typeof linhaRetomada.user_id === "string"
            ? linhaRetomada.user_id
            : null;
        const pagamento = linhaRetomada.payment_status;
        const situacao = linhaRetomada.status;
        // O dono é conferido na LINHA, não só pela RLS: a política de leitura
        // deixa o admin ver pedido alheio. Sem sessão, sem dono. Pedido de
        // entrega tem `payment_status` NULL (ou `recebido_na_entrega`) — nunca
        // passou por pagamento online.
        const ehDoProprioDono =
          dono !== null &&
          idDoUsuarioDaRetomada !== undefined &&
          dono === idDoUsuarioDaRetomada;
        const ehPagamentoOnline =
          typeof pagamento === "string" && pagamento !== "recebido_na_entrega";
        if (retomadaDaRecarga && (!ehDoProprioDono || !ehPagamentoOnline)) {
          descartarCalado();
          return;
        }
        // Em qualquer retomada do próprio dono (não só na recarga): pedido já
        // pago, pago fora do prazo ou cancelado com pagamento recebido abre a
        // tela específica dele — nunca o texto genérico de "não está
        // aguardando" (que induziria a pagar de novo) e nunca dados de outra
        // conta.
        if (dono !== null && dono === idDoUsuarioDaRetomada) {
          const tipoDeDesfechoPago =
            pagamento === "pago" && situacao === "cancelled"
              ? ("pedido-cancelado" as const)
              : pagamento === "pago"
                ? ("confirmado" as const)
                : pagamento === "pago_apos_expirar"
                  ? ("fora-do-prazo" as const)
                  : null;
          if (tipoDeDesfechoPago !== null) {
            respondeu = true;
            clearTimeout(relogio);
            setFalhaDaRetomada(null);
            setConfirmacaoDaRecarga({
              pedidoId: pedidoRetomado,
              userId: dono,
              valor: Number((data as { total: unknown }).total ?? 0),
              tipo: tipoDeDesfechoPago,
              parcelamento: parcelamentoDoCreditoPago(data),
            });
            fecharAJanela();
            return;
          }
        }
        // Recarga sobre pedido expirado (ou cancelado aguardando) de pagamento
        // online do próprio dono: mantém o acompanhamento (polling + tempo
        // real) ligado para pegar `pago_apos_expirar`, como já acontece sem
        // recarga, sem montar PagamentoOnline nem gerar nova cobrança.
        if (
          retomadaDaRecarga &&
          (pagamento === "expirado" ||
            (pagamento === "aguardando" && situacao === "cancelled"))
        ) {
          const metodoDaRecarga = (data as { metodo_online?: unknown })
            .metodo_online;
          respondeu = true;
          clearTimeout(relogio);
          setFalhaDaRetomada(null);
          fecharAJanela();
          setValorDoPedido(Number((data as { total: unknown }).total ?? 0));
          setMetodoDoPedido(
            metodoDaRecarga === "credito" || metodoDaRecarga === "debito"
              ? "cartao"
              : "pix",
          );
          setPedidoMortoNoServidorId(pedidoRetomado);
          setPedidoMortoNaRecarga({
            pedidoId: pedidoRetomado,
            eraPix: metodoDaRecarga === "pix",
          });
          setOrderId(pedidoRetomado);
          setAguardandoPagamento(true);
          return;
        }
        respondeu = true;
        clearTimeout(relogio);
        setFalhaDaRetomada(null);
        fecharAJanela();
        // SENTINELA (P1 + ordem do dono, 29/09/2026): vaga
        // "verificando:..." é um CARTÃO ambíguo aguardando reconciliação
        // no servidor (metodo_online costuma vir null nesse estado, mas o
        // gate depende SÓ do gateway_payment_id — bloqueia também método
        // preenchido com sentinela na vaga, estado igualmente ambíguo; PIX
        // legítimo nunca carrega sentinela). Montar pagamento aqui
        // dispararia criar-pagamento PIX que a edge leria como troca de
        // método — cancelando cobrança de cartão que pode estar viva.
        // Nada monta enquanto a dúvida durar. C4 (M1, 02/10/2026): no lugar
        // da tela parada (que prometia "daqui a alguns minutos" sem nada
        // resolver o sentinela), a `VerificacaoDoPagamento` pede à edge a
        // CONSULTA sem cobrança e mostra o que ela responde; se a vaga
        // deixar de estar em dúvida, `liberarRetomadaDepoisDaVerificacao`
        // leva à escolha da forma.
        const gateway = (data as { gateway_payment_id?: unknown })
          .gateway_payment_id;
        if (typeof gateway === "string" && gateway.startsWith("verificando:")) {
          setValorDoPedido(Number((data as { total: unknown }).total ?? 0));
          setRetomadaBloqueadaPorSentinela(true);
          return;
        }
        const {
          status,
          payment_status: statusPagamento,
          expires_at: expiraEm,
        } = data as {
          status?: unknown;
          payment_status?: unknown;
          expires_at?: unknown;
        };
        const metodo = (data as { metodo_online?: unknown }).metodo_online;
        // Lacuna L2 (02/10/2026): reload no meio do 3DS (ou do "em análise")
        // com o id REAL da order de cartão na vaga. Antes, a retomada abria o
        // FORMULÁRIO do cartão: o desafio só voltava se o cliente digitasse o
        // cartão de novo (token novo; o servidor, ramo d, devolvia o MESMO
        // desafio), o formulário não tinha saída para o PIX, e depois de
        // `expires_at` o POST batia no 409 terminal de `podeCobrar` — o 3DS
        // que o banco ainda podia aprovar (a 20261186 segura o pedido por até
        // 24 h) nunca mais aparecia. Agora vai para a MESMA verificação do
        // sentinela: UMA consulta `verificar` (só GET no MP; nunca POST de
        // cobrança), com a cadência do C4, o desafio com "Pagar com PIX" antes
        // do prazo (C6), "em análise" só com order, e a escolha da forma
        // quando a consulta prova a vaga morta/livre.
        //
        // Só `aguardando` + status cobrável (o domínio de
        // `motivoParaNaoVerificar` — fica antes do corte por `expires_at` de
        // `podeRetomarPagamento` porque o `verificar` vale por até 24 h após
        // o prazo). Vaga VAZIA continua abrindo o formulário.
        //
        // PORTÃO DE PUBLICAÇÃO: só em loja cujo `criar-pagamento` já aceita
        // `verificar` (C2 no ar, medido loja a loja). Sem o C2 a consulta volta
        // 400 e a tela fica em "indisponível" — perde a saída de hoje
        // (redigitar o cartão), sem risco de dinheiro.
        if (
          (metodo === "credito" || metodo === "debito") &&
          typeof gateway === "string" &&
          gateway !== "" &&
          statusPagamento === "aguardando" &&
          typeof status === "string" &&
          statusPodeRetomarPagamento(status)
        ) {
          setValorDoPedido(Number((data as { total: unknown }).total ?? 0));
          setRetomadaBloqueadaPorSentinela(true);
          return;
        }
        // Pedido que já não espera pagamento (pago, cancelado, expirado,
        // estornado ou adiantado com prazo vencido — a lista de pedidos pode
        // estar desatualizada): usa a mesma regra única `podeRetomarPagamento`;
        // nada monta, nada chama a edge. Só valores CONHECIDOS bloqueiam;
        // campo ausente (undefined) segue para a edge, que recusa o que não é
        // cobrável.
        const statusConhecido = typeof status === "string" ? status : "pending";
        const pagamentoConhecido: PaymentStatus | null =
          statusPagamento === undefined
            ? "aguardando"
            : typeof statusPagamento === "string"
              ? (statusPagamento as PaymentStatus)
              : null;
        if (
          !podeRetomarPagamento({
            status: statusConhecido,
            paymentStatus: pagamentoConhecido,
            logado: true,
            expiraEm: typeof expiraEm === "string" ? expiraEm : null,
          })
        ) {
          setRetomadaSemPagamentoPendente(true);
          return;
        }
        setValorDoPedido(Number((data as { total: unknown }).total ?? 0));
        if (metodo === "credito" || metodo === "debito") {
          setMetodoDoPedido("cartao");
        } else if (metodo !== "pix") {
          // Bug do teste real da 1.5.14 (02/10/2026): `metodo_online` só é
          // gravado junto da cobrança, então pedido de cartão cujo formulário
          // não enviou nada chega aqui com NULL. Assumir "pix" montava o
          // PagamentoComPix, que CRIA a cobrança PIX na montagem — o cliente
          // que escolheu cartão caía no QR Code. Forma desconhecida não
          // monta nada: o cliente escolhe (tela abaixo), e só o toque dele
          // liga o pagamento.
          setRetomadaEscolhendoForma(true);
          return;
        }
        setOrderId(retomarPedidoId);
        setAguardandoPagamento(true);
      }, falhar);
    return () => {
      vivo = false;
      clearTimeout(relogio);
    };
  }, [
    retomarPedidoId,
    tentativaDaRetomada,
    retomadaDaRecarga,
    idDoUsuarioDaRetomada,
  ]);
  // Valor e método vêm do PEDIDO (o carrinho já foi limpo): o valor aqui é
  // COSMÉTICO (quem decide o valor cobrado é a edge, `pedido.total`); o
  // método retoma o da última tentativa quando legível. O gateway_payment_id
  // entra para reconhecer o SENTINELA de cartão (gate no efeito acima).
  // Lacuna L2: o nome ficou do C4, mas o estado liga a VERIFICAÇÃO da
  // retomada nos dois casos — sentinela, ou id real de cartão em
  // `aguardando`/`pending`.
  const [retomadaBloqueadaPorSentinela, setRetomadaBloqueadaPorSentinela] =
    useState(false);
  const [retomadaSemPagamentoPendente, setRetomadaSemPagamentoPendente] =
    useState(false);
  const [retomadaEscolhendoForma, setRetomadaEscolhendoForma] = useState(false);
  // Pedido sob acompanhamento ativo (polling + tempo real): cobre tanto a tela
  // de pagamento quanto a escolha da forma (`retomadaEscolhendoForma`), para
  // que um desfecho final substitua a tela imediatamente em qualquer um deles.
  const pedidoAcompanhado =
    aguardandoPagamento && orderId !== ""
      ? orderId
      : retomadaEscolhendoForma && retomarPedidoId
        ? retomarPedidoId
        : "";
  // C4 (M1): a consulta do cartão em dúvida provou que a vaga não está mais
  // em dúvida (vazia, cartão morto, ou PIX). A retomada vai para a ESCOLHA da
  // forma — nunca monta pagamento sozinha (nenhuma cobrança sem toque); o
  // cartão morto ganha o aviso dele em cima das formas. "Não foi concluído",
  // nunca "não foi aprovado": o `recusado` da consulta inclui o desafio 3DS
  // que só EXPIROU (canceled/expired), e a tela não distingue os dois
  // (veredito A2, item 4).
  //
  // C5: a MESMA saída para a verificação aberta dentro da sessão (POST de
  // cartão em dúvida) — a dúvida e o erro dela saem de cena, e o cliente
  // escolhe a forma: nada cobra sozinho (o PIX nasceria ao montar).
  const [avisoDaRetomada, setAvisoDaRetomada] = useState<string | null>(null);
  const liberarRetomadaDepoisDaVerificacao = useCallback(
    (verificacao: DesfechoQueLiberaARetomada) => {
      setAvisoDaRetomada(
        verificacao === "recusado"
          ? "O pagamento com cartão não foi concluído."
          : erroPagamento
            ? "O pagamento com cartão não passou desta vez. Nenhum valor foi cobrado. Tente de novo em alguns instantes ou pague com PIX."
            : null,
      );
      setRetomadaBloqueadaPorSentinela(false);
      setCobrancaEmDuvida(null);
      setErroPagamento(null);
      setErroCancelamento(null);
      setRetomadaEscolhendoForma(true);
    },
    [erroPagamento],
  );
  // C6 (P2, 02/10/2026): "Pagar com PIX" da verificação com o 3DS de order
  // CONFIRMADA (`paymentId` do GET) — a mesma troca da tela do cartão da
  // sessão, com o cartão VIVO no toque: a marca de cobrança incerta é do
  // PEDIDO (nunca "Cancelar pedido" enquanto o servidor não provar o fim do
  // cartão). Só o toque liga o PIX: o PagamentoComPix faz o POST ao montar,
  // e o servidor (ramo f) cancela o 3DS no MP antes de criar o PIX, ou
  // responde 409 `cartaoEmAnalise` (caixa âmbar, "Tentar de novo" por toque).
  const pagarComPixDepoisDaVerificacao = () => {
    const pedido = retomarPedidoId ?? orderId;
    if (!pedido) return;
    marcarCobrancaIncerta(pedido);
    // A1.1: a tela agora é do PIX — a recusa do cartão sai de cena.
    cartaoEncerradoRef.current = null;
    setAvisoDaRetomada(null);
    setRetomadaBloqueadaPorSentinela(false);
    setCobrancaEmDuvida(null);
    setErroPagamento(null);
    setErroCancelamento(null);
    setMetodoDoPedido("pix");
    setOrderId(pedido);
    setAguardandoPagamento(true);
  };
  // A escolha do cliente na retomada de forma desconhecida liga o pagamento
  // do pedido retomado — o mesmo trio que o efeito de leitura liga quando a
  // forma é conhecida.
  // C5: na sessão (verificação depois de um POST em dúvida) o pedido é o
  // `orderId` que já está ligado.
  const escolherFormaDaRetomada = (metodo: MetodoOnline) => {
    const pedidoDaEscolha = retomarPedidoId ?? orderId;
    if (!pedidoDaEscolha) return;
    // A1.1: escolher o PIX tira a recusa do cartão de cena.
    if (metodo === "pix") cartaoEncerradoRef.current = null;
    setMetodoDoPedido(metodo);
    setRetomadaEscolhendoForma(false);
    setOrderId(pedidoDaEscolha);
    setAguardandoPagamento(true);
  };
  // Recarga (04/10/2026): o registro da aba (SÓ o id do pedido — ver
  // pedido-pendente-do-checkout.ts) acompanha o pedido que ESTA tela está
  // pagando ou retomando, para a recarga voltar a ele. Some quando o pedido
  // sai de pendente (pago, morto no servidor, não aguarda mais — o pago FORA
  // DO PRAZO é a exceção, abaixo) e quando não há pedido em pagamento na
  // tela (checkout de carrinho, pedido descartado). A recusa do cartão NÃO tira o pedido de pendente: ele
  // continua retomável (a mesma regra do "Retomar pagamento" do card).
  // Nada é limpo ao desmontar de propósito: a recarga não desmonta, e a
  // saída do checkout é limpa pelo App (handleNavigate).
  const pedidoEmPagamentoNaTela =
    aguardandoPagamento && orderId !== "" ? orderId : (retomarPedidoId ?? null);
  // EXCEÇÃO — o pagamento recebido FORA DO PRAZO (`pago_apos_expirar`): o
  // dinheiro entrou, o pedido está sem desfecho (a loja decide) e é a recarga
  // que precisa voltar ao aviso. Com o registro apagado, o F5 caía em "Seu
  // carrinho está vazio" (o recibo exclui esta tela de propósito: o pedido pode
  // estar cancelado, e "pedido recebido" seria promessa). Por isso este estado
  // MANTÉM (ou devolve, se o vencimento já o tinha apagado) o registro: a
  // leitura da retomada confere o dono e o estado no servidor e mostra o aviso;
  // se a loja reativar o pedido, a mesma leitura vê `pago` e limpa. Sai com a
  // saída do checkout (App) e com o logout, como todo registro.
  const pagoForaDoPrazoNaTela =
    statusPagamentoPix === "fora-do-prazo" ||
    (retomadaJaPaga && confirmacaoDaRecarga?.tipo === "fora-do-prazo");
  const pedidoSaiuDePendente =
    !pagoForaDoPrazoNaTela &&
    (statusPagamentoPix !== null ||
      (pedidoEmPagamentoNaTela !== null &&
        pedidoMortoNoServidorId === pedidoEmPagamentoNaTela) ||
      retomadaSemPagamentoPendente ||
      retomadaJaPaga);
  const pedidoParaARecarga = pedidoSaiuDePendente
    ? null
    : pedidoEmPagamentoNaTela;
  // O registro só se apaga por uma DECISÃO: o pedido que esta instância
  // acompanhava saiu de cena (pago, morto, descartado pela leitura, pagamento
  // cancelado na tela). "Nenhum pedido na tela" SEM nunca ter acompanhado um
  // NÃO é decisão: com a rede lenta este checkout monta antes de a sessão
  // chegar (sem usuário, sem pedido), e apagar aqui desfazia a recarga — o
  // registro do usuário que acabou de chegar sumia sem ninguém tê-lo lido.
  const pedidoQueEstaTelaAcompanhouRef = useRef<string | null>(null);
  useEffect(() => {
    if (!idDoUsuarioDaRetomada) return;
    if (pedidoParaARecarga) {
      guardarPedidoPendenteDoCheckout(
        idDoUsuarioDaRetomada,
        pedidoParaARecarga,
      );
      pedidoQueEstaTelaAcompanhouRef.current = pedidoParaARecarga;
    } else if (pedidoQueEstaTelaAcompanhouRef.current !== null) {
      esquecerPedidoPendenteDoCheckout(idDoUsuarioDaRetomada);
      pedidoQueEstaTelaAcompanhouRef.current = null;
    }
  }, [idDoUsuarioDaRetomada, pedidoParaARecarga]);
  // Se a confirmação chegou antes do cancelamento, ela já pode ter deixado
  // um recibo. Apaga só o deste pedido e desta conta, sem consultar de novo.
  useEffect(() => {
    const pedidoCanceladoAposPagamento =
      statusPagamentoPix === "pedido-cancelado"
        ? pedidoAcompanhado
        : retomadaJaPaga && confirmacaoDaRecarga?.tipo === "pedido-cancelado"
          ? confirmacaoDaRecarga.pedidoId
          : "";
    if (
      pedidoCanceladoAposPagamento &&
      idDoUsuarioDaRetomada &&
      lerReciboDoCheckout(idDoUsuarioDaRetomada) ===
        pedidoCanceladoAposPagamento
    ) {
      esquecerReciboDoCheckout();
    }
  }, [
    statusPagamentoPix,
    pedidoAcompanhado,
    retomadaJaPaga,
    confirmacaoDaRecarga,
    idDoUsuarioDaRetomada,
  ]);
  // Mesmo motivo do valorDoPedido: onClearCart() zera `cart` duas linhas
  // abaixo, e cancelar o pagamento precisa devolver estes itens depois. Um
  // ref (não estado) porque nada aqui precisa re-renderizar a tela.
  const itensDoPedidoParaRestaurarRef = useRef<CartItem[]>([]);
  // Código e dono do cupom enviado no pedido: devolvidos ao rascunho quando a
  // cliente volta ao carrinho depois de cancelar ou de o pagamento falhar.
  const cupomDoPedidoParaRestaurarRef = useRef<{
    readonly codigo: string;
    readonly conta: string | null;
  } | null>(null);
  const [cupomGuardado, setAppliedCoupon] = useState<{
    code: string;
    discount: number;
    /**
     * DONO do cupom na tela (id da conta; null = convidado), gravado na hora
     * do Aplicar/restauração/revalidação. O rascunho carimba ESTE dono —
     * nunca a conta de agora: no commit em que a conta troca, o cupom velho
     * ainda está no estado, e carimbá-lo com a conta nova o faria reaparecer
     * na tela dela.
     */
    conta: string | null;
  } | null>(null);
  // Frente B: o código em validação agora (toque em "Aplicar") — mostra
  // "Aplicando…" e trava o toque duplo. A TRAVA de verdade é o ref (síncrono:
  // dois toques no mesmo instante enxergam o mesmo estado velho); o estado
  // só desenha.
  const [aplicandoCupom, setAplicandoCupom] = useState<string | null>(null);
  const aplicacaoDoCupomEmVooRef = useRef<object | null>(null);
  // O par (código, subtotal, conta) que o toque em "Aplicar" — ou a última
  // revalidação — ACABOU de conferir: o efeito de revalidação não repete a
  // mesma consulta (antes cada toque validava duas vezes). Qualquer mudança
  // no trio, ou tirar o cupom, volta a conferir.
  const cupomConferidoRef = useRef<{
    code: string;
    subtotal: number;
    conta: string | null;
  } | null>(null);
  const ultimaConferenciaDoCupomRef = useRef(0);
  // A conta de AGORA (id; null = convidado ou autenticação ainda sem usuário),
  // espelhada em ref para a resposta que chega tarde saber se a conta mudou.
  const contaDoCheckout = user?.id ?? null;
  const contaRef = useRef<string | null>(contaDoCheckout);
  useEffect(() => {
    if (contaRef.current === contaDoCheckout) return;
    contaRef.current = contaDoCheckout;
    // A validação em voo era de OUTRA conta: a resposta dela será descartada,
    // e a conta nova não fica presa atrás dela.
    aplicacaoDoCupomEmVooRef.current = null;
    setAplicandoCupom(null);
  }, [contaDoCheckout]);
  // CUPONS DESLIGADOS (issue #645, decisão do dono 08/10/2026): com a chave
  // `enable_coupons` em FALSO nenhum desconto de cupom entra no pedido — nem o
  // de quem aplicou antes de a lojista desligar, nem o que o rascunho da
  // sessão repõe antes de a config chegar. Só `=== false` conta (o
  // StoreContext já trata NULL como ligado). `appliedCoupon` é o cupom que
  // VALE: todo consumidor abaixo (desconto, total, código enviado ao pedido,
  // rascunho, painel do resumo) lê esta visão e enxerga null na hora, sem
  // esperar o efeito que limpa o estado guardado e avisa a pessoa.
  const cuponsDesligados = config.enableCoupons === false;
  const appliedCoupon = cuponsDesligados ? null : cupomGuardado;
  // O código do cupom que a loja tirou do pedido (aviso fixo na tela: toast
  // some antes de a pessoa ler e o campo de cupom nem está visível).
  const [cupomTiradoPelaLoja, setCupomTiradoPelaLoja] = useState<string | null>(
    null,
  );
  const [couponError, setCouponError] = useState<string>("");
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const hasPushedAddressModalState = useRef(false);
  // Identidade da janela do endereço que está aberta AGORA (r57-c): um objeto
  // novo a cada abertura e `null` com ela fechada. `handleNewAddressSubmit`
  // guarda a identidade no toque em Salvar e a confere quando a rede responde:
  // o state da closure é velho nessa hora, e um booleano não distinguiria "a
  // mesma janela" de "outra, aberta depois do Voltar".
  const janelaDoEnderecoRef = useRef<object | null>(null);
  // Painel de resumo do pedido (aberto ao tocar no bloco do total, na barra
  // fixa do rodapé) — mesmo padrão do modal de endereço logo abaixo: um
  // estado de UI simples e um `history.pushState` próprio, para o voltar do
  // Android fechar o painel em vez de sair da tela de checkout.
  const [isSummaryPanelOpen, setIsSummaryPanelOpen] = useState(false);
  const hasPushedSummaryPanelState = useRef(false);
  const hasPushedEnvioState = useRef(false);

  // A COTAÇÃO DE FRETE VALE PARA UM DESTINO (laudo 31/08, item E —
  // reconciliação de CEP): o frete é cotado no CARRINHO (campo de CEP
  // próprio da ShippingCalculator) e a entrega é endereçada AQUI — campos
  // diferentes, e nada os amarrava: cotava no CEP A, entregava no B e
  // pagava o frete de A. A metade SERVIDOR da cura (20261039000000) recusa
  // o pedido divergente; aqui o cliente nem chega lá — mudou o destino,
  // a opção cai e o carrinho volta a "A calcular" para re-cotar no CEP
  // certo. Cotação ausente não decide (frete grátis/taxa fixa sem
  // cotação): o portão do SERVIDOR é quem policia esses caminhos.
  const cepDigitadoNoFormulario = form.watch("cep");
  // Destino efetivo derivado EM RENDER (não espera efeito): o endereço
  // escolhido ou, na falta, o principal/primeiro do cadastro — o mesmo que
  // o auto-select grava no CartContext para o carrinho seguir.
  const enderecoEfetivo = user
    ? enderecoDeEntregaEfetivo(
        addresses,
        selectedAddressId,
        enderecoEscolhidoPelaCliente,
      )
    : undefined;
  const enderecoVivoRef = useRef(enderecoEfetivo);
  enderecoVivoRef.current = enderecoEfetivo;
  // Conta sem endereço salvo (lista CONFIRMADA vazia): o CEP digitado, como o
  // da visitante. Com endereço, o CEP dele continua sendo o destino.
  const cepDeEntrega = user
    ? (enderecoEfetivo?.cep ??
      (contaSemEnderecoSalvo ? cepDigitadoNoFormulario || null : null))
    : cepDigitadoNoFormulario || null;
  // Quem tem o cartão "Seu CEP" no resumo: a visitante, e a conta sem endereço
  // salvo que vai retirar (o resto da conta usa o endereço salvo).
  const resumoSoComCep = !user || (contaSemEnderecoSalvo && ehRetirada);
  // ENTREGA SEM ENDEREÇO NA CONTA (27/11/2026): o CEP digitado da conta sem
  // endereço cota o frete para ela poder RETIRAR (#1966), e a cotação marca a
  // entrega sozinha — o Finalizar acendia para uma casa que ela não cadastrou
  // e o toque só devolvia "adicione um endereço". Na entrega, conta sem
  // endereço na lista não finaliza: o resumo pede o cadastro e o botão apaga.
  const entregaSemEnderecoDaConta = !!user && !ehRetirada && !enderecoEfetivo;

  // CHECKOUT COMPACTO (23/09/2026): "Dados de Identificação" e "Seus
  // Endereços" viraram UMA seção só ("Seus dados e entrega"), com resumo
  // compacto — pedido do dono, tela de "Finalizar" longa demais no celular.
  // REVISÃO DO DONO (23/09/2026, tarefa "o CPF mora na conta"): a seção
  // nasce SEMPRE recolhida, mesmo faltando nome/WhatsApp/endereço/CPF — não
  // existe mais heurística de "abre se estiver incompleto" (a versão
  // anterior deste código tinha isso; foi substituída porque o resumo
  // recolhido agora aponta CADA pendência, então não precisa mais forçar a
  // tela aberta para avisar). `falta*` NUNCA decide o que pode ser
  // enviado — quem trava o Finalizar continua sendo `dynamicSchema` +
  // `handleSubmitEvent`, sem relação nenhuma com estes cálculos.
  const nomeAtual = form.watch("name");
  const whatsappAtual = form.watch("whatsapp");
  const cpfAtual = form.watch("cpf");
  const ruaAtual = form.watch("street");
  const numeroAtual = form.watch("number");
  const bairroAtual = form.watch("neighborhood");
  const cidadeAtual = form.watch("city");
  const estadoAtual = normalizarUf(form.watch("state") ?? "");
  const complementoAtual = form.watch("complement");
  const faltaNome = !nomeAtual?.trim();
  const faltaWhatsapp = !celularBrasileiroCompleto(whatsappAtual);
  // RETIRADA NA LOJA (12/11/2026): com a retirada marcada, o CEP completo é
  // tudo que o visitante precisa informar — a mesma régua do `dynamicSchema`.
  // Vale igual para a conta de `resumoSoComCep` (aí `ehRetirada` é sempre true).
  const enderecoConvidadoCompleto =
    soDigitos(cepDigitadoNoFormulario ?? "").length === 8 &&
    (ehRetirada ||
      (!!ruaAtual &&
        nomeTemConteudoVisivel(ruaAtual) &&
        !!numeroAtual &&
        nomeTemConteudoVisivel(numeroAtual) &&
        !!bairroAtual &&
        nomeTemConteudoVisivel(bairroAtual) &&
        !!cidadeAtual &&
        nomeTemConteudoVisivel(cidadeAtual) &&
        ufBrasileiraValida(estadoAtual)));
  // O PRIMEIRO campo de endereço de convidado que falta ou está inválido, na
  // ordem da tela (a mesma de `ORDEM_CAMPOS_FOCO`). O aviso da barra leva o
  // foco até ele; os mesmos testes de "completo" de `enderecoConvidadoCompleto`.
  const idDoPrimeiroCampoDeEnderecoQueFalta = (): string | null => {
    if (soDigitos(cepDigitadoNoFormulario ?? "").length !== 8)
      return "guest-cep";
    // Na retirada só o CEP é pedido (os outros campos nem estão na tela).
    if (ehRetirada) return null;
    if (!numeroAtual || !nomeTemConteudoVisivel(numeroAtual))
      return "guest-number";
    if (!ruaAtual || !nomeTemConteudoVisivel(ruaAtual)) return "guest-street";
    if (!bairroAtual || !nomeTemConteudoVisivel(bairroAtual))
      return "guest-neighborhood";
    if (!cidadeAtual || !nomeTemConteudoVisivel(cidadeAtual))
      return "guest-city";
    if (!ufBrasileiraValida(estadoAtual)) return "guest-state";
    return null;
  };
  const faltaCpf = exigeCpfDoDestinatario && !cpfValido(cpfAtual ?? "");
  // Só uma ação EXPLÍCITA abre a seção: cabeçalho, "Editar"/"Trocar"/
  // "Cadastre um endereço" do resumo, ou o submit inválido (que também foca
  // o primeiro campo com erro). Nada reabre nem refecha sozinho a cada
  // tecla — fechar embaixo do dedo de quem está no meio de uma correção é o
  // defeito que a versão anterior deste código tinha (ver o `git log` da
  // tarefa).
  const [identificacaoAbertaManual, setIdentificacaoAbertaManual] =
    useState(false);
  const identificacaoExpandida = identificacaoAbertaManual;
  // PASSO A1 (22/10/2026): recolhida, a seção mostra dois resumos compactos
  // ("Seus dados" e "Endereço de entrega"); aberta, mostra o cabeçalho de
  // recolher + os formulários de sempre. O botão que o dedo tocou some na
  // troca — o foco vai para o botão que assume o lugar dele (cabeçalho ao
  // abrir pelo resumo; "Editar" ao recolher pelo cabeçalho). Só os dois
  // gestos abaixo pedem isso: outras aberturas (submit inválido, aviso da
  // barra) já levam o foco ao campo que precisa de correção.
  // Escolher um endereço da lista (lote r64-a) também recolhe a seção, com o
  // foco dentro do cartão tocado: vai para o "Trocar" do resumo do endereço,
  // que assume o lugar dele (sem ele, "Editar" dos dados).
  const focoAposAlternarRef = useRef<
    "cabecalho" | "resumo" | "endereco" | null
  >(null);
  useEffect(() => {
    if (focoAposAlternarRef.current === "cabecalho" && identificacaoExpandida)
      document.getElementById("cabecalho-dados-e-entrega")?.focus();
    else if (
      focoAposAlternarRef.current === "resumo" &&
      !identificacaoExpandida
    )
      document.getElementById("resumo-editar-dados")?.focus();
    else if (
      focoAposAlternarRef.current === "endereco" &&
      !identificacaoExpandida
    )
      (
        document.getElementById("resumo-trocar-endereco") ??
        document.getElementById("resumo-editar-dados")
      )?.focus();
    focoAposAlternarRef.current = null;
  }, [identificacaoExpandida]);
  // Fala qual endereço ficou escolhido. A região (logo acima dos resumos) existe
  // SEMPRE, vazia: região que nasce já preenchida não é anunciada.
  const [avisoDoEnderecoEscolhido, setAvisoDoEnderecoEscolhido] = useState("");
  const abrirPeloResumo = () => {
    focoAposAlternarRef.current = "cabecalho";
    setIdentificacaoAbertaManual(true);
  };
  const recolherPeloCabecalho = () => {
    focoAposAlternarRef.current = "resumo";
    setIdentificacaoAbertaManual(false);
  };
  // Último CEP que a calculadora DESTA tela gravou como cotado. Ao voltar
  // para um endereço já cotado, a calculadora serve do cache NO MESMO commit
  // da troca (síncrono) — e este efeito, que roda depois do dela, ainda vê o
  // `shippingCep` do render anterior (o do outro endereço). Sem o ref, ele
  // apagava a opção fresca que acabou de ser gravada para o destino certo.
  const cepCotadoAgoraRef = useRef<string | null>(null);
  const registrarCepCotado = useCallback(
    (cep: string) => {
      cepCotadoAgoraRef.current = cep;
      setShippingCep(cep);
    },
    [setShippingCep],
  );
  useEffect(() => {
    if (!shippingCep || !cepDeEntrega) return;
    // Ressalva R4 da revisão: CEP parcial é digitação em curso — decidir
    // com ele derrubaria uma opção válida no primeiro dígito de quem só
    // REDIGITA o mesmo CEP. A divergência só interessa com CEP completo;
    // a recusa fail-closed de um CEP incompleto é do SERVIDOR
    // (20261039000000), que chega no clique.
    if (soDigitos(cepDeEntrega).length < 8) return;
    if (cotacaoValeParaDestino(shippingCep, cepDeEntrega)) return;
    const cotadoAgora = cepCotadoAgoraRef.current;
    if (cotadoAgora && soDigitos(cotadoAgora) === soDigitos(cepDeEntrega)) {
      return;
    }
    setSelectedShippingOption(null);
    setShippingCep(null);
  }, [shippingCep, cepDeEntrega, setSelectedShippingOption, setShippingCep]);

  // A invalidação acima é um EFEITO — roda DEPOIS do pintar. No intervalo
  // entre o destino ficar conhecido e o efeito executar, o total do frete
  // de OUTRO CEP ficava na tela, com o Finalizar livre. Esta guarda é de
  // RENDER: preço cotado para CEP divergente do destino efetivo é "a
  // calcular" no primeiro pintar e trava o Finalizar (abaixo, somada à
  // `finalizarBloqueadoPorFrete`).
  const freteIncoerenteComDestino =
    !!shippingCep &&
    !!cepDeEntrega &&
    soDigitos(cepDeEntrega).length === 8 &&
    !cotacaoValeParaDestino(shippingCep, cepDeEntrega);

  // FRETE AUTOMÁTICO (22/09/2026): o checkout cota sozinho pelo destino de
  // entrega (a calculadora é montada logo abaixo dos endereços). Enquanto a
  // cotação do destino/carrinho de AGORA não voltou — trocou de endereço,
  // editou o CEP, carrinho mudou —, o preço na mesa é de outra rodada: o
  // Finalizar trava e o total fica "a calcular". Nasce neutro: no primeiro
  // pintar, a escolha de OUTRO destino já é barrada pela guarda síncrona
  // acima (`freteIncoerenteComDestino`); a do mesmo destino é a do carrinho,
  // e a recotação que a calculadora dispara na montagem reporta "cotando".
  const [statusDoFrete, setStatusDoFrete] = useState<StatusDaCotacao>("ocioso");
  const freteEmCotacao = cart.length > 0 && statusDoFrete === "cotando";
  // REVISÃO DO FRETE (release 1.5.7, CONTRATO-1.5.7.md R1-2/R2-2/EMENDA
  // R3-4): incrementado quando o ENVIO do pedido descobre que a
  // configuração de frete mudou desde que a opção escolhida foi cotada —
  // força a `ShippingCalculator` a recotar de rede, ignorando o cache do
  // navegador (que já não é confiável para este destino).
  const [forcarNovaCotacaoEm, setForcarNovaCotacaoEm] = useState(0);
  const cepDoDestinoDaCotacao =
    cepDeEntrega && soDigitos(cepDeEntrega).length === 8 ? cepDeEntrega : null;

  // ECONOMIA DO FRETE (pedido do Gabriel, 12/09/2026, tabela corrigida pelo
  // crítico de desenho): SÓ EXIBIÇÃO — nunca escreve `selectedShippingOption`
  // nem `shippingCep`, nunca entra no payload do pedido. A decisão de QUANDO
  // cotar mora em `modoDeEconomiaDoFrete` (src/lib/economia-do-frete.ts); o
  // hook cuida do efeito (debounce, cache por CEP, guarda de sequência) —
  // ver src/hooks/useEconomiaDoFreteExibida.ts.
  const economiaDoFreteDaEntrega = useEconomiaDoFreteExibida({
    freteGratis,
    cepDeEntrega,
    temUsuario: !!user,
    originCep: config.originCep,
    localCepRange: config.localCepRange,
    localDeliveryFee: config.localDeliveryFee,
    freeShippingMin: config.freeShippingMin,
    cart,
    isOffline,
    // T3 (23/09): opção NACIONAL já escolhida responde pela própria
    // economia (precoCheio − price) sem cotar de novo — ver linha 0 de
    // `modoDeEconomiaDoFrete`.
    opcaoSelecionada: selectedShippingOption,
  });
  // Retirada na loja é grátis por natureza: não existe frete "economizado"
  // para mostrar (a economia que o hook conhece é a da ENTREGA local).
  const economiaDoFrete = ehRetirada ? 0 : economiaDoFreteDaEntrega;

  // O CUPOM VALE PARA O CARRINHO DE AGORA (laudo 31/08, menor E): o cupom
  // era conferido SÓ no momento de aplicar. O carrinho encolhia depois —
  // item removido, quantidade menor — e o desconto continuava o antigo: a
  // barra somava um total errado (podia até negativar) e quem impedia o
  // estrago era só a recusa do servidor no último clique. Agora toda
  // mudança de subtotal revalida: válido, o desconto se atualiza; inválido
  // (mínimo de compra deixou de ser batido, expirou), o cupom SAI com o
  // motivo na frente do cliente — sem chegar a recusar pedido. FALHA DE
  // REDE na revalidação mantém o cupom como está — o validateCoupon não
  // lança; ele devolve networkError (ressalva da revisão do PR #370), e o
  // desconto duvidoso continua coberto pela validação da criação. MORRE
  // ANTES DO PRIMEIRO RETURN (regra dos hooks — o eslint pegou a 1ª versão
  // deste efeito depois do return de carregamento).
  const codigoDoCupom = appliedCoupon?.code ?? null;
  // COMPRA CONCLUÍDA NÃO CONFERE CUPOM (caça 4, C1): fechar o pedido esvazia o
  // carrinho, e o subtotal 0 faria esta conferência recusar o cupom (mínimo)
  // ou zerar o desconto — a tela de sucesso perdia o selo "Vantagem Ativa".
  // O pedido já foi gravado com o desconto que valeu; não há o que conferir.
  const compraConcluida = showSuccess || aguardandoPagamento || orderId !== "";
  useEffect(() => {
    if (!codigoDoCupom || compraConcluida) {
      setConferenciaDoCupomFalhou(false);
      return;
    }
    // A conta que PEDIU esta conferência: resposta que chega com outra conta
    // na tela é descartada, e o dono carimbado é quem de fato validou.
    const contaQueConferiu = contaRef.current;
    const conferido = cupomConferidoRef.current;
    if (
      conferido &&
      conferido.code === codigoDoCupom &&
      conferido.subtotal === subtotal &&
      conferido.conta === contaQueConferiu
    ) {
      setConferenciaDoCupomFalhou(false);
      return;
    }
    setConferenciaDoCupomFalhou(false);
    ultimaConferenciaDoCupomRef.current = Date.now();
    let vivo = true;
    (async () => {
      try {
        const resultado = await validateCoupon(codigoDoCupom, subtotal);
        if (!vivo || contaRef.current !== contaQueConferiu) return;
        if (resultado.networkError) {
          // Sem resposta o desconto real é desconhecido: o Finalizar segue
          // travado (`cupomEmConferencia`) e a cliente precisa saber por quê.
          // Offline não avisa: a volta da rede repete a conferência sozinha.
          if (!isOffline) {
            setConferenciaDoCupomFalhou(true);
            setCouponError(AVISO_CUPOM_SEM_CONFERENCIA);
          }
          return;
        }
        if (resultado.valid) {
          setConferenciaDoCupomFalhou(false);
          setCupomRemovidoAuto(null);
          setCouponError((atual) =>
            atual === AVISO_CUPOM_SEM_CONFERENCIA ? "" : atual,
          );
          // O par que ACABOU de ser validado vira a referência: subtotal que
          // vai e volta (100 → 150 → 100) revalida de novo em vez de manter o
          // desconto de 150.
          cupomConferidoRef.current = {
            code: codigoDoCupom,
            subtotal,
            conta: contaQueConferiu,
          };
          setAppliedCoupon({
            code: codigoDoCupom,
            discount: resultado.discount,
            conta: contaQueConferiu,
          });
        } else {
          setConferenciaDoCupomFalhou(false);
          cupomConferidoRef.current = null;
          setAppliedCoupon(null);
          esquecerCupomDoRascunho();
          const motivo = resultado.message || "Cupom inválido";
          const mensagem = `O cupom ${codigoDoCupom} foi removido: ${motivo}`;
          setCouponError(mensagem);
          setCupomRemovidoAuto((anterior) => ({
            codigo: codigoDoCupom,
            porMinimo: /m[ií]nimo|faltam/i.test(motivo),
            versao: (anterior?.versao ?? 0) + 1,
          }));
          toast.info?.(mensagem);
        }
      } catch {
        // Defesa: o validateCoupon não lança; se um dia lançar, mantém.
      }
    })();
    return () => {
      vivo = false;
    };
  }, [
    codigoDoCupom,
    subtotal,
    validateCoupon,
    isOffline,
    contaDoCheckout,
    compraConcluida,
    tentativaDeConferenciaDoCupom,
  ]);
  // `contaDoCheckout` nos deps: convidado que entra na conta com o cupom na
  // tela revalida para a conta nova.
  // `isOffline` nos deps é a pílula da re-revisão do PR #374 (ressalva 2):
  // em falha de REDE a revalidação mantém o cupom com desconto 0 e não
  // havia retry — com a conexão de volta o efeito roda de novo e o desconto
  // real chega (ou o motivo da recusa aparece na tela).

  // Volta à internet via `useOnlineStatus` (`isOffline`: true -> false):
  // quando o cupom JÁ tinha sido conferido para este código/subtotal/conta, o
  // efeito acima saiu cedo; limpamos `cupomConferidoRef` e incrementamos a
  // tentativa para conferir de novo contra o servidor.
  const estavaOfflineParaCupomRef = useRef(isOffline);
  useEffect(() => {
    const estavaOffline = estavaOfflineParaCupomRef.current;
    estavaOfflineParaCupomRef.current = isOffline;
    if (!estavaOffline || isOffline) return;
    if (!codigoDoCupom || compraConcluida) return;
    if (travaDeEnvioRef.current.estaFechada()) return;
    if (aplicacaoDoCupomEmVooRef.current) return;
    const conferido = cupomConferidoRef.current;
    if (
      !conferido ||
      conferido.code !== codigoDoCupom ||
      conferido.subtotal !== subtotal ||
      conferido.conta !== contaRef.current
    ) {
      return;
    }
    cupomConferidoRef.current = null;
    setConferenciaDoCupomFalhou(false);
    setCouponError((atual) =>
      atual === AVISO_CUPOM_SEM_CONFERENCIA ? "" : atual,
    );
    setTentativaDeConferenciaDoCupom((n) => n + 1);
  }, [isOffline, codigoDoCupom, compraConcluida, subtotal]);

  // Volta à aba (respeitando a espera mínima de 20 s, igual à lista de cartões
  // em `useCuponsDoCheckout`) ou evento `online` do navegador: reconfere o
  // cupom aplicado para atualizar o desconto ou avisar se deixou de valer.
  useEffect(() => {
    if (!codigoDoCupom || compraConcluida) return;
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const reconferirCupom = (exigirEsperaMinima: boolean) => {
      if (isOffline) return;
      if (travaDeEnvioRef.current.estaFechada()) return;
      if (aplicacaoDoCupomEmVooRef.current) return;
      if (
        exigirEsperaMinima &&
        (ultimaConferenciaDoCupomRef.current === 0 ||
          Date.now() - ultimaConferenciaDoCupomRef.current <
            INTERVALO_RECONFERENCIA_CUPOM_MS)
      ) {
        return;
      }
      cupomConferidoRef.current = null;
      setConferenciaDoCupomFalhou(false);
      setCouponError((atual) =>
        atual === AVISO_CUPOM_SEM_CONFERENCIA ? "" : atual,
      );
      setTentativaDeConferenciaDoCupom((n) => n + 1);
    };
    const aoMudarVisibilidade = () => {
      if (document.visibilityState !== "visible") return;
      reconferirCupom(true);
    };
    const aoVoltarOnline = () => {
      reconferirCupom(false);
    };
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    window.addEventListener("online", aoVoltarOnline);
    return () => {
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      window.removeEventListener("online", aoVoltarOnline);
    };
  }, [codigoDoCupom, compraConcluida, isOffline]);

  // CUPONS DESLIGADOS (#645): reage à CONFIG, não só uma vez. Cobre o cupom
  // aplicado antes de a lojista desligar (a config chega por realtime/refresh
  // com a tela aberta) e o rascunho restaurado antes de a config assentar.
  // Tira o cupom do estado, do rascunho da sessão e do erro do campo, e deixa
  // o aviso fixo (o campo de cupom nem aparece com a chave desligada).
  useEffect(() => {
    if (!cuponsDesligados || !cupomGuardado) return;
    setCupomTiradoPelaLoja(cupomGuardado.code);
    setConferenciaDoCupomFalhou(false);
    setCupomRemovidoAuto(null);
    setAppliedCoupon(null);
    setCouponError("");
    const rascunho = lerRascunhoDoCheckout(sessionStorageSeguro());
    if (rascunho?.cupom) {
      salvarRascunhoDoCheckout(sessionStorageSeguro(), {
        ...rascunho,
        cupom: null,
      });
    }
  }, [cuponsDesligados, cupomGuardado]);

  // A lista de cupons que a cliente pode usar (vitrine da loja + os exclusivos
  // DELA). Com os cupons desligados pela loja nem busca. Declarado antes do
  // primeiro return da tela (regra dos hooks).
  const cuponsDoCheckout = useCuponsDoCheckout({
    subtotal,
    userId: user?.id ?? null,
    ligado: !cuponsDesligados,
  });

  // GRAVAÇÃO DO RASCUNHO (laudo ofensiva 3108, N7): cada mudança de campo,
  // de notas ou de cupom repõe o rascunho da sessão. Os espelhos em ref
  // existem porque a assinatura do `form.watch` fecha sobre valores do
  // momento da assinatura — estado dentro do callback sairia velho. O bloco
  // inteiro mora ANTES do primeiro return da tela (regra dos hooks — a
  // revisão do #370 já tinha pegado esta armadilha no efeito do cupom).
  //
  // DUAS TRAVAS contra o autossabotagem (o conserto apagar o que veio
  // consertar): (1) NÃO grava antes do init/restore ter acontecido
  // (`hasInitializedRef`) — a config da loja chega async, e um efeito de
  // gravação rodando antes do restore sobrescreveria o rascunho com um
  // vazio; (2) NÃO grava rascunho SEM CONTEÚDO, salvo se o visitante já
  // editou: se apagar o último dado, o valor antigo não deve reaparecer.
  const notasRef = useRef(notes);
  const cupomRef = useRef(appliedCoupon);
  useEffect(() => {
    notasRef.current = notes;
  }, [notes]);
  useEffect(() => {
    cupomRef.current = appliedCoupon;
  }, [appliedCoupon]);
  useEffect(() => {
    const gravarRascunho = (valores: {
      name?: string;
      whatsapp?: string;
      cep?: string;
      street?: string;
      number?: string;
      neighborhood?: string;
      city?: string;
      state?: string;
      complement?: string;
    }) => {
      if (!hasInitializedRef.current) return;
      // Sem saber DE QUEM são nome e WhatsApp (autenticação carregando) não
      // se grava: o rascunho que já está no armazenamento guarda o dono certo.
      if (donoDosDadosRef.current === undefined) return;
      const rascunho = {
        contaDosDados: donoDosDadosRef.current,
        dadosDoVisitanteAlteradosEm:
          donoDosDadosRef.current === null
            ? dadosDoVisitanteAlteradosEmRef.current
            : undefined,
        ...(enderecoDigitadoPeloVisitanteRef.current
          ? { enderecoDoVisitante: true }
          : {}),
        nome: valores.name ?? "",
        whatsapp: valores.whatsapp ?? "",
        cep: valores.cep ?? "",
        numero: valores.number ?? "",
        rua: valores.street ?? "",
        bairro: valores.neighborhood ?? "",
        cidade: valores.city ?? "",
        estado: valores.state ?? "",
        complemento: valores.complement ?? "",
        notas: notasRef.current,
        trocoPara: trocoParaRascunhoRef.current,
        // Cupom ainda pendente (auth carregando) não se perde numa gravação.
        cupom:
          cupomRef.current?.code ??
          cupomPendenteDoRascunhoRef.current?.codigo ??
          null,
        // O dono do cupom que ESTÁ no estado — nunca a conta de agora.
        contaDoCupom: cupomRef.current
          ? cupomRef.current.conta
          : (cupomPendenteDoRascunhoRef.current?.conta ?? null),
      };
      if (
        !rascunhoTemConteudo(rascunho) &&
        rascunho.dadosDoVisitanteAlteradosEm === undefined
      )
        return;
      salvarRascunhoDoCheckout(sessionStorageSeguro(), rascunho);
    };
    let anteriores = { ...form.getValues() };
    const subscription = form.watch((valores, { name, type }) => {
      const atuais = valores as CheckoutFormValues;
      // Só o evento de edição conta: reset, setValue e preenchimento por
      // busca podem mudar os valores sem a pessoa ter tocado no campo.
      if (
        type === "change" &&
        name &&
        name !== "cpf" &&
        (Reflect.get(atuais, name) ?? "") !==
          (Reflect.get(anteriores, name) ?? "") &&
        donoDosDadosRef.current === null
      ) {
        dadosDoVisitanteAlteradosEmRef.current = Date.now();
        if (CAMPOS_DE_ENDERECO_DO_VISITANTE.has(name)) {
          enderecoDigitadoPeloVisitanteRef.current = true;
          setTemEnderecoDoVisitante(true);
          setCepDoVisitantePresente(true);
        }
      }
      anteriores = { ...atuais };
      gravarRascunho(atuais);
    });
    return () => subscription.unsubscribe();
  }, [form]);
  // Notas, cupom e troco não passam pelo form.watch (estado próprio) — gravação
  // própria, lendo o formulário atual via getValues. Mesmas duas travas.
  useEffect(() => {
    if (!hasInitializedRef.current) return;
    if (donoDosDadosRef.current === undefined) return;
    const rascunho = {
      contaDosDados: donoDosDadosRef.current,
      dadosDoVisitanteAlteradosEm:
        donoDosDadosRef.current === null
          ? dadosDoVisitanteAlteradosEmRef.current
          : undefined,
      ...(enderecoDigitadoPeloVisitanteRef.current
        ? { enderecoDoVisitante: true }
        : {}),
      nome: form.getValues("name") ?? "",
      whatsapp: form.getValues("whatsapp") ?? "",
      cep: form.getValues("cep") ?? "",
      numero: form.getValues("number") ?? "",
      rua: form.getValues("street") ?? "",
      bairro: form.getValues("neighborhood") ?? "",
      cidade: form.getValues("city") ?? "",
      estado: form.getValues("state") ?? "",
      complemento: form.getValues("complement") ?? "",
      notas: notes,
      trocoPara:
        troco !== null || trocoPendenteDoRascunhoRef.current !== null
          ? trocoParaRascunhoRef.current
          : undefined,
      cupom:
        appliedCoupon?.code ??
        cupomPendenteDoRascunhoRef.current?.codigo ??
        null,
      contaDoCupom: appliedCoupon
        ? appliedCoupon.conta
        : (cupomPendenteDoRascunhoRef.current?.conta ?? null),
    };
    if (
      !rascunhoTemConteudo(rascunho) &&
      rascunho.dadosDoVisitanteAlteradosEm === undefined
    )
      return;
    salvarRascunhoDoCheckout(sessionStorageSeguro(), rascunho);
  }, [notes, appliedCoupon, form, troco]);
  // Achado 8 da revisão (17/08/2026): o painel precisa devolver o foco ao
  // botão que o abriu quando fecha (teclado) — `wasOpenRef` evita focar o
  // gatilho já na montagem (isSummaryPanelOpen começa `false`).
  const summaryPanelRef = useRef<HTMLDivElement>(null);
  const summaryPanelTriggerRef = useRef<HTMLButtonElement>(null);
  const summaryPanelWasOpenRef = useRef(false);
  // Fechar o painel porque um CAMPO DO FORMULÁRIO ganhou foco (pedido D1
  // refinado) é diferente de fechar pela setinha/fundo/Escape: nesses três
  // o foco volta ao gatilho (efeito abaixo); aqui o foco tem que FICAR no
  // campo que a pessoa acabou de tocar. Esta bandeira avisa o efeito de
  // foco para não brigar com o teclado do celular.
  const fechandoPorFocoDoFormularioRef = useRef(false);
  // Evita disparar dois `history.back()` na mesma interação de fechamento do
  // resumo (ex.: duplo clique na setinha/Escape ou `pointerdown` seguido de
  // resize `<1024px -> >=1024px` antes do `popstate` do primeiro retorno).
  const fechamentoDoResumoNoHistoricoPendenteRef = useRef(false);

  // O Header (lazy) expõe `HEADER_CENTER_SLOT_ID` só quando não há busca —
  // pode ainda não estar no DOM no primeiro render deste componente (chunk
  // do Header ainda carregando). `MutationObserver` em vez de polling: some
  // uma vez, silenciosamente, se o slot nunca aparecer (ex.: Header não
  // montado neste teste) — o gatilho só deixa de ser PORTADO, nunca quebra.
  const [headerSlotEl, setHeaderSlotEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (typeof document === "undefined") return;
    // A casca P1 desmonta o Header no PC; na volta, seu slot é outro nó.
    if (telaDeComputador) {
      setHeaderSlotEl(null);
      return;
    }
    const encontrar = () => document.getElementById(HEADER_CENTER_SLOT_ID);
    const existente = encontrar();
    if (existente) {
      setHeaderSlotEl(existente);
      return;
    }
    const observer = new MutationObserver(() => {
      const el = encontrar();
      if (el) {
        setHeaderSlotEl(el);
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [telaDeComputador]);

  // Achado 3 do bloqueante (12/09/2026): quando a cápsula de aviso do sino
  // está ativa, o Header encolhe o slot central para caber só as
  // miniaturas (Header.tsx, `activeToast ? "max-w-[72px]" : "max-w-[140px]"`)
  // — sem isto o texto do gatilho apareceria cortado no meio em vez de
  // recolhido. O Header não expõe esse estado por prop (o comentário de
  // `HEADER_CENTER_SLOT_ID` promete "sem o Header saber nada de carrinho,
  // frete ou total", e o inverso também vale: o CheckoutView não deveria
  // precisar de uma prop nova do Header só para isto).
  // Solo-ninja: Reset scroll when internal views change (address form or success)
  useEffect(() => {
    if (isAddressModalOpen || showSuccess) {
      const mainContainer = document.querySelector("main");
      if (mainContainer) {
        mainContainer.scrollTop = 0;
      }
      globalThis.scrollTo(0, 0);
    }
  }, [isAddressModalOpen, showSuccess]);

  // A tela de pagamento (Pix ou cartão) e a que a substitui (a confirmação)
  // abrem NO TOPO (15/11/2026). Elas trocam o formulário DENTRO da mesma rota,
  // então a restauração de rolagem do App (só roda ao trocar de rota) não as
  // alcança, e o <main> — a área que rola — ficava no `scrollTop` que a tela
  // anterior deixou: medido a 1280x720, 121 px, com o título e o aviso de
  // reserva do pedido escondidos sob o cabeçalho do computador. Origem medida
  // (15/11, log do `main`): ao trocar para o Pix o conteúdo cai por um instante
  // a 720 px (`min-h-dvh`) e o navegador prende o `scrollTop` herdado em 720 −
  // 599 (altura do <main>) = 121 (medição da 1.5.194, cabeçalho de 121 px; desde
  // a 1.5.195 o cabeçalho tem 73 e a conta dá 73); a 390 px o mesmo mecanismo
  // deixa 53 e esconde 37 px do título. Depois o conteúdo cresce, mas a rolagem fica onde ficou.
  // Layout effect: zera ANTES da pintura, sem piscar a tela rolada.
  // Só reage à TROCA de tela (pedido que passou a existir, ou Pix que virou
  // "confirmado"/outro estado) — nunca a redesenho — para não puxar de volta ao
  // topo quem rola a tela para copiar o código.
  const telaDePagamentoAberta = aguardandoPagamento && orderId !== "";
  useLayoutEffect(() => {
    if (!telaDePagamentoAberta) return;
    const mainContainer = document.querySelector("main");
    if (mainContainer) {
      mainContainer.scrollTop = 0;
    }
    globalThis.scrollTo(0, 0);
  }, [telaDePagamentoAberta, orderId, statusPagamentoPix]);

  // A SESSÃO QUE CAI COM O PAGAMENTO NA TELA (lote-752, 29/11/2026): sem conta
  // o App remonta esta tela como visitante (`chaveDaTelaDoCheckout`) e o QR
  // some. A tela de pagamento da conta se registra enquanto está aberta; a
  // limpeza do logout anota a queda; o visitante que nasce em seguida avisa
  // em vez de oferecer outra compra (ver `pagamento-na-tela-quando-a-sessao-cai.ts`).
  const pagamentoDaContaNaTela = telaDePagamentoAberta && Boolean(user?.id);
  useEffect(() => {
    if (!pagamentoDaContaNaTela) return;
    return registrarPagamentoDaContaNaTela();
  }, [pagamentoDaContaNaTela]);
  const [avisoDaSessaoQueCaiu, setAvisoDaSessaoQueCaiu] = useState(
    () => !user && haAvisoDeSessaoQueCaiu(),
  );

  // Cancelar, Voltar e salvar fecham a tela do endereço. O gatilho é
  // remontado no checkout, então recuperamos seu botão pelo id.
  const focoDeVoltaDoEnderecoRef = useRef<string | null>(null);
  useEffect(() => {
    const id = focoDeVoltaDoEnderecoRef.current;
    if (isAddressModalOpen || id === null) return;
    focoDeVoltaDoEnderecoRef.current = null;
    const gatilho = document.getElementById(id);
    (
      (gatilho?.closest("[hidden]") ? null : gatilho) ??
      document.getElementById("resumo-trocar-endereco") ??
      document.getElementById("resumo-editar-dados") ??
      document.getElementById("cabecalho-dados-e-entrega")
    )?.focus();
  }, [isAddressModalOpen]);

  // Cada abertura da janela do endereço ganha uma identidade; fechar (ou
  // desmontar a tela) a zera. Ver `janelaDoEnderecoRef`.
  useEffect(() => {
    if (!isAddressModalOpen) return;
    janelaDoEnderecoRef.current = {};
    return () => {
      janelaDoEnderecoRef.current = null;
    };
  }, [isAddressModalOpen]);

  // Push virtual history state when modal opens to intercept browser back button
  useEffect(() => {
    if (isAddressModalOpen && !hasPushedAddressModalState.current) {
      console.log("[CheckoutView] Pushing virtual address state");
      globalThis.history.pushState(
        { modal: "address" },
        "",
        globalThis.location.pathname,
      );
      hasPushedAddressModalState.current = true;
    } else if (!isAddressModalOpen) {
      hasPushedAddressModalState.current = false;
    }
  }, [isAddressModalOpen]);

  const painelDeResumoAberto = isSummaryPanelOpen && !telaDeComputador;

  const fecharPainelDeResumoPeloUsuario = useCallback(() => {
    if (fechamentoDoResumoNoHistoricoPendenteRef.current) return;
    if (
      hasPushedSummaryPanelState.current &&
      globalThis.history.state?.modal === "checkout-summary"
    ) {
      fechamentoDoResumoNoHistoricoPendenteRef.current = true;
      globalThis.history.back();
    } else {
      setIsSummaryPanelOpen(false);
    }
  }, []);

  // Voltar durante o ENVIO (caça 7, 26/10/2026): sem isto o Voltar do celular
  // desmontava a tela com o pedido a caminho, a resposta de sucesso era
  // descartada (`montadoRef`) e o carrinho seguia cheio — o cupom de uso único
  // que o 1º pedido gastou mudava a compra e o 2º nascia sem desconto. Mesmo
  // mecanismo do modal de endereço: uma entrada de guarda no histórico faz o
  // Voltar cair no override abaixo em vez de sair da página. O teto de 30 s do
  // envio (`aguardarComPrazo`) garante que a guarda se solta; quando o envio
  // falha e a tela volta ao formulário sem outro modal/override ativo, a
  // entrada de guarda é retirada com `history.back()` (como no painel de
  // resumo), preservando o `state.from` anterior para a seta Voltar e evitando
  // empilhar entradas órfãs a cada erro.
  //
  // Cartão no ar (caça "voltar do navegador", 27/11/2026): a mesma guarda.
  // Sem ela o Voltar cairia na entrada ANTES do checkout (o carrinho), e a
  // sincronização da URL levaria a cliente para lá mesmo com o Voltar retido.
  //
  // Roda ANTES do efeito do painel de resumo para reaproveitar via
  // `replaceState` uma eventual entrada `{ modal: "checkout-summary" }` no
  // topo quando o envio começa com o painel ainda aberto, sem empilhar lixo
  // extra nem disparar `history.back()` assíncrono contra o override do envio.
  const envioOuCartaoNoAr = isSubmitting || cartaoNoAr || isCancelandoPedido;
  const reciboEmAberto = reciboPendente !== null && cart.length > 0;
  useEffect(() => {
    if (envioOuCartaoNoAr) {
      if (!hasPushedEnvioState.current) {
        if (
          hasPushedSummaryPanelState.current &&
          !fechamentoDoResumoNoHistoricoPendenteRef.current &&
          globalThis.history.state?.modal === "checkout-summary"
        ) {
          globalThis.history.replaceState(
            { modal: "checkout-enviando" },
            "",
            globalThis.location.pathname,
          );
          hasPushedSummaryPanelState.current = false;
        } else {
          globalThis.history.pushState(
            { modal: "checkout-enviando" },
            "",
            globalThis.location.pathname,
          );
        }
        hasPushedEnvioState.current = true;
      }
      return;
    }

    if (hasPushedEnvioState.current) {
      hasPushedEnvioState.current = false;
      if (
        globalThis.history.state?.modal === "checkout-enviando" &&
        !globalThis.history.state?.folhaDePolitica &&
        !isAddressModalOpen &&
        !painelDeResumoAberto &&
        !showSuccess &&
        !aguardandoPagamento &&
        !reciboEmAberto
      ) {
        globalThis.history.back();
      }
    }
  }, [
    envioOuCartaoNoAr,
    isAddressModalOpen,
    painelDeResumoAberto,
    showSuccess,
    aguardandoPagamento,
    reciboEmAberto,
  ]);

  // Mesmo mecanismo acima, para o painel de resumo do pedido — sem isto o
  // voltar do Android sairia da tela de checkout (apagando o que o cliente
  // já digitou) em vez de só fechar o painel. Ao cruzar `<1024px -> >=1024px`
  // ou fechar programaticamente, fecha o estado e consome limpo eventual
  // entrada `{ modal: "checkout-summary" }` no topo sem deixá-la órfã.
  useEffect(() => {
    if (telaDeComputador && isSummaryPanelOpen) {
      setIsSummaryPanelOpen(false);
    }
    if (
      painelDeResumoAberto &&
      !envioOuCartaoNoAr &&
      !showSuccess &&
      !aguardandoPagamento
    ) {
      fechamentoDoResumoNoHistoricoPendenteRef.current = false;
      if (!hasPushedSummaryPanelState.current) {
        globalThis.history.pushState(
          { modal: "checkout-summary" },
          "",
          globalThis.location.pathname,
        );
        hasPushedSummaryPanelState.current = true;
      }
      return;
    }
    if (hasPushedSummaryPanelState.current) {
      hasPushedSummaryPanelState.current = false;
      if (
        !fechamentoDoResumoNoHistoricoPendenteRef.current &&
        globalThis.history.state?.modal === "checkout-summary"
      ) {
        if (
          isAddressModalOpen ||
          envioOuCartaoNoAr ||
          showSuccess ||
          aguardandoPagamento
        ) {
          // Outro override de Voltar já assumiu: `history.back()` dispararia
          // o override errado via `popstate`. `replaceState` remove o marcador
          // `modal` do topo sem disparar `popstate`.
          globalThis.history.replaceState(
            null,
            "",
            globalThis.location.pathname,
          );
        } else {
          fechamentoDoResumoNoHistoricoPendenteRef.current = true;
          globalThis.history.back();
        }
      }
    }
    if (!isSummaryPanelOpen) {
      fechamentoDoResumoNoHistoricoPendenteRef.current = false;
    }
  }, [
    painelDeResumoAberto,
    telaDeComputador,
    isSummaryPanelOpen,
    isAddressModalOpen,
    envioOuCartaoNoAr,
    showSuccess,
    aguardandoPagamento,
  ]);

  // Navegar durante o ENVIO (caça 8, 03/11/2026): o Voltar já era retido acima,
  // mas a barra de baixo e o cabeçalho passam por `handleNavigate` (App.tsx), que
  // não sabia do envio — a tela desmontava com o pedido no ar e a resposta de
  // sucesso caía em `montadoRef = false`, sem esvaziar carrinho nem chave. Esta
  // bandeira é o que `handleNavigate` consulta. Layout effect: liga no mesmo
  // commit em que o círculo aparece. Solta em todo fim de envio (o `finally` de
  // `enviarPedido` desliga `isSubmitting` ANTES de a confirmação aparecer, então
  // os botões dela não são barrados) e, no desmonte, pelo cleanup.
  //
  // Cartão no ar: a mesma bandeira — a barra de baixo desmontaria a tela do
  // cartão com a resposta do banco ainda a caminho.
  useLayoutEffect(() => {
    marcarEnvioDoCheckout(envioOuCartaoNoAr);
    return () => marcarEnvioDoCheckout(false);
  }, [envioOuCartaoNoAr]);

  // O Pix está de fato ABERTO na tela (r55-d): pedido em pagamento por Pix que
  // o servidor ainda não deu por pago, vencido, recusado nem estornado. É a
  // condição do aviso do Voltar abaixo — depois de pago, de vencido ou no
  // sucesso de um pedido na entrega, "o Pix continua aberto" seria mentira.
  // Cartão fica de fora: a aprovação dele pode estar a caminho (verificação em
  // curso) e a frase do Pix não vale para ele.
  const pixAindaAbertoNaTela =
    aguardandoPagamento &&
    !showSuccess &&
    orderId !== "" &&
    metodoDoPedido === "pix" &&
    statusPagamentoPix === null &&
    pedidoMortoNoServidorId !== orderId &&
    // A edge já disse que o pedido não é mais cobrável (409 "o prazo para
    // pagar acabou") antes de a rotina do banco marcá-lo como vencido: a
    // tela mostra esse erro, e "continua reservado" contradiria a tela.
    erroPagamento?.categoria !== "terminal";

  // Handle back button override for address modal, payment/submission guards,
  // and mobile summary panel (payment/submission guards always take precedence
  // over `isSummaryPanelOpen`, and the summary panel only overrides on mobile).
  useEffect(() => {
    if (isAddressModalOpen) {
      onSetBackOverride(() => () => {
        // Síncrono, no mesmo instante do Voltar: o efeito que zera a ref só
        // roda depois do próximo desenho, e uma resposta de salvamento que
        // chegasse no meio ainda se acharia dona da janela.
        janelaDoEnderecoRef.current = null;
        setIsAddressModalOpen(false);
        setEditingAddressId(null);
      });
    } else if (cartaoNoAr) {
      // Cartão sendo cobrado (caça "voltar do navegador", 27/11/2026): ANTES
      // do ramo de aguardando pagamento, que levaria ao Início e descartaria a
      // resposta do banco. Mesmo jeito do envio do pedido, logo abaixo.
      onSetBackOverride(() => () => {
        globalThis.history.pushState(
          { modal: "checkout-enviando" },
          "",
          globalThis.location.pathname,
        );
        toast.info(AVISO_CARTAO_DO_CHECKOUT_NO_AR);
      });
    } else if (isCancelandoPedido) {
      // Cancelamento em curso: ANTES do ramo de aguardando pagamento, que
      // levaria ao Início com a RPC e a releitura ainda no ar.
      onSetBackOverride(() => () => {
        globalThis.history.pushState(
          { modal: "checkout-enviando" },
          "",
          globalThis.location.pathname,
        );
        toast.info(AVISO_CANCELAMENTO_DO_CHECKOUT_EM_CURSO);
      });
    } else if (isSubmitting) {
      onSetBackOverride(() => () => {
        // O Voltar já gastou a entrada de guarda: devolve-a, para o próximo
        // toque também ser retido em vez de sair da tela.
        globalThis.history.pushState(
          { modal: "checkout-enviando" },
          "",
          globalThis.location.pathname,
        );
        toast.info(AVISO_ENVIO_DO_CHECKOUT_EM_CURSO);
      });
    } else if (showSuccess || aguardandoPagamento) {
      // Sucesso ou aguardando pagamento: o pedido já foi criado e o carrinho
      // já foi limpo — não existe formulário para o botão voltar recuperar.
      // Sem este ramo, o voltar do Android saía direto para o carrinho vazio,
      // sem aviso, com o pedido reservado e o prazo de 30 minutos correndo.
      // r55-d: com o Pix aberto, o Voltar também DIZ que o pedido continua
      // (e onde retomar) antes de ir ao Início — nada é apagado aqui: o
      // registro da recarga continua sendo largado pelo App, de propósito.
      onSetBackOverride(() => () => {
        if (pixAindaAbertoNaTela) {
          // Frase longa: mais tempo na tela que os 4,5 s de padrão do app.
          toast.info(AVISO_PIX_CONTINUA_ABERTO_AO_VOLTAR, { duration: 8000 });
        }
        onNavigate("home");
      });
    } else if (painelDeResumoAberto) {
      onSetBackOverride(() => () => setIsSummaryPanelOpen(false));
    } else {
      onSetBackOverride(null);
    }

    return () => onSetBackOverride(null);
  }, [
    isAddressModalOpen,
    painelDeResumoAberto,
    cartaoNoAr,
    isCancelandoPedido,
    showSuccess,
    aguardandoPagamento,
    pixAindaAbertoNaTela,
    isSubmitting,
    onSetBackOverride,
    onNavigate,
  ]);

  // Achado 8 da revisão (17/08/2026): o painel era `role="dialog"` sem
  // Escape. Mesmo caminho da setinha e do fundo (achado 5): `history.back()`
  // consome a entrada empurrada acima e deixa o `popstate` fechar o painel.
  useEffect(() => {
    if (!painelDeResumoAberto) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        fecharPainelDeResumoPeloUsuario();
      }
    };
    globalThis.addEventListener("keydown", handleKeyDown);
    return () => globalThis.removeEventListener("keydown", handleKeyDown);
  }, [painelDeResumoAberto, fecharPainelDeResumoPeloUsuario]);

  // Achado 2 do BLOQUEANTE (12/09/2026): o fundo com `onClick` (removido
  // acima) comia o toque inteiro — a pessoa precisava tocar DUAS vezes para
  // fechar o painel e ainda acionar o que estava por baixo (ex.: o botão
  // "Editar" do endereço, ou focar um campo do formulário). Este listener
  // roda em CAPTURA no `document`, sem `preventDefault`/`stopPropagation`:
  // o mesmo `pointerdown` que fecha o painel continua o caminho normal até
  // o elemento de baixo (clique no botão, foco no campo). `pointerdown`
  // (não `click`) porque dispara ANTES do foco nativo do navegador — a
  // guarda em `onFocusCapture` (acima) depende de rodar DEPOIS deste
  // handler ter marcado `fechandoPorFocoDoFormularioRef`, senão os dois
  // chamariam `history.back()` na mesma interação e consumiriam uma
  // entrada de histórico A MAIS.
  useEffect(() => {
    if (!painelDeResumoAberto) return;
    const handlePointerDown = (event: PointerEvent) => {
      const alvo = event.target as Node | null;
      if (!alvo) return;
      const dentroDoPainel = summaryPanelRef.current?.contains(alvo);
      const dentroDoGatilho = summaryPanelTriggerRef.current?.contains(alvo);
      if (dentroDoPainel || dentroDoGatilho) return;
      if (fechandoPorFocoDoFormularioRef.current) return;
      fechandoPorFocoDoFormularioRef.current = true;
      fecharPainelDeResumoPeloUsuario();
    };
    document.addEventListener("pointerdown", handlePointerDown, {
      capture: true,
    });
    return () =>
      document.removeEventListener("pointerdown", handlePointerDown, {
        capture: true,
      });
  }, [painelDeResumoAberto, fecharPainelDeResumoPeloUsuario]);

  // Achado 8 da revisão: mover o foco para dentro do painel ao abrir, e
  // devolvê-lo ao botão do total ao fechar — sem isto quem navega por
  // teclado ficava preso no formulário atrás do fundo. `wasOpenRef` evita
  // "devolver" o foco na montagem, quando o painel nunca esteve aberto.
  useEffect(() => {
    if (painelDeResumoAberto) {
      summaryPanelWasOpenRef.current = true;
      summaryPanelRef.current?.focus();
    } else if (summaryPanelWasOpenRef.current) {
      summaryPanelWasOpenRef.current = false;
      // Fechou porque um campo do formulário ganhou foco (D1 refinado): o
      // foco tem que FICAR no campo, não voltar ao gatilho — senão o
      // teclado do celular fecha e reabre sozinho a cada toque.
      if (fechandoPorFocoDoFormularioRef.current) {
        fechandoPorFocoDoFormularioRef.current = false;
      } else if (!telaDeComputador) {
        summaryPanelTriggerRef.current?.focus();
      }
    }
  }, [painelDeResumoAberto, telaDeComputador]);

  // Guest checkout enabled - no redirect
  useEffect(() => {
    if (!authLoading && !user) {
      console.log("[CheckoutView] Guest mode active.");
    }
  }, [user, authLoading]);

  // Pagamento online exige conta (decisão do Gabriel, 16/08/2026) — sem isto,
  // um cliente que selecionou "Pagar agora com PIX" e teve a SESSÃO expirar
  // com a tela ainda aberta (ex.: token vencendo enquanto ele preenchia o
  // formulário) ficaria com `paymentMethod` preso em "online" mesmo sem
  // `user`, e `handleSubmitEvent` tentaria criar um pedido que o backend
  // (`criar-pagamento`, guard `PAGAMENTO_ONLINE_EXIGE_CONTA`) recusaria de
  // qualquer jeito — só que depois de já ter criado o PEDIDO (a recusa é na
  // função que gera a cobrança, uma chamada depois). `!authLoading`: não
  // mexe enquanto o hook de auth ainda está resolvendo a sessão inicial —
  // nesse intervalo `user` é `undefined`, não uma sessão que caiu de
  // verdade.
  useEffect(() => {
    if (!authLoading && !user && paymentMethod === "online") {
      setFormaTrocadaSemToque(true);
      setPaymentMethod("pix");
      setMetodoOnline("pix");
    }
  }, [authLoading, user, paymentMethod]);

  // Values are now passed from props to ensure consistency
  // Nunca passa dos produtos (o servidor também limita): com o carrinho que
  // encolheu e o desconto antigo ainda na tela, o total não fica negativo.
  // Compra concluída NÃO limita: o carrinho esvazia (subtotal 0) e a tela de
  // sucesso segue mostrando o desconto que valeu no pedido.
  const descontoDoCupom = appliedCoupon?.discount || 0;
  const discount = compraConcluida
    ? descontoDoCupom
    : Math.min(descontoDoCupom, subtotal);
  const finalTotal = arredondarParaCentavos(total - discount);
  // A compra VIVA (linhas do carrinho + total em centavos), atualizada a cada
  // render — irmã de `freteVivoRef`: o carrinho muda por baixo do checkout
  // quando a cliente mexe nele em outra aba ou aparelho (evento `storage`,
  // aviso ao vivo), e o envio roda na closure do clique.
  const compraVivaRef = useRef("");
  compraVivaRef.current = `${assinaturaDosItens(cart)}#${Math.round(finalTotal * 100)}`;

  // Laudo 31/08 (B2): a guarda migrou para `finalizarBloqueadoPorFrete`
  // (src/lib/guarda-de-frete.ts); o motivo e a história dela estão no
  // comentário "REGRA DO CONVIDADO", mais abaixo, junto do botão. Mora AQUI
  // porque a decisão do total zero (logo abaixo) lê o mesmo "frete fechado"
  // que trava o Finalizar — uma fonte só, nunca duas condições.
  const semFreteSelecionado =
    freteIncoerenteComDestino ||
    freteEmCotacao ||
    finalizarBloqueadoPorFrete({
      carrinhoVazio: cart.length === 0,
      freteIndefinido: ctxFreteIndefinido,
      shipping,
      temOpcaoSelecionada: !!selectedShippingOption,
    });

  // O TOTAL PARA O LEITOR DE TELA (27/11/2026): o frete se recota, o cupom
  // entra, e o Total da barra muda em silêncio — ele não é região viva. Mesma
  // régua do carrinho (`CartView`, `role="status"` só no valor), SEM spam: o
  // texto só troca quando há um total FECHADO diferente do último; "a
  // calcular" não fala, e a recotação que volta ao mesmo valor também não.
  // Enquanto recota, a região ESVAZIA (esvaziar não é anunciado): o total de
  // antes não pode ficar legível como se valesse — o preço pode ter mudado.
  // Ajuste de estado no render — o padrão do React para estado derivado, sem
  // efeito de um quadro atrasado.
  const totalFechadoParaLeitorDeTela = semFreteSelecionado
    ? null
    : `Total do pedido: ${reais(finalTotal)}. ${
        // A retirada não fala "entrega" (a linha da barra também não).
        ehRetirada && shipping === 0
          ? "Retirada na loja"
          : `Entrega: ${shipping > 0 ? reais(shipping) : "Grátis"}`
      }.`;
  const [anuncioDoTotal, setAnuncioDoTotal] = useState(() => ({
    ultimo: totalFechadoParaLeitorDeTela ?? "",
    visivel: totalFechadoParaLeitorDeTela !== null,
  }));
  if (
    totalFechadoParaLeitorDeTela !== null &&
    totalFechadoParaLeitorDeTela !== anuncioDoTotal.ultimo
  )
    setAnuncioDoTotal({ ultimo: totalFechadoParaLeitorDeTela, visivel: true });
  else if (totalFechadoParaLeitorDeTela === null && anuncioDoTotal.visivel)
    setAnuncioDoTotal({ ultimo: anuncioDoTotal.ultimo, visivel: false });
  const totalAnunciado = anuncioDoTotal.visivel ? anuncioDoTotal.ultimo : "";

  // CUPOM EM CONFERÊNCIA (dinheiro): o cupom da tela ainda não foi conferido
  // para o subtotal e a conta de AGORA — restaurado do rascunho com desconto 0,
  // ou com o subtotal que mudou depois da última conferência. Enviar assim leva
  // o total sem o desconto (ou com o antigo) e o servidor, que só tolera R$ 0,05
  // de diferença, recusa ou cria um pedido que a cliente não esperava. Resolve
  // sozinho: conferência válida ou inválida termina o estado; sem resposta da
  // rede, a cliente remove o cupom (aviso na tela) e finaliza sem ele.
  const cupomConferido = cupomConferidoRef.current;
  const cupomEmConferencia =
    !compraConcluida &&
    !!appliedCoupon &&
    !(
      cupomConferido?.code === appliedCoupon.code &&
      cupomConferido.subtotal === subtotal &&
      cupomConferido.conta === contaDoCheckout
    );

  // COMPRA QUE FECHA EM R$ 0,00 (decisão do dono, 14/10/2026): cupom que zera
  // o produto + frete grátis (ou retirada) deixa o total em zero, e o app não
  // cobra pedido sem valor (`criar-pagamento` recusa). Com total zero a tela
  // não oferece "pagar pelo app": fecha pelo caminho "na retirada/entrega".
  // A decisão é pura (src/lib/pagamento-com-total-zero.ts); com total acima de
  // zero ela devolve "nada muda" e a tela é a de sempre. `freteFechado` é o
  // MESMO `!semFreteSelecionado` do botão: total que a tela mostra como "a
  // calcular" nunca vira "sem valor a pagar".
  const totalZero = formasDePagamentoParaTotalZero({
    totalFinal: finalTotal,
    freteFechado:
      cart.length > 0 && !semFreteSelecionado && !cupomEmConferencia,
    modalidadeDaLoja: ehEntregaLocal,
    formasNaEntrega: formasNaEntregaOferecidas(config),
    paymentMethod,
  });
  // O que a cliente tinha marcado ANTES de o total zerar: se era o pagamento
  // pelo app e ela tira o cupom (total volta a ter valor), a escolha volta
  // sozinha — senão "Pix na entrega" ficaria marcado sem ela ter pedido. Só
  // volta se a escolha ainda é a que o efeito marcou (mexeu de propósito =
  // respeitada).
  const escolhaAntesDoTotalZeroRef = useRef<{
    metodoOnline: MetodoOnline;
    marcada: PaymentMethod;
  } | null>(null);
  // Caça de leitor de tela (27/11/2026): os três efeitos abaixo trocam a
  // forma de pagamento SEM toque da cliente, e a troca era muda. Ligado aqui,
  // a região do grupo de pagamento diz a forma marcada agora; o toque da
  // própria cliente numa opção desliga (ela sabe o que escolheu). Só o aviso:
  // a regra de cada efeito não muda.
  const [formaTrocadaSemToque, setFormaTrocadaSemToque] = useState(false);
  // A forma que o aviso já disse (lote 486): o aviso nasce quando a FORMA
  // muda, nunca quando só o rótulo muda (entrega vira retirada, a loja troca
  // crédito por débito) — senão o leitor repete a troca que não houve.
  // `rotulo` vazio = calado até a próxima troca de forma.
  const [formaAnunciada, setFormaAnunciada] = useState<{
    chave: string;
    rotulo: string;
  } | null>(null);
  useEffect(() => {
    if (totalZero.zerado) {
      if (totalZero.meioParaMarcar === null) return;
      if (paymentMethod === "online") {
        escolhaAntesDoTotalZeroRef.current = {
          metodoOnline,
          marcada: totalZero.meioParaMarcar,
        };
      } else if (escolhaAntesDoTotalZeroRef.current) {
        // A loja desligou a forma que o efeito tinha marcado: a "marcada"
        // acompanha, senão a volta ao app nunca reconheceria a escolha.
        escolhaAntesDoTotalZeroRef.current = {
          ...escolhaAntesDoTotalZeroRef.current,
          marcada: totalZero.meioParaMarcar,
        };
      }
      if (paymentMethod !== totalZero.meioParaMarcar)
        setFormaTrocadaSemToque(true);
      setPaymentMethod(totalZero.meioParaMarcar);
      return;
    }
    const antes = escolhaAntesDoTotalZeroRef.current;
    if (!antes) return;
    escolhaAntesDoTotalZeroRef.current = null;
    if (paymentMethod !== antes.marcada) return;
    if (authLoading || !user || !onlineLigado) return;
    setFormaTrocadaSemToque(true);
    setPaymentMethod("online");
    setMetodoOnline(antes.metodoOnline);
  }, [
    totalZero.zerado,
    totalZero.meioParaMarcar,
    paymentMethod,
    metodoOnline,
    authLoading,
    user,
    onlineLigado,
  ]);

  // TRANSPORTADORA EXIGE PAGAMENTO ANTECIPADO (regra do dono, 21/09/2026).
  // O defeito: quem escolhia "Pix na Entrega" com entrega local, voltava ao
  // carrinho e trocava o frete para uma transportadora, voltava para cá com
  // o método de entrega AINDA selecionado — e o pedido nascia prometendo
  // dinheiro na entrega para um correio de outra cidade. Este efeito cobre
  // exatamente essa transição (o estado `paymentMethod` fica STALE depois
  // de trocar a opção lá no carrinho — inclusive na ida e volta entre os
  // passos de frete e pagamento):
  //   - entrega local -> NÃO MEXE (modalidades da loja intactas);
  //   - transportadora + pagamento online ligado + conta -> AUTO-SELECIONA
  //     "online" com orientação visível (nota no grupo de pagamento);
  //   - transportadora SEM pagamento online (ou sem conta, que o online
  //     exige — P6) -> NÃO cai em fallback "na entrega": o método fica como
  //     está e quem bloqueia é a guarda `pagamentoIncompativelComFrete` no
  //     botão e no submit, com a explicação na tela.
  // O `!authLoading && user` evita o ping-pong com o efeito de cima: sem
  // conta o efeito irmão rebaixa "online" para "pix", e este aqui não pode
  // re-selecionar "online" de volta em loop — convidado com transportadora
  // fica bloqueado (com a saída de entrar na conta ou escolher entrega
  // local), que é o que a regra manda.
  useEffect(() => {
    if (!selectedShippingOption) return;
    if (ehEntregaLocal) return;
    if (paymentMethod === "online") return;
    if (!onlineLigado) return;
    if (authLoading || !user) return;
    // Total zero (14/10/2026): não existe PIX de R$ 0,00 para selecionar — o
    // Finalizar trava com a explicação própria (`totalZero.travaPor`).
    if (totalZero.zerado) return;
    setFormaTrocadaSemToque(true);
    setPaymentMethod("online");
    // Auto-seleção é sempre o PIX.
    setMetodoOnline("pix");
  }, [
    selectedShippingOption,
    ehEntregaLocal,
    paymentMethod,
    authLoading,
    user,
    totalZero.zerado,
    onlineLigado,
  ]);

  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026): a loja pode desligar a forma
  // "na entrega" que estava selecionada (pix/card/cash) entre uma tela e
  // outra — o painel do lojista, uma corrida com outra aba. Cai na PRIMEIRA
  // disponível, na ordem do contrato: "online" se logada e ligado, senão a
  // primeira forma na entrega ainda ligada. Sem NENHUMA disponível, o efeito
  // não mexe — a UI mostra o aviso de login (convidado) ou trava o
  // Finalizar (`formaDePagamentoDesligadaNaLoja`, abaixo).
  //
  // NUNCA disputa com o efeito de transportadora (de cima): guarda por
  // `!ehEntregaLocal && selectedShippingOption`, o mesmo caso que o efeito
  // irmão já possui inteiro. E NUNCA seleciona "online" para quem não tem
  // conta (`user` no cálculo de `primeiraFormaDePagamentoDisponivel`) — é
  // essa condição que impede o ping-pong com o efeito de cima (guest-forças-
  // pix): um convidado nunca chega a "online" por aqui.
  useEffect(() => {
    if (!ehEntregaLocal && selectedShippingOption) return;
    if (authLoading) return;
    if (paymentMethod === "online") return;
    // Total zero (14/10/2026): quem marca a forma é o efeito do total zero
    // (acima) — este aqui poderia escolher "online", que não cobra R$ 0,00.
    if (totalZero.zerado) return;
    // Só os dois campos que decidem (as dependências abaixo), nunca a config
    // inteira: ela muda a cada toque do realtime.
    const formasNaEntrega = formasNaEntregaOferecidas({
      formasPagamentoEntrega: config.formasPagamentoEntrega,
      pagamentoNaEntregaLiberado: config.pagamentoNaEntregaLiberado,
    });
    if (formasNaEntrega.includes(paymentMethod as "pix" | "card" | "cash")) {
      return;
    }
    const proxima = primeiraFormaDePagamentoDisponivel({
      formasNaEntrega,
      pagamentoOnlineLigado: onlineLigado,
      logado: !!user,
    });
    if (proxima) {
      setFormaTrocadaSemToque(true);
      setPaymentMethod(proxima);
      if (proxima === "online") setMetodoOnline("pix");
    }
  }, [
    config.formasPagamentoEntrega,
    // A liberação (20261655000000) muda pelo realtime sem a lista mudar.
    config.pagamentoNaEntregaLiberado,
    ehEntregaLocal,
    selectedShippingOption,
    paymentMethod,
    authLoading,
    user,
    totalZero.zerado,
    onlineLigado,
  ]);

  // O PERFIL SÓ PREENCHE O QUE A CLIENTE NÃO MEXEU. Antes, este efeito
  // sobrescrevia nome e WhatsApp com os dados da conta a CADA mudança de
  // `profile` (inclusive o mesmo perfil reemitido) e logo depois de o rascunho
  // da sessão ser restaurado: ela trocava o WhatsApp, voltava ao carrinho,
  // reabria o checkout, e o campo voltava com o do cadastro (ou vazio, se a
  // conta não tem WhatsApp). Agora o campo só recebe o valor da conta quando
  // (a) a cliente nunca digitou nele nesta montagem e (b) está vazio ou ainda
  // guarda exatamente o que a conta anterior/o carregamento anterior pôs ali
  // — o perfil que chega tarde continua preenchendo formulário vazio, e a
  // troca de conta com o formulário intocado continua seguindo a conta nova.
  const perfilVistoRef = useRef({
    name: perfilDaConta?.full_name || "",
    whatsapp: getDefaultWhatsApp(),
  });
  const camposMexidosPelaClienteRef = useRef(new Set<"name" | "whatsapp">());
  useEffect(() => {
    // `type === "change"` é a digitação da pessoa (register/Controller);
    // `setValue` e `reset` do próprio código chegam sem `type`.
    const assinatura = form.watch((_valores, { name, type }) => {
      if (type === "change" && (name === "name" || name === "whatsapp")) {
        camposMexidosPelaClienteRef.current.add(name);
      }
    });
    return () => assinatura.unsubscribe();
  }, [form]);
  // DE QUEM SÃO NOME E WHATSAPP DA TELA (dado de cliente): quando uma pessoa
  // sai e OUTRA entra no mesmo celular, a segunda não pode ver o contato da
  // primeira — o pedido sairia com o contato errado. Este efeito vem ANTES
  // do efeito do perfil (a ordem de declaração é a ordem de execução no
  // mesmo commit): primeiro limpa o que era da conta que saiu, depois o
  // perfil novo preenche o formulário já vazio.
  // - conta A → outra conta ou ninguém: nome/WhatsApp saem, as marcas "a
  //   cliente mexeu" zeram e o que estava à espera do rascunho é descartado;
  // - convidado → conta (mesma pessoa que entrou no meio da compra): o
  //   digitado fica e passa a ser dela;
  // - rascunho que esperava a autenticação (`dadosPendentesDoRascunhoRef`)
  //   só entra se for da mesma conta (ou de convidado).
  useEffect(() => {
    if (authLoading) return;
    const agora = user?.id ?? null;
    const dono = donoDosDadosRef.current;
    if (typeof dono === "string" && dono !== agora) {
      dadosDoVisitanteAlteradosEmRef.current = undefined;
      dadosPendentesDoRascunhoRef.current = null;
      enderecoDigitadoPeloVisitanteRef.current = false;
      setTemEnderecoDoVisitante(false);
      setCepDoVisitantePresente(true);
      cepAssociadoRef.current = null;
      camposEditadosAMaoRef.current.clear();
      camposMexidosPelaClienteRef.current.clear();
      perfilVistoRef.current = { name: "", whatsapp: "" };
      form.setValue("name", "");
      form.setValue("whatsapp", "");
      form.setValue("cep", "");
      form.setValue("street", "");
      form.setValue("number", "");
      form.setValue("neighborhood", "");
      form.setValue("city", "");
      form.setValue("state", "");
      form.setValue("complement", "");
    }
    donoDosDadosRef.current = agora;
    // Ao entrar numa conta (com ou sem remontar), assume a posse do rascunho
    // de visitante no armazenamento para que outra conta nunca possa lê-lo.
    if (typeof agora === "string") {
      const armazenamento = sessionStorageSeguro();
      const rascunhoSalvo = lerRascunhoDoCheckout(armazenamento);
      if (rascunhoSalvo && rascunhoSalvo.contaDosDados === null) {
        salvarRascunhoDoCheckout(armazenamento, {
          ...rascunhoSalvo,
          contaDosDados: agora,
          dadosDoVisitanteAlteradosEm: undefined,
        });
      }
    }
    const pendente = dadosPendentesDoRascunhoRef.current;
    dadosPendentesDoRascunhoRef.current = null;
    if (pendente && dadosDoRascunhoValemPara(pendente.dono, agora)) {
      const r = pendente.rascunho;
      if (rascunhoTemEnderecoDoVisitante(r)) {
        enderecoDigitadoPeloVisitanteRef.current = true;
        setTemEnderecoDoVisitante(true);
        setCepDoVisitantePresente(Boolean(r.cep));
      }
      const mexida = camposMexidosPelaClienteRef.current;
      if (r.nome && !mexida.has("name")) form.setValue("name", r.nome);
      if (r.whatsapp && !mexida.has("whatsapp")) {
        form.setValue("whatsapp", r.whatsapp);
      }
      // Endereço e CEP: só onde a pessoa ainda não escreveu nada nesse meio
      // tempo (o CEP nasce da semente do aparelho, que também conta como
      // "ainda não escreveu").
      const semente =
        localStorageSeguro().getItem("ikcous_last_shipping_cep") || "";
      const cepAtual = form.getValues("cep") ?? "";
      if (r.cep && (cepAtual === "" || cepAtual === semente)) {
        form.setValue("cep", r.cep);
        cepAssociadoRef.current = formatarCep(r.cep).limpo;
      }
      const preencherSeVazio = (
        campo: "street" | "number" | "neighborhood" | "city" | "state",
        valor: string,
      ) => {
        if (valor && !(form.getValues(campo) ?? ""))
          form.setValue(campo, valor);
      };
      preencherSeVazio("street", r.rua);
      preencherSeVazio("number", r.numero);
      preencherSeVazio("neighborhood", r.bairro);
      preencherSeVazio("city", r.cidade);
      preencherSeVazio("state", r.estado);
      if (r.complemento && !(form.getValues("complement") ?? "")) {
        form.setValue("complement", r.complemento);
      }
      if (r.notas && !notasRef.current) setNotes(r.notas);
    }
  }, [authLoading, user, form]);

  const modalidadePermiteTroco =
    !ehRetirada && (!selectedShippingOption || ehEntregaLocal);
  const dinheiroNaEntregaDisponivel =
    formasNaEntregaOferecidas(config).includes("cash");
  useEffect(() => {
    if (!storeConfigLoaded || authLoading || retomarPedidoId) return;
    const pendente = trocoPendenteDoRascunhoRef.current;
    if (pendente) {
      if (
        modalidadePermiteTroco &&
        dinheiroNaEntregaDisponivel &&
        dadosDoRascunhoValemPara(pendente.conta, contaDoCheckout)
      ) {
        // Só consome o rascunho depois de selecionar dinheiro: outra
        // execução deste efeito pode ainda ver o Pix inicial.
        if (paymentMethod !== "cash") {
          // Sem aviso: é a escolha da própria cliente voltando, não uma
          // troca contra a vontade dela (revisão Opus 27/11/2026).
          setPaymentMethod("cash");
          return;
        }
        atualizarTroco(pendente.valor, true);
      } else {
        atualizarTroco(null);
      }
    } else if (
      trocoParaRascunhoRef.current !== undefined &&
      (!modalidadePermiteTroco ||
        !dinheiroNaEntregaDisponivel ||
        paymentMethod !== "cash")
    ) {
      atualizarTroco(null);
    }
  }, [
    storeConfigLoaded,
    authLoading,
    retomarPedidoId,
    modalidadePermiteTroco,
    dinheiroNaEntregaDisponivel,
    contaDoCheckout,
    paymentMethod,
    atualizarTroco,
  ]);

  // CEP QUE JÁ VEM NA TELA, ENDEREÇO QUE NÃO VEM: o campo CEP nasce de
  // `ikcous_last_shipping_cep` (visita anterior) ou do rascunho, mas a busca só
  // saía quando a pessoa DIGITAVA — voltar ao checkout mostrava o CEP completo
  // e rua/bairro/cidade/UF vazios. Convidado, com CEP de 8 dígitos e o endereço
  // TODO vazio, a busca sai uma vez na abertura, pelo mesmo caminho da
  // digitação: `cepAssociadoRef` já foi semeado com este CEP (então nada é
  // tratado como "de outro CEP" nem apagado), `escreverCampoDoCep` respeita o
  // que a pessoa digitar enquanto a busca está em voo, e o hook cuida da
  // corrida e do tempo. Declarado DEPOIS do init e do efeito do rascunho: no
  // commit em que a config chega, os dois já rodaram e o formulário está no
  // estado final (rascunho restaurado = endereço não vazio = sem busca).
  const cepSemeadoJaBuscadoRef = useRef(false);
  useEffect(() => {
    if (!storeConfigLoaded || authLoading || !hasInitializedRef.current) return;
    if (user) return;
    if (cepSemeadoJaBuscadoRef.current) return;
    cepSemeadoJaBuscadoRef.current = true;
    const limpo = soDigitos(form.getValues("cep") ?? "");
    if (limpo.length !== 8) return;
    const enderecoVazio = CAMPOS_DO_ENDERECO_DO_CEP.every(
      (campo) => !(form.getValues(campo) ?? "").trim(),
    );
    if (!enderecoVazio) return;
    cepEmBuscaRef.current = limpo;
    void buscarCep(limpo);
    // `buscarCep` não é recriada e o resto são refs/`form` estáveis: o efeito
    // depende só de quando a config e a autenticação ficam prontas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeConfigLoaded, authLoading, user]);
  useEffect(() => {
    if (perfilDaConta) {
      const nomeDoPerfil = perfilDaConta.full_name || "";
      const whatsappDoPerfil = perfilDaConta.whatsapp
        ? formatWhatsApp(perfilDaConta.whatsapp)
        : "";
      const seguirOPerfil = (
        campo: "name" | "whatsapp",
        novo: string,
        anterior: string,
      ) => {
        const atual = form.getValues(campo) ?? "";
        const aindaEhDoPerfil = atual === "" || atual === anterior;
        if (
          !camposMexidosPelaClienteRef.current.has(campo) &&
          aindaEhDoPerfil
        ) {
          form.setValue(campo, novo, { shouldValidate: true });
        }
      };
      seguirOPerfil("name", nomeDoPerfil, perfilVistoRef.current.name);
      seguirOPerfil(
        "whatsapp",
        whatsappDoPerfil,
        perfilVistoRef.current.whatsapp,
      );
      perfilVistoRef.current = {
        name: nomeDoPerfil,
        whatsapp: whatsappDoPerfil,
      };
      form.trigger();
    } else if (user) {
      form.trigger();
    }
  }, [perfilDaConta, user, form]);

  useEffect(() => {
    if (user) {
      lerEnderecosDaConta();
    }
  }, [user, lerEnderecosDaConta]);
  // Outro aparelho pode ter editado ou apagado o endereço enquanto o app ficou
  // em segundo plano: relê ao voltar (o efeito abaixo ajusta a escolha). A tela
  // só existe montada quando é a visível, então `ativa` é sempre true.
  useReleituraDosEnderecosAoVoltar(user?.id, true, fetchAddresses);

  const handleSelectAddress = useCallback(
    (address: Address, origem: OrigemDaEscolhaDoEndereco = "cliente") => {
      setSelectedAddressId(address.id, origem);
    },
    [setSelectedAddressId],
  );

  // ENDEREÇO ESCOLHIDO QUE SAIU DA LISTA (caça 4, C3): apagado em outra tela
  // ou aparelho, o id continuava no CartContext — a tela e o frete já usavam o
  // principal (`enderecoDeEntregaEfetivo`), mas o pedido saía com o id velho e
  // o servidor o recusava. Id que não está na lista (já carregada: lista vazia
  // é "ainda não sei", nunca "apagado") cede à escolha automática.
  //
  // TROCA DO PRINCIPAL APÓS ESCOLHA AUTOMÁTICA: se o id guardado veio do
  // próprio checkout (`enderecoEscolhidoPelaCliente === false`), ele também
  // acompanha quando outro endereço vira o principal da lista. Escolha
  // explícita da cliente (`true`) ou dublê sem origem (`undefined`) segue
  // preservada enquanto existir na lista.
  useEffect(() => {
    if (addresses.length === 0) return;
    const escolhaValida =
      !!selectedAddressId && addresses.some((a) => a.id === selectedAddressId);
    const principal = addresses.find((a) => a.is_default);
    const automaticaSuperadaPeloPrincipal =
      enderecoEscolhidoPelaCliente === false &&
      !!principal &&
      principal.id !== selectedAddressId;
    if (!escolhaValida || automaticaSuperadaPeloPrincipal) {
      const defaultAddr = principal || addresses[0];
      handleSelectAddress(defaultAddr, "automatica");
    }
  }, [
    addresses,
    selectedAddressId,
    enderecoEscolhidoPelaCliente,
    handleSelectAddress,
  ]);
  // A LISTA CONFIRMADA VAZIA (27/11/2026): o efeito de cima não age com a
  // lista vazia ("ainda não sei"), mas `contaSemEnderecoSalvo` só é true
  // quando o SERVIDOR confirmou a lista vazia — aí o id é de um endereço
  // apagado (outro aparelho) e não pode ir no pedido. O #1960 fazia isto no
  // envio da retirada; o #1966 tirou esse bloco, e a entrega ficou com o id
  // velho (o banco recusava com "Endereço inválido...").
  useEffect(() => {
    if (contaSemEnderecoSalvo && selectedAddressId) setSelectedAddressId(null);
  }, [contaSemEnderecoSalvo, selectedAddressId, setSelectedAddressId]);

  // CHECKOUT-090: verificação periódica do pagamento. Nasceu como "rede de
  // segurança" contra o WebSocket do realtime cair sem avisar, mas o achado
  // 3 da revisão (16/08/2026) mostrou que no celular ela é o mecanismo
  // PRINCIPAL, não a rede de segurança: esconder a aba por ~3s já derruba a
  // liderança do realtime (useLeaderElection.ts: debounce de 300ms +
  // resignLeadership) e ~4s depois disso o canal compartilhado é removido
  // (useOrders.ts: refCount-- -> removeChannel após o debounce de 4s) — o
  // `postgres_changes` do Supabase NÃO tem replay, então o UPDATE que chegar
  // nesse intervalo (~3,3s a ~7,3s sem cobertura) está perdido para sempre.
  // No fluxo DOMINANTE (abrir o app do banco, pagar, voltar para cá) é este
  // useEffect quem descobre a confirmação, não o realtime.
  //
  // Por isso, além de reler o BANCO (nunca a edge function `criar-pagamento`,
  // que bate na API do Mercado Pago a cada chamada) a cada
  // INTERVALO_VERIFICACAO_PAGAMENTO_MS, o listener de `visibilitychange`
  // abaixo dispara a verificação IMEDIATAMENTE quando a aba volta a ficar
  // visível — sem ele o cliente esperaria o próximo tick de até 10s, ou bem
  // mais, porque o navegador aplica "intensive throttling" a timer de aba em
  // segundo plano. Fica de fora quando a aba está em segundo plano —
  // desperdício que multiplica por cliente parado — e para sozinho quando o
  // pedido é confirmado (efeito não recria o intervalo, e a limpeza do
  // anterior já rodou), quando o componente desmonta (mesma limpeza), quando
  // o `payment_status` chega a um dos quatro status TERMINAIS ('pago',
  // 'pago_apos_expirar', 'recusado', 'estornado' — ver `verificarPagamento`,
  // abaixo), ou quando o teto de TICKS (não de relógio — ver o comentário
  // grande de `TETO_TICKS_VERIFICACAO_PAGAMENTO`, no topo do arquivo) é
  // atingido — e este último só para o INTERVALO: a volta à aba continua
  // fazendo uma leitura por volta. 'expirado' continua sendo consultado normalmente, porque é o
  // único caminho até 'pago_apos_expirar'.
  //
  // ESCOPO (decidido na tarefa): só cliente LOGADO. `marketplace_orders_
  // select_policy` só concede SELECT a `authenticated` — pedido de convidado
  // tem `user_id` NULL e `anon` não tem política nenhuma, então a consulta
  // abaixo voltaria vazia (RLS) mesmo sem este `!user`. A checagem explícita
  // evita gastar uma consulta por 10s sabendo de antemão que ela nunca pode
  // confirmar nada, e documenta a decisão em vez de depender do RLS calado.
  useEffect(() => {
    if (!pedidoAcompanhado || statusPagamentoPix || !user?.id) return;

    let parado = false;
    // Conta ticks do INTERVALO, não invocações de verificarPagamento — a
    // chamada extra do visibilitychange (abaixo) não é uma passagem do
    // relógio programado, é uma verificação avulsa disparada por um evento
    // do usuário. Contar as duas juntas faria quem alterna de aba com
    // frequência esgotar o teto bem antes dos 60 min reais de vida.
    let ticks = 0;
    // Uma consulta em voo por vez por tela de pagamento (Escala 300):
    // - "intervalo": pula se já há consulta em voo (não empilha em 3G);
    // - "visibilidade": não interrompe "imediata", mas aborta consulta anterior
    //   de intervalo/visibilidade (mata socket zumbi em 3G/segundo plano);
    // - "imediata" ("Já paguei — verificar" e realtime C6/L1b): aborta qualquer
    //   consulta anterior e abre leitura fresca imediatamente.
    let consultaAtual: {
      controle: AbortController;
      origem: "intervalo" | "visibilidade" | "imediata";
    } | null = null;

    const verificarPagamento = async (
      origem: "intervalo" | "visibilidade" | "imediata",
    ): Promise<ResultadoDaLeituraPix> => {
      if (parado) return;
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }

      if (origem === "intervalo") {
        if (consultaAtual !== null) return;
      } else if (origem === "visibilidade") {
        if (consultaAtual?.origem === "imediata") return;
        consultaAtual?.controle.abort();
      } else {
        consultaAtual?.controle.abort();
      }

      const controle = new AbortController();
      const estaConsulta = { controle, origem };
      consultaAtual = estaConsulta;

      // C6 (P1): o número desta leitura sai ANTES do `await` — é a cerca
      // contra a leitura que saiu antes do aviso da tentativa e chega depois.
      const leitura = ++leiturasDaVagaRef.current;
      let aoAbortar: (() => void) | undefined;
      try {
        const consulta = supabase
          .from("marketplace_orders")
          .select(
            "payment_status, expires_at, gateway_payment_id, status, metodo_online, parcelas",
          )
          .eq("id", pedidoAcompanhado);
        const comSinal =
          typeof consulta.abortSignal === "function"
            ? consulta.abortSignal(controle.signal)
            : consulta;
        const promessaDaConsulta = Promise.resolve(
          (comSinal ?? consulta).single(),
        );
        const consultaCancelavel = new Promise<
          Awaited<typeof promessaDaConsulta>
        >((resolve, reject) => {
          if (controle.signal.aborted) {
            reject(erroDeConsultaSemResposta());
            return;
          }
          aoAbortar = () => reject(erroDeConsultaSemResposta());
          controle.signal.addEventListener("abort", aoAbortar, { once: true });
          promessaDaConsulta.then(resolve, reject);
        });
        const { data, error, status } = await aguardarComPrazo(
          consultaCancelavel,
          PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
          () => erroDeConsultaSemResposta(),
        );

        if (parado || controle.signal.aborted) return;
        if (status === 401 || ehRecusaDeTokenDoPostgrest(error?.code)) {
          if (leitura === leiturasDaVagaRef.current) {
            setPedidoComSessaoRecusada(pedidoAcompanhado);
          }
          return "sessao_vencida" as const;
        }
        if (error || !data) return;
        if (leitura === leiturasDaVagaRef.current)
          setPedidoComSessaoRecusada(null);

        // Ver o comentário do estado `statusPagamentoPix`, acima: os dois
        // status são finais e mutuamente exclusivos.
        // Um cancelamento da loja não apaga o pagamento, mas impede a
        // confirmação que promete separar o pedido. O pagamento após expirar
        // continua com seu próprio aviso: a reserva já venceu nesse caso.
        if (data.status === "cancelled" && data.payment_status === "pago") {
          setStatusPagamentoPix("pedido-cancelado");
          return true;
        }
        if (data.payment_status === "pago") {
          setParcelamentoConfirmado(parcelamentoDoCreditoPago(data));
          setStatusPagamentoPix((atual) =>
            atual === "pedido-cancelado" ? atual : "confirmado",
          );
          return true;
        }
        if (data.payment_status === "pago_apos_expirar") {
          setParcelamentoConfirmado(parcelamentoDoCreditoPago(data));
          setStatusPagamentoPix("fora-do-prazo");
          return true;
        }

        // F1: o pedido morto no servidor — mesma definição de "fechado" que a
        // regra L1, abaixo, usa para o cartão (que não é tocada por isto).
        if (
          data.payment_status === "expirado" ||
          (data.payment_status === "aguardando" && data.status === "cancelled")
        ) {
          setPedidoMortoNoServidorId(pedidoAcompanhado);
        }

        // C6 (P1, achado B1): a tentativa de cartão terminou sem pagamento.
        //
        // INVARIANTE de que esta regra depende (mudança obrigatória 3 do
        // revisor financeiro): só a RPC `liberar_cobranca_do_pedido` esvazia a
        // vaga (`gateway_payment_id`), e só por prova (order recusada,
        // cancelada ou expirada no Mercado Pago) ou por cancelamento confirmado
        // (o ramo f do `criar-pagamento`, que o cliente pediu ao tocar "Pagar
        // com PIX"). Qualquer escrita futura que esvazie a vaga por outro
        // motivo QUEBRA esta regra: a tela mostraria "não foi concluído" — e
        // ofereceria outro cartão ou PIX — para um cartão que pode estar vivo.
        //
        // Por isso a regra exige as quatro coisas juntas:
        // - a tentativa armada é DESTE pedido (chave pedido + token de cerca);
        // - esta leitura SAIU depois do aviso da tentativa — o servidor grava a
        //   order na vaga ANTES de responder o 200 com o `paymentId`, então só
        //   uma leitura posterior ao aviso prova que a vaga foi esvaziada
        //   depois da order (cerca: a leitura velha nunca encerra nada);
        // - o pedido ainda espera pagamento (`aguardando` + `pending`) — vaga
        //   vazia num pedido expirado ou cancelado não é recusa;
        // - a vaga está vazia de fato (`null`; ausente não conta).
        const cartao = cartaoEmCursoRef.current;
        if (
          cartao !== null &&
          cartao.orderId === pedidoAcompanhado &&
          leitura > cartao.desdeLeitura &&
          data.payment_status === "aguardando" &&
          data.status === "pending" &&
          data.gateway_payment_id === null
        ) {
          cartaoEncerradoRef.current = {
            orderId: cartao.orderId,
            paymentId: cartao.paymentId,
          };
          setCartaoEncerrado({
            orderId: cartao.orderId,
            paymentId: cartao.paymentId,
          });
        }

        // Lacuna L1 (02/10/2026): a tentativa terminou sem pagamento e DEPOIS
        // o pedido fechou — a varredura `expirar_pedidos_vencidos` (20261186)
        // grava `expirado`/`cancelled` sem tocar a vaga, ou o pedido foi
        // cancelado. Sem esta regra a tela ficava presa em "Confirmando com o
        // banco…" (a regra do C6, acima, exige `aguardando` + `pending`).
        //
        // Por que isto PROVA que o cartão morreu antes do fechamento: só a RPC
        // `liberar_cobranca_do_pedido` esvazia a vaga, por prova, e ela EXIGE
        // `payment_status = 'aguardando'` (20261176000000) — depois de expirado
        // ninguém esvazia. A expiração e o cancelamento não tocam a vaga, e o
        // cartão VIVO segura a expiração (20261186) com o id NA vaga: nunca
        // casa com vaga vazia.
        //
        // As guardas, juntas:
        // - a tentativa é DESTE pedido e esta leitura saiu depois do aviso dela
        //   (a MESMA cerca do C6 — mantida mesmo sendo redundante aqui: uma
        //   leitura velha não vê `expirado` de um pedido que ainda aceitou o
        //   cartão), OU é a tentativa que o C6 já encerrou (L1b);
        // - vaga vazia de fato (`null`; ausente não conta);
        // - pedido fechado: `expirado`, ou `aguardando` + `cancelled`;
        // - o pedido NÃO tem cobrança incerta (houve tentativa de desfecho
        //   desconhecido: a tela não afirma nada sobre ela).
        // O texto nunca diz "nada foi cobrado" — a prova é sobre ESTA
        // tentativa, não sobre o que o banco mostra ao cliente. E a verificação
        // continua: um `pago_apos_expirar` tardio ainda troca a tela (acima).
        const tentativaProvada =
          (cartao !== null &&
            cartao.orderId === pedidoAcompanhado &&
            leitura > cartao.desdeLeitura) ||
          cartaoEncerradoRef.current?.orderId === pedidoAcompanhado;
        const expirou = data.payment_status === "expirado";
        const cancelado =
          data.payment_status === "aguardando" && data.status === "cancelled";
        if (
          tentativaProvada &&
          data.gateway_payment_id === null &&
          (expirou || cancelado) &&
          pedidoComCobrancaIncertaRef.current !== pedidoAcompanhado
        ) {
          setErroPagamento((atual) =>
            // O terminal que já está na tela GANHA (revisão financeira do
            // desenho L1): um 409 "pode ter sido cobrado", ou qualquer outra
            // frase definitiva da edge, nunca vira "não foi concluído".
            atual?.categoria === "terminal"
              ? atual
              : {
                  mensagem: expirou
                    ? MENSAGEM_CARTAO_NAO_CONCLUIDO_PRAZO_ACABOU
                    : MENSAGEM_CARTAO_NAO_CONCLUIDO_PEDIDO_CANCELADO,
                  categoria: "terminal",
                  cartaoEmAnalise: false,
                  semCobranca: false,
                  anunciar: true,
                },
          );
        }

        // Recusa e estorno encerram este código: não há confirmação a esperar.
        if (
          data.payment_status === "recusado" ||
          data.payment_status === "estornado"
        ) {
          setStatusPagamentoPix("nao-concluido");
          parado = true;
          clearInterval(intervalId);
          return;
        }

        // `data.expires_at` continua sendo LIDO (é o único caminho até
        // 'pago_apos_expirar'), mas não decide mais quando parar — ver o
        // comentário grande de `TETO_TICKS_VERIFICACAO_PAGAMENTO`, no topo do
        // arquivo, sobre por que comparar com o relógio do cliente é o mesmo
        // defeito por outra porta.
      } catch {
        controle.abort();
        return;
      } finally {
        if (aoAbortar) {
          controle.signal.removeEventListener("abort", aoAbortar);
        }
        if (consultaAtual === estaConsulta) {
          consultaAtual = null;
        }
      }
    };

    const intervalId = setInterval(() => {
      ticks += 1;
      // Teto de segurança por TICKS, nunca por `expires_at`/`Date.now()`
      // (ver o comentário grande de `TETO_TICKS_VERIFICACAO_PAGAMENTO`, no
      // topo do arquivo). REGRESSÃO corrigida na 3ª revisão (16/08/2026):
      // gravar `parado = true` de forma SÍNCRONA aqui, logo após disparar
      // `verificarPagamento()`, acontecia ANTES da consulta ao Supabase
      // resolver — `verificarPagamento` suspende no primeiro `await`, e
      // `await` sempre cede pelo menos um microtask antes de voltar. Como o
      // guard de `verificarPagamento` é `if (parado || error || !data)
      // return;`, a resposta do último tick era descartada em 100% dos
      // casos, mesmo quando ela trazia `payment_status: 'pago'`. Anexar o
      // corte ao `.finally()` da PRÓPRIA chamada garante que `parado` só
      // vira `true` depois que `verificarPagamento` já consumiu a resposta
      // deste tick — o teto continua parando no mesmo tick de antes, só que
      // sem descartar o resultado que o motivou.
      //
      // `tickDesteCiclo` congela o contador ANTES da chamada, e o `.finally()`
      // compara ele — não o `ticks` compartilhado (achado da 5ª revisão). Sob
      // latência de consulta MAIOR que o intervalo de 10 s, o `ticks` mutável
      // reintroduziria o mesmo defeito com janela pequena: o tick 359 dispara
      // a consulta A, 10 s depois o tick 360 incrementa `ticks` e dispara a
      // consulta B, A resolve e seu `finally` lê `ticks === 360` e grava
      // `parado = true` — e B chega com 'pago' para ser descartada. Com o
      // valor congelado, cada corte pertence à sua própria chamada. Não se
      // perde robustez: os ticks seguintes também satisfazem a condição, então
      // uma consulta pendurada não impede o corte.
      //
      // O teto só para o INTERVALO — NÃO grava `parado` (achado r24-q,
      // 06/11/2026). `parado` desliga também as leituras avulsas (volta à aba
      // e realtime): com cartão em análise por mais de 1 h, a cliente voltava
      // à aba, nenhuma leitura saía, e a tela ficava em "Confirmando seu
      // pedido…" com o pedido já pago. Cada leitura avulsa nasce de uma ação
      // dela (ou de um evento do realtime), então não vira polling contínuo.
      // `parado` fica para desmontagem, 'recusado'/'estornado' e a cerca do
      // `await`.
      const tickDesteCiclo = ticks;
      verificarPagamento("intervalo").finally(() => {
        if (tickDesteCiclo >= TETO_TICKS_VERIFICACAO_PAGAMENTO) {
          clearInterval(intervalId);
        }
      });
    }, INTERVALO_VERIFICACAO_PAGAMENTO_MS);

    // Achado 3 da revisão: dispara a verificação NA HORA em que a aba volta
    // a ficar visível, em vez de esperar o próximo tick do intervalo acima.
    // `verificarPagamento` já se protege sozinha (checa `document.
    // visibilityState` e `parado` no topo), então só precisa ser chamada —
    // as mesmas guardas de parada valem aqui.
    const aoVoltarAFicarVisivel = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        void verificarPagamento("visibilidade");
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", aoVoltarAFicarVisivel);
    }
    // O realtime e a verificação manual do Pix pedem a mesma leitura
    // avulsa, sem contar como tick do intervalo.
    const lerAgora = (pedidoEsperado?: string) =>
      pedidoEsperado === undefined || pedidoEsperado === pedidoAcompanhado
        ? verificarPagamento("imediata")
        : undefined;
    lerAVagaAgoraRef.current = lerAgora;

    return () => {
      parado = true;
      consultaAtual?.controle.abort();
      consultaAtual = null;
      if (lerAVagaAgoraRef.current === lerAgora)
        lerAVagaAgoraRef.current = null;
      clearInterval(intervalId);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", aoVoltarAFicarVisivel);
      }
    };
  }, [pedidoAcompanhado, statusPagamentoPix, user?.id]);

  if (authLoading) {
    trocoVivoRef.current = null;
    return (
      // `min-h-dvh` (era min-h-screen): mesma altura de tela cheia, mas
      // estável no celular — o 100vh sobe/desce quando a barra do navegador
      // aparece e some, e o spinner pulava de lugar durante o carregamento.
      <div className="flex min-h-dvh items-center justify-center bg-white lg:min-h-0">
        <div className="size-12 animate-spin rounded-full border-4 border-zinc-100 border-t-zinc-900" />
      </div>
    );
  }

  // Remove !user early return to allow guest checkout UI to render
  // if (!user) return null; // Wait for redirect

  // `discount` e `finalTotal` moraram aqui; subiram para antes dos efeitos de
  // pagamento (a decisão do total zero precisa deles, e os efeitos rodam antes
  // do retorno antecipado de `authLoading`).

  const isValid = form.formState.isValid;

  // REGRA DO CONVIDADO (decisão do Gabriel, 30/08/2026 — laudo caça-bugs
  // Savy, achado 3): convidado só compra com ENTREGA LOCAL; envio para outra
  // cidade exige conta. Sem cadastro não existe rastreio honesto do pedido
  // (o OTP precisa de e-mail, que o convidado não dá). A decisão final do
  // frete é do servidor; esta checagem é o portão da tela, espelhando
  // `is_local_cep` do banco via `cepEhLocal`. Sem CEP de origem configurado
  // a regra fica silenciosa — sem origem o próprio `semFreteSelecionado`
  // já trava o pedido, e o aviso aqui diria a mentira errada.
  const cepDoConvidado = form.watch("cep");
  // Achado CheckoutView-1381: a mesma ressalva do efeito irmão
  // (CheckoutView.tsx:832 — "CEP parcial é digitação em curso, decidir com
  // ele inventaria 'local' ou 'fora da cidade' no primeiro dígito") faltava
  // aqui. Sem ela, `cepEhLocal` comparava os 5 primeiros dígitos contra um
  // CEP de 1 dígito ("3"), batia falso, e o convidado da PRÓPRIA cidade via
  // o aviso "fora da cidade" antes de terminar de digitar.
  const convidadoForaDaCidade =
    !user &&
    !!config.originCep &&
    !!cepDoConvidado &&
    soDigitos(cepDoConvidado).length === 8 &&
    !cepEhLocal(config.originCep, cepDoConvidado, config.localCepRange) &&
    // "COMO ENTREGO NA MINHA CIDADE" (16/10/2026): em "Só retiro" a retirada
    // vale para QUALQUER CEP e a RPC do pedido aceita o convidado nesse caso
    // (`v_retirada_livre`) — não há entrega fora da cidade para exigir conta.
    // Só vale com a retirada MARCADA: sem ela (ou com a "Entrega Local" velha
    // de um app/cache antigo, ou uma transportadora) a regra segue inteira.
    !retiradaLivreParaQualquerCep(config, selectedShippingOption?.id);

  // Loja que só entrega na região dela (mesmo sinal da recusa `fora_da_area`
  // da edge: cobertura local com entrega própria ligada): criar conta não muda
  // nada, a calculadora já diz o motivo — a oferta de conta seria enganosa.
  const lojaSoEntregaNaRegiao =
    config.shippingCoverage === "local" &&
    modoDaEntregaNaCidade(config) !== "so_retiro";

  // O AVISO "entrega fora da cidade é só com conta" (r57-c): só o BLOCO, nunca o
  // portão do botão (`convidadoForaDaCidade` segue travando o Finalizar). Em
  // "Só retiro" a calculadora oferece a retirada e nunca a marca sozinha, então
  // o visitante de outro CEP via o aviso — e o convite para criar conta —
  // ANTES de tocar na retirada, numa loja que nem entrega em lugar nenhum. A
  // regra de conta não existe para esse visitante: basta tocar na retirada (o
  // botão segue apagado até lá, e a seção de entrega já pede "escolha uma
  // opção"). Com uma opção que NÃO é a retirada marcada (transportadora, ou a
  // "Entrega Local" velha de cache antigo) o aviso continua inteiro.
  const mostrarAvisoDeConta =
    convidadoForaDaCidade &&
    !lojaSoEntregaNaRegiao &&
    !(modoDaEntregaNaCidade(config) === "so_retiro" && !selectedShippingOption);

  // TETO DE UNIDADES DO VISITANTE (caça 11-A #2, migration 20261394000000): sem
  // conta o pedido aceita até 10 unidades SOMADAS (o banco soma as linhas), e o
  // visitante só descobria no último toque. Avisa antes, com a frase do banco.
  // Quem tem conta não tem esse teto; visitante nunca paga online (P6).
  const convidadoComUnidadesDemais =
    !user &&
    cart.reduce((soma, item) => soma + item.quantity, 0) >
      LIMITE_DE_UNIDADES_DO_VISITANTE;

  // TETO DE LINHAS DO PEDIDO (migration 20261696000000): o banco recusa mais de
  // 100 linhas com "Quantidade inválida para um dos itens.", que não diz o
  // motivo. O carrinho já não deixa passar de 100, mas um carrinho SALVO antes
  // disso (aparelho velho, ou duas listas juntadas ao entrar na conta) pode
  // chegar aqui com mais: avisa e trava o Finalizar, sem apagar nem cortar nada.
  // Vale para visitante e para quem tem conta.
  const carrinhoComLinhasDemais = cart.length > MAX_LINHAS_DO_CARRINHO;

  // GUARDA DE FRETE DO FINALIZAR — a história e o que vale hoje.
  // Origem (18/08/2026): a `calculate-shipping` passou a recusar cotar quando a
  // loja não configurou o CEP de origem, e o botão só olhava `isValid` (a
  // validade do FORMULÁRIO), nunca a existência de uma opção de frete. Sem
  // opção selecionada, `shipping` (o `shippingFee` do CartContext) cai para
  // `config.shippingFee`: a tela mostrava e tentava fechar um total com um
  // frete sem entrega correspondente. O servidor NÃO tem esse fallback:
  // `create_marketplace_order_v24` recusa pedido sem opção de entrega
  // ("Escolha uma opção de entrega antes de finalizar o pedido.") e nunca
  // inventa frete — a guarda abaixo existe para o botão nem deixar tentar.
  //
  // Hoje a regra mora em `finalizarBloqueadoPorFrete` (src/lib/guarda-de-frete.ts,
  // laudo 31/08, B2): função pura, testada com o par mutante-killer. Com o
  // carrinho cheio, ela bloqueia sempre que NÃO há opção de frete selecionada;
  // os argumentos `shipping` e `freteIndefinido` já não decidem nada. No
  // CartContext a conta ficou assim: com o carrinho cheio e sem opção escolhida,
  // `freteIndefinido` é verdadeiro e `freteGratis` é falso (o `shippingFee` vira
  // o fallback acima); frete grátis é o preço FINAL da opção escolhida ser zero
  // (`precoFinalDaOpcao`) — não existe frete grátis sem opção selecionada.
  // (`semFreteSelecionado` subiu para antes dos efeitos de pagamento — ver
  // o comentário "COMPRA QUE FECHA EM R$ 0,00", acima dos efeitos.)

  // A outra guarda de frete (regra do dono, 21/09/2026): a modalidade do
  // frete tem de combinar com o meio de pagamento — transportadora exige
  // "online". Função pura em `src/lib/guarda-de-frete.ts` pelo mesmo motivo
  // da `finalizarBloqueadoPorFrete`: regra de dinheiro se discrimina em unit
  // test. Vale no BOTÃO (abaixo) e no submit (`handleSubmitEvent`), porque o
  // `disabled` do DOM não protege quem chama o handler por outro caminho.
  const pagamentoIncompativel = pagamentoIncompativelComFrete({
    temOpcaoSelecionada: !!selectedShippingOption,
    ehEntregaLocal,
    paymentMethod,
    pagamentoOnlineLigado: onlineLigado,
  });

  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026): o segundo eixo — a loja
  // desligou pix/card/cash na entrega DEPOIS de a tela ter selecionado essa
  // forma (o efeito de fallback, acima, corrige na maioria dos casos, mas
  // não troca se não houver PARA ONDE ir — convidado numa loja só "online").
  // Função pura em `src/lib/guarda-de-frete.ts`, mesmo motivo de
  // `pagamentoIncompativelComFrete`: regra de dinheiro se discrimina em unit
  // test, não colada num componente inteiro.
  const formaDePagamentoDesligada = formaDePagamentoDesligadaNaLoja({
    paymentMethod,
    formasNaEntrega: formasNaEntregaOferecidas(config),
  });

  // Achado 1 do BLOQUEANTE (12/09/2026): `finalTotal` sempre soma `shipping`
  // com fallback 0 quando `ctxFreteIndefinido` (lido do `useCart`, no topo) — então SEM
  // cotação válida `finalTotal` já é "produtos, frete zero", nunca "produtos,
  // frete desconhecido". A linha de Entrega ganhou "a calcular", mas o Total
  // (painel e barra de baixo) continuava mostrando esse número fechado, e o
  // pedido do dono é TOTAL = produtos + frete: com frete indefinido não há
  // total fechado para mostrar. Fonte ÚNICA usada pelos dois lugares — não
  // mexe em `finalizarBloqueadoPorFrete` nem no CartContext, só na exibição.
  const totalExibido = semFreteSelecionado ? null : finalTotal;
  const podePagarNaEntrega = !selectedShippingOption || ehEntregaLocal;
  // A LOJA NOVA AINDA SEM COMO RECEBER PEDIDO (lote 746, 29/11/2026): sem
  // pagamento pelo app e com o pagamento na entrega pendente (20261655000000),
  // ou sem como entregar. A mesma regra do aviso do carrinho
  // (`AvisoLojaSePreparando`) — o "Comprar agora" chega aqui sem passar por
  // ele. A frase entra no lugar do grupo de pagamento e o Finalizar trava: sem
  // isto o convidado lia "entre na sua conta — o pagamento é feito pelo app" e,
  // logado, achava uma lista vazia.
  const lojaSePreparando = lojaAindaNaoRecebePedido(
    fatosDoPedidoPossivel(config, onlineLigado),
  );
  const totalEmCentavos = Math.round(finalTotal * 100);
  const mostraTroco =
    podePagarNaEntrega &&
    !ehRetirada &&
    totalEmCentavos > 0 &&
    paymentMethod === "cash" &&
    !formaDePagamentoDesligada;
  const solicitaTroco = mostraTroco && valorParaTroco !== null;
  const valorParaTrocoEmCentavos = solicitaTroco
    ? lerValorParaTrocoEmCentavos(valorParaTroco)
    : Number.NaN;
  let avisoDeTroco = "";
  let prefixoDeTroco = "";
  if (solicitaTroco) {
    if (
      Number.isNaN(valorParaTrocoEmCentavos) ||
      valorParaTrocoEmCentavos <= 0
    ) {
      avisoDeTroco =
        "Informe um valor em reais para o troco, com até 9 dígitos antes dos centavos.";
    } else if (
      valorParaTrocoEmCentavos < totalEmCentavos ||
      (valorParaTrocoEmCentavos === totalEmCentavos && !troco?.restaurado)
    ) {
      avisoDeTroco = troco?.restaurado
        ? "O valor não cobre o total. Corrija o valor para o troco."
        : "Informe um valor maior que o total do pedido.";
    } else if (valorParaTrocoEmCentavos > totalEmCentavos) {
      const pagamento = reais(valorParaTrocoEmCentavos / 100);
      const troco = reais((valorParaTrocoEmCentavos - totalEmCentavos) / 100);
      prefixoDeTroco = `Troco para ${pagamento} (levar ${troco})`;
    }
  }
  const espacoDaObservacao =
    LIMITE_DA_OBSERVACAO - (prefixoDeTroco ? prefixoDeTroco.length + 1 : 0);
  const notaSeraCortada =
    !!prefixoDeTroco && notes.trim().length > espacoDaObservacao;
  // null: sem solicitação; vazio: dinheiro exato; aviso: valor inválido.
  // O envio em andamento não pode confundir dinheiro exato com insuficiente.
  const trocoNesteRender = solicitaTroco
    ? avisoDeTroco || prefixoDeTroco
    : null;
  trocoVivoRef.current = trocoNesteRender;

  // A loja não tem de onde despachar (sem CEP de origem): o frete não será
  // calculado pelo app, e quem resolve é a loja, não a cliente. Com
  // `configIndisponivel`, a leitura da configuração falhou e não dá para
  // afirmar que a loja ainda não calcula o frete.
  const freteSemOrigemNaConfig =
    semFreteSelecionado && ctxFreteIndefinido && !config.originCep?.trim();
  const lojaConfigurandoOFrete = !configIndisponivel && freteSemOrigemNaConfig;
  const configDaLojaIndisponivelSemFrete =
    configIndisponivel && freteSemOrigemNaConfig;
  const fraseDaLojaSemFrete = lojaTemWhatsapp(config.whatsappNumber)
    ? FRASE_LOJA_SEM_FRETE
    : FRASE_LOJA_SEM_FRETE_E_SEM_CONTATO;

  // A BARRA DE BAIXO TEM SEMPRE O MESMO FORMATO, QUALQUER QUE SEJA O ESTADO DO
  // FRETE (pedido do dono, celular real, 22/10/2026): antes, a ESPERA da
  // cotação virava uma linha vermelha embaixo do botão, a barra crescia e
  // encolhia, e a página pulava junto (a altura da barra é o espaço reservado
  // no fim da página). Espera não é erro. Agora a barra só troca o TEXTO da
  // linha Entrega e do Total, sem nunca ganhar nem perder uma linha; o motivo
  // de uma trava que a cliente resolve mora na seção de entrega, onde ela age.
  // Só APRESENTAÇÃO: as condições que travam o Finalizar (`semFreteSelecionado`
  // e `botaoFinalizarDesabilitado`) não mudam.
  const barraCalculandoOFrete = freteEmCotacao && !lojaConfigurandoOFrete;
  // Há destino e a cotação não está em voo: o motivo (escolher uma opção, o
  // erro com "Tentar de novo", "nenhuma opção") está na seção de entrega.
  const freteComMotivoNaSecao =
    semFreteSelecionado &&
    !lojaConfigurandoOFrete &&
    !freteEmCotacao &&
    !!cepDoDestinoDaCotacao;
  // Erro e "nenhuma opção" já têm o texto PRÓPRIO dentro da calculadora; só
  // falta dizer "escolha uma" quando há opções e nenhuma está marcada — e isso
  // só é verdade com a cotação `pronto`: um status velho ("ocioso"/
  // "sem-destino") de um instante antes da cotação não pode piscar o motivo.
  const escolhaDeFreteNaSecao =
    freteComMotivoNaSecao && statusDoFrete === "pronto";
  const buscandoEnderecoDaEntrega =
    !user &&
    !ehRetirada &&
    isSearchingCep &&
    cepEmBuscaRef.current === soDigitos(cepDigitadoNoFormulario ?? "");
  const fraseDaBuscaDoCep = "Buscando o endereço do CEP…";
  // O que o leitor de tela ouve, na MESMA região `status` da barra (escondida,
  // sem custo de altura): antes um `role="alert"` falava estes motivos (laudo
  // de acessibilidade 03/09, achado 9); eles saíram da barra, a voz não pode
  // sair junto. `status` (educado), nunca `alert`: espera não é falha.
  // Durante a busca, só a região do endereço anuncia a espera.
  const avisoDoFreteParaLeitorDeTela = buscandoEnderecoDaEntrega
    ? ""
    : lojaConfigurandoOFrete
      ? fraseDaLojaSemFrete
      : barraCalculandoOFrete
        ? "Calculando o frete do endereço de entrega..."
        : escolhaDeFreteNaSecao
          ? "Escolha uma opção de frete para continuar"
          : freteComMotivoNaSecao && statusDoFrete === "vazio"
            ? "Nenhuma opção de entrega para este endereço. Combine a entrega com a loja."
            : "";

  // Sem endereço de entrega, o card "Entrega" e o aviso de "Seus dados" JÁ dizem
  // isso no alto da tela. Repetir em vermelho na barra do Finalizar só a
  // engordava (pedido do dono, 22/10/2026): o texto fica na página só para o
  // leitor de tela (continua explicando o botão apagado), sem ocupar a barra.
  // Sem destino: nada para cotar, e o frete está travado por isso.
  const semDestinoDeEntrega =
    semFreteSelecionado && !freteEmCotacao && !cepDoDestinoDaCotacao;
  const avisoDeFreteSoParaLeitorDeTela =
    semDestinoDeEntrega && !lojaConfigurandoOFrete;

  // `SaidaDaRecusa` promete, por escrito, que `conferir_antes` nunca oferece
  // "tentar de novo" — é o caso em que não se sabe se o pedido nasceu, e
  // repetir debita estoque duas vezes e queima cupom de uso único. Mas o
  // painel só CONTROLA o próprio botão; o "Finalizar Pedido" ficava livre ao
  // lado dele, e a pessoa clicava de novo sem ler o aviso. Travar o botão
  // ENQUANTO o painel está na tela fecha essa porta sem fechar de vez: quem
  // sabe que o pedido não nasceu fecha o painel (`onFechar`) e o botão volta
  // sozinho. Em `tentar_de_novo` o botão continua livre de propósito — ali o
  // reenvio manual É a saída desenhada.
  const aguardandoConferenciaDaRecusa =
    recusaDoUltimoClique?.acao === "conferir_antes" ||
    recusaDoUltimoClique?.acao === "reenviar_mesma_compra";

  // Fonte ÚNICA da condição de "Finalizar Pedido" apagado. Antes desta
  // constante, o `disabled` do botão e o `cn(...)` que decide a APARÊNCIA
  // dele repetiam a mesma expressão em dois lugares — e as duas estavam
  // ERRADAS JUNTAS: nenhuma incluía `aguardandoConferenciaDaRecusa`, porque
  // nenhuma foi lembrada quando o painel `SaidaDaRecusa` entrou. A razão de
  // existir esta constante é PROSPECTIVA, não o relato de uma divergência
  // que já aconteceu: duas cópias da mesma condição divergem no primeiro
  // requisito novo que precisa ser lembrado nos dois lugares — e foi
  // exatamente isso que acabou de acontecer aqui. Com um nome só, a próxima
  // exigência entra num lugar, não em dois.
  const botaoFinalizarDesabilitado =
    buscandoEnderecoDaEntrega ||
    entregaSemEnderecoDaConta ||
    cart.length === 0 ||
    !!aplicandoCupom ||
    cupomEmConferencia ||
    leituraDaRetomadaPendente ||
    !isValid ||
    isSubmitting ||
    semFreteSelecionado ||
    isOffline ||
    aguardandoConferenciaDaRecusa ||
    convidadoForaDaCidade ||
    convidadoComUnidadesDemais ||
    carrinhoComLinhasDemais ||
    pagamentoIncompativel ||
    formaDePagamentoDesligada ||
    lojaSePreparando ||
    !!avisoDeTroco ||
    totalZero.bloqueiaFinalizar;
  const faltaEnderecoDaConta =
    entregaSemEnderecoDaConta &&
    !addressesLoading &&
    (enderecosLidosDaConta === user?.id || enderecosNaoCarregaram);
  // Com a identificação recolhida, o botão cinza precisa apontar o campo
  // pendente na própria barra, sem afrouxar a validação do pedido.
  const pendenciaDeIdentificacao =
    !isValid || faltaEnderecoDaConta
      ? faltaNome
        ? "Informe seu nome para finalizar"
        : faltaWhatsapp
          ? "Informe seu WhatsApp para finalizar"
          : faltaCpf
            ? "Informe o CPF de quem recebe para finalizar"
            : faltaEnderecoDaConta
              ? enderecosNaoCarregaram
                ? "Não carregamos seus endereços para finalizar"
                : "Cadastre um endereço de entrega para finalizar"
              : resumoSoComCep && !enderecoConvidadoCompleto
                ? ehRetirada
                  ? "Informe o CEP para finalizar"
                  : "Complete o endereço de entrega para finalizar"
                : "Confira seus dados e entrega para finalizar"
      : null;

  // CUPOM NÃO MUDA COM O PEDIDO SAINDO (caça 4, C4): o pedido leva o desconto
  // do instante do toque em "Finalizar"; aplicar ou tirar cupom depois só
  // mudaria a tela, não o que foi enviado. Olha a trava síncrona, não o estado
  // (que chega um render depois do toque).
  const envioEmCurso = () => travaDeEnvioRef.current.estaFechada();

  const handleRemoveCoupon = () => {
    if (envioEmCurso()) return;
    // Quem remove o cupom escolhe: o do rascunho que esperava a conta não volta depois.
    cupomPendenteDoRascunhoRef.current = null;
    cupomConferidoRef.current = null;
    ultimaConferenciaDoCupomRef.current = 0;
    // Cupom em conferência (rede lenta) fica para trás: a resposta dele, quando
    // chegar, é descartada, e a trava solta — senão o cupom tirado de propósito
    // (ou o outro, que ela tocou antes de tirar) se aplicaria sozinho.
    aplicacaoDoCupomEmVooRef.current = null;
    setConferenciaDoCupomFalhou(false);
    setCupomRemovidoAuto(null);
    setAplicandoCupom(null);
    setAppliedCoupon(null);
    esquecerCupomDoRascunho();
    setCouponError("");
  };

  const tentarConferirCupomDeNovo = () => {
    if (envioEmCurso() || !cupomEmConferencia) return;
    setConferenciaDoCupomFalhou(false);
    setCouponError((atual) =>
      atual === AVISO_CUPOM_SEM_CONFERENCIA ? "" : atual,
    );
    setTentativaDeConferenciaDoCupom((n) => n + 1);
  };

  const rolarParaCupons = () => {
    document.getElementById("titulo-cupons")?.scrollIntoView?.({
      behavior: "smooth",
      block: "center",
    });
  };

  /**
   * O que acontece quando a pessoa aperta o botão do painel da recusa.
   *
   * O painel some em TODOS os caminhos: ou o problema vai ser resolvido em
   * outra tela, ou foi resolvido aqui mesmo, ou a pessoa escolheu só fechar.
   * Painel que sobrevive à própria ação vira aviso velho na tela.
   */
  const agirNaRecusa = (acao: AcaoDeRecusa) => {
    // O reenvio decide sozinho quando o painel some: sem internet ele fica,
    // para a pessoa tentar de novo quando a rede voltar.
    if (DESTINO_POR_ACAO.get(acao) === "reenviar") {
      haptic.light();
      void reenviarPedidoCongelado().catch((error: unknown) => {
        console.error("Falha inesperada no reenvio do pedido:", error);
      });
      return;
    }
    setRecusaDoUltimoClique(null);
    limparPedidoSemResposta();
    haptic.light();

    switch (DESTINO_POR_ACAO.get(acao)) {
      case "carrinho":
        // Preço mudou / estoque caiu / produto pausado ou sem a opção: o
        // carrinho só ajuda se reler o catálogo ANTES de a cliente chegar lá
        // (com teto, nunca a prende). Sem a releitura, o item pausado
        // continuava no carrinho, sem aviso de qual era, e Finalizar devolvia a
        // mesma recusa. É seguro: a recusa prova que nenhum pedido nasceu. As
        // demais saídas do carrinho (frete) não dependem disso.
        if (
          acao === "reconferir_carrinho" ||
          acao === "ajustar_estoque" ||
          acao === "remover_item" ||
          acao === "escolher_variacao"
        ) {
          irAoCarrinhoRelido(() => onNavigate("cart"));
          return;
        }
        // Frete recusado (cotação expirada, entrega a trocar): o carrinho serve
        // a cotação guardada no navegador SEM consultar o servidor, e era essa
        // cópia que já tinha sido recusada — a cliente voltava e levava a mesma
        // recusa, em laço, por até 2 h. Apagada a cópia, o carrinho cota de
        // verdade ao abrir.
        if (acao === "recotar_frete" || acao === "trocar_entrega") {
          descartarCacheDeFreteDoNavegador();
        }
        onNavigate("cart");
        return;
      case "cupom": {
        // Resolve aqui mesmo: o cupom é editável nesta tela, e mandar a pessoa
        // para o carrinho para tirar algo que está na frente dela seria pior.
        const codigoRecusado = recusaDoUltimoClique?.codigoDoCupomRecusado;
        if (codigoRecusado && cupomRef.current?.code === codigoRecusado) {
          handleRemoveCoupon();
        }
        // O servidor acabou de recusar esse cupom (esgotou, venceu, saiu do ar):
        // a lista de cartões ainda o oferece. Reler a lista é só aqui — tirar à
        // mão um cupom válido (`handleRemoveCoupon`) não consulta nada à toa.
        cuponsDoCheckout.tentarDeNovo();
        return;
      }
      case "endereco":
        setIsAddressModalOpen(true);
        return;
      case "conta":
        // Mesmo destino do aviso "Entrega fora da cidade é só com conta"
        // (`convidadoForaDaCidade`, mais abaixo) — entrar ou criar conta é
        // a única saída para o gate de convidado do portão de entrega.
        onNavigate("auth");
        return;
      case "pedidos":
        // `conferir_antes` é o caso em que NÃO se sabe se o pedido nasceu.
        // A única saída segura é olhar os próprios pedidos antes de repetir.
        onNavigate("orders");
        return;
      case "reenviar":
        // Tratado no topo desta função (precisa decidir se o painel some).
        return;
      case "so_fechar":
        return;
    }
  };

  const handleApplyCoupon = async (code: string, alternativo?: string) => {
    if (envioEmCurso()) return;
    // Toque duplo (ou toque em outro cartão) com uma validação em voo: nada.
    if (aplicacaoDoCupomEmVooRef.current) return;
    // Quem aplica um cupom escolhe: o do rascunho que esperava a conta não o troca depois.
    cupomPendenteDoRascunhoRef.current = null;
    const minhaAplicacao = {};
    aplicacaoDoCupomEmVooRef.current = minhaAplicacao;
    setConferenciaDoCupomFalhou(false);
    setCupomRemovidoAuto(null);
    setCouponError("");
    setAplicandoCupom(code);
    // A conta que PEDIU a validação: se outra entrar enquanto a resposta não
    // chega, a resposta é descartada — o cupom de uma conta nunca aparece
    // aplicado na tela da outra.
    const contaQuePediu = contaRef.current;
    try {
      let result = await validateCoupon(code, subtotal);
      if (
        contaRef.current !== contaQuePediu ||
        aplicacaoDoCupomEmVooRef.current !== minhaAplicacao
      )
        return;

      // Código digitado com acento ou espaço ("verão10"): o painel grava SEM
      // os dois. Tentou-se como digitado (cupom antigo gravado com acento
      // continua valendo); só se o servidor disse que o código NÃO EXISTE
      // tenta-se a versão normalizada. O código que vale é o que ele aceitou.
      let codigoAceito = code;
      if (
        !result.valid &&
        !result.networkError &&
        alternativo &&
        alternativo !== code &&
        ehRecusaDeCupomInexistente(result.message)
      ) {
        result = await validateCoupon(alternativo, subtotal);
        if (
          contaRef.current !== contaQuePediu ||
          aplicacaoDoCupomEmVooRef.current !== minhaAplicacao
        )
          return;
        codigoAceito = alternativo;
      }

      if (result.valid) {
        setRecusaDoUltimoClique((recusa) =>
          recusa?.acao === "remover_cupom" &&
          recusa.codigoDoCupomRecusado !== codigoAceito
            ? null
            : recusa,
        );
        cupomConferidoRef.current = {
          code: codigoAceito,
          subtotal,
          conta: contaQuePediu,
        };
        ultimaConferenciaDoCupomRef.current = Date.now();
        setAppliedCoupon({
          code: codigoAceito,
          discount: result.discount,
          conta: contaQuePediu,
        });
      } else {
        setCouponError(result.message || "Cupom inválido");
        // O cupom da lista pode ter esgotado ou vencido desde a última busca.
        cuponsDoCheckout.tentarDeNovo();
      }
    } catch (error) {
      console.error("Error applying coupon:", error);
      if (
        contaRef.current === contaQuePediu &&
        aplicacaoDoCupomEmVooRef.current === minhaAplicacao
      ) {
        setCouponError("Erro ao validar cupom");
      }
    } finally {
      // Só solta a trava que é DESTA aplicação: a troca de conta já a soltou,
      // e a conta nova pode ter uma validação própria em voo.
      if (aplicacaoDoCupomEmVooRef.current === minhaAplicacao) {
        aplicacaoDoCupomEmVooRef.current = null;
        setAplicandoCupom(null);
      }
    }
  };

  const handleNewAddressSubmit = async (
    data: DadosDoFormularioDeEndereco,
    alteracoes?: AlteracoesDoEndereco,
    confronto?: ConfrontoDaEdicaoDoEndereco,
  ): Promise<boolean> => {
    // A janela em que a cliente tocou em Salvar. O salvamento espera a rede
    // por até 15 s e o Voltar do aparelho fecha a janela nesse meio-tempo (só
    // o botão Cancelar é travado). Se ela já fechou — ou foi fechada e aberta
    // de novo — a resposta não é mais desta janela (r57-c).
    const minhaJanela = janelaDoEnderecoRef.current;
    const contaNoEnvio = user?.id ?? null;
    const alvoNoEnvio = editingAddressId;
    let result;
    let salvou = false;
    if (editingAddressId) {
      if (!confronto) return false;
      // Só o que a cliente mudou (a tela pode estar velha).
      const success = await updateAddress(
        editingAddressId,
        alteracoes ?? data,
        confronto,
      );
      salvou = Boolean(success);
      if (success) {
        limparRascunhoDoEndereco(
          sessionStorageSeguro(),
          contaNoEnvio,
          alvoNoEnvio,
        );
        result = addresses.find((a) => a.id === editingAddressId);
      }
    } else {
      // Endereço novo: o formulário sempre manda `is_default`.
      result = await addAddress({
        ...data,
        is_default: data.is_default ?? false,
      });
      salvou = Boolean(result);
      if (result) {
        limparRascunhoDoEndereco(sessionStorageSeguro(), contaNoEnvio, null);
      }
      if (result && enderecoDigitadoPeloVisitanteRef.current) {
        enderecoDigitadoPeloVisitanteRef.current = false;
        setTemEnderecoDoVisitante(false);
        setCepDoVisitantePresente(true);
        cepAssociadoRef.current = null;
        form.setValue("street", "");
        form.setValue("number", "");
        form.setValue("neighborhood", "");
        form.setValue("city", "");
        form.setValue("state", "");
        form.setValue("complement", "");
        const armazenamento = sessionStorageSeguro();
        const rascunhoAtual = lerRascunhoDoCheckout(armazenamento);
        if (rascunhoAtual) {
          const atualizado: RascunhoDoCheckout = {
            ...rascunhoAtual,
            cep: "",
            rua: "",
            numero: "",
            bairro: "",
            cidade: "",
            estado: "",
            complemento: "",
            enderecoDoVisitante: undefined,
          };
          if (rascunhoTemConteudo(atualizado)) {
            salvarRascunhoDoCheckout(armazenamento, atualizado);
          } else {
            limparRascunhoDoCheckout(armazenamento);
          }
        }
      }
    }

    // O endereço já ficou gravado (a lista o mostra), mas quem apertou Voltar
    // desistiu: nada de segundo passo para trás (que a tiraria do checkout,
    // gastando a entrada da página, não a da janela) nem de trocar o endereço
    // de entrega — e o frete junto — por conta própria.
    if (minhaJanela === null || janelaDoEnderecoRef.current !== minhaJanela) {
      return salvou;
    }

    if (result) {
      // Use history.back() to close instead of direct state set
      // This ensures history is cleared and triggers our backOverride cleanup
      globalThis.history.back();
      handleSelectAddress(result, "cliente");
      // Auto-scroll back to summary section if needed
      globalThis.scrollTo({ top: 0, behavior: "smooth" });
    }
    return salvou;
  };

  const handleEditAddress = (address: Address) => {
    setEditingAddressId(address.id);
    focoDeVoltaDoEnderecoRef.current = `checkout-editar-endereco-${address.id}`;
    setIsAddressModalOpen(true);
  };

  const handleSubmitEvent = async (reciboConfirmado?: ReciboDaCompra) => {
    if (reciboPendente && !reciboConfirmado) return;
    // Protege o envio também no handler, não só no botão.
    if (buscandoEnderecoDaEntrega || avisoDeTroco || lojaSePreparando) return;
    // Este handler cria uma compra nova; retomada paga o pedido já existente.
    // `carrinhoComLinhasDemais`: o botão apagado não cobre o "Fazer outro pedido"
    // do diálogo do recibo, que chama este handler direto (e o carrinho pode ter
    // passado de 100 linhas em outra aba com o diálogo aberto); o banco recusaria.
    if (
      cart.length === 0 ||
      carrinhoComLinhasDemais ||
      aplicandoCupom ||
      aplicacaoDoCupomEmVooRef.current ||
      cupomEmConferencia
    )
      return;
    const contaEsperada = user?.id ?? null;
    // Pedido retomado com a primeira leitura em voo: o pedido JÁ existe, e
    // este envio criaria um segundo. Antes da trava de envio de propósito —
    // nada foi tomado, não há o que soltar. A tela de carregamento já tira o
    // botão do alcance; isto cobre quem chama o handler por outro caminho.
    if (leituraDaRetomadaPendente) return;
    /*
      TRAVA SINCRONA, ANTES DE QUALQUER `await` (CHECKOUT-030, #27).

      `disabled={isSubmitting}` nao fecha a janela do duplo toque: `isSubmitting`
      e' estado do React e so' chega na tela no render seguinte, enquanto a
      primeira coisa que este handler faz e' `await form.trigger()`. Dois toques
      rapidos entravam os dois e criavam DOIS pedidos -- estoque debitado duas
      vezes, cupom de uso unico consumido duas vezes. Celular com tela travada
      emite esse toque repetido sozinho, e a janela cresce justamente quando o
      aparelho esta' lento.

      `travaDeEnvioRef.current.tentarEntrar()` fecha no mesmo tique do clique.
      A liberacao vai no `finally` la' embaixo, junto com `setIsSubmitting`.
    */
    if (!travaDeEnvioRef.current.tentarEntrar()) return;

    // A recusa anterior sai da tela assim que uma tentativa nova começa. Sem
    // isto, o painel da recusa passada ficaria ao lado do spinner da tentativa
    // atual, oferecendo uma ação para um problema que já pode não existir mais.
    setRecusaDoUltimoClique(null);
    // Uma tentativa nova de "Finalizar" substitui a compra congelada.
    pedidoCongeladoRef.current = null;

    let isFormValid: boolean;
    try {
      isFormValid = await form.trigger();
    } catch (err) {
      travaDeEnvioRef.current.liberar();
      throw err;
    }

    if (!isFormValid) {
      travaDeEnvioRef.current.liberar();
      // Tentou continuar: daqui em diante todo erro obrigatório aparece.
      setEditandoUf(false);
      setTentouAvancar(true);
      // Laudo de acessibilidade 03/09, achado 1: o aviso genérico do toast
      // não diz ONDE está o erro. Levar o foco ao primeiro campo inválido faz
      // o leitor de tela anunciar o campo já marcado com `aria-invalid` e a
      // mensagem específica dele, ligada por `aria-describedby`.
      const primeiroErro = ORDEM_CAMPOS_FOCO.find(
        (campo) => form.getFieldState(campo).invalid,
      );
      if (primeiroErro) {
        // CHECKOUT COMPACTO (23/09/2026): TODOS os campos de
        // `ORDEM_CAMPOS_FOCO` moram dentro da seção "Seus dados e
        // entrega", que agora pode estar RECOLHIDA (resumo). Focar um
        // campo escondido (`hidden`) falha em silêncio — o `flushSync`
        // força a seção a abrir NO MESMO tique, antes do `setFocus`, que
        // senão rodaria contra o DOM ainda oculto do render anterior
        // (mesmo padrão de `useViewTransition.ts`/`AdminOrdersView.tsx`).
        flushSync(() => setIdentificacaoAbertaManual(true));
        form.setFocus(primeiroErro);
      }
      toast.error(
        "Por favor, preencha todos os campos obrigatórios corretamente.",
      );
      return;
    }

    const data = form.getValues();

    setIsSubmitting(true);
    setIsSummaryPanelOpen(false);

    // Trava de rede, mesmo espírito da trava de frete logo abaixo: o
    // `disabled` do botão já impede o clique de mouse/toque quando
    // `isOffline` (via `botaoFinalizarDesabilitado`), mas não protege quem
    // chama `handleSubmitEvent` por outro caminho (Enter no formulário, por
    // exemplo). Achado offline (15/09/2026): sem rede o POST nem sai do
    // aparelho — tentar mesmo assim só gastaria o tempo do próprio `await`
    // até cair no catch, com o mesmo aviso que já dava para escrever aqui,
    // antes de tentar.
    if (isOffline) {
      toast.error(
        "Sem conexão — nada foi enviado. Tente de novo quando a internet voltar.",
      );
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // Só a ENTREGA exige endereço salvo de quem tem conta: na retirada o
    // pedido não leva endereço de casa (26/11/2026) — a cotação já saiu do CEP
    // e o banco grava o endereço da loja.
    // Id que não está na lista (apagado em outro aparelho, ainda não limpo)
    // conta como ausente: `enderecoEfetivo` só existe com endereço na lista.
    if (user && !ehRetirada && (!selectedAddressId || !enderecoEfetivo)) {
      toast.error("Por favor, adicione ou selecione um endereço de entrega.");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // Segunda trava, redundante com `disabled` no botão de propósito: o
    // `disabled` do DOM barra o clique do mouse/toque, mas não protege
    // quem chama `handleSubmitEvent` por outro caminho. Mesmo motivo do
    // "endereço de entrega" acima.
    if (semFreteSelecionado) {
      // FRETE V2 (frente B, 03/09): o flat_fee morreu na edge
      // (calculate-shipping deixa de cotar taxa fixa) — o caso de "loja ainda
      // configurando" é só ORIGEM AUSENTE, independente do provedor gravado.
      // Antes a mensagem honesta exigia `provider === "flat_fee"`; com a taxa
      // fixa morta essa condição nunca casaria, e a loja sem origem receberia
      // o conselho errado de "voltar ao carrinho e calcular".
      toast.error(
        ctxFreteIndefinido && !config.originCep?.trim()
          ? "A loja ainda está configurando o frete. Fale com a loja para combinar a entrega."
          : freteEmCotacao
            ? "Aguarde: o frete do endereço de entrega ainda está sendo calculado."
            : "Escolha uma opção de frete antes de finalizar o pedido.",
      );
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // Trava do TOTAL ZERO (14/10/2026), antes da de modalidade × pagamento:
    // a frase daquela manda "escolher pagamento pelo app", justo o que não
    // existe com total zero. Cobre o que o `disabled` não alcança (quem chama
    // o handler por outro caminho) e o instante entre o total zerar e o efeito
    // trocar a forma de pagamento.
    if (totalZero.bloqueiaFinalizar) {
      toast.error(
        totalZero.travaPor
          ? `${textoDoPedidoSemValor({ decisao: totalZero, ehRetirada })} ${saidaDoTotalZero({ travaPor: totalZero.travaPor, temCupom: !!appliedCoupon })}`
          : "Este pedido não tem valor a pagar. Escolha pagar na retirada ou na entrega para finalizar.",
      );
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // Terceira trava, irmã da de frete: modalidade × pagamento (regra do
    // dono, 21/09/2026). O `disabled` do botão e o efeito que auto-seleciona
    // "online" cobrem o caminho feliz; esta guarda cobre o resto — estado
    // stale (trocou o frete no carrinho e voltou por Enter), convidado (o
    // efeito não auto-seleciona sem conta) e loja sem pagamento online
    // (mesma frase do aviso que já está na tela). O estado stale de
    // "online" (flag desligada no meio da sessão) tem frase PRÓPRIA: a
    // orientação depende da modalidade, e nenhuma delas manda cliente de
    // outra cidade "escolher entrega local" — impossível para ele.
    if (pagamentoIncompativel) {
      const onlineStale = paymentMethod === "online" && !onlineLigado;
      toast.error(
        onlineStale
          ? ehEntregaLocal
            ? `O pagamento pelo app saiu do ar nesta loja. Escolha um meio de pagamento na ${ehRetirada ? "retirada" : "entrega"} para finalizar.`
            : "O pagamento pelo app saiu do ar nesta loja, e o envio por transportadora exige pagamento antecipado. Fale com a loja para combinar a entrega."
          : onlineLigado
            ? cartaoDisponivel
              ? "Envio por transportadora exige pagamento antecipado. Escolha um pagamento pelo app para finalizar."
              : "Envio por transportadora exige pagamento antecipado. Escolha \u201cPagar agora com PIX\u201d para finalizar."
            : "Esta loja não recebe pagamento pelo app, então o envio por transportadora não está disponível. Fale com a loja para combinar a entrega.",
      );
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // QUARTA TRAVA, irmã da de cima: a loja desligou pix/card/cash na
    // entrega (formas de pagamento por loja, 25/09/2026). O efeito de
    // fallback já corrige a maioria dos casos; esta guarda cobre o resto —
    // corrida entre a tela e o clique, ou convidado numa loja só "online"
    // (sem para onde cair).
    if (formaDePagamentoDesligada) {
      toast.error(
        "Esta forma de pagamento não está disponível nesta loja. Escolha outra.",
      );
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // REVISÃO DO FRETE (release 1.5.7, CONTRATO-1.5.7.md R1-2): a lojista
    // pode ter mudado a configuração de frete (ligado/desligado provedor,
    // trocado serviço, mudado seguro) DEPOIS que esta cotação foi gravada
    // — até 2h atrás, prazo do cache do navegador — e o preço mudaria.
    // Confirma a revisão ANTES de criar o pedido; se não bater, recota e
    // NUNCA cobra o frete antigo. A retirada (sempre R$ 0) não passa por
    // aqui; a ENTREGA PRÓPRIA passa: o valor dela e a faixa de CEP entram na
    // revisão do servidor, e a opção `local-delivery` vem da MESMA cotação
    // (mesmo envelope) — pulá-la deixava a tela com o valor de antes e a RPC
    // recusava o pedido no último passo.
    //
    // SÓ investiga quando há EVIDÊNCIA de que a cotação escolhida carregava
    // uma revisão (envelope 1.5.7 em diante, escrito por `ShippingCalculator`).
    // Sem essa evidência (nenhum envelope, formato anterior à 1.5.7) não há o
    // que comparar — bloquear aqui faria ESTE checkpoint, e não a lojista,
    // decidir se todo pedido nasce ou não, e os pedidos de hoje (sem
    // envelope 1.5.7 ainda) parariam de fechar. A RPC (EMENDA R3-4,
    // `FRETE_COTACAO_DESATUALIZADA`) é backstop, mas NÃO é uma trava que
    // sempre vale: a migration que a reforça ainda não foi aplicada e ela
    // não cobre mudança em `store_config` — por isso, HAVENDO evidência de
    // revisão, uma confirmação que não bate OU que não carrega é tratada
    // como "não confirmado", e o pedido não nasce.
    if (
      selectedShippingOption &&
      !ehRetiradaNaLoja(selectedShippingOption.id) &&
      shippingCep
    ) {
      let revisaoDaCotacaoEscolhida: string | null = null;
      let opcoesDaCotacaoNaTela: unknown = null;
      try {
        const bruto = localStorage.getItem(
          chaveDoCacheDeFrete(soDigitos(shippingCep)),
        );
        if (bruto) {
          const envelope = JSON.parse(bruto) as {
            revisaoConfig?: unknown;
            opcoes?: unknown;
          };
          revisaoDaCotacaoEscolhida =
            typeof envelope.revisaoConfig === "string"
              ? envelope.revisaoConfig
              : null;
          opcoesDaCotacaoNaTela = envelope.opcoes;
        }
      } catch {
        // Envelope ilegível: sem evidência — segue sem bloquear.
      }
      // A OPÇÃO MARCADA × A COTAÇÃO NA TELA (captura do dono, 23/09/2026):
      // o pedido só nasce com a opção marcada sendo, com o MESMO preço, uma
      // opção da cotação que a calculadora mostrou. Preço mudou: marca o
      // objeto fresco (mesma origem da escolha) e para — a cliente vê o
      // total novo antes de finalizar. Sumiu: limpa e recota.
      const conferencia = conferirFreteEscolhidoComACotacao(
        selectedShippingOption,
        opcoesDaCotacaoNaTela,
      );
      if (conferencia.tipo === "preco-mudou" || conferencia.tipo === "sumiu") {
        toast.error("O frete foi atualizado. Confira o total e finalize.");
        if (conferencia.tipo === "preco-mudou") {
          setSelectedShippingOption(
            conferencia.fresca,
            freteEscolhidoPelaCliente ? "cliente" : "automatica",
          );
        } else {
          setSelectedShippingOption(null);
          setForcarNovaCotacaoEm((n) => n + 1);
        }
        levarFocoAoProblema("valores");
        setIsSubmitting(false);
        travaDeEnvioRef.current.liberar();
        return;
      }
      if (revisaoDaCotacaoEscolhida) {
        const revisaoAtual = await aguardarComPrazo(
          buscarRevisaoConfigFrete(),
          12_000,
          () => new Error("A confirmação do frete demorou demais."),
        ).catch(() => null);
        if (revisaoAtual !== revisaoDaCotacaoEscolhida) {
          toast.error(
            revisaoAtual
              ? "O frete mudou, calcule de novo."
              : "Não deu para confirmar o frete agora. Calculamos de novo — confira e finalize.",
          );
          // O grátis da entrega local é a TELA que aplica, com a config do
          // aparelho: cotar de novo sem reler a config mostrava o grátis velho
          // e o servidor recusava em laço (reler-config-da-loja.ts). O
          // Finalizar só volta com a config nova (ou o teto vencido).
          const releituraDaConfig = relerAConfigDaLoja(refreshStoreConfig);
          setSelectedShippingOption(null);
          setForcarNovaCotacaoEm((n) => n + 1);
          levarFocoAoProblema("valores");
          await releituraDaConfig;
          setIsSubmitting(false);
          travaDeEnvioRef.current.liberar();
          return;
        }
      }
    }

    const customerInfo = {
      ...(data as unknown as Customer),
      // `getValues()` devolve o nome como digitado; o pedido leva o aparado.
      name: data.name.trim(),
      // CPF sai do CheckoutView JÁ só em dígitos — o formulário guarda a
      // máscara (para a pessoa ler enquanto digita), mas o que atravessa
      // para `createOrder` é o dado cru.
      cpf: data.cpf ? somenteDigitosDoCpf(data.cpf) : undefined,
    };
    // CPF DO DESTINATÁRIO NA RPC (23/09/2026, migration 20261172, rebaseada
    // sobre a 20261171): viaja dentro do jsonb `p_address_data.cpf` — SÓ
    // quando `exigeCpfDoDestinatario` (transportadora; nunca em
    // local-delivery/store-pickup, mesma régua do formulário e da RPC) —
    // NUNCA manda a chave fora desse caso, para não fazer a RPC gravar CPF
    // de um pedido que não precisa dele. `customerInfo.cpf` pode ser
    // `undefined` mesmo com `exigeCpfDoDestinatario` true (formulário ainda
    // sendo preenchido); o `&&` cobre isso — sem CPF, sem a chave.
    //
    // 🔴 GATILHO DE PUBLICAÇÃO: esta chave só pode ir para produção DEPOIS
    // que a migration 20261172 estiver aplicada em TODAS as lojas — banco
    // sem ela recebe `p_address_data` como HOJE (objeto de endereço puro) e
    // gravaria `{cpf}` sozinho (usuário logado) como `customer_data.address`,
    // apagando o endereço de entrega da ficha do pedido (ver o comentário
    // "MAPPER" no cabeçalho da migration). Commit deliberadamente separado
    // do banco — ver o relatório da tarefa que introduziu este bloco.
    const cpfParaRpc =
      exigeCpfDoDestinatario && customerInfo.cpf ? customerInfo.cpf : undefined;
    const observacao = nomeTemConteudoVisivel(notes) ? notes.trim() : "";
    const observations = prefixoDeTroco
      ? observacao
        ? `${prefixoDeTroco}\n${cortarTexto(observacao, espacoDaObservacao)}`
        : prefixoDeTroco
      : observacao;

    // O pedido só recebe UM variant_id por linha; produto de cadastro antigo
    // com cor e tamanho separados leva as duas escolhas (e a quantidade de cada
    // combinação) por escrito aqui (escolhas-do-item.ts).
    const variantNotes = notaDasEscolhas(cart);
    const shippingNotes = notaDoFreteEscolhido(selectedShippingOption);
    const noteParts = [observations, variantNotes, shippingNotes].filter(
      Boolean,
    );
    const finalNotes =
      noteParts.length > 0 ? noteParts.join("\n\n") : undefined;

    const limparCampoDeEndereco = (campo?: string) =>
      campo === undefined ? undefined : textoSemControlesDeDirecao(campo);
    const complemento = limparCampoDeEndereco(data.complement);
    const orderData: any = {
      customer: customerInfo,
      items: cart.map((item) => ({
        product_id: item.product.id, // Fixed key name for RPC
        quantity: item.quantity,
        variant_id: item.variantId, // Fixed key name for RPC
      })),
      totalAmount: finalTotal,
      shippingCost: shipping,
      // Identificam a cotação que o servidor gravou; sem isso o banco cai na
      // taxa padrão da loja e o total não fecha.
      destinationCep: shippingCep,
      shippingOptionId: selectedShippingOption?.id ?? null,
      paymentMethod,
      // RETIRADA NA LOJA, com ou sem conta (26/11/2026): sem endereço de casa.
      // O CEP já viaja em `destinationCep` e o banco usa o da cotação; o pedido
      // guarda o endereço da LOJA (20261399997000). Na entrega, o endereço
      // escolhido segue como antes.
      addressId: user && !ehRetirada ? selectedAddressId : null,
      // Visitante que RETIRA na loja (12/11/2026): sem endereço de casa — o
      // CEP já viaja em `destinationCep` e o banco usa o da cotação (a retirada
      // nunca leva CPF, então não sobra chave nenhuma para mandar).
      addressData: user
        ? cpfParaRpc
          ? { cpf: cpfParaRpc }
          : null
        : ehRetirada
          ? null
          : {
              cep: data.cep,
              street: limparCampoDeEndereco(data.street),
              number: limparCampoDeEndereco(data.number),
              neighborhood: limparCampoDeEndereco(data.neighborhood),
              city: limparCampoDeEndereco(data.city),
              // getValues() lê o texto original; o pedido leva a sigla.
              state: normalizarUf(data.state ?? ""),
              complement: nomeTemConteudoVisivel(complemento)
                ? complemento?.trim()
                : undefined,
              ...(cpfParaRpc ? { cpf: cpfParaRpc } : {}),
            },

      couponCode: appliedCoupon?.code,
      notes: finalNotes,
      status: "pending",
    };

    // O eixo online x entrega é decidido UMA vez e serve à impressão da
    // chave e à escolha da RPC (ressalva da revisão de CheckoutView-1756).
    const ehOnline = paymentMethod === "online";
    const impressaoLegada = impressaoDaCompra({
      items: cart.map((item) => ({
        product_id: item.product.id,
        variant_id: chaveDaLinha(item) || undefined,
        quantity: item.quantity,
      })),
      totalAmount: orderData.totalAmount,
      shippingCost: orderData.shippingCost,
      destinationCep: orderData.destinationCep,
      shippingOptionId: orderData.shippingOptionId,
      couponCode: orderData.couponCode,
      addressId: orderData.addressId,
      cepDoEndereco: orderData.addressData?.cep ?? null,
      paymentMethod: ehOnline ? "online" : "entrega",
    });
    // Para a conta, grava só a impressão opaca: o CEP não fica em claro no
    // aparelho depois de sair. Faz isso antes das últimas guardas de envio.
    const impressao = contaEsperada
      ? await ocultarImpressaoDaCompra(contaEsperada, impressaoLegada)
      : impressaoLegada;

    // SESSÃO VENCIDA + REDE RUIM (caça 7): o pedido de quem tem conta, enviado
    // sem sessão, seria gravado como anônimo (sem conta nem endereço) e sumiria
    // de "Meus pedidos". Confere a sessão que o cliente usa AGORA antes de
    // enviar. Segue o contrato de `sessaoAindaEhDoDono`: falha ao ler a sessão
    // (ou demora além do prazo) = NÃO envia — "não sei" nunca vira "pode
    // enviar".
    // A VISITANTE TAMBÉM (caça 27/11/2026): a gravação usa a sessão ativa no
    // instante do envio. Se outra aba do aparelho entrou numa conta durante as
    // esperas acima (o frete espera a rede por até 12 s), o pedido dela saía
    // na conta da outra pessoa, com o nome, o WhatsApp e o endereço dela. Para
    // a visitante o dono é "ninguém" (`null`): só envia com a sessão VAZIA.
    // O que falhou NÃO muda o destino (nada é enviado), só a frase — ver
    // `conferirSessaoAntesDoEnvio`, que o "Tentar de novo" também usa.
    const conferencia = await conferirSessaoAntesDoEnvio(contaEsperada);
    if (conferencia.recusa) {
      const { recusa } = conferencia;
      toast.error(recusa.mensagem);
      setRecusaDoUltimoClique(recusa);
      levarFocoAoProblema("recusa");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // Só uma compra NOVA com endereço de entrega salvo passa por aqui. O
    // pedido já existente é retomado com o endereço gravado nele.
    if (contaEsperada && !ehRetirada && enderecoEfetivo) {
      // Só o callback prova que ESTA releitura respondeu e não foi superada.
      // Uma lista vazia confirmada é diferente de não receber confirmação.
      let enderecosConfirmados: Address[] | undefined;
      await fetchAddresses({
        silencioso: true,
        aoLer: (atualizados) => {
          enderecosConfirmados = atualizados;
        },
      });
      if (!montadoRef.current || contaRef.current !== contaEsperada) {
        setIsSubmitting(false);
        travaDeEnvioRef.current.liberar();
        return;
      }
      if (!enderecosConfirmados) {
        toast.error(RECUSA_ENDERECO_NAO_CONFIRMADO.mensagem);
        setRecusaDoUltimoClique(RECUSA_ENDERECO_NAO_CONFIRMADO);
        levarFocoAoProblema("recusa");
        setIsSubmitting(false);
        travaDeEnvioRef.current.liberar();
        return;
      }
      if (
        !mesmoEnderecoDeEntrega(
          enderecoEfetivo,
          enderecosConfirmados.find((a) => a.id === selectedAddressId),
        ) ||
        !mesmoEnderecoDeEntrega(enderecoEfetivo, enderecoVivoRef.current)
      ) {
        setIdentificacaoAbertaManual(true);
        toast.error(
          "O endereço de entrega foi alterado em outro aparelho. Confira o novo endereço e finalize de novo.",
        );
        levarFocoAoProblema("dados");
        setIsSubmitting(false);
        travaDeEnvioRef.current.liberar();
        return;
      }
    }

    // Lote 376: quando a cliente escolheu cartão, relê a configuração do cartão
    // ANTES de criar o pedido. Se a loja desligou o cartão com o checkout
    // aberto, avisa antes de o pedido nascer; se a releitura falhar (rede),
    // segue como hoje para não bloquear a compra por falha de leitura.
    if (paymentMethod === "online" && metodoOnlineEfetivo === "cartao") {
      esquecerConfigDoCartao();
      const leituraDoCartao = await lerConfigDoCartao();
      if (!montadoRef.current || contaRef.current !== contaEsperada) {
        setIsSubmitting(false);
        travaDeEnvioRef.current.liberar();
        return;
      }
      if (leituraDoCartao.ok) {
        if (!cartaoLigado(leituraDoCartao.config)) {
          setConfigDoCartaoRelida({ base: estadoDoCartao, config: null });
          setMetodoOnline("pix");
          const mensagem =
            "O pagamento com cartão não está disponível nesta loja agora. Escolha outra forma de pagamento para finalizar.";
          toast.error(mensagem);
          setRecusaDoUltimoClique({
            acao: "trocar_pagamento",
            mensagem,
          });
          levarFocoAoProblema("recusa");
          setIsSubmitting(false);
          travaDeEnvioRef.current.liberar();
          return;
        }
        if (
          configDoCartao === null ||
          leituraDoCartao.config.credito !== configDoCartao.credito ||
          leituraDoCartao.config.debito !== configDoCartao.debito ||
          leituraDoCartao.config.parcelasMax !== configDoCartao.parcelasMax
        ) {
          setConfigDoCartaoRelida({
            base: estadoDoCartao,
            config: leituraDoCartao.config,
          });
        }
      }
    }

    // A MODALIDADE DO CLIQUE × A ESCOLHA DE AGORA (13/11/2026): `orderData`
    // carrega o frete capturado no clique, e até aqui o envio esperou a revisão
    // do frete e a sessão. Se a cliente trocou entrega x retirada (ou o preço
    // cotado mudou, ou a seleção caiu) nesse intervalo, a tela já mostra outra
    // coisa — o servidor aceitaria, porque compara o total TAMBÉM antigo, e o
    // pedido nasceria com a modalidade e o frete que ela já desfez. Último
    // ponto antes da RPC (e antes de a chave do pedido nascer): nada saiu.
    // Cobre o que `bloqueado` na calculadora não cobre — a janela do
    // `form.trigger()` (antes de `isSubmitting` chegar à tela), a recotação
    // automática e a troca de endereço. Compara id e preço, não o objeto: o
    // contexto devolve objeto fresco da mesma opção sem que nada tenha mudado.
    const freteVivo = freteVivoRef.current;
    if (
      (freteVivo?.id ?? null) !== (selectedShippingOption?.id ?? null) ||
      (freteVivo?.price ?? null) !== (selectedShippingOption?.price ?? null)
    ) {
      toast.error(
        "A forma de entrega mudou enquanto o pedido era enviado. Confira o total e finalize.",
      );
      levarFocoAoProblema("valores");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // O CARRINHO DO CLIQUE × O CARRINHO DE AGORA (27/11/2026): com o checkout
    // aberto em duas abas (ou o carrinho mexido em outro aparelho), o contexto
    // entrega o carrinho novo durante a espera e a tela já mostra outros itens
    // e outro total. O servidor recalcula o preço, mas dos itens que RECEBE —
    // os do clique. Mudou a linha, a quantidade ou o total: nada sai, e a
    // cliente confere o que está na tela antes de finalizar de novo.
    if (
      compraVivaRef.current !==
      `${assinaturaDosItens(cart)}#${Math.round(finalTotal * 100)}`
    ) {
      toast.error(
        "O carrinho mudou enquanto o pedido era enviado (em outra aba ou aparelho). Confira os itens e o total e finalize de novo.",
      );
      levarFocoAoProblema("valores");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // A FORMA DO CLIQUE × A FORMA DE AGORA (27/11/2026): as opções ficam
    // travadas durante o envio, mas um efeito (a loja desligou a forma na
    // entrega, a sessão caiu) ainda pode trocar a escolha na tela. O pedido
    // leva `paymentMethod` do clique; se a tela já mostra outra forma, nada
    // sai. Antes do troco: trocar a forma também zera o troco, e a frase
    // certa aqui é a da forma.
    if (formaVivaRef.current !== `${paymentMethod}:${metodoOnlineEfetivo}`) {
      toast.error(
        "A forma de pagamento mudou enquanto o pedido era enviado. Confira o pagamento e finalize de novo.",
      );
      levarFocoAoProblema("pagamento");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // Se a cliente mudou o dinheiro, o total ou a forma de pagamento
    // durante as conferências, o pedido não sai com o troco do clique antigo.
    if (trocoVivoRef.current !== trocoNesteRender) {
      toast.error("O troco mudou. Confira o pagamento e finalize de novo.");
      levarFocoAoProblema("troco");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }

    // 🔴 A chave só nasce DEPOIS da conferência da sessão (r60-b): quem sai
    // dali não enviou nada, e uma chave gravada contaria como "pedido em
    // curso" por 30 min — o carrinho pararia de reler preço e estoque
    // (`haChaveDoPedidoVigente`). Aquele ramo também NÃO apaga a chave: ela
    // pode ser de um envio anterior que ficou sem resposta, e `chavePara`
    // devolve a mesma chave para a mesma impressão.
    // A chave desta compra: mesma impressão digital (mesma retentativa,
    // mesmo F5) devolve a MESMA chave — é o que faz o servidor devolver o
    // pedido original em vez de criar um gêmeo. Impressão nova (mudou
    // carrinho, opção de frete, cupom ou endereço) gira chave nova; o preço
    // recotado da MESMA opção não (lote 569, ver chave-do-pedido.ts).
    // A impressão (opaca para a conta) já foi calculada acima, antes das
    // conferências; a tela que saiu ou trocou de conta não envia nada.
    if (!montadoRef.current || contaRef.current !== contaEsperada) {
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }
    const gerente = gerenteDaChaveDe(contaEsperada);
    // Conferir de novo após o diálogo: a confirmação não vale para um
    // carrinho que mudou, nem para um recibo que outra aba acabou de gravar.
    if (reciboConfirmado && reciboConfirmado.impressao !== impressao) {
      toast.error("O pedido mudou. Confira os dados e finalize de novo.");
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }
    let chaveReutilizada = false;
    const envio = gerente.prepararEnvio(impressao, reciboConfirmado, {
      legada: impressaoLegada,
      aoReutilizar: () => {
        chaveReutilizada = true;
      },
    });
    if ("recibo" in envio) {
      setReciboPendente({
        recibo: envio.recibo,
        segundos: Math.max(
          0,
          Math.floor((Date.now() - envio.recibo.concluidaEm) / 1000),
        ),
      });
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      return;
    }
    orderData.idempotencyKey = envio.chave;

    await enviarPedido(
      {
        orderData,
        impressao,
        ehOnline,
        metodoOnline: metodoOnlineEfetivo,
        itens: cart,
        valor: finalTotal,
        cpfParaRpc,
        contaEsperada,
        semConta: !user,
        previsaoDeEntrega: previsaoDaOpcao(selectedShippingOption),
      },
      { tokenDaConta: conferencia.tokenDaConta, chaveReutilizada },
    );
  };

  const finalizarPedido = (reciboConfirmado?: ReciboDaCompra) => {
    haptic.medium();
    void handleSubmitEvent(reciboConfirmado).catch((error: unknown) => {
      // Protege também as exceções ANTES do try da RPC
      // (ex.: Web Crypto ou sessionStorage indisponível).
      setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
      console.error("Falha inesperada no checkout:", error);
      const saida = decidirSaidaDoCheckout(error);
      setRecusaDoUltimoClique(saida);
      levarFocoAoProblema("recusa");
      toast.error(mensagemDoAvisoDePedido(saida));
    });
  };

  /**
   * Manda o pedido e conduz o que vem depois (sucesso, recusa ou silêncio).
   * Serve ao clique em "Finalizar" E ao reenvio da compra congelada: os dois
   * enviam um `PedidoCongelado` — o segundo é o MESMO objeto da primeira
   * tentativa. Quem chama já tomou a trava (`travaDeEnvioRef`) e ligou
   * `isSubmitting`; o `finally` abaixo solta os dois.
   */
  const enviarPedido = async (
    pedido: PedidoCongelado,
    {
      tokenDaConta,
      reenvio = false,
      chaveReutilizada = false,
    }: { tokenDaConta?: string; reenvio?: boolean; chaveReutilizada?: boolean },
  ) => {
    const { orderData, ehOnline, cpfParaRpc } = pedido;
    const itensEnviados = pedido.itens.map((item) => ({
      ...item,
      product: { ...item.product },
    }));
    // Também vale quando a RPC confirmou o pedido, mas a leitura do total
    // falhou: a compra saiu do carrinho, sem autorizar pagamento.
    const limparCompraCriada = (idDoPedido: string) => {
      const gerente = gerenteDaChaveDe(pedido.contaEsperada);
      if (
        pedido.contaEsperada &&
        pedido.impressao &&
        typeof orderData.idempotencyKey === "string"
      ) {
        gerente.concluir(
          pedido.impressao,
          numeroDoPedido(idDoPedido),
          orderData.idempotencyKey,
        );
      } else {
        gerente.esquecer();
      }
      pedidoCongeladoRef.current = null;
      limparPedidoSemResposta();
      trocoParaRascunhoRef.current = undefined;
      trocoPendenteDoRascunhoRef.current = null;
      limparRascunhoDoCheckout(sessionStorageSeguro());
      // Pedido feito: a escolha de "Retirar na loja" era desta compra.
      limparRetiradaEscolhida(sessionStorageSeguro());
      // Cancelar devolve só o que realmente saiu do carrinho.
      itensDoPedidoParaRestaurarRef.current = [];
      cupomDoPedidoParaRestaurarRef.current = null;
      const carrinhoAtual = carrinhoAtualRef.current;
      if (pedido.semConta && concluirCompra && !propOnClearCart) {
        itensDoPedidoParaRestaurarRef.current = concluirCompra(
          itensEnviados,
          reenvio || pedido === pedidoRestaurado,
        );
      } else if (
        assinaturaDosItens(carrinhoAtual) === assinaturaDosItens(itensEnviados)
      ) {
        onClearCart();
        itensDoPedidoParaRestaurarRef.current = itensEnviados;
      } else if (removeFromCart) {
        // No reenvio da compra congelada (na recarga OU na mesma sessão, ao
        // voltar do segundo plano), o catálogo pode ter reduzido uma linha já
        // comprada. Fora dele, alterações de quantidade durante o envio ficam.
        for (const item of itensEnviados) {
          const atual = carrinhoAtual.find(
            (linha) =>
              linha.product.id === item.product.id &&
              chaveDaLinha(linha) === chaveDaLinha(item),
          );
          if (
            atual &&
            (atual.quantity === item.quantity ||
              ((reenvio || pedido === pedidoRestaurado) &&
                atual.quantity <= item.quantity))
          ) {
            // Conclusão de compra: sem o aviso por cima da tela de sucesso.
            removeFromCart(item.product.id, chaveDaLinha(item) || undefined, {
              silencioso: true,
            });
            itensDoPedidoParaRestaurarRef.current.push(atual);
          }
        }
      }
      const codigoDoCupomDoPedido =
        typeof orderData.couponCode === "string" && orderData.couponCode !== ""
          ? orderData.couponCode
          : null;
      if (
        codigoDoCupomDoPedido &&
        itensDoPedidoParaRestaurarRef.current.length > 0
      ) {
        cupomDoPedidoParaRestaurarRef.current = {
          codigo: codigoDoCupomDoPedido,
          conta: pedido.contaEsperada,
        };
      }
      // Achado 4 da revisão (17/08/2026): sem isto `isSummaryPanelOpen`
      // continuava `true` na tela seguinte (sucesso ou aguardando
      // pagamento) — o painel deixa de fazer sentido aqui, junto com o
      // carrinho que acabou de ser limpo, e o primeiro "voltar" naquela
      // tela fechava um painel invisível em vez de agir pelo ramo de
      // `showSuccess || aguardandoPagamento`.
      // Trem 14 Lote 4A: se a entrada `{ modal: "checkout-summary" }` ainda
      // estiver no topo (ex.: resposta imediata antes do commit de
      // `isSubmitting`), limpa via `replaceState` sem disparar `popstate`
      // contra o override da tela de sucesso/pagamento.
      setIsSummaryPanelOpen(false);
      if (
        hasPushedSummaryPanelState.current &&
        globalThis.history.state?.modal === "checkout-summary"
      ) {
        hasPushedSummaryPanelState.current = false;
        globalThis.history.replaceState(null, "", globalThis.location.pathname);
      }
    };
    try {
      const order = await aguardarComPrazo(
        createOrder(
          orderData,
          // A compra da VISITANTE vai sempre SEM sessão (caça 28/11/2026): a
          // conferência acima fecha a janela de segundos; isto fecha a de
          // milissegundos entre ela e a RPC (outra aba entrando numa conta).
          pedido.contaEsperada === null
            ? { comPagamentoOnline: ehOnline, semSessao: true }
            : { comPagamentoOnline: ehOnline, tokenDaConta },
        ),
        30_000,
        () =>
          Object.assign(new Error("O pedido ficou sem resposta do servidor."), {
            code: "PEDIDO_SEM_RESPOSTA",
          }),
      );
      // A resposta pertence à tela que enviou, não a uma compra aberta depois.
      if (!montadoRef.current) return;
      // Pedido confirmado: a próxima compra terá outra chave e outro rascunho.
      limparCompraCriada(order.id);

      // Conveniência pós-pedido: só preenche se o banco ainda tiver o mesmo
      // valor vazio que a tela viu (inclusive espaços), sem apagar outra edição.
      const perfilAtual = perfilAtualRef.current;
      const whatsappVisto = perfilAtual?.whatsapp;
      const contaDoPedido = pedido.contaEsperada;
      const whatsappDoPedido = (orderData.customer as Customer).whatsapp;
      if (
        !pedido.semConta &&
        contaDoPedido &&
        perfilAtual?.id === contaDoPedido &&
        (whatsappVisto === null ||
          (typeof whatsappVisto === "string" && whatsappVisto.trim() === "")) &&
        celularBrasileiroCompleto(whatsappDoPedido)
      ) {
        void Promise.resolve()
          .then(async () => {
            const {
              data: { session },
              error: erroDaSessao,
            } = await aguardarComPrazo(
              supabase.auth.getSession(),
              PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
              () => new Error("A conferência da sessão demorou demais."),
            );
            if (erroDaSessao) throw erroDaSessao;
            if (session?.user.id !== contaDoPedido) return;
            const atualizacao = supabase
              .from("profiles")
              .update({ whatsapp: whatsappDoPedido })
              .eq("id", contaDoPedido);
            const seNaoMudou =
              whatsappVisto === null
                ? atualizacao.is("whatsapp", null)
                : atualizacao.eq("whatsapp", whatsappVisto);
            const { error } = await seNaoMudou.setHeader(
              "Authorization",
              `Bearer ${session.access_token}`,
            );
            if (error) throw error;
            // Zero linhas é normal: outro aparelho pode ter preenchido.
            // A releitura também fica fora do caminho crítico da compra.
            void fetchProfile().catch(() => {});
          })
          .catch(() =>
            console.error(
              "[Checkout] Não foi possível salvar o WhatsApp no perfil.",
            ),
          );
      }

      // O CPF MORA NA CONTA (23/09/2026): pedido JÁ criado com sucesso —
      // isto é conveniência para a PRÓXIMA compra, nunca condição deste
      // pedido. Só grava se: logado, o CPF desta entrega é válido
      // (`cpfParaRpc` — undefined em local/retirada) E a conta NÃO tinha
      // CPF antes (`contaTemCpf === false`, da leitura no
      // mount — `null` é "não sei, leitura falhou ou ainda não terminou",
      // e por segurança NÃO sobrescreve nesse caso). Em segundo plano: não
      // bloqueia a navegação pós-pedido; `gravarCpfDaConta` nunca lança e
      // nunca loga o CPF. E só com a confirmação explícita "Este CPF é
      // meu…" (`salvarCpfNaConta`, desmarcada por padrão): o CPF do
      // destinatário pode ser de um terceiro e continua só no pedido.
      if (
        user &&
        pedido.contaEsperada &&
        cpfParaRpc &&
        contaTemCpf === false &&
        salvarCpfNaConta
      ) {
        // O CPF é conveniência pós-pedido: a falha só avisa, sem desfazer
        // a compra nem limpar o campo. A conta veio do início da operação.
        const contaDoCpf = pedido.contaEsperada;
        void gravarCpfDaConta(cpfParaRpc, contaDoCpf).then((resultado) => {
          // CPF salvo aqui vale mais que o pendente do cadastro: não deixa
          // ele voltar depois e sobrescrever.
          if (resultado.ok) descartarPendenteDaConta(contaDoCpf);
          else toast.error(mensagemFalhaCpf(resultado.motivo));
        });
      }
      setOrderId(order.id);
      setValorDoPedido(order.totalAmount);
      setValorDoCarrinhoAntes(pedido.valor);
      setValorFinalDiferenteDoCarrinho(
        Math.round(order.totalAmount * 100) !== Math.round(pedido.valor * 100),
      );
      setResumoDoPedido({
        id: order.id,
        discount: order.discount,
        paymentMethod:
          typeof orderData.paymentMethod === "string"
            ? orderData.paymentMethod
            : null,
        ehRetirada:
          typeof orderData.shippingOptionId === "string" &&
          ehRetiradaNaLoja(orderData.shippingOptionId),
        previsaoDeEntrega:
          typeof pedido.previsaoDeEntrega === "string"
            ? pedido.previsaoDeEntrega
            : undefined,
      });
      if (ehOnline) {
        // NÃO mostra sucesso e NÃO solta confete: o pedido só está reservado,
        // e quem confirma pagamento é o webhook (Fase 3). Chamar isso de
        // sucesso aqui é a mentira que a tela de hoje conta.
        setMetodoDoPedido(pedido.metodoOnline);
        setAguardandoPagamento(true);
        return;
      }

      setShowSuccess(true);

      // Trigger confetti celebration
      confetti({
        particleCount: 150,
        spread: 70,
        origin: { y: 0.6 },
        colors: ["#000000", "#ffffff", "#10b981", "#fbbf24"],
        // Quem pediu menos animação no aparelho não recebe o confete.
        disableForReducedMotion: true,
      });
    } catch (error: any) {
      if (!montadoRef.current) return;
      console.error("Error creating order:", error);
      const saida = decidirSaidaDoCheckout(error, {
        semConta: pedido.semConta,
        pedidoPodeTerSidoCriado: reenvio || chaveReutilizada,
      });
      pedidoCongeladoRef.current =
        saida.acao === "reenviar_mesma_compra" ? pedido : null;
      if (pedidoCongeladoRef.current) guardarPedidoSemResposta(pedido);
      else limparPedidoSemResposta();
      if (
        error?.code === "TOTAL_DO_PEDIDO_INDISPONIVEL" &&
        typeof error.pedidoId === "string" &&
        error.pedidoId !== ""
      ) {
        // O ID veio da RPC bem-sucedida, não de uma tentativa sem resposta.
        // Não ligar aguardandoPagamento: falta o total autoritativo.
        limparCompraCriada(error.pedidoId);
      }
      const chaveEnviada =
        typeof orderData.idempotencyKey === "string" &&
        orderData.idempotencyKey !== ""
          ? orderData.idempotencyKey
          : undefined;
      if (
        chaveEnviada &&
        podeEsquecerChaveNaRecusa(error, saida, { reenvio, chaveReutilizada })
      ) {
        gerenteDaChaveDe(pedido.contaEsperada).esquecer(chaveEnviada);
      }
      // EMENDA R3-4 (CONTRATO-1.5.7.md §9): a config pode ter mudado numa
      // corrida rara ENTRE a checagem acima e o clique chegar ao banco — a
      // RPC recusa com o marcador FRETE_COTACAO_DESATUALIZADA. Mesma saída
      // da checagem prévia: avisa, limpa a seleção, força recotação e sai
      // ANTES do painel genérico — isto não é "tente de novo" nem "confira
      // o pedido" (nenhum pedido nasceu), é "escolha de novo".
      if (ehErroDeFreteDesatualizado(error)) {
        toast.error("O frete mudou, calcule de novo.");
        setSelectedShippingOption(null);
        setForcarNovaCotacaoEm((n) => n + 1);
        levarFocoAoProblema("valores");
        // `setIsSubmitting`/`liberar` ficam para o `finally` logo abaixo —
        // convenção de `travaDeEnvio.ts`: "vai no finally, nunca antes".
        return;
      }
      // FORMAS DE PAGAMENTO POR LOJA (25/09/2026, corrigido no re-review do
      // commit 3c90059d): a MESMA corrida rara do frete acima, agora do lado
      // da forma de pagamento — a RPC recusa com o texto "Esta forma de
      // pagamento não está disponível...". Ao contrário do frete, não
      // precisa de um ramo PRÓPRIO com retorno antecipado: o painel genérico
      // (recusaDoPedido.ts, acao "trocar_pagamento") já fecha o painel e
      // mantém a pessoa NO checkout, onde a seleção some da lista assim que
      // a config atualizar. Só falta pedir a config NOVA — sem isto a opção
      // desligada continuaria aparecendo disponível até um refresh manual da
      // página. Fogo-e-esquece: a tela já segue o caminho normal (toast +
      // painel) abaixo, com ou sem essa atualização ter terminado.
      // O PAGAMENTO PELO APP não está na config que a releitura traz: mora na
      // ficha do boot, que não se relê (caça 28/11/2026 — a cliente escolhia
      // o PIX de novo e recebia a mesma recusa, em laço). Pedido "online"
      // recusado com esta frase É o servidor dizendo `pagamento_online`
      // desligado: o "No app" some daqui até o fim da página, e as guardas
      // de sempre (online stale, transportadora sem online) dizem a saída.
      if (ehErroDeFormaDePagamentoDesligada(error)) {
        if (ehOnline) marcarPagamentoPeloAppRecusado();
        refreshStoreConfig({ onlyConfig: true }).catch(() => {});
      }
      // CUPONS DESLIGADOS (#645): a mesma corrida — a chave virou entre a
      // tela e o clique. A recusa já leva a "Tirar o cupom" (painel
      // genérico); a config nova faz o campo de cupom sumir da tela.
      if (ehErroDeCuponsDesligados(error)) {
        refreshStoreConfig({ onlyConfig: true }).catch(() => {});
      }
      // "Os valores do pedido mudaram": o frete grátis da loja pode ter mudado
      // (a tela o aplica com a config do aparelho). Relida a config, o total
      // na tela passa a bater com o do servidor e o toque seguinte fecha.
      if (saida.acao === "reconferir_carrinho") {
        void relerAConfigDaLoja(refreshStoreConfig);
      }
      // O CUPOM MUDOU ENQUANTO A CLIENTE FINALIZAVA (caça 27/11/2026): com
      // cupom no pedido, a lojista pode ter editado o desconto — e "atualize o
      // carrinho" mandava a cliente ao lugar errado sem dizer o que mudou. A
      // tela relê o cupom AQUI, antes do `finally`: a trava de envio segue
      // fechada (Finalizar, aplicar e tirar cupom esperam) até o total novo
      // estar na tela. `validateCoupon` tem prazo e nunca lança. Só vale se
      // nada mexeu no cupom enquanto isso (mesma conferência, mesma conta):
      // senão quem decide é a conferência mais nova e fica a frase de sempre.
      let saidaDaTela = saida;
      const codigoEnviado: unknown = orderData.couponCode;
      const conferido = cupomConferidoRef.current;
      const cupomDaTela = cupomRef.current;
      // Quando o servidor informa que o subtotal dos itens também mudou, não
      // revalidamos o cupom contra `conferido.subtotal` (velho): a tela fica
      // com "Atualizar o carrinho" e a revalidação roda depois que o carrinho
      // atualizar os preços.
      const subtotalDoServidor = subtotalConferidoPeloServidor(error);
      const subtotalMudouNoServidor =
        subtotalDoServidor !== null &&
        conferido !== null &&
        Math.round(subtotalDoServidor * 100) !==
          Math.round(conferido.subtotal * 100);
      if (
        saida.acao === "reconferir_carrinho" &&
        ehErroDeTotalDivergente(error) &&
        !subtotalMudouNoServidor &&
        typeof codigoEnviado === "string" &&
        codigoEnviado !== "" &&
        cupomDaTela?.code === codigoEnviado &&
        conferido?.code === codigoEnviado &&
        conferido.conta === contaRef.current
      ) {
        // Defesa: o validateCoupon não lança; se um dia lançar, fica a frase
        // de sempre (mesma regra da revalidação em segundo plano).
        let releitura: Awaited<ReturnType<typeof validateCoupon>> | null = null;
        try {
          releitura = await validateCoupon(codigoEnviado, conferido.subtotal);
        } catch {
          releitura = null;
        }
        if (!montadoRef.current) return;
        const recusaDoCupom =
          releitura &&
          cupomConferidoRef.current === conferido &&
          contaRef.current === conferido.conta
            ? recusaDoCupomQueMudou(
                codigoEnviado,
                cupomDaTela.discount,
                releitura,
              )
            : null;
        if (recusaDoCupom) {
          saidaDaTela = recusaDoCupom;
          // Desconto novo: entra na tela JÁ conferido — o total que a cliente
          // vê é o que o próximo toque envia. Cupom que não vale mais fica
          // até ela tocar em "Tirar o cupom" (a RPC recusaria pelo nome).
          if (releitura?.valid) {
            cupomConferidoRef.current = { ...conferido };
            ultimaConferenciaDoCupomRef.current = Date.now();
            setAppliedCoupon({
              code: codigoEnviado,
              discount: releitura.discount,
              conta: conferido.conta,
            });
          }
        }
      }
      // createOrder relança o erro sem avisar; a tradução para a cliente
      // fica aqui, no toast e no painel.
      // A mesma decisão alimenta o toast e o painel: só a tela conhece a
      // incerteza de uma tentativa anterior.
      toast.error(mensagemDoAvisoDePedido(saidaDaTela));
      // O toast é o AVISO — ele alcança quem não está olhando esta parte da
      // tela. O painel abaixo é a AÇÃO. Os dois convivem de propósito: até
      // 28/08/2026 só existia o toast, ele sumia sozinho e não levava a lugar
      // nenhum, e a pessoa ficava parada no último clique com o dinheiro na mão.
      setRecusaDoUltimoClique(
        saidaDaTela.acao === "remover_cupom" &&
          typeof codigoEnviado === "string"
          ? { ...saidaDaTela, codigoDoCupomRecusado: codigoEnviado }
          : saidaDaTela,
      );
      levarFocoAoProblema("recusa");
    } finally {
      if (montadoRef.current) setIsSubmitting(false);
      travaDeEnvioRef.current.liberar();
    }
  };

  /**
   * "Tentar de novo" de quem compra SEM CONTA: reenvia EXATAMENTE a compra que
   * ficou sem resposta — o `PedidoCongelado` guardado no instante do envio, com
   * a mesma chave de idempotência. Seguro porque o banco devolve o pedido que
   * já nasceu para a mesma chave e nenhuma gravação (estoque, cupom) acontece
   * antes do INSERT do pedido (create_marketplace_order_v23/v24).
   *
   * 🔴 Nunca remonta o payload do formulário/carrinho: se a cliente mudou
   * qualquer coisa desde então, a impressão digital mudaria, a chave giraria e
   * nasceria um SEGUNDO pedido. É por isso que o "Finalizar" fica travado
   * enquanto o painel está na tela.
   */
  const reenviarPedidoCongelado = async () => {
    const pedido = pedidoCongeladoRef.current;
    if (!pedido) return;
    // Entrou numa conta no meio do caminho: o banco só devolve o pedido da
    // chave ao MESMO dono (convidada = sem dono). Reenviar o payload de
    // convidada sob uma sessão criaria um pedido NOVO — então não reenvia; o
    // painel sai e o "Finalizar" volta, já como cliente com conta.
    if ((user?.id ?? null) !== pedido.contaEsperada) {
      pedidoCongeladoRef.current = null;
      limparPedidoSemResposta();
      setRecusaDoUltimoClique(null);
      return;
    }
    if (isOffline) {
      toast.error(
        "Sem conexão — nada foi enviado. Tente de novo quando a internet voltar.",
      );
      return;
    }
    if (!travaDeEnvioRef.current.tentarEntrar()) return;
    setRecusaDoUltimoClique(null);
    setIsSubmitting(true);
    setIsSummaryPanelOpen(false);
    // A TELA não basta (caça 28/11/2026): o token que vai na RPC é o da sessão
    // do aparelho AGORA. Outra aba que entrou numa conta enquanto a leitura
    // desta espera a trava dela (segundos, com rede lenta) faria o reenvio
    // sair na conta da outra pessoa — e, com outro dono, a mesma chave não
    // devolve o pedido já gravado: nasceria um SEGUNDO (estoque e cupom
    // gastos duas vezes). Mesma conferência e mesma saída do Finalizar.
    const conferencia = await conferirSessaoAntesDoEnvio(pedido.contaEsperada);
    if (conferencia.recusa) {
      if (montadoRef.current) {
        toast.error(conferencia.recusa.mensagem);
        if (conferencia.semRede) {
          // Sem internet a conta não mudou: a compra congelada segue, e o
          // reenvio exato continua sendo a saída (como no `isOffline` acima).
          setRecusaDoUltimoClique({
            acao: "reenviar_mesma_compra",
            mensagem: MENSAGEM_DE_REENVIO_SEM_CONTA,
          });
        } else {
          // O login mudou: a compra congelada (nome, WhatsApp e endereço da
          // visitante) sai do aparelho, como no ramo de conta acima.
          pedidoCongeladoRef.current = null;
          limparPedidoSemResposta();
          setRecusaDoUltimoClique(conferencia.recusa);
        }
        levarFocoAoProblema("recusa");
        setIsSubmitting(false);
      }
      travaDeEnvioRef.current.liberar();
      return;
    }
    await enviarPedido(pedido, {
      tokenDaConta: conferencia.tokenDaConta,
      reenvio: true,
    });
  };

  const voltarAoCarrinhoComItensDoPedido = () => {
    if (!montadoRef.current) return;
    const itens = itensDoPedidoParaRestaurarRef.current;
    itensDoPedidoParaRestaurarRef.current = [];
    const cupomParaRestaurar = cupomDoPedidoParaRestaurarRef.current;
    cupomDoPedidoParaRestaurarRef.current = null;
    for (const item of itens) {
      addToCart(
        item.product,
        item.quantity,
        chaveDaLinha(item) || undefined,
        item.variantNames,
      );
    }
    if (cupomParaRestaurar && cupomParaRestaurar.conta === contaRef.current) {
      const armazenamento = sessionStorageSeguro();
      const rascunhoAtual = lerRascunhoDoCheckout(armazenamento);
      salvarRascunhoDoCheckout(armazenamento, {
        ...(rascunhoAtual ?? rascunhoVazio()),
        cupom: cupomParaRestaurar.codigo,
        contaDoCupom: cupomParaRestaurar.conta,
      });
    }
    onNavigate("cart");
  };

  // CHECKOUT-070 (#197): saída para quem teve o pagamento online recusado —
  // cancela o pedido (devolve estoque) e devolve o cliente ao carrinho para
  // ele concluir escolhendo "pagar na entrega". Só existe para sessão
  // autenticada: `update_order_status_atomic` recusa qualquer chamador sem
  // `auth.uid()` desde o PEDIDO-010 (#115) — pedido de convidado não tem
  // sessão para passar nessa guarda, e isso não é contornado aqui (ver botão
  // condicionado a `user` abaixo, e o relatório desta task).
  //
  // Achados 1 e 2 da revisão: nunca confiar no retorno de updateOrderStatus
  // para decidir "foi cancelado". O ramo offline de useOrders empilha a
  // mudança e RESOLVE sem lançar (ele foi escrito para o admin); e a
  // mensagem de guarda "Apenas pedidos pendentes..." é a MESMA (P0001) tanto
  // para "o pg_cron já cancelou" quanto para "o lojista adiantou para
  // processing" — casos opostos. Por isso o handler relê o status real do
  // pedido depois de chamar a RPC (RLS do dono permite) e só navega quando a
  // releitura confirma 'cancelled'. Qualquer outra coisa é falha segura.
  const handleCancelarPedidoESairDoPagamento = async () => {
    // Proteção contra clique duplo. Precisa ser REF, não o estado
    // `isCancelandoPedido`: dois cliques síncronos (dois `dispatchEvent` na
    // mesma tarefa, antes de qualquer re-render) leriam o mesmo `false`
    // fechado no closure de cada chamada — o React 18 agrupa os dois
    // `setIsCancelandoPedido(true)` num único commit, então checar o ESTADO
    // aqui não pegaria o segundo clique a tempo. Mutação de ref é síncrona.
    if (isCancelandoPedidoRef.current) return;
    isCancelandoPedidoRef.current = true;
    const contaQueCancelou = contaRef.current;
    devolverFocoDoCancelarRef.current = true;
    setTentativasDeCancelar((n) => n + 1);

    setIsCancelandoPedido(true);
    setErroCancelamento(null);
    try {
      if (isOffline) {
        // Sem rede, `updateOrderStatus` (useOrders.ts) já rejeita sozinho
        // para o cliente (achado 1, rodada 5) — mas checar aqui evita até a
        // viagem até lá. Mesma frase de `ErroCancelamentoOfflineRecusado`
        // (achado 3, rodada 6): mesma causa, mesmo texto, os dois lugares.
        setErroCancelamento(
          "Sem conexão com a internet. O pedido não foi cancelado — conecte-se e tente de novo.",
        );
        return;
      }

      // Achado 2, rodada 5 da revisão de risco pré-publicação (26/09/2026):
      // a migration 80 (outra frente) ensina `update_order_status_atomic` a
      // recusar, com P0001, o cancelamento de um pedido cujo cartão ainda
      // pode estar em confirmação com o banco — texto específico e honesto
      // ("Aguarde a confirmação ou fale com a loja antes de cancelar").
      // Sem guardar este erro, o `console.error` abaixo o jogava fora e a
      // releitura (que confirma `pending`, porque a guarda barrou a
      // gravação) caía direto no genérico "Tente novamente" — escondendo do
      // cliente exatamente a explicação que a guarda deu.
      let erroRpc: unknown;
      try {
        // MESMA rpc que a reconciliação da #180 (PR #198) já ensinou a
        // gravar payment_status — não existe, e não deve existir, outro
        // caminho de cancelamento neste front. `silent=true`: o toast de
        // 2500ms do useOrders someria antes do cliente ler; o erro fica no
        // banner fixo abaixo, como erroCancelamento.
        // A tela mostra "aguardando": se o webhook já gravou `pago`, a edge
        // responde "mudou" e NÃO cancela o pedido pago.
        await updateOrderStatus(
          orderId,
          "cancelled",
          undefined,
          true,
          undefined,
          { pagamentoEsperado: "aguardando" },
        );
      } catch (erro) {
        // Não decide aqui: a RPC pode recusar com a MESMA mensagem P0001
        // por dois motivos opostos (pg_cron já cancelou vs. lojista
        // adiantou), ou pela nova guarda do cartão. Quem decide é a
        // releitura logo abaixo — `erroRpc` só alimenta a MENSAGEM do caso
        // em que a releitura confirma que nada mudou (segue `pending`).
        console.error("Erro ao chamar RPC de cancelamento:", erro);
        erroRpc = erro;
      }

      if (!montadoRef.current || contaRef.current !== contaQueCancelou) return;

      const { data, error: erroLeitura } = await aguardarComPrazo(
        Promise.resolve(
          supabase
            .from("marketplace_orders")
            .select("status")
            .eq("id", orderId)
            .single(),
        ),
        PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
        () => erroDeConsultaSemResposta(),
      ).catch((erro: unknown) => ({ data: null, error: erro }));

      if (!montadoRef.current || contaRef.current !== contaQueCancelou) return;

      const statusFinal = data?.status;
      if (erroLeitura || statusFinal !== "cancelled") {
        console.error("Cancelamento não confirmado:", erroLeitura);
        // A releitura confirmando `pending` (nem cancelado, nem adiantado)
        // é o retrato exato de uma guarda P0001 que recusou a gravação —
        // `mensagemAmigavelErroAtualizacaoStatus` já sabe repassar o texto
        // da RPC nesse caso (e cai no genérico sozinha se não for P0001).
        const guardaBarrouComMensagemPropria =
          !erroLeitura &&
          statusFinal === "pending" &&
          erroRpc !== null &&
          typeof erroRpc === "object" &&
          (erroRpc as { code?: unknown }).code === "P0001";
        // Achado 1, rodada 6: a própria recusa da guarda já É a prova de que
        // o cartão pode estar vivo — "Cancelar pedido" bateria na mesma
        // recusa de novo. Ver o comentário grande em
        // `cancelamentoBloqueadoPelaGuardaDoCartao`, acima: NUNCA
        // `pedidoTemCobrancaIncerta` aqui, que também esconderia "Pagar com
        // PIX".
        // S1 (04/10/2026): o cancelamento agora passa pela edge, que anula
        // a cobrança no MP antes. Cartão em análise e "acabou de ser pago"
        // são a mesma situação da guarda acima para este botão: cancelar de
        // novo bateria na mesma resposta — esconde só ele (o pago aparece na
        // tela de pedidos quando a confirmação chegar). "Tente de novo" e
        // "mudou" mantêm o botão.
        const naoConcluidoPelaEdge =
          erroRpc instanceof ErroCancelamentoNaoConcluido ? erroRpc : null;
        // "mudou": o pagamento andou (o caso que dói é o `pago` que a tela
        // ainda não sabia). Lê a vaga AGORA, sem esperar os 10 s: a tela
        // troca o erro por "Pagamento confirmado" em vez de deixar a cliente
        // sem saber que pagou.
        if (naoConcluidoPelaEdge?.desfecho === "mudou") {
          void lerAVagaAgoraRef.current?.(orderId);
        }
        if (
          guardaBarrouComMensagemPropria ||
          naoConcluidoPelaEdge?.desfecho === "em_analise" ||
          naoConcluidoPelaEdge?.desfecho === "ja_pago"
        ) {
          setCancelamentoBloqueadoPelaGuardaDoCartao(true);
        }
        // Precedente ADMIN-010 (#94): só não segue em frente quando a
        // gravação não é confirmada — nunca leva o cliente ao carrinho como
        // se o cancelamento tivesse dado certo.
        setErroCancelamento(
          statusFinal && statusFinal !== "pending"
            ? "Este pedido não está mais pendente — o lojista já deve ter começado a prepará-lo. Fale com a loja se ainda quiser cancelar."
            : naoConcluidoPelaEdge
              ? naoConcluidoPelaEdge.message
              : guardaBarrouComMensagemPropria
                ? mensagemAmigavelErroAtualizacaoStatus(erroRpc)
                : "Não foi possível confirmar o cancelamento. Tente novamente.",
        );
        return;
      }

      // Solta a bandeira ANTES de navegar: `voltarAoCarrinhoComItensDoPedido`
      // chama `onNavigate("cart")` ainda neste `try`, antes do `finally` e do
      // `useLayoutEffect`. No App real, `handleNavigate("cart")` consulta
      // `haEnvioDoCheckoutEmCurso()` sincronamente e barraria o próprio
      // retorno ao carrinho se a bandeira ainda estivesse ligada.
      marcarEnvioDoCheckout(false);
      isCancelandoPedidoRef.current = false;
      setIsCancelandoPedido(false);
      voltarAoCarrinhoComItensDoPedido();
    } finally {
      isCancelandoPedidoRef.current = false;
      if (montadoRef.current) setIsCancelandoPedido(false);
    }
  };

  // Achado 4, rodada 4 da revisão de risco pré-publicação (26/09/2026): a
  // caixa âmbar terminal (N7 — "pode ter sido cobrado") e a caixa vermelha
  // terminal DEPOIS de um erro ambíguo (achado 1) não tinham NENHUM botão —
  // um beco sem saída de verdade. Mesmo mecanismo já usado em
  // `SuccessView`/`PagamentoForaDoPrazoView` (wa.me com DDI 55 prefixado
  // para número de 10 ou 11 dígitos), não um novo. Ainda NÃO oferece "Ver
  // meus pedidos": aquela tela ainda deixa cancelar um pedido com cartão
  // incerto até a correção do lado dela (outra frente, `OrderDetailsView`).
  const numeroLimpoDoCheckout = limparTelefoneBrasileiro(config.whatsappNumber);
  const lojaTemWhatsappNoCheckout = lojaTemWhatsapp(config.whatsappNumber);
  // Quem compra SEM CONTA e não recebeu resposta do servidor: o mesmo canal
  // da tela de sucesso, mas SEM prometer um número de pedido que ela nunca
  // viu — a mensagem pergunta pelo pedido com o nome dela.
  const falarComALojaSemConfirmacao = () => {
    if (!lojaTemWhatsappNoCheckout) return;
    let phone = numeroLimpoDoCheckout;
    if (phone.length === 11 || phone.length === 10) phone = `55${phone}`;
    const nome = (
      pedidoCongeladoRef.current?.orderData.customer as
        | { name?: string }
        | undefined
    )?.name;
    const mensagem = `Olá! Tentei finalizar um pedido pelo app${nome ? ` (em nome de ${nome})` : ""}, mas não recebi a confirmação. Podem me ajudar?`;
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(mensagem)}`;
    // "noopener,noreferrer": mesma razão das duas funções de WhatsApp acima.
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };
  // Loja em manutenção ou pausada no último clique: o pedido não nasceu,
  // então a mensagem não cita número nem confirmação — apenas abre o contato.
  const falarComALojaSobrePausa = () => {
    if (!lojaTemWhatsappNoCheckout) return;
    let phone = numeroLimpoDoCheckout;
    if (phone.length === 11 || phone.length === 10) phone = `55${phone}`;
    const mensagem =
      "Olá! Tentei finalizar um pedido pelo app, mas a loja não está aceitando pedidos agora. Podem me ajudar?";
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(mensagem)}`;
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };
  // Pagamento pausado com o PEDIDO JÁ CRIADO (tela de erro e retomada): a
  // lojista precisa ver o número, senão a mensagem de cima ("a loja não está
  // aceitando pedidos") nega um pedido que existe. Sem pedido em mãos, cai na
  // mensagem de sempre.
  const falarComALojaSobrePausaDoPedido = () => {
    const idDoPedido = retomarPedidoId ?? orderId;
    if (!idDoPedido) {
      falarComALojaSobrePausa();
      return;
    }
    if (!lojaTemWhatsappNoCheckout) return;
    let phone = numeroLimpoDoCheckout;
    if (phone.length === 11 || phone.length === 10) phone = `55${phone}`;
    const mensagem = `Olá! Tentei pagar o pedido #${numeroDoPedido(idDoPedido)} pelo app, mas o pagamento pelo app está pausado. Podem me ajudar a combinar o pagamento?`;
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(mensagem)}`;
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };
  // C4 (M1): o pedido vem por parâmetro — na retomada do cartão em dúvida o
  // `orderId` ainda não foi ligado (nada monta), e o pedido é o retomado.
  // Caça r0912 (achado 4): o texto segue o método do pedido — "ja_pago" é o
  // desfecho do Pix, e a loja procurava a cobrança de cartão. A retomada em
  // dúvida (sentinela) é sempre cartão: `metodo` assume "cartao" (o texto de
  // sempre) quando quem chama não sabe o método.
  const falarComALojaSobreCartao = (
    idDoPedido: string,
    metodo: MetodoOnline = "cartao",
  ) => {
    if (!lojaTemWhatsappNoCheckout) return;
    let phone = numeroLimpoDoCheckout;
    if (phone.length === 11 || phone.length === 10) phone = `55${phone}`;
    const doPagamento = metodo === "pix" ? "por Pix" : "de cartão";
    const mensagem = `Olá! Meu pedido #${numeroDoPedido(idDoPedido)} tem um pagamento ${doPagamento} pendente de confirmação. Podem me ajudar?`;
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(mensagem)}`;
    // Achado 2, rodada 5 (addendum): sem "noopener", a aba nova do wa.me
    // ganha `window.opener` apontando para esta tela — o destino (nem
    // sempre sob nosso controle: é o wa.me/WhatsApp Web) poderia navegar
    // esta aba por baixo (reverse tabnabbing). "noreferrer" some com o
    // cabeçalho Referer para o wa.me. Só os 3 pontos deste arquivo (achado
    // do revisor); outros `globalThis.open` de WhatsApp no app (grep
    // "globalThis.open" fora daqui) ficam de fora do escopo desta rodada.
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };
  const handleFalarComALojaSobreCartao = () =>
    falarComALojaSobreCartao(orderId);
  // Só a saída do cancelamento barrado (`ja_pago` da edge, em análise, guarda
  // do banco): ali o pedido pode ser Pix, e o texto segue o método dele. Os
  // outros botões "Falar com a loja" são da cobrança de CARTÃO em dúvida e
  // ficam com o texto de cartão, mesmo que a tela já esteja em modo Pix.
  const handleFalarComALojaSobreCancelamentoBarrado = () =>
    falarComALojaSobreCartao(orderId, metodoDoPedido);
  // Loja sem CEP de origem: a conversa começa pelo motivo (o frete não sai pelo app).
  const falarComALojaSobreOFrete = () => {
    let phone = numeroLimpoDoCheckout;
    if (phone.length === 11 || phone.length === 10) phone = `55${phone}`;
    const mensagem =
      "Olá! Quero comprar pelo app, mas o frete ainda não está disponível. Podem me ajudar?";
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(mensagem)}`;
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };

  // Visitante que nasceu da queda da sessão com o pagamento da conta na tela:
  // nada de carrinho vazio com "Voltar ao carrinho" nem formulário de compra
  // nova até ela entrar de novo ou dispensar o aviso. Nenhum dado da conta
  // aparece aqui (a tela de visitante não tem nenhum).
  if (!user && avisoDaSessaoQueCaiu) {
    return (
      <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0">
        <PainelDoCartao
          tom="alerta"
          focarNoTitulo
          titulo={AVISO_PIX_SEM_SESSAO}
        >
          <BotaoDoCartao variante="primario" onClick={() => onNavigate("auth")}>
            Entrar de novo
          </BotaoDoCartao>
          <BotaoDoCartao
            onClick={() => {
              esquecerAvisoDeSessaoQueCaiu();
              setAvisoDaSessaoQueCaiu(false);
            }}
          >
            Continuar sem entrar
          </BotaoDoCartao>
        </PainelDoCartao>
      </div>
    );
  }

  if (retomadaBloqueadaPorSentinela && retomarPedidoId) {
    return (
      <VerificacaoDoPagamento
        orderId={retomarPedidoId}
        onVerMeusPedidos={() => onNavigate("orders")}
        onFalarComALoja={
          lojaTemWhatsappNoCheckout
            ? () => falarComALojaSobreCartao(retomarPedidoId)
            : undefined
        }
        onRetomadaLiberada={liberarRetomadaDepoisDaVerificacao}
        onPagarComPix={pagarComPixDepoisDaVerificacao}
      />
    );
  }

  // A leitura do pedido ainda em voo (primeira vez) e o "Tentar de novo"
  // relendo compartilham a tela "Abrindo o pedido…": nenhuma das duas sabe
  // ainda o que o pedido é, e o formulário de pedido NOVO não pode aparecer
  // por baixo (`leituraDaRetomadaPendente`, acima).
  if (
    (retomadaFalhouNaLeitura !== null || leituraDaRetomadaPendente) &&
    retomarPedidoId
  ) {
    return (
      <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0">
        <h1 className="text-lg font-bold text-foreground">
          Retomar o pagamento do pedido
        </h1>
        {retomadaFalhouNaLeitura !== "falhou" ? (
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" />
            Abrindo o pedido…
          </p>
        ) : (
          <>
            <p
              role="alert"
              className="text-sm font-medium text-red-700 dark:text-red-400"
            >
              Não foi possível abrir o pagamento deste pedido agora. Nada foi
              cobrado nesta tentativa.
            </p>
            <Button
              onClick={() => {
                setFalhaDaRetomada({
                  pedido: retomarPedidoId,
                  estado: "relendo",
                });
                setTentativaDaRetomada((n) => n + 1);
              }}
              className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
            >
              Tentar de novo
            </Button>
          </>
        )}
        <Button
          onClick={() => onNavigate("orders")}
          variant="outline"
          className="w-full rounded-xl"
        >
          Ver meus pedidos
        </Button>
      </div>
    );
  }

  if (retomadaJaPaga && confirmacaoDaRecarga) {
    if (confirmacaoDaRecarga.tipo === "pedido-cancelado") {
      return <PedidoCanceladoAposPagamentoView onNavigate={onNavigate} />;
    }
    if (confirmacaoDaRecarga.tipo === "fora-do-prazo") {
      return (
        <PagamentoForaDoPrazoView
          orderId={confirmacaoDaRecarga.pedidoId}
          valor={confirmacaoDaRecarga.valor}
          parcelamento={confirmacaoDaRecarga.parcelamento}
          onNavigate={onNavigate}
        />
      );
    }
    return (
      <PagamentoConfirmadoView
        orderId={confirmacaoDaRecarga.pedidoId}
        valor={confirmacaoDaRecarga.valor}
        parcelamento={confirmacaoDaRecarga.parcelamento}
        onNavigate={onNavigate}
      />
    );
  }

  if (retomadaSemPagamentoPendente) {
    return (
      <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0">
        <h1 className="text-lg font-bold text-foreground">
          Este pedido não está aguardando pagamento
        </h1>
        <p className="text-sm text-muted-foreground">
          Ele já foi pago, cancelado ou o prazo para pagar acabou. Abra "Ver
          meus pedidos" para conferir a situação dele.
        </p>
        <Button
          onClick={() => onNavigate("orders")}
          variant="outline"
          className="w-full rounded-xl"
        >
          Ver meus pedidos
        </Button>
      </div>
    );
  }

  // Estados finais detectados pelo acompanhamento (polling / tempo real) têm
  // precedência sobre `retomadaEscolhendoForma` ("Como você quer pagar este
  // pedido?") e sobre a tela de pagamento — evitando oferecer nova cobrança
  // quando o pedido já foi pago, recebido fora do prazo, cancelado ou encerrado.
  if (pedidoAcompanhado && statusPagamentoPix !== null) {
    if (statusPagamentoPix === "pedido-cancelado") {
      return <PedidoCanceladoAposPagamentoView onNavigate={onNavigate} />;
    }

    // CHECKOUT-090: pagamento confirmado — troca o QR (e o aviso de reserva
    // de 30 minutos, que é justamente a frase que faz o cliente achar que
    // falhou) pela confirmação. Ramos separados, ANTES do JSX do QR: os três
    // (QR, confirmado, fora do prazo) nunca podem coexistir na tela.
    if (statusPagamentoPix === "confirmado") {
      return (
        <PagamentoConfirmadoView
          orderId={pedidoAcompanhado}
          valor={valorDoPedido}
          parcelamento={parcelamentoConfirmado}
          previsaoDeEntrega={previsaoDeEntrega}
          onNavigate={onNavigate}
        />
      );
    }

    if (statusPagamentoPix === "nao-concluido") {
      return (
        <AvisoDePixEncerrado
          orderId={pedidoAcompanhado}
          pagamentoNaoConcluido
          onVerMeusPedidos={() => onNavigate("orders")}
          onVoltarAoCarrinho={
            itensDoPedidoParaRestaurarRef.current.length > 0
              ? voltarAoCarrinhoComItensDoPedido
              : undefined
          }
        />
      );
    }

    if (statusPagamentoPix === "fora-do-prazo") {
      return (
        <PagamentoForaDoPrazoView
          orderId={pedidoAcompanhado}
          valor={valorDoPedido}
          parcelamento={parcelamentoConfirmado}
          onNavigate={onNavigate}
        />
      );
    }
  }

  if (retomadaEscolhendoForma) {
    return (
      <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0">
        <h1 className="text-lg font-bold text-foreground">
          {onlineLigado
            ? "Como você quer pagar este pedido?"
            : "Pagamento pelo app pausado"}
        </h1>
        {/* `role="alert"`, não `status`: o aviso nasce JUNTO com a troca
            de tela, já preenchido — uma região `status` montada cheia não é
            anunciada pelo leitor de tela (mesmo defeito do dd346db4). */}
        {avisoDaRetomada && (
          <p role="alert" className="text-sm font-medium text-red-700">
            {avisoDaRetomada}
          </p>
        )}
        {onlineLigado && (
          <p className="text-sm text-muted-foreground">
            Nada é cobrado até você escolher e confirmar o pagamento.
          </p>
        )}
        {!onlineLigado ? (
          <>
            <p role="alert" className="text-sm font-medium text-amber-800">
              A loja pausou o pagamento pelo app. Fale com a loja para combinar
              o pagamento.
            </p>
            {lojaTemWhatsappNoCheckout && (
              <BotaoWhatsapp
                onClick={falarComALojaSobrePausaDoPedido}
                className="rounded-xl"
              >
                Falar com a loja
              </BotaoWhatsapp>
            )}
            <Button
              onClick={() => onNavigate("orders")}
              variant="outline"
              className="w-full rounded-xl"
            >
              Ver meus pedidos
            </Button>
          </>
        ) : (
          <>
            {/* A lista de formas SÓ aparece quando a config do cartão está
                pronta: com ela ainda carregando, "Pagar com PIX" sozinho
                pareceria a lista final (bug do teste real da 1.5.14/1.5.15). Em
                erro, a frase diz a verdade — não deu para conferir — em vez de
                fingir "cartão desligado"; o PIX não depende dessa leitura e fica
                como opção explícita. Nenhum caminho cobra sozinho: PIX e cartão
                só com toque. */}
            {estadoDoCartao.estado === "carregando" && (
              <p
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                Carregando formas de pagamento…
              </p>
            )}
            {estadoDoCartao.estado === "erro" && (
              <>
                <p role="alert" className="text-sm font-medium text-amber-800">
                  Não foi possível conferir se o cartão está disponível agora.
                </p>
                <Button
                  onClick={() => estadoDoCartao.tentarDeNovo()}
                  className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
                >
                  Tentar de novo
                </Button>
              </>
            )}
            {configDoCartao && (
              <Button
                onClick={() => escolherFormaDaRetomada("cartao")}
                className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
              >
                {rotuloDaOpcaoDeCartao(configDoCartao)}
              </Button>
            )}
            {estadoDoCartao.estado !== "carregando" && (
              <Button
                onClick={() => escolherFormaDaRetomada("pix")}
                variant="outline"
                className="min-h-11 w-full rounded-xl"
              >
                Pagar com PIX
              </Button>
            )}
          </>
        )}
      </div>
    );
  }

  if (aguardandoPagamento && orderId) {
    // C5 (front B2, 02/10/2026): cobrança de cartão em DÚVIDA nesta sessão —
    // nenhuma order confirmada chegou à tela, então nada de "em análise pelo
    // banco", e nada de "Tentar de novo" (o Brick pediria o cartão de novo:
    // token novo sobre a dúvida). A verificação do C4 só consulta
    // (`metodo: "verificar"`), sem PIX, sem cancelar, sem cartão novo:
    // - resposta do POST sem order (`cobrancaEmDuvida`): começa por ela;
    // - erro ambíguo do cartão (o mesmo `cartaoEmAnalise` que abria a caixa
    //   âmbar, em modo cartão e não terminal): uma consulta ao abrir.
    // Terminal fica na caixa âmbar de sempre (a frase da edge). Em modo PIX
    // (a saída A2 com o cartão vivo) também: lá "Tentar de novo" é o mesmo
    // pedido de PIX que a edge só atende quando cancela o cartão.
    const verificacaoNaSessao =
      cobrancaEmDuvida ??
      (metodoDoPedido === "cartao" &&
      erroPagamento?.cartaoEmAnalise === true &&
      erroPagamento.categoria !== "terminal"
        ? { pontoDePartida: undefined }
        : null);
    if (verificacaoNaSessao) {
      return (
        <VerificacaoDoPagamento
          orderId={orderId}
          onVerMeusPedidos={() => onNavigate("orders")}
          onFalarComALoja={
            lojaTemWhatsappNoCheckout
              ? handleFalarComALojaSobreCartao
              : undefined
          }
          onRetomadaLiberada={liberarRetomadaDepoisDaVerificacao}
          onPagarComPix={pagarComPixDepoisDaVerificacao}
          pontoDePartida={verificacaoNaSessao.pontoDePartida}
        />
      );
    }

    // Lote 210: o SERVIDOR já gravou o pedido como morto (expirado, ou
    // cancelado) — "Finalize o pagamento" e "Seu pedido está reservado"
    // passam a ser mentira. Os casos de recusa/estorno já saem pela tela de
    // "não concluído", acima; este cobre o vencido/cancelado, e a caixa de
    // baixo (aviso do PIX ou "não concluído" do cartão) fala por si.
    const pedidoMortoNaTela = pedidoMortoNoServidorId === orderId;
    const mortoNaRecarga =
      pedidoMortoNaRecarga !== null && pedidoMortoNaRecarga.pedidoId === orderId
        ? pedidoMortoNaRecarga
        : null;
    return (
      // Mesma coluna do formulário (`mx-auto max-w-md`): sem ela, o cliente
      // saía de uma tela de 448px de largura e caía numa que esticava o texto
      // "Seu pedido está reservado…" de ponta a ponta em tela larga.
      //
      // P77 (computador): SÓ quando a tela do Pix tem o QR (`has-[figure]`) a
      // coluna alarga para 768 px, onde o PagamentoOnline vira duas colunas. O
      // cartão, o aviso de Pix encerrado, os erros e o "carregando" não têm
      // figura: seguem na coluna estreita.
      <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0 lg:has-[figure]:max-w-3xl">
        {!pedidoMortoNaTela && (
          <TituloQueRecebeOFoco
            nivel={1}
            semFocoNaAbertura
            className="text-lg font-bold text-zinc-900"
            aria-describedby={
              valorFinalDiferenteDoCarrinho
                ? "checkout-valor-final-do-pedido"
                : undefined
            }
          >
            Finalize o pagamento
          </TituloQueRecebeOFoco>
        )}
        {valorFinalDiferenteDoCarrinho && (
          <AvisoDeValorFinal
            antes={valorDoCarrinhoAntes}
            valor={valorDoPedido}
          />
        )}
        {pedidoMortoNaTela ? null : metodoDoPedido === "cartao" ? (
          <p className="flex items-start gap-2 rounded-xl border border-blue-200 px-3 py-2 text-xs leading-snug text-zinc-600">
            <Info
              aria-hidden="true"
              className="size-4 shrink-0 text-blue-600"
            />
            <span>Reservamos seus itens enquanto você paga.</span>
          </p>
        ) : (
          <p className="text-xs text-zinc-500">
            Seu pedido está reservado. Sem confirmação do pagamento, o pedido
            pode ser cancelado. Se você já pagou, fale com a loja.
          </p>
        )}
        {mortoNaRecarga ? (
          mortoNaRecarga.eraPix ? (
            <AvisoDePixEncerrado
              orderId={orderId}
              onVerMeusPedidos={() => onNavigate("orders")}
            />
          ) : (
            <section
              aria-label="Pedido encerrado"
              className="mx-auto w-full max-w-md space-y-4 rounded-2xl border border-zinc-100 bg-white p-4 sm:p-6"
            >
              <h1 className="text-lg font-bold text-foreground">
                Este pedido não está aguardando pagamento
              </h1>
              <p role="alert" className="text-sm text-amber-800">
                O prazo para pagar acabou ou este pedido foi cancelado. Já
                pagou? Não faça outro pedido. Confira em Meus pedidos se o
                pagamento foi confirmado.
              </p>
              <Button
                type="button"
                onClick={() => onNavigate("orders")}
                className="min-h-12 w-full rounded-xl bg-zinc-900 font-bold text-white hover:bg-zinc-800 active:bg-zinc-700"
              >
                Ver meus pedidos
              </Button>
            </section>
          )
        ) : erroPagamento?.cartaoEmAnalise ? (
          // B3 da revisão de risco pré-publicação (26/09/2026, reforçado na
          // rodada 2): NUNCA "Cancelar pedido" nem "Pagar com PIX" aqui — o
          // cartão pode ter sido cobrado ou ainda ser aprovado pelo banco, e
          // os dois botões arriscam dinheiro (cancelar cobraria por um
          // pedido morto; PIX duplicaria a cobrança se o cartão for aprovado
          // depois).
          //
          // "Tentar de novo" (rodada 2) SÓ quando `categoria` é recuperável:
          // ele limpa o erro e remonta `<PagamentoOnline>`, que repete o
          // MESMO pedido — a edge responde o MESMO 409 enquanto o cartão
          // segue vivo, 'pago' se foi aprovado, ou cria o PIX quando o
          // cartão finalmente morreu (recusado/expirado). Isso é o que
          // resolve o cenário "o webhook soltou a vaga mas a tela nunca
          // reconsulta" do achado B2.
          //
          // Terminal com o sinal (achado N7 — "pode ter sido cobrado"):
          // NENHUM botão, nem "Tentar de novo" — a loja já vai conferir na
          // mão, e tentar de novo bateria na MESMA resposta terminal.
          //
          // Sem botão de "continuar acompanhando" nos dois casos: a
          // verificação periódica do pagamento (useEffect logo abaixo desta
          // função) já roda sozinha enquanto esta tela está montada e troca
          // para `<PagamentoConfirmadoView>` assim que o banco decidir.
          <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-start gap-3">
              <Clock
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-amber-600"
              />
              {/* C5 (front B2): sem order confirmada na tela, nunca "em
                  análise pelo banco". O não terminal só chega aqui em modo
                  PIX (em modo cartão a dúvida é a verificação, acima).
                  A `key` é a frase: ver a caixa vermelha, abaixo. */}
              <p
                key={
                  erroPagamento.categoria === "terminal"
                    ? erroPagamento.mensagem
                    : "cobranca-em-duvida"
                }
                ref={textoDoErroDoPagamentoRef}
                role={erroFalaPeloFoco ? undefined : "alert"}
                tabIndex={-1}
                className="text-sm font-medium text-amber-800 outline-none"
              >
                {erroPagamento.categoria === "terminal"
                  ? erroPagamento.mensagem
                  : "Não conseguimos confirmar se a tentativa de pagamento com cartão deste pedido foi cobrada. Para não cobrar duas vezes, o PIX só é gerado depois dessa confirmação."}
              </p>
            </div>
            {erroPagamento.categoria === "terminal" ? (
              // Achado 4, rodada 4 da revisão de risco pré-publicação
              // (26/09/2026): o N7 ficava sem NENHUM botão — um beco sem
              // saída de verdade, mesmo sabendo que a loja "vai conferir e
              // confirmar em breve". "Falar com a loja" dá um jeito honesto
              // de acelerar isso, quando a loja tem WhatsApp configurado.
              //
              // Achado 1, rodada 8: SEM WhatsApp configurado, o beco
              // continuava de pé — "Ver meus pedidos" fecha o último caso.
              // Seguro com a migration 80 no ar (condição para ligar o
              // cartão): a tela de pedidos não oferece nada que cobra, e
              // cancelar por lá esbarra na MESMA guarda P0001 com a mesma
              // mensagem.
              lojaTemWhatsappNoCheckout ? (
                <BotaoWhatsapp
                  onClick={handleFalarComALojaSobreCartao}
                  className="rounded-xl"
                >
                  Falar com a loja
                </BotaoWhatsapp>
              ) : (
                <Button
                  onClick={() => onNavigate("orders")}
                  variant="outline"
                  className="w-full rounded-xl border-amber-300 text-amber-900 hover:bg-amber-100"
                >
                  Ver meus pedidos
                </Button>
              )
            ) : (
              <>
                {/* Achado 2, rodada 3 da revisão de risco pré-publicação: um
                    POST de cartão sem corpo de resposta (rede caiu, 502)
                    cai aqui — não sabemos se o Mercado Pago aprovou. O
                    aviso deixa claro que "Tentar de novo" é a única ação
                    que resolve, sem prometer um prazo que não existe. */}
                <p className="text-xs text-amber-700">
                  Se nada mudar em alguns minutos, toque em Tentar de novo.
                </p>
                {/* C5 (front B2): a explicação do "Tentar de novo" em modo
                    cartão (achado 4, rodada 4; achado 1, rodada 5) saiu com o
                    modo cartão — ele não chega mais a esta caixa: pedir o
                    cartão de novo sobre uma cobrança em dúvida é o que a
                    verificação, acima, substitui. */}
                <Button
                  onClick={() => {
                    setErroPagamento(null);
                    setErroCancelamento(null);
                  }}
                  className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
                >
                  Tentar de novo
                </Button>
              </>
            )}
          </div>
        ) : erroPagamento ? (
          <div
            ref={caixaDoErroRef}
            className="space-y-3 rounded-2xl border border-red-100 bg-red-50 p-4"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 size-5 shrink-0 text-red-500" />
              {/* Frase nova, elemento novo (27/11/2026): a verificação
                  periódica troca o erro que JÁ tem o foco ("…o prazo para
                  pagar acabou") sem a cliente tocar em nada. No mesmo
                  elemento o foco não se movia e o alerta voltava junto com o
                  texto — o leitor de tela podia calar. Com a `key`, o texto
                  velho sai, o foco fica perdido e o efeito do foco leva-o à
                  frase nova (um canal só, como no primeiro erro). */}
              <p
                key={erroPagamento.mensagem}
                ref={textoDoErroDoPagamentoRef}
                role={
                  erroPagamento.anunciar && !erroFalaPeloFoco
                    ? "alert"
                    : undefined
                }
                tabIndex={-1}
                className="min-w-0 break-words text-sm font-medium text-red-700 outline-none"
              >
                {erroPagamento.mensagem}
              </p>
            </div>
            {erroPagamento.categoria === "recuperavel" && (
              <Button
                onClick={() => {
                  setErroPagamento(null);
                  // Achado da 2ª revisão do #197: sem isto, um cancelamento
                  // que falhou deixa a mensagem dele pendurada — "Tentar de
                  // novo" limpava só o erro de pagamento, e no erro seguinte
                  // a caixa vermelha reaparecia com um aviso de cancelamento
                  // que já não vale mais.
                  setErroCancelamento(null);
                }}
                className="w-full rounded-xl bg-red-600 text-white hover:bg-red-600/90"
              >
                Tentar de novo
              </Button>
            )}
            {/* B1 da revisão de risco pré-publicação (26/09/2026), corrigido
                na rodada 2 e na rodada 3: "Pagar com PIX" só quando
                `semCobranca` vier marcado (Brick que não montou, validação
                local, ou a URL de desafio fora do Mercado Pago) — nunca em
                erro terminal, nunca com `cartaoEmAnalise`, e nunca se
                `pedidoTemCobrancaIncerta` (achado 1, rodada 3) já estiver
                marcado por um erro ANTERIOR deste mesmo pedido: um 502
                ambíguo seguido de uma falha local segura não pode reabrir o
                botão — a vaga da cobrança ambígua pode virar aprovada
                depois. A rodada 1 oferecia o botão para QUALQUER erro em
                modo cartão, inclusive um 502 ambíguo — reproduzido: duas
                cobranças vivas. */}
            {metodoDoPedido === "cartao" &&
              erroPagamento.categoria !== "terminal" &&
              erroPagamento.semCobranca &&
              !erroPagamento.cartaoEmAnalise &&
              !pedidoTemCobrancaIncerta && (
                <Button
                  onClick={() => {
                    // A1.1: a tela agora é do PIX — a recusa do cartão sai
                    // de cena.
                    cartaoEncerradoRef.current = null;
                    setMetodoDoPedido("pix");
                    setErroPagamento(null);
                    setErroCancelamento(null);
                  }}
                  variant="outline"
                  className="w-full rounded-xl"
                >
                  Pagar com PIX
                </Button>
              )}
            {/* CHECKOUT-070 (#197): visível nos dois casos — no terminal é a
                única ação; no recuperável fica em segundo plano (variant
                "outline"), sem roubar o destaque de "Tentar de novo". Só
                para sessão autenticada (ver comentário do handler acima).
                Achado 1, rodada 3: NUNCA com `pedidoTemCobrancaIncerta` —
                pelo mesmo motivo do "Pagar com PIX" acima, cancelar um
                pedido cuja cobrança pode ter ido para o Mercado Pago é
                dinheiro cobrado por um pedido morto (`pago_apos_expirar`).
                Achado 4, rodada 4: quando o erro atual é TERMINAL (a
                sequência do achado 1 — um erro ambíguo seguido de um erro
                terminal comum), nem "Tentar de novo" aparece (categoria
                terminal) nem "Cancelar pedido" (marcador ligado): a caixa
                ficava sem NENHUM botão. "Falar com a loja" evita o beco sem
                saída.
                Achado 1, rodada 6: `cancelamentoBloqueadoPelaGuardaDoCartao`
                (acima) esconde SÓ este botão — "Tentar de novo"/"Pagar com
                PIX" do bloco de `erroPagamento` continuam do jeito que já
                estavam, sem depender deste marcador.
                Achado 1, rodada 7 (revisão de risco, cenário real medido: o
                relógio do prazo vence — 409 TERMINAL "O prazo para pagar
                este pedido acabou." — ANTES do pg_cron rodar, então
                `payment_status` ainda é `aguardando` quando o cliente clica
                em cancelar): terminal esconde "Tentar de novo", não é
                `semCobranca` então não esconde "Pagar com PIX" por si só,
                MAS este marcador também está ligado — as três saídas juntas
                deixavam a caixa SEM NENHUM BOTÃO. A mensagem de
                `erroCancelamento`, logo abaixo, já diz "fale com a loja
                antes de cancelar" — "Falar com a loja" cumpre a própria
                promessa do texto, em vez de deixar a pessoa lendo uma
                instrução sem como agir.
                Achado 1, rodada 8: SEM WhatsApp configurado, os dois becos
                acima (este e o de `cancelamentoBloqueadoPelaGuardaDoCartao`,
                abaixo) continuavam de pé. "Ver meus pedidos" fecha os dois —
                seguro com a migration 80 no ar (condição para ligar o
                cartão): a tela de pedidos não oferece nada que cobra, e
                cancelar por lá esbarra na MESMA guarda P0001. */}
            {erroPagamento.pagamentoPausado ? (
              <>
                {lojaTemWhatsappNoCheckout && (
                  <BotaoWhatsapp
                    onClick={falarComALojaSobrePausaDoPedido}
                    className="rounded-xl"
                  >
                    Falar com a loja
                  </BotaoWhatsapp>
                )}
                <Button
                  onClick={() => onNavigate("orders")}
                  variant="outline"
                  className="w-full rounded-xl"
                >
                  Ver meus pedidos
                </Button>
              </>
            ) : pedidoTemCobrancaIncerta ? (
              erroPagamento.categoria !== "terminal" ? (
                // Fase 3 (04/10/2026, R2 da revisão): erro RECUPERÁVEL com a
                // cobrança incerta — só havia "Tentar de novo"; se o erro se
                // repetisse, o cliente ficava sem saída. "Ver meus pedidos"
                // não cobra nada e "Cancelar pedido" continua escondido.
                <Button
                  onClick={() => onNavigate("orders")}
                  variant="outline"
                  className="w-full rounded-xl"
                >
                  Ver meus pedidos
                </Button>
              ) : lojaTemWhatsappNoCheckout ? (
                <BotaoWhatsapp
                  onClick={handleFalarComALojaSobreCartao}
                  className="rounded-xl"
                >
                  Falar com a loja
                </BotaoWhatsapp>
              ) : (
                <Button
                  onClick={() => onNavigate("orders")}
                  variant="outline"
                  className="w-full rounded-xl"
                >
                  Ver meus pedidos
                </Button>
              )
            ) : cancelamentoBloqueadoPelaGuardaDoCartao ? (
              lojaTemWhatsappNoCheckout ? (
                <BotaoWhatsapp
                  onClick={handleFalarComALojaSobreCancelamentoBarrado}
                  className="rounded-xl"
                >
                  Falar com a loja
                </BotaoWhatsapp>
              ) : (
                <Button
                  onClick={() => onNavigate("orders")}
                  variant="outline"
                  className="w-full rounded-xl"
                >
                  Ver meus pedidos
                </Button>
              )
            ) : user ? (
              <Button
                ref={botaoCancelarRef}
                onClick={handleCancelarPedidoESairDoPagamento}
                disabled={isCancelandoPedido}
                variant={
                  erroPagamento.categoria === "terminal" ? "default" : "outline"
                }
                className={cn(
                  "h-auto min-h-11 w-full whitespace-normal rounded-xl gap-2 py-2",
                  erroPagamento.categoria === "terminal" &&
                    "bg-zinc-900 text-white hover:bg-zinc-900/90",
                )}
              >
                {isCancelandoPedido && (
                  <Loader2 className="size-4 animate-spin" />
                )}
                {/*
                  Só promete "voltar ao carrinho" quando há itens para devolver:
                  a lista só é preenchida quando o pedido NASCE nesta tela. Na
                  retomada (Perfil -> "Retomar pagamento", ou recarga) ela está
                  vazia e o cancelamento levava a um carrinho vazio.
                */}
                {itensDoPedidoParaRestaurarRef.current.length > 0
                  ? "Cancelar pedido e voltar ao carrinho"
                  : "Cancelar pedido"}
              </Button>
            ) : (
              // Achado 3 da revisão do #197: sem sessão, `update_order_status_atomic`
              // recusaria a chamada (PEDIDO-010, #115) — não dá para
              // esconder o botão e não dizer nada. O convidado precisa
              // saber que o pedido se resolve sozinho e que entrar na
              // conta é a única forma de cancelar antes disso.
              <p className="text-xs text-zinc-500">
                Como você não está com a conta aberta, não é possível cancelar
                por aqui. Se o pagamento não for confirmado, o pedido será
                cancelado automaticamente após o prazo de pagamento e a
                conferência do banco. Os itens voltam para o estoque. Para
                cancelar agora, entre na sua conta.
              </p>
            )}
            {/* `role="alert"`: o toast deste caminho é desligado de propósito
                (`silent`), então esta frase é a única forma de quem não vê a
                tela saber que o pedido NÃO foi cancelado. Monta junto com o
                erro (e remonta a cada tentativa: o erro anterior é limpo ao
                clicar), que é quando o leitor de tela a anuncia. */}
            {erroCancelamento && (
              <p
                key={tentativasDeCancelar}
                role="alert"
                className="text-xs font-medium text-red-700"
              >
                {erroCancelamento}
              </p>
            )}
          </div>
        ) : metodoDoPedido === "cartao" &&
          estadoDoCartao.estado === "carregando" ? (
          // Pedido de CARTÃO com a config ainda no ar: o PagamentoOnline
          // recebe `null` e diria "o pagamento com cartão não está
          // disponível nesta loja agora" — frase de cartão desligado de
          // verdade, dita a quem só está esperando a leitura. Nada monta
          // (nem Brick, nem edge) até a config estar pronta. Só ocupa o
          // MOMENTO de montar: uma caixa de erro já aberta (ramos acima)
          // nunca é substituída por isto.
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-sm text-zinc-600"
          >
            <Loader2 className="size-4 animate-spin" />
            Carregando o pagamento com cartão…
          </p>
        ) : metodoDoPedido === "cartao" && estadoDoCartao.estado === "erro" ? (
          // Leitura falhada NÃO é cartão desligado: o cartão pode estar ligado
          // e até em análise. Sem PIX automático aqui — a troca explícita
          // para PIX continua só pelos caminhos seguros do PagamentoOnline,
          // depois de montado.
          <div className="space-y-3">
            <p role="alert" className="text-sm font-medium text-amber-800">
              Não foi possível conferir o pagamento com cartão agora.
            </p>
            <Button
              onClick={() => estadoDoCartao.tentarDeNovo()}
              className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
            >
              Tentar de novo
            </Button>
          </div>
        ) : (
          <PagamentoOnline
            orderId={orderId}
            valor={valorDoPedido}
            metodo={metodoDoPedido}
            configDoCartao={configDoCartao}
            emailDoPagador={user?.email ?? null}
            cobrancaIncerta={pedidoTemCobrancaIncerta}
            pedidoMortoNoServidor={pedidoMortoNaTela}
            onVerMeusPedidos={() => onNavigate("orders")}
            // Quando o pedido fecha com a tela aberta, volta ao carrinho
            // pelo MESMO mecanismo do "pagamento não concluído" — e só quando
            // o pedido nasceu NESTA tela (há itens para devolver).
            onVoltarAoCarrinho={
              itensDoPedidoParaRestaurarRef.current.length > 0
                ? voltarAoCarrinhoComItensDoPedido
                : undefined
            }
            // "Pagar com PIX" depois de um cartão recusado: um "Tentar de
            // novo" posterior remonta já no PIX, não de volta no cartão.
            //
            // Achado 2, rodada 4 da revisão de risco pré-publicação
            // (26/09/2026): a troca acontece ANTES de qualquer erro — se o
            // cartão ainda podia estar vivo (desafio 3DS, "confirmando com o
            // banco", "em análise"), o pedido já nasce incerto NA HORA da
            // troca. Sem isto, o primeiro erro do PIX (rede caiu, sem sinal)
            // chegava com `metodoDoPedido` já em "pix" — fora do alcance da
            // regra "sem sinal em modo cartão é incerto" — e "Cancelar
            // pedido" reaparecia sobre um cartão que podia ter sido aprovado.
            onCartaoEmCurso={registrarCartaoEmCurso}
            onCartaoNoAr={setCartaoNoAr}
            cartaoEncerrado={cartaoEncerrado}
            // Confirmação do cartão sem fim (03/10/2026): a consulta sem
            // cobrança da tela do cartão (`verificar`) provou a vaga desta
            // tentativa solta — a MESMA marca que a leitura da vaga (C6)
            // grava, para a regra L1b reconhecer a tentativa se o pedido
            // fechar depois.
            onCartaoEncerradoPelaConsulta={(cartao) => {
              if (cartao.orderId !== orderId) return;
              cartaoEncerradoRef.current = cartao;
              setCartaoEncerrado(cartao);
            }}
            // Sem sessão a consulta do cartão é recusada pela edge (404 de
            // dono) e a verificação periódica nem roda: a tela do cartão
            // pede para entrar de novo em vez de girar. Defesa em
            // profundidade: no app, o App.tsx monta esta tela com a chave
            // `checkout-${user.id}` — trocar de usuário (A→B) ou sair
            // DESMONTA tudo, e a limpeza dos efeitos descarta a consulta
            // pendente do usuário anterior (nenhuma resposta dele pinta a
            // tela do outro).
            sessaoAtiva={Boolean(user?.id)}
            onEntrarDeNovo={() => onNavigate("auth")}
            onRelerPagamentoPix={() => lerAVagaAgoraRef.current?.(orderId)}
            sessaoRecusadaNaReleituraPix={pedidoComSessaoRecusada === orderId}
            onTrocarParaPix={(cartaoAindaVivo) => {
              if (cartaoAindaVivo) marcarCobrancaIncerta(orderId);
              // Lacuna L1b: a tela agora é do PIX — a recusa do cartão saiu
              // de cena, e a vaga passa a ser de outra cobrança.
              cartaoEncerradoRef.current = null;
              setMetodoDoPedido("pix");
            }}
            // C5 (front B2): resposta do cartão sem order confirmada — a
            // cobrança fica incerta POR PEDIDO (mesma regra do erro ambíguo)
            // e a tela vira a verificação a partir dessa resposta.
            onCobrancaEmDuvida={(pontoDePartida) => {
              marcarCobrancaIncerta(orderId);
              setCobrancaEmDuvida({ pontoDePartida });
            }}
            onErro={(msg, categoria, sinal) => {
              // Achados 1 e 2, rodada 3 da revisão de risco pré-publicação
              // (26/09/2026): um erro do POST de cartão SEM sinal nenhum
              // (502 ambíguo, rede caindo antes do corpo chegar — o catch
              // genérico de `enviarPagamentoComCartao`) é tão incerto quanto
              // `cartaoEmAnalise` explícito: o Mercado Pago pode ter
              // aprovado sem o front saber. `categoria !== "terminal"` separa
              // isso dos terminais DEFINITIVOS do cartão (recusado sem nova
              // tentativa, expirado, estornado) — esses vêm de uma resposta
              // que a edge realmente enviou (`classificarRespostaCartao`),
              // sem ambiguidade nenhuma; cancelar um pedido expirado/
              // estornado continua seguro e não deve virar a caixa âmbar.
              const cartaoTalvezEmCurso =
                sinal === "cartaoEmAnalise" ||
                (sinal === undefined &&
                  (msg === MENSAGEM_CARTAO_EM_ANALISE_409 ||
                    msg === MENSAGEM_CARTAO_TALVEZ_COBRADO_409)) ||
                (metodoDoPedido === "cartao" &&
                  sinal === undefined &&
                  categoria !== "terminal");
              // Achado 1 (BLOQUEANTE): o marcador é POR PEDIDO — uma vez
              // `true`, fica `true` para sempre neste pedido (ver o
              // comentário grande de `pedidoTemCobrancaIncerta`, acima).
              // Nunca desmarcado aqui, mesmo que ESTE erro em particular não
              // seja incerto.
              if (cartaoTalvezEmCurso) marcarCobrancaIncerta(orderId);
              // Erro TERMINAL (409): o pedido pode ter sido pago no meio — a
              // tela lê o pedido na hora, em vez de esperar o próximo ciclo.
              if (categoria === "terminal") {
                void lerAVagaAgoraRef.current?.(orderId);
              }
              if (sinal === "pagamentoPausado")
                marcarPagamentoPeloAppRecusado();

              setErroPagamento((atual) =>
                // Achado 3 da revisão do CHECKOUT-050 (#194): a doc do
                // Mercado Pago não é clara sobre a ordem entre `onSubmit`
                // rejeitado e `callbacks.onError` do Brick — o segundo pode
                // disparar DEPOIS do primeiro. Uma vez terminal na tela,
                // NENHUM erro seguinte substitui: rebaixar para recuperável
                // reabriria "Tentar de novo" para uma recusa que nunca
                // muda com nova tentativa.
                atual?.categoria === "terminal"
                  ? atual
                  : {
                      mensagem: msg,
                      categoria,
                      cartaoEmAnalise: cartaoTalvezEmCurso,
                      semCobranca: sinal === "semCobranca",
                      pagamentoPausado: sinal === "pagamentoPausado",
                      anunciar: true,
                    },
              );
            }}
          />
        )}
      </div>
    );
  }

  if (showSuccess) {
    return (
      <SuccessView
        orderId={orderId}
        discount={resumoDoPedido?.discount ?? (appliedCoupon ? discount : 0)}
        valor={valorDoPedido}
        valorAnterior={
          valorFinalDiferenteDoCarrinho ? valorDoCarrinhoAntes : undefined
        }
        paymentMethod={resumoDoPedido?.paymentMethod ?? null}
        ehRetirada={resumoDoPedido?.ehRetirada ?? false}
        previsaoDeEntrega={previsaoDeEntrega}
        onNavigate={onNavigate}
      />
    );
  }

  if (isAddressModalOpen) {
    const rascunhoDeEnderecoParaNovo =
      editingAddressId === null && temEnderecoDoVisitante
        ? extrairRascunhoDeEndereco(
            {
              cep: cepDigitadoNoFormulario,
              street: ruaAtual,
              number: numeroAtual,
              neighborhood: bairroAtual,
              city: cidadeAtual,
              state: estadoAtual,
              complement: complementoAtual,
            },
            { incluirCep: cepDoVisitantePresente },
          )
        : undefined;
    return (
      <AddressSelectionView
        editingAddressId={editingAddressId}
        addresses={addresses}
        onNewAddressSubmit={handleNewAddressSubmit}
        onCancel={() => globalThis.history.back()}
        nomeDaConta={
          perfilDaConta?.full_name || user?.user_metadata?.name || ""
        }
        rascunhoInicial={rascunhoDeEnderecoParaNovo}
        usuarioId={user?.id ?? null}
      />
    );
  }

  // Checkout aberto SEM itens e sem nada a retomar (F5 na tela "Pedido
  // realizado", app reaberto em /checkout, link direto): o formulário montaria
  // inteiro, sem item, sem resumo e com o Finalizar apagado, sem dizer por quê.
  // A guarda do App só vale no Voltar do aparelho. Aqui a tela explica e leva
  // ao carrinho. Ficam de fora, e seguem pelo caminho de sempre: pagamento a
  // retomar (`retomarPedidoId`), pedido em envio/recém-criado (`isSubmitting`,
  // os ramos acima) e o painel de recusa/reenvio da compra sem resposta
  // (`recusaDoUltimoClique` — o "Tentar de novo" mora no formulário). Carrinho
  // da conta ainda sendo lido NÃO é vazio: mesma espera da tela do carrinho.
  if (
    cart.length === 0 &&
    !retomarPedidoId &&
    !isSubmitting &&
    recusaDoUltimoClique === null
  ) {
    const lendoOCarrinho = lendoOCarrinhoSalvo === true && !propCart;
    // F5 depois do pedido (12/11/2026): o carrinho vazio é o pedido já feito,
    // não um carrinho esquecido. Para visitante, só vale na mesma entrada
    // do histórico em que o pedido foi confirmado.
    const pedidoDoRecibo = lendoOCarrinho
      ? null
      : lerReciboDoCheckoutNaEntrada(user?.id);
    return (
      <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0">
        {lendoOCarrinho ? (
          <p
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-sm text-zinc-600"
          >
            <Loader2 className="size-4 animate-spin" />
            Carregando seu carrinho…
          </p>
        ) : pedidoDoRecibo ? (
          <PedidoJaFeitoNaTela
            orderId={pedidoDoRecibo}
            onNavigate={onNavigate}
          />
        ) : carrinhoSalvoNaoLido && !propCart ? (
          // A leitura do carrinho salvo da conta falhou: lista vazia NÃO é
          // "vazio" (o recibo, acima, é a única prova de pedido já feito).
          <CarrinhoSalvoNaoLido
            onTentarDeNovo={relerCarrinhoSalvo}
            onSair={() => onNavigate("cart")}
            rotuloDoSair="Voltar ao carrinho"
          />
        ) : (
          <>
            {/* O carrinho foi esvaziado na criação do pedido: quem volta ao
                checkout com o Pix ainda esperando vê o pedido aqui também,
                como no Início e no carrinho vazio. */}
            <AvisoDePedidoAguardandoPagamentoDaConta
              userId={user?.id}
              onNavigate={onNavigate}
            />
            <h1 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
              Seu carrinho está vazio
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Não há nenhum produto para finalizar. Volte ao carrinho para
              escolher o que você quer comprar.
            </p>
            <Button
              onClick={() => onNavigate("cart")}
              className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
            >
              Voltar ao carrinho
            </Button>
            {user?.id && (
              <Button
                type="button"
                variant="link"
                onClick={() => onNavigate("orders")}
                className="min-h-11 w-full whitespace-normal text-zinc-700 underline dark:text-zinc-300"
              >
                Já fez um pedido? Ver meus pedidos
              </Button>
            )}
          </>
        )}
      </div>
    );
  }

  // Pedido do dono (12/09/2026): "melhorar essa parte do meio de pagamento,
  // pra gente ter uma divisão entre pagamentos na entrega e pagamentos no
  // app, pra ficar mais organizado. E não tudo misturado como está agora."
  // Os quatro meios continuam sendo A MESMA escolha (um `radiogroup` só,
  // `paymentMethod` guarda um valor só) — só o AGRUPAMENTO visual é novo.
  // `opcoesNoApp` fica vazio quando `onlineLigado` é falso, e o
  // grupo inteiro (título incluso) some — ele nunca aparece com zero opções
  // dentro.
  interface OpcaoDePagamento {
    value: PaymentMethod;
    // Só nas opções "no app": PIX e cartão dividem `value: "online"` e se
    // distinguem aqui (ver `metodoOnline`).
    metodoOnline?: MetodoOnline;
    label: string;
    icon: ComponentType<{ className?: string }>;
    requerConta: boolean;
  }

  // Total zero (14/10/2026): o grupo "No app" some inteiro — não existe
  // cobrança de R$ 0,00 (ver `totalZero`, acima dos efeitos de pagamento).
  const appOferecidoNestaCompra = onlineLigado && !totalZero.escondeApp;
  const opcoesNoApp: OpcaoDePagamento[] = appOferecidoNestaCompra
    ? [
        {
          value: "online",
          metodoOnline: "pix",
          // SÓ PIX, e o rótulo tem de dizer isso — o cartão pelo app (Fase
          // 3.5) é uma opção PRÓPRIA, logo abaixo, que só aparece quando a
          // loja ligou crédito ou débito. O rótulo antigo "(PIX ou cartão)"
          // prometia ao cliente o que o código negava.
          label: "Pagar agora com PIX",
          icon: IconePix,
          // Pagamento online exige conta (decisão do Gabriel, 16/08/2026) —
          // só as opções "no app" carregam a exigência; as outras (entrega)
          // continuam abertas a convidado.
          requerConta: true,
        },
        ...(configDoCartao
          ? [
              {
                value: "online",
                metodoOnline: "cartao",
                // O rótulo diz só o que a loja ligou: "Cartão de crédito",
                // "Cartão de débito" ou os dois.
                label: rotuloDaOpcaoDeCartao(configDoCartao),
                icon: IconeCartao,
                requerConta: true,
              } satisfies OpcaoDePagamento,
            ]
          : []),
      ]
    : [];

  // Retirada na loja: o pagamento acontece NA RETIRADA — só o TEXTO muda;
  // `value` (pix/card/cash) e as regras de cobrança são os mesmos da entrega
  // local (a RPC não distingue as duas modalidades no meio de pagamento).
  const quandoPaga = ehRetirada ? "na Retirada" : "na Entrega";
  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026): a lista fixa vira filtrada
  // pela config — a loja liga/desliga cada uma no painel (AdminSettingsView,
  // grupo "Pagamentos" > "Formas de pagamento"). Ausente/inválido no dado
  // lido é tratado como as três (`formasPagamentoNaEntregaValidas`, dentro de
  // `formasNaEntregaOferecidas`, que zera a lista enquanto a loja nova não
  // confirma o pagamento na entrega, 20261655000000) — loja
  // velha, sem a coluna ainda, não muda de comportamento sozinha.
  const formasNaEntregaDisponiveis = formasNaEntregaOferecidas(config);
  const opcoesNaEntrega: OpcaoDePagamento[] = (
    [
      {
        value: "pix",
        label: `Pix ${quandoPaga}`,
        icon: IconePix,
        requerConta: false,
      },
      {
        value: "card",
        label: `Cartão ${quandoPaga}`,
        icon: IconeCartao,
        requerConta: false,
      },
      {
        value: "cash",
        label: `Dinheiro ${quandoPaga}`,
        icon: IconeDinheiro,
        requerConta: false,
      },
    ] satisfies OpcaoDePagamento[]
  ).filter((opcao) =>
    formasNaEntregaDisponiveis.includes(opcao.value as "pix" | "card" | "cash"),
  );

  const opcoesDePagamentoVisiveis = [
    ...opcoesNoApp,
    ...(podePagarNaEntrega ? opcoesNaEntrega : []),
  ];
  // A forma que a troca automática marcou, dita com o rótulo da tela (ver
  // `formaTrocadaSemToque`).
  const opcaoMarcadaSemToque = formaTrocadaSemToque
    ? opcoesDePagamentoVisiveis.find(
        (opcao) =>
          paymentMethod === opcao.value &&
          (opcao.metodoOnline === undefined ||
            opcao.metodoOnline === metodoOnlineEfetivo),
      )
    : undefined;
  const chaveDaFormaMarcadaSemToque = opcaoMarcadaSemToque
    ? `${opcaoMarcadaSemToque.value}-${opcaoMarcadaSemToque.metodoOnline ?? ""}`
    : null;
  // Ajuste no próprio desenho (o React redesenha na hora, antes de pintar):
  // forma nova = aviso novo; mesma forma com outro rótulo = cala.
  if (chaveDaFormaMarcadaSemToque !== (formaAnunciada?.chave ?? null)) {
    setFormaAnunciada(
      chaveDaFormaMarcadaSemToque === null
        ? null
        : {
            chave: chaveDaFormaMarcadaSemToque,
            rotulo: opcaoMarcadaSemToque?.label ?? "",
          },
    );
  } else if (
    formaAnunciada?.rotulo &&
    formaAnunciada.rotulo !== opcaoMarcadaSemToque?.label
  ) {
    setFormaAnunciada({ chave: formaAnunciada.chave, rotulo: "" });
  }
  const avisoDaFormaTrocada =
    formaAnunciada?.rotulo &&
    formaAnunciada.rotulo === opcaoMarcadaSemToque?.label
      ? `Forma de pagamento alterada para ${formaAnunciada.rotulo}.`
      : "";
  // Sem seleção habilitada, Tab ainda precisa alcançar o grupo — inclusive
  // a opção bloqueada que leva o convidado a entrar/criar conta.
  const opcaoDePagamentoTabulavel =
    opcoesDePagamentoVisiveis.find(
      (opcao) =>
        !(opcao.requerConta && !user) &&
        paymentMethod === opcao.value &&
        (opcao.metodoOnline === undefined ||
          opcao.metodoOnline === metodoOnlineEfetivo),
    ) ?? opcoesDePagamentoVisiveis[0];

  function entrarParaPagarNoApp() {
    haptic.light();
    onNavigate("auth");
  }

  // Extraído do `.map()` que existia antes da separação em grupos — o
  // corpo do botão não mudou UMA linha, só passou a ser chamado duas vezes
  // (uma por grupo) em vez de uma.
  const renderOpcaoDePagamento = (option: OpcaoDePagamento) => {
    const Icon = option.icon;
    // PIX e cartão pelo app dividem `value: "online"`: a opção marcada é a
    // do submétodo EFETIVO (cartão que a loja desligou volta a ser PIX).
    const isSelected =
      paymentMethod === option.value &&
      (option.metodoOnline === undefined ||
        option.metodoOnline === metodoOnlineEfetivo);
    // Bloqueada só pela FALTA DE CONTA, nunca só por `requerConta` — um
    // cliente logado escolhe "Pagar agora com PIX" normalmente. NÃO
    // esconde a opção: some sem explicação faria o convidado achar que a
    // loja não aceita PIX pelo site. Mostra com aparência de indisponível,
    // e o clique vira o caminho para resolver (entrar/criar conta), em vez
    // de selecionar o método.
    const bloqueadaPorFaltaDeConta = option.requerConta && !user;
    return (
      <button
        key={`${option.value}-${option.metodoOnline ?? ""}`}
        type="button"
        role="radio"
        // Fiel ao que se VÊ: opção bloqueada por falta de conta não mostra
        // seleção (a borda dela não usa `isSelected`), então não anuncia
        // seleção.
        aria-checked={isSelected && !bloqueadaPorFaltaDeConta}
        tabIndex={option === opcaoDePagamentoTabulavel ? 0 : -1}
        data-pagamento-bloqueado={bloqueadaPorFaltaDeConta || undefined}
        // PEDIDO EM ENVIO (27/11/2026): o pedido já leva a forma do clique;
        // trocar agora só mudaria a tela. `aria-disabled` (não `disabled`): a
        // opção pode estar com o foco, e `disabled` o jogaria no vazio. As
        // setas do grupo já pulam o que é `aria-disabled`.
        aria-disabled={isSubmitting || undefined}
        onClick={() => {
          // Trava síncrona, não o estado: cobre o toque que chega antes de
          // `isSubmitting` pintar a tela (mesma régua de `envioEmCurso`).
          if (envioEmCurso()) return;
          if (bloqueadaPorFaltaDeConta) {
            entrarParaPagarNoApp();
            return;
          }
          if (option.value !== paymentMethod) atualizarTroco(null);
          setFormaTrocadaSemToque(false);
          setPaymentMethod(option.value);
          if (option.metodoOnline) setMetodoOnline(option.metodoOnline);
        }}
        // Sem `opacity-70` na opção bloqueada: ela multiplicava cores JÁ
        // claras e derrubava o texto para ~1,9:1 de contraste (medido em
        // 17/08/2026), abaixo do 4,5:1 que texto pequeno exige — e este é
        // justamente o único item da lista que precisa ser LIDO, porque
        // explica o que fazer. Quem diz "indisponível" aqui é o fundo
        // cinza, o cadeado e a cor do rótulo, não a transparência.
        //
        // PASSO A5 (22/10/2026): marca NEUTRA — ícone cinza-escuro em
        // quadradinho cinza claro (o Pix com o glifo oficial que a casa já
        // tem), marcada = borda forte + bolinha escura com check, e as outras
        // com bolinha vazia. Nada de cor de bandeira nem da marca da loja.
        className={`flex min-h-11 w-full items-center gap-3 rounded-2xl border-2 border-solid p-3 transition-colors active:scale-[0.99] ${
          bloqueadaPorFaltaDeConta
            ? "border-zinc-100 bg-zinc-50/60"
            : isSelected
              ? "border-zinc-900 bg-white"
              : "border-zinc-200 bg-white hover:border-zinc-300"
        }`}
      >
        <QuadradinhoDoIcone grande>
          {/* O traço do Pix não preenche todo o viewBox: a 24 px, o
              Chromium mediu 23,9985 px de desenho. O mínimo de 25 px
              na caixa garante os 24 px visíveis exigidos pelo BCB. */}
          <Icon
            className={
              Icon === IconePix ? "size-6 min-h-[25px] min-w-[25px]" : "size-5"
            }
          />
        </QuadradinhoDoIcone>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 text-left">
          {/* `zinc-400` sobre branco dá 2,56:1 — os três meios de pagamento
              não escolhidos ficavam ilegíveis, com cara de desabilitados.
              `zinc-600` (7:1) mantém a hierarquia (escolhido continua
              sendo o mais escuro) sem apagar as outras opções. */}
          <span
            className={`text-sm font-semibold ${
              bloqueadaPorFaltaDeConta
                ? "text-zinc-500"
                : isSelected
                  ? "text-zinc-900"
                  : "text-zinc-600"
            }`}
          >
            {option.label}
          </span>
          {bloqueadaPorFaltaDeConta && (
            // Mesma frase, leitura melhor (02/09/2026): leading normal e
            // mais respiro da linha de cima — as três linhas da explicação
            // param de parecer um bloco compacto demais em 375px.
            <span className="text-[11px] font-medium normal-case leading-normal tracking-normal text-zinc-500">
              Pagar pelo site exige conta, para você acompanhar o pedido e
              receber a confirmação. Toque para entrar ou criar a sua.
            </span>
          )}
        </div>
        {bloqueadaPorFaltaDeConta ? (
          <Lock className="ml-auto size-4 shrink-0 text-zinc-500" />
        ) : isSelected ? (
          <span
            data-testid="selo-de-escolhida"
            aria-hidden="true"
            className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-full bg-zinc-900 text-white"
          >
            <Check className="size-3.5" strokeWidth={3} />
          </span>
        ) : (
          <span
            data-testid="bolinha-vazia"
            aria-hidden="true"
            className="ml-auto size-6 shrink-0 rounded-full border-2 border-zinc-500"
          />
        )}
      </button>
    );
  };

  return (
    <div className="pb-customer-summary min-h-dvh bg-gray-50/10 pt-2 lg:min-h-0 lg:pb-8">
      {/* Título nível 1 só para leitor de tela: a tela principal do checkout
          não tinha nenhum h1. Fica FORA do bloco `space-y-4` abaixo para não
          somar margem ao primeiro cartão (sr-only não ocupa espaço). */}
      <h1 className="sr-only">Finalizar compra</h1>
      <AlertDialog
        open={reciboPendente !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setReciboPendente(null);
        }}
      >
        <AlertDialogContent
          overlayClassName="z-[130]"
          className="z-[130] sm:max-w-sm"
          onCloseAutoFocus={(evento) => {
            evento.preventDefault();
            botaoFinalizarRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Fazer outro pedido igual?</AlertDialogTitle>
            <AlertDialogDescription>
              {reciboPendente &&
                `Você acabou de fazer este mesmo pedido há ${reciboPendente.segundos} s (nº ${reciboPendente.recibo.numero}). Quer fazer outro igual?`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">
              Não, voltar
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => {
                if (reciboPendente) finalizarPedido(reciboPendente.recibo);
              }}
            >
              Fazer outro pedido
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Gatilho do resumo do pedido, portado para o CENTRO da barra
          superior (D1 refinado, 12/09/2026) — o mesmo espaço que ficava
          vazio quando a busca some. `headerSlotEl` só existe depois que o
          Header (lazy) montou e expôs `HEADER_CENTER_SLOT_ID`; até lá, ou se
          o carrinho estiver vazio, o gatilho não porta nada em lugar
          nenhum. */}
      {!telaDeComputador &&
        headerSlotEl &&
        headerSlotEl.isConnected &&
        createPortal(
          <GatilhoDoResumoDoPedido
            cart={cart}
            isOpen={isSummaryPanelOpen}
            disabled={isSubmitting}
            // Achado 1 do BLOQUEANTE (12/09/2026): fechar ("ver menos") tinha
            // um `setState` direto por baixo do mesmo botão que abre — dois
            // caminhos diferentes para o MESMO painel. Abrir empurra uma
            // entrada de histórico (efeito acima, linha ~1002); fechar por
            // `setState` direto NUNCA consumia essa entrada, deixando-a
            // órfã. Um "voltar" do celular depois disso não fazia nada
            // visível (a entrada órfã absorvia o voltar), e cada
            // abre/fecha pelo gatilho empilhava mais uma. `history.back()`
            // é o MESMO caminho que a setinha, o Escape e o toque fora já
            // usam — só abrir continua sendo `setState` direto (não existe
            // entrada para consumir antes de abrir).
            onToggle={() => {
              if (isSubmitting) return;
              if (isSummaryPanelOpen) {
                fecharPainelDeResumoPeloUsuario();
              } else {
                setIsSummaryPanelOpen(true);
              }
            }}
            triggerRef={summaryPanelTriggerRef}
          />,
          headerSlotEl,
        )}

      {/* `mx-auto max-w-md` é a largura de conteúdo do resto do app (ver
          AccountSettingsView, ProfileView, UserProfileView, AddressFormView e
          a AddressSelectionView deste mesmo arquivo) e é a mesma que a barra
          fixa do total já promete (`md:max-w-md`). Sem ela, medido em
          17/08/2026 numa janela de 1280px, os cards do checkout iam a 1252px
          de largura enquanto a barra do total ficava com 448px centralizada —
          formulário esticado de ponta a ponta e desalinhado com o próprio
          rodapé. */}
      {/* O container de PC vem da casca P1 (PaginaDoComputador). */}
      <div className="lg:grid lg:grid-cols-[1fr_400px] lg:items-start lg:gap-8">
        <div
          data-testid="checkout-etapas"
          className={cn(
            "mx-auto w-full max-w-md space-y-4 px-3.5",
            "lg:min-w-0 lg:max-w-none lg:px-0",
          )}
          // D1 refinado: o painel do resumo some quando a pessoa foca um
          // campo do formulário (teclado do celular aberto + painel aberto =
          // formulário sem espaço). `onFocusCapture` para pegar o foco de
          // QUALQUER campo descendente, sem listener por input.
          onFocusCapture={() => {
            // Guarda de `fechandoPorFocoDoFormularioRef` (achado 2 do
            // bloqueante): quando o fechamento já foi disparado pelo
            // `pointerdown` de fora (efeito abaixo), o próprio toque também
            // move o foco para o campo em seguida — sem este `if`, os dois
            // caminhos chamariam `history.back()` na mesma interação e
            // consumiriam DUAS entradas do histórico (uma a mais que a que o
            // painel empurrou), jogando a pessoa para fora da tela de
            // checkout. Fica só para o caso que o toque não cobre: foco por
            // TECLADO (Tab), sem pointerdown nenhum.
            if (
              painelDeResumoAberto &&
              !fechandoPorFocoDoFormularioRef.current
            ) {
              fechandoPorFocoDoFormularioRef.current = true;
              fecharPainelDeResumoPeloUsuario();
            }
          }}
        >
          {cart.length > 0 && carrinhoSalvoNaoLido && !propCart && (
            <FaixaCarrinhoSalvoNaoLido onTentarDeNovo={relerCarrinhoSalvo} />
          )}
          {/* Loja sem CEP de origem (caça 12-B #2): nenhuma cliente consegue fechar
            o frete aqui, então o aviso vem ANTES dos campos (não depois de ela
            preencher tudo), com o atalho de contato se a loja tem WhatsApp.
            Só apresentação: o Finalizar trava pelas mesmas condições de sempre.
            O motivo "escolha uma opção" (outro caso) fica junto da calculadora. */}
          {cart.length > 0 && configDaLojaIndisponivelSemFrete ? (
            <AvisoDadosDaLojaIndisponiveis
              onTentarDeNovo={() => {
                void refreshStoreConfig?.({ onlyConfig: true });
              }}
            />
          ) : (
            cart.length > 0 &&
            lojaConfigurandoOFrete && (
              <div
                data-testid="checkout-motivo-frete"
                className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-medium leading-snug text-amber-900"
              >
                <p className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                  {fraseDaLojaSemFrete}
                </p>
                {lojaTemWhatsappNoCheckout && (
                  <BotaoWhatsapp
                    onClick={falarComALojaSobreOFrete}
                    className="rounded-xl"
                  >
                    Falar com a loja no WhatsApp
                  </BotaoWhatsapp>
                )}
              </div>
            )
          )}

          {/* O CEP salvo pode disparar a busca na abertura, antes da barra.
              Esta região do endereço já existe vazia quando a busca começa. */}
          <p role="status" className="sr-only">
            {buscandoEnderecoDaEntrega
              ? fraseDaBuscaDoCep
              : avisoDoEnderecoEscolhido}
          </p>

          {/* PASSO A1 (22/10/2026): recolhida, a seção vira DOIS resumos
            compactos — "Seus dados" e "Endereço de entrega" —, cada um com o
            selo de ok quando está completo e uma ação discreta ("Editar"/
            "Trocar") que abre os MESMOS formulários de sempre (logo abaixo,
            sempre montados, só escondidos: nada do que se digita se perde).
            Nunca os dois resumos ao mesmo tempo que o formulário aberto, que
            traz os mesmos dados editáveis. As pendências continuam apontadas
            uma a uma (mesmos `data-testid`). */}
          {!identificacaoExpandida && (
            <>
              <CartaoDeResumo
                rotulo="Seus dados"
                icone={<User className="size-5" />}
                ok={!faltaNome && !faltaWhatsapp && !faltaCpf}
                acao={
                  <AcaoDeResumo
                    id="resumo-editar-dados"
                    controla="secao-dados-e-entrega"
                    onClick={abrirPeloResumo}
                  >
                    Editar
                  </AcaoDeResumo>
                }
              >
                <div className="min-w-0 space-y-0.5">
                  {faltaNome ? (
                    <p
                      className="text-sm font-bold text-red-600"
                      data-testid="checkout-resumo-falta-nome"
                    >
                      Informe seu nome
                    </p>
                  ) : (
                    <p className="truncate text-base font-bold text-zinc-900">
                      {nomeAtual}
                    </p>
                  )}
                  {faltaWhatsapp ? (
                    <p
                      className="text-sm font-bold text-red-600"
                      data-testid="checkout-resumo-falta-whatsapp"
                    >
                      Informe seu WhatsApp
                    </p>
                  ) : (
                    <p className="text-sm font-medium text-zinc-600">
                      {abreviarWhatsapp(whatsappAtual ?? "")}
                    </p>
                  )}
                  {exigeCpfDoDestinatario &&
                    (faltaCpf ? (
                      <p
                        className="text-sm font-bold text-red-600"
                        data-testid="checkout-resumo-falta-cpf"
                      >
                        Informe o CPF de quem recebe
                      </p>
                    ) : (
                      <p className="text-sm font-medium text-zinc-600">
                        CPF {mascararCpfParaExibicao(cpfAtual ?? "")}
                      </p>
                    ))}
                </div>
              </CartaoDeResumo>

              <CartaoDeResumo
                rotulo={
                  ehRetirada
                    ? resumoSoComCep
                      ? "Seu CEP"
                      : "Seu endereço"
                    : "Endereço de entrega"
                }
                icone={<MapPin className="size-5" />}
                ok={
                  resumoSoComCep ? enderecoConvidadoCompleto : !!enderecoEfetivo
                }
                acao={
                  !resumoSoComCep && !enderecoEfetivo ? undefined : (
                    <AcaoDeResumo
                      id={resumoSoComCep ? undefined : "resumo-trocar-endereco"}
                      controla="secao-dados-e-entrega"
                      onClick={abrirPeloResumo}
                    >
                      {resumoSoComCep ? "Editar" : "Trocar"}
                    </AcaoDeResumo>
                  )
                }
              >
                {!resumoSoComCep && enderecoEfetivo ? (
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate text-base font-bold text-zinc-900">
                      {enderecoEfetivo.name}
                    </p>
                    <p className="break-words text-sm font-medium text-zinc-600">
                      {resumoDoEndereco(enderecoEfetivo)}
                    </p>
                  </div>
                ) : !resumoSoComCep ? (
                  <button
                    type="button"
                    onClick={abrirPeloResumo}
                    aria-expanded={false}
                    aria-controls="secao-dados-e-entrega"
                    className="flex min-h-11 w-full items-center gap-1.5 text-left text-sm font-bold text-amber-800"
                    data-testid="checkout-resumo-falta-endereco"
                  >
                    <AlertCircle
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
                    <span className="min-w-0 flex-1">
                      {enderecosNaoCarregaram
                        ? "Não carregamos seus endereços"
                        : ehRetirada
                          ? "Cadastre um endereço"
                          : "Cadastre um endereço de entrega"}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-zinc-500"
                    />
                  </button>
                ) : enderecoConvidadoCompleto && ehRetirada ? (
                  <p className="break-words text-sm font-medium text-zinc-600">
                    {FRASE_RETIRADA_SEM_ENDERECO}
                  </p>
                ) : enderecoConvidadoCompleto ? (
                  <p className="break-words text-sm font-medium text-zinc-600">
                    {resumoDoEndereco({
                      street: ruaAtual ?? "",
                      number: numeroAtual ?? "",
                      neighborhood: bairroAtual ?? "",
                      city: cidadeAtual ?? "",
                      state: estadoAtual ?? "",
                      cep: cepDigitadoNoFormulario ?? "",
                    })}
                  </p>
                ) : (
                  <p
                    className="flex items-center gap-1.5 text-sm font-bold text-amber-800"
                    data-testid="checkout-resumo-falta-endereco"
                  >
                    <AlertCircle
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
                    {ehRetirada
                      ? "Informe o CEP"
                      : "Informe o endereço de entrega"}
                  </p>
                )}
              </CartaoDeResumo>
            </>
          )}

          {/* Formulários de "Seus dados e entrega": SEMPRE montados (escondidos
            quando recolhida) — o cabeçalho de recolher só existe com a seção
            aberta, e quem a abre é o "Editar"/"Trocar" dos resumos acima (ou
            o submit inválido / o aviso da barra, que também focam o campo). */}
          <div
            hidden={!identificacaoExpandida}
            className="overflow-hidden rounded-2xl border border-zinc-100/80 bg-white shadow-sm"
          >
            {identificacaoExpandida && (
              <button
                type="button"
                id="cabecalho-dados-e-entrega"
                aria-expanded={true}
                aria-controls="secao-dados-e-entrega"
                onClick={recolherPeloCabecalho}
                // `min-h-11` = 44px, o piso de alvo de toque do laudo de
                // acessibilidade (03/09) — o cabeçalho inteiro é clicável, não
                // só o texto.
                className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-zinc-100/55 bg-zinc-50/40 px-4 py-3 text-left transition-colors hover:bg-zinc-50"
              >
                <span className="flex items-center gap-2">
                  <QuadradinhoDoIcone>
                    <User className="size-4" />
                  </QuadradinhoDoIcone>
                  <span className="text-base font-semibold text-zinc-900">
                    Seus dados e entrega
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 shrink-0 rotate-180 text-zinc-500"
                />
              </button>
            )}

            <div
              id="secao-dados-e-entrega"
              aria-labelledby={
                identificacaoExpandida ? "cabecalho-dados-e-entrega" : undefined
              }
              aria-label={
                identificacaoExpandida ? undefined : "Seus dados e entrega"
              }
              hidden={!identificacaoExpandida}
              // O blur sobe até aqui (React usa `focusout`): um gancho só para
              // os nove campos da seção.
              onBlur={(e) => sairDoCampo(e.target.id)}
              className="space-y-4 p-4"
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="checkout-name"
                    className="mb-1.5 ml-1 block text-[11px] font-bold uppercase tracking-wider text-zinc-500"
                  >
                    Nome Completo
                  </label>
                  <input
                    id="checkout-name"
                    type="text"
                    autoComplete="name"
                    maxLength={TETO_NOME_DO_CHECKOUT}
                    {...form.register("name")}
                    placeholder="Como devemos te chamar?"
                    // Laudo de acessibilidade 03/09, achado 1: o campo errado
                    // precisa ser MARCADO (`aria-invalid`) e LIGADO à mensagem
                    // (`aria-describedby`) — texto vermelho sozinho o leitor de
                    // tela não anuncia.
                    aria-invalid={erroDoCampo("name") ? true : undefined}
                    aria-describedby={
                      erroDoCampo("name") ? "erro-checkout-name" : undefined
                    }
                    className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                  />
                  {erroDoCampo("name") && (
                    <p
                      id="erro-checkout-name"
                      role="alert"
                      className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                    >
                      {erroDoCampo("name")?.message}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="checkout-tel"
                    className="mb-1.5 ml-1 block text-[11px] font-bold uppercase tracking-wider text-zinc-500"
                  >
                    WhatsApp para Contato
                  </label>
                  <div className="relative">
                    <Phone
                      className="absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-zinc-400"
                      aria-hidden="true"
                    />
                    <Controller
                      control={form.control}
                      name="whatsapp"
                      render={({ field }) => (
                        <input
                          id="checkout-tel"
                          type="tel"
                          autoComplete="tel"
                          value={field.value}
                          onChange={(e) => {
                            if (telefoneEstrangeiroNaEntrada(e.target.value)) {
                              setWhatsappEstrangeiroErro(true);
                              return;
                            }
                            if (whatsappEstrangeiroErro) {
                              setWhatsappEstrangeiroErro(false);
                            }
                            field.onChange(
                              formatWhatsApp(e.target.value, field.value),
                            );
                          }}
                          ref={field.ref}
                          placeholder="(00) 00000-0000"
                          aria-invalid={
                            erroDoCampo("whatsapp") ? true : undefined
                          }
                          aria-describedby={
                            erroDoCampo("whatsapp")
                              ? "erro-checkout-tel"
                              : undefined
                          }
                          className="w-full rounded-xl border-2 border-transparent bg-zinc-50 py-3 pl-12 pr-4 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                        />
                      )}
                    />
                  </div>
                  {erroDoCampo("whatsapp") && (
                    <p
                      id="erro-checkout-tel"
                      className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                    >
                      {erroDoCampo("whatsapp")?.message}
                    </p>
                  )}
                </div>
              </div>

              {/* CPF DO DESTINATÁRIO (checkout compacto + CPF, 23/09/2026):
                só aparece quando a modalidade escolhida É transportadora —
                o Melhor Envio exige `to.document` para emitir a etiqueta
                nacional; retirada/entrega local nunca pedem CPF. Sem HTML
                token dedicado para CPF (não existe no padrão WHATWG de
                `autocomplete`); `autoComplete="off"` evita o navegador
                sugerir um valor de outro campo numérico (telefone, CEP) por
                heurística errada — pior que não sugerir nada num campo de
                documento. */}
              {exigeCpfDoDestinatario && (
                <div className="border-t border-zinc-100/50 pt-4">
                  <label
                    htmlFor="checkout-cpf"
                    className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-500"
                  >
                    CPF do Destinatário
                  </label>
                  <Controller
                    control={form.control}
                    name="cpf"
                    render={({ field }) => (
                      <input
                        id="checkout-cpf"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        value={field.value ?? ""}
                        onChange={(e) =>
                          field.onChange(formatarCpf(e.target.value).formatado)
                        }
                        ref={field.ref}
                        placeholder="000.000.000-00"
                        aria-invalid={erroDoCampo("cpf") ? true : undefined}
                        aria-describedby={
                          erroDoCampo("cpf")
                            ? "erro-checkout-cpf"
                            : "ajuda-checkout-cpf"
                        }
                        className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                      />
                    )}
                  />
                  {erroDoCampo("cpf") ? (
                    <p
                      id="erro-checkout-cpf"
                      className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                    >
                      {erroDoCampo("cpf")?.message}
                    </p>
                  ) : (
                    <p
                      id="ajuda-checkout-cpf"
                      className="ml-1 mt-1.5 text-[10px] font-medium text-zinc-600"
                    >
                      Exigido pela transportadora para emitir a etiqueta de
                      envio.
                    </p>
                  )}
                  {user && contaTemCpf === false && (
                    <label
                      htmlFor="checkout-salvar-cpf-na-conta"
                      className="ml-1 mt-3 flex cursor-pointer items-start gap-2 text-[11px] font-medium text-zinc-600"
                    >
                      <input
                        id="checkout-salvar-cpf-na-conta"
                        type="checkbox"
                        checked={salvarCpfNaConta}
                        onChange={(e) => setSalvarCpfNaConta(e.target.checked)}
                        className="mt-0.5 size-4 shrink-0 accent-zinc-900"
                      />
                      <span>
                        Este CPF é meu e quero salvá-lo na minha conta
                      </span>
                    </label>
                  )}
                </div>
              )}

              {/* Guest Address Fields */}
              {!user && (
                <div className="space-y-4 border-t border-zinc-100/50 pt-4">
                  <div className="mb-1 flex items-center gap-2">
                    <MapPin className="size-4 text-zinc-400" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                      {ehRetirada ? "Seu CEP" : "Endereço de Entrega"}
                    </span>
                  </div>

                  {/* GRADE DE 6 COLUNAS, e o número 6 é o conserto.
                    Com `grid-cols-2` cada campo só podia ser metade (151px em
                    375px de tela) ou linha inteira (313px) — e nenhuma dessas
                    duas medidas serve para Cidade (nome médio) nem para Estado
                    (duas letras). Foi essa premissa que fez a grade ser
                    rearranjada três vezes em 17/08/2026, empurrando o aperto de
                    um campo para o vizinho a cada tentativa: primeiro `Estado`
                    órfão, depois o `Bairro` espremido em 151px, depois a
                    `Cidade` cortando em 151px.
                    Com 6 colunas cada campo recebe a largura do que entra nele,
                    e as linhas continuam fechando (3+3 · 6 · 6 · 3+3 · 6):
                    `CEP | Número` (os dois de tamanho curto e fixo, e os dois
                    únicos que o cliente digita à mão) · Rua · Bairro ·
                    `Cidade | Estado` (o par clássico; no atendimento local os
                    dois vêm preenchidos e travados) · Complemento.
                    Medido depois da mudança de 02/09/2026, em 375px (coluna de
                    42,5px + gap de 12px): CEP 151,5px · Número 151,5px ·
                    Rua 315px · Bairro 315px · Cidade 151,5px · Estado 151,5px
                    · Complemento 315px. (Até 02/09 o par Cidade|Estado era
                    4+2 e o Estado ficava com ~96px — largura de sobra para
                    "UF", mas apertada para o toque e para o placeholder; com
                    3+3 os dois campos ficam iguais e a soma segue fechando 6.)
                    Ao mexer aqui: some os spans de cada linha (tem de dar 6) E
                    confira no navegador se o texto mais longo de cada campo
                    cabe — `input.scrollWidth <= input.clientWidth`.
                    O que ISTO não resolve, e não é a grade: nome de rua muito
                    longo ("Avenida Presidente Juscelino Kubitschek de Oliveira")
                    corta mesmo com os 313px da linha inteira, porque 375px de
                    tela não dão mais que isso. Se isso virar problema, o
                    tratamento é outro (rótulo flutuante, quebra em duas linhas),
                    nunca uma quarta contagem de colunas. */}
                  <div className="grid grid-cols-6 gap-3">
                    {/* Sem variante `md:` em nenhum campo daqui: o container do
                      checkout tem `max-w-md` em toda largura, então não existe
                      mais o alargamento que o `md:` compensava — ele só
                      apertaria. */}
                    <div className={ehRetirada ? "col-span-6" : "col-span-3"}>
                      <label
                        htmlFor="guest-cep"
                        className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                      >
                        CEP
                      </label>
                      <div className="relative">
                        <input
                          id="guest-cep"
                          {...form.register("cep")}
                          inputMode="numeric"
                          autoComplete="postal-code"
                          placeholder="00000-000"
                          readOnly={isSearchingCep}
                          aria-busy={isSearchingCep}
                          aria-invalid={erroDoCampo("cep") ? true : undefined}
                          aria-describedby={
                            erroDoCampo("cep") ? "erro-guest-cep" : undefined
                          }
                          className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          onChange={async (e) => {
                            const { limpo: digitos, formatado } = formatarCep(
                              e.target.value,
                            );
                            // Sem o maxLength do campo, um 9º dígito colado não
                            // pode deixar o CEP novo sem busca (rua e bairro do
                            // CEP anterior ficariam com ele): vale o que o
                            // campo mostra, os 8 primeiros. Mesmo corte do
                            // AddressForm.tsx.
                            const limpo = digitos.slice(0, 8);
                            const cepAnterior = soDigitos(
                              form.getValues("cep") ?? "",
                            );
                            const ultimoCepCompleto =
                              cepAnterior.length === 8
                                ? cepAnterior
                                : cepEmBuscaRef.current ||
                                  cepAssociadoRef.current;
                            if (
                              limpo.length === 8 &&
                              ultimoCepCompleto !== limpo
                            ) {
                              camposEditadosAMaoRef.current.clear();
                              if (ultimoCepCompleto?.length === 8) {
                                // Limpa antes de publicar o CEP novo: preencher
                                // um campo de B durante a busca não pode
                                // transferir para B os outros campos de A.
                                if (
                                  cepAssociadoRef.current !== null &&
                                  cepAssociadoRef.current !== limpo
                                ) {
                                  for (const campo of CAMPOS_DO_ENDERECO_DO_CEP) {
                                    escreverCampoDoCep(campo, "");
                                  }
                                  cepAssociadoRef.current = null;
                                }
                                form.setValue("number", "", {
                                  shouldValidate: true,
                                });
                                form.setValue("complement", "", {
                                  shouldValidate: true,
                                });
                              }
                            }
                            // Este campo chama setValue diretamente em vez
                            // de passar pelo onChange do register.
                            if (limpo !== cepAnterior) {
                              marcarEdicaoDoVisitante();
                              marcarEnderecoDoVisitante();
                            }
                            form.setValue("cep", formatado, {
                              shouldValidate: true,
                            });
                            // Só um CEP COMPLETO vira "último CEP" do aparelho:
                            // gravar a cada tecla deixava o pedaço ("0131")
                            // como semente da próxima visita.
                            if (limpo.length === 8)
                              localStorageSeguro().setItem(
                                "ikcous_last_shipping_cep",
                                formatado,
                              );

                            // A busca vale em TODA loja (decisão do dono,
                            // 03/10/2026): a cobertura de entrega decide para
                            // onde a loja entrega, no `calculate-shipping`, e
                            // nunca onde o cliente pode dizer que mora.
                            // `limpo.length === 8` é portante, não só filtro
                            // de busca — ver o comentário equivalente em
                            // AddressForm.tsx.
                            if (limpo.length === 8) {
                              cepEmBuscaRef.current = limpo;
                              await buscarCep(limpo);
                            }
                          }}
                        />
                        {isSearchingCep && (
                          <div className="absolute right-3 top-1/2 -translate-y-1/2">
                            <Loader2 className="size-4 animate-spin text-zinc-400" />
                          </div>
                        )}
                      </div>
                      {erroDoCampo("cep") && (
                        <p
                          id="erro-guest-cep"
                          className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                        >
                          {erroDoCampo("cep")?.message}
                        </p>
                      )}
                      {/* CEP que a busca não achou (digitou um número errado)
                        mantém o link: é quem mais precisa dele. */}
                      {(soDigitos(cepDigitadoNoFormulario ?? "").length !== 8 ||
                        (resultadoCep !== null &&
                          resultadoCep.tipo !== "achou")) && (
                        <LinkNaoSeiMeuCep />
                      )}
                    </div>
                    {/* RETIRADA NA LOJA (12/11/2026): o visitante que busca no
                      balcão só informa o CEP — de onde nasce a opção "Retirar
                      na loja". Os demais campos SAEM da tela, mas seguem no
                      formulário (`shouldUnregister` é falso): voltar para a
                      entrega os traz de volta preenchidos e exigidos. */}
                    {ehRetirada ? (
                      <p
                        data-testid="checkout-retirada-sem-endereco"
                        className="col-span-6 text-sm font-medium text-zinc-600"
                      >
                        {FRASE_RETIRADA_SEM_ENDERECO}
                      </p>
                    ) : (
                      <>
                        <div className="col-span-3">
                          <label
                            htmlFor="guest-number"
                            className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                          >
                            Número
                          </label>
                          <input
                            id="guest-number"
                            maxLength={TETO_NUMERO_DO_CHECKOUT}
                            {...form.register("number")}
                            placeholder="123 ou S/N"
                            aria-invalid={
                              erroDoCampo("number") ? true : undefined
                            }
                            aria-describedby={
                              erroDoCampo("number")
                                ? "erro-guest-number"
                                : undefined
                            }
                            className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          />
                          {erroDoCampo("number") && (
                            <p
                              id="erro-guest-number"
                              className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                            >
                              {erroDoCampo("number")?.message}
                            </p>
                          )}
                        </div>
                        <div className="col-span-6">
                          <label
                            htmlFor="guest-street"
                            className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                          >
                            Rua
                          </label>
                          <input
                            id="guest-street"
                            maxLength={TETO_RUA_DO_CHECKOUT}
                            {...registrarCampoDoEndereco("street")}
                            autoComplete="address-line1"
                            placeholder="Nome da rua"
                            aria-invalid={
                              erroDoCampo("street") ? true : undefined
                            }
                            aria-describedby={
                              erroDoCampo("street")
                                ? "erro-guest-street"
                                : undefined
                            }
                            className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          />
                          {erroDoCampo("street") && (
                            <p
                              id="erro-guest-street"
                              className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                            >
                              {erroDoCampo("street")?.message}
                            </p>
                          )}
                        </div>
                        <div className="col-span-6">
                          <label
                            htmlFor="guest-neighborhood"
                            className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                          >
                            Bairro
                          </label>
                          <input
                            id="guest-neighborhood"
                            maxLength={TETO_BAIRRO_DO_CHECKOUT}
                            {...registrarCampoDoEndereco("neighborhood")}
                            autoComplete="address-level3"
                            placeholder="Seu bairro"
                            aria-invalid={
                              erroDoCampo("neighborhood") ? true : undefined
                            }
                            aria-describedby={
                              erroDoCampo("neighborhood")
                                ? "erro-guest-neighborhood"
                                : undefined
                            }
                            className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          />
                          {erroDoCampo("neighborhood") && (
                            <p
                              id="erro-guest-neighborhood"
                              className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                            >
                              {erroDoCampo("neighborhood")?.message}
                            </p>
                          )}
                        </div>
                        <div className="col-span-3">
                          <label
                            htmlFor="guest-city"
                            className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                          >
                            Cidade
                          </label>
                          <input
                            id="guest-city"
                            maxLength={TETO_CIDADE_DO_CHECKOUT}
                            {...registrarCampoDoEndereco("city")}
                            autoComplete="address-level2"
                            placeholder="Cidade"
                            aria-invalid={
                              erroDoCampo("city") ? true : undefined
                            }
                            aria-describedby={
                              erroDoCampo("city")
                                ? "erro-guest-city"
                                : undefined
                            }
                            className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          />
                          {erroDoCampo("city") && (
                            <p
                              id="erro-guest-city"
                              className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                            >
                              {erroDoCampo("city")?.message}
                            </p>
                          )}
                        </div>
                        <div className="col-span-3">
                          <label
                            htmlFor="guest-state"
                            className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                          >
                            Estado
                          </label>
                          <input
                            id="guest-state"
                            {...registrarCampoDoEndereco("state")}
                            onBlur={(e) => {
                              form.setValue(
                                "state",
                                normalizarUf(e.currentTarget.value),
                                { shouldDirty: true },
                              );
                              setEditandoUf(false);
                              return registrarCampoDoEndereco("state").onBlur(
                                e,
                              );
                            }}
                            onPaste={(e) => {
                              const sigla = siglaDaUfColada(
                                e.currentTarget,
                                e.clipboardData.getData("text"),
                              );
                              if (!sigla) return;
                              e.preventDefault();
                              e.currentTarget.value = sigla;
                              return registrarCampoDoEndereco("state").onChange(
                                e,
                              );
                            }}
                            autoComplete="address-level1"
                            // O exemplo da loja vai como exemplo ("UF (ex.: SP)"):
                            // um "SP" cinza sozinho parecia valor já preenchido, e a
                            // pessoa passava direto pelo campo vazio.
                            placeholder={(() => {
                              const estadoDaLoja =
                                config.shippingCoverage !== "national" &&
                                config.storeState?.trim().toUpperCase();
                              return estadoDaLoja
                                ? `UF (ex.: ${estadoDaLoja})`
                                : "UF";
                            })()}
                            aria-invalid={
                              erroDoCampo("state") ? true : undefined
                            }
                            aria-describedby={
                              erroDoCampo("state")
                                ? "erro-guest-state"
                                : undefined
                            }
                            className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          />
                          {erroDoCampo("state") && (
                            <p
                              id="erro-guest-state"
                              className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                            >
                              {erroDoCampo("state")?.message}
                            </p>
                          )}
                        </div>
                        <div className="col-span-6">
                          <label
                            htmlFor="guest-complement"
                            className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                          >
                            Complemento (Opcional)
                          </label>
                          <input
                            id="guest-complement"
                            {...form.register("complement")}
                            maxLength={100}
                            autoComplete="address-line2"
                            placeholder="Apto, Bloco, Fundos, etc."
                            className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Saved Addresses (Logged In Only) — mesma seção "Seus dados e
                entrega" (23/09/2026): era um segundo cartão alto e
                independente; agora vive dentro do MESMO corpo, atrás do
                mesmo resumo/cabeçalho. */}
              {user && (
                <div className="space-y-3 border-t border-zinc-100/50 pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MapPin className="size-4 text-zinc-400" />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                        {ehRetirada
                          ? contaSemEnderecoSalvo
                            ? "Seu CEP"
                            : "Seu endereço"
                          : "Endereço de Entrega"}
                      </span>
                    </div>
                    <Button
                      id="checkout-novo-endereco"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingAddressId(null);
                        focoDeVoltaDoEnderecoRef.current =
                          "checkout-novo-endereco";
                        setIsAddressModalOpen(true);
                      }}
                      className="flex h-11 items-center gap-1 rounded-xl bg-zinc-900 px-3 text-[11px] font-bold uppercase tracking-wider text-white transition-all hover:bg-black"
                    >
                      <Plus className="size-3" /> Novo
                    </Button>
                  </div>
                  {addressesLoading ? (
                    // Laudo de acessibilidade 03/09, achado 12: o carregamento
                    // dos endereços era silêncio para leitor de tela —
                    // role="status" + sr-only anunciam sem mudar o visual.
                    <div
                      role="status"
                      className="flex min-h-[112px] flex-col items-center justify-center py-8"
                    >
                      <span className="sr-only">Carregando endereços</span>
                      <div className="mb-3 size-6 animate-spin rounded-full border-[3px] border-zinc-100 border-t-zinc-900" />
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                        Sincronizando endereços...
                      </p>
                    </div>
                  ) : enderecosNaoCarregaram && addresses.length === 0 ? (
                    // A leitura FALHOU: lista vazia aqui não prova que a conta
                    // não tem endereço, e o "Nenhum endereço cadastrado" fazia
                    // a cliente digitar tudo de novo (endereço em duplicata).
                    <div
                      role="alert"
                      className="rounded-2xl border border-red-300 p-4 text-sm text-red-600 dark:text-red-400"
                    >
                      <p>Não conseguimos carregar seus endereços agora.</p>
                      <button
                        type="button"
                        onClick={() => void lerEnderecosDaConta()}
                        className="mt-3 min-h-11 rounded-xl border border-solid border-red-300 bg-background px-4 font-semibold hover:bg-muted"
                      >
                        Tentar de novo
                      </button>
                    </div>
                  ) : contaSemEnderecoSalvo ? (
                    // RETIRADA COM CONTA PEDE SÓ O CEP (26/11/2026): sem
                    // endereço salvo, o CEP cota o frete, como o da visitante.
                    // A entrega continua pedindo o endereço completo ("Novo").
                    <div>
                      <label
                        htmlFor="checkout-cep-conta"
                        className="mb-1.5 ml-1 block text-[10px] font-bold uppercase tracking-wider text-zinc-600"
                      >
                        CEP
                      </label>
                      <input
                        id="checkout-cep-conta"
                        {...form.register("cep")}
                        inputMode="numeric"
                        autoComplete="postal-code"
                        placeholder="00000-000"
                        aria-invalid={erroDoCampo("cep") ? true : undefined}
                        aria-describedby={
                          erroDoCampo("cep")
                            ? "erro-checkout-cep-conta"
                            : "ajuda-checkout-cep-conta"
                        }
                        className="w-full rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                        onChange={(e) => {
                          // Mesma máscara e mesmo "último CEP" do campo da
                          // visitante; sem a busca de rua (aqui não há rua).
                          const { limpo: digitos, formatado } = formatarCep(
                            e.target.value,
                          );
                          const limpo = digitos.slice(0, 8);
                          const cepAnterior = soDigitos(
                            form.getValues("cep") ?? "",
                          );
                          if (
                            cepAssociadoRef.current === null &&
                            cepAnterior.length === 8
                          ) {
                            cepAssociadoRef.current = cepAnterior;
                          }
                          if (
                            enderecoDigitadoPeloVisitanteRef.current &&
                            (limpo === "" ||
                              (limpo.length === 8 &&
                                cepAssociadoRef.current !== null &&
                                cepAssociadoRef.current !== limpo))
                          ) {
                            enderecoDigitadoPeloVisitanteRef.current = false;
                            setTemEnderecoDoVisitante(false);
                            setCepDoVisitantePresente(true);
                            cepAssociadoRef.current = null;
                            form.setValue("street", "");
                            form.setValue("number", "");
                            form.setValue("neighborhood", "");
                            form.setValue("city", "");
                            form.setValue("state", "");
                            form.setValue("complement", "");
                          }
                          form.setValue("cep", formatado, {
                            shouldValidate: true,
                          });
                          if (soDigitos(formatado).length === 8)
                            localStorageSeguro().setItem(
                              "ikcous_last_shipping_cep",
                              formatado,
                            );
                        }}
                      />
                      {erroDoCampo("cep") ? (
                        <p
                          id="erro-checkout-cep-conta"
                          className="ml-1 mt-1.5 text-[10px] font-bold uppercase text-red-700"
                        >
                          {erroDoCampo("cep")?.message}
                        </p>
                      ) : (
                        <p
                          id="ajuda-checkout-cep-conta"
                          data-testid={
                            ehRetirada
                              ? "checkout-retirada-sem-endereco"
                              : undefined
                          }
                          className="ml-1 mt-1.5 text-sm font-medium text-zinc-600"
                        >
                          {ehRetirada
                            ? FRASE_RETIRADA_SEM_ENDERECO
                            : "Para receber em casa, toque em Novo e cadastre o endereço."}
                        </p>
                      )}
                      {soDigitos(cepDigitadoNoFormulario ?? "").length !==
                        8 && <LinkNaoSeiMeuCep />}
                    </div>
                  ) : (
                    <AddressList
                      addresses={addresses}
                      selectable
                      selectedId={selectedAddressId || undefined}
                      onSelect={(endereco) => {
                        handleSelectAddress(endereco, "cliente");
                        // Escolheu um endereço da lista: recolhe de volta ao
                        // resumo, já com o novo endereço — mesmo gesto de
                        // "Trocar" da ShippingCalculator em `modoResumo`, logo
                        // abaixo (consistência entre as duas seções que
                        // aprenderam a resumir). REVISÃO DO DONO (23/09/2026):
                        // recolhe SEMPRE, mesmo se o endereço novo for de
                        // transportadora e o CPF ainda faltar — o resumo
                        // recolhido avisa a pendência (data-testid
                        // `checkout-resumo-falta-cpf`) em vez de forçar a
                        // seção aberta; quem quer corrigir toca em "Editar".
                        setAvisoDoEnderecoEscolhido(
                          `Endereço escolhido: ${endereco.name}. ${resumoDoEndereco(endereco)}`,
                        );
                        focoAposAlternarRef.current = "endereco";
                        setIdentificacaoAbertaManual(false);
                      }}
                      onEdit={handleEditAddress}
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Frete do destino de entrega: cota sozinho pelo endereço
            escolhido (logado) ou pelo CEP completo do formulário
            (convidado). Trocar/adicionar/editar endereço acima troca o
            destino — a cotação anterior cai na hora e a nova sai sozinha. */}
          {cart.length > 0 && (
            <ShippingCalculator
              key={user?.id ?? "convidado"}
              contaDoCliente={user?.id ?? null}
              cart={cart}
              selectedOption={selectedShippingOption}
              selecaoEscolhidaPelaCliente={freteEscolhidoPelaCliente}
              onSelectOption={setSelectedShippingOption}
              onCepValidated={registrarCepCotado}
              cepDestino={cepDoDestinoDaCotacao}
              cepDaSelecao={shippingCep}
              destino={
                enderecoEfetivo
                  ? {
                      apelido: enderecoEfetivo.name,
                      resumo: resumoDoEndereco(enderecoEfetivo),
                    }
                  : null
              }
              mensagemSemDestino={
                user && !contaSemEnderecoSalvo
                  ? "Cadastre ou escolha um endereço de entrega acima para calcular o frete."
                  : "Preencha o CEP de entrega acima para calcular o frete."
              }
              onStatusChange={setStatusDoFrete}
              forcarNovaCotacaoEm={forcarNovaCotacaoEm}
              // Pedido em envio: trocar modalidade/opção agora mudaria a tela,
              // mas o pedido já leva o frete do clique (13/11/2026).
              bloqueado={isSubmitting}
              // CHECKOUT COMPACTO (23/09/2026): só o CHECKOUT resume a opção
              // escolhida atrás de "Trocar" — o carrinho (outro consumidor
              // deste MESMO componente) não passa a prop e continua mostrando
              // a lista inteira, sem nenhuma mudança de comportamento.
              modoResumo
            />
          )}

          {/* Por que o Finalizar está apagado por causa do frete, quando é algo
            que a cliente (ou a loja) resolve — fica aqui, perto das opções, e
            não na barra de baixo (22/10/2026: a barra não muda de altura com o
            frete). Texto neutro, sem vermelho: ainda não é falha. A falha real
            (erro, "tentar de novo", nenhuma opção) é da própria calculadora.
            Sem `role`: quem ANUNCIA o motivo ao leitor de tela é a região
            `status` da barra. Caixa clara PRÓPRIA (a mesma do aviso de cupom
            logo abaixo): sem fundo, em loja de tema escuro ou vidro o texto
            herdava um fundo escuro e caía para ~2,1:1 de contraste. */}
          {cart.length > 0 && escolhaDeFreteNaSecao && (
            <p
              data-testid="checkout-motivo-frete"
              className="flex items-start gap-1.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-medium leading-snug text-amber-900"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              Escolha uma opção de frete para continuar
            </p>
          )}

          {/* CUPONS DESLIGADOS (#645): o campo de cupom some com a chave
            desligada, então o motivo de o desconto ter saído mora FORA dele.
            Fixo na tela (toast some antes de a pessoa ler). */}
          {cuponsDesligados && cupomTiradoPelaLoja && (
            <div
              role="status"
              className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] font-medium leading-snug text-amber-900"
            >
              A loja desativou os cupons de desconto. O desconto do cupom{" "}
              {cupomTiradoPelaLoja} foi removido do seu pedido.
            </div>
          )}

          {/* Cupons: os cartões que a cliente pode usar (vitrine + exclusivos
            dela) e o campo de digitar. Some com a chave de cupons desligada;
            o aviso do desconto retirado fica acima, fora desta seção. */}
          {config.enableCoupons && (
            <CuponsDoCheckout
              cupons={cuponsDoCheckout.cupons}
              situacao={cuponsDoCheckout.situacao}
              onTentarDeNovo={cuponsDoCheckout.tentarDeNovo}
              appliedCoupon={appliedCoupon}
              conferindo={cupomEmConferencia}
              conferenciaFalhou={conferenciaDoCupomFalhou}
              onTentarConferirDeNovo={tentarConferirCupomDeNovo}
              codigoSugerido={cupomRemovidoAuto?.codigo}
              versaoCodigoSugerido={cupomRemovidoAuto?.versao}
              mostrarVoltarAoCarrinho={Boolean(cupomRemovidoAuto?.porMinimo)}
              onVoltarAoCarrinho={() => {
                haptic.light();
                onNavigate("cart");
              }}
              couponError={couponError}
              aplicando={aplicandoCupom}
              emEnvio={isSubmitting}
              onApply={handleApplyCoupon}
              onRemove={handleRemoveCoupon}
            />
          )}

          {/* Payment Method */}
          <section
            aria-labelledby="titulo-pagamento"
            className="rounded-2xl border border-zinc-100/80 bg-white p-4 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <QuadradinhoDoIcone>
                <CreditCard className="size-4" />
              </QuadradinhoDoIcone>
              <h2
                id="titulo-pagamento"
                className="text-base font-semibold text-zinc-900"
              >
                Meio de pagamento
              </h2>
            </div>
            {/* Sempre montada (o leitor de tela só fala o que entra numa
                região que já existia): diz a troca de forma feita sem toque. */}
            <p
              id="checkout-aviso-da-forma-de-pagamento"
              role="status"
              className="sr-only"
            >
              {avisoDaFormaTrocada}
            </p>
            {/* Laudo de acessibilidade 03/09, achado 3: as opções de pagamento
              são uma escolha ÚNICA, mas nada anunciava qual estava marcada —
              o "check" era só um desenho. `radiogroup` + `radio` com
              `aria-checked` dá o estado ao leitor de tela.
              Pedido do dono (12/09/2026): os quatro meios viviam numa lista
              só, misturando "pagar agora" com "pagar na entrega" — dois
              subgrupos rotulados dentro do MESMO `radiogroup` (a escolha
              continua sendo uma só; só o agrupamento visual é novo). */}
            {/* Loja se preparando (lote 746): a frase e o WhatsApp do carrinho
              entram no lugar do grupo — não há forma nenhuma para escolher. */}
            {lojaSePreparando ? (
              <AvisoLojaSePreparando
                cart={cart}
                className="mt-3 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-bold leading-snug text-amber-800"
              />
            ) : (
              <>
                {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- o grupo não recebe foco: cada opção `radio` dentro dele é focável e as setas trocam a escolha */}
                <div
                  role="radiogroup"
                  aria-label="Meio de pagamento"
                  onKeyDown={(evento) => {
                    const direcao =
                      evento.key === "ArrowRight" || evento.key === "ArrowDown"
                        ? 1
                        : evento.key === "ArrowLeft" || evento.key === "ArrowUp"
                          ? -1
                          : 0;
                    if (!direcao) return;
                    const opcoes = [
                      ...evento.currentTarget.querySelectorAll<HTMLButtonElement>(
                        '[role="radio"]:not(:disabled):not([aria-disabled="true"]):not([data-pagamento-bloqueado="true"])',
                      ),
                    ];
                    const indice = opcoes.findIndex(
                      (opcao) => opcao === evento.target,
                    );
                    if (indice < 0) return;
                    evento.preventDefault();
                    const proxima =
                      opcoes[
                        (indice + direcao + opcoes.length) % opcoes.length
                      ];
                    proxima.focus();
                    // Reusa exatamente a seleção do clique, inclusive o submétodo.
                    proxima.click();
                  }}
                  className="mt-3 space-y-4"
                >
                  {opcoesNoApp.length > 0 && (
                    <div className="space-y-2.5">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-600">
                        No app
                      </span>
                      <div className="grid grid-cols-1 gap-2.5">
                        {opcoesNoApp.map(renderOpcaoDePagamento)}
                        {/* O cartão pelo app depende de uma leitura: enquanto ela
                      não responde, a opção aparece como "carregando" (em vez
                      de sumir, o que faria a lista parcial parecer final); se
                      falhou, diz isso e deixa tentar de novo — erro não é
                      "cartão desligado". Não é uma forma escolhível (não é
                      `radio`): só vira opção quando a config está pronta. */}
                        {estadoDoCartao.estado === "carregando" && (
                          <div
                            role="status"
                            aria-live="polite"
                            className="flex w-full items-center gap-3 rounded-2xl border-2 border-dashed border-zinc-200 bg-zinc-50/60 p-3.5 text-xs font-bold uppercase tracking-wider text-zinc-600"
                          >
                            <Loader2 className="size-4 shrink-0 animate-spin" />
                            Cartão: carregando…
                          </div>
                        )}
                        {estadoDoCartao.estado === "erro" && (
                          <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 border-dashed border-zinc-200 bg-zinc-50/60 p-3.5 text-xs font-bold uppercase tracking-wider text-zinc-600">
                            <span role="alert">
                              Cartão: não foi possível conferir agora.
                            </span>
                            <button
                              type="button"
                              onClick={() => estadoDoCartao.tentarDeNovo()}
                              className="rounded-lg border border-zinc-900 px-3 py-1.5 text-xs font-bold normal-case tracking-normal text-zinc-900 active:scale-[0.98]"
                            >
                              Tentar de novo
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  {/* REGRA DO FRETE × PAGAMENTO (dono, 21/09/2026): envio por
                transportadora exige pagamento antecipado — o grupo "Na
                entrega" só some quando o frete escolhido É transportadora
                (qualquer id ≠ "local-delivery"). Sem opção NENHUMA
                selecionada ele CONTINUA na tela: a regra do dono é sobre
                transportadora ESCOLHIDA, não sobre a ausência de escolha
                (o Finalizar nesse estado já está travado pela
                `finalizarBloqueadoPorFrete`, e sumir com todos os meios
                deixaria um radiogroup vazio sem explicação nenhuma). Com
                transportadora, a orientação fica escrita aqui: com
                pagamento online ligado é o PIX no app (auto-selecionado
                pelo efeito da transição); sem ele, NÃO existe fallback "na
                entrega" — o bloqueio é a regra e o texto diz por quê. */}
                  {/* COMPRA QUE FECHA EM R$ 0,00 (dono, 14/10/2026): sem o grupo "No
                app", a frase explica por que ele sumiu e o que a cliente faz.
                Quando o Finalizar trava, a saída vem logo abaixo, junto do
                botão (`totalZero.travaPor`). */}
                  {totalZero.zerado && (
                    <p
                      data-testid="checkout-pedido-sem-valor"
                      className="text-[11px] font-bold normal-case leading-normal tracking-normal text-zinc-700"
                    >
                      {textoDoPedidoSemValor({
                        decisao: totalZero,
                        ehRetirada,
                      })}
                    </p>
                  )}
                  {selectedShippingOption &&
                    !ehEntregaLocal &&
                    !totalZero.zerado && (
                      <p className="text-[11px] font-medium normal-case leading-normal tracking-normal text-zinc-600">
                        {onlineLigado
                          ? estadoDoCartao.estado !== "pronto"
                            ? // Config do cartão ainda carregando ou com leitura
                              // falhada: o checkout NÃO sabe quais formas existem,
                              // então não afirma "só PIX" nem que o cartão está lá.
                              "Envio por transportadora exige pagamento antecipado — as formas de pagamento disponíveis aparecem abaixo."
                            : cartaoDisponivel
                              ? "Envio por transportadora exige pagamento antecipado — por isso só oferecemos o pagamento pelo app aqui."
                              : "Envio por transportadora exige pagamento antecipado — por isso só oferecemos o PIX no app aqui."
                          : "Envio por transportadora exige pagamento antecipado, e esta loja não recebe pagamento pelo app. Fale com a loja para combinar a entrega."}
                      </p>
                    )}
                  {/* FORMAS DE PAGAMENTO POR LOJA (25/09/2026): o grupo "Na
                entrega/retirada" some INTEIRO quando a loja desligou as
                três — nunca um radiogroup vazio sem explicação. Convidado
                (pagamento pelo app EXIGE conta, P6) vê o aviso de login no
                lugar; cliente logado com o PIX ligado já vê o grupo "No
                app" acima e não precisa de aviso extra. */}
                  {podePagarNaEntrega && opcoesNaEntrega.length > 0 && (
                    <div className="space-y-2.5">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-600">
                        {ehRetirada ? "Na retirada" : "Na entrega"}
                      </span>
                      <div className="grid grid-cols-1 gap-2.5">
                        {opcoesNaEntrega.map(renderOpcaoDePagamento)}
                      </div>
                    </div>
                  )}
                  {/* Só com o pagamento pelo app ligado: sem ele, entrar na conta
                não abre forma nenhuma (lote 746). */}
                  {podePagarNaEntrega &&
                    opcoesNaEntrega.length === 0 &&
                    onlineLigado &&
                    !user &&
                    !totalZero.zerado && (
                      <div className="flex flex-col items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                        <p className="text-[11px] font-bold leading-snug text-amber-700">
                          Para comprar nesta loja, entre na sua conta — o
                          pagamento é feito pelo app
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            haptic.light();
                            onNavigate("auth");
                          }}
                          className="flex min-h-11 items-center rounded-lg bg-zinc-900 px-4 text-[11px] font-black uppercase tracking-widest text-white transition-colors hover:bg-black"
                        >
                          Entrar ou criar conta
                        </button>
                      </div>
                    )}
                </div>
              </>
            )}
            {!user &&
              appOferecidoNestaCompra &&
              podePagarNaEntrega &&
              opcoesNaEntrega.length > 0 && (
                <Button
                  type="button"
                  variant="link"
                  onClick={entrarParaPagarNoApp}
                  className="mt-2 min-h-11 w-full whitespace-normal text-zinc-700 underline"
                >
                  Entre para liberar o Pix no app
                </Button>
              )}
            {mostraTroco && (
              <fieldset className="mt-4 rounded-xl bg-zinc-50 px-3 pb-1">
                <legend className="text-sm font-semibold text-zinc-900">
                  Precisa de troco?
                </legend>
                <div className="flex flex-wrap items-center gap-x-5">
                  <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-800">
                    <input
                      type="radio"
                      name="checkout-troco"
                      value="nao"
                      checked={!solicitaTroco}
                      onChange={() => editarTroco(null)}
                    />
                    Não
                  </label>
                  <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-800">
                    <input
                      type="radio"
                      name="checkout-troco"
                      value="sim"
                      checked={solicitaTroco}
                      onChange={() => editarTroco("")}
                    />
                    Sim, para R$
                  </label>
                </div>
                {solicitaTroco && (
                  <>
                    <label
                      htmlFor="checkout-valor-para-troco"
                      className="sr-only"
                    >
                      Valor para o troco em reais
                    </label>
                    <input
                      id="checkout-valor-para-troco"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={valorParaTroco}
                      onChange={(e) => editarTroco(e.target.value)}
                      placeholder="Valor maior que o total do pedido"
                      aria-invalid={!!avisoDeTroco}
                      aria-describedby="checkout-aviso-troco"
                      className="mb-2 min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-base text-zinc-900 md:text-sm"
                    />
                  </>
                )}
                <p
                  id="checkout-aviso-troco"
                  role="status"
                  className="text-sm text-red-700"
                >
                  {avisoDeTroco}
                </p>
              </fieldset>
            )}
          </section>

          {/* Notes */}
          <section className="rounded-2xl border border-zinc-100/80 bg-white p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <QuadradinhoDoIcone>
                <FileText className="size-4" />
              </QuadradinhoDoIcone>
              <label
                htmlFor="order-notes"
                className="text-base font-semibold text-zinc-900"
              >
                Notas Adicionais (Opcional)
              </label>
            </div>
            <div className="mt-3">
              <textarea
                id="order-notes"
                name="order_notes"
                value={notes}
                onChange={(e) => {
                  if (e.target.value !== notes) marcarEdicaoDoVisitante();
                  setNotes(e.target.value);
                }}
                maxLength={espacoDaObservacao}
                aria-describedby={
                  notaSeraCortada ? "checkout-aviso-nota-com-troco" : undefined
                }
                placeholder="Ex.: deixar na portaria ou tocar a campainha."
                rows={2}
                className="w-full resize-none rounded-xl border-2 border-transparent bg-zinc-50 px-4 py-3 text-base font-medium text-zinc-800 outline-none transition-all focus:border-zinc-900 focus:bg-white md:text-sm"
                autoComplete="off"
              />
              {notaSeraCortada && (
                <p
                  id="checkout-aviso-nota-com-troco"
                  className="mt-1 text-sm text-zinc-600"
                >
                  O fim da nota será cortado para caber a informação do troco.
                </p>
              )}
            </div>
          </section>

          {/* Location Notice — exige cobertura LOCAL porque a frase afirma
            EXCLUSIVIDADE de entrega na cidade (#525): com cobertura
            nacional ela seria falsa — a loja entrega para o país, não só
            para a sede. Some por inteiro quando a loja não configurou
            cidade. Este aviso é sobre a loja, não sobre o cliente. Loja "Só
            retirada" (entrega própria desligada) também não mostra: a frase
            prometeria entrega que ela não faz e sugeriria que quem é de outra
            cidade não pode comprar, quando pode retirar. */}
          {config.storeCity &&
            config.shippingCoverage === "local" &&
            entregaPropriaLigada(config.localDeliveryEnabled) && (
              <div className="group relative overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-slate-800 shadow-md">
                <div className="absolute right-0 top-0 rotate-12 p-4 opacity-5 transition-transform duration-700 group-hover:rotate-0">
                  <MapPin className="size-16 text-zinc-500" />
                </div>
                <div className="relative z-10 flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    <AlertCircle className="size-5 text-zinc-500" />
                  </div>
                  <div>
                    <h4 className="mb-1 text-xs font-bold uppercase tracking-wider text-slate-900">
                      Aviso de Região
                    </h4>
                    <p className="text-[10px] font-medium uppercase leading-relaxed tracking-tight text-slate-500">
                      Nossos serviços de entrega estão ativos exclusivamente em{" "}
                      <span className="font-black text-slate-900">
                        {config.storeCity}
                        {config.storeState ? `, ${config.storeState}` : ""}
                      </span>
                      .
                    </p>
                  </div>
                </div>
              </div>
            )}

          {/* Termos e Privacidade no FIM da tela, fora da barra do botão (a pedido
            do dono, 22/10/2026: dentro da barra ficava feio). Rola junto com o
            conteúdo. LGPD/CDC: só texto e dois links, NÃO é caixa de marcar e
            não entra em nenhuma condição do Finalizar. Os links abrem uma
            FOLHA por cima — o checkout segue montado, com frete, pagamento e
            dados como estavam (sair daqui apagaria o formulário). */}
          <FraseDeAceite
            acao="finalizar"
            emLinha
            className="mx-auto max-w-md pt-2 text-center"
          />
        </div>

        <aside
          ref={definirColunaDoResumo}
          aria-label="Resumo e finalização do pedido"
          className={cn(
            "hidden lg:flex lg:flex-col lg:rounded-3xl lg:border lg:border-zinc-200 lg:bg-white",
            COLUNA_FIXA_NO_COMPUTADOR,
            // Mantém o teto conservador do P6; o topo segue o primeiro cartão.
            // A recusa após Finalizar precisa continuar alcançável por rolagem.
            "lg:top-6 lg:max-h-[calc(100dvh-241px)] lg:overflow-y-auto",
          )}
        />
      </div>

      {/* A reserva inferior vem de pb-customer-summary e da barra medida. */}

      {/* Order Summary - Fixed Bottom Bar (+ painel do resumo, ancorado
          LOGO ABAIXO DA BARRA SUPERIOR — D1 refinado, 12/09/2026) */}
      {typeof document !== "undefined" &&
        (telaDeComputador ? colunaDoResumo : document.body) &&
        createPortal(
          <>
            {/* Fundo SÓ VISUAL (escurece por trás do painel) — não fecha
                mais no próprio `onClick`. Achado 2 do BLOQUEANTE
                (12/09/2026): um fundo com `onClick` come o toque inteiro —
                `elementFromPoint` num botão do formulário (ex.: "Editar" do
                endereço) devolvia este DIV, e o clique de verdade só
                acontecia numa SEGUNDA tentativa, depois que o fundo já tinha
                sumido. `pointer-events-none` deixa o toque atravessar direto
                para o elemento de baixo; quem fecha o painel agora é o
                listener de `pointerdown` em captura (mais abaixo, no mesmo
                container do formulário) — mesmo toque fecha o painel E
                aciona o elemento por baixo, sem preventDefault nem
                stopPropagation. Começa ONDE O HEADER TERMINA (`top`, não
                `inset-0`) pelo mesmo motivo de sempre: nunca cobrir
                visualmente o gatilho "ver mais"/"ver menos" que mora DENTRO
                do header. */}
            <AnimatePresence>
              {painelDeResumoAberto && (
                <motion.div
                  key="checkout-summary-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className={cn(
                    "pointer-events-none fixed inset-x-0 bottom-0 z-[105] bg-black/40",
                    "lg:hidden",
                  )}
                  style={{
                    top: "calc(var(--safe-area-top) + var(--header-height))",
                  }}
                  aria-hidden="true"
                />
              )}
            </AnimatePresence>

            {/* Painel do resumo — ancorado logo abaixo da barra superior,
                por cima do formulário (não empurra a página). Centralização
                por FLEXBOX (`justify-center`), não por
                `transform: translateX(-50%)`: essa combinação já quebrou
                duas vezes neste arquivo, porque o framer-motion escreve
                `transform` inline no elemento que anima e isso SOBRESCREVE
                qualquer `-translate-x-1/2` do Tailwind no MESMO elemento.
                Aqui a animação só mexe em `y` (nunca `x`), e a centralização
                horizontal fica inteira a cargo do flex do container de
                fora — sem transform nenhum disputando o mesmo eixo. */}
            <div
              data-checkout-resumo=""
              className={cn(
                "pointer-events-none fixed inset-x-0 z-[106] flex justify-center px-3.5",
                "lg:static lg:flex lg:min-h-32 lg:flex-1 lg:flex-col lg:overflow-hidden lg:px-0",
              )}
              style={{
                top: "calc(var(--safe-area-top) + var(--header-height))",
              }}
            >
              <AnimatePresence>
                {(telaDeComputador || isSummaryPanelOpen) && (
                  <motion.div
                    key="checkout-summary-panel"
                    initial={{ y: -12, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -12, opacity: 0 }}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    ref={summaryPanelRef}
                    // `role="dialog"` SEM `aria-modal`, de propósito (mesmo
                    // motivo de sempre: o fundo não cobre nem o header nem a
                    // barra de baixo, que seguem clicáveis por toque).
                    role={telaDeComputador ? "region" : "dialog"}
                    aria-label="Resumo do pedido"
                    tabIndex={-1}
                    // 50vh (herdado da versão anterior, ancorada embaixo): o
                    // bloco de totais é sticky no fundo do painel (SEMPRE
                    // visível — com carrinho grande ele não rola mais para
                    // fora).
                    className={cn(
                      "pointer-events-auto mt-2 max-h-[50vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-100 bg-white px-4 pt-3 shadow-[0_10px_30px_rgba(0,0,0,0.12)] outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/50",
                      "lg:mt-0 lg:flex lg:min-h-0 lg:max-h-none lg:max-w-none lg:flex-1 lg:flex-col lg:overflow-hidden lg:rounded-none lg:border-0 lg:bg-transparent lg:p-6 lg:pb-0 lg:shadow-none",
                    )}
                  >
                    <div className="mb-3 flex items-center justify-between lg:shrink-0">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                        Resumo do Pedido
                      </span>
                      <button
                        type="button"
                        // Mesmo motivo do fundo: consumir a entrada do
                        // histórico via `history.back()`, não fechar
                        // direto pelo estado.
                        onClick={fecharPainelDeResumoPeloUsuario}
                        aria-label="Fechar resumo do pedido"
                        // `after:-inset-2` amplia a área de toque para
                        // 44px (28px do ícone + 16px) sem mudar o visual
                        // discreto do chevron.
                        className={cn(
                          "relative flex size-7 items-center justify-center rounded-full text-zinc-400 transition-colors after:absolute after:-inset-2 after:content-[''] hover:bg-zinc-50 hover:text-zinc-600",
                          "lg:hidden",
                        )}
                      >
                        <ChevronUp className="size-4" />
                      </button>
                    </div>

                    {/* Sem botão de editar e sem link para o carrinho —
                        voltar ao carrinho apaga o endereço já digitado
                        (ver AGENTS.md/comentários do checkout), e este
                        painel existe justamente para conferir sem sair
                        da tela. */}
                    <ul
                      className={cn(
                        "space-y-3",
                        "lg:min-h-0 lg:flex-1 lg:space-y-4 lg:overflow-y-auto",
                      )}
                    >
                      {cart.map((item) => {
                        // Mesma fórmula de CartContext.tsx (cartTotal) —
                        // não uma conta nova. Laudo 31/08 (menor E): a
                        // regra única mora em preco-vendido.ts — `||`
                        // cobrava o preço cheio de variação com override
                        // ZERO.
                        const precoUnitario = precoVendido(
                          item.product,
                          item.product.variants?.find(
                            (v) => v.id === item.variantId,
                          ),
                        );

                        // A foto da cor escolhida (quando tem), senão a do
                        // produto — a mesma regra do carrinho.
                        const fotoDaLinha = fotoDoItemDoCarrinho(item);
                        const capa = capaDeReservaDoItem(item, fotoDaLinha);
                        // Mesmas classes da foto da linha (que continua com o
                        // literal no JSX, para o teste da assinatura do celular).
                        const classeDaCapa =
                          "size-12 shrink-0 rounded-xl border border-zinc-100 bg-zinc-50 object-cover";

                        return (
                          <li
                            key={`${item.product.id}-${chaveDaLinha(item)}`}
                            className="flex items-center gap-3"
                          >
                            <ImagemComFallback
                              src={miniaturaDoResumo(fotoDaLinha, 144)}
                              original={fotoDaLinha}
                              alt=""
                              className="size-12 shrink-0 rounded-xl border border-zinc-100 bg-zinc-50 object-cover"
                              fallback={
                                capa ? (
                                  <ImagemComFallback
                                    src={miniaturaDoResumo(capa, 144)}
                                    original={capa}
                                    alt=""
                                    className={classeDaCapa}
                                  />
                                ) : undefined
                              }
                            />
                            <div className="min-w-0 flex-1">
                              <p className="line-clamp-2 break-words text-sm font-medium text-zinc-800">
                                {item.product.name}
                              </p>
                              {item.variantNames && (
                                <p className="break-words text-[11px] text-zinc-600">
                                  {item.variantNames}
                                </p>
                              )}
                            </div>
                            <span className="shrink-0 text-xs font-semibold text-zinc-600">
                              {item.quantity} × {reais(precoUnitario)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    {appliedCoupon && (
                      <p className="hidden lg:mt-4 lg:block lg:shrink-0 lg:break-words lg:border-t lg:border-zinc-100 lg:pt-4 lg:text-xs lg:text-zinc-600">
                        Cupom: {appliedCoupon.code}
                      </p>
                    )}

                    {/* Sticky no fundo do painel (ponto de revisão de
                        02/09/2026): com carrinho grande a lista rola
                        DEBAIXO deste bloco e o Total nunca mais sai da
                        tela. O `-mx-4 px-4` estende o fundo branco por
                        toda a largura do painel (que agora só tem `px-4
                        pt-3`), para nada aparecer na fresta do padding. */}
                    <div
                      className={cn(
                        "sticky bottom-0 -mx-4 mt-3 space-y-1.5 border-t border-zinc-100 bg-white px-4 py-3 text-xs",
                        "lg:hidden",
                      )}
                    >
                      <div className="flex items-center justify-between text-zinc-500">
                        <span>Subtotal</span>
                        <span>{reais(subtotal)}</span>
                      </div>
                      <div className="flex items-center justify-between text-zinc-500">
                        <span>Entrega</span>
                        <span>
                          {/* 🔴 Sem cotação válida para o endereço atual
                              (`semFreteSelecionado`): "a calcular", NUNCA
                              um valor antigo do carrinho — mesma família da
                              peça reprovada do lote C (frete cotado para A
                              não vale para B). Isto é só exibição; a
                              cotação/recotação em si não muda aqui. */}
                          {semFreteSelecionado ? (
                            "a calcular"
                          ) : shipping > 0 && economiaDoFrete > 0 ? (
                            // T3 (23/09): opção NACIONAL com desconto da loja
                            // mas NÃO grátis (`precoCheio > price`, e o preço
                            // final continua positivo) — mesmo padrão visual
                            // do card do ShippingCalculator: cheio riscado
                            // (= shipping + economiaDoFrete, a fonte é a
                            // PRÓPRIA opção, nunca recalculada aqui) + final.
                            <>
                              <span className="mr-1 text-zinc-500 line-through">
                                <span className="sr-only">
                                  Frete original:{" "}
                                </span>
                                {reais(shipping + economiaDoFrete)}
                              </span>
                              <span className="sr-only">
                                Frete com desconto:{" "}
                              </span>
                              {reais(shipping)}
                            </>
                          ) : shipping > 0 ? (
                            reais(shipping)
                          ) : economiaDoFrete > 0 ? (
                            // Frete grátis COM economia conhecida (pedido do
                            // Gabriel, 12/09/2026): mostra o valor riscado
                            // para explicar a pílula da barra de baixo — o
                            // Total não muda (o frete grátis já entra como 0).
                            <>
                              <span className="mr-1 text-zinc-500 line-through">
                                {reais(economiaDoFrete)}
                              </span>
                              Grátis
                            </>
                          ) : ehRetirada ? (
                            "Retirada na loja"
                          ) : (
                            "Grátis"
                          )}
                        </span>
                      </div>
                      {discount > 0 && (
                        <div className="flex items-center justify-between text-red-700">
                          <span>Desconto</span>
                          <span>-{reais(discount)}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-1 text-sm font-black text-zinc-900">
                        <span>Total</span>
                        <span>
                          {/* Achado 1 do bloqueante: mesma regra da linha de
                              Entrega — sem cotação válida não existe total
                              fechado. */}
                          {totalExibido === null
                            ? "a calcular"
                            : reais(totalExibido)}
                        </span>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AnimatePresence>
              {isPresent && isReady && (telaDeComputador || !tecladoAberto) && (
                // POSICIONAMENTO NO DIV DE FORA, ANIMAÇÃO NO motion.div DE
                // DENTRO — é como o carrinho (CartFooterSummary) e os favoritos
                // (FavoritesView) fazem, e a separação não é estética: o
                // framer-motion escreve `transform: translateY(...)` inline no
                // elemento que anima, e isso SOBRESCREVE o `md:-translate-x-1/2`
                // do Tailwind. Com as duas coisas no mesmo elemento (como estava
                // aqui), a centralização de md morria em silêncio: medido em
                // 17/08/2026 numa janela de 1280px, a barra ficava em 640–1088px
                // em vez de 416–864px — meia tela à direita do formulário.
                //
                // `bottom-docked-navigation` cola a barra na navegação inferior,
                // como o carrinho, o produto e os favoritos já faziam. Esta barra
                // usava uma `bottom-safe-navigation` — a mesma conta mais 12px —
                // e era o único uso dela no app: aqueles 12px não eram respiro,
                // eram uma fresta por onde o formulário rolando aparecia entre as
                // duas barras (medido no mesmo dia: barra terminando em 736px,
                // navegação começando em 747px, com um campo cinza à mostra no
                // meio). A classe foi removida de `src/index.css` junto com este
                // uso, para ninguém reabrir a fresta escolhendo o nome que soa
                // mais seguro.
                <div
                  // No PC, lg:static e lg:pb-8 dispensam a reserva; manter a
                  // medição preserva o celular (só sobra scroll-padding no PC).
                  ref={medirRodapeCliente}
                  className={cn(
                    "bottom-docked-navigation fixed inset-x-0 z-[110] md:left-1/2 md:right-auto md:w-full md:max-w-md md:-translate-x-1/2",
                    "lg:static lg:w-full lg:max-w-none lg:shrink-0 lg:translate-x-0",
                  )}
                >
                  {/* O PAINEL DE RESUMO SAIU DAQUI (D1 refinado, 12/09/2026):
                      ele subia ACIMA desta barra; agora mora num container
                      próprio, ancorado logo abaixo da barra SUPERIOR (ver o
                      bloco `checkout-summary-panel` mais acima, antes deste
                      `AnimatePresence`). Este container hospeda só a barra
                      do total. */}
                  <motion.div
                    initial={{ y: "100%", opacity: 0.5 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: "100%", opacity: 0 }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                    data-checkout-barra-inferior=""
                    className={cn(
                      "w-full rounded-t-2xl border-t border-zinc-100 bg-white/95 p-3 px-4 shadow-[0_-10px_30px_rgba(0,0,0,0.08)] backdrop-blur-xl md:rounded-b-none md:rounded-t-2xl md:border-x md:border-b-0 md:border-t md:border-zinc-200/60",
                      "lg:rounded-none lg:border-0 lg:bg-transparent lg:p-6 lg:shadow-none lg:backdrop-blur-none",
                      "lg:[&_.checkout-values]:grid-cols-1 lg:[&_.checkout-values]:gap-4 lg:[&_.checkout-values>div:last-child]:flex lg:[&_.checkout-values>div:last-child]:items-center lg:[&_.checkout-values>div:last-child]:justify-between lg:[&_.checkout-values>div:last-child]:border-l-0 lg:[&_.checkout-values>div:last-child]:border-t lg:[&_.checkout-values>div:last-child]:pl-0 lg:[&_.checkout-values>div:last-child]:pt-4",
                    )}
                  >
                    {/* `max-w-md` (não `max-w-screen-md`) para o total e o botão
                        ficarem na mesma coluna dos cards do formulário. */}
                    <div className="checkout-barra mx-auto flex max-w-md flex-col gap-3">
                      {/* Anuncia o envio e o motivo do frete SEM interromper
                          (`status`, nunca `alert`) e SEM ocupar lugar
                          (`sr-only` fica fora do fluxo). A região existe
                          sempre, com o mesmo formato; só o texto entra e sai. */}
                      <span role="status" className="sr-only">
                        {isSubmitting
                          ? "Enviando pedido…"
                          : avisoDoFreteParaLeitorDeTela}
                      </span>
                      {/* O total, para o leitor de tela (`totalAnunciado`):
                          região à parte, DEPOIS da de cima — fala só quando o
                          valor fechado muda. */}
                      <span
                        role="status"
                        aria-atomic="true"
                        className="sr-only"
                      >
                        {totalAnunciado}
                      </span>
                      <div
                        role="group"
                        aria-label="Valores do pedido"
                        // Recebe o foco quando o envio é recusado por algo que
                        // muda o total ("confira o total e finalize").
                        id="checkout-valores-do-pedido"
                        tabIndex={-1}
                        className="checkout-values outline-none"
                      >
                        <div>
                          <div>
                            <span>Subtotal</span>
                            <span>{reais(subtotal)}</span>
                          </div>
                          <div className="checkout-delivery">
                            <span>Entrega</span>
                            <span>
                              {lojaConfigurandoOFrete ? (
                                "indisponível"
                              ) : barraCalculandoOFrete ? (
                                // Espera, não erro: cinza neutro. TEXTO PURO, de
                                // propósito: sem ícone, sem `inline-flex` e sem
                                // reticências. Medido em navegador (22/10/2026),
                                // "Calculando…" com ícone quebrava esta linha
                                // abaixo de 360px (a barra pulava 14px) e o
                                // `inline-flex` a deixava em 18px com cupom. A
                                // faixa pulsando no Total já diz que carrega.
                                <span className="text-zinc-500">
                                  Calculando
                                </span>
                              ) : freteComMotivoNaSecao ? (
                                "ver acima"
                              ) : semFreteSelecionado ? (
                                "a calcular"
                              ) : (
                                <>
                                  {economiaDoFrete > 0 && (
                                    <>
                                      <span className="sr-only">de </span>
                                      <span className="mr-1 text-zinc-500 line-through">
                                        {reais(shipping + economiaDoFrete)}
                                      </span>
                                      <span className="sr-only">por </span>
                                    </>
                                  )}
                                  {shipping > 0
                                    ? reais(shipping)
                                    : ehRetirada
                                      ? "Retirada na loja"
                                      : "Grátis"}
                                </>
                              )}
                            </span>
                          </div>
                          {discount > 0 && (
                            <div>
                              <span>Desconto</span>
                              <span
                                className="text-emerald-700"
                                aria-label={`Desconto de ${reais(discount)}`}
                              >
                                -{reais(discount)}
                              </span>
                            </div>
                          )}
                        </div>
                        <div>
                          <p>Total</p>
                          <p>
                            {barraCalculandoOFrete ? (
                              // Faixa cinza com a altura da linha do número
                              // (text-2xl = 2rem = h-8): o Total não muda de
                              // altura quando o frete fica pronto.
                              <span
                                data-testid="checkout-total-calculando"
                                aria-hidden="true"
                                className="block h-8 w-24 animate-pulse rounded-md bg-zinc-200"
                              />
                            ) : totalExibido === null ? (
                              "a calcular"
                            ) : (
                              reais(totalExibido)
                            )}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        ref={botaoFinalizarRef}
                        onClick={() => finalizarPedido()}
                        disabled={botaoFinalizarDesabilitado}
                        aria-label="Finalizar pedido"
                        aria-busy={isSubmitting || undefined}
                        className={cn(
                          "checkout-finalizar w-full",
                          "lg:rounded-full",
                        )}
                      >
                        {isSubmitting ? (
                          // Rede lenta: o envio pode levar até ~1 minuto (as
                          // etapas rodam em série, cada uma com o seu prazo).
                          // Só um círculo girando parecia travado. O rótulo
                          // do botão segue "Finalizar pedido" (o leitor de
                          // tela já ouve "Enviando pedido…" na região de
                          // status) e a altura mínima não muda: duas linhas
                          // pequenas cabem sem a barra pular.
                          <>
                            <div
                              aria-hidden="true"
                              className="size-4 shrink-0 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-600"
                            />
                            <span className="flex min-w-0 flex-col items-start text-left leading-tight text-zinc-600">
                              <span className="text-sm">
                                Enviando seu pedido…
                              </span>
                              <span className="text-[11px] font-medium">
                                Pode levar até 1 minuto
                              </span>
                            </span>
                          </>
                        ) : (
                          <>
                            <span>Finalizar Pedido</span>
                            <ArrowLeft className="size-4 rotate-180" />
                          </>
                        )}
                      </button>
                    </div>
                    {buscandoEnderecoDaEntrega && (
                      <p aria-hidden="true" className="text-center text-[11px]">
                        {fraseDaBuscaDoCep}
                      </p>
                    )}
                    {lojaSePreparando && (
                      <p
                        role="status"
                        data-testid="checkout-barra-loja-se-preparando"
                        className="mx-auto mt-1.5 flex max-w-md items-start gap-1.5 text-[11px] font-bold text-amber-800"
                      >
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                        {FRASE_LOJA_SE_PREPARANDO_PARA_PEDIDOS}
                      </p>
                    )}
                    {/* Com destino, independe do estado do frete (22/10/2026):
                        antes sumia durante a cotação e aparecia depois — mais
                        um salto da barra. SEM destino continua escondida, como
                        na base (1.5.50, commit 38c52de4): o card do alto já pede
                        o endereço, e repetir em vermelho aqui engordava a barra. */}
                    {!semDestinoDeEntrega &&
                      !isOffline &&
                      !pagamentoIncompativel &&
                      !isSubmitting &&
                      !lojaSePreparando &&
                      pendenciaDeIdentificacao && (
                        <button
                          type="button"
                          data-testid="checkout-pendencia-identificacao"
                          onClick={() => {
                            // Tocar na pendência É tentar continuar: o botão
                            // Finalizar apagado não recebe toque, e este aviso
                            // é o caminho que a pessoa tem para isso.
                            mostrarTodosOsErros();
                            flushSync(() => setIdentificacaoAbertaManual(true));
                            const campoPendente = faltaNome
                              ? "checkout-name"
                              : faltaWhatsapp
                                ? "checkout-tel"
                                : faltaCpf
                                  ? "checkout-cpf"
                                  : faltaEnderecoDaConta
                                    ? enderecosNaoCarregaram
                                      ? null
                                      : "checkout-novo-endereco"
                                    : !user
                                      ? idDoPrimeiroCampoDeEnderecoQueFalta()
                                      : resumoSoComCep &&
                                          !enderecoConvidadoCompleto
                                        ? "checkout-cep-conta"
                                        : null;
                            if (campoPendente)
                              document.getElementById(campoPendente)?.focus();
                            else
                              document
                                .getElementById("cabecalho-dados-e-entrega")
                                ?.scrollIntoView?.({
                                  behavior: "smooth",
                                  block: "start",
                                });
                          }}
                          className="mx-auto mt-1.5 flex min-h-11 max-w-md items-center gap-1.5 py-2 text-left text-[11px] font-bold text-red-600 underline underline-offset-2"
                        >
                          <AlertCircle className="size-3.5 shrink-0" />
                          {pendenciaDeIdentificacao}
                        </button>
                      )}
                    {avisoDeFreteSoParaLeitorDeTela && (
                      // Sem endereço de entrega o botão fica apagado e o
                      // texto só existe para o leitor de tela (o card do alto
                      // já pede o endereço; nada visível aqui). Laudo de
                      // acessibilidade 03/09, achado 9: este aviso RECUSA o
                      // pagamento — role="alert" fala na hora, padrão da casa
                      // (SaidaDaRecusa.tsx:82).
                      // Os outros motivos de frete NÃO moram mais na barra
                      // (22/10/2026): a espera é o `status` e a linha Entrega
                      // lá em cima; "escolha uma opção" e "loja configurando"
                      // moram na seção de entrega.
                      <p role="alert" className="sr-only">
                        Informe o endereço de entrega para calcular o frete
                      </p>
                    )}
                    {!semFreteSelecionado && totalZero.travaPor && (
                      // COMPRA QUE FECHA EM R$ 0,00 (dono, 14/10/2026): o
                      // total é zero e o pedido não fecha — transportadora
                      // exige antecipado, ou a loja só recebe pelo app, e o
                      // app não cobra pedido sem valor. Botão apagado SEM
                      // saída faz a pessoa desistir: a frase diz o que fazer,
                      // e os botões levam até lá.
                      <div
                        role="alert"
                        data-testid="checkout-total-zero-trava"
                        className="mx-auto mt-1.5 max-w-md space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5"
                      >
                        <p className="flex items-start gap-1.5 text-[11px] font-bold text-amber-700">
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          {saidaDoTotalZero({
                            travaPor: totalZero.travaPor,
                            temCupom: !!appliedCoupon,
                          })}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {totalZero.travaPor === "transportadora" && (
                            <button
                              type="button"
                              onClick={() => {
                                haptic.light();
                                onNavigate("cart");
                              }}
                              className="flex min-h-[44px] items-center rounded-lg border border-primary/40 bg-primary/10 px-4 text-[11px] font-black uppercase tracking-widest text-zinc-900 transition-colors hover:bg-primary/20"
                            >
                              Escolher outro frete
                            </button>
                          )}
                          {appliedCoupon && (
                            <button
                              type="button"
                              onClick={() => {
                                haptic.light();
                                handleRemoveCoupon();
                              }}
                              className="flex min-h-[44px] items-center rounded-lg border border-primary/40 bg-primary/10 px-4 text-[11px] font-black uppercase tracking-widest text-zinc-900 transition-colors hover:bg-primary/20"
                            >
                              Tirar o cupom
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {!semFreteSelecionado &&
                      !totalZero.zerado &&
                      pagamentoIncompativel &&
                      paymentMethod === "online" &&
                      ehEntregaLocal && (
                        // O quarto motivo visível de botão apagado
                        // (regra do dono, 21/09/2026): "online" ficou
                        // selecionado e a loja derrubou a flag no meio da
                        // sessão — estado STALE que a guarda
                        // `pagamentoIncompativelComFrete` tranca. Sem esta
                        // linha, entrega local + stale era botão cinza sem
                        // explicação nenhuma (o aviso do grupo de pagamento
                        // só existe para transportadora). Mesmo padrão dos
                        // avisos acima: role="alert" fala na hora.
                        <p
                          role="alert"
                          className="mx-auto mt-1.5 flex max-w-md items-start gap-1.5 text-[11px] font-bold uppercase text-red-700"
                        >
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          Pagamento pelo app indisponível — escolha um meio de
                          pagamento na {ehRetirada ? "retirada" : "entrega"}
                        </p>
                      )}
                    {!semFreteSelecionado &&
                      !isOffline &&
                      !pagamentoIncompativel &&
                      !totalZero.zerado &&
                      formaDePagamentoDesligada &&
                      // 🔴 CORRIGIDO na revisão Opus do commit 085282c3
                      // (anotação 2): sem esta guarda, um convidado numa
                      // loja só-pelo-app (nenhuma forma na entrega) via
                      // ESTE aviso ("escolha outra na lista acima") AO
                      // MESMO TEMPO do aviso de login — mas não existe
                      // lista nenhuma para escolher (o grupo "Na
                      // entrega/retirada" some inteiro nesse estado, ver
                      // `opcoesNaEntrega.length === 0` abaixo), e os dois
                      // avisos mandavam a pessoa em direções opostas.
                      !(opcoesNaEntrega.length === 0 && !user) &&
                      // Loja se preparando: não há lista nenhuma — a frase
                      // do grupo de pagamento já diz o motivo (lote 746).
                      !lojaSePreparando && (
                        // FORMAS DE PAGAMENTO POR LOJA (25/09/2026): o
                        // efeito de fallback (mais acima) já resolve o
                        // caminho feliz sozinho — este aviso só aparece na
                        // corrida residual (a loja desligou a forma ENTRE a
                        // tela filtrar e o clique chegar) ou quando não
                        // sobra para onde cair (mesmo espírito dos avisos
                        // acima: botão apagado sem explicação faz a pessoa
                        // desistir sem saber por quê).
                        <p
                          role="alert"
                          className="mx-auto mt-1.5 flex max-w-md items-start gap-1.5 text-[11px] font-bold uppercase text-red-700"
                        >
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          Esta forma de pagamento não está disponível — escolha
                          outra na lista acima
                        </p>
                      )}
                    {!semFreteSelecionado && isOffline && (
                      // Mesmo padrão do aviso de frete acima: botão apagado
                      // sem explicação faz a pessoa achar que travou de
                      // verdade, em vez de só estar esperando a rede voltar.
                      // Achado offline (15/09/2026): cliente no metrô perde
                      // a conexão e via só um botão cinza, sem nenhuma pista
                      // de que o motivo era a própria rede — e não o pedido.
                      // `!semFreteSelecionado` evita empilhar dois avisos de
                      // motivos diferentes ao mesmo tempo; o de frete já é
                      // acionável primeiro (escolher frete não depende de
                      // rede) e o texto seria confuso lado a lado.
                      <p
                        role="alert"
                        className="mx-auto mt-1.5 flex max-w-md items-start gap-1.5 text-[11px] font-bold uppercase text-red-700"
                      >
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                        Sem conexão — aguarde a internet voltar para continuar.
                      </p>
                    )}
                    {!isOffline && !isSubmitting && !lojaSePreparando && (
                      <AvisoDeCupomNaBarra
                        bloqueadoPorCupom={
                          Boolean(aplicandoCupom) || cupomEmConferencia
                        }
                        conferenciaFalhou={conferenciaDoCupomFalhou}
                        cupomRemovido={cupomRemovidoAuto}
                        onIrParaCupons={rolarParaCupons}
                        onVoltarAoCarrinho={() => {
                          haptic.light();
                          onNavigate("cart");
                        }}
                      />
                    )}
                    {mostrarAvisoDeConta && (
                      // Motivo visível da regra do convidado (decisão do
                      // Gabriel, 30/08/2026): entrega para fora da cidade é
                      // só com conta — sem cadastro não há como acompanhar
                      // o pedido. Botão apagado SEM este aviso virava
                      // desistência silenciosa.
                      //
                      // Compactado (02/09/2026): bloco mais enxuto (p-2.5,
                      // gaps menores) com a AÇÃO como botão de 44px — em
                      // telas estreitas como 375px o flex-wrap empilha o
                      // botão na linha de baixo (~265px de título + ~200px
                      // de botão não cabem nos ~343px úteis); em telas
                      // largas título e botão dividem a primeira linha.
                      // O bloco encolhe de ~137px para ~120px de altura e
                      // cresce menos para cima sobre o formulário.
                      <div className="mx-auto mt-1.5 flex max-w-md flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
                        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-amber-800">
                          <AlertCircle className="size-3.5 shrink-0" />
                          Entrega fora da cidade é só com conta
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            haptic.light();
                            onNavigate("auth");
                          }}
                          className="flex min-h-[44px] items-center rounded-lg border border-primary/40 bg-primary/10 px-4 text-[11px] font-black uppercase tracking-widest text-zinc-900 transition-colors hover:bg-primary/20"
                        >
                          Entrar ou criar conta
                        </button>
                        <p className="w-full text-center text-[11px] leading-snug text-zinc-500">
                          Crie sua conta para receber em outro CEP — assim você
                          também acompanha seu pedido por aqui.
                        </p>
                      </div>
                    )}
                    {carrinhoComLinhasDemais && (
                      // Botão apagado SEM motivo vira desistência silenciosa: a
                      // frase conta as linhas e diz o que fazer, e a remoção é
                      // no carrinho (o checkout não tira itens), por isso a porta.
                      <div className="mx-auto mt-1.5 flex max-w-md flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
                        <p
                          role="alert"
                          className="flex items-start gap-1.5 text-xs font-semibold leading-snug text-amber-800"
                        >
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          {avisoDeLinhasDemais(cart.length)}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            haptic.light();
                            onNavigate("cart");
                          }}
                          className="flex min-h-11 items-center rounded-lg border border-solid border-primary/40 bg-primary/10 px-4 text-[11px] font-black uppercase tracking-widest text-zinc-900 transition-colors hover:bg-primary/20"
                        >
                          Voltar ao carrinho
                        </button>
                      </div>
                    )}
                    {convidadoComUnidadesDemais &&
                      !convidadoForaDaCidade &&
                      opcoesNaEntrega.length > 0 && (
                        // Mesma porta do aviso acima (a conta resolve os dois);
                        // um só bloco quando os dois valem. Loja só-app (nenhuma forma
                        // na entrega) já tem o aviso "entre na sua conta": este diria
                        // que com 10 passaria, e ali não passa.
                        <div className="mx-auto mt-1.5 flex max-w-md flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
                          <p
                            role="alert"
                            className="flex items-start gap-1.5 text-xs font-semibold leading-snug text-amber-800"
                          >
                            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                            {FRASE_TETO_DE_UNIDADES_DO_VISITANTE}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              haptic.light();
                              onNavigate("auth");
                            }}
                            className="flex min-h-11 items-center rounded-lg border border-solid border-primary/40 bg-primary/10 px-4 text-[11px] font-black uppercase tracking-widest text-zinc-900 transition-colors hover:bg-primary/20"
                          >
                            Entrar ou criar conta
                          </button>
                        </div>
                      )}
                    {aguardandoConferenciaDaRecusa && (
                      // A única porta de saída daqui era o "X" de 16px no
                      // painel abaixo (aria-label "Fechar o aviso"), sem
                      // nenhum texto ligando "fechar o aviso" a "o botão
                      // volta". O painel já explica O PROBLEMA (a frase do
                      // banco); esta linha explica só COMO DESTRAVAR o
                      // botão — mesmo espírito do aviso de frete acima.
                      //
                      // `conferir_antes` reúne DOIS casos (recusaDoPedido.ts:
                      // 141-169), não um: erro sem código reconhecível, onde
                      // a resposta pode não ter chegado e ninguém sabe se o
                      // pedido existe; e um P0001 cujo texto nenhuma regra
                      // prevista casa, onde a resposta CHEGOU e o
                      // `RAISE EXCEPTION` garante que o pedido não nasceu —
                      // a trava aí é conservadora de propósito, não por
                      // falta de prova. Nos dois, a frase não manda
                      // "conferir sua lista de pedidos": quem compra sem
                      // conta não tem, aqui, nem o id do pedido nem o
                      // comprovante que o "Ver meus pedidos" exige
                      // (OrderSearch.tsx:80-85) — mandar conferir algo
                      // impossível só empurrava para "então fecha e tenta de
                      // novo", que é o pedido em dobro que esta trava existe
                      // para evitar. Por isso a frase não afirma nenhum
                      // estado de tela: só instrui a saída, para quem já tem
                      // certeza.
                      <p
                        data-testid="aviso-como-destravar-finalizar"
                        className="mx-auto mt-1.5 flex max-w-md items-start gap-1.5 text-[11px] font-bold uppercase text-red-700"
                      >
                        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                        {recusaDoUltimoClique?.acao === "reenviar_mesma_compra"
                          ? "Use “Tentar de novo” abaixo. Só feche o aviso se tiver certeza de que o pedido não foi criado"
                          : "Só feche o aviso abaixo se tiver certeza de que o pedido não foi criado"}
                      </p>
                    )}
                    {recusaDoUltimoClique && (
                      // Fica ao lado do botão que acabou de falhar, de
                      // propósito: é onde a pessoa está olhando no instante da
                      // recusa. O toast avisa; este painel é o que dá a saída.
                      // `tabIndex={-1}`: recebe o foco quando o envio é recusado
                      // (`levarFocoAoProblema`), sem entrar na ordem do Tab.
                      <div
                        id="checkout-saida-da-recusa"
                        tabIndex={-1}
                        className="mx-auto max-w-md outline-none"
                      >
                        <SaidaDaRecusa
                          recusa={recusaDoUltimoClique}
                          // Só esta recusa é anterior ao envio: o novo clique
                          // pode repetir o fluxo inteiro, incluindo a releitura.
                          onAgir={
                            recusaDoUltimoClique ===
                            RECUSA_ENDERECO_NAO_CONFIRMADO
                              ? () => {
                                  if (!botaoFinalizarDesabilitado)
                                    finalizarPedido();
                                }
                              : agirNaRecusa
                          }
                          onFechar={() => {
                            if (
                              recusaDoUltimoClique !==
                              RECUSA_ENDERECO_NAO_CONFIRMADO
                            ) {
                              pedidoCongeladoRef.current = null;
                              limparPedidoSemResposta();
                            }
                            setRecusaDoUltimoClique(null);
                          }}
                          onFalarComALoja={
                            lojaTemWhatsappNoCheckout
                              ? recusaDoUltimoClique.acao ===
                                "reenviar_mesma_compra"
                                ? falarComALojaSemConfirmacao
                                : recusaDoUltimoClique.acao ===
                                    "aguardar_a_loja"
                                  ? falarComALojaSobrePausa
                                  : undefined
                              : undefined
                          }
                        />
                      </div>
                    )}
                  </motion.div>
                </div>
              )}
            </AnimatePresence>
          </>,
          telaDeComputador ? colunaDoResumo! : document.body,
        )}
    </div>
  );
}

// Sub-components to reduce cognitive complexity

/**
 * O rótulo que o app já tem para a forma de pagamento ("Dinheiro", "Cartão na
 * entrega"…), com uma só troca: na retirada a palavra "entrega" some do texto.
 */
function rotuloDaFormaNaTelaDeSucesso(
  paymentMethod: string,
  ehRetirada: boolean,
): string {
  const rotulo = rotuloDaFormaDoPedido({ paymentMethod });
  return ehRetirada ? rotulo.replace(" na entrega", " na retirada") : rotulo;
}

// O RECIBO (12/11/2026): as telas que dizem "o pedido está feito" ("Pedido
// recebido!", "Pagamento Confirmado!") deixam na aba SÓ o id do pedido, para o
// F5 não cair em "Seu carrinho está vazio" (ver recibo-do-checkout.ts). A conta
// é a do instante em que a tela abriu: um ref, não a conta de agora — se o
// logout apagar o recibo e esta tela redesenhar sem usuário, o efeito (que só
// roda de novo se o PEDIDO mudar) nunca regrava o recibo como visitante.
// A tela de pagamento FORA DO PRAZO não usa isto: o pedido pode ser cancelado.
function useGuardarReciboDoPedido(orderId: string) {
  const { user } = useAuth();
  const contaNaAbertura = useRef(user?.id ?? null);
  useEffect(() => {
    guardarReciboDoCheckout(contaNaAbertura.current, orderId);
  }, [orderId]);
}

// CheckoutView-3301 (16/09/2026): "Ver Meus Pedidos" leva ao OrderSearch,
// que EXIGE e-mail válido (OrderSearch.tsx:63-66) para mandar o OTP — mas
// o formulário de convidado nunca coletou e-mail, e `customer_data.email`
// nasce vazio. O botão nunca poderia achar o pedido do convidado; era um
// beco com cara de recurso. A correção de fundo (pedir e-mail e gravá-lo
// em customer_data.email) exige mudar o payload de useOrders.createOrder
// para create_marketplace_order_v23/v24 — nenhuma das duas RPCs aceita
// `p_customer_email` hoje (conferido em 20261081000000, a versão mais
// recente das duas), e useOrders.ts é arquivo de outra frente nesta
// árvore agora. Enquanto isso não existe, quem não tem conta ganha o
// mesmo mecanismo já usado em PagamentoForaDoPrazoView (linha ~3508
// abaixo): WhatsApp da loja com o número do pedido na mensagem — nunca um
// botão que promete um recurso que não funciona para ele.
// Lote 579 (28/11/2026): a tela de sucesso da visitante passou a convidar,
// uma vez, a deixar o e-mail DEPOIS da compra (`ConviteDoComprovante`, RPC
// informar_email_da_visitante): com ele gravado, o comprovante sai e o
// "Rastrear sem Conta" acha o pedido. O WhatsApp continua como saída.
// Mesmo mecanismo de contato já usado em PagamentoForaDoPrazoView (WhatsApp da
// loja com o número do pedido na mensagem), compartilhado pela tela de sucesso
// e pela tela do recibo.
function AcompanharPedidoSemConta({
  orderId,
  classeDoBotao,
  aviso,
}: Readonly<{ orderId: string; classeDoBotao: string; aviso?: string }>) {
  const { config } = useStore();
  const lojaTemWhatsappAgora = lojaTemWhatsapp(config.whatsappNumber);

  const handleFalarComALoja = () => {
    if (!lojaTemWhatsappAgora) return;
    let numeroLimpo = limparTelefoneBrasileiro(config.whatsappNumber);
    if (numeroLimpo.length === 11 || numeroLimpo.length === 10) {
      numeroLimpo = `55${numeroLimpo}`;
    }
    const mensagem = `Olá! Quero acompanhar o meu pedido #${numeroDoPedido(orderId)}.`;
    const url = `https://wa.me/${numeroLimpo}?text=${encodeURIComponent(mensagem)}`;
    // Achado 2, rodada 5 (addendum): sem "noopener", a aba nova do wa.me
    // ganha `window.opener` apontando para esta tela — o destino (nem
    // sempre sob nosso controle: é o wa.me/WhatsApp Web) poderia navegar
    // esta aba por baixo (reverse tabnabbing). "noreferrer" some com o
    // cabeçalho Referer para o wa.me. Só os 3 pontos deste arquivo (achado
    // do revisor); outros `globalThis.open` de WhatsApp no app (grep
    // "globalThis.open" fora daqui) ficam de fora do escopo desta rodada.
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <>
      {(aviso || !lojaTemWhatsappAgora) && (
        <p className="text-xs leading-relaxed text-zinc-500">
          {lojaTemWhatsappAgora
            ? aviso
            : "Guarde o número do pedido acima — é por ele que a loja localiza o seu pedido."}
        </p>
      )}
      {lojaTemWhatsappAgora && (
        <BotaoWhatsapp onClick={handleFalarComALoja} className={classeDoBotao}>
          Acompanhar pelo WhatsApp
        </BotaoWhatsapp>
      )}
    </>
  );
}

// F5 depois do pedido (12/11/2026): o carrinho está vazio PORQUE o pedido foi
// feito. Diz "recebido" — nunca "pago": vale para qualquer forma de pagamento,
// e o recibo não sabe se o dinheiro entrou. Mora dentro do mesmo invólucro da
// tela de "carrinho vazio", de onde é chamada.
function PedidoJaFeitoNaTela({
  orderId,
  onNavigate,
}: Readonly<{
  orderId: string;
  onNavigate: (view: View, productId?: string) => void;
}>) {
  const { user } = useAuth();
  return (
    <>
      <h1 className="text-lg font-bold text-zinc-900">
        Seu pedido já foi feito
      </h1>
      <p className="text-sm text-zinc-600">
        {`Pedido #${numeroDoPedido(orderId)} recebido. Você não precisa comprar de novo.`}
      </p>
      {user ? (
        <Button
          onClick={() => onNavigate("orders")}
          className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
        >
          Ver meus pedidos
        </Button>
      ) : (
        <AcompanharPedidoSemConta
          orderId={orderId}
          classeDoBotao="w-full whitespace-normal"
        />
      )}
      <Button
        onClick={() => onNavigate("home")}
        variant="outline"
        className="w-full rounded-xl"
      >
        Voltar à vitrine
      </Button>
    </>
  );
}

function LinhaDePrevisaoDeEntrega({
  previsao,
}: Readonly<{ previsao?: string }>) {
  if (!previsao) return null;
  return (
    <>
      <br />
      {`Previsão de entrega: ${previsao}`}
    </>
  );
}

function AvisoDeValorFinal({
  antes,
  valor,
}: Readonly<{ antes: number | null; valor: number }>) {
  const valorFinal = formatCurrency(arredondarParaCentavos(valor));
  return (
    <p
      id="checkout-valor-final-do-pedido"
      className="text-sm font-medium text-zinc-900"
    >
      {antes === null
        ? `Valor final do pedido: ${valorFinal}`
        : `O valor mudou de ${formatCurrency(arredondarParaCentavos(antes))} para ${valorFinal}`}
    </p>
  );
}

interface SuccessViewProps {
  orderId: string;
  discount: number;
  /** O total gravado, quando a leitura do pedido está disponível. */
  valor: number;
  valorAnterior: number | null | undefined;
  /** Forma escolhida na entrega/retirada (`cash` | `pix` | `card`). */
  paymentMethod: string | null;
  ehRetirada: boolean;
  previsaoDeEntrega?: string;
  onNavigate: (view: View, productId?: string) => void;
}

function SuccessView({
  orderId,
  discount,
  valor,
  valorAnterior,
  paymentMethod,
  ehRetirada,
  previsaoDeEntrega,
  onNavigate,
}: Readonly<SuccessViewProps>) {
  // Quem não tem conta acompanha o pedido por `AcompanharPedidoSemConta`
  // (acima): o "Ver Meus Pedidos" não serve a ele (CheckoutView-3301).
  const { user } = useAuth();
  // O F5 depois do pedido diz "Seu pedido já foi feito" (recibo-do-checkout.ts).
  useGuardarReciboDoPedido(orderId);

  return (
    <div className="pb-customer flex min-h-full flex-col items-center justify-center bg-white px-6 text-center">
      <div className="group relative mb-12">
        <div className="absolute inset-0 scale-[2.5] rounded-2xl bg-emerald-100 opacity-30 blur-3xl transition-opacity duration-1000 group-hover:opacity-50" />
        <div className="relative flex size-32 items-center justify-center rounded-2xl border-4 border-white bg-emerald-50 shadow-2xl transition-transform duration-700 group-hover:scale-110">
          <Check className="size-14 text-emerald-500" />
        </div>
        <div className="absolute -right-4 -top-4 size-8 animate-pulse rounded-full bg-amber-400 blur-xl" />
        <div className="absolute -bottom-2 -left-2 size-6 animate-pulse rounded-full bg-primary/30 blur-lg delay-500" />
      </div>

      <TituloQueRecebeOFoco
        nivel={2}
        className="mb-4 text-4xl font-black leading-tight tracking-tighter text-zinc-900 duration-700 animate-in slide-in-from-bottom-4"
        aria-describedby={
          valorAnterior !== undefined
            ? "checkout-valor-final-do-pedido"
            : undefined
        }
      >
        Pedido recebido!
      </TituloQueRecebeOFoco>

      <div className="mb-12 space-y-4 duration-1000 animate-in fade-in slide-in-from-bottom-8">
        <p className="text-sm font-black uppercase tracking-[0.2em] text-zinc-600">
          Número do pedido:{" "}
          <span className="text-zinc-900">#{numeroDoPedido(orderId)}</span>
        </p>
        {valorAnterior !== undefined && (
          <AvisoDeValorFinal antes={valorAnterior} valor={valor} />
        )}
        {/* O total e a forma escolhida. Quando o pedido fechou em R$ 0,00 (cupom
            de 100%), o rótulo é o que o app já usa nas outras telas: "Sem valor
            a pagar" — nunca "Total a pagar: R$ 0,00". */}
        {pedidoSemValorAPagar({ total: valor }) ? (
          <p className="text-sm font-bold text-zinc-900">
            {ROTULO_SEM_VALOR_A_PAGAR}
          </p>
        ) : (
          <div className="space-y-1">
            <p className="text-base font-bold text-zinc-900">
              {`Total a pagar na ${ehRetirada ? "retirada" : "entrega"}: ${formatCurrency(valor)}`}
            </p>
            {paymentMethod && (
              <p className="text-sm font-medium text-zinc-600">
                {`Forma de pagamento: ${rotuloDaFormaNaTelaDeSucesso(paymentMethod, ehRetirada)}`}
              </p>
            )}
          </div>
        )}
        <div className="mx-auto max-w-[300px]">
          <p className="text-sm font-medium leading-relaxed text-zinc-500">
            {ehRetirada
              ? "Recebemos o seu pedido. A loja vai separar os itens para você retirar."
              : "Recebemos o seu pedido. A loja vai cuidar da entrega."}
            {!ehRetirada && (
              <LinhaDePrevisaoDeEntrega previsao={previsaoDeEntrega} />
            )}
          </p>
          {/* Fora do online, o banco cancela o pedido que a loja não aceitar:
              o da visitante em 72 h, o de quem tem conta em 7 dias. */}
          <p className="mt-2 text-sm font-medium leading-relaxed text-zinc-500">
            {user ? AVISO_DE_ACEITE_DA_CONTA : AVISO_DE_ACEITE_DA_VISITANTE}
          </p>
          {/* createOrder não retorna o endereço gravado; a cotação não o confirma. */}
          {ehRetirada && (
            <p className="mt-2 break-words text-sm font-medium text-zinc-700">
              {AVISO_ENDERECO_DA_RETIRADA}
            </p>
          )}
        </div>
        {discount > 0 && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-100/50 bg-emerald-50 px-4 py-2 text-[11px] font-black uppercase tracking-widest text-emerald-700">
            {`Desconto aplicado: ${formatCurrency(discount)}`}
          </div>
        )}
      </div>

      <div className="flex w-full max-w-xs flex-col gap-4 duration-1000 animate-in slide-in-from-bottom-12">
        <button
          onClick={() => onNavigate("home")}
          className="shadow-3xl flex h-16 items-center justify-center gap-3 rounded-2xl bg-primary text-[11px] font-black uppercase tracking-[0.3em] text-primary-foreground shadow-black/10 transition-all hover:bg-primary/90 active:scale-95"
        >
          Retornar à Vitrine
          <ArrowLeft className="size-5 rotate-180" />
        </button>
        {user ? (
          <button
            onClick={() => onNavigate("orders")}
            className="flex h-16 items-center justify-center gap-3 rounded-2xl border-2 border-zinc-100 bg-white text-[11px] font-black uppercase tracking-[0.3em] text-zinc-900 transition-all hover:border-primary active:scale-95"
          >
            Ver Meus Pedidos
          </button>
        ) : (
          <>
            {/* Lote 579: a visitante pode deixar o e-mail AQUI, uma vez, para
                receber o comprovante e acompanhar pelo "Rastrear sem Conta". */}
            <ConviteDoComprovante orderId={orderId} />
            <AcompanharPedidoSemConta
              orderId={orderId}
              classeDoBotao="h-16 whitespace-normal text-[11px] font-black uppercase leading-snug tracking-[0.3em]"
              aviso="Guarde o número do pedido. Para acompanhar, fale com a loja pelo WhatsApp."
            />
          </>
        )}
      </div>
    </div>
  );
}

type ParcelamentoConfirmado = { readonly parcelas: number | null } | null;

function parcelamentoDoCreditoPago(pedido: {
  readonly metodo_online?: unknown;
  readonly parcelas?: unknown;
}): ParcelamentoConfirmado {
  // A forma gravada é a que pagou, não a que a tela selecionou por último.
  if (pedido.metodo_online !== "credito" || pedido.parcelas === 1) return null;
  return {
    parcelas:
      typeof pedido.parcelas === "number" && pedido.parcelas > 1
        ? pedido.parcelas
        : null,
  };
}

function ValorDoPagamentoConfirmado({
  valor,
  parcelamento,
  className,
}: Readonly<{
  valor: number;
  parcelamento: ParcelamentoConfirmado;
  className: string;
}>) {
  return (
    <>
      <p className={cn("text-lg font-black", className)}>
        {parcelamento
          ? `Total do pedido: ${formatCurrency(valor)}`
          : `${formatCurrency(valor)} recebido`}
      </p>
      {parcelamento && (
        <p className="text-sm text-zinc-600">
          {avisoDeJurosDoParcelamento(parcelamento.parcelas)}
        </p>
      )}
    </>
  );
}

function PedidoCanceladoAposPagamentoView({
  onNavigate,
}: Readonly<{ onNavigate: (view: View, productId?: string) => void }>) {
  return (
    <div className="pb-customer mx-auto w-full max-w-md space-y-4 px-3.5 pt-4 text-center">
      <TituloQueRecebeOFoco
        nivel={2}
        className="text-lg font-bold text-zinc-900"
      >
        Pedido cancelado
      </TituloQueRecebeOFoco>
      <p className="text-sm text-zinc-600">
        {PAGAMENTO_RECEBIDO_PEDIDO_CANCELADO} Veja os detalhes em Meus pedidos.
      </p>
      <Button
        onClick={() => onNavigate("orders")}
        className="min-h-11 w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
      >
        Ver meus pedidos
      </Button>
    </div>
  );
}

// CHECKOUT-090: tela de pagamento online confirmado. Em crédito parcelado,
// o total do pedido não representa necessariamente o valor cobrado na fatura.
interface PagamentoConfirmadoViewProps {
  orderId: string;
  valor: number;
  parcelamento: ParcelamentoConfirmado;
  previsaoDeEntrega?: string;
  onNavigate: (view: View, productId?: string) => void;
}

function PagamentoConfirmadoView({
  orderId,
  valor,
  parcelamento,
  previsaoDeEntrega,
  onNavigate,
}: Readonly<PagamentoConfirmadoViewProps>) {
  // O F5 depois do Pix confirmado diz "Seu pedido já foi feito".
  useGuardarReciboDoPedido(orderId);
  return (
    <div className="pb-customer flex min-h-full flex-col items-center justify-center bg-white px-6 text-center">
      <div className="group relative mb-12">
        <div className="absolute inset-0 scale-[2.5] rounded-2xl bg-emerald-100 opacity-30 blur-3xl transition-opacity duration-1000 group-hover:opacity-50" />
        <div className="relative flex size-32 items-center justify-center rounded-2xl border-4 border-white bg-emerald-50 shadow-2xl transition-transform duration-700 group-hover:scale-110">
          <Check className="size-14 text-emerald-500" />
        </div>
        <div className="absolute -right-4 -top-4 size-8 animate-pulse rounded-full bg-amber-400 blur-xl" />
        <div className="absolute -bottom-2 -left-2 size-6 animate-pulse rounded-full bg-primary/30 blur-lg delay-500" />
      </div>

      <TituloQueRecebeOFoco
        nivel={2}
        className="mb-4 text-4xl font-black leading-tight tracking-tighter text-zinc-900 duration-700 animate-in slide-in-from-bottom-4"
      >
        Pagamento Confirmado!
      </TituloQueRecebeOFoco>

      <div className="mb-12 space-y-4 duration-1000 animate-in fade-in slide-in-from-bottom-8">
        <p className="text-sm font-black uppercase tracking-[0.2em] text-zinc-600">
          Pedido:{" "}
          <span className="text-zinc-900">#{numeroDoPedido(orderId)}</span>
        </p>
        <ValorDoPagamentoConfirmado
          valor={valor}
          parcelamento={parcelamento}
          className="text-emerald-700"
        />
        <div className="mx-auto max-w-[300px]">
          <p className="text-sm font-medium leading-relaxed text-zinc-500">
            Seu pagamento foi confirmado. A loja vai iniciar a separação do seu
            pedido.
            <LinhaDePrevisaoDeEntrega previsao={previsaoDeEntrega} />
          </p>
        </div>
      </div>

      <div className="flex w-full max-w-xs flex-col gap-4 duration-1000 animate-in slide-in-from-bottom-12">
        <button
          onClick={() => onNavigate("orders")}
          className="shadow-3xl flex h-16 items-center justify-center gap-3 rounded-2xl bg-primary text-[11px] font-black uppercase tracking-[0.3em] text-primary-foreground shadow-black/10 transition-all hover:bg-primary/90 active:scale-95"
        >
          Ver Meus Pedidos
        </button>
        <button
          onClick={() => onNavigate("home")}
          className="flex h-16 items-center justify-center gap-3 rounded-2xl border-2 border-zinc-100 bg-white text-[11px] font-black uppercase tracking-[0.3em] text-zinc-900 transition-all hover:border-primary active:scale-95"
        >
          Retornar à Vitrine
        </button>
      </div>
    </div>
  );
}

// CHECKOUT-090: tela do pagamento recebido DEPOIS que o prazo de reserva
// venceu. O texto da tela é decisão de produto, NÃO redação livre. O de
// 16/08/2026 ("... para confirmar ou devolver o valor") foi trocado em
// 13/12/2026: hoje só existe devolver (o painel não reabre pedido cancelado
// e a decisão de 28/11/2026 deixou um caminho só), então "confirmar" prometia
// o que não acontece. A tela diz que o pedido não vai seguir, que o valor
// volta e que quem ainda quer a peça pode fazer um pedido novo sem esperar o
// dinheiro: este valor volta do mesmo jeito (decisão de 13/12/2026), dito
// para ninguém achar que o segundo pedido consome o primeiro pagamento. O sino
// (20261717000000) e o e-mail (htmlDoAvisoDePagamentoAtrasado) dizem o mesmo.
//
// Por trás: `payment_status = 'pago_apos_expirar'` vem sempre com
// `status='cancelled'` e o estoque já devolvido (`confirmar_pagamento`:
// pedido expirado pela varredura, ou cancelado com a cobrança ainda aberta)
// — a mercadoria pode já ter sido vendida a outra pessoa. Por isso esta tela
// NUNCA promete entrega, preparo, envio ou prazo. Visual deliberadamente
// distinto do sucesso (âmbar, não esmeralda; ícone de alerta, não de
// check): isto não é uma comemoração.
interface PagamentoForaDoPrazoViewProps {
  orderId: string;
  valor: number;
  parcelamento: ParcelamentoConfirmado;
  onNavigate: (view: View, productId?: string) => void;
}

function PagamentoForaDoPrazoView({
  orderId,
  valor,
  parcelamento,
  onNavigate,
}: Readonly<PagamentoForaDoPrazoViewProps>) {
  const { config } = useStore();

  // Mesmo mecanismo de contato já usado em OrderDetailsView, ProductView e
  // ProfileView (wa.me com DDI 55 prefixado para número de 10 ou 11
  // dígitos) — não um novo. `numeroLimpo` vazio (config.whatsappNumber não
  // configurado) desliga o botão em vez de abrir um link quebrado.
  const numeroLimpo = limparTelefoneBrasileiro(config.whatsappNumber);
  // Laudo 31/08 (C1, ressalva 1 da revisão do PR #367): a régua deste ponto
  // era mais fraca (`!numeroLimpo` aceitava até 1 dígito) e abria
  // `wa.me/` quebrado. Mesma régua única dos outros 4 pontos.
  const lojaTemWhatsappAgora = lojaTemWhatsapp(config.whatsappNumber);

  const handleFalarComALoja = () => {
    if (!lojaTemWhatsappAgora) return;
    let phone = numeroLimpo;
    if (phone.length === 11 || phone.length === 10) {
      phone = `55${phone}`;
    }
    const mensagem = `Olá! Paguei o pedido #${numeroDoPedido(orderId)}, mas o pedido tinha sido cancelado ou expirado. Podem me ajudar?`;
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(mensagem)}`;
    // Achado 2, rodada 5 (addendum): sem "noopener", a aba nova do wa.me
    // ganha `window.opener` apontando para esta tela — o destino (nem
    // sempre sob nosso controle: é o wa.me/WhatsApp Web) poderia navegar
    // esta aba por baixo (reverse tabnabbing). "noreferrer" some com o
    // cabeçalho Referer para o wa.me. Só os 3 pontos deste arquivo (achado
    // do revisor); outros `globalThis.open` de WhatsApp no app (grep
    // "globalThis.open" fora daqui) ficam de fora do escopo desta rodada.
    globalThis.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="pb-customer flex min-h-full flex-col items-center justify-center bg-white px-6 text-center">
      <div className="group relative mb-12">
        <div className="absolute inset-0 scale-[2.5] rounded-2xl bg-amber-100 opacity-30 blur-3xl transition-opacity duration-1000 group-hover:opacity-50" />
        <div className="relative flex size-32 items-center justify-center rounded-2xl border-4 border-white bg-amber-50 shadow-2xl transition-transform duration-700 group-hover:scale-110">
          <AlertCircle className="size-14 text-amber-500" />
        </div>
      </div>

      <h2 className="mb-4 max-w-full break-words text-4xl font-black leading-tight tracking-tighter text-zinc-900 duration-700 animate-in slide-in-from-bottom-4">
        Pagamento Recebido
      </h2>

      <div className="mb-12 space-y-4 duration-1000 animate-in fade-in slide-in-from-bottom-8">
        <p className="text-sm font-black uppercase tracking-[0.2em] text-zinc-600">
          Pedido:{" "}
          <span className="text-zinc-900">#{numeroDoPedido(orderId)}</span>
        </p>
        <ValorDoPagamentoConfirmado
          valor={valor}
          parcelamento={parcelamento}
          className="text-amber-700"
        />
        <div className="mx-auto max-w-[300px]">
          <p className="text-sm font-medium leading-relaxed text-zinc-500">
            Recebemos seu pagamento, mas o pedido tinha sido cancelado ou
            expirado, por isso o pedido não vai seguir. A loja vai entrar em
            contato para devolver o valor. Se ainda quiser a peça, pode fazer um
            pedido novo sem esperar: este valor volta para você do mesmo jeito.
          </p>
        </div>
      </div>

      <div className="flex w-full max-w-xs flex-col gap-4 duration-1000 animate-in slide-in-from-bottom-12">
        {lojaTemWhatsappAgora && (
          <BotaoWhatsapp
            onClick={handleFalarComALoja}
            className="h-16 text-[11px] font-black uppercase tracking-[0.3em]"
          >
            Falar com a Loja
          </BotaoWhatsapp>
        )}
        <button
          onClick={() => onNavigate("orders")}
          className="flex h-16 items-center justify-center gap-3 rounded-2xl border-2 border-zinc-100 bg-white text-[11px] font-black uppercase tracking-[0.3em] text-zinc-900 transition-all hover:border-primary active:scale-95"
        >
          Ver Meus Pedidos
        </button>
        <button
          onClick={() => onNavigate("home")}
          className="flex h-16 items-center justify-center gap-3 rounded-2xl border-2 border-zinc-100 bg-white text-[11px] font-black uppercase tracking-[0.3em] text-zinc-900 transition-all hover:border-primary active:scale-95"
        >
          Retornar à Vitrine
        </button>
      </div>
    </div>
  );
}

interface AddressSelectionViewProps {
  editingAddressId: string | null;
  addresses: Address[];
  onNewAddressSubmit: (
    data: DadosDoFormularioDeEndereco,
    alteracoes?: AlteracoesDoEndereco,
    confronto?: ConfrontoDaEdicaoDoEndereco,
  ) => Promise<unknown>;
  onCancel: () => void;
  /** Nome da conta: já vem em "Quem vai receber" do endereço novo. */
  nomeDaConta?: string;
  /** Endereço digitado como visitante nesta aba, só para cadastro novo. */
  rascunhoInicial?: EnderecoInicialDoRascunho;
  /** Identidade da conta para isolar o rascunho em sessionStorage. */
  usuarioId?: string | null;
}

function AddressSelectionView({
  editingAddressId,
  addresses,
  onNewAddressSubmit,
  onCancel,
  nomeDaConta,
  rascunhoInicial,
  usuarioId,
}: Readonly<AddressSelectionViewProps>) {
  const enderecoEmEdicao = editingAddressId
    ? addresses.find((a) => a.id === editingAddressId)
    : undefined;
  return (
    <div className="pb-customer min-h-screen bg-background duration-500 animate-in slide-in-from-right">
      <div className="mx-auto max-w-md p-4">
        <div className="group relative mb-5 overflow-hidden rounded-2xl bg-primary p-5 shadow-lg">
          <div className="absolute right-0 top-0 -mr-16 -mt-16 size-32 rounded-full bg-white/5 blur-2xl transition-colors group-hover:bg-white/10" />
          <div className="absolute bottom-0 left-0 -mb-12 -ml-12 size-24 rounded-full bg-white/5 blur-xl" />

          <div className="relative z-10 flex flex-col">
            {/* A tela do endereço SUBSTITUI o checkout e o botão que tinha o
                foco some junto: o título recebe o foco ao abrir, como nas
                telas de sucesso (`TituloQueRecebeOFoco`). */}
            <TituloQueRecebeOFoco
              nivel={2}
              className="mb-1 flex items-center gap-2 text-2xl font-bold tracking-tight text-primary-foreground"
            >
              {editingAddressId ? "Editar Endereço" : "Novo Endereço"}
              <Sparkles className="size-4.5 animate-pulse text-amber-400" />
            </TituloQueRecebeOFoco>
            <p className="text-[10px] font-bold uppercase leading-tight tracking-wider text-primary-foreground/80">
              {editingAddressId
                ? "Atualize os dados para entrega"
                : "Onde entregaremos seu produto?"}
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          {editingAddressId && !enderecoEmEdicao ? (
            <>
              <p role="status">Este endereço não existe mais.</p>
              <Button type="button" variant="outline" onClick={onCancel}>
                Voltar
              </Button>
            </>
          ) : (
            <AddressForm
              key={editingAddressId ?? "novo"}
              initialData={enderecoEmEdicao}
              usuarioId={usuarioId ?? null}
              enderecoId={editingAddressId}
              rascunhoInicial={editingAddressId ? undefined : rascunhoInicial}
              onSubmit={onNewAddressSubmit}
              onCancel={onCancel}
              nomeDaConta={nomeDaConta}
            />
          )}
        </div>

        <div className="mt-8 px-6 text-center">
          <p className="text-[10px] font-bold uppercase leading-relaxed tracking-widest text-zinc-600 dark:text-zinc-300">
            Seus dados estão seguros e serão usados apenas para a logística de
            entrega.
          </p>
        </div>
      </div>
    </div>
  );
}
