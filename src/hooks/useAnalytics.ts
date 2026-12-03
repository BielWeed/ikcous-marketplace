import { useAuth } from "@/hooks/useAuth";
import { invalidarVisaoDoCrm } from "@/lib/cache-da-visao-do-crm";
import { DataVault } from "@/lib/dataVault";
import { geracaoDoCofre } from "@/lib/geracao-do-cofre";
import {
  INICIO_HISTORICO_CATEGORIAS,
  fimDoDiaUtcCategorias,
} from "@/lib/intervalo-categorias";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { ehTempoEsgotadoDoBanco } from "@/lib/tempo-esgotado-do-banco";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { useCallback, useEffect, useRef, useState } from "react";

export { INICIO_HISTORICO_CATEGORIAS, fimDoDiaUtcCategorias };

// A RPC `get_admin_analytics_v2` tem `p_limit_days DEFAULT 90`: chamada sem
// argumento, ela devolve só 90 dias de `revenueHistory` — e o botão "Tudo"
// do gráfico do painel promete o histórico inteiro. Dez anos cobrem a vida
// de qualquer loja deste app; os dias vazios antes da primeira venda são
// aparados na exibição (`desdeOPrimeiroDiaDeMovimento`), não aqui.
export const JANELA_TUDO_DIAS = 3650;

async function callRpcWithRetry<T>(
  fn: () => Promise<{ data: T | null; error: any }>,
  retries = 3,
  delay = 500,
): Promise<{ data: T | null; error: any }> {
  let lastError: any = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fn();
      if (!res.error) {
        return res;
      }
      lastError = res.error;

      if (lastError.message?.includes("JWT") || lastError.status === 401) {
        const {
          data: { session },
        } = await supabase.auth.refreshSession();
        if (session) {
          const retryRes = await fn();
          if (!retryRes.error) return retryRes;
          lastError = retryRes.error;
        }
      }

      if (ehTempoEsgotadoDoBanco(lastError)) break;

      if (
        i < retries &&
        (!lastError.status ||
          lastError.status >= 500 ||
          lastError.status === 408)
      ) {
        await new Promise((resolve) => setTimeout(resolve, delay * 2 ** i));
      } else {
        break;
      }
    } catch (err: any) {
      lastError = err;
      if (ehTempoEsgotadoDoBanco(err)) break;
      if (i < retries) {
        await new Promise((resolve) => setTimeout(resolve, delay * 2 ** i));
      } else {
        break;
      }
    }
  }
  return { data: null, error: lastError };
}

// Rede que conecta e não responde: sem prazo, `callRpcWithRetry` ficava pendurada
// e a tela girava para sempre. O prazo cobre a chamada INTEIRA, tentativas
// incluídas. Estourou: rejeita, e o catch de quem chama trata como qualquer erro.
function callRpcComPrazo<T>(
  fn: () => Promise<{ data: T | null; error: any }>,
): Promise<{ data: T | null; error: any }> {
  return aguardarComPrazo(
    callRpcWithRetry<T>(fn),
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    erroDeConsultaSemResposta,
  );
}

