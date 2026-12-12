import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { SecaoRecolhivel } from "@/components/admin/primitivos/SecaoRecolhivel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { buildIdentity } from "@/config/buildIdentity";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { TELAS_DE_ENTRADA } from "@/config/rotas";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useSituacaoDasVendas } from "@/hooks/usePainelInicio";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { useVOR } from "@/hooks/useVOR";
import {
  PASSOS_PARA_INSTALAR_NO_IOS,
  ehAparelhoDaApple,
  estaComoAppInstalado,
  passosParaLiberarOsAvisos,
} from "@/lib/avisos-do-aparelho";
import {
  destinoDaUrl,
  destinoDeProdutoSemIdValido,
  nomeDoDestino,
  urlDoDestino,
} from "@/lib/destino-do-aviso";
import { idDePedidoDoPainel } from "@/lib/destinoPosLogin";
import {
  LIMITE_DA_BUSCA_DO_HISTORICO,
  filtroDeTitulosDeRespostaDaLoja,
  somenteCampanhasReais,
} from "@/lib/historico-de-campanhas";
import { lerEmPaginas } from "@/lib/ler-em-paginas";
import {
  type MensagemPush,
  type TokenPush,
  enviarTokensEmLotes,
} from "@/lib/lotes-de-envio-de-push";
import {
  type CupomDaLoja,
  MARCADOR_DO_CUPOM,
  MODELOS_DE_CAMPANHA,
  codigosDeCupomCitados,
  cupomDoCodigoCitado,
  filtroDosCodigosCitados,
  mensagemDoProblemaDoCupom,
  problemaDoCupom,
  temMarcadorPendente,
} from "@/lib/modelos-de-campanha";
import {
  contarPushSemConfirmacao,
  descricaoDePushSemConfirmacao,
  falhaDePushSemConfirmacao,
  motivoDaFalhaEmPortugues,
} from "@/lib/motivo-da-falha-de-push";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { intercalarPorServico } from "@/lib/ordem-do-envio-de-push";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  PRAZO_DA_EDGE_DE_ENVIO_DE_PUSH_MS,
  PRAZO_DA_GRAVACAO_DO_ENVIO_DE_PUSH_MS,
  aguardarComPrazo,
  ehGravacaoIncerta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { primeiraLetra } from "@/lib/primeira-letra";
import { supabase } from "@/lib/supabase";
import { normalizeText } from "@/lib/utils";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import { ehUuidValido, uuidDeUsuarioValido } from "@/lib/uuid-valido";
import type { View } from "@/types";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import {
  type ContagemMedida,
  rotuloDaContagem,
  textoDeAlcanceEmAparelhos,
} from "@/utils/contadores-de-push";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Gift,
  HelpCircle,
  History,
  Home,
  Inbox,
  LockKeyhole,
  MousePointer2,
  Pencil,
  Percent,
  RefreshCw,
  Send,
  Settings,
  Shield,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Target,
  Users,
  Zap,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import "./clientes-desktop.css";
import "./menu-destino-do-aviso.css";

