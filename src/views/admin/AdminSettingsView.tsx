import {
  Activity,
  AlertTriangle,
  Banknote,
  ChevronDown,
  ChevronRight,
  Coins,
  Droplet,
  GalleryHorizontal,
  HelpCircle,
  ImageIcon,
  type LucideIcon,
  type LucideProps,
  Mail,
  PackageCheck,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Truck,
  Wifi,
} from "lucide-react";
import {
  type ComponentType,
  Suspense,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AvisoDaLojaSemDados } from "@/components/admin/AvisoDaLojaSemDados";
import { IconePix } from "@/components/admin/primitivos/IconePix";
import { AparenciaDoPainel } from "@/components/admin/settings/AparenciaDoPainel";
import {
  CartaoPeloAppBloco,
  FormasDePagamentoSection,
} from "@/components/admin/settings/FormasDePagamentoCard";
import {
  NavegacaoDeAjustes,
  useAjustesDesktop,
} from "@/components/admin/settings/NavegacaoDeAjustes";
import { PoliticaDeDevolucaoSection } from "@/components/admin/settings/PoliticaDeDevolucaoSection";
import {
  type ConfigDoProvedor,
  NOME_DO_PROVEDOR,
  PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR,
  type ProvedorFrete,
  buscarConfiguracaoDeFrete,
  emailDeContatoValido,
} from "@/components/admin/settings/TransportadorasCard";
import {
  type ChaveDoGrupoDeAjustes,
  GRUPOS_DE_AJUSTES,
  type PortaDoGrupoDeAjustes,
  subtitulosDosGrupos,
} from "@/components/admin/settings/grupos-de-ajustes";
import {
  CARTAO_AJUSTES,
  IconeDeAjustes,
  type MatizDeAjustes,
} from "@/components/admin/settings/visual-ajustes";
import { IconeMercadoPago } from "@/components/icons/IconeMercadoPago";
import { classeDoTexto } from "@/lib/tons-de-estado";
import "@/components/admin/settings/ajustes.css";
import { LimiteDePedaco } from "@/components/ui/custom/LimiteDePedaco";
import { Skeleton } from "@/components/ui/skeleton";
import { chavePublicaMercadoPago } from "@/config/configuracaoDaLoja";
import { NOMES_DO_PAINEL, type TelaDoPainel } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useRevalidarAoVoltar } from "@/hooks/useRevalidarAoVoltar";
import { transportadoraVendeForaDaCidade } from "@/lib/aviso-transportadora-sem-pagamento";
import { formasPagamentoNaEntregaValidas } from "@/lib/formas-de-pagamento-na-entrega";
import { AINDA_NAO_APARECE_PARA_AS_CLIENTES } from "@/lib/loja-pronta";
import {
  publicarPagamentoPeloApp,
  useChaveDoPixPeloApp,
  usePagamentoPeloApp,
} from "@/lib/pagamento-pelo-app-no-painel";
import { pixConfiguradoNoBuild } from "@/lib/pix-configurado-no-build";
import {
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { instalarReceptorDaSecaoDoAviso } from "@/lib/receptor-da-secao-do-aviso";
import { relerPagamentoPeloAppNoPainel } from "@/lib/reler-pagamento-pelo-app";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { lazyRetentavel } from "@/utils/lazyRetentavel";

import {
  StatusPagamentoCartao,
  StatusPagamentoPix,
} from "@/views/admin/StatusPagamentoPix";

import type { View } from "@/types";

// Laudo 0109 (D1): o painel não tinha NENHUMA menção ao estado do
// pagamento — o lojista descobria que a loja não aceita PIX pela queixa do
// cliente. Escala etapa 3 (11/09/2026): a flag e a chave pública deixaram de
// vir do build e passaram a vir da ficha da loja
// (src/config/configuracaoDaLoja.ts), lida do banco de cada loja pelo
// porteiro. `null`/`false` é o "não configurada".
interface AdminSettingsViewProps {
  // `id` opcional: a seção de privacidade abre a ficha da cliente (admin-user-detail).
  onNavigate: (view: View, id?: string) => void;
  active?: boolean;
  grupoInicial?: string | null;
  onSetDirty?: (dirty: boolean) => void;
}

// Peça 20 (14/09/2026): chaves do Mercado Pago do lojista + guia com prompt
// pronto + teste de conexão — conteúdo inteiro mora no próprio componente
// (junto do arquivo de conteúdo do guia); aqui só a porta.
const MercadoPagoSection = lazyRetentavel(() =>
  import("@/components/admin/settings/MercadoPagoSection").then((module) => ({
    default: module.MercadoPagoSection,
  })),
);

// E-mail da loja (14/10/2026, pedido do dono): a lojista cadastra o Gmail que
// envia o e-mail do pedido, com o passo a passo dentro da tela. Carregada sob
// demanda, como o Mercado Pago: só é baixada (e só fala com o servidor) quando
// a seção é aberta.
const EmailDaLojaSection = lazyRetentavel(() =>
  import("@/components/admin/settings/EmailDaLojaSection").then((module) => ({
    default: module.EmailDaLojaSection,
  })),
);

// Pedidos de privacidade dos clientes (14/10/2026, LGPD): exclusão de conta e
// correção de e-mail pedidas pelo app e atendidas à mão pela loja. Carregada sob
// demanda, como o E-mail da loja: só é baixada (e só lê o banco) quando a seção
// é aberta. O sino do painel já avisa quando há pedido esperando.
const PrivacidadeDosClientesSection = lazyRetentavel(() =>
  import("@/components/admin/settings/PrivacidadeDosClientesSection").then(
    (module) => ({
      default: module.PrivacidadeDosClientesSection,
    }),
  ),
);

// ==========================================
// Diagnóstico de Conexão (G7b, painel simples): o resultado é uma frase —
// conexão boa, lenta ou sem internet — com o que fazer; os números (ms e
// tentativas sem resposta) ficam num detalhe, para quem quiser.
// ==========================================
type ResultadoDaConexao =
  | "boa"
  | "lenta"
  | "sem-internet"
  | "loja-sem-resposta";

interface MedidaDaConexao {
  /** Tempo médio de resposta em ms; `null` = nenhuma tentativa respondeu. */
  readonly media: number | null;
  readonly minima: number | null;
  readonly maxima: number | null;
  readonly falhas: number;
  readonly tentativas: number;
  /** `navigator.onLine` no fim do teste: o aparelho diz que tem rede. */
  readonly aparelhoOnline: boolean;
}

// Mesmo corte de antes (abaixo de 250 ms era "Excelente"/"Moderado"); uma
// tentativa sem resposta já é conexão lenta (antes: "Instabilidade
// Detectada"). Nenhuma resposta com o aparelho ONLINE é a loja que não
// respondeu (erro do servidor), não falta de internet: mandar conferir o
// Wi-Fi seria mandar mexer no lugar errado.
function resultadoDaConexao(medida: MedidaDaConexao): ResultadoDaConexao {
  if (medida.media === null) {
    return medida.aparelhoOnline ? "loja-sem-resposta" : "sem-internet";
  }
  if (medida.falhas > 0 || medida.media >= 250) return "lenta";
  return "boa";
}

const PALAVRAS_DA_CONEXAO = new Map<
  ResultadoDaConexao,
  { readonly titulo: string; readonly frase: string; readonly cor: string }
>([
  [
    "boa",
    {
      titulo: "Conexão boa",
      frase: "A loja responde rápido neste aparelho.",
      cor: "text-emerald-400",
    },
  ],
  [
    "lenta",
    {
      titulo: "Conexão lenta",
      frase:
        "A loja demora (ou às vezes não responde) neste aparelho. Se o painel travar, tente outra rede: Wi-Fi ou dados móveis.",
      cor: classeDoTexto("atencao"),
    },
  ],
  [
    "sem-internet",
    {
      titulo: "Sem internet",
      frase:
        "Este aparelho não conseguiu falar com a loja. Confira o Wi-Fi ou os dados móveis e teste de novo.",
      cor: "text-red-400",
    },
  ],
  [
    "loja-sem-resposta",
    {
      titulo: "A loja não respondeu",
      frase: "A loja não respondeu agora. Tente de novo em instantes.",
      cor: "text-red-400",
    },
  ],
]);

// Prazo curto por tentativa do diagnóstico (4 tentativas em série com 200 ms
// entre elas): rede pendurada não prende o botão "Testando…" para sempre.
const PRAZO_DA_TENTATIVA_DO_DIAGNOSTICO_MS = 5_000;

const ConnectionDiagnosticsSection = memo(
  function ConnectionDiagnosticsSection() {
    const [isOpen, setIsOpen] = useState(true);
    const [testando, setTestando] = useState(false);
    const [medida, setMedida] = useState<MedidaDaConexao | null>(null);

    const handleTestConnectivity = async () => {
      setTestando(true);
      setMedida(null);

      const pings: number[] = [];
      let failed = 0;
      const totalTests = 4;

      for (let i = 0; i < totalTests; i++) {
        const startTime = performance.now();
        try {
          const { error } = await aguardarComPrazo(
            Promise.resolve(
              supabase.from("vw_produtos_public").select("id").limit(1),
            ),
            PRAZO_DA_TENTATIVA_DO_DIAGNOSTICO_MS,
            () => erroDeConsultaSemResposta(),
          );

          const endTime = performance.now();
          if (error) throw error;
          pings.push(endTime - startTime);
        } catch (err) {
          console.error("[Diagnostics] Ping failed:", err);
          failed++;
        }
        if (i < totalTests - 1) {
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }

      const temResposta = pings.length > 0;
      setMedida({
        media: temResposta
          ? Math.round(pings.reduce((a, b) => a + b, 0) / pings.length)
          : null,
        minima: temResposta ? Math.round(Math.min(...pings)) : null,
        maxima: temResposta ? Math.round(Math.max(...pings)) : null,
        falhas: failed,
        tentativas: totalTests,
        aparelhoOnline: navigator.onLine,
      });
      setTestando(false);
    };

    const palavras = medida
      ? PALAVRAS_DA_CONEXAO.get(resultadoDaConexao(medida))
      : undefined;

    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl p-2 text-left"
        >
          <span className="flex items-center gap-3">
            <IconeDeAjustes icone={Wifi} matiz="ciano" />
            <span className="text-base font-bold">Diagnóstico de Conexão</span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={`size-5 shrink-0 text-zinc-400 ${isOpen ? "rotate-180" : ""}`}
          />
        </button>
        <div
          hidden={!isOpen}
          className="space-y-4 rounded-3xl border border-admin-border-strong bg-gradient-to-br from-admin-raised to-admin-surface p-4"
        >
          <p className="text-xs leading-relaxed text-zinc-400">
            Teste se a internet deste aparelho chega bem até a sua loja. Ajuda a
            saber se uma lentidão do painel vem da sua rede.
          </p>
          <div role="status" aria-live="polite" className="space-y-3">
            {testando ? (
              <p className="flex items-center gap-2 text-sm text-sky-300">
                <RefreshCw aria-hidden="true" className="size-5 animate-spin" />
                Testando… Medindo a resposta da loja.
              </p>
            ) : medida && palavras ? (
              <>
                <p className={cn("text-lg font-bold", palavras.cor)}>
                  {palavras.titulo}
                </p>
                {medida.media !== null && (
                  <p
                    aria-label="Tempo médio de resposta"
                    className="text-4xl font-bold tabular-nums text-white"
                  >
                    {medida.media} ms
                  </p>
                )}
                <p className="text-sm leading-relaxed text-zinc-300">
                  {palavras.frase}
                </p>
              </>
            ) : (
              <p className="text-sm text-zinc-300">
                Ainda não testada neste aparelho.
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={testando}
            onClick={handleTestConnectivity}
            className="ajustes-primario flex min-h-11 items-center justify-center gap-2"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn("size-5", testando && "animate-spin")}
            />
            {testando ? "Testando…" : "Testar a conexão agora"}
          </button>
          {medida && (
            <details className="text-xs text-zinc-400">
              <summary className="min-h-11 cursor-pointer py-3 text-sm text-zinc-200">
                Ver os números
              </summary>
              <ul className="space-y-3 rounded-2xl bg-admin-raised p-3">
                {medida.media !== null && (
                  <>
                    <li>Tempo médio de resposta: {medida.media} ms</li>
                    <li>
                      Mais rápida: {medida.minima} ms · mais lenta:{" "}
                      {medida.maxima} ms
                    </li>
                  </>
                )}
                <li>
                  Tentativas sem resposta: {medida.falhas} de{" "}
                  {medida.tentativas}
                </li>
              </ul>
            </details>
          )}
        </div>
      </div>
    );
  },
);

/**
 * Seção colapsável da tela de Ajustes (pedido do Gabriel, 02/09: separar
 * a tela por partes e deixar as seções técnicas OCULTAS por padrão — o
 * lojista abre a tela para editar o que usa todo dia; status e diagnósticos
 * são consulta rara e ficam atrás de um clique).
 *
 * Nasce FECHADA sempre: sem "lembra a última vez" de propósito — a tela
 * volta enxuta a cada visita, e expandir é um clique.
 *
 * `subtitulo` (desenho SALÃO+PORÃO, 13/09/2026): a linha de estado sob o
 * título ("Formas de pagamento — 3 na entrega"). Mora DENTRO do <button>
 * de propósito: fora dele a linha vira área morta que não abre a seção, e
 * o estado deixa de fazer parte do nome acessível do controle. Textos vêm
 * truncados (nome de loja longuíssimo não quebra o cabeçalho).
 *
 * `comPendencia`: quando o conteúdo da seção tem alteração não salva, fechar
 * desmonta o conteúdo e jogaria fora o que foi digitado. Enquanto houver
 * pendência o fechamento fica BLOQUEADO, com aviso no cabeçalho — o mesmo
 * gênero de trava que o painel usa para não perder trabalho digitado ao
 * trocar de tela (achado A1 da revisão adversária da frente
 * glm-visual-admin-0209: as seções que contêm formulário precisam dela;
 * seções de consulta podem omitir).
 */
function SecaoColapsavel({
  id,
  titulo,
  subtitulo,
  icone: Icone,
  comPendencia = false,
  abrirGatilho,
  aoAbrir,
  children,
}: {
  readonly id?: string;
  readonly titulo: string;
  readonly subtitulo?: string;
  readonly icone: ComponentType<Pick<LucideProps, "className" | "strokeWidth">>;
  readonly comPendencia?: boolean;
  /**
   * FORMAS DE PAGAMENTO POR LOJA (25/09/2026): incrementa de FORA (um botão
   * de outra seção — "Formas de pagamento" abrindo "Mercado Pago", sem
   * duplicar o switch que exige credencial) para forçar esta seção a abrir.
   * Efeito colateral, não estado controlado: continua sendo a própria seção
   * quem manda no clique normal do cabeçalho (fechar continua funcionando).
   */
  readonly abrirGatilho?: number;
  readonly aoAbrir?: () => void;
  readonly children: React.ReactNode;
}) {
  const [aberta, setAberta] = useState(false);
  const conteudoId = useId();
  useEffect(() => {
    if (aberta) aoAbrir?.();
  }, [aberta, aoAbrir]);

  useEffect(() => {
    if (abrirGatilho !== undefined && abrirGatilho > 0) setAberta(true);
    // Só reage a um NOVO pedido de abrir (gatilho subiu) — nunca ao
    // clique/pendência internos, que já têm o próprio caminho acima.
  }, [abrirGatilho]);

  return (
    <div
      id={id}
      className="ajustes-secao min-w-0 scroll-mt-4 rounded-2xl border border-admin-border bg-admin-surface p-3"
    >
      <button
        type="button"
        onClick={() => {
          if (aberta && comPendencia) {
            // Há trabalho não salvo dentro: fechar descartaria. A saída é o
            // botão Salvar do próprio conteúdo — a seção não some por um
            // clique que o lojista nem percebeu que foi no cabeçalho.
            return;
          }
          setAberta((antes) => !antes);
        }}
        aria-expanded={aberta}
        aria-controls={conteudoId}
        className="group flex min-h-11 w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-3">
          <IconeDeAjustes
            icone={Icone}
            matiz={
              Icone === Mail
                ? "verde"
                : Icone === ShieldCheck || Icone === Banknote
                  ? "roxo"
                  : Icone === RotateCcw
                    ? "rosa"
                    : "ciano"
            }
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold leading-snug text-white">
              {titulo}
            </span>
            {subtitulo && (
              <span className="block text-[11px] font-medium normal-case tracking-normal text-zinc-500">
                {subtitulo}
              </span>
            )}
          </span>
        </span>
        <span className="flex max-w-[40%] shrink-0 flex-wrap items-center justify-end gap-2">
          {aberta && comPendencia && (
            <span
              className={`text-[11px] font-black uppercase tracking-widest ${classeDoTexto("atencao")}`}
            >
              Salve antes de fechar
            </span>
          )}
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-zinc-500 transition-transform duration-200 group-hover:text-zinc-300",
              aberta && "rotate-180",
            )}
          />
        </span>
      </button>

      <div id={conteudoId}>
        {aberta && <div className="min-w-0 pt-4">{children}</div>}
      </div>
    </div>
  );
}

