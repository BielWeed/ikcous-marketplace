import { AdminLayout } from "@/components/layouts/AdminLayout";
import { LocalErrorBoundary } from "@/components/ui/custom/LocalErrorBoundary";
import { NOMES_DO_PAINEL, type TelaDoPainel } from "@/config/nomes-do-painel";
import { useDeferredRender } from "@/hooks/useDeferredRender";
import { cn } from "@/lib/utils";
import { uuidDeUsuarioValido } from "@/lib/uuid-valido";
import type { View } from "@/types";
import { PreloadedOrLazy, lazyWithPreload } from "@/utils/lazyWithPreload";
import { AnimatePresence, motion } from "framer-motion";
import React, { useState, useEffect, useLayoutEffect } from "react";

// --- LAZY LOADED ADMIN VIEWS ---
const AdminDashboard = lazyWithPreload(() =>
  import("@/views/admin/AdminDashboardView").then((m) => ({
    default: m.AdminDashboardView,
  })),
);
const AdminProducts = lazyWithPreload(() =>
  import("@/views/admin/AdminProductsView").then((m) => ({
    default: m.AdminProductsView,
  })),
);
const AdminProductForm = lazyWithPreload(() =>
  import("@/views/admin/AdminProductFormView").then((m) => ({
    default: m.AdminProductFormView,
  })),
);
const AdminOrders = lazyWithPreload(() =>
  import("@/views/admin/AdminOrdersView").then((m) => ({
    default: m.AdminOrdersView,
  })),
);
const AdminPdv = lazyWithPreload(() =>
  import("@/views/admin/AdminPdvView").then((m) => ({
    default: m.AdminPdvView,
  })),
);
const AdminCrm = lazyWithPreload(() =>
  import("@/views/admin/AdminCrmView").then((m) => ({
    default: m.AdminCrmView,
  })),
);
const AdminFinanceiro = lazyWithPreload(() =>
  import("@/views/admin/AdminFinanceiroView").then((m) => ({
    default: m.AdminFinanceiroView,
  })),
);
const AdminDevolucoes = lazyWithPreload(() =>
  import("@/views/admin/AdminDevolucoesView").then((m) => ({
    default: m.AdminDevolucoesView,
  })),
);
// Central de Fornecedores (E1): a tela só é baixada quando a lojista a abre.
const AdminFornecedores = lazyWithPreload(() =>
  import("@/views/admin/AdminFornecedoresView").then((m) => ({
    default: m.AdminFornecedoresView,
  })),
);
const AdminCoupons = lazyWithPreload(() =>
  import("@/views/admin/AdminCouponsView").then((m) => ({
    default: m.AdminCouponsView,
  })),
);
const AdminCouponForm = lazyWithPreload(() =>
  import("@/views/admin/AdminCouponFormView").then((m) => ({
    default: m.AdminCouponFormView,
  })),
);
const AdminBanners = lazyWithPreload(() =>
  import("@/views/admin/AdminBannersView").then((m) => ({
    default: m.AdminBannersView,
  })),
);
const AdminFreeShippingCard = lazyWithPreload(() =>
  import("@/views/admin/AdminFreeShippingCardView").then((m) => ({
    default: m.AdminFreeShippingCardView,
  })),
);
const AdminAppColor = lazyWithPreload(() =>
  import("@/views/admin/AdminAppColorView").then((m) => ({
    default: m.AdminAppColorView,
  })),
);
const AdminCarousels = lazyWithPreload(() =>
  import("@/views/admin/AdminCarouselsView").then((m) => ({
    default: m.AdminCarouselsView,
  })),
);
const AdminShipping = lazyWithPreload(() =>
  import("@/views/admin/AdminShippingView").then((m) => ({
    default: m.AdminShippingView,
  })),
);
const AdminShippingNational = lazyWithPreload(() =>
  import("@/views/admin/AdminShippingNationalView").then((m) => ({
    default: m.AdminShippingNationalView,
  })),
);
const AdminSettings = lazyWithPreload(() =>
  import("@/views/admin/AdminSettingsView").then((m) => ({
    default: m.AdminSettingsView,
  })),
);
const AdminReviews = lazyWithPreload(() =>
  import("@/views/admin/AdminReviewsView").then((m) => ({
    default: m.AdminReviewsView,
  })),
);
const AdminAboutStore = lazyWithPreload(() =>
  import("@/views/admin/AdminAboutStoreView").then((m) => ({
    default: m.AdminAboutStoreView,
  })),
);
const AdminQA = lazyWithPreload(() =>
  import("@/views/admin/AdminQAView").then((m) => ({ default: m.AdminQAView })),
);
const AdminCustomers = lazyWithPreload(() =>
  import("@/views/admin/AdminCustomersView").then((m) => ({
    default: m.AdminCustomersView,
  })),
);
const AdminUserDetail = lazyWithPreload(() =>
  import("@/views/admin/AdminUserDetailView").then((m) => ({
    default: m.AdminUserDetailView,
  })),
);
const AdminPush = lazyWithPreload(() =>
  import("@/views/admin/AdminPushView").then((m) => ({
    default: m.AdminPushView,
  })),
);

