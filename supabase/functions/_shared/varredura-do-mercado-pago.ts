// @ts-nocheck
// ============================================================================
// Varredura do Mercado Pago — "o que o MP recebeu e o app não conhece" (02/12/2026)
//
// O DEFEITO: quando o banco volta de uma cópia de segurança, a venda paga depois da cópia some. O MP já
// recebeu "ok" do webhook e não reenvia; a conferência de 10 em 10 minutos só olha pedidos que EXISTEM; a
// lojista descobre pela cliente. Esta peça pergunta ao MP, uma vez por hora, as cobranças aprovadas dos
// últimos 3 dias e cruza com os pedidos do banco.
//
// O QUE ELA NUNCA FAZ: confirmar, recriar, cancelar ou devolver pedido, e marcar etapa da rodada como falha.
// Só ANOTA (a tabela `pagamentos_sem_registro`) e AVISA a lojista (uma vez por cobrança). Decisão do #2391 e
// do D18. Nunca chama `confirmar_pagamento`. Nunca loga o corpo de uma order (traz e-mail e CPF do pagador):
// o log leva só o resumo (vistas, completa, anomalias por tipo).
//
// SÓ COM A CHAVE DA LOJISTA (`origem === "lojista"`, como `checagem-da-chave-mp.ts`): com a chave da
// plataforma a busca veria as vendas de OUTRAS lojas e acusaria todas.
//
// A CLASSIFICAÇÃO (`classificarOrder`, função pura) e as 3 mudanças da emenda do crítico de desenho (02/12):
//   * o formato UUID da referência NÃO prova que a venda é desta loja: "sem pedido" só é acusado se o
//     `application_id` da cobrança for igual ao das cobranças que CASARAM com pedidos deste banco na mesma
//     varredura — ou, se nenhuma casou mas há candidatas sem pedido (caso típico após restauração de backup
//     sem venda recente), ao de 1 pedido histórico com `ORD%` já existente no banco confirmado no MP via
//     `consultarOrder`; se ainda não houver prova, nada é acusado nessa rodada (`sem_prova_da_loja`);
//   * aprovada = `processed` E `status_detail` em `accredited|partially_refunded` E `type` "online";
//   * pedido pago conhecido = `paid_at` preenchido OU `payment_status` em pago, pago_apos_expirar, estornado,
//     recebido_na_entrega; pedido `recusado`/`cancelado` sem `paid_at` com a mesma cobrança vira
//     `aprovado_em_pedido_encerrado` (preserva a classificação do webhook sem rebaixar).
//   SUPOSIÇÃO a conferir no canário: "uma conta do Mercado Pago por loja" (a venda de outro canal da mesma
//   conta tem `application_id` diferente; por isso o texto do aviso diz "pode ser de outro canal da mesma conta").
// ============================================================================
import {
  buscarOrdersAprovadasDoPeriodo,
  consultarOrder,
  TETO_DA_BUSCA_POR_PERIODO_MS,
  vagaEmVerificacao,
} from "./mercadopago.ts";
import {
  anotarPagamentoSemRegistro,
  avisarPagamentoSemRegistro,
  TETO_DA_ANOTACAO_MS,
  TETO_DO_AVISO_SEM_REGISTRO_MS,
} from "./pagamento-sem-registro.ts";
import { comTempoLimite } from "./webpush.ts";
import type { Aviso } from "./aviso-ao-lojista.ts";

/** Quanto tempo uma cobrança aprovada precisa ter de "assentada" antes de acusar (o webhook pode estar a caminho). */
export const MINUTOS_PARA_A_ORDER_ASSENTAR = 60;

/** As classes que acusam: viram anotação e aviso. As demais ficam no log (contadas, nunca com corpo). */
export const TIPOS_ACUSADOS_PELA_VARREDURA = [
  "aprovado_sem_pedido",
  "aprovado_sem_cobranca_gravada",
  "aprovado_nao_confirmado",
  "aprovado_em_pedido_encerrado",
] as const;
export type TipoAcusadoPelaVarredura = (typeof TIPOS_ACUSADOS_PELA_VARREDURA)[number];

