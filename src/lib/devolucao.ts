/**
 * DEVOLUÇÃO/TROCA — regras PURAS do front (sem rede, sem React).
 *
 * Contrato: `docs/superpowers/plans/2026-09-26-painel-cartao-e-devolucoes.md`
 * (seção "Devoluções") e a migration
 * `20261175000000_a_devolucao_nasce_no_pedido.sql`. O SERVIDOR decide tipo,
 * prazo, métodos e valores; aqui só se espelha o que a tela precisa para não
 * oferecer um caminho que a RPC vai recusar — e, quando ela recusa mesmo
 * assim, a mensagem dela aparece como veio (é pt-BR escrita para o leigo).
 *
 * Os rótulos moram em `Map` (e não em objeto indexado por chave dinâmica)
 * pela mesma razão do resto do painel: `security/detect-object-injection`.
 */
import {
  FUSO_DA_LOJA,
  anoNoFusoDaLoja,
  dataNoFusoDaLoja,
  formatarDataHoraBrasilia,
} from "@/lib/data-da-loja";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { formatCurrency, reaisComVirgula } from "@/lib/utils";
import type {
  AtorDoEvento,
  CondicaoItemDevolvido,
  ContagemPorStatus,
  DevolucaoDetalhe,
  ElegibilidadeDevolucao,
  EventoDevolucao,
  ItemDevolvido,
  ItemElegivel,
  JanelasDeDevolucao,
  LinhaDevolucaoAdmin,
  ListaDevolucoesAdmin,
  MetodoDevolucao,
  ModalidadeDevolucao,
  MotivoDevolucao,
  PedidoDaDevolucao,
  PoliticaDevolucao,
  PrazosDeDevolucao,
  ResolucaoDevolucao,
  ResultadoConclusao,
  ResultadoDeStatus,
  ResultadoEtiquetaReversa,
  ResultadoLiberacaoVinculo,
  ResultadoSolicitacao,
  ResumoDevolucao,
  StatusDevolucao,
  TipoDevolucao,
} from "@/types/devolucao";

// ---------------------------------------------------------------------------
// Vocabulário fechado (os CHECKs do banco)
// ---------------------------------------------------------------------------

/** Ordem dos chips do painel: primeiro o que pede ação, depois os finais. */
export const STATUS_EM_ORDEM: readonly StatusDevolucao[] = [
  "solicitada",
  "aprovada",
  "em_transito",
  "recebida",
  "concluida",
  "recusada",
  "cancelada",
  "reprovada",
];

/** Os quatro estados em andamento (o índice único do banco usa os mesmos). */
export const STATUS_ABERTOS = [
  "solicitada",
  "aprovada",
  "em_transito",
  "recebida",
] as const satisfies readonly StatusDevolucao[];

const estadosAbertos: readonly StatusDevolucao[] = STATUS_ABERTOS;

const TIPOS: readonly TipoDevolucao[] = ["arrependimento", "vicio", "troca"];

/** Motivos de PROBLEMA no produto — viram tipo `vicio` no servidor. */
export const MOTIVOS_DE_PROBLEMA: readonly MotivoDevolucao[] = [
  "defeito",
  "avariado_no_transporte",
  "produto_errado",
  "faltando_peca",
  "diferente_do_anuncio",
];

/** Os motivos agrupados como o cliente pensa neles. */
export const GRUPOS_DE_MOTIVO: ReadonlyArray<{
  titulo: string;
  motivos: readonly MotivoDevolucao[];
}> = [
  {
    titulo: "Não serviu / mudei de ideia",
    motivos: [
      "tamanho_pequeno",
      "tamanho_grande",
      "nao_gostei",
      "cor_diferente",
      "desisti",
    ],
  },
  { titulo: "Problema com o produto", motivos: MOTIVOS_DE_PROBLEMA },
  { titulo: "Outro", motivos: ["outro"] },
];

const MOTIVOS: readonly MotivoDevolucao[] = GRUPOS_DE_MOTIVO.flatMap(
  (grupo) => grupo.motivos,
);

const RESOLUCOES: readonly ResolucaoDevolucao[] = [
  "reembolso",
  "troca",
  "vale",
];

export const METODOS_LOCAIS: readonly MetodoDevolucao[] = [
  "entrega_na_loja",
  "coleta",
];
export const METODOS_NACIONAIS: readonly MetodoDevolucao[] = [
  "etiqueta_reversa",
  "envio_proprio",
];
const METODOS: readonly MetodoDevolucao[] = [
  ...METODOS_LOCAIS,
  ...METODOS_NACIONAIS,
];

export const CONDICOES: readonly CondicaoItemDevolvido[] = [
  "nova",
  "usada",
  "danificada",
  "ausente",
];

const ATORES: readonly AtorDoEvento[] = ["cliente", "loja", "sistema"];

/** Limites do bucket `devolucoes` e da RPC. */
export const MAXIMO_DE_FOTOS = 6;
export const TAMANHO_MAXIMO_DA_FOTO = 5 * 1024 * 1024;
export const TIPOS_DE_FOTO: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

/** Mínimos legais que o painel não deixa o lojista furar (CHECK do banco). */
export const MINIMO_ARREPENDIMENTO_DIAS = 7;
export const MINIMO_VICIO_DIAS = 30;

// ---------------------------------------------------------------------------
// Rótulos pt-BR
// ---------------------------------------------------------------------------

const ROTULO_STATUS = new Map<StatusDevolucao, string>([
  ["solicitada", "Solicitada"],
  ["aprovada", "Aprovada"],
  ["recusada", "Recusada"],
  ["cancelada", "Cancelada"],
  ["em_transito", "A caminho"],
  ["recebida", "Recebida"],
  ["concluida", "Concluída"],
  ["reprovada", "Reprovada"],
]);

const ROTULO_STATUS_PLURAL = new Map<StatusDevolucao, string>([
  ["solicitada", "Solicitadas"],
  ["aprovada", "Aprovadas"],
  ["recusada", "Recusadas"],
  ["cancelada", "Canceladas"],
  ["em_transito", "A caminho"],
  ["recebida", "Recebidas"],
  ["concluida", "Concluídas"],
  ["reprovada", "Reprovadas"],
]);

const TITULO_STATUS_CLIENTE = new Map<StatusDevolucao, string>([
  ["solicitada", "Pedido de devolução enviado"],
  ["aprovada", "Devolução aprovada"],
  ["recusada", "Devolução não aprovada"],
  ["cancelada", "Devolução cancelada"],
  ["em_transito", "Produto a caminho da loja"],
  ["recebida", "A loja recebeu o produto"],
  ["concluida", "Devolução concluída"],
  ["reprovada", "Produto não aceito na inspeção"],
]);

const ROTULO_TIPO = new Map<TipoDevolucao, string>([
  ["arrependimento", "Arrependimento"],
  ["vicio", "Problema no produto"],
  ["troca", "Troca"],
]);

const ROTULO_MOTIVO = new Map<MotivoDevolucao, string>([
  ["tamanho_pequeno", "Ficou pequeno"],
  ["tamanho_grande", "Ficou grande"],
  ["nao_gostei", "Não gostei"],
  ["cor_diferente", "A cor é diferente do esperado"],
  ["desisti", "Desisti da compra"],
  ["defeito", "Veio com defeito"],
  ["avariado_no_transporte", "Chegou danificado"],
  ["produto_errado", "Recebi o produto errado"],
  ["faltando_peca", "Está faltando peça ou item"],
  ["diferente_do_anuncio", "Diferente do anúncio"],
  ["outro", "Outro motivo"],
]);

// No painel quem lê é a lojista, inclusive o que ela mesma registrou: os
// motivos que falam como a cliente ficam neutros. Os demais valem para os dois.
const ROTULO_MOTIVO_NA_LOJA = new Map<MotivoDevolucao, string>([
  ["nao_gostei", "Não agradou"],
  ["cor_diferente", "Cor diferente do esperado"],
  ["desisti", "Desistência da compra"],
  ["produto_errado", "Produto errado"],
  ["faltando_peca", "Falta peça ou item"],
]);

const ROTULO_RESOLUCAO = new Map<ResolucaoDevolucao, string>([
  ["reembolso", "Reembolso"],
  ["troca", "Troca"],
  ["vale", "Vale-troca"],
]);

const EXPLICACAO_RESOLUCAO = new Map<ResolucaoDevolucao, string>([
  [
    "reembolso",
    "A loja devolve o valor a você; a forma depende do pagamento e pode ser combinada com a loja.",
  ],
  ["troca", "A loja entrega outro tamanho, cor ou produto equivalente."],
  ["vale", "A loja combina com você um vale para usar em outra compra nela."],
]);

const ROTULO_METODO = new Map<MetodoDevolucao, string>([
  ["entrega_na_loja", "Entregar na loja"],
  ["coleta", "Coleta no endereço do pedido"],
  ["etiqueta_reversa", "Código de postagem dos Correios"],
  ["envio_proprio", "Eu mesmo envio"],
]);

const EXPLICACAO_METODO = new Map<MetodoDevolucao, string>([
  ["entrega_na_loja", "Você leva o produto até a loja."],
  [
    "coleta",
    "A loja combina um horário e busca o produto no endereço de entrega do pedido.",
  ],
  [
    "etiqueta_reversa",
    "A loja gera um código de postagem dos Correios, você leva o pacote a uma agência.",
  ],
  [
    "envio_proprio",
    "Você posta e informa o código de rastreio. O frete de volta não é devolvido sozinho: guarde o comprovante e combine com a loja.",
  ],
]);

// Mesma regra para a forma de devolver: no painel, o "eu" e o "você" do texto
// da cliente passariam a ser a lojista. O que já fala "a loja" vale para os dois.
const ROTULO_METODO_NA_LOJA = new Map<MetodoDevolucao, string>([
  ["envio_proprio", "Envio pelo cliente"],
]);

