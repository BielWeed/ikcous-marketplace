import { LazyImage } from "@/components/LazyImage";
import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { PerguntaDeDescarte } from "@/components/admin/atendimento/PerguntaDeDescarte";
import { CamposDeTextoDoBanner } from "@/components/admin/banners/CamposDeTextoDoBanner";
import { CriarBannerComIa } from "@/components/admin/banners/CriarBannerComIa";
import { EscolherCriacaoDoBanner } from "@/components/admin/banners/EscolherCriacaoDoBanner";
import { GaleriaDeBanners } from "@/components/admin/banners/GaleriaDeBanners";
import { PreviaImagemPropria } from "@/components/admin/banners/PreviaImagemPropria";
import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { conterTabNoDialogo } from "@/components/admin/primitivos/conterTabNoDialogo";
import { CampoDeEscolha } from "@/components/admin/primitivos/lista-de-escolha/CampoDeEscolha";
import { RascunhosBufferizados } from "@/components/admin/rascunhos-bufferizados";
import { useAjustesDesktop } from "@/components/admin/settings/NavegacaoDeAjustes";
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
import { Button } from "@/components/ui/button";
import { BannerPronto } from "@/components/ui/custom/BannerPronto";
import { ImageAdjuster } from "@/components/ui/custom/ImageAdjuster";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { modeloDoBanner } from "@/lib/banner-modelos";
import {
  type CampoDeImagemDoBanner,
  imagemDoBannerEmUso,
} from "@/lib/imagens-do-banner";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { branding } from "@/config/branding";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useBanners } from "@/hooks/useBanners";
import {
  toqueAtravessouJanela,
  useAvisarQueFechou,
  useCarenciaDeToque,
} from "@/hooks/useCarenciaDeToque";
import { useCategories } from "@/hooks/useCategories";
import { useDiaDeSaoPaulo } from "@/hooks/useDiaDeSaoPaulo";
import { useFocoAposExcluir } from "@/hooks/useFocoAposExcluir";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useProducts } from "@/hooks/useProducts";
import { useProdutosExcluidosDosBanners } from "@/hooks/useProdutosExcluidosDosBanners";
import { useScrollRestoration } from "@/hooks/useScrollRestoration";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { arquivoDaImagemRecortada } from "@/lib/arquivo-da-imagem-recortada";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  CORES_DO_MODELO,
  INFO_DOS_MODELOS,
  templateTypeDoModelo,
} from "@/lib/catalogo-de-banners";
import { cortarTexto } from "@/lib/cortar-texto";
import { dataNoFusoDaLoja, formatarDataHoraBrasilia } from "@/lib/data-da-loja";
import {
  MENSAGEM_FIM_ANTES_DO_INICIO,
  campoDoBannerDoInstante,
  estaNoAr,
  fimDoBannerEmTexto,
  instanteDoCampoDoBanner,
  mensagemDataMudouEmOutroAparelho,
  periodoDoAtalhoDoBanner,
  problemaDasDatas,
} from "@/lib/datas-do-banner";
import {
  LINK_DA_PAGINA_DA_LOJA,
  destinoDoBanner,
} from "@/lib/destino-do-banner";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { chaveDoUsuario } from "@/lib/fila-offline-por-usuario";
import { soFotosReais } from "@/lib/foto-do-produto";
import { gerarPiramide } from "@/lib/gerar-piramide";
import {
  AVISO_DE_LINK_RECUSADO,
  avisoDoLinkDigitado,
  linkDaCategoria,
  linkDoBannerParaSalvar,
} from "@/lib/link-do-banner-no-painel";
import {
  gravarModoDoEditor,
  lerModoDoEditor,
  modoAoAbrirOBanner,
} from "@/lib/modo-do-editor-de-banner";
import { normalizarParaBusca } from "@/lib/normalizar-para-busca";
import {
  EVENTO_NOVO_BANNER,
  consumirPedidoDeNovoBanner,
  pedirNovoBanner,
} from "@/lib/novo-banner-pendente";
import {
  ehConsultaSemResposta,
  ehGravacaoIncerta,
} from "@/lib/prazo-da-requisicao";
import {
  type PrecoAnunciadoVelho,
  precoAnunciadoVelho,
} from "@/lib/preco-anunciado-no-banner";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import {
  AVISO_BANNER_ALTERADO_DEPOIS,
  type RascunhoDoBanner,
  bannerMudouDepoisDoRascunho,
  baseDoRascunho,
  descartarRascunhoDoBanner,
  rascunhoSobreOBannerDeHoje,
  situacaoDoRascunhoDoBanner,
} from "@/lib/rascunho-do-banner";
import {
  comTipoDaExtensao,
  ehHeic,
  prepararFoto,
  recusaDeFoto,
} from "@/lib/recusa-de-foto";
import { distanciaCurta } from "@/lib/tempo-relativo";
import { cn, formatCurrency, reaisComEspacoComum } from "@/lib/utils";
import { gerarUuidV4, lerUuidValido } from "@/lib/uuid-v4";
import type { Banner, View } from "@/types";
import { camposQueMudaram } from "@/utils/campos-mexidos-do-produto";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import { AnimatePresence } from "framer-motion";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Edit,
  ExternalLink,
  HelpCircle,
  Layout,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Trash,
} from "lucide-react";
import {
  type ChangeEvent,
  type ComponentProps,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import "./portas-de-ajustes-desktop.css";
import "./banners-desktop.css";

type ContextoDoRecorteDoBanner = {
  campo: CampoDeImagemDoBanner;
  geracao: number;
};

const ORDEM_MAXIMA_DO_BANNER = 9999;
// Marcador do editor: o navegador expõe "" tanto ao apagar quanto ao digitar pela metade.
const DATA_INCOMPLETA = "data-incompleta";
const MENSAGEM_DATA_INCOMPLETA =
  "Data incompleta. Termine de digitar a data ou apague o campo.";

const AVISO_DE_ORDEM_RECUSADA = `A ordem de exibição precisa ser um número inteiro de 1 a ${ORDEM_MAXIMA_DO_BANNER}.`;

/** Apaga o rascunho do banner. Nunca lança: navegador com "bloquear dados de
 * sites" faz o próprio acesso ao `localStorage` lançar, e apagar o rascunho
 * não pode virar erro de quem acabou de salvar. */
function apagarRascunhoDoBanner(chave: string): void {
  try {
    localStorage.removeItem(chave);
  } catch (erro) {
    console.warn("[AdminBannersView] Não consegui apagar o rascunho:", erro);
  }
}

const getLuminance = (hex: string): number => {
  if (!hex) return 0;
  const c = hex.replace("#", "");
  if (c.length !== 3 && c.length !== 6) return 0;
  let hexColor = c;
  if (c.length === 3) {
    hexColor = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
  }
  const r = Number.parseInt(hexColor.substring(0, 2), 16) / 255;
  const g = Number.parseInt(hexColor.substring(2, 4), 16) / 255;
  const b = Number.parseInt(hexColor.substring(4, 6), 16) / 255;
  const a = [r, g, b].map((v) => {
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};

const blendColors = (
  color1: string,
  color2: string,
  weight: number,
): string => {
  const c1 = (color1 || "#FFFFFF").replace("#", "");
  const c2 = (color2 || "#000000").replace("#", "");

  const hex1 =
    c1.length === 3 ? c1[0] + c1[0] + c1[1] + c1[1] + c1[2] + c1[2] : c1;
  const hex2 =
    c2.length === 3 ? c2[0] + c2[0] + c2[1] + c2[1] + c2[2] + c2[2] : c2;

  const r1 = Number.parseInt(hex1.substring(0, 2), 16) || 255;
  const g1 = Number.parseInt(hex1.substring(2, 4), 16) || 255;
  const b1 = Number.parseInt(hex1.substring(4, 6), 16) || 255;

  const r2 = Number.parseInt(hex2.substring(0, 2), 16) || 0;
  const g2 = Number.parseInt(hex2.substring(2, 4), 16) || 0;
  const b2 = Number.parseInt(hex2.substring(4, 6), 16) || 0;

  const r = Math.round(r1 * (1 - weight) + r2 * weight);
  const g = Math.round(g1 * (1 - weight) + g2 * weight);
  const b = Math.round(b1 * (1 - weight) + b2 * weight);

  const toHex = (n: number) =>
    Math.min(255, Math.max(0, n)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

const getContrastRatio = (color1: string, color2: string): number => {
  const l1 = getLuminance(color1);
  const l2 = getLuminance(color2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
};

const analyzeImageBrightness = (url: string): Promise<"light" | "dark"> => {
  return new Promise((resolve) => {
    if (!url) {
      resolve("dark");
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve("dark");
          return;
        }
        canvas.width = 30;
        canvas.height = 30;
        ctx.drawImage(img, 0, 0, 30, 30);
        const imgData = ctx.getImageData(0, 0, 30, 30);
        const data = imgData.data;
        let totalLuminance = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 50) continue;
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          totalLuminance += lum;
          count++;
        }
        if (count === 0) {
          resolve("dark");
          return;
        }
        const avgLuminance = totalLuminance / count;
        resolve(avgLuminance > 0.5 ? "light" : "dark");
      } catch (err) {
        console.warn("CORS or canvas issue during brightness analysis:", err);
        resolve("dark");
      }
    };
    img.onerror = () => {
      resolve("dark");
    };
    img.src = url;
  });
};

const extractImageColors = (url: string): Promise<string[]> => {
  return new Promise((resolve) => {
    if (!url) {
      resolve([]);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve([]);
          return;
        }
        canvas.width = 30;
        canvas.height = 30;
        ctx.drawImage(img, 0, 0, 30, 30);
        const imgData = ctx.getImageData(0, 0, 30, 30);
        const data = imgData.data;

        const colorCounts: { [hex: string]: number } = {};
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 150) continue;

          const qr = Math.round(r / 24) * 24;
          const qg = Math.round(g / 24) * 24;
          const qb = Math.round(b / 24) * 24;

          const toHex = (n: number) =>
            Math.min(255, Math.max(0, n)).toString(16).padStart(2, "0");
          const hex = `#${toHex(qr)}${toHex(qg)}${toHex(qb)}`.toUpperCase();
          colorCounts[hex] = (colorCounts[hex] || 0) + 1;
        }

        const sortedColors = Object.keys(colorCounts)
          .map((hex) => ({ hex, count: colorCounts[hex] }))
          .sort((a, b) => b.count - a.count);

        const resultColors: string[] = [];

        const getDistance = (c1: string, c2: string) => {
          const r1 = Number.parseInt(c1.substring(1, 3), 16);
          const g1 = Number.parseInt(c1.substring(3, 5), 16);
          const b1 = Number.parseInt(c1.substring(5, 7), 16);
          const r2 = Number.parseInt(c2.substring(1, 3), 16);
          const g2 = Number.parseInt(c2.substring(3, 5), 16);
          const b2 = Number.parseInt(c2.substring(5, 7), 16);
          return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
        };

        for (const item of sortedColors) {
          if (resultColors.length >= 6) break;
          const isDistinct = resultColors.every(
            (c) => getDistance(c, item.hex) > 50,
          );
          if (isDistinct) {
            resultColors.push(item.hex);
          }
        }

        if (resultColors.length < 4) {
          for (const item of sortedColors) {
            if (resultColors.length >= 6) break;
            if (!resultColors.includes(item.hex)) {
              resultColors.push(item.hex);
            }
          }
        }

        resolve(resultColors);
      } catch (err) {
        console.warn("Error extracting image colors:", err);
        resolve([]);
      }
    };
    img.onerror = () => {
      resolve([]);
    };
    img.src = url;
  });
};

interface AdminBannersViewProps {
  onNavigate: (view: View) => void;
  active?: boolean;
  onSetDirty?: (dirty: boolean) => void;
  onSetBackOverride?: (fn: (() => void) | null) => void;
}

type CategoriaDaSituacaoDoBanner =
  | "active"
  | "paused"
  | "scheduled"
  | "expired";

// ── Redesenho do gerenciador (peça 23): situação em UMA linha por banner ──
// Mesmos dados de antes (active/startDate/endDate + distanciaCurta),
// só que em vez de espalhar badges empilhadas, cada card mostra um ponto
// colorido e uma frase: "qual banner está onde e ligado ou não" em 1 olhar.
// O filtro da lista e o cartão usam esta MESMA classificação: nunca divergem.
const situacaoDoBanner = (
  banner: Banner,
  agora: Date = new Date(),
): {
  categoria: CategoriaDaSituacaoDoBanner;
  rotulo: string;
  ponto: string;
  texto: string;
} => {
  if (!banner.active) {
    return {
      categoria: "paused",
      rotulo: "Pausado",
      ponto: "bg-zinc-500",
      texto: "text-zinc-400",
    };
  }
  const problema = problemaDasDatas(banner.startDate, banner.endDate, agora);
  if (problema === "fim-antes-do-inicio") {
    return {
      categoria: "expired",
      rotulo: "Datas inválidas — ajuste o período",
      ponto: "bg-rose-400",
      texto: "text-rose-400",
    };
  }
  if (problema === "fim-ja-passou") {
    return {
      categoria: "expired",
      rotulo: `Expirado — saiu do ar ${distanciaCurta(banner.endDate)}`,
      ponto: "bg-rose-400",
      texto: "text-rose-400",
    };
  }
  if (banner.startDate && new Date(banner.startDate) > agora) {
    return {
      categoria: "scheduled",
      rotulo: `Agendado — entra no ar ${distanciaCurta(banner.startDate)}`,
      ponto: "bg-amber-400",
      texto: "text-amber-400",
    };
  }
  if (banner.endDate) {
    return {
      categoria: "active",
      rotulo: `No ar — expira ${distanciaCurta(banner.endDate)}`,
      ponto: "bg-emerald-400",
      texto: "text-emerald-400",
    };
  }
  if (banner.startDate) {
    return {
      categoria: "active",
      rotulo: `No ar — começou ${distanciaCurta(banner.startDate)}`,
      ponto: "bg-emerald-400",
      texto: "text-emerald-400",
    };
  }
  return {
    categoria: "active",
    rotulo: "No ar",
    ponto: "bg-emerald-400",
    texto: "text-emerald-400",
  };
};

interface ControleAtivo {
  id: string;
  type: "up" | "down" | "toggle" | "delete";
}

// Mesmo prazo do envio de fotos da tela de produtos: sem ele, em rede ruim o
// "Enviando..." girava para sempre e o campo de imagem ficava preso.
const PRAZO_DO_ENVIO_MS = 90_000;
const MENSAGEM_ENVIO_DEMOROU = "Demorou demais, tente de novo";
const MENSAGEM_FOTO_ILEGIVEL =
  "Não conseguimos abrir a foto. Salve como JPG ou PNG e tente de novo.";

// Produto pausado: a página do produto não abre e a cliente cai na Home com
// "Este produto não está mais disponível". O painel avisa para o lojista
// pausar o banner junto ou trocar o produto.
const AVISO_PRODUTO_PAUSADO =
  "Este produto está pausado: o toque no banner leva à Home";
// Produto excluído: mesmo destino (a Home), e o produto não volta sozinho.
// Só aparece quando o banco CONFIRMA a exclusão. O painel não desliga nem
// apaga o banner: quem decide é a lojista.
const AVISO_PRODUTO_EXCLUIDO =
  "O produto deste banner foi excluído: o toque no banner leva à Home";
// Preço velho: o texto congelou o preço de quando o produto foi escolhido e a
// promoção acabou (oferta anunciada, CDC art. 30). O painel avisa; o texto é
// da lojista e não se reescreve sozinho.
const avisoDePrecoVelho = (velho: PrecoAnunciadoVelho) => {
  const anunciado =
    velho.tipo === "preco"
      ? reaisComEspacoComum(velho.citado)
      : `${String(velho.citado).replace(".", ",")}% OFF`;
  const agora =
    velho.tipo === "preco"
      ? `o produto custa ${velho.aPartirDe ? "a partir de " : ""}${reaisComEspacoComum(velho.atual)} agora`
      : velho.atual > 0
        ? `o desconto do produto é ${velho.atual}% agora`
        : "o produto está sem desconto agora";
  return `Este banner anuncia ${anunciado}, mas ${agora}. Atualize o texto ou desligue o banner.`;
};

/** O prefixo da frase de preço do banner: o mesmo no subtítulo automático e na sugestão. */
const prefixoDoPreco = (vitrine: { aPartirDe: boolean }) =>
  vitrine.aPartirDe ? "A partir de" : "Por apenas";

/** O id do produto quando o destino do banner é da própria loja. */
function idDoProdutoDoLink(link: string | null | undefined): string | null {
  const destino = destinoDoBanner(link);
  if (!destino) return null;
  try {
    const url = new URL(destino, window.location.origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.host !== window.location.host) return null;
    if (url.pathname !== "/product-detail") return null;
    return url.searchParams.get("id") || null;
  } catch {
    return null;
  }
}

interface CartaoDoBannerProps {
  readonly banner: Banner;
  /** O produto do link está pausado (só quando a lista o achou pausado). */
  readonly produtoPausado: boolean;
  /** O banco confirmou que o produto do link foi excluído. */
  readonly produtoExcluido: boolean;
  /** O texto anuncia um valor que o produto não pratica mais (`null` = bate). */
  readonly avisoDePreco: string | null;
  /** Rótulo curto da posição (mostrado só quando a lista mistura setores). */
  readonly posicaoCurta: string | null;
  readonly indice: number;
  readonly total: number;
  readonly detalhado: boolean;
  readonly reordenacaoFiltrada: boolean;
  readonly isProcessing: boolean;
  readonly isOffline: boolean;
  readonly activeAction: ControleAtivo | null;
  readonly onMover: (banner: Banner, direcao: "up" | "down") => void;
  readonly onAlternar: (banner: Banner) => void;
  readonly onEditar: (banner: Banner) => void;
  readonly onExcluir: (id: string, imageUrl: string) => void;
  /** `useCarenciaDeToque` da lista: o banner que subiu espera um instante. */
  readonly toqueCedo: ReturnType<typeof useCarenciaDeToque>;
}

function InterruptorDoBanner({
  id,
  aoTocar,
  ...props
}: ComponentProps<typeof Switch> & {
  id: string;
  /** Só no cartão da lista; as chaves do editor não gravam sozinhas. */
  aoTocar?: (evento: Parameters<typeof toqueAtravessouJanela>[0]) => void;
}) {
  return (
    <label
      htmlFor={id}
      // Na captura: vale para o toque na chave e na área em volta dela, antes
      // de o Radix (ou o rótulo) alternar.
      onClickCapture={aoTocar}
      className="flex size-11 shrink-0 cursor-pointer items-center justify-center"
    >
      <Switch {...props} id={id} className={CHAVE_DO_PAINEL} />
    </label>
  );
}