export type ClasseDaOrder =
  | TipoAcusadoPelaVarredura
  | "ok"
  | "fora_do_app"
  | "nao_aprovada"
  | "em_voo"
  | "outra_cobranca"
  | "recebido_na_entrega"
  | "sem_prova_da_loja";

/** O que a varredura lê do pedido no banco. */
export type PedidoDaVarredura = {
  id: string;
  gateway_payment_id: string | null;
  payment_status: string | null;
  paid_at: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_DE_ORDER_MP = /^ORD[A-Za-z0-9_-]{1,80}$/;
const ESTADOS_DE_PEDIDO_PAGO_CONHECIDO = ["pago", "pago_apos_expirar", "estornado", "recebido_na_entrega"];
const ESTADOS_PAGOS_PARA_HISTORICO = ["pago", "pago_apos_expirar", "estornado"];
const ESTADOS_DE_PEDIDO_ENCERRADO = ["recusado", "cancelado"];
const DETALHES_DE_COBRANCA_APROVADA = ["accredited", "partially_refunded"];

function ehUuid(valor: unknown): valor is string {
  return typeof valor === "string" && UUID.test(valor);
}

function numeroLegivel(valor: unknown): number | null {
  let n: number;
  if (typeof valor === "number") n = valor;
  else if (typeof valor === "string" && valor.trim() !== "") n = Number(valor.trim());
  else return null;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function registro(valor: unknown): Record<string, unknown> | null {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor as Record<string, unknown> : null;
}

/** O valor pago: `total_paid_amount`; se ilegível, `total_amount`; senão `null`. */
export function valorDaOrder(order: unknown): number | null {
  const o = registro(order);
  if (!o) return null;
  return numeroLegivel(o.total_paid_amount) ?? numeroLegivel(o.total_amount);
}

/** O `application_id` da cobrança como texto, ou `null`. */
export function applicationIdDaOrder(order: unknown): string | null {
  const id = registro(registro(order)?.integration_data)?.application_id;
  if (typeof id === "string") return id.trim() === "" ? null : id.trim();
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  return null;
}

/** Pedido que o app JÁ sabe que está pago: `paid_at` preenchido OU um dos 4 estados. */
export function pedidoPagoConhecido(pedido: unknown): boolean {
  const p = registro(pedido);
  if (!p) return false;
  if (typeof p.paid_at === "string" && p.paid_at.trim() !== "") return true;
  return typeof p.payment_status === "string" && ESTADOS_DE_PEDIDO_PAGO_CONHECIDO.includes(p.payment_status);
}

/** Aprovada de verdade: processed + accredited/partially_refunded + online (reembolso total deixa processed/refunded). */
function ehAprovada(o: Record<string, unknown>): boolean {
  return o.status === "processed" && o.type === "online" &&
    typeof o.status_detail === "string" && DETALHES_DE_COBRANCA_APROVADA.includes(o.status_detail);
}

/** Os `application_id` das cobranças aprovadas que CASARAM com pedido deste banco (pedido existe e tem ESSA cobrança). */
export function applicationIdsQueCasaram(
  orders: unknown[],
  pedidosPorId: Map<string, PedidoDaVarredura>,
): Set<string> {
  const ids = new Set<string>();
  for (const bruta of orders ?? []) {
    const o = registro(bruta);
    if (!o || !ehUuid(o.external_reference) || !ehAprovada(o)) continue;
    const pedido = pedidosPorId.get(o.external_reference) ?? pedidosPorId.get(o.external_reference.toLowerCase());
    if (!pedido || typeof o.id !== "string" || pedido.gateway_payment_id !== o.id) continue;
    const app = applicationIdDaOrder(o);
    if (app !== null) ids.add(app);
  }
  return ids;
}

/**
 * Classifica UMA cobrança aprovada do MP contra o pedido do banco. Pura: sem rede, sem banco, sem relógio
 * próprio. `pedido` é `null` quando a leitura (que FUNCIONOU) não achou linha; quem chama nunca a chama
 * quando a leitura do banco falhou.
 */
export function classificarOrder(args: {
  order: unknown;
  pedido: PedidoDaVarredura | null | undefined;
  agoraMs: number;
  applicationIdsDaLoja: ReadonlySet<string>;
}): ClasseDaOrder {
  const o = registro(args.order);
  if (!o || !ehUuid(o.external_reference)) return "fora_do_app";
  if (!ehAprovada(o)) return "nao_aprovada";

  const atualizadaEm = typeof o.last_updated_date === "string" ? Date.parse(o.last_updated_date) : Number.NaN;
  if (!Number.isFinite(atualizadaEm) || args.agoraMs - atualizadaEm < MINUTOS_PARA_A_ORDER_ASSENTAR * 60_000) {
    return "em_voo";
  }

  const pedido = args.pedido ?? null;
  if (pedido === null) {
    if (args.applicationIdsDaLoja.size === 0) return "sem_prova_da_loja";
    const app = applicationIdDaOrder(o);
    return app !== null && args.applicationIdsDaLoja.has(app) ? "aprovado_sem_pedido" : "fora_do_app";
  }

  if (vagaEmVerificacao(pedido.gateway_payment_id)) return "em_voo";

  const pago = pedidoPagoConhecido(pedido);
  const mesmaCobranca = typeof o.id === "string" && pedido.gateway_payment_id === o.id;
  if (mesmaCobranca) {
    if (!pago) {
      return typeof pedido.payment_status === "string" && ESTADOS_DE_PEDIDO_ENCERRADO.includes(pedido.payment_status)
        ? "aprovado_em_pedido_encerrado"
        : "aprovado_nao_confirmado";
    }
    return pedido.payment_status === "recebido_na_entrega" ? "recebido_na_entrega" : "ok";
  }
  return pago ? "outra_cobranca" : "aprovado_sem_cobranca_gravada";
}

// ============================================================================
// A VARREDURA (B5)
//
// QUANDO RODA: dentro da rodada de 10 em 10 minutos, só quando o minuto UTC está entre 0 e 9 (uma vez por
// hora, pelo relógio, sem guardar estado — como as faixas do comprovante). Só com a chave da LOJISTA e só
// com tempo sobrando; qualquer outra coisa não chama NADA (nem MP, nem banco, nem push).
//
// O QUE PERGUNTA: duas janelas por hora, cada uma de poucas chamadas pequenas (emenda do crítico, item 7):
//   * as ÚLTIMAS 3 h por inteiro (onde acontece o dinheiro novo);
//   * UMA fatia de 3 h do resto das 72 h, numa grade FIXA de 3 h, escolhida num ciclo de 23 horas com passo 8
//     (8 * 3 ≡ 1 mod 23). Em 23 rodadas seguidas (e portanto em 24) toda fatia que fica no alcance o tempo todo
//     é varrida, uma mesma célula muda de hora UTC a cada visita (23 é coprimo com 24) e as 8 células de um
//     mesmo dia ficam espalhadas de 3 em 3 horas (nunca presas juntas na madrugada). LIMITE CONHECIDO: o que
//     tem de 49 a 72 h na hora da restauração só é varrido se a hora da fatia cair dentro da vida que lhe resta;
//     a restauração de ontem (o caso comum: cópia diária) está bem dentro do que é garantido.
//
// ESTADO — o que isto assume e garante:
//   * ordem: lê o MP → lê o banco → classifica → anota (todas, baratas) → avisa (uma a uma, com tempo);
//   * se a leitura do banco FALHA, nada é acusado: sem ela não dá para saber quem é "sem pedido";
//   * idempotência: rodar de novo a mesma hora anota de novo ('repetida', a função SQL soma `vezes`) e o aviso
//     já está 'enviado' na reserva (uma vez por cobrança); aviso com entrega zero libera a reserva e a hora
//     seguinte tenta de novo; `exigirReserva: true` nunca repete o push no escuro;
//   * o resultado é um RESUMO de contagens (nunca o corpo da order); `ok` = todas as perguntas ao MP e a
//     leitura do banco deram certo; `completa` = e nada ficou de fora (3 páginas, prazo, falha);
//   * nunca lança; quem chama ainda embrulha em try/catch e prazo.
// ============================================================================

/** O orçamento de tempo que a rodada separa para a varredura inteira (perguntas + banco + anotações + avisos). */
export const ORCAMENTO_DA_VARREDURA_MS = 20_000;
/** A varredura só roda quando o minuto UTC é menor que isto (uma rodada de 10 por hora). */
export const MINUTO_LIMITE_DA_HORA_DA_VARREDURA = 10;
/** Teto de UMA leitura do banco (um bloco de até 100 pedidos). */
export const TETO_DA_LEITURA_DO_BANCO_MS = 4_000;

const HORA_MS = 60 * 60_000;
const CELULA_DA_FATIA_MS = 3 * HORA_MS;
const HORAS_DA_JANELA_RECENTE = 3;
const HORAS_DO_ALCANCE = 72;
const CICLO_DAS_FATIAS = 23;
const PASSO_DAS_FATIAS = 8;
const IDS_POR_LEITURA = 100;

export type JanelaDaVarredura = { rotulo: "recente" | "fatia"; desdeMs: number; ateMs: number };

/** As duas janelas desta hora: as últimas 3 h e UMA fatia (célula de 3 h da grade fixa) do resto das 72 h. */
export function janelasDaVarredura(agoraMs: number): JanelaDaVarredura[] {
  const recente: JanelaDaVarredura = {
    rotulo: "recente",
    desdeMs: agoraMs - HORAS_DA_JANELA_RECENTE * HORA_MS,
    ateMs: agoraMs,
  };
  // As células (índices da grade de 3 h) inteiras ANTES da janela recente e dentro do alcance: sempre 23.
  const maisAntiga = Math.floor((agoraMs - HORAS_DO_ALCANCE * HORA_MS) / CELULA_DA_FATIA_MS);
  // Período 23 (coprimo com 24 h) e passo 8 (8 * 3 ≡ 1 mod 23): cobre as 23 células em 23 rodadas seguidas,
  // desloca a hora UTC a cada visita da mesma célula e espalha as 8 células de um mesmo dia de 3 em 3 horas.
  const hora = Math.floor(agoraMs / HORA_MS);
  const restoHora = ((hora % CICLO_DAS_FATIAS) + CICLO_DAS_FATIAS) % CICLO_DAS_FATIAS;
  const alvo = (restoHora * PASSO_DAS_FATIAS) % CICLO_DAS_FATIAS;
  const celula = maisAntiga + ((((alvo - maisAntiga) % CICLO_DAS_FATIAS) + CICLO_DAS_FATIAS) % CICLO_DAS_FATIAS);
  return [recente, { rotulo: "fatia", desdeMs: celula * CELULA_DA_FATIA_MS, ateMs: (celula + 1) * CELULA_DA_FATIA_MS }];
}

export type DepsDaVarredura = {
  /** Desliga a varredura (teste de uma rodada que não é sobre ela). */
  desligada?: boolean;
  /** Relógio de CALENDÁRIO em ms (o da rodada pode ser relativo). Decide o minuto UTC e as janelas. */
  agora?: () => number;
  tempoLimiteDaChamadaMs?: number;
  tetoDaLeituraMs?: number;
  tetoDaAnotacaoMs?: number;
  tetoDoAvisoMs?: number;
  /** Teto da varredura inteira (o teste o encurta). */
  orcamentoMs?: number;
  /** Dublê da varredura inteira (o teste da rodada injeta). */
  varrer?: typeof varrerOMercadoPago;
};

export type ResumoDaVarredura = {
  rodou: boolean;
  motivo?: "desligada" | "sem_chave_da_lojista" | "fora_da_hora" | "sem_tempo";
  /** Todas as perguntas ao MP e a leitura do banco deram certo. */
  ok: boolean;
  /** `ok` e nada ficou de fora (3 páginas, prazo, falha de página). */
  completa: boolean;
  parouPorFaltaDeTempo: boolean;
  /** Orders aprovadas (processed/online) que o MP listou. */
  vistas: number;
  classes: Record<string, number>;
  anomalias: Record<TipoAcusadoPelaVarredura, number>;
  anotadas: number;
  anotacoesFalharam: number;
  avisosTentados: number;
};

function resumoVazio(motivo?: ResumoDaVarredura["motivo"]): ResumoDaVarredura {
  return {
    rodou: false,
    ...(motivo ? { motivo } : {}),
    ok: false,
    completa: false,
    parouPorFaltaDeTempo: false,
    vistas: 0,
    classes: {},
    anomalias: {
      aprovado_sem_pedido: 0,
      aprovado_sem_cobranca_gravada: 0,
      aprovado_nao_confirmado: 0,
      aprovado_em_pedido_encerrado: 0,
    },
    anotadas: 0,
    anotacoesFalharam: 0,
    avisosTentados: 0,
  };
}

type Supabase = any;

type ResultadoDaProvaHistorica = {
  ok: boolean;
  applicationId: string | null;
  parouPorFaltaDeTempo: boolean;
};

/**
 * Fallback condicional para provar o `application_id` da loja quando nenhuma order das duas janelas casou com
 * o banco (ex.: restauração de backup diário sem venda recente) mas há ao menos uma candidata sem pedido.
 * Busca 1 pedido recente com `ORD%` já gravado neste banco (preferencialmente pago; se não houver, qualquer
 * `ORD%`) e faz 1 consulta ao MP (`consultarOrder`, `corpoNoLog: false`, `redirect: "manual"`), exigindo que
 * o `id` e o `external_reference` devolvidos batam com o pedido lido do banco. Fail-closed: nunca lança.
 */
async function provarApplicationIdPeloHistorico(args: {
  supabase: Supabase;
  token: string;
  fetchImpl?: typeof fetch;
  limiteDaChamadaMs: number;
  tetoDaLeituraMs: number;
  restante: () => number;
  rotulo: string;
}): Promise<ResultadoDaProvaHistorica> {
  const lerUmPedidoHistorico = async (
    apenasPagos: boolean,
  ): Promise<{ ok: boolean; linha: { id: string; gateway_payment_id: string } | null; parouPorFaltaDeTempo: boolean }> => {
    if (args.restante() < args.tetoDaLeituraMs) {
      console.warn(`${args.rotulo}: varredura sem tempo para ler histórico de pedidos — sem prova nesta rodada`);
      return { ok: true, linha: null, parouPorFaltaDeTempo: true };
    }
    try {
      let consulta = args.supabase
        .from("marketplace_orders")
        .select("id, gateway_payment_id, payment_status, paid_at");
      if (apenasPagos) consulta = consulta.in("payment_status", ESTADOS_PAGOS_PARA_HISTORICO);
      const resposta = await comTempoLimite(
        Promise.resolve(
          consulta
            .like("gateway_payment_id", "ORD%")
            .order("created_at", { ascending: false })
            .limit(1),
        ),
        args.tetoDaLeituraMs,
      );
      if (resposta === undefined || resposta.error || !Array.isArray(resposta.data)) {
        throw new Error("leitura histórica sem resposta");
      }
      const candidato = registro(resposta.data[0]);
      if (
        candidato &&
        ehUuid(candidato.id) &&
        typeof candidato.gateway_payment_id === "string" &&
        ID_DE_ORDER_MP.test(candidato.gateway_payment_id)
      ) {
        return {
          ok: true,
          linha: { id: candidato.id, gateway_payment_id: candidato.gateway_payment_id },
          parouPorFaltaDeTempo: false,
        };
      }
      return { ok: true, linha: null, parouPorFaltaDeTempo: false };
    } catch {
      console.error(`${args.rotulo}: varredura não conseguiu ler histórico de pedidos — sem prova nesta rodada`);
      return { ok: false, linha: null, parouPorFaltaDeTempo: false };
    }
  };

  let busca = await lerUmPedidoHistorico(true);
  if (!busca.ok || busca.parouPorFaltaDeTempo) {
    return { ok: busca.ok, applicationId: null, parouPorFaltaDeTempo: busca.parouPorFaltaDeTempo };
  }
  if (!busca.linha) {
    busca = await lerUmPedidoHistorico(false);
    if (!busca.ok || busca.parouPorFaltaDeTempo) {
      return { ok: busca.ok, applicationId: null, parouPorFaltaDeTempo: busca.parouPorFaltaDeTempo };
    }
  }
  if (!busca.linha) return { ok: true, applicationId: null, parouPorFaltaDeTempo: false };

  if (args.restante() < args.limiteDaChamadaMs) {
    console.warn(`${args.rotulo}: varredura sem tempo para consultar pedido histórico no MP — sem prova nesta rodada`);
    return { ok: true, applicationId: null, parouPorFaltaDeTempo: true };
  }

  try {
    const consulta = await comTempoLimite(
      consultarOrder({
        token: args.token,
        orderId: busca.linha.gateway_payment_id,
        fetchImpl: args.fetchImpl,
        tempoLimiteMs: args.limiteDaChamadaMs,
        corpoNoLog: false,
        redirect: "manual",
      }),
      args.limiteDaChamadaMs + 100,
    );
    if (consulta === undefined) {
      return { ok: false, applicationId: null, parouPorFaltaDeTempo: true };
    }
    if (!consulta.ok) {
      return { ok: false, applicationId: null, parouPorFaltaDeTempo: false };
    }
    const ord = registro(consulta.order);
    if (
      !ord ||
      ord.id !== busca.linha.gateway_payment_id ||
      !ehUuid(ord.external_reference) ||
      ord.external_reference.toLowerCase() !== busca.linha.id.toLowerCase()
    ) {
      return { ok: true, applicationId: null, parouPorFaltaDeTempo: false };
    }
    return { ok: true, applicationId: applicationIdDaOrder(ord), parouPorFaltaDeTempo: false };
  } catch {
    return { ok: false, applicationId: null, parouPorFaltaDeTempo: false };
  }
}

/**
 * A varredura. Ver o cabeçalho desta seção. `origem`/`token` vêm de `resolverCredenciaisMp`: só `"lojista"`
 * pergunta. `tempoRestante` (opcional) é o que a rodada ainda tem; a varredura também corre contra o próprio
 * orçamento. Nunca lança.
 */
export async function varrerOMercadoPago(args: {
  supabase: Supabase;
  origem: string | null | undefined;
  token: string | null | undefined;
  fetchImpl?: typeof fetch;
  enviarPushContado: (a: { supabase: Supabase; aviso: Aviso }) => Promise<number>;
  deps?: DepsDaVarredura;
  tempoRestante?: () => number;
  rotulo?: string;
}): Promise<ResumoDaVarredura> {
  const deps = args.deps ?? {};
  const rotulo = args.rotulo ?? "varredura-do-mp";
  if (deps.desligada) return resumoVazio("desligada");
  if (args.origem !== "lojista" || !args.token) return resumoVazio("sem_chave_da_lojista");
  const agoraMs = (deps.agora ?? Date.now)();
  if (new Date(agoraMs).getUTCMinutes() >= MINUTO_LIMITE_DA_HORA_DA_VARREDURA) return resumoVazio("fora_da_hora");

  const limiteDaChamadaMs = deps.tempoLimiteDaChamadaMs ?? TETO_DA_BUSCA_POR_PERIODO_MS;
  const tetoDaLeituraMs = deps.tetoDaLeituraMs ?? TETO_DA_LEITURA_DO_BANCO_MS;
  const tetoDaAnotacaoMs = deps.tetoDaAnotacaoMs ?? TETO_DA_ANOTACAO_MS;
  const tetoDoAvisoMs = deps.tetoDoAvisoMs ?? TETO_DO_AVISO_SEM_REGISTRO_MS;
  const fimDoOrcamento = performance.now() + (deps.orcamentoMs ?? ORCAMENTO_DA_VARREDURA_MS);
  const restante = () =>
    Math.min(args.tempoRestante ? args.tempoRestante() : Infinity, fimDoOrcamento - performance.now());

  if (restante() < limiteDaChamadaMs) {
    console.warn(`${rotulo}: varredura pulada por falta de tempo na rodada`);
    return resumoVazio("sem_tempo");
  }

  const resumo = resumoVazio();
  resumo.rodou = true;
  try {
    // 1. Pergunta ao MP, janela por janela (sem corpo no log: a busca só loga status e contagens).
    let todasAsPerguntasDeramCerto = true;
    let nadaFicouDeFora = true;
    const orders: Record<string, unknown>[] = [];
    const jaVistas = new Set<string>();
    for (const janela of janelasDaVarredura(agoraMs)) {
      const r = await buscarOrdersAprovadasDoPeriodo({
        token: args.token,
        desdeMs: janela.desdeMs,
        ateMs: janela.ateMs,
        fetchImpl: args.fetchImpl,
        tempoLimiteMs: limiteDaChamadaMs,
        tempoRestante: restante,
      }).catch(() => ({ ok: false as const }));
      if (!r.ok) {
        todasAsPerguntasDeramCerto = false;
        nadaFicouDeFora = false;
        continue;
      }
      if (!r.completa) nadaFicouDeFora = false;
      if (r.parouPorFaltaDeTempo) resumo.parouPorFaltaDeTempo = true;
      for (const o of r.orders) {
        const id = typeof o.id === "string" ? o.id : null;
        if (id !== null) {
          if (jaVistas.has(id)) continue;
          jaVistas.add(id);
        }
        orders.push(o);
      }
    }
    resumo.vistas = orders.length;

    // 2. Lê o banco (só os pedidos citados), em blocos de 100. Falhou, nada é acusado.
    const referencias = [
      ...new Set(
        orders
          .map((o) => o.external_reference)
          .filter((r): r is string => ehUuid(r))
          .map((r) => r.toLowerCase()),
      ),
    ];
    const pedidos = new Map<string, PedidoDaVarredura>();
    let leituraDeuCerto = true;
    for (let i = 0; i < referencias.length && leituraDeuCerto; i += IDS_POR_LEITURA) {
      if (restante() < tetoDaLeituraMs) {
        leituraDeuCerto = false;
        resumo.parouPorFaltaDeTempo = true;
        console.warn(`${rotulo}: varredura sem tempo para ler o banco — nada é acusado nesta rodada`);
        break;
      }
      try {
        const resposta = await comTempoLimite(
          Promise.resolve(
            args.supabase
              .from("marketplace_orders")
              .select("id, gateway_payment_id, payment_status, paid_at")
              .in("id", referencias.slice(i, i + IDS_POR_LEITURA)),
          ),
          tetoDaLeituraMs,
        );
        if (resposta === undefined || resposta.error || !Array.isArray(resposta.data)) {
          throw new Error("leitura sem resposta");
        }
        for (const linha of resposta.data) {
          if (linha && typeof linha.id === "string") pedidos.set(linha.id.toLowerCase(), linha);
        }
      } catch {
        leituraDeuCerto = false;
        console.error(`${rotulo}: varredura não conseguiu ler os pedidos — nada é acusado nesta rodada`);
      }
    }

    resumo.ok = todasAsPerguntasDeramCerto && leituraDeuCerto;
    resumo.completa = resumo.ok && nadaFicouDeFora && !resumo.parouPorFaltaDeTempo;
    if (!leituraDeuCerto) return resumoFinal(resumo, rotulo);

    // 3. Classifica. Se nenhuma cobrança casou nas 2 janelas mas há candidata sem pedido, busca 1 pedido
    // histórico `ORD%` já existente no banco e o confirma no MP para provar o `application_id` da loja.
    const aplicacoesDaLoja = applicationIdsQueCasaram(orders, pedidos);
    const precisaProvaHistorica = aplicacoesDaLoja.size === 0 && orders.some((o) => {
      const referencia = typeof o.external_reference === "string" ? o.external_reference : "";
      const pedido = ehUuid(referencia) ? pedidos.get(referencia.toLowerCase()) ?? null : null;
      return applicationIdDaOrder(o) !== null &&
        classificarOrder({ order: o, pedido, agoraMs, applicationIdsDaLoja: aplicacoesDaLoja }) === "sem_prova_da_loja";
    });
    if (precisaProvaHistorica) {
      const prova = await provarApplicationIdPeloHistorico({
        supabase: args.supabase,
        token: args.token,
        fetchImpl: args.fetchImpl,
        limiteDaChamadaMs,
        tetoDaLeituraMs,
        restante,
        rotulo,
      });
      if (prova.parouPorFaltaDeTempo) {
        resumo.parouPorFaltaDeTempo = true;
        resumo.completa = false;
      }
      if (!prova.ok) {
        resumo.ok = false;
        resumo.completa = false;
      }
      if (prova.applicationId !== null) aplicacoesDaLoja.add(prova.applicationId);
    }
    const acusadas: Array<{ tipo: TipoAcusadoPelaVarredura; order: Record<string, unknown>; pedidoId: string }> = [];
    const contagemPorClasse = new Map<string, number>();
    for (const o of orders) {
      const referencia = typeof o.external_reference === "string" ? o.external_reference : "";
      const classe = classificarOrder({
        order: o,
        pedido: ehUuid(referencia) ? pedidos.get(referencia.toLowerCase()) ?? null : null,
        agoraMs,
        applicationIdsDaLoja: aplicacoesDaLoja,
      });
      contagemPorClasse.set(classe, (contagemPorClasse.get(classe) ?? 0) + 1);
      resumo.classes = Object.fromEntries(contagemPorClasse);
      if ((TIPOS_ACUSADOS_PELA_VARREDURA as readonly string[]).includes(classe)) {
        resumo.anomalias[classe as TipoAcusadoPelaVarredura]++;
        acusadas.push({ tipo: classe as TipoAcusadoPelaVarredura, order: o, pedidoId: referencia });
      }
    }

    // 4. Anota (todas: é barato e é o registro que fica) e depois avisa (uma a uma, com tempo).
    for (const a of acusadas) {
      if (restante() < tetoDaAnotacaoMs) {
        resumo.parouPorFaltaDeTempo = true;
        break;
      }
      const resultado = await anotarPagamentoSemRegistro({
        supabase: args.supabase,
        tipo: a.tipo,
        pedidoId: a.pedidoId,
        mpId: a.order.id,
        valor: valorDaOrder(a.order),
        origem: "varredura",
        rotulo,
        tetoMs: tetoDaAnotacaoMs,
      });
      if (resultado === "falhou") resumo.anotacoesFalharam++;
      else resumo.anotadas++;
    }
    for (const a of acusadas) {
      if (restante() < tetoDoAvisoMs) {
        resumo.parouPorFaltaDeTempo = true;
        break;
      }
      resumo.avisosTentados++;
      await avisarPagamentoSemRegistro({
        supabase: args.supabase,
        enviarPushContado: args.enviarPushContado,
        tipo: a.tipo,
        pedidoId: a.pedidoId,
        mpId: a.order.id,
        valor: valorDaOrder(a.order),
        // A varredura periódica não repete o push no escuro se a reserva falhar.
        exigirReserva: true,
        rotulo,
        tetoMs: tetoDoAvisoMs,
      });
    }
    if (resumo.parouPorFaltaDeTempo) {
      resumo.completa = false;
      console.warn(`${rotulo}: varredura parou por falta de tempo — o resto fica para a hora seguinte`);
    }
  } catch {
    resumo.ok = false;
    resumo.completa = false;
    console.error(`${rotulo}: varredura falhou (não fatal)`);
  }
  return resumoFinal(resumo, rotulo);
}

/** Loga SÓ o resumo (contagens): nunca o corpo da order, e-mail, CPF, token nem número de pedido. */
function resumoFinal(resumo: ResumoDaVarredura, rotulo: string): ResumoDaVarredura {
  console.log(`${rotulo}: resumo`, {
    ok: resumo.ok,
    completa: resumo.completa,
    vistas: resumo.vistas,
    classes: resumo.classes,
    anomalias: resumo.anomalias,
    anotadas: resumo.anotadas,
    anotacoesFalharam: resumo.anotacoesFalharam,
    avisosTentados: resumo.avisosTentados,
    parouPorFaltaDeTempo: resumo.parouPorFaltaDeTempo,
  });
  return resumo;
}
