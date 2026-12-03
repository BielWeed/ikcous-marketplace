// @ts-nocheck
// ============================================================================
// Dinheiro que o Mercado Pago recebeu e o app não conhece — a ANOTAÇÃO e o AVISO (02/12/2026)
//
// O DEFEITO: quando o banco volta de uma cópia de segurança, a venda paga depois da cópia some; o MP
// já recebeu "ok" e não avisa de novo. Em outros casos o pedido existe, mas sem a cobrança gravada, ou
// o pedido não foi confirmado, e o dinheiro fica no MP. Hoje isso só vai para o LOG. Esta peça dá a
// esses casos um REGISTRO que fica (a tabela `pagamentos_sem_registro`, pela função SQL
// `anotar_pagamento_sem_registro`) e um AVISO à lojista, uma vez por cobrança.
//
// O QUE ESTA PEÇA NUNCA FAZ: confirmar, criar, cancelar ou devolver pedido. Só anota e avisa
// (decisão do #2391 e do D18). Nunca loga o corpo de uma order (traz e-mail e CPF do pagador): o log
// leva, no máximo, o CÓDIGO do erro.
//
// ESTADO — o que isto assume e garante:
//   * a função SQL pode AINDA NÃO EXISTIR no banco (a migration é de outra fase e outra publicação):
//     `PGRST202` e qualquer outro erro viram 'falhou' e o log leva só o código. Ordem errada de
//     publicação (função nova antes do banco) não derruba nada, e o AVISO sai do mesmo jeito;
//   * idempotência: a linha da tabela tem como chave `mp_id` (o tipo se ATUALIZA); anotar a mesma
//     cobrança duas vezes devolve 'repetida' e soma `vezes`. O que garante isso é a função SQL;
//   * o AVISO é uma vez por cobrança pela reserva que já existe (`reservar_aviso_ao_lojista`):
//     entrega zero libera a reserva e a próxima tentativa tenta de novo;
//   * NUNCA lança: tudo que falha (banco, exceção, prazo, push) devolve 'falhou' ou só vai ao log.
//
// A CHAVE DO AVISO (decisão do crítico de desenho, emenda de 02/12):
//   * 'aprovado_sem_pedido' mantém a chave do #2391: `pagamento_sem_pedido:<pedido>:<cobrança>`;
//   * os demais tipos usam UMA chave por cobrança, `pagamento_sem_registro:<cobrança>`, igual no
//     webhook e na varredura — assim os dois nunca avisam em dobro a mesma cobrança, mesmo quando a
//     classificam em tipos diferentes.
//   * ressalva herdada do #2391: a mesma cobrança notificada pelas rotas `payment` e `order` do
//     webhook chega com identificadores diferentes e pode gerar até 2 avisos.
//
// O TEXTO nunca promete ação ("vamos devolver", "tentando novamente", "resolvido") e nunca manda
// devolver: a conta do MP pode ter outro canal de venda. Só o valor, o número do pedido e
// "confira no painel do Mercado Pago".
// ============================================================================
import { avisarAdminUmaVez, type Aviso } from "./aviso-ao-lojista.ts";
import { formatarBRL, numeroDoPedido } from "./pedido.ts";
import { comTempoLimite } from "./webpush.ts";

/** Os 5 tipos aceitos pela tabela (CHECK da migration). */
export const TIPOS_SEM_REGISTRO = [
  "aprovado_sem_pedido",
  "aprovado_sem_cobranca_gravada",
  "aprovado_nao_confirmado",
  "aprovado_em_pedido_encerrado",
  "estorno_sem_registro",
] as const;
export type TipoSemRegistro = (typeof TIPOS_SEM_REGISTRO)[number];

/** As 3 origens aceitas pela tabela. */
export const ORIGENS_SEM_REGISTRO = ["webhook", "varredura", "reconciliacao"] as const;
export type OrigemSemRegistro = (typeof ORIGENS_SEM_REGISTRO)[number];

export type ResultadoDaAnotacao = "nova" | "repetida" | "falhou";

/** Teto de UMA anotação (é uma escrita simples no banco do próprio app). */
export const TETO_DA_ANOTACAO_MS = 3_000;
/** Teto do push do aviso (o mesmo dos outros avisos da rodada). */
export const TETO_DO_AVISO_SEM_REGISTRO_MS = 5_000;

/** Maior valor que cabe em `numeric(12,2)`. */
const VALOR_MAXIMO = 9_999_999_999.99;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Supabase = any;

function ehUuid(valor: unknown): valor is string {
  return typeof valor === "string" && UUID.test(valor);
}

/** O identificador da cobrança como texto (é a chave da linha), ou `null` se não há identificador usável. */
function idDaCobranca(valor: unknown): string | null {
  if (typeof valor === "string") {
    const limpo = valor.trim();
    return limpo === "" ? null : limpo;
  }
  if (typeof valor === "number" && Number.isSafeInteger(valor) && valor > 0) return String(valor);
  return null;
}

