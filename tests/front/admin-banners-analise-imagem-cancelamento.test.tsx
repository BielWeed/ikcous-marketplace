// @vitest-environment jsdom
//
// Troca rápida de `imageUrl` (ou fechamento/unmount) em AdminBannersView:
// resultado atrasado de `analyzeImageBrightness` e `extractImageColors` de uma
// URL anterior deve ser descartado e não pode sobrescrever `bgBrightnessType`
// nem `extractedColors` da imagem atual.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirMaisOpcoes,
  abrirNovoBannerPelaBarra,
  configurarTextos,
} from "./helpers/editor-de-banner";

const toastError = vi.fn();

const bannerClara = {
  id: "banner-clara",
  imageUrl: "https://loja.test/clara.jpg",
  title: "Banner Clara",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 1,
  showTextOverlay: true,
};

const bannerEscura = {
  id: "banner-escura",
  imageUrl: "https://loja.test/escura.jpg",
  title: "Banner Escura",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 2,
  showTextOverlay: true,
};

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [bannerClara, bannerEscura],
    isLoaded: true,
    erroDeLeitura: false,
    lerBannerAtual: vi.fn(),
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
  useStore: () => ({ config: { primaryColor: "#FFBF00" } }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: toastError,
    loading: vi.fn(() => "toast-id"),
    dismiss: vi.fn(),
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

type FakeImageInstance = {
  crossOrigin: string | null;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  _src: string;
  src: string;
};

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pixelsUniformes(r: number, g: number, b: number): Uint8ClampedArray {
  const dados = new Uint8ClampedArray(30 * 30 * 4);
  const pixel = [r, g, b, 255];
  for (let i = 0; i < dados.length; i += 4) {
    dados.set(pixel, i);
  }
  return dados;
}

describe("AdminBannersView — cancelamento da análise de imagem", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let imagensPorSrc: Map<string, FakeImageInstance[]>;
  let ultimaImagemDesenhada: FakeImageInstance | null;

  beforeEach(() => {
    vi.clearAllMocks();
    imagensPorSrc = new Map();
    ultimaImagemDesenhada = null;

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

    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });

    class ImageStub {
      crossOrigin: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      _src = "";

      get src() {
        return this._src;
      }

      set src(valor: string) {
        this._src = valor;
        const lista = imagensPorSrc.get(valor) ?? [];
        lista.push(this);
        imagensPorSrc.set(valor, lista);
      }
    }
    vi.stubGlobal("Image", ImageStub);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          drawImage: (img: FakeImageInstance) => {
            ultimaImagemDesenhada = img;
          },
          getImageData: () => {
            const src = ultimaImagemDesenhada?.src ?? "";
            if (src.includes("clara")) {
              return { data: pixelsUniformes(240, 240, 240) };
            }
            return { data: pixelsUniformes(0, 0, 24) };
          },
        }) as unknown as CanvasRenderingContext2D,
    );

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetBackOverride={vi.fn()}
        />,
      );
      await esperarMicrotarefas();
    });
  }

  async function editar(indice: number) {
    const botao = hospedeiro
      .querySelectorAll<HTMLButtonElement>('button[title="Editar"]')
      .item(indice);
    expect(botao).toBeTruthy();
    await act(async () => botao!.click());
    await act(async () => esperarMicrotarefas());
  }

  async function clicarBotao(texto: string) {
    const botao = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
    expect(botao).toBeTruthy();
    await act(async () => botao!.click());
    await act(async () => esperarMicrotarefas());
  }

  async function abrirCoresEFiltro() {
    await configurarTextos(true);
    await abrirMaisOpcoes();
    const resumo = [...hospedeiro.querySelectorAll("summary")].find(
      (s) => s.textContent?.trim() === "Cores e filtro da imagem",
    );
    expect(resumo).toBeTruthy();
    if (!resumo!.parentElement!.hasAttribute("open")) {
      await act(async () => resumo!.click());
    }
  }

  async function resolverImagens(url: string) {
    const lista = imagensPorSrc.get(url) ?? [];
    expect(lista.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      for (const img of lista) {
        img.onload?.();
      }
      await esperarMicrotarefas();
    });
  }

  it("resultado atrasado da URL anterior não sobrescreve cores nem brilho após troca rápida de banner", async () => {
    await montar();

    // Abre banner A (imagem clara #F0F0F0), deixa a análise pendente
    await editar(0);
    expect(imagensPorSrc.get(bannerClara.imageUrl)?.length).toBe(2);

    // Fecha A e abre B (imagem escura #000018) antes de A resolver
    await clicarBotao("Cancelar");
    await editar(1);

    // B resolve primeiro -> cores [#000018], brilho "dark"
    await resolverImagens(bannerEscura.imageUrl);

    // Agora A resolve atrasado -> deve ser descartado!
    await resolverImagens(bannerClara.imageUrl);

    await abrirCoresEFiltro();

    expect(
      hospedeiro.querySelector('button[aria-label="#000018"]'),
    ).toBeTruthy();
    expect(hospedeiro.querySelector('button[aria-label="#F0F0F0"]')).toBeNull();

    // Brilho deve continuar "dark" (Melhorar contraste aplica 30%, não 60%)
    await clicarBotao("Melhorar contraste");
    expect(hospedeiro.textContent).toContain("Intensidade do filtro: 30%");
  });

  it("resultado atrasado não injeta cores nem altera estado após limpar para novo banner ou unmount", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    await montar();

    // Abre banner A (imagem clara), deixa pendente e troca para Novo banner (imageUrl "")
    await editar(0);
    expect(imagensPorSrc.get(bannerClara.imageUrl)?.length).toBe(2);

    await clicarBotao("Cancelar");
    await abrirNovoBannerPelaBarra();

    // A resolve atrasado quando formData.imageUrl está vazio
    await resolverImagens(bannerClara.imageUrl);

    await clicarBotao("Usar minha imagem");
    await abrirCoresEFiltro();

    expect(hospedeiro.querySelector('button[aria-label="#F0F0F0"]')).toBeNull();
    await clicarBotao("Usar cores da imagem");
    expect(toastError).toHaveBeenCalledWith(
      "Nenhuma cor extraída da imagem ainda.",
    );

    // Também garante que resolver após unmount não dispara erro/aviso
    await clicarBotao("Cancelar");
    await editar(0);
    const pendentes = imagensPorSrc.get(bannerClara.imageUrl) ?? [];
    expect(pendentes.length).toBeGreaterThanOrEqual(4);

    act(() => {
      raiz.unmount();
    });

    await act(async () => {
      for (const img of pendentes) {
        img.onload?.();
      }
      await esperarMicrotarefas();
    });

    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });
});
