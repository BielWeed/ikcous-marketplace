// @vitest-environment jsdom
//
// Banner com par de datas invertido (fim anterior ou igual ao início) nunca
// vai ao ar: não pode mostrar "Agendado" no cartão nem aparecer no filtro
// "Agendados". O rótulo e o filtro seguem a mesma classificação.
import { estaNoAr } from "@/lib/datas-do-banner";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { escolherNaLista } from "./helpers/lista-de-escolha";

const AGORA = "2026-11-13T15:00:00.000Z";
const foto = "https://example.com/banner-invertido.jpg";
const base = {
  imageUrl: foto,
  link: "",
  position: "home_top" as const,
};

const listaDeBanners = [
  {
    ...base,
    id: "b1",
    title: "Invertido no futuro",
    active: true,
    order: 1,
    startDate: "2026-11-20T15:00:00.000Z",
    endDate: "2026-11-18T15:00:00.000Z",
  },
  {
    ...base,
    id: "b2",
    title: "Invertido fim passado",
    active: true,
    order: 2,
    startDate: "2026-11-20T15:00:00.000Z",
    endDate: "2026-11-10T15:00:00.000Z",
  },
  {
    ...base,
    id: "b3",
    title: "Inicio igual ao fim",
    active: true,
    order: 3,
    startDate: "2026-11-20T15:00:00.000Z",
    endDate: "2026-11-20T15:00:00.000Z",
  },
  {
    ...base,
    id: "b4",
    title: "Agendado valido",
    active: true,
    order: 4,
    startDate: "2026-11-15T15:00:00.000Z",
    endDate: "2026-11-20T15:00:00.000Z",
  },
  {
    ...base,
    id: "b5",
    title: "Agendado sem fim",
    active: true,
    order: 5,
    startDate: "2026-11-15T15:00:00.000Z",
    endDate: null,
  },
  {
    ...base,
    id: "b6",
    title: "No ar sem fim",
    active: true,
    order: 6,
    startDate: "2026-11-10T15:00:00.000Z",
    endDate: null,
  },
  {
    ...base,
    id: "b7",
    title: "Pausado invertido",
    active: false,
    order: 7,
    startDate: "2026-11-20T15:00:00.000Z",
    endDate: "2026-11-18T15:00:00.000Z",
  },
];
const TITULOS = listaDeBanners.map((b) => b.title);

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));
vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: listaDeBanners,
    isLoaded: true,
    uploadBannerImage: vi.fn(),
    addBanner: vi.fn(),
    updateBanner: vi.fn(),
    deleteBanner: vi.fn(),
    deleteStorageFile: vi.fn(),
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
    lerBannerAtual: vi.fn(),
    erroDeLeitura: null,
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/hooks/useCoupons", () => ({ useCoupons: () => ({}) }));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { primaryColor: "#FFBF00" } }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Banners — período invertido não aparece como Agendado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const armazem = new Map<string, string>();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date(AGORA));
    armazem.clear();
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    armazem.clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function montar() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(
        <AdminBannersView
          active
          onNavigate={vi.fn()}
          onSetBackOverride={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  }

  async function filtrar(situacao: string) {
    await act(async () => {
      escolherNaLista("banner-status-filter", situacao);
    });
  }

  function titulosNaTela(): string[] {
    const texto = hospedeiro.textContent ?? "";
    return TITULOS.filter((titulo) => texto.includes(titulo));
  }

  function rotuloDoCartao(titulo: string): string {
    const cartao = [
      ...hospedeiro.querySelectorAll("[data-ajuste-banner-cartao]"),
    ].find((el) => el.querySelector("h3")?.textContent === titulo);
    expect(cartao, `cartão "${titulo}"`).toBeDefined();
    return (
      cartao?.querySelector("span.truncate.font-medium")?.textContent ?? ""
    );
  }

  it("rótulos: par invertido ou igual não diz 'Agendado'; agendado normal e sem fim seguem como antes", async () => {
    await montar();

    for (const titulo of [
      "Invertido no futuro",
      "Invertido fim passado",
      "Inicio igual ao fim",
    ]) {
      const rotulo = rotuloDoCartao(titulo);
      expect(rotulo, titulo).not.toContain("Agendado");
      expect(rotulo, titulo).toBe("Datas inválidas — ajuste o período");
    }

    expect(rotuloDoCartao("Agendado valido")).toContain(
      "Agendado — entra no ar",
    );
    expect(rotuloDoCartao("Agendado sem fim")).toContain(
      "Agendado — entra no ar",
    );
    expect(rotuloDoCartao("No ar sem fim")).toContain("No ar — começou");
    expect(rotuloDoCartao("Pausado invertido")).toBe("Pausado");
  });

  it.each([
    {
      filtro: "scheduled",
      esperados: ["Agendado valido", "Agendado sem fim"],
    },
    {
      filtro: "expired",
      esperados: [
        "Invertido no futuro",
        "Invertido fim passado",
        "Inicio igual ao fim",
      ],
    },
    {
      filtro: "active",
      esperados: ["No ar sem fim"],
    },
    {
      filtro: "paused",
      esperados: ["Pausado invertido"],
    },
  ])(
    "filtro '$filtro' concorda com o rótulo e mostra só $esperados",
    async ({ filtro, esperados }) => {
      await montar();
      await filtrar(filtro);
      expect(titulosNaTela()).toEqual(esperados);
    },
  );

  it("estaNoAr recusa par invertido e início igual ao fim mesmo no instante exato", () => {
    const agora = new Date(AGORA);
    expect(
      estaNoAr(
        {
          active: true,
          startDate: AGORA,
          endDate: AGORA,
        },
        agora,
      ),
    ).toBe(false);
    expect(
      estaNoAr(
        {
          active: true,
          startDate: "2026-11-20T15:00:00.000Z",
          endDate: "2026-11-18T15:00:00.000Z",
        },
        agora,
      ),
    ).toBe(false);
  });
});
