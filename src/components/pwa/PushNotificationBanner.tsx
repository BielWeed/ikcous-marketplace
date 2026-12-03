import { useStore } from "@/contexts/StoreContext";
import { useHaCamadaAberta } from "@/hooks/useHaCamadaAberta";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import {
  CHAVE_DO_ADIAMENTO_DO_CONVITE,
  adiamentoEstaValendo,
} from "@/lib/avisos-do-aparelho";
import { nomeDaLoja } from "@/lib/nome-da-loja";
import { cn } from "@/lib/utils";
import { AnimatePresence, motion } from "framer-motion";
import { BellRing, Heart, X } from "lucide-react";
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
  const { isSupported, permission, subscription, semConta, subscribe } =
    usePushNotifications();
  // Nome da loja em runtime: banco (config.storeName) com fallback no branding do build
  const { config } = useStore();
  // Mesma regra das outras quatro telas (revisao 20260825-1015, achado 2):
  // string VAZIA tambem e "sem nome" — `??` devolveria "" e a frase
  // sairia com buraco (" Novidades..."). `?.trim() ||` cai no fallback.
  const appName = nomeDaLoja(config);
  const [isVisible, setIsVisible] = useState(false);
  const [isSubscribing, setIsSubscribing] = useState(false);
  const inscrevendoRef = useRef(false);
  // UI-191 (G2): com uma folha/diálogo aberto o convite sai do caminho -- ele é
  // fixo, z-[999], a 80px do fundo, e cobria o rodapé "Adicionar" da folha de
  // opções e o "Aplicar filtros" da busca. O sinal é global (o modal trava a
  // rolagem do <body>), então vale para toda folha, sem lista de telas.
  const haCamadaAberta = useHaCamadaAberta();

  useEffect(() => {
    // 1. Suporte do navegador obrigatorio. O hook comeca dizendo "tem suporte"
    // e pode DESMARCAR depois (service worker que nao liga no prazo): o convite
    // que ja subiu tem de sair, senao o toque cai num subscribe() mudo.
    if (!isSupported) {
      setIsVisible(false);
      return;
    }

    // 2. Nao exibir em telas administrativas ou sucesso de pedido
    if (currentView.startsWith("admin") || currentView === "order-success") {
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
    // endereço (Salvar endereço, a 64px do fundo) e o detalhe do pedido
    // (Publicar Avaliação, na folha da avaliação). A caixa, a 80px do fundo,
    // cobria esses botões e o toque caía nela.
    //
    // 2-quinquies. NEM na tela do sino (notifications): ela já traz o cartão
    // "Avisos desligados" com o botão Ligar avisos; o convite flutuante por
    // cima dela repetia o mesmo pedido e cobria a lista.
    if (
      currentView === "address-form" ||
      currentView === "order-details" ||
      currentView === "notifications"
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
      const dismissedUntil = localStorage.getItem(DISMISS_KEY);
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
  }, [isSupported, permission, subscription, currentView]);

  const handleDismiss = useCallback(() => {
    setIsVisible(false);
    try {
      const nextDismiss = Date.now() + DISMISS_DURATION_MS;
      localStorage.setItem(DISMISS_KEY, nextDismiss.toString());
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

  const naTela = isVisible && !isKeyboardOpen && !semConta && !haCamadaAberta;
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
          "bottom-[calc(80px+var(--safe-area-bottom,0px))] lg:bottom-6",
          // No tablet, soma as duas bordas de 1 px da barra e deixa 16 px de folga.
          "md:bottom-[calc(var(--nav-height)+var(--safe-area-bottom,0px)+var(--customer-nav-offset)+2px+16px)]",
        )}
      >
        <div className="relative overflow-hidden rounded-2xl border border-secondary/25 bg-zinc-950/95 p-4 shadow-2xl backdrop-blur-2xl text-white">
          {/* Linha superior com brilho gradiente secondary */}
          <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-secondary/70 to-transparent" />

          {/* Botao de fechar (X) */}
          <button
            onClick={handleDismiss}
            className="absolute right-1 top-1 grid size-11 place-items-center rounded-full text-zinc-400 hover:bg-secondary/10 hover:text-secondary transition-colors"
            title="Fechar"
            aria-label="Fechar"
          >
            <X className="size-4" />
          </button>

          <div className="flex items-start gap-3.5 pr-8">
            {/* Icone de sino animado com tema secondary e glow */}
            <div className="relative flex-shrink-0">
              <div className="absolute inset-0 rounded-xl bg-secondary/20 blur-sm motion-safe:animate-ping" />
              <div className="relative flex size-11 items-center justify-center rounded-xl border border-secondary/30 bg-secondary/10 text-secondary shadow-inner">
                <BellRing className="size-5 motion-safe:animate-bounce" />
              </div>
            </div>

            {/* Conteudo do banner de notificacoes da loja */}
            <div className="flex-1 space-y-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h4 className="text-xs font-black uppercase tracking-wider text-white">
                  {appName} Novidades 🔔
                </h4>
              </div>
              <p className="text-xs leading-snug text-zinc-300">
                Fique por dentro de{" "}
                <strong className="text-secondary font-semibold">
                  promoções
                </strong>
                ,{" "}
                <strong className="text-secondary font-semibold">
                  novidades
                </strong>{" "}
                e{" "}
                <strong className="text-secondary font-semibold">
                  ofertas exclusivas
                </strong>{" "}
                direto no seu celular!
              </p>
            </div>
          </div>

          {/* Botoes de Acao: na largura toda do cartao (UI-191 G2b) -- dentro da
              coluna do texto o "Quero Receber!" quebrava em duas linhas. */}
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={handleSubscribe}
              disabled={isSubscribing}
              className="flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-primary px-3.5 py-2 text-xs font-black uppercase tracking-wider text-primary-foreground shadow-lg shadow-black/25 hover:bg-primary/90 active:scale-95 transition-all disabled:opacity-50"
            >
              {isSubscribing ? (
                <span className="animate-pulse">Ativando...</span>
              ) : (
                <>
                  <Heart className="size-3.5 fill-white/80" />
                  Quero Receber!
                </>
              )}
            </button>

            <button
              onClick={handleDismiss}
              className="min-h-11 whitespace-nowrap rounded-xl border border-solid border-white/10 bg-zinc-900 px-4 py-2 text-xs font-bold text-zinc-400 hover:bg-zinc-800 hover:text-white transition-colors"
            >
              Agora Não
            </button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
