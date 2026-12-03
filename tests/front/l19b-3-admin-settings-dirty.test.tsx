// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-a" },
    session: { user: { id: "admin-a" }, access_token: "synthetic-session" },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
}));

const { mockConfig, invoke } = vi.hoisted(() => ({
  mockConfig: {
    storeName: "Loja Teste",
    storeCity: "Uberlândia",
    storeState: "MG",
  },
  invoke: vi.fn(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: mockConfig,
    isLoaded: true,
    updateConfig: vi.fn(async () => true),
    refresh: vi.fn(async () => {}),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/hooks/useDonoDaLoja", () => ({
  useDonoDaLoja: () => ({
    souODono: true,
    carregando: false,
    donoId: "dono-teste",
    leituraFalhou: false,
  }),
}));

vi.mock("@/lib/revisao-do-frete", () => ({
  descartarCacheDeFreteDoNavegador: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const lista = { data: [], error: null };
      const cadeia = {
        select: () => cadeia,
        eq: () => cadeia,
        neq: () => cadeia,
        order: () => cadeia,
        limit: () => Promise.resolve(lista),
        in: () => Promise.resolve(lista),
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return cadeia;
    },
    functions: {
      invoke: (...args: unknown[]) => invoke(...(args as [unknown, unknown])),
    },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/components/admin/settings/PoliticaDeDevolucaoSection", () => ({
  PoliticaDeDevolucaoSection: ({
    onDirtyMudou,
  }: {
    onDirtyMudou: (dirty: boolean) => void;
  }) => (
    <button
      type="button"
      data-testid="sujar-politica-devolucao"
      onClick={() => onDirtyMudou(true)}
    >
      Sujar política
    </button>
  ),
}));

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("AdminSettingsView — limpeza de onSetDirty em DeferredTabContent e unmount", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    invoke.mockResolvedValue({
      data: {
        success: true,
        modo: "legado",
        ligados: [],
        provedores: {
          melhor_envio: { tem_chave: false, sandbox: false, servicos: null },
          superfrete: { tem_chave: false, sandbox: false, servicos: null },
          frenet: { tem_chave: false, sandbox: false, servicos: null },
        },
      },
      error: null,
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function renderizar(
    active: boolean,
    onSetDirty: (dirty: boolean) => void,
  ) {
    const { AdminSettingsView } = await import(
      "@/views/admin/AdminSettingsView"
    );
    await act(async () => {
      raiz.render(
        <AdminSettingsView
          onNavigate={vi.fn()}
          active={active}
          onSetDirty={onSetDirty}
        />,
      );
    });
  }

  async function sujarPoliticaDeDevolucao() {
    const grupoDevolucao = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-controls="conteudo-devolucao"]',
    )!;
    expect(grupoDevolucao).toBeTruthy();
    await act(async () => {
      grupoDevolucao.click();
    });
    const botaoSujar = hospedeiro.querySelector<HTMLButtonElement>(
      '[data-testid="sujar-politica-devolucao"]',
    )!;
    expect(botaoSujar).toBeTruthy();
    await act(async () => {
      botaoSujar.click();
    });
  }

  it("trocar identidade de onSetDirty com pendência não dispara onSetDirty(false)", async () => {
    const dirty1 = vi.fn();
    const dirty2 = vi.fn();
    await renderizar(true, dirty1);
    await sujarPoliticaDeDevolucao();
    expect(dirty1).toHaveBeenLastCalledWith(true);

    dirty1.mockClear();
    await renderizar(true, dirty2);

    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).not.toHaveBeenCalled();
  });

  it("quando active muda para false em DeferredTabContent, limpa com onSetDirty(false) e ao voltar para true reapresenta true", async () => {
    const dirty = vi.fn();
    await renderizar(true, dirty);
    await sujarPoliticaDeDevolucao();
    expect(dirty).toHaveBeenLastCalledWith(true);

    dirty.mockClear();
    await renderizar(false, dirty);
    expect(dirty).toHaveBeenCalledWith(false);
    expect(dirty).toHaveBeenLastCalledWith(false);

    dirty.mockClear();
    await renderizar(true, dirty);
    expect(dirty).toHaveBeenLastCalledWith(true);
  });

  it("ao desmontar após troca de identidade de onSetDirty, chama a última callback com false", async () => {
    const dirty1 = vi.fn();
    const dirty2 = vi.fn();
    await renderizar(true, dirty1);
    await sujarPoliticaDeDevolucao();
    expect(dirty1).toHaveBeenLastCalledWith(true);

    dirty1.mockClear();
    await renderizar(true, dirty2);
    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).not.toHaveBeenCalled();

    act(() => raiz.unmount());

    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).toHaveBeenCalledTimes(1);
    expect(dirty2).toHaveBeenCalledWith(false);
  });
});