const EXPLICACAO_METODO_NA_LOJA = new Map<MetodoDevolucao, string>([
  ["entrega_na_loja", "O cliente leva o produto até a loja."],
  [
    "envio_proprio",
    "O cliente posta e informa o código de rastreio. O frete de volta não é devolvido sozinho: o cliente guarda o comprovante e combina com você.",
  ],
]);

const ROTULO_CONDICAO = new Map<CondicaoItemDevolvido, string>([
  ["nova", "Nova, sem uso"],
  ["usada", "Usada"],
  ["danificada", "Danificada"],
  ["ausente", "Não veio"],
]);

const ROTULO_MODALIDADE = new Map<ModalidadeDevolucao, string>([
  ["local", "Local"],
  ["nacional", "Correios ou transportadora"],
]);

const ROTULO_ATOR = new Map<AtorDoEvento, string>([
  ["cliente", "Cliente"],
  ["loja", "Loja"],
  ["sistema", "Sistema"],
]);

export const rotuloStatus = (s: StatusDevolucao) => ROTULO_STATUS.get(s) ?? s;
export const rotuloStatusPlural = (s: StatusDevolucao) =>
  ROTULO_STATUS_PLURAL.get(s) ?? s;
export const tituloDoStatusParaCliente = (s: StatusDevolucao) =>
  TITULO_STATUS_CLIENTE.get(s) ?? rotuloStatus(s);
export const rotuloTipo = (t: TipoDevolucao) => ROTULO_TIPO.get(t) ?? t;
export const rotuloMotivo = (m: MotivoDevolucao) => ROTULO_MOTIVO.get(m) ?? m;
export const rotuloMotivoNaLoja = (m: MotivoDevolucao) =>
  ROTULO_MOTIVO_NA_LOJA.get(m) ?? rotuloMotivo(m);
export const rotuloResolucao = (r: ResolucaoDevolucao) =>
  ROTULO_RESOLUCAO.get(r) ?? r;
export const explicacaoResolucao = (r: ResolucaoDevolucao) =>
  EXPLICACAO_RESOLUCAO.get(r) ?? "";
export const rotuloMetodo = (m: MetodoDevolucao) => ROTULO_METODO.get(m) ?? m;
export const explicacaoMetodo = (m: MetodoDevolucao) =>
  EXPLICACAO_METODO.get(m) ?? "";
export const rotuloMetodoNaLoja = (m: MetodoDevolucao) =>
  ROTULO_METODO_NA_LOJA.get(m) ?? rotuloMetodo(m);
export const explicacaoMetodoNaLoja = (m: MetodoDevolucao) =>
  EXPLICACAO_METODO_NA_LOJA.get(m) ?? explicacaoMetodo(m);
export const rotuloCondicao = (c: CondicaoItemDevolvido) =>
  ROTULO_CONDICAO.get(c) ?? c;
export const rotuloModalidade = (m: ModalidadeDevolucao) =>
  ROTULO_MODALIDADE.get(m) ?? m;
export const rotuloAtor = (a: AtorDoEvento) => ROTULO_ATOR.get(a) ?? a;

/** Cor por status (status é sempre cor + texto, nunca só cor). */
export type TomDoStatus = "atencao" | "andamento" | "sucesso" | "negativo";
const TOM_DO_STATUS = new Map<StatusDevolucao, TomDoStatus>([
  ["solicitada", "atencao"],
  ["aprovada", "andamento"],
  ["em_transito", "andamento"],
  ["recebida", "andamento"],
  ["concluida", "sucesso"],
  ["recusada", "negativo"],
  ["cancelada", "negativo"],
  ["reprovada", "negativo"],
]);
export const tomDoStatus = (s: StatusDevolucao): TomDoStatus =>
  TOM_DO_STATUS.get(s) ?? "andamento";

export const ehStatusAberto = (s: StatusDevolucao) =>
  estadosAbertos.includes(s);

export const ehMotivoDeProblema = (m: MotivoDevolucao | null | undefined) =>
  !!m && MOTIVOS_DE_PROBLEMA.includes(m);

// ---------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------

export const formatarReais = (valor: number) => formatCurrency(valor);

export { reaisComVirgula };

/** Centavos inteiros antes de somar — `0.1 + 0.2` não pode virar dinheiro. */
export const paraCentavos = (valor: number) => Math.round(valor * 100);

const RE_DIA = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `YYYY-MM-DD` → `dd/mm/aaaa` SEM passar por `Date`: a data do banco já está
 * no fuso da loja, e `new Date("2026-09-30")` é meia-noite UTC — que em
 * Brasília ainda é dia 29.
 */
export function formatarDia(dia: string | null | undefined): string {
  if (!dia) return "";
  const m = RE_DIA.exec(dia);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const data = new Date(dia);
  if (Number.isNaN(data.getTime())) return "";
  // Carimbo de data/hora (`created_at`): o dia é o do calendário da loja, não
  // o do fuso do aparelho (12/11 22h30 em Brasília é 13/11 em UTC).
  return dataNoFusoDaLoja(data);
}

/** `YYYY-MM-DD` → `dd/mm`. */
export function formatarDiaCurto(dia: string | null | undefined): string {
  const completo = formatarDia(dia);
  return completo ? completo.slice(0, 5) : "";
}

/**
 * `YYYY-MM-DD` (ou ISO) → `dd/mm` no mesmo ano do calendário da loja
 * (Brasília), ou `dd/mm/aaaa` quando o ano difere do atual.
 */
export function formatarDiaDoPrazoCurto(
  dia: string | null | undefined,
  agora: Date = new Date(),
): string {
  const completo = formatarDia(dia);
  if (!completo) return "";
  if (Number.isNaN(agora.getTime())) return completo;
  return completo.slice(6, 10) === anoNoFusoDaLoja(agora)
    ? completo.slice(0, 5)
    : completo;
}

/** Instante ISO → `dd/mm/aaaa, hh:mm` no relógio do aparelho. */
export function formatarDataHora(iso: string | null | undefined): string {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  return data.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Dias corridos de `hoje` até `dia` (`YYYY-MM-DD`), com `hoje` lido no
 * calendário da loja: às 22h de 30/11 em Brasília um aparelho em UTC já está
 * em 01/12 e dizia "venceu ontem" para o prazo que vence hoje.
 */
export function diasAte(dia: string, hoje: Date): number | null {
  const m = RE_DIA.exec(dia);
  if (!m || Number.isNaN(hoje.getTime())) return null;
  const h = RE_DIA.exec(
    hoje.toLocaleDateString("sv-SE", { timeZone: FUSO_DA_LOJA }),
  );
  if (!h) return null;
  const alvo = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const base = Date.UTC(Number(h[1]), Number(h[2]) - 1, Number(h[3]));
  return Math.round((alvo - base) / 86_400_000);
}

/** "vence hoje", "faltam 3 dias", "venceu há 2 dias". */
export function textoDoPrazo(dia: string, hoje: Date): string {
  const dias = diasAte(dia, hoje);
  if (dias === null) return "";
  if (dias === 0) return "vence hoje";
  if (dias === 1) return "vence amanhã";
  if (dias > 1) return `faltam ${dias} dias`;
  if (dias === -1) return "venceu ontem";
  return `venceu há ${-dias} dias`;
}

/**
 * `prazo_ate` é o limite para o CLIENTE pedir a devolução (entrega + prazo);
 * o servidor só aceita o pedido dentro dele. Por isso o que importa é o DIA em
 * que o pedido foi feito (calendário da loja), nunca "hoje". `null` quando
 * alguma das datas não é legível.
 */
export function pedidoDentroDoPrazo(
  criadaEm: string,
  prazoAte: string,
): boolean | null {
  const quando = new Date(criadaEm);
  if (Number.isNaN(quando.getTime()) || !RE_DIA.test(prazoAte)) return null;
  const dia = quando.toLocaleDateString("sv-SE", {
    timeZone: "America/Sao_Paulo",
  });
  return dia <= prazoAte;
}

/**
 * Idade de um pedido de devolução em DIAS DO CALENDÁRIO da loja (para o
 * painel): pedido às 22h de ontem e visto às 9h de hoje é "há 1 dia", não
 * "hoje" (só 11h corridas).
 */
export function idadeEmDias(iso: string, agora: Date): number | null {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime()) || Number.isNaN(agora.getTime())) {
    return null;
  }
  const diaDe = (quando: Date) => {
    const m = RE_DIA.exec(
      quando.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }),
    );
    return m
      ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
      : Number.NaN;
  };
  const dias = Math.round((diaDe(agora) - diaDe(data)) / 86_400_000);
  return Number.isNaN(dias) ? null : Math.max(0, dias);
}

/** "hoje", "há 1 dia", "há 5 dias". */
export function textoDaIdade(iso: string, agora: Date): string {
  const dias = idadeEmDias(iso, agora);
  if (dias === null) return "";
  if (dias === 0) return "hoje";
  return dias === 1 ? "há 1 dia" : `há ${dias} dias`;
}

// ---------------------------------------------------------------------------
// Regras do pedido do cliente (espelho do `solicitar_devolucao`)
// ---------------------------------------------------------------------------

/**
 * O tipo que o SERVIDOR vai decidir para este motivo, dadas as janelas
 * abertas — `null` quando nenhuma janela cobre o motivo (a RPC recusaria).
 */
export function tipoPrevisto(
  motivo: MotivoDevolucao,
  janelas: JanelasDeDevolucao,
): TipoDevolucao | null {
  if (ehMotivoDeProblema(motivo)) return janelas.vicio ? "vicio" : null;
  if (janelas.arrependimento) return "arrependimento";
  if (janelas.troca) return "troca";
  return null;
}

