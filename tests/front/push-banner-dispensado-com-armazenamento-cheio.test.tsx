// @vitest-environment jsdom
//
// Quando o `localStorage` do aparelho está cheio (`QuotaExceededError`) ou
// bloqueado (`SecurityError`), dispensar o convite de notificações
// ("Agora Não" ou fechar no X) falhava ao gravar e era engolido. Como o efeito
// do banner roda a cada mudança de `currentView`, o convite voltava na próxima
// tela. Com `localStorageSeguro()`, o adiamento fica em memória durante a
// visita e o convite não reaparece ao navegar; com o armazenamento funcionando,
// segue gravando no disco e valendo pelos 7 dias de sempre.
//
// Molde: tests/front/push-banner-espera-sonda-terminar.test.tsx.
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
import { esquecerDaMemoriaDoLocal } from "@/lib/armazenamento-seguro";
import {
  CHAVE_DO_ADIAMENTO_DO_CONVITE,
  PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS,
} from "@/lib/avisos-do-aparelho";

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

function criarLocalStorageCheio() {
  const tentativasDeEscrita = vi.fn(() => {
    throw new DOMException(
      "The quota has been exceeded.",
      "QuotaExceededError",
    );
  });
  return {
    tentativasDeEscrita,
    storage: {
      getItem: (_chave: string) => null,
      setItem: (_chave: string, _valor: string) => {
        tentativasDeEscrita();
      },
      removeItem: (_chave: string) => {},
      clear: () => {},
      key: (_index: number) => null,
      get length() {
        return 0;
      },
    },
  };
}

function bloquearLocalStorage(): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  return () => {
    if (original) {
      Object.defineProperty(globalThis, "localStorage", original);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  };
}

describe("PushNotificationBanner — dispensado com armazenamento cheio", () => {
  let container: HTMLDivElement;
  let root: Root;
  let resolverPronto: (registro: unknown) => void;
  let desfazerBloqueio: (() => void) | null;

  beforeEach(() => {
    vi.useFakeTimers();
    esquecerDaMemoriaDoLocal(() => true);
    desfazerBloqueio = null;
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
    desfazerBloqueio?.();
    esquecerDaMemoriaDoLocal(() => true);
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis.navigator, "serviceWorker");
  });

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function renderizarTela(currentView: string) {
    await act(async () => {
      root.render(<PushNotificationBanner currentView={currentView} />);
    });
  }

  async function montarAteAparecer(currentView = "home") {
    await renderizarTela(currentView);
    await act(async () => {
      resolverPronto({
        pushManager: { getSubscription: vi.fn().mockResolvedValue(null) },
      });
    });
    await avancar(2_600);
    expect(container.textContent).toContain("Quero Receber!");
  }

  it("com localStorage cheio (QuotaExceededError), dispensar em 'Agora Não', trocar de tela e voltar NÃO faz o convite reaparecer", async () => {
    const cheio = criarLocalStorageCheio();
    vi.stubGlobal("localStorage", cheio.storage);

    await montarAteAparecer("home");

    const botaoAgoraNao = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Agora Não"),
    );
    expect(botaoAgoraNao).toBeDefined();

    await act(async () => {
      botaoAgoraNao?.click();
    });
    expect(container.textContent).not.toContain("Quero Receber!");
    expect(cheio.tentativasDeEscrita).toHaveBeenCalledTimes(1);

    // Troca de tela e espera além do atraso de 2,5 s.
    await renderizarTela("search");
    await avancar(3_000);
    expect(container.textContent).not.toContain("Quero Receber!");

    // Volta para a vitrine e espera de novo: segue dispensado.
    await renderizarTela("home");
    await avancar(3_000);
    expect(container.textContent).not.toContain("Quero Receber!");
  });

  it("com localStorage cheio, fechar pelo botão 'Fechar' também segura o convite nas trocas de tela", async () => {
    const cheio = criarLocalStorageCheio();
    vi.stubGlobal("localStorage", cheio.storage);

    await montarAteAparecer("home");

    const botaoFechar = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Fechar"]',
    );
    expect(botaoFechar).not.toBeNull();

    await act(async () => {
      botaoFechar?.click();
    });
    expect(container.textContent).not.toContain("Quero Receber!");

    await renderizarTela("favorites");
    await avancar(3_000);
    await renderizarTela("home");
    await avancar(3_000);
    expect(container.textContent).not.toContain("Quero Receber!");
  });

  it("com acesso ao localStorage bloqueado (SecurityError), dispensar também não lança e não volta", async () => {
    desfazerBloqueio = bloquearLocalStorage();

    await montarAteAparecer("home");

    const botaoAgoraNao = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Agora Não"),
    );
    expect(botaoAgoraNao).toBeDefined();

    await act(async () => {
      botaoAgoraNao?.click();
    });
    expect(container.textContent).not.toContain("Quero Receber!");

    await renderizarTela("search");
    await avancar(3_000);
    await renderizarTela("home");
    await avancar(3_000);
    expect(container.textContent).not.toContain("Quero Receber!");
  });

  it("controle: com localStorage normal, grava no disco, segura dentro dos 7 dias e volta a aparecer depois", async () => {
    const normal = criarLocalStorageFake();
    vi.stubGlobal("localStorage", normal);

    await montarAteAparecer("home");

    const botaoAgoraNao = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Agora Não"),
    );
    expect(botaoAgoraNao).toBeDefined();

    await act(async () => {
      botaoAgoraNao?.click();
    });
    expect(container.textContent).not.toContain("Quero Receber!");
    expect(normal.getItem(CHAVE_DO_ADIAMENTO_DO_CONVITE)).not.toBeNull();

    // Dentro dos 7 dias, trocar de tela e voltar mantém o convite escondido.
    await renderizarTela("search");
    await avancar(3_000);
    await renderizarTela("home");
    await avancar(3_000);
    expect(container.textContent).not.toContain("Quero Receber!");

    // Passados 7 dias, o convite volta a ser oferecido ao navegar.
    vi.setSystemTime(Date.now() + PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS + 1_000);
    await renderizarTela("search");
    await avancar(2_600);
    expect(container.textContent).toContain("Quero Receber!");
  });
});
