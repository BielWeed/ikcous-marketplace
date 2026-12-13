import { Button } from "@/components/ui/button";
import type {
  ArgsCriarPagamento,
  RespostaCriarPagamento,
} from "@/hooks/useOrders";
import { useOrders } from "@/hooks/useOrders";
import {
  type ConfigDoCartao,
  type TipoDeCartao,
  cartaoLigado,
  esquecerConfigDoCartao,
} from "@/lib/config-do-cartao";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import { erroDe404Terminal } from "@/lib/erro-de-sessao-do-pagamento";
import type { MetodoOnline } from "@/lib/forma-de-pagamento";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { PRAZO_DA_CONSULTA_DO_CHECKOUT_MS } from "@/lib/prazo-da-requisicao";
import { lerPrazoDoPixEmMs, prazoDoPixPassou } from "@/lib/prazo-do-pix";
import { erroDaEdgeESessaoVencida } from "@/lib/situacao-da-sessao";
import { cn, formatCurrency } from "@/lib/utils";
import { AlertCircle, Check, Clock, Copy, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { BotaoDoCartao, PainelDoCartao } from "./AvisoDoCartao";
import {
  type CartaoEmCurso,
  MENSAGEM_LIMITE_DE_TENTATIVAS,
  PagamentoComCartao,
} from "./PagamentoComCartao";
import type { PontoDePartidaDaVerificacao } from "./VerificacaoDoPagamento";

// O carregador do SDK mora em módulo próprio desde o cartão (26/09/2026) —
// ver o comentário lá. Reexportado para quem já o importava daqui.
export { carregarSdkMercadoPago } from "./sdk-mercado-pago";

/**
 * De que tipo é a falha que `onErro` está reportando — ver CHECKOUT-050.
 *
 * "recuperavel": tentar de novo pode dar um resultado diferente. Cobre dois
 * casos bem distintos: a cobrança pode não ter chegado a existir (rede caiu,
 * SDK não carregou, Brick do cartão não montou) — aí `criar-pagamento` cria
 * do zero, sem `gateway_payment_id` gravado; OU o PIX voltou sem QR code num
 * 200 que JÁ CRIOU a cobrança (o UPDATE grava `gateway_payment_id` antes de
 * responder) — aí a próxima tentativa cai em `reconsultar`, que pode trazer
 * o QR que a criação não trouxe. Nos dois casos insistir é seguro; muda só o
 * caminho que `criar-pagamento` escolhe.
 *
 * "terminal": a cobrança já existe e está morta para este pedido (vencida,
 * estornada, com status que o banco não reconhece, cartão recusado sem nova
 * tentativa possível) OU a reserva do pedido já venceu. Tentar de novo bate
 * na MESMA resposta.
 *
 * Cartão recusado COM nova tentativa possível não é erro para esta tela: o
 * `PagamentoComCartao` mostra o motivo com "Tentar outro cartão" e "Pagar
 * com PIX" (spec do cartão, decisão 3).
 */
export type CategoriaErroPagamento = "recuperavel" | "terminal";

/**
 * B1/B3 (revisão de risco pré-publicação, rodada 2, 26/09/2026): sinal
 * opcional que o erro carrega para o CheckoutView escolher a caixa certa —
 * nunca os dois ao mesmo tempo.
 *
 * "cartaoEmAnalise": pode existir uma cobrança de cartão em curso — em
 * análise, ou um 502/corrida ambígua que a própria edge não sabe resolver
 * sem conferir. NUNCA oferece PIX nem "Cancelar pedido": os dois arriscam
 * dinheiro (PIX duplicaria a cobrança se o cartão for aprovado depois;
 * cancelar cobraria por um pedido morto pelo mesmo motivo).
 *
 * "semCobranca": o erro aconteceu ANTES de qualquer POST de cartão chegar à
 * edge (Brick que não montou, validação local do Brick — `montarCorpoDoCartao`)
 * OU num caso em que a PRÓPRIA edge cancela a vaga do cartão ao receber o
 * pedido de PIX (a URL do desafio 3DS fora do Mercado Pago: a vaga fica em
 * `action_required`/`created`, que `criar-pagamento` cancela antes de criar
 * o PIX). Só aqui é seguro oferecer "Pagar com PIX" na caixa de erro.
 *
 * Ausente (`undefined`): erro comum, sem informação sobre o estado da
 * cobrança — falha FECHADA (nem PIX, nem esconde "Cancelar pedido"). É o
 * caso do 502 ambíguo do achado B1 (rodada 2): a criação do cartão pode ter
 * chegado ao Mercado Pago e ainda assim a edge responder com falha de
 * infraestrutura — sem confirmação de que "não há cobrança", a rede de
 * segurança é não oferecer PIX (evita a corrida provada: duas cobranças
 * vivas para o mesmo pedido).
 */
export type SinalDeErroPagamento =
  | "cartaoEmAnalise"
  | "semCobranca"
  // A pausa não invalida cobranças emitidas: não oferece novo pagamento nem cancelamento.
  | "pagamentoPausado"
  // Sessão vencida (caça 09/12/2026): o gateway barrou o POST do cartão (401)
  // ou a edge não soube de quem era o pedido — a chamada nem chegou a cobrar.
  // NÃO é "sem sinal" (o pai marcaria a cobrança incerta) e NÃO é
  // `semCobranca` (a frase manda entrar de novo, não pagar de outro jeito).
  | "sessaoVencida";

type CriarPagamento = (
  args: ArgsCriarPagamento,
) => Promise<RespostaCriarPagamento>;

/**
 * Diagnóstico do checkout (29/09/2026): a criação do PIX dependia de
 * `supabase.functions.invoke` SEM tempo limite — rede presa deixava o
 * spinner "Gerando o QR code do Pix…" rodando para sempre, sem erro e sem
 * saída. O prazo é LOCAL (`Promise.race`): nunca cancela o POST em voo, só
 * deixa de esperar por ele. O desfecho é o erro RECUPERÁVEL que a tela já
 * tem — a retentativa converge, porque a edge reconsulta a MESMA cobrança
 * pelo `gateway_payment_id` (ou cria do zero se a primeira nunca chegou).
 */
export const TEMPO_LIMITE_CRIACAO_PIX_MS = 20_000;
export const MENSAGEM_TEMPO_LIMITE_PIX =
  "O Pix está demorando mais que o normal para ser gerado. Verifique sua conexão e toque em Tentar de novo.";

/**
 * Corre `promessa` contra um relógio local. O estouro rejeita com erro
 * MARCADO (`tempoLimite: true`) — quem consome decide o que fazer (o PIX
 * avisa o cliente; o SDK do cartão cai na falha de montagem que já existe).
 * Assentamento TARDIO da original: nada acontece com o `race`, o timer morre
 * no `finally` — e a original é consumida em silêncio (`catch` vazio) para
 * uma rejeição tardia nunca virar rejeição não tratada (o caso do SDK, cuja
 * promessa memoizada pode ficar sem espectador depois do estouro).
 */
export function comTempoLimite<T>(
  promessa: Promise<T>,
  prazoMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const estouro = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          Object.assign(new Error("tempo limite esgotado"), {
            tempoLimite: true,
          }),
        ),
      prazoMs,
    );
  });
  promessa.catch(() => {});
  return Promise.race([promessa.finally(() => clearTimeout(timer)), estouro]);
}

type DadosDoPix = {
  paymentId: string | null;
  aguardando: boolean;
  qrCodeBase64?: string;
  qrCode?: string;
  expiraEm: string;
  ticketUrl?: string;
};

type ResultadoClassificacaoPagamento =
  | { tipo: "erro"; mensagem: string; categoria: CategoriaErroPagamento }
  | { tipo: "pix"; pix: DadosDoPix }
  | { tipo: "confirmado" };

/**
 * Traduz a resposta de `criarPagamento` do PIX para o que a tela deve fazer —
 * erro (com categoria) ou QR. Até 26/09/2026 servia também ao `onSubmit` do
 * Payment Brick (`montarBrick`, CHECKOUT-080, #213); o Payment Brick saiu de
 * cena (PIX direto desde 25/09, cartão pelo Card Payment Brick desde 26/09,
 * com classificação própria em `classificarRespostaCartao`), e sobrou o PIX.
 */
