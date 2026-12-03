// @vitest-environment jsdom
//
// PushNotificationBanner: trava síncrona `useRef` em `handleSubscribe` evita
// chamar `subscribe()` duas vezes em dois cliques síncronos no mesmo tick.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "Loja de Teste" },
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const usePushNotificationsMock = vi.fn();
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => usePushNotificationsMock(),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import { PushNotificationBanner } from "@/components/pwa/PushNotificationBanner";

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
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

describe("PushNotificationBanner — trava síncrona contra duplo clique", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("dois cliques síncronos em 'Quero Receber!' no mesmo act chamam subscribe 1x só e falha libera para nova tentativa", async () => {
    let resolver!: (valor: unknown) => void;
    const subscribe = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolver = resolve;
          }),
      )
      .mockResolvedValueOnce({ endpoint: "https://push.example/ok" });

    usePushNotificationsMock.mockReturnValue({
      isSupported: true,
      permission: "default",
      subscription: null,
      semConta: false,
      subscribe,
      unsubscribe: vi.fn(),
    });

    act(() => {
      root.render(<PushNotificationBanner />);
    });
    act(() => {
      vi.advanceTimersByTime(2600);
    });

    const botao = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Quero Receber!"),
    );
    expect(botao).toBeDefined();

    await act(async () => {
      botao?.click();
      botao?.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

    expect(subscribe).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver(null);
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

    const botaoLiberado = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Quero Receber!"),
    );
    expect(botaoLiberado?.disabled).toBe(false);

    await act(async () => {
      botaoLiberado?.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(subscribe).toHaveBeenCalledTimes(2);
  });
});
