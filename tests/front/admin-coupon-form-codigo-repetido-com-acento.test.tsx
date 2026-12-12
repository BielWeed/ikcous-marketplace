// @vitest-environment jsdom
//
// Conferência de código repetido no formulário de cupom para grafias parecidas:
// códigos legados podem ter sido salvos com acento ("BÔNUS10") enquanto cupons
// novos são normalizados sem acento ("BONUS10"). A conferência compara as duas
// pontas normalizadas, ignorando o próprio cupom em edição.
import { setCachedCouponsData } from "@/utils/admin_cache";
import { AdminCouponFormView } from "@/views/admin/AdminCouponFormView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const AVISO = "Já existe um cupom com esse código.";

const remendos: Record<string, unknown>[] = [];
const insercoes: unknown[] = [];
const navegar = vi.fn();
const erro = vi.fn();
let noBanco: Record<string, unknown>[];

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { formasPagamentoEntrega: ["cash"] } }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: (...args: unknown[]) => erro(...args),
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        limit: async () => ({ error: null }),
        order: async () => ({
          data: noBanco.map((c) => ({ ...c })),
          error: null,
        }),
      }),
      insert: (linhas: unknown) => {
        insercoes.push(linhas);
        return {
          select: () => ({
            single: async () => ({ data: null, error: new Error("sem banco") }),
          }),
        };
      },
      update: (remendo: Record<string, unknown>) => ({
        eq: () => ({
          select: async () => {
            remendos.push(remendo);
            return { data: [{ id: "cupom-bonus" }], error: null };
          },
        }),
      }),
    }),
    rpc: async () => ({ data: [], error: null }),
  },
}));

const cupom = (id: string, code: string) => ({
  id,
  code,
  type: "percentage",
  value: 10,
  minPurchase: 0,
  usageLimit: 0,
  usageCount: 0,
  validUntil: undefined,
  active: true,
  alcance: "codigo",
});

let raiz: Root;
let tela: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  remendos.length = 0;
  insercoes.length = 0;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const legadoComAcento = cupom("cupom-bonus", "BÔNUS10");
  const outro = cupom("cupom-outro", "OUTRO20");
  noBanco = [
    {
      id: "cupom-bonus",
      code: "BÔNUS10",
      type: "percentage",
      value: 10,
      min_purchase: 0,
      usage_limit: 0,
      usage_count: 0,
      valid_until: null,
      active: true,
      alcance: "codigo",
    },
    {
      id: "cupom-outro",
      code: "OUTRO20",
      type: "percentage",
      value: 10,
      min_purchase: 0,
      usage_limit: 0,
      usage_count: 0,
      valid_until: null,
      active: true,
      alcance: "codigo",
    },
  ];
  setCachedCouponsData([legadoComAcento, outro] as never);
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  setCachedCouponsData(null);
  vi.restoreAllMocks();
});

async function abrir(couponId?: string) {
  await act(async () => {
    raiz.render(
      <AdminCouponFormView
        couponId={couponId}
        onNavigate={navegar}
        onSetDirty={() => {}}
      />,
    );
  });
  await act(async () => {});
}

async function digitar(seletor: string, valor: string) {
  const campo = tela.querySelector(seletor);
  if (!campo) throw new Error(`Campo não encontrado: ${seletor}`);
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
}

async function salvar() {
  const botao = [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.trim().startsWith("Salvar Cupom"),
  ) as HTMLButtonElement;
  expect(botao).toBeDefined();
  await act(async () => botao.click());
}

const avisos = () =>
  [...tela.querySelectorAll('[role="alert"]')].map((e) => e.textContent);

describe("cupom: conferência de código repetido entre grafias parecidas", () => {
  it("criar 'BONUS10' quando já existe o legado 'BÔNUS10' é recusado", async () => {
    await abrir();
    await digitar("#coupon-code", "BONUS10");
    await salvar();

    expect(erro).toHaveBeenCalledWith(AVISO);
    expect(avisos()).toContain(AVISO);
    expect(insercoes).toEqual([]);
    expect(navegar).not.toHaveBeenCalled();
  });

  it("editar outro cupom para 'BONUS10' quando já existe 'BÔNUS10' é recusado", async () => {
    await abrir("cupom-outro");
    await digitar("#coupon-code", "bonus 10");
    await salvar();

    expect(erro).toHaveBeenCalledWith(AVISO);
    expect(avisos()).toContain(AVISO);
    expect(remendos).toEqual([]);
    expect(navegar).not.toHaveBeenCalled();
  });

  it("editar o próprio 'BÔNUS10' sem mexer no código continua permitido", async () => {
    await abrir("cupom-bonus");
    await act(async () => {
      (tela.querySelector("#coupon-active") as HTMLElement).click();
    });
    await salvar();

    expect(erro).not.toHaveBeenCalledWith(AVISO);
    expect(avisos()).not.toContain(AVISO);
    expect(remendos).toEqual([{ active: false }]);
    expect(navegar).toHaveBeenCalledWith("admin-coupons");
  });

  it("editar o próprio 'BÔNUS10' trocando o código para 'BONUS10' continua permitido", async () => {
    await abrir("cupom-bonus");
    await digitar("#coupon-code", "BONUS10");
    await salvar();

    expect(erro).not.toHaveBeenCalledWith(AVISO);
    expect(avisos()).not.toContain(AVISO);
    expect(remendos).toEqual([{ code: "BONUS10" }]);
    expect(navegar).toHaveBeenCalledWith("admin-coupons");
  });

  it("criar um código genuinamente diferente passa da conferência de duplicata", async () => {
    await abrir();
    await digitar("#coupon-code", "NATAL25");
    await salvar();

    expect(erro).not.toHaveBeenCalledWith(AVISO);
    expect(avisos()).not.toContain(AVISO);
    expect(erro).toHaveBeenCalledWith(
      "O valor do desconto deve ser maior que zero.",
    );
  });
});
