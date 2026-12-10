// @vitest-environment jsdom
//
// Regressão: em AccountSettingsView, "Conferir dados de novo" recarregava o
// perfil mas nunca limpava `prefixoSalvamentoIncerto`, nem ficava desabilitado
// enquanto carregava. Agora desabilita durante o carregamento, mantém o aviso
// se a leitura falhar e limpa o aviso quando a conferência pedida dá certo
// (sem limpar durante a releitura automática pós-prazo).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoCpfComCabecalho } from "./helpers/pedido-cpf-com-cabecalho";

const { rpc, getSession, fetchProfile } = vi.hoisted(() => ({
  rpc: vi.fn(),
  getSession: vi.fn(),
  fetchProfile: vi.fn(),
}));
const usuario = { id: "conta-conferir", email: "pessoa@example.com" };

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: usuario,
    profile: { avatar_url: null, cover_url: null },
    fetchProfile,
    updateProfile: vi.fn(),
    updatePassword: vi.fn(),
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession },
    rpc: (...args: unknown[]) => {
      const resposta = rpc(...args);
      return ["set_my_cpf", "update_my_profile_secure"].includes(
        String(args[0]),
      )
        ? pedidoCpfComCabecalho(resposta)
        : resposta;
    },
  },
}));
vi.mock("@/components/account/PrivacidadeEMeusDados", () => ({
  PrivacidadeEMeusDados: () => null,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class Observador {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", Observador);
vi.stubGlobal("IntersectionObserver", Observador);

const campo = (id: string) => document.getElementById(id) as HTMLInputElement;
function digitar(id: string, texto: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo(id), texto);
    campo(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const botaoConferir = () =>
  [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Conferir dados de novo"),
  ) as HTMLButtonElement | undefined;

describe("AccountSettingsView — Conferir dados de novo limpa aviso incerto e desabilita ao carregar", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    getSession.mockResolvedValue({
      data: { session: { user: usuario, access_token: "sessao-teste" } },
    });
    fetchProfile.mockResolvedValue(undefined);
    rpc.mockImplementation((nome: string) => {
      if (nome === "update_my_profile_secure") {
        // Nunca responde: força o estouro de prazo e o aviso de salvamento incerto.
        return new Promise(() => {});
      }
      return Promise.resolve({
        data:
          nome === "get_my_complete_profile"
            ? [{ full_name: "Pessoa Teste", whatsapp: "" }]
            : nome === "get_my_cpf"
              ? ""
              : null,
        error: null,
      });
    });
    host = document.createElement("div");
    document.body.append(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montarEForcarAvisoIncerto() {
    const { AccountSettingsView } = await import(
      "@/views/customer/AccountSettingsView"
    );
    await act(async () => {
      raiz.render(<AccountSettingsView />);
    });
    digitar("full_name", "Nome Novo");
    await act(async () => {
      document
        .getElementById("form-perfil")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_001);
    });
    // Mesmo após a releitura automática pós-prazo, o aviso continua na tela.
    expect(botaoConferir()).toBeDefined();
  }

  it("desabilita o botão enquanto carrega, mantém o aviso se falhar e limpa quando a conferência dá certo", async () => {
    await montarEForcarAvisoIncerto();

    // 1. Primeira conferência: fica em voo e depois falha -> desabilita enquanto
    //    carrega e mantém o aviso quando dá erro.
    let responderFalha!: (valor: unknown) => void;
    rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          responderFalha = resolve;
        }),
    );

    await act(async () => {
      botaoConferir()?.click();
    });
    expect(botaoConferir()?.disabled).toBe(true);

    await act(async () => {
      responderFalha({ data: null, error: new Error("rede") });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(botaoConferir()).toBeDefined();
    expect(botaoConferir()?.disabled).toBe(false);

    // 2. Segunda conferência: fica em voo e dá certo -> desabilita durante a
    //    leitura e limpa o aviso de salvamento incerto ao concluir.
    let responderSucesso!: (valor: unknown) => void;
    rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          responderSucesso = resolve;
        }),
    );

    await act(async () => {
      botaoConferir()?.click();
    });
    expect(botaoConferir()?.disabled).toBe(true);

    await act(async () => {
      responderSucesso({
        data: [{ full_name: "Nome Novo", whatsapp: "" }],
        error: null,
      });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(botaoConferir()).toBeUndefined();
    expect(host.textContent).not.toContain(
      "Não deu para confirmar: o dado pode ter sido salvo.",
    );
  });
});
