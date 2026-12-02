// @vitest-environment jsdom
//
// Trocar a senha em Conta > Segurança: o servidor de login (GoTrue) recusa
// senha com MAIS DE 72 BYTES (UTF-8: letra acentuada = 2, emoji = 4). A tela
// só conferia o mínimo (8); quem digitava uma frase longa ouvia "Não foi
// possível atualizar sua senha" sem saber o motivo. Agora a tela confere o
// teto ANTES de enviar: avisa (toast — esta tela não tem mensagem fixa
// embaixo do campo, o aviso do mínimo também é toast) e NÃO chama o servidor.
//
// Prova nos dois sentidos: 72 bytes exatos chegam ao `updatePassword`, 73 não;
// 40 "é" (80 bytes) barra, 72 letras ASCII passam. O mínimo (8) não mudou.
//
// Mesmo padrão de senha-minima-e-oito-nas-duas-telas.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updatePassword = vi.fn();
const fetchProfile = vi.fn();
const updateProfile = vi.fn();

const USUARIO = { id: "cliente-1", email: "cliente@example.com" };

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: USUARIO,
    profile: { avatar_url: null, cover_url: null },
    fetchProfile,
    updateProfile,
    updatePassword,
    isPasswordRecovery: false,
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja de Teste",
      storeCity: "Cidade",
      storeState: "SP",
    },
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { user: USUARIO } },
        error: null,
      }),
      updateUser: vi.fn(),
    },
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);
vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);

// Literal de propósito: não importa a constante da implementação.
const FRASE =
  "Use uma senha de até 72 letras e números (acentos contam em dobro).";

async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 10 } = {},
) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(
        `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
      );
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    });
  }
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

function localizarBotaoPorTexto(texto: string) {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function submeterFormularioUnico() {
  const form = document.body.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("AccountSettingsView — senha longa demais avisa antes de enviar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    updatePassword.mockResolvedValue(true);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function abrirSeguranca() {
    const { AccountSettingsView } = await import(
      "@/views/customer/AccountSettingsView"
    );
    await act(async () => {
      raiz.render(<AccountSettingsView />);
    });
    await act(async () => {
      localizarBotaoPorTexto("Segurança")!.click();
    });
    await esperarAte(() => document.getElementById("new_password") !== null);
  }

  async function preencherEEnviar(senha: string, confirmacao = senha) {
    digitar("new_password", senha);
    digitar("confirm_password", confirmacao);
    await submeterFormularioUnico();
  }

  it.each([
    ["73 bytes (um acima do teto)", "a".repeat(73)],
    ["40 letras acentuadas (80 bytes)", "é".repeat(40)],
    ["19 emojis (76 bytes)", "😀".repeat(19)],
  ])("%s: não chega ao servidor e avisa o limite", async (_nome, senha) => {
    const { toast } = await import("sonner");
    await abrirSeguranca();
    await preencherEEnviar(senha);

    expect(updatePassword).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(FRASE);
  });

  it.each([
    ["72 letras ASCII (72 bytes)", "a".repeat(72)],
    ["36 letras acentuadas (72 bytes)", "é".repeat(36)],
    ["18 emojis (72 bytes)", "😀".repeat(18)],
  ])(
    "limite: %s chegam ao servidor exatamente como digitadas",
    async (_nome, senha) => {
      const { toast } = await import("sonner");
      await abrirSeguranca();
      await preencherEEnviar(senha);

      expect(updatePassword).toHaveBeenCalledExactlyOnceWith(senha);
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it("senha longa e confirmação diferente: segue valendo o aviso de 'não coincidem' (que já vinha primeiro)", async () => {
    const { toast } = await import("sonner");
    await abrirSeguranca();
    await preencherEEnviar("é".repeat(40), "outra-coisa-qualquer");

    expect(updatePassword).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(
      "As senhas não coincidem",
    );
  });

  it("a regra de mínimo não mudou: 7 letras seguem recusadas com a frase do mínimo", async () => {
    const { toast } = await import("sonner");
    await abrirSeguranca();
    await preencherEEnviar("abdefgh");

    expect(updatePassword).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(
      "A senha deve ter pelo menos 8 caracteres",
    );
  });

  it("depois do aviso, corrigir para uma senha dentro do teto e reenviar funciona", async () => {
    await abrirSeguranca();
    await preencherEEnviar("é".repeat(40));
    expect(updatePassword).not.toHaveBeenCalled();

    await preencherEEnviar("é".repeat(36));
    expect(updatePassword).toHaveBeenCalledExactlyOnceWith("é".repeat(36));
  });
});
