import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useAvisosDoLojista } from "@/hooks/useAvisosDoLojista";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { pedirPedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";
import { pedirDevolucoesSolicitadas } from "@/lib/aviso-leva-a-devolucoes-solicitadas";
import { pedirPainelDeCancelados } from "@/lib/aviso-leva-aos-cancelados";
import {
  PASSOS_PARA_INSTALAR_NO_IOS,
  ehAparelhoDaApple,
  estaComoAppInstalado,
  passosParaLiberarOsAvisos,
  situacaoDosAvisos,
} from "@/lib/avisos-do-aparelho";
import { organizarAvisosNaTela } from "@/lib/avisos-na-tela";
import { anoNoFusoDaLoja, dataNoFusoDaLoja } from "@/lib/data-da-loja";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import {
  type Novidade,
  marcarNovidadeComoLida,
  marcarTodasComoLidas,
  useNovidadesDoAparelho,
} from "@/lib/novidades/armazenamento-local";
import type { View } from "@/types";
import type { Aviso, TipoDeAviso } from "@/utils/avisos-do-lojista";
import { limparGuardadosAoChegarPorAviso } from "@/utils/chegada-por-aviso";
import {
  BellOff,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  type LucideIcon,
  MessageSquare,
  Package,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  TriangleAlert,
  Wallet,
  XCircle,
} from "lucide-react";
import { Fragment, type ReactNode, memo, useId, useRef, useState } from "react";

interface AdminNotificationsViewProps {
  onNavigate: (view: View, id?: string) => void;
}

const FOCO =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const BOTAO_BASE = `flex min-h-11 items-center justify-center gap-2 border border-solid border-border bg-muted/40 px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted/70 ${FOCO}`;
const SECUNDARIO = `${BOTAO_BASE} rounded-2xl`;
// Linguagem Tinta: rótulo mono em caixa alta, o mesmo nas seções e nos cartões.
const ROTULO_MONO =
  "font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground";
// O rótulo do tipo no topo do cartão (o aviso e o resumo de pedidos usam o mesmo).
const ROTULO_DO_CARTAO =
  "flex min-w-0 items-center gap-2 font-mono text-[11px] font-semibold uppercase leading-none tracking-[0.12em]";

/**
 * O que cada tipo de aviso veste. Tabela em vez de uma escada de `if`: o
 * proximo tipo de aviso entra aqui numa linha, e nenhum `switch` espalhado
 * pela tela fica para tras.
 */
const APARENCIA: Record<
  TipoDeAviso,
  { Icone: LucideIcon; cor: string; rotulo: string; fonte: string }
> = {
  pedido: {
    Icone: ShoppingBag,
    cor: "text-emerald-400",
    rotulo: "Pedido",
    fonte: "pedidos",
  },
  cancelamento: {
    Icone: XCircle,
    cor: "text-red-400",
    rotulo: "Cancelado",
    fonte: "cancelamentos de clientes",
  },
  pago_depois: {
    Icone: Wallet,
    cor: "text-red-400",
    rotulo: "Devolver",
    fonte: "dinheiro a devolver de pedidos cancelados",
  },
  devolucao: {
    Icone: RotateCcw,
    cor: "text-amber-400",
    rotulo: "Devolução",
    fonte: "devoluções",
  },
  desistencia: {
    Icone: RotateCcw,
    cor: "text-amber-400",
    rotulo: "Desistência",
    fonte: "desistências por contato",
  },
  privacidade: {
    Icone: ShieldCheck,
    cor: "text-red-400",
    rotulo: "Privacidade",
    fonte: "pedidos de privacidade",
  },
  recebimento: {
    Icone: Wallet,
    cor: "text-emerald-400",
    rotulo: "Pagamento",
    fonte: "pagamentos por marcar",
  },
  pergunta: {
    Icone: MessageSquare,
    cor: "text-sky-300",
    rotulo: "Pergunta",
    fonte: "perguntas",
  },
  avaliacao: {
    Icone: Star,
    cor: "text-amber-400",
    rotulo: "Avaliação",
    fonte: "avaliações",
  },
  estoque: {
    Icone: Package,
    cor: "text-amber-400",
    rotulo: "Estoque",
    fonte: "produtos",
  },
};

const NOME_DA_FONTE = new Map(
  Object.entries(APARENCIA).map(([tipo, { fonte }]) => [tipo, fonte]),
);

// Texto de quando a lista veio cortada (mais itens que o teto da leitura). Sem
// "atualizar": repetir a leitura nao traz o que ficou de fora.
const TEXTO_DE_LISTA_CORTADA = new Map<TipoDeAviso, string>([
  [
    // A lista traz os pedidos mais antigos (os que mais urgem); o resto esta em Pedidos.
    "pedido",
    "Há mais pedidos esperando você do que cabem nesta tela: aqui estão os mais antigos. Veja o resto em Pedidos.",
  ],
  [
    "estoque",
    "Há mais produtos acabando do que cabem nesta tela. Para ver o resto, abra o cartão de estoque baixo no Início.",
  ],
  [
    "avaliacao",
    "Há mais avaliações sem resposta do que cabem nesta tela: aqui estão as mais novas. Veja o resto em Avaliações.",
  ],
  [
    // Pedido pago cancelado = dinheiro a devolver: o resto precisa ser visto.
    "cancelamento",
    "Há mais cancelamentos recentes do que cabem nesta tela: aqui estão os mais recentes. Veja o resto em Pedidos, principalmente os que já estavam pagos.",
  ],
  [
    "devolucao",
    "Há mais devoluções e produtos a voltar do que cabem nesta tela: aqui estão os mais antigos. Quando você resolver estes, os outros aparecem.",
  ],
  [
    // A lista traz os mais antigos (o dinheiro que espera há mais tempo).
    "pago_depois",
    "Há mais pagamentos a devolver do que cabem nesta tela: aqui estão os mais antigos. Quando você devolver estes, os outros aparecem.",
  ],
  [
    // O sino conta todos os pagamentos por marcar; a lista traz os mais recentes.
    "recebimento",
    "Há mais pagamentos por marcar do que cabem nesta tela: aqui estão os mais recentes. Quando você marcar estes, os mais antigos aparecem.",
  ],
]);

// Hora de Brasília, a mesma do cartão e da ficha do pedido: no fuso do
// aparelho, a lojista em Manaus lia "26/11 23:30" para o pedido das 00:30.
function formatarQuando(quando: string): string {
  if (!quando) return "";
  const data = new Date(quando);
  if (Number.isNaN(data.getTime())) return "";
  const outroAno = anoNoFusoDaLoja(data) !== anoNoFusoDaLoja();
  return dataNoFusoDaLoja(data, {
    day: "2-digit",
    month: "2-digit",
    ...(outroAno ? { year: "2-digit" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  });
}

const FALHA_AO_DESLIGAR_AVISOS =
  "Não foi possível desligar os avisos agora. Tente de novo em instantes.";

function passosDoAparelho(passos: readonly string[]) {
  return (
    <ol className="mt-2 list-inside list-decimal space-y-1.5 text-sm leading-relaxed text-foreground">
      {passos.map((passo) => (
        <li key={passo}>{passo}</li>
      ))}
    </ol>
  );
}

/**
 * Cartão permanente de avisos de pedido NESTE aparelho.
 *
 * O cartão do Início tem "Agora não · ocultar por 7 dias" e some; aqui a
 * lojista sempre vê o estado atual (ligado, desligado ou bloqueado pelo
 * navegador, com o que fazer) e pode ligar pelo MESMO `subscribe()` do
 * `usePushNotifications`. O ciclo de vida (religar/troca de inscrição) segue
 * na `GuardaDosAvisosDoAparelho` do `AdminLayout` (`cuidaDoCicloDeVida: false`).
 */
function CartaoDeAvisosNoAparelho() {
  const {
    isSupported,
    pushConfigurado = true,
    permission,
    subscription,
    semConta,
    sondado,
    subscribe,
    unsubscribe,
  } = usePushNotifications({ cuidaDoCicloDeVida: false });
  const isOffline = useOnlineStatus({ passivo: true });
  const [ligando, setLigando] = useState(false);
  const [erroDeLigar, setErroDeLigar] = useState<string | null>(null);
  const [desligando, setDesligando] = useState(false);
  const [erroDeDesligar, setErroDeDesligar] = useState<string | null>(null);
  const emVoo = useRef(false);

  if (semConta || !pushConfigurado) return null;

  const ehApple = ehAparelhoDaApple();
  const instalado = estaComoAppInstalado();
  const situacao = situacaoDosAvisos({
    sondado,
    isSupported,
    permission,
    temInscricao: subscription !== null,
    ehApple,
    instalado,
  });

  const ligar = async () => {
    if (emVoo.current) return;
    if (isOffline) {
      setErroDeLigar("Sem internet agora. Conecte-se e toque de novo.");
      return;
    }
    emVoo.current = true;
    setLigando(true);
    setErroDeLigar(null);
    setErroDeDesligar(null);
    try {
      const nova = await subscribe();
      if (!nova) {
        setErroDeLigar("Não foi possível ligar os avisos agora.");
      }
    } catch (erro) {
      const traduzida =
        erro instanceof Error &&
        erro.name === "PushSubscribeError" &&
        erro.message.trim() !== "";
      setErroDeLigar(
        traduzida
          ? erro.message
          : "Os avisos não foram ligados. Tente de novo em instantes.",
      );
    } finally {
      emVoo.current = false;
      setLigando(false);
    }
  };

  const desligar = async () => {
    if (emVoo.current || typeof unsubscribe !== "function") return;
    if (isOffline) {
      setErroDeDesligar("Sem internet agora. Conecte-se e toque de novo.");
      return;
    }
    emVoo.current = true;
    setDesligando(true);
    setErroDeDesligar(null);
    setErroDeLigar(null);
    try {
      const desligou = await unsubscribe();
      if (!desligou) setErroDeDesligar(FALHA_AO_DESLIGAR_AVISOS);
    } catch {
      setErroDeDesligar(FALHA_AO_DESLIGAR_AVISOS);
    } finally {
      emVoo.current = false;
      setDesligando(false);
    }
  };

  let estadoRotulo: string;
  let estadoCor: string;
  let icone: ReactNode;
  let corpo: ReactNode;

  switch (situacao) {
    case "sondando":
      estadoRotulo = "Verificando";
      estadoCor = "text-sky-300";
      icone = <RefreshCw aria-hidden="true" className="size-4 animate-spin" />;
      corpo = (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Conferindo se este aparelho está recebendo avisos de pedido novo.
        </p>
      );
      break;
    case "ligados":
      estadoRotulo = "Ligado";
      estadoCor = "text-emerald-400";
      icone = <BellRing aria-hidden="true" className="size-4" />;
      corpo = (
        <>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Você recebe um aviso neste aparelho quando chegar pedido novo, mesmo
            com o painel fechado.
          </p>
          {typeof unsubscribe === "function" && (
            <button
              type="button"
              onClick={() => void desligar()}
              disabled={desligando}
              aria-busy={desligando}
              className={`${SECUNDARIO} mt-3 w-full disabled:opacity-60`}
            >
              {desligando ? "Desligando..." : "Desligar avisos neste aparelho"}
            </button>
          )}
          {erroDeDesligar && (
            <p role="alert" className="mt-3 text-xs text-red-400">
              {erroDeDesligar}
            </p>
          )}
        </>
      );
      break;
    case "bloqueado":
      estadoRotulo = "Bloqueado pelo navegador";
      estadoCor = "text-amber-400";
      icone = <BellOff aria-hidden="true" className="size-4" />;
      corpo = (
        <>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Os avisos estão bloqueados neste aparelho, então o pedido novo só
            aparece quando você abrir o painel. Para liberar:
          </p>
          {passosDoAparelho(
            passosParaLiberarOsAvisos({ instalado, ehApple }, nomeDaLoja()),
          )}
        </>
      );
      break;
    case "instalar-no-ios":
      estadoRotulo = "Instalar na Tela de Início";
      estadoCor = "text-amber-400";
      icone = <BellOff aria-hidden="true" className="size-4" />;
      corpo = (
        <>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            No iPhone e no iPad, o aviso de pedido novo só chega com o app
            instalado na Tela de Início. Para ativar:
          </p>
          {passosDoAparelho(PASSOS_PARA_INSTALAR_NO_IOS)}
        </>
      );
      break;
    case "ios-antigo":
      estadoRotulo = "Sistema antigo";
      estadoCor = "text-amber-400";
      icone = <BellOff aria-hidden="true" className="size-4" />;
      corpo = (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Este iPhone ou iPad está com o sistema antigo demais para receber
          avisos. Atualize para o iOS (ou iPadOS) 16.4 ou mais novo em Ajustes →
          Geral → Atualização de Software e abra o app de novo.
        </p>
      );
      break;
    case "sem-suporte":
      estadoRotulo = "Indisponível neste navegador";
      estadoCor = "text-amber-400";
      icone = <BellOff aria-hidden="true" className="size-4" />;
      corpo = (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Este navegador não consegue receber avisos de pedido novo. Abra o
          painel num navegador atualizado, como o Chrome, para ligar.
        </p>
      );
      break;
    case "ligar":
      estadoRotulo = "Desligado";
      estadoCor = "text-amber-400";
      icone = <BellOff aria-hidden="true" className="size-4" />;
      corpo = (
        <>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Sem isso, você só vê o pedido novo quando abrir o painel. Toque
            abaixo para ligar os avisos neste aparelho.
          </p>
          <button
            type="button"
            onClick={() => void ligar()}
            disabled={ligando}
            aria-busy={ligando}
            className={`mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-foreground px-4 py-2.5 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-60 ${FOCO}`}
          >
            {ligando ? "Ligando..." : "Ligar avisos neste aparelho"}
          </button>
          {erroDeLigar && (
            <p role="alert" className="mt-3 text-xs text-red-400">
              {erroDeLigar}
            </p>
          )}
        </>
      );
      break;
  }

  return (
    <aside
      data-avisos-aparelho=""
      aria-label="Avisos de pedido neste aparelho"
      className="break-words rounded-[18px] border border-solid border-border bg-muted/30 p-4"
    >
      <div className="mb-2 flex items-center gap-2">
        <span className={`${ROTULO_DO_CARTAO} ${estadoCor}`}>
          {icone}
          {estadoRotulo}
        </span>
      </div>
      <h2 className="text-[18px] font-bold leading-snug tracking-tight text-foreground">
        Avisos de pedido neste aparelho
      </h2>
      {corpo}
    </aside>
  );
}

function CartaoDeNovidade({
  novidade,
  nasceAberta,
}: {
  novidade: Readonly<Novidade>;
  nasceAberta: boolean;
}) {
  // Quem pulou versões tem várias não lidas: abrir todas virava uma rolagem
  // de milhares de caracteres. Só a não lida mais nova nasce aberta.
  const [aberta, setAberta] = useState(nasceAberta);
  const conteudoId = useId();
  const botaoDoCartao = useRef<HTMLButtonElement>(null);
  const grupos = [
    { titulo: "Novidades", itens: novidade.novidades },
    { titulo: "Correções", itens: novidade.correcoes },
    { titulo: "Melhorias", itens: novidade.melhorias },
  ];

  function alternar() {
    setAberta(!aberta);
    // Recolher também é ler: a não lida que nasce aberta, ao ser recolhida,
    // não pode continuar "Não lida".
    if (!novidade.lida) marcarNovidadeComoLida(novidade.versao);
  }

  return (
    <article className="break-words rounded-[18px] border border-border bg-muted/30">
      <h3>
        <button
          ref={botaoDoCartao}
          type="button"
          aria-expanded={aberta}
          aria-controls={conteudoId}
          onClick={alternar}
          className={`flex min-h-11 w-full items-start gap-3 rounded-[18px] p-3.5 text-left hover:bg-muted/40 ${FOCO}`}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border text-sky-300">
            <Sparkles aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold text-foreground">
              {novidade.titulo}
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              Versão {novidade.versao} ·{" "}
              <time dateTime={novidade.registradaEm}>
                {dataNoFusoDaLoja(new Date(novidade.registradaEm))}
              </time>
            </span>
            {!novidade.lida && (
              <span className="mt-2 flex w-fit items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-sky-300">
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-current"
                />
                Não lida
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`size-5 shrink-0 text-muted-foreground ${
              aberta ? "rotate-180" : ""
            }`}
          />
        </button>
      </h3>

      <div
        id={conteudoId}
        hidden={!aberta}
        className="mx-3.5 space-y-3 border-t border-border py-3.5"
      >
        {grupos.map(({ titulo, itens }) =>
          itens.length > 0 ? (
            <div key={titulo} className="space-y-1">
              <h4 className={`${ROTULO_MONO} font-semibold`}>{titulo}</h4>
              <ul
                className="list-disc space-y-1 pl-5 text-sm
                  leading-snug text-foreground"
              >
                {itens.map((texto, indice) => (
                  <li key={`${indice}-${texto}`}>{texto}</li>
                ))}
              </ul>
            </div>
          ) : null,
        )}
        {!novidade.lida && (
          <button
            type="button"
            onClick={() => {
              // O botão some ao marcar: o foco vai para o título do cartão.
              botaoDoCartao.current?.focus();
              marcarNovidadeComoLida(novidade.versao);
            }}
            className={`${SECUNDARIO} w-full`}
          >
            <CheckCircle2 aria-hidden="true" className="size-4" />
            Marcar como lida
          </button>
        )}
      </div>
    </article>
  );
}

function NovidadesDoApp({
  novidades,
  naoLidas,
  tituloId,
}: {
  novidades: ReadonlyArray<Readonly<Novidade>>;
  naoLidas: number;
  tituloId: string;
}) {
  const titulo = useRef<HTMLHeadingElement>(null);

  if (novidades.length === 0) return null;
  // A lista vem da mais nova para a mais antiga.
  const maisNovaNaoLida = novidades.find((novidade) => !novidade.lida)?.versao;

  return (
    <section aria-labelledby={tituloId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          ref={titulo}
          id={tituloId}
          tabIndex={-1}
          className={`scroll-mt-40 rounded ${ROTULO_MONO} ${FOCO}`}
        >
          Novidades do app
        </h2>
        {naoLidas > 0 && (
          <button
            type="button"
            onClick={() => {
              // O botão some quando não sobra nada por ler: o foco vai ao título.
              titulo.current?.focus();
              marcarTodasComoLidas();
            }}
            className={SECUNDARIO}
          >
            Marcar tudo como lido
          </button>
        )}
      </div>
      {novidades.map((novidade) => (
        <CartaoDeNovidade
          key={novidade.versao}
          novidade={novidade}
          nasceAberta={novidade.versao === maisNovaNaoLida}
        />
      ))}
    </section>
  );
}

const LinhaDeAviso = memo(function LinhaDeAviso({
  aviso,
  onNavigate,
}: {
  aviso: Aviso;
  onNavigate: (view: View, id?: string) => void;
}) {
  const { Icone, cor, rotulo } = APARENCIA[aviso.tipo];
  const quando = formatarQuando(aviso.quando);
  const privacidade = aviso.tipo === "privacidade";
  // Os valores e estados abaixo já estão no texto do hook. Não há nova consulta.
  const valor = aviso.detalhe.match(/^R\$\s*[\d.,]+/)?.[0];
  const detalhe = valor
    ? aviso.detalhe.slice(valor.length).replace(/^\s*—\s*/, "")
    : aviso.detalhe;
  const recebimento =
    aviso.tipo === "recebimento"
      ? aviso.titulo
          .replace(/ finalizado: você já recebeu o pagamento\?$/, "")
          .split(/ de (.*)/s)
      : null;
  const orientacao =
    aviso.tipo === "cancelamento"
      ? detalhe.includes("avise o transporte")
        ? "Avise o transporte"
        : detalhe.includes("confira o pedido")
          ? "Confira o pedido"
          : ""
      : "";
  // Cancelamento não ganha selo "Pago": o aviso não carrega o estado financeiro
  // do pedido (só a frase da situação), e o selo afirmaria o que ele não sabe.
  const status = recebimento ? "Finalizado" : "";

  return (
    <button
      type="button"
      data-aviso={aviso.tipo}
      onClick={() => {
        if (aviso.destino.limparFiltros) {
          const { soEmModeracao, soSemResposta, avaliacaoCitada } =
            aviso.destino;
          limparGuardadosAoChegarPorAviso(aviso.destino.view, {
            ...(soEmModeracao
              ? { soEmModeracao }
              : soSemResposta
                ? { soSemResposta }
                : {}),
            ...(avaliacaoCitada ? { avaliacaoCitada } : {}),
          });
        }
        if (aviso.destino.soSolicitadas) pedirDevolucoesSolicitadas();
        if (aviso.destino.noPainelDeCancelados) {
          // Sem o `id`: com ele Pedidos abriria a ficha, que não tem o botão.
          pedirPainelDeCancelados(aviso.destino.id ?? null);
          onNavigate(aviso.destino.view);
          return;
        }
        onNavigate(aviso.destino.view, aviso.destino.id);
      }}
      className={`group block min-h-11 w-full min-w-0 whitespace-pre-line break-words rounded-[18px] border border-solid border-border bg-muted/30 p-4 text-left text-foreground transition-colors hover:bg-muted/50 ${FOCO}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <span className={`flex-1 ${ROTULO_DO_CARTAO} ${cor}`}>
          <Icone
            aria-hidden="true"
            className="size-4 shrink-0"
            strokeWidth={1.8}
          />
          {rotulo}
        </span>
        {quando && (
          <time
            dateTime={aviso.quando}
            className="shrink-0 font-mono text-[11px] text-muted-foreground"
          >
            {quando}
          </time>
        )}
      </div>

      <div className="flex items-start gap-3">
        <h3
          className={`min-w-0 flex-1 text-[18px] font-bold leading-snug tracking-tight ${privacidade ? "text-red-400" : "text-foreground"}`}
        >
          {recebimento ? "Confirmar recebimento" : aviso.titulo}
        </h3>
        {!privacidade && (
          <ChevronRight
            aria-hidden="true"
            className="size-5 shrink-0 text-muted-foreground"
          />
        )}
      </div>

      {recebimento && (
        <>
          <p className="mt-2 text-base font-semibold leading-relaxed text-foreground">
            Você já recebeu o pagamento?
          </p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {recebimento[0]} finalizado
          </p>
          {recebimento[1] && (
            <p className="text-sm leading-relaxed text-muted-foreground">
              {recebimento[1]}
            </p>
          )}
        </>
      )}
      {!recebimento && detalhe && (
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {privacidade
            ? detalhe.replace("Abra Ajustes > Minha loja. ", "")
            : detalhe}
        </p>
      )}
      {valor && (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="text-[22px] font-bold leading-snug tracking-tight text-foreground">
            {valor}
          </p>
          {status && (
            <span className="rounded-xl border border-border px-2.5 py-1 text-[11px] font-semibold text-emerald-400">
              {status}
            </span>
          )}
        </div>
      )}
      {recebimento && (
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground first-letter:uppercase">
          {detalhe}
        </p>
      )}

      {privacidade && (
        <>
          <p className="mt-2 text-base font-semibold leading-relaxed text-foreground">
            Responder em Ajustes &gt; Minha loja
          </p>
          <span className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-foreground p-3 text-[15px] font-semibold text-background">
            <ChevronRight aria-hidden="true" className="size-5" />
            Revisar privacidade
          </span>
        </>
      )}
      {orientacao && (
        <span
          data-orientacao
          className="mt-3 flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm font-bold text-red-400"
        >
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">{orientacao}</span>
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
        </span>
      )}
    </button>
  );
});

/**
 * O cartão "Mais N pedidos esperando · Ver em Pedidos", no mesmo desenho dos
 * avisos. Abre Pedidos limpa, em "Em aberto", pelo mesmo recado do atalho do
 * Início (`pedirPedidosSemFiltroAntigo`). Com a lista cortada no teto da
 * leitura, N é só o que a tela recebeu: diz "Mais de N".
 */
function ResumoDePedidos({
  quantidade,
  cortada,
  onNavigate,
}: {
  quantidade: number;
  cortada: boolean;
  onNavigate: (view: View, id?: string) => void;
}) {
  const { Icone, cor, rotulo } = APARENCIA.pedido;
  return (
    <button
      type="button"
      data-resumo="pedido"
      onClick={() => {
        pedirPedidosSemFiltroAntigo();
        onNavigate("admin-orders");
      }}
      className={`group block min-h-11 w-full min-w-0 break-words rounded-[18px] border border-solid border-border bg-muted/30 p-4 text-left text-foreground transition-colors hover:bg-muted/50 ${FOCO}`}
    >
      <span className={`mb-2 ${ROTULO_DO_CARTAO} ${cor}`}>
        <Icone
          aria-hidden="true"
          className="size-4 shrink-0"
          strokeWidth={1.8}
        />
        {rotulo}
      </span>
      <span className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[18px] font-bold leading-snug tracking-tight text-foreground">
            Mais {cortada ? "de " : ""}
            {quantidade}{" "}
            {quantidade === 1 ? "pedido esperando" : "pedidos esperando"}
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">
            Ver em Pedidos
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-5 shrink-0 text-muted-foreground"
        />
      </span>
    </button>
  );
}

function Bloco({
  nome,
  titulo,
  legenda,
  avisos,
  quantidade = avisos.length,
  depoisDoAviso,
  onNavigate,
}: {
  nome: string;
  titulo: string;
  legenda: string;
  avisos: Aviso[];
  /** O número grande: os itens do bloco, inclusive os que estão num resumo. */
  quantidade?: number;
  /** Um cartão a mais logo depois do aviso com este id (o resumo de pedidos). */
  depoisDoAviso?: { id: string; cartao: ReactNode };
  onNavigate: (view: View, id?: string) => void;
}) {
  // Bloco sem item some inteiro: cabecalho de secao vazia e ruido que faz a
  // tela parecer cheia quando nao ha nada para fazer.
  if (avisos.length === 0) return null;

  return (
    <section data-bloco={nome} className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className={ROTULO_MONO}>{titulo}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{legenda}</p>
        </div>
        {nome === "precisa-de-voce" && (
          <span className="text-3xl font-bold leading-none text-foreground">
            {quantidade}
          </span>
        )}
      </div>
      {avisos.map((aviso) => (
        <Fragment key={aviso.id}>
          <LinhaDeAviso aviso={aviso} onNavigate={onNavigate} />
          {depoisDoAviso?.id === aviso.id && depoisDoAviso.cartao}
        </Fragment>
      ))}
    </section>
  );
}

/**
 * A tela de Notificacoes do lojista: o que esta esperando por ele.
 *
 * Ela NAO envia nada para cliente nenhum — isso e a tela "Avisar clientes".
 * O montador decide o que vira aviso e o que conta no sino. A apresentação
 * (`organizarAvisosNaTela`) põe o cancelamento da cliente no topo, privacidade
 * e "devolva o dinheiro" antes dos pedidos e corta os pedidos em 5 cartões +
 * resumo, sem alterar o retrato do hook.
 */
export const AdminNotificationsView = memo(function AdminNotificationsView({
  onNavigate,
}: AdminNotificationsViewProps) {
  const {
    avisos,
    carregando,
    fontesComFalha,
    listasCortadas = [],
    recarregar,
  } = useAvisosDoLojista();
  const { novidades, naoLidas } = useNovidadesDoAparelho();
  const novidadesId = useId();

  // Só ordem e agrupamento (src/lib/avisos-na-tela.ts): cancelamento da
  // cliente no topo, "devolva o dinheiro" antes dos pedidos, e no máximo 5
  // cartões de pedido + o resumo. O sino não muda: quem conta é o banco.
  const {
    cancelados,
    precisaDeVoce,
    totalPrecisaDeVoce,
    pedidosNoResumo,
    deOlho,
  } = organizarAvisosNaTela(avisos);
  const pedidosEmCartao = precisaDeVoce.filter(
    (aviso) => aviso.tipo === "pedido",
  );
  const ultimoPedidoEmCartao = pedidosEmCartao[pedidosEmCartao.length - 1];
  const resumoDePedidos =
    pedidosNoResumo > 0 && ultimoPedidoEmCartao
      ? {
          id: ultimoPedidoEmCartao.id,
          cartao: (
            <ResumoDePedidos
              quantidade={pedidosNoResumo}
              cortada={listasCortadas.includes("pedido")}
              onNavigate={onNavigate}
            />
          ),
        }
      : undefined;

  return (
    <div className="pb-admin min-h-screen bg-background text-foreground duration-200 animate-in fade-in lg:pb-12">
      <div className="sticky top-0 z-20 bg-background/95 px-5 pb-3 pt-4 backdrop-blur-xl lg:px-0">
        <div className="mx-auto max-w-3xl lg:max-w-7xl lg:px-6">
          <p className={ROTULO_MONO}>Painel · Avisos</p>
          <div className="mt-1 flex items-start justify-between gap-3">
            <div className="min-w-0 [&_h1]:text-[28px] [&_h1]:font-bold [&_h1]:normal-case [&_h1]:leading-8 [&_h1]:tracking-tight [&_h1_span]:not-italic">
              <AdminPageHeader
                titulo={NOMES_DO_PAINEL["admin-notifications"]}
              />
            </div>

            <button
              type="button"
              data-acao="recarregar"
              onClick={recarregar}
              aria-label="Atualizar os avisos"
              title="Atualizar os avisos"
              className={`${BOTAO_BASE} size-11 shrink-0 rounded-full p-0`}
            >
              <RefreshCw
                aria-hidden="true"
                className={`size-5 ${carregando ? "animate-spin text-sky-300" : "text-muted-foreground"}`}
              />
            </button>
          </div>
          <p
            role="status"
            className={`mt-1 text-base ${carregando ? "text-sky-300" : "text-muted-foreground"}`}
          >
            {carregando
              ? "Atualizando os avisos..."
              : "O que está esperando por você"}
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-3xl space-y-7 px-5 pb-6 pt-2 lg:max-w-7xl lg:px-6 xl:grid xl:grid-cols-2 xl:items-start xl:gap-6 xl:space-y-0 xl:[&:has(>[data-bloco]+[data-bloco])>[data-bloco]]:col-span-1 xl:[&>*]:col-span-2">
        {naoLidas > 0 && (
          <button
            type="button"
            data-atalho="novidades"
            // Foco por JS, sem navegar: um link com hash dispararia popstate e
            // o app trata popstate como "Voltar" (App.tsx, laudo Opus do PR #455).
            onClick={() => {
              const titulo = document.getElementById(novidadesId);
              titulo?.scrollIntoView({ block: "start" });
              // preventScroll: o contêiner rola de forma suave (scroll-smooth)
              // e um focus() comum, logo depois, interrompe essa rolagem no
              // meio do caminho (relato do dono, 24/11/2026: "não rola o
              // suficiente"). O foco só passa ao título; quem rola é a linha
              // de cima.
              titulo?.focus({ preventScroll: true });
            }}
            className={`flex min-h-11 w-full items-center gap-3 rounded-[18px] border border-solid border-border bg-muted/30 px-4 py-3 text-left text-base font-semibold text-foreground hover:bg-muted/50 ${FOCO}`}
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-current text-sky-300"
            />
            <span className="min-w-0 flex-1">
              {naoLidas}{" "}
              {naoLidas === 1 ? "novidade não lida" : "novidades não lidas"}
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        )}

        {fontesComFalha.length > 0 && (
          <div
            role="alert"
            className="space-y-3 rounded-[18px] border border-border p-4"
          >
            <div className="flex items-center gap-2 text-amber-400">
              <TriangleAlert aria-hidden="true" className="size-6 shrink-0" />
              <h2 className="text-[15px] font-bold">
                {fontesComFalha.length}{" "}
                {fontesComFalha.length === 1
                  ? "fonte sem atualização"
                  : "fontes sem atualização"}
              </h2>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Não consegui conferir{" "}
              {fontesComFalha
                .map((fonte) => NOME_DA_FONTE.get(fonte) ?? fonte)
                .join(", ")}{" "}
              agora. O resto da lista está completo — toque em atualizar para
              tentar de novo.
            </p>
            <button
              type="button"
              onClick={recarregar}
              className={`${SECUNDARIO} w-full`}
            >
              <RefreshCw
                aria-hidden="true"
                className={`size-4 ${carregando ? "animate-spin" : ""}`}
              />
              Atualizar os avisos
            </button>
          </div>
        )}

        {/*
          Lista CORTADA nao e falha: a consulta respondeu, so tinha mais do que
          cabe aqui. Atualizar traria as mesmas, entao nao ha botao — o texto
          diz onde ver o resto.
        */}
        {listasCortadas.map((tipo) => (
          <div
            key={tipo}
            data-lista-cortada={tipo}
            className="flex items-start gap-3 rounded-[18px] border border-border p-4"
          >
            <TriangleAlert
              aria-hidden="true"
              className="mt-0.5 size-5 shrink-0 text-amber-400"
            />
            <p className="text-sm leading-relaxed text-muted-foreground">
              {TEXTO_DE_LISTA_CORTADA.get(tipo)}
            </p>
          </div>
        ))}

        <Bloco
          nome="cancelados"
          titulo="Pedidos cancelados"
          legenda={
            cancelados.some((aviso) => aviso.contaNoCracha)
              ? `${cancelados.length} ${cancelados.length === 1 ? "aviso" : "avisos"} · não separe nem envie`
              : `${cancelados.length} ${cancelados.length === 1 ? "aviso" : "avisos"} · não separe nem envie · não conta no sino`
          }
          avisos={cancelados}
          onNavigate={onNavigate}
        />

        <Bloco
          nome="precisa-de-voce"
          titulo="Precisa de você"
          legenda={`${totalPrecisaDeVoce} ${totalPrecisaDeVoce === 1 ? "item" : "itens"}`}
          avisos={precisaDeVoce}
          quantidade={totalPrecisaDeVoce}
          depoisDoAviso={resumoDePedidos}
          onNavigate={onNavigate}
        />

        <Bloco
          nome="de-olho"
          titulo="De olho"
          legenda={`${deOlho.length} ${deOlho.length === 1 ? "aviso" : "avisos"} · não conta no sino`}
          avisos={deOlho}
          onNavigate={onNavigate}
        />

        {/*
          As tres condicoes sao necessarias, e a terceira e a que faltava:
          "Tudo em dia" AFIRMA que nada esta esperando. Com uma fonte caida a
          tela nao conferiu aquilo — e o recado ambar logo acima ja diz isso.
          Sem esta guarda o lojista lia, em duas linhas seguidas, "nao consegui
          conferir avaliacoes" e "nenhuma avaliacao esperando por voce". O hook
          escolheu dizer a verdade; a tela nao pode desmentir a fonte dela.
        */}
        {avisos.length === 0 && !carregando && fontesComFalha.length === 0 && (
          <div className="flex flex-col items-center gap-4 rounded-[18px] border border-border bg-muted/30 px-6 py-8 text-center">
            <div className="flex size-14 items-center justify-center rounded-2xl border border-border text-emerald-400">
              <CheckCircle2 aria-hidden="true" className="size-6" />
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Tudo em dia
            </h2>
            <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
              Nenhum pedido, devolução, pergunta ou avaliação esperando por
              você, e nenhum produto acabando.
            </p>
          </div>
        )}

        <CartaoDeAvisosNoAparelho />

        <NovidadesDoApp
          novidades={novidades}
          naoLidas={naoLidas}
          tituloId={novidadesId}
        />
        {avisos.length > 0 && (
          <p className={`py-2 text-center ${ROTULO_MONO}`}>
            {avisos.length} {avisos.length === 1 ? "aviso" : "avisos"}{" "}
            {/* Lista cortada: dizer "no total" seria falso, o sino conta mais. */}
            {listasCortadas.length > 0 ? "mostrados" : "no total"}
          </p>
        )}
      </div>
    </div>
  );
});

export default AdminNotificationsView;
