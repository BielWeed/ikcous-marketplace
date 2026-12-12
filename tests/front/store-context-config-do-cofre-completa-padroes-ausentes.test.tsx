// @vitest-environment jsdom
// Garante que a config lida do cofre passa por mapConfig como a da rede.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultStoreConfig } from "@/config/cor-da-loja";
import { StoreProvider, useStore } from "@/contexts/StoreContext";
import type { StoreConfig } from "@/types";

type RespostaBanco = { data: unknown; error: unknown };

const estado = vi.hoisted(() => ({
  cofreConfig: null as Record<string, unknown> | null,
  respostaRede: (): Promise<RespostaBanco> => new Promise(() => {}),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: false, loading: false, user: null }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: vi.fn().mockImplementation(async () => ({
      getById: vi.fn((store: string) =>
        Promise.resolve(store === "store_config" ? estado.cofreConfig : null),
      ),
      getAll: vi.fn().mockResolvedValue([]),
      put: vi.fn().mockResolvedValue(undefined),
      replaceAll: vi.fn().mockResolvedValue(undefined),
      setLastSync: vi.fn().mockResolvedValue(undefined),
      clear: vi.fn().mockResolvedValue(undefined),
    })),
  },
}));

vi.mock("@/lib/realtimeSyncEngine", () => ({
  RealtimeSyncEngine: {
    start: vi.fn(() => () => {}),
    onSync: vi.fn(() => () => {}),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));

function consultaEncadeada(
  promessa: Promise<RespostaBanco>,
): Record<string, unknown> {
  const alvo: unknown = () => consultaEncadeada(promessa);
  return new Proxy(alvo as Record<string, unknown>, {
    get(_t, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
          promessa.then(resolve, reject);
      }
      return () => consultaEncadeada(promessa);
    },
    apply() {
      return consultaEncadeada(promessa);
    },
  });
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "v_store_config" || tabela === "store_config") {
        return consultaEncadeada(estado.respostaRede());
      }
      return consultaEncadeada(Promise.resolve({ data: [], error: null }));
    },
    rpc: () => consultaEncadeada(Promise.resolve({ data: null, error: null })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Node 25 expõe localStorage incompleto antes do jsdom.
function criarStorageFake(): Storage {
  const armazem = new Map<string, string>();
  return {
    get length() {
      return armazem.size;
    },
    clear: () => armazem.clear(),
    getItem: (chave: string) => armazem.get(chave) ?? null,
    key: (indice: number) => Array.from(armazem.keys()).at(indice) ?? null,
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
  };
}

type Retrato = {
  config: StoreConfig;
  isLoaded: boolean;
};

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 25; i++) await Promise.resolve();
  });
}

