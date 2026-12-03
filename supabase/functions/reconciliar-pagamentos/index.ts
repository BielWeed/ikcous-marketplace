// @ts-nocheck
/**
 * reconciliar-pagamentos — varre os pedidos que o `webhook-mercadopago`
 * perdeu (Fase 3, Task 6). Chamada pelo `pg_cron` via `pg_net`, a cada 10
 * minutos, com o corpo montado pela migration
 * `20260808000100_reconciliacao.sql`.
 *
 * O QUE PROTEGE ESTA FUNÇÃO
 *
 * Roda com `verify_jwt = false` (config.toml) porque quem chama é o
 * `pg_net`, não um usuário logado, e o `pg_net` não manda JWT de usuário. Dar
 * `verify_jwt = true` obrigaria a credencial a ser a `service_role` — que
 * passaria a viver dentro do banco, num Vault que qualquer `SECURITY
 * DEFINER` mal configurado poderia ler. Em vez disso a autenticação é o
 * `RECONCILIACAO_SECRET`: um segredo dedicado cujo pior caso ao vazar é
 * alguém disparar uma reconciliação — que só pergunta ao MP e chama a
 * `confirmar_pagamento`, idempotente.
 *
 * ESTA FUNÇÃO NÃO DECIDE NADA — SÓ PERGUNTA E REPASSA
 *
 * `pagamentos_a_reconciliar()` (Task 5, alargada pelo issue #180) já filtrou
 * os candidatos — `expirado` OU `aguardando` com `status = 'cancelled'`
 * (pedido cancelado pelo app cujo PIX foi pago mesmo assim) —, sempre com
 * `gateway_payment_id`, `paid_at` nulo e dentro de 24h. Para cada um, esta
 * função só pergunta ao MP o status ATUAL e repassa para `confirmar_pagamento`
 * (Task 2) — a MESMA RPC que o `webhook-mercadopago` chama. Se esta função também
 * decidisse quando virar `pago_apos_expirar`, existiriam DOIS lugares
 * decidindo isso a partir de status de pagamento, e eles divergiriam em três
 * meses — como a regra de frete grátis, que chegou a estar escrita em sete
 * lugares (#53).
 *
 * EFEITOS DO PAGAMENTO CONFIRMADO: OS MESMOS DO WEBHOOK (FASE 2, 04/10/2026)
 *
 * Quando ESTA função é quem confirma (a RPC devolve 'pago' ou
 * 'pago_apos_expirar' para ela — e só para um chamador, sob FOR UPDATE), os
 * efeitos saem do módulo ÚNICO `_shared/efeitos-do-pagamento.ts`, o mesmo que
 * o webhook e a confirmação imediata usam: push ao lojista ("Pedido pago" /
 * "Pagamento fora do fluxo"), comprovante ao cliente ('pago') ou aviso honesto
 * de pagamento atrasado ('pago_apos_expirar'). Quem recebe 'ja_pago' (o
 * webhook chegou antes) não dispara nada: não existe push em dobro.
 *
 * ATÉ 04/10 o cron NÃO avisava o lojista de venda 'pago' ("`pago` continua sem
 * push daqui: o webhook é quem avisa venda normal") — o argumento "o webhook
 * já avisou" não vale, porque o cron só vê o pedido que o webhook PERDEU, e
 * a RPC só devolve 'pago' para quem fez a transição. Um pedido fechado por
 * aqui (c35ce4dd) ficava sem aviso nenhum ao lojista. O teto de 5 s do push e
 * o "falha aberto" (push fora do ar nunca para a reconciliação) agora são do
 * módulo.
 *
 * RECONSULTA DE CONTESTAÇÃO PRESA (FASE 2, R3 do Lote A): uma reserva de
 * contestação (linha `sistema` em `em_processamento`) só se resolve quando o
 * MP notifica a decisão. Se a notificação não vier, a reserva trava o saldo do
 * pedido para sempre. Este cron reconsulta o caso (`reconsulta-de-contestacao.ts`)
 * e entrega o resultado ao banco pelo MESMO caminho do webhook
 * (`registrarContestacao`, `_shared/contestacao.ts`).
 *
 * COMPROVANTE AO CLIENTE (PEÇA 5, revisão de dinheiro-não-recebido,
 * 12/09/2026): ANTES dela, um pagamento que o webhook perdeu — a razão de
 * esta função existir — e que a reconciliação confirmava fechava o pedido
 * como pago sem o cliente receber NADA. A reserva `reivindicar_email_de_
 * confirmacao` é única por pedido (webhook e cron competem por ela), e o
 * 'pago_apos_expirar' recebe um texto PRÓPRIO, nunca o comprovante padrão
 * (mentiria "aguardando confirmação" e "entra na fila de separação" para um
 * pedido já confirmado e `cancelled`).
 */
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buscarOrdersDoPedido,
  consultarOrder,
  consultarPagamento,
  extrairValorDaOrder,
  fetchComTempo,
  idEhClassico,
  limiteInferiorDoSentinela,
  mapearStatus,
  mapearStatusOrder,
  parcelasDaOrder,
  recusaLiberaAVaga,
  resolverSentinela,
  TEMPO_LIMITE_MS,
  tipoDoPagamentoDaOrder,
  vagaEmVerificacao,
} from "../_shared/mercadopago.ts";
import { avisarJurosSemParcelaConferida, conferirValorDoPagamento } from "../_shared/prova-de-pagamento.ts";
import {
  devolucaoParcialProvaPagamento,
  devolucoesConcluidasDaOrder,
  registrarDevolucoesConcluidasDaOrder,
} from "../_shared/devolucao-parcial.ts";
import { registrarDiagnosticoDoCartao } from "../_shared/diagnostico-do-cartao.ts";
import { comTempoLimite, readKey } from "../_shared/webpush.ts";
import {
  avisarAdminUmaVez,
  dispararPushContadoReal,
} from "../_shared/aviso-ao-lojista.ts";
// 14/10/2026: o lojista fica sabendo quando o CLIENTE cancela (passo próprio,
// mais abaixo; o porquê de morar nesta rotina está no cabeçalho do módulo).
import {
  avisarCancelamentosDoCliente,
  type ResumoDosCancelamentos,
  TETO_DO_PASSO_MS,
} from "../_shared/aviso-de-cancelamento-do-cliente.ts";
import {
  reconsultarContestacoesPresas,
  type ResumoDaReconsulta,
} from "../_shared/reconsulta-de-contestacao.ts";
import { STATUS_DA_CONTESTACAO } from "../_shared/contestacao.ts";
// Tarefa mp-2 (15/09/2026): a chave do Mercado Pago pode ser a do LOJISTA
// (cofre em app_settings) ou a da plataforma (env) — quem decide, e quem
// fecha a porta quando não dá para decidir com segurança, é este módulo.
import { resolverCredenciaisMp } from "../_shared/credenciais-mp.ts";
// 02/12/2026: a rodada também pergunta ao MP se a chave da loja ainda vale e avisa a lojista
// (decisão e regras no cabeçalho do módulo; a rodada só embrulha o passo).
import {
  conferirAChaveDaLoja,
  type DepsDaChecagemDaChave,
  ORCAMENTO_DA_CHECAGEM_MS,
  TEXTO_DA_ETAPA,
} from "../_shared/checagem-da-chave-mp.ts";
// 02/12/2026: e a lojista também é avisada quando o Gmail da loja quebra (a saúde do envio só era
// gravada; ninguém a lia fora da tela de Ajustes). Mesmo mecanismo do aviso da chave do MP.
import {
  avisarSeOEmailDaLojaQuebrou,
  type DepsDoAvisoDoEmailDaLoja,
  ORCAMENTO_DO_AVISO_DO_EMAIL_MS,
} from "../_shared/aviso-do-email-da-loja.ts";
// 02/12/2026: uma vez por hora a rodada pergunta ao MP o que ele recebeu e o app não conhece (só anota e avisa).
import {
  type DepsDaVarredura,
  ORCAMENTO_DA_VARREDURA_MS,
  varrerOMercadoPago,
} from "../_shared/varredura-do-mercado-pago.ts";
import { anotarPagamentoSemRegistro, tipoDoDesfechoSemRegistro } from "../_shared/pagamento-sem-registro.ts";
import {
  aplicarDiagnosticoDoPost,
  autorizacaoPeloBanco,
  cicloSemEnvioPorPrevoo,
  confirmarPorConsulta,
  consultarOrderDoEstorno,
  consultarReembolsoDoPedido,
  decidirLinhaTravada,
  executarEstorno,
  type LinhaEstorno,
  type PedidoParaEstorno,
  type ResultadoEstorno,
  TETO_DE_TENTATIVAS_DO_POST,
} from "../_shared/estorno.ts";
// FASE 2 (04/10/2026): os efeitos do pagamento confirmado (push ao lojista,
// comprovante ao cliente, aviso de pagamento atrasado) saem do módulo ÚNICO
// dos três caminhos que confirmam — o MESMO que o webhook usa.
import {
  aplicarEfeitosDoPagamentoConfirmado,
  chaveDoAvisoDePedidoPago,
  type DepsDosEfeitos,
  desfechoComEfeito,
  dispararAvisoDePagamentoAtrasadoReal,
  JANELA_DO_REENVIO_DO_COMPROVANTE_MS,
  reavisarLojistaNaReentrega,
  STATUS_QUE_RECEBEM_O_REAVISO_DE_PEDIDO_PAGO,
  TETO_DO_EMAIL_MS,
  TETO_DO_PUSH_MS,
} from "../_shared/efeitos-do-pagamento.ts";
import { enviarComprovantePedido } from "../_shared/comprovante.ts";
// lote-779: o "Pedido novo" que não chegou ganha nova tentativa por aqui, com o
// MESMO texto e a MESMA reserva do notify-new-order.
import { avisarPedidoNovoUmaVez, chaveDoAvisoDePedidoNovo } from "../_shared/aviso-de-pedido-novo.ts";
import { numeroDoPedido } from "../_shared/pedido.ts";
import { avisarVisitantesQueVencem, type DepsDoAvisoDoVisitante } from "../_shared/aviso-visitante-vence.ts";
// Os testes antigos importam estes dois DAQUI: a definição é uma só.
export {
  assuntoDoAvisoDePagamentoAtrasado,
  htmlDoAvisoDePagamentoAtrasado,
} from "../_shared/efeitos-do-pagamento.ts";

/** Único texto do app que manda o lojista ao painel do MP (Restrições
 * globais do plano) — só depois de 5 tentativas sem confirmação. */
const TEXTO_LIMITE_DE_TENTATIVAS =
  `não consegui confirmar a devolução no Mercado Pago depois de ${TETO_DE_TENTATIVAS_DO_POST} tentativas; confira no painel do MP`;

/** D4 (ANTES-DE-CRESCER 5, laudo rodada 2 do PR #440): texto leigo para quando
 * o MP CONFIRMOU o estorno mas a NOSSA escrita (RPC `concluir_estorno`)
 * falhou — o dinheiro já saiu, o problema é só o registro local. */
const TEXTO_FALHA_AO_REGISTRAR_CONCLUSAO =
  "o Mercado Pago confirmou a devolução, mas não consegui registrar aqui; tentando de novo";

/**
 * Grava o desfecho de UM estorno (Task 2/T2 `ResultadoEstorno`) na MESMA
 * tabela de gravação que a edge `estornar-pagamento` (T3) usa — um desenho,
 * dois chamadores, para não existir um segundo lugar decidindo o que
 * `concluido`/`falhou`/`tentar_depois` significam no ledger.
 *
 * `concluido` → RPC `concluir_estorno` (atômica: soma `valor_estornado` e
 * vira `payment_status` numa transação só). Se a RPC falhar o dinheiro já
 * saiu do MP — a linha fica `em_processamento` (nunca `falhou`) para o
 * PRÓXIMO ciclo completar o registro, nunca "esquecer que o MP confirmou".
 * `tentar_depois`/`em_processamento` → mantém a linha viva, grava o
 * diagnóstico. `falhou`/`recusado` → UPDATE terminal condicional
 * (`.in('status', ['em_processamento'])`): se outro executor já concluiu ou
 * falhou a linha no meio, 0 linhas voltam e nada é sobrescrito.
 */
