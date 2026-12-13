import { GuardaDosAvisosDoAparelho } from "@/components/admin/GuardaDosAvisosDoAparelho";
import { EstadoDeOperacaoProvider } from "@/components/admin/PontoDeOperacao";
import { useTemaDoPainelNaRaiz } from "@/components/admin/temaDoPainel";
import {
  ContextoDaBarra,
  useBarraAcoplada,
} from "@/components/layouts/AcaoDaBarra";
import { ConexaoDoPainel } from "@/components/layouts/ConexaoDoPainel";
import { IlhaDeAtualizacao } from "@/components/pwa/IlhaDeAtualizacao";
import { Button } from "@/components/ui/button";
import { buildIdentity } from "@/config/buildIdentity";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useAnalytics } from "@/hooks/useAnalytics";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { useConnectionDiagnostics } from "@/hooks/useOnlineStatus";
import { useOrders } from "@/hooks/useOrders";
import { prefetchPainelInicio } from "@/hooks/usePainelInicio";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { useProducts } from "@/hooks/useProducts";
import {
  isViewTransitionSupported,
  useViewTransition,
} from "@/hooks/useViewTransition";
import { pedirPedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";
import { FILTRO_POSTGREST_AVALIACAO_PARA_ATENDER } from "@/lib/avaliacoes-para-atender";
import { contarDesistenciasDoPainel } from "@/lib/desistencias-do-painel";
import { contagemDe, lerListaAdmin } from "@/lib/devolucao";
import { marcarEscapeSintetico } from "@/lib/escape-sintetico";
import { imagemRedimensionada, usarImagemOriginal } from "@/lib/imageUrl";
import {
  INICIO_HISTORICO_CATEGORIAS,
  fimDoDiaUtcCategorias,
} from "@/lib/intervalo-categorias";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { pedirNovoBanner } from "@/lib/novo-banner-pendente";
import { contarPagosDepoisDoCancelamento } from "@/lib/pagos-depois-do-cancelamento";
import {
  FILTRO_POSTGREST_PARA_PREPARAR,
  STATUS_PARA_PREPARAR,
} from "@/lib/pedidos-para-preparar";
import {
  contarDevolucoesAFazer,
  contarDinheiroADevolver,
  contarProdutosParaVoltar,
  contarReembolsosParados,
} from "@/lib/pendencias-do-painel";
import {
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { primeiraLetra } from "@/lib/primeira-letra";
import {
  aguardarSaidaDoCanal,
  registrarSaidaDoCanal,
  temSaidaDoCanalEmCurso,
} from "@/lib/realtime-saidas";
import { contarRecebimentosPorMarcar } from "@/lib/recebimentos-por-marcar";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import {
  prefetchCouponsData,
  prefetchCustomersData,
  prefetchQAData,
  prefetchReviewsData,
} from "@/utils/admin_cache";
import { haptic } from "@/utils/haptic";
import { paiDaTelaDoAdmin } from "@/utils/pai-da-tela-do-admin";
import { avancarTrilha, origemDaTrilha } from "@/utils/trilha-do-painel";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Layers,
  Lock,
  Package,
  Plus,
  ScanBarcode,
  Settings,
  ShoppingBag,
  Store,
  TriangleAlert,
  UserRound,
  Users,
  WifiOff,
} from "lucide-react";
import React from "react";

import "./admin-barra-lateral.css";
import "./admin-perfil-no-topo.css";
import "./temas-do-painel.css";
import "./temas-do-painel-cores.css";

/**
 * Pedidos que ainda exigem ação do lojista — alias de `STATUS_PARA_PREPARAR`
 * (`src/lib/pedidos-para-preparar.ts`), mesmo nome e valor de antes para
 * quem já importava daqui.
 *
 * Achado 10 da auditoria de 20/08/2026: o crachá desta barra e o cartão de
 * Pedidos contavam coisas diferentes e discordavam na tela. Onda F do painel
 * simples (F2): a lista de status sozinha ainda contava o PIX/cartão que
 * espera a CLIENTE pagar; o crachá agora aplica a regra inteira de
 * `painel_inicio` (status + `FILTRO_POSTGREST_PARA_PREPARAR`) — o mesmo
 * número do "Pedidos para preparar" do Início.
 */
export const STATUS_PEDIDOS_COM_ACAO_PENDENTE = STATUS_PARA_PREPARAR;

/**
 * Retentativa automática quando a rodada de contagens FALHA — sem ela, a
 * bolinha vermelha acesa por dúvida (`naoConseguiuConferirAvisos`) não
 * apaga sozinha numa aba do painel aberta em primeiro plano, numa loja sem
 * movimento: nenhum dos gatilhos existentes (troca de foco, tempo real,
 * volta da internet) dispara ali, e não há intervalo nenhum rodando.
 *
 * Só agenda quando a ÚLTIMA rodada falhou — rodada que deu certo não agenda
 * nada, senão troca-se um defeito por consumo de rede e bateria em toda aba
 * aberta. Recuo exponencial (4s, 8s, 16s) e teto de 3 tentativas: depois
 * disso o sino continua aceso, mas para de bater na rede sozinho — o
 * próximo gatilho natural (foco, tempo real, broadcast) resolve.
 */
const RETENTATIVA_BASE_MS = 4000;
const RETENTATIVA_MAX_TENTATIVAS = 3;

/** Quanto o sino espera CADA contagem antes de tratá-la como "não consegui
 * conferir" (o mesmo prazo por fonte da tela de Avisos). */
const PRAZO_DA_CONTAGEM_DO_SINO_MS = 15_000;

const CANAL_PEDIDOS_DO_SINO = "admin-layout-orders-badge";
const CANAL_PERGUNTAS_DO_SINO = "admin-layout-questions-badge";

const ABA_ATIVA = "text-white";
const ICONE_ABA_ATIVA = "border-admin-gold text-admin-gold";
const TRACO_ABA_ATIVA =
  "absolute left-1/2 top-0 h-[3px] w-5 -translate-x-1/2 rounded-full bg-admin-gold";
const BOTAO_ABA_INFERIOR =
  "relative flex h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[22px] transition-[color,transform] active:scale-95";

interface AdminLayoutProps {
  children: React.ReactNode;
  currentView: View;
  onNavigate: (view: View) => void;
  onBack?: () => void;
}

function LogoDaBarraDoPainel({
  logoUrl,
  iniciais,
}: Readonly<{ logoUrl: string; iniciais: string }>) {
  const [indisponivel, setIndisponivel] = React.useState(false);
  const src = /\.svg(\?|$)/i.test(logoUrl)
    ? logoUrl
    : imagemRedimensionada(logoUrl, { width: 240, quality: 80 });

  return (
    <span aria-hidden="true" className="admin-lateral-monograma">
      {src && !indisponivel ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={(event) => {
            if (
              src !== logoUrl &&
              usarImagemOriginal(event.currentTarget, logoUrl)
            ) {
              return;
            }
            setIndisponivel(true);
          }}
        />
      ) : (
        iniciais
      )}
    </span>
  );
}

/**
 * A leitura da contagem sai ANTES de a assinatura confirmar (a conexão ainda
 * está abrindo). Um pedido que entra entre a leitura e a confirmação não chega
 * nem pela consulta nem pelo tempo real: a bolinha ficava apagada até outro
 * gatilho. Por isso a PRIMEIRA confirmação (`SUBSCRIBED`) de cada canal, e a de
 * cada reconexão depois de uma queda, pedem UMA releitura. Confirmação
 * repetida sem queda no meio não pede nada.
 */
