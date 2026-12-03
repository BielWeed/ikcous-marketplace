// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  qaActiveValues: [] as Array<boolean | undefined>,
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
  function AnimatePresence({ children }: { readonly children?: unknown }) {
    return React.createElement(
      React.Fragment,
      null,
      children as React.ReactNode,
    );
  }
  return { motion, AnimatePresence, useReducedMotion: () => true };
});

vi.mock("@/components/layouts/AdminLayout", () => ({
  AdminLayout: ({ children }: { readonly children?: React.ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("@/views/admin/AdminQAView", async () => {
  const React = await import("react");
  function AdminQAView({ active }: { readonly active?: boolean }) {
    React.useEffect(() => {
      h.qaActiveValues.push(active);
    }, [active]);
    return <div data-testid="qa-view" data-active={String(active)} />;
  }
  return { AdminQAView };
});

vi.mock("@/views/admin/AdminOrdersView", () => ({
  AdminOrdersView: () => <div data-testid="orders-view" />,
}));

import { AdminArea } from "@/components/layouts/AdminArea";
import type { View } from "@/types";

describe("AdminArea — active dinâmico para case admin-qa", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    h.qaActiveValues = [];
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function renderizar(currentView: View) {
    await act(async () => {
      raiz.render(
        <AdminArea
          currentView={currentView}
          onNavigate={vi.fn()}
          selectedProductId={null}
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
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

  it("monta AdminQAView com active=true em admin-qa e desmonta ao trocar de view", async () => {
    await renderizar("admin-qa");
    expect(h.qaActiveValues).toEqual([true]);
    expect(hospedeiro.querySelector('[data-testid="qa-view"]')).not.toBeNull();

    await renderizar("admin-orders");
    expect(hospedeiro.querySelector('[data-testid="qa-view"]')).toBeNull();
  });

  it('case "admin-qa" usa active: currentView === "admin-qa" em vez de active: true fixo', () => {
    const fonte = readFileSync("src/components/layouts/AdminArea.tsx", "utf8");
    const trecho = fonte.match(
      /case\s+"admin-qa":[\s\S]*?case\s+"admin-user-detail":/,
    )?.[0];
    expect(trecho).toBeDefined();
    expect(trecho).toContain('active: currentView === "admin-qa"');
    expect(trecho).not.toMatch(/\bactive:\s*true\b/);
  });
});