// Ícone de cada porta (o nome e a rota vêm de GRUPOS_DE_AJUSTES). Map + `.get`:
// índice de variável acorda o object-injection do eslint. Guarda o ELEMENTO pronto, não o componente: um
// componente tirado do Map no render dispara react-hooks/static-components.
const CLASSE_DO_ICONE_DA_PORTA = "size-5";
const ICONE_DA_PORTA = new Map<TelaDoPainel, React.ReactNode>([
  [
    "admin-about-store",
    <Store
      key="s"
      aria-hidden="true"
      className={CLASSE_DO_ICONE_DA_PORTA}
      strokeWidth={2.25}
    />,
  ],
  [
    "admin-banners",
    <ImageIcon
      key="p"
      aria-hidden="true"
      className={CLASSE_DO_ICONE_DA_PORTA}
      strokeWidth={2.25}
    />,
  ],
  [
    "admin-carousels",
    <GalleryHorizontal
      key="l"
      aria-hidden="true"
      className={CLASSE_DO_ICONE_DA_PORTA}
      strokeWidth={2.25}
    />,
  ],
  [
    "admin-free-shipping-card",
    <Truck
      key="frete-card"
      aria-hidden="true"
      className={CLASSE_DO_ICONE_DA_PORTA}
      strokeWidth={2.25}
    />,
  ],
  [
    "admin-app-color",
    <Droplet
      key="c"
      aria-hidden="true"
      className={CLASSE_DO_ICONE_DA_PORTA}
      strokeWidth={2.25}
    />,
  ],
  [
    "admin-shipping",
    <Truck
      key="t"
      aria-hidden="true"
      className={CLASSE_DO_ICONE_DA_PORTA}
      strokeWidth={2.25}
    />,
  ],
]);