async function gravarDesfechoDoEstorno(
  supabase: ReturnType<typeof createClient>,
  refundId: string,
  resultadoDoExecutor: ResultadoEstorno,
  tentativasAtuais: number,
): Promise<"concluido" | "adiado" | "falhou"> {
  // 14/10/2026 (D4/D5/D6): o diagnóstico do POST (código do MP + carimbo de
  // incerteza) é gravado ANTES de qualquer desfecho — se não grava, a linha não
  // vira `falhou`; na 5ª falha "nada saiu" SEM carimbo ela vira `falhou`; com
  // carimbo, nunca. Uma decisão, dois chamadores (a edge do clique usa a mesma).
  const resultado = await aplicarDiagnosticoDoPost(
    (nome, argumentos) => supabase.rpc(nome, argumentos),
    refundId,
    resultadoDoExecutor,
  );
  if (resultado.tipo === "concluido") {
    const { error } = await supabase.rpc("concluir_estorno", {
      p_refund_id: refundId,
      // '' (refund sem id legível na resposta) vira NULL — o COALESCE da RPC
      // preserva o que já existia (revisão de 29/09).
      p_mp_refund_id: resultado.mp_refund_id || null,
      p_mp_status: resultado.mp_status,
      p_mp_status_detail: resultado.mp_status_detail,
    });
    if (error) {
      console.error(
        "reconciliar-pagamentos: concluir_estorno falhou (o MP confirmou; o próximo ciclo completa o registro)",
        refundId,
        error,
      );
      // D4 (ANTES-DE-CRESCER 5, laudo rodada 2 do PR #440): o dinheiro JÁ
      // saiu do MP — a linha nunca pode virar `falhou` só porque a NOSSA
      // escrita falhou (fica `em_processamento`; nenhum `status` novo
      // aqui). Incrementa `tentativas` (hoje não incrementava) para esta
      // falha entrar no MESMO orçamento do teto de 5 (D2): sem isso, uma
      // RPC que falha sempre de novo nunca alcançaria o regime "só
      // consulta" que avisa o lojista via `ultimo_erro`.
      const { error: erroIncremento } = await supabase
        .from("order_refunds")
        .update({
          tentativas: tentativasAtuais + 1,
          ultimo_erro: TEXTO_FALHA_AO_REGISTRAR_CONCLUSAO,
          updated_at: new Date().toISOString(),
        })
        .eq("id", refundId)
        .in("status", ["em_processamento"])
        .eq("tentativas", tentativasAtuais);
      if (erroIncremento) {
        console.error(
          "reconciliar-pagamentos: falha ao gravar o incremento de tentativas do registro pendente",
          refundId,
          erroIncremento,
        );
      }
      return "adiado";
    }
    return "concluido";
  }

  if (resultado.tipo === "tentar_depois") {
    const { error } = await supabase
      .from("order_refunds")
      .update({ ultimo_erro: resultado.motivo, updated_at: new Date().toISOString() })
      .eq("id", refundId)
      .in("status", ["em_processamento"]);
    if (error) {
      console.error("reconciliar-pagamentos: falha ao gravar o adiamento do estorno", refundId, error);
    }
    return "adiado";
  }

  if (resultado.tipo === "em_processamento") {
    // Resposta assíncrona do MP (PIX em contingência): a linha JÁ está
    // em_processamento — só grava o diagnóstico (mesmo padrão da edge, T3).
    const { error } = await supabase
      .from("order_refunds")
      .update({
        mp_refund_id: resultado.mp_refund_id ?? undefined,
        mp_status: resultado.mp_status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", refundId)
      .in("status", ["em_processamento"]);
    if (error) {
      console.error("reconciliar-pagamentos: falha ao gravar o diagnóstico do estorno", refundId, error);
    }
    return "adiado";
  }

  // falhou | recusado: definitivo. `falhou` com codigo
  // 'confirmacao_insuficiente' só chega aqui vindo de um POST que devolveu
  // 4296/order_already_refunded (o MP contradisse a si mesmo) — é terminal
  // mesmo (a alternativa B do I-A garante que o caminho DIRETO desta função
  // nunca produz `falhou` por "ainda não apareceu").
  let terminal = supabase
    .from("order_refunds")
    .update({
      status: resultado.tipo,
      ultimo_erro: resultado.motivo,
      updated_at: new Date().toISOString(),
    })
    .eq("id", refundId)
    .in("status", ["em_processamento"]);
  // R1 (20261196000000): `recusado` = nenhum POST saiu. Se outro executor
  // autorizou um POST desta linha depois da nossa leitura, o carimbo existe
  // e 0 linhas voltam — a reserva fica (a linha é incerta agora).
  if (resultado.tipo === "recusado") terminal = terminal.is("post_autorizado_em", null);
  const { error } = await terminal;
  if (error) {
    console.error("reconciliar-pagamentos: falha ao gravar o desfecho terminal do estorno", refundId, error);
  }
  return "falhou";
}

/**
 * P1 do Codex no #888 (15/10/2026): o ciclo terminou só pela consulta antes do
 * reenvio (nada saiu) — a tentativa marcada para ele não conta. Volta
 * `tentativas` ao valor de antes da marca, CONDICIONADO ao valor que este ciclo
 * gravou: se outro executor mexeu no meio, 0 linhas e nada é desfeito. Falha
 * aqui só loga — o pior caso é o de antes (a tentativa conta), nunca um POST.
 */
async function desfazerTentativaSemEnvio(
  supabase: ReturnType<typeof createClient>,
  refundId: string,
  tentativaMarcada: number,
  tentativaAnterior: number,
): Promise<void> {
  const { error } = await supabase
    .from("order_refunds")
    .update({ tentativas: tentativaAnterior })
    .eq("id", refundId)
    .in("status", ["em_processamento"])
    .eq("tentativas", tentativaMarcada);
  if (error) {
    console.error("reconciliar-pagamentos: falha ao desfazer a tentativa de um ciclo sem envio", refundId, error);
  }
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/**
 * Compara `x-reconciliacao-secret` com `RECONCILIACAO_SECRET` em tempo
 * constante — mesma ideia do fim de `validarAssinatura`
 * (`_shared/mercadopago.ts`): `===` em string vaza, pelo tempo de resposta,
 * quantos caracteres do prefixo o atacante já acertou. Copiada aqui, não
 * extraída para `_shared`: extrair é refatoração que a sessão principal
 * decide, não esta tarefa.
 */
function segredoConfere(esperado: string, recebido: string): boolean {
  if (esperado.length !== recebido.length) return false;
  let diferenca = 0;
  for (let i = 0; i < esperado.length; i++) {
    diferenca |= esperado.charCodeAt(i) ^ recebido.charCodeAt(i);
  }
  return diferenca === 0;
}

/**
 * Resolve um SENTINELA na reconciliação — só no sentido de ADOTAR um cartão
 * já CAPTURADO (auditoria de 30/09/2026, item 2; ver o comentário no laço do
 * handler). Devolve o id da order adotada, ou `null` quando não há nada a
 * adotar (busca falhou/vazia/inconclusiva, order viva ou morta, ou outra
 * escrita trocou a vaga no meio do caminho — nunca sobrescreve: o UPDATE
 * exige o MESMO sentinela no WHERE).
 *
 * `metodo_online`/`parcelas` gravados JUNTO do id, lidos da ORDER — mesma
 * regra da adoção do webhook e da resolução do criar-pagamento (Achado S3):
 * sem isto, o comprovante e o Financeiro contariam a venda como PIX.
 *
 * Falha de BANCO sobe (throw) — o catch do laço conta em `falhas` e o
 * candidato volta no próximo ciclo, igual ao resto deste arquivo.
 */
async function adotarCartaoCapturadoDoSentinela(args: {
  supabase: ReturnType<typeof createClient>;
  token: string;
  pedidoId: string;
  sentinela: string;
  registrarConsulta: (ok: boolean) => void;
  fetchImpl?: typeof fetch;
  enviarPushContado?: typeof dispararPushContadoReal;
}): Promise<string | null> {
  const { data: pedido, error: erroPedido } = await args.supabase
    .from("marketplace_orders")
    .select("created_at, total, total_amount")
    .eq("id", args.pedidoId)
    .maybeSingle();
  if (erroPedido) throw erroPedido;

  const busca = await buscarOrdersDoPedido({
    token: args.token,
    pedidoId: args.pedidoId,
    desde: String((pedido as Record<string, unknown> | null)?.created_at ?? ""),
    fetchImpl: args.fetchImpl,
  });
  args.registrarConsulta(busca.ok);
  if (!busca.ok) return null;

  const resolucao = resolverSentinela(busca.orders, limiteInferiorDoSentinela(args.sentinela));
  if (resolucao === null || resolucao.acao !== "gravar") return null;
  const order = resolucao.order;
  if (String(order.status ?? "") !== "processed") return null;
  const idOrder = order.id === null || order.id === undefined ? "" : String(order.id);
  if (idOrder.length === 0) return null;

  // Revisão de 30/09/2026 (MENOR 1): `processed` na BUSCA não basta — um
  // `processed:partially_refunded` (estorno parcial à mão no painel) ou um
  // valor que não bate com o pedido nunca seria confirmado pelo laço, e a
  // vaga já teria perdido o sentinela para ele: o webhook do cartão certo
  // cairia em `cartao_divergente`. Mesma régua da adoção do webhook: só
  // adota o que a RECONSULTA por id mapeia como "pago" e com valor que bate.
  const reconsulta = await consultarOrder({
    token: args.token,
    orderId: idOrder,
    fetchImpl: args.fetchImpl,
    corpoNoLog: false,
  });
  args.registrarConsulta(reconsulta.ok);
  if (!reconsulta.ok) return null;
  const orderReconsultada = reconsulta.order as Record<string, unknown>;
  const statusReconsultado = mapearStatusOrder(
    String(orderReconsultada.status ?? ""),
    String(orderReconsultada.status_detail ?? ""),
  );
  if (statusReconsultado !== "pago") return null;
  const linha = pedido as Record<string, unknown> | null;
  const brutoTotal = linha?.total ?? linha?.total_amount;
  const totalDoPedido = typeof brutoTotal === "number" ? brutoTotal : Number(brutoTotal);
  const valorAprovado = extrairValorDaOrder(orderReconsultada);
  const conferencia = conferirValorDoPagamento(valorAprovado, brutoTotal, orderReconsultada);
  if (typeof valorAprovado === "number" && !conferencia.provado) {
    const totalInvalido = conferencia.motivo === "total_do_pedido";
    console.error(
      totalInvalido
        ? "reconciliar-pagamentos: total do pedido inválido atrás do sentinela — não adotado; conferir o pedido"
        : "reconciliar-pagamentos: cartão capturado atrás do sentinela com VALOR divergente — não adotado; conferir no painel do MP",
      { orderId: args.pedidoId, idOrder, valorAprovado, totalDoPedido, motivo: conferencia.motivo },
    );
    await comTempoLimite(avisarAdminUmaVez({
      supabase: args.supabase,
      enviarPushContado: args.enviarPushContado ??
        ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos" })),
      chave: `${totalInvalido ? "total_do_pedido_invalido" : "valor_divergente"}:${args.pedidoId}:${idOrder}`,
      aviso: {
        title: "Pagamento precisa de conferência",
        body: `${numeroDoPedido(args.pedidoId)} · ${totalInvalido ? "total do pedido inválido; confira o pedido no painel da loja" : "valor divergente; confira no painel do Mercado Pago"}`,
        url: `/admin-orders?id=${encodeURIComponent(args.pedidoId)}`,
      },
      rotulo: "reconciliar-pagamentos",
    }), TETO_DO_PUSH_MS);
    return null;
  }

  const tipo = tipoDoPagamentoDaOrder(orderReconsultada);
  // INVARIANTE DA VAGA: só a RPC `liberar_cobranca_do_pedido` esvazia a vaga,
  // e só por prova ou cancelamento confirmado. Esta adoção é CAS — TROCA o
  // sentinela (conferido no WHERE) pelo id da order, nunca grava NULL.
  const { data: adotado, error: erroAdocao } = await args.supabase
    .from("marketplace_orders")
    .update({
      gateway_payment_id: idOrder,
      metodo_online: tipo === "credit_card" ? "credito" : tipo === "debit_card" ? "debito" : null,
      parcelas: parcelasDaOrder(orderReconsultada),
      updated_at: new Date().toISOString(),
    })
    .eq("id", args.pedidoId)
    .eq("gateway_payment_id", args.sentinela)
    .select("id")
    .maybeSingle();
  if (erroAdocao) throw erroAdocao;
  if (!adotado) return null;

  console.warn(
    "reconciliar-pagamentos: cartao_adotado — cobrança CAPTURADA atrás do sentinela, sem notificação do webhook; vaga trocada pelo id real",
    { orderId: args.pedidoId, idOrder },
  );
  return idOrder;
}

/**
 * Avisa o lojista (uma vez por pedido e devolução) quando o Mercado Pago
 * registrou uma devolução que passa do que o pedido ainda podia devolver e o
 * ledger a recusou (`registrar_estorno_externo_do_mp` → `nao_cabe`). A
 * MESMA chave e o MESMO texto do webhook: as duas portas não avisam em dobro.
 * Nunca lança além do que `avisarAdminUmaVez` já engole — o aviso é
 * secundário ao dinheiro (P1/P2, 21/10/2026).
 */
async function avisarDevolucoesQueNaoCabem(args: {
  deps: { enviarPushContado?: typeof dispararPushContadoReal };
  supabase: ReturnType<typeof createClient>;
  orderId: string;
  naoCabem: Array<{ id: string; valor: number }>;
}): Promise<void> {
  for (const devolucao of args.naoCabem) {
    console.error(
      "reconciliar-pagamentos: devolução do MP não cabe no que o pedido ainda pode devolver — não registrada, admin avisado",
      { orderId: args.orderId, refundId: devolucao.id, valor: devolucao.valor },
    );
    await comTempoLimite(avisarAdminUmaVez({
      supabase: args.supabase,
      enviarPushContado: args.deps.enviarPushContado ??
        ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos" })),
      chave: `estorno_externo_nao_cabe:${args.orderId}:${devolucao.id}`,
      aviso: {
        title: "Devolução do Mercado Pago para conferir",
        body: `${numeroDoPedido(args.orderId)} · o Mercado Pago registrou uma devolução que passa do que este pedido ainda podia devolver — o app não registrou essa devolução; confira no painel do Mercado Pago`,
        url: `/admin-orders?id=${encodeURIComponent(args.orderId)}`,
      },
      rotulo: "reconciliar-pagamentos",
    }), TETO_DO_PUSH_MS);
  }
}

// O pg_net já espera no máximo 120 s (20260808000100_reconciliacao.sql),
// menos que os 150 s do limite de resposta do Supabase, em qualquer plano.
// Os 115 s são o orçamento de admissão dos laços, descontados 5 s para
// arranque/resposta. Os limites de início são 45 s para pagamentos e 70 s
// para estornos; esses limites não cancelam itens já em andamento.
// Os 30 s reservados para contestações permitem iniciar a etapa final, que
// agora tem orçamento próprio de admissão (`ORCAMENTO_DA_RECONSULTA_MS`, 25 s)
// composto com `tempoRestanteDaRodada` (reservando o teto do batimento) e
// teto de 5 s por aviso ao admin, garantindo progresso em ao menos 1 pedido
// (um item já em andamento não é cancelado).
// https://supabase.com/docs/guides/functions/limits
const ORCAMENTO_TOTAL_MS = 120_000 - 5_000;
const RESERVA_DAS_CONTESTACOES_MS = 2 * TEMPO_LIMITE_MS;
const LIMITE_PARA_INICIAR_ESTORNO_MS = ORCAMENTO_TOTAL_MS - RESERVA_DAS_CONTESTACOES_MS - TEMPO_LIMITE_MS;
export const ORCAMENTO_DO_CICLO_MS = LIMITE_PARA_INICIAR_ESTORNO_MS - TETO_DO_PASSO_MS - TEMPO_LIMITE_MS;

type DepsDaReconciliacao = {
  supabase?: ReturnType<typeof createClient>;
  fetchImpl?: typeof fetch;
  enviarComprovante?: DepsDosEfeitos["enviarComprovante"];
  enviarAvisoAtrasado?: DepsDosEfeitos["enviarAvisoAtrasado"];
  enviarPush?: DepsDosEfeitos["enviarPush"];
  // O push contado dos avisos ao admin que usam reserva.
  enviarPushContado?: typeof dispararPushContadoReal;
  // Fixa o seller ID (X-Caller-Id) no teste; ausente: `GET /users/me` do próprio token.
  vendedorId?: string | null;
  // Teto de espera do passo do aviso de cancelamento (opção da chamada, como
  // `tetoDoPushMs`): o teste o encurta; em produção vale `TETO_DO_PASSO_MS`.
  tetoDosCancelamentosMs?: number;
  // Teto de espera pela gravação do batimento (o teste o encurta); em produção
  // vale `TETO_DO_PUSH_MS`: um banco lento não pode prender a resposta da rodada.
  tetoDoBatimentoMs?: number;
  // Teto de espera pelo e-mail ao cliente (o teste o encurta); em produção
  // vale `TETO_DO_EMAIL_MS`: o SMTP lento não pode prender a fila nem os estornos.
  tetoDoEmailMs?: number;
  // Relógio do ciclo e orçamento do laço de pagamentos (EST-EDGE-DIN-2):
  // os testes os injetam para não esperar pelo tempo real.
  agora?: () => number;
  orcamentoDoCicloMs?: number;
  // lote-792: o e-mail à visitante cancelada (o teste injeta; ausente = SMTP real).
  avisoDoVisitante?: DepsDoAvisoDoVisitante;
  // 02/12/2026: a checagem da chave do MP (os testes injetam pergunta, relógio e tetos).
  checagemDaChave?: DepsDaChecagemDaChave;
  // 02/12/2026: a varredura horária do Mercado Pago (os testes desligam, injetam o relógio de calendário ou um dublê).
  varredura?: DepsDaVarredura;
  // 02/12/2026: o aviso do Gmail da loja quebrado (os testes injetam relógio e teto).
  avisoDoEmailDaLoja?: DepsDoAvisoDoEmailDaLoja;
};

const MINUTO_MS = 60_000;
const JANELAS_DO_COMPROVANTE_EM_MINUTOS = [[10, 20], [60, 70], [360, 370]] as const;
const LIMITE_DE_COMPROVANTES_POR_RODADA = 20;
const FOLGA_PARA_BUSCAR_COMPROVANTES_MS = 5_000;

function filtroDasJanelasDeComprovante(inicioDoCiclo: number): string {
  // [idade mínima, idade máxima) vira (paid_at mais antigo, mais recente].
  // Filtra no banco, ANTES do limit. Cada faixa ocupa uma rodada do cron
  // regular de 10 min. Não depende de contador ou de carimbo de falha novos.
  return JANELAS_DO_COMPROVANTE_EM_MINUTOS.map(([min, max]) => {
    const maisAntigo = new Date(inicioDoCiclo - max * MINUTO_MS).toISOString();
    const maisRecente = new Date(inicioDoCiclo - min * MINUTO_MS).toISOString();
    return `and(paid_at.gt."${maisAntigo}",paid_at.lte."${maisRecente}")`;
  }).join(",");
}

/**
 * A fila do dinheiro ignora pedido com `paid_at`. Esta leitura cobre só o
 * comprovante normal que ficou pendente, sem efeitos de pagamento nem aviso
 * atrasado. O envio reutiliza a reserva atômica do webhook e do reenvio manual.
 */
async function reenviarComprovantesPendentes(
  supabase: ReturnType<typeof createClient>,
  inicioDoCiclo: number,
  tempoRestante: () => number,
  tetoDoEmailMs: number,
  enviarComprovante?: DepsDaReconciliacao["enviarComprovante"],
): Promise<boolean> {
  const enviar = enviarComprovante ?? enviarComprovantePedido;
  const { data, error } = await supabase
    .from("marketplace_orders")
    .select("id")
    .eq("payment_status", "pago")
    .eq("payment_method", "online")
    .eq("canal", "online")
    .is("confirmation_email_sent_at", null)
    .or(filtroDasJanelasDeComprovante(inicioDoCiclo))
    .neq("status", "cancelled")
    .order("paid_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(LIMITE_DE_COMPROVANTES_POR_RODADA);
  if (error) throw error;

  for (const { id: orderId } of data ?? []) {
    // A busca e cada envio gastam o orçamento. Não abra outro sem o prazo
    // inteiro de um e-mail (SMTP + leituras do próprio envio).
    if (tempoRestante() < tetoDoEmailMs) return false;
    try {
      // Distingue timeout de um envio de teste que resolve Promise<void>.
      const resultado = await comTempoLimite(
        enviar({ supabase, orderId }).then((desfecho) => ({ desfecho })),
        tetoDoEmailMs,
      );
      if (!resultado) return false;
      const { desfecho } = resultado;
      if (desfecho && !desfecho.ok && desfecho.motivo !== "ja_enviado" && desfecho.motivo !== "pedido_cancelado") {
        console.warn("reconciliar-pagamentos: comprovante pendente não enviado", desfecho.motivo);
      }
    } catch {
      console.error("reconciliar-pagamentos: falha ao reenviar um comprovante pendente");
    }
  }
  return true;
}

/**
 * lote-774: o aviso de pagamento atrasado ('pago_apos_expirar', sempre com o
 * pedido `cancelled`) que não saiu na confirmação. A fila acima exige 'pago'
 * e status ativo, e a reentrega do webhook ('ja_pago') não vem quando foi o
 * cron quem confirmou, porque a notificação se perdeu. Mesmas janelas e mesmo
 * limite; quem impede e-mail em dobro é a reserva `reivindicar_email_de_
 * confirmacao` dentro do envio. Sem orçamento para um e-mail, nem busca.
 */
async function reenviarAvisosDeAtrasoPendentes(
  supabase: ReturnType<typeof createClient>,
  inicioDoCiclo: number,
  tempoRestante: () => number,
  tetoDoEmailMs: number,
  enviarAvisoAtrasado?: DepsDaReconciliacao["enviarAvisoAtrasado"],
): Promise<boolean> {
  if (tempoRestante() < tetoDoEmailMs) return false;
  const enviar = enviarAvisoAtrasado ?? dispararAvisoDePagamentoAtrasadoReal;
  const { data, error } = await supabase
    .from("marketplace_orders")
    .select("id")
    .eq("payment_status", "pago_apos_expirar")
    .is("confirmation_email_sent_at", null)
    .or(filtroDasJanelasDeComprovante(inicioDoCiclo))
    .order("paid_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(LIMITE_DE_COMPROVANTES_POR_RODADA);
  if (error) throw error;

  for (const { id: orderId } of data ?? []) {
    if (tempoRestante() < tetoDoEmailMs) return false;
    try {
      const resultado = await comTempoLimite(
        enviar({ supabase, orderId }).then(() => ({ terminou: true })),
        tetoDoEmailMs,
      );
      if (!resultado) return false;
    } catch {
      console.error("reconciliar-pagamentos: falha ao reenviar um aviso de pagamento atrasado pendente");
    }
  }
  return true;
}

const LIMITE_DE_REAVISOS_POR_RODADA = 20;
const TETO_DO_PASSO_DE_REAVISO_MS = 10_000;

async function reavisarPedidosPagos(
  supabase: ReturnType<typeof createClient>,
  deps: DepsDaReconciliacao,
  agora: () => number,
  tempoRestante: () => number,
): Promise<boolean> {
  const agoraMs = agora();
  const desde = new Date(agoraMs - JANELA_DO_REENVIO_DO_COMPROVANTE_MS).toISOString();
  const ate = new Date(agoraMs).toISOString();
  const tamanhoDaPagina = LIMITE_DE_REAVISOS_POR_RODADA;
  let tentados = 0;
  for (let offset = 0; ; offset += tamanhoDaPagina) {
    if (tempoRestante() < TETO_DO_PUSH_MS) return false;
    const { data: pedidos, error: erroPedidos } = await supabase
      .from("marketplace_orders")
      .select("id")
      .eq("payment_status", "pago")
      // lote-790: só pedido ainda em preparo. Cancelado com estorno pendente segue
      // 'pago' (lote-735), e enviado/entregue não ganha "Pedido pago" atrasado no dia
      // em que a lojista liga o push. Filtra ANTES do limite, para não ocupar a vaga
      // dos 20; o helper relê o status e decide de novo (a mesma regra do webhook).
      .in("status", STATUS_QUE_RECEBEM_O_REAVISO_DE_PEDIDO_PAGO)
      .gte("paid_at", desde)
      .lte("paid_at", ate)
      .order("paid_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + tamanhoDaPagina - 1);
    if (erroPedidos) throw erroPedidos;
    if (!pedidos?.length) return true;
    if (tempoRestante() < TETO_DO_PUSH_MS) return false;

    // A tabela não tem relação com o pedido pelo PostgREST: cruza as chaves
    // em páginas, sem deixar avisos entregues consumirem o limite de tentativas.
    const { data: avisos, error: erroAvisos } = await supabase
      .from("avisos_ao_lojista")
      .select("chave")
      .eq("enviado", true)
      .in("chave", pedidos.map(({ id }) => chaveDoAvisoDePedidoPago(id)));
    if (erroAvisos) throw erroAvisos;
    const enviados = new Set((avisos ?? []).map(({ chave }) => chave));

    for (const { id: orderId } of pedidos) {
      if (enviados.has(chaveDoAvisoDePedidoPago(orderId))) continue;
      if (tempoRestante() < TETO_DO_PUSH_MS) return false;
      // O helper relê o pedido e isola a falha por pedido. A reserva ainda
      // decide contra webhook ou outro cron que enviou depois da consulta.
      tentados++;
      await reavisarLojistaNaReentrega({
        supabase,
        orderId,
        agoraMs: agora(),
        enviarPush: deps.enviarPush,
        enviarPushContado: deps.enviarPushContado,
        exigirReserva: true,
      });
      if (tentados >= LIMITE_DE_REAVISOS_POR_RODADA) return true;
    }
    if (pedidos.length < tamanhoDaPagina) return true;
  }
}

/**
 * lote-779 — a NOVA TENTATIVA do aviso "Pedido novo". Quem avisa a lojista do
 * pedido sem pagamento pelo app (pagar na entrega ou na retirada) é só o
 * navegador da cliente (`notify-new-order`, duas tentativas na mesma chamada).
 * Se as duas falharem (push fora, aba fechada antes de chamar, rede), a reserva
 * `pedido_novo:<id>` volta a ficar livre e ninguém tentava de novo: o pedido
 * podia nunca aparecer no celular dela. O pedido pago pelo app já tem o
 * reaviso dele ("Pedido pago", logo acima), por isso fica fora daqui; a venda
 * de balcão (`canal` presencial) também, porque quem a registrou foi a própria
 * lojista e o notify-new-order nunca a avisa.
 *
 * JANELA de `created_at`: de 24 h atrás (a MESMA do reaviso de "Pedido pago",
 * para não mandar "Pedido novo" de venda antiga, inclusive na primeira rodada
 * depois da publicação) até 10 min atrás: antes disso o navegador ainda pode
 * estar nas tentativas dele (a segunda sai 15 s depois, e o worker da edge vive
 * no máximo 400 s), e a reserva só evita o aviso em dobro, não a corrida.
 *
 * Só pedido PENDENTE: o que a lojista já andou (confirmou, separou, enviou,
 * entregou) prova que ela viu o pedido, e "Pedido novo" depois disso é ruído;
 * o cancelado também fica fora. 'pending' é o comum; 'new' é valor histórico
 * que o CHECK do banco ainda aceita (`src/lib/idade-do-pedido-pendente.ts`).
 * `status` é NOT NULL desde 20260822000000 (os nulos viraram 'pending').
 *
 * A reserva é obrigatória (`exigirReserva`): 'enviado' ou 'em_envio' não manda,
 * e reserva fora do ar não manda no escuro.
 */
const IDADE_MINIMA_DO_REAVISO_DE_PEDIDO_NOVO_MS = 10 * MINUTO_MS;
const STATUS_DO_PEDIDO_PENDENTE = ["pending", "new"];

async function reavisarPedidosNovos(
  supabase: ReturnType<typeof createClient>,
  deps: DepsDaReconciliacao,
  agora: () => number,
  tempoRestante: () => number,
): Promise<boolean> {
  const agoraMs = agora();
  const desde = new Date(agoraMs - JANELA_DO_REENVIO_DO_COMPROVANTE_MS).toISOString();
  const ate = new Date(agoraMs - IDADE_MINIMA_DO_REAVISO_DE_PEDIDO_NOVO_MS).toISOString();
  const enviarPushContado = deps.enviarPushContado ??
    ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos", logsSemDetalhes: true }));
  const tamanhoDaPagina = LIMITE_DE_REAVISOS_POR_RODADA;
  let tentados = 0;
  for (let offset = 0; ; offset += tamanhoDaPagina) {
    if (tempoRestante() < TETO_DO_PUSH_MS) return false;
    const { data: pedidos, error: erroPedidos } = await supabase
      .from("marketplace_orders")
      .select("id, customer_name, total, total_amount")
      .eq("canal", "online")
      // `neq` também deixa de fora o `payment_method` nulo: o checkout de hoje
      // não cria pedido sem forma de pagamento, e na dúvida não se avisa.
      .neq("payment_method", "online")
      .in("status", STATUS_DO_PEDIDO_PENDENTE)
      .gte("created_at", desde)
      .lte("created_at", ate)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + tamanhoDaPagina - 1);
    if (erroPedidos) throw erroPedidos;
    if (!pedidos?.length) return true;
    if (tempoRestante() < TETO_DO_PUSH_MS) return false;

    const { data: avisos, error: erroAvisos } = await supabase
      .from("avisos_ao_lojista")
      .select("chave")
      .eq("enviado", true)
      .in("chave", pedidos.map(({ id }) => chaveDoAvisoDePedidoNovo(id)));
    if (erroAvisos) throw erroAvisos;
    const enviados = new Set((avisos ?? []).map(({ chave }) => chave));

    for (const pedido of pedidos) {
      if (enviados.has(chaveDoAvisoDePedidoNovo(pedido.id))) continue;
      if (tempoRestante() < TETO_DO_PUSH_MS) return false;
      tentados++;
      // Nunca lança; a reserva decide contra o navegador que entregou depois da busca.
      await avisarPedidoNovoUmaVez({
        supabase,
        pedido,
        enviarPushContado,
        exigirReserva: true,
        rotulo: "reconciliar-pagamentos",
      });
      if (tentados >= LIMITE_DE_REAVISOS_POR_RODADA) return true;
    }
    if (pedidos.length < tamanhoDaPagina) return true;
  }
}

type ResumoDaEtapa = { ok: boolean; erro?: string; processados: number; falhas: number };

function resumirEtapa(processados: number, falhas: number, erro?: string): ResumoDaEtapa {
  if (erro) return { ok: false, erro, processados, falhas: Math.max(1, falhas) };
  return { ok: falhas === 0, processados, falhas };
}

/**
 * BATIMENTO (migration 20261500000000, 26/11/2026): grava a saúde desta rodada
 * pela porta `saude_da_reconciliacao_registrar` (só service_role), para quem
 * confere de fora (`saude_da_loja()`, chave pública) ver a IDADE da última
 * rodada — nula ou alta = a reconciliação parou. Derivado de `etapas`, o MESMO
 * objeto da resposta: degradado SE E SÓ SE alguma etapa falhou.
 *
 * NUNCA muda a resposta: nenhum retorno, e toda falha (porta ausente antes da
 * migration, banco fora, erro síncrono, prazo de `tetoMs` estourado) vai só ao
 * log, e só com o NOME e o CÓDIGO do erro (ex.: PGRST202, 42501) — a mensagem e
 * o detalhe do PostgREST podem carregar texto do banco.
 */
async function registrarSaudeDaRodada(
  supabase: ReturnType<typeof createClient>,
  etapas: Record<string, ResumoDaEtapa>,
  degradado: boolean,
  tetoMs: number,
): Promise<void> {
  const etapasComFalha = Object.entries(etapas)
    .filter(([, etapa]) => !etapa.ok)
    .map(([nome]) => nome);
  try {
    // Promise.resolve().then: o builder do PostgREST é só "thenable" (o teto
    // precisa de uma Promise de verdade) e um erro síncrono vira rejeição.
    const resultado = await comTempoLimite(
      Promise.resolve().then(() =>
        supabase.rpc("saude_da_reconciliacao_registrar", {
          p_degradado: degradado,
          p_etapas_com_falha: etapasComFalha,
        })
      ),
      tetoMs,
    );
    if (resultado === undefined) {
      throw Object.assign(new Error("prazo"), { name: "PrazoEsgotado" });
    }
    if (resultado.error) throw resultado.error;
  } catch (erro) {
    const e = erro as { name?: unknown; code?: unknown } | null;
    const nome = typeof e?.name === "string" ? e.name : "erro_sem_nome";
    // Só um código com cara de código (SQLSTATE / PGRSTnnn): nada de texto livre no log.
    const codigo = typeof e?.code === "string" && /^[A-Za-z0-9_]{1,16}$/.test(e.code) ? e.code : "sem_codigo";
    console.error("reconciliar-pagamentos: saude_da_reconciliacao_registrar falhou (não fatal)", nome, codigo);
  }
}

async function reconciliarFilaDePagamentos(
  supabase: ReturnType<typeof createClient>,
  mpToken: string | null,
  deps: DepsDaReconciliacao,
  tempoDecorrido: () => number,
  orcamentoDoCicloMs: number,
) {
  const { data: candidatos, error: erroCandidatos } = await supabase.rpc("pagamentos_a_reconciliar");
  if (erroCandidatos) throw erroCandidatos;

  let verificados = 0;
  let confirmados = 0;
  let ignorados = 0;
  let falhas = 0;
  let consultasTentadas = 0;
  let consultasBemSucedidas = 0;
  const registrarConsulta = (ok: boolean) => {
    consultasTentadas++;
    if (ok) consultasBemSucedidas++;
  };
  // Fase 3.5 (cartão): quantos dos `ignorados` foram recusas de cartão cuja
  // vaga a reconciliação LIBEROU (a RPC devolveu true) — SUBCONJUNTO de
  // `ignorados`, informativo: a invariante lá embaixo não muda.
  let cobrancasLiberadas = 0;
  // C-D (02/10/2026): o carimbo do rodízio e da cobrança terminal, gravado
  // UMA vez depois do laço (`marcar_visitas_da_reconciliacao`).
  const visitados: string[] = [];
  const terminais: string[] = [];
  const cobrancasTerminais: string[] = [];

  // Cada candidato dentro do seu próprio try: a reconciliação existe
  // exatamente para pegar o que já falhou uma vez (o webhook não confirmou),
  // então um segundo candidato não pode perder a vez porque o primeiro deu
  // erro de rede.
  // EST-EDGE-DIN-2: quantas cobranças da fila ficaram sem consulta por falta
  // de tempo. Elas NÃO entram em `verificados` nem em `visitados`: sem a
  // visita carimbada, a fila (`visitado_em ASC NULLS FIRST`) as devolve na
  // frente no ciclo seguinte — é o rodízio que garante que ninguém fica de
  // fora para sempre. A invariante confirmados + ignorados + falhas ===
  // verificados continua valendo (ver o fim da função).
  let adiadosPorTempo = 0;
  const filaDoCiclo: Array<{ order_id: string; gateway_payment_id: string }> = candidatos ?? [];
  for (const [posicaoNaFila, candidatoDaFila] of filaDoCiclo.entries()) {
    // Ao menos UMA cobrança por ciclo, mesmo com o orçamento já gasto antes
    // do laço (RPC ou cofre lentos): sem isso um ciclo que sempre estourasse
    // antes de começar nunca carimbaria nada e repetiria a mesma fila.
    if (posicaoNaFila > 0 && tempoDecorrido() >= orcamentoDoCicloMs) {
      adiadosPorTempo = filaDoCiclo.length - posicaoNaFila;
      console.warn(
        `reconciliar-pagamentos: orçamento de tempo do ciclo esgotado (${orcamentoDoCicloMs} ms) — ${adiadosPorTempo} de ${filaDoCiclo.length} cobranças ficam para o próximo ciclo`,
      );
      break;
    }
    // `let`, não `const`: um SENTINELA resolvido para uma cobrança de cartão
    // CAPTURADA troca `gateway_payment_id` pelo id real antes do resto do
    // laço (ver `adotarCartaoCapturadoDoSentinela`, abaixo).
    let candidato = candidatoDaFila;
    verificados++;
    // Todo candidato que a fila entregou conta como visitado, qualquer que
    // seja o desfecho: é o rodízio que impede o LIMIT 100 de deixar sempre os
    // mesmos de fora (D3).
    visitados.push(candidatoDaFila.order_id);
    try {
      if (!mpToken) {
        // Falha FECHADA (tarefa mp-2): com chave do lojista cadastrada e
        // ilegível, consultar o MP com a chave da PLATAFORMA devolveria 404
        // para toda order dele — a rede de segurança calada, e um pedido
        // pago virando `expirado`. Pular contando falha deixa o candidato na
        // fila para o próximo ciclo, depois de alguém consertar o cofre.
        falhas++;
        continue;
      }

      // Tarefa 4 (CHECKOUT-070), correção pós-revisão: discrimina pela FORMA
      // do id (`idEhClassico`, `_shared/mercadopago.ts`), não pelo código de
      // erro HTTP que a Orders API devolveu. A versão anterior deste
      // comentário afirmava que "a Orders API nunca reconhece esse id e
      // devolve 404, sempre" — o MP não devolve 404 para um id sem forma de
      // order: devolve 400 `invalid_path_param` ("must begin with the prefix
      // 'ORD'..."); 404 só existe quando a forma JÁ é de order, mas a order
      // não existe. Um id clássico (numérico) nunca tem forma de order, então
      // batia 400, nunca 404 — o fallback para o legado nunca disparava de
      // verdade: um candidato legado pago caía no `else` genérico, virava
      // `falhas++`, e sumia da fila para sempre (dinheiro no MP, pedido
      // `expirado`, estoque já revendido). Decidir pela forma, como o
      // `webhook-mercadopago` já fazia, não depende de o MP manter essa
      // taxonomia de erro — e poupa a chamada à Orders API para todo
      // candidato legado, que nunca vai ser reconhecido por ela.
      let statusMapeado: string | null;
      // Só para o log de "status desconhecido do MP" logo abaixo — sem isto
      // esse ramo (que existe justamente para descobrir status NOVO do MP)
      // não dizia qual status tinha chegado.
      let statusBrutoParaLog: string;
      // Valor que o MP APROVOU, na grafia de cada rota (laudo 31/08, A3) —
      // undefined quando o corpo não trouxe número. A conferência contra o
      // total do pedido fica logo abaixo do filtro de 'expirado'.
      let valorAprovado: number | undefined;
      let orderParaConferir: Record<string, unknown> | undefined;
      // Fase 3.5: recusa/expiração de order de CARTÃO (ou order cancelada —
      // a troca PIX -> cartão da criar-pagamento) só LIBERA a vaga, nunca
      // chega a `confirmar_pagamento('recusado')`, que cancelaria o pedido.
      // Mesma regra do webhook (`recusaLiberaAVaga`, _shared/mercadopago.ts).
      // Só a Orders API liga isto: o candidato clássico é PIX legado.
      let liberarAVaga = false;
      // Lote A (04/10/2026, R1/A2): o `status` CRU que o MP devolveu, nas duas
      // rotas — a guarda da contestação (abaixo) olha ESTE, não o mapeado.
      let statusBrutoConfiavel = "";

      // Achado S5/N3 (3ª revisão de risco, 26/09/2026): a vaga pode estar
      // com o SENTINELA (`verificando:...`, Achado B2) em vez de um id de
      // order de verdade — `consultarOrder` com ele SEMPRE falha (400
      // `invalid_path_param`). Até 30/09/2026 este ponto só pulava o
      // candidato (`ignorados++`) e deixava tudo com a ADOÇÃO do webhook e
      // com `resolverVagaEmVerificacao` (criar-pagamento, só quando o
      // cliente volta a mexer no pedido).
      //
      // O BURACO QUE ISSO DEIXAVA (auditoria de 30/09/2026 do cartão da
      // proxima/base, item 2): um cartão CAPTURADO atrás do sentinela só
      // era registrado pela notificação `order` do webhook. Notificação
      // perdida (ou painel do MP inscrito só no tópico `payment`, cuja rota
      // não adota) e cliente que não volta = pedido expira com o dinheiro
      // capturado e sem registro — e esta fila, a rede de segurança, pulava
      // exatamente esse caso.
      //
      // AGORA: busca as orders de cartão do pedido (MESMA regra do
      // criar-pagamento — `buscarOrdersDoPedido` + `resolverSentinela`, fonte
      // única em _shared) e, SÓ quando a order resolvida está CAPTURADA
      // (`processed` na busca E "pago", com valor que bate, na reconsulta
      // por id — mesma régua da adoção do webhook), troca o sentinela pelo
      // id real e segue o laço normal:
      // a reconsulta por id, a conferência de valor e `confirmar_pagamento`
      // decidem como para qualquer outro candidato. Order viva (em análise),
      // morta ou busca inconclusiva: fica como estava (ignorado) — liberar
      // a vaga ou esperar a análise continua com quem já decide isso hoje.
      // Análise não repete o aviso que já saiu na escrita do sentinela.
      // Divergência de valor avisa o admin pela mesma chave do laço.
      // Adotado aqui, o candidato segue o laço
      // e, se `confirmar_pagamento` devolver `pago_apos_expirar`, ganha o
      // push "Pagamento fora do fluxo" como qualquer outro (ver "PUSH AO
      // ADMIN" no cabeçalho).
      if (vagaEmVerificacao(candidato.gateway_payment_id)) {
        const idAdotado = await adotarCartaoCapturadoDoSentinela({
          supabase,
          token: mpToken,
          pedidoId: candidato.order_id,
          sentinela: candidato.gateway_payment_id,
          registrarConsulta,
          fetchImpl: deps.fetchImpl,
          enviarPushContado: deps.enviarPushContado,
        });
        if (idAdotado === null) {
          ignorados++;
          continue;
        }
        candidato = { ...candidato, gateway_payment_id: idAdotado };
      }

      if (idEhClassico(candidato.gateway_payment_id)) {
        // Candidato LEGADO, criado antes da migração para a Orders API — vai
        // DIRETO para o endpoint clássico, sem gastar uma consulta na Orders
        // API que nunca vai reconhecer este id.
        const consultaClassica = await consultarPagamento({
          token: mpToken,
          paymentId: candidato.gateway_payment_id,
          fetchImpl: deps.fetchImpl,
        });

        registrarConsulta(consultaClassica.ok);
        if (!consultaClassica.ok) {
          console.warn(
            "reconciliar-pagamentos: consultarPagamento falhou (candidato legado)",
            candidato.order_id,
            consultaClassica.status,
            consultaClassica.erro,
          );
          falhas++;
          continue;
        }
        statusMapeado = mapearStatus(consultaClassica.status);
        statusBrutoParaLog = consultaClassica.status;
        statusBrutoConfiavel = String(consultaClassica.status ?? "");
        valorAprovado = typeof consultaClassica.valor === "number" ? consultaClassica.valor : undefined;
      } else {
        // Candidato NOVO — `gateway_payment_id` é um id de ORDER (prefixo
        // ORD/ORDTST) desde a Tarefa 2.
        //
        // N1 (3ª/4ª revisão de risco, 26/09/2026): este candidato PODE ser
        // de CARTÃO (payer com e-mail e CPF do titular, ver `_shared/
        // mercadopago.ts`) — `corpoNoLog: false` troca o corpo cru por um
        // resumo sem dado pessoal no log de erro, mesma proteção que
        // `criar-pagamento`/`webhook-mercadopago` já aplicam nos pontos que
        // podem reconsultar uma order de cartão.
        const consultaOrder = await consultarOrder({
          token: mpToken,
          orderId: candidato.gateway_payment_id,
          fetchImpl: deps.fetchImpl,
          corpoNoLog: false,
        });

        registrarConsulta(consultaOrder.ok);
        if (!consultaOrder.ok) {
          console.warn(
            "reconciliar-pagamentos: consultarOrder falhou",
            candidato.order_id,
            consultaOrder.status,
            consultaOrder.erro,
          );
          falhas++;
          continue;
        }

        // `status`/`status_detail` ficam na RAIZ da order — existe um par
        // igual dentro de `transactions.payments[0]`, mas ali é um índice de
        // array que viraria escolha carregada no dia em que a order tiver
        // mais de um pagamento. A raiz é a verdade do pedido; mapearStatusOrder
        // recebe exatamente o par da raiz (fato medido contra a API real,
        // 14/08/2026).
        const order = consultaOrder.order as Record<string, unknown>;
        const statusRaiz = String(order.status ?? "");
        const statusDetailRaiz = String(order.status_detail ?? "");
        statusMapeado = mapearStatusOrder(statusRaiz, statusDetailRaiz);
        statusBrutoParaLog = `${statusRaiz}:${statusDetailRaiz}`;
        statusBrutoConfiavel = statusRaiz;
        valorAprovado = extrairValorDaOrder(order);
        orderParaConferir = order;
        liberarAVaga = recusaLiberaAVaga(order, statusMapeado);
        // Mesma segunda evidência do webhook quando o GET omite o tipo.
        // Falha de leitura não pode transformar cartão em PIX: volta à fila.
        if (!liberarAVaga && (statusMapeado === "recusado" || statusMapeado === "expirado")) {
          const { data: pedidoDoMetodo, error: erroMetodo } = await supabase
            .from("marketplace_orders")
            .select("metodo_online, gateway_payment_id")
            .eq("id", candidato.order_id)
            .maybeSingle();
          if (erroMetodo) throw erroMetodo;
          liberarAVaga = recusaLiberaAVaga(order, statusMapeado, pedidoDoMetodo);
        }
        await registrarDiagnosticoDoCartao({
          supabase, pedidoId: candidato.order_id, order,
          cartaoConhecido: liberarAVaga && statusRaiz === "failed",
        });
      }

      // Usa o status que o MP DEVOLVEU, nunca inventa um. Status
      // desconhecido não é falha — é o mesmo "não decide sozinho" do
      // webhook: fica para o próximo ciclo de reconciliação. Mas "não
      // decide" não é "não conta": entra em ignorados (não confirmou, não é
      // falha), para o corpo continuar auditável sem abrir o log.
      // CONTESTAÇÃO (chargeback) NÃO PASSA POR `confirmar_pagamento` — Lote A
      // (04/10/2026, R1/A2). O mapa compartilhado (`_shared/mercadopago.ts`)
      // traduz todo `charged_back` para 'estornado' (e continua assim: o
      // checkout da `criar-pagamento` depende dele), mas aqui 'estornado' é
      // IRREVERSÍVEL — e no pedido 'aguardando'+'pending' a RPC ainda CANCELA
      // e devolve o estoque — para uma disputa que pode estar em análise
      // (`in_process`) ou ganha pela loja (`reimbursed`, valor creditado ao
      // vendedor — doc transaction-status do MP). Quem registra a contestação
      // é o ledger, pelo webhook (`registrarDesfechoDoEstorno`); o pedido só
      // vira 'estornado' por `concluir_estorno`, com o total coberto. Aqui o
      // candidato é ignorado com log — fica na fila até expirar ou o webhook
      // resolver, nunca é cancelado por isto.
      if (statusBrutoConfiavel === STATUS_DA_CONTESTACAO) {
        console.warn(
          "reconciliar-pagamentos: contestação (chargeback) no MP — NÃO chama confirmar_pagamento (o ledger da contestação é do webhook)",
          candidato.order_id,
          statusBrutoParaLog,
        );
        ignorados++;
        continue;
      }

      // P1 (21/10/2026): DEVOLUÇÃO PARCIAL ANTES DA CONFIRMAÇÃO. O PIX foi pago,
      // o webhook falhou e o lojista devolveu parte do valor no painel do MP:
      // a order vira `processed:partially_refunded` — `null` no mapa, DE
      // PROPÓSITO (a parcial não pode apagar a venda inteira dos relatórios; o
      // mapa NÃO muda) — e este laço a ignorava como "status desconhecido"
      // até o pedido expirar com a venda paga. Só se devolve dinheiro de
      // pagamento APROVADO: a devolução parcial concluída, de uma cobrança que
      // é a GRAVADA no pedido, com o valor original igual ao total, sobre um
      // pedido que ainda espera (aguardando/expirado, sem `paid_at`), prova a
      // aprovação (`_shared/devolucao-parcial.ts`). Prova aceita: registra o
      // dinheiro devolvido no ledger ANTES de confirmar — falha de banco
      // lança, o candidato fica na fila (paid_at ainda nulo) e a repetição é
      // segura (a RPC é idempotente pelo id da devolução) — e segue o caminho
      // de 'pago' abaixo (conferência de valor, RPC sob FOR UPDATE, efeitos).
      // Sem prova, o comportamento de antes: ignorado, nada escrito.
      if (
        statusMapeado === null && orderParaConferir &&
        String(orderParaConferir.status_detail ?? "") === "partially_refunded"
      ) {
        const { data: linhaDaParcial, error: erroLeituraDaParcial } = await supabase
          .from("marketplace_orders")
          .select("id, total, total_amount, gateway_payment_id, payment_status, paid_at, status")
          .eq("id", candidato.order_id)
          .maybeSingle();
        if (erroLeituraDaParcial) throw erroLeituraDaParcial;
        const provaDaParcial = devolucaoParcialProvaPagamento({
          order: orderParaConferir,
          pedido: linhaDaParcial ? { ...(linhaDaParcial as Record<string, unknown>), id: candidato.order_id } : null,
        });
        if (provaDaParcial.provado) {
          const resumoDaParcial = await registrarDevolucoesConcluidasDaOrder({
            supabase,
            orderId: candidato.order_id,
            order: orderParaConferir,
            devolucoes: provaDaParcial.devolucoes,
          });
          await avisarDevolucoesQueNaoCabem({
            deps,
            supabase,
            orderId: candidato.order_id,
            naoCabem: resumoDaParcial.naoCabem,
          });
          console.warn(
            "reconciliar-pagamentos: devolução parcial concluída ANTES da confirmação prova o pagamento — confirmando o pedido",
            {
              order_id: candidato.order_id,
              gateway_payment_id: candidato.gateway_payment_id,
              valorOriginal: provaDaParcial.valorOriginal,
              devolvido: provaDaParcial.devolvido,
            },
          );
          statusMapeado = "pago";
        } else {
          // Sem prova: nada muda (segue ignorado, abaixo). Só que o MOTIVO vai ao log — antes caía
          // no aviso genérico "status desconhecido" — no mesmo formato do webhook.
          console.warn(
            "reconciliar-pagamentos: devolução parcial NÃO prova o pagamento — nada confirmado",
            candidato.order_id,
            statusBrutoParaLog,
            provaDaParcial.motivo,
          );
          // Devolução concluída que NÃO aparece inteira na lista (soma menos que o valor devolvido
          // que o pagamento informa) é dinheiro que saiu sem rastro no app: o lojista é avisado UMA
          // vez por pedido (mesmo mecanismo das demais devoluções para conferir).
          if (provaDaParcial.motivo === "devolucao_nao_comprovada_por_inteiro") {
            await comTempoLimite(avisarAdminUmaVez({
              supabase,
              enviarPushContado: deps.enviarPushContado ??
                ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos" })),
              chave: `devolucao_parcial_nao_comprovada:${candidato.order_id}`,
              aviso: {
                title: "Devolução do Mercado Pago para conferir",
                body: `${numeroDoPedido(candidato.order_id)} · o Mercado Pago informa um valor devolvido maior do que as devoluções que o app consegue listar — o app não confirmou o pagamento por isso; confira no painel do Mercado Pago`,
                url: `/admin-orders?id=${encodeURIComponent(candidato.order_id)}`,
              },
              rotulo: "reconciliar-pagamentos",
            }), TETO_DO_PUSH_MS);
          }
        }
      }

      if (statusMapeado === null) {
        console.warn(
          "reconciliar-pagamentos: status desconhecido do MP",
          candidato.order_id,
          statusBrutoParaLog,
        );
        ignorados++;
        continue;
      }

      // P2 (21/10/2026): DEVOLUÇÃO INTEGRAL de um pedido NUNCA PAGO. O mapa dá
      // 'estornado' a `refunded:refunded` e este laço mandava isso direto a
      // `confirmar_pagamento`: no pedido aguardando+pending a RPC devolve o
      // estoque e cancela, mas não grava `paid_at`, não soma o valor devolvido
      // e não cria a linha de devolução — o dinheiro entrou e saiu sem rastro
      // (totais brutos e histórico errados; regra A1 de pagamentos-rpc-viva).
      // Pedido nunca pago não tem linha de devolução do app (solicitar_estorno
      // exige pagamento), então quem registra é a RPC do ledger: ela trava o
      // pedido, é idempotente pelo id da devolução e, quando o acumulado cobre
      // o total, conclui como `concluir_estorno` (grava `paid_at`, soma o
      // valor, devolve o estoque e cancela, numa transação). MESMA regra A1 do
      // webhook: sem NENHUMA devolução concluída no GET (a order ainda
      // 'processing', por exemplo) não cai no `confirmar_pagamento` legado —
      // ele encerraria a reserva sem a entrada financeira; espera o próximo
      // ciclo. Só order da Orders API (o candidato clássico legado fica como
      // antes) e só com `paid_at` nulo na releitura fresca: pedido que já foi
      // pago segue o caminho de antes. Falha de banco lança e o candidato
      // volta no próximo ciclo (repetir é seguro). Chargeback já saiu acima.
      if (statusMapeado === "estornado" && orderParaConferir) {
        const { data: linhaDoEstorno, error: erroLeituraDoEstorno } = await supabase
          .from("marketplace_orders")
          .select("id, payment_status, paid_at, status")
          .eq("id", candidato.order_id)
          .maybeSingle();
        if (erroLeituraDoEstorno) throw erroLeituraDoEstorno;
        if ((linhaDoEstorno as Record<string, unknown> | null)?.paid_at === null) {
          const devolucoes = devolucoesConcluidasDaOrder(orderParaConferir);
          if (devolucoes.length === 0) {
            console.warn(
              "reconciliar-pagamentos: order devolvida no MP, mas sem devolução concluída ainda — não cancela nem registra; aguardando o próximo ciclo",
              candidato.order_id,
              statusBrutoParaLog,
            );
            ignorados++;
            continue;
          }
          const resumoDoEstorno = await registrarDevolucoesConcluidasDaOrder({
            supabase,
            orderId: candidato.order_id,
            order: orderParaConferir,
            devolucoes,
          });
          await avisarDevolucoesQueNaoCabem({
            deps,
            supabase,
            orderId: candidato.order_id,
            naoCabem: resumoDoEstorno.naoCabem,
          });
          console.log(
            "reconciliar-pagamentos: devolução integral de pedido nunca pago registrada no ledger — confirmar_pagamento('estornado') NÃO é chamada",
            candidato.order_id,
            statusBrutoParaLog,
            resumoDoEstorno,
          );
          ignorados++;
          continue;
        }
      }

      // CARTÃO RECUSADO NÃO MATA O PEDIDO (Fase 3.5) — o webhook que perdeu
      // a recusa é recuperado aqui do MESMO jeito: libera a vaga desta
      // cobrança (a RPC só solta se ela ainda for a gravada e o pedido ainda
      // estiver 'aguardando'; pedido já expirado devolve false). Conta em
      // `ignorados` (não confirmou, não falhou) — a invariante continua
      // fechando. Erro da RPC sobe para o catch e vira `falhas`, e o
      // candidato volta no próximo ciclo.
      if (liberarAVaga) {
        const { data: liberou, error: erroLiberar } = await supabase.rpc(
          "liberar_cobranca_do_pedido",
          {
            p_order_id: candidato.order_id,
            p_gateway_payment_id: candidato.gateway_payment_id,
          },
        );
        if (erroLiberar) throw erroLiberar;
        if (liberou === true) cobrancasLiberadas++;
        // A order (consultada POR ID) está terminal no MP — failed/canceled/
        // expired, sem dinheiro capturável. Se a vaga não soltou (pedido já
        // expirado), a fila pula ESTA cobrança dali em diante; outra cobrança
        // na vaga volta na hora (a marca é do id, não do pedido).
        terminais.push(candidato.order_id);
        cobrancasTerminais.push(candidato.gateway_payment_id);
        console.log(
          "reconciliar-pagamentos: recusa de cartão (ou order cancelada) — vaga liberada, não confirma 'recusado'",
          candidato.order_id,
          statusBrutoParaLog,
          liberou === true,
        );
        ignorados++;
        continue;
      }

      // Armadilha 2 do brief: 'expirado' só a Orders API produz (o clássico
      // nunca mapeia para ele, ver mapearStatus), e a RPC confirmar_pagamento
      // não tem ramo para esse valor (20260810000000_confirmar_pagamento_
      // guarda_status.sql) — cairia no RETURN 'ignorado' do fim do jeito
      // errado, indistinguível no log de um 'ignorado' que passou pela RPC
      // de verdade. Filtra ANTES de chamar a RPC, com rótulo próprio, e
      // conta em ignorados — sem inventar tratamento novo na RPC (migration
      // não é desta tarefa).
      if (statusMapeado === "expirado") {
        console.warn(
          "reconciliar-pagamentos: order expirada no MP — não chama confirmar_pagamento (RPC não trata 'expirado')",
          candidato.order_id,
        );
        // Terminal no MP (só a Orders API chega aqui): sai da fila, ver acima.
        terminais.push(candidato.order_id);
        cobrancasTerminais.push(candidato.gateway_payment_id);
        ignorados++;
        continue;
      }

      // Mesma regra base da prova imediata e do webhook: sem valor ou total
      // válido NÃO confirma. Só conta ignorado; a fila tenta no próximo ciclo.
      if (statusMapeado === "pago" || statusMapeado === "pago_apos_expirar") {
        const { data: linhaDoPedido, error: erroLeituraTotal } = await supabase
          .from("marketplace_orders")
          .select("total, total_amount")
          .eq("id", candidato.order_id)
          .maybeSingle();
        if (erroLeituraTotal) throw erroLeituraTotal;

        const brutoTotal = (linhaDoPedido as Record<string, unknown> | null)?.total ??
          (linhaDoPedido as Record<string, unknown> | null)?.total_amount;
        const conferencia = conferirValorDoPagamento(valorAprovado, brutoTotal, orderParaConferir);
        if (!conferencia.provado) {
          if (conferencia.motivo === "valor_divergente") {
            console.error(
              "reconciliar-pagamentos: VALOR aprovado diverge do total do pedido — candidato NÃO confirmado; conferir no painel do MP",
              {
                order_id: candidato.order_id,
                gateway_payment_id: candidato.gateway_payment_id,
                valorAprovado,
                totalDoPedido: Number(brutoTotal),
              },
            );
          } else {
            console.error(
              "reconciliar-pagamentos: valor não conferido — candidato NÃO confirmado; aguardando reconsulta",
              {
                order_id: candidato.order_id,
                gateway_payment_id: candidato.gateway_payment_id,
                motivo: conferencia.motivo,
              },
            );
          }
          const divergente = conferencia.motivo === "valor_divergente";
          await comTempoLimite(avisarAdminUmaVez({
            supabase,
            enviarPushContado: deps.enviarPushContado ??
              ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos" })),
            chave: `${divergente ? "valor_divergente" : "valor_nao_conferido"}:${candidato.order_id}:${candidato.gateway_payment_id}`,
            aviso: {
              title: "Pagamento precisa de conferência",
              body: `${numeroDoPedido(candidato.order_id)} · ${divergente ? "valor divergente; confira no painel do Mercado Pago" : "valor não conferido; tentando novamente"}`,
              url: `/admin-orders?id=${encodeURIComponent(candidato.order_id)}`,
            },
            rotulo: "reconciliar-pagamentos",
          }), TETO_DO_PUSH_MS);
          ignorados++;
          continue;
        }
        if (orderParaConferir) avisarJurosSemParcelaConferida(candidato.order_id, brutoTotal, orderParaConferir);
      }

      // A RPC é quem decide 'pago' vs 'pago_apos_expirar' (e idempotência,
      // sob FOR UPDATE) — esta função só repassa o status mapeado. Mas ler o
      // texto que ela DEVOLVEU para contar não é decidir nada: "não decide"
      // é sobre a transição de estado, não sobre a contagem. Sem isto, 3 PIX
      // expirados que ninguém pagou (MP ainda diz 'pending' → RPC cai no
      // RETURN 'ignorado' por default, sem erro) viravam "3 confirmados".
      //
      // p_payment_id sai da MESMA linha do banco (candidato.gateway_payment_id),
      // nunca do id que a resposta do MP devolveu — igual ao caminho clássico
      // já fazia (armadilha 4 do brief). É isto que torna 'divergente' quase
      // impossível aqui, ao contrário do webhook.
      const { data: resultadoRpc, error: erroRpc } = await supabase.rpc("confirmar_pagamento", {
        p_order_id: candidato.order_id,
        p_payment_id: candidato.gateway_payment_id,
        p_status: statusMapeado,
      });
      if (erroRpc) throw erroRpc;

      // Só 'pago' e 'pago_apos_expirar' são a transição DESTA chamada (a RPC
      // devolve isso para UM chamador só, sob FOR UPDATE) — os MESMOS dois
      // valores que o webhook usa, pela MESMA função (`desfechoComEfeito`,
      // `_shared/efeitos-do-pagamento.ts`): divergir os dois critérios foi a
      // doença do #53 de novo.
      const resultado = resultadoRpc as string;
      if (desfechoComEfeito(resultado)) {
        confirmados++;
        // FASE 2 (04/10/2026): os efeitos saem do módulo ÚNICO dos três
        // caminhos que confirmam pagamento — push ao lojista ("Pedido pago" ou
        // "Pagamento fora do fluxo"), comprovante ao cliente ('pago') ou o
        // aviso honesto de pagamento atrasado ('pago_apos_expirar'). Antes o
        // cron só avisava o lojista em 'pago_apos_expirar', e uma venda 'pago'
        // fechada por aqui (webhook perdido) passava em silêncio — o pedido
        // c35ce4dd. Nada aqui lança: o pedido JÁ está pago, e falha de push ou
        // de e-mail não pode virar `falhas` nem interromper o laço.
        await aplicarEfeitosDoPagamentoConfirmado({
          supabase,
          orderId: candidato.order_id,
          resultado,
          enviarPush: deps.enviarPush,
          enviarComprovante: deps.enviarComprovante,
          enviarAvisoAtrasado: deps.enviarAvisoAtrasado,
          // Um push service lento não pode prender o laço de candidatos.
          tetoDoPushMs: TETO_DO_PUSH_MS,
          // Nem um SMTP lento: o laço segue para o próximo candidato e para os estornos.
          tetoDoEmailMs: deps.tetoDoEmailMs ?? TETO_DO_EMAIL_MS,
        });
      } else {
        // 'divergente' e 'inexistente' significam que o candidato não bate
        // com o pedido — ninguém deveria descobrir isso só pela contagem.
        if (resultado === "divergente" || resultado === "inexistente") {
          console.warn(
            "reconciliar-pagamentos: candidato não bate com o pedido",
            candidato.order_id,
            resultado,
          );
          // 02/12/2026: além do log, ANOTA o dinheiro que o MP aprovou e o app não conhece
          // (`pagamentos_sem_registro`, origem 'reconciliacao'). SEM aviso: o aviso é da varredura horária e do
          // webhook (chave única por cobrança). Nunca lança, nunca muda `ignorados` nem a resposta; a função
          // SQL pode ainda não existir (PGRST202) e então só o código vai ao log.
          const tipoSemRegistro = tipoDoDesfechoSemRegistro({ statusMapeado, resultado });
          if (tipoSemRegistro !== null) {
            await anotarPagamentoSemRegistro({
              supabase,
              tipo: tipoSemRegistro,
              pedidoId: candidato.order_id,
              mpId: candidato.gateway_payment_id,
              valor: valorAprovado,
              origem: "reconciliacao",
              rotulo: "reconciliar-pagamentos",
            });
          }
        }
        ignorados++;
      }
    } catch (erro) {
      console.error("reconciliar-pagamentos: falha ao processar candidato", candidato.order_id, erro);
      falhas++;
    }
  }

  // C-D (02/10/2026): carimba o rodízio e as cobranças terminais. NÃO FATAL:
  // uma falha aqui só loga — nunca vira `falhas`, nunca muda contagem nem a
  // resposta (o pior caso é a fila não girar neste ciclo, como era antes).
  if (visitados.length > 0) {
    try {
      const { error: erroVisitas } = await supabase.rpc("marcar_visitas_da_reconciliacao", {
        p_visitados: visitados,
        p_terminais: terminais,
        p_cobrancas_terminais: cobrancasTerminais,
      });
      if (erroVisitas) throw erroVisitas;
    } catch (erro) {
      console.error("reconciliar-pagamentos: marcar_visitas_da_reconciliacao falhou (não fatal)", erro);
    }
  }

  return {
    verificados, confirmados, ignorados, falhas, cobrancasLiberadas, adiadosPorTempo,
    todasConsultasFalharam: consultasTentadas > 0 && consultasBemSucedidas === 0,
  };
}

/**
 * O cron e os testes usam o mesmo handler; apenas os testes injetam banco,
 * gateway e relógio para não tocar rede nem esperar pelo relógio real.
 */
async function handler(req: Request, deps: DepsDaReconciliacao = {}): Promise<Response> {
  // Sem CORS aqui: quem chama é o `pg_net` (agendado pela migration
  // `20260808000100_reconciliacao.sql`), que não faz preflight — nenhum
  // navegador chama esta função. O `corsHeaders` de `_shared/webpush.ts`
  // também não liberaria `x-reconciliacao-secret`, então um ramo `OPTIONS`
  // aqui afirmaria uma consistência que nem existiria de verdade.

  // Ordem que importa: primeiro confere se o ambiente TEM o segredo — sem
  // isso, um deploy que esqueceu de configurar `RECONCILIACAO_SECRET`
  // compararia contra "" e QUALQUER header vazio "passaria direto". Só depois
  // compara em tempo constante. Assim um ambiente mal configurado nunca vira
  // "passa direto" nem um 401 confuso de diagnosticar.
  const segredoEsperado = Deno.env.get("RECONCILIACAO_SECRET");
  if (!segredoEsperado) {
    console.error("reconciliar-pagamentos: RECONCILIACAO_SECRET ausente no ambiente");
    return json({ error: "Ambiente mal configurado." }, 503);
  }

  const segredoRecebido = req.headers.get("x-reconciliacao-secret") ?? "";
  if (!segredoConfere(segredoEsperado, segredoRecebido)) {
    console.warn("reconciliar-pagamentos: segredo inválido");
    return json({ error: "Não autorizado." }, 401);
  }

  // EST-EDGE-DIN-2: o relógio do ciclo corre desde aqui — resolver credencial
  // e buscar a fila também gastam o limite de execução da função.
  const agora = deps.agora ?? Date.now;
  const orcamentoDoCicloMs = deps.orcamentoDoCicloMs ?? ORCAMENTO_DO_CICLO_MS;
  const inicioDoCiclo = agora();

  const supabase =
    deps.supabase ??
    createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
    );

  // Tarefa mp-2 (15/09/2026): de QUEM é a chave que este cron usa para
  // perguntar ao MP — a do LOJISTA (cadastrada na tela de Ajustes, guardada
  // cifrada em app_settings) ou, só quando não existe cadastro nenhum, o
  // MP_ACCESS_TOKEN da plataforma. UMA resolução por ciclo, aqui fora do
  // laço: é a mesma loja para todos os candidatos (app único, banco por
  // cliente), e resolver por candidato seria uma leitura de app_settings por
  // pedido sem mudar resposta nenhuma.
  const tempoDecorrido = () => agora() - inicioDoCiclo;
  let tokenMp: string | null = null;
  let origemDaCredencial: string | null = null;
  let motivoDaCredencial: string | null = null;
  try {
    const credenciaisMp = await resolverCredenciaisMp(supabase);
    tokenMp = credenciaisMp.token;
    origemDaCredencial = credenciaisMp.origem;
    motivoDaCredencial = credenciaisMp.motivo ?? null;
    if (!tokenMp) {
      console.error(
        `reconciliar-pagamentos: sem credencial do Mercado Pago (origem: ${credenciaisMp.origem}, motivo: ${credenciaisMp.motivo ?? "sem_token"})`,
      );
    }
  } catch {
    console.error("reconciliar-pagamentos: resolução da credencial do Mercado Pago falhou");
  }
  const erroDeCredencial = tokenMp ? undefined : "Credencial do Mercado Pago indisponível.";

  let pagamentos = {
    verificados: 0, confirmados: 0, ignorados: 0, falhas: 0,
    cobrancasLiberadas: 0, adiadosPorTempo: 0, todasConsultasFalharam: false,
  };
  let erroDaFilaDePagamentos: string | undefined;
  try {
    pagamentos = await reconciliarFilaDePagamentos(supabase, tokenMp, deps, tempoDecorrido, orcamentoDoCicloMs);
  } catch (erro) {
    console.error("reconciliar-pagamentos: pagamentos_a_reconciliar falhou", erro);
    // Preserva o 500, mas só DEPOIS que as outras filas tiverem a sua vez.
    erroDaFilaDePagamentos = "Erro ao buscar candidatos.";
  }

  // ─── PASSO NOVO (14/10/2026): avisa o lojista que o CLIENTE cancelou um pedido
  // pago. ANTES do passo do estorno, de propósito: o estorno automático vira o
  // pedido para 'estornado' (o módulo aceita os dois, mas assim o texto sai
  // com o pedido ainda 'pago', como o cliente o deixou). TRY PRÓPRIO, como os
  // passos vizinhos: leitura do histórico fora do ar, perfil ilegível ou push
  // que não sobe só registram — nunca mudam pagamento, estorno nem resposta
  // (a resposta ganha só a contagem `cancelamentos`). Não depende do token do
  // Mercado Pago: não fala com ele.
  //
  // O PASSO INTEIRO corre contra um TETO (`comTempoLimite`, mesmo mecanismo do
  // push do laço de pagamentos): o `fetch` do web-push não tem timeout, e um
  // push service que aceita a conexão e não responde prenderia o handler AQUI,
  // com a fila de estornos (logo abaixo) sem ser lida — de novo a cada rodada,
  // por até 2 h por evento (`JANELA_HORAS`). Vencido o teto, `cancelamentos` fica no padrão
  // (o passo segue em segundo plano; a reserva do aviso expira em 2 min) e o
  // ciclo vai direto aos estornos.
  let cancelamentos: ResumoDosCancelamentos = { candidatos: 0, avisados: 0, ignorados: 0, falhas: 0 };
  let erroDosCancelamentos: string | undefined;
  try {
    const resumoDoPasso = await comTempoLimite(avisarCancelamentosDoCliente({
      supabase,
      avisar: (chave, aviso) =>
        avisarAdminUmaVez({
          supabase,
          enviarPushContado: deps.enviarPushContado ??
            ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos" })),
          chave,
          aviso,
          rotulo: "reconciliar-pagamentos",
        }),
      rotulo: "reconciliar-pagamentos",
    }), deps.tetoDosCancelamentosMs ?? TETO_DO_PASSO_MS);
    if (resumoDoPasso) cancelamentos = resumoDoPasso;
    else {
      erroDosCancelamentos = "Tempo de espera dos avisos de cancelamento esgotado.";
      console.warn("reconciliar-pagamentos: aviso de cancelamento do cliente passou do teto; segue para os estornos");
    }
  } catch (erro) {
    erroDosCancelamentos = "Erro ao processar avisos de cancelamento.";
    console.error("reconciliar-pagamentos: aviso de cancelamento do cliente falhou (não fatal)", erro);
  }

  // ─── PASSO NOVO (Task 4, frente "estorno pelo app"): processa a fila de
  // `order_refunds` pendentes — o cron pega tudo que a edge do clique do
  // lojista (T3) ou o cancelamento automático (T1) deixaram para trás. TRY
  // PRÓPRIO envolvendo o passo inteiro: uma falha aqui (ex.: a query da
  // fila) não pode apagar o resultado da reconciliação de PAGAMENTOS acima,
  // que já rodou.
  let refundsVistos = 0;
  let refundsConcluidos = 0;
  let refundsAdiados = 0;
  let refundsFalhos = 0;
  let estornosAdiadosPorTempo = 0;
  let erroDosEstornos: string | undefined;

  try {
    // Janela de 2 minutos (brief da T4): evita disputar com a edge do
    // clique, que pode estar processando a MESMA linha agora mesmo.
    const doisMinutosAtras = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data: refundsPendentes, error: erroRefunds } = await supabase
      .from("order_refunds")
      // post_autorizado_em/criada_sob_autorizacao (R1, 20261196000000): o
      // executor decide por elas se a linha pode já ter chegado ao MP.
      .select("id, order_id, amount, status, tentativas, mp_refund_id, post_autorizado_em, criada_sob_autorizacao")
      .in("status", ["solicitado", "em_processamento"])
      // T5 (webhook): linha `solicitado_por = 'sistema'` é dinheiro que JÁ
      // se moveu FORA do app (estorno no painel do MP, chargeback) — o cron
      // jamais pode chamar `executarEstorno` para ela: seria um POST de
      // refund NOVO com a chave dela = pagar duas vezes. Só o webhook grava
      // e conclui linha `sistema`.
      .neq("solicitado_por", "sistema")
      .lt("updated_at", doisMinutosAtras)
      // D4: tentativas ASC primeiro — uma linha NOVA nunca espera atrás das
      // travadas. Entre linhas com o mesmo número de tentativas (as travadas
      // no teto de 5), a última visita gira a fila: a janela de 2 min sozinha
      // não basta, porque no cron de 10 min as mesmas 20 voltariam elegíveis.
      .order("tentativas", { ascending: true })
      .order("updated_at", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(20);
    if (erroRefunds) throw erroRefunds;

    // MESMA credencial resolvida lá em cima (tarefa mp-2): o estorno sai da
    // conta que recebeu — devolver dinheiro pela conta da plataforma tiraria
    // de quem NÃO vendeu, e por isso aqui também não há reserva de token.
    const mpToken = tokenMp ?? "";
    // Mesmo timeout de 15s de toda chamada ao MP (Restrições globais) — o
    // `buscar` injetado pelos testes (`deps.fetchImpl`) nunca vê o `fetch`
    // cru por fora deste envelope, igual à edge do clique (T3).
    const buscarEstorno: typeof fetch = (input, init) =>
      fetchComTempo(
        deps.fetchImpl ?? fetch,
        input instanceof Request ? input.url : String(input),
        init,
      );

    // PIX = ORDER: `gateway_payment_id` guarda o id da ORDER, não o da
    // transação de pagamento que o refund-order exige no corpo — sem esta
    // consulta o executor devolve `tentar_depois` para sempre e o dinheiro
    // nunca volta (mesmo achado do laudo do PR #439, agora aqui no cron).
    // Buscar CRU (`deps.fetchImpl ?? fetch`, nunca `buscarEstorno`):
    // `consultarTransacaoDaOrder` já embute o próprio `fetchComTempo` por
    // dentro de `consultarOrder` — envolver de novo duplicaria o timeout.
    // Lote A (04/10/2026, achado causal do 01765261): o pedido "fresco" lido
    // por item ainda envelhece até o POST (o GET da transação fica no meio,
    // e o webhook pode registrar um refund do painel nesse tempo). O
    // executor pergunta ao banco — RPC autorizar_post_do_estorno, linha e
    // pedido travados — imediatamente antes do POST; não cabe = nada sai, a
    // linha fica em_processamento (o próximo ciclo CONSULTA o MP antes de
    // qualquer repetição) e o motivo vai para ultimo_erro.
    const autorizarPostDoCron = autorizacaoPeloBanco((nome, argumentos) =>
      supabase.rpc(nome, argumentos)
    );

    // A order INTEIRA (não só o id da transação): o mesmo GET dá a transação e a
    // lista de reembolsos que o MP já fez, e o executor confere essa lista antes
    // do POST (A1 da caça de 02/12/2026: reembolso feito no painel do MP antes de
    // o aviso chegar). Passar só `consultarTransacaoDaOrder` desliga a conferência.
    const consultarOrderDoCron = (orderId: string) =>
      consultarOrderDoEstorno({
        orderId,
        token: mpToken,
        buscar: deps.fetchImpl ?? fetch,
      });

    const filaDeEstornos = refundsPendentes ?? [];
    for (const refund of filaDeEstornos) {
      if (tempoDecorrido() >= LIMITE_PARA_INICIAR_ESTORNO_MS) {
        // Antes de ler, marcar ou gastar tentativa da próxima linha. A
        // anterior já teve o desfecho gravado, como no ciclo sem limite.
        estornosAdiadosPorTempo = filaDeEstornos.length - refundsVistos;
        break;
      }
      refundsVistos++;
      // Falha FECHADA também na fila de estornos (tarefa mp-2), pelo MESMO
      // motivo do laço de pagamentos — e com um preço a mais aqui: sair com
      // Bearer vazio faria o MP recusar e a linha voltaria para a fila
      // GASTANDO uma `tentativas` por ciclo, até o teto de 5. Passado o teto
      // a linha entra no regime "só consulta" e o cron nunca mais repete o
      // POST, mesmo depois de alguém devolver o cofre ao lugar: uma
      // indisponibilidade de configuração teria consumido, sozinha, o
      // orçamento de tentativas de uma devolução de dinheiro. Pular contando
      // falha preserva status e tentativas para o próximo ciclo.
      // Cada linha no seu próprio try: a reconciliação de estornos existe
      // para pegar o que já falhou uma vez — um item não pode custar a vez
      // do seguinte (mesma defesa do laço de pagamentos acima).
      try {
        if (!mpToken) {
          refundsFalhos++;
          continue;
        }
        // I-B (laudo do PR #438 rodada 2): releitura FRESCA do pedido,
        // DENTRO do laço, por item — NUNCA um SELECT único antes do laço.
        // Duas linhas do mesmo pedido no mesmo lote com um snapshot só
        // fariam a segunda concluir sem o dinheiro dela ter saído do MP.
        const { data: pedidoRow, error: erroPedido } = await supabase
          .from("marketplace_orders")
          .select(
            "id, gateway_payment_id, total, valor_estornado, payment_status, paid_at, status",
          )
          .eq("id", refund.order_id)
          .maybeSingle();
        if (erroPedido) throw erroPedido;
        if (!pedidoRow) {
          console.error(
            "reconciliar-pagamentos: pedido da devolução não encontrado",
            refund.id,
            refund.order_id,
          );
          refundsFalhos++;
          continue;
        }

        const pedido: PedidoParaEstorno = {
          id: String((pedidoRow as Record<string, unknown>).id),
          gateway_payment_id: String(
            (pedidoRow as Record<string, unknown>).gateway_payment_id ?? "",
          ),
          total: Number((pedidoRow as Record<string, unknown>).total),
          valor_estornado: Number(
            (pedidoRow as Record<string, unknown>).valor_estornado ?? 0,
          ),
          payment_status:
            (pedidoRow as Record<string, unknown>).payment_status as string | null,
          paid_at: (pedidoRow as Record<string, unknown>).paid_at as string | null,
          status: String((pedidoRow as Record<string, unknown>).status),
        };

        // PRÉ-REQUISITO DA T5/T6 (achado 1, laudo rodada 2 do PR #440,
        // 08/09/2026): `confirmarPorConsulta` só credita à linha um refund do
        // MESMO valor dela, ainda não reivindicado por OUTRA linha do mesmo
        // pedido — sem isto, um refund `processed` podia dar uma linha por
        // devolvida com o dinheiro de outra. Leitura DENTRO do laço, por
        // item, pelo MESMO motivo do I-B: a 1ª linha do lote conclui e grava
        // o `mp_refund_id`; a 2ª tem de vê-lo — um SELECT único antes do laço
        // veria o lote inteiro sem id nenhum gravado ainda.
        const { data: linhasReivindicadas, error: erroIdsReivindicados } =
          await supabase
            .from("order_refunds")
            .select("mp_refund_id")
            .eq("order_id", refund.order_id)
            .neq("id", refund.id)
            .not("mp_refund_id", "is", null);
        if (erroIdsReivindicados) throw erroIdsReivindicados;
        const idsJaReivindicados = (linhasReivindicadas ?? [])
          .map((r) => (r as Record<string, unknown>).mp_refund_id)
          .filter((id): id is string => typeof id === "string");

        if (refund.status === "solicitado") {
          // A MARCA — mesmo UPDATE condicional da edge do clique (T3): se 0
          // linhas voltarem, o clique do lojista já pegou esta linha.
          const { data: marcada, error: erroMarca } = await supabase
            .from("order_refunds")
            .update({
              status: "em_processamento",
              tentativas: Number(refund.tentativas ?? 0) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", refund.id)
            .in("status", ["solicitado"])
            .select();
          if (erroMarca) throw erroMarca;
          if (!Array.isArray(marcada) || marcada.length === 0) {
            refundsAdiados++;
            continue;
          }

          const linha: LinhaEstorno = {
            id: String(refund.id),
            order_id: String(refund.order_id),
            amount: Number(refund.amount),
            status: "em_processamento",
            mp_refund_id: (refund.mp_refund_id as string | null) ?? null,
            tentativas: Number(refund.tentativas ?? 0) + 1,
            post_autorizado_em: (refund.post_autorizado_em as string | null) ?? null,
            criada_sob_autorizacao: (refund.criada_sob_autorizacao as boolean | null) ?? null,
          };
          const resultado = await executarEstorno({
            linha,
            pedido,
            token: mpToken,
            buscar: buscarEstorno,
            consultarOrderDoEstorno: consultarOrderDoCron,
            idsJaReivindicados,
            autorizarAntesDoPost: autorizarPostDoCron,
          });
          const desfecho = await gravarDesfechoDoEstorno(
            supabase,
            String(refund.id),
            resultado,
            linha.tentativas,
          );
          if (cicloSemEnvioPorPrevoo(resultado)) {
            await desfazerTentativaSemEnvio(supabase, String(refund.id), linha.tentativas, Number(refund.tentativas ?? 0));
          }
          if (desfecho === "concluido") refundsConcluidos++;
          else if (desfecho === "adiado") refundsAdiados++;
          else refundsFalhos++;
          continue;
        }

        // refund.status === "em_processamento": a MARCA de "já pedi ao MP
        // com esta chave" — o cron NUNCA cria chave nova aqui. PRIMEIRO
        // consulta (sem POST); só repete o POST se a consulta não esclarecer.
        const tentativasAtuais = Number(refund.tentativas ?? 0);
        const linhaAtual: LinhaEstorno = {
          id: String(refund.id),
          order_id: String(refund.order_id),
          amount: Number(refund.amount),
          status: "em_processamento",
          mp_refund_id: (refund.mp_refund_id as string | null) ?? null,
          tentativas: tentativasAtuais,
          post_autorizado_em: (refund.post_autorizado_em as string | null) ?? null,
          criada_sob_autorizacao: (refund.criada_sob_autorizacao as boolean | null) ?? null,
        };
        const confirmacao = await confirmarPorConsulta({
          buscar: buscarEstorno,
          token: mpToken,
          linha: linhaAtual,
          pedido,
          idsJaReivindicados,
        });

        if (confirmacao.tipo === "concluido") {
          const desfecho = await gravarDesfechoDoEstorno(
            supabase,
            String(refund.id),
            confirmacao,
            tentativasAtuais,
          );
          if (desfecho === "concluido") refundsConcluidos++;
          else if (desfecho === "adiado") refundsAdiados++;
          else refundsFalhos++;
          continue;
        }

        // Não confirmou (a alternativa B do I-A garante que o caminho
        // DIRETO desta função nunca devolve `falhou` por "ainda não
        // apareceu" — só `concluido` ou `tentar_depois`).
        //
        // D2 (laudo BLOQUEIA-2, rodada 2 do PR #440): o teto SEM veredito do
        // MP não pode soltar o saldo reservado — `falhou` LIBERA a reserva
        // (`solicitar_estorno`/`update_order_status_atomic` só reservam
        // solicitado/em_processamento), e um segundo POST com chave NOVA
        // dobraria o dinheiro (o MP já pode ter aceitado o primeiro sem
        // termos confirmado). A linha CONTINUA em_processamento; o que muda
        // é que o cron nunca mais tenta o POST para ela — todo ciclo roda só
        // a consulta acima (barata), que conclui sozinha se o MP confirmar.
        // `tentativas` para de subir aqui (não precisa passar de 5): quem
        // sobe é só o retry abaixo, que este ramo nunca alcança. `falhou`
        // fica reservado para veredito NEGATIVO explícito do MP.
        if (tentativasAtuais >= TETO_DE_TENTATIVAS_DO_POST) {
          // Correção da revisão Opus do #855: "tentativas" e "recusas nada saiu"
          // descasam (a tentativa sobe até quando a consulta cai antes do POST).
          // Toda linha travada passa por aqui: se o banco a trata como "nada
          // saiu" (sem carimbo de incerteza, último código na lista fechada),
          // ela vira `falhou` e ganha as saídas (reemitir/por fora); com
          // carimbo, segue em consulta.
          const esgotada = await decidirLinhaTravada(
            (nome, argumentos) => supabase.rpc(nome, argumentos),
            linhaAtual,
            // 2ª revisão Opus: só vira `falhou` se o MP, perguntado AGORA (um
            // GET), prova que não há reembolso desta linha em curso ou feito.
            () =>
              consultarReembolsoDoPedido({
                buscar: buscarEstorno,
                token: mpToken,
                pedido,
                valor: linhaAtual.amount,
                idsJaReivindicados,
              }),
          );
          if (esgotada) {
            const desfecho = await gravarDesfechoDoEstorno(
              supabase,
              String(refund.id),
              esgotada,
              tentativasAtuais,
            );
            if (desfecho === "falhou") refundsFalhos++;
            else refundsAdiados++;
            continue;
          }
          const { error: erroLimite } = await supabase
            .from("order_refunds")
            .update({
              ultimo_erro: TEXTO_LIMITE_DE_TENTATIVAS,
              updated_at: new Date().toISOString(),
            })
            .eq("id", refund.id)
            .in("status", ["em_processamento"]);
          if (erroLimite) {
            console.error(
              "reconciliar-pagamentos: falha ao gravar o limite de tentativas",
              refund.id,
              erroLimite,
            );
          }
          refundsAdiados++;
          continue;
        }

        // Marca a NOVA tentativa ANTES do POST com CAS: se outro executor
        // (ex.: estornar-pagamento ou webhook) mudou `status` ou `tentativas`
        // desde a leitura da fila, 0 linhas voltam e este ciclo adia sem
        // sobrescrever a contagem nem executar o MP em paralelo.
        const { data: marcadaRetry, error: erroTentativa } = await supabase
          .from("order_refunds")
          .update({
            tentativas: tentativasAtuais + 1,
            updated_at: new Date().toISOString(),
          })
          .eq("id", refund.id)
          .in("status", ["em_processamento"])
          .eq("tentativas", tentativasAtuais)
          .select();
        if (erroTentativa) throw erroTentativa;
        if (!Array.isArray(marcadaRetry) || marcadaRetry.length === 0) {
          refundsAdiados++;
          continue;
        }

        const resultadoRetry = await executarEstorno({
          linha: { ...linhaAtual, tentativas: tentativasAtuais + 1 },
          pedido,
          token: mpToken,
          buscar: buscarEstorno,
          consultarOrderDoEstorno: consultarOrderDoCron,
          idsJaReivindicados,
          autorizarAntesDoPost: autorizarPostDoCron,
        });
        const desfechoRetry = await gravarDesfechoDoEstorno(
          supabase,
          String(refund.id),
          resultadoRetry,
          tentativasAtuais + 1,
        );
        // P1 do Codex no #888: ciclo que parou só na consulta antes do
        // reenvio não gasta tentativa (senão a linha trava sem envio nenhum).
        if (cicloSemEnvioPorPrevoo(resultadoRetry)) {
          await desfazerTentativaSemEnvio(supabase, String(refund.id), tentativasAtuais + 1, tentativasAtuais);
        }
        if (desfechoRetry === "concluido") refundsConcluidos++;
        else if (desfechoRetry === "adiado") refundsAdiados++;
        else refundsFalhos++;
      } catch (erro) {
        console.error(
          "reconciliar-pagamentos: falha ao processar devolução",
          refund.id,
          erro,
        );
        refundsFalhos++;
      } finally {
        // Carimba também saídas antecipadas e falhas antes do executor.
        // Só metadado de visita; não altera status, tentativa nem dinheiro.
        // Falha não fatal: o resultado do processamento continua valendo.
        try {
          const { error: erroVisita } = await supabase
            .from("order_refunds")
            .update({ updated_at: new Date().toISOString() })
            .eq("id", refund.id)
            .in("status", ["solicitado", "em_processamento"]);
          if (erroVisita) {
            console.error("reconciliar-pagamentos: falha ao carimbar visita da devolução", refund.id, erroVisita);
          }
        } catch (erro) {
          console.error("reconciliar-pagamentos: falha ao carimbar visita da devolução", refund.id, erro);
        }
      }
    }
  } catch (erro) {
    erroDosEstornos = "Erro ao processar fila de estornos.";
    console.error("reconciliar-pagamentos: varredura de devoluções pendentes falhou", erro);
  }

  // ─── PASSO NOVO (FASE 2, R3 do Lote A): reconsulta das contestações
  // (chargeback) PRESAS — a reserva `sistema` em `em_processamento` que o MP
  // nunca resolveu por notificação. Só GET ao MP; o resultado vai ao banco
  // pelo MESMO caminho do webhook (`registrarContestacao`). TRY PRÓPRIO: uma
  // falha aqui não apaga o resultado dos pagamentos nem dos estornos acima.
  // Sem token (credencial do lojista ilegível) não consulta o MP com a chave
  // errada — a mesma falha FECHADA dos dois passos anteriores.
  const tempoRestanteDaRodada = () =>
    ORCAMENTO_TOTAL_MS - tempoDecorrido() - (deps.tetoDoBatimentoMs ?? TETO_DO_PUSH_MS);

  let contestacoes: ResumoDaReconsulta = { vistas: 0, reconsultadas: 0, emAberto: 0, resolvidasAntes: 0, conservadas: 0, falhas: 0 };
  let erroDasContestacoes: string | undefined;
  if (tokenMp) {
    try {
      contestacoes = await reconsultarContestacoesPresas({
        supabase,
        token: tokenMp,
        vendedorId: deps.vendedorId,
        fetchImpl: deps.fetchImpl,
        avisar: (chave, aviso) =>
          avisarAdminUmaVez({
            supabase,
            enviarPushContado: deps.enviarPushContado ??
              ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos" })),
            chave,
            aviso,
            rotulo: "reconciliar-pagamentos",
          }),
        agora,
        tempoRestante: tempoRestanteDaRodada,
        rotulo: "reconciliar-pagamentos",
      });
    } catch (erro) {
      erroDasContestacoes = "Erro ao reconsultar contestações.";
      console.error("reconciliar-pagamentos: reconsulta de contestações presas falhou", erro);
    }
  }

  // E-mail é efeito auxiliar: fica depois das filas críticas e não altera o
  // batimento delas. Usa só o tempo que sobrou, preservando o teto do batimento.
  const tetoDoEmailMs = deps.tetoDoEmailMs ?? TETO_DO_EMAIL_MS;
  const esperaDosComprovantesMs = Math.min(
    tetoDoEmailMs + FOLGA_PARA_BUSCAR_COMPROVANTES_MS,
    tempoRestanteDaRodada(),
  );
  if (esperaDosComprovantesMs >= tetoDoEmailMs) {
    try {
      const prazoDosComprovantes = performance.now() + esperaDosComprovantesMs;
      const tempoRestanteDosComprovantes = () =>
        Math.min(prazoDosComprovantes - performance.now(), tempoRestanteDaRodada());
      // lote-774: o aviso de atraso pendente vem depois, no MESMO orçamento.
      const terminou = await comTempoLimite(
        reenviarComprovantesPendentes(
          supabase, inicioDoCiclo, tempoRestanteDosComprovantes, tetoDoEmailMs, deps.enviarComprovante,
        ).then((sobrouTempo) =>
          sobrouTempo &&
          reenviarAvisosDeAtrasoPendentes(
            supabase, inicioDoCiclo, tempoRestanteDosComprovantes, tetoDoEmailMs, deps.enviarAvisoAtrasado,
          )
        ),
        esperaDosComprovantesMs,
      );
      if (!terminou) console.warn("reconciliar-pagamentos: prazo dos comprovantes pendentes esgotado");
    } catch {
      console.error("reconciliar-pagamentos: não conseguiu ler a fila de comprovantes pendentes");
    }
  }

  // Reaviso também é auxiliar: só usa a sobra da rodada, sem atrasar as
  // filas existentes nem consumir o tempo reservado para o batimento.
  const esperaDosReavisosMs = Math.min(TETO_DO_PASSO_DE_REAVISO_MS, tempoRestanteDaRodada());
  if (esperaDosReavisosMs >= TETO_DO_PUSH_MS) {
    try {
      const prazoDosReavisos = performance.now() + esperaDosReavisosMs;
      const terminou = await comTempoLimite(
        reavisarPedidosPagos(
          supabase, deps, agora,
          () => Math.min(prazoDosReavisos - performance.now(), tempoRestanteDaRodada()),
        ),
        esperaDosReavisosMs,
      );
      if (!terminou) console.warn("reconciliar-pagamentos: prazo de reaviso de pedidos pagos esgotado");
    } catch {
      console.error("reconciliar-pagamentos: não conseguiu ler a fila de reavisos de pedidos pagos");
    }
  }

  // lote-779: "Pedido novo" que não chegou (pagar na entrega ou na retirada).
  // Mesma sobra da rodada e mesma guarda por item do reaviso acima; try próprio.
  const esperaDosPedidosNovosMs = Math.min(TETO_DO_PASSO_DE_REAVISO_MS, tempoRestanteDaRodada());
  if (esperaDosPedidosNovosMs >= TETO_DO_PUSH_MS) {
    try {
      const prazoDosPedidosNovos = performance.now() + esperaDosPedidosNovosMs;
      const terminou = await comTempoLimite(
        reavisarPedidosNovos(
          supabase, deps, agora,
          () => Math.min(prazoDosPedidosNovos - performance.now(), tempoRestanteDaRodada()),
        ),
        esperaDosPedidosNovosMs,
      );
      if (!terminou) console.warn("reconciliar-pagamentos: prazo de reaviso de pedidos novos esgotado");
    } catch {
      console.error("reconciliar-pagamentos: não conseguiu ler a fila de reavisos de pedidos novos");
    }
  }

  // lote-792: pedido de visitante perto das 72 h (push à lojista) e o cancelado
  // por elas (e-mail à cliente). Toda a regra mora no módulo; nunca lança.
  const esperaDosVisitantesMs = Math.min(TETO_DO_PASSO_DE_REAVISO_MS + TETO_DO_EMAIL_MS, tempoRestanteDaRodada());
  if (esperaDosVisitantesMs >= TETO_DO_PUSH_MS) {
    try {
      const prazoDosVisitantes = performance.now() + esperaDosVisitantesMs;
      const terminou = await comTempoLimite(
        avisarVisitantesQueVencem({
          supabase, agora, deps: deps.avisoDoVisitante,
          tempoRestante: () => Math.min(prazoDosVisitantes - performance.now(), tempoRestanteDaRodada()),
          enviarPushContado: deps.enviarPushContado ??
            ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos", logsSemDetalhes: true })),
          rotulo: "reconciliar-pagamentos",
        }),
        esperaDosVisitantesMs,
      );
      if (!terminou) console.warn("reconciliar-pagamentos: prazo dos avisos de visitante esgotado");
    } catch {
      console.error("reconciliar-pagamentos: falha nos avisos de visitante");
    }
  }

  // 02/12/2026 — VARREDURA DO MP: uma vez por hora (minuto UTC 0 a 9, decidido DENTRO da varredura), só com a chave
  // da LOJISTA, pergunta ao MP as cobranças aprovadas das últimas 72 h e cruza com os pedidos do banco: o que o MP
  // recebeu e o app não conhece vira anotação (`pagamentos_sem_registro`) e aviso à lojista. Roda ANTES da checagem
  // da chave e só com a SOBRA do orçamento (o da varredura MAIS o da checagem: a varredura nunca tira o lugar dela).
  // NUNCA muda a resposta nem a saúde da rodada: try próprio e teto próprio, qualquer erro/prazo só vai ao log, e
  // anomalia achada NÃO marca etapa como falha (o vigia do dono leria "Pix parado"). Não confirma, não cria, não
  // cancela e não devolve pedido: só lê o MP e o banco, anota e avisa.
  const orcamentoDaVarreduraMs = deps.varredura?.orcamentoMs ?? ORCAMENTO_DA_VARREDURA_MS;
  if (
    !deps.varredura?.desligada &&
    tempoRestanteDaRodada() >= orcamentoDaVarreduraMs + ORCAMENTO_DA_CHECAGEM_MS
  ) {
    try {
      const prazoDaVarredura = performance.now() + orcamentoDaVarreduraMs;
      const varrer = deps.varredura?.varrer ?? varrerOMercadoPago;
      const varredura = await comTempoLimite(
        varrer({
          supabase,
          origem: origemDaCredencial,
          token: tokenMp,
          fetchImpl: deps.fetchImpl,
          enviarPushContado: deps.enviarPushContado ??
            ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos", logsSemDetalhes: true })),
          deps: deps.varredura,
          tempoRestante: () => Math.min(prazoDaVarredura - performance.now(), tempoRestanteDaRodada()),
          rotulo: "reconciliar-pagamentos",
        }),
        orcamentoDaVarreduraMs,
      );
      if (varredura === undefined) console.warn("reconciliar-pagamentos: prazo da varredura do Mercado Pago esgotado");
    } catch {
      console.error("reconciliar-pagamentos: varredura do Mercado Pago falhou (não fatal)");
    }
  }

  // 02/12/2026 — CHECAGEM DA CHAVE DO MP: o ÚLTIMO passo antes de gravar a saúde da rodada. Pergunta
  // ao MP (`GET /users/me`) se a chave da lojista ainda vale; só 401/403 duas vezes seguidas vira
  // "recusada" e então (e só então) acrescenta a falha na etapa "pagamentos" abaixo. Só usa a SOBRA do
  // orçamento (perguntas + contador + push) e corre contra um teto próprio. NUNCA muda a contagem de
  // pedidos nem a resposta: try próprio, e qualquer erro/prazo vira "não recusada" (a rodada responde
  // idêntica a sem checagem). Loja sem chave / chave que não decifra / chave da plataforma não são
  // perguntadas (o que a rodada já faz com elas não muda).
  let chaveRecusada = false;
  const orcamentoDaChecagemMs = deps.checagemDaChave?.orcamentoMs ?? ORCAMENTO_DA_CHECAGEM_MS;
  if (!deps.checagemDaChave?.desligada && tempoRestanteDaRodada() >= ORCAMENTO_DA_CHECAGEM_MS) {
    try {
      const checagem = await comTempoLimite(
        conferirAChaveDaLoja({
          supabase,
          origem: origemDaCredencial,
          token: tokenMp,
          fetchImpl: deps.fetchImpl,
          deps: deps.checagemDaChave,
          enviarPushContado: deps.enviarPushContado ??
            ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos", logsSemDetalhes: true })),
          rotulo: "reconciliar-pagamentos",
        }),
        orcamentoDaChecagemMs,
      );
      if (checagem === undefined) console.warn("reconciliar-pagamentos: prazo da checagem da chave esgotado");
      chaveRecusada = checagem?.estado === "recusada";
    } catch {
      console.error("reconciliar-pagamentos: checagem da chave do Mercado Pago falhou (não fatal)");
    }
  }

  // 02/12/2026 — O GMAIL DA LOJA QUEBROU: lê a saúde do envio (só leitura) e, se a última falha é recente
  // e de um motivo que a lojista resolve, manda UM push por dia e por motivo. Roda DEPOIS da checagem da
  // chave (o dinheiro tem a vez e a sobra do orçamento primeiro) e antes do batimento. Auxiliar como os
  // outros avisos: o módulo nunca lança, mas o try/catch daqui garante que nada muda a resposta.
  if (!deps.avisoDoEmailDaLoja?.desligado && tempoRestanteDaRodada() >= ORCAMENTO_DO_AVISO_DO_EMAIL_MS) {
    try {
      await avisarSeOEmailDaLojaQuebrou({
        supabase,
        enviarPushContado: deps.enviarPushContado ??
          ((a) => dispararPushContadoReal({ ...a, rotulo: "reconciliar-pagamentos", logsSemDetalhes: true })),
        deps: deps.avisoDoEmailDaLoja,
        rotulo: "reconciliar-pagamentos",
      });
    } catch {
      console.error("reconciliar-pagamentos: aviso do e-mail da loja falhou (não fatal)");
    }
  }

  // INVARIANTE (não quebrar): confirmados + ignorados + falhas === verificados.
  // Todo `continue` e todo fim de iteração do loop acima incrementa
  // exatamente um dos três — inclusive o status que o MP devolve fora do
  // mapa (ignorados), o 404 nos dois endpoints (falhas), a order 'expirado'
  // que a Tarefa 4 passou a filtrar ANTES da RPC (ignorados, sem chamá-la) e
  // a recusa de cartão cuja vaga foi liberada (ignorados — `cobrancasLiberadas`
  // é só o subconjunto que a RPC de fato soltou, fora da soma).
  // Sem essa invariante o corpo não é auditável sem abrir o log: um
  // candidato "sumiria" do total. `adiadosPorTempo` (EST-EDGE-DIN-2) é o que
  // o laço NEM ABRIU por falta de orçamento: fora de `verificados`, e
  // verificados + adiadosPorTempo === o tamanho da fila entregue pela RPC.
  const { todasConsultasFalharam, ...contagensDePagamento } = pagamentos;

  // 02/12/2026 (PRIMSEM-4) — LOJA SEM CHAVE QUE NÃO VENDE ONLINE não é loja quebrada. Sem isso, toda
  // loja nova (e toda loja que nunca usará o Mercado Pago) marcava "pagamentos", "estornos" e
  // "contestacoes" como falha em TODA rodada, e o vigia do dono lia 3 rodadas assim como "Pix parado"
  // para sempre — alarme falso que esconde o verdadeiro. Só deixa de contar quando TUDO vale: nenhuma
  // chave (cadastrada ou da plataforma: `ambiente_sem_token`, NÃO "chave que não decifra"), a ficha LÊ
  // `pagamento_online = false`, e as filas de pagamentos e de estornos vieram vazias (pedido esperando
  // pagamento, ou dinheiro a devolver, sem chave para resolver = falha de verdade, e segue contando).
  // Qualquer dúvida (ficha ilegível, ausente, não booleana, leitura que lança ou estoura o prazo) mantém
  // o alarme de sempre. Contestação presa (contagem != 0) também mantém. Só LÊ, e só quando falta a chave: loja com chave nunca passa por aqui.
  let faltaDeChaveQueNaoSeAplica = false;
  if (
    erroDeCredencial && origemDaCredencial === "ambiente" && motivoDaCredencial === "ambiente_sem_token" &&
    !erroDaFilaDePagamentos && pagamentos.verificados === 0 && pagamentos.adiadosPorTempo === 0 &&
    refundsVistos === 0 && !erroDosEstornos && estornosAdiadosPorTempo === 0
  ) {
    try {
      const ficha = (await comTempoLimite(
        Promise.resolve(supabase.from("store_config").select("pagamento_online").limit(1).maybeSingle()),
        deps.tetoDoBatimentoMs ?? TETO_DO_PUSH_MS,
      )) as { data?: { pagamento_online?: unknown } | null; error?: unknown } | undefined;
      const vendeSoNaEntrega = !!ficha && !ficha.error && ficha.data?.pagamento_online === false;
      if (vendeSoNaEntrega) {
        // CONTESTAÇÃO (chargeback) PRESA = linha `sistema` em `em_processamento`: a fila de estornos a exclui
        // (`.neq sistema`) e o passo das contestações só roda COM chave — sem esta contagem, chave apagada +
        // pagamento desligado esconderia uma disputa esquecida. Só libera com EXATAMENTE 0 (mais largo que a
        // seleção do passo, de propósito: sem filtro de idade nem de mp_status); erro, prazo ou resposta
        // ilegível mantêm o alarme.
        const presas = (await comTempoLimite(
          Promise.resolve(
            supabase.from("order_refunds").select("id", { count: "exact", head: true })
              .eq("solicitado_por", "sistema").eq("status", "em_processamento"),
          ),
          deps.tetoDoBatimentoMs ?? TETO_DO_PUSH_MS,
        )) as { count?: unknown; error?: unknown } | undefined;
        faltaDeChaveQueNaoSeAplica = !!presas && !presas.error && presas.count === 0;
      }
    } catch {
      console.error("reconciliar-pagamentos: não conseguiu ler pagamento_online da ficha (mantém o alarme de sem chave)");
    }
  }
  const erroDaCredencialQueSeAplica = faltaDeChaveQueNaoSeAplica ? undefined : erroDeCredencial;

  const etapas = {
    pagamentos: resumirEtapa(
      pagamentos.verificados, pagamentos.falhas,
      erroDaFilaDePagamentos ?? erroDaCredencialQueSeAplica ??
        (chaveRecusada ? TEXTO_DA_ETAPA : undefined) ??
        (todasConsultasFalharam ? "Todas as consultas de pagamentos ao Mercado Pago falharam." : undefined),
    ),
    cancelamentos: resumirEtapa(cancelamentos.candidatos, cancelamentos.falhas, erroDosCancelamentos),
    estornos: resumirEtapa(refundsVistos, refundsFalhos, erroDosEstornos ?? erroDaCredencialQueSeAplica),
    contestacoes: resumirEtapa(contestacoes.vistas, contestacoes.falhas, erroDasContestacoes ?? erroDaCredencialQueSeAplica),
  };
  const degradado = Object.values(etapas).some((etapa) => !etapa.ok);
  // Fila ilegível, etapa não executada ou trabalho adiado não é fila vazia.
  const filaVazia = !degradado && Object.values(etapas).every((etapa) => etapa.processados === 0) &&
    pagamentos.adiadosPorTempo === 0 && estornosAdiadosPorTempo === 0;
  // Batimento: a 200 saudável, a 200 degradada e a 500 gravam; as saídas cedo
  // (503 sem segredo, 401) NÃO, de propósito — o batimento envelhece e quem
  // confere de fora vê a reconciliação parada. Não muda status nem corpo.
  await registrarSaudeDaRodada(supabase, etapas, degradado, deps.tetoDoBatimentoMs ?? TETO_DO_PUSH_MS);
  return json(
    {
      ok: !erroDaFilaDePagamentos,
      ...(erroDaFilaDePagamentos ? { error: erroDaFilaDePagamentos } : {}),
      degradado,
      fila_vazia: filaVazia,
      etapas,
      ...contagensDePagamento,
      estornosAdiadosPorTempo,
      estornos: {
        vistos: refundsVistos,
        concluidos: refundsConcluidos,
        adiados: refundsAdiados,
        falhos: refundsFalhos,
      },
      contestacoes,
      cancelamentos,
    },
    erroDaFilaDePagamentos ? 500 : 200,
  );
}

// O guard do runner de teste é COPIADO de webhook-mercadopago/index.ts: sem
// ele, `npm run test:edge` importa este módulo e sobe um servidor HTTP no
// meio da suíte.
const emTeste =
  Deno.mainModule.endsWith("_test.ts") ||
  Deno.mainModule.endsWith("_test.js") ||
  Deno.mainModule.includes("index_test");

if (!emTeste) serve((req) => handler(req));

export { handler };
