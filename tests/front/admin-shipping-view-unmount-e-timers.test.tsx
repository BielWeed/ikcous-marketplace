// @vitest-environment jsdom
//
// Blindagem da tela de Frete (AdminShippingView) contra unmount durante
// handleSave e contra timers de scroll orfaos em abrirTransportadoras /
// abrirEIrParaEstrategiaNacional.
import { AdminShippingView } from "@/views/admin/AdminShippingView";
import { StrictMode, act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  updateConfig: vi.fn<(updates: Record<string, unknown>) => Promise<boolean>>(),
  rpc: vi.fn(),
  lerMototaxi:
    vi.fn<
      () => Promise<{
        data: { whatsapp: string | null; nome: string | null } | null;
        error: unknown;
      }>
    >(),
  salvarTransportadoras: vi.fn<() => Promise<boolean>>(),
  transportadorasMudou: false,
  haptic: {
    light: vi.fn(),
    medium: vi.fn(),
    heavy: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
  config: {
    freeShippingMin: 0,
    shippingCoverage: "national" as "local" | "national",
    localDeliveryFee: 10,
    localCepRange: "",
    localDeliveryEnabled: true,
    localDeliveryDays: 1,
    originCep: "01000-000",
    storeAddress: "Rua Ficticia, 1",
    storeName: "Loja",
    enabledShippingMethods: ["sedex", "pac"],
    whatsappNumber: "551132345678",
    nationalShippingStrategy: "desligado",
    nationalShippingMin: 0,
    nationalDiscountType: null,
    nationalDiscountValue: 0,
    nationalBenefitScope: "mais_barata",
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: s.config,
    isLoaded: true,
    updateConfig: s.updateConfig,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/utils/haptic", () => ({ haptic: s.haptic }));

vi.mock("@/components/admin/settings/TransportadorasCard", () => ({
  buscarConfiguracaoDeFrete: async () => ({
    ok: true,
    config: { ligados: [], provedores: new Map() },
  }),
  NOME_DO_PROVEDOR: new Map(),
  PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR: new Set(),
  emailDeContatoValido: () => true,
  TransportadorasSection: ({
    onLigadosMudou,
    onSalvarMudou,
  }: {
    onLigadosMudou?: (
      ligados: readonly string[],
      provedores: ReadonlyMap<string, unknown>,
    ) => void;
    onSalvarMudou?: (acao: {
      mudou: boolean;
      salvar: () => Promise<boolean>;
    }) => void;
  }) => {
    useEffect(() => {
      onLigadosMudou?.([], new Map());
    }, [onLigadosMudou]);
    useEffect(() => {
      if (s.transportadorasMudou) {
        onSalvarMudou?.({ mudou: true, salvar: s.salvarTransportadoras });
      }
    }, [onSalvarMudou]);
    return null;
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: s.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => s.lerMototaxi(),
        }),
        order: () => ({
          limit: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarAdiada<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

describe("AdminShippingView — unmount durante handleSave e timers de scroll", () => {
  let root: Root;
  let host: HTMLDivElement;
  let scrollIntoViewSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    s.transportadorasMudou = false;
    s.updateConfig.mockResolvedValue(true);
    s.salvarTransportadoras.mockResolvedValue(true);
    s.lerMototaxi.mockResolvedValue({
      data: { whatsapp: null, nome: null },
      error: null,
    });
    s.rpc.mockImplementation(async (_nome, args) => ({
      data: { whatsapp: args.p_whatsapp, nome: args.p_nome },
      error: null,
    }));
    scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView =
      scrollIntoViewSpy as unknown as typeof Element.prototype.scrollIntoView;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function abrir() {
    await act(async () => {
      root.render(<AdminShippingView active painelInicial="local" />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  async function digitar(id: string, value: string) {
    const campo = host.querySelector<HTMLInputElement>(id);
    expect(campo).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(campo, value);
      campo!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const botao = (re: RegExp) =>
    [...host.querySelectorAll("button")].find((b) =>
      re.test(b.textContent?.trim() ?? ""),
    );

  it("unmount durante updateConfig pendente deixa o servidor concluir sem disparar toast nem haptic depois", async () => {
    await abrir();
    await digitar("#local-delivery-fee", "18");

    const pendente = criarAdiada<boolean>();
    s.updateConfig.mockImplementationOnce(() => pendente.promessa);

    await act(async () => {
      botao(/^Salvar$/)?.click();
    });
    expect(s.updateConfig).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    act(() => {
      root.unmount();
    });

    await act(async () => {
      pendente.resolver(true);
      await Promise.resolve();
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(s.haptic.success).not.toHaveBeenCalled();
    expect(s.haptic.error).not.toHaveBeenCalled();
  });

  it("unmount durante updateConfig que falha (retorno false ou rejeicao) nao dispara toast nem haptic depois", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await abrir();
    await digitar("#local-delivery-fee", "22");

    const pendente = criarAdiada<boolean>();
    s.updateConfig.mockImplementationOnce(() => pendente.promessa);

    await act(async () => {
      botao(/^Salvar$/)?.click();
    });

    vi.clearAllMocks();
    act(() => {
      root.unmount();
    });

    await act(async () => {
      pendente.rejeitar(new Error("rede caiu"));
      await Promise.resolve();
    });

    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(s.haptic.error).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("unmount durante lerContatoMototaxi pendente nao dispara toast nem haptic depois", async () => {
    await abrir();
    await digitar("#mototaxi-whatsapp", "11987654321");
    vi.clearAllMocks();

    const leituraPendente = criarAdiada<{
      data: { whatsapp: string | null; nome: string | null } | null;
      error: unknown;
    }>();
    s.lerMototaxi.mockImplementationOnce(() => leituraPendente.promessa);

    await act(async () => {
      botao(/^Salvar$/)?.click();
    });
    expect(s.lerMototaxi).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    act(() => {
      root.unmount();
    });

    await act(async () => {
      leituraPendente.resolver({
        data: { whatsapp: "5511999999999", nome: "Outro" },
        error: null,
      });
      await Promise.resolve();
    });

    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(s.haptic.success).not.toHaveBeenCalled();
    expect(s.haptic.error).not.toHaveBeenCalled();
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("unmount durante mototaxi.salvar pendente deixa a RPC concluir sem disparar toast nem haptic depois", async () => {
    await abrir();
    await digitar("#mototaxi-whatsapp", "11987654321");
    vi.clearAllMocks();

    const rpcPendente = criarAdiada<{ data: unknown; error: unknown }>();
    s.rpc.mockImplementationOnce(() => rpcPendente.promessa);

    await act(async () => {
      botao(/^Salvar$/)?.click();
    });
    expect(s.rpc).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    act(() => {
      root.unmount();
    });

    await act(async () => {
      rpcPendente.resolver({
        data: { whatsapp: "5511987654321", nome: null },
        error: null,
      });
      await Promise.resolve();
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(s.haptic.success).not.toHaveBeenCalled();
    expect(s.haptic.error).not.toHaveBeenCalled();
  });

  it("unmount durante acaoTransportadoras.salvar pendente nao dispara toast nem haptic depois", async () => {
    s.transportadorasMudou = true;
    await abrir();

    const salvarTransp = criarAdiada<boolean>();
    s.salvarTransportadoras.mockImplementationOnce(() => salvarTransp.promessa);

    await act(async () => {
      botao(/^Salvar$/)?.click();
    });
    expect(s.salvarTransportadoras).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    act(() => {
      root.unmount();
    });

    await act(async () => {
      salvarTransp.resolver(false);
      await Promise.resolve();
    });

    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(s.haptic.error).not.toHaveBeenCalled();
    expect(s.haptic.success).not.toHaveBeenCalled();
  });

  it("abrirTransportadoras seguido de unmount antes do setTimeout(0) cancela o timer e nao chama scrollIntoView", async () => {
    await abrir();
    const btnLigar = botao(/^Ligar transportadora$/);
    expect(btnLigar).toBeDefined();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    const getElementByIdSpy = vi.spyOn(document, "getElementById");

    await act(async () => {
      btnLigar!.click();
    });

    clearTimeoutSpy.mockClear();
    getElementByIdSpy.mockClear();

    act(() => {
      root.unmount();
    });

    expect(clearTimeoutSpy).toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(10);
    });

    expect(getElementByIdSpy).not.toHaveBeenCalledWith("painel-frete-nacional");
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
  });

  it("cliques rapidos consecutivos em abrirTransportadoras cancelam o timer anterior", async () => {
    await abrir();
    const btnLigar = botao(/^Ligar transportadora$/);
    expect(btnLigar).toBeDefined();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    await act(async () => {
      btnLigar!.click();
      btnLigar!.click();
    });

    expect(clearTimeoutSpy).toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(10);
    });

    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
  });

  it("React StrictMode reativa montadoRef e permite salvar normalmente com toast e haptic", async () => {
    await act(async () => {
      root.render(
        <StrictMode>
          <AdminShippingView active painelInicial="local" />
        </StrictMode>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    await digitar("#local-delivery-fee", "19");
    await act(async () => {
      botao(/^Salvar$/)?.click();
    });

    expect(s.updateConfig).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Regras de frete salvas!");
    expect(s.haptic.success).toHaveBeenCalledTimes(1);
  });
});
