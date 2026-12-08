import {
  IlhaDeAtualizacao,
  useIlhaDeAtualizacaoAtiva,
} from "@/components/pwa/IlhaDeAtualizacao";
import {
  CARTAO_DO_AVISO,
  COR_DO_SELO_DO_AVISO,
  SELO_DO_AVISO,
} from "@/components/ui/classes-do-aviso";
import { HEADER_CENTER_SLOT_ID } from "@/constants/header";
import { isViewTransitionSupported } from "@/hooks/useViewTransition";
import { imagemRedimensionada } from "@/lib/imageUrl";
import { primeiraLetra } from "@/lib/primeira-letra";
import { cn } from "@/lib/utils";
import type { View } from "@/types";
import { haptic } from "@/utils/haptic";
import { type HeaderToastData, useToastDoHeader } from "@/utils/headerToast";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  Info,
  OctagonX,
} from "lucide-react";
import {
  type FocusEvent,
  type MouseEvent,
  memo,
  useEffect,
  useRef,
  useState,
} from "react";
import { SearchBar } from "./SearchBar";

import { buildIdentity } from "@/config/buildIdentity";
import { useNotificationCenter } from "@/contexts/NotificationContextCore";
import { useStore } from "@/contexts/StoreContext";
import { nomeDaLoja } from "@/lib/nome-da-loja";

export { HEADER_CENTER_SLOT_ID } from "@/constants/header";

interface HeaderProps {
  onNavigate: (view: View, id?: string) => void;
  showBackButton?: boolean;
  onBack?: () => void;
  onOpenNotifications?: () => void;
  hideSearch?: boolean;
  searchQuery?: string;
  onSearch?: (query: string, todasAsCategorias?: boolean) => void;
  onCategorySelect?: (category: string) => void;
  scrollProgress?: number;
}

