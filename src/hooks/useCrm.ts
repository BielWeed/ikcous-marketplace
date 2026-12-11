import { type DashboardStats, useAnalytics } from "@/hooks/useAnalytics";
import { useAuth } from "@/hooks/useAuth";
import { useLeaderElection } from "@/hooks/useLeaderElection";
import { useRevalidarAoVoltar } from "@/hooks/useRevalidarAoVoltar";
import {
  cacheDaVisao,
  lerGeracaoDaVisaoDoCrm,
} from "@/lib/cache-da-visao-do-crm";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import {
  aoMudarOStatusDoCanalDoPainel,
  assinarEnquantoVisivel,
} from "@/lib/canal-do-painel-independente";
import {
  lerClientesDoCrm,
  lerVisaoDoCrm,
  lerVisitasDoCrm,
  mensagemDeErroDoPainel,
} from "@/lib/crm";
import {
  INICIO_HISTORICO_CATEGORIAS,
  fimDoDiaUtcCategorias,
} from "@/lib/intervalo-categorias";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { supabase } from "@/lib/supabase";
import { prepararTextoDeBuscaDoPainel } from "@/lib/texto-de-busca-do-painel";
import type {
  IntervaloDeDatas,
  ListaDeClientesDoCrm,
  SegmentoCrm,
  VisaoDoCrm,
  VisitasDoCrm,
} from "@/types/crm";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ═══ crm_visao ═══════════════════════════════════════════════════════════

const FRESCOR_MS = 30_000;
/** Toques rápidos nos chips de período viram UMA consulta. */
const ESPERA_DO_PERIODO_MS = 250;
const LIMITE_DO_CACHE = 12;

interface VisaoEmCache {
  readonly visao: VisaoDoCrm;
  readonly lidoEm: number;
}

// Cache por intervalo: voltar a um chip já visto mostra o número na hora.
const leiturasDaVisaoEmVoo = new Map<string, symbol>();

function guardarNoCache(chave: string, valor: VisaoEmCache) {
  cacheDaVisao.delete(chave);
  cacheDaVisao.set(chave, valor);
  if (cacheDaVisao.size > LIMITE_DO_CACHE) {
    const maisAntiga = cacheDaVisao.keys().next().value;
    if (maisAntiga !== undefined) cacheDaVisao.delete(maisAntiga);
  }
}

interface EstadoDaVisao {
  readonly visao: VisaoDoCrm | null;
  readonly carregando: boolean;
  readonly erro: string | null;
  readonly atualizar: () => void;
  /** Quando os números na tela foram lidos (ms); `null` antes da 1ª leitura. */
  readonly atualizadoEm: number | null;
}