export interface DashboardStats {
  today: {
    revenue: number;
    count: number;
    pending: number;
    revenueTrend: number;
    countTrend: number;
  };
  month: {
    revenue: number;
    count: number;
    revenueTrend: number;
    countTrend: number;
  };
  executive: {
    totalRevenue: number;
    totalOrders: number;
    revenueTrend: number;
    ordersTrend: number;
    avgTicket: number;
    avgTicketTrend: number;
    activeCustomers: number;
    activeCustomersTrend: number;
  };
  revenueHistory: Array<{
    date: string;
    full_date: string;
    revenue: number;
    orders: number;
    profit: number;
    cost_sold: number;
  }>;
  topProducts: Array<{
    id: string;
    name: string;
    quantity: number;
    total: number;
    image: string;
  }>;
  inventoryAlerts: number;
  growth?: number;
  inventory?: {
    totalCost: number;
    totalValue: number;
    /** Venda prevista de todo o estoque ativo, inclusive sem custo cadastrado. */
    totalRevenue?: number;
    /** Parte da receita que não permite apurar lucro por faltar custo. */
    revenueWithoutCost?: number;
    /** Cobertura do estoque atual; não são os produtos vendidos sem custo da raiz. */
    productsWithoutCost?: number;
    productsWithCost?: number;
  };
  averageTicket?: number;
  /** Pedidos com `status = 'delivered'`, desde sempre. Opcional: campo novo
   * na RPC `get_admin_analytics_v2`, ainda não aplicado em toda base. */
  deliveredTotal?: number;
  /** Pedidos com `payment_status IN ('pago','pago_apos_expirar',
   * 'recebido_na_entrega') AND status = 'cancelled'` — dinheiro recebido em
   * pedido cancelado. São TRÊS portas desde a migration `20261021000000`
   * (Task 2 de docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md):
   * o cliente que paga o PIX fora do prazo (`pago_apos_expirar`), o pedido
   * já pago que o admin cancela pelo painel (`pago`), que abre com um
   * clique, e agora a loja confirmando que recebeu na mão
   * (`recebido_na_entrega`, sem gateway nenhum). Quem ler só uma delas e
   * escrever um rótulo tipo "pagos depois de expirar" reproduz o defeito
   * que este campo existe para consertar — foi o que quase aconteceu aqui.
   * Mesma ressalva de `deliveredTotal` acima. */
  paidOnCancelled?: number;
  /** Produtos vendidos que ficaram FORA do lucro e do Top 5 "mais lucrativos"
   * por não terem custo cadastrado (migration 20261234). Opcional: a tela
   * sobe antes da migration, e a função antiga não devolve o campo. Leia
   * sempre por `produtosSemCusto()`, que trata ausente/inválido como 0. */
  productsWithoutCost?: number;
}

// Memory cache for SWR pattern
let cachedStats: DashboardStats | null = null;
let cachedCategoryData: any = null;
// PAINEL-10: o cache era servido para QUALQUER range se o throttle
// ainda não tinha expirado — período B mostrava números de A.
let cachedCategoryRange: string | null = null;
let lastStatsFetchTime = 0;
let lastCategoryFetchTime = 0;
// Guarda de ordem das chamadas de resumo executivo: pausar/ativar produtos
// em sequência rápida dispara várias `fetchExecutiveSummary(true)` — e a
// resposta que chegasse POR ÚLTIMO gravava cache/estado/broadcast, podendo
// ser a da PRIMEIRA chamada (rede lenta), deixando o KPI com retrato velho
// sem nada denunciar. A resposta só grava se a chamada ainda for a mais
// recente iniciada; resposta atrasada devolve o dado a quem chamou e pronto
// (mesmo espírito de OrderDetailsView.tsx:303-306).
let ultimaChamadaExecutiva = 0;
let ultimaChamadaDeCategorias = 0;
// A numeração logo depois da última limpeza: enquanto `ultimaChamadaExecutiva`
// ainda for igual a ela, NENHUMA consulta nova saiu depois da limpeza.
let ultimaChamadaExecutivaNaLimpeza = 0;
const REVALIDATION_THROTTLE_MS = 30000; // 30 seconds

const STATS_EVENT = "ikcous-admin-stats-updated";
const CATEGORY_EVENT = "ikcous-admin-category-updated";

function broadcastStats(data: DashboardStats | null) {
  if (typeof window !== "undefined" && data) {
    window.dispatchEvent(new CustomEvent(STATS_EVENT, { detail: data }));
  }
}

function broadcastCategory(data: any) {
  if (typeof window !== "undefined" && data) {
    window.dispatchEvent(new CustomEvent(CATEGORY_EVENT, { detail: data }));
  }
}

export function clearAnalyticsCache() {
  // Consultas anteriores à limpeza não podem repor o retrato invalidado.
  ultimaChamadaExecutivaNaLimpeza = ++ultimaChamadaExecutiva;
  ultimaChamadaDeCategorias++;
  invalidarVisaoDoCrm();
  cachedStats = null;
  cachedCategoryData = null;
  cachedCategoryRange = null;
  lastStatsFetchTime = 0;
  lastCategoryFetchTime = 0;
}

