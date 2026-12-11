// @vitest-environment jsdom
//
// `PushNotificationBanner` só deve aparecer depois de `sondado === true`:
// - Enquanto a sonda do service worker / inscrição ainda não terminou, não
//   exibe o convite (mesmo que passem mais de 2,5 s).
// - Se a sonda encontra uma inscrição ativa, o convite nunca pisca na tela.
// - Se a sonda termina sem inscrição, o convite sobe 2,5 s depois de sondado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USUARIO = { id: "cliente-1" };

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: USUARIO }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja de Teste" } }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/config/configuracaoDaLoja", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/configuracaoDaLoja")>()),
  chavePublicaVapid: () => "chave-publica-de-teste",
}));

vi.mock("@/lib/inscricao-de-push-da-conta", () => ({
  dequemEAInscricao: vi.fn().mockResolvedValue("esta-conta"),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({ upsert: vi.fn() }),
  },
}));

// @ts-expect-error flag interna do React usada pela suíte.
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

describe("PushNotificationBanner — só aparece depois de sondado", () => {
  let container: HTMLDivElement;
  let root: Root;
  let resolverPronto: (registro: unknown) => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", criarLocalStorageFake());

    class PushManagerStub {}
    vi.stubGlobal("PushManager", PushManagerStub);
    vi.stubGlobal("Notification", {
      permission: "default" as NotificationPermission,
      requestPermission: vi.fn(),
    });

    const pronto = new Promise((resolver) => {
      resolverPronto = resolver;
    });
    Object.defineProperty(globalThis.navigator, "serviceWorker", {
      value: { ready: pronto },
      configurable: true,
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis.navigator, "serviceWorker");
  });

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("não aparece antes de sondado, e só sobe 2,5 s depois que a sonda termina sem inscrição", async () => {
    await act(async () => {
      root.render(<PushNotificationBanner currentView="home" />);
    });

    // Passam 5 s com a sonda ainda pendente (`sondado === false`): não aparece.
    await avancar(5_000);
    expect(container.textContent).not.toContain("Quero Receber!");

    // A sonda conclui sem inscrição (`sondado === true`).
    await act(async () => {
      resolverPronto({
        pushManager: { getSubscription: vi.fn().mockResolvedValue(null) },
      });
    });

    // Logo após sondar, ainda respeita o atraso de 2,5 s.
    await avancar(2_000);
    expect(container.textContent).not.toContain("Quero Receber!");

    await avancar(600);
    expect(container.textContent).toContain("Quero Receber!");
  });

  it("se a sonda demora e descobre que o aparelho já tem inscrição, o convite nunca aparece", async () => {
    await act(async () => {
      root.render(<PushNotificationBanner currentView="home" />);
    });

    await avancar(5_000);
    expect(container.textContent).not.toContain("Quero Receber!");

    await act(async () => {
      resolverPronto({
        pushManager: {
          getSubscription: vi.fn().mockResolvedValue({
            endpoint: "https://push.example/ja-inscrito",
          }),
        },
      });
    });

    await avancar(5_000);
    expect(container.textContent).not.toContain("Quero Receber!");
  });
});
