import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useLayoutEffect,
} from "react";

import { CabecalhoCliente } from "@/components/desktop/CabecalhoCliente";
import { PaginaDoComputador } from "@/components/desktop/PaginaDoComputador";
import { CONTAINER_DO_COMPUTADOR } from "@/components/desktop/medidas";
import "@/views/customer/produto-desktop.css";
import { AdminAreaGate } from "@/components/layouts/AdminAreaGate";
import { TelaDeVerificacaoFalhou } from "@/components/layouts/TelaDeVerificacaoFalhou";
import { MaintenanceView } from "@/components/pwa/MaintenanceView";
import { PWAUpdateManager } from "@/components/pwa/PWAUpdateGate";
import { aoIniciarAposAtualizacao } from "@/components/pwa/ao-iniciar-apos-atualizacao";
import { applyThemeColor, branding } from "@/config/branding";
import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import { instalarConsumidorDoAtalhoDoIcone } from "@/lib/atalho-do-icone";
import {
  esquecerChaveDoPedidoDe,
  haChaveDoPedidoVigente,
} from "@/lib/chave-do-pedido";
import {
  destinoPosLogin,
  entradaDoPainelEmManutencao,
  idDeDevolucaoDoPainel,
  idDeEndereco,
  idDePedidoDoPainel,
  idDeProdutoDoPainel,
  idDeUsuarioDoPainel,
  idDoDestinoPosLogin,
  painelSemContaPedeEntrada,
} from "@/lib/destinoPosLogin";
import {
  AVISO_ENVIO_DO_CHECKOUT_EM_CURSO,
  haEnvioDoCheckoutEmCurso,
} from "@/lib/envio-do-checkout-em-curso";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { chaveDaTelaDoCheckout } from "@/lib/pagamento-na-tela-quando-a-sessao-cai";
import {
  PRAZO_DA_SESSAO_NA_RECARGA_MS,
  esquecerPedidoPendenteDoCheckout,
  esquecerTodosOsPedidosPendentesDoCheckout,
  existeAlgumPedidoPendenteDoCheckout,
  lerPedidoPendenteDoCheckout,
} from "@/lib/pedido-pendente-do-checkout";
import {
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { descartarRascunhoDeTexto } from "@/lib/rascunho-de-texto";
import { descartarRascunhoDoBanner } from "@/lib/rascunho-do-banner";
import { descartarRascunhoDoProduto } from "@/lib/rascunho-do-produto";
import {
  instalarReceptorDoPedidoDoAviso,
  mostrarAvisoDoPedidoNaTela,
} from "@/lib/receptor-do-pedido-do-aviso";
import { esquecerReciboDeVisitanteDoCheckout } from "@/lib/recibo-do-checkout";
import { esquecerRolagemDoProdutoAberto } from "@/lib/rolagemDaEntradaNova";
import { rolarAoCatalogo } from "@/lib/rolar-ao-catalogo";
import { uuidDeUsuarioValido } from "@/lib/uuid-valido";

// Mesmo padrão de useUpdateCheck/recuperacao-chunk: o `define` mora no build;
// fora dele (runner de teste), o app segue de pé.
declare const __APP_VERSION__: string;
const VERSAO_DO_APP =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "";
import { mapProductFromDB } from "@/lib/mappers";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { PreloadedOrLazy, lazyWithPreload } from "@/utils/lazyWithPreload";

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
import { BarraSuperiorCliente } from "@/components/ui/custom/BarraSuperiorCliente";
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";

declare global {
  interface Window {
    removeSilentGuardianLoader?: () => void;
  }
}

import { useAuth } from "@/hooks/useAuth";
import { useProducts } from "@/hooks/useProducts";

import { useAppBadge } from "@/hooks/useAppBadge";
import { useBehavioralPrefetch } from "@/hooks/useBehavioralPrefetch";
import { useCacheWarmer } from "@/hooks/useCacheWarmer";
import { useDeferredRender } from "@/hooks/useDeferredRender";
import { useDescartarCodigoParaCadastro } from "@/hooks/useDescartarCodigoParaCadastro";
import { useFavorites } from "@/hooks/useFavorites";
import { useIrAoCarrinhoRelido } from "@/hooks/useIrAoCarrinhoRelido";
import { useNetworkAdaptive } from "@/hooks/useNetworkAdaptive";
import { usePredictiveNavigation } from "@/hooks/usePredictiveNavigation";
import {
  podeAquecerView,
  usePrefetchOnHover,
} from "@/hooks/usePrefetchOnHover";
import { useSwipeBack } from "@/hooks/useSwipeBack";
import { useViewTransition } from "@/hooks/useViewTransition";
import {
  consumirVoltarDaFolhaAntesDaGuarda,
  haFolhaDeVoltarAberta,
} from "@/hooks/useVoltarFechaAFolha";
import { useWebVitals } from "@/hooks/useWebVitals";

function DeferredTabContent({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: React.ReactNode;
}) {
  const [hasBeenActive, setHasBeenActive] = useState(active);

  useEffect(() => {
    if (active) {
      setHasBeenActive(true);
    }
  }, [active]);

  if (!hasBeenActive) return null;
  return <>{children}</>;
}

interface TabWrapperProps {
  readonly containerProprio?: boolean;
  readonly active: boolean;
  readonly children: React.ReactNode;
  readonly index?: number;
  readonly activeIndex?: number;
  readonly isTransitionSupported?: boolean;
}

function TabWrapper({
  active,
  children,
  index,
  activeIndex,
  containerProprio,
}: TabWrapperProps) {
  let positionClass = "";
  if (index !== undefined && activeIndex !== undefined && activeIndex !== -1) {
    if (index === activeIndex) {
      positionClass = "admin-tab-active";
    } else if (index < activeIndex) {
      positionClass = "admin-tab-left";
    } else {
      positionClass = "admin-tab-right";
    }
  } else {
    positionClass = active
      ? "opacity-100 pointer-events-auto z-10 visible"
      : "opacity-0 pointer-events-none z-0 invisible";
  }

  return (
    <div
      className={cn(
        "w-full h-full overflow-y-auto scroll-smooth absolute top-0 left-0 gpu-accelerated admin-tab-pane",
        positionClass,
        active ? "active-scroll-container" : "",
      )}
    >
      <PaginaDoComputador containerProprio={containerProprio}>
        {children}
      </PaginaDoComputador>
    </div>
  );
}

// Abas principais da cliente rolam dentro do <TabWrapper>
// (`.active-scroll-container`), enquanto `<main>` recebe `overflow-y-hidden`.
const ABAS_PRINCIPAIS_CLIENTE: readonly View[] = [
  "home",
  "favorites",
  "cart",
  "orders",
  "profile",
];

// Nome falado da tela principal ao trocar de tela (região de aviso do App).
// As outras telas ficam sem nome: o aviso fica vazio.
const NOME_DA_TELA = new Map<string, string>([
  ...Object.entries(NOMES_DO_PAINEL),
  ["home", "Início"],
  ["favorites", "Favoritos"],
  ["cart", "Carrinho"],
  ["orders", "Meus pedidos"],
  ["profile", "Minha conta"],
  ["checkout", "Finalizar compra"],
]);

function ViewLoadingFallback() {
  const isReady = useDeferredRender(150);
  if (!isReady) return null;
  return (
    <div
      role="status"
      className="flex min-h-[40vh] flex-col items-center justify-center space-y-4"
    >
      <div className="size-10 animate-spin rounded-full border-[3px] border-zinc-900/10 border-t-zinc-900" />
      <p className="animate-pulse text-sm font-medium text-zinc-500">
        Carregando...
      </p>
    </div>
  );
}

function AdminRouteLoading() {
  const isReady = useDeferredRender(150);
  if (!isReady) return null;
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center space-y-4">
      <div className="size-12 animate-spin rounded-full border-4 border-zinc-900 border-t-transparent" />
      <p className="animate-pulse font-medium text-muted-foreground">
        Verificando permissões...
      </p>
    </div>
  );
}

// Skeletons and fallback moved to AdminArea.tsx to prevent structural exposure before auth check completes.

function AdminAccessDenied({
  onNavigate,
}: {
  readonly onNavigate: (
    view: View,
    id?: string,
    bypassDirtyCheck?: boolean,
  ) => void;
}) {
  // #123 — três estados: "unknown" (a RPC `is_admin` ainda não respondeu)
  // não pode ser tratado como "não é admin". Um admin legítimo, no boot,
  // passa por aqui com `adminStatus === "unknown"` (o pai só troca para
  // `<AdminArea>` quando `isAdmin` vira `true`) — expulsar nesse instante
  // era exatamente o piscar que a Parte B veio resolver.
  const {
    adminStatus,
    loading,
    user,
    adminVerificacaoFalhou,
    tentarVerificarAdminDeNovo,
  } = useAuth();

  useEffect(() => {
    // If auth is still loading, wait.
    if (loading) return;

    // SEM sessão não há veredito de permissão a dar: quem decide a rota é o
    // `syncWithUrl` (painel sem conta pede a tela de entrada e guarda o
    // pedido). Este efeito é de FILHO e roda antes do dele; expulsar aqui
    // mandava para a vitrine, com "Acesso restrito", a lojista cuja sessão
    // guardada o servidor acabou de derrubar (refresh token vencido) — e a
    // transição terminava por cima do redirecionamento para a entrada. Quem
    // TEM sessão e não é admin continua expulsa, com o aviso, como sempre.
    if (!user) return;

    // Ainda verificando com o servidor — não expulsa, não redireciona.
    if (adminStatus === "unknown") return;

    // Confirmado que não é admin: redireciona com aviso.
    // O efeito do filho roda antes da limpeza do pai no commit da revogação,
    // então o bypass impede o diálogo de formulário sujo de travar a expulsão.
    if (adminStatus !== "admin") {
      console.warn("[App] Admin access denied. Redirecting to home.");
      toast.error("Acesso restrito a administradores.");
      onNavigate("home", undefined, true);
    }
  }, [onNavigate, adminStatus, loading, user]);

  // O servidor NÃO respondeu se ela é dona (internet ruim): não é "acesso
  // restrito". A mesma tela que o portão do painel mostra, com "Tentar de novo"
  // — e nenhum dado do painel. `adminStatus` segue "unknown" (o efeito acima
  // não expulsa), e `isAdmin` falso mantém o painel desmontado.
  if (user && !loading && adminStatus === "unknown" && adminVerificacaoFalhou) {
    return (
      <TelaDeVerificacaoFalhou
        onTentarDeNovo={tentarVerificarAdminDeNovo}
        onVoltar={() => onNavigate("home", undefined, true)}
      />
    );
  }

  return <AdminRouteLoading />;
}
import { modoManutencao } from "@/config/configuracaoDaLoja";
import { corPrimariaEfetiva } from "@/config/cor-da-loja";
import { NOMES_DO_PAINEL, type TelaDoPainel } from "@/config/nomes-do-painel";
import { TELAS_COM_ID_NA_URL, TELAS_DE_ENTRADA } from "@/config/rotas";
import { CartProvider } from "@/contexts/CartContext";
import { FavoritesProvider } from "@/contexts/FavoritesContext";
import { StoreProvider, useStore } from "@/contexts/StoreContext";
import { useCartActions, useCartState } from "@/hooks/useCart";
import type { FiltrosDaBusca, QuantidadeDaBusca } from "@/hooks/useSearch";
import {
  chaveDoItem,
  estoqueDaLinha,
  separarChave,
} from "@/lib/escolhas-do-item";
import type { CartItem, Product, SortOption, View } from "@/types";
import { haptic } from "@/utils/haptic";
import { destinoDoPopstate } from "@/utils/volta-do-navegador-no-painel";

// F1 "loja abre mais rápido" (frente glm-perf-1paint-0309, 04/09/2026):
// Header, BottomNav e CartReminder usam framer-motion e eram importados
// estaticamente — junto com o import de framer-motion do próprio App, isso
// puxava o chunk vendor-motion (~123 KB brutos / ~40 KB gzip) para o pacote
// que o navegador baixa no primeiro paint de toda loja. Agora são chunks
// lazy: o entry não parseia nem executa a biblioteca antes do primeiro
// conteúdo. O DOWNLOAD dos chunks do chrome continua acontecendo logo após
// o primeiro render (o Header lazy montado pede o dele, e o dele puxa o
// vendor-motion) — em cascata, não em paralelo com o entry; por isso os
// fallbacks do Header e do BottomNav reservam a GEOMETRIA (sem salto de
// layout na janela em que o splash não cobre — ele é 1× por sessão).
// Este arquivo NÃO pode voltar a importar framer-motion (nem módulo que o
// importe estaticamente) — cavalca o teste
// tests/front/perf-entrada-sem-animacao-no-1o-paint.test.ts.
const Header = React.lazy(() =>
  import("@/components/ui/custom/Header").then((m) => ({ default: m.Header })),
);
const BottomNav = React.lazy(() =>
  import("@/components/ui/custom/BottomNav").then((m) => ({
    default: m.BottomNav,
  })),
);
const CartReminder = React.lazy(() =>
  import("@/components/ui/custom/CartReminder").then((m) => ({
    default: m.CartReminder,
  })),
);
const HomeView = lazyWithPreload(() =>
  import("@/views/customer/HomeView").then((m) => ({ default: m.HomeView })),
);
const CartView = lazyWithPreload(() =>
  import("@/views/customer/CartView").then((m) => ({ default: m.CartView })),
);
const ProductView = lazyWithPreload(() =>
  import("@/views/customer/ProductView").then((m) => ({
    default: m.ProductView,
  })),
);
const CheckoutView = lazyWithPreload(() =>
  import("@/views/customer/CheckoutView").then((m) => ({
    default: m.CheckoutView,
  })),
);
const NotificationsView = lazyWithPreload(() =>
  import("@/views/customer/NotificationsView").then((m) => ({
    default: m.NotificationsView,
  })),
);
const ProfileView = lazyWithPreload(() =>
  import("@/views/customer/ProfileView").then((m) => ({
    default: m.ProfileView,
  })),
);
const UserProfileView = lazyWithPreload(() =>
  import("@/views/customer/UserProfileView").then((m) => ({
    default: m.UserProfileView,
  })),
);
const AboutStoreView = lazyWithPreload(() =>
  import("@/views/customer/AboutStoreView").then((m) => ({
    default: m.AboutStoreView,
  })),
);
// Termos de uso, Privacidade e Trocas e devoluções: uma página só, três textos.
const PoliticaDaLojaView = lazyWithPreload(() =>
  import("@/views/customer/PoliticaDaLojaView").then((m) => ({
    default: m.PoliticaDaLojaView,
  })),
);

// --- LAZY LOADED ADMIN VIEWS ---
// O portao do painel mora em `@/components/layouts/AdminAreaGate`. Ele saiu de
// dentro de um `React.lazy` aqui (achado 1 da auditoria de 26/08/2026): o
// carregador tratava "o servidor disse que voce nao e admin" e "o servidor nao
// respondeu" como o mesmo caso, e os dois expulsavam com
// `window.location.href`. O motivo inteiro esta escrito no arquivo do portao.
// O nome `AdminArea` fica porque e assim que VIEW_COMPONENTS e o render abaixo
// o chamam.
const AdminArea = AdminAreaGate;

const AdminLogin = lazyWithPreload(() =>
  import("@/views/admin/AdminLoginView").then((m) => ({
    default: m.AdminLoginView,
  })),
);

// --- LAZY LOADED CUSTOMER VIEWS ---
const AuthView = lazyWithPreload(() =>
  import("@/views/shared/AuthView").then((m) => ({ default: m.AuthView })),
);
const AddressFormView = lazyWithPreload(() =>
  import("@/views/customer/AddressFormView").then((m) => ({
    default: m.AddressFormView,
  })),
);
const AccountSettings = lazyWithPreload(() =>
  import("@/views/customer/AccountSettingsView").then((m) => ({
    default: m.AccountSettingsView,
  })),
);
const OrderDetailsView = lazyWithPreload(() =>
  import("@/views/customer/OrderDetailsView").then((m) => ({
    default: m.OrderDetailsView,
  })),
);
const SearchView = lazyWithPreload(() =>
  import("@/views/customer/SearchView").then((m) => ({
    default: m.SearchView,
  })),
);
const FavoritesView = lazyWithPreload(() =>
  import("@/views/customer/FavoritesView").then((m) => ({
    default: m.FavoritesView,
  })),
);

// F1 (glm-perf-1paint-0309): os três usos de framer-motion que viviam no
// corpo do App (wrapper das abas, troca de view secundária e barra de
// progresso de rota) moram agora no módulo abaixo — fora do gráfico estático
// do entry, junto com o vendor-motion. Animações idênticas, movidas
// verbatim. No ramo SEM View Transitions os shells participam do primeiro
// render das abas/views e pedem o chunk no primeiro paint (em cascata —
// coberto pelo splash na 1ª visita; no reload da mesma sessão há uma
// janela curta com o fallback de mesma geometria). A barra de rota é a
// única renderizada SOB DEMANDA (`isRouteLoading`), para não pedir chunk
// nenhum por conta própria no boot.
const MainTabsMotionShell = lazyWithPreload(() =>
  import("@/components/layouts/AppMotionFallbacks").then((m) => ({
    default: m.MainTabsMotionShell,
  })),
);
const SecondaryViewMotionShell = lazyWithPreload(() =>
  import("@/components/layouts/AppMotionFallbacks").then((m) => ({
    default: m.SecondaryViewMotionShell,
  })),
);
const RouteLoadingProgress = lazyWithPreload(() =>
  import("@/components/layouts/AppMotionFallbacks").then((m) => ({
    default: m.RouteLoadingProgress,
  })),
);

const VIEW_COMPONENTS = {
  home: HomeView,
  cart: CartView,
  "product-detail": ProductView,
  checkout: CheckoutView,
  profile: ProfileView,
  admin: AdminArea,
  "admin-dashboard": AdminArea,
  search: SearchView,
  auth: AuthView,
  login: AuthView,
  favorites: FavoritesView,
  notifications: NotificationsView,
  orders: CartView,
  "order-details": OrderDetailsView,
  "recently-viewed": HomeView,
  "account-settings": AccountSettings,
  "admin-products": AdminArea,
  "admin-product-form": AdminArea,
  "admin-fornecedores": AdminArea,
  "admin-orders": AdminArea,
  "admin-pdv": AdminArea,
  "admin-crm": AdminArea,
  "admin-financeiro": AdminArea,
  "admin-devolucoes": AdminArea,
  "admin-coupons": AdminArea,
  "admin-coupon-form": AdminArea,
  "admin-banners": AdminArea,
  "admin-carousels": AdminArea,
  "admin-app-color": AdminArea,
  "admin-free-shipping-card": AdminArea,
  "admin-shipping": AdminArea,
  "admin-shipping-national": AdminArea,
  "admin-settings": AdminArea,
  "admin-reviews": AdminArea,
  "admin-qa": AdminArea,
  "admin-customers": AdminArea,
  "admin-user-detail": AdminArea,
  "admin-push": AdminArea,
  "admin-notifications": AdminArea,
  "admin-whatsapp-config": AdminArea,
  "admin-about-store": AdminArea,
  "address-form": AddressFormView,
  "admin-login": AdminLogin,
  "user-profile": UserProfileView,
  "about-store": AboutStoreView,
  terms: PoliticaDaLojaView,
  privacy: PoliticaDaLojaView,
  "returns-policy": PoliticaDaLojaView,
};

// F1 (glm-perf-1paint-0309): PushNotificationBanner usa framer-motion —
// sai do import estático e vira chunk lazy (o banner só nasce quando chega
// push, bem depois do boot). Nada muda na cara dele.
const PushNotificationBanner = React.lazy(() =>
  import("@/components/pwa/PushNotificationBanner").then((m) => ({
    default: m.PushNotificationBanner,
  })),
);

export default function App() {
  // Global check for session-based splash skip
  useEffect(() => {
    if (
      globalThis.window !== undefined &&
      sessionStorageSeguro().getItem("splash_shown")
    ) {
      const loader = document.getElementById("silent-guardian-loader");
      if (loader) loader.remove();
    }
  }, []);

  return (
    <StoreProvider>
      <CartProvider>
        <FavoritesProvider>
          <AppContent />
        </FavoritesProvider>
      </CartProvider>
    </StoreProvider>
  );
}

// Sem diferenciar maiúscula de minúscula: o banco aceita o uuid do link em
// maiúsculas (digitado à mão, planilha, banner do lojista) e devolve o produto
// com o id em minúsculas; a comparação exata nunca o achava e a tela ficava
// presa em "Carregando produto…". Só aqui: o `?id=` também serve a pedido,
// cupom e usuário, então o id da URL não é normalizado na leitura.
const getProductById = (products: Product[], id: string) => {
  if (!id) return undefined;
  const idEmMinusculas = id.toLowerCase();
  return products.find((p) => p.id.toLowerCase() === idEmMinusculas);
};

// Link de produto compartilhado em rede PENDURADA (conecta e não responde):
// sem prazo a tela ficava branca para sempre. 12 s para a consulta do produto
// (mesmo prazo das consultas baratas do checkout); 15 s é quanto a tela espera
// catálogo/sessão carregarem antes de oferecer "Tentar de novo".
const PRAZO_DA_CHECAGEM_DO_PRODUTO_MS = 12_000;
const PRAZO_DA_ESPERA_DO_PRODUTO_MS = 15_000;

const getNavigationDirection = (
  from: View,
  to: View,
): "forward" | "back" | "none" => {
  // Mapeamento hierárquico com pesos de navegação para todas as telas do admin
  const adminViewIndices: Record<string, number> = {
    admin: 0,
    "admin-dashboard": 0,
    "admin-push": 3.3,
    "admin-notifications": 0.3,
    "admin-orders": 1,
    "admin-pdv": 1.2,
    "admin-crm": 0.1,
    "admin-financeiro": 0.2,
    "admin-devolucoes": 1.1,
    "admin-reviews": 3.1,
    "admin-qa": 3.2,
    "admin-products": 2,
    "admin-product-form": 2.4,
    "admin-fornecedores": 2.45,
    "admin-coupons": 2.5,
    "admin-coupon-form": 2.52,
    "admin-banners": 2.6,
    "admin-carousels": 2.62,
    "admin-app-color": 2.64,
    "admin-free-shipping-card": 2.66,
    "admin-shipping": 4.3,
    "admin-shipping-national": 4.32,
    "admin-customers": 3,
    "admin-whatsapp-config": 4.25,
    "admin-about-store": 4.2,
    "admin-user-detail": 3.5,
    "admin-settings": 4,
  };

  if (from in adminViewIndices && to in adminViewIndices) {
    return adminViewIndices[to] >= adminViewIndices[from] ? "forward" : "back";
  }

  // Default behaviors for main customer pages
  const mainTabs: Record<string, number> = {
    home: 0,
    favorites: 1,
    cart: 2,
    profile: 3,
  };
  if (from in mainTabs && to in mainTabs) {
    return mainTabs[to] >= mainTabs[from] ? "forward" : "back";
  }

  // Going back to main views from detail views
  if (
    from === "product-detail" &&
    (to === "home" ||
      to === "favorites" ||
      to === "cart" ||
      to === "profile" ||
      to === "search" ||
      to === "recently-viewed")
  )
    return "back";
  if (from === "checkout" && to === "cart") return "back";
  if (from === "order-details" && to === "orders") return "back";
  if (from === "orders" && to === "profile") return "back";
  if (from === "address-form" && to === "profile") return "back";
  if (from === "account-settings" && to === "profile") return "back";
  if (from === "user-profile" && to === "profile") return "back";
  if (from === "recently-viewed" && to === "profile") return "back";
  if (
    (from === "auth" || from === "login") &&
    (to === "home" || to === "profile")
  )
    return "back";
  if (from === "admin" && to === "profile") return "back";
  if (from.startsWith("admin") && to === "profile") return "back";

  return "forward";
};

