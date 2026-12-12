// @vitest-environment jsdom
//
// Cartão permanente "Avisos de pedido neste celular" na tela de Avisos do
// painel (AdminNotificationsView):
// - O aviso do Início pode ser ocultado por 7 dias ("Agora não · ocultar por 7
//   dias"); aqui o cartão é permanente e ignora esse adiamento.
// - Usa a MESMA função de inscrição (`usePushNotifications({ cuidaDoCicloDeVida:
//   false }).subscribe`), sem criar outra.
// - Mostra o estado atual (ligado, desligado ou bloqueado pelo navegador com o
//   que fazer).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAVE_DO_ADIAMENTO_DOS_AVISOS,
  CHAVE_DO_ADIAMENTO_DO_CONVITE,
  PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS,
} from "@/lib/avisos-do-aparelho";
import { AdminNotificationsView } from "@/views/admin/AdminNotificationsView";

interface EstadoPushFalso {
  isSupported: boolean;
  pushConfigurado: boolean;
  permission: NotificationPermission;
  subscription: PushSubscription | null;
  semConta: boolean;
  sondado: boolean;
  subscribe: () => Promise<PushSubscription | null>;
  unsubscribe: () => Promise<boolean>;
}

const {
  subscribeFalso,
  unsubscribeFalso,
  chamadasDoHookPush,
  obterEstadoPush,
  definirEstadoPush,
  obterOffline,
  definirOffline,
} = vi.hoisted(() => {
  const subscribe = vi.fn<() => Promise<PushSubscription | null>>();
  const unsubscribe = vi.fn<() => Promise<boolean>>();
  const chamadas: unknown[] = [];
  let offline = false;
  let estado: EstadoPushFalso = {
    isSupported: true,
    pushConfigurado: true,
    permission: "default",
    subscription: null,
    semConta: false,
    sondado: true,
    subscribe,
    unsubscribe,
  };
  return {
    subscribeFalso: subscribe,
    unsubscribeFalso: unsubscribe,
    chamadasDoHookPush: chamadas,
    obterEstadoPush: () => estado,
    definirEstadoPush: (parcial: Partial<EstadoPushFalso>) => {
      estado = { ...estado, ...parcial };
    },
    obterOffline: () => offline,
    definirOffline: (valor: boolean) => {
      offline = valor;
    },
  };
});

vi.mock("@/hooks/useAvisosDoLojista", () => ({
  useAvisosDoLojista: () => ({
    avisos: [],
    quantidadeNoCracha: 0,
    carregando: false,
    fontesComFalha: [],
    listasCortadas: [],
    recarregar: vi.fn(),
  }),
}));

vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: (opcoes?: unknown) => {
    chamadasDoHookPush.push(opcoes);
    return obterEstadoPush();
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => obterOffline(),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AdminNotificationsView — cartão permanente Avisos de pedido neste celular", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    chamadasDoHookPush.length = 0;
    localStorage.clear();
    definirOffline(false);
    subscribeFalso.mockResolvedValue({
      endpoint: "https://push.exemplo/1",
    } as PushSubscription);
    unsubscribeFalso.mockResolvedValue(true);
    definirEstadoPush({
      isSupported: true,
      pushConfigurado: true,
      permission: "default",
      subscription: null,
      semConta: false,
      sondado: true,
      subscribe: subscribeFalso,
      unsubscribe: unsubscribeFalso,
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
  });

  async function montar() {
    await act(async () => {
      raiz.render(<AdminNotificationsView onNavigate={vi.fn()} />);
    });
  }

  const cartao = () =>
    hospedeiro.querySelector<HTMLElement>("[data-avisos-celular]");

  function botaoNoCartao(texto: string): HTMLButtonElement | undefined {
    return Array.from(cartao()?.querySelectorAll("button") ?? []).find(
      (botao) => botao.textContent?.includes(texto),
    );
  }

  it("continua visível mesmo após ocultar o aviso por 7 dias e reutiliza usePushNotifications sem ciclo de vida duplicado", async () => {
    const futuro = String(Date.now() + PRAZO_DO_ADIAMENTO_DOS_AVISOS_MS);
    localStorage.setItem(CHAVE_DO_ADIAMENTO_DOS_AVISOS, futuro);
    localStorage.setItem(CHAVE_DO_ADIAMENTO_DO_CONVITE, futuro);

    await montar();

    expect(cartao()).not.toBeNull();
    expect(cartao()?.textContent).toContain("Avisos de pedido neste celular");
    expect(cartao()?.textContent).toContain("Desligado");
    expect(chamadasDoHookPush).toContainEqual({ cuidaDoCicloDeVida: false });
  });

  it("estado desligado: chama a mesma função subscribe do hook e ignora toque duplo enquanto está ligando", async () => {
    let concluir: (inscricao: PushSubscription | null) => void = () => {};
    subscribeFalso.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          concluir = resolve;
        }),
    );

    await montar();

    const botao = botaoNoCartao("Ligar avisos neste celular");
    expect(botao).toBeDefined();

    await act(async () => {
      botao?.click();
      botao?.click();
    });

    expect(subscribeFalso).toHaveBeenCalledTimes(1);
    expect(cartao()?.textContent).toContain("Ligando...");

    await act(async () => {
      concluir({ endpoint: "https://push.exemplo/1" } as PushSubscription);
      await Promise.resolve();
    });
  });

  it("mostra erro traduzido de PushSubscribeError e esconde mensagem técnica de erro genérico", async () => {
    const erroTraduzido = new Error(
      "O navegador cancelou a permissão. Tente de novo.",
    );
    erroTraduzido.name = "PushSubscribeError";
    subscribeFalso.mockRejectedValueOnce(erroTraduzido);

    await montar();

    await act(async () => {
      botaoNoCartao("Ligar avisos neste celular")?.click();
      await Promise.resolve();
    });

    expect(cartao()?.querySelector('[role="alert"]')?.textContent).toBe(
      "O navegador cancelou a permissão. Tente de novo.",
    );

    subscribeFalso.mockRejectedValueOnce(new Error("TypeError: fetch failed"));
    await act(async () => {
      botaoNoCartao("Ligar avisos neste celular")?.click();
      await Promise.resolve();
    });

    const alerta = cartao()?.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alerta).toContain("Os avisos não foram ligados");
    expect(alerta).not.toContain("TypeError");
  });

  it("sem internet: informa a lojista e não chama subscribe", async () => {
    definirOffline(true);
    await montar();

    await act(async () => {
      botaoNoCartao("Ligar avisos neste celular")?.click();
    });

    expect(subscribeFalso).not.toHaveBeenCalled();
    expect(cartao()?.querySelector('[role="alert"]')?.textContent).toContain(
      "Sem internet agora",
    );
  });

  it("estado ligado: exibe Ligado, sem botão de ligar, e permite desligar pelo unsubscribe do hook", async () => {
    definirEstadoPush({
      permission: "granted",
      subscription: {
        endpoint: "https://push.exemplo/ativo",
      } as PushSubscription,
    });

    await montar();

    expect(cartao()?.textContent).toContain("Ligado");
    expect(botaoNoCartao("Ligar avisos neste celular")).toBeUndefined();

    const botaoDesligar = botaoNoCartao("Desligar avisos neste celular");
    expect(botaoDesligar).toBeDefined();

    await act(async () => {
      botaoDesligar?.click();
    });

    expect(unsubscribeFalso).toHaveBeenCalledTimes(1);
  });

  it("estado bloqueado pelo navegador: exibe o motivo e o passo a passo para liberar", async () => {
    definirEstadoPush({
      permission: "denied",
      subscription: null,
    });

    await montar();

    expect(cartao()?.textContent).toContain("Bloqueado pelo navegador");
    expect(botaoNoCartao("Ligar avisos neste celular")).toBeUndefined();
    const passos = cartao()?.querySelectorAll("ol li") ?? [];
    expect(passos.length).toBeGreaterThanOrEqual(2);
  });

  it("não aparece quando não há conta ou quando push não está configurado na loja", async () => {
    definirEstadoPush({ semConta: true });
    await montar();
    expect(cartao()).toBeNull();

    definirEstadoPush({ semConta: false, pushConfigurado: false });
    await montar();
    expect(cartao()).toBeNull();
  });
});
