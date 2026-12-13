// "Registrar devolução" na ficha do pedido: quando o botão aparece. É só
// ESPELHO — quem decide é o banco (inclusive o prazo da loja, que não se copia
// aqui). Vale para o pedido entregue e pago na mão (balcão incluído, com ou sem
// conta). O que passou pelo Mercado Pago fica de fora.

import { fraseEscritaPelaCasa } from "@/lib/frase-escrita-pela-casa";
import type { Order, PaymentStatus } from "@/types";

/** `gatewayPaymentId` é opcional no `Order` (cache antigo): a chave é
 * obrigatória para quem chama ter de informá-la, e não passar o pedido achando
 * que a trava foi conferida. */
type PedidoDaDevolucaoNaLoja = Pick<
  Order,
  "status" | "paymentStatus" | "paymentMethod"
> & { gatewayPaymentId: string | null | undefined };

const PAGAMENTOS_RECEBIDOS: readonly PaymentStatus[] = [
  "pago",
  "pago_apos_expirar",
  "recebido_na_entrega",
];

export function podeRegistrarDevolucaoNaLoja(
  pedido: PedidoDaDevolucaoNaLoja,
): boolean {
  if (pedido.status !== "delivered") return false;
  if (!pedido.paymentStatus) return false;
  if (!PAGAMENTOS_RECEBIDOS.includes(pedido.paymentStatus)) return false;
  return pedido.paymentMethod !== "online" && !pedido.gatewayPaymentId;
}

export const FRASE_REGISTRO_NAO_LIBERADO =
  "Esta função ainda não está liberada neste servidor. Avise quem cuida do app.";
const FRASE_REGISTRO_SEM_CONFIRMACAO =
  "Não consegui confirmar com o servidor. Confira as devoluções deste pedido antes de tentar de novo.";

function lerErro(erro: unknown): { codigo: string; mensagem: string } {
  const { code, message } = (erro ?? {}) as {
    code?: unknown;
    message?: unknown;
  };
  return {
    codigo: typeof code === "string" ? code : "",
    mensagem: typeof message === "string" ? message.trim() : "",
  };
}

/** Sem resposta do banco (rede, prazo estourado, resposta torta) ou conexão
 * caindo: a falha NÃO prova que nada foi gravado. */
export function registroPodeTerAcontecido(erro: unknown): boolean {
  const { codigo } = lerErro(erro);
  return (
    codigo === "" ||
    codigo === "57014" ||
    codigo.startsWith("08") ||
    codigo.startsWith("57P")
  );
}

/** A falha de `admin_devolucao_registrar_na_loja` em português de leigo. Texto
 * do banco só passa quando a casa o escreveu (`fraseEscritaPelaCasa`). */
export function mensagemDaFalhaDoRegistroNaLoja(erro: unknown): string {
  const { codigo, mensagem } = lerErro(erro);
  if (
    codigo === "PGRST202" ||
    codigo === "42883" ||
    /could not find the function/i.test(mensagem)
  ) {
    return FRASE_REGISTRO_NAO_LIBERADO;
  }
  if (registroPodeTerAcontecido(erro)) return FRASE_REGISTRO_SEM_CONFIRMACAO;
  if (codigo === "23505") {
    return "Já existe uma devolução em andamento para este pedido. A cliente pode ter aberto pelo app: confira em Devoluções.";
  }
  if (codigo.startsWith("PGRST30")) {
    return "A sua sessão expirou. Saia e entre de novo na conta e tente de novo.";
  }
  return (
    fraseEscritaPelaCasa(codigo, mensagem || null) ??
    "Não consegui registrar agora. Tente de novo."
  );
}
