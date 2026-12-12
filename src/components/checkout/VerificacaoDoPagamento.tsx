import { Button } from "@/components/ui/button";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { useOrders } from "@/hooks/useOrders";
import {
  type SituacaoDaSessao,
  erroDe404Terminal,
  erroIndicaSessaoVencida,
} from "@/lib/erro-de-sessao-do-pagamento";
import { situacaoDaSessao } from "@/lib/situacao-da-sessao";
import { AlertCircle, Check, Clock, Loader2, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  desafioConcluido,
  origemDoMercadoPago,
  urlDoDesafioValida,
} from "./PagamentoComCartao";
import { AVISO_PIX_SEM_SESSAO, comTempoLimite } from "./PagamentoOnline";
import { TituloQueRecebeOFoco } from "./TituloQueRecebeOFoco";

/**
 * C4 (M1, 02/10/2026) — a retomada de um pedido de CARTÃO EM DÚVIDA (a vaga
 * guarda o sentinela `verificando:...`). Antes, a tela não chamava nada e
 * prometia "daqui a alguns minutos (...) continua de onde parou" — falso:
 * nenhum componente resolvia o sentinela sozinho, e a retomada seguinte caía
 * na mesma trava (prova em scratchpad recuperacao/A1, desenho §4.4).
 *
 * Agora a tela pede à edge a CONSULTA sem cobrança
 * (`criarPagamento({ orderId, metodo: "verificar" })` — só GET no Mercado
 * Pago, só CAS/RPC de liberação no banco, nunca POST de cobrança) e mostra o
 * que ela responde, com texto verdadeiro:
 * - `sem_registro`: não dá para saber se houve cobrança. Nenhuma saída que
 *   cobra ou cancela (nem PIX, nem cartão novo, nem "Cancelar pedido", nem
 *   pedido novo — decisão do dono); "Falar com a loja" e a data REAL do
 *   cancelamento automático.
 * - `desafio3ds`: abre o desafio do banco (mesma validação de URL do cartão).
 *   C6 (P2, 02/10/2026): com a order CONFIRMADA pelo GET (`paymentId`) e o
 *   prazo do pedido legível na resposta, "Pagar com PIX" (o relógio do
 *   aparelho nunca o esconde; o prazo vencido o servidor recusa ao toque,
 *   com a frase terminal da edge) — a mesma saída da tela do
 *   cartão da sessão: o pai troca para o PIX, e o servidor (ramo f de
 *   `criar-pagamento`) cancela o 3DS confirmado no MP ANTES de criar o PIX,
 *   ou responde 409 `cartaoEmAnalise`. Esta tela nunca faz o POST.
 * - `em_analise`: SÓ com `paymentId` (existe order). Sem ele, a tela nunca
 *   promete "em análise" — cai no indisponível.
 * - `pago`: decide pelo STATUS, nunca pela presença de `paymentId`. Texto
 *   conservador: a resposta não distingue `pago` de `pago_apos_expirar`, nem
 *   aprovação do MP ainda não gravada no banco — nada de "pedido confirmado".
 * - `livre`/`recusado`/`pix`: a vaga não está mais em dúvida; a retomada
 *   volta ao pai (`onRetomadaLiberada`), que pede a escolha da forma — nada é
 *   cobrado sem toque do cliente. Com o prazo da reserva vencido, a tela diz
 *   isso e não reabre nada.
 * - 503/rede/tempo limite: indisponível, "Verificar de novo". 404/409
 *   (`terminal`): a frase da edge, sem "Verificar de novo".
 *
 * CADÊNCIA: uma consulta sozinha ao abrir; depois, só pelo botão, com
 * `INTERVALO_ENTRE_VERIFICACOES_MS` entre consultas e no máximo
 * `MAXIMO_DE_VERIFICACOES_PELO_BOTAO` toques por tela. Sem `setInterval`, sem
 * repetição automática — nem quando o desafio 3DS termina (o cliente toca em
 * "Verificar de novo"). Nada vai para `localStorage`/`sessionStorage`.
 */

/** Espera mínima entre o início de duas consultas. */
export const INTERVALO_ENTRE_VERIFICACOES_MS = 30_000;