function classificarRespostaPagamento(
  r: RespostaCriarPagamento,
): ResultadoClassificacaoPagamento {
  // A-1 da revisão final, vocabulário atualizado na CHECKOUT-080 (#213):
  // recusa é resultado normal de um pagamento CRIADO (o MP responde 201), não
  // erro HTTP — criarPagamento devolve `ok`. `statusPagamento` vem no
  // vocabulário FECHADO do banco ('aguardando'/'pago'/'recusado'/'expirado'/
  // 'estornado' — useOrders.ts, `StatusPagamentoConhecido`), não mais no
  // vocabulário cru do MP: a edge function já traduziu.
  if (r.statusPagamento === "recusado") {
    // `podeCobrar` (criar-pagamento/index.ts) manda para `reconsultar`
    // sempre que o pedido já tem gateway_payment_id — o que devolve o
    // status da MESMA cobrança recusada, sem criar outra. 'recusado' cobre
    // os dois desfechos que o vocabulário clássico separava em
    // "rejected"/"cancelled" — este banco não tem um valor 'cancelado'
    // distinto de 'recusado' (ver o comentário de MAPA_STATUS_ORDER em
    // supabase/functions/_shared/mercadopago.ts).
    return {
      tipo: "erro",
      mensagem:
        "Este pagamento foi recusado e não pode ser tentado novamente neste pedido. Faça um pedido novo ou fale com a loja.",
      categoria: "terminal",
    };
  }
  if (r.statusPagamento === "expirado") {
    // CHECKOUT-080 (#213): o QR deste PIX venceu no Mercado Pago (não
    // necessariamente porque a reserva de 30 min do PEDIDO também venceu —
    // os dois prazos podem divergir, ver expiracaoRealinhavel em
    // criar-pagamento/index.ts). `reconsultar` devolve a MESMA order vencida
    // para sempre: só um pedido novo gera um QR novo.
    return {
      tipo: "erro",
      mensagem:
        "O prazo deste PIX venceu antes do pagamento ser confirmado. Faça um pedido novo para gerar um QR code novo.",
      categoria: "terminal",
    };
  }
  if (r.statusPagamento === "estornado") {
    // Um estorno desfaz um pagamento que chegou a ser aprovado — não há
    // "tentar de novo" que reverta isso para o MESMO pedido.
    return {
      tipo: "erro",
      mensagem:
        "Este pagamento foi estornado e não pode ser confirmado neste pedido. Faça um pedido novo ou fale com a loja.",
      categoria: "terminal",
    };
  }
  const statusConhecido =
    r.statusPagamento === "aguardando" || r.statusPagamento === "pago";
  if (!statusConhecido) {
    // Rede de segurança OBRIGATÓRIA (item 4 da CHECKOUT-080, #213): status
    // novo/desconhecido do MP (ou AUSENTE — function antiga ainda no ar, ver
    // teste dedicado) não pode virar sucesso silencioso, e reconsultar não
    // muda o que o MP já respondeu.
    return {
      tipo: "erro",
      mensagem: "Não foi possível confirmar o pagamento.",
      categoria: "terminal",
    };
  }
  // 'pago' é confirmação, com QR ou sem — o dinheiro já entrou.
  //
  // B4 da revisão de risco pré-publicação (26/09/2026): 'pago' SEM QR não é
  // falha nenhuma — é o cliente pedindo PIX com um cartão que a edge já
  // aprovou (ex.: saiu do desafio 3DS e tocou "Pagar com PIX" antes do
  // webhook confirmar). Dizer "Não foi possível gerar o QR code" seria um
  // erro falso sobre um pagamento que deu certo.
  //
  // Caça de 26/11/2026: 'pago' COM QR também. A reconsulta da edge
  // (criar-pagamento, ramo (a)/(e)) devolve 'pago' — só com prova do banco —
  // JUNTO com o QR da mesma cobrança: a cliente pagou, a confirmação atrasou
  // e ela voltou por "Retomar pagamento". Desenhar o PIX ali mostrava
  // "Copiar código Pix" e o passo a passo de um PIX já pago, até o
  // CheckoutView trocar a tela — tempo de sobra para pagar de novo.
  //
  // Quem confirma de vez continua sendo o webhook/CheckoutView — aqui só se
  // evita o susto (sem QR) e o pagamento em dobro (com QR).
  if (r.statusPagamento === "pago") return { tipo: "confirmado" };
  if (!r.qrCode && !r.qrCodeBase64) {
    // Sem isso: nunca sinaliza sucesso sem QR de verdade — sem QR o cliente
    // ficaria preso numa tela vazia, sem volta, com o pedido morrendo em 30
    // min de reserva. Recuperável: a cobrança em si não existe de forma
    // útil, e uma nova tentativa cria/reconsulta do zero sem risco de
    // duplicar cobrança.
    return {
      tipo: "erro",
      mensagem: "Não foi possível gerar o QR code do PIX.",
      categoria: "recuperavel",
    };
  }
  return {
    tipo: "pix",
    pix: {
      paymentId: r.paymentId,
      // Desde 26/11/2026 só 'aguardando' chega aqui ('pago' saiu acima como
      // confirmação). O campo fica como segunda trava do "Já paguei —
      // verificar": uma refatoração que volte a deixar 'pago' passar não
      // reabre o botão de conferir um PIX já pago.
      aguardando: r.statusPagamento === "aguardando",
      qrCodeBase64: r.qrCodeBase64,
      qrCode: r.qrCode,
      expiraEm: r.expiraEm,
      ticketUrl: r.ticketUrl,
    },
  };
}

/**
 * Promessas de `criarPagamento` em voo (ou já resolvidas, até o `finally`
 * limpar), por `orderId` — mesmo padrão de `promessaSdk` acima, aplicado a um
 * problema análogo: o StrictMode do React 18 monta → desmonta → remonta o
 * efeito de forma SÍNCRONA, tudo antes de qualquer microtarefa rodar. Sem
 * este cache, a segunda montagem chamaria `criarPagamento` de novo ANTES da
 * primeira resposta voltar — duas cobranças para o mesmo pedido.
 *
 * A entrada some do mapa assim que a promessa assenta (sucesso OU falha): é
 * isso que faz "Tentar de novo" (CheckoutView troca a tela de erro por um
 * `<PagamentoOnline>` NOVO, remontando o componente do zero) disparar uma
 * chamada de verdade — pelo momento em que o cliente consegue clicar, a
 * tentativa anterior já assentou e já saiu do mapa.
 */
const promessasPagamentoPix = new Map<
  string,
  Promise<RespostaCriarPagamento>
>();

/**
 * Dispara a cobrança PIX direto — sem Brick, sem pedir e-mail de novo.
 *
 * Pedido do dono (25/09/2026): depois de escolher "Pagar agora com PIX", o
 * cliente caía na tela do Payment Brick do Mercado Pago pedindo para
 * escolher Pix DE NOVO e digitar um e-mail que a conta já tem. Como o Brick
 * de então só oferecia PIX (o cartão, Fase 3.5, voltou em 26/09/2026 pelo
 * Card Payment Brick — `PagamentoComCartao.tsx`), a Brick inteira era uma
 * etapa a mais sem função: `email` e
 * `documento` são OPCIONAIS em `criarPagamento` (useOrders.ts) — o servidor
 * já resolve o e-mail por `body.email ?? pedido.customer_data.email ?? emailDoToken(...) ?? "sem-email@ikcous.com.br"`
 * (criar-pagamento/index.ts) — então não há nada que só o Brick soubesse
 * coletar.
 *
 * A classificação da resposta (recusado/expirado/estornado/desconhecido/QR
 * ausente) mora em `classificarRespostaPagamento`, acima.
 *
 * Exportada para teste — não é API pública do componente.
 */
