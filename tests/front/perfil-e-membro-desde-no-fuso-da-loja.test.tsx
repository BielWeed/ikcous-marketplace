// @vitest-environment jsdom
//
// Lote 339 (A): "Cliente desde" (ProfileView) e "Membro desde"
// (UserProfileView) devem formatar mês e ano no calendário da loja
// (America/Sao_Paulo), não no fuso do aparelho:
//  - 2026-01-01T01:30:00Z ainda é 31/12/2025 22:30 em Brasília -> dez/2025 e
//    dezembro de 2025, mesmo com o aparelho em UTC ou Tóquio (já 01/01/2026);
//  - 2026-01-01T03:30:00Z já é 01/01/2026 00:30 em Brasília -> jan/2026 e
//    janeiro de 2026, mesmo com o aparelho em Los Angeles (ainda 31/12/2025).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const VIRADA_DEZEMBRO_2025 = "2026-01-01T01:30:00Z";
const VIRADA_JANEIRO_2026 = "2026-01-01T03:30:00Z";

const FUSOS_DO_APARELHO = [
  "UTC",
  "Asia/Tokyo",
  "America/Los_Angeles",
  "America/Sao_Paulo",
] as const;

const estado = vi.hoisted(() => ({
  contaCriadaEm: "2026-01-01T01:30:00Z" as string | undefined,
  profile: null as Record<string, unknown> | null,
  perfilPublico: {
    id: "u1",
    nome_publico: "Ana Maria Souza",
    avatar_url: null as string | null,
    created_at: "2026-01-01T01:30:00Z" as string | null,
    cover_url: null as string | null,
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: {
      id: "user-1",
      email: "maria.conta@exemplo.test",
      user_metadata: {},
      created_at: estado.contaCriadaEm,
    },
    profile: estado.profile,
    session: null,
    fetchProfile: async () => true,
    logout: vi.fn(async () => {}),
    isAdmin: false,
    loading: false,
    updateProfile: async () => true,
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    deleteAddress: async () => true,
    loading: false,
    erroAoCarregar: false,
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    fetchUserOrders: async () => [],
    ordersLoadError: false,
    loading: false,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja Teste",
      whatsappNumber: "34999999999",
      enableReviews: true,
    },
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: estado.perfilPublico,
              error: null,
            }),
        }),
      }),
    }),
    rpc: () => Promise.resolve({ data: [], error: null }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("ProfileView e UserProfileView — selo de cadastro no fuso da loja", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.contaCriadaEm = VIRADA_DEZEMBRO_2025;
    estado.profile = null;
    estado.perfilPublico = {
      id: "u1",
      nome_publico: "Ana Maria Souza",
      avatar_url: null,
      created_at: VIRADA_DEZEMBRO_2025,
      cover_url: null,
    };
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function abrirPerfil() {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    await act(async () => {
      raiz.render(<ProfileView onNavigate={vi.fn()} isActive />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  async function abrirPerfilPublico() {
    const { UserProfileView } = await import(
      "@/views/customer/UserProfileView"
    );
    await act(async () => {
      raiz.render(<UserProfileView userId="u1" onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  describe.each(FUSOS_DO_APARELHO)("aparelho em %s", (fuso) => {
    it("ProfileView: 'dez/2025' em 01/01 01:30Z e 'jan/2026' em 03:30Z", async () => {
      vi.stubEnv("TZ", fuso);
      vi.useFakeTimers({ toFake: ["Date"] });

      vi.setSystemTime(new Date(VIRADA_DEZEMBRO_2025));
      estado.contaCriadaEm = VIRADA_DEZEMBRO_2025;
      await abrirPerfil();
      expect(hospedeiro.textContent).toContain("Cliente desde dez/2025");
      expect(hospedeiro.textContent).not.toContain("jan/2026");

      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);

      vi.setSystemTime(new Date(VIRADA_JANEIRO_2026));
      estado.contaCriadaEm = VIRADA_JANEIRO_2026;
      await abrirPerfil();
      expect(hospedeiro.textContent).toContain("Cliente desde jan/2026");
      expect(hospedeiro.textContent).not.toContain("dez/2025");
    });

    it("UserProfileView: 'dezembro de 2025' em 01:30Z e 'janeiro de 2026' em 03:30Z", async () => {
      vi.stubEnv("TZ", fuso);
      vi.useFakeTimers({ toFake: ["Date"] });

      vi.setSystemTime(new Date(VIRADA_DEZEMBRO_2025));
      estado.perfilPublico = {
        ...estado.perfilPublico,
        created_at: VIRADA_DEZEMBRO_2025,
      };
      await abrirPerfilPublico();
      expect(hospedeiro.textContent).toContain("Membro desde dezembro de 2025");
      expect(hospedeiro.textContent).not.toContain("janeiro de 2026");

      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);

      vi.setSystemTime(new Date(VIRADA_JANEIRO_2026));
      estado.perfilPublico = {
        ...estado.perfilPublico,
        created_at: VIRADA_JANEIRO_2026,
      };
      await abrirPerfilPublico();
      expect(hospedeiro.textContent).toContain("Membro desde janeiro de 2026");
      expect(hospedeiro.textContent).not.toContain("dezembro de 2025");
    });
  });

  describe("data inválida ou ausente preserva o comportamento de omitir o selo", () => {
    it("ProfileView omite 'Cliente desde' com data inválida ou ausente", async () => {
      estado.contaCriadaEm = "data-invalida";
      await abrirPerfil();
      expect(hospedeiro.textContent).not.toContain("Cliente desde");

      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);

      estado.contaCriadaEm = undefined;
      await abrirPerfil();
      expect(hospedeiro.textContent).not.toContain("Cliente desde");
    });

    it("UserProfileView omite 'Membro desde' com data inválida ou ausente", async () => {
      estado.perfilPublico = {
        ...estado.perfilPublico,
        created_at: "data-invalida",
      };
      await abrirPerfilPublico();
      expect(hospedeiro.textContent).not.toContain("Membro desde");

      act(() => {
        raiz.unmount();
      });
      raiz = createRoot(hospedeiro);

      estado.perfilPublico = {
        ...estado.perfilPublico,
        created_at: null,
      };
      await abrirPerfilPublico();
      expect(hospedeiro.textContent).not.toContain("Membro desde");
    });
  });
});

describe("mesAnoNoFusoDaLoja — independente do fuso na carga do módulo", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each(FUSOS_DO_APARELHO)(
    "com TZ=%s ao importar, formata a virada de mês/ano em Brasília",
    async (fuso) => {
      vi.stubEnv("TZ", fuso);
      vi.resetModules();
      const { mesAnoNoFusoDaLoja } = await import("@/lib/data-da-loja");

      expect(mesAnoNoFusoDaLoja(VIRADA_DEZEMBRO_2025, "curto")).toBe(
        "dez/2025",
      );
      expect(mesAnoNoFusoDaLoja(VIRADA_DEZEMBRO_2025, "longo")).toBe(
        "dezembro de 2025",
      );
      expect(mesAnoNoFusoDaLoja(VIRADA_JANEIRO_2026, "curto")).toBe("jan/2026");
      expect(mesAnoNoFusoDaLoja(VIRADA_JANEIRO_2026, "longo")).toBe(
        "janeiro de 2026",
      );
      expect(mesAnoNoFusoDaLoja("2026-10-15T12:00:00Z", "curto")).toBe(
        "out/2026",
      );
      expect(mesAnoNoFusoDaLoja("2026-03-10T12:00:00Z", "longo")).toBe(
        "março de 2026",
      );
      expect(mesAnoNoFusoDaLoja(null, "curto")).toBeNull();
      expect(mesAnoNoFusoDaLoja(undefined, "longo")).toBeNull();
      expect(mesAnoNoFusoDaLoja("", "curto")).toBeNull();
      expect(mesAnoNoFusoDaLoja("data-invalida", "longo")).toBeNull();
    },
  );
});