function limparCacheDeAnalyticsNaSaida() {
  // Diferente de `clearAnalyticsCache()`, avança o contador SEM igualar
  // `ultimaChamadaExecutivaNaLimpeza`: consulta em voo da sessão anterior é
  // descartada e NÃO dispara releitura automática.
  ultimaChamadaExecutiva++;
  ultimaChamadaDeCategorias++;
  cachedStats = null;
  cachedCategoryData = null;
  cachedCategoryRange = null;
  lastStatsFetchTime = 0;
  lastCategoryFetchTime = 0;
}

registrarLimpadorDeCachesDeAdmin(limparCacheDeAnalyticsNaSaida);

/**
 * Traduz um erro bruto do banco/rede para a frase que a lojista lê no painel.
 *
 * REGRA DE OURO: cada ramo abaixo só promete uma causa quando dá para
 * DISTINGUIR essa causa de todas as outras que caem no mesmo ponto — os
 * quatro catch deste hook recebem erros da mesma fonte (RPC via
 * callRpcWithRetry), então qualquer erro que não bata num padrão inequívoco
 * fica na frase genérica. Errar para a genérica é seguro; instrução
 * específica errada ("faça login" quando logar não resolve) não é.
 *
 * O texto original do erro NÃO se perde: quem chama SEMPRE registra o erro
 * completo no console.error junto desta frase.
 */
function mensagemParaLojista(erro: unknown, acaoQueFalhou: string): string {
  const sinal =
    typeof erro === "object" && erro !== null
      ? (erro as { code?: unknown; message?: unknown })
      : {};
  const codigo = typeof sinal.code === "string" ? sinal.code : "";
  const texto = typeof sinal.message === "string" ? sinal.message : "";

  // Sessão: só quando o próprio token diz que venceu/é inválido (PGRST301 é
  // o código do PostgREST para JWT inválido; PGRST303, desde o PostgREST 13,
  // para JWT vencido). Um 401 genérico NÃO entra
  // aqui — pode ser chave de API errada, e "entre novamente" não resolveria.
  if (
    /\bjwt\b/i.test(texto) ||
    /session expired/i.test(texto) ||
    codigo === "PGRST301" ||
    codigo === "PGRST303"
  ) {
    return "Sua sessão expirou. Entre novamente com sua conta e tente de novo.";
  }
  // Permissão: recusa do Postgres (42501) ou negação de RLS. Não promete que
  // logar resolve — pode ser configuração de acesso no servidor.
  if (
    codigo === "42501" ||
    /permission denied/i.test(texto) ||
    /row-level security/i.test(texto)
  ) {
    return "Sem permissão para acessar estes dados agora. Confirme que você entrou com a conta de administradora da loja.";
  }
  // Rede: textos canônicos de fetch falhado nos principais navegadores
  // (Chrome/Firefox/Safari/Node). Sem conexão, nenhuma consulta sai do lugar.
  if (
    /failed to fetch|networkerror|fetch failed|load failed|network request failed/i.test(
      texto,
    )
  ) {
    return "Sem conexão com o servidor. Verifique sua internet e tente de novo.";
  }
  // Tempo do banco esgotado (57014): o problema é o volume da loja, não a
  // internet dela. Distingue sem dúvida pelo código/texto do próprio banco.
  if (ehTempoEsgotadoDoBanco(erro)) {
    return "A loja está com muitos dados e essa tela demorou demais. Volte daqui a pouco.";
  }
  // Tudo o resto (função RPC inexistente, erro 5xx, timeout, erro sem
  // mensagem): sem como nomear a causa com o que chegou — frase honesta que
  // dita a ação que costuma resolver.
  return `Não foi possível ${acaoQueFalhou} agora. Tente atualizar a página; se continuar, tente mais tarde.`;
}

