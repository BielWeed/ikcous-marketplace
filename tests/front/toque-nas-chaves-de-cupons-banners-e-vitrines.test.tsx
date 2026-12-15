// @vitest-environment jsdom
//
// Chaves e botões diretos de Cupons, Banners e Vitrines gravam com 1 toque. O
// 2º toque de um toque duplo não pode gravar depois que uma janela fecha (ou a
// folha de editar abre), nem no item que subiu quando a lista mudou. Teclado e
// leitor de tela (`detail` 0) agem na hora.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  cuponsIniciais: [] as any[],
  definirCupons: (_l: any) => {},
  updateCoupon: vi.fn(),
  bannersIniciais: [] as any[],
  definirBanners: (_l: any) => {},
  updateBanner: vi.fn(),
  reorderBanners: vi.fn(),
  secoesIniciais: [] as any[],
  definirSecoes: (_l: any) => {},
  updateConfig: vi.fn(),
  produtos: [] as any[],
}));

vi.mock("@/hooks/useCoupons", async () => {
  const { useState } = await import("react");
  const deleteCoupon = vi.fn();
  const refreshCoupons = vi.fn();
  return {
    useCoupons: () => {
      const [coupons, definir] = useState(h.cuponsIniciais);
      h.definirCupons = definir;
      return {
        coupons,
        loading: false,
        updateCoupon: h.updateCoupon,
        deleteCoupon,
        refreshCoupons,
      };
    },
  };
});
vi.mock("@/hooks/useBanners", async () => {
  const { useState } = await import("react");
  const estaveis = {
    uploadBannerImage: vi.fn(),
    addBanner: vi.fn(),
    deleteBanner: vi.fn(),
    deleteStorageFile: vi.fn(),
    refreshBanners: vi.fn(),
  };
  return {
    useBanners: () => {
      const [banners, definir] = useState(h.bannersIniciais);
      h.definirBanners = definir;
      return {
        ...estaveis,
        banners,
        isLoaded: true,
        updateBanner: h.updateBanner,
        reorderBanners: h.reorderBanners,
      };
    },
  };
});
vi.mock("@/contexts/StoreContext", async () => {
  const { useState } = await import("react");
  return {
    useStore: () => {
      const [homeSections, definir] = useState(h.secoesIniciais);
      h.definirSecoes = definir;
      return {
        config: {
          enableCoupons: true,
          primaryColor: "#FFBF00",
          homeSections,
        },
        isLoaded: true,
        updateConfig: h.updateConfig,
      };
    },
  };
});
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: h.produtos }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
let agora = 10_000;

beforeEach(() => {
  vi.clearAllMocks();
  // Só cresce: `fechouEm` é do módulo e atravessa os testes.
  agora += 100_000;
  vi.spyOn(performance, "now").mockImplementation(() => agora);
  vi.spyOn(window.history, "back").mockImplementation(() => {});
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
  vi.stubGlobal("ResizeObserver", ObservadorFalso);
  vi.stubGlobal("IntersectionObserver", ObservadorFalso);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  Element.prototype.scrollIntoView = vi.fn();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function passar(ms: number) {
  agora += ms;
}

function achar<T extends HTMLElement = HTMLButtonElement>(seletor: string): T {
  const achado = document.querySelector<T>(seletor);
  if (!achado) throw new Error(`sem ${seletor}`);
  return achado;
}

const porRotulo = (rotulo: string) => achar(`[aria-label="${rotulo}"]`);

function porTexto(texto: string) {
  const achado = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find((b) => b.textContent?.trim() === texto);
  if (!achado) throw new Error(`sem o botão "${texto}"`);
  return achado;
}

/** `detail` 1+ é dedo/mouse; 0 é teclado e leitor de tela. */
async function tocar(alvo: HTMLElement, detail = 1) {
  await act(async () => {
    alvo.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail }),
    );
  });
}

const cupom = (id: string, code: string) => ({
  id,
  code,
  type: "percentage",
  value: 10,
  usageCount: 0,
  active: true,
});

