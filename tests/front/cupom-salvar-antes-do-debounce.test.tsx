// @vitest-environment jsdom
//
// Defeito 3: salvar no formulário de cupom antes do debounce de 200 ms do
// LocalBufferedInput (sem blur) precisa ler os valores vivos de código,
// desconto e mínimo de compra, tanto ao criar quanto ao editar.
import { AdminCouponFormView } from "@/views/admin/AdminCouponFormView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const addCoupon = vi.fn();
const updateCoupon = vi.fn();
const onNavigate = vi.fn();

let estadoCoupons: {
  coupons: Record<string, unknown>[];
  loading: boolean;
} = { coupons: [], loading: false };

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    ...estadoCoupons,
    addCoupon,
    updateCoupon,
    alcanceSuportado: false,
    alcanceSondado: true,
    listarClientesDoCupom: vi.fn(),
    definirClientesDoCupom: vi.fn(),
    buscarClientesParaCupom: vi.fn(),
    refreshCoupons: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { formasPagamentoEntrega: ["pix", "card", "cash"] },
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitarSemBlur(
  container: HTMLElement,
  seletor: string,
  valor: string,
) {
  const input = container.querySelector<HTMLInputElement>(seletor);
  if (!input) throw new Error(`Campo ${seletor} não encontrado`);
  input.focus();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(input, valor);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function botaoSalvar(container: HTMLElement): HTMLButtonElement {
  const achado = [...container.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Salvar Cupom",
  );
  if (!achado) throw new Error("Botão Salvar Cupom não encontrado");
  return achado;
}

describe("AdminCouponFormView — salva a última digitação antes do debounce de 200 ms", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    addCoupon.mockReset().mockResolvedValue({ id: "novo-1" });
    updateCoupon.mockReset().mockResolvedValue(undefined);
    onNavigate.mockClear();
    estadoCoupons = { coupons: [], loading: false };
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("criação: salva código, valor e mínimo digitados há menos de 200 ms sem blur", async () => {
    await act(async () => {
      raiz.render(<AdminCouponFormView onNavigate={onNavigate} />);
    });

    await act(async () => {
      digitarSemBlur(hospedeiro, "#coupon-code", "relampago15");
      digitarSemBlur(hospedeiro, "#coupon-value", "15");
      digitarSemBlur(hospedeiro, "#coupon-min-purchase", "50");
      await vi.advanceTimersByTimeAsync(50);
    });

    await act(async () => {
      botaoSalvar(hospedeiro).click();
    });

    expect(addCoupon).toHaveBeenCalledTimes(1);
    expect(addCoupon.mock.calls[0]?.[0]).toMatchObject({
      code: "RELAMPAGO15",
      value: 15,
      minPurchase: 50,
    });
  });

  it("edição: envia os novos código, valor e mínimo antes dos 200 ms sem gravar o valor antigo", async () => {
    estadoCoupons = {
      coupons: [
        {
          id: "cupom-1",
          code: "NATAL",
          type: "percentage",
          value: 25,
          minPurchase: 50,
          usageLimit: 10,
          validUntil: null,
          active: true,
          usageCount: 0,
        },
      ],
      loading: false,
    };

    await act(async () => {
      raiz.render(
        <AdminCouponFormView couponId="cupom-1" onNavigate={onNavigate} />,
      );
    });

    await act(async () => {
      digitarSemBlur(hospedeiro, "#coupon-code", "NATAL2027");
      digitarSemBlur(hospedeiro, "#coupon-value", "30");
      digitarSemBlur(hospedeiro, "#coupon-min-purchase", "80");
      await vi.advanceTimersByTimeAsync(50);
    });

    await act(async () => {
      botaoSalvar(hospedeiro).click();
    });

    expect(updateCoupon).toHaveBeenCalledTimes(1);
    expect(updateCoupon.mock.calls[0]?.[1]).toEqual({
      code: "NATAL2027",
      type: "percentage",
      value: 30,
      minPurchase: 80,
    });
  });
});
