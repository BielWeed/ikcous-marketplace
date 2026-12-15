import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { BarraDeBusca } from "@/components/admin/BarraDeBusca";
import {
  type MetricaDoPainel,
  MetricasDoPainel,
} from "@/components/admin/MetricasDoPainel";
import { PaginacaoAdmin } from "@/components/admin/PaginacaoAdmin";
import { PontoDeOperacao } from "@/components/admin/PontoDeOperacao";
import { AtalhosDaAba } from "@/components/admin/primitivos/AtalhosDaAba";
import { EstadoComPonto } from "@/components/admin/primitivos/EstadoComPonto";
import { FolhaDoPainel } from "@/components/admin/primitivos/FolhaDoPainel";
import { SeloDeStatus } from "@/components/admin/primitivos/SeloDeStatus";
import { BaixarPlanilhaProdutos } from "@/components/admin/products/BaixarPlanilhaProdutos";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useAnalytics } from "@/hooks/useAnalytics";
import { useAoMudarCategoria } from "@/hooks/useAoMudarCategoria";
import {
  toqueAtravessouJanela,
  useAvisarQueFechou,
  useCarenciaDeToque,
} from "@/hooks/useCarenciaDeToque";
import { useCategories } from "@/hooks/useCategories";
import { useFocoAposExcluir } from "@/hooks/useFocoAposExcluir";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useContagemDePecasSemTamanho } from "@/hooks/usePecasSemTamanho";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { useProducts } from "@/hooks/useProducts";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import { apagarCopiasDaDuplicacaoQueFalhou } from "@/lib/apagar-copias-da-duplicacao";
import { nomeECodigoDaCopia } from "@/lib/copia-do-produto";
import {
  formatarBRL,
  formatarBRLComSinal,
  parseValorBR,
} from "@/lib/financeiro";
import { soFotosReais } from "@/lib/foto-do-produto";
import { mesmaCategoria } from "@/lib/gestao-de-categorias";
import {
  comMarcaDeTentativa,
  imagemRedimensionada,
  usarImagemOriginal,
} from "@/lib/imageUrl";
import { textoDoSelo } from "@/lib/pecas-sem-tamanho";
import { percentualComUmaCasa } from "@/lib/percentual";
import {
  MENSAGEM_PRODUTO_DUPLICAR_SEM_RESPOSTA,
  ehConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { precoCobradoNaLista } from "@/lib/preco-cobrado-na-lista";
import { nomeDoGrupoPrincipal } from "@/lib/preco-de-vitrine";
import { textoSemControlesDeDirecao } from "@/lib/texto-sem-controles-de-direcao";
import { classeDoTexto, tomDoValor } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import type { Product, View } from "@/types";
import {
  LIMIAR_PADRAO_DE_ESTOQUE,
  precisaDeReposicao,
} from "@/utils/avisos-do-lojista";
import { haptic } from "@/utils/haptic";
import { consumirProdutoNovoCadastrado } from "@/utils/produto-recem-cadastrado";
import {
  VISAO_ESTOQUE_BAIXO,
  VISAO_SEM_CUSTO,
} from "@/utils/produtos-sem-custo";
import { gruposDeVariacao, temGrupoDemais } from "@/utils/um-grupo-de-variacao";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Calculator,
  Camera,
  ChevronDown,
  Copy,
  DollarSign,
  Edit2,
  Factory,
  HelpCircle,
  Package,
  Pause,
  Percent,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Trash2,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import "@/components/admin/products/catalogo-produtos.css";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";

let cachedProductsTotal = 0;
let cachedProductsTotalFilterKey: string | null = null;

registrarLimpadorDeCachesDeAdmin(() => {
  cachedProductsTotal = 0;
  cachedProductsTotalFilterKey = null;
});

/** Lucro em reais, igual ao resto do painel: "R$ 300,00" ou, negativo,
 * "−R$ 300,00" (menos de verdade, antes do R$; nunca "R$ -300,00"). */
function lucroEmReais(valor: number): string {
  return valor < 0 ? formatarBRLComSinal(valor) : formatarBRL(valor);
}

// Estimativa inicial do cartão recolhido; `auto` guarda a altura real ao renderizar.
// O esqueleto reserva o mesmo espaço. A medição no navegador fica para o QA visual.
const RESERVA_DO_CARTAO_DETALHADO = "![contain-intrinsic-size:auto_210px]";
const ALTURA_DO_ESQUELETO_DETALHADO = "h-[210px]";

// A tela "Gerenciar categorias" só é baixada quando a lojista a abre.
const GerenciarCategorias = lazy(() =>
  import("@/components/admin/categorias/GerenciarCategorias").then(
    (modulo) => ({ default: modulo.GerenciarCategorias }),
  ),
);

interface AdminProductsViewProps {
  onNavigate: (view: View, id?: string) => void;
  active?: boolean;
  /**
   * Visão com que a lista abre (o `id` de `onNavigate("admin-products", id)`):
   * só `VISAO_SEM_CUSTO` e `VISAO_ESTOQUE_BAIXO` valem; qualquer outro valor é
   * ignorado e a lista abre como sempre.
   */
  visaoInicial?: string | null;
  onSetDirty?: (dirty: boolean) => void;
}

export const AdminProductsView = memo(function AdminProductsView({
  onNavigate,
  active,
  visaoInicial,
  onSetDirty,
}: Readonly<AdminProductsViewProps>) {
  const {
    products,
    loading,
    deleteProduct,
    toggleProductStatus,
    addProduct,
    fetchProduct,
    loadProducts,
    loadProductsSemCusto,
    copiarImagemParaDuplicacao,
    podeExportarProdutos,
    nomeDaLoja,
    idDaContaViva,
  } = useProducts({
    autoFetch: false,
    onSincronizado: () => {
      void recarregarAtualRef.current(true);
    },
  });
  const { stats, error: erroDoResumo, fetchExecutiveSummary } = useAnalytics();
  const { categories: dbCategories } = useCategories();
  const isOffline = useOnlineStatus();
  // A peça que voltou sem tamanho (20261642000000): quantas esperam, por produto.
  const pecasSemTamanho = useContagemDePecasSemTamanho(active ?? false);
  const { prefetchView } = usePrefetchOnHover();

  const handlePrefetchProductForm = useCallback(() => {
    prefetchView("admin-product-form");
  }, [prefetchView]);

  const {
    ref: viewRef,
    saveScroll,
    resetRestored,
  } = useScrollRestoration(
    "admin-products",
    active ?? false,
    products.length > 0,
  );

  const handleLocalNavigate = useCallback(
    (view: View, id?: string) => {
      saveScroll();
      resetRestored();
      onNavigate(view, id);
    },
    [onNavigate, saveScroll, resetRestored],
  );

  // Achado novo da revisão do Achado 7: `AdminProductsView` nunca desmonta —
  // `AdminArea.tsx` só esconde o container por CSS (`visibility`/`opacity`)
  // ao abrir `admin-product-form`. Editar o produto muda o custo, salva
  // (`useProducts.ts` chama `clearAnalyticsCache()`, que zera só o cache de
  // MÓDULO) e volta para "Produtos" com `stats` desta instância intacto —
  // sem forçar aqui, o KPI segue mostrando o snapshot de antes da edição.
  // `wasActiveRef` guarda o `active` do render anterior para disparar SÓ na
  // transição false→true, nunca a cada render enquanto a view já está
  // ativa (senão vira RPC em laço). Mesmo precedente de
  // `AdminOrdersView.tsx:430-436`.
  // A primeira abertura também é uma ativação: pode receber o resumo
  // persistido da versão anterior, ainda sem as métricas novas.
  const wasActiveRef = useRef(false);
  useEffect(() => {
    const wasActive = wasActiveRef.current;
    wasActiveRef.current = active ?? false;
    if (!active) return;
    if (!stats) {
      fetchExecutiveSummary(false);
      return;
    }
    if (!wasActive) {
      fetchExecutiveSummary(true);
    }
  }, [active, stats, fetchExecutiveSummary]);

  const [searchTerm, setSearchTerm] = useLocalStorage<string>(
    "admin_products_search_term",
    "",
  );
  const termoDeBusca = textoSemControlesDeDirecao(searchTerm).trim();
  const [isTyping, setIsTyping] = useState(false);
  const [filterCategory, setFilterCategory] = useLocalStorage<string>(
    "admin_products_filter_category",
    "all",
  );
  const [gerenciandoCategorias, setGerenciandoCategorias] = useState(false);
  const [categoriasComPendencia, setCategoriasComPendencia] = useState(false);
  const solicitarFechamentoDasCategoriasRef = useRef<(() => boolean) | null>(
    null,
  );
  const onSetDirtyRef = useRef(onSetDirty);
  onSetDirtyRef.current = onSetDirty;
  useEffect(() => {
    onSetDirty?.(gerenciandoCategorias && categoriasComPendencia);
  }, [gerenciandoCategorias, categoriasComPendencia, onSetDirty]);
  useEffect(
    () => () => {
      onSetDirtyRef.current?.(false);
    },
    [],
  );
  const pedirFechamentoDasCategorias = useCallback(() => {
    const solicitar = solicitarFechamentoDasCategoriasRef.current;
    if (!solicitar) {
      setGerenciandoCategorias(false);
      return true;
    }
    return !solicitar();
  }, []);
  const [totalProducts, setTotalProducts] = useState(() => cachedProductsTotal);
  const [currentPage, setCurrentPage] = useLocalStorage<number>(
    "admin_products_current_page",
    0,
  );
  const pageSize = 12;

  // Visão "Sem custo": tocar no selo âmbar das métricas lista SÓ os produtos
  // sem custo (a mesma regra do número do selo: ativos, com estoque e custo
  // ausente; custo 0 é brinde de propósito e fica de fora). A lista vem
  // completa de `loadProductsSemCusto` (todas as páginas) e é paginada aqui,
  // sem nova consulta. `null` = ainda buscando. Não é guardada no aparelho:
  // vale só até "Ver todos".
  const [modoSemCusto, setModoSemCusto] = useState(false);
  const [semCusto, setSemCusto] = useState<Product[] | null>(null);
  const [paginaSemCusto, setPaginaSemCusto] = useState(0);
  const [pedidoDeRolagem, setPedidoDeRolagem] = useState(0);
  // Visão "Estoque baixo" (vinda do card do Início): a lista continua sendo a
  // paginada do servidor, só com o filtro `stock: "low"` + `status: "active"`
  // (a conta do número do card). `estoqueBaixoPronto` fecha a janela em que a
  // lista antiga ainda está na tela. Também sai em "Ver todos".
  const [modoEstoqueBaixo, setModoEstoqueBaixo] = useState(false);
  const [estoqueBaixoPronto, setEstoqueBaixoPronto] = useState(false);
  const chaveDoFiltroAtual = JSON.stringify([
    modoSemCusto,
    modoEstoqueBaixo,
    termoDeBusca,
    filterCategory,
  ]);
  const [chaveDoTotalCarregado, setChaveDoTotalCarregado] = useState<
    string | null
  >(() => (cachedProductsTotal > 0 ? cachedProductsTotalFilterKey : null));
  const filtrosAntesDaVisao = useRef<{
    busca: string;
    categoria: string;
    pagina: number;
  } | null>(null);
  const faixaDaVisaoRef = useRef<HTMLDivElement>(null);
  const totalDaLista = modoSemCusto ? (semCusto?.length ?? 0) : totalProducts;
  const totalPages = Math.ceil(totalDaLista / pageSize);
  const paginaAtual = modoSemCusto
    ? Math.min(paginaSemCusto, Math.max(0, totalPages - 1))
    : currentPage;
  const lista = useMemo(
    () =>
      modoSemCusto
        ? (semCusto ?? []).slice(
            paginaAtual * pageSize,
            (paginaAtual + 1) * pageSize,
          )
        : products,
    [modoSemCusto, semCusto, paginaAtual, products],
  );
  // Pausar troca o rótulo para "Ativar" no mesmo botão, e nas visões filtradas o
  // produto de baixo sobe quando a releitura chega: a carência conta de cada
  // mudança na lista, não do toque.
  const toqueCedoNaLista = useCarenciaDeToque(
    lista.map((p) => `${p.id}:${p.isActive}`).join(),
  );

  const [showVisualLoading, setShowVisualLoading] = useState(false);
  useEffect(() => {
    if (loading) {
      const timer = setTimeout(() => setShowVisualLoading(true), 180);
      return () => clearTimeout(timer);
    }
    setShowVisualLoading(false);
  }, [loading]);

  // Texto cru, o formato já salvo (não `useLocalStorage`, que grava JSON).
  // Storage cheio ou bloqueado só deixa de lembrar a escolha.
  const [viewMode, setViewMode] = useState<"detailed" | "compact">(() => {
    try {
      const saved = localStorage.getItem("admin_products_view_mode");
      return saved === "detailed" || saved === "compact" ? saved : "compact";
    } catch {
      return "compact";
    }
  });

  const [expandedHelp, setExpandedHelp] = useState<Record<string, boolean>>({});
  const [helpTab, setHelpTab] = useState<"concepts" | "simulator">("concepts");
  const [simCost, setSimCost] = useState<string>("10.00");
  const [simPrice, setSimPrice] = useState<string>("15.00");
  const [simStock, setSimStock] = useState<string>("20");
  const [productToDelete, setProductToDelete] = useState<string | null>(null);
  // "Pausar em vez de excluir" nasce sob o dedo que tocou em "Excluir".
  const toqueCedoNaExclusao = useCarenciaDeToque(productToDelete);
  const foco = useFocoAposExcluir();
  const gatilhoDaCopia = useRef<HTMLButtonElement | null>(null);
  const [planoDeCopia, setPlanoDeCopia] = useState<{
    id: string;
    versao?: string;
    codigo: string;
    nome: string;
    sku: string;
  } | null>(null);
  // Cópia em andamento: o botão vira "Duplicando…" e um segundo toque não cria
  // outra. A ref é a trava de verdade (vale já no segundo toque, antes de a tela
  // redesenhar); o estado só pinta o botão.
  const [duplicando, setDuplicando] = useState(false);
  const duplicandoRef = useRef(false);
  // Exclusões/cópias cuja recarga da lista ainda não terminou: enquanto houver
  // uma, a lista vazia é "ainda atualizando", nunca "Nenhum produto cadastrado".
  const [atualizacoesPendentes, setAtualizacoesPendentes] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem("admin_products_view_mode", viewMode);
    } catch {
      /* storage cheio ou bloqueado: a escolha vale só nesta sessão */
    }
  }, [viewMode]);

  // Reset dialog states when active changes to false to prevent focus traps
  useEffect(() => {
    if (!active) {
      setProductToDelete(null);
      setPlanoDeCopia(null);
      setGerenciandoCategorias(false);
      setCategoriasComPendencia(false);
    }
  }, [active]);

  // Achado 11 da auditoria de 20/08/2026: a busca da lista só dispara 320 ms
  // depois de a tela abrir (o `setTimeout` do efeito logo abaixo), e nesse
  // intervalo `loading` (do `useProducts`) ainda é `false` — só vira `true`
  // DENTRO de `loadProducts`, chamado só depois do atraso. A condição do
  // estado vazio (`products?.length === 0`) já era verdadeira nessa janela:
  // "ainda não perguntei" virava "perguntei e não há nada". `hasLoadedOnce`
  // fecha essa janela (existia um `firstLoadRef` aqui antes, mas era um
  // `ref` nunca LIDO em lugar nenhum do arquivo — não fazia nada). `loadError`
  // é o terceiro estado que faltava: sem ele, a correção óbvia (trocar a
  // condição por `loading || !hasLoadedOnce`) trocaria "nenhum produto" por
  // um esqueleto ETERNO sempre que a busca falhasse de verdade — mentira
  // diferente, mesma gravidade.
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [erroSilencioso, setErroSilencioso] = useState(false);
  const avisoSilencioso = erroSilencioso && !loadError;
  const buscandoSemCusto = modoSemCusto && semCusto === null && !loadError;
  const buscandoEstoqueBaixo =
    modoEstoqueBaixo && !estoqueBaixoPronto && !loadError;
  const effectiveLoading =
    loading ||
    !hasLoadedOnce ||
    buscandoSemCusto ||
    buscandoEstoqueBaixo ||
    atualizacoesPendentes > 0;
  const shouldScrollToTop = useRef(false);

  // Logo depois de CADASTRAR um produto novo, a lista abre na página 1 e sem
  // busca nem categoria: o produto novo é o mais recente, e com o filtro ou a
  // página de antes a lojista não o veria. Qualquer outra abertura continua
  // lembrando o estado guardado no aparelho. O aviso vem do formulário e vale
  // uma vez só (`consumirProdutoNovoCadastrado`).
  useEffect(() => {
    if (!active) return;
    if (!consumirProdutoNovoCadastrado()) return;
    setSearchTerm("");
    setFilterCategory("all");
    setCurrentPage(0);
    // O produto novo é o mais recente e tem de aparecer na lista normal.
    setModoSemCusto(false);
    setModoEstoqueBaixo(false);
    setSemCusto(null);
    filtrosAntesDaVisao.current = null;
    shouldScrollToTop.current = true;
  }, [active, setSearchTerm, setFilterCategory, setCurrentPage]);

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
  }, [lista, viewRef]);

  const ultimaCargaBemSucedida = useRef(0);
  const ultimaRetomada = useRef(0);
  const cargaEmAndamento = useRef<number | null>(null);
  const geracaoDaRecarga = useRef(0);
  const catalogoMontado = useRef(false);
  useEffect(() => {
    catalogoMontado.current = true;
    return () => {
      catalogoMontado.current = false;
      geracaoDaRecarga.current += 1;
    };
  }, []);

  // Ocorrências de troca de busca/filtros. A geração só muda quando a PRÓXIMA
  // leitura começa (320 ms depois de trocar a categoria): nesse intervalo a
  // resposta da categoria antiga ainda chegava e corrigia a página -- ou trocava
  // a lista -- da categoria nova. Contar a OCORRÊNCIA (e não comparar valores)
  // também descarta a resposta quando o filtro volta ao valor antigo (A -> B -> A).
  const versaoDosFiltrosRef = useRef(0);
  useEffect(() => {
    versaoDosFiltrosRef.current += 1;
  }, [termoDeBusca, filterCategory, modoSemCusto, modoEstoqueBaixo]);

  const loadData = useCallback(
    async (pageToFetch: number, silenciosa = false) => {
      if (!catalogoMontado.current) return;
      const geracao = ++geracaoDaRecarga.current;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      const versaoDosFiltros = versaoDosFiltrosRef.current;
      const leituraSuperada = () =>
        !catalogoMontado.current ||
        geracao !== geracaoDaRecarga.current ||
        geracaoAdmin !== lerGeracaoDosCachesDeAdmin() ||
        versaoDosFiltrosRef.current !== versaoDosFiltros;
      cargaEmAndamento.current = Date.now();
      try {
        const filtros = {
          search: termoDeBusca || undefined,
          category: filterCategory === "all" ? undefined : filterCategory,
          ...(modoEstoqueBaixo && { stock: "low", status: "active" }),
          ...(silenciosa && { silent: true }),
        };
        if (modoSemCusto) {
          const achados = await loadProductsSemCusto(filtros);
          if (leituraSuperada()) return;
          setErroSilencioso(silenciosa && !achados);
          if (achados || !silenciosa) setLoadError(!achados);
          if (achados) {
            setSemCusto(achados.products);
            setChaveDoTotalCarregado(chaveDoFiltroAtual);
            ultimaCargaBemSucedida.current = Date.now();
          }
          return;
        }
        const result = await loadProducts(pageToFetch, pageSize, filtros);
        if (leituraSuperada()) return;
        if (result) {
          ultimaCargaBemSucedida.current = Date.now();
          setLoadError(false);
          setErroSilencioso(false);
          setTotalProducts(result.total);
          setChaveDoTotalCarregado(chaveDoFiltroAtual);
          // O total filtrado por estoque não é o do catálogo guardado.
          if (!modoEstoqueBaixo) {
            cachedProductsTotal = result.total;
            cachedProductsTotalFilterKey = chaveDoFiltroAtual;
          }
          if (modoEstoqueBaixo) setEstoqueBaixoPronto(true);

          const maxPage = Math.max(0, Math.ceil(result.total / pageSize) - 1);
          if (pageToFetch > maxPage) {
            setCurrentPage(maxPage);
            // A página pedida já não existe (ex.: o último produto dela foi
            // excluído): busca já a última página válida, em vez de deixar a
            // lista vazia até a busca automática da página nova (320 ms) — e
            // "Nenhum produto cadastrado" piscando nesse intervalo. Sem
            // produto nenhum no filtro (total 0) o vazio é verdade: nada a buscar.
            if (result.total > 0) {
              const ultima = await loadProducts(maxPage, pageSize, filtros);
              if (leituraSuperada()) return;
              if (ultima) {
                setTotalProducts(ultima.total);
                setChaveDoTotalCarregado(chaveDoFiltroAtual);
                if (!modoEstoqueBaixo) {
                  cachedProductsTotal = ultima.total;
                  cachedProductsTotalFilterKey = chaveDoFiltroAtual;
                }
              } else {
                setErroSilencioso(silenciosa);
                if (!silenciosa) setLoadError(true);
              }
            }
          }
        } else {
          // O null da tentativa atual continua sendo falha; o de uma busca
          // superada já foi ignorado pela geração, sem alterar o estado atual.
          setErroSilencioso(silenciosa);
          if (!silenciosa) setLoadError(true);
        }
      } finally {
        if (catalogoMontado.current && geracao === geracaoDaRecarga.current) {
          cargaEmAndamento.current = null;
          setHasLoadedOnce(true);
        }
      }
    },
    [
      loadProducts,
      loadProductsSemCusto,
      modoSemCusto,
      modoEstoqueBaixo,
      pageSize,
      termoDeBusca,
      filterCategory,
      chaveDoFiltroAtual,
      setCurrentPage,
    ],
  );

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      loadData(currentPage);
    }, 320);
    return () => clearTimeout(timer);
  }, [currentPage, termoDeBusca, filterCategory, active, loadData]);

  // A exclusão pode demorar: quando termina, a recarga usa a página e os
  // filtros ATUAIS, não os do clique de confirmar.
  const recarregarAtualRef = useRef<(silenciosa?: boolean) => Promise<void>>(
    async () => {},
  );
  const paginaDaListaRef = useRef(0);
  useEffect(() => {
    recarregarAtualRef.current = (silenciosa) =>
      loadData(currentPage, silenciosa);
    paginaDaListaRef.current = currentPage;
  }, [loadData, currentPage]);

  // A internet voltou com a lista aberta: o selo passa a dizer "Sincronizado",
  // então a lista é buscada de novo (mesma página e filtros). Sem isso ela
  // ficava com os produtos de antes da queda sob um selo verde. A guarda de
  // geração do `loadData` descarta resposta velha.
  const eraOfflineRef = useRef(isOffline);
  useEffect(() => {
    const voltou = eraOfflineRef.current && !isOffline;
    eraOfflineRef.current = isOffline;
    if (voltou && active) void recarregarAtualRef.current();
  }, [isOffline, active]);

  // Renomear ou apagar categoria mexe nos produtos (o banco troca o nome neles).
  // O filtro lembrado no aparelho (`admin_products_filter_category`) guarda o
  // NOME: se ele era a categoria que mudou, acompanha, senão a lista ficaria
  // vazia com um chip que não existe mais.
  // Vale de onde quer que a tela "Gerenciar categorias" tenha sido aberta
  // (daqui ou do formulário do produto, que fica por baixo desta lista).
  useAoMudarCategoria((mudanca) => {
    if (mudanca.tipo === "renomeada") {
      if (mesmaCategoria(filterCategory, mudanca.de)) {
        setFilterCategory(mudanca.para); // o efeito acima recarrega a lista
        return;
      }
    } else if (mudanca.tipo === "apagada") {
      if (mesmaCategoria(filterCategory, mudanca.nome)) {
        setFilterCategory("all");
        return;
      }
    }
    if (active) void loadData(currentPage);
  });

  const limparEstoqueDoSimulador = useCallback((valor: string): string => {
    const texto = valor.trim();
    if (texto === "" || texto.startsWith("-") || texto.startsWith("−")) {
      return "";
    }
    const [parteInteira = ""] = texto.split(/[.,]/);
    return parteInteira.replace(/\D/g, "");
  }, []);

  const simulatorMetrics = useMemo(() => {
    const lerValorNaoNegativo = (texto: string): number | null => {
      const limpo = texto.trim();
      if (limpo === "" || limpo.startsWith("-") || limpo.startsWith("−")) {
        return null;
      }
      const valor = parseValorBR(limpo);
      return valor !== null && valor >= 0 ? valor : null;
    };

    const costValido = lerValorNaoNegativo(simCost);
    const priceValido = lerValorNaoNegativo(simPrice);
    const cost = costValido ?? 0;
    const price = priceValido ?? 0;
    const estoqueTexto = limparEstoqueDoSimulador(simStock);
    const stockBruto =
      estoqueTexto === "" ? 0 : Number.parseInt(estoqueTexto, 10);
    const stock = Number.isFinite(stockBruto) ? stockBruto : 0;

    const unitProfit = Math.round((price - cost) * 100) / 100;
    const temBase =
      priceValido !== null && priceValido > 0 && costValido !== null;
    const margin = temBase
      ? Math.round((unitProfit / price) * 10000) / 100
      : null;
    const roi = temBase && cost > 0 ? (unitProfit / cost) * 100 : null;
    const totalCostBruto = Math.round(cost * stock * 100) / 100;
    const totalRevenueBruto = Math.round(price * stock * 100) / 100;
    const totalCost = Number.isFinite(totalCostBruto) ? totalCostBruto : 0;
    const totalRevenue = Number.isFinite(totalRevenueBruto)
      ? totalRevenueBruto
      : 0;
    const totalProfit = Math.round((totalRevenue - totalCost) * 100) / 100;

    let health: "excellent" | "good" | "low" | "danger" | "indefinida";
    let healthLabel: string;
    if (margin === null) {
      health = "indefinida";
      healthLabel = "Informe preço e custo para avaliar a margem";
    } else if (margin >= 35) {
      health = "excellent";
      healthLabel = "Margem Excelente (Alta Rentabilidade)";
    } else if (margin >= 20) {
      health = "good";
      healthLabel = "Margem Saudável (Média do Mercado)";
    } else if (margin >= 10) {
      health = "low";
      healthLabel = "Margem Apertada (Atenção ao Volume)";
    } else {
      health = "danger";
      healthLabel = "Margem Crítica (Risco de Prejuízo)";
    }

    return {
      unitProfit,
      margin,
      roi,
      totalCost,
      totalRevenue,
      totalProfit,
      health,
      healthLabel,
    };
  }, [simCost, simPrice, simStock, limparEstoqueDoSimulador]);

  const toggleHelp = (key: string) => {
    setExpandedHelp((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // "Nenhum produto" com busca ou categoria escolhida é o filtro que não achou
  // nada — não o catálogo vazio. A tela diz o que está filtrado e oferece sair.
  const temBuscaOuFiltro = !!termoDeBusca || filterCategory !== "all";
  const descricaoDoFiltro = [
    termoDeBusca ? `a busca "${termoDeBusca}"` : null,
    filterCategory !== "all" ? `a categoria "${filterCategory}"` : null,
  ]
    .filter(Boolean)
    .join(" e ");
  const irParaAPrimeiraPagina = () => {
    setCurrentPage(0);
    setPaginaSemCusto(0);
    shouldScrollToTop.current = true;
  };
  const limparBuscaEFiltros = () => {
    setSearchTerm("");
    setFilterCategory("all");
    irParaAPrimeiraPagina();
  };

  const abrirVisaoSemCusto = () => {
    if (!modoSemCusto) {
      // Uma busca da lista normal ainda em andamento não pode gravar o erro
      // dela na visão que está abrindo.
      geracaoDaRecarga.current += 1;
      filtrosAntesDaVisao.current ??= {
        busca: termoDeBusca,
        categoria: filterCategory,
        pagina: currentPage,
      };
      // A visão olha o catálogo inteiro: busca e categoria saem (voltam em
      // "Ver todos").
      setSearchTerm("");
      setFilterCategory("all");
      setModoEstoqueBaixo(false);
      setSemCusto(null);
      setPaginaSemCusto(0);
      setLoadError(false);
      setModoSemCusto(true);
    }
    setPedidoDeRolagem((n) => n + 1);
  };
  // O id é um pedido de abertura, não um filtro permanente da entrada.
  // Consumi-lo preserva a lista ao voltar do formulário pelo histórico.
  const consumirPedidoDeVisao = (visao: string) => {
    const estado = window.history.state;
    if (estado?.view !== "admin-products" || estado.id !== visao) return;
    const proximo = { ...estado, id: undefined };
    window.history.replaceState(proximo, "", window.location.href);
  };
  // Vindo do Relatórios ("Cadastrar custo"): espera a tela ficar ativa.
  const pedeVisaoSemCusto = visaoInicial === VISAO_SEM_CUSTO;
  const abrirVisaoSemCustoRef = useRef(abrirVisaoSemCusto);
  useEffect(() => {
    abrirVisaoSemCustoRef.current = abrirVisaoSemCusto;
  });
  useEffect(() => {
    if (active && pedeVisaoSemCusto) {
      consumirPedidoDeVisao(VISAO_SEM_CUSTO);
      abrirVisaoSemCustoRef.current();
    }
  }, [active, pedeVisaoSemCusto]);
  // Vindo do Início (card "N produtos com estoque baixo"): mesma ideia, com
  // a lista do servidor já filtrada. Começa na página 1 e sem busca/categoria.
  // Produtos fica montada atrás do Início: com a visão JÁ aberta e uma busca,
  // categoria ou página mexida dentro dela, o toque repetido também recomeça —
  // senão a tela mostra menos do que o card anunciou. `filtrosAntesDaVisao`
  // continua guardando os filtros de ANTES da visão ("Ver todos" os devolve).
  const abrirVisaoEstoqueBaixo = () => {
    const mexidaDentroDaVisao =
      modoEstoqueBaixo &&
      (termoDeBusca !== "" || filterCategory !== "all" || currentPage !== 0);
    if (mexidaDentroDaVisao) {
      // Uma leitura com a busca/página de antes ainda em voo não pode gravar
      // a lista errada. O efeito da lista relê UMA vez com os valores novos.
      geracaoDaRecarga.current += 1;
      setSearchTerm("");
      setFilterCategory("all");
      setCurrentPage(0);
      setEstoqueBaixoPronto(false);
      setLoadError(false);
    }
    if (!modoEstoqueBaixo) {
      geracaoDaRecarga.current += 1;
      filtrosAntesDaVisao.current ??= {
        busca: termoDeBusca,
        categoria: filterCategory,
        pagina: currentPage,
      };
      setSearchTerm("");
      setFilterCategory("all");
      setCurrentPage(0);
      setModoSemCusto(false);
      setSemCusto(null);
      setEstoqueBaixoPronto(false);
      setLoadError(false);
      setModoEstoqueBaixo(true);
    }
    setPedidoDeRolagem((n) => n + 1);
  };
  const pedeVisaoEstoqueBaixo = visaoInicial === VISAO_ESTOQUE_BAIXO;
  const abrirVisaoEstoqueBaixoRef = useRef(abrirVisaoEstoqueBaixo);
  useEffect(() => {
    abrirVisaoEstoqueBaixoRef.current = abrirVisaoEstoqueBaixo;
  });
  useEffect(() => {
    if (active && pedeVisaoEstoqueBaixo) {
      consumirPedidoDeVisao(VISAO_ESTOQUE_BAIXO);
      abrirVisaoEstoqueBaixoRef.current();
    }
  }, [active, pedeVisaoEstoqueBaixo]);
  const verTodos = () => {
    const antes = filtrosAntesDaVisao.current;
    filtrosAntesDaVisao.current = null;
    // Uma varredura "Sem custo" ainda em andamento (ou nos 320 ms antes da
    // recarga) chega depois da saída: com a geração nova, é descartada.
    geracaoDaRecarga.current += 1;
    setModoSemCusto(false);
    setModoEstoqueBaixo(false);
    setSemCusto(null);
    setPaginaSemCusto(0);
    setLoadError(false);
    if (antes && !termoDeBusca && filterCategory === "all") {
      // Nada foi mexido dentro da visão: a lista volta como estava.
      setSearchTerm(antes.busca);
      setFilterCategory(antes.categoria);
      setCurrentPage(antes.pagina);
    } else {
      setCurrentPage(0);
    }
  };
  useEffect(() => {
    if (pedidoDeRolagem === 0) return;
    const reduzir = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    faixaDaVisaoRef.current?.scrollIntoView?.({
      behavior: reduzir?.matches ? "auto" : "smooth",
      block: "start",
    });
  }, [pedidoDeRolagem]);

  // Lógica de cálculo financeiro global (SWR / Server-Side)
  const financialStats = useMemo(() => {
    // PAINEL-05: `null` quando a analytics nao respondeu — os cartoes
    // exibem "—" em vez de R$ 0,00 (zero falso afirma que o estoque
    // nao vale nada; o travessao nao afirma nada).
    const invested = stats?.inventory?.totalCost ?? null;
    const potentialValue = stats?.inventory?.totalValue ?? null;
    const totalRevenue = stats?.inventory?.totalRevenue;
    const potentialRevenue =
      typeof totalRevenue === "number" && Number.isFinite(totalRevenue)
        ? totalRevenue
        : null;
    const inventory = stats?.inventory;
    const semCusto = inventory?.revenueWithoutCost;
    const produtosSemCusto = inventory?.productsWithoutCost;
    const produtosComCusto = inventory?.productsWithCost;
    // O resumo antigo não comprova nem a cobertura do custo nem os preços
    // efetivos das variações. Só apurar lucro após receber o detalhamento novo.
    const coberturaConferida =
      typeof invested === "number" &&
      Number.isFinite(invested) &&
      invested >= 0 &&
      typeof potentialValue === "number" &&
      Number.isFinite(potentialValue) &&
      potentialValue >= 0 &&
      potentialRevenue !== null &&
      typeof semCusto === "number" &&
      Number.isFinite(semCusto) &&
      semCusto >= 0 &&
      typeof produtosSemCusto === "number" &&
      Number.isInteger(produtosSemCusto) &&
      produtosSemCusto >= 0 &&
      typeof produtosComCusto === "number" &&
      Number.isInteger(produtosComCusto) &&
      produtosComCusto >= 0 &&
      Math.abs(potentialRevenue - potentialValue - semCusto) < 0.01;
    const parcial = coberturaConferida && produtosSemCusto > 0;
    const semNenhumCusto = parcial && produtosComCusto === 0;
    // Nenhum produto com estoque (catálogo vazio, ou tudo esgotado/pausado): não
    // há custo a cadastrar nem valor a medir. O zero do servidor é "nada para
    // somar", não medição; vira "—", como o resumo que não chegou.
    const semEstoque =
      coberturaConferida && produtosSemCusto === 0 && produtosComCusto === 0;
    const potentialProfit =
      coberturaConferida && !semNenhumCusto && !semEstoque
        ? potentialValue - invested
        : null;
    const avgRoi =
      invested !== null && invested > 0 && potentialProfit !== null
        ? (potentialProfit / invested) * 100
        : null;

    return {
      invested: semEstoque ? null : invested,
      potential: potentialProfit,
      potentialRevenue: semEstoque ? null : potentialRevenue,
      receitaComCusto:
        coberturaConferida && !semEstoque ? potentialValue : null,
      receitaSemCusto: coberturaConferida ? semCusto : null,
      produtosSemCusto: coberturaConferida ? produtosSemCusto : null,
      coberturaConferida,
      parcial,
      semNenhumCusto,
      semEstoque,
      avgRoi,
      totalCount: totalProducts,
    };
  }, [stats, totalProducts]);

  // O resumo não chegou E a busca falhou: sem isto a nota ficava em "Conferindo
  // custos…" para sempre. Com o resumo já conferido, um aviso de atualização que
  // falhou não vale erro (os números na tela são verdadeiros).
  const resumoFalhou = !!erroDoResumo && !financialStats.coberturaConferida;

  const [despesasDigitadas, setDespesasDigitadas] = useState("");
  // Simulação explícita desta tela, vinculada ao resumo usado na confirmação.
  // Uma resposta nova do servidor exige reconfirmar as despesas; não ratear DRE histórica.
  const [despesasDoEstoque, setDespesasDoEstoque] = useState<{
    base: typeof stats;
    centavos: number;
  } | null>(null);
  const despesasEmReais = parseValorBR(despesasDigitadas);
  const despesasEmCentavos =
    despesasEmReais !== null ? Math.round(despesasEmReais * 100) : null;
  const brutoEmCentavos =
    financialStats.potential !== null
      ? Math.round(financialStats.potential * 100)
      : null;
  const despesasValidas =
    despesasEmCentavos !== null &&
    despesasEmCentavos >= 0 &&
    Number.isSafeInteger(despesasEmCentavos);
  const podeEstimarLiquido =
    despesasValidas &&
    brutoEmCentavos !== null &&
    Number.isSafeInteger(brutoEmCentavos) &&
    Number.isSafeInteger(brutoEmCentavos - (despesasEmCentavos ?? 0));
  const liquidoEstimado =
    despesasDoEstoque !== null &&
    despesasDoEstoque.base === stats &&
    brutoEmCentavos !== null &&
    Number.isSafeInteger(brutoEmCentavos - despesasDoEstoque.centavos)
      ? (brutoEmCentavos - despesasDoEstoque.centavos) / 100
      : null;

  const categories = useMemo(() => {
    return ["all", ...dbCategories.map((c) => c.name)];
  }, [dbCategories]);

  const totalDoCatalogoIndisponivel =
    loadError ||
    (!hasLoadedOnce && totalProducts === 0) ||
    (modoSemCusto && semCusto === null) ||
    (modoEstoqueBaixo && !estoqueBaixoPronto) ||
    chaveDoTotalCarregado !== chaveDoFiltroAtual;

  const kpiCards = useMemo<readonly MetricaDoPainel[]>(
    () => [
      {
        id: "capital-alocado",
        label: "Custo conhecido em estoque de produtos ativos",
        value:
          financialStats.invested !== null
            ? `R$ ${financialStats.invested.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
            : "—",
        icon: Wallet,
        accent: "text-sky-300",
        subValue: "Quanto custaram os produtos ativos com custo cadastrado",
      },
      {
        id: "lucro-potencial",
        label: "Lucro bruto potencial",
        parcial: financialStats.parcial,
        value:
          financialStats.potential !== null
            ? lucroEmReais(financialStats.potential)
            : "—",
        icon: TrendingUp,
        accent: classeDoTexto("neutro"),
        tom: tomDoValor(financialStats.potential),
        subValue: financialStats.parcial
          ? "Parcial · só produtos com custo cadastrado, antes das despesas"
          : "Receita com custo cadastrado menos custo · antes das despesas",
      },
      {
        id: "faturamento-potencial",
        label: "Venda prevista (com custo)",
        value:
          financialStats.receitaComCusto !== null
            ? `R$ ${financialStats.receitaComCusto.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            : "—",
        icon: DollarSign,
        accent: "text-amber-300",
        subValue: "Mesmos produtos do custo e do lucro bruto",
      },
      {
        id: "lucro-liquido-potencial",
        // O rótulo é o que o lojista vê na tela (o subtítulo é só de leitor de
        // tela): com despesas aplicadas ele diz "estimado", e "(parcial)" vem
        // do mesmo caminho do lucro bruto.
        label:
          liquidoEstimado !== null
            ? "Lucro líquido estimado"
            : "Lucro líquido potencial",
        parcial: liquidoEstimado !== null && financialStats.parcial,
        value:
          liquidoEstimado !== null
            ? lucroEmReais(liquidoEstimado)
            : "Não calculado",
        icon: Calculator,
        accent: "text-sky-300",
        // Sem as despesas o líquido não existe: o cartão diz o que falta e abre
        // a folha onde o lojista as informa (antes só o (i) do cabeçalho levava lá).
        ...(liquidoEstimado === null &&
        !financialStats.semEstoque &&
        !financialStats.semNenhumCusto
          ? {
              dica: "Informar despesas",
              aoToque: () =>
                setExpandedHelp((prev) => ({
                  ...prev,
                  "financial-values": true,
                })),
            }
          : {}),
        subValue:
          liquidoEstimado !== null
            ? `Estimado${financialStats.parcial ? " · Parcial" : ""} · despesas informadas nesta tela`
            : financialStats.semEstoque
              ? "Cadastre um produto com estoque"
              : financialStats.semNenhumCusto
                ? "Cadastre o custo dos produtos"
                : "Toque em Entender valores e informe as despesas previstas",
      },
      {
        id: "roi-portfolio",
        label: "Lucro sobre o custo",
        value:
          financialStats.avgRoi !== null
            ? percentualComUmaCasa(financialStats.avgRoi)
            : "—",
        icon: BarChart3,
        accent: "text-violet-300",
        subValue: "Média do estoque com custo",
      },
      {
        id: "produtos-cadastrados",
        label: "Produtos no Catálogo",
        value: totalDoCatalogoIndisponivel
          ? "—"
          : `${totalDaLista} ${totalDaLista === 1 ? "item" : "itens"}`,
        icon: ShoppingBag,
        accent: "text-indigo-300",
        // PAINEL-09: o número é o total FILTRADO (total_count da RPC com
        // busca), não o catálogo geral — o subtítulo mentia. Vale também para
        // o filtro de categoria, não só para a busca.
        subValue: modoSemCusto
          ? "Só sem custo"
          : modoEstoqueBaixo
            ? "Só estoque baixo"
            : termoDeBusca
              ? "Resultados da busca"
              : filterCategory !== "all"
                ? "Só desta categoria"
                : "Catálogo Geral",
      },
    ],
    [
      financialStats,
      liquidoEstimado,
      totalDaLista,
      totalDoCatalogoIndisponivel,
      modoSemCusto,
      modoEstoqueBaixo,
      termoDeBusca,
      filterCategory,
    ],
  );

  // Achado 7 da auditoria de 20/08/2026
  // (docs/auditoria/2026-08-20-painel-pedidos-produtos.md): excluir ou
  // duplicar produto muda o catálogo, e `deleteProduct`/`addProduct`
  // chamam `clearAnalyticsCache()` — mas isso só zera o cache de MÓDULO em
  // `useAnalytics.ts`, não avisa esta instância já montada do hook. Sem
  // rebuscar aqui, "Capital Alocado", "Lucro Potencial" e "ROI do
  // Portfólio" seguem precificando o produto que já saiu, até o lojista
  // trocar de aba ou recarregar. A correção anterior tentava consertar
  // isso na RAIZ (fazendo `clearAnalyticsCache()` zerar `stats` de toda
  // instância montada), e foi bloqueada na revisão: zerar `stats` também
  // atinge o Dashboard e a tela de Pedidos, que não rebuscam sozinhos do
  // nulo — o Dashboard passava a mostrar KPI zerado como se fosse real, e
  // o aviso de dinheiro em pedido cancelado sumia da tela de Pedidos.
  // Segue o padrão já usado em `AdminOrdersView.tsx:292-294`: rebuscar na
  // tela que tem o defeito, não zerar o estado para todo mundo.
  const refreshFinancialStats = useCallback(async () => {
    try {
      await fetchExecutiveSummary(true);
    } catch {
      // A rebusca é best-effort: o produto já foi excluído/duplicado com
      // sucesso, e não pode derrubar essa operação. Os KPIs ficam com o
      // snapshot antigo até a próxima revalidação natural.
    }
  }, [fetchExecutiveSummary]);

  // Voltar ao app não muda a aba ativa. Revalida o retrato sem trocar página,
  // filtros ou rolagem; eventos repetidos e pedidos lentos não empilham buscas.
  useEffect(() => {
    if (!active || isOffline) return;
    const aoVoltar = () => {
      if (document.visibilityState !== "visible") return;
      const agora = Date.now();
      // Uma conexão morta pode nunca responder: a carga velha não prende
      // todos os retornos seguintes. A geração continua descartando a resposta velha.
      if (
        cargaEmAndamento.current !== null &&
        agora - cargaEmAndamento.current <= 60_000
      )
        return;
      const intervalo = modoSemCusto ? 300_000 : 30_000;
      if (
        agora -
          Math.max(ultimaCargaBemSucedida.current, ultimaRetomada.current) <
        intervalo
      )
        return;
      ultimaRetomada.current = agora;
      void recarregarAtualRef.current(true);
      void refreshFinancialStats();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("pageshow", aoVoltar);
    };
  }, [active, isOffline, modoSemCusto, refreshFinancialStats]);

  const handleToggleStatus = useCallback(
    async (id: string, active: boolean) => {
      if (isOffline) {
        toast.error("Ação não permitida offline", {
          description:
            "Reconecte-se à internet para alterar o status do produto.",
        });
        haptic.error();
        return;
      }
      haptic.light();
      // Achado novo da revisão do Achado 7: ativar/desativar pelo card
      // também muda o que a RPC do resumo executivo conta — ela filtra por
      // `ativo = true` (supabase/migrations/20260822000100_...sql:187-192)
      // — sem rebuscar aqui, "Capital Alocado" continua contando um
      // produto que acabou de sair (ou entrar) do filtro do servidor, com
      // os cartões visíveis na mesma dobra. `toggleProductStatus` pode
      // resolver falsy (trava de clique repetido, sem permissão ou offline)
      // ou relançar o erro após reverter o estado otimista e avisar no
      // toast — em ambos os casos nada mudou no servidor, então não rebusca.
      try {
        const sucesso = await toggleProductStatus(id, active);
        if (!sucesso) return;
      } catch {
        // O hook já mostrou o toast (`avisarFalhaDoProduto`) e reverteu o
        // estado otimista; engolir evita rejeição não tratada sem duplicar
        // o aviso.
        return;
      }
      refreshFinancialStats();
      // Na visão "Sem custo" a lista é esta tela que guarda: sem recarregar,
      // o produto pausado continuaria nela.
      // Idem em "Estoque baixo": o produto pausado sai do filtro dos ativos.
      if (modoSemCusto || modoEstoqueBaixo) recarregarAtualRef.current();
    },
    [
      toggleProductStatus,
      isOffline,
      refreshFinancialStats,
      modoSemCusto,
      modoEstoqueBaixo,
    ],
  );

  const handleDelete = useCallback(
    (id: string) => {
      if (isOffline) {
        toast.error("Ação não permitida offline", {
          description: "Reconecte-se à internet para excluir produtos.",
        });
        haptic.error();
        return;
      }
      haptic.medium();
      setProductToDelete(id);
    },
    [isOffline],
  );

  const confirmDelete = useCallback(async () => {
    if (!productToDelete) return;
    const idConfirmado = productToDelete;
    if (isOffline) {
      toast.error("Você está offline", {
        description: "Não é possível confirmar a exclusão sem conexão.",
      });
      haptic.error();
      setProductToDelete(null);
      return;
    }
    // Da confirmação até a recarga da lista terminar a lista está "atualizando":
    // o hook tira o produto da tela antes de o servidor responder, e a lista
    // vazia nesse intervalo não é "Nenhum produto cadastrado".
    setAtualizacoesPendentes((n) => n + 1);
    let atualizacaoEncerrada = false;
    const terminouAtualizacao = () => {
      if (atualizacaoEncerrada) return; // uma vez só por exclusão
      atualizacaoEncerrada = true;
      setAtualizacoesPendentes((n) => Math.max(0, n - 1));
    };
    try {
      // `deleteProduct` nunca lança — captura tudo internamente e devolve
      // `true`/`false`, já mostrando o toast (sucesso OU erro) dela mesma.
      // Achado 16 da auditoria de 20/08/2026: esta view chegou a duplicar o
      // aviso de SUCESSO aqui (`toast.success("Produto Removido", {...})`
      // incondicional), e o admin via dois avisos empilhados para uma
      // exclusão só. O caminho de FALHA já seguia a regra certa — só o
      // hook avisa, com `toast.error`, e o `else` abaixo fica calado —
      // porque é o hook quem sabe o resultado no instante em que ele
      // acontece, o mesmo padrão de TODA outra mutação do hook (criar,
      // atualizar, alternar status, variantes). A correção do sucesso é a
      // mesma regra: o aviso mora só lá, esta view não repete.
      const sucesso = await deleteProduct(productToDelete);
      if (sucesso) {
        haptic.success();
        // A recarga atualiza o total e corrige a página se ela saiu do limite.
        // Sem `await`: o `finally` abaixo (que fecha o diálogo) não pode esperar
        // a rede; o "atualizando" termina quando a recarga termina.
        void recarregarAtualRef.current().finally(terminouAtualizacao);
        // Achado da revisão do Achado 7: `AlertDialogAction` do Radix é
        // `Dialog.Close` e fecha o diálogo síncrono no clique, antes de
        // qualquer `await` — mas o `finally` abaixo (`setProductToDelete`)
        // só roda depois de todos os `await`s daqui. Se o lojista excluir A
        // e, enquanto a rebusca de A ainda corre, abrir o diálogo de B,
        // esse `finally` tardio fecha o diálogo de B sozinho. SEM `await`
        // aqui não alonga essa janela — `refreshFinancialStats` é `async`
        // com `try/catch` interno, nunca rejeita, então não sobra promessa
        // sem tratamento.
        refreshFinancialStats();
      } else {
        haptic.error();
        terminouAtualizacao();
      }
    } catch {
      terminouAtualizacao();
      haptic.error();
      toast.error("Erro na Exclusão", {
        description: "Não foi possível remover o produto.",
      });
    } finally {
      // Só fecha a pergunta se ainda for a DESTE produto: a exclusão demora, e
      // nesse intervalo a lojista pode ter aberto a pergunta de OUTRO produto —
      // zerar sem olhar fechava essa pergunta sozinha.
      setProductToDelete((atual) => (atual === idConfirmado ? null : atual));
    }
  }, [deleteProduct, productToDelete, isOffline, refreshFinancialStats]);

  const handleDuplicate = useCallback(
    (product: Product, gatilho: HTMLButtonElement | null) => {
      if (isOffline) {
        toast.error("Ação não permitida offline", {
          description: "Reconecte-se à internet para duplicar produtos.",
        });
        haptic.error();
        return;
      }
      // A regra de um grupo só (`um-grupo-de-variacao.ts`) vale também aqui:
      // duplicar copiava as variações sem passar por ela. Perder um grupo na
      // cópia perderia dado, então não se cria nada até a lojista juntar os
      // grupos no produto original.
      if (temGrupoDemais(variantesParaTrava(product))) {
        toast.error("Não dá para duplicar este produto", {
          description:
            "Este produto tem dois grupos de variação separados. Cadastre as combinações no produto original antes de duplicar.",
        });
        haptic.error();
        return;
      }
      haptic.medium();
      // A lista é paginada/filtrada: contar cópias visíveis pode repetir o
      // nome e o SKU em outra página, após recarregar ou em outra aba.
      const codigo = gerarUuidV4().toUpperCase();
      gatilhoDaCopia.current = gatilho;
      // Nome e código da cópia cabem no teto do formulário e não crescem a
      // cada duplicação (ver `copia-do-produto.ts`).
      setPlanoDeCopia({
        id: product.id,
        versao: product.updatedAt,
        codigo,
        ...nomeECodigoDaCopia({
          nome: product.name,
          sku: product.sku,
          codigo,
        }),
      });
    },
    [isOffline],
  );

  const confirmDuplicate = useCallback(async () => {
    if (!planoDeCopia || duplicandoRef.current) return;
    const { id, codigo } = planoDeCopia;
    if (isOffline) {
      toast.error("Você está offline", {
        description: "Não é possível confirmar a duplicação sem conexão.",
      });
      haptic.error();
      setPlanoDeCopia(null);
      return;
    }
    duplicandoRef.current = true;
    setDuplicando(true);
    // Em que passo a cópia estava quando algo falhou: só muda o que dizer quando
    // a rede não responde (ver o `catch`).
    let passo: "copiando-fotos" | "gravando-a-copia" = "copiando-fotos";
    // As cópias de foto desta duplicação (origem -> cópia). Fora do `try`: se
    // a duplicação falha ainda copiando, o `catch` apaga as que já existem.
    const copiasPorUrl = new Map<string, Promise<string>>();
    try {
      const productToDuplicate = await fetchProduct(id);
      if (!productToDuplicate) {
        toast.error("Este produto foi excluído em outro aparelho");
        haptic.error();
        return;
      }
      if (temGrupoDemais(variantesParaTrava(productToDuplicate))) {
        toast.error("Não dá para duplicar este produto", {
          description:
            "Este produto tem dois grupos de variação separados. Cadastre as combinações no produto original antes de duplicar.",
        });
        haptic.error();
        return;
      }
      const { nome, sku } = nomeECodigoDaCopia({
        nome: productToDuplicate.name,
        sku: productToDuplicate.sku,
        codigo,
      });
      const origemMudou =
        productToDuplicate.updatedAt !== planoDeCopia.versao ||
        nome !== planoDeCopia.nome ||
        sku !== planoDeCopia.sku;

      // Laudo 0109 (A2): a cópia nasce com arquivos PRÓPRIOS no storage —
      // do produto e de cada variação. Reusar as URLs do original fazia a
      // exclusão futura de uma das partes levar o arquivo da outra para
      // backup/ e as fotos do sobrevivente sumirem. Falha de cópia lança e
      // cai no catch de baixo: melhor não duplicar do que duplicar
      // compartilhando arquivo de novo.
      //
      // Cada URL DISTINTA é copiada uma única vez: a foto da variação é
      // escolhida entre as do produto e guardada como o MESMO endereço.
      // Copiar as duas em chamadas separadas gerava dois caminhos para o
      // mesmo arquivo, a URL da variação deixava de bater com a foto do
      // produto e a galeria da loja a repetia no fim.
      const copiarUma = (url: string): Promise<string> => {
        let copia = copiasPorUrl.get(url);
        if (!copia) {
          copia = copiarImagemParaDuplicacao(url);
          copiasPorUrl.set(url, copia);
        }
        return copia;
      };
      const imagens = await Promise.all(
        // Sem o marcador "Sem Imagem": produto sem foto duplica sem foto.
        soFotosReais(productToDuplicate.images).map((img: string) =>
          copiarUma(img),
        ),
      );
      const variantes = await Promise.all(
        (productToDuplicate.variants || []).map(async (v: any) => ({
          name: v.name,
          value: v.value,
          // Achado AdminProductsView-546 (Missão 05): o sufixo era FIXO
          // ('-COPY'), e product_variants.sku é UNIQUE global — duplicar a
          // MESMA origem uma segunda vez repetia o SKU da primeira cópia, o
          // insert das variantes caía em 23505 e o segundo clone nascia sem
          // grade nenhuma. Sem SKU, a lojista preenche o que quiser depois
          // e não há literal para colidir, duplicar quantas vezes for.
          sku: undefined,
          // A cópia nasce sem estoque (decisão de produto, 27/11/2026): as
          // peças são do original; a lojista põe as quantidades antes de ativar.
          stockIncrement: 0,
          priceOverride: v.priceOverride,
          active: v.active,
          imageUrl: v.imageUrl ? await copiarUma(v.imageUrl) : v.imageUrl,
        })),
      );
      const duplicateData = {
        name: nome,
        description: productToDuplicate.description,
        price: productToDuplicate.price,
        // `?? null`, não `|| 0`: a cópia herda o estado real do custo — sem
        // custo nasce sem custo (null), brinde de custo zero nasce com 0.
        costPrice: productToDuplicate.costPrice ?? null,
        originalPrice: productToDuplicate.originalPrice,
        stock: 0,
        // Sem aviso próprio no original (`null`): a cópia fica com o padrão da coluna.
        estoqueMinimo: productToDuplicate.estoqueMinimo ?? undefined,
        category: productToDuplicate.category,
        images: imagens,
        isActive: false,
        sold: 0,
        isBestseller: productToDuplicate.isBestseller,
        freeShipping: productToDuplicate.freeShipping,
        metaTitle: productToDuplicate.metaTitle,
        metaDescription: productToDuplicate.metaDescription,
        tags: productToDuplicate.tags || [],
        sku,
        weightKg: productToDuplicate.weightKg,
        widthCm: productToDuplicate.widthCm,
        heightCm: productToDuplicate.heightCm,
        lengthCm: productToDuplicate.lengthCm,
        // A grade da cópia ainda não tem id nem produto: nasce no insert.
        variants: variantes as Product["variants"],
      };

      // O aviso de sucesso é desta tela ("Cópia criada…"): o hook cala o dele.
      passo = "gravando-a-copia";
      const copia = await addProduct(duplicateData, { avisarSucesso: false });
      // A cópia existe (mesmo a que ficou sem grade): recarrega a lista, como a
      // exclusão, para ela entrar na ordem e no total em vez de aparecer solta
      // na página atual. Usa a página e os filtros de AGORA. Numa página
      // adiante a cópia (a mais recente) nasce na página 1 e sumiria de vista:
      // volta à página 1, como o cadastro novo; a busca da página nova
      // (320 ms) recarrega sozinha.
      if (copia) {
        if (paginaDaListaRef.current > 0) {
          shouldScrollToTop.current = true;
          setCurrentPage(0);
        } else {
          recarregarAtualRef.current();
        }
      }
      if (copia?.variantesNaoSalvas) {
        // A cópia já existe e `addProduct` já avisou (com o motivo) que a grade
        // não foi salva: anunciar sucesso a esconderia, e um segundo aviso aqui
        // empilharia dois erros para a mesma falha.
        haptic.error();
      } else if (!copia) {
        // O hook devolveu vazio (ex.: "Permissão negada"): ele já avisou o
        // motivo e nenhuma cópia existe, então anunciar sucesso mentiria.
        haptic.error();
      } else {
        haptic.success();
        toast.success(
          origemMudou
            ? "Cópia criada com os dados atualizados, desativada e sem estoque."
            : "Cópia criada, desativada e sem estoque.",
        );
      }
      // Mesmo motivo de `confirmDelete`: sem `await` para não alongar a
      // janela entre o clique e o `finally` que fecha o diálogo.
      refreshFinancialStats();
    } catch (err) {
      console.error("Error duplicating product:", err);
      haptic.error();
      // Falhou copiando as fotos: nenhum produto foi criado, e as cópias já
      // feitas (ou que terminam depois) ficariam no armazenamento sem dono.
      // Falhou ao GRAVAR: o produto pode existir e usá-las; nada sai.
      if (passo === "copiando-fotos" && copiasPorUrl.size > 0) {
        void apagarCopiasDaDuplicacaoQueFalhou(copiasPorUrl);
      }
      if (ehConsultaSemResposta(err)) {
        // A rede não respondeu. Copiando as fotos (etapa ANTES de gravar) nenhum
        // produto foi criado: a frase diz isso e que repetir é seguro. Gravando a
        // cópia não se sabe se existe, e o hook já mostrou o aviso dele (conferir a lista):
        // repetir aqui empilharia dois. Copiando as fotos o hook não avisa nada.
        if (passo === "copiando-fotos") {
          toast.error(MENSAGEM_PRODUTO_DUPLICAR_SEM_RESPOSTA, {
            duration: 15_000,
          });
        }
      } else {
        toast.error("Erro na Duplicação", {
          description: "Não foi possível duplicar o produto.",
        });
      }
    } finally {
      duplicandoRef.current = false;
      setDuplicando(false);
      setPlanoDeCopia(null);
    }
  }, [
    addProduct,
    copiarImagemParaDuplicacao,
    fetchProduct,
    planoDeCopia,
    isOffline,
    refreshFinancialStats,
    setCurrentPage,
  ]);

  const produtoParaExcluir =
    productToDelete !== null
      ? lista.find((p) => p.id === productToDelete)
      : undefined;

  return (
    <div
      ref={viewRef}
      className="produtos-tela pb-admin h-auto text-white"
      data-categorias={
        active !== false && gerenciandoCategorias ? "abertas" : undefined
      }
      data-guia={
        active !== false && expandedHelp["global-guide"] ? "aberto" : undefined
      }
    >
      <header className="admin-topo-cabecalho produtos-cabecalho flex h-[76px] items-center justify-between gap-3 px-5">
        <div className="min-w-0">
          <AdminPageHeader
            titulo={NOMES_DO_PAINEL["admin-products"]}
            propsDoTitulo={foco.propsDoTitulo}
          />
          <div className="mt-1 flex items-center gap-2 text-xs text-zinc-400">
            {loadError || erroSilencioso ? (
              <AlertTriangle
                aria-hidden="true"
                className="size-3.5 text-red-300"
              />
            ) : (
              <PontoDeOperacao sincronizando={effectiveLoading} />
            )}
            <span
              className={cn(
                "min-w-0 truncate",
                (isOffline || loadError || erroSilencioso) && "text-red-300",
              )}
            >
              {isOffline
                ? "Sem conexão com o servidor"
                : loadError || erroSilencioso
                  ? "Não sincronizou"
                  : effectiveLoading
                    ? "Recarregando..."
                    : modoSemCusto
                      ? `Sincronizado · ${totalDaLista} sem custo`
                      : modoEstoqueBaixo
                        ? `Sincronizado · ${totalProducts} com estoque baixo`
                        : `Sincronizado · ${totalProducts} ${termoDeBusca ? "na busca" : filterCategory !== "all" ? "nesta categoria" : "no catálogo"}`}
            </span>
          </div>
        </div>
        <div className="produtos-cabecalho-acoes flex shrink-0 items-center gap-2">
          <AcaoDaBarra ativa={active !== false} aria-label="Ações dos produtos">
            {/* Na prateleira móvel o botão offline tem texto curto, incluído
                no nome acessível. Fornecedores continua acessível offline. */}
            <button
              type="button"
              onClick={() => handleLocalNavigate("admin-fornecedores")}
              className="produto-secundario min-w-0 flex-1"
            >
              <Factory
                aria-hidden="true"
                className="size-5 shrink-0 max-[340px]:hidden"
              />
              <span className="min-w-0">Fornecedores</span>
            </button>
            <button
              type="button"
              disabled={isOffline}
              aria-label={
                isOffline ? "Novo produto indisponível sem internet" : undefined
              }
              title={
                isOffline ? "Novo produto indisponível sem internet" : undefined
              }
              onClick={() => handleLocalNavigate("admin-product-form")}
              className="produto-principal admin-barra-principal min-w-0 flex-1"
            >
              <Plus
                aria-hidden="true"
                className="size-5 shrink-0 max-[340px]:hidden"
              />
              <span className="min-w-0">
                {isOffline ? "Sem internet" : "Novo produto"}
              </span>
            </button>
          </AcaoDaBarra>
          <BaixarPlanilhaProdutos
            permitido={podeExportarProdutos}
            nomeLoja={nomeDaLoja}
            idDaContaViva={idDaContaViva}
          />
          <div className="produtos-cupons">
            <AtalhosDaAba aba="produtos" onNavigate={handleLocalNavigate} />
          </div>
          <button
            type="button"
            aria-label="Guia e simulador"
            onClick={() => toggleHelp("global-guide")}
            className="flex size-11 min-h-11 min-w-11 shrink-0 items-center justify-center rounded-2xl border border-solid border-admin-border bg-admin-raised text-xs text-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            <HelpCircle aria-hidden="true" className="size-5" />
          </button>
        </div>
      </header>
      <div
        data-lugar-da-barra=""
        className="admin-prateleira admin-prateleira-solta"
      />

      <div className="admin-topo-conteudo px-5">
        <div className="admin-topo-resumo">
          <LocalErrorBoundary>
            <MetricasDoPainel
              titulo="Métricas de Produtos"
              indicesDoRodape={[4, 5]}
              onEntender={() => toggleHelp("financial-values")}
              notaAcionavel={financialStats.parcial || resumoFalhou}
              nota={
                <span
                  role={
                    isOffline ||
                    !financialStats.coberturaConferida ||
                    financialStats.parcial
                      ? "status"
                      : undefined
                  }
                >
                  {isOffline && (
                    <>
                      {/* Com o selo-botão a faixa tem 28 px e não quebra linha:
                        o aviso de conexão já está no cabeçalho, aqui só o
                        leitor de tela o lê. */}
                      <span className={financialStats.parcial ? "sr-only" : ""}>
                        Sem conexão ·{" "}
                      </span>
                      <span className="sr-only">
                        ações indisponíveis até a internet voltar ·{" "}
                      </span>
                    </>
                  )}
                  {!financialStats.coberturaConferida ? (
                    resumoFalhou ? (
                      <>
                        <span className="text-red-300">
                          Custos não conferidos ·{" "}
                        </span>
                        <button
                          type="button"
                          disabled={isOffline}
                          onClick={() => void fetchExecutiveSummary(true)}
                          className="relative inline-flex cursor-pointer rounded-full align-middle font-semibold text-red-300 underline underline-offset-2 after:absolute after:inset-x-0 after:inset-y-[-11px] after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Tentar de novo
                        </button>
                      </>
                    ) : (
                      "Conferindo custos…"
                    )
                  ) : financialStats.parcial ? (
                    <button
                      type="button"
                      disabled={isOffline}
                      aria-label={
                        financialStats.produtosSemCusto === 1
                          ? "1 produto sem custo, ver"
                          : `Ver os ${financialStats.produtosSemCusto} produtos sem custo`
                      }
                      onClick={abrirVisaoSemCusto}
                      className="relative inline-flex max-w-full cursor-pointer rounded-full align-middle after:absolute after:inset-x-0 after:inset-y-[-11px] after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <SeloDeStatus
                        tom="atencao"
                        className="max-w-full py-0 align-middle text-[11px] leading-5 text-amber-400"
                      >
                        {financialStats.produtosSemCusto}{" "}
                        {financialStats.produtosSemCusto === 1
                          ? "produto sem custo"
                          : "produtos sem custo"}{" "}
                        · lucro parcial
                      </SeloDeStatus>
                    </button>
                  ) : financialStats.semEstoque ? (
                    "Nenhum produto ativo com estoque ainda."
                  ) : (
                    <span className="text-emerald-300">
                      Todos os produtos ativos em estoque têm custo cadastrado.
                    </span>
                  )}
                </span>
              }
              legendasDoResumo={[
                "Custo conhecido",
                financialStats.parcial
                  ? "Lucro bruto (parcial)"
                  : "Lucro bruto",
                "Venda (com custo)",
                "Lucro líquido",
                "Lucro sobre o custo",
                "Catálogo",
              ]}
              cards={kpiCards}
              loading={loading && !stats}
            />
          </LocalErrorBoundary>
          <FolhaDoPainel
            aberta={!!expandedHelp["financial-values"]}
            onFechar={() => toggleHelp("financial-values")}
            titulo="Calcular líquido do estoque"
          >
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!podeEstimarLiquido || despesasEmCentavos === null) return;
                setDespesasDoEstoque({
                  base: stats,
                  centavos: despesasEmCentavos,
                });
              }}
            >
              <label
                htmlFor="despesas-previstas-estoque"
                className="block text-sm font-semibold text-white"
              >
                Despesas previstas (R$)
              </label>
              <p id="ajuda-despesas-estoque" className="text-xs text-zinc-300">
                Total para vender os produtos com custo deste resumo: taxas,
                frete, impostos e demais despesas. Digite 0 se não houver.
              </p>
              <input
                id="despesas-previstas-estoque"
                name="despesas-previstas-estoque"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={despesasDigitadas}
                onChange={(event) => setDespesasDigitadas(event.target.value)}
                aria-describedby="ajuda-despesas-estoque"
                className="min-h-11 w-full rounded-xl border border-white/10 bg-zinc-900 px-3 text-base text-white"
                placeholder="Ex.: 100,00"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={!podeEstimarLiquido}
                  className="produto-principal disabled:opacity-50"
                >
                  Aplicar estimativa
                </button>
                <button
                  type="button"
                  className="produto-secundario"
                  onClick={() => {
                    setDespesasDoEstoque(null);
                    setDespesasDigitadas("");
                  }}
                >
                  Limpar estimativa
                </button>
              </div>
              <p role="status" className="text-sm text-white">
                {liquidoEstimado !== null
                  ? `Líquido estimado${financialStats.parcial ? " (parcial)" : ""}: ${lucroEmReais(liquidoEstimado)}`
                  : financialStats.semEstoque
                    ? "Cadastre um produto com estoque para calcular o líquido."
                    : financialStats.semNenhumCusto
                      ? "Cadastre o custo dos produtos para calcular o líquido."
                      : !financialStats.coberturaConferida
                        ? "Aguarde os custos para calcular o líquido."
                        : "Informe as despesas e aplique a estimativa."}
              </p>
              <p className="text-xs text-zinc-400">
                Simulação nesta tela. Não altera o Financeiro; confirme
                novamente se o resumo for atualizado.
              </p>
            </form>
            <p role="group" aria-label="Receita bruta potencial">
              Venda de todo o estoque:{" "}
              <strong className="text-white">
                {financialStats.potentialRevenue !== null
                  ? `R$ ${financialStats.potentialRevenue.toLocaleString(
                      "pt-BR",
                      {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      },
                    )}`
                  : "—"}
              </strong>
            </p>
            <div className="space-y-3 text-sm leading-relaxed text-zinc-300">
              <p>
                Estimativa de venda do estoque atual, não dinheiro já recebido.
              </p>
              {!financialStats.coberturaConferida ? (
                <p role="status">
                  Aguardando a separação dos produtos com e sem custo para
                  conferir o lucro bruto.
                </p>
              ) : financialStats.semEstoque ? (
                <p>Nenhum produto com estoque para calcular.</p>
              ) : (
                <>
                  {financialStats.parcial ? (
                    <p className="text-amber-200">
                      {financialStats.produtosSemCusto}{" "}
                      {financialStats.produtosSemCusto === 1
                        ? "produto em estoque está sem custo"
                        : "produtos em estoque estão sem custo"}
                      : R${" "}
                      {financialStats.receitaSemCusto?.toLocaleString("pt-BR", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      em vendas previstas entram na receita, mas ficam fora do
                      custo e do lucro. Cadastre o custo para completar a
                      estimativa.
                    </p>
                  ) : (
                    <p>
                      Todos os produtos ativos em estoque têm custo cadastrado.
                    </p>
                  )}
                  {financialStats.semNenhumCusto ? (
                    <p>
                      Nenhum custo cadastrado para o estoque: ainda não é
                      possível apurar o lucro bruto.
                    </p>
                  ) : (
                    <p>
                      Receita dos produtos com custo: R${" "}
                      {financialStats.receitaComCusto?.toLocaleString("pt-BR", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      − custo: R${" "}
                      {financialStats.invested?.toLocaleString("pt-BR", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{" "}
                      = lucro bruto{financialStats.parcial ? " parcial" : ""}:{" "}
                      {financialStats.potential !== null
                        ? lucroEmReais(financialStats.potential)
                        : "—"}
                      .
                    </p>
                  )}
                </>
              )}
              <p>
                Lucro líquido é o que sobra depois do custo, descontos, taxas,
                frete, impostos e outras despesas. Sem esses valores, não
                calculamos uma estimativa líquida.
              </p>
            </div>
          </FolhaDoPainel>
        </div>

        <BarraDeBusca
          id="search-assets"
          name="search-assets"
          rotulo="Buscar produtos"
          placeholder="Buscar produto, código…"
          value={searchTerm}
          onChange={(val) => {
            setSearchTerm(val);
            irParaAPrimeiraPagina();
          }}
          onTyping={setIsTyping}
          carregando={loading || isTyping}
          modo={viewMode}
          onMudarModo={setViewMode}
          produtos
          grupo="Categorias dos produtos"
          tituloFiltro="Categoria"
          filtrosAtivos={Number(filterCategory !== "all")}
          opcoes={categories.map((cat) => ({
            valor: cat,
            rotulo: cat === "all" ? "Todas as categorias" : cat,
            selecionada: filterCategory === cat,
            onClick: () => {
              setFilterCategory(cat);
              irParaAPrimeiraPagina();
            },
          }))}
          onLimpar={temBuscaOuFiltro ? limparBuscaEFiltros : undefined}
          onGerenciarCategorias={() => setGerenciandoCategorias(true)}
          onFecharCategorias={
            gerenciandoCategorias ? pedirFechamentoDasCategorias : undefined
          }
        />
        {gerenciandoCategorias && (
          <Suspense fallback={null}>
            <GerenciarCategorias
              aberta
              voltarGerenciadoPeloPai
              solicitarFechamentoRef={solicitarFechamentoDasCategoriasRef}
              onTemAlgoParaPerder={setCategoriasComPendencia}
              onFechar={() => setGerenciandoCategorias(false)}
            />
          </Suspense>
        )}

        <div className="admin-topo-lista">
          {/* Grid view of Products as Assets */}
          {(modoSemCusto || modoEstoqueBaixo) && (
            <div
              ref={faixaDaVisaoRef}
              {...(modoSemCusto
                ? { "data-visao-sem-custo": "" }
                : { "data-visao-estoque-baixo": "" })}
              className="mb-3 flex scroll-mt-4 flex-wrap items-center justify-between gap-2 rounded-2xl border border-admin-border bg-admin-surface p-3"
            >
              <p
                role="status"
                className="min-w-0 flex-1 text-sm font-semibold text-zinc-50"
              >
                {modoEstoqueBaixo
                  ? loadError
                    ? "Não deu para buscar os produtos com estoque baixo"
                    : estoqueBaixoPronto
                      ? `Mostrando só produtos com estoque baixo · ${totalProducts}`
                      : "Procurando os produtos com estoque baixo…"
                  : semCusto !== null
                    ? `Mostrando só produtos sem custo · ${semCusto.length}`
                    : loadError
                      ? "Não deu para buscar os produtos sem custo"
                      : "Procurando os produtos sem custo…"}
              </p>
              <button
                type="button"
                onClick={verTodos}
                className="produto-secundario min-h-11 shrink-0 px-4"
              >
                Ver todos
              </button>
            </div>
          )}
          <LocalErrorBoundary>
            {!effectiveLoading && lista?.length === 0 ? null : (
              <div className="relative" aria-busy={effectiveLoading}>
                {(effectiveLoading || showVisualLoading) && (
                  <div className="admin-sync-progress-bar" />
                )}
                {viewMode === "detailed" ? (
                  <div
                    key="detailed-grid"
                    data-produtos-detalhados=""
                    className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3"
                  >
                    {effectiveLoading && lista.length === 0
                      ? Array.from({ length: 8 }).map((_, i) => (
                          <div
                            key={i}
                            aria-hidden="true"
                            className={cn(
                              "produto-esqueleto flex animate-pulse flex-col gap-3 rounded-2xl border border-admin-border bg-admin-surface p-4",
                              ALTURA_DO_ESQUELETO_DETALHADO,
                            )}
                          >
                            <Skeleton className="h-12 w-full bg-white/5" />
                            <Skeleton className="h-6 w-3/4 bg-white/5" />
                            <Skeleton className="h-10 w-full bg-white/5" />
                          </div>
                        ))
                      : lista?.map((product) => (
                          <AdminProductCard
                            key={product.id}
                            product={product}
                            viewMode="detailed"
                            onNavigate={handleLocalNavigate}
                            onToggleStatus={handleToggleStatus}
                            toqueCedo={toqueCedoNaLista}
                            onDuplicate={handleDuplicate}
                            onDelete={handleDelete}
                            isOffline={isOffline}
                            onPrefetch={handlePrefetchProductForm}
                            pecasSemTamanho={pecasSemTamanho.get(product.id)}
                          />
                        ))}
                  </div>
                ) : (
                  <div
                    key="compact-grid"
                    className="produtos-grade grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] items-stretch gap-4 sm:grid-cols-3"
                  >
                    {effectiveLoading && lista.length === 0
                      ? Array.from({ length: 12 }).map((_, i) => (
                          <div
                            key={i}
                            aria-hidden="true"
                            className="produto-esqueleto flex min-h-[260px] animate-pulse flex-col gap-3 overflow-hidden rounded-2xl border border-admin-border bg-admin-surface"
                          >
                            <Skeleton className="h-[60px] w-full bg-white/5" />
                            <div className="space-y-3 p-3">
                              <Skeleton className="h-3 w-1/2 bg-white/5" />
                              <Skeleton className="h-8 w-full bg-white/5" />
                              <Skeleton className="h-6 w-3/4 bg-white/5" />
                              <Skeleton className="h-11 w-full bg-white/5" />
                            </div>
                          </div>
                        ))
                      : lista?.map((product) => (
                          <AdminProductCard
                            key={product.id}
                            product={product}
                            viewMode="compact"
                            onNavigate={handleLocalNavigate}
                            onToggleStatus={handleToggleStatus}
                            toqueCedo={toqueCedoNaLista}
                            onDuplicate={handleDuplicate}
                            onDelete={handleDelete}
                            isOffline={isOffline}
                            onPrefetch={handlePrefetchProductForm}
                            pecasSemTamanho={pecasSemTamanho.get(product.id)}
                          />
                        ))}
                  </div>
                )}
              </div>
            )}
          </LocalErrorBoundary>

          <div className="relative">
            {/* Missão 06 (C2): paginação única do painel */}
            <PaginacaoAdmin
              aparencia="produtos"
              className="produtos-paginacao"
              pagina={paginaAtual}
              totalPaginas={totalPages}
              totalItens={totalDaLista}
              itensPorPagina={pageSize}
              aoMudar={(nova) => {
                if (modoSemCusto) setPaginaSemCusto(nova);
                else setCurrentPage(nova);
                shouldScrollToTop.current = true;
              }}
            />
            {totalDaLista > 0 && totalPages <= 1 && (
              <div className="lg:hidden">
                <div className="flex items-center justify-center gap-4 text-xs">
                  <button type="button" disabled className="produto-secundario">
                    Anterior
                  </button>
                  <span className="font-semibold">1 de 1</span>
                  <button type="button" disabled className="produto-secundario">
                    Próximo
                  </button>
                </div>
                <p className="mt-3 text-center text-[11px] text-zinc-400">
                  Todos os resultados estão nesta página.
                </p>
              </div>
            )}
          </div>

          {/* Empty State — só depois que o servidor REALMENTE respondeu "nenhum" */}
          {/* Visão "Sem custo" vazia: ou o último produto sem custo ganhou
            custo (boa notícia), ou nenhum combina com a busca. */}
          {!effectiveLoading &&
            !loadError &&
            modoSemCusto &&
            lista.length === 0 && (
              <div className="flex flex-col items-center justify-center rounded-3xl border border-admin-border bg-admin-surface px-5 py-7 text-center">
                <h3 className="text-lg font-bold text-zinc-50">
                  {temBuscaOuFiltro
                    ? "Nenhum produto sem custo encontrado"
                    : "Nenhum produto sem custo"}
                </h3>
                <p className="mt-3 text-sm text-zinc-400">
                  {temBuscaOuFiltro
                    ? `Nenhum produto sem custo combina com ${descricaoDoFiltro}.`
                    : "Todos os produtos ativos em estoque têm custo cadastrado."}
                </p>
                {temBuscaOuFiltro && (
                  <button
                    type="button"
                    onClick={limparBuscaEFiltros}
                    className="produto-secundario mt-4 w-full"
                  >
                    Limpar busca e filtros
                  </button>
                )}
              </div>
            )}
          {!effectiveLoading &&
            !loadError &&
            !modoSemCusto &&
            lista?.length === 0 && (
              <div className="flex flex-col items-center justify-center rounded-3xl border border-admin-border bg-admin-surface px-5 py-7 text-center">
                <div className="relative z-10 mb-3 rounded-full border border-admin-border bg-admin-surface p-4 shadow-xl">
                  {temBuscaOuFiltro ? (
                    <Search
                      aria-hidden="true"
                      className="size-6 text-indigo-300"
                    />
                  ) : (
                    <ShoppingBag
                      aria-hidden="true"
                      className="size-6 text-indigo-300"
                    />
                  )}
                </div>
                <h3 className="text-lg font-bold text-zinc-50">
                  {temBuscaOuFiltro
                    ? "Nenhum produto encontrado"
                    : modoEstoqueBaixo
                      ? "Nenhum produto com estoque baixo"
                      : "Nenhum produto cadastrado"}
                </h3>
                {/* Com busca ou filtro, "nenhum" é do filtro, não do catálogo:
                diz o que está filtrado e dá a saída. */}
                {!temBuscaOuFiltro && (
                  <p className="mt-3 text-sm text-zinc-400">
                    {modoEstoqueBaixo
                      ? "Todos os produtos ativos estão com estoque acima do mínimo."
                      : "Cadastre seu primeiro produto pelo botão Novo produto."}
                  </p>
                )}
                {temBuscaOuFiltro && (
                  <>
                    <p className="mt-3 text-sm text-zinc-400">
                      Nada combina com {descricaoDoFiltro}. Seus produtos
                      continuam cadastrados.
                    </p>
                    <button
                      type="button"
                      onClick={limparBuscaEFiltros}
                      className="produto-secundario mt-4 w-full"
                    >
                      Limpar busca e filtros
                    </button>
                  </>
                )}
              </div>
            )}

          {/* Erro ao carregar — estado distinto do vazio real e do
            carregamento: achado 11 avisava que trocar a mentira "vazio" por
            um esqueleto eterno na falha seria trocar uma mentira por outra. */}
          {!effectiveLoading && (loadError || erroSilencioso) && (
            <div
              role="alert"
              className={cn(
                "rounded-3xl border border-admin-border bg-admin-surface text-center",
                avisoSilencioso ? "p-3" : "p-6",
              )}
            >
              {!avisoSilencioso && (
                <>
                  <AlertTriangle
                    aria-hidden="true"
                    className="mx-auto mb-4 size-11 rounded-2xl bg-red-300/10 p-2 text-red-300"
                  />
                  <h3 className="text-lg font-bold">
                    Erro ao Carregar Produtos
                  </h3>
                </>
              )}
              <p className="my-4 text-sm text-zinc-400">
                {avisoSilencioso
                  ? "Não foi possível atualizar; mostrando os dados anteriores."
                  : lista.length > 0
                    ? "A lista na tela é de antes do que você pediu. Confira a internet e tente de novo."
                    : "A lista não chegou. Confira a internet e tente de novo."}
              </p>
              <button
                type="button"
                onClick={() => loadData(currentPage, avisoSilencioso)}
                disabled={loading}
                className="produto-secundario w-full"
              >
                <RefreshCw aria-hidden="true" className="size-4" />{" "}
                {avisoSilencioso ? "Tentar de novo" : "Tentar Novamente"}
              </button>
            </div>
          )}
        </div>

        {/* Modal de Ajuda Global */}
        <FolhaDoPainel
          aberta={!!expandedHelp["global-guide"]}
          onFechar={() => toggleHelp("global-guide")}
          titulo="Guia Completo de Métricas e Ajuda"
          icone={BookOpen}
          rodape={
            <button
              type="button"
              onClick={() => toggleHelp("global-guide")}
              className="produto-secundario w-full"
            >
              Fechar
            </button>
          }
        >
          <p className="text-sm text-zinc-400">
            Entenda os números antes de decidir.
          </p>
          {/* Tabs Control */}
          <div className="produtos-abas mb-6 flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => setHelpTab("concepts")}
              aria-pressed={helpTab === "concepts"}
              className={cn(
                "flex-1 flex min-h-11 items-center justify-center gap-2 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all duration-200",
                helpTab === "concepts"
                  ? "border border-solid border-foreground bg-admin-hover text-foreground"
                  : "border border-admin-border bg-admin-raised text-zinc-300 hover:text-white",
              )}
            >
              <BookOpen className="size-3.5" />
              Dicionário
            </button>
            <button
              type="button"
              onClick={() => setHelpTab("simulator")}
              aria-pressed={helpTab === "simulator"}
              className={cn(
                "flex-1 flex min-h-11 items-center justify-center gap-2 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all duration-200",
                helpTab === "simulator"
                  ? "border border-solid border-foreground bg-admin-hover text-foreground"
                  : "border border-admin-border bg-admin-raised text-zinc-300 hover:text-white",
              )}
            >
              <Calculator className="size-3.5" />
              Simulador
            </button>
          </div>

          <div className="produtos-guia space-y-6">
            {helpTab === "concepts" ? (
              <>
                <h4 className="sr-only">Indicadores Financeiros Globais</h4>
                <div className="space-y-3">
                  {[
                    {
                      titulo: "Custo conhecido em estoque de produtos ativos",
                      icone: Wallet,
                      cor: "text-sky-300",
                      descricao:
                        "Quanto você pagou pelas unidades em estoque dos produtos ativos. A conta só considera produtos ativos com custo cadastrado.",
                      formula: "Custo Unitário × Estoque",
                    },
                    {
                      titulo: "Lucro bruto potencial",
                      icone: TrendingUp,
                      cor: "text-emerald-300",
                      descricao:
                        "Receita prevista dos produtos com custo, usando o preço de cada variação, menos o que esse estoque custou. A conta só considera produtos com custo cadastrado. Se faltar custo, o lucro é parcial. Não é lucro líquido.",
                      formula: "(Preço − Custo) × Estoque",
                    },
                    {
                      titulo: "Venda prevista (com custo)",
                      icone: DollarSign,
                      cor: "text-amber-300",
                      descricao:
                        "Quanto entraria em vendas dos produtos ativos com custo cadastrado, pelo preço de cada variação, antes de descontar custo, descontos ou despesas. A soma de todo o estoque ativo (inclusive sem custo) aparece na folha ao tocar em Entender valores, como Venda de todo o estoque.",
                      formula: "Preço de venda × unidades em estoque com custo",
                    },
                    {
                      titulo: "Lucro líquido potencial",
                      icone: Calculator,
                      cor: "text-sky-300",
                      descricao:
                        "O que sobraria depois do custo dos produtos e das despesas previstas (taxas, frete, impostos, descontos e outras). Começa como Não calculado até você tocar em Informar despesas (ou em Entender valores) para informar as despesas e calcular o Lucro líquido estimado.",
                      formula: "Receita − custo − descontos − despesas",
                    },
                    {
                      titulo: "Lucro sobre o custo",
                      icone: BarChart3,
                      cor: "text-violet-300",
                      descricao:
                        "Quanto você lucra para cada R$ 100 que pagou. No catálogo, usa o estoque com custo. Custo zero aparece como —.",
                      formula: "((Preço − Custo) ÷ Custo) × 100",
                      exemplo:
                        "Custo R$ 10 / Venda R$ 15 ➜ Lucro sobre o custo = 50,0%",
                    },
                    {
                      titulo: "Margem de Lucro",
                      icone: Percent,
                      cor: "text-teal-300",
                      descricao:
                        "A parte do preço de venda que corresponde ao lucro bruto.",
                      formula: "((Preço − Custo) ÷ Preço) × 100",
                      exemplo: "Custo R$ 10 / Venda R$ 15 ➜ Margem = 33,3%",
                    },
                    {
                      titulo: "Lucro bruto do estoque",
                      icone: ArrowUpRight,
                      cor: "text-indigo-300",
                      descricao:
                        "Lucro bruto possível ao vender o estoque, descontando o custo cadastrado. Sem custo cadastrado aparece como —. Antes de taxas e despesas.",
                      formula: "(Preço − Custo) × Estoque",
                    },
                    {
                      titulo: "Produtos no Catálogo",
                      icone: ShoppingBag,
                      cor: "text-indigo-300",
                      descricao:
                        "O total muda com o recorte: Catálogo Geral, Resultados da busca, Só desta categoria, Só estoque baixo ou Só sem custo.",
                      formula: "Total de produtos do recorte consultado",
                    },
                    {
                      titulo: "Estoque e custo",
                      icone: AlertTriangle,
                      cor: classeDoTexto("atencao"),
                      descricao: `Crítico: estoque ≤ mínimo (padrão ${LIMIAR_PADRAO_DE_ESTOQUE}). Custo Suspeito: até R$ 0,10. Sem Custo Cadastrado: métricas —. Produtos com variações mostram o estoque total da grade.`,
                      formula: "Estoque ≤ mínimo ➜ Indicador Crítico",
                    },
                  ].map(
                    ({
                      titulo,
                      icone: Icone,
                      cor,
                      descricao,
                      formula,
                      exemplo,
                    }) => (
                      <div
                        key={titulo}
                        className="rounded-2xl border border-admin-border bg-admin-surface p-4"
                      >
                        <div className="flex items-start gap-3">
                          <Icone
                            aria-hidden="true"
                            className={cn(
                              "size-7 shrink-0 rounded-lg bg-white/5 p-1",
                              cor,
                            )}
                          />
                          <div className="min-w-0 space-y-2">
                            <p className="text-sm font-bold text-white">
                              {titulo}
                            </p>
                            <p className="text-sm leading-relaxed text-zinc-400">
                              {descricao}
                            </p>
                            <div className="flex flex-wrap justify-between gap-2 text-[11px] text-zinc-400">
                              <span>Fórmula:</span>
                              <span className="break-words">{formula}</span>
                            </div>
                            {exemplo && (
                              <div className="flex flex-wrap justify-between gap-2 text-[11px] text-zinc-400">
                                <span>Exemplo:</span>
                                <span>{exemplo}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ),
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setHelpTab("simulator")}
                  className="produto-secundario w-full"
                >
                  <Calculator
                    aria-hidden="true"
                    className="size-4 text-violet-300"
                  />{" "}
                  Abrir simulador de margem
                </button>
              </>
            ) : (
              /* Simulador de Lucratividade */
              <div className="space-y-5">
                <div className="space-y-4 rounded-3xl border border-admin-border bg-zinc-900/20 p-4">
                  <h4 className="border-l-2 border-violet-300/50 pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400">
                    Parâmetros do Produto
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor="sim-cost"
                        className="mb-1 block text-[11px] font-black uppercase tracking-wider text-zinc-400"
                      >
                        Custo Unitário (R$)
                      </label>
                      <div className="relative">
                        <DollarSign className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          id="sim-cost"
                          name="cost"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          value={simCost}
                          onChange={(e) => setSimCost(e.target.value)}
                          className="min-h-11 w-full rounded-xl border border-admin-border bg-admin-surface py-2 pl-8 pr-3 font-mono text-xs text-white transition-all focus:border-sky-300 focus:outline-none"
                          placeholder="0,00"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="sim-price"
                        className="mb-1 block text-[11px] font-black uppercase tracking-wider text-zinc-400"
                      >
                        Preço de Venda (R$)
                      </label>
                      <div className="relative">
                        <DollarSign className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          id="sim-price"
                          name="price"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          value={simPrice}
                          onChange={(e) => setSimPrice(e.target.value)}
                          className="min-h-11 w-full rounded-xl border border-admin-border bg-admin-surface py-2 pl-8 pr-3 font-mono text-xs text-white transition-all focus:border-sky-300 focus:outline-none"
                          placeholder="0,00"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="sim-stock"
                        className="mb-1 block text-[11px] font-black uppercase tracking-wider text-zinc-400"
                      >
                        Unidades em Estoque
                      </label>
                      <div className="relative">
                        <Package className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          id="sim-stock"
                          name="stock"
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          value={simStock}
                          onChange={(e) =>
                            setSimStock(
                              limparEstoqueDoSimulador(e.target.value),
                            )
                          }
                          className="min-h-11 w-full rounded-xl border border-admin-border bg-admin-surface py-2 pl-8 pr-3 font-mono text-xs text-white transition-all focus:border-sky-300 focus:outline-none"
                          placeholder="0"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSimCost("10.00");
                      setSimPrice("15.00");
                      setSimStock("20");
                    }}
                    className="flex min-h-11 items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-zinc-400 transition-colors hover:text-white"
                  >
                    <RefreshCw className="size-3" />
                    Resetar Simulador
                  </button>
                </div>

                {/* Resultados do Painel Simulador */}
                <div className="space-y-3">
                  <h4 className="border-l-2 border-violet-300/50 pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400">
                    Análise de Performance
                  </h4>

                  <div className="rounded-2xl border border-admin-border bg-admin-surface p-4 text-xs text-zinc-400">
                    <p className="mb-3 text-sm font-bold text-white">
                      Como interpretar a margem
                    </p>
                    <p className="flex justify-between gap-2">
                      <span className="text-emerald-300">Excelente</span>
                      <span>≥ 35%</span>
                    </p>
                    <p className="mt-2 flex justify-between gap-2">
                      <span className="text-teal-300">Saudável</span>
                      <span>20% a &lt; 35%</span>
                    </p>
                    <p className="mt-2 flex justify-between gap-2">
                      <span className={classeDoTexto("atencao")}>Apertada</span>
                      <span>10% a &lt; 20%</span>
                    </p>
                    <p className="mt-2 flex justify-between gap-2">
                      <span className="text-red-300">Crítica</span>
                      <span>&lt; 10%</span>
                    </p>
                    <p className="mt-4">Antes de taxas e outras despesas.</p>
                  </div>

                  {/* Recomendação de Margem */}
                  <div className="relative flex items-start gap-3 overflow-hidden rounded-2xl border border-admin-border p-3.5">
                    <div className="shrink-0 rounded-xl border border-admin-border bg-white/5 p-1.5">
                      <Sparkles className="size-4 animate-pulse" />
                    </div>
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider">
                        <EstadoComPonto
                          tom={
                            simulatorMetrics.health === "indefinida"
                              ? "neutro"
                              : simulatorMetrics.health === "danger"
                                ? "negativo"
                                : simulatorMetrics.health === "low"
                                  ? "atencao"
                                  : "positivo"
                          }
                          texto={simulatorMetrics.healthLabel}
                        />
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium leading-normal text-zinc-400">
                        {simulatorMetrics.health === "excellent" &&
                          "Margem bruta alta. Ainda é preciso descontar taxas e outras despesas para conhecer o lucro líquido."}
                        {simulatorMetrics.health === "good" &&
                          "A margem bruta é positiva. Confira as despesas da venda antes de concluir quanto sobra."}
                        {simulatorMetrics.health === "low" &&
                          "Rentabilidade reduzida. Monitore custos extras de frete ou transações para evitar margens negativas."}
                        {simulatorMetrics.health === "danger" &&
                          "Atenção: margem bruta baixa ou negativa, antes das despesas. Revise o custo e o preço de venda."}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    {[
                      {
                        rotulo: "Margem de Lucro",
                        cor: classeDoTexto(
                          simulatorMetrics.margin === null
                            ? "neutro"
                            : tomDoValor(simulatorMetrics.margin),
                        ),
                        valor:
                          simulatorMetrics.margin === null
                            ? "—"
                            : percentualComUmaCasa(simulatorMetrics.margin),
                      },
                      {
                        rotulo: "Lucro sobre o custo (por unidade)",
                        cor: classeDoTexto(
                          simulatorMetrics.roi === null
                            ? "neutro"
                            : tomDoValor(simulatorMetrics.roi),
                        ),
                        valor:
                          simulatorMetrics.roi === null
                            ? "—"
                            : percentualComUmaCasa(simulatorMetrics.roi),
                      },
                      {
                        rotulo: "Lucro bruto por unidade",
                        cor: classeDoTexto(
                          tomDoValor(simulatorMetrics.unitProfit),
                        ),
                        valor: lucroEmReais(simulatorMetrics.unitProfit),
                      },
                      {
                        rotulo: "Capital de Lote (Custo)",
                        cor: "text-white",
                        valor: `R$ ${simulatorMetrics.totalCost.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                      },
                    ].map(({ rotulo, valor, cor }) => (
                      <div
                        key={rotulo}
                        className="flex min-h-20 min-w-0 flex-col justify-between gap-2 rounded-2xl border border-admin-border bg-admin-surface bg-gradient-to-b from-white/[0.06] to-transparent p-4"
                      >
                        <p className="text-xs font-semibold leading-tight text-zinc-300">
                          {rotulo}
                        </p>
                        <p
                          className={cn(
                            "text-[17px] font-black tabular-nums leading-tight sm:text-[22px]",
                            cor,
                          )}
                        >
                          <span className="whitespace-nowrap">{valor}</span>
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="relative flex min-h-20 flex-wrap items-center justify-between gap-3 rounded-2xl border border-admin-border bg-admin-surface p-4">
                    <div className="relative z-10">
                      <p className="text-[11px] font-bold text-zinc-300">
                        Lucro bruto do lote simulado
                      </p>
                      <p
                        className={cn(
                          "mt-0.5 font-mono text-xl font-black",
                          classeDoTexto(
                            tomDoValor(simulatorMetrics.totalProfit),
                          ),
                        )}
                      >
                        {lucroEmReais(simulatorMetrics.totalProfit)}
                      </p>
                      <p className="text-[11px] font-medium text-zinc-400">
                        Faturamento Potencial: R${" "}
                        {simulatorMetrics.totalRevenue.toLocaleString("pt-BR", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </p>
                    </div>
                    <div className="relative z-10 shrink-0 rounded-xl bg-violet-300/10 p-2 text-violet-300">
                      <TrendingUp className="size-4" />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </FolhaDoPainel>

        {/* Diálogo de Confirmação de Exclusão */}
        <AlertDialog
          open={productToDelete !== null}
          onOpenChange={(open) => !open && setProductToDelete(null)}
        >
          <AlertDialogContent
            {...foco.dialogo}
            className="produtos-confirmacao max-w-md rounded-3xl border border-admin-border bg-admin-raised"
          >
            <AlertDialogHeader className="min-w-0">
              <AlertDialogTitle className="text-xl font-bold text-white">
                <Trash2
                  aria-hidden="true"
                  className="mx-auto mb-4 size-12 rounded-2xl bg-red-300/10 p-3 text-red-300"
                />
                Confirmar Exclusão
              </AlertDialogTitle>
              <AlertDialogDescription className="text-xs text-zinc-400 [overflow-wrap:anywhere]">
                “{produtoParaExcluir?.name ?? "Este produto"}” sai do catálogo e
                não dá para desfazer. Os códigos deste produto (código interno e
                código de barras das variações) ficam presos a ele e não poderão
                ser usados em outro cadastro. Se você só quer tirar da vitrine
                por um tempo, use Pausar: dá para voltar quando quiser. Banners
                que apontam para este produto ficam com o link quebrado. Revise
                os banners após excluir.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="mt-4 !flex-col gap-2">
              <AlertDialogCancel className="produto-secundario w-full">
                Cancelar
              </AlertDialogCancel>
              {produtoParaExcluir?.isActive && (
                <button
                  type="button"
                  onClick={(e) => {
                    if (toqueCedoNaExclusao(e)) return;
                    setProductToDelete(null);
                    void handleToggleStatus(
                      produtoParaExcluir.id,
                      produtoParaExcluir.isActive,
                    );
                  }}
                  className="produto-secundario w-full"
                >
                  <Pause aria-hidden="true" className="mr-2 size-4" /> Pausar em
                  vez de excluir
                </button>
              )}
              <AlertDialogAction
                onClick={() => {
                  foco.marcarExclusao();
                  confirmDelete();
                }}
                aria-label="Excluir Produto: confirmar exclusão"
                className="produto-perigo w-full"
              >
                <Trash2 aria-hidden="true" className="mr-2 size-4" /> Excluir
                Produto
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Diálogo de Confirmação de Duplicação */}
        <AlertDialog
          open={planoDeCopia !== null}
          onOpenChange={(open) =>
            !open && !duplicandoRef.current && setPlanoDeCopia(null)
          }
        >
          <AlertDialogContent
            onCloseAutoFocus={(evento) => {
              evento.preventDefault();
              const gatilho = gatilhoDaCopia.current;
              gatilhoDaCopia.current = null;
              if (
                document.activeElement?.closest(
                  '[role="alertdialog"][data-state="open"]',
                )
              )
                return;
              if (gatilho?.isConnected && !gatilho.disabled) {
                gatilho.focus({ preventScroll: true });
              } else {
                foco.propsDoTitulo.ref.current?.focus({ preventScroll: true });
              }
            }}
            className="produtos-confirmacao max-w-md rounded-3xl border border-admin-border bg-admin-raised"
          >
            <AlertDialogHeader className="min-w-0">
              <AlertDialogTitle className="text-xl font-bold text-white">
                <Copy
                  aria-hidden="true"
                  className="mx-auto mb-4 size-12 rounded-2xl bg-violet-300/10 p-3 text-violet-300"
                />
                Confirmar Duplicação
              </AlertDialogTitle>
              <AlertDialogDescription className="text-xs text-zinc-400 [overflow-wrap:anywhere]">
                Vamos criar “{planoDeCopia?.nome}”, desativada. Você revisa e
                ativa quando quiser.
                {planoDeCopia ? (
                  <span className="mt-2 block">
                    A cópia nasce sem estoque: coloque as quantidades antes de
                    ativar.
                  </span>
                ) : null}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="mt-4 gap-2">
              <AlertDialogCancel
                disabled={duplicando}
                className="produto-secundario w-full"
              >
                Cancelar
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={(evento) => {
                  // Sem isto o diálogo fecharia no toque e a lojista não veria
                  // o "Duplicando…": ele fecha quando a cópia termina.
                  evento.preventDefault();
                  void confirmDuplicate();
                }}
                disabled={duplicando}
                aria-label={
                  duplicando
                    ? "Duplicando…"
                    : "Duplicar Produto: confirmar duplicação"
                }
                className="produto-principal w-full"
              >
                <Copy aria-hidden="true" className="mr-2 size-4" />{" "}
                {duplicando ? "Duplicando…" : "Duplicar Produto"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
});

/**
 * A etiqueta de status do cartão de produto — mesma decisão nos dois modos
 * de visualização (compact e detailed). Achado 9 da auditoria de 20/08/2026
 * (docs/auditoria/2026-08-20-painel-pedidos-produtos.md): a etiqueta olhava
 * só `isActive` e um produto ATIVO com estoque zero (6 no banco, medido em
 * 20/08/2026) aparecia como "Em Operação" — a mesma tela que, no simulador
 * de celular ao lado (PhoneSimulator.tsx), já escrevia "Esgotado" para o
 * mesmo produto. "Esgotado" é a palavra que o resto do sistema usa
 * (ProductCard.tsx, PremiumOffers.tsx, PhoneSimulator.tsx) — reaproveitada
 * aqui em vez de inventar um sinônimo. Precedência: inativo vence tudo
 * ("Oculto da loja", mesmo com estoque), depois esgotado, depois em operação.
 * Inativo NÃO se escreve "Offline": é a palavra desta tela para "sem
 * internet", e produto desativado é o que a cliente não vê na vitrine.
 */
function statusDoProdutoNoPainel(product: {
  isActive: boolean;
  stock: number;
}): "Oculto da loja" | "Esgotado" | "Em Operação" {
  if (!product.isActive) return "Oculto da loja";
  if (product.stock <= 0) return "Esgotado";
  return "Em Operação";
}

interface AdminProductCardProps {
  readonly product: any;
  readonly viewMode: "detailed" | "compact";
  readonly onNavigate: (view: View, id?: string) => void;
  readonly onToggleStatus: (
    id: string,
    active: boolean,
  ) => Promise<void> | void;
  readonly onDuplicate: (
    product: any,
    gatilho: HTMLButtonElement | null,
  ) => void;
  readonly onDelete: (id: string) => void;
  readonly isOffline?: boolean;
  readonly onPrefetch?: () => void;
  /** Peças que voltaram sem tamanho e esperam a lojista (20261642000000). */
  readonly pecasSemTamanho?: number;
  /** `useCarenciaDeToque` da lista: o liga/desliga ignora o 2º toque. */
  readonly toqueCedo?: ReturnType<typeof useCarenciaDeToque>;
}

// Espera (ms) antes de cada nova tentativa AUTOMÁTICA da foto do catálogo;
// o tamanho da lista é o teto -- depois dela só a rede voltando tenta de novo.
const ESPERAS_DA_FOTO_DO_CATALOGO_MS: readonly number[] = [1500, 3000];

/** A mesma foto, ações e nomes acessíveis nos dois modos do catálogo. */
function FotoDoCatalogo({ product }: { readonly product: any }) {
  const foto = soFotosReais(product.images)[0];
  // Rede oscilando: a falha não é definitiva na primeira vez (antes, um solavanco
  // de 2 s deixava "Foto indisponível" até recarregar a tela, e a lojista podia
  // achar que perdeu a foto). `tentativa` serve de `key` do <img> (pedido novo)
  // e de marca na URL (`_r=N`, para não reaproveitar uma falha guardada).
  const [fotoVista, setFotoVista] = useState(foto);
  const [tentativa, setTentativa] = useState(0);
  const [desistiu, setDesistiu] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Foto nova: as falhas da antiga não valem para ela.
  if (foto !== fotoVista) {
    setFotoVista(foto);
    setTentativa(0);
    setDesistiu(false);
  }
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    },
    [foto],
  );
  // Desistiu e a internet voltou: mais um pedido (não é laço: precisa de um
  // novo evento de rede para repetir).
  useEffect(() => {
    if (!desistiu) return;
    const aoVoltarARede = () => {
      setDesistiu(false);
      setTentativa((t) => t + 1);
    };
    window.addEventListener("online", aoVoltarARede);
    return () => window.removeEventListener("online", aoVoltarARede);
  }, [desistiu]);

  // A foto fica dentro do gatilho do menu: o aviso de erro não pode criar outro botão.
  if (!foto || desistiu) {
    return (
      <span
        data-tema-fixo=""
        className="flex size-full flex-col items-center justify-center gap-1 bg-zinc-100 p-2 text-center text-[11px] text-zinc-600"
      >
        <Camera aria-hidden="true" className="size-5 shrink-0 text-slate-600" />
        <span>{foto ? "Foto indisponível" : "Sem foto"}</span>
      </span>
    );
  }
  // Miniatura: o catálogo não precisa da original inteira (que em produto
  // antigo chega a vários MB e falha mais fácil na rede ruim).
  const pequena = imagemRedimensionada(foto, { width: 320, quality: 70 });
  return (
    <img
      key={tentativa}
      src={comMarcaDeTentativa(pequena, tentativa)}
      alt={product.name}
      loading="lazy"
      decoding="async"
      onError={(e) => {
        // Primeira queda: a foto pequena falhou, tenta a original.
        if (
          pequena !== foto &&
          usarImagemOriginal(
            e.currentTarget,
            comMarcaDeTentativa(foto, tentativa),
          )
        )
          return;
        const espera = ESPERAS_DA_FOTO_DO_CATALOGO_MS.at(tentativa);
        if (espera === undefined) {
          setDesistiu(true);
          return;
        }
        if (timerRef.current) return;
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          setTentativa((t) => t + 1);
        }, espera);
      }}
      className={cn(
        "size-full object-contain",
        !product.isActive && "opacity-40 grayscale",
      )}
    />
  );
}

/** Variação sem nome (cadastro corrompido) não conta como grupo, nem derruba a lista. */
function variantesParaTrava(product: any) {
  return ((product.variants ?? []) as Array<{ id: string; name?: string }>).map(
    (v) => ({ id: v.id, name: v.name ?? "" }),
  );
}

/**
 * Produto antigo com dois grupos de variação separados (Cor e Tamanho): o
 * pedido leva as duas escolhas, mas o estoque só desce da primeira. O painel já
 * não deixa criar assim; esta marca mostra os que sobraram. O conserto é
 * cadastrar as combinações ("Azul P"); a dica vai por inteiro na linha de baixo
 * (cartão detalhado) ou só no `title` (grade, onde falta espaço).
 */
function EtiquetaDoisGrupos({
  product,
  comDica,
}: {
  readonly product: any;
  readonly comDica?: boolean;
}) {
  const variantes = variantesParaTrava(product);
  if (!temGrupoDemais(variantes)) return null;
  const dica = `${gruposDeVariacao(variantes).join(" e ")} são grupos separados. Cadastre as combinações, como Azul P, para o estoque descer certo.`;
  return (
    <span
      data-dois-grupos=""
      title={dica}
      className={cn("mt-1 block text-[11px]", classeDoTexto("atencao"))}
    >
      <span className="font-semibold">Estoque de uma variação não desce</span>
      {comDica && <span className="block text-zinc-400">{dica}</span>}
    </span>
  );
}

/** O selo da peça que voltou sem tamanho; a decisão é na tela do produto. */
function SeloDaPecaSemTamanho({
  quantidade,
}: {
  readonly quantidade: number | undefined;
}) {
  if (!quantidade) return null;
  return (
    <SeloDeStatus
      tom="atencao"
      className="mt-1 max-w-full py-0 text-[11px] leading-5"
    >
      {textoDoSelo(quantidade)}
    </SeloDeStatus>
  );
}

function MenuDoProduto({
  product,
  onNavigate,
  onToggleStatus,
  onDuplicate,
  onDelete,
  isOffline,
  toqueCedo,
  children,
  className,
}: Omit<AdminProductCardProps, "viewMode" | "onPrefetch"> & {
  readonly children: React.ReactNode;
  readonly className: string;
}) {
  const [aberto, setAberto] = useState(false);
  const gatilho = useRef<HTMLButtonElement | null>(null);
  useAvisarQueFechou(aberto);
  // O menu abre sob o dedo (folha no celular): o 2º toque caía no "Pausar".
  const toqueCedoNoMenu = useCarenciaDeToque(aberto);
  // O menu do Radix abre no primeiro contato do dedo, e como a área é grande
  // quem rola a lista em cima de uma foto abriria o menu sem querer. No toque
  // abrimos no clique (que o navegador não dispara depois de uma rolagem);
  // mouse e teclado seguem o caminho do Radix.
  const veioDoToque = useRef(false);
  return (
    <DropdownMenu open={aberto} onOpenChange={setAberto}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={isOffline}
          ref={gatilho}
          aria-label={`Ações de ${product.name}`}
          aria-haspopup="menu"
          aria-expanded={aberto}
          onPointerDown={(e) => {
            veioDoToque.current =
              e.pointerType === "touch" || e.pointerType === "pen";
            if (veioDoToque.current) e.preventDefault();
          }}
          onClick={() => {
            if (!veioDoToque.current) return;
            veioDoToque.current = false;
            setAberto((atual) => !atual);
          }}
          className={cn(
            "produto-gatilho min-h-11 min-w-11 w-full cursor-pointer text-left",
            className,
          )}
        >
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="produto-menu z-50 w-80 max-w-[calc(100vw-40px)] rounded-3xl border border-admin-border bg-admin-raised p-4 text-zinc-100 shadow-2xl"
      >
        <div className="mb-3 flex gap-3 border-b border-admin-border pb-4">
          <div className="size-12 shrink-0 overflow-hidden rounded-xl bg-zinc-100">
            <FotoDoCatalogo product={product} />
          </div>
          <div className="min-w-0">
            <p className="break-words text-sm font-bold">{product.name}</p>
            <p className="mt-1 text-xs text-zinc-400">
              {precoCobradoNaLista(product)} ·{" "}
              {statusDoProdutoNoPainel(product)} · {product.stock} em estoque
            </p>
          </div>
        </div>
        <DropdownMenuItem
          disabled={isOffline}
          onClick={() => onNavigate("admin-product-form", product.id)}
          className="produto-menu-item"
        >
          <Edit2 aria-hidden="true" className="text-sky-300" />
          <div>
            <span>Editar produto</span>
            <small>Nome, preço, fotos e estoque</small>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={isOffline}
          onClick={(e) => {
            if (toqueCedoNoMenu(e) || toqueCedo?.(e)) return;
            onToggleStatus(product.id, product.isActive);
          }}
          className="produto-menu-item"
        >
          {product.isActive ? (
            <Pause aria-hidden="true" className={classeDoTexto("atencao")} />
          ) : (
            <Play aria-hidden="true" className="text-emerald-300" />
          )}
          <div>
            <span>
              {product.isActive ? "Pausar Produto" : "Ativar Produto"}
            </span>
            <small>
              {product.isActive
                ? "Sai da loja na hora"
                : "Volta para a loja na hora"}
            </small>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={isOffline}
          onClick={() => onDuplicate(product, gatilho.current)}
          className="produto-menu-item"
        >
          <Copy aria-hidden="true" className="text-violet-300" />
          <div>
            <span>Duplicar Produto</span>
            <small>Cria uma cópia desativada</small>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={isOffline}
          onClick={() => onDelete(product.id)}
          className="produto-menu-item text-red-300"
        >
          <Trash2 aria-hidden="true" />
          <div>
            <span>Excluir Produto</span>
            <small>Pede confirmação · ação irreversível</small>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => setAberto(false)}
          className="produto-secundario mt-3 w-full"
        >
          Fechar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const AdminProductCard = memo(function AdminProductCard({
  product,
  viewMode,
  onNavigate,
  onToggleStatus,
  onDuplicate,
  onDelete,
  isOffline = false,
  onPrefetch,
  pecasSemTamanho,
  toqueCedo,
}: AdminProductCardProps) {
  const [maisMetricas, setMaisMetricas] = useState(false);
  const acoes = {
    product,
    onNavigate,
    onToggleStatus,
    onDuplicate,
    onDelete,
    isOffline,
    toqueCedo,
  };
  const editar = () => onNavigate("admin-product-form", product.id);
  const estado = statusDoProdutoNoPainel(product);
  const classeDoEstado =
    estado === "Oculto da loja"
      ? classeDoTexto("neutro")
      : estado === "Esgotado"
        ? classeDoTexto("negativo")
        : classeDoTexto("neutro");
  const botoes = (detalhado: boolean, custoSuspeito = false) => (
    <div className="produto-acoes mt-2 flex flex-wrap gap-2">
      <button
        type="button"
        disabled={isOffline}
        aria-label={`${product.isActive ? "Pausar" : "Ativar"} ${product.name}`}
        aria-pressed={product.isActive}
        onClick={(e) => {
          if (toqueAtravessouJanela(e) || toqueCedo?.(e)) return;
          onToggleStatus(product.id, product.isActive);
        }}
        className="produto-secundario flex-1 px-2"
      >
        <span
          aria-hidden="true"
          className={cn("produto-interruptor", product.isActive && "ligado")}
        />
        {product.isActive ? "Ativo" : "Ativar"}
      </button>
      <button
        type="button"
        disabled={isOffline}
        aria-label={`Editar ${product.name}`}
        onClick={editar}
        className="produto-secundario min-w-11 px-3"
      >
        <Edit2 aria-hidden="true" className="size-4 text-sky-200" />
        {detalhado && (custoSuspeito ? "Revisar custo" : "Editar")}
      </button>
      {detalhado && (
        <button
          type="button"
          aria-expanded={maisMetricas}
          aria-controls={`metricas-produto-${product.id}`}
          onClick={() => setMaisMetricas(!maisMetricas)}
          className="produto-secundario flex-1 px-2"
        >
          {maisMetricas ? "Menos métricas" : "Mais métricas"}
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "size-4 text-violet-300",
              maisMetricas && "rotate-180",
            )}
          />
        </button>
      )}
    </div>
  );
  // "Estoque baixo" é UMA regra só no front (a mesma do sino e do aviso de
  // reposição): o mínimo do produto, ou o limiar padrão quando não tem. Produto
  // pausado fica de fora, como no Início e nos Avisos: alarme sobre uma decisão
  // que a lojista já tomou. Ele fica "Oculto da loja", com cor neutra.
  const estoqueBaixo =
    product.isActive &&
    precisaDeReposicao(product.stock, product.estoqueMinimo ?? null);
  const classeDoEstoque = !product.isActive
    ? undefined
    : product.stock <= 0
      ? classeDoTexto("negativo")
      : estoqueBaixo
        ? classeDoTexto("atencao")
        : undefined;
  if (viewMode === "detailed") {
    // Achado 8 da auditoria de 20/08/2026
    // (docs/auditoria/2026-08-20-painel-pedidos-produtos.md): `costPrice || 0`
    // fundia "sem custo cadastrado" com "custo é zero" — o mesmo produto
    // mostrava margem de 100% (o melhor número do painel) e ROI de 0% ao
    // mesmo tempo, por descrever um custo que ninguém mediu.
    //
    // SEGUNDA ETAPA (item 3 do laudo de 29/08): o gatilho escrito aqui pelo
    // auditor foi cumprido. A migration 20261024000000 derrubou o NOT NULL de
    // produtos.custo e o useProducts parou de achatar null em 0 — agora os
    // dois estados chegam DISTINTOS do banco: custo null = sem custo medido;
    // custo 0 = brinde de custo zero de propósito. `hasCost` virou
    // `costPrice != null` (sem o `> 0`): o brinde medido volta a afirmar
    // números — margem de 100%, capital R$ 0,00, etiqueta "Custo Suspeito" —
    // e "Sem Custo Cadastrado" fica para quem não tem custo nenhum.
    //
    // Uma exceção permanece: o ROI divide PELO custo. Custo zero vira divisão
    // por zero, que não é número — o ROI do brinde mostra "—" enquanto a
    // margem (que divide pelo preço) afirma os 100% verdadeiros.
    const hasCost = product.costPrice != null;
    const temCustoPositivo = hasCost && product.costPrice > 0;
    const invested = !hasCost ? null : product.costPrice * product.stock;
    const variantes: Product["variants"] = product.variants;
    const variantesAtivas = variantes?.filter((v) => v.active) ?? [];
    const receitaDoEstoque =
      variantesAtivas.length > 0
        ? variantesAtivas.reduce(
            (
              total: number,
              v: { priceOverride?: number | null; stockIncrement?: number },
            ) =>
              total +
              (v.priceOverride ?? product.price) * (v.stockIncrement ?? 0),
            0,
          )
        : product.price * product.stock;
    const totalProfit =
      !hasCost || product.variantsUnavailable
        ? null
        : receitaDoEstoque - product.costPrice * product.stock;

    const precoMedio =
      variantesAtivas.length > 0
        ? product.stock > 0
          ? receitaDoEstoque / product.stock
          : null
        : product.price;
    const grupos = new Set(variantesAtivas.map((variante) => variante.name));
    let precoMedioDaMargem = precoMedio;
    // Na grade legada, só o grupo principal define o preço cobrado.
    if (grupos.size > 1) {
      const nomePrincipal = nomeDoGrupoPrincipal(grupos);
      let estoquePrincipal = 0;
      let receitaPrincipal = 0;
      for (const variante of variantesAtivas) {
        if (variante.name !== nomePrincipal) continue;
        const estoque = variante.stockIncrement ?? 0;
        estoquePrincipal += estoque;
        receitaPrincipal += (variante.priceOverride ?? product.price) * estoque;
      }
      precoMedioDaMargem =
        estoquePrincipal > 0 ? receitaPrincipal / estoquePrincipal : null;
    }
    const margin =
      !hasCost ||
      product.variantsUnavailable ||
      precoMedioDaMargem === null ||
      !(precoMedioDaMargem > 0)
        ? null
        : ((precoMedioDaMargem - product.costPrice) / precoMedioDaMargem) * 100;
    // Lucro sobre o custo usa o mesmo preço da margem, para os dois não se contradizerem.
    const roi =
      !temCustoPositivo ||
      product.variantsUnavailable ||
      precoMedioDaMargem === null
        ? null
        : ((precoMedioDaMargem - product.costPrice) / product.costPrice) * 100;

    const custoSuspeito = hasCost && product.costPrice <= 0.1;
    const precoNaLista = precoCobradoNaLista(product);
    // O resumo é uma grade de 3 colunas e o teto de preço é R$ 9.999.999,99:
    // de R$ 100.000,00 para cima, "R$ …" numa linha só passa da coluna e cai em
    // cima do Estoque. Aí o preço pode quebrar (dinheiro não se corta) e a
    // letra fica no menor tamanho; até R$ 99.999,99 nada muda. A faixa
    // ("R$ 69,90 – R$ 89,90") é sempre mais longa que isso e também quebra.
    const precoLongo = precoNaLista.length > "R$ 99.999,99".length;
    return (
      <motion.div
        layout
        className="group relative min-w-0"
        onMouseEnter={onPrefetch}
        onTouchStart={onPrefetch}
      >
        <div
          className={cn(
            "produto-cartao content-visibility-detailed-card rounded-3xl border border-admin-border bg-admin-surface p-3",
            RESERVA_DO_CARTAO_DETALHADO,
          )}
        >
          <MenuDoProduto
            {...acoes}
            className="flex items-start gap-3 rounded-xl"
          >
            <span
              data-produto-foto=""
              className="block size-16 shrink-0 overflow-hidden rounded-xl bg-zinc-100"
            >
              <FotoDoCatalogo product={product} />
            </span>
            <span className="min-w-0 flex-1">
              <span
                data-produto-nome=""
                className="block break-words text-sm font-bold leading-snug"
              >
                {product.name}
              </span>
              <span className="mt-1 block break-words text-[11px] text-zinc-400">
                {product.category} ·{" "}
                <Badge className={cn("produto-status", classeDoEstado)}>
                  {estado}
                </Badge>
                {estoqueBaixo && estado !== "Esgotado" && " "}
                {estoqueBaixo && estado !== "Esgotado" && (
                  <Badge
                    className={cn(
                      "produto-status text-[11px]",
                      classeDoTexto("atencao"),
                    )}
                  >
                    Crítico
                  </Badge>
                )}
              </span>
              {product.sku && (
                <span className="mt-1 block break-words text-[11px] text-zinc-400">
                  Código {product.sku}
                </span>
              )}
              {!hasCost && (
                <span className="mt-1 block text-[11px] font-semibold text-slate-300">
                  Sem Custo Cadastrado
                </span>
              )}
              <EtiquetaDoisGrupos product={product} comDica />
              <SeloDaPecaSemTamanho quantidade={pecasSemTamanho} />
            </span>
          </MenuDoProduto>
          <h4 className="sr-only">{product.name}</h4>
          <div className="produto-resumo mt-3 grid grid-cols-3 gap-2 xl:grid-cols-[1.4fr_1fr_1fr]">
            <div className="min-w-0">
              <p className="text-[11px] text-zinc-400">Preço de Venda</p>
              <p
                className={cn(
                  "mt-1 text-sm font-bold tabular-nums tracking-tighter",
                  precoLongo
                    ? "break-words"
                    : "whitespace-nowrap min-[360px]:text-base min-[400px]:text-lg",
                )}
              >
                {precoNaLista}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-zinc-400">
                {estoqueBaixo
                  ? `Estoque · mín. ${product.estoqueMinimo ?? LIMIAR_PADRAO_DE_ESTOQUE}`
                  : product.variants?.length > 0
                    ? "Estoque total"
                    : "Estoque"}
              </p>
              <p
                className={cn(
                  "mt-1 text-lg font-bold tabular-nums",
                  classeDoEstoque,
                )}
              >
                <span className={classeDoEstoque}>{product.stock}</span> un.
              </p>
            </div>
            {!custoSuspeito && (
              <div className="min-w-0">
                <p className="text-[11px] text-zinc-400">Margem de Lucro</p>
                <span
                  data-margem
                  className={cn(
                    "mt-1 block whitespace-nowrap text-lg font-black tabular-nums tracking-tighter",
                    classeDoTexto(tomDoValor(margin)),
                  )}
                >
                  {margin === null ? "—" : percentualComUmaCasa(margin)}
                </span>
              </div>
            )}
          </div>
          {custoSuspeito && (
            <div
              data-custo-suspeito
              className={cn(
                "mt-3 flex gap-2 rounded-xl p-3",
                classeDoTexto("atencao"),
              )}
            >
              <AlertTriangle aria-hidden="true" className="size-5 shrink-0" />
              <div className="min-w-0 text-xs">
                <p className="font-bold">Margem calculada com custo suspeito</p>
                <p className="mt-1">
                  <span
                    data-margem
                    className={cn(
                      "whitespace-nowrap font-black tabular-nums tracking-tighter",
                      classeDoTexto(tomDoValor(margin)),
                    )}
                  >
                    {margin === null ? "—" : percentualComUmaCasa(margin)}
                  </span>{" "}
                  · <span>Custo Suspeito</span> de R${" "}
                  {product.costPrice.toLocaleString("pt-BR", {
                    minimumFractionDigits: 2,
                  })}
                </p>
              </div>
            </div>
          )}
          <div
            id={`metricas-produto-${product.id}`}
            data-metricas-do-produto
            hidden={!maisMetricas}
            className="produto-detalhes mt-3 rounded-2xl bg-admin-raised p-3 text-[11px]"
          >
            {variantesAtivas.length > 0 && (
              <p className="mb-2 text-zinc-400">
                Lucro e percentuais consideram o estoque e os preços de cada
                variação.
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <p>
                <Package
                  aria-hidden="true"
                  className="produto-icone text-slate-300"
                />
                Unidades em Estoque
              </p>
              <span className={cn("font-bold", classeDoEstoque)}>
                {product.stock} un.
              </span>
            </div>
            <div className="my-2 h-1 overflow-hidden rounded-full bg-white/10">
              <div
                className={cn(
                  "h-full rounded-full",
                  estoqueBaixo ? "bg-amber-400" : "bg-sky-200",
                )}
                style={{ width: `${Math.min(product.stock * 5, 100)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <BarChart3
                  aria-hidden="true"
                  className="produto-icone text-violet-300"
                />
                Lucro sobre o custo
              </p>
              <span
                data-lucro-sobre-custo
                className={cn(
                  "whitespace-nowrap font-black tracking-tighter tabular-nums",
                  classeDoTexto(tomDoValor(roi)),
                )}
              >
                {roi === null ? "—" : percentualComUmaCasa(roi)}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <Wallet
                  aria-hidden="true"
                  className="produto-icone text-sky-300"
                />
                Dinheiro parado em estoque
              </p>
              <span className="font-semibold">
                {invested === null
                  ? "—"
                  : `R$ ${invested.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <p>
                <ArrowUpRight
                  aria-hidden="true"
                  className="produto-icone text-indigo-300"
                />
                Lucro bruto do estoque
              </p>
              <span
                className={cn(
                  "font-semibold",
                  classeDoTexto(tomDoValor(totalProfit)),
                )}
              >
                {totalProfit === null ? "—" : formatarBRLComSinal(totalProfit)}
              </span>
            </div>
            {product.variants?.length > 0 && (
              <div className="mt-3 space-y-1">
                <p className="font-semibold">
                  Estoque total das variações: {product.stock}{" "}
                  {product.stock === 1 ? "unidade" : "unidades"}
                </p>
                <p className="break-words text-zinc-400">
                  {product.variants
                    .map(
                      (v: any) =>
                        `${v.value}: ${v.stockIncrement}${v.active ? "" : " (desligada)"}`,
                    )
                    .join(" · ")}
                </p>
                {variantesAtivas.length < product.variants.length && (
                  <p className="text-zinc-400">
                    As variações desligadas não entram no total.
                  </p>
                )}
              </div>
            )}
            {custoSuspeito && (
              <p className={cn("mt-3", classeDoTexto("atencao"))}>
                Indicadores de lucro dependem da revisão do custo.
              </p>
            )}
            {hasCost && !temCustoPositivo && (
              <p className="mt-2 text-zinc-400">
                Custo zero: lucro sobre o custo não se aplica.
              </p>
            )}
          </div>
          {botoes(true, custoSuspeito)}
        </div>
      </motion.div>
    );
  }

  // Grade: nome inteiro e ações alinhadas no fim dos cartões no desktop.
  return (
    <motion.div
      layout
      className="group relative flex min-w-0"
      onMouseEnter={onPrefetch}
      onTouchStart={onPrefetch}
    >
      <div className="produto-cartao content-visibility-compact-card flex w-full flex-col overflow-hidden rounded-3xl border border-admin-border bg-admin-surface">
        <MenuDoProduto
          {...acoes}
          className="block shrink-0 overflow-hidden rounded-t-3xl"
        >
          <span
            data-produto-foto=""
            className="block aspect-square w-full overflow-hidden bg-zinc-100"
          >
            <FotoDoCatalogo product={product} />
          </span>
          <span className="block min-w-0 p-2.5">
            <span className="block break-words text-[11px] font-semibold uppercase text-zinc-400">
              {product.category}
            </span>
            <span
              data-produto-nome=""
              className={cn(
                "mt-1 block break-words text-sm font-bold leading-snug",
                !product.isActive && "text-zinc-400",
              )}
            >
              {product.name}
            </span>
          </span>
        </MenuDoProduto>
        <h4 className="sr-only">{product.name}</h4>
        <div className="flex min-w-0 flex-1 flex-col px-2.5 pb-2.5">
          <div className="produto-compacto-dados mt-auto pt-3">
            <p className="break-words text-xl font-bold tabular-nums">
              {precoCobradoNaLista(product)}
            </p>
            <div
              className={cn(
                "mt-1 flex flex-wrap items-center gap-x-1 text-[11px]",
                classeDoEstado,
              )}
            >
              {estado === "Oculto da loja" ? (
                <Pause aria-hidden="true" className="size-3.5 shrink-0" />
              ) : estado === "Esgotado" || estoqueBaixo ? (
                <AlertTriangle
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 shrink-0",
                    classeDoTexto(
                      estado === "Esgotado" ? "negativo" : "atencao",
                    ),
                  )}
                />
              ) : (
                <Package aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              <Badge
                className={cn(
                  "produto-status text-[11px] lg:text-inherit",
                  estado === "Em Operação" && "sr-only",
                )}
              >
                {estado}
              </Badge>
              {estoqueBaixo && estado !== "Esgotado" && (
                <Badge
                  className={cn(
                    "produto-status text-[11px]",
                    classeDoTexto("atencao"),
                  )}
                >
                  Crítico
                </Badge>
              )}
              <span className={classeDoEstoque}>{product.stock}</span>
              <span>
                {estado === "Em Operação" && !estoqueBaixo
                  ? "em estoque"
                  : "un."}
              </span>
              {estoqueBaixo && estado !== "Esgotado" && (
                <span className={classeDoTexto("atencao")}>
                  · mín. {product.estoqueMinimo ?? LIMIAR_PADRAO_DE_ESTOQUE}
                </span>
              )}
            </div>
            {product.variants?.length > 0 && (
              <p className="mt-1 text-[11px] text-zinc-400">
                {product.variants.length}{" "}
                {product.variants.length === 1 ? "variação" : "variações"}
              </p>
            )}
            <EtiquetaDoisGrupos product={product} />
            <SeloDaPecaSemTamanho quantidade={pecasSemTamanho} />
            {botoes(false)}
          </div>
        </div>
      </div>
    </motion.div>
  );
});