describe("StoreContext — config do cofre completa padrões ausentes", () => {
  let raiz: Root | null = null;
  let hospedeiro: HTMLDivElement;
  let retrato: { atual: Retrato | null };

  function Espiao() {
    const { config, isLoaded } = useStore();
    useEffect(() => {
      retrato.atual = { config, isLoaded };
    });
    return null;
  }

  function lerRetrato(): Retrato {
    if (!retrato.atual) {
      throw new Error("StoreProvider não entregou a configuração");
    }
    return retrato.atual;
  }

  async function montarECapturar(): Promise<Retrato> {
    if (raiz) {
      const anterior = raiz;
      act(() => {
        anterior.unmount();
      });
    }
    retrato.atual = null;
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz?.render(
        <StoreProvider>
          <Espiao />
        </StoreProvider>,
      );
    });
    await drenar();
    return lerRetrato();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", criarStorageFake());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    estado.cofreConfig = null;
    estado.respostaRede = () => new Promise(() => {});
    retrato = { atual: null };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = null;
  });

  afterEach(() => {
    if (raiz) {
      const atual = raiz;
      act(() => {
        atual.unmount();
      });
      raiz = null;
    }
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("cofre no formato do motor sem rede aplica os mesmos padrões da rede", async () => {
    // Referência do ramo da rede com linha vazia.
    estado.cofreConfig = null;
    estado.respostaRede = () =>
      Promise.resolve({ data: { id: 1 }, error: null });
    const daRede = await montarECapturar();

    // Cofre gravado pelo motor de tempo real e rede pendurada.
    estado.cofreConfig = {
      id: "singleton",
      storeName: "Loja Sem Sinal",
      freeShippingMin: undefined,
      freeShippingCardStyle: undefined,
      shippingFee: undefined,
      localDeliveryFee: undefined,
      localDeliveryEnabled: undefined,
      localDeliveryDays: undefined,
      homeSections: null,
      shareText: null,
    };
    estado.respostaRede = () => new Promise(() => {});
    const doCofre = await montarECapturar();

    expect(doCofre.isLoaded).toBe(true);
    expect(doCofre.config.storeName).toBe("Loja Sem Sinal");
    expect(doCofre.config.freeShippingCardStyle).toBe("completo");
    expect(doCofre.config.freeShippingCardStyle).toBe(
      daRede.config.freeShippingCardStyle,
    );
    expect(doCofre.config.homeSections).toHaveLength(3);
    expect(doCofre.config.homeSections).toEqual(
      defaultStoreConfig.homeSections,
    );
    expect(doCofre.config.homeSections).toEqual(daRede.config.homeSections);
    expect(doCofre.config.freeShippingMin).toBe(daRede.config.freeShippingMin);
    expect(doCofre.config.nationalShippingStrategy).toBe(
      daRede.config.nationalShippingStrategy,
    );
    expect(doCofre.config.nationalShippingMin).toBe(
      daRede.config.nationalShippingMin,
    );
    expect(doCofre.config.nationalBenefitScope).toBe(
      daRede.config.nationalBenefitScope,
    );
    expect(doCofre.config.shareText).toBe("Olha que achei na Loja Sem Sinal!");
  });

  it("cofre antigo sem frete nacional e rede indisponível espelha freeShippingMin", async () => {
    estado.cofreConfig = null;
    estado.respostaRede = () =>
      Promise.resolve({
        data: {
          id: 1,
          store_name: "Loja Antiga",
          free_shipping_min: 150,
          home_sections: null,
        },
        error: null,
      });
    const daRede = await montarECapturar();

    // Cópia gravada antes de 23/09 sem as 5 chaves de frete nacional.
    estado.cofreConfig = {
      id: "singleton",
      storeName: "Loja Antiga",
      freeShippingMin: 150,
      freeShippingCardStyle: undefined,
      homeSections: null,
      shareText: "Olha que achei na Loja Antiga!",
    };
    estado.respostaRede = () =>
      Promise.resolve({ data: null, error: { message: "Failed to fetch" } });
    const doCofre = await montarECapturar();

    expect(doCofre.config.freeShippingCardStyle).toBe("completo");
    expect(doCofre.config.homeSections).toEqual(
      defaultStoreConfig.homeSections,
    );
    expect(doCofre.config.nationalShippingStrategy).toBe("acima_de_valor");
    expect(doCofre.config.nationalShippingStrategy).toBe(
      daRede.config.nationalShippingStrategy,
    );
    expect(doCofre.config.nationalShippingMin).toBe(150);
    expect(doCofre.config.nationalShippingMin).toBe(
      daRede.config.nationalShippingMin,
    );
    expect(doCofre.config.nationalBenefitScope).toBe("todas");
    expect(doCofre.config.nationalBenefitScope).toBe(
      daRede.config.nationalBenefitScope,
    );
    // Já passou por componhaShareText antes e não pode compor duas vezes.
    expect(doCofre.config.shareText).toBe("Olha que achei na Loja Antiga!");
  });

  it("preserva campos camelCase do cofre e não restaura pagamento público", async () => {
    estado.cofreConfig = {
      id: "singleton",
      storeName: "Loja Camel",
      freeShippingCardStyle: "compacto",
      shareText: "Olha que achei na Loja Camel!",
      entregaConfirmada: false,
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
      pagamentoOnline: true,
      pagamento_online: true,
      mpPublicKey: "chave-antiga",
      mp_public_key: "chave-antiga",
    };
    estado.respostaRede = () => new Promise(() => {});
    const doCofre = await montarECapturar();

    expect(doCofre.config.freeShippingCardStyle).toBe("compacto");
    expect(doCofre.config.shareText).toBe("Olha que achei na Loja Camel!");
    expect(doCofre.config.entregaConfirmada).toBe(false);
    expect(doCofre.config.entregaLocalLiberada).toBe(false);
    expect(doCofre.config.pagamentoNaEntregaLiberado).toBe(true);
    expect("pagamentoOnline" in doCofre.config).toBe(false);
    expect("mpPublicKey" in doCofre.config).toBe(false);
  });
});
