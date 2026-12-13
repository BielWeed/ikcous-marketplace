import { cepEhLocal } from "@/lib/cep-local";
import { lerEnderecoConferido } from "@/lib/endereco-da-loja";
import {
  EXEMPLO_DE_INTERVALO_DE_CEP,
  faixaDeCepReconhecida,
} from "@/lib/faixa-de-cep";
import {
  FORMAS_DE_PAGAMENTO_NA_ENTREGA_EM_ORDEM,
  type FormaDePagamentoNaEntrega,
} from "@/lib/formas-de-pagamento-na-entrega";
import {
  diasDaEntregaPropria,
  entregaPropriaLigada,
  modoDaEntregaNaCidade,
  retiradaLigadaNaLista,
} from "@/lib/guarda-de-frete";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { reaisComEspacoComum } from "@/lib/utils";
import { produtoDisponivel } from "@/lib/vitrine";
import type { View } from "@/types";

/**
 * Lista "sua loja está pronta para vender?" do Início, como função PURA:
 * recebe os fatos já lidos (config, produtos, flags de build) e devolve os
 * SEIS passos do painel simples (spec §8) com o estado de cada um. Sem hook,
 * sem `import.meta.env`, sem React — o cartão só desenha o que esta função
 * decide, e o "Falta preencher" de Minha loja e o subtítulo dos grupos de
 * Ajustes leem os mesmos exports.
 */

export type EstadoDoItem = "carregando" | "feito" | "pendente";

/** CEP completo: oito dígitos, com ou sem o hífen após o quinto. */
export function cepCompleto(cep: string | null | undefined): boolean {
  return /^\d{5}-?\d{3}$/.test(cep?.trim() ?? "");
}

/**
 * O fato "entrega" do Início, calculado SÓ com o que já está na config da loja
 * (nenhuma chamada de rede: a régua completa, com transportadoras ligadas e
 * credenciais, é `status-da-entrega` e mora no Frete).
 *
 * Sem CEP completo a loja não entrega nada — entrega local, retirada e
 * transportadora partem do CEP da loja — e o passo fica pendente. Com CEP, a
 * entrega própria na cidade já funciona (não há interruptor dela, só a taxa; a
 * taxa 0 é "grátis na cidade"), que é exatamente o que a faixa do Frete diz em
 * "Na sua cidade". Enquanto a config carrega, "não sei".
 *
 * Com CEP, o passo ainda precisa do ALCANCE: o aviso amarelo da tela de Frete
 * (`avisoDaFaixaDeCep`) deixa o passo pendente quando a faixa não tem nenhum
 * número ou quando a faixa está VAZIA e o CEP é de rua — CEP
 * de rua com "Alcance por CEP" vazio só entrega para os mesmos 5 primeiros
 * números do CEP (um pedaço de bairro), e cliente de outro bairro, sem conta,
 * vai embora. É a MESMA função, nunca uma cópia da regra (nem da heurística do
 * "000"), para o cartão e a tela de Frete não divergirem.
 *
 * Continuam "pronto": o CEP geral de cidade pequena (termina em "000"; ali o
 * aviso é calado de propósito) e faixas que contêm números. Uma faixa legítima
 * pode deixar o CEP da loja de fora sem deixar o passo pendente.
 *
 * "SÓ RETIRO" (16/10/2026): sem entrega própria não há alcance a confirmar. O
 * passo vale pela RETIRADA: ligada e com o endereço da loja conferido (o texto
 * do formato novo, com o CEP da loja) — o endereço é o que a cliente recebe
 * para buscar o pedido. Alcance e valor não são olhados.
 */
export function estadoDaEntrega(
  config: {
    readonly originCep?: string | null;
    readonly localCepRange?: string | null;
    readonly storeAddress?: string | null;
    readonly localDeliveryEnabled?: boolean | null;
    readonly enabledShippingMethods?: readonly string[] | null;
  },
  configCarregando: boolean,
): EstadoDoItem {
  if (configCarregando) return "carregando";
  if (!cepCompleto(config.originCep)) return "pendente";
  if (modoDaEntregaNaCidade(config) === "so_retiro") {
    return retiradaLigadaNaLista(config.enabledShippingMethods) &&
      lerEnderecoConferido(config.storeAddress, config.originCep) !== null
      ? "feito"
      : "pendente";
  }
  return alcanceSemNumeros(config.localCepRange) ||
    entregaComAlcanceCurto(config)
    ? "pendente"
    : "feito";
}

