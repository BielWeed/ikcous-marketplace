// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { estadoDaLoja, updateConfig, onSetDirty, toast } = vi.hoisted(() => ({
  estadoDaLoja: {
    atual: {} as Record<string, unknown>,
  },
  updateConfig: vi.fn(),
  onSetDirty: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estadoDaLoja.atual,
    isLoaded: true,
    updateConfig,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/components/admin/settings/TransportadorasCard", () => ({
  buscarConfiguracaoDeFrete: async () => ({
    ok: true,
    config: { ligados: [], provedores: new Map() },
  }),
  NOME_DO_PROVEDOR: new Map(),
  PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR: new Set(),
  emailDeContatoValido: () => true,
  TransportadorasSection: () => null,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { whatsapp: null, nome: null },
            error: null,
          }),
        }),
      }),
    }),
  },
}));

vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("AdminShippingView — localDeliveryFee acima do teto normaliza pós-save", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    estadoDaLoja.atual = {
      freeShippingMin: 0,
      shippingCoverage: "national",
      localDeliveryFee: 10,
      localCepRange: "",
      localDeliveryEnabled: true,
      localDeliveryDays: 1,
      originCep: "01000-000",
      storeAddress: "Rua Fictícia, 1",
      storeName: "Loja",
      enabledShippingMethods: ["sedex", "pac"],
      whatsappNumber: "",
      nationalShippingStrategy: "desligado",
      nationalShippingMin: 0,
      nationalDiscountType: null,
      nationalDiscountValue: 0,
      nationalBenefitScope: "mais_barata",
      entregaConfigConfirmadaEm: "2026-01-01T00:00:00Z",
    };
    updateConfig.mockImplementation(async (patch: Record<string, unknown>) => {
      estadoDaLoja.atual = { ...estadoDaLoja.atual, ...patch };
      return true;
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

  async function abrir() {
    const { AdminShippingView } = await import(
      "@/views/admin/AdminShippingView"
    );
    await act(async () => {
      raiz.render(
        <AdminShippingView
          active={true}
          painelInicial="local"
          onSetDirty={onSetDirty}
        />,
      );
    });
    const botaoLocal = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Na sua região"),
    );
    await act(async () => {
      botaoLocal?.click();
      await esperarMicrotarefas();
    });
  }

  async function digitar(id: string, texto: string) {
    const campo = hospedeiro.querySelector(id) as HTMLInputElement;
    expect(campo).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, texto);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  const botaoSalvar = () =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      /^(Salvar|Salvo|Tentar de novo)$/.test(b.textContent?.trim() ?? ""),
    ) as HTMLButtonElement | undefined;

  it("salvar localDeliveryFee acima do teto (1000000000) normaliza para 99999999.99, limpa dirty e não gera falso conflito no 2º salvar", async () => {
    await abrir();
    await digitar("#local-delivery-fee", "1000000000");

    await act(async () => {
      botaoSalvar()?.click();
      await esperarMicrotarefas();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(updateConfig.mock.calls[0][0].localDeliveryFee).toBe(99999999.99);

    // Re-renderiza com o config atualizado pelo updateConfig (como o StoreProvider faz)
    const { AdminShippingView } = await import(
      "@/views/admin/AdminShippingView"
    );
    await act(async () => {
      raiz.render(
        <AdminShippingView
          active={true}
          painelInicial="local"
          onSetDirty={onSetDirty}
        />,
      );
      await esperarMicrotarefas();
    });

    expect(
      (hospedeiro.querySelector("#local-delivery-fee") as HTMLInputElement)
        .value,
    ).toBe("99999999,99");
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
    expect(botaoSalvar()?.textContent?.trim()).toBe("Salvo");
    expect(botaoSalvar()?.disabled).toBe(true);

    // Altera outro campo (dias da entrega) e salva pela 2ª vez: não pode disparar erro falso
    await digitar("#local-delivery-days", "3");
    await act(async () => {
      botaoSalvar()?.click();
      await esperarMicrotarefas();
    });

    expect(toast.error).not.toHaveBeenCalledWith(
      "Nada foi salvo: outro aparelho mudou o frete.",
      expect.anything(),
    );
    expect(updateConfig).toHaveBeenCalledTimes(2);
    expect(updateConfig.mock.calls[1][0]).toEqual({ localDeliveryDays: 3 });
  });

  it("não sobrescreve edição de localDeliveryFee feita durante o await do updateConfig", async () => {
    const pendente = deferred<boolean>();
    updateConfig.mockImplementationOnce(
      async (patch: Record<string, unknown>) => {
        const ok = await pendente.promise;
        if (ok) estadoDaLoja.atual = { ...estadoDaLoja.atual, ...patch };
        return ok;
      },
    );

    await abrir();
    await digitar("#local-delivery-fee", "1000000000");

    await act(async () => {
      botaoSalvar()?.click();
    });

    // Durante o await, a lojista digita 25
    await digitar("#local-delivery-fee", "25");

    await act(async () => {
      pendente.resolve(true);
      await esperarMicrotarefas();
    });

    expect(
      (hospedeiro.querySelector("#local-delivery-fee") as HTMLInputElement)
        .value,
    ).toBe("25");
  });
});
