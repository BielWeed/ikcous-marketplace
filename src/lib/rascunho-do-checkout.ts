// O RASCUNHO DO CHECKOUT — a meia hora de digitação não evapora mais
// (laudo ofensiva+mobile 31/08, achado N7).
//
// O DEFEITO PROVADO: cupom aplicado e formulário do convidado morriam com o
// desmonte do CheckoutView. Voltar ao carrinho para conferir qualquer coisa —
// no celular é o gesto mais comum do funil — custava redigitar nome,
// WhatsApp e endereço inteiros e PERDER o cupom que tinha aplicado, sem
// aviso nenhum. Medido em 31/08: CUPOM10 aplicado (−R$ 8,99), voltar, voltar
// → desconto sumido e formulário em branco (só o CEP sobrevivia, por morar
// em localStorage como "último CEP de frete").
//
// POR QUE sessionStorage (e não localStorage): rascunho de COMPRA em
// andamento é coisa da SESSÃO — fechar a aba é abandonar a compra, e o
// rascunho tem de morrer junto (nada de dado de endereço de visita antiga
// espreitando o próximo cliente no mesmo navegador). Sobrevive exatamente ao
// que dói: o vai-e-volta carrinho ⇄ checkout e o recarregar da página.
//
// O CUPOM vai no rascunho só o CÓDIGO: o desconto é revalidado no restore
// pelo MESMO caminho do botão Aplicar (validateCoupon contra o subtotal
// atual) — cupom que deixou de valer (mínimo, limite, validade) não volta
// mentindo; simplesmente não é restaurado.
//
// Insira o armazenamento (ArmazenamentoSimples, o mesmo contrato de
// chave-do-pedido.ts): os testes passam um Map, o CheckoutView passa o
// globalThis.sessionStorage.

import type { ArmazenamentoSimples } from "./chave-do-pedido";
import { nomeTemConteudoVisivel } from "./nome-visivel";

const CHAVE_DE_ARMAZENAMENTO = "ikcous-rascunho-do-checkout-v1";
// O rascunho do checkout não é o retrato de um pedido já consultado: só o
// retrato vence em 15 minutos. Risco aceito: outra pessoa pode ver o rascunho
// na mesma aba de um aparelho compartilhado. Reabrir a decisão se houver
// relato de dados de outra pessoa ou uso da vitrine em tablet de balcão.
const VALIDADE_DOS_DADOS_DO_VISITANTE_MS = 2 * 60 * 60 * 1000;

export interface RascunhoDoCheckout {
  nome: string;
  whatsapp: string;
  cep: string;
  numero: string;
  rua: string;
  bairro: string;
  cidade: string;
  estado: string;
  complemento: string;
  notas: string;
  /** Ausente = Não; texto (mesmo vazio) = Sim, com o valor digitado. */
  trocoPara?: string;
  /** Código do cupom aplicado — o desconto é revalidado no restore. */
  cupom: string | null;
  /**
   * De QUEM era o cupom (id da conta; `null` = convidado). Frente B,
   * 28/09/2026: com cupom exclusivo, o código de uma conta não pode aparecer
   * na tela de outra conta que abra o checkout na mesma aba — o restore só
   * devolve o cupom para a MESMA conta. Opcional: rascunho antigo, sem o
   * campo, conta como convidado.
   */
  contaDoCupom?: string | null;
  /**
   * De QUEM é o rascunho INTEIRO: nome, WhatsApp, CEP, endereço e
   * observações e troco (id da conta; `null` = convidado digitou). Mesmo desenho de
   * `contaDoCupom`, com UMA diferença de propósito: rascunho antigo, SEM o
   * campo (`undefined`), NÃO conta como convidado — dado de cliente nunca
   * passa para outra conta por omissão. O restore só devolve o rascunho para
   * a MESMA conta; rascunho de convidado vale para quem entrar no meio da
   * compra (mesma pessoa). CEP e endereço também são dado pessoal.
   */
  contaDosDados?: string | null;
  /** Epoch em ms da última edição pessoal feita pelo visitante na tela. */
  dadosDoVisitanteAlteradosEm?: number;
  /**
   * `true` quando a própria visitante digitou/editou o endereço neste aparelho.
   * Só nesse caso o cadastro "Novo endereço" pós-login pré-preenche os campos
   * (nunca por CEP residual do `localStorage` nem por dados de outra conta).
   */
  enderecoDoVisitante?: boolean;
}

/**
 * Os dados pessoais do rascunho (nome/WhatsApp) valem para quem está agora?
 * - dono `null` (convidado digitou): vale para convidado e para a conta que
 *   entrou no meio da compra;
 * - dono = id de conta: só para a MESMA conta;
 * - dono ausente: só para convidado; a leitura já limpa os dados sem dono.
 */
export function dadosDoRascunhoValemPara(
  dono: string | null | undefined,
  contaDeAgora: string | null,
): boolean {
  if (dono === null) return true;
  if (dono === undefined) return contaDeAgora === null;
  return dono === contaDeAgora;
}

// 🔴 CPF NUNCA ENTRA AQUI (checkout compacto + CPF, 23/09/2026). Regra da
// casa: CPF não vai para notas do pedido, URL, console.log, analytics,
// toast NEM storage do navegador — e este módulo é storage do navegador
// (`sessionStorage`, ver o comentário do topo do arquivo). Diferente do
// nome/WhatsApp/endereço, que sobrevivem ao vai-e-volta carrinho ⇄
// checkout de propósito, o CPF vive SÓ no estado do react-hook-form do
// CheckoutView: se a aba recarrega ou o componente desmonta no meio do
// preenchimento, o campo volta vazio e a pessoa digita de novo — o custo
// aceito pela regra de dado sensível. `tests/front/checkout-compacto-e-
// cpf.test.tsx` ("CPF NUNCA entra no rascunho da sessão") tranca isto:
// nenhum CPF digitado aparece no `sessionStorage` depois de salvar.
export function rascunhoVazio(): RascunhoDoCheckout {
  return {
    nome: "",
    whatsapp: "",
    cep: "",
    numero: "",
    rua: "",
    bairro: "",
    cidade: "",
    estado: "",
    complemento: "",
    notas: "",
    cupom: null,
    contaDoCupom: null,
  };
}

