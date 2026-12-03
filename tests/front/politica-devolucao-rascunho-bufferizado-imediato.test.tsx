// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  rpc,
  maybeSingle,
  toast,
  mockConfig,
  invokeFrete,
  onDirtyMudou,
  onSetDirty,
} = vi.hoisted(() => ({
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
  mockConfig: {
    storeName: "Loja Teste",
    logoUrl: "https://exemplo.test/logo.png",
    whatsappNumber: "5534999990000",
    storeAddress: "Rua das Flores, 100 — Centro",
    storeCity: "Monte Carmelo",
    storeState: "MG",
    originCep: "38500-000",
    shippingCoverage: "national",
    formasPagamentoEntrega: ["dinheiro"],
  } as Record<string, unknown>,
  invokeFrete: vi.fn(),
  onDirtyMudou: vi.fn(),
  onSetDirty: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke: (...args: unknown[]) => invokeFrete(...args) },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle }),
        neq: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
        order: () => ({
          limit: () => Promise.resolve({ data: [], error: null }),
        }),
        in: () => Promise.resolve({ data: [], error: null }),
        limit: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
  },
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [
      { id: "c-1", name: "Moda íntima" },
      { id: "c-2", name: "Calçados" },
    ],
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: mockConfig,
    isLoaded: true,
    updateConfig: vi.fn(async () => true),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-a" },
    session: { user: { id: "admin-a" } },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));
vi.mock("@/lib/flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/flags")>()),
  pagamentoOnlineLigado: () => true,
}));
vi.mock("@/config/configuracaoDaLoja", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/configuracaoDaLoja")>()),
  chavePublicaMercadoPago: () => "APP_USR-prova",
  pagamentoOnlineLigado: () => true,
}));
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
}));
vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const LINHA = {
  id: 1,
  prazo_arrependimento_dias: 7,
  prazo_troca_dias: 30,
  prazo_vicio_dias: 90,
  aceita_troca: true,
  aceita_vale: true,
  exige_fotos_vicio: true,
  metodos_locais: ["entrega_na_loja", "coleta"],
  metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
  reembolso_momento: "ao_receber",
  frete_troca_pago_por: "cliente",
  categorias_sem_troca: [],
  texto_politica: null,
  endereco_devolucao: null,
  updated_at: "2026-09-26T10:00:00Z",
  updated_by: null,
};

function digitarSemFlush(raizEl: ParentNode, id: string, valor: string) {
  const campo = raizEl.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `#${id}`,
  );
  expect(campo, `campo #${id} ausente`).toBeTruthy();
  const proto =
    campo instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  campo!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(campo, valor);
  campo!.dispatchEvent(new Event("input", { bubbles: true }));
  return campo!;
}