/**
 * Há CEP completo, o "Alcance por CEP" está VAZIO e o aviso da tela de Frete
 * dispara ("Sua entrega local só vale para CEPs que começam com …")? É esse
 * aviso virado em sim/não — o motivo que distingue "falta o alcance" de "falta
 * o CEP" no texto do passo (cartão do Início e subtítulo de Ajustes).
 *
 * Faixa preenchida nunca entra: o outro aviso de `avisoDaFaixaDeCep` (faixa
 * que não inclui o CEP da loja) é só aviso e não bloqueia nada.
 */
export function entregaComAlcanceCurto(config: {
  readonly originCep?: string | null;
  readonly localCepRange?: string | null;
  readonly localDeliveryEnabled?: boolean | null;
}): boolean {
  return (
    config.localDeliveryEnabled !== false &&
    cepCompleto(config.originCep) &&
    (config.localCepRange ?? "").trim() === "" &&
    avisoDaFaixaDeCep(config) !== null
  );
}

/**
 * Os 5 primeiros números do CEP da loja, ou `null` sem CEP completo.
 *
 * É a regra REAL da "faixa de CEP" vazia: o servidor (`is_local_cep` no banco,
 * edge calculate-shipping e `cepEhLocal` na tela) só compara os 5 primeiros
 * números do CEP da cliente com os do CEP da loja. Nunca foi "a cidade inteira".
 */
export function prefixoDoCepDaLoja(
  cep: string | null | undefined,
): string | null {
  return cepCompleto(cep) ? (cep as string).trim().slice(0, 5) : null;
}

/** A dica do campo de texto "Escrever faixa de CEP" quando ele está vazio. */
export function dicaDaFaixaVazia(cepDaLoja: string | null | undefined): string {
  const prefixo = prefixoDoCepDaLoja(cepDaLoja);
  return prefixo
    ? `Vazio = só CEPs que começam com ${prefixo}`
    : "Vazio = só CEPs que começam com os mesmos 5 números do CEP da loja";
}

/** Os itens do texto do alcance: separados por vírgula, só os que têm número. */
function itensDoAlcance(faixa: string | null | undefined): string[] {
  return (faixa ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => /\d/.test(item));
}

const soNumeros = (texto: string): string => texto.replace(/\D/g, "");

/**
 * O texto do alcance está PREENCHIDO mas não tem nenhum número? ("abc", ",,,").
 * Para o servidor isso NÃO é alcance vazio: com texto não vazio e sem nenhum
 * item numérico, ninguém é local (banco, edge e `cepEhLocal` concordam).
 */
export function alcanceSemNumeros(faixa: string | null | undefined): boolean {
  return (faixa ?? "").trim() !== "" && itensDoAlcance(faixa).length === 0;
}

/**
 * O alcance é EXATAMENTE os 5 primeiros números do CEP da loja? NESSE instante
 * gravar isso dá a mesma regra do alcance vazio nas três cópias do servidor
 * (`is_local_cep`, edge e `cepEhLocal`) — por isso "Só perto da loja" pode
 * gravar o número em vez de um campo novo. Mas o número é uma CÓPIA: se o CEP
 * da loja mudar depois, a equivalência acaba — `alcanceAoMudarOCepDaLoja`
 * regrava no mesmo salvamento do endereço. Alcance vazio NÃO conta: a lojista
 * ainda não confirmou.
 */
export function alcanceEhSoPertoDaLoja(
  cepDaLoja: string | null | undefined,
  faixa: string | null | undefined,
): boolean {
  const prefixo = prefixoDoCepDaLoja(cepDaLoja);
  const itens = itensDoAlcance(faixa);
  return prefixo !== null && itens.length === 1 && itens[0] === prefixo;
}

/**
 * "Incluir a região deste CEP": acrescenta os 5 primeiros números do CEP do
 * cliente ao alcance, sem tirar ninguém e sem mudar o sentido do que já estava.
 *
 * Dois cuidados que o servidor impõe (mesma regra nas três cópias):
 * 1. Alcance VAZIO quer dizer "a região da loja". Escrever só a região nova
 *    tiraria a da loja — então a loja entra junto.
 * 2. DOIS CEPs completos separados por vírgula são a FAIXA entre eles; um
 *    terceiro item faria o servidor ler "três CEPs exatos". Esse par vira o
 *    bloco longo "início-fim" (que o servidor lê como a mesma faixa) antes de
 *    acrescentar.
 * Região já presente: devolve o texto como estava. CEP do cliente com menos de
 * 5 números, ou loja sem CEP completo: também.
 */