/** Toques em "Verificar de novo" por tela (fora a consulta automática). */
export const MAXIMO_DE_VERIFICACOES_PELO_BOTAO = 5;

/**
 * Teto local de uma consulta: a edge pode fazer busca + GET no MP. Estourou,
 * a tela vira "indisponível" em vez de ficar presa em "consultando" — a
 * consulta não cobra, então perguntar de novo é seguro.
 */
export const TEMPO_LIMITE_DA_VERIFICACAO_MS = 35_000;

/** O que a vaga virou quando deixou de estar em dúvida. */
export type DesfechoQueLiberaARetomada = "livre" | "recusado" | "pix";

/**
 * C5 (front B2, 02/10/2026): a verificação aberta DENTRO da sessão, logo
 * depois de um POST de cartão que voltou SEM order confirmada. A resposta
 * desse POST já é a primeira consulta: a tela começa por ela, sem chamar a
 * edge sozinha, e a espera do botão conta a partir de agora — "Verificar de
 * novo" segue a mesma cadência (30 s, no máximo 5) e só usa `verificar`.
 * - `sem_registro`: o 200 do C3 (com a data real do cancelamento automático)
 *   ou o `aguardando` sem `paymentId` (sem data — a tela não inventa uma).
 * - `indisponivel`: o 503 do C3, ou o 200 sem status conhecido e sem order.
 */
export type PontoDePartidaDaVerificacao =
  | {
      readonly verificacao: "sem_registro";
      readonly canceladoAutomaticamenteAte?: string;
    }
  | { readonly verificacao: "indisponivel" };

type Situacao =
  // C5 (revisão, a11y): o primeiro quadro de toda verificação — a região de
  // status nasce montada e VAZIA, e o ponto de partida (ou o "Consultando…")
  // entra logo depois (o leitor de tela só anuncia mudança em região que já
  // existia). Sem texto, sem botão.
  | { readonly tipo: "abrindo" }
  | { readonly tipo: "consultando" }
  | { readonly tipo: "sem_registro"; readonly cancelamento: string | null }
  | { readonly tipo: "indisponivel" }
  | { readonly tipo: "sessao-vencida" }
  | { readonly tipo: "terminal"; readonly mensagem: string }
  | { readonly tipo: "pago" }
  | { readonly tipo: "em_analise" }
  // C6 (P2): `pix` diz se "Pagar com PIX" aparece — só com o prazo do pedido
  // (`expiraEm`) presente e legível. Só os três estados do desafio o
  // carregam: todos nascem de um `desafio3ds` COM `paymentId` (sem ele, a
  // resposta é "indisponível").
  | { readonly tipo: "desafio"; readonly url: string; readonly pix: boolean }
  | { readonly tipo: "desafio-sem-pagina"; readonly pix: boolean }
  | { readonly tipo: "desafio-concluido"; readonly pix: boolean }
  | {
      readonly tipo: "liberada";
      readonly verificacao: DesfechoQueLiberaARetomada;
    };

const MENSAGEM_TERMINAL_PADRAO = "Este pedido não pode ser pago agora.";

function textoNaoVazio(valor: unknown): valor is string {
  return typeof valor === "string" && valor.trim() !== "";
}

