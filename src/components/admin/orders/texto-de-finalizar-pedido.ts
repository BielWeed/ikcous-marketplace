export function tituloFinalizarPedido(
  numero: string,
  nomeCliente?: string | null,
): string {
  const primeiroNome = (nomeCliente ?? "").trim().split(/\s+/)[0] || "";
  return primeiroNome
    ? `Finalizar o pedido #${numero} da ${primeiroNome}?`
    : `Finalizar o pedido #${numero}?`;
}

export function corpoFinalizarPedido(
  retiradaNaLoja?: boolean,
  semConta?: boolean,
): string {
  // Sem conta não há sino: o banco não cria o aviso.
  const aviso = semConta
    ? "não recebe aviso automático"
    : `recebe o aviso "${retiradaNaLoja ? "Pedido retirado" : "Pedido entregue"}"`;
  return `A cliente ${aviso}, e o prazo de devolução começa a contar hoje. Depois não dá para voltar etapa.`;
}