export function incluirRegiaoNoAlcance(
  faixa: string,
  cepDaLoja: string | null | undefined,
  cepDoCliente: string,
): string {
  const regiao = soNumeros(cepDoCliente).slice(0, 5);
  const daLoja = prefixoDoCepDaLoja(cepDaLoja);
  if (regiao.length < 5 || daLoja === null) return faixa;
  let itens = itensDoAlcance(faixa);
  // Vazio de verdade = "a região da loja": ela entra junto. Texto SEM números
  // não é vazio para o servidor (ninguém é local): não se abre a região da
  // loja de carona, entra só a região que a lojista pediu.
  if (itens.length === 0 && !alcanceSemNumeros(faixa)) itens = [daLoja];
  if (itens.some((item) => soNumeros(item) === regiao)) return faixa;
  if (itens.length === 2 && itens.every((i) => soNumeros(i).length === 8)) {
    itens = [`${soNumeros(itens[0])}-${soNumeros(itens[1])}`];
  }
  return [...itens, regiao].join(", ");
}

/**
 * O CEP da loja mudou (Minha loja): o alcance acompanha? Só quando era
 * EXATAMENTE os 5 primeiros números do CEP ANTIGO ("só perto da loja") e os 5
 * do CEP novo são outros — devolve o alcance novo para o MESMO salvamento do
 * endereço gravar. Qualquer outro alcance (vazio, lista, faixa, texto) é da
 * lojista e nunca é tocado: devolve `null`.
 */
export function alcanceAoMudarOCepDaLoja(
  cepAntigo: string | null | undefined,
  cepNovo: string | null | undefined,
  faixa: string | null | undefined,
): string | null {
  if (!alcanceEhSoPertoDaLoja(cepAntigo, faixa)) return null;
  const novo = prefixoDoCepDaLoja(cepNovo);
  return novo !== null && novo !== prefixoDoCepDaLoja(cepAntigo) ? novo : null;
}

/**
 * Em palavras da lojista, até onde vai a entrega própria (a faixa-resumo do
 * Frete). Nunca "a cidade": o alcance vazio é só a região do CEP da loja.
 */
export function resumoDoAlcance(
  cepDaLoja: string | null | undefined,
  faixa: string | null | undefined,
): string {
  const itens = itensDoAlcance(faixa);
  if (alcanceSemNumeros(faixa))
    return "nenhum CEP: o que está escrito não tem números";
  if (itens.length === 0) {
    const prefixo = prefixoDoCepDaLoja(cepDaLoja);
    return prefixo ? `CEPs que começam com ${prefixo}` : "CEPs perto da loja";
  }
  const digitos = itens.length === 1 ? soNumeros(itens[0]) : "";
  return digitos !== "" && digitos.length < 8 && !itens[0].includes("-")
    ? `CEPs que começam com ${digitos}`
    : "CEPs que você escolheu";
}

/**
 * Distingue uma faixa que não atende ninguém de uma faixa legítima que só
 * deixa o CEP da loja de fora, por exemplo depois de uma troca de endereço.
 */
function avisoDaFaixaEscrita(
  originCep: string | null | undefined,
  faixa: string,
): string | null {
  if (!cepCompleto(originCep)) return null;
  if (!faixaDeCepReconhecida(faixa)) {
    return `O alcance que você escreveu não está sendo entendido: nenhum CEP recebe entrega local. Para um intervalo, separe o primeiro e o último CEP por vírgula: ${EXEMPLO_DE_INTERVALO_DE_CEP}.`;
  }
  const cepDaLoja = (originCep as string).trim();
  if (cepEhLocal(cepDaLoja, cepDaLoja, faixa)) return null;
  return "O CEP da sua loja está fora do alcance escolhido. Confira se é isso mesmo.";
}

/**
 * Aviso (nunca bloqueio) sobre o "Alcance por CEP".
 *
 * Faixa PREENCHIDA: avisa se não atende ninguém ou se deixa o CEP da loja
 * de fora — ver `avisoDaFaixaEscrita`.
 *
 * Faixa VAZIA: avisa entrega local curta demais quando o CEP da loja tem cara
 * de CEP de rua. Heurística: CEP geral de cidade pequena termina em "000"
 * (Monte Carmelo, 38500-000 — um CEP só para a cidade, e os 5 primeiros
 * números bastam). CEP que NÃO termina em "000" é de rua, e a cidade
 * provavelmente tem vários prefixos (Uberlândia, 38400 a 38415): a cliente de
 * outro bairro seria tratada como "de fora". Devolve o texto para a lojista,
 * ou `null`.
 */
