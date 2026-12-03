// @vitest-environment jsdom
//
// L19b-2 — AdminBannersView:
// 1) temRascunhoPendente dispara onSetDirty(true) antes dos 200ms de debounce.
// 2) Fechar o diálogo limpa pendência órfã de camposPendentes (inclusive da tela
//    da IA) para não vazar na abertura seguinte.
// 3) Troca de referência de onSetDirty não emite false espúrio; unmount chama
//    o callback mais recente com false.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirMaisOpcoes,
  abrirNovoBannerPelaBarra,
  descartarNaPergunta,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const bannerPublicado = {
  id: "banner-existente-1",
  imageUrl:
    "https://proj.supabase.co/storage/v1/object/public/banners/banner-publicado-na-home.jpg",
  title: "Campanha Ativa",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 1,
};

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));
vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [bannerPublicado],
    isLoaded: true,
    uploadBannerImage: vi.fn(),
    addBanner: vi.fn(),
    updateBanner: vi.fn(),
    deleteBanner: vi.fn(),
    deleteStorageFile: vi.fn(async () => undefined),
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({}),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { primaryColor: "#FFBF00", storeName: "Loja" } }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => "toast-id"),
  },
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(campo: HTMLInputElement, valor: string) {
  act(() => {
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("AdminBannersView — temRascunhoPendente, limpeza no fechamento e unmount", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    sessionStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("marca onSetDirty(true) antes dos 200ms quando LocalBufferedInput tem rascunho pendente", async () => {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    const onSetDirty = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={onSetDirty}
        />,
      );
    });

    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();
    await abrirMaisOpcoes();

    vi.useFakeTimers();
    onSetDirty.mockClear();

    const campoLink = document.querySelector(
      "#banner-link-custom",
    ) as HTMLInputElement;
    expect(campoLink).toBeTruthy();
    digitar(campoLink, "https://minhaloja.com/oferta");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
  });

  it("marca onSetDirty(true) antes dos 200ms ao digitar título em banner de modelo pronto", async () => {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    const onSetDirty = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={onSetDirty}
        />,
      );
    });

    await abrirNovoBannerPelaBarra();
    for (const texto of [
      "Modelo pronto",
      "Destaque",
      "Usar o modelo Destaque",
    ]) {
      const botao = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === texto,
      );
      expect(botao, texto).toBeTruthy();
      await act(async () => {
        botao?.click();
      });
    }

    vi.useFakeTimers();
    onSetDirty.mockClear();

    const campoTitulo = document.querySelector(
      "#banner-title",
    ) as HTMLInputElement;
    expect(campoTitulo).toBeTruthy();
    digitar(campoTitulo, "Liquida");

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);
  });

  it("limpa camposPendentes ao fechar e não vaza pendência da IA na abertura seguinte", async () => {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    const onSetDirty = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={onSetDirty}
        />,
      );
    });

    await abrirNovoBannerPelaBarra();
    const botaoIa = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Criar com IA"),
    );
    expect(botaoIa).toBeTruthy();
    await act(async () => {
      botaoIa?.click();
    });

    // Mexe em opção na tela da IA (dispara informarTelaDaIa(true))
    const botaoLancamento = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Lançamento"),
    );
    expect(botaoLancamento).toBeTruthy();
    await act(async () => {
      botaoLancamento?.click();
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    // Desativar a tela fecha o editor sem desmontar AdminBannersView
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={false}
          onSetDirty={onSetDirty}
        />,
      );
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(false);

    // Reativa e reabre um banner novo: NÃO pode herdar pendência da IA
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={onSetDirty}
        />,
      );
    });
    onSetDirty.mockClear();
    await abrirNovoBannerPelaBarra();
    expect(onSetDirty).toHaveBeenLastCalledWith(false);

    // Entrar no editor sem mexer e cancelar não deve perguntar descarte
    await escolherImagemPropria();
    const cancelar = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Cancelar",
    );
    expect(cancelar).toBeTruthy();
    await act(async () => {
      cancelar?.click();
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("não dispara onSetDirty(false) na troca de referência e limpa no unmount", async () => {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    const spy1 = vi.fn<(dirty: boolean) => void>();
    const spy2 = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={spy1}
        />,
      );
    });

    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();
    await abrirMaisOpcoes();

    const campoLink = document.querySelector(
      "#banner-link-custom",
    ) as HTMLInputElement;
    vi.useFakeTimers();
    digitar(campoLink, "https://minhaloja.com/promo");
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(spy1).toHaveBeenLastCalledWith(true);
    spy1.mockClear();

    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={spy2}
        />,
      );
    });
    expect(spy1).not.toHaveBeenCalledWith(false);
    expect(spy2).not.toHaveBeenCalledWith(false);

    act(() => {
      raiz.unmount();
    });
    expect(spy2).toHaveBeenLastCalledWith(false);
  });

  it("ao cancelar com alteração limpa camposPendentes sem vazar", async () => {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    const onSetDirty = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={onSetDirty}
        />,
      );
    });

    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();
    await abrirMaisOpcoes();

    const campoLink = document.querySelector(
      "#banner-link-custom",
    ) as HTMLInputElement;
    vi.useFakeTimers();
    digitar(campoLink, "https://minhaloja.com/x");
    act(() => {
      vi.advanceTimersByTime(50);
    });
    vi.useRealTimers();

    const cancelar = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Cancelar",
    );
    await act(async () => {
      cancelar?.click();
    });
    await descartarNaPergunta();
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });
});
