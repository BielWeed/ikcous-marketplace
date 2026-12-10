// Leitura e escrita do Financeiro do painel (RPCs `fin_*`).
//
// SEM biblioteca de cache de consulta no projeto: cada leitura é um
// `useConsultaFinanceira` com três travas:
//   1. `chave === null` não busca nada — é assim que a tela desliga a busca
//      quando não está ativa (`active` do roteador) ou sem período válido;
//   2. resposta velha nunca sobrescreve a nova (troca rápida de período);
//   3. um cache POR TELA (Map no contexto, criado pela view) guarda a última
//      resposta de cada chave: voltar a uma aba mostra o que já se sabia e
//      atualiza por baixo, sem piscar o esqueleto.
// Depois de QUALQUER escrita a view sobe a `versao`, e toda consulta viva
// busca de novo — saldo, extrato, previstos, DRE e caixa mudam juntos.
//
// As escritas são funções simples (não hooks): devolvem o que a RPC
// devolveu, já validado, e deixam o erro cru subir — quem chama traduz com
// `mensagemDeErroFinanceiro` e mostra na folha.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  ErroDePrazoFinanceiro,
  mensagemDeErroFinanceiro,
  parseCaixaAtual,
  parseCaixaHistorico,
  parseCategorias,
  parseContas,
  parseDre,
  parseExtrato,
  parseFechamento,
  parseIdsSalvos,
  parseMovimentoDeCaixa,
  parsePrevistos,
  parseResumo,
} from "@/lib/financeiro";
import {
  MENSAGEM_CONEXAO_LENTA,
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import type { Json } from "@/types/database.types";
import {
  CONTA_CAIXA_DA_LOJA,
  type CaixaAtual,
  type CategoriaFinanceira,
  type ContaFinanceira,
  type DataIso,
  type DreFinanceira,
  type FechamentoDeCaixa,
  type IntervaloDeDatas,
  type LancamentoPrevisto,
  type LinhaDoExtrato,
  type PayloadDaCategoria,
  type PayloadDaConta,
  type PayloadDoLancamento,
  type ResultadoDoMovimentoDeCaixa,
  type ResumoFinanceiro,
  type SessaoDeCaixa,
} from "@/types/financeiro";

// ---------------------------------------------------------------------------
// Consulta genérica
// ---------------------------------------------------------------------------

/** Cache da tela do Financeiro: criado pela view, vive enquanto ela vive. */
export const ContextoDoCacheFinanceiro = createContext<Map<
  string,
  unknown
> | null>(null);

export interface ConsultaFinanceira<T> {
  readonly dados: T | null;
  /** Buscando (a primeira vez OU atualizando por baixo de dados antigos). */
  readonly carregando: boolean;
  /** Frase pronta para a tela (nunca o erro cru). */
  readonly erro: string | null;
  readonly recarregar: () => void;
}

interface EstadoDaConsulta<T> {
  readonly chave: string | null;
  readonly dados: T | null;
  readonly erro: string | null;
  readonly carregando: boolean;
}

function lerCache<T>(
  cache: Map<string, unknown> | null,
  chave: string | null,
): T | null {
  if (!cache || chave === null) return null;
  return (cache.get(chave) as T | undefined) ?? null;
}

export function useConsultaFinanceira<T>(
  chave: string | null,
  carregar: () => Promise<T>,
  versao: number,
): ConsultaFinanceira<T> {
  const cache = useContext(ContextoDoCacheFinanceiro);
  const [estado, setEstado] = useState<EstadoDaConsulta<T>>(() => ({
    chave,
    dados: lerCache<T>(cache, chave),
    erro: null,
    carregando: chave !== null,
  }));
  const [tentativa, setTentativa] = useState(0);
  const carregarRef = useRef(carregar);
  useEffect(() => {
    carregarRef.current = carregar;
  });

  useEffect(() => {
    if (chave === null) return;
    let viva = true;
    setEstado((anterior) =>
      anterior.chave === chave
        ? { ...anterior, carregando: true, erro: null }
        : {
            chave,
            dados: lerCache<T>(cache, chave),
            erro: null,
            carregando: true,
          },
    );
    // Rede "pendurada" (conecta e não responde): sem prazo o esqueleto girava
    // para sempre e o valor de antes ficava na tela sem aviso. Estourou = erro
    // (com "Tentar de novo" e, havendo dado antigo, "Valor de antes"). O prazo só
    // encerra a ESPERA da tela: é leitura, não grava nada.
    aguardarComPrazo(
      carregarRef.current(),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      erroDeConsultaSemResposta,
    ).then(
      (dados) => {
        if (!viva) return;
        cache?.set(chave, dados);
        setEstado({ chave, dados, erro: null, carregando: false });
      },
      (erro: unknown) => {
        if (!viva) return;
        setEstado((anterior) => ({
          chave,
          dados: anterior.chave === chave ? anterior.dados : null,
          erro: ehConsultaSemResposta(erro)
            ? MENSAGEM_CONEXAO_LENTA
            : mensagemDeErroFinanceiro(erro),
          carregando: false,
        }));
      },
    );
    return () => {
      viva = false;
    };
  }, [chave, versao, tentativa, cache]);

  const recarregar = useCallback(() => setTentativa((t) => t + 1), []);

  if (estado.chave !== chave) {
    return {
      dados: lerCache<T>(cache, chave),
      carregando: chave !== null,
      erro: null,
      recarregar,
    };
  }
  return {
    dados: estado.dados,
    carregando: estado.carregando,
    erro: estado.erro,
    recarregar,
  };
}

// ---------------------------------------------------------------------------
// Leituras
// ---------------------------------------------------------------------------

const chaveDoIntervalo = (prefixo: string, intervalo: IntervaloDeDatas) =>
  `${prefixo}:${intervalo.inicio}:${intervalo.fim}`;

export function useResumoFinanceiro(
  intervalo: IntervaloDeDatas | null,
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<ResumoFinanceiro> {
  return useConsultaFinanceira(
    ativo && intervalo ? chaveDoIntervalo("resumo", intervalo) : null,
    async () => {
      if (!intervalo) throw new Error("sem período");
      const { data, error } = await supabase.rpc("fin_resumo", {
        p_inicio: intervalo.inicio,
        p_fim: intervalo.fim,
      });
      if (error) throw error;
      return parseResumo(data);
    },
    versao,
  );
}

export function useExtratoFinanceiro(
  intervalo: IntervaloDeDatas | null,
  contaId: string | null,
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<LinhaDoExtrato[]> {
  return useConsultaFinanceira(
    ativo && intervalo
      ? `${chaveDoIntervalo("extrato", intervalo)}:${contaId ?? "todas"}`
      : null,
    async () => {
      if (!intervalo) throw new Error("sem período");
      const { data, error } = await supabase.rpc("fin_extrato", {
        p_inicio: intervalo.inicio,
        p_fim: intervalo.fim,
        p_conta_id: contaId,
      });
      if (error) throw error;
      return parseExtrato(data);
    },
    versao,
  );
}

export function usePrevistosFinanceiros(
  tipo: "entrada" | "saida",
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<LancamentoPrevisto[]> {
  return useConsultaFinanceira(
    ativo ? `previstos:${tipo}` : null,
    async () => {
      const { data, error } = await supabase.rpc("fin_previstos", {
        p_tipo: tipo,
      });
      if (error) throw error;
      return parsePrevistos(data);
    },
    versao,
  );
}

export function useDreFinanceira(
  intervalo: IntervaloDeDatas | null,
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<DreFinanceira> {
  return useConsultaFinanceira(
    ativo && intervalo ? chaveDoIntervalo("dre", intervalo) : null,
    async () => {
      if (!intervalo) throw new Error("sem período");
      return lerDre(intervalo);
    },
    versao,
  );
}

export async function lerDre(
  intervalo: IntervaloDeDatas,
): Promise<DreFinanceira> {
  const { data, error } = await supabase.rpc("fin_dre", {
    p_inicio: intervalo.inicio,
    p_fim: intervalo.fim,
  });
  if (error) throw error;
  return parseDre(data);
}

/** Uma DRE por mês do período (colunas mês a mês), na ordem dos meses. */
export function useDreMensal(
  meses: readonly IntervaloDeDatas[],
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<DreFinanceira[]> {
  const primeiro = meses.at(0);
  const ultimo = meses.at(-1);
  return useConsultaFinanceira(
    ativo && primeiro && ultimo && meses.length > 1
      ? `dre-mensal:${primeiro.inicio}:${ultimo.fim}`
      : null,
    () => Promise.all(meses.map((mes) => lerDre(mes))),
    versao,
  );
}

export function useContasFinanceiras(
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<ContaFinanceira[]> {
  return useConsultaFinanceira(
    ativo ? "contas" : null,
    async () => {
      const { data, error } = await supabase.rpc("fin_contas_listar");
      if (error) throw error;
      return parseContas(data);
    },
    versao,
  );
}

export function useCategoriasFinanceiras(
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<CategoriaFinanceira[]> {
  return useConsultaFinanceira(
    ativo ? "categorias" : null,
    async () => {
      const { data, error } = await supabase.rpc("fin_categorias_listar");
      if (error) throw error;
      return parseCategorias(data);
    },
    versao,
  );
}

/**
 * O caixa vem EMBRULHADO (`{sessao}`): `dados === null` é "ainda não sei";
 * `dados.sessao === null` é "sei, e está FECHADO" — sem o envelope as duas
 * coisas seriam o mesmo `null`.
 */
export function useCaixaAtual(
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<{
  readonly sessao: CaixaAtual | null;
  readonly conferidoEm?: string;
}> {
  return useConsultaFinanceira(
    ativo ? "caixa-atual" : null,
    async () => {
      const { data, error } = await supabase.rpc("fin_caixa_atual");
      if (error) throw error;
      return {
        sessao: parseCaixaAtual(data),
        conferidoEm: new Date().toISOString(),
      };
    },
    versao,
  );
}

export function useHistoricoDoCaixa(
  ativo: boolean,
  versao: number,
): ConsultaFinanceira<SessaoDeCaixa[]> {
  return useConsultaFinanceira(
    ativo ? "caixa-historico" : null,
    async () => {
      const { data, error } = await supabase.rpc("fin_caixa_historico", {
        p_limite: 30,
      });
      if (error) throw error;
      return parseCaixaHistorico(data);
    },
    versao,
  );
}

/**
 * Não encerrar uma divergência sem conseguir reler os registros do caixa. Rede
 * "pendurada" (conecta e não responde): sem prazo a folha de onde veio a
 * divergência ficava em "Abrindo…"/"Salvando…" para sempre, sem poder fechar.
 * Estourou = rejeita, a folha solta e manda conferir o caixa. É só leitura.
 */
export async function conferirCaixaParaReconciliar(): Promise<void> {
  const [atual, historico] = await aguardarComPrazo(
    Promise.all([
      supabase.rpc("fin_caixa_atual"),
      supabase.rpc("fin_caixa_historico", { p_limite: 30 }),
    ]),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    () =>
      new ErroDePrazoFinanceiro(
        "A internet demorou demais para conferir o caixa. Feche esta tela e confira o caixa antes de tentar de novo.",
      ),
  );
  if (atual.error) throw atual.error;
  if (historico.error) throw historico.error;
  parseCaixaAtual(atual.data);
  parseCaixaHistorico(historico.data);
}

/**
 * Depois de um fechamento com `replay` (o banco achou o caixa já fechado): qual
 * caixa está aberto AGORA e quando aquele fechou. É o que separa a queda de
 * rede de agora da tela que ficou velha. Só leitura, com prazo; erro sobe.
 */
export async function conferirCaixaDepoisDoReplay(sessaoId: string): Promise<{
  readonly caixaAbertoId: string | null;
  readonly fechadoEm: string | null;
}> {
  const [atual, historico] = await aguardarComPrazo(
    Promise.all([
      supabase.rpc("fin_caixa_atual"),
      supabase.rpc("fin_caixa_historico", { p_limite: 30 }),
    ]),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    () =>
      new ErroDePrazoFinanceiro(
        "A internet demorou demais para conferir o caixa. Feche esta tela e confira o caixa antes de tentar de novo.",
      ),
  );
  if (atual.error) throw atual.error;
  if (historico.error) throw historico.error;
  return {
    caixaAbertoId: parseCaixaAtual(atual.data)?.id ?? null,
    fechadoEm:
      parseCaixaHistorico(historico.data).find((s) => s.id === sessaoId)
        ?.fechadoEm ?? null,
  };
}

/**
 * Relê o caixa aberto AGORA (só leitura, com prazo). Usada ao confirmar o
 * fechamento para conferir se o esperado mudou em outro aparelho.
 */
export async function lerCaixaAtualAgora(): Promise<CaixaAtual | null> {
  const { data, error } = await aguardarComPrazo(
    Promise.resolve(supabase.rpc("fin_caixa_atual")),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    erroDeConsultaSemResposta,
  );
  if (error) throw error;
  return parseCaixaAtual(data);
}

/**
 * Relê o saldo atual da conta "Caixa da loja" AGORA (só leitura, com prazo).
 * Usada ao confirmar a abertura para conferir se o saldo do sistema mudou em
 * outro aparelho antes de gravar.
 */
export async function lerSaldoDoCaixaAgora(): Promise<number | null> {
  const { data, error } = await aguardarComPrazo(
    Promise.resolve(supabase.rpc("fin_contas_listar")),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    erroDeConsultaSemResposta,
  );
  if (error) throw error;
  return (
    parseContas(data).find((conta) => conta.id === CONTA_CAIXA_DA_LOJA)
      ?.saldo ?? null
  );
}

// ---------------------------------------------------------------------------
// Escritas (a view sobe a `versao` depois de cada uma)
// ---------------------------------------------------------------------------

/** Os payloads são objetos simples; o supabase-js pede `Json`. */
const comoJson = (valor: object): Json => valor as unknown as Json;

/**
 * Rede "pendurada" (conecta e não responde): a folha não fica em "Salvando…"
 * para sempre. O prazo solta a tela, mas não cancela a gravação no servidor —
 * por isso a frase manda conferir antes de repetir. Nunca repete sozinho.
 */
function comPrazo<T>(
  requisicao: PromiseLike<T>,
  feito: string,
  onde: string,
): Promise<T> {
  return aguardarComPrazo(
    Promise.resolve(requisicao),
    30_000,
    () =>
      new ErroDePrazoFinanceiro(
        `A internet demorou demais e não deu para confirmar se ${feito}. Feche esta tela e confira ${onde} antes de tentar de novo.`,
      ),
  );
}

export async function salvarLancamento(
  payload: PayloadDoLancamento,
): Promise<string[]> {
  const { data, error } = await supabase.rpc("fin_lancamento_salvar", {
    p: comoJson(payload),
  });
  if (error) throw error;
  return parseIdsSalvos(data);
}

export async function baixarLancamento(args: {
  id: string;
  data?: DataIso;
  contaId: string | null;
}): Promise<void> {
  const { error } = await comPrazo(
    supabase.rpc("fin_lancamento_baixar", {
      p_id: args.id,
      ...(args.data === undefined ? {} : { p_data: args.data }),
      p_conta_id: args.contaId,
    }),
    "a baixa foi registrada",
    "a lista de lançamentos",
  );
  if (error) throw error;
}

export async function cancelarLancamento(args: {
  id: string;
  motivo: string;
}): Promise<void> {
  const { error } = await comPrazo(
    supabase.rpc("fin_lancamento_cancelar", {
      p_id: args.id,
      p_motivo: args.motivo,
    }),
    "o cancelamento foi registrado",
    "a lista de lançamentos",
  );
  if (error) throw error;
}

export async function abrirCaixa(args: {
  valorAbertura: number;
  contaId: string | null;
}): Promise<void> {
  const { error } = await comPrazo(
    supabase.rpc("fin_caixa_abrir", {
      p_valor_abertura: args.valorAbertura,
      p_conta_id: args.contaId,
    }),
    "o caixa foi aberto",
    "o caixa",
  );
  if (error) throw error;
}

export async function movimentarCaixa(args: {
  sessaoId: string;
  chave: string;
  tipo: "sangria" | "suprimento";
  valor: number;
  descricao: string;
  contaContrapartida: string | null;
}): Promise<ResultadoDoMovimentoDeCaixa> {
  const { data, error } = await comPrazo(
    supabase.rpc("fin_caixa_movimentar_com_chave", {
      p_sessao_id: args.sessaoId,
      p_chave: args.chave,
      p_tipo: args.tipo,
      p_valor: args.valor,
      p_descricao: args.descricao,
      p_conta_contrapartida: args.contaContrapartida ?? undefined,
    }),
    "o movimento foi registrado",
    "o caixa",
  );
  if (error) throw error;
  return parseMovimentoDeCaixa(data);
}

export async function fecharCaixa(args: {
  sessaoId: string;
  valorContado: number;
  observacao: string | null;
}): Promise<FechamentoDeCaixa> {
  const { data, error } = await comPrazo(
    supabase.rpc("fin_caixa_fechar_sessao", {
      p_sessao_id: args.sessaoId,
      p_valor_contado: args.valorContado,
      p_observacao: args.observacao ?? undefined,
    }),
    "o caixa foi fechado",
    "o caixa",
  );
  if (error) throw error;
  return parseFechamento(data);
}

export async function salvarConta(
  payload: Partial<PayloadDaConta>,
): Promise<void> {
  const { error } = await comPrazo(
    supabase.rpc("fin_conta_salvar", { p: comoJson(payload) }),
    "a conta foi salva",
    "a lista de contas",
  );
  if (error) throw error;
}

export async function salvarCategoria(
  payload: PayloadDaCategoria,
): Promise<void> {
  const { error } = await comPrazo(
    supabase.rpc("fin_categoria_salvar", { p: comoJson(payload) }),
    "a categoria foi salva",
    "a lista de categorias",
  );
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Preferências da tela
// ---------------------------------------------------------------------------

/** Prefixo `ikcous_` sobrevive à purga do aparelho (localStoragePurgeWhitelist). */
export const CHAVE_VALORES_OCULTOS = "ikcous_financeiro_valores_ocultos";

function lerValoresOcultos(): boolean {
  try {
    return globalThis.localStorage?.getItem(CHAVE_VALORES_OCULTOS) === "1";
  } catch {
    // Aba anônima/armazenamento bloqueado: a tela funciona sem lembrar.
    return false;
  }
}

/** O "olho" que esconde os valores — lembrado neste aparelho. */
export function useValoresOcultos(): readonly [boolean, () => void] {
  const [ocultos, setOcultos] = useState(lerValoresOcultos);
  const alternar = useCallback(() => {
    setOcultos((atual) => {
      const novo = !atual;
      try {
        if (novo) globalThis.localStorage?.setItem(CHAVE_VALORES_OCULTOS, "1");
        else globalThis.localStorage?.removeItem(CHAVE_VALORES_OCULTOS);
      } catch {
        // Sem armazenamento: vale só nesta visita.
      }
      return novo;
    });
  }, []);
  return [ocultos, alternar] as const;
}

const CONSULTA_TELA_LARGA = "(min-width: 1024px)";

function telaLargaAgora(): boolean {
  return (
    typeof globalThis.matchMedia === "function" &&
    globalThis.matchMedia(CONSULTA_TELA_LARGA).matches
  );
}

/**
 * ≥ 1024 px (computador). Sem `matchMedia` (teste/SSR) = celular. Lido já
 * no primeiro render: a folha não pode nascer "de baixo" e pular para a
 * direita no computador.
 */
export function useTelaLarga(): boolean {
  const [larga, setLarga] = useState(telaLargaAgora);
  useEffect(() => {
    if (typeof globalThis.matchMedia !== "function") return;
    const consulta = globalThis.matchMedia(CONSULTA_TELA_LARGA);
    setLarga(consulta.matches);
    const aoMudar = (evento: MediaQueryListEvent) => setLarga(evento.matches);
    consulta.addEventListener?.("change", aoMudar);
    return () => consulta.removeEventListener?.("change", aoMudar);
  }, []);
  return larga;
}
