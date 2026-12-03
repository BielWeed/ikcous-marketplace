// @vitest-environment jsdom
//
// Peça 5 do TREM 8 (Achado 2): `<AnimatePresence mode="wait">` na AdminArea
// atrasa a desmontagem da secondary view antiga (220ms ou próximo frame com
// duration: 0). Sem ownership por View, o cleanup da view antiga dispara
// `onSetBackOverride(null)` / `onSetDirty(false)` DEPOIS que a aba destino
// já assumiu o controle, apagando o backOverride/isAdminDirty dela.
//
// Também garante identidade referencial ESTÁVEL por View para as callbacks
// `onSetBackOverride` e `onSetDirty`, evitando loop de render em views que as
// colocam em dependências de `useEffect`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  atrasarSaida: false,
  onSetBackOrders: [] as Array<unknown>,
  onSetDirtySettings: [] as Array<unknown>,
  dispararCleanupTardioBanners: null as (() => void) | null,
  sujarSettings: null as (() => void) | null,
  registrarVoltarOrders: null as ((fn: (() => void) | null) => void) | null,
}));

vi.mock("framer-motion", async () => {
  const React = await import("react");
  const PROPS_DE_ANIMACAO = new Set([
    "initial",
    "animate",
    "exit",
    "transition",
    "variants",
    "custom",
  ]);
  const criar = (tag: string) =>
    function DubleDeMotion({ children, ...resto }: Record<string, unknown>) {
      const limpo = Object.fromEntries(
        Object.entries(resto).filter(
          ([chave]) => !PROPS_DE_ANIMACAO.has(chave),
        ),
      );
      return React.createElement(tag, limpo, children as React.ReactNode);
    };
  const cache = new Map<string, unknown>();
  const motion = new Proxy({} as Record<string, unknown>, {
    get: (_alvo, tag) => {
      if (typeof tag !== "string") return undefined;
      if (!cache.has(tag)) cache.set(tag, criar(tag));
      return cache.get(tag);
    },
  });
  // Simula o comportamento real de `<AnimatePresence mode="wait">`: quando o
  // filho some, mantém o último filho montado no DOM até o fim do `exit`
  // (controlado pelo teste para ser determinístico), disparando seu cleanup
  // somente depois que a view destino já montou/ativou.
  function AnimatePresence({ children }: { readonly children?: unknown }) {
    const filhoAtual = React.Children.toArray(children as React.ReactNode)[0] as
      | React.ReactElement
      | undefined;
    const [filhoEmSaida, setFilhoEmSaida] =
      React.useState<React.ReactElement | null>(null);
    const ultimoFilhoRef = React.useRef<React.ReactElement | undefined>(
      undefined,
    );

    React.useEffect(() => {
      const anterior = ultimoFilhoRef.current;
      ultimoFilhoRef.current = filhoAtual;
      if (h.atrasarSaida && anterior && !filhoAtual) {
        setFilhoEmSaida(anterior);
        h.dispararCleanupTardioBanners = () => {
          setFilhoEmSaida(null);
        };
      } else if (filhoAtual) {
        setFilhoEmSaida(null);
      }
    }, [filhoAtual]);

    return (
      <>
        {filhoAtual ?? null}
        {!filhoAtual ? filhoEmSaida : null}
      </>
    );
  }
  return { motion, AnimatePresence, useReducedMotion: () => true };
});