/**
 * O aviso das categorias "sem troca", ANTES do envio. O banco
 * (`solicitar_devolucao`) só confere `categorias_sem_troca` quando o pedido é
 * TROCA de política (fora da desistência e sem defeito). Desde a
 * 20261684000000 ele recusa um item só se o produto estava numa categoria sem
 * troca na data da COMPRA (pela lista daquela data) E está numa hoje
 * (`devolucao__produto_sem_troca`). A tela só tem a lista e a categoria de
 * hoje, então o aviso diz "pode ser recusado": quem decide é o banco, item a
 * item. Na desistência e no defeito a categoria não conta: sem aviso.
 */
export function avisoDasCategoriasSemTroca(
  tipo: TipoDevolucao | null,
  politica: Pick<PoliticaDevolucao, "categorias_sem_troca">,
): string | null {
  if (tipo !== "troca") return null;
  const categorias = politica.categorias_sem_troca
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  if (categorias.length === 0) return null;
  if (categorias.length === 1) {
    return `A loja não troca por tamanho ou gosto produtos da categoria ${categorias[0]}. Se algum item escolhido for dela, o pedido pode ser recusado.`;
  }
  const lista = `${categorias.slice(0, -1).join(", ")} e ${categorias[categorias.length - 1]}`;
  return `A loja não troca por tamanho ou gosto produtos das categorias ${lista}. Se algum item escolhido for de uma delas, o pedido pode ser recusado.`;
}

/**
 * Por que um motivo está indisponível (texto curto para a opção). O servidor
 * só calcula `troca_ate` quando a loja faz troca por gosto, e abre o
 * arrependimento (`arrependimento_ate`) em toda compra online: sem
 * `troca_ate` mas com `arrependimento_ate`, o que acabou foi a desistência;
 * sem nenhum dos dois (balcão), a loja simplesmente não faz troca por gosto.
 */
export function porqueMotivoIndisponivel(
  motivo: MotivoDevolucao,
  prazos: Pick<PrazosDeDevolucao, "troca_ate" | "arrependimento_ate">,
): string {
  if (ehMotivoDeProblema(motivo)) {
    return "O prazo para reclamar de problema no produto terminou.";
  }
  if (prazos.troca_ate) return "O prazo para troca ou arrependimento terminou.";
  if (prazos.arrependimento_ate) {
    return "O prazo para desistir da compra terminou.";
  }
  return "A loja não faz troca por tamanho ou gosto.";
}

/** Endereço para mandar o pacote: o da política, senão o da loja. */
export function enderecoParaDevolver(
  politica: Pick<PoliticaDevolucao, "endereco_devolucao">,
  enderecoDaLoja: string | null | undefined,
): string | null {
  return politica.endereco_devolucao?.trim() || enderecoDaLoja?.trim() || null;
}

/**
 * As resoluções que a RPC aceita para o motivo escolhido:
 * - problema (vício): reembolso e troca são direito (CDC art. 18); vale só
 *   se a loja trabalha com vale;
 * - arrependimento: reembolso sempre (art. 49); troca e vale pela política;
 * - troca de política (fora do arrependimento): só troca ou vale.
 */
export function resolucoesPermitidas(
  motivo: MotivoDevolucao | null,
  janelas: JanelasDeDevolucao,
  politica: Pick<PoliticaDevolucao, "aceita_troca" | "aceita_vale">,
): ResolucaoDevolucao[] {
  if (!motivo) return [];
  const tipo = tipoPrevisto(motivo, janelas);
  if (!tipo) return [];
  const saida: ResolucaoDevolucao[] = [];
  if (tipo !== "troca") saida.push("reembolso");
  if (tipo === "vicio" || politica.aceita_troca) saida.push("troca");
  if (politica.aceita_vale) saida.push("vale");
  return saida;
}

export function fotosObrigatorias(
  motivo: MotivoDevolucao | null,
  politica: Pick<PoliticaDevolucao, "exige_fotos_vicio">,
): boolean {
  return ehMotivoDeProblema(motivo) && politica.exige_fotos_vicio;
}

/** Quantidades escolhidas por `order_item_id` (só as maiores que zero). */
export type SelecaoDeItens = ReadonlyMap<string, number>;

/**
 * A seleção que a cliente marcou, conferida com a disponibilidade de AGORA:
 * item que já não está na lista ou já não tem o que devolver sai, e a
 * quantidade nunca passa do que ainda pode voltar. A lista da folha só mostra
 * item com `disponivel > 0`; sem esta conferência o item que sumiu continuava
 * preso na seleção, invisível e sem como desmarcar, e o servidor recusava o
 * envio inteiro por causa dele. Devolve a MESMA referência quando nada muda.
 */
export function selecaoPossivel(
  itens: readonly ItemElegivel[],
  selecao: SelecaoDeItens,
): SelecaoDeItens {
  const disponivelPorItem = new Map(
    itens.map((item) => [item.order_item_id, item.disponivel]),
  );
  let mudou = false;
  const conferida = new Map<string, number>();
  for (const [id, qtd] of selecao) {
    const disponivel = disponivelPorItem.get(id) ?? 0;
    const limitada = Math.min(qtd, disponivel);
    if (limitada !== qtd) mudou = true;
    if (limitada > 0) conferida.set(id, limitada);
  }
  return mudou ? conferida : selecao;
}

export function valorDaSelecao(
  itens: readonly ItemElegivel[],
  selecao: SelecaoDeItens,
): number {
  let centavos = 0;
  for (const item of itens) {
    const qtd = selecao.get(item.order_item_id) ?? 0;
    if (qtd > 0) centavos += qtd * paraCentavos(item.valor_unitario);
  }
  return centavos / 100;
}

/**
 * Quanto do `valor_itens` da devolução (em centavos, o do SERVIDOR) cabe aos itens que a lojista marcou "Não veio".
 *
 * Com cupom, o servidor fecha o valor da linha numa conta só (20261405400000): 3 x R$ 50,00 com cupom de R$ 2,00 valem R$ 148,00,
 * mas cada item guarda o preço de UMA unidade arredondado (R$ 49,33), e `quantidade x preço` soma R$ 147,99. Descontar essa soma
 * solta do valor do servidor deixava R$ 0,01 de "reembolso" quando TUDO não veio (e um centavo a mais ou a menos nos casos
 * parciais). Por isso o desconto é a PARTE dos itens ausentes no total das linhas, aplicada ao valor do servidor: tudo ausente
 * desconta o valor inteiro; sem cupom a parte é exatamente `quantidade x preço` (o total das linhas é o próprio valor).
 */
export function centavosDosItensQueNaoVieram(
  centavosDosItens: number,
  itens: readonly { quantidade: number; valor_unitario: number }[],
  ausentes: readonly { quantidade: number; valor_unitario: number }[],
): number {
  if (ausentes.length === 0 || centavosDosItens <= 0) return 0;
  if (ausentes.length >= itens.length) return centavosDosItens;
  const soma = (
    linhas: readonly { quantidade: number; valor_unitario: number }[],
  ) =>
    linhas.reduce(
      (total, item) =>
        total + item.quantidade * paraCentavos(item.valor_unitario),
      0,
    );
  const totalDasLinhas = soma(itens);
  if (totalDasLinhas <= 0) return 0;
  return Math.min(
    centavosDosItens,
    Math.round((centavosDosItens * soma(ausentes)) / totalDasLinhas),
  );
}

/**
 * Quanto do `valor_itens` da devolução (em centavos, o do SERVIDOR) cabe a cada linha, na ordem de `itens`.
 *
 * Com cupom, `quantidade x preço` de uma linha não é o que o servidor devolve por ela (mesma razão de
 * `centavosDosItensQueNaoVieram`): 30 x R$ 3,33 com cupom de 10% guarda R$ 3,00 por unidade (R$ 90,00), e o servidor grava
 * R$ 89,91. Aqui o valor do servidor é repartido na proporção de `quantidade x preço` de cada linha pelo método do maior
 * resto: cada linha leva a parte inteira dela e os centavos que sobram vão, um a um, para as de maior resto (empate: a
 * primeira). As linhas somam exatamente o valor do servidor; sem cupom, a parte é o próprio `quantidade x preço`.
 * Conta em BigInt: valor x peso passa do inteiro seguro do JavaScript em pedido grande.
 */
export function centavosDeCadaLinha(
  centavosDosItens: number,
  itens: readonly { quantidade: number; valor_unitario: number }[],
): number[] {
  const pesos = itens.map((item) =>
    BigInt(
      Math.max(
        Math.round(item.quantidade * paraCentavos(item.valor_unitario)),
        0,
      ),
    ),
  );
  const totalDasLinhas = pesos.reduce((total, peso) => total + peso, 0n);
  if (centavosDosItens <= 0 || totalDasLinhas <= 0n) return pesos.map(() => 0);
  const valor = BigInt(Math.round(centavosDosItens));
  const linhas = pesos.map((peso, ordem) => ({
    ordem,
    parte: (valor * peso) / totalDasLinhas,
    resto: (valor * peso) % totalDasLinhas,
  }));
  let sobra = valor - linhas.reduce((total, linha) => total + linha.parte, 0n);
  const porMaiorResto = [...linhas].sort((a, b) =>
    a.resto === b.resto ? a.ordem - b.ordem : a.resto > b.resto ? -1 : 1,
  );
  for (const linha of porMaiorResto) {
    if (sobra <= 0n) break;
    linha.parte += 1n;
    sobra -= 1n;
  }
  return linhas.map((linha) => Number(linha.parte));
}

/**
 * Arrependimento e defeito devolvem também o frete de ida quando o pedido
 * volta INTEIRO (CDC art. 49, parágrafo único) — mesma conta do servidor:
 * o que já voltou em DINHEIRO + o que vai agora cobre o pedido todo. Troca e
 * vale-troca não devolvem dinheiro e não contam (20261658000000): a conta usa
 * `ja_reembolsada`, não `ja_devolvida` (que inclui a troca). Banco sem o campo
 * (antes da migration) cai em `ja_devolvida`, a regra antiga do servidor antigo.
 */
