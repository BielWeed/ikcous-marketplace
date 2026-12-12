// @vitest-environment jsdom
//
// Lote 334: o botão "Continuar" não pode repetir o lote que falhou por rede.
// Prova que:
// - com 500 aparelhos (lotes 200, 200, 100), falha de rede no lote 2 separa o
//   lote 2 como incerto e oferece Continuar SÓ para os 100 do lote 3 (nunca
//   repetindo lote 1 nem lote 2), citando os 200 que podem já ter recebido;
// - em tempo_esgotado, o aviso recomenda Continuar e envia só a cauda exata;
// - falha no último lote deixa só incertos, sem botão Continuar e explicando;
// - singular/plural dos avisos e do botão fecha para 1 incerto e 1 não tentado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmarEnvioSePerguntar } from "./confirma-envio-para-todos";

type CorpoEnvioPush = {
  title: string;
  body: string;
  url: string;
  tokens: Array<{ endpoint: string }>;
};

const h = vi.hoisted(() => ({
  user: { id: "admin-1" } as { id: string } | null,
  aparelhos: [] as Array<{
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
  }>,
  invokeSendPush: vi.fn(),
  ajustarLog: vi.fn(),
  recordAction: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: h.user }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { realTimeSalesAlerts: false },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ isSupported: false, subscribe: vi.fn() }),
}));
vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: h.recordAction }),
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/components/layouts/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "push_subscriptions") {
        return {
          select: () =>
            Promise.resolve({ count: h.aparelhos.length, error: null }),
        };
      }
      if (tabela === "push_notifications_log") {
        return {
          select: () => ({
            not: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
          insert: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: "log-1" }, error: null }),
            }),
          }),
          update: h.ajustarLog,
        };
      }
      if (tabela === "notificacoes") {
        return {
          insert: () => Promise.resolve({ error: null }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              order: () => ({
                range: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
        }),
      };
    },
    rpc: (nome: string) => {
      if (nome === "get_segmented_push_count") {
        return Promise.resolve({ data: h.aparelhos.length, error: null });
      }
      const consulta = {
        order: () => consulta,
        range: (de: number, ate: number) =>
          Promise.resolve({
            data: h.aparelhos.slice(de, Math.min(ate, de + 999) + 1),
            error: null,
          }),
      };
      return consulta;
    },
    functions: { invoke: h.invokeSendPush },
  },
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

function criarAlvos(total: number) {
  return Array.from({ length: total }, (_, i) => ({
    user_id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    endpoint: `https://push.example/${i + 1}`,
    p256dh: `p${i + 1}`,
    auth: `a${i + 1}`,
  }));
}

function endpointsDaChamada(chamada: unknown[]): string[] {
  const opcoes = chamada[1] as { body: CorpoEnvioPush };
  return opcoes.body.tokens.map((t) => t.endpoint);
}