const AdminNotifications = lazyWithPreload(() =>
  import("@/views/admin/AdminNotificationsView").then((m) => ({
    default: m.AdminNotificationsView,
  })),
);

const SEM_DESCARTES: ReadonlyMap<View, number> = new Map();

function criarControladorDeOwnership(
  viewInicial: View,
  setBackInicial: (fn: (() => void) | null) => void,
  setDirtyInicial: (dirty: boolean) => void,
) {
  let viewAtual = viewInicial;
  let donoBack: View | null = null;
  let donoDirty: View | null = null;
  let setBack = setBackInicial;
  let setDirty = setDirtyInicial;
  const cacheBack = new Map<View, (fn: (() => void) | null) => void>();
  const cacheDirty = new Map<View, (dirty: boolean) => void>();

  return {
    aoMudarView(
      currentView: View,
      proximoSetBack: (fn: (() => void) | null) => void,
      proximoSetDirty: (dirty: boolean) => void,
    ) {
      setBack = proximoSetBack;
      setDirty = proximoSetDirty;
      viewAtual = currentView;
      if (donoBack !== null && donoBack !== currentView) {
        donoBack = null;
        setBack(null);
      }
      if (donoDirty !== null && donoDirty !== currentView) {
        donoDirty = null;
        setDirty(false);
      }
    },
    setBackOverridePara(view: View) {
      let fn = cacheBack.get(view);
      if (!fn) {
        fn = (override) => {
          if (override === null) {
            if (donoBack === view) {
              donoBack = null;
              setBack(null);
            }
            return;
          }
          if (viewAtual !== view) return;
          donoBack = view;
          setBack(override);
        };
        cacheBack.set(view, fn);
      }
      return fn;
    },
    setDirtyPara(view: View) {
      let fn = cacheDirty.get(view);
      if (!fn) {
        fn = (dirty) => {
          if (!dirty) {
            if (donoDirty === view) {
              donoDirty = null;
              setDirty(false);
            }
            return;
          }
          if (viewAtual !== view) return;
          donoDirty = view;
          setDirty(true);
        };
        cacheDirty.set(view, fn);
      }
      return fn;
    },
  };
}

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
  readonly active: boolean;
  readonly isTransitionSupported: boolean;
  readonly children: React.ReactNode;
  readonly index?: number;
  readonly activeIndex?: number;
}

function TabWrapper({ active, children, index, activeIndex }: TabWrapperProps) {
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
        "w-full h-full overflow-y-auto overflow-x-hidden admin-scroll-container scroll-smooth absolute top-0 left-0 admin-tab-pane",
        positionClass,
        active ? "active-scroll-container" : "",
      )}
    >
      {children}
    </div>
  );
}

function nomeDaTelaDoPainel(view: string | undefined): string {
  if (view !== undefined && Object.hasOwn(NOMES_DO_PAINEL, view)) {
    return NOMES_DO_PAINEL[view as TelaDoPainel];
  }
  return "Painel";
}

