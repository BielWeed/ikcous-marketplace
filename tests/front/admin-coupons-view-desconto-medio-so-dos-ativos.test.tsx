// @vitest-environment jsdom
//
// "Desconto Médio" entrava com TODO cupom em porcentagem, inclusive o vencido,
// o desligado e o esgotado, enquanto "Cupons Ativos" (ao lado) já contava só
// os que o checkout ainda aceita. A média passa a usar o mesmo critério do
// selo "Ativo" (`rotuloDoCupom`).
import type { Coupon } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockCoupons: Coupon[] = [];

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    coupons: mockCoupons,
    loading: false,
    updateCoupon: vi.fn(),
    deleteCoupon: vi.fn(),
    refreshCoupons: vi.fn(),
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableCoupons: true },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function cupom(overrides: Partial<Coupon>): Coupon {
  return {
    id: "cupom-1",
    code: "CODIGO",
    type: "percentage",
    value: 10,
    usageCount: 0,
    active: true,
    ...overrides,
  };
}

const UM_DIA_MS = 24 * 60 * 60 * 1000;
const noPassado = () => new Date(Date.now() - UM_DIA_MS).toISOString();

describe("AdminCouponsView — Desconto Médio só dos cupons ativos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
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
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    mockCoupons = [];
  });

  async function abrirTela() {
    const { AdminCouponsView } = await import("@/views/admin/AdminCouponsView");
    await act(async () => {
      raiz.render(<AdminCouponsView active={true} onNavigate={vi.fn()} />);
    });
  }

  function descontoMedio(): string {
    const texto = (hospedeiro.textContent ?? "").replace(/\s+/g, " ");
    const achou = /Desconto Médio\s*([\d,]+%|—)/.exec(texto);
    if (!achou) throw new Error(`Desconto Médio não encontrado em: ${texto}`);
    return achou[1];
  }

  // As métricas nascem recolhidas (só valor + rótulo); o rodapé e o "OFF"
  // só aparecem com o painel de métricas aberto.
  async function abrirMetricas() {
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>('[aria-controls="coupon-metrics"]')
        ?.click();
    });
  }

  const textoDaTela = () => (hospedeiro.textContent ?? "").replace(/\s+/g, " ");

  it("explica que o total de usos inclui reservas de pedidos não pagos", async () => {
    mockCoupons = [cupom({ usageCount: 2 })];
    await abrirTela();
    await abrirMetricas();
    expect(textoDaTela()).toMatch(/Usos contabilizados\s*2/);
    expect(textoDaTela()).toContain(
      "Inclui reservas de pedidos ainda não pagos",
    );
  });

  it("vencido e desligado não entram na média: só o cupom ativo conta", async () => {
    mockCoupons = [
      cupom({ id: "a", code: "ATIVO10", value: 10 }),
      cupom({ id: "b", code: "VENCIDO50", value: 50, validUntil: noPassado() }),
      cupom({ id: "c", code: "DESLIGADO30", value: 30, active: false }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("10%");
  });

  it("esgotado (usos no teto) também fica de fora", async () => {
    mockCoupons = [
      cupom({ id: "a", code: "ATIVO20", value: 20 }),
      cupom({
        id: "b",
        code: "ESGOTADO60",
        value: 60,
        usageLimit: 5,
        usageCount: 5,
      }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("20%");
  });

  it("controle: com dois ativos a média continua sendo a dos dois", async () => {
    mockCoupons = [
      cupom({ id: "a", code: "ATIVO10", value: 10 }),
      cupom({ id: "b", code: "ATIVO20", value: 20 }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("15%");
  });

  // `Math.round` na média dava "13%" para um cupom só de 12,5%, enquanto o cartão
  // do próprio cupom mostra "12,5% OFF". A média mantém a fração, como o resto.
  it("um cupom só de 12,5%: a média é 12,5%, igual ao cartão do cupom", async () => {
    mockCoupons = [cupom({ id: "a", code: "ATIVO125", value: 12.5 })];
    await abrirTela();
    expect(descontoMedio()).toBe("12,5%");
  });

  it("dois ativos de 5% e 10%: a média é 7,5%, sem arredondar para cima", async () => {
    mockCoupons = [
      cupom({ id: "a", code: "ATIVO5", value: 5 }),
      cupom({ id: "b", code: "ATIVO10", value: 10 }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("7,5%");
  });

  // Sem cupom percentual ativo não há média para tirar: "0% OFF" dizia que a
  // loja dá desconto médio zero, o que não é verdade. Mostra traço, como as
  // avaliações e as perguntas sem registro.
  it("sem nenhum cupom ativo não há média: mostra traço, não 0%", async () => {
    mockCoupons = [
      cupom({ id: "a", code: "VENCIDO50", value: 50, validUntil: noPassado() }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("—");
  });

  it("só cupom de valor fixo: traço, e o rodapé explica que não há cupom percentual ativo", async () => {
    mockCoupons = [cupom({ id: "f", code: "DEZ", type: "fixed", value: 10 })];
    await abrirTela();
    expect(descontoMedio()).toBe("—");
    await abrirMetricas();
    expect(textoDaTela()).toContain("Nenhum cupom percentual ativo");
    expect(textoDaTela()).not.toContain("Em ofertas percentuais");
    expect(textoDaTela()).not.toMatch(/Desconto Médio\s*—\s*OFF/);
  });

  it("controle: com cupom percentual ativo o rodapé e o OFF continuam", async () => {
    mockCoupons = [cupom({ id: "a", code: "ATIVO10", value: 10 })];
    await abrirTela();
    await abrirMetricas();
    expect(descontoMedio()).toBe("10%");
    expect(textoDaTela()).toContain("Em ofertas percentuais");
    expect(textoDaTela()).not.toContain("Nenhum cupom percentual ativo");
    expect(textoDaTela()).toMatch(/10%\s*OFF/);
  });

  it("cupom com valor <= 0 ou NaN fica Inativo e fora da média", async () => {
    mockCoupons = [
      cupom({
        id: "11111111-1111-4111-8111-111111111111",
        code: "ATIVO20",
        value: 20,
      }),
      cupom({
        id: "22222222-2222-4222-8222-222222222222",
        code: "LEGADOZERO",
        value: 0,
      }),
      cupom({
        id: "33333333-3333-4333-8333-333333333333",
        code: "NEGATIVO",
        value: -5,
      }),
      cupom({
        id: "44444444-4444-4444-8444-444444444444",
        code: "NAONUM",
        value: Number.NaN,
      }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("20%");
    expect(textoDaTela()).toMatch(/Cupons Ativos\s*1\b/);
    const cardZero = hospedeiro
      .querySelector('[aria-label="Copiar código LEGADOZERO"]')
      ?.closest(".group");
    expect(cardZero?.textContent).toContain("Inativo");
    expect(cardZero?.textContent).not.toContain("Ativo");
  });

  it("só cupom com valor zero: média é traço e ativos é 0", async () => {
    mockCoupons = [
      cupom({
        id: "55555555-5555-4555-8555-555555555555",
        code: "SOZERO",
        value: 0,
      }),
    ];
    await abrirTela();
    expect(descontoMedio()).toBe("—");
    expect(textoDaTela()).toMatch(/Cupons Ativos\s*0\b/);
  });
});