/** O valor como número legível (>= 0 e dentro de `numeric(12,2)`), ou `null`. */
function valorLegivel(valor: unknown): number | null {
  let n: number;
  if (typeof valor === "number") n = valor;
  else if (typeof valor === "string" && valor.trim() !== "") n = Number(valor.trim());
  else return null;
  if (!Number.isFinite(n) || n < 0 || n > VALOR_MAXIMO) return null;
  return n;
}

/** O código do erro só se tiver cara de código (SQLSTATE / PGRSTnnn): texto livre nunca vai ao log. */
function codigoDoErro(erro: unknown): string {
  const e = erro as { code?: unknown } | null;
  return typeof e?.code === "string" && /^[A-Za-z0-9_]{1,16}$/.test(e.code) ? e.code : "sem_codigo";
}

function nomeDoErro(erro: unknown): string {
  const e = erro as { name?: unknown } | null;
  return typeof e?.name === "string" && /^[A-Za-z0-9_]{1,32}$/.test(e.name) ? e.name : "erro_sem_nome";
}

/**
 * Anota o dinheiro sem registro. Devolve 'nova' ou 'repetida' (o que a função SQL disse) ou 'falhou'.
 * NUNCA lança.
 *
 * `valor` vai ao banco como TEXTO ("50.00"), nunca como decimal de JS (0.1 + 0.2 não é 0.3); ilegível,
 * negativo ou grande demais vai como `null`. `pedidoId` que não é UUID vai como `null` (a coluna é uuid
 * e não tem chave estrangeira de propósito: o pedido pode não existir, que é justamente o caso).
 */
export async function anotarPagamentoSemRegistro(args: {
  supabase: Supabase;
  tipo: TipoSemRegistro;
  pedidoId?: unknown;
  mpId: unknown;
  valor?: unknown;
  origem: OrigemSemRegistro;
  rotulo?: string;
  tetoMs?: number;
}): Promise<ResultadoDaAnotacao> {
  const rotulo = args.rotulo ?? "pagamento-sem-registro";
  try {
    const mpId = idDaCobranca(args.mpId);
    if (mpId === null) {
      console.error(`${rotulo}: anotação sem identificador da cobrança — não anotada`);
      return "falhou";
    }
    if (!TIPOS_SEM_REGISTRO.includes(args.tipo) || !ORIGENS_SEM_REGISTRO.includes(args.origem)) {
      console.error(`${rotulo}: anotação com tipo ou origem fora da lista — não anotada`);
      return "falhou";
    }
    if (typeof args.supabase?.rpc !== "function") {
      console.error(`${rotulo}: anotação sem banco — não anotada`);
      return "falhou";
    }
    const valor = valorLegivel(args.valor);
    const resposta = await comTempoLimite(
      Promise.resolve(
        args.supabase.rpc("anotar_pagamento_sem_registro", {
          p_tipo: args.tipo,
          p_pedido_id: ehUuid(args.pedidoId) ? args.pedidoId : null,
          p_mp_id: mpId,
          p_valor: valor === null ? null : valor.toFixed(2),
          p_origem: args.origem,
        }),
      ),
      args.tetoMs ?? TETO_DA_ANOTACAO_MS,
    );
    if (resposta === undefined) {
      console.error(`${rotulo}: anotação não voltou no prazo — não confirmada`);
      return "falhou";
    }
    if (resposta.error) {
      const codigo = codigoDoErro(resposta.error);
      if (codigo === "PGRST202") {
        console.error(
          `${rotulo}: anotar_pagamento_sem_registro ainda não existe no banco (PGRST202) — migration por aplicar; segue sem anotar`,
        );
      } else {
        console.error(`${rotulo}: anotar_pagamento_sem_registro falhou (código ${codigo})`);
      }
      return "falhou";
    }
    if (resposta.data === "nova" || resposta.data === "repetida") return resposta.data;
    console.error(`${rotulo}: anotar_pagamento_sem_registro devolveu algo que não diz se gravou — não confirmada`);
    return "falhou";
  } catch (erro) {
    console.error(`${rotulo}: anotar_pagamento_sem_registro lançou (${nomeDoErro(erro)}) — não confirmada`);
    return "falhou";
  }
}

/** A chave do aviso (ver o cabeçalho). `null` se a cobrança não tem identificador. */
export function chaveDoAvisoSemRegistro(args: {
  tipo: TipoSemRegistro;
  pedidoId?: unknown;
  mpId: unknown;
}): string | null {
  const mpId = idDaCobranca(args.mpId);
  if (mpId === null) return null;
  if (args.tipo === "aprovado_sem_pedido") return `pagamento_sem_pedido:${String(args.pedidoId ?? "")}:${mpId}`;
  return `pagamento_sem_registro:${mpId}`;
}

