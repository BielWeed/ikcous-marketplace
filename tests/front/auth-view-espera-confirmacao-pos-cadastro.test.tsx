// @vitest-environment jsdom
//
// REENVIO DA CONFIRMAÇÃO PÓS-CADASTRO (AuthView + AuthProvider reais):
//
// 1) O servidor impõe 60 s entre envios de confirmação (como na recuperação).
//    Logo após concluir o cadastro, o botão "Reenviar link" já nasce
//    desabilitado com contagem regressiva de 60 s — sem convidar a clicar na
//    hora e levar 429.
// 2) Se um reenvio falhar com HTTP 429 (`over_email_send_rate_limit`), a espera
//    de 60 s também é armada (no `finally`, igual à recuperação), em vez de
//    deixar o botão solto para martelar o servidor.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      getUser: vi.fn(),
      onAuthStateChange: vi.fn(),
      signOut: vi.fn(),
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      updateUser: vi.fn(),
      resend: vi.fn(),
      resetPasswordForEmail: vi.fn(),
    },
    rpc: vi.fn(),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({ data: null, error: { message: "não usado" } }),
        }),
      }),
    })),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeCity: "Sao Paulo", storeState: "SP" } }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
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

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botao(texto: string): HTMLButtonElement {
  const achado = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
  if (!achado) throw new Error(`Botão não encontrado: ${texto}`);
  return achado as HTMLButtonElement;
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const ERRO_429 = {
  status: 429,
  code: "over_email_send_rate_limit",
  message: "For security purposes, you can only request this after 45 seconds.",
};

describe("AuthView — espera de 60s na confirmação pós-cadastro e após 429", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) }),
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    vi.resetModules();
    const { AuthProvider } = await import("@/contexts/AuthContext");
    const { AuthView } = await import("@/views/shared/AuthView");
    const { supabase } = await import("@/lib/supabase");
    const { toast } = await import("sonner");

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });
    vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    } as unknown as ReturnType<typeof supabase.auth.onAuthStateChange>);

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <AuthView onNavigate={vi.fn()} />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    return { supabase, toast };
  }

  async function cadastrarComSucesso() {
    const { supabase, toast } = await montar();
    vi.mocked(supabase.auth.signUp).mockResolvedValue({
      data: {
        user: { id: "usuario-ficticio", email: "cliente@exemplo.test" },
        session: null,
      },
      error: null,
    } as never);

    await act(async () => botao("CADASTRO").click());
    await act(async () => {
      digitar("fullName", "Cliente Fictícia");
      digitar("phone", "11999999999");
      digitar("email", "cliente@exemplo.test");
      digitar("password", "senha12345");
    });
    await act(async () => {
      botao("FINALIZAR REGISTRO").click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain("Verifique seu e-mail");
    return { supabase, toast };
  }

  it("após o cadastro, o botão de reenvio nasce desabilitado com contagem de 60s e só libera ao final", async () => {
    const { supabase } = await cadastrarComSucesso();

    const reenviar = botao("Reenviar em 60s");
    expect(reenviar.disabled).toBe(true);

    // Clique durante a espera não dispara novo envio.
    await act(async () => reenviar.click());
    expect(supabase.auth.resend).not.toHaveBeenCalled();

    // Aos 30 s (antigo intervalo) a espera continua valendo.
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(reenviar.disabled).toBe(true);
    expect(reenviar.textContent).toBe("Reenviar em 30s");

    // Faltando 1 s ainda não libera.
    await act(async () => vi.advanceTimersByTime(29_000));
    expect(reenviar.disabled).toBe(true);
    expect(reenviar.textContent).toBe("Reenviar em 1s");

    // Completados os 60 s, libera o reenvio.
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(reenviar.disabled).toBe(false);
    expect(reenviar.textContent).toBe("Reenviar link");
  });

  it("após reenvio que falha com 429, avisa e também arma a espera de 60s", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { supabase, toast } = await cadastrarComSucesso();
    vi.mocked(supabase.auth.resend).mockResolvedValue({
      data: { user: null, session: null },
      error: ERRO_429,
    } as never);

    // Aguarda a espera pós-cadastro liberar para tentar reenviar.
    await act(async () => vi.advanceTimersByTime(60_000));
    const reenviar = botao("Reenviar link");
    expect(reenviar.disabled).toBe(false);

    await act(async () => {
      reenviar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(supabase.auth.resend).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.error).mock.calls[0]?.[0])).toMatch(
      /Muitas tentativas/,
    );
    expect(reenviar.disabled).toBe(true);
    expect(reenviar.textContent).toBe("Reenviar em 60s");

    // Novo clique durante a espera pós-429 é ignorado.
    await act(async () => reenviar.click());
    expect(supabase.auth.resend).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTime(30_000));
    expect(reenviar.disabled).toBe(true);
    expect(reenviar.textContent).toBe("Reenviar em 30s");

    await act(async () => vi.advanceTimersByTime(30_000));
    expect(reenviar.disabled).toBe(false);
    expect(reenviar.textContent).toBe("Reenviar link");
  });

  it("no login (e-mail não confirmado), reenvio com 429 também arma a espera de 60s", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { supabase } = await montar();
    vi.mocked(supabase.auth.signInWithPassword).mockResolvedValue({
      data: { user: null, session: null },
      error: {
        status: 400,
        code: "email_not_confirmed",
        message: "Email not confirmed",
      },
    } as never);
    vi.mocked(supabase.auth.resend).mockResolvedValue({
      data: { user: null, session: null },
      error: ERRO_429,
    } as never);

    await act(async () => {
      digitar("email", "cliente@exemplo.test");
      digitar("password", "senha12345");
    });
    await act(async () => {
      botao("ENTRAR AGORA").click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    const reenviar = botao("Reenviar link de confirmação");
    await act(async () => {
      reenviar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });

    expect(supabase.auth.resend).toHaveBeenCalledTimes(1);
    expect(reenviar.disabled).toBe(true);
    expect(reenviar.textContent).toBe("Reenviar em 60s");

    await act(async () => vi.advanceTimersByTime(60_000));
    expect(reenviar.disabled).toBe(false);
    expect(reenviar.textContent).toBe("Reenviar link de confirmação");
  });
});
