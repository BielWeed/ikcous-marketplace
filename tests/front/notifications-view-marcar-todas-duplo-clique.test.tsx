// @vitest-environment jsdom
//
// NotificationsView — trava sincrona `marcandoTodasRef`:
// Dois cliques sincronos no mesmo tick (antes de o React re-renderizar
// `disabled={marcandoTodas}`) chamam `markAllAsRead` apenas UMA vez, e apos
// concluir (inclusive em falha) o botao libera para uma nova tentativa.
import type { Notification } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const markAllAsRead = vi.fn<() => Promise<void>>();

vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    isSupported: false,
    permission: "default",
    subscription: null,
    semConta: false,
    sondado: true,
    subscribe: vi.fn(),
  }),
}));

vi.mock("@/contexts/NotificationContextCore", () => ({
  useNotificationCenter: () => ({
    notifications: [
      {
        id: "n1",
        title: "Pedido atualizado",
        message: "msg",
        type: "order",
        read: false,
        created_at: new Date().toISOString(),
      } satisfies Notification,
    ],
    loading: false,
    erro: null,
    refresh: vi.fn(),
    markAllAsRead,
    deleteNotification: vi.fn(),
    markAsRead: vi.fn(),
    semConta: false,
    listaCortada: false,
  }),
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T>() {
  let resolver!: (v: T) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

describe("NotificationsView — marcandoTodasRef sincrono", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    host.remove();
  });

  it("ignora segundo clique sincrono antes do re-render e libera no finally", async () => {
    const { NotificationsView } = await import(
      "@/views/customer/NotificationsView"
    );
    const d1 = deferred<void>();
    markAllAsRead.mockReturnValueOnce(d1.promessa);

    await act(async () => {
      raiz.render(<NotificationsView />);
    });

    const botao = host.querySelector<HTMLButtonElement>(
      'button[title="Marcar todas como lidas"]',
    )!;
    expect(botao).not.toBeNull();

    await act(async () => {
      botao.click();
      botao.click();
    });
    expect(markAllAsRead).toHaveBeenCalledTimes(1);

    await act(async () => {
      d1.resolver();
    });

    markAllAsRead.mockResolvedValueOnce(undefined);
    await act(async () => {
      botao.click();
    });
    expect(markAllAsRead).toHaveBeenCalledTimes(2);
  });
});