export function useCrmVisao(
  intervalo: IntervaloDeDatas,
  active: boolean,
): EstadoDaVisao {
  const { session } = useAuth();
  const temSessao = Boolean(session);
  const chave = `${intervalo.inicio}:${intervalo.fim}`;
  const [visao, setVisao] = useState<VisaoDoCrm | null>(
    () => cacheDaVisao.get(chave)?.visao ?? null,
  );
  // "Hoje" compara com o ontem cortado na hora da CONSULTA: a tela diz que
  // hora foi essa ("atualizado às HH:MM"), para o "até esta hora" não mentir.
  const [atualizadoEm, setAtualizadoEm] = useState<number | null>(
    () => cacheDaVisao.get(chave)?.lidoEm ?? null,
  );
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pedidoDeRecarga, setPedidoDeRecarga] = useState(0);

  const atualizar = useCallback(() => {
    setPedidoDeRecarga((n) => n + 1);
  }, []);

  // O último pedido de recarga que já foi atendido: um número novo força a
  // consulta mesmo com o cache fresco.
  const recargaAtendidaRef = useRef(0);
  const consultasEmVooRef = useRef(0);
  const releituraPorInvalidacaoRef = useRef<number | null>(null);
  const [revalidacao, setRevalidacao] = useState(0);
  useRevalidarAoVoltar(
    active && temSessao,
    () => setRevalidacao((n) => n + 1),
    () => consultasEmVooRef.current === 0,
  );

  useEffect(() => {
    // Troca de período: o número do período anterior NUNCA fica na tela
    // fingindo ser do novo — ou mostra o cache do novo, ou esqueleto.
    const emCache = cacheDaVisao.get(chave);
    setVisao(emCache?.visao ?? null);
    setAtualizadoEm(emCache?.lidoEm ?? null);
    setErro(null);
    if (!active || !temSessao) return;

    const forcar = pedidoDeRecarga !== recargaAtendidaRef.current;
    if (!forcar && emCache && Date.now() - emCache.lidoEm < FRESCOR_MS) {
      return;
    }

    // "Carregando" já no mesmo commit da troca (sem piscar "—" durante a
    // espera); a limpeza desta rodada e o início da próxima saem juntos.
    let cancelada = false;
    setCarregando(!emCache);
    const timer = setTimeout(async () => {
      consultasEmVooRef.current += 1;
      const geracao = lerGeracaoDaVisaoDoCrm();
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const rodada = Symbol();
      leiturasDaVisaoEmVoo.set(chave, rodada);
      recargaAtendidaRef.current = pedidoDeRecarga;
      let reagendouPorInvalidacao = false;
      const tentarReagendarPorInvalidacao = () => {
        const geracaoAtual = lerGeracaoDaVisaoDoCrm();
        if (geracao === geracaoAtual) return false;
        if (!cancelada && releituraPorInvalidacaoRef.current !== geracaoAtual) {
          releituraPorInvalidacaoRef.current = geracaoAtual;
          reagendouPorInvalidacao = true;
          setRevalidacao((n) => n + 1);
        }
        return true;
      };
      try {
        // Rede que conecta e não responde: sem prazo, `consultasEmVooRef` ficava
        // em 1 para sempre (o "carregando" não saía, o Sincronizar ficava preso
        // e a volta ao app nunca relia). Estourou: cai no `catch` abaixo, que
        // mostra o erro com "Tentar de novo"; o `finally` solta a vaga.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.rpc("crm_visao", {
              p_inicio: intervalo.inicio,
              p_fim: intervalo.fim,
            }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          () => erroDeConsultaSemResposta(),
        );
        // Saída/troca de conta/revogação descarta sem reagendar releitura.
        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
        // Cancelamento/estorno durante a consulta invalida também a resposta
        // em voo: ela não pode devolver o retrato antigo ao cache ou à tela.
        // Se a tela continua ativa, reagenda uma nova leitura para não travar em "—".
        if (tentarReagendarPorInvalidacao()) return;
        const lida = error ? null : lerVisaoDoCrm(data);
        const lidoEm = Date.now();
        // Guarda no período dela, mesmo após trocar de chip. Uma leitura
        // mais nova DO MESMO período continua tendo preferência no cache.
        if (lida && leiturasDaVisaoEmVoo.get(chave) === rodada) {
          guardarNoCache(chave, { visao: lida, lidoEm });
        }
        if (cancelada) return;
        if (error) {
          console.error("[useCrmVisao] crm_visao falhou:", error);
          setErro(mensagemDeErroDoPainel(error, "carregar os relatórios"));
          return;
        }
        if (!lida) {
          setErro(
            "Os números dos relatórios chegaram num formato inesperado. Tente de novo em instantes.",
          );
          return;
        }
        setVisao(lida);
        setAtualizadoEm(lidoEm);
      } catch (falha) {
        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
        if (tentarReagendarPorInvalidacao()) return;
        if (cancelada) return;
        console.error("[useCrmVisao] consulta falhou:", falha);
        setErro(mensagemDeErroDoPainel(falha, "carregar os relatórios"));
      } finally {
        consultasEmVooRef.current -= 1;
        if (leiturasDaVisaoEmVoo.get(chave) === rodada)
          leiturasDaVisaoEmVoo.delete(chave);
        if (!cancelada && !reagendouPorInvalidacao) setCarregando(false);
      }
    }, ESPERA_DO_PERIODO_MS);

    return () => {
      cancelada = true;
      clearTimeout(timer);
      setCarregando(false);
    };
  }, [
    chave,
    intervalo.inicio,
    intervalo.fim,
    active,
    temSessao,
    pedidoDeRecarga,
    revalidacao,
  ]);

  return { visao, carregando, erro, atualizar, atualizadoEm };
}

// ═══ crm_visitas ═════════════════════════════════════════════════════════

// A leitura de cada período (`null` = função ainda ausente nesta loja).
const cacheDasVisitas = new Map<
  string,
  { visitas: VisitasDoCrm | null; lidoEm: number }
>();
const leiturasDasVisitasEmVoo = new Map<string, symbol>();

registrarLimpadorDeCachesDeAdmin(() => {
  leiturasDaVisaoEmVoo.clear();
  cacheDasVisitas.clear();
  leiturasDasVisitasEmVoo.clear();
});