export function dispararPagamentoPix({
  orderId,
  criarPagamento,
  onErro,
  onPix,
  onConfirmado,
}: {
  orderId: string;
  criarPagamento: CriarPagamento;
  // Terceiro parâmetro opcional — ver `SinalDeErroPagamento`. Opcional para
  // não quebrar quem ainda chama `onErro` com dois argumentos.
  onErro: (
    msg: string,
    categoria: CategoriaErroPagamento,
    sinal?: SinalDeErroPagamento,
  ) => void;
  onPix: (pix: DadosDoPix) => void;
  // B4: 'pago' sem QR (cartão já aprovado, PIX pedido por cima) — opcional
  // porque só quem sabe mostrar essa tela (PagamentoComPix) o usa; sem ele,
  // nenhum chamador quebra, só perde o aviso extra.
  onConfirmado?: () => void;
}): () => void {
  let cancelado = false;

  let promessa = promessasPagamentoPix.get(orderId);
  if (!promessa) {
    promessa = criarPagamento({ orderId, metodo: "pix" });
    promessasPagamentoPix.set(orderId, promessa);
    const removerDoCache = () => {
      // Só remove se ninguém trocou a entrada por uma promessa mais nova
      // enquanto esta estava em voo (corta a corrida com uma chamada futura
      // que já tenha substituído o valor do mapa).
      if (promessasPagamentoPix.get(orderId) === promessa) {
        promessasPagamentoPix.delete(orderId);
      }
    };
    // `.then(f, f)` e não `.finally(f)`: `.finally` devolve uma promessa
    // DERIVADA que continua rejeitando quando a original rejeita — sem
    // ninguém para dar `.catch` nela, vira rejeição não tratada. Os dois
    // branches de `.then` CONSOMEM a rejeição, e o resultado (usado ou não)
    // nunca sobra pendurado.
    promessa.then(removerDoCache, removerDoCache);
  }

  // O relógio local corre por CADA acoplamento à promessa (não só na
  // criação): reusar a promessa em cache do StrictMode herda o mesmo prazo.
  comTempoLimite(promessa, TEMPO_LIMITE_CRIACAO_PIX_MS)
    .then((r) => {
      if (cancelado) return;
      const resultado = classificarRespostaPagamento(r);
      if (resultado.tipo === "erro") {
        onErro(resultado.mensagem, resultado.categoria);
        return;
      }
      if (resultado.tipo === "confirmado") {
        onConfirmado?.();
        return;
      }
      onPix(resultado.pix);
    })
    .catch((err: any) => {
      if (cancelado) return;
      // Tempo limite LOCAL (rede presa, resposta que nunca chega): sai como
      // erro recuperável com mensagem própria, e a promessa pendurada SAI DO
      // CACHE — sem isso, o "Tentar de novo" reusaria a MESMA promessa
      // pendurada (só sai do mapa na assentação, que nunca chega) e o
      // spinner voltaria para sempre. Repetir o POST é seguro pela própria
      // edge: a segunda chamada reconsulta a MESMA cobrança pelo
      // `gateway_payment_id`, ou cria do zero se a primeira nunca chegou.
      if (err?.tempoLimite === true) {
        if (promessasPagamentoPix.get(orderId) === promessa) {
          promessasPagamentoPix.delete(orderId);
        }
        onErro(MENSAGEM_TEMPO_LIMITE_PIX, "recuperavel");
        return;
      }
      // Contrato do CHECKOUT-050: `.terminal` (e, desde o B3, `.cartaoEmAnalise`)
      // vindo de `criarPagamento` (useOrders.ts) é um DADO lido do corpo do
      // 409/etc. da edge function, nunca reconstruído a partir do texto da
      // mensagem — texto que muda quebraria uma comparação por igualdade.
      //
      // F3 (fase 3 dos pagamentos, 04/10/2026): o 503 NÃO é terminal, mesmo
      // marcado. A edge também grava `terminal: true` no 503 "Pagamento
      // indisponível." (a credencial do Mercado Pago não pôde ser lida
      // AGORA), que não fala do pedido — o PIX nem foi criado, e repetir é
      // seguro: a edge reavalia `podeCobrar` e reconsulta a vaga por CAS,
      // nunca cria uma segunda cobrança. Mesma régua do cartão
      // (confirmacao-do-cartao.ts, achado M1): `terminal` com 409/404/403 e
      // sem status legível segue terminal como sempre foi.
      const entregarErroDaEdge = () => {
        const terminal = err?.terminal === true && err?.httpStatus !== 503;
        const mensagem = err?.message ?? "Não foi possível gerar a cobrança.";
        const categoria = terminal ? "terminal" : "recuperavel";
        // Terceiro argumento OMITIDO quando não há sinal (não `undefined`
        // explícito): testes existentes fixam `onErro` com dois argumentos
        // exatos (`toHaveBeenCalledWith(msg, categoria)`), e um argumento
        // extra quebraria essa igualdade estrita sem mudar nada de real — quem
        // lê o callback (CheckoutView) já trata "ausente" como "sem sinal"
        // (achado B3, revisão de risco pré-publicação).
        if (err?.cartaoEmAnalise === true) {
          onErro(mensagem, categoria, "cartaoEmAnalise");
        } else if (err?.codigo === "pagamento_pausado") {
          onErro(mensagem, "terminal", "pagamentoPausado");
        } else {
          onErro(mensagem, categoria);
        }
      };
      // Sessão perdida (caça 02/12/2026): na janela em que a renovação do token
      // falha, a chamada sai só com a chave pública, o servidor não sabe de
      // quem é o pedido e responde 404 terminal "Pedido não encontrado." — ou o
      // gateway barra com 401, sem corpo nosso. Nos dois a tela mostrava um
      // erro que não era (sem "Tentar de novo", ou a frase genérica sem fim).
      // Com a MESMA frase da verificação do PIX e como recuperável, a cliente
      // vê o motivo e o "Tentar de novo" volta (o botão repete a MESMA criação,
      // que a edge reconsulta pela vaga: nenhuma cobrança nova). 401 é sempre
      // sessão (a edge nunca devolve 401). 404 só com a leitura local
      // CONFIRMANDO que não há sessão: com sessão válida é pedido alheio
      // (terminal, como sempre), e "não sei" também fica como sempre foi.
      // Nada aqui repete a chamada nem muda o pedido: só decide a frase.
      if (err?.httpStatus === 401 || erroDe404Terminal(err)) {
        void (async () => {
          const semSessao = await erroDaEdgeESessaoVencida(err);
          // A tela pode ter saído enquanto a sessão era lida.
          if (cancelado) return;
          if (semSessao) onErro(AVISO_PIX_SEM_SESSAO, "recuperavel");
          else entregarErroDaEdge();
        })();
        return;
      }
      entregarErroDaEdge();
    });

  return () => {
    cancelado = true;
  };
}

function formatarPrazo(ms: number, agora: number): string {
  const prazo = new Date(ms);
  const hoje = new Date(agora);
  const hora = prazo.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  // A data segue o mesmo fuso local em que a hora já é exibida.
  if (prazo.toDateString() === hoje.toDateString()) return hora;
  const data = prazo.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    ...(prazo.getFullYear() !== hoje.getFullYear() && { year: "numeric" }),
  });
  return `${data} às ${hora}`;
}

export type { MetodoOnline } from "@/lib/forma-de-pagamento";

/**
 * Frase curta exibida no formulário do cartão quando a loja desliga só um dos
 * tipos (crédito ou débito) com a tela aberta e o formulário recomeça só com o
 * outro tipo.
 */
export function avisoDeTipoDeCartaoDesligado(tipo: TipoDeCartao): string {
  return tipo === "credit_card"
    ? "A loja desligou o crédito. Use débito ou PIX."
    : "A loja desligou o débito. Use crédito ou PIX.";
}

/**
 * A tela de pagamento pelo app, depois de o pedido nascer.
 *
 * `metodo="pix"` (padrão): gera a cobrança PIX sozinho, ao montar.
 * `metodo="cartao"`: mostra o Card Payment Brick e NUNCA cria PIX sozinho —
 * o PIX só nasce se o cliente tocar em "Pagar com PIX" (depois de uma
 * recusa, por exemplo), na mesma tela e na mesma reserva de 30 minutos.
 * `onTrocarParaPix` avisa o pai dessa troca, para um "Tentar de novo" do
 * CheckoutView remontar já no PIX.
 */