export function devolveFreteDeIda(
  tipo: TipoDevolucao | null,
  itens: readonly ItemElegivel[],
  selecao: SelecaoDeItens,
): boolean {
  if (tipo !== "arrependimento" && tipo !== "vicio") return false;
  let total = 0;
  let coberto = 0;
  for (const item of itens) {
    total += item.quantidade;
    coberto +=
      (item.ja_reembolsada ?? item.ja_devolvida) +
      (selecao.get(item.order_item_id) ?? 0);
  }
  return total > 0 && coberto >= total;
}

export function erroDosItens(selecao: SelecaoDeItens): string | null {
  for (const qtd of selecao.values()) if (qtd > 0) return null;
  return "Escolha ao menos um item para devolver.";
}

export function erroDoMotivo(args: {
  motivo: MotivoDevolucao | null;
  detalhe: string;
  quantidadeDeFotos: number;
  janelas: JanelasDeDevolucao;
  prazos: Pick<PrazosDeDevolucao, "troca_ate" | "arrependimento_ate">;
  politica: Pick<PoliticaDevolucao, "exige_fotos_vicio">;
}): string | null {
  const { motivo, detalhe, quantidadeDeFotos, janelas, prazos, politica } =
    args;
  if (!motivo) return "Escolha o motivo da devolução.";
  if (!tipoPrevisto(motivo, janelas)) {
    return porqueMotivoIndisponivel(motivo, prazos);
  }
  if (motivo === "outro" && !nomeTemConteudoVisivel(detalhe)) {
    return "Conte em poucas palavras o motivo da devolução.";
  }
  if (detalhe.length > 1000) return "Use no máximo 1000 caracteres.";
  if (fotosObrigatorias(motivo, politica) && quantidadeDeFotos === 0) {
    return "Envie ao menos uma foto do problema no produto.";
  }
  if (quantidadeDeFotos > MAXIMO_DE_FOTOS) return "Envie no máximo 6 fotos.";
  return null;
}

export function erroDaResolucao(args: {
  resolucao: ResolucaoDevolucao | null;
  metodo: MetodoDevolucao | null;
  permitidas: readonly ResolucaoDevolucao[];
  metodos: readonly MetodoDevolucao[];
}): string | null {
  const { resolucao, metodo, permitidas, metodos } = args;
  if (!resolucao || !permitidas.includes(resolucao)) {
    return "Escolha como prefere resolver.";
  }
  if (!metodo || !metodos.includes(metodo)) {
    return "Escolha como o produto volta para a loja.";
  }
  return null;
}