function botaoPorTexto(raizEl: ParentNode, texto: string) {
  return [...raizEl.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("PoliticaDeDevolucaoSection — RascunhosBufferizados imediato (<200ms) e zero flicker", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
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
    maybeSingle.mockResolvedValue({ data: LINHA, error: null });
    rpc.mockImplementation(
      (_nome: string, args: { p: Record<string, unknown> }) =>
        Promise.resolve({ data: { ...LINHA, ...args.p }, error: null }),
    );
    invokeFrete.mockResolvedValue({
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
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function montarSecao() {
    const { PoliticaDeDevolucaoSection } = await import(
      "@/components/admin/settings/PoliticaDeDevolucaoSection"
    );
    await act(async () => {
      raiz.render(<PoliticaDeDevolucaoSection onDirtyMudou={onDirtyMudou} />);
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  async function montarAjustes() {
    const { AdminSettingsView } = await import(
      "@/views/admin/AdminSettingsView"
    );
    await act(async () => {
      raiz.render(
        <AdminSettingsView
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
          grupoInicial="devolucao"
        />,
      );
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  }

  it.each([
    "politica-arrependimento",
    "politica-troca",
    "politica-vicio",
    "politica-endereco",
    "politica-texto",
  ])(
    "campo #%s liga onDirtyMudou(true) em <200ms mantendo o botão Salvar política puro",
    async (campoId) => {
      await montarSecao();
      if (campoId === "politica-endereco") {
        const caixa = [
          ...hospedeiro.querySelectorAll("input[type='checkbox']"),
        ].find((el) =>
          el.closest("label")?.textContent?.includes("Mesmo endereço da loja"),
        ) as HTMLInputElement | undefined;
        expect(caixa).toBeTruthy();
        await act(async () => {
          caixa!.click();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });
        // Volta a simular loja já com endereço salvo diferente para testar rascunho puro no campo:
        maybeSingle.mockResolvedValueOnce({
          data: { ...LINHA, endereco_devolucao: "Rua Antiga, 10" },
          error: null,
        });
        act(() => raiz.unmount());
        raiz = createRoot(hospedeiro);
        await montarSecao();
      }

      onDirtyMudou.mockClear();
      const valor =
        campoId === "politica-arrependimento"
          ? "14"
          : campoId === "politica-troca"
            ? "45"
            : campoId === "politica-vicio"
              ? "120"
              : campoId === "politica-endereco"
                ? "Rua Nova, 200"
                : "Troca grátis com etiqueta.";

      await act(async () => {
        digitarSemFlush(hospedeiro, campoId, valor);
      });

      expect(onDirtyMudou).toHaveBeenLastCalledWith(true);
      // `sujo` segue puro: o botão só habilita quando o valor entra no `form` (após flush).
      const botaoSalvar = botaoPorTexto(hospedeiro, "Política salva");
      expect(botaoSalvar).toBeTruthy();
      expect(botaoSalvar!.disabled).toBe(true);
    },
  );

  it("zero flicker onDirtyMudou(false) no flush de 200ms e no blur", async () => {
    await montarSecao();
    onDirtyMudou.mockClear();

    await act(async () => {
      digitarSemFlush(hospedeiro, "politica-troca", "45");
    });
    expect(onDirtyMudou).toHaveBeenLastCalledWith(true);

    const inicioFlush = onDirtyMudou.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(
      onDirtyMudou.mock.calls.slice(inicioFlush).map(([sujo]) => sujo),
    ).not.toContain(false);
    expect(botaoPorTexto(hospedeiro, "Salvar política")?.disabled).toBe(false);

    // Blur em outro campo antes de 200ms: zero falso false.
    await act(async () => {
      const campoTexto = digitarSemFlush(
        hospedeiro,
        "politica-texto",
        "Texto atualizado",
      );
      const inicioBlur = onDirtyMudou.mock.calls.length;
      campoTexto.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      expect(
        onDirtyMudou.mock.calls.slice(inicioBlur).map(([sujo]) => sujo),
      ).not.toContain(false);
    });
    expect(onDirtyMudou).toHaveBeenLastCalledWith(true);
  });

  it("AdminSettingsView: digitar <200ms bloqueia colapso de SecaoColapsavel/GrupoDeAjustes via comPendencia sem flicker no flush", async () => {
    await montarAjustes();
    const cabecalhoGrupo = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Regras de troca e devolução"]',
    );
    expect(cabecalhoGrupo).toBeTruthy();
    await act(async () => {
      cabecalhoGrupo!.click();
    });
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    const cabecalhoSecao = botaoPorTexto(hospedeiro, "Trocas e devoluções");
    expect(cabecalhoSecao).toBeTruthy();
    expect(cabecalhoGrupo!.getAttribute("aria-expanded")).toBe("true");
    expect(cabecalhoSecao!.getAttribute("aria-expanded")).toBe("true");
    onSetDirty.mockClear();

    await act(async () => {
      digitarSemFlush(hospedeiro, "politica-troca", "45");
    });

    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    expect(cabecalhoGrupo!.textContent).toContain("Salve antes de fechar");
    expect(cabecalhoSecao!.textContent).toContain("Salve antes de fechar");

    // Tentar fechar o grupo e a seção em <200ms fica bloqueado por comPendencia!
    await act(async () => {
      cabecalhoGrupo!.click();
      cabecalhoSecao!.click();
    });
    expect(cabecalhoGrupo!.getAttribute("aria-expanded")).toBe("true");
    expect(cabecalhoSecao!.getAttribute("aria-expanded")).toBe("true");
    expect(hospedeiro.querySelector("#politica-troca")).toBeTruthy();

    // Flush de 200ms não pisca onSetDirty(false) nem solta a trava.
    const inicioFlush = onSetDirty.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(
      onSetDirty.mock.calls.slice(inicioFlush).map(([dirty]) => dirty),
    ).not.toContain(false);
    expect(cabecalhoSecao!.textContent).toContain("Salve antes de fechar");

    // Salvar limpa pendência e libera.
    const salvarBtn = botaoPorTexto(hospedeiro, "Salvar política");
    expect(salvarBtn).toBeTruthy();
    await act(async () => {
      salvarBtn!.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(rpc).toHaveBeenCalledWith("salvar_politica_de_devolucao", {
      p: { prazo_troca_dias: 45 },
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });
});