function guardarVisitasNoCache(
  chave: string,
  valor: { visitas: VisitasDoCrm | null; lidoEm: number },
) {
  cacheDasVisitas.delete(chave);
  cacheDasVisitas.set(chave, valor);
  if (cacheDasVisitas.size > LIMITE_DO_CACHE) {
    const maisAntiga = cacheDasVisitas.keys().next().value;
    if (maisAntiga !== undefined) cacheDasVisitas.delete(maisAntiga);
  }
}

/**
 * Separado de `useCrmVisao`: o número de visitas nunca atrasa nem derruba a
 * visão. Função ausente (PGRST202/42883) some em silêncio; outro erro só
 * marca `erro`.
 */
export function useCrmVisitas(intervalo: IntervaloDeDatas, active: boolean) {
  const { session } = useAuth();
  const temSessao = Boolean(session);
  const chave = `${intervalo.inicio}:${intervalo.fim}`;
  const [falha, setFalha] = useState({ chave: "", erro: false });
  const [pedidoDeRecarga, setPedidoDeRecarga] = useState(0);
  // Pedido explícito (o "Sincronizar" da lojista) ignora o cache de 30 s uma
  // vez; só o efeito que de fato consulta consome o pedido.
  const ignorarCacheRef = useRef(false);

  const atualizar = useCallback(() => {
    ignorarCacheRef.current = true;
    setPedidoDeRecarga((n) => n + 1);
  }, []);

  // Voltar ao app relê as visitas junto com a visão (o funil não pode mostrar
  // a etapa "Visitas" de horas atrás ao lado das outras etapas já relidas).
  const consultasEmVooRef = useRef(0);
  useRevalidarAoVoltar(
    active && temSessao,
    atualizar,
    () => consultasEmVooRef.current === 0,
  );

  useEffect(() => {
    const emCache = cacheDasVisitas.get(chave);
    if (!active || !temSessao) return;
    const ignorarCache = ignorarCacheRef.current;
    if (!ignorarCache && emCache && Date.now() - emCache.lidoEm < FRESCOR_MS)
      return;
    ignorarCacheRef.current = false;
    let cancelada = false;
    const timer = setTimeout(async () => {
      let visitas: VisitasDoCrm | null = null;
      let erro = false;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const rodada = Symbol();
      leiturasDasVisitasEmVoo.set(chave, rodada);
      consultasEmVooRef.current += 1;
      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.rpc("crm_visitas", {
              p_inicio: intervalo.inicio,
              p_fim: intervalo.fim,
            }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          () => erroDeConsultaSemResposta(),
        );
        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
        if (error) erro = !["PGRST202", "42883"].includes(error.code);
        else erro = (visitas = lerVisitasDoCrm(data)) === null;
        if (!erro && leiturasDasVisitasEmVoo.get(chave) === rodada) {
          guardarVisitasNoCache(chave, { visitas, lidoEm: Date.now() });
        }
      } catch {
        if (geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
        erro = true;
      } finally {
        consultasEmVooRef.current -= 1;
        if (leiturasDasVisitasEmVoo.get(chave) === rodada) {
          leiturasDasVisitasEmVoo.delete(chave);
        }
      }
      if (!cancelada && geracaoAdmin === lerGeracaoDosCachesDeAdmin()) {
        setFalha({ chave, erro });
      }
    }, ESPERA_DO_PERIODO_MS);
    return () => {
      cancelada = true;
      clearTimeout(timer);
    };
  }, [
    chave,
    intervalo.inicio,
    intervalo.fim,
    active,
    temSessao,
    pedidoDeRecarga,
  ]);

  return {
    visitas: cacheDasVisitas.get(chave)?.visitas ?? null,
    erro: falha.chave === chave && falha.erro,
    atualizar,
  };
}

// ═══ crm_clientes ════════════════════════════════════════════════════════

interface FiltroDeClientes {
  readonly segmento: SegmentoCrm | null;
  readonly busca: string;
  readonly pagina: number;
  readonly porPagina: number;
  readonly active: boolean;
  /**
   * O dia de hoje da loja (`useDiaDeSaoPaulo`). Os grupos de clientes
   * ("Novos", "Em risco"…) mudam com a data, não com o filtro: na virada do
   * dia a lista precisa ser lida de novo.
   */
  readonly dia?: string;
}