/** Extensão do arquivo no bucket pelo MIME (o bucket aceita jpeg/png/webp). */
export function extensaoDaFoto(mime: string): "jpg" | "png" | "webp" {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

/** `<uid>/<order_id>/<uuid>.<ext>` — a policy só deixa gravar na pasta do uid. */
export function caminhoDaFoto(
  userId: string,
  orderId: string,
  uuid: string,
  mime: string,
): string {
  return `${userId}/${orderId}/${uuid}.${extensaoDaFoto(mime)}`;
}

// ---------------------------------------------------------------------------
// Ações permitidas por status
// ---------------------------------------------------------------------------

export type AcaoDoCliente = "cancelar" | "informar_envio";

/**
 * Espelho EXATO do guard de `cancelar_devolucao` (20261179000000, a definição
 * vigente): nos status que a RPC aceita cancelar (solicitada e aprovada), um
 * vínculo REAL do Melhor Envio (`me_reverse_id` que não é o token de reserva
 * `reservando:`) sem código de postagem é o que o servidor recusa com "Se
 * precisar cancelar, fale com a loja". A fase de reserva e o código já emitido
 * NÃO entram: aí o servidor deixa cancelar. O guard não olha o método de
 * retorno, e este espelho também não.
 */
export function cancelamentoDependeDaLoja(d: {
  status: StatusDevolucao;
  me_reverse_id?: string | null;
  codigo_postagem?: string | null;
}): boolean {
  return (
    (d.status === "solicitada" || d.status === "aprovada") &&
    !!d.me_reverse_id &&
    !d.me_reverse_id.startsWith("reservando:") &&
    !d.codigo_postagem
  );
}

/**
 * Espelho de `cancelar_devolucao` e `informar_envio_devolucao`. Na etiqueta
 * reversa o código de postagem JÁ É o rastreio dos Correios: o cliente só
 * informa o envio depois que a loja gerou o código (e manda o próprio
 * código, sem digitar nada). Com o vínculo real preso (ver
 * `cancelamentoDependeDaLoja`) o "cancelar" não é oferecido: o servidor o
 * recusaria depois da confirmação.
 */
export function acoesDoCliente(d: {
  status: StatusDevolucao;
  metodo_retorno: MetodoDevolucao;
  codigo_postagem?: string | null;
  me_reverse_id?: string | null;
}): AcaoDoCliente[] {
  const cancelar: AcaoDoCliente[] = cancelamentoDependeDaLoja(d)
    ? []
    : ["cancelar"];
  if (d.status === "solicitada") return cancelar;
  if (d.status !== "aprovada") return [];
  if (d.metodo_retorno === "envio_proprio")
    return ["informar_envio", ...cancelar];
  if (d.metodo_retorno === "etiqueta_reversa" && d.codigo_postagem) {
    return ["informar_envio", ...cancelar];
  }
  return cancelar;
}

export type AcaoDoLojista =
  | "aprovar"
  | "recusar"
  | "gerar_etiqueta"
  | "marcar_em_transito"
  | "marcar_recebida"
  | "concluir"
  | "reprovar";

/** Espelho da máquina de estados das RPCs `admin_devolucao_*`. */
export function acoesDoLojista(d: {
  status: StatusDevolucao;
  metodo_retorno: MetodoDevolucao;
  codigo_postagem?: string | null;
  etiqueta_url?: string | null;
}): AcaoDoLojista[] {
  switch (d.status) {
    case "solicitada":
      return ["aprovar", "recusar"];
    case "aprovada": {
      const acoes: AcaoDoLojista[] = [];
      // Achado A2 (revisão de risco de 26/09/2026): sem o código, é "gerar";
      // com o código mas sem o link da DC-e (R6 — a geração pode falhar
      // depois do pagamento), a ação continua ali como "buscar de novo" — a
      // edge já trata isso sem comprar de novo. Só some com os dois prontos.
      if (
        d.metodo_retorno === "etiqueta_reversa" &&
        (!d.codigo_postagem || !d.etiqueta_url)
      ) {
        acoes.push("gerar_etiqueta");
      }
      // Quem entrega na loja não fica "a caminho": chega no balcão.
      if (d.metodo_retorno !== "entrega_na_loja") {
        acoes.push("marcar_em_transito");
      }
      acoes.push("marcar_recebida");
      return acoes;
    }
    case "em_transito":
      return ["marcar_recebida"];
    case "recebida":
      return ["concluir", "reprovar"];
    default:
      return [];
  }
}

/**
 * Achado 1 (rodada 6b, revisão de risco pré-publicação): espelho do guard
 * "negar por padrão" de `admin_devolucao_liberar_vinculo_reverso`
 * (20261179000000) — decide quando o painel mostra a ação de destravar um
 * vínculo real preso sem código de postagem (edge que morreu no meio do
 * caminho, liberação automática que falhou nas duas tentativas, ou Sandbox
 * do Melhor Envio, que nunca gera o código da reversa). A fase de RESERVA
 * (`reservando:<epoch>:<uuid>`) NUNCA precisa disso — a própria edge relê o
 * status antes de vincular e desfaz sozinha se o cliente cancelar nessa
 * janela; código já emitido também não é "preso" (nada para destravar).
 */
export function podeLiberarVinculoReverso(d: {
  status: StatusDevolucao;
  metodo_retorno: MetodoDevolucao;
  me_reverse_id?: string | null;
  codigo_postagem?: string | null;
}): boolean {
  return (
    d.status === "aprovada" &&
    d.metodo_retorno === "etiqueta_reversa" &&
    !!d.me_reverse_id &&
    !d.me_reverse_id.startsWith("reservando:") &&
    !d.codigo_postagem
  );
}

/** Resoluções que o lojista pode escolher ao concluir. */
export function resolucoesDaConclusao(
  tipo: TipoDevolucao,
): ResolucaoDevolucao[] {
  return tipo === "troca" ? ["troca", "vale"] : ["reembolso", "troca", "vale"];
}

/** Reestocar por padrão só o que voltou novo; ausente nunca reestoca. */
export const reestocarPorPadrao = (c: CondicaoItemDevolvido) => c === "nova";

// ---------------------------------------------------------------------------
// Linha do tempo e instruções ao cliente
// ---------------------------------------------------------------------------

export type EstadoDaEtapa = "feita" | "atual" | "pendente" | "negativa";

export interface EtapaDaDevolucao {
  status: StatusDevolucao;
  rotulo: string;
  estado: EstadoDaEtapa;
}

const ROTULO_ETAPA = new Map<StatusDevolucao, string>([
  ["solicitada", "Solicitada"],
  ["aprovada", "Aprovada"],
  ["em_transito", "A caminho"],
  ["recebida", "Recebida"],
  ["concluida", "Concluída"],
  ["recusada", "Recusada"],
  ["cancelada", "Cancelada"],
  ["reprovada", "Reprovada"],
]);

export function etapasDaDevolucao(d: {
  status: StatusDevolucao;
  metodo_retorno: MetodoDevolucao;
  aprovada_em?: string | null;
  postada_em?: string | null;
}): EtapaDaDevolucao[] {
  const passaPorTransito =
    METODOS_NACIONAIS.includes(d.metodo_retorno) || !!d.postada_em;
  const caminho: StatusDevolucao[] = [
    "solicitada",
    "aprovada",
    ...(passaPorTransito ? (["em_transito"] as const) : []),
    "recebida",
    "concluida",
  ];
  const etapa = (s: StatusDevolucao, estado: EstadoDaEtapa) => ({
    status: s,
    rotulo: ROTULO_ETAPA.get(s) ?? s,
    estado,
  });

  const indice = caminho.indexOf(d.status);
  if (indice >= 0) {
    return caminho.map((s, i) =>
      etapa(
        s,
        i < indice || d.status === "concluida"
          ? "feita"
          : i === indice
            ? "atual"
            : "pendente",
      ),
    );
  }

  // Finais negativos: o caminho até onde chegou + a etapa que encerrou.
  let ultimaFeita: StatusDevolucao = "solicitada";
  if (d.status === "reprovada") ultimaFeita = "recebida";
  else if (d.status === "cancelada" && d.aprovada_em) ultimaFeita = "aprovada";
  const ate = caminho.indexOf(ultimaFeita);
  return [
    ...caminho.slice(0, ate + 1).map((s) => etapa(s, "feita")),
    etapa(d.status, "negativa"),
  ];
}

// Mesmo evento e prazo de supabase/functions/melhor-envio-etiqueta/index.ts.
export const NOTA_CODIGO_DE_POSTAGEM_GERADO =
  "Código de postagem dos Correios gerado (válido por 7 dias)";
const VALIDADE_DO_CODIGO_DE_POSTAGEM_MS = 7 * 24 * 60 * 60 * 1000;

// Texto que admin_devolucao_concluir grava ao concluir com vale desde a
// 20261175000000. O app não emite vale: a loja cria o vale fora do app.
// Preso por tests/front/devolucao-nota-do-vale-contrato.test.ts.
export const NOTA_VALE_GRAVADA_PELO_BANCO = "Vale-troca emitido";
export const NOTA_VALE_PARA_A_LOJA =
  "Resolvida com vale-troca (o vale é criado pela loja, fora do app)";

/** Nota do evento como o histórico do painel mostra: o "Vale-troca emitido"
 *  do banco vira o que de fato aconteceu, e valores saem em reais. */
export function notaDoEventoParaLoja(
  evento: Pick<EventoDevolucao, "para_status" | "ator" | "nota">,
): string | null {
  if (!evento.nota) return null;
  if (
    evento.ator === "loja" &&
    evento.para_status === "concluida" &&
    evento.nota.trim() === NOTA_VALE_GRAVADA_PELO_BANCO
  ) {
    return NOTA_VALE_PARA_A_LOJA;
  }
  return reaisComVirgula(evento.nota);
}

function fimDaValidadeDoCodigo(
  eventos: readonly EventoDevolucao[] = [],
): number | null {
  let ultimaGeracao: number | null = null;
  for (const evento of eventos) {
    if (evento.nota !== NOTA_CODIGO_DE_POSTAGEM_GERADO) continue;
    const geradoEm = Date.parse(evento.created_at);
    if (!Number.isFinite(geradoEm)) return null;
    if (ultimaGeracao === null || geradoEm > ultimaGeracao) {
      ultimaGeracao = geradoEm;
    }
  }
  return ultimaGeracao === null
    ? null
    : ultimaGeracao + VALIDADE_DO_CODIGO_DE_POSTAGEM_MS;
}

const TEXTO_REEMBOLSO_CONFIRMANDO_CLIENTE =
  "A loja está confirmando sua devolução com o Mercado Pago.";

/**
 * "Registrei errado" (20261718000000): a devolução está cancelada e quem
 * cancelou foi a LOJA (ator do evento). A cliente cancelando grava `cliente`.
 */
export function foiDesfeitaPelaLoja(
  d: Pick<DevolucaoDetalhe, "status"> &
    Partial<Pick<DevolucaoDetalhe, "eventos">>,
): boolean {
  return (
    d.status === "cancelada" &&
    (d.eventos ?? []).some(
      (e) => e.para_status === "cancelada" && e.ator === "loja",
    )
  );
}

/**
 * O que o cliente faz agora (ou o que está acontecendo), em uma frase.
 *
 * `statusDoReembolso` (lote R1, 15/10/2026): o status da linha de
 * `order_refunds` desta devolução. Só `"concluido"` deixa dizer "liberado";
 * "falhou" e "recusado" avisam que não foi concluído e orientam falar com a
 * loja; em andamento ou ainda não lido (`null`) diz que a loja está
 * confirmando. Antes a frase afirmava "liberado" assim que a devolução
 * concluía, mesmo com o dinheiro ainda sem sair.
 */
export function instrucaoParaOCliente(
  d: Pick<
    DevolucaoDetalhe,
    | "status"
    | "tipo"
    | "metodo_retorno"
    | "codigo_postagem"
    | "etiqueta_url"
    | "codigo_rastreio"
    | "coleta_em"
    | "resolucao_final"
    | "reembolso_manual"
    | "valor_reembolso"
  > &
    Partial<Pick<DevolucaoDetalhe, "eventos">>,
  loja: { endereco?: string | null; horario?: string | null },
  statusDoReembolso: string | null = null,
  agoraMs = Date.now(),
): string {
  switch (d.status) {
    case "solicitada":
      return "A loja vai analisar o seu pedido e responder por aqui. Guarde o produto com a embalagem e os acessórios.";
    case "aprovada":
      switch (d.metodo_retorno) {
        case "entrega_na_loja": {
          const endereco = loja.endereco?.trim();
          const horario = loja.horario?.trim();
          return `Leve o produto até a loja${endereco ? `: ${endereco}` : ""}.${horario ? ` Horário de atendimento: ${horario}.` : ""}`;
        }
        case "coleta": {
          const coleta = formatarDataHoraBrasilia(d.coleta_em);
          // Sem data válida, o horário da coleta fica a combinar.
          return coleta
            ? `A loja vai buscar o produto no endereço do pedido em ${coleta} (horário de Brasília).`
            : "A loja vai combinar com você o dia e o horário da coleta no endereço do pedido.";
        }
        case "etiqueta_reversa": {
          if (!d.codigo_postagem) {
            return "A loja está gerando o código de postagem dos Correios. Ele aparece aqui assim que ficar pronto.";
          }
          const fim = fimDaValidadeDoCodigo(d.eventos);
          if (fim !== null && agoraMs > fim) {
            return "Este código de postagem venceu. Fale com a loja para gerar outro.";
          }
          const validade =
            fim === null
              ? ""
              : `, válido até ${formatarDataHoraBrasilia(
                  new Date(fim).toISOString(),
                  "curto",
                )} (horário de Brasília)`;
          const prazoSemData = validade ? "" : " em até 7 dias";
          // Achado A2 (revisão de risco de 26/09/2026): o código pode sair
          // ANTES da declaração de conteúdo (DC-e — R6). Sem `etiqueta_url`
          // o botão "Etiqueta" não existe (DevolucaoDoPedidoCard.tsx) — a
          // frase não pode prometê-lo enquanto isso.
          return d.etiqueta_url
            ? `Imprima a declaração de conteúdo (botão Etiqueta) e leve o pacote a uma agência dos Correios${prazoSemData}, informando o código de postagem abaixo${validade} — ele também é o rastreio da devolução. Depois de postar, toque em “Já postei o pacote”.`
            : `A loja está preparando a declaração de conteúdo (DC-e), obrigatória para postar. Ela aparece aqui como um botão “Etiqueta” assim que ficar pronta. O código de postagem está abaixo${validade}. Se você já postou o pacote, toque em “Já postei o pacote”.`;
        }
        default: {
          // Envio próprio: quem posta de outra cidade precisa saber PARA ONDE.
          // Sem endereço cadastrado, manda perguntar — nunca inventa um.
          const endereco = loja.endereco?.trim();
          const destino = endereco
            ? `Envie para: ${endereco}.`
            : "Peça o endereço de envio à loja.";
          return d.tipo === "troca"
            ? `Embale o produto, poste nos Correios ou na transportadora de sua preferência e informe o código de rastreio aqui. ${destino} Guarde o comprovante do frete e combine com a loja.`
            : `Embale o produto, poste nos Correios ou na transportadora de sua preferência e informe o código de rastreio aqui. ${destino} Guarde o comprovante do frete e peça o valor à loja: ele não volta sozinho pelo app.`;
        }
      }
    case "em_transito":
      return d.codigo_rastreio
        ? `O produto está a caminho da loja (rastreio ${d.codigo_rastreio}).`
        : "O produto está a caminho da loja.";
    case "recebida":
      return "A loja recebeu o produto e está conferindo. Você recebe um aviso quando terminar.";
    case "concluida": {
      if (d.resolucao_final === "reembolso") {
        const valor = formatarReais(d.valor_reembolso ?? 0);
        if (d.reembolso_manual) {
          return `Reembolso de ${valor} combinado com a loja (em mãos ou por PIX).`;
        }
        if (
          statusDoReembolso === "falhou" ||
          statusDoReembolso === "recusado"
        ) {
          return "O reembolso não foi concluído. Fale com a loja para resolver — o pedido de devolução continua registrado.";
        }
        return statusDoReembolso === "concluido"
          ? `Reembolso de ${valor} liberado pelo Mercado Pago: PIX cai na sua conta; cartão aparece como crédito na fatura (o prazo é do seu banco).`
          : TEXTO_REEMBOLSO_CONFIRMANDO_CLIENTE;
      }
      if (d.resolucao_final === "troca") {
        return "A troca foi confirmada. A loja combina com você a entrega do novo produto. Se a peça nova tiver algum problema, fale com a loja informando o protocolo.";
      }
      return "A devolução foi resolvida com vale-troca. A loja combina com você o valor e como usar. Se não tiver notícia, fale com a loja. Se usar o vale numa compra pelo app, a peça nova tem devolução própria naquele pedido.";
    }
    case "recusada":
      return "A loja não aprovou esta devolução.";
    case "cancelada":
      return foiDesfeitaPelaLoja(d)
        ? "A loja desfez este registro. Você não precisa fazer nada."
        : "Você cancelou esta devolução.";
    case "reprovada":
      return "O produto não foi aceito na inspeção da loja.";
    default:
      return "";
  }
}

// ---------------------------------------------------------------------------
// Leitores do jsonb das RPCs (recusam forma inesperada com `null`)
// ---------------------------------------------------------------------------

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const texto = (v: unknown): string | null => (typeof v === "string" ? v : null);

const numero = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

function umDe<T extends string>(lista: readonly T[], v: unknown): T | null {
  return typeof v === "string" && (lista as readonly string[]).includes(v)
    ? (v as T)
    : null;
}

const listaDeTextos = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const listaDe = <T extends string>(lista: readonly T[], v: unknown): T[] =>
  listaDeTextos(v).filter((x): x is T =>
    (lista as readonly string[]).includes(x),
  );

/** Lê um campo do objeto sem indexação dinâmica solta. */
const campo = (o: Objeto, chave: string): unknown =>
  Object.prototype.hasOwnProperty.call(o, chave)
    ? Object.getOwnPropertyDescriptor(o, chave)?.value
    : undefined;

/**
 * Colunas de `politica_devolucao` que `anon` e `authenticated` podem ler.
 * Tudo menos `updated_by` (o uuid do admin que salvou por último): a migration
 * 20261215 tirou o SELECT da tabela inteira, então `select("*")` falha. Os
 * tipos gerados (database.types.ts) ignoram privilégio de coluna e ainda
 * mostram `updated_by`: um `select("updated_by")` compila e quebra em runtime.
 */
export const COLUNAS_DA_POLITICA =
  "prazo_arrependimento_dias,prazo_troca_dias,prazo_vicio_dias,aceita_troca,aceita_vale,exige_fotos_vicio,metodos_locais,metodos_nacionais,reembolso_momento,frete_troca_pago_por,categorias_sem_troca,texto_politica,endereco_devolucao,updated_at";

export function lerPolitica(v: unknown): PoliticaDevolucao | null {
  if (!ehObjeto(v)) return null;
  const arrep = numero(campo(v, "prazo_arrependimento_dias"));
  const troca = numero(campo(v, "prazo_troca_dias"));
  const vicio = numero(campo(v, "prazo_vicio_dias"));
  if (arrep === null || troca === null || vicio === null) return null;
  return {
    prazo_arrependimento_dias: arrep,
    prazo_troca_dias: troca,
    prazo_vicio_dias: vicio,
    aceita_troca: campo(v, "aceita_troca") === true,
    aceita_vale: campo(v, "aceita_vale") === true,
    exige_fotos_vicio: campo(v, "exige_fotos_vicio") !== false,
    metodos_locais: listaDe(METODOS_LOCAIS, campo(v, "metodos_locais")),
    metodos_nacionais: listaDe(
      METODOS_NACIONAIS,
      campo(v, "metodos_nacionais"),
    ),
    reembolso_momento:
      umDe(
        ["ao_receber", "apos_inspecao"] as const,
        campo(v, "reembolso_momento"),
      ) ?? "ao_receber",
    frete_troca_pago_por:
      umDe(["loja", "cliente"] as const, campo(v, "frete_troca_pago_por")) ??
      "cliente",
    categorias_sem_troca: listaDeTextos(campo(v, "categorias_sem_troca")),
    texto_politica: texto(campo(v, "texto_politica")),
    endereco_devolucao: texto(campo(v, "endereco_devolucao")),
    updated_at: texto(campo(v, "updated_at")),
  };
}

function lerItemElegivel(v: unknown): ItemElegivel | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "order_item_id"));
  const quantidade = numero(campo(v, "quantidade"));
  const disponivel = numero(campo(v, "disponivel"));
  const valor = numero(campo(v, "valor_unitario"));
  if (!id || quantidade === null || disponivel === null || valor === null) {
    return null;
  }
  // Ausente ou ilegível fica AUSENTE (nunca vira 0): zero diria "nada voltou em dinheiro" e apagaria o frete que o banco
  // antigo ainda devolve; ausente cai em ja_devolvida, a mesma regra do servidor antigo.
  const reembolsada = numero(campo(v, "ja_reembolsada"));
  return {
    order_item_id: id,
    product_id: texto(campo(v, "product_id")),
    product_name: texto(campo(v, "product_name")),
    image_url: texto(campo(v, "image_url")),
    quantidade,
    ja_devolvida: numero(campo(v, "ja_devolvida")) ?? 0,
    ...(reembolsada === null ? {} : { ja_reembolsada: reembolsada }),
    disponivel,
    valor_unitario: valor,
  };
}

