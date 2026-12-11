// @vitest-environment jsdom
//
// Regressões do AvisoWhatsappGoogle:
// 1. Esconde nas rotas com rodapé fixo/compra (carrinho, produto, sobre a loja,
//    endereço, conta, pedido e checkout).
// 2. Esconde quando há camada modal/folha aberta (useHaCamadaAberta).
// 3. Enquanto está na tela, o PushNotificationBanner espera e só sobe depois
//    que o aviso de WhatsApp sai da tela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.hoisted(() => ({
  isSupported: true,
  pushConfigurado: true,
  sondado: true,
  permission: "default" as NotificationPermission,
  subscription: null,
  semConta: false,
  subscribe: vi.fn(),
}));

vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => pushMock,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja de Teste" } }),
}));

// @ts-expect-error flag interna do React usada pela suíte.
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
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

describe("AvisoWhatsappGoogle — rotas ocultas, camada aberta e espera do PushNotificationBanner", () => {
  let root: Root;
  let host: HTMLDivElement;
  const updateProfile = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    updateProfile.mockReset();
    document.body.removeAttribute("data-scroll-locked");
    history.replaceState(null, "", "/");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.removeAttribute("data-scroll-locked");
    for (const dialogo of document.body.querySelectorAll(
      ':scope > [role="dialog"]',
    )) {
      dialogo.remove();
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const user = { id: "conta-google", identities: [{ provider: "google" }] };
  const profile = { id: "conta-google", role: "customer", whatsapp: null };

  const botao = (texto: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === texto);

  it.each([
    "/cart",
    "/product-detail",
    "/product-detail?id=prod-1",
    "/about-store",
    "/about-store/",
    "/address-form",
    "/account-settings",
    "/order-details",
    "/order-details?id=ped-1",
    "/checkout",
  ])("não aparece na rota %s", async (rota) => {
    history.replaceState(null, "", rota);
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );

    await act(async () => {
      root.render(
        <AvisoWhatsappGoogle
          key={user.id}
          user={user}
          profile={profile}
          habilitado
          updateProfile={updateProfile}
        />,
      );
    });

    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent).toBe("");
  });

  it.each(["/", "/profile"])("aparece normalmente na rota %s", async (rota) => {
    history.replaceState(null, "", rota);
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );

    await act(async () => {
      root.render(
        <AvisoWhatsappGoogle
          key={user.id}
          user={user}
          profile={profile}
          habilitado
          updateProfile={updateProfile}
        />,
      );
    });

    expect(host.textContent).toContain(
      "Seu WhatsApp, para a loja avisar do pedido",
    );
  });

  it("esconde quando uma folha/diálogo abre e volta quando fecha", async () => {
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );

    await act(async () => {
      root.render(
        <AvisoWhatsappGoogle
          key={user.id}
          user={user}
          profile={profile}
          habilitado
          updateProfile={updateProfile}
        />,
      );
    });
    expect(host.querySelector("section")).not.toBeNull();

    // Folha Radix (trava rolagem no body).
    await act(async () => {
      document.body.setAttribute("data-scroll-locked", "1");
      await Promise.resolve();
    });
    expect(host.querySelector("section")).toBeNull();

    await act(async () => {
      document.body.removeAttribute("data-scroll-locked");
      await Promise.resolve();
    });
    expect(host.querySelector("section")).not.toBeNull();

    // Diálogo modal próprio direto no body.
    const dialogo = document.createElement("div");
    dialogo.setAttribute("role", "dialog");
    dialogo.setAttribute("aria-modal", "true");
    await act(async () => {
      document.body.appendChild(dialogo);
      await Promise.resolve();
    });
    expect(host.querySelector("section")).toBeNull();

    await act(async () => {
      dialogo.remove();
      await Promise.resolve();
    });
    expect(host.querySelector("section")).not.toBeNull();
  });

  it("enquanto o aviso de WhatsApp está na tela, o PushNotificationBanner espera e só aparece depois que ele sai", async () => {
    vi.useFakeTimers();
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );
    const { PushNotificationBanner } = await import(
      "@/components/pwa/PushNotificationBanner"
    );

    await act(async () => {
      root.render(
        <>
          <AvisoWhatsappGoogle
            key={user.id}
            user={user}
            profile={profile}
            habilitado
            updateProfile={updateProfile}
          />
          <PushNotificationBanner currentView="home" />
        </>,
      );
    });

    // Mesmo após muito mais que 2,5 s, o convite de notificação não disputa tela.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(host.textContent).toContain(
      "Seu WhatsApp, para a loja avisar do pedido",
    );
    expect(host.textContent).not.toContain("Quero Receber!");

    // Cliente fecha o aviso de WhatsApp: agora o convite de push inicia a espera de 2,5 s.
    await act(async () => {
      botao("Agora não")?.click();
    });
    expect(host.textContent).not.toContain(
      "Seu WhatsApp, para a loja avisar do pedido",
    );
    expect(host.textContent).not.toContain("Quero Receber!");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_600);
    });
    expect(host.textContent).toContain("Quero Receber!");
  });
});
