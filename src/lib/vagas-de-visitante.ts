import { FUSO_DA_LOJA, dataNoFusoDaLoja } from "@/lib/data-da-loja";
import type { Order } from "@/types";

const HORA_MS = 60 * 60 * 1000;
const JANELA_MS = 72 * HORA_MS;
export const LIMITE_DE_VAGAS_DE_VISITANTE = 10;
// Pedido de CONTA (user_id não nulo) na entrega/retirada que a lojista não
// aceitou: o banco o cancela em 7 dias (migration 1703); o de visitante, em 72 h.
export const DIAS_PARA_VENCER_PEDIDO_DE_CONTA = 7;
// E só o criado a partir daqui: o anterior à regra nunca é cancelado por ela
// (a mesma constante do banco e da edge `aviso-visitante-vence.ts`).
export const INICIO_DA_REGRA_DE_CONTA_ISO = "2026-12-03T18:00:00.000Z";
const JANELA_DA_CONTA_MS = DIAS_PARA_VENCER_PEDIDO_DE_CONTA * 24 * HORA_MS;

type PedidoParaVaga = Pick<
  Order,
  "userId" | "status" | "createdAt" | "gatewayPaymentId"
> & {
  paymentMethod: Order["paymentMethod"] | null;
};

function criadoEmMs(criadoEm: string): number {
  // Não interprete datas sem fuso como hora local do aparelho.
  return /(?:Z|[+-]\d{2}:\d{2})$/i.test(criadoEm)
    ? Date.parse(criadoEm)
    : Number.NaN;
}

function pendenteDeVisitante(pedido: PedidoParaVaga): boolean {
  // O mapper traduz user_id NULL em undefined; payment_method NULL também
  // passa no IS DISTINCT FROM 'online' da migration 20261399997000.
  return (
    pedido.userId == null &&
    pedido.status === "pending" &&
    pedido.paymentMethod !== "online"
  );
}

// Estimativa: o painel atualiza o relógio do aparelho a cada minuto;
// o banco aplica o corte de 72 horas pelo relógio do servidor.
export function contarVagasDeVisitante(
  pedidos: readonly PedidoParaVaga[],
  agora: number,
): number {
  const corte = agora - JANELA_MS;
  return pedidos.filter(
    (pedido) =>
      pendenteDeVisitante(pedido) && criadoEmMs(pedido.createdAt) > corte,
  ).length;
}

export function avisarVagasDeVisitante(vagas: number): boolean {
  return vagas >= 7;
}

export function primeiraPaginaCobreVagasDeVisitante({
  pedidos,
  total,
  inicio,
  agora,
}: {
  pedidos: readonly Pick<Order, "createdAt">[];
  total: number;
  inicio?: string;
  agora: number;
}): boolean {
  const corte = agora - JANELA_MS;
  if (inicio && !(criadoEmMs(inicio) <= corte)) return false;
  // Sem busca, o servidor pagina do mais novo para o mais antigo. Se a
  // página chegou ao corte estrito, as próximas só contêm pedidos fora dele.
  return (
    pedidos.length === total ||
    pedidos.some((pedido) => criadoEmMs(pedido.createdAt) <= corte)
  );
}

const horarioDoPrazo = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO_DA_LOJA,
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});

export function visitantePendentePassouDoPrazo(
  pedido: PedidoParaVaga,
  agora: number,
): boolean {
  if (!pendenteDeVisitante(pedido)) return false;
  const criado = criadoEmMs(pedido.createdAt);
  return (
    Number.isFinite(criado) &&
    Number.isFinite(agora) &&
    criado <= agora - JANELA_MS
  );
}

// Quando o banco passa a poder cancelar o pedido de CONTA não aceito; `null`
// se esta regra nunca o alcança (sem conta, pago pelo app, já aceito, com
// cobrança vinculada, data ilegível ou criado antes do início).
function vencimentoDaContaMs(pedido: PedidoParaVaga): number | null {
  if (
    pedido.userId == null ||
    pedido.status !== "pending" ||
    pedido.paymentMethod === "online" ||
    pedido.gatewayPaymentId != null
  ) {
    return null;
  }
  const criado = criadoEmMs(pedido.createdAt);
  return criado >= Date.parse(INICIO_DA_REGRA_DE_CONTA_ISO)
    ? criado + JANELA_DA_CONTA_MS
    : null;
}

export function contaPendentePassouDoPrazo(
  pedido: PedidoParaVaga,
  agora: number,
): boolean {
  const vencimento = vencimentoDaContaMs(pedido);
  return vencimento !== null && vencimento <= agora;
}

export function prazoParaAceitarConta(
  pedido: PedidoParaVaga & Pick<Order, "paymentStatus">,
): string | null {
  const vencimento = vencimentoDaContaMs(pedido);
  if (vencimento === null || pedido.paymentStatus != null) return null;
  // 7 dias depois cai no mesmo dia da semana da compra: sem a data, o prazo
  // de um pedido feito hoje pareceria ser hoje.
  return formatarPrazo(vencimento, {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  });
}

function formatarPrazo(
  vencimentoMs: number,
  partesDoDia: Intl.DateTimeFormatOptions,
): string {
  const prazo = new Date(vencimentoMs);
  const dia = dataNoFusoDaLoja(prazo, partesDoDia);
  const [hora, minuto] = horarioDoPrazo.format(prazo).split(":");
  return `${dia}, ${hora}h${minuto === "00" ? "" : minuto}`;
}

export function prazoParaAceitarVisitante(
  pedido: PedidoParaVaga & Pick<Order, "paymentStatus">,
): string | null {
  if (!pendenteDeVisitante(pedido)) return null;
  // `expirar_pedidos_vencidos` (20261681000000) só cancela com
  // `payment_status IS NULL`: com o recebimento registrado o pedido não vence,
  // e o cartão não ameaça. A vaga continua contada (`contarVagasDeVisitante`).
  if (pedido.paymentStatus != null) return null;
  const criado = criadoEmMs(pedido.createdAt);
  if (!Number.isFinite(criado)) return null;
  return formatarPrazo(criado + JANELA_MS, { weekday: "long" });
}

export function tempoSegurandoEstoque(
  pedido: PedidoParaVaga & Pick<Order, "items">,
  agora: number,
): string | null {
  if (
    !pendenteDeVisitante(pedido) ||
    !pedido.items?.some((item) => item.quantity > 0)
  ) {
    return null;
  }
  const idade = agora - criadoEmMs(pedido.createdAt);
  if (!Number.isFinite(idade) || idade < 0) return null;
  const horas = Math.floor(idade / HORA_MS);
  // O cartão diz "há {tempo}": "há 0 horas" ao lado de "agora mesmo" parecia
  // defeito; antes da primeira hora completa, "menos de 1 hora".
  if (horas === 0) return "menos de 1 hora";
  if (horas < 24) return horas === 1 ? "1 hora" : `${horas} horas`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "1 dia" : `${dias} dias`;
}
