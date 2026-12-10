import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FolhaDaOrigemDoReembolso } from "@/components/admin/devolucoes/FolhaDaOrigemDoReembolso";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import {
  type LinhaEstornoDoPedido,
  useEstornosDoPedido,
} from "@/hooks/useEstornosDoPedido";
import { formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import { mensagemDoErro } from "@/lib/devolucao";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { ehConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import {
  BOTAO_POR_FORA_APOS_ESPERA,
  TEXTO_CONFIRMANDO,
  TEXTO_JA_POR_FORA,
  acoesDaLinha,
  confirmouPorForaAposEspera,
  linhaViva,
  textoReservado,
} from "@/lib/reembolso-em-duvida";
import { formatCurrency } from "@/lib/utils";
import type { Order } from "@/types";
import type { OrigemDaSaida } from "@/types/devolucao";
import { ChevronDown } from "lucide-react";

interface EstornoCardProps {
  order: Order;
  /** Sem internet, as ações que falam com o servidor ficam desligadas, como
   * nos outros cartões da ficha (etiqueta, rastreio). */
  isOffline?: boolean;
  /** Chamado quando o servidor confirma que o pedido inteiro virou `estornado`
   * (estorno manual ou saída total dos 7 dias), para atualizar ficha/lista/contadores. */
  onEstornado?: (orderId: string) => void;
}

const VALOR_MINIMO = 0.01;

// ANOTADO do laudo 08/09: "1.500,00" (pt-BR com separador de milhar) virava
// NaN — `Number("1.500,00".replace(",", "."))` = `Number("1.500.00")`. Regra:
// só remove os pontos de milhar e troca a vírgula por ponto quando o texto
// CASA o padrão pt-BR completo; fora disso, mantém o comportamento simples
// (vírgula única -> ponto), o que já aceitava "1500,50" e "1500.50". Texto
// com letra ("1e2") ou qualquer outro formato cai em `NaN` — o campo é
// SEMPRE um valor em reais, nunca notação científica.
// eslint-disable-next-line security/detect-unsafe-regex -- medido linear (<2 ms em 200 mil chars, laudo Opus 08/09 rodada 2): \d{3} de tamanho fixo dentro de (...)* não é ambíguo
const RE_VALOR_MILHAR_PT_BR = /^\d{1,3}(\.\d{3})*(,\d{1,2})?$/;
// eslint-disable-next-line security/detect-unsafe-regex -- medido linear (<2 ms em 200 mil chars, laudo Opus 08/09 rodada 2): \d{3} de tamanho fixo dentro de (...)* não é ambíguo
const RE_VALOR_SIMPLES = /^\d+([.,]\d+)?$/;

// O "R$" da frente (com ou sem espaço), como `parseValorBR` aceita nos outros
// campos de dinheiro: colar "R$ 50" virava NaN e a tela falava de faixa. Só o
// prefixo sai; o resto passa pelas MESMAS regras de antes, então todo texto
// sem "R$" dá o mesmo número (e a mesma chave de idempotência) de antes.
const RE_PREFIXO_REAIS = /^R\$\s*/i;

function paraNumero(valorBruto: string): number {
  const texto = valorBruto.trim().replace(RE_PREFIXO_REAIS, "");
  if (RE_VALOR_MILHAR_PT_BR.test(texto)) {
    return Number(texto.replace(/\./g, "").replace(",", "."));
  }
  if (RE_VALOR_SIMPLES.test(texto)) {
    return Number(texto.replace(",", "."));
  }
  return Number.NaN;
}

function atingiuTetoDeTentativas(linha: LinhaEstornoDoPedido): boolean {
  return linha.status === "em_processamento" && linha.tentativas >= 5;
}

interface TextoDaLinha {
  texto: string;
  /** Só `falhou` oferece nova tentativa — as demais (em andamento, teto,
   * chargeback, concluído, recusado) não têm ação nenhuma na linha. */
  podeTentarDeNovo: boolean;
}

/**
 * Texto de UMA linha de `order_refunds`, seguindo a máquina de estados do
 * plano-mãe de estorno. Nunca expõe `mp_refund_id`, id do Mercado Pago,
 * "PAY", "api." ou caminho — regra global do plano + M4 do laudo #436
 * (dinheiro sempre formatado com `formatCurrency`, nunca cru).
 */
function textoDaLinha(linha: LinhaEstornoDoPedido): TextoDaLinha {
  const valor = formatCurrency(linha.amount);
  const quando =
    formatarDataHoraBrasilia(linha.concluido_em, "curto") ||
    formatarDataHoraBrasilia(linha.created_at, "curto");
  const dataDaLinha = quando ? ` em ${quando}` : "";

  if (linha.mp_status === "charged_back") {
    if (linha.status === "em_processamento") {
      return {
        texto: `Contestação no cartão de ${valor} em análise no Mercado Pago — o valor fica reservado até a decisão.`,
        podeTentarDeNovo: false,
      };
    }
    if (linha.status === "concluido") {
      return {
        texto: `Contestação no cartão de ${valor} decidida contra a loja${dataDaLinha}: o dinheiro voltou ao cliente.`,
        podeTentarDeNovo: false,
      };
    }
    if (linha.status === "recusado") {
      return {
        texto: `Contestação de ${valor} decidida a favor da loja: o dinheiro ficou com você.`,
        podeTentarDeNovo: false,
      };
    }
  }

  // Teto de tentativas (pré-requisito 2 do plano): a linha fica travada em
  // `em_processamento` para sempre em vez de arriscar pagar duas vezes. NÃO
  // existe "Tentar de novo" aqui; a única saída é a dos 7 dias (lote R1), que
  // aparece abaixo da linha quando o SERVIDOR a libera.
  if (atingiuTetoDeTentativas(linha)) {
    return {
      texto: `A devolução de ${valor} não foi confirmada pelo Mercado Pago depois de 5 tentativas. Confira no painel do Mercado Pago se ela saiu; o valor fica reservado aqui até isso se resolver.`,
      podeTentarDeNovo: false,
    };
  }

  if (linha.status === "solicitado" || linha.status === "em_processamento") {
    return {
      texto: `Devolução de ${valor} em andamento — o Mercado Pago está processando. Eu aviso aqui quando concluir.`,
      podeTentarDeNovo: false,
    };
  }

  if (linha.status === "concluido") {
    if (linha.solicitado_por === "sistema") {
      return {
        texto: `${valor} devolvido fora do app (pelo painel do Mercado Pago)${dataDaLinha}`,
        podeTentarDeNovo: false,
      };
    }
    return {
      texto: `${valor} devolvido${dataDaLinha}`,
      podeTentarDeNovo: false,
    };
  }

  // Lote R1: o veredito "pode ter saído" é do SERVIDOR. Linha parada que
  // pode ter chegado ao Mercado Pago NUNCA ganha "Tentar de novo": a
  // tentativa nova vai com chave nova, o MP não deduplica e o cliente
  // receberia em dobro.
  const { podeRepetir, confirmando } = acoesDaLinha(linha);
  // Sem motivo gravado, a frase fecha com ponto (antes terminava em ": ").
  const motivo = linha.ultimo_erro?.trim() ? `: ${linha.ultimo_erro}` : ".";

  if (linha.status === "falhou") {
    if (confirmando) {
      return {
        texto: `A devolução de ${valor} não teve resposta certa do Mercado Pago. ${TEXTO_CONFIRMANDO}`,
        podeTentarDeNovo: false,
      };
    }
    return {
      texto: `A devolução de ${valor} não foi concluída${motivo}`,
      podeTentarDeNovo: podeRepetir,
    };
  }

  // `recusado`, sem chargeback envolvido.
  return {
    texto: `A devolução de ${valor} foi recusada${motivo}${confirmando ? ` ${TEXTO_CONFIRMANDO}` : ""}`,
    podeTentarDeNovo: false,
  };
}

function avisoDeDevolucoesEmAndamento(linhas: LinhaEstornoDoPedido[]): string {
  const emAndamento = linhas.filter(
    (linha) =>
      linha.mp_status !== "charged_back" &&
      (linhaViva(linha.status) ||
        (linha.status === "concluido" && linha.concluido_em === null) ||
        acoesDaLinha(linha).confirmando),
  );
  if (emAndamento.length === 0) return "";

  const devolucoes = emAndamento.map((linha) => {
    const valor =
      Number.isFinite(linha.amount) && linha.amount >= VALOR_MINIMO
        ? formatCurrency(linha.amount)
        : "";
    const quando = formatarDataHoraBrasilia(linha.created_at, "curto");
    if (emAndamento.length === 1) {
      return `Já existe uma devolução${valor ? ` de ${valor}` : ""} em andamento neste pedido.${quando ? ` Solicitada em ${quando}.` : ""}`;
    }
    if (!valor) return quando || "Valor não informado";
    return quando ? `${valor} — ${quando}` : valor;
  });
  if (emAndamento.length > 1) {
    devolucoes.unshift("Já existem devoluções em andamento neste pedido:");
  }
  const temDevolucaoTravada = emAndamento.some(
    (linha) =>
      atingiuTetoDeTentativas(linha) || acoesDaLinha(linha).confirmando,
  );
  devolucoes.push(
    temDevolucaoTravada
      ? "Confirme só se esta for OUTRA devolução. Antes de repetir, confira no painel do Mercado Pago se a anterior saiu."
      : "Confirme apenas se quiser devolver um valor adicional. Se estiver tentando repetir a devolução anterior, feche esta janela e acompanhe o andamento dela na ficha do pedido.",
  );
  return devolucoes.join("\n");
}

type EstadoDoCartao =
  | "bloqueado_status"
  | "bloqueado_entregue"
  | "devolucao_em_andamento"
  | "bloqueado_retorno"
  | "reservado"
  | "tudo_devolvido"
  | "normal";

// Regra do dono (24/08/2026), a mesma que a RPC `solicitar_estorno` recusa
// no servidor — aqui só EXPLICA antes do clique. Ordem importa: um pedido
// não cancelado nunca chega a precisar do produto de volta. Saldo zero com
// valor RESERVADO (linha resolvida por fora que o Mercado Pago ainda não
// respondeu, pedido ainda pago) NÃO é "tudo devolvido": é dinheiro preso até
// o MP responder, e a tela diz isso.
function estadoDoCartao(
  order: Order,
  disponivel: number,
  reservado: number,
  tudoDevolvido: boolean,
): EstadoDoCartao {
  // Para entregues e cancelados, saldo zero também pode significar que o
  // servidor já descontou uma devolução em curso ou em dúvida. Só os baldes
  // do servidor fecham a conta: `valor_estornado` não inclui reembolso manual.
  const estadoSemSaldo =
    reservado > 0
      ? "reservado"
      : tudoDevolvido
        ? "tudo_devolvido"
        : "devolucao_em_andamento";

  // LOTE-782: pedido ESTORNADO (o Mercado Pago cobriu o total, ou a lojista registrou que devolveu por
  // fora) fechou a conta: o servidor recusa devolução nova de pedido estornado (solicitar_estorno só
  // aceita pago/pago_apos_expirar), então "Devolver" ali só daria erro. O saldo de
  // pedido__saldo_a_estornar não olha o status do pedido e pode seguir acima de zero depois do "Já
  // estornei" (que não grava linha): quem decide aqui é o status. O reservado já é 0 neste caso.
  if (order.paymentStatus === "estornado") {
    return reservado > 0 ? "reservado" : "tudo_devolvido";
  }

  // Pedido ENTREGUE não se cancela: com saldo, o caminho é a devolução do
  // produto (seção Devoluções da ficha).
  if (order.status === "delivered") {
    return disponivel > 0 ? "bloqueado_entregue" : estadoSemSaldo;
  }
  if (order.status !== "cancelled") return "bloqueado_status";
  if (order.cancelledAfterShipping && !order.returnedToSellerAt) {
    return "bloqueado_retorno";
  }
  if (disponivel <= 0) return estadoSemSaldo;
  return "normal";
}

export function EstornoCard({
  order,
  isOffline = false,
  onEstornado,
}: Readonly<EstornoCardProps>) {
  const [estornadoLocalId, setEstornadoLocalId] = useState<string | null>(null);
  const estornoNotificadoRef = useRef<string | null>(null);
  const notificarEstornado = useCallback(
    (id: string) => {
      if (id === order.id) setEstornadoLocalId(id);
      if (estornoNotificadoRef.current === id) return;
      estornoNotificadoRef.current = id;
      onEstornado?.(id);
    },
    [order.id, onEstornado],
  );
  const {
    linhas,
    pago,
    devolvido,
    manual = 0,
    emCurso,
    emDuvida,
    disponivel,
    reservadoPorFora,
    carregando,
    pedidoCarregado,
    erro,
    recarregar,
    solicitarEstorno,
    registrarPorForaAposEspera,
    registrarEstornoManual,
    lerHistoricoDoCaixa,
    enviando,
  } = useEstornosDoPedido(
    order.id,
    order.status,
    order.paymentStatus,
    notificarEstornado,
  );
  // O "Já estornei" desta ficha está registrando (trava o segundo toque, como `enviando` no Devolver).
  const [registrando, setRegistrando] = useState(false);
  const registrandoRef = useRef(false);
  const [valorOrigem, setValorOrigem] = useState<number | null>(null);

  // Depois do "sim" o "Devolver" vira "Devolvendo…" desligado: o foco que o
  // Radix devolveria a ele cairia no body. Vai ao título do cartão.
  // `antesDaGuarda: true`: com anotação/rastreio não salvo na ficha, fechar
  // este diálogo (pelo Voltar do celular ou pelos botões) não pode disparar
  // o "Descartar o que você digitou?" da ficha por baixo.
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const { confirmar, dialogo } = useConfirmarAcao({
    alvoDoFoco: tituloRef,
    antesDaGuarda: true,
  });
  const [campoAberto, setCampoAberto] = useState(false);
  const [valorCampo, setValorCampo] = useState("");
  // Pedido pago ainda em andamento: o cartão só diria "Cancele o pedido
  // antes…", e no celular empurrava a etiqueta para longe. Fica recolhido
  // numa linha (abre ao tocar). Com devolução no ar (linha ou valor
  // reservado) ele nasce aberto: aí há o que ler.
  const [aberto, setAberto] = useState(false);
  // Com erro de leitura o cartão nunca recolhe: o aviso vermelho e o
  // "Tentar de novo" ficam à vista (e `linhas` nem é confiável aí).
  const recolhivel =
    !erro &&
    order.status !== "cancelled" &&
    order.status !== "delivered" &&
    linhas.length === 0 &&
    reservadoPorFora <= 0;
  const inputValorRef = useRef<HTMLInputElement>(null);

  // Acessibilidade (ANOTADO do laudo 08/09): ao abrir o campo o foco vai
  // para o input — sem isso quem navega por teclado/leitor de tela não
  // percebe que um campo novo apareceu. `autoFocus` é reprovado pelo
  // eslint-plugin-jsx-a11y (`no-autofocus`) mesmo sendo aberto por gesto do
  // próprio lojista — por isso o foco é feito à mão, no efeito.
  useEffect(() => {
    if (campoAberto) inputValorRef.current?.focus();
  }, [campoAberto]);

  if (erro) {
    return (
      <div className="space-y-3 rounded-2xl border border-admin-border bg-admin-surface p-5 text-white">
        <p className="text-xs font-bold text-red-400">
          Não consegui carregar as devoluções deste pedido.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => recarregar()}
          className="h-11 border-solid"
        >
          Tentar carregar de novo
        </Button>
        {dialogo}
      </div>
    );
  }

  const titulo = recolhivel ? (
    <button
      type="button"
      aria-expanded={aberto}
      onClick={() => setAberto((atual) => !atual)}
      className="flex min-h-11 w-full items-center gap-2 text-left"
    >
      <span className="flex-1">Devolução de dinheiro</span>
      {!aberto && (
        <span className="text-xs text-zinc-400">
          só depois de cancelar o pedido
        </span>
      )}
      <ChevronDown
        aria-hidden="true"
        className={`size-4 shrink-0 text-zinc-400 transition-transform ${aberto ? "rotate-180" : ""}`}
      />
    </button>
  ) : (
    "Devolução de dinheiro"
  );

  if (recolhivel && !aberto) {
    return (
      <div className="rounded-2xl border border-admin-border bg-admin-surface px-5 py-2 text-white">
        <h3
          ref={tituloRef}
          tabIndex={-1}
          className="text-sm font-medium text-zinc-200"
        >
          {titulo}
        </h3>
        {dialogo}
      </div>
    );
  }

  // BLOQUEIA 2 do laudo 08/09: enquanto a primeira leitura do banco não
  // voltou (`pedido === null` no hook), `pago`/`devolvido`/`disponivel`
  // ainda são só os zeros de default — "ainda não sei" é diferente de "o
  // saldo é zero", e afirmar qualquer coisa aqui (inclusive "R$ 0,00") seria
  // mentir para o lojista sobre dinheiro.
  if (!pedidoCarregado) {
    return (
      <div className="space-y-4 rounded-2xl border border-admin-border bg-admin-surface p-5 text-white">
        <h3
          ref={tituloRef}
          tabIndex={-1}
          className="text-sm font-medium text-zinc-200"
        >
          {titulo}
        </h3>
        <p className="text-xs text-zinc-400">Carregando…</p>
        {dialogo}
      </div>
    );
  }

  // O reservado só vale com o pedido ainda pago: estornado inteiro, a conta fechou.
  const estornadoConfirmado =
    order.paymentStatus === "estornado" || estornadoLocalId === order.id;
  const pedidoEfetivo = estornadoConfirmado
    ? { ...order, paymentStatus: "estornado" as const }
    : order;
  const reservado = estornadoConfirmado ? 0 : Math.max(reservadoPorFora, 0);
  const disponivelExibido = estornadoConfirmado ? 0 : disponivel;
  const estado = estadoDoCartao(
    pedidoEfetivo,
    disponivel,
    reservado,
    emCurso === 0 && emDuvida === 0,
  );
  const mostrarBotao =
    estado !== "tudo_devolvido" &&
    estado !== "reservado" &&
    estado !== "bloqueado_entregue" &&
    estado !== "devolucao_em_andamento";
  const podeAbrirCampo = estado === "normal";
  // LOTE-782: o pedido devolvido em DUAS partes. A lojista já registrou um por fora PARCIAL (a saída dos 7
  // dias que não cobriu o saldo: linha com `por_fora_liberado_em` e sem a marca de substituída) e o resto
  // ela pode ter pago também por fora (PIX, dinheiro). Sem esta saída a ficha só oferecia "Devolver" PELO
  // Mercado Pago (pagar duas vezes) e a lista mandava abrir a ficha: "para conferir" para sempre. Só com o
  // saldo CONHECIDO: nenhuma linha em dúvida (que pode ter saído e ninguém sabe quanto) e nada em curso no
  // Mercado Pago. A pergunta confirma o `disponivel` do servidor, nunca o total do pedido (#2298).
  const temPorForaParcial = linhas.some(
    (linha) =>
      linha.por_fora_liberado_em !== null && !linha.substituida_por_manual,
  );
  const podeRegistrarJaEstornei =
    estado === "normal" &&
    (pedidoEfetivo.paymentStatus === "pago" ||
      pedidoEfetivo.paymentStatus === "pago_apos_expirar") &&
    temPorForaParcial &&
    emCurso === 0 &&
    emDuvida === 0;

  const valorNumericoDoCampo = paraNumero(valorCampo);
  const campoValido =
    !campoAberto ||
    (Number.isFinite(valorNumericoDoCampo) &&
      valorNumericoDoCampo >= VALOR_MINIMO &&
      valorNumericoDoCampo <= disponivel);
  // Texto que não é número (ou vazio) não está "fora da faixa": a frase diz
  // como escrever. A faixa só aparece para um número de verdade.
  const campoSemNumero = !Number.isFinite(valorNumericoDoCampo);

  const valorAlvo = campoAberto ? valorNumericoDoCampo : disponivel;
  const valorParaOLabel = campoAberto
    ? Number.isFinite(valorNumericoDoCampo)
      ? valorNumericoDoCampo
      : 0
    : disponivel;

  const botaoDesabilitado =
    estado !== "normal" ? true : enviando || isOffline || !campoValido;

  // `repetindo`: o id da linha falhada que o "Tentar de novo" repete. O servidor repete ESSA linha uma vez só,
  // então duas abas (ou duas pessoas) tocando na mesma linha não mandam dois pedidos ao Mercado Pago.
  async function pedirConfirmacaoEEnviar(amount: number, repetindo?: string) {
    const valor = formatCurrency(amount);
    const aviso = repetindo ? "" : avisoDeDevolucoesEmAndamento(linhas);
    // A lista que acompanha esta decisão, mesmo se o painel reler durante a confirmação.
    const quantidadeVista = linhas.length;
    const confirmado = await confirmar({
      titulo: "Devolver o dinheiro ao cliente?",
      texto: `Devolver ${valor} ao cliente pelo Mercado Pago? O dinheiro sai da sua conta do Mercado Pago e não dá para desfazer.`,
      verbo: aviso ? "Confirmar devolução adicional" : `Devolver ${valor}`,
      valor,
      aviso,
    });
    if (!confirmado) return;
    await solicitarEstorno(
      repetindo === undefined
        ? { amount, motivo: "", quantidadeVista }
        : { amount, motivo: "", repetindo },
    );
  }

  async function registrarQueJaEstornou() {
    if (registrandoRef.current || valorOrigem !== null) return;
    const valorNumerico = disponivel;
    const valor = formatCurrency(valorNumerico);
    const aQuem = order.customer?.name ? order.customer.name : "o cliente";
    const confirmado = await confirmar({
      titulo: "Registrar que o dinheiro já foi devolvido?",
      texto: `Parte deste pedido já foi devolvida por fora (${formatCurrency(manual)}). Confirme só se você JÁ devolveu a ${aQuem}, por fora (PIX, dinheiro ou painel do Mercado Pago), os ${valor} que ainda faltavam.\n\nIsso marca o pedido como estornado e ele sai da lista "Devolver agora". Se ainda não devolveu, toque em Cancelar e use "Devolver ${valor}" para devolver pelo Mercado Pago.`,
      verbo: "Registrar estorno",
      valor,
      voltar: "Cancelar",
    });
    if (!confirmado || registrandoRef.current) return;
    setValorOrigem(valorNumerico);
  }

  async function gravarEstornoComOrigem(origem: OrigemDaSaida) {
    if (registrandoRef.current) return;
    registrandoRef.current = true;
    setRegistrando(true);
    const numero = numeroDoPedido(order.id);
    try {
      await registrarEstornoManual(origem);
      notificarEstornado(order.id);
      toast.success(`Pedido #${numero}: estorno registrado.`);
    } catch (erroDoRegistro) {
      // Sem resposta no prazo: o registro PODE ter sido gravado (a porta é idempotente: tocar de novo num
      // pedido já estornado não grava nada novo). Nunca dizer que falhou.
      toast.error(
        ehConsultaSemResposta(erroDoRegistro)
          ? `Pedido #${numero}: sem resposta da rede. Não dá para saber se o estorno foi registrado. Confira o pedido antes de tocar de novo.`
          : `Pedido #${numero}: ${mensagemDoErro(erroDoRegistro, "Não consegui registrar o estorno. Tente de novo.")}`,
      );
      recarregar();
    } finally {
      registrandoRef.current = false;
      setRegistrando(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-admin-border bg-admin-surface p-5 text-white">
      <h3
        ref={tituloRef}
        tabIndex={-1}
        className="text-sm font-medium text-zinc-200"
      >
        {titulo}
      </h3>

      <p className="text-xs font-bold text-zinc-400">
        Pago: {formatCurrency(pago)} · Devolvido:{" "}
        {formatCurrency(devolvido + manual)}
        {manual > 0 && ` (inclui ${formatCurrency(manual)} por fora)`} ·
        Disponível: {formatCurrency(disponivelExibido)}
        {emDuvida > 0 && ` · Em confirmação: ${formatCurrency(emDuvida)}`}
      </p>

      {estado === "bloqueado_status" && (
        <p className="text-xs font-bold text-amber-400">
          Cancele o pedido antes de devolver o dinheiro.
        </p>
      )}
      {estado === "bloqueado_entregue" && (
        <p className="text-xs font-bold text-amber-400">
          Para devolver o dinheiro de um pedido já entregue, registre a
          devolução do produto em Devoluções.
        </p>
      )}
      {estado === "bloqueado_retorno" && (
        <p className="text-xs font-bold text-amber-400">
          {order.retiradaNaLoja
            ? "Para devolver o dinheiro, primeiro toque em “O produto voltou”, no aviso de pedidos cancelados (ícone ao lado do título Pedidos). A cliente não levou o produto: o toque só repõe o estoque e libera a devolução."
            : "Para devolver o dinheiro, primeiro confirme que o produto voltou, no aviso de pedidos cancelados (ícone ao lado do título Pedidos)."}
        </p>
      )}
      {estado === "tudo_devolvido" && (
        <p className="text-xs font-bold text-emerald-400">
          Todo o valor pago já foi devolvido.
        </p>
      )}
      {reservado > 0 && (
        <p className="text-xs font-bold text-amber-400">
          {textoReservado(formatCurrency(reservado))}
        </p>
      )}

      {mostrarBotao && (
        <div className="space-y-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 border-solid"
            disabled={botaoDesabilitado}
            aria-disabled={botaoDesabilitado}
            onClick={() => pedirConfirmacaoEEnviar(valorAlvo)}
          >
            {enviando
              ? "Devolvendo…"
              : `Devolver ${formatCurrency(Math.max(valorParaOLabel, 0))}`}
          </Button>

          {podeRegistrarJaEstornei && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 whitespace-normal border-solid"
              disabled={
                registrando || enviando || isOffline || valorOrigem !== null
              }
              aria-disabled={
                registrando || enviando || isOffline || valorOrigem !== null
              }
              onClick={() => void registrarQueJaEstornou()}
            >
              {registrando
                ? "Registrando…"
                : `Já estornei os ${formatCurrency(disponivel)} que faltam`}
            </Button>
          )}

          {podeAbrirCampo && !campoAberto && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="min-h-11"
              onClick={() => setCampoAberto(true)}
            >
              devolver outro valor
            </Button>
          )}

          {podeAbrirCampo && campoAberto && (
            <div className="space-y-1">
              <label
                htmlFor={`valor-outro-estorno-${order.id}`}
                className="text-xs text-zinc-400"
              >
                Valor a devolver
              </label>
              <Input
                id={`valor-outro-estorno-${order.id}`}
                ref={inputValorRef}
                inputMode="decimal"
                value={valorCampo}
                onChange={(e) => setValorCampo(e.target.value)}
                aria-invalid={!campoValido}
                aria-describedby={
                  !campoValido
                    ? `valor-outro-estorno-aviso-${order.id}`
                    : undefined
                }
                className="h-9 w-32 rounded-lg border-admin-border bg-zinc-950 text-xs text-white"
              />
              {!campoValido && (
                <p
                  id={`valor-outro-estorno-aviso-${order.id}`}
                  className="text-xs font-medium text-red-400"
                >
                  {campoSemNumero ? (
                    "Digite só o valor, por exemplo 50,00."
                  ) : (
                    <>
                      O valor tem de ficar entre {formatCurrency(VALOR_MINIMO)}{" "}
                      e {formatCurrency(disponivel)}
                    </>
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div aria-live="polite" className="space-y-2">
        {linhas.map((linha) => {
          const { texto, podeTentarDeNovo } = textoDaLinha(linha);
          const podeTentarComSaldo =
            podeTentarDeNovo && disponivel >= linha.amount;
          const { porForaAposEspera, jaPorFora } = acoesDaLinha(linha);
          return (
            <p key={linha.id} className="text-xs font-medium text-zinc-300">
              {texto}
              {jaPorFora && ` ${TEXTO_JA_POR_FORA}`}
              {podeTentarComSaldo && (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="min-h-11"
                  disabled={enviando || isOffline}
                  onClick={() =>
                    pedirConfirmacaoEEnviar(linha.amount, linha.id)
                  }
                >
                  Tentar de novo
                </Button>
              )}
              {porForaAposEspera && (
                // Texto longo (~254 px): quebra linha em vez de passar da
                // borda do cartão no celular, como o de ReembolsoDaDevolucao.
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto min-h-11 whitespace-normal"
                  disabled={enviando || isOffline}
                  onClick={() =>
                    confirmouPorForaAposEspera(formatCurrency(linha.amount)) &&
                    registrarPorForaAposEspera(linha.id)
                  }
                >
                  {BOTAO_POR_FORA_APOS_ESPERA}
                </Button>
              )}
            </p>
          );
        })}
      </div>

      {carregando && linhas.length === 0 && (
        <p className="text-xs text-zinc-400">Carregando…</p>
      )}
      {dialogo}
      <FolhaDaOrigemDoReembolso
        aberta={valorOrigem !== null}
        valor={valorOrigem ?? 0}
        pedidoId={order.id}
        cliente={order.customer?.name}
        lerHistoricoDoCaixa={lerHistoricoDoCaixa}
        onFechar={() => setValorOrigem(null)}
        onEscolher={gravarEstornoComOrigem}
      />
    </div>
  );
}
