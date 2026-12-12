// @vitest-environment jsdom
//
// Regressão (Lote 360 #4) em AdminBannersView:
// 1. Voltar físico com "Banner já terminou" aberto fecha SÓ esse aviso, repõe
//    a entrada do editor e não abre PerguntaDeDescarte por cima.
// 2. AdminHelpModal recebe `fecharAoVoltar`: Voltar físico fecha só a ajuda
//    antes da guarda do App, sem sair de /admin-banners.
// 3. "Excluir Banner?" usa `useVoltarFechaAFolha`: Voltar físico fecha só a
//    confirmação sem excluir e sem sair da tela; Cancelar devolve a entrada.
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirMaisOpcoes,
  abrirNovoBannerPelaBarra,
  configurarTextos,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const USUARIO_UUID = "36000004-0001-4000-8000-000000000001";
const BANNER_UUID = "36000004-0002-4000-8000-000000000002";

const h = vi.hoisted(() => ({
  banners: [] as Record<string, unknown>[],
  addBanner: vi.fn(),
  updateBanner: vi.fn(),
  deleteBanner: vi.fn(),
  deleteStorageFile: vi.fn(),
  uploadBannerImage: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: USUARIO_UUID } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: h.banners,
    isLoaded: true,
    uploadBannerImage: h.uploadBannerImage,
    addBanner: h.addBanner,
    updateBanner: h.updateBanner,
    deleteBanner: h.deleteBanner,
    deleteStorageFile: h.deleteStorageFile,
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));

vi.mock("@/hooks/useCoupons", () => ({ useCoupons: () => ({}) }));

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
    error: h.toastError,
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

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));
const DIA_MS = 24 * 60 * 60 * 1000;

