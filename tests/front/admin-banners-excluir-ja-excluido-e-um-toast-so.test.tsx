// @vitest-environment jsdom
//
// Excluir um banner já excluído em outra aba/aparelho:
//  - `useBanners.deleteBanner` lança `BannerIndisponivel` quando o banco
//    devolve 0 linhas, mostra `TEXTO_BANNER_EXCLUIDO_EM_OUTRO_APARELHO` e
//    relê a lista direto do banco (`fetchBanners(false, true, true)`);
//  - `AdminBannersView.confirmDeleteBanner` não empilha um segundo toast:
//    quem avisa é o hook, tanto em banner inexistente quanto em erro genérico.
import { useBanners } from "@/hooks/useBanners";
import { AdminBannersView } from "@/views/admin/AdminBannersView";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resposta = { data: unknown; error: unknown };

const h = vi.hoisted(() => ({
  linhas: [] as Array<Record<string, unknown>>,
  leituras: 0,
  proximasLeituras: [] as Array<Promise<Resposta>>,
  apagar: vi.fn<(id: string) => Promise<Resposta>>(),
  rpc: vi.fn<() => Promise<Resposta>>(),
  copy: vi.fn<() => Promise<Resposta>>(),
  remove: vi.fn<() => Promise<Resposta>>(),
  replaceAll: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock("@/lib/supabase", () => {
  const lerLinhas = () => {
    h.leituras += 1;
    return (
      h.proximasLeituras.shift() ??
      Promise.resolve({ data: h.linhas, error: null })
    );
  };
  return {
    supabase: {
      from: () => ({
        select: () => ({
          order: () => ({ order: lerLinhas }),
          eq: () => ({ order: () => ({ order: lerLinhas }) }),
        }),
        delete: () => ({
          eq: (_col: string, id: string) => ({
            select: () => h.apagar(id),
          }),
        }),
      }),
      rpc: h.rpc,
      storage: {
        from: () => ({
          copy: h.copy,
          remove: h.remove,
        }),
      },
    },
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useDataVault", () => ({ useSyncListener: () => {} }));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockResolvedValue({
      getAll: vi.fn().mockResolvedValue([]),
      replaceAll: h.replaceAll,
      setLastSync: vi.fn(),
    }),
  },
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
  useStore: () => ({ config: { primaryColor: "#FFBF00" } }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: h.toastSuccess,
    error: h.toastError,
    warning: h.toastWarning,
    info: vi.fn(),
    loading: vi.fn(() => "toast-id"),
  },
}));

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TEXTO_EXCLUIDO_EM_OUTRO_APARELHO =
  "Este banner foi excluído em outro aparelho ou você não tem mais acesso a ele.";

const linha = (id: string, title: string, order: number) => ({
  id,
  image_url: `https://proj.supabase.co/storage/v1/object/public/banners/${id}.jpg`,
  title,
  link: "",
  position: "home_top",
  active: true,
  order,
});

