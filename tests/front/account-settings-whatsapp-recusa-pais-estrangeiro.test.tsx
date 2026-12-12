// @vitest-environment jsdom
import { MENSAGEM_TELEFONE_ESTRANGEIRO } from "@/lib/telefone-br";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USUARIO = { id: "cliente-1", email: "cliente@example.com" };

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: USUARIO,
    profile: { avatar_url: null, cover_url: null },
    fetchProfile: vi.fn().mockResolvedValue(true),
    updateProfile: vi.fn(),
    updatePassword: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      updateUser: vi.fn(),
      getSession: () =>
        Promise.resolve({
          data: { session: { access_token: "sessao-teste", user: USUARIO } },
        }),
    },
    rpc: (nome: string) =>
      Promise.resolve(
        nome === "get_my_complete_profile"
          ? {
              data: [{ full_name: "Pessoa Teste", whatsapp: "" }],
              error: null,
            }
          : { data: null, error: null },
      ),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function digitar(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(campo, valor);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

async function esperarPerfilCarregado() {
  const inicio = Date.now();
  while (true) {
    const nome = document.getElementById(
      "full_name",
    ) as HTMLInputElement | null;
    const zap = document.getElementById("phone") as HTMLInputElement | null;
    if (nome?.value === "Pessoa Teste" && zap && !zap.disabled) return;
    if (Date.now() - inicio > 3000) throw new Error("perfil não carregou");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

describe("AccountSettingsView — recusa WhatsApp de outro país na entrada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { AccountSettingsView } = await import(
      "@/views/customer/AccountSettingsView"
    );
    await act(async () => {
      raiz.render(<AccountSettingsView />);
    });
    await esperarPerfilCarregado();
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  const telefone = () => document.getElementById("phone") as HTMLInputElement;

  it("recusa +51 987 654 321 sem mascarar como DDD 51 e limpa ao colar +55", async () => {
    await act(async () => digitar("phone", "+51 987 654 321"));

    expect(telefone().value).toBe("");
    expect(telefone().value).not.toBe("(51) 98765-4321");
    expect(telefone().getAttribute("aria-invalid")).toBe("true");
    expect(telefone().getAttribute("aria-describedby")).toBe("phone-erro");
    expect(document.getElementById("phone-erro")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => digitar("phone", "+55 34 99999-1234"));

    expect(telefone().value).toBe("(34) 99999-1234");
    expect(telefone().getAttribute("aria-invalid")).toBe("false");
    expect(telefone().getAttribute("aria-describedby")).toBeNull();
    expect(document.getElementById("phone-erro")).toBeNull();
  });

  it("mantém o número já preenchido ao colar outro país e aceita +55 (011)", async () => {
    await act(async () => digitar("phone", "+55 34 99999-1234"));
    expect(telefone().value).toBe("(34) 99999-1234");

    await act(async () => digitar("phone", "+51 987 654 321"));

    expect(telefone().value).toBe("(34) 99999-1234");
    expect(document.getElementById("phone-erro")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => digitar("phone", "+55 (011) 99999-8888"));

    expect(telefone().value).toBe("(11) 99999-8888");
    expect(document.getElementById("phone-erro")).toBeNull();
  });
});