const GRUPO_POR_CHAVE = new Map(GRUPOS_DE_AJUSTES.map((g) => [g.chave, g]));

const DESCRICOES_DESKTOP: Record<ChaveDoGrupoDeAjustes, string> = {
  "minha-loja": "Dados da loja, e-mail e privacidade dos clientes.",
  aparencia: "Personalize o que os clientes veem no app.",
  entrega: "Configure a entrega, a retirada e as transportadoras.",
  pagamentos: "Escolha como os clientes podem pagar.",
  devolucao: "Defina as regras que os clientes consultam no app.",
  ferramentas: "Confira a conexão e diagnostique problemas na loja.",
};

/**
 * Cartão-porta de um grupo: leva a outra tela do painel. Continua
 * role="button" com onNavigate (o guard `ajustes-grupos-e-portas` clica em
 * TODAS elas); o nome vem de NOMES_DO_PAINEL, a linha de apoio da constante.
 */
function PortaDeAjustes({
  porta,
  desktop,
  onNavigate,
}: {
  readonly porta: PortaDoGrupoDeAjustes;
  readonly desktop?: boolean;
  readonly onNavigate: (view: View) => void;
}) {
  return (
    <div
      data-porta-ajustes={porta.tela}
      role="button"
      tabIndex={0}
      onClick={() => onNavigate(porta.tela)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onNavigate(porta.tela);
        }
      }}
      className="group flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border border-admin-border bg-admin-surface bg-gradient-to-r from-white/[0.05] to-transparent px-3.5 py-3 text-left shadow-lg transition-all hover:border-admin-border-strong hover:from-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold active:scale-[0.99]"
    >
      <div
        className={`flex size-10 shrink-0 items-center justify-center rounded-xl border ${porta.tela === "admin-banners" ? "border-pink-400/30 bg-pink-400/15 text-pink-300" : porta.tela === "admin-carousels" ? "border-violet-400/30 bg-violet-400/15 text-violet-300" : porta.tela === "admin-app-color" ? "border-amber-400/30 bg-amber-400/15 text-amber-300" : porta.tela === "admin-shipping" ? "border-orange-400/30 bg-orange-400/15 text-orange-300" : "border-blue-400/30 bg-blue-400/15 text-blue-300"}`}
      >
        {ICONE_DA_PORTA.get(porta.tela)}
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] font-bold leading-tight text-white">
          {desktop && porta.tela === "admin-about-store"
            ? "Editar dados da loja"
            : NOMES_DO_PAINEL[porta.tela]}
        </h3>
        <p className="mt-0.5 text-xs text-zinc-400">{porta.descricao}</p>
      </div>
      <ChevronRight
        aria-hidden="true"
        className="size-5 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-white"
      />
    </div>
  );
}

/**
 * Grupo da tela de Ajustes (desenho SALÃO+PORÃO, 13/09/2026; seis grupos
 * fixos desde o painel simples, 09/10/2026). O título e as portas vêm de
 * GRUPOS_DE_AJUSTES pela `chave` — a ajuda lê a mesma constante. Os
 * acordeões do grupo entram como `children`, depois das portas.
 *
 * `subtitulos` (E5): a linha de estado sob o título ("Falta: WhatsApp"),
 * vinda de `subtitulosDosGrupos` (a mesma função dos seis passos). Grupo sem
 * entrada no mapa não desenha a linha. É um `<p>` irmão do `<h2>`: o título
 * do grupo continua sendo só o nome.
 */
const SEM_SUBTITULOS: ReadonlyMap<ChaveDoGrupoDeAjustes, string> = new Map();

const VISUAL_DO_GRUPO = new Map<
  ChaveDoGrupoDeAjustes,
  { icone: LucideIcon; matiz: MatizDeAjustes }
>([
  ["minha-loja", { icone: Store, matiz: "azul" }],
  ["aparencia", { icone: Palette, matiz: "roxo" }],
  ["entrega", { icone: Truck, matiz: "laranja" }],
  ["pagamentos", { icone: Coins, matiz: "verde" }],
  ["devolucao", { icone: RotateCcw, matiz: "rosa" }],
  ["ferramentas", { icone: SlidersHorizontal, matiz: "ciano" }],
]);

