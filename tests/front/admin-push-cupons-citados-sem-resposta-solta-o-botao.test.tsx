// @vitest-environment jsdom
//
// Avisar clientes: conferir cupons citados no texto nao pode travar o botao
// se a rede pendurar em `coupons`, na nova tentativa sem `alcance` ou em
// `cupom_clientes`. Passado o prazo, o botao volta e nada e enviado.
import { PRAZO_DA_CONSULTA_DO_PAINEL_MS } from "@/lib/prazo-da-requisicao";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmarEnvioSePerguntar } from "./confirma-envio-para-todos";

type EtapaPendurada = "coupons" | "couponsSemAlcance" | "lista" | null;

const {
  ADMIN_ID,
  CLIENTE_ID,
  CUPOM_ID,
  LOG_ID,
  estado,
  invokeSendPush,
  toastError,
  toastSuccess,
} = vi.hoisted(() => ({
  ADMIN_ID: "11111111-1111-4111-8111-111111111111",
  CLIENTE_ID: "22222222-2222-4222-8222-222222222222",
  CUPOM_ID: "33333333-3333-4333-8333-333333333333",
  LOG_ID: "44444444-4444-4444-8444-444444444444",
  estado: {
    pendurar: null as EtapaPendurada,
    consultasCoupons: 0,
    consultasLista: 0,
    aparelhos: [] as Record<string, unknown>[],
  },
  invokeSendPush: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

function pendurada() {
  return new Promise<never>(() => undefined);
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: ADMIN_ID } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { realTimeSalesAlerts: false, enableCoupons: true },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ isSupported: false, subscribe: vi.fn() }),
}));
vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError, warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "push_subscriptions") {
        return {
          select: () =>
            Promise.resolve({ count: estado.aparelhos.length, error: null }),
        };
      }
      if (tabela === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({ data: { full_name: "Ana" }, error: null }),
            }),
          }),
        };
      }
      if (tabela === "coupons") {
        return {
          select: (colunas: string) => ({
            or: () => {
              estado.consultasCoupons += 1;
              if (estado.pendurar === "coupons") return pendurada();
              if (estado.pendurar === "couponsSemAlcance") {
                if (colunas.includes("alcance")) {
                  return Promise.resolve({
                    data: null,
                    error: {
                      code: "42703",
                      message: "column coupons.alcance does not exist",
                    },
                  });
                }
                return pendurada();
              }
              return Promise.resolve({
                data: [
                  {
                    id: CUPOM_ID,
                    code: "VERAO10",
                    active: true,
                    valid_until: null,
                    usage_limit: null,
                    usage_count: 0,
                    alcance: "exclusivo",
                  },
                ],
                error: null,
              });
            },
          }),
        };
      }
      if (tabela === "cupom_clientes") {
        const consulta = {
          eq: () => consulta,
          maybeSingle: () => {
            estado.consultasLista += 1;
            if (estado.pendurar === "lista") return pendurada();
            return Promise.resolve({ data: null, error: null });
          },
        };
        return { select: () => consulta };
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
                Promise.resolve({ data: { id: LOG_ID }, error: null }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (tabela === "notificacoes") {
        return { insert: () => Promise.resolve({ error: null }) };
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              range: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
        }),
      };
    },
    rpc: (nome: string) => {
      if (nome === "get_segmented_push_count") {
        return Promise.resolve({ data: estado.aparelhos.length, error: null });
      }
      const consulta = {
        order: () => consulta,
        range: () => Promise.resolve({ data: estado.aparelhos, error: null }),
      };
      return consulta;
    },
    functions: { invoke: invokeSendPush },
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

describe("Avisar clientes: conferencia de cupons sem resposta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    estado.pendurar = null;
    estado.consultasCoupons = 0;
    estado.consultasLista = 0;
    estado.aparelhos = [
      {
        user_id: CLIENTE_ID,
        endpoint: "https://push.exemplo/1",
        p256dh: "p",
        auth: "a",
      },
    ];
    invokeSendPush.mockResolvedValue({
      data: { enviados: 1, falharam: 0, falhas: [] },
      error: null,
    });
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
    vi.useRealTimers();
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function abrirTela(targetUserId?: string) {
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(
        <AdminPushView onNavigate={vi.fn()} targetUserId={targetUserId} />,
      );
    });
    await act(async () => {
      await esperar(80);
    });
  }

  function digitar(el: HTMLInputElement | HTMLTextAreaElement, valor: string) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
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
      await esperar(260);
    });
  }

  const botao = (trecho: string) =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(trecho),
    ) as HTMLButtonElement | undefined;

  function relogioFalso() {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout"],
      shouldAdvanceTime: true,
    });
  }

  async function tocarEmEnviar() {
    await act(async () => {
      botao("Enviar agora para")!.click();
    });
    await confirmarEnvioSePerguntar();
  }

  async function passarOPrazo() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS + 1);
    });
  }

  it.each<{
    nome: string;
    etapa: EtapaPendurada;
    cliente?: string;
    esperadoCoupons: number;
    esperadoLista: number;
  }>([
    {
      nome: "consulta de cupons pendurada",
      etapa: "coupons",
      esperadoCoupons: 1,
      esperadoLista: 0,
    },
    {
      nome: "nova tentativa sem alcance pendurada",
      etapa: "couponsSemAlcance",
      esperadoCoupons: 2,
      esperadoLista: 0,
    },
    {
      nome: "lista do cupom exclusivo pendurada",
      etapa: "lista",
      cliente: CLIENTE_ID,
      esperadoCoupons: 1,
      esperadoLista: 1,
    },
  ])(
    "$nome: passado o prazo, solta o botao, avisa e nao envia",
    async ({ etapa, cliente, esperadoCoupons, esperadoLista }) => {
      await abrirTela(cliente);
      await escrever("Oferta", "Use o cupom VERAO10 hoje.");
      estado.pendurar = etapa;
      relogioFalso();

      await tocarEmEnviar();
      expect(botao("Enviando Notificação")).toBeDefined();

      await passarOPrazo();

      expect(estado.consultasCoupons).toBe(esperadoCoupons);
      expect(estado.consultasLista).toBe(esperadoLista);
      expect(botao("Enviando Notificação")).toBeUndefined();
      const voltou = botao("Enviar agora para");
      expect(voltou).toBeDefined();
      expect(voltou!.disabled).toBe(false);
      expect(toastError).toHaveBeenCalledWith(
        expect.stringContaining("Não consegui conferir"),
        expect.any(Object),
      );
      expect(invokeSendPush).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
    },
  );
});
