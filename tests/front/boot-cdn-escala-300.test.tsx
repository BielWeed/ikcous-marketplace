// @vitest-environment jsdom
// Lote 51-B (Escala 300 — Boot & Economia Massiva de CDN Vercel + PWAUpdateGate estático):
//   - T51-06(b): index.html não declara <script type="speculationrules"> nem
//     prefetch especulativo de /version.json (Cache-Control: no-store + fetch).
//   - T51-02: App.tsx não chama prefetchAll(...) no boot; na rota "home",
//     usePredictiveNavigation evita baixar ["cart", "favorites"] na 1ª visita
//     sem SW controlador, mantendo "product-detail" (do núcleo) e liberando
//     ["cart", "favorites"] quando o SW já controla ou em navegações seguintes.
//   - T51-03: App.tsx importa PWAUpdateManager estaticamente (sem React.lazy),
//     garantindo registro do SW já no 1º boot e inclusão no precacheNucleo,
//     sem arrastar framer-motion nem módulos do painel.
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import fonteApp from "@/App.tsx?raw";
import fontePwaUpdateGate from "@/components/pwa/PWAUpdateGate.tsx?raw";
import { usePredictiveNavigation } from "@/hooks/usePredictiveNavigation";

const prefetchViewMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({
    prefetchView: prefetchViewMock,
    prefetchAll: vi.fn(),
    prefetchViewPromise: vi.fn(() => Promise.resolve()),
    prefetchImage: vi.fn(),
  }),
}));

const indexHtml = readFileSync("index.html", "utf-8");

function definirServiceWorker(
  valor: { controller: object | null } | undefined | (() => never),
) {
  if (typeof valor === "function") {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      get: valor,
    });
    return;
  }
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: valor,
  });
}

describe("Lote 51-B — T51-06(b): index.html sem speculationrules", () => {
  it('não declara <script type="speculationrules"> nem prefetch de /version.json', () => {
    expect(indexHtml).not.toMatch(/type=["']speculationrules["']/i);
    expect(indexHtml).not.toContain('"/version.json"');
    expect(indexHtml).not.toContain("'/version.json'");
  });
});

describe("Lote 51-B — T51-02: App sem prefetchAll no boot e usePredictiveNavigation econômico na 1ª visita", () => {
  let host: HTMLDivElement;
  let root: Root;
  const descritorOriginalSw = Object.getOwnPropertyDescriptor(
    navigator,
    "serviceWorker",
  );

  function Navegador({ view }: { readonly view: string }) {
    usePredictiveNavigation(view);
    return null;
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    prefetchViewMock.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    if (descritorOriginalSw) {
      Object.defineProperty(navigator, "serviceWorker", descritorOriginalSw);
    } else {
      Reflect.deleteProperty(navigator, "serviceWorker");
    }
  });

  it("App.tsx não dispara prefetchAll no boot", () => {
    expect(/prefetchAll\s*\(/.test(fonteApp)).toBe(false);
    expect(/\bprefetchAll\b/.test(fonteApp)).toBe(false);
  });

  it("1ª visita na home com serviceWorker.controller === null só aquece product-detail", async () => {
    definirServiceWorker({ controller: null });

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "product-detail",
    ]);
  });

  it("1ª visita na home sem navigator.serviceWorker (WebView/HTTP) só aquece product-detail", async () => {
    definirServiceWorker(undefined);

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "product-detail",
    ]);
  });

  it("1ª visita na home quando ler navigator.serviceWorker lança SecurityError não quebra e só aquece product-detail", async () => {
    definirServiceWorker(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "product-detail",
    ]);
  });

  it("1ª visita na home: clients.claim() antes dos 2 s não dispara cart/favorites na primeira tela", async () => {
    const sw: { controller: object | null } = { controller: null };
    definirServiceWorker(sw);

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(500);
    // Simula SW assumindo o controle via clients.claim() na 1ª visita.
    sw.controller = {};
    vi.advanceTimersByTime(1500);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "product-detail",
    ]);
  });

  it("re-renders na mesma 1ª visita em home não liberam cart/favorites", async () => {
    definirServiceWorker({ controller: null });

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "product-detail",
    ]);
  });

  it("visita seguinte com SW já controlando aquece cart, favorites e product-detail na home", async () => {
    definirServiceWorker({ controller: {} });

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "cart",
      "favorites",
      "product-detail",
    ]);
  });

  it("navegação na 1ª visita (home -> product-detail -> home) libera cart e favorites ao voltar à home", async () => {
    definirServiceWorker({ controller: null });

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);
    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "product-detail",
    ]);
    prefetchViewMock.mockClear();

    await act(async () =>
      root.render(createElement(Navegador, { view: "product-detail" })),
    );
    vi.advanceTimersByTime(2000);
    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "cart",
      "checkout",
    ]);
    prefetchViewMock.mockClear();

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);
    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "cart",
      "favorites",
      "product-detail",
    ]);
  });

  it("entrada por deep link (product-detail) e ida para home sem SW libera cart e favorites", async () => {
    definirServiceWorker({ controller: null });

    await act(async () =>
      root.render(createElement(Navegador, { view: "product-detail" })),
    );
    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock.mock.calls.map(([v]) => v)).toEqual([
      "cart",
      "favorites",
      "product-detail",
    ]);
  });

  it("desmontar antes de 2 s cancela o prefetch agendado", async () => {
    definirServiceWorker({ controller: {} });

    await act(async () =>
      root.render(createElement(Navegador, { view: "home" })),
    );
    vi.advanceTimersByTime(1000);
    await act(async () => root.unmount());
    vi.advanceTimersByTime(2000);

    expect(prefetchViewMock).not.toHaveBeenCalled();
  });
});

describe("Lote 51-B — T51-03: PWAUpdateManager importado estaticamente no App", () => {
  it("App.tsx importa PWAUpdateManager estaticamente de @/components/pwa/PWAUpdateGate (sem React.lazy)", () => {
    expect(fonteApp).toMatch(
      /import\s*\{\s*PWAUpdateManager\s*\}\s*from\s*["']@\/components\/pwa\/PWAUpdateGate["']/,
    );
    expect(fonteApp).not.toContain('import("@/components/pwa/PWAUpdateGate")');
    expect(fonteApp).not.toContain("import('@/components/pwa/PWAUpdateGate')");
  });

  it("PWAUpdateGate.tsx não importa framer-motion nem módulos do painel", () => {
    expect(fontePwaUpdateGate).not.toMatch(/framer-motion/);
    expect(fontePwaUpdateGate).not.toMatch(/\/views\/admin\//);
    expect(fontePwaUpdateGate).not.toMatch(/AdminArea/);
  });
});