export function lerElegibilidade(v: unknown): ElegibilidadeDevolucao | null {
  if (!ehObjeto(v) || typeof campo(v, "pode") !== "boolean") return null;
  const politica = lerPolitica(campo(v, "politica"));
  const modalidade = umDe(
    ["local", "nacional"] as const,
    campo(v, "modalidade"),
  );
  const janelas = campo(v, "janelas");
  const prazos = campo(v, "prazos");
  const itensCrus = campo(v, "itens");
  if (
    !politica ||
    !modalidade ||
    !ehObjeto(janelas) ||
    !Array.isArray(itensCrus)
  ) {
    return null;
  }
  const itens = itensCrus.map(lerItemElegivel);
  if (itens.some((i) => i === null)) return null;
  const p = ehObjeto(prazos) ? prazos : {};
  return {
    pode: campo(v, "pode") === true,
    motivo_bloqueio: texto(campo(v, "motivo_bloqueio")),
    entregue_em: texto(campo(v, "entregue_em")),
    dias_desde_entrega: numero(campo(v, "dias_desde_entrega")),
    modalidade,
    metodos: listaDe(METODOS, campo(v, "metodos")),
    prazos: {
      arrependimento_ate: texto(campo(p, "arrependimento_ate")),
      troca_ate: texto(campo(p, "troca_ate")),
      vicio_ate: texto(campo(p, "vicio_ate")),
    },
    janelas: {
      arrependimento: campo(janelas, "arrependimento") === true,
      troca: campo(janelas, "troca") === true,
      vicio: campo(janelas, "vicio") === true,
    },
    itens: itens as ItemElegivel[],
    politica,
  };
}

export function lerResultadoSolicitacao(
  v: unknown,
): ResultadoSolicitacao | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const protocolo = texto(campo(v, "protocolo"));
  const tipo = umDe(TIPOS, campo(v, "tipo"));
  const status = umDe(STATUS_EM_ORDEM, campo(v, "status"));
  if (!id || !protocolo || !tipo || !status) return null;
  return { id, protocolo, tipo, status };
}

export function lerResultadoDeStatus(v: unknown): ResultadoDeStatus | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const status = umDe(STATUS_EM_ORDEM, campo(v, "status"));
  return id && status ? { id, status } : null;
}

function lerResumo(v: unknown): ResumoDevolucao | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const protocolo = texto(campo(v, "protocolo"));
  const status = umDe(STATUS_EM_ORDEM, campo(v, "status"));
  const tipo = umDe(TIPOS, campo(v, "tipo"));
  const resolucao = umDe(RESOLUCOES, campo(v, "resolucao_desejada"));
  const metodo = umDe(METODOS, campo(v, "metodo_retorno"));
  if (!id || !protocolo || !status || !tipo || !resolucao || !metodo) {
    return null;
  }
  return {
    id,
    protocolo,
    status,
    tipo,
    resolucao_desejada: resolucao,
    metodo_retorno: metodo,
    valor_itens: numero(campo(v, "valor_itens")) ?? 0,
    created_at: texto(campo(v, "created_at")) ?? "",
  };
}

/** `devolucoes_do_pedido` — mais recente primeiro (ordem do servidor). */
export function lerDevolucoesDoPedido(v: unknown): ResumoDevolucao[] | null {
  if (!Array.isArray(v)) return null;
  const linhas = v.map(lerResumo);
  return linhas.some((l) => l === null) ? null : (linhas as ResumoDevolucao[]);
}

/** Quanto a marca pode atrasar a lista antes de ela seguir sem a marca. */
const PRAZO_DA_MARCA_DE_DESFEITA_MS = 8000;

/**
 * Marca nas LISTAS o que a loja desfez, para não se confundir com o que a
 * cliente cancelou. Só pergunta ao banco quando há linha cancelada; sem
 * resposta (rede, demora, banco sem a função) a lista segue como veio
 * ("Cancelada"). `consultar` é a RPC `devolucoes_desfeitas_pela_loja`.
 */
export async function marcarDesfeitasPelaLoja<
  T extends {
    id: string;
    status: StatusDevolucao;
    desfeita_pela_loja?: boolean;
  },
>(
  linhas: T[],
  consultar: (ids: string[]) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const ids = linhas.filter((l) => l.status === "cancelada").map((l) => l.id);
  if (ids.length === 0) return linhas;
  let relogio: ReturnType<typeof setTimeout> | undefined;
  try {
    const { data, error } = await Promise.race([
      consultar(ids),
      new Promise<{ data: null; error: null }>((resolver) => {
        relogio = setTimeout(
          () => resolver({ data: null, error: null }),
          PRAZO_DA_MARCA_DE_DESFEITA_MS,
        );
      }),
    ]);
    if (error || !Array.isArray(data)) return linhas;
    const desfeitas = new Set<unknown>(data);
    return linhas.map((l) =>
      desfeitas.has(l.id) ? { ...l, desfeita_pela_loja: true } : l,
    );
  } catch {
    return linhas;
  } finally {
    clearTimeout(relogio);
  }
}

/** Retorno de `admin_devolucao_desfazer_registro`. */
export function lerRegistroDesfeito(
  v: unknown,
): (ResultadoDeStatus & { ja_desfeita: boolean }) | null {
  const base = lerResultadoDeStatus(v);
  return base && ehObjeto(v)
    ? { ...base, ja_desfeita: campo(v, "ja_desfeita") === true }
    : null;
}

