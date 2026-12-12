// @vitest-environment jsdom
//
// Lote T33-A (T33-01 + T33-02):
// - T33-01: chunking sequencial em AdminPushView (<= 200 tokens e <= 180 KB
//   UTF-8 reais por chamada a `send-push`, abaixo do teto de 256 KB da Edge),
//   agregacao de entregues/falharam/mortos, preservacao do contrato de
//   "Continuar" (nunca oferecer com entregues === 0; preservar apenas os lotes
//   nunca tentados sem duplicar lote ja entregue nem o lote incerto que falhou)
//   e parada limpa ao desmontar ou trocar de conta.
// - T33-02: guarda de UUID valido em AdminPushView e AdminArea para impedir
//   erro 22P02 no PostgREST e impedir queda no ramo ELSE ("todos") da RPC.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmarEnvioSePerguntar } from "./confirma-envio-para-todos";

const LIMITE_TOKENS = 200;
const LIMITE_BYTES = 180 * 1024;
const UUID_VALIDO = "00000000-0000-4000-8000-000000000001";
const encoderUtf8 = new TextEncoder();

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
  buscarPerfil: vi.fn(),
  chamadasRpc: [] as Array<{ nome: string; args: unknown }>,
  insertsNotificacoes: [] as unknown[],
  insertsLog: [] as unknown[],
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
      if (tabela === "profiles") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              single: () => h.buscarPerfil(id),
            }),
          }),
        };
      }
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
          insert: (linha: unknown) => {
            h.insertsLog.push(linha);
            return {
              select: () => ({
                single: () =>
                  Promise.resolve({ data: { id: "log-1" }, error: null }),
              }),
            };
          },
          update: h.ajustarLog,
        };
      }
      if (tabela === "notificacoes") {
        return {
          insert: (linha: unknown) => {
            h.insertsNotificacoes.push(linha);
            return Promise.resolve({ error: null });
          },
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
    rpc: (nome: string, args?: { p_segment?: string }) => {
      h.chamadasRpc.push({ nome, args });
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

function criarAlvos(total: number, sufixoEndpoint = "") {
  return Array.from({ length: total }, (_, i) => ({
    user_id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    endpoint: `https://push.example/${i + 1}${sufixoEndpoint}`,
    p256dh: `p${i + 1}`,
    auth: `a${i + 1}`,
  }));
}

function bytesDoBody(chamada: unknown[]): number {
  const opcoes = chamada[1] as { body: unknown };
  return encoderUtf8.encode(JSON.stringify(opcoes.body)).byteLength;
}

describe("T33-A — AdminPushView chunking (<= 200 tokens / <= 180 KB UTF-8) e guarda de UUID", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    h.user = { id: "admin-1" };
    h.aparelhos = criarAlvos(3);
    h.chamadasRpc = [];
    h.insertsNotificacoes = [];
    h.insertsLog = [];
    h.buscarPerfil.mockResolvedValue({
      data: { full_name: "Maria Cliente" },
      error: null,
    });
    h.ajustarLog.mockReset().mockReturnValue({
      eq: () => Promise.resolve({ error: null }),
    });
    h.invokeSendPush
      .mockReset()
      .mockImplementation(
        async (_fn: string, opcoes: { body: { tokens: unknown[] } }) => ({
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

  async function abrirPush(targetUserId?: string) {
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(
        <AdminPushView onNavigate={vi.fn()} targetUserId={targetUserId} />,
      );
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

  it("T33-01: envio com 450 tokens fatia em lotes sequenciais <= 200 tokens e <= 180 KB, somando entregues, falharam e mortos", async () => {
    h.aparelhos = criarAlvos(450);
    let chamada = 0;
    h.invokeSendPush.mockImplementation(
      async (_fn: string, opcoes: { body: { tokens: unknown[] } }) => {
        chamada += 1;
        const n = opcoes.body.tokens.length;
        if (chamada === 1) {
          return {
            data: {
              enviados: n - 2,
              falharam: 2,
              removidas: 2,
              naoTentados: 0,
              falhas: [
                {
                  status: 410,
                  motivo: "push service respondeu 410 Gone",
                  quantidade: 2,
                },
              ],
            },
            error: null,
          };
        }
        return {
          data: {
            enviados: n,
            falharam: 0,
            removidas: 0,
            naoTentados: 0,
            falhas: [],
          },
          error: null,
        };
      },
    );

    await abrirPush();
    await escrever("Colecao nova", "Confira as pecas que chegaram hoje!");
    await dispararEnvio();

    expect(h.invokeSendPush).toHaveBeenCalledTimes(3);
    const tamanhos = h.invokeSendPush.mock.calls.map(
      (c) => (c[1] as { body: { tokens: unknown[] } }).body.tokens.length,
    );
    expect(tamanhos).toEqual([200, 200, 50]);
    for (const c of h.invokeSendPush.mock.calls) {
      expect(
        (c[1] as { body: { tokens: unknown[] } }).body.tokens.length,
      ).toBeLessThanOrEqual(LIMITE_TOKENS);
      expect(bytesDoBody(c)).toBeLessThanOrEqual(LIMITE_BYTES);
    }

    const endpointsEnviados = h.invokeSendPush.mock.calls.flatMap((c) =>
      (
        c[1] as { body: { tokens: Array<{ endpoint: string }> } }
      ).body.tokens.map((t) => t.endpoint),
    );
    expect(endpointsEnviados).toHaveLength(450);
    expect(new Set(endpointsEnviados).size).toBe(450);

    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 448 });
    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 448 de 450 aparelhos",
      expect.anything(),
    );
    expect(h.recordAction).toHaveBeenCalledWith(
      "PUSH_DISPATCH",
      expect.objectContaining({ alvos: 450 }),
      expect.objectContaining({
        status: "partial",
        entregues: 448,
        falharam: 2,
        removidas: 2,
      }),
    );
    expect(botaoDeContinuar()).toBeUndefined();
  });

  it("T33-01: envio com poucos tokens longos (> 180 KB em bytes UTF-8 reais) fatia respeitando o teto de 180 KB", async () => {
    // 10 tokens com payload multi-byte UTF-8 (~36 KB UTF-8 cada -> ~360 KB total,
    // mas < 180.000 code units UTF-16 se contasse .length).
    const sufixoMultibyte = "é".repeat(18_000); // 18k chars UTF-16 = 36.000 bytes UTF-8
    h.aparelhos = criarAlvos(10, `/${sufixoMultibyte}`);

    await abrirPush();
    await escrever("Oferta grande", "Mensagem com acentuação e emoji 🚀");
    await dispararEnvio();

    expect(h.invokeSendPush.mock.calls.length).toBeGreaterThan(1);
    for (const c of h.invokeSendPush.mock.calls) {
      expect(bytesDoBody(c)).toBeLessThanOrEqual(LIMITE_BYTES);
    }
    const endpointsEnviados = h.invokeSendPush.mock.calls.flatMap((c) =>
      (
        c[1] as { body: { tokens: Array<{ endpoint: string }> } }
      ).body.tokens.map((t) => t.endpoint),
    );
    expect(endpointsEnviados).toHaveLength(10);
    expect(new Set(endpointsEnviados).size).toBe(10);
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 10 });
    expect(h.toast.success).toHaveBeenCalledWith(
      "Envio aceito para 10 aparelhos",
    );
  });

  it("T33-01: falha no lote 2 apos lote 1 entregar oferece Continuar so para o lote 3 nunca tentado, sem duplicar lote 1 nem lote 2", async () => {
    h.aparelhos = criarAlvos(450);
    h.invokeSendPush
      .mockImplementationOnce(
        async (_fn: string, opcoes: { body: { tokens: unknown[] } }) => ({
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
    await escrever("Campanha em lotes", "Novidades imperdiveis!");
    await dispararEnvio();

    // Parou no lote 2 (lote 3 nao foi disparado).
    expect(h.invokeSendPush).toHaveBeenCalledTimes(2);
    const endpointsLote1 = (
      h.invokeSendPush.mock.calls[0][1] as {
        body: { tokens: Array<{ endpoint: string }> };
      }
    ).body.tokens.map((t) => t.endpoint);
    expect(endpointsLote1).toHaveLength(200);
    const endpointsLote2 = (
      h.invokeSendPush.mock.calls[1][1] as {
        body: { tokens: Array<{ endpoint: string }> };
      }
    ).body.tokens.map((t) => t.endpoint);
    expect(endpointsLote2).toHaveLength(200);
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 200 });
    expect(h.toast.warning).toHaveBeenCalledWith(
      "Envio aceito para 200 de 450 aparelhos",
      {
        description:
          "200 aparelhos podem já ter recebido esta campanha; Continuar envia só os 50 que nem foram tentados.",
      },
    );

    const continuar = botaoDeContinuar();
    expect(continuar?.textContent).toBe("Continuar para os 50 não tentados");

    // Continua so os 50 nunca tentados (lote 3): sem repetir lote 1 nem lote 2!
    h.invokeSendPush.mockImplementation(
      async (_fn: string, opcoes: { body: { tokens: unknown[] } }) => ({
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
    const chamadasContinuacao = h.invokeSendPush.mock.calls.slice(2);
    expect(
      chamadasContinuacao.map(
        (c) => (c[1] as { body: { tokens: unknown[] } }).body.tokens.length,
      ),
    ).toEqual([50]);

    const endpointsContinuacao = chamadasContinuacao.flatMap((c) =>
      (
        c[1] as { body: { tokens: Array<{ endpoint: string }> } }
      ).body.tokens.map((t) => t.endpoint),
    );
    expect(endpointsContinuacao).toHaveLength(50);
    const setJaDisparados = new Set([...endpointsLote1, ...endpointsLote2]);
    for (const ep of endpointsContinuacao) {
      expect(setJaDisparados.has(ep)).toBe(false);
    }
    expect(
      new Set([...endpointsLote1, ...endpointsLote2, ...endpointsContinuacao])
        .size,
    ).toBe(450);
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 250 });
    expect(botaoDeContinuar()).toBeUndefined();
  });

  it("T33-01: continuarEnvio com 450 pendentes que falha no lote 2 atualiza log com progresso e mantem so os nunca tentados", async () => {
    h.aparelhos = criarAlvos(850);
    // handleSend (850 -> [200, 200, 200, 200, 50]): lote 1 entrega, lote 2
    // falha (incerto) -> sobram 450 nunca tentados.
    h.invokeSendPush
      .mockResolvedValueOnce({
        data: { enviados: 200, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("502 no handleSend"),
      })
      // continuarEnvio (450 -> [200, 200, 50]): lote 1 entrega, lote 2 falha
      // (incerto) -> sobram 50 nunca tentados.
      .mockResolvedValueOnce({
        data: { enviados: 200, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("502 na continuacao"),
      });

    await abrirPush();
    await escrever("Grande envio", "Lotes na continuacao");
    await dispararEnvio();

    expect(botaoDeContinuar()?.textContent).toBe(
      "Continuar para os 450 não tentados",
    );
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 200 });

    await act(async () => {
      botaoDeContinuar()!.click();
    });
    await act(async () => {
      await esperar(60);
    });

    expect(h.invokeSendPush).toHaveBeenCalledTimes(4);
    expect(h.ajustarLog).toHaveBeenLastCalledWith({ recipient_count: 400 });
    expect(botaoDeContinuar()?.textContent).toBe(
      "Continuar para os 50 não tentados",
    );
    const status = hospedeiro.querySelector('[role="status"]')?.textContent;
    expect(status).toContain("200 de 450 aparelhos");
    expect(status).toContain(
      "200 aparelhos podem já ter recebido esta campanha; Continuar envia só os 50 que nem foram tentados.",
    );
  });

  it("T33-01: falha no lote 1 com entregues === 0 NAO oferece Continuar e preserva campanha", async () => {
    h.aparelhos = criarAlvos(450);
    h.invokeSendPush.mockResolvedValueOnce({
      data: null,
      error: new Error("Falha de rede no primeiro lote"),
    });

    await abrirPush();
    await escrever("Oferta importante", "Nao pode sumir do campo");
    await dispararEnvio();

    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);
    expect(botaoDeContinuar()).toBeUndefined();
    expect(h.ajustarLog).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledWith(
      "Não foi possível confirmar o envio",
      expect.anything(),
    );
    expect(
      hospedeiro.querySelector<HTMLInputElement>("#push-title")?.value,
    ).toBe("Oferta importante");
  });

  it("T33-01: lote 1 com entregues === 0 e naoTentados > 0 NAO oferece Continuar mesmo havendo lotes seguintes", async () => {
    h.aparelhos = criarAlvos(450);
    h.invokeSendPush.mockResolvedValueOnce({
      data: {
        enviados: 0,
        falharam: 20,
        naoTentados: 180,
        falhas: [
          {
            status: 503,
            motivo: "push service respondeu 503 Service Unavailable",
            quantidade: 20,
          },
        ],
      },
      error: null,
    });

    await abrirPush();
    await escrever("Oferta sem aceite", "Corpo preservado");
    await dispararEnvio();

    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);
    expect(botaoDeContinuar()).toBeUndefined();
    expect(h.ajustarLog).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledWith(
      "Nenhum dos 450 dispositivos recebeu",
      expect.objectContaining({
        description: expect.stringContaining(
          "430 dispositivos nem chegaram a ser tentados",
        ),
      }),
    );
  });

  it("T33-01: para imediatamente de enviar novos lotes se o componente desmontar no meio do envio", async () => {
    h.aparelhos = criarAlvos(450);
    let resolverLote1!: (v: unknown) => void;
    h.invokeSendPush.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverLote1 = resolve;
        }),
    );

    await abrirPush();
    await escrever("Desmontar", "Interromper lotes pendentes");
    await act(async () => {
      botao("Enviar agora para")!.click();
    });
    await confirmarEnvioSePerguntar();
    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);

    // Desmonta antes de o lote 1 responder.
    act(() => raiz.unmount());

    await act(async () => {
      resolverLote1({
        data: { enviados: 200, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      });
      await esperar(40);
    });

    // Lote 2 NUNCA pode ser disparado apos o desmonte.
    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);
  });

  it("T33-01: para imediatamente de enviar novos lotes se a conta do admin mudar no meio do envio", async () => {
    h.aparelhos = criarAlvos(450);
    let resolverLote1!: (v: unknown) => void;
    h.invokeSendPush.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverLote1 = resolve;
        }),
    );

    await abrirPush();
    await escrever("Troca de conta", "Nao continua sob outro admin");
    await act(async () => {
      botao("Enviar agora para")!.click();
    });
    await confirmarEnvioSePerguntar();
    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);

    // Troca o usuario autenticado enquanto lote 1 esta em voo.
    h.user = { id: "admin-2" };
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(<AdminPushView onNavigate={vi.fn()} />);
    });

    await act(async () => {
      resolverLote1({
        data: { enviados: 200, falharam: 0, naoTentados: 0, falhas: [] },
        error: null,
      });
      await esperar(40);
    });

    expect(h.invokeSendPush).toHaveBeenCalledTimes(1);
    expect(botaoDeContinuar()).toBeUndefined();
  });

  it("T33-02: targetUserId nao-UUID nao dispara query PostgREST em profiles nem RPC com ID invalido", async () => {
    await abrirPush("sem-custo");

    expect(h.buscarPerfil).not.toHaveBeenCalled();
    expect(
      h.chamadasRpc.some(
        (c) => (c.args as { p_segment?: string })?.p_segment === "sem-custo",
      ),
    ).toBe(false);
    expect(hospedeiro.textContent).not.toContain(
      "Mensagem para Cliente Específico",
    );
    expect(hospedeiro.textContent).toContain("Todos os clientes");
  });

  it("T33-02: targetUserId com UUID valido e aceito normalmente e consulta profiles + RPC", async () => {
    await abrirPush(UUID_VALIDO);

    expect(h.buscarPerfil).toHaveBeenCalledWith(UUID_VALIDO);
    expect(
      h.chamadasRpc.some(
        (c) => (c.args as { p_segment?: string })?.p_segment === UUID_VALIDO,
      ),
    ).toBe(true);
    expect(hospedeiro.textContent).toContain(
      "Mensagem para Cliente Específico",
    );
    expect(hospedeiro.textContent).toContain("Cliente: Maria Cliente");
  });

  it("T33-02: AdminArea descarta selectedProductId nao-UUID ao abrir admin-push e repassa UUID valido", async () => {
    const { AdminArea } = await import("@/components/layouts/AdminArea");

    await act(async () => {
      raiz.render(
        <AdminArea
          currentView="admin-push"
          onNavigate={vi.fn()}
          selectedProductId="estoque-baixo"
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={true}
        />,
      );
    });
    await act(async () => {
      await esperar(80);
    });

    expect(h.buscarPerfil).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain(
      "Mensagem para Cliente Específico",
    );

    await act(async () => {
      raiz.render(
        <AdminArea
          currentView="admin-push"
          onNavigate={vi.fn()}
          selectedProductId={UUID_VALIDO}
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={true}
        />,
      );
    });
    await act(async () => {
      await esperar(80);
    });

    expect(h.buscarPerfil).toHaveBeenCalledWith(UUID_VALIDO);
    expect(hospedeiro.textContent).toContain(
      "Mensagem para Cliente Específico",
    );
  });
});