const CartaoDoBanner = memo(function CartaoDoBanner({
  banner,
  produtoPausado,
  produtoExcluido,
  avisoDePreco,
  posicaoCurta,
  indice,
  total,
  detalhado,
  reordenacaoFiltrada,
  isProcessing,
  isOffline,
  activeAction,
  onMover,
  onAlternar,
  onEditar,
  onExcluir,
  toqueCedo,
}: CartaoDoBannerProps) {
  const toqueForaDeHora = (
    evento: Parameters<typeof toqueAtravessouJanela>[0],
  ) => toqueAtravessouJanela(evento) || toqueCedo(evento);
  const setaAcionada = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (isProcessing || !setaAcionada.current) return;
    const seta = setaAcionada.current;
    setaAcionada.current = null;
    if (
      document.activeElement === document.body ||
      document.activeElement === seta
    )
      seta.focus();
  }, [isProcessing, indice]);
  const situacao = situacaoDoBanner(banner);
  const ocupado = activeAction?.id === banner.id;

  return (
    <div
      data-ajuste-banner-cartao={detalhado ? "detalhado" : "compacto"}
      className={cn(
        "group relative w-full max-w-full overflow-hidden rounded-2xl border border-admin-border bg-admin-surface transition-colors duration-300 hover:border-white/[0.12] hover:bg-admin-raised",
        !banner.active && "bg-admin-bg",
      )}
    >
      <div
        className={cn("flex w-full flex-col gap-3 p-3", detalhado && "sm:p-4")}
      >
        {/* Conteúdo: miniatura + título + situação + rota.
            No detalhado abaixo de sm, empilha (imagem em cima) — com w-full +
            shrink-0 numa linha horizontal, a miniatura consumiria a largura
            inteira e espremeria o texto até sumir atrás do overflow-hidden. */}
        <div
          className={cn(
            "flex min-w-0 items-center gap-3",
            detalhado && "flex-col items-stretch sm:flex-row sm:items-center",
          )}
        >
          <div
            data-ajuste-banner-miniatura=""
            className={cn(
              "relative shrink-0 overflow-hidden rounded-xl border border-admin-border bg-zinc-900",
              detalhado
                ? "aspect-[2/1] w-full sm:w-44 lg:w-64 xl:w-80"
                : "aspect-[2/1] w-28 sm:w-32",
              !banner.active && "opacity-70 grayscale",
            )}
          >
            {modeloDoBanner(banner.templateType) ? (
              <BannerPronto banner={banner} />
            ) : (
              <LazyImage
                src={banner.imageUrl}
                alt={banner.title || "Banner"}
                className="size-full object-cover"
              />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 items-baseline gap-2">
              <h3
                className={cn(
                  "min-w-0 max-w-full truncate font-semibold",
                  banner.active ? "text-white" : "text-zinc-400",
                  detalhado ? "text-sm sm:text-base" : "text-sm",
                )}
              >
                {banner.title || "Campanha sem Título"}
              </h3>
              <span className="shrink-0 font-mono text-[11px] text-zinc-400">
                #{banner.order}
              </span>
              {posicaoCurta && (
                <span className="hidden shrink-0 text-[11px] text-zinc-400 sm:inline">
                  · {posicaoCurta}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11px]">
              <span
                className={cn("size-1.5 shrink-0 rounded-full", situacao.ponto)}
              />
              <span
                className={cn("min-w-0 truncate font-medium", situacao.texto)}
              >
                {situacao.rotulo}
              </span>
            </div>

            {banner.active && !banner.desktopImageUrl && (
              <p className="text-[11px] font-medium text-amber-400">
                Sem imagem para o computador
              </p>
            )}

            {banner.link && (
              <div className="flex min-w-0 items-center gap-1 font-mono text-[11px] text-zinc-400">
                <ExternalLink className="size-2.5 shrink-0" />
                <span className="min-w-0 truncate">{banner.link}</span>
              </div>
            )}

            {produtoExcluido ? (
              <p className="text-[11px] font-medium text-amber-400">
                {AVISO_PRODUTO_EXCLUIDO}
              </p>
            ) : (
              produtoPausado && (
                <p className="text-[11px] font-medium text-amber-400">
                  {AVISO_PRODUTO_PAUSADO}
                </p>
              )
            )}

            {avisoDePreco && (
              <p className="text-[11px] font-medium text-amber-400">
                {avisoDePreco}
              </p>
            )}

            {banner.startDate &&
              banner.endDate &&
              banner.active &&
              (() => {
                const agora = new Date();
                const inicio = new Date(banner.startDate!);
                const fim = new Date(banner.endDate!);
                if (agora < inicio || agora > fim) return null;
                const totalMs = fim.getTime() - inicio.getTime();
                if (totalMs <= 0) return null;
                const decorrido = agora.getTime() - inicio.getTime();
                const pct = Math.min(
                  100,
                  Math.max(0, (decorrido / totalMs) * 100),
                );
                return (
                  <div className="flex items-center gap-2 pt-0.5">
                    <div className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/5">
                      <div
                        className="h-full rounded-full bg-emerald-400/80"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-zinc-400">
                      {Math.round(pct)}%
                    </span>
                  </div>
                );
              })()}
          </div>
        </div>

        {/* Controles: ordem · exibir · editar · excluir */}
        <div
          data-ajuste-banner-acoes=""
          className="flex flex-wrap items-center justify-between gap-2 border-t border-admin-border pt-2.5"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center rounded-lg border border-admin-border bg-admin-raised p-0.5">
              <button
                onClick={(evento) => {
                  if (toqueForaDeHora(evento)) return;
                  if (
                    !reordenacaoFiltrada &&
                    indice > 0 &&
                    !isProcessing &&
                    !isOffline
                  ) {
                    if (document.activeElement === evento.currentTarget)
                      setaAcionada.current = evento.currentTarget;
                    onMover(banner, "up");
                  }
                }}
                aria-label={`Subir banner ${banner.title || "sem título"}`}
                aria-disabled={
                  reordenacaoFiltrada ||
                  indice === 0 ||
                  isProcessing ||
                  isOffline
                }
                className="flex size-11 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/5 hover:text-white aria-disabled:opacity-25 aria-disabled:hover:bg-transparent"
                title={
                  reordenacaoFiltrada
                    ? "Limpe o filtro para reordenar"
                    : "Mover para cima"
                }
              >
                {ocupado && activeAction?.type === "up" ? (
                  <Loader2 className="size-4 motion-safe:animate-spin text-zinc-200" />
                ) : (
                  <ArrowUp className="size-4" />
                )}
              </button>
              <button
                onClick={(evento) => {
                  if (toqueForaDeHora(evento)) return;
                  if (
                    !reordenacaoFiltrada &&
                    indice < total - 1 &&
                    !isProcessing &&
                    !isOffline
                  ) {
                    if (document.activeElement === evento.currentTarget)
                      setaAcionada.current = evento.currentTarget;
                    onMover(banner, "down");
                  }
                }}
                aria-label={`Descer banner ${banner.title || "sem título"}`}
                aria-disabled={
                  reordenacaoFiltrada ||
                  indice === total - 1 ||
                  isProcessing ||
                  isOffline
                }
                className="flex size-11 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/5 hover:text-white aria-disabled:opacity-25 aria-disabled:hover:bg-transparent"
                title={
                  reordenacaoFiltrada
                    ? "Limpe o filtro para reordenar"
                    : "Mover para baixo"
                }
              >
                {ocupado && activeAction?.type === "down" ? (
                  <Loader2 className="size-4 motion-safe:animate-spin text-zinc-200" />
                ) : (
                  <ArrowDown className="size-4" />
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5 rounded-lg border border-admin-border bg-admin-raised px-2 py-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Exibir
              </span>
              <InterruptorDoBanner
                id={`banner-card-active-${banner.id}`}
                checked={banner.active}
                aoTocar={toqueForaDeHora}
                onCheckedChange={() => onAlternar(banner)}
                disabled={isProcessing || isOffline}
                aria-label={`Exibir ${banner.title || "banner"}`}
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onEditar(banner)}
              disabled={isProcessing || isOffline}
              className="flex size-11 items-center justify-center rounded-lg border border-solid border-admin-border bg-admin-raised text-zinc-400 transition-colors hover:bg-white/5 hover:text-white disabled:pointer-events-none disabled:opacity-40"
              title="Editar"
              aria-label={`Editar banner ${banner.title || "sem título"}`}
            >
              <Edit className="size-4 text-zinc-200" />
            </button>
            <button
              onClick={() => onExcluir(banner.id, banner.imageUrl)}
              disabled={isProcessing || isOffline}
              className="flex size-11 items-center justify-center rounded-lg border border-solid border-rose-500/20 bg-rose-500/10 text-rose-400 transition-colors hover:bg-rose-500 hover:text-white disabled:pointer-events-none disabled:opacity-40"
              title="Excluir"
              aria-label={`Excluir banner ${banner.title || "sem título"}`}
            >
              {ocupado && activeAction?.type === "delete" ? (
                <Loader2 className="size-4 motion-safe:animate-spin" />
              ) : (
                <Trash className="size-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

// Fonte única do shape "banner vazio" (~20 campos), achado
// AdminBannersView-1198: o literal completo (title, imageUrl, link,
// position, active, order, subtitle, titleColor, ..., templateType,
// productId, startDate, endDate, showTextOverlay) era reescrito à mão no
// useState inicial do formData, nos dois "initial" de fallback
// (dirty-check e auto-save, byte-a-byte iguais) e nas duas ramificações de
// handleOpenDialog. Um campo novo que só entrasse em um desses blocos
// deixava o indicador de "alterações não salvas" ou o rascunho do
// auto-save sistematicamente errados, sem erro visível — agora os 5 pontos
// chamam esta função e só podem divergir editando ela.
// Exportada para o teste em
// tests/front/admin-banners-default-nao-diverge.test.tsx.
export const defaultBannerFor = (
  position: Banner["position"],
  order: number,
): Omit<Banner, "id"> => ({
  title: "",
  imageUrl: "",
  desktopImageUrl: null,
  link: "",
  position,
  active: true,
  order,
  subtitle: "",
  titleColor: "",
  subtitleColor: "",
  buttonText: "",
  buttonBgColor: "",
  buttonTextColor: "",
  fontFamily: "",
  overlayColor: "",
  overlayOpacity: 40,
  badgeText: "",
  templateType: "default",
  productId: "",
  startDate: null,
  endDate: null,
  showTextOverlay: true,
});

// Comparação campo a campo de formData contra o baseline do formulário.
// Mesmo achado AdminBannersView-1198: dirty-check e auto-save repetiam a
// MESMA comparação de ~20 campos palavra por palavra; agora os dois chamam
// esta função. Exportada pelo mesmo motivo de defaultBannerFor.
export const isBannerFormDirty = (
  formData: Partial<Banner>,
  initial: Banner,
): boolean =>
  (formData.title || "") !== (initial.title || "") ||
  (formData.imageUrl || "") !== (initial.imageUrl || "") ||
  (formData.desktopImageUrl || "") !== (initial.desktopImageUrl || "") ||
  (formData.link || "") !== (initial.link || "") ||
  formData.position !== initial.position ||
  formData.active !== initial.active ||
  Number(formData.order) !== Number(initial.order) ||
  (formData.subtitle || "") !== (initial.subtitle || "") ||
  (formData.titleColor || "") !== (initial.titleColor || "") ||
  (formData.subtitleColor || "") !== (initial.subtitleColor || "") ||
  (formData.buttonText || "") !== (initial.buttonText || "") ||
  (formData.buttonBgColor || "") !== (initial.buttonBgColor || "") ||
  (formData.buttonTextColor || "") !== (initial.buttonTextColor || "") ||
  (formData.fontFamily || "") !== (initial.fontFamily || "") ||
  (formData.overlayColor || "") !== (initial.overlayColor || "") ||
  Number(formData.overlayOpacity ?? 40) !==
    Number(initial.overlayOpacity ?? 40) ||
  (formData.badgeText || "") !== (initial.badgeText || "") ||
  (formData.templateType || "default") !==
    (initial.templateType || "default") ||
  (formData.productId || "") !== (initial.productId || "") ||
  formData.startDate !== initial.startDate ||
  formData.endDate !== initial.endDate ||
  (formData.showTextOverlay !== false) !== (initial.showTextOverlay !== false);

export const AdminBannersView = memo(function AdminBannersView({
  onNavigate: _onNavigate,
  active = true,
  onSetDirty,
  onSetBackOverride,
}: AdminBannersViewProps) {
  const {
    banners,
    isLoaded,
    uploadBannerImage,
    addBanner,
    updateBanner,
    deleteBanner,
    deleteStorageFile,
    reorderBanners,
    refreshBanners,
    lerBannerAtual,
    erroDeLeitura,
  } = useBanners(true);
  // "Tentar de novo" na lista que não carregou: segura o botão enquanto a
  // releitura roda, para a lojista não disparar várias seguidas.
  const [relendoBanners, setRelendoBanners] = useState(false);
  const tentarLerBannersDeNovo = async () => {
    setRelendoBanners(true);
    try {
      await refreshBanners(false, true);
    } finally {
      setRelendoBanners(false);
    }
  };
  const { products } = useProducts();
  // L10 — o rascunho do formulário é do USUÁRIO (`admin_banner_form_draft:<uid>`):
  // cada admin só lê, grava e apaga o dele. Sem uid não há chave, e a tela
  // não lê nem grava rascunho (nunca cai numa chave compartilhada).
  const { user } = useAuth();
  const chaveDoRascunho = user?.id
    ? chaveDoUsuario("admin_banner_form_draft", user.id)
    : null;
  const { categories } = useCategories();

  const desktop = useAjustesDesktop();
  const [opcoesDaListaAbertas, setOpcoesDaListaAbertas] = useState(false);
  const [searchQueryList, setSearchQueryList] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "paused" | "scheduled" | "expired"
  >("all");

  const isOffline = useOnlineStatus();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  // O editor toma o lugar da lista: ao fechar, ela volta sob o mesmo dedo.
  useAvisarQueFechou(isDialogOpen);
  const [edicaoPendenteAposSalvar, setEdicaoPendenteAposSalvar] =
    useState(false);
  const isSavedRef = useRef(false);
  // Espelho em ref de isSubmitting: os caminhos de fechamento (Escape,
  // botão voltar) capturam handleOpenChange em closure antiga — lendo o
  // estado por ref, o bloqueio de fechamento durante a gravação vale
  // mesmo vindo de closure velha.
  const isSubmittingRef = useRef(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [editingBanner, setEditingBanner] = useState<Banner | null>(null);
  // Id do banner novo, gerado ao abrir o editor em modo novo (ou recuperado do
  // rascunho após F5) e mandado no INSERT, o MESMO em toda nova tentativa: se a
  // conexão cai depois de o banco gravar, repetir não cria um segundo banner.
  const idDoBannerNovoRef = useRef<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const geracaoDoUploadPendente = useRef<number | null>(null);
  const geracaoDoEditor = useRef(0);
  const imagemEnviadaNaoSalvaRef = useRef<string | null>(null);
  const imagemDesktopEnviadaNaoSalvaRef = useRef<string | null>(null);
  const [campoDeImagem, setCampoDeImagem] =
    useState<CampoDeImagemDoBanner>("imageUrl");
  const contextoDoRecorteAtual = useRef<ContextoDoRecorteDoBanner | null>(null);
  const [contextoDoRecorte, setContextoDoRecorte] =
    useState<ContextoDoRecorteDoBanner | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [selectedTab, setSelectedTab] = useLocalStorage<
    "all" | "home_top" | "home_middle" | "home_bottom"
  >("admin_banners_selected_tab", "all");
  const [viewMode, setViewMode] = useLocalStorage<"detailed" | "compact">(
    "admin_banners_view_mode",
    "detailed",
  );
  const [bannerToDelete, setBannerToDelete] = useState<{
    id: string;
    imageUrl: string;
  } | null>(null);
  useVoltarFechaAFolha(
    active && bannerToDelete !== null && !isDialogOpen,
    () => setBannerToDelete(null),
    true,
  );
  const bannerEmExclusao = banners.find((b) => b.id === bannerToDelete?.id);
  const foco = useFocoAposExcluir();
  // Fim da programação já passou: pede confirmação antes de salvar.
  const [confirmarFimVencido, setConfirmarFimVencido] = useState(false);
  const confirmarFimVencidoRef = useRef(confirmarFimVencido);
  useLayoutEffect(() => {
    confirmarFimVencidoRef.current = confirmarFimVencido;
  }, [confirmarFimVencido]);
  const fimVencidoConfirmadoRef = useRef(false);
  const botaoDoBannerVencido = useRef<HTMLButtonElement | null>(null);
  const acoesEmVooRef = useRef(new Set<string>());
  const reordenandoRef = useRef(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [anuncioDaOrdem, setAnuncioDaOrdem] = useState("");
  const movimentoPendente = useRef<{ id: string; indice: number } | null>(null);
  useEffect(() => {
    if (isProcessing || !movimentoPendente.current) return;
    const movimento = movimentoPendente.current;
    movimentoPendente.current = null;
    const movido = banners.find((b) => b.id === movimento.id);
    if (!movido) return;
    const lista = banners
      .filter((b) => b.position === movido.position)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const indice = lista.findIndex((b) => b.id === movido.id);
    if (indice === movimento.indice) {
      setAnuncioDaOrdem(
        `Banner ${movido.title || "sem título"} agora é o ${indice + 1}º de ${lista.length}`,
      );
    }
  }, [banners, isProcessing]);
  const [activeAction, setActiveAction] = useState<{
    id: string;
    type: "up" | "down" | "toggle" | "delete";
  } | null>(null);
  const [tela, setTela] = useState<"jeito" | "modelos" | "editor" | "ia">(
    "jeito",
  );
  const [bannerMode, setBannerMode] = useState<"simple" | "complete">("simple");
  const [bgBrightnessType, setBgBrightnessType] = useState<"light" | "dark">(
    "dark",
  );
  const [destinationMode, setDestinationMode] = useState<
    "none" | "product" | "route" | "custom"
  >("none");

  const { config } = useStore();
  const [activeColorElement, setActiveColorElement] = useState<
    | "titleColor"
    | "subtitleColor"
    | "buttonBgColor"
    | "buttonTextColor"
    | "overlayColor"
  >("titleColor");
  const [extractedColors, setExtractedColors] = useState<string[]>([]);

  const [formData, setFormData] = useState<Partial<Banner>>(() =>
    defaultBannerFor("home_top", 0),
  );
  const [programando, setProgramando] = useState(false);
  const formularioAtual = useRef({ formData, bannerMode });
  const formularioAoAbrir = useRef<Banner | null>(null);
  // Sem argumento: fechar o editor inteiro. Com `etapa`: sair só de uma etapa
  // dele (a tela da IA), que pergunta apenas pelo que ELA perderia; o
  // "Descartar" da pergunta faz então o `aoDescartar` dela, não fecha o editor.
  const solicitarFechamentoRef = useRef<
    (etapa?: {
      readonly campo: string;
      readonly aoDescartar: () => void;
    }) => boolean
  >(() => false);
  const descarteDaEtapaRef = useRef<(() => void) | null>(null);
  const [perguntandoDescarte, setPerguntandoDescarte] = useState(false);
  const perguntaDeDescarteRef = useRef<HTMLDivElement>(null);
  const focoAntesDoDescarte = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (perguntandoDescarte) return;
    const alvo = focoAntesDoDescarte.current;
    focoAntesDoDescarte.current = null;
    // Aqui o editor já perdeu o inert e pode receber o foco novamente.
    if (isDialogOpen && alvo?.isConnected) alvo.focus({ preventScroll: true });
  }, [isDialogOpen, perguntandoDescarte]);
  const camposPendentes = useRef(new Set<string>());
  const [temRascunhoPendente, setTemRascunhoPendente] = useState(false);
  const informarRascunho = useCallback((campo: string, pendente: boolean) => {
    if (pendente) camposPendentes.current.add(campo);
    else camposPendentes.current.delete(campo);
    setTemRascunhoPendente(camposPendentes.current.size > 0);
  }, []);
  // O que se digita/escolhe na tela da IA entra na mesma conta do editor.
  const informarTelaDaIa = useCallback(
    (pendente: boolean) => informarRascunho("ia", pendente),
    [informarRascunho],
  );
  // Inclui a digitação que ainda aguarda o debounce do LocalBufferedInput.
  const revisaoDaDigitacao = useRef(0);
  useEffect(() => {
    formularioAtual.current = { formData, bannerMode };
  }, [formData, bannerMode]);

  // Sync destinationMode based on link or productId
  useEffect(() => {
    if (formData.productId || formData.link?.includes("/product-detail")) {
      setDestinationMode("product");
    } else if (
      formData.link?.startsWith("http://") ||
      formData.link?.startsWith("https://")
    ) {
      setDestinationMode("custom");
    } else if (formData.link) {
      setDestinationMode("route");
    } else {
      setDestinationMode("none");
    }
  }, [formData.productId, formData.link]);

  const hasButtonText = Boolean(
    formData.buttonText && formData.buttonText.trim().length > 0,
  );
  const targetColorEl =
    !hasButtonText &&
    (activeColorElement === "buttonBgColor" ||
      activeColorElement === "buttonTextColor")
      ? "titleColor"
      : activeColorElement;

  const colorElements = useMemo(
    () => [
      {
        id: "titleColor" as const,
        label: "Título",
        value: formData.titleColor || "#FFFFFF",
      },
      {
        id: "subtitleColor" as const,
        label: "Subtítulo",
        value: formData.subtitleColor || "#9CA3AF",
      },
      ...(hasButtonText
        ? [
            {
              id: "buttonBgColor" as const,
              label: "Fundo Botão",
              value: formData.buttonBgColor || "#FFBF00",
            },
            {
              id: "buttonTextColor" as const,
              label: "Texto Botão",
              value: formData.buttonTextColor || "#000000",
            },
          ]
        : []),
      {
        id: "overlayColor" as const,
        label: "Filtro Fundo",
        value: formData.overlayColor || "#000000",
      },
    ],
    [
      hasButtonText,
      formData.titleColor,
      formData.subtitleColor,
      formData.buttonBgColor,
      formData.buttonTextColor,
      formData.overlayColor,
    ],
  );

  const dynamicRouteSuggestions = useMemo(() => {
    const base = [
      { label: "Sem Redirecionamento", path: "" },
      // Sem atalho "Produtos": a loja não tem `/produtos`; a lista de produtos
      // é a própria Home ("Início").
      { label: "Início", path: LINK_DA_PAGINA_DA_LOJA },
      { label: "Carrinho", path: "/cart" },
      { label: "Perfil", path: "/profile" },
    ];
    const categoryChips = categories
      .filter((c) => c.isActive)
      .map((c) => ({
        label: `Categoria: ${c.name}`,
        path: linkDaCategoria(c.name),
      }));
    return [...base, ...categoryChips];
  }, [categories]);

  const themePresets = useMemo(
    () => [
      {
        name: "Dourado Premium",
        description: "Estilo elegante dourado e preto",
        templateType: "glassmorphic",
        fontFamily: "font-display",
        titleColor: "#FFBF00",
        subtitleColor: "#F59E0B",
        buttonBgColor: "#FFBF00",
        buttonTextColor: "#000000",
        overlayColor: "#000000",
        overlayOpacity: 55,
      },
      {
        name: "Neon Cyber",
        description: "Visual futurista rosa e violeta",
        templateType: "neon_glow",
        fontFamily: "font-mono",
        titleColor: "#EC4899",
        subtitleColor: "#A78BFA",
        buttonBgColor: "#EC4899",
        buttonTextColor: "#FFFFFF",
        overlayColor: "#0a090b",
        overlayOpacity: 45,
      },
      {
        name: "Oceano Moderno",
        description: "Design clean ciano e azul marinho",
        templateType: "split_center",
        fontFamily: "system",
        titleColor: "#22D3EE",
        subtitleColor: "#2DD4BF",
        buttonBgColor: "#22D3EE",
        buttonTextColor: "#0F172A",
        overlayColor: "#0B1329",
        overlayOpacity: 30,
      },
      {
        name: "Minimal Escuro",
        description: "Elegância em tons de cinza e branco",
        templateType: "default",
        fontFamily: "system",
        titleColor: "#FFFFFF",
        subtitleColor: "#9CA3AF",
        buttonBgColor: "#FFFFFF",
        buttonTextColor: "#000000",
        overlayColor: "#000000",
        overlayOpacity: 40,
      },
      {
        name: "Sunset Warm",
        description: "Tons quentes de sol e areia",
        templateType: "split_left",
        fontFamily: "font-serif",
        titleColor: "#F59E0B",
        subtitleColor: "#FDA4AF",
        buttonBgColor: "#F59E0B",
        buttonTextColor: "#000000",
        overlayColor: "#1C0A10",
        overlayOpacity: 50,
      },
    ],
    [],
  );

  const presetColors = useMemo(
    () => [
      { name: "Branco", hex: "#FFFFFF" },
      { name: "Preto", hex: "#000000" },
      { name: "Dourado", hex: "#FFBF00" },
      { name: "Rosa Neon", hex: "#EC4899" },
      { name: "Ciano", hex: "#22D3EE" },
      { name: "Esmeralda", hex: "#10B981" },
      { name: "Vermelho", hex: "#EF4444" },
      { name: "Laranja", hex: "#F59E0B" },
      { name: "Violeta", hex: "#8B5CF6" },
    ],
    [],
  );

  const brandingColors = useMemo(() => {
    const list: { name: string; hex: string }[] = [];
    if (config?.primaryColor) {
      list.push({ name: "Primária do Config", hex: config.primaryColor });
    }
    if (branding?.theme?.primary) {
      list.push({ name: "Primária da Marca", hex: branding.theme.primary });
    }
    if (branding?.theme?.secondary) {
      list.push({ name: "Secundária da Marca", hex: branding.theme.secondary });
    }
    if (branding?.theme?.accent) {
      list.push({ name: "Destaque da Marca", hex: branding.theme.accent });
    }
    const seen = new Set<string>();
    return list.filter((item) => {
      const normalized = item.hex.toUpperCase();
      if (seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    });
  }, [config?.primaryColor]);

  const { ref: viewRef } = useScrollRestoration(
    "admin-banners",
    active ?? false,
    banners.length > 0,
  );

  // Auto-refresh when coming back online
  const wasOfflineRef = useRef(isOffline);
  useEffect(() => {
    if (wasOfflineRef.current && !isOffline && active) {
      toast.success("Conexão restabelecida. Atualizando banners...", {
        icon: "⚡",
      });
      refreshBanners(false, true);
    }
    wasOfflineRef.current = isOffline;
  }, [isOffline, active, refreshBanners]);

  // Image Adjuster integration
  const [isAdjusterOpen, setAjustadorAberto] = useState(false);
  const setIsAdjusterOpen = useCallback((aberto: boolean) => {
    if (!aberto) contextoDoRecorteAtual.current = null;
    setAjustadorAberto(aberto);
  }, []);
  // Esc/Voltar de fora passam pelo recorte: com o ajuste mexido, ele pergunta.
  const solicitarFechamentoDoRecorte = useRef<(() => boolean) | null>(null);
  const pedirFechamentoDoRecorte = useCallback(() => {
    const pedir = solicitarFechamentoDoRecorte.current;
    if (pedir) pedir();
    else setIsAdjusterOpen(false);
  }, [setIsAdjusterOpen]);
  const [adjustingImgUrl, setAdjustingImgUrl] = useState("");
  const [isUploadingAdjusted, setIsUploadingAdjusted] = useState(false);
  // O bloqueio síncrono pertence à geração: uma resposta antiga não libera a nova.
  const geracaoDoRecortePendente = useRef<number | null>(null);

  const openAdjuster = (url: string) => {
    if (isSubmittingRef.current) return;
    const contexto = { campo: campoDeImagem, geracao: geracaoDoEditor.current };
    contextoDoRecorteAtual.current = contexto;
    setContextoDoRecorte(contexto);
    setAdjustingImgUrl(url);
    setIsAdjusterOpen(true);
  };

  // O envio que ninguém cancela chegou DEPOIS de a tela dá-lo por falha: o
  // arquivo que ele gravou no armazenamento não pode ficar órfão.
  const apagarEnvioTardio = (url: string) => {
    deleteStorageFile(url).catch(() => {});
  };

  const adotarImagemEnviada = (url: string, campo: CampoDeImagemDoBanner) => {
    const envio =
      campo === "imageUrl"
        ? imagemEnviadaNaoSalvaRef
        : imagemDesktopEnviadaNaoSalvaRef;
    const imagemAnterior = envio.current;
    envio.current = url;
    const proximo = { ...formularioAtual.current.formData, [campo]: url };
    if (
      imagemAnterior &&
      imagemAnterior !== url &&
      !imagemDoBannerEmUso(imagemAnterior, [...banners, proximo])
    ) {
      deleteStorageFile(imagemAnterior).catch(() => {});
    }
    setFormData((prev) => ({ ...prev, [campo]: url }));
  };

  const handleAdjustConfirm = async (
    croppedBlob: Blob,
    contexto: ContextoDoRecorteDoBanner | null,
  ) => {
    // O processamento do canvas pode terminar depois de o ajuste ser fechado.
    // A identidade nasceu ao ABRIR o ajuste, não na entrega tardia do blob.
    if (
      !contexto ||
      contextoDoRecorteAtual.current !== contexto ||
      contexto.geracao !== geracaoDoEditor.current ||
      isSubmittingRef.current ||
      geracaoDoRecortePendente.current === geracaoDoEditor.current
    ) {
      return;
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para salvar a imagem ajustada.",
      });
      return;
    }
    const { geracao: geracaoDoRecorte, campo } = contexto;
    geracaoDoRecortePendente.current = geracaoDoRecorte;
    setIsUploadingAdjusted(true);
    // Mesmo achado do produto (AdminProductFormView-499): o ImageAdjuster
    // exportava webp, e nome/tipo fixos ".jpg"/"image/jpeg" mentiam sobre o
    // conteúdo e quebravam a transformação de imagem do Storage. Hoje ele
    // pede JPEG, mas o navegador pode devolver outro tipo (PNG). O helper
    // derivado do tipo REAL do blob é compartilhado com a tela de produtos.
    const file = arquivoDaImagemRecortada(croppedBlob, "banner-image-");
    const loadingToast = toast.loading("Enviando imagem recortada...");
    const fim = marcarOperacaoSensivel("upload-de-banner");
    try {
      const url = await comPrazo(
        // Com as 3 cópias reduzidas (miniaturas da loja grátis).
        uploadBannerImage(file, { piramide: gerarPiramide }),
        PRAZO_DO_ENVIO_MS,
        undefined,
        apagarEnvioTardio,
      );
      // O recorte pertence à abertura que o iniciou, assim como o upload normal.
      if (geracaoDoRecorte !== geracaoDoEditor.current) {
        deleteStorageFile(url).catch(() => {});
        toast.dismiss(loadingToast);
        return;
      }
      adotarImagemEnviada(url, campo);
      toast.success("Imagem ajustada com sucesso!", { id: loadingToast });
      setIsAdjusterOpen(false);
    } catch (error) {
      if (geracaoDoRecorte !== geracaoDoEditor.current) {
        toast.dismiss(loadingToast);
        return;
      }
      console.error("Error uploading adjusted banner image:", error);
      toast.error(
        error instanceof PrazoEsgotado
          ? MENSAGEM_ENVIO_DEMOROU
          : "Erro ao salvar imagem ajustada",
        { id: loadingToast },
      );
    } finally {
      fim();
      if (geracaoDoRecorte === geracaoDoEditor.current) {
        geracaoDoRecortePendente.current = null;
        setIsUploadingAdjusted(false);
      }
    }
  };

  const [productSearch, setProductSearch] = useState("");
  const [mostrarProdutos, setMostrarProdutos] = useState(false);
  const [isPreviewCollapsed, setIsPreviewCollapsed] = useState(false);

  const filteredProducts = useMemo(() => {
    // Busca sem acento e sem sensibilidade a espaços extras ("camiseta  azul"
    // acha "Camiseta Azul"). Com termo digitado, não força o produto atual na
    // lista para que "Nenhum produto correspondente" apareça quando nada bate.
    const q = normalizarParaBusca(productSearch);
    if (!q) return products;
    return products.filter((p) => normalizarParaBusca(p.name).includes(q));
  }, [products, productSearch]);

  const selectedProduct = useMemo(() => {
    return products.find((p) => p.id === formData.productId);
  }, [products, formData.productId]);

  // Só entra aqui o produto que a lista carregada ACHOU pausado: a lista é
  // paginada, então "não achado" não prova que foi excluído.
  const idsDeProdutosPausados = useMemo(
    () =>
      new Set(products.filter((p) => p.isActive === false).map((p) => p.id)),
    [products],
  );

  const idsDeProdutosDosBanners = useMemo(
    () =>
      banners
        .map((b) => idDoProdutoDoLink(b.link))
        .filter((id): id is string => id !== null),
    [banners],
  );
  // Mesmo recorte do aviso de pausado: só o produto que a lista carregada ACHOU.
  const avisosDePrecoVelho = useMemo(() => {
    const avisos = new Map<string, string>();
    for (const banner of banners) {
      const id = idDoProdutoDoLink(banner.link);
      const produto = id ? products.find((p) => p.id === id) : undefined;
      if (!produto) continue;
      const velho = precoAnunciadoVelho(
        [banner.title, banner.subtitle, banner.badgeText],
        produto,
      );
      if (velho) avisos.set(banner.id, avisoDePrecoVelho(velho));
    }
    return avisos;
  }, [banners, products]);
  const idsDeProdutosExcluidos = useProdutosExcluidosDosBanners(
    idsDeProdutosDosBanners,
    active,
  );

  const productSuggestions = useMemo(() => {
    if (!selectedProduct) return null;
    // O preço que a vitrine anuncia (o menor entre as opções à venda), não o
    // preço-base: banner e cartão têm de dizer o mesmo número.
    const vitrine = precoDeVitrine(selectedProduct);
    const titleSuggestions = [
      selectedProduct.name,
      `Confira: ${selectedProduct.name}`,
      `Destaque: ${selectedProduct.name}`,
    ];
    // Desconto que arredonda para 0% não vira título "0% OFF" (o cartão da
    // loja também esconde o selo nesse caso).
    if (vitrine.desconto > 0) {
      titleSuggestions.push(
        `${vitrine.desconto}% OFF em ${selectedProduct.name}`,
      );
    }
    if (selectedProduct.freeShipping) {
      titleSuggestions.push(`FRETE GRÁTIS: ${selectedProduct.name}`);
    }

    // Texto que vai para a vitrine: dinheiro com vírgula e espaço comum depois
    // do "R$" (o Intl usa um espaço inquebrável, que não queremos gravado).
    // O caractere dentro da regex abaixo é o espaço inquebrável (U+00A0) de
    // propósito: é exatamente ele que o Intl coloca depois do "R$".
    const dinheiro = (valor: number) =>
      // eslint-disable-next-line no-irregular-whitespace
      formatCurrency(Number(valor)).replace(/ /g, " ");
    const subtitleSuggestions = [
      `${prefixoDoPreco(vitrine)} ${dinheiro(vitrine.preco)}`,
      "Confira essa oferta especial na nossa loja!",
    ];
    if (vitrine.precoOriginal != null) {
      subtitleSuggestions.push(
        `De ${dinheiro(vitrine.precoOriginal)} por ${dinheiro(vitrine.preco)}`,
      );
    }
    if (selectedProduct.freeShipping) {
      subtitleSuggestions.push("Aproveite o Frete Grátis neste produto!");
    }

    return { titles: titleSuggestions, subtitles: subtitleSuggestions };
  }, [selectedProduct]);

  const dia = useDiaDeSaoPaulo(active);
  // A virada do dia não basta: uma campanha pode entrar ou sair do ar a
  // qualquer hora. Acorda só na próxima mudança, sem reler o banco.
  const [viradaDaAgenda, marcarViradaDaAgenda] = useState(0);
  const { filteredBannersList, instanteDoFiltro } = useMemo(() => {
    // Relê o relógio na virada do dia, da agenda ou ao reabrir a tela.
    void dia;
    void viradaDaAgenda;
    void active;
    const now = new Date();
    // Busca sem acento e sem sensibilidade a espaços extras.
    const q = normalizarParaBusca(searchQueryList);
    const lista = banners.filter((b) => {
      const matchesSearch =
        !q ||
        normalizarParaBusca(b.title).includes(q) ||
        normalizarParaBusca(b.subtitle).includes(q) ||
        normalizarParaBusca(b.badgeText).includes(q) ||
        normalizarParaBusca(b.link).includes(q);

      const matchesStatus =
        statusFilter === "all" ||
        situacaoDoBanner(b, now).categoria === statusFilter;

      return matchesSearch && matchesStatus;
    });
    return { filteredBannersList: lista, instanteDoFiltro: now.getTime() };
  }, [banners, searchQueryList, statusFilter, dia, viradaDaAgenda, active]);
  // Seta e filtro mudam quem está sob o dedo.
  const toqueCedoNaLista = useCarenciaDeToque(
    filteredBannersList.map((b) => `${b.id}:${b.position}:${b.order}`).join(),
  );

  useEffect(() => {
    if (!active) return;

    const agora = Date.now();
    let proxima = Number.POSITIVE_INFINITY;
    let cruzouHorario = false;
    for (const banner of banners) {
      if (!banner.active) continue;
      const inicio = banner.startDate
        ? Date.parse(banner.startDate)
        : Number.NaN;
      // O fim é inclusivo: expira um milissegundo depois.
      const fim = banner.endDate ? Date.parse(banner.endDate) + 1 : Number.NaN;
      if (inicio > agora) proxima = Math.min(proxima, inicio);
      else if (inicio > instanteDoFiltro) cruzouHorario = true;
      if (fim > agora) proxima = Math.min(proxima, fim);
      else if (fim > instanteDoFiltro) cruzouHorario = true;
    }
    const atualizar = () => marcarViradaDaAgenda((virada) => virada + 1);
    if (cruzouHorario) {
      atualizar();
    } else if (Number.isFinite(proxima)) {
      const timer = setTimeout(
        atualizar,
        Math.min(proxima - agora, 2_147_483_647),
      );
      return () => clearTimeout(timer);
    }
  }, [active, banners, instanteDoFiltro]);

  const computedTitleRatio = useMemo(() => {
    const textHex = formData.titleColor || "#FFFFFF";
    const overlayHex = formData.overlayColor || "#000000";
    const opacityWeight = (formData.overlayOpacity ?? 40) / 100;
    const imgHex = bgBrightnessType === "light" ? "#E5E7EB" : "#1F2937";
    const blendedBg = blendColors(imgHex, overlayHex, opacityWeight);
    return getContrastRatio(textHex, blendedBg);
  }, [
    formData.titleColor,
    formData.overlayColor,
    formData.overlayOpacity,
    bgBrightnessType,
  ]);

  const computedSubtitleRatio = useMemo(() => {
    const textHex = formData.subtitleColor || "#9CA3AF";
    const overlayHex = formData.overlayColor || "#000000";
    const opacityWeight = (formData.overlayOpacity ?? 40) / 100;
    const imgHex = bgBrightnessType === "light" ? "#E5E7EB" : "#1F2937";
    const blendedBg = blendColors(imgHex, overlayHex, opacityWeight);
    return getContrastRatio(textHex, blendedBg);
  }, [
    formData.subtitleColor,
    formData.overlayColor,
    formData.overlayOpacity,
    bgBrightnessType,
  ]);

  const computedButtonRatio = useMemo(() => {
    const btnBg = formData.buttonBgColor || "#FFBF00";
    const btnText = formData.buttonTextColor || "#000000";
    return getContrastRatio(btnBg, btnText);
  }, [formData.buttonBgColor, formData.buttonTextColor]);

  // Distingue uma edição nativa já vista de uma data incompleta restaurada
  // do rascunho (o navegador não restaura os segmentos digitados pela metade).
  const camposComEdicaoIncompleta = useRef<WeakSet<HTMLInputElement> | null>(
    null,
  );
  const inicioIncompleto = formData.startDate === DATA_INCOMPLETA;
  const fimIncompleto = formData.endDate === DATA_INCOMPLETA;

  const schedulingConflicts = useMemo(() => {
    if (
      formData.startDate === DATA_INCOMPLETA ||
      formData.endDate === DATA_INCOMPLETA ||
      (!formData.startDate && !formData.endDate) ||
      problemaDasDatas(formData.startDate, formData.endDate) ===
        "fim-antes-do-inicio"
    ) {
      return { list: [], activeCount: 0 };
    }

    const start = formData.startDate ? new Date(formData.startDate) : null;
    const end = formData.endDate ? new Date(formData.endDate) : null;
    const now = new Date();

    const conflicts = banners.filter((b) => {
      if (
        b.id === editingBanner?.id ||
        !b.active ||
        b.position !== formData.position ||
        problemaDasDatas(b.startDate, b.endDate, now) === "fim-antes-do-inicio"
      ) {
        return false;
      }

      const bStart = b.startDate ? new Date(b.startDate) : null;
      const bEnd = b.endDate ? new Date(b.endDate) : null;

      if (!bStart && !bEnd) {
        return true;
      }

      if (bStart && bEnd) {
        const r1Start = start || now;
        const r1End = end || new Date(8640000000000000);
        return r1Start <= bEnd && r1End >= bStart;
      }

      if (bStart && !bEnd) {
        const r1End = end || new Date(8640000000000000);
        return r1End >= bStart;
      }

      if (!bStart && bEnd) {
        const r1Start = start || now;
        return r1Start <= bEnd;
      }

      return false;
    });

    const activeCount = conflicts.length + ((formData.active ?? true) ? 1 : 0);
    return { list: conflicts, activeCount };
  }, [
    formData.active,
    formData.startDate,
    formData.endDate,
    formData.position,
    banners,
    editingBanner,
  ]);

  // Suporte a fechamento via tecla Escape.
  // Ordem de captura: o ImageAdjuster é renderizado por cima do diálogo de
  // banner (abre a partir de dentro dele, via openAdjuster), então é o
  // overlay mais no topo e precisa ser checado ANTES de isDialogOpen — senão
  // o Esc fecha o formulário inteiro (e apaga o upload) enquanto só o
  // recorte deveria fechar. Mesma razão para a pergunta "Este banner já
  // terminou...": ela abre POR CIMA do formulário, e o Esc fecha só ela.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (perguntaDeDescarteRef.current && e.key === "Tab") {
        conterTabNoDialogo(e, perguntaDeDescarteRef.current);
      }
      if (e.key === "Escape") {
        // O Radix já tratou este Esc (fechou a pergunta/diálogo e chamou
        // preventDefault) antes de o ouvinte da janela rodar; sem esta guarda
        // o mesmo Esc fecharia também o formulário de baixo.
        if (e.defaultPrevented) return;
        if (confirmarFimVencido) {
          setConfirmarFimVencido(false);
        } else if (isAdjusterOpen) {
          pedirFechamentoDoRecorte();
        } else if (isDialogOpen) {
          solicitarFechamentoRef.current();
        } else if (showHelpModal) {
          setShowHelpModal(false);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isDialogOpen,
    showHelpModal,
    isAdjusterOpen,
    confirmarFimVencido,
    pedirFechamentoDoRecorte,
  ]);

  // Reset modal and adjuster states when active is false to prevent focus traps and scroll lock
  useEffect(() => {
    if (!active) {
      geracaoDoEditor.current += 1;
      camposPendentes.current.clear();
      setTemRascunhoPendente(false);
      setProgramando(false);
      setIsDialogOpen(false);
      setPerguntandoDescarte(false);
      setConfirmarFimVencido(false);
      setShowHelpModal(false);
      setEditingBanner(null);
      idDoBannerNovoRef.current = null;
      setUploading(false);
      setIsSubmitting(false);
      setBannerToDelete(null);
      setIsAdjusterOpen(false);
      setAdjustingImgUrl("");
      setIsUploadingAdjusted(false);
      setTela("jeito");
      setExtractedColors([]);
    }
  }, [active, setIsAdjusterOpen]);

  // Empurra uma entrada de histórico virtual quando o diálogo abre e a
  // consome (history.back()) quando ele fecha — por QUALQUER caminho
  // (Cancelar, Salvar com sucesso, Escape, Voltar físico do Android ou o
  // botão Voltar do AdminLayout). Antes desta correção (achado
  // AdminBannersView-1156) este componente não empurrava nada: o Voltar
  // físico pulava direto para a URL que já estava uma posição abaixo
  // (ex.: Ajustes) e o app trocava de tela por baixo do diálogo, em vez
  // de só fechá-lo. Mesmo padrão de CheckoutView.tsx
  // (`hasPushedAddressModalState`): copia o state atual e só acrescenta
  // `modal: "banner"`, sem mudar a URL visível.
  //
  // A checagem `window.history.state?.modal === "banner"` antes do
  // `back()` é o que torna o fechamento à prova de duas coisas: (1) o
  // Voltar FÍSICO, onde o navegador já fez o pop sozinho antes do
  // popstate chegar até este componente — sem a checagem, este efeito
  // consumiria MAIS UMA entrada e o app sairia da tela de verdade, o
  // exato bug que está sendo corrigido; e (2) uma navegação real para
  // outra aba que aconteça com o diálogo aberto — o pushState dessa
  // navegação já está por cima do nosso, então a flag não bate mais e
  // este efeito não mexe no histórico dela.
  const temEntradaDeHistoricoPendenteRef = useRef(false);
  useEffect(() => {
    if (isDialogOpen) {
      if (!temEntradaDeHistoricoPendenteRef.current) {
        window.history.pushState(
          { ...window.history.state, modal: "banner" },
          "",
          window.location.pathname + window.location.search,
        );
        temEntradaDeHistoricoPendenteRef.current = true;
      }
    } else if (temEntradaDeHistoricoPendenteRef.current) {
      temEntradaDeHistoricoPendenteRef.current = false;
      if (window.history.state?.modal === "banner") {
        window.history.back();
      }
    }
  }, [isDialogOpen]);

  // Registra o fechamento do diálogo como override do Voltar. O botão
  // Voltar do AdminLayout (AdminArea.tsx:705) chama esta mesma função
  // DIRETO (sem passar pelo popstate), e o history.back() disparado pelo
  // efeito acima pode entregar um popstate que também tenta rodá-la de
  // novo antes deste efeito desregistrar — `efetuouFechamentoRef` torna a
  // segunda chamada um no-op em vez de repetir a limpeza de
  // `handleOpenChange` (ex.: apagar upload órfão duas vezes).
  const efetuouFechamentoRef = useRef(false);
  // Em Modelos ou IA, o Voltar da barra volta UMA etapa (para "Como criar"),
  // como fazia a seta que saiu do cabeçalho do editor; só nas outras fecha.
  const telaRef = useRef(tela);
  useEffect(() => {
    telaRef.current = tela;
  }, [tela]);
  // Sair da tela da IA volta uma etapa; com algo mexido ali, pergunta antes.
  const voltarDaTelaDaIa = useCallback(() => {
    solicitarFechamentoRef.current({
      campo: "ia",
      aoDescartar: () => setTela("jeito"),
    });
  }, []);
  // Avisa a barra superior (AdminLayout) que o editor está aberto: lá o botão
  // "Novo Banner" some enquanto a pessoa já está criando um.
  useEffect(() => {
    if (!isDialogOpen) return;
    window.dispatchEvent(
      new CustomEvent("admin:banner-dialog-state", { detail: { open: true } }),
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("admin:banner-dialog-state", {
          detail: { open: false },
        }),
      );
    };
  }, [isDialogOpen]);
  useEffect(() => {
    if (onSetBackOverride) {
      if (isDialogOpen) {
        efetuouFechamentoRef.current = false;
        const reporEntradaDoEditor = () => {
          if (window.history.state?.modal !== "banner") {
            window.history.pushState(
              { ...window.history.state, modal: "banner" },
              "",
              window.location.pathname + window.location.search,
            );
          }
        };
        onSetBackOverride(() => () => {
          // A confirmação de fim vencido fica por cima do editor: Voltar fecha
          // só ela sem abrir a pergunta de descarte do rascunho.
          if (confirmarFimVencidoRef.current) {
            confirmarFimVencidoRef.current = false;
            setConfirmarFimVencido(false);
            reporEntradaDoEditor();
            return;
          }
          // O recorte fica por cima do editor. O contexto atual só existe
          // enquanto ele está aberto, mesmo sem re-registrar este override.
          const recorteAberto = contextoDoRecorteAtual.current !== null;
          if (
            recorteAberto ||
            telaRef.current === "modelos" ||
            telaRef.current === "ia"
          ) {
            if (recorteAberto) {
              pedirFechamentoDoRecorte();
            } else if (telaRef.current === "ia") {
              voltarDaTelaDaIa();
            } else {
              setTela("jeito");
            }
            // No Voltar FÍSICO o navegador já consumiu a entrada do editor
            // antes de chegar aqui: sem devolvê-la, o segundo Voltar sairia
            // da tela de Banners em vez de só fechar o editor.
            reporEntradaDoEditor();
            return;
          }
          if (efetuouFechamentoRef.current) return;
          if (solicitarFechamentoRef.current()) reporEntradaDoEditor();
        });
      } else {
        onSetBackOverride(null);
      }
    }
    return () => {
      if (onSetBackOverride) {
        onSetBackOverride(null);
      }
    };
  }, [
    isDialogOpen,
    onSetBackOverride,
    pedirFechamentoDoRecorte,
    voltarDaTelaDaIa,
  ]);

  // Analyze image brightness and extract colors when imageUrl changes
  useEffect(() => {
    let cancelado = false;
    if (formData.imageUrl) {
      analyzeImageBrightness(formData.imageUrl).then((result) => {
        if (!cancelado) {
          setBgBrightnessType(result);
        }
      });
      extractImageColors(formData.imageUrl).then((colors) => {
        if (!cancelado) {
          setExtractedColors(colors);
        }
      });
    } else {
      setExtractedColors([]);
    }
    return () => {
      cancelado = true;
    };
  }, [formData.imageUrl]);

  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  });

  // Controlar estado dirty do formulário para evitar descarte involuntário
  useEffect(() => {
    if (!isDialogOpen) {
      onSetDirtyRef.current?.(false);
      return;
    }

    const defaultPosition =
      editingBanner?.position ||
      (selectedTab !== "all" ? selectedTab : "home_top");
    const defaultOrder =
      banners.filter((b) => b.position === defaultPosition).length + 1;
    const initial: Banner = editingBanner || {
      id: "",
      ...defaultBannerFor(defaultPosition, defaultOrder),
    };

    onSetDirtyRef.current?.(
      temRascunhoPendente ||
        edicaoPendenteAposSalvar ||
        isBannerFormDirty(formData, initial),
    );
  }, [
    isDialogOpen,
    formData,
    editingBanner,
    banners,
    selectedTab,
    edicaoPendenteAposSalvar,
    temRascunhoPendente,
  ]);

  useEffect(() => () => onSetDirtyRef.current?.(false), []);

  // State to manage draft recovery
  const [draftToRecover, setDraftToRecover] = useState<RascunhoDoBanner | null>(
    null,
  );

  // Check for drafts when dialog opens
  useEffect(() => {
    if (isDialogOpen && chaveDoRascunho) {
      // Navegador com "bloquear dados de sites": o próprio acesso ao
      // `localStorage` lança. Rascunho indisponível = "sem rascunho".
      let savedDraft: string | null = null;
      try {
        savedDraft = localStorage.getItem(chaveDoRascunho);
      } catch {
        savedDraft = null;
      }
      if (savedDraft) {
        try {
          const parsed = JSON.parse(savedDraft);
          const currentId = editingBanner?.id || undefined;
          // Vencido (7 dias) ou de edição sem a "base" (gravado antes desta
          // regra) sai do aparelho; de outro banner fica quieto onde está.
          const situacao = situacaoDoRascunhoDoBanner(parsed, currentId);
          if (situacao === "descartar") {
            apagarRascunhoDoBanner(chaveDoRascunho);
          }
          setDraftToRecover(situacao === "usar" ? parsed : null);
        } catch {
          setDraftToRecover(null);
        }
      } else {
        setDraftToRecover(null);
      }
    } else {
      setDraftToRecover(null);
    }
  }, [isDialogOpen, editingBanner, chaveDoRascunho]);

  // Debounced auto-save effect
  useEffect(() => {
    // O rascunho antigo ainda espera a decisão dela: gravar agora o
    // sobrescreveria. Quando ela decidir, este efeito roda de novo.
    if (
      !isDialogOpen ||
      isSavedRef.current ||
      !chaveDoRascunho ||
      draftToRecover !== null
    ) {
      return;
    }

    const defaultPosition =
      editingBanner?.position ||
      (selectedTab !== "all" ? selectedTab : "home_top");
    const defaultOrder =
      banners.filter((b) => b.position === defaultPosition).length + 1;
    const initial: Banner = editingBanner || {
      id: "",
      ...defaultBannerFor(defaultPosition, defaultOrder),
    };

    const hasChanges = isBannerFormDirty(formData, initial);

    if (!hasChanges) {
      return;
    }

    const timer = setTimeout(() => {
      const draftData: RascunhoDoBanner = {
        formData,
        editingBannerId: editingBanner?.id || undefined,
        ...(!editingBanner && idDoBannerNovoRef.current
          ? { idDoFormulario: idDoBannerNovoRef.current }
          : {}),
        // Como o banner estava ao abrir: é o que diz, ao recuperar, quais
        // campos a lojista de fato editou.
        base: baseDoRascunho(initial),
        imagemEnviadaNaoSalva: imagemEnviadaNaoSalvaRef.current,
        imagemDesktopEnviadaNaoSalva: imagemDesktopEnviadaNaoSalvaRef.current,
        savedAt: new Date().toISOString(),
      };
      // Armazenamento cheio ou bloqueado não pode estourar do temporizador:
      // ela segue editando, só o rascunho em disco fica para trás.
      try {
        localStorage.setItem(chaveDoRascunho, JSON.stringify(draftData));
      } catch (erro) {
        console.warn(
          "[AdminBannersView] Não consegui guardar o rascunho:",
          erro,
        );
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [
    formData,
    isDialogOpen,
    editingBanner,
    banners,
    selectedTab,
    chaveDoRascunho,
    draftToRecover,
  ]);

  // O toque no alternador troca o modo E o lembra neste aparelho. Abrir o
  // editor nunca grava: só a escolha do lojista vira preferência.
  const escolherOModo = (modo: "simple" | "complete") => {
    setBannerMode(modo);
    setFormData((prev) => ({ ...prev, showTextOverlay: modo === "complete" }));
    gravarModoDoEditor(modo);
  };

  const handleOpenDialog = (banner?: Banner) => {
    geracaoDoEditor.current += 1;
    camposPendentes.current.clear();
    setTemRascunhoPendente(false);
    imagemEnviadaNaoSalvaRef.current = null;
    imagemDesktopEnviadaNaoSalvaRef.current = null;
    setCampoDeImagem("imageUrl");
    setUploading(false);
    setIsUploadingAdjusted(false);
    setIsAdjusterOpen(false);
    setActiveColorElement("titleColor");
    setProductSearch("");
    setMostrarProdutos(false);

    isSavedRef.current = false;
    setEdicaoPendenteAposSalvar(false);
    setTela("jeito");
    if (banner?.id) {
      idDoBannerNovoRef.current = null;
      setTela("editor");
      setEditingBanner(banner);
      // Banner com texto abre em Completo para permitir revisar a campanha.
      // Sem texto, vale o modo lembrado neste aparelho.
      setBannerMode(
        modeloDoBanner(banner.templateType)
          ? "complete"
          : modoAoAbrirOBanner(banner, lerModoDoEditor()),
      );
      // Fallback campo a campo contra defaultBannerFor (não um spread cego):
      // banner vem do banco e pode ter nascido ANTES de um campo novo
      // existir (coluna ainda não preenchida para linhas antigas) — o
      // default de "editar um banner sem esse campo" precisa ser o MESMO
      // default de "criar um banner do zero", nunca um valor hardcoded à
      // parte que alguém esqueça de manter igual (achado AdminBannersView-1198).
      const defaultsParaEdicao = defaultBannerFor(
        banner.position || "home_top",
        banner.order || 0,
      );
      const inicial: Omit<Banner, "id"> = {
        title: banner.title || defaultsParaEdicao.title,
        imageUrl: banner.imageUrl || defaultsParaEdicao.imageUrl,
        desktopImageUrl: banner.desktopImageUrl || null,
        link: banner.link || defaultsParaEdicao.link,
        position: banner.position || defaultsParaEdicao.position,
        active: banner.active ?? defaultsParaEdicao.active,
        order: banner.order || defaultsParaEdicao.order,
        subtitle: banner.subtitle || defaultsParaEdicao.subtitle,
        titleColor: banner.titleColor || defaultsParaEdicao.titleColor,
        subtitleColor: banner.subtitleColor || defaultsParaEdicao.subtitleColor,
        buttonText: banner.buttonText || defaultsParaEdicao.buttonText,
        buttonBgColor: banner.buttonBgColor || defaultsParaEdicao.buttonBgColor,
        buttonTextColor:
          banner.buttonTextColor || defaultsParaEdicao.buttonTextColor,
        fontFamily: banner.fontFamily || defaultsParaEdicao.fontFamily,
        overlayColor: banner.overlayColor || defaultsParaEdicao.overlayColor,
        overlayOpacity:
          banner.overlayOpacity ?? defaultsParaEdicao.overlayOpacity,
        badgeText: banner.badgeText || defaultsParaEdicao.badgeText,
        templateType: banner.templateType || defaultsParaEdicao.templateType,
        productId: banner.productId || defaultsParaEdicao.productId,
        startDate: banner.startDate || defaultsParaEdicao.startDate,
        endDate: banner.endDate || defaultsParaEdicao.endDate,
        showTextOverlay:
          banner.showTextOverlay ?? defaultsParaEdicao.showTextOverlay,
      };
      formularioAoAbrir.current = { id: banner.id, ...inicial };
      setFormData(inicial);
      setProgramando(Boolean(inicial.startDate || inicial.endDate));
    } else {
      idDoBannerNovoRef.current = gerarUuidV4();
      setEditingBanner(null);
      setBannerMode(modoAoAbrirOBanner(null, lerModoDoEditor()));
      const defaultPosition =
        banner?.position || (selectedTab !== "all" ? selectedTab : "home_top");
      const inicial = defaultBannerFor(
        defaultPosition,
        banners.filter((b) => b.position === defaultPosition).length + 1,
      );
      formularioAoAbrir.current = { id: "", ...inicial };
      setFormData(inicial);
      setProgramando(Boolean(inicial.startDate || inicial.endDate));
    }
    setIsDialogOpen(true);
  };

  // O ouvinte vive a vida toda da tela, mas precisa da lista e da aba de AGORA
  // (posicao e ordem do banner novo): chama sempre o handler da ultima
  // renderizacao. Com a lista ainda carregando nao abre agora (ordem duplicada)
  // e deixa o pedido pendente: o efeito abaixo o consome quando a lista chegar.
  const abrirNovoBannerRef = useRef<() => void>(() => {});
  abrirNovoBannerRef.current = () => {
    if (!isLoaded) return;
    // Pedido atendido por este caminho (ou desnecessario): nao sobra pendente.
    consumirPedidoDeNovoBanner();
    if (isDialogOpen) return;
    handleOpenDialog();
  };

  useEffect(() => {
    const handleTriggerNewBanner = () => {
      abrirNovoBannerRef.current();
    };
    window.addEventListener(EVENTO_NOVO_BANNER, handleTriggerNewBanner);
    return () => {
      window.removeEventListener(EVENTO_NOVO_BANNER, handleTriggerNewBanner);
    };
  }, []);

  // Clique no cabecalho que chegou antes da tela montar/carregar: abre uma vez.
  useEffect(() => {
    if (!isLoaded) return;
    if (consumirPedidoDeNovoBanner() && !isDialogOpen) {
      abrirNovoBannerRef.current();
    }
  }, [isLoaded, isDialogOpen]);

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      // Enquanto o add/update está em voo, fechar apagaria o upload que a
      // gravação (se resolver) passaria a referenciar — banner quebrado no
      // ar. Ignora a tentativa: no sucesso o diálogo se fecha sozinho; na
      // falha ele segue aberto com o toast de erro e o lojista decide.
      if (isSubmittingRef.current) return;
      efetuouFechamentoRef.current = true;
      camposPendentes.current.clear();
      setTemRascunhoPendente(false);
      setPerguntandoDescarte(false);
      geracaoDoEditor.current += 1;
      setUploading(false);
      setProductSearch("");
      idDoBannerNovoRef.current = null;
      if (!isSavedRef.current) {
        const orfas = [
          ...new Set([
            imagemEnviadaNaoSalvaRef.current,
            imagemDesktopEnviadaNaoSalvaRef.current,
          ]),
        ].filter(
          (url): url is string =>
            Boolean(url) &&
            !imagemDoBannerEmUso(url!, banners) &&
            !products.some((p) => p.images?.includes(url!)),
        );
        for (const url of orfas) deleteStorageFile(url).catch(() => {});
        // Rascunho não pode recuperar um arquivo que este cancelamento apagou.
        try {
          const bruto = chaveDoRascunho
            ? localStorage.getItem(chaveDoRascunho)
            : null;
          if (chaveDoRascunho && bruto && orfas.length) {
            const rascunho = JSON.parse(bruto);
            if (orfas.includes(rascunho?.formData?.imageUrl)) {
              rascunho.formData.imageUrl = "";
            }
            if (orfas.includes(rascunho?.formData?.desktopImageUrl)) {
              rascunho.formData.desktopImageUrl = null;
            }
            localStorage.setItem(chaveDoRascunho, JSON.stringify(rascunho));
          }
        } catch {
          // Rascunho ausente/corrompido ou armazenamento bloqueado.
        }
        imagemEnviadaNaoSalvaRef.current = null;
        imagemDesktopEnviadaNaoSalvaRef.current = null;
      }
    }
    setIsDialogOpen(open);
  };

  const handleCloseDialog = () => {
    handleOpenChange(false);
  };

  solicitarFechamentoRef.current = (etapa) => {
    if (isSubmittingRef.current) return true;
    if (perguntandoDescarte) {
      setPerguntandoDescarte(false);
      return true;
    }
    const inicial = formularioAoAbrir.current;
    const perderia = etapa
      ? camposPendentes.current.has(etapa.campo)
      : camposPendentes.current.size > 0 ||
        edicaoPendenteAposSalvar ||
        (inicial && isBannerFormDirty(formData, inicial));
    if (perderia) {
      descarteDaEtapaRef.current = etapa?.aoDescartar ?? null;
      const ativo = document.activeElement;
      focoAntesDoDescarte.current =
        ativo instanceof HTMLElement && ativo !== document.body ? ativo : null;
      setPerguntandoDescarte(true);
      return true;
    }
    if (etapa) {
      // Sair da etapa não fecha o editor.
      etapa.aoDescartar();
      return true;
    }
    handleCloseDialog();
    return false;
  };

  const atualizarDataDoBanner = (
    campo: HTMLInputElement,
    chave: "startDate" | "endDate",
  ) => {
    const incompleta = campo.validity.badInput;
    if (incompleta) {
      (camposComEdicaoIncompleta.current ??= new WeakSet()).add(campo);
    } else {
      camposComEdicaoIncompleta.current?.delete(campo);
    }
    const data = incompleta
      ? DATA_INCOMPLETA
      : instanteDoCampoDoBanner(campo.value);
    setFormData((prev) => {
      const atual = chave === "startDate" ? prev.startDate : prev.endDate;
      return atual === data ? prev : { ...prev, [chave]: data };
    });
  };

  const conferirDataAoSairDoCampo = (
    campo: HTMLInputElement,
    chave: "startDate" | "endDate",
  ) => {
    // O Chromium não emite input/change se o valor antes e depois for "".
    if (
      campo.validity.badInput ||
      camposComEdicaoIncompleta.current?.has(campo)
    ) {
      atualizarDataDoBanner(campo, chave);
    }
  };

  const handleApplyDatePreset = (preset: "24h" | "weekend" | "7d" | "30d") => {
    // Calendário de Brasília, em qualquer aparelho (`datas-do-banner.ts`).
    const { inicio: start, fim: end } = periodoDoAtalhoDoBanner(preset);

    setFormData((prev) => ({
      ...prev,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
    }));

    toast.success("Programação de campanha aplicada!", {
      description: `Período: ${dataNoFusoDaLoja(start)} a ${dataNoFusoDaLoja(end)}`,
      icon: "📅",
    });
  };

  const handleOptimizeContrast = () => {
    const isBgLight = bgBrightnessType === "light";
    setFormData((prev) => {
      const updated = { ...prev };
      if (isBgLight) {
        updated.overlayColor = "#000000";
        updated.overlayOpacity = 60;
        updated.titleColor = "#FFFFFF";
        updated.subtitleColor = "#D1D5DB";
      } else {
        updated.overlayColor = "#000000";
        updated.overlayOpacity = 30;
        updated.titleColor = "#FFFFFF";
        updated.subtitleColor = "#D1D5DB";
      }

      const btnBg = prev.buttonBgColor || "#FFBF00";
      const btnText = prev.buttonTextColor || "#000000";
      const btnRatio = getContrastRatio(btnBg, btnText);
      if (btnRatio < 4.5) {
        const bgLum = getLuminance(btnBg);
        updated.buttonTextColor = bgLum > 0.5 ? "#000000" : "#FFFFFF";
      }
      return updated;
    });

    toast.success("Contraste otimizado com sucesso!", {
      icon: "⚡",
      description:
        "Escurecemos o fundo e ajustamos as cores para o texto ficar fácil de ler.",
    });
  };

  const handleAutoThemeFromImage = () => {
    if (extractedColors.length === 0) {
      toast.error("Nenhuma cor extraída da imagem ainda.");
      return;
    }

    setFormData((prev) => {
      const updated = { ...prev };
      const primaryColor = extractedColors[0];
      updated.buttonBgColor = primaryColor;

      const btnLum = getLuminance(primaryColor);
      updated.buttonTextColor = btnLum > 0.5 ? "#000000" : "#FFFFFF";

      updated.overlayColor = "#000000";
      updated.overlayOpacity = 45;
      updated.titleColor = "#FFFFFF";

      if (extractedColors.length > 1) {
        updated.subtitleColor = "#E5E7EB";
      } else {
        updated.subtitleColor = "#D1D5DB";
      }

      return updated;
    });

    toast.success("Tema inteligente gerado da imagem!", {
      icon: "🎨",
      description:
        "Definimos cores contrastantes com base na imagem do banner.",
    });
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    // Lê o arquivo e esvazia o campo ANTES de qualquer retorno antecipado: se
    // o campo guarda a escolha, escolher a MESMA foto de novo (depois de a
    // internet voltar, por exemplo) não dispara `change` e nada acontece.
    const input = e.target;
    const file = input.files?.[0];
    input.value = "";
    if (
      isSubmittingRef.current ||
      geracaoDoUploadPendente.current === geracaoDoEditor.current
    ) {
      return;
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description:
          "Você precisa estar online para fazer o upload de imagens.",
      });
      return;
    }
    if (!file) return;
    await enviarArquivo(file);
  };

  const enviarArquivo = async (file: File, aoIniciar?: () => void) => {
    let arquivoPronto = file;
    if (ehHeic(file)) {
      const geracaoAntesDoPreparo = geracaoDoEditor.current;
      const preparada = await prepararFoto(file);
      if (geracaoAntesDoPreparo !== geracaoDoEditor.current) return;
      if (preparada.recusa !== null) {
        toast.error(preparada.recusa);
        return;
      }
      arquivoPronto = preparada.arquivo;
    } else {
      const recusa = recusaDeFoto(file);
      if (recusa) {
        toast.error(recusa);
        return;
      }
      arquivoPronto = comTipoDaExtensao(file);
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Conecte-se à internet e escolha a imagem de novo.",
      });
      return;
    }
    if (
      isSubmittingRef.current ||
      geracaoDoUploadPendente.current === geracaoDoEditor.current
    ) {
      toast.error(
        "Aguarde o envio ou salvamento atual terminar e escolha a imagem de novo.",
      );
      return;
    }

    aoIniciar?.();

    const geracaoDoUpload = geracaoDoEditor.current;
    const campo = campoDeImagem;
    geracaoDoUploadPendente.current = geracaoDoUpload;
    setUploading(true);
    const loadingToast = toast.loading("Enviando imagem do banner...");
    const fim = marcarOperacaoSensivel("upload-de-banner");
    try {
      const url = await comPrazo(
        // Com as 3 cópias reduzidas (miniaturas da loja grátis).
        uploadBannerImage(arquivoPronto, { piramide: gerarPiramide }),
        PRAZO_DO_ENVIO_MS,
        undefined,
        apagarEnvioTardio,
      );
      // O upload pertence à abertura que o iniciou.
      if (geracaoDoUpload !== geracaoDoEditor.current) {
        deleteStorageFile(url).catch(() => {});
        toast.dismiss(loadingToast);
        return;
      }
      adotarImagemEnviada(url, campo);
      toast.success("Imagem enviada com sucesso", { id: loadingToast });
    } catch (error) {
      if (geracaoDoUpload !== geracaoDoEditor.current) {
        toast.dismiss(loadingToast);
        return;
      }
      toast.error(
        error instanceof PrazoEsgotado
          ? MENSAGEM_ENVIO_DEMOROU
          : error instanceof Error && error.name === "FotoIlegivel"
            ? MENSAGEM_FOTO_ILEGIVEL
            : "Erro ao enviar imagem",
        { id: loadingToast },
      );
    } finally {
      fim();
      if (geracaoDoUpload === geracaoDoEditor.current) {
        geracaoDoUploadPendente.current = null;
        setUploading(false);
      }
    }
  };

  const mostrarEFocarCampo = (id: string) => {
    requestAnimationFrame(() => {
      const campo = document.getElementById(id);
      const opcoes = campo?.closest("details");
      if (opcoes) opcoes.open = true;
      campo?.focus();
      campo?.scrollIntoView?.({ block: "center" });
    });
  };

  const guardarRascunhoDeBannerNovo = (
    idDoFormulario: string,
    sobrescreverOutroBanner: boolean,
  ) => {
    if (!chaveDoRascunho) return;
    try {
      if (!sobrescreverOutroBanner) {
        const atual = localStorage.getItem(chaveDoRascunho);
        if (atual) {
          try {
            if (
              situacaoDoRascunhoDoBanner(JSON.parse(atual), undefined) ===
              "ignorar"
            ) {
              return;
            }
          } catch {
            // Rascunho ilegível pode ser substituído.
          }
        }
      }
      const defaultPosition = selectedTab !== "all" ? selectedTab : "home_top";
      const defaultOrder =
        banners.filter((b) => b.position === defaultPosition).length + 1;
      const inicial = formularioAoAbrir.current ?? {
        id: "",
        ...defaultBannerFor(defaultPosition, defaultOrder),
      };
      const draftData: RascunhoDoBanner = {
        formData,
        editingBannerId: undefined,
        idDoFormulario,
        base: baseDoRascunho(inicial),
        imagemEnviadaNaoSalva: imagemEnviadaNaoSalvaRef.current,
        imagemDesktopEnviadaNaoSalva: imagemDesktopEnviadaNaoSalvaRef.current,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(chaveDoRascunho, JSON.stringify(draftData));
    } catch (erro) {
      console.warn("[AdminBannersView] Não consegui guardar o rascunho:", erro);
    }
  };

  const handleSubmit = async (gatilho: HTMLButtonElement | null = null) => {
    // A confirmação "Salvar mesmo assim" vale para ESTA chamada só: lida e
    // zerada antes de qualquer retorno antecipado (offline, salvando...),
    // senão sobraria `true` e pularia a pergunta no próximo banner vencido.
    const jaConfirmouFimVencido = fimVencidoConfirmadoRef.current;
    fimVencidoConfirmadoRef.current = false;
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description:
          "Você precisa estar online para salvar as alterações do banner.",
      });
      return;
    }
    if (
      isSubmittingRef.current ||
      geracaoDoUploadPendente.current === geracaoDoEditor.current ||
      geracaoDoRecortePendente.current === geracaoDoEditor.current
    ) {
      return;
    }
    const revisaoEnviada = revisaoDaDigitacao.current;
    setIsSubmitting(true);
    isSubmittingRef.current = true;
    const fim = marcarOperacaoSensivel("upload-de-banner");
    try {
      if (!formData.imageUrl) {
        toast.error("Falta a imagem do celular");
        setCampoDeImagem("imageUrl");
        mostrarEFocarCampo("banner-enviar-imagem");
        setIsSubmitting(false);
        return;
      }

      // A coluna da ordem é inteira: decimal, zero, negativo ou número
      // gigante diriam só "Erro ao salvar" depois da ida ao banco.
      const ordem = Number(formData.order);
      if (
        !Number.isInteger(ordem) ||
        ordem < 1 ||
        ordem > ORDEM_MAXIMA_DO_BANNER
      ) {
        toast.error(AVISO_DE_ORDEM_RECUSADA);
        setIsSubmitting(false);
        isSubmittingRef.current = false;
        return;
      }

      // Salvar pelo botão não é um submit HTML. Leia também a validade nativa
      // aqui: o valor pode ter continuado vazio sem emitir nenhum evento.
      const inicio =
        document.querySelector<HTMLInputElement>("#banner-start-date");
      const fimDoPeriodo =
        document.querySelector<HTMLInputElement>("#banner-end-date");
      const inicioNativoIncompleto = inicio?.validity.badInput;
      const fimNativoIncompleto = fimDoPeriodo?.validity.badInput;
      if (inicioNativoIncompleto) atualizarDataDoBanner(inicio, "startDate");
      if (fimNativoIncompleto) atualizarDataDoBanner(fimDoPeriodo, "endDate");
      if (
        inicioIncompleto ||
        fimIncompleto ||
        inicioNativoIncompleto ||
        fimNativoIncompleto
      ) {
        toast.error(MENSAGEM_DATA_INCOMPLETA);
        mostrarEFocarCampo(
          inicioIncompleto || inicioNativoIncompleto
            ? "banner-start-date"
            : "banner-end-date",
        );
        return;
      }

      // Datas sem sentido não salvam em silêncio: fim antes do início
      // bloqueia; fim que já passou (banner que nunca vai aparecer) pergunta.
      // Banner que já estava vencido e continua com a mesma data de fim não
      // pergunta de novo (a lojista não mexeu nas datas).
      const problemaDeData = problemaDasDatas(
        formData.startDate,
        formData.endDate,
      );
      const fimMudou =
        !editingBanner ||
        (editingBanner.endDate ?? null) !== (formData.endDate ?? null);
      if (
        problemaDeData === "fim-antes-do-inicio" ||
        (problemaDeData === "fim-ja-passou" &&
          fimMudou &&
          !jaConfirmouFimVencido)
      ) {
        if (problemaDeData === "fim-antes-do-inicio") {
          toast.error(MENSAGEM_FIM_ANTES_DO_INICIO);
          mostrarEFocarCampo("banner-end-date");
        } else {
          botaoDoBannerVencido.current = gatilho;
          setConfirmarFimVencido(true);
        }
        setIsSubmitting(false);
        isSubmittingRef.current = false;
        return;
      }

      // Endereço de site sem https:// (`wa.me/55...`) ganha o https://; sem
      // barra no começo ganha uma (como sempre foi); `javascript:`, `data:`,
      // `//outro-site` e afins não passam: a loja abriria o link ao tocar.
      const sanitizedLink = linkDoBannerParaSalvar(formData.link);
      if (sanitizedLink === null) {
        toast.error(AVISO_DE_LINK_RECUSADO);
        setIsSubmitting(false);
        isSubmittingRef.current = false;
        return;
      }

      const dataToSubmit = {
        ...formData,
        link: sanitizedLink,
        // O interruptor esconde os textos; não apaga a campanha nem suas cores.
        ...(bannerMode === "simple" ? { showTextOverlay: false } : {}),
      };

      // A bandeira de "salvo" e a limpeza do rascunho só valem DEPOIS do
      // salvar resolver: se o add/update falhar, o fechamento do diálogo
      // continua limpando o upload que não virou banner (e o rascunho
      // sobrevive para o lojista recuperar o formulário).
      if (editingBanner) {
        // Só o que a lojista mexeu: ativo, ordem e datas mudados em outro
        // aparelho não voltam ao retrato de quando este editor abriu.
        // Vazio, nulo e ausente contam como o mesmo "sem valor".
        const semNulo = (b: object) =>
          Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v ?? ""]));
        // `semNulo` só decide QUAIS chaves mudaram; o que viaja é o valor
        // original (data limpa vai como null, não como "").
        const mudou = camposQueMudaram(
          semNulo(dataToSubmit),
          semNulo({
            ...Object.fromEntries(
              Object.keys(dataToSubmit).map((k) => [k, ""]),
            ),
            ...editingBanner,
          }),
        );
        const mexidos: Record<string, unknown> = Object.fromEntries(
          Object.entries(dataToSubmit).filter(([k]) => k in mudou),
        );
        // Mexeu numa ponta do período: relê o banner e confere a OUTRA ponta
        // contra o banco, não contra a tela (que pode ser velha). As duas
        // datas viajam juntas, e a que ela não mexeu é a do banco.
        const mexeuNoInicio = "startDate" in mudou;
        const mexeuNoFim = "endDate" in mudou;
        if (mexeuNoInicio || mexeuNoFim) {
          let gravado: Banner | null | undefined;
          try {
            gravado = await lerBannerAtual(editingBanner.id);
          } catch {
            // Sem rede para reler: salva como sempre (só o que ela mexeu).
          }
          if (gravado) {
            const inicioFinal = mexeuNoInicio
              ? (dataToSubmit.startDate ?? null)
              : (gravado.startDate ?? null);
            const fimFinal = mexeuNoFim
              ? (dataToSubmit.endDate ?? null)
              : (gravado.endDate ?? null);
            if (
              !(mexeuNoInicio && mexeuNoFim) &&
              problemaDasDatas(inicioFinal, fimFinal) === "fim-antes-do-inicio"
            ) {
              toast.error(
                mensagemDataMudouEmOutroAparelho(
                  mexeuNoFim ? "inicio" : "fim",
                  mexeuNoFim ? gravado.startDate : gravado.endDate,
                ),
              );
              setIsSubmitting(false);
              isSubmittingRef.current = false;
              return;
            }
            mexidos.startDate = inicioFinal;
            mexidos.endDate = fimFinal;
          }
        }
        if (Object.keys(mexidos).length > 0) {
          await updateBanner(editingBanner.id, mexidos);
        }
      } else {
        idDoBannerNovoRef.current ??= gerarUuidV4();
        const idDoBannerNovo = idDoBannerNovoRef.current;
        guardarRascunhoDeBannerNovo(idDoBannerNovo, false);
        const criado = await addBanner(
          dataToSubmit as Required<Omit<Banner, "id">>,
          { idDoFormulario: idDoBannerNovo },
        );
        // A tentativa anterior já tinha gravado (a resposta se perdeu na
        // queda). O que está no ar é o que o banco guardou: se a lojista mexeu
        // depois, o editor fica aberto, já na edição dele, para salvar o resto.
        if (criado?.recuperadoAposConflito) {
          idDoBannerNovoRef.current = null;
          setEditingBanner(criado.bannerGravado);
          if (isBannerFormDirty(dataToSubmit, criado.bannerGravado)) {
            toast.info(
              "Este banner já estava salvo. Toque em Salvar de novo para gravar o que você mudou depois.",
            );
            return;
          }
        } else if (criado?.id) {
          // Se houve nova edição, o próximo salvar atualiza o banner criado.
          // A imagem enviada já está publicada e não é mais um upload órfão.
          idDoBannerNovoRef.current = null;
          setEditingBanner({ ...dataToSubmit, id: criado.id } as Banner);
        }
      }
      // O envio agora pertence ao banner publicado, mesmo se o editor continuar aberto.
      imagemEnviadaNaoSalvaRef.current = null;
      imagemDesktopEnviadaNaoSalvaRef.current = null;
      const mudouDuranteEnvio =
        JSON.stringify(formularioAtual.current.formData) !==
          JSON.stringify(formData) ||
        formularioAtual.current.bannerMode !== bannerMode ||
        revisaoDaDigitacao.current !== revisaoEnviada;
      if (mudouDuranteEnvio) {
        setEdicaoPendenteAposSalvar(true);
        if (editingBanner) {
          setEditingBanner({ ...editingBanner, ...dataToSubmit });
        }
        onSetDirtyRef.current?.(true);
        return;
      }
      isSavedRef.current = true;
      idDoBannerNovoRef.current = null;
      geracaoDoEditor.current += 1;
      camposPendentes.current.clear();
      setTemRascunhoPendente(false);
      setEdicaoPendenteAposSalvar(false);
      // Depois de o banner estar salvo: apagar o rascunho nunca vira "erro ao
      // salvar" (o armazenamento pode estar bloqueado). Só apaga se o rascunho
      // guardado for deste banner (ou já tiver vencido); o de outro banner fica.
      if (chaveDoRascunho) {
        let salvo: string | null = null;
        try {
          salvo = localStorage.getItem(chaveDoRascunho);
        } catch {
          salvo = null;
        }
        if (salvo) {
          let apagar = true;
          try {
            const rascunhoGuardado: unknown = JSON.parse(salvo);
            // Um banner NOVO ganha id no meio do caminho (queda sem resposta,
            // edição durante o envio): o rascunho gravado antes disso ainda não
            // traz id. Por isso vale o id do banner de AGORA e também o de
            // quando o editor abriu.
            const idAoAbrir = formularioAoAbrir.current?.id || undefined;
            const ehRascunho =
              typeof rascunhoGuardado === "object" &&
              rascunhoGuardado !== null &&
              !Array.isArray(rascunhoGuardado);
            apagar =
              !ehRascunho ||
              situacaoDoRascunhoDoBanner(
                rascunhoGuardado,
                editingBanner?.id || undefined,
              ) !== "ignorar" ||
              situacaoDoRascunhoDoBanner(rascunhoGuardado, idAoAbrir) !==
                "ignorar";
          } catch {
            // Rascunho ilegível não é de outro banner: sai, como sempre saiu.
          }
          if (apagar) apagarRascunhoDoBanner(chaveDoRascunho);
        }
      }
      setIsDialogOpen(false);
    } catch (error) {
      console.error("Erro ao salvar banner:", error);
      if (
        ehGravacaoIncerta(error) ||
        (error instanceof Error && error.name === "BannerOrdemNaoSalva")
      ) {
        // Sem resposta, pode ter gravado; se só a ordem falhou, já gravou.
        // A foto enviada deixa de ser "órfã
        // provada", então fechar o editor não pode apagá-la (apagar deixaria
        // um banner publicado sem imagem). O rascunho segue no editor.
        imagemEnviadaNaoSalvaRef.current = null;
        imagemDesktopEnviadaNaoSalvaRef.current = null;
        if (!editingBanner && idDoBannerNovoRef.current) {
          guardarRascunhoDeBannerNovo(idDoBannerNovoRef.current, true);
        }
      }
      if (
        !ehConsultaSemResposta(error) &&
        !(!editingBanner && mensagemDeErroDeSessaoDoPainel(error)) &&
        // Banner novo sem resposta: o hook já avisou que não se sabe e relê.
        !(!editingBanner && ehGravacaoIncerta(error)) &&
        !(
          error instanceof Error &&
          (error.name === "BannerIndisponivel" ||
            error.name === "BannerOrdemNaoSalva")
        )
      ) {
        toast.error("Erro ao salvar as configurações do banner.");
      }
    } finally {
      fim();
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  // A conexão caiu depois de o banner novo gravar e a lista relida já o traz:
  // o editor sai de "Novo Banner", e o próximo Salvar edita em vez de criar.
  useEffect(() => {
    const idNovo = idDoBannerNovoRef.current;
    if (
      !isDialogOpen ||
      editingBanner ||
      isSubmitting ||
      draftToRecover !== null ||
      !idNovo
    )
      return;
    const gravado = banners.find((b) => b.id === idNovo);
    if (!gravado) return;
    idDoBannerNovoRef.current = null;
    setEditingBanner(gravado);
    toast.info("O banner foi salvo. Agora você está na edição dele.");
  }, [banners, isDialogOpen, editingBanner, isSubmitting, draftToRecover]);

  const handleDelete = (id: string, imageUrl: string) => {
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para excluir banners.",
      });
      return;
    }
    setBannerToDelete({ id, imageUrl });
  };

  const confirmDeleteBanner = async () => {
    if (!bannerToDelete || acoesEmVooRef.current.has(bannerToDelete.id)) return;
    const alvo = bannerToDelete;
    acoesEmVooRef.current.add(alvo.id);
    setIsProcessing(true);
    setActiveAction({ id: alvo.id, type: "delete" });
    try {
      await deleteBanner(alvo.id, alvo.imageUrl);
    } catch (error) {
      console.error("Erro ao deletar banner:", error);
      // o toast de erro já foi dado no hook (useBanners)
    } finally {
      acoesEmVooRef.current.delete(alvo.id);
      setIsProcessing(acoesEmVooRef.current.size > 0 || reordenandoRef.current);
      setActiveAction((prev) => (prev?.id === alvo.id ? null : prev));
      setBannerToDelete(null);
    }
  };

  const handleToggleActive = async (banner: Banner) => {
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description:
          "Você precisa estar online para alternar a visibilidade do banner.",
      });
      return;
    }
    if (acoesEmVooRef.current.has(banner.id) || reordenandoRef.current) return;
    acoesEmVooRef.current.add(banner.id);
    setIsProcessing(true);
    setActiveAction({ id: banner.id, type: "toggle" });
    try {
      await updateBanner(banner.id, { active: !banner.active });
    } catch (error) {
      console.error("Erro ao alternar status do banner:", error);
      // Igual aos irmãos confirmDeleteBanner/moveBanner: sem isto o Switch só
      // voltava a ficar habilitado em silêncio e o lojista achava que a
      // troca tinha sido aplicada quando na verdade falhou.
      // Sem resposta: o hook já avisou que não se sabe se a mudança gravou.
      if (!ehConsultaSemResposta(error)) {
        toast.error("Erro ao alternar status do banner.");
      }
    } finally {
      acoesEmVooRef.current.delete(banner.id);
      setIsProcessing(acoesEmVooRef.current.size > 0 || reordenandoRef.current);
      setActiveAction((prev) => (prev?.id === banner.id ? null : prev));
    }
  };

  const reordenacaoFiltrada =
    searchQueryList.trim() !== "" || statusFilter !== "all";
  const moveBanner = async (banner: Banner, direction: "up" | "down") => {
    if (
      reordenandoRef.current ||
      acoesEmVooRef.current.size > 0 ||
      isProcessing ||
      reordenacaoFiltrada
    )
      return;
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description:
          "Você precisa estar online para alterar a ordem dos banners.",
      });
      return;
    }
    const bannersInPosition = banners
      .filter((b) => b.position === banner.position)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const currentIndex = bannersInPosition.findIndex((b) => b.id === banner.id);
    const targetIndex =
      direction === "up" ? currentIndex - 1 : currentIndex + 1;

    if (targetIndex >= 0 && targetIndex < bannersInPosition.length) {
      const targetBanner = bannersInPosition[targetIndex];
      reordenandoRef.current = true;
      setAnuncioDaOrdem("");
      movimentoPendente.current = { id: banner.id, indice: targetIndex };
      setIsProcessing(true);
      setActiveAction({ id: banner.id, type: direction });
      try {
        // A direção vai junto: o banco acha o vizinho de agora (outro
        // aparelho pode ter mudado a lista); `targetBanner` é o da tela.
        await reorderBanners(
          banner.id,
          targetBanner.id,
          direction === "up" ? "cima" : "baixo",
        );
      } catch (error) {
        console.error("Erro ao reordenar banners:", error);
        toast.error("Erro ao reordenar banners.");
      } finally {
        reordenandoRef.current = false;
        setIsProcessing(acoesEmVooRef.current.size > 0);
        setActiveAction((prev) => (prev?.id === banner.id ? null : prev));
      }
    }
  };

  const positions = [
    { value: "home_top", label: "Cabeçalho Inicial (Topo)" },
    { value: "home_middle", label: "Seção Intermediária (Meio)" },
    { value: "home_bottom", label: "Rodapé da Página (Base)" },
  ];

  // Compute Metrics
  const totalBanners = banners.length;
  // "Ligado" aqui é NO AR: banner vencido ou agendado não enche a vitrine.
  const agoraDasMetricas = new Date();
  const activeBanners = banners.filter((b) =>
    estaNoAr(b, agoraDasMetricas),
  ).length;
  const topActive = banners.some(
    (b) => b.position === "home_top" && estaNoAr(b, agoraDasMetricas),
  );
  const middleActive = banners.some(
    (b) => b.position === "home_middle" && estaNoAr(b, agoraDasMetricas),
  );
  const bottomActive = banners.some(
    (b) => b.position === "home_bottom" && estaNoAr(b, agoraDasMetricas),
  );
  const activeSectionsCount = [topActive, middleActive, bottomActive].filter(
    Boolean,
  ).length;
  const impactText =
    activeSectionsCount === 3
      ? "Máximo"
      : activeSectionsCount === 2
        ? "Alto"
        : activeSectionsCount === 1
          ? "Moderado"
          : "Nenhum";

  const visiblePositions =
    selectedTab === "all"
      ? positions
      : positions.filter((pos) => pos.value === selectedTab);

  const modelo = modeloDoBanner(formData.templateType);
  const ocupadoComImagem = uploading || isUploadingAdjusted || isSubmitting;
  const computadorSelecionado = campoDeImagem === "desktopImageUrl";
  const imagemSelecionada = computadorSelecionado
    ? formData.desktopImageUrl
    : formData.imageUrl;
  const dadosDaPrevia = { ...formData, imageUrl: imagemSelecionada || "" };
  const removerImagemDoComputador = () => {
    const orfa = imagemDesktopEnviadaNaoSalvaRef.current;
    imagemDesktopEnviadaNaoSalvaRef.current = null;
    if (
      orfa &&
      !imagemDoBannerEmUso(orfa, [...banners, { imageUrl: formData.imageUrl }])
    ) {
      deleteStorageFile(orfa).catch(() => {});
    }
    setFormData((prev) => ({ ...prev, desktopImageUrl: null }));
  };
  const escolherProduto = (produto: (typeof products)[number]) => {
    if (
      isSubmittingRef.current ||
      geracaoDoUploadPendente.current === geracaoDoEditor.current ||
      geracaoDoRecortePendente.current === geracaoDoEditor.current
    )
      return;
    setMostrarProdutos(false);
    // Mesmo preço que o cartão da vitrine anuncia; "A partir de" só quando as
    // opções à venda custam coisas diferentes.
    const vitrine = precoDeVitrine(produto);
    const precoEmTexto = formatCurrency(Number(vitrine.preco)).replaceAll(
      String.fromCharCode(160),
      " ",
    );
    if (modelo) {
      const orfa = imagemEnviadaNaoSalvaRef.current;
      if (
        orfa &&
        !imagemDoBannerEmUso(orfa, [
          ...banners,
          { desktopImageUrl: formData.desktopImageUrl },
        ])
      )
        deleteStorageFile(orfa).catch(() => {});
      imagemEnviadaNaoSalvaRef.current = null;
    }
    setFormData((prev) => ({
      ...prev,
      productId: produto.id,
      link: `/product-detail?id=${encodeURIComponent(produto.id)}`,
      ...(modelo
        ? {
            // Sem foto de verdade fica vazio (o "Salvar" avisa): a reserva
            // "Sem Imagem" de fora não pode virar a imagem do banner.
            imageUrl: soFotosReais(produto.images)[0] ?? "",
            // Só troca a sugestão automática: texto personalizado é da lojista.
            title:
              !prev.title ||
              prev.title === cortarTexto(selectedProduct?.name || "", 60)
                ? cortarTexto(produto.name, 60)
                : prev.title,
            subtitle:
              !prev.subtitle ||
              (selectedProduct &&
                prev.subtitle ===
                  cortarTexto(
                    `${prefixoDoPreco(precoDeVitrine(selectedProduct))} ${formatCurrency(Number(precoDeVitrine(selectedProduct).preco)).replaceAll(String.fromCharCode(160), " ")}`,
                    80,
                  ))
                ? cortarTexto(`${prefixoDoPreco(vitrine)} ${precoEmTexto}`, 80)
                : prev.subtitle,
            buttonText: prev.buttonText || "Comprar agora",
          }
        : {}),
    }));
  };

  return (
    <div
      ref={viewRef}
      data-porta-ajustes="banners"
      className="min-h-full w-full bg-admin-bg pb-admin font-sans text-zinc-400"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {anuncioDaOrdem}
      </p>
      <div
        data-ajuste-banner-pagina=""
        className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6 lg:max-w-7xl"
      >
        {isOffline && (
          <p
            id="aviso-offline-banners"
            role="status"
            className="rounded-xl border border-admin-border bg-admin-surface p-3 text-sm"
          >
            Você está offline. Conecte-se para alterar os banners.
          </p>
        )}
        {!isDialogOpen ? (
          <>
            <header data-ajuste-topo="" className="space-y-3">
              <div className="flex items-center justify-between">
                <AdminPageHeader
                  titulo={NOMES_DO_PAINEL["admin-banners"]}
                  propsDoTitulo={foco.propsDoTitulo}
                />
                <div className="flex items-center gap-2">
                  {/*
                    A porta de "Novo banner" no COMPUTADOR. A do celular mora
                    na barra de topo do AdminLayout, que e' `lg:hidden`: acima
                    de 1024px ela tem 0x0 px, e quem ja tem banners em topo,
                    meio e base ficava sem caminho para criar outro. Esta e'
                    `hidden lg:flex` — as duas nunca aparecem juntas.
                  */}
                  <button
                    type="button"
                    data-ajuste-banner-novo=""
                    disabled={isOffline}
                    aria-describedby={
                      isOffline ? "aviso-offline-banners" : undefined
                    }
                    onClick={pedirNovoBanner}
                    className={cn(
                      "hidden min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-bold transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-admin-bg active:scale-95 lg:flex",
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
                  <Button
                    variant="ghost"
                    className="min-h-11 min-w-11 text-zinc-400"
                    title="Como usar os Banners"
                    onClick={() => setShowHelpModal(true)}
                  >
                    <span aria-hidden="true">
                      <HelpCircle className="size-5" />
                    </span>
                  </Button>
                </div>
              </div>
              <p className="text-sm">
                O que aparece no topo, meio e base da sua loja.
              </p>
            </header>
            <details
              data-ajuste-banner-filtros=""
              open={desktop || opcoesDaListaAbertas}
              onToggle={(evento) => {
                if (!desktop)
                  setOpcoesDaListaAbertas(evento.currentTarget.open);
              }}
              className="rounded-2xl border border-admin-border bg-admin-surface p-3"
            >
              <summary className="flex min-h-11 cursor-pointer items-center text-sm text-white">
                Opções da lista · {activeBanners} ligados de {totalBanners}
              </summary>
              <div data-ajuste-banner-filtros-conteudo="">
                <p data-ajuste-banner-resumo="" className="py-3 text-sm">
                  Preenchimento: {impactText}.{" "}
                  {banners.filter((b) => b.position === "home_top").length} no
                  topo ·{" "}
                  {banners.filter((b) => b.position === "home_middle").length}{" "}
                  no meio ·{" "}
                  {banners.filter((b) => b.position === "home_bottom").length}{" "}
                  na base.
                </p>
                <div
                  data-ajuste-banner-posicoes=""
                  className="flex flex-wrap gap-2"
                >
                  {(
                    [
                      ["all", "Todos"],
                      ["home_top", "Topo"],
                      ["home_middle", "Meio"],
                      ["home_bottom", "Base"],
                    ] as const
                  ).map(([id, rotulo]) => (
                    <Button
                      key={id}
                      variant="outline"
                      aria-pressed={selectedTab === id}
                      className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                      onClick={() => setSelectedTab(id)}
                    >
                      {rotulo}
                    </Button>
                  ))}
                  <Button
                    variant="outline"
                    data-ajuste-banner-modo=""
                    className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                    onClick={() =>
                      setViewMode((prev) =>
                        prev === "detailed" ? "compact" : "detailed",
                      )
                    }
                  >
                    {viewMode === "detailed"
                      ? "Visualização Compacta"
                      : "Visualização Detalhada"}
                  </Button>
                </div>
                <Input
                  id="banner-search-input"
                  aria-label="Buscar campanhas"
                  className="mt-3 min-h-11 border-admin-border bg-admin-bg text-white lg:max-w-xl"
                  placeholder="Buscar campanhas..."
                  value={searchQueryList}
                  onChange={(e) => setSearchQueryList(e.target.value)}
                />
                <CampoDeEscolha
                  id="banner-status-filter"
                  rotulo="Situação"
                  className="mt-3 lg:max-w-sm"
                  valor={statusFilter}
                  aoMudar={setStatusFilter}
                  opcoes={[
                    { valor: "all", rotulo: "Todos" },
                    { valor: "active", rotulo: "No ar" },
                    { valor: "paused", rotulo: "Pausados" },
                    { valor: "scheduled", rotulo: "Agendados" },
                    { valor: "expired", rotulo: "Expirados" },
                  ]}
                />
                <Button
                  variant="ghost"
                  className="min-h-11 text-white"
                  onClick={() => {
                    setSearchQueryList("");
                    setStatusFilter("all");
                  }}
                >
                  Limpar Filtros
                </Button>
              </div>
            </details>
            {!isLoaded && banners.length === 0 ? (
              <div aria-label="Carregando banners" className="space-y-3">
                <Skeleton className="h-44 w-full rounded-2xl" />
                <Skeleton className="h-44 w-full rounded-2xl" />
              </div>
            ) : banners.length === 0 && erroDeLeitura ? (
              <div
                role="alert"
                className="flex flex-wrap items-center gap-3 rounded-3xl border border-admin-border bg-admin-surface p-4 text-red-300"
              >
                <AlertCircle aria-hidden="true" className="size-5 shrink-0" />
                <p className="min-w-0 flex-1 text-sm leading-relaxed">
                  Não foi possível carregar os banners. Verifique a internet e
                  tente de novo.
                </p>
                <Button
                  variant="outline"
                  className="min-h-11 border-solid"
                  disabled={relendoBanners}
                  onClick={() => void tentarLerBannersDeNovo()}
                >
                  {relendoBanners ? "Tentando…" : "Tentar de novo"}
                </Button>
              </div>
            ) : filteredBannersList.length === 0 ? (
              <div
                data-ajuste-banner-estado=""
                className="rounded-3xl border border-dashed border-admin-border bg-admin-surface p-6 text-center"
              >
                <h2 className="font-semibold text-white">
                  Nenhum Banner encontrado
                </h2>
                <p className="mt-2 text-sm">
                  {banners.length
                    ? "Tente ajustar a busca ou os filtros."
                    : "Crie seu primeiro banner com um modelo ou envie sua imagem."}
                </p>
              </div>
            ) : (
              visiblePositions.map((pos) => {
                const lista = filteredBannersList
                  .filter((b) => b.position === pos.value)
                  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
                const todosNaPosicao = banners
                  .filter((b) => b.position === pos.value)
                  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
                return (
                  <section
                    key={pos.value}
                    data-ajuste-banner-lista={viewMode}
                    className="space-y-3 2xl:grid 2xl:grid-cols-2 2xl:items-start 2xl:gap-4 2xl:space-y-0"
                  >
                    <h2 className="flex justify-between text-xs font-semibold uppercase tracking-wider 2xl:col-span-2">
                      <span>{pos.label}</span>
                      <span>
                        {lista.length}{" "}
                        {lista.length === 1 ? "banner" : "banners"}
                      </span>
                    </h2>
                    {lista.length ? (
                      lista.map((b) => (
                        <CartaoDoBanner
                          key={b.id}
                          banner={b}
                          produtoPausado={idsDeProdutosPausados.has(
                            idDoProdutoDoLink(b.link) ?? "",
                          )}
                          produtoExcluido={idsDeProdutosExcluidos.has(
                            idDoProdutoDoLink(b.link) ?? "",
                          )}
                          avisoDePreco={avisosDePrecoVelho.get(b.id) ?? null}
                          posicaoCurta={null}
                          indice={todosNaPosicao.findIndex(
                            (t) => t.id === b.id,
                          )}
                          total={todosNaPosicao.length}
                          detalhado={viewMode === "detailed"}
                          reordenacaoFiltrada={reordenacaoFiltrada}
                          isProcessing={isProcessing}
                          isOffline={isOffline}
                          activeAction={activeAction}
                          onMover={moveBanner}
                          onAlternar={handleToggleActive}
                          onEditar={handleOpenDialog}
                          onExcluir={handleDelete}
                          toqueCedo={toqueCedoNaLista}
                        />
                      ))
                    ) : todosNaPosicao.length ? (
                      <p className="rounded-2xl border border-dashed border-admin-border p-4 text-center text-sm 2xl:col-span-2">
                        Nenhum banner com este filtro
                      </p>
                    ) : (
                      <Button
                        variant="outline"
                        className="min-h-11 w-full border-solid border-admin-border bg-admin-surface text-white 2xl:col-span-2"
                        disabled={isOffline}
                        onClick={() =>
                          handleOpenDialog({ position: pos.value } as Banner)
                        }
                      >
                        Adicionar Primeiro Banner
                      </Button>
                    )}
                  </section>
                );
              })
            )}
          </>
        ) : (
          // A lista de escolha abre num portal, mas o React leva o `input`
          // dela até aqui: digitar na busca da lista também conta como
          // digitação e, durante um envio, marca "mudou durante o envio". É o
          // lado seguro (no pior caso pede salvar de novo). Hoje nenhuma lista
          // do editor tem busca (todas têm menos de 10 opções); a escolha em
          // si chega pelo `formData`, que o envio compara inteiro.
          <RascunhosBufferizados.Provider value={informarRascunho}>
            <div
              inert={perguntandoDescarte}
              data-ajuste-banner-etapa={tela}
              onInputCapture={() => {
                revisaoDaDigitacao.current += 1;
              }}
              className="space-y-6 lg:mx-auto lg:w-full lg:max-w-2xl"
            >
              {/* Sem seta de voltar aqui: o "Voltar" da barra superior do painel
                (backOverride, mais abaixo) é o único e já fecha este editor,
                ou volta uma etapa quando a pessoa está em Modelos ou IA. */}
              <header data-ajuste-topo="" className="flex items-center gap-3">
                <AdminPageHeader
                  titulo={editingBanner ? "Editar Banner" : "Novo Banner"}
                  tituloEncolhe
                />
              </header>
              {draftToRecover && (
                <aside className="space-y-3 rounded-2xl border border-admin-border bg-admin-surface p-4">
                  <p className="text-sm text-white">
                    Rascunho salvo {distanciaCurta(draftToRecover.savedAt)}.
                    Deseja recuperar?
                  </p>
                  {bannerMudouDepoisDoRascunho(
                    draftToRecover.base,
                    editingBanner,
                  ) && (
                    <p className="text-sm text-white">
                      {AVISO_BANNER_ALTERADO_DEPOIS}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                      onClick={() => {
                        if (chaveDoRascunho)
                          apagarRascunhoDoBanner(chaveDoRascunho);
                        if (!editingBanner) {
                          idDoBannerNovoRef.current = gerarUuidV4();
                        }
                        setDraftToRecover(null);
                      }}
                    >
                      Descartar
                    </Button>
                    <Button
                      className="min-h-11 bg-white text-zinc-950 ring-1 ring-inset ring-admin-border-strong hover:ring-current"
                      onClick={() => {
                        // O banner de AGORA com só o que ela editou por cima.
                        const recuperado = rascunhoSobreOBannerDeHoje(
                          draftToRecover,
                          {
                            ...defaultBannerFor(
                              editingBanner?.position || "home_top",
                              editingBanner?.order || 1,
                            ),
                            ...formData,
                          },
                        );
                        if (!editingBanner) {
                          const idDoRascunho = lerUuidValido(
                            draftToRecover.idDoFormulario,
                          );
                          if (idDoRascunho) {
                            idDoBannerNovoRef.current = idDoRascunho;
                          }
                        }
                        // O marcador de upload no rascunho não prova que o arquivo
                        // CONTINUA órfão: uma gravação pode ter sido aceita sem
                        // resposta. Recuperar nunca concede permissão de apagá-lo.
                        // Só conserva propriedade de um envio desta abertura que
                        // a recuperação não substituiu.
                        if (recuperado.imageUrl !== formData.imageUrl) {
                          imagemEnviadaNaoSalvaRef.current = null;
                        }
                        if (
                          recuperado.desktopImageUrl !==
                          formData.desktopImageUrl
                        ) {
                          imagemDesktopEnviadaNaoSalvaRef.current = null;
                        }
                        setFormData(recuperado);
                        setProgramando(
                          Boolean(recuperado.startDate || recuperado.endDate),
                        );
                        setBannerMode((m) =>
                          modeloDoBanner(recuperado.templateType)
                            ? "complete"
                            : modoAoAbrirOBanner(recuperado, m),
                        );
                        setTela("editor");
                        setDraftToRecover(null);
                      }}
                    >
                      Recuperar
                    </Button>
                  </div>
                </aside>
              )}
              {tela === "jeito" ? (
                <EscolherCriacaoDoBanner aoEscolher={setTela} />
              ) : tela === "modelos" ? (
                <GaleriaDeBanners
                  fotoUrl={products[0]?.images?.[0]}
                  aoEscolher={(m) => {
                    setBannerMode("complete");
                    setFormData((prev) => ({
                      ...prev,
                      templateType: templateTypeDoModelo(m),
                      overlayColor:
                        m === "claro" || m === "vitrine"
                          ? "#EDEDF0"
                          : "#2A2A31",
                      buttonText: "Comprar agora",
                      badgeText: m === "lancamento" ? "LANÇAMENTO" : "",
                      showTextOverlay: true,
                    }));
                    setTela("editor");
                  }}
                />
              ) : tela === "ia" ? (
                <CriarBannerComIa
                  nomeDaLoja={config?.storeName ?? undefined}
                  produtoInicial={selectedProduct?.name}
                  aoTerAlgoParaPerder={informarTelaDaIa}
                  aoEscolherImagem={(file) => {
                    void enviarArquivo(file, () => setTela("editor"));
                  }}
                />
              ) : (
                <div data-ajuste-banner-estudio="" className="space-y-6">
                  <section
                    data-ajuste-banner-previa=""
                    className="space-y-3"
                    aria-label="Prévia ao vivo"
                  >
                    <p hidden data-ajuste-banner-rotulo-previa="">
                      Prévia ao vivo
                    </p>
                    <div className="flex items-center justify-between text-sm">
                      <h2 className="font-medium text-white">
                        {modelo
                          ? `Modelo ${INFO_DOS_MODELOS.find((m) => m.id === modelo)?.nome}`
                          : "Imagem própria"}
                      </h2>
                      <Button
                        variant="ghost"
                        className="min-h-11 text-zinc-400"
                        onClick={() => setIsPreviewCollapsed((prev) => !prev)}
                      >
                        {isPreviewCollapsed
                          ? "Expandir pré-visualização"
                          : "Recolher pré-visualização"}
                      </Button>
                    </div>
                    {!isPreviewCollapsed &&
                      (modelo ? (
                        <div
                          data-tema-fixo=""
                          className={cn(
                            "overflow-hidden rounded-2xl",
                            computadorSelecionado
                              ? "aspect-[4/1]"
                              : "aspect-[2/1]",
                          )}
                        >
                          <BannerPronto
                            banner={{
                              ...defaultBannerFor("home_top", 1),
                              ...dadosDaPrevia,
                              id: "previa",
                            }}
                          />
                        </div>
                      ) : (
                        <PreviaImagemPropria
                          formData={dadosDaPrevia}
                          computador={computadorSelecionado}
                          comTexto={bannerMode === "complete"}
                        />
                      ))}
                  </section>
                  <div data-ajuste-banner-campos="" className="space-y-6">
                    {(modelo || destinationMode === "product") && (
                      <section
                        className="space-y-3"
                        aria-labelledby="produto-do-banner"
                      >
                        <h2
                          id="produto-do-banner"
                          className="text-sm font-semibold text-white"
                        >
                          Produto
                        </h2>
                        {selectedProduct && (
                          <div className="flex items-center gap-3 rounded-2xl border border-admin-border bg-admin-surface p-3">
                            {selectedProduct.images?.[0] && (
                              <img
                                src={selectedProduct.images[0]}
                                alt=""
                                className="size-12 rounded-xl object-cover"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="line-clamp-2 break-words text-sm text-white">
                                {selectedProduct.name}
                              </p>
                              <p className="text-sm">
                                {formatCurrency(
                                  Number(precoDeVitrine(selectedProduct).preco),
                                )}{" "}
                                · foto e link do produto
                              </p>
                            </div>
                            <Button
                              variant="ghost"
                              className="min-h-11 text-white"
                              disabled={ocupadoComImagem}
                              onClick={() => {
                                setProductSearch("");
                                setMostrarProdutos(true);
                              }}
                            >
                              Trocar
                            </Button>
                          </div>
                        )}
                        {selectedProduct?.isActive === false && (
                          <p
                            role="status"
                            className="text-sm font-medium text-amber-400"
                          >
                            {AVISO_PRODUTO_PAUSADO}
                          </p>
                        )}
                        {(!modelo || !selectedProduct || mostrarProdutos) && (
                          <>
                            <Label
                              htmlFor="banner-product-search"
                              className="sr-only"
                            >
                              Buscar produto
                            </Label>
                            <Input
                              id="banner-product-search"
                              className="min-h-11 border-admin-border bg-admin-surface text-white"
                              placeholder="Pesquise o produto pelo nome para vincular..."
                              value={productSearch}
                              onChange={(e) => setProductSearch(e.target.value)}
                            />
                            <div className="max-h-60 space-y-2 overflow-y-auto">
                              {filteredProducts.slice(0, 20).map((p) => (
                                <div
                                  key={p.id}
                                  className="flex items-center justify-between gap-2 rounded-xl border border-admin-border bg-admin-surface px-3"
                                >
                                  <button
                                    type="button"
                                    className="line-clamp-2 min-h-11 min-w-0 flex-1 break-words py-2 text-left text-sm text-white"
                                    disabled={ocupadoComImagem}
                                    onClick={() => escolherProduto(p)}
                                  >
                                    {p.name}
                                  </button>
                                  {p.isActive === false && (
                                    <span className="text-xs font-medium text-amber-400">
                                      Pausado
                                    </span>
                                  )}
                                  <span className="text-xs">
                                    {formatCurrency(
                                      Number(precoDeVitrine(p).preco),
                                    )}
                                  </span>
                                </div>
                              ))}
                              {filteredProducts.length > 20 && (
                                <p
                                  className="text-xs text-zinc-400"
                                  role="status"
                                >
                                  mostrando 20 de {filteredProducts.length}:
                                  refine a busca
                                </p>
                              )}
                              {filteredProducts.length === 0 && (
                                <p className="text-sm">
                                  Nenhum produto correspondente encontrado. Você
                                  também pode usar outra foto.
                                </p>
                              )}
                            </div>
                          </>
                        )}
                      </section>
                    )}
                    <section
                      className="space-y-3"
                      aria-label="Imagem por dispositivo"
                    >
                      <h2 hidden data-ajuste-banner-titulo-imagem="">
                        Imagem por dispositivo
                      </h2>
                      <div
                        className="flex flex-wrap gap-2"
                        role="group"
                        aria-label="Versão da imagem"
                      >
                        {(["imageUrl", "desktopImageUrl"] as const).map(
                          (campo) => (
                            <Button
                              key={campo}
                              type="button"
                              variant="outline"
                              className="min-h-11 border-solid border-admin-border bg-admin-surface text-white"
                              disabled={ocupadoComImagem}
                              aria-pressed={campoDeImagem === campo}
                              style={
                                campoDeImagem === campo
                                  ? {
                                      outline: "2px solid currentColor",
                                      outlineOffset: "-2px",
                                    }
                                  : undefined
                              }
                              onClick={() => setCampoDeImagem(campo)}
                            >
                              {campo === "imageUrl"
                                ? "Celular (2:1)"
                                : "Computador (4:1)"}
                            </Button>
                          ),
                        )}
                      </div>
                      <p className="text-xs">
                        Cada versão tem sua própria imagem e seu próprio
                        recorte.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          id="banner-enviar-imagem"
                          variant="outline"
                          className="min-h-11 border-solid border-admin-border bg-admin-surface text-white"
                          disabled={ocupadoComImagem}
                          onClick={() =>
                            document.getElementById("banner-upload")?.click()
                          }
                        >
                          {modelo ? "Usar outra foto" : "Enviar imagem"}
                        </Button>
                        {imagemSelecionada && (
                          <Button
                            variant="outline"
                            className="min-h-11 border-solid border-admin-border bg-admin-surface text-white"
                            disabled={ocupadoComImagem}
                            onClick={() => openAdjuster(imagemSelecionada!)}
                          >
                            Ajustar
                          </Button>
                        )}
                      </div>
                      {computadorSelecionado &&
                        (formData.desktopImageUrl ? (
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={ocupadoComImagem}
                            onClick={removerImagemDoComputador}
                            className="min-h-11"
                          >
                            Remover versão de computador
                          </Button>
                        ) : (
                          <p role="status" className="text-xs">
                            Este banner não aparece no computador enquanto você
                            não configurar esta versão.
                          </p>
                        ))}
                      {imagemSelecionada && !modelo && (
                        <img
                          src={imagemSelecionada}
                          alt={
                            computadorSelecionado
                              ? "Imagem do computador"
                              : "Miniatura do banner"
                          }
                          className={cn(
                            "h-16 rounded-xl object-cover",
                            computadorSelecionado ? "w-64" : "w-32",
                          )}
                        />
                      )}
                      <Input
                        id="banner-upload"
                        name="banner-upload"
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={ocupadoComImagem}
                        onChange={handleFileUpload}
                      />
                      <p className="text-xs">
                        {computadorSelecionado
                          ? "Computador · recomendado 1920 × 480 px (4:1)."
                          : "Celular · recomendado 1200 × 600 px (2:1)."}
                      </p>
                    </section>
                    {modelo && (
                      <CamposDeTextoDoBanner
                        formData={formData}
                        aoMudar={setFormData}
                      />
                    )}
                    {modelo && (
                      <section className="space-y-3">
                        <h2 className="text-sm font-semibold text-white">
                          Cor do modelo
                        </h2>
                        <div className="flex flex-wrap gap-2">
                          {[
                            ...CORES_DO_MODELO,
                            {
                              id: "loja",
                              rotulo: "Loja",
                              hex: config?.primaryColor || "#2A2A31",
                            },
                          ].map((c) => (
                            <button
                              type="button"
                              key={c.id}
                              aria-pressed={formData.overlayColor === c.hex}
                              onClick={() =>
                                setFormData((prev) => ({
                                  ...prev,
                                  overlayColor: c.hex,
                                }))
                              }
                              className="flex min-h-11 min-w-11 flex-col items-center gap-1 rounded-xl border border-solid border-admin-border-strong bg-admin-surface p-2 text-xs text-white"
                            >
                              <span
                                className={cn(
                                  "size-8 rounded-full shadow-[inset_0_0_0_1px_hsl(var(--admin-border-strong))]",
                                  formData.overlayColor === c.hex &&
                                    "ring-2 ring-current ring-offset-2 ring-offset-admin-bg",
                                )}
                                style={{ backgroundColor: c.hex }}
                                aria-hidden="true"
                              />
                              {c.rotulo}
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                    <details className="rounded-2xl border border-admin-border bg-admin-surface p-4">
                      <summary className="flex min-h-11 cursor-pointer items-center font-medium text-white">
                        Mais opções
                      </summary>
                      <div className="space-y-5 pt-4">
                        <CampoDeEscolha
                          id="banner-position"
                          rotulo="Onde aparece"
                          valor={formData.position ?? ""}
                          opcoes={positions.map((p) => ({
                            valor: p.value,
                            rotulo: p.label,
                          }))}
                          aoMudar={(valor) => {
                            const position = valor as Banner["position"];
                            setFormData((prev) => ({
                              ...prev,
                              position,
                              order:
                                editingBanner &&
                                position === editingBanner.position
                                  ? editingBanner.order || 1
                                  : banners.filter(
                                      (b) =>
                                        b.position === position &&
                                        b.id !== editingBanner?.id,
                                    ).length + 1,
                            }));
                          }}
                        />
                        <Label
                          htmlFor={
                            bannerMode === "simple"
                              ? "banner-simple-order"
                              : "banner-order"
                          }
                        >
                          Ordem de exibição
                        </Label>
                        <Input
                          id={
                            bannerMode === "simple"
                              ? "banner-simple-order"
                              : "banner-order"
                          }
                          type="number"
                          min={1}
                          max={ORDEM_MAXIMA_DO_BANNER}
                          step={1}
                          className="min-h-11 border-admin-border bg-admin-bg text-white"
                          value={formData.order ?? ""}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              order: Number(e.target.value),
                            }))
                          }
                        />
                        <div className="flex min-h-11 items-center justify-between">
                          <Label htmlFor="banner-active">Banner ativo</Label>
                          <InterruptorDoBanner
                            id="banner-active"
                            checked={formData.active ?? true}
                            onCheckedChange={(active) =>
                              setFormData((prev) => ({ ...prev, active }))
                            }
                          />
                        </div>
                        <section className="space-y-3">
                          <h2 className="text-sm font-semibold text-white">
                            Ao tocar no banner
                          </h2>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                              onClick={() => {
                                setDestinationMode("none");
                                setFormData((prev) => ({
                                  ...prev,
                                  link: "",
                                  productId: "",
                                }));
                              }}
                            >
                              Apenas Foto
                            </Button>
                            <Button
                              variant="outline"
                              className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                              onClick={() => setDestinationMode("product")}
                            >
                              Abrir Produto
                            </Button>
                            <Button
                              variant="outline"
                              className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                              onClick={() => {
                                setDestinationMode("route");
                                setFormData((prev) => ({
                                  ...prev,
                                  link: LINK_DA_PAGINA_DA_LOJA,
                                  productId: "",
                                }));
                              }}
                            >
                              Página da Loja · Home, Ofertas
                            </Button>
                            <Button
                              variant="outline"
                              className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                              onClick={() => setDestinationMode("custom")}
                            >
                              Link / URL
                            </Button>
                          </div>
                          {destinationMode === "route" && (
                            <div className="flex flex-wrap gap-2">
                              {dynamicRouteSuggestions.map((r) => (
                                <Button
                                  key={r.path}
                                  variant="outline"
                                  aria-pressed={formData.link === r.path}
                                  className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                                  onClick={() =>
                                    setFormData((prev) => ({
                                      ...prev,
                                      link: r.path,
                                      productId: "",
                                    }))
                                  }
                                >
                                  {r.label} {r.path && `(${r.path})`}
                                </Button>
                              ))}
                            </div>
                          )}
                          <Label htmlFor="banner-link-custom">Link</Label>
                          <LocalBufferedInput
                            id="banner-link-custom"
                            value={formData.link || ""}
                            useShadcn
                            className="min-h-11 border-admin-border bg-admin-bg text-white"
                            validate={avisoDoLinkDigitado}
                            onFlush={(val) =>
                              setFormData((prev) => ({
                                ...prev,
                                link: linkDoBannerParaSalvar(val)?.startsWith(
                                  "https://",
                                )
                                  ? linkDoBannerParaSalvar(val)!
                                  : val,
                              }))
                            }
                          />
                        </section>
                        <section className="space-y-3">
                          <div className="flex min-h-11 items-center justify-between">
                            <Label htmlFor="banner-scheduling-toggle">
                              Programar datas
                            </Label>
                            <InterruptorDoBanner
                              id="banner-scheduling-toggle"
                              checked={programando}
                              onCheckedChange={(checked) => {
                                setProgramando(checked);
                                if (checked) handleApplyDatePreset("24h");
                                else
                                  setFormData((prev) => ({
                                    ...prev,
                                    startDate: null,
                                    endDate: null,
                                  }));
                              }}
                            />
                          </div>
                          {programando && (
                            <>
                              <div className="flex flex-wrap gap-2">
                                {(
                                  [
                                    ["24h", "Próximas 24h"],
                                    ["weekend", "Fim de Semana"],
                                    ["7d", "7 Dias"],
                                    ["30d", "30 Dias"],
                                  ] as const
                                ).map(([valor, rotulo]) => (
                                  <Button
                                    key={valor}
                                    variant="outline"
                                    className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                                    onClick={() => handleApplyDatePreset(valor)}
                                  >
                                    {rotulo}
                                  </Button>
                                ))}
                              </div>
                              <Label htmlFor="banner-start-date">
                                Data/Hora de Início (horário de Brasília)
                              </Label>
                              <Input
                                id="banner-start-date"
                                type="datetime-local"
                                className="min-h-11 border-admin-border bg-admin-bg text-white"
                                value={campoDoBannerDoInstante(
                                  formData.startDate,
                                )}
                                aria-invalid={inicioIncompleto || undefined}
                                aria-describedby={
                                  inicioIncompleto
                                    ? "banner-start-date-error"
                                    : undefined
                                }
                                onChange={(e) =>
                                  atualizarDataDoBanner(
                                    e.currentTarget,
                                    "startDate",
                                  )
                                }
                                onBlur={(e) =>
                                  conferirDataAoSairDoCampo(
                                    e.currentTarget,
                                    "startDate",
                                  )
                                }
                                // A validade pode mudar enquanto value continua vazio.
                                onInput={(e) => {
                                  if (e.currentTarget.value === "") {
                                    atualizarDataDoBanner(
                                      e.currentTarget,
                                      "startDate",
                                    );
                                  }
                                }}
                              />
                              {inicioIncompleto && (
                                <p
                                  id="banner-start-date-error"
                                  role="alert"
                                  className="text-sm text-rose-400"
                                >
                                  {MENSAGEM_DATA_INCOMPLETA}
                                </p>
                              )}
                              <Label htmlFor="banner-end-date">
                                Data/Hora de Fim (horário de Brasília)
                              </Label>
                              <Input
                                id="banner-end-date"
                                type="datetime-local"
                                className="min-h-11 border-admin-border bg-admin-bg text-white"
                                value={campoDoBannerDoInstante(
                                  formData.endDate,
                                )}
                                aria-invalid={fimIncompleto || undefined}
                                aria-describedby={
                                  fimIncompleto
                                    ? "banner-end-date-error"
                                    : undefined
                                }
                                onChange={(e) =>
                                  atualizarDataDoBanner(
                                    e.currentTarget,
                                    "endDate",
                                  )
                                }
                                onBlur={(e) =>
                                  conferirDataAoSairDoCampo(
                                    e.currentTarget,
                                    "endDate",
                                  )
                                }
                                onInput={(e) => {
                                  if (e.currentTarget.value === "") {
                                    atualizarDataDoBanner(
                                      e.currentTarget,
                                      "endDate",
                                    );
                                  }
                                }}
                              />
                              {fimIncompleto && (
                                <p
                                  id="banner-end-date-error"
                                  role="alert"
                                  className="text-sm text-rose-400"
                                >
                                  {MENSAGEM_DATA_INCOMPLETA}
                                </p>
                              )}
                              {!inicioIncompleto &&
                                !fimIncompleto &&
                                (problemaDasDatas(
                                  formData.startDate,
                                  formData.endDate,
                                ) === "fim-antes-do-inicio" ? (
                                  <p
                                    role="alert"
                                    className="text-sm text-rose-400"
                                  >
                                    {MENSAGEM_FIM_ANTES_DO_INICIO}
                                  </p>
                                ) : (
                                  formData.endDate && (
                                    <p className="text-sm">
                                      {fimDoBannerEmTexto(formData.endDate)}
                                    </p>
                                  )
                                ))}
                              {schedulingConflicts.activeCount > 0 && (
                                <p className="text-sm">
                                  Neste período:{" "}
                                  {schedulingConflicts.activeCount}{" "}
                                  {schedulingConflicts.activeCount === 1
                                    ? "banner ligado"
                                    : "banners ligados"}{" "}
                                  neste setor.{" "}
                                  {schedulingConflicts.list
                                    .map((b) => b.title || "Sem título")
                                    .join(", ")}
                                </p>
                              )}
                            </>
                          )}
                        </section>
                        {!modelo && (
                          <>
                            <div className="flex min-h-11 items-center justify-between">
                              <Label htmlFor="banner-textos">
                                Textos sobre a imagem
                              </Label>
                              <InterruptorDoBanner
                                id="banner-textos"
                                checked={bannerMode === "complete"}
                                onCheckedChange={(checked) =>
                                  escolherOModo(checked ? "complete" : "simple")
                                }
                              />
                            </div>
                            {bannerMode === "complete" && (
                              <>
                                <CamposDeTextoDoBanner
                                  formData={formData}
                                  aoMudar={setFormData}
                                />
                                <div
                                  className="flex flex-wrap gap-2"
                                  aria-label="Sugestões de botão"
                                >
                                  {[
                                    "Ver Produto",
                                    "Comprar Agora",
                                    "Aproveitar Oferta",
                                    "Confira",
                                    "",
                                  ].map((texto) => (
                                    <Button
                                      key={texto}
                                      variant="outline"
                                      className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                                      onClick={() =>
                                        setFormData((prev) => ({
                                          ...prev,
                                          buttonText: texto,
                                        }))
                                      }
                                    >
                                      {texto || "Limpar botão"}
                                    </Button>
                                  ))}
                                </div>
                                {productSuggestions && (
                                  <div className="space-y-2">
                                    <p className="text-xs">
                                      Sugestões do produto
                                    </p>
                                    {/* O botão mostra o texto que vai ser gravado:
                                      cortado em letra inteira e com "…". */}
                                    {productSuggestions.titles.map((t) => (
                                      <Button
                                        key={t}
                                        variant="outline"
                                        className="min-h-11 max-w-full whitespace-normal border-solid border-admin-border bg-admin-raised text-white"
                                        onClick={() =>
                                          setFormData((prev) => ({
                                            ...prev,
                                            title: cortarTexto(t, 60),
                                          }))
                                        }
                                      >
                                        {cortarTexto(t, 60)}
                                      </Button>
                                    ))}
                                    {productSuggestions.subtitles.map((t) => (
                                      <Button
                                        key={t}
                                        variant="outline"
                                        className="min-h-11 max-w-full whitespace-normal border-solid border-admin-border bg-admin-raised text-white"
                                        onClick={() =>
                                          setFormData((prev) => ({
                                            ...prev,
                                            subtitle: cortarTexto(t, 80),
                                          }))
                                        }
                                      >
                                        {cortarTexto(t, 80)}
                                      </Button>
                                    ))}
                                  </div>
                                )}
                                <div className="flex min-h-11 items-center justify-between">
                                  <Label htmlFor="banner-show-overlay">
                                    Exibir textos e botão
                                  </Label>
                                  <InterruptorDoBanner
                                    id="banner-show-overlay"
                                    checked={formData.showTextOverlay !== false}
                                    onCheckedChange={(showTextOverlay) =>
                                      setFormData((prev) => ({
                                        ...prev,
                                        showTextOverlay,
                                      }))
                                    }
                                  />
                                </div>
                                <CampoDeEscolha
                                  id="banner-old-layout"
                                  rotulo="Disposição do texto"
                                  valor={formData.templateType || "default"}
                                  aoMudar={(templateType) =>
                                    setFormData((prev) => ({
                                      ...prev,
                                      templateType,
                                    }))
                                  }
                                  opcoes={[
                                    {
                                      valor: "default",
                                      rotulo: "Inferior esquerda",
                                    },
                                    {
                                      valor: "split_center",
                                      rotulo: "Centralizado",
                                    },
                                    {
                                      valor: "split_left",
                                      rotulo: "À esquerda",
                                    },
                                    {
                                      valor: "split_right",
                                      rotulo: "À direita",
                                    },
                                    { valor: "neon_glow", rotulo: "Neon" },
                                    { valor: "glassmorphic", rotulo: "Vidro" },
                                  ]}
                                />
                                <CampoDeEscolha
                                  id="banner-font"
                                  rotulo="Fonte"
                                  valor={formData.fontFamily || "system"}
                                  aoMudar={(fontFamily) =>
                                    setFormData((prev) => ({
                                      ...prev,
                                      fontFamily,
                                    }))
                                  }
                                  opcoes={[
                                    { valor: "system", rotulo: "Sem serifa" },
                                    { valor: "font-serif", rotulo: "Serifa" },
                                    { valor: "font-mono", rotulo: "Mono" },
                                    {
                                      valor: "font-display",
                                      rotulo: "Display",
                                    },
                                  ]}
                                />
                                <details>
                                  <summary className="flex min-h-11 cursor-pointer items-center text-sm text-white">
                                    Cores e filtro da imagem
                                  </summary>
                                  <div className="space-y-3 pt-3">
                                    <CampoDeEscolha
                                      id="banner-color-element"
                                      rotulo="O que colorir"
                                      valor={targetColorEl}
                                      aoMudar={setActiveColorElement}
                                      opcoes={colorElements.map((c) => ({
                                        valor: c.id,
                                        rotulo: c.label,
                                      }))}
                                    />
                                    <Input
                                      type="color"
                                      aria-label="Cor personalizada"
                                      className="min-h-11 w-full bg-admin-bg"
                                      value={
                                        formData[targetColorEl] || "#FFFFFF"
                                      }
                                      onChange={(e) =>
                                        setFormData((prev) => ({
                                          ...prev,
                                          [targetColorEl]: e.target.value,
                                        }))
                                      }
                                    />
                                    <div className="flex flex-wrap gap-2">
                                      {[
                                        ...brandingColors,
                                        ...presetColors,
                                        ...extractedColors.map((hex) => ({
                                          name: hex,
                                          hex,
                                        })),
                                      ].map((c, i) => (
                                        <button
                                          key={`${c.name}-${i}`}
                                          type="button"
                                          title={c.name}
                                          aria-label={c.name}
                                          className="min-h-11 min-w-11 rounded-xl border border-solid border-admin-border-strong"
                                          style={{ backgroundColor: c.hex }}
                                          onClick={() =>
                                            setFormData((prev) => ({
                                              ...prev,
                                              [targetColorEl]: c.hex,
                                            }))
                                          }
                                        />
                                      ))}
                                    </div>
                                    <Label htmlFor="banner-overlay-opacity">
                                      Intensidade do filtro:{" "}
                                      {formData.overlayOpacity ?? 40}%
                                    </Label>
                                    <Input
                                      id="banner-overlay-opacity"
                                      type="range"
                                      min="0"
                                      max="100"
                                      className="min-h-11 w-full"
                                      value={formData.overlayOpacity ?? 40}
                                      onChange={(e) =>
                                        setFormData((prev) => ({
                                          ...prev,
                                          overlayOpacity: Number(
                                            e.target.value,
                                          ),
                                        }))
                                      }
                                    />
                                    <div className="flex flex-wrap gap-2">
                                      {[20, 40, 70].map((n) => (
                                        <Button
                                          key={n}
                                          variant="outline"
                                          className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                                          onClick={() =>
                                            setFormData((prev) => ({
                                              ...prev,
                                              overlayOpacity: n,
                                            }))
                                          }
                                        >
                                          {n}%
                                        </Button>
                                      ))}
                                    </div>
                                    <p className="text-xs">
                                      Contraste estimado: título{" "}
                                      {computedTitleRatio}:1 · subtítulo{" "}
                                      {computedSubtitleRatio}:1 · botão{" "}
                                      {computedButtonRatio}:1
                                    </p>
                                    <Button
                                      variant="outline"
                                      className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                                      onClick={handleOptimizeContrast}
                                    >
                                      Melhorar contraste
                                    </Button>
                                    <Button
                                      variant="outline"
                                      className="min-h-11 border-solid border-admin-border bg-admin-raised text-white"
                                      onClick={handleAutoThemeFromImage}
                                    >
                                      Usar cores da imagem
                                    </Button>
                                    {/* Modo ação: escolher aplica as cores e o
                                      campo volta ao convite; escolher a mesma
                                      combinação de novo reaplica. */}
                                    <CampoDeEscolha
                                      id="banner-theme"
                                      rotulo="Combinações prontas"
                                      modo="acao"
                                      placeholder="Escolha uma combinação"
                                      opcoes={themePresets.map((p) => ({
                                        valor: p.name,
                                        rotulo: p.name,
                                        subinfo: p.description,
                                      }))}
                                      aoEscolher={(nome) => {
                                        const preset = themePresets.find(
                                          (p) => p.name === nome,
                                        );
                                        if (preset) {
                                          const {
                                            name: _nome,
                                            description: _descricao,
                                            ...cores
                                          } = preset;
                                          setFormData((prev) => ({
                                            ...prev,
                                            ...cores,
                                          }));
                                        }
                                      }}
                                    />
                                  </div>
                                </details>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </details>
                    <div
                      data-ajuste-banner-salvar=""
                      className="flex flex-col gap-2"
                    >
                      <Button
                        className="min-h-12 w-full rounded-2xl bg-white text-zinc-950 ring-1 ring-inset ring-admin-border-strong hover:ring-current hover:bg-white"
                        onClick={(evento) =>
                          void handleSubmit(evento.currentTarget)
                        }
                        disabled={ocupadoComImagem || isOffline}
                      >
                        {isOffline
                          ? "Modo Offline"
                          : uploading || isUploadingAdjusted
                            ? "Enviando Imagem..."
                            : isSubmitting
                              ? "Salvando..."
                              : modelo
                                ? editingBanner
                                  ? "Salvar Alterações"
                                  : "Salvar Banner"
                                : bannerMode === "complete"
                                  ? "Salvar Alterações"
                                  : "Salvar Banner"}
                      </Button>
                      <Button
                        variant="ghost"
                        className="min-h-11 text-zinc-400"
                        disabled={isSubmitting}
                        // Mesma regra do Esc/Voltar: com algo digitado,
                        // pergunta antes de jogar fora.
                        onClick={() => solicitarFechamentoRef.current()}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </RascunhosBufferizados.Provider>
        )}
      </div>
      {isDialogOpen && perguntandoDescarte
        ? createPortal(
            // Na raiz, o véu e a pergunta ficam acima da barra do painel.
            // Dentro da área animada do editor, o z-index só valia ali.
            <div
              ref={perguntaDeDescarteRef}
              data-ajuste-banner-dialogo="descarte"
              className="pointer-events-none fixed inset-0 z-[130] [&>*]:pointer-events-auto"
            >
              <PerguntaDeDescarte
                aoContinuar={() => setPerguntandoDescarte(false)}
                aoDescartar={() => {
                  focoAntesDoDescarte.current = null;
                  const descartarEtapa = descarteDaEtapaRef.current;
                  descarteDaEtapaRef.current = null;
                  if (!descartarEtapa) {
                    if (!isSubmittingRef.current) {
                      idDoBannerNovoRef.current = null;
                      descartarRascunhoDoBanner(user?.id);
                    }
                    handleCloseDialog();
                    return;
                  }
                  setPerguntandoDescarte(false);
                  descartarEtapa();
                }}
              />
            </div>,
            document.body,
          )
        : null}
      {/* Modal de Ajuda */}
      <AdminHelpModal
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        fecharAoVoltar
        title={`Como usar os ${NOMES_DO_PAINEL["admin-banners"]}`}
      >
        <div data-ajuste-banner-ajuda="" className="space-y-4">
          <p className="leading-relaxed">
            Aqui você escolhe os banners rotativos na página inicial do
            aplicativo do cliente. Essa seção é a principal vitrine de promoções
            e produtos em destaque.
          </p>

          <div className="space-y-3">
            <h4 className="border-l-2 border-admin-border pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-200">
              Parâmetros dos Banners
            </h4>
            <div className="grid select-none grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white">
                  <Layout className="size-4 text-emerald-500" />
                  Imagem Promocional
                </div>
                <p className="text-[11px] text-zinc-400">
                  Celular · recomendado 1200 × 600 px (2:1). Computador ·
                  recomendado 1920 × 480 px (4:1).
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white">
                  <ExternalLink className="size-4 text-zinc-200" />
                  Link de Destino
                </div>
                <p className="text-[11px] text-zinc-400">
                  No “Modelo pronto”, o link entra sozinho ao escolher o
                  produto. Com imagem própria, abra “Mais opções” › “Ao tocar no
                  banner” e escolha “Abrir Produto” (e o item), “Página da Loja
                  · Home, Ofertas” (categoria ou tela da loja) ou toque em “Link
                  / URL” e cole o endereço de outro site no campo “Link”.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white">
                  <ArrowUp className="size-4 text-sky-500" />
                  Sequência / Ordenação
                </div>
                <p className="text-[11px] text-zinc-400">
                  Prioridade de exibição na fila de slides. Ordene usando os
                  controles simples no painel.
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-white">
                  <Sparkles className="size-4 text-purple-500" />
                  Status de Exibição
                </div>
                <p className="text-[11px] text-zinc-400">
                  Use o botão para ativar ou pausar o banner. Quando ativo, ele
                  só aparece nas telas para as quais tem imagem e respeita as
                  datas programadas, se houver.
                </p>
              </div>
            </div>
          </div>
        </div>
      </AdminHelpModal>

      {/* Image Adjuster Modal */}
      <AnimatePresence>
        {isAdjusterOpen && (
          <ImageAdjuster
            isOpen={isAdjusterOpen}
            onClose={() => setIsAdjusterOpen(false)}
            perguntarAntesDeDescartar
            solicitarFechamentoRef={solicitarFechamentoDoRecorte}
            imageUrl={adjustingImgUrl}
            onConfirm={(blob) => handleAdjustConfirm(blob, contextoDoRecorte)}
            isSubmitting={isUploadingAdjusted}
            allowedPresets={
              contextoDoRecorte?.campo === "desktopImageUrl" ? ["4:1"] : ["2:1"]
            }
            defaultPreset={
              contextoDoRecorte?.campo === "desktopImageUrl" ? "4:1" : "2:1"
            }
            bannerPreview={{
              title: formData.title ?? undefined,
              subtitle: formData.subtitle ?? undefined,
              buttonText: formData.buttonText ?? undefined,
              titleColor: formData.titleColor ?? undefined,
              subtitleColor: formData.subtitleColor ?? undefined,
              buttonBgColor: formData.buttonBgColor ?? undefined,
              buttonTextColor: formData.buttonTextColor ?? undefined,
              badgeText: formData.badgeText ?? undefined,
              templateType: formData.templateType ?? undefined,
              fontFamily: formData.fontFamily ?? undefined,
              overlayColor: formData.overlayColor ?? undefined,
              overlayOpacity: formData.overlayOpacity ?? undefined,
              showTextOverlay: formData.showTextOverlay,
            }}
          />
        )}
      </AnimatePresence>

      {/* Confirmação: salvar banner cujo fim já passou (nunca vai aparecer) */}
      <AlertDialog
        open={confirmarFimVencido}
        onOpenChange={(open) => !open && setConfirmarFimVencido(false)}
      >
        <AlertDialogContent
          data-ajuste-banner-dialogo="fim"
          onCloseAutoFocus={(evento) => {
            evento.preventDefault();
            const gatilho = botaoDoBannerVencido.current;
            botaoDoBannerVencido.current = null;
            if (
              !gatilho ||
              document.activeElement?.closest(
                '[role="alertdialog"][data-state="open"]',
              )
            )
              return;
            if (gatilho.isConnected && !gatilho.disabled) {
              gatilho.focus({ preventScroll: true });
            } else {
              foco.propsDoTitulo.ref.current?.focus({ preventScroll: true });
            }
          }}
          className="max-w-md rounded-3xl border border-admin-border bg-admin-surface"
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-black uppercase tracking-tight text-white">
              Banner já terminou
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-zinc-400">
              Este banner já terminou e não vai aparecer. Salvar mesmo assim?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 gap-2">
            <AlertDialogCancel className="min-h-11 rounded-xl border-0 bg-admin-raised px-4 py-2 text-xs font-bold text-zinc-200 hover:bg-admin-hover hover:text-white dark:bg-admin-raised dark:hover:bg-admin-hover">
              Voltar e ajustar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                botaoDoBannerVencido.current = null;
                fimVencidoConfirmadoRef.current = true;
                setConfirmarFimVencido(false);
                handleSubmit();
              }}
              className="min-h-11 rounded-xl border-0 bg-white px-4 py-2 text-xs font-bold text-black ring-1 ring-inset ring-admin-border-strong hover:bg-white"
            >
              Salvar mesmo assim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Diálogo de Confirmação de Exclusão de Banner */}
      <AlertDialog
        open={bannerToDelete !== null}
        onOpenChange={(open) => !open && setBannerToDelete(null)}
      >
        <AlertDialogContent
          {...foco.dialogo}
          data-ajuste-confirmar-exclusao=""
          data-ajuste-banner-dialogo="excluir"
          className="max-w-md rounded-3xl border border-admin-border bg-admin-surface"
        >
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle className="text-lg font-black uppercase tracking-tight text-white">
              Excluir Banner?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-zinc-400 [overflow-wrap:anywhere]">
              Excluir “
              {bannerEmExclusao?.title?.trim() ||
                bannerEmExclusao?.buttonText?.trim() ||
                bannerEmExclusao?.link ||
                "Banner sem título"}
              ”?
              {bannerEmExclusao?.startDate &&
                ` De ${formatarDataHoraBrasilia(bannerEmExclusao.startDate)}.`}
              {bannerEmExclusao?.endDate &&
                ` Até ${formatarDataHoraBrasilia(bannerEmExclusao.endDate)}.`}{" "}
              A campanha sairá do catálogo e não dá para desfazer. As artes de
              celular e computador que não estiverem em uso em outro banner
              também poderão ser apagadas. Só quer tirar do ar por um tempo?
              Cancele e desligue “Exibir” no banner: ele fica guardado.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 gap-2">
            <AlertDialogCancel className="min-h-11 rounded-xl border-0 bg-admin-raised px-4 py-2 text-xs font-bold text-zinc-200 hover:bg-admin-hover hover:text-white dark:bg-admin-raised dark:hover:bg-admin-hover">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isProcessing}
              onClick={() => {
                if (
                  !bannerToDelete ||
                  acoesEmVooRef.current.has(bannerToDelete.id)
                )
                  return;
                foco.marcarExclusao();
                confirmDeleteBanner();
              }}
              className="min-h-11 bg-red-600 rounded-xl border-0 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
            >
              Excluir Banner
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
});