export function useAnalytics() {
  const { isAdmin } = useAuth();
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const loading = summaryLoading || categoryLoading;
  const [error, setError] = useState<string | null>(null);
  // #104: estado de erro PRÓPRIO da análise por categoria — separado do
  // `error` acima (que é só do resumo executivo). Sem isto, uma falha na
  // RPC `get_category_analytics` não tinha como chegar até o bloco visual,
  // que caía no empty state "Sem Dados Registrados" mesmo quando a consulta
  // tinha quebrado, não devolvido zero linhas.
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(() =>
    isAdmin ? cachedStats : null,
  );
  const [categoryData, setCategoryData] = useState<any>(() =>
    isAdmin ? cachedCategoryData : null,
  );
  // Consultas de categorias desta instância em andamento: o "carregando" só
  // desliga quando NENHUMA resta. Depender de "esta ficou atrasada" não basta --
  // a limpeza do cache atrasa a consulta sem haver outra mais nova, e o
  // carregando ficava ligado para sempre.
  const categoriasEmVoo = useRef(0);
  const resumoEmVoo = useRef(0);

  useEffect(() => {
    if (!isAdmin) {
      setStats(null);
      setCategoryData(null);
      return;
    }
    if (cachedStats) setStats(cachedStats);
    if (cachedCategoryData) setCategoryData(cachedCategoryData);
    // Load from DataVault if memory cache is empty
    if (!cachedStats || !cachedCategoryData) {
      let cancelado = false;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const geracaoCofre = geracaoDoCofre();
      const hidratacaoValida = () =>
        !cancelado &&
        geracaoAdmin === lerGeracaoDosCachesDeAdmin() &&
        geracaoCofre === geracaoDoCofre();

      const loadCachedData = async () => {
        try {
          const vault = await DataVault.init();
          if (!hidratacaoValida()) return;
          if (!cachedStats) {
            const localStats = await vault.getById<{
              id: string;
              data: DashboardStats;
            }>("store_config", "admin_dashboard_stats");
            // A RPC pode ter terminado enquanto o disco era lido. Nesse
            // caso o snapshot novo em memória vence a hidratação antiga.
            if (!hidratacaoValida()) return;
            if (localStats?.data && !cachedStats) {
              cachedStats = localStats.data;
              setStats(cachedStats);
              broadcastStats(cachedStats);
            }
          }
          if (!cachedCategoryData) {
            const localCategory = await vault.getById<{
              id: string;
              data: any;
            }>("store_config", "admin_category_data");
            if (!hidratacaoValida()) return;
            if (localCategory?.data && !cachedCategoryData) {
              cachedCategoryData = localCategory.data;
              setCategoryData(cachedCategoryData);
              broadcastCategory(cachedCategoryData);
            }
          }
        } catch (e) {
          console.error(
            "[useAnalytics] Failed to load local stats from DataVault:",
            e,
          );
        }
      };
      void loadCachedData();
      return () => {
        cancelado = true;
      };
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    const handleStats = (e: Event) => {
      setStats((e as CustomEvent).detail);
    };
    const handleCategory = (e: Event) => {
      setCategoryData((e as CustomEvent).detail);
    };

    window.addEventListener(STATS_EVENT, handleStats);
    window.addEventListener(CATEGORY_EVENT, handleCategory);

    return () => {
      window.removeEventListener(STATS_EVENT, handleStats);
      window.removeEventListener(CATEGORY_EVENT, handleCategory);
    };
  }, [isAdmin]);

  const fetchExecutiveSummary = useCallback(
    // `releituraAposLimpeza` é interno: marca a leitura refeita (no máximo uma).
    async function buscarResumo(
      forceRefresh = false,
      releituraAposLimpeza = false,
    ): Promise<DashboardStats | null> {
      if (!isAdmin) {
        console.warn(
          "[useAnalytics] fetchExecutiveSummary bypassed: user is not admin",
        );
        return null;
      }

      // A espera pela sessão também tem prazo, antes de iniciar a consulta.
      const consultaAnterior = ultimaChamadaExecutiva;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      let sessao;
      try {
        const resposta = await aguardarComPrazo(
          supabase.auth.getSession(),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );
        sessao = resposta.data.session;
      } catch (err) {
        if (
          consultaAnterior === ultimaChamadaExecutiva &&
          geracaoAdmin === lerGeracaoDosCachesDeAdmin()
        ) {
          setError(mensagemParaLojista(err, "carregar o resumo do painel"));
        }
        return null;
      }
      if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) {
        return null;
      }
      if (!sessao) {
        console.warn(
          "[useAnalytics] fetchExecutiveSummary bypassed: user session not active in client",
        );
        // Sem erro registrado, a tela afirmava "Nenhum dado disponível" (ou
        // deixava números velhos sem aviso): agora o aviso com "Tentar de novo"
        // aparece, como nos outros ramos.
        setError(mensagemParaLojista(null, "carregar o resumo do painel"));
        return null;
      }

      const now = Date.now();
      const shouldRevalidate =
        forceRefresh ||
        !cachedStats ||
        now - lastStatsFetchTime > REVALIDATION_THROTTLE_MS;

      if (cachedStats && !shouldRevalidate) {
        // Stats are cached and fresh, return immediately. Chamada que NÃO
        // sai buscando não disputa a vez: registrar a minha vez aqui poderia
        // calar uma busca em voo (revisão do PR #338, ressalva 1).
        return cachedStats;
      }

      // Registro a minha vez ANTES de sair buscando: a ordem das chamadas
      // que REALMENTE buscam é a ordem em que foram iniciadas, e só a mais
      // recente grava estado (revisão do PR #338).
      const minhaChamada = ++ultimaChamadaExecutiva;
      const chamadaFicouAtrasada = () =>
        minhaChamada !== ultimaChamadaExecutiva;
      // O "Sair" apaga o resumo do cofre e sobe a geração: resposta que
      // chega depois dele não regrava o disco (mesmo contador do motor).
      const geracao = geracaoDoCofre();

      if (cachedStats && !forceRefresh) {
        // Background revalidation
        (async () => {
          try {
            const { data, error: err } = await callRpcComPrazo<DashboardStats>(
              async () => {
                const { data, error } = await supabase.rpc(
                  "get_admin_analytics_v2",
                  { p_limit_days: JANELA_TUDO_DIAS },
                );
                return { data: data as DashboardStats | null, error };
              },
            );
            if (err) throw err;
            if (data && !chamadaFicouAtrasada()) {
              cachedStats = data;
              lastStatsFetchTime = Date.now();
              setStats(cachedStats);
              setError(null);
              broadcastStats(cachedStats);

              // Persist in DataVault
              DataVault.init()
                .then((vault) => {
                  if (
                    chamadaFicouAtrasada() ||
                    geracaoDoCofre() !== geracao ||
                    lerGeracaoDosCachesDeAdmin() !== geracaoAdmin
                  ) {
                    return;
                  }
                  vault.put("store_config", {
                    id: "admin_dashboard_stats",
                    data,
                  });
                })
                .catch(() => {});
            }
          } catch (e) {
            console.error("Background fetch stats failed:", e);
            // Chamada antiga: a mais recente já respondeu (ou vai responder)
            // — o erro atrasado não pode apagar o estado que ela trouxe.
            if (chamadaFicouAtrasada()) return;
            // PAINEL-02: sem isto, a falha persistente do background
            // deixava o cache velho servindo indefinidamente como se
            // fosse atual. O dashboard ja renderiza o error state
            // (linha 284) — agora ele fica sabendo.
            setError(
              "Não foi possível atualizar agora — exibindo a última atualização.",
            );
          }
        })();
        return cachedStats;
      }

      resumoEmVoo.current++;
      try {
        setSummaryLoading(true);
        setError(null);

        const { data, error: err } = await callRpcComPrazo<DashboardStats>(
          async () => {
            const { data, error } = await supabase.rpc(
              "get_admin_analytics_v2",
              { p_limit_days: JANELA_TUDO_DIAS },
            );
            return { data: data as DashboardStats | null, error };
          },
        );

        if (err) throw err;
        // Resposta atrasada de uma chamada antiga: devolve o dado a quem
        // chamou, mas NÃO grava cache/estado/broadcast — a chamada mais
        // recente é a dona do retrato agora.
        if (chamadaFicouAtrasada()) {
          // Descartada pela LIMPEZA (nenhuma consulta nova saiu depois dela) e
          // sem dado em cache: ninguém mais leria, `stats` seguiria nulo e os
          // efeitos que dependem dele não rodariam de novo. Lê UMA vez — mas
          // só na MESMA geração de sessão admin (um `clearAnalyticsCache()`
          // disparado por mutação em voo pós-logout não pode reabrir a busca
          // com a closure antiga `isAdmin === true`).
          if (
            !releituraAposLimpeza &&
            !cachedStats &&
            geracaoAdmin === lerGeracaoDosCachesDeAdmin() &&
            ultimaChamadaExecutiva === ultimaChamadaExecutivaNaLimpeza
          ) {
            return await buscarResumo(forceRefresh, true);
          }
          return data as any as DashboardStats;
        }
        const statsNovos = data as any as DashboardStats;
        cachedStats = statsNovos;
        lastStatsFetchTime = Date.now();
        setStats(cachedStats);
        broadcastStats(cachedStats);

        // Persist in DataVault
        DataVault.init()
          .then((vault) => {
            if (
              chamadaFicouAtrasada() ||
              geracaoDoCofre() !== geracao ||
              lerGeracaoDosCachesDeAdmin() !== geracaoAdmin
            ) {
              return;
            }
            vault.put("store_config", {
              id: "admin_dashboard_stats",
              data: statsNovos,
            });
          })
          .catch(() => {});

        return cachedStats;
      } catch (err: any) {
        console.error("Error fetching executive summary:", err);
        // Chamada antiga falhando não apaga o resultado da mais recente.
        if (chamadaFicouAtrasada()) return null;
        setError(mensagemParaLojista(err, "carregar o resumo do painel"));
        return null;
      } finally {
        resumoEmVoo.current--;
        if (resumoEmVoo.current === 0) setSummaryLoading(false);
      }
    },
    [isAdmin],
  );

  const fetchRetentionAnalytics = useCallback(async () => {
    if (!isAdmin) {
      console.warn(
        "[useAnalytics] fetchRetentionAnalytics bypassed: user is not admin",
      );
      return null;
    }
    try {
      // Verify active session before calling RPC to avoid transient auth errors
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        console.warn(
          "[useAnalytics] fetchRetentionAnalytics bypassed: user session not active in client",
        );
        return null;
      }

      const { data, error } = await callRpcWithRetry<any>(() =>
        (supabase as any).rpc("get_retention_rate"),
      );
      if (error) throw error;
      return data;
    } catch (err) {
      console.error("Error fetching retention analytics:", err);
      return null;
    }
  }, [isAdmin]);

  const fetchCategoryAnalytics = useCallback(
    async (start: string, end: string, forceRefresh = false) => {
      if (!isAdmin) {
        console.warn(
          "[useAnalytics] fetchCategoryAnalytics bypassed: user is not admin",
        );
        return null;
      }
      // A espera pela sessão também tem prazo, antes de iniciar a consulta.
      const consultaAnterior = ultimaChamadaDeCategorias;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      let sessao;
      try {
        const resposta = await aguardarComPrazo(
          supabase.auth.getSession(),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );
        sessao = resposta.data.session;
      } catch (err) {
        if (
          consultaAnterior === ultimaChamadaDeCategorias &&
          geracaoAdmin === lerGeracaoDosCachesDeAdmin()
        ) {
          setCategoryError(
            mensagemParaLojista(err, "carregar os dados de categorias"),
          );
        }
        return null;
      }
      if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) {
        return null;
      }
      if (!sessao) {
        console.warn(
          "[useAnalytics] fetchCategoryAnalytics bypassed: user session not active in client",
        );
        // Mesmo motivo do resumo: sem erro, a tela dizia "Nenhuma categoria
        // registrou faturamento".
        setCategoryError(
          mensagemParaLojista(null, "carregar os dados de categorias"),
        );
        return null;
      }

      const now = Date.now();
      const rangeKey = `${start}:${end}`;
      const shouldRevalidate =
        forceRefresh ||
        !cachedCategoryData ||
        cachedCategoryRange !== rangeKey || // PAINEL-10: range diferente = cache inválido
        now - lastCategoryFetchTime > REVALIDATION_THROTTLE_MS;

      if (cachedCategoryData && !shouldRevalidate) {
        return cachedCategoryData;
      }

      // Como no resumo: só a consulta mais recente publica o resultado.
      const minhaChamada = ++ultimaChamadaDeCategorias;
      const chamadaFicouAtrasada = () =>
        minhaChamada !== ultimaChamadaDeCategorias;
      // Mesma guarda do resumo: o Sair apagou o cofre com a consulta em voo.
      const geracao = geracaoDoCofre();

      if (cachedCategoryData && !forceRefresh) {
        setCategoryLoading(false);
        // Background revalidation. #104: essa IIFE não é aguardada pelo
        // chamador (dado stale volta na hora), mas uma falha aqui NÃO pode
        // ficar muda — antes só olhava `data` e ignorava `error`, então uma
        // RPC quebrada em segundo plano desaparecia sem deixar rastro.
        (async () => {
          try {
            const { data, error: err } = await callRpcComPrazo<any>(() =>
              (supabase as any).rpc("get_category_analytics", {
                start_date: start,
                end_date: end,
              }),
            );
            if (chamadaFicouAtrasada()) return;
            if (err) {
              console.error("Background fetch category failed:", err);
              setCategoryError(
                mensagemParaLojista(err, "atualizar os dados de categorias"),
              );
              return;
            }
            if (data) {
              cachedCategoryData = data;
              cachedCategoryRange = rangeKey; // PAINEL-10
              lastCategoryFetchTime = Date.now();
              setCategoryData(data);
              setCategoryError(null);
              broadcastCategory(data);

              // Persist in DataVault
              DataVault.init()
                .then((vault) => {
                  if (
                    chamadaFicouAtrasada() ||
                    geracaoDoCofre() !== geracao ||
                    lerGeracaoDosCachesDeAdmin() !== geracaoAdmin
                  ) {
                    return;
                  }
                  vault.put("store_config", {
                    id: "admin_category_data",
                    data,
                  });
                })
                .catch(() => {});
            }
          } catch (e: any) {
            console.error("Background fetch category failed:", e);
            if (chamadaFicouAtrasada()) return;
            setCategoryError(
              mensagemParaLojista(e, "atualizar os dados de categorias"),
            );
          }
        })();
        return cachedCategoryData;
      }

      categoriasEmVoo.current++;
      try {
        setCategoryLoading(true);
        const { data, error } = await callRpcComPrazo<any>(() =>
          (supabase as any).rpc("get_category_analytics", {
            start_date: start,
            end_date: end,
          }),
        );
        if (error) throw error;
        if (chamadaFicouAtrasada()) return data;
        cachedCategoryData = data;
        cachedCategoryRange = rangeKey; // PAINEL-10
        lastCategoryFetchTime = Date.now();
        setCategoryData(data);
        setCategoryError(null);
        broadcastCategory(data);

        // Persist in DataVault
        DataVault.init()
          .then((vault) => {
            if (
              chamadaFicouAtrasada() ||
              geracaoDoCofre() !== geracao ||
              lerGeracaoDosCachesDeAdmin() !== geracaoAdmin
            ) {
              return;
            }
            vault.put("store_config", {
              id: "admin_category_data",
              data,
            });
          })
          .catch(() => {});

        return data;
      } catch (err: any) {
        console.error("Error fetching category analytics:", err);
        if (chamadaFicouAtrasada()) return null;
        setCategoryError(
          mensagemParaLojista(err, "carregar os dados de categorias"),
        );
        return null;
      } finally {
        categoriasEmVoo.current--;
        if (categoriasEmVoo.current === 0) setCategoryLoading(false);
      }
    },
    [isAdmin],
  );

  return {
    loading,
    error,
    categoryError,
    stats,
    categoryData,
    fetchExecutiveSummary,
    fetchRetentionAnalytics,
    fetchCategoryAnalytics,
  };
}