interface EstadoDosClientes {
  readonly lista: ListaDeClientesDoCrm | null;
  readonly carregando: boolean;
  readonly erro: string | null;
  readonly atualizar: () => void;
}

const ESPERA_DOS_CLIENTES_MS = 150;

export function useCrmClientes({
  segmento,
  busca,
  pagina,
  porPagina,
  active,
  dia,
}: FiltroDeClientes): EstadoDosClientes {
  const { session } = useAuth();
  const temSessao = Boolean(session);
  const [lista, setLista] = useState<ListaDeClientesDoCrm | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pedidoDeRecarga, setPedidoDeRecarga] = useState(0);

  const atualizar = useCallback(() => {
    setPedidoDeRecarga((n) => n + 1);
  }, []);

  // Voltar ao app relê a lista com o MESMO gatilho do número do grupo
  // (`useCrmVisao`): sem isso o número ("Pediu e não pagou: 1") se atualizava
  // e a lista seguia mostrando quem já pagou, com o WhatsApp de cobrança. A
  // resposta de uma leitura que ficou para trás não grava por cima da nova: a
  // releitura refaz o efeito, e a limpeza marca a rodada anterior `cancelada`.
  const consultasEmVooRef = useRef(0);
  const [revalidacao, setRevalidacao] = useState(0);
  useRevalidarAoVoltar(
    active && temSessao,
    () => setRevalidacao((n) => n + 1),
    () => consultasEmVooRef.current === 0,
  );

  useEffect(() => {
    if (!active || !temSessao) return;
    let cancelada = false;
    const termo = busca.trim();
    setCarregando(true);
    setErro(null);
    const timer = setTimeout(async () => {
      consultasEmVooRef.current += 1;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase.rpc("crm_clientes", {
              p_segmento: segmento,
              p_busca: prepararTextoDeBuscaDoPainel(termo) || null,
              p_limite: porPagina,
              p_offset: pagina * porPagina,
            }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );
        if (cancelada || geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
        if (error) {
          console.error("[useCrmClientes] crm_clientes falhou:", error);
          setErro(mensagemDeErroDoPainel(error, "carregar os clientes"));
          return;
        }
        const lida = lerClientesDoCrm(data);
        if (!lida) {
          setErro(
            "A lista de clientes chegou num formato inesperado. Tente de novo em instantes.",
          );
          return;
        }
        setLista(lida);
      } catch (falha) {
        if (cancelada || geracaoAdmin !== lerGeracaoDosCachesDeAdmin()) return;
        console.error("[useCrmClientes] consulta falhou:", falha);
        setErro(mensagemDeErroDoPainel(falha, "carregar os clientes"));
      } finally {
        consultasEmVooRef.current -= 1;
        if (!cancelada) setCarregando(false);
      }
    }, ESPERA_DOS_CLIENTES_MS);

    return () => {
      cancelada = true;
      clearTimeout(timer);
      setCarregando(false);
    };
  }, [
    segmento,
    busca,
    pagina,
    porPagina,
    active,
    temSessao,
    pedidoDeRecarga,
    revalidacao,
    dia,
  ]);

  return { lista, carregando, erro, atualizar };
}

// ═══ Visão geral clássica (o dashboard que era o Início) ═════════════════

interface CategoriaDoDashboard {
  name: string;
  value: number;
  avg_ticket?: number;
  orders?: number;
}

interface EstadoDoDashboardClassico {
  readonly stats: DashboardStats | null;
  readonly categorias: CategoriaDoDashboard[];
  readonly carregandoCategorias: boolean;
  readonly carregando: boolean;
  readonly erro: string | null;
  readonly erroDeCategoria: string | null;
  readonly carregar: (forcar?: boolean) => Promise<void>;
}

/**
 * A lógica do dashboard que morava em `AdminDashboardView` até 26/09/2026,
 * movida INTACTA para a aba "Visão geral" do CRM: `get_admin_analytics_v2`
 * + `get_category_analytics` (via `useAnalytics`), tempo real em pedidos,
 * `produtos` (nunca "products" — achado A2), avaliações e perguntas, com
 * eleição de líder entre abas + BroadcastChannel e recarga com espera de
 * 1,5 s para não martelar o banco. `aoMudarNoBanco` avisa quem chama (o CRM
 * recarrega `crm_visao` junto, na mesma espera).
 */
