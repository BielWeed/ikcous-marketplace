// @vitest-environment jsdom
//
// Trava defensiva por `acao:id` / código normalizado em `useCoupons`:
//  - chamadas concorrentes na MESMA chave (`criar:PROMO10`, `editar:c1`,
//    `excluir:c1`) não disparam segunda escrita no Supabase;
//  - IDs DIFERENTES (`editar:c1` e `editar:c2`) continuam em paralelo sem
//    bloquear um ao outro.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resultado = { data: unknown; error: unknown };

function adiada() {
  let resolver!: (r: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const banco = vi.hoisted(() => ({
  insertPromessas: [] as Array<Promise<Resultado>>,
  updatePromessas: new Map<string, Promise<Resultado>>(),
  deletePromessas: new Map<string, Promise<Resultado>>(),
  insert: vi.fn(),
  update: vi.fn(),
  apagar: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      insert: (valor: unknown) => {
        banco.insert(valor);
        const p =
          banco.insertPromessas.shift() ??
          Promise.resolve({ data: { id: "novo" }, error: null });
        return { select: () => ({ single: () => p }) };
      },
      update: (valor: unknown) => {
        banco.update(valor);
        return {
          eq: (_col: string, id: string) => ({
            select: () =>
              banco.updatePromessas.get(id) ??
              Promise.resolve({ data: [{ id }], error: null }),
          }),
        };
      },
      delete: () => ({
        eq: (_col: string, id: string) => {
          banco.apagar(id);
          return {
            select: () =>
              banco.deletePromessas.get(id) ??
              Promise.resolve({ data: [{ id }], error: null }),
          };
        },
      }),
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Hook = ReturnType<typeof import("@/hooks/useCoupons")["useCoupons"]>;

describe("useCoupons — trava por chave (acao:id / código normalizado)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let hook: Hook;

  beforeEach(async () => {
    vi.clearAllMocks();
    banco.insertPromessas.length = 0;
    banco.updatePromessas.clear();
    banco.deletePromessas.clear();
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { useCoupons } = await import("@/hooks/useCoupons");
    function Sonda() {
      const valor = useCoupons(false);
      useEffect(() => {
        hook = valor;
      });
      return null;
    }
    await act(async () => raiz.render(<Sonda />));
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  it("addCoupon concorrente com o mesmo código normalizado dispara um insert só", async () => {
    const p1 = adiada();
    banco.insertPromessas.push(p1.promessa);

    const base = {
      code: "promo10",
      type: "percentage" as const,
      value: 10,
      minPurchase: 0,
      usageLimit: 10,
      validUntil: undefined,
      active: true,
    };

    let c1!: Promise<unknown>;
    let c2!: Promise<unknown>;
    await act(async () => {
      c1 = hook.addCoupon(base);
      c2 = hook.addCoupon({ ...base, code: " PROMO10 " });
    });

    expect(banco.insert).toHaveBeenCalledTimes(1);

    await act(async () => {
      p1.resolver({ data: { id: "novo-1" }, error: null });
      await Promise.all([c1, c2]);
    });
  });

  it("updateCoupon concorrente no mesmo id dispara um update só, mas IDs diferentes rodam em paralelo", async () => {
    const p1 = adiada();
    const p2 = adiada();
    banco.updatePromessas.set("c1", p1.promessa);
    banco.updatePromessas.set("c2", p2.promessa);

    let r1!: Promise<unknown>;
    let r1Dup!: Promise<unknown>;
    let r2!: Promise<unknown>;
    await act(async () => {
      r1 = hook.updateCoupon("c1", { active: false });
      r1Dup = hook.updateCoupon("c1", { active: true });
      r2 = hook.updateCoupon("c2", { active: false });
    });

    // c1 (1x) + c2 (1x) = 2 updates em paralelo; r1Dup foi bloqueada.
    expect(banco.update).toHaveBeenCalledTimes(2);

    await act(async () => {
      p1.resolver({ data: [{ id: "c1" }], error: null });
      p2.resolver({ data: [{ id: "c2" }], error: null });
      await Promise.all([r1, r1Dup, r2]);
    });
  });

  it("deleteCoupon concorrente no mesmo id dispara um delete só, mas IDs diferentes rodam em paralelo", async () => {
    const p1 = adiada();
    const p2 = adiada();
    banco.deletePromessas.set("c1", p1.promessa);
    banco.deletePromessas.set("c2", p2.promessa);

    let d1!: Promise<unknown>;
    let d1Dup!: Promise<unknown>;
    let d2!: Promise<unknown>;
    await act(async () => {
      d1 = hook.deleteCoupon("c1");
      d1Dup = hook.deleteCoupon("c1");
      d2 = hook.deleteCoupon("c2");
    });

    expect(banco.apagar).toHaveBeenCalledTimes(2);
    expect(banco.apagar).toHaveBeenNthCalledWith(1, "c1");
    expect(banco.apagar).toHaveBeenNthCalledWith(2, "c2");

    await act(async () => {
      p1.resolver({ data: [{ id: "c1" }], error: null });
      p2.resolver({ data: [{ id: "c2" }], error: null });
      await Promise.all([d1, d1Dup, d2]);
    });
  });

  it("após rejeição em addCoupon, updateCoupon ou deleteCoupon, a chave é liberada no finally", async () => {
    banco.insertPromessas.push(
      Promise.resolve({ data: null, error: { message: "falha insert" } }),
    );
    const base = {
      code: "RETRY10",
      type: "percentage" as const,
      value: 10,
      minPurchase: 0,
      usageLimit: 10,
      validUntil: undefined,
      active: true,
    };

    await act(async () => {
      await expect(hook.addCoupon(base)).rejects.toBeDefined();
    });
    await act(async () => {
      await hook.addCoupon(base);
    });
    expect(banco.insert).toHaveBeenCalledTimes(2);

    banco.updatePromessas.set(
      "c-err",
      Promise.resolve({ data: null, error: { message: "falha update" } }),
    );
    await act(async () => {
      await expect(
        hook.updateCoupon("c-err", { active: false }),
      ).rejects.toBeDefined();
    });
    banco.updatePromessas.delete("c-err");
    await act(async () => {
      await hook.updateCoupon("c-err", { active: true });
    });
    expect(banco.update).toHaveBeenCalledTimes(2);

    banco.deletePromessas.set(
      "c-del-err",
      Promise.resolve({ data: null, error: { message: "falha delete" } }),
    );
    await act(async () => {
      await expect(hook.deleteCoupon("c-del-err")).rejects.toBeDefined();
    });
    banco.deletePromessas.delete("c-del-err");
    await act(async () => {
      await hook.deleteCoupon("c-del-err");
    });
    expect(banco.apagar).toHaveBeenCalledTimes(2);
  });
});