/** "03/10/2026 às 14:30" no relógio do aparelho; `null` se ilegível. */
function dataEHora(iso: unknown): string | null {
  if (!textoNaoVazio(iso)) return null;
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return null;
  const dia = data.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const hora = data.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${dia} às ${hora}`;
}

/**
 * C6 (P2): o desafio oferece o PIX? Falha FECHADA em DADO: prazo ausente ou
 * ilegível dá `false` (o servidor recusaria: "não tem prazo"). O prazo NÃO é
 * comparado com o relógio do aparelho — celular adiantado escondia a saída de
 * um pedido que o servidor deu como vivo (mesma ressalva B2/F5). Quem diz que
 * o prazo acabou é o 409 terminal de `criar-pagamento`, ao toque.
 */
function pixOferecido(expiraEm: unknown): boolean {
  return textoNaoVazio(expiraEm) && Number.isFinite(Date.parse(expiraEm));
}

/** O `pix` da situação — `false` fora dos três estados do desafio. */
function pixDaSituacao(situacao: Situacao): boolean {
  return (
    (situacao.tipo === "desafio" ||
      situacao.tipo === "desafio-sem-pagina" ||
      situacao.tipo === "desafio-concluido") &&
    situacao.pix
  );
}

/**
 * Traduz o 200 da consulta. O corpo é tratado como DESCONHECIDO — campo a
 * campo, falha fechada no indisponível (nunca num estado que promete algo).
 */
export function situacaoDaResposta(resposta: unknown): Situacao {
  if (typeof resposta !== "object" || resposta === null) {
    return { tipo: "indisponivel" };
  }
  const r = resposta as Record<string, unknown>;
  const temOrder = textoNaoVazio(r.paymentId);
  switch (r.verificacao) {
    case "pago":
      return { tipo: "pago" };
    case "sem_registro":
      return {
        tipo: "sem_registro",
        cancelamento: dataEHora(r.canceladoAutomaticamenteAte),
      };
    case "em_analise":
      return temOrder ? { tipo: "em_analise" } : { tipo: "indisponivel" };
    case "desafio3ds": {
      if (!temOrder) return { tipo: "indisponivel" };
      const url = (r.desafio3ds as { url?: unknown } | null | undefined)?.url;
      const pix = pixOferecido(r.expiraEm);
      return urlDoDesafioValida(url)
        ? { tipo: "desafio", url, pix }
        : { tipo: "desafio-sem-pagina", pix };
    }
    case "livre":
    case "recusado":
    case "pix":
      // F5 (04/10/2026): o prazo NÃO é comparado com o relógio do aparelho
      // aqui — relógio adiantado transformava uma resposta que o servidor deu
      // como viva em "o prazo acabou" (a ressalva B2 que o cartão já resolveu
      // em confirmacao-do-cartao.ts). Quem diz que o prazo acabou é o
      // servidor: o 409 terminal de `criar-pagamento` (`situacaoDoErro`) ou o
      // 409 da próxima chamada, quando o cliente escolher como pagar.
      return { tipo: "liberada", verificacao: r.verificacao };
    default:
      return { tipo: "indisponivel" };
  }
}

function situacaoDoPontoDePartida(
  ponto: PontoDePartidaDaVerificacao,
): Situacao {
  return ponto.verificacao === "sem_registro"
    ? {
        tipo: "sem_registro",
        cancelamento: dataEHora(ponto.canceladoAutomaticamenteAte),
      }
    : { tipo: "indisponivel" };
}

/**
 * Erro da consulta: só `terminal: true` literal é terminal — nunca o 503, e
 * nunca 404 terminal quando a leitura local confirma `"sem_sessao"` (na janela
 * em que a renovação do login falha, a chamada sai só com a chave pública e a
 * edge não sabe de quem é o pedido). 401 ou 404 terminal sem sessão viram
 * `"sessao-vencida"`, mantendo "Verificar de novo".
 * F3 (04/10/2026): a edge também marca `terminal: true` no 503 "Pagamento
 * indisponível." (credencial do Mercado Pago que não pôde ser lida agora),
 * que não fala do pedido. A consulta não cobra nada, então esse caso cai em
 * "indisponível" e mantém "Verificar de novo" (com o limite de toques de
 * sempre). Mesma régua do cartão (confirmacao-do-cartao.ts, achado M1).
 */
function situacaoDoErro(erro: unknown, sessao?: SituacaoDaSessao): Situacao {
  if (erroIndicaSessaoVencida(erro, sessao)) {
    return { tipo: "sessao-vencida" };
  }
  const e = erro as {
    terminal?: unknown;
    message?: unknown;
    httpStatus?: unknown;
  } | null;
  if (e?.terminal === true && e.httpStatus !== 503) {
    return {
      tipo: "terminal",
      mensagem: textoNaoVazio(e.message) ? e.message : MENSAGEM_TERMINAL_PADRAO,
    };
  }
  return { tipo: "indisponivel" };
}

// `desafio` fica DE FORA de propósito (revisão do C4, item 4): com o quadro
// do banco aberto, uma consulta troca a tela para "consultando" e remonta o
// quadro com a mesma URL — o cliente perde o que estava digitando no banco.
// O botão volta quando a página do desafio avisa que terminou.
const ESTADOS_QUE_PODEM_VERIFICAR_DE_NOVO: ReadonlySet<Situacao["tipo"]> =
  new Set([
    "sem_registro",
    "indisponivel",
    "sessao-vencida",
    "em_analise",
    "desafio-sem-pagina",
    "desafio-concluido",
  ]);

export function VerificacaoDoPagamento({
  orderId,
  onVerMeusPedidos,
  onFalarComALoja,
  onRetomadaLiberada,
  pontoDePartida,
  onPagarComPix,
}: Readonly<{
  orderId: string;
  onVerMeusPedidos: () => void;
  // Ausente = loja sem WhatsApp configurado: o botão não aparece.
  onFalarComALoja?: () => void;
  onRetomadaLiberada: (verificacao: DesfechoQueLiberaARetomada) => void;
  // C5: presente = a resposta do POST de cartão já foi a primeira consulta
  // (ver `PontoDePartidaDaVerificacao`). Lido só na montagem.
  pontoDePartida?: PontoDePartidaDaVerificacao;
  // C6 (P2): o pai sabe trocar para o PIX. Ausente = o botão não aparece.
  onPagarComPix?: () => void;
}>) {
  const { criarPagamento } = useOrders(false, false);
  // O primeiro quadro é sempre "abrindo" (região vazia): com ponto de
  // partida, o efeito de montagem, abaixo, o aplica; sem ele, a consulta da
  // montagem põe "Consultando…" — e a frase ENTRA numa região que já existia,
  // que é o que o leitor de tela anuncia (caça de leitor de tela, 27/11/2026).
  const [situacao, setSituacao] = useState<Situacao>({ tipo: "abrindo" });
  // Lido só na montagem (o pai não troca o ponto de partida de uma tela já
  // aberta; trocar exigiria remontar).
  const pontoDePartidaRef = useRef(pontoDePartida);
  const [toques, setToques] = useState(0);
  // Quando a espera do botão termina (início da última consulta + intervalo).
  // Com ponto de partida, a "última consulta" foi o POST que acabou de voltar.
  const [liberaBotaoEm, setLiberaBotaoEm] = useState<number | null>(() =>
    pontoDePartida ? Date.now() + INTERVALO_ENTRE_VERIFICACOES_MS : null,
  );
  const [botaoEmEspera, setBotaoEmEspera] = useState(true);
  // Só a resposta da consulta MAIS RECENTE desta montagem pinta a tela.
  const sequenciaRef = useRef(0);
  const montadoRef = useRef(false);
  // A consulta automática é UMA por montagem — o StrictMode remonta o efeito
  // (monta, desmonta, monta) com as mesmas refs, e o segundo passe não chama.
  // Com ponto de partida, NENHUMA: a resposta do POST já foi a consulta.
  const jaConsultouRef = useRef(pontoDePartida !== undefined);

  const consultar = useCallback(() => {
    sequenciaRef.current += 1;
    const numero = sequenciaRef.current;
    setBotaoEmEspera(true);
    setLiberaBotaoEm(Date.now() + INTERVALO_ENTRE_VERIFICACOES_MS);
    setSituacao({ tipo: "consultando" });
    const aplicar = (nova: Situacao) => {
      if (!montadoRef.current || numero !== sequenciaRef.current) return;
      setSituacao(nova);
      if (nova.tipo === "liberada") onRetomadaLiberada(nova.verificacao);
    };
    comTempoLimite(
      criarPagamento({ orderId, metodo: "verificar" }),
      TEMPO_LIMITE_DA_VERIFICACAO_MS,
    ).then(
      (resposta) => aplicar(situacaoDaResposta(resposta)),
      (erro) => {
        if (erroDe404Terminal(erro)) {
          void situacaoDaSessao().then((sessao) =>
            aplicar(situacaoDoErro(erro, sessao)),
          );
          return;
        }
        aplicar(situacaoDoErro(erro));
      },
    );
  }, [criarPagamento, orderId, onRetomadaLiberada]);

  // C5 (revisão, a11y): o ponto de partida entra DEPOIS do primeiro commit,
  // sem chamar a edge. Só sai de "abrindo": o StrictMode roda isto duas vezes
  // e a segunda não muda nada.
  useEffect(() => {
    const ponto = pontoDePartidaRef.current;
    if (!ponto) return;
    setSituacao((atual) =>
      atual.tipo === "abrindo" ? situacaoDoPontoDePartida(ponto) : atual,
    );
  }, []);

  useEffect(() => {
    montadoRef.current = true;
    if (!jaConsultouRef.current) {
      jaConsultouRef.current = true;
      consultar();
    }
    return () => {
      montadoRef.current = false;
    };
  }, [consultar]);

  // A espera do botão: um `setTimeout` que só DESTRAVA o botão — nunca
  // consulta nada sozinho.
  useEffect(() => {
    if (liberaBotaoEm === null) return;
    const id = setTimeout(
      () => setBotaoEmEspera(false),
      Math.max(0, liberaBotaoEm - Date.now()),
    );
    return () => clearTimeout(id);
  }, [liberaBotaoEm]);

  // 3-D Secure: a página do desafio avisa por `postMessage` quando o cliente
  // termina — só diz que TERMINOU. A tela troca o quadro pelo aviso e espera o
  // toque em "Verificar de novo" (sem consulta automática).
  const emDesafio = situacao.tipo === "desafio";
  useEffect(() => {
    if (!emDesafio) return;
    const aoReceberMensagem = (evento: MessageEvent) => {
      if (!origemDoMercadoPago(evento.origin)) return;
      if (!desafioConcluido(evento.data)) return;
      setSituacao((atual) =>
        atual.tipo === "desafio"
          ? { tipo: "desafio-concluido", pix: atual.pix }
          : atual,
      );
    };
    globalThis.addEventListener("message", aoReceberMensagem);
    return () => globalThis.removeEventListener("message", aoReceberMensagem);
  }, [emDesafio]);

  // Um toque só por tela: o pai desmonta esta tela ao trocar, mas dois toques
  // na mesma tarefa chegariam antes disso. Nenhum relógio do aparelho decide
  // aqui: o prazo é checado pelo servidor quando o PIX é pedido (409 terminal,
  // que a tela do PIX já mostra).
  const pixPedidoRef = useRef(false);
  const podePagarComPix =
    onPagarComPix !== undefined && pixDaSituacao(situacao);
  const pagarComPix = () => {
    if (!onPagarComPix || pixPedidoRef.current) return;
    pixPedidoRef.current = true;
    onPagarComPix();
  };

  const podeVerificarDeNovo = ESTADOS_QUE_PODEM_VERIFICAR_DE_NOVO.has(
    situacao.tipo,
  );
  const esgotouOsToques = toques >= MAXIMO_DE_VERIFICACOES_PELO_BOTAO;
  const verificarDeNovo = () => {
    if (botaoEmEspera || esgotouOsToques || !podeVerificarDeNovo) return;
    setToques((n) => n + 1);
    consultar();
  };

  const falha =
    situacao.tipo === "indisponivel"
      ? "Não foi possível consultar o pagamento agora."
      : situacao.tipo === "sessao-vencida"
        ? AVISO_PIX_SEM_SESSAO
        : situacao.tipo === "terminal"
          ? situacao.mensagem
          : null;

  return (
    <div className="pb-customer mx-auto min-h-dvh w-full max-w-md space-y-4 bg-gray-50/10 px-3.5 pt-4 lg:min-h-0">
      {/* Esta tela substitui a do cartão (o formulário some com o foco): o
          título recebe o foco, como nas outras telas de pagamento. */}
      <TituloQueRecebeOFoco
        nivel={1}
        semFocoNaAbertura
        className="text-lg font-bold text-foreground"
      >
        Situação do pagamento
      </TituloQueRecebeOFoco>

      {/* Região viva sempre montada: o leitor de tela só anuncia mudança em
          região que já existia. As falhas vão no `role="alert"` abaixo. */}
      <div role="status" aria-live="polite" className="space-y-3">
        {situacao.tipo === "consultando" && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            Consultando o pagamento com o banco…
          </p>
        )}
        {situacao.tipo === "sem_registro" && (
          <div className="space-y-2 rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-700">
            <p className="font-medium text-zinc-900">
              Não conseguimos confirmar com o banco se o pagamento com cartão
              deste pedido foi feito.
            </p>
            <p>Nenhuma cobrança nova será feita por aqui.</p>
            <p>
              Se o banco confirmar, o pedido aparece como pago em Meus pedidos.
            </p>
            <p>
              {situacao.cancelamento
                ? `Se nenhuma cobrança aparecer, o pedido é cancelado automaticamente a partir de ${situacao.cancelamento}.`
                : "Se nenhuma cobrança aparecer, o pedido é cancelado automaticamente."}
            </p>
          </div>
        )}
        {situacao.tipo === "em_analise" && (
          <p className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-800">
            <Clock aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            Pagamento em análise pelo banco.
          </p>
        )}
        {situacao.tipo === "pago" && (
          <p className="flex items-start gap-2 rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
            <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            Pagamento recebido. A confirmação do pedido aparece em Meus pedidos.
          </p>
        )}
        {situacao.tipo === "desafio" && (
          <p className="flex items-start gap-2 rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-900">
            <ShieldCheck
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-zinc-500"
            />
            Seu banco pediu uma confirmação de segurança para este pagamento.
            Siga as instruções abaixo.
          </p>
        )}
        {situacao.tipo === "desafio-sem-pagina" && (
          <p className="rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-900">
            Seu banco pediu uma confirmação de segurança para este pagamento,
            mas ela não pôde ser aberta aqui.
          </p>
        )}
        {situacao.tipo === "desafio-concluido" && (
          <p className="rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-900">
            Confirmação enviada ao banco. Toque em “Verificar de novo” para ver
            a resposta.
          </p>
        )}
        {podeVerificarDeNovo && esgotouOsToques && (
          <p className="text-xs text-zinc-500">
            Você já verificou várias vezes. Acompanhe a situação em Meus
            pedidos.
          </p>
        )}
        {podeVerificarDeNovo && !esgotouOsToques && botaoEmEspera && (
          <p className="text-xs text-zinc-500">
            Aguarde alguns segundos para verificar de novo.
          </p>
        )}
      </div>

      {falha !== null && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm font-medium text-red-700"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          {falha}
        </p>
      )}

      {situacao.tipo === "desafio" && (
        // credentialless: mesmo quadro do PagamentoComCartao (ver o
        // comentário de lá sobre o 3DS no Chrome).
        <iframe
          title="Autenticação do seu banco"
          src={situacao.url}
          credentialless=""
          className="h-[560px] max-h-[75dvh] w-full rounded-xl border border-zinc-200"
        />
      )}

      {podePagarComPix && (
        <>
          <p className="text-xs text-zinc-500">
            Não conseguiu concluir com o banco? Você pode pagar com PIX.
          </p>
          <Button
            onClick={pagarComPix}
            variant="outline"
            className="w-full rounded-xl"
          >
            Pagar com PIX
          </Button>
        </>
      )}
      {situacao.tipo === "sem_registro" && onFalarComALoja && (
        <BotaoWhatsapp onClick={onFalarComALoja} className="rounded-xl">
          Falar com a loja
        </BotaoWhatsapp>
      )}
      {podeVerificarDeNovo && !esgotouOsToques && (
        <Button
          onClick={verificarDeNovo}
          disabled={botaoEmEspera}
          className="w-full rounded-xl bg-zinc-900 text-white hover:bg-zinc-900/90"
        >
          Verificar de novo
        </Button>
      )}
      <Button
        onClick={onVerMeusPedidos}
        variant="outline"
        className="w-full rounded-xl"
      >
        Ver meus pedidos
      </Button>
    </div>
  );
}
