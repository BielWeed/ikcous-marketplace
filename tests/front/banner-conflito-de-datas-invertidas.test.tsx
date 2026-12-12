// @vitest-environment jsdom
//
// Conflito de programação no editor de banners (AdminBannersView):
//   - formulário com fim antes do início (ou igual) NÃO mostra
//     "Neste período: N banners" junto do erro vermelho;
//   - formulário com fim depois do início continua contando os banners ativos
//     no período como hoje;
//   - banner antigo gravado com datas invertidas nunca aparece na vitrine
//     (`estaNoAr` / `bannerElegivel`) e não é contado na sobreposição.
import { MENSAGEM_FIM_ANTES_DO_INICIO } from "@/lib/datas-do-banner";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirMaisOpcoes,
  abrirNovoBannerPelaBarra,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const brasilia = (a: number, m: number, d: number, h = 12, min = 0) =>
  new Date(Date.UTC(a, m - 1, d, h + 3, min));
const isoBrasilia = (a: number, m: number, d: number, h = 12, min = 0) =>
  brasilia(a, m, d, h, min).toISOString();

const h = vi.hoisted(() => ({
  banners: [] as Record<string, unknown>[],
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));
vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: h.banners,
    isLoaded: true,
    uploadBannerImage: vi.fn(),
    addBanner: vi.fn(),
    updateBanner: vi.fn(),
    deleteBanner: vi.fn(),
    deleteStorageFile: vi.fn(),
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { primaryColor: "#FFBF00" } }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => "toast-id"),
  },
}));

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const textoDaTela = () => document.body.textContent ?? "";

function digitar(el: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const bannerBase = (
  id: string,
  title: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  imageUrl: `https://proj.supabase.co/storage/v1/object/public/banners/${id}.jpg`,
  title,
  link: "",
  position: "home_top",
  active: true,
  order: 1,
  ...extra,
});

describe("AdminBannersView: conflito de período com datas invertidas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.setSystemTime(brasilia(2026, 12, 1, 12, 0));
    h.banners = [
      bannerBase("ativo-dezembro", "Campanha de Natal", {
        startDate: isoBrasilia(2026, 12, 1, 0, 0),
        endDate: isoBrasilia(2026, 12, 20, 23, 59),
      }),
    ];
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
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
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function abrirProgramacao() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(<AdminBannersView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await esperar();
    });
    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();
    await abrirMaisOpcoes();
    const chave = document.getElementById("banner-scheduling-toggle");
    expect(chave).not.toBeNull();
    await act(async () => {
      chave?.click();
    });
  }

  async function definirPeriodo(inicioCampo: string, fimCampo: string) {
    await act(async () => {
      digitar(
        document.getElementById("banner-start-date") as HTMLInputElement,
        inicioCampo,
      );
      digitar(
        document.getElementById("banner-end-date") as HTMLInputElement,
        fimCampo,
      );
    });
  }

  it("início 10/12 e fim 05/12 não mostra 'Neste período'", async () => {
    await abrirProgramacao();
    await definirPeriodo("2026-12-10T12:00", "2026-12-05T12:00");

    expect(textoDaTela()).toContain(MENSAGEM_FIM_ANTES_DO_INICIO);
    expect(textoDaTela()).not.toContain("Neste período");
  });

  it("fim igual ao início também não mostra 'Neste período'", async () => {
    await abrirProgramacao();
    await definirPeriodo("2026-12-10T12:00", "2026-12-10T12:00");

    expect(textoDaTela()).toContain(MENSAGEM_FIM_ANTES_DO_INICIO);
    expect(textoDaTela()).not.toContain("Neste período");
  });

  it("fim depois do início mostra a contagem de conflito", async () => {
    await abrirProgramacao();
    await definirPeriodo("2026-12-05T12:00", "2026-12-10T12:00");

    expect(textoDaTela()).not.toContain(MENSAGEM_FIM_ANTES_DO_INICIO);
    expect(textoDaTela()).toContain(
      "Neste período: 2 banners ligados neste setor.",
    );
    expect(textoDaTela()).toContain("Campanha de Natal");
  });

  it("banner antigo invertido não entra na contagem", async () => {
    h.banners = [
      bannerBase("ativo-dezembro", "Campanha de Natal", {
        startDate: isoBrasilia(2026, 12, 1, 0, 0),
        endDate: isoBrasilia(2026, 12, 20, 23, 59),
      }),
      bannerBase("antigo-invertido", "Campanha Invertida", {
        order: 2,
        startDate: isoBrasilia(2026, 12, 8, 12, 0),
        endDate: isoBrasilia(2026, 12, 7, 12, 0),
      }),
    ];

    await abrirProgramacao();
    await definirPeriodo("2026-12-05T12:00", "2026-12-10T12:00");

    expect(textoDaTela()).toContain(
      "Neste período: 2 banners ligados neste setor.",
    );
    expect(textoDaTela()).toContain("Campanha de Natal");
    expect(textoDaTela()).not.toContain("Campanha Invertida");
  });

  it("só com banner invertido e rascunho desligado não avisa", async () => {
    h.banners = [
      bannerBase("antigo-invertido", "Campanha Invertida", {
        startDate: isoBrasilia(2026, 12, 8, 12, 0),
        endDate: isoBrasilia(2026, 12, 7, 12, 0),
      }),
    ];

    await abrirProgramacao();
    await definirPeriodo("2026-12-05T12:00", "2026-12-10T12:00");
    expect(textoDaTela()).toContain(
      "Neste período: 1 banner ligado neste setor.",
    );
    expect(textoDaTela()).not.toContain("Campanha Invertida");

    const chaveAtivo = document.getElementById("banner-active");
    expect(chaveAtivo).not.toBeNull();
    await act(async () => {
      chaveAtivo?.click();
    });
    expect(textoDaTela()).not.toContain("Neste período");
  });
});