export function avisoDaFaixaDeCep(config: {
  readonly originCep?: string | null;
  readonly localCepRange?: string | null;
}): string | null {
  const faixa = (config.localCepRange ?? "").trim();
  if (faixa !== "") return avisoDaFaixaEscrita(config.originCep, faixa);
  const prefixo = prefixoDoCepDaLoja(config.originCep);
  if (prefixo === null) return null;
  const cepLimpo = (config.originCep as string).replace(/\D/g, "");
  if (cepLimpo.endsWith("000")) return null;
  return `Sua entrega local só vale para CEPs que começam com ${prefixo}. Se sua cidade tem vários CEPs, escolha até onde você entrega`;
}

// ── Os SEIS passos do painel simples (spec §8) ──────────────────────────────
//
// O horário de atendimento é opcional e fica FORA da contagem.

export type ChaveDosSeisPassos =
  | "marca"
  | "endereco"
  | "whatsapp"
  | "recebe"
  | "entrega"
  | "produto";

export interface PassoDaLoja {
  readonly chave: ChaveDosSeisPassos;
  /** Nome curto do passo — o "Falta preencher: …" e o subtítulo dos grupos. */
  readonly rotulo: string;
  readonly rotuloFeito: string;
  /** Ação no imperativo — é o texto do botão "Próximo passo: …". */
  readonly rotuloPendente: string;
  readonly estado: EstadoDoItem;
  readonly destino: View;
  /**
   * Uma frase para a lojista, só quando o passo está pendente e o motivo
   * merece mais que o botão (hoje: "entrega" com alcance curto). Ausente =
   * o rótulo basta.
   */
  readonly explicacaoPendente?: string;
  /**
   * O que vale HOJE, quando o passo está pendente só porque a lojista ainda
   * não confirmou o que a loja nova trouxe de fábrica (migration
   * 20261652000000): "Entrega na sua cidade: R$ 10,00, em 1 dia." O cartão
   * do Início mostra a frase com "Está certo" e "Mudar". Ausente = não é
   * confirmação (o passo segue o rótulo de sempre).
   */
  readonly aConfirmar?: string;
  /**
   * O que acontece com as clientes ENQUANTO a lojista não confirma (migration
   * 20261655000000: o servidor não oferece o que não foi confirmado). Vem junto
   * com `aConfirmar`, embaixo da frase.
   */
  readonly enquantoNaoConfirmar?: string;
}

/** O que a cliente perde enquanto a lojista não toca "Está certo" (20261655000000). */
export const ENQUANTO_NAO_CONFIRMAR_A_ENTREGA =
  "Enquanto você não confirmar, a entrega na cidade não aparece para as clientes.";
export const ENQUANTO_NAO_CONFIRMAR_O_PAGAMENTO =
  "Enquanto você não confirmar, a cliente não consegue pagar na entrega.";

/**
 * A frase das telas de CONFERÊNCIA (prévia do Frete, formas de pagamento,
 * termômetro de Ajustes) no lugar do texto positivo, enquanto a confirmação
 * da entrega ou do pagamento está vazia (`=== false`): o servidor não oferece
 * o que a lojista ainda não confirmou, então a tela não pode dizer que vale.
 */
export const AINDA_NAO_APARECE_PARA_AS_CLIENTES =
  'Ainda não aparece para as clientes. Toque em "Está certo" no Início para ligar.';

/**
 * A frase da prévia de "Entrega e frete" enquanto a entrega na cidade ainda não
 * foi confirmada (`entregaConfirmada === false`): nunca manda tocar em "Está
 * certo" no Início (esse botão não existe quando o CEP é de rua e o alcance
 * está vazio) — a confirmação mora na própria tela de Entrega e frete.
 */
export const ENTREGA_AINDA_NAO_APARECE_PARA_AS_CLIENTES =
  "Ainda não aparece para as clientes. Confirme a entrega nesta tela para ligar.";

/**
 * A frase do cartão "Na entrega ou retirada" enquanto o pagamento na entrega
 * ainda não foi confirmado (`pagamentoConfirmado === false`): a confirmação
 * existe dentro do próprio cartão, sem mandar voltar ao Início.
 */
export const PAGAMENTO_AINDA_NAO_APARECE_PARA_AS_CLIENTES =
  'Ainda não aparece para as clientes. Toque em "Está certo" abaixo para ligar.';