// pageVariants saiu daqui: virou morador de
// src/components/layouts/AppMotionFallbacks.tsx junto do SecondaryViewMotionShell
// (F1 — framer-motion fora do gráfico do entry), sem mudar uma linha de animação.

const ADMIN_TABS_SET = new Set([
  "admin-dashboard",
  "admin",
  "admin-products",
  "admin-orders",
  "admin-customers",
  "admin-settings",
]);

const VIEWS_COM_ID_NA_URL = TELAS_COM_ID_NA_URL;

const limparEstadoDoHistorico = (
  state: unknown,
  view: View,
  id?: string | null,
): Record<string, unknown> => {
  const base: Record<string, unknown> =
    state && typeof state === "object"
      ? (state as Record<string, unknown>)
      : {};
  const {
    modal: _modal,
    folhaDePolitica: _folha,
    isBase: _isBase,
    id: _id,
    ...resto
  } = base;
  return id ? { ...resto, view, id } : { ...resto, view };
};

const ORDENS_DA_BUSCA: ReadonlySet<string> = new Set([
  "price_asc",
  "price_desc",
  "name_asc",
  "newest",
]);

interface EstadoDaBuscaNoHistorico {
  termo: string;
  filtros: FiltrosDaBusca | null;
  quantidade: QuantidadeDaBusca | null;
}

