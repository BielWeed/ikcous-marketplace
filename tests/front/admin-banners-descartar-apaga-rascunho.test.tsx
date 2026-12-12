// @vitest-environment jsdom
// Regressão (defeito 1): clicar em "Descartar" na pergunta do editor de banner
// não apagava o rascunho (`admin_banner_form_draft:<uid>` no localStorage) —
// com foto recém-enviada, `handleOpenChange(false)` ainda regravava o JSON.
// Ao reabrir o editor, o que foi mandado descartar voltava como "Rascunho
// salvo ... Deseja recuperar?".
import { descartarRascunhoDoBanner } from "@/lib/rascunho-do-banner";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirNovoBannerPelaBarra,
  descartarNaPergunta,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const addBanner = vi.fn();
const updateBanner = vi.fn();
const deleteStorageFile = vi.fn();
const uploadBannerImage = vi.fn();
const onSetDirty = vi.fn();

const CHAVE_DO_RASCUNHO = "admin_banner_form_draft:lojista-1";
const CHAVE_DE_OUTRA_CONTA = "admin_banner_form_draft:lojista-2";

const bannerDeAbertura = {
  id: "banner-1",
  imageUrl: "https://proj.supabase.co/storage/v1/object/public/banners/a.jpg",
  title: "Campanha Ativa",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 1,
  overlayOpacity: 40,
  showTextOverlay: true,
  templateType: "default",
};

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [bannerDeAbertura],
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
  "AdminBannersView — Descartar apaga o rascunho do banner",
  { timeout: 30000 },
  () => {
    let raiz: Root;
    let hospedeiro: HTMLDivElement;
    let armazem: Map<string, string>;

    beforeEach(() => {
      vi.clearAllMocks();
      updateBanner.mockResolvedValue(undefined);
      deleteStorageFile.mockResolvedValue(undefined);
      vi.spyOn(console, "warn").mockImplementation(() => {});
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

    async function editarPrimeiroBanner() {
      const editar = hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Editar"]',
      );
      if (!editar) throw new Error("Botão Editar ausente");
      await act(async () => editar.click());
      await act(async () => esperar());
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

    it("Descartar na pergunta apaga o rascunho e reabrir não oferece recuperar", async () => {
      await renderizar();
      await editarPrimeiroBanner();
      await digitarTitulo("Título que vou descartar");
      // O salvamento automático espera 1 s parado.
      await act(async () => esperar(1100));
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeDefined();

      await clicar("Cancelar");
      await descartarNaPergunta();

      expect(document.getElementById("banner-title")).toBeNull();
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeUndefined();

      await editarPrimeiroBanner();
      expect(document.body.textContent).not.toContain("Rascunho salvo");
      expect(botao("Recuperar")).toBeUndefined();
    });

    it("com foto recém-enviada, Descartar apaga a foto órfã e NÃO regrava o rascunho", async () => {
      const urlNova =
        "https://proj.supabase.co/storage/v1/object/public/banners/orfa-descartada.jpg";
      uploadBannerImage.mockResolvedValue(urlNova);

      await renderizar();
      await abrirNovoBannerPelaBarra();
      await escolherImagemPropria();

      const input = document.getElementById(
        "banner-upload",
      ) as HTMLInputElement;
      Object.defineProperty(input, "files", {
        value: [new File(["img"], "nova.jpg", { type: "image/jpeg" })],
        configurable: true,
      });
      await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await esperar();
        await esperar();
      });

      await act(async () => esperar(1100));
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeDefined();

      await clicar("Cancelar");
      await descartarNaPergunta();

      expect(deleteStorageFile).toHaveBeenCalledWith(urlNova);
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeUndefined();
    });

    it("descartarRascunhoDoBanner apaga só a conta certa e tolera storage bloqueado", () => {
      armazem.set(CHAVE_DO_RASCUNHO, '{"formData":{"title":"A"}}');
      armazem.set(CHAVE_DE_OUTRA_CONTA, '{"formData":{"title":"B"}}');

      descartarRascunhoDoBanner(undefined);
      descartarRascunhoDoBanner("");
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeDefined();

      descartarRascunhoDoBanner("lojista-1");
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeUndefined();
      expect(armazem.get(CHAVE_DE_OUTRA_CONTA)).toBe(
        '{"formData":{"title":"B"}}',
      );

      const original = Object.getOwnPropertyDescriptor(
        globalThis,
        "localStorage",
      );
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
      try {
        expect(() => descartarRascunhoDoBanner("lojista-1")).not.toThrow();
      } finally {
        if (original) {
          Object.defineProperty(globalThis, "localStorage", original);
        }
      }
    });
  },
);
