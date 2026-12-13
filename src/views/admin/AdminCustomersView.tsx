import type { KpiCardConfig } from "@/components/admin/AdminKpiCarousel";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { BarraDeBusca } from "@/components/admin/BarraDeBusca";
import { MetricasDoPainel } from "@/components/admin/MetricasDoPainel";
import { PaginacaoAdmin } from "@/components/admin/PaginacaoAdmin";
import { PontoDeOperacao } from "@/components/admin/PontoDeOperacao";
import { BaixarPlanilhaClientes } from "@/components/admin/users/BaixarPlanilhaClientes";
import { CartaoCliente } from "@/components/admin/users/CartaoCliente";
import {
  BOTAO_CLIENTES,
  FOCO_CLIENTES,
  FolhaClientes,
} from "@/components/admin/users/FolhaClientes";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useAnalytics } from "@/hooks/useAnalytics";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import type { CargoDaConta } from "@/lib/cargo-da-conta";
import { formatarInteiro } from "@/lib/crm";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { prepararTextoDeBuscaDoPainel } from "@/lib/texto-de-busca-do-painel";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import {
  AlertCircle,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowUpDown,
  Box,
  CloudOff,
  HelpCircle,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { lerGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";
import {
  CHAVE_INICIAL_DE_CLIENTES,
  CONSULTA_INICIAL_DE_CLIENTES,
  chaveDaConsultaDeClientes,
} from "@/utils/admin-customers-query";
import {
  type Customer,
  cachedCustomersData,
  setCachedCustomersData,
} from "@/utils/admin_cache";
import "./clientes-desktop.css";

/** Ordenações da fileira de chips abaixo da busca (o funil dropdown virou
 * chips — pedido do Gabriel de 02/09; mesmos pares campo/direção de antes). */
const ORDENACOES_CLIENTES = [
  {
    campo: "total_spent",
    direcao: "desc",
    rotulo: "Maior total comprado",
    icone: ArrowDownWideNarrow,
    cor: "text-indigo-300",
  },
  {
    campo: "orders_count",
    direcao: "desc",
    rotulo: "Mais pedidos",
    icone: Box,
    cor: "text-pink-300",
  },
  {
    campo: "full_name",
    direcao: "asc",
    rotulo: "A–Z",
    icone: ArrowDownAZ,
    cor: "text-violet-300",
  },
  // `role` é texto no banco (admin, customer, gerente, vendedor): em ordem
  // crescente `admin` vem primeiro. A coluna "Tipo de conta" só existe em tela
  // larga; este chip é a saída do celular para achar quem tem acesso de
  // administrador. gerente/vendedor vêm por último, sem agrupar (exigiria banco).
  {
    campo: "role",
    direcao: "asc",
    rotulo: "Administradores primeiro",
    icone: ShieldCheck,
    cor: "text-emerald-300",
  },
] as const;

/** Mesmo par campo/direção de ORDENACOES_CLIENTES, como `Map` — pra
 * `handleSort` (abaixo) usar a direção-padrão de CADA campo no primeiro
 * clique do cabeçalho da coluna, igual ao chip equivalente (achado
 * AdminCustomersView-636: o cabeçalho "Total já comprado" (antes "LTV
 * (Gasto)") começava em "asc", ao contrário do chip "Maior total comprado",
 * que é "desc"). `Map.get` em vez de
 * indexar um objeto por campo dinâmico: o eslint-plugin-security acusa
 * `detect-object-injection` em `objeto[variável]` mesmo quando a chave
 * vem de uma união fechada — mesmo padrão de CustomerPaymentBadge.tsx
 * (`customerPaymentConfigByKey`). "role" tem o chip "Administradores
 * primeiro", em "asc" (igual ao fallback de `handleSort`). */
const DIRECAO_PADRAO_POR_CAMPO = new Map<keyof Customer, "asc" | "desc">(
  ORDENACOES_CLIENTES.map((o) => [o.campo, o.direcao]),
);

const PAGE_SIZE = CONSULTA_INICIAL_DE_CLIENTES.p_page_size;
const CLIENTES_VAZIOS: Customer[] = [];

type DadosDeClientes = NonNullable<typeof cachedCustomersData>;
interface ResultadoDeClientes {
  dados: DadosDeClientes;
  geracao: number;
}

interface AdminCustomersViewProps {
  onNavigate: (view: View, id?: string) => void;
  active?: boolean;
}

export const AdminCustomersView = memo(function AdminCustomersView({
  onNavigate,
  active,
}: Readonly<AdminCustomersViewProps>) {
  const isOffline = useOnlineStatus();
  const [resultadoDaGeracao, setResultado] =
    useState<ResultadoDeClientes | null>(() =>
      cachedCustomersData?.chave === CHAVE_INICIAL_DE_CLIENTES
        ? { dados: cachedCustomersData, geracao: lerGeracaoDosCachesDeAdmin() }
        : null,
    );
  const resultado = resultadoDaGeracao?.dados;
  const geracaoDoResultado = resultadoDaGeracao?.geracao;
  const customers = resultado?.customers ?? CLIENTES_VAZIOS;
  const totalCustomers = resultado?.total ?? 0;
  const globalStats = resultado?.stats ?? null;
  // Fonte compartilhada do Ticket Médio — a mesma que o Dashboard
  // (AdminDashboardView) e a tela de Pedidos (AdminOrdersView) já leem.
  // Ver o comentário no card "Ticket Médio" logo abaixo.
  const {
    stats: analyticsStats,
    error: analyticsError,
    fetchExecutiveSummary,
  } = useAnalytics();
  const { prefetchView } = usePrefetchOnHover();

  const handlePrefetchUserDetail = useCallback(() => {
    prefetchView("admin-user-detail");
  }, [prefetchView]);

  const {
    ref: viewRef,
    saveScroll,
    resetRestored,
  } = useScrollRestoration(
    "admin-customers",
    active ?? false,
    customers.length > 0,
  );

  const handleLocalNavigate = useCallback(
    (view: View, id?: string) => {
      saveScroll();
      resetRestored();
      onNavigate(view, id);
    },
    [onNavigate, saveScroll, resetRestored],
  );

  const [loading, setLoading] = useState(() => !resultado);
  // O cache é uma prévia, não a confirmação da consulta desta abertura.
  const [chaveSincronizada, setChaveSincronizada] = useState<string | null>(
    null,
  );
  // Qual consulta (busca + ordem + página) falhou por último: só ela esconde a
  // lista, para a falha não parecer o resultado de outra busca.
  const [chaveComErro, setChaveComErro] = useState<string | null>(null);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const estaAtiva = active !== false;
  const [ativaAnterior, setAtivaAnterior] = useState(estaAtiva);
  // Na transição `active: true -> false`, fecha a folha de ajuda para não ficar
  // aberta sobre outra aba nem reabrir ao voltar (padrão DesfazerRecebimento).
  if (ativaAnterior !== estaAtiva) {
    setAtivaAnterior(estaAtiva);
    if (!estaAtiva && showHelpModal) {
      setShowHelpModal(false);
    }
  }
  const [searchTerm, setSearchTerm] = useState<string>(
    CONSULTA_INICIAL_DE_CLIENTES.p_search,
  );
  const [isTyping, setIsTyping] = useState(false);
  const [sortField, setSortField] = useState<keyof Customer>(
    CONSULTA_INICIAL_DE_CLIENTES.p_sort_field,
  );
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">(
    CONSULTA_INICIAL_DE_CLIENTES.p_sort_direction,
  );
  const [page, setPage] = useState<number>(CONSULTA_INICIAL_DE_CLIENTES.p_page);

  // Promover/rebaixar pela folha do cartão: o selo muda na hora, sem recarregar,
  // e o cache de módulo acompanha (senão, voltar a esta tela mostraria o cargo
  // velho). Atualiza a lista sem trocar a chave da consulta que a produziu.
  const resultadoRef = useRef(resultadoDaGeracao);
  const guardarResultado = useCallback(
    (novo: DadosDeClientes, geracao: number) => {
      if (geracao !== lerGeracaoDosCachesDeAdmin()) return;
      const entrada = { dados: novo, geracao };
      resultadoRef.current = entrada;
      setResultado(entrada);
      setCachedCustomersData(novo);
    },
    [],
  );
  const handleCargoMudou = useCallback(
    (id: string, novoCargo: CargoDaConta) => {
      const atual = resultadoRef.current;
      // Uma confirmação em voo não acompanha a lista de outra geração.
      if (!atual || atual.geracao !== geracaoDoResultado) return;
      guardarResultado(
        {
          ...atual.dados,
          customers: atual.dados.customers.map((c) =>
            c.id === id ? { ...c, role: novoCargo } : c,
          ),
        },
        atual.geracao,
      );
    },
    [geracaoDoResultado, guardarResultado],
  );

  // Texto cru, o formato já salvo (não `useLocalStorage`, que grava JSON).
  // Storage cheio ou bloqueado só deixa de lembrar a escolha.
  const [viewMode, setViewMode] = useState<"detailed" | "compact">(() => {
    try {
      const saved = localStorage.getItem("admin_customers_view_mode");
      return saved === "detailed" || saved === "compact" ? saved : "compact";
    } catch {
      return "compact";
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("admin_customers_view_mode", viewMode);
    } catch {
      /* storage cheio ou bloqueado: a escolha vale só nesta sessão */
    }
  }, [viewMode]);

  // Scroll position is handled by useScrollRestoration hook

  // Laudo 0109 (A13): guarda de corrida por número de rodada — trocar de
  // página/busca rápido pode fazer a resposta ANTIGA chegar DEPOIS da nova
  // e gravar por cima (tela e cache de módulo). O padrão da casa é o
  // rodadaRef do useAvisosDoLojista.ts.
  const rodadaRef = useRef(0);
  const termoAceitoRef = useRef("");
  const abaAtivaRef = useRef(false);

  useLayoutEffect(() => {
    if (!active) return;
    abaAtivaRef.current = true;
    // A aba fica montada. A confirmação da visita anterior não vale nesta.
    setChaveSincronizada(null);
    return () => {
      abaAtivaRef.current = false;
      rodadaRef.current += 1;
    };
  }, [active]);

  function aceitarTermoDeBusca(termo: string) {
    if (termo === termoAceitoRef.current) return;
    // A busca anterior perde a vez já na edição aceita, não 320 ms depois.
    termoAceitoRef.current = termo;
    rodadaRef.current += 1;
    setLoading(true);
    setChaveComErro(null);
    setSearchTerm(termo);
  }

  const fetchCustomers = useCallback(
    async (pageToFetch: number) => {
      if (!abaAtivaRef.current || searchTerm !== termoAceitoRef.current) return;
      const rodada = ++rodadaRef.current;
      const geracao = lerGeracaoDosCachesDeAdmin();
      const consultaAindaVale = () =>
        rodada === rodadaRef.current &&
        geracao === lerGeracaoDosCachesDeAdmin();
      const chaveDaRodada = chaveDaConsultaDeClientes(
        searchTerm,
        sortField,
        sortDirection,
        pageToFetch,
      );
      try {
        setLoading(true);

        const { data, error } = await aguardarComPrazo<any>(
          Promise.resolve(
            (supabase.rpc as any)("get_admin_customers_paged", {
              p_search: prepararTextoDeBuscaDoPainel(searchTerm),
              p_sort_field: sortField,
              p_sort_direction: sortDirection,
              p_page: pageToFetch,
              p_page_size: PAGE_SIZE,
            }),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );

        // Sair da aba ou da sessão encerra a rodada, mesmo sem nova consulta.
        // Resposta antiga não atualiza a tela nem repovoa o cache compartilhado.
        if (!consultaAindaVale()) return;
        if (error) throw error;

        if (data) {
          const customersList = data.data || [];
          const totalCount = data.total_count || 0;
          const stats = data.stats;
          const maxPage = Math.max(0, Math.ceil(totalCount / PAGE_SIZE) - 1);
          // A página deixou de existir: o efeito relê a última válida, sem
          // guardar o vazio como se a loja não tivesse clientes. Invalida esta
          // rodada para o `finally` não soltar `loading` antes da releitura.
          if (
            customersList.length === 0 &&
            totalCount > 0 &&
            pageToFetch > maxPage
          ) {
            rodadaRef.current += 1;
            setPage(maxPage);
            return;
          }

          guardarResultado(
            {
              chave: chaveDaRodada,
              customers: customersList,
              total: totalCount,
              stats,
            },
            geracao,
          );
          setChaveSincronizada(chaveDaRodada);
          setChaveComErro(null);
        } else {
          setChaveComErro(chaveDaRodada);
        }
      } catch (error) {
        if (consultaAindaVale()) {
          console.error("Error fetching customers:", error);
          setChaveComErro(chaveDaRodada);
          toast.error("Erro ao carregar clientes");
        }
      } finally {
        if (consultaAindaVale()) {
          setLoading(false);
        }
      }
    },
    [searchTerm, sortField, sortDirection, guardarResultado],
  );

  // Mudar o cargo sem resposta da rede: o banco pode ter gravado, então a lista
  // relê a página atual para o selo mostrar o cargo de verdade (o toast já
  // mandou conferir). Mesma consulta e mesma guarda de rodada da carga normal.
  const handleCargoIncerto = useCallback(() => {
    void fetchCustomers(page);
  }, [fetchCustomers, page]);

  // "Novos cadastros (30 dias)" é medido pelo servidor com o dia de HOJE dele: com o
  // painel aberto de um dia para o outro, a virada (`dia` mudou) relê a página
  // atual. Em silêncio — a lista fica na tela até a resposta chegar — e dentro
  // dos mesmos 320 ms da abertura, então ficar ativa já no dia seguinte lê uma
  // vez só.
  const dia = useDiaDeSaoPaulo(active ?? false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      fetchCustomers(page);
    }, 320);
    return () => clearTimeout(timer);
  }, [searchTerm, sortField, sortDirection, page, active, fetchCustomers, dia]);

  // O resumo guardado continua visível, mas cada abertura confere os números
  // atuais. Não refaz a consulta a cada atualização do próprio resumo.
  const wasActiveRef = useRef(false);
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active ?? false;
    if (!active) return;
    if (!analyticsStats) {
      fetchExecutiveSummary(false);
      return;
    }
    if (!wasActive) {
      fetchExecutiveSummary(true);
    }
  }, [active, analyticsStats, fetchExecutiveSummary]);

  // Auto-refresh when coming back online
  const wasOfflineRef = useRef(isOffline);
  const shouldScrollToTop = useRef(false);

  useEffect(() => {
    if (wasOfflineRef.current && !isOffline && active) {
      toast.success("Conexão restabelecida. Atualizando clientes...", {
        icon: "⚡",
      });
      fetchCustomers(page);
    }
    wasOfflineRef.current = isOffline;
  }, [isOffline, active, page, fetchCustomers]);

  useEffect(() => {
    if (shouldScrollToTop.current) {
      const mainEl =
        viewRef.current?.closest(".admin-scroll-container") ||
        document.querySelector(".active-scroll-container") ||
        document.querySelector("main");
      if (mainEl) {
        mainEl.scrollTo({ top: 0, behavior: "instant" });
      }
      shouldScrollToTop.current = false;
    }
  }, [customers, viewRef]);

  const kpiCards = useMemo<readonly KpiCardConfig[]>(
    () => [
      {
        label: "Total Clientes",
        // PAINEL-14: `?? null` + "—" — `|| 0` diz "zero clientes" quando a
        // RPC falhou; o travessão não afirma nada. Os cartões vizinhos
        // ("Ticket Médio") já usam este padrão.
        value: formatarInteiro(globalStats?.total_customers),
        icon: Users,
        accent: "text-indigo-300",
        subValue: "Base de Clientes",
      },
      {
        label: "Novos cadastros (30 dias)",
        value: formatarInteiro(globalStats?.new_customers_30d),
        icon: TrendingUp,
        accent: "text-emerald-300",
        subValue: "Crescimento",
      },
      {
        label: "Valor médio por venda",
        // Até 21/08/2026 este card CALCULAVA `global_ltv / global_orders`
        // a partir de `get_admin_customers_paged` — que, NAQUELA ÉPOCA,
        // filtrava pedidos só por status (`NOT IN ('cancelled','returned')`),
        // sem olhar cobrança. O Dashboard, via `get_admin_analytics_v2`,
        // filtra TAMBÉM por `payment_status`. As duas contas só batiam
        // quando não existia nenhum pedido aguardando pagamento no banco —
        // no primeiro PIX pendente, os dois cards do mesmo painel, com o
        // mesmo rótulo "Ticket Médio", voltavam a divergir (achado 4 da
        // auditoria de 20/08/2026; a troca de divisor do commit 402c669
        // corrigiu só metade do defeito).
        //
        // ⚠️ Esse "sem olhar cobrança" já não é a foto de hoje, e a regra
        // mudou DUAS vezes. Conferido na fonte, não de memória:
        //
        //   `20260823000000` (linha 99) passou a filtrar
        //   `get_admin_customers_paged` também por `payment_status`, mas com
        //   `payment_status IS NULL OR payment_status IN ('pago',
        //   'pago_apos_expirar')` — ou seja, **`NULL` CONTA**, e a linha 18
        //   daquela migration diz isso por extenso: "payment_status IS NULL
        //   CONTA, de propósito". Ela tirou da soma só o `aguardando`, que
        //   era o PIX gerado e não pago do achado 17.
        //
        //   `20261021000000` (linhas 351 e 385, Task 2 de
        //   docs/superpowers/plans/2026-08-27-recebimento-na-entrega.md) é a
        //   que **tira o `NULL`**: vira `payment_status IN ('pago',
        //   'pago_apos_expirar', 'recebido_na_entrega')`, sem `IS NULL`.
        //
        // 🔴 A segunda é a que move dinheiro, e por muito: `NULL` são 53 dos
        // 84 pedidos deste banco, R$ 2.977,09 (medido em 27/08/2026). Quando
        // esta tela cair depois de aplicar a `20261021000000`, a causa é o
        // `NULL` ter saído — NÃO o `recebido_na_entrega` ter entrado, que na
        // mesma medição tem 0 pedidos. Procurar a queda no valor novo é
        // procurar no lugar errado do número inteiro.
        //
        // O parágrafo acima descreve só o histórico do achado 4; não leia
        // como o comportamento atual da função.
        //
        // A correção: este card para de ter a própria conta. Passa a LER
        // `executive.avgTicket`, a mesma fonte que o Dashboard e a tela de
        // Pedidos já leem (ver AdminOrdersView.tsx) — não existe mais uma
        // segunda calculadora para desalinhar.
        //
        // Enquanto o número não chegou, o card NÃO mostra "R$ 0,00" — isso
        // afirmaria um fato que ninguém mediu. Mostra um espaço reservado.
        //
        // Sem pedidos não existe média por venda. Com pedidos, preservamos
        // inclusive uma média zero; sem resumo, o traço continua reservado.
        // O cache pode vir de uma versão anterior, sem o bloco executivo.
        value: (() => {
          if (analyticsStats?.executive?.totalOrders === 0) return "—";
          const medido =
            analyticsStats?.averageTicket ??
            analyticsStats?.executive?.avgTicket ??
            null;
          return medido == null
            ? "—"
            : `R$ ${medido.toLocaleString("pt-BR", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}`;
        })(),
        icon: Wallet,
        accent: "text-orange-300",
        subValue: "Média por pedido",
      },
      {
        label: "Pedidos Totais",
        // Mesma história do card acima, no vizinho: `global_orders` vem de
        // `get_admin_customers_paged`, que conta pedido sem olhar cobrança.
        // O Dashboard conta "Total de Pedidos" com o filtro de dinheiro
        // reconhecido. Com um PIX de R$ 89,90 aguardando, o Dashboard diz 11
        // e esta tela dizia 12 — duas abas do mesmo painel, rótulos quase
        // iguais, contagens diferentes.
        //
        // `executive.totalOrders` sai do MESMO `SELECT` que o `avgTicket` do
        // card acima (migration 20260822000100), então os dois passam a
        // concordar por construção, não por coincidência dos dados.
        //
        // Traço enquanto não chegou, pelo mesmo motivo do card acima: zero
        // afirmaria que a loja nunca vendeu. A cadeia termina no traço, e não
        // em `0`, para cobrir também o resumo restaurado do cache em disco sem
        // o bloco `executive` — que existe, mas não traz contagem nenhuma.
        value: formatarInteiro(analyticsStats?.executive?.totalOrders),
        icon: ShoppingBag,
        accent: "text-pink-300",
        subValue: "Pedidos",
      },
    ],
    [globalStats, analyticsStats],
  );

  const chaveDaConsulta = chaveDaConsultaDeClientes(
    searchTerm,
    sortField,
    sortDirection,
    page,
  );
  const erroDaListagem = chaveComErro === chaveDaConsulta;
  const sincronizando =
    loading || (!erroDaListagem && chaveSincronizada !== chaveDaConsulta);
  const totalExibido = erroDaListagem ? 0 : totalCustomers;
  const totalPages = Math.ceil(totalExibido / PAGE_SIZE);
  const paginatedCustomers = erroDaListagem ? [] : customers; // Already paginated from server

  // `sortField`/`sortDirection` já NASCEM como "total_spent"/"desc" (linhas
  // 111-112, pra bater com o chip "Maior total comprado" antes de qualquer
  // clique). O defeito 636 era comparar `sortField === field` contra esse
  // estado pré-populado: no primeiro clique em "Total já comprado" parecia "o
  // lojista já tinha escolhido total_spent" e caía direto no ramo de
  // alternância, invertendo pra "asc" — menor gasto no topo, ao contrário
  // do chip. Este ref guarda "o lojista já clicou em ALGUM cabeçalho
  // alguma vez", que é a pergunta certa: só alterna depois de um clique
  // de verdade no mesmo campo; o primeiro clique em qualquer campo sempre
  // aplica a direção-padrão daquele campo (igual ao chip).
  const jaClicouEmAlgumCabecalhoRef = useRef(false);

  const handleSort = (field: keyof Customer) => {
    const proximaDirecao =
      jaClicouEmAlgumCabecalhoRef.current && sortField === field
        ? sortDirection === "asc"
          ? "desc"
          : "asc"
        : (DIRECAO_PADRAO_POR_CAMPO.get(field) ?? "asc");
    jaClicouEmAlgumCabecalhoRef.current = true;
    if (page === 0 && sortField === field && sortDirection === proximaDirecao) {
      return;
    }
    rodadaRef.current += 1;
    setLoading(true);
    setChaveComErro(null);
    setPage(0);
    shouldScrollToTop.current = true;
    setSortField(field);
    setSortDirection(proximaDirecao);
  };
  const renderSkeletons = () => (
    <div aria-label="Carregando clientes" className="space-y-3">
      {Array.from({ length: 10 }).map((_, i) => (
        <div
          key={i}
          className="animate-pulse rounded-2xl border border-admin-border bg-admin-surface p-3"
        >
          <div className="flex gap-3">
            <div className="size-10 shrink-0 rounded-full bg-admin-raised" />
            <div className="flex-1 space-y-2 py-1">
              <div className="h-3 w-2/3 rounded-full bg-admin-raised" />
              <div className="h-2 w-1/4 rounded-full bg-admin-raised" />
            </div>
          </div>
          <div className="mt-3 flex gap-4">
            <div className="h-3 w-1/3 rounded-full bg-admin-raised" />
            <div className="h-3 w-1/6 rounded-full bg-admin-raised" />
          </div>
        </div>
      ))}
    </div>
  );

  const temBusca = Boolean(searchTerm);
  const temBuscaOuOrdenacao =
    temBusca || sortField !== "total_spent" || sortDirection !== "desc";
  const limparBuscaEOrdenacao = () => {
    const mudouTermo = termoAceitoRef.current !== "";
    const mudouOrdemOuPagina =
      sortField !== "total_spent" || sortDirection !== "desc" || page !== 0;
    aceitarTermoDeBusca("");
    if (!mudouTermo && mudouOrdemOuPagina) {
      rodadaRef.current += 1;
      setLoading(true);
      setChaveComErro(null);
    }
    setSortField("total_spent");
    setSortDirection("desc");
    setPage(0);
    shouldScrollToTop.current = true;
  };

  return (
    <div
      ref={viewRef}
      className="clientes-painel pb-admin h-auto bg-admin-bg text-white lg:pb-12"
    >
      <div className="clientes-cabecalho admin-topo-cabecalho flex h-[76px] items-center justify-between gap-3 px-5 lg:h-auto lg:min-h-[88px] lg:flex-wrap lg:py-4">
        <div className="min-w-0 [&_h1]:normal-case [&_h1]:tracking-tight [&_h1_span]:not-italic">
          <AdminPageHeader titulo={NOMES_DO_PAINEL["admin-customers"]} />
          <div
            className={cn(
              "mt-1 flex items-center gap-1.5 text-xs",
              isOffline || erroDaListagem ? "text-red-300" : "text-zinc-400",
            )}
          >
            <PontoDeOperacao sincronizando={sincronizando} />
            <span>
              {isOffline
                ? "Sem conexão com o servidor"
                : sincronizando
                  ? "Sincronizando clientes..."
                  : erroDaListagem
                    ? "Falha ao atualizar clientes"
                    : `${globalStats?.total_customers === 1 ? "1 conta" : `${formatarInteiro(globalStats?.total_customers)} contas`} no app · Sincronizado`}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 lg:ml-auto lg:min-w-0 lg:shrink lg:flex-wrap lg:justify-end">
          <AcaoDaBarra ativa={active !== false} aria-label="Ações dos clientes">
            <button
              type="button"
              onClick={() => handleLocalNavigate("admin-qa")}
              className={`flex min-h-14 min-w-0 flex-1 items-center justify-center gap-2.5 rounded-[1.125rem] border border-solid border-admin-border bg-admin-raised px-3.5 py-2 text-left text-sm font-bold leading-tight text-white ${FOCO_CLIENTES}`}
            >
              <MessageSquare
                aria-hidden="true"
                className="size-[22px] shrink-0 text-violet-300"
                strokeWidth={1.9}
              />
              <span className="min-w-0">Perguntas e avaliações</span>
            </button>
            <button
              type="button"
              onClick={() => handleLocalNavigate("admin-push")}
              className={`admin-barra-principal flex min-h-14 min-w-0 flex-1 items-center justify-center gap-2.5 rounded-[1.125rem] bg-gradient-to-b from-[#F9D65C] to-[#E4AF16] px-3.5 py-2 text-left text-sm font-bold leading-tight text-[#1B1300] ${FOCO_CLIENTES}`}
            >
              <Megaphone
                aria-hidden="true"
                className="size-[22px] shrink-0"
                strokeWidth={1.9}
              />
              <span>{NOMES_DO_PAINEL["admin-push"]}</span>
            </button>
          </AcaoDaBarra>
          <BaixarPlanilhaClientes offline={isOffline} />
          <FolhaClientes
            aberta={showHelpModal}
            aoMudar={setShowHelpModal}
            titulo="Guia da Base de Clientes"
            ajuda
            gatilho={
              <button
                type="button"
                aria-label="Guia de Clientes e Ajuda"
                title="Guia de Clientes e Ajuda"
                className={`flex size-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full border border-solid border-violet-300/20 bg-violet-300/10 text-violet-300 ${FOCO_CLIENTES}`}
              >
                <HelpCircle aria-hidden="true" className="size-6" />
              </button>
            }
          >
            <AjudaDaBaseClientes />
          </FolhaClientes>
        </div>
      </div>
      <div
        data-lugar-da-barra=""
        className="admin-prateleira admin-prateleira-solta"
      />
      <div className="clientes-area admin-topo-conteudo px-5">
        <div className="admin-topo-resumo">
          {analyticsStats && analyticsError && (
            <p role="status" className="text-admin-text-soft text-xs">
              Não foi possível atualizar os pedidos e o valor médio por venda.
              Mostrando a última atualização.
            </p>
          )}
          <LocalErrorBoundary>
            <MetricasDoPainel
              titulo="Métricas de Clientes"
              loading={loading && !globalStats}
              nota={
                <>
                  Clientes com conta no app. Quem comprou só no balcão aparece
                  em {NOMES_DO_PAINEL["admin-crm"]} › Clientes.
                </>
              }
              onEntender={() => setShowHelpModal(true)}
              legendasDoResumo={[
                "Total",
                "Cadastros · 30 dias",
                "Média/pedido",
                "Pedidos",
              ]}
              cards={kpiCards}
            />
          </LocalErrorBoundary>
        </div>
        <div className="relative z-30 flex flex-col">
          <h2 className="clientes-base-titulo hidden">Base de clientes</h2>
          {/* Sticky de filha DIRETA deste bloco (que contém a lista): sticky
              só anda dentro do próprio containing block — embrulhada num
              wrapper da própria altura ela nunca gruda (achado 1 da revisão). */}
          <BarraDeBusca
            id="customers-search"
            rotulo="Buscar clientes"
            placeholder="Buscar cliente, telefone…"
            value={searchTerm}
            onChange={(val) => {
              aceitarTermoDeBusca(val);
              setPage(0);
              shouldScrollToTop.current = true;
            }}
            onTyping={setIsTyping}
            carregando={loading || isTyping}
            modo={viewMode}
            onMudarModo={setViewMode}
            rotulosDesktop
            grupo="Ordenar clientes"
            tituloFiltro="Ordenar por"
            opcoes={ORDENACOES_CLIENTES.map((o) => ({
              valor: o.campo,
              rotulo: o.rotulo,
              icone: o.icone,
              cor: o.cor,
              selecionada: sortField === o.campo && sortDirection === o.direcao,
              onClick: () => {
                if (
                  page === 0 &&
                  sortField === o.campo &&
                  sortDirection === o.direcao
                ) {
                  return;
                }
                rodadaRef.current += 1;
                setLoading(true);
                setChaveComErro(null);
                setSortField(o.campo);
                setSortDirection(o.direcao);
                setPage(0);
                shouldScrollToTop.current = true;
              },
            }))}
            onLimpar={temBuscaOuOrdenacao ? limparBuscaEOrdenacao : undefined}
          />
          <div className="admin-topo-lista">
            {isOffline && (
              <div
                role="status"
                className="mt-5 flex items-start gap-3 rounded-2xl border border-red-300/10 bg-red-400/5 p-4 text-xs text-zinc-300"
              >
                <CloudOff
                  aria-hidden="true"
                  className="size-8 shrink-0 rounded-xl bg-red-400/10 p-1.5 text-red-300"
                />
                <div>
                  <p className="font-semibold text-red-300">
                    Sem conexão com o servidor
                  </p>
                  <p className="mt-1">
                    Os dados na tela podem estar desatualizados até a conexão
                    voltar.
                  </p>
                </div>
              </div>
            )}

            {/* Data List (Responsive Grid/Cards) */}
            {erroDaListagem && (
              <div
                role="alert"
                className="mt-7 flex flex-col items-center gap-3 rounded-3xl border border-red-300/10 bg-red-400/5 p-5 text-center text-sm text-zinc-100"
              >
                <AlertCircle
                  aria-hidden="true"
                  className="size-10 rounded-xl bg-red-400/10 p-2 text-red-300"
                />
                <p className="font-semibold">
                  Não conseguimos carregar os clientes agora.
                </p>
                <button
                  type="button"
                  aria-label="Tentar carregar os clientes de novo"
                  onClick={() => fetchCustomers(page)}
                  disabled={loading}
                  className={`${BOTAO_CLIENTES} w-full disabled:opacity-60`}
                >
                  <RefreshCw
                    aria-hidden="true"
                    className="size-4 text-violet-300"
                  />
                  Tentar de novo
                </button>
              </div>
            )}
            <LocalErrorBoundary>
              <div className="group/table relative w-full">
                {loading && <div className="admin-sync-progress-bar" />}
                <div
                  className="relative z-10 flex w-full flex-col"
                  aria-busy={loading}
                >
                  {loading && paginatedCustomers.length > 0 && (
                    <p role="status" className="sr-only">
                      Carregando novos dados...
                    </p>
                  )}
                  {loading && paginatedCustomers.length === 0 ? (
                    renderSkeletons()
                  ) : erroDaListagem ? null : paginatedCustomers.length ===
                    0 ? (
                    <div className="flex flex-col items-center gap-3 rounded-3xl bg-admin-surface px-4 py-6 text-center">
                      <Search
                        aria-hidden="true"
                        className="size-10 rounded-xl border border-indigo-300/20 bg-indigo-300/10 p-2 text-indigo-300"
                      />
                      <p className="text-sm font-bold text-white">
                        {temBusca
                          ? "Nenhum cliente retornado"
                          : "Nenhum cliente ainda"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {temBusca
                          ? "Revise os filtros ou sua pesquisa."
                          : "Quando alguém criar uma conta na loja, ela aparece aqui."}
                      </p>
                      {temBuscaOuOrdenacao && (
                        <button
                          type="button"
                          onClick={limparBuscaEOrdenacao}
                          className={BOTAO_CLIENTES}
                        >
                          Limpar tudo
                        </button>
                      )}
                    </div>
                  ) : viewMode === "detailed" ? (
                    <>
                      {/* Cabeçalhos desktop: mesmos campos e handlers de ordenação. */}
                      <div className="clientes-colunas sticky top-[120px] z-20 hidden grid-cols-12 gap-4 border-b border-admin-border bg-admin-raised p-3 md:grid">
                        <div
                          className="group/th col-span-4 flex min-h-11 cursor-pointer items-center gap-2"
                          onClick={() => handleSort("full_name")}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSort("full_name");
                            }
                          }}
                        >
                          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-300 transition-colors group-hover/th:text-white">
                            Cliente
                          </span>
                          <ArrowUpDown className="size-3 text-indigo-300" />
                        </div>
                        <div
                          className="group/th col-span-3 flex min-h-11 cursor-pointer items-center gap-2"
                          onClick={() => handleSort("role")}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSort("role");
                            }
                          }}
                        >
                          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-300 transition-colors group-hover/th:text-white">
                            Contato / Tipo de conta
                          </span>
                          <ArrowUpDown className="size-3 text-indigo-300" />
                        </div>
                        <div
                          className="group/th col-span-2 flex min-h-11 cursor-pointer items-center justify-end gap-2"
                          onClick={() => handleSort("total_spent")}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSort("total_spent");
                            }
                          }}
                        >
                          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-300 transition-colors group-hover/th:text-white">
                            Total já comprado
                          </span>
                          <ArrowUpDown className="size-3 text-indigo-300" />
                        </div>
                        <div
                          className="group/th col-span-1 flex min-h-11 cursor-pointer items-center justify-center gap-2"
                          onClick={() => handleSort("orders_count")}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSort("orders_count");
                            }
                          }}
                        >
                          <span className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-300 transition-colors group-hover/th:text-white">
                            Pedidos
                          </span>
                        </div>
                        <div className="clientes-colunas-data hidden">
                          Último pedido
                        </div>
                        <div className="col-span-2 flex items-center justify-end">
                          <span className="text-[11px] font-semibold text-zinc-300">
                            Gestão
                          </span>
                        </div>
                      </div>

                      {/* Data Rows */}
                      <div className="clientes-lista flex flex-col gap-3">
                        {paginatedCustomers.map((customer) => (
                          <CartaoCliente
                            detalhado
                            key={customer.id}
                            customer={customer}
                            active={active}
                            onNavigate={handleLocalNavigate}
                            onPrefetch={handlePrefetchUserDetail}
                            onCargoMudou={handleCargoMudou}
                            onCargoIncerto={handleCargoIncerto}
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="clientes-grade grid grid-cols-1 gap-2 md:grid-cols-2 lg:gap-3 min-[1440px]:grid-cols-3">
                      {paginatedCustomers.map((customer) => (
                        <CartaoCliente
                          key={customer.id}
                          customer={customer}
                          active={active}
                          onNavigate={handleLocalNavigate}
                          onPrefetch={handlePrefetchUserDetail}
                          onCargoMudou={handleCargoMudou}
                          onCargoIncerto={handleCargoIncerto}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </LocalErrorBoundary>
            {/* Missão 06 (C2): paginação única — "Segmento" morre e o tamanho de
              página alinha com pedidos/produtos (12). Sem cartão próprio:
              mesmo padrão limpo das outras telas (pedido do Gabriel, 02/09). */}
            <PaginacaoAdmin
              aparencia="clientes"
              pagina={page}
              totalPaginas={totalPages}
              totalItens={totalExibido}
              itensPorPagina={PAGE_SIZE}
              aoMudar={(nova) => {
                if (nova === page) return;
                rodadaRef.current += 1;
                setLoading(true);
                setChaveComErro(null);
                setPage(nova);
                shouldScrollToTop.current = true;
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
});

function AjudaDaBaseClientes() {
  return (
    <div className="space-y-7">
      <section className="rounded-2xl bg-admin-surface p-4">
        <h3 className="mb-2 text-base font-bold text-white">
          Quem aparece aqui?
        </h3>
        <p className="text-xs text-zinc-400">
          Clientes com conta no app. Quem comprou só no balcão aparece em{" "}
          {NOMES_DO_PAINEL["admin-crm"]} › Clientes.
        </p>
      </section>
      <section>
        <h3 className="mb-4 text-lg font-bold text-white">
          Métricas e Conceitos
        </h3>
        <div className="space-y-4">
          {[
            {
              titulo: "Total Clientes",
              icone: Users,
              cor: "text-indigo-300",
              texto: "Base de Clientes: perfis com conta no app.",
            },
            {
              titulo: "Novos cadastros (30 dias)",
              icone: TrendingUp,
              cor: "text-emerald-300",
              texto: "Contas criadas no app nos últimos 30 dias.",
            },
            {
              titulo: "Valor médio por venda",
              icone: Wallet,
              cor: "text-orange-300",
              texto: "Média por pedido: valor médio das compras consolidadas.",
            },
            {
              titulo: "Pedidos Totais",
              icone: ShoppingBag,
              cor: "text-pink-300",
              texto:
                "Pedidos com pagamento reconhecido. Cancelados e pendentes ficam fora.",
            },
          ].map((item) => (
            <div key={item.titulo} className="flex gap-3">
              <item.icone
                aria-hidden="true"
                className={cn(
                  "size-8 shrink-0 rounded-xl border border-current bg-white/5 p-1.5",
                  item.cor,
                )}
              />
              <div>
                <h4 className="text-sm font-bold text-white">{item.titulo}</h4>
                <p className="mt-1 text-xs text-zinc-400">{item.texto}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-3 rounded-2xl bg-admin-raised p-4 text-xs text-zinc-300">
        <h3 className="text-base font-bold text-white">
          Encontre e abra a ficha
        </h3>
        <p>
          Toque no cartão para ver a ficha. No menu de três pontos, escolha Ver
          ficha do cliente ou Notificação Push.
        </p>
        <p>
          A busca volta à página 1. São 12 clientes por página. Busca, modos e
          ordenação ficam fixos ao rolar; o cabeçalho e as métricas saem da
          janela.
        </p>
        <p>
          Compacta é a visualização padrão. A escolha entre Compacta e Detalhada
          fica salva.
        </p>
        <p>
          O raio indica avisos ativos. Sem raio, Notificação Push continua
          disponível no menu.
        </p>
        <p>
          Avisar clientes abre os avisos sem destinatário. Perguntas e
          avaliações abre a tela de dúvidas e avaliações. No computador, os dois
          atalhos ficam no cabeçalho; no celular, acima da navegação.
        </p>
      </section>
    </div>
  );
}