describe("Cupons", () => {
  const chave = (code: string) => porRotulo(`Ativação manual de ${code}`);
  const chaveGeral = () => achar("#enable-coupons-switch");
  const nomeDaChaveGeral = () =>
    achar<HTMLLabelElement>('label[for="enable-coupons-switch"]');

  beforeEach(async () => {
    h.cuponsIniciais = [cupom("c1", "PRIMEIRO"), cupom("c2", "SEGUNDO")];
    h.updateCoupon.mockResolvedValue(undefined);
    h.updateConfig.mockResolvedValue(true);
    const { AdminCouponsView } = await import("@/views/admin/AdminCouponsView");
    await act(async () => {
      raiz.render(<AdminCouponsView active={true} onNavigate={vi.fn()} />);
    });
    passar(1000);
  });

  const abrirECancelarAExclusao = async () => {
    await tocar(porRotulo("Excluir cupom PRIMEIRO"));
    passar(1000);
    await tocar(porTexto("Cancelar"));
    passar(200);
  };

  it("janela que fecha: a chave do cupom espera 450 ms", async () => {
    await abrirECancelarAExclusao();
    await tocar(chave("SEGUNDO"));
    expect(h.updateCoupon).not.toHaveBeenCalled();
    passar(250);
    await tocar(chave("SEGUNDO"));
    expect(h.updateCoupon).toHaveBeenCalledWith("c2", { active: false });
  });

  it.each([
    ["a chave geral", chaveGeral],
    ["o nome da chave geral", nomeDaChaveGeral],
  ])("janela que fecha: %s espera 450 ms", async (_o, alvo) => {
    await abrirECancelarAExclusao();
    await tocar(alvo());
    expect(h.updateConfig).not.toHaveBeenCalled();
    passar(250);
    await tocar(alvo());
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
  });

  it("o cupom que sobe no lugar do excluído não é desligado", async () => {
    passar(5000);
    await act(async () => h.definirCupons([cupom("c2", "SEGUNDO")]));
    passar(449);
    await tocar(chave("SEGUNDO"));
    expect(h.updateCoupon).not.toHaveBeenCalled();
    passar(1);
    await tocar(chave("SEGUNDO"));
    expect(h.updateCoupon).toHaveBeenCalledTimes(1);
  });

  it("teclado (detail 0) liga e desliga na hora", async () => {
    await abrirECancelarAExclusao();
    await act(async () => h.definirCupons([cupom("c2", "SEGUNDO")]));
    await tocar(chave("SEGUNDO"), 0);
    await tocar(chaveGeral(), 0);
    expect(h.updateCoupon).toHaveBeenCalledTimes(1);
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
  });
});

const banner = (id: string, order: number) => ({
  id,
  title: `Campanha ${id}`,
  imageUrl: `https://proj.supabase.co/storage/v1/object/public/banners/${id}.jpg`,
  link: "",
  position: "home_top",
  active: true,
  order,
});

describe("Banners", () => {
  const chave = (id: string) => porRotulo(`Exibir Campanha ${id}`);
  const areaDaChave = (id: string) =>
    achar<HTMLLabelElement>(`label[for="banner-card-active-${id}"]`);
  const descer = (id: string) => porRotulo(`Descer banner Campanha ${id}`);
  const subir = (id: string) => porRotulo(`Subir banner Campanha ${id}`);

  beforeEach(async () => {
    h.bannersIniciais = [banner("a", 1), banner("b", 2), banner("c", 3)];
    h.updateBanner.mockResolvedValue(undefined);
    // Como o hook de verdade: troca na tela antes da resposta do banco.
    h.reorderBanners.mockImplementation(async () => {
      h.definirBanners([banner("b", 1), banner("a", 2), banner("c", 3)]);
    });
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(
        <AdminBannersView
          active={true}
          onNavigate={vi.fn()}
          onSetBackOverride={vi.fn()}
        />,
      );
    });
    passar(1000);
  });

  describe.each([
    ["a pergunta de excluir", "Excluir banner Campanha a"],
    ["o editor", "Editar banner Campanha a"],
  ])("depois de fechar %s", (_janela, abrir) => {
    beforeEach(async () => {
      await tocar(porRotulo(abrir));
      passar(1000);
      await tocar(porTexto("Cancelar"));
      passar(200);
    });

    it.each([
      ["a chave", () => chave("b")],
      ["a área em volta da chave", () => areaDaChave("b")],
    ])("%s espera 450 ms", async (_o, alvo) => {
      await tocar(alvo());
      expect(h.updateBanner).not.toHaveBeenCalled();
      passar(250);
      await tocar(alvo());
      expect(h.updateBanner).toHaveBeenCalledWith("b", { active: false });
    });

    it.each([
      ["descer", () => descer("b")],
      ["subir", () => subir("b")],
    ])("a seta de %s espera 450 ms", async (_o, alvo) => {
      await tocar(alvo());
      expect(h.reorderBanners).not.toHaveBeenCalled();
      passar(250);
      await tocar(alvo());
      expect(h.reorderBanners).toHaveBeenCalledTimes(1);
    });
  });

  it("toque duplo na seta não desfaz a troca pelo banner que veio para baixo do dedo", async () => {
    await tocar(descer("a"));
    expect(h.reorderBanners).toHaveBeenCalledTimes(1);
    passar(200);
    // No lugar da seta de "a" agora está a de "b".
    await tocar(descer("b"));
    await tocar(chave("b"));
    await tocar(areaDaChave("b"));
    expect(h.reorderBanners).toHaveBeenCalledTimes(1);
    expect(h.updateBanner).not.toHaveBeenCalled();
    passar(250);
    await tocar(descer("b"));
    expect(h.reorderBanners).toHaveBeenCalledTimes(2);
  });

  it("teclado (detail 0) age na hora", async () => {
    await tocar(porRotulo("Excluir banner Campanha a"));
    await tocar(porTexto("Cancelar"), 0);
    await tocar(chave("b"), 0);
    await tocar(descer("a"), 0);
    expect(h.updateBanner).toHaveBeenCalledTimes(1);
    expect(h.reorderBanners).toHaveBeenCalledTimes(1);
  });
});