export const Header = memo(function Header({
  onNavigate,
  showBackButton,
  onBack,
  onOpenNotifications,
  hideSearch = false,
  searchQuery = "",
  onSearch = () => {},
  onCategorySelect,
  scrollProgress = 0,
}: Readonly<HeaderProps>) {
  const { config } = useStore();
  const { unreadCount } = useNotificationCenter();
  const isScrolled = scrollProgress > 20;

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isChecking, setIsChecking] = useState(false);
  // Estado do toast vem do canal ÚNICO (utils/headerToast.ts): o wrapper
  // BarraSuperiorCliente (App.tsx) lê o mesmo estado para o degrau z-[140]
  // — dispensar a cápsula desce o degrau junto, sem estados que divergem.
  const {
    detalhe: activeToast,
    dispensar: dispensarToast,
    pausar: pausarToast,
    retomar: retomarToast,
  } = useToastDoHeader();
  const atualizacaoAtiva = useIlhaDeAtualizacaoAtiva();
  const reduzMovimento = useReducedMotion();
  const logoUrl = config.logoUrl || null;
  // A caixa do logo tem 32 px de altura e até 120 de largura; o arquivo da loja
  // pode ter vários MB. 240 px cobre tela de alta densidade. SVG não se
  // transforma. Se a loja não tiver a transformação ligada, a etapa "original"
  // tenta o arquivo gravado antes de cair no logo do build (o logo errado).
  const logoReduzido =
    logoUrl && !/\.svg(\?|$)/i.test(logoUrl)
      ? imagemRedimensionada(logoUrl, { width: 240, quality: 80 })
      : logoUrl;
  const [logoSelection, setLogoSelection] = useState<{
    url: string | null;
    revision: number;
    stage: "db" | "original" | "local" | "text";
  }>({ url: logoUrl, revision: 0, stage: logoUrl ? "db" : "local" });

  // Cada troca ganha novas tentativas antes de atualizar o DOM, inclusive A -> B -> A.
  if (logoSelection.url !== logoUrl) {
    setLogoSelection({
      url: logoUrl,
      revision: logoSelection.revision + 1,
      stage: logoUrl ? "db" : "local",
    });
  }
  const logoState = logoSelection.stage;

  const updateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  let logoSrc: string | null = null;
  if (logoState === "db" && logoReduzido) {
    logoSrc = logoReduzido;
  } else if (logoState === "original" && config.logoUrl) {
    logoSrc = config.logoUrl;
  } else if (logoState === "local") {
    logoSrc = buildIdentity.localUrls.header;
  }

  // A regra comum prefere o nome configurado pela loja à marca do build.
  const storeName = nomeDaLoja(config);
  // Só hífen COM espaços ou a barra vertical separam nome e subtítulo:
  // "Guarda-Roupa da Lu" é um nome só. O que sobra é juntado, não descartado.
  const parts = storeName.split(/\s+-\s+|\s*\|\s*/);
  const mainName = parts[0]?.trim() || storeName;
  const subName = parts.slice(1).join(" - ").trim();
  const storeLetter = primeiraLetra(mainName);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleUpdateCheck = () => {
      setIsChecking(true);
      if (updateTimerRef.current) clearTimeout(updateTimerRef.current);
      updateTimerRef.current = setTimeout(() => setIsChecking(false), 2000);
    };

    globalThis.addEventListener("online", handleOnline);
    globalThis.addEventListener("offline", handleOffline);
    globalThis.addEventListener("pwa-update-available", handleUpdateCheck);

    return () => {
      globalThis.removeEventListener("online", handleOnline);
      globalThis.removeEventListener("offline", handleOffline);
      globalThis.removeEventListener("pwa-update-available", handleUpdateCheck);
      if (updateTimerRef.current) clearTimeout(updateTimerRef.current);
    };
  }, []);

  // O prazo do aviso PARA enquanto o foco do teclado ou o mouse estão na
  // cápsula (o "Desfazer" some em 6 s para quem usa Tab ou leitor de tela) e
  // recomeça quando os DOIS saem. Lê o DOM em vez de guardar "foco"/"mouse":
  // o botão focado pode desmontar sem `blur`, e a marca ficaria presa.
  const pausaDoAviso = {
    onFocus: () => pausarToast(),
    onBlur: (e: FocusEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget)) return;
      if (!e.currentTarget.matches(":hover")) retomarToast();
    },
    onMouseEnter: () => pausarToast(),
    onMouseLeave: (e: MouseEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(document.activeElement)) retomarToast();
    },
  };

  // A cápsula pode sair do DOM com o foco/mouse nela, sem `blur` nem
  // `mouseleave` (a ilha de atualização assume, ou o Header desmonta na ida ao
  // painel): sem isto o aviso ficaria guardado sem relógio e voltaria preso.
  // `retomar` não faz nada se o relógio não estava parado.
  useEffect(() => {
    if (atualizacaoAtiva) retomarToast();
  }, [atualizacaoAtiva, retomarToast]);
  useEffect(() => () => retomarToast(), [retomarToast]);

  // O desenho é o mesmo do aviso do computador (ui/sonner.tsx).
  const ICONE_DO_AVISO: Record<HeaderToastData["type"], typeof Info> = {
    success: CheckCircle2,
    info: Info,
    warning: AlertTriangle,
    error: OctagonX,
  };

  const conteudoDoAviso = () => {
    if (!activeToast) return null;
    const Icone = ICONE_DO_AVISO[activeToast.type] ?? CheckCircle2;
    return (
      <>
        <span
          className={cn(
            SELO_DO_AVISO,
            COR_DO_SELO_DO_AVISO[activeToast.type] ??
              COR_DO_SELO_DO_AVISO.success,
          )}
        >
          <Icone aria-hidden="true" className="size-4.5" />
        </span>
        <span className="min-w-0 whitespace-normal break-words text-left text-[13px] font-semibold leading-snug">
          {activeToast.message}
          {activeToast.description && (
            <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
              {activeToast.description}
            </span>
          )}
        </span>
      </>
    );
  };

  // Pendurado logo ABAIXO da barra (absolute: busca, sino e a altura do
  // cabeçalho não mudam) e do tamanho do texto, centrado, para não tampar os
  // cantos da tela. Só no celular: acima de 640 px quem mostra é o Sonner.
  const cartaoNoTopo = cn(
    CARTAO_DO_AVISO,
    "absolute inset-x-3 top-[calc(100%+0.5rem)] mx-auto flex w-fit max-w-md items-center gap-2 p-2 min-[641px]:hidden",
  );
  const movimentoDoAviso = {
    initial: reduzMovimento ? { opacity: 0 } : { opacity: 0, y: -8 },
    animate: reduzMovimento ? { opacity: 1 } : { opacity: 1, y: 0 },
    exit: reduzMovimento ? { opacity: 0 } : { opacity: 0, y: -8 },
    transition: { duration: 0.18, ease: "easeOut" as const },
  };

  // -- CUSTOMER HEADER --
  return (
    <header
      className={cn(
        // z-[100] ESTÁTICO de propósito (régua da casa: barra 100 < nav 120
        // < sheet 130 < progresso 99999). O degrau transitório do toast
        // (140 durante a janela do aviso) mora no WRAPPER
        // BarraSuperiorCliente (App.tsx) — o `gpu-accelerated` dele
        // (transform + will-change) cria o stacking context que compete na
        // raiz contra o sheet portalado em document.body; o z deste header
        // compete só DENTRO do wrapper, então um condicional aqui era
        // inerte: o aviso pintava sob o véu e tocar na cápsula fechava a
        // folha (revisão do bloqueante, 14/09). O estado do toast vem do
        // canal único (useToastDoHeader), o mesmo que o wrapper assina.
        "z-[100]",
        "relative top-0 left-0 right-0 transition-[background-color,border-color,box-shadow] duration-200 border-b flex-shrink-0",
        isScrolled
          ? "bg-white border-zinc-100/50 shadow-sm"
          : "bg-white border-transparent",
      )}
      style={
        {
          paddingTop: "var(--safe-area-top)",
          viewTransitionName: isViewTransitionSupported
            ? "app-header"
            : undefined,
        } as React.CSSProperties
      }
    >
      {/* Logo e nome partem da largura natural; a busca reserva espaço para
          digitar e a marca cede quando Voltar e sino apertam a faixa. */}
      <div className="relative flex h-[var(--header-height)] items-center justify-between gap-1 px-3 xs:gap-2.5 xs:px-4 md:grid md:grid-cols-[minmax(0,max-content)_minmax(56px,1fr)_auto]">
        {/* LEFT: Logo and optional Back Button */}
        <div className="z-[70] flex min-w-0 shrink basis-auto items-center gap-2 xs:gap-3">
          {showBackButton && (
            <button
              onClick={() => {
                haptic.light();
                if (onBack) onBack();
                else onNavigate("home");
              }}
              className="relative flex size-9 shrink-0 items-center justify-center rounded-full border border-zinc-100 bg-white/50 shadow-sm transition-all after:absolute after:-inset-1 after:content-[''] hover:bg-white active:scale-90 xs:size-10"
              aria-label="Voltar"
            >
              <ArrowLeft className="size-4.5 text-zinc-900 xs:size-5" />
            </button>
          )}

          <button
            // Laudo 05/09, M3: `outline-none` apagava o anel de foco sem
            // repor — anel só para teclado, padrão do BottomNav (onda 1).
            className={cn(
              "relative flex min-w-0 shrink cursor-pointer appearance-none items-center gap-2 border-none bg-transparent p-0 text-left outline-none transition-all duration-150 after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] hover:opacity-80 focus-visible:ring-2 focus-visible:ring-zinc-900/50 active:scale-95",
              logoSrc && "min-w-9",
            )}
            onClick={() => {
              haptic.light();
              onNavigate("home");
            }}
            aria-label="Ir para o Início"
          >
            {logoSrc ? (
              <div className="flex h-8 min-w-0 max-w-[100px] items-center overflow-hidden rounded-[8px] xs:max-w-[120px]">
                <img
                  key={`${logoSelection.revision}:${logoState}`}
                  src={logoSrc}
                  alt={storeName}
                  className="h-8 w-auto min-w-0 max-w-full object-contain object-left [aspect-ratio:auto_1/1]"
                  onError={() => {
                    setLogoSelection((current) => {
                      // Falha só avança a candidata/revisão que a originou.
                      if (current !== logoSelection) return current;
                      let stage: "original" | "local" | "text" = "text";
                      if (current.stage === "db" && logoSrc !== logoUrl) {
                        stage = "original";
                      } else if (
                        (current.stage === "db" ||
                          current.stage === "original") &&
                        logoSrc !== buildIdentity.localUrls.header
                      ) {
                        stage = "local";
                      }
                      return { ...current, stage };
                    });
                  }}
                />
              </div>
            ) : (
              <div className="flex min-w-0 items-center gap-2">
                <div className="relative flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-primary shadow-lg">
                  <span className="font-black italic text-primary-foreground">
                    {storeLetter}
                  </span>
                  {/* Extreme Sync Status Dot */}
                  {(() => {
                    let statusColor = "bg-emerald-500";
                    if (!isOnline) statusColor = "bg-red-500";
                    else if (isChecking)
                      statusColor = "bg-amber-400 animate-pulse";

                    return (
                      <div
                        className={cn(
                          "absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-white transition-all duration-500",
                          statusColor,
                          isChecking && "scale-125",
                        )}
                      />
                    );
                  })()}
                </div>
                <div className="-gap-1 flex min-w-0 flex-col">
                  <span className="truncate text-lg font-black leading-none tracking-tighter text-zinc-900 xs:text-xl">
                    {mainName}
                  </span>
                  {subName && (
                    <span className="mt-0.5 truncate text-[8px] font-black uppercase leading-none tracking-[0.2em] text-zinc-600 xs:text-[9px]">
                      {subName}
                    </span>
                  )}
                </div>
              </div>
            )}
          </button>
        </div>

        {/* MIDDLE: Search Bar (Smoothly shrinks/compresses in sync when Notification Capsule expands) */}
        {hideSearch ? (
          // Sem busca (address-form, checkout): o centro ficava vazio.
          // Este slot é só um ponto de encaixe — vazio em toda tela que não
          // porta nada nele (Header idêntico ao de hoje ali).
          //
          // Achado 3 do BLOQUEANTE (12/09/2026): sem um orçamento PRÓPRIO,
          // o espaço "disponível" dependia só da largura da logo desta loja
          // (32px) — outra loja com logo de 100px (o próprio `max-w-[100px]`
          // que este Header permite, algumas linhas abaixo) cortava o
          // conteúdo portado no meio, e como a publicação vai para TODAS as
          // lojas isso vira defeito permanente em qualquer loja com logo
          // larga. `max-w-[140px]` é o teto medido para caber o gatilho
          // (texto em 2 linhas, ver CheckoutView.tsx) mesmo com o pior caso
          // (3+ produtos).
          <div
            id={HEADER_CENTER_SLOT_ID}
            className={cn(
              "mx-auto flex min-w-0 flex-1 items-center justify-center overflow-hidden px-1 sm:px-4 md:w-full",
              "max-w-[140px]",
              atualizacaoAtiva && "hidden",
            )}
          />
        ) : (
          <motion.div
            layout={!reduzMovimento}
            transition={{
              type: "spring",
              stiffness: 350,
              damping: 30,
              mass: 0.8,
            }}
            className={cn(
              "mx-auto flex flex-1 justify-center px-1 sm:px-4 md:w-full overflow-hidden",
              "min-w-[min(140px,43vw)] max-w-[22rem] sm:max-w-lg",
              atualizacaoAtiva && "hidden",
            )}
          >
            <SearchBar
              value={searchQuery}
              onChange={onSearch}
              onCategorySelect={onCategorySelect}
              onProductClick={(id) => onNavigate("product-detail", id)}
              placeholder="Buscar produtos"
              className="w-full"
            />
          </motion.div>
        )}

        {/* RIGHT: sino; o aviso do celular se pendura abaixo da barra. */}
        <div
          className={cn(
            "z-[70] flex items-center justify-end gap-1.5",
            (hideSearch || atualizacaoAtiva) && "md:min-w-[100px]",
            atualizacaoAtiva ? "min-w-0" : "shrink-0",
          )}
        >
          <IlhaDeAtualizacao />
          {/* No celular o Sonner some e a cápsula é o único aviso: a fala mora
              FORA do AnimatePresence, com o texto completo (a cápsula visível
              só mostra 2 linhas). Some junto com a cápsula quando a ilha de
              atualização assume. */}
          {!atualizacaoAtiva && (
            <span
              role="status"
              aria-live="polite"
              className="sr-only min-[641px]:hidden"
            >
              {activeToast?.message}
              {activeToast?.description && ` ${activeToast.description}`}
            </span>
          )}
          {/* Desmonta o canal comum imediatamente: seu exit não deve
              competir com a atualização nem deixar duas cápsulas juntas. */}
          {!atualizacaoAtiva && (
            <>
              <AnimatePresence mode="wait">
                {activeToast?.acao ? (
                  // Aviso com ação (ex.: "Desfazer"): botão dentro de botão é
                  // HTML inválido, então o cartão vira um contêiner com DOIS
                  // botões — o texto, que dispensa, e a ação.
                  <motion.div
                    key={activeToast.id || "header-dynamic-island-toast"}
                    // Camada flutuante (ui/sheet): por cima de uma folha aberta,
                    // tocar aqui faz só o que o aviso faz — não fecha a folha.
                    data-camada-flutuante=""
                    {...pausaDoAviso}
                    {...movimentoDoAviso}
                    className={cartaoNoTopo}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        haptic.light();
                        dispensarToast();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          dispensarToast();
                        }
                      }}
                      className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 pr-1 text-left"
                    >
                      {conteudoDoAviso()}
                    </button>
                    <button
                      type="button"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") dispensarToast();
                      }}
                      onClick={() => {
                        haptic.light();
                        // Dispensa ANTES: a ação pode avisar na hora por que não
                        // deu ("o carrinho mudou", "esgotado"), e esse aviso
                        // novo não pode ser apagado por este toque.
                        const acao = activeToast.acao;
                        dispensarToast();
                        acao?.onClick();
                      }}
                      className="min-h-11 min-w-11 shrink-0 cursor-pointer rounded-xl bg-primary px-3 text-xs font-bold text-primary-foreground ring-1 ring-black/10 active:scale-95 dark:ring-white/25"
                    >
                      {activeToast.acao.label}
                    </button>
                  </motion.div>
                ) : activeToast ? (
                  <motion.button
                    type="button"
                    key={activeToast.id || "header-dynamic-island-toast"}
                    data-camada-flutuante=""
                    {...pausaDoAviso}
                    {...movimentoDoAviso}
                    onClick={() => {
                      haptic.light();
                      dispensarToast();
                    }}
                    // Laudo de acessibilidade 05/09 (onda 3, item B9): é um
                    // <button> de verdade — Tab alcança, Enter fecha nativo;
                    // falta só o Esc.
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        dispensarToast();
                      }
                    }}
                    className={cn(cartaoNoTopo, "cursor-pointer gap-2.5 pr-4")}
                  >
                    {conteudoDoAviso()}
                  </motion.button>
                ) : null}
              </AnimatePresence>
              <div className="flex items-center gap-2">
                {/*
                  O carrinho do topo saiu em 24/08/2026. Ele era `hidden ...
                  md:flex`, entao em tela larga aparecia AO MESMO TEMPO que o
                  da barra de baixo — dois carrinhos, medidos vivos em 1280px
                  nas posicoes (1176, 6) e (663, 716). A barra de baixo nunca
                  some (em `md` ela so vira flutuante), logo o do topo era o
                  que sobrava. Quem depende disto: `cartAnimation.ts`, que
                  mira `#bottom-nav-cart` sempre.
                */}
                <button
                  onClick={() => {
                    haptic.light();
                    onOpenNotifications?.();
                  }}
                  // Laudo de acessibilidade 03/09, achado 5: o contador de
                  // não lidas da bolinha era mudo para o leitor de tela.
                  aria-label={
                    unreadCount > 0
                      ? `Notificações, ${unreadCount} não ${unreadCount === 1 ? "lida" : "lidas"}`
                      : "Notificações"
                  }
                  className="relative flex size-9 items-center justify-center rounded-full bg-zinc-50 transition-colors after:absolute after:-inset-1 after:content-[''] hover:bg-zinc-100 active:scale-90 xs:size-10"
                >
                  <Bell className="size-4.5 text-zinc-700 xs:size-5" />
                  {unreadCount > 0 && (
                    <span className="pointer-events-none absolute -right-1.5 -top-1.5 z-10 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white bg-zinc-950 px-1 text-[10px] font-black text-white shadow-xs">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {/* Faixa de "sem internet" da LOJA (o painel tem a ConexaoDoPainel).
          Pendurada abaixo da barra (absolute) para não empurrar a tela quando
          a rede cai ou volta; a região role=status fica SEMPRE montada, vazia
          com rede, porque leitor de tela só anuncia de forma confiável texto
          que entra numa região que já existia. Herda a área segura lateral
          do contêiner raiz. */}
      <div
        role="status"
        className="pointer-events-none absolute inset-x-0 top-full"
      >
        {!isOnline && (
          <p className="border-b border-amber-200 bg-amber-50 px-3 py-1 text-center text-xs font-medium text-amber-900">
            Sem internet — mostrando o que já foi carregado
          </p>
        )}
      </div>
    </header>
  );
});
