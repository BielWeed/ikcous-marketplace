// @vitest-environment jsdom
import { resetarCachePasskey } from "@/lib/passkey-login";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cadastrarPasskey = vi.fn();
const listarPasskeys = vi.fn();
const removerPasskey = vi.fn();
const fetchProfile = vi.fn();
const updateProfile = vi.fn();
const updatePassword = vi.fn();

// Referências estáveis para não reabrir o efeito de carga de perfil a cada render.
const USUARIO = { id: "cliente-1", email: "cliente@example.com" };
const PERFIL = { avatar_url: null, cover_url: null };

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: USUARIO,
    profile: PERFIL,
    fetchProfile,
    updateProfile,
    updatePassword,
    cadastrarPasskey,
  }),
}));

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://loja-falsa.supabase.co",
  lerChaveSupabase: () => "chave-publica-falsa",
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      passkey: {
        list: listarPasskeys,
        delete: removerPasskey,
      },
    },
    rpc: vi.fn().mockResolvedValue({
      data: [{ full_name: "Pessoa Fictícia", whatsapp: "" }],
      error: null,
    }),
  },
}));

// @ts-expect-error flag interna de testes do React.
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
class PublicKeyCredentialStub {}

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

function botaoPorTexto(texto: string) {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("AccountSettingsView — seção Digital ou rosto na aba Segurança", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    resetarCachePasskey();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("PublicKeyCredential", PublicKeyCredentialStub);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla Chrome");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    resetarCachePasskey();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarNaAbaDeSeguranca() {
    const { AccountSettingsView } = await import(
      "@/views/customer/AccountSettingsView"
    );
    await act(async () => {
      raiz.render(<AccountSettingsView />);
    });

    const abaSeguranca = botaoPorTexto("Segurança");
    expect(abaSeguranca).toBeTruthy();
    await act(async () => {
      abaSeguranca!.click();
    });

    await esperarAte(() => document.getElementById("new_password") !== null);
  }

  it("não exibe a seção Digital ou rosto quando passkeys_enabled é false", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ passkeys_enabled: false }),
      }),
    );

    await montarNaAbaDeSeguranca();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(hospedeiro.textContent).not.toContain("Digital ou rosto");
    expect(botaoPorTexto("Cadastrar neste aparelho")).toBeUndefined();
    expect(listarPasskeys).not.toHaveBeenCalled();
  });

  it("exibe a seção quando ligado, lista aparelhos, cadastra e pede confirmação para remover", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ passkeys_enabled: true }),
      }),
    );
    listarPasskeys
      .mockResolvedValueOnce({
        data: [
          {
            id: "pk-1",
            friendly_name: "Celular da loja",
            created_at: "2026-12-01T15:00:00Z",
          },
          {
            id: "pk-2",
            friendly_name: "",
            created_at: "2026-12-05T15:00:00Z",
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "pk-1",
            friendly_name: "Celular da loja",
            created_at: "2026-12-01T15:00:00Z",
          },
          {
            id: "pk-2",
            friendly_name: "",
            created_at: "2026-12-05T15:00:00Z",
          },
          {
            id: "pk-3",
            friendly_name: "Novo aparelho",
            created_at: "2026-12-09T15:00:00Z",
          },
        ],
        error: null,
      });
    cadastrarPasskey.mockResolvedValue({ ok: true });
    removerPasskey.mockResolvedValue({ error: null });

    await montarNaAbaDeSeguranca();
    await esperarAte(() =>
      (hospedeiro.textContent ?? "").includes("Celular da loja"),
    );

    expect(hospedeiro.textContent).toContain("Digital ou rosto");
    expect(hospedeiro.textContent).toContain(
      "Se a loja mudar de endereço, você precisará cadastrar de novo. Sua senha e o Google continuam funcionando.",
    );
    expect(hospedeiro.textContent).toContain("Celular da loja");
    expect(hospedeiro.textContent).toContain("Aparelho");
    expect(hospedeiro.textContent).toContain("01/12/2026");

    // Cadastrar neste aparelho chama cadastrarPasskey e recarrega a lista.
    const btnCadastrar = botaoPorTexto("Cadastrar neste aparelho")!;
    expect(btnCadastrar.type).toBe("button");
    await act(async () => {
      btnCadastrar.click();
    });
    await esperarAte(() =>
      (hospedeiro.textContent ?? "").includes("Novo aparelho"),
    );
    expect(cadastrarPasskey).toHaveBeenCalledTimes(1);
    expect(listarPasskeys).toHaveBeenCalledTimes(2);

    // Remover exige confirmação simples antes de chamar delete.
    const primeiroBotaoRemover = () =>
      [...hospedeiro.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Remover",
      ) as HTMLButtonElement | undefined;
    expect(primeiroBotaoRemover()).toBeDefined();

    await act(async () => {
      primeiroBotaoRemover()!.click();
    });
    expect(hospedeiro.textContent).toContain("Remover este aparelho?");
    expect(removerPasskey).not.toHaveBeenCalled();

    // Cancelar não remove.
    await act(async () => {
      botaoPorTexto("Cancelar")!.click();
    });
    expect(hospedeiro.textContent).not.toContain("Remover este aparelho?");
    expect(removerPasskey).not.toHaveBeenCalled();

    // Confirmar chama delete({ passkeyId }) e tira o item da lista.
    await act(async () => {
      primeiroBotaoRemover()!.click();
    });
    await act(async () => {
      botaoPorTexto("Confirmar")!.click();
    });
    expect(removerPasskey).toHaveBeenCalledTimes(1);
    expect(removerPasskey).toHaveBeenCalledWith({ passkeyId: "pk-1" });
    expect(hospedeiro.textContent).not.toContain("Celular da loja");
  });
});
