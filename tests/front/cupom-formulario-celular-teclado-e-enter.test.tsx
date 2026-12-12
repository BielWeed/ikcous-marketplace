// @vitest-environment jsdom
//
// Defeito 6: no celular com o teclado aberto (sem prateleira da barra):
//  - o botão "Salvar Cupom" continua disponível inline no fim do fluxo;
//  - enviar o <form> pelo teclado (Enter/Concluir) dispara handleSubmit com
//    flush dos campos bufferizados;
//  - em modo edição quando a carga do cupom falha, "Salvar Cupom" fica desabilitado.
import { ContextoDaBarra } from "@/components/layouts/AcaoDaBarra";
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

function digitar(container: HTMLElement, seletor: string, valor: string) {
  const input = container.querySelector<HTMLInputElement>(seletor);
  if (!input) throw new Error(`Campo ${seletor} não encontrado`);
  input.focus();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(input, valor);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function botaoSalvar(container: HTMLElement): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "Salvar Cupom",
  );
}

const barraCelularComTecladoAberto = {
  destino: null,
  receberPrateleira: vi.fn(),
  larga: false,
  altura: 0,
};

describe("AdminCouponFormView — celular com teclado aberto, envio pelo Enter e guarda de edição", () => {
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

  it("mantém Salvar Cupom visível inline sem barra.destino e salva pelo Enter do teclado", async () => {
    await act(async () => {
      raiz.render(
        <ContextoDaBarra.Provider value={barraCelularComTecladoAberto}>
          <AdminCouponFormView onNavigate={onNavigate} />
        </ContextoDaBarra.Provider>,
      );
    });

    const salvar = botaoSalvar(hospedeiro);
    expect(salvar).toBeDefined();
    expect(salvar?.disabled).toBe(false);

    await act(async () => {
      digitar(hospedeiro, "#coupon-code", "celular10");
      digitar(hospedeiro, "#coupon-value", "10");
    });

    await act(async () => {
      hospedeiro
        .querySelector("#coupon-value")
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
    });

    expect(addCoupon).toHaveBeenCalledTimes(1);
    expect(addCoupon.mock.calls[0]?.[0]).toMatchObject({
      code: "CELULAR10",
      value: 10,
    });
  });

  it("sem Salvar Cupom quando o cupom em edição não existe: diz não encontrado", async () => {
    estadoCoupons = { coupons: [], loading: false };
    await act(async () => {
      raiz.render(
        <ContextoDaBarra.Provider value={barraCelularComTecladoAberto}>
          <AdminCouponFormView couponId="cupom-1" onNavigate={onNavigate} />
        </ContextoDaBarra.Provider>,
      );
    });

    // Desde a 1.5.312 o link para cupom que não existe mostra a tela de
    // "não encontrado" (com Voltar) em vez do formulário com Salvar travado.
    expect(botaoSalvar(hospedeiro)).toBeUndefined();
    expect(hospedeiro.textContent).toContain("Cupom não encontrado");
  });
});
