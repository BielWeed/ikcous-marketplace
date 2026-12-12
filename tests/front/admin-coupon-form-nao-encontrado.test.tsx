// @vitest-environment jsdom
import type { Coupon } from "@/types";
import { AdminCouponFormView } from "@/views/admin/AdminCouponFormView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let estadoCoupons: {
  coupons: Coupon[];
  loading: boolean;
  erroDaListagem: string | null;
} = {
  coupons: [],
  loading: false,
  erroDaListagem: null,
};

const addCoupon = vi.fn();
const updateCoupon = vi.fn();
const listarClientesDoCupom = vi.fn();
const onNavigate = vi.fn();
const onSetDirty = vi.fn();

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    ...estadoCoupons,
    addCoupon,
    updateCoupon,
    alcanceSuportado: true,
    alcanceSondado: true,
    listarClientesDoCupom,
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

const CUPOM_EXISTENTE: Coupon = {
  id: "00000000-0000-4000-8000-0000000000ab",
  code: "boasvindas",
  type: "percentage",
  value: 15,
  minPurchase: 50,
  usageLimit: 20,
  validUntil: undefined,
  active: true,
  alcance: "codigo",
  usageCount: 2,
};

let tela: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estadoCoupons = {
    coupons: [CUPOM_EXISTENTE],
    loading: false,
    erroDaListagem: null,
  };
  updateCoupon.mockResolvedValue(undefined);
  listarClientesDoCupom.mockResolvedValue([]);
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  vi.unstubAllGlobals();
});

async function abrir(couponId?: string) {
  await act(async () => {
    raiz.render(
      <AdminCouponFormView
        couponId={couponId}
        onNavigate={onNavigate}
        onSetDirty={onSetDirty}
      />,
    );
  });
}

function botao(texto: string): HTMLButtonElement | undefined {
  return [...tela.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
}

async function digitar(seletor: string, valor: string) {
  const input = tela.querySelector<HTMLInputElement>(seletor);
  if (!input) throw new Error(`Campo não encontrado: ${seletor}`);
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  act(() => {
    setter?.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 400));
  });
}

describe("AdminCouponFormView — cupom inexistente e comparação de id", () => {
  it("mostra Cupom não encontrado com botão Voltar quando a lista carregou sem erro e o id não existe", async () => {
    await abrir("00000000-0000-4000-8000-000000000099");

    expect(tela.textContent).toContain("Cupom não encontrado");
    expect(tela.textContent).not.toContain("Recarregue a página");
    expect(tela.querySelector("#coupon-code")).toBeNull();
    expect(onSetDirty).toHaveBeenLastCalledWith(false);

    const voltar = botao("Voltar");
    expect(voltar).toBeDefined();
    await act(async () => voltar?.click());
    expect(onNavigate).toHaveBeenCalledWith("admin-coupons");
  });

  it("encontra e salva o cupom mesmo quando o id da rota difere em maiúsculas e minúsculas", async () => {
    await abrir(CUPOM_EXISTENTE.id.toUpperCase());

    expect(tela.textContent).not.toContain("Cupom não encontrado");
    const campoCodigo = tela.querySelector<HTMLInputElement>("#coupon-code");
    expect(campoCodigo?.value).toBe("boasvindas");

    await digitar("#coupon-code", "BOASVINDAS");
    await act(async () => botao("Salvar Cupom")?.click());

    expect(tela.querySelector("#coupon-code-erro")).toBeNull();
    expect(updateCoupon).toHaveBeenCalledWith(CUPOM_EXISTENTE.id, {
      code: "BOASVINDAS",
    });
  });

  it("mantém o aviso de falha de leitura e o formulário bloqueado quando houve erro ao carregar a lista", async () => {
    estadoCoupons = {
      coupons: [],
      loading: false,
      erroDaListagem: "Erro ao carregar cupons.",
    };

    await abrir("00000000-0000-4000-8000-000000000099");

    expect(tela.textContent).not.toContain("Cupom não encontrado");
    expect(tela.textContent).toContain(
      "Não foi possível carregar os dados deste cupom. Recarregue a página antes de salvar.",
    );
    expect(botao("Salvar Cupom")?.disabled).toBe(true);
  });
});
