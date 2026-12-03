// @vitest-environment jsdom
//
// Cliques duplos no mesmo tick em AdminBannersView (alternar ativo,
// excluir na confirmação e setas de reordenar) não podem disparar duas
// chamadas em paralelo antes de o React aplicar `isProcessing`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const updateBanner = vi.fn();
const deleteBanner = vi.fn();
const reorderBanners = vi.fn();

const banner1 = {
  id: "b1",
  imageUrl: "https://example.com/b1.jpg",
  title: "Banner Um",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 1,
};

const banner2 = {
  id: "b2",
  imageUrl: "https://example.com/b2.jpg",
  title: "Banner Dois",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 2,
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
    uploadBannerImage: vi.fn(),
    addBanner: vi.fn(),
    updateBanner,
    deleteBanner,
    deleteStorageFile: vi.fn(),
    reorderBanners,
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
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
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

function adiada<T>() {
  let resolver!: (v: T) => void;
  const promessa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

describe("AdminBannersView — travas síncronas contra duplo clique", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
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
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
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
    });
  }

  const botaoPorTexto = (texto: string) =>
    Array.from(document.body.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === texto,
    ) as HTMLButtonElement | undefined;

  it("duplo clique no mesmo tick no interruptor Exibir chama updateBanner uma única vez", async () => {
    const pendente = adiada<void>();
    updateBanner.mockReturnValue(pendente.promessa);
    await montar();

    const interruptor = hospedeiro.querySelector<HTMLButtonElement>(
      `#banner-card-active-${banner1.id}`,
    )!;
    expect(interruptor).toBeDefined();

    await act(async () => {
      interruptor.click();
      interruptor.click();
    });

    expect(updateBanner).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendente.resolver(undefined);
    });
  });

  it("duplo clique no mesmo tick em 'Excluir Banner' chama deleteBanner uma única vez e desabilita o botão", async () => {
    const pendente = adiada<void>();
    deleteBanner.mockReturnValue(pendente.promessa);
    await montar();

    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>(
          `button[aria-label="Excluir banner ${banner1.title}"]`,
        )!
        .click();
    });

    const confirmar = botaoPorTexto("Excluir Banner");
    expect(confirmar).toBeDefined();

    await act(async () => {
      confirmar!.click();
      confirmar!.click();
    });

    expect(deleteBanner).toHaveBeenCalledTimes(1);
    expect(botaoPorTexto("Excluir Banner")).toBeUndefined();
    expect(
      hospedeiro.querySelector<HTMLButtonElement>(
        `button[aria-label="Excluir banner ${banner1.title}"]`,
      )?.disabled,
    ).toBe(true);

    await act(async () => {
      pendente.resolver(undefined);
    });
  });

  it("duplo clique no mesmo tick na seta de reordenar chama reorderBanners uma única vez", async () => {
    const pendente = adiada<void>();
    reorderBanners.mockReturnValue(pendente.promessa);
    await montar();

    const descer = hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="Descer banner ${banner1.title}"]`,
    )!;
    expect(descer).toBeDefined();

    await act(async () => {
      descer.click();
      descer.click();
    });

    expect(reorderBanners).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendente.resolver(undefined);
    });
  });
});