/** Só o que os seis passos leem da config da loja. */
export interface ConfigDosSeisPassos {
  readonly storeName?: string | null;
  readonly logoUrl?: string | null;
  readonly originCep?: string | null;
  readonly storeAddress?: string | null;
  readonly whatsappNumber?: string | null;
  /** O aviso da faixa de CEP (`avisoDaFaixaDeCep`) e o passo "entrega" leem. */
  readonly localCepRange?: string | null;
  /** "Só retiro" (entrega própria desligada) muda o que o passo "entrega" pede. */
  readonly localDeliveryEnabled?: boolean | null;
  /** Taxa e prazo da entrega na cidade: o texto do "Está certo?" do passo "entrega". */
  readonly localDeliveryFee?: number | null;
  readonly localDeliveryDays?: number | null;
  /**
   * A lojista confirmou o que veio de fábrica (20261652000000)? `false` = a
   * coluna existe e está vazia (loja nova): o passo pede confirmação.
   * Ausente = banco sem a coluna, ou ainda não lido: vale confirmado, como
   * antes da migration.
   */
  readonly entregaConfirmada?: boolean | null;
  readonly pagamentoConfirmado?: boolean | null;
}

/** Só o que o passo "Primeiro produto" lê do produto: ativo e como vender. */
export type ProdutoDoPrimeiroPasso = {
  readonly isActive: boolean;
} & Parameters<typeof produtoDisponivel>[0];

/** Os fatos que NÃO vêm da config. */
export interface FatosDosSeisPassos {
  /** PIX online pronto: flag de build ligada E chave pública no deploy. */
  readonly pixOk: boolean;
  /** `config.formasPagamentoEntrega`. */
  readonly formasNaEntrega: readonly FormaDePagamentoNaEntrega[];
  /** Ativo E com estoque (a régua da vitrine) é o que conta como "à venda". */
  readonly produtos: readonly ProdutoDoPrimeiroPasso[];
  readonly configCarregando: boolean;
  readonly produtosCarregando: boolean;
  /**
   * "Como você entrega" chega como FATO pronto. Por decisão, o passo é só a
   * parte barata da entrega — o CEP completo da loja e o alcance que cobre a
   * cidade —, calculada por
   * `estadoDaEntrega` (acima). Quem chama (Início, Ajustes) DEVE usá-la em vez
   * de calcular a própria régua, para as duas telas nunca divergirem. O
   * detalhe de transportadora (credenciais, provedores ligados) fica no texto
   * de `statusDaEntrega`, na tela do Frete, e não neste passo.
   */
  readonly entrega: EstadoDoItem;
}

export interface EntradaDosSeisPassos {
  readonly estados: Readonly<Record<ChaveDosSeisPassos, EstadoDoItem>>;
  /** Só para o texto do "recebe": não diz "PIX" de quem só recebe na entrega. */
  readonly pixOk: boolean;
  /**
   * A entrega está pendente porque o ALCANCE é curto (há CEP, mas o aviso da
   * tela de Frete dispara) — e não porque falta o CEP. Só muda o texto do
   * passo "entrega"; ausente = falta o CEP (o texto de antes).
   */
  readonly entregaAlcanceCurto?: boolean;
  /** Os 5 primeiros números do CEP da loja — o que a explicação do passo cita. */
  readonly entregaPrefixo?: string | null;
  /**
   * Loja nova com a entrega na cidade ainda desligada (`entregaConfirmada ===
   * false`) — muda a explicação do alcance curto para não afirmar que a loja
   * já entrega hoje.
   */
  readonly entregaNaoConfirmada?: boolean;
  /**
   * Existe produto ativo, mas todos estão esgotados — o passo "produto" fica
   * pendente por falta de ESTOQUE, não de cadastro. Só muda o texto dele;
   * ausente = falta cadastrar (o texto de antes).
   */
  readonly produtoSemEstoque?: boolean;
  /**
   * Há produto cadastrado, mas NENHUM ativo: quantos estão ocultos (a loja de
   * teste nasce com produtos desativados para a lojista conferir o preço). O
   * passo "produto" manda ativar em vez de cadastrar. Ausente ou 0 = falta
   * cadastrar (o texto de antes).
   */
  readonly produtosOcultos?: number;
  /**
   * O passo só espera a lojista CONFIRMAR o que veio de fábrica: a frase do
   * que vale hoje (`PassoDaLoja.aConfirmar`). Ausente = não é confirmação.
   */
  readonly recebeAConfirmar?: string;
  readonly entregaAConfirmar?: string;
}

const NOME_DA_FORMA_A_CONFIRMAR = new Map<FormaDePagamentoNaEntrega, string>([
  ["pix", "Pix"],
  ["card", "cartão (maquininha)"],
  ["cash", "dinheiro"],
]);

/** "a", "a e b", "a, b e c". */
function emLista(itens: readonly string[]): string {
  if (itens.length <= 1) return itens.join("");
  return `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`;
}

