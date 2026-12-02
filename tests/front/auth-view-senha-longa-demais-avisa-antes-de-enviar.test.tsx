// @vitest-environment jsdom
//
// O servidor de login (GoTrue) recusa senha com MAIS DE 72 BYTES (UTF-8:
// letra acentuada = 2, emoji = 4) com um 400 que a tela traduzia para "Não foi
// possível concluir o cadastro" — a pessoa com frase-senha longa ficava presa
// sem saber o motivo. Agora o cadastro e a nova senha (recuperação) conferem o
// teto ANTES de enviar: marcam o campo, dizem o limite embaixo dele, avisam
// (toast), focam o campo e NÃO chamam o servidor.
//
// Prova nos dois sentidos: 72 bytes exatos chegam ao servidor (o limite é
// inclusivo), 73 não. A régua é bytes, não letras: 40 "é" (80 bytes) barra,
// 72 letras ASCII passam. A regra de mínimo (8) não mudou.
//
// Mesmo padrão de auth-view-cadastro-whatsapp-e-senha-marcam-e-focam-o-campo.test.tsx
// (cadastro) e senha-minima-e-oito-nas-duas-telas.test.tsx (nova senha).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signUp = vi.fn();
const updatePassword = vi.fn();
let emRecuperacao = false;

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: null,
    login: vi.fn(),
    signUp,
    resetPassword: vi.fn(),
    updatePassword,
    resendConfirmationEmail: vi.fn(),
    isPasswordRecovery: emRecuperacao,
    setIsPasswordRecovery: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeCity: "Sao Paulo", storeState: "SP" },
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Literal de propósito: não importa a constante da implementação.
const FRASE =
  "Use uma senha de até 72 letras e números (acentos contam em dobro).";

const SENHA_72_BYTES_ASCII = "a".repeat(72);
const SENHA_73_BYTES = "a".repeat(73);
const SENHA_80_BYTES_ACENTUADA = "é".repeat(40); // 40 letras, 80 bytes
const SENHA_72_BYTES_ACENTUADA = "é".repeat(36); // 36 letras, 72 bytes
const SENHA_72_BYTES_EMOJI = "😀".repeat(18); // 18 emojis, 72 bytes
const SENHA_76_BYTES_EMOJI = "😀".repeat(19); // 19 emojis, 76 bytes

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
  const botao = [...document.body.querySelectorAll("button")].find(
    (elemento) => elemento.textContent?.trim() === texto,
  );
  expect(botao).toBeDefined();
  return botao as HTMLButtonElement;
}

const campo = (id: string) => document.getElementById(id) as HTMLInputElement;
const invalido = (id: string) => campo(id).getAttribute("aria-invalid");
const descritoPor = (id: string) =>
  (campo(id).getAttribute("aria-describedby") ?? "").split(/\s+/);