type Desconhecido = Record<string, unknown>;

function eString(valor: unknown): string {
  return typeof valor === "string" ? valor : "";
}

/** Rascunho que o CheckoutView consegue consumir sem surpresa: todo campo string, cupom string|null. */
function higienizar(cru: unknown): RascunhoDoCheckout | null {
  if (typeof cru !== "object" || cru === null) return null;
  const d = cru as Desconhecido;
  const cupom = d.cupom;
  return {
    nome: eString(d.nome),
    whatsapp: eString(d.whatsapp),
    cep: eString(d.cep),
    numero: eString(d.numero),
    rua: eString(d.rua),
    bairro: eString(d.bairro),
    cidade: eString(d.cidade),
    estado: eString(d.estado),
    complemento: eString(d.complemento),
    notas: eString(d.notas),
    ...(typeof d.trocoPara === "string" ? { trocoPara: d.trocoPara } : {}),
    cupom: typeof cupom === "string" && cupom !== "" ? cupom : null,
    contaDoCupom:
      typeof d.contaDoCupom === "string" && d.contaDoCupom !== ""
        ? d.contaDoCupom
        : null,
    // `null` explícito = convidado; ausente/ilegível = desconhecido
    // (`undefined`); a leitura não restaura os dados de dono desconhecido.
    contaDosDados:
      typeof d.contaDosDados === "string" && d.contaDosDados !== ""
        ? d.contaDosDados
        : d.contaDosDados === null
          ? null
          : undefined,
    ...(d.enderecoDoVisitante === true ? { enderecoDoVisitante: true } : {}),
  };
}

function carimboDoVisitanteValido(carimbo: unknown): carimbo is number {
  if (
    typeof carimbo !== "number" ||
    !Number.isSafeInteger(carimbo) ||
    carimbo <= 0
  )
    return false;
  const idade = Date.now() - carimbo;
  return idade >= 0 && idade <= VALIDADE_DOS_DADOS_DO_VISITANTE_MS;
}

function semDadosPessoais(rascunho: RascunhoDoCheckout): RascunhoDoCheckout {
  return {
    ...rascunhoVazio(),
    contaDosDados: rascunho.contaDosDados,
    cupom: rascunho.cupom,
    contaDoCupom: rascunho.contaDoCupom,
  };
}

export function salvarRascunhoDoCheckout(
  armazenamento: ArmazenamentoSimples,
  rascunho: RascunhoDoCheckout,
): void {
  try {
    const podeGuardarDados =
      typeof rascunho.contaDosDados === "string" ||
      (rascunho.contaDosDados === null &&
        carimboDoVisitanteValido(rascunho.dadosDoVisitanteAlteradosEm));
    armazenamento.setItem(
      CHAVE_DE_ARMAZENAMENTO,
      JSON.stringify(podeGuardarDados ? rascunho : semDadosPessoais(rascunho)),
    );
  } catch {
    // sessionStorage cheio/indisponível: rascunho é best-effort — a compra
    // nunca depende dele.
  }
}

export function lerRascunhoDoCheckout(
  armazenamento: ArmazenamentoSimples,
): RascunhoDoCheckout | null {
  try {
    const cru = armazenamento.getItem(CHAVE_DE_ARMAZENAMENTO);
    if (!cru) return null;
    const bruto = JSON.parse(cru) as Desconhecido;
    const rascunho = higienizar(bruto);
    if (!rascunho || typeof rascunho.contaDosDados === "string")
      return rascunho;

    const carimbo = bruto.dadosDoVisitanteAlteradosEm;
    if (rascunho.contaDosDados === null && carimboDoVisitanteValido(carimbo)) {
      return { ...rascunho, dadosDoVisitanteAlteradosEm: carimbo };
    }

    // Descarta também no armazenamento, sem perder o cupom ou o dono dele.
    const semDados = semDadosPessoais(rascunho);
    if (cru !== JSON.stringify(semDados)) {
      salvarRascunhoDoCheckout(armazenamento, semDados);
    }
    return semDados;
  } catch {
    return null;
  }
}

/** Chamado no sucesso do pedido e no Sair: não deixa rascunho da compra anterior. */
export function limparRascunhoDoCheckout(
  armazenamento: ArmazenamentoSimples,
): void {
  try {
    armazenamento.removeItem(CHAVE_DE_ARMAZENAMENTO);
  } catch {
    // idem acima
  }
}

/** Verdade de teste da casa: o rascunho tem ALGUM conteúdo que valha restaurar? */
export function rascunhoTemConteudo(r: RascunhoDoCheckout): boolean {
  return (
    r.nome !== "" ||
    r.whatsapp !== "" ||
    r.cep !== "" ||
    r.numero !== "" ||
    r.rua !== "" ||
    r.bairro !== "" ||
    r.cidade !== "" ||
    r.estado !== "" ||
    nomeTemConteudoVisivel(r.complemento) ||
    nomeTemConteudoVisivel(r.notas) ||
    r.trocoPara !== undefined ||
    r.cupom !== null
  );
}