const esperar = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("AdminBannersView + useBanners — exclusão sem duplicar toast e banner já excluído", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    h.linhas = [linha("b1", "Campanha Um", 1), linha("b2", "Campanha Dois", 2)];
    h.leituras = 0;
    h.proximasLeituras.length = 0;
    h.apagar.mockReset();
    h.rpc.mockReset().mockResolvedValue({ data: 0, error: null });
    h.copy
      .mockReset()
      .mockResolvedValue({ data: { path: "backup/b1.jpg" }, error: null });
    h.remove.mockReset().mockResolvedValue({ data: [], error: null });
    h.replaceAll.mockReset().mockResolvedValue(undefined);
    h.toastError.mockReset();
    h.toastSuccess.mockReset();
    h.toastWarning.mockReset();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    vi.stubGlobal("ResizeObserver", ObservadorStub);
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarTela() {
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetBackOverride={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperar();
    });
    h.leituras = 0;
    h.replaceAll.mockClear();
    h.toastError.mockClear();
    h.toastSuccess.mockClear();
    h.toastWarning.mockClear();
  }

  async function confirmarExclusaoDe(titulo: string) {
    const lixeira = hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-label="Excluir banner ${titulo}"]`,
    );
    expect(lixeira).not.toBeNull();
    await act(async () => {
      lixeira!.click();
      await esperar();
    });
    const confirmar = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Excluir Banner",
    );
    expect(confirmar).toBeDefined();
    await act(async () => {
      confirmar!.click();
      await esperar();
    });
  }

  it("excluir banner inexistente avisa UMA vez e relê a lista do banco", async () => {
    await montarTela();
    // Outra aba já excluiu "Campanha Um": o banco não o tem mais.
    h.linhas = [linha("b2", "Campanha Dois", 1)];
    h.apagar.mockResolvedValueOnce({ data: [], error: null });

    await confirmarExclusaoDe("Campanha Um");

    expect(h.apagar).toHaveBeenCalledExactlyOnceWith("b1");
    expect(h.toastError).toHaveBeenCalledExactlyOnceWith(
      TEXTO_EXCLUIDO_EM_OUTRO_APARELHO,
    );
    expect(h.toastSuccess).not.toHaveBeenCalled();
    expect(h.leituras).toBe(1);
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Excluir banner Campanha Um"]',
      ),
    ).toBeNull();
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Excluir banner Campanha Dois"]',
      ),
    ).not.toBeNull();
    expect(h.replaceAll).toHaveBeenLastCalledWith("banners", [
      expect.objectContaining({ id: "b2" }),
    ]);
    expect(h.copy).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("erro genérico de rede ao excluir mostra UMA mensagem só", async () => {
    await montarTela();
    h.apagar.mockResolvedValueOnce({
      data: null,
      error: { message: "falha de rede" },
    });

    await confirmarExclusaoDe("Campanha Um");

    expect(h.apagar).toHaveBeenCalledExactlyOnceWith("b1");
    expect(h.toastError).toHaveBeenCalledExactlyOnceWith(
      "Erro ao excluir banner.",
    );
    expect(h.toastSuccess).not.toHaveBeenCalled();
    expect(h.leituras).toBe(0);
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Excluir banner Campanha Um"]',
      ),
    ).not.toBeNull();
  });

  it("controle: excluir banner existente confirma sucesso sem toast de erro", async () => {
    await montarTela();
    h.apagar.mockResolvedValueOnce({ data: [{ id: "b1" }], error: null });

    await confirmarExclusaoDe("Campanha Um");

    expect(h.toastSuccess).toHaveBeenCalledExactlyOnceWith(
      "Banner excluído com sucesso!",
    );
    expect(h.toastError).not.toHaveBeenCalled();
    expect(
      hospedeiro.querySelector(
        'button[aria-label="Excluir banner Campanha Um"]',
      ),
    ).toBeNull();
  });

  it("banner inexistente relê direto do banco sem carona em leitura antiga", async () => {
    let hook!: ReturnType<typeof useBanners>;
    function Sonda() {
      const atual = useBanners(true);
      useEffect(() => {
        hook = atual;
      });
      return null;
    }
    await act(async () => raiz.render(<Sonda />));
    await act(async () => {
      await esperar();
    });
    h.leituras = 0;

    let resolverAntiga!: (r: Resposta) => void;
    const leituraAntiga = new Promise<Resposta>((resolve) => {
      resolverAntiga = resolve;
    });
    h.proximasLeituras.push(leituraAntiga);

    let promessaAntiga!: Promise<void>;
    await act(async () => {
      promessaAntiga = hook.refreshBanners(false, true);
    });
    expect(h.leituras).toBe(1);

    h.linhas = [linha("b2", "Campanha Dois", 1)];
    h.apagar.mockResolvedValueOnce({ data: [], error: null });

    await act(async () => {
      await expect(hook.deleteBanner("b1")).rejects.toMatchObject({
        name: "BannerIndisponivel",
        message: "Nenhum banner foi apagado.",
      });
    });

    // A releitura saiu como consulta nova (`doBanco = true`) sem esperar a antiga.
    expect(h.leituras).toBe(2);
    expect(h.toastError).toHaveBeenCalledExactlyOnceWith(
      TEXTO_EXCLUIDO_EM_OUTRO_APARELHO,
    );
    expect(hook.banners.map((b) => b.id)).toEqual(["b2"]);

    await act(async () => {
      resolverAntiga({ data: null, error: { message: "cancelada" } });
      await promessaAntiga;
    });
  });
});
