// @vitest-environment jsdom
/**
 * AdminLoginView — proteção síncrona contra duplo submit em `handleSubmit`:
 * 1. Dois `requestSubmit()` no mesmo `act` chamam `login` só 1 vez.
 * 2. Não sobrescreve `camposEditados.current`: editar o campo enquanto o 1º
 *    login está em voo continua descartando o erro stale de credenciais.
 * 3. Destrava no `finally` após falha ou rejeição, permitindo nova tentativa.
 */
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const login = vi.fn();

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ login }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function adiar<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: Error) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

describe("AdminLoginView — duplo submit síncrono chama login 1x e preserva camposEditados", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    login.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function montarEPreencher() {
    const { AdminLoginView } = await import("@/views/admin/AdminLoginView");
    const onLogin = vi.fn();
    await act(async () => {
      raiz.render(<AdminLoginView onLogin={onLogin} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      digitar("admin-email", "lojista@fixture.invalid");
      digitar("admin-password", "senha-antiga");
    });
    return {
      onLogin,
      form: hospedeiro.querySelector<HTMLFormElement>("form")!,
    };
  }

  it("dois submits no mesmo act chamam login 1 vez e preservam camposEditados para descartar erro stale", async () => {
    const pendente = adiar<{
      success: boolean;
      error?: { status: number; message: string };
    }>();
    login.mockReturnValueOnce(pendente.promessa);
    const { form } = await montarEPreencher();

    await act(async () => {
      form.requestSubmit();
      form.requestSubmit();
    });

    expect(login).toHaveBeenCalledTimes(1);
    expect(login).toHaveBeenCalledWith(
      "lojista@fixture.invalid",
      "senha-antiga",
      "admin",
    );

    // Lojista corrige a senha enquanto o 1º login ainda está em voo.
    await act(async () => {
      digitar("admin-password", "senha-nova");
    });

    // O 1º login responde 400: como camposEditados foi preservado (o 2º submit
    // não o sobrescreveu), o erro stale não aparece na tela.
    await act(async () => {
      pendente.resolver({
        success: false,
        error: { status: 400, message: "Invalid login credentials" },
      });
      await Promise.resolve();
    });

    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(["falha", "rejeicao"] as const)(
    "destrava no finally após %s e aceita nova tentativa",
    async (desfecho) => {
      const pendente = adiar<{
        success: boolean;
        error?: { status: number; message: string };
      }>();
      login.mockReturnValueOnce(pendente.promessa);
      const { form, onLogin } = await montarEPreencher();

      await act(async () => {
        form.requestSubmit();
        form.requestSubmit();
      });
      expect(login).toHaveBeenCalledTimes(1);

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      await act(async () => {
        if (desfecho === "falha") {
          pendente.resolver({
            success: false,
            error: { status: 429, message: "Too many requests" },
          });
        } else {
          pendente.rejeitar(new Error("falha de rede"));
        }
        await Promise.resolve();
      });
      erroConsole.mockRestore();

      expect(hospedeiro.querySelector('[role="alert"]')).not.toBeNull();

      login.mockResolvedValueOnce({ success: true });
      await act(async () => {
        form.requestSubmit();
      });
      expect(login).toHaveBeenCalledTimes(2);
      expect(onLogin).toHaveBeenCalledTimes(1);
    },
  );
});
