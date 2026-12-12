// @vitest-environment jsdom
//
// Fiação do Início: o botão "Confirmar agora" da faixa "Sua loja ainda não
// aceita pedidos." abre a lista dos seis passos do cartão Sua loja (onde mora o
// "Está certo"), e abre de novo se a lojista fechar a lista e tocar outra vez.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    channel: () => {
      const canal = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: () => undefined,
  },
}));
vi.mock("@/hooks/useRecomendadosDaLoja", () => ({
  useRecomendadosDaLoja: () => ({
    email: "configurado",
    nomesLigados: [],
  }),
}));
vi.mock("@/lib/pagamento-pelo-app-no-painel", () => ({
  usePagamentoPeloApp: () => false,
  useChaveDoPixPeloApp: () => null,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    session: { user: { id: "adm-1" } },
    profile: { full_name: "Dona da Loja" },
    isAdmin: true,
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: h.config,
    isLoaded: true,
    products: [{ isActive: true, stock: 5 }],
    loadingProducts: false,
    catalogoErro: false,
    configIndisponivel: false,
    refresh: vi.fn(),
    fetchProducts: vi.fn(),
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Início — 'Confirmar agora' da faixa abre os seis passos", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const rolar = vi.fn();

  beforeEach(() => {
    rolar.mockClear();
    Element.prototype.scrollIntoView = rolar;
    h.config = {
      originCep: "38500-000",
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
    };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  const botao = (texto: string) =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );

  async function tocar(texto: string) {
    const alvo = botao(texto);
    expect(alvo, texto).toBeDefined();
    await act(async () => alvo!.click());
  }

  it("abre a lista, leva a tela até ela e funciona de novo depois de fechada", async () => {
    const { AdminDashboardView } = await import(
      "@/views/admin/AdminDashboardView"
    );
    await act(async () => {
      raiz.render(<AdminDashboardView active={true} onNavigate={vi.fn()} />);
    });
    expect(botao("Ver os seis passos")).toBeDefined();
    expect(rolar).not.toHaveBeenCalled();

    await tocar("Confirmar agora");
    expect(botao("Esconder os seis passos")).toBeDefined();
    expect(rolar).toHaveBeenCalledTimes(1);
    const titulo = hospedeiro.querySelector("#inicio-checklist-titulo");
    expect(document.activeElement).toBe(titulo);
    expect(rolar.mock.contexts[0]).toBe(titulo);

    await tocar("Esconder os seis passos");
    await tocar("Confirmar agora");
    expect(botao("Esconder os seis passos")).toBeDefined();
    expect(rolar).toHaveBeenCalledTimes(2);
  });
});
