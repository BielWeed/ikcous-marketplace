// @vitest-environment jsdom
//
// Regressão: quando "Mandar um aviso de teste" falhava no cartão do Início,
// o aviso instruía a lojista a "ligue os avisos outra vez", mas não havia
// botão para religar — só "Mandar um aviso de teste" e "Pronto".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hook = vi.hoisted(() => ({
  estado: {} as Record<string, unknown>,
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));
const auth = vi.hoisted(() => ({ isAdmin: true }));
const rede = vi.hoisted(() => ({ offline: false }));
const invoke = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    ...hook.estado,
    subscribe: hook.subscribe,
    unsubscribe: hook.unsubscribe,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => rede.offline,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja de Teste" } }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke } },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarInscricao(endpoint: string) {
  return {
    endpoint,
    toJSON: () => ({
      endpoint,
      keys: { p256dh: `p256dh-${endpoint}`, auth: `auth-${endpoint}` },
    }),
  } as unknown as PushSubscription;
}

describe("CartaoDeAvisosDoAparelho — religar avisos após falha no aviso de teste", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    hook.subscribe.mockReset();
    hook.unsubscribe.mockReset();
    invoke.mockReset();
    auth.isAdmin = true;
    rede.offline = false;
    hook.estado = {
      isSupported: true,
      permission: "default",
      subscription: null,
      semConta: false,
      sondado: true,
    };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function montar() {
    const { CartaoDeAvisosDoAparelho } = await import(
      "@/components/admin/inicio/CartaoDeAvisosDoAparelho"
    );
    await act(async () => {
      raiz.render(<CartaoDeAvisosDoAparelho />);
    });
    return CartaoDeAvisosDoAparelho;
  }

  function botao(nome: string): HTMLButtonElement | undefined {
    return Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) =>
        (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === nome,
    );
  }

  async function tocar(nome: string) {
    const alvo = botao(nome);
    if (!alvo) {
      throw new Error(
        `botão "${nome}" não encontrado em: ${hospedeiro.textContent ?? ""}`,
      );
    }
    await act(async () => {
      alvo.click();
    });
  }

  it("falha no aviso de teste oferece 'Ligar os avisos outra vez', desfaz a inscrição com defeito e cria nova", async () => {
    const antiga = criarInscricao("https://push.exemplo.test/quebrada");
    const nova = criarInscricao("https://push.exemplo.test/nova");
    const ordem: string[] = [];

    hook.subscribe
      .mockImplementationOnce(async () => {
        ordem.push("subscribe-1");
        hook.estado.permission = "granted";
        hook.estado.subscription = antiga;
        return antiga;
      })
      .mockImplementationOnce(async () => {
        ordem.push("subscribe-2");
        hook.estado.permission = "granted";
        hook.estado.subscription = nova;
        return nova;
      });
    hook.unsubscribe.mockImplementation(async () => {
      ordem.push("unsubscribe");
      hook.estado.subscription = null;
      return true;
    });

    invoke
      .mockResolvedValueOnce({
        data: { ok: false, enviados: 0, falharam: 1 },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { ok: true, enviados: 1, falharam: 0 },
        error: null,
      });

    await montar();
    await tocar("Ligar avisos neste aparelho");
    expect(botao("Ligar os avisos outra vez")).toBeUndefined();

    await tocar("Mandar um aviso de teste");
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "não foi enviado",
    );
    const botaoReligar = botao("Ligar os avisos outra vez");
    expect(botaoReligar).toBeDefined();
    expect(botaoReligar?.className).toMatch(/\bmin-h-(11|12)\b/);

    await tocar("Ligar os avisos outra vez");

    expect(ordem).toEqual(["subscribe-1", "unsubscribe", "subscribe-2"]);
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(botao("Ligar os avisos outra vez")).toBeUndefined();

    await tocar("Mandar um aviso de teste");
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1]?.[1]?.body?.tokens?.[0]?.endpoint).toBe(
      "https://push.exemplo.test/nova",
    );
    expect(hospedeiro.querySelector('[role="status"]')?.textContent).toContain(
      "Aviso de teste enviado",
    );
  });

  it("se unsubscribe() falhar ao religar, não chama subscribe() de novo e mantém alerta", async () => {
    hook.subscribe.mockResolvedValueOnce(
      criarInscricao("https://push.exemplo.test/quebrada"),
    );
    hook.unsubscribe.mockResolvedValueOnce(false);
    invoke.mockResolvedValueOnce({
      data: { ok: false, enviados: 0, falharam: 1 },
      error: null,
    });

    await montar();
    await tocar("Ligar avisos neste aparelho");
    await tocar("Mandar um aviso de teste");
    await tocar("Ligar os avisos outra vez");

    expect(hook.unsubscribe).toHaveBeenCalledTimes(1);
    expect(hook.subscribe).toHaveBeenCalledTimes(1);
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Não foi possível religar os avisos",
    );
  });

  it("se subscribe() falhar depois de unsubscribe() desligar, sai de 'Avisos ligados' e mostra erro no cartão", async () => {
    const antiga = criarInscricao("https://push.exemplo.test/quebrada");
    const Cartao = await montar();
    hook.subscribe
      .mockImplementationOnce(async () => {
        hook.estado.permission = "granted";
        hook.estado.subscription = antiga;
        return antiga;
      })
      .mockResolvedValueOnce(undefined);
    hook.unsubscribe.mockImplementationOnce(async () => {
      hook.estado.subscription = null;
      return true;
    });
    invoke.mockResolvedValueOnce({
      data: null,
      error: new Error("send-push failed"),
    });

    await tocar("Ligar avisos neste aparelho");
    await tocar("Mandar um aviso de teste");
    await tocar("Ligar os avisos outra vez");
    await act(async () => {
      raiz.render(<Cartao />);
    });

    expect(hospedeiro.textContent).not.toContain(
      "Avisos ligados neste aparelho",
    );
    expect(botao("Ligar avisos neste aparelho")).toBeDefined();
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Não foi possível ligar os avisos",
    );
  });
});