export function PagamentoOnline({
  orderId,
  valor,
  onErro,
  metodo = "pix",
  configDoCartao = null,
  emailDoPagador,
  cobrancaIncerta = false,
  pedidoMortoNoServidor = false,
  onTrocarParaPix,
  onVerMeusPedidos,
  onVoltarAoCarrinho,
  onCobrancaEmDuvida,
  onCartaoEmCurso,
  onCartaoNoAr,
  cartaoEncerrado,
  onCartaoEncerradoPelaConsulta,
  sessaoAtiva = true,
  onEntrarDeNovo,
  onRelerPagamentoPix,
  sessaoRecusadaNaReleituraPix = false,
}: {
  orderId: string;
  valor: number;
  // Terceiro parâmetro opcional — ver `SinalDeErroPagamento`.
  onErro: (
    msg: string,
    categoria: CategoriaErroPagamento,
    sinal?: SinalDeErroPagamento,
  ) => void;
  metodo?: MetodoOnline;
  configDoCartao?: ConfigDoCartao | null;
  emailDoPagador?: string | null;
  cobrancaIncerta?: boolean;
  // O SERVIDOR já gravou o pedido como morto (`expirado`, ou `aguardando` +
  // `cancelled`). Encerra o código Pix e o formulário de cartão, sem
  // inferir o vencimento pelo relógio do aparelho.
  pedidoMortoNoServidor?: boolean;
  // Achado 2, rodada 4 da revisão de risco pré-publicação (26/09/2026):
  // repassa se o cartão ainda podia estar vivo NO MOMENTO da troca — ver o
  // comentário grande em `PagamentoComCartao`'s `onPagarComPix`.
  onTrocarParaPix?: (cartaoAindaVivo: boolean) => void;
  onVerMeusPedidos?: () => void;
  // Só o pai sabe se há itens para devolver ao carrinho (o pedido nasceu
  // nesta tela); ausente = o botão não aparece (nunca um botão mudo).
  onVoltarAoCarrinho?: () => void;
  // C5 (front B2): repassado à tela do cartão — ver `PagamentoComCartao`.
  onCobrancaEmDuvida?: (pontoDePartida: PontoDePartidaDaVerificacao) => void;
  // C6 (P1): repassados à tela do cartão — ver `CartaoEmCurso`.
  onCartaoEmCurso?: (cartao: CartaoEmCurso | null) => void;
  // Repassado à tela do cartão — ver `onCartaoNoAr` em `PagamentoComCartao`.
  onCartaoNoAr?: (noAr: boolean) => void;
  cartaoEncerrado?: CartaoEmCurso | null;
  // Confirmação do cartão sem fim (03/10/2026): repassados à tela do cartão
  // — ver `confirmacao-do-cartao.ts` e `PagamentoComCartao`.
  onCartaoEncerradoPelaConsulta?: (cartao: CartaoEmCurso) => void;
  sessaoAtiva?: boolean;
  onEntrarDeNovo?: () => void;
  onRelerPagamentoPix?: RelerPagamentoPix;
  sessaoRecusadaNaReleituraPix?: boolean;
}) {
  const [trocouParaPix, setTrocouParaPix] = useState(false);
  // Tipos que o servidor recusou com "forma desligada" NESTE pedido. Só o
  // tipo recusado sai da config da tela: o outro, se ainda ligado, continua
  // (ex.: a lojista desligou só o débito). Sem tipo nenhum sobrando, cai na
  // tela de "cartão indisponível" abaixo, com as mesmas regras de sempre.
  // As recusas carregam o pedido a que pertencem: o render de um pedido novo
  // NUNCA usa recusas do anterior — nem no primeiro quadro (um efeito de
  // "zerar" só roda depois dele).
  const [recusas, setRecusas] = useState<{
    readonly orderId: string;
    readonly tipos: readonly TipoDeCartao[];
  }>({ orderId, tipos: [] });
  const tiposRecusados = recusas.orderId === orderId ? recusas.tipos : [];
  const avisarFormaDesligada = (tipoRecusado: TipoDeCartao) => {
    esquecerConfigDoCartao();
    setRecusas((atual) => {
      const tipos = atual.orderId === orderId ? atual.tipos : [];
      return tipos.includes(tipoRecusado)
        ? atual
        : { orderId, tipos: [...tipos, tipoRecusado] };
    });
  };
  // Teto de tentativas do cartão NESTE pedido (409 `limiteDeTentativas`): tira
  // crédito E débito juntos — o teto vale para o pedido, não para um tipo — e
  // troca a frase do painel. Por pedido, como as recusas acima. O teto só nasce
  // onde a edge decide CRIAR cobrança nova (nenhuma foi criada): o PIX que a
  // cliente tocar daqui sai com `cartaoAindaVivo: false`.
  const [pedidoNoLimite, setPedidoNoLimite] = useState<string | null>(null);
  const noLimite = pedidoNoLimite === orderId;
  // Lote 376: quando a prop `configDoCartao` muda no MESMO pedido e perde só
  // um dos tipos (crédito ou débito), guarda qual sumiu para avisar no
  // formulário que recomeça só com o outro tipo.
  const [rastroDaConfig, setRastroDaConfig] = useState<{
    readonly orderId: string;
    readonly anterior: ConfigDoCartao | null;
    readonly tipoSumido: TipoDeCartao | null;
  }>({
    orderId,
    anterior: configDoCartao,
    tipoSumido: null,
  });
  let tipoSumidoDaConfig: TipoDeCartao | null = rastroDaConfig.tipoSumido;
  if (rastroDaConfig.orderId !== orderId) {
    tipoSumidoDaConfig = null;
    setRastroDaConfig({
      orderId,
      anterior: configDoCartao,
      tipoSumido: null,
    });
  } else if (rastroDaConfig.anterior !== configDoCartao) {
    const anterior = rastroDaConfig.anterior;
    let proximoTipoSumido: TipoDeCartao | null = rastroDaConfig.tipoSumido;
    if (anterior && configDoCartao) {
      if (
        anterior.credito &&
        !configDoCartao.credito &&
        configDoCartao.debito
      ) {
        proximoTipoSumido = "credit_card";
      } else if (
        anterior.debito &&
        !configDoCartao.debito &&
        configDoCartao.credito
      ) {
        proximoTipoSumido = "debit_card";
      } else if (
        (proximoTipoSumido === "credit_card" && configDoCartao.credito) ||
        (proximoTipoSumido === "debit_card" && configDoCartao.debito)
      ) {
        proximoTipoSumido = null;
      }
    } else if (!configDoCartao) {
      proximoTipoSumido = null;
    }
    tipoSumidoDaConfig = proximoTipoSumido;
    setRastroDaConfig({
      orderId,
      anterior: configDoCartao,
      tipoSumido: proximoTipoSumido,
    });
  }

  const configEfetiva: ConfigDoCartao | null = configDoCartao && {
    ...configDoCartao,
    credito:
      configDoCartao.credito &&
      !noLimite &&
      !tiposRecusados.includes("credit_card"),
    debito:
      configDoCartao.debito &&
      !noLimite &&
      !tiposRecusados.includes("debit_card"),
  };
  const ultimoTipoDesligado: TipoDeCartao | null =
    tiposRecusados.length > 0
      ? tiposRecusados[tiposRecusados.length - 1]
      : tipoSumidoDaConfig;
  const avisoDeTipoDesligado =
    ultimoTipoDesligado !== null &&
    configEfetiva !== null &&
    cartaoLigado(configEfetiva)
      ? avisoDeTipoDeCartaoDesligado(ultimoTipoDesligado)
      : null;
  const pagarComPix = (cartaoAindaVivo: boolean) => {
    setTrocouParaPix(true);
    onTrocarParaPix?.(cartaoAindaVivo);
  };

  // Diagnóstico do checkout (29/09/2026) — a troca cartão→PIX não pode
  // esconder a cobrança incerta: a tela do cartão esteve em cena nesta
  // montagem e a config sumiu DEPOIS (a loja desligou o cartão ou o
  // pagamento pelo app no meio do pagamento), o fallback assume DESMONTANDO
  // a tela do cartão — inclusive "em análise"/3DS, onde uma cobrança PODE
  // existir. Nesse caso a troca tem de avisar `cartaoAindaVivo: true`, para
  // o CheckoutView marcar a cobrança incerta e "Cancelar pedido" nunca
  // reaparecer sobre um cartão que o banco pode aprovar. Fallback que nasce
  // COM a tela (config ausente desde o primeiro render) nunca teve POST de
  // cartão — `false` continua sendo o valor verdadeiro ali. Estado, não ref:
  // o valor entra no `onClick` durante o render.
  const cartaoEmCena =
    metodo === "cartao" &&
    !trocouParaPix &&
    !!configEfetiva &&
    cartaoLigado(configEfetiva);
  const [cartaoEsteveEmCena, setCartaoEsteveEmCena] = useState(false);
  useEffect(() => {
    if (cartaoEmCena) setCartaoEsteveEmCena(true);
  }, [cartaoEmCena]);

  if (metodo === "cartao" && !trocouParaPix) {
    if (configEfetiva && cartaoLigado(configEfetiva)) {
      return (
        <PagamentoComCartao
          // Cada recusa remonta o formulário do zero, só com o que sobrou. O
          // pedido entra na chave: trocar de pedido desmonta o formulário do
          // anterior, e uma resposta atrasada dele não chega a este.
          key={`${orderId}|${tiposRecusados.join(",")}`}
          orderId={orderId}
          valor={valor}
          config={configEfetiva}
          emailDoPagador={emailDoPagador}
          onErro={onErro}
          onFormaDesligada={avisarFormaDesligada}
          onLimiteDeTentativas={() => setPedidoNoLimite(orderId)}
          onPagarComPix={pagarComPix}
          onCobrancaEmDuvida={onCobrancaEmDuvida}
          onCartaoEmCurso={onCartaoEmCurso}
          onCartaoNoAr={onCartaoNoAr}
          cartaoEncerrado={cartaoEncerrado}
          onCartaoEncerradoPelaConsulta={onCartaoEncerradoPelaConsulta}
          onVerMeusPedidos={onVerMeusPedidos}
          onVoltarAoCarrinho={onVoltarAoCarrinho}
          pedidoMortoNoServidor={pedidoMortoNoServidor}
          sessaoAtiva={sessaoAtiva}
          onEntrarDeNovo={onEntrarDeNovo}
          // A falha de carga do formulário agora é da tela do cartão (antes
          // subia ao CheckoutView, que escondia "Pagar com PIX" com a cobrança
          // do pedido incerta): a mesma guarda viaja junto.
          cobrancaIncerta={cobrancaIncerta}
          avisoDeTipoDesligado={avisoDeTipoDesligado}
        />
      );
    }
    // A loja desligou o cartão entre a escolha e a tela de pagamento (ou a
    // config sumiu). Se a tela do cartão ESTEVE em cena nesta montagem, uma
    // cobrança pode existir — ver o comentário de `cartaoEsteveEmCena`.
    return (
      <div className="mx-auto w-full max-w-md space-y-3 rounded-2xl border border-zinc-100 bg-white p-4 text-center sm:p-6">
        <p className="text-sm text-zinc-700">
          {noLimite
            ? MENSAGEM_LIMITE_DE_TENTATIVAS
            : "O pagamento com cartão não está disponível nesta loja agora."}
        </p>
        {cobrancaIncerta ? (
          <>
            {/* C5 (front B2): sem order conhecida aqui, nunca "em análise". */}
            <p className="text-sm text-amber-800">
              Não conseguimos confirmar se uma tentativa anterior com cartão foi
              cobrada. Acompanhe o pedido antes de tentar outra forma de
              pagamento.
            </p>
            {onVerMeusPedidos && (
              <button
                type="button"
                onClick={onVerMeusPedidos}
                className="flex min-h-12 w-full items-center justify-center rounded-xl bg-zinc-900 px-4 py-3 text-sm font-bold text-white active:bg-zinc-700"
              >
                Ver meus pedidos
              </button>
            )}
          </>
        ) : (
          <button
            type="button"
            onClick={() => pagarComPix(!noLimite && cartaoEsteveEmCena)}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-zinc-900 px-4 py-3 text-sm font-bold text-white active:bg-zinc-700"
          >
            Pagar com PIX
          </button>
        )}
      </div>
    );
  }

  return (
    <PagamentoComPix
      orderId={orderId}
      valor={valor}
      onErro={onErro}
      pedidoMortoNoServidor={pedidoMortoNoServidor}
      onVerMeusPedidos={onVerMeusPedidos}
      onVoltarAoCarrinho={onVoltarAoCarrinho}
      onRelerPagamentoPix={sessaoAtiva ? onRelerPagamentoPix : undefined}
      sessaoRecusadaNaReleituraPix={sessaoRecusadaNaReleituraPix}
      sessaoAtiva={sessaoAtiva}
      onEntrarDeNovo={onEntrarDeNovo}
    />
  );
}