/**
 * O que vale hoje na entrega da cidade, com os valores REAIS da loja: a frase
 * do "Está certo?" do passo "entrega". Taxa 0 é "grátis"; prazo 0 é "no mesmo
 * dia". Ausente lê como o padrão de fábrica (R$ 10, 1 dia), o mesmo que a
 * tela de Frete e o pedido usam.
 */
export function textoDaEntregaAConfirmar(config: {
  readonly localDeliveryEnabled?: boolean | null;
  readonly localDeliveryFee?: number | null;
  readonly localDeliveryDays?: number | null;
}): string {
  if (!entregaPropriaLigada(config.localDeliveryEnabled)) {
    return "Na sua cidade: só retirada na loja.";
  }
  const taxa = Number(config.localDeliveryFee ?? 10);
  const valor =
    Number.isFinite(taxa) && taxa > 0 ? reaisComEspacoComum(taxa) : "grátis";
  const dias = diasDaEntregaPropria(config.localDeliveryDays);
  const prazo =
    dias === 0 ? "no mesmo dia" : `em ${dias} ${dias === 1 ? "dia" : "dias"}`;
  return `Entrega na sua cidade: ${valor}, ${prazo}.`;
}

/**
 * O que a loja aceita hoje na entrega, na ordem de sempre: a frase do "Está
 * certo?" do passo "recebe". Sem forma na entrega, a loja recebe só pelo app.
 */
export function textoDoRecebimentoAConfirmar(
  formasNaEntrega: readonly FormaDePagamentoNaEntrega[],
): string {
  const nomes = FORMAS_DE_PAGAMENTO_NA_ENTREGA_EM_ORDEM.filter((forma) =>
    formasNaEntrega.includes(forma),
  ).map((forma) => NOME_DA_FORMA_A_CONFIRMAR.get(forma) ?? forma);
  return nomes.length === 0
    ? "Você recebe só pelo app, no PIX."
    : `Na entrega você aceita: ${emLista(nomes)}.`;
}

/**
 * Salvar a tela de Frete também confirma a entrega — só quando falta: com a
 * coluna presente e vazia (`false`). Coluna ausente (banco atrasado) nunca
 * manda a chave: o banco antigo não a grava e o "gravou mesmo?" falharia.
 */
export function confirmacaoAoSalvarAEntrega(
  config: { readonly entregaConfirmada?: boolean | null } | null | undefined,
): { entregaConfirmada?: true } {
  return config?.entregaConfirmada === false ? { entregaConfirmada: true } : {};
}

/** O mesmo, para as formas de pagamento (Ajustes > Pagamentos). */
export function confirmacaoAoSalvarOPagamento(
  config: { readonly pagamentoConfirmado?: boolean | null } | null | undefined,
): { pagamentoConfirmado?: true } {
  return config?.pagamentoConfirmado === false
    ? { pagamentoConfirmado: true }
    : {};
}

function textoPreenchido(texto: string | null | undefined): boolean {
  return (texto ?? "").trim() !== "";
}

