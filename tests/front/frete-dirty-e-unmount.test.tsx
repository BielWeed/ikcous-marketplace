// @vitest-environment jsdom
//
// L19b-2 — AdminShippingView:
// Troca de referência de onSetDirty não dispara onSetDirty(false) espúrio;
// o unmount chama o callback mais recente com false.
import { AdminShippingView } from "@/views/admin/AdminShippingView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({
  config: {
    freeShippingMin: 0,
    shippingCoverage: "national" as const,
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
  mototaxi: {
    config: { whatsapp: "", nome: "" },
    carregando: false,
    falhou: false,
    salvar: vi.fn(async () => true),
    recarregar: vi.fn(),
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: s.config,
    isLoaded: true,
    updateConfig: vi.fn(async () => true),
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
vi.mock("@/hooks/useMototaxi", () => ({
  useMototaxi: () => s.mototaxi,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn(),
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
        order: () => ({
          limit: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AdminShippingView — callback ref e cleanup no unmount", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  it("não dispara onSetDirty(false) ao trocar referência e chama último callback com false no unmount", async () => {
    const spy1 = vi.fn<(dirty: boolean) => void>();
    const spy2 = vi.fn<(dirty: boolean) => void>();

    await act(async () => {
      raiz.render(
        <AdminShippingView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={spy1}
        />,
      );
    });

    const botaoLocal = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Na sua região"),
    );
    expect(botaoLocal).toBeTruthy();
    await act(async () => {
      botaoLocal?.click();
    });

    const botaoRetiro = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Só retirada"),
    );
    expect(botaoRetiro).toBeTruthy();
    await act(async () => {
      botaoRetiro?.click();
    });

    expect(spy1).toHaveBeenLastCalledWith(true);
    spy1.mockClear();

    await act(async () => {
      raiz.render(
        <AdminShippingView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={spy2}
        />,
      );
    });

    expect(spy1).not.toHaveBeenCalledWith(false);
    expect(spy2).not.toHaveBeenCalledWith(false);

    act(() => {
      raiz.unmount();
    });
    expect(spy2).toHaveBeenLastCalledWith(false);
  });
});
