// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Novidade } from "@/lib/novidades/armazenamento-local";
import type { Notification } from "@/types";
import type { Aviso } from "@/utils/avisos-do-lojista";

const { estadoAdmin, estadoCliente } = vi.hoisted(() => ({
  estadoAdmin: {
    avisos: [] as Aviso[],
    novidades: [] as Novidade[],
  },
  estadoCliente: {
    notificacoes: [] as Notification[],
  },
}));

vi.mock("@/hooks/useAvisosDoLojista", () => ({
  useAvisosDoLojista: () => ({
    avisos: estadoAdmin.avisos,
    quantidadeNoCracha: estadoAdmin.avisos.length,
    carregando: false,
    fontesComFalha: [],
    listasCortadas: [],
    recarregar: vi.fn(),
  }),
}));

vi.mock("@/lib/novidades/armazenamento-local", () => ({
  useNovidadesDoAparelho: () => ({
    novidades: estadoAdmin.novidades,
    naoLidas: 0,
  }),
  marcarNovidadeComoLida: vi.fn(),
  marcarTodasComoLidas: vi.fn(),
}));

vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    isSupported: false,
    permission: "default",
    subscription: null,
    semConta: true,
    sondado: true,
    subscribe: vi.fn(),
  }),
}));

vi.mock("@/contexts/NotificationContextCore", () => ({
  useNotificationCenter: () => ({
    notifications: estadoCliente.notificacoes,
    loading: false,
    erro: null,
    refresh: vi.fn(),
    markAllAsRead: vi.fn(),
    deleteNotification: vi.fn(),
    excluindoAviso: () => false,
    markAsRead: vi.fn(),
    semConta: false,
    listaCortada: false,
  }),
}));

import { AdminNotificationsView } from "@/views/admin/AdminNotificationsView";
import { NotificationsView } from "@/views/customer/NotificationsView";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const fusoDaMaquina =
  process.env.TZ ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;

describe("virada de ano — AdminNotificationsView (sino do painel) e NotificationsView (cliente)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    estadoAdmin.avisos = [];
    estadoAdmin.novidades = [];
    estadoCliente.notificacoes = [];
    process.env.TZ = fusoDaMaquina;
    vi.useRealTimers();
  });

  it("sino do painel: em jan/2027, aviso de dez/2026 mostra /26; no mesmo ano em Brasília, omite o ano", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    estadoAdmin.avisos = [
      {
        id: "pedido:1",
        tipo: "pedido",
        titulo: "Pedido de Ana esperando você",
        detalhe: "R$ 90,00",
        quando: "2027-01-01T02:30:00.000Z", // 31/12/2026 23:30 em Brasília
        destino: { view: "admin-orders", id: "1" },
        contaNoCracha: true,
      },
    ];

    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));
    act(() => {
      raiz.render(<AdminNotificationsView onNavigate={vi.fn()} />);
    });
    expect(hospedeiro.textContent).toContain("31/12/26, 23:30");

    // 02:50 UTC de 01/01/2027 ainda é 31/12/2026 23:50 em Brasília (mesmo ano).
    vi.setSystemTime(new Date("2027-01-01T02:50:00Z"));
    act(() => {
      raiz.render(<AdminNotificationsView onNavigate={vi.fn()} />);
    });
    expect(hospedeiro.textContent).toContain("31/12, 23:30");
    expect(hospedeiro.textContent).not.toContain("31/12/26");
  });

  it("sino do painel: data da novidade usa o fuso da loja (Brasília) mesmo com aparelho em UTC", () => {
    process.env.TZ = "UTC";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));
    estadoAdmin.novidades = [
      {
        versao: "1.9.0",
        titulo: "Atualização de fim de ano",
        // 01:30 UTC de 01/01/2027 = 22:30 de 31/12/2026 em Brasília.
        registradaEm: "2027-01-01T01:30:00.000Z",
        lida: false,
        novidades: ["Melhoria na virada do ano."],
        correcoes: [],
        melhorias: [],
      },
    ];

    act(() => {
      raiz.render(<AdminNotificationsView onNavigate={vi.fn()} />);
    });

    expect(hospedeiro.textContent).toContain("31/12/2026");
    expect(hospedeiro.textContent).not.toContain("01/01/2027");
  });

  it("notificações da cliente: em jan/2027, aviso de 2026 (fora de Hoje/Ontem) mostra o ano; mesmo ano omite", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    estadoCliente.notificacoes = [
      {
        id: "n-antiga",
        title: "Pedido antigo",
        message: "Enviado em dezembro.",
        type: "system",
        read: false,
        created_at: "2026-12-29T15:00:00.000Z", // 29/12/2026 12:00 BRT
      },
      {
        id: "n-ontem",
        title: "Pedido de ontem",
        message: "Virada de ano.",
        type: "system",
        read: false,
        created_at: "2027-01-01T02:00:00.000Z", // 31/12/2026 23:00 BRT
      },
    ];

    vi.setSystemTime(new Date("2027-01-01T15:00:00Z"));
    act(() => {
      raiz.render(<NotificationsView onNavigate={vi.fn()} />);
    });

    expect(hospedeiro.textContent).toContain("Ontem às 23:00");
    expect(hospedeiro.textContent).toMatch(/29 de dez\. de 2026.*12:00/);
  });

  it("notificações da cliente: no mesmo ano, omite o ano", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    estadoCliente.notificacoes = [
      {
        id: "n-mesmo-ano",
        title: "Pedido do mesmo ano",
        message: "Ainda em dezembro.",
        type: "system",
        read: false,
        created_at: "2026-12-28T15:00:00.000Z",
      },
    ];

    vi.setSystemTime(new Date("2026-12-31T15:00:00Z"));
    act(() => {
      raiz.render(<NotificationsView onNavigate={vi.fn()} />);
    });

    expect(hospedeiro.textContent).toContain("28 de dez., 12:00");
    expect(hospedeiro.textContent).not.toContain("2026");
  });
});
