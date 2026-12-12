import type { Address } from "@/types";

/**
 * QUEM ESCOLHEU o endereço de entrega guardado no carrinho: `cliente` = um
 * toque explícito (trocar no carrinho/checkout ou cadastrar a partir da
 * compra); `automatica` = o checkout assumiu o principal sozinho. Só a
 * escolha da CLIENTE sobrevive à troca do endereço principal.
 */
export type OrigemDaEscolhaDoEndereco = "cliente" | "automatica";

// O ENDEREÇO QUE VAI RECEBER: o escolhido (id compartilhado no CartContext)
// ou, na falta dele, o principal — e, sem principal marcado, o primeiro da
// lista. Carrinho e checkout derivam o destino do frete por ESTA função: se
// cada tela tivesse a própria regra, a cotação do carrinho apontaria para um
// endereço e o pedido para outro.
//
// Escolha AUTOMÁTICA (`escolhidoPelaCliente === false`) cede assim que outro
// endereço passa a ser o principal da lista; escolha da cliente (`true`) ou
// chamada sem origem (`undefined`) mantém o escolhido enquanto ele existir.
export function enderecoDeEntregaEfetivo(
  addresses: readonly Address[],
  selecionadoId: string | null | undefined,
  escolhidoPelaCliente?: boolean,
): Address | undefined {
  const principal = addresses.find((a) => a.is_default);
  if (escolhidoPelaCliente === false && principal) {
    return principal;
  }
  const escolhido = selecionadoId
    ? addresses.find((a) => a.id === selecionadoId)
    : undefined;
  return escolhido ?? principal ?? addresses[0];
}

export function formatarCep(cep: string | null | undefined): string {
  const limpo = (cep ?? "").replace(/\D/g, "");
  if (limpo.length !== 8) return cep ?? "";
  return `${limpo.slice(0, 5)}-${limpo.slice(5, 8)}`;
}

// Uma linha para a pessoa reconhecer ONDE vai chegar: rua e número, bairro,
// cidade/UF e CEP. Destinatário, complemento e referência ficam de fora — o
// resumo aparece no carrinho, à vista de quem estiver do lado.
export function resumoDoEndereco(
  endereco: Pick<
    Address,
    "street" | "number" | "neighborhood" | "city" | "state" | "cep"
  >,
): string {
  const rua = [endereco.street?.trim(), endereco.number?.trim()]
    .filter(Boolean)
    .join(", ");
  const cidade = [endereco.city?.trim(), endereco.state?.trim()]
    .filter(Boolean)
    .join("/");
  const partes = [rua, endereco.neighborhood?.trim(), cidade].filter(Boolean);
  const cep = formatarCep(endereco.cep);
  return [partes.join(" — "), cep ? `CEP ${cep}` : ""]
    .filter(Boolean)
    .join(" · ");
}
