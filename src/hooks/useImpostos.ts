// Leitura e escrita da aba Impostos (Gestão Fiscal).
//
// As LEITURAS usam a mesma consulta com prazo de 20 s do Financeiro
// (`useConsultaFinanceira`): `chave === null` não busca nada, resposta velha não
// sobrescreve a nova, o cache da tela guarda a última resposta e a `versao` que a
// view sobe depois de uma escrita faz tudo ler de novo. Todas só LEEM: nada aqui
// grava lançamento financeiro, e a estimativa de imposto não passa por este arquivo.
//
// A REGRA DA SÉRIE DO RESULTADO: o `fin_dre` (um por mês, o mesmo do Resultado)
// só é lido para quem TEM cadastro fiscal. Loja sem cadastro, com cadastro ilegível ou
// com a leitura do cadastro falha não paga leitura por uma série que a tela não vai
// usar. Quem tem cadastro lê ao menos os 3 meses do caderno (a linha de vendas de cada
// mês, decisão do sócio de 25/11/2026); a série LONGA (medidor do MEI, estimativa do
// Simples) é pedida pela aba só para quem tem conta, e é ela quem decide os meses.
// Nenhum regime é suposto aqui.
//
// A ESCRITA do cadastro (`salvarCadastroFiscal`) chama o RPC que só o dono da loja
// pode chamar (o banco confere). Ela NUNCA repete sozinha: rede sem resposta
// encerra a espera da tela, mas o servidor pode ter gravado, e a frase manda
// conferir antes de repetir. A folha grava por `salvarCadastroFiscalSoOMexido`:
// relê o cadastro de agora e manda só os campos mexidos por cima dele.

import {
  type ConsultaFinanceira,
  lerDre,
  useConsultaFinanceira,
} from "@/hooks/useFinanceiro";
import {
  ErroDePrazoFinanceiro,
  ehFalhaDeRedeSemCodigo,
  fraseDeGravacaoSemConfirmacao,
  mensagemDeErroFinanceiro,
  parseExtrato,
} from "@/lib/financeiro";
import {
  type CampoDoPayloadFiscal,
  type LeituraDoCadastroFiscal,
  type PayloadDoCadastroFiscal,
  juntarAoCadastroDeAgora,
  parseCadastroFiscal,
} from "@/lib/fiscal/cadastro";
import type { LancamentoDaGuia } from "@/lib/fiscal/caderno";
import {
  type CancelamentoDoCsv,
  type HistoricoDeCancelamentoParaContador,
  type PedidoCanceladoParaContador,
  STATUS_DE_PAGAMENTO_CONCLUIDO,
  diaAnteriorIso,
  diaNoFusoDaLoja,
  fatiasDeIntervalo,
  montarCancelamentosDoCsv,
  resolverPedidosCancelados,
  somarSaidasAnterioresPorPedido,
} from "@/lib/fiscal/cancelamentos-do-contador";
import {
  type EntradaDoCsvDoContador,
  type ModoDoCsv,
  periodoDaReferencia,
} from "@/lib/fiscal/csv-do-contador";
import { CATEGORIA_DE_IMPOSTOS_ID } from "@/lib/fiscal/receita-do-mes";
import {
  ErroDeLeituraDasGuias,
  FRASE_SO_O_DONO_ALTERA,
} from "@/lib/fiscal/textos";
import { lerEmPaginasComContagem } from "@/lib/ler-em-paginas";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { supabase } from "@/lib/supabase";
import type { Database, Json } from "@/types/database.types";
import type {
  DreFinanceira,
  IntervaloDeDatas,
  LinhaDoExtrato,
} from "@/types/financeiro";

// ---------------------------------------------------------------------------
// Frases de erro
// ---------------------------------------------------------------------------

/** Erro de leitura já em português. Estende o erro de prazo do Financeiro só para a
 * consulta mostrar a frase PRONTA (`mensagemDeErroFinanceiro` devolve `message`). */
class ErroDeLeituraFiscal extends ErroDePrazoFinanceiro {}

function codigoDe(erro: unknown): string | null {
  if (typeof erro !== "object" || erro === null) return null;
  const { code } = erro as { code?: unknown };
  return typeof code === "string" && code !== "" ? code : null;
}