/** O texto e o link do aviso. Só valor, número do pedido e "confira no painel do Mercado Pago". */
export function montarAvisoSemRegistro(args: { tipo: TipoSemRegistro; pedidoId?: unknown; valor?: unknown }): Aviso {
  const numeroValor = valorLegivel(args.valor);
  const valor = numeroValor !== null && numeroValor > 0 ? formatarBRL(numeroValor) : null;
  const pedido = ehUuid(args.pedidoId) ? args.pedidoId : null;
  const numero = pedido ? numeroDoPedido(pedido) : null;
  const prefixo = numero ? `${numero} · ` : "";
  const url = pedido && args.tipo !== "aprovado_sem_pedido"
    ? `/admin-orders?id=${encodeURIComponent(pedido)}`
    : "/admin-orders";
  const pago = valor ? `${valor} pago` : "Pagamento aprovado";

  switch (args.tipo) {
    case "aprovado_sem_pedido":
      return {
        title: "Pagamento aprovado sem pedido",
        body: `${valor ? `${valor} pago` : "Pagamento aprovado"} no Mercado Pago, sem pedido no app${numero ? ` (${numero})` : ""}. Confira no painel do Mercado Pago; pode ser de outro canal da mesma conta.`,
        url,
      };
    case "aprovado_sem_cobranca_gravada":
      return {
        title: "Pagamento precisa de conferência",
        body: `${prefixo}${pago} no Mercado Pago, mas o pedido não tem essa cobrança registrada. Confira no painel do Mercado Pago.`,
        url,
      };
    case "aprovado_nao_confirmado":
      return {
        title: "Pagamento precisa de conferência",
        body: `${prefixo}${pago} no Mercado Pago, mas o pedido não aparece como pago no app. Confira no painel do Mercado Pago.`,
        url,
      };
    case "aprovado_em_pedido_encerrado":
      return {
        title: "Pagamento precisa de conferência",
        body: `${prefixo}${pago} no Mercado Pago, mas o pedido já estava encerrado no app. Confira no painel do Mercado Pago.`,
        url,
      };
    case "estorno_sem_registro":
      return {
        title: "Devolução do Mercado Pago para conferir",
        body: `${prefixo}o Mercado Pago registrou uma devolução que o app não conhece; confira no painel do Mercado Pago`,
        url,
      };
  }
  // Tipo fora da lista (erro de quem chama): texto neutro, nunca uma promessa.
  return { title: "Pagamento precisa de conferência", body: `${prefixo}Confira no painel do Mercado Pago.`, url };
}

/**
 * Avisa a lojista UMA vez por cobrança (a reserva é quem garante). Nunca lança.
 * `exigirReserva: true` (a varredura) não repete o push no escuro se a reserva falhar.
 */
export async function avisarPagamentoSemRegistro(args: {
  supabase: Supabase;
  enviarPushContado: (a: { supabase: Supabase; aviso: Aviso }) => Promise<number>;
  tipo: TipoSemRegistro;
  pedidoId?: unknown;
  mpId: unknown;
  valor?: unknown;
  exigirReserva?: boolean;
  rotulo?: string;
  tetoMs?: number;
}): Promise<void> {
  const rotulo = args.rotulo ?? "pagamento-sem-registro";
  try {
    const chave = chaveDoAvisoSemRegistro(args);
    if (chave === null) {
      console.error(`${rotulo}: aviso sem identificador da cobrança — não enviado`);
      return;
    }
    await comTempoLimite(
      avisarAdminUmaVez({
        supabase: args.supabase,
        enviarPushContado: args.enviarPushContado,
        chave,
        aviso: montarAvisoSemRegistro(args),
        exigirReserva: args.exigirReserva,
        rotulo,
      }),
      args.tetoMs ?? TETO_DO_AVISO_SEM_REGISTRO_MS,
    );
  } catch (erro) {
    console.error(`${rotulo}: aviso de pagamento sem registro falhou (${nomeDoErro(erro)}) — não fatal`);
  }
}

/**
 * O que o desfecho de `confirmar_pagamento` diz, em tipo de anotação (ou `null`: não é dinheiro sem
 * registro). Fonte ÚNICA para a conferência (B7) e o webhook (B9, B10):
 *   * aprovado + 'inexistente' → o pedido não existe; aprovado + 'divergente' → o pedido não tem essa cobrança;
 *   * estornado + qualquer dos dois → devolução que o app não conhece;
 *   * 'pago' que a RPC IGNOROU → o pedido já estava encerrado (só 'pago': é o caso que a RPC documenta).
 */
export function tipoDoDesfechoSemRegistro(args: {
  statusMapeado: unknown;
  resultado: unknown;
}): TipoSemRegistro | null {
  const { statusMapeado, resultado } = args;
  const aprovado = statusMapeado === "pago" || statusMapeado === "pago_apos_expirar";
  if (resultado === "inexistente" || resultado === "divergente") {
    if (aprovado) return resultado === "inexistente" ? "aprovado_sem_pedido" : "aprovado_sem_cobranca_gravada";
    if (statusMapeado === "estornado") return "estorno_sem_registro";
    return null;
  }
  if (resultado === "ignorado" && statusMapeado === "pago") return "aprovado_em_pedido_encerrado";
  return null;
}