function lerItemDevolvido(v: unknown): ItemDevolvido | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const quantidade = numero(campo(v, "quantidade"));
  if (!id || quantidade === null) return null;
  const reestocar = campo(v, "reestocar");
  return {
    id,
    order_item_id: texto(campo(v, "order_item_id")) ?? "",
    product_id: texto(campo(v, "product_id")),
    variant_id: texto(campo(v, "variant_id")),
    product_name: texto(campo(v, "product_name")),
    image_url: texto(campo(v, "image_url")),
    quantidade,
    valor_unitario: numero(campo(v, "valor_unitario")) ?? 0,
    condicao: umDe(CONDICOES, campo(v, "condicao")),
    reestocar: typeof reestocar === "boolean" ? reestocar : null,
    reestocado_em: texto(campo(v, "reestocado_em")),
    ja_pedido_e_nao_veio: campo(v, "ja_pedido_e_nao_veio") === true,
  };
}

function lerEvento(v: unknown): EventoDevolucao | null {
  if (!ehObjeto(v)) return null;
  const para = umDe(STATUS_EM_ORDEM, campo(v, "para_status"));
  if (!para) return null;
  return {
    id: numero(campo(v, "id")) ?? 0,
    de_status: umDe(STATUS_EM_ORDEM, campo(v, "de_status")),
    para_status: para,
    ator: umDe(ATORES, campo(v, "ator")) ?? "sistema",
    nota: texto(campo(v, "nota")),
    created_at: texto(campo(v, "created_at")) ?? "",
  };
}

function lerPedido(v: unknown): PedidoDaDevolucao | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  if (!id) return null;
  return {
    id,
    total: numero(campo(v, "total")) ?? 0,
    shipping: numero(campo(v, "shipping")) ?? 0,
    payment_method: texto(campo(v, "payment_method")),
    payment_status: texto(campo(v, "payment_status")),
    canal: texto(campo(v, "canal")),
    customer_name: texto(campo(v, "customer_name")),
    whatsapp: texto(campo(v, "whatsapp")),
    shipping_label_id: texto(campo(v, "shipping_label_id")),
    shipping_option_id: texto(campo(v, "shipping_option_id")),
  };
}

export function lerDevolucaoDetalhe(v: unknown): DevolucaoDetalhe | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const protocolo = texto(campo(v, "protocolo"));
  const orderId = texto(campo(v, "order_id"));
  const tipo = umDe(TIPOS, campo(v, "tipo"));
  const motivo = umDe(MOTIVOS, campo(v, "motivo"));
  const resolucao = umDe(RESOLUCOES, campo(v, "resolucao_desejada"));
  const modalidade = umDe(
    ["local", "nacional"] as const,
    campo(v, "modalidade"),
  );
  const metodo = umDe(METODOS, campo(v, "metodo_retorno"));
  const status = umDe(STATUS_EM_ORDEM, campo(v, "status"));
  if (
    !id ||
    !protocolo ||
    !orderId ||
    !tipo ||
    !motivo ||
    !resolucao ||
    !modalidade ||
    !metodo ||
    !status
  ) {
    return null;
  }
  const itensCrus = campo(v, "itens");
  const eventosCrus = campo(v, "eventos");
  const itens = (Array.isArray(itensCrus) ? itensCrus : []).map(
    lerItemDevolvido,
  );
  const eventos = (Array.isArray(eventosCrus) ? eventosCrus : []).map(
    lerEvento,
  );
  if (itens.some((i) => i === null)) return null;
  return {
    id,
    protocolo,
    order_id: orderId,
    origem: campo(v, "origem") === "loja" ? "loja" : "cliente",
    tipo,
    motivo,
    detalhe: texto(campo(v, "detalhe")),
    resolucao_desejada: resolucao,
    resolucao_final: umDe(RESOLUCOES, campo(v, "resolucao_final")),
    modalidade,
    metodo_retorno: metodo,
    status,
    valor_itens: numero(campo(v, "valor_itens")) ?? 0,
    valor_frete_ida: numero(campo(v, "valor_frete_ida")) ?? 0,
    valor_reembolso: numero(campo(v, "valor_reembolso")),
    refund_id: texto(campo(v, "refund_id")),
    reembolso_manual: campo(v, "reembolso_manual") === true,
    fotos: listaDeTextos(campo(v, "fotos")),
    codigo_rastreio: texto(campo(v, "codigo_rastreio")),
    codigo_postagem: texto(campo(v, "codigo_postagem")),
    me_reverse_id: texto(campo(v, "me_reverse_id")),
    etiqueta_url: texto(campo(v, "etiqueta_url")),
    coleta_em: texto(campo(v, "coleta_em")),
    mensagem_loja: texto(campo(v, "mensagem_loja")),
    observacao_inspecao: texto(campo(v, "observacao_inspecao")),
    entregue_em: texto(campo(v, "entregue_em")),
    prazo_ate: texto(campo(v, "prazo_ate")) ?? "",
    politica: lerPolitica(campo(v, "politica")),
    created_at: texto(campo(v, "created_at")) ?? "",
    aprovada_em: texto(campo(v, "aprovada_em")),
    postada_em: texto(campo(v, "postada_em")),
    recebida_em: texto(campo(v, "recebida_em")),
    concluida_em: texto(campo(v, "concluida_em")),
    encerrada_em: texto(campo(v, "encerrada_em")),
    itens: itens as ItemDevolvido[],
    // Evento com status desconhecido some da trilha, mas não derruba a ficha.
    eventos: eventos.filter((e): e is EventoDevolucao => e !== null),
    pedido: lerPedido(campo(v, "pedido")),
  };
}

function lerContagem(v: unknown): ContagemPorStatus {
  const o = ehObjeto(v) ? v : {};
  return Object.fromEntries(
    STATUS_EM_ORDEM.map((s) => [s, numero(campo(o, s)) ?? 0]),
  ) as ContagemPorStatus;
}

/** Quantidade em um status (sem indexação dinâmica). */
export const contagemDe = (c: ContagemPorStatus, s: StatusDevolucao): number =>
  numero(campo(c as unknown as Objeto, s)) ?? 0;

/** Soma dos quatro estados em andamento. */
export const totalAbertas = (c: ContagemPorStatus): number =>
  STATUS_ABERTOS.reduce((soma, s) => soma + contagemDe(c, s), 0);

/** Soma de todos os estados. */
export const totalGeral = (c: ContagemPorStatus): number =>
  STATUS_EM_ORDEM.reduce((soma, s) => soma + contagemDe(c, s), 0);

function lerLinhaAdmin(v: unknown): LinhaDevolucaoAdmin | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const protocolo = texto(campo(v, "protocolo"));
  const orderId = texto(campo(v, "order_id"));
  const tipo = umDe(TIPOS, campo(v, "tipo"));
  const motivo = umDe(MOTIVOS, campo(v, "motivo"));
  const status = umDe(STATUS_EM_ORDEM, campo(v, "status"));
  const resolucao = umDe(RESOLUCOES, campo(v, "resolucao_desejada"));
  const metodo = umDe(METODOS, campo(v, "metodo_retorno"));
  const modalidade = umDe(
    ["local", "nacional"] as const,
    campo(v, "modalidade"),
  );
  if (
    !id ||
    !protocolo ||
    !orderId ||
    !tipo ||
    !motivo ||
    !status ||
    !resolucao ||
    !metodo ||
    !modalidade
  ) {
    return null;
  }
  return {
    id,
    protocolo,
    order_id: orderId,
    cliente_nome: texto(campo(v, "cliente_nome")),
    cliente_whatsapp: texto(campo(v, "cliente_whatsapp")),
    tipo,
    motivo,
    status,
    resolucao_desejada: resolucao,
    metodo_retorno: metodo,
    modalidade,
    valor_itens: numero(campo(v, "valor_itens")) ?? 0,
    prazo_ate: texto(campo(v, "prazo_ate")) ?? "",
    created_at: texto(campo(v, "created_at")) ?? "",
  };
}

export function lerListaAdmin(v: unknown): ListaDevolucoesAdmin | null {
  if (!ehObjeto(v)) return null;
  const total = numero(campo(v, "total"));
  const itensCrus = campo(v, "itens");
  if (
    total === null ||
    !Array.isArray(itensCrus) ||
    !ehObjeto(campo(v, "contagem"))
  ) {
    return null;
  }
  const itens = itensCrus.map(lerLinhaAdmin);
  if (itens.some((i) => i === null)) return null;
  return {
    total,
    contagem: lerContagem(campo(v, "contagem")),
    itens: itens as LinhaDevolucaoAdmin[],
  };
}

export function lerResultadoConclusao(v: unknown): ResultadoConclusao | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  const status = umDe(STATUS_EM_ORDEM, campo(v, "status"));
  const resolucao = umDe(RESOLUCOES, campo(v, "resolucao"));
  if (!id || !status || !resolucao) return null;
  return {
    id,
    status,
    resolucao,
    valor_reembolso: numero(campo(v, "valor_reembolso")),
    refund_id: texto(campo(v, "refund_id")),
    reembolso_manual: campo(v, "reembolso_manual") === true,
    reestocados: numero(campo(v, "reestocados")) ?? 0,
    sem_tamanho: numero(campo(v, "sem_tamanho")) ?? 0,
    fora_do_estoque: numero(campo(v, "fora_do_estoque")) ?? 0,
  };
}

/**
 * A peça de produto excluído que voltou (20261659000000): não foi ao estoque
 * nem à espera do tamanho. O que o aviso da conclusão diz no lugar de
 * "voltou ao estoque", e o que a lojista faz se ainda vende a peça.
 */