/** Selo de ícone neutro: a cor fica para o que significa algo. */
function SeloDeIcone({
  icone: Icone,
  indisponivel = false,
  className = "size-[38px] rounded-xl",
}: {
  readonly icone: React.ElementType;
  readonly indisponivel?: boolean;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center border border-admin-border bg-admin-raised ${
        indisponivel ? "text-zinc-500" : "text-zinc-300"
      } ${className}`}
    >
      <Icone className="size-5" strokeWidth={1.9} />
    </span>
  );
}

function TituloDeSecao({
  icone: Icone,
  children,
}: {
  readonly icone: React.ElementType;
  readonly children: React.ReactNode;
}) {
  return (
    <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-zinc-400">
      <Icone aria-hidden="true" className="size-4 shrink-0" />
      {children}
    </h2>
  );
}

/**
 * Seção colapsável da tela de Avisar clientes (frente
 * glm-visual-canais-avisar-0309): o mesmo padrão da `SecaoColapsavel` dos
 * Ajustes — cabeçalho clicável com `aria-expanded`, conteúdo montado só
 * quando aberta e trava de pendência ("Salve antes de fechar": fechar
 * desmonta o conteúdo e jogaria fora o que foi digitado). Local a este
 * arquivo de propósito, com a superfície neutra usada nesta tela.
 *
 * `extra`: selo exibido na linha do cabeçalho (ex.: o "Receberão: N
 * aparelhos" da seção de escrita — a informação fica à vista mesmo com o
 * conteúdo recolhido).
 */
function SecaoColapsavel({
  titulo,
  descricao,
  icone: Icone,
  abertaPorPadrao = false,
  comPendencia = false,
  forcaAberta = false,
  extra,
  children,
}: {
  readonly titulo: string;
  readonly descricao?: string;
  readonly icone: React.ElementType;
  readonly abertaPorPadrao?: boolean;
  readonly comPendencia?: boolean;
  /** Vira `true`: a seção abre sozinha (ex.: destino digitado à mão). */
  readonly forcaAberta?: boolean;
  readonly extra?: React.ReactNode;
  readonly children: React.ReactNode;
}) {
  const [aberta, setAberta] = useState(abertaPorPadrao);
  const reduzirMovimento = useReducedMotion();
  useEffect(() => {
    if (forcaAberta) setAberta(true);
  }, [forcaAberta]);

  return (
    <div className="rounded-[20px] border border-admin-border bg-admin-card p-4">
      <button
        type="button"
        onClick={() => {
          if (aberta && comPendencia) return;
          setAberta(!aberta);
        }}
        aria-expanded={aberta}
        className="flex min-h-12 w-full items-center justify-between gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-admin-border bg-white/5 text-zinc-400">
            <Icone className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-bold uppercase tracking-wider text-zinc-300">
              {titulo}
            </span>
            {descricao ? (
              <span className="mt-0.5 block text-xs text-zinc-400">
                {descricao}
              </span>
            ) : null}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {extra}
          {aberta && comPendencia && (
            <span className="text-[11px] font-black uppercase tracking-widest text-amber-400">
              Salve antes de fechar
            </span>
          )}
          <ChevronDown
            className={`size-4 shrink-0 text-zinc-400 transition-transform duration-200 motion-reduce:transition-none ${
              aberta ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {aberta && (
          <motion.div
            initial={reduzirMovimento ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{
              duration: reduzirMovimento ? 0 : 0.22,
              ease: "easeOut",
            }}
            className="overflow-hidden"
          >
            <div className="pt-3.5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Nome de cada público, o mesmo nos botões do carrossel e na pergunta de
// "tem certeza?" antes do envio. Cliente específico (vindo da ficha) não está
// aqui: `segment` vira o id dele.
const NOME_DO_PUBLICO = {
  all: "Todos os clientes",
  inactive: "Inativos há 30 dias",
  vip: "Gastaram R$ 150+",
  new: "Novos em 7 dias",
};
const NOME_DO_PUBLICO_POR_ID = new Map<string, string>(
  Object.entries(NOME_DO_PUBLICO),
);

interface AdminPushViewProps {
  onNavigate: (view: View, id?: string) => void;
  targetUserId?: string;
  onSetDirty?: (dirty: boolean) => void;
}

/**
 * Ícone da loja para a prévia — o ÍCONE DO APP (`icon_192`), o mesmo que o
 * celular do cliente recebe na notificação (sw.ts). NUNCA `config.logoUrl`:
 * é a logo LARGA do cabeçalho, e o recorte quadrado dela não é o que chega.
 * Fallback honesto: se o ícone não carrega, o monograma da loja em neutro
 * escuro — o card real da notificação do Android é neutro, e a prévia
 * promete ser o que o cliente vê. Nunca um emoji genérico.
 */
function IconeDaLoja({ nome }: { readonly nome: string }) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) {
    const inicial = primeiraLetra(nome, 1, "?");
    return (
      <div
        aria-hidden="true"
        className="flex size-full items-center justify-center bg-black text-sm font-black text-zinc-100"
      >
        {inicial}
      </div>
    );
  }
  return (
    <img
      src={buildIdentity.localUrls.icon_192}
      alt=""
      onError={() => setFalhou(true)}
      className="size-full object-cover"
    />
  );
}

/** Prévia de apresentação: relógio local e a mesma identidade da loja. */
function PreviaNoCelular({
  title,
  body,
  nomeLoja,
}: {
  readonly title: string;
  readonly body: string;
  readonly nomeLoja?: string | null;
}) {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const relogio = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => window.clearInterval(relogio);
  }, []);
  const hora = agora.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const data = agora.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const nome = (nomeLoja ?? "").trim() || "Sua loja";

  return (
    <div data-testid="previa-celular" className="min-w-0">
      <div
        data-tema-fixo=""
        className="relative mx-auto min-w-0 w-full max-w-[360px] overflow-hidden rounded-[32px] border border-white/[0.14] bg-gradient-to-b from-[#2A2A33] to-[#0D0D11] p-4 shadow-[0_16px_40px_rgba(0,0,0,0.2)] sm:p-5"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 left-1/4 h-28 w-1/2 rounded-full bg-white/[0.13] blur-3xl"
        />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-zinc-200">
            <span className="size-1.5 rounded-full bg-admin-accent" />
            <Smartphone aria-hidden="true" className="size-[13px]" />
            Prévia ao vivo
          </span>
          <p className="mt-5 text-center text-sm text-zinc-300">{data}</p>
          <p className="mt-1 text-center text-[52px] font-light leading-tight tabular-nums tracking-tight text-white">
            {hora}
          </p>
          <div className="mt-5 flex items-start gap-3 rounded-[22px] border border-white/[0.17] bg-white/[0.12] p-3.5 shadow-lg backdrop-blur-xl">
            <div className="size-11 shrink-0 overflow-hidden rounded-[11px] bg-black ring-1 ring-admin-border">
              <IconeDaLoja nome={nome} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-xs text-zinc-200">
                <span className="min-w-0 truncate">{nome}</span>
                <span className="shrink-0">agora</span>
              </div>
              <p
                className={`mt-1 break-words text-[15px] font-bold leading-snug [overflow-wrap:anywhere] ${title ? "text-white" : "text-zinc-200"}`}
              >
                {title || "Título da notificação aqui"}
              </p>
              <p
                className={`mt-1 break-words text-sm leading-relaxed [overflow-wrap:anywhere] ${body ? "text-zinc-100" : "text-zinc-200"}`}
              >
                {body || "O texto digitado aparece aqui."}
              </p>
            </div>
          </div>
          <p className="mt-4 text-center text-xs leading-relaxed text-zinc-400">
            É assim que chega no celular do cliente.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Nome curto do destino, mostrado no cabeçalho do bloco recolhido. */
const ROTULO_CURTO_DO_DESTINO: Record<string, string> = {
  home: "Página inicial",
  search: "Busca de produtos",
  cart: "Carrinho",
  favorites: "Favoritos",
  orders: "Meus pedidos",
  profile: "Perfil do cliente",
  product: "Um produto",
  custom: "Outra página",
};

// Escondida: nada na vitrine nem no servidor lê `realTimeSalesAlerts`, então a
// chave prometia "avisos de compras" que a loja nunca mostra. A configuração
// guardada segue intacta; religar = trocar para `true` quando o recurso existir.
const MOSTRAR_AVISOS_DE_COMPRAS: boolean = false;
const MINIMO_ENTRE_REMEDICOES_AO_VOLTAR_MS = 1_500;

// Gravação do envio com prazo: rede que conecta e não responde deixava o botão
// em "Enviando Notificação..." para sempre. Só encerra a ESPERA da tela, o
// servidor pode ter gravado; cada etapa trata o estouro do seu jeito.
const gravarComPrazo = <T,>(
  requisicao: PromiseLike<T>,
  prazoMs: number = PRAZO_DA_GRAVACAO_DO_ENVIO_DE_PUSH_MS,
) => comPrazo(Promise.resolve(requisicao), prazoMs);

/**
 * Confere na tabela de cupons da loja os códigos que o texto cita. Devolve as
 * frases de problema (uma por código) — lista vazia = tudo certo. Se a
 * consulta falhar, o desconhecido NÃO vira "tudo certo": devolve um aviso de
 * que não deu para conferir (a tela deixa a lojista decidir, nunca envia
 * calada). Só roda quando o texto cita um código; sem citação, nem consulta.
 *
 * `alcance` (cupom exclusivo) só existe em banco com a migration 20261208000000;
 * lojas de teste ficam com o banco antigo para sempre. Banco sem a coluna
 * responde 42703/PGRST204 ao pedi-la: aí a consulta se refaz sem ela (todo
 * cupom vale como "codigo"), em vez de virar "não consegui conferir" sempre.
 */
async function avisosDosCuponsCitados(
  codigos: string[],
  cuponsLigados: boolean,
  targetUserId?: string,
): Promise<string[]> {
  // Chave geral da tela de Cupons desligada: o servidor recusa qualquer código
  // e o checkout nem mostra o campo, então conferir cupom por cupom é inútil.
  if (!cuponsLigados) {
    return [
      "Os cupons de desconto estão desligados na sua loja. Ligue em Cupons antes de divulgar um código",
    ];
  }
  try {
    const filtro = filtroDosCodigosCitados(codigos);
    let resposta = await comPrazo(
      Promise.resolve(
        supabase
          .from("coupons")
          .select(
            "id, code, active, valid_until, usage_limit, usage_count, alcance",
          )
          .or(filtro),
      ),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
    );
    if (
      resposta.error &&
      ["42703", "PGRST204"].includes(String(resposta.error.code))
    ) {
      resposta = (await comPrazo(
        Promise.resolve(
          supabase
            .from("coupons")
            .select("id, code, active, valid_until, usage_limit, usage_count")
            .or(filtro),
        ),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      )) as typeof resposta;
    }
    if (resposta.error) throw resposta.error;
    const cupons = (resposta.data ?? []) as unknown as CupomDaLoja[];
    const agora = new Date();
    const avisos: string[] = [];
    const destinatarioId = uuidDeUsuarioValido(targetUserId);
    for (const codigo of codigos) {
      const cupom = cupomDoCodigoCitado(codigo, cupons);
      let clienteNaListaDoCupom: boolean | undefined;
      if (destinatarioId && cupom?.alcance === "exclusivo") {
        if (!cupom.id)
          throw new Error("Cupom sem identificador para conferir a lista");
        const lista = await comPrazo(
          Promise.resolve(
            supabase
              .from("cupom_clientes")
              .select("user_id")
              .eq("coupon_id", cupom.id)
              .eq("user_id", destinatarioId)
              .maybeSingle(),
          ),
          PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        );
        if (lista.error) throw lista.error;
        clienteNaListaDoCupom = lista.data !== null;
      }
      const problema = problemaDoCupom(codigo, cupons, agora, {
        clienteNaListaDoCupom,
      });
      if (problema) avisos.push(mensagemDoProblemaDoCupom(codigo, problema));
    }
    return avisos;
  } catch (err) {
    console.error("Erro ao conferir os cupons citados:", err);
    return ["Não consegui conferir se o cupom citado existe na sua loja"];
  }
}

type ContinuacaoDePush = {
  mensagem: MensagemPush;
  tokens: TokenPush[];
  administrador: string;
  logId: string;
  entregues: number;
  incertos?: number;
};

function enviarLotePush(mensagem: MensagemPush, tokens: TokenPush[]) {
  return gravarComPrazo(
    supabase.functions.invoke("send-push", { body: { ...mensagem, tokens } }),
    PRAZO_DA_EDGE_DE_ENVIO_DE_PUSH_MS,
  ).catch((error: unknown) => ({ data: null, error }));
}

function textoDeAvisoDeErroDeLote(
  incertos: number,
  naoTentados: number,
  podeContinuar: boolean,
): string {
  const parteIncertos =
    incertos === 1
      ? "1 aparelho pode já ter recebido esta campanha"
      : `${incertos} aparelhos podem já ter recebido esta campanha`;
  if (podeContinuar && naoTentados > 0) {
    const parteContinuar =
      naoTentados === 1
        ? "Continuar envia só 1 aparelho que nem foi tentado."
        : `Continuar envia só os ${naoTentados} que nem foram tentados.`;
    return `${parteIncertos}; ${parteContinuar}`;
  }
  return `${parteIncertos} e não sobrou nenhum aparelho sem tentativa; por isso não há como continuar sem repetir o aviso.`;
}

export const AdminPushView = memo(function AdminPushView({
  onNavigate,
  targetUserId,
  onSetDirty,
}: AdminPushViewProps) {
  const { user } = useAuth();
  const destinatarioValido = uuidDeUsuarioValido(targetUserId);
  const montadoRef = useRef(true);
  const usuarioAtualRef = useRef(user?.id);
  usuarioAtualRef.current = user?.id;
  const isOffline = useOnlineStatus();
  // Loja pausada ou em manutenção: o aviso sai, mas a cliente que toca nele não
  // consegue pedir. A tela só AVISA (o aviso pode ser sobre um pedido já feito).
  const situacaoDasVendas = useSituacaoDasVendas(Boolean(user));
  const fraseDaLojaParada =
    !situacaoDasVendas || situacaoDasVendas.aceita
      ? null
      : situacaoDasVendas.motivo === "manutencao"
        ? "Sua loja está em manutenção."
        : situacaoDasVendas.motivo === "vendas_pausadas"
          ? "Sua loja está com as vendas pausadas."
          : null;
  const { config, isLoaded: configLoaded, updateConfig } = useStore();
  const [isUpdatingConfig, setIsUpdatingConfig] = useState(false);
  const [isSocialProofExpanded, setIsSocialProofExpanded] = useState(false);

  const handleToggleRealTimeSalesAlerts = async (checked: boolean) => {
    if (isOffline) {
      toast.error("Você está offline");
      return;
    }
    setIsUpdatingConfig(true);
    try {
      // O toast de erro sai de dentro do `updateConfig`; aqui só não se segue
      // em frente. Antes o retorno era `void` e o sucesso era anunciado mesmo
      // quando a gravação falhava (ADMIN-010, #94).
      const salvou = await updateConfig(
        { realTimeSalesAlerts: checked },
        { silentSuccess: true },
      );
      if (!salvou) return;
      toast.success(
        checked
          ? "Notificações de prova social ativadas"
          : "Notificações de prova social desativadas",
      );
    } catch (err) {
      console.error(err);
      toast.error("Erro ao atualizar a configuração");
    } finally {
      setIsUpdatingConfig(false);
    }
  };
  const [loading, setLoading] = useState(false);
  const envioEmAndamento = useRef(false);
  const ligandoAvisosRef = useRef(false);
  const [ligandoAvisos, setLigandoAvisos] = useState(false);
  const [religandoAvisos, setReligandoAvisos] = useState(false);
  const [desligandoAvisos, setDesligandoAvisos] = useState(false);
  const [continuacao, setContinuacao] = useState<ContinuacaoDePush | null>(
    null,
  );
  const [estadoDaContinuacao, setEstadoDaContinuacao] = useState("");
  const anuncioDaContinuacao = useRef<HTMLParagraphElement>(null);
  const lotePendente =
    continuacao?.administrador === user?.id ? continuacao : null;
  // Texto (título + corpo) para o qual a tela JÁ avisou que o cupom citado não
  // confere. O segundo toque no enviar, com o mesmo texto, segue: quem insiste
  // sabe o que faz (o aviso é de apoio, a leitura do texto é heurística).
  const textoJaAvisadoDeCupom = useRef<string | null>(null);
  // Id do aviso avulso no sino (cliente específica sem aparelho), gerado no
  // aparelho e o MESMO em toda nova tentativa do mesmo texto para a mesma
  // cliente: se a conexão cai depois de o banco gravar, repetir bate na chave
  // primária (23505 `notificacoes_pkey`) em vez de pôr um segundo aviso igual.
  const idDoAvisoAvulso = useRef<{ chave: string; id: string } | null>(null);
  const [showHelpModal, setShowHelpModal] = useState(false);
  // O quarto contador (achado do revisor sobre o commit 6e406b4, em
  // 20/08/2026): nascia em `useState(0)` e o `if (!error) setSubCount(...)`
  // não fazia nada quando a consulta falhava — ficava preso em 0 para
  // sempre, indistinguível de uma loja sem ninguém cadastrado. `null` é
  // "ainda não medi ou não consegui medir"; `0` só aparece depois que o
  // banco respondeu de verdade. Mesma convenção de `segmentCounts` acima.
  const [subCount, setSubCount] = useState<ContagemMedida>(null);
  const [notification, setNotification] = useState({
    title: "",
    body: "",
    url: "/",
  });
  const notificationAtualRef = useRef(notification);
  useEffect(() => {
    notificationAtualRef.current = notification;
  }, [notification]);

  const limparMensagemEnviada = (enviada: typeof notification) => {
    const aindaEhEnviada = (atual: typeof notification) =>
      atual.title === enviada.title &&
      atual.body === enviada.body &&
      atual.url === enviada.url;
    // A conclusão de X não pode apagar Y, escolhida enquanto o envio aguardava.
    if (!aindaEhEnviada(notificationAtualRef.current)) return;
    setNotification((atual) =>
      aindaEhEnviada(atual) ? { title: "", body: "", url: "/" } : atual,
    );
    setCustomPath("");
  };

  const { confirmar, dialogo } = useConfirmarAcao();
  // O ciclo de vida (religar, inscrição trocada) é da `GuardaDosAvisosDoAparelho`
  // do AdminLayout; esta tela só lê e liga com um toque.
  const { isSupported, permission, subscribe, unsubscribe, subscription } =
    usePushNotifications({ cuidaDoCicloDeVida: false });
  const naoEstaLigado = !subscription || permission !== "granted";
  const precisaInstalarNoIos =
    naoEstaLigado && ehAparelhoDaApple() && !estaComoAppInstalado();
  const precisaLigarAvisos =
    !precisaInstalarNoIos && isSupported && naoEstaLigado;
  const podeGerenciarAvisosLigados = isSupported && !naoEstaLigado;
  const { recordAction } = useVOR();
  const [segment, setSegment] = useState(() => destinatarioValido ?? "all");
  // O quinto contador (achado do revisor sobre a correção do quarto, em
  // 20/08/2026): igual a `subCount`, nascia em `useState(0)` e o
  // `if (!error && data)` de `calculateReach` não fazia nada quando a RPC
  // falhava — o valor medido para o segmento ANTERIOR sobrevivia à falha do
  // segmento seguinte. `null` é "ainda não medi este segmento, ou não
  // consegui".
  const [predictedReach, setPredictedReach] = useState<ContagemMedida>(null);
  const rodadaDoAlcanceRef = useRef(0);
  const rodadaDosAparelhosRef = useRef(0);
  const rodadaDoHistoricoRef = useRef(0);
  const rodadaDosSegmentosRef = useRef(0);
  const rodadaDosProdutosRef = useRef(0);
  const produtosAbortRef = useRef<AbortController | null>(null);
  const ultimaRemedicacaoAoVoltarRef = useRef(0);
  // `history` é `null` ENQUANTO carrega e também quando a consulta falha: quem
  // diferencia é `historyFalhou`. Sem ele a tela dizia "Não foi possível
  // carregar o histórico" antes mesmo de a resposta chegar.
  const [history, setHistory] = useState<any[] | null>(null);
  const [historyFalhou, setHistoryFalhou] = useState(false);
  const [targetUserName, setTargetUserName] = useState<
    | { id: string; status: "encontrado"; nome: string | null }
    | { id: string; status: "nao_encontrado" }
    | { id: string; status: "erro" }
    | null
  >(null);
  const [destType, setDestType] = useState<string>("home");
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [customPath, setCustomPath] = useState<string>("");
  const [filtroDeProduto, setFiltroDeProduto] = useState("");
  const [products, setProducts] = useState<{ id: string; nome: string }[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  // A leitura da lista falhou: sem este aviso, "Abrir um produto específico"
  // virava um link sem produto e ninguém sabia por quê.
  const [erroProdutos, setErroProdutos] = useState(false);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      rodadaDosProdutosRef.current += 1;
      rodadaDosAparelhosRef.current += 1;
      rodadaDoHistoricoRef.current += 1;
      rodadaDosSegmentosRef.current += 1;
      rodadaDoAlcanceRef.current += 1;
      produtosAbortRef.current?.abort();
    };
  }, []);

  const loadProducts = useCallback(async () => {
    produtosAbortRef.current?.abort();
    const controller = new AbortController();
    produtosAbortRef.current = controller;
    const rodada = ++rodadaDosProdutosRef.current;
    setLoadingProducts(true);
    setErroProdutos(false);
    try {
      const { data, error } = await aguardarComPrazo(
        lerEmPaginas(
          (de, ate) => {
            const consulta = supabase
              .from("vw_produtos_public")
              .select("id, nome")
              .eq("ativo", true)
              .order("nome", { ascending: true })
              .order("id", { ascending: true })
              .range(de, ate);
            return typeof consulta.abortSignal === "function"
              ? consulta.abortSignal(controller.signal)
              : consulta;
          },
          { signal: controller.signal },
        ),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => {
          controller.abort();
          return erroDeConsultaSemResposta();
        },
      );
      if (rodada !== rodadaDosProdutosRef.current) return;
      if (!error && data) {
        const validProducts = (data as any[])
          .filter((p) => p.id && p.nome)
          .map((p) => ({ id: p.id as string, nome: p.nome as string }));
        setProducts(validProducts);
        if (validProducts.length > 0) {
          setSelectedProductId(validProducts[0].id);
        }
      } else {
        setErroProdutos(true);
      }
    } catch (err) {
      if (rodada !== rodadaDosProdutosRef.current) return;
      console.error("Erro ao carregar produtos:", err);
      setErroProdutos(true);
    } finally {
      if (produtosAbortRef.current === controller) {
        produtosAbortRef.current = null;
      }
      if (rodada === rodadaDosProdutosRef.current) {
        setLoadingProducts(false);
      }
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // A URL de cada destino mora em `src/lib/destino-do-aviso.ts` (função pura,
  // com a tabela de URLs presa em teste): este componente só guarda a escolha.
  const updateUrl = (type: string, prodId: string, custom: string) => {
    setNotification((prev) => ({
      ...prev,
      url: urlDoDestino(type, prodId, custom),
    }));
  };

  const handleDestTypeChange = (type: string) => {
    // Sem produto na lista, "produto" geraria "/product-detail" sem id, que o
    // efeito de sincronização lê como "Outra página": o destino não troca.
    if (type === "product" && products.length === 0) {
      toast.warning("Nenhum produto disponível para escolher.");
      return;
    }
    setDestType(type);
    // O caminho manual (Avançado) só vale enquanto "Outra página" é o destino:
    // escolher uma tela da lista o esvazia para o campo não mostrar um caminho
    // que o aviso já não leva.
    setCustomPath("");
    updateUrl(type, selectedProductId, "");
  };

  const handleProductChange = (prodId: string) => {
    setSelectedProductId(prodId);
    updateUrl(destType, prodId, customPath);
  };

  // Digitar no Avançado É escolher a "outra página": o destino vira `custom`.
  // Campo vazio volta para a página inicial (a URL "" é lida como "home").
  // O campo devolve o valor também ao perder o foco SEM mudança, e ele existe
  // sempre (o Avançado só o esconde): sem a guarda, focar e sair viraria
  // "escolhi outra página" e zeraria o destino já escolhido na lista.
  const handleCustomPathChange = (val: string) => {
    if (val === customPath) return;
    setCustomPath(val);
    setDestType("custom");
    updateUrl("custom", selectedProductId, val);
  };

  useEffect(() => {
    // O formato antigo não é uma entrada do app. Mantém como manual para
    // a validação barrá-lo, em vez de tratá-lo como produto já escolhido.
    if (customPath.startsWith("/product/") && customPath === notification.url)
      return;
    const destino = destinoDaUrl(notification.url);
    if (destType !== destino.tipo) setDestType(destino.tipo);
    if (
      destino.idDoProduto !== null &&
      selectedProductId !== destino.idDoProduto
    )
      setSelectedProductId(destino.idDoProduto);
    if (destino.caminho !== null && customPath !== destino.caminho)
      setCustomPath(destino.caminho);
    // O destino virou uma tela da lista (ex.: um modelo pronto): o caminho
    // manual que sobrou não é mais o do aviso. Um caminho que é a própria URL
    // (digitou "/cart" à mão) fica como está.
    if (
      destino.tipo !== "custom" &&
      customPath !== "" &&
      customPath !== notification.url
    )
      setCustomPath("");
  }, [notification.url]);

  // A consulta mantém a ordem estável para paginar. Só a lista exibida
  // muda de ordem, sem trocar o produto escolhido por padrão.
  const produtosOrdenados = useMemo(
    () =>
      [...products].sort((a, b) =>
        a.nome.localeCompare(b.nome, "pt-BR", {
          numeric: true,
          sensitivity: "base",
        }),
      ),
    [products],
  );

  // Produtos que o filtro por nome deixa à vista. O produto já escolhido fica
  // sempre na lista: sem ele o seletor ficaria vazio enquanto o aviso sairia
  // com aquele produto.
  const produtosVisiveis = (() => {
    const termo = normalizeText(filtroDeProduto);
    if (!termo) return produtosOrdenados;
    return produtosOrdenados.filter(
      (p) =>
        p.id === selectedProductId || normalizeText(p.nome).includes(termo),
    );
  })();

  useEffect(() => {
    let superada = false;
    setTargetUserName(null);
    if (destinatarioValido) {
      setSegment(destinatarioValido);
      const fetchUserName = async () => {
        try {
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              supabase
                .from("profiles")
                .select("full_name")
                .eq("id", destinatarioValido)
                .single(),
            ),
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            () => erroDeConsultaSemResposta(),
          );
          if (superada) return;
          if (error) {
            const codigo =
              typeof error === "object" && "code" in error
                ? (error as { code?: unknown }).code
                : undefined;
            setTargetUserName({
              id: destinatarioValido,
              status: codigo === "PGRST116" ? "nao_encontrado" : "erro",
            });
            return;
          }
          if (!data) {
            setTargetUserName({
              id: destinatarioValido,
              status: "nao_encontrado",
            });
            return;
          }
          setTargetUserName({
            id: destinatarioValido,
            status: "encontrado",
            nome: data.full_name ?? null,
          });
        } catch {
          if (!superada) {
            setTargetUserName({ id: destinatarioValido, status: "erro" });
          }
        }
      };
      fetchUserName();
    } else {
      setSegment("all");
    }
    return () => {
      superada = true;
    };
  }, [destinatarioValido]);

  const destinatarioAtual =
    destinatarioValido && targetUserName?.id === destinatarioValido
      ? targetUserName
      : null;
  const destinatarioNaoEncontrado =
    destinatarioAtual?.status === "nao_encontrado";

  const fetchSubscribers = useCallback(async () => {
    // Leituras sobrepostas (montagem, foco, fim de envio): a que COMEÇOU por
    // último é a que vale. Sem isto, a resposta antiga que chega depois
    // repunha um total velho (0) e travava o envio para todos. Mesmo padrão
    // de `rodadaDoAlcanceRef`.
    const rodada = ++rodadaDosAparelhosRef.current;
    try {
      // "Todos os clientes" é medido pela MESMA regra do envio
      // (`get_segmented_push_count` 'all' replica `get_segmented_push_targets`
      // 'all'): a contagem direta da tabela incluía o aparelho da equipe da
      // loja, que o envio deixa de fora (20261693000000) — a tela dizia 1, a
      // pergunta "Push para 1 aparelho inscrito" e o envio achava 0.
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          (supabase.rpc as any)("get_segmented_push_count", {
            p_segment: "all",
          }),
        ) as Promise<{ data: number | null; error: unknown }>,
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (rodada !== rodadaDosAparelhosRef.current) return;

      // Consulta falhou: `null`, nunca `0` — zero é a afirmação de que a loja
      // não tem ninguém cadastrado, e isso só se pode dizer depois de medir.
      setSubCount(
        error || data === null || data === undefined ? null : Number(data),
      );
    } catch {
      if (rodada === rodadaDosAparelhosRef.current) setSubCount(null);
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    const rodada = ++rodadaDoHistoricoRef.current;
    // Nova tentativa: a falha anterior sai da tela e volta "Carregando…".
    setHistoryFalhou(false);
    try {
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          supabase
            .from("push_notifications_log")
            .select("*")
            .not("title", "in", filtroDeTitulosDeRespostaDaLoja())
            .order("sent_at", { ascending: false })
            .limit(LIMITE_DA_BUSCA_DO_HISTORICO),
        ),
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (rodada !== rodadaDoHistoricoRef.current) return;

      // PAINEL-08: `null` em falha — `history` nasce `[]` e o render
      // exibia "Nenhuma mensagem enviada" para uma falha de rede. O
      // subCount ao lado (linha 244) já usava null; o histórico não.
      //
      // Só campanhas: as linhas "Sua pergunta/avaliação foi respondida!" que as
      // RPCs de resposta da loja gravam neste log não são envio nenhum — a
      // busca já exclui essas respostas; a tela também filtra por precaução.
      setHistoryFalhou(!!error || !data);
      setHistory(error || !data ? null : somenteCampanhasReais(data));
    } catch {
      if (rodada !== rodadaDoHistoricoRef.current) return;
      setHistoryFalhou(true);
      setHistory(null);
    }
  }, []);

  // Achado 6 da auditoria de 20/08/2026: dos quatro botões de público, só o
  // segmento SELECIONADO era medido de verdade — os outros três eram
  // `subCount * 0,3 / 0,25 / 0,45`, escritos aqui no componente. Agora os
  // três não selecionados também vêm da mesma RPC que já mede o
  // selecionado (`get_segmented_push_targets`), e `null` (medição ainda não
  // chegou, ou falhou) não vira zero — vira traço no rótulo
  // (`rotuloDaContagem`). Zero é uma afirmação forte demais para chutar.
  const [segmentCounts, setSegmentCounts] = useState<{
    vip: ContagemMedida;
    inactive: ContagemMedida;
    new: ContagemMedida;
  }>({ vip: null, inactive: null, new: null });

  const fetchSegmentCounts = useCallback(async () => {
    const rodada = ++rodadaDosSegmentosRef.current;
    const segmentosNaoSelecionaveisPeloTodos = [
      "vip",
      "inactive",
      "new",
    ] as const;
    // Laudo 29/08 (achado config 18): medir público não precisa baixar a
    // credencial de envio de cada aparelho. `get_segmented_push_count`
    // replica os filtros da `get_segmented_push_targets` e devolve só o
    // número — a original fica para o ENVIO, que precisa das linhas.
    const resultados = await Promise.all(
      segmentosNaoSelecionaveisPeloTodos.map(async (seg) => {
        try {
          const { data, error } = await aguardarComPrazo(
            Promise.resolve(
              (supabase.rpc as any)("get_segmented_push_count", {
                p_segment: seg,
              }),
            ) as Promise<{ data: number | null; error: unknown }>,
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
            () => erroDeConsultaSemResposta(),
          );
          if (error || data === null || data === undefined) return null;
          return Number(data);
        } catch (err) {
          if (rodada === rodadaDosSegmentosRef.current) {
            console.error(`Erro ao medir o segmento ${seg}:`, err);
          }
          return null;
        }
      }),
    );
    if (rodada !== rodadaDosSegmentosRef.current) return;
    setSegmentCounts({
      vip: resultados[0],
      inactive: resultados[1],
      new: resultados[2],
    });
  }, []);

  useEffect(() => {
    fetchSubscribers();
    fetchHistory();
    fetchSegmentCounts();
  }, [fetchSubscribers, fetchHistory, fetchSegmentCounts]);

  const calculateReach = useCallback(async () => {
    const rodada = ++rodadaDoAlcanceRef.current;
    if (segment === "all") {
      // `predictedReach` só é lido quando `segment !== "all"` (ver
      // `effectiveReach`/`reachExibido`), então este valor nunca aparece na
      // tela para "all" — mas mantém os dois em sincronia mesmo assim.
      setPredictedReach(subCount);
      return;
    }

    // Zera ANTES do `await`: enquanto a nova medição está no ar, ou se ela
    // falhar, o valor do segmento ANTERIOR não pode sobreviver — senão a
    // tela mostra, para o segmento recém-selecionado, um número que nunca
    // foi medido para ele (achado do revisor sobre a correção do quarto
    // contador, 20/08/2026).
    setPredictedReach(null);
    if (!NOME_DO_PUBLICO_POR_ID.has(segment) && !ehUuidValido(segment)) {
      return;
    }
    try {
      // Mesma emenda da medição dos segmentos: a previsão de alcance é um
      // número — a função de contagem devolve ele sem baixar credencial.
      const { data, error } = await aguardarComPrazo(
        Promise.resolve(
          (supabase.rpc as any)("get_segmented_push_count", {
            p_segment: segment,
          }),
        ) as Promise<{ data: number | null; error: unknown }>,
        PRAZO_DA_CONSULTA_DO_PAINEL_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (rodada !== rodadaDoAlcanceRef.current) return;
      if (!error && data !== null && data !== undefined) {
        setPredictedReach(Number(data));
      } else {
        setPredictedReach(null);
      }
    } catch (err) {
      if (rodada !== rodadaDoAlcanceRef.current) return;
      console.error("Error calculating reach:", err);
      setPredictedReach(null);
    }
  }, [segment, subCount]);

  useEffect(() => {
    calculateReach();
  }, [calculateReach]);

  // Achado 3 (menor) da revisão cruzada do PR 549 (recado 20260912-2320):
  // as contagens dos chips nasciam SÓ no efeito de montagem — e o chip de
  // zero nasce desativado, então "cliente novo cadastrou com a tela aberta"
  // deixava o chip travado no zero para sempre, sem caminho de remedir (o
  // clique que remedeia a medição só existe para chip ativo; antes do rádio
  // era assim que se remedava). Remede-se do jeito barato: o foco voltando
  // à janela/aba mede os segmentos de novo. O desenho aprovado na direção B
  // (zero desativado com o motivo na cara) segue igual — só a MEDIDA deixa
  // de congelar.
  //
  // Achado do bot de revisão do GitHub sobre o ef4c1ee: o foco remediava só
  // os segmentos — o público "Todos" (`subCount`) e o alcance do segmento
  // selecionado (`predictedReach`) congelavam na mesma situação. Agora o
  // foco remedeia os três. (O bloco mora DEPOIS do `calculateReach` porque
  // o array de dependências o lê — declará-lo acima seria TDZ.)
  useEffect(() => {
    const remedirAoVoltar = () => {
      if (document.visibilityState !== "visible") return;
      const agora = Date.now();
      if (
        ultimaRemedicacaoAoVoltarRef.current !== 0 &&
        agora - ultimaRemedicacaoAoVoltarRef.current <
          MINIMO_ENTRE_REMEDICOES_AO_VOLTAR_MS
      ) {
        return;
      }
      ultimaRemedicacaoAoVoltarRef.current = agora;
      fetchSegmentCounts();
      fetchSubscribers();
      if (segment !== "all") {
        calculateReach();
      }
    };
    window.addEventListener("focus", remedirAoVoltar);
    document.addEventListener("visibilitychange", remedirAoVoltar);
    return () => {
      window.removeEventListener("focus", remedirAoVoltar);
      document.removeEventListener("visibilitychange", remedirAoVoltar);
    };
  }, [fetchSubscribers, fetchSegmentCounts, calculateReach, segment]);

  // "Novos em 7 dias" e "Inativos há 30 dias" são medidos pelo servidor com o
  // dia de HOJE dele: com a tela aberta de um dia para o outro os grupos
  // seguiam com a janela de ontem. A virada do dia mede de novo, só na virada
  // (a tela só existe montada enquanto é a atual; aba escondida deixa para a
  // volta ao foco, que já mede).
  const dia = useDiaDeSaoPaulo();
  const diaMedido = useRef(dia);
  useEffect(() => {
    if (diaMedido.current === dia) return;
    diaMedido.current = dia;
    if (document.visibilityState !== "visible") return;
    fetchSegmentCounts();
    fetchSubscribers();
    if (segment !== "all") calculateReach();
  }, [dia, fetchSubscribers, fetchSegmentCounts, calculateReach, segment]);

  // Rascunho não enviado = pendência para o APP (onSetDirty): é guarda de
  // navegação — sair da tela com texto não enviado avisa antes de perder.
  // A composição é cartão fixo (nada desmonta o formulário), então o
  // comentário anterior — que dizia "fechar desmontaria e descartaria o
  // rascunho" — afirmava uma perda que o código nunca produziu (revisão do
  // lote B, 12/09/2026).
  const rascunhoPendente =
    nomeTemConteudoVisivel(notification.title) ||
    nomeTemConteudoVisivel(notification.body);

  useEffect(() => {
    if (!onSetDirty) return;
    onSetDirty(rascunhoPendente);
    return () => {
      onSetDirty(false);
    };
  }, [rascunhoPendente, onSetDirty]);

  const handleTestSubscription = async () => {
    if (ligandoAvisosRef.current) return;
    if (isOffline) {
      toast.error("Você está offline", {
        description:
          "Não é possível se inscrever para notificações de teste sem conexão.",
      });
      return;
    }
    ligandoAvisosRef.current = true;
    setLigandoAvisos(true);
    try {
      // `subscribe()` devolve `undefined` sem lançar quando a conta mudou no
      // meio do toque: nada foi inscrito, então nada a atualizar. O botão
      // acompanha `subscription` do hook, que só muda numa inscrição real.
      const nova = await subscribe();
      if (!nova) return;
      fetchSubscribers();
    } catch {
      // Error handled in hook
    } finally {
      ligandoAvisosRef.current = false;
      setLigandoAvisos(false);
    }
  };

  const handleReligarAvisos = async () => {
    if (ligandoAvisosRef.current) return;
    if (isOffline) {
      toast.error("Você está offline", {
        description:
          "Não é possível religar os avisos neste aparelho sem conexão.",
      });
      return;
    }
    ligandoAvisosRef.current = true;
    setReligandoAvisos(true);
    try {
      if (typeof unsubscribe === "function") {
        const desligou = await unsubscribe();
        if (!desligou) return;
      }
      const nova = await subscribe();
      if (!nova) return;
      fetchSubscribers();
    } catch {
      // Error handled in hook
    } finally {
      ligandoAvisosRef.current = false;
      setReligandoAvisos(false);
    }
  };

  const handleDesligarAvisos = async () => {
    if (ligandoAvisosRef.current || typeof unsubscribe !== "function") return;
    if (isOffline) {
      toast.error("Você está offline", {
        description:
          "Não é possível desligar os avisos neste aparelho sem conexão.",
      });
      return;
    }
    ligandoAvisosRef.current = true;
    setDesligandoAvisos(true);
    try {
      const desligou = await unsubscribe();
      if (!desligou) return;
      fetchSubscribers();
    } catch {
      // Error handled in hook
    } finally {
      ligandoAvisosRef.current = false;
      setDesligandoAvisos(false);
    }
  };

  const continuarEnvio = async () => {
    if (!lotePendente || envioEmAndamento.current || isOffline) return;
    const {
      mensagem,
      tokens,
      logId,
      administrador,
      entregues: entreguesAnteriores,
    } = lotePendente;
    envioEmAndamento.current = true;
    setLoading(true);
    anuncioDaContinuacao.current?.focus();
    setContinuacao(null);
    setEstadoDaContinuacao(
      tokens.length === 1
        ? "Enviando para o aparelho não tentado…"
        : "Enviando para os aparelhos não tentados…",
    );

    try {
      const resultado = await enviarTokensEmLotes({
        mensagem,
        tokens,
        enviarLote: enviarLotePush,
        deveParar: () =>
          !montadoRef.current || usuarioAtualRef.current !== administrador,
        exigirSomaExata: true,
      });

      if (resultado.interrompido) {
        if (
          usuarioAtualRef.current === administrador &&
          resultado.entregues > 0
        ) {
          await gravarComPrazo(
            supabase
              .from("push_notifications_log")
              .update({
                recipient_count: entreguesAnteriores + resultado.entregues,
              })
              .eq("id", logId),
          ).catch(() => {});
        }
        return;
      }

      if (resultado.lotesConfirmados === 0) {
        setEstadoDaContinuacao(
          "Não foi possível confirmar a continuação. Alguns aparelhos podem ter recebido; reenviar pode duplicar o aviso.",
        );
        return;
      }

      const enviados = resultado.entregues;
      const falharam = resultado.falharam;
      const naoTentados = resultado.naoTentados;
      const incertos = resultado.incertos;
      const entregues = entreguesAnteriores + enviados;
      const podeContinuar = resultado.tokensRestantes.length > 0;
      if (podeContinuar) {
        setContinuacao({
          ...lotePendente,
          entregues,
          tokens: resultado.tokensRestantes,
          incertos,
        });
      }
      const semConfirmacao = Math.min(
        falharam,
        contarPushSemConfirmacao(resultado.falhas ?? []),
      );
      const resultadoDasFalhas = semConfirmacao
        ? `${falharam - semConfirmacao} com falha, ${semConfirmacao} sem confirmação`
        : `${falharam} com falha`;
      setEstadoDaContinuacao(
        resultado.parouPor === "erro_de_lote" && incertos > 0
          ? `Continuação: envio aceito para ${enviados} de ${tokens.length} ${tokens.length === 1 ? "aparelho" : "aparelhos"}; ${resultadoDasFalhas}. ${textoDeAvisoDeErroDeLote(incertos, naoTentados, podeContinuar)}`
          : `Continuação: envio aceito para ${enviados} de ${tokens.length} ${tokens.length === 1 ? "aparelho" : "aparelhos"}; ${resultadoDasFalhas} e ${naoTentados} ${naoTentados === 1 ? "não tentado" : "não tentados"}.`,
      );

      if (enviados > 0) {
        const { error: ajusteError } = await gravarComPrazo(
          supabase
            .from("push_notifications_log")
            .update({ recipient_count: entregues })
            .eq("id", logId),
        ).catch((error: unknown) => ({ error }));
        if (ajusteError && montadoRef.current) {
          toast.warning(
            "O envio foi aceito, mas o número de aparelhos não foi atualizado no histórico.",
          );
        }
      }
      if (!montadoRef.current || usuarioAtualRef.current !== administrador) {
        return;
      }
      fetchHistory();
      fetchSubscribers();
      fetchSegmentCounts();
      if (segment !== "all") calculateReach();
    } finally {
      envioEmAndamento.current = false;
      if (montadoRef.current) setLoading(false);
    }
  };

  const handleSend = async () => {
    if (destinatarioNaoEncontrado) {
      toast.error("Cliente não encontrado");
      return;
    }
    if (isOffline) {
      toast.error("Você está offline", {
        description: "Não é possível enviar notificações push sem conexão.",
      });
      return;
    }
    // `trim()` não tira U+200B, U+00AD, marcas de direção...: o aviso sairia em
    // branco para todos os clientes (e envio não se desfaz).
    if (
      !nomeTemConteudoVisivel(notification.title) ||
      !nomeTemConteudoVisivel(notification.body)
    ) {
      toast.error("Preencha título e mensagem");
      return;
    }
    if (destinoDeProdutoSemIdValido(notification.url)) {
      toast.error("Escolha o produto que o aviso vai abrir", {
        description:
          'Em "Ao tocar na mensagem", escolha um produto da lista ou outra tela.',
      });
      return;
    }
    if (destType === "custom") {
      const caminho = notification.url.split(/[?#]/)[0];
      const primeiraTela = caminho.split("/")[1];
      // O app lê o caminho INTEIRO (menos uma barra no fim): "/orders/123" não
      // é tela e cairia na página inicial, mesmo com "orders" na lista.
      const nomeDaTela = caminho.slice(1).replace(/\/$/, "");
      if (
        !caminho.startsWith("/") ||
        caminho.startsWith("//") ||
        primeiraTela.startsWith("admin") ||
        (caminho !== "/" &&
          !TELAS_DE_ENTRADA.some((tela) => tela === nomeDaTela))
      ) {
        toast.error(
          "Esse endereço não existe no app: a cliente cairia na página inicial",
        );
        return;
      }
      if (
        nomeDaTela === "order-details" &&
        !idDePedidoDoPainel(
          new URL(notification.url, "https://loja.example").searchParams.get(
            "id",
          ),
        )
      ) {
        toast.error("Link de pedido inválido");
        return;
      }
    }
    // O botão já fica travado com o marcador no texto; esta guarda cobre o
    // caminho em que o clique chega mesmo assim. "[CÓDIGO DO SEU CUPOM]" nunca
    // vai para o celular de cliente.
    if (temMarcadorPendente(notification.title, notification.body)) {
      toast.error("Troque o marcador pelo código do seu cupom", {
        description: `Troque ${MARCADOR_DO_CUPOM} pelo código do cupom que você criou em Cupons.`,
      });
      return;
    }

    // Campanhas pedem aceite antes de consultar os destinatários. Só o
    // cliente específico não pergunta: é uma pessoa, escolhida de propósito.
    const paraTodos = segment === "all";
    const nomeDoGrupo = NOME_DO_PUBLICO_POR_ID.get(segment);
    const confirmarCampanha = (total: number, mudanca?: string) =>
      confirmar({
        titulo: paraTodos
          ? "Enviar para todos os clientes?"
          : `Enviar para "${nomeDoGrupo}"?`,
        valor: paraTodos
          ? `Push para ${textoDeAlcanceEmAparelhos(total)} ${total === 1 ? "inscrito" : "inscritos"}`
          : textoDeAlcanceEmAparelhos(total),
        texto: [
          mudanca,
          paraTodos
            ? `Aviso: "${notification.title.trim()}".`
            : `O aviso "${notification.title.trim()}" vai agora para o grupo "${nomeDoGrupo}".`,
          paraTodos
            ? "Aviso no sino para as contas que já existem na loja, mesmo sem push."
            : undefined,
          "Depois de enviar, não dá para desfazer.",
        ]
          .filter(Boolean)
          .join("\n\n"),
        verbo: "Enviar agora",
      });
    let totalAceito: number | null = null;
    if (paraTodos || nomeDoGrupo) {
      if (reachExibido === null || reachExibido <= 0) return;
      if (!(await confirmarCampanha(reachExibido))) return;
      totalAceito = reachExibido;
    }

    // O objeto deste render é o instantâneo usado por todo o envio.
    const mensagemEnviada = notification;
    if (envioEmAndamento.current) return;
    envioEmAndamento.current = true;
    setLoading(true);
    try {
      if (!user) throw new Error("Administrador não autenticado");
      const administradorDoEnvio = user.id;
      if (!NOME_DO_PUBLICO_POR_ID.has(segment) && !ehUuidValido(segment)) {
        return;
      }

      // Promessa de cupom: se o texto cita um código, a loja precisa ter esse
      // cupom ativo — senão a cliente digita e lê "O cupom X não existe".
      const codigosCitados = codigosDeCupomCitados(
        notification.title,
        notification.body,
      );
      const chaveDoTexto = `${notification.title}\n${notification.body}`;
      if (
        codigosCitados.length > 0 &&
        textoJaAvisadoDeCupom.current !== chaveDoTexto
      ) {
        const avisos = await avisosDosCuponsCitados(
          codigosCitados,
          config.enableCoupons !== false,
          destinatarioValido,
        );
        if (avisos.length > 0) {
          textoJaAvisadoDeCupom.current = chaveDoTexto;
          toast.error(avisos.join(". "), {
            description:
              "Crie ou ative o cupom em Cupons, ou troque o código no texto. Se está tudo certo, toque em enviar de novo.",
            duration: 10000,
          });
          return;
        }
      }

      // A RPC devolve no máximo 1.000 linhas por chamada: pagina, senão o
      // envio para quem passa disso cortava o resto em silêncio. A ordem fixa
      // por `endpoint` mantém as páginas sem repetir nem pular aparelho.
      // Cada página tem prazo: rede que conecta e não responde deixava o botão
      // em "Enviando..." para sempre, sem nenhum envio começado. Estourou, cai
      // no `catch` e o `finally` solta o botão. A leitura não grava nada.
      const { data: targets, error: targetError } = await lerEmPaginas(
        (de, ate) =>
          comPrazo(
            Promise.resolve(
              (supabase.rpc as any)("get_segmented_push_targets", {
                p_segment: segment,
              })
                .order("endpoint", { ascending: true })
                .range(de, ate),
            ),
            PRAZO_DA_CONSULTA_DO_PAINEL_MS,
          ),
      );

      if (targetError) throw targetError;

      // A leitura é por endereço (agrupa por empresa); o ENVIO intercala, para o
      // teto de tempo da send-push não cortar sempre iPhone/Windows.
      const targetList = intercalarPorServico(targets as any[]);
      const finalRecipientCount = targetList?.length || 0;

      // Só a lista que acabou de ser lida pode sair após o novo aceite.
      // Antes dele não há histórico, aviso no sino nem disparo de push.
      const mudancaNoAlcance =
        totalAceito !== null && finalRecipientCount !== totalAceito
          ? `O número de aparelhos mudou de ${totalAceito} para ${finalRecipientCount}.`
          : undefined;
      if (
        totalAceito !== null &&
        finalRecipientCount > totalAceito &&
        !(await confirmarCampanha(finalRecipientCount, mudancaNoAlcance))
      ) {
        return;
      }
      const avisoDeAlcanceMenor =
        totalAceito !== null && finalRecipientCount < totalAceito
          ? mudancaNoAlcance
          : undefined;

      if (finalRecipientCount === 0) {
        // Achado 8 da auditoria de 20/08/2026: para "Mensagem para Cliente
        // Específico" (`targetUserId`), o `return` engolia até o aviso
        // dentro do app — que não depende de push nenhum. Das duas metades
        // do recurso, só a de push fica sem alvo aqui; a outra continua
        // funcionando, então ela continua acontecendo. Segmento (sem
        // `targetUserId`) não tem essa segunda metade: `all` grava aviso
        // para todo mundo, e os demais segmentos não têm um destinatário
        // único para gravar — por isso o comportamento deles não muda.
        if (destinatarioValido) {
          const chaveDoAviso = JSON.stringify([
            destinatarioValido,
            notification.title,
            notification.body,
            notification.url,
            segment,
          ]);
          const idDoAviso =
            idDoAvisoAvulso.current?.chave === chaveDoAviso
              ? idDoAvisoAvulso.current.id
              : gerarUuidV4();
          idDoAvisoAvulso.current = { chave: chaveDoAviso, id: idDoAviso };
          try {
            // Conserto 4 (revisão sobre o commit 8292d27, 20/08/2026): o
            // cliente do Supabase NÃO lança exceção quando o Postgrest
            // recusa a linha — ele resolve com `{ error }` preenchido. Sem
            // conferir isso (como `targetError` e `logError` já conferem,
            // acima), o `catch` nunca disparava e a tela anunciava sucesso
            // e limpava o formulário mesmo sem ter gravado nada.
            const { error: inAppInsertError } = await gravarComPrazo(
              supabase.from("notificacoes").insert({
                id: idDoAviso,
                titulo: notification.title,
                mensagem: notification.body,
                tipo: "aviso",
                usuario_id: destinatarioValido,
                dados: { segment, action_url: notification.url },
              }),
            );
            // 23505 na chave primária: a tentativa anterior já gravou ESTE
            // aviso (a resposta é que se perdeu na queda).
            const jaGravado =
              inAppInsertError?.code === "23505" &&
              inAppInsertError.message?.includes('"notificacoes_pkey"');
            if (inAppInsertError && !jaGravado) throw inAppInsertError;
            // Registrado: o próximo envio, mesmo de texto igual, é aviso novo.
            idDoAvisoAvulso.current = null;
            toast.error("Este cliente não tem aparelho inscrito para push", {
              description:
                "A mensagem foi registrada como aviso dentro do app — ele vai ver na próxima vez que abrir a loja.",
            });
            limparMensagemEnviada(mensagemEnviada);
          } catch (inAppErr) {
            console.error("Error saving in-app notification:", inAppErr);
            toast.error(
              inAppErr instanceof PrazoEsgotado
                ? "Sem resposta da rede. O aviso pode ter sido registrado: confira o histórico antes de repetir."
                : ehGravacaoIncerta(inAppErr)
                  ? "A conexão caiu e não sabemos se o aviso foi registrado. Pode enviar de novo: se ele já entrou, não se repete."
                  : "Não foi possível registrar o aviso para este cliente",
            );
          }
        } else {
          toast.error("Nenhum destinatário encontrado para este segmento", {
            description: [
              avisoDeAlcanceMenor,
              "Nada foi enviado ou registrado.",
            ]
              .filter(Boolean)
              .join(" "),
          });
        }
        return;
      }

      // O log nasce com 0 entregas e só sobe quando a edge function CONFIRMAR
      // quantas saíram (PUSH-010). Antes ele nascia com o número de alvos, e
      // era esse número que o histórico mostrava — mesmo quando ninguém
      // recebeu. Se o passo de correção abaixo falhar, o registro fica em 0,
      // que é o padrão honesto: entrega não confirmada.
      const { data: logRow, error: logError } = await gravarComPrazo(
        supabase
          .from("push_notifications_log")
          .insert({
            title: notification.title,
            body: notification.body,
            url: notification.url,
            recipient_count: 0,
            created_by: user?.id,
          })
          .select("id")
          .single(),
      );

      if (logError) throw logError;

      // Parte B da revisão de 20/08/2026: o Conserto 4 checou o `{ error }`
      // só no insert do caminho "alcance zero" (achado 8), logo acima. Estes
      // três — cliente específico COM aparelho, segmento "all" e segmento
      // não vazio — não checavam, e o `catch` abaixo só fazia
      // `console.error`: o push saía e o aviso dentro do app podia falhar
      // em silêncio, sem ninguém saber (cenário: "Todos os Clientes", banco
      // recusa a linha, e quem não tem aparelho nunca é avisado). O push
      // não pode virar falha por causa disso — só marca `avisoNoAppFalhou`
      // para o toast separado logo abaixo do envio.
      let avisoNoAppFalhou = false;
      // Campanha para um grupo: o aviso é gravado em lotes de 100, e um lote
      // pode cair sozinho. Quantos clientes ficaram confirmados, de quantos.
      let avisosNoAppConfirmados = 0;
      let avisosNoAppPedidos = 0;
      try {
        if (destinatarioValido) {
          const { error: avisoError } = await gravarComPrazo(
            supabase.from("notificacoes").insert({
              titulo: notification.title,
              mensagem: notification.body,
              tipo: "aviso",
              usuario_id: destinatarioValido,
              dados: { segment, action_url: notification.url },
            }),
          );
          if (avisoError) avisoNoAppFalhou = true;
        } else if (segment === "all") {
          const { error: avisoError } = await gravarComPrazo(
            supabase.from("notificacoes").insert({
              titulo: notification.title,
              mensagem: notification.body,
              tipo: "aviso",
              usuario_id: null,
              dados: { segment, action_url: notification.url },
            }),
          );
          if (avisoError) avisoNoAppFalhou = true;
        } else {
          const uniqueUserIds = Array.from(
            new Set(targetList.map((t: any) => t.user_id).filter(Boolean)),
          ) as string[];
          if (uniqueUserIds.length > 0) {
            const inAppRows = uniqueUserIds.map((uId) => ({
              titulo: notification.title,
              mensagem: notification.body,
              tipo: "aviso",
              usuario_id: uId,
              dados: { segment, action_url: notification.url },
            }));
            avisosNoAppPedidos = inAppRows.length;
            const chunkSize = 100;
            for (let i = 0; i < inAppRows.length; i += chunkSize) {
              const chunk = inAppRows.slice(i, i + chunkSize);
              const { error: avisoError } = await gravarComPrazo(
                supabase.from("notificacoes").insert(chunk),
              );
              if (avisoError) avisoNoAppFalhou = true;
              else avisosNoAppConfirmados += chunk.length;
            }
          }
        }
      } catch (inAppErr) {
        console.error("Error saving in-app notification:", inAppErr);
        avisoNoAppFalhou = true;
      }

      // Sem resposta da edge (60 s) cai no mesmo caminho de "envio não
      // confirmado" abaixo: alguns clientes podem ter recebido. Quando a lista
      // ultrapassa 200 tokens ou 180 KB UTF-8 reais, fatia em lotes sequenciais
      // abaixo do teto de 256 KB da `send-push`.
      const tokens: TokenPush[] = targetList.map((t: any) => ({
        endpoint: t.endpoint,
        keys: { p256dh: t.p256dh, auth: t.auth },
      }));
      setContinuacao(null);
      setEstadoDaContinuacao("");
      const resultadoDosLotes = await enviarTokensEmLotes({
        mensagem: mensagemEnviada,
        tokens,
        enviarLote: enviarLotePush,
        deveParar: () =>
          !montadoRef.current ||
          usuarioAtualRef.current !== administradorDoEnvio,
      });

      if (resultadoDosLotes.interrompido) {
        if (
          usuarioAtualRef.current === administradorDoEnvio &&
          resultadoDosLotes.envioConfirmado &&
          resultadoDosLotes.entregues > 0
        ) {
          await gravarComPrazo(
            supabase
              .from("push_notifications_log")
              .update({ recipient_count: resultadoDosLotes.entregues })
              .eq("id", logRow.id),
          ).catch(() => {});
        }
        return;
      }

      // A resposta agora traz contagem de verdade. Até 05/08/2026 a função
      // devolvia `{ success: true }` mesmo com todos os envios falhando, e esta
      // tela nem lia o `data` — só o erro do invoke. Resultado: toast verde em
      // cima de zero entrega. Ver PUSH-010 (#80).
      const {
        envioConfirmado,
        ultimoErro: pushError,
        entregues,
        falharam,
        mortos,
        naoTentados,
        incertos,
        falhas: falhasAgregadas,
        parouPor,
      } = resultadoDosLotes;
      const listaDeFalhas = falhasAgregadas ?? [];
      const primeiraFalha = listaDeFalhas[0];
      const detalheDaFalha = primeiraFalha
        ? `${primeiraFalha.quantidade}x ${motivoDaFalhaEmPortugues(primeiraFalha)}`
        : undefined;

      // A send-push preserva a ordem dos tokens e para entre lotes. Só
      // oferecemos Continuar quando já houve entrega (`entregues > 0`) e há
      // tokens restantes nunca tentados — nunca com `entregues === 0` e nunca
      // incluindo o lote incerto que falhou.
      const podeContinuar =
        envioConfirmado &&
        entregues > 0 &&
        resultadoDosLotes.tokensRestantes.length > 0;
      if (podeContinuar) {
        setContinuacao({
          mensagem: mensagemEnviada,
          tokens: resultadoDosLotes.tokensRestantes,
          administrador: administradorDoEnvio,
          logId: logRow.id,
          entregues,
          incertos,
        });
      } else if (
        envioConfirmado &&
        entregues > 0 &&
        parouPor === "erro_de_lote" &&
        incertos > 0
      ) {
        setEstadoDaContinuacao(
          textoDeAvisoDeErroDeLote(incertos, naoTentados, false),
        );
      }

      let avisoDoHistorico: string | undefined;
      if (envioConfirmado && entregues > 0) {
        // O envio já está confirmado: sem resposta aqui só deixa o histórico em
        // 0 (o padrão honesto), nunca vira falha de envio.
        const { error: ajusteError } = await gravarComPrazo(
          supabase
            .from("push_notifications_log")
            .update({ recipient_count: entregues })
            .eq("id", logRow.id),
        ).catch((error: unknown) => ({ error }));
        if (ajusteError) {
          avisoDoHistorico =
            "O envio foi aceito, mas o número de aparelhos não foi atualizado no histórico.";
          console.error(
            "Falha ao corrigir o recipient_count do log:",
            ajusteError,
          );
        }
      }

      if (!envioConfirmado) {
        console.error("Envio de push não confirmado:", pushError);
        toast.error("Não foi possível confirmar o envio", {
          description: [
            avisoDeAlcanceMenor,
            "Sua campanha foi mantida. Alguns clientes podem ter recebido. Se enviar de novo, eles podem receber a mensagem repetida.",
          ]
            .filter(Boolean)
            .join(" "),
        });
      } else if (entregues === 0) {
        const semConfirmacao = listaDeFalhas.some(falhaDePushSemConfirmacao);
        const motivo = semConfirmacao
          ? descricaoDePushSemConfirmacao(listaDeFalhas)
          : (detalheDaFalha ?? "A função não informou o motivo da falha.");
        toast.error(
          semConfirmacao
            ? "Não foi possível confirmar o envio"
            : finalRecipientCount === 1
              ? "O aparelho não recebeu o aviso"
              : `Nenhum dos ${finalRecipientCount} dispositivos recebeu`,
          {
            description: [
              avisoDeAlcanceMenor,
              `${motivo}${naoTentados > 0 ? ` ${naoTentados} ${naoTentados === 1 ? "dispositivo nem chegou a ser tentado" : "dispositivos nem chegaram a ser tentados"} porque o envio demorou demais.` : ""} Sua campanha foi mantida. Se reenviar, o aviso dentro do app também aparece de novo para os clientes.`,
            ]
              .filter(Boolean)
              .join(" "),
          },
        );
      } else if (falharam > 0 || incertos > 0 || naoTentados > 0) {
        const detalheParcial =
          listaDeFalhas.length > 1 &&
          listaDeFalhas.some(falhaDePushSemConfirmacao)
            ? descricaoDePushSemConfirmacao(
                listaDeFalhas,
                "O aviso sem confirmação ainda pode chegar",
              )
            : detalheDaFalha;
        const avisoDeParada =
          parouPor === "erro_de_lote" && incertos > 0
            ? textoDeAvisoDeErroDeLote(incertos, naoTentados, podeContinuar)
            : naoTentados > 0
              ? podeContinuar
                ? `${naoTentados} ${naoTentados === 1 ? "dispositivo não recebeu" : "dispositivos não receberam"} porque o envio demorou demais. Use Continuar para enviar só para quem nem foi tentado; se reenviar esta campanha, quem já recebeu pode receber a mensagem repetida.`
                : `${naoTentados} ${naoTentados === 1 ? "dispositivo não recebeu" : "dispositivos não receberam"} porque o envio demorou demais. Se reenviar esta campanha, quem já recebeu pode receber a mensagem repetida.`
              : undefined;
        toast.warning(
          `Envio aceito para ${entregues} de ${entregues + falharam + incertos + naoTentados} aparelhos`,
          {
            description:
              [
                avisoDeAlcanceMenor,
                detalheParcial,
                avisoDeParada,
                avisoDoHistorico,
              ]
                .filter(Boolean)
                .join(" ") || undefined,
          },
        );
      } else {
        const mensagem = `Envio aceito para ${entregues} ${entregues === 1 ? "aparelho" : "aparelhos"}`;
        const description = [avisoDeAlcanceMenor, avisoDoHistorico]
          .filter(Boolean)
          .join(" ");
        if (description) {
          toast.success(mensagem, { description });
        } else {
          toast.success(mensagem);
        }
      }

      // Segundo fato, distinto do de cima: o push é uma coisa, o aviso
      // dentro do app é outra — e o toast do push não pode ser o único jeito
      // de saber que o aviso falhou (Parte B da revisão de 20/08/2026).
      //
      // ⚠️ ESTA MENSAGEM FALA SÓ DO QUE ELA OBSERVOU. A versão anterior
      // começava com "O push saiu, mas..." e a descrição dizia "só vê essa
      // mensagem se o push chegar" — duas afirmações sobre o PUSH, feitas por
      // uma condição (`avisoNoAppFalhou`) que não olha nem `pushError` nem
      // `entregues`. Com os dois falhando juntos, a tela mostrava "Nenhum
      // push saiu" e, logo abaixo, "O push saiu".
      //
      // A saída não foi acrescentar condição: foi TIRAR a afirmação que esta
      // mensagem não tem como sustentar. São 4 desfechos de push × 2 estados
      // do aviso = 8 combinações; enquanto a segunda frase falar da primeira,
      // cada combinação nova é uma chance de mentir. Falando só do próprio
      // fato, a contradição deixa de ser construível em todas as 8.
      if (avisoNoAppFalhou && avisosNoAppConfirmados > 0) {
        // Parte do grupo já tem o aviso: dizer "não foi registrado" seria
        // falso para eles, e reenviar o duplicaria.
        const faltaram = avisosNoAppPedidos - avisosNoAppConfirmados;
        toast.warning(
          `O aviso dentro do app foi registrado para ${avisosNoAppConfirmados} de ${avisosNoAppPedidos} clientes`,
          {
            // "Não confirmou", não "não receberam": sem resposta da rede, o
            // lote pode ter entrado.
            description: `O banco não confirmou o aviso para ${faltaram === 1 ? "o outro cliente" : `os outros ${faltaram}`}. Reenviar repete a mensagem para quem já recebeu. Confira o resultado do envio acima.`,
          },
        );
      } else if (avisoNoAppFalhou) {
        toast.warning("O aviso dentro do app não foi registrado", {
          description:
            "O banco não confirmou a gravação da mensagem que o cliente veria ao abrir a loja. Confira o resultado do envio acima.",
        });
      }

      recordAction(
        "PUSH_DISPATCH",
        {
          title: notification.title,
          alvos: finalRecipientCount,
          segment,
        },
        {
          status: !envioConfirmado
            ? "error"
            : entregues === 0
              ? "error"
              : falharam > 0 || incertos > 0 || naoTentados > 0
                ? "partial"
                : "success",
          entregues,
          falharam,
          ...(mortos > 0 ? { removidas: mortos } : {}),
          ...(incertos > 0 ? { incertos } : {}),
          ...(naoTentados > 0 ? { naoTentados } : {}),
          falhas: falhasAgregadas,
          timestamp: new Date().toISOString(),
        },
      );

      if (envioConfirmado && entregues > 0) {
        limparMensagemEnviada(mensagemEnviada);
      }
      // O envio mudou a base (aparelhos que venceram saem, o histórico ganha
      // uma linha): remede o que a tela mostra, só leituras baratas. Para
      // "todos", o alcance se remede sozinho quando `subCount` muda.
      fetchHistory();
      fetchSubscribers();
      fetchSegmentCounts();
      if (segment !== "all") calculateReach();
    } catch (error) {
      console.error("Error sending push:", error);
      if (montadoRef.current) {
        toast.error(
          error instanceof PrazoEsgotado
            ? "Demorou demais, tente de novo. Nada foi enviado; se o Histórico mostrar este aviso com 0 aparelhos, é só o registro."
            : "Não foi possível preparar o envio. Tente de novo em instantes.",
        );
      }
    } finally {
      envioEmAndamento.current = false;
      if (montadoRef.current) setLoading(false);
    }
  };

  // `effectiveReach` é a versão SEMPRE numérica do alcance — total ou
  // alcance desconhecido vira 0 aqui de propósito (antes da correção do
  // quinto contador, só o ramo "all" tinha esse `?? 0`; o ramo do segmento
  // usava `predictedReach` puro, que nunca chegava a ser `null`). Ela
  // alimenta a trava do botão de enviar JUNTO com `reachDesconhecido`,
  // abaixo — mas não é ela quem fecha primeiro hoje.
  //
  // Reescrito na revisão de 20/08/2026 (achado C1): a versão anterior deste
  // comentário dizia que `effectiveReach === 0` era a trava que falha
  // fechada para alcance desconhecido — não é. Quem fecha primeiro é
  // `reachDesconhecido`, definida logo abaixo de `reachExibido` — porque
  // `reachExibido` (a MESMA fonte, sem o `?? 0`) sendo `null` já basta
  // sozinho. `effectiveReach === 0` fecha a mesma situação por um caminho
  // diferente — o `?? 0` também vira 0 quando o alcance é desconhecido — e
  // por isso as duas guardas são mutuamente redundantes NO CÓDIGO ATUAL
  // (medido: mutar qualquer uma das duas, isolada, não derruba teste
  // nenhum). Cada uma continua aqui porque segura uma edição futura
  // diferente da outra: mudar `effectiveReach` para não usar `?? 0`, ou
  // remover `reachDesconhecido` da expressão. Isso é legítimo — só não
  // pode ficar documentado como se uma delas, sozinha, fosse A trava.
  const effectiveReach =
    segment === "all" ? (subCount ?? 0) : (predictedReach ?? 0);

  // `reachExibido` é o que os TEXTOS e os SELOS de segmento mostram
  // ("Receberão: N aparelhos", botão de enviar, badge do segmento
  // selecionado). Ao contrário de `effectiveReach`, preserva o `null` — é
  // ele que faz a tela dizer "desconhecido" em vez de "0" quando a medição
  // falhou, e é por isso que os badges abaixo leem `reachExibido` (nunca
  // `effectiveReach`) para o segmento selecionado.
  const reachExibido: ContagemMedida =
    segment === "all" ? subCount : predictedReach;

  // Conserto 3 (decisão do plano, 20/08/2026, corrigindo o achado 8): com
  // `targetUserId` (Mensagem para Cliente Específico) e o cliente sem
  // aparelho, o botão nascia desabilitado para sempre — `effectiveReach`
  // media 0 e a trava fechava, mesmo havendo uma ação real e segura a
  // executar: gravar o aviso dentro do app, que não depende de push
  // nenhum. Só essa porta abre; todo o resto continua fechado como antes.
  const reachDesconhecido = reachExibido === null;
  const podeGravarAvisoSemPush =
    Boolean(destinatarioValido) &&
    !destinatarioNaoEncontrado &&
    reachExibido === 0;
  // O texto ainda tem o marcador do modelo pronto no lugar do código do cupom:
  // enviar mandaria "[CÓDIGO DO SEU CUPOM]" para os clientes.
  const marcadorDoCupomPendente = temMarcadorPendente(
    notification.title,
    notification.body,
  );
  const botaoEnviarDesabilitado =
    loading ||
    isOffline ||
    destinatarioNaoEncontrado ||
    marcadorDoCupomPendente ||
    reachDesconhecido ||
    (effectiveReach === 0 && !podeGravarAvisoSemPush);

  return (
    <div className="clientes-aviso min-h-screen bg-admin-bg pb-admin lg:pb-12 text-white motion-safe:duration-200 motion-safe:animate-in motion-safe:fade-in">
      {/* Cabeçalho enxuto: título, selo "No ar" e ajuda. `flex-wrap`
          (pedido do dono, 23/09/2026): em 320-390px o selo cai para a linha de
          baixo em vez de alargar a página. */}
      <div className="sticky top-0 z-20 border-b border-admin-border bg-admin-bg/90 px-4 py-3 backdrop-blur-xl lg:px-0">
        <div className="clientes-aviso-largura mx-auto w-full max-w-4xl lg:max-w-6xl lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <AdminPageHeader
              titulo={NOMES_DO_PAINEL["admin-push"]}
              acoes={
                <span
                  data-testid="selo-no-ar"
                  className="inline-flex min-h-8 items-center gap-2 rounded-full border border-admin-border bg-admin-surface px-3 text-sm font-semibold text-zinc-200"
                >
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full bg-admin-accent"
                  />
                  No ar
                </span>
              }
            >
              <button
                type="button"
                onClick={() => setShowHelpModal(true)}
                className="group flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                title="Ajuda e explicação desta tela"
                aria-label="Ajuda e explicação desta tela"
              >
                <span
                  aria-hidden="true"
                  className="flex size-7 items-center justify-center rounded-full border border-admin-border bg-admin-surface text-zinc-500 transition-all duration-300 group-hover:border-admin-border-strong group-hover:text-white"
                >
                  <HelpCircle className="size-4" />
                </span>
              </button>
            </AdminPageHeader>
          </div>
        </div>
      </div>

      {/* Fluxo de composição v4; os controles e suas travas são os mesmos. */}
      <div className="clientes-aviso-largura clientes-aviso-conteudo mx-auto w-full min-w-0 max-w-4xl space-y-5 px-5 pb-8 pt-4 lg:max-w-6xl lg:space-y-6 lg:px-8">
        <div className="min-w-0">
          <div className="clientes-aviso-composicao min-w-0 space-y-5 lg:space-y-0 xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:items-start xl:gap-6 xl:space-y-0">
            <section
              className="clientes-aviso-secao min-w-0 space-y-4"
              aria-label="Mensagem"
            >
              <TituloDeSecao icone={Pencil}>Mensagem</TituloDeSecao>
              {/* Mensagens Prontas — pílulas (direção B). Os mesmos 3 arquétipos
                  de antes: o preenchimento, o registro VOR e o toast não mudam —
                  só a forma (cartão grande → pílula de um clique). */}
              <div className="relative min-w-0">
                {/* `-m-1 p-1`: respiro para o anel de foco do teclado não ser cortado
                    pela rolagem, sem empurrar o layout. */}
                <div className="relative -m-1 flex gap-2 overflow-x-auto p-1 pb-2 pr-6 lg:flex-wrap lg:overflow-x-visible lg:pr-1">
                  {/* Os textos dos modelos moram em `lib/modelos-de-campanha.ts`:
                      nenhum traz código de cupom, percentual, valor ou prazo
                      inventado — onde vai o cupom da lojista fica o MARCADOR, e o
                      envio trava até ela trocá-lo. */}
                  {[
                    {
                      Icone: Percent,
                      ...MODELOS_DE_CAMPANHA.fomo,
                    },
                    {
                      Icone: ShoppingCart,
                      ...MODELOS_DE_CAMPANHA.auth,
                    },
                    {
                      Icone: Gift,
                      ...MODELOS_DE_CAMPANHA.value,
                    },
                  ].map((arch) => (
                    <button
                      key={arch.id}
                      type="button"
                      title={arch.desc}
                      aria-pressed={
                        notification.title === arch.mensagem.title &&
                        notification.body === arch.mensagem.body &&
                        notification.url === arch.mensagem.url
                      }
                      className={`flex min-h-12 shrink-0 items-center gap-2 rounded-full border-[1.5px] border-solid py-1.5 pl-1.5 pr-4 text-sm font-medium text-zinc-200 transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring ${
                        notification.title === arch.mensagem.title &&
                        notification.body === arch.mensagem.body &&
                        notification.url === arch.mensagem.url
                          ? "border-foreground bg-admin-raised"
                          : "border-admin-border bg-admin-card hover:border-admin-border-strong"
                      }`}
                      onClick={() => {
                        setNotification({ ...arch.mensagem });

                        recordAction(
                          "CAMPAIGN_TEMPLATE_LOAD",
                          { template: arch.id, title: arch.title },
                          {
                            result: "applied",
                            timestamp: new Date().toISOString(),
                          },
                        );

                        toast.success(
                          temMarcadorPendente(
                            arch.mensagem.title,
                            arch.mensagem.body,
                          )
                            ? `Mensagem pronta "${arch.title}" preenchida — troque ${MARCADOR_DO_CUPOM} pelo cupom que você criou em Cupons`
                            : `Mensagem pronta "${arch.title}" preenchida!`,
                        );
                      }}
                    >
                      <SeloDeIcone
                        icone={
                          notification.title === arch.mensagem.title &&
                          notification.body === arch.mensagem.body &&
                          notification.url === arch.mensagem.url
                            ? Check
                            : arch.Icone
                        }
                        className="size-8 rounded-full"
                      />
                      {arch.title}
                    </button>
                  ))}
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-admin-bg to-transparent lg:hidden"
                />
              </div>

              {isOffline && (
                <div className="flex items-center gap-2.5 rounded-[20px] border border-admin-border bg-admin-card p-4 text-zinc-300 motion-safe:animate-in motion-safe:fade-in">
                  <AlertCircle className="size-4 shrink-0" />
                  <div className="text-sm leading-relaxed">
                    <span className="font-bold uppercase">
                      Você está offline:
                    </span>{" "}
                    Conecte-se à internet para poder enviar notificações aos
                    clientes.
                  </div>
                </div>
              )}

              {/* Título & Mensagem — sobem para antes do público (direção B:
                  primeiro se escreve, depois se escolhe quem lê). Contadores
                  tabulares para o número não dançar enquanto digita. */}
              <div className="space-y-4">
                <div className="rounded-2xl border border-admin-border bg-admin-card px-4 py-3 transition-shadow focus-within:border-admin-border-strong focus-within:ring-4 focus-within:ring-admin-border-strong motion-reduce:transition-none">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="push-title"
                      className="text-xs text-zinc-400"
                    >
                      Título
                    </Label>
                    <span className="text-xs tabular-nums text-zinc-400">
                      {notification.title.length}/60
                    </span>
                  </div>
                  <div className="flex w-full flex-col gap-1.5">
                    <Input
                      id="push-title"
                      aria-label="Título da mensagem"
                      name="title"
                      autoComplete="off"
                      // Trava da proposta (revisão do lote B, 12/09/2026): o
                      // contador "{n}/60" só é honesto acompanhado do limite —
                      // sem o atributo, o envio saía maior que 60.
                      maxLength={60}
                      value={notification.title}
                      // Campo CONTROLADO, sem buffer (r160, 11/11/2026): o envio
                      // é irreversível e lê `notification` do render do toque.
                      // No iPhone o toque em Enviar não tira o foco do campo, o
                      // `blur` que descarregava o buffer de 200 ms não vinha e o
                      // aviso saía sem os últimos caracteres.
                      onChange={(e) => {
                        const val = e.target.value;
                        setNotification((prev) => ({ ...prev, title: val }));
                      }}
                      disabled={isOffline || loading}
                      placeholder={
                        isOffline
                          ? "Indisponível offline"
                          : "Ex: Oferta especial liberada para você!"
                      }
                      className="h-auto min-h-10 rounded-none border-0 bg-transparent dark:bg-transparent px-0 py-1 text-[17px] md:text-[17px] font-medium text-white shadow-none motion-reduce:transition-none focus-visible:ring-0 placeholder:text-zinc-400 disabled:opacity-100 disabled:text-zinc-400"
                    />
                  </div>
                </div>

                <div className="min-h-[112px] rounded-2xl border border-admin-border bg-admin-card px-4 py-3 transition-shadow focus-within:border-admin-border-strong focus-within:ring-4 focus-within:ring-admin-border-strong motion-reduce:transition-none">
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="push-body"
                      className="text-xs text-zinc-400"
                    >
                      Mensagem
                    </Label>
                    <span className="text-xs tabular-nums text-zinc-400">
                      {notification.body.length}/140
                    </span>
                  </div>
                  <div className="flex w-full flex-col gap-1.5">
                    <Textarea
                      id="push-body"
                      aria-label="Texto da mensagem"
                      name="body"
                      autoComplete="off"
                      // Mesma trava do título: 140 é o que a notificação real
                      // carrega — sem o atributo, a prévia mostrava inteiro o
                      // que o SO do cliente trunca.
                      maxLength={140}
                      value={notification.body}
                      // Controlado, sem buffer: mesmo motivo do título.
                      onChange={(e) => {
                        const val = e.target.value;
                        setNotification((prev) => ({ ...prev, body: val }));
                      }}
                      disabled={isOffline || loading}
                      placeholder={
                        isOffline
                          ? "Indisponível offline"
                          : "Escreva aqui a mensagem curta que o cliente vai ver no celular..."
                      }
                      rows={2}
                      className="min-h-[72px] resize-none rounded-none border-0 bg-transparent dark:bg-transparent px-0 py-1 text-[17px] md:text-[17px] font-medium leading-relaxed text-white shadow-none motion-reduce:transition-none focus-visible:ring-0 placeholder:text-zinc-400 disabled:opacity-100 disabled:text-zinc-400"
                    />
                  </div>
                </div>

                {/* Marcador do modelo pronto ainda no texto: o envio está
                    travado e o motivo fica na cara, com o que fazer. */}
                {marcadorDoCupomPendente && (
                  <div
                    data-testid="aviso-codigo-pendente"
                    role="alert"
                    className="flex items-start gap-2 rounded-[20px] border border-admin-border bg-admin-card p-4 text-zinc-300 motion-safe:animate-in motion-safe:fade-in"
                  >
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                    <p className="text-sm leading-relaxed">
                      Falta o cupom: troque{" "}
                      <strong className="font-black">
                        {MARCADOR_DO_CUPOM}
                      </strong>{" "}
                      pelo código do cupom que você criou em Cupons. O envio
                      fica travado enquanto esse marcador estiver no texto.
                    </p>
                  </div>
                )}
              </div>
            </section>
            <div className="clientes-aviso-previa min-w-0 xl:sticky xl:top-24 xl:row-span-3">
              <PreviaNoCelular
                title={notification.title}
                body={notification.body}
                nomeLoja={config?.storeName}
              />
            </div>

            {/* Zero medido continua desabilitado; desconhecido permite medir ao selecionar. */}
            <section
              className="clientes-aviso-secao space-y-4"
              aria-label="Quem recebe"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TituloDeSecao icone={Target}>Quem recebe</TituloDeSecao>
                <span className="text-xs text-zinc-400">
                  aparelhos · contado agora
                </span>
              </div>

              {destinatarioValido ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-admin-border-strong bg-admin-card p-4">
                  <div className="flex items-center gap-2">
                    {destinatarioNaoEncontrado ? (
                      <AlertCircle className="size-4 text-red-400" />
                    ) : (
                      <CheckCircle2 className="size-4 text-admin-accent" />
                    )}
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-zinc-300 leading-tight">
                        Mensagem para Cliente Específico
                      </p>
                      {destinatarioNaoEncontrado ? (
                        <p className="mt-0.5 text-xs font-bold text-red-300">
                          Cliente não encontrado
                        </p>
                      ) : (
                        <p className="text-xs font-bold text-white mt-0.5">
                          Cliente:{" "}
                          {destinatarioAtual === null
                            ? "Carregando..."
                            : destinatarioAtual.status === "encontrado"
                              ? destinatarioAtual.nome?.trim() ||
                                "Sem nome cadastrado"
                              : "Não foi possível carregar o nome. Confira a conexão e abra esta tela de novo."}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("admin-push")}
                    disabled={isOffline || loading}
                    className="min-h-12 rounded-full border border-solid border-admin-border bg-white/5 px-4 py-2 text-sm font-bold text-zinc-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Mudar para todos os clientes
                  </button>
                </div>
              ) : null}

              {/* Conserto 3: alcance MEDIDO como zero (nunca desconhecido)
                      para um cliente específico — avisa ANTES do clique que
                      não vai sair push, mas que a mensagem ainda vira aviso
                      dentro do app (o botão está habilitado por isso).
                      C4 (revisão de 20/08/2026): `podeGravarAvisoSemPush` já
                      inclui `Boolean(destinatarioValido)` — o `destinatarioValido &&`
                      daqui era o mesmo termo repetido duas vezes. */}
              {podeGravarAvisoSemPush && (
                <div className="mt-2 flex items-center gap-2 rounded-[20px] border border-admin-border bg-admin-card p-4 text-zinc-300 motion-safe:animate-in motion-safe:fade-in">
                  <AlertCircle className="size-3.5 shrink-0" />
                  <p className="text-sm leading-relaxed">
                    Este cliente não tem aparelho inscrito para push — a
                    mensagem será registrada como aviso dentro do app, e ele vai
                    ver na próxima vez que abrir a loja.
                  </p>
                </div>
              )}

              {!destinatarioValido && (
                <div className="relative min-w-0">
                  <div
                    data-testid="carrossel-publico"
                    role="group"
                    aria-label="Escolha quem recebe a mensagem"
                    className="relative -m-1 flex snap-x snap-mandatory scroll-pl-1 gap-2 overflow-x-auto p-1 pb-2 pr-6 lg:snap-none lg:flex-wrap lg:overflow-x-visible lg:pr-1"
                  >
                    {[
                      {
                        id: "all",
                        label: NOME_DO_PUBLICO.all,
                        detalhe: "Push para aparelhos inscritos",
                        count: subCount,
                        motivoDoZero:
                          "nenhum aparelho de cliente cadastrado ainda",
                      },
                      {
                        id: "inactive",
                        label: NOME_DO_PUBLICO.inactive,
                        detalhe: "Sem pedidos de qualquer status",
                        count: (segment === "inactive"
                          ? reachExibido
                          : segmentCounts.inactive) as ContagemMedida,
                        motivoDoZero:
                          "nenhum aparelho com aviso ativo neste grupo",
                      },
                      {
                        id: "vip",
                        label: NOME_DO_PUBLICO.vip,
                        detalhe: "Só compras pagas",
                        count: (segment === "vip"
                          ? reachExibido
                          : segmentCounts.vip) as ContagemMedida,
                        motivoDoZero:
                          "nenhum aparelho com aviso ativo neste grupo",
                      },
                      {
                        id: "new",
                        label: NOME_DO_PUBLICO.new,
                        detalhe: "Cadastros dos últimos 7 dias",
                        count: (segment === "new"
                          ? reachExibido
                          : segmentCounts.new) as ContagemMedida,
                        motivoDoZero:
                          "nenhum aparelho com aviso ativo neste grupo",
                      },
                    ].map((s) => {
                      const indisponivel = s.count === 0 || isOffline;
                      const escolhido = segment === s.id && !indisponivel;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSegment(s.id)}
                          disabled={isOffline || s.count === 0}
                          aria-pressed={segment === s.id}
                          className={`flex min-h-[76px] w-[220px] shrink-0 snap-start flex-col items-start justify-center gap-1 rounded-[20px] border-[1.5px] border-solid px-3.5 py-2.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed ${
                            escolhido
                              ? "border-foreground bg-admin-raised"
                              : "border-admin-border bg-admin-card enabled:hover:border-admin-border-strong"
                          }`}
                        >
                          <span className="flex w-full items-center justify-between gap-2">
                            <span
                              className={`flex min-w-0 items-center gap-1.5 text-sm font-bold leading-snug ${indisponivel ? "text-zinc-500" : "text-white"}`}
                            >
                              {indisponivel ? (
                                <LockKeyhole
                                  aria-hidden="true"
                                  className="size-4 shrink-0"
                                />
                              ) : escolhido ? (
                                <CheckCircle2
                                  aria-hidden="true"
                                  className="size-4 shrink-0"
                                />
                              ) : null}
                              <span className="min-w-0 break-words">
                                {s.label}
                              </span>
                            </span>
                            <span
                              className={`inline-flex min-w-7 shrink-0 items-center justify-center rounded-full bg-admin-raised px-2 py-0.5 font-mono text-sm font-bold tabular-nums ${indisponivel ? "text-zinc-500" : "text-white"}`}
                            >
                              {rotuloDaContagem(s.count)}
                            </span>
                            <span className="sr-only">
                              {s.count === 1 ? "aparelho" : "aparelhos"}
                            </span>
                          </span>
                          <span className="text-xs leading-snug text-zinc-400">
                            {s.count === 0 ? (
                              <>
                                <span className="sr-only">Indisponível: </span>
                                {s.motivoDoZero}
                              </>
                            ) : (
                              s.detalhe
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-admin-bg to-transparent lg:hidden"
                  />
                </div>
              )}
            </section>

            {/* O destino fica recolhido (já vem com a página inicial). O
                cartão e a pílula Mudar acionam o seletor. Os sete destinos
                e a trava PAINEL-07 permanecem. */}
            <SecaoColapsavel
              titulo="Ao tocar na mensagem"
              icone={MousePointer2}
              forcaAberta={destType === "custom"}
              extra={
                <span className="max-w-[9rem] truncate text-xs text-zinc-400">
                  {destType === "product"
                    ? (products.find((p) => p.id === selectedProductId)?.nome ??
                      ROTULO_CURTO_DO_DESTINO.product)
                    : (ROTULO_CURTO_DO_DESTINO[destType] ?? "Outra página")}
                </span>
              }
            >
              <div className="space-y-4">
                <Select
                  name="destType"
                  // O caminho manual fica editável no bloco Avançado.
                  value={destType === "custom" ? "" : destType}
                  onValueChange={handleDestTypeChange}
                  // PAINEL-07: sem o loadingProducts aqui, escolher
                  // "Produto" antes da lista carregar gerava um URL
                  // '/product-detail' sem id — que o efeito de
                  // sincronização reinterpretava como "custom page".
                  disabled={isOffline || loading || loadingProducts}
                >
                  <SelectTrigger
                    id="push-destination"
                    aria-label="Para onde o cliente vai ao clicar"
                    className="h-auto min-h-[88px] w-full justify-between gap-3 whitespace-normal rounded-[20px] border-admin-border bg-admin-card dark:bg-admin-card px-3.5 py-3 text-left shadow-none motion-reduce:transition-none focus-visible:border-admin-border-strong focus-visible:ring-admin-border-strong disabled:opacity-60 [&>svg]:hidden"
                  >
                    <SeloDeIcone icone={Home} className="size-11 rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs text-zinc-400">
                        Abre a
                      </span>
                      <span className="mt-0.5 block break-words text-base font-bold leading-snug text-white">
                        <SelectValue
                          placeholder={
                            destType === "custom"
                              ? "Outra página (veja Avançado)"
                              : "Selecione a tela..."
                          }
                        />
                      </span>
                    </span>
                    <span className="inline-flex min-h-12 shrink-0 items-center rounded-full bg-white/[0.06] px-4 text-sm font-bold text-zinc-200">
                      Mudar
                    </span>
                  </SelectTrigger>
                  <SelectContent
                    aria-label="Destinos do aviso"
                    position="popper"
                    align="start"
                    collisionPadding={12}
                    className="menu-destino-do-aviso shadow-2xl motion-reduce:animate-none"
                  >
                    <SelectItem value="home">Página Inicial da Loja</SelectItem>
                    <SelectItem value="search">
                      Página de Busca de Produtos
                    </SelectItem>
                    <SelectItem value="cart">Carrinho de Compras</SelectItem>
                    <SelectItem value="favorites">
                      Lista de Favoritos
                    </SelectItem>
                    <SelectItem value="orders">Meus Pedidos</SelectItem>
                    <SelectItem value="profile">Perfil do Cliente</SelectItem>
                    <SelectItem value="product">
                      Abrir um Produto Específico
                    </SelectItem>
                  </SelectContent>
                </Select>

                {erroProdutos && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center gap-3 rounded-2xl border border-admin-border bg-admin-card px-3.5 py-3 text-sm text-zinc-200"
                  >
                    <AlertCircle
                      aria-hidden="true"
                      className="size-4 shrink-0 text-zinc-300"
                    />
                    <span className="min-w-0 flex-1">
                      Não deu para carregar os produtos.
                    </span>
                    <button
                      type="button"
                      onClick={loadProducts}
                      disabled={isOffline || loadingProducts}
                      className="inline-flex min-h-12 items-center rounded-full bg-white/[0.06] px-4 text-sm font-bold text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
                    >
                      Tentar de novo
                    </button>
                  </div>
                )}

                {destType === "product" && (
                  <div className="space-y-3 motion-safe:duration-200 motion-safe:animate-in motion-safe:fade-in">
                    <Label
                      htmlFor="push-product-select"
                      className="text-xs font-bold uppercase tracking-wider text-zinc-400"
                    >
                      Selecione o produto
                    </Label>
                    <Input
                      id="push-product-filter"
                      type="search"
                      autoComplete="off"
                      aria-label="Buscar produto pelo nome"
                      placeholder="Buscar pelo nome..."
                      value={filtroDeProduto}
                      onChange={(e) => setFiltroDeProduto(e.target.value)}
                      disabled={isOffline || loading || loadingProducts}
                      className="min-h-12 rounded-2xl border-admin-border bg-admin-card text-sm text-white placeholder:text-zinc-400 focus-visible:border-admin-border-strong focus-visible:ring-admin-border-strong"
                    />
                    <Select
                      name="productId"
                      value={selectedProductId}
                      onValueChange={handleProductChange}
                      disabled={isOffline || loading || loadingProducts}
                    >
                      <SelectTrigger
                        id="push-product-select"
                        className="h-auto min-h-12 w-full rounded-2xl border border-solid border-admin-border bg-admin-card px-3 text-sm text-white focus-visible:border-admin-border-strong focus-visible:ring-admin-border-strong [&>svg]:opacity-50"
                      >
                        <SelectValue
                          placeholder={
                            loadingProducts
                              ? "Carregando..."
                              : "Escolha o produto..."
                          }
                        />
                      </SelectTrigger>
                      <SelectContent
                        aria-label="Produtos para abrir pelo aviso"
                        position="popper"
                        align="start"
                        collisionPadding={12}
                        className="menu-destino-do-aviso shadow-2xl motion-reduce:animate-none"
                      >
                        {produtosVisiveis.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.nome}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {/* Avançado: o caminho manual (mesmo `#push-custom-path` de
                  antes). Recolhido por padrão; abre sozinho quando a URL de
                  um modelo pronto não é uma das telas da lista (destino
                  `custom`), para o caminho nunca ficar escondido. */}
                <div className="[&>section>button]:min-h-12 [&>section>button]:rounded-[20px] [&>section>button]:border [&>section>button]:border-solid [&>section>button]:border-admin-border-strong [&>section>button]:bg-admin-card [&>section>button]:px-4 [&>section>button>svg]:motion-reduce:transition-none">
                  <SecaoRecolhivel
                    titulo="Avançado: abrir outra página"
                    temErro={destType === "custom"}
                  >
                    <div className="space-y-1">
                      <Label
                        htmlFor="push-custom-path"
                        className="text-xs font-bold uppercase tracking-wider text-zinc-400"
                      >
                        Endereço da página (comece com /)
                      </Label>
                      <div className="flex w-full flex-col gap-1.5">
                        <Input
                          id="push-custom-path"
                          name="customPath"
                          autoComplete="off"
                          value={customPath}
                          // Controlado, sem buffer: o endereço digitado vira a
                          // URL do aviso, e o envio lê a URL do render do toque.
                          onChange={(e) =>
                            handleCustomPathChange(e.target.value)
                          }
                          disabled={isOffline || loading}
                          placeholder="/nome-da-pagina"
                          className="min-h-12 rounded-2xl border-admin-border bg-admin-card font-mono text-sm text-white focus-visible:border-admin-border-strong focus-visible:ring-admin-border-strong placeholder:text-zinc-400"
                        />
                      </div>
                    </div>
                  </SecaoRecolhivel>
                </div>
              </div>
            </SecaoColapsavel>

            <div className="clientes-aviso-envio pt-1">
              {fraseDaLojaParada ? (
                <p
                  data-aviso-da-loja-parada=""
                  className="mb-3 flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm leading-relaxed text-amber-200"
                >
                  <AlertCircle
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span>
                    {fraseDaLojaParada} O aviso sai normalmente, mas quem tocar
                    nele não vai conseguir fazer pedido até a loja voltar a
                    vender.
                  </span>
                </p>
              ) : null}
              {/* Botão de Ação */}
              <button
                className="flex min-h-[60px] w-full items-center justify-center gap-2 rounded-[20px] bg-foreground p-3 text-base font-bold leading-snug text-background transition-opacity motion-reduce:transition-none hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-admin-bg disabled:cursor-not-allowed disabled:opacity-40"
                onClick={handleSend}
                disabled={botaoEnviarDesabilitado}
              >
                {loading ? (
                  <div className="flex items-center gap-2">
                    <div className="size-4 motion-safe:animate-spin rounded-full border-2 border-background/25 border-t-background" />
                    <span>Enviando Notificação...</span>
                  </div>
                ) : (
                  <>
                    <Send aria-hidden="true" className="size-[22px] shrink-0" />
                    {/* Direção B: um botão só, com o número real do segmento
                        escolhido — `textoDeAlcanceEmAparelhos` mantém o
                        singular e o traço do desconhecido, como sempre. */}
                    Enviar agora para {textoDeAlcanceEmAparelhos(reachExibido)}
                  </>
                )}
              </button>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs leading-relaxed text-zinc-400">
                <Shield aria-hidden="true" className="size-4 shrink-0" />
                Depois de enviar, não dá para desfazer.
              </p>
              <p
                ref={anuncioDaContinuacao}
                role="status"
                tabIndex={-1}
                className="text-sm text-zinc-400"
              >
                {estadoDaContinuacao ||
                  (lotePendente
                    ? lotePendente.incertos
                      ? `${lotePendente.incertos === 1 ? "1 aparelho pode já ter recebido" : `${lotePendente.incertos} aparelhos podem já ter recebido`} o aviso “${lotePendente.mensagem.title}”. ${lotePendente.tokens.length === 1 ? "Aparelho não tentado" : "Aparelhos não tentados"}: ${lotePendente.tokens.length}.`
                      : `${lotePendente.tokens.length === 1 ? "Aparelho não tentado" : "Aparelhos não tentados"} no aviso “${lotePendente.mensagem.title}”: ${lotePendente.tokens.length}.`
                    : "")}
              </p>
              {lotePendente && (
                <button
                  type="button"
                  onClick={() => void continuarEnvio()}
                  disabled={loading || isOffline}
                  className="min-h-12 rounded-full border border-solid border-admin-border bg-white/5 px-4 py-2 text-sm font-bold text-zinc-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {lotePendente.tokens.length === 1
                    ? "Continuar para o aparelho não tentado"
                    : `Continuar para os ${lotePendente.tokens.length} não tentados`}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* O que já foi ao ar — seção colapsável (consulta), nasce FECHADA.
            Direção B: o estado vazio é DESENHADO (caixa postal vazia + o que
            vai aparecer aqui quando houver envio) — não uma frase seca. */}
        <SecaoColapsavel
          titulo="O que já foi ao ar"
          descricao="Últimas 20 mensagens"
          icone={History}
        >
          <div className="max-h-[350px] overflow-y-auto pr-1 space-y-2 scrollbar-thin scrollbar-thumb-zinc-700">
            {history === null && !historyFalhou ? (
              <p
                role="status"
                className="py-6 text-center text-sm text-zinc-400"
              >
                Carregando o histórico…
              </p>
            ) : history === null ? (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-admin-border bg-admin-card px-3.5 py-3 text-sm text-zinc-200"
              >
                <AlertCircle
                  aria-hidden="true"
                  className="size-4 shrink-0 text-zinc-300"
                />
                <span className="min-w-0 flex-1">
                  Não foi possível carregar o histórico
                </span>
                <button
                  type="button"
                  onClick={() => void fetchHistory()}
                  className="inline-flex min-h-12 items-center rounded-full bg-white/[0.06] px-4 text-sm font-bold text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  Tentar de novo
                </button>
              </div>
            ) : history.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-admin-border py-7 text-center">
                <div className="mb-3 flex justify-center" aria-hidden="true">
                  <Inbox className="size-8 text-zinc-400" />
                </div>
                <p className="text-sm font-bold text-zinc-300">
                  Nenhuma mensagem enviada até agora
                </p>
                <span className="mt-1 block text-sm leading-relaxed text-zinc-400">
                  Quando você enviar, cada mensagem aparece aqui — com quantos
                  avisos foram aceitos para envio.
                </span>
              </div>
            ) : (
              history.map((item) => (
                <div
                  key={item.id}
                  className="rounded-[20px] border border-admin-border bg-admin-surface p-3.5"
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                    <span className="text-zinc-400 font-mono">
                      {new Date(item.sent_at).toLocaleDateString("pt-BR", {
                        timeZone: "America/Sao_Paulo",
                      })}{" "}
                      às{" "}
                      {new Date(item.sent_at).toLocaleTimeString("pt-BR", {
                        timeZone: "America/Sao_Paulo",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="flex items-center gap-1 bg-zinc-800/80 px-1.5 py-0.5 rounded text-zinc-300">
                      <Users className="size-2.5 text-zinc-400" />{" "}
                      {textoDeAlcanceEmAparelhos(item.recipient_count)}
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-white line-clamp-1">
                    {item.title}
                  </h4>
                  <p className="mt-1 text-sm text-zinc-400 line-clamp-1">
                    {item.body}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between border-t border-admin-border pt-1 text-[11px]">
                    <span className="min-w-0 flex-1 text-zinc-400 truncate">
                      Ao clicar: {nomeDoDestino(item.url)}
                    </span>
                    {/* Achado 11 da auditoria de 20/08/2026: o registro
                            nasce com `recipient_count: 0` até a edge function
                            confirmar entrega (comentário acima, em
                            `handleSend`) — 0 não é "falhou com certeza", é
                            "ninguém confirmou ainda". O selo deixou de
                            afirmar sucesso sem olhar o número. */}
                    {item.recipient_count > 0 ? (
                      <span className="shrink-0 pl-2 font-bold uppercase text-zinc-300">
                        Aceitos para envio
                      </span>
                    ) : (
                      <span className="shrink-0 pl-2 font-bold uppercase text-zinc-300">
                        Não confirmada
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </SecaoColapsavel>

        {/* Ajustes — o sacrifício aprovado do desenho (direção B): prova
            social e teste de recebimento saíram do caminho da composição e
            recolhem no fim da tela. A função é exatamente a de antes — o
            interruptor grava na hora (updateConfig), nada aqui guarda texto
            não enviado, então fechar o bloco não descarta rascunho nenhum; a
            trava "Salve antes de fechar" continua na seção de escrita,
            onde o rascunho vive. */}
        {/* Sem a chave de avisos de compras (escondida), o bloco só existe
            quando o botão de teste aparece — nunca um "Ajustes" vazio. */}
        {(MOSTRAR_AVISOS_DE_COMPRAS ||
          precisaLigarAvisos ||
          precisaInstalarNoIos ||
          podeGerenciarAvisosLigados) && (
          <SecaoColapsavel
            titulo="Ajustes"
            descricao={
              MOSTRAR_AVISOS_DE_COMPRAS
                ? "Prova social e avisos neste aparelho"
                : "Avisos neste aparelho"
            }
            icone={Settings}
          >
            <div className="space-y-2.5">
              {/* Avisos de Compras Recentes — cartão intocado, só mudou de
                lugar (o conteúdo de dentro, inclusive a expansão de
                explicação, é o de antes) */}
              {MOSTRAR_AVISOS_DE_COMPRAS && configLoaded && (
                <div
                  className={`rounded-xl border p-3.5 transition-colors duration-300 motion-reduce:transition-none ${
                    config.realTimeSalesAlerts
                      ? "border-admin-border bg-admin-raised"
                      : "border-admin-border bg-admin-surface"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors duration-300 motion-reduce:transition-none ${
                          config.realTimeSalesAlerts
                            ? "border-admin-border bg-white/5 text-zinc-300"
                            : "border-admin-border bg-zinc-950 text-zinc-400"
                        }`}
                      >
                        <Sparkles className="size-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <Label
                            htmlFor="realtime-sales-alerts-switch"
                            className="cursor-pointer text-xs font-bold text-white"
                          >
                            Avisos de Compras Recentes
                          </Label>
                          <span
                            className={`size-1.5 rounded-full ${
                              config.realTimeSalesAlerts
                                ? "bg-zinc-300 motion-safe:animate-pulse"
                                : "bg-zinc-600"
                            }`}
                          />
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <p className="text-[11px] text-zinc-400 leading-tight">
                            Mostra na loja avisos de compras em tempo real.
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              setIsSocialProofExpanded(!isSocialProofExpanded)
                            }
                            className="flex min-h-12 min-w-12 items-center justify-center text-xs font-bold text-zinc-300 hover:text-zinc-300/80 leading-none"
                          >
                            {isSocialProofExpanded ? (
                              <ChevronUp className="size-3" />
                            ) : (
                              <ChevronDown className="size-3" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                    <Switch
                      id="realtime-sales-alerts-switch"
                      checked={config.realTimeSalesAlerts}
                      onCheckedChange={handleToggleRealTimeSalesAlerts}
                      className={CHAVE_DO_PAINEL}
                      disabled={isOffline || isUpdatingConfig}
                    />
                  </div>

                  <AnimatePresence initial={false}>
                    {isSocialProofExpanded && (
                      <motion.div
                        initial={false}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="mt-2.5 pt-2.5 border-t border-admin-border text-[11px] leading-relaxed text-zinc-400 space-y-1">
                          <p>
                            Esta opção exibe pequenas notificações discretas na
                            loja quando alguém faz um pedido, passando mais
                            segurança e confiança aos novos clientes.
                          </p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Liga os avisos NESTE aparelho (só inscreve — não manda aviso
                de teste; quem manda é o cartão do Início). Some depois de
                ligado, na mesma condição `isSupported && !subscription`. */}
              {precisaInstalarNoIos ? (
                <div className="space-y-1 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                  <p className="text-xs font-bold text-white">
                    Instalar no iOS
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                    Sem isso, a loja só vê o pedido quando você abre o painel.
                    No iPhone e no iPad o aviso só chega com o app instalado na
                    Tela de Início:
                  </p>
                  <ol className="list-inside list-decimal space-y-1 text-xs text-zinc-200">
                    {PASSOS_PARA_INSTALAR_NO_IOS.map((passo) => (
                      <li key={passo}>{passo}</li>
                    ))}
                  </ol>
                </div>
              ) : (
                precisaLigarAvisos &&
                (permission === "denied" ? (
                  <div className="space-y-1 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                    <p className="text-xs font-bold text-white">
                      Avisos bloqueados neste aparelho
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                      Sem isso, a loja só vê o pedido quando você abre o painel.
                      Os avisos estão bloqueados neste aparelho. Para liberar:
                    </p>
                    <ol className="list-inside list-decimal space-y-1 text-xs text-zinc-200">
                      {passosParaLiberarOsAvisos(
                        {
                          instalado: estaComoAppInstalado(),
                          ehApple: ehAparelhoDaApple(),
                        },
                        nomeDaLoja(config),
                      ).map((passo) => (
                        <li key={passo}>{passo}</li>
                      ))}
                    </ol>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleTestSubscription}
                    disabled={isOffline || ligandoAvisos}
                    aria-busy={ligandoAvisos}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-solid border-admin-border bg-white/5 min-h-12 py-2 text-xs font-bold uppercase tracking-wider text-zinc-300 hover:bg-white/10 motion-safe:active:scale-95 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Zap className="size-3 text-zinc-300" />
                    {ligandoAvisos
                      ? "Ligando..."
                      : "Ligar avisos neste aparelho"}
                  </button>
                ))
              )}
              {podeGerenciarAvisosLigados && (
                <div className="space-y-2 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                  <div>
                    <p className="text-xs font-bold text-white">
                      Avisos ligados neste aparelho
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-200">
                      Se os avisos não estiverem chegando neste aparelho,
                      religue ou desligue para criar uma inscrição nova.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => void handleReligarAvisos()}
                      disabled={
                        isOffline || religandoAvisos || desligandoAvisos
                      }
                      aria-busy={religandoAvisos}
                      className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-lg border border-solid border-admin-border bg-white/5 px-3 py-2 text-xs font-bold uppercase tracking-wider text-zinc-300 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60 motion-safe:active:scale-95"
                    >
                      <RefreshCw
                        className={`size-3 text-zinc-300 ${religandoAvisos ? "motion-safe:animate-spin" : ""}`}
                      />
                      {religandoAvisos
                        ? "Religando..."
                        : "Religar avisos neste aparelho"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDesligarAvisos()}
                      disabled={
                        isOffline || religandoAvisos || desligandoAvisos
                      }
                      aria-busy={desligandoAvisos}
                      className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-lg border border-solid border-admin-border bg-white/5 px-3 py-2 text-xs font-bold uppercase tracking-wider text-zinc-300 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60 motion-safe:active:scale-95"
                    >
                      <BellOff className="size-3 text-zinc-300" />
                      {desligandoAvisos
                        ? "Desligando..."
                        : "Desligar avisos neste aparelho"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </SecaoColapsavel>
        )}
      </div>

      {/* Modal de Ajuda Limpo */}
      <AdminHelpModal
        fecharAoVoltar
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Ajuda - Notificações para Clientes"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-400">
            Nesta tela você pode criar e enviar mensagens curtas direto para os
            celulares dos clientes que aceitaram receber avisos da sua loja.
          </p>

          <div className="space-y-3">
            <h4 className="border-l-2 border-admin-border-strong pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400">
              O que você pode fazer aqui
            </h4>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Send className="size-3.5 text-zinc-300" />
                  Enviar Notificação
                </div>
                <p className="text-xs text-zinc-400">
                  Escreva o título, a mensagem e escolha qual tela abre quando o
                  cliente clica.
                </p>
              </div>

              <div className="space-y-1 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Sparkles className="size-3.5 text-zinc-300" />
                  Mensagens Prontas
                </div>
                <p className="text-xs text-zinc-400">
                  Escolha exemplos prontos para preencher o texto rapidamente
                  com apenas 1 clique.
                </p>
              </div>

              <div className="space-y-1 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <Users className="size-3.5 text-zinc-300" />
                  Quem Vai Receber
                </div>
                <p className="text-xs text-zinc-400">
                  {/* A11: a redação descreve as regras reais dos segmentos
                  (os mesmos critérios dos botões acima) — a antiga dizia
                  "sem comprar há 30 dias", mas para o servidor pedido
                  cancelado também conta como último pedido. */}
                  Escolha enviar para todos os clientes ou para grupos (ex:
                  gastaram R$ 150+ em compras pagas, sem pedidos há 30 dias ou
                  cadastrados na última semana).
                </p>
              </div>

              <div className="space-y-1 rounded-xl border border-admin-border bg-zinc-900/40 p-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                  <History className="size-3.5 text-zinc-300" />
                  Histórico de Envios
                </div>
                <p className="text-xs text-zinc-400">
                  Veja a lista das últimas mensagens que você enviou e quantas
                  pessoas receberam.
                </p>
              </div>
            </div>
          </div>
        </div>
      </AdminHelpModal>
      {dialogo}
    </div>
  );
});
