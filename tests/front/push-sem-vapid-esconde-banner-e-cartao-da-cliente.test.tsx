// @vitest-environment jsdom
//
// Loja sem push configurado (`vapidPublicKey: null` na ficha):
// - `PushNotificationBanner` não deve aparecer;
// - `AvisosDoAparelhoDaCliente` não deve aparecer (nem botão de ligar, nem o
//   guia de instalação no iPhone/Safari).
//
// Usa ficha v2 real + `usePushNotifications` real + componentes reais.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FichaDaLoja } from "@/config/fichaDaLojaContract";
import { FICHA_DA_LOJA_ID } from "@/config/fichaDaLojaContract";
import { parseStoreIdentity } from "@/lib/storeIdentity";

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

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({ upsert: vi.fn() }),
  },
}));

// @ts-expect-error flag interna do React usada pela suíte.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SUPABASE_URL = "https://abcdefghijklmnopqrst.supabase.co";
const HASH = "a".repeat(64);
const HOST_DA_LOJA = "loja-sem-push.exemplo.com";
const USER_AGENT_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

function asset(
  name: string,
  mediaType: string,
  width?: number,
  height?: number,
) {
  return {
    path: `v1/${HASH}/${name}`,
    sha256: HASH,
    media_type: mediaType,
    bytes: 100,
    ...(width === undefined ? {} : { width, height }),
  };
}

function fichaValida(vapidPublicKey: string | null): FichaDaLoja {
  const header = asset("header.png", "image/png");
  const identity = parseStoreIdentity(
    {
      store_name: "Loja de Teste",
      store_city: null,
      store_state: null,
      primary_color: "#123456",
      secondary_color: "#abcdef",
      accent_color: "#fedcba",
      logo_url: `${SUPABASE_URL}/storage/v1/object/public/branding/${header.path}`,
      branding_assets: {
        version: 1,
        originals: [header],
        header,
        loader: header,
        favicon: asset("favicon.png", "image/png"),
        apple_touch: asset("apple.png", "image/png", 180, 180),
        icon_192: asset("icon192.png", "image/png", 192, 192),
        icon_512: asset("icon512.png", "image/png", 512, 512),
        maskable_512: asset("maskable.png", "image/png", 512, 512),
        og: asset("og.png", "image/png", 1200, 630),
      },
    },
    SUPABASE_URL,
  );
  return {
    schemaVersion: 2,
    host: HOST_DA_LOJA,
    identidade: {
      identity,
      localUrls: {
        originals: ["https://cdn.exemplo/originals/o.png"],
        header: "https://cdn.exemplo/header.png",
        loader: "https://cdn.exemplo/loader.png",
        favicon: "https://cdn.exemplo/favicon.png",
        apple_touch: "https://cdn.exemplo/apple.png",
        icon_192: "https://cdn.exemplo/icon192.png",
        icon_512: "https://cdn.exemplo/icon512.png",
        maskable_512: "https://cdn.exemplo/maskable.png",
        og: "https://cdn.exemplo/og.png",
      },
      publicUrl: `https://${HOST_DA_LOJA}`,
      identityRevision: "d".repeat(64),
    },
    conexao: {
      supabaseUrl: SUPABASE_URL,
      publishableKey: "sb_publishable_push_teste",
    },
    configuracao: {
      mpPublicKey: null,
      vapidPublicKey,
      pagamentoOnline: true,
      manutencao: false,
    },
  };
}

function injetarFicha(vapidPublicKey: string | null) {
  const elemento = document.createElement("script");
  elemento.type = "application/json";
  elemento.id = FICHA_DA_LOJA_ID;
  elemento.textContent = JSON.stringify(fichaValida(vapidPublicKey));
  document.head.appendChild(elemento);
}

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

describe("loja sem push configurado (vapidPublicKey null na ficha)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    document.head.innerHTML = "";
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    vi.stubGlobal("location", { hostname: HOST_DA_LOJA, pathname: "/" });

    class PushManagerStub {}
    vi.stubGlobal("PushManager", PushManagerStub);
    vi.stubGlobal("Notification", {
      permission: "default" as NotificationPermission,
      requestPermission: vi.fn(),
    });
    Object.defineProperty(globalThis.navigator, "serviceWorker", {
      value: {
        ready: Promise.resolve({
          pushManager: { getSubscription: vi.fn().mockResolvedValue(null) },
        }),
      },
      configurable: true,
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.head.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis.navigator, "serviceWorker");
    for (const nome of ["userAgent", "platform", "maxTouchPoints"]) {
      Reflect.deleteProperty(navigator, nome);
    }
  });

  it("esconde PushNotificationBanner e AvisosDoAparelhoDaCliente quando vapidPublicKey é null", async () => {
    injetarFicha(null);
    const { PushNotificationBanner } = await import(
      "@/components/pwa/PushNotificationBanner"
    );
    const { AvisosDoAparelhoDaCliente } = await import(
      "@/components/pwa/AvisosDoAparelhoDaCliente"
    );

    await act(async () => {
      root.render(
        <>
          <PushNotificationBanner />
          <AvisosDoAparelhoDaCliente />
        </>,
      );
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(container.textContent).toBe("");
    expect(
      container.querySelector('section[aria-label="Avisos neste aparelho"]'),
    ).toBeNull();
  });

  it("no iPhone/Safari fora do app instalado também não mostra o guia quando vapidPublicKey é null", async () => {
    injetarFicha(null);
    Reflect.deleteProperty(globalThis.navigator, "serviceWorker");
    vi.stubGlobal("PushManager", undefined);
    vi.stubGlobal("Notification", undefined);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    Object.defineProperty(navigator, "userAgent", {
      value: USER_AGENT_IPHONE,
      configurable: true,
    });

    const { AvisosDoAparelhoDaCliente } = await import(
      "@/components/pwa/AvisosDoAparelhoDaCliente"
    );

    await act(async () => {
      root.render(<AvisosDoAparelhoDaCliente />);
    });

    expect(container.textContent).toBe("");
    expect(container.textContent).not.toContain("instale o app");
  });

  it("controle: com vapidPublicKey preenchida na ficha, ambos funcionam normalmente", async () => {
    injetarFicha("chave-publica-vapid-da-loja");
    const { PushNotificationBanner } = await import(
      "@/components/pwa/PushNotificationBanner"
    );
    const { AvisosDoAparelhoDaCliente } = await import(
      "@/components/pwa/AvisosDoAparelhoDaCliente"
    );

    await act(async () => {
      root.render(
        <>
          <PushNotificationBanner />
          <AvisosDoAparelhoDaCliente />
        </>,
      );
    });
    // A sonda termina primeiro; só então corre o prazo do convite.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(container.textContent).toContain("Quero Receber!");
    expect(container.textContent).toContain("Ligar avisos neste aparelho");
  });
});