function botaoComTexto(raiz: ParentNode, texto: string) {
  return [...raiz.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function emCampoLocal(d: Date) {
  return new Date(d.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

function digitar(el: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AdminBannersView — Voltar fecha Banner já terminou, ajuda e Excluir Banner?", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let overrideAtual: (() => void) | null = null;
  const onSetBackOverride = vi.fn((fn: unknown) => {
    overrideAtual =
      typeof fn === "function"
        ? (fn as () => (() => void) | null)()
        : (fn as (() => void) | null);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    overrideAtual = null;
    h.banners = [
      {
        id: BANNER_UUID,
        imageUrl:
          "https://proj.supabase.co/storage/v1/object/public/banners/ativo.jpg",
        title: "Campanha Ativa",
        link: "",
        position: "home_top",
        active: true,
        order: 1,
      },
    ];
    h.addBanner.mockResolvedValue(undefined);
    h.updateBanner.mockResolvedValue(undefined);
    h.deleteBanner.mockResolvedValue(undefined);
    h.deleteStorageFile.mockResolvedValue(undefined);
    h.uploadBannerImage.mockResolvedValue(
      "https://proj.supabase.co/storage/v1/object/public/banners/nova.jpg",
    );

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

    globalThis.history.replaceState({ view: "home" }, "", "/");
    globalThis.history.pushState(
      { view: "admin-banners" },
      "",
      "/admin-banners",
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
    document.body.className = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          onSetBackOverride={onSetBackOverride}
          active={true}
        />,
      );
    });
    await act(async () => {
      await esperar();
    });
  }

  it("Banner já terminou: 1º Voltar fecha só o aviso e repõe a entrada; 2º Voltar pergunta o descarte", async () => {
    await montar();
    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();

    const entrada = document.getElementById(
      "banner-upload",
    ) as HTMLInputElement;
    Object.defineProperty(entrada, "files", {
      value: [new File(["x"], "foto.jpg", { type: "image/jpeg" })],
      configurable: true,
    });
    await act(async () => {
      entrada.dispatchEvent(new Event("change", { bubbles: true }));
      await esperar();
      await esperar();
    });

    await configurarTextos(true);
    await abrirMaisOpcoes();
    await act(async () => {
      document.getElementById("banner-scheduling-toggle")?.click();
    });
    const agora = Date.now();
    await act(async () => {
      digitar(
        document.getElementById("banner-start-date") as HTMLInputElement,
        emCampoLocal(new Date(agora - 5 * DIA_MS)),
      );
      digitar(
        document.getElementById("banner-end-date") as HTMLInputElement,
        emCampoLocal(new Date(agora - 2 * DIA_MS)),
      );
    });
    await act(async () => {
      botaoComTexto(document.body, "Salvar Alterações")?.click();
      await esperar();
      await esperar();
    });

    expect(document.body.textContent).toContain("Banner já terminou");
    expect(overrideAtual).toBeTypeOf("function");

    // 1º Voltar físico (navegador já consumiu modal: "banner").
    globalThis.history.replaceState(
      { view: "admin-banners" },
      "",
      "/admin-banners",
    );
    await act(async () => {
      overrideAtual?.();
      await esperar(20);
    });

    expect(document.body.textContent).not.toContain("Banner já terminou");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(botaoComTexto(document.body, "Salvar Alterações")).toBeDefined();
    expect(h.deleteStorageFile).not.toHaveBeenCalled();
    expect(h.addBanner).not.toHaveBeenCalled();
    expect(globalThis.history.state).toMatchObject({ modal: "banner" });

    // 2º Voltar físico: agora sim pergunta antes de descartar o editor.
    globalThis.history.replaceState(
      { view: "admin-banners" },
      "",
      "/admin-banners",
    );
    await act(async () => {
      overrideAtual?.();
      await esperar(20);
    });

    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Descartar o que você escreveu?");
  });

  it("AdminHelpModal (fecharAoVoltar): Voltar físico fecha só a ajuda antes da guarda do App", async () => {
    const guardaDoApp = vi.fn();
    const ouvirApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      guardaDoApp();
    };
    globalThis.addEventListener("popstate", ouvirApp);

    try {
      await montar();
      const botaoAjuda = document.querySelector<HTMLButtonElement>(
        'button[title="Como usar os Banners"]',
      );
      expect(botaoAjuda).not.toBeNull();

      await act(async () => {
        botaoAjuda!.click();
        await esperar(20);
      });

      expect(document.body.textContent).toContain("Parâmetros dos Banners");
      expect(globalThis.history.state).toMatchObject({
        view: "admin-banners",
        folhaDePolitica: true,
      });

      await act(async () => {
        globalThis.history.back();
        await esperar(60);
      });

      expect(document.body.textContent).not.toContain("Parâmetros dos Banners");
      expect(guardaDoApp).not.toHaveBeenCalled();
      expect(globalThis.location.pathname).toBe("/admin-banners");
    } finally {
      globalThis.removeEventListener("popstate", ouvirApp);
    }
  });

  it("Excluir Banner?: Voltar físico fecha só o diálogo sem excluir, e Cancelar devolve a entrada", async () => {
    const guardaDoApp = vi.fn();
    const ouvirApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      guardaDoApp();
    };
    globalThis.addEventListener("popstate", ouvirApp);

    try {
      await montar();
      const abrirExclusao = async () => {
        const lixeira = document.querySelector<HTMLButtonElement>(
          'button[aria-label="Excluir banner Campanha Ativa"]',
        );
        expect(lixeira).not.toBeNull();
        await act(async () => {
          lixeira!.click();
          await esperar(20);
        });
      };

      await abrirExclusao();
      expect(
        document.querySelector('[role="alertdialog"]')?.textContent,
      ).toContain("Excluir Banner?");
      expect(globalThis.history.state).toMatchObject({
        view: "admin-banners",
        folhaDePolitica: true,
      });

      // Voltar físico fecha só a confirmação sem excluir nem sair da tela.
      await act(async () => {
        globalThis.history.back();
        await esperar(60);
      });

      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(h.deleteBanner).not.toHaveBeenCalled();
      expect(guardaDoApp).not.toHaveBeenCalled();
      expect(globalThis.location.pathname).toBe("/admin-banners");

      // Reabrir e fechar pelo botão "Cancelar" devolve a entrada no histórico.
      await abrirExclusao();
      expect(globalThis.history.state?.folhaDePolitica).toBe(true);
      await act(async () => {
        botaoComTexto(document.body, "Cancelar")?.click();
        await esperar(60);
      });

      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(h.deleteBanner).not.toHaveBeenCalled();
      expect(guardaDoApp).not.toHaveBeenCalled();
      expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();
      expect(globalThis.location.pathname).toBe("/admin-banners");

      // Próximo Voltar sai normalmente de /admin-banners.
      await act(async () => {
        globalThis.history.back();
        await esperar(60);
      });
      expect(guardaDoApp).toHaveBeenCalledTimes(1);
      expect(globalThis.location.pathname).toBe("/");
    } finally {
      globalThis.removeEventListener("popstate", ouvirApp);
    }
  });
});