const lerEstadoDoHistoricoSeguro = (): Record<string, unknown> | null => {
  try {
    const state = globalThis.history?.state;
    return state && typeof state === "object" && !Array.isArray(state)
      ? (state as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

const substituirEstadoDoHistoricoSeguro = (
  estado: Record<string, unknown>,
): boolean => {
  try {
    if (typeof globalThis.history?.replaceState !== "function") return false;
    globalThis.history.replaceState(estado, "");
    return true;
  } catch {
    return false;
  }
};

const precoDeFiltroValido = (valor: unknown): valor is number | "" =>
  valor === "" ||
  (typeof valor === "number" && Number.isFinite(valor) && valor >= 0);

const lerBuscaDoHistorico = (
  state: unknown,
): EstadoDaBuscaNoHistorico | null => {
  if (!state || typeof state !== "object" || Array.isArray(state)) return null;
  const bruto = (state as Record<string, unknown>).busca;
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const registro = bruto as Record<string, unknown>;
  if (typeof registro.termo !== "string") return null;

  let filtros: FiltrosDaBusca | null = null;
  if (registro.filtros !== null && registro.filtros !== undefined) {
    if (
      typeof registro.filtros !== "object" ||
      Array.isArray(registro.filtros)
    ) {
      return null;
    }
    const f = registro.filtros as Record<string, unknown>;
    if (
      typeof f.category !== "string" ||
      !precoDeFiltroValido(f.minPrice) ||
      !precoDeFiltroValido(f.maxPrice) ||
      typeof f.sort !== "string" ||
      !ORDENS_DA_BUSCA.has(f.sort)
    ) {
      return null;
    }
    filtros = {
      category: f.category,
      minPrice: f.minPrice,
      maxPrice: f.maxPrice,
      sort: f.sort as FiltrosDaBusca["sort"],
    };
  }

  let quantidade: QuantidadeDaBusca | null = null;
  if (registro.quantidade !== null && registro.quantidade !== undefined) {
    if (
      typeof registro.quantidade !== "object" ||
      Array.isArray(registro.quantidade)
    ) {
      return null;
    }
    const q = registro.quantidade as Record<string, unknown>;
    if (
      typeof q.termo !== "string" ||
      typeof q.quantidade !== "number" ||
      !Number.isFinite(q.quantidade) ||
      q.quantidade <= 0
    ) {
      return null;
    }
    quantidade = { termo: q.termo, quantidade: q.quantidade };
  }

  return { termo: registro.termo, filtros, quantidade };
};

const mesmaBuscaNoHistorico = (
  a: EstadoDaBuscaNoHistorico | null,
  b: EstadoDaBuscaNoHistorico,
): boolean =>
  a !== null &&
  a.termo === b.termo &&
  (a.filtros === null
    ? b.filtros === null
    : b.filtros !== null &&
      a.filtros.category === b.filtros.category &&
      a.filtros.minPrice === b.filtros.minPrice &&
      a.filtros.maxPrice === b.filtros.maxPrice &&
      a.filtros.sort === b.filtros.sort) &&
  (a.quantidade === null
    ? b.quantidade === null
    : b.quantidade !== null &&
      a.quantidade.termo === b.quantidade.termo &&
      a.quantidade.quantidade === b.quantidade.quantidade);

const AppBadgeSynchronizer = React.memo(function AppBadgeSynchronizer() {
  const { cartCount } = useCartState();
  const { setBadge, clearBadge } = useAppBadge();

  useEffect(() => {
    if (cartCount > 0) {
      setBadge(cartCount);
    } else {
      clearBadge();
    }
  }, [cartCount, setBadge, clearBadge]);

  return null;
});

// Entrega o carrinho ATUAL e a releitura de catálogo a quem só precisa LER no
// toque (handleQuickBuy), sem inscrever o AppContent inteiro nas mudanças do
// carrinho -- o mesmo motivo do AppBadgeSynchronizer acima.
const CarrinhoAtual = React.memo(function CarrinhoAtual({
  aoMudar,
  aoRegistrarReleitura,
}: {
  readonly aoMudar: (cart: readonly CartItem[]) => void;
  readonly aoRegistrarReleitura: (ir: (depois: () => void) => void) => void;
}) {
  const { cart } = useCartState();
  const irAoCarrinhoRelido = useIrAoCarrinhoRelido();
  useEffect(() => {
    aoMudar(cart);
  }, [aoMudar, cart]);
  useEffect(() => {
    aoRegistrarReleitura(irAoCarrinhoRelido);
  }, [aoRegistrarReleitura, irAoCarrinhoRelido]);
  return null;
});

const AppContent = () => {
  const {
    user,
    isAdmin,
    adminStatus,
    adminVerificacaoFalhou,
    loading: authLoading,
    restaurarDestinoGoogle,
  } = useAuth();
  const {
    products,
    loading: productsLoading,
    fetchProducts: recarregarProdutos,
  } = useProducts();
  const { navigate: startTransition, isSupported: isTransitionSupported } =
    useViewTransition();

  const { addToCart } = useCartActions();
  const carrinhoAtualRef = useRef<readonly CartItem[]>([]);
  // Esvaziar o carrinho de novo não desfaz o início de outra compra.
  const carrinhoJaTeveItensRef = useRef(false);
  const irAoCarrinhoRelidoRef = useRef<((ir: () => void) => void) | null>(null);
  const comprandoRapidoRef = useRef(false);
  const teveItensNaCompraRapidaRef = useRef(false);
  const chaveDaCompraRapidaRef = useRef<string | null>(null);
  const rodadaDeCompraRapidaRef = useRef(0);
  const compraRapidaConsumidaRef = useRef(0);
  const [compraRapidaPronta, setCompraRapidaPronta] = useState(0);
  const guardarIrAoCarrinhoRelido = useCallback(
    (ir: (depois: () => void) => void) => {
      irAoCarrinhoRelidoRef.current = ir;
    },
    [],
  );
  const guardarCarrinhoAtual = useCallback((cart: readonly CartItem[]) => {
    carrinhoAtualRef.current = cart;
    if (cart?.length) {
      carrinhoJaTeveItensRef.current = true;
      if (comprandoRapidoRef.current) {
        teveItensNaCompraRapidaRef.current = true;
      }
    }
  }, []);
  const {
    favorites,
    toggleFavorite,
    isFavorite,
    loading: favoritesLoading,
  } = useFavorites();
  const { config, incluirProduto } = useStore();

  const [currentView, setCurrentView] = useState<View>("home");
  useDescartarCodigoParaCadastro(currentView);
  const [isStandalone, setIsStandalone] = useState(false);
  const [, setVisualBottomOffset] = useState(0);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  const isMainTab = ABAS_PRINCIPAIS_CLIENTE.includes(currentView);
  const [transitionScroll, setTransitionScroll] = useState({
    oldScroll: 0,
    newScroll: 0,
  });
  const [transitionSpacerHeight, setTransitionSpacerHeight] = useState(0);
  // Frente 10 (missão de pagamentos, 29/09/2026): id do pedido cujo pagamento
  // está sendo RETOMADO a partir do card do pedido (OrderDetailsView). Sem
  // isto, o `orderId` do checkout morria com o `useState` da view desmontada
  // e o cliente que saiu antes de pagar não tinha volta. Limpo em TODA
  // navegação (handleNavigate, 4º param) exceto quando a própria retomada
  // o define — carrinho→checkout nunca herda uma retomada velha.
  const [checkoutRetomadaId, setCheckoutRetomadaId] = useState<string | null>(
    null,
  );
  // Recarga (04/10/2026): o PIX pendente sobrevive ao F5. O CheckoutView
  // guarda SÓ o id do pedido em pagamento no `sessionStorage`, por usuário
  // (src/lib/pedido-pendente-do-checkout.ts); a página CARREGADA já em
  // /checkout devolve esse id como retomada — o MESMO caminho do "Retomar
  // pagamento" do card, com `retomadaDaRecarga` para o CheckoutView
  // descartar calado o que não for pedido online pendente deste cliente.
  const [retomadaDaRecarga, setRetomadaDaRecarga] = useState(false);
  // Lido uma vez, na montagem: é a URL da CARGA da página, não a de agora.
  const [cargaNoCheckout] = useState(
    () =>
      typeof window !== "undefined" &&
      globalThis.location.pathname.replace(/\/$/, "") === "/checkout",
  );
  // Liberar a tela no prazo não encerra a retomada: a conta ainda pode chegar.
  const [checkoutDaRecargaLiberado, setCheckoutDaRecargaLiberado] =
    useState(false);
  const retomadaDaRecargaConcluidaRef = useRef(false);
  // O cliente navegou: a carga deixou de ser "o F5 no checkout", e nada é
  // restaurado por cima da navegação dele.
  const navegouAntesDaRecargaRef = useRef(false);
  const idDoUsuarioDaRecarga = user?.id;
  // Sessão ATRASADA (rede lenta: o `getSession` perde a corrida de 3 s do
  // AuthContext e a sessão chega depois): carga em /checkout COM registro na
  // aba e SEM usuário ainda não é "não há pedido" — é "não sei de quem é o
  // registro". O App espera a sessão (o estado do AuthContext, sem sondagem)
  // por no máximo PRAZO_DA_SESSAO_NA_RECARGA_MS; vencido, o checkout abre
  // sem retomada nesse instante e SEM apagar o registro. Sem registro na
  // carga, nada espera: o caminho normal não ganha nenhum quadro em branco.
  const [haRegistroNaCarga] = useState(
    () => cargaNoCheckout && existeAlgumPedidoPendenteDoCheckout(),
  );
  const [prazoDaSessaoVencido, setPrazoDaSessaoVencido] = useState(false);
  const aguardaASessaoDaRecarga =
    haRegistroNaCarga && !idDoUsuarioDaRecarga && !prazoDaSessaoVencido;
  useEffect(() => {
    if (!aguardaASessaoDaRecarga || checkoutDaRecargaLiberado) return;
    const relogio = setTimeout(
      () => setPrazoDaSessaoVencido(true),
      PRAZO_DA_SESSAO_NA_RECARGA_MS,
    );
    return () => clearTimeout(relogio);
  }, [aguardaASessaoDaRecarga, checkoutDaRecargaLiberado]);
  useEffect(() => {
    if (
      retomadaDaRecargaConcluidaRef.current ||
      authLoading ||
      aguardaASessaoDaRecarga
    ) {
      return;
    }
    setCheckoutDaRecargaLiberado(true);
    if (
      haRegistroNaCarga &&
      !idDoUsuarioDaRecarga &&
      !navegouAntesDaRecargaRef.current
    ) {
      return;
    }
    retomadaDaRecargaConcluidaRef.current = true;
    // Depois do prazo, só a tela original e sem outra compra pode voltar ao
    // pedido. A URL também protege a saída cuja transição ainda não terminou.
    const podeRetomar =
      !navegouAntesDaRecargaRef.current &&
      (!prazoDaSessaoVencido ||
        (currentView === "checkout" &&
          globalThis.location.pathname.replace(/\/$/, "") === "/checkout" &&
          !carrinhoJaTeveItensRef.current));
    // Só o dono do registro o lê (a chave tem o id dele); visitante não tem
    // pedido online. Nada aqui decide se o pedido ainda é cobrável: isso é
    // a leitura do pedido no CheckoutView, sob RLS, antes de montar nada.
    const pedido =
      cargaNoCheckout && idDoUsuarioDaRecarga && podeRetomar
        ? lerPedidoPendenteDoCheckout(idDoUsuarioDaRecarga)
        : null;
    if (pedido) {
      setCheckoutRetomadaId(pedido);
      setRetomadaDaRecarga(true);
    } else if (!cargaNoCheckout && !modoManutencao()) {
      // A página carregou FORA do checkout: um registro que sobrou na aba
      // não tem mais tela para voltar. Em manutenção a vitrine não abre e o
      // pedido pendente do checkout precisa sobreviver até a loja voltar.
      esquecerTodosOsPedidosPendentesDoCheckout();
      esquecerReciboDeVisitanteDoCheckout();
    }
  }, [
    authLoading,
    aguardaASessaoDaRecarga,
    cargaNoCheckout,
    currentView,
    haRegistroNaCarga,
    idDoUsuarioDaRecarga,
    prazoDaSessaoVencido,
  ]);
  // Troca DIRETA de conta na mesma aba (A → B sem SIGNED_OUT no meio — o
  // logout já limpa pelo AuthContext): o registro de A sai junto com A.
  const usuarioAnteriorDaRecargaRef = useRef(idDoUsuarioDaRecarga);
  useEffect(() => {
    const anterior = usuarioAnteriorDaRecargaRef.current;
    usuarioAnteriorDaRecargaRef.current = idDoUsuarioDaRecarga;
    if (anterior && anterior !== idDoUsuarioDaRecarga) {
      esquecerPedidoPendenteDoCheckout(anterior);
      // Na troca direta A → B, A sai. No logout A → visitante, o registro
      // da compra em voo precisa sobreviver para A não criar um duplicado.
      if (idDoUsuarioDaRecarga) esquecerChaveDoPedidoDe(anterior);
    }
  }, [idDoUsuarioDaRecarga]);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(
    null,
  );
  const [isAdminDirty, setIsAdminDirty] = useState(false);
  const [rascunhoDePedidoPendente, setRascunhoDePedidoPendente] =
    useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<{
    view: View;
    id?: string;
    category?: string;
    // O aviso nasceu de um Voltar do aparelho: o navegador JÁ recuou para a
    // entrada de destino. "Descartar e Sair" não pode empurrar o destino de
    // novo (a pilha ganharia uma cópia e o Voltar seguinte reabriria o
    // formulário descartado) — consome a entrada de guarda com um Voltar.
    viaPopstate?: boolean;
  } | null>(null);
  const avisoDeSaidaAbertoRef = useRef(false);
  useLayoutEffect(() => {
    avisoDeSaidaAbertoRef.current = pendingNavigation !== null;
  }, [pendingNavigation]);

  // Quantas vezes "Descartar e Sair" foi confirmado por tela. As abas do painel
  // ficam montadas por baixo (AdminArea), então só desligar a guarda deixava o
  // formulário sujo de pé; a AdminArea usa isto como `key` e a tela volta ao
  // valor salvo.
  const [descarteDaTela, setDescarteDaTela] = useState<
    ReadonlyMap<View, number>
  >(() => new Map());

  const [publicacaoDeProdutoEmAndamento, setPublicacaoEmAndamento] =
    useState(false);
  const setPublicacaoDeProdutoEmAndamento = useCallback((pendente: boolean) => {
    setPublicacaoEmAndamento(pendente);
    // O aviso pede só para esperar, não deixa uma saída agendada.
    if (!pendente) {
      avisoDeSaidaAbertoRef.current = false;
      setPendingNavigation(null);
    }
  }, []);

  const painelAdminMontado =
    isAdmin && currentView.startsWith("admin") && currentView !== "admin-login";

  const bloquearSaidaDoFormulario =
    painelAdminMontado && (isAdminDirty || publicacaoDeProdutoEmAndamento);
  const bloquearSaidaDoFormularioRef = useRef(false);
  useEffect(() => {
    bloquearSaidaDoFormularioRef.current = bloquearSaidaDoFormulario;
  }, [bloquearSaidaDoFormulario]);

  // Ao sair do painel, perder acesso admin ou trocar de conta admin na mesma
  // aba, zera as guardas do painel para não prender `beforeunload`, o diálogo
  // de saída nem o `PWAUpdateManager` fora do painel. O rastreio por
  // `adminAnteriorRef` garante que um boot frio (`false -> true`) nunca apague
  // rascunhos restaurados no mount dos formulários filhos (cujo efeito roda
  // antes do efeito do pai). `backOverride` fica intacto porque o Checkout fora
  // do painel também o utiliza.
  const adminAnteriorRef = useRef<{
    ativo: boolean;
    userId: string | null;
  }>({ ativo: false, userId: null });
  useEffect(() => {
    const userIdAtual = user?.id ?? null;
    const anterior = adminAnteriorRef.current;
    adminAnteriorRef.current = {
      ativo: painelAdminMontado,
      userId: painelAdminMontado ? userIdAtual : null,
    };
    const saiuDoPainel = anterior.ativo && !painelAdminMontado;
    const trocouDeAdmin =
      anterior.ativo &&
      painelAdminMontado &&
      anterior.userId !== null &&
      anterior.userId !== userIdAtual;
    if (!saiuDoPainel && !trocouDeAdmin) return;

    setIsAdminDirty(false);
    setPublicacaoEmAndamento(false);
    setRascunhoDePedidoPendente(false);
    avisoDeSaidaAbertoRef.current = false;
    setPendingNavigation(null);
    bloquearSaidaDoFormularioRef.current = false;
  }, [painelAdminMontado, user?.id]);

  // A ficha pode ficar montada atrás de outra aba. Sua guarda interna do
  // Voltar é própria; só o aviso nativo é compartilhado com os formulários.
  const protegerSaidaDaPagina =
    bloquearSaidaDoFormulario ||
    (painelAdminMontado && rascunhoDePedidoPendente);
  useEffect(() => {
    if (!protegerSaidaDaPagina) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [protegerSaidaDaPagina]);

  useEffect(() => {
    const root = document.documentElement;
    if (currentView.startsWith("admin")) {
      root.classList.add("dark");
      delete root.dataset.themeMode;
    } else if (config?.themeMode) {
      if (config.themeMode === "dark") {
        root.classList.add("dark");
        delete root.dataset.themeMode;
      } else if (config.themeMode === "glass") {
        root.classList.add("dark");
        root.dataset.themeMode = "glass";
      } else {
        root.classList.remove("dark");
        delete root.dataset.themeMode;
      }
    }
  }, [currentView, config?.themeMode]);

  // CONTRATO DE COR (ver src/config/branding.ts e StoreContext): o meta
  // theme-color acompanha a cor primária EFETIVA — a do banco quando ela é
  // real, senão a semente do build (que applyBranding já deixou no meta na
  // janela pré-React). Efeito próprio, separado do themeMode acima, porque a
  // cor muda sem o tema mudar (ex.: lojista salva só a cor primária).
  //
  // A REGRA mora em corPrimariaEfetiva (StoreContext) — dono único. Aqui é
  // só reflexo. Foi exatamente aqui que o b531ca9 introduziu defeito
  // (revisão 20260825-1015): com o fetch da config FALHANDO, isLoaded vira
  // true no finally e o default de CÓDIGO (#000000) é truthy — a barra do
  // celular ficava PRETA com o app na cor da marca. corPrimariaEfetiva
  // devolve null para o default, e a semente do build sobrevive.
  // A cor efetiva sai para fora do efeito de propósito. Antes, o efeito lia
  // `config` inteiro e declarava só `config?.primaryColor` — o `exhaustive-deps`
  // acusava dependência faltando, e as duas saídas fáceis eram ruins: pôr
  // `config` na lista faz o efeito rodar a cada mudança de QUALQUER campo da
  // configuração, e suprimir a regra esconderia a divergência em vez de
  // resolvê-la. Assim a dependência passa a ser exatamente o valor que o efeito
  // usa, e o comportamento é o mesmo: reaplica quando a cor efetiva muda.
  const corDeTemaEfetiva = corPrimariaEfetiva(config) ?? branding.theme.primary;
  useEffect(() => {
    applyThemeColor(corDeTemaEfetiva);
  }, [corDeTemaEfetiva]);

  const currentViewRef = useRef<View>(currentView);
  const selectedProductIdRef = useRef<string | null>(selectedProductId);
  const userRef = useRef(user);
  const authLoadingRef = useRef(authLoading);
  const isAdminRef = useRef(isAdmin);
  // ACHADO 1 (revisão #121/#123) — `handleNavigate` só pode negar acesso a
  // rota admin quando `adminStatus` já foi CONFIRMADO pelo servidor; durante
  // "unknown" a checagem ainda está em voo, e negar aqui expulsa um admin de
  // verdade que só ainda não recebeu a resposta da RPC `is_admin`.
  const adminStatusRef = useRef(adminStatus);
  const isInitialMountRef = useRef(true);
  const isInitialAuthCheckedRef = useRef(false);

  // Este efeito faz mais que copiar para o ref (também zera
  // `isHeaderDocked`), então fica como `useEffect` — não é candidato à
  // troca para `useLayoutEffect` que os efeitos puramente-espelho abaixo
  // receberam (ver Peça 2 do plano).
  useEffect(() => {
    currentViewRef.current = currentView;
    setIsHeaderDocked(false);
  }, [currentView]);

  // Efeitos puramente-espelho (só copiam um valor para um ref, nada de
  // setState/DOM/timer): `useLayoutEffect` roda no commit, antes de
  // qualquer efeito passivo de qualquer filho — inclusive o `useEffect` de
  // `AuthView.tsx` que reage a `user` sair de `null` e chama `onSuccess`.
  // Sem isso, `userRef.current` podia estar defasado quando esse filho
  // disparava primeiro (efeito de filho roda antes de efeito de pai em
  // React), e `handleAuthSuccess` decidia com dado velho.
  useLayoutEffect(() => {
    selectedProductIdRef.current = selectedProductId;
  }, [selectedProductId]);

  useLayoutEffect(() => {
    userRef.current = user;
  }, [user]);

  useLayoutEffect(() => {
    authLoadingRef.current = authLoading;
  }, [authLoading]);

  useLayoutEffect(() => {
    isAdminRef.current = isAdmin;
  }, [isAdmin]);

  useLayoutEffect(() => {
    adminStatusRef.current = adminStatus;
  }, [adminStatus]);

  const restaurarDestinoGoogleRef = useRef(restaurarDestinoGoogle);
  useLayoutEffect(() => {
    restaurarDestinoGoogleRef.current = restaurarDestinoGoogle;
  }, [restaurarDestinoGoogle]);

  // Lido pelo Voltar do aparelho (syncWithUrl, "popstate"): uma retomada de
  // pagamento ainda ligada faz do checkout vazio uma tela com motivo de abrir.
  const checkoutRetomadaIdRef = useRef(checkoutRetomadaId);
  useLayoutEffect(() => {
    checkoutRetomadaIdRef.current = checkoutRetomadaId;
  }, [checkoutRetomadaId]);

  const [searchQuery, setSearchQuery] = useState("");
  const searchQueryRef = useRef(searchQuery);
  const naTelaDeBuscaRef = useRef(currentView === "search");
  // Categoria, ordem e faixa de preço da tela /search: ela é desmontada ao abrir
  // um produto, então os filtros moram aqui (como os da Home) e voltam com a
  // tela. Ref e não estado: a tela os lê só ao montar, ninguém precisa
  // redesenhar quando eles mudam. `null` = nada guardado (padrão da busca).
  const filtrosDaBuscaRef = useRef<FiltrosDaBusca | null>(null);
  // Quantos resultados a /search já tinha carregado ("rolar para ver mais"):
  // volta com a tela, para a rolagem guardada cair na lista já comprida.
  const quantidadeDaBuscaRef = useRef<QuantidadeDaBusca | null>(null);
  // Mantém a entrada atual de /search no history.state enquanto a cliente está
  // nela, para sobreviver a recargas (ex.: atualização em segundo plano).
  const sincronizarBuscaNoHistorico = useCallback(() => {
    if (!naTelaDeBuscaRef.current) return;
    if (!/^\/search\/?$/i.test(globalThis.location.pathname)) return;
    const stateAtual = lerEstadoDoHistoricoSeguro();
    const buscaAtual: EstadoDaBuscaNoHistorico = {
      termo: searchQueryRef.current,
      filtros: filtrosDaBuscaRef.current,
      quantidade: quantidadeDaBuscaRef.current,
    };
    if (mesmaBuscaNoHistorico(lerBuscaDoHistorico(stateAtual), buscaAtual)) {
      return;
    }
    const novoEstado = { ...(stateAtual ?? {}), busca: buscaAtual };
    if (!substituirEstadoDoHistoricoSeguro(novoEstado)) return;
    estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
      novoEstado,
      "search",
    );
  }, []);
  useLayoutEffect(() => {
    searchQueryRef.current = searchQuery;
    naTelaDeBuscaRef.current = currentView === "search";
    if (currentView === "search") {
      sincronizarBuscaNoHistorico();
      return;
    }
    // Atualiza a própria entrada da Home, inclusive quando a cliente apaga
    // o termo antes de usar Avançar (que não passa por handleNavigate).
    if (currentView !== "home") return;
    const { pathname } = globalThis.location;
    if (pathname !== "/" && !/^\/home\/?$/i.test(pathname)) return;
    const state = globalThis.history.state;
    if ((state?.termoDaBuscaNaHome ?? "") !== searchQuery) {
      const novoEstado = { ...state, termoDaBuscaNaHome: searchQuery };
      globalThis.history.replaceState(novoEstado, "");
      estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
        novoEstado,
        "home",
      );
    }
  }, [currentView, searchQuery, sincronizarBuscaNoHistorico]);
  const [pedidoTodasCategorias, setPedidoTodasCategorias] = useState(0);
  const guardarFiltrosDaBusca = useCallback(
    (filtros: FiltrosDaBusca) => {
      filtrosDaBuscaRef.current = filtros;
      sincronizarBuscaNoHistorico();
    },
    [sincronizarBuscaNoHistorico],
  );
  const guardarQuantidadeDaBusca = useCallback(
    (quantidade: QuantidadeDaBusca) => {
      quantidadeDaBuscaRef.current = quantidade;
      sincronizarBuscaNoHistorico();
    },
    [sincronizarBuscaNoHistorico],
  );
  const [scrollProgress, setScrollProgress] = useState(0);
  const [isHeaderDocked, setIsHeaderDocked] = useState(false);
  // O convite de avisos (z-[999]) cobre o lembrete do carrinho: os dois nunca
  // disputam o lugar, o lembrete só monta quando o convite não está à mostra.
  const [conviteVisivel, setConviteVisivel] = useState(false);
  const [isRouteLoading, setIsRouteLoading] = useState(false);
  // Latch (achado do laudo Claude no PR #427, 04/09/2026): sobe para true na
  // primeira vez que uma navegação pede a barra e nunca mais desce. Sem
  // isto, `{isRouteLoading && <Suspense>...}` desmontava o Suspense (e o
  // AnimatePresence de dentro) inteiro assim que isRouteLoading virava
  // false — o exit (largura 100% + fade 0,25s, em AppMotionFallbacks.tsx)
  // nunca tinha a chance de rodar porque o AnimatePresence já tinha ido
  // embora com o pai. Com o latch o Suspense continua montado depois do
  // primeiro uso e só o `active` (isRouteLoading de verdade) muda — o
  // AnimatePresence entra em cena para tocar o exit. Preserva o objetivo
  // original (não pedir o chunk no boot): antes da 1ª navegação
  // barraDeRotaJaPedida é false e isRouteLoading também, então nada é
  // montado.
  const [barraDeRotaJaPedida, setBarraDeRotaJaPedida] = useState(false);
  useEffect(() => {
    if (isRouteLoading) setBarraDeRotaJaPedida(true);
  }, [isRouteLoading]);
  const [backOverride, setBackOverride] = useState<(() => void) | null>(null);
  const [selectedCategory, setSelectedCategory] = useState(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(globalThis.location.search);
      return params.get("category") || "Todas";
    }
    return "Todas";
  });
  const selectedCategoryRef = useRef(selectedCategory);
  const jaSincronizouRef = useRef(false);
  // Lê a categoria atual mesmo antes de o React concluir o próximo render.
  const caminhoDaHomeRef = useRef(() => {
    const category = selectedCategoryRef.current;
    return category && category !== "Todas"
      ? `/?category=${encodeURIComponent(category)}`
      : "/";
  });
  const [sortBy, setSortBy] = useState<SortOption>("default");

  const handleCategoryChange = useCallback((category: string) => {
    selectedCategoryRef.current = category;
    setSelectedCategory(category);
    if (typeof window !== "undefined") {
      const url = new URL(globalThis.location.href);
      if (category && category !== "Todas") {
        url.searchParams.set("category", category);
      } else {
        url.searchParams.delete("category");
      }
      globalThis.history.replaceState(
        globalThis.history.state,
        "",
        url.pathname + url.search,
      );
    }
  }, []);
  const mainRef = useRef<HTMLElement>(null);
  // Troca de tela: o foco vai para o <main> (a tela antiga some e o foco
  // cairia no <body>), exceto se a pessoa está digitando, está na barra de
  // baixo, alterna entre Carrinho e Meus pedidos ou há diálogo aberto.
  // O nome da tela é falado pela região de aviso.
  // Produto -> outro produto pela faixa de relacionados também é troca de tela:
  // o ProductView remonta (a `key` é o id) e o card focado some com ele.
  const chaveDaTela =
    currentView === "product-detail"
      ? `product-detail:${selectedProductId ?? ""}`
      : currentView;
  const vistaAnteriorRef = useRef(chaveDaTela);
  useEffect(() => {
    const anterior = vistaAnteriorRef.current;
    if (anterior === chaveDaTela) return;
    const veioDoPainel = anterior.startsWith("admin");
    const trocouEntreAbasDoCarrinho =
      (anterior === "cart" && currentView === "orders") ||
      (anterior === "orders" && currentView === "cart");
    vistaAnteriorRef.current = chaveDaTela;
    if (currentView.startsWith("admin") && !veioDoPainel) return;
    // Abrir o app direto num endereço (/cart, /orders...) também "troca de
    // tela" na montagem, sem a pessoa ter tocado em nada: não puxar o foco,
    // senão o "Pular para o conteúdo" some do caminho do teclado.
    if (navigator.userActivation?.hasBeenActive === false) return;
    const ativo = document.activeElement;
    if (
      ativo instanceof HTMLElement &&
      (ativo.isContentEditable ||
        ativo.closest("input,textarea,select,nav,[role=dialog]") ||
        (trocouEntreAbasDoCarrinho && ativo.closest("[role=tablist]")))
    )
      return;
    if (document.querySelector("[role=dialog],[role=alertdialog]")) return;
    const destino = currentView.startsWith("admin")
      ? mainRef.current?.querySelector<HTMLElement>("#conteudo-do-painel")
      : mainRef.current;
    destino?.focus({ preventScroll: true });
  }, [chaveDaTela, currentView]);
  const scrollSentinelRef = useRef<HTMLDivElement>(null);
  const backOverrideRef = useRef<(() => void) | null>(null);
  const isTransitioningRef = useRef(false);
  const lastTransitionStartTimeRef = useRef(0);
  const latestTargetViewRef = useRef<{ view: View; id?: string } | null>(null);
  const preloadSeqRef = useRef(0);
  const estadoAtualDoHistoricoRef = useRef<Record<string, unknown> | null>(
    null,
  );
  const descarteConsumidoRef = useRef<typeof pendingNavigation>(null);
  const activeTransitionRef = useRef<any>(null);
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const loaderTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelarPreloadPendente = useCallback(
    (destinoAtual: { view: View; id?: string }) => {
      preloadSeqRef.current += 1;
      latestTargetViewRef.current = destinoAtual;
      if (loaderTimeoutRef.current) {
        clearTimeout(loaderTimeoutRef.current);
        loaderTimeoutRef.current = null;
      }
      if (safetyTimeoutRef.current) {
        clearTimeout(safetyTimeoutRef.current);
        safetyTimeoutRef.current = null;
      }
      isTransitioningRef.current = false;
      setIsRouteLoading(false);
    },
    [],
  );
  const navigationDirectionRef = useRef<"forward" | "back" | "none">("forward");
  const swipeBackActiveRef = useRef(false);
  const [navigationDirection, setNavigationDirection] = useState<
    "forward" | "back" | "none"
  >("forward");
  // Relógios do Voltar: o de 150 ms que devolve a direção para "forward" e o
  // de 350 ms que solta a trava de transição (sem View Transitions).
  // Ficam guardados para serem cancelados ao desmontar: sem isso, o relógio
  // dispara com o app já fechado (nos testes, depois do ambiente desmontado,
  // e derrubava a rodada com "window is not defined").
  const directionResetTimersRef = useRef(
    new Set<ReturnType<typeof setTimeout>>(),
  );
  useEffect(() => {
    const timers = directionResetTimersRef.current;
    return () => {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    };
  }, []);

  // useAppBadge is now consumed in AppBadgeSynchronizer to avoid root re-renders

  const { prefetchView, prefetchViewPromise } = usePrefetchOnHover();

  const saveCurrentScroll = useCallback(() => {
    const currView = currentViewRef.current;
    const selProdId = selectedProductIdRef.current;
    const viewKey =
      currView === "product-detail" && selProdId
        ? `product-detail-${selProdId}`
        : currView;

    if (currView.startsWith("admin")) {
      const activeScrollContainer = document.querySelector(
        ".active-scroll-container",
      );
      if (activeScrollContainer) {
        scrollPositionsRef.current[viewKey] = activeScrollContainer.scrollTop;
        return;
      }
    }

    if (mainRef.current) {
      scrollPositionsRef.current[viewKey] = mainRef.current.scrollTop;
    }
  }, []);

  const handleNavigate = useCallback(
    async (
      view: View,
      id?: string,
      bypassDirtyCheck = false,
      // Frente 10 (29/09/2026): retomada de pagamento — o 4º param define
      // (ou limpa) o pedido retomado; qualquer navegação SEM ele limpa, então
      // carrinho→checkout nunca herda a retomada anterior.
      // `trocarEntradaDeLogin` (só `handleAuthSuccess` passa): o destino
      // pós-login OCUPA o lugar da entrada /auth do histórico em vez de
      // empilhar outra por cima (ver o `pushState` mais abaixo).
      // `substituirEntrada` (só o ramo "sem de onde veio" do `handleBack`
      // passa): o destino OCUPA o lugar da entrada atual do histórico em vez
      // de empilhar por cima (ver o `replaceState` mais abaixo).
      opts?: {
        retomarPedidoId?: string;
        trocarEntradaDeLogin?: boolean;
        substituirEntrada?: boolean;
        abrirRecuperacao?: boolean;
        category?: string;
      },
    ) => {
      // Pedido NO AR (caça 8, 03/11/2026): sair do checkout agora desmontaria a
      // tela com a RPC ainda correndo; a resposta de sucesso chegaria sem tela
      // para limpar carrinho e chave, e a compra seguinte (cupom de uso único
      // já gasto) nasceria como OUTRO pedido, sem desconto. Segura aqui, ANTES
      // de qualquer estado ser mexido (retomada, recarga): barra de baixo,
      // cabeçalho e qualquer outro caminho passam por este portão. O destino
      // que é o próprio checkout segue (é só scroll). O teto de 30 s do envio
      // solta a bandeira; o checkout a solta também ao desmontar.
      if (
        currentViewRef.current === "checkout" &&
        view !== "checkout" &&
        haEnvioDoCheckoutEmCurso()
      ) {
        toast.info(AVISO_ENVIO_DO_CHECKOUT_EM_CURSO);
        return;
      }
      const categoriaDestino = view === "home" ? opts?.category : undefined;
      const mesmaCategoriaNaHome =
        categoriaDestino === undefined ||
        selectedCategoryRef.current === categoriaDestino;
      setCheckoutRetomadaId(opts?.retomarPedidoId ?? null);
      setRetomadaDaRecarga(false);
      navegouAntesDaRecargaRef.current = true;
      // O cliente navegou: a carga deixou de ser "o F5 no checkout" e não há
      // mais decisão a esperar — nem a sessão atrasada pode segurar o
      // checkout novo que ele acabou de abrir. (Carga fora do checkout não
      // passa por aqui de propósito: ali a decisão apaga o registro velho.)
      if (cargaNoCheckout) setCheckoutDaRecargaLiberado(true);
      // App-743: tocar a própria aba/view JÁ ativa é sempre só scroll-to-top
      // (ramo espelhado abaixo, em 834-842) — não há "para onde ir", então
      // isso precisa vencer o gate de formulário sujo, nunca abrir o
      // diálogo "Alterações Não Salvas". Antes esse gate rodava primeiro
      // (usando `isAdminDirtyRef` puro) e tocar a aba ativa com dirty=true
      // abria o diálogo; "Descartar e Sair" reentrava aqui com a MESMA view
      // e caía neste mesmo caso de "mesmo destino" — só rolava pro topo,
      // nunca desmontava o formulário, mas já tinha desligado a guarda.
      if (
        currentViewRef.current === view &&
        selectedProductIdRef.current === (id || null) &&
        mesmaCategoriaNaHome
      ) {
        cancelarPreloadPendente({ view, id });
        const scrollContainer =
          view.startsWith("admin") || ABAS_PRINCIPAIS_CLIENTE.includes(view)
            ? (document.querySelector(".active-scroll-container") ??
              mainRef.current)
            : mainRef.current;
        if (scrollContainer) {
          scrollContainer.scrollTo({ top: 0, behavior: "smooth" });
        }
        return;
      }

      if (bloquearSaidaDoFormularioRef.current && !bypassDirtyCheck) {
        avisoDeSaidaAbertoRef.current = true;
        setPendingNavigation({ view, id, category: categoriaDestino });
        return;
      }

      // Recarga: sair do checkout (toque do cliente — "Ver meus pedidos",
      // "Voltar", a aba) larga o pedido em pagamento, e entrar num checkout
      // NOVO (sem retomada) não pode herdar um registro que sobrou — senão o
      // F5 do checkout novo cairia no pedido velho. Em manutenção o checkout
      // não está no ar, então navegar ali não apaga o pedido pendente.
      if (
        !modoManutencao() &&
        (view === "checkout"
          ? !opts?.retomarPedidoId
          : currentViewRef.current === "checkout")
      ) {
        esquecerTodosOsPedidosPendentesDoCheckout();
      }

      if (
        !modoManutencao() &&
        (view === "checkout" || currentViewRef.current === "checkout")
      ) {
        esquecerReciboDeVisitanteDoCheckout();
      }

      // Cancel pending timers from any previous transition
      if (loaderTimeoutRef.current) {
        clearTimeout(loaderTimeoutRef.current);
        loaderTimeoutRef.current = null;
      }
      if (safetyTimeoutRef.current) {
        clearTimeout(safetyTimeoutRef.current);
        safetyTimeoutRef.current = null;
      }

      saveCurrentScroll();
      const currView = currentViewRef.current;
      const isAuthL = authLoadingRef.current;
      const usr = userRef.current;
      const isAdm = isAdminRef.current;
      const adminSt = adminStatusRef.current;

      const isMainTabNav = [
        "home",
        "favorites",
        "cart",
        "profile",
        "admin-dashboard",
        "admin",
        "admin-products",
        "admin-orders",
        "admin-customers",
        "admin-settings",
      ].includes(view);

      if (
        isTransitioningRef.current &&
        (currView !== view || selectedProductIdRef.current !== (id || null)) &&
        !isMainTabNav
      ) {
        if (Date.now() - lastTransitionStartTimeRef.current > 400) {
          console.warn(
            "[App] Forcing transition unlock due to long-running transition",
          );
          isTransitioningRef.current = false;
          setIsRouteLoading(false);
        } else if (
          !["auth", "login", "home", "profile", "admin"].includes(view)
        ) {
          console.warn(
            `[App] Navigation to ${view} throttled to prevent animation race conditions`,
          );
          return;
        }
      }

      let targetView = view;
      // Esta lista de views redirecionáveis existe em MAIS DOIS lugares,
      // sem nada amarrando os três: `src/lib/destinoPosLogin.ts`
      // (VIEWS_REDIRECIONAVEIS) e mais abaixo neste mesmo arquivo, na
      // sincronização de rota via `popstate`. Adicionar uma quinta view
      // aqui e esquecer as outras duas falha em silêncio.
      if (
        (view === "user-profile" ||
          view === "profile" ||
          view === "account-settings" ||
          view === "address-form") &&
        !isAuthL &&
        !usr
      ) {
        targetView = "auth";
      }

      // Painel pedido SEM sessão: vai para a tela de entrada (o `requested`
      // gravado no pushState abaixo faz `handleAuthSuccess` devolvê-la ao
      // painel) em vez de cair em silêncio na vitrine. É `else if` de
      // propósito: a guarda de admin logo abaixo usa `view` e mandaria
      // para a home também quem acabou de ser mandada ao login.
      if (
        painelSemContaPedeEntrada(view, { authLoading: isAuthL, user: usr })
      ) {
        targetView = "auth";
      } else if (
        view.startsWith("admin") &&
        view !== "admin-login" &&
        !isAuthL &&
        adminSt !== "unknown" &&
        !isAdm
      ) {
        console.warn(
          "[App] Unauthorized admin navigation blocked in handleNavigate.",
        );
        targetView = "home";
      }

      const isDifferentView = currView !== targetView;
      const isDifferentProduct = selectedProductIdRef.current !== (id || null);
      const isReallyDifferent = isDifferentView || isDifferentProduct;

      // Handle click on same active tab/view (Scroll to Top)
      if (!isReallyDifferent) {
        if (
          targetView === "home" &&
          categoriaDestino !== undefined &&
          selectedCategoryRef.current !== categoriaDestino
        ) {
          cancelarPreloadPendente({ view: targetView, id });
          handleCategoryChange(categoriaDestino);
          if (categoriaDestino !== "Todas") {
            rolarAoCatalogo();
          }
          return;
        }
        cancelarPreloadPendente({ view: targetView, id });
        const scrollContainer =
          targetView.startsWith("admin") ||
          ABAS_PRINCIPAIS_CLIENTE.includes(targetView)
            ? (document.querySelector(".active-scroll-container") ??
              mainRef.current)
            : mainRef.current;
        if (scrollContainer) {
          scrollContainer.scrollTo({ top: 0, behavior: "smooth" });
        }
        return;
      }

      // Devoluções é lista + ficha na MESMA tela: trocar só a ficha (`?id=`)
      // não é navegação de página. Sem View Transition — o callback dela roda
      // depois de a tela já ter registrado o Voltar da ficha nova e o
      // `setBackOverride(null)` do caminho abaixo o apagaria — e sem zerar o
      // override. Só esta tela: nas demais que trocam apenas o id (produto →
      // produto, com a foto do card indo para a foto principal) o caminho
      // abaixo continua valendo.
      if (!isDifferentView && targetView === "admin-devolucoes") {
        cancelarPreloadPendente({ view: targetView, id });
        selectedProductIdRef.current = id || null;
        setSelectedProductId(id || null);
        const path = id ? `/${targetView}?id=${id}` : `/${targetView}`;
        const currentPathAndSearch =
          globalThis.location.pathname + globalThis.location.search;
        if (currentPathAndSearch !== path) {
          const estadoAtual = globalThis.history.state;
          const naMesmaRota = globalThis.location.pathname === `/${targetView}`;
          if (!id && naMesmaRota) {
            if (estadoAtual?.from === targetView) {
              // Ficha aberta a partir da lista: devolve a entrada `?id=` em
              // vez de empilhar `/admin-devolucoes` por cima (senão o Voltar
              // seguinte reabria a ficha que acabou de ser fechada).
              backOverrideRef.current = null;
              setBackOverride(null);
              if (bypassDirtyCheck) {
                setIsAdminDirty(false);
                bloquearSaidaDoFormularioRef.current = false;
              }
              globalThis.history.back();
            } else {
              // Ficha aberta por link direto ou outra tela: substitui `?id=`
              // pela lista preservando o `from` original.
              const nextState = { view: targetView, from: estadoAtual?.from };
              globalThis.history.replaceState(nextState, "", path);
              estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
                nextState,
                targetView,
                null,
              );
            }
          } else if (id && naMesmaRota && estadoAtual?.id) {
            // Trocar de ficha já aberta substitui `?id=` preservando o `from`.
            const nextState = {
              view: targetView,
              id,
              from: estadoAtual?.from ?? currView,
            };
            globalThis.history.replaceState(nextState, "", path);
            estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
              nextState,
              targetView,
              id,
            );
          } else {
            const nextState = { view: targetView, id, from: currView };
            globalThis.history.pushState(nextState, "", path);
            estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
              nextState,
              targetView,
              id,
            );
          }
        }
        return;
      }

      // Entrada NOVA de produto começa no topo: a posição guardada na visita
      // anterior seria restaurada (layout effect + animação). Depois do
      // `saveCurrentScroll` (produto→outro produto não perde o atual) e dos
      // retornos acima; o Voltar/Avançar (popstate) não passa por aqui.
      esquecerRolagemDoProdutoAberto(
        scrollPositionsRef.current,
        targetView,
        id,
      );
      // O mesmo vale para o "Finalizar compra": reaberto pelo botão, caía no
      // rodapé e os avisos do que falta preencher ficavam escondidos acima. A
      // volta do login não é uma abertura nova: segue de onde a cliente saiu.
      if (targetView === "checkout" && !opts?.trocarEntradaDeLogin) {
        Reflect.deleteProperty(scrollPositionsRef.current, "checkout");
      }

      const fromView = currView;
      const dir = getNavigationDirection(currView, targetView);
      navigationDirectionRef.current = dir;
      setNavigationDirection(dir);

      const isCartOrdersTransition =
        (currView === "cart" && targetView === "orders") ||
        (currView === "orders" && targetView === "cart");

      // Check if we are navigating between main admin tabs (which are already mounted)
      const isFromAdminTab = ADMIN_TABS_SET.has(currView);
      const isToAdminTab = ADMIN_TABS_SET.has(targetView);
      const isTabToTabAdmin = isFromAdminTab && isToAdminTab;

      if (isCartOrdersTransition) {
        cancelarPreloadPendente({ view: targetView, id });
        setSelectedProductId(id || null);
        setCurrentView(targetView);
        setBackOverride(null);

        // Sync URL without full reload
        const path = targetView === "home" ? "/" : `/${targetView}`;
        const currentPathAndSearch =
          globalThis.location.pathname + globalThis.location.search;
        if (currentPathAndSearch !== path) {
          const nextState = { view: targetView, id, from: fromView };
          globalThis.history.pushState(nextState, "", path);
          estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
            nextState,
            targetView,
            id,
          );
        }
        return;
      }

      const performTransition = () => {
        // If a transition is already in progress, skip it to allow snappy interruptible navigation
        if (
          activeTransitionRef.current &&
          typeof activeTransitionRef.current.skip === "function"
        ) {
          try {
            activeTransitionRef.current.skip();
          } catch (e) {
            console.warn("[App] Failed to skip active transition:", e);
          }
        }

        // Guarda na entrada que vai ficar para trás, sem mudar sua URL nem
        // o caminho de quem abre uma busca nova pelo app.
        if (
          fromView === "search" &&
          /^\/search\/?$/i.test(globalThis.location.pathname) &&
          !opts?.substituirEntrada
        ) {
          substituirEstadoDoHistoricoSeguro({
            ...(lerEstadoDoHistoricoSeguro() ?? {}),
            busca: {
              termo: searchQueryRef.current,
              filtros: filtrosDaBuscaRef.current,
              quantidade: quantidadeDaBuscaRef.current,
            },
          });
        }

        if (isTabToTabAdmin) {
          // Direct instant update for admin tab switches - avoids capturing screenshots of charts/KPIs
          setSelectedProductId(id || null);
          setCurrentView(targetView);
          setBackOverride(null);
          isTransitioningRef.current = false;
          setIsRouteLoading(false);
        } else {
          const oldView = currentViewRef.current;
          const oldScroll =
            scrollPositionsRef.current[
              oldView === "product-detail" && selectedProductIdRef.current
                ? `product-detail-${selectedProductIdRef.current}`
                : oldView
            ] || 0;

          const newView = targetView;
          const newScroll =
            scrollPositionsRef.current[
              newView === "product-detail" && id
                ? `product-detail-${id}`
                : newView
            ] || 0;

          setTransitionScroll({ oldScroll, newScroll });

          // Expand main container scroll area during transition to prevent scroll clamping
          setTransitionSpacerHeight(
            Math.max(oldScroll, newScroll) + window.innerHeight,
          );

          const transition = startTransition(() => {
            setSelectedProductId(id || null);
            setCurrentView(targetView);
            setBackOverride(null); // Reset override on navigation
          }, dir);

          activeTransitionRef.current = transition;

          const onTransitionEnd = () => {
            // Ambiente já desmontado (aba fechando, teste encerrado): sem janela não
            // há tela para atualizar, e o setState levantaria erro não tratado.
            if (typeof window === "undefined") return;
            if (activeTransitionRef.current === transition) {
              activeTransitionRef.current = null;
            }
            isTransitioningRef.current = false;
            setTransitionSpacerHeight(0);
          };

          if (transition && typeof transition.finished?.then === "function") {
            transition.finished.then(onTransitionEnd).catch(onTransitionEnd);
          } else {
            // Align fallback timeout with transition animation length (340ms + padding)
            setTimeout(onTransitionEnd, 350);
          }
        }

        if (targetView === "home" && categoriaDestino !== undefined) {
          selectedCategoryRef.current = categoriaDestino;
          setSelectedCategory(categoriaDestino);
          if (categoriaDestino !== "Todas") {
            rolarAoCatalogo();
          }
        }

        // Sync URL without full reload
        let path =
          targetView === "home" ? caminhoDaHomeRef.current() : `/${targetView}`;
        if (VIEWS_COM_ID_NA_URL.has(targetView) && id) {
          path = `/${targetView}?id=${id}`;
        }
        if (targetView === "auth" && opts?.abrirRecuperacao) {
          path = "/auth?modo=recuperar&origem=painel";
        }
        const currentPathAndSearch =
          globalThis.location.pathname + globalThis.location.search;
        if (currentPathAndSearch !== path) {
          // Quando handleNavigate redireciona para o login por falta de
          // conta (view !== targetView), guarda a view que a pessoa pediu
          // de verdade — é o que permite handleAuthSuccess mandá-la para lá
          // depois de entrar, em vez de sempre cair no perfil.
          const state: Record<string, unknown> = {
            view: targetView,
            id,
            from: fromView,
          };
          if (targetView === "auth" && targetView !== view) {
            state.requested = view;
          }
          // Só o login precisa saber se a tela de onde a pessoa saiu tem uma
          // entrada ANTES dela (ver a troca da entrada de login, abaixo).
          if (targetView === "auth" || targetView === "login") {
            state.haEntradaAntes = Boolean(globalThis.history.state?.from);
          }
          // Depois do login a entrada /auth não pode ficar no histórico: o
          // Voltar cairia nela, a guarda de "logada não fica em /auth" a
          // trocaria pelo Perfil e a cliente sairia do meio da compra no
          // lugar errado. O destino a substitui e herda o `from` dela (de
          // onde a pessoa veio; sem `from`, a seta cai no ramo absoluto).
          // Se o destino é a MESMA tela que estava atrás do login, sobra uma
          // cópia dela logo antes: `loginTrocado` avisa o `handleBack` para
          // pular as duas. Só quando essa cópia tem uma entrada antes dela;
          // tela de ENTRADA aberta por link direto não tem, e `go(-2)` cairia
          // fora do histórico (seta morta, ou saída da loja): ali o destino
          // fica sem `from` e a seta cai no ramo absoluto.
          const entradaDoLogin = globalThis.history.state;
          const substituindoEntradaDeLogin =
            opts?.trocarEntradaDeLogin &&
            (((fromView === "auth" ||
              fromView === "login" ||
              /^\/(?:auth|login)\/?$/i.test(globalThis.location.pathname)) &&
              targetView !== "auth" &&
              targetView !== "login" &&
              (entradaDoLogin?.view === "auth" ||
                entradaDoLogin?.view === "login")) ||
              (fromView === "admin-login" &&
                targetView !== "admin-login" &&
                (entradaDoLogin?.view === "admin-login" ||
                  /^\/admin-login\/?$/i.test(globalThis.location.pathname))));
          if (substituindoEntradaDeLogin) {
            if (entradaDoLogin?.retornoGoogle === true) {
              // Retorno do Google: a entrada atrás de /auth é fora da loja
              // (accounts.google.com). Garante uma base da loja antes do
              // destino (ou o Home Trap se o destino já for a vitrine) para
              // que o Voltar do celular fique dentro da loja.
              if (targetView === "home") {
                state.from = undefined;
                state.trap = true;
                globalThis.history.replaceState(
                  { view: "home", trap: true, isBase: true },
                  "",
                  path,
                );
                globalThis.history.pushState(state, "", path);
              } else {
                state.from = "home";
                globalThis.history.replaceState(
                  { view: "home" },
                  "",
                  caminhoDaHomeRef.current(),
                );
                globalThis.history.pushState(state, "", path);
              }
            } else {
              state.from = entradaDoLogin?.from;
              if (entradaDoLogin?.from === targetView) {
                if (entradaDoLogin?.haEntradaAntes) state.loginTrocado = true;
                else {
                  state.from = undefined;
                  state.loginTrocadoSemOrigem = true;
                }
              }
              globalThis.history.replaceState(state, "", path);
            }
          } else if (
            fromView === "profile" &&
            targetView === "auth" &&
            !isAuthL &&
            !usr &&
            /^\/profile\/?$/i.test(globalThis.location.pathname)
          ) {
            // Saindo do Perfil sem sessão (ex.: Encerrar sessão): a entrada
            // `/profile` não pode ficar atrás de `/auth`, senão o Voltar do
            // navegador recua para `/profile`, a guarda reescreve para `/auth`
            // e o gesto fica engolido sem efeito.
            state.from = undefined;
            globalThis.history.replaceState(state, "", path);
          } else if (
            fromView === "cart" &&
            targetView === "address-form" &&
            globalThis.location.pathname === "/cart" &&
            globalThis.history.state?.folhaDePolitica === true
          ) {
            // A folha fechou por navegação sem pedir back(): o formulário
            // toma a entrada dela, para o Voltar não deixar um cart duplicado.
            // Vale pelo endereço, não por `state.view`: o carrinho aberto direto
            // (atalho do ícone, aviso de carrinho esquecido) entra sem `view`.
            globalThis.history.replaceState(state, "", path);
          } else if (
            fromView === "about-store" &&
            targetView === "orders" &&
            globalThis.history.state?.folhaDePolitica === true
          ) {
            // Mesmo caso: a folha de desistência sai para "Meus pedidos".
            globalThis.history.replaceState(state, "", path);
          } else if (
            fromView === "checkout" &&
            targetView !== "checkout" &&
            globalThis.history.state?.modal === "checkout-enviando"
          ) {
            // A guarda do envio ficou no topo após concluir o pedido: o destino
            // ocupa o lugar dela para não deixar entradas extras de /checkout.
            globalThis.history.replaceState(state, "", path);
          } else if (opts?.substituirEntrada) {
            // A seta Voltar sem tela de origem (link direto, aviso do
            // celular): empilhar a Início deixava a entrada do link logo
            // atrás, e o Voltar do aparelho, estando na vitrine, trazia a
            // página de volta em vez de sair. A Início toma o lugar dela e,
            // como não há tela antes, não diz que veio de alguma.
            state.from = undefined;
            globalThis.history.replaceState(state, "", path);
          } else {
            globalThis.history.pushState(state, "", path);
          }
          estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
            state,
            targetView,
            id,
          );
        } else {
          estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
            globalThis.history.state,
            targetView,
            id,
          );
        }
      };

      const seqDoPreload = ++preloadSeqRef.current;
      latestTargetViewRef.current = { view: targetView, id };

      if (isDifferentView) {
        if (isTabToTabAdmin) {
          // Direct transition to avoid isRouteLoading flickers and chunk waiting
          performTransition();
        } else {
          isTransitioningRef.current = true;
          lastTransitionStartTimeRef.current = Date.now();

          // Defer showing the loading bar to prevent micro-flickers on instant cache hits
          loaderTimeoutRef.current = setTimeout(() => {
            setIsRouteLoading(true);
            loaderTimeoutRef.current = null;
          }, 120);

          safetyTimeoutRef.current = setTimeout(() => {
            if (isTransitioningRef.current) {
              console.warn(
                "[App] View prefetch/transition safety timeout reached. Unlocking navigation.",
              );
              isTransitioningRef.current = false;
              setIsRouteLoading(false);
            }
            safetyTimeoutRef.current = null;
          }, 800);

          const prefetchPromise = prefetchViewPromise(targetView);
          const preloadPromise = (async () => {
            const comp =
              VIEW_COMPONENTS[targetView as keyof typeof VIEW_COMPONENTS];
            if (comp && "preload" in comp) {
              await (comp as any).preload();
            }
          })();

          Promise.all([prefetchPromise, preloadPromise])
            .then(() => {
              if (preloadSeqRef.current !== seqDoPreload) return;
              if (safetyTimeoutRef.current) {
                clearTimeout(safetyTimeoutRef.current);
                safetyTimeoutRef.current = null;
              }
              if (loaderTimeoutRef.current) {
                clearTimeout(loaderTimeoutRef.current);
                loaderTimeoutRef.current = null;
              }
              if (
                latestTargetViewRef.current?.view === targetView &&
                latestTargetViewRef.current?.id === id
              ) {
                performTransition();
              } else {
                console.log(
                  `[App] Throttling outdated transition to: ${targetView} in favor of: ${latestTargetViewRef.current?.view}`,
                );
              }
            })
            .catch((err) => {
              if (preloadSeqRef.current !== seqDoPreload) return;
              if (safetyTimeoutRef.current) {
                clearTimeout(safetyTimeoutRef.current);
                safetyTimeoutRef.current = null;
              }
              if (loaderTimeoutRef.current) {
                clearTimeout(loaderTimeoutRef.current);
                loaderTimeoutRef.current = null;
              }
              console.error("[App] Failed to prefetch route chunk:", err);
              if (
                latestTargetViewRef.current?.view === targetView &&
                latestTargetViewRef.current?.id === id
              ) {
                performTransition();
              }
            })
            .finally(() => {
              if (preloadSeqRef.current === seqDoPreload) {
                setIsRouteLoading(false);
              }
            });
        }
      } else {
        performTransition();
      }
    },
    [
      startTransition,
      isTransitionSupported,
      prefetchViewPromise,
      saveCurrentScroll,
      cargaNoCheckout,
      cancelarPreloadPendente,
      handleCategoryChange,
    ],
  );

  // Busca do topo (digitar, Enter, "Ver todos os resultados", sugestão). A
  // barra aparece em quase toda tela, mas só a Home (e a /search, que é dona
  // do próprio filtro) mostra a lista filtrada: buscar de outra tela leva a
  // cliente à Home já com o termo. Isso acontece UMA vez — no primeiro termo
  // a cliente já está na Home, e os seguintes só atualizam o termo, sem
  // empurrar uma entrada de histórico por letra. Termo vazio só limpa.
  const handleSearch = useCallback(
    (query: string, todasAsCategorias = false) => {
      const telaAtual = currentViewRef.current;
      if (todasAsCategorias) {
        if (telaAtual === "search") {
          setPedidoTodasCategorias((n) => n + 1);
        } else {
          handleCategoryChange("Todas");
        }
      }
      setSearchQuery(query);
      if (
        nomeTemConteudoVisivel(query) &&
        telaAtual !== "home" &&
        telaAtual !== "search"
      ) {
        void handleNavigate("home");
      }
    },
    [handleCategoryChange, handleNavigate],
  );

  // O chip é uma categoria exata, não um termo. A referência da Home é
  // atualizada antes da navegação para que o endereço já leve o filtro.
  const handleSearchCategorySelect = useCallback(
    (category: string) => {
      handleCategoryChange(category);
      setSearchQuery("");
      if (currentViewRef.current !== "home") {
        void handleNavigate("home");
      }
    },
    [handleCategoryChange, handleNavigate],
  );

  useCacheWarmer();
  const { isSlow } = useNetworkAdaptive();
  const getFramerMotionDuration = useCallback(() => {
    return isSlow() ? 0.22 : 0.34;
  }, [isSlow]);
  usePredictiveNavigation(currentView);
  const prefetchComportamental = useCallback(
    (view: string) => {
      if (podeAquecerView(view, isAdmin)) {
        prefetchView(view);
      }
    },
    [isAdmin, prefetchView],
  );
  useBehavioralPrefetch(currentView, prefetchComportamental);
  useWebVitals();

  // Prefetch por hover/touch das views admin é feito dentro do AdminLayout
  // (handleHoverTab). T51-02: sem aquecimento em massa no boot — o prefetch
  // acontece sob demanda via usePredictiveNavigation, useBehavioralPrefetch
  // e hover/touch (prefetchView), preservando scripts/precacheNucleo.ts.

  const favoriteIds = React.useMemo(
    () => favorites.map((p) => p.id),
    [favorites],
  );

  // Sync ref with state to avoid listener closure issues.
  // `useLayoutEffect` pela mesma razão dos efeitos-espelho acima (Peça 2):
  // roda no commit, antes de qualquer efeito passivo de filho que possa
  // ler `backOverrideRef.current` num evento disparado logo em seguida.
  useLayoutEffect(() => {
    backOverrideRef.current = backOverride;
  }, [backOverride]);

  // Keyboard Shortcuts for Admin Navigation
  useEffect(() => {
    if (!isAdmin) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Segurar a combinação não deve repetir a navegação.
      if (e.repeat) return;
      if (e.ctrlKey && e.altKey) {
        let targetView: TelaDoPainel | null = null;
        switch (e.key.toLowerCase()) {
          case "d":
            targetView = "admin-dashboard";
            break;
          case "o":
            targetView = "admin-orders";
            break;
          case "p":
            targetView = "admin-products";
            break;
          case "c":
            targetView = "admin-customers";
            break;
          case "s":
            targetView = "admin-settings";
            break;
          default:
            break;
        }

        if (targetView) {
          e.preventDefault();
          handleNavigate(targetView);
          // A própria tela anuncia a abertura; o pedido pode ser barrado
          // pelo diálogo de alterações não salvas.
        }
      }
    };

    globalThis.addEventListener("keydown", handleKeyDown);
    return () => globalThis.removeEventListener("keydown", handleKeyDown);
  }, [isAdmin, handleNavigate]);

  // Toque num aviso de pedido com o painel já aberto: o Service Worker foca
  // a janela e pede por aqui que o pedido seja aberto (recarregar a janela
  // apagava a anotação digitada e não salva). Só com o painel liberado: sem
  // confirmação do app o Service Worker segue o caminho de antes (navegar).
  // Com trabalho em andamento na ficha, o aviso tirado da bandeja reaparece
  // na tela (o que o push dizia, de qual pedido), com "Abrir pedido #X" sob
  // a mesma guarda.
  useEffect(() => {
    if (!isAdmin) return;
    return instalarReceptorDoPedidoDoAviso({
      abrirPedido: (pedidoId) => {
        void handleNavigate("admin-orders", pedidoId);
      },
      avisarSemTrocarDeTela: mostrarAvisoDoPedidoNaTela,
    });
  }, [isAdmin, handleNavigate]);

  // Atalho do ícone (Carrinho, Favoritos) com o app já aberto: o manifesto usa
  // `focus-existing`, que só traz a janela para a frente e entrega o destino
  // pela fila `launchQueue`. Consumimos aqui, pelo roteador (sem recarregar:
  // recarregar apagaria o que a lojista digitou e não salvou).
  useEffect(() => {
    return instalarConsumidorDoAtalhoDoIcone({
      navegar: (view, id, opcoes) => {
        void handleNavigate(view, id, false, opcoes);
      },
    });
  }, [handleNavigate]);

  const handleProductClick = useCallback(
    (productId: string) => {
      handleNavigate("product-detail", productId);
      haptic.light();
    },
    [handleNavigate],
  );

  const handleScroll = useCallback(() => {
    if (!mainRef.current || isTransitioningRef.current) return;
    const currView = currentViewRef.current;
    const selProdId = selectedProductIdRef.current;
    const viewKey =
      currView === "product-detail" && selProdId
        ? `product-detail-${selProdId}`
        : currView;
    scrollPositionsRef.current[viewKey] = mainRef.current.scrollTop;
  }, []);

  useLayoutEffect(() => {
    const mainEl = mainRef.current;
    if (!mainEl) return;

    // Skip scroll restoration if we are on an admin view, as AdminLayout handles it internally
    if (currentView.startsWith("admin")) return;

    const viewKey =
      currentView === "product-detail" && selectedProductId
        ? `product-detail-${selectedProductId}`
        : currentView;

    const savedScroll = scrollPositionsRef.current[viewKey] || 0;

    const restoreScroll = () => {
      if (mainRef.current) {
        mainRef.current.scrollTop = savedScroll;
      }
    };

    restoreScroll();

    let rafId2: number;

    const rafId1 = requestAnimationFrame(() => {
      restoreScroll();
      rafId2 = requestAnimationFrame(() => {
        restoreScroll();
      });
    });

    return () => {
      cancelAnimationFrame(rafId1);
      if (rafId2) {
        cancelAnimationFrame(rafId2);
      }
    };
  }, [currentView, selectedProductId]);

  const handleBack = useCallback(() => {
    haptic.light();
    navigationDirectionRef.current = swipeBackActiveRef.current
      ? "none"
      : "back";

    // Achado do relato do Gabriel (12/09/2026): com um override registrado
    // (painel de resumo do checkout, modal de endereço — `onSetBackOverride`
    // empurra uma entrada PRÓPRIA no histórico ao abrir, com `{modal: "..."}`
    // — CheckoutView.tsx:~1009 e ~1025, os DOIS únicos lugares do repo que
    // gravam esse campo, `git grep -n "modal:" src`), a seta chamava
    // `handleNavigate("home")` DIRETO — o `state.from` daquela entrada
    // pushed é sempre `undefined` (só `handleNavigate` grava `from`), então
    // o `else` abaixo disparava e saía do checkout inteiro no primeiro
    // toque, sem o override ser sequer consultado (só o handler de
    // `popstate`, mais abaixo, olha `backOverrideRef`).
    //
    // A correção reusa o MESMO mecanismo que o Escape e o "ver menos" do
    // painel já usam para fechar (CheckoutView.tsx): disparar um
    // `history.back()` de verdade. Isso consome a entrada que o override
    // empurrou e deixa o handler de `popstate` (que já chama
    // `backOverrideRef.current()`) fechar o painel — sem chamar o override
    // direto aqui, que deixaria a entrada pushed órfã (um próximo "voltar"
    // sem efeito visível) e sem risco de laço: esta função não invoca o
    // override, só pede ao navegador para voltar uma posição, uma vez.
    //
    // 🔴 ACHADO DA REVISÃO (Opus): nem todo override empurra uma entrada.
    // O de sucesso/aguardando pagamento (CheckoutView.tsx:~1044-1049, ativo
    // em `showSuccess || aguardandoPagamento`) só faz `onNavigate("home")` —
    // não empilha nada, porque o pedido/pagamento nasceu como consequência
    // de um clique que JÁ estava numa entrada normal. `/checkout` é tela de
    // ENTRADA (`src/config/rotas.ts`): quem abre o link direto (WhatsApp,
    // aba nova), finaliza o pedido e cai na tela do PIX com o QR e o prazo
    // de 30 min correndo tem, no topo do histórico, a MESMA entrada de
    // sempre — sem `modal`, às vezes sem entrada nenhuma antes dela. Chamar
    // `history.back()` incondicionalmente ali é exatamente o que esse
    // override nasceu para impedir: ou a seta morre (sem entrada anterior),
    // ou sai da loja inteira (aba tinha outro site antes) — e o pedido
    // reservado fica para trás. A guarda abaixo só toma o caminho de
    // `history.back()` quando o TOPO do histórico foi de fato empurrado por
    // um override (`state.modal` presente); qualquer outro override (como o
    // de sucesso/pagamento) cai no caminho de sempre, mais abaixo.
    if (globalThis.history.state?.folhaDePolitica === true) {
      swipeBackActiveRef.current = false;
      globalThis.history.back();
      return;
    }

    if (backOverrideRef.current && globalThis.history.state?.modal) {
      globalThis.history.back();
      globalThis.scrollTo(0, 0);
      return;
    }

    const state = globalThis.history.state;
    if (state?.from) {
      // Entrada que trocou o login e repete a tela de trás: voltar um passo
      // cairia na cópia, sem efeito visível — pula as duas.
      if (state.loginTrocado) globalThis.history.go(-2);
      else globalThis.history.back();
    } else {
      // Sem `from` não há tela de app logo antes desta (link direto, aviso do
      // celular): o destino TROCA a entrada em vez de empilhar por cima.
      if (currentViewRef.current === "order-details") {
        handleNavigate("orders", undefined, false, { substituirEntrada: true });
      } else if (currentViewRef.current === "product-detail") {
        handleNavigate("home", undefined, false, { substituirEntrada: true });
      } else {
        handleNavigate("home", undefined, false, { substituirEntrada: true });
      }
    }
    globalThis.scrollTo(0, 0);
  }, [handleNavigate]);

  const handleEnderecoIndisponivel = useCallback(
    (id: string, mensagem: string) => {
      const state = globalThis.history.state;
      // Só a edição retomada de um link sem tela anterior no app. No fluxo
      // interno, o próprio formulário mantém o aviso e o Voltar de sempre.
      if (state?.view !== "address-form" || state.id !== id || state.from) {
        return;
      }
      toast.error(mensagem);
      handleNavigate("profile", undefined, false, { substituirEntrada: true });
    },
    [handleNavigate],
  );

  const handleSwipeBack = useCallback(() => {
    swipeBackActiveRef.current = true;
    handleBack();
  }, [handleBack]);

  const canSwipeBack =
    currentView !== "home" &&
    currentView !== "favorites" &&
    currentView !== "cart" &&
    currentView !== "orders" &&
    currentView !== "profile" &&
    currentView !== "auth" &&
    currentView !== "login" &&
    !currentView.startsWith("admin");

  useSwipeBack({
    onBack: handleSwipeBack,
    active: canSwipeBack,
    mainRef,
  });

  const handleOpenNotifications = useCallback(() => {
    handleNavigate("notifications");
  }, [handleNavigate]);

  const retornoDaRecuperacaoRef = useRef<string | null>(null);
  const redefinicaoEmCursoRef = useRef<string | null>(null);
  const handlePasswordRecoveryPendingChange = useCallback(
    (pendente: boolean) => {
      // O contexto pode encerrar o modo de recuperação antes de a promessa
      // chegar à tela. Nesse intervalo o login comum não decide o destino.
      redefinicaoEmCursoRef.current =
        pendente &&
        new URLSearchParams(globalThis.location.search).get("origem") ===
          "painel"
          ? (userRef.current?.id ?? null)
          : null;
    },
    [],
  );
  const handleAuthSuccess = useCallback(
    (origem?: "recuperacao") => {
      // `AuthView` chama isto duas vezes no mesmo login bem-sucedido. Entre a
      // chamada #1 e a #2, `handleNavigate` já pode ter navegado e já
      // sobrescrito `history.state` com o `pushState` do DESTINO — não mais o
      // do login. `destinoPosLogin` detecta isso e devolve `null`; aqui, só
      // navegamos quando ela devolve uma view de verdade. Nenhuma trava de
      // idempotência própria é necessária: se a chamada #1 tiver sido engolida
      // (transição travada, guarda com ref defasado), `history.state` continua
      // sendo o do login e a chamada #2 refaz o trabalho sozinha.
      restaurarDestinoGoogleRef.current?.();
      let estadoNoLogin = globalThis.history.state;
      const conta = userRef.current;
      const emManutencaoAgora = modoManutencao();
      const veioDoPainel =
        /^\/(?:auth|login)\/?$/i.test(globalThis.location.pathname) &&
        new URLSearchParams(globalThis.location.search).get("origem") ===
          "painel";
      const destinoComEstadoAtual = destinoPosLogin(estadoNoLogin, {
        emManutencao: emManutencaoAgora,
      });
      if (!veioDoPainel || !conta) {
        retornoDaRecuperacaoRef.current = null;
      } else if (origem === "recuperacao") {
        retornoDaRecuperacaoRef.current = conta.id;
      } else if (redefinicaoEmCursoRef.current === conta.id) {
        return;
      } else if (
        emManutencaoAgora &&
        estadoNoLogin?.retornoGoogle !== true &&
        destinoComEstadoAtual !== null &&
        !destinoComEstadoAtual.startsWith("admin")
      ) {
        retornoDaRecuperacaoRef.current = conta.id;
      }

      if (conta && retornoDaRecuperacaoRef.current === conta.id) {
        // O parâmetro só indica de onde veio. Aguarda o papel da sessão;
        // quem autoriza a entrada no painel continua sendo a guarda existente.
        if (
          authLoadingRef.current ||
          (adminStatusRef.current === "unknown" && !adminVerificacaoFalhou)
        ) {
          return;
        }
        retornoDaRecuperacaoRef.current = null;
        estadoNoLogin = {
          view: "auth",
          requested: adminStatusRef.current === "admin" ? "admin" : undefined,
        };
        globalThis.history.replaceState(estadoNoLogin, "");
      }

      const destinoCalculado = destinoPosLogin(estadoNoLogin, {
        emManutencao: emManutencaoAgora,
      });
      if (destinoCalculado !== null) {
        const destino =
          estadoNoLogin?.retornoGoogle === true &&
          destinoCalculado.startsWith("admin")
            ? "profile"
            : destinoCalculado;
        // O `id` do perfil pedido segue no state do login (o gate grava
        // {view:"auth", id, requested}) e precisa ser lido AQUI, antes de
        // `handleNavigate` sobrescrever o state com o pushState do destino.
        // "user-profile" sem o repasse montaria a view sem `userId` — skeleton
        // eterno; "product-detail" e "order-details" sem id idem. O repasse é
        // SÓ para elas (`idDoDestinoPosLogin`): id nas outras views criaria `?id`
        // fantasma em URL que nunca o teve. Pedidos e produtos do painel
        // e endereços em edição só recebem ids no formato UUID.
        handleNavigate(
          destino,
          idDoDestinoPosLogin(destino, estadoNoLogin),
          false,
          { trocarEntradaDeLogin: true },
        );
      }
    },
    [handleNavigate, adminVerificacaoFalhou],
  );

  useEffect(() => {
    if (retornoDaRecuperacaoRef.current !== null) handleAuthSuccess();
  }, [user, authLoading, adminStatus, handleAuthSuccess]);

  const handleAdminLoginSuccess = useCallback(() => {
    handleNavigate("admin", undefined, false, { trocarEntradaDeLogin: true });
  }, [handleNavigate]);

  const handleAcessarPainel = useCallback(() => {
    void handleNavigate("admin");
  }, [handleNavigate]);

  const handleAdminUserDetailBack = useCallback(() => {
    handleNavigate("admin-customers");
  }, [handleNavigate]);

  const handleOrderDetailsBack = useCallback(() => {
    if (globalThis.history.state?.from === "orders") {
      globalThis.history.back();
    } else {
      handleNavigate("orders", undefined, false, { substituirEntrada: true });
    }
  }, [handleNavigate]);

  // "Retomar pagamento" a partir do cartão do pedido no Perfil — a mesma
  // porta que o detalhe do pedido usa (`retomarPedidoId`, Frente 10).
  const handleRetomarPagamentoDoPerfil = useCallback(
    (pedidoId: string) =>
      handleNavigate("checkout", undefined, false, {
        retomarPedidoId: pedidoId,
      }),
    [handleNavigate],
  );

  // ==============================
  // PWA Reload Reason Consumption — laudo #2 (P-1): o motivo descreve o que
  // REALMENTE aconteceu (update, recuperação de erro, crash, sentinela);
  // A ilha só anuncia conclusão com troca de build provada. As novidades
  // ficam no aparelho para leitura no painel; recuperações mantêm seu aviso.
  // ==============================
  useEffect(() => {
    const motivo = aoIniciarAposAtualizacao(VERSAO_DO_APP);
    if (motivo) {
      console.log(`[PWA] Consuming reload reason: ${motivo.titulo}`);
      import("sonner").then(({ toast }) => {
        toast[motivo.tom](motivo.titulo, {
          description: motivo.descricao,
          duration: 5000,
        });
      });
    }
  }, []);

  // Keyboard, standalone and visualBottomOffset observers for mobile layout stabilization
  useEffect(() => {
    if (globalThis.window === undefined) return;
    const mediaQuery =
      window.location.search.includes("standalone") ||
      window.matchMedia("(display-mode: standalone)");
    const checkStandalone = () => {
      const standalone =
        window.location.search.includes("standalone") ||
        (typeof mediaQuery === "object" && mediaQuery.matches) ||
        (window.navigator as any).standalone === true;
      setIsStandalone(standalone);
      document.documentElement.style.setProperty(
        "--is-standalone",
        standalone ? "1" : "0",
      );
    };
    checkStandalone();
    if (typeof mediaQuery === "object" && mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", checkStandalone);
      return () => mediaQuery.removeEventListener("change", checkStandalone);
    }
  }, []);

  useEffect(() => {
    if (globalThis.window === undefined) return;
    const viewport = window.visualViewport;
    if (!viewport) {
      setVisualBottomOffset(isStandalone ? 0 : 56);
      return;
    }

    const updateOffset = () => {
      const layoutHeight = window.innerHeight;
      const visualBottom = viewport.offsetTop + viewport.height;
      const offset = Math.max(0, layoutHeight - visualBottom);

      const finalOffset = offset > 0 && offset < 150 ? offset : 0;
      setVisualBottomOffset(finalOffset);
      document.documentElement.style.setProperty(
        "--visual-bottom-offset",
        `${finalOffset}px`,
      );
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

  useEffect(() => {
    if (globalThis.window === undefined) return;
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
              "reset",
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

  // Scroll tracking for animations

  // Freeze safe areas to prevent mobile shrinking/expanding on scroll
  useEffect(() => {
    if (globalThis.window === undefined) return;

    const updateViewportHeight = () => {
      const vh = window.innerHeight * 0.01;
      document.documentElement.style.setProperty("--vh", `${vh}px`);
    };
    updateViewportHeight();

    const lockSafeAreas = () => {
      const div = document.createElement("div");
      div.style.paddingTop = "env(safe-area-inset-top, 0px)";
      div.style.paddingBottom = "env(safe-area-inset-bottom, 0px)";
      div.style.position = "absolute";
      div.style.visibility = "hidden";
      document.body.appendChild(div);

      const computed = getComputedStyle(div);
      const sat = computed.paddingTop;
      const sab = computed.paddingBottom;

      const sanitizeSafeArea = (val: string | null) => {
        if (!val) return "";
        const trimmed = val.trim();
        if (trimmed === "0" || trimmed === "0px" || trimmed === "") return "";
        if (/^\d+(\.\d+)?$/.test(trimmed)) return `${trimmed}px`;
        return trimmed;
      };

      const cleanSat = sanitizeSafeArea(sat);
      const cleanSab = sanitizeSafeArea(sab);

      const root = document.documentElement;
      if (cleanSat) root.style.setProperty("--safe-area-top-fixed", cleanSat);
      if (cleanSab)
        root.style.setProperty("--safe-area-bottom-fixed", cleanSab);

      div.remove();
    };

    // Delay slightly to ensure browser has applied env()
    const timer = setTimeout(lockSafeAreas, 150);
    const handleOrientation = () => {
      document.documentElement.style.removeProperty("--safe-area-top-fixed");
      document.documentElement.style.removeProperty("--safe-area-bottom-fixed");
      setTimeout(() => {
        lockSafeAreas();
        updateViewportHeight();
      }, 300);
    };

    // IntersectionObserver scroll tracking for HomeView and header components
    const mainElement = mainRef.current;
    const sentinel = scrollSentinelRef.current;
    let observer: IntersectionObserver | undefined;

    if (mainElement && sentinel) {
      observer = new IntersectionObserver(
        ([entry]) => {
          // If intersecting is true, the sentinel (at 20px) is visible, meaning scrollTop <= 20px.
          // If intersecting is false, the sentinel is scrolled out of view, meaning scrollTop > 20px.
          setScrollProgress(entry.isIntersecting ? 0 : 21);
        },
        {
          root: mainElement,
          threshold: 0,
        },
      );
      observer.observe(sentinel);
    }

    globalThis.addEventListener("resize", updateViewportHeight);
    globalThis.addEventListener("orientationchange", handleOrientation);
    return () => {
      clearTimeout(timer);
      globalThis.removeEventListener("resize", updateViewportHeight);
      globalThis.removeEventListener("orientationchange", handleOrientation);
      if (observer) {
        observer.disconnect();
      }
    };
  }, []);

  // Sync view with URL on initial load and back/forward buttons
  const {
    isPasswordRecovery,
    linkDeRecuperacaoVencido,
    linkDeConfirmacaoVencido,
  } = useAuth();

  useEffect(() => {
    if (isPasswordRecovery) {
      console.log("[App] Recovery mode detected. Forcing AuthView.");
      // O endereço também vai para /auth: a sincronização com a URL (efeito
      // mais abaixo) lê o caminho e, fora de /auth, devolveria a vitrine —
      // a pessoa que reabre o app em `/` com a troca de senha pela metade
      // cairia logada, sem ter trocado a senha esquecida.
      if (globalThis.location.pathname !== "/auth") {
        // Preserva query e hash (#access_token=...&type=recovery ou ?code=...)
        // até o cliente de autenticação concluir o consumo do link.
        globalThis.history.replaceState(
          { view: "auth" },
          "",
          `/auth${globalThis.location.search}${globalThis.location.hash}`,
        );
      }
      setCurrentView("auth");
    }
  }, [isPasswordRecovery]);

  // Link de "esqueci a senha" vencido/já usado: a pessoa precisa cair na tela
  // "Recuperar" com o aviso, não na vitrine (o AuthView devolve a flag assim
  // que mostra o aviso, então isto só dispara uma vez por link). O link de
  // CONFIRMAÇÃO de cadastro vencido também cai em /auth (na tela de entrar,
  // com o aviso dele), pelo mesmo motivo.
  useEffect(() => {
    if (linkDeRecuperacaoVencido || linkDeConfirmacaoVencido) {
      // O endereço também vai para /auth: a sincronização com a URL (efeito
      // logo abaixo) lê o caminho e, fora de /auth, devolveria a vitrine.
      if (globalThis.location.pathname !== "/auth") {
        const origemPainel =
          linkDeRecuperacaoVencido &&
          new URLSearchParams(globalThis.location.search).get("origem") ===
            "painel";
        globalThis.history.replaceState(
          { view: "auth" },
          "",
          origemPainel ? "/auth?origem=painel" : "/auth",
        );
      }
      setCurrentView("auth");
    }
  }, [linkDeRecuperacaoVencido, linkDeConfirmacaoVencido]);

  useEffect(() => {
    // `origem` distingue as duas chamadas abaixo: "efeito" (o efeito reage
    // a uma mudança de dependência) e "popstate" (o handler de Voltar do
    // navegador, mais abaixo). O padrão é "efeito" de propósito — reproduz
    // o comportamento de antes de este parâmetro existir, para qualquer
    // chamada futura que não o informe.
    const syncWithUrl = (
      origem: "popstate" | "efeito" = "efeito",
      viaBackOverride = false,
    ) => {
      saveCurrentScroll();
      let path = (
        globalThis.location.pathname.slice(1) || "home"
      ).toLowerCase();
      // Normalize path (remove trailing slashes)
      path = path.replace(/\/$/, "");

      // Convert slash-based admin sub-routes to hyphenated view names (e.g., admin/orders -> admin-orders)
      if (path.startsWith("admin/")) {
        path = path.replace("admin/", "admin-");
      }

      if (!path) path = "home";

      // Basic validation of view name
      const validViews: readonly View[] = TELAS_DE_ENTRADA;
      if (validViews.includes(path as View)) {
        let targetView = path as View;

        // Voltar do navegador saindo de uma sub-tela do painel para FORA dele:
        // vai ao PAI da tela, a mesma regra do botão Voltar
        // (`paiDaTelaDoAdmin`, sem origem). A regra mora em UM lugar:
        // `destinoDoPopstate` (src/utils/volta-do-navegador-no-painel.ts).
        const pai = destinoDoPopstate(currentViewRef.current);
        if (pai !== null && !targetView.startsWith("admin")) {
          console.log(
            `[App] Intercepted popstate exit from sub-admin: ${currentViewRef.current} to ${targetView}. Rerouting to ${pai}.`,
          );
          targetView = pai;
          globalThis.history.replaceState({ view: pai }, "", `/${pai}`);
        }

        // Mesma lista redirecionável de `handleNavigate` (acima neste
        // arquivo) e de `src/lib/destinoPosLogin.ts`
        // (VIEWS_REDIRECIONAVEIS) — sem nada amarrando os três.
        if (
          (targetView === "user-profile" ||
            targetView === "profile" ||
            targetView === "account-settings" ||
            targetView === "address-form") &&
          !authLoading &&
          !user
        ) {
          const pedida = targetView;
          const idBruto = new URLSearchParams(globalThis.location.search).get(
            "id",
          );
          let estadoDoLogin: Record<string, unknown> = { view: "auth" };
          if (pedida === "account-settings" || pedida === "profile") {
            estadoDoLogin = { view: "auth", requested: pedida };
          } else if (pedida === "address-form") {
            // Sem `?id=` é cadastro de endereço novo; com `?id=` válido retoma
            // a edição. Com `?id=` presente mas inválido, mantém a guarda e cai
            // no Perfil para não transformar edição quebrada em cadastro novo.
            if (idBruto === null) {
              estadoDoLogin = { view: "auth", requested: "address-form" };
            } else {
              const idDoEndereco = idDeEndereco(idBruto);
              if (idDoEndereco !== undefined) {
                estadoDoLogin = {
                  view: "auth",
                  requested: "address-form",
                  id: idDoEndereco,
                };
              }
            }
          } else if (pedida === "user-profile") {
            const idDoPerfil = uuidDeUsuarioValido(idBruto);
            if (idDoPerfil !== undefined) {
              estadoDoLogin = {
                view: "auth",
                requested: "user-profile",
                id: idDoPerfil,
              };
            }
          }
          targetView = "auth";
          if (globalThis.location.pathname !== "/auth") {
            globalThis.history.replaceState(estadoDoLogin, "", "/auth");
          }
        }

        // Painel pedido SEM sessão (o toque no aviso de "pedido novo" abre
        // `/admin-orders` numa janela nova): tela de entrada com o pedido
        // guardado, não a vitrine. Só olha a AUSÊNCIA de sessão — quem está
        // logada e não é admin cai na guarda logo abaixo, como sempre caiu.
        if (painelSemContaPedeEntrada(targetView, { authLoading, user })) {
          const pedida = targetView;
          // O `?id=` do aviso some com a troca da URL por `/auth` logo abaixo
          // (os parâmetros só são lidos mais adiante): lê AQUI, antes. Só as
          // fichas com UUID (`admin-orders`, `admin-product-form`,
          // `admin-devolucoes` e `admin-user-detail`) o usam;
          // `handleAuthSuccess` o devolve à mesma tela e a entrada de login
          // é substituída pelo destino, então o id não fica guardado.
          const idDaUrl = new URLSearchParams(globalThis.location.search).get(
            "id",
          );
          let idDaTela: string | undefined;
          if (pedida === "admin-orders") {
            idDaTela = idDePedidoDoPainel(idDaUrl);
          } else if (pedida === "admin-product-form") {
            idDaTela = idDeProdutoDoPainel(idDaUrl);
          } else if (pedida === "admin-devolucoes") {
            idDaTela = idDeDevolucaoDoPainel(idDaUrl);
          } else if (pedida === "admin-user-detail") {
            idDaTela = idDeUsuarioDoPainel(idDaUrl);
          }
          targetView = "auth";
          if (globalThis.location.pathname !== "/auth") {
            globalThis.history.replaceState(
              idDaTela === undefined
                ? { view: "auth", requested: pedida }
                : { view: "auth", requested: pedida, id: idDaTela },
              "",
              "/auth",
            );
          }
        }

        if (
          targetView.startsWith("admin") &&
          targetView !== "admin-login" &&
          !authLoading &&
          adminStatus !== "unknown" &&
          !isAdmin
        ) {
          console.warn(
            "[App] Unauthorized admin access attempt blocked in syncWithUrl.",
          );
          if (origem === "popstate" && user && adminStatus === "not-admin") {
            toast.error("Acesso restrito a administradores.");
          }
          targetView = "home";
          const caminhoDaHome = caminhoDaHomeRef.current();
          if (
            globalThis.location.pathname + globalThis.location.search !==
            caminhoDaHome
          ) {
            globalThis.history.replaceState(
              { view: "home" },
              "",
              caminhoDaHome,
            );
          }
        }

        if (targetView === "admin-login" && !authLoading && isAdmin) {
          targetView = "admin";
          if (globalThis.location.pathname !== "/admin") {
            globalThis.history.replaceState({ view: "admin" }, "", "/admin");
          }
        }

        // Simétrica à guarda de "profile"/"account-settings"/"address-form"
        // acima: quem já tem sessão não fica preso na tela de login ao
        // voltar pelo histórico até `/auth` (ex.: apertar "Voltar" do
        // navegador depois de logar). `isPasswordRecovery` é a exceção —
        // o fluxo de redefinição de senha PRECISA entrar em `/auth` mesmo
        // logado (é o próprio useEffect de `isPasswordRecovery`, logo
        // acima neste componente, que força `setCurrentView("auth")`).
        //
        // A checagem de `isTransitioningRef.current` só se aplica à origem
        // "efeito": evita que esta guarda dispare enquanto uma navegação de
        // `handleAuthSuccess`/`handleNavigate` já está em voo — o
        // `pushState` do destino fica adiado atrás do prefetch do chunk
        // (mais abaixo neste arquivo), então a URL ainda pode ser `/auth`
        // mesmo com a navegação real já decidida.
        //
        // Na origem "popstate" essa checagem é ignorada de propósito: é o
        // próprio `handlePopState`, mais abaixo neste arquivo, quem acabou
        // de ligar `isTransitioningRef.current` para a navegação de Voltar
        // que ele mesmo está processando agora — nesse momento o ref é
        // *sempre* `true`, então exigi-lo aqui tornaria a guarda
        // insatisfazível bem no caminho que ela existe para cobrir (apertar
        // Voltar do navegador até cair em `/auth` já logado).
        if (
          (targetView === "auth" || targetView === "login") &&
          !authLoading &&
          user &&
          !isPasswordRecovery &&
          retornoDaRecuperacaoRef.current !== user.id &&
          redefinicaoEmCursoRef.current !== user.id &&
          (origem === "popstate" || !isTransitioningRef.current)
        ) {
          if (origem === "efeito") {
            restaurarDestinoGoogleRef.current?.();
          }
          const emManutencaoAgora = modoManutencao();
          const estadoNoLogin =
            origem === "efeito" ? globalThis.history.state : null;
          const veioDoGoogle = estadoNoLogin?.retornoGoogle === true;
          const veioDoPainelNaUrl =
            origem === "efeito" &&
            !veioDoGoogle &&
            new URLSearchParams(globalThis.location.search).get("origem") ===
              "painel";
          const destinoCalculado =
            origem === "efeito"
              ? (destinoPosLogin(estadoNoLogin, {
                  emManutencao: emManutencaoAgora,
                }) ?? "profile")
              : "profile";
          if (
            emManutencaoAgora &&
            veioDoPainelNaUrl &&
            !destinoCalculado.startsWith("admin") &&
            adminStatus === "unknown" &&
            !adminVerificacaoFalhou
          ) {
            return;
          }
          const destino =
            veioDoGoogle && destinoCalculado.startsWith("admin")
              ? "profile"
              : emManutencaoAgora &&
                  veioDoPainelNaUrl &&
                  !destinoCalculado.startsWith("admin") &&
                  isAdmin
                ? "admin"
                : destinoCalculado;
          const idDoDestino =
            origem === "efeito"
              ? idDoDestinoPosLogin(destino, estadoNoLogin)
              : undefined;
          const pathDestino =
            destino === "home"
              ? caminhoDaHomeRef.current()
              : VIEWS_COM_ID_NA_URL.has(destino) && idDoDestino
                ? `/${destino}?id=${idDoDestino}`
                : `/${destino}`;
          targetView = destino;
          if (
            globalThis.location.pathname + globalThis.location.search !==
              pathDestino ||
            veioDoGoogle
          ) {
            if (veioDoGoogle && destino !== "home") {
              globalThis.history.replaceState(
                { view: "home" },
                "",
                caminhoDaHomeRef.current(),
              );
              globalThis.history.pushState(
                idDoDestino === undefined
                  ? { view: destino, from: "home" }
                  : { view: destino, id: idDoDestino, from: "home" },
                "",
                pathDestino,
              );
            } else {
              const novoEstado: Record<string, unknown> =
                idDoDestino === undefined
                  ? { view: destino }
                  : { view: destino, id: idDoDestino };
              if (origem === "efeito" && !veioDoGoogle && estadoNoLogin?.from) {
                novoEstado.from = estadoNoLogin.from;
                if (estadoNoLogin.from === destino) {
                  if (estadoNoLogin.haEntradaAntes) {
                    novoEstado.loginTrocado = true;
                  } else {
                    novoEstado.from = undefined;
                    novoEstado.loginTrocadoSemOrigem = true;
                  }
                }
              }
              globalThis.history.replaceState(novoEstado, "", pathDestino);
            }
          }
        }

        // Voltar do aparelho que CHEGA ao checkout (vindo de outra tela) com o
        // carrinho vazio e sem pagamento a retomar: é a entrada que sobrou da
        // compra já feita (o carrinho do pedido ou a guarda do envio, as duas
        // em /checkout). Montá-lo mostraria a tela "Finalizar compra" sem itens
        // e sem resumo, com o botão apagado e sem explicar por quê. A pessoa vai
        // ao carrinho, que diz que está vazio; replaceState troca a entrada em
        // vez de empilhar outra. Só "popstate": a carga da página em /checkout
        // (recarga com pedido guardado) e o toque em "Finalizar compra" não
        // passam por aqui, e quem já está no checkout (tela de pagamento ou de
        // sucesso, com o carrinho já esvaziado) nunca é expulsa dele.
        let veioDeCheckoutVazio = false;
        let checkoutVazioTinhaEntradaAntes = false;
        if (
          targetView === "checkout" &&
          origem === "popstate" &&
          currentViewRef.current !== "checkout" &&
          carrinhoAtualRef.current.length === 0 &&
          checkoutRetomadaIdRef.current === null
        ) {
          const estadoOriginalDoCheckout = globalThis.history.state;
          veioDeCheckoutVazio = true;
          checkoutVazioTinhaEntradaAntes = Boolean(
            estadoOriginalDoCheckout?.from ||
              estadoOriginalDoCheckout?.modal === "checkout-enviando",
          );
          targetView = "cart";
          globalThis.history.replaceState(
            {
              view: "cart",
              checkoutVazioTrocado: true,
              ...(checkoutVazioTinhaEntradaAntes
                ? { from: "cart", checkoutVazioComOrigem: true }
                : {}),
            },
            "",
            "/cart",
          );
        }

        const urlParams = new URLSearchParams(globalThis.location.search);
        const categoryParam = urlParams.get("category") || "Todas";
        if (targetView === "home") {
          // Banner ou link de categoria: leva ao Catálogo filtrado. O chip
          // não passa por aqui (usa handleCategoryChange); a Home rola o filtro.
          if (
            categoryParam !== "Todas" &&
            (selectedCategoryRef.current !== categoryParam ||
              !jaSincronizouRef.current)
          ) {
            rolarAoCatalogo();
          }
          jaSincronizouRef.current = true;
          selectedCategoryRef.current = categoryParam;
          setSelectedCategory(categoryParam);
        }
        const queryId = urlParams.get("id");
        const stateIdBruto = lerEstadoDoHistoricoSeguro()?.id;
        const stateId =
          typeof stateIdBruto === "string" ? stateIdBruto : undefined;
        let nextSelectedProductId =
          queryId ||
          stateId ||
          (targetView !== "product-detail" &&
          targetView !== "user-profile" &&
          targetView !== "order-details" &&
          targetView !== "admin-product-form" &&
          targetView !== "admin-coupon-form" &&
          targetView !== "admin-user-detail" &&
          // Pedidos: no Voltar do aparelho a entrada da LISTA (`/admin-orders`,
          // sem `?id=`) é justamente o sinal de "fechar a ficha". Reter o
          // pedido antigo aqui deixava a ficha aberta ("mesmo destino") e a
          // seta do cabeçalho dizendo "Perfil". Toda ficha tem `?id=` na URL
          // (handleNavigate e link direto), então não há o que reter.
          (targetView !== "admin-orders" || origem === "popstate") &&
          targetView !== "admin-push"
            ? null
            : selectedProductId);
        console.log("[App] syncWithUrl parsed:", {
          path,
          targetView,
          queryId,
          stateId,
          nextSelectedProductId,
        });

        const isGoingBackToHomeFromProduct =
          (targetView === "home" ||
            targetView === "favorites" ||
            targetView === "search") &&
          currentViewRef.current === "product-detail";
        let finalSelectedProductId = isGoingBackToHomeFromProduct
          ? null
          : nextSelectedProductId;

        // Recarga: o Voltar do navegador que sai do checkout larga o pedido
        // em pagamento — a mesma limpeza da saída por `handleNavigate`. Em
        // manutenção o checkout não está no ar, então não apaga o pedido.
        if (
          !modoManutencao() &&
          origem === "popstate" &&
          currentViewRef.current === "checkout" &&
          targetView !== "checkout"
        ) {
          navegouAntesDaRecargaRef.current = true;
          esquecerTodosOsPedidosPendentesDoCheckout();
          esquecerReciboDeVisitanteDoCheckout();
        }

        if (
          currentViewRef.current === targetView &&
          selectedProductIdRef.current === finalSelectedProductId
        ) {
          const estadoAnterior = estadoAtualDoHistoricoRef.current;
          const estadoNovo = lerEstadoDoHistoricoSeguro();
          const mesmaTelaSemCamada =
            origem === "popstate" &&
            !viaBackOverride &&
            !haFolhaDeVoltarAberta() &&
            estadoAnterior?.view === targetView &&
            (estadoAnterior?.id ?? null) === (finalSelectedProductId ?? null) &&
            estadoNovo?.folhaDePolitica !== true &&
            !estadoNovo?.modal;

          // Voltar físico/gesto do celular sobre entradas repetidas do
          // checkout vazio / carrinho depois de concluir um pedido: pula as
          // entradas duplicadas até a tela anterior (ou troca pela Home se não
          // houver tela anterior da loja), evitando toques mortos.
          if (
            mesmaTelaSemCamada &&
            targetView === "cart" &&
            (veioDeCheckoutVazio ||
              estadoAnterior?.checkoutVazioTrocado === true)
          ) {
            const temEntradaAnteriorNaLoja = veioDeCheckoutVazio
              ? checkoutVazioTinhaEntradaAntes
              : estadoNovo?.checkoutVazioComOrigem === true ||
                Boolean(estadoNovo?.from);
            if (temEntradaAnteriorNaLoja) {
              estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
                estadoNovo,
                targetView,
                finalSelectedProductId,
              );
              cancelarPreloadPendente({
                view: targetView,
                id: finalSelectedProductId ?? undefined,
              });
              globalThis.history.back();
              return;
            }
            targetView = "home";
            nextSelectedProductId = null;
            finalSelectedProductId = null;
            globalThis.history.replaceState(
              { view: "home" },
              "",
              caminhoDaHomeRef.current(),
            );
          } else if (
            mesmaTelaSemCamada &&
            estadoAnterior?.loginTrocado === true &&
            estadoNovo?.loginTrocado !== true
          ) {
            estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
              estadoNovo,
              targetView,
              finalSelectedProductId,
            );
            cancelarPreloadPendente({
              view: targetView,
              id: finalSelectedProductId ?? undefined,
            });
            globalThis.history.back();
            return;
          } else if (
            mesmaTelaSemCamada &&
            estadoAnterior?.loginTrocadoSemOrigem === true &&
            estadoNovo?.loginTrocadoSemOrigem !== true &&
            targetView !== "home"
          ) {
            if (!modoManutencao() && currentViewRef.current === "checkout") {
              navegouAntesDaRecargaRef.current = true;
              esquecerTodosOsPedidosPendentesDoCheckout();
              esquecerReciboDeVisitanteDoCheckout();
            }
            targetView = "home";
            nextSelectedProductId = null;
            finalSelectedProductId = null;
            globalThis.history.replaceState(
              { view: "home" },
              "",
              caminhoDaHomeRef.current(),
            );
          } else {
            // Já estamos no mesmo destino. Evitar transições e renderizações redundantes.
            estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
              estadoNovo,
              targetView,
              finalSelectedProductId,
            );
            if (origem === "popstate") {
              if (targetView === "search") {
                sincronizarBuscaNoHistorico();
              }
              cancelarPreloadPendente({
                view: targetView,
                id: finalSelectedProductId ?? undefined,
              });
            } else {
              isTransitioningRef.current = false;
            }
            return;
          }
        }

        if (origem === "popstate") {
          preloadSeqRef.current += 1;
          latestTargetViewRef.current = {
            view: targetView,
            id: finalSelectedProductId ?? undefined,
          };
          if (loaderTimeoutRef.current) {
            clearTimeout(loaderTimeoutRef.current);
            loaderTimeoutRef.current = null;
          }
          if (safetyTimeoutRef.current) {
            clearTimeout(safetyTimeoutRef.current);
            safetyTimeoutRef.current = null;
          }
          setIsRouteLoading(false);
        }

        if (
          (origem === "popstate" || isInitialMountRef.current) &&
          targetView === "search"
        ) {
          const busca = lerBuscaDoHistorico(lerEstadoDoHistoricoSeguro());
          if (busca) {
            searchQueryRef.current = busca.termo;
            setSearchQuery(busca.termo);
            filtrosDaBuscaRef.current = busca.filtros;
            quantidadeDaBuscaRef.current = busca.quantidade;
          }
        } else if (
          origem === "popstate" &&
          currentViewRef.current === "about-store" &&
          targetView === "home"
        ) {
          const termo = globalThis.history.state?.termoDaBuscaNaHome;
          if (typeof termo === "string") setSearchQuery(termo);
        }

        const isCartOrdersTransition =
          (currentViewRef.current === "cart" && targetView === "orders") ||
          (currentViewRef.current === "orders" && targetView === "cart");

        if (isCartOrdersTransition) {
          estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
            globalThis.history.state,
            targetView,
            nextSelectedProductId,
          );
          setCurrentView(targetView);
          if (!isGoingBackToHomeFromProduct) {
            setSelectedProductId(nextSelectedProductId);
          }
          isTransitioningRef.current = false;
          setIsRouteLoading(false);
          return;
        }

        const shouldTransition =
          !isInitialMountRef.current && isInitialAuthCheckedRef.current;

        if (!authLoading && !isInitialAuthCheckedRef.current) {
          isInitialAuthCheckedRef.current = true;
        }

        const currentDir = navigationDirectionRef.current;
        setNavigationDirection(currentDir);

        if (!shouldTransition) {
          setCurrentView(targetView);
          if (!isGoingBackToHomeFromProduct) {
            setSelectedProductId(nextSelectedProductId);
          }
          isInitialMountRef.current = false;
          isTransitioningRef.current = false;
        } else {
          const oldView = currentViewRef.current;
          const oldScroll =
            scrollPositionsRef.current[
              oldView === "product-detail" && selectedProductIdRef.current
                ? `product-detail-${selectedProductIdRef.current}`
                : oldView
            ] || 0;

          const newView = targetView;
          const newScroll =
            scrollPositionsRef.current[
              newView === "product-detail" && nextSelectedProductId
                ? `product-detail-${nextSelectedProductId}`
                : newView
            ] || 0;

          setTransitionScroll({ oldScroll, newScroll });

          // Expand main container scroll area during back/popstate transitions
          setTransitionSpacerHeight(
            Math.max(oldScroll, newScroll) + window.innerHeight,
          );

          startTransition(
            () => {
              setCurrentView(targetView);
              if (!isGoingBackToHomeFromProduct) {
                setSelectedProductId(nextSelectedProductId);
              }
            },
            currentDir,
            () => {
              if (isGoingBackToHomeFromProduct) {
                setSelectedProductId(null);
              }
              swipeBackActiveRef.current = false;
              if (isTransitionSupported) {
                setTransitionSpacerHeight(0);
                isTransitioningRef.current = false;
              } else {
                // Delay reset for Framer Motion fallback to match transition duration (340ms)
                // Guardado em directionResetTimersRef: só o desmonte o cancela
                // (a troca de tela reexecuta este efeito e não pode matá-lo).
                const spacerTimerId = setTimeout(() => {
                  directionResetTimersRef.current.delete(spacerTimerId);
                  setTransitionSpacerHeight(0);
                  isTransitioningRef.current = false;
                }, 350);
                directionResetTimersRef.current.add(spacerTimerId);
              }
            },
          );
        }

        // History Trap for Home: If we are on home and this is the last entry,
        // push a fake one to prevent closing the app on back button
        if (targetView === "home" && !globalThis.history.state?.trap) {
          globalThis.history.replaceState(
            { view: "home", trap: true, isBase: true },
            "",
            caminhoDaHomeRef.current(),
          );
          globalThis.history.pushState(
            { view: "home", trap: true },
            "",
            caminhoDaHomeRef.current(),
          );
        }
        estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
          lerEstadoDoHistoricoSeguro(),
          targetView,
          finalSelectedProductId,
        );
      } else {
        isTransitioningRef.current = false;
        // Endereço que o app não conhece (/produto/abc, /product/<id>): a
        // tela já é a Home; o endereço passa a ser o dela também. replaceState
        // (nunca pushState) para não empilhar entrada no histórico.
        const estadoHome = { view: "home" };
        globalThis.history.replaceState(
          estadoHome,
          "",
          caminhoDaHomeRef.current() + globalThis.location.hash,
        );
        estadoAtualDoHistoricoRef.current = limparEstadoDoHistorico(
          estadoHome,
          "home",
        );
        if (origem === "popstate") {
          cancelarPreloadPendente({ view: "home" });
        }
      }
    };

    const reporEntradaAtual = (view: View, id: string | null) => {
      const idSeguro =
        view === "home" || view === "favorites" || view === "search"
          ? null
          : id;
      const path =
        view === "home"
          ? caminhoDaHomeRef.current()
          : VIEWS_COM_ID_NA_URL.has(view) && idSeguro
            ? `/${view}?id=${idSeguro}`
            : `/${view}`;
      const base =
        estadoAtualDoHistoricoRef.current?.view === view
          ? estadoAtualDoHistoricoRef.current
          : null;
      const estado = limparEstadoDoHistorico(base, view, idSeguro);
      estadoAtualDoHistoricoRef.current = estado;
      globalThis.history.pushState(estado, "", path);
    };

    syncWithUrl("efeito");
    const handlePopState = (e: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(e)) return;

      // 1. PRIORITY: a camada aberta consome o Voltar ANTES do gate de
      //      dirty (mesmo tema do 94c2638, agora do lado do App). Com cupom
      //      cheio no PDV e a camada de cliente/variação/fechamento aberta,
      //      o Voltar do aparelho pertence à CAMADA: fechá-la não perde
      //      nada (os itens continuam no cupom) e o popstate já consumiu a
      //      entrada `{modal}` que ela empurrou — se o gate de dirty
      //      corresse primeiro, re-empurraria o histórico SEM essa marca e
      //      abriria o diálogo "alterações não salvas" por cima da camada
      //      que continuaria aberta, sem ninguém ter saído de tela nenhuma.
      //      O dirty segue valendo para o Voltar sem camada no meio.
      //      Usamos o Ref para sempre ter a função mais recente sem
      //      re-registrar o listener.
      // Quando o override COMEÇA uma navegação de verdade (`handleNavigate`
      //      incrementa `preloadSeqRef`), o `syncWithUrl("popstate")` mais
      //      abaixo não pode rodar: a URL do popstate ainda é a da tela atual
      //      (ex.: a entrada `/checkout` que sobra sob a guarda
      //      `checkout-enviando` da tela do Pix), ele cairia no ramo "mesmo
      //      destino" e CANCELARIA essa navegação — a cliente ficava na
      //      tela, com o registro da recarga já apagado pelo `handleNavigate`
      //      (caça r0912, achado 1). Quando o override só fecha uma camada ou
      //      é barrado (envio no ar), a sequência não muda e o caminho segue
      //      como sempre.
      let overrideComecouNavegacao = false;
      const usouBackOverride = Boolean(backOverrideRef.current);
      if (backOverrideRef.current) {
        console.log("[App] Intercepting popstate via backOverrideRef");
        isTransitioningRef.current = true;
        lastTransitionStartTimeRef.current = Date.now();
        const seqAntesDoOverride = preloadSeqRef.current;
        backOverrideRef.current();
        overrideComecouNavegacao = preloadSeqRef.current !== seqAntesDoOverride;
        // Fall through to syncWithUrl to handle any potential URL changes
      } else {
        if (bloquearSaidaDoFormularioRef.current) {
          console.warn("[App] Popstate blocked by unsaved changes.");
          reporEntradaAtual(
            currentViewRef.current,
            selectedProductIdRef.current,
          );
          // Com o aviso já aberto, um novo Voltar equivale a "Permanecer":
          // fecha o diálogo sem sobrescrever o destino pendente.
          if (avisoDeSaidaAbertoRef.current) {
            avisoDeSaidaAbertoRef.current = false;
            setPendingNavigation(null);
            return;
          }

          const targetState = e.state;
          let targetView: View = "home";
          let targetId: string | undefined;
          if (targetState?.view) {
            targetView = targetState.view;
            targetId = targetState.id;
          }
          avisoDeSaidaAbertoRef.current = true;
          setPendingNavigation({
            view: targetView,
            id: targetId,
            viaPopstate: true,
          });
          return;
        }

        if (isTransitioningRef.current) {
          console.warn(
            "[App] Popstate blocked by transition lock. Reverting history to maintain sync.",
          );
          // Re-push the state to prevent URL getting out of sync with current locked view
          reporEntradaAtual(
            currentViewRef.current,
            selectedProductIdRef.current,
          );
          return;
        }

        isTransitioningRef.current = true;
        lastTransitionStartTimeRef.current = Date.now();
      }

      // 2. Home Trap logic
      if (e.state?.isBase && currentView === "home") {
        globalThis.history.pushState(
          { view: "home", trap: true },
          "",
          caminhoDaHomeRef.current(),
        );
      }

      // Detect direction for popstate (default to back)
      if (
        navigationDirectionRef.current !== "back" &&
        !swipeBackActiveRef.current
      ) {
        navigationDirectionRef.current = "back";
      } else if (swipeBackActiveRef.current) {
        navigationDirectionRef.current = "none";
      }

      // 3. Sync state with current URL (a menos que o override já navegou)
      if (!overrideComecouNavegacao) syncWithUrl("popstate", usouBackOverride);

      // Reset to forward for next transitions
      const resetTimerId = setTimeout(() => {
        directionResetTimersRef.current.delete(resetTimerId);
        navigationDirectionRef.current = "forward";
        setNavigationDirection("forward");
      }, 150);
      directionResetTimersRef.current.add(resetTimerId);
    };

    globalThis.addEventListener("popstate", handlePopState);

    return () => {
      globalThis.removeEventListener("popstate", handlePopState);
    };
  }, [
    currentView,
    authLoading,
    user,
    isAdmin,
    adminStatus,
    adminVerificacaoFalhou,
    isPasswordRecovery,
    startTransition,
    isTransitionSupported,
    selectedProductId,
    saveCurrentScroll,
    cancelarPreloadPendente,
    sincronizarBuscaNoHistorico,
  ]);

  // A busca é limpa quando a cliente TROCA de tela (sair da Home/da busca para
  // outra aba), mas preservada ao abrir um produto para comparar e voltar.
  // Nunca limpa a cada termo novo. Antes o efeito também olhava
  // `searchQuery`: fora da Home, todo termo digitado era zerado na hora — o
  // campo se esvaziava sozinho e nada acontecia. Quem busca fora da Home é
  // levada à Home pelo `handleSearch`, que é onde a lista filtra.
  useEffect(() => {
    if (
      currentView !== "search" &&
      currentView !== "home" &&
      currentView !== "product-detail"
    ) {
      setSearchQuery("");
      // Limpa a busca corrente. Uma entrada anterior ainda pode restaurar
      // seu próprio termo e filtros pelo Voltar do aparelho.
      filtrosDaBuscaRef.current = null;
      quantidadeDaBuscaRef.current = null;
    }
  }, [currentView]);

  // Só espaços fora da Home/da busca não é busca nem leva a lugar nenhum
  // (`handleSearch` não navega): zera o campo, como sempre foi. Só toca em
  // termo VAZIO de verdade — termo com letra nunca é apagado por aqui.
  useEffect(() => {
    if (
      currentView !== "search" &&
      currentView !== "home" &&
      searchQuery &&
      !nomeTemConteudoVisivel(searchQuery)
    ) {
      setSearchQuery("");
    }
  }, [currentView, searchQuery]);

  // Link de produto cuja checagem falhou por REDE (id do produto, ou null).
  // Falha de rede NÃO é "o produto não existe": o cliente fica no link e vê
  // "Não conseguimos carregar" com "Tentar de novo", em vez de cair na Home.
  const [produtoSemRede, setProdutoSemRede] = useState<string | null>(null);
  const [tentativaDoProduto, setTentativaDoProduto] = useState(0);
  const tentarProdutoDeNovo = useCallback(() => {
    setProdutoSemRede(null);
    void recarregarProdutos?.();
    setTentativaDoProduto((n) => n + 1);
  }, [recarregarProdutos]);

  // Produto do link lido SOZINHO enquanto o catálogo ainda carrega (a cliente
  // do anúncio não espera dezenas de páginas para ver o que clicou). Só serve
  // à tela do produto: não entra no catálogo (a vitrine e as novas tentativas
  // do catálogo continuam vendo o estado real dele). Quando o catálogo chega,
  // a versão dele vence -- a mesma `key` na tela, então nada remonta.
  const [produtoLidoSozinho, setProdutoLidoSozinho] = useState<Product | null>(
    null,
  );
  const produtoDaTela = selectedProductId
    ? (getProductById(products, selectedProductId) ??
      (produtoLidoSozinho
        ? getProductById([produtoLidoSozinho], selectedProductId)
        : undefined))
    : undefined;

  // Catálogo ou sessão que não terminam de carregar (rede pendurada): sem
  // este relógio a tela esperaria para sempre. Passado o prazo, vira a mesma
  // tela de "Não conseguimos carregar" (com "Tentar de novo"); se o
  // carregamento terminar depois, a checagem roda e o produto aparece
  // normalmente.
  const produtoDoLinkNaLista = produtoDaTela !== undefined;
  useEffect(() => {
    if (currentView !== "product-detail" || !selectedProductId) return;
    if (produtoDoLinkNaLista) return;
    if (!authLoading && !productsLoading) return;
    const relogio = setTimeout(
      () => setProdutoSemRede(selectedProductId),
      PRAZO_DA_ESPERA_DO_PRODUTO_MS,
    );
    return () => clearTimeout(relogio);
  }, [
    currentView,
    selectedProductId,
    produtoDoLinkNaLista,
    authLoading,
    productsLoading,
    tentativaDoProduto,
  ]);

  // Handle missing product or invalid product detail view
  useEffect(() => {
    let active = true;
    console.log(
      "[App] Redirect check: currentView =",
      currentView,
      "selectedProductId =",
      selectedProductId,
      "productsLoading =",
      productsLoading,
      "products.length =",
      products.length,
    );
    // O catálogo AINDA carregando não segura mais a checagem: o produto do
    // link é lido sozinho (mesma consulta pública da vitrine) e a tela abre
    // sem esperar as páginas do catálogo.
    // Loja em manutenção: a tela de manutenção já cobre o link. Conferir o
    // produto agora soltaria o aviso "não está mais disponível" por cima dela
    // e trocaria o endereço da barra por "/" antes da loja voltar.
    if (currentView === "product-detail" && !authLoading && !modoManutencao()) {
      const product = selectedProductId
        ? getProductById(products, selectedProductId)
        : null;
      const catalogoAindaCarregando = productsLoading;
      const jaLidoSozinho =
        catalogoAindaCarregando &&
        !!selectedProductId &&
        !!produtoLidoSozinho &&
        getProductById([produtoLidoSozinho], selectedProductId) !== undefined;
      // Já lido sozinho e o catálogo ainda vem: espera o catálogo. Depois que
      // ele chega, quem decide é ele -- produto fora dele é conferido de novo
      // abaixo (pode ter sido pausado no meio do caminho).
      if (!product && !jaLidoSozinho) {
        // Só o caso "o produto de fato não existe" manda para a Home.
        const redirecionarParaHome = (avisar = false) => {
          if (!active) return;
          setProdutoLidoSozinho(null);
          console.warn(
            "[App] Product detail view requested but product not found on network. Redirecting to home.",
          );
          // Produto removido ou pausado: a cliente cai na Home e precisa saber
          // por quê. Falha de rede NUNCA passa por aqui (vira "Não conseguimos
          // carregar"), e link sem id nem é produto indisponível: sem aviso.
          if (avisar) toast.info("Este produto não está mais disponível.");
          setCurrentView("home");
          // Sync URL back to home
          const caminhoDaHome = caminhoDaHomeRef.current();
          if (
            globalThis.location.pathname + globalThis.location.search !==
            caminhoDaHome
          ) {
            globalThis.history.replaceState(
              { view: "home" },
              "",
              caminhoDaHome,
            );
          }
        };
        // A consulta é a PÚBLICA (só ativos, sem excluídos) -- a mesma do
        // catálogo da cliente. O catálogo da lojista é o do painel, que
        // também traz os pausados: enquanto ele carrega, "a pública não achou"
        // não prova que o produto não existe para ela, e a tela espera o
        // catálogo decidir. Sessão ainda sem veredito ("unknown") espera igual.
        const naoExisteDecideAgora =
          !catalogoAindaCarregando || adminStatus === "not-admin";
        const verifyProduct = async () => {
          try {
            console.log("[App] verifyProduct checking id =", selectedProductId);
            if (!selectedProductId) {
              redirecionarParaHome();
              return;
            }
            // A espera por catálogo/sessão pode ter acendido a tela de falha
            // antes desta checagem poder rodar: ela tem a palavra agora.
            if (active) {
              setProdutoSemRede((atual) =>
                atual === selectedProductId ? null : atual,
              );
            }
            // Rede pendurada não responde nem erra: o prazo transforma a
            // espera eterna em falha de CARREGAR (cai no `catch`, que mostra
            // "Não conseguimos carregar" com "Tentar de novo").
            const { data, error } = await aguardarComPrazo(
              Promise.resolve(
                supabase
                  .from("vw_produtos_public")
                  .select("*, product_variants(*)")
                  .eq("id", selectedProductId)
                  .single(),
              ),
              PRAZO_DA_CHECAGEM_DO_PRODUTO_MS,
              () => erroDeConsultaSemResposta(),
            );
            if (error) {
              // PGRST116 = `.single()` não achou linha nenhuma: não existe.
              // 22P02 = o id do link nem é um uuid (link truncado): também
              // não existe, e vai para a Home como antes.
              // Qualquer outro erro (rede, servidor) é falha de CARREGAR.
              const codigoDoErro = (error as { code?: string }).code;
              if (codigoDoErro === "PGRST116" || codigoDoErro === "22P02") {
                console.error(
                  "[App] verifyProduct: produto não existe:",
                  error,
                );
                if (naoExisteDecideAgora) redirecionarParaHome(true);
                return;
              }
              throw error;
            }
            if (!data) {
              console.error("[App] verifyProduct query returned no data");
              if (naoExisteDecideAgora) redirecionarParaHome(true);
              return;
            }
            if (!active) return;
            // Mesma montagem do catálogo (mapProductFromDB sobre a mesma
            // linha com as variações). Com o catálogo ainda vindo, fica só na
            // tela; com ele pronto, entra nele como antes.
            const produtoLido = mapProductFromDB(data);
            if (catalogoAindaCarregando) setProdutoLidoSozinho(produtoLido);
            else incluirProduto(produtoLido);
          } catch (err: any) {
            console.error(
              "[App] verifyProduct caught error:",
              err?.message || err,
            );
            if (active) setProdutoSemRede(selectedProductId);
          }
        };
        verifyProduct();
      }
    }
    return () => {
      active = false;
    };
  }, [
    currentView,
    selectedProductId,
    products,
    authLoading,
    productsLoading,
    tentativaDoProduto,
    incluirProduto,
    produtoLidoSozinho,
    adminStatus,
  ]);

  // Unified scroll restoration is handled in the consolidated useLayoutEffect hook above

  // Sync PWA Badge is now handled by AppBadgeSynchronizer

  // Force loader removal once data is ready
  // Force loader removal once data is ready or after a safe timeout
  useEffect(() => {
    const removeLoader = () => {
      if ((globalThis as any).removeSilentGuardianLoader) {
        (globalThis as any).removeSilentGuardianLoader();
      }
      // Fallback: manually find and remove if the global function fails
      const loader = document.getElementById("silent-guardian-loader");
      if (loader) loader.remove();
    };

    if (!authLoading && !productsLoading) {
      removeLoader();
      // Mark splash as shown for the session to prevent it on every nav
      if (globalThis.window !== undefined) {
        sessionStorageSeguro().setItem("splash_shown", "true");
      }
    }

    // Absolute safety fallback (2s max loading for better UX)
    const safetyTimer = setTimeout(removeLoader, 2000);
    return () => clearTimeout(safetyTimer);
  }, [authLoading, productsLoading]);

  const handleToggleFavorite = useCallback(
    (product: Product) => {
      toggleFavorite(product);
    },
    [toggleFavorite],
  );

  const handleAddToCart = useCallback(
    (
      product: Product,
      quantity = 1,
      variantId?: string,
      variantNames?: string,
    ) => {
      const entrou = addToCart(product, quantity, variantId, variantNames);
      // Só vibra o "deu certo" se algo entrou: com o estoque já todo no
      // carrinho a recusa vem como aviso, nunca como comemoração.
      if (entrou > 0) haptic.success();
      return entrou;
    },
    [addToCart],
  );

  const userIdParaCompraRapidaRef = useRef<string | null>(null);
  useEffect(() => {
    userIdParaCompraRapidaRef.current = user?.id ?? null;
  }, [user?.id]);

  // Se a cliente sair da tela (ou abrir outro produto) enquanto a releitura do
  // "Comprar" está em curso, cancela o pulo para não arrastá-la ao checkout.
  useEffect(() => {
    if (!comprandoRapidoRef.current) return;
    rodadaDeCompraRapidaRef.current += 1;
    comprandoRapidoRef.current = false;
    teveItensNaCompraRapidaRef.current = false;
    chaveDaCompraRapidaRef.current = null;
  }, [currentView, selectedProductId]);

  // Decide ir ao checkout no commit SEGUINTE ao fim da releitura, depois que
  // `CarrinhoAtual` já refletiu o carrinho atualizado em `carrinhoAtualRef`.
  useEffect(() => {
    if (
      compraRapidaPronta === 0 ||
      compraRapidaPronta === compraRapidaConsumidaRef.current
    ) {
      return;
    }
    compraRapidaConsumidaRef.current = compraRapidaPronta;
    const estavaEmCurso = comprandoRapidoRef.current;
    const teveItens = teveItensNaCompraRapidaRef.current;
    const chaveClicada = chaveDaCompraRapidaRef.current;
    comprandoRapidoRef.current = false;
    teveItensNaCompraRapidaRef.current = false;
    chaveDaCompraRapidaRef.current = null;
    if (!estavaEmCurso) return;
    // Se a releitura removeu tudo (item pausado ou esgotado), não abre um
    // checkout vazio — o CartContext já avisou a cliente.
    if (teveItens && carrinhoAtualRef.current.length === 0) return;
    // Oferta clicada saiu na releitura: não abre o pagamento só com o resto.
    if (
      teveItens &&
      chaveClicada &&
      !carrinhoAtualRef.current.some((i) => chaveDoItem(i) === chaveClicada)
    ) {
      return;
    }
    void handleNavigate("checkout");
  }, [compraRapidaPronta, handleNavigate]);

  const irAoCheckoutDepoisDeReler = useCallback(() => {
    // Pedido em curso: não relê para não girar a chave do pedido (mesma regra
    // do botão Finalizar compra em CartView.tsx).
    if (haChaveDoPedidoVigente(userIdParaCompraRapidaRef.current)) {
      chaveDaCompraRapidaRef.current = null;
      void handleNavigate("checkout");
      return;
    }
    const reler = irAoCarrinhoRelidoRef.current;
    if (!reler) {
      chaveDaCompraRapidaRef.current = null;
      void handleNavigate("checkout");
      return;
    }
    comprandoRapidoRef.current = true;
    teveItensNaCompraRapidaRef.current = carrinhoAtualRef.current.length > 0;
    const minhaRodada = ++rodadaDeCompraRapidaRef.current;
    reler(() => {
      if (rodadaDeCompraRapidaRef.current !== minhaRodada) return;
      setCompraRapidaPronta((n) => n + 1);
    });
  }, [handleNavigate]);

  const handleQuickBuy = useCallback(
    (product: Product, variantId?: string) => {
      if (comprandoRapidoRef.current) return;
      // Caça 30 (06/11): com a última unidade JÁ no carrinho o addToCart
      // recusa a segunda e avisa "1 unidade em estoque" em vermelho, e o
      // checkout abria com o aviso por cima. Linha que já está no limite do
      // estoque: segue ao checkout sem chamar addToCart (sem aviso, sem dobrar
      // a quantidade).
      const { variantId: principal, outrasVariantIds } =
        separarChave(variantId);
      const chave = chaveDoItem({
        product,
        variantId: principal,
        outrasVariantIds,
      });
      const carrinho = carrinhoAtualRef.current;
      const linha = carrinho.find((item) => chaveDoItem(item) === chave);
      if (linha) {
        const cabe = estoqueDaLinha(
          product,
          principal,
          outrasVariantIds,
          carrinho.filter((item) => chaveDoItem(item) !== chave),
        );
        if (linha.quantity >= cabe) {
          chaveDaCompraRapidaRef.current = chave;
          irAoCheckoutDepoisDeReler();
          return;
        }
      }
      const entrou = addToCart(product, 1, variantId);
      // Esgotado de verdade (nada entrou e a linha não está no carrinho): fica
      // na vitrine com o aviso do addToCart, em vez de abrir um checkout vazio.
      if (entrou <= 0 && !linha) return;
      if (entrou > 0) haptic.success();
      chaveDaCompraRapidaRef.current = chave;
      irAoCheckoutDepoisDeReler();
    },
    [addToCart, irAoCheckoutDepoisDeReler],
  );

  const renderCustomerSecondaryView = () => {
    switch (currentView) {
      case "product-detail": {
        // Versão do catálogo; enquanto ele carrega, a lida sozinha.
        const product = produtoDaTela;
        if (!product) {
          if (produtoSemRede && produtoSemRede === selectedProductId) {
            return (
              <div
                role="alert"
                data-produto-desktop="erro"
                className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 text-center"
              >
                <h2 className="text-xl font-bold tracking-tight text-zinc-900">
                  Não conseguimos carregar este produto
                </h2>
                <p className="max-w-[260px] text-sm leading-relaxed text-zinc-500">
                  {navigator.onLine === false
                    ? "Confira sua internet e tente de novo."
                    : "A loja não respondeu agora. Tente de novo em instantes."}
                </p>
                <button
                  type="button"
                  onClick={tentarProdutoDeNovo}
                  data-produto-peca="tentar"
                  className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold text-zinc-900 underline underline-offset-2 hover:bg-zinc-100"
                >
                  Tentar de novo
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigate("home")}
                  className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium text-zinc-500 underline underline-offset-2 hover:bg-zinc-100"
                >
                  Voltar à loja
                </button>
              </div>
            );
          }
          // Ainda checando o link (catálogo, sessão ou a consulta do produto
          // em andamento): esqueleto em vez de tela branca. Os desfechos --
          // produto, Home ou "Não conseguimos carregar" -- têm prazo.
          return (
            <div
              aria-busy="true"
              aria-live="polite"
              data-produto-desktop="carregando"
              className={cn(
                "flex min-h-[60vh] flex-col gap-4 px-4 pt-4",
                // No computador o esqueleto espelha a página carregada
                // (ProductView): mesma moldura, grade de 2 colunas e teto de
                // altura da galeria -- sem isso o quadrado media a largura
                // inteira e a página pulava ao carregar. A 3ª linha (1fr) só
                // absorve a altura do quadrado, para as 2 barras ficarem juntas.
                CONTAINER_DO_COMPUTADOR,
                "lg:grid lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-[auto_auto_1fr] lg:gap-x-12 lg:gap-y-4 lg:pt-8 xl:grid-cols-[minmax(0,1fr)_440px]",
              )}
            >
              <span className="sr-only">Carregando produto…</span>
              <div
                data-produto-peca="reserva-foto"
                className="aspect-square w-full animate-pulse rounded-2xl bg-zinc-100 lg:col-start-1 lg:row-span-3 lg:row-start-1 lg:max-h-[calc(100dvh-var(--header-height)-220px)] lg:self-start lg:rounded-3xl"
              />
              <div
                data-produto-peca="reserva-titulo"
                className="h-6 w-2/3 animate-pulse rounded bg-zinc-100 lg:col-start-2 lg:row-start-1"
              />
              <div
                data-produto-peca="reserva-preco"
                className="h-4 w-1/3 animate-pulse rounded bg-zinc-100 lg:col-start-2 lg:row-start-2"
              />
            </div>
          );
        }
        return (
          <PreloadedOrLazy
            component={ProductView}
            props={{
              // Sem esta `key` o React reaproveita a MESMA instância do
              // ProductView ao trocar de produto pela faixa "você também pode
              // gostar" — e a variação, a quantidade e a foto do produto
              // anterior atravessam para a tela do novo.
              key: `product-detail-${product.id}`,
              product: product,
              jaConferidoNaRede: !getProductById(products, product.id),
              // Pelos ids guardados, como o toque decide: `favorites` só tem o
              // que o catálogo já trouxe, e o produto lido sozinho ficaria vazio.
              isFavorite: isFavorite(product.id),
              onToggleFavorite: () => handleToggleFavorite(product),
              onBack: handleBack,
              onAddToCart: (q: number, vId?: string, vNames?: string) =>
                handleAddToCart(product, q, vId, vNames),
              onProductClick: handleProductClick,
              onAddToCartProduct: handleAddToCart,
              onQuickBuy: handleQuickBuy,
              onNavigate: handleNavigate,
            }}
          />
        );
      }
      case "checkout": {
        // Na carga, a tela espera a primeira decisão do App ou o prazo.
        if (cargaNoCheckout && !checkoutDaRecargaLiberado) return null;
        return (
          <PreloadedOrLazy
            component={CheckoutView}
            props={{
              // A conta na `key`: trocar de conta (ou a sessão cair) remonta a
              // tela. Ver `pagamento-na-tela-quando-a-sessao-cai.ts`.
              key: chaveDaTelaDoCheckout(user?.id),
              onNavigate: handleNavigate,
              onSetBackOverride: setBackOverride,
              // Frente 10: pedido retomado do card (OrderDetailsView) — o
              // CheckoutView pula direto para a tela de pagamento dele.
              retomarPedidoId: checkoutRetomadaId ?? undefined,
              retomadaDaRecarga:
                retomadaDaRecarga && checkoutRetomadaId !== null,
            }}
          />
        );
      }
      case "user-profile":
        return (
          <PreloadedOrLazy
            component={UserProfileView}
            props={{
              key: selectedProductId
                ? `user-profile-${selectedProductId}`
                : "user-profile-empty",
              userId: selectedProductId || "",
              onNavigate: handleNavigate,
            }}
          />
        );
      case "notifications":
        return (
          <PreloadedOrLazy
            component={NotificationsView}
            props={{
              onNavigate: handleNavigate,
              onCategoryChange: handleCategoryChange,
            }}
          />
        );

      case "login":
      case "auth":
        return (
          <PreloadedOrLazy
            component={AuthView}
            props={{
              onNavigate: handleNavigate,
              onSuccess: handleAuthSuccess,
              onPasswordRecoveryPendingChange:
                handlePasswordRecoveryPendingChange,
            }}
          />
        );

      case "admin-login":
        return (
          <PreloadedOrLazy
            component={AdminLogin}
            props={{
              onLogin: handleAdminLoginSuccess,
              onNavigate: handleNavigate,
              onForgotPassword: () =>
                handleNavigate("auth", undefined, false, {
                  abrirRecuperacao: true,
                }),
            }}
          />
        );

      case "account-settings":
        return (
          <PreloadedOrLazy
            component={AccountSettings}
            props={{
              key: user?.id
                ? `account-settings-${user.id}`
                : "account-settings-guest",
            }}
          />
        );

      case "about-store":
        return (
          <PreloadedOrLazy
            component={AboutStoreView}
            props={{
              onVerMeusPedidos: user
                ? () => handleNavigate("orders")
                : undefined,
            }}
          />
        );

      case "terms":
      case "privacy":
      case "returns-policy":
        return (
          <PreloadedOrLazy
            component={PoliticaDaLojaView}
            props={{
              tipo:
                currentView === "terms"
                  ? "termos"
                  : currentView === "privacy"
                    ? "privacidade"
                    : "trocas",
              onNavigate: handleNavigate,
            }}
          />
        );

      case "order-details":
        return (
          <PreloadedOrLazy
            component={OrderDetailsView}
            props={{
              key: `order-details-${user?.id ?? "guest"}-${selectedProductId || ""}`,
              orderId: selectedProductId || "",
              onBack: handleOrderDetailsBack,
              onNavigate: handleNavigate,
              // Frente 10: a porta de volta ao pagamento do pedido pendente.
              onRetomarPagamento: (pedidoId: string) =>
                handleNavigate("checkout", undefined, false, {
                  retomarPedidoId: pedidoId,
                }),
            }}
          />
        );

      case "address-form":
        return (
          <PreloadedOrLazy
            component={AddressFormView}
            props={{
              key: user?.id ? `address-form-${user.id}` : "address-form-guest",
              addressId: selectedProductId,
              onBack: handleBack,
              onEnderecoIndisponivel: handleEnderecoIndisponivel,
            }}
          />
        );

      case "search":
        return (
          <PreloadedOrLazy
            component={SearchView}
            props={{
              onNavigate: handleNavigate,
              initialQuery: searchQuery,
              pedidoTodasCategorias,
              onBack: () => handleNavigate("home"),
              selectedProductId: selectedProductId || undefined,
              onQueryChange: setSearchQuery,
              onAddToCart: handleAddToCart,
              filtrosIniciais: filtrosDaBuscaRef.current ?? undefined,
              aoMudarFiltros: guardarFiltrosDaBusca,
              quantidadeInicial: quantidadeDaBuscaRef.current ?? undefined,
              aoMudarQuantidade: guardarQuantidadeDaBusca,
            }}
          />
        );
      default:
        return null;
    }
  };

  const emManutencaoDoCliente =
    modoManutencao() &&
    !currentView.startsWith("admin") &&
    !entradaDoPainelEmManutencao(
      currentView,
      globalThis.history.state,
      globalThis.location.search,
    );

  const renderCustomerContent = () => {
    if (emManutencaoDoCliente) {
      return (
        <MaintenanceView
          whatsappDaLoja={config.whatsappNumber}
          onAcessarPainel={isAdmin ? handleAcessarPainel : undefined}
        />
      );
    }

    const adminViews: View[] = [
      "admin",
      "admin-dashboard",
      "admin-products",
      "admin-product-form",
      "admin-fornecedores",
      "admin-orders",
      "admin-pdv",
      "admin-crm",
      "admin-financeiro",
      "admin-devolucoes",
      "admin-coupons",
      "admin-coupon-form",
      "admin-banners",
      "admin-carousels",
      "admin-app-color",
      "admin-free-shipping-card",
      "admin-shipping",
      "admin-shipping-national",
      "admin-settings",
      "admin-reviews",
      "admin-qa",
      "admin-customers",
      "admin-user-detail",
      "admin-push",
      "admin-notifications",
      "admin-whatsapp-config",
      "admin-about-store",
    ];

    const privateViews: View[] = [
      "profile",
      "account-settings",
      "address-form",
      "checkout",
      "orders",
      "order-details",
      ...adminViews,
    ];

    const isPrivateView = privateViews.includes(currentView);

    // Recarga: o checkout da CARGA ainda espera o App decidir (sessão
    // atrasada) — o MESMO carregamento do boot, nunca uma área vazia.
    const esperandoARecargaDoCheckout =
      currentView === "checkout" &&
      cargaNoCheckout &&
      !checkoutDaRecargaLiberado;

    if ((authLoading && isPrivateView) || esperandoARecargaDoCheckout) {
      return (
        <div className="flex min-h-[60vh] flex-col items-center justify-center space-y-4">
          <div className="size-12 animate-spin rounded-full border-4 border-zinc-900 border-t-transparent" />
          <p className="animate-pulse font-medium text-muted-foreground">
            Carregando...
          </p>
        </div>
      );
    }

    const isMainTab = [
      "home",
      "favorites",
      "cart",
      "orders",
      "profile",
    ].includes(currentView);

    let activeTabIdx = -1;
    if (currentView === "home") activeTabIdx = 0;
    else if (currentView === "favorites") activeTabIdx = 1;
    else if (currentView === "cart" || currentView === "orders")
      activeTabIdx = 2;
    else if (currentView === "profile") activeTabIdx = 3;

    // A key troca junto com a tela (e com o id nas telas parametrizadas) para
    // que navegar para outra tela secundária depois de um erro monte um limite
    // limpo, sem ficar preso no erro anterior nem desmontar SearchView quando
    // selectedProductId zera ao voltar de product-detail.
    const chaveDaTelaSecundaria = VIEWS_COM_ID_NA_URL.has(currentView)
      ? `${currentView}:${selectedProductId ?? ""}`
      : currentView;

    return (
      <div className="relative flex size-full min-h-full flex-1 flex-col">
        {/* Main Tabs Container - Kept mounted in the DOM to preserve loaded states & scroll positions */}
        {isTransitionSupported ? (
          <div
            className="absolute left-0 top-0 size-full overflow-hidden"
            style={{
              opacity: isMainTab ? 1 : 0,
              pointerEvents: isMainTab ? "auto" : "none",
              visibility: isMainTab ? "visible" : "hidden",
            }}
          >
            <TabWrapper
              active={currentView === "home"}
              isTransitionSupported={isTransitionSupported}
              index={0}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary
                variante="cliente"
                telaAtiva={currentView === "home"}
              >
                <DeferredTabContent active={currentView === "home"}>
                  <PreloadedOrLazy
                    component={HomeView}
                    props={{
                      products: products,
                      favorites: favoriteIds,
                      onToggleFavorite: handleToggleFavorite,
                      onProductClick: handleProductClick,
                      onNavigate: handleNavigate,
                      searchQuery: searchQuery,
                      onAddToCart: handleAddToCart,
                      onQuickBuy: handleQuickBuy,
                      scrollProgress: scrollProgress,
                      isLoading: productsLoading,
                      selectedProductId: isMainTab
                        ? selectedProductId || undefined
                        : undefined,
                      selectedCategory: selectedCategory,
                      onCategoryChange: handleCategoryChange,
                      sortBy: sortBy,
                      onSortByChange: setSortBy,
                      onHeaderDockChange: setIsHeaderDocked,
                      // Só a cliente logada vê o aviso do pedido aguardando pagamento.
                      userId: user?.id,
                      isActive: currentView === "home",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>

            <TabWrapper
              active={currentView === "favorites"}
              isTransitionSupported={isTransitionSupported}
              index={1}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary
                variante="cliente"
                telaAtiva={currentView === "favorites"}
              >
                <DeferredTabContent active={currentView === "favorites"}>
                  <PreloadedOrLazy
                    component={FavoritesView}
                    props={{
                      key: user?.id
                        ? `favorites-${user.id}`
                        : "favorites-guest",
                      favorites: favorites,
                      loading: favoritesLoading,
                      onToggleFavorite: handleToggleFavorite,
                      onProductClick: handleProductClick,
                      onNavigate: handleNavigate,
                      onAddToCart: handleAddToCart,
                      selectedProductId: isMainTab
                        ? selectedProductId || undefined
                        : undefined,
                      isActive: currentView === "favorites",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>

            <TabWrapper
              active={currentView === "cart" || currentView === "orders"}
              containerProprio
              isTransitionSupported={isTransitionSupported}
              index={2}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary
                variante="cliente"
                telaAtiva={currentView === "cart" || currentView === "orders"}
              >
                <DeferredTabContent
                  active={currentView === "cart" || currentView === "orders"}
                >
                  <PreloadedOrLazy
                    component={CartView}
                    props={{
                      key: user?.id
                        ? `cart-orders-${user.id}`
                        : "cart-orders-guest",
                      onNavigate: handleNavigate,
                      onAddToCart: handleAddToCart,
                      initialTab: currentView === "orders" ? "orders" : "cart",
                      isActive:
                        currentView === "cart" || currentView === "orders",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>

            <TabWrapper
              active={currentView === "profile"}
              isTransitionSupported={isTransitionSupported}
              index={3}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary
                variante="cliente"
                telaAtiva={currentView === "profile"}
              >
                <DeferredTabContent active={currentView === "profile"}>
                  <PreloadedOrLazy
                    component={ProfileView}
                    props={{
                      key: user?.id ? `profile-${user.id}` : "profile-guest",
                      onNavigate: handleNavigate,
                      isActive: currentView === "profile",
                      onRetomarPagamento: handleRetomarPagamentoDoPerfil,
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
          </div>
        ) : (
          <React.Suspense
            fallback={
              <div className="absolute left-0 top-0 size-full overflow-hidden" />
            }
          >
            <MainTabsMotionShell
              isMainTab={isMainTab}
              duration={getFramerMotionDuration()}
            >
              <TabWrapper
                active={currentView === "home"}
                isTransitionSupported={isTransitionSupported}
                index={0}
                activeIndex={activeTabIdx}
              >
                <LocalErrorBoundary
                  variante="cliente"
                  telaAtiva={currentView === "home"}
                >
                  <DeferredTabContent active={currentView === "home"}>
                    <PreloadedOrLazy
                      component={HomeView}
                      props={{
                        products: products,
                        favorites: favoriteIds,
                        onToggleFavorite: handleToggleFavorite,
                        onProductClick: handleProductClick,
                        onNavigate: handleNavigate,
                        searchQuery: searchQuery,
                        onAddToCart: handleAddToCart,
                        onQuickBuy: handleQuickBuy,
                        scrollProgress: scrollProgress,
                        isLoading: productsLoading,
                        selectedProductId: selectedProductId || undefined,
                        selectedCategory: selectedCategory,
                        onCategoryChange: handleCategoryChange,
                        sortBy: sortBy,
                        onSortByChange: setSortBy,
                        onHeaderDockChange: setIsHeaderDocked,
                        // Só a cliente logada vê o aviso do pedido aguardando pagamento.
                        userId: user?.id,
                        isActive: currentView === "home",
                      }}
                    />
                  </DeferredTabContent>
                </LocalErrorBoundary>
              </TabWrapper>

              <TabWrapper
                active={currentView === "favorites"}
                isTransitionSupported={isTransitionSupported}
                index={1}
                activeIndex={activeTabIdx}
              >
                <LocalErrorBoundary
                  variante="cliente"
                  telaAtiva={currentView === "favorites"}
                >
                  <DeferredTabContent active={currentView === "favorites"}>
                    <PreloadedOrLazy
                      component={FavoritesView}
                      props={{
                        key: user?.id
                          ? `favorites-${user.id}`
                          : "favorites-guest",
                        favorites: favorites,
                        loading: favoritesLoading,
                        onToggleFavorite: handleToggleFavorite,
                        onProductClick: handleProductClick,
                        onNavigate: handleNavigate,
                        onAddToCart: handleAddToCart,
                        selectedProductId: selectedProductId || undefined,
                        isActive: currentView === "favorites",
                      }}
                    />
                  </DeferredTabContent>
                </LocalErrorBoundary>
              </TabWrapper>

              <TabWrapper
                active={currentView === "cart" || currentView === "orders"}
                containerProprio
                isTransitionSupported={isTransitionSupported}
                index={2}
                activeIndex={activeTabIdx}
              >
                <LocalErrorBoundary
                  variante="cliente"
                  telaAtiva={currentView === "cart" || currentView === "orders"}
                >
                  <DeferredTabContent
                    active={currentView === "cart" || currentView === "orders"}
                  >
                    <PreloadedOrLazy
                      component={CartView}
                      props={{
                        key: user?.id
                          ? `cart-orders-${user.id}`
                          : "cart-orders-guest",
                        onNavigate: handleNavigate,
                        onAddToCart: handleAddToCart,
                        initialTab:
                          currentView === "orders" ? "orders" : "cart",
                        isActive:
                          currentView === "cart" || currentView === "orders",
                      }}
                    />
                  </DeferredTabContent>
                </LocalErrorBoundary>
              </TabWrapper>

              <TabWrapper
                active={currentView === "profile"}
                isTransitionSupported={isTransitionSupported}
                index={3}
                activeIndex={activeTabIdx}
              >
                <LocalErrorBoundary
                  variante="cliente"
                  telaAtiva={currentView === "profile"}
                >
                  <DeferredTabContent active={currentView === "profile"}>
                    <PreloadedOrLazy
                      component={ProfileView}
                      props={{
                        key: user?.id ? `profile-${user.id}` : "profile-guest",
                        onNavigate: handleNavigate,
                        isActive: currentView === "profile",
                        onRetomarPagamento: handleRetomarPagamentoDoPerfil,
                      }}
                    />
                  </DeferredTabContent>
                </LocalErrorBoundary>
              </TabWrapper>
            </MainTabsMotionShell>
          </React.Suspense>
        )}

        {/* Secondary Views (Rendered on demand with View Transitions or Framer Motion) */}
        {isTransitionSupported ? (
          !isMainTab && (
            <div
              className="flex min-h-full w-full flex-1 flex-col !outline-none focus:!outline-none [&>*]:shrink-0"
              style={{ viewTransitionName: "main-content" }}
            >
              <PaginaDoComputador
                containerProprio={["product-detail", "search"].includes(
                  currentView,
                )}
              >
                <LocalErrorBoundary
                  key={chaveDaTelaSecundaria}
                  variante="cliente"
                  telaAtiva={!isMainTab}
                >
                  {renderCustomerSecondaryView()}
                </LocalErrorBoundary>
              </PaginaDoComputador>
            </div>
          )
        ) : (
          <React.Suspense fallback={null}>
            <SecondaryViewMotionShell
              active={!isMainTab}
              viewKey={currentView}
              direction={navigationDirection}
              transitionScroll={transitionScroll}
              duration={getFramerMotionDuration()}
            >
              <PaginaDoComputador
                containerProprio={["product-detail", "search"].includes(
                  currentView,
                )}
              >
                <LocalErrorBoundary
                  key={chaveDaTelaSecundaria}
                  variante="cliente"
                  telaAtiva={!isMainTab}
                >
                  {renderCustomerSecondaryView()}
                </LocalErrorBoundary>
              </PaginaDoComputador>
            </SecondaryViewMotionShell>
          </React.Suspense>
        )}
      </div>
    );
  };

  // Admin views rendering has been moved to src/components/layouts/AdminArea.tsx for strict code separation.

  // renderView has been extracted to AdminArea.tsx to ensure layouts are only parsed post-verification.
  const mostrarVoltarCliente =
    currentView !== "home" &&
    currentView !== "favorites" &&
    currentView !== "cart" &&
    currentView !== "orders" &&
    currentView !== "profile" &&
    currentView !== "auth" &&
    currentView !== "login";

  return (
    // Laterais da área segura: com o aparelho deitado o entalhe/ilha do iPhone
    // fica na esquerda ou na direita (index.html usa viewport-fit=cover). Em
    // retrato o env() vale 0 — nada muda. A barra de baixo é `fixed` e leva a
    // regra dela em index.css.
    <div className="flex size-full h-dvh min-h-dvh flex-col overflow-hidden bg-background pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] text-foreground">
      {/* Skip link (B6 da a11y onda 3): primeiro focável do app. Invisível
          até ganhar foco (sr-only); Tab uma vez + Enter leva direto para o
          <main>, sem passar pelo cabeçalho inteiro. z-[100000] fica acima
          da barra de progresso (z-[99999]) e do Header (z-[100]). */}
      {/* biome-ignore lint/a11y/useValidAnchor: skip link é LINK por convenção (WCAG G1, leitor de tela anuncia "link"); o onClick cancela a navegação porque o hash dispararia popstate, que este App trata como Voltar (laudo Opus do PR #455) */}
      <a
        href="#conteudo"
        onClick={(e) => {
          // Foco por JS, sem navegar: o hash dispararia popstate e o app trata
          // popstate como "Voltar" (backOverrideRef no checkout; diálogo de
          // descarte no admin com formulário sujo). Laudo Opus do PR #455.
          e.preventDefault();
          (
            mainRef.current?.querySelector<HTMLElement>(
              "#conteudo-do-painel",
            ) ?? mainRef.current
          )?.focus();
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100000] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-zinc-900 focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-zinc-900"
      >
        Pular para o conteúdo
      </a>
      <div role="status" aria-live="polite" className="sr-only">
        {NOME_DA_TELA.get(currentView) ?? ""}
      </div>
      <AppBadgeSynchronizer />
      <CarrinhoAtual
        aoMudar={guardarCarrinhoAtual}
        aoRegistrarReleitura={guardarIrAoCarrinhoRelido}
      />
      {/* Barra de rota SOB DEMANDA: o Suspense só monta depois que a
          primeira navegação pedir a barra (barraDeRotaJaPedida), para não
          pedir o chunk das animações no boot por conta própria (F1). Depois
          disso ele fica montado — só `active` muda — para o AnimatePresence
          poder tocar o exit quando isRouteLoading volta a false (achado do
          laudo Claude do PR #427, 04/09/2026: com `isRouteLoading &&` puro
          o Suspense desmontava junto e o exit nunca rodava). */}
      {(isRouteLoading || barraDeRotaJaPedida) && (
        <React.Suspense fallback={null}>
          <RouteLoadingProgress active={isRouteLoading} />
        </React.Suspense>
      )}
      {!currentView.startsWith("admin") && !emManutencaoDoCliente && (
        // Componente (não div literal): é este elemento o stacking context
        // que compete na raiz contra o sheet portalado no body — o degrau
        // transitório do toast mora nele (ver BarraSuperiorCliente.tsx).
        <BarraSuperiorCliente>
          {/* Fallback com a GEOMETRIA do header (safe-area + 52px + borda):
              sem isto o <main> sobe ~53px e volta quando o chunk chega —
              salto de layout no topo, onde o olho está (achado b2 do laudo
              Claude de 04/09). */}
          <React.Suspense
            fallback={
              <header
                className="relative inset-x-0 top-0 flex-shrink-0 border-b border-transparent bg-white"
                style={{ paddingTop: "var(--safe-area-top)" }}
              >
                <div className="h-[var(--header-height)]" />
              </header>
            }
          >
            <CabecalhoCliente
              showBackButton={mostrarVoltarCliente}
              onBack={handleBack}
              currentView={currentView}
              onNavigate={handleNavigate}
              searchQuery={searchQuery}
              onSearch={handleSearch}
              selectedCategory={selectedCategory}
              onCategorySelect={handleSearchCategorySelect}
              onCategoryChange={(category) => {
                handleCategoryChange(category);
                if (currentView !== "home") void handleNavigate("home");
              }}
              onOpenNotifications={handleOpenNotifications}
              hideSearch={["address-form", "checkout"].includes(currentView)}
            >
              <Header
                onNavigate={handleNavigate}
                showBackButton={
                  mostrarVoltarCliente && currentView !== "search"
                }
                onBack={handleBack}
                onOpenNotifications={handleOpenNotifications}
                // "checkout" some daqui: a busca navega para product-detail
                // (alçapão) e o formulário do checkout convidado só persiste o
                // CEP — sair da tela apaga nome, WhatsApp, rua, número e
                // complemento já digitados. Em "search" no celular, a própria
                // SearchView já desenha Voltar e campo de busca (lg:hidden).
                hideSearch={["address-form", "checkout", "search"].includes(
                  currentView,
                )}
                searchQuery={searchQuery}
                onSearch={handleSearch}
                onCategorySelect={handleSearchCategorySelect}
                scrollProgress={scrollProgress}
              />
            </CabecalhoCliente>
          </React.Suspense>
        </BarraSuperiorCliente>
      )}

      <main
        id="conteudo"
        ref={mainRef}
        onScroll={handleScroll}
        tabIndex={-1}
        className={cn(
          "relative flex-1 flex flex-col overflow-x-hidden [-webkit-overflow-scrolling:touch] focus:outline-none",
          currentView.startsWith("admin")
            ? "h-full pt-0 overflow-y-hidden"
            : isMainTab
              ? "overflow-y-hidden"
              : "overflow-y-auto gpu-accelerated",
        )}
      >
        {/* Scroll Sentinel for header visual transitions */}
        <div
          ref={scrollSentinelRef}
          style={{
            position: "absolute",
            top: "20px",
            left: 0,
            width: "1px",
            height: "1px",
            pointerEvents: "none",
            opacity: 0,
          }}
        />

        {/* Dynamic transition spacer to prevent scroll clamping */}
        {transitionSpacerHeight > 0 && (
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "1px",
              height: `${transitionSpacerHeight}px`,
              pointerEvents: "none",
              visibility: "hidden",
            }}
          />
        )}

        {currentView.startsWith("admin") && currentView !== "admin-login" ? (
          <div key="admin-layout" className="h-full pt-0">
            <React.Suspense fallback={<AdminRouteLoading />}>
              {isAdmin ? (
                <AdminArea
                  currentView={currentView}
                  onNavigate={handleNavigate}
                  selectedProductId={selectedProductId}
                  setIsAdminDirty={setIsAdminDirty}
                  setPublicacaoDeProdutoEmAndamento={
                    setPublicacaoDeProdutoEmAndamento
                  }
                  setRascunhoDePedidoPendente={setRascunhoDePedidoPendente}
                  setBackOverride={setBackOverride}
                  handleAdminUserDetailBack={handleAdminUserDetailBack}
                  backOverride={backOverride}
                  isTransitionSupported={isTransitionSupported}
                  userId={user?.id}
                  descarteDaTela={descarteDaTela}
                  fallback={<AdminRouteLoading />}
                />
              ) : (
                <AdminAccessDenied onNavigate={handleNavigate} />
              )}
            </React.Suspense>
          </div>
        ) : (
          <React.Suspense fallback={<ViewLoadingFallback />}>
            {renderCustomerContent()}
          </React.Suspense>
        )}
      </main>

      {currentView === "home" && !isKeyboardOpen && !emManutencaoDoCliente && (
        <React.Suspense fallback={null}>
          <CartReminder
            onAction={() => handleNavigate("cart")}
            docked={isHeaderDocked && !conviteVisivel}
          />
        </React.Suspense>
      )}

      {!currentView.startsWith("admin") &&
        !isKeyboardOpen &&
        !emManutencaoDoCliente && (
          <>
            <React.Suspense fallback={null}>
              <PushNotificationBanner
                currentView={currentView}
                isKeyboardOpen={isKeyboardOpen}
                onVisibleChange={setConviteVisivel}
              />
            </React.Suspense>
            {/* Fallback com a GEOMETRIA da barra (fixed bottom + 64px +
                safe-area + fundo, e as mesmas classes md: da barra real,
                para o desktop não ver a faixa virar pílula): a barra é
                fixed e não salta, mas sem reserva o toque no lugar do
                carrinho cedia no card por baixo durante a janela do chunk
                (achado b3 do laudo). As classes são cópia literal do
                <nav> de BottomNav.tsx — se ele mudar, este fallback muda. */}
            <React.Suspense
              fallback={
                <nav
                  aria-label="Navegação principal"
                  className="pb-safe fixed inset-x-0 bottom-0 z-[120] flex-shrink-0 border-t border-zinc-100 bg-white/95 shadow-sm backdrop-blur-xl md:bottom-6 md:left-1/2 md:right-auto md:w-full md:max-w-md md:-translate-x-1/2 md:rounded-2xl md:border md:border-zinc-200 md:shadow-md lg:hidden"
                >
                  <div className="h-[64px]" />
                </nav>
              }
            >
              <BottomNav
                currentView={currentView}
                onNavigate={handleNavigate}
              />
            </React.Suspense>
          </>
        )}

      <AlertDialog
        open={!!pendingNavigation}
        onOpenChange={(open) => {
          if (!open) {
            avisoDeSaidaAbertoRef.current = false;
            setPendingNavigation(null);
          }
        }}
      >
        {/* Camada 130, a das perguntas do painel: no z-50 padrão o aviso abria
            ATRÁS de uma folha aberta (FolhaDoPainel, z-100), invisível. */}
        <AlertDialogContent
          overlayClassName="z-[130]"
          className="z-[130] max-w-md rounded-[2rem] border border-white/10 bg-zinc-950 shadow-2xl"
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
              <span className="size-1.5 animate-pulse rounded-full bg-red-500" />
              {publicacaoDeProdutoEmAndamento
                ? "Publicação em andamento"
                : "Alterações Não Salvas"}
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-2 text-xs leading-relaxed text-zinc-400">
              {publicacaoDeProdutoEmAndamento
                ? "Aguarde a publicação terminar para sair desta tela."
                : "Você tem modificações pendentes que serão perdidas permanentemente se você sair desta tela. Deseja sair mesmo assim?"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-6 flex justify-end gap-3">
            <AlertDialogCancel className="rounded-xl border-white/5 bg-zinc-900 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-zinc-400 hover:bg-zinc-800 hover:text-white">
              Permanecer
            </AlertDialogCancel>
            {!publicacaoDeProdutoEmAndamento && (
              <AlertDialogAction
                onClick={() => {
                  if (
                    !pendingNavigation ||
                    descarteConsumidoRef.current === pendingNavigation
                  ) {
                    return;
                  }
                  descarteConsumidoRef.current = pendingNavigation;
                  setIsAdminDirty(false);
                  // A tela que ela está deixando (a atual, que o aviso segurou)
                  // pode ficar montada por baixo: manda-a de volta ao salvo.
                  setDescarteDaTela((antes) =>
                    new Map(antes).set(
                      currentView,
                      (antes.get(currentView) ?? 0) + 1,
                    ),
                  );
                  // "Descartar" é descartar: o rascunho do produto (ou banner) que ela
                  // está deixando sai do aparelho, senão voltaria como "Restaurar?".
                  if (currentView === "admin-product-form") {
                    descartarRascunhoDoProduto(
                      user?.id,
                      selectedProductId || undefined,
                    );
                  } else if (currentView === "admin-banners") {
                    descartarRascunhoDoBanner(user?.id);
                  }
                  // O mesmo para os textos longos com rascunho: a descrição de
                  // Minha loja (e o apelido Atendimento) e, em Ajustes, a política.
                  if (
                    currentView === "admin-about-store" ||
                    currentView === "admin-whatsapp-config"
                  ) {
                    descartarRascunhoDeTexto("sobre-a-loja", user?.id);
                  } else if (currentView === "admin-settings") {
                    descartarRascunhoDeTexto("politica-de-devolucao", user?.id);
                  }
                  bloquearSaidaDoFormularioRef.current = false;
                  if (pendingNavigation.viaPopstate) {
                    // A guarda já empurrou a entrada do formulário por cima do
                    // destino em que o navegador pousou: um Voltar de verdade a
                    // consome e o `popstate` normal leva à tela (lida da URL).
                    globalThis.history.back();
                  } else {
                    handleNavigate(
                      pendingNavigation.view,
                      pendingNavigation.id,
                      true,
                      pendingNavigation.category !== undefined
                        ? { category: pendingNavigation.category }
                        : undefined,
                    );
                  }
                  avisoDeSaidaAbertoRef.current = false;
                  setPendingNavigation(null);
                }}
                className="rounded-xl bg-red-500 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-black hover:bg-red-600"
              >
                Descartar e Sair
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* UpdateNotification-138 + T51-03: importado estaticamente (sem
          framer-motion e retorna null) para registrar o SW desde o 1º boot e
          entrar no núcleo do precache; recebe o mesmo sinal de dirty que arma
          o beforeunload acima — não instala com formulário do admin sujo. */}
      <PWAUpdateManager
        currentView={currentView}
        adminDirty={painelAdminMontado && isAdminDirty}
      />
      <Toaster />
    </div>
  );
};
