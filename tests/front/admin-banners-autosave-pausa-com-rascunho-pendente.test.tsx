// @vitest-environment jsdom
// Regressão (defeito 2a): enquanto a oferta de recuperação de rascunho antigo
// (`draftToRecover !== null`) espera a decisão da lojista, o salvamento
// automático continuava rodando após 1 s e sobrescrevia o rascunho antigo
// assim que ela mexia em qualquer campo antes de decidir.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const addBanner = vi.fn();
const updateBanner = vi.fn();
const deleteStorageFile = vi.fn();
const uploadBannerImage = vi.fn();
const onSetDirty = vi.fn();

const CHAVE_DO_RASCUNHO = "admin_banner_form_draft:lojista-1";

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
  "AdminBannersView — autosave pausa enquanto rascunho antigo aguarda decisão",
  { timeout: 30000 },
  () => {
    let raiz: Root;
    let hospedeiro: HTMLDivElement;
    let armazem: Map<string, string>;

    beforeEach(() => {
      vi.clearAllMocks();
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

    async function clicarNoAviso(texto: string) {
      const aviso = hospedeiro.querySelector("aside");
      if (!aviso) throw new Error("Aviso de rascunho ausente");
      const botao = [...aviso.querySelectorAll("button")].find((b) =>
        b.textContent?.includes(texto),
      ) as HTMLButtonElement | undefined;
      if (!botao) throw new Error(`Botão ${texto} ausente no aviso`);
      await act(async () => botao.click());
      await act(async () => esperar());
    }

    function criarRascunhoAntigo() {
      return JSON.stringify({
        formData: { ...bannerDeAbertura, title: "Rascunho antigo precioso" },
        base: { ...bannerDeAbertura },
        editingBannerId: bannerDeAbertura.id,
        savedAt: new Date().toISOString(),
      });
    }

    it("editar antes de decidir não sobrescreve o rascunho antigo; ao descartar a oferta, o autosave volta a gravar", async () => {
      const rascunhoAntigo = criarRascunhoAntigo();
      armazem.set(CHAVE_DO_RASCUNHO, rascunhoAntigo);

      await renderizar();
      await editarPrimeiroBanner();

      expect(hospedeiro.querySelector("aside")?.textContent).toContain(
        "Rascunho salvo",
      );

      await digitarTitulo("Edição antes de decidir");
      // Mais que o debounce de 1 s do salvamento automático.
      await act(async () => esperar(1200));

      // O rascunho antigo segue intacto enquanto a oferta aguarda decisão.
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBe(rascunhoAntigo);

      // Ao descartar a oferta, `draftToRecover` vira null e o efeito volta a
      // gravar o que ela já digitou.
      await clicarNoAviso("Descartar");
      expect(hospedeiro.querySelector("aside")).toBeNull();
      expect(armazem.get(CHAVE_DO_RASCUNHO)).toBeUndefined();

      await act(async () => esperar(1200));
      const guardado = armazem.get(CHAVE_DO_RASCUNHO);
      expect(guardado).toBeDefined();
      expect(JSON.parse(guardado!).formData.title).toBe(
        "Edição antes de decidir",
      );
    });

    it("ao recuperar o rascunho antigo, novas edições voltam a ser salvas automaticamente", async () => {
      armazem.set(CHAVE_DO_RASCUNHO, criarRascunhoAntigo());

      await renderizar();
      await editarPrimeiroBanner();
      await clicarNoAviso("Recuperar");

      expect(
        (document.getElementById("banner-title") as HTMLInputElement).value,
      ).toBe("Rascunho antigo precioso");

      await digitarTitulo("Editado depois de recuperar");
      await act(async () => esperar(1200));

      const guardado = armazem.get(CHAVE_DO_RASCUNHO);
      expect(guardado).toBeDefined();
      expect(JSON.parse(guardado!).formData.title).toBe(
        "Editado depois de recuperar",
      );
    });
  },
);
