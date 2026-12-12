import { useStore } from "@/contexts/StoreContext";
import { useHaCamadaAberta } from "@/hooks/useHaCamadaAberta";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { localStorageSeguro } from "@/lib/armazenamento-seguro";
import {
  CHAVE_DO_ADIAMENTO_DO_CONVITE,
  adiamentoEstaValendo,
} from "@/lib/avisos-do-aparelho";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { cn } from "@/lib/utils";
import { useAvisoWhatsappGoogleVisivel } from "@/views/shared/AvisoWhatsappGoogle";
import { AnimatePresence, motion } from "framer-motion";
import { BellRing, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

interface PushNotificationBannerProps {
  readonly currentView?: string;
  readonly isKeyboardOpen?: boolean;
  /**
   * Avisa quem monta o convite se ele está de fato à mostra. Na Home o lembrete
   * do carrinho (z-40) ficava por baixo dele (z-[999]) gastando os 8 s dele
   * escondido; o App só monta o lembrete quando o convite não está na tela.
   */
  readonly onVisibleChange?: (visivel: boolean) => void;
}

const DISMISS_KEY = CHAVE_DO_ADIAMENTO_DO_CONVITE;
const DISMISS_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias de cooldown se a cliente fechar

export function PushNotificationBanner({
  currentView = "",
  isKeyboardOpen = false,
  onVisibleChange,
}: PushNotificationBannerProps) {
  const {
    isSupported,
    pushConfigurado = true,
    sondado = true,
    permission,
    subscription,
    semConta,
    subscribe,
  } = usePushNotifications();
  // Nome da loja em runtime: banco (config.storeName) com fallback no branding do build
  const { config } = useStore();
  // Mesma regra das outras quatro telas (revisao 20260825-1015, achado 2):
  // string VAZIA tambem e "sem nome" — `??` devolveria "" e a frase
  // sairia com buraco no lugar do nome. `?.trim() ||` cai no fallback.
  const appName = nomeDaLoja(config);
  const [isVisible, setIsVisible] = useState(false);
  const [isSubscribing, setIsSubscribing] = useState(false);
  const inscrevendoRef = useRef(false);
  // UI-191 (G2): com uma folha/diálogo aberto o convite sai do caminho -- ele é
  // fixo, z-[999], a 80px do fundo, e cobria o rodapé "Adicionar" da folha de
  // opções e o "Aplicar filtros" da busca. O sinal é global (o modal trava a
  // rolagem do <body>), então vale para toda folha, sem lista de telas.
  const haCamadaAberta = useHaCamadaAberta();
  const avisoWhatsappVisivel = useAvisoWhatsappGoogleVisivel();

  useEffect(() => {
    // 1. Suporte do navegador, push configurado na loja, sonda concluida e sem
    // pedido de WhatsApp (Google) disputando o rodape. Enquanto a sonda ainda
    // nao terminou ou o pedido de WhatsApp esta na tela, o convite espera.
    if (!isSupported || !pushConfigurado || !sondado || avisoWhatsappVisivel) {
      setIsVisible(false);
      return;
    }

    // 2. Nao exibir em telas administrativas
    if (currentView.startsWith("admin")) {
      setIsVisible(false);
      return;
    }

    // 2-bis. NEM no caminho do dinheiro (laudo ofensiva 3108, achado N6):
    // o modal é `fixed z-[999] bottom-20` — exatamente em cima da barra
    // inferior que carrega o botão Finalizar no carrinho e no checkout.
    // Medido em 31/08: o toque no Finalizar era interceptado pelo "Agora
    // Não" do modal. Compra em andamento nunca compete com convite de push.
    if (currentView === "cart" || currentView === "checkout") {
      setIsVisible(false);
      return;
    }

    // 2-ter. NEM na página do produto (caçada 14/10/2026, celular 360px):
    // a caixa fica a 80px do fundo e cobria preço, quantidade e o botão
    // ADICIONAR — o toque no botão caía na caixa. Mesma razão do caminho do
    // dinheiro: compra em andamento não compete com convite de push.
    if (currentView === "product-detail") {
      setIsVisible(false);
      return;
    }

    // 2-quater. NEM nas telas com barra de ação no rodapé: o formulário de
    // endereço (Salvar endereço, a 64px do fundo), segurança e conta
    // (Atualizar Senha / Salvar alterações, sticky bottom-docked-navigation) e
    // o detalhe do pedido (Publicar Avaliação, na folha da avaliação). A caixa,
    // a 80px do fundo, cobria esses botões e o toque caía nela.
    //
    // 2-quinquies. NEM na tela do sino (notifications): ela já traz o cartão
    // "Avisos desligados" com o botão Ligar avisos; o convite flutuante por
    // cima dela repetia o mesmo pedido e cobria a lista.
    //
    // 2-sexies. NEM nas telas de entrar / nova senha (auth, login): no link de
    // recuperação de senha já existe sessão ativa e a tela é "auth"; o convite
    // flutuante cobria o formulário de definição de senha.
    if (
      currentView === "address-form" ||
      currentView === "account-settings" ||
      currentView === "order-details" ||
      currentView === "notifications" ||
      currentView === "auth" ||
      currentView === "login"
    ) {
      setIsVisible(false);
      return;
    }

    // 3. Se ja inscrito, ou permissao negada.
    //
    // "granted" sozinho NAO entra aqui: a permissao e concedida ANTES da
    // inscricao ser gravada (usePushNotifications.ts:149-226). Se o
    // pushManager.subscribe() ou a gravacao no Supabase falharem depois, o
    // estado final e "granted" SEM subscription — e esconder o banner nesse
    // caso deixava a cliente achando que ia receber os avisos, para sempre
    // (o banner e a UNICA porta de inscricao que ela tem). Quem JA esta
    // inscrita (subscription existe) continua sem ver o banner de novo.
    if (subscription || permission === "denied") {
      setIsVisible(false);
      return;
    }

    // 4. Verificar se a cliente dispensou nos ultimos 7 dias
    try {
      const dismissedUntil = localStorageSeguro().getItem(DISMISS_KEY);
      if (
        dismissedUntil &&
        adiamentoEstaValendo(Number.parseInt(dismissedUntil, 10), Date.now())
      ) {
        setIsVisible(false);
        return;
      }
    } catch {
      // Ignorar erros de localStorage/sandbox
    }

    // Delay de 2.5s para surgimento suave apos o carregamento inicial da pagina
    const timer = setTimeout(() => {
      setIsVisible(true);
    }, 2500);

    return () => clearTimeout(timer);
  }, [
    isSupported,
    pushConfigurado,
    sondado,
    avisoWhatsappVisivel,
    permission,
    subscription,
    currentView,
  ]);

  const handleDismiss = useCallback(() => {
    setIsVisible(false);
    try {
      const nextDismiss = Date.now() + DISMISS_DURATION_MS;
      localStorageSeguro().setItem(DISMISS_KEY, nextDismiss.toString());
    } catch {
      // Ignorar erros de storage
    }
  }, []);

  const handleSubscribe = useCallback(async () => {
    if (inscrevendoRef.current) return;
    inscrevendoRef.current = true;
    setIsSubscribing(true);
    try {
      const result = await subscribe();
      if (result) {
        setIsVisible(false);
      }
    } catch (err) {
      console.error("[PushBanner] Erro ao se inscrever:", err);
    } finally {
      inscrevendoRef.current = false;
      setIsSubscribing(false);
    }
  }, [subscribe]);

  const naTela =
    isVisible &&
    !isKeyboardOpen &&
    !semConta &&
    !haCamadaAberta &&
    !avisoWhatsappVisivel &&
    pushConfigurado &&
    sondado;
  useEffect(() => {
    onVisibleChange?.(naTela);
    return () => onVisibleChange?.(false);
  }, [naTela, onVisibleChange]);

  // Quem não entrou na conta não consegue aceitar ("Quero Receber!" só diria
  // "entre na sua conta primeiro" e a caixa continuaria ali). Fica no
  // render, e não no efeito, de propósito: o relógio dos 2,5 s não reinicia
  // quando a sessão termina de carregar, então para quem TEM conta o
  // convite nasce no mesmo momento de antes.
  if (!naTela) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ y: 80, opacity: 0, scale: 0.95 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: 80, opacity: 0, scale: 0.95 }}
        transition={{ type: "spring", stiffness: 380, damping: 28 }}
        className={cn(
          "fixed left-4 right-4 z-[999] mx-auto max-w-md",
          // No computador o cartão fica no canto, sem tapar o meio da vitrine.
          "lg:left-auto lg:right-6 lg:mx-0 lg:w-[376px]",
          "bottom-[calc(80px+var(--safe-area-bottom,0px))] lg:bottom-6",
          // No tablet, soma as duas bordas de 1 px da barra e deixa 16 px de folga.
          "md:bottom-[calc(var(--nav-height)+var(--safe-area-bottom,0px)+var(--customer-nav-offset)+2px+16px)]",
          // "Sobre a loja" tem o botão do WhatsApp (52 px, a 24 do fundo) no
          // computador: o cartão sobe para não cobri-lo.
          currentView === "about-store" && "lg:bottom-24",
        )}
      >
        {/* Só tokens do tema: a cor é a --primary de cada loja. O anel contorna
            selo e botão de loja branca (claro) ou muito escura (escuro). */}
        <div className="relative rounded-2xl border border-solid border-border bg-card p-4 text-card-foreground shadow-2xl">
          <button
            type="button"
            onClick={handleDismiss}
            className="absolute right-1 top-1 grid size-11 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="Fechar"
            aria-label="Fechar"
          >
            <X className="size-4" />
          </button>

          <div className="flex items-start gap-3">
            <div className="flex size-11 flex-shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground ring-1 ring-black/10 dark:ring-white/25">
              <BellRing className="size-5" aria-hidden="true" />
            </div>

            <div className="min-w-0 flex-1">
              {/* pr-8: o nome longo não passa por baixo do X. */}
              <p className="truncate pr-8 text-xs font-medium text-muted-foreground">
                {appName}
              </p>
              <h4 className="mt-0.5 text-balance pr-8 text-base font-bold leading-tight">
                Ofertas em primeira mão
              </h4>
              <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
                A gente avisa quando chegar promoção ou novidade.
              </p>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={handleSubscribe}
              disabled={isSubscribing}
              className="flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-all hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50 ring-1 ring-black/10 dark:ring-white/25"
            >
              {isSubscribing ? (
                <span className="motion-safe:animate-pulse">Ativando...</span>
              ) : (
                "Quero Receber!"
              )}
            </button>

            <button
              type="button"
              onClick={handleDismiss}
              className="min-h-11 whitespace-nowrap rounded-xl px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              Agora Não
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
