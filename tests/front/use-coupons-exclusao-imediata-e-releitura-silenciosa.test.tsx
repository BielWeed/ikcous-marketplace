// @vitest-environment jsdom
import { useCoupons } from "@/hooks/useCoupons";
import * as cache from "@/utils/admin_cache";
import { AdminCouponsView } from "@/views/admin/AdminCouponsView";
import { type ReactNode, act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resposta = { data: unknown; error: unknown };

function pendente<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (motivo: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

const banco = vi.hoisted(() => ({
  listar: vi.fn<() => Promise<Resposta>>(),
  inserir: vi.fn<() => Promise<Resposta>>(),
  atualizar: vi.fn<() => Promise<Resposta>>(),
  apagar: vi.fn<(id: string) => Promise<Resposta>>(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        order: () => banco.listar(),
      }),
      insert: () => ({
        select: () => ({
          single: () => banco.inserir(),
        }),
      }),
      update: () => ({
        eq: () => ({
          select: () => banco.atualizar(),
        }),
      }),
      delete: () => ({
        eq: (_col: string, id: string) => ({
          select: () => banco.apagar(id),
        }),
      }),
    }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableCoupons: true, formasPagamentoEntrega: ["cash"] },
    isLoaded: true,
    updateConfig: vi.fn(),
    refresh: vi.fn(),
  }),
}));
vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const cupomA = {
  id: "c-a",
  code: "ALFA10",
  type: "percentage",
  value: 10,
  usage_count: 0,
  active: true,
  alcance: "codigo",
};

const cupomB = {
  id: "c-b",
  code: "BETA20",
  type: "fixed",
  value: 20,
  usage_count: 1,
  active: true,
  alcance: "codigo",
};

