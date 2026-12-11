// @vitest-environment jsdom
//
// Defeito 4 (alcance curto no Frete vs Início): com CEP de rua e `localCepRange`
// vazio, o Início cobrava "Confirmar até onde você entrega" enquanto o Frete
// anunciava "Pronta para vender" (laço sem saída). Agora as duas telas
// concordam: o Frete acusa a pendência com botão abrindo "Na sua região", onde
// quem quer entregar só naqueles CEPs pode escolher "Perto da loja" e salvar,
// resolvendo a pendência tanto no Frete quanto no Início.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { estadoDaEntrega } from "@/lib/loja-pronta";
import { situacaoDaEntrega } from "@/lib/status-da-entrega";
import type { StoreConfig } from "@/types";

const { estado, updateConfig, rpc, invoke, toastSuccess, toastError } =
  vi.hoisted(() => ({
    estado: {
      config: {} as StoreConfig,
    },
    updateConfig:
      vi.fn<
        (updates: Partial<StoreConfig>, opcoes?: unknown) => Promise<boolean>
      >(),
    rpc: vi.fn(),
    invoke: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estado.config,
    isLoaded: true,
    updateConfig,
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/pagamento-pelo-app-no-painel", () => ({
  usePagamentoPeloApp: () => true,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    functions: { invoke: (...args: unknown[]) => invoke(...args) },
    from: (tabela: string) => ({
      select: () => {
        if (tabela === "config_mototaxi") {
          return {
            eq: () => ({
              maybeSingle: async () => ({
                data: { whatsapp: null, nome: null },
                error: null,
              }),
            }),
          };
        }
        const consulta = (): Record<string, unknown> =>
          Object.assign(Promise.resolve({ data: [], error: null }), {
            eq: () => consulta(),
            not: () => consulta(),
            neq: () => consulta(),
            order: () => consulta(),
            limit: async () => ({ data: [], error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
          }) as unknown as Record<string, unknown>;
        return consulta();
      },
    }),
  },
}));
vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function configBase(parcial: Partial<StoreConfig> = {}): StoreConfig {
  return {
    originCep: "30130-010",
    storeCity: "Belo Horizonte",
    storeState: "MG",
    storeAddress:
      "Av. Afonso Pena, 100 — Centro, Belo Horizonte/MG — CEP 30130-010",
    freeShippingMin: 0,
    shippingCoverage: "local",
    localDeliveryFee: 10,
    localDeliveryDays: 1,
    localDeliveryEnabled: true,
    localCepRange: "",
    enabledShippingMethods: ["pac", "sedex"],
    nationalShippingStrategy: "desligado",
    nationalShippingMin: 0,
    nationalDiscountType: null,
    nationalDiscountValue: 0,
    nationalBenefitScope: "mais_barata",
    entregaConfirmada: true,
    ...parcial,
  } as StoreConfig;
}

describe("Frete × Início — alcance curto concorda nas duas telas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    estado.config = configBase();
    updateConfig.mockImplementation(async (patch) => {
      estado.config = { ...estado.config, ...patch };
      return true;
    });
    invoke.mockResolvedValue({
      data: {
        success: true,
        modo: "multi",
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
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AdminShippingView } = await import(
      "@/views/admin/AdminShippingView"
    );
    await act(async () => {
      raiz.render(<AdminShippingView active={true} />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  function botaoComTexto(texto: string): HTMLButtonElement | undefined {
    return Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.trim() === texto);
  }

  it("CEP de rua com alcance vazio: Frete acusa pendência, abre Na sua região e confirmar Perto da loja resolve no Frete e no Início", async () => {
    // Antes: tanto o Início quanto o Frete precisam acusar a pendência.
    expect(estadoDaEntrega(estado.config, false)).toBe("pendente");
    expect(situacaoDaEntrega(estado.config, [], false)).toMatchObject({
      faltaAlcance: false,
      alcanceCurto: true,
      pendencias: 1,
    });

    await montar();

    const cabecalho = hospedeiro.querySelector("header")?.textContent ?? "";
    expect(cabecalho).not.toContain("Pronta para vender");
    expect(cabecalho).toContain("Falta 1 coisa para vender");

    const antesDeVender = hospedeiro.querySelector(
      'section[aria-label="Antes de vender"]',
    );
    expect(antesDeVender?.textContent).toContain(
      "Confirme até onde você entrega",
    );
    expect(antesDeVender?.textContent).toContain("30130");

    // O painel "Na sua região" nasce fechado e o botão do aviso o abre.
    const gatilhoLocal = hospedeiro.querySelector<HTMLButtonElement>(
      "#painel-frete-local > button[aria-expanded]",
    )!;
    expect(gatilhoLocal.getAttribute("aria-expanded")).toBe("false");

    const botaoVerRegiao = Array.from(
      antesDeVender!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((b) => b.textContent?.trim() === "Ver Na sua região");
    expect(botaoVerRegiao).toBeDefined();
    await act(async () => {
      botaoVerRegiao!.click();
    });
    expect(gatilhoLocal.getAttribute("aria-expanded")).toBe("true");

    // Quem quer entregar só perto da loja escolhe "Perto da loja" e salva.
    const opcaoPerto = Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        '#painel-frete-local [role="radio"]',
      ),
    ).find((b) => b.textContent?.includes("Perto da loja"));
    expect(opcaoPerto).toBeDefined();
    await act(async () => {
      opcaoPerto!.click();
    });

    const botaoSalvar = botaoComTexto("Salvar")!;
    expect(botaoSalvar).toBeDefined();
    expect(botaoSalvar.disabled).toBe(false);
    await act(async () => {
      botaoSalvar.click();
      await esperarMicrotarefas();
    });

    expect(updateConfig).toHaveBeenCalledExactlyOnceWith(
      { localCepRange: "30130" },
      { silentSuccess: true },
    );

    // Depois de salvar "Perto da loja", as duas telas ficam prontas.
    expect(estadoDaEntrega(estado.config, false)).toBe("feito");
    expect(situacaoDaEntrega(estado.config, [], false)).toMatchObject({
      alcanceCurto: false,
      pendencias: 0,
    });

    await montar();
    expect(hospedeiro.querySelector("header")?.textContent).toContain(
      "Pronta para vender",
    );
  });

  it("CEP geral (termina em 000) com alcance vazio: pronto no Frete e no Início", async () => {
    estado.config = configBase({
      originCep: "38500-000",
      storeCity: "Monte Carmelo",
      storeAddress:
        "Rua das Flores, 10 — Centro, Monte Carmelo/MG — CEP 38500-000",
      localCepRange: "",
    });
    expect(estadoDaEntrega(estado.config, false)).toBe("feito");
    expect(situacaoDaEntrega(estado.config, [], false)).toMatchObject({
      alcanceCurto: false,
      pendencias: 0,
    });

    await montar();
    expect(hospedeiro.querySelector("header")?.textContent).toContain(
      "Pronta para vender",
    );
  });
});
