// @vitest-environment jsdom
//
// Fiação do Início (AdminDashboardView → FaixaLojaNaoAceitaPedidos): quando a
// lojista liga o Mercado Pago sem entrega local confirmada, sem retirada e sem
// promoção nacional, o Início lê `nomesLigados` de `useRecomendadosDaLoja` e
// acende "Sua loja ainda não aceita pedidos." se nenhuma transportadora estiver
// conectada (`[]`). Com transportadora conectada ou leitura pendente (`null`),
// nunca acende.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  nomesLigados: [] as readonly string[] | null,
  pagamentoPeloApp: true,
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
    nomesLigados: h.nomesLigados,
  }),
}));
vi.mock("@/lib/pagamento-pelo-app-no-painel", () => ({
  usePagamentoPeloApp: () => h.pagamentoPeloApp,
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

describe("Início — faixa 'ainda não aceita pedidos' com Mercado Pago ligado e sem transportadora", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    h.pagamentoPeloApp = true;
    h.nomesLigados = [];
    h.config = {
      originCep: "38500-000",
      shippingCoverage: "national",
      nationalShippingStrategy: "desligado",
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
  });

  async function montar(): Promise<string> {
    const { AdminDashboardView } = await import(
      "@/views/admin/AdminDashboardView"
    );
    await act(async () => {
      raiz.render(<AdminDashboardView active={true} onNavigate={vi.fn()} />);
    });
    return hospedeiro.textContent ?? "";
  }

  it("sem transportadora ligada ([]): mostra a faixa pedindo a confirmação da entrega", async () => {
    h.nomesLigados = [];
    const texto = await montar();
    expect(texto).toContain("Sua loja ainda não aceita pedidos.");
    expect(texto).toContain("confirme “Como você entrega”");
  });

  it("CONTROLE: com transportadora ligada, não mostra a faixa", async () => {
    h.nomesLigados = ["Melhor Envio"];
    const texto = await montar();
    expect(texto).not.toContain("Sua loja ainda não aceita pedidos.");
  });

  it("CONTROLE: enquanto a leitura das transportadoras não chegou (null), não mostra a faixa", async () => {
    h.nomesLigados = null;
    const texto = await montar();
    expect(texto).not.toContain("Sua loja ainda não aceita pedidos.");
  });
});