function mensagemDe(erro: unknown): string {
  if (typeof erro !== "object" || erro === null) return "";
  const { message } = erro as { message?: unknown };
  return typeof message === "string" ? message : "";
}

// Tabela que não existe neste banco (migration ainda não aplicada), vista pelo
// PostgREST (PGRST205) ou pelo Postgres (42P01).
function tabelaAusente(erro: unknown): boolean {
  const codigo = codigoDe(erro);
  return codigo === "PGRST205" || codigo === "42P01";
}

const FRASE_CADASTRO_NAO_INSTALADO =
  "O cadastro fiscal ainda não foi instalado no banco desta loja. Fale com o suporte.";
const FRASE_FINANCEIRO_NAO_INSTALADO =
  "O Financeiro ainda não foi instalado no banco desta loja.";

/** Falha de leitura de uma tabela: frase pronta, nunca o texto cru do banco. */
function falhaDeLeitura(erro: unknown, aTabela: "fiscal" | "financeiro") {
  if (tabelaAusente(erro)) {
    return new ErroDeLeituraFiscal(
      aTabela === "fiscal"
        ? FRASE_CADASTRO_NAO_INSTALADO
        : FRASE_FINANCEIRO_NAO_INSTALADO,
    );
  }
  return new ErroDeLeituraFiscal(mensagemDeErroFinanceiro(erro));
}

// ---------------------------------------------------------------------------
// Leituras
// ---------------------------------------------------------------------------

/**
 * O cadastro fiscal da loja. Banco sem linha = "sem cadastro" (estado normal de
 * toda loja até a lojista configurar); linha que o app não entende = "sem
 * cadastro" COM aviso. Nunca um regime padrão.
 */