/** Do config e dos fatos ao estado de cada um dos seis passos. */
export function entradaDosSeisPassos(
  config: ConfigDosSeisPassos,
  fatos: FatosDosSeisPassos,
): EntradaDosSeisPassos {
  const { pixOk, formasNaEntrega, produtos, configCarregando } = fatos;
  const daConfig = (pronto: boolean): EstadoDoItem =>
    configCarregando ? "carregando" : pronto ? "feito" : "pendente";

  // "Como você recebe": PIX pronto OU alguma forma na entrega. O PIX vem de
  // constantes de build, então com PIX ok o passo está `feito` na hora, mesmo
  // com a config carregando; sem PIX a resposta depende das formas — e antes
  // de a config chegar elas são o PADRÃO do app, não a escolha da loja.
  const recebeSemConfirmar: EstadoDoItem = pixOk
    ? "feito"
    : daConfig(formasNaEntrega.length > 0);
  // A loja nova nasce com as três formas na entrega ligadas: "feito" sem a
  // lojista ter escolhido nada. Com a confirmação vazia (20261652000000), o
  // passo pede um toque — inclusive com o PIX pelo app pronto, porque cartão e
  // dinheiro na entrega continuam valendo para a cliente.
  const recebeAConfirmar =
    recebeSemConfirmar === "feito" && config.pagamentoConfirmado === false;
  const recebe: EstadoDoItem = recebeAConfirmar
    ? "pendente"
    : recebeSemConfirmar;
  // Idem para a entrega na cidade: CEP com alcance que cobre a cidade já dá
  // "feito" com a taxa e o prazo de fábrica (R$ 10, 1 dia).
  const entregaAConfirmar =
    fatos.entrega === "feito" && config.entregaConfirmada === false;

  // Endereço = CEP + número: o texto precisa ser o do formato novo E o CEP
  // dele ser o CEP da loja. Só o CEP (loja de antes) ou texto livre antigo
  // ficam pendentes — a tela pede "Confirme pelo CEP".
  const enderecoPronto =
    lerEnderecoConferido(config.storeAddress, config.originCep) !== null;

  const vendeAgora = (produto: ProdutoDoPrimeiroPasso) =>
    produto.isActive && produtoDisponivel(produto);

  return {
    pixOk,
    ...(recebeAConfirmar && {
      recebeAConfirmar: textoDoRecebimentoAConfirmar(formasNaEntrega),
    }),
    ...(entregaAConfirmar && {
      entregaAConfirmar: textoDaEntregaAConfirmar(config),
    }),
    // Há produto ativo, mas nenhum com estoque: é a pendência "repor", não
    // "cadastrar". Só muda o texto do passo "produto".
    produtoSemEstoque:
      !fatos.produtosCarregando &&
      produtos.some((produto) => produto.isActive) &&
      !produtos.some(vendeAgora),
    // Cadastrados, mas todos desativados: o que falta é ATIVAR, não cadastrar.
    produtosOcultos:
      fatos.produtosCarregando || produtos.some((produto) => produto.isActive)
        ? 0
        : produtos.filter((produto) => !produto.isActive).length,
    // `estados.entrega` é o fato que quem chama entregou (`estadoDaEntrega`);
    // aqui só se descobre, com a MESMA função do aviso, QUAL é a pendência.
    entregaAlcanceCurto:
      fatos.entrega === "pendente" && entregaComAlcanceCurto(config),
    entregaPrefixo: prefixoDoCepDaLoja(config.originCep),
    ...(config.entregaConfirmada === false && { entregaNaoConfirmada: true }),
    estados: {
      marca: daConfig(
        textoPreenchido(config.storeName) && textoPreenchido(config.logoUrl),
      ),
      endereco: daConfig(enderecoPronto),
      whatsapp: daConfig(lojaTemWhatsapp(config.whatsappNumber)),
      recebe,
      entrega: entregaAConfirmar ? "pendente" : fatos.entrega,
      // `.some(ativo E disponível)`, nunca `produtos.length`: o cofre do admin
      // também guarda produto desativado (realtimeSyncEngine.ts seleciona
      // `ativo` e só filtra `deleted_at`). E ativo-mas-esgotado não vende:
      // `produtoDisponivel` é a régua da vitrine (estoque e variações), a mesma
      // que decide o botão "Esgotado" que a cliente vê.
      //
      // Limitação conhecida (achado do laudo de 08/09/2026, fora desta frente):
      // `produtos` vem de `useStore().products`, que o `StoreContext` busca
      // truncado em, no máximo, 200 itens (ordenados por data_cadastro DESC),
      // sem sinal de truncamento hoje. Numa loja com 200+ produtos em que os 200
      // mais recentes estejam todos inativos e exista um ativo mais antigo fora
      // da janela, este item mostraria falso "pendente". O conserto correto
      // depende do StoreContext expor esse sinal — reservado por outra frente.
      produto: fatos.produtosCarregando
        ? "carregando"
        : produtos.some(vendeAgora)
          ? "feito"
          : "pendente",
    },
  };
}

/**
 * Explicação do passo "Como você entrega" quando a entrega na cidade ainda não
 * foi confirmada e o CEP de rua está com o alcance vazio — fonte única usada
 * pelos seis passos e pela faixa do Início.
 */
export function textoDaEntregaAlcanceCurtoNaoConfirmada(
  entregaPrefixo: string | null | undefined,
): string {
  return entregaPrefixo
    ? `A entrega na cidade ainda está desligada e alcançaria só CEPs que começam com ${entregaPrefixo}. Confirme em Entrega e frete.`
    : "A entrega na cidade ainda está desligada e alcançaria só perto da loja. Confirme em Entrega e frete.";
}