export function fraseDasPecasDeProdutoExcluido(quantidade: number): string {
  return quantidade === 1
    ? "O produto foi excluído, então a peça não voltou ao estoque. Se você ainda vende essa peça, some 1 no estoque do produto certo."
    : `O produto foi excluído, então ${quantidade} peças não voltaram ao estoque. Se você ainda vende essas peças, some ${quantidade} no estoque do produto certo.`;
}

/** O item da ficha cuja peça voltou de produto excluído (DetalheDaDevolucao). */
export const TEXTO_ITEM_DE_PRODUTO_EXCLUIDO =
  "não voltou ao estoque (produto excluído)";

/** `admin_devolucao_liberar_vinculo_reverso` (20261179000000, achado 1/rodada 6b). */
export function lerResultadoLiberacaoVinculo(
  v: unknown,
): ResultadoLiberacaoVinculo | null {
  if (!ehObjeto(v)) return null;
  const id = texto(campo(v, "id"));
  if (!id) return null;
  return {
    id,
    me_reverse_id_liberado: texto(campo(v, "me_reverse_id_liberado")),
  };
}

export type RespostaEtiquetaReversa =
  | { ok: true; dados: ResultadoEtiquetaReversa }
  | { ok: false; erro: string; resgate: boolean };

const ERRO_ETIQUETA = "Resposta inesperada ao gerar o código de postagem.";

/** Aviso de quando a cobrança pode ter saído — nunca tentar de novo às cegas. */
export const AVISO_RESGATE_ETIQUETA =
  "A compra pode ter sido cobrada: confira sua conta do Melhor Envio antes de tentar de novo.";

/**
 * Corpo da edge `melhor-envio-etiqueta` (`gerar_devolucao_reversa`), de 2xx
 * ou de erro. O que vale como "gerado" é `codigo_postagem` — `me_reverse_id`
 * pode ser um token de reserva (`reservando:…`) e nunca aparece na tela.
 */
export function lerRespostaEtiquetaReversa(
  v: unknown,
): RespostaEtiquetaReversa {
  if (!ehObjeto(v)) return { ok: false, erro: ERRO_ETIQUETA, resgate: false };
  const erro = texto(campo(v, "error"));
  if (erro) {
    const status =
      /^Só devolução aprovada gera o código de postagem \(status atual: "([^"]+)"\)\.$/.exec(
        erro,
      )?.[1];
    const rotulo = ROTULO_STATUS.get(status as StatusDevolucao);
    const mensagem = status
      ? `Só é possível gerar o código de postagem para devoluções aprovadas.${rotulo ? ` Situação atual: ${rotulo}.` : ""} Atualize a lista.`
      : erro;
    return { ok: false, erro: mensagem, resgate: campo(v, "resgate") === true };
  }
  const codigo = texto(campo(v, "codigo_postagem"));
  if (campo(v, "ok") !== true || !codigo) {
    return { ok: false, erro: ERRO_ETIQUETA, resgate: false };
  }
  return {
    ok: true,
    dados: {
      codigo_postagem: codigo,
      etiqueta_url: texto(campo(v, "etiqueta_url")),
      ja_existia: campo(v, "already") === true,
      validade_ate: texto(campo(v, "validade_ate")),
      // Achado A2 (revisão de risco de 26/09/2026): estes três campos
      // (R6/R8 + o aviso novo de A1) já saíam da edge, mas o leitor os
      // descartava — o painel só via o toast de sucesso.
      expirado: campo(v, "expirado") === true,
      dcePendente: campo(v, "dce_pendente") === true,
      aviso: texto(campo(v, "aviso")),
    },
  };
}

// ---------------------------------------------------------------------------
// Mensagens de erro
// ---------------------------------------------------------------------------

const RE_REDE =
  /failed to fetch|networkerror|network request failed|load failed/i;

// Sessão vencida ou sem permissão, no texto cru do banco/PostgREST.
const RE_SESSAO =
  /jwt|row-level security|permission denied|not authorized|invalid token/i;
// Tempo esgotado, no texto cru (o código é 57014).
const RE_TEMPO = /statement timeout|timeout|timed out/i;
// Texto de banco em inglês: nunca é frase escrita à mão para o leigo.
const RE_BANCO_EM_INGLES =
  /violates|already exists|does not exist|duplicate key|null value|syntax error|invalid input|could not|constraint|failed/i;
// Frase escrita à mão em pt-BR: acento ou palavra de função (não nome de
// tabela/coluna, que também aparece em erro de banco em inglês).
const RE_PORTUGUES =
  /[À-ÖØ-öø-ÿ]|\b(nao|voce|entre|envie|cancele|informe|escolha|selecione|tente|aguarde|confira|antes|depois|ainda|acesso|negado|autorizado|precisa|deve|ao menos)\b/i;
// `RAISE EXCEPTION` do banco: P0001 (padrão) e os que as RPCs escolhem de
// propósito (P0002, 22023). Mensagem de quem escreveu para o leigo.
const CODIGOS_ESCRITOS_A_MAO = new Set(["P0001", "P0002", "22023"]);
const CODIGOS_DE_SESSAO = new Set(["42501", "PGRST301", "PGRST303"]);

const STATUS_DO_PEDIDO_NA_CONCLUSAO = new Map([
  ["cancelled", "cancelado"],
  ["delivered", "entregue"],
  ["new", "novo"],
  ["pending", "pendente"],
  ["processing", "em preparação"],
  ["shipping", "em envio"],
]);
const RE_STATUS_DO_PEDIDO_NA_CONCLUSAO =
  /^(O pedido desta devolução não está mais entregue \(status atual: )([^)]+)(\)\. Fale com o financeiro antes de concluir\.)$/;

// Os dois textos moram em dinheiro (reembolso/estorno): mandam conferir se a
// devolução já aparece antes de repetir, para não pedir duas vezes.
const MSG_SESSAO_VENCEU =
  "Sua sessão venceu. Entre de novo na conta e confira se a devolução já aparece na tela antes de tentar outra vez.";
const MSG_TEMPO_ESGOTADO =
  "O servidor demorou para responder. Confira se a devolução já aparece na tela antes de tentar de novo; se aparecer, não envie outra vez.";
// PGRST202: o PostgREST não achou a função no schema; 42883: o Postgres não a
// achou. Nos dois a função não rodou, então nenhuma gravação aconteceu.
const CODIGOS_DE_FUNCAO_AUSENTE = new Set(["PGRST202", "42883"]);
const MSG_FUNCAO_AUSENTE =
  "A devolução ainda não está ativada nesta loja (atualização em andamento). Nada foi registrado. Tente de novo em alguns minutos.";

/**
 * A RPC já fala pt-BR com o leigo (as mensagens moram na migration) — a tela
 * mostra como veio (o dinheiro em reais brasileiros). O que chega em inglês
 * vira frase nossa: falha de rede, sessão vencida/sem permissão e tempo
 * esgotado têm frase própria; o resto do inglês cai na `generica` da ação.
 * Cuidado: o 42501 também é usado por RPC com mensagem em português ("Acesso
 * negado.", "Entre na sua conta…"), que passa como veio.
 */
export function mensagemDoErro(erro: unknown, generica: string): string {
  const msg =
    ehObjeto(erro) && typeof campo(erro, "message") === "string"
      ? String(campo(erro, "message")).trim()
      : erro instanceof Error
        ? erro.message.trim()
        : "";
  if (!msg) return generica;
  if (RE_REDE.test(msg)) {
    return "Sem conexão com a internet. Confira a rede e tente de novo.";
  }
  const code =
    ehObjeto(erro) && typeof campo(erro, "code") === "string"
      ? String(campo(erro, "code"))
      : "";
  // A função do banco não existe (site novo numa loja cujo banco ficou para
  // trás). O servidor nem executou nada, então a frase pode dizer que nada foi
  // registrado. SEM recuo: não se chama função antiga no lugar (reabriria o
  // pagamento em dobro que a migration 20261674 fechou).
  if (CODIGOS_DE_FUNCAO_AUSENTE.has(code)) return MSG_FUNCAO_AUSENTE;
  if (code === "22023") {
    const conclusao = msg.match(RE_STATUS_DO_PEDIDO_NA_CONCLUSAO);
    if (conclusao) {
      const [, antes, status, depois] = conclusao;
      const traduzido = STATUS_DO_PEDIDO_NA_CONCLUSAO.get(status);
      return traduzido ? `${antes}${traduzido}${depois}` : msg;
    }
  }
  if (CODIGOS_ESCRITOS_A_MAO.has(code)) return reaisComVirgula(msg);
  if (RE_SESSAO.test(msg)) return MSG_SESSAO_VENCEU;
  if (code === "57014" || RE_TEMPO.test(msg)) return MSG_TEMPO_ESGOTADO;
  if (!RE_BANCO_EM_INGLES.test(msg) && RE_PORTUGUES.test(msg)) {
    return reaisComVirgula(msg);
  }
  if (CODIGOS_DE_SESSAO.has(code)) return MSG_SESSAO_VENCEU;
  return generica;
}

/**
 * Corpo de erro de edge function (supabase-js v2): fora de 2xx o corpo vem
 * em `error.context` (um Response). `null` quando não dá para ler.
 */
export async function corpoDoErroDaEdge(erro: unknown): Promise<unknown> {
  try {
    const contexto = ehObjeto(erro) ? campo(erro, "context") : undefined;
    const ler = ehObjeto(contexto) ? Reflect.get(contexto, "json") : undefined;
    if (typeof ler === "function") {
      return await (ler as () => Promise<unknown>).call(contexto);
    }
  } catch {
    // Corpo ilegível.
  }
  return null;
}

/** A mensagem `{error}` do corpo da edge, ou a genérica. */
export async function mensagemDoErroDaEdge(
  erro: unknown,
  generica: string,
): Promise<string> {
  const corpo = await corpoDoErroDaEdge(erro);
  return (ehObjeto(corpo) ? texto(campo(corpo, "error")) : null) ?? generica;
}
