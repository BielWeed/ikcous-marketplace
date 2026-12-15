// A RETIRADA ESCOLHIDA SOBREVIVE AO RECARREGAR (laudo do cético, 1.5.330).
//
// O DEFEITO PROVADO: quem escolhia "Retirar na loja" (frete R$ 0) perdia a
// escolha ao recarregar a página ou quando o iPhone fechava o app instalado.
// A escolha mora só em estado de React (CartContext); ao voltar, a cotação
// nova roda sem "escolha anterior" e a regra da casa (auto-selecao-de-frete)
// EXCLUI a retirada de propósito e marca a entrega mais barata — sem aviso. O
// total subia e a cliente podia finalizar uma entrega paga sem notar.
//
// O QUE GUARDA (e só isto): o FATO "a cliente escolheu retirar" — id da opção,
// CEP cotado, assinatura do carrinho, dono (conta) e hora. NUNCA preço,
// endereço da loja ou a opção inteira: o preço e a própria existência da
// retirada vêm sempre da cotação nova (quem restaura confere o id contra a
// lista recotada). Marca que não bate com o CEP, o carrinho ou a conta de agora
// não restaura nada.
//
// POR QUE sessionStorage (mesmo motivo do rascunho do checkout): é dado de
// compra em andamento — fechar a aba é abandonar a compra e a marca morre
// junto. Mesma regra de dono do rascunho (`dadosDoRascunhoValemPara`): marca de
// convidado vale para quem entrar no meio da compra; marca de conta só para a
// MESMA conta; marca sem dono (formato desconhecido) nunca vale.
//
// Quem apaga: clique em outra opção, carrinho esvaziado, pedido concluído e
// saída/troca de conta (AuthContext), além da validade.

import type { ArmazenamentoSimples } from "./chave-do-pedido";
import { dadosDoRascunhoValemPara } from "./rascunho-do-checkout";

// Prefixo literal espelhado em `SESSIONSTORAGE_PURGE_WHITELIST`
// (localStoragePurgeWhitelist.ts): "Recarregar o app" não pode perder a escolha.
const CHAVE_DE_ARMAZENAMENTO = "ikcous-retirada-escolhida-v1";
// Mesma validade dos dados do visitante no rascunho do checkout (2 h): a
// escolha de retirar é de uma compra em andamento, não de um dia para o outro.
const VALIDADE_DA_RETIRADA_MS = 2 * 60 * 60 * 1000;

interface RetiradaEscolhida {
  opcaoId: string;
  /** CEP só com dígitos — o destino em que a retirada foi escolhida. */
  cep: string;
  /** Assinatura do carrinho (mesmo formato da `cartSignature` da calculadora). */
  assinatura: string;
  /** Id da conta; `null` = convidado. */
  conta: string | null;
  gravadoEm: number;
}

export interface ContextoDaRetirada {
  cep: string;
  assinatura: string;
  /** Conta de agora; `null` = convidado. */
  conta: string | null;
}

type Desconhecido = Record<string, unknown>;

function higienizar(cru: unknown): RetiradaEscolhida | null {
  if (typeof cru !== "object" || cru === null) return null;
  const d = cru as Desconhecido;
  if (typeof d.opcaoId !== "string" || d.opcaoId === "") return null;
  if (typeof d.cep !== "string" || typeof d.assinatura !== "string") {
    return null;
  }
  const gravadoEm = d.gravadoEm;
  if (
    typeof gravadoEm !== "number" ||
    !Number.isSafeInteger(gravadoEm) ||
    gravadoEm <= 0
  ) {
    return null;
  }
  // Dono é obrigatório: texto (conta) ou `null` (convidado). Ausente = marca de
  // formato desconhecido, que nunca passa para ninguém por omissão.
  if (d.conta !== null && (typeof d.conta !== "string" || d.conta === "")) {
    return null;
  }
  return {
    opcaoId: d.opcaoId,
    cep: d.cep,
    assinatura: d.assinatura,
    conta: d.conta,
    gravadoEm,
  };
}

function lerMarca(armazenamento: ArmazenamentoSimples): {
  marca: RetiradaEscolhida | null;
  existia: boolean;
} {
  const cru = armazenamento.getItem(CHAVE_DE_ARMAZENAMENTO);
  if (!cru) return { marca: null, existia: false };
  try {
    return { marca: higienizar(JSON.parse(cru)), existia: true };
  } catch {
    return { marca: null, existia: true };
  }
}

function dentroDaValidade(marca: RetiradaEscolhida, agora: number): boolean {
  // Idade negativa = relógio andou para trás: recusar é o lado seguro.
  const idade = agora - marca.gravadoEm;
  return idade >= 0 && idade <= VALIDADE_DA_RETIRADA_MS;
}

/** A cliente tocou em "Retirar na loja": guarda o fato (sobrescreve a marca anterior). */
export function salvarRetiradaEscolhida(
  armazenamento: ArmazenamentoSimples,
  dados: Omit<RetiradaEscolhida, "gravadoEm">,
  agora: number = Date.now(),
): void {
  try {
    const marca: RetiradaEscolhida = { ...dados, gravadoEm: agora };
    armazenamento.setItem(CHAVE_DE_ARMAZENAMENTO, JSON.stringify(marca));
  } catch {
    // sessionStorage cheio/indisponível: best-effort — a compra nunca depende dele.
  }
}

/**
 * O id da retirada que a cliente escolheu ANTES do recarregamento, só se a
 * marca ainda vale para este CEP, este carrinho e esta conta. Marca vencida ou
 * ilegível é apagada na leitura; marca de OUTRO carrinho/CEP/conta fica onde
 * está (a cliente pode voltar ao carrinho de antes) e simplesmente não vale.
 */
export function lerRetiradaEscolhida(
  armazenamento: ArmazenamentoSimples,
  contexto: ContextoDaRetirada,
  agora: number = Date.now(),
): string | null {
  try {
    const { marca, existia } = lerMarca(armazenamento);
    if (!marca) {
      if (existia) limparRetiradaEscolhida(armazenamento);
      return null;
    }
    if (!dentroDaValidade(marca, agora)) {
      limparRetiradaEscolhida(armazenamento);
      return null;
    }
    if (marca.cep !== contexto.cep) return null;
    if (marca.assinatura !== contexto.assinatura) return null;
    if (!dadosDoRascunhoValemPara(marca.conta, contexto.conta)) return null;
    return marca.opcaoId;
  } catch {
    return null;
  }
}

/** Escolheu outra opção, esvaziou o carrinho, concluiu o pedido ou a retirada sumiu. */
export function limparRetiradaEscolhida(
  armazenamento: ArmazenamentoSimples,
): void {
  try {
    armazenamento.removeItem(CHAVE_DE_ARMAZENAMENTO);
  } catch {
    // idem acima
  }
}

/**
 * Saída ou troca de conta (AuthContext): a marca de OUTRA conta cai; a de
 * convidado continua valendo para quem entrou no meio da compra; marca de
 * formato desconhecido cai. `contaNova = null` é sair da conta.
 */
export function limparRetiradaDeOutraConta(
  armazenamento: ArmazenamentoSimples,
  contaNova: string | null,
): void {
  try {
    const { marca, existia } = lerMarca(armazenamento);
    if (!existia) return;
    if (!marca || !dadosDoRascunhoValemPara(marca.conta, contaNova)) {
      limparRetiradaEscolhida(armazenamento);
    }
  } catch {
    // idem acima
  }
}
