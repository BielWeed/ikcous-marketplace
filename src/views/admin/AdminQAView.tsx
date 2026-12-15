import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import "./clientes-desktop.css";
import { FolhaDeResposta } from "@/components/admin/atendimento/FolhaDeResposta";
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
import { AlternadorDeTelas } from "@/components/admin/primitivos/AlternadorDeTelas";
import { EstadoComPonto } from "@/components/admin/primitivos/EstadoComPonto";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useQuestions } from "@/hooks/useQuestions";
import type { Question } from "@/hooks/useQuestions";
import { useRevalidarAoVoltar } from "@/hooks/useRevalidarAoVoltar";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import { dataNoFusoDaLoja } from "@/lib/data-da-loja";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { ehConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import { taxaDeResposta } from "@/lib/taxa-de-resposta";
import { TETO_DA_RESPOSTA_DA_LOJA } from "@/lib/teto-da-resposta-da-loja";
import { classeDoTexto } from "@/lib/tons-de-estado";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import {
  lerGeracaoDosCachesDeAdmin,
  registrarLimpadorDeCachesDeAdmin,
} from "@/utils/admin-cache-generation";
import { aoChegarPorAviso } from "@/utils/chegada-por-aviso";
import {
  AlertCircle,
  Check,
  HelpCircle,
  MessageSquare,
  Search,
  Send,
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

interface AdminQAViewProps {
  readonly onNavigate: (view: View) => void;
  readonly active?: boolean;
  readonly onSetDirty?: (dirty: boolean) => void;
  readonly onSetBackOverride?: (fn: (() => void) | null) => void;
}

let cachedQAStats: {
  total: number;
  pending: number;
  answered: number;
} | null = null;

registrarLimpadorDeCachesDeAdmin(() => {
  cachedQAStats = null;
});

// Scroll cache is managed by useScrollRestoration hook centrally

export const AdminQAView = memo(function AdminQAView({
  active = true,
  onNavigate,
  onSetDirty,
  onSetBackOverride,
}: AdminQAViewProps) {
  const {
    questions,
    loading,
    erroDaListagemAdmin,
    getAllQuestions,
    addAnswer,
    deleteQuestion,
    subscribeToQuestions,
    getQAStats,
  } = useQuestions();
  const isOffline = useOnlineStatus();

  // --- 1. STATES ---
  const [selectedQuestion, setSelectedQuestion] = useState<Question | null>(
    null,
  );
  const [answer, setAnswer] = useState("");
  const [activeDialogQuestion, setActiveDialogQuestion] =
    useState<Question | null>(null);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const formularioAtual = useRef({ selectedQuestion, answer });
  useEffect(() => {
    formularioAtual.current = { selectedQuestion, answer };
  }, [selectedQuestion, answer]);
  const [filter, setFilter] = useLocalStorage<"pending" | "all">(
    "admin_qa_filter",
    "pending",
  );
  const [page, setPage] = useLocalStorage<number>("admin_qa_page", 0);
  const [totalQuestions, setTotalQuestions] = useState(0);
  const [searchQuery, setSearchQuery] = useLocalStorage<string>(
    "admin_qa_search_query",
    "",
  );
  const [isTyping, setIsTyping] = useState(false);
  // O modo detalhado mostra perguntas e respostas completas em toda a lista.
  const [viewMode, setViewMode] = useLocalStorage<"detailed" | "compact">(
    "admin_qa_view_mode",
    "compact",
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const botoesExcluir = useRef(new Map<string, HTMLButtonElement>());
  const tituloListaRef = useRef<HTMLHeadingElement>(null);
  const focoPendente = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    if (!active) return;
    focoPendente.current?.()?.focus();
    focoPendente.current = null;
  }, [confirmDeleteId, active]);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [totalCount, setTotalCount] = useState(() => cachedQAStats?.total || 0);
  const [pendingCount, setPendingCount] = useState(
    () => cachedQAStats?.pending || 0,
  );
  const [answeredCount, setAnsweredCount] = useState(
    () => cachedQAStats?.answered || 0,
  );
  // A consulta de estatísticas falhou (e os números na tela podem ser
  // velhos — ou nunca terem chegado). Enquanto verdadeiro, o filtro, o resumo
  // e os cartões não podem dizer "0", "0%" nem "0 de 0": erro não é fila vazia.
  const [statsUnavailable, setStatsUnavailable] = useState(false);

  // --- 2. REFS ---
  const { ref: viewRef } = useScrollRestoration(
    "admin-qa",
    active ?? false,
    questions.length > 0,
  );
  const firstLoadRef = useRef(true);
  const questionsLengthRef = useRef(questions.length);
  const wasOfflineRef = useRef(isOffline);
  const onQuestionEventRef = useRef<() => void>(() => {});
  const recarregarListaAtual = useRef<(silencioso?: boolean) => void>(() => {});

  const pageSize = 10;

  const leiturasEmVooRef = useRef(0);
  const rodadaStatsRef = useRef(0);
  const rodadaListaRef = useRef(0);

  // --- 3. CALLBACKS ---
  const fetchStats = useCallback(async () => {
    const rodada = ++rodadaStatsRef.current;
    const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
    leiturasEmVooRef.current += 1;
    try {
      const stats = await getQAStats();
      if (
        rodada !== rodadaStatsRef.current ||
        geracaoAdmin !== lerGeracaoDosCachesDeAdmin()
      ) {
        return;
      }
      if (stats.status === "error") {
        console.error("Error fetching QA stats:", stats.error);
        // Mantém os últimos números bons no cache, mas marca a tela:
        // apresentar zero aqui seria o defeito da "Fila Limpa" mentirosa.
        setStatsUnavailable(true);
        return;
      }
      cachedQAStats = stats;
      setTotalCount(stats.total);
      setPendingCount(stats.pending);
      setAnsweredCount(stats.answered);
      setStatsUnavailable(false);
    } catch (error) {
      if (
        rodada !== rodadaStatsRef.current ||
        geracaoAdmin !== lerGeracaoDosCachesDeAdmin()
      ) {
        return;
      }
      console.error("Error fetching QA stats:", error);
      setStatsUnavailable(true);
    } finally {
      leiturasEmVooRef.current -= 1;
    }
  }, [getQAStats]);

  // Como em Avaliações, voltar ao mesmo filtro depois de outra consulta
  // não torna a lista anterior válida para a nova leitura.
  const chaveDaConsulta = JSON.stringify([page, filter, searchQuery]);
  const [consultaDaTela, setConsultaDaTela] = useState({
    chave: chaveDaConsulta,
  });
  if (consultaDaTela.chave !== chaveDaConsulta) {
    setConsultaDaTela({ chave: chaveDaConsulta });
  }
  const [consultaDaLista, setConsultaDaLista] = useState<
    typeof consultaDaTela | null
  >(null);
  const consultaDaListaRef = useRef<typeof consultaDaTela | null>(null);
  const listaAtual =
    consultaDaTela.chave === chaveDaConsulta &&
    consultaDaLista === consultaDaTela;
  const acoesBloqueadas =
    isOffline || isTyping || loading || !listaAtual || !!erroDaListagemAdmin;
  const recargaAdiada = useRef<typeof consultaDaTela | null>(null);

  const loadQuestions = useCallback(
    (pageToFetch: number, silent = false) => {
      const rodada = ++rodadaListaRef.current;
      const geracaoAdmin = lerGeracaoDosCachesDeAdmin();
      leiturasEmVooRef.current += 1;
      // Só uma lista já confirmada para esta consulta pode sobreviver a uma
      // falha silenciosa (mesmo contrato de AdminReviewsView).
      const releitura = silent && consultaDaListaRef.current === consultaDaTela;
      return getAllQuestions(
        pageToFetch,
        pageSize,
        filter,
        searchQuery,
        releitura,
      )
        .then((result) => {
          if (
            rodada !== rodadaListaRef.current ||
            geracaoAdmin !== lerGeracaoDosCachesDeAdmin()
          ) {
            return;
          }
          if (result && !result.falhou) {
            consultaDaListaRef.current = consultaDaTela;
            setConsultaDaLista(consultaDaTela);
            setTotalQuestions(result.total);
            const maxPage = Math.max(0, Math.ceil(result.total / pageSize) - 1);
            if (pageToFetch > maxPage) {
              setPage(maxPage);
            }
          } else if (!releitura) {
            consultaDaListaRef.current = null;
            setConsultaDaLista(null);
          }
          firstLoadRef.current = false;
        })
        .catch(() => {
          if (
            rodada === rodadaListaRef.current &&
            geracaoAdmin === lerGeracaoDosCachesDeAdmin()
          ) {
            if (!releitura) {
              consultaDaListaRef.current = null;
              setConsultaDaLista(null);
            }
            firstLoadRef.current = false;
          }
        })
        .finally(() => {
          leiturasEmVooRef.current -= 1;
        });
    },
    [getAllQuestions, pageSize, filter, searchQuery, setPage, consultaDaTela],
  );

  useRevalidarAoVoltar(
    active && !isOffline,
    () => Promise.all([loadQuestions(page, true), fetchStats()]),
    () => leiturasEmVooRef.current === 0,
  );

  useLayoutEffect(() => {
    recarregarListaAtual.current = (silencioso = true) => {
      if (isTyping) {
        recargaAdiada.current = consultaDaTela;
        return;
      }
      void loadQuestions(page, silencioso);
    };

    if (!isTyping && recargaAdiada.current) {
      const consultaAdiada = recargaAdiada.current;
      recargaAdiada.current = null;
      // Uma busca nova já terá a sua própria leitura. Se o texto voltou ao
      // que já estava aplicado, só a recarga adiada atualiza a lista.
      if (consultaAdiada === consultaDaTela) void loadQuestions(page, true);
    }
  }, [consultaDaTela, isTyping, loadQuestions, page]);

  useLayoutEffect(() => {
    onQuestionEventRef.current = () => {
      void loadQuestions(page, true);
      // Pergunta nova também mexe nos números do topo (Pendentes, Todas, %).
      void fetchStats();
    };
  }, [loadQuestions, page, fetchStats]);

  // --- 4. EFFECTS ---
  // Scroll position is handled by useScrollRestoration hook

  // Sync activeDialogQuestion when selectedQuestion changes with exit buffer
  useEffect(() => {
    if (selectedQuestion) {
      setActiveDialogQuestion(selectedQuestion);
    } else {
      const timer = setTimeout(() => {
        setActiveDialogQuestion(null);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [selectedQuestion]);

  const initialAnswerRef = useRef("");
  // Pergunta cuja mudança em outro aparelho já foi avisada: o segundo toque em
  // "Publicar resposta" publica de propósito.
  const mudancaAvisadaRef = useRef<string | null>(null);
  const enviosEmVooRef = useRef<Set<string>>(new Set());

  // Sincronizar preenchimento com selectedQuestion e resetar ao fechar
  useEffect(() => {
    mudancaAvisadaRef.current = null;
    if (selectedQuestion) {
      const isAnswered =
        selectedQuestion.answers && selectedQuestion.answers.length > 0;
      // answers vem ordenado ascendente por createdAt (useQuestions.ts) --
      // a mais recente é a última posição, não a primeira. Ver correção #2
      // da revisão da Trilha 3 (issue #100).
      const val = isAnswered
        ? (selectedQuestion.answers.at(-1)?.answer ?? "")
        : "";
      setAnswer(val);
      initialAnswerRef.current = val;
    } else {
      setAnswer("");
      initialAnswerRef.current = "";
    }
  }, [selectedQuestion]);

  // `selectedQuestion` é uma cópia da hora em que a folha abriu. Se outro
  // aparelho respondeu desde então e o campo continua intacto, ele acompanha a
  // resposta nova; campo já mexido nunca é trocado (o envio avisa antes).
  useEffect(() => {
    const aberta = formularioAtual.current.selectedQuestion;
    if (!aberta) return;
    const naLista = questions.find((q) => q.id === aberta.id);
    if (!naLista) return;
    const respostaNova = naLista.answers.at(-1)?.answer ?? "";
    if (respostaNova === initialAnswerRef.current) return;
    if (formularioAtual.current.answer === initialAnswerRef.current) {
      initialAnswerRef.current = respostaNova;
      setAnswer(respostaNova);
    }
  }, [questions]);

  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  }, [onSetDirty]);

  // Fechar a folha nunca deixa alteração pendente. Efeito à parte para não
  // refazer o preenchimento acima se `onSetDirty` mudar de identidade. Sem
  // isto, resposta publicada apagada e descartada deixava o sinal sujo:
  // `answer` já era "" e não muda, então o efeito abaixo não roda.
  useEffect(() => {
    if (!selectedQuestion) onSetDirty?.(false);
  }, [selectedQuestion, onSetDirty]);

  // Comunicar estado dirty para o roteador global
  useEffect(() => {
    onSetDirty?.(answer.trim() !== initialAnswerRef.current.trim());
  }, [answer, onSetDirty]);

  // Limpa dirty somente no unmount real (mesma fase `useEffect` do sync, com
  // deps vazias para troca de referência do callback nunca disparar `false`).
  useEffect(() => {
    return () => {
      onSetDirtyRef.current?.(false);
    };
  }, []);

  // Reset modal and overlay states when view becomes inactive to avoid focus traps and scroll lock
  useEffect(() => {
    if (!active) {
      setSelectedQuestion(null);
      setAnswer("");
      setActiveDialogQuestion(null);
      setShowHelpModal(false);
      setConfirmDeleteId(null);
      setIsSubmitting(false);
    }
  }, [active]);

  // Fetch stats (optimized: only fetch when active/mounted or on explicit action, not on pagination/search filtering)
  useEffect(() => {
    if (active) {
      fetchStats();
    }
  }, [fetchStats, refreshTrigger, active]);

  // Sync questions length ref
  useEffect(() => {
    questionsLengthRef.current = questions.length;
  }, [questions.length]);

  // Auto-refresh when coming back online
  useEffect(() => {
    if (wasOfflineRef.current && !isOffline && active) {
      toast.success("Conexão restabelecida. Atualizando dúvidas...", {
        icon: "⚡",
      });
      void loadQuestions(page, true);
      fetchStats();
    }
    wasOfflineRef.current = isOffline;
  }, [isOffline, active, page, loadQuestions, fetchStats]);

  // Load initial data
  useEffect(() => {
    if (!active) return;
    loadQuestions(page, false);
  }, [page, filter, searchQuery, active, loadQuestions]);

  // Subscribe to realtime questions updates
  useEffect(() => {
    if (!active) return;
    const unsubscribe = subscribeToQuestions(
      () => {
        onQuestionEventRef.current();
      },
      undefined,
      // Tela do painel: assina o próprio canal mesmo numa aba seguidora.
      { independenteDaLideranca: true },
    );
    return () => unsubscribe();
  }, [subscribeToQuestions, active]);

  // Chegou pelo aviso "perguntas esperando resposta": a fila pendente, sem
  // busca nem página guardadas (mesmos setters do "limpar").
  useEffect(
    () =>
      aoChegarPorAviso("admin-qa", () => {
        setFilter("pending");
        setSearchQuery("");
        setPage(0);
      }),
    [setFilter, setSearchQuery, setPage],
  );

  const handleSendAnswer = async () => {
    if (selectedQuestion && enviosEmVooRef.current.has(selectedQuestion.id)) {
      return;
    }
    if (isOffline) {
      toast.error("Você está offline", {
        description:
          "Não é possível enviar respostas sem conexão com a internet.",
      });
      return;
    }
    if (!selectedQuestion || isSubmitting) return;

    // Texto puro: o React escapa na exibição e a resposta não vai a nenhum
    // HTML (tela da loja, painel e aviso do sino), então "<P>" é só texto.
    const cleanAnswer = answer.trim();
    if (!nomeTemConteudoVisivel(cleanAnswer)) {
      toast.error("A resposta não pode ser vazia.");
      return;
    }
    if (cleanAnswer.length > TETO_DA_RESPOSTA_DA_LOJA) {
      toast.error(
        `A resposta passou de ${TETO_DA_RESPOSTA_DA_LOJA} caracteres. Encurte o texto e envie de novo.`,
      );
      return;
    }

    // A resposta mudou (ou a pergunta saiu da lista) em outro aparelho depois
    // que esta folha abriu: publicar agora apagaria a mais nova sem ninguém
    // ver. Lista que falhou ou ainda carrega não prova nada.
    if (mudancaAvisadaRef.current !== selectedQuestion.id) {
      const naLista = questions.find((q) => q.id === selectedQuestion.id);
      const mudouFora = naLista
        ? (naLista.answers.at(-1)?.answer ?? "") !== initialAnswerRef.current
        : !loading && !erroDaListagemAdmin;
      if (mudouFora) {
        mudancaAvisadaRef.current = selectedQuestion.id;
        toast.error("Esta pergunta mudou em outro aparelho.", {
          description:
            "Ela pode ter sido respondida ou excluída. Confira a lista; se ainda quiser publicar, toque em Publicar resposta de novo.",
        });
        return;
      }
    }

    const questionId = selectedQuestion.id;
    enviosEmVooRef.current.add(questionId);
    setIsSubmitting(true);
    try {
      let erroDoEnvio: unknown;
      const success = await addAnswer(
        {
          questionId,
          answer: cleanAnswer,
        },
        {
          silent: true,
          onError: (error) => {
            erroDoEnvio = error;
          },
        },
      );

      // Laudo 0109 (A-1): o hook com `silent` não toast e não lança — sem
      // este ramo, falha (rede, permissão, sessão vencida) deixava a tela
      // muda, com o diálogo aberto como se nada tivesse acontecido.
      if (!success) {
        // No estouro de rede o hook já exibiu o aviso próprio (mesmo com
        // `silent: true`): evitar dois avisos seguidos.
        if (ehConsultaSemResposta(erroDoEnvio)) {
          return;
        }
        toast.error(
          mensagemDeErroDeSessaoDoPainel(erroDoEnvio)
            ? "Sua sessão expirou ou esta conta não tem permissão para publicar a resposta. Se a resposta ainda estiver na tela, copie o texto antes de sair da conta. Entre de novo e tente publicar a resposta outra vez."
            : "Não foi possível confirmar o envio da resposta. Confira na lista antes de tentar de novo.",
        );
        return;
      }

      toast.success("Resposta enviada com sucesso!");
      setRefreshTrigger((prev) => prev + 1);
      void loadQuestions(page, true);
      // O sucesso pertence ao texto enviado, não a outro diálogo ou rascunho.
      if (
        formularioAtual.current.selectedQuestion === selectedQuestion &&
        formularioAtual.current.answer === answer
      ) {
        setSelectedQuestion(null);
        setAnswer("");
      }
    } catch (error) {
      console.error("Error answering:", error);
      toast.error("Erro ao processar resposta");
    } finally {
      enviosEmVooRef.current.delete(questionId);
      setIsSubmitting(false);
    }
  };

  const [confirmandoDescarte, setConfirmandoDescarte] = useState(false);

  // `false` quando a folha continua aberta (a pergunta de descarte, o envio em
  // andamento): é o que o Voltar do aparelho precisa saber para devolver a
  // entrada de histórico que consumiu.
  const handleCloseDialog = useCallback(() => {
    if (
      isSubmitting ||
      (selectedQuestion && enviosEmVooRef.current.has(selectedQuestion.id))
    ) {
      return false;
    }
    const isDirty = answer.trim() !== initialAnswerRef.current.trim();
    if (isDirty) {
      setConfirmandoDescarte(true);
      return false;
    }
    setSelectedQuestion(null);
  }, [answer, isSubmitting, selectedQuestion]);

  // Com texto digitado o roteador tem o aviso dele de "alterações não salvas"
  // no Voltar do aparelho. Ele não pode abrir POR CIMA da pergunta de descarte
  // da folha (que já faz esse papel, via `useVoltarFechaAFolha`): um desvio do
  // Voltar, que o App chama no lugar do aviso, deixa só a pergunta da folha.
  // O desvio em si não faz nada: quem trata o Voltar é a folha.
  const folhaComTexto =
    !!selectedQuestion && answer.trim() !== initialAnswerRef.current.trim();
  useEffect(() => {
    if (!onSetBackOverride || !folhaComTexto) return;
    onSetBackOverride(() => () => {});
    return () => onSetBackOverride(null);
  }, [folhaComTexto, onSetBackOverride]);

  const handleDelete = async (id: string) => {
    if (isOffline) {
      toast.error("Você está offline", {
        description:
          "Não é possível excluir perguntas sem conexão com a internet.",
      });
      return;
    }
    // Página que esvazia relê com o esqueleto: silenciosa, mostraria "Fila limpa"
    // com perguntas ainda pendentes.
    const sobraNaPagina = questions.length > 1;
    // `deleteQuestion`: true confirma, false falha, null é ausente/sem acesso.
    // Sem checar, "Pergunta excluída" em
    // verde aparecia mesmo quando o apagamento falhava (rede, permissão,
    // sessão vencida), e a pergunta reaparecia na lista sem explicação.
    const success = await deleteQuestion(id, { silent: true });

    if (success === null) {
      toast.info("A pergunta já foi excluída ou não está mais acessível.");
      focoPendente.current = () => tituloListaRef.current;
      setConfirmDeleteId(null);
      setRefreshTrigger((prev) => prev + 1);
      recarregarListaAtual.current(sobraNaPagina);
      return;
    }

    if (!success) {
      // Calar tambem e mentir: sem isto a lojista clicava "Sim", nada
      // acontecia, nenhum aviso aparecia e o dialogo ficava aberto. Ela
      // nao tinha como saber se falhou ou se o clique nao pegou.
      toast.error(
        "Não foi possível confirmar a exclusão da pergunta. Confira na lista antes de tentar de novo.",
      );
      focoPendente.current = () => botoesExcluir.current.get(id) ?? null;
      setConfirmDeleteId(null);
      return;
    }

    focoPendente.current = () => tituloListaRef.current;
    toast.success("Pergunta excluída");
    setConfirmDeleteId(null);
    setRefreshTrigger((prev) => prev + 1);
    recarregarListaAtual.current(sobraNaPagina);
  };

  const totalPages = Math.ceil(totalQuestions / pageSize);
  const detalhado = viewMode === "detailed";
  const buscaAtiva = searchQuery.trim().length > 0;

  // Números do filtro e do resumo: "—" quando a consulta falhou (zero seria
  // mentira) e o número de verdade quando ela respondeu.
  const numeroOuTraco = (n: number) => (statsUnavailable ? "—" : n);
  // Os chips mostram o total da loja (`getQAStats`), não o da busca. Com busca
  // ativa, qualificam-se com "(total)" no mesmo padrão de Avaliações.
  const contagemDoChip = (n: number) =>
    statsUnavailable ? "—" : buscaAtiva ? `${n} (total)` : n;

  const escolherFiltro = (novo: "pending" | "all") => {
    setFilter(novo);
    setPage(0);
  };

  const limparBusca = () => {
    setSearchQuery("");
    setPage(0);
  };

  // Loja sem nenhuma pergunta: "0% respondidas" e "0 de 0" fingem uma medida
  // onde não há base para medir. A taxa 0 do hook fica como valor neutro; é
  // a tela que decide não mostrá-la.
  const semBase = !statsUnavailable && totalCount === 0;
  const responseRate = taxaDeResposta(answeredCount, totalCount);

  const resumoNaLinha = statsUnavailable ? (
    <>
      <span className="shrink-0 text-base font-bold text-white">
        — respondidas
      </span>
      <span className="min-w-0 text-sm text-red-300">Erro ao atualizar</span>
    </>
  ) : semBase ? (
    <span className="min-w-0 text-base font-bold text-white">
      Nenhuma pergunta ainda
    </span>
  ) : (
    <>
      <span className="shrink-0 text-base font-bold tabular-nums text-white">
        {responseRate.text} respondidas
      </span>
      <BarraDeProporcao percentual={responseRate.width} />
      <span className="shrink-0 text-sm tabular-nums text-zinc-300">
        {answeredCount} de {totalCount}
      </span>
    </>
  );

  const renderSkeleton = () => (
    <div aria-busy="true" className="space-y-3">
      <span className="sr-only">Carregando…</span>
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          aria-hidden="true"
          className="h-36 animate-pulse rounded-2xl border border-solid border-admin-border bg-admin-surface"
        />
      ))}
    </div>
  );

  const renderEmptyState = () => {
    if (buscaAtiva) {
      // O filtro "Pendentes" também limita a busca: o motivo do vazio pode não
      // ser a escrita, e a saída é ver em Todas (a busca fica).
      if (filter === "pending") {
        return (
          <VazioDaLista
            icone={Search}
            titulo="Nenhuma pergunta pendente encontrada"
            frase={`Nada pendente para “${searchQuery.trim()}”. A busca olha só as pendentes: veja em Todas.`}
            acao={{
              rotulo: "Ver em Todas",
              aoClicar: () => escolherFiltro("all"),
            }}
          />
        );
      }
      return (
        <VazioDaLista
          icone={Search}
          titulo="Nenhuma pergunta encontrada"
          frase={`Nada para “${searchQuery.trim()}”. Confira a escrita ou limpe a busca.`}
          acao={{ rotulo: "Limpar busca", aoClicar: limparBusca }}
        />
      );
    }
    // Erro de estatística não é fila vazia: sem os números não dá para dizer
    // que a fila está limpa.
    if (statsUnavailable) {
      return (
        <VazioDaLista
          icone={AlertCircle}
          titulo="Não deu para confirmar a fila"
          frase="Não foi possível carregar os números agora. Confira a internet e tente de novo."
          acao={{
            rotulo: "Tentar de novo",
            aoClicar: () => {
              fetchStats();
              loadQuestions(page);
            },
          }}
        />
      );
    }
    if (filter === "pending" && !semBase) {
      return (
        <VazioDaLista
          icone={Check}
          titulo="Fila de perguntas limpa"
          frase="Todos os clientes estão bem informados e as dúvidas foram respondidas."
        />
      );
    }
    return (
      <VazioDaLista
        icone={MessageSquare}
        titulo="Nenhuma pergunta ainda"
        frase="As dúvidas que os clientes deixarem nas páginas dos produtos aparecem aqui."
      />
    );
  };

  const corDoRespondida = classeDoTexto("positivo");

  const renderQuestion = (q: Question) => {
    const isAnswered = q.answers.length > 0;
    const isConfirmingDelete = confirmDeleteId === q.id;

    return (
      <li
        key={q.id}
        className="clientes-pergunta rounded-2xl border border-solid border-admin-border bg-admin-surface p-3.5 lg:rounded-3xl lg:p-6"
      >
        <div className="flex items-start gap-3">
          <Avatar nome={q.customerName} />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 truncate text-base font-semibold text-white">
                {q.customerName}
              </p>
              {isAnswered ? (
                <span
                  className={`inline-flex shrink-0 items-center gap-1 text-sm font-semibold ${corDoRespondida}`}
                >
                  <Check aria-hidden="true" className="size-4" />
                  Respondida
                </span>
              ) : (
                <EstadoComPonto
                  tom="atencao"
                  texto="Pendente"
                  className="shrink-0 text-sm"
                />
              )}
            </div>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-zinc-300">
              <span className="shrink-0 tabular-nums">
                {dataNoFusoDaLoja(new Date(q.createdAt))}
              </span>
              {q.productName && (
                <>
                  <span aria-hidden="true">•</span>
                  <span className="min-w-0 truncate">{q.productName}</span>
                </>
              )}
            </p>
          </div>
        </div>

        <p
          className={cn(
            "mt-3 break-words text-base italic text-zinc-100",
            detalhado ? "whitespace-pre-wrap" : "line-clamp-2",
          )}
        >
          “{q.question}”
        </p>

        {detalhado && isAnswered && (
          <div className="mt-3 space-y-2">
            {q.answers.map((ans) => (
              <div
                key={ans.id}
                className="rounded-xl border border-l-[3px] border-solid border-admin-border border-l-admin-border-strong bg-admin-bg p-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-300">
                    <MessageSquare aria-hidden="true" className="size-4" />
                    Resposta da loja
                  </span>
                  <span className="text-sm tabular-nums text-zinc-400">
                    {dataNoFusoDaLoja(new Date(ans.createdAt))}
                  </span>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap break-words text-base text-zinc-100">
                  {ans.answer}
                </p>
              </div>
            ))}
          </div>
        )}

        <div className="clientes-atendimento-acoes mt-3">
          {isConfirmingDelete ? (
            <ConfirmarExclusao
              frase="Excluir esta pergunta? As respostas dela também serão apagadas. Não dá para desfazer."
              desabilitada={acoesBloqueadas}
              aoCancelar={() => {
                focoPendente.current = () =>
                  botoesExcluir.current.get(q.id) ?? null;
                setConfirmDeleteId(null);
              }}
              aoConfirmar={() => handleDelete(q.id)}
            />
          ) : (
            <div className="flex items-center gap-2">
              {/* Reabre a folha pré-preenchida; o handleSendAnswer chama a
                  mesma RPC answer_question_atomic, que faz upsert por
                  question_id (issue #100). Não há botão para APAGAR só a
                  resposta — ficou fora do escopo da #100 por decisão da
                  trilha (migration 20260812000000). */}
              <button
                type="button"
                disabled={acoesBloqueadas}
                aria-label={`${isAnswered ? "Editar resposta" : "Responder"} a ${q.customerName}`}
                onClick={() => setSelectedQuestion(q)}
                className={cn(
                  BOTAO_NEUTRO,
                  "min-w-0 flex-1 lg:min-w-48 lg:flex-none",
                )}
              >
                <MessageSquare aria-hidden="true" className="size-4" />
                {isAnswered ? "Editar resposta" : "Responder"}
              </button>
              <button
                type="button"
                disabled={acoesBloqueadas}
                onClick={() => setConfirmDeleteId(q.id)}
                ref={(botao) => {
                  if (botao) botoesExcluir.current.set(q.id, botao);
                  else botoesExcluir.current.delete(q.id);
                }}
                aria-label={`Excluir pergunta de ${q.customerName}`}
                title="Excluir pergunta"
                className={BOTAO_DE_ICONE_EXCLUIR}
              >
                <Trash2 aria-hidden="true" className="size-5" />
              </button>
            </div>
          )}
        </div>
      </li>
    );
  };

  const renderContent = () => {
    if (loading && questions.length === 0) {
      return renderSkeleton();
    }

    if (questions.length === 0) {
      // Lista que falhou ao carregar não é fila vazia: o aviso com "Tentar de
      // novo" (acima da lista) já diz o que houve.
      return erroDaListagemAdmin ? null : renderEmptyState();
    }

    return (
      <ul
        className={cn(
          "clientes-perguntas-lista space-y-3 transition-opacity duration-300 lg:space-y-0",
          loading && "pointer-events-none opacity-50",
        )}
      >
        {questions.map(renderQuestion)}
      </ul>
    );
  };

  return (
    <div
      ref={viewRef}
      className="clientes-atendimento h-auto bg-admin-bg pb-admin text-zinc-100 lg:pb-12"
    >
      {/* O título da tela continua existindo para o leitor de tela (h1), mas
          some da vista: o alternador logo abaixo já diz "Perguntas". */}
      <div className="clientes-atendimento-titulo sr-only">
        <AdminPageHeader titulo={NOMES_DO_PAINEL["admin-qa"]} />
        <h2 ref={tituloListaRef} tabIndex={-1} className="sr-only">
          Lista de perguntas
        </h2>
      </div>

      <div className="clientes-atendimento-faixa mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-3 lg:max-w-none lg:gap-4 lg:px-6 lg:pt-6 xl:grid xl:grid-cols-2 xl:gap-6 xl:[&>div:first-child]:col-span-2 xl:[&>section]:col-span-2">
        {/* Perguntas e Avaliações dividem uma porta só (Clientes): o
            alternador leva de uma à outra, e a ajuda mora ao lado. */}
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <AlternadorDeTelas atual="admin-qa" onNavigate={onNavigate} />
          </div>
          <button
            type="button"
            onClick={() => setShowHelpModal(true)}
            className="group flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full active:scale-95"
            title="Guia das perguntas e ajuda"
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
          id="qa-search"
          rotulo="Buscar perguntas"
          placeholder="Buscar por cliente ou pergunta..."
          valor={searchQuery}
          aoMudar={(val) => {
            setSearchQuery(val);
            setPage(0);
          }}
          aoDigitar={setIsTyping}
          buscando={loading || isTyping}
          detalhado={detalhado}
          aoTrocarModo={() =>
            setViewMode((prev) =>
              prev === "detailed" ? "compact" : "detailed",
            )
          }
        />

        <FiltroEmSegmentos
          rotulo="Filtrar perguntas"
          valor={filter}
          aoEscolher={escolherFiltro}
          opcoes={[
            {
              valor: "pending",
              rotulo: "Pendentes",
              contagem: contagemDoChip(pendingCount),
              tomDaContagem:
                !statsUnavailable && pendingCount > 0 ? "atencao" : undefined,
            },
            {
              valor: "all",
              rotulo: "Todas",
              contagem: contagemDoChip(totalCount),
            },
          ]}
        />

        <ResumoRecolhivel
          nome="Resumo das perguntas"
          colunas={3}
          linha={resumoNaLinha}
        >
          <CartaoDeNumero
            rotulo={
              <EstadoComPonto
                tom={
                  !statsUnavailable && pendingCount > 0 ? "atencao" : "neutro"
                }
                texto="Pendentes"
                className="font-medium"
              />
            }
            valor={numeroOuTraco(pendingCount)}
            rodape={statsUnavailable ? "Erro ao atualizar" : "a responder"}
          />
          <CartaoDeNumero
            rotulo="Respondidas"
            valor={statsUnavailable ? "—" : responseRate.text}
            extra={
              statsUnavailable || semBase ? undefined : (
                <BarraDeProporcao percentual={responseRate.width} />
              )
            }
            rodape={
              statsUnavailable
                ? "Não foi possível carregar agora"
                : semBase
                  ? "nenhuma pergunta ainda"
                  : `${answeredCount} de ${totalCount}`
            }
          />
          <CartaoDeNumero
            rotulo="Total"
            valor={numeroOuTraco(totalCount)}
            rodape={statsUnavailable ? "Erro ao atualizar" : "desde o início"}
          />
        </ResumoRecolhivel>
        {/* O quarto cartão ("Conversão Comercial") saiu: nunca teve métrica
            real (PAINEL-16 já o tinha deixado sem valor). */}
      </div>

      <main className="clientes-atendimento-faixa mx-auto mt-4 w-full max-w-3xl px-4 lg:mt-6 lg:max-w-none lg:px-6">
        {isOffline && (
          <div className="mb-3">
            <AvisoDeProblema>
              Sem conexão. Responder e excluir voltam quando a internet voltar.
            </AvisoDeProblema>
          </div>
        )}

        {erroDaListagemAdmin && (
          <div className="mb-3">
            <AvisoDeProblema
              acao={
                <button
                  type="button"
                  onClick={() => {
                    void loadQuestions(page);
                    if (statsUnavailable) void fetchStats();
                  }}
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

        {renderContent()}

        {!loading && !erroDaListagemAdmin && totalPages > 1 && (
          <Paginador
            pagina={page}
            totalDePaginas={totalPages}
            aoMudar={(nova, origem) => {
              setPage(nova);
              rolarAoTopo(origem);
            }}
          />
        )}
      </main>

      {/* Folha de resposta: sobe de baixo e respeita o teclado do celular. */}
      <FolhaDeResposta
        aberta={!!selectedQuestion}
        aoFechar={handleCloseDialog}
        cliente={activeDialogQuestion?.customerName ?? ""}
        produto={activeDialogQuestion?.productName}
        pergunta={activeDialogQuestion?.question ?? ""}
        resposta={answer}
        editando={!!activeDialogQuestion?.answers.length}
        aoMudarResposta={setAnswer}
        aoPublicar={handleSendAnswer}
        enviando={isSubmitting}
        semConexao={isOffline}
        perguntandoDescarte={confirmandoDescarte}
        aoContinuarEditando={() => setConfirmandoDescarte(false)}
        aoDescartar={() => {
          setSelectedQuestion(null);
          setConfirmandoDescarte(false);
        }}
      />

      {/* Modal de Ajuda */}
      <AdminHelpModal
        fecharAoVoltar
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Como funcionam as perguntas"
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-zinc-300">
            Aqui você responde as dúvidas que os clientes deixam na página dos
            produtos, sem precisar de conversa ao vivo. Responder essas dúvidas
            ajuda a vender mais.
          </p>

          <div className="space-y-3">
            <h4 className="border-l-2 border-solid border-admin-border-strong pl-2 text-[11px] font-black uppercase tracking-wider text-zinc-300">
              Fluxo Operacional
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <MessageSquare aria-hidden="true" className="size-4" />
                  Dúvidas Pendentes
                </div>
                <p className="text-sm text-zinc-300">
                  Questões enviadas por compradores em potencial sobre um
                  produto específico (especificações, compatibilidade, prazos).
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Send aria-hidden="true" className="size-4" />
                  Resposta Oficial
                </div>
                <p className="text-sm text-zinc-300">
                  A pergunta já aparece para todos assim que o cliente a envia.
                  A sua resposta aparece junto dela na hora, para quem tiver a
                  mesma dúvida.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Trash2 aria-hidden="true" className="size-4" />
                  Exclusão Preventiva
                </div>
                <p className="text-sm text-zinc-300">
                  Se a dúvida contiver linguagem ofensiva, links externos
                  maliciosos ou for spam, você pode excluí-la de forma
                  permanente.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-solid border-admin-border bg-admin-surface p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Check aria-hidden="true" className="size-4" />
                  Filtros Rápidos
                </div>
                <p className="text-sm text-zinc-300">
                  Você pode filtrar para ver apenas perguntas pendentes de
                  resposta, facilitando o fluxo de atendimento diário.
                </p>
              </div>
            </div>
          </div>
        </div>
      </AdminHelpModal>
    </div>
  );
});