const vitrine = (id: string) => ({
  id: `custom_${id}`,
  title: `Kit ${id}`,
  active: true,
  isCustom: true,
  maxItems: 6,
  productIds: [] as string[],
});

describe("Vitrines", () => {
  const chave = (id: string) => porRotulo(`Exibir na loja: Kit ${id}`);
  const descer = (id: string) => porRotulo(`Descer vitrine Kit ${id}`);
  const outroLayout = (id: string) =>
    descer(id)
      .closest('[data-testid="cartao-vitrine"]')!
      .querySelector<HTMLButtonElement>(
        'button[aria-label^="Layout "][aria-pressed="false"]',
      )!;

  beforeEach(async () => {
    h.secoesIniciais = [vitrine("a"), vitrine("b"), vitrine("c")];
    // Com foto (sem ela a vitrine automática não mostra) e três: desmarcar o
    // último da lista não grava.
    h.produtos = ["p1", "p2", "p3"].map((id) => ({
      id,
      name: `Caneca ${id}`,
      price: 20,
      stock: 5,
      isActive: true,
      images: [`https://exemplo.invalid/${id}.jpg`],
      variants: [],
    }));
    h.updateConfig.mockImplementation(async (novo: any) => {
      h.definirSecoes(novo.homeSections);
      return true;
    });
    const { AdminCarouselsView } = await import(
      "@/views/admin/AdminCarouselsView"
    );
    await act(async () => {
      raiz.render(<AdminCarouselsView onNavigate={vi.fn()} />);
    });
    passar(1000);
  });

  it.each([
    ["a chave", () => chave("b")],
    ["a seta", () => descer("b")],
    ["o layout", () => outroLayout("b")],
  ])("depois de fechar a folha, %s espera 450 ms", async (_o, alvo) => {
    await tocar(porRotulo("Editar vitrine Kit a"));
    passar(1000);
    await tocar(porRotulo("Fechar"));
    passar(200);
    await tocar(alvo());
    expect(h.updateConfig).not.toHaveBeenCalled();
    passar(250);
    await tocar(alvo());
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
  });

  it("toque duplo na seta não grava na vitrine que veio para baixo do dedo", async () => {
    await tocar(descer("a"));
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
    passar(200);
    await tocar(descer("b"));
    await tocar(chave("b"));
    await tocar(outroLayout("b"));
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
    passar(250);
    await tocar(descer("b"));
    expect(h.updateConfig).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a quantidade", () => porTexto("8")],
    ["'Escolher'", () => porTexto("Escolher")],
    ["o produto da lista", () => achar('[data-produto-id="p1"]')],
  ])(
    "a folha abre sob o dedo: %s não grava no toque duplo",
    async (_o, alvo) => {
      await tocar(porRotulo("Editar vitrine Kit a"));
      passar(200);
      await tocar(alvo());
      expect(h.updateConfig).not.toHaveBeenCalled();
      passar(250);
      await tocar(alvo());
      expect(h.updateConfig).toHaveBeenCalledTimes(1);
    },
  );

  it("na folha, o produto que troca de lugar não é marcado pelo toque duplo", async () => {
    const produto = (id: string) => achar(`[data-produto-id="${id}"]`);
    const primeira = () =>
      achar("[data-produto-id]").getAttribute("data-produto-id");
    await tocar(porRotulo("Editar vitrine Kit a"));
    passar(1000);
    // Desmarcar manda a linha para o fim: a de "p2" vem para baixo do dedo.
    expect(primeira()).toBe("p1");
    await tocar(produto("p1"));
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
    expect(primeira()).toBe("p2");
    passar(200);
    await tocar(produto("p2"));
    expect(h.updateConfig).toHaveBeenCalledTimes(1);
    passar(250);
    await tocar(produto("p2"));
    expect(h.updateConfig).toHaveBeenCalledTimes(2);
  });

  it("teclado (detail 0) age na hora", async () => {
    await tocar(descer("a"), 0);
    await tocar(chave("b"), 0);
    await tocar(porRotulo("Editar vitrine Kit a"), 0);
    await tocar(porTexto("8"), 0);
    expect(h.updateConfig).toHaveBeenCalledTimes(3);
  });
});