describe("AuthView — senha longa demais avisa antes de enviar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    signUp.mockReset().mockResolvedValue(true);
    updatePassword.mockReset().mockResolvedValue(true);
    vi.mocked(toast.error).mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    emRecuperacao = false;
    vi.restoreAllMocks();
  });

  describe("cadastro", () => {
    async function abrirCadastro() {
      const { AuthView } = await import("@/views/shared/AuthView");
      await act(async () => raiz.render(<AuthView onNavigate={vi.fn()} />));
      await act(async () => localizarBotaoPorTexto("CADASTRO").click());
    }

    async function preencherEEnviar(dados: {
      phone?: string;
      password: string;
    }) {
      await act(async () => {
        digitar("fullName", "Pessoa Teste");
        digitar("phone", dados.phone ?? "11999999999");
        digitar("email", "pessoa@example.com");
        digitar("password", dados.password);
      });
      await act(async () =>
        localizarBotaoPorTexto("FINALIZAR REGISTRO").click(),
      );
    }

    it.each([
      ["73 bytes (um acima do teto)", SENHA_73_BYTES],
      ["40 letras acentuadas (80 bytes)", SENHA_80_BYTES_ACENTUADA],
      ["19 emojis (76 bytes)", SENHA_76_BYTES_EMOJI],
    ])(
      "%s: não chega ao servidor, marca o campo, diz o limite embaixo, avisa e foca",
      async (_nome, senha) => {
        await abrirCadastro();
        await preencherEEnviar({ password: senha });

        expect(signUp).not.toHaveBeenCalled();
        expect(invalido("password")).toBe("true");
        expect(document.activeElement).toBe(campo("password"));
        expect(invalido("phone")).not.toBe("true");

        const ids = descritoPor("password");
        expect(ids).toContain("password-dica");
        const idDoErro = ids.find((id) => id !== "" && id !== "password-dica");
        expect(idDoErro).toBeTruthy();
        const mensagem = document.getElementById(idDoErro!);
        expect(mensagem?.textContent).toBe(FRASE);
        // a mensagem mora no mesmo bloco do campo, não no fim da tela
        expect(mensagem?.parentElement?.contains(campo("password"))).toBe(true);

        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(FRASE);
      },
    );

    it.each([
      ["72 letras ASCII (72 bytes)", SENHA_72_BYTES_ASCII],
      ["36 letras acentuadas (72 bytes)", SENHA_72_BYTES_ACENTUADA],
      ["18 emojis (72 bytes)", SENHA_72_BYTES_EMOJI],
    ])(
      "limite: %s chegam ao servidor exatamente como digitadas",
      async (_nome, senha) => {
        await abrirCadastro();
        await preencherEEnviar({ password: senha });

        expect(signUp).toHaveBeenCalledTimes(1);
        expect(signUp.mock.calls[0]?.[1]).toBe(senha);
        expect(toast.error).not.toHaveBeenCalled();
      },
    );

    it("a regra de mínimo não mudou: 7 letras seguem recusadas com a frase do mínimo", async () => {
      await abrirCadastro();
      await preencherEEnviar({ password: "1234567" });

      expect(signUp).not.toHaveBeenCalled();
      expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(
        "A senha deve ter pelo menos 8 caracteres.",
      );
      const idDoErro = descritoPor("password").find(
        (id) => id !== "" && id !== "password-dica",
      );
      expect(document.getElementById(idDoErro!)?.textContent).toBe(
        "A senha deve ter pelo menos 8 caracteres.",
      );
    });

    it("voltar a digitar na senha limpa a marca e a mensagem do limite, e uma senha dentro do teto envia", async () => {
      await abrirCadastro();
      await preencherEEnviar({ password: SENHA_80_BYTES_ACENTUADA });
      expect(invalido("password")).toBe("true");

      await act(async () => digitar("password", SENHA_72_BYTES_ACENTUADA));
      expect(invalido("password")).not.toBe("true");
      expect(descritoPor("password")).toEqual(["password-dica"]);
      expect(hospedeiro.textContent).not.toContain(FRASE);

      await act(async () =>
        localizarBotaoPorTexto("FINALIZAR REGISTRO").click(),
      );
      expect(signUp).toHaveBeenCalledTimes(1);
      expect(signUp.mock.calls[0]?.[1]).toBe(SENHA_72_BYTES_ACENTUADA);
    });

    it("WhatsApp errado e senha longa: os dois marcados, o foco vai para o WhatsApp (primeiro da tela) e o aviso é o do WhatsApp", async () => {
      await abrirCadastro();
      await preencherEEnviar({
        phone: "1199",
        password: SENHA_80_BYTES_ACENTUADA,
      });

      expect(signUp).not.toHaveBeenCalled();
      expect(invalido("phone")).toBe("true");
      expect(invalido("password")).toBe("true");
      expect(document.activeElement).toBe(campo("phone"));
      expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toMatch(
        /Confira o WhatsApp/,
      );
      // e a mensagem do limite está no campo, para quando a pessoa chegar nele
      expect(hospedeiro.textContent).toContain(FRASE);
    });
  });

  describe("nova senha (recuperação)", () => {
    async function abrirNovaSenha() {
      emRecuperacao = true;
      const { AuthView } = await import("@/views/shared/AuthView");
      await act(async () =>
        raiz.render(<AuthView onNavigate={vi.fn()} onSuccess={vi.fn()} />),
      );
      expect(campo("password-confirmacao")).toBeTruthy();
    }

    async function preencherEEnviar(senha: string, confirmacao = senha) {
      await act(async () => {
        digitar("password", senha);
        digitar("password-confirmacao", confirmacao);
      });
      await act(async () => localizarBotaoPorTexto("ATUALIZAR SENHA").click());
    }

    it.each([
      ["73 bytes (um acima do teto)", SENHA_73_BYTES],
      ["40 letras acentuadas (80 bytes)", SENHA_80_BYTES_ACENTUADA],
      ["19 emojis (76 bytes)", SENHA_76_BYTES_EMOJI],
    ])(
      "%s: não chega ao servidor, marca o campo, diz o limite embaixo, avisa e foca",
      async (_nome, senha) => {
        await abrirNovaSenha();
        await preencherEEnviar(senha);

        expect(updatePassword).not.toHaveBeenCalled();
        expect(invalido("password")).toBe("true");
        expect(document.activeElement).toBe(campo("password"));
        expect(descritoPor("password")).toEqual(["password-erro"]);
        expect(document.getElementById("password-erro")?.textContent).toBe(
          FRASE,
        );
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(FRASE);
      },
    );

    it.each([
      ["72 letras ASCII (72 bytes)", SENHA_72_BYTES_ASCII],
      ["36 letras acentuadas (72 bytes)", SENHA_72_BYTES_ACENTUADA],
      ["18 emojis (72 bytes)", SENHA_72_BYTES_EMOJI],
    ])(
      "limite: %s chegam ao servidor exatamente como digitadas",
      async (_nome, senha) => {
        await abrirNovaSenha();
        await preencherEEnviar(senha);

        expect(updatePassword).toHaveBeenCalledExactlyOnceWith(senha);
        expect(toast.error).not.toHaveBeenCalled();
      },
    );

    it("senha longa e confirmação diferente: vale o aviso do limite, não o de 'senhas diferentes'", async () => {
      await abrirNovaSenha();
      await preencherEEnviar(SENHA_80_BYTES_ACENTUADA, "outra-coisa-qualquer");

      expect(updatePassword).not.toHaveBeenCalled();
      expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(FRASE);
    });

    it("a regra de mínimo não mudou: 7 letras seguem recusadas com a frase do mínimo no campo e no aviso", async () => {
      await abrirNovaSenha();
      await preencherEEnviar("1234567");

      expect(updatePassword).not.toHaveBeenCalled();
      expect(document.getElementById("password-erro")?.textContent).toBe(
        "A senha precisa ter pelo menos 8 caracteres",
      );
      expect(vi.mocked(toast.error).mock.calls[0]?.[0]).toBe(
        "A senha deve ter pelo menos 8 caracteres.",
      );
    });

    it("voltar a digitar limpa a marca e a mensagem do limite", async () => {
      await abrirNovaSenha();
      await preencherEEnviar(SENHA_80_BYTES_ACENTUADA);
      expect(invalido("password")).toBe("true");

      await act(async () => digitar("password", SENHA_72_BYTES_ACENTUADA));

      expect(invalido("password")).not.toBe("true");
      expect(document.getElementById("password-erro")).toBeNull();
    });
  });
});