export function AdminViewLoadingFallback({ view }: { readonly view?: string }) {
  const isReady = useDeferredRender(150);
  const isDashboard = view === "admin-dashboard" || view === "admin";

  if (!isReady) {
    return <div className="size-full bg-admin-bg" />;
  }

  // Nome único do painel: o mesmo do menu e do título da tela carregada.
  // Tela desconhecida (ou ainda sem `view`) cai no nome genérico.
  const title = nomeDaTelaDoPainel(view);

  if (isDashboard) {
    return (
      <div className="size-full select-none bg-admin-bg pb-28 text-white lg:pb-10">
        <div className="flex items-center justify-between gap-4 px-6 pb-2 pt-6">
          <h1 className="flex shrink-0 select-none items-center gap-3 text-2xl font-black uppercase leading-none tracking-tighter md:text-3xl">
            <span className="flex flex-nowrap items-baseline whitespace-nowrap">
              <span className="italic text-white">{title}</span>
            </span>
          </h1>
          <div className="premium-shimmer h-10 w-32 rounded-2xl" />
        </div>
        <div className="mt-6 space-y-6 px-4 sm:space-y-12">
          <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="flex h-[128px] flex-col justify-between rounded-3xl border border-admin-border bg-admin-surface bg-gradient-to-br from-zinc-900/40 to-zinc-950/80 p-5"
              >
                <div className="flex items-center gap-3">
                  <div className="premium-shimmer size-10 rounded-xl" />
                  <div className="premium-shimmer h-3 w-16 rounded" />
                </div>
                <div className="premium-shimmer h-6 w-24 rounded" />
              </div>
            ))}
          </div>
          <div className="px-0 sm:px-6">
            <div className="grid h-[220px] grid-cols-1 gap-6 md:grid-cols-2">
              <div className="premium-shimmer rounded-[2rem] border border-admin-border bg-admin-surface p-6" />
              <div className="premium-shimmer rounded-[2rem] border border-admin-border bg-admin-surface p-6" />
            </div>
          </div>
          <div className="h-[350px] rounded-[2rem] border border-admin-border bg-admin-surface p-6">
            <div className="premium-shimmer mb-6 h-6 w-48 rounded-lg" />
            <div className="premium-shimmer h-4/5 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="size-full select-none bg-admin-bg pb-28 text-white lg:pb-10">
      <div className="flex items-center justify-between gap-4 px-6 pb-2 pt-6">
        <h1 className="flex shrink-0 select-none items-center gap-3 text-2xl font-black uppercase leading-none tracking-tighter md:text-3xl">
          <span className="flex flex-nowrap items-baseline whitespace-nowrap">
            <span className="italic text-white">{title}</span>
          </span>
        </h1>
        <div className="premium-shimmer h-10 w-32 rounded-2xl" />
      </div>
      <div className="mt-6 px-6">
        <div className="h-[400px] rounded-[2rem] border border-admin-border bg-admin-surface p-6">
          <div className="premium-shimmer mb-6 h-6 w-48 rounded-lg" />
          <div className="premium-shimmer h-4/5 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}

interface AdminAreaProps {
  readonly currentView: View;
  readonly onNavigate: (
    view: View,
    id?: string,
    bypassDirtyCheck?: boolean,
  ) => void;
  readonly selectedProductId: string | null;
  readonly setIsAdminDirty: (dirty: boolean) => void;
  readonly setPublicacaoDeProdutoEmAndamento?: (pendente: boolean) => void;
  readonly setRascunhoDePedidoPendente?: (pendente: boolean) => void;
  readonly setBackOverride: (fn: (() => void) | null) => void;
  readonly handleAdminUserDetailBack: () => void;
  readonly backOverride: (() => void) | null;
  readonly isTransitionSupported: boolean;
  /** L10 — uid de quem está no painel: os rascunhos de formulário (produto)
   *  são por usuário. Ausente = a tela não lê nem grava rascunho. */
  readonly userId?: string;
  /** Contador de descartes por tela: cada "Descartar e Sair" numa tela suja
   *  soma 1 à dela. Serve de `key` das abas que continuam montadas, para
   *  voltarem ao valor salvo. Ausente = nenhum descarte. */
  readonly descarteDaTela?: ReadonlyMap<View, number>;
}

