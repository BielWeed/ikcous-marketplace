// @vitest-environment jsdom
//
// Foto .jpg/.png/.webp/.avif que chega SEM tipo (`file.type` vazio ou
// `application/octet-stream`, comum no celular) passava por `recusaDeFoto`
// pela extensão, mas em `AdminBannersView.enviarArquivo` subia crua (sem
// redimensionamento, sem miniaturas e sem Content-Type) porque faltava
// `comTipoDaExtensao`. Como `CriarBannerComIa` repassa o arquivo para
// `enviarArquivo`, o conserto cobre tanto o envio direto quanto o da IA.
import { gerarPiramide } from "@/lib/gerar-piramide";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirNovoBannerPelaBarra,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const mocks = vi.hoisted(() => ({
  uploadBannerImage: vi.fn(),
  deleteStorageFile: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [],
    isLoaded: true,
    uploadBannerImage: mocks.uploadBannerImage,
    deleteStorageFile: mocks.deleteStorageFile,
    addBanner: vi.fn(),
    updateBanner: vi.fn(),
    deleteBanner: vi.fn(),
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
  useStore: () => ({
    config: { storeName: "Loja Exemplo", primaryColor: "#FFBF00" },
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    dismiss: vi.fn(),
    loading: vi.fn(() => "toast-upload"),
  },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const foto = (nome: string, tipo = "image/jpeg") =>
  new File(["x"], nome, { type: tipo, lastModified: 1 });

describe("AdminBannersView — foto sem tipo sobe com o tipo da extensão", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let contador: number;
  let armazem: Map<string, string>;

  beforeEach(() => {
    vi.clearAllMocks();
    contador = 0;
    mocks.uploadBannerImage.mockImplementation(async () => {
      contador += 1;
      return `https://loja.test/banner-${contador}.jpg`;
    });
    mocks.deleteStorageFile.mockResolvedValue(undefined);
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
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
    armazem = new Map<string, string>();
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
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    armazem.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarEAbrirNovoBanner() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(<AdminBannersView onNavigate={vi.fn()} active={true} />);
    });
    await abrirNovoBannerPelaBarra();
  }

  async function montarEAbrirEditor() {
    await montarEAbrirNovoBanner();
    await escolherImagemPropria();
  }

  async function montarEAbrirTelaDaIa() {
    await montarEAbrirNovoBanner();
    const criarComIa = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Criar com IA"),
    );
    expect(criarComIa).toBeTruthy();
    await act(async () => {
      criarComIa!.click();
    });
  }

  async function enviarNoInput(input: HTMLInputElement | null, arquivo: File) {
    expect(input).not.toBeNull();
    await act(async () => {
      Object.defineProperty(input!, "files", {
        value: [arquivo],
        configurable: true,
      });
      input!.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  const enviarNoEditor = (arquivo: File) =>
    enviarNoInput(
      document.getElementById("banner-upload") as HTMLInputElement | null,
      arquivo,
    );

  const enviarPelaIa = (arquivo: File) =>
    enviarNoInput(
      document.querySelector<HTMLInputElement>(
        'input[aria-label="Escolher imagem pronta"]',
      ),
      arquivo,
    );

  const textoDosAvisos = () =>
    mocks.toastError.mock.calls.map((c) => String(c[0])).join(" | ");

  it("JPG sem tipo declarado sobe como image/jpeg com pirâmide", async () => {
    await montarEAbrirEditor();
    const grande = new File([new Uint8Array(300 * 1024)], "grande.jpg", {
      type: "",
      lastModified: 1,
    });
    await enviarNoEditor(grande);

    expect(mocks.uploadBannerImage).toHaveBeenCalledTimes(1);
    const [enviado, opcoes] = mocks.uploadBannerImage.mock.calls[0] as [
      File,
      { piramide: typeof gerarPiramide },
    ];
    expect(enviado.type).toBe("image/jpeg");
    expect(enviado.name).toBe("grande.jpg");
    expect(enviado.size).toBe(300 * 1024);
    expect(enviado.lastModified).toBe(1);
    expect(opcoes).toEqual({ piramide: gerarPiramide });
  });

  it("PNG, WebP, JPEG e AVIF com tipo genérico ou vazio sobem com o tipo da extensão", async () => {
    await montarEAbrirEditor();
    for (const arquivo of [
      foto("banner.PNG", "application/octet-stream"),
      foto("oferta.webp", "application/octet-stream"),
      foto("capa.jpeg", ""),
      foto("vitrine.avif", ""),
    ]) {
      await enviarNoEditor(arquivo);
    }

    const tipos = mocks.uploadBannerImage.mock.calls.map(
      (c) => (c[0] as File).type,
    );
    expect(tipos).toEqual([
      "image/png",
      "image/webp",
      "image/jpeg",
      "image/avif",
    ]);
  });

  it.each([
    ["arte-ia.png", "", "image/png"],
    ["arte-ia.jpg", "application/octet-stream", "image/jpeg"],
  ] as const)(
    "Criar com IA: %s com tipo %j sobe como %s",
    async (nome, tipo, esperado) => {
      await montarEAbrirTelaDaIa();
      await enviarPelaIa(foto(nome, tipo));

      expect(mocks.uploadBannerImage).toHaveBeenCalledTimes(1);
      const [enviado, opcoes] = mocks.uploadBannerImage.mock.calls[0] as [
        File,
        { piramide: typeof gerarPiramide },
      ];
      expect(enviado.type).toBe(esperado);
      expect(enviado.name).toBe(nome);
      expect(opcoes).toEqual({ piramide: gerarPiramide });
    },
  );

  it("foto que já declara o tipo não é trocada", async () => {
    await montarEAbrirEditor();
    const original = foto("a.png", "image/png");
    await enviarNoEditor(original);

    expect(mocks.uploadBannerImage).toHaveBeenCalledTimes(1);
    expect(mocks.uploadBannerImage.mock.calls[0][0]).toBe(original);
  });

  it("HEIC sem tipo continua recusado (a dedução não abre a porta)", async () => {
    await montarEAbrirEditor();
    await enviarNoEditor(foto("IMG_0002.heic", "application/octet-stream"));

    expect(mocks.uploadBannerImage).not.toHaveBeenCalled();
    expect(textoDosAvisos()).toMatch(/IMG_0002\.heic/);
  });
});