describe("Lote 334 — Continuar não repete o lote que falhou por rede", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    h.user = { id: "admin-1" };
    h.aparelhos = criarAlvos(500);
    h.ajustarLog.mockReset().mockReturnValue({
      eq: () => Promise.resolve({ error: null }),
    });
    h.invokeSendPush
      .mockReset()
      .mockImplementation(
        async (_fn: string, opcoes: { body: CorpoEnvioPush }) => ({
          data: {
            enviados: opcoes.body.tokens.length,
            falharam: 0,
            removidas: 0,
            naoTentados: 0,
            falhas: [],
          },
          error: null,
        }),
      );
    vi.spyOn(console, "error").mockImplementation(() => {});
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => void armazem.set(c, v),
      removeItem: (c: string) => void armazem.delete(c),
    });
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function digitar(el: HTMLInputElement | HTMLTextAreaElement, valor: string) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function abrirPush() {
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(<AdminPushView onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar(60);
    });
  }

  async function escrever(titulo: string, corpo: string) {
    await act(async () => {
      digitar(
        hospedeiro.querySelector<HTMLInputElement>("#push-title")!,
        titulo,
      );
      digitar(
        hospedeiro.querySelector<HTMLTextAreaElement>("#push-body")!,
        corpo,
      );
    });
    await act(async () => {
      await esperar(40);
    });
  }

  const botao = (trecho: string) =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(trecho),
    ) as HTMLButtonElement | undefined;

  const botaoDeContinuar = () =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").startsWith("Continuar para "),
    ) as HTMLButtonElement | undefined;

  async function dispararEnvio() {
    await act(async () => {
      botao("Enviar agora para")!.click();
    });
    await confirmarEnvioSePerguntar();
    await act(async () => {
      await esperar(60);
    });
  }

  it("500 aparelhos, lote 1 ok e lote 2 falha por rede: Continuar mostra e envia só os 100 do lote 3 e avisa dos 200 incertos", async () => {
    h.aparelhos = criarAlvos(500);
    h.invokeSendPush
      .mockImplementationOnce(
        async (_fn: string, opcoes: { body: CorpoEnvioPush }) => ({
          data: {
            enviados: opcoes.body.tokens.length,
            falharam: 0,
            removidas: 0,
            naoTentados: 0,
            falhas: [],
          },
          error: null,
        }),
      )
      .mockResolvedValueOnce({
        data: null,
        error: new Error("504 Gateway Timeout"),
      });

    await abrirPush();
    await escrever("Oferta relâmpago", "Só hoje com entrega rápida!");
    await dispararEnvio();

    expect(h.invokeSendPush).toHaveBeenCalledTimes(2);
    const endpointsLote1 = endpointsDaChamada(h.invokeSendPush.mock.calls[0]);
    const endpointsLote2 = endpointsDaChamada(h.invokeSendPush.mock.calls[1]);
    expect(endpointsLote1).toHaveLength(200);
    expect(endpointsLote2).toHaveLength(200);

    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 200 });
    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 200 de 500 aparelhos",
      {
        description:
          "200 aparelhos podem já ter recebido esta campanha; Continuar envia só os 100 que nem foram tentados.",
      },
    );
    const status = hospedeiro.querySelector('[role="status"]')?.textContent;
    expect(status).toContain("200 aparelhos podem já ter recebido");
    expect(status).toContain("100");

    const continuar = botaoDeContinuar();
    expect(continuar?.textContent).toBe("Continuar para os 100 não tentados");

    h.invokeSendPush.mockImplementation(
      async (_fn: string, opcoes: { body: CorpoEnvioPush }) => ({
        data: {
          enviados: opcoes.body.tokens.length,
          falharam: 0,
          removidas: 0,
          naoTentados: 0,
          falhas: [],
        },
        error: null,
      }),
    );

    await act(async () => {
      continuar!.click();
    });
    await act(async () => {
      await esperar(60);
    });

    // Apenas 1 chamada na continuação, com os 100 nunca tentados do lote 3.
    expect(h.invokeSendPush).toHaveBeenCalledTimes(3);
    const endpointsContinuacao = endpointsDaChamada(
      h.invokeSendPush.mock.calls[2],
    );
    expect(endpointsContinuacao).toHaveLength(100);

    const setLote1 = new Set(endpointsLote1);
    const setLote2 = new Set(endpointsLote2);
    for (const ep of endpointsContinuacao) {
      expect(setLote1.has(ep)).toBe(false);
      expect(setLote2.has(ep)).toBe(false);
    }
    expect(
      new Set([...endpointsLote1, ...endpointsLote2, ...endpointsContinuacao])
        .size,
    ).toBe(500);
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 300 });
    expect(botaoDeContinuar()).toBeUndefined();
  });

  it("tempo_esgotado recomenda Continuar no aviso e envia só a cauda sem repetir quem já foi tentado", async () => {
    h.aparelhos = criarAlvos(500);
    h.invokeSendPush.mockResolvedValueOnce({
      data: {
        enviados: 140,
        falharam: 10,
        removidas: 0,
        naoTentados: 50,
        falhas: [],
      },
      error: null,
    });

    await abrirPush();
    await escrever("Novidades da semana", "Confira tudo na vitrine!");
    await dispararEnvio();

    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);
    const endpointsLote1 = endpointsDaChamada(h.invokeSendPush.mock.calls[0]);
    expect(endpointsLote1).toHaveLength(200);

    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 140 de 500 aparelhos",
      {
        description: expect.stringContaining(
          "350 dispositivos não receberam porque o envio demorou demais. Use Continuar para enviar só para quem nem foi tentado",
        ),
      },
    );

    const continuar = botaoDeContinuar();
    expect(continuar?.textContent).toBe("Continuar para os 350 não tentados");

    h.invokeSendPush.mockImplementation(
      async (_fn: string, opcoes: { body: CorpoEnvioPush }) => ({
        data: {
          enviados: opcoes.body.tokens.length,
          falharam: 0,
          removidas: 0,
          naoTentados: 0,
          falhas: [],
        },
        error: null,
      }),
    );

    await act(async () => {
      continuar!.click();
    });
    await act(async () => {
      await esperar(60);
    });

    expect(h.invokeSendPush).toHaveBeenCalledTimes(3);
    const chamadasContinuacao = h.invokeSendPush.mock.calls.slice(1);
    expect(
      chamadasContinuacao.map((c) => endpointsDaChamada(c).length),
    ).toEqual([200, 150]);

    const endpointsContinuacao =
      chamadasContinuacao.flatMap(endpointsDaChamada);
    expect(endpointsContinuacao).toHaveLength(350);
    const jaTentados = new Set(endpointsLote1.slice(0, 150));
    for (const ep of endpointsContinuacao) {
      expect(jaTentados.has(ep)).toBe(false);
    }
    expect(endpointsContinuacao.slice(0, 50)).toEqual(
      endpointsLote1.slice(150),
    );
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 490 });
    expect(botaoDeContinuar()).toBeUndefined();
  });

  it("falha por rede no último lote deixa só incertos, não oferece Continuar e explica", async () => {
    h.aparelhos = criarAlvos(400);
    h.invokeSendPush
      .mockImplementationOnce(
        async (_fn: string, opcoes: { body: CorpoEnvioPush }) => ({
          data: {
            enviados: opcoes.body.tokens.length,
            falharam: 0,
            removidas: 0,
            naoTentados: 0,
            falhas: [],
          },
          error: null,
        }),
      )
      .mockResolvedValueOnce({
        data: null,
        error: new Error("502 Bad Gateway"),
      });

    await abrirPush();
    await escrever("Último lote", "Sem nenhum aparelho sobrando");
    await dispararEnvio();

    expect(h.invokeSendPush).toHaveBeenCalledTimes(2);
    expect(botaoDeContinuar()).toBeUndefined();
    expect(h.toast.success).not.toHaveBeenCalled();

    const explicacao =
      "200 aparelhos podem já ter recebido esta campanha e não sobrou nenhum aparelho sem tentativa; por isso não há como continuar sem repetir o aviso.";
    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 200 de 400 aparelhos",
      { description: explicacao },
    );
    expect(hospedeiro.querySelector('[role="status"]')?.textContent).toBe(
      explicacao,
    );
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 200 });
    expect(h.recordAction).toHaveBeenCalledWith(
      "PUSH_DISPATCH",
      expect.objectContaining({ alvos: 400 }),
      expect.objectContaining({
        status: "partial",
        entregues: 200,
        incertos: 200,
      }),
    );
  });

  it("concordância no singular quando sobra 1 aparelho não tentado após erro de lote", async () => {
    h.aparelhos = criarAlvos(401);
    h.invokeSendPush
      .mockResolvedValueOnce({
        data: { enviados: 200, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("502 Bad Gateway"),
      })
      .mockResolvedValueOnce({
        data: { enviados: 1, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      });

    await abrirPush();
    await escrever("Singular 1 restante", "Só falta 1 aparelho");
    await dispararEnvio();

    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 200 de 401 aparelhos",
      {
        description:
          "200 aparelhos podem já ter recebido esta campanha; Continuar envia só 1 aparelho que nem foi tentado.",
      },
    );
    const continuar = botaoDeContinuar();
    expect(continuar?.textContent).toBe(
      "Continuar para o aparelho não tentado",
    );

    await act(async () => {
      continuar!.click();
    });
    await act(async () => {
      await esperar(60);
    });

    expect(h.invokeSendPush).toHaveBeenCalledTimes(3);
    expect(endpointsDaChamada(h.invokeSendPush.mock.calls[2])).toEqual([
      "https://push.example/401",
    ]);
    expect(botaoDeContinuar()).toBeUndefined();
  });

  it("concordância no singular quando falha o último lote com 1 aparelho incerto", async () => {
    h.aparelhos = criarAlvos(201);
    h.invokeSendPush
      .mockResolvedValueOnce({
        data: { enviados: 200, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("502 Bad Gateway"),
      });

    await abrirPush();
    await escrever("Singular 1 incerto", "Último lote tem 1 aparelho");
    await dispararEnvio();

    expect(botaoDeContinuar()).toBeUndefined();
    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 200 de 201 aparelhos",
      {
        description:
          "1 aparelho pode já ter recebido esta campanha e não sobrou nenhum aparelho sem tentativa; por isso não há como continuar sem repetir o aviso.",
      },
    );
  });
});