function GrupoDeAjustes({
  chave,
  onNavigate,
  subtitulos,
  children,
  comPendencia = false,
  abrirGatilho,
  subtituloExtra,
  desktop = false,
  selecionada = false,
}: {
  readonly desktop?: boolean;
  readonly selecionada?: boolean;
  readonly chave: ChaveDoGrupoDeAjustes;
  readonly onNavigate: (view: View) => void;
  readonly subtitulos: ReadonlyMap<ChaveDoGrupoDeAjustes, string>;
  readonly children?: React.ReactNode | ((aberta: boolean) => React.ReactNode);
  readonly comPendencia?: boolean;
  readonly abrirGatilho?: number;
  readonly subtituloExtra?: string;
}) {
  const [aberta, setAberta] = useState(false);
  useEffect(() => {
    if (abrirGatilho) setAberta(true);
  }, [abrirGatilho]);
  const grupo = GRUPO_POR_CHAVE.get(chave);
  const visual = VISUAL_DO_GRUPO.get(chave);
  if (!grupo || !visual) return null;
  const subtitulo =
    subtituloExtra ??
    subtitulos.get(chave) ??
    (chave === "aparencia"
      ? "Banners, vitrines e cor do app"
      : chave === "devolucao"
        ? "Prazos, formas de devolver e política"
        : undefined);
  const direta = chave === "entrega";
  const expandida = aberta || (desktop && selecionada);
  return (
    <section
      id={`grupo-de-ajustes-${chave}`}
      aria-label={grupo.titulo}
      hidden={desktop && !selecionada}
      tabIndex={desktop ? -1 : undefined}
      className={`${CARTAO_AJUSTES} scroll-mt-4 !p-0`}
    >
      {desktop ? (
        <div className="ajustes-cabecalho-do-grupo">
          <h2 className="ajustes-titulo-do-grupo">{grupo.titulo}</h2>
          <p>{DESCRICOES_DESKTOP[chave]}</p>
        </div>
      ) : (
        <h2>
          <button
            type="button"
            onKeyDown={(evento) => {
              if (direta && (evento.key === "Enter" || evento.key === " ")) {
                evento.preventDefault();
                onNavigate("admin-shipping");
              }
            }}
            data-cabecalho-grupo=""
            data-porta-ajustes={direta ? "admin-shipping" : undefined}
            aria-label={grupo.titulo}
            aria-describedby={
              [
                subtitulo ? `subtitulo-${chave}` : null,
                aberta && comPendencia ? `pendencia-${chave}` : null,
              ]
                .filter(Boolean)
                .join(" ") || undefined
            }
            aria-expanded={direta ? undefined : aberta}
            aria-controls={direta ? undefined : `conteudo-${chave}`}
            onClick={() => {
              if (direta) {
                onNavigate("admin-shipping");
                return;
              }
              if (aberta && comPendencia) return;
              setAberta((antes) => !antes);
            }}
            className="flex min-h-11 w-full items-center gap-3 rounded-3xl p-3 text-left focus-visible:ring-2 focus-visible:ring-violet-300"
          >
            <IconeDeAjustes icone={visual.icone} matiz={visual.matiz} />
            <span className="min-w-0 flex-1">
              <span
                data-grupo-titulo=""
                className="block text-[15px] font-bold leading-snug text-white"
              >
                {grupo.titulo}
              </span>
              {subtitulo && (
                <span
                  data-grupo-subtitulo=""
                  id={`subtitulo-${chave}`}
                  className={`mt-1 block text-xs font-normal leading-relaxed ${subtitulo.startsWith("Falta:") ? classeDoTexto("atencao") : classeDoTexto("neutro")}`}
                >
                  {subtitulo}
                </span>
              )}
              {aberta && comPendencia && (
                <span
                  id={`pendencia-${chave}`}
                  className={`mt-1 block text-xs font-normal ${classeDoTexto("atencao")}`}
                >
                  Salve antes de fechar
                </span>
              )}
            </span>
            {direta ? (
              <ChevronRight
                aria-hidden="true"
                className="size-5 shrink-0 text-zinc-400"
              />
            ) : (
              <ChevronDown
                aria-hidden="true"
                className={`size-5 shrink-0 text-zinc-400 ${aberta ? "rotate-180" : ""}`}
              />
            )}
          </button>
        </h2>
      )}
      {!direta && (
        <div
          id={`conteudo-${chave}`}
          data-conteudo-grupo=""
          hidden={!expandida}
          className="space-y-3 border-t border-admin-border p-3"
        >
          {grupo.portas.map((porta) => (
            <PortaDeAjustes
              key={porta.tela}
              porta={porta}
              desktop={desktop}
              onNavigate={onNavigate}
            />
          ))}
          {typeof children === "function" ? children(expandida) : children}
        </div>
      )}
    </section>
  );
}

// ── Nível do PIX ────────────────────────────────────────────────────────
// TRÊS níveis, os mesmos do termômetro (StatusPagamentoPix). O rascunho do
// desenho pedia "PIX ativo / não configurado" (2 rótulos) e o crítico de
// desenho do lote E vetou: com a chave pública ausente o pagamento está
// QUEBRADO (a tela de pagamento nem carrega) e "ativo" mentiria — a mesma
// mentira que o laudo 0109 (D1) combateu. E "desligado" é escolha da
// lojista (pagamento na entrega), não "não configurado". "Funcionando" só
// vale com `pagamentoOnlineLigado() && pixConfiguradoNoBuild(chave)`. O
// rótulo em si só o termômetro escreve (H6: o status do PIX aparece uma vez);
// aqui o nível alimenta o subtítulo do grupo Pagamentos.
type NivelDoPix = "ok" | "alerta" | "off";