export function AdminArea({
  currentView,
  onNavigate,
  selectedProductId,
  setIsAdminDirty,
  setPublicacaoDeProdutoEmAndamento,
  setRascunhoDePedidoPendente,
  setBackOverride,
  handleAdminUserDetailBack,
  backOverride,
  isTransitionSupported,
  userId,
  descarteDaTela = SEM_DESCARTES,
}: AdminAreaProps) {
  // Ownership por View: `<AnimatePresence mode="wait">` atrasa o desmonte da
  // view secundária (220ms ou próximo frame com `duration: 0`), fazendo seu
  // cleanup rodar depois que a aba destino já assumiu `backOverride`/`dirty`.
  const [ownership] = useState(() =>
    criarControladorDeOwnership(currentView, setBackOverride, setIsAdminDirty),
  );
  useLayoutEffect(() => {
    ownership.aoMudarView(currentView, setBackOverride, setIsAdminDirty);
  }, [ownership, currentView, setBackOverride, setIsAdminDirty]);
  const setBackOverridePara = ownership.setBackOverridePara;
  const setDirtyPara = ownership.setDirtyPara;

  // A ficha é uma pausa na visita ao CRM, não uma abertura nova da tela.
  const [visitaCrm, setVisitaCrm] = useState(currentView === "admin-crm");
  useEffect(() => {
    if (currentView === "admin-crm") setVisitaCrm(true);
    else if (currentView !== "admin-user-detail") setVisitaCrm(false);
  }, [currentView]);

  const isMainTab = [
    "admin-dashboard",
    "admin",
    "admin-products",
    "admin-orders",
    "admin-customers",
    "admin-settings",
  ].includes(currentView);

  let activeTabIdx = -1;
  if (currentView === "admin" || currentView === "admin-dashboard")
    activeTabIdx = 0;
  else if (currentView === "admin-orders") activeTabIdx = 1;
  else if (currentView === "admin-products") activeTabIdx = 2;
  else if (currentView === "admin-customers") activeTabIdx = 3;
  else if (currentView === "admin-settings") activeTabIdx = 4;

  // A aba Ajustes fica montada (escondida) quando a lojista vai para outra aba,
  // com os formulários dela de pé. "Descartar e Sair" no aviso de alterações
  // não salvas conta um descarte para esta tela (`descarteDaTela`); a chave
  // nova remonta SÓ o conteúdo dela, que relê o valor salvo — as outras abas
  // montadas (Pedidos, Produtos, Clientes) não são tocadas. Mora num lugar só
  // porque os dois ramos abaixo (com e sem View Transitions) a repetiam igual.
  // Só Ajustes entra aqui: é a única aba montada que avisa de pendência (as
  // telas de formulário/PDV/etc. são desmontadas ao sair, e já voltam limpas).
  const abaDeAjustes = (
    <TabWrapper
      active={currentView === "admin-settings"}
      isTransitionSupported={isTransitionSupported}
      index={4}
      activeIndex={activeTabIdx}
    >
      <LocalErrorBoundary telaAtiva={currentView === "admin-settings"}>
        <DeferredTabContent active={currentView === "admin-settings"}>
          <PreloadedOrLazy
            key={descarteDaTela.get("admin-settings") ?? 0}
            component={AdminSettings}
            props={{
              onNavigate: onNavigate,
              active: currentView === "admin-settings",
              grupoInicial: selectedProductId,
              onSetDirty: setDirtyPara("admin-settings"),
            }}
          />
        </DeferredTabContent>
      </LocalErrorBoundary>
    </TabWrapper>
  );

  const renderAdminContent = () => {
    return (
      <div className="admin-area relative size-full overflow-hidden">
        {/* Main Tabs Container */}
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
              active={
                currentView === "admin-dashboard" || currentView === "admin"
              }
              isTransitionSupported={isTransitionSupported}
              index={0}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary
                telaAtiva={
                  currentView === "admin-dashboard" || currentView === "admin"
                }
              >
                <DeferredTabContent
                  active={
                    currentView === "admin-dashboard" || currentView === "admin"
                  }
                >
                  <PreloadedOrLazy
                    component={AdminDashboard}
                    props={{
                      onNavigate: onNavigate,
                      active:
                        currentView === "admin-dashboard" ||
                        currentView === "admin",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            <TabWrapper
              active={currentView === "admin-products"}
              isTransitionSupported={isTransitionSupported}
              index={2}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary telaAtiva={currentView === "admin-products"}>
                <DeferredTabContent active={currentView === "admin-products"}>
                  <PreloadedOrLazy
                    component={AdminProducts}
                    props={{
                      onNavigate: onNavigate,
                      active: currentView === "admin-products",
                      // `onNavigate("admin-products", "sem-custo")`: o id é a visão.
                      visaoInicial: selectedProductId,
                      onSetDirty: setDirtyPara("admin-products"),
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            <TabWrapper
              active={currentView === "admin-orders"}
              isTransitionSupported={isTransitionSupported}
              index={1}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary telaAtiva={currentView === "admin-orders"}>
                <DeferredTabContent active={currentView === "admin-orders"}>
                  <PreloadedOrLazy
                    component={AdminOrders}
                    props={{
                      onNavigate: onNavigate,
                      active: currentView === "admin-orders",
                      selectedOrderId: selectedProductId,
                      onSetBackOverride: setBackOverridePara("admin-orders"),
                      setRascunhoDePedidoPendente,
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            <TabWrapper
              active={currentView === "admin-customers"}
              isTransitionSupported={isTransitionSupported}
              index={3}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary telaAtiva={currentView === "admin-customers"}>
                <DeferredTabContent active={currentView === "admin-customers"}>
                  <PreloadedOrLazy
                    component={AdminCustomers}
                    props={{
                      onNavigate: onNavigate,
                      active: currentView === "admin-customers",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            {abaDeAjustes}
          </div>
        ) : (
          <motion.div
            className="absolute left-0 top-0 size-full overflow-hidden"
            initial={false}
            animate={
              isMainTab
                ? {
                    opacity: 1,
                    y: 0,
                    pointerEvents: "auto",
                    visibility: "visible",
                  }
                : {
                    opacity: 0,
                    y: -8,
                    pointerEvents: "none",
                    transitionEnd: { visibility: "hidden" },
                  }
            }
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <TabWrapper
              active={
                currentView === "admin-dashboard" || currentView === "admin"
              }
              isTransitionSupported={isTransitionSupported}
              index={0}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary
                telaAtiva={
                  currentView === "admin-dashboard" || currentView === "admin"
                }
              >
                <DeferredTabContent
                  active={
                    currentView === "admin-dashboard" || currentView === "admin"
                  }
                >
                  <PreloadedOrLazy
                    component={AdminDashboard}
                    props={{
                      onNavigate: onNavigate,
                      active:
                        currentView === "admin-dashboard" ||
                        currentView === "admin",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            <TabWrapper
              active={currentView === "admin-products"}
              isTransitionSupported={isTransitionSupported}
              index={2}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary telaAtiva={currentView === "admin-products"}>
                <DeferredTabContent active={currentView === "admin-products"}>
                  <PreloadedOrLazy
                    component={AdminProducts}
                    props={{
                      onNavigate: onNavigate,
                      active: currentView === "admin-products",
                      // Igual ao ramo com View Transitions: sem isto o cartão
                      // "estoque baixo" abria a lista inteira, sem filtro.
                      visaoInicial: selectedProductId,
                      onSetDirty: setDirtyPara("admin-products"),
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            <TabWrapper
              active={currentView === "admin-orders"}
              isTransitionSupported={isTransitionSupported}
              index={1}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary telaAtiva={currentView === "admin-orders"}>
                <DeferredTabContent active={currentView === "admin-orders"}>
                  <PreloadedOrLazy
                    component={AdminOrders}
                    props={{
                      onNavigate: onNavigate,
                      active: currentView === "admin-orders",
                      selectedOrderId: selectedProductId,
                      onSetBackOverride: setBackOverridePara("admin-orders"),
                      setRascunhoDePedidoPendente,
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            <TabWrapper
              active={currentView === "admin-customers"}
              isTransitionSupported={isTransitionSupported}
              index={3}
              activeIndex={activeTabIdx}
            >
              <LocalErrorBoundary telaAtiva={currentView === "admin-customers"}>
                <DeferredTabContent active={currentView === "admin-customers"}>
                  <PreloadedOrLazy
                    component={AdminCustomers}
                    props={{
                      onNavigate: onNavigate,
                      active: currentView === "admin-customers",
                    }}
                  />
                </DeferredTabContent>
              </LocalErrorBoundary>
            </TabWrapper>
            {abaDeAjustes}
          </motion.div>
        )}

        {(currentView === "admin-crm" ||
          (visitaCrm && currentView === "admin-user-detail")) && (
          <div
            hidden={currentView !== "admin-crm"}
            className={cn(
              "admin-scroll-container absolute left-0 top-0 size-full overflow-y-auto scroll-smooth",
              currentView === "admin-crm"
                ? "active-scroll-container"
                : "hidden",
            )}
          >
            <LocalErrorBoundary
              key="admin-crm"
              telaAtiva={currentView === "admin-crm"}
            >
              <PreloadedOrLazy
                component={AdminCrm}
                props={{ onNavigate, active: currentView === "admin-crm" }}
              />
            </LocalErrorBoundary>
          </div>
        )}

        {/* Secondary Views */}
        <AnimatePresence mode="wait">
          {!isMainTab && currentView !== "admin-crm" && (
            <motion.div
              key={currentView}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: isTransitionSupported ? 0 : 0.22,
                ease: [0.16, 1, 0.3, 1],
              }}
              className="admin-scroll-container active-scroll-container absolute left-0 top-0 size-full overflow-y-auto scroll-smooth"
            >
              {(() => {
                switch (currentView) {
                  case "admin-product-form":
                    return (
                      <LocalErrorBoundary key="admin-product-form">
                        <PreloadedOrLazy
                          component={AdminProductForm}
                          props={{
                            productId: selectedProductId || undefined,
                            onNavigate: onNavigate,
                            onSetDirty: setDirtyPara("admin-product-form"),
                            onSetPublicacaoEmAndamento:
                              setPublicacaoDeProdutoEmAndamento,
                            onSetBackOverride:
                              setBackOverridePara("admin-product-form"),
                            userId,
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-fornecedores":
                    return (
                      <LocalErrorBoundary key="admin-fornecedores">
                        <PreloadedOrLazy
                          component={AdminFornecedores}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-fornecedores",
                            onSetDirty: setDirtyPara("admin-fornecedores"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-coupons":
                    return (
                      <LocalErrorBoundary key="admin-coupons">
                        <PreloadedOrLazy
                          component={AdminCoupons}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-coupons",
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-coupon-form":
                    return (
                      <LocalErrorBoundary key="admin-coupon-form">
                        <PreloadedOrLazy
                          component={AdminCouponForm}
                          props={{
                            couponId: selectedProductId || undefined,
                            onNavigate: onNavigate,
                            onSetDirty: setDirtyPara("admin-coupon-form"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-pdv":
                    return (
                      <LocalErrorBoundary key="admin-pdv">
                        <PreloadedOrLazy
                          component={AdminPdv}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-pdv",
                            onSetDirty: setDirtyPara("admin-pdv"),
                            onSetBackOverride: setBackOverridePara("admin-pdv"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-financeiro":
                    return (
                      <LocalErrorBoundary key="admin-financeiro">
                        <PreloadedOrLazy
                          component={AdminFinanceiro}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-financeiro",
                            // `onNavigate("admin-financeiro", "caixa")`: o id é a aba.
                            abaInicial: selectedProductId,
                            onSetDirty: setDirtyPara("admin-financeiro"),
                            onSetBackOverride:
                              setBackOverridePara("admin-financeiro"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-devolucoes":
                    return (
                      <LocalErrorBoundary key="admin-devolucoes">
                        <PreloadedOrLazy
                          component={AdminDevolucoes}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-devolucoes",
                            selectedDevolucaoId: selectedProductId,
                            onSetDirty: setDirtyPara("admin-devolucoes"),
                            onSetBackOverride:
                              setBackOverridePara("admin-devolucoes"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-banners":
                    return (
                      <LocalErrorBoundary key="admin-banners">
                        <PreloadedOrLazy
                          component={AdminBanners}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-banners",
                            onSetDirty: setDirtyPara("admin-banners"),
                            onSetBackOverride:
                              setBackOverridePara("admin-banners"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-free-shipping-card":
                    return (
                      <LocalErrorBoundary key="admin-free-shipping-card">
                        <PreloadedOrLazy
                          component={AdminFreeShippingCard}
                          props={{
                            active: currentView === "admin-free-shipping-card",
                            onSetDirty: setDirtyPara(
                              "admin-free-shipping-card",
                            ),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-app-color":
                    return (
                      <LocalErrorBoundary key="admin-app-color">
                        <PreloadedOrLazy
                          component={AdminAppColor}
                          props={{
                            onNavigate,
                            active: currentView === "admin-app-color",
                            onSetDirty: setDirtyPara("admin-app-color"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-carousels":
                    return (
                      <LocalErrorBoundary key="admin-carousels">
                        <PreloadedOrLazy
                          component={AdminCarousels}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-carousels",
                            onSetDirty: setDirtyPara("admin-carousels"),
                            onSetBackOverride:
                              setBackOverridePara("admin-carousels"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-shipping":
                    return (
                      <LocalErrorBoundary key="admin-shipping">
                        <PreloadedOrLazy
                          component={AdminShipping}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-shipping",
                            onSetDirty: setDirtyPara("admin-shipping"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-shipping-national":
                    return (
                      <LocalErrorBoundary key="admin-shipping-national">
                        <PreloadedOrLazy
                          component={AdminShippingNational}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-shipping-national",
                            onSetDirty: setDirtyPara("admin-shipping-national"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-reviews":
                    return (
                      <LocalErrorBoundary key="admin-reviews">
                        <PreloadedOrLazy
                          component={AdminReviews}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-reviews",
                            onSetDirty: setDirtyPara("admin-reviews"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-qa":
                    return (
                      <LocalErrorBoundary key="admin-qa">
                        <PreloadedOrLazy
                          component={AdminQA}
                          props={{
                            onNavigate: onNavigate,
                            active: currentView === "admin-qa",
                            onSetDirty: setDirtyPara("admin-qa"),
                            onSetBackOverride: setBackOverridePara("admin-qa"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-user-detail":
                    return (
                      <LocalErrorBoundary key="admin-user-detail">
                        <PreloadedOrLazy
                          component={AdminUserDetail}
                          props={{
                            userId: selectedProductId || "",
                            onBack: visitaCrm
                              ? () => onNavigate("admin-crm")
                              : handleAdminUserDetailBack,
                            onNavigate: onNavigate,
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-push":
                    return (
                      <LocalErrorBoundary key="admin-push">
                        <PreloadedOrLazy
                          component={AdminPush}
                          props={{
                            onNavigate: onNavigate,
                            targetUserId:
                              uuidDeUsuarioValido(selectedProductId),
                            onSetDirty: setDirtyPara("admin-push"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-notifications":
                    return (
                      <LocalErrorBoundary key="admin-notifications">
                        <PreloadedOrLazy
                          component={AdminNotifications}
                          props={{
                            onNavigate: onNavigate,
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  // APELIDO (painel simples, D11): o antigo Atendimento é o
                  // bloco Contato de Minha loja. A rota continua abrindo (link
                  // antigo, push já enviado) e cai direto no bloco.
                  case "admin-whatsapp-config":
                    return (
                      <LocalErrorBoundary key="admin-whatsapp-config">
                        <PreloadedOrLazy
                          component={AdminAboutStore}
                          props={{
                            onNavigate,
                            active: currentView === "admin-whatsapp-config",
                            onSetDirty: setDirtyPara("admin-whatsapp-config"),
                            onSetBackOverride: setBackOverridePara(
                              "admin-whatsapp-config",
                            ),
                            secaoInicial: "contato",
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  case "admin-about-store":
                    return (
                      <LocalErrorBoundary key="admin-about-store">
                        <PreloadedOrLazy
                          component={AdminAboutStore}
                          props={{
                            onNavigate,
                            active: currentView === "admin-about-store",
                            onSetDirty: setDirtyPara("admin-about-store"),
                            onSetBackOverride:
                              setBackOverridePara("admin-about-store"),
                          }}
                        />
                      </LocalErrorBoundary>
                    );
                  default:
                    return null;
                }
              })()}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  };

  return (
    <AdminLayout
      currentView={currentView}
      onNavigate={onNavigate}
      onBack={backOverride || undefined}
    >
      <React.Suspense
        fallback={<AdminViewLoadingFallback view={currentView} />}
      >
        {renderAdminContent()}
      </React.Suspense>
    </AdminLayout>
  );
}