/** Mesmo aviso do código expirado, sem promessa de confirmação em estado final. */
export function AvisoDePixEncerrado({
  orderId,
  onVerMeusPedidos,
  onVoltarAoCarrinho,
  pagamentoNaoConcluido = false,
}: {
  orderId: string;
  onVerMeusPedidos?: () => void;
  onVoltarAoCarrinho?: () => void;
  pagamentoNaoConcluido?: boolean;
}) {
  const idTitulo = useId();
  const idAvisoDoCarrinho = useId();
  return (
    <section
      aria-labelledby={idTitulo}
      className="mx-auto w-full max-w-md space-y-4 rounded-2xl border border-zinc-100 bg-white p-4 sm:p-6"
    >
      <header className="space-y-1 text-center">
        <h2
          id={idTitulo}
          className="text-xs font-bold uppercase tracking-wider text-zinc-500"
        >
          Pagamento via Pix
        </h2>
        {orderId && (
          <p className="text-xs text-zinc-500">
            Pedido #{numeroDoPedido(orderId)}
          </p>
        )}
      </header>
      <div
        role="alert"
        className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3"
      >
        <AlertCircle
          aria-hidden="true"
          className="mt-0.5 size-5 shrink-0 text-amber-600"
        />
        <p className="text-sm text-amber-800">
          {pagamentoNaoConcluido
            ? "Este pagamento não foi concluído. Confira em Meus pedidos antes de fazer um novo pedido."
            : "Este código não vale mais. Já pagou? Não faça outro pedido. Confira em Meus pedidos se o pagamento foi confirmado."}
        </p>
      </div>
      {onVerMeusPedidos && (
        <Button
          type="button"
          onClick={onVerMeusPedidos}
          className="min-h-12 w-full rounded-xl bg-zinc-900 font-bold text-white hover:bg-zinc-800 active:bg-zinc-700"
        >
          Ver meus pedidos
        </Button>
      )}
      {onVoltarAoCarrinho && (
        <div className="space-y-2">
          {!pagamentoNaoConcluido && (
            <p id={idAvisoDoCarrinho} className="text-sm text-zinc-700">
              Volte ao carrinho só se não pagou.
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={onVoltarAoCarrinho}
            aria-describedby={
              pagamentoNaoConcluido ? undefined : idAvisoDoCarrinho
            }
            className="min-h-12 w-full rounded-xl border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900"
          >
            Voltar ao carrinho
          </Button>
        </div>
      )}
    </section>
  );
}

export type ResultadoDaLeituraPix = boolean | "sessao_vencida" | undefined;
type RelerPagamentoPix = () => Promise<ResultadoDaLeituraPix> | undefined;

/**
 * O QR na tela e a sessão já caiu: o título do aviso, no molde do cartão. O
 * checkout de visitante que remonta depois da queda usa a mesma frase.
 */
export const AVISO_PIX_SEM_SESSAO =
  "Sua sessão venceu. Entre de novo para conferir este pagamento — não pague de novo.";

const AVISO_SESSAO_VENCIDA_NO_PIX =
  "Sua sessão venceu. Entre de novo para ver se o pagamento foi confirmado. Não pague de novo.";

const INTERVALO_VERIFICAR_PIX_MS = 15_000;
const LIMITE_VERIFICACOES_PIX = 5;
const PRAZO_VERIFICAR_PIX_MS = 35_000;

// Reabrir o mesmo QR nesta execução do app não devolve o orçamento de
// consultas. O limite é da interface, não um rate limit do servidor.
const tentativasDeVerificarPix = new Map<
  string,
  { total: number; liberaEm: number }
>();
const verificacoesPixEmVoo = new Set<string>();

function VerificarPix({
  orderId,
  tentativaId,
  criarPagamento,
  relerPagamento,
  sessaoRecusadaNaReleitura,
}: {
  orderId: string;
  tentativaId: string;
  criarPagamento: CriarPagamento;
  relerPagamento: RelerPagamentoPix;
  sessaoRecusadaNaReleitura: boolean;
}) {
  const [total, setTotal] = useState(
    () => tentativasDeVerificarPix.get(tentativaId)?.total ?? 0,
  );
  const [liberaEm, setLiberaEm] = useState(
    () => tentativasDeVerificarPix.get(tentativaId)?.liberaEm ?? 0,
  );
  const [verificando, setVerificando] = useState(false);
  const [semConfirmacao, setSemConfirmacao] = useState(false);
  const [semConexao, setSemConexao] = useState(false);
  const [sessaoRecusada, setSessaoRecusada] = useState(false);
  const avisarDaSessao = sessaoRecusada || sessaoRecusadaNaReleitura;
  const idAviso = useId();
  const idEspera = useId();
  const montadoRef = useRef(false);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!liberaEm) return;
    const timer = setTimeout(
      () => setLiberaEm(0),
      Math.max(0, Math.ceil(liberaEm - performance.now())),
    );
    return () => clearTimeout(timer);
  }, [liberaEm]);

  const verificar = async () => {
    const anterior = tentativasDeVerificarPix.get(tentativaId);
    const agora = performance.now();
    if (
      verificando ||
      verificacoesPixEmVoo.has(tentativaId) ||
      (anterior &&
        (anterior.total >= LIMITE_VERIFICACOES_PIX ||
          agora < anterior.liberaEm))
    ) {
      return;
    }
    const tentativa = {
      total: (anterior?.total ?? 0) + 1,
      liberaEm: agora + INTERVALO_VERIFICAR_PIX_MS,
    };
    // A trava é síncrona (dois cliques antes do render) e vale até se o QR
    // desmontar. A recusa de sessão nunca entra no orçamento do Pix.
    verificacoesPixEmVoo.add(tentativaId);
    setVerificando(true);
    setSemConfirmacao(false);
    setSemConexao(false);

    let confirmado = false;
    let sessaoVencida = false;
    let conexaoCaiu = false;
    let encerrado = false;
    try {
      const resposta = await comTempoLimite(
        criarPagamento({ orderId, metodo: "verificar" }),
        PRAZO_VERIFICAR_PIX_MS,
      );
      if (montadoRef.current && resposta.verificacao === "pago") {
        // A consulta não decide a tela: a releitura do checkout trata pago,
        // pago fora do prazo e pedido cancelado exatamente como no polling.
        const resultado = await comTempoLimite(
          Promise.resolve(relerPagamento()),
          PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
        );
        sessaoVencida = resultado === "sessao_vencida";
        confirmado = resultado === true;
      }
    } catch (erro) {
      const erroObj = erro as {
        httpStatus?: unknown;
        conexaoCaiu?: unknown;
        terminal?: unknown;
      } | null;
      // A edge pode recusar a sessão antes de chegar à releitura do pedido:
      // 401 (gateway) ou 404 terminal sem sessão local (na janela em que a
      // renovação do login falha, a chamada sai só com a chave pública).
      sessaoVencida = await erroDaEdgeESessaoVencida(erro);
      // A rede falhou sem resposta. O pedido PODE ter chegado ao servidor (o
      // iPhone trocando de app no meio do envio; 546/504 do gateway sem CORS),
      // mas aqui a chamada é só LEITURA — verificar não cobra nada —, então não
      // gastar a tentativa é seguro. Esta marca NÃO autoriza "repetir sem
      // risco" num fluxo que grava (criar Pix/cartão): lá a resposta perdida
      // pode já ter cobrado.
      conexaoCaiu = erroObj?.conexaoCaiu === true;
      // 409 com `terminal: true` (pedido expirado ou cancelado na edge): relê o
      // banco na hora para a tela mostrar o estado real, sem gastar tentativa
      // nem exibir "Ainda não confirmado".
      encerrado = erroObj?.httpStatus === 409 && erroObj?.terminal === true;
      // Outros erros são incerteza, nunca recusa nem nova cobrança.
    }
    if (encerrado && montadoRef.current) {
      try {
        const resultado = await comTempoLimite(
          Promise.resolve(relerPagamento()),
          PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
        );
        sessaoVencida = resultado === "sessao_vencida";
      } catch {
        // A releitura antecipa o estado real do banco; se falhar ou estourar o
        // prazo, o polling segue e o botão não fica travado.
      }
    }
    verificacoesPixEmVoo.delete(tentativaId);
    const gasta = !sessaoVencida && !conexaoCaiu && !encerrado;
    if (gasta) tentativasDeVerificarPix.set(tentativaId, tentativa);
    if (!montadoRef.current) return;
    if (gasta) {
      setTotal(tentativa.total);
      setLiberaEm(
        tentativa.liberaEm > performance.now() ? tentativa.liberaEm : 0,
      );
    }
    setSessaoRecusada(sessaoVencida);
    setSemConfirmacao(gasta && !confirmado);
    setSemConexao(conexaoCaiu);
    setVerificando(false);
  };

  const esgotou = total >= LIMITE_VERIFICACOES_PIX;
  const avisoEsgotado = esgotou && !verificando;
  const esperandoIntervalo = !verificando && !esgotou && liberaEm !== 0;
  // Leitor de tela (27/11/2026): o botão desabilitado aponta para o motivo.
  // "Verificando…" já é o próprio motivo; esgotado aponta para o aviso; no
  // intervalo, um texto só para o leitor diz quando libera. O motivo do
  // intervalo fica FORA da região viva: é lido ao chegar no botão, sem
  // anúncio a cada consulta.
  const motivoDesabilitado = avisoEsgotado
    ? idAviso
    : esperandoIntervalo
      ? idEspera
      : undefined;
  return (
    <div className="lg:col-start-1">
      <button
        type="button"
        onClick={verificar}
        disabled={verificando || liberaEm !== 0 || esgotou}
        aria-describedby={motivoDesabilitado}
        className="min-h-11 w-full rounded-xl border border-zinc-300 px-4 py-2 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-60"
      >
        {verificando ? "Verificando…" : "Já paguei — verificar"}
      </button>
      {esperandoIntervalo && (
        <span id={idEspera} className="sr-only">
          {`Aguarde até ${INTERVALO_VERIFICAR_PIX_MS / 1000} segundos para verificar de novo.`}
        </span>
      )}
      {/* O aviso de esgotado mora na MESMA região viva, já montada: antes ele
        entrava num parágrafo à parte, fora dela, e a última consulta
        terminava em silêncio para o leitor de tela. */}
      <p id={idAviso} aria-live="polite" className="text-sm text-zinc-600">
        {avisarDaSessao && AVISO_SESSAO_VENCIDA_NO_PIX}
        {!avisarDaSessao &&
          semConexao &&
          "Sem conexão agora: esta tentativa não foi gasta. Se já pagou, não pague de novo: confira a internet e toque de novo."}
        {!avisarDaSessao &&
          semConfirmacao &&
          !esgotou &&
          "Ainda não confirmado. Se você já pagou no banco, não pague de novo: aguarde aqui ou confira em Meus pedidos, na aba Em andamento ou no Histórico."}
        {!avisarDaSessao &&
          avisoEsgotado &&
          "As verificações manuais deste Pix acabaram. Acompanhe a confirmação nesta tela ou em Meus pedidos."}
      </p>
    </div>
  );
}

