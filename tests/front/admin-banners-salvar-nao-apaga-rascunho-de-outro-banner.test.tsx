// @vitest-environment jsdom
// Regressão (defeito 2b): salvar qualquer banner apagava a chave de rascunho
// do usuário incondicionalmente (`admin_banner_form_draft:<uid>`), destruindo
// o rascunho válido de OUTRO banner (ou de um banner novo). Agora só apaga
// quando `situacaoDoRascunhoDoBanner` não retorna `"ignorar"`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirNovoBannerPelaBarra,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const addBanner = vi.fn();
const updateBanner = vi.fn();
const deleteStorageFile = vi.fn();
const uploadBannerImage = vi.fn();
const onSetDirty = vi.fn();

const CHAVE_DO_RASCUNHO = "admin_banner_form_draft:lojista-1";

const banner1 = {
  id: "banner-1",
  imageUrl: "https://proj.supabase.co/storage/v1/object/public/banners/1.jpg",
  title: "Banner Um",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 1,
  overlayOpacity: 40,
  showTextOverlay: true,
  templateType: "default",
};

const banner2 = {
  id: "banner-2",
  imageUrl: "https://proj.supabase.co/storage/v1/object/public/banners/2.jpg",
  title: "Banner Dois",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 2,
  overlayOpacity: 40,
  showTextOverlay: true,
  templateType: "default",
};

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [banner1, banner2],
    isLoaded: true,
    erroDeLeitura: false,
    lerBannerAtual: vi.fn(),
    uploadBannerImage,
    addBanner,
    updateBanner,
    deleteBanner: vi.fn(),
    deleteStorageFile,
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
    error: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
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

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

describe(
  "AdminBannersView — salvar um banner não apaga o rascunho de outro banner",
  { timeout: 30000 },
  () => {
    let raiz: Root;
    let hospedeiro: HTMLDivElement;
    let armazem: Map<string, string>;

    beforeEach(() => {
      vi.clearAllMocks();
      addBanner.mockResolvedValue(undefined);
      updateBanner.mockResolvedValue(undefined);
      deleteStorageFile.mockResolvedValue(undefined);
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
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    async function renderizar() {
      const { AdminBannersView } = await import(
        "@/views/admin/AdminBannersView"
      );
      await act(async () => {
        raiz.render(
          <AdminBannersView
            onNavigate={() => 0}
            active={true}
            onSetDirty={onSetDirty}
          />,
        );
      });
      await act(async () => esperar());
    }

    const botao = (texto: string) =>
      [...hospedeiro.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(texto),
      ) as HTMLButtonElement | undefined;

    async function clicar(texto: string) {
      const b = botao(texto);
      if (!b) throw new Error(`Botão ${texto} ausente`);
      await act(async () => b.click());
      await act(async () => esperar());
    }

    async function editarBannerUm() {
      const editar = hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Editar"]',
      );
      if (!editar) throw new Error("Botão Editar ausente");
      await act(async () => editar.click());
      await act(async () => esperar());
      expect(
        (document.getElementById("banner-title") as HTMLInputElement).value,
      ).toBe(banner1.title);
    }

    async function digitarTitulo(valor: string) {
      const campo = document.getElementById("banner-title") as HTMLInputElement;
      await act(async () => {
        campo.focus();
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set?.call(campo, valor);
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      });
    }

    it("salvar banner-1 preserva o rascunho válido de banner-2", async () => {
      const rascunhoDeBanner2 = JSON.stringify({
        formData: { ...banner2, title: "Rascunho do banner 2" },
        base: { ...banner2 },
        editingBannerId: banner2.id,
        savedAt: new Date().toISOString(),
      });
      armazem.set(CHAVE_DO_RASCUNHO, rascunhoDeBanner2);

      await renderizar();
      await editarBannerUm();
      expect(botao("Recuperar")).toBeUndefined();

      await digitarTitulo("Banner Um Atualizado");
      // Salva imediatamente (antes de 1 s do autosave) para isolar o salvar.
      await clicar("Salvar Alterações");

      expect(updateBanner).toHaveBeenCalledWith(banner1.id, {
        title: "Banner Um Atualizado",
      });
      expect(document.getElementById("banner-title")).toBeNull();
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBe(rascunhoDeBanner2);
    });

    it("salvar banner-1 preserva o rascunho válido de um banner novo", async () => {
      const rascunhoNovo = JSON.stringify({
        formData: { ...banner1, title: "Campanha nova em rascunho" },
        savedAt: new Date().toISOString(),
      });
      armazem.set(CHAVE_DO_RASCUNHO, rascunhoNovo);

      await renderizar();
      await editarBannerUm();
      await digitarTitulo("Banner Um Atualizado");
      await clicar("Salvar Alterações");

      expect(updateBanner).toHaveBeenCalledTimes(1);
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBe(rascunhoNovo);
    });

    it("salvar um banner novo preserva o rascunho válido de banner-2", async () => {
      const rascunhoDeBanner2 = JSON.stringify({
        formData: { ...banner2, title: "Rascunho do banner 2" },
        base: { ...banner2 },
        editingBannerId: banner2.id,
        savedAt: new Date().toISOString(),
      });
      armazem.set(CHAVE_DO_RASCUNHO, rascunhoDeBanner2);
      uploadBannerImage.mockResolvedValue(
        "https://proj.supabase.co/storage/v1/object/public/banners/novo.jpg",
      );

      await renderizar();
      await abrirNovoBannerPelaBarra();
      await escolherImagemPropria();

      const input = document.getElementById(
        "banner-upload",
      ) as HTMLInputElement;
      Object.defineProperty(input, "files", {
        value: [new File(["img"], "novo.jpg", { type: "image/jpeg" })],
        configurable: true,
      });
      await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await esperar();
        await esperar();
      });

      await clicar("Salvar Banner");

      expect(addBanner).toHaveBeenCalledTimes(1);
      expect(botao("Salvar Banner")).toBeUndefined();
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBe(rascunhoDeBanner2);
    });

    it("controle: salvar banner-1 apaga o rascunho do próprio banner-1 e também rascunho vencido de outro banner", async () => {
      armazem.set(
        CHAVE_DO_RASCUNHO,
        JSON.stringify({
          formData: { ...banner1, title: "Rascunho do banner 1" },
          base: { ...banner1 },
          editingBannerId: banner1.id,
          savedAt: new Date().toISOString(),
        }),
      );

      await renderizar();
      await editarBannerUm();
      await digitarTitulo("Banner Um Salvo");
      await clicar("Salvar Alterações");

      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeUndefined();

      // Rascunho vencido (> 7 dias) de outro banner gravado depois de abrir o
      // editor: situacao === "descartar", logo é apagado ao salvar.
      await editarBannerUm();
      armazem.set(
        CHAVE_DO_RASCUNHO,
        JSON.stringify({
          formData: { ...banner2, title: "Rascunho velho do banner 2" },
          base: { ...banner2 },
          editingBannerId: banner2.id,
          savedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
        }),
      );
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeDefined();
      await digitarTitulo("Banner Um Salvo 2");
      await clicar("Salvar Alterações");

      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeUndefined();
    });
  },
);