export function useCadastroFiscal(
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<LeituraDoCadastroFiscal> {
  return useConsultaFinanceira(
    ativo ? "fiscal-cadastro" : null,
    lerCadastroFiscal,
    versao,
  );
}

/** A linha única de `fiscal_cadastro`, como o banco tem AGORA (sem prazo nem cache). */
async function lerCadastroFiscal(): Promise<LeituraDoCadastroFiscal> {
  const { data, error } = await supabase
    .from("fiscal_cadastro")
    .select(
      "regime, atividade, aberta_em, vende_no_app_desde, atualizado_em, atualizado_por",
    )
    .maybeSingle();
  if (error) throw falhaDeLeitura(error, "fiscal");
  return parseCadastroFiscal(data);
}

/** Uma alteração do cadastro: quando, quem, e o antes/depois como o banco guardou. */
export type LinhaDoLogFiscal = Pick<
  Database["public"]["Tables"]["fiscal_cadastro_log"]["Row"],
  "id" | "quem" | "quando" | "antes" | "depois"
>;

/** O número de alterações que a tela mostra. */
export const ALTERACOES_MOSTRADAS = 5;

/** As últimas alterações do cadastro, da mais nova para a mais antiga. */
export function useLogDoCadastroFiscal(
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<LinhaDoLogFiscal[]> {
  return useConsultaFinanceira(
    ativo ? "fiscal-cadastro-log" : null,
    async () => {
      const { data, error } = await supabase
        .from("fiscal_cadastro_log")
        .select("id, quem, quando, antes, depois")
        // O `id` desempata duas alterações no mesmo instante.
        .order("quando", { ascending: false })
        .order("id", { ascending: false })
        .limit(ALTERACOES_MOSTRADAS);
      if (error) throw falhaDeLeitura(error, "fiscal");
      return Array.isArray(data) ? data : [];
    },
    versao,
  );
}

/**
 * Uma guia lançada: as colunas do caderno MAIS `data_realizacao` (a data do "pago" no
 * arquivo do contador) e as três que a folha de baixa pede para "Pagar" a guia da
 * tela: `id`, `descricao` e `conta_id`.
 */
export type GuiaLida = LancamentoDaGuia &
  Pick<
    Database["public"]["Tables"]["fin_lancamentos"]["Row"],
    "id" | "descricao" | "conta_id" | "data_realizacao"
  >;

/**
 * As guias lançadas na categoria de impostos: sem as canceladas, pela COMPETÊNCIA.
 * A competência da guia é o dia 1 do mês das vendas, então o limite de baixo é o
 * dia 1 do mês em que o período começa (como o caderno): um período que começa no
 * dia 15 ainda conta a guia desse mês. A tela e o arquivo do contador leem por aqui:
 * as duas veem a mesma guia.
 */
async function lerGuiasDoPeriodo(
  periodo: IntervaloDeDatas,
): Promise<GuiaLida[]> {
  return lerEmPaginasComContagem(
    async (de, ate) => {
      const { data, count, error } = await supabase
        .from("fin_lancamentos")
        .select(
          "id, descricao, conta_id, valor, status, data_competencia, data_vencimento, data_realizacao",
          { count: "exact" },
        )
        .eq("categoria_id", CATEGORIA_DE_IMPOSTOS_ID)
        .neq("status", "cancelado")
        .gte("data_competencia", `${periodo.inicio.slice(0, 7)}-01`)
        .lte("data_competencia", periodo.fim)
        .order("data_competencia", { ascending: true })
        .order("id", { ascending: true })
        .range(de, ate);
      if (error) {
        // A primeira consulta ainda explica no caderno falta de acesso ou de instalação.
        throw new ErroDeLeituraDasGuias(
          de === 0 ? falhaDeLeitura(error, "financeiro").message : undefined,
        );
      }
      return { data, count };
    },
    () => new ErroDeLeituraDasGuias(),
  );
}

export function useGuiasDeImpostos(
  periodo: IntervaloDeDatas | null,
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<GuiaLida[]> {
  return useConsultaFinanceira(
    ativo && periodo ? `fiscal-guias:${periodo.inicio}:${periodo.fim}` : null,
    async () => {
      if (!periodo) throw new Error("sem período");
      return lerGuiasDoPeriodo(periodo);
    },
    versao,
  );
}

/** A loja tem cadastro fiscal (qualquer regime)? Só então a série é lida. */
function temCadastro(cadastro: LeituraDoCadastroFiscal | null): boolean {
  return cadastro?.estado === "com_cadastro";
}

/**
 * Uma DRE por mês (`fin_dre`, a MESMA do Resultado), na ordem dos meses. SÓ para quem
 * tem cadastro fiscal: com `cadastro` ausente (ainda lendo ou leitura falha) ou sem
 * cadastro, não lê nada. Quem escolhe QUANTOS meses ler é a aba: o medidor do MEI e a
 * estimativa do Simples pedem uma série longa, e todo regime com cadastro lê os 3 meses do
 * caderno para a linha "Vendas registradas no app" (decisão do sócio, 25/11/2026). Com UM
 * mês também lê (o medidor do MEI começa em janeiro), diferente de `useDreMensal`, que pede
 * dois ou mais.
 */
export function useSerieDaReceita(
  meses: readonly IntervaloDeDatas[],
  cadastro: LeituraDoCadastroFiscal | null,
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<DreFinanceira[]> {
  const primeiro = meses.at(0);
  const ultimo = meses.at(-1);
  return useConsultaFinanceira(
    ativo && primeiro && ultimo && temCadastro(cadastro)
      ? `fiscal-dre:${primeiro.inicio}:${ultimo.fim}`
      : null,
    () => Promise.all(meses.map((mes) => lerDre(mes))),
    versao,
  );
}

// ---------------------------------------------------------------------------
// Arquivo para o contador
// ---------------------------------------------------------------------------

const FRASE_SESSAO_MUDOU =
  "Sua sessão mudou ou acabou. Entre de novo para exportar o arquivo.";

const IDS_POR_CONSULTA_DE_CANCELAMENTOS = 100;
const FRASE_CANCELAMENTOS_INCOMPLETOS =
  "Não consegui ler todos os pedidos cancelados do período.";

function dividirEmBlocos<T>(itens: readonly T[], tamanho: number): T[][] {
  const blocos: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) {
    blocos.push(itens.slice(i, i + tamanho));
  }
  return blocos;
}

async function lerExtratoDoIntervalo(
  periodo: IntervaloDeDatas,
): Promise<LinhaDoExtrato[]> {
  const { data, error } = await supabase.rpc("fin_extrato", {
    p_inicio: periodo.inicio,
    p_fim: periodo.fim,
  });
  if (error) throw falhaDeLeitura(error, "financeiro");
  return parseExtrato(data);
}

/**
 * Lê os pedidos pagos e cancelados elegíveis (espelhando o CTE `cancelados` de
 * `fin_dre`, migration 20261690000000):
 *  - os do período entram no CSV na data do cancelamento (já descontando saídas
 *    anteriores a essa data);
 *  - os de períodos anteriores também são devolvidos para suprimir estornos e
 *    devoluções concluídos depois do cancelamento (sem duplo desconto).
 *
 * Para saídas anteriores a `periodo.inicio`, confere apenas os pedidos do período
 * que nasceram ou foram pagos antes dele, consultando somente colunas autorizadas
 * de `order_refunds` e `devolucoes` (nunca `saida_registrada_em` nem
 * `origem_saida`, que não têm SELECT de coluna para `authenticated`) e, só quando
 * existe alguma saída potencial, chama `fin_extrato` (SECURITY DEFINER) nas
 * fatias anteriores de até 400 dias para obter a data exata de `fin__movimentos`.
 */
async function lerCancelamentosParaOContador(
  periodo: IntervaloDeDatas,
): Promise<CancelamentoDoCsv[]> {
  const erroIncompleto = () =>
    new ErroDeLeituraFiscal(FRASE_CANCELAMENTOS_INCOMPLETOS);

  const pedidos = await lerEmPaginasComContagem<PedidoCanceladoParaContador>(
    async (de, ate) => {
      const { data, count, error } = await supabase
        .from("marketplace_orders")
        .select(
          "id, total, payment_status, pagamento_recebido_em, paid_at, cancelled_after_shipping, returned_to_seller_at, created_at, customer_name, canal, estorno_manual_registrado_em, updated_at",
          { count: "exact" },
        )
        .eq("status", "cancelled")
        .in("payment_status", [...STATUS_DE_PAGAMENTO_CONCLUIDO])
        .order("id", { ascending: true })
        .range(de, ate);
      if (error) throw falhaDeLeitura(error, "financeiro");
      return { data, count };
    },
    erroIncompleto,
  );

  // Pré-filtro barato antes de buscar histórico: só quem foi pago de verdade
  // e não está esperando a mercadoria voltar de um envio cancelado.
  const candidatos = pedidos.filter(
    (p) =>
      (p.pagamento_recebido_em !== null || p.paid_at !== null) &&
      !(
        p.cancelled_after_shipping === true && p.returned_to_seller_at === null
      ),
  );
  if (candidatos.length === 0) return [];

  const historico: HistoricoDeCancelamentoParaContador[] = [];
  for (const bloco of dividirEmBlocos(
    candidatos.map((p) => p.id),
    IDS_POR_CONSULTA_DE_CANCELAMENTOS,
  )) {
    const linhas = await lerEmPaginasComContagem<
      HistoricoDeCancelamentoParaContador & { id: string }
    >(async (de, ate) => {
      const { data, count, error } = await supabase
        .from("marketplace_order_history")
        .select("id, order_id, old_status, created_at", { count: "exact" })
        .in("order_id", bloco)
        .eq("new_status", "cancelled")
        .order("id", { ascending: true })
        .range(de, ate);
      if (error) throw falhaDeLeitura(error, "financeiro");
      return { data, count };
    }, erroIncompleto);
    historico.push(...linhas);
  }

  const elegiveis = resolverPedidosCancelados(candidatos, historico);
  if (elegiveis.length === 0) return [];

  // Só pedidos cancelados DENTRO do período pedido que nasceram ou foram pagos
  // antes dele podem ter estorno/devolução realizado antes de `periodo.inicio`.
  const candidatosComSaidaAnterior = elegiveis.filter(
    (e) =>
      e.dia >= periodo.inicio &&
      e.dia <= periodo.fim &&
      (e.diaPagamento < periodo.inicio ||
        e.diaCriacao === null ||
        e.diaCriacao < periodo.inicio ||
        (e.estornado &&
          e.diaEstornoExterno !== null &&
          e.diaEstornoExterno < periodo.inicio)),
  );
  if (candidatosComSaidaAnterior.length === 0) {
    return montarCancelamentosDoCsv(elegiveis);
  }

  const estornosConcluidos: {
    id: string;
    order_id: string;
    concluido_em: string | null;
  }[] = [];
  const devolucoesManuais: {
    id: string;
    order_id: string;
    concluida_em: string | null;
  }[] = [];

  for (const bloco of dividirEmBlocos(
    candidatosComSaidaAnterior.map((e) => e.pedidoId),
    IDS_POR_CONSULTA_DE_CANCELAMENTOS,
  )) {
    const [estornosDoBloco, devolucoesDoBloco] = await Promise.all([
      lerEmPaginasComContagem<{
        id: string;
        order_id: string;
        concluido_em: string | null;
      }>(async (de, ate) => {
        const { data, count, error } = await supabase
          .from("order_refunds")
          .select("id, order_id, concluido_em", { count: "exact" })
          .in("order_id", bloco)
          .eq("status", "concluido")
          .not("concluido_em", "is", null)
          .order("id", { ascending: true })
          .range(de, ate);
        if (error) throw falhaDeLeitura(error, "financeiro");
        return { data, count };
      }, erroIncompleto),
      lerEmPaginasComContagem<{
        id: string;
        order_id: string;
        concluida_em: string | null;
      }>(async (de, ate) => {
        const { data, count, error } = await supabase
          .from("devolucoes")
          .select("id, order_id, concluida_em", { count: "exact" })
          .in("order_id", bloco)
          .eq("status", "concluida")
          .eq("reembolso_manual", true)
          .gt("valor_reembolso", 0)
          .order("id", { ascending: true })
          .range(de, ate);
        if (error) throw falhaDeLeitura(error, "financeiro");
        return { data, count };
      }, erroIncompleto),
    ]);
    estornosConcluidos.push(...estornosDoBloco);
    devolucoesManuais.push(...devolucoesDoBloco);
  }

  const comAlgumaSaida = new Set<string>();
  for (const e of candidatosComSaidaAnterior) {
    if (e.estornado) comAlgumaSaida.add(e.pedidoId.toLowerCase());
  }
  for (const r of estornosConcluidos) {
    comAlgumaSaida.add(r.order_id.toLowerCase());
  }
  for (const d of devolucoesManuais) {
    comAlgumaSaida.add(d.order_id.toLowerCase());
  }
  if (comAlgumaSaida.size === 0) {
    return montarCancelamentosDoCsv(elegiveis);
  }

  const diasAnteriores: string[] = [];
  const incluirSeAnterior = (dia: string | null) => {
    if (dia && dia < periodo.inicio) diasAnteriores.push(dia);
  };
  for (const e of candidatosComSaidaAnterior) {
    if (!comAlgumaSaida.has(e.pedidoId.toLowerCase())) continue;
    incluirSeAnterior(e.diaCriacao);
    incluirSeAnterior(e.diaPagamento);
    incluirSeAnterior(e.diaEstornoExterno);
  }
  for (const r of estornosConcluidos) {
    incluirSeAnterior(diaNoFusoDaLoja(r.concluido_em));
  }
  for (const d of devolucoesManuais) {
    incluirSeAnterior(diaNoFusoDaLoja(d.concluida_em));
  }

  const menorDiaAnterior = diasAnteriores.sort().at(0);
  if (!menorDiaAnterior) {
    return montarCancelamentosDoCsv(elegiveis);
  }

  const fatias = fatiasDeIntervalo(
    menorDiaAnterior,
    diaAnteriorIso(periodo.inicio),
  );
  const extratosAnteriores = await Promise.all(
    fatias.map((fatia) => lerExtratoDoIntervalo(fatia)),
  );
  const linhasAnteriores = extratosAnteriores.flat();

  const limitePorPedido = new Map<string, string>();
  for (const e of candidatosComSaidaAnterior) {
    const chave = e.pedidoId.toLowerCase();
    if (comAlgumaSaida.has(chave)) {
      limitePorPedido.set(chave, periodo.inicio);
    }
  }
  const saidasAnteriores = somarSaidasAnterioresPorPedido(
    linhasAnteriores,
    limitePorPedido,
  );
  return montarCancelamentosDoCsv(elegiveis, saidasAnteriores);
}

/**
 * Lê o que o arquivo do contador precisa do período (`modo` + `referencia`, a mesma
 * referência do gerador): o extrato (`fin_extrato`, vendas e devoluções), as guias
 * lançadas e os pedidos pagos e cancelados (em paridade com `fin_dre`). SÓ lê, e
 * entrega todas as leituras inteiras ou rejeita: arquivo parcial nunca sai daqui.
 *
 * CONFERÊNCIA DE SESSÃO: as tabelas lidas sob RLS devolvem lista VAZIA sem erro se
 * a sessão acabou (ou trocou de conta no tablet do balcão), o que o arquivo trataria
 * como "esta loja não teve guia nem cancelamento". Por isso a conta que abriu a tela
 * (`contaId`) é conferida ANTES e DEPOIS das leituras, e conta diferente, ausente ou
 * que não respondeu rejeita. Prazo de 20 s no conjunto (rede que conecta e não
 * responde não deixa o botão girando para sempre).
 */
export async function lerLinhasParaOContador(
  periodoPedido: { readonly modo: ModoDoCsv; readonly referencia: string },
  contaId: string | null,
): Promise<
  Pick<EntradaDoCsvDoContador, "extrato" | "guias" | "cancelamentos">
> {
  // Referência torta é erro de quem chamou: lança antes de gastar rede.
  const periodo = periodoDaReferencia(
    periodoPedido.modo,
    periodoPedido.referencia,
  );
  if (contaId === null) throw new ErroDeLeituraFiscal(FRASE_SESSAO_MUDOU);
  const dono: string = contaId;

  async function conferirASessao() {
    if (!(await sessaoAindaEhDoDono(dono))) {
      throw new ErroDeLeituraFiscal(FRASE_SESSAO_MUDOU);
    }
  }

  return aguardarComPrazo(
    (async () => {
      await conferirASessao();
      const [extrato, guias, cancelamentos] = await Promise.all([
        lerExtratoDoIntervalo(periodo),
        lerGuiasDoPeriodo(periodo),
        lerCancelamentosParaOContador(periodo),
      ]);
      await conferirASessao();
      return { extrato, guias, cancelamentos };
    })(),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    () => erroDeConsultaSemResposta(),
  );
}

// ---------------------------------------------------------------------------
// Escrita do cadastro
// ---------------------------------------------------------------------------

/** O prazo da gravação: o mesmo das escritas do Financeiro. */
const PRAZO_DE_SALVAR_O_CADASTRO_MS = 30_000;

/**
 * Falha ao salvar o cadastro, com a frase pronta. `semResposta`: não dá para
 * saber se o servidor gravou (prazo estourado ou queda de rede) — a tela deve
 * mandar conferir e NÃO repetir sozinha. `false`: o servidor recusou.
 */
export class ErroDoCadastroFiscal extends Error {
  readonly semResposta: boolean;
  constructor(mensagem: string, semResposta: boolean) {
    super(mensagem);
    this.name = "ErroDoCadastroFiscal";
    this.semResposta = semResposta;
  }
}

const FEITO = "o cadastro fiscal foi salvo";
const ONDE = "o cadastro fiscal";

function falhaAoSalvar(erro: unknown): ErroDoCadastroFiscal {
  if (erro instanceof ErroDoCadastroFiscal) return erro;
  const codigo = codigoDe(erro);
  // Quem barra é o banco (dono da loja + admin atual): ele responde 42501.
  if (codigo === "42501") {
    return new ErroDoCadastroFiscal(FRASE_SO_O_DONO_ALTERA, false);
  }
  if (
    codigo === "PGRST202" ||
    codigo === "42883" ||
    tabelaAusente(erro) ||
    mensagemDe(erro).includes("Could not find the function")
  ) {
    return new ErroDoCadastroFiscal(FRASE_CADASTRO_NAO_INSTALADO, false);
  }
  // Queda de rede sem resposta do banco: pode ter gravado.
  if (ehFalhaDeRedeSemCodigo(erro)) {
    return new ErroDoCadastroFiscal(
      fraseDeGravacaoSemConfirmacao(FEITO, ONDE),
      true,
    );
  }
  return new ErroDoCadastroFiscal(mensagemDeErroFinanceiro(erro), false);
}

/**
 * Grava o cadastro fiscal pelo RPC `fiscal_cadastro_salvar`. Recebe o payload JÁ
 * validado por `montarPayloadDoCadastro` (a tela não chega aqui com erro de
 * formulário) e manda exatamente os quatro campos dele, nada além.
 *
 * Devolve o cadastro como o banco respondeu. Falha lança `ErroDoCadastroFiscal`
 * com a frase pronta. É UMA chamada: nunca repete por conta própria, nem no prazo
 * estourado nem na queda de rede; a resposta tardia é descartada.
 */
export async function salvarCadastroFiscal(
  payload: PayloadDoCadastroFiscal,
): Promise<LeituraDoCadastroFiscal> {
  const p: Json = {
    regime: payload.regime,
    atividade: payload.atividade,
    aberta_em: payload.aberta_em,
    vende_no_app_desde: payload.vende_no_app_desde,
  };
  try {
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(supabase.rpc("fiscal_cadastro_salvar", { p })),
      PRAZO_DE_SALVAR_O_CADASTRO_MS,
      () =>
        new ErroDoCadastroFiscal(
          `A internet demorou demais e não deu para confirmar se ${FEITO}. Feche esta tela e confira ${ONDE} antes de repetir.`,
          true,
        ),
    );
    if (error) throw error;
    // O banco gravou. Resposta que o app não entende vira "sem cadastro" (com
    // aviso), não erro: a tela relê o cadastro depois, e dizer "falhou" aqui faria
    // a lojista repetir uma gravação que deu certo.
    return parseCadastroFiscal(data);
  } catch (erro) {
    throw falhaAoSalvar(erro);
  }
}

// A releitura vem ANTES de gravar: se ela falha, nada foi ao banco e repetir é
// seguro (nunca é "sem resposta").
const FRASE_RELEITURA_DEMOROU =
  "A internet demorou demais e nada foi salvo. Toque em Salvar de novo.";
const FRASE_RELEITURA_SEM_CONEXAO =
  "A conexão falhou e nada foi salvo. Confira a internet e toque em Salvar de novo.";

function falhaAoReler(erro: unknown): ErroDoCadastroFiscal {
  if (erro instanceof ErroDoCadastroFiscal) return erro;
  // Frase já pronta pela leitura (tabela ausente, recusa do banco).
  if (erro instanceof ErroDeLeituraFiscal) {
    return new ErroDoCadastroFiscal(erro.message, false);
  }
  if (ehFalhaDeRedeSemCodigo(erro)) {
    return new ErroDoCadastroFiscal(FRASE_RELEITURA_SEM_CONEXAO, false);
  }
  return new ErroDoCadastroFiscal(mensagemDeErroFinanceiro(erro), false);
}

/**
 * Grava SÓ o que a folha mexeu. O RPC recebe a foto inteira, então primeiro relê o
 * cadastro de agora e põe os campos mexidos por cima dele (`juntarAoCadastroDeAgora`):
 * o que outro aparelho gravou enquanto a folha estava aberta, e esta folha não
 * mexeu, fica como está. A releitura tem o prazo das consultas do painel; falha ou
 * prazo estourado nela lança `ErroDoCadastroFiscal` com `semResposta: false` (nada
 * foi ao banco). Depois, é a mesma gravação de `salvarCadastroFiscal`.
 *
 * Sobra uma janela: outro aparelho que grave ENTRE a releitura e a gravação (uma ida
 * e volta) ainda é sobrescrito nos campos não mexidos. Fechá-la exige o banco juntar
 * sob a trava dele.
 */
export async function salvarCadastroFiscalSoOMexido(
  daFolha: PayloadDoCadastroFiscal,
  mexidos: ReadonlyArray<CampoDoPayloadFiscal>,
): Promise<LeituraDoCadastroFiscal> {
  let agora: LeituraDoCadastroFiscal;
  try {
    agora = await aguardarComPrazo(
      lerCadastroFiscal(),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      () => new ErroDoCadastroFiscal(FRASE_RELEITURA_DEMOROU, false),
    );
  } catch (erro) {
    throw falhaAoReler(erro);
  }
  return salvarCadastroFiscal(
    juntarAoCadastroDeAgora(
      daFolha,
      mexidos,
      agora.estado === "com_cadastro" ? agora.cadastro : null,
    ),
  );
}