export function useDashboardClassico(
  active: boolean,
  aoMudarNoBanco?: () => void,
  /** O dia de hoje da loja (`useDiaDeSaoPaulo`); a virada relê o resumo. */
  dia?: string,
): EstadoDoDashboardClassico {
  const { session, isAdmin } = useAuth();
  // Só "há sessão ou não": o AuthContext troca o OBJETO a cada SIGNED_IN
  // (reanunciado ao voltar ao app) e isso recriaria os 4 canais ao vivo.
  const temSessao = Boolean(session);
  const {
    fetchExecutiveSummary,
    fetchCategoryAnalytics,
    stats,
    categoryData,
    error,
    categoryError,
  } = useAnalytics();

  const [isLoading, setIsLoading] = useState(() => !stats || !categoryData);

  const statsRef = useRef(stats);
  const categoryDataRef = useRef(categoryData);
  const aoMudarNoBancoRef = useRef(aoMudarNoBanco);

  useEffect(() => {
    statsRef.current = stats;
    categoryDataRef.current = categoryData;
  }, [stats, categoryData]);

  useEffect(() => {
    aoMudarNoBancoRef.current = aoMudarNoBanco;
  }, [aoMudarNoBanco]);

  const leiturasEmVooRef = useRef(0);
  const loadDashboardData = useCallback(
    async (force = false, silencioso = false) => {
      leiturasEmVooRef.current += 1;
      const hasData = !!statsRef.current && !!categoryDataRef.current;
      if (!silencioso && (!hasData || force)) {
        setIsLoading(true);
      }
      try {
        await Promise.all([
          fetchExecutiveSummary(force),
          fetchCategoryAnalytics(
            INICIO_HISTORICO_CATEGORIAS,
            fimDoDiaUtcCategorias(),
            force,
          ),
        ]);
      } catch (err) {
        console.error("Error loading dashboard data:", err);
      } finally {
        leiturasEmVooRef.current -= 1;
        if (leiturasEmVooRef.current === 0) setIsLoading(false);
      }
    },
    [fetchExecutiveSummary, fetchCategoryAnalytics],
  );

  useRevalidarAoVoltar(
    active && temSessao,
    () => loadDashboardData(false, true),
    () => leiturasEmVooRef.current === 0,
  );

  const { isLeader } = useLeaderElection();
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerRealtimeRefresh = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      loadDashboardData(true);
      aoMudarNoBancoRef.current?.();
    }, 1500); // 1.5s protection buffer to safeguard DB
  }, [loadDashboardData]);

  // Real-time synchronization subscription for the active CRM overview
  useEffect(() => {
    if (!temSessao || !active) return;

    // Quem abre a Visão geral é sempre o PAINEL. Sendo admin numa aba
    // SEGUIDORA, ela assina os próprios canais enquanto estiver visível, em vez
    // de esperar o repasse da líder (que pode ser a vitrine e nunca avisar). A
    // líder segue pelo ramo de baixo, que não muda: um conjunto de canais por
    // aba. Nomes com sufixo `-painel` não colidem com os da líder quando a aba
    // vira líder e os canais velhos ainda estão fechando. Ao voltar a aparecer
    // (`reabertura`) relê uma vez: o que mudou com a aba escondida não chegou por
    // evento, e a trava de 30 s do `useRevalidarAoVoltar` pode não deixar reler.
    if (isAdmin && !isLeader) {
      return assinarEnquantoVisivel((reabertura) => {
        let encerrado = false;
        const abertos: Array<{
          nome: string;
          canal: ReturnType<typeof supabase.channel>;
        }> = [];
        const aoMudar = () => {
          if (!encerrado) triggerRealtimeRefresh();
        };
        if (reabertura) triggerRealtimeRefresh();

        const abrirCanal = (
          nome: string,
          configurar: (
            canal: ReturnType<typeof supabase.channel>,
          ) => ReturnType<typeof supabase.channel>,
        ) => {
          abrirAposSaidaDoCanal(
            nome,
            () => !encerrado,
            () => {
              const canal = configurar(supabase.channel(nome));
              canal.subscribe(
                aoMudarOStatusDoCanalDoPainel(nome, aoMudar, reabertura),
              );
              abertos.push({ nome, canal });
            },
          );
        };

        abrirCanal("admin-dashboard-orders-painel", (c) =>
          c.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "marketplace_orders" },
            aoMudar,
          ),
        );
        abrirCanal("admin-dashboard-products-painel", (c) =>
          c.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "produtos" },
            aoMudar,
          ),
        );
        abrirCanal("admin-dashboard-reviews-painel", (c) =>
          c.on(
            "postgres_changes",
            { event: "*", schema: "public", table: "reviews" },
            aoMudar,
          ),
        );
        abrirCanal("admin-dashboard-qa-painel", (c) =>
          c
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "questions" },
              aoMudar,
            )
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "answers" },
              aoMudar,
            ),
        );

        return () => {
          encerrado = true;
          for (const { nome, canal } of abertos.splice(0)) {
            void registrarSaidaDoCanal(nome, canal);
          }
          if (debounceTimerRef.current) {
            clearTimeout(debounceTimerRef.current);
          }
        };
      });
    }

    const bc = criarCanalDeAbas("ikcous_admin_dashboard_realtime");
    let encerrado = false;
    const abertos: Array<{
      nome: string;
      canal: ReturnType<typeof supabase.channel>;
    }> = [];

    if (isLeader) {
      const handleDbChange = () => {
        if (encerrado) return;
        triggerRealtimeRefresh();
        bc?.postMessage({ type: "dashboard_refresh" });
      };
      // O socket caiu e voltou (notebook dormiu, rede trocou): o que mudou no
      // meio não chegou por evento. Cada canal pede UMA releitura ao confirmar
      // de novo; a espera de 1,5 s junta os quatro numa leitura só.
      const relerSeAtivo = () => {
        if (!encerrado) triggerRealtimeRefresh();
      };
      const aoMudarOStatus = (nome: string) =>
        aoMudarOStatusDoCanalDoPainel(nome, relerSeAtivo);

      const abrirCanal = (
        nome: string,
        configurar: (
          canal: ReturnType<typeof supabase.channel>,
        ) => ReturnType<typeof supabase.channel>,
      ) => {
        abrirAposSaidaDoCanal(
          nome,
          () => !encerrado,
          () => {
            const canal = configurar(supabase.channel(nome));
            canal.subscribe(aoMudarOStatus(nome));
            abertos.push({ nome, canal });
          },
        );
      };

      abrirCanal("admin-dashboard-orders", (c) =>
        c.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "marketplace_orders" },
          handleDbChange,
        ),
      );
      abrirCanal("admin-dashboard-products", (c) =>
        c.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "produtos" },
          handleDbChange,
        ),
      );
      abrirCanal("admin-dashboard-reviews", (c) =>
        c.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "reviews" },
          handleDbChange,
        ),
      );
      abrirCanal("admin-dashboard-qa", (c) =>
        c
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "questions" },
            handleDbChange,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "answers" },
            handleDbChange,
          ),
      );
    } else if (bc) {
      bc.onmessage = (event) => {
        if (event.data?.type === "dashboard_refresh") {
          triggerRealtimeRefresh();
        }
      };
    }

    return () => {
      encerrado = true;
      bc?.close();
      for (const { nome, canal } of abertos.splice(0)) {
        void registrarSaidaDoCanal(nome, canal);
      }
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [temSessao, active, isLeader, isAdmin, triggerRealtimeRefresh]);

  const categorias = useMemo<CategoriaDoDashboard[]>(() => {
    if (!categoryData) return [];
    return categoryData.map(
      (c: {
        name: string;
        value: string | number;
        avg_ticket?: number;
        orders?: number;
      }) => ({
        name: c.name,
        value: Number(c.value),
        avg_ticket: c.avg_ticket ? Number(c.avg_ticket) : undefined,
        orders: c.orders ? Number(c.orders) : undefined,
      }),
    );
  }, [categoryData]);

  // Dia da última leitura que saiu daqui: a virada do dia (`dia` mudou) relê
  // à força e em silêncio — o gráfico de 30 dias é a janela móvel do servidor,
  // e o resumo em cache (< 30 s) não pode segurar a janela de ontem.
  const diaLidoRef = useRef(dia);
  useEffect(() => {
    if (temSessao && active) {
      const timer = setTimeout(() => {
        const viradaDeDia = diaLidoRef.current !== dia;
        diaLidoRef.current = dia;
        loadDashboardData(viradaDeDia, viradaDeDia);
      }, 320);
      return () => clearTimeout(timer);
    }
  }, [loadDashboardData, temSessao, active, dia]);

  return {
    stats,
    categorias,
    carregandoCategorias: isLoading && categoryData == null && !categoryError,
    carregando: isLoading,
    erro: error,
    erroDeCategoria: categoryError,
    carregar: loadDashboardData,
  };
}
