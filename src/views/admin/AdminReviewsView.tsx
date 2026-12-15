import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import "./clientes-desktop.css";
import {
  Avatar,
  AvisoDeProblema,
  BOTAO_DE_ICONE_EXCLUIR,
  BOTAO_NEUTRO,
  BarraDeProporcao,
  BuscaEModo,
  CartaoDeNumero,
  ConfirmarExclusao,
  FiltroEmSegmentos,
  Paginador,
  ResumoRecolhivel,
  VazioDaLista,
  rolarAoTopo,
} from "@/components/admin/atendimento/controles";
import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { AlternadorDeTelas } from "@/components/admin/primitivos/AlternadorDeTelas";
import { EstadoComPonto } from "@/components/admin/primitivos/EstadoComPonto";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import {
  toqueAtravessouJanela,
  useAvisarQueFechou,
  useCarenciaDeToque,
} from "@/hooks/useCarenciaDeToque";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useRevalidarAoVoltar } from "@/hooks/useRevalidarAoVoltar";
import { useReviews } from "@/hooks/useReviews";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import { arredondarMediaDeAvaliacoes } from "@/lib/arredondar-media-de-avaliacoes";
import { FILTRO_POSTGREST_AVALIACAO_SEM_RESPOSTA } from "@/lib/avaliacoes-para-atender";
import { dataNoFusoDaLoja } from "@/lib/data-da-loja";
import { EVENTO_AVALIACAO_EXCLUIDA } from "@/lib/evento-avaliacao-excluida";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { pluralizar } from "@/lib/pluralizar";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { taxaDeResposta } from "@/lib/taxa-de-resposta";
import {
  TETO_DA_RESPOSTA_DA_LOJA,
  avisoDoTetoDaRespostaDaLoja,
} from "@/lib/teto-da-resposta-da-loja";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import {
  type AvaliacaoCitada,
  aoChegarPorAviso,
  esquecerAvaliacaoCitada,
  lerAvaliacaoCitada,
} from "@/utils/chegada-por-aviso";
import { haptic } from "@/utils/haptic";
import {
  Check,
  HelpCircle,
  MessageSquare,
  Send,
  ShieldCheck,
  Star,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

// Respostas rápidas do formulário: os mesmos textos de antes; os rótulos
// perderam o emoji (a tela é neutra).
const RESPOSTAS_RAPIDAS = [
  {
    label: "Agradecer avaliação",
    text: "Muito obrigado pela sua avaliação! Avaliações como a sua nos motivam a continuar oferecendo a melhor qualidade.",
  },
  {
    label: "Dar suporte",
    text: "Olá! Lamentamos muito que sua experiência não tenha sido ideal. Já estamos cientes do seu relato e entraremos em contato via WhatsApp para resolver isso o quanto antes.",
  },
  {
    label: "Avaliação positiva",
    text: "Que excelente notícia! Ficamos muito satisfeitos em saber que o produto atendeu suas expectativas. Conte sempre conosco!",
  },
  {
    label: "Esclarecer produto",
    text: "Agradecemos o seu comentário. Gostaríamos de ressaltar que as instruções de uso estão no manual do produto. Qualquer dúvida adicional, estamos à disposição no suporte.",
  },
] as const;

interface AdminReviewsViewProps {
  readonly onNavigate: (view: View) => void;
  readonly active?: boolean;
  readonly onSetDirty?: (dirty: boolean) => void;
}

// Sem avaliação nenhuma a taxa é INDEFINIDA, não zero e não cem — o "—" marca isso.
// Com avaliação, zero medido continua sendo "0%" (não vira "—").
function formatRate(
  count: number,
  total: number,
): { text: string; width: number } {
  if (total <= 0) return { text: "—", width: 0 };
  const percent = Math.round((count / total) * 100);
  return { text: `${percent}%`, width: percent };
}

// Contagem do chip "Sem resposta": as avaliações sem resposta da loja, TODAS (não as da página), pela MESMA regra
// do sino (`@/lib/avaliacoes-para-atender`). null = não deu para contar; nunca derruba a leitura da lista e nunca
// vira zero (zero confiante mentiria): o chip mostra "—".
async function contarAvaliacoesSemResposta(): Promise<number | null> {
  try {
    const { count, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .from("reviews" as any)
          .select("*", { count: "exact", head: true })
          .or(FILTRO_POSTGREST_AVALIACAO_SEM_RESPOSTA),
      ),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      erroDeConsultaSemResposta,
    );
    return !error && typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

type SituacaoDoFiltro = "todas" | "pendente" | "sem_resposta";

// Quantas avaliações do mesmo filtro são MAIS NOVAS que a citada no aviso: é o que diz em que página ela está (a lista
// vem da mais nova para a mais antiga). null = não deu para contar.
async function contarMaisNovas(
  situacao: SituacaoDoFiltro,
  criadaEm: string,
): Promise<number | null> {
  try {
    const todas = supabase
      .from("reviews" as any)
      .select("*", { count: "exact", head: true });
    const doFiltro =
      situacao === "pendente"
        ? todas.eq("status", "pendente")
        : situacao === "sem_resposta"
          ? todas.or(FILTRO_POSTGREST_AVALIACAO_SEM_RESPOSTA)
          : todas;
    const { count, error } = await aguardarComPrazo(
      Promise.resolve(doFiltro.gt("created_at", criadaEm)),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      erroDeConsultaSemResposta,
    );
    return !error && typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

export const AdminReviewsView = memo(function AdminReviewsView({
  active = true,
  onNavigate,
  onSetDirty,
}: AdminReviewsViewProps) {
  const {
    adminReviews,
    loading,
    erroDaListagemAdmin,
    getAllReviews,
    deleteReview,
    aprovarReview,
    addMerchantReply,
    subscribeToReviews,
  } = useReviews();
  const isOffline = useOnlineStatus();
  const { config, isLoaded: configLoaded, updateConfig } = useStore();
  const [isUpdatingConfig, setIsUpdatingConfig] = useState(false);
  const configEmVooRef = useRef(false);

  const handleToggleReviews = async (checked: boolean) => {
    if (configEmVooRef.current) return;
    if (isOffline) {
      toast.error("Você está offline");
      return;
    }
    configEmVooRef.current = true;
    haptic.light();
    setIsUpdatingConfig(true);
    try {
      // O toast de erro sai de dentro do `updateConfig`; aqui só não se segue
      // em frente (ADMIN-010, #94).
      const salvou = await updateConfig(
        { enableReviews: checked },
        { silentSuccess: true },
      );
      if (!salvou) return;
      toast.success(
        checked
          ? "Sistema de avaliações habilitado"
          : "Sistema de avaliações desabilitado",
      );
    } catch (err) {
      console.error(err);
      toast.error("Erro ao atualizar a configuração");
    } finally {
      configEmVooRef.current = false;
      setIsUpdatingConfig(false);
    }
  };

  const [page, setPage] = useLocalStorage<number>("admin_reviews_page", 0);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [totalReviews, setTotalReviews] = useState(0);
  const pageSize = 10;

  const { ref: viewRef } = useScrollRestoration(
    "admin-reviews",
    active ?? false,
    adminReviews.length > 0,
  );

  const [searchQuery, setSearchQuery] = useLocalStorage<string>(
    "admin_reviews_search_query",
    "",
  );
  const [isTyping, setIsTyping] = useState(false);
  const [ratingFilter, setRatingFilter] = useLocalStorage<number | "all">(
    "admin_reviews_rating_filter",
    "all",
  );
  // "Em moderação" mostra só a fila (a RPC filtra no banco, na lista e no total): sem isto uma avaliação pendente
  // antiga afunda na paginação e a lojista pagina procurando o selo. "Sem resposta" faz o mesmo para o aviso de
  // avaliação publicada que espera resposta (migration 20261399996000).
  const [situacaoGuardada, setStatusFilter] = useLocalStorage<SituacaoDoFiltro>(
    "admin_reviews_status_filter",
    "todas",
  );
  // Valor guardado que este app não conhece (aparelho de versão antiga, lixo no armazenamento) vale "todas".
  const statusFilter: SituacaoDoFiltro =
    situacaoGuardada === "pendente" || situacaoGuardada === "sem_resposta"
      ? situacaoGuardada
      : "todas";
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  // Os dois painéis fecham dentro do cartão e devolvem o "Aprovar" ao lugar.
  useAvisarQueFechou(confirmDeleteId !== null);
  useAvisarQueFechou(replyingTo !== null);
  const campoRespostaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRespostaTimerRef = useRef<number | null>(null);
  const limparScrollRespostaTimer = useCallback(() => {
    if (scrollRespostaTimerRef.current !== null) {
      window.clearTimeout(scrollRespostaTimerRef.current);
      scrollRespostaTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => limparScrollRespostaTimer(),
    [limparScrollRespostaTimer],
  );
  const botoesResposta = useRef(new Map<string, HTMLButtonElement>());
  const botoesExcluir = useRef(new Map<string, HTMLButtonElement>());
  const tituloListaRef = useRef<HTMLHeadingElement>(null);
  const focoPendente = useRef<(() => HTMLElement | null) | null>(null);
  const ultimaRespostaRef = useRef<string | null>(null);
  const [expandidas, setExpandidas] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (!active) return;
    if (replyingTo) {
      ultimaRespostaRef.current = replyingTo;
      campoRespostaRef.current?.focus();
    } else if (ultimaRespostaRef.current) {
      botoesResposta.current.get(ultimaRespostaRef.current)?.focus();
      ultimaRespostaRef.current = null;
    }
  }, [replyingTo, active]);

  useEffect(() => {
    if (!active) return;
    focoPendente.current?.()?.focus();
    focoPendente.current = null;
  }, [confirmDeleteId, active]);
  const [rascunhos, setRascunhos] = useState<Record<string, string>>({});
  const replyText = replyingTo ? (rascunhos[replyingTo] ?? "") : "";
  const editorAtualRef = useRef<string | null>(null);
  // Por avaliação: a resposta da loja que existia quando o rascunho nasceu.
  const respostasDeOrigemRef = useRef(new Map<string, string>());
  const envioDeRespostaRef = useRef(false);
  const publicandoRef = useRef<Set<string>>(new Set());
  const [publicando, setPublicando] = useState<ReadonlySet<string>>(new Set());
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [globalVerifiedCount, setGlobalVerifiedCount] = useState(0);
  const [globalRepliedCount, setGlobalRepliedCount] = useState(0);
  // Globais de verdade (achado 5 + migration 20261002000000): média e total
  // que NÃO seguem o filtro — os cartões "Global/no total" leem daqui.
  // "—" quando a RPC antiga ainda esta no ar (sem as chaves global_*):
  // zero antes do apply e indistinguivel de loja sem avaliacao NENHUMA
  // (CORRIGE 2 da revisao 2305 — a mesma honestidade do formatRate).
  const [globaisDisponiveis, setGlobaisDisponiveis] = useState(true);
  // Só depois de UMA leitura bem-sucedida os números valem: antes (ou se ela
  // falhar de cara) o topo mostra "—", nunca "0,0 · 0 avaliações".
  const [jaLeu, setJaLeu] = useState(false);
  const [globalTotal, setGlobalTotal] = useState(0);
  const [globalAvgRating, setGlobalAvgRating] = useState("0.0");
  // Laudo 0109 (A-4): contagem REAL da fila de moderação, direto do banco —
  // a lista carrega uma página (10 por página) e não enxerga pendentes das
  // outras; o cartão que contava a página dizia "fila vazia" em plena fila.
  // null = ainda não contou (ou a contagem falhou e não há valor anterior).
  const [pendentesNoBanco, setPendentesNoBanco] = useState<number | null>(null);
  const [filaFalhou, setFilaFalhou] = useState(false);
  // Contagem inteira das sem resposta, para o chip. null = ainda não contou (ou a contagem falhou e não há valor anterior).
  const [semRespostaNoBanco, setSemRespostaNoBanco] = useState<number | null>(
    null,
  );
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [viewMode, setViewMode] = useLocalStorage<"detailed" | "compact">(
    "admin_reviews_view_mode",
    "compact",
  );

  const triggerRefresh = () => setRefreshTrigger((prev) => prev + 1);

  const setReplyText = (texto: string) => {
    if (!replyingTo || envioDeRespostaRef.current) return;
    setRascunhos((anteriores) => ({ ...anteriores, [replyingTo]: texto }));
  };

  const abrirResposta = (id: string, respostaAtual?: string | null) => {
    if (envioDeRespostaRef.current) return;
    if (isOffline) {
      toast.error("Você está offline", {
        description: "Não é possível responder avaliações sem conexão.",
      });
      return;
    }
    editorAtualRef.current = id;
    // Editar: o campo abre com a resposta de hoje (sem pisar num rascunho; ""
    // — o que fica depois de um envio — conta como sem rascunho).
    if (!new Map(Object.entries(rascunhos)).get(id)) {
      // De que resposta o rascunho partiu: é com ela que se vê se o outro
      // aparelho mudou a resposta enquanto este campo estava aberto.
      respostasDeOrigemRef.current.set(id, respostaAtual ?? "");
    }
    if (respostaAtual) {
      setRascunhos((anteriores) =>
        new Map(Object.entries(anteriores)).get(id)
          ? anteriores
          : { ...anteriores, [id]: respostaAtual },
      );
    }
    setReplyingTo(id);
  };

  const fecharResposta = () => {
    if (envioDeRespostaRef.current) return;
    limparScrollRespostaTimer();
    editorAtualRef.current = null;
    // Cancelar uma edição que não mudou nada não deixa rascunho velho para trás.
    const emEdicao = replyingTo;
    const respostaDeHoje = adminReviews.find(
      (r) => r.id === emEdicao,
    )?.merchantReply;
    setRascunhos((anteriores) =>
      Object.fromEntries(
        Object.entries(anteriores).filter(
          ([id, texto]) => !(id === emEdicao && texto === respostaDeHoje),
        ),
      ),
    );
    setReplyingTo(null);
  };

  const enviarResposta = async (id: string) => {
    if (envioDeRespostaRef.current || !nomeTemConteudoVisivel(replyText))
      return;
    if (isOffline) {
      haptic.error();
      toast.error("Você está offline", {
        description: "Não é possível responder avaliações sem conexão.",
      });
      return;
    }
    // A resposta da loja mudou em outro aparelho depois que este campo abriu:
    // publicar agora apagaria a mais nova sem ninguém ver. Avisa uma vez; o
    // segundo toque publica de propósito.
    const naLista = adminReviews.find((r) => r.id === id);
    const respostaNaLista = naLista?.merchantReply ?? "";
    if (
      naLista &&
      respostaNaLista !== (respostasDeOrigemRef.current.get(id) ?? "")
    ) {
      respostasDeOrigemRef.current.set(id, respostaNaLista);
      haptic.error();
      toast.error("A resposta desta avaliação mudou em outro aparelho.", {
        description:
          "Veja o texto novo acima do campo. Se ainda quiser trocar, toque em Publicar resposta de novo.",
      });
      return;
    }
    envioDeRespostaRef.current = true;
    setIsSubmittingReply(true);
    haptic.light();
    try {
      const success = await addMerchantReply(id, replyText.trim());
      if (success) {
        haptic.success();
        respostasDeOrigemRef.current.delete(id);
        setRascunhos((anteriores) => ({ ...anteriores, [id]: "" }));
        // Uma resposta tardia só fecha o editor que fez o envio.
        if (editorAtualRef.current === id) {
          limparScrollRespostaTimer();
          editorAtualRef.current = null;
          setReplyingTo(null);
        }
        triggerRefresh();
      } else {
        haptic.error();
      }
    } finally {
      envioDeRespostaRef.current = false;
      setIsSubmittingReply(false);
    }
  };

  // Removed ref tracking for filter changes in favor of direct state resets

  // A avaliação do aviso ainda por mostrar (`pagina` chega depois de o banco contar) e a já destacada.
  const [citada, setCitada] = useState<
    (AvaliacaoCitada & { pagina?: number }) | null
  >(lerAvaliacaoCitada);
  const [destacada, setDestacada] = useState<string | null>(null);
  useEffect(() => esquecerAvaliacaoCitada(), []);

  // Chegou pelo aviso "avaliação sem resposta": sem busca, nota nem página
  // guardadas (mesmos setters do "limpar") e só com as "Sem resposta" (a
  // avaliação do aviso ficaria na página 2 ou 3 de "Todas"). O aviso de
  // avaliação aguardando aprovação chega com "Em moderação" ligado.
  useEffect(
    () =>
      aoChegarPorAviso("admin-reviews", (opcoes) => {
        setSearchQuery("");
        setRatingFilter("all");
        // Aviso de avaliação aguardando aprovação: abre só a fila; o de avaliação publicada: só as sem resposta.
        setStatusFilter(
          opcoes.soEmModeracao
            ? "pendente"
            : opcoes.soSemResposta
              ? "sem_resposta"
              : "todas",
        );
        setPage(0);
        setCitada(opcoes.avaliacaoCitada ?? null);
        setDestacada(null);
        esquecerAvaliacaoCitada();
      }),
    [setSearchQuery, setRatingFilter, setStatusFilter, setPage],
  );

  // Ir à página da avaliação citada. Os rascunhos de resposta ficam como estão.
  useEffect(() => {
    if (!active || !citada || citada.pagina !== undefined) return;
    let vivo = true;
    void contarMaisNovas(statusFilter, citada.criadaEm).then((maisNovas) => {
      if (!vivo) return;
      const pagina = maisNovas === null ? 0 : Math.floor(maisNovas / pageSize);
      if (maisNovas !== null) setPage(pagina);
      setCitada({ ...citada, pagina });
    });
    return () => {
      vivo = false;
    };
  }, [active, citada, statusFilter, setPage]);

  const firstLoadRef = useRef(true);
  const reviewsLengthRef = useRef(adminReviews.length);

  useEffect(() => {
    reviewsLengthRef.current = adminReviews.length;
  }, [adminReviews.length]);

  // Cada leitura leva um número de rodada: a resposta superada por uma mais
  // nova (o realtime dispara outra enquanto esta ainda espera) é descartada,
  // senão a mais velha, chegando por último, sobrescreve os totais. Mesmo
  // padrão de AdminCustomersView.
  const rodadaRef = useRef(0);
  const leiturasEmVooRef = useRef(0);
  const chaveDaPagina = (pagina: number) =>
    JSON.stringify([pagina, ratingFilter, searchQuery, statusFilter]);
  const consultaAtual = chaveDaPagina(page);

  // Cada troca cria uma identidade nova, mesmo ao voltar ao mesmo filtro.
  // A lista de A não confirma a nova consulta A depois de passar por B.
  const [consultaDaTela, setConsultaDaTela] = useState({
    chave: consultaAtual,
  });
  if (consultaDaTela.chave !== consultaAtual) {
    setConsultaDaTela({ chave: consultaAtual });
  }
  // Uma exclusão atrasada só pode ajustar a página desta mesma consulta.
  const consultaAtualRef = useRef(consultaDaTela);
  useLayoutEffect(() => {
    consultaAtualRef.current = consultaDaTela;
  }, [consultaDaTela]);

  const [consultaDaLista, setConsultaDaLista] = useState<
    typeof consultaDaTela | null
  >(null);
  const consultaDaListaRef = useRef<typeof consultaDaTela | null>(null);
  const listaAtual =
    consultaDaTela.chave === consultaAtual &&
    consultaDaLista === consultaDaTela;
  const acoesBloqueadas = loading || !listaAtual || !!erroDaListagemAdmin;
  const atualizandoLista =
    active && !erroDaListagemAdmin && (loading || !listaAtual);

  // Com a página dela na tela: rola até o cartão e destaca, uma vez só.
  useEffect(() => {
    if (!active || !citada || citada.pagina !== page) return;
    if (loading || !listaAtual) return;
    const cartao = Array.from(
      viewRef.current?.querySelectorAll<HTMLElement>("[data-avaliacao]") ?? [],
    ).find((el) => el.dataset.avaliacao === citada.id);
    setCitada(null);
    if (!cartao) return;
    setDestacada(citada.id);
    // Um quadro depois: a rolagem guardada da tela é reaplicada antes.
    requestAnimationFrame(() => cartao.scrollIntoView?.({ block: "center" }));
  }, [active, citada, page, loading, listaAtual, viewRef]);

  const focoDaPaginacao = useRef<{ destino: string; indice: number } | null>(
    null,
  );
  useEffect(() => {
    const foco = focoDaPaginacao.current;
    if (!foco) return;
    if (!active || foco.destino !== consultaAtual || erroDaListagemAdmin) {
      focoDaPaginacao.current = null;
      return;
    }
    if (acoesBloqueadas) return;
    focoDaPaginacao.current = null;
    // Se a lojista já passou para outro controle, não roube o foco.
    if (document.activeElement !== document.body) return;
    const botoes = viewRef.current?.querySelectorAll<HTMLButtonElement>(
      'nav[aria-label="Páginas"] button',
    );
    const preferido = botoes?.[foco.indice];
    const destino =
      preferido && !preferido.disabled
        ? preferido
        : (botoes?.[1 - foco.indice] ?? tituloListaRef.current);
    destino?.focus();
  }, [active, acoesBloqueadas, consultaAtual, erroDaListagemAdmin, viewRef]);

  const loadReviews = useCallback(
    async (pageToFetch: number, silent = false) => {
      const rodada = ++rodadaRef.current;
      leiturasEmVooRef.current += 1;
      // Só uma lista já confirmada para esta consulta pode sobreviver a uma
      // falha silenciosa. Um evento que substitui a primeira carga precisa
      // usar o mesmo caminho de erro e recuperação da carga original.
      const releitura = silent && consultaDaListaRef.current === consultaDaTela;
      try {
        const result = await getAllReviews(pageToFetch, pageSize, {
          rating: ratingFilter,
          search: searchQuery,
          status: statusFilter,
          silent: releitura,
        });
        if (rodada !== rodadaRef.current) return;
        if (result) {
          consultaDaListaRef.current = consultaDaTela;
          setConsultaDaLista(consultaDaTela);
          setJaLeu(true);
          setTotalReviews(result.total);
          setGlobalVerifiedCount(result.globalVerifiedCount || 0);
          setGlobalRepliedCount(result.globalRepliedCount || 0);
          // L4: default PESSIMISTA - caminho sem o campo (fallback
          // nao-admin, catch) e "nao sei", nunca zero confiante.
          setGlobaisDisponiveis(result.globaisDisponiveis === true);
          setGlobalTotal(result.globalTotal || 0);
          setGlobalAvgRating(
            arredondarMediaDeAvaliacoes(
              result.globalAverageRating ?? 0,
            ).toFixed(1),
          );

          const maxPage = Math.max(0, Math.ceil(result.total / pageSize) - 1);
          if (pageToFetch > maxPage) {
            setPage(maxPage);
          }
        } else if (!releitura) {
          consultaDaListaRef.current = null;
          setConsultaDaLista(null);
        }

        // Mesmo recarregamento da lista: aprovar/recusar/apagar passam por
        // aqui (triggerRefresh), então a contagem do cartão acompanha. Erro
        // na contagem mantém o valor anterior — zero confiante mentiria — e,
        // sem valor anterior, o cartão avisa que a fila não foi conferida.
        // Prazo (13/11/2026): rede que conecta e não responde deixava o
        // cartão em "Conferindo a fila…" e a leitura "em andamento" para
        // sempre. Estourou = cai no `catch` (aviso + "Tentar de novo") e o
        // `finally` solta a marca; só encerra a ESPERA, a contagem não grava.
        // A contagem do chip "Sem resposta" sai junto, em paralelo (não soma espera) e sem poder derrubar a outra.
        const contagemSemResposta = contarAvaliacoesSemResposta();
        const { count, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("reviews" as any)
              .select("*", { count: "exact", head: true })
              .eq("status", "pendente"),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          erroDeConsultaSemResposta,
        );
        if (rodada !== rodadaRef.current) return;
        const contou = !error && typeof count === "number";
        if (contou) setPendentesNoBanco(count);
        setFilaFalhou(!contou);
        const semResposta = await contagemSemResposta;
        if (rodada !== rodadaRef.current) return;
        // Erro na contagem mantém o valor anterior: zero confiante mentiria.
        if (semResposta !== null) setSemRespostaNoBanco(semResposta);
      } catch (err) {
        console.error("[AdminReviewsView] Failed to load reviews:", err);
        if (rodada === rodadaRef.current) setFilaFalhou(true);
      } finally {
        leiturasEmVooRef.current -= 1;
        firstLoadRef.current = false;
      }
    },
    [
      consultaDaTela,
      getAllReviews,
      pageSize,
      ratingFilter,
      searchQuery,
      statusFilter,
      setPage,
    ],
  );

  const onReviewEventRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    onReviewEventRef.current = () => {
      void loadReviews(page, true);
    };
  }, [loadReviews, page]);

  useEffect(() => {
    if (!active) return;
    loadReviews(page, false);
  }, [
    page,
    ratingFilter,
    searchQuery,
    statusFilter,
    active,
    loadReviews,
    refreshTrigger,
  ]);

  // Assinatura de tempo real separada da paginação/filtros (mesmo padrão de
  // AdminQAView): mudar página, busca ou filtro não derruba nem reabre o canal.
  useEffect(() => {
    if (!active) return;
    const unsubscribe = subscribeToReviews(
      () => {
        onReviewEventRef.current();
      },
      undefined,
      // Tela do painel: assina o próprio canal mesmo numa aba seguidora.
      { independenteDaLideranca: true },
    );

    return () => {
      unsubscribe();
    };
  }, [active, subscribeToReviews]);

  useRevalidarAoVoltar(
    active && !isOffline,
    () => loadReviews(page, true),
    () => leiturasEmVooRef.current === 0,
  );

  // Auto-refresh when coming back online
  const wasOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (wasOfflineRef.current && !isOffline && active) {
      toast.success("Conexão restabelecida. Atualizando avaliações...", {
        icon: "⚡",
      });
      loadReviews(page);
    }
    wasOfflineRef.current = isOffline;
  }, [isOffline, active, page, loadReviews]);

  // O outro aparelho mudou a resposta e este campo está intacto (o texto ainda
  // é o de origem): o campo acompanha. Campo já mexido nunca é trocado.
  useEffect(() => {
    const rascunhoDe = new Map(Object.entries(rascunhos));
    const novas = new Map<string, string>();
    for (const r of adminReviews) {
      const origem = respostasDeOrigemRef.current.get(r.id);
      const hoje = r.merchantReply ?? "";
      if (origem === undefined || !hoje || hoje === origem) continue;
      if (rascunhoDe.get(r.id) === origem && origem !== "")
        novas.set(r.id, hoje);
    }
    if (novas.size === 0) return;
    for (const [id, hoje] of novas) respostasDeOrigemRef.current.set(id, hoje);
    setRascunhos((anteriores) => ({
      ...anteriores,
      ...Object.fromEntries(novas),
    }));
  }, [adminReviews, rascunhos]);

  // Avaliação excluída em outro aparelho, descoberta ao tentar responder: o
  // rascunho dela não tem mais para onde ir e não pode manter a tela "suja".
  useEffect(() => {
    const aoExcluir = (evento: Event) => {
      const id = (evento as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      respostasDeOrigemRef.current.delete(id);
      setRascunhos((anteriores) => {
        if (!(id in anteriores)) return anteriores;
        const { [id]: _removido, ...restantes } = anteriores;
        return restantes;
      });
      if (editorAtualRef.current === id) {
        limparScrollRespostaTimer();
        editorAtualRef.current = null;
        setReplyingTo(null);
      }
    };
    window.addEventListener(EVENTO_AVALIACAO_EXCLUIDA, aoExcluir);
    return () =>
      window.removeEventListener(EVENTO_AVALIACAO_EXCLUIDA, aoExcluir);
  }, [limparScrollRespostaTimer]);

  // Comunicar estado dirty para o roteador global
  useEffect(() => {
    // "Sujo" = texto novo, diferente da resposta de que o rascunho partiu (a
    // avaliação pode já nem estar nesta página: filtro, busca ou outra página).
    const respostaDeHoje = new Map(
      adminReviews.map((r) => [r.id, r.merchantReply ?? ""]),
    );
    onSetDirty?.(
      active &&
        Object.entries(rascunhos).some(
          ([id, texto]) =>
            texto.trim().length > 0 &&
            texto !==
              (respostasDeOrigemRef.current.get(id) ??
                respostaDeHoje.get(id) ??
                ""),
        ),
    );
  }, [active, rascunhos, adminReviews, onSetDirty]);

  // Reset helper modals when tab becomes inactive to prevent focus traps
  useEffect(() => {
    if (!active) {
      limparScrollRespostaTimer();
      setShowHelpModal(false);
      setConfirmDeleteId(null);
      editorAtualRef.current = null;
      setReplyingTo(null);
      onSetDirty?.(false);
    }
    return () => {
      onSetDirty?.(false);
    };
  }, [active, onSetDirty, limparScrollRespostaTimer]);

  const totalPages = Math.ceil(totalReviews / pageSize);

  // A fila muda sob o dedo (a publicada encolhe o cartão, a releitura o tira) e
  // o "Aprovar" de outra avaliação sobe para o mesmo lugar. A carência conta da
  // mudança na lista, não do toque: a releitura pode demorar.
  const toqueCedoNaLista = useCarenciaDeToque(
    adminReviews.map((r) => `${r.id}:${r.status}`).join(),
  );

  const globaisProntos = jaLeu && globaisDisponiveis;
  // Sem nenhuma avaliação não existe média: "0,0" fingiria uma nota. A
  // contagem "0 avaliações" continua, porque zero ali é verdade.
  const temMediaGlobal = globaisProntos && globalTotal > 0;
  const mediaGlobalExibida = temMediaGlobal
    ? globalAvgRating.replace(".", ",")
    : "—";
  const totalGlobalExibido = globaisProntos ? globalTotal : "—";
  const semFila = pendentesNoBanco === null;
  // Global Dynamic metrics for display
  // Denominadores GLOBAIS (achado 5): as taxas usam o total sem filtro —
  // filtro vazio nunca mais fabrica "100%" de zero.
  const verifiedRate = formatRate(globalVerifiedCount, globalTotal);
  const responseRate = taxaDeResposta(globalRepliedCount, globalTotal);

  const handleDelete = async (id: string) => {
    if (isOffline) {
      haptic.error();
      toast.error("Você está offline", {
        description:
          "Não é possível excluir avaliações sem conexão com a internet.",
      });
      return;
    }
    haptic.medium();
    // A decisão "era a última da página, volta uma" vale para a consulta de
    // AGORA (antes da espera). Se a lojista trocar filtro/busca/página enquanto
    // a rede demora, a lista é outra e a página nunca pode ser diminuída.
    const consultaDaExclusao = consultaDaTela;
    const eraAUnicaDaPagina = adminReviews.length === 1 && page > 0;
    // Laudo 0109 (A-10): o hook devolve booleano — vibração de sucesso e
    // recarga só quando a exclusão de verdade aconteceu.
    const ok = await deleteReview(id);
    // null (ausente) recarrega a lista sem a avaliação: o botão some, então o
    // foco vai ao título, como no sucesso. Só false (falhou) mantém o botão.
    focoPendente.current = () =>
      ok !== false
        ? tituloListaRef.current
        : (botoesExcluir.current.get(id) ?? null);
    setConfirmDeleteId(null);
    if (ok === null) triggerRefresh(); // ausente ou sem acesso: conferir a lista
    if (!ok) return; // o aviso já foi dado no hook (useReviews)
    // A avaliação saiu: o rascunho dela não pode manter a tela "com alterações".
    setRascunhos((anteriores) => {
      if (!(id in anteriores)) return anteriores;
      const { [id]: _removido, ...restantes } = anteriores;
      return restantes;
    });
    haptic.success();
    if (eraAUnicaDaPagina && consultaAtualRef.current === consultaDaExclusao) {
      setPage(page - 1);
    } else {
      triggerRefresh();
    }
  };

  const handleAprovar = async (reviewId: string) => {
    if (isOffline) {
      haptic.error();
      toast.error("Você está offline", {
        description:
          "Não é possível publicar avaliações sem conexão. A fila fica salva.",
      });
      return;
    }
    // Toque duplo: a segunda chamada chegaria antes de o React repintar o
    // botão parado, então a trava é um ref (síncrono), não só o estado.
    if (publicandoRef.current.has(reviewId)) return;
    publicandoRef.current.add(reviewId);
    setPublicando(new Set(publicandoRef.current));
    haptic.light();
    try {
      const ok = await aprovarReview(reviewId);
      if (!ok) {
        // O hook já deu o toast de erro; aqui só não comemora nem recarrega.
        haptic.error();
        return;
      }
      haptic.success();
      triggerRefresh();
    } catch (err) {
      haptic.error();
      console.error("Erro ao publicar avaliação:", err);
      toast.error("Erro ao publicar avaliação.");
    } finally {
      publicandoRef.current.delete(reviewId);
      setPublicando(new Set(publicandoRef.current));
    }
  };

  const formatDate = (dateStr: string) => dataNoFusoDaLoja(new Date(dateStr));

  const detalhado = viewMode === "detailed";
  const soEmModeracao = statusFilter === "pendente";
  const soSemResposta = statusFilter === "sem_resposta";
  const filtroAtivo =
    searchQuery.trim().length > 0 ||
    ratingFilter !== "all" ||
    soEmModeracao ||
    soSemResposta;
  const corDaNotaBaixa = classeDoTexto("negativo");
  const corDoSelo = classeDoTexto("positivo");

  const limparBuscaEFiltros = () => {
    setSearchQuery("");
    setRatingFilter("all");
    setStatusFilter("todas");
    setPage(0);
  };

  // Estrelas: cheias para a nota, só contorno para o resto. Nota 1 ou 2 é
  // negativa e leva o vermelho (texto/glifo, nunca bloco); o resto é neutro.
  const renderStars = (rating: number) => (
    <span
      role="img"
      aria-label={`Nota ${rating} de 5`}
      className="inline-flex shrink-0 gap-0.5"
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          aria-hidden="true"
          className={cn(
            "size-4",
            i <= rating
              ? cn(
                  "fill-current",
                  rating <= 2 ? corDaNotaBaixa : "text-zinc-100",
                )
              : "text-zinc-400",
          )}
        />
      ))}
    </span>
  );

  const resumoNaLinha = (
    <>
      <span className="inline-flex shrink-0 items-center gap-1.5 text-base font-bold tabular-nums text-white">
        <Star aria-hidden="true" className="size-5 fill-current" />
        {mediaGlobalExibida}
      </span>
      <span className="text-sm tabular-nums text-zinc-300">
        · {totalGlobalExibido}{" "}
        {totalGlobalExibido === 1 ? "avaliação" : "avaliações"}
      </span>
      {pendentesNoBanco !== null && pendentesNoBanco > 0 && (
        <EstadoComPonto
          tom="atencao"
          texto={`${pendentesNoBanco} na fila`}
          className="shrink-0 text-sm"
        />
      )}
    </>
  );

  const renderSkeleton = () => (
    <div aria-busy="true" className="space-y-3">
      <span className="sr-only">Carregando…</span>
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          aria-hidden="true"
          className="h-40 animate-pulse rounded-2xl border border-solid border-admin-border bg-admin-surface"
        />
      ))}
    </div>
  );

  const renderEmpty = () =>
    soEmModeracao &&
    searchQuery.trim().length === 0 &&
    ratingFilter === "all" ? (
      <VazioDaLista
        icone={Check}
        titulo="Nenhuma avaliação em moderação"
        frase="Todas as avaliações que chegaram já foram decididas."
        acao={{
          rotulo: "Ver todas as avaliações",
          aoClicar: () => {
            setStatusFilter("todas");
            setPage(0);
          },
        }}
      />
    ) : soSemResposta &&
      searchQuery.trim().length === 0 &&
      ratingFilter === "all" ? (
      <VazioDaLista
        icone={Check}
        titulo="Nenhuma avaliação sem resposta"
        frase="Todas as avaliações que chegaram já foram respondidas."
        acao={{
          rotulo: "Ver todas as avaliações",
          aoClicar: () => {
            setStatusFilter("todas");
            setPage(0);
          },
        }}
      />
    ) : filtroAtivo ? (
      <VazioDaLista
        icone={Star}
        titulo="Nenhuma avaliação encontrada"
        frase={
          soEmModeracao
            ? "Nada em moderação com essa busca ou essa nota. Tente outra ou limpe os filtros."
            : soSemResposta
              ? "Nada sem resposta com essa busca ou essa nota. Tente outra ou limpe os filtros."
              : "Nada com essa busca ou essa nota. Tente outra ou limpe os filtros."
        }
        acao={{
          rotulo: "Limpar busca e filtros",
          aoClicar: limparBuscaEFiltros,
        }}
      />
    ) : (
      <VazioDaLista
        icone={Star}
        titulo="Sem avaliações ainda"
        frase="As avaliações dos clientes vão aparecer aqui assim que começarem a chegar."
      />
    );

  const renderFormularioDeResposta = (reviewId: string) => (
    <div role="group" aria-label="Responder à avaliação" className="space-y-3">
      <div className="space-y-2">
        <span className="block text-sm font-medium text-zinc-300">
          Resposta rápida
        </span>
        <div className="grid grid-cols-2 gap-2">
          {RESPOSTAS_RAPIDAS.map((sugestao) => (
            <button
              key={sugestao.label}
              type="button"
              onClick={() =>
                // Não apaga o que a lojista já digitou: a sugestão entra no fim.
                setReplyText(
                  replyText.trim()
                    ? `${replyText.trimEnd()} ${sugestao.text}`
                    : sugestao.text,
                )
              }
              disabled={isOffline || isSubmittingReply}
              className={cn(BOTAO_NEUTRO, "px-2")}
            >
              {sugestao.label}
            </button>
          ))}
        </div>
      </div>

      {isOffline && (
        <p
          id={`avisoRespostaOffline${reviewId}`}
          className="text-sm text-[hsl(var(--admin-text-soft))]"
        >
          Você está offline. Não é possível responder no momento.
        </p>
      )}
      <textarea
        ref={campoRespostaRef}
        value={replyText}
        onChange={(e) => setReplyText(e.target.value)}
        onFocus={(e) => {
          // O teclado do celular se sobrepõe à página: traz o campo à vista.
          const campo = e.currentTarget;
          limparScrollRespostaTimer();
          scrollRespostaTimerRef.current = window.setTimeout(() => {
            scrollRespostaTimerRef.current = null;
            if (campo.isConnected) {
              campo.scrollIntoView?.({ block: "center" });
            }
          }, 300);
        }}
        maxLength={TETO_DA_RESPOSTA_DA_LOJA}
        aria-label="Sua resposta"
        aria-describedby={
          isOffline
            ? `avisoRespostaOffline${reviewId} contadorDaResposta${reviewId}`
            : `contadorDaResposta${reviewId}`
        }
        placeholder={
          isOffline
            ? undefined
            : "Escreva uma resposta atenciosa para este cliente..."
        }
        className="h-32 w-full resize-none rounded-2xl border border-solid border-[hsl(var(--admin-text-soft))] bg-admin-bg p-3.5 text-base text-white placeholder:text-zinc-400 focus:outline-none focus-visible:outline focus-visible:outline-2 disabled:opacity-40"
        disabled={isSubmittingReply || isOffline}
      />
      <p
        id={`contadorDaResposta${reviewId}`}
        aria-live="polite"
        className={cn(
          "text-right text-xs text-zinc-400",
          replyText.length >= TETO_DA_RESPOSTA_DA_LOJA * 0.9 && "text-red-400",
        )}
      >
        {replyText.length > TETO_DA_RESPOSTA_DA_LOJA
          ? `${avisoDoTetoDaRespostaDaLoja}. `
          : ""}
        {replyText.length}/{TETO_DA_RESPOSTA_DA_LOJA} caracteres
      </p>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={fecharResposta}
          disabled={isSubmittingReply}
          className={cn(BOTAO_NEUTRO, "flex-1 bg-transparent")}
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => enviarResposta(reviewId)}
          disabled={
            acoesBloqueadas ||
            isSubmittingReply ||
            !nomeTemConteudoVisivel(replyText) ||
            replyText.length > TETO_DA_RESPOSTA_DA_LOJA ||
            isOffline
          }
          className={cn(BOTAO_NEUTRO, "flex-[2]")}
        >
          <Send aria-hidden="true" className="size-4" />
          {isSubmittingReply ? "Publicando..." : "Publicar resposta"}
        </button>
      </div>
    </div>
  );

  const renderReview = (review: (typeof adminReviews)[number]) => {
    const pendente = review.status === "pendente";
    // Quem nunca comprou consegue enviar avaliação (entra pendente e sem selo):
    // exigir compra no banco é decisão em aberto. Até lá, junto do Aprovar, a
    // loja vê que não há compra PAGA confirmada (pedido ainda não pago ou de
    // convidada não liga o selo, então o texto não afirma "nunca comprou").
    const semCompra = pendente && !review.verified;
    const idDoAvisoSemCompra = `avisoSemCompra${review.id}`;
    const aberto = detalhado || expandidas.has(review.id);
    // No modo compacto o comentário cabe em 3 linhas e a resposta em 2; num
    // celular estreito (320 a 360 px) isso corta a partir de uns 90 e uns 60
    // caracteres, então o botão aparece daí em diante.
    const textoLongo =
      (review.comment?.length ?? 0) > 80 ||
      (review.merchantReply?.length ?? 0) > 55;
    return (
      <li
        key={review.id}
        data-avaliacao={review.id}
        data-destacada={destacada === review.id ? "" : undefined}
        className={cn(
          "clientes-avaliacao rounded-2xl border border-solid border-admin-border bg-admin-surface p-3.5 lg:p-6",
          destacada === review.id && "ring-2 ring-violet-300",
        )}
      >
        <div className="clientes-avaliacao-identidade flex items-start gap-3">
          <Avatar nome={review.customerName} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
                <p className="min-w-0 truncate text-base font-semibold text-white">
                  {review.customerName}
                </p>
                {review.verified && (
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 text-sm font-medium ${corDoSelo}`}
                  >
                    <ShieldCheck aria-hidden="true" className="size-4" />
                    Verificada
                  </span>
                )}
              </div>
              {pendente && (
                <EstadoComPonto
                  tom="atencao"
                  texto="Em moderação"
                  className="shrink-0 text-sm"
                />
              )}
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-3">
              <p className="flex min-w-0 items-center gap-1.5 text-sm text-zinc-300">
                <span className="shrink-0 tabular-nums">
                  {formatDate(review.createdAt)}
                </span>
                {review.productName && (
                  <>
                    <span aria-hidden="true">•</span>
                    <span className="min-w-0 truncate">
                      {review.productName}
                    </span>
                  </>
                )}
              </p>
              {renderStars(review.rating)}
            </div>
          </div>
        </div>

        <p
          className={cn(
            "clientes-avaliacao-comentario mt-3 break-words text-base italic text-zinc-100",
            aberto ? "whitespace-pre-wrap" : "line-clamp-3",
          )}
        >
          {review.comment
            ? `“${review.comment}”`
            : "Avaliação só com estrelas."}
        </p>

        {review.helpful > 0 && (
          <p
            className="mt-2 inline-flex items-center gap-1.5 text-sm text-zinc-300"
            title="Clientes que acharam esta avaliação útil"
          >
            <ThumbsUp aria-hidden="true" className="size-3.5" />
            <span className="tabular-nums">{review.helpful}</span>
            <span className="sr-only">acharam útil</span>
          </p>
        )}

        {review.merchantReply && (
          <div className="mt-3 rounded-xl border border-l-[3px] border-solid border-admin-border border-l-admin-border-strong bg-admin-bg p-3">
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-300">
              <MessageSquare aria-hidden="true" className="size-4" />
              Resposta da loja
            </span>
            <p
              className={cn(
                "mt-1.5 break-words text-base text-zinc-100",
                aberto ? "whitespace-pre-wrap" : "line-clamp-2",
              )}
            >
              {review.merchantReply}
            </p>
          </div>
        )}

        {!detalhado && textoLongo && (
          <button
            type="button"
            aria-expanded={aberto}
            aria-label={`${aberto ? "Ver menos" : "Ver mais"} da avaliação de ${review.customerName}`}
            className={cn(BOTAO_NEUTRO, "mt-3")}
            onClick={() =>
              setExpandidas((anteriores) => {
                const proximas = new Set(anteriores);
                if (proximas.has(review.id)) proximas.delete(review.id);
                else proximas.add(review.id);
                return proximas;
              })
            }
          >
            {aberto ? "Ver menos" : "Ver mais"}
          </button>
        )}

        <div
          className="clientes-atendimento-acoes mt-3"
          data-acao-expandida={
            confirmDeleteId === review.id || replyingTo === review.id
          }
        >
          {confirmDeleteId === review.id ? (
            <ConfirmarExclusao
              frase={
                review.merchantReply
                  ? "Excluir esta avaliação e a resposta da loja? Não dá para desfazer."
                  : "Excluir esta avaliação? Não dá para desfazer."
              }
              desabilitada={acoesBloqueadas}
              aoCancelar={() => {
                focoPendente.current = () =>
                  botoesExcluir.current.get(review.id) ?? null;
                setConfirmDeleteId(null);
              }}
              aoConfirmar={() => handleDelete(review.id)}
            />
          ) : replyingTo === review.id ? (
            renderFormularioDeResposta(review.id)
          ) : (
            <>
              {semCompra && (
                <p id={idDoAvisoSemCompra} className="mb-2 text-sm">
                  <EstadoComPonto
                    tom="atencao"
                    texto="Sem compra paga confirmada deste produto."
                  />
                </p>
              )}
              <div className="flex items-center gap-2">
                {/* Item 7 do laudo de 29/08: o botão manual "Verificar
                  Compra/Remover Verificação" SAIU — o selo é derivado da
                  compra com dinheiro reconhecido pelas triggers da
                  20261030000000, e interruptor manual voltaria a significar
                  "alguém clicou". O selo ao lado lê a MESMA coluna `verified`.
                  Item 8: a fila de moderação é real — pendente ganha o botão
                  de publicar. */}
                {pendente && (
                  <button
                    type="button"
                    onClick={(e) => {
                      if (toqueAtravessouJanela(e) || toqueCedoNaLista(e))
                        return;
                      handleAprovar(review.id);
                    }}
                    disabled={
                      acoesBloqueadas || isOffline || publicando.has(review.id)
                    }
                    aria-label="Aprovar e Publicar"
                    aria-describedby={
                      semCompra ? idDoAvisoSemCompra : undefined
                    }
                    title="Aprovar e Publicar"
                    className={cn(BOTAO_NEUTRO, "min-w-0 flex-1")}
                  >
                    <ShieldCheck
                      aria-hidden="true"
                      className={`size-4 ${corDoSelo}`}
                    />
                    Aprovar
                  </button>
                )}
                <button
                  type="button"
                  disabled={acoesBloqueadas || isOffline || isSubmittingReply}
                  ref={(botao) => {
                    if (botao) botoesResposta.current.set(review.id, botao);
                    else botoesResposta.current.delete(review.id);
                  }}
                  aria-label={`${review.merchantReply ? "Editar resposta" : "Responder"} a ${review.customerName}`}
                  onClick={() => abrirResposta(review.id, review.merchantReply)}
                  className={cn(
                    BOTAO_NEUTRO,
                    "min-w-0 flex-1 lg:min-w-48 lg:flex-none",
                  )}
                >
                  <MessageSquare aria-hidden="true" className="size-4" />
                  {review.merchantReply ? "Editar resposta" : "Responder"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(review.id)}
                  disabled={acoesBloqueadas || isOffline}
                  ref={(botao) => {
                    if (botao) botoesExcluir.current.set(review.id, botao);
                    else botoesExcluir.current.delete(review.id);
                  }}
                  aria-label={`Excluir avaliação de ${review.customerName}`}
                  title="Excluir avaliação"
                  className={cn(BOTAO_DE_ICONE_EXCLUIR, "ml-auto")}
                >
                  <Trash2 aria-hidden="true" className="size-5" />
                </button>
              </div>
            </>
          )}
        </div>
      </li>
    );
  };

  const carregando =
    (loading || firstLoadRef.current) && adminReviews.length === 0;
  const filtroDeListaAtivo =
    ratingFilter !== "all" || searchQuery.trim().length > 0;
  const contagemDoChip = (n: number | null) =>
    n === null ? "—" : filtroDeListaAtivo ? `${n} (total)` : n;

  return (
    <div
      ref={viewRef}
      className="clientes-atendimento h-auto bg-admin-bg pb-admin text-zinc-100 lg:pb-12"
    >
      {/* O título da tela continua existindo para o leitor de tela (h1), mas
          some da vista: o alternador logo abaixo já diz "Avaliações". */}
      <div className="clientes-atendimento-titulo sr-only">
        <AdminPageHeader titulo={NOMES_DO_PAINEL["admin-reviews"]} />
        <h2 ref={tituloListaRef} tabIndex={-1} className="sr-only">
          Lista de avaliações
        </h2>
      </div>

      <div className="clientes-atendimento-faixa mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-3 lg:max-w-none lg:gap-4 lg:px-6 lg:pt-6 xl:grid xl:grid-cols-2 xl:gap-x-6 xl:[&>*]:col-span-2 xl:[&>*]:min-w-0 xl:[&>:nth-child(3)]:col-span-1 xl:[&>:nth-child(4)]:col-span-1">
        {/* Perguntas e Avaliações dividem uma porta só (Clientes): o
            alternador leva de uma à outra, e a ajuda mora ao lado. */}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <AlternadorDeTelas atual="admin-reviews" onNavigate={onNavigate} />
          </div>
          <button
            type="button"
            onClick={() => setShowHelpModal(true)}
            className="group flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full active:scale-95"
            title="Guia de Avaliações e Ajuda"
          >
            <span
              aria-hidden="true"
              className="flex size-11 items-center justify-center rounded-full border border-solid border-admin-border-strong bg-admin-surface text-zinc-200 transition-colors group-hover:bg-admin-raised"
            >
              <HelpCircle className="size-5" />
            </span>
          </button>
        </div>

        <BuscaEModo
          id="reviews-search"
          rotulo="Buscar avaliações"
          placeholder="Buscar por cliente ou produto..."
          valor={searchQuery}
          aoMudar={(val) => {
            setSearchQuery(val);
            setPage(0);
          }}
          aoDigitar={setIsTyping}
          buscando={atualizandoLista || isTyping}
          atualizandoLista={atualizandoLista}
          detalhado={detalhado}
          aoTrocarModo={() =>
            setViewMode((prev) =>
              prev === "detailed" ? "compact" : "detailed",
            )
          }
        />

        <FiltroEmSegmentos
          rotulo="Filtrar por nota"
          valor={ratingFilter}
          aoEscolher={(nova) => {
            setRatingFilter(nova);
            setPage(0);
          }}
          opcoes={[
            { valor: "all", rotulo: "Todas", larga: true },
            ...[5, 4, 3, 2, 1].map((star) => ({
              valor: star as number | "all",
              rotulo: (
                <>
                  {star}
                  <Star aria-hidden="true" className="size-3.5 fill-current" />
                </>
              ),
              nome: star === 1 ? "1 estrela" : `${star} estrelas`,
            })),
          ]}
        />

        <FiltroEmSegmentos
          rotulo="Filtrar por situação"
          valor={statusFilter}
          aoEscolher={(nova) => {
            setStatusFilter(nova);
            setPage(0);
          }}
          opcoes={[
            { valor: "todas", rotulo: "Todas" },
            {
              valor: "pendente",
              rotulo: "Em moderação",
              // A contagem é a da fila inteira no banco (a mesma do cartão "para aprovar"), não a da página.
              contagem: contagemDoChip(pendentesNoBanco),
              tomDaContagem:
                pendentesNoBanco !== null && pendentesNoBanco > 0
                  ? "atencao"
                  : undefined,
            },
            {
              valor: "sem_resposta",
              rotulo: "Sem resposta",
              // A contagem é a de todas as sem resposta no banco (a mesma regra do sino), não a da página.
              contagem: contagemDoChip(semRespostaNoBanco),
              tomDaContagem:
                semRespostaNoBanco !== null && semRespostaNoBanco > 0
                  ? "atencao"
                  : undefined,
            },
          ]}
        />

        <ResumoRecolhivel
          nome="Métricas de Avaliações"
          colunas={2}
          linha={resumoNaLinha}
        >
          <CartaoDeNumero
            rotulo="Média global"
            // Global de verdade (achado 5): a média não segue o filtro — lê o
            // campo global da RPC (20261002000000).
            valor={
              <>
                {mediaGlobalExibida}
                {temMediaGlobal && (
                  <span className="mt-0.5">
                    {renderStars(Math.round(Number(globalAvgRating) || 0))}
                  </span>
                )}
              </>
            }
            rodape="nota dos compradores"
          />
          <CartaoDeNumero
            rotulo="Total publicado"
            // Global de verdade (achado 5): é o total sem filtro — o filtrado
            // continua governando o paginador. Só as PUBLICADAS (migration
            // 20261641000000), o mesmo que a vitrine mostra; a fila vem à
            // parte no rodapé.
            valor={totalGlobalExibido}
            // Item 8 + laudo 0109 (A-4): a moderação é REAL e a contagem é do
            // BANCO — pendentesNoBanco —, não da página carregada.
            rodape={
              semFila ? (
                filaFalhou ? (
                  "Não deu para conferir a fila"
                ) : (
                  "Conferindo a fila…"
                )
              ) : pendentesNoBanco > 0 ? (
                <EstadoComPonto
                  tom="atencao"
                  texto={`${pendentesNoBanco} para aprovar`}
                  className="font-medium"
                />
              ) : (
                "Nenhuma na fila"
              )
            }
          />
          <CartaoDeNumero
            rotulo="Taxa de resposta"
            valor={responseRate.text}
            extra={<BarraDeProporcao percentual={responseRate.width} />}
            rodape={
              jaLeu
                ? `${pluralizar(globalRepliedCount, "respondida", "respondidas")} no total`
                : "—"
            }
          />
          <CartaoDeNumero
            rotulo="Compras verificadas"
            valor={verifiedRate.text}
            extra={<BarraDeProporcao percentual={verifiedRate.width} />}
            rodape={
              jaLeu
                ? `${pluralizar(globalVerifiedCount, "verificada", "verificadas")} no total`
                : "—"
            }
          />
        </ResumoRecolhivel>

        {configLoaded && (
          <div className="rounded-2xl border border-solid border-admin-border bg-admin-surface px-3.5 py-1.5">
            <div className="flex items-center justify-between gap-3">
              <Label
                htmlFor="enable-reviews-switch"
                className="flex min-h-11 min-w-0 cursor-pointer items-center text-base font-semibold text-white"
              >
                Mostrar avaliações na loja
              </Label>
              <div className="flex shrink-0 items-center gap-1">
                <EstadoComPonto
                  tom={config.enableReviews ? "positivo" : "neutro"}
                  texto={config.enableReviews ? "Ativo" : "Inativo"}
                  className="text-sm"
                />
                <label
                  htmlFor="enable-reviews-switch"
                  className="flex size-11 cursor-pointer items-center justify-center"
                >
                  <Switch
                    id="enable-reviews-switch"
                    checked={config.enableReviews}
                    onCheckedChange={handleToggleReviews}
                    className={CHAVE_DO_PAINEL}
                    disabled={isOffline || isUpdatingConfig}
                  />
                </label>
              </div>
            </div>
            {!config.enableReviews && (
              <p className="pb-2 text-sm text-zinc-300">
                Ligue para os clientes verem notas e comentários nas páginas dos
                produtos.
              </p>
            )}
          </div>
        )}
      </div>

      <main className="clientes-atendimento-faixa mx-auto mt-4 w-full max-w-3xl px-4 lg:mt-6 lg:max-w-none lg:px-6">
        {isOffline && (
          <div className="mb-3">
            <AvisoDeProblema>
              Sem conexão. Aprovar, responder e excluir voltam quando a internet
              voltar.
            </AvisoDeProblema>
          </div>
        )}

        {erroDaListagemAdmin && (
          <div className="mb-3">
            <AvisoDeProblema
              acao={
                <button
                  type="button"
                  onClick={triggerRefresh}
                  disabled={loading}
                  className={cn(BOTAO_NEUTRO, "self-start")}
                >
                  Tentar de novo
                </button>
              }
            >
              {erroDaListagemAdmin} Confira a internet e tente de novo.
            </AvisoDeProblema>
          </div>
        )}

        {filaFalhou && !erroDaListagemAdmin && (
          <div className="mb-3">
            <AvisoDeProblema
              acao={
                <button
                  type="button"
                  onClick={triggerRefresh}
                  disabled={loading}
                  className={cn(BOTAO_NEUTRO, "self-start")}
                >
                  Tentar de novo
                </button>
              }
            >
              Não deu para conferir a fila de moderação: pode haver avaliações
              esperando aprovação em outras páginas. Confira a internet e tente
              de novo.
            </AvisoDeProblema>
          </div>
        )}

        {carregando ? (
          renderSkeleton()
        ) : adminReviews.length === 0 ? (
          !erroDaListagemAdmin && renderEmpty()
        ) : (
          <ul
            data-avaliacoes-lista={detalhado ? "detalhado" : "compacto"}
            className="space-y-3 lg:space-y-0"
          >
            {adminReviews.map(renderReview)}
          </ul>
        )}

        {listaAtual && !erroDaListagemAdmin && totalPages > 1 && (
          <Paginador
            pagina={page}
            totalDePaginas={totalPages}
            ocupado={loading}
            aoMudar={(nova, origem) => {
              focoDaPaginacao.current =
                document.activeElement === origem
                  ? {
                      destino: chaveDaPagina(nova),
                      indice: nova > page ? 1 : 0,
                    }
                  : null;
              setPage(nova);
              rolarAoTopo(origem);
            }}
          />
        )}
      </main>

      {/* Modal de Ajuda */}
      <AdminHelpModal
        fecharAoVoltar
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Guia de Moderação de Avaliações"
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-zinc-300">
            Esta tela permite auditar e moderar o feedback dos clientes sobre as
            compras. A moderação de avaliações garante que o feed de depoimentos
            se mantenha limpo, verídico e útil para novos compradores.
          </p>

          <div className="space-y-3">
            <h4 className="border-l-2 border-solid border-admin-border-strong pl-2 text-[11px] font-black uppercase tracking-wider text-zinc-300">
              Principais Recursos
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Star aria-hidden="true" className="size-4 fill-current" />
                  Nota por Estrelas (1-5)
                </div>
                <p className="text-sm text-zinc-300">
                  O nível de satisfação do cliente. A média global de estrelas é
                  calculada na parte superior de forma dinâmica.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ShieldCheck aria-hidden="true" className="size-4" />
                  Compra Verificada
                </div>
                <p className="text-sm text-zinc-300">
                  Indica que a compra foi paga com pagamento reconhecido pela
                  plataforma. O selo é automático: nasce da confirmação do
                  pagamento — não existe interruptor para marcar ou desmarcar.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <MessageSquare aria-hidden="true" className="size-4" />
                  Resposta Oficial da Loja
                </div>
                <p className="text-sm text-zinc-300">
                  Você pode responder diretamente ao comentário do cliente com
                  atalhos de resposta rápidas predefinidas para dar suporte.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Trash2 aria-hidden="true" className="size-4" />
                  Exclusão Preventiva
                </div>
                <p className="text-sm text-zinc-300">
                  Avaliações com linguagem imprópria ou spam podem ser
                  permanentemente removidas do sistema clicando no ícone de
                  lixeira.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4 sm:col-span-2">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ThumbsUp aria-hidden="true" className="size-4" />
                  Mostrar avaliações na loja
                </div>
                <p className="text-sm text-zinc-300">
                  O interruptor mostra ou esconde as notas e os comentários nas
                  páginas dos produtos. Com ele ligado, os clientes podem dar
                  notas de 1 a 5 estrelas e escrever depoimentos — isso ajuda a
                  construir confiança para novos compradores. Aqui no painel
                  você lê, responde e decide quais avaliações serão publicadas.
                </p>
              </div>
            </div>
          </div>
        </div>
      </AdminHelpModal>
    </div>
  );
});
