import { statusConfig } from "@/components/admin/orders/OrderStatusBadge";
import { clearAnalyticsCache } from "@/hooks/useAnalytics";
import { useAuth } from "@/hooks/useAuth";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import {
  JANELA_DA_ACAO_PROPRIA_MS,
  esquecerAcaoPropriaDoPedido,
  marcarAcaoPropriaDoPedido,
} from "@/lib/acao-propria-do-painel";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { aoAnularVenda } from "@/lib/avisa-anulacao-do-balcao";
import { completarOldDoEvento } from "@/lib/aviso-de-pedido-atualizado";
import {
  avisarOClienteDoStatus,
  horaGravadaNoBanco,
} from "@/lib/aviso-de-status-ao-cliente";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import { derivarCancelledAfterShipping } from "@/lib/cancelamento-apos-envio";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import {
  CHAVE_BASE_DA_FILA_DE_PEDIDOS,
  chaveDoUsuario,
  migrarFilaLegada,
  separarItensVencidos,
} from "@/lib/fila-offline-por-usuario";
import { instanteDentroDoPeriodo } from "@/lib/filtro-da-lista-de-pedidos";
import { JANELA_PEDIDOS_CANCELADOS_DIAS } from "@/lib/janela-cancelados";
import {
  confirmarListaVaziaDaConta,
  ehLeituraSemSessaoDaDona,
} from "@/lib/lista-vazia-da-conta";
import {
  enderecoDeRetiradaDoCustomerData,
  mapOrderFromDB,
} from "@/lib/mappers";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import {
  fraseDasPecasSemTamanho,
  lerPecasSemTamanho,
} from "@/lib/pecas-sem-tamanho";
import { pluralizar } from "@/lib/pluralizar";
import {
  MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA,
  MENSAGEM_REENVIO_DO_COMPROVANTE_SEM_RESPOSTA,
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
  PRAZO_DE_LER_O_CORPO_DO_ERRO_MS,
  PRAZO_DO_REENVIO_DO_COMPROVANTE_MS,
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  ehGravacaoIncerta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  aguardarSaidaDoCanal,
  registrarSaidaDoCanal,
  temSaidaDoCanalEmCurso,
} from "@/lib/realtime-saidas";
import {
  criarRecuoDaFila,
  falhasPassageirasDaFila,
} from "@/lib/recuo-da-fila-offline";
import {
  CODIGO_SESSAO_DO_PEDIDO_AUSENTE,
  classificarRecusaDoPedido,
} from "@/lib/recusaDoPedido";
import {
  criarReligadorDaFila,
  paradasPelaRede,
} from "@/lib/religar-fila-offline";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import {
  MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR,
  situacaoDaSessao,
} from "@/lib/situacao-da-sessao";
import { CHAVE_PUBLICA_DO_SUPABASE, supabase } from "@/lib/supabase";
import {
  normalizarTextoDeBuscaDoPainel,
  prepararTextoDeBuscaDoPainel,
} from "@/lib/texto-de-busca-do-painel";
import {
  PRAZO_DA_TRAVA_DA_FILA_MS,
  comTravaEntreAbas,
} from "@/lib/trava-entre-abas";
import { normalizeText } from "@/lib/utils";
import { versaoMaisVelhaQueAMemoria } from "@/lib/versao-do-pedido";
import type { DashboardSummary, Order, OrderStatus } from "@/types";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

interface SharedSubscription {
  channel: any | null;
  criandoCanal?: boolean;
  refCount: number;
  callbacks: Set<(payload: any) => void>;
  // Quem está VIVO e precisa saber do status do canal. O callback que o SDK
  // chama (`channel.subscribe`) nasce na montagem que CRIOU o canal, mas o canal
  // sobrevive a ela (remount em menos de 4 s o reaproveita): sem esta lista o
  // status só chegava à montagem já encerrada e a montagem viva nunca soube da
  // queda nem da volta do socket. Cada montagem entra aqui junto com o callback
  // de eventos e sai no desmonte.
  statusHandlers: Set<(status: string, err?: any) => void>;
  cleanupTimeout?: ReturnType<typeof setTimeout>;
}
const globalOrderSubscriptions = new Map<string, SharedSubscription>();

// Aba sem liderança e sem ninguém servindo a tela: quanto espera a resposta do
// outro lado antes de abrir o canal ela mesma, e de quanto em quanto tempo
// refaz a pergunta (para o caso de quem servia sair da tela). Ver o efeito de
// tempo real em `useOrders`.
const ESPERA_DO_SERVIDOR_MS = 1000;
const REPERGUNTA_AO_SERVIDOR_MS = 15_000;
// Exportar CSV: cada página de 100 pedidos tem 20 s (o mesmo prazo do PIX).
const PRAZO_DA_PAGINA_DO_CSV_MS = 20_000;
const MENSAGEM_CSV_CONEXAO_LENTA =
  "A conexão está lenta. Tente exportar de novo.";
// Rastreio sem conta: o prazo só encerra a ESPERA da tela. Rede "pendurada"
// conecta e não responde, e "Gerando Código..." / "Verificando..." giravam para
// sempre. O envio dá 20 s (SMTP da edge, o mesmo prazo do PIX); a conferência
// do código, 15 s. As frases não afirmam o desfecho: o servidor pode ter
// enviado o código, e a verificação pode ter gasto o código (uso único).
const PRAZO_DO_ENVIO_DO_CODIGO_MS = 20_000;
const MENSAGEM_CODIGO_BLOQUEADO_ATE_EXPIRAR =
  "Código bloqueado por excesso de tentativas. Aguarde o código vencer antes de pedir outro.";
const PRAZO_DA_VERIFICACAO_DO_CODIGO_MS = 15_000;
const MENSAGEM_ENVIO_DO_CODIGO_LENTO =
  "A conexão está lenta e não sabemos se o código saiu. Confira seu e-mail e, se não chegar, toque em Enviar Código de novo.";
const MENSAGEM_VERIFICACAO_DO_CODIGO_LENTA =
  "A conexão está lenta e não conseguimos confirmar seu código. Toque em “Verificar”; se ele aparecer como inválido, peça um novo.";

const validateStatusUpdate = (
  order: Order | undefined,
  isAdmin: boolean,
  status: OrderStatus,
  silent: boolean,
) => {
  if (!isAdmin) {
    if (status !== "cancelled") {
      const errorMsg = "Usuários só podem cancelar pedidos";
      if (!silent) toast.error(errorMsg);
      throw new Error(errorMsg);
    }

    // Regra do Gabriel (24/08/2026): o divisor e' se o produto SAIU, nao se
    // foi pago. Nao enviado (pending/processing) e enviado (shipping) podem
    // ser cancelados; entregue nao — produto entregue e' devolucao, outro
    // assunto. Espelha a mesma trava do servidor
    // (update_order_status_atomic, supabase/migrations/20260970000000_
    // cancelamento_respeita_o_envio.sql).
    if (
      order &&
      !["pending", "processing", "shipping"].includes(order.status)
    ) {
      const errorMsg = "Este pedido não pode mais ser cancelado";
      if (!silent) toast.error(errorMsg);
      throw new Error(errorMsg);
    }
  }
};

/**
 * L-9 front (08/09/2026) — a corrida cliente-cancela × admin-avança:
 * `updateOrderStatus` relê o status no servidor antes de gravar (só para
 * admin, fora do cancelamento, com rede — ver o `if` logo antes da
 * atualização otimista) e lança isto em vez de chamar a RPC quando o status
 * lido diverge do que a tela tinha em memória. `statusVerdadeiro` é o status
 * que o servidor tinha NESTE instante; o próprio hook já corrigiu
 * `orders`/`cachedAdminOrders` para ele e já mostrou o toast de aviso antes
 * de lançar — o `catch` de `updateOrderStatus`, logo abaixo, reconhece este
 * erro por `instanceof` e NÃO reverte nem empilha um segundo toast.
 */
export class ErroPedidoMudou extends Error {
  statusVerdadeiro: OrderStatus;
  constructor(statusVerdadeiro: OrderStatus) {
    super(
      `O pedido mudou de status antes da gravação: agora está "${statusVerdadeiro}".`,
    );
    this.name = "ErroPedidoMudou";
    this.statusVerdadeiro = statusVerdadeiro;
  }
}

/**
 * A releitura acima (não a RPC) falhou — rede caiu no meio, RLS recusou.
 * "Não sei" nunca vira "pode avançar": `updateOrderStatus` lança isto ANTES
 * de qualquer update otimista e ANTES de chamar a RPC.
 */
export class ErroReleituraDeStatusFalhou extends Error {
  causaOriginal: unknown;
  constructor(causaOriginal: unknown) {
    super("Não foi possível conferir o status do pedido antes de avançar.");
    this.name = "ErroReleituraDeStatusFalhou";
    this.causaOriginal = causaOriginal;
  }
}

/**
 * L-9 front rodada 2 (08/09/2026, achado 1 do laudo do revisor): o pedido
 * não está em `orders` (deep link, paginação — `orders` só traz a página
 * carregada) e quem chamou `updateOrderStatus` não informou
 * `statusEsperado`. Sem NENHUM dos dois, não existe status para comparar
 * contra o que o servidor tem — e por isso a releitura nem chega a
 * acontecer (nenhuma consulta é disparada). Diferente de
 * `ErroReleituraDeStatusFalhou`: aqui a consulta nunca foi tentada, porque
 * não há o que perguntar. "Não sei" nunca vira "pode avançar":
 * `updateOrderStatus` lança isto ANTES de qualquer update otimista e ANTES
 * de qualquer chamada de rede.
 */
export class ErroStatusEsperadoDesconhecido extends Error {
  constructor() {
    super(
      "Não foi possível conferir o status do pedido antes de avançar: a ficha não tem o status atual em memória.",
    );
    this.name = "ErroStatusEsperadoDesconhecido";
  }
}

/**
 * Achado 1, rodada 5 da revisão de risco pré-publicação (26/09/2026,
 * migration 80 — outra frente, `fix/cancelar-com-cartao-vivo`): a fila
 * offline logo abaixo (`if (typeof navigator !== "undefined" &&
 * !navigator.onLine)`, dentro de `updateOrderStatus`) foi escrita para o
 * ADMIN — o comentário no chamador de CheckoutView já dizia isso antes desta
 * correção. Para o CLIENTE cancelando o PRÓPRIO pedido, enfileirar sem rede
 * tem duas falhas que se somam: (1) o update OTIMISTA roda ANTES da checagem
 * de offline, então a tela já pinta "cancelado" no clique, sem esperar o
 * servidor; (2) a migration 80 ensina `update_order_status_atomic` a
 * recusar esse cancelamento com P0001 quando o cartão pode estar em
 * confirmação com o banco — e essa recusa NUNCA seria reconhecida por
 * `erroDeSincronizacaoEhTerminal` (ela só conhece as recusas ANTIGAS), então
 * o item voltaria para a fila a cada reconexão, para sempre, enquanto a tela
 * já mentia "cancelado" desde o primeiro clique. Opção descartada: marcar a
 * mensagem nova como terminal em `erroDeSincronizacaoEhTerminal` — isso para
 * de reenfileirar, mas não desfaz a mentira já pintada pelo update otimista
 * (o pedido ficaria "cancelado" na tela e `pending` no banco até alguém
 * notar). Recusar ANTES de entrar na fila evita as duas: nenhum update
 * otimista roda, porque este erro é lançado antes dele.
 *
 * Achado 3, rodada 6: a frase original ("...o pedido continua reservado")
 * só faz sentido para um pedido AINDA aguardando pagamento (a reserva de 30
 * min do checkout) — mas este erro dispara para QUALQUER cancelamento de
 * cliente offline, inclusive de um pedido já `processing`/`shipping` (a
 * partir de `OrderDetailsView`, que também chama `updateOrderStatus`). Um
 * pedido em preparo ou já enviado não está "reservado" — a frase nova não
 * afirma nada sobre o estado do pedido, só que a tentativa de cancelar não
 * saiu.
 */
export class ErroCancelamentoOfflineRecusado extends Error {
  constructor() {
    super(
      "Sem conexão com a internet. O pedido não foi cancelado — conecte-se e tente de novo.",
    );
    this.name = "ErroCancelamentoOfflineRecusado";
  }
}

/**
 * S1 (dinheiro, 04/10/2026): cancelar pedido ONLINE passa pela edge
 * `criar-pagamento` (ação `cancelar`), que ANULA a cobrança no Mercado Pago
 * antes de cancelar no banco — `update_order_status_atomic` recusa cancelar
 * pedido aguardando com cobrança na vaga (migration 20261198000000). Os
 * desfechos são o contrato de `supabase/functions/criar-pagamento/
 * cancelar-pedido.ts`.
 */
export type DesfechoDoCancelamento =
  | "cancelado"
  | "ja_pago"
  | "em_analise"
  | "mudou"
  | "recuperavel"
  | "recusado";

export type RespostaDoCancelamento = {
  desfecho: DesfechoDoCancelamento;
  mensagem: string;
  jaEstava?: boolean;
  aviso?: string;
  pedido?: { status?: string | null; paymentStatus?: string | null };
};

const DESFECHOS_DO_CANCELAMENTO: ReadonlySet<string> = new Set([
  "cancelado",
  "ja_pago",
  "em_analise",
  "mudou",
  "recuperavel",
  "recusado",
]);

export const MENSAGEM_CANCELAMENTO_RECUPERAVEL =
  "Não foi possível cancelar agora. Tente de novo em instantes.";

// Cancelar e avançar status: rede "pendurada" conecta e não responde, e sem
// prazo o botão ficava em "Processando" para sempre. O prazo só encerra a
// ESPERA DA TELA: a requisição segue no servidor e pode ter dado certo. Por
// isso as frases NÃO afirmam que falhou: dizem que não se sabe e mandam
// conferir o pedido antes de tentar de novo.
//
// - Cancelar: 30 s (o mesmo prazo do pedido). A edge faz até quatro chamadas
//   ao Mercado Pago em série, 15 s cada (`TEMPO_LIMITE_MS`), mas o normal são
//   poucos segundos; passar disso é rede ruim, não cancelamento lento.
// - Avançar status: 15 s (uma RPC e uma releitura do banco, sem terceiros).
export const PRAZO_DO_CANCELAMENTO_MS = 30_000;
export const PRAZO_DO_AVANCO_DE_STATUS_MS = 15_000;
// Releitura do status que vem ANTES de avançar (uma leitura barata, nada
// gravado ainda): 10 s, para os dois passos juntos não passarem de 25 s.
const PRAZO_DA_RELEITURA_DE_STATUS_MS = 10_000;
// Conferência DEPOIS de um avanço sem resposta (o banco pode ter gravado):
// 5 s, para a espera inteira (25 s acima) não passar dos 30 s do cancelamento.
const PRAZO_DA_CONFERENCIA_DO_AVANCO_MS = 5_000;
// Quanto tempo a marca de um avanço sem resposta vale. Depois disso, achar o
// banco na etapa marcada pode ser outro aparelho que já avançou (e avisou a
// cliente): a tentativa segue o caminho de "mudou", sem segundo aviso.
export const VALIDADE_DA_MARCA_DO_AVANCO_MS = 120_000;
// Quanto tempo o painel lembra a linha de um pedido que nasceu pelo realtime
// (`pedidosNovosDoRealtimeRef`): cobre a aprovação do cartão e do PIX logo
// depois da compra. Depois disso, um evento perdido numa queda de conexão
// deixaria a lembrança velha; o aviso volta a ser o neutro de sempre.
const LEMBRANCA_DO_PEDIDO_NOVO_MS = 5 * 60_000;
const MAXIMO_DE_PEDIDOS_NOVOS_LEMBRADOS = 50;
export const MENSAGEM_CANCELAMENTO_SEM_RESPOSTA =
  "A conexão está lenta e não conseguimos confirmar se o pedido foi cancelado. Confira o pedido antes de tentar de novo.";
export const MENSAGEM_AVANCO_DE_STATUS_SEM_RESPOSTA =
  "A conexão está lenta e não conseguimos confirmar se o status mudou. Confira o pedido antes de tentar de novo.";

/**
 * Quantas peças DESTE pedido o retorno pôs na fila do tamanho (20261642000000):
 * produto vendido sem tamanho que depois ganhou a grade não recebe a peça de
 * volta no estoque; ela espera a lojista escolher o tamanho. A RPC do retorno
 * não conta isso, a lista das pendentes conta. Sem resposta, loja sem a
 * migration ou forma torta: 0 (o aviso de sempre). Só leitura, 5 s.
 */
async function pecasDoPedidoSemTamanho(orderId: string): Promise<number> {
  try {
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(supabase.rpc("pecas_sem_tamanho_pendentes", {})),
      PRAZO_DA_CONFERENCIA_DO_AVANCO_MS,
      () => erroDeConsultaSemResposta(),
    );
    if (error) return 0;
    return (lerPecasSemTamanho(data) ?? []).filter(
      (p) => p.orderId === orderId && p.origem === "pedido_desfeito",
    ).length;
  } catch {
    return 0;
  }
}

/**
 * Depois de um avanço sem resposta (ou de um cancelamento pela edge, que não
 * devolve a linha): o banco está na etapa pedida? Só confirma quando a
 * leitura VOLTOU e mostra a etapa; sem resposta, erro ou outra etapa é `null`
 * ("não sei" nunca vira "gravou"). Confirmado, devolve também o `updated_at`
 * que o banco gravou — o carimbo do aviso à cliente, no lugar do relógio do
 * aparelho —, `null` se a linha não o trouxer: a prova é a etapa, a hora é
 * só o carimbo. Nunca lança: quem chama pode já ter a mudança provada e não
 * pode perdê-la por esta leitura.
 */
async function avancoGravouNoBanco(
  orderId: string,
  status: OrderStatus,
): Promise<{ gravadoNoBancoEm: string | null } | null> {
  try {
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("marketplace_orders")
          .select("status, updated_at")
          .eq("id", orderId)
          .single(),
      ),
      PRAZO_DA_CONFERENCIA_DO_AVANCO_MS,
      () => erroDeConsultaSemResposta(),
    ).catch((erro: unknown) => ({ data: null, error: erro }));
    if (error || data?.status !== status) return null;
    return { gravadoNoBancoEm: horaGravadaNoBanco(data) };
  } catch {
    return null;
  }
}

/**
 * O cancelamento NÃO aconteceu — a edge respondeu (ou não respondeu) com
 * outro desfecho. `desfecho` é o que a tela usa para decidir: `ja_pago`
 * (o pedido foi pago: vai para a confirmação), `em_analise` (cartão em
 * análise: não dá agora), `mudou`/`recuperavel` (tentar de novo),
 * `recusado` (regra do pedido). Nenhuma mudança local foi pintada antes.
 */
export class ErroCancelamentoNaoConcluido extends Error {
  readonly desfecho: Exclude<DesfechoDoCancelamento, "cancelado">;
  readonly pedido?: RespostaDoCancelamento["pedido"];
  constructor(resposta: RespostaDoCancelamento) {
    super(resposta.mensagem);
    this.name = "ErroCancelamentoNaoConcluido";
    this.desfecho =
      resposta.desfecho === "cancelado" ? "recuperavel" : resposta.desfecho;
    this.pedido = resposta.pedido;
  }
}

/**
 * Quem cancela pela edge: pedido de pagamento ONLINE, pedido ainda
 * `aguardando` (só a cobrança online gera esse estado) e pedido que a tela
 * NÃO tem em memória (deep link, retomada do checkout) — "não sei" vai pelo
 * caminho que anula a cobrança, nunca pelo que só mexe no banco. Pedido não
 * online conhecido (dinheiro, PIX/cartão na entrega) continua na RPC de
 * sempre, com a fila offline do painel.
 */
export function cancelamentoVaiPelaEdge(order: Order | undefined): boolean {
  if (!order) return true;
  return (
    order.paymentMethod === "online" || order.paymentStatus === "aguardando"
  );
}

function cancelarPedidoDoPainel(
  orderId: string,
  statusEsperado: string,
  notes?: string,
) {
  // Contrato local até a regeneração dos tipos do banco na integração.
  return (
    supabase.rpc as unknown as (
      nome: "cancelar_pedido_do_painel",
      args: {
        p_order_id: string;
        p_status_esperado: string;
        p_notes: string | null;
      },
    ) => PromiseLike<{ data: unknown; error: unknown }>
  )("cancelar_pedido_do_painel", {
    p_order_id: orderId,
    p_status_esperado: statusEsperado,
    p_notes: notes || null,
  });
}

/**
 * Lê a resposta de `functions.invoke("criar-pagamento", {metodo: "cancelar"})`.
 * O supabase-js v2 descarta o corpo de resposta não-2xx em `data` e o põe em
 * `error.context` (um Response) — mesmo resgate de `criarPagamento`, abaixo.
 * Tudo que não for um desfecho conhecido vira `recuperavel`: "não sei" nunca
 * vira "cancelado".
 */
export async function lerRespostaDoCancelamento(
  data: unknown,
  error: unknown,
): Promise<RespostaDoCancelamento> {
  let corpo: Record<string, unknown> | null = null;
  let httpStatus: number | undefined;
  if (error) {
    const contexto = (
      error as {
        context?: { json?: () => Promise<unknown>; status?: unknown };
      } | null
    )?.context;
    if (typeof contexto?.status === "number") httpStatus = contexto.status;
    if (typeof contexto?.json === "function") {
      try {
        const lido = await contexto.json();
        if (lido && typeof lido === "object") {
          corpo = lido as Record<string, unknown>;
        }
      } catch {
        // corpo ilegível: fica o desfecho genérico
      }
    }
  } else if (data && typeof data === "object") {
    corpo = data as Record<string, unknown>;
  }

  const bruto = corpo?.cancelamento;
  const textoDoServidor =
    typeof corpo?.mensagem === "string" && corpo.mensagem
      ? corpo.mensagem
      : typeof corpo?.error === "string" && corpo.error
        ? corpo.error
        : null;
  if (typeof bruto === "string" && DESFECHOS_DO_CANCELAMENTO.has(bruto)) {
    const desfecho = bruto as DesfechoDoCancelamento;
    // `cancelado` só vale numa resposta 2xx — nunca de um corpo de erro.
    if (desfecho === "cancelado" && error) {
      return {
        desfecho: "recuperavel",
        mensagem: MENSAGEM_CANCELAMENTO_RECUPERAVEL,
      };
    }
    const pedidoBruto = corpo?.pedido as Record<string, unknown> | undefined;
    return {
      desfecho,
      mensagem:
        textoDoServidor ??
        (desfecho === "cancelado"
          ? "Pedido cancelado."
          : MENSAGEM_CANCELAMENTO_RECUPERAVEL),
      ...(corpo?.jaEstava === true ? { jaEstava: true } : {}),
      ...(typeof corpo?.aviso === "string" ? { aviso: corpo.aviso } : {}),
      ...(pedidoBruto && typeof pedidoBruto === "object"
        ? {
            pedido: {
              status:
                typeof pedidoBruto.status === "string"
                  ? pedidoBruto.status
                  : null,
              paymentStatus:
                typeof pedidoBruto.paymentStatus === "string"
                  ? pedidoBruto.paymentStatus
                  : null,
            },
          }
        : {}),
    };
  }
  // Sessão perdida (caça 02/12/2026): sem renovar o token, a chamada sai só
  // com a chave pública e o servidor recusa ANTES de qualquer efeito. Só a
  // FRASE muda — o desfecho de cada resposta fica o de sempre (404 `recusado`,
  // 401/403 `recuperavel`) e nada vira `cancelado`. 401 é o gateway recusando
  // o token (a edge nunca devolve 401): sempre sessão. 404 e 403 só viram
  // "sessão venceu" com a leitura local CONFIRMANDO que não há sessão; com
  // sessão válida o 404 é pedido alheio, e "não sei" mantém a frase antiga.
  if (httpStatus === 401) {
    return {
      desfecho: "recuperavel",
      mensagem: MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR,
    };
  }
  const ehNaoEncontrado = httpStatus === 404 && Boolean(textoDoServidor);
  const semSessao =
    (ehNaoEncontrado || httpStatus === 403) &&
    (await situacaoDaSessao()) === "sem_sessao";
  const mensagemDaSessao = semSessao
    ? MENSAGEM_SESSAO_VENCIDA_AO_CANCELAR
    : null;
  // 404 da edge = "não é seu / não existe" (terminal); o resto é passageiro.
  if (ehNaoEncontrado && textoDoServidor) {
    return {
      desfecho: "recusado",
      mensagem: mensagemDaSessao ?? textoDoServidor,
    };
  }
  return {
    desfecho: "recuperavel",
    mensagem: mensagemDaSessao ?? MENSAGEM_CANCELAMENTO_RECUPERAVEL,
  };
}

/**
 * `Map` sobre `statusConfig` (OrderStatusBadge.tsx) — mesma técnica de
 * `paymentStatusConfigByKey`, no mesmo arquivo: a chave vem de uma união
 * fechada (`OrderStatus`) e o `Record` de origem já é exaustivo por
 * construção, mas o eslint-plugin-security não distingue isso de um
 * dicionário arbitrário e acusa `detect-object-injection` em toda
 * indexação dinâmica (`statusConfig[statusVerdadeiro]`). `Map.get` não é
 * indexação para o eslint.
 */
const statusConfigByKey = new Map(
  Object.entries(statusConfig) as [
    OrderStatus,
    (typeof statusConfig)[OrderStatus],
  ][],
);

// Mensagens de update_order_status_atomic em
// supabase/migrations/2026110000000_o_estorno_nasce_no_ledger.sql:
// RAISE nas linhas 317–346; pedido inexistente (328) e cancelamento terminal (346).
// "Apenas pedidos pendentes podem ser cancelados pelo usuário." é da versão
// anterior da função, mantida para loja que ainda não aplicou essa migration.
export function erroDeSincronizacaoEhTerminal(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  // P0001 também é usado para falhas de autenticação: só a mensagem
  // identifica o estado terminal. 23514 é a violação de CHECK do banco.
  if ("code" in err && err.code === "23514") return true;
  if (!("message" in err) || typeof err.message !== "string") return false;
  const mensagem = err.message.toLowerCase();
  // `avancar_status_do_pedido` recusa quem não é admin com 42501 + "Acesso
  // negado." (20261345000000): permanente, retentar só repete a recusa. O 42501
  // genérico ("permission denied") segue fora: a mensagem é que o identifica.
  if (
    "code" in err &&
    err.code === "42501" &&
    mensagem.includes("acesso negado")
  ) {
    return true;
  }
  return (
    mensagem.includes("pedido_status_mudou") ||
    mensagem.includes("apenas pedidos pendentes") ||
    mensagem.includes("não pode mais ser cancelado") ||
    mensagem.includes("não pode ser cancelado") ||
    mensagem.includes("pedido não encontrado")
  );
}

/**
 * L10 — sem usuário identificado não há de quem ser a alteração guardada
 * offline: a fila é por dono (`orders_offline_updates_queue:<uid>`), e um item
 * sem dono seria enviado por quem entrasse depois. Lançado ANTES do update
 * otimista, já com o aviso na tela (mesmo molde de
 * `ErroCancelamentoOfflineRecusado`).
 */
export class ErroFilaOfflineSemSessao extends Error {
  constructor() {
    super(
      "Sem conexão e sem sessão confirmada neste aparelho. A alteração não foi guardada — entre na conta e tente de novo.",
    );
    this.name = "ErroFilaOfflineSemSessao";
  }
}

type ItemDaFila = {
  orderId: string;
  status: string;
  notes?: string | null;
  silent?: boolean;
  statusEsperado?: string;
  timestamp?: number;
};

export function mesclarFilaOfflineAposPassada(
  filaFresca: unknown,
  processados: ReadonlyMap<string, number>,
  reserva: readonly ItemDaFila[],
  // Destino que a passada acabou de GRAVAR com sucesso, por pedido. O item mais
  // novo que entrou durante o envio herdou o `statusEsperado` antigo (a origem
  // de antes do envio): a origem confirmada agora e o destino gravado. Item
  // legado (sem `statusEsperado`) continua sem.
  statusEnviados?: ReadonlyMap<string, string>,
): ItemDaFila[] {
  if (!Array.isArray(filaFresca)) return [...reserva];
  return filaFresca
    .filter((item): item is ItemDaFila => {
      if (!item || typeof item.orderId !== "string") return false;
      const timestampProcessado = processados.get(item.orderId);
      return (
        timestampProcessado === undefined ||
        (typeof item.timestamp === "number" &&
          item.timestamp > timestampProcessado)
      );
    })
    .map((item) => {
      const enviado = statusEnviados?.get(item.orderId);
      return item.status !== "cancelled" &&
        enviado !== undefined &&
        item.statusEsperado !== undefined
        ? { ...item, statusEsperado: enviado }
        : item;
    });
}

/**
 * Persiste no storage o progresso de UM pedido já decidido enquanto a trava da
 * passada ainda está ativa. Se um pedido seguinte demorar e cruzar o teto de
 * `PRAZO_DA_TRAVA_DA_FILA_MS`, os anteriores já gravados no servidor não ficam
 * abandonados com `statusEsperado` antigo (o que virava falso descarte ou falso
 * pedido de reconfirmação de cancelamento na passada seguinte).
 */
function persistirProgressoParcialDoPedido(
  chaveDaFila: string,
  orderId: string,
  timestamp: number,
  statusGravado?: string,
): void {
  try {
    const bruto = localStorage.getItem(chaveDaFila);
    if (bruto === null) return;
    const filaFresca = JSON.parse(bruto);
    if (!Array.isArray(filaFresca)) return;
    const final = mesclarFilaOfflineAposPassada(
      filaFresca,
      new Map([[orderId, timestamp]]),
      [],
      statusGravado ? new Map([[orderId, statusGravado]]) : undefined,
    );
    if (final.length > 0) {
      localStorage.setItem(chaveDaFila, JSON.stringify(final));
    } else {
      localStorage.removeItem(chaveDaFila);
    }
  } catch {
    // Melhor esforço: a persistência final trata erros de armazenamento.
  }
}

// L10 — a passada em voo é POR USUÁRIO (mesmo padrão de `checkInFlight` no
// AuthContext): a passada do admin A em voo nunca é "compartilhada" com o
// admin B, que ficaria sem a sua. Quem chega com outro usuário espera a
// passada em curso terminar e roda a sua.
//
// Entre ABAS do mesmo aparelho (a fila é um `localStorage` só), a passada roda
// sob um Web Lock por dono da fila (`comTravaEntreAbas`): a aba que não o
// consegue sai sem avisar — a passada em curso já leva a fila inteira, e a
// segunda passada (item que entrou durante a primeira) acontece DENTRO do mesmo
// lock. O que entrar durante a segunda agenda outra rodada. A sessão, a
// releitura e as RPCs têm prazo próprio (`aguardarComPrazo`), e uma fila longa
// para cooperativamente antes do vencimento da trava salvando o progresso para
// a próxima rodada. O lock de `PRAZO_DA_TRAVA_DA_FILA_MS` (2 min) segue como
// teto de segurança caso uma operação isolada cruze o prazo (nesse caso, raras
// vezes, duas passadas coexistem — `avancar_status_do_pedido` com
// `p_status_esperado` deixa só uma valer). Sem `navigator.locks`, vale só a
// passada em voo da aba.
const MARGEM_PARADA_COOPERATIVA_MS = 30_000;

type ControleDaTravaDaFila = {
  ativa: () => boolean;
  substituida: () => boolean;
  tempoRestanteMs: () => number;
};

const CONTROLE_DA_TRAVA_SEMPRE_ATIVO: ControleDaTravaDaFila = {
  ativa: () => true,
  substituida: () => false,
  tempoRestanteMs: () => PRAZO_DA_TRAVA_DA_FILA_MS,
};

let sincronizacaoEmVoo: {
  userId: string;
  desde: number;
  promise: Promise<boolean>;
} | null = null;

// Passada efetivamente em EXECUÇÃO por dono (preenchida dentro do callback do
// lock, não na fila de espera): evita que uma troca rápida `A -> B -> A`
// invalide a passada saudável de `A` enquanto `A2` ainda espera atrás de `B`.
const passadaEmExecucaoPorUsuario = new Map<string, { desde: number }>();

// Mudanças da fila cujo aviso à cliente já saiu nesta aba (dono, pedido,
// carimbo e destino do item). A garantia principal é do banco: a gravação
// confere a etapa esperada, então a mesma mudança só é ACEITA uma vez, e só a
// passada que a gravou avisa (a outra aba, a cópia velha da fila e a passada
// repetida recebem "mudou" ou são descartadas na releitura). Isto cobre o que
// sobra dentro da aba: o mesmo item gravado de novo não repete o push.
const avisosDaFilaJaDisparados = new Set<string>();

function syncOfflineOrderUpdates(
  userId: string,
  silenciosa = false,
  agendarContinuacao?: () => void,
): Promise<boolean> {
  const agora = Date.now();
  const emVooAtiva =
    sincronizacaoEmVoo !== null &&
    agora - sincronizacaoEmVoo.desde < PRAZO_DA_TRAVA_DA_FILA_MS
      ? sincronizacaoEmVoo
      : null;
  if (emVooAtiva?.userId === userId) return emVooAtiva.promise;
  const restanteAnterior = emVooAtiva
    ? Math.max(0, PRAZO_DA_TRAVA_DA_FILA_MS - (agora - emVooAtiva.desde))
    : 0;
  const anterior = emVooAtiva
    ? aguardarComPrazo(
        emVooAtiva.promise.catch(() => false),
        restanteAnterior,
        () => erroDeConsultaSemResposta(),
      ).catch(() => false)
    : undefined;
  const entrada: {
    userId: string;
    desde: number;
    promise: Promise<boolean>;
  } = {
    userId,
    desde: agora,
    promise: Promise.resolve(false),
  };
  sincronizacaoEmVoo = entrada;
  const passada = () =>
    comTravaEntreAbas(
      `ikcous-fila-pedidos:${userId}`,
      false,
      async () => {
        const inicio = Date.now();
        entrada.desde = inicio;
        const minhaMarca = { desde: inicio };
        passadaEmExecucaoPorUsuario.set(userId, minhaMarca);
        const controleDaTrava: ControleDaTravaDaFila = {
          ativa: () =>
            passadaEmExecucaoPorUsuario.get(userId) === minhaMarca &&
            Date.now() - inicio < PRAZO_DA_TRAVA_DA_FILA_MS,
          substituida: () =>
            passadaEmExecucaoPorUsuario.get(userId) !== minhaMarca,
          tempoRestanteMs: () =>
            PRAZO_DA_TRAVA_DA_FILA_MS - (Date.now() - inicio),
        };
        try {
          return await processarFilaOfflineDePedidos(
            userId,
            false,
            silenciosa,
            agendarContinuacao,
            undefined,
            controleDaTrava,
          );
        } finally {
          if (passadaEmExecucaoPorUsuario.get(userId) === minhaMarca) {
            passadaEmExecucaoPorUsuario.delete(userId);
          }
        }
      },
      PRAZO_DA_TRAVA_DA_FILA_MS,
    );
  const promise: Promise<boolean> = (
    anterior ? anterior.then(passada) : passada()
  ).finally(() => {
    if (sincronizacaoEmVoo === entrada) sincronizacaoEmVoo = null;
  });
  entrada.promise = promise;
  return promise;
}

/** Só para teste: a passada é privada e não tem outro ponto de entrada sem
 *  montar o hook inteiro e esperar o `setTimeout` do evento `online`. */
export function _syncOfflineOrderUpdatesParaTeste(
  userId: string,
): Promise<boolean> {
  return syncOfflineOrderUpdates(userId);
}

/** L10 — a mensagem de descarte por validade (singular/plural). */
function avisoDeItensVencidos(n: number): string {
  return n === 1
    ? "1 alteração offline antiga foi descartada (mais de 72 horas na fila)."
    : `${n} alterações offline antigas foram descartadas (mais de 72 horas na fila).`;
}

/**
 * Envia a fila offline do DONO `userId` (chave `<fila>:<uid>`): nunca olha a
 * fila de outro usuário. Antes de CADA envio confere que a sessão do cliente
 * Supabase ainda é a dele; se não for, encerra a passada — o que já saiu sai
 * da fila dele, o resto fica, e nada é gravado em chave de outro usuário.
 */
async function processarFilaOfflineDePedidos(
  userId: string,
  segundaPassada = false,
  // Retentativa por renovação do token (`criarReligadorDaFila`): não pisca o
  // "Sincronizando…" a cada tentativa. O resultado (sucesso/falha) é avisado.
  silenciosa = false,
  agendarContinuacao?: () => void,
  falhasAdiadas?: ReadonlyMap<string, number>,
  controleDaTrava: ControleDaTravaDaFila = CONTROLE_DA_TRAVA_SEMPRE_ATIVO,
): Promise<boolean> {
  const chaveDaFila = chaveDoUsuario(CHAVE_BASE_DA_FILA_DE_PEDIDOS, userId);
  if (!segundaPassada) {
    paradasPelaRede.delete(chaveDaFila);
    falhasPassageirasDaFila.delete(chaveDaFila);
  }
  if (typeof window === "undefined" || !navigator.onLine) return false;
  // Declarado fora do try: se o storage falhar na ESCRITA, depois das RPCs, o
  // catch precisa resolver ESTE toast em vez de deixá-lo "Sincronizando…".
  let toastId: string | number | undefined;
  let concluida = false;
  const passadaAindaAtiva = controleDaTrava.ativa;
  const paradaPelaRedeNaSessao = () => {
    if (!concluida && passadaAindaAtiva()) paradasPelaRede.add(chaveDaFila);
  };
  const conferirSessaoDaFila = async () => {
    try {
      return await aguardarComPrazo(
        Promise.resolve(sessaoAindaEhDoDono(userId, paradaPelaRedeNaSessao)),
        PRAZO_DA_RELEITURA_DE_STATUS_MS,
        () => erroDeConsultaSemResposta(),
      );
    } catch {
      paradaPelaRedeNaSessao();
      return false;
    }
  };

  try {
    // A leitura vive dentro do try: storage bloqueado (SecurityError) é
    // "a sincronização não concluiu", nunca uma promessa rejeitada.
    const queueStr = localStorage.getItem(chaveDaFila);
    if (!queueStr) return false;
    const filaBruta = JSON.parse(queueStr);
    if (!Array.isArray(filaBruta) || filaBruta.length === 0) return false;

    // Validade: item com mais de 72 h não é enviado. Sem timestamp (formato
    // antigo) vale — o envio de status é relido contra o servidor (abaixo).
    // Leitura e gravação síncronas: nenhuma gravação da aba se intercala.
    const { validos: queue, vencidos } = separarItensVencidos(
      filaBruta,
      Date.now(),
      "valido",
    );
    if (vencidos.length > 0) {
      if (queue.length > 0) {
        localStorage.setItem(chaveDaFila, JSON.stringify(queue));
      } else {
        localStorage.removeItem(chaveDaFila);
      }
      toast.warning(avisoDeItensVencidos(vencidos.length));
    }
    if (queue.length === 0) return false;

    const remainingQueue: ItemDaFila[] = [];
    const processados = new Map<string, number>();
    const statusEnviados = new Map<string, string>();
    const tentados = new Map<string, number>();
    const falhasDaRodada = new Map(falhasAdiadas);
    const aguardaRecuo = (orderId: string, timestamp: number) => {
      const versaoQueFalhou = falhasDaRodada.get(orderId);
      return versaoQueFalhou !== undefined && timestamp <= versaoQueFalhou;
    };
    let syncedAny = false;
    let falhasTransitorias = 0;
    let descartesTerminais = 0;
    let conflitosDeStatus = 0;
    let cancelamentosSemEtapa = 0;
    let interrompida = false;
    let expirou = false;
    let paradaCooperativa = false;
    if (!silenciosa) {
      toastId = toast.loading(
        queue.length === 1
          ? "Sincronizando 1 atualização de status de pedido offline..."
          : `Sincronizando ${queue.length} atualizações de status de pedidos offline...`,
      );
    }

    for (const [indice, item] of queue.entries()) {
      if (!passadaAindaAtiva()) {
        expirou = true;
        break;
      }
      if (
        indice > 0 &&
        controleDaTrava.tempoRestanteMs() < MARGEM_PARADA_COOPERATIVA_MS
      ) {
        // Para cooperativamente ainda sob a trava ativa: grava o progresso dos
        // itens já sincronizados no storage e passa o restante à próxima rodada.
        paradaCooperativa = true;
        remainingQueue.push(...queue.slice(indice));
        break;
      }
      const { orderId, status, notes } = item;
      let esperado = item.statusEsperado;
      // Da releitura abaixo: a quem avisar quando a gravação for aceita.
      let pedidoDoAviso: { userId: string | null; retiradaNaLoja: boolean } = {
        userId: null,
        retiradaNaLoja: false,
      };
      // Itens antigos sem timestamp saem ao concluir; qualquer versão datada
      // que entrar durante a RPC continua sendo mais nova.
      const timestamp =
        typeof item.timestamp === "number"
          ? item.timestamp
          : Number.NEGATIVE_INFINITY;
      tentados.set(orderId, timestamp);

      // A segunda passada envia as edições novas, sem retentar a versão
      // que falhou na primeira. Uma reedição do mesmo pedido ainda pode sair.
      if (aguardaRecuo(orderId, timestamp)) {
        remainingQueue.push(item);
        continue;
      }

      // L10 — a sessão também é conferida ANTES da releitura abaixo. Se a
      // conta saiu no meio da passada, a releitura (sem login) falharia e o
      // item viraria "falha transitória": aviso falso para quem vier depois.
      // Aqui a passada só encerra, sem gravar fora da fila do dono nem avisar.
      const sessaoAntesDaReleitura = await conferirSessaoDaFila();
      if (!passadaAindaAtiva()) {
        expirou = true;
        break;
      }
      if (!sessaoAntesDaReleitura) {
        interrompida = true;
        remainingQueue.push(...queue.slice(indice));
        break;
      }

      // useOrders-196 (15/09/2026): a fila offline nunca guardou o status
      // ESPERADO do pedido, e `update_order_status_atomic` não valida a
      // transição para admin — só restringe destino para NÃO-admin (mesma
      // regra de `validateStatusUpdate`, acima neste arquivo; migration
      // 2026110000000, bloco `IF NOT v_is_admin`). Sem isto, um AVANÇO
      // enfileirado offline (ex.: pending -> processing) aplicado por cima
      // de um cancelamento feito nesse meio-tempo reativa um pedido morto
      // sem re-debitar o estoque que `devolver_estoque` já devolveu.
      // Não inventa de qual etapa partiu uma confirmação antiga. Na
      // gravação, a nova RPC confere a etapa de novo, já sob a trava.
      const conferirEtapa =
        status !== "cancelled" ||
        (typeof esperado === "string" && esperado.length > 0);
      if (!conferirEtapa) {
        cancelamentosSemEtapa++;
        descartesTerminais++;
        processados.set(orderId, timestamp);
        if (indice < queue.length - 1 && passadaAindaAtiva()) {
          persistirProgressoParcialDoPedido(chaveDaFila, orderId, timestamp);
        }
        continue;
      }
      if (conferirEtapa) {
        try {
          // Junto da etapa vêm o dono do pedido e o retrato da retirada: é o
          // que o aviso à cliente precisa, lido do banco na hora (a tela de
          // pedidos pode nem estar aberta, nem ter este pedido carregado).
          const { data: linhaAtual, error: erroReleitura } =
            await aguardarComPrazo(
              Promise.resolve(
                supabase
                  .from("marketplace_orders")
                  .select(
                    "status, user_id, endereco_de_retirada:customer_data->pickup_address",
                  )
                  .eq("id", orderId)
                  .single(),
              ),
              PRAZO_DA_RELEITURA_DE_STATUS_MS,
              () => erroDeConsultaSemResposta(),
            );
          if (!passadaAindaAtiva()) {
            expirou = true;
            break;
          }

          if (erroReleitura) throw erroReleitura;

          const statusAtual = linhaAtual?.status as OrderStatus | undefined;
          if (statusAtual === undefined)
            throw new ErroStatusEsperadoDesconhecido();
          if (
            (status !== "cancelled" &&
              (statusAtual === "cancelled" || statusAtual === "delivered")) ||
            (esperado !== undefined && statusAtual !== esperado)
          ) {
            // Pedido morreu (cancelado) ou já foi concluído (entregue)
            // enquanto o avanço esperava na fila: aplicar agora reativaria
            // um pedido morto, ou reabriria um já concluído. Mesmo balde —
            // e mesmo toast honesto — que `erroDeSincronizacaoEhTerminal`
            // usa para os descartes de avanço que a própria RPC recusa.
            descartesTerminais++;
            if (status === "cancelled") cancelamentosSemEtapa++;
            processados.set(orderId, timestamp);
            if (indice < queue.length - 1 && passadaAindaAtiva()) {
              persistirProgressoParcialDoPedido(
                chaveDaFila,
                orderId,
                timestamp,
              );
            }
            continue;
          }
          // Fila legada: ainda rele o banco, mas a gravacao tambem confere esta foto.
          esperado ??= statusAtual;
          pedidoDoAviso = {
            userId:
              typeof linhaAtual?.user_id === "string"
                ? linhaAtual.user_id
                : null,
            // A mesma regra do mapper (`retiradaNaLoja`): fonte única.
            retiradaNaLoja:
              enderecoDeRetiradaDoCustomerData({
                pickup_address: linhaAtual?.endereco_de_retirada,
              }) !== "",
          };
        } catch (err) {
          if (!passadaAindaAtiva()) {
            expirou = true;
            break;
          }
          // "Não sei" nunca vira "pode avançar" (mesma regra do L-9 em
          // `updateOrderStatus`): sem confirmar o status atual, o item
          // volta para a fila e tenta de novo na próxima reconexão, em vez
          // de aplicar o avanço às cegas.
          console.error(
            "[Offline Sync] Failed to confirm order status before sync %s:",
            orderId,
            err,
          );
          falhasTransitorias++;
          falhasDaRodada.set(orderId, timestamp);
          remainingQueue.push(item);
          continue;
        }
      }

      // L10 — a sessão é conferida imediatamente antes de CADA envio (e
      // DEPOIS da releitura acima, que é uma ida ao banco): a passada
      // começou com o dono da fila e a tela pode ter trocado de conta no
      // meio. Se a sessão já não é a dele, o envio NÃO sai: a passada
      // encerra, o que já saiu é tirado da fila DELE (abaixo, mesma
      // mescla), o resto continua lá, e nada é gravado em outra chave.
      const sessaoAntesDaRpc = await conferirSessaoDaFila();
      if (!passadaAindaAtiva()) {
        expirou = true;
        break;
      }
      if (!sessaoAntesDaRpc) {
        interrompida = true;
        remainingQueue.push(...queue.slice(indice));
        break;
      }

      try {
        const { data: linhaGravada, error } = await aguardarComPrazo(
          Promise.resolve(
            status !== "cancelled"
              ? supabase.rpc("avancar_status_do_pedido", {
                  p_order_id: orderId,
                  p_status_esperado: esperado as string,
                  p_new_status: status,
                  p_notes: notes || null,
                })
              : cancelarPedidoDoPainel(orderId, esperado as string, notes),
          ),
          PRAZO_DO_AVANCO_DE_STATUS_MS,
          () =>
            erroDeConsultaSemResposta(MENSAGEM_AVANCO_DE_STATUS_SEM_RESPOSTA),
        );
        if (!passadaAindaAtiva()) {
          expirou = true;
          break;
        }

        if (error) throw error;
        syncedAny = true;
        processados.set(orderId, timestamp);
        statusEnviados.set(orderId, status);
        if (indice < queue.length - 1 && passadaAindaAtiva()) {
          persistirProgressoParcialDoPedido(
            chaveDaFila,
            orderId,
            timestamp,
            status,
          );
        }
        // Gravado: a cliente recebe o MESMO aviso que a ficha manda ao gravar
        // com rede (`AdminOrdersView.handleStatusChange`), com as mesmas
        // regras de quando NÃO avisar — mudança silenciosa e pedido sem conta
        // (convidado, cujo canal é o WhatsApp). Sem esperar o envio: a
        // passada segue, e a falha do push vira o aviso amarelo de sempre.
        const chaveDoAviso = `${userId}|${orderId}|${timestamp}|${status}`;
        if (
          !item.silent &&
          pedidoDoAviso.userId &&
          !avisosDaFilaJaDisparados.has(chaveDoAviso)
        ) {
          avisosDaFilaJaDisparados.add(chaveDoAviso);
          // Carimbo do aviso = hora que o banco gravou (a linha que a RPC
          // devolve), não o relógio deste aparelho.
          void avisarOClienteDoStatus(
            orderId,
            status as OrderStatus,
            {
              userId: pedidoDoAviso.userId,
              retiradaNaLoja: pedidoDoAviso.retiradaNaLoja,
            },
            horaGravadaNoBanco(linhaGravada),
          );
        }
      } catch (err) {
        if (!passadaAindaAtiva()) {
          expirou = true;
          break;
        }
        if (erroDeSincronizacaoEhTerminal(err)) {
          if (
            typeof err === "object" &&
            err !== null &&
            "message" in err &&
            typeof err.message === "string" &&
            err.message.includes("pedido_status_mudou")
          ) {
            conflitosDeStatus++;
          }
          descartesTerminais++;
          processados.set(orderId, timestamp);
          if (indice < queue.length - 1 && passadaAindaAtiva()) {
            persistirProgressoParcialDoPedido(chaveDaFila, orderId, timestamp);
          }
          continue;
        }
        console.error(
          "[Offline Sync] Failed to sync order status %s:",
          orderId,
          err,
        );
        falhasTransitorias++;
        falhasDaRodada.set(orderId, timestamp);
        remainingQueue.push(item);
      }
    }

    if (expirou || !passadaAindaAtiva()) {
      if (syncedAny) clearAnalyticsCache();
      if (!controleDaTrava.substituida() && navigator.onLine) {
        falhasPassageirasDaFila.add(chaveDaFila);
      }
      if (toastId !== undefined && typeof toast.dismiss === "function") {
        toast.dismiss(toastId);
      }
      return false;
    }

    let filaFresca: unknown = null;
    try {
      const bruto = localStorage.getItem(chaveDaFila);
      filaFresca = bruto === null ? [] : JSON.parse(bruto);
    } catch {
      // A reserva em memória conserva as falhas se o storage foi corrompido.
    }
    const final = mesclarFilaOfflineAposPassada(
      filaFresca,
      processados,
      remainingQueue,
      statusEnviados,
    );

    if (final.length > 0) {
      localStorage.setItem(chaveDaFila, JSON.stringify(final));
    } else {
      localStorage.removeItem(chaveDaFila);
      clearAnalyticsCache();
    }
    // Item devolvido por falha PASSAGEIRA (servidor 500, estouro de tempo,
    // releitura que falhou): o hook marca nova passada (`criarRecuoDaFila`).
    // Só DEPOIS de a fila final estar gravada -- se a gravação falhar, o catch
    // de baixo não marca nada (a fila antiga continua no armazenamento e
    // reenviar por cima dela não é decisão de um relógio). Passada interrompida
    // (conta trocada, rede ao ler a sessão) tem os seus próprios caminhos.
    const temFalhaPendente = final.some((item) =>
      aguardaRecuo(item.orderId, item.timestamp ?? Number.NEGATIVE_INFINITY),
    );
    if (!interrompida) {
      if (temFalhaPendente) {
        falhasPassageirasDaFila.add(chaveDaFila);
      } else if (segundaPassada) {
        falhasPassageirasDaFila.delete(chaveDaFila);
      }
    }

    if (interrompida) {
      // A sessão trocou no meio: sem toast de sucesso nem de falha — a
      // passada não terminou e o dono a refaz quando voltar. (Se foi a rede
      // que impediu a renovação do token, o efeito do hook refaz sozinho
      // quando a sessão voltar.) `dismiss()` sem id apagaria TODOS os avisos.
      if (toastId !== undefined) toast.dismiss(toastId);
      return syncedAny || descartesTerminais > 0;
    }

    const avisoReconfirmar =
      "Não foi possível conferir a etapa de um cancelamento offline. Abra o pedido e confirme o cancelamento novamente.";
    if (falhasTransitorias > 0 && temFalhaPendente) {
      toast.error(
        `Falha ao sincronizar ${pluralizar(falhasTransitorias, "alteração de pedido", "alterações de pedidos")}. Tentando novamente mais tarde.${
          descartesTerminais > 0
            ? descartesTerminais === 1
              ? " 1 alteração não se aplica mais ao estado atual do pedido."
              : ` ${descartesTerminais} alterações não se aplicam mais ao estado atual dos pedidos.`
            : ""
        }${cancelamentosSemEtapa > 0 ? ` ${avisoReconfirmar}` : ""}`,
        { id: toastId },
      );
    } else if (descartesTerminais > 0) {
      toast.info(
        cancelamentosSemEtapa > 0
          ? avisoReconfirmar
          : conflitosDeStatus > 0
            ? "O pedido mudou de situação enquanto você olhava. Atualize e tente de novo."
            : "Fila de pedidos atualizada. Algumas alterações não se aplicam mais ao estado atual dos pedidos.",
        { id: toastId },
      );
    } else if (final.length === 0) {
      if (syncedAny) {
        toast.success(
          "Todas as atualizações de status de pedidos foram sincronizadas!",
          { id: toastId },
        );
      } else if (toastId !== undefined && typeof toast.dismiss === "function") {
        toast.dismiss(toastId);
      }
    } else if (paradaCooperativa) {
      if (toastId !== undefined && typeof toast.dismiss === "function") {
        toast.dismiss(toastId);
      }
    } else {
      toast.info(
        temFalhaPendente
          ? "Algumas alterações de pedidos ainda aguardam nova tentativa."
          : "Alterações de pedidos sincronizadas. Há novas alterações na fila offline.",
        { id: toastId },
      );
    }

    const temItemNovo = final.some((item) => {
      const timestampTentado = tentados.get(item.orderId);
      return (
        timestampTentado === undefined ||
        (typeof item.timestamp === "number" &&
          item.timestamp > timestampTentado)
      );
    });
    const filaAvancou = syncedAny || descartesTerminais > 0;
    if (paradaCooperativa) {
      if (final.length > 0 && navigator.onLine) {
        if (filaAvancou && !temFalhaPendente && agendarContinuacao) {
          agendarContinuacao();
        } else {
          falhasPassageirasDaFila.add(chaveDaFila);
        }
      }
      return filaAvancou;
    }
    if (
      !segundaPassada &&
      temItemNovo &&
      navigator.onLine &&
      controleDaTrava.tempoRestanteMs() >= MARGEM_PARADA_COOPERATIVA_MS
    ) {
      const sincronizouNaSegunda = await processarFilaOfflineDePedidos(
        userId,
        true,
        silenciosa,
        agendarContinuacao,
        falhasDaRodada,
        controleDaTrava,
      );
      return sincronizouNaSegunda || filaAvancou;
    }
    // Mantém o limite de duas passadas por trava. Se outra edição entrou na
    // segunda (ou não há margem segura de trava para abrir a segunda), ela vai
    // numa nova rodada (ou na retentativa por falha).
    if (temItemNovo && !temFalhaPendente && navigator.onLine) {
      if (agendarContinuacao) {
        agendarContinuacao();
      } else if (
        !segundaPassada &&
        controleDaTrava.tempoRestanteMs() < MARGEM_PARADA_COOPERATIVA_MS
      ) {
        falhasPassageirasDaFila.add(chaveDaFila);
      }
    }

    return filaAvancou;
  } catch (e) {
    console.error("[Offline Sync] Error parsing offline orders queue:", e);
    // Falha depois do toast de carregamento (escrita da fila no storage):
    // resolve-o com a falha. A fila antiga continua no storage e é refeita
    // na próxima tentativa; nunca se declara "sincronizado" nem se recarrega.
    if (toastId !== undefined) {
      if (passadaAindaAtiva()) {
        toast.error(
          "Não foi possível salvar a fila de pedidos offline neste dispositivo. Tentando novamente mais tarde.",
          { id: toastId },
        );
      } else if (typeof toast.dismiss === "function") {
        toast.dismiss(toastId);
      }
    }
    return false;
  } finally {
    concluida = true;
  }
}

// Memory cache for Admin Orders (SWR Pattern)
let cachedAdminOrders: Order[] | null = null;
let cachedAdminTotalOrders = 0;

registrarLimpadorDeCachesDeAdmin(() => {
  cachedAdminOrders = null;
  cachedAdminTotalOrders = 0;
});

/**
 * CHECKOUT-080 (#213): o conjunto fechado que `criar-pagamento` (edge
 * function) emite no campo `statusPagamento` — o MESMO `payment_status` que
 * a coluna `marketplace_orders.payment_status` já usa (CHECK constraint
 * marketplace_orders_payment_status_check). `pago_apos_expirar` fica de
 * fora de propósito: só a RPC `confirmar_pagamento` produz esse valor,
 * olhando o estado ATUAL do pedido no banco — `criar-pagamento` não tem
 * como emitir isso na resposta de uma criação/reconsulta.
 *
 * ESCOLHA DE TIPAGEM (relatório da CHECKOUT-080): o campo do retorno de
 * `criarPagamento`, abaixo, é `statusPagamento: string`, NÃO
 * `StatusPagamentoConhecido` — mesmo esta união existindo. O ramo de
 * RECONSULTA da Orders API (`criar-pagamento/index.ts`, par desconhecido)
 * devolve o par CRU "status:status_detail" quando o MP manda uma
 * combinação que `mapearStatusOrder` não reconhece; o ramo clássico
 * devolve o `status` cru do MP quando `mapearStatus` também não reconhece.
 * Tipar o campo como a união fechada seria dizer ao TypeScript algo que o
 * runtime não garante — e um `as StatusPagamentoConhecido` no meio do
 * caminho só esconderia a mentira, não a resolveria. `string` deixa
 * PagamentoOnline.tsx comparar `statusPagamento` contra os literais deste
 * conjunto (com "valor desconhecido = terminal" como rede de segurança),
 * sem o TypeScript prometer algo que a função pode não entregar.
 *
 * Achado da revisão da CHECKOUT-080: esta união teve, por uma rodada, um
 * type guard de pertencimento (`ehStatusPagamentoConhecido`) que NINGUÉM
 * chamava — e cuja semântica (`"recusado"` é "conhecido") era o OPOSTO da
 * checagem que `PagamentoOnline.tsx` faz de verdade (lá "conhecido" quer
 * dizer "pode seguir", e `"recusado"` é justamente um dos terminais). Foi
 * apagado por isso: superfície morta que mente sobre o próprio nome é pior
 * que não existir.
 */
export type StatusPagamentoConhecido =
  | "aguardando"
  | "pago"
  | "recusado"
  | "expirado"
  | "estornado";

/**
 * Corpo que `criarPagamento` manda à edge `criar-pagamento` — contrato em
 * docs/superpowers/plans/2026-09-26-painel-cartao-e-devolucoes.md, seção
 * "Cartão online".
 *
 * PIX: só o pedido; o servidor resolve o e-mail sozinho (ver
 * `dispararPagamentoPix` em PagamentoOnline.tsx).
 *
 * Cartão (Fase 3.5): o `token` é de USO ÚNICO e nasce no navegador, dentro
 * do Card Payment Brick — número, validade e CVV nunca passam pelo nosso
 * código nem pelo nosso servidor (PCI SAQ-A). `paymentTypeId` diz crédito ou
 * débito; `parcelas` é 1 no débito.
 */
export type ArgsCriarPagamento =
  | {
      orderId: string;
      metodo: "pix";
      email?: string;
      documento?: { type: string; number: string };
    }
  | {
      orderId: string;
      metodo: "cartao";
      token: string;
      paymentMethodId: string;
      paymentTypeId: "credit_card" | "debit_card";
      parcelas: number;
      documento: { type: "CPF" | "CNPJ"; number: string };
      email?: string;
      // Device ID do comprador (03/10/2026, antifraude do Mercado Pago): o
      // valor de `window.MP_DEVICE_SESSION_ID`, já validado no formato. A edge
      // o manda como `X-meli-session-id` e IGNORA o que vier fora do formato.
      // Omitido quando a coleta não terminou — nunca vazio.
      device_id?: string;
    }
  // C4 (M1, 02/10/2026): a CONSULTA sem cobrança — a edge só lê o Mercado
  // Pago (GET/busca) e só escreve por CAS ou pela RPC de liberação; nunca
  // POST de cobrança, nunca cancelamento. Sem token, sem documento, sem
  // corpo de cartão. A resposta 200 carrega `verificacao` (abaixo).
  | {
      orderId: string;
      metodo: "verificar";
    };

/**
 * C4 (M1, 02/10/2026): o conjunto fechado do campo `verificacao` que a
 * consulta `metodo: "verificar"` devolve num 200 (desenho A1 §4.2, corrigido
 * pelo veredito A2). `indisponivel` NÃO está aqui: ele vem num 503, e chega
 * à tela como erro não terminal.
 */
export type EstadoDaVerificacao =
  | "livre"
  | "recusado"
  | "pix"
  | "pago"
  | "desafio3ds"
  | "em_analise"
  | "sem_registro";

/**
 * Contrato "forma de cartão desligada" (01/10/2026): o 409 do portão de
 * `criar-pagamento` carrega `codigo: "CARTAO_FORMA_DESLIGADA"`. O código NÃO
 * afirma ausência de cobrança (o portão roda antes do ramo "reconsultar" da
 * edge) — serve só para a tela trocar a configuração e oferecer PIX pela
 * guarda da vaga.
 *
 * `pix-indisponivel-na-loja` (02/12/2026): o 502 do PIX quando o Mercado Pago
 * recusou criar a cobrança de um jeito compatível com conta SEM chave Pix. É
 * ADITIVO e NÃO terminal — o mesmo erro já apareceu numa conta que tinha chave
 * e sumiu sozinho, então a tela segue oferecendo "Tentar de novo"; a frase que
 * a cliente lê vem em `error` (a edge a escreve, para o app velho que ignora o
 * código mostrar o mesmo texto). Aqui o código só é transportado, para o
 * checkout poder distinguir este 502 dos outros sem comparar texto.
 */
export type CodigoDoErroDePagamento =
  | "CARTAO_FORMA_DESLIGADA"
  | "pagamento_pausado"
  | "parcelas_acima_do_limite"
  | "pix-indisponivel-na-loja";

/**
 * Só o literal EXATO vira código; qualquer outra coisa (ausente, outro texto,
 * caixa ou espaço diferentes, outro tipo) é `undefined` — falha fechada, a
 * mesma régua estrita de `terminal`/`cartaoEmAnalise`.
 */
function codigoDoErroDePagamento(
  valor: unknown,
): CodigoDoErroDePagamento | undefined {
  return valor === "CARTAO_FORMA_DESLIGADA" ||
    valor === "pagamento_pausado" ||
    valor === "parcelas_acima_do_limite" ||
    valor === "pix-indisponivel-na-loja"
    ? valor
    : undefined;
}

/**
 * C5 (front B2, 02/10/2026): o 503 `{ error, verificacao: "indisponivel" }`
 * da edge (cartão sobre sentinela com a busca do MP falhando, e a consulta
 * `metodo: "verificar"` que não conseguiu ler) — a cobrança está em DÚVIDA,
 * não "falhou": a tela não pode pedir o cartão de novo. Só o literal exato
 * conta (mesma régua estrita de `terminal`/`cartaoEmAnalise`/`codigo`).
 */
export type VerificacaoDoErroDePagamento = "indisponivel";

function verificacaoDoErroDePagamento(
  valor: unknown,
): VerificacaoDoErroDePagamento | undefined {
  return valor === "indisponivel" ? valor : undefined;
}

/**
 * Loja sem a chave de assinatura do webhook (lote 210, caça 8): o 409 terminal
 * da edge traz uma frase de OPERADOR ("...cadastrar a chave de assinatura do
 * webhook do Mercado Pago") e, ao lado, um MARCADOR booleano por meio
 * (`pixSemChaveDeAssinatura` / `cartaoSemChaveDeAssinatura`). Quem compra não
 * tem o que fazer com a frase de operador: a tradução para a frase de cliente
 * decide pelo MARCADOR (só o `true` literal conta, a mesma régua estrita de
 * `terminal`/`cartaoEmAnalise`) — nunca comparando o texto da edge. Só texto:
 * o status HTTP, `terminal` e o resto do erro seguem como a edge mandou.
 */
function mensagemDeClienteParaLojaSemChave(corpo: unknown): string | undefined {
  const c = corpo as {
    pixSemChaveDeAssinatura?: unknown;
    cartaoSemChaveDeAssinatura?: unknown;
  } | null;
  if (c?.pixSemChaveDeAssinatura === true) {
    return "Esta loja não está recebendo Pix pelo app agora. Fale com a loja para combinar outra forma de pagamento.";
  }
  if (c?.cartaoSemChaveDeAssinatura === true) {
    return "Esta loja não está recebendo cartão pelo app agora. Fale com a loja para combinar outra forma de pagamento.";
  }
  return undefined;
}

/**
 * O que a edge devolve num 200/201 — PIX e cartão falam a mesma resposta; os
 * campos de cada meio são opcionais.
 */
export type RespostaCriarPagamento = {
  // `null` é real: a recusa do cartão, a consulta `verificar` e o
  // `sem_registro` do C3 voltam sem order (C5: "em análise" só COM order).
  paymentId: string | null;
  // CHECKOUT-080 (#213): renomeado de `status` — o campo agora fala o
  // vocabulário FECHADO do banco ('aguardando'/'pago'/'recusado'/
  // 'expirado'/'estornado'), não mais o vocabulário clássico do MP, e
  // o nome novo torna impossível confundir com o `status` de PEDIDO
  // (`OrderStatus`, valores diferentes) que já existe neste mesmo
  // arquivo. `string`, não `StatusPagamentoConhecido` — ver o
  // comentário grande de `StatusPagamentoConhecido`, acima: a edge
  // function pode devolver um par cru para status que ela mesma não
  // reconhece, e o tipo não pode prometer o que o runtime não garante.
  // O contrato do cartão só emite "pago" | "aguardando" | "recusado";
  // PagamentoComCartao.tsx trata qualquer outro valor como falha.
  statusPagamento: string;
  expiraEm: string;
  // PIX
  qrCode?: string;
  qrCodeBase64?: string;
  ticketUrl?: string;
  // Cartão: o banco pediu 3-D Secure — a tela abre esta URL num iframe.
  desafio3ds?: { url: string };
  // Cartão recusado: frase curada pela edge para o cliente.
  motivoRecusa?: string;
  // Cartão recusado: categoria que a edge já classificou (conjunto fechado,
  // aditivo; servidor antigo não manda). Valor desconhecido a tela ignora.
  categoriaDaRecusa?: string;
  // Cartão recusado: `false` quando este pedido não aceita mais tentativa
  // (reserva vencida, limite de tentativas) — a tela não oferece outro
  // cartão nem PIX.
  podeTentarDeNovo?: boolean;
  // C4 (M1): só na resposta da consulta `metodo: "verificar"`. ATENÇÃO: nela
  // `paymentId` pode vir `null` (vaga vazia ou com sentinela) — quem lê esta
  // resposta (`VerificacaoDoPagamento`) trata o corpo como desconhecido e
  // valida campo a campo, nunca confia no tipo acima.
  verificacao?: EstadoDaVerificacao;
  // Só em `sem_registro`: a data real do cancelamento automático
  // (`expires_at + 24 h`).
  canceladoAutomaticamenteAte?: string;
};

/** Argumentos de uma chamada de `loadOrders`, guardados para poder repeti-la. */
export type ConsultaAdmin = [
  page?: number,
  pageSize?: number,
  statusFilter?: string,
  searchQuery?: string,
  startDate?: string,
  endDate?: string,
  silent?: boolean,
  paymentStatus?: string,
  // C4.4: NONA posição, no FIM — as duas desestruturações abaixo são
  // posicionais a partir do início, então uma posição nova aqui não desloca
  // nenhuma delas (ver `escolherRecargaDeReconexao` e
  // `decidirRealtimeInsertAdmin`).
  canal?: string,
];

/**
 * Escolhe QUAL consulta o realtime deve repetir quando a conexão volta
 * (PEDIDO-030, #83).
 *
 * O `useOrders` serve as duas metades do app pelo mesmo hook: o cliente, com
 * `fetchUserOrders` (filtra por `user_id`), e o painel, com `loadOrders`
 * (paginada, sem filtro de dono). Os três caminhos de reconexão —
 * `handleReconnect`, `handleVisibilityChange` e `handleOnline` — chamavam sempre
 * a consulta do CLIENTE.
 *
 * Para a lojista isso devolvia zero, porque ela não compra na própria loja: o
 * painel passava a dizer "Ainda não tem nenhum pedido" com a paginação ainda
 * indicando várias páginas, e com pedido real parado esperando ser separado.
 * Cair e voltar a rede é rotina em celular; o defeito aparecia sozinho.
 *
 * Duas escolhas dentro desta função, e as duas são sobre não trocar um estrago
 * por outro:
 *
 * - **`silent` forçado para true** no modo admin: a recarga acontece sem ela
 *   pedir, no meio da operação. Acender o esqueleto de carregamento por cima da
 *   lista assusta igual ao defeito original.
 * - **sem consulta anterior, não dispara nada**: não há página nem filtro a
 *   preservar, e a tela do painel já carrega ao montar. Chamar com os valores
 *   padrão jogaria a lojista de volta para a página 1 sem filtro.
 */
export function escolherRecargaDeReconexao(deps: {
  isAdmin: boolean;
  fetchUserOrders: (silencioso?: boolean) => Promise<unknown>;
  loadOrders: (...args: ConsultaAdmin) => Promise<unknown>;
  ultimaConsultaAdmin: ConsultaAdmin | null;
}): (opts?: { silencioso?: boolean }) => Promise<unknown> {
  const { isAdmin, fetchUserOrders, loadOrders, ultimaConsultaAdmin } = deps;

  if (!isAdmin)
    return ({ silencioso } = {}) => fetchUserOrders(silencioso === true);

  if (!ultimaConsultaAdmin) return () => Promise.resolve();

  const [
    page,
    pageSize,
    statusFilter,
    searchQuery,
    startDate,
    endDate,
    ,
    paymentStatus,
    canal,
  ] = ultimaConsultaAdmin;

  return () =>
    loadOrders(
      page,
      pageSize,
      statusFilter,
      searchQuery,
      startDate,
      endDate,
      true,
      paymentStatus,
      canal,
    );
}

/**
 * Traduz a recusa crua da CRIAÇÃO do pedido (create_marketplace_order_v23/
 * v24, supabase/migrations/20260821000200_cupom_sem_limite_e_ilimitado.sql)
 * numa mensagem que quem está comprando entende. Exportada porque
 * CheckoutView.tsx recebe o MESMO erro relançado por `createOrder` (abaixo)
 * e precisa da MESMA tradução — duplicar aqui e lá divergiria assim que a
 * RPC mudasse.
 *
 * Toda saída, fora do ramo P0001, é string ESTÁTICA: nome de coluna,
 * restrição ou stack trace não pode chegar à tela. O erro completo segue
 * vivo no console.error de quem chamou.
 *
 * O DEFAULT FALHA FECHADO (achado B da revisão de 22/08/2026): só o que
 * está COMPROVADAMENTE revertido pode dizer "tente de novo" sem ressalva.
 * Tudo o mais herda a ressalva de duplicidade, inclusive causa nunca vista
 * antes.
 *
 * A REGRA POR FORMATO, não por lista (achado da revisão de 22/08/2026,
 * A2-fix2 — substitui a lista fixa de 5 códigos que existia aqui antes):
 *
 *   `code` no formato de SQLSTATE — 5 caracteres, cada um dígito ou letra
 *   maiúscula ([0-9A-Z]{5}) — é o formato de TODO código de erro que o
 *   próprio Postgres emite (RAISE com ERRCODE explícito ou implícito,
 *   deadlock, violação de restrição, timeout, esgotamento de conexão etc.),
 *   catalogado ou não. Medido nas RPCs vivas create_marketplace_order_v23/
 *   v24 com sonda somente-leitura (22/08/2026): 0 bloco EXCEPTION WHEN, 10
 *   RAISE EXCEPTION POR FUNÇÃO (20 somando as duas), 0 USING ERRCODE — ou
 *   seja, cada chamada de RPC do PostgREST é UMA transação sem nada que
 *   engula erro no meio do caminho.
 *   Logo, se um erro com SQLSTATE chega ao cliente, é porque o statement
 *   abortou dentro do Postgres, e aborto de statement reverte a transação
 *   inteira. O pedido NÃO foi criado — sem precisar manter uma lista fixa
 *   que fica sub-inclusiva a cada causa nova (deadlock 40P01, lock timeout
 *   55P03, violação de restrição 23505/23514/23502, conexões esgotadas
 *   53300, e qualquer SQLSTATE ainda não visto).
 *
 *   Duas exceções tratadas à parte, porque NÃO são SQLSTATE:
 *   - "P0001" (RAISE EXCEPTION dentro da própria função — endereço
 *     inválido, quantidade inválida, produto indisponível, estoque
 *     insuficiente, entrega local fora da faixa, cotação de frete expirada,
 *     cupom inválido/expirado, valores do pedido mudaram): TEM formato
 *     SQLSTATE, mas ganha tratamento especial porque a própria função
 *     escreve o texto já em português — usa-se o texto real em vez da
 *     frase genérica.
 *   - "PGRST202" (PostgREST: função não existe no cache de schema),
 *     "PGRST301" (JWT inválido), "PGRST302" (papel anônimo desabilitado,
 *     sem sessão) e "PGRST303" (JWT vencido — o PostgREST 13+ separou do
 *     301): nenhum tem formato SQLSTATE (8 caracteres, prefixo do
 *     PostgREST) — são código do PostgREST, e os quatro acontecem
 *     na fase de autenticação, ANTES de qualquer requisição chegar ao
 *     Postgres (confirmado na doc oficial:
 *     docs.postgrest.org/en/v12/references/errors.html) — a chamada nunca
 *     chega a invocar a função.
 *
 *   QUALQUER OUTRA COISA — code ausente ou vazio (falha de rede: "Failed to
 *   fetch", formato real de postgrest-js quando o fetch lança; ou resposta
 *   que não é JSON — 502/504/524 de gateway, que postgrest-js devolve como
 *   `{ message: <corpo> }` SEM `code` nenhum), ou code que não bate o
 *   formato (minúsculo, tamanho diferente de 5 — não pode ter vindo do
 *   Postgres) — NÃO permite concluir que o pedido foi criado ou não.
 *   Mandar "tente de novo" sem ressalva aqui é o que duplica pedido —
 *   estoque debitado duas vezes, cupom de uso único consumido duas vezes.
 */
export const mensagemAmigavelErroPedido = (error: unknown): string =>
  classificarRecusaDoPedido(error).mensagem;

/**
 * Traduz a recusa crua da CONSULTA do pedido por código (get_orders_by_
 * otp_v1) para quem está acompanhando sem conta.
 *
 * 🔴 ESTADO DE BANCO NÃO MORA EM COMENTÁRIO DE CÓDIGO. Várias migrations
 * definem esta função ao longo do tempo (a mais recente delas foi escrita
 * para acrescentar `payment_status` ao JSON — ver `src/lib/mappers.ts:246`
 * — e o nome do arquivo descreve o que ela resolve: rastreio por código
 * volta a mostrar o pagamento). QUAL migration está VIVA no banco muda a
 * qualquer hora — inclusive enquanto este arquivo continua aberto na sua
 * tela, se outra frente aplicar uma migration nesse meio-tempo. Antes de
 * copiar QUALQUER corpo desta função para escrever uma migration nova,
 * confirme a definição viva de novo — não confie no que uma versão antiga
 * deste comentário disse:
 *
 *   1. Sonda somente-leitura (é o corpo que ela devolver que manda, nunca
 *      o que está escrito aqui):
 *      `BEGIN READ ONLY; SELECT pg_get_functiondef(oid) FROM pg_proc
 *      WHERE proname = 'get_orders_by_otp_v1'; ROLLBACK;`
 *   2. Confirme que nenhuma migration mais nova sobre esta função está
 *      pendente: `node scripts/db-reconcilia-ledger.cjs
 *      --listar-pendentes`.
 *
 * Copiar o corpo errado faz um `CREATE OR REPLACE` apagar `payment_status`
 * do JSON de novo — a tela de rastreio por código volta a mostrar todo
 * pedido como se não houvesse cobrança nenhuma, inclusive um já pago.
 *
 * Essa função NUNCA dá RAISE: toda recusa de código (errado, expirado,
 * bloqueado por excesso de tentativas) já volta em português dentro de
 * `data.ok === false`, tratada ANTES de qualquer coisa chegar aqui (ver
 * fetchOrdersByOtp abaixo). Ou seja: tudo que cai nesta função é falha em
 * CHEGAR à verificação — nunca o código em si —, e usar "Código inválido ou
 * expirado" para essas causas mentiria e mandaria a pessoa pedir um código
 * novo à toa.
 */
export const mensagemAmigavelErroOtp = (error: unknown): string => {
  // Prazo da própria tela estourado (`aguardarComPrazo`): a resposta não veio,
  // e o código pode já ter sido gasto no servidor.
  if (ehConsultaSemResposta(error)) return MENSAGEM_VERIFICACAO_DO_CODIGO_LENTA;
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const textoOriginal =
    typeof detalhes.message === "string" ? detalhes.message : "";
  const pista = `${codigo} ${textoOriginal}`.toLowerCase();

  if (
    pista.includes("failed to fetch") ||
    pista.includes("networkerror") ||
    pista.includes("network request failed") ||
    pista.includes("load failed")
  ) {
    // Rede ruim pode perder a RESPOSTA depois de o servidor já ter aceitado o
    // código (uso único): na nova tentativa ele volta "inválido". A pessoa
    // precisa saber que nesse caso o caminho é pedir um código novo.
    return "Sem conexão com o servidor. Verifique sua internet e tente novamente. Se o código aparecer como inválido, peça um novo.";
  }

  return "Não conseguimos verificar seu código agora. Tente novamente em instantes.";
};

/**
 * Traduz a recusa crua de `update_order_status_atomic` (RPC chamada por
 * `updateOrderStatus`, abaixo — supabase/migrations/20260901000000_
 * devolver_uso_de_cupom_ao_desfazer_pedido.sql tem a definição viva) para o
 * que quem mexe no pedido lê na tela.
 *
 * Confirmado na fonte, não presumido: a função inteira não tem NENHUM
 * `RAISE ... USING ERRCODE` — todo `RAISE EXCEPTION` dela (sessão ausente,
 * pedido não encontrado, permissão negada, transição de status não
 * permitida) sai com o SQLSTATE padrão do plpgsql (`P0001`, raise_exception)
 * e texto JÁ em português, iguais aos de `mensagemAmigavelErroPedido` acima.
 * Por isso o mesmo tratamento: `code === "P0001"` é a RPC falando por conta
 * própria — passa direto.
 *
 * Sem a ressalva de duplicidade de `mensagemAmigavelErroPedido`: repetir uma
 * atualização de status não duplica efeito nenhum. A própria função é
 * idempotente na única operação com efeito colateral (a restituição de
 * estoque do cancelamento só roda `IF v_old_status IS DISTINCT FROM
 * 'cancelled'` — reenviar o mesmo cancelamento não devolve estoque duas
 * vezes), então "tente novamente" é seguro para QUALQUER causa que não seja
 * P0001, sem precisar distinguir formato de SQLSTATE.
 */
export const mensagemAmigavelErroAtualizacaoStatus = (
  error: unknown,
  // Frase para tudo que não for uma frase nossa em português. O padrão fala
  // de "atualizar o status", certo para quem muda o status; as ações do
  // lojista que NÃO são mudança de status (confirmar que o produto voltou,
  // registrar o pagamento recebido) passam a frase que cabe nelas.
  frasePadrao = "Não foi possível atualizar o status do pedido agora. Tente novamente em instantes.",
): string => {
  // S1 (04/10/2026): o desfecho da edge de cancelamento já chega com a frase
  // escrita para quem lê (contrato de criar-pagamento/cancelar-pedido.ts).
  if (error instanceof ErroCancelamentoNaoConcluido) return error.message;
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const textoOriginal =
    typeof detalhes.message === "string" ? detalhes.message : "";
  // Prazo da própria tela estourado (`aguardarComPrazo`): o servidor pode ter
  // gravado. A frase já vem pronta no erro e NÃO afirma que falhou.
  if (ehConsultaSemResposta(error) && textoOriginal) return textoOriginal;

  // `validateStatusUpdate` (topo deste arquivo) lança ANTES de qualquer
  // chamada de rede, com uma das duas frases fixas abaixo — já em
  // português, escritas pelo próprio app. Ela já dispara o SEU PRÓPRIO
  // `toast.error` com o mesmo texto (quando `!silent`); sem este
  // passthrough, este catch trocaria essa segunda leitura por uma frase
  // genérica diferente, o que pareceria dois erros DIFERENTES para o mesmo
  // clique. Comparação por texto exato — e não "sem `code`" — porque uma
  // falha de rede pura (ex.: `TypeError: Failed to fetch`) também chega sem
  // `code`, e essa SIM precisa cair no genérico.
  if (
    textoOriginal === "Usuários só podem cancelar pedidos" ||
    textoOriginal === "Este pedido não pode mais ser cancelado"
  ) {
    return textoOriginal;
  }

  if (textoOriginal.includes("pedido_status_mudou")) {
    return "O pedido mudou de situação enquanto você olhava. Atualize e tente de novo.";
  }
  if (codigo === "P0001" && textoOriginal) {
    return textoOriginal;
  }

  return mensagemDeErroDeSessaoDoPainel(error) ?? frasePadrao;
};

/** Descrição dos avisos de falha das ações do lojista que não mudam o status. */
const FRASE_DE_NOVA_TENTATIVA = "Tente novamente em instantes.";

/**
 * Funde a linha que o realtime do Supabase entrega em `payload.new` sobre o
 * pedido que já está em memória (PEDIDO-04, achado da auditoria de
 * 26/08/2026). Extraída do corpo de `handleRealtimeUpdate` só para poder ser
 * testada sem montar o WebSocket inteiro — mesma ideia de
 * `escolherRecargaDeReconexao`, acima.
 *
 * O DEFEITO QUE ISTO SUBSTITUI: `handleRealtimeUpdate` remontava o pedido com
 * uma lista fechada de campos (`status`, `trackingCode` — confirmado em
 * `git show HEAD:src/hooks/useOrders.ts` antes desta correção) escrita à mão.
 * O realtime do Postgres entrega a LINHA INTEIRA em `payload.new` — não um diff — e
 * `payment_status` (e `total`) nunca estavam na lista. Resultado: o PIX
 * confirmava, o webhook gravava `payment_status = 'pago'` no banco, e quem
 * estava com a tela "Meus Pedidos" aberta continuava vendo "Aguardando
 * pagamento" até sair e voltar — e essa mesma leitura errada era regravada no
 * cache do localStorage, então a PRÓXIMA abertura também nascia errada.
 *
 * A CORREÇÃO NÃO É ACRESCENTAR `payment_status` À LISTA — é eliminar a lista.
 * `mapOrderFromDB` (src/lib/mappers.ts) já cobre TODOS os campos da própria
 * linha de `marketplace_orders`, e é o MESMO mapeador que `handleRealtimeInsert`
 * (logo acima) já usa para o INSERT. Uma lista escrita à mão é a causa raiz;
 * trocar de lista mantém a causa viva para o próximo campo que alguém
 * esquecer.
 *
 * O QUE FALTA NA LINHA DO REALTIME, E POR QUE ISTO PRECISA DE CUIDADO: o
 * realtime entrega só a linha de `marketplace_orders`, sem as junções que
 * `fetchUserOrders`/`loadOrders`/`handleRealtimeInsert` pedem (`items` via
 * `marketplace_order_items`, `address` via `user_addresses`). Sem essas
 * junções, `mapOrderFromDB` devolveria `items: []` — apagando da tela os
 * itens de um pedido que já existia — E, para cliente LOGADO com endereço
 * salvo, o endereço de entrega inteiro em branco: `create_marketplace_order_
 * v23`/`v24` gravam `customer_data.address = null` nesse caso (`supabase/
 * migrations/20260960000000_variacao_obrigatoria_no_servidor.sql:344-350`),
 * e `typeof null === "object"` faz `mapOrderFromDB` cair nesse `null` (que é
 * falsy) e depois no `customer_data` cru, que não tem `street`/`number`/etc.
 *
 * ACHADO BLOQUEANTE DA REVISÃO DESTA CORREÇÃO (26/08/2026): a primeira
 * versão só protegia `items`, e essa mesma correção passou a zerar o
 * "Endereço de Entrega" na ficha de pedido aberta a cada atualização em
 * tempo real — o PIX confirmando, ou a própria lojista mudando o status.
 * `CamposPreservadosDaMemoria`, abaixo, é a resposta: os campos que
 * `mapOrderFromDB` deriva de uma junção que a linha do realtime nunca traz
 * saem do PEDIDO EM MEMÓRIA, nunca do resultado de `mapOrderFromDB(linhaNova)`.
 *
 * ⚠️ ISTO NÃO GENERALIZA, e é importante não acreditar que generaliza: o tipo
 * é um `Pick` de DOIS NOMES ESCRITOS À MÃO. Se alguém acrescentar uma junção
 * nova ao select (por exemplo `coupon:coupons(*)`), mapeá-la em
 * `mapOrderFromDB` e NÃO vier aqui, o código compila, os testes passam, e cada
 * atualização em tempo real apaga esse campo da tela aberta e grava o apagado
 * no cache do aparelho. Não há trava automática para o campo ESQUECIDO —
 * a checagem do TypeScript só pega campo a mais ou a menos no literal.
 * Quem acrescentar junção tem de vir aqui na mão. Isto não
 * perde nenhuma atualização legítima: nem `customer_name` nem `customer_data`
 * (as duas colunas que alimentam `customer`) são reescritas por RPC nenhuma
 * depois da criação do pedido — confirmado varrendo `supabase/` inteiro por
 * `customer_data\s*=`/`customer_name\s*=` fora de INSERT/jsonb_build_object
 * (0 ocorrências). `items` já tinha a mesma garantia, e é por isso que os dois
 * podem ser tratados igual aqui.
 */
// Os dois campos abaixo — `items` e `customer` — são os campos preservados da
// memória de que o docstring acima fala. "Derivado de JOIN" é o nome do RISCO,
// não da fonte: `customer` também carrega `customer_name` e `customer_data`,
// que são COLUNAS de `marketplace_orders`, não junção nenhuma. Preservá-las
// aqui é seguro pelo mesmo motivo que `items` é — nenhuma RPC as reescreve
// depois da criação do pedido (varredura no docstring acima: 0 ocorrências de
// `customer_data\s*=`/`customer_name\s*=` fora de INSERT/jsonb_build_object)
// —, não porque tenham vindo de um JOIN de verdade.
type CamposPreservadosDaMemoria = Pick<Order, "items" | "customer">;

export function mesclarAtualizacaoRealtime(
  pedidoAtual: Order,
  linhaNova: Parameters<typeof mapOrderFromDB>[0],
): Order {
  const mapeado = mapOrderFromDB(linhaNova);
  // UPDATE ATRASADO (socket lento, repasse entre abas, rajada após a
  // reconexão) não desfaz o que a lista já sabe: versão ESTRITAMENTE anterior
  // à da memória é descartada — mesma regra de `mesclarPedidosDaConsulta` (a
  // leitura) e `escolherVersaoDoPedido` (o detalhe), que a lista não tinha.
  // Data ausente/ilegível não é "velha" (decide o conteúdo, como sempre), e
  // data IGUAL aplica: a atualização otimista muda o status sem mexer nela.
  // A régua mora em `versaoMaisVelhaQueAMemoria`: o aviso "Pedido #N
  // atualizado para…" usa a MESMA, para não anunciar o que aqui é descartado.
  if (versaoMaisVelhaQueAMemoria(pedidoAtual.updatedAt, mapeado.updatedAt)) {
    return pedidoAtual;
  }
  // Escritos por nome, não num laço percorrendo uma lista de chaves: a
  // versão anterior (`for (const campo of [...]) resultado[campo] =
  // pedidoAtual[campo]`) acessava os dois objetos por chave vinda de
  // variável, e isso é exatamente o padrão que `security/detect-object-
  // injection` existe para pegar — disparava uma vez na leitura e outra na
  // escrita. Só há dois campos hoje: se um terceiro precisar da mesma
  // proteção, adicione-o AQUI e no tipo `CamposPreservadosDaMemoria` acima —
  // o literal do objeto abaixo tem checagem de excesso/falta do TypeScript
  // contra esse tipo, então campo sobrando ou faltando vira erro de build.
  const preservados: CamposPreservadosDaMemoria = {
    items: pedidoAtual.items,
    customer: pedidoAtual.customer,
  };
  return { ...pedidoAtual, ...mapeado, ...preservados };
}

// Comparação estrutural leve usada para manter a mesma referência de `orders`
// quando o conteúdo não mudou (PEDIDO-040, #84) sem pagar `JSON.stringify`
// duplicado em cada leitura. Ignora propriedades com valor `undefined`, mesma
// semântica de `JSON.stringify`, e evita indexação dinâmica por chave.
function valoresIguais(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object"
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, indice) => valoresIguais(item, b.at(indice)));
  }
  const entradasA = Object.entries(a).filter(
    ([, valor]) => valor !== undefined,
  );
  const mapaB = new Map(
    Object.entries(b).filter(([, valor]) => valor !== undefined),
  );
  if (entradasA.length !== mapaB.size) return false;
  return entradasA.every(
    ([chave, valor]) =>
      mapaB.has(chave) && valoresIguais(valor, mapaB.get(chave)),
  );
}

// Ordenação equivalente à consulta SQL da cliente: `created_at DESC, id DESC`.
function compararOrdemPedidoCliente(a: Order, b: Order): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return tb - ta;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? 1 : -1;
  }
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

// Mescla um refresh da 1ª página da cliente com a lista já em memória:
// - Protege atualizações mais novas do Realtime (`updatedAt` maior) e pedidos
//   que chegaram durante o voo (`mesclarPedidosDaConsulta`).
// - Inclui `idsDePaginasExtras` nos ids já conhecidos para impedir que páginas
//   antigas carregadas em paralelo por `carregarMaisPedidosDoCliente` entrem em
//   `chegaramNoVoo` (`unshift`) no topo da lista ou sobrescrevam o localStorage.
// - Quando a 1ª página veio truncada (`temMaisNaPaginaUm === true`), preserva
//   os pedidos mais antigos já carregados na sessão ao final (`lista`), mas
//   devolve `base` separado para o cache local e para o retorno de
//   `fetchUserOrders` (apenas os pedidos efetivamente revalidados na 1ª página).
function mesclarPrimeiraPaginaDoCliente(
  atuais: Order[],
  paginaUm: Order[],
  idsNoInicio: Set<string>,
  temMaisNaPaginaUm: boolean,
  idsDePaginasExtras: ReadonlySet<string>,
): { base: Order[]; lista: Order[] } {
  const idsJaConhecidosOuExtras =
    idsDePaginasExtras.size > 0
      ? new Set([...idsNoInicio, ...idsDePaginasExtras])
      : idsNoInicio;
  const base = mesclarPedidosDaConsulta(
    atuais,
    paginaUm,
    idsJaConhecidosOuExtras,
  );
  if (!temMaisNaPaginaUm || paginaUm.length === 0) {
    return { base, lista: base };
  }
  const idsNaBase = new Set(base.map((pedido) => pedido.id));
  const corteDaPaginaUm = paginaUm.at(-1);
  if (!corteDaPaginaUm) return { base, lista: base };
  const antigosPreservados = atuais.filter(
    (pedido) =>
      !idsNaBase.has(pedido.id) &&
      (idsDePaginasExtras.has(pedido.id) ||
        compararOrdemPedidoCliente(pedido, corteDaPaginaUm) >= 0),
  );
  if (antigosPreservados.length === 0) {
    return { base, lista: base };
  }
  return { base, lista: [...base, ...antigosPreservados] };
}

// Anexa uma página seguinte de pedidos da cliente sem duplicar itens da
// fronteira (caso um pedido novo tenha entrado no topo entre páginas) e sem
// regredir atualizações mais novas vindas do Realtime.
function anexarPaginaDePedidosDoCliente(
  atuais: Order[],
  proximaPagina: Order[],
): Order[] {
  if (proximaPagina.length === 0) return atuais;
  const indicePorId = new Map<string, number>();
  atuais.forEach((pedido, indice) => {
    indicePorId.set(pedido.id, indice);
  });
  let mudou = false;
  const atualizados = [...atuais];
  const novos: Order[] = [];
  for (const pedido of proximaPagina) {
    const idxExistente = indicePorId.get(pedido.id);
    if (idxExistente !== undefined) {
      const existente = atualizados.at(idxExistente);
      if (
        existente &&
        Date.parse(pedido.updatedAt) > Date.parse(existente.updatedAt)
      ) {
        atualizados.splice(idxExistente, 1, pedido);
        mudou = true;
      }
      continue;
    }
    indicePorId.set(pedido.id, atualizados.length + novos.length);
    novos.push(pedido);
    mudou = true;
  }
  return mudou ? [...atualizados, ...novos] : atuais;
}

// Uma leitura iniciada antes do realtime não pode apagar a versão mais nova.
// Só preserva ausentes que chegaram durante o voo: outra página/filtro ainda
// precisa substituir os pedidos que já estavam na lista antes da consulta.
// Na recarga silenciosa, também segura no fim da página os cartões com janela
// de ação aberta (`pedidosSeguros`), como `handleRealtimeInsert` já faz.
function mesclarPedidosDaConsulta(
  atuais: Order[],
  resposta: Order[],
  idsNoInicio: Set<string>,
  limiteDaPagina?: number,
  pedidosSeguros?: ReadonlySet<string>,
): Order[] {
  const porId = new Map(atuais.map((pedido) => [pedido.id, pedido]));
  const idsDaResposta = new Set(resposta.map((pedido) => pedido.id));
  let mudou = false;
  const mesclados = resposta.map((pedido) => {
    const atual = porId.get(pedido.id);
    if (atual && Date.parse(atual.updatedAt) > Date.parse(pedido.updatedAt)) {
      mudou = true;
      return atual;
    }
    return pedido;
  });
  const chegaramNoVoo = atuais.filter(
    (pedido) => !idsNoInicio.has(pedido.id) && !idsDaResposta.has(pedido.id),
  );
  if (chegaramNoVoo.length > 0) {
    mudou = true;
    mesclados.unshift(...chegaramNoVoo);
    // Mesmo corte do INSERT do realtime: a página 1 não passa de `pageSize`,
    // exceto cartões com janela de ação aberta agora.
    if (limiteDaPagina !== undefined && mesclados.length > limiteDaPagina) {
      const cortadosSeguros = pedidosSeguros?.size
        ? mesclados
            .slice(limiteDaPagina)
            .filter((pedido) => pedidosSeguros.has(pedido.id))
        : [];
      mesclados.length = limiteDaPagina;
      if (cortadosSeguros.length > 0) {
        mesclados.push(...cortadosSeguros);
      }
    }
  }
  if (pedidosSeguros?.size) {
    const idsPresentes = new Set(mesclados.map((pedido) => pedido.id));
    const segurosEmpurrados = atuais.filter(
      (pedido) => pedidosSeguros.has(pedido.id) && !idsPresentes.has(pedido.id),
    );
    if (segurosEmpurrados.length > 0) {
      mudou = true;
      mesclados.push(...segurosEmpurrados);
    }
  }
  // Nada a preservar: devolve a MESMA lista da resposta (o cache de módulo e o
  // estado continuam apontando para o mesmo array, como antes).
  return mudou ? mesclados : resposta;
}

// A mesma reconciliação de `mesclarPedidosDaConsulta`, aplicada ao TOTAL: os
// pedidos que o realtime inseriu durante a leitura e que a resposta (um
// retrato anterior a eles) não contém já foram somados ao total na hora da
// inserção — a contagem velha da resposta não pode apagá-los.
//
// Quem conta é o REGISTRO de ids inseridos, NÃO a lista da tela: a lista guarda
// só uma página (o 13º pedido novo empurra o mais velho para fora), então
// contar pelos pedidos visíveis perdia tudo o que passasse do tamanho da
// página — o total encolhia (25 virava 24; com 24 novos, 36 virava 24). O
// retrato `inseridosNoInicio` separa o que entrou ANTES desta leitura (a
// resposta já o conta) do que chegou durante ela.
function contarInseridosNoVoo(
  resposta: Order[],
  inseridosNoInicio: Set<string>,
  idsInseridosPeloRealtime: Set<string>,
): number {
  const idsDaResposta = new Set(resposta.map((pedido) => pedido.id));
  let contados = 0;
  for (const id of idsInseridosPeloRealtime) {
    if (!inseridosNoInicio.has(id) && !idsDaResposta.has(id)) contados += 1;
  }
  return contados;
}

export { derivarCancelledAfterShipping };

/** O que o pedido tinha no instante em que a atualização otimista o mudou. */
type RetratoAntesDoOtimista = Pick<
  Order,
  "status" | "cancelledAfterShipping" | "updatedAt"
>;

/**
 * Desfaz a atualização otimista de `updateOrderStatus` depois que a gravação
 * FALHOU — só o que ela mesma escreveu (o status e a marca de "já tinha
 * saído"), e só se o pedido continua como ela o deixou.
 *
 * Antes o desfazer devolvia a cópia inteira do pedido tirada antes do clique.
 * Isso protegia os outros pedidos, mas passava por cima do próprio: o
 * pagamento confirmado, o cancelamento da cliente ou o status que outra aba
 * gravou enquanto a gravação estava no ar sumiam da tela, e o painel voltava
 * a mostrar o pedido como ele era (status errado, data de pagamento perdida).
 *
 * A atualização otimista não mexe em `updatedAt`; toda versão que chega do
 * servidor (realtime ou consulta) traz o dela. Então `updatedAt` diferente
 * significa "chegou coisa mais nova": a mais nova vale e nada é desfeito.
 * `status` diferente do otimista diz o mesmo quando a versão não trouxe data.
 */
export function desfazerAtualizacaoOtimistaDoPedido(
  pedido: Order,
  antes: RetratoAntesDoOtimista,
  statusOtimista: OrderStatus,
): Order {
  if (pedido.updatedAt !== antes.updatedAt) return pedido;
  if (pedido.status !== statusOtimista) return pedido;
  return {
    ...pedido,
    status: antes.status,
    cancelledAfterShipping: antes.cancelledAfterShipping,
  };
}

/**
 * Estado da conexão realtime do canal de pedidos (auditoria de 26/08/2026,
 * achado do selo "Operações ao Vivo"/"Moderação Ativa" no painel). O
 * `channel.subscribe` abaixo (dentro de `useOrders`, seção "Realtime
 * subscription for orders") já tratava `SUBSCRIBED`, `CHANNEL_ERROR`,
 * `TIMED_OUT` e `CLOSED` — só que NENHUM dos quatro ramos tinha `setState`:
 * o handler falava só com `console.*` e `handleReconnect()`. Sem estado
 * exportado, nenhuma tela tinha como saber se o canal estava vivo — o selo
 * não estava mal ligado, ele não tinha a que se ligar.
 *
 * QUATRO estados, de propósito — nunca um booleano. Colapsar "ainda não sei"
 * em "não conectado" foi o que produziu metade dos selos que mentem nesta
 * auditoria: um selo que mostra "desconectado" durante o primeiro segundo de
 * toda abertura é o MESMO defeito com outro sinal.
 *
 * - "conectando": o efeito de inscrição acabou de montar e NENHUMA resposta
 *   do canal chegou ainda — nem sucesso, nem erro. É o "ainda não sei", e
 *   dura só o instante inicial de toda abertura.
 * - "conectado": o último status que o canal reportou foi "SUBSCRIBED".
 * - "reconectando": o canal caiu (CHANNEL_ERROR/TIMED_OUT/CLOSED, ou uma
 *   falha ao criar o canal) e a retentativa automática já existente
 *   (`handleReconnect`, INALTERADA por esta mudança) está em curso. Visível
 *   em vez de silenciosa.
 * - "desconectado": NENHUMA inscrição está ativa para esta instância do
 *   hook — `enabled === false` ou sem usuário logado. Nunca usado para "caiu
 *   e está tentando de novo"; esse caso é sempre "reconectando", porque o
 *   hook nunca desiste sozinho — `handleReconnect` tenta para sempre.
 */
export type EstadoConexaoRealtime =
  | "conectando"
  | "conectado"
  | "reconectando"
  | "desconectado";

/**
 * Traduz o status cru que o supabase-js entrega ao callback de
 * `channel.subscribe` no `EstadoConexaoRealtime` que a UI pode mostrar sem
 * mentir. Extraída para ser testável sem montar o WebSocket — mesma ideia de
 * `escolherRecargaDeReconexao` e `mesclarAtualizacaoRealtime`, acima.
 *
 * Só "SUBSCRIBED" vira "conectado". QUALQUER outra coisa — CHANNEL_ERROR,
 * TIMED_OUT, CLOSED, e qualquer status futuro do SDK que este código ainda
 * não conheça — vira "reconectando", porque o handler que chama esta função
 * SEMPRE aciona `handleReconnect()` para os três primeiros. "desconectado"
 * nunca sai daqui: é reservado para quando NENHUMA inscrição está ativa (ver
 * o docstring de `EstadoConexaoRealtime`, acima).
 */
export function proximoEstadoConexao(
  statusCanal: string,
): EstadoConexaoRealtime {
  if (statusCanal === "SUBSCRIBED") return "conectado";
  return "reconectando";
}

interface EstadoConexaoCompartilhado {
  status: EstadoConexaoRealtime;
  listeners: Set<(status: EstadoConexaoRealtime) => void>;
}

/**
 * Guarda o estado de conexão POR CANAL (`channelId`, a mesma chave de
 * `globalOrderSubscriptions`, acima) — nunca por instância do hook. O
 * WebSocket real é compartilhado entre todas as instâncias que apontam para
 * o mesmo canal (duas telas montadas ao mesmo tempo, ou várias na mesma
 * página); se o estado fosse por instância, cada uma reagiria à própria
 * cópia e divergiria da real (item 5 do pedido).
 *
 * Mapa SEPARADO de `globalOrderSubscriptions` de propósito: aquele guarda o
 * canal e os callbacks de EVENTO (INSERT/UPDATE/DELETE); este guarda só o
 * estado de CONEXÃO. Separar os dois deixa esta parte testável sem montar
 * `SharedSubscription` inteira, e não arrisca o resto do fluxo de evento
 * (`mesclarAtualizacaoRealtime` e vizinhos), que acabaram de sair de
 * revisão.
 */
const globalConnectionStatus = new Map<string, EstadoConexaoCompartilhado>();

/**
 * Atualiza o estado de conexão de um canal e avisa todas as instâncias
 * inscritas nele. Idempotente por design (item "cuidado com o custo de
 * render" do pedido): se o status novo é IGUAL ao que já estava, não
 * notifica ninguém. Sem isto, uma rede ruim que gera CHANNEL_ERROR repetido
 * chamaria `setState` a cada tentativa — mesmo o estado visível
 * ("reconectando") nunca mudando — provocando re-render em cascata numa
 * tela com lista grande.
 */
export function definirStatusConexao(
  channelId: string,
  status: EstadoConexaoRealtime,
): void {
  const atual = globalConnectionStatus.get(channelId);
  if (atual) {
    if (atual.status === status) return;
    atual.status = status;
    for (const listener of atual.listeners) {
      // Um listener que lance não pode interromper a notificação dos
      // seguintes — hoje só há um por instância do hook (`setConnectionStatus`)
      // e ele não lança, mas duas telas montadas ao mesmo tempo já são dois
      // listeners no MESMO Set.
      try {
        listener(status);
      } catch (e) {
        console.error("[Realtime] Order connection status listener error:", e);
      }
    }
    return;
  }
  globalConnectionStatus.set(channelId, { status, listeners: new Set() });
}

/**
 * Inscreve uma instância do hook nas mudanças de estado de um canal. Devolve
 * o status ATUAL (para a instância que monta depois de outra já estar
 * conectada não passar pelo "conectando" à toa) e uma função para cancelar a
 * inscrição no cleanup do efeito.
 */
export function assinarStatusConexao(
  channelId: string,
  listener: (status: EstadoConexaoRealtime) => void,
): { statusAtual: EstadoConexaoRealtime; cancelar: () => void } {
  let entry = globalConnectionStatus.get(channelId);
  if (!entry) {
    entry = { status: "conectando", listeners: new Set() };
    globalConnectionStatus.set(channelId, entry);
  }
  entry.listeners.add(listener);
  const entryFinal = entry;
  return {
    statusAtual: entryFinal.status,
    cancelar: () => entryFinal.listeners.delete(listener),
  };
}

/**
 * Decide se ESTE `channel.subscribe` callback ainda pode escrever no estado
 * de conexão compartilhado — condicionado à IDENTIDADE DO CANAL (é ele que
 * está registrado agora para este `channelId`?), NUNCA ao `isUnmounting` da
 * instância do hook que o criou.
 *
 * ACHADO B1 DA REVISÃO DE 26/08/2026: a versão anterior guardava a escrita
 * atrás de `if (isUnmounting) return`, onde `isUnmounting` é uma flag POR
 * INSTÂNCIA, fechada sobre a execução do efeito que criou o canal. O canal
 * físico SOBREVIVE ao desmonte de quem o criou — o remount reaproveita via
 * `refCount++` (ramo `existing` de `setupRealtime`, abaixo) e NUNCA chama
 * `channel.subscribe` de novo. O callback registrado na criação continua
 * sendo a ÚNICA fonte de status daquele canal. Guardar por `isUnmounting`
 * da instância CRIADORA congelava o estado para sempre assim que ela
 * desmontava, mesmo com outra instância viva usando o MESMO canal —
 * cliente troca "Meus Pedidos" pela ficha de um pedido (mesmo `channelId`),
 * entra num elevador, o socket cai: selo verde numa tela morta,
 * indefinidamente.
 *
 * A guarda certa é por CANAL, não por instância: só recusa a escrita quando
 * o canal desta execução já foi SUBSTITUÍDO por um canal novo no mapa
 * compartilhado (teardown completo seguido de recriação) — nesse caso sim,
 * o callback é ruído de um canal morto e não pode sobrescrever o estado do
 * canal atual.
 *
 * `subscriptions` é passado explicitamente (em vez de ler
 * `globalOrderSubscriptions` direto) para poder ser testado sem montar o
 * canal real do Supabase.
 */
export function podeEscreverStatusDoCanal(
  channelId: string,
  channel: unknown,
  subscriptions: Map<string, { channel: unknown }>,
): boolean {
  return subscriptions.get(channelId)?.channel === channel;
}

/**
 * Remove a entrada de um canal do mapa de status compartilhado. Chamado do
 * teardown DEFINITIVO — depois do debounce de 4s, quando o `refCount`
 * continua em zero e o canal é mesmo removido (não só um remount que o
 * reaproveitou).
 *
 * ACHADO C1 DA REVISÃO DE 26/08/2026: nenhuma referência ao mapa fazia
 * `delete`. Depois do último canal cair e o debounce de limpeza rodar, a
 * entrada ficava parada no ÚLTIMO status conhecido — "conectado", na
 * maioria dos casos, porque é o estado que mais tempo passa estável. Um
 * remount que aconteça DEPOIS dessa limpeza (ex.: cliente sai de "Meus
 * Pedidos", passa 30s numa página de produto, perde a rede, volta) lia esse
 * verde vencido no PRIMEIRO render, antes de qualquer canal novo existir —
 * e ficava assim até o SDK esgotar o próprio tempo (10s por padrão).
 */
export function limparStatusConexao(channelId: string): void {
  globalConnectionStatus.delete(channelId);
}

/**
 * Decide o que fazer com uma mensagem recebida no `BroadcastChannel`
 * compartilhado entre abas, para o canal `channelId` desta instância.
 * Extraída para ser testável sem `BroadcastChannel` real — mesma ideia de
 * `escolherRecargaDeReconexao`, acima.
 *
 * ACHADO C2 DA REVISÃO DE 26/08/2026: o ramo NÃO-LÍDER nunca chamava
 * `definirStatusConexao` — a semente ficava em "conectando" para sempre,
 * mesmo essa aba recebendo atualização de PEDIDO de verdade pelo mesmo
 * `BroadcastChannel` (é o `order_change` que o líder já emite). Com zero
 * consumidor do campo isso era acidentalmente inofensivo; com telas do
 * painel lendo o campo, um selo que nunca sai de "conectando…" ensina a
 * pessoa a ignorar TODOS os selos, inclusive o da aba líder, onde ele está
 * certo e importa. A saúde do socket da aba não-líder É a saúde do socket
 * do líder — o broadcast dele é a ÚNICA fonte dela.
 *
 * Mensagem de tipo desconhecido (`channelId` de outra aba, ou um `type`
 * que esta versão do app ainda não conhece) é ignorada de propósito — não
 * pode quebrar uma aba rodando versão diferente do app.
 */
export function processarMensagemBroadcast(
  mensagem: {
    type?: unknown;
    channelId?: unknown;
    payload?: unknown;
    status?: unknown;
  },
  channelId: string,
  isLeader: boolean,
  acoes: {
    onEvent: (payload: unknown) => void;
    definirStatus: (channelId: string, status: EstadoConexaoRealtime) => void;
    responderStatusAtual: () => void;
  },
): void {
  if (mensagem?.channelId !== channelId) return;

  if (mensagem.type === "order_change") {
    // O líder já processou o evento direto do canal real — o broadcast é
    // só para as OUTRAS abas.
    if (!isLeader) acoes.onEvent(mensagem.payload);
  } else if (mensagem.type === "conn_status") {
    // O líder é a FONTE deste campo, nunca o destino: ele já sabe o status
    // real do próprio socket.
    if (!isLeader && typeof mensagem.status === "string") {
      acoes.definirStatus(channelId, mensagem.status as EstadoConexaoRealtime);
    }
  } else if (mensagem.type === "conn_status_request") {
    // Só o líder tem o socket para responder por.
    if (isLeader) acoes.responderStatusAtual();
  }
}

/**
 * Laudo 0109 (B2), achado da revisão adversária: `functions.invoke`
 * transforma status >= 400 em `FunctionsHttpError` e DESCARTA o corpo — e é
 * no corpo que mora o `motivo` honesto do comprovante. O caso que dói:
 * loja sem SMTP configurado devolve `sem_remetente` com HTTP 502 (ver
 * `montarResposta` na function), que vira `error` sem corpo — sem este
 * resgate, a tela mandaria "tente de novo em instantes" para um problema
 * que retentativa NENHUMA resolve, e o ramo honesto dela seria código
 * morto. Mesmo comportamento do transporte já documentado no fluxo do OTP
 * deste arquivo. Função de módulo (não de hook) para a costura ser
 * testável sem montar o hook inteiro.
 */
export async function desfechoDoReenvio(
  data: unknown,
  error: unknown,
): Promise<{ ok: boolean; motivo?: string }> {
  if (!error) {
    return (
      (data as { ok: boolean; motivo?: string }) || {
        ok: false,
        motivo: "envio_falhou",
      }
    );
  }
  const contexto = (
    error as { context?: { json?: () => Promise<unknown> } } | null
  )?.context;
  if (typeof contexto?.json === "function") {
    try {
      const corpo = (await contexto.json()) as { motivo?: string };
      if (corpo?.motivo) return { ok: false, motivo: corpo.motivo };
    } catch {
      // corpo não-JSON (proxy, HTML de erro): desfecho genérico mesmo.
    }
  }
  return { ok: false, motivo: "envio_falhou" };
}

/**
 * Põe `novo` na lista na posição da data de criação (mais novo primeiro, como
 * `created_at DESC` da RPC e da consulta da cliente). Sem isto, dois INSERTs
 * cuja consulta responde fora de ordem davam [A, B] com B mais novo, e o corte
 * da página (`slice`) podia tirar o mais novo. Empate (ou data ilegível) fica
 * no topo, como antes: `novo` entra antes do primeiro que NÃO seja
 * estritamente mais novo que ele.
 */
function inserirPedidoPorData(prev: Order[], novo: Order): Order[] {
  const tNovo = Date.parse(novo.createdAt);
  if (!Number.isFinite(tNovo)) return [novo, ...prev];
  const posicao = prev.findIndex((pedido) => {
    const t = Date.parse(pedido.createdAt);
    return !Number.isFinite(t) || t <= tNovo;
  });
  if (posicao === -1) return [...prev, novo];
  return [...prev.slice(0, posicao), novo, ...prev.slice(posicao)];
}

/** O que `handleRealtimeInsert` deve fazer com um pedido novo, no painel. */
export type DecisaoRealtimeInsertAdmin = "inserir" | "recarregar" | "ignorar";

/**
 * Decide o destino de um INSERT do realtime no modo ADMIN do painel
 * (useOrders-1508, varredura de 15/09/2026).
 *
 * O DEFEITO: `handleRealtimeInsert` fazia `[newOrder, ...prev]` para
 * QUALQUER pedido novo, sem olhar `ultimaConsultaAdminRef` — a mesma
 * consulta que `escolherRecargaDeReconexao`, acima, usa pra repetir
 * página/filtro/busca/período. Com o filtro "Cancelado" aberto, um pedido
 * `pending` furava no topo da lista de cancelados; com o PDV (venda
 * presencial nasce `delivered`), o card furava no topo de "Em Aberto"; na
 * página 3, o card pulava pra lá do nada; e `totalOrders` nunca mudava —
 * "Exibindo X–Y de Z" ficava com o Z velho em qualquer um desses casos.
 *
 * Extraída para ser testada sem montar o canal de realtime inteiro (channel/
 * subscribe/leader election) — mesma ideia de `escolherRecargaDeReconexao` e
 * `mesclarAtualizacaoRealtime`, acima.
 *
 * As três saídas:
 * - **"inserir"**: o pedido casa com status/busca/período da última consulta
 *   E a lojista está na página 0 — é seguro pôr no topo e somar 1 ao total.
 * - **"recarregar"**: o pedido casa com o filtro mas ela está em outra
 *   página — inserir aqui bagunçaria a página que ela está vendo, mas o
 *   total desta visão mudou de verdade. Repetir a última consulta (mesmo
 *   mecanismo de `escolherRecargaDeReconexao`) traz o total certo sem mexer
 *   na lista visível.
 * - **"ignorar"**: o pedido não pertence a esta visão (status/busca/período
 *   não batem) — nem a lista nem o total dela mudam, então recarregar não
 *   mudaria nada.
 *
 * Sem consulta anterior (`ultimaConsultaAdmin === null`, hook acabou de
 * montar) não há filtro nenhum a preservar ainda: insere, igual ao
 * comportamento de sempre.
 */
export function decidirRealtimeInsertAdmin(
  newOrder: Order,
  ultimaConsultaAdmin: ConsultaAdmin | null,
): DecisaoRealtimeInsertAdmin {
  if (!ultimaConsultaAdmin) return "inserir";

  const [
    page,
    ,
    statusFilter,
    searchQuery,
    startDate,
    endDate,
    ,
    paymentStatus,
    canal,
  ] = ultimaConsultaAdmin;

  // Filtro de PAGAMENTO é filtro de servidor (p_payment_status na RPC), e a
  // chave que o painel usa (paymentStatusKey) agrupa valores; em vez de
  // repetir essa regra aqui, quando ele está ativo a decisão é sempre
  // "recarregar": a RPC devolve lista e total certos. (Ressalva da revisão
  // de useOrders-1508.)
  const filtroDePagamentoAtivo = !!paymentStatus && paymentStatus !== "all";
  // Mesmo precedente para o filtro de CANAL (C4.4, p_canal na RPC): nada de
  // reimplementar "esse pedido é do canal filtrado?" aqui — quando o chip
  // está ligado, a RPC já sabe recortar lista e total certos.
  const filtroDeCanalAtivo = !!canal && canal !== "all";

  const filtro = statusFilter || "all";
  // Mesma regra do "Em Aberto" que a RPC aplica no banco (get_admin_orders_
  // paged, migration 20261068000000): exclui cancelado e entregue.
  const casaStatus =
    filtro === "all" ||
    (filtro === "open" &&
      !["cancelled", "delivered"].includes(newOrder.status)) ||
    newOrder.status === filtro;

  // Compara INSTANTES, não texto: a tela manda o início/fim do dia de
  // Brasília ("2026-10-14T23:59:59.999-03:00") e o pedido chega em UTC
  // ("2026-10-15T02:30:00Z" — 23h30 do dia 14). Como texto o pedido das 23h30
  // ficava de fora do dia 14 e o das 23h59 do dia 13 entrava nele.
  const casaPeriodo = instanteDentroDoPeriodo(
    newOrder.createdAt,
    startDate,
    endDate,
  );

  const busca = normalizarTextoDeBuscaDoPainel(searchQuery || "").toLowerCase();
  const casaBusca =
    !busca ||
    [
      newOrder.id,
      newOrder.customer?.name,
      newOrder.couponCode,
      newOrder.trackingCode,
    ]
      .filter(Boolean)
      .some((campo) => String(campo).toLowerCase().includes(busca));

  // Item 4 da tarefa useOrders-cancelados-janela-e-colunas: BUSCA não é
  // decisão local. A RPC casa unaccent (nome/cupom/rastreio), telefone por
  // dígito e product_name NOS ITENS (20261163000000:230-234) — o último é
  // impossível de conferir na memória, porque o Order do realtime vem sem
  // itens. Um pedido que não casa aqui pode muito bem casar lá: manda a
  // RPC decidir (o chamador debounced a recarga), em vez de descartar em
  // silêncio um pedido que a lojista está procurando.
  if (!casaStatus || !casaPeriodo) return "ignorar";

  if (!casaBusca) return "recarregar";

  if (filtroDePagamentoAtivo || filtroDeCanalAtivo) return "recarregar";

  return (page ?? 0) === 0 ? "inserir" : "recarregar";
}

/** Os campos que a busca do painel olha e que MUDAM depois da criação. */
type CamposDaBuscaQueMudam = {
  tracking_code?: string | null;
  coupon_code?: string | null;
};

/**
 * Um UPDATE do realtime pode mudar o que a BUSCA do painel mostra? (achado
 * de 13/11/2026.) A busca do servidor (`get_admin_orders_paged`) casa o texto
 * com rastreio e cupom, e os dois são gravados DEPOIS de o pedido existir —
 * o rastreio é o caso do dia a dia: a lojista o salva na ficha, em outro
 * aparelho. Sem reler, a lista da tela ficava velha nos dois sentidos: a
 * busca por um rastreio que ainda não existia seguia vazia, e a busca pelo
 * rastreio antigo seguia mostrando o pedido depois que ele mudou.
 *
 * O `old` do evento só traz a chave primária (RLS ligada), então o "antes" vem
 * dele só quando o campo está lá; senão, do pedido que a tela já tinha. Pedido
 * que a tela não tem (e `old` sem o campo) não tem "antes" conhecido: relê se
 * o valor novo casa com a busca, porque ele pode ter acabado de entrar.
 *
 * Relê só quando o campo MUDOU e o texto casa com o valor de antes ou de
 * depois — mudar um rastreio que não tem a ver com a busca não custa leitura.
 * A comparação local é sem acento e sem diferença de maiúscula, como a do
 * banco; só cobre rastreio e cupom. Nome, telefone, número e itens do pedido
 * não mudam depois da criação (ver `mesclarAtualizacaoRealtime`).
 */
export function atualizacaoPodeMudarOResultadoDaBusca(
  busca: string | undefined,
  linhaNova: CamposDaBuscaQueMudam,
  linhaAntiga: CamposDaBuscaQueMudam | null | undefined,
  pedidoEmMemoria: Pick<Order, "trackingCode" | "couponCode"> | undefined,
): boolean {
  const termo = normalizeText(normalizarTextoDeBuscaDoPainel(busca ?? ""));
  if (!termo) return false;
  const casa = (valor: string) => normalizeText(valor).includes(termo);
  const campos: [
    novo: string | null | undefined,
    velho: string | null | undefined,
    memoria: string | undefined,
  ][] = [
    [
      linhaNova.tracking_code,
      linhaAntiga?.tracking_code,
      pedidoEmMemoria?.trackingCode,
    ],
    [
      linhaNova.coupon_code,
      linhaAntiga?.coupon_code,
      pedidoEmMemoria?.couponCode,
    ],
  ];
  return campos.some(([novo, velho, memoria]) => {
    // Evento sem o campo não decide nada.
    if (novo === undefined) return false;
    const depois = novo ?? "";
    let antes: string | undefined;
    if (velho !== undefined) antes = velho ?? "";
    else if (pedidoEmMemoria) antes = memoria ?? "";
    if (antes === depois) return false;
    return casa(depois) || (antes !== undefined && casa(antes));
  });
}

/**
 * Texto da falha de carregamento dos pedidos do cliente (`ordersLoadError`).
 * Exportado para a tela e os testes falarem do MESMO literal.
 */
export const MENSAGEM_FALHA_AO_CARREGAR_PEDIDOS =
  "Não conseguimos carregar seus pedidos agora.";

/**
 * Texto da falha ao carregar páginas mais antigas de pedidos da cliente.
 */
export const MENSAGEM_FALHA_CARREGAR_MAIS_PEDIDOS =
  "Não conseguimos carregar mais pedidos agora.";

/**
 * Tamanho de cada página da lista de pedidos da cliente e teto do snapshot
 * gravado em `localStorage`. Busca sempre `TAMANHO_PAGINA_PEDIDOS_CLIENTE + 1`
 * linhas (`.range(inicio, inicio + 50)`) para detectar se há próxima página
 * sem precisar de `COUNT(*)` extra no banco.
 */
export const TAMANHO_PAGINA_PEDIDOS_CLIENTE = 50;

/**
 * Seleção compartilhada entre a lista paginada do cliente e a busca pontual
 * fallback em `OrderDetailsView` (mesmas colunas e junções de `mapOrderFromDB`).
 */
export const SELECT_PEDIDOS_CLIENTE =
  "*, items:marketplace_order_items(*, product:produtos(imagem_url, imagem_urls)), address:user_addresses(*)";

/**
 * Prazo da busca pontual fallback por `orderId` em `OrderDetailsView` quando o
 * pedido não está na 1ª página já carregada.
 */
export const PRAZO_BUSCA_PONTUAL_PEDIDO_MS = 15_000;

// A consulta dos pedidos DA CLIENTE (pedidos + itens + produto + endereço,
// paginada em blocos de 50) é pesada. As abas Carrinho e Perfil ficam montadas
// no fundo, cada uma com a sua instância de `useOrders`, e ao voltar para o
// app TODAS recarregam em silêncio: N consultas idênticas. Aqui a consulta de
// REDE em voo da 1ª página é dividida por usuário; cada instância continua
// aplicando o resultado no seu estado.
// - O cancelamento é por instância: quem cancela só deixa de esperar; a consulta
//   é abortada de verdade quando não resta ninguém esperando por ela.
// - Só a leitura silenciosa (recarga de fundo) pega carona numa consulta que já
//   voava; a pedida pela cliente (ex.: logo depois de pagar) abre a sua, para
//   nunca devolver um retrato anterior ao pedido.
function iniciarConsultaDoCliente(
  userId: string,
  signal: AbortSignal,
  inicio = 0,
  fim = inicio + TAMANHO_PAGINA_PEDIDOS_CLIENTE,
) {
  const consultaBase = supabase
    .from("marketplace_orders")
    .select(SELECT_PEDIDOS_CLIENTE)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  const consultaComFaixa =
    typeof consultaBase.range === "function"
      ? consultaBase.range(inicio, fim)
      : typeof consultaBase.limit === "function"
        ? consultaBase.limit(fim - inicio + 1)
        : consultaBase;
  return consultaComFaixa.abortSignal(signal);
}

type RespostaDosPedidosDoCliente = Awaited<
  ReturnType<typeof iniciarConsultaDoCliente>
>;

// A consulta de rede + a conferência da lista VAZIA (caça 28/11/2026): na
// janela em que a renovação do token falhou a consulta sai com a chave anônima
// e a RLS devolve `[]`. Sem a sessão da dona, o `[]` vira falha
// (`LeituraSemSessaoDaDona`) e não chega a trocar a lista nem a cópia do
// aparelho. Aqui, e não em cada instância: quem pega carona recebe o mesmo
// veredito, com uma conferência só.
async function consultarConferindoADona(
  userId: string,
  signal: AbortSignal,
): Promise<RespostaDosPedidosDoCliente> {
  const resposta = await iniciarConsultaDoCliente(userId, signal);
  if (
    !resposta.error &&
    Array.isArray(resposta.data) &&
    resposta.data.length === 0
  ) {
    await confirmarListaVaziaDaConta(userId);
  }
  return resposta;
}

type ConsultaDoClienteEmVoo = {
  resposta: Promise<RespostaDosPedidosDoCliente>;
  controlador: AbortController;
  esperando: number;
  iniciadaEm: number;
};

const consultasDoClienteEmVoo = new Map<string, ConsultaDoClienteEmVoo>();

// Passado este tempo, uma consulta ainda pendente não recebe mais carona: com
// duas ou mais instâncias, cada recarga em silêncio desiste da anterior e
// entra de novo, então o contador de quem espera nunca chega a zero e uma
// requisição pendurada (rede móvel caindo) ficaria valendo para sempre. A
// recarga seguinte abre a consulta dela.
const LIMITE_DE_CARONA_NA_CONSULTA_MS = 15_000;

// Quanto a TELA espera pela leitura dos pedidos da cliente. Rede "pendurada"
// conecta e não responde: sem prazo o `loading` ficava ligado para sempre, sem
// erro e sem "Tentar de novo". 20 s: a consulta é pesada (pedidos + itens +
// produto + endereço, sem limite) e o prazo da carona acima (15 s) é para
// outra coisa. O estouro vira falha comum (`ordersLoadError`), nunca aborto.
export const PRAZO_DA_CONSULTA_DE_PEDIDOS_MS = 20_000;

// Quanto a TELA do painel espera pela lista de pedidos (`get_admin_orders_paged`,
// uma página). Mesma razão da leitura da cliente acima: rede "pendurada"
// conecta e não responde, e a lista ficava apagada ("Sincronizando pedidos…")
// para sempre, sem erro e sem "Tentar de novo". 20 s, o mesmo prazo por página
// do CSV. O estouro vira falha comum (`erroDaListagem`), nunca aborto.
export const PRAZO_DA_LISTA_DO_PAINEL_MS = 20_000;

function consultarPedidosDoCliente(
  userId: string,
  signal: AbortSignal,
  compartilhar: boolean,
): Promise<RespostaDosPedidosDoCliente> {
  let consulta = compartilhar ? consultasDoClienteEmVoo.get(userId) : undefined;
  if (
    consulta &&
    Date.now() - consulta.iniciadaEm > LIMITE_DE_CARONA_NA_CONSULTA_MS
  ) {
    consulta = undefined;
  }
  if (!consulta) {
    const controlador = new AbortController();
    const nova: ConsultaDoClienteEmVoo = {
      resposta: consultarConferindoADona(userId, controlador.signal),
      controlador,
      esperando: 0,
      iniciadaEm: Date.now(),
    };
    const liberar = () => {
      if (consultasDoClienteEmVoo.get(userId) === nova) {
        consultasDoClienteEmVoo.delete(userId);
      }
    };
    nova.resposta.then(liberar, liberar);
    consultasDoClienteEmVoo.set(userId, nova);
    consulta = nova;
  }
  const dividida = consulta;
  dividida.esperando += 1;
  return new Promise<RespostaDosPedidosDoCliente>((resolve, reject) => {
    const desistir = () => {
      dividida.esperando -= 1;
      if (dividida.esperando === 0) {
        dividida.controlador.abort();
        if (consultasDoClienteEmVoo.get(userId) === dividida) {
          consultasDoClienteEmVoo.delete(userId);
        }
      }
      reject(new DOMException("Fetch is aborted", "AbortError"));
    };
    if (signal.aborted) {
      desistir();
      return;
    }
    signal.addEventListener("abort", desistir, { once: true });
    dividida.resposta.then(
      (resposta) => {
        signal.removeEventListener("abort", desistir);
        resolve(resposta);
      },
      (erro) => {
        signal.removeEventListener("abort", desistir);
        reject(erro);
      },
    );
  });
}

export function useOrders(
  enabled = true,
  isAdmin = false,
  options?: {
    onRealtimeEvent?: (payload: any) => void;
    /**
     * A lista acabou de ser relida porque o canal ao vivo (re)confirmou e podia
     * ter perdido pedidos. NÃO é um evento do banco (nunca vira INSERT falso):
     * serve a quem mostra números que o realtime também alimenta (os cartões
     * do topo de Pedidos) pedir a própria recontagem.
     */
    onReconciliar?: () => void;
    /**
     * Pedidos que o corte da página 1 (pedido novo entrando no topo) NÃO pode
     * tirar da lista agora: o cartão deles está com a janela de ação aberta,
     * e tirá-lo desmontaria a janela no meio do que a lojista está fazendo
     * (o motivo da anulação digitado se perdia). Lido na hora do corte.
     */
    pedidosQueNaoSaemDaPagina?: () => ReadonlySet<string>;
  },
) {
  const { user, isAdmin: isUserAdmin } = useAuth();
  const { isLeader } = useLeaderElection();
  const userOrdersAbortControllerRef = useRef<AbortController | null>(null);
  const maisPedidosAbortControllerRef = useRef<AbortController | null>(null);
  const adminOrdersAbortControllerRef = useRef<AbortController | null>(null);
  const recarregarAdminDepoisDoVooRef = useRef(false);
  const [orders, setOrders] = useState<Order[]>(() => {
    if (isAdmin) return cachedAdminOrders || [];
    if (typeof window === "undefined" || !user?.id) return [];
    try {
      const cacheKey = `ikcous_orders_cache_${user.id}`;
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          return parsed.length > TAMANHO_PAGINA_PEDIDOS_CLIENTE
            ? parsed.slice(0, TAMANHO_PAGINA_PEDIDOS_CLIENTE)
            : parsed;
        }
      }
    } catch (e) {
      console.error("Error loading cached orders:", e);
    }
    return [];
  });
  const [loading, setLoading] = useState(enabled);
  // Falha de carregamento dos pedidos DO CLIENTE (`fetchUserOrders`), exposta
  // para a tela não confundir "a consulta falhou" com "você não tem pedido":
  // o catch devolvia `[]` e um toast que some em segundos, e quem acabou de
  // pagar um PIX num aparelho sem cache via "Nenhum pedido". `null` = sem
  // falha pendente. Só uma resposta ok limpa; o aborto (troca de conta, busca
  // nova por cima) não prova nada sobre o servidor e não mexe aqui.
  const [ordersLoadError, setOrdersLoadError] = useState<string | null>(null);
  // Paginação da lista de pedidos DO CLIENTE: `temMaisPedidosDoCliente` fica
  // verdadeiro quando a consulta de `TAMANHO_PAGINA_PEDIDOS_CLIENTE + 1`
  // linhas devolveu mais do que uma página e a cliente ainda não esgotou as
  // páginas antigas nesta sessão.
  const [temMaisPedidosDoCliente, setTemMaisPedidosDoCliente] = useState(false);
  const [carregandoMaisPedidosDoCliente, setCarregandoMaisPedidosDoCliente] =
    useState(false);
  const [
    erroCarregarMaisPedidosDoCliente,
    setErroCarregarMaisPedidosDoCliente,
  ] = useState<string | null>(null);
  const temMaisPedidosDoClienteRef = useRef(false);
  const ultimaLeituraDoClienteFalhouRef = useRef(false);
  const carregandoMaisRef = useRef(false);
  const geracaoPaginacaoClienteRef = useRef(0);
  const idsDePaginasExtrasRef = useRef(new Set<string>());
  const paginasAntigasEsgotadasRef = useRef(false);
  // Falha do painel, independente dos pedidos do cliente.
  const [erroDaListagem, setErroDaListagem] = useState<string | null>(null);
  const [totalOrders, setTotalOrders] = useState(() => {
    return isAdmin ? cachedAdminTotalOrders : 0;
  });
  // Estado da conexão realtime exposto para a UI — ver o docstring de
  // `EstadoConexaoRealtime`, acima. "conectando" é o valor inicial correto
  // mesmo quando `enabled` é false: o efeito de inscrição, logo abaixo,
  // corrige para "desconectado" no primeiro render quando não há inscrição
  // nenhuma para fazer.
  const [connectionStatus, setConnectionStatus] =
    useState<EstadoConexaoRealtime>("conectando");

  // DONO DA LEITURA EM VOO (dado de cliente): `fetchUserOrders` só era
  // cancelada por leitura nova ou desmonte — não pela troca de conta. Com a
  // leitura de A no ar, o login de B na mesma instância deixava a resposta
  // tardia de A gravar a lista (e a falha) de A na tela de B. Duas camadas:
  // (1) a troca de id cancela a leitura em andamento (pedido ao transporte);
  // (2) `fetchUserOrders` descarta a resposta cujo usuário capturado ao
  // iniciar ≠ este (o transporte pode ignorar o cancelamento). Vale só para
  // a leitura DO CLIENTE; o painel (`loadOrders`) tem o próprio controlador.
  const userIdAtualRef = useRef<string | null>(user?.id ?? null);
  // Leitura DO CLIENTE recusada porque voltou vazia sem a sessão da dona
  // (`LeituraSemSessaoDaDona`, caça 28/11/2026): o religador espera o aviso de
  // sessão renovada DESTA conta e relê uma vez. Só fica ouvindo depois de uma
  // recusa -- o SIGNED_IN que o supabase-js reanuncia a cada volta ao app não
  // vira uma segunda leitura por cima da recarga por visibilidade.
  const religadorDaLeituraRef = useRef<{
    userId: string;
    religador: ReturnType<typeof criarReligadorDaFila>;
  } | null>(null);
  // De que conta é a última leitura da LISTA que TERMINOU (a mais nova desta
  // instância, deu certo ou falhou). O primeiro `SUBSCRIBED` do canal só relê a
  // lista se esta leitura já terminou: a leitura sai antes de a assinatura
  // confirmar, e o pedido que entra entre as duas não chega por nenhum dos
  // dois caminhos. Confirmando ANTES de ela terminar, a leitura em andamento já
  // é a que vale (reler seria em dobro). Guarda a CONTA, e não um booleano,
  // para a leitura da conta anterior não contar para a que entrou depois.
  const listaLidaPorContaRef = useRef<string | null>(null);
  // Pedidos (trio do código) cujo ÚLTIMO envio de código falhou, com a hora da
  // falha. Some na troca de conta e ao desmontar (a limpeza do efeito abaixo).
  const falhasDoOtpRef = useRef(new Map<string, number>());
  useEffect(() => {
    userIdAtualRef.current = user?.id ?? null;
    const falhasDoOtp = falhasDoOtpRef.current;
    return () => {
      userOrdersAbortControllerRef.current?.abort();
      maisPedidosAbortControllerRef.current?.abort();
      maisPedidosAbortControllerRef.current = null;
      geracaoPaginacaoClienteRef.current += 1;
      carregandoMaisRef.current = false;
      falhasDoOtp.clear();
    };
  }, [user?.id]);

  // De quem é a lista que está na tela agora. Nasce com o usuário da montagem
  // (o estado inicial já leu o cache DELE) e só serve para reconhecer a TROCA de
  // conta no efeito abaixo.
  const contaDaListaRef = useRef<string | null>(user?.id ?? null);

  // Synchronously load cache on mount or when user changes
  useEffect(() => {
    if (isAdmin) return;

    // Mesma regra do fetch: só troca a referência se o conteúdo mudou. Aqui o
    // efeito roda pouco (só quando o usuário muda), mas manter as duas
    // escritas com a mesma disciplina evita que a próxima pessoa reintroduza o
    // loop da PEDIDO-040 por este caminho.
    // Outra conta (ou ninguém): a falha da conta anterior não é desta.
    setOrdersLoadError(null);
    ultimaLeituraDoClienteFalhouRef.current = false;
    const limparEstadoDePaginacaoDaCliente = () => {
      maisPedidosAbortControllerRef.current?.abort();
      maisPedidosAbortControllerRef.current = null;
      geracaoPaginacaoClienteRef.current += 1;
      carregandoMaisRef.current = false;
      idsDePaginasExtrasRef.current.clear();
      paginasAntigasEsgotadasRef.current = false;
      temMaisPedidosDoClienteRef.current = false;
      setTemMaisPedidosDoCliente(false);
      setCarregandoMaisPedidosDoCliente(false);
      setErroCarregarMaisPedidosDoCliente(null);
    };
    if (!user?.id) {
      contaDaListaRef.current = null;
      limparEstadoDePaginacaoDaCliente();
      setOrders((atual) => (atual.length === 0 ? atual : []));
      return;
    }
    // Troca de conta SEM passar por "sem ninguém" (a sessão da A venceu e a B
    // entrou direto): a lista na tela é da A. Se a B não tem cache próprio, o
    // bloco abaixo não escreve nada e os pedidos da A ficariam na tela da B.
    const trocouDeConta = contaDaListaRef.current !== user.id;
    contaDaListaRef.current = user.id;
    if (trocouDeConta) {
      limparEstadoDePaginacaoDaCliente();
    }
    const cacheKey = `ikcous_orders_cache_${user.id}`;
    let substituiu = false;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          const recortado =
            parsed.length > TAMANHO_PAGINA_PEDIDOS_CLIENTE
              ? parsed.slice(0, TAMANHO_PAGINA_PEDIDOS_CLIENTE)
              : parsed;
          substituiu = true;
          setOrders((atual) =>
            valoresIguais(atual, recortado) ? atual : recortado,
          );
        }
      }
    } catch (e) {
      console.error("Error loading cached orders:", e);
    }
    if (trocouDeConta && !substituiu) {
      setOrders((atual) => (atual.length === 0 ? atual : []));
    }
  }, [user?.id, isAdmin]);

  // A leitura DO CLIENTE que está valendo agora (a última a abrir, a que
  // cancelou as anteriores desta instância). Serve a quem pediu para seguir a
  // substituta (`aguardarSubstituta`, abaixo). `controlador` identifica a
  // leitura dona do registro: ela nunca segue a si mesma.
  const leituraVigenteDoClienteRef = useRef<{
    promessa: Promise<Order[]>;
    controlador: AbortController;
    userId: string;
  } | null>(null);

  // Fetch orders for the logged-in user
  const lerPedidosDoCliente = useCallback(
    async (silent = false, aguardarSubstituta = false): Promise<Order[]> => {
      if (!user || !enabled) return [];
      const cacheKey = `ikcous_orders_cache_${user.id}`;
      let hasCache = false;
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          hasCache = true;
        }
      } catch {
        // ignore localStorage issues
      }

      if (userOrdersAbortControllerRef.current) {
        userOrdersAbortControllerRef.current.abort();
      }
      const controlador = new AbortController();
      userOrdersAbortControllerRef.current = controlador;
      const signal = controlador.signal;
      const idsNoInicio = new Set(ordersRef.current.map((pedido) => pedido.id));

      if (!hasCache) {
        setLoading(true);
      }
      try {
        // Prazo da ESPERA da tela: o erro de estouro é uma falha comum, nunca
        // um aborto (o catch abaixo engole aborto em silêncio e devolveria []
        // sem erro e sem "Tentar de novo").
        const { data, error } = await aguardarComPrazo(
          consultarPedidosDoCliente(user.id, signal, silent),
          PRAZO_DA_CONSULTA_DE_PEDIDOS_MS,
          () => erroDeConsultaSemResposta(),
        );

        // A conta mudou enquanto a leitura corria: a resposta é de OUTRA
        // pessoa. Nada dela (lista, cache, erro) pode tocar a conta atual.
        if (userIdAtualRef.current !== (user.id ?? null)) return [];

        if (error) throw error;

        if (data) {
          const temMaisNaPaginaUm =
            data.length > TAMANHO_PAGINA_PEDIDOS_CLIENTE;
          const paginaBruta = temMaisNaPaginaUm
            ? data.slice(0, TAMANHO_PAGINA_PEDIDOS_CLIENTE)
            : data;
          const paginaMapeada = paginaBruta.map((item) =>
            mapOrderFromDB(item as any),
          );
          const idsExtras = idsDePaginasExtrasRef.current;
          if (!temMaisNaPaginaUm) {
            paginasAntigasEsgotadasRef.current = false;
            idsExtras.clear();
          }
          const temMaisEfetivo =
            temMaisNaPaginaUm &&
            !(paginasAntigasEsgotadasRef.current && idsExtras.size > 0);
          const { base: pedidosDaPrimeiraPagina } =
            mesclarPrimeiraPaginaDoCliente(
              ordersRef.current,
              paginaMapeada,
              idsNoInicio,
              temMaisNaPaginaUm,
              idsExtras,
            );
          const snapshotParaCache =
            pedidosDaPrimeiraPagina.length > TAMANHO_PAGINA_PEDIDOS_CLIENTE
              ? pedidosDaPrimeiraPagina.slice(0, TAMANHO_PAGINA_PEDIDOS_CLIENTE)
              : pedidosDaPrimeiraPagina;
          // Uma única serialização (limitada ao teto da 1ª página) para o cache:
          // a comparação de igualdade do estado React abaixo é estrutural e não
          // repete `JSON.stringify`.
          const serializado = JSON.stringify(snapshotParaCache);
          // O updater também confere o estado mais recente do React, inclusive
          // quando o evento e esta resposta são processados no mesmo lote.
          setOrders((atual) => {
            const { lista: mesclados } = mesclarPrimeiraPaginaDoCliente(
              atual,
              paginaMapeada,
              idsNoInicio,
              temMaisNaPaginaUm,
              idsExtras,
            );
            // Mantém a referência quando nada mudou, evitando loops no cliente.
            return valoresIguais(atual, mesclados) ? atual : mesclados;
          });
          temMaisPedidosDoClienteRef.current = temMaisEfetivo;
          ultimaLeituraDoClienteFalhouRef.current = false;
          setTemMaisPedidosDoCliente(temMaisEfetivo);
          // Resposta ok (inclusive com 0 pedidos): a falha anterior acabou.
          setOrdersLoadError(null);
          // E a espera pela sessão, se havia, também.
          if (religadorDaLeituraRef.current?.userId === user.id) {
            religadorDaLeituraRef.current.religador.aoFimDaPassada(false);
          }
          // P-2 (laudo varredura 01/09): o setItem do cache está sob
          // try/catch — localStorage cheio (QuotaExceededError) NÃO é erro
          // de rede nem da leitura: é o armazenamento LOCAL do aparelho
          // estourado. Cair no catch do fetch inteiro dava toast de "Erro
          // ao carregar seus pedidos" com a rede funcionando. Loga e segue:
          // a tela já está atualizada em memória e o cache se renova no
          // próximo fetch que caiba.
          try {
            localStorage.setItem(cacheKey, serializado);
          } catch (e) {
            console.error("Error caching orders (storage full?):", e);
          }
          // Devolve apenas `base` (pedidos efetivamente revalidados na 1ª
          // página + chegados no voo pelo Realtime), nunca `antigosPreservados`
          // stale — assim `OrderDetailsView` dispara a busca pontual para
          // qualquer pedido empurrado para a página 2+.
          return pedidosDaPrimeiraPagina;
        }
        return [];
      } catch (err: any) {
        if (
          err?.name === "AbortError" ||
          err?.message === "Fetch is aborted" ||
          err?.message?.includes("aborted")
        ) {
          // Cancelada por OUTRA leitura da MESMA conta e desta instância (a
          // recarga ao voltar ao app): o `[]` daqui NÃO é "o servidor disse
          // que não há pedido", é "esta leitura saiu de cena". Quem pediu
          // (a ficha do pedido) segue a substituta e devolve o que ELA trouxer
          // -- a ficha não pode dizer "Pedido não encontrado" enquanto a
          // substituta corre. Quem não pediu continua recebendo `[]` na hora.
          // Fora disso (desmonte, troca de conta, nenhuma substituta viva) o
          // `[]` fica como sempre foi.
          //
          // A substituta também pode ser cancelada (a cliente volta ao app de
          // novo) por uma leitura que NÃO pediu para seguir ninguém, e esta
          // devolve `[]` na hora: por isso o laço olha, a cada volta, se a
          // leitura que acabou de terminar ainda era a vigente. Se não era,
          // segue a que a trocou. Cada volta espera uma leitura mais nova que
          // a anterior, e a própria (`controlador`) nunca entra: não há como
          // esperar por si mesma.
          let seguida = leituraVigenteDoClienteRef.current;
          let resultado: Order[] = [];
          while (
            aguardarSubstituta &&
            seguida &&
            seguida.controlador !== controlador &&
            seguida.userId === user.id
          ) {
            resultado = await seguida.promessa.catch((): Order[] => []);
            const maisNova = leituraVigenteDoClienteRef.current;
            if (maisNova === seguida) break;
            seguida = maisNova;
          }
          return resultado;
        }
        // Falha que chegou depois da troca de conta é da conta ANTERIOR.
        if (userIdAtualRef.current !== (user.id ?? null)) return [];
        ultimaLeituraDoClienteFalhouRef.current = true;
        // Vazia sem a sessão da dona: segue como falha (a lista e a cópia
        // ficam), e a releitura sai quando a sessão desta conta voltar.
        if (
          ehLeituraSemSessaoDaDona(err) &&
          religadorDaLeituraRef.current?.userId === user.id
        ) {
          religadorDaLeituraRef.current.religador.aoFimDaPassada(true);
        }
        console.error("Error fetching user orders:", err);
        // Estourou o prazo: larga a requisição pendurada (ela só sai da
        // consulta compartilhada quando não resta ninguém esperando). Aqui e
        // não no estouro: abortar antes faria a consulta rejeitar com
        // AbortError e vencer a corrida contra o erro do prazo.
        if (ehConsultaSemResposta(err)) controlador.abort();
        // A falha FICA registrada (o toast some em segundos): a tela decide —
        // sem pedido em memória mostra "Não conseguimos carregar" com
        // "Tentar de novo"; com pedidos em memória mantém a lista e avisa
        // sem alarde. O `orders` não é tocado aqui: lista que já estava na
        // tela (cache/realtime) nunca é apagada por uma consulta que falhou.
        setOrdersLoadError(MENSAGEM_FALHA_AO_CARREGAR_PEDIDOS);
        // Laudo #2 (P-9): sem internet, a lista do cache JÁ está na tela —
        // chamar aquilo de "Erro" ensina o cliente a desconfiar quando está
        // tudo bem. Diz o fato: offline, mostrando o que está salvo.
        if (!silent) {
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            toast.info("Você está sem internet", {
              description:
                "Mostrando os pedidos salvos neste aparelho. Eles serão atualizados quando a conexão voltar.",
            });
          } else {
            toast.error(
              ehConsultaSemResposta(err)
                ? err.message
                : "Erro ao carregar seus pedidos",
            );
          }
        }
        return [];
      } finally {
        // A recarga silenciosa pode ter assumido a espera da tela.
        if (userOrdersAbortControllerRef.current === controlador) {
          setLoading(false);
          listaLidaPorContaRef.current = user.id;
        }
      }
    },
    [user, enabled],
  );

  // A porta pública: a mesma leitura, mais o registro de qual é a vigente. O
  // registro é gravado logo depois de `lerPedidosDoCliente` devolver a promessa
  // -- isto é, depois do trecho síncrono em que ela cancelou a anterior e antes
  // de qualquer resposta -- então, quando a anterior (cancelada) acordar, a
  // vigente já está aqui. `aguardarSubstituta` é opt-in: só a ficha do pedido
  // precisa distinguir "cancelada" de "confirmou que não existe".
  const fetchUserOrders = useCallback(
    (
      silent = false,
      opcoes?: { aguardarSubstituta?: boolean },
    ): Promise<Order[]> => {
      const promessa = lerPedidosDoCliente(
        silent,
        opcoes?.aguardarSubstituta === true,
      );
      const controlador = userOrdersAbortControllerRef.current;
      if (user && enabled && controlador) {
        leituraVigenteDoClienteRef.current = {
          promessa,
          controlador,
          userId: user.id,
        };
      }
      return promessa;
    },
    [lerPedidosDoCliente, user, enabled],
  );

  // Carrega a próxima página de pedidos antigos da cliente (blocos de 50 + 1
  // sentinela). Deduplica cliques simultâneos, aplica prazo via
  // `aguardarComPrazo`, descarta resposta após troca de conta/desmonte e não
  // regrava o cache do `localStorage` (que permanece limitado à 1ª página).
  const carregarMaisPedidosDoCliente = useCallback(async (): Promise<
    Order[]
  > => {
    if (!user?.id || !enabled || isAdmin) return [];
    if (carregandoMaisRef.current || !temMaisPedidosDoClienteRef.current) {
      return [];
    }

    const userIdNaChamada = user.id;
    const geracaoNaChamada = geracaoPaginacaoClienteRef.current;
    const offset = ordersRef.current.length;
    const controlador = new AbortController();
    maisPedidosAbortControllerRef.current?.abort();
    maisPedidosAbortControllerRef.current = controlador;
    carregandoMaisRef.current = true;
    setCarregandoMaisPedidosDoCliente(true);
    setErroCarregarMaisPedidosDoCliente(null);

    try {
      const resposta = await aguardarComPrazo(
        Promise.resolve(
          iniciarConsultaDoCliente(
            userIdNaChamada,
            controlador.signal,
            offset,
            offset + TAMANHO_PAGINA_PEDIDOS_CLIENTE,
          ),
        ),
        PRAZO_DA_CONSULTA_DE_PEDIDOS_MS,
        () => erroDeConsultaSemResposta(),
      );

      if (
        !resposta.error &&
        Array.isArray(resposta.data) &&
        resposta.data.length === 0 &&
        typeof (supabase as { auth?: { getSession?: unknown } }).auth
          ?.getSession === "function"
      ) {
        await confirmarListaVaziaDaConta(userIdNaChamada);
      }

      if (
        desmontadoRef.current ||
        userIdAtualRef.current !== userIdNaChamada ||
        geracaoPaginacaoClienteRef.current !== geracaoNaChamada
      ) {
        return [];
      }

      if (resposta.error) throw resposta.error;

      if (Array.isArray(resposta.data)) {
        const temMais = resposta.data.length > TAMANHO_PAGINA_PEDIDOS_CLIENTE;
        const paginaBruta = temMais
          ? resposta.data.slice(0, TAMANHO_PAGINA_PEDIDOS_CLIENTE)
          : resposta.data;
        const paginaMapeada = paginaBruta.map((item) =>
          mapOrderFromDB(item as any),
        );
        for (const pedido of paginaMapeada) {
          idsDePaginasExtrasRef.current.add(pedido.id);
        }
        paginasAntigasEsgotadasRef.current = !temMais;
        temMaisPedidosDoClienteRef.current = temMais;
        setTemMaisPedidosDoCliente(temMais);
        setOrders((atual) =>
          anexarPaginaDePedidosDoCliente(atual, paginaMapeada),
        );
        setErroCarregarMaisPedidosDoCliente(null);
        return paginaMapeada;
      }
      return [];
    } catch (err: any) {
      if (
        desmontadoRef.current ||
        userIdAtualRef.current !== userIdNaChamada ||
        geracaoPaginacaoClienteRef.current !== geracaoNaChamada ||
        err?.name === "AbortError" ||
        err?.message === "Fetch is aborted" ||
        err?.message?.includes("aborted")
      ) {
        return [];
      }
      if (ehConsultaSemResposta(err)) controlador.abort();
      console.error("Error loading more user orders:", err);
      setErroCarregarMaisPedidosDoCliente(MENSAGEM_FALHA_CARREGAR_MAIS_PEDIDOS);
      return [];
    } finally {
      if (maisPedidosAbortControllerRef.current === controlador) {
        maisPedidosAbortControllerRef.current = null;
        carregandoMaisRef.current = false;
        if (
          !desmontadoRef.current &&
          geracaoPaginacaoClienteRef.current === geracaoNaChamada
        ) {
          setCarregandoMaisPedidosDoCliente(false);
        }
      }
    }
  }, [user, enabled, isAdmin]);

  // Leitura síncrona do estado de truncamento da 1ª página logo após o
  // `await fetchUserOrders(...)` (sem depender de um re-render intermediário).
  const verificarSeTemMaisPedidosDoCliente = useCallback(
    () =>
      temMaisPedidosDoClienteRef.current &&
      !ultimaLeituraDoClienteFalhouRef.current,
    [],
  );

  // Load orders with pagination (Admin) - Optimized
  const loadOrders = useCallback(
    async (
      page = 0,
      pageSize = 20,
      statusFilter?: string,
      searchQuery?: string,
      startDate?: string,
      endDate?: string,
      silent = false,
      paymentStatus?: string,
      canal?: string,
    ) => {
      if (!enabled) return { orders: [], total: 0 };

      // Texto literal em memória: o realtime compara cupom/rastreio aqui.
      // Escape de LIKE só na RPC, inclusive quando esta consulta é repetida.
      const busca = normalizarTextoDeBuscaDoPainel(searchQuery || "");
      // Guarda a consulta para a reconexao poder repetir ESTA pagina e ESTE
      // filtro em vez de jogar a lojista para a pagina 1 (PEDIDO-030, #83).
      ultimaConsultaAdminRef.current = [
        page,
        pageSize,
        statusFilter,
        busca,
        startDate,
        endDate,
        silent,
        paymentStatus,
        canal,
      ];

      if (adminOrdersAbortControllerRef.current) {
        adminOrdersAbortControllerRef.current.abort();
      }
      const controlador = new AbortController();
      adminOrdersAbortControllerRef.current = controlador;
      // Uma leitura nova já nasce depois dos eventos que invalidaram a anterior.
      recarregarAdminDepoisDoVooRef.current = false;
      const signal = controlador.signal;
      const idsNoInicio = new Set(ordersRef.current.map((pedido) => pedido.id));
      // Quem o realtime já tinha inserido quando esta leitura saiu: a resposta
      // o conta; só os que entrarem DEPOIS precisam ser somados ao total.
      const inseridosNoInicio = new Set(idsInseridosPeloRealtimeRef.current);
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();

      try {
        if (!silent) {
          setLoading(true);
        }

        const query = (supabase.rpc as any)("get_admin_orders_paged", {
          p_search: prepararTextoDeBuscaDoPainel(searchQuery || ""),
          p_status: statusFilter || "all",
          p_start_date: startDate || "",
          p_end_date: endDate || "",
          p_page: page,
          p_page_size: pageSize,
          // Achado 10 do laudo (29/08): o filtro de pagamento passa a
          // filtrar NO BANCO (migration 20261028000000) — contagem e dados.
          p_payment_status: paymentStatus || "all",
          // C4.4: o chip "Balcão" também filtra NO BANCO (`p_canal` em
          // `get_admin_orders_paged`, migration 20261163000000, C1.4).
          p_canal: canal || "all",
        }).abortSignal(signal);

        // Prazo da ESPERA da tela: o erro de estouro é uma falha comum, nunca
        // um aborto (o catch abaixo engole aborto em silêncio e devolveria a
        // lista vazia sem erro e sem "Tentar de novo"). `rpc` devolve um
        // "thenable", não uma Promise: sem o `Promise.resolve` o tipo do
        // retorno vira `unknown`.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(query),
          PRAZO_DA_LISTA_DO_PAINEL_MS,
          () => erroDeConsultaSemResposta(),
        );

        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) {
          return { orders: [], total: 0 };
        }

        if (error) throw error;

        if (data) {
          const orderData = data.data || [];
          const respostaMapeada: Order[] = orderData.map((item: any) =>
            mapOrderFromDB(item),
          );
          const totalCount =
            (Number(data.total_count) || 0) +
            contarInseridosNoVoo(
              respostaMapeada,
              inseridosNoInicio,
              idsInseridosPeloRealtimeRef.current,
            );

          // Só a página 1 recebe pedido novo do realtime (e só ela é cortada).
          const limiteDaPagina =
            page === 0 && pageSize > 0 ? pageSize : undefined;
          // Recarga silenciosa (INSERT em página 2+, UPDATE de outro pedido,
          // reconexão ou volta da aba): mantém na página o cartão cuja janela
          // de ação está aberta agora, para o diálogo não desmontar no meio.
          const pedidosSeguros = silent
            ? pedidosQueNaoSaemDaPaginaRef.current?.()
            : undefined;
          const mappedOrders = mesclarPedidosDaConsulta(
            ordersRef.current,
            respostaMapeada,
            idsNoInicio,
            limiteDaPagina,
            pedidosSeguros,
          );
          setOrders((atual) =>
            mesclarPedidosDaConsulta(
              atual,
              mappedOrders,
              idsNoInicio,
              limiteDaPagina,
              pedidosSeguros,
            ),
          );
          setTotalOrders(totalCount);

          cachedAdminOrders = mappedOrders;
          cachedAdminTotalOrders = totalCount;
          setErroDaListagem(null);

          return { orders: mappedOrders, total: totalCount };
        }
        return { orders: [], total: 0 };
      } catch (err: any) {
        if (
          err?.name === "AbortError" ||
          err?.message === "Fetch is aborted" ||
          err?.message?.includes("aborted") ||
          // Consulta já substituída por outra (troca de filtro): o prazo
          // dela estourando não é falha da lista que está na tela.
          signal.aborted ||
          geracaoAdmin !== lerGeracaoDosCachesDeAdmin()
        ) {
          return { orders: [], total: 0 };
        }
        console.error("Error loading orders:", err);
        // Estourou o prazo: larga a requisição pendurada. Aqui e não no
        // estouro: abortar antes faria a consulta rejeitar com AbortError e
        // vencer a corrida contra o erro do prazo.
        if (ehConsultaSemResposta(err)) controlador.abort();
        setErroDaListagem(
          "Não conseguimos carregar os pedidos agora. Seus pedidos não sumiram.",
        );
        // Recarga silenciosa evita só o toast; a falha permanece na tela.
        if (!silent) {
          toast.error(
            ehConsultaSemResposta(err)
              ? err.message
              : "Erro ao carregar pedidos",
          );
        }
        return { orders: [], total: 0 };
      } finally {
        // Só a consulta mais nova desliga o carregando: a cancelada termina
        // DEPOIS de a nova ligá-lo e o apagaria (a lista do filtro antigo
        // apareceria como se fosse o resultado novo).
        if (adminOrdersAbortControllerRef.current?.signal === signal) {
          adminOrdersAbortControllerRef.current = null;
          setLoading(false);
          listaLidaPorContaRef.current = userIdAtualRef.current;
          const precisaRecarregar = recarregarAdminDepoisDoVooRef.current;
          recarregarAdminDepoisDoVooRef.current = false;
          // O pedido ausente pode vir no retrato antigo. Relê só DEPOIS dele,
          // para a resposta atrasada não sobrescrever a recarga corretiva.
          if (
            precisaRecarregar &&
            !signal.aborted &&
            geracaoAdmin === lerGeracaoDosCachesDeAdmin()
          ) {
            if (debounceRecarregarInsertRef.current) {
              clearTimeout(debounceRecarregarInsertRef.current);
            }
            debounceRecarregarInsertRef.current = setTimeout(() => {
              debounceRecarregarInsertRef.current = null;
              recarregarAposReconexaoRef
                .current({ silencioso: true })
                .catch(() => {});
            }, DEBOUNCE_RECARREGAR_INSERT_MS);
          }
        }
      }
    },
    [enabled],
  );

  /** Consulta independente: não troca a página, o cache ou a recarga da tela. */
  const buscarPedidosDoFiltroParaExportar = useCallback(
    async ({
      statusFilter,
      searchQuery,
      startDate,
      endDate,
      paymentStatus,
      canal,
    }: {
      statusFilter?: string;
      searchQuery?: string;
      startDate?: string;
      endDate?: string;
      paymentStatus?: string;
      canal?: string;
    }): Promise<Order[]> => {
      const PAGE_SIZE = 100;
      const MAX_ORDERS = 5000;
      // A leitura é por CHAVE, não por posição. A RPC pagina por OFFSET, e
      // duas mudanças no meio da leitura que se anulam no total (um pedido
      // já lido sai do filtro, outro entra mais abaixo) faziam a lista subir
      // uma casa: o pedido da fronteira não era lido por página nenhuma e o
      // arquivo saía com o total certo e um pedido trocado. Agora cada página
      // pede o que vem a partir da data do último pedido lido (`p_end_date`,
      // inclusivo, na ordem created_at desc, id da RPC) — a data como o banco
      // devolveu, com microssegundos e fuso: passar por `Date` cortaria para
      // milissegundos. A posição (`p_page`) só anda DENTRO de um mesmo
      // instante maior que a página (importação, lote), ordenado pelo id.
      // Com a chave inclusiva, uma página cheia que relê K pedidos deixa
      // no máximo PAGE_SIZE - K já lidos na próxima fronteira (se a data
      // mudar). Se a data não mudar, a página seguinte avança pelo offset
      // e não relê a atual. Assim, com o filtro estável, cada par de páginas
      // cheias soma pelo menos PAGE_SIZE pedidos novos, mesmo com empates.
      // A folga cobre a confirmação final por página curta ou vazia.
      const MAX_PAGES = 2 * Math.ceil(MAX_ORDERS / PAGE_SIZE) + 2;
      const pedidos: Order[] = [];
      const ids = new Set<string>();
      let totalEsperado: number | undefined;
      let chave: string | undefined;
      let paginaNaChave = 0;

      for (let page = 0; page < MAX_PAGES; page += 1) {
        // Prazo POR PÁGINA: rede "pendurada" conecta e não responde, e sem ele
        // o botão do CSV ficava em "Gerando CSV..." para sempre. Estourou, o
        // laço para aqui e nenhum arquivo parcial sai.
        const { data, error } = await aguardarComPrazo(
          // `rpc` devolve um "thenable", nao uma Promise: sem isto o tipo
          // do retorno vira `unknown`.
          Promise.resolve(
            (supabase.rpc as any)("get_admin_orders_paged", {
              p_search: prepararTextoDeBuscaDoPainel(searchQuery || ""),
              p_status: statusFilter || "all",
              p_start_date: startDate || "",
              // A chave nunca passa do fim do período: é a data de um pedido
              // que já estava dentro dele.
              p_end_date: chave ?? (endDate || ""),
              p_page: paginaNaChave,
              p_page_size: PAGE_SIZE,
              // A RPC filtra tanto os dados quanto a contagem por pagamento.
              p_payment_status: paymentStatus || "all",
              // C4.4: sem isto, o CSV exportaria um filtro diferente do que
              // está na tela quando o chip "Balcão" está ligado — mesma
              // classe de defeito que o comentário acima já cobre para
              // pagamento.
              p_canal: canal || "all",
            }),
          ),
          PRAZO_DA_PAGINA_DO_CSV_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_CSV_CONEXAO_LENTA),
        );
        if (error) throw error;

        const total = Number(data?.total_count);
        const linhas = data?.data;
        if (total > MAX_ORDERS) {
          // `code` deixa a tela mostrar esta frase (a única que a lojista
          // resolve sozinha) sem comparar texto.
          throw Object.assign(
            new Error(
              "O CSV permite até 5000 pedidos. Reduza o período do filtro.",
            ),
            { code: "CSV_PEDIDOS_DEMAIS" },
          );
        }
        if (!Number.isInteger(total) || total < 0 || !Array.isArray(linhas)) {
          throw new Error(
            "Não foi possível consultar o filtro completo. Tente de novo.",
          );
        }
        // O total que vale é o da PRIMEIRA página (o filtro inteiro): as
        // seguintes contam só o que vem a partir da chave. Pedido que entrou
        // ou saiu do filtro no trecho ainda não lido desencontra a conta no
        // fim e vira "incompleta" — nunca um arquivo com um pedido trocado.
        totalEsperado ??= total;
        let novos = 0;
        for (const linha of linhas) {
          const pedido = mapOrderFromDB(linha);
          // A chave é inclusiva: o último lido (e quem empata com ele) volta.
          if (ids.has(pedido.id)) continue;
          ids.add(pedido.id);
          pedidos.push(pedido);
          novos += 1;
        }
        // A conta só fecha o arquivo quando a página veio INCOMPLETA (acabou
        // o filtro). Página cheia com a conta batendo pode ser um pedido que
        // entrou no trecho já percorrido escondendo o mais antigo: lê a
        // seguinte, que confere (revisão 27/11; custa no máximo 1 chamada).
        if (pedidos.length === totalEsperado && linhas.length < PAGE_SIZE) {
          return pedidos;
        }
        if (linhas.length === 0 || pedidos.length > totalEsperado) break;
        const ultimaData = linhas[linhas.length - 1]?.created_at;
        if (typeof ultimaData !== "string" || ultimaData === "") break;
        // Página sem nada novo só é legítima numa situação: a 1ª leitura de
        // uma chave nova, cheia, toda no mesmo instante (o empate inteiro já
        // tinha vindo). Fora disso a resposta não anda: para, sem laço.
        const aindaNoEmpate = ultimaData === chave;
        if (
          novos === 0 &&
          (linhas.length < PAGE_SIZE || !aindaNoEmpate || paginaNaChave > 0)
        ) {
          break;
        }
        if (aindaNoEmpate) {
          paginaNaChave += 1;
        } else {
          chave = ultimaData;
          paginaNaChave = 0;
        }
      }
      throw new Error(
        "A consulta de pedidos ficou incompleta. Reduza o período e tente de novo.",
      );
    },
    [],
  );

  // Wrapper for backward compatibility
  const fetchOrders = useCallback(
    async (limitCount?: number) => {
      return loadOrders(0, limitCount || 50);
    },
    [loadOrders],
  );

  /**
   * Referência PRÓPRIA de pedidos cancelados — Task 5, BLOQUEIA 1 da
   * revisão de 26/08/2026: os baldes de mercadoria ("esperando o produto
   * voltar") e de dinheiro ("estorno devido") em AdminOrdersView.tsx
   * precisam enxergar TODO pedido cancelado da loja, não só a página que o
   * filtro/busca/período/paginação da tela principal trouxe. `filter` da
   * tela nasce "open" (exclui `cancelled`) — se os baldes dependessem de
   * `orders`, o painel nunca montaria no estado padrão da tela.
   *
   * Consulta PRÓPRIA, com filtro FIXO (`p_status: "cancelled"`), sem busca
   * e sem período — a mesma RPC `get_admin_orders_paged`, com um
   * `AbortController` independente do de `loadOrders` (cancelar uma
   * consulta não pode abortar a outra). Pagina até cobrir `total_count`:
   * uma única chamada com `p_page_size` fixo perderia pedido cancelado além
   * do primeiro lote assim que a loja passar dos ~72 de hoje (achado
   * 20/08/2026, docstring de `filter` acima).
   */
  const cancelledOrdersAbortControllerRef = useRef<AbortController | null>(
    null,
  );
  const [pedidosCancelados, setPedidosCancelados] = useState<Order[]>([]);
  const [carregandoPedidosCancelados, setCarregandoPedidosCancelados] =
    useState(false);
  /**
   * Achados B e D da revisão de 26/08/2026 (rodada 4, BLOQUEIA): erro
   * engolido pela RPC (o `catch` abaixo — SEM toast e sem propagar, isso
   * continua certo, não pode derrubar a lista principal) e truncagem pelo
   * teto de páginas (`MAX_PAGES`, abaixo — o teto em si está certo, não foi
   * mexido) têm o MESMO efeito na tela: `pedidosCancelados` fica menor que
   * a realidade. Sem sinal nenhum, os dois containers de
   * AdminOrdersView.tsx (que só renderizam com `lista.length > 0`)
   * desaparecem exatamente como desapareceriam se não houvesse pedido
   * nenhum pendente — a lojista lia "nada pendente" quando a verdade era
   * "não sei". Este flag é a diferença entre as duas leituras.
   */
  const [pedidosCanceladosIncompleto, setPedidosCanceladosIncompleto] =
    useState(false);

  // pedidos-4 (migration 20261164000000; regra refeita na 20261380000000):
  // cancelados com cancelamento ANTERIOR à janela de 90 dias que AINDA têm
  // pendência real (dinheiro a devolver ou mercadoria que não voltou) — o
  // número que o servidor devolve em 'fora_da_janela'; cancelado antigo sem
  // nada a fazer não é contado. Sem ele, o recorte de 90 dias esconderia
  // pendência antiga (estorno devido, mercadoria a voltar) em silêncio — e a
  // lista de cancelados é lista de PENDÊNCIAS: o BLOQUEIA da revisão de 17/09 foi
  // exatamente sobre pendência invisível. O dropdown de alertas
  // (AlertasCancelados) mostra o número e oferece a varredura completa
  // (`buscarTambemCanceladosAntigos`, abaixo).
  const [canceladosForaDaJanela, setCanceladosForaDaJanela] = useState(0);

  // useOrders-1417 (revisão de 15/09/2026): espelho SÓ-LEITURA de
  // `pedidosCancelados` num ref — a janela anti-redundância abaixo precisa
  // devolver o último resultado conhecido de dentro de uma função estável
  // (`fetchPedidosCancelados`, `useCallback([enabled])`), e ler o STATE
  // direto ali prenderia essa closure ao valor de quando a função foi
  // criada. `pedidosCancelados` muda por TRÊS setters diferentes (o fetch
  // abaixo, `confirmarRetornoDoProduto` e `registrarPagamentoRecebido`) —
  // espelhar pelo valor renderizado, não pelo setter, é o que garante que
  // o cache devolvido aqui reflete os três.
  const pedidosCanceladosRef = useRef<Order[]>(pedidosCancelados);
  // Espelho de `orders` para decisões fora do ciclo de render (realtime).
  const ordersRef = useRef<Order[]>(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  const idsInseridosPeloRealtimeRef = useRef<Set<string>>(new Set());
  // `enabled` lido por callbacks agendados (setTimeout/encadeamento), que
  // senão veriam o valor do render em que foram criados.
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useEffect(() => {
    pedidosCanceladosRef.current = pedidosCancelados;
  }, [pedidosCancelados]);

  /**
   * useOrders-1417 (achado da revisão de 15/09/2026, incidente real: loja
   * com 87% dos pedidos cancelados): a varredura completa abaixo (paginada,
   * com jsonb_agg de itens e endereço por pedido na RPC) repetia por
   * INTEIRO a cada ativação da aba de Pedidos
   * (`AdminOrdersView.tsx`, efeito `[active, fetchPedidosCancelados]`) e a
   * cada cancelamento — e cancelar pelo PRÓPRIO painel dispara esta função
   * DUAS vezes quase ao mesmo tempo: a chamada direta de `updateOrderStatus`
   * e o eco do próprio realtime chegando pelo canal (`handleRealtimeUpdate`)
   * logo em seguida.
   *
   * RODADA DE CORREÇÃO (15/09/2026, achados BLOQUEIA 1 e 2): a primeira
   * versão daqui suprimia por RELÓGIO uma chamada disparada por um EVENTO
   * — nunca agendava releitura nenhuma depois, então a defasagem virava
   * ILIMITADA (não 5s) sempre que a chamada suprimida era o ÚNICO gatilho
   * daquele evento; e reaproveitava cegamente uma busca já em voo, o que
   * devolvia, por construção, um retrato de ANTES de qualquer evento que
   * chegasse DURANTE o voo (a busca já tinha saído para o servidor antes
   * dele acontecer). O mecanismo agora tem três peças:
   *
   *   1. GATILHO (`gatilhoCanceladosSeqRef`): um contador que só avança
   *      quando este hook FICA SABENDO de uma escrita que muda quem entra
   *      nos baldes — `updateOrderStatus` cancelando (achado local) e
   *      `handleRealtimeUpdate` recebendo um pedido cancelado que este
   *      hook NÃO tinha acabado de cancelar ele mesmo (achado remoto —
   *      `pedidosCanceladosLocalmenteRef`, abaixo, é o que distingue eco
   *      de evento novo). Cada busca em voo grava, ao nascer, o valor do
   *      gatilho NAQUELE INSTANTE (`buscaCanceladosVooIniciadoNoGatilhoRef`)
   *      — é a garantia de que ela já saiu para o servidor DEPOIS de tudo
   *      que se sabia até ali.
   *   2. VOO SUJO (`dispararOuEncadearBuscaCancelados`, dentro da função):
   *      uma chamada só reaproveita a busca em voo se o gatilho DELA já
   *      estava coberto quando o voo começou (`meuGatilho <=
   *      vooIniciadoNoGatilho`) — é exatamente o caso do par
   *      cancelamento-local + eco, que pedem o MESMO gatilho. Um gatilho
   *      mais novo que o início do voo (outro cancelamento acontecendo
   *      DURANTE ele) encadeia: espera o voo atual assentar e dispara
   *      EXATAMENTE MAIS UMA varredura — nunca uma fila — resolvendo quem
   *      esperava com o resultado dela, não com o do voo velho.
   *   3. RELEITURA DE ARRASTO (`agendarReleituraDeArrasto`): a janela de
   *      5s (`JANELA_ANTI_REDUNDANCIA_MS`) continua servindo o último
   *      resultado sem RPC — mas só quando o gatilho de quem chama já
   *      estava coberto pela ÚLTIMA busca concluída
   *      (`ultimaBuscaCanceladosCobriuAteGatilhoRef`); e, sempre que
   *      suprime, agenda (no máximo uma vez por janela) uma releitura para
   *      o instante em que ela expira. Isto fecha o caso que nem o gatilho
   *      alcança: uma escrita que o hook não vê (`registrar_estorno_manual`,
   *      chamada direto de AdminOrdersView.tsx, sem passar por
   *      `updateOrderStatus` nem pelo canal) — a defasagem passa a ter
   *      teto de `JANELA_ANTI_REDUNDANCIA_MS`, nunca mais ilimitada.
   *
   * Desde a frente pedidos-4 (migration 20261164000000) a consulta NÃO é
   * mais a get_admin_orders_paged: a varredura fala com a RPC enxuta
   * própria get_admin_orders_cancelados_recentes, que recorta pela data do
   * CANCELAMENTO (não pela de criação — o BLOQUEIA da revisão de 17/09:
   * pedido criado há 100 dias e cancelado ontem não pode sumir da lista)
   * e devolve só as colunas que o painel lê, com `fora_da_janela`
   * contando quem ficou fora da janela. O laço de paginação e o teto de
   * páginas continuam travados por teste com igualdade exata
   * (tests/front/cancelar-enviado-otimista-marca-que-precisa-devolver.test.tsx
   * e tests/front/use-orders-cancelados-janela-de-tempo.test.tsx). Só o
   * SUCESSO grava o instante/gatilho da última busca: uma
   * falha (achado B, abaixo) não pode virar cache — a próxima chamada tem
   * que tentar de novo, não repetir a lista vazia/incompleta pela janela
   * inteira.
   */
  const buscaCanceladosEmVooRef = useRef<Promise<Order[]> | null>(null);
  const buscaCanceladosVooIniciadoNoGatilhoRef = useRef(0);
  const gatilhoCanceladosSeqRef = useRef(0);
  const ultimaBuscaCanceladosConcluidaEmRef = useRef(0);
  const ultimaBuscaCanceladosCobriuAteGatilhoRef = useRef(0);
  const releituraDeArrastoAgendadaRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const JANELA_ANTI_REDUNDANCIA_MS = 5000;
  /**
   * IDs cancelados por ESTE hook (via `updateOrderStatus`, abaixo) cujo eco
   * do próprio realtime ainda não voltou. `handleRealtimeUpdate` consulta
   * este mapa para saber se um pedido "cancelled" que chegou pelo canal é o
   * eco do que ele mesmo acabou de fazer (não é gatilho novo — o bump já
   * aconteceu em `updateOrderStatus`) ou um cancelamento genuinamente de
   * fora (cliente, outra sessão admin — É gatilho novo). Sem isto não dá
   * para diferenciar os dois só olhando o payload do realtime.
   *
   * Ressalva da revisão de useOrders-1417 (tarefa
   * useOrders-cancelados-janela-e-colunas): a versão anterior era um
   * `Set<string>` que NUNCA expirava. Se o eco de verdade se perdesse
   * (canal caiu, mensagem descartada), a entrada ficava aqui para sempre —
   * e o PRÓXIMO evento "cancelled" para aquele MESMO id, ainda que fosse um
   * cancelamento genuinamente novo (reaberto e cancelado de novo por outra
   * sessão), era consumido como se fosse aquele eco velho: o gatilho não
   * avançava, e um cancelamento real podia ficar servido do cache da janela
   * anti-redundância como se nada tivesse mudado. Guardar o INSTANTE em que
   * cada id entrou (`Map<string, number>`, valor = `Date.now()`) deixa
   * `handleRealtimeUpdate` tratar uma entrada mais velha que
   * `ECO_CANCELAMENTO_LOCAL_EXPIRACAO_MS` como se não existisse — o evento
   * conta como gatilho normal, igual a qualquer cancelamento de fora.
   */
  const pedidosCanceladosLocalmenteRef = useRef<Map<string, number>>(new Map());
  const ECO_CANCELAMENTO_LOCAL_EXPIRACAO_MS = 30000;
  /**
   * Ressalva 'b' da revisão (useOrders-cancelados-janela-e-colunas): o
   * cleanup de desmonte (abaixo, perto de `cancelledOrdersAbortControllerRef`)
   * já cancelava a requisição EM VOO e a releitura de arrasto — mas não a
   * TERCEIRA forma de religar depois do desmonte: o "voo sujo" de
   * `dispararOuEncadearBuscaCancelados`, que encadeia
   * `.catch(() => {}).then(() => dispararOuEncadearBuscaCancelados(...))`
   * sobre o voo em curso. Esse `.then` roda DEPOIS do voo assentar, sem
   * checar se o componente ainda existe, e cria um `AbortController` NOVO —
   * uma chamada de rede a mais depois que ninguém olha para o resultado, e
   * um `setPedidosCancelados` numa instância morta. Esta flag é checada
   * ali antes de religar.
   */
  const desmontadoRef = useRef(false);
  // O finally e o desmonte podem encerrar a mesma marca: desmarcar é idempotente.
  const operacoesSensiveisRef = useRef(new Set<() => void>());
  const iniciarOperacaoSensivel = useCallback((motivo: string) => {
    const desmarcar = marcarOperacaoSensivel(motivo);
    const fim = () => {
      desmarcar();
      operacoesSensiveisRef.current.delete(fim);
    };
    operacoesSensiveisRef.current.add(fim);
    return fim;
  }, []);
  // pedidos-4: modo "buscar também os antigos" — quando o lojista pede, a
  // varredura passa a ir SEM janela (p_dias null) e FICA assim (sticky):
  // depois que ele pediu a lista completa, servir de novo a recortada
  // esconde justamente o que ele já sabe que existe.
  const varreduraSemJanelaRef = useRef(false);

  const fetchPedidosCancelados = useCallback(
    async (forcar = false): Promise<Order[]> => {
      if (!enabled) return [];
      if (forcar) gatilhoCanceladosSeqRef.current += 1;

      const executarBusca = async (): Promise<Order[]> => {
        if (cancelledOrdersAbortControllerRef.current) {
          cancelledOrdersAbortControllerRef.current.abort();
        }
        const controller = new AbortController();
        cancelledOrdersAbortControllerRef.current = controller;
        const signal = controller.signal;

        // O gatilho que este voo passa a cobrir é o que valia quando ELE
        // começou (gravado pelo chamador, abaixo, ANTES de chamar isto) —
        // não o de agora: um gatilho que só chegou depois de a RPC já ter
        // saído não está coberto por esta resposta, mesmo que ela só volte
        // depois dele.
        const gatilhoNoInicio = buscaCanceladosVooIniciadoNoGatilhoRef.current;
        const PAGE_SIZE = 200;
        // Teto de segurança contra loop sem fim se `total_count` vier
        // inconsistente — não contra loja real: 25 * 200 = 5000 pedidos
        // cancelados.
        const MAX_PAGES = 25;

        setCarregandoPedidosCancelados(true);
        try {
          let page = 0;
          const acumulado: Order[] = [];
          // A RPC pagina por POSIÇÃO: um cancelamento entre duas páginas empurra
          // a lista e o último de uma volta no começo da seguinte. Id já visto
          // não entra de novo (o painel somava o pedido e o dinheiro em dobro).
          const idsVistos = new Set<string>();
          let totalCount = 0;
          let foraDaJanela = 0;
          let paginaIncompleta = false;
          do {
            const query = supabase
              .rpc("get_admin_orders_cancelados_recentes", {
                // pedidos-4: a janela é sobre a data do CANCELAMENTO (o
                // servidor resolve pela última linha 'cancelled' do histórico
                // de status — 20261164000000). p_dias null EXPLÍCITO desliga
                // a janela: omitir o argumento recairia no DEFAULT 90 do
                // banco, e o "buscar também os antigos" viraria no-op.
                p_dias: varreduraSemJanelaRef.current
                  ? null
                  : JANELA_PEDIDOS_CANCELADOS_DIAS,
                p_page: page,
                p_page_size: PAGE_SIZE,
              })
              .abortSignal(signal);

            // Prazo da ESPERA da tela: cada página tem o mesmo teto da lista
            // principal. Estourou = falha comum (`incompleto = true`) e o voo
            // se solta no `finally`, nunca aborto engolido em silêncio.
            const response = await aguardarComPrazo(
              Promise.resolve(query),
              PRAZO_DA_LISTA_DO_PAINEL_MS,
              () => erroDeConsultaSemResposta(),
            );

            const { data, error } = response;
            if (error) throw error;

            // Returns jsonb: { data, total_count, fora_da_janela }.
            const payload = (data ?? {}) as {
              data?: any[];
              total_count?: number | string;
              fora_da_janela?: number | string;
            };
            const orderData = payload.data || [];
            totalCount = Number(payload.total_count) || 0;
            foraDaJanela = Number(payload.fora_da_janela) || 0;
            let novos = 0;
            for (const item of orderData) {
              const pedido = mapOrderFromDB(item);
              if (idsVistos.has(pedido.id)) continue;
              idsVistos.add(pedido.id);
              acumulado.push(pedido);
              novos += 1;
            }
            // Página CHEIA sem nenhum pedido novo é resposta que não anda:
            // seguir só pediria cópias até o teto. Vira erro (o painel avisa
            // que a lista pode estar incompleta) e nada desta leitura é gravado.
            if (orderData.length >= PAGE_SIZE && novos === 0) {
              throw new Error("Página de cancelados sem pedido novo.");
            }
            // Página que não vem cheia é o fim dos dados: pedir a próxima só
            // devolveria vazio até o teto.
            paginaIncompleta = orderData.length < PAGE_SIZE;
            page += 1;
          } while (
            !paginaIncompleta &&
            acumulado.length < totalCount &&
            page < MAX_PAGES
          );

          setPedidosCancelados(acumulado);
          // Achado D: o teto de páginas pode encerrar o laço antes de cobrir
          // `totalCount` — sem esta linha a lista truncada era gravada como se
          // fosse a íntegra, e a tela não tinha como diferenciar as duas.
          setPedidosCanceladosIncompleto(acumulado.length !== totalCount);
          // pedidos-4: a honestidade do recorte — quem ficou fora da janela é
          // contado pelo servidor ('fora_da_janela') e exposto na tela; com
          // p_dias null o próprio servidor devolve 0.
          setCanceladosForaDaJanela(foraDaJanela);
          // Só grava quando a busca de verdade terminou (sucesso, completa ou
          // truncada) — é o que faz a janela anti-redundância, acima, servir
          // cache só de um resultado que existiu de verdade.
          ultimaBuscaCanceladosConcluidaEmRef.current = Date.now();
          ultimaBuscaCanceladosCobriuAteGatilhoRef.current = gatilhoNoInicio;
          return acumulado;
        } catch (err: any) {
          if (
            err?.name === "AbortError" ||
            err?.message === "Fetch is aborted" ||
            err?.message?.includes("aborted") ||
            signal.aborted
          ) {
            return [];
          }
          // Estourou o prazo: larga a requisição pendurada. Aqui e não no
          // estouro: abortar antes faria a consulta rejeitar com AbortError e
          // vencer a corrida contra o erro do prazo.
          if (ehConsultaSemResposta(err)) controller.abort();
          // SEM toast e sem propagar: esta falha NÃO pode derrubar a lista
          // principal de pedidos, que é o trabalho do dia da lojista (BLOQUEIA
          // 1 da revisão de 26/08/2026). O painel de mercadoria/estorno
          // simplesmente fica sem dado até a próxima tentativa — mas passa a
          // avisar que o que tem (ou a falta) pode não ser a realidade
          // (achado B).
          console.error("Error loading cancelled orders panel:", err);
          setPedidosCanceladosIncompleto(true);
          return [];
        } finally {
          // ANOTADO da revisão de 26/08/2026 (rodada 4) — revisitado na
          // rodada de correção de 15/09/2026 (achado 5): com a trava de "voo
          // sujo" abaixo, nenhuma segunda chamada chega a rodar
          // `executarBusca` enquanto esta está em voo (ela cai no ramo de
          // encadeamento e só invoca `executarBusca` de novo DEPOIS desta
          // assentar) — então este `finally`, na prática, nunca mais compete
          // com uma chamada nova pelo mesmo `setCarregandoPedidosCancelados`.
          // Continua correto (idempotente); só deixou de ser necessário.
          setCarregandoPedidosCancelados(false);
        }
      };

      // Agenda (no máximo uma vez por janela) a releitura que fecha o achado
      // 1: se uma escrita que este hook não enxerga aconteceu ENQUANTO a
      // janela suprimia, esta é a única chance de o painel se corrigir
      // sozinho — sem esperar outro gatilho independente (trocar de aba, um
      // novo cancelamento).
      const agendarReleituraDeArrasto = () => {
        if (releituraDeArrastoAgendadaRef.current) return;
        const restante = Math.max(
          0,
          JANELA_ANTI_REDUNDANCIA_MS -
            (Date.now() - ultimaBuscaCanceladosConcluidaEmRef.current),
        );
        releituraDeArrastoAgendadaRef.current = setTimeout(() => {
          releituraDeArrastoAgendadaRef.current = null;
          // A aba de cancelados pode ter sido desativada enquanto o arrasto
          // esperava: sem esta guarda o timeout furava o `if (!enabled)` da
          // entrada de fetchPedidosCancelados (ressalva da revisão).
          if (!enabledRef.current) return;
          // Gatilho "agora": ao expirar a janela, a próxima leitura tem que
          // valer por qualquer coisa que tenha acontecido nesse meio-tempo,
          // vista pelo hook ou não.
          dispararOuEncadearBuscaCancelados(
            gatilhoCanceladosSeqRef.current,
          ).catch(() => {});
        }, restante);
      };

      const dispararOuEncadearBuscaCancelados = (
        meuGatilho: number,
      ): Promise<Order[]> => {
        if (buscaCanceladosEmVooRef.current) {
          if (meuGatilho <= buscaCanceladosVooIniciadoNoGatilhoRef.current) {
            // O voo em andamento já nasceu sabendo deste gatilho (o par
            // cancelamento-local + eco cai aqui: os dois carregam o MESMO
            // gatilho) — reaproveita, sem pagar RPC de novo.
            return buscaCanceladosEmVooRef.current;
          }
          // Voo sujo: um gatilho mais novo que o início deste voo chegou
          // enquanto ele ainda não voltou — a resposta dele vai ser um
          // retrato de ANTES deste gatilho. Espera o voo atual assentar e
          // dispara EXATAMENTE MAIS UMA varredura (nunca uma fila),
          // resolvendo com o resultado DELA.
          return buscaCanceladosEmVooRef.current
            .catch(() => {})
            .then(() => {
              // Ressalva 'b' da revisão: o componente pode ter desmontado
              // ENQUANTO o voo atual ainda estava em voo — religar aqui
              // criaria um AbortController novo e uma requisição que
              // ninguém mais espera. Devolve o último resultado conhecido
              // em vez de encadear mais uma volta.
              if (desmontadoRef.current) return pedidosCanceladosRef.current;
              return dispararOuEncadearBuscaCancelados(meuGatilho);
            });
        }

        const dentroDaJanela =
          meuGatilho <= ultimaBuscaCanceladosCobriuAteGatilhoRef.current &&
          Date.now() - ultimaBuscaCanceladosConcluidaEmRef.current <
            JANELA_ANTI_REDUNDANCIA_MS;
        if (dentroDaJanela) {
          agendarReleituraDeArrasto();
          return Promise.resolve(pedidosCanceladosRef.current);
        }

        // Um voo REAL começando torna a releitura de arrasto redundante: ela
        // existe para cobrir a janela em que nada mais leu; agora algo leu.
        if (releituraDeArrastoAgendadaRef.current) {
          clearTimeout(releituraDeArrastoAgendadaRef.current);
          releituraDeArrastoAgendadaRef.current = null;
        }
        buscaCanceladosVooIniciadoNoGatilhoRef.current =
          gatilhoCanceladosSeqRef.current;
        const promessa = executarBusca();
        buscaCanceladosEmVooRef.current = promessa;
        promessa.finally(() => {
          // SÓ limpa se ninguém trocou a referência enquanto isto estava em
          // voo — proteção redundante (não há await entre criar e atribuir
          // `promessa` acima), mas barata e evita apagar a promessa de uma
          // chamada mais nova por engano.
          if (buscaCanceladosEmVooRef.current === promessa) {
            buscaCanceladosEmVooRef.current = null;
          }
        });
        return promessa;
      };

      return dispararOuEncadearBuscaCancelados(gatilhoCanceladosSeqRef.current);
    },
    [enabled],
  );

  /**
   * pedidos-4: o "buscar também os antigos" do dropdown de alertas
   * (AlertasCancelados). Liga o modo sem janela (sticky —
   * `varreduraSemJanelaRef`, acima) e avança o gatilho ANTES de chamar:
   * devolver o cache da janela anti-redundância aqui seria responder
   * "já busquei" com justamente a lista recortada que o lojista pediu para
   * completar — o gatilho novo força um voo real.
   */
  const buscarTambemCanceladosAntigos = useCallback(() => {
    varreduraSemJanelaRef.current = true;
    gatilhoCanceladosSeqRef.current += 1;
    return fetchPedidosCancelados();
  }, [fetchPedidosCancelados]);

  // Venda do balcão anulada pela lojista (`useAnularVendaDoBalcao`): a RPC já
  // gravou cancelado + estornado, e a lista muda agora, como no cancelamento
  // pela edge, em vez de esperar o tempo real (que pode atrasar ou se perder).
  // Não mexe em `updatedAt`: a versão do servidor, quando chegar, vale.
  useEffect(() => {
    if (!isAdmin) return;
    return aoAnularVenda((orderId) => {
      const aplicar = (o: Order): Order =>
        o.id === orderId
          ? { ...o, status: "cancelled", paymentStatus: "estornado" }
          : o;
      cachedAdminOrders = cachedAdminOrders
        ? cachedAdminOrders.map(aplicar)
        : cachedAdminOrders;
      setOrders((prev) => prev.map(aplicar));
      gatilhoCanceladosSeqRef.current += 1;
      pedidosCanceladosLocalmenteRef.current.set(orderId, Date.now());
      fetchPedidosCancelados().catch(() => {});
    });
  }, [isAdmin, fetchPedidosCancelados]);

  /**
   * Item 5 da tarefa useOrders-cancelados-janela-e-colunas: o ramo
   * "recarregar" do INSERT (abaixo, em `handleRealtimeInsert`) chamava
   * `recarregarAposReconexaoRef.current` na hora, uma vez por evento — uma
   * rajada de pedidos PIX quase simultâneos (o cenário de loja real que
   * motivou isto) virava uma rajada equivalente de `get_admin_orders_paged`,
   * uma por pedido. Um debounce TRAILING de 400ms (dentro da faixa
   * 300–500ms pedida) faz N eventos dentro da janela pagarem UMA recarga só,
   * disparada depois que a rajada some — timer dedicado, não compartilhado
   * com o da reconexão: aquele vive dentro do efeito de assinatura do
   * realtime (criado/destruído a cada (re)conexão do canal), e esta rotina
   * roda fora dele; compartilhar exigiria içar o timer para fora do efeito
   * de conexão, o que moveria bem mais código do que este achado pede.
   */
  const debounceRecarregarInsertRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const DEBOUNCE_RECARREGAR_INSERT_MS = 400;

  /**
   * Geração do que o tempo real JÁ APLICOU por pedido (id -> quantos UPDATEs
   * não-atrasados chegaram). `updateOrderStatus` anota a geração antes de reler
   * o status no servidor e, na volta, só pinta o status relido se ela não
   * andou: a releitura é um retrato anterior a qualquer evento que chegou
   * enquanto ela estava no ar, e aplicá-la por cima fazia o pedido já
   * "Finalizado" voltar a "Em Trânsito" na tela (o banco estava certo).
   */
  const geracaoDoPedidoNoRealtimeRef = useRef(new Map<string, number>());

  /**
   * Avanços deste painel que ficaram SEM resposta e sem confirmação
   * (id -> etapa pedida e quando). Se a nova tentativa, dentro de
   * `VALIDADE_DA_MARCA_DO_AVANCO_MS`, achar o banco nessa etapa, foi a
   * gravação perdida que passou: `updateOrderStatus` resolve como sucesso (a
   * ficha avisa a cliente) em vez de "mudou". Consumida na primeira vez, para
   * a cliente nunca ser avisada duas vezes do mesmo avanço.
   */
  const avancosSemRespostaRef = useRef(
    new Map<string, { status: OrderStatus; em: number }>(),
  );

  /**
   * Pedidos (da cliente ou do painel) cujo INSERT ainda está consultando o banco
   * (id -> última linha de UPDATE que chegou nesse meio-tempo, ou `null`). Sem isto o
   * UPDATE de um pedido AINDA AUSENTE da lista era descartado, e a consulta —
   * um retrato anterior a ele — entrava velha (o PIX confirmado no meio do
   * voo ficava "aguardando"). A entrada nasce no início do INSERT e sai ao
   * terminar a espera (`finally`), mesmo se o prazo se esgotar.
   */
  const insertsEmVooRef = useRef(new Map<string, any>());

  /**
   * Pedidos que NASCERAM pelo INSERT do realtime nesta sessão (id -> status,
   * pagamento e versão da linha mais nova que chegou, e quando chegou). É o
   * "antes" do aviso do UPDATE (`completarOldDoEvento`) enquanto a lista não
   * tem o pedido: o cartão aprovado na hora manda o UPDATE "pago" com o
   * INSERT ainda buscando a linha completa (ou o pedido não entra na lista
   * por causa do filtro), e o `old` do evento traz só a chave primária. Sem
   * isto o painel dizia "Pedido #N foi atualizado" de uma venda nova já paga.
   * Pedido antigo nunca entra aqui: o aviso dele continua neutro.
   */
  const pedidosNovosDoRealtimeRef = useRef(
    new Map<
      string,
      {
        status: OrderStatus;
        paymentStatus: Order["paymentStatus"];
        updatedAt?: string;
        em: number;
      }
    >(),
  );

  const handleRealtimeInsert = useCallback(
    async (newPayload: any) => {
      // DONO DA CHAMADA, capturado ANTES do await: a conta que estava logada
      // quando o evento chegou. Depois da consulta confere-se contra a conta
      // de AGORA (`userIdAtualRef`), como `fetchUserOrders` já faz.
      const donoNaChamada = user?.id ?? null;
      const emVoo = insertsEmVooRef.current;
      emVoo.set(newPayload.id, null);
      let consulta;
      let updateDoMeioDoVoo: any = null;
      try {
        const leitura = supabase
          .from("marketplace_orders")
          .select(
            "*, items:marketplace_order_items(*, product:produtos(imagem_url, imagem_urls)), address:user_addresses(*)",
          )
          .eq("id", newPayload.id)
          .single();
        consulta = isAdmin
          ? await aguardarComPrazo(
              Promise.resolve(leitura),
              PRAZO_DA_LISTA_DO_PAINEL_MS,
              () => erroDeConsultaSemResposta(),
            )
          : await leitura;
      } catch (erro) {
        if (!isAdmin) throw erro;
      } finally {
        updateDoMeioDoVoo = emVoo.get(newPayload.id) ?? null;
        emVoo.delete(newPayload.id);
      }
      const { data, error } = consulta ?? {};

      // A consulta levou tempo: a cliente pode ter saído, trocado de conta ou
      // a tela pode ter fechado. Nenhum efeito (lista, aviso, consulta
      // compartilhada) pode sair da conta que já não é a desta instância.
      if (desmontadoRef.current || userIdAtualRef.current !== donoNaChamada) {
        return;
      }

      if (isAdmin && (error || !data)) {
        // Relê a lista em vez de inserir dados parciais. Para o aviso, usa o
        // UPDATE capturado por id durante a consulta, mesmo se a memória
        // limitada de pedidos recentes já o descartou.
        if (
          typeof updateDoMeioDoVoo?.status === "string" &&
          !versaoMaisVelhaQueAMemoria(
            newPayload.updated_at,
            updateDoMeioDoVoo.updated_at,
          )
        ) {
          return {
            recarregar: true,
            pedido: {
              status: updateDoMeioDoVoo.status as OrderStatus,
              updatedAt:
                typeof updateDoMeioDoVoo.updated_at === "string"
                  ? updateDoMeioDoVoo.updated_at
                  : undefined,
            },
          };
        }
        // Sem atualização conhecida, o próprio INSERT ainda pode avisar.
        return { recarregar: true };
      }

      if (!error && data) {
        if (!isAdmin && data.user_id !== user?.id) return;
        const newOrderDaConsulta = mapOrderFromDB(data as any);
        // O UPDATE que chegou durante o voo (o pedido ainda não estava na
        // lista para recebê-lo) vale se for mais novo que a consulta. Vale
        // também no painel, ANTES da decisão abaixo: status/pagamento do
        // pedido já mesclado é que dizem se ele entra na visão da lojista.
        const newOrder = updateDoMeioDoVoo
          ? mesclarAtualizacaoRealtime(newOrderDaConsulta, updateDoMeioDoVoo)
          : newOrderDaConsulta;

        if (isAdmin) {
          // useOrders-1508: NÃO existe mais um único "insere sempre" pra
          // admin — `decidirRealtimeInsertAdmin` olha status/busca/período/
          // página da última consulta (`ultimaConsultaAdminRef`) antes de
          // decidir. Ver o docstring dela, acima, para as três saídas.
          const decisao = decidirRealtimeInsertAdmin(
            newOrder,
            ultimaConsultaAdminRef.current,
          );
          if (decisao === "inserir") {
            // Total e lista derivam do MESMO fato: se o pedido já está na
            // lista (eco do realtime, ou o fetch chegou antes), nem a lista
            // nem o total mudam. `ordersRef` espelha `orders` (efeito
            // abaixo) e `idsInseridosPeloRealtimeRef` cobre a janela entre
            // dois eventos do mesmo pedido antes do próximo render.
            const jaNaLista =
              ordersRef.current.some((o) => o.id === newOrder.id) ||
              idsInseridosPeloRealtimeRef.current.has(newOrder.id);
            if (jaNaLista) return { pedido: newOrder };
            idsInseridosPeloRealtimeRef.current.add(newOrder.id);
            // Página 0 tem no máximo `pageSize` pedidos (o 2º da última
            // consulta). O novo entra no topo e o último sai: ele é o
            // primeiro da página 2, que o total (+1, abaixo) já conta — sem
            // o corte a página crescia a cada venda até a próxima recarga.
            // Sem consulta anterior não há tamanho de página a respeitar.
            const tamanhoDaPagina = ultimaConsultaAdminRef.current?.[1];
            setOrders((prev) => {
              if (prev.some((o) => o.id === newOrder.id)) return prev;
              // P-2 (laudo varredura 01/09): SEM gravação de cache aqui —
              // os três updaters de realtime re-serializavam a lista
              // inteira a cada evento (rajada de PIX = rajada de O(n)), e
              // a linha do realtime vem SEM as junções (`items`/`address`)
              // que o fetch traz. O estado EM MEMÓRIA continua sendo
              // atualizado; o cache só se renova no fetch, que roda no
              // mount.
              const lista = inserirPedidoPorData(prev, newOrder);
              if (typeof tamanhoDaPagina !== "number" || tamanhoDaPagina <= 0) {
                return lista;
              }
              // Cartão com a janela de ação aberta fica no fim da página (um
              // a mais) até a janela fechar; o corte seguinte o tira.
              const seguros = pedidosQueNaoSaemDaPaginaRef.current?.();
              return [
                ...lista.slice(0, tamanhoDaPagina),
                ...(seguros?.size
                  ? lista
                      .slice(tamanhoDaPagina)
                      .filter((pedido) => seguros.has(pedido.id))
                  : []),
              ];
            });
            setTotalOrders((total) => total + 1);
          } else if (decisao === "recarregar") {
            // O pedido casa com o filtro/busca/período da lojista, mas ela
            // não está na página 0 — inserir aqui bagunçaria a página que
            // ela está vendo. Repete a última consulta (mesmo mecanismo de
            // `escolherRecargaDeReconexao`) pra trazer o total certo sem
            // mexer na lista visível.
            return { recarregar: true, pedido: newOrder };
          }
          // Mesmo fora da visão atual, o pedido pode gerar um aviso.
          return { pedido: newOrder };
        }

        // Pedido novo da cliente: a consulta em voo (se houver) é um retrato
        // ANTERIOR a ele. Quem pedir depois já tem este pedido na lista
        // (`idsNoInicio`) e, pegando carona nela, o veria sumir. Encerra o
        // compartilhamento: o próximo pedido abre consulta nova; quem já
        // esperava pela antiga continua esperando por ela. Só a cliente do
        // pedido (a guarda de dono está acima).
        if (data.user_id) consultasDoClienteEmVoo.delete(data.user_id);
        setOrders((prev) => {
          if (prev.some((o) => o.id === newOrder.id)) return prev;
          return inserirPedidoPorData(prev, newOrder);
        });
        if (!onRealtimeEventRef.current) {
          // Id estável por pedido: o canal é compartilhado entre telas e cada
          // instância avisaria uma vez; com o mesmo id o sonner funde num só.
          toast.info(`Novo pedido recebido! #${numeroDoPedido(newOrder.id)}`, {
            id: `pedido-novo-${newOrder.id}`,
          });
        }
      }
    },
    [isAdmin, user?.id],
  );

  const handleRealtimeUpdate = useCallback(
    (updatedOrder: any, oldOrder: any) => {
      if (!updatedOrder.id) return;
      // Mesma regra de `mesclarAtualizacaoRealtime`: versão ESTRITAMENTE mais
      // velha que a da tela é descartada e não conta como "chegou mais novo".
      const naTela = ordersRef.current.find(
        (pedido) => pedido.id === updatedOrder.id,
      );
      const tNaTela = Date.parse(naTela?.updatedAt ?? "");
      const tDoEvento = Date.parse(updatedOrder.updated_at);
      const eventoAtrasado =
        Number.isFinite(tNaTela) &&
        Number.isFinite(tDoEvento) &&
        tDoEvento < tNaTela;
      if (!eventoAtrasado) {
        geracaoDoPedidoNoRealtimeRef.current.set(
          updatedOrder.id,
          (geracaoDoPedidoNoRealtimeRef.current.get(updatedOrder.id) ?? 0) + 1,
        );
      }
      const filtro = isAdmin ? ultimaConsultaAdminRef.current?.[2] : undefined;
      const filtroConhecido =
        filtro === "open" || statusConfigByKey.has(filtro as OrderStatus);
      const casaStatus =
        !filtroConhecido ||
        (filtro === "open"
          ? !["cancelled", "delivered"].includes(updatedOrder.status)
          : updatedOrder.status === filtro);
      const jaNaLista = naTela !== undefined;
      // Pedido que o INSERT ainda está consultando (da cliente ou do painel):
      // guarda a linha mais nova para o INSERT aplicar quando o pedido entrar
      // (ver `insertsEmVooRef`). Só guarda UPDATE para pedido com INSERT em voo.
      if (!jaNaLista && insertsEmVooRef.current.has(updatedOrder.id)) {
        const guardado = insertsEmVooRef.current.get(updatedOrder.id);
        const tGuardado = Date.parse(guardado?.updated_at);
        const tChegou = Date.parse(updatedOrder.updated_at);
        const chegouMaisVelho =
          Number.isFinite(tGuardado) &&
          Number.isFinite(tChegou) &&
          tChegou < tGuardado;
        if (!chegouMaisVelho) {
          insertsEmVooRef.current.set(updatedOrder.id, updatedOrder);
        }
      }
      const consultaEmVoo =
        adminOrdersAbortControllerRef.current?.signal.aborted === false;
      // Filtro de PAGAMENTO: se um pedido passa a outro pagamento, o front
      // pode tirá-lo da página, mas o total e a paginação vêm do servidor.
      // `null` conta como "sem_cobranca"; evento sem o novo campo não decide.
      const filtroDePagamento = isAdmin
        ? ultimaConsultaAdminRef.current?.[7]
        : undefined;
      const pagamentoNovoForaDoFiltro =
        Boolean(filtroDePagamento) &&
        filtroDePagamento !== "all" &&
        updatedOrder.payment_status !== undefined &&
        (updatedOrder.payment_status ?? "sem_cobranca") !== filtroDePagamento;
      // O inverso: filtro de PAGAMENTO ligado (qualquer um) e um pedido que NÃO
      // está na lista passou a ter esse pagamento. Com status "Todos" o filtro
      // de status é desconhecido e nenhuma outra condição o enxergava: o
      // pedido recusado/estornado/expirado novo não entrava na lista nem no
      // total até a lojista mexer num filtro. Só vale se o pedido também casa
      // o status da visão (`casaStatus`) e se o pagamento realmente mudou
      // (imagem anterior sem o campo conta como "mudou", como no `saiu...`).
      const entrouNoFiltroDePagamento =
        Boolean(filtroDePagamento) &&
        filtroDePagamento !== "all" &&
        !jaNaLista &&
        casaStatus &&
        updatedOrder.payment_status !== undefined &&
        (updatedOrder.payment_status ?? "sem_cobranca") === filtroDePagamento &&
        oldOrder?.payment_status !== updatedOrder.payment_status;
      // BUSCA ativa e rastreio/cupom (campos que ela olha) mudou: o pedido pode
      // ter entrado ou saído do resultado. Ver o docstring de
      // `atualizacaoPodeMudarOResultadoDaBusca`. Pedido fora da lista só conta
      // se casa o status da visão (como `entrouNoFiltroDePagamento`).
      const buscaPodeTerMudado =
        isAdmin &&
        (jaNaLista || casaStatus) &&
        atualizacaoPodeMudarOResultadoDaBusca(
          ultimaConsultaAdminRef.current?.[3],
          updatedOrder,
          oldOrder,
          ordersRef.current.find((pedido) => pedido.id === updatedOrder.id),
        );
      // Filtro de STATUS específico e um pedido que NÃO está na página carregada
      // (está em outra) passou a outro status: ele sai do recorte sem que a
      // lista o veja, e o total e o "Próximo" ficavam 1 acima até recarregar.
      // O `old` do UPDATE chega só com a chave primária (RLS ligada): quando
      // ele traz o status anterior, vale só quem estava no recorte; sem ele,
      // não há como saber, e o fallback relê para filtro de status sem busca
      // nem pagamento (com eles, o pedido podia nunca ter estado no recorte).
      // O debounce abaixo absorve a rajada. Filtro "todos" nunca entra aqui
      // (`filtroConhecido` falso).
      const statusAnterior: unknown = oldOrder?.status;
      const casavaOFiltroAntes =
        typeof statusAnterior === "string"
          ? filtro === "open"
            ? !["cancelled", "delivered"].includes(statusAnterior)
            : statusAnterior === filtro
          : undefined;
      const saiuDoStatusForaDaPagina =
        isAdmin && filtroConhecido && !casaStatus && !jaNaLista;
      // Com leitura em voo, o agendamento é diferido para depois da resposta.
      const saiuDoRecorteDeStatusFora =
        saiuDoStatusForaDaPagina &&
        !consultaEmVoo &&
        (casavaOFiltroAntes ??
          (!ultimaConsultaAdminRef.current?.[3] &&
            (!filtroDePagamento || filtroDePagamento === "all")));
      // Período (pela criação, não a atualização) e canal podem provar que
      // o pedido nunca esteve no recorte. Campo ausente ou ilegível não é prova.
      const [, , , , inicio, fim, , , canal] =
        ultimaConsultaAdminRef.current ?? [];
      const criadoEm = updatedOrder.created_at;
      const foraDoPeriodo =
        Boolean(inicio || fim) &&
        typeof criadoEm === "string" &&
        Number.isFinite(Date.parse(criadoEm)) &&
        !instanteDentroDoPeriodo(criadoEm, inicio, fim);
      const foraDoCanal =
        Boolean(canal) &&
        canal !== "all" &&
        typeof updatedOrder.canal === "string" &&
        updatedOrder.canal !== canal;
      const pagamentoAnterior = oldOrder?.payment_status;
      const saiuDoFiltroDePagamento =
        pagamentoNovoForaDoFiltro &&
        (jaNaLista ||
          ((totalOrders > ordersRef.current.length || consultaEmVoo) &&
            (!filtroConhecido || casavaOFiltroAntes !== false) &&
            (pagamentoAnterior === undefined ||
              (pagamentoAnterior ?? "sem_cobranca") === filtroDePagamento)));
      // Um único recorte vale para toda releitura da lista, inclusive a
      // agendada para depois da consulta em voo. A mescla local segue abaixo.
      if (!foraDoPeriodo && !foraDoCanal) {
        // A consulta em andamento pode trazer o pedido com o status anterior,
        // mas ele não está na tela para a reconciliação preservar a mudança.
        if (saiuDoStatusForaDaPagina && consultaEmVoo) {
          recarregarAdminDepoisDoVooRef.current = true;
        }
        // A RPC recompõe página e total. O debounce do INSERT absorve rajadas.
        if (
          (filtroConhecido && (casaStatus ? !jaNaLista : jaNaLista)) ||
          saiuDoRecorteDeStatusFora ||
          entrouNoFiltroDePagamento ||
          saiuDoFiltroDePagamento ||
          buscaPodeTerMudado
        ) {
          if (debounceRecarregarInsertRef.current) {
            clearTimeout(debounceRecarregarInsertRef.current);
          }
          debounceRecarregarInsertRef.current = setTimeout(() => {
            debounceRecarregarInsertRef.current = null;
            recarregarAposReconexaoRef
              .current({ silencioso: true })
              .catch(() => {});
          }, DEBOUNCE_RECARREGAR_INSERT_MS);
        }
      }
      setOrders((prev) =>
        prev.flatMap((o) => {
          if (o.id !== updatedOrder.id) return [o];
          return casaStatus
            ? [mesclarAtualizacaoRealtime(o, updatedOrder)]
            : [];
        }),
      );
      // P-2 (laudo varredura 01/09): SEM gravação de cache aqui — mesmo
      // motivo do insert acima (serialização por evento + linha sem
      // junções). O cache se renova no fetch.
      // Achado A da revisão de 26/08/2026 (rodada 4), mesma razão de
      // `updateOrderStatus` acima — mas para a origem que NÃO passa por
      // ele: o cliente cancela o próprio pedido, ou outra sessão admin
      // cancela, e o evento chega por realtime com esta tela aberta. Sem
      // isto, o card "Produtos que ainda não voltaram" também ficava
      // parado até a lojista trocar de aba.
      if (isAdmin && updatedOrder.status === "cancelled") {
        // Rodada de correção de 15/09/2026 (achados 1/2 BLOQUEIA, ver o
        // docstring de `fetchPedidosCancelados`): só soma um gatilho NOVO
        // quando este cancelamento não é o eco do que `updateOrderStatus`
        // acabou de disparar — senão o par local+eco contaria como DOIS
        // gatilhos e pagaria uma varredura extra à toa para o MESMO
        // evento. Um cancelamento que chega só pelo canal (cliente, outra
        // sessão admin) nunca passou por `updateOrderStatus` deste hook, e
        // esse É um gatilho de verdade.
        const marcadoEm = pedidosCanceladosLocalmenteRef.current.get(
          updatedOrder.id,
        );
        // Ressalva 'a' da revisão (useOrders-cancelados-janela-e-colunas):
        // uma marca mais velha que a expiração não conta mais como "eco
        // pendente" — o eco de verdade se perdeu, e este evento É um
        // gatilho novo (mesmo tratamento de quem nunca esteve no mapa).
        const ecoAindaValido =
          marcadoEm !== undefined &&
          Date.now() - marcadoEm < ECO_CANCELAMENTO_LOCAL_EXPIRACAO_MS;
        if (ecoAindaValido) {
          pedidosCanceladosLocalmenteRef.current.delete(updatedOrder.id);
        } else {
          if (marcadoEm !== undefined) {
            pedidosCanceladosLocalmenteRef.current.delete(updatedOrder.id);
          }
          gatilhoCanceladosSeqRef.current += 1;
        }
        fetchPedidosCancelados().catch(() => {});
      }
    },
    [isAdmin, fetchPedidosCancelados, totalOrders],
  );

  const handleRealtimeDelete = useCallback((oldId: string | undefined) => {
    if (oldId) {
      idsDePaginasExtrasRef.current.delete(oldId);
      // P-2 (laudo varredura 01/09): SEM gravação de cache aqui — mesmo
      // motivo do insert/update acima. O cache se renova no fetch.
      setOrders((prev) => prev.filter((o) => o.id !== oldId));
    }
  }, []);

  const ultimaConsultaAdminRef = useRef<ConsultaAdmin | null>(null);
  const fetchUserOrdersRef = useRef(fetchUserOrders);
  /**
   * O que os tres caminhos de reconexao devem recarregar: a consulta pessoal do
   * cliente, ou a paginada do painel na pagina e no filtro em que a lojista
   * estava (PEDIDO-030, #83). Ver `escolherRecargaDeReconexao`.
   */
  const recarregarAposReconexaoRef = useRef<
    (opts?: { silencioso?: boolean }) => Promise<unknown>
  >(() => Promise.resolve());
  const handleRealtimeInsertRef = useRef(handleRealtimeInsert);
  const handleRealtimeUpdateRef = useRef(handleRealtimeUpdate);
  const handleRealtimeDeleteRef = useRef(handleRealtimeDelete);
  const onRealtimeEventRef = useRef(options?.onRealtimeEvent);
  const onReconciliarRef = useRef(options?.onReconciliar);
  const pedidosQueNaoSaemDaPaginaRef = useRef(
    options?.pedidosQueNaoSaemDaPagina,
  );

  useEffect(() => {
    fetchUserOrdersRef.current = fetchUserOrders;
    recarregarAposReconexaoRef.current = escolherRecargaDeReconexao({
      isAdmin,
      fetchUserOrders,
      loadOrders,
      ultimaConsultaAdmin: ultimaConsultaAdminRef.current,
    });
    handleRealtimeInsertRef.current = handleRealtimeInsert;
    handleRealtimeUpdateRef.current = handleRealtimeUpdate;
    handleRealtimeDeleteRef.current = handleRealtimeDelete;
    onRealtimeEventRef.current = options?.onRealtimeEvent;
    onReconciliarRef.current = options?.onReconciliar;
    pedidosQueNaoSaemDaPaginaRef.current = options?.pedidosQueNaoSaemDaPagina;
  });

  // Um religador por conta da cliente (ver `religadorDaLeituraRef`). A
  // releitura é agendada fora do aviso: o supabase-js entrega o evento
  // segurando a própria trava de sessão, e a leitura confere a sessão. O
  // desmonte e a troca de conta encerram a espera e o agendamento pendente.
  useEffect(() => {
    if (!enabled || isAdmin || !user?.id) return;
    const userId = user.id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const religador = criarReligadorDaFila(userId, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void fetchUserOrdersRef.current(true);
      }, 0);
    });
    religadorDaLeituraRef.current = { userId, religador };
    return () => {
      clearTimeout(timer);
      religador.encerrar();
      if (religadorDaLeituraRef.current?.religador === religador) {
        religadorDaLeituraRef.current = null;
      }
    };
  }, [enabled, isAdmin, user?.id]);

  // Realtime subscription for orders
  useEffect(() => {
    if (!enabled || !user?.id) {
      // Nenhuma inscrição vai acontecer nesta montagem — "conectando" aqui
      // mentiria que uma tentativa está em curso. Só o estado LOCAL desta
      // instância muda: como `assinarStatusConexao` nunca chega a rodar
      // neste ramo, nenhuma entrada é criada em `globalConnectionStatus`
      // para este `channelId` por causa desta instância — não há o que
      // `limparStatusConexao` (achado C1, acima) precise desfazer aqui.
      setConnectionStatus("desconectado");
      return;
    }

    const channelId = isAdmin
      ? "admin_order_updates"
      : `order_updates_${user.id}`;
    // Sincroniza esta instância com o estado JÁ conhecido do canal
    // compartilhado (item 5 do pedido: duas telas montadas ao mesmo tempo
    // têm que ler o MESMO estado, não uma cópia própria) e passa a ouvir
    // as próximas mudanças.
    const statusInscricao = assinarStatusConexao(
      channelId,
      setConnectionStatus,
    );
    setConnectionStatus(statusInscricao.statusAtual);
    let isUnmounting = false;
    let isConnecting = false;
    let retryCount = 0;
    // O canal caiu e ainda não voltou a SUBSCRIBED. A recarga do
    // `handleReconnect` roda ANTES de o SDK reabrir o socket (setupRealtime só
    // reaproveita o canal), então o pedido emitido no intervalo só chega por
    // uma recarga feita quando o SUBSCRIBED volta.
    let precisaReconciliar = false;
    // Ainda não vi a PRIMEIRA confirmação do canal nesta montagem. A leitura da
    // lista sai antes de a assinatura confirmar; um pedido que entra entre as
    // duas não chega por nenhum dos caminhos (mesma janela que o contador do
    // menu cobre em `aoMudarOStatusDoCanal`, AdminLayout). Por isso esta
    // confirmação também relê — mas só se a leitura inicial já terminou (ver
    // `listaLidaPorContaRef`). Montagem que entra num canal JÁ confirmado
    // começa em `false`: a leitura dela veio depois da confirmação.
    let confirmacaoInicialPendente = true;
    let reconnectTimeout: ReturnType<typeof setTimeout> | undefined;
    let onlineTimeout: ReturnType<typeof setTimeout> | undefined;

    const bc = criarCanalDeAbas("ikcous_orders_realtime");
    // Listener ÚNICO, anexado independente de liderança (achado C2 da
    // revisão de 26/08/2026 — antes só a aba NÃO-líder ouvia, e só para
    // "order_change"). `processarMensagemBroadcast` decide o que fazer com
    // cada tipo de mensagem; ver o docstring dela, acima, para o porquê de
    // cada ramo.
    // ⚠️ ACHADO B-1 DA REVISÃO DE 26/08/2026, TAPADO PELA METADE — leia antes
    // de mexer. Este `bc` pertence à INSTÂNCIA e é fechado no teardown dela
    // (`bc?.close()`, no fim deste efeito). Mas o CANAL de realtime sobrevive
    // à instância que o criou (`refCount` + debounce de 4 s), e o callback de
    // `channel.subscribe` registrado por ela continua rodando. Resultado: ele
    // chamava `bc.postMessage` num canal já fechado, o que lança
    // `InvalidStateError` — e o `realtime-js` invoca esse callback CRU, sem
    // try/catch, então virava rejeição não tratada em produção. Isso disparava
    // mesmo com ZERO consumidor do estado de conexão.
    //
    // Esta flag para o ESTOURO. Ela NÃO conserta o defeito: a mensagem
    // continua não chegando na segunda aba, que segue mostrando o último
    // status recebido. O conserto de verdade é dar ao canal de aviso o tempo
    // de vida do CANAL, não o da instância — mesma lição do B1 anterior (o
    // estado é por canal; quem publica o estado também tem de ser). Está
    // documentado como ABERTO, e por isso o selo de "Operações ao Vivo" NÃO
    // pode ser ligado a este campo ainda.
    let bcFechado = false;
    // Um ponto só de publicação: qualquer `postMessage` deste efeito passa
    // por aqui, para que a flag acima não dependa de alguém lembrar dela.
    const publicarNoBc = (mensagem: unknown) => {
      if (bcFechado) return;
      bc?.postMessage(mensagem);
    };
    let bcListener: ((event: MessageEvent) => void) | null = null;
    // Esta aba TEM o próprio canal (ou entrou no que a aba já abriu)? Vale para
    // a líder e para a seguidora que não achou quem servisse a tela. Quem tem
    // canal próprio já recebe tudo direto: ignora o repasse das outras abas
    // (senão o aviso tocaria duas vezes) e responde por elas.
    let ligado = false;
    let ultimoStatusRepassado: EstadoConexaoRealtime | undefined;
    // Houve sinal de uma aba servindo esta tela desde a última pergunta?
    let temServidor = false;
    // Repasses já processados (chave -> quando). Com mais de uma aba servindo
    // a mesma tela (cada uma com o soquete dela), o banco entrega o MESMO evento
    // por vários caminhos e esta aba sem canal receberia um repasse de cada.
    const repassesJaVistos = new Map<string, number>();
    let esperaDoServidor: ReturnType<typeof setTimeout> | undefined;
    let reperguntaAoServidor: ReturnType<typeof setInterval> | undefined;
    if (bc) {
      bcListener = (event: MessageEvent) => {
        processarMensagemBroadcast(event.data, channelId, ligado, {
          onEvent: (payload) => {
            temServidor = true;
            // Chave do evento: tipo + pedido + instante do commit + CONTEÚDO
            // da linha. O instante é o da TRANSAÇÃO, igual para todas as
            // mudanças dela (ex.: recusar um pagamento faz 2 UPDATEs do mesmo
            // pedido) — só o conteúdo as distingue. O mesmo evento por dois
            // soquetes chega com payload idêntico, então continua descartado.
            // Sem `commit_timestamp` não há como distinguir: não deduplica.
            const instante = (payload as any)?.commit_timestamp;
            const idDoPedido =
              (payload as any)?.new?.id ?? (payload as any)?.old?.id;
            if (instante && idDoPedido) {
              const chave = `${(payload as any).eventType}:${idDoPedido}:${instante}:${JSON.stringify((payload as any).new)}:${JSON.stringify((payload as any).old)}`;
              const agora = Date.now();
              if (repassesJaVistos.has(chave)) return;
              for (const [k, quando] of repassesJaVistos) {
                if (agora - quando > 60_000) repassesJaVistos.delete(k);
              }
              if (repassesJaVistos.size >= 50) {
                const maisAntiga = repassesJaVistos.keys().next().value;
                if (maisAntiga !== undefined)
                  repassesJaVistos.delete(maisAntiga);
              }
              repassesJaVistos.set(chave, agora);
            }
            onEvent(payload);
          },
          definirStatus: (id, status) => {
            temServidor = true;
            // Cada consumidor precisa receber a reconexão, mesmo que outra
            // instância do hook já tenha atualizado o estado compartilhado.
            const reconectou =
              ultimoStatusRepassado === "reconectando" &&
              status === "conectado";
            ultimoStatusRepassado = status;
            definirStatusConexao(id, status);
            if (reconectou) onReconciliarRef.current?.();
          },
          responderStatusAtual: () => {
            const atual = globalConnectionStatus.get(channelId)?.status;
            if (atual) {
              publicarNoBc({ type: "conn_status", channelId, status: atual });
            }
          },
        });
      };
      bc.addEventListener("message", bcListener);
    }

    const onEvent = async (payload: any) => {
      if (isUnmounting) return;
      const newId = (payload.new as any)?.id;
      const oldId = (payload.old as any)?.id;
      // O `old` do UPDATE chega só com a chave primária (RLS ligada): o "antes"
      // de status/pagamento é o do pedido que a tela JÁ tinha, lido antes de o
      // evento ser mesclado logo abaixo. Pedido que nasceu pelo INSERT desta
      // sessão e ainda não está na lista usa a última linha que chegou dele.
      const novos = pedidosNovosDoRealtimeRef.current;
      const instanteDoEvento = Date.now();
      for (const [id, lembrado] of novos) {
        if (instanteDoEvento - lembrado.em > LEMBRANCA_DO_PEDIDO_NOVO_MS) {
          novos.delete(id);
        }
      }
      let paraOPainel =
        payload.eventType === "UPDATE" && newId
          ? completarOldDoEvento(
              payload,
              ordersRef.current.find((pedido) => pedido.id === newId) ??
                novos.get(newId),
            )
          : payload;
      const lembrarLinhaDoPedidoNovo = (linha: any) => {
        const anterior = novos.get(linha.id);
        if (versaoMaisVelhaQueAMemoria(anterior?.updatedAt, linha.updated_at)) {
          return;
        }
        novos.delete(linha.id);
        if (novos.size >= MAXIMO_DE_PEDIDOS_NOVOS_LEMBRADOS) {
          const maisAntigo = novos.keys().next().value;
          if (maisAntigo !== undefined) novos.delete(maisAntigo);
        }
        novos.set(linha.id, {
          status: linha.status as OrderStatus,
          paymentStatus: (linha.payment_status ??
            null) as Order["paymentStatus"],
          ...(typeof linha.updated_at === "string"
            ? { updatedAt: linha.updated_at }
            : {}),
          em: instanteDoEvento,
        });
      };
      if (payload.eventType === "INSERT" && newId) {
        lembrarLinhaDoPedidoNovo(payload.new);
      } else if (payload.eventType === "UPDATE" && newId && novos.has(newId)) {
        lembrarLinhaDoPedidoNovo(payload.new);
      } else if (payload.eventType === "DELETE" && oldId) {
        novos.delete(oldId);
      }

      console.log(
        "[Realtime] Order change event processed:",
        payload.eventType,
        newId || oldId,
      );

      if (
        payload.eventType === "INSERT" &&
        payload.new &&
        "id" in payload.new
      ) {
        const resultado = await handleRealtimeInsertRef.current(payload.new);
        // Trocar a liderança refaz o efeito, mas não desmonta a tela.
        if (desmontadoRef.current || userIdAtualRef.current !== user.id) return;
        if (isAdmin && onRealtimeEventRef.current) {
          const lembrado = novos.get(newId);
          const naTela = ordersRef.current.find(
            (pedido) => pedido.id === newId,
          );
          let atual: { status: OrderStatus; updatedAt?: string } | undefined =
            resultado?.pedido;
          if (
            lembrado &&
            (!atual ||
              versaoMaisVelhaQueAMemoria(lembrado.updatedAt, atual.updatedAt))
          ) {
            atual = lembrado;
          }
          if (
            naTela &&
            !versaoMaisVelhaQueAMemoria(atual?.updatedAt, naTela.updatedAt)
          ) {
            atual = naTela;
          }
          // Preserva o INSERT (inclusive a regra de pagamento), mas o aviso
          // precisa do status mais recente, não do status de quando nasceu.
          if (atual) {
            paraOPainel = {
              ...payload,
              new: { ...payload.new, status: atual.status },
            };
          }
        }
        if (resultado?.recarregar) {
          // Uma rajada de INSERTs divide o mesmo timer. A recarga só atualiza
          // a lista; não reemite o INSERT nem repete o aviso abaixo.
          if (debounceRecarregarInsertRef.current) {
            clearTimeout(debounceRecarregarInsertRef.current);
          }
          debounceRecarregarInsertRef.current = setTimeout(() => {
            debounceRecarregarInsertRef.current = null;
            if (desmontadoRef.current || userIdAtualRef.current !== user.id) {
              return;
            }
            recarregarAposReconexaoRef
              .current({ silencioso: true })
              .catch(() => {});
          }, DEBOUNCE_RECARREGAR_INSERT_MS);
        }
      } else if (payload.eventType === "UPDATE" && payload.new) {
        handleRealtimeUpdateRef.current(payload.new, payload.old);
      } else if (payload.eventType === "DELETE") {
        handleRealtimeDeleteRef.current(oldId);
      }

      if (onRealtimeEventRef.current) {
        onRealtimeEventRef.current(paraOPainel);
      }
    };

    // O que ESTA montagem faz com o status do canal. Quem chama é o callback do
    // `channel.subscribe` (que pode ter nascido em outra montagem), através de
    // `SharedSubscription.statusHandlers` — nunca direto: a guarda por instância
    // abaixo continua valendo para uma montagem já encerrada.
    const aoMudarOStatus = (status: string, err?: any) => {
      if (isUnmounting) return;

      if (status === "SUBSCRIBED") {
        retryCount = 0;
        const primeiraConfirmacao = confirmacaoInicialPendente;
        confirmacaoInicialPendente = false;
        // Uma releitura por SUBSCRIBED, no máximo: as duas razões se somam numa
        // chamada só, e a releitura não gera status nenhum que a repita.
        if (
          precisaReconciliar ||
          (primeiraConfirmacao && listaLidaPorContaRef.current === user.id)
        ) {
          precisaReconciliar = false;
          recarregarAposReconexaoRef
            .current({ silencioso: true })
            .catch(() => {});
          // Os cartões do topo também ficaram sem os eventos da janela.
          onReconciliarRef.current?.();
        }
        console.log(`[Realtime] Active shared channel: ${channelId}`);
      } else if (status === "CHANNEL_ERROR") {
        const errMessage = err?.message || (typeof err === "string" ? err : "");
        const isNormalClose =
          errMessage.includes("1000") || errMessage.includes("normal");
        const isAbnormalClose =
          errMessage.includes("1006") || errMessage.includes("abnormal");
        if (isNormalClose) {
          console.log(
            "[Realtime] Order channel closed normally (socket closed: 1000)",
          );
        } else if (isAbnormalClose) {
          console.warn(
            "[Realtime] Order channel closed abnormally (socket closed: 1006). SDK will auto-reconnect.",
          );
        } else {
          console.error("[Realtime] Order channel error:", err?.message || err);
        }
        handleReconnect();
      } else if (status === "TIMED_OUT" || status === "CLOSED") {
        handleReconnect();
      }
    };

    // Põe esta montagem num canal que já existe: eventos E status. Os dois
    // juntos, sempre — só o primeiro deixava o status preso na montagem que
    // criou o canal.
    const entrarNoCanal = (sub: SharedSubscription) => {
      sub.callbacks.add(onEvent);
      sub.statusHandlers.add(aoMudarOStatus);
      if (globalConnectionStatus.get(channelId)?.status === "conectado") {
        confirmacaoInicialPendente = false;
      }
    };

    const setupRealtime = async () => {
      if (isUnmounting || isConnecting) return;

      let subObj = globalOrderSubscriptions.get(channelId);
      if (subObj) {
        entrarNoCanal(subObj);
        if (subObj.channel || subObj.criandoCanal) {
          return;
        }
      } else {
        subObj = {
          channel: null,
          refCount: 1,
          callbacks: new Set([onEvent]),
          statusHandlers: new Set([aoMudarOStatus]),
        };
        globalOrderSubscriptions.set(channelId, subObj);
      }

      const subAlvo = subObj;
      subAlvo.criandoCanal = true;
      isConnecting = true;

      const abrirCanal = () => {
        const subAtual = globalOrderSubscriptions.get(channelId);
        if (
          subAtual !== subAlvo ||
          subAtual.channel ||
          subAtual.refCount <= 0
        ) {
          subAlvo.criandoCanal = false;
          isConnecting = false;
          return;
        }

        let channel: ReturnType<typeof supabase.channel> | null = null;
        try {
          console.log(
            `[Realtime] Creating new order channel (${isAdmin ? "Admin" : "User"}): ${channelId}`,
          );
          channel = supabase.channel(channelId);

          channel.on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "marketplace_orders",
              ...(isAdmin ? {} : { filter: `user_id=eq.${user.id}` }),
            },
            async (payload) => {
              const sub = globalOrderSubscriptions.get(channelId);
              if (!sub || sub.channel !== channel) return;

              // Leader posts message to other tabs
              publicarNoBc({ type: "order_change", channelId, payload });

              const cbPromises = Array.from(sub.callbacks).map((cb) => {
                try {
                  return Promise.resolve(cb(payload));
                } catch (e) {
                  console.error("[Realtime] Order callback error:", e);
                  return Promise.resolve();
                }
              });
              await Promise.all(cbPromises);
            },
          );

          subAtual.channel = channel;
          subAtual.criandoCanal = false;

          channel.subscribe(async (status: any, err?: any) => {
            const subDoMapa = globalOrderSubscriptions.get(channelId);
            const ehCanalAtual = podeEscreverStatusDoCanal(
              channelId,
              channel,
              globalOrderSubscriptions,
            );
            // Canal já substituído, fechado ou removido (inclusive reentrância
            // síncrona de `channel.leave() -> onClose("CLOSED")` dentro de
            // `registrarSaidaDoCanal`): descarta antes de tocar `isConnecting`
            // ou `statusHandlers`.
            if (!ehCanalAtual) return;

            isConnecting = false;

            // B1 (revisão de 26/08/2026): a ESCRITA do estado vem ANTES da
            // guarda de instância, condicionada à IDENTIDADE DO CANAL —
            // `podeEscreverStatusDoCanal` (ver o docstring dela, acima) nunca
            // olha `isUnmounting`. O canal físico sobrevive ao desmonte de
            // quem o criou (remount reaproveita via refCount++, sem chamar
            // `channel.subscribe` de novo), e este callback continua sendo a
            // ÚNICA fonte de status daquele canal.
            const novoStatus = proximoEstadoConexao(status);
            definirStatusConexao(channelId, novoStatus);
            // C2: a aba NÃO-líder aprende a saúde deste socket pelo MESMO
            // BroadcastChannel que já leva `order_change` — a saúde dela É
            // a saúde do líder, porque este broadcast é a única fonte dela.
            publicarNoBc({
              type: "conn_status",
              channelId,
              status: novoStatus,
            });
            if (status === "CLOSED" && channel) {
              // Canal morreu: solta a instância morta preservando os
              // assinantes vivos (`refCount`, `callbacks`, `statusHandlers`)
              // e registra a saída antes de `handleReconnect -> setupRealtime`
              // abrir um canal novo sem colidir no estado `"leaving"`.
              if (subDoMapa && subDoMapa.channel === channel) {
                subDoMapa.channel = null;
              }
              void registrarSaidaDoCanal(channelId, channel);
            }

            // O tratamento (reconexão, recarga ao confirmar) é de quem está VIVO
            // no canal, não de quem o criou: este callback nasceu na montagem
            // criadora, que pode já ter saído. Cada montagem viva responde por
            // si (`aoMudarOStatus`, que mantém a guarda por instância); a
            // encerrada já saiu da lista e não volta a trabalhar.
            for (const tratar of Array.from(subAtual.statusHandlers)) {
              try {
                tratar(status, err);
              } catch (e) {
                console.error("[Realtime] Order status handler error:", e);
              }
            }
          });
        } catch (err) {
          console.error("[Realtime] Orders critical setup error:", err);
          if (channel && subAtual.channel === channel) {
            subAtual.channel = null;
          }
          subAlvo.criandoCanal = false;
          isConnecting = false;
          // A criação do canal falhou antes de chegar a `channel.subscribe` —
          // não há status do SDK para traduzir aqui, mas a reconexão vai
          // tentar de novo do mesmo jeito.
          definirStatusConexao(channelId, "reconectando");
          if (isUnmounting && subAtual.refCount > 0) {
            // A montagem criadora desmontou durante `aguardarSaidaDoCanal`, mas
            // há outra montagem viva no canal: despacha para os handlers vivos
            // assumirem o `handleReconnect()` em vez de ficar preso.
            for (const tratar of Array.from(subAtual.statusHandlers)) {
              try {
                tratar("CHANNEL_ERROR", err);
              } catch (e) {
                console.error("[Realtime] Order status handler error:", e);
              }
            }
          } else {
            handleReconnect();
          }
        }
      };

      if (temSaidaDoCanalEmCurso(channelId)) {
        await aguardarSaidaDoCanal(channelId);
      }
      abrirCanal();
    };

    const handleReconnect = (initialDelay?: number) => {
      if (isUnmounting) return;
      precisaReconciliar = true;

      const timeout = initialDelay || Math.min(1000 * 1.5 ** retryCount, 30000);
      retryCount++;

      clearTimeout(reconnectTimeout);
      reconnectTimeout = setTimeout(
        async () => {
          if (isUnmounting) return;
          try {
            await recarregarAposReconexaoRef.current();
            if (!isUnmounting) void setupRealtime();
          } catch {
            if (!isUnmounting) void setupRealtime();
          }
        },
        timeout + Math.random() * 1000,
      );
    };

    // Entra no canal desta aba (reaproveitando o que já existe) ou abre um.
    const ligarAoCanal = () => {
      if (isUnmounting || ligado) return;
      ligado = true;
      clearTimeout(esperaDoServidor);
      clearInterval(reperguntaAoServidor);
      const existing = globalOrderSubscriptions.get(channelId);
      if (existing) {
        if (existing.cleanupTimeout) {
          clearTimeout(existing.cleanupTimeout);
          existing.cleanupTimeout = undefined;
          console.log(
            `[Realtime] Cancelled cleanup timeout for channel (existing mount): ${channelId}`,
          );
        }
        existing.refCount++;
        entrarNoCanal(existing);
        if (!existing.channel && !existing.criandoCanal) {
          void setupRealtime();
        }
      } else {
        const subObj: SharedSubscription = {
          channel: null,
          refCount: 1,
          callbacks: new Set([onEvent]),
          statusHandlers: new Set([aoMudarOStatus]),
        };
        globalOrderSubscriptions.set(channelId, subObj);
        void setupRealtime();
      }
      // Avisa as abas que estão perguntando: daqui para a frente esta aba serve
      // a tela (o pedido de status delas pode ter chegado antes de eu ligar).
      const atual = globalConnectionStatus.get(channelId)?.status;
      if (atual) {
        publicarNoBc({ type: "conn_status", channelId, status: atual });
      }
    };

    if (isLeader || globalOrderSubscriptions.has(channelId)) {
      ligarAoCanal();
    } else {
      console.log(
        `[Realtime-Orders] Secondary tab listening via BroadcastChannel: ${channelId}`,
      );
      // C2: pede ao líder o status ATUAL logo ao montar — sem isto, uma
      // aba não-líder que abre e não vê nenhuma transição de status fica
      // em "conectando" até a próxima queda do socket do líder.
      //
      // Lote 263 (caça 14-C, item 1): a liderança é da ABA, mas o canal é
      // aberto por quem tem a TELA montada. Líder sem esta tela = ninguém abre
      // o canal e esta aba esperava um repasse que nunca vinha. Por isso a
      // pergunta agora é também um teste: sem sinal de nenhuma aba servindo
      // esta tela em ESPERA_DO_SERVIDOR_MS, esta aba abre o canal ela mesma.
      // A pergunta se repete, porque quem servia pode sair da tela depois.
      const perguntarAoServidor = () => {
        if (isUnmounting || ligado) return;
        if (globalOrderSubscriptions.has(channelId)) {
          // Outra tela desta mesma aba já abriu o canal: é só entrar nele.
          ligarAoCanal();
          return;
        }
        temServidor = false;
        publicarNoBc({ type: "conn_status_request", channelId });
        clearTimeout(esperaDoServidor);
        esperaDoServidor = setTimeout(() => {
          if (!temServidor) ligarAoCanal();
        }, ESPERA_DO_SERVIDOR_MS);
      };
      perguntarAoServidor();
      reperguntaAoServidor = setInterval(
        perguntarAoServidor,
        REPERGUNTA_AO_SERVIDOR_MS,
      );
    }

    const handleOnline = () => {
      if (!ligado) return;
      clearTimeout(onlineTimeout);
      onlineTimeout = setTimeout(() => {
        const sub = globalOrderSubscriptions.get(channelId);
        if (
          (!sub || !sub.channel || sub.refCount <= 0) &&
          !isUnmounting &&
          !isConnecting
        ) {
          console.log("[Realtime] Orders online. Checking...");
          retryCount = 0;
          clearTimeout(reconnectTimeout);
          recarregarAposReconexaoRef.current().then(() => {
            if (!isUnmounting) void setupRealtime();
          });
        }
      }, 500);
    };

    globalThis.addEventListener("online", handleOnline);

    return () => {
      isUnmounting = true;
      statusInscricao.cancelar();
      clearTimeout(reconnectTimeout);
      clearTimeout(onlineTimeout);
      clearTimeout(esperaDoServidor);
      clearInterval(reperguntaAoServidor);
      globalThis.removeEventListener("online", handleOnline);

      if (ligado) {
        const sub = globalOrderSubscriptions.get(channelId);
        if (sub) {
          sub.callbacks.delete(onEvent);
          sub.statusHandlers.delete(aoMudarOStatus);
          sub.refCount--;
          if (sub.refCount <= 0) {
            if (sub.cleanupTimeout) {
              clearTimeout(sub.cleanupTimeout);
            }
            sub.cleanupTimeout = setTimeout(() => {
              const currentSub = globalOrderSubscriptions.get(channelId);
              if (currentSub && currentSub.refCount <= 0) {
                globalOrderSubscriptions.delete(channelId);
                // C1: apaga a entrada do estado de conexão JUNTO com a do
                // canal — sem isto ela ficava presa no último status
                // conhecido, e o próximo remount lia um verde vencido antes
                // de qualquer canal novo existir. Ver o docstring de
                // `limparStatusConexao`, acima.
                limparStatusConexao(channelId);
                if (currentSub.channel) {
                  const canalParaRemover = currentSub.channel;
                  currentSub.channel = null;
                  void registrarSaidaDoCanal(channelId, canalParaRemover);
                }
                console.log(
                  `[Realtime] Cleaned up shared channel after debounce: ${channelId}`,
                );
              }
            }, 4000); // 4 seconds debounce
            console.log(
              `[Realtime] Scheduled cleanup for channel: ${channelId} (refCount: ${sub.refCount})`,
            );
          }
        }
      }
      // Listener único (achado C2) — removido independente de liderança,
      // porque agora é anexado independente dela também.
      if (bcListener && bc) {
        bc.removeEventListener("message", bcListener);
      }
      bcFechado = true;
      bc?.close();
    };
  }, [enabled, user?.id, isAdmin, isLeader]);

  // Recarga por visibilidade num EFEITO PRÓPRIO, de propósito (achado 2 do
  // laudo da rodada 2, metade A — "pedido novo não entra na lista"; spec da
  // revisão de 26/08, documentada na frente
  // vitrine-sabe-que-o-produto-mudou). A rodada 2 pendurou esta recarga
  // DENTRO do efeito de realtime, dependente de isLeader: a reconquista de
  // liderança (~420 ms depois de voltar) re-rodava o efeito, o teardown
  // matava o timer de 500 ms e a recarga morria 80 ms antes de rodar; e a
  // aba não-líder nem agendava. Aqui a recarga de DADOS é independente de
  // liderança NENHUMA — toda aba que volta ao visível re-busca a lista por
  // REST, com o socket do efeito acima vivo, morto ou zumbi. A RECONSTRUÇÃO
  // do socket fica onde está (efeito de realtime, via `handleReconnect`
  // nos status que o SDK reportar) — e a recarga por REST aqui é justamente
  // a mitigação do socket zumbi que nenhum status cobre.
  //
  // SILENCIOSA de propósito (revisão do PR 321): background refresh não foi
  // pedido pelo usuário, então não pode falar com ele — sem toast vermelho
  // por cima da tela do PIX quando a rede do banco acabou de fazer handover.
  //
  // Deps `[enabled]` apenas (revisão do PR 321): o corpo só lê `enabled` e
  // um ref atualizado a cada render; `user?.id`/`isAdmin` nas deps eram
  // decorativas e cada mudança delas derrubava o timer pendente — a mesma
  // classe de falha que matou a rodada 2, em miniatura.
  useEffect(() => {
    if (!enabled) return;
    let visibilityTimeout: ReturnType<typeof setTimeout> | undefined;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(visibilityTimeout);
      visibilityTimeout = setTimeout(() => {
        recarregarAposReconexaoRef
          .current({ silencioso: true })
          .catch(() => {});
      }, 500);
    };
    globalThis.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      clearTimeout(visibilityTimeout);
      globalThis.removeEventListener(
        "visibilitychange",
        handleVisibilityChange,
      );
    };
  }, [enabled]);

  const updateOrderStatus = useCallback(
    async (
      orderId: string,
      status: OrderStatus,
      notes?: string,
      silent = false,
      statusEsperado?: OrderStatus,
      /** `avancoConfirmadoPorQuemChamou`: o SUCESSO de um avanço (não do
       *  cancelamento) fica sem o "Status atualizado com sucesso" daqui — quem
       *  chamou sabe se a cliente vai ser avisada e dá a confirmação certa
       *  (AdminOrdersView.handleStatusChange). Erro e fila offline seguem
       *  avisados aqui.
       *  `pagamentoEsperado`: o `payment_status` que a tela (da CLIENTE ou da
       *  lojista, fotografado ao abrir a confirmação) mostrava ao cancelar
       *  pela edge. A edge responde "mudou" se o gravado já é outro (o webhook
       *  marcou `pago` e a tela ainda mostrava "aguardando"). Só vale no
       *  cancelamento pela edge; nos outros caminhos é ignorado. */
      opcoes: {
        avancoConfirmadoPorQuemChamou?: boolean;
        pagamentoEsperado?: string;
      } = {},
    ) => {
      const confirmaOSucesso = !silent && !opcoes.avancoConfirmadoPorQuemChamou;
      const originalOrder = orders.find((pedido) => pedido.id === orderId);
      // O retrato do pedido NO INSTANTE em que a atualização otimista o muda
      // (um para a lista na tela, outro para o cache do módulo, que pode estar
      // numa versão diferente). É só com ele que a falha desfaz — ver
      // `desfazerAtualizacaoOtimistaDoPedido`.
      let retratoNaTela: RetratoAntesDoOtimista | undefined;
      let retratoNoCache: RetratoAntesDoOtimista | undefined;
      let atualizacaoOtimistaAplicada = false;
      try {
        // Find the order in the current state to check its existing status
        const order = orders.find((o) => o.id === orderId);

        // Validation logic extracted for clarity
        validateStatusUpdate(order, isAdmin, status, silent);

        // Achado 1, rodada 5: cancelamento de CLIENTE offline nunca vira
        // fila — ver o comentário grande em `ErroCancelamentoOfflineRecusado`,
        // acima. `validateStatusUpdate` já garante `status === "cancelled"`
        // para `!isAdmin` (lança antes de chegar aqui, senão); a checagem
        // abaixo é redundante de propósito — nomeia exatamente a condição
        // que este achado descreve, em vez de depender de uma garantia
        // implícita de outra função. Roda ANTES do update otimista (a
        // "Optimistic update" mais abaixo): nenhuma mentira chega a ser
        // pintada na tela.
        if (
          !isAdmin &&
          status === "cancelled" &&
          typeof navigator !== "undefined" &&
          !navigator.onLine
        ) {
          if (!silent) {
            // Achado 3, rodada 6: mesma frase de `ErroCancelamentoOfflineRecusado`
            // (acima) — o toast e o erro contam a mesma causa para a mesma
            // pessoa, nunca dois textos diferentes.
            toast.warning(
              "Sem conexão com a internet. O pedido não foi cancelado — conecte-se e tente de novo.",
            );
          }
          throw new ErroCancelamentoOfflineRecusado();
        }

        // S1 (dinheiro, 04/10/2026): cancelar pedido online vai pela edge, que
        // ANULA a cobrança no Mercado Pago antes de cancelar no banco. Nada de
        // update otimista nem de fila offline aqui — nem para o admin: "o
        // cancelamento financeiro foi confirmado" só existe com a resposta da
        // edge. Sem rede, recusa com a MESMA frase do cliente offline.
        if (status === "cancelled" && cancelamentoVaiPelaEdge(order)) {
          if (typeof navigator !== "undefined" && !navigator.onLine) {
            if (!silent) {
              toast.warning(
                "Sem conexão com a internet. O pedido não foi cancelado — conecte-se e tente de novo.",
              );
            }
            throw new ErroCancelamentoOfflineRecusado();
          }

          // r43-e: a etapa que a lojista VIA ao confirmar. A edge compara com a
          // do servidor e devolve "mudou" se o pedido já andou (tela velha:
          // conexão em tempo real caída, app voltando do segundo plano) — o
          // avanço sempre conferiu isso, o cancelamento não. O painel manda a
          // que capturou (ou a da memória). A CLIENTE só manda a que a tela
          // dela passou de forma explícita (`statusEsperado`): a frase do
          // diálogo "o dinheiro volta sozinho" vale para a etapa que ela leu —
          // se a loja marcou como enviado em outro aparelho, a edge responde
          // "mudou" em vez de cancelar com as regras de pedido enviado. Só
          // pode RECUSAR mais, nunca permitir mais. Sem a etapa explícita
          // (o checkout cancela assim e trata o desfecho dele por releitura)
          // ela não vai: a lista em memória pode estar mais velha que a
          // tela. Sem etapa conhecida, vai sem: edge antiga e etapa
          // desconhecida seguem como sempre.
          const etapaQueATelaViu = isAdmin
            ? (statusEsperado ?? order?.status)
            : statusEsperado;

          // r43-e: o aviso do realtime ("Pedido #N atualizado para Cancelado")
          // não repete o que a própria lojista acaba de pedir. A edge grava o
          // cancelamento ANTES de responder, então o evento pode chegar antes
          // da resposta — a marca nasce antes da chamada, com janela que cobre
          // o prazo da espera da tela (o Mercado Pago pode demorar mais que os
          // 15 s da janela padrão). Se não cancelou, o `catch` mais abaixo
          // desfaz a marca (mesmo caminho da gravação que falha).
          if (isAdmin && !silent) {
            marcarAcaoPropriaDoPedido(
              orderId,
              "cancelled",
              Date.now(),
              PRAZO_DO_CANCELAMENTO_MS + JANELA_DA_ACAO_PROPRIA_MS,
            );
          }

          let resposta: RespostaDoCancelamento;
          const fim = iniciarOperacaoSensivel("cancelamento-de-pedido");
          try {
            // O prazo cobre a chamada e a leitura do corpo da resposta: o
            // corpo também pode ficar pendurado. Estourou, cai no `catch`
            // como qualquer falha de rede (desfecho recuperável, nada pintado).
            resposta = await aguardarComPrazo(
              (async () => {
                const { data, error } = await (
                  supabase as any
                ).functions.invoke("criar-pagamento", {
                  body: {
                    orderId,
                    metodo: "cancelar",
                    ...(etapaQueATelaViu
                      ? { statusEsperado: etapaQueATelaViu }
                      : {}),
                    ...(opcoes.pagamentoEsperado
                      ? { pagamentoEsperado: opcoes.pagamentoEsperado }
                      : {}),
                  },
                });
                return lerRespostaDoCancelamento(data, error);
              })(),
              PRAZO_DO_CANCELAMENTO_MS,
              () =>
                erroDeConsultaSemResposta(MENSAGEM_CANCELAMENTO_SEM_RESPOSTA),
            );
          } catch (erroDeRede) {
            console.error("Erro ao pedir o cancelamento à edge:", erroDeRede);
            // Sem resposta no prazo: o servidor pode ter cancelado. A frase
            // manda conferir, não afirma que falhou.
            resposta = {
              desfecho: "recuperavel",
              mensagem: ehConsultaSemResposta(erroDeRede)
                ? MENSAGEM_CANCELAMENTO_SEM_RESPOSTA
                : MENSAGEM_CANCELAMENTO_RECUPERAVEL,
            };
          } finally {
            fim();
          }

          if (resposta.desfecho !== "cancelado") {
            // r43-e: o pedido já andou de etapa — a tela passa a mostrar a do
            // servidor (sem isso o botão Cancelar velho continuaria lá e o
            // mesmo toque daria o mesmo aviso). Só quando a edge foi
            // consultada com a etapa da tela; nunca marca cancelado.
            const etapaDoServidor = resposta.pedido?.status;
            if (
              resposta.desfecho === "mudou" &&
              etapaQueATelaViu !== undefined &&
              typeof etapaDoServidor === "string"
            ) {
              const mostrarEtapaDoServidor = (o: Order): Order =>
                o.id === orderId && o.status !== etapaDoServidor
                  ? { ...o, status: etapaDoServidor as OrderStatus }
                  : o;
              cachedAdminOrders = cachedAdminOrders
                ? cachedAdminOrders.map(mostrarEtapaDoServidor)
                : cachedAdminOrders;
              setOrders((prev) => prev.map(mostrarEtapaDoServidor));
            }
            // Mesma ideia para o PAGAMENTO: a edge só confere o pagamento
            // quando a tela mandou o que ela mostrava. Respondeu "mudou" (o
            // webhook gravou `pago` e o cartão ainda dizia "aguardando"), a
            // tela passa a mostrar o gravado — sem isso o cartão velho
            // continuaria oferecendo Cancelar e cada toque daria o mesmo
            // aviso. Nunca marca cancelado.
            const pagamentoDoServidor = resposta.pedido?.paymentStatus;
            if (
              resposta.desfecho === "mudou" &&
              opcoes.pagamentoEsperado !== undefined &&
              typeof pagamentoDoServidor === "string"
            ) {
              const mostrarPagamentoDoServidor = (o: Order): Order =>
                o.id === orderId && o.paymentStatus !== pagamentoDoServidor
                  ? {
                      ...o,
                      paymentStatus:
                        pagamentoDoServidor as Order["paymentStatus"],
                    }
                  : o;
              cachedAdminOrders = cachedAdminOrders
                ? cachedAdminOrders.map(mostrarPagamentoDoServidor)
                : cachedAdminOrders;
              setOrders((prev) => prev.map(mostrarPagamentoDoServidor));
            }
            if (!silent) {
              if (resposta.desfecho === "recuperavel") {
                toast.error(resposta.mensagem);
              } else {
                toast.warning(resposta.mensagem);
              }
            }
            throw new ErroCancelamentoNaoConcluido(resposta);
          }

          // Cancelamento PROVADO: a marca volta à janela padrão (o eco que
          // ainda chega logo depois da resposta continua coberto).
          if (isAdmin && !silent) {
            marcarAcaoPropriaDoPedido(orderId, "cancelled");
          }

          // Só agora, com o cancelamento PROVADO, a tela muda.
          const aplicarCancelamento = (o: Order): Order =>
            o.id === orderId
              ? {
                  ...o,
                  status: "cancelled",
                  cancelledAfterShipping: derivarCancelledAfterShipping(
                    o.status,
                    "cancelled",
                    o.cancelledAfterShipping,
                    {
                      retiradaNaLoja: o.retiradaNaLoja,
                      isAdmin,
                      canal: o.canal,
                    },
                  ),
                }
              : o;
          cachedAdminOrders = cachedAdminOrders
            ? cachedAdminOrders.map(aplicarCancelamento)
            : cachedAdminOrders;
          setOrders((prev) => prev.map(aplicarCancelamento));
          clearAnalyticsCache();
          if (!silent) {
            if (confirmaOSucesso) {
              toast.success(
                resposta.jaEstava
                  ? "Este pedido já estava cancelado."
                  : "Pedido cancelado.",
              );
            }
            if (resposta.aviso) toast.warning(resposta.aviso);
          }
          if (isAdmin) {
            gatilhoCanceladosSeqRef.current += 1;
            pedidosCanceladosLocalmenteRef.current.set(orderId, Date.now());
            fetchPedidosCancelados().catch(() => {});
          }
          // A resposta da edge não traz `updated_at`: o carimbo do aviso à
          // cliente sai de uma leitura curta do banco (só a ficha do painel
          // avisa, e só sem `silent`). Falhou, pendurou ou o pedido já não
          // está cancelado: `null`, e o aviso cai no relógio local (com o
          // piso de `avisarOClienteDoStatus`). A leitura NÃO é esperada aqui:
          // o cancelamento já está provado e a ficha não pode ficar em
          // "Processando" por até 5 s com o toast de sucesso já na tela. A
          // hora segue como promessa (nunca rejeita); só o aviso a espera.
          const gravadoNoBancoEm: Promise<string | null> | null =
            isAdmin && !silent
              ? avancoGravouNoBanco(orderId, "cancelled").then(
                  (conferido) => conferido?.gravadoNoBancoEm ?? null,
                )
              : null;
          // "Já estava cancelado" segue o MESMO caminho e a ficha avisa a
          // cliente do mesmo jeito: pode ser a 1ª tentativa desta lojista que
          // gravou e perdeu a resposta (nenhum aviso saiu). `jaEstava` só
          // informa; nunca cala o aviso.
          return resposta.jaEstava
            ? { gravadoNoBancoEm, jaEstava: true as const }
            : { gravadoNoBancoEm };
        }

        // L-9 front (08/09/2026): a lojista está com a ficha aberta
        // mostrando um status que o servidor já não tem mais — o cliente
        // cancelou entre a leitura que preencheu a tela e o clique em
        // "Avançar". Só entra aqui para admin e só com rede (offline cai
        // direto na fila abaixo; sem rede não há como reler). Roda ANTES do
        // update otimista, de propósito: se o status mudou, a gravação nem
        // começa.
        //
        // r43-e: vale também para o CANCELAMENTO que não vai pela edge
        // (pedido que não é pagamento online). Antes ele ficava de fora
        // ("a RPC já guarda esse caminho"), mas a RPC só barra o CLIENTE em
        // pedido entregue: para o admin não há trava de etapa de origem, e a
        // tela velha cancelava um pedido já entregue. O cancelamento pela
        // edge confere a etapa no servidor (`statusEsperado`).
        //
        // Rodada 2 (achado 1 do laudo): a condição original exigia `order`
        // — quando o pedido não está na página carregada (deep link,
        // paginação: AdminOrdersView.tsx:604-635, AdminUserDetailView.tsx),
        // `order` é `undefined` e a guarda inteira era pulada, deixando a
        // RPC gravar sem checar nada. A origem que a TELA capturou ao abrir
        // o diálogo prevalece, mesmo que `orders` já tenha recebido o
        // cancelamento. Só sem origem explícita usamos `order.status`.
        // A guarda não exige que o pedido esteja em `orders`.
        const esperado = statusEsperado ?? order?.status;

        // A frase de "não consegui conferir" fala do que a pessoa está fazendo.
        const acaoNaFrase = status === "cancelled" ? "cancelar" : "avançar";

        if (isAdmin && (typeof navigator === "undefined" || navigator.onLine)) {
          if (esperado === undefined) {
            // Nem `orders` nem o chamador sabem o status atual: não há o
            // que reler. "Não sei" nunca vira "pode avançar" — falha
            // FECHADA, sem consultar o servidor e sem gravar nada.
            if (!silent) {
              toast.warning("Não foi possível conferir o pedido agora.", {
                description: `Confira sua conexão e tente ${acaoNaFrase} de novo em instantes.`,
              });
            }
            throw new ErroStatusEsperadoDesconhecido();
          }

          // Geração do que o tempo real já aplicou deste pedido, ANTES de
          // perguntar ao servidor (ver `geracaoDoPedidoNoRealtimeRef`).
          const geracaoAntesDaReleitura =
            geracaoDoPedidoNoRealtimeRef.current.get(orderId) ?? 0;

          // Nada foi gravado ainda: se a releitura pendurar (rede "pendurada"),
          // o prazo a trata como qualquer falha de releitura, que já falha
          // FECHADO (sem otimista e sem RPC), e a ficha sai de "Processando".
          const { data: linhaAtual, error: erroReleitura } =
            await aguardarComPrazo(
              Promise.resolve(
                supabase
                  .from("marketplace_orders")
                  .select("status, updated_at")
                  .eq("id", orderId)
                  .single(),
              ),
              PRAZO_DA_RELEITURA_DE_STATUS_MS,
              () => erroDeConsultaSemResposta(),
            ).catch((erro: unknown) => ({ data: null, error: erro }));

          if (erroReleitura) {
            // "Não sei" nunca vira "pode avançar": sem confirmar o status
            // real, nem update otimista nem RPC.
            if (!silent) {
              // Sessão vencida ou sem permissão na releitura: não culpar a rede.
              const avisoDeSessao =
                mensagemDeErroDeSessaoDoPainel(erroReleitura);
              toast.warning(
                avisoDeSessao
                  ? "Sessão expirada ou sem permissão."
                  : "Não foi possível conferir o pedido agora.",
                {
                  description:
                    avisoDeSessao ??
                    `Confira sua conexão e tente ${acaoNaFrase} de novo em instantes.`,
                },
              );
            }
            throw new ErroReleituraDeStatusFalhou(erroReleitura);
          }

          const statusVerdadeiro = linhaAtual?.status as
            | OrderStatus
            | undefined;

          if (statusVerdadeiro && statusVerdadeiro !== esperado) {
            const rotulo =
              statusConfigByKey.get(statusVerdadeiro)?.label ??
              statusVerdadeiro;
            // Corrige o estado local para o que o servidor tem de verdade
            // — a mesma forma do update otimista abaixo, só que gravando o
            // status VERDADEIRO em vez do destino do clique. Quando o
            // pedido não está em `orders` (deep link), este `map` é um
            // no-op — quem corrige a ficha nesse caso é o chamador, a
            // partir de `ErroPedidoMudou.statusVerdadeiro` (ver
            // AdminOrdersView.handleStatusChange).
            //
            // Só se nenhum UPDATE deste pedido foi aplicado enquanto a
            // releitura estava no ar: o que chegou por tempo real é mais novo
            // que ela, e o status relido o desfaria. O aviso e o erro abaixo
            // seguem iguais (o toque foi mesmo recusado).
            const chegouMaisNovoDuranteAReleitura =
              (geracaoDoPedidoNoRealtimeRef.current.get(orderId) ?? 0) !==
              geracaoAntesDaReleitura;
            if (!chegouMaisNovoDuranteAReleitura) {
              cachedAdminOrders = cachedAdminOrders
                ? cachedAdminOrders.map((o) =>
                    o.id === orderId ? { ...o, status: statusVerdadeiro } : o,
                  )
                : null;
              setOrders((prev) =>
                prev.map((o) =>
                  o.id === orderId ? { ...o, status: statusVerdadeiro } : o,
                ),
              );
            }
            // O banco está na etapa que ESTE painel pediu num avanço que ficou
            // sem resposta: a gravação perdida passou. É o sucesso dela (a
            // ficha avisa a cliente), não "mudou". A marca sai aqui de
            // qualquer jeito: uma tentativa seguinte não avisa de novo.
            const marca = avancosSemRespostaRef.current.get(orderId);
            // Negativo = o relógio do aparelho voltou: a marca não vale.
            const decorrido = marca ? Date.now() - marca.em : -1;
            const eraOAvancoSemResposta =
              statusVerdadeiro === status &&
              marca?.status === status &&
              decorrido >= 0 &&
              decorrido <= VALIDADE_DA_MARCA_DO_AVANCO_MS;
            avancosSemRespostaRef.current.delete(orderId);
            if (eraOAvancoSemResposta) {
              clearAnalyticsCache();
              if (confirmaOSucesso) {
                toast.success("Status atualizado com sucesso");
              }
              // A hora da releitura é a da gravação perdida (o banco está na
              // etapa pedida): o carimbo do aviso, não o relógio local.
              return { gravadoNoBancoEm: horaGravadaNoBanco(linhaAtual) };
            }
            if (!silent) {
              toast.warning(
                `Este pedido mudou há instantes: agora está "${rotulo}". A ficha foi atualizada.`,
              );
            }
            throw new ErroPedidoMudou(statusVerdadeiro);
          }
        }

        // L10 — offline sem usuário identificado: recusa ANTES do update
        // otimista (nada é pintado nem guardado). O uid de guardar vem do
        // contexto de auth (`user.id`), que continua certo no tablet offline;
        // `supabase.auth.getSession()` não serviria aqui — sem rede e com o
        // token vencido ele devolve sessão nula.
        if (
          typeof navigator !== "undefined" &&
          !navigator.onLine &&
          !user?.id
        ) {
          toast.warning(new ErroFilaOfflineSemSessao().message);
          throw new ErroFilaOfflineSemSessao();
        }

        // Optimistic update
        const pedidoNoCache = cachedAdminOrders?.find(
          (pedido) => pedido.id === orderId,
        );
        // `ordersRef` é a lista MAIS RECENTE da tela; `originalOrder` é a do
        // início da chamada, que pode ter ficado velha durante a releitura.
        const pedidoNaTela =
          ordersRef.current.find((pedido) => pedido.id === orderId) ??
          originalOrder;
        retratoNoCache = pedidoNoCache && {
          status: pedidoNoCache.status,
          cancelledAfterShipping: pedidoNoCache.cancelledAfterShipping,
          updatedAt: pedidoNoCache.updatedAt,
        };
        retratoNaTela = pedidoNaTela && {
          status: pedidoNaTela.status,
          cancelledAfterShipping: pedidoNaTela.cancelledAfterShipping,
          updatedAt: pedidoNaTela.updatedAt,
        };
        atualizacaoOtimistaAplicada = true;
        cachedAdminOrders = cachedAdminOrders
          ? cachedAdminOrders.map((o) => {
              if (o.id === orderId) {
                const updatedOrder = Object.assign({}, o);
                updatedOrder.status = status;
                // Achado da Task 5 (26/08/2026): sem isto, cancelar pelo painel
                // um pedido JÁ ENVIADO entrava no cache com
                // `cancelledAfterShipping: false` até o servidor responder.
                // Achado da revisão de 26/08/2026 (rodada 4): isto NÃO alimenta
                // `baldeDeEstorno` — desde o BLOQUEIA 1 da rodada anterior os
                // dois baldes leem `pedidosCancelados` (a consulta PRÓPRIA, ver
                // `fetchPedidosCancelados`), nunca `orders`/`cachedAdminOrders`.
                // A derivação aqui continua certa por manter ESTE campo coerente
                // nesta fatia de estado enquanto o servidor não responde — só a
                // razão de existir mudou.
                updatedOrder.cancelledAfterShipping =
                  derivarCancelledAfterShipping(
                    o.status,
                    status,
                    o.cancelledAfterShipping,
                    {
                      retiradaNaLoja: o.retiradaNaLoja,
                      isAdmin,
                      canal: o.canal,
                    },
                  );
                return updatedOrder;
              }
              return o;
            })
          : null;

        setOrders((prev) =>
          prev.map((o) => {
            if (o.id === orderId) {
              const updatedOrder = Object.assign({}, o);
              updatedOrder.status = status;
              updatedOrder.cancelledAfterShipping =
                derivarCancelledAfterShipping(
                  o.status,
                  status,
                  o.cancelledAfterShipping,
                  {
                    retiradaNaLoja: o.retiradaNaLoja,
                    isAdmin,
                    canal: o.canal,
                  },
                );
              return updatedOrder;
            }
            return o;
          }),
        );
        // P-2 (laudo varredura 01/09, ressalva da revisão da onda 3): SEM
        // gravação de cache aqui — mesmo motivo dos updaters de realtime
        // (serialização da lista inteira dentro do updater). O cache se
        // renova no fetch.

        // Check if offline
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          // L10 — a fila é do USUÁRIO que grava (`:<uid>`; `user?.id` está
          // garantido pela recusa acima). Regravar o mesmo pedido só
          // substitui o item DELE; a fila de outro usuário nem é lida.
          const chaveDaFila = chaveDoUsuario(
            CHAVE_BASE_DA_FILA_DE_PEDIDOS,
            user?.id as string,
          );
          const queueStr = localStorage.getItem(chaveDaFila) || "[]";
          const queue = JSON.parse(queueStr);
          const itemOriginal = queue.find(
            (item: ItemDaFila) => item.orderId === orderId,
          );
          // Avancos offline seguintes mudam so o destino, nao a ultima origem
          // confirmada. Sem esse campo no legado, mantem a releitura ao reconectar.
          const statusEsperadoNaFila =
            status !== "cancelled" && itemOriginal
              ? itemOriginal.statusEsperado
              : esperado;
          const cleanQueue = queue.filter(
            (item: any) => item.orderId !== orderId,
          );
          cleanQueue.push({
            orderId,
            status,
            notes,
            silent,
            statusEsperado: statusEsperadoNaFila,
            timestamp: Date.now(),
          });
          localStorage.setItem(chaveDaFila, JSON.stringify(cleanQueue));

          if (!silent) {
            // Diz QUAL pedido foi guardado: com vários mudados sem internet,
            // avisos iguais não diziam à lojista o que ficou para enviar.
            toast.info(
              `Alteração de status do pedido #${numeroDoPedido(orderId)} guardada offline.`,
              {
                description:
                  "Será sincronizada com o servidor quando reestabelecer conexão.",
              },
            );
          }
          // Quem chamou decide o aviso à cliente pelo que aconteceu AQUI, não
          // por um "estou offline" capturado no render (a rede pode ter caído
          // com a pergunta de confirmação aberta): o que foi para a fila é
          // avisado pela própria fila, quando sincronizar.
          return "guardado-na-fila" as const;
        }

        // O aviso do realtime ("Pedido #N atualizado para…") não repete o que
        // a própria lojista acaba de pedir (o "Status atualizado com sucesso"
        // abaixo já falou). A marca nasce ANTES da gravação — o evento pode
        // chegar antes da resposta — e some se a gravação falhar.
        if (isAdmin && !silent) marcarAcaoPropriaDoPedido(orderId, status);
        // Prazo só da espera da tela (rede pendurada). Estourou: o erro cai
        // no `catch` abaixo, que desfaz o otimista e conta que NÃO se sabe se
        // gravou. As RPCs do painel conferem a etapa de origem antes de
        // gravar, inclusive se a conexão cair e a lojista tentar novamente.
        //
        // Avanço do painel sem resposta (prazo, rede caiu na volta): o banco
        // pode ter gravado. Confere uma vez; se está na etapa pedida, segue o
        // caminho do sucesso (a ficha avisa a cliente). Se não deu para
        // confirmar, fica a marca para a próxima tentativa reconhecer.
        //
        // Passou: devolve a conferência, com a hora que ela leu do banco (o
        // carimbo do aviso: a resposta perdida não trouxe a linha). Não
        // passou: `null`.
        const avancoSemRespostaPassou = async (erro: unknown) => {
          if (!isAdmin || status === "cancelled" || !ehGravacaoIncerta(erro)) {
            return null;
          }
          const conferido = await avancoGravouNoBanco(orderId, status);
          if (conferido) return conferido;
          avancosSemRespostaRef.current.set(orderId, {
            status,
            em: Date.now(),
          });
          return null;
        };
        let conferencia = null as { gravadoNoBancoEm: string | null } | null;
        const { data: linhaGravada, error } = await aguardarComPrazo(
          // `rpc` devolve um "thenable", não uma Promise: sem isto o tipo do
          // retorno vira `unknown`.
          Promise.resolve(
            isAdmin
              ? status === "cancelled"
                ? cancelarPedidoDoPainel(orderId, esperado as string, notes)
                : supabase.rpc("avancar_status_do_pedido", {
                    p_order_id: orderId,
                    p_status_esperado: esperado as string,
                    p_new_status: status,
                    p_notes: notes || null,
                  })
              : (supabase.rpc as any)("update_order_status_atomic", {
                  p_order_id: orderId,
                  p_new_status: status,
                  p_notes: notes || null,
                  p_silent: silent,
                }),
          ),
          PRAZO_DO_AVANCO_DE_STATUS_MS,
          () =>
            erroDeConsultaSemResposta(MENSAGEM_AVANCO_DE_STATUS_SEM_RESPOSTA),
        ).catch(async (erroDaEspera: unknown) => {
          // Prazo estourado: mesma conferência da rede caída, logo abaixo.
          conferencia = await avancoSemRespostaPassou(erroDaEspera);
          if (conferencia) return { data: null, error: null };
          throw erroDaEspera;
        });

        if (error) {
          conferencia = await avancoSemRespostaPassou(error);
          if (!conferencia) throw error;
        }

        avancosSemRespostaRef.current.delete(orderId);
        clearAnalyticsCache();
        if (confirmaOSucesso) {
          toast.success(
            status === "cancelled"
              ? "Pedido cancelado."
              : "Status atualizado com sucesso",
          );
        }
        // Achado A da revisão de 26/08/2026 (rodada 4, BLOQUEIA): os dois
        // baldes de mercadoria/estorno de AdminOrdersView.tsx dependem de
        // `pedidosCancelados` — a consulta PRÓPRIA acima, em
        // `fetchPedidosCancelados` — e nada disparava essa consulta de
        // novo quando ESTE clique era a origem do cancelamento. Sem isto,
        // a lojista cancelava um pedido já enviado e o card "Produtos que
        // ainda não voltaram" só aparecia depois de trocar de aba e
        // voltar. `isAdmin`: cliente também chama `updateOrderStatus` para
        // cancelar o próprio pedido (CheckoutView/OrderDetailsView) — essa
        // RPC é do painel admin, não faz sentido chamá-la do lado dele.
        if (isAdmin && status === "cancelled") {
          // Rodada de correção de 15/09/2026 (achados 1/2 BLOQUEIA): soma o
          // gatilho ANTES de chamar — é o que permite ao eco do próprio
          // realtime (`handleRealtimeUpdate`, poucas linhas acima no
          // arquivo) reconhecer que já viu este MESMO gatilho e reaproveitar
          // a mesma varredura, em vez de contar como um evento novo. Marca
          // este pedido como "cancelado por este hook" para aquele eco saber
          // que é eco, não um cancelamento de fora.
          gatilhoCanceladosSeqRef.current += 1;
          pedidosCanceladosLocalmenteRef.current.set(orderId, Date.now());
          fetchPedidosCancelados().catch(() => {});
        }
        // A hora em que o BANCO gravou (a linha que a RPC devolve) é o
        // carimbo de ordem do aviso à cliente que a ficha manda em seguida
        // (`avisarOClienteDoStatus`): o relógio deste aparelho pode estar
        // adiantado. Resposta perdida e gravação confirmada pela conferência:
        // a hora que ela leu. `null` só quando nenhuma das duas a traz: o
        // aviso cai no relógio local.
        return {
          gravadoNoBancoEm:
            horaGravadaNoBanco(linhaGravada) ??
            conferencia?.gravadoNoBancoEm ??
            null,
        };
      } catch (err: any) {
        console.error("Error updating status:", err);
        // Gravação que falhou: nada foi feito, o aviso do realtime de uma
        // mudança de outra pessoa continua valendo.
        esquecerAcaoPropriaDoPedido(orderId);
        // As guardas anteriores à atualização já mostram o próprio aviso.
        // Na falha da gravação, reverta só este pedido, e só o que a
        // atualização otimista escreveu: eventos de outros pedidos, novas
        // vendas e versões mais novas DESTE pedido recebidas durante o envio
        // continuam válidos.
        const erroJaTratado =
          err instanceof ErroPedidoMudou ||
          err instanceof ErroReleituraDeStatusFalhou ||
          err instanceof ErroStatusEsperadoDesconhecido ||
          err instanceof ErroCancelamentoOfflineRecusado ||
          err instanceof ErroFilaOfflineSemSessao ||
          err instanceof ErroCancelamentoNaoConcluido;
        if (!erroJaTratado && atualizacaoOtimistaAplicada) {
          const noCache = retratoNoCache;
          if (noCache && cachedAdminOrders) {
            cachedAdminOrders = cachedAdminOrders.map((pedido) =>
              pedido.id === orderId
                ? desfazerAtualizacaoOtimistaDoPedido(pedido, noCache, status)
                : pedido,
            );
          }
          const naTela = retratoNaTela;
          if (naTela) {
            setOrders((atuais) =>
              atuais.map((pedido) =>
                pedido.id === orderId
                  ? desfazerAtualizacaoOtimistaDoPedido(pedido, naTela, status)
                  : pedido,
              ),
            );
          }
        }
        // P-2 (ressalva da revisão da onda 3): sem escrita de cache aqui
        // também — a reversão é em memória; o cache se renova no fetch.
        if (!silent && !erroJaTratado) {
          toast.error(mensagemAmigavelErroAtualizacaoStatus(err));
        }
        throw err;
      }
    },
    [
      isAdmin,
      orders,
      user?.id,
      fetchPedidosCancelados,
      iniciarOperacaoSensivel,
    ],
  );

  /**
   * Depois de uma ação do lojista que estourou o prazo SEM resposta: a
   * gravação pode ter passado no servidor, então a tela relê a lista (mesma
   * consulta de antes, em silêncio) e o painel de cancelados. A resposta
   * tardia da ação original é descartada (nunca vira aviso nem mexe no
   * pedido); quem corrige a tela é esta releitura e o realtime. Falha da
   * releitura não vira aviso: a frase do estouro já mandou conferir.
   */
  const relerPedidosAposSemResposta = useCallback(() => {
    recarregarAposReconexaoRef.current({ silencioso: true }).catch(() => {});
    fetchPedidosCancelados().catch(() => {});
  }, [fetchPedidosCancelados]);

  /**
   * Confirma que o produto de um pedido cancelado-após-envio voltou à mão da
   * lojista — chama a RPC `confirmar_retorno_do_produto` (migration
   * `20260970000000`, ainda NÃO aplicada no banco enquanto esta tela não
   * estiver no ar: ver "A ordem de aplicação" no plano). É esse clique que
   * devolve o item ao estoque; sem ele, a mercadoria fica fora do catálogo
   * para sempre — a migration tirou o retorno automático que existia antes.
   *
   * Não move dinheiro nenhum: isto só marca que a MERCADORIA voltou (a
   * devolução do dinheiro, quando existe, anda por `order_refunds` — o
   * cancelamento de pedido pago e não enviado a pede ao Mercado Pago
   * sozinho desde 07/09/2026) — quem governa o card de mercadoria é
   * `precisaConfirmarRetornoDoProduto` (AdminOrdersView.tsx), não
   * `baldeDeEstorno` (achado da revisão de 26/08/2026, rodada 4: a versão
   * anterior deste comentário estava errada duas vezes — o card some por
   * `precisaConfirmarRetornoDoProduto`, e um pedido nunca pago jamais vira
   * "devolver_agora", só sai do card de mercadoria).
   */
  const confirmarRetornoDoProduto = useCallback(
    async (orderId: string) => {
      try {
        // Prazo só da espera da tela (rede "pendurada"). Estourou: o erro cai no
        // `catch` abaixo, que conta que NÃO se sabe se gravou e relê o pedido.
        // Reenviar é seguro: a RPC devolve `ja_confirmado` sem mexer no estoque.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            (supabase.rpc as any)("confirmar_retorno_do_produto", {
              p_order_id: orderId,
            }),
          ) as Promise<{ data: any; error: any }>,
          PRAZO_DAS_ACOES_DO_PEDIDO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA),
        );

        if (error) throw error;

        // A idempotência (RPC devolve `ja_confirmado: true` sem re-mexer no
        // estoque num segundo clique) mora no banco — aqui só refletimos o
        // que ele confirmou. `returned_to_seller_at` vem da RPC quando
        // presente; senão, "agora" é a melhor aproximação otimista.
        const returnedAt: string =
          typeof data?.returned_to_seller_at === "string"
            ? data.returned_to_seller_at
            : new Date().toISOString();

        cachedAdminOrders = cachedAdminOrders
          ? cachedAdminOrders.map((o) =>
              o.id === orderId ? { ...o, returnedToSellerAt: returnedAt } : o,
            )
          : null;

        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, returnedToSellerAt: returnedAt } : o,
          ),
        );

        // Mesma atualização no painel de mercadoria/estorno (`pedidosCancelados`,
        // acima): é ela — e não `orders` — quem alimenta os dois baldes de
        // AdminOrdersView.tsx desde o BLOQUEIA 1 da revisão de 26/08/2026.
        // Sem isto, um clique bem-sucedido continuaria mostrando o pedido
        // no balde "esperando o produto voltar" até a próxima recarga.
        setPedidosCancelados((prev) =>
          prev.map((o) =>
            o.id === orderId ? { ...o, returnedToSellerAt: returnedAt } : o,
          ),
        );

        clearAnalyticsCache();
        // O toast tem que dizer a verdade do QUE ESTE clique fez: no
        // segundo clique a RPC devolve `ja_confirmado: true` sem tocar no
        // estoque (idempotência, ver a migration) — dizer "Estoque
        // atualizado" nesse caso afirma um fato que este clique não
        // cumpriu (achado da revisão de 26/08/2026).
        if (data?.ja_confirmado) {
          toast.success(
            "Este retorno já tinha sido confirmado antes. Nada mudou no estoque.",
          );
        } else {
          // A peça que foi para a fila do tamanho NÃO está no estoque.
          const semTamanho = await pecasDoPedidoSemTamanho(orderId);
          toast.success(
            semTamanho > 0
              ? `Retorno do produto confirmado. ${fraseDasPecasSemTamanho(semTamanho)}`
              : "Retorno do produto confirmado. Estoque atualizado.",
          );
        }
        return data;
      } catch (err: any) {
        // Achado E da revisão de 26/08/2026 (rodada 4, BLOQUEIA): este
        // catch só roda quando a RPC falha — e a falha acontece ANTES de
        // qualquer escrita de estado (elas ficam todas depois do
        // `if (error) throw error;`, acima). Um rollback aqui nunca desfaz
        // nada DESTA chamada; ele restaura um retrato tirado no início
        // dela, que pode já estar velho por causa de OUTRA atualização
        // (realtime, ou outro clique) que aconteceu enquanto esta RPC
        // estava em voo — e aí o rollback apaga essa outra atualização em
        // vez de desfazer a própria. A correção é subtrativa: sem estado
        // otimista para desfazer, não há nada para restaurar.
        console.error("Error confirming product return:", err);
        if (ehConsultaSemResposta(err)) {
          // Sem resposta: o estoque pode ter sido devolvido. NUNCA dizer que não
          // foi feito; a frase manda conferir e a tela relê os pedidos.
          toast.error(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA);
          relerPedidosAposSemResposta();
          throw err;
        }
        // O texto cru do erro ("TypeError: Failed to fetch", "JWT expired") não
        // é palavra de lojista: passa pela tradução dos avisos do pedido. A
        // frase em português que a própria RPC escreve (P0001) continua inteira.
        toast.error("Não foi possível confirmar o retorno do produto.", {
          description: mensagemAmigavelErroAtualizacaoStatus(
            err,
            FRASE_DE_NOVA_TENTATIVA,
          ),
        });
        throw err;
      }
    },
    [relerPedidosAposSemResposta],
  );

  /**
   * Registra que a loja recebeu (ou desfez o recebimento de) um pagamento na
   * entrega — chama a RPC `registrar_pagamento_recebido` (migration
   * `20261020000000`, Task 1 do plano
   * docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md). A verdade
   * gravada é a que o BANCO devolveu, não a otimista: a RPC é idempotente e
   * um segundo clique devolve `ja_estava: true` sem ter mexido em nada, então
   * ler `data?.payment_status`/`data?.pagamento_recebido_em` da resposta
   * cobre os dois casos com o mesmo código.
   *
   * `clearAnalyticsCache()` no fim é o que faz os números de venda do
   * painel (Clientes, Relatórios, o topo de Pedidos) mudarem depois deste
   * clique — sem ele, `useAnalytics` continuaria devolvendo o resultado
   * guardado em cache de módulo.
   */
  const registrarPagamentoRecebido = useCallback(
    async (orderId: string, recebido: boolean) => {
      const fim = marcarOperacaoSensivel("registrar-pagamento-manual");
      // Versão de cada lista quando o toque partiu: a resposta só vale sobre o
      // pedido que ainda é esse. Chegou versão mais nova (outro aparelho, evento
      // ao vivo)? A mais nova vale e a resposta antiga não é espalhada por cima.
      const naLista = ordersRef.current.find((o) => o.id === orderId);
      const nosCancelados = pedidosCanceladosRef.current.find(
        (o) => o.id === orderId,
      );
      const maisNovo = (atual?: Order, partida?: Order) =>
        Date.parse(atual?.updatedAt ?? "") >
        Date.parse(partida?.updatedAt ?? "");
      try {
        // Prazo só da espera da tela (rede "pendurada"): estourou, o `catch`
        // abaixo conta que NÃO se sabe se gravou, o `finally` solta a marca
        // da operação sensível e a tela relê o pedido. Reenviar é seguro: a
        // RPC é idempotente (`ja_estava`, sob FOR UPDATE) e só grava o
        // histórico de pagamento quando de fato muda.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            (supabase.rpc as any)("registrar_pagamento_recebido", {
              p_order_id: orderId,
              p_recebido: recebido,
            }),
          ) as Promise<{ data: any; error: any }>,
          PRAZO_DAS_ACOES_DO_PEDIDO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA),
        );

        if (error) throw error;

        const paymentStatus = data?.payment_status ?? null;
        const pagamentoRecebidoEm = data?.pagamento_recebido_em ?? null;
        // Achado da Task 3c (revisões da Task 3/3b): faltava aqui — o
        // mapper já copia `pagamento_recebido_por` (mappers.ts:261), mas os
        // três `.map` abaixo só propagavam `paymentStatus` e
        // `pagamentoRecebidoEm`. Sem ele, a sequência marcar → desfazer →
        // marcar deixava `pagamentoRecebidoPor` preso no valor da montagem
        // inicial até a próxima recarga.
        const pagamentoRecebidoPor = data?.pagamento_recebido_por ?? null;

        // Os três campos num objeto só, e não repetidos em cada `.map`: era
        // justamente a repetição que deixou `pagamentoRecebidoPor` de fora
        // dos três lugares. Com uma fonte só, um campo novo no futuro entra
        // nos três de uma vez, ou não entra em nenhum -- nunca em dois.
        const camposDoRecebimento = {
          paymentStatus,
          pagamentoRecebidoEm,
          pagamentoRecebidoPor,
        };

        // A cópia guardada não recebe o evento ao vivo: se a lista da tela
        // já tem versão mais nova, a cópia recebe ESSA, não a resposta antiga.
        const naTela = ordersRef.current.find((o) => o.id === orderId);
        cachedAdminOrders = cachedAdminOrders
          ? cachedAdminOrders.map((o) =>
              o.id !== orderId
                ? o
                : naTela && maisNovo(naTela, naLista)
                  ? naTela
                  : { ...o, ...camposDoRecebimento },
            )
          : null;

        setOrders((prev) =>
          prev.map((o) =>
            o.id === orderId && !maisNovo(o, naLista)
              ? { ...o, ...camposDoRecebimento }
              : o,
          ),
        );

        // Mesma atualização no painel de mercadoria/estorno
        // (`pedidosCancelados`) que `confirmarRetornoDoProduto` já faz: é
        // ela — e não `orders` — quem alimenta os dois baldes de
        // AdminOrdersView.tsx desde o BLOQUEIA 1 da revisão de 26/08/2026.
        setPedidosCancelados((prev) =>
          prev.map((o) =>
            o.id === orderId && !maisNovo(o, nosCancelados)
              ? { ...o, ...camposDoRecebimento }
              : o,
          ),
        );

        clearAnalyticsCache();
        return data;
      } catch (err: any) {
        console.error("Error registering payment received:", err);
        if (ehConsultaSemResposta(err)) {
          // Sem resposta: o dinheiro pode ter sido registrado. NUNCA dizer que
          // não foi feito; a frase manda conferir e a tela relê os pedidos.
          toast.error(MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA);
          relerPedidosAposSemResposta();
          throw err;
        }
        // A recusa de negócio da RPC `registrar_pagamento_recebido` pode vir
        // como P0001 (devolução viva, pedido cancelado/online) ou 22023
        // (dinheiro de sessão de caixa já fechada — migration 20261713000000).
        // `mensagemAmigavelErroAtualizacaoStatus` só repassa P0001, então sem
        // este ramo a frase do caixa fechado seria engolida pela frase genérica.
        const descricao =
          err?.code === "22023" &&
          typeof err?.message === "string" &&
          err.message.trim() !== ""
            ? err.message.trim()
            : mensagemAmigavelErroAtualizacaoStatus(
                err,
                FRASE_DE_NOVA_TENTATIVA,
              );
        toast.error(
          recebido
            ? "Não foi possível registrar o pagamento recebido."
            : "Não foi possível desfazer o recebimento.",
          {
            description: descricao,
          },
        );
        throw err;
      } finally {
        fim();
      }
    },
    [relerPedidosAposSemResposta],
  );

  const fetchOrderHistory = useCallback(async (orderId: string) => {
    try {
      // Cast to any because table might be missing in generated types
      const { data, error } = await (supabase as any)
        .from("marketplace_order_history")
        .select("*")
        .eq("order_id", orderId)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data;
    } catch (err) {
      console.error("Error fetching order history:", err);
      return [];
    }
  }, []);

  const fetchOrdersByWhatsapp = useCallback(
    async (
      whatsapp: string,
      email?: string,
      orderFragment?: string,
    ): Promise<Order[]> => {
      try {
        const { data, error } = await (supabase.rpc as any)(
          "get_orders_by_whatsapp_v3",
          {
            p_phone_number: whatsapp,
            p_customer_email: email || null,
            p_order_fragment: orderFragment || null,
          },
        );

        if (error) throw error;
        return ((data as any[]) || []).map((item) => mapOrderFromDB(item));
      } catch (err) {
        console.error("Error fetching orders by whatsapp:", err);
        toast.error("Erro ao buscar pedidos. Verifique os dados informados.");
        return [];
      }
    },
    [],
  );

  const fetchDashboardSummary =
    useCallback(async (): Promise<DashboardSummary | null> => {
      if (!isUserAdmin) {
        console.warn(
          "[useOrders] fetchDashboardSummary bypassed: user is not admin",
        );
        return null;
      }
      try {
        const { data } = await (supabase.rpc as any)("get_admin_analytics_v2");
        if (data) {
          return data as DashboardSummary;
        }
        return null;
      } catch (err) {
        console.error("Error fetching dashboard summary:", err);
        return null;
      }
    }, [isUserAdmin]);

  /**
   * Avisa o lojista que entrou pedido novo (PEDIDO-020, #89).
   *
   * Deliberadamente SEM await e com catch que só registra. Neste ponto o pedido
   * JÁ está criado no banco: o critério 3 da issue exige que falha do aviso não
   * derrube o checkout, e a forma de garantir isso é o fluxo do cliente nunca
   * esperar por esta chamada nem enxergar o resultado dela.
   *
   * O que pode dar errado aqui e é aceito de propósito: função fora do ar, rede
   * do cliente caindo, ou o cliente fechando a aba antes de a requisição sair.
   * Nos três casos o pedido está salvo e o lojista vê pelo painel. É o preço da
   * arquitetura sem trigger, registrado na issue — quando a BANCO-040 (#40) for
   * respondida e o trigger virar possível, este disparo passa a ser redundante,
   * não errado.
   */
  const avisarLojista = useCallback((orderId: string) => {
    try {
      void (supabase as any).functions
        .invoke("notify-new-order", { body: { orderId } })
        .then((r: any) => {
          if (r?.error) {
            console.warn("notify-new-order: aviso não saiu", r.error);
          }
        })
        .catch((err: unknown) => {
          console.warn("notify-new-order: aviso não saiu", err);
        });
    } catch (err) {
      // invoke() lançar de forma síncrona não deveria acontecer, mas se
      // acontecer não pode chegar ao checkout.
      console.warn("notify-new-order: aviso não saiu", err);
    }
  }, []);

  /**
   * Manda ao CLIENTE o comprovante do pedido dele (PEDIDO-070, #106).
   *
   * Mesma forma do `avisarLojista` logo acima, e pelo mesmo motivo: sem `await`
   * e com catch que só registra. O pedido JÁ está no banco quando isto roda, e
   * o critério 3 da issue exige que falha de envio não impeça a criação do
   * pedido — a forma de garantir isso é o fluxo de quem compra nunca esperar
   * por esta chamada nem enxergar o resultado dela.
   *
   * A repetição é problema do BANCO, não daqui: `reivindicar_email_de_
   * confirmacao` faz um UPDATE condicional atômico e só a primeira chamada
   * ganha. Isso é o que segura o StrictMode montando duas vezes, o recarregar
   * de página e a retentativa de rede — nenhum dos três é evitável deste lado.
   */
  const enviarComprovanteAoCliente = useCallback((orderId: string) => {
    try {
      void (supabase as any).functions
        .invoke("send-order-confirmation", { body: { orderId } })
        .then((r: any) => {
          if (r?.error) {
            console.warn(
              "send-order-confirmation: comprovante não saiu",
              r.error,
            );
          }
        })
        .catch((err: unknown) => {
          console.warn("send-order-confirmation: comprovante não saiu", err);
        });
    } catch (err) {
      console.warn("send-order-confirmation: comprovante não saiu", err);
    }
  }, []);

  /**
   * Laudo 0109 (B2): o comprovante do pedido "na entrega" (o caminho
   * padrão) saía SÓ pela chamada solta do navegador acima — aba fechada ou
   * rede caída no segundo errado e o e-mail nunca sai, sem retry e sem
   * ninguém saber. O botão "reenviar comprovante" da ficha do pedido é a
   * segunda chance, e AQUI a chamada espera o desfecho para a tela contar a
   * verdade. A trava contra e-mail repetido continua sendo a MESMA RPC do
   * banco (`reivindicar_email_de_confirmacao`): quem já recebeu ganha o
   * desfecho `ja_enviado`, não uma segunda mensagem — e o `send-order-
   * confirmation` só libera a reserva de novo quando o envio de verdade
   * falhou.
   *
   * Rede "pendurada" (conecta e não responde): sem prazo o botão ficava em
   * "Reenviando…" para sempre. O prazo cobre a chamada E a leitura do corpo do
   * erro (`desfechoDoReenvio`), e só encerra a ESPERA DA TELA: o e-mail pode ter
   * saído. O desfecho é `sem_resposta` (nem enviado, nem falhou); a resposta
   * que chegar depois é descartada pela corrida do prazo.
   */
  const reenviarComprovante = useCallback(
    async (orderId: string): Promise<{ ok: boolean; motivo?: string }> => {
      try {
        return await aguardarComPrazo(
          (async () => {
            const { data, error } = await (supabase as any).functions.invoke(
              "send-order-confirmation",
              { body: { orderId } },
            );
            return await desfechoDoReenvio(data, error);
          })(),
          PRAZO_DO_REENVIO_DO_COMPROVANTE_MS,
          () =>
            erroDeConsultaSemResposta(
              MENSAGEM_REENVIO_DO_COMPROVANTE_SEM_RESPOSTA,
            ),
        );
      } catch (err) {
        if (ehConsultaSemResposta(err)) {
          return { ok: false, motivo: "sem_resposta" };
        }
        return { ok: false, motivo: "envio_falhou" };
      }
    },
    [],
  );

  const createOrder = useCallback(
    async (
      orderData: any,
      opts?: {
        comPagamentoOnline?: boolean;
        semSessao?: boolean;
        tokenDaConta?: string;
      },
    ) => {
      // 🛡️ Checkout de Convidados: O login não é mais obrigatório no frontend.
      // O RPC v22 cuidará da atribuição do user_id (NULL para convidados).

      // A v24 é idêntica à v23 no caminho do dinheiro — validação de preço,
      // estoque, frete e cupom são o mesmo corpo. A ÚNICA diferença é que ela
      // carimba payment_status='aguardando' e expires_at = now() + 30min.
      //
      // Por isso a escolha é do chamador e não uma troca global: pedido "na
      // entrega" não pode ganhar prazo, senão o pg_cron cancela venda legítima
      // — foi essa a correção que tirou a troca da Fase 1.
      const rpc = opts?.comPagamentoOnline
        ? "create_marketplace_order_v24"
        : "create_marketplace_order_v23";

      // Sair do checkout não cancela a RPC: só o finally libera a marca.
      const fim = marcarOperacaoSensivel("envio-de-pedido");
      try {
        if (opts && "tokenDaConta" in opts && !opts.tokenDaConta) {
          throw Object.assign(
            new Error("A sessão da conta não foi conferida."),
            {
              code: CODIGO_SESSAO_DO_PEDIDO_AUSENTE,
            },
          );
        }
        // 🛡️ SECURITY: Usando a RPC v22 Blindada (Zero-Trust)
        // O backend recalcula o total consultando os preços diretamente do banco (produtos/variants)
        // e usa o 'p_total_amount' como um Checksum para garantir integridade.
        //
        // IDEMPOTÊNCIA (laudo 31/08, A1): a chave da compra vem do CheckoutView
        // (src/lib/chave-do-pedido.ts) e é a metade cliente da cura do pedido
        // em dobro — rede cai DEPOIS do commit e a retentativa REPETE a chave;
        // o servidor (20261038000000) devolve o pedido que já nasceu. Quem
        // chama sem chave continua funcionando (DEFAULT NULL no banco).
        const chamada = (supabase as any).rpc(rpc, {
          p_items: orderData.items.map((item: any) => ({
            product_id: item.product_id || item.productId,
            variant_id: item.variant_id || item.variantId || null,
            quantity: item.quantity,
          })),
          p_total_amount: orderData.totalAmount,
          p_shipping_cost: orderData.shippingCost,
          p_payment_method: orderData.paymentMethod,
          p_address_id: orderData.addressId || null,
          p_coupon_code: orderData.couponCode || null,
          p_customer_name: orderData.customer.name,
          p_customer_phone: orderData.customer.whatsapp,
          p_observation: orderData.notes || null,
          p_address_data: orderData.addressData || null,
          // O banco usa estes dois para localizar a cotação que ELE gravou e
          // confirmar o valor do frete. O preço enviado pelo cliente é ignorado.
          p_destination_cep: orderData.destinationCep || null,
          p_shipping_option_id: orderData.shippingOptionId || null,
          p_idempotency_key: orderData.idempotencyKey || null,
          // CPF DO DESTINATÁRIO (23/09/2026): NÃO é um parâmetro novo aqui —
          // a assinatura viva (13 args) continua igual, e mandar um `p_cpf`
          // à parte derrubaria TODO pedido ("function not found"). O
          // CheckoutView já embute `{cpf}` dentro do MESMO jsonb que sobe
          // como `p_address_data` (ver `orderData.addressData` em
          // `CheckoutView.tsx`, gatilho `exigeCpfDoDestinatario`), e esta
          // linha já forwarda `orderData.addressData` inteiro — nenhuma
          // mudança de código é necessária aqui para o CPF chegar à RPC.
          //
          // 🔴 A JANELA QUE IMPORTA É A DO BANCO, NÃO A DESTE ARQUIVO: a RPC
          // viva (20261171 e anteriores) grava `p_address_data` INTEIRO em
          // `customer_data.address` — para o logado ele hoje chega NULL e o
          // mapper cai no endereço salvo; um `{cpf}` sozinho ali, SEM a
          // migration nova, apagaria o endereço de entrega da ficha do
          // pedido. A migration 20261172 (rebaseada na 20261171 do frete
          // nacional) é quem separa o CPF do endereço, grava em
          // `customer_data.cpf` e zera `address` quando só sobra `{cpf}`.
          // Por isso o deploy do front que manda `{cpf}` só pode subir
          // DEPOIS que 20261172 estiver aplicada em TODAS as lojas — ver o
          // relatório da tarefa que introduziu este comentário.
        });
        // PEDIDO DA VISITANTE SEMPRE SEM SESSÃO (caça 28/11/2026): o supabase-js
        // põe no `Authorization` o token da sessão do aparelho NO INSTANTE do
        // envio — outra aba que entrou numa conta logo depois de o checkout
        // conferir a sessão faria o pedido sair na conta dela. Fixar a chave
        // pública é o que o cliente já manda sem sessão: o banco vê o mesmo
        // visitante de sempre (`auth.uid()` nulo) e nada no contrato muda.
        // A compra de CONTA também fixa o token: a sessão pode cair ou
        // trocar entre a conferência e o envio da RPC.
        const token = opts?.semSessao
          ? CHAVE_PUBLICA_DO_SUPABASE
          : opts?.tokenDaConta;
        const { data, error } = await (token
          ? chamada.setHeader("Authorization", `Bearer ${token}`)
          : chamada);

        if (error) throw error;
        if (!data) throw new Error("Falha ao obter ID do pedido");

        // A RPC devolve só o ID. No pagamento online, o valor do Brick tem de
        // ser o que o banco recalculou, não o checksum enviado pelo carrinho.
        // Na entrega/retirada é o que a tela de sucesso mostra: o banco aceita
        // até R$ 0,05 de diferença e grava o DELE, que o recibo já mostra.
        let totalAmount = orderData.totalAmount;
        let discount: number | undefined;
        try {
          const pedidos = supabase.from("marketplace_orders");
          const leitura = (
            opts?.comPagamentoOnline
              ? pedidos.select("total")
              : pedidos.select("total, discount")
          )
            .eq("id", data)
            .single();
          // Na entrega o pedido já vale: a leitura só acerta o número da tela
          // e não pode segurá-la (rede pendurada = total da tela).
          const { data: pedido, error: erroDaLeitura } =
            opts?.comPagamentoOnline
              ? await leitura
              : await aguardarComPrazo(
                  Promise.resolve(leitura),
                  5_000,
                  erroDeConsultaSemResposta,
                );
          const total: unknown = pedido?.total;
          if (
            erroDaLeitura ||
            (typeof total !== "number" && typeof total !== "string") ||
            (typeof total === "string" && total.trim() === "") ||
            !Number.isFinite(Number(total)) ||
            Number(total) < 0 ||
            // R$ 0,00 só vale na entrega (cupom de 100%); online não há o que
            // cobrar.
            (Number(total) === 0 && opts?.comPagamentoOnline)
          ) {
            throw Object.assign(new Error("Total indisponível"), {
              cause: erroDaLeitura ?? undefined,
            });
          }
          totalAmount = Number(total);
          const desconto: unknown =
            pedido && "discount" in pedido ? pedido.discount : undefined;
          if (desconto === null) {
            discount = 0;
          } else if (
            (typeof desconto === "number" ||
              (typeof desconto === "string" && desconto.trim() !== "")) &&
            Number.isFinite(Number(desconto)) &&
            Number(desconto) >= 0
          ) {
            discount = Number(desconto);
          }
        } catch (causa: any) {
          // O pedido JÁ nasceu: não voltar ao total do cliente nem permitir
          // outra finalização. A tela encaminha à retomada em Meus pedidos.
          // A causa original (RLS, rede) vai em `cause`, para o
          // console.error do catch externo mostrá-la junto do pedidoId:
          // só o ID da própria cliente, no navegador dela, sem os demais
          // dados do pedido nem os dados pessoais do cliente.
          // Na entrega/retirada (convidado não lê a linha pela RLS, rede)
          // fica o total da tela, como antes: o pedido vale e nada se inventa.
          if (opts?.comPagamentoOnline) {
            throw Object.assign(
              new Error("Não foi possível conferir o valor final do pedido."),
              {
                code: "TOTAL_DO_PEDIDO_INDISPONIVEL",
                pedidoId: data,
                cause: causa?.cause ?? causa,
              },
            );
          }
        }

        // PEDIDO-020 (#89). Depois do `throw`, para não avisar de pedido que não
        // existe; e antes do return, para o disparo sair mesmo que a tela navegue
        // em seguida.
        //
        // A-3 da revisão final: no caminho online o pedido é uma RESERVA que o
        // pg_cron cancela em 30 min, não um pedido definitivo — avisar aqui faria
        // o lojista separar mercadoria de um pedido que pode morrer. Quem avisa
        // nesse caminho é o webhook da Fase 3, quando o pagamento é confirmado
        // ("aprovado → payment_status='pago', dispara notify-new-order").
        // O comprovante do cliente segue a MESMA regra do aviso ao lojista, e
        // pelo mesmo motivo: no caminho online o pedido é uma reserva que o
        // pg_cron cancela em 30 min. Mandar "recebemos seu pedido" ali seria o
        // app afirmando o que ele mesmo pode desfazer daqui a meia hora. Quem
        // envia nesse caminho é o webhook, quando o pagamento confirma —
        // entrega separada, porque mexer no caminho do dinheiro pede revisão
        // própria.
        if (!opts?.comPagamentoOnline) {
          avisarLojista(data);
          enviarComprovanteAoCliente(data);
        }

        return {
          ...orderData,
          totalAmount,
          discount,
          id: data,
          status: "pending" as const,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } catch (err: any) {
        console.error("Error creating order:", err);
        // UM AVISO SÓ (laudo 31/08, menor E): este hook RELANÇA o erro e a
        // tela que chamou (CheckoutView) é quem avisa — toast + painel da
        // recusa. O toast que existia aqui empilhava DOIS avisos da mesma
        // falha, e o segundo ainda nascia sem o contexto que a tela acrescenta.
        throw err;
      } finally {
        fim();
      }
    },
    [avisarLojista, enviarComprovanteAoCliente],
  );

  /**
   * Pede à edge function que crie a cobrança no Mercado Pago.
   *
   * Diferente do avisarLojista (PEDIDO-020), aqui o cliente ESPERA: sem a
   * resposta não há QR code para mostrar. Erro aqui não perde o pedido — ele
   * já está criado e expira sozinho em 30 minutos, que é a rede descrita na
   * spec.
   */
  const criarPagamento = useCallback(
    async (args: ArgsCriarPagamento): Promise<RespostaCriarPagamento> => {
      const { data, error } = await (supabase as any).functions.invoke(
        "criar-pagamento",
        { body: args },
      );

      // ATENÇÃO ao contrato do supabase-js v2, que não é o intuitivo: quando a
      // resposta NÃO é 2xx, `data` chega NULL e o corpo fica em `error.context`,
      // que é um Response. Ler só `data?.error` — como a primeira versão deste
      // plano mandava — jogaria fora as quatro mensagens distintas que a edge
      // function escreve com cuidado ("Este pedido já tem uma cobrança gerada.",
      // "O prazo para pagar este pedido acabou.", "Pedido inválido.",
      // "Pagamento indisponível.") e mostraria a mesma frase genérica em todas.
      if (error) {
        let mensagem = "Não foi possível gerar a cobrança.";
        // CHECKOUT-050 (#194): `terminal` viaja JUNTO da mensagem, lido do
        // mesmo corpo — é o campo que a edge function grava nos três ramos
        // de "recusar" de podeCobrar() (supabase/functions/criar-pagamento
        // /index.ts). Sem ele, quem chama esta função tinha que ADIVINHAR a
        // categoria comparando a MENSAGEM por igualdade exata com um texto
        // fixo — e quebrava assim que a mensagem real mudava (achado da
        // revisão, ver o comentário grande em PagamentoOnline.tsx). Default
        // `false`: falha fechada quando o corpo não tem o campo (edge
        // function antiga ainda no ar, ou corpo ilegível) — de propósito
        // SEM reconstruir a categoria a partir de texto nesse caso.
        let terminal = false;
        // B3 da revisão de risco pré-publicação (26/09/2026): o 409 "Há um
        // pagamento com cartão em análise para este pedido." (criar-pagamento
        // /index.ts) carrega `cartaoEmAnalise: true` — sem ele, o CheckoutView
        // só teria a MENSAGEM para decidir se pode oferecer "Cancelar
        // pedido", e cancelar um pedido com o cartão ainda em análise é
        // dinheiro cobrado por um pedido morto se o banco aprovar depois.
        // MESMA regra estrita do `terminal`: só `true` booleano conta, falha
        // fechada em qualquer outra coisa (campo ausente, string "true").
        let cartaoEmAnalise = false;
        // O 409 do teto de tentativas do cartão (`limiteDeTentativas: true`,
        // mesmo `codigo` da forma desligada): é o que deixa a tela distinguir
        // "muitas tentativas" de "cartão desligado". Só o `true` literal.
        let limiteDeTentativas = false;
        let codigo: CodigoDoErroDePagamento | undefined;
        let verificacao: VerificacaoDoErroDePagamento | undefined;
        try {
          const corpo = await (error as any).context?.json?.();
          if (corpo?.error) mensagem = corpo.error;
          mensagem = mensagemDeClienteParaLojaSemChave(corpo) ?? mensagem;
          if (typeof corpo?.terminal === "boolean") terminal = corpo.terminal;
          if (typeof corpo?.cartaoEmAnalise === "boolean") {
            cartaoEmAnalise = corpo.cartaoEmAnalise;
          }
          limiteDeTentativas = corpo?.limiteDeTentativas === true;
          codigo = codigoDoErroDePagamento(corpo?.codigo);
          verificacao = verificacaoDoErroDePagamento(corpo?.verificacao);
        } catch {
          // Corpo ilegível: fica a mensagem genérica, que é melhor que vazar
          // o texto cru de um erro de infraestrutura para o cliente.
        }
        // Confirmação do cartão sem fim (03/10/2026, achado M1 da revisão de
        // risco): o status HTTP viaja junto — `terminal: true` sozinho não
        // diz se é o PEDIDO que não espera mais pagamento (409/404) ou o
        // SERVIDOR que não conseguiu agora (o 503 "Pagamento indisponível."
        // também é terminal). Aditivo: quem não lê o campo segue igual.
        const httpStatus = (error as any).context?.status;
        throw Object.assign(new Error(mensagem), {
          terminal,
          cartaoEmAnalise,
          ...(limiteDeTentativas ? { limiteDeTentativas } : {}),
          ...(codigo ? { codigo } : {}),
          ...(verificacao ? { verificacao } : {}),
          ...(typeof httpStatus === "number" ? { httpStatus } : {}),
          ...(ehConexaoCaiuSemResposta(error) ? { conexaoCaiu: true } : {}),
        });
      }
      if (data?.error) {
        const codigo = codigoDoErroDePagamento((data as any).codigo);
        const verificacao = verificacaoDoErroDePagamento(
          (data as any).verificacao,
        );
        const mensagemDoErro =
          mensagemDeClienteParaLojaSemChave(data) ?? data.error;
        // Mesma regra estrita do ramo `error` acima: só `true` literal vira
        // terminal/cartaoEmAnalise. `Boolean(...)` aceitaria "false" (string),
        // 1, `{}` — este ramo é inalcançável hoje (o supabase-js v2 sempre
        // preenche `error` numa resposta não-2xx), mas duas leituras do mesmo
        // campo lado a lado é convite para elas divergirem.
        throw Object.assign(new Error(mensagemDoErro), {
          terminal:
            typeof (data as any).terminal === "boolean" &&
            (data as any).terminal,
          cartaoEmAnalise:
            typeof (data as any).cartaoEmAnalise === "boolean" &&
            (data as any).cartaoEmAnalise,
          ...(codigo ? { codigo } : {}),
          ...(verificacao ? { verificacao } : {}),
        });
      }
      return data as RespostaCriarPagamento;
    },
    [],
  );

  const generateOrderOtp = useCallback(
    async (
      email: string,
      whatsapp: string,
      orderFragment: string,
    ): Promise<boolean> => {
      // Inversão de 19/08/2026 (#161 + #86). Antes isto chamava a RPC
      // `generate_order_otp_v1`, que só GRAVAVA o código e deixava um gatilho
      // do banco enfileirar o e-mail com `net.http_post` — e essa fila só é
      // processada DEPOIS do commit, então a RPC voltava `true` antes de
      // qualquer envio existir. Era esse `true` prematuro que fazia a tela
      // escrever "código de verificação enviado" sem que ninguém tivesse como
      // saber se algo saiu.
      //
      // Agora quem envia é a edge function, e ela responde. `true` aqui passa
      // a significar "o e-mail saiu", que é o que a tela sempre afirmou.
      // Sem prometer "minutos": o teto de envios (2 por pedido de visitante,
      // 5 por pedido de conta, 10 por e-mail, 40 por loja, em janela de 24 h;
      // migration 20261680000000) volta da edge como a mesma
      // falha de uma pane de e-mail, e a tela não os distingue. Tentar de novo
      // em minutos não resolve o teto, que pode durar até 24 horas.
      const NAO_ENVIOU =
        "Não conseguimos enviar seu código agora. Tente de novo mais tarde, sem pressa: um pedido feito sem conta tem só 2 envios por dia, e uma falha como esta pode ter gastado um deles. Se já usou os envios de hoje, o limite do dia pode levar até 24 horas para liberar: fale com a loja.";
      // A edge devolve `sem_remetente` ANTES de chamar a RPC (sem gravar
      // código nem gastar cota): não acusa limite de 2 envios nem 24 horas.
      const LOJA_SEM_EMAIL =
        "A loja ainda não configurou o envio de e-mails, então não dá para enviar o código agora. Fale com a loja e informe o número do pedido.";
      // Mensagem única para "pedido não existe", "e-mail não bate" e
      // "fragmento curto demais": distinguir os três diria a quem está
      // adivinhando qual metade ele já acertou (AUTH-010, #118).
      const NAO_CONFERE =
        "Não encontramos um pedido com esse e-mail, WhatsApp e ID juntos.";

      // A edge grava o código e a janela de 60 s ANTES do SMTP e não os desfaz
      // se ele falha (desfazer tiraria o freio e deixaria uma pane queimar os
      // tetos de 24 h). Quem tenta de novo em seguida recebe `muito_recente` de
      // um código que pode não ter saído. Sem confirmação, só falamos da
      // tentativa. Se a falha foi observada nesta tela, lembramos por 60 s.
      const falhas = falhasDoOtpRef.current;
      const chave = [email, whatsapp, orderFragment]
        .map((s) => String(s).trim().toLowerCase())
        .join("|");

      try {
        const { data, error } = await aguardarComPrazo(
          supabase.functions.invoke("send-otp-email", {
            body: { email, whatsapp, orderFragment },
          }),
          PRAZO_DO_ENVIO_DO_CODIGO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_ENVIO_DO_CODIGO_LENTO),
        );

        // `invoke` transforma status >= 400 em `error`. A função devolve 502
        // quando a loja falhou (`envio_falhou`) ou ainda não configurou e-mail
        // (`sem_remetente`). Lemos o corpo antes do aviso: `sem_remetente` não
        // grava código nem gasta cota, e só `envio_falhou` deixou código
        // gravado.
        if (error && !data) {
          console.error("Error generating OTP:", error);
          // O corpo também pode ficar pendurado na rede (cabeçalhos chegaram,
          // corpo não): `.catch` não trata promessa pendente, e sem prazo o
          // botão ficava em "Gerando Código..." para sempre. Estourou = corpo
          // desconhecido (`null`): cai no aviso genérico e nenhuma falha é
          // lembrada.
          let corpo: { motivo?: unknown } | null = null;
          if (typeof (error as any).context?.json === "function") {
            try {
              corpo = await aguardarComPrazo(
                (error as any).context.json(),
                PRAZO_DE_LER_O_CORPO_DO_ERRO_MS,
                () => new Error("corpo do erro sem resposta"),
              );
            } catch {
              corpo = null;
            }
          }
          if (corpo?.motivo === "sem_remetente") {
            toast.error(LOJA_SEM_EMAIL);
            return false;
          }
          if (corpo?.motivo === "envio_falhou") falhas.set(chave, Date.now());
          toast.error(NAO_ENVIOU);
          return false;
        }

        if (data?.ok) {
          falhas.delete(chave);
          return true;
        }

        if (data?.motivo === "bloqueado_ate_expirar") {
          toast.error(MENSAGEM_CODIGO_BLOQUEADO_ATE_EXPIRAR);
          return false;
        }

        if (data?.motivo === "muito_recente") {
          toast.error(
            Date.now() - (falhas.get(chave) ?? 0) < 60_000
              ? "Ainda não conseguimos enviar seu código. Tente de novo mais tarde; se continuar assim, fale com a loja."
              : `Houve uma tentativa recente. Aguarde ${pluralizar(data.espereSegundos ?? 60, "segundo", "segundos")} antes de pedir outro código. Se já recebeu um, use-o.`,
          );
          return false;
        }

        if (data?.motivo === "sem_remetente") {
          toast.error(LOJA_SEM_EMAIL);
          return false;
        }

        if (data?.motivo === "envio_falhou") {
          falhas.set(chave, Date.now());
          toast.error(NAO_ENVIOU);
          return false;
        }

        toast.error(NAO_CONFERE);
        return false;
      } catch (err: any) {
        // Rede caiu, função fora do ar, corpo ilegível: nada disso é culpa de
        // quem está comprando, e nenhum deles pode virar `true`.
        console.error("Error generating OTP:", err);
        // Prazo estourado: o servidor pode ter gravado e enviado o código, e
        // nenhuma marca de falha é guardada (não sabemos). A frase não afirma
        // que nada saiu.
        toast.error(
          ehConsultaSemResposta(err)
            ? MENSAGEM_ENVIO_DO_CODIGO_LENTO
            : NAO_ENVIOU,
        );
        return false;
      }
    },
    [],
  );

  const fetchOrdersByOtp = useCallback(
    async (
      email: string,
      otp: string,
      trio?: { whatsapp: string; fragmento: string },
    ): Promise<Order[]> => {
      try {
        setLoading(true);
        // Com o trio (e-mail + WhatsApp + pedaço do pedido, os mesmos que
        // pediram o código), a verificação vai para a v2: ela só olha o código
        // do pedido que confere com o trio, então quem sabe só o e-mail não
        // consegue gastar as tentativas do código de outra pessoa (migration
        // 20261217000000). Sem o trio, a v1 de sempre.
        const { data, error } = await aguardarComPrazo(
          // `rpc` devolve um "thenable", não uma Promise.
          Promise.resolve(
            trio
              ? (supabase.rpc as any)("get_orders_by_otp_v2", {
                  p_email: email,
                  p_whatsapp: trio.whatsapp,
                  p_fragmento: trio.fragmento,
                  p_otp: otp,
                })
              : (supabase.rpc as any)("get_orders_by_otp_v1", {
                  p_email: email,
                  p_otp: otp,
                }),
          ),
          PRAZO_DA_VERIFICACAO_DO_CODIGO_MS,
          () => erroDeConsultaSemResposta(MENSAGEM_VERIFICACAO_DO_CODIGO_LENTA),
        );

        if (error) throw error;

        // Contrato novo desde a AUTH-010 (#118): a RPC devolve
        // { ok, orders } ou { ok: false, error, restantes } em vez de um array
        // cru. O caminho de falha RETORNA em vez de levantar exceção de
        // propósito — no PostgREST cada RPC é uma transação, e um RAISE
        // reverteria o incremento do contador de tentativas.
        if (data && typeof data === "object" && "ok" in data) {
          if (!data.ok) {
            const restantes = (data as any).restantes;
            // No fluxo novo, reenviar não desbloqueia nem renova o código.
            // Sem motivo, mantém a orientação da versão anterior da RPC.
            if ((data as any).motivo === "bloqueado_ate_expirar") {
              toast.error(MENSAGEM_CODIGO_BLOQUEADO_ATE_EXPIRAR);
              return [];
            }
            toast.error(
              restantes === 0
                ? "Código bloqueado por excesso de tentativas. Peça um novo código."
                : typeof restantes === "number" && restantes > 0
                  ? `${(data as any).error} Resta${restantes === 1 ? "" : "m"} ${restantes} tentativa${restantes === 1 ? "" : "s"}. Use o código do e-mail mais recente.`
                  : (data as any).error || "Código inválido ou expirado",
            );
            return [];
          }
          const orders = (((data as any).orders as any[]) || []).map((item) =>
            mapOrderFromDB(item),
          );
          if (orders.length === 0) {
            // B2 da revisão de 22/08/2026: a verificação deu certo
            // (`data.ok === true`) mas não sobrou pedido para devolver. A
            // ÚNICA causa viva disso é uma corrida DENTRO desta própria
            // chamada de RPC — o pedido foi apagado entre o SELECT que acha
            // o código e o RETURN que monta o JSON (a FK de
            // otp_verifications.order_id é NOT NULL + ON DELETE CASCADE:
            // fora dessa janela estreita a linha do OTP já teria sido
            // apagada junto, e cairia no ramo `!data.ok` acima). Este é o
            // ÚNICO lugar onde essa causa é conhecida — por isso o toast
            // mora aqui, e não em OrderSearch.tsx.
            toast.error(
              "Seu código foi verificado, mas esse pedido não está mais disponível. Fale com a loja.",
            );
          }
          return orders;
        }

        // Ramo defensivo, hoje MORTO contra o banco vivo: resposta no
        // formato antigo (array cru), sem o envelope `{ ok, orders }`. Toda
        // versão de get_orders_by_otp_v1 desde a AUTH-010 (#118) — inclusive
        // a que está viva agora, ver docstring de mensagemAmigavelErroOtp
        // acima sobre COMO confirmar qual é — devolve SEMPRE o envelope com
        // `ok`, então o `if (data && "ok" in data)` logo acima captura toda
        // resposta real, e este `return` nunca executa hoje. Mantido como
        // salvaguarda contra uma versão anterior da função (rollback, ou
        // downgrade de schema); se a função nunca mais voltar ao formato de
        // array cru, este ramo pode ser removido com segurança.
        return ((data as any[]) || []).map((item) => mapOrderFromDB(item));
      } catch (err: any) {
        console.error("Error fetching orders by OTP:", err);
        toast.error(mensagemAmigavelErroOtp(err));
        return [];
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Revisão do PR #498 (08/09/2026): AdminLayout usa enabled=false e é o único
  // sincronizador do painel fora da aba Pedidos; o listener precisa continuar ativo.
  // sincronizacaoEmVoo serializa N listeners em uma só passada, sem duplicação.
  //
  // useOrders-2867: a recarga pós-sincronização usava uma consulta FIXA
  // (loadOrders(0, 10, "all", ...)) — trocava silenciosamente a lista do
  // painel para "Todos"/página 0/10 por página, por cima do filtro, página
  // e itemsPerPage=12 que a lojista estava vendo. `recarregarAposReconexaoRef`
  // já existe para isto: repete a ÚLTIMA consulta admin (guardada em
  // ultimaConsultaAdminRef por `loadOrders`) ou a consulta pessoal do
  // cliente — mesmo mecanismo usado pela reconexão do realtime (linhas
  // ~1824/~1868) e pela recarga por visibilidade, logo abaixo.
  //
  // Ressalva da revisão de useOrders-2867 (useOrders-2892): a mesma troca
  // para deps `[]` também apagou `[user?.id]`, que aqui NÃO é decorativa —
  // o corpo não precisa da variável, mas a RE-EXECUÇÃO do efeito É a
  // retentativa ao autenticar. Se o dispositivo já está online quando o
  // componente monta e a sessão ainda não terminou de carregar, esta
  // passada roda com `user` nulo, a RPC falha por falta de sessão (RLS) e o
  // item fica preso na fila até o PRÓXIMO evento "online" de verdade — que
  // pode nunca vir numa aba que não caiu de novo. `[user?.id]` faz a
  // autenticação terminar de carregar disparar essa retentativa sozinha
  // (cleanup remove o listener antigo, o corpo roda de novo e, com
  // `navigator.onLine` true, chama `handleOnlineSync` na hora). Isto é
  // diferente do efeito de visibilidade, abaixo: lá `user?.id`/`isAdmin`
  // eram mesmo decorativas e SÓ atrapalhavam (derrubavam um timer
  // pendente) — aqui a mudança de `user?.id` é o próprio gatilho que falta.
  useEffect(() => {
    if (typeof window === "undefined") return;
    // L10 — a fila offline é por usuário (`<fila>:<uid>`): sem sessão não há
    // fila de ninguém para enviar (a RPC falharia por falta de login de
    // qualquer jeito). Quando a autenticação terminar de carregar, `user?.id`
    // muda e este efeito roda de novo — é a retentativa descrita acima.
    const userId = user?.id;
    if (!userId) return;
    // L10 — a fila ANTIGA (chave sem `:<uid>`, gravada antes deste desenho)
    // só passa para a chave de um admin CONFIRMADO (`isUserAdmin` vem da RPC
    // `is_admin`, nunca do cache). Para cliente ou sessão ainda não
    // confirmada a chave antiga fica intocada; `isUserAdmin` nas
    // dependências refaz isto quando a confirmação chega.
    if (isUserAdmin) {
      try {
        migrarFilaLegada(
          CHAVE_BASE_DA_FILA_DE_PEDIDOS,
          userId,
          (item) => (item as ItemDaFila | null)?.orderId,
        );
      } catch (erroDeMigracao) {
        // Storage bloqueado ou cheio: a chave antiga fica inteira e a
        // migração é tentada de novo na próxima execução.
        console.error(
          "[Offline Sync] Não foi possível migrar a fila de pedidos antiga:",
          erroDeMigracao,
        );
      }
    }
    // O desmonte (e a re-execução por `user?.id`) cancela o que ainda estiver
    // esperando o segundo de espera: sem isto a sincronização rodava DEPOIS do
    // desmonte, contra um `localStorage` que já não é o da tela.
    const timersPendentes = new Set<ReturnType<typeof setTimeout>>();
    // Token vencido na volta da rede: a passada para por erro de REDE ao ler a
    // sessão e nada a refaria (o supabase-js só renova ~1 min depois). O
    // religador espera o aviso de sessão renovada do MESMO usuário e agenda
    // uma passada silenciosa -- só quando a passada parou por rede.
    const chaveDaFila = chaveDoUsuario(CHAVE_BASE_DA_FILA_DE_PEDIDOS, userId);
    const religador = criarReligadorDaFila(userId, () => agendarPassada(true));
    // Servidor 500/estouro de tempo com a rede estável: nenhum `online` novo
    // viria, e o item ficava na fila até recarregar a página. O recuo marca a
    // nova passada (30 s, 2 min, 10 min) enquanto houver item devolvido por
    // falha passageira.
    const recuo = criarRecuoDaFila(() => agendarPassada(true));
    let encerrado = false;
    const agendarPassada = (silenciosa: boolean) => {
      if (encerrado) return;
      const timer = setTimeout(async () => {
        timersPendentes.delete(timer);
        const fim = iniciarOperacaoSensivel("fila-offline-de-pedidos");
        try {
          const filaAvancou = await syncOfflineOrderUpdates(
            userId,
            silenciosa,
            () => agendarPassada(true),
          );
          if (filaAvancou) {
            recarregarAposReconexaoRef
              .current({ silencioso: true })
              .catch(() => {});
          }
        } catch (err) {
          // Rede de segurança: `processarFilaOfflineDePedidos` já trata o
          // storage, mas esta promessa nunca pode terminar sem dono — sem
          // isto, qualquer rejeição vira "unhandled rejection".
          console.error("[Offline Sync] Failed to sync offline orders:", err);
        } finally {
          religador.aoFimDaPassada(paradasPelaRede.has(chaveDaFila));
          recuo.aoFimDaPassada(falhasPassageirasDaFila.has(chaveDaFila));
          fim();
        }
      }, 1000);
      timersPendentes.add(timer);
    };
    const handleOnlineSync = () => agendarPassada(false);

    window.addEventListener("online", handleOnlineSync);
    if (navigator.onLine) {
      handleOnlineSync();
    }
    return () => {
      encerrado = true;
      window.removeEventListener("online", handleOnlineSync);
      religador.encerrar();
      recuo.encerrar();
      for (const timer of timersPendentes) clearTimeout(timer);
      timersPendentes.clear();
    };
  }, [user?.id, isUserAdmin, iniciarOperacaoSensivel]);

  useEffect(() => {
    // Em StrictMode (dev) o React roda setup → cleanup → setup na PRIMEIRA
    // montagem: sem rearmar aqui, a bandeira ficaria `true` numa instância
    // viva e o encadeamento do voo sujo nunca mais religaria (revisão).
    desmontadoRef.current = false;
    const operacoesSensiveis = operacoesSensiveisRef.current;
    return () => {
      // Ressalva 'b' da revisão (useOrders-cancelados-janela-e-colunas):
      // marca o desmonte ANTES de qualquer outra limpeza abaixo — é o que
      // `dispararOuEncadearBuscaCancelados` consulta para não religar o
      // "voo sujo" depois que esta instância já morreu (ver o docstring de
      // `desmontadoRef`, acima).
      desmontadoRef.current = true;
      for (const fim of operacoesSensiveis) fim();
      if (userOrdersAbortControllerRef.current) {
        userOrdersAbortControllerRef.current.abort();
      }
      if (maisPedidosAbortControllerRef.current) {
        maisPedidosAbortControllerRef.current.abort();
      }
      if (adminOrdersAbortControllerRef.current) {
        adminOrdersAbortControllerRef.current.abort();
      }
      if (cancelledOrdersAbortControllerRef.current) {
        cancelledOrdersAbortControllerRef.current.abort();
      }
      // Rodada de correção de 15/09/2026 (achado 1): a releitura de
      // arrasto de `fetchPedidosCancelados` é um `setTimeout` de até
      // `JANELA_ANTI_REDUNDANCIA_MS` — sem isto, ela dispararia depois do
      // desmonte e chamaria `setPedidosCancelados` numa instância morta.
      if (releituraDeArrastoAgendadaRef.current) {
        clearTimeout(releituraDeArrastoAgendadaRef.current);
        releituraDeArrastoAgendadaRef.current = null;
      }
      // Item 5 da tarefa useOrders-cancelados-janela-e-colunas: o debounce
      // do INSERT "recarregar" (ver `handleRealtimeInsert`, acima) é o
      // mesmo tipo de `setTimeout` pendente — sem isto, ele dispararia
      // depois do desmonte.
      if (debounceRecarregarInsertRef.current) {
        clearTimeout(debounceRecarregarInsertRef.current);
        debounceRecarregarInsertRef.current = null;
      }
    };
  }, []);

  const atualizarRastreioLocal = useCallback(
    (orderId: string, trackingCode: string) => {
      const codigo = trackingCode || undefined;
      const aplicar = (o: Order): Order =>
        o.id === orderId && (o.trackingCode || undefined) !== codigo
          ? { ...o, trackingCode: codigo }
          : o;
      cachedAdminOrders = cachedAdminOrders
        ? cachedAdminOrders.map(aplicar)
        : cachedAdminOrders;
      setOrders((prev) => prev.map(aplicar));
    },
    [],
  );

  const marcarPedidoEstornadoLocal = useCallback((orderId: string) => {
    const aplicar = (o: Order): Order =>
      o.id === orderId && o.paymentStatus !== "estornado"
        ? { ...o, paymentStatus: "estornado" }
        : o;
    cachedAdminOrders = cachedAdminOrders
      ? cachedAdminOrders.map(aplicar)
      : cachedAdminOrders;
    setOrders((prev) => prev.map(aplicar));
    setPedidosCancelados((prev) => prev.map(aplicar));
    gatilhoCanceladosSeqRef.current += 1;
    clearAnalyticsCache();
  }, []);

  return {
    orders,
    loading,
    isLoaded: !loading,
    // Falha pendente do carregamento dos pedidos do cliente (ver o estado,
    // acima). Campo ACRESCENTADO: nenhum dos existentes mudou de forma.
    ordersLoadError,
    temMaisPedidosDoCliente,
    carregandoMaisPedidosDoCliente,
    erroCarregarMaisPedidosDoCliente,
    erroDaListagem,
    totalOrders,
    // Estado da conexão realtime (auditoria de 26/08/2026) — ver o
    // docstring de `EstadoConexaoRealtime`, acima. Quatro valores possíveis:
    // "conectando" | "conectado" | "reconectando" | "desconectado". Nunca
    // colapsar num booleano na tela que consumir isto.
    realtimeConnectionStatus: connectionStatus,
    fetchUserOrders,
    carregarMaisPedidosDoCliente,
    verificarSeTemMaisPedidosDoCliente,
    loadOrders, // New pagination function
    buscarPedidosDoFiltroParaExportar,
    fetchOrders, // Legacy alias
    updateOrderStatus,
    atualizarRastreioLocal,
    marcarPedidoEstornadoLocal,
    confirmarRetornoDoProduto,
    registrarPagamentoRecebido,
    // Painel de mercadoria/estorno (Task 5, BLOQUEIA 1 da revisão de
    // 26/08/2026) — ver o docstring de `fetchPedidosCancelados`, acima.
    pedidosCancelados,
    carregandoPedidosCancelados,
    // Achados B/D da revisão de 26/08/2026 (rodada 4) — ver o docstring de
    // `pedidosCanceladosIncompleto`, acima.
    pedidosCanceladosIncompleto,
    // pedidos-4 (20261164000000): a honestidade do recorte de 90 dias —
    // quantos cancelados ficaram fora da janela e como buscar os de fora.
    canceladosForaDaJanela,
    buscarTambemCanceladosAntigos,
    fetchPedidosCancelados,
    fetchOrdersByWhatsapp,
    generateOrderOtp,
    fetchOrdersByOtp,
    // Quem está na sessão agora (`null` = sem conta). Campo ACRESCENTADO para
    // OrderSearch: a consulta por código que volta DEPOIS de outra conta entrar
    // no aparelho não pode regravar o retrato do convidado. Vem daqui, e não de
    // um `useAuth` na tela, para a tela continuar dependendo só deste hook.
    idDaConta: user?.id ?? null,
    createOrder,
    criarPagamento,
    reenviarComprovante,
    fetchDashboardSummary,
    fetchOrderHistory,
  };
}
