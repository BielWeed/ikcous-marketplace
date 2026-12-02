// @vitest-environment jsdom
//
// Dois aparelhos abrem o mesmo banner. Um muda o fim de 20/12 para 12/12 e
// salva; o outro, com a tela velha, muda só o início para 15/12 e salva. A tela
// velha só enxergava o fim de 20/12, validava "tudo certo" e mandava só o
// início: o banco ficava com início 15/12 e fim 12/12, a lista dizia
// "Agendado" e a cliente nunca via o banner.
//
// Agora, ao mexer no início OU no fim de um banner que já existe, o painel
// relê o banner antes de gravar e confere a data que a lojista NÃO mexeu contra
// o que está gravado de verdade. Combinação impossível: não grava e diz qual
// data mudou em outro aparelho. Combinação possível: as duas datas seguem
// juntas no mesmo envio, e a da outra ponta é a do banco (não a da tela velha,
// que desfaria o que o outro aparelho gravou).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { abrirMaisOpcoes, configurarTextos } from "./helpers/editor-de-banner";

const h = vi.hoisted(() => ({
  banners: [] as Record<string, unknown>[],
  toastError: vi.fn(),
  updateBanner: vi.fn(),
  lerBannerAtual: vi.fn(),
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
    updateBanner: h.updateBanner,
    lerBannerAtual: h.lerBannerAtual,
    deleteBanner: vi.fn(),
    deleteStorageFile: vi.fn(),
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
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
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

const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// Meio-dia de Brasília (UTC-03:00) = 15:00 UTC. Datas fixas e no futuro.
const meioDia = (mes: number, dia: number) =>
  `2027-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}T15:00:00.000Z`;
const campoDoDia = (mes: number, dia: number) =>
  `2027-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}T12:00`;

// O que a tela velha enxerga: início 01/12, fim 20/12.
const INICIO_DA_TELA = meioDia(12, 1);
const FIM_DA_TELA = meioDia(12, 20);

function botaoComTexto(texto: string) {
  return [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function digitar(el: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AdminBannersView: as datas do banner gravam juntas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    await import("@/views/admin/AdminBannersView");
  }, 120_000);

  beforeEach(() => {
    vi.clearAllMocks();
    h.updateBanner.mockResolvedValue(undefined);
    h.banners = [
      {
        id: "banner-1",
        imageUrl:
          "https://proj.supabase.co/storage/v1/object/public/banners/a.jpg",
        title: "Campanha de teste",
        link: "",
        position: "home_top",
        active: true,
        order: 1,
        startDate: INICIO_DA_TELA,
        endDate: FIM_DA_TELA,
      },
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
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** O banner como o banco o guarda AGORA (outro aparelho já mexeu). */
  function bancoAgora(extra: Record<string, unknown>) {
    h.lerBannerAtual.mockResolvedValue({ ...h.banners[0], ...extra });
  }

  async function abrirEdicao() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(<AdminBannersView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await esperar();
    });
    const editar = document.querySelector<HTMLButtonElement>(
      'button[title="Editar"]',
    );
    expect(editar).not.toBeNull();
    await act(async () => {
      editar?.click();
      await esperar();
    });
    await configurarTextos(true);
    await abrirMaisOpcoes();
    expect(document.getElementById("banner-end-date")).not.toBeNull();
  }

  async function digitarData(id: string, valor: string) {
    await act(async () => {
      digitar(document.getElementById(id) as HTMLInputElement, valor);
    });
  }

  async function salvar() {
    await act(async () => {
      botaoComTexto("Salvar Alterações")?.click();
      await esperar();
      await esperar();
    });
  }

  it("mexeu só no início e o fim foi para antes dele em outro aparelho: não grava e diz qual data mudou", async () => {
    bancoAgora({ endDate: meioDia(12, 12) });
    await abrirEdicao();
    await digitarData("banner-start-date", campoDoDia(12, 15));
    await salvar();

    expect(h.lerBannerAtual).toHaveBeenCalledWith("banner-1");
    expect(h.updateBanner).not.toHaveBeenCalled();
    expect(h.toastError).toHaveBeenCalledWith(
      "O fim deste banner foi alterado em outro aparelho para 12/12. Ajuste as datas.",
    );
  });

  it("mexeu só no fim e o início foi para depois dele em outro aparelho: não grava e diz qual data mudou", async () => {
    bancoAgora({ startDate: meioDia(12, 18) });
    await abrirEdicao();
    await digitarData("banner-end-date", campoDoDia(12, 10));
    await salvar();

    expect(h.updateBanner).not.toHaveBeenCalled();
    expect(h.toastError).toHaveBeenCalledWith(
      "O início deste banner foi alterado em outro aparelho para 18/12. Ajuste as datas.",
    );
  });

  it("outro aparelho mexeu na outra data mas a combinação continua boa: grava as DUAS juntas, a da outra ponta é a do banco", async () => {
    bancoAgora({ endDate: meioDia(12, 25) });
    await abrirEdicao();
    await digitarData("banner-start-date", campoDoDia(12, 15));
    await salvar();

    expect(h.toastError).not.toHaveBeenCalled();
    expect(h.updateBanner).toHaveBeenCalledTimes(1);
    const [id, mexidos] = h.updateBanner.mock.calls[0];
    expect(id).toBe("banner-1");
    expect(mexidos.startDate).toBe(meioDia(12, 15));
    expect(mexidos.endDate).toBe(meioDia(12, 25));
  });

  it("banco igual à tela: mexer numa data manda as duas datas no mesmo envio", async () => {
    bancoAgora({});
    await abrirEdicao();
    await digitarData("banner-start-date", campoDoDia(12, 15));
    await salvar();

    expect(h.updateBanner).toHaveBeenCalledTimes(1);
    const mexidos = h.updateBanner.mock.calls[0][1];
    expect(mexidos.startDate).toBe(meioDia(12, 15));
    expect(mexidos.endDate).toBe(FIM_DA_TELA);
  });

  it("não deu para reler o banco: salva como sempre salvou, só o que foi mexido", async () => {
    h.lerBannerAtual.mockRejectedValue(new Error("sem rede"));
    await abrirEdicao();
    await digitarData("banner-start-date", campoDoDia(12, 15));
    await salvar();

    expect(h.updateBanner).toHaveBeenCalledTimes(1);
    const mexidos = h.updateBanner.mock.calls[0][1];
    expect(mexidos.startDate).toBe(meioDia(12, 15));
    expect(mexidos).not.toHaveProperty("endDate");
  });

  it("mexeu em outro campo, sem tocar nas datas: não relê o banco nem manda data", async () => {
    await abrirEdicao();
    const ordem = document.body.querySelector<HTMLInputElement>(
      "#banner-order, #banner-simple-order",
    );
    expect(ordem).not.toBeNull();
    await act(async () => {
      digitar(ordem as HTMLInputElement, "4");
    });
    await salvar();

    expect(h.lerBannerAtual).not.toHaveBeenCalled();
    expect(h.updateBanner).toHaveBeenCalledTimes(1);
    const mexidos = h.updateBanner.mock.calls[0][1];
    expect(mexidos).not.toHaveProperty("startDate");
    expect(mexidos).not.toHaveProperty("endDate");
  });
});