describe("useCoupons — remoção imediata de cartão zumbi, cache e releitura silenciosa (Achado #5)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let hook: ReturnType<typeof useCoupons>;

  function Sonda() {
    const estado = useCoupons(true);
    useEffect(() => {
      hook = estado;
    });
    return null;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: false,
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    cache.limparCachesDeAdmin();
    banco.listar
      .mockReset()
      .mockResolvedValue({ data: [cupomA, cupomB], error: null });
    banco.inserir.mockReset().mockResolvedValue({
      data: {
        id: "c-novo",
        code: "NOVO15",
        type: "percentage",
        value: 15,
        usage_count: 0,
        active: true,
        alcance: "codigo",
      },
      error: null,
    });
    banco.atualizar
      .mockReset()
      .mockResolvedValue({ data: [{ id: "c-a" }], error: null });
    banco.apagar.mockReset().mockImplementation(async (id: string) => ({
      data: [{ id }],
      error: null,
    }));

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    cache.limparCachesDeAdmin();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function montarSonda() {
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  it("deleteCoupon remove imediatamente da lista e do cache antes da releitura e não ressuscita ao remontar", async () => {
    const releitura = pendente<Resposta>();
    banco.listar
      .mockResolvedValueOnce({ data: [cupomA, cupomB], error: null })
      .mockReturnValueOnce(releitura.promessa)
      .mockReturnValueOnce(new Promise(() => {}));

    await montarSonda();
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-a", "c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-a", "c-b"]);

    await act(async () => {
      await hook.deleteCoupon("c-a");
    });

    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Cupom removido");
    // Mesmo com a releitura ainda pendurada, o cupom já sumiu da tela e do cache.
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-b"]);

    // Desmonta e remonta enquanto a rede de listagem está parada: o cupom NÃO ressuscita.
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    await montarSonda();
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-b"]);

    // Concluir a releitura velha com o cupom antigo também não contamina a nova montagem.
    await act(async () => {
      releitura.resolver({ data: [cupomA, cupomB], error: null });
    });
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-b"]);
  });

  it("falha na releitura silenciosa pós-exclusão não mostra toast vermelho nem banner erroDaListagem", async () => {
    banco.listar
      .mockResolvedValueOnce({ data: [cupomA, cupomB], error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "PGRST000", message: "instabilidade momentânea" },
      });

    await montarSonda();

    await act(async () => {
      await hook.deleteCoupon("c-a");
    });
    await act(async () => {});

    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Cupom removido");
    expect(toast.error).not.toHaveBeenCalled();
    expect(hook.erroDaListagem).toBeNull();
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-b"]);
  });

  it("AdminCouponsView com useCoupons real remove o cartão na hora e não deixa lixeira zumbi para 2º clique", async () => {
    const releitura = pendente<Resposta>();
    banco.listar
      .mockResolvedValueOnce({ data: [cupomA, cupomB], error: null })
      .mockReturnValueOnce(releitura.promessa);

    await act(async () => {
      raiz.render(<AdminCouponsView active onNavigate={vi.fn()} />);
    });

    const lixeiraA = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Excluir cupom ALFA10"]',
    );
    expect(lixeiraA).not.toBeNull();

    await act(async () => {
      lixeiraA!.click();
    });
    const confirmar = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Excluir cupom",
    );
    expect(confirmar).toBeDefined();

    await act(async () => {
      confirmar!.click();
    });

    // Cartão sumiu imediatamente sem aguardar a releitura de bastidor.
    expect(
      hospedeiro.querySelector('button[aria-label="Excluir cupom ALFA10"]'),
    ).toBeNull();
    expect(
      hospedeiro.querySelector('button[aria-label="Excluir cupom BETA20"]'),
    ).not.toBeNull();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Cupom removido");

    // Releitura falha depois: nenhum toast vermelho nem banner [role="alert"].
    await act(async () => {
      releitura.rejeitar(new Error("falha de bastidor"));
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(banco.apagar).toHaveBeenCalledTimes(1);
  });

  it("limparCachesDeAdmin durante deleteCoupon impede poluir o cache da nova sessão", async () => {
    const exclusao = pendente<Resposta>();
    banco.apagar.mockReturnValueOnce(exclusao.promessa);

    await montarSonda();
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-a", "c-b"]);

    let promessaDelete!: Promise<void>;
    await act(async () => {
      promessaDelete = hook.deleteCoupon("c-a");
    });

    // Troca de sessão enquanto o DELETE está em voo e nova sessão já populou seu próprio cache.
    cache.limparCachesDeAdmin();
    const cacheDaNovaSessao = [
      {
        id: "c-a",
        code: "OUTRA_LOJA",
        type: "percentage",
        value: 5,
        usageCount: 0,
        active: true,
      },
    ];
    cache.setCachedCouponsData(cacheDaNovaSessao);
    const leiturasAntes = banco.listar.mock.calls.length;

    await act(async () => {
      exclusao.resolver({ data: [{ id: "c-a" }], error: null });
      await promessaDelete;
    });

    // O cache da nova sessão NÃO foi filtrado nem sobrescrito pela sessão anterior.
    expect(cache.cachedCouponsData).toEqual(cacheDaNovaSessao);
    // Nem disparou releitura da sessão anterior.
    expect(banco.listar).toHaveBeenCalledTimes(leiturasAntes);
  });

  it("updateCoupon atualiza cache imediatamente e falha na releitura silenciosa não dispara erro", async () => {
    banco.listar
      .mockResolvedValueOnce({ data: [cupomA, cupomB], error: null })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "PGRST000", message: "falha releitura pos update" },
      });

    await montarSonda();

    await act(async () => {
      await hook.updateCoupon("c-a", { active: false });
    });
    await act(async () => {});

    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Cupom atualizado");
    expect(toast.error).not.toHaveBeenCalled();
    expect(hook.erroDaListagem).toBeNull();
    expect(hook.coupons.find((c) => c.id === "c-a")?.active).toBe(false);
    expect(cache.cachedCouponsData?.find((c) => c.id === "c-a")?.active).toBe(
      false,
    );
  });

  it("addCoupon atualiza lista e cache imediatamente sem ligar loading e falha na releitura silenciosa não dispara erro", async () => {
    const releitura = pendente<Resposta>();
    banco.listar
      .mockResolvedValueOnce({ data: [cupomA], error: null })
      .mockReturnValueOnce(releitura.promessa);

    await montarSonda();

    await act(async () => {
      await hook.addCoupon({
        code: "NOVO15",
        type: "percentage",
        value: 15,
        active: true,
      });
    });

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Cupom criado com sucesso",
    );
    expect(hook.loading).toBe(false);
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-novo", "c-a"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual([
      "c-novo",
      "c-a",
    ]);

    await act(async () => {
      releitura.resolver({
        data: null,
        error: { code: "PGRST000", message: "falha releitura pos insert" },
      });
    });

    expect(toast.error).not.toHaveBeenCalled();
    expect(hook.erroDaListagem).toBeNull();
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-novo", "c-a"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual([
      "c-novo",
      "c-a",
    ]);
  });

  it("controle: delete com 0 linhas ou 23503 mantém lista e cache intactos", async () => {
    await montarSonda();
    banco.apagar.mockResolvedValueOnce({ data: [], error: null });

    await act(async () => {
      await expect(hook.deleteCoupon("c-a")).rejects.toThrow(
        "Nenhum cupom foi apagado.",
      );
    });
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-a", "c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-a", "c-b"]);

    const erroFk = { code: "23503", message: "foreign key constraint" };
    banco.apagar.mockResolvedValueOnce({ data: null, error: erroFk });
    await act(async () => {
      await expect(hook.deleteCoupon("c-b")).rejects.toBe(erroFk);
    });
    expect(hook.coupons.map((c) => c.id)).toEqual(["c-a", "c-b"]);
    expect(cache.cachedCouponsData?.map((c) => c.id)).toEqual(["c-a", "c-b"]);
  });
});