function aoMudarOStatusDoCanal(nome: string, reler: () => void) {
  let leituraAnteriorAConfirmacao = true;
  return (status: string, err?: any) => {
    if (status === "SUBSCRIBED") {
      if (leituraAnteriorAConfirmacao) {
        leituraAnteriorAConfirmacao = false;
        reler();
      }
    } else if (
      status === "CHANNEL_ERROR" ||
      status === "TIMED_OUT" ||
      status === "CLOSED"
    ) {
      leituraAnteriorAConfirmacao = true;
    }
    if (status !== "CHANNEL_ERROR") return;
    const errMessage = err?.message || (typeof err === "string" ? err : "");
    if (errMessage.includes("1000") || errMessage.includes("normal")) {
      console.log(
        `[AdminLayout] ${nome} badge channel closed normally (socket closed: 1000)`,
      );
    } else if (errMessage.includes("1006") || errMessage.includes("abnormal")) {
      console.warn(
        `[AdminLayout] ${nome} badge channel abnormally closed (socket closed: 1006). SDK will auto-reconnect.`,
      );
    } else {
      console.error(
        `[AdminLayout] ${nome} badge channel error:`,
        err?.message || err,
      );
    }
  };
}

export function AdminLayout({
  children,
  currentView,
  onNavigate,
  onBack,
}: AdminLayoutProps) {
  const { config } = useStore();
  const { isSupported: isTransitionSupported } = useViewTransition();
  const { prefetchView } = usePrefetchOnHover();
  const { fetchExecutiveSummary, fetchCategoryAnalytics } = useAnalytics();
  const { loadProducts } = useProducts({ autoFetch: false });
  const { loadOrders } = useOrders(false, true);

  // `admin-mode` + o tema escolhido (Escuro/Claro/Confortável) na <html>, antes da
  // primeira pintura; ao sair do painel os dois saem (a vitrine nunca os recebe).
  useTemaDoPainelNaRaiz();

  // O editor de banner avisa quando está aberto (AdminBannersView): enquanto
  // estiver, o botão "Novo Banner" da barra some (a pessoa já está criando um).
  const [editorDeBannerAberto, setEditorDeBannerAberto] = React.useState(false);
  React.useEffect(() => {
    const aoMudar = (e: Event) =>
      setEditorDeBannerAberto(
        (e as CustomEvent<{ open?: boolean }>).detail?.open === true,
      );
    window.addEventListener("admin:banner-dialog-state", aoMudar);
    return () =>
      window.removeEventListener("admin:banner-dialog-state", aoMudar);
  }, []);

  const [pendingOrdersCount, setPendingOrdersCount] = React.useState(0);
  const [pendingQuestionsCount, setPendingQuestionsCount] = React.useState(0);
  const [pendingReviewsCount, setPendingReviewsCount] = React.useState(0);
  const [devolucoesSolicitadasCount, setDevolucoesSolicitadasCount] =
    React.useState(0);
  const [desistenciasCount, setDesistenciasCount] = React.useState(0);
  // Pedidos de privacidade (exclusão de conta, correção de e-mail) que a loja
  // ainda não respondeu: têm prazo legal de 15 dias, então também acendem o sino.
  const [privacidadeAbertosCount, setPrivacidadeAbertosCount] =
    React.useState(0);
  const [recebimentosPorMarcarCount, setRecebimentosPorMarcarCount] =
    React.useState(0);
  // Pedido cancelado cujo pagamento chegou depois (`pago_apos_expirar`): há
  // dinheiro a devolver, e a varredura que cancelou não deixa histórico.
  const [pagosDepoisDoCancelamentoCount, setPagosDepoisDoCancelamentoCount] =
    React.useState(0);
  // Pendências sem prazo de validade (`@/lib/pendencias-do-painel`): reembolso
  // parado, devolução a fazer, produto por voltar e dinheiro a devolver.
  const [pendenciasSemPrazo, setPendenciasSemPrazo] = React.useState<
    Record<string, number>
  >({});
  // Defeito medido em 25/08/2026: quando uma das consultas abaixo
  // falhava, a contagem dela ficava parada em 0 e o sino apagava — a mesma
  // tela de "nada pendente". Este estado guarda o terceiro caso, que nao e'
  // nem "tem pendencia" nem "nao tem": e' "nao consegui conferir". Ele zera
  // sozinho a cada nova rodada de `fetchInitialCounts` que der certo.
  const [naoConseguiuConferirAvisos, setNaoConseguiuConferirAvisos] =
    React.useState(false);

  // O corte dos recebimentos por marcar (janela do prazo de devolução, em dias
  // de calendário da loja) avança à meia-noite e nada pedia a recontagem por
  // passagem do tempo: a bolinha seguia com o pedido que acabou de sair da
  // janela. A virada do dia pede o mesmo `admin:recontar-avisos` que a lista de
  // Notificações e o sino já ouvem (um só, agrupado pelo sino). Aba escondida
  // não bate na rede: a volta ao foco já reconta tudo com o corte novo.
  const diaDeHoje = useDiaDeSaoPaulo();
  const diaDaUltimaContagem = React.useRef(diaDeHoje);
  React.useEffect(() => {
    if (diaDaUltimaContagem.current === diaDeHoje) return;
    diaDaUltimaContagem.current = diaDeHoje;
    if (document.visibilityState === "visible") {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    }
  }, [diaDeHoje]);

  React.useEffect(() => {
    let isMounted = true;
    let ordersChannel: any = null;
    let questionsChannel: any = null;
    let encerrarAssinaturas = () => {};
    // Geração de assinatura deste efeito: se esconder/desmontar enquanto
    // aguarda a saída em curso no módulo (`realtime-saidas.ts`), a retomada
    // obsoleta é descartada sem reabrir canal em aba escondida ou desmontada.
    let geracaoDaAssinatura = 0;
    // Numero da rodada corrente. Sem ele, a rodada VELHA que termina por
    // ULTIMO vence — inclusive escrevendo o veredito velho (falhou) por
    // cima do veredito novo (deu certo). Mesmo padrao de
    // `useAvisosDoLojista.ts:152-158`, que existe pelo mesmo motivo medido
    // la: duas rodadas em voo ao mesmo tempo, quatro gatilhos que podem
    // disparar `fetchInitialCounts` (visivel, realtime de pedidos, realtime
    // de perguntas/respostas, volta da internet) e agora um quinto (a
    // retentativa abaixo).
    let rodadaAtual = 0;
    // Estado da retentativa automatica (ressalva 1). Vive aqui, e nao em
    // `React.useRef`, pelo mesmo motivo de `isMounted`: reinicia sozinho
    // quando o efeito inteiro reinicia (desmontagem), que e o
    // comportamento certo — uma nova rodada de assinaturas comeca um novo
    // ciclo de retentativa do zero.
    let tentativaDeRetentativa = 0;
    let timeoutDeRetentativa: ReturnType<typeof setTimeout> | null = null;
    // C4 (laudo novos-ângulos 01/09): uma rajada de eventos de pedido
    // (import, reconciliação, vários pagamentos) chamava fetchInitialCounts
    // — consultas de contagem — UMA VEZ POR EVENTO. A coalescência agenda a
    // primeira conferência e absorve as demais da janela: rajada inteira
    // custa UMA conferência. Montagem e retorno de foco continuam
    // imediatos (quem acabou de abrir/voltar precisa do número agora).
    const ATRASO_COALESCENCIA_BADGES_MS = 1000;
    let timerDeConferencia: ReturnType<typeof setTimeout> | null = null;
    const pedirConferenciaDeAvisos = () => {
      if (timerDeConferencia) return;
      timerDeConferencia = setTimeout(() => {
        timerDeConferencia = null;
        if (isMounted) {
          fetchInitialCounts();
        }
      }, ATRASO_COALESCENCIA_BADGES_MS);
    };

    // O ultimo numero que cada fonte do sino devolveu. Serve so para saber se uma
    // releitura TROUXE um numero diferente: se trouxe, a lista da tela de
    // Notificacoes (que le por conta propria) precisa reler tambem, senao ela
    // diz "Tudo em dia" com a bolinha acesa. A primeira leitura de cada fonte so
    // grava (a lista acabou de nascer e le sozinha).
    const ultimasContagens = new Map<string, number>();
    // Um pulso do tempo real (pedido/pergunta/resposta mudou no banco) pede a
    // releitura da lista mesmo que os NUMEROS fiquem iguais: trocar uma
    // pendencia por outra (A foi para entrega, B entrou antes da recontagem)
    // mantem o sino em 1 e a lista velha, sem o B. Segue o agrupamento de 1 s:
    // a rajada toda vira UMA conferencia e UMA releitura. Quem consome e' o
    // fim da conferencia que vale (a rodada atropelada nao perde o pedido).
    let relerListaNaProximaConferencia = false;
    let conferenciaAnteriorFalhou = false;
    const aoChegarPulsoDoTempoReal = () => {
      relerListaNaProximaConferencia = true;
      pedirConferenciaDeAvisos();
    };

    const fetchInitialCounts = async () => {
      const rodada = ++rodadaAtual;
      let algumNumeroMudou = false;
      const anotarContagem = (fonte: string, valor: number) => {
        const antes = ultimasContagens.get(fonte);
        if (antes !== undefined && antes !== valor) algumNumeroMudou = true;
        ultimasContagens.set(fonte, valor);
      };
      // Só esta rodada pode gravar estado: se uma rodada mais nova já
      // começou (ou o componente saiu), o veredito desta aqui chegou
      // atrasado e não vale mais nada.
      const podeGravar = () => isMounted && rodada === rodadaAtual;

      // Desconhecido nunca e' sucesso: se alguma das consultas falhar,
      // o sino tem que acender por causa da duvida, mesmo que as contagens
      // que DERAM certo estejam todas zeradas. `falhouAlgumaConsulta` comeca
      // limpo a cada rodada — uma rodada nova que der tudo certo apaga o
      // aviso de falha da rodada anterior.
      let falhouAlgumaConsulta = false;
      try {
        // As fontes são independentes: saem JUNTAS (no 3G a fila somava uma ida
        // e volta por fonte). Cada uma trata o próprio erro e só marca
        // `falhouAlgumaConsulta`; uma que lança não apaga as outras.
        const fontes: Array<() => Promise<void>> = [
          // Pedidos para preparar — a regra de `painel_inicio`: status aberto
          // e pagamento que não espera a cliente (onda F, F2).
          async () => {
            const { count: ordersCount, error: ordersErr } = await supabase
              .from("marketplace_orders")
              .select("*", { count: "exact", head: true })
              .in("status", STATUS_PEDIDOS_COM_ACAO_PENDENTE)
              .or(FILTRO_POSTGREST_PARA_PREPARAR);

            if (ordersErr) {
              falhouAlgumaConsulta = true;
            } else if (ordersCount !== null && podeGravar()) {
              setPendingOrdersCount(ordersCount);
              anotarContagem("pedidos", ordersCount);
            }
          },

          // Fetch pending questions count
          async () => {
            const { data: qData, error: qErr } = await (supabase.rpc as any)(
              "get_admin_questions_paged",
              {
                p_search: "",
                p_filter: "pending",
                p_page: 0,
                p_page_size: 1,
              },
            );

            if (qErr) {
              falhouAlgumaConsulta = true;
            } else if (qData && podeGravar()) {
              setPendingQuestionsCount(qData.total_count || 0);
              anotarContagem("perguntas", qData.total_count || 0);
            }
          },

          // Avaliação sem resposta OU aguardando aprovação também acende o
          // sino: ela entra na lista da tela de Notificações e é trabalho
          // parado esperando pelo lojista. O filtro é o mesmo de
          // `useAvisosDoLojista` (`@/lib/avaliacoes-para-atender`) — duas
          // contagens diferentes para a mesma pergunta seria pior que nenhuma.
          async () => {
            const { count: reviewsCount, error: reviewsErr } = await supabase
              .from("reviews")
              .select("*", { count: "exact", head: true })
              .or(FILTRO_POSTGREST_AVALIACAO_PARA_ATENDER);

            if (reviewsErr) {
              falhouAlgumaConsulta = true;
            } else if (reviewsCount !== null && podeGravar()) {
              setPendingReviewsCount(reviewsCount);
              anotarContagem("avaliacoes", reviewsCount);
            }
          },

          // Mesmo critério da lista em useAvisosDoLojista: só solicitada
          // aguarda a resposta da loja. A contagem vem inteira, sem depender
          // da página retornada. Resposta inválida também é falha da fonte.
          async () => {
            const { data: devolucoesData, error: devolucoesErr } =
              await supabase.rpc("admin_devolucoes_listar", {
                p_status: "solicitada",
                p_limite: 1,
              });
            const devolucoes = lerListaAdmin(devolucoesData);
            if (devolucoesErr || !devolucoes) {
              falhouAlgumaConsulta = true;
            } else if (podeGravar()) {
              const solicitadas = contagemDe(devolucoes.contagem, "solicitada");
              setDevolucoesSolicitadasCount(solicitadas);
              anotarContagem("devolucoes", solicitadas);
            }
          },

          // Mesma contagem da lista do sino, sem pedir nenhum contato.
          async () => {
            const total = await contarDesistenciasDoPainel();
            if (podeGravar()) {
              setDesistenciasCount(total);
              anotarContagem("desistencias", total);
            }
          },

          // Mesmo critério da lista em useAvisosDoLojista: só `aberto` espera
          // a loja. Resposta sem número (nem erro) é falha da fonte, nunca
          // "zero": o prazo legal corre e a dúvida acende o sino como nas
          // outras fontes.
          async () => {
            const { count: privacidadeCount, error: privacidadeErr } =
              await supabase
                .from("pedidos_de_privacidade")
                .select("id", { count: "exact", head: true })
                .eq("situacao", "aberto");
            if (privacidadeErr || typeof privacidadeCount !== "number") {
              falhouAlgumaConsulta = true;
            } else if (podeGravar()) {
              setPrivacidadeAbertosCount(privacidadeCount);
              anotarContagem("privacidade", privacidadeCount);
            }
          },

          // Pedido entregue, pago na entrega, sem recebimento marcado
          // (14/10): a cliente nao consegue pedir devolucao ate a lojista
          // marcar, entao acende o sino. A MESMA regra da lista
          // (`useAvisosDoLojista`), lida de `@/lib/recebimentos-por-marcar` —
          // duas contagens diferentes para a mesma pergunta seria pior que
          // nenhuma.
          async () => {
            const recebimentosCount = await contarRecebimentosPorMarcar();
            if (podeGravar()) {
              setRecebimentosPorMarcarCount(recebimentosCount);
              anotarContagem("recebimentos", recebimentosCount);
            }
          },

          // Pedido cancelado com pagamento que chegou depois: a MESMA regra
          // da lista (`@/lib/pagos-depois-do-cancelamento`). Some quando a
          // devolução sai (o pagamento vira `estornado`).
          async () => {
            const pagosDepoisCount = await contarPagosDepoisDoCancelamento();
            if (podeGravar()) {
              setPagosDepoisDoCancelamentoCount(pagosDepoisCount);
              anotarContagem("pagos_depois", pagosDepoisCount);
            }
          },

          // Pendências que só somem quando resolvidas: as MESMAS leituras da
          // lista e do "Para fazer" (`@/lib/pendencias-do-painel`).
          ...(
            [
              ["reembolsos_parados", contarReembolsosParados],
              ["devolucoes_a_fazer", contarDevolucoesAFazer],
              ["produtos_a_voltar", contarProdutosParaVoltar],
              ["dinheiro_a_devolver", contarDinheiroADevolver],
            ] as const
          ).map(([fonte, contar]) => async () => {
            const total = await contar();
            if (podeGravar()) {
              setPendenciasSemPrazo((antes) => ({ ...antes, [fonte]: total }));
              anotarContagem(fonte, total);
            }
          }),
        ];

        // Prazo por consulta: rede "pendurada" conecta e nao responde, e sem
        // ele uma so consulta parada segurava o veredito (e a retentativa)
        // para sempre. Estourou = rejeitada = `falhouAlgumaConsulta`.
        const resultados = await Promise.allSettled(
          fontes.map((consultar) =>
            aguardarComPrazo(consultar(), PRAZO_DA_CONTAGEM_DO_SINO_MS, () =>
              erroDeConsultaSemResposta(),
            ),
          ),
        );
        for (const resultado of resultados) {
          if (resultado.status === "rejected") {
            console.error(
              "[AdminLayout] Error fetching initial counts:",
              resultado.reason,
            );
            falhouAlgumaConsulta = true;
          }
        }
      } catch (err) {
        console.error("[AdminLayout] Error fetching initial counts:", err);
        falhouAlgumaConsulta = true;
      } finally {
        if (podeGravar()) {
          setNaoConseguiuConferirAvisos(falhouAlgumaConsulta);
          // Na falha, o sino preserva os números, mas a lista pode perder
          // itens. Ao recuperar, pede uma releitura mesmo sem mudar o total.
          const recuperou = conferenciaAnteriorFalhou && !falhouAlgumaConsulta;
          conferenciaAnteriorFalhou = falhouAlgumaConsulta;
          if (algumNumeroMudou || relerListaNaProximaConferencia || recuperou) {
            relerListaNaProximaConferencia = false;
            window.dispatchEvent(new Event("admin:sino-mudou"));
          }

          if (timeoutDeRetentativa) {
            clearTimeout(timeoutDeRetentativa);
            timeoutDeRetentativa = null;
          }

          if (falhouAlgumaConsulta) {
            if (tentativaDeRetentativa < RETENTATIVA_MAX_TENTATIVAS) {
              const tentativa = tentativaDeRetentativa;
              tentativaDeRetentativa = tentativa + 1;
              const atraso = RETENTATIVA_BASE_MS * 2 ** tentativa;
              timeoutDeRetentativa = setTimeout(() => {
                timeoutDeRetentativa = null;
                if (isMounted) {
                  fetchInitialCounts();
                }
              }, atraso);
            }
          } else {
            tentativaDeRetentativa = 0;
          }
        }
      }
    };

    // `reviews` e `devolucoes` compartilham o mesmo canal já existente
    // (`CANAL_PERGUNTAS_DO_SINO`), sem abrir canal novo por tela e fechando ao
    // esconder/sair. O que não emite em tempo real também é revalidado no foco
    // e na visibilidade.
    const subscribe = () => {
      if (ordersChannel || questionsChannel) return; // already subscribed
      const geracao = ++geracaoDaAssinatura;

      const abrir = () => {
        if (
          !isMounted ||
          geracao !== geracaoDaAssinatura ||
          document.visibilityState !== "visible" ||
          ordersChannel ||
          questionsChannel
        ) {
          return;
        }
        // Recheca caso outra saída tenha entrado enquanto aguardava.
        if (
          temSaidaDoCanalEmCurso(CANAL_PEDIDOS_DO_SINO) ||
          temSaidaDoCanalEmCurso(CANAL_PERGUNTAS_DO_SINO)
        ) {
          void Promise.all([
            aguardarSaidaDoCanal(CANAL_PEDIDOS_DO_SINO),
            aguardarSaidaDoCanal(CANAL_PERGUNTAS_DO_SINO),
          ]).then(abrir);
          return;
        }

        // Callback de um canal removido não agenda nada na aba escondida.
        let assinaturasAtivas = true;
        const aoReconectar = () => {
          if (
            isMounted &&
            assinaturasAtivas &&
            document.visibilityState === "visible"
          ) {
            relerListaNaProximaConferencia = true;
            pedirConferenciaDeAvisos();
          }
        };
        encerrarAssinaturas = () => {
          assinaturasAtivas = false;
        };

        // Toda aba VISÍVEL do painel assina os próprios canais. Antes só a aba
        // "líder" assinava e as outras esperavam um aviso por BroadcastChannel:
        // se a líder era uma aba da vitrine ou estava escondida, a bolinha do
        // painel que a lojista estava olhando ficava parada. O preço é um par
        // de canais por aba visível; aba escondida fecha os dela (unsubscribe).
        const canalPedidos = supabase
          .channel(CANAL_PEDIDOS_DO_SINO)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "marketplace_orders" },
            aoChegarPulsoDoTempoReal,
          );
        canalPedidos.subscribe(aoMudarOStatusDoCanal("Orders", aoReconectar));
        ordersChannel = canalPedidos;

        const canalPerguntas = supabase
          .channel(CANAL_PERGUNTAS_DO_SINO)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "questions" },
            aoChegarPulsoDoTempoReal,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "answers" },
            aoChegarPulsoDoTempoReal,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "reviews" },
            aoChegarPulsoDoTempoReal,
          );
        canalPerguntas.subscribe(
          aoMudarOStatusDoCanal("Questions", aoReconectar),
        );
        questionsChannel = canalPerguntas;
      };

      // Voltou à aba (ou desmontou e remontou o painel) antes de o servidor
      // confirmar a saída dos canais anteriores: `supabase.channel(nome)`
      // devolveria o canal ANTIGO (ainda saindo) e `.subscribe()` não faria
      // nada. Espera as saídas pendentes no módulo e só então assina.
      if (
        temSaidaDoCanalEmCurso(CANAL_PEDIDOS_DO_SINO) ||
        temSaidaDoCanalEmCurso(CANAL_PERGUNTAS_DO_SINO)
      ) {
        void Promise.all([
          aguardarSaidaDoCanal(CANAL_PEDIDOS_DO_SINO),
          aguardarSaidaDoCanal(CANAL_PERGUNTAS_DO_SINO),
        ]).then(abrir);
        return;
      }

      abrir();
    };

    const unsubscribe = () => {
      geracaoDaAssinatura += 1;
      encerrarAssinaturas();
      if (ordersChannel) {
        void registrarSaidaDoCanal(CANAL_PEDIDOS_DO_SINO, ordersChannel);
        ordersChannel = null;
      }
      if (questionsChannel) {
        void registrarSaidaDoCanal(CANAL_PERGUNTAS_DO_SINO, questionsChannel);
        questionsChannel = null;
      }
    };

    let ultimoVisivelEm = 0;
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        ultimoVisivelEm = Date.now();
        fetchInitialCounts();
        subscribe();
      } else {
        unsubscribe();
        // Aba escondida não bate na rede: o que estava armado (contagem
        // agrupada, retentativas) fica para quando ela voltar ao foco, onde
        // `fetchInitialCounts` reconta tudo de uma vez.
        if (timeoutDeRetentativa) {
          clearTimeout(timeoutDeRetentativa);
          timeoutDeRetentativa = null;
        }
        if (timerDeConferencia) {
          clearTimeout(timerDeConferencia);
          timerDeConferencia = null;
        }
        // A lista relê sozinha quando a aba volta ao foco.
        relerListaNaProximaConferencia = false;
      }
    };

    // Initial fetch and subscribe if visible
    if (document.visibilityState === "visible") {
      fetchInitialCounts();
      subscribe();
    }

    // Voltou a internet com o painel aberto: o selo diz "Sincronizado", então
    // a bolinha tem que ser recontada (eventos perdidos na queda não voltam).
    // Só com a aba visível — aba escondida não bate na rede; ela reconta
    // sozinha quando voltar ao foco (`handleVisibility`).
    const aoVoltarAInternet = () => {
      if (document.visibilityState === "visible") pedirConferenciaDeAvisos();
    };
    // Alternar entre janelas no computador/tablet dispara `focus` sem trocar
    // `visibilityState`: revalida o sino (devoluções, avaliações etc.), sem
    // duplicar o `visibilitychange` que acabou de disparar na volta ao app.
    const aoFocar = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - ultimoVisivelEm >= 250
      ) {
        pedirConferenciaDeAvisos();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", aoFocar);
    window.addEventListener("online", aoVoltarAInternet);
    // A lojista salvou outro prazo de devolução: o corte do sino muda.
    window.addEventListener("admin:recontar-avisos", pedirConferenciaDeAvisos);

    return () => {
      isMounted = false;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", aoFocar);
      window.removeEventListener("online", aoVoltarAInternet);
      window.removeEventListener(
        "admin:recontar-avisos",
        pedirConferenciaDeAvisos,
      );
      unsubscribe();
      if (timeoutDeRetentativa) {
        clearTimeout(timeoutDeRetentativa);
        timeoutDeRetentativa = null;
      }
      if (timerDeConferencia) {
        clearTimeout(timerDeConferencia);
        timerDeConferencia = null;
      }
    };
  }, []);

  const handleHoverTab = React.useCallback(
    (view: string) => {
      if (
        view === currentView ||
        (view === "admin-dashboard" && currentView === "admin") ||
        (view === "admin" && currentView === "admin-dashboard")
      ) {
        return;
      }
      prefetchView(view);
      if (view === "admin-dashboard" || view === "admin") {
        // O Início lê `painel_inicio` (+ assinatura); o dashboard de
        // métricas que ele era foi para a Visão geral do CRM (26/09/2026).
        prefetchPainelInicio();
      } else if (view === "admin-crm") {
        fetchExecutiveSummary(false).catch(() => {});
        fetchCategoryAnalytics(
          INICIO_HISTORICO_CATEGORIAS,
          fimDoDiaUtcCategorias(),
          false,
        ).catch(() => {});
      } else if (view === "admin-products") {
        loadProducts(0, 12, { silent: true }).catch(() => {});
        prefetchView("admin-coupons");
        prefetchView("admin-shipping");
        prefetchCouponsData().catch(() => {});
      } else if (view === "admin-orders") {
        loadOrders(0, 12, "all", "", "", "", true).catch(() => {});
        prefetchView("admin-reviews");
        prefetchView("admin-qa");
        prefetchReviewsData().catch(() => {});
        prefetchQAData().catch(() => {});
      } else if (view === "admin-customers") {
        prefetchCustomersData().catch(() => {});
      } else if (view === "admin-settings") {
        // No longer prefetch coupons, banners, reviews, or QA from settings view
      }
    },
    [
      currentView,
      prefetchView,
      fetchExecutiveSummary,
      fetchCategoryAnalytics,
      loadProducts,
      loadOrders,
    ],
  );

  const hoverTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const handleMouseEnter = React.useCallback(
    (view: string, isImmediate = false) => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }

      if (isImmediate) {
        handleHoverTab(view);
        return;
      }

      hoverTimerRef.current = setTimeout(() => {
        handleHoverTab(view);
        hoverTimerRef.current = null;
      }, 250);
    },
    [handleHoverTab],
  );

  const handleMouseLeave = React.useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => {
    return () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    // Close any open Radix UI dropdowns/popovers/dialogs on view transitions
    // by dispatching Escape key event to window/document/activeElement.
    // We use a small timeout to let the view transition and focus change settle.
    const timer = setTimeout(() => {
      console.debug(
        `[AdminLayout] currentView changed to: ${currentView}. Dispatching Escape events after timeout...`,
      );
      const dispatchEscape = (target: any, name: string) => {
        if (!target) return;
        const escapeEvent = new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
        });
        marcarEscapeSintetico(escapeEvent);
        target.dispatchEvent(escapeEvent);
        console.debug(`[AdminLayout] Dispatched Escape to: ${name}`);
      };

      dispatchEscape(document.activeElement, "activeElement");
      dispatchEscape(document, "document");
      dispatchEscape(window, "window");
    }, 50);

    return () => clearTimeout(timer);
  }, [currentView]);

  const navegarPelaAba = (view: View) => {
    haptic.light();
    // A tela consome o recado ao abrir; tocar a aba já ativa só rola ao topo.
    if (
      view === "admin-orders" &&
      currentView !== view &&
      pendingOrdersCount > 0
    ) {
      pedirPedidosSemFiltroAntigo();
    }
    onNavigate(view);
  };

  const navItems = [
    {
      icon: Store,
      label: "Início",
      view: "admin-dashboard",
      cor: "text-[#91ABFF] bg-[#91ABFF]/10 border-[#91ABFF]/20",
    },
    {
      icon: Package,
      label: "Pedidos",
      view: "admin-orders",
      cor: "text-[#C4A7FF] bg-[#C4A7FF]/10 border-[#C4A7FF]/20",
    },
    {
      icon: ShoppingBag,
      label: "Produtos",
      view: "admin-products",
      cor: "text-[#FFA1C6] bg-[#FFA1C6]/10 border-[#FFA1C6]/20",
    },
    {
      icon: Users,
      label: "Clientes",
      view: "admin-customers",
      cor: "text-[#6DE0CF] bg-[#6DE0CF]/10 border-[#6DE0CF]/20",
    },
    {
      icon: Settings,
      label: "Ajustes",
      view: "admin-settings",
      cor: "text-[#75DBFF] bg-[#75DBFF]/10 border-[#75DBFF]/20",
    },
  ];

  /**
   * Para onde o sino do cabeçalho leva: sempre a tela de Notificações, onde
   * os avisos ficam listados. Não há escolha de destino aqui de propósito —
   * o sino é a porta da tela, e quem decide o que olhar primeiro é o lojista
   * lendo a lista, não um `if` adivinhando qual alerta ele quis ver.
   */
  const notificationBellTarget: View = "admin-notifications";

  /**
   * O indicador do sino acende quando ha algo esperando pelo lojista — OU
   * quando o app nao conseguiu conferir se ha. `naoConseguiuConferirAvisos`
   * entra aqui pelo mesmo motivo da tela de Notificacoes (AdminNotifications
   * View) nunca mostrar "Tudo em dia" com uma fonte caida: falha e "nada
   * pendente" nao podem parecer a mesma tela, senao o lojista nao tem motivo
   * nenhum para abrir o sino e descobrir o pedido que estava esperando.
   *
   * Uma constante so, e nao a condicao repetida em cada porta: sao dois
   * lugares que levam a mesma tela (o sino do celular e a barra lateral do
   * computador), e duas copias da mesma regra e' onde elas divergem depois.
   */
  const temAvisoNoSino =
    naoConseguiuConferirAvisos ||
    pendingOrdersCount > 0 ||
    pendingQuestionsCount > 0 ||
    pendingReviewsCount > 0 ||
    devolucoesSolicitadasCount > 0 ||
    desistenciasCount > 0 ||
    privacidadeAbertosCount > 0 ||
    recebimentosPorMarcarCount > 0 ||
    pagosDepoisDoCancelamentoCount > 0 ||
    Object.values(pendenciasSemPrazo).some((total) => total > 0);

  // A bolinha é `aria-hidden`: sem isto o leitor de tela ouve "Notificações"
  // igual com pedido esperando e com nada. Só avisos CONFIRMADOS entram no
  // nome — a dúvida (`naoConseguiuConferirAvisos`) fica no `title` dela.
  const nomeDoSino =
    temAvisoNoSino && !naoConseguiuConferirAvisos
      ? "Notificações, há avisos para conferir"
      : "Notificações";

  const { isOffline, latency, quality } = useConnectionDiagnostics();
  const [showSyncFlash, setShowSyncFlash] = React.useState(false);
  const prevOfflineRef = React.useRef(isOffline);
  // Lida DENTRO do efeito, sem entrar nas deps: sair de "sem internet" para
  // "lenta" não sincronizou nada — o flash "Sincronizado" só vale para a volta
  // a uma conexão que responde.
  const qualityRef = React.useRef(quality);
  qualityRef.current = quality;

  React.useEffect(() => {
    if (prevOfflineRef.current && !isOffline && qualityRef.current !== "slow") {
      setShowSyncFlash(true);
      const timer = setTimeout(() => {
        setShowSyncFlash(false);
      }, 4000);
      return () => clearTimeout(timer);
    }
    // O efeito reexecutou sem ligar o flash de novo (caiu outra vez, ou voltou
    // lenta): o limpador acima já cancelou o desligamento do flash anterior,
    // então desliga aqui — senão o selo ficaria preso em "Sincronizado".
    setShowSyncFlash(false);
    prevOfflineRef.current = isOffline;
  }, [isOffline]);

  const [isKeyboardOpen, setIsKeyboardOpen] = React.useState(false);
  const [isStandalone, setIsStandalone] = React.useState(false);
  const [visualBottomOffset, setVisualBottomOffset] = React.useState(0);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mediaQuery =
      window.location.search.includes("standalone") ||
      window.matchMedia("(display-mode: standalone)");
    const checkStandalone = () => {
      setIsStandalone(
        window.location.search.includes("standalone") ||
          (typeof mediaQuery === "object" && mediaQuery.matches) ||
          (window.navigator as any).standalone === true,
      );
    };
    checkStandalone();
    if (typeof mediaQuery === "object" && mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", checkStandalone);
      return () => mediaQuery.removeEventListener("change", checkStandalone);
    }
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) {
      setVisualBottomOffset(isStandalone ? 0 : 56);
      return;
    }

    const updateOffset = () => {
      const layoutHeight = window.innerHeight;
      const visualBottom = viewport.offsetTop + viewport.height;
      const offset = Math.max(0, layoutHeight - visualBottom);

      // Only apply offsets under 150px to filter out keyboard height
      if (offset > 0 && offset < 150) {
        setVisualBottomOffset(offset);
      } else {
        setVisualBottomOffset(0);
      }
    };

    viewport.addEventListener("resize", updateOffset);
    viewport.addEventListener("scroll", updateOffset);
    window.addEventListener("resize", updateOffset);
    updateOffset();

    return () => {
      viewport.removeEventListener("resize", updateOffset);
      viewport.removeEventListener("scroll", updateOffset);
      window.removeEventListener("resize", updateOffset);
    };
  }, [isStandalone]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;

    let rafId: number;
    const handleResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const activeEl = document.activeElement;
        const isInputActive =
          activeEl &&
          ((activeEl.tagName === "INPUT" &&
            ![
              "button",
              "submit",
              "checkbox",
              "radio",
              "file",
              "image",
              "range",
              "hidden",
            ].includes(activeEl.getAttribute("type") || "")) ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.getAttribute("contenteditable") === "true");
        const keyboardActive =
          isInputActive && viewport.height < window.innerHeight * 0.85;
        setIsKeyboardOpen(!!keyboardActive);
      });
    };

    viewport.addEventListener("resize", handleResize);
    return () => {
      cancelAnimationFrame(rafId);
      viewport.removeEventListener("resize", handleResize);
    };
  }, []);

  const isOrderDetailsSubView =
    currentView === "admin-orders" &&
    typeof globalThis !== "undefined" &&
    globalThis.location &&
    new URLSearchParams(globalThis.location.search).has("id");

  // Guarda DE ONDE a pessoa veio até `currentView`, para o botão "Voltar" de
  // "admin-push", "admin-notifications" e "admin-whatsapp-config" saber a
  // porta por onde ela entrou (sidebar, menu do cliente, banner, sino...) em
  // vez de um pai fixo.
  //
  // A origem NÃO é "a tela anterior a cada troca": isso gravava origem também
  // quando a troca era um Voltar, e Avisar clientes <-> Notificações viravam
  // origem uma da outra, num laço sem saída (dono, 22/10/2026). A trilha de
  // `trilha-do-painel.ts` trata a troca para a tela anterior como VOLTA e não
  // grava nada — vale igual para o botão do topo e para o Voltar do celular.
  //
  // `origemDaView` fica em estado, não em ref: `getParentView` é chamado
  // durante a renderização (aqui embaixo, e dentro dos dois `navItems.map`
  // da sidebar), e a regra `react-hooks/refs` do eslint proíbe ler
  // `ref.current` em render — só em efeito ou handler. O `useRef` da trilha
  // fica isolado dentro do próprio `useEffect`, nunca lido em render.
  const [origemDaView, setOrigemDaView] = React.useState<View | null>(null);
  const trilhaRef = React.useRef<readonly View[]>([currentView]);
  React.useEffect(() => {
    const proxima = avancarTrilha(trilhaRef.current, currentView);
    if (proxima !== trilhaRef.current) {
      trilhaRef.current = proxima;
      setOrigemDaView(origemDaTrilha(proxima));
    }
  }, [currentView]);

  const getParentView = (view: View): View | "profile" =>
    paiDaTelaDoAdmin(view, origemDaView, !!isOrderDetailsSubView);

  const parentView = getParentView(currentView);
  const estaNasNotificacoes =
    currentView === notificationBellTarget ||
    parentView === notificationBellTarget;
  const isSubView = parentView !== "profile" || isOrderDetailsSubView;
  const estaNoInicio =
    currentView === "admin" || currentView === "admin-dashboard";
  // As abas sem um pai no painel voltam ao Início no desktop, não ao Perfil.
  const destinoDoVoltarDesktop =
    parentView === "profile" ? "admin-dashboard" : parentView;
  const voltarPara = (destino: View) => {
    haptic.light();
    if (onBack) {
      onBack();
    } else {
      onNavigate(destino);
    }
  };

  useDocumentMeta({
    title: `${Object.hasOwn(NOMES_DO_PAINEL, currentView) ? NOMES_DO_PAINEL[currentView as keyof typeof NOMES_DO_PAINEL] : "Painel"} | ${nomeDaLoja(config)}`,
    names: { description: "Sistema de navegação unificada e operação." },
    properties: { "og:title": `${nomeDaLoja(config)} Admin` },
  });

  // Missão 06 (C3): a medição de conexão fica AQUI (uma instância só) e é
  // compartilhada com as telas via provider — o PontoDeOperacao delas consome
  // este estado em vez de abrir fetch de latência próprio.
  const estadoDeOperacao = React.useMemo(
    () => ({ isOffline, quality, latency, showSyncFlash }),
    [isOffline, quality, latency, showSyncFlash],
  );

  const barraAcoplada = useBarraAcoplada();
  const lojaDaBarra = nomeDaLoja(config);
  const logoDaBarra = config.logoUrl?.trim() || buildIdentity.localUrls.header;
  const nomesDaLoja = lojaDaBarra.trim().split(/\s+/);
  const iniciaisDaLoja =
    nomesDaLoja.length > 1
      ? primeiraLetra(nomesDaLoja[0]) + primeiraLetra(nomesDaLoja.at(-1))
      : primeiraLetra(nomesDaLoja[0], 2, "L");

  return React.createElement(
    ContextoDaBarra.Provider,
    { value: barraAcoplada },
    <div
      className="flex size-full flex-col overflow-hidden bg-admin-bg font-sans text-zinc-50 lg:flex-row"
      style={
        {
          // iPhone instalado: o app desenha por baixo da barra de status/notch
          // (`black-translucent`); sem esta folga o cabeçalho do painel ficava
          // por baixo dela. Vale 0 fora disso.
          paddingTop: "var(--safe-area-top)",
          "--admin-prateleira-altura": `${barraAcoplada.altura}px`,
          "--admin-tab-pb": isStandalone
            ? "calc(6.25rem + var(--admin-prateleira-altura, 0px) + var(--safe-area-bottom-fixed, env(safe-area-inset-bottom, 0px)))"
            : `calc(6.25rem + var(--admin-prateleira-altura, 0px) + ${visualBottomOffset}px + var(--safe-area-bottom-fixed, env(safe-area-inset-bottom, 0px)))`,
        } as React.CSSProperties
      }
    >
      {/* No computador, os mesmos destinos e estados ficam na lateral. */}
      <aside
        className="admin-barra-lateral z-50 hidden w-64 shrink-0 flex-col overflow-hidden border-r border-admin-border bg-admin-surface lg:flex"
        style={
          {
            viewTransitionName: isViewTransitionSupported
              ? "admin-sidebar"
              : undefined,
          } as React.CSSProperties
        }
      >
        <div className="admin-lateral-corpo">
          <div className="admin-lateral-identidade">
            <LogoDaBarraDoPainel
              key={logoDaBarra}
              logoUrl={logoDaBarra}
              iniciais={iniciaisDaLoja}
            />
            <div className="min-w-0">
              <p className="admin-lateral-loja">{lojaDaBarra}</p>
              <p className="admin-lateral-papel">Painel administrativo</p>
            </div>
          </div>
          <nav aria-label="Navegação do painel" className="admin-lateral-nav">
            <p aria-hidden="true" className="admin-lateral-secao">
              Operação
            </p>
            <button
              type="button"
              aria-label="Vender"
              aria-current={currentView === "admin-pdv" ? "page" : undefined}
              onClick={() => {
                haptic.light();
                onNavigate("admin-pdv" as View);
              }}
              onMouseEnter={() => handleMouseEnter("admin-pdv")}
              onMouseLeave={handleMouseLeave}
              onTouchStart={() => handleMouseEnter("admin-pdv", true)}
              className="admin-lateral-vender"
            >
              <ScanBarcode aria-hidden="true" />
              <span>Vender</span>
              <ArrowRight aria-hidden="true" className="admin-lateral-seta" />
            </button>
            <button
              type="button"
              aria-label={nomeDoSino}
              aria-current={estaNasNotificacoes ? "page" : undefined}
              data-falha={naoConseguiuConferirAvisos ? "" : undefined}
              title={
                naoConseguiuConferirAvisos
                  ? "Falha ao conferir avisos"
                  : undefined
              }
              onClick={() => {
                haptic.light();
                onNavigate(notificationBellTarget);
              }}
              onMouseEnter={() => handleMouseEnter(notificationBellTarget)}
              onMouseLeave={handleMouseLeave}
              className="admin-lateral-notificacoes"
            >
              <Bell aria-hidden="true" />
              <span>Notificações</span>
              {temAvisoNoSino && (
                <span aria-hidden="true" className="admin-lateral-aviso" />
              )}
            </button>
            <p aria-hidden="true" className="admin-lateral-secao">
              Navegação
            </p>
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                !estaNasNotificacoes &&
                (currentView === item.view ||
                  (item.view === "admin-dashboard" &&
                    currentView === "admin") ||
                  (parentView === item.view && currentView !== "admin-pdv"));
              return (
                <button
                  key={item.view}
                  type="button"
                  aria-current={isActive ? "page" : undefined}
                  aria-label={
                    item.view === "admin-orders" && pendingOrdersCount > 0
                      ? `${item.label}, ${pendingOrdersCount} para preparar`
                      : item.label
                  }
                  onClick={() => navegarPelaAba(item.view as View)}
                  onMouseEnter={() => handleMouseEnter(item.view)}
                  onMouseLeave={handleMouseLeave}
                  onTouchStart={() => handleMouseEnter(item.view, true)}
                  className="admin-lateral-aba"
                >
                  <Icon aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.view === "admin-orders" && pendingOrdersCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="admin-lateral-pendencias"
                    >
                      {pendingOrdersCount > 99 ? "99+" : pendingOrdersCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
        <footer className="admin-lateral-rodape">
          <ConexaoDoPainel estado={estadoDeOperacao} />
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              haptic.light();
              onNavigate("profile");
            }}
            className="admin-lateral-perfil"
          >
            <UserRound aria-hidden="true" />
            Voltar ao perfil
          </Button>
        </footer>
      </aside>

      {/* Main Area Wrapper */}
      <div className="relative flex h-full flex-1 flex-col overflow-hidden">
        {/* Navegação compacta no celular; ilha também no desktop.
            Fundo SÓLIDO e sem blur: é `sticky` e
            a lista rola por baixo dele (mesmo caso da barra inferior); com
            95% + blur o texto de baixo ainda se lia atrás dos títulos. */}
        <header
          className="sticky top-0 z-50 flex-shrink-0 border-b border-admin-border bg-admin-nav px-4 py-0 shadow-md min-[360px]:px-5 lg:border-0 lg:shadow-none"
          style={
            {
              viewTransitionName: isViewTransitionSupported
                ? "admin-header"
                : undefined,
            } as React.CSSProperties
          }
        >
          {!estaNoInicio && (
            <div className="admin-voltar-desktop">
              <Button
                variant="ghost"
                onClick={() => voltarPara(destinoDoVoltarDesktop)}
                onMouseEnter={() => handleMouseEnter(destinoDoVoltarDesktop)}
                onMouseLeave={handleMouseLeave}
                className="flex min-h-11 w-fit gap-1.5 rounded-xl border border-solid border-admin-border-strong bg-admin-raised px-3 text-sm font-semibold hover:bg-admin-hover has-[>svg]:px-3"
              >
                <ArrowLeft aria-hidden="true" className="size-5" />
                Voltar
              </Button>
            </div>
          )}
          <div className="mx-auto max-w-7xl lg:hidden">
            <div className="flex items-center gap-2 py-2.5 min-[360px]:gap-3">
              <Button
                variant="ghost"
                onClick={() => voltarPara(parentView)}
                onMouseEnter={() => handleMouseEnter(parentView)}
                onMouseLeave={handleMouseLeave}
                className="min-h-11 min-w-11 shrink-0 gap-1.5 rounded-2xl border border-solid border-admin-border-strong bg-admin-raised px-3 text-[15px] font-semibold text-foreground hover:bg-admin-hover min-[360px]:gap-2 min-[360px]:px-3.5 min-[360px]:text-base"
              >
                <ArrowLeft aria-hidden="true" className="size-5" />
                {isSubView ? "Voltar" : "Perfil"}
              </Button>
              <ConexaoDoPainel
                key={currentView}
                estado={estadoDeOperacao}
                nome={nomeDaLoja(config)}
              />
              <Button
                variant="ghost"
                size="icon"
                aria-label={nomeDoSino}
                title={
                  naoConseguiuConferirAvisos
                    ? "Falha ao conferir avisos"
                    : temAvisoNoSino
                      ? "Há avisos para conferir"
                      : "Notificações"
                }
                className={cn(
                  "relative size-11 min-h-11 min-w-11 shrink-0 rounded-full border border-solid p-0 active:scale-95",
                  naoConseguiuConferirAvisos
                    ? "border-red-300 bg-admin-raised text-red-400"
                    : "border-admin-border-strong bg-admin-raised text-foreground",
                )}
                onClick={() => {
                  haptic.light();
                  onNavigate(notificationBellTarget);
                }}
                onMouseEnter={() => handleMouseEnter(notificationBellTarget)}
                onMouseLeave={handleMouseLeave}
              >
                <Bell aria-hidden="true" className="size-5 fill-current" />
                {temAvisoNoSino && (
                  <span
                    aria-hidden="true"
                    className={
                      naoConseguiuConferirAvisos
                        ? "absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#B82243] px-1 text-xs font-bold text-white"
                        : "absolute right-0.5 top-0 size-2.5 animate-pulse rounded-full bg-red-500 ring-2 ring-admin-nav"
                    }
                  >
                    {naoConseguiuConferirAvisos ? "!" : null}
                  </span>
                )}
              </Button>
            </div>

            {/* Row 2: Coupled Sub-Header Bar (Admin Banners) */}
            {currentView === "admin-banners" && (
              <div className="border-t border-admin-border py-2">
                <div className="flex min-h-11 items-center justify-between gap-3">
                  <h1 className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">
                    {NOMES_DO_PAINEL["admin-banners"]}
                  </h1>

                  {!editorDeBannerAberto && (
                    <button
                      type="button"
                      disabled={isOffline}
                      aria-describedby={
                        isOffline ? "motivo-banner-offline" : undefined
                      }
                      onClick={() => {
                        haptic.light();
                        pedirNovoBanner();
                      }}
                      className={cn(
                        "flex h-11 min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-bold transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-admin-nav",
                        isOffline
                          ? "border border-solid border-admin-border-strong bg-admin-raised text-muted-foreground"
                          : "bg-foreground text-background hover:opacity-90",
                      )}
                    >
                      {isOffline ? (
                        <Lock aria-hidden="true" className="size-4 shrink-0" />
                      ) : (
                        <Plus aria-hidden="true" className="size-4 shrink-0" />
                      )}
                      <span>
                        {isOffline ? "Indisponível offline" : "Novo banner"}
                      </span>
                    </button>
                  )}
                </div>
                {isOffline && !editorDeBannerAberto && (
                  <p
                    id="motivo-banner-offline"
                    className="mt-1 text-xs text-muted-foreground"
                  >
                    Disponível quando a conexão retornar.
                  </p>
                )}
              </div>
            )}

            {/* Row 2: Coupled Sub-Header Bar (Admin Carousels) */}
            {currentView === "admin-carousels" && (
              <div className="flex min-h-11 items-center gap-2 border-t border-admin-border py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-solid border-admin-border-strong bg-admin-raised text-foreground">
                    <Layers className="size-3" />
                  </div>
                  <h1 className="min-w-0 break-words text-sm font-semibold text-foreground">
                    {NOMES_DO_PAINEL["admin-carousels"]}
                  </h1>
                </div>
              </div>
            )}
          </div>
          {/* Sobreposta abaixo dos controles: não desloca a venda em curso.
              O z local fica abaixo das folhas; só a pílula recebe ponteiro. */}
          <div className="pointer-events-none absolute inset-x-0 top-full z-[100] flex min-w-0 justify-center">
            <IlhaDeAtualizacao
              variante="painel"
              className="pointer-events-auto mt-1"
            />
          </div>
        </header>

        {isOffline && (
          <div
            role="alert"
            className="z-40 mx-5 my-2 flex shrink-0 items-start gap-3 rounded-2xl border border-rose-300/20 bg-[#2B151D] p-3 text-xs leading-relaxed text-[#F5C1CC] lg:mx-auto lg:w-[calc(100%-2.5rem)] lg:max-w-[77.5rem]"
          >
            <WifiOff
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-[#FFA1B0]"
            />
            <p>
              <strong className="block">Conexão perdida.</strong> Criação,
              edição e exclusão de dados estão temporariamente bloqueadas.
            </p>
          </div>
        )}
        {naoConseguiuConferirAvisos && currentView !== "admin-pdv" && (
          // Na venda em curso a faixa não empurra a tela (mesma regra da ilha de atualização).
          <div
            role="status"
            className="mx-5 my-2 flex shrink-0 flex-wrap items-center gap-3 rounded-2xl border border-rose-300/20 bg-[#2B151D] p-3 text-xs text-[#F5C1CC] lg:mx-auto lg:w-[calc(100%-2.5rem)] lg:max-w-[77.5rem]"
          >
            <TriangleAlert
              aria-hidden="true"
              className="size-5 shrink-0 text-[#FFA1B0]"
            />
            <div className="min-w-0 flex-1 basis-32">
              <p className="font-semibold">Falha ao conferir avisos</p>
              <p className="mt-1">Contagem atual não confirmada.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                haptic.light();
                onNavigate(notificationBellTarget);
              }}
              className="min-h-11 rounded-xl border border-admin-border-strong bg-admin-raised px-4 font-semibold text-zinc-50"
            >
              Ver avisos
            </button>
          </div>
        )}
        {/* Mantém os avisos de pedido novo vivos em qualquer aba do painel e
            mostra uma faixa discreta se o aparelho ficar mudo após falha. */}
        <GuardaDosAvisosDoAparelho currentView={currentView} />

        {/* Main Content Area */}
        <main
          id="conteudo-do-painel"
          tabIndex={-1}
          className="w-full flex-1 overflow-x-hidden bg-admin-bg"
          style={
            {
              viewTransitionName: isViewTransitionSupported
                ? "admin-content"
                : undefined,
            } as React.CSSProperties
          }
        >
          <EstadoDeOperacaoProvider value={estadoDeOperacao}>
            <div className="relative mx-auto flex size-full max-w-7xl flex-col overflow-x-hidden py-0">
              {(() => {
                // Using isTransitionSupported from parent scope

                if (isTransitionSupported) {
                  return (
                    <div key="admin-content-wrapper" className="size-full">
                      {children}
                    </div>
                  );
                }
                return (
                  <AnimatePresence mode="wait">
                    <motion.div
                      key="admin-content-wrapper-motion"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{
                        type: "spring",
                        stiffness: 380,
                        damping: 30,
                      }}
                      className="size-full"
                    >
                      {children}
                    </motion.div>
                  </AnimatePresence>
                );
              })()}
            </div>
          </EstadoDeOperacaoProvider>
        </main>

        {/* Floating Bottom Navigation - Mobile Only */}
        <AnimatePresence>
          {currentView.startsWith("admin") && !isKeyboardOpen && (
            <motion.nav
              initial={{ y: 120, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 120, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 28 }}
              aria-label="Navegação inferior do painel"
              className="fixed inset-x-5 z-[60] mx-auto max-w-lg rounded-[2rem] border border-admin-border-strong bg-admin-nav shadow-[0_12px_28px_rgba(0,0,0,0.6)] lg:hidden"
              style={
                {
                  bottom: `calc(0.75rem + ${visualBottomOffset}px + var(--safe-area-bottom-fixed, env(safe-area-inset-bottom, 0px)) * 0.5)`,
                  viewTransitionName: isViewTransitionSupported
                    ? "admin-bottom-nav"
                    : undefined,
                } as React.CSSProperties
              }
            >
              <div
                ref={barraAcoplada.receberPrateleira}
                role="group"
                aria-label="Ações da tela"
                className="admin-prateleira"
              />
              <div className="flex h-16 items-center p-1.5" data-admin-abas>
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const parentView = getParentView(currentView);
                  // O pai da venda continua valendo para Voltar, sem marcar Início.
                  const isActive =
                    currentView === item.view ||
                    (item.view === "admin-dashboard" &&
                      currentView === "admin") ||
                    (parentView === item.view && currentView !== "admin-pdv");
                  return (
                    <button
                      key={item.view}
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      aria-label={
                        item.view === "admin-orders" && pendingOrdersCount > 0
                          ? `${item.label}, ${pendingOrdersCount} para preparar`
                          : item.label
                      }
                      onClick={() => navegarPelaAba(item.view as View)}
                      onMouseEnter={() => handleMouseEnter(item.view)}
                      onMouseLeave={handleMouseLeave}
                      onTouchStart={() => handleMouseEnter(item.view, true)}
                      className={cn(
                        BOTAO_ABA_INFERIOR,
                        isActive
                          ? ABA_ATIVA
                          : "text-[#A1A1AD] hover:text-white",
                      )}
                    >
                      {isActive && (
                        <span aria-hidden="true" className={TRACO_ABA_ATIVA} />
                      )}
                      <span
                        className={cn(
                          "flex size-6 items-center justify-center rounded-lg border",
                          isActive ? ICONE_ABA_ATIVA : item.cor,
                        )}
                      >
                        <Icon aria-hidden="true" className="size-[18px]" />
                      </span>
                      <span
                        className={cn(
                          "max-w-full truncate text-center text-[11px] leading-3",
                          isActive ? "font-bold" : "font-medium",
                        )}
                      >
                        {item.label}
                      </span>
                      {item.view === "admin-orders" &&
                        pendingOrdersCount > 0 && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-2 right-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#B82243] px-1 text-[11px] font-bold text-white ring-2 ring-admin-nav"
                          >
                            {pendingOrdersCount > 99
                              ? "99+"
                              : pendingOrdersCount}
                          </span>
                        )}
                    </button>
                  );
                })}
                {/* Ação separada das cinco abas; rótulo sempre visível. */}
                <button
                  type="button"
                  aria-current={
                    currentView === "admin-pdv" ? "page" : undefined
                  }
                  onClick={() => {
                    haptic.light();
                    onNavigate("admin-pdv" as View);
                  }}
                  onMouseEnter={() => handleMouseEnter("admin-pdv")}
                  onMouseLeave={handleMouseLeave}
                  onTouchStart={() => handleMouseEnter("admin-pdv", true)}
                  aria-label="Vender"
                  className={cn(
                    BOTAO_ABA_INFERIOR,
                    currentView === "admin-pdv"
                      ? ABA_ATIVA
                      : "text-[#A1A1AD] hover:text-white",
                  )}
                >
                  {currentView === "admin-pdv" && (
                    <span aria-hidden="true" className={TRACO_ABA_ATIVA} />
                  )}
                  <span
                    className={cn(
                      "flex size-6 items-center justify-center rounded-lg border",
                      currentView === "admin-pdv"
                        ? ICONE_ABA_ATIVA
                        : "border-emerald-400/20 bg-emerald-400/10 text-emerald-400",
                    )}
                  >
                    <ScanBarcode aria-hidden="true" className="size-[18px]" />
                  </span>
                  <span
                    className={cn(
                      "max-w-full truncate text-center text-[11px] leading-3",
                      currentView === "admin-pdv" ? "font-bold" : "font-medium",
                    )}
                  >
                    Vender
                  </span>
                </button>
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </div>
    </div>,
  );
}