export const AdminSettingsView = memo(function AdminSettingsView({
  onNavigate,
  active,
  grupoInicial,
  onSetDirty,
}: Readonly<AdminSettingsViewProps>) {
  const { config, isLoaded, updateConfig, configIndisponivel, refresh } =
    useStore();
  // A leitura da config falhou e não há cópia no aparelho: `config` é a de
  // fábrica, e ler isso como "a lojista não preencheu" escreveria "Falta: …"
  // sob os grupos. `=== true`: contexto sem o campo lê como "não falhou".
  const configFalhou = configIndisponivel === true;
  const isOffline = useOnlineStatus();
  const [showHelpModal, setShowHelpModal] = useState(false);
  const desktop = useAjustesDesktop();
  const [grupoSelecionado, setGrupoSelecionado] =
    useState<ChaveDoGrupoDeAjustes>("minha-loja");
  const selecionarGrupo = (chave: ChaveDoGrupoDeAjustes) => {
    if (chave === "entrega") {
      onNavigate("admin-shipping");
      return;
    }
    setGrupoSelecionado(chave);
  };

  // Peça 20: mesma trava das demais — chave digitada e não salva não pode
  // sumir num clique no cabeçalho da seção.
  const [pagamentosPendente, setPagamentosPendente] = useState(false);

  // Na entrega e cartão pelo app salvam independentemente. Ao terminar,
  // cada gravação libera só a própria pendência.
  const [gravacoesDePagamento, setGravacoesDePagamento] = useState(0);
  const registrarGravacaoDePagamento = useCallback((pendente: boolean) => {
    setGravacoesDePagamento((total) => total + (pendente ? 1 : -1));
  }, []);
  const formasPagamentoPendente = gravacoesDePagamento > 0;
  // Devoluções (plano 2026-09-26): mesma trava — política editada e não
  // salva não some num clique no cabeçalho da seção.
  const [politicaDevolucaoPendente, setPoliticaDevolucaoPendente] =
    useState(false);
  // E-mail da loja (14/10/2026): Gmail ou senha de app digitados e não salvos
  // não somem num clique no cabeçalho da seção.
  const [emailPendente, setEmailPendente] = useState(false);
  // Pedidos de privacidade (14/10/2026): nota de resposta digitada e não salva.
  const [privacidadePendente, setPrivacidadePendente] = useState(false);
  // Contador que só CRESCE: o botão "Configurar credenciais" da seção nova
  // incrementa para abrir a seção Mercado Pago de fora (SecaoColapsavel
  // continua dona do próprio fechar).
  const [abrirMercadoPagoGatilho, setAbrirMercadoPagoGatilho] = useState(0);
  // Mesmo gênero de contador, só do "Configurar credenciais": além de abrir
  // a seção, pede os campos das chaves já à mostra. O "Ver o PIX em
  // Pagamentos" de Ferramentas abre a seção sem ele.
  const [abrirChavesGatilho, setAbrirChavesGatilho] = useState(0);
  const [abrirPagamentosGatilho, setAbrirPagamentosGatilho] = useState(0);
  const [abrirMinhaLojaGatilho, setAbrirMinhaLojaGatilho] = useState(0);
  const [abrirEmailGatilho, setAbrirEmailGatilho] = useState(0);
  const [abrirPrivacidadeGatilho, setAbrirPrivacidadeGatilho] = useState(0);
  // Abre o grupo (e a seção) e rola até lá. Só abre: nada é desmontado, o que
  // estiver digitado fica. Devolve o cancelamento da rolagem.
  const abrirSecao = useCallback((secao: string | null | undefined) => {
    let alvo: string;
    if (secao === "pagamentos") {
      setGrupoSelecionado("pagamentos");
      setAbrirPagamentosGatilho((n) => n + 1);
      alvo = "grupo-de-ajustes-pagamentos";
    } else if (secao === "email") {
      setGrupoSelecionado("minha-loja");
      setAbrirMinhaLojaGatilho((n) => n + 1);
      setAbrirEmailGatilho((n) => n + 1);
      alvo = "secao-email-da-loja";
    } else if (secao === "privacidade") {
      setGrupoSelecionado("minha-loja");
      setAbrirMinhaLojaGatilho((n) => n + 1);
      setAbrirPrivacidadeGatilho((n) => n + 1);
      alvo = "secao-privacidade-dos-clientes";
    } else {
      return undefined;
    }
    const timer = setTimeout(() => {
      document
        .getElementById(alvo)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (active === false || !isLoaded) return;
    return abrirSecao(grupoInicial);
  }, [active, grupoInicial, isLoaded, abrirSecao]);
  // Toque num aviso do celular com Ajustes já aberto (o objeto é novo a cada
  // toque, para o segundo reabrir o que ela fechou).
  const [pedidoDoAviso, setPedidoDoAviso] = useState<{ secao: string } | null>(
    null,
  );
  useEffect(
    () =>
      instalarReceptorDaSecaoDoAviso((secao) => setPedidoDoAviso({ secao })),
    [],
  );
  useEffect(() => {
    if (!isLoaded) return;
    return abrirSecao(pedidoDoAviso?.secao);
  }, [pedidoDoAviso, isLoaded, abrirSecao]);
  const [relerCartaoGatilho, setRelerCartaoGatilho] = useState(0);
  const relerCartao = useCallback(
    () => setRelerCartaoGatilho((n) => n + 1),
    [],
  );
  const relerRecebimentos = useCallback(() => {
    relerCartao();
    void relerPagamentoPeloAppNoPainel();
  }, [relerCartao]);

  // Espelha a soma das pendências para o App (onSetDirty = setIsAdminDirty):
  // é o que liga as guardas de beforeunload, diálogo de navegação e popstate
  // — mesmo contrato da tela de Frete (AdminShippingView). Identidade e
  // horário saíram desta soma em 22/09/2026: os acordeões duplicados desta
  // tela foram removidos — a edição (e a pendência dela) mora só em
  // AdminAboutStoreView agora. As Transportadoras saíram em 09/10/2026 (H5):
  // a pendência do token é somada pela tela de Frete, onde a seção mora.
  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  }, [onSetDirty]);
  useEffect(() => {
    if (active === false) {
      onSetDirtyRef.current?.(false);
      return;
    }
    onSetDirtyRef.current?.(
      pagamentosPendente ||
        formasPagamentoPendente ||
        politicaDevolucaoPendente ||
        emailPendente ||
        privacidadePendente,
    );
  }, [
    active,
    pagamentosPendente,
    formasPagamentoPendente,
    politicaDevolucaoPendente,
    emailPendente,
    privacidadePendente,
  ]);
  useEffect(() => () => onSetDirtyRef.current?.(false), []);

  // Reset helper modals when tab becomes inactive
  useEffect(() => {
    if (active === false) {
      setShowHelpModal(false);
    }
  }, [active]);

  // ── Estado do PIX: MESMAS fontes do StatusPagamentoPix, avaliadas UMA
  // vez aqui no hub e compartilhadas pelo subtítulo de Pagamentos e pelo
  // termômetro no topo do grupo Pagamentos — o ÚNICO status do PIX da tela
  // (H6, painel simples; antes ele se repetia em "Minha loja está no ar?",
  // em "Formas de pagamento" e no bloco do Mercado Pago). O
  // contrato de pix-configurado-no-build exige este import cru DENTRO deste
  // arquivo (mesma regra do AdminDashboardView) — não extrair para
  // componente/arquivo novo sem atualizar aquele teste.
  //
  // mp-9: `pagamentoOnlineLigado()` é o retrato SÍNCRONO da ficha injetada
  // no BOOT da página. Salvar, testar, Pausar e Retomar (MercadoPagoSection,
  // logo abaixo) escrevem `store_config.pagamento_online` pela edge e devolvem
  // o estado GRAVADO — sem este eco, a mesma tela mostrava dois estados do
  // dinheiro (subtítulo de Pagamentos e termômetro presos no valor velho)
  // até um recarregamento completo, enquanto a própria seção dizia "a
  // vitrine reflete em até 1 minuto". Estado LOCAL da sessão de
  // propósito: a ficha global (configuracaoDaLoja) não se reescreve em
  // memória, e a vitrine segue com o atraso do cache do porteiro.
  const pixLigado = usePagamentoPeloApp();
  // Também acompanha o eco compartilhado: `ler` traz `public_key_na_loja` do
  // servidor e `ligar_pix` só devolve ligado com a Public Key publicada junto
  // (edge, mp-8), evitando alarme vermelho falso até o próximo reload.
  const chaveDoEco = useChaveDoPixPeloApp();
  const pixChaveOk =
    chaveDoEco ?? pixConfiguradoNoBuild(chavePublicaMercadoPago() ?? undefined);
  const nivelDoPix: NivelDoPix = !pixLigado
    ? "off"
    : pixChaveOk
      ? "ok"
      : "alerta";

  // "Ver o PIX em Pagamentos" (Minha loja está no ar?): abre a seção do
  // Mercado Pago (o mesmo gatilho de "Configurar credenciais") e rola até o
  // termômetro, no topo do grupo.
  const irParaOPixEmPagamentos = () => {
    setGrupoSelecionado("pagamentos");
    setAbrirPagamentosGatilho((n) => n + 1);
    setAbrirMercadoPagoGatilho((n) => n + 1);
    setTimeout(() => {
      const destino = document.getElementById("grupo-de-ajustes-pagamentos");
      destino?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (desktop) destino?.focus({ preventScroll: true });
    }, 0);
  };

  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026): ausente/inválido cai nas 3
  // (mesma regra de tratamento de config velha/corrompida que o resto do
  // app usa — loja de ontem não muda de comportamento sozinha).
  const formasNaEntrega = formasPagamentoNaEntregaValidas(
    config.formasPagamentoEntrega,
  );

  // RELEASE 1.5.7 v2 (EMENDA R2, R2-5): quem está ligado vem da MESMA edge
  // que a seção de Transportadoras usa (`ler_configuracao_frete`) — nunca
  // do espelho `config.shippingProvider`, que no modo multi não decide mais
  // nada (R1-3/R2-1). `null` = ainda não sabemos (leitura em curso ou
  // falhou); o subtítulo de "Entrega e frete" não chuta nesse meio-tempo.
  const [ligadosDeFrete, setLigadosDeFrete] = useState<
    readonly ProvedorFrete[] | null
  >(null);
  // Achado 2 (revisão Opus, rodada 2): guarda o `Map` de provedores junto
  // com `ligados` — sem ele não dá para saber se um provedor ligado está
  // de fato COMPLETO (a SuperFrete precisa de `contato_email` válido;
  // mesma régua da tela de Frete). Um provedor "ligado" mas incompleto
  // não pode aparecer aqui como se estivesse cotando de verdade.
  const [provedoresDeFrete, setProvedoresDeFrete] = useState<
    ReadonlyMap<ProvedorFrete, ConfigDoProvedor>
  >(() => new Map());
  // A leitura roda CADA VEZ que a aba Ajustes fica ativa (H5, painel
  // simples): as Transportadoras moram na tela de Frete agora, e Ajustes é
  // aba mantida montada — salvar a transportadora lá e voltar aqui não pode
  // deixar o subtítulo de "Entrega e frete" contando a leitura velha. Só a
  // leitura da vez em curso escreve (`vivo`): uma resposta atrasada de uma
  // ida anterior não sobrescreve a nova.
  // O cartão pelo app relê na MESMA volta à aba (outro aparelho pode ter
  // ligado ou desligado crédito/débito): só na transição inativa → ativa, já
  // que ao montar o próprio bloco do cartão faz a primeira leitura.
  // O PIX relê também na montagem: o resumo e o subtítulo aparecem com as
  // seções fechadas, quando nenhum bloco que lê o PIX está montado.
  const activeAnterior = useRef(active);
  useEffect(() => {
    const voltouAAba = activeAnterior.current === false;
    activeAnterior.current = active;
    if (active === false) return;
    if (voltouAAba) relerCartao();
    void relerPagamentoPeloAppNoPainel();
    let vivo = true;
    buscarConfiguracaoDeFrete().then((resultado) => {
      if (!vivo) return;
      setLigadosDeFrete(resultado.ok ? resultado.config.ligados : null);
      if (resultado.ok) setProvedoresDeFrete(resultado.config.provedores);
    });
    return () => {
      vivo = false;
    };
  }, [active, relerCartao]);
  useRevalidarAoVoltar(active !== false, relerRecebimentos, () => !isOffline);

  // Transportadoras com cotação REAL ligada, só com o que esta tela JÁ leu
  // (nenhuma chamada nova): ligada, com chave salva e — quando o provedor
  // exige — e-mail de contato válido. Mesma régua da tela de Frete
  // (`provedoresNacional`). `null` = a leitura ainda não chegou.
  const nomesLigadosDeFrete =
    ligadosDeFrete === null
      ? null
      : ligadosDeFrete
          .filter((p) => {
            const salvo = provedoresDeFrete.get(p);
            const incompleta =
              PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR.has(p) &&
              !emailDeContatoValido(salvo?.contato_email);
            return (salvo?.tem_chave ?? false) && !incompleta;
          })
          .map((p) => NOME_DO_PROVEDOR.get(p) ?? p);

  // A transportadora está de fato OFERECIDA ao cliente de outra cidade? Com
  // o que esta tela já leu (a mesma lista acima); sem leitura (`null`) não se
  // chuta. Pausar o pagamento pelo app avisa disso ANTES (MercadoPagoSection).
  const transportadoraVende = transportadoraVendeForaDaCidade({
    cobertura: config.shippingCoverage,
    nomesLigados: nomesLigadosDeFrete,
  });

  // O subtítulo de status de cada grupo — a mesma função dos seis passos do
  // Início (grupos-de-ajustes.ts); aqui só se entregam os fatos.
  // Com a leitura da config falha, o subtítulo seria a verdade da config de
  // fábrica ("Falta: Nome e logo…"): grupo sem entrada no mapa não desenha a
  // linha, e o aviso no topo explica por quê.
  // O cartão pelo app só é lido dentro do bloco "Cartão pelo app" (render
  // prop abaixo): o resumo de Pagamentos ganha "+ cartão" quando uma leitura
  // CONFIRMOU crédito ou débito ligado; antes da primeira não chuta (null), e
  // numa releitura segue o último confirmado em vez de piscar.
  const subtitulosCom = (cartaoLigado: boolean | null) =>
    configFalhou
      ? SEM_SUBTITULOS
      : subtitulosDosGrupos({
          config,
          formasNaEntrega,
          nivelDoPix,
          nomesLigados: nomesLigadosDeFrete,
          cartaoLigado,
        });

  return (
    <div className="ajustes pb-admin h-auto duration-200 animate-in fade-in lg:pb-12">
      <header className="admin-topo-cabecalho mx-auto flex h-[76px] w-full max-w-2xl items-center justify-between gap-3 px-5 lg:max-w-7xl lg:px-6">
        <div className="min-w-0 [&_h1]:normal-case [&_h1]:tracking-tight [&_h1_span]:not-italic">
          <AdminPageHeader titulo={NOMES_DO_PAINEL["admin-settings"]} />
          <p className="ajustes-subtitulo-desktop">
            Organize sua loja, personalize o app e configure como vender.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowHelpModal(true)}
          className="ajustes-ajuda-do-topo group flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full active:scale-95"
          title="Guia de Configurações e Ajuda"
          aria-label="Guia de Configurações e Ajuda"
        >
          <span
            aria-hidden="true"
            className="flex size-11 items-center justify-center rounded-full border border-admin-border bg-admin-surface text-zinc-300 transition-all duration-300 group-hover:border-admin-border-strong group-hover:text-white"
          >
            <HelpCircle aria-hidden="true" className="size-5" />
          </span>
          <span aria-hidden="true" className="ajustes-ajuda-rotulo">
            Ajuda
          </span>
        </button>
      </header>

      <div className="mx-auto max-w-2xl space-y-3 px-5 pb-8 lg:max-w-7xl lg:px-6">
        {isOffline && (
          <div className="flex select-none items-center gap-3 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-xs font-bold uppercase tracking-wider text-red-400 duration-300 animate-in fade-in slide-in-from-top-2 2xl:col-span-2">
            <AlertTriangle className="size-5 shrink-0 animate-pulse text-red-500" />
            <span>
              Você está offline. Algumas operações de diagnóstico podem ser
              afetadas.
            </span>
          </div>
        )}

        {isLoaded && configFalhou ? (
          <AvisoDaLojaSemDados
            onTentarDeNovo={() => void refresh({ onlyConfig: true })}
          />
        ) : null}

        {!isLoaded ? (
          <div
            role="status"
            aria-label="Carregando ajustes"
            className="mt-4 animate-pulse space-y-6 2xl:col-span-2"
          >
            <span className="sr-only">Carregando ajustes…</span>
            {[1, 2].map((i) => (
              <div
                key={i}
                className="flex h-20 flex-col justify-between rounded-[2rem] border border-admin-border bg-zinc-900/30 p-6"
              >
                <Skeleton className="h-4 w-1/3 rounded-md bg-white/5" />
                <Skeleton className="h-3 w-1/2 rounded-md bg-white/5" />
              </div>
            ))}
          </div>
        ) : (
          <CartaoPeloAppBloco
            pixLigado={pixLigado}
            pixChaveOk={pixChaveOk}
            isOffline={isOffline}
            onDirtyMudou={registrarGravacaoDePagamento}
            relerGatilho={relerCartaoGatilho}
          >
            {(
              resumoDoCartao,
              controlesDoCartao,
              estadoDoCartao,
              cartaoLigado,
              cartaoConfirmado,
            ) => (
              <>
                <section
                  aria-label="Recebimentos"
                  aria-busy={estadoDoCartao === "carregando"}
                  className={`${CARTAO_AJUSTES} ajustes-recebimentos mb-7 space-y-3 !p-3`}
                >
                  <div className="ajustes-recebimentos-cabecalho flex items-center justify-between gap-3">
                    <h2 className="text-base font-bold">Recebimentos</h2>
                    <button
                      type="button"
                      aria-label="Gerenciar recebimentos"
                      onClick={() => {
                        setGrupoSelecionado("pagamentos");
                        setAbrirPagamentosGatilho((n) => n + 1);
                        setTimeout(
                          () =>
                            document
                              .getElementById("grupo-de-ajustes-pagamentos")
                              ?.scrollIntoView({
                                behavior: "smooth",
                                block: "start",
                              }),
                          0,
                        );
                      }}
                      className="ajustes-gerenciar flex min-h-11 items-center gap-2 text-xs text-zinc-400"
                    >
                      <span>
                        Gerenciar
                        <span className="ajustes-gerenciar-rotulo">
                          {" "}
                          recebimentos
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="size-4" />
                    </button>
                  </div>
                  <dl className="space-y-3">
                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] items-start gap-3">
                      <dt className="flex items-center gap-2 text-sm font-bold">
                        <IconeDeAjustes icone={IconePix} matiz="verde" />
                        PIX
                      </dt>
                      <dd className="pt-1 text-right text-xs text-zinc-400">
                        {nivelDoPix === "ok"
                          ? "Funcionando"
                          : nivelDoPix === "alerta"
                            ? "Chave ausente"
                            : "Desligado"}
                      </dd>
                    </div>
                    {resumoDoCartao}
                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] items-start gap-3">
                      <dt className="flex items-center gap-2 text-sm font-bold">
                        <IconeDeAjustes icone={PackageCheck} matiz="azul" />
                        Na entrega
                      </dt>
                      <dd className="pt-1 text-right text-xs text-zinc-400">
                        {config.pagamentoConfirmado === false
                          ? AINDA_NAO_APARECE_PARA_AS_CLIENTES
                          : formasNaEntrega.length
                            ? formasNaEntrega
                                .map((forma) =>
                                  forma === "pix"
                                    ? "PIX"
                                    : forma === "card"
                                      ? "cartão"
                                      : "dinheiro",
                                )
                                .join(", ")
                                .replace(/, ([^,]*)$/, " e $1")
                            : "Nenhuma forma ligada"}
                      </dd>
                    </div>
                  </dl>
                  {estadoDoCartao === "falhou" && (
                    <button
                      type="button"
                      onClick={relerRecebimentos}
                      disabled={formasPagamentoPendente}
                      className="ajustes-secundario min-h-11"
                    >
                      <RefreshCw aria-hidden="true" className="size-4" />
                      Atualizar recebimentos
                    </button>
                  )}
                </section>
                {!desktop && (
                  <p className="py-1 text-[11px] font-bold tracking-wider text-zinc-400 2xl:col-span-2">
                    CONFIGURAÇÕES · {GRUPOS_DE_AJUSTES.length} GRUPOS
                  </p>
                )}
                {/* ── Os grupos com o que o lojista edita. O cartão "Como está
                sua loja" (4 indicadores) SAIU em 09/10/2026 (painel simples,
                E5): o estado de cada grupo é a linha sob o título dele,
                calculada pela mesma função dos seis passos do Início.
                Vive DENTRO do ramo isLoaded, porque estado com config pela
                metade é estado mentiroso. ── */}
                {/* Minha loja: porta única para a edição de marca, endereço,
                horário e descrição (pedido do dono, 20/09/2026). "Nome, logo
                e cores" e "Atendimento" — os dois acordeões que moravam
                aqui — SAÍRAM em 22/09/2026: eram duplicados de
                AdminAboutStoreView, que já monta os MESMOS componentes
                (IdentitySettingsSection, BusinessHoursSection) com o mesmo
                contrato de salvamento. A edição existe só lá; o atalho para
                lá é o cartão deste grupo. */}
                <div className="ajustes-area-de-trabalho">
                  {desktop && (
                    <NavegacaoDeAjustes
                      selecionado={grupoSelecionado}
                      onSelecionar={selecionarGrupo}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                      visuais={VISUAL_DO_GRUPO}
                      pendencias={
                        new Map<ChaveDoGrupoDeAjustes, boolean>([
                          ["minha-loja", emailPendente || privacidadePendente],
                          [
                            "pagamentos",
                            pagamentosPendente || formasPagamentoPendente,
                          ],
                          ["devolucao", politicaDevolucaoPendente],
                        ])
                      }
                    />
                  )}
                  <div className="ajustes-grupos">
                    <GrupoDeAjustes
                      desktop={desktop}
                      selecionada={grupoSelecionado === "minha-loja"}
                      chave="minha-loja"
                      comPendencia={emailPendente || privacidadePendente}
                      abrirGatilho={abrirMinhaLojaGatilho}
                      onNavigate={onNavigate}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                    >
                      {/* E-mail da loja (14/10/2026): o Gmail que envia o e-mail do
                  pedido e o código de login. Nascida FECHADA como as demais;
                  com algo digitado e não salvo, o cabeçalho não fecha. */}
                      <SecaoColapsavel
                        id="secao-email-da-loja"
                        titulo="E-mail da loja"
                        subtitulo="O Gmail que envia os e-mails do pedido aos seus clientes"
                        icone={Mail}
                        comPendencia={emailPendente}
                        abrirGatilho={abrirEmailGatilho}
                      >
                        <LimiteDePedaco pedacos={[EmailDaLojaSection]}>
                          <Suspense
                            fallback={
                              <p className="text-sm text-zinc-400">
                                Carregando E-mail da loja…
                              </p>
                            }
                          >
                            <EmailDaLojaSection
                              onDirtyMudou={setEmailPendente}
                            />
                          </Suspense>
                        </LimiteDePedaco>
                      </SecaoColapsavel>
                      {/* Pedidos de privacidade dos clientes (14/10/2026, LGPD): a
                  cliente pede, pelo app, a exclusão da conta ou a correção do
                  e-mail; a loja atende à mão e marca aqui. SEM botão de apagar.
                  Nascida FECHADA; com nota digitada e não salva, não fecha. */}
                      <SecaoColapsavel
                        id="secao-privacidade-dos-clientes"
                        abrirGatilho={abrirPrivacidadeGatilho}
                        titulo="Pedidos de privacidade dos clientes"
                        subtitulo="Exclusão de conta e correção de e-mail pedidas pelo app"
                        icone={ShieldCheck}
                        comPendencia={privacidadePendente}
                      >
                        <LimiteDePedaco
                          pedacos={[PrivacidadeDosClientesSection]}
                        >
                          <Suspense
                            fallback={
                              <p className="text-sm text-zinc-400">
                                Carregando os pedidos…
                              </p>
                            }
                          >
                            <PrivacidadeDosClientesSection
                              onNavigate={onNavigate}
                              onDirtyMudou={setPrivacidadePendente}
                            />
                          </Suspense>
                        </LimiteDePedaco>
                      </SecaoColapsavel>
                    </GrupoDeAjustes>

                    {/* Aparência do app: Banners e Vitrines — só portas. */}
                    <GrupoDeAjustes
                      desktop={desktop}
                      selecionada={grupoSelecionado === "aparencia"}
                      chave="aparencia"
                      onNavigate={onNavigate}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                    >
                      {/* Cores do PRÓPRIO painel (Escuro, Claro, Confortável), só
                  neste aparelho: não mexe na vitrine dos clientes. */}
                      <SecaoColapsavel
                        titulo="Aparência do painel"
                        subtitulo="Escuro, claro ou confortável, só neste aparelho"
                        icone={Palette}
                      >
                        <AparenciaDoPainel />
                      </SecaoColapsavel>
                    </GrupoDeAjustes>

                    {/* Entrega e frete: só a PORTA para a tela de Frete e o
                subtítulo do grupo (H5, painel simples, 09/10/2026). As
                Transportadoras e as Consultas de frete, que moravam aqui em
                acordeões, foram para a tela de Frete — o frete mora num lugar
                só. */}
                    <GrupoDeAjustes
                      desktop={desktop}
                      selecionada={grupoSelecionado === "entrega"}
                      chave="entrega"
                      onNavigate={onNavigate}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                    />

                    {/* ── Pagamentos (peça 20, pedido do dono 14/09 por voz): o
                lojista cadastra as chaves do Mercado Pago dele — guia com
                prompt pronto para o agente de IA do app do MP, salvar e
                testar conexão ali mesmo. Desde a mp-9 o que Salvar, Testar,
                Pausar e Retomar gravam volta por `onPixAlternado` para o
                subtítulo deste grupo e para o termômetro — era a mesma tela
                contando dois estados do dinheiro. Nascida FECHADA como as
                demais: ajuste feito uma vez. */}
                    <GrupoDeAjustes
                      desktop={desktop}
                      selecionada={grupoSelecionado === "pagamentos"}
                      chave="pagamentos"
                      comPendencia={
                        pagamentosPendente || formasPagamentoPendente
                      }
                      abrirGatilho={
                        abrirPagamentosGatilho + abrirMercadoPagoGatilho
                      }
                      onNavigate={onNavigate}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                    >
                      {/* Mesmos sinais dos controles, só leitura. O cartão depende
                  também da liberação do pagamento pelo app, como no checkout. */}
                      <StatusPagamentoPix
                        ligado={pixLigado}
                        chaveOk={pixChaveOk}
                        pagamentoConfirmado={config.pagamentoConfirmado}
                      />
                      <StatusPagamentoCartao
                        ligado={pixLigado && cartaoLigado}
                        chaveOk={pixChaveOk}
                        estado={estadoDoCartao}
                      />

                      {/* FORMAS DE PAGAMENTO POR LOJA (25/09/2026, migration
                  20261174000000): ANTES do Mercado Pago (pedido explícito do
                  brief) — a lojista decide primeiro O QUE aceita na
                  entrega/retirada, e só depois mexe nas credenciais do
                  pagamento pelo app. Nascida FECHADA como as demais. */}
                      <SecaoColapsavel
                        titulo="Formas de pagamento"
                        aoAbrir={relerRecebimentos}
                        abrirGatilho={abrirPagamentosGatilho}
                        subtitulo={
                          config.pagamentoConfirmado === false
                            ? "Ainda não confirmado"
                            : `${formasNaEntrega.length} na entrega`
                        }
                        icone={Banknote}
                        comPendencia={formasPagamentoPendente}
                      >
                        <FormasDePagamentoSection
                          cartaoPeloApp={controlesDoCartao}
                          formasNaEntrega={formasNaEntrega}
                          pixLigado={pixLigado}
                          pixChaveOk={pixChaveOk}
                          isOffline={isOffline}
                          updateConfig={updateConfig}
                          onDirtyMudou={registrarGravacaoDePagamento}
                          somenteLeitura={configFalhou}
                          pagamentoConfirmado={config.pagamentoConfirmado}
                          onAbrirMercadoPago={() => {
                            setAbrirMercadoPagoGatilho((n) => n + 1);
                            // "Configurar credenciais" cai direto nos campos das
                            // chaves (Avançado + Suas chaves abertos).
                            setAbrirChavesGatilho((n) => n + 1);
                          }}
                        />
                      </SecaoColapsavel>

                      <SecaoColapsavel
                        titulo="Mercado Pago"
                        subtitulo="Chaves do seu Mercado Pago no app"
                        icone={IconeMercadoPago}
                        comPendencia={pagamentosPendente}
                        abrirGatilho={abrirMercadoPagoGatilho}
                      >
                        <LimiteDePedaco pedacos={[MercadoPagoSection]}>
                          <Suspense
                            fallback={
                              <p className="text-sm text-zinc-400">
                                Carregando Mercado Pago…
                              </p>
                            }
                          >
                            <MercadoPagoSection
                              onDirtyMudou={setPagamentosPendente}
                              abrirChavesGatilho={abrirChavesGatilho}
                              transportadoraVende={transportadoraVende}
                              onPixAlternado={(ligado, chaveNaLoja) => {
                                // A tela de Frete, Ajustes e Início assinam o
                                // mesmo eco compartilhado (`pagamento-pelo-app-no-painel`):
                                // `chaveNaLoja` só vem preenchido no eco do `ler`
                                // (mp-10); em `ligar_pix`/`salvar` (mp-8), a edge
                                // só acende com a chave publicada junto.
                                publicarPagamentoPeloApp(
                                  ligado,
                                  chaveNaLoja !== undefined
                                    ? chaveNaLoja
                                    : ligado
                                      ? true
                                      : undefined,
                                );
                              }}
                            />
                          </Suspense>
                        </LimiteDePedaco>
                      </SecaoColapsavel>
                    </GrupoDeAjustes>

                    {/* ── Regras de troca e devolução (antes "Pós-venda"; plano 2026-09-26, seção "Devoluções"; P3 do
                AGENTS.md): a política de trocas e devoluções de CADA loja —
                prazos (com os mínimos da lei), formas de devolver e o texto
                que o cliente lê. Nascida FECHADA como as demais. */}
                    <GrupoDeAjustes
                      desktop={desktop}
                      selecionada={grupoSelecionado === "devolucao"}
                      chave="devolucao"
                      comPendencia={politicaDevolucaoPendente}
                      onNavigate={onNavigate}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                    >
                      {(aberta) => (
                        <SecaoColapsavel
                          abrirGatilho={aberta ? 1 : 0}
                          titulo="Trocas e devoluções"
                          subtitulo="Prazos, formas de devolver e a política da loja"
                          icone={RotateCcw}
                          comPendencia={politicaDevolucaoPendente}
                        >
                          <PoliticaDeDevolucaoSection
                            ativa={active !== false && aberta}
                            isOffline={isOffline}
                            onDirtyMudou={setPoliticaDevolucaoPendente}
                          />
                        </SecaoColapsavel>
                      )}
                    </GrupoDeAjustes>

                    {/*
              A porta "Avisar clientes" morou AQUI de 24/08 a 30/08/2026 e
              SAIU por decisão do Gabriel: o lugar dela é a tela de Clientes
              (hoje o `AtalhosDaAba` de Clientes). O motivo que a trouxe para cá em 24/08 (zero
              portas visíveis para `admin-push` no celular) já não existe: o
              sino parou de escolher destino. O Voltar de `admin-push`
              continua sensível à origem (pai-da-tela-do-admin).
            */}

                    {/* ── PORÃO: consulta rara e técnica, no pé da tela ── */}
                    <GrupoDeAjustes
                      desktop={desktop}
                      selecionada={grupoSelecionado === "ferramentas"}
                      chave="ferramentas"
                      subtituloExtra={`Conexão · ${isOffline ? "Indisponível" : "Conectada"}`}
                      onNavigate={onNavigate}
                      subtitulos={subtitulosCom(cartaoConfirmado)}
                    >
                      {(aberta) => (
                        <>
                          <p className="text-xs text-zinc-400">
                            Conexão · {isOffline ? "Indisponível" : "Conectada"}
                          </p>
                          {/* Status de funcionamento — COLAPSADA por padrão (pedido do
                  Gabriel, 02/09: status é consulta rara, não porta de
                  trabalho; a tela abre mostrando o que o lojista edita).
                  Desde H6 mostra só a conexão; o PIX é um atalho para o
                  termômetro de Pagamentos (um status do PIX só). */}
                          <SecaoColapsavel
                            titulo="Minha loja está no ar?"
                            abrirGatilho={aberta ? 1 : 0}
                            subtitulo="A conexão deste aparelho com a loja"
                            icone={Activity}
                          >
                            <div className="space-y-3">
                              <ConnectionDiagnosticsSection />
                              <button
                                type="button"
                                onClick={irParaOPixEmPagamentos}
                                className="flex min-h-11 w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-solid border-admin-border bg-admin-raised p-3 text-left text-xs text-zinc-300"
                              >
                                <span>
                                  O estado do PIX pelo app fica no topo de
                                  Pagamentos.
                                </span>
                                <span className="flex shrink-0 items-center gap-1 text-sky-300">
                                  Ver o PIX em Pagamentos
                                  <ChevronRight
                                    aria-hidden="true"
                                    className="size-3.5"
                                  />
                                </span>
                              </button>
                            </div>
                          </SecaoColapsavel>
                        </>
                      )}
                    </GrupoDeAjustes>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHelpModal(true)}
                  className="ajustes-ajuda-do-rodape flex min-h-11 w-full min-w-11 items-center justify-between gap-3 py-4 text-left text-xs text-zinc-300 2xl:col-span-2"
                >
                  Guia de Configurações e Ajuda{" "}
                  <HelpCircle aria-hidden="true" className="size-5 shrink-0" />
                </button>
              </>
            )}
          </CartaoPeloAppBloco>
        )}
      </div>

      {/* Modal de Ajuda — mapa atualizado ao desenho SALÃO+PORÃO */}
      <AdminHelpModal
        fecharAoVoltar
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Guia de Configurações do Sistema"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-zinc-400">
            Esta tela reúne o que a sua loja precisa, nestes grupos:{" "}
            {GRUPOS_DE_AJUSTES.map((g) => g.titulo).join(", ")}. Sob o título de
            cada grupo uma linha diz como ele está (por exemplo, o que falta
            preencher em Minha loja), com o que já está salvo. Cada seção abre
            com um clique.
          </p>

          {GRUPOS_DE_AJUSTES.map((grupo) => (
            <div key={grupo.chave} className="space-y-3">
              <h4 className="border-l-2 border-sky-400 pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400">
                {grupo.titulo}
              </h4>
              <p className="rounded-2xl border border-admin-border bg-zinc-900/40 p-4 text-xs text-zinc-400">
                {grupo.ajuda}
              </p>
            </div>
          ))}
        </div>
      </AdminHelpModal>
    </div>
  );
});