/** Os seis passos, na ordem em que a lojista os faz. */
export function seisPassosDaLojaPronta(
  entrada: EntradaDosSeisPassos,
): readonly PassoDaLoja[] {
  const {
    estados,
    pixOk,
    entregaAlcanceCurto = false,
    entregaPrefixo = null,
    entregaNaoConfirmada = false,
    produtoSemEstoque = false,
    produtosOcultos = 0,
    recebeAConfirmar,
    entregaAConfirmar,
  } = entrada;
  const umOculto = produtosOcultos === 1;
  return [
    {
      chave: "marca",
      rotulo: "Nome e logo",
      rotuloFeito: "Nome e logo da loja preenchidos",
      rotuloPendente: "Cadastrar nome e logo da loja",
      estado: estados.marca,
      destino: "admin-about-store",
    },
    {
      chave: "endereco",
      rotulo: "Endereço",
      rotuloFeito: "Endereço da loja preenchido (CEP e número)",
      rotuloPendente: "Cadastrar o endereço da loja (CEP e número)",
      estado: estados.endereco,
      destino: "admin-about-store",
    },
    {
      chave: "whatsapp",
      rotulo: "WhatsApp",
      rotuloFeito: "WhatsApp da loja cadastrado",
      rotuloPendente: "Cadastrar WhatsApp",
      estado: estados.whatsapp,
      destino: "admin-about-store",
    },
    {
      chave: "recebe",
      rotulo: "Como você recebe",
      // Só afirma o que se sabe (02/12/2026): `pixOk` é "pagamento pelo app
      // ligado E chave pública na ficha", ou seja, as chaves foram salvas. Não
      // prova que a conta do Mercado Pago tem chave Pix (sem ela o Pix nem é
      // gerado), e o teste de conexão não consegue provar isso — então o
      // Início não diz "Pix configurado". O passo a passo da chave Pix mora
      // junto do "Testar conexão" (MercadoPagoSection).
      rotuloFeito: pixOk
        ? "Chaves do Mercado Pago salvas"
        : "Pagamento na entrega ativo — revise as opções",
      rotuloPendente: recebeAConfirmar
        ? "Confirmar como você recebe"
        : "Configurar como você recebe",
      ...(recebeAConfirmar && {
        aConfirmar: recebeAConfirmar,
        enquantoNaoConfirmar: ENQUANTO_NAO_CONFIRMAR_O_PAGAMENTO,
      }),
      estado: estados.recebe,
      destino: "admin-settings",
    },
    {
      chave: "entrega",
      rotulo: "Como você entrega",
      rotuloFeito: "Entrega configurada",
      // Com CEP mas alcance curto, o que falta não é "configurar a entrega":
      // é a lojista CONFIRMAR até onde ela vale — "só perto da loja" é uma
      // resposta tão boa quanto "em mais lugares" (a tela de Frete, em "Entrega
      // na sua cidade", deixa dizer as duas).
      rotuloPendente: entregaAConfirmar
        ? "Confirmar como você entrega"
        : entregaAlcanceCurto
          ? "Confirmar até onde você entrega"
          : "Configurar a entrega",
      ...(entregaAConfirmar && {
        aConfirmar: entregaAConfirmar,
        enquantoNaoConfirmar: ENQUANTO_NAO_CONFIRMAR_A_ENTREGA,
      }),
      ...(entregaAlcanceCurto && {
        explicacaoPendente: entregaNaoConfirmada
          ? textoDaEntregaAlcanceCurtoNaoConfirmada(entregaPrefixo)
          : entregaPrefixo
            ? `Hoje você entrega só em CEPs que começam com ${entregaPrefixo}`
            : "Hoje você entrega só perto da loja",
      }),
      estado: estados.entrega,
      destino: "admin-shipping",
    },
    {
      chave: "produto",
      rotulo: "Primeiro produto",
      rotuloFeito: "Pelo menos 1 produto ativo à venda",
      rotuloPendente: produtoSemEstoque
        ? "Repor o estoque de um produto"
        : produtosOcultos > 0
          ? `Conferir e ativar ${umOculto ? "o produto oculto" : "os produtos ocultos"}`
          : "Cadastrar um produto ativo",
      ...(produtoSemEstoque && {
        explicacaoPendente: "Seus produtos ativos estão sem estoque",
      }),
      ...(!produtoSemEstoque &&
        produtosOcultos > 0 && {
          explicacaoPendente: `Você tem ${produtosOcultos} ${umOculto ? "produto oculto" : "produtos ocultos"}. Confira o preço e toque em Ativar.`,
        }),
      estado: estados.produto,
      destino: "admin-products",
    },
  ];
}

/**
 * O primeiro passo PENDENTE, ou `null` com tudo pronto. Passo `carregando`
 * não é pendência (ainda não se sabe) e não vira "próximo passo".
 */
export function proximoPasso(
  passos: readonly PassoDaLoja[],
): PassoDaLoja | null {
  return passos.find((passo) => passo.estado === "pendente") ?? null;
}

/** "4 de 6 prontos": `carregando` não conta como pronto. */
export function contagemDosPassos(passos: readonly PassoDaLoja[]): {
  readonly feitos: number;
  readonly total: 6;
} {
  return {
    feitos: passos.filter((passo) => passo.estado === "feito").length,
    total: 6,
  };
}
