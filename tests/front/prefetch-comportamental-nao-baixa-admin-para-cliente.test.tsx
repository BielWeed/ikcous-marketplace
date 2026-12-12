// @vitest-environment jsdom
//
// `useBehavioralPrefetch` roda para todos os usuários. Se um lojista usou o
// aparelho antes, `markov_home` pode prever uma tela `admin-*` e fazer o
// próximo cliente pré-baixar chunks do painel. `App.tsx` filtra o callback
// com `podeAquecerView(view, isAdmin)` para bloquear qualquer tela cujo nome
// começa com "admin" quando `!isAdmin`.
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import fonteApp from "@/App.tsx?raw";
import { useBehavioralPrefetch } from "@/hooks/useBehavioralPrefetch";
import { podeAquecerView } from "@/hooks/usePrefetchOnHover";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarLocalStorageFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
  };
}

describe("podeAquecerView — prefetch comportamental não baixa admin para cliente", () => {
  it.each([
    "admin",
    "admin-dashboard",
    "admin-orders",
    "admin-pdv",
    "admin-login",
  ])("bloqueia %s quando isAdmin é false", (view) => {
    expect(podeAquecerView(view, false)).toBe(false);
  });

  it.each(["home", "cart", "product-detail", "checkout", "favorites"])(
    "permite %s quando isAdmin é false",
    (view) => {
      expect(podeAquecerView(view, false)).toBe(true);
    },
  );

  it.each(["admin", "admin-dashboard", "admin-orders", "home", "cart"])(
    "permite %s quando isAdmin é true",
    (view) => {
      expect(podeAquecerView(view, true)).toBe(true);
    },
  );
});

describe("useBehavioralPrefetch com a guarda de isAdmin", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let storage: ReturnType<typeof criarLocalStorageFake>;

  function Tela({
    path,
    isAdmin,
    prefetchView,
  }: {
    path: string;
    isAdmin: boolean;
    prefetchView: (view: string) => void;
  }) {
    useBehavioralPrefetch(path, (view) => {
      if (podeAquecerView(view, isAdmin)) {
        prefetchView(view);
      }
    });
    return null;
  }

  beforeEach(() => {
    storage = criarLocalStorageFake();
    vi.stubGlobal("localStorage", storage);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("cliente (!isAdmin) com histórico markov_home para admin-dashboard não pré-baixa chunk do painel", async () => {
    storage.setItem(
      "markov_home",
      JSON.stringify({ "admin-dashboard": 5, cart: 2 }),
    );
    const prefetchView = vi.fn();

    await act(async () => {
      raiz.render(
        createElement(Tela, { path: "home", isAdmin: false, prefetchView }),
      );
    });

    expect(prefetchView).not.toHaveBeenCalled();
  });

  it("cliente (!isAdmin) continua aquecendo telas públicas previstas no histórico", async () => {
    storage.setItem("markov_home", JSON.stringify({ cart: 4 }));
    const prefetchView = vi.fn();

    await act(async () => {
      raiz.render(
        createElement(Tela, { path: "home", isAdmin: false, prefetchView }),
      );
    });

    expect(prefetchView).toHaveBeenCalledExactlyOnceWith("cart");
  });

  it("lojista (isAdmin=true) aquece normalmente tela admin prevista no histórico", async () => {
    storage.setItem("markov_home", JSON.stringify({ "admin-dashboard": 5 }));
    const prefetchView = vi.fn();

    await act(async () => {
      raiz.render(
        createElement(Tela, { path: "home", isAdmin: true, prefetchView }),
      );
    });

    expect(prefetchView).toHaveBeenCalledExactlyOnceWith("admin-dashboard");
  });

  it("App.tsx passa o callback protegido por podeAquecerView(view, isAdmin) para useBehavioralPrefetch", () => {
    expect(fonteApp).not.toMatch(
      /useBehavioralPrefetch\s*\(\s*currentView\s*,\s*prefetchView\s*\)/,
    );
    expect(fonteApp).toMatch(/podeAquecerView\s*\(\s*view\s*,\s*isAdmin\s*\)/);
    expect(fonteApp).toMatch(
      /useBehavioralPrefetch\s*\(\s*currentView\s*,\s*prefetchComportamental\s*\)/,
    );
  });
});