function PagamentoComPix({
  orderId,
  valor,
  onErro,
  pedidoMortoNoServidor = false,
  onVerMeusPedidos,
  onVoltarAoCarrinho,
  onRelerPagamentoPix,
  sessaoRecusadaNaReleituraPix = false,
  sessaoAtiva = true,
  onEntrarDeNovo,
}: {
  orderId: string;
  valor: number;
  pedidoMortoNoServidor?: boolean;
  // Saída do aviso de pedido morto: leva à lista de pedidos. Ausente = o
  // botão não aparece (nunca um botão mudo).
  onVerMeusPedidos?: () => void;
  // Outra saída do mesmo aviso: volta ao carrinho com os itens (lote 210).
  onVoltarAoCarrinho?: () => void;
  onRelerPagamentoPix?: RelerPagamentoPix;
  sessaoRecusadaNaReleituraPix?: boolean;
  // Sem sessão a releitura do pedido é recusada (e "Já paguei — verificar"
  // nem aparece): a tela pede para entrar de novo. Só aparência e destino do
  // botão — o Pix, a cobrança e a verificação do CheckoutView não mudam.
  sessaoAtiva?: boolean;
  onEntrarDeNovo?: () => void;
  // Terceiro parâmetro opcional — ver `SinalDeErroPagamento`.
  onErro: (
    msg: string,
    categoria: CategoriaErroPagamento,
    sinal?: SinalDeErroPagamento,
  ) => void;
}) {
  // Achado 4 da revisão do CHECKOUT-090 (16/08/2026): `isAdmin=false`, não
  // `true` — este componente é do CLIENTE. Era inofensivo porque
  // `enabled=false` desliga o efeito inteiro antes de `isAdmin` importar
  // (useOrders.ts), mas era a mesma forma do bug que a tarefa corrigiu em
  // CheckoutView. `enabled=false` continua CORRETO aqui: este componente só
  // usa `criarPagamento` e não precisa de realtime — quem detecta a
  // confirmação de pagamento é o CheckoutView, não ele.
  const { criarPagamento } = useOrders(false, false);
  // `expiraEm` vem junto do PIX, da resposta da edge function — é o prazo que
  // está gravado na linha do pedido, o mesmo que o pg_cron vai ler.
  const [pix, setPix] = useState<(DadosDoPix & { orderId: string }) | null>(
    null,
  );
  // B4: a edge devolveu 'pago' — sem QR (cartão já aprovado) ou com o QR de
  // um PIX já pago (ver `classificarRespostaPagamento`, acima). Estado final e exclusivo
  // com `pix`: quem confirma de vez continua sendo o webhook/CheckoutView,
  // esta tela só troca o erro falso de QR por um aviso honesto.
  const [confirmado, setConfirmado] = useState(false);

  // Padrão de ref para callback em recurso imperativo. `onErro` é tipicamente
  // um closure inline de quem consome o componente (`onErro={(m) =>
  // setErro(m)}`), e MUDA de identidade a cada re-render do pai — um toast,
  // um evento realtime do useOrders, o aviso estimado de prazo. Se
  // `onErro` estivesse nas deps do efeito abaixo, cada re-render do pai
  // dispararia `criarPagamento` de novo, silenciosamente (na época do
  // Payment Brick, desmontava o Brick vivo com o formulário digitado — o
  // cartão, `PagamentoComCartao.tsx`, usa o mesmo padrão pelo mesmo motivo).
  //
  // A atualização do `.current` vai num `useEffect` sem deps (roda depois de
  // TODO render), não direto no corpo do componente: mutar ref durante o
  // render é erro do `eslint-plugin-react-hooks` ("Cannot access refs during
  // render") — o valor só precisa estar atualizado antes da PRÓXIMA vez que
  // um callback assíncrono o ler, nunca durante a renderização.
  const onErroRef = useRef(onErro);
  useEffect(() => {
    onErroRef.current = onErro;
  });

  // Relógio do prazo — AVISO ESTIMADO, nunca decisão. `agora` é o relógio
  // DESTE aparelho, e relógio de celular erra (o mesmo risco que o
  // CheckoutView documenta no comentário de TETO_TICKS_VERIFICACAO_PAGAMENTO):
  // um aparelho 40 min adiantado veria o horário "passar" com o Pix ainda
  // valendo no servidor. Por isso, passado o horário previsto, a tela só
  // AVISA com prudência — QR, código, botão de copiar e link continuam
  // funcionando até o servidor decidir; o CheckoutView acompanha a confirmação
  // do pagamento. Nada aqui muda status de pagamento, reserva nem
  // cria cobrança.
  const [agora, setAgora] = useState(() => Date.now());
  const expiraEmMs = lerPrazoDoPixEmMs(pix?.expiraEm);
  const prazoConhecido = Number.isFinite(expiraEmMs);
  const horarioPrevistoPassou = prazoDoPixPassou(expiraEmMs, agora);

  useEffect(() => {
    if (!prazoConhecido) return;
    const atualizar = () => setAgora(Date.now());
    // Sem contagem regressiva: a resposta não traz a hora do servidor, então
    // um aparelho atrasado inventaria minutos de validade. A checagem local
    // serve só para mostrar ou retirar o aviso prudente. Continua ativa
    // depois do horário para reagir se o próprio relógio for corrigido.
    const id = setInterval(atualizar, 10_000);
    document.addEventListener("visibilitychange", atualizar);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", atualizar);
    };
  }, [prazoConhecido]);

  useEffect(() => {
    return dispararPagamentoPix({
      orderId,
      criarPagamento,
      onErro: (msg, categoria, sinal) => {
        if (sinal) onErroRef.current(msg, categoria, sinal);
        else onErroRef.current(msg, categoria);
      },
      // `agora` nasce na montagem, que pode ter sido minutos antes do QR
      // chegar: sincroniza junto do Pix para o aviso começar correto.
      onPix: (dados) => {
        setAgora(Date.now());
        setPix({ ...dados, orderId });
      },
      onConfirmado: () => setConfirmado(true),
    });
    // `onErro` de propósito fora das deps — ver o comentário do onErroRef
    // acima. O disparo só repete se `orderId` (primitivo) ou `criarPagamento`
    // (useCallback(..., []) em useOrders.ts) mudarem de identidade — na
    // prática, só remontando o componente inteiro (CheckoutView troca a
    // tela de erro por um `<PagamentoOnline>` novo em "Tentar de novo").
  }, [orderId, criarPagamento]);

  // Brief "o app não mente quando copia" (08/09/2026): o botão chamava
  // `navigator.clipboard.writeText(...)` sem await, sem catch e sem NENHUM
  // aviso — nem quando dava certo. Agora `copiarParaClipboard` (mesma peça do
  // painel) diz o que aconteceu de verdade: sucesso muda o próprio texto do
  // botão por ~2s (o botão está no centro da atenção nesta tela — um toast
  // sumiria sem ninguém notar); falha mostra o código num campo selecionável,
  // porque sem cópia automática o cliente ainda precisa conseguir pagar.
  const [pixCopiado, setPixCopiado] = useState(false);
  const [pixFalhouCopia, setPixFalhouCopia] = useState(false);
  // Cada falha de cópia leva o foco ao campo do código (que se seleciona ao
  // receber foco). Contador, e não o booleano acima: a segunda falha seguida
  // não muda o booleano e o foco não voltaria ao campo.
  const [falhasDeCopia, setFalhasDeCopia] = useState(0);
  const campoPixRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (falhasDeCopia > 0) campoPixRef.current?.focus();
  }, [falhasDeCopia]);
  // Um timer só por vez: dois toques seguidos em "Copiar" deixavam o timer do
  // PRIMEIRO apagar o "Copiado!" do segundo antes dos 2s, e o timer
  // sobrevivia à desmontagem da tela.
  // `montadoRef` fecha a janela do `await` da cópia: se a tela desmontar com
  // o clipboard ainda respondendo, o timer não chega a ser armado depois da
  // limpeza (achado 3 da revisão independente, 24/09/2026).
  const timerCopiadoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const montadoRef = useRef(false);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (timerCopiadoRef.current) clearTimeout(timerCopiadoRef.current);
      timerCopiadoRef.current = null;
    };
  }, []);

  const handleCopiarPix = async (codigo: string) => {
    // Laudo Opus A-1 (08/09/2026): `classificarRespostaPagamento` só recusa
    // o PIX quando faltam OS DOIS campos — a edge extrai `qr_code` e
    // `qr_code_base64` em separado, então o estado `{qrCodeBase64,
    // qrCode: undefined}` é alcançável. Sem esta guarda,
    // `copiarParaClipboard("")` resolveria `true` e o botão diria "Copiado!"
    // sem ter copiado nada. O botão já não renderiza quando `!pix.qrCode`
    // (abaixo); esta é a segunda trava, para uma refatoração futura que volte
    // a renderizar o botão sem QR não reabrir o mesmo defeito.
    //
    // SEM trava de horário aqui, de propósito: o relógio do aparelho não é
    // prova de vencimento (ver o comentário do relógio do prazo, acima).
    const ok = codigo !== "" && (await copiarParaClipboard(codigo));
    if (!montadoRef.current) return;
    if (!ok) {
      // Falha logo depois de um sucesso: o "Copiado!" do toque anterior sai
      // junto, senão o botão diria que copiou ao lado do aviso de falha.
      if (timerCopiadoRef.current) clearTimeout(timerCopiadoRef.current);
      timerCopiadoRef.current = null;
      setPixCopiado(false);
      setPixFalhouCopia(true);
      setFalhasDeCopia((n) => n + 1);
      return;
    }
    setPixFalhouCopia(false);
    setPixCopiado(true);
    if (timerCopiadoRef.current) clearTimeout(timerCopiadoRef.current);
    timerCopiadoRef.current = setTimeout(() => {
      timerCopiadoRef.current = null;
      setPixCopiado(false);
    }, 2000);
  };

  const idTitulo = useId();
  const idAvisoHorario = useId();

  // B4: cartão já aprovado, PIX pedido por cima — não existe QR para
  // desenhar, e não é falha nenhuma. Mesmo tom do "Pagamento aprovado!
  // Confirmando seu pedido…" do cartão (`PagamentoComCartao.tsx`).
  if (confirmado) {
    return (
      <div className="mx-auto w-full max-w-md space-y-4 rounded-2xl border border-zinc-100 bg-white p-4 sm:p-6">
        <p className="flex items-start gap-2 rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
          <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          Pagamento confirmado! Finalizando seu pedido…
        </p>
      </div>
    );
  }

  // F1 (04/10/2026): o servidor já gravou o pedido como morto — o código que
  // o cliente tem na mão o banco recusaria. QR, "Copiar código", o texto do
  // copia e cola e o link saem da tela; fica o aviso. Quem pagou antes
  // continua vendo a confirmação (o CheckoutView segue verificando e troca a
  // tela quando o pagamento atrasado chega). O texto NÃO diz "prazo de
  // reserva venceu": essa frase é da tela de "pago fora do prazo".
  if (pix && pedidoMortoNoServidor) {
    return (
      <AvisoDePixEncerrado
        orderId={orderId}
        onVerMeusPedidos={onVerMeusPedidos}
        onVoltarAoCarrinho={onVoltarAoCarrinho}
      />
    );
  }

  // Mesmo primeiro filho nos dois retornos: a região sobrevive à chegada do Pix.
  // Sem sessão o anúncio não convida a pagar: quem fala é o aviso abaixo.
  const anuncioPix = (
    <p aria-live="polite" className="sr-only">
      {pix?.qrCode && sessaoAtiva && "Pix pronto. Copie o código para pagar."}
    </p>
  );
  if (pix) {
    const tentativaId = `${orderId}:${pix.paymentId ?? ""}`;
    const valorConhecido = Number.isFinite(valor) && valor > 0;
    const descritoPeloAviso = horarioPrevistoPassou
      ? idAvisoHorario
      : undefined;

    // Ordem pensada para o CELULAR (24/09/2026): quem paga no mesmo aparelho
    // não consegue escanear a própria tela — o caminho dele é copiar e colar
    // no app do banco. Por isso valor → prazo → botão de copiar vêm antes do
    // QR; o QR fica logo abaixo para quem paga lendo com outro aparelho.
    //
    // Computador (P77, `lg:` = 1024 px ou mais): a coluna de 420 px empilhava o
    // QR por último e ele ficava CORTADO na primeira tela (1280x720, 1366x768).
    // Quando a tela tem o QR (`has-[figure]`), a seção vira duas colunas: tudo
    // o que o celular já mostra (valor, prazo, copiar, código, passos) na da
    // esquerda; o QR sozinho na da direita, no topo. A figura continua DEPOIS
    // do botão no DOM — a ordem de leitura e de foco é a do celular — e só a
    // posição na grade a leva para a direita; ela não tem nada focável.
    // A coluna do checkout (CheckoutView) alarga com a MESMA condição.
    return (
      <>
        {anuncioPix}
        <section
          aria-labelledby={idTitulo}
          className="mx-auto w-full max-w-md space-y-4 rounded-2xl border border-zinc-100 bg-white p-4 sm:p-6 lg:max-w-3xl lg:has-[figure]:grid lg:has-[figure]:grid-cols-[minmax(0,1fr)_15rem] lg:has-[figure]:items-start lg:has-[figure]:gap-x-8"
        >
          <header className="space-y-1 text-center">
            <h2
              id={idTitulo}
              className="text-xs font-bold uppercase tracking-wider text-zinc-500"
            >
              Pagamento via Pix
            </h2>
            {valorConhecido && (
              <p className="text-[length:min(1.875rem,11vw)] font-black tabular-nums leading-[1.2] text-zinc-900">
                {formatCurrency(valor)}
              </p>
            )}
            {orderId && (
              <p className="text-xs text-zinc-500">
                Pedido #{numeroDoPedido(orderId)}
              </p>
            )}
          </header>

          {/* Sessão vencida com o QR na tela (caça 29/11/2026): sem a conta,
            a confirmação não chega a esta tela e "Já paguei — verificar" some
            — a cliente ficava só com o QR, sem saber se pagou, e podia pagar
            de novo. Mesmo aviso e mesmo jeito da tela do cartão (foco no
            título, "Entrar de novo" pelo mesmo caminho). O QR e o código
            seguem: são a MESMA cobrança, nenhuma nova nasce aqui. Antes do
            código, para ser lido primeiro. */}
          {!sessaoAtiva && (
            <div className="lg:col-start-1">
              <PainelDoCartao
                tom="alerta"
                focarNoTitulo
                titulo={AVISO_PIX_SEM_SESSAO}
              >
                {onEntrarDeNovo && (
                  <BotaoDoCartao variante="primario" onClick={onEntrarDeNovo}>
                    Entrar de novo
                  </BotaoDoCartao>
                )}
                {onVerMeusPedidos && (
                  <BotaoDoCartao onClick={onVerMeusPedidos}>
                    Ver meus pedidos
                  </BotaoDoCartao>
                )}
              </PainelDoCartao>
            </div>
          )}

          {/* Prazo. Só o horário INFORMADO, sem contagem regressiva: a
            resposta não traz a hora do servidor, e um aparelho atrasado
            inventaria minutos de validade (ver o efeito do relógio acima).
            Passado o horário previsto, esta caixa sai e fica só o aviso
            abaixo, que já traz o horário — duas caixas âmbar empilhadas
            diziam a mesma coisa duas vezes na tela pequena. */}
          {!horarioPrevistoPassou && (
            <p className="flex items-start gap-2 rounded-xl border border-zinc-100 bg-zinc-50 p-3 text-sm text-zinc-700">
              <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {prazoConhecido ? (
                <span>
                  Prazo informado: até{" "}
                  <strong className="tabular-nums">
                    {formatarPrazo(expiraEmMs, agora)}
                  </strong>
                  . Confira a validade no app do seu banco.
                </span>
              ) : (
                // Prazo ilegível: não inventar horário nem declarar vencido —
                // o botão continua valendo e o banco do cliente mostra a
                // validade.
                <span>
                  Não conseguimos ler o prazo deste Pix. Confira a validade no
                  app do seu banco antes de pagar.
                </span>
              )}
            </p>
          )}

          {/* Região viva SEMPRE montada (mesmo motivo do Laudo Opus A-2,
            abaixo): o aviso do horário previsto aparece DENTRO dela, e o
            leitor de tela só anuncia mudança em região que já existia. Sem
            `role="status"` de propósito — esse papel é da região de falha de
            cópia, e há teste que a acha pelo papel.

            O texto é PRUDENTE de propósito: quem sabe se o Pix venceu é o
            servidor, não o relógio deste aparelho. Nada de "expirou". */}
          <div aria-live="polite">
            {horarioPrevistoPassou && (
              <div
                id={idAvisoHorario}
                className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3"
              >
                <AlertCircle
                  aria-hidden="true"
                  className="mt-0.5 size-5 shrink-0 text-amber-600"
                />
                <div className="space-y-1 text-sm text-amber-800">
                  <p className="font-semibold">
                    O horário previsto para pagar já passou.
                  </p>
                  <p>
                    O prazo informado era até {formatarPrazo(expiraEmMs, agora)}
                    , e pelo relógio deste aparelho esse horário já passou.
                    {/* Sem sessão a confirmação NÃO chega a esta tela, e nada
                      de convite a pedido novo: o aviso da sessão manda entrar
                      e conferir antes. */}
                    {sessaoAtiva &&
                      " Se você já pagou, continue nesta tela: a confirmação aparece aqui. Se ainda não pagou, o banco pode recusar este código — nesse caso, faça um pedido novo."}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Laudo Opus A-1 (08/09/2026): sem `qrCode` não existe código para
            copiar — não oferecer o botão nem o campo de falha. O cliente
            segue pelo QR abaixo e pelo link "Pagar pelo Mercado Pago", que
            já são condicionais ao próprio campo existir. */}
          {pix.qrCode && (
            <div className="space-y-2">
              {/* Alvo de toque de 48px (min-h-12) e texto de 14px: é a ação
                principal no celular. */}
              <button
                type="button"
                aria-describedby={descritoPeloAviso}
                onClick={() => handleCopiarPix(pix.qrCode ?? "")}
                className={cn(
                  "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold text-white transition-colors",
                  pixCopiado
                    ? "bg-emerald-700"
                    : "bg-zinc-900 active:bg-zinc-700",
                )}
              >
                {pixCopiado ? (
                  <Check aria-hidden="true" className="size-5" />
                ) : (
                  <Copy aria-hidden="true" className="size-5" />
                )}
                <span aria-live="polite">
                  {pixCopiado
                    ? "Copiado! Cole no app do seu banco"
                    : "Copiar código Pix"}
                </span>
              </button>
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Código copia e cola
                </p>
                {/* O clamp mora no <span>: no <p> com padding, a sobra da
                  3ª linha aparecia cortada ao meio dentro do padding. */}
                <p className="select-all break-all rounded-xl border border-zinc-200 bg-zinc-50 p-2 font-mono text-xs text-zinc-800">
                  <span className="line-clamp-2">{pix.qrCode}</span>
                </p>
              </div>
              {/* Laudo Opus A-2 (08/09/2026): container SEMPRE montado (vazio
                por padrão) com `role="status"`/`aria-live="polite"` — antes
                o <div> só entrava no DOM quando `pixFalhouCopia` virava true,
                e o leitor de tela precisa que a região JÁ EXISTA para
                anunciar o texto que aparece nela; inseri-la depois do fato
                silenciava exatamente o caso que precisa de aviso. */}
              {/* Só a frase mora na região de anúncio: com o campo dentro
                dela, o leitor de tela lia também os ~150 caracteres do
                código. O campo fica logo abaixo e recebe o foco na falha. */}
              <div role="status" aria-live="polite" className="space-y-1.5">
                {pixFalhouCopia && (
                  <p className="text-center text-sm text-zinc-600">
                    Não consegui copiar sozinho. Selecione o código abaixo e
                    copie.
                  </p>
                )}
              </div>
              {pixFalhouCopia && (
                <textarea
                  ref={campoPixRef}
                  readOnly
                  aria-label="Código Pix para copiar manualmente"
                  value={pix.qrCode ?? ""}
                  onFocus={(e) => e.currentTarget.select()}
                  rows={4}
                  className="w-full resize-none rounded-xl border border-zinc-200 bg-zinc-50 p-2 font-mono text-sm text-zinc-900"
                />
              )}
            </div>
          )}

          {pix.qrCodeBase64 ? (
            // `lg:!mt-0`: o `space-y-4` da seção põe margem de cima em todo filho
            // menos o primeiro, e a figura, no topo da 2ª coluna, não a quer.
            <figure className="space-y-2 lg:col-start-2 lg:row-span-6 lg:row-start-1 lg:!mt-0">
              {pix.qrCode && (
                <figcaption className="text-center text-xs text-zinc-500">
                  Pagando por outro aparelho? Escaneie o QR code.
                </figcaption>
              )}
              <img
                src={`data:image/png;base64,${pix.qrCodeBase64}`}
                alt="QR code do Pix"
                aria-describedby={descritoPeloAviso}
                className="mx-auto size-60 max-w-full rounded-xl border border-zinc-100 bg-white p-2"
              />
            </figure>
          ) : (
            // Degrada com honestidade: a edge extrai a imagem e o código em
            // separado, então pode faltar um dos dois — dizer o que existe em
            // vez de deixar um buraco na tela.
            <p className="rounded-xl bg-zinc-50 p-3 text-center text-sm text-zinc-600">
              A imagem do QR code não veio nesta cobrança.
              {pix.qrCode
                ? " Use o código copia e cola acima."
                : pix.ticketUrl
                  ? " Use o link do Mercado Pago abaixo."
                  : ""}
            </p>
          )}

          <ol className="list-inside list-decimal space-y-1 text-sm text-zinc-600">
            <li>Abra o app do seu banco e escolha pagar com Pix.</li>
            <li>Cole o código copia e cola ou escaneie o QR code.</li>
            <li>
              Confira o valor e confirme.
              {sessaoAtiva && " A confirmação aparece nesta tela."}
            </li>
          </ol>

          {pix.orderId === orderId && pix.aguardando && onRelerPagamentoPix && (
            <VerificarPix
              key={tentativaId}
              orderId={orderId}
              tentativaId={tentativaId}
              criarPagamento={criarPagamento}
              relerPagamento={onRelerPagamentoPix}
              sessaoRecusadaNaReleitura={sessaoRecusadaNaReleituraPix}
            />
          )}

          {pix.ticketUrl && (
            <a
              href={pix.ticketUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-describedby={descritoPeloAviso}
              className="flex min-h-11 items-center justify-center text-center text-sm font-medium text-zinc-600 underline"
            >
              Pagar pelo Mercado Pago
            </a>
          )}
        </section>
      </>
    );
  }

  // Pedido do dono (25/09/2026): sem Brick, este espaço nunca é preenchido
  // por um script de terceiro — precisa da própria tela dizer que está
  // gerando a cobrança, ou fica em branco até o QR chegar.
  return (
    <>
      {anuncioPix}
      <div
        role="status"
        aria-live="polite"
        className="mx-auto flex w-full max-w-md flex-col items-center justify-center gap-3 rounded-2xl border border-zinc-100 bg-white p-8"
      >
        <Loader2
          aria-hidden="true"
          className="size-6 animate-spin text-zinc-400"
        />
        <p className="text-sm text-zinc-500">Gerando o QR code do Pix…</p>
      </div>
    </>
  );
}