vi.mock("@/components/layouts/AdminLayout", () => ({
  AdminLayout: ({ children }: { readonly children?: React.ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("@/views/admin/AdminBannersView", async () => {
  const React = await import("react");
  function AdminBannersView({
    onSetBackOverride,
    onSetDirty,
  }: {
    readonly onSetBackOverride?: (fn: (() => void) | null) => void;
    readonly onSetDirty?: (dirty: boolean) => void;
  }) {
    React.useEffect(() => {
      onSetBackOverride?.(() => () => {});
      onSetDirty?.(true);
      return () => {
        onSetBackOverride?.(null);
        onSetDirty?.(false);
      };
    }, [onSetBackOverride, onSetDirty]);
    return <div data-testid="banners-view" />;
  }
  return { AdminBannersView };
});

vi.mock("@/views/admin/AdminOrdersView", async () => {
  const React = await import("react");
  function AdminOrdersView({
    active,
    onSetBackOverride,
  }: {
    readonly active?: boolean;
    readonly onSetBackOverride?: (fn: (() => void) | null) => void;
  }) {
    React.useEffect(() => {
      h.onSetBackOrders.push(onSetBackOverride);
      h.registrarVoltarOrders = onSetBackOverride ?? null;
    });
    React.useEffect(() => {
      if (active) {
        onSetBackOverride?.(() => () => {});
      }
    }, [active, onSetBackOverride]);
    return <div data-testid="orders-view" />;
  }
  return { AdminOrdersView };
});

vi.mock("@/views/admin/AdminSettingsView", async () => {
  const React = await import("react");
  function AdminSettingsView({
    active,
    onSetDirty,
  }: {
    readonly active?: boolean;
    readonly onSetDirty?: (dirty: boolean) => void;
  }) {
    React.useEffect(() => {
      h.onSetDirtySettings.push(onSetDirty);
      h.sujarSettings = () => onSetDirty?.(true);
    });
    React.useEffect(() => {
      if (active) {
        onSetDirty?.(true);
      }
    }, [active, onSetDirty]);
    return <div data-testid="settings-view" />;
  }
  return { AdminSettingsView };
});

import { AdminArea } from "@/components/layouts/AdminArea";
import type { View } from "@/types";

describe("AdminArea: ownership por View protege backOverride e isAdminDirty durante saída do AnimatePresence", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    h.atrasarSaida = true;
    h.onSetBackOrders = [];
    h.onSetDirtySettings = [];
    h.dispararCleanupTardioBanners = null;
    h.sujarSettings = null;
    h.registrarVoltarOrders = null;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function renderizar(
    currentView: View,
    setIsAdminDirty: (dirty: boolean) => void,
    setBackOverride: (fn: (() => void) | null) => void,
    selectedProductId: string | null = null,
  ) {
    await act(async () => {
      raiz.render(
        <AdminArea
          currentView={currentView}
          onNavigate={vi.fn()}
          selectedProductId={selectedProductId}
          setIsAdminDirty={setIsAdminDirty}
          setBackOverride={setBackOverride}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={false}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }

  it("cleanup atrasado de secondary view NÃO apaga o backOverride recém-registrado da aba Pedidos", async () => {
    let backOverrideAtual: (() => void) | null = null;
    const setBackOverride = vi.fn((arg: unknown) => {
      backOverrideAtual =
        typeof arg === "function"
          ? (arg as (prev: (() => void) | null) => (() => void) | null)(
              backOverrideAtual,
            )
          : (arg as (() => void) | null);
    });
    const setIsAdminDirty = vi.fn();

    await renderizar("admin-banners", setIsAdminDirty, setBackOverride);
    expect(backOverrideAtual).toBeTypeOf("function");

    await renderizar("admin-orders", setIsAdminDirty, setBackOverride, "ped-1");
    const overrideDePedidos = backOverrideAtual;
    expect(overrideDePedidos).toBeTypeOf("function");

    // Agora a animação de saída de `admin-banners` termina e dispara o cleanup.
    await act(async () => {
      h.dispararCleanupTardioBanners?.();
    });

    expect(backOverrideAtual).toBe(overrideDePedidos);
  });

  it("cleanup atrasado de secondary view NÃO apaga o isAdminDirty recém-registrado da aba Ajustes", async () => {
    let dirtyAtual = false;
    const setIsAdminDirty = vi.fn((dirty: boolean) => {
      dirtyAtual = dirty;
    });
    const setBackOverride = vi.fn();

    await renderizar("admin-banners", setIsAdminDirty, setBackOverride);
    expect(dirtyAtual).toBe(true);

    await renderizar("admin-settings", setIsAdminDirty, setBackOverride);
    expect(dirtyAtual).toBe(true);

    // Agora a animação de saída de `admin-banners` termina e dispara o cleanup.
    await act(async () => {
      h.dispararCleanupTardioBanners?.();
    });

    expect(dirtyAtual).toBe(true);
  });

  it("as callbacks passadas às abas têm identidade referencial ESTÁVEL entre renders", async () => {
    const setIsAdminDirty = vi.fn();
    const setBackOverride = vi.fn();

    await renderizar("admin-orders", setIsAdminDirty, setBackOverride);
    await renderizar("admin-settings", setIsAdminDirty, setBackOverride);
    await renderizar("admin-orders", setIsAdminDirty, setBackOverride, "p-2");
    await renderizar(
      "admin-settings",
      setIsAdminDirty,
      setBackOverride,
      "geral",
    );

    expect(h.onSetBackOrders.length).toBeGreaterThanOrEqual(2);
    expect(new Set(h.onSetBackOrders).size).toBe(1);
    expect(h.onSetDirtySettings.length).toBeGreaterThanOrEqual(2);
    expect(new Set(h.onSetDirtySettings).size).toBe(1);
  });

  it("a própria view ativa ainda consegue limpar seu backOverride e dirty enquanto é dona", async () => {
    let backOverrideAtual: (() => void) | null = null;
    const setBackOverride = vi.fn((arg: unknown) => {
      backOverrideAtual =
        typeof arg === "function"
          ? (arg as (prev: (() => void) | null) => (() => void) | null)(
              backOverrideAtual,
            )
          : (arg as (() => void) | null);
    });
    let dirtyAtual = false;
    const setIsAdminDirty = vi.fn((dirty: boolean) => {
      dirtyAtual = dirty;
    });

    await renderizar("admin-orders", setIsAdminDirty, setBackOverride, "ped-1");
    expect(backOverrideAtual).toBeTypeOf("function");

    act(() => {
      h.registrarVoltarOrders?.(null);
    });
    expect(backOverrideAtual).toBeNull();

    await renderizar("admin-settings", setIsAdminDirty, setBackOverride);
    expect(dirtyAtual).toBe(true);
    act(() => {
      (h.onSetDirtySettings.at(-1) as (d: boolean) => void)?.(false);
    });
    expect(dirtyAtual).toBe(false);
  });
});
