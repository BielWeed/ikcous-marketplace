// @vitest-environment jsdom
//
// Painel > Avaliações:
//  - Chave geral (#enable-reviews-switch): trava síncrona por ref evita duas
//    chamadas em voo a `updateConfig` quando há duplo clique no mesmo lote.
//  - Campo de resposta: `scrollRespostaTimerRef` cancela timer anterior em
//    novo foco, cancela ao fechar resposta e no unmount, e checa `isConnected`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  config: { enableReviews: true },
  updateConfig: vi.fn(),
  addMerchantReply: vi.fn().mockResolvedValue(true),
  getAllReviews: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  reviews: [
    {
      id: "r-1",
      customerName: "Ana Teste",
      productName: "Produto A",
      rating: 5,
      comment: "Ótimo",
      verified: false,
      status: "publicada",
      helpful: 0,
      createdAt: "2026-08-01T10:00:00.000Z",
      merchantReply: null as string | null,
    },
  ],
}));

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    adminReviews: h.reviews,
    loading: false,
    erroDaListagemAdmin: null,
    getAllReviews: h.getAllReviews,
    deleteReview: vi.fn().mockResolvedValue(true),
    aprovarReview: vi.fn().mockResolvedValue(true),
    addMerchantReply: h.addMerchantReply,
    subscribeToReviews: vi.fn().mockReturnValue(() => {}),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: h.config,
    isLoaded: true,
    updateConfig: h.updateConfig,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => Promise.resolve({ count: 0, error: null })),
        or: vi.fn(() => Promise.resolve({ count: 0, error: null })),
      })),
    })),
  },
}));
vi.mock("sonner", () => ({ toast: h.toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("AdminReviewsView — trava síncrona na chave e cleanup do scrollRespostaTimerRef", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let scrollOriginal: PropertyDescriptor | undefined;
  let scrollIntoViewMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    h.config = { enableReviews: true };
    h.updateConfig.mockReset();
    h.addMerchantReply.mockReset().mockResolvedValue(true);
    h.getAllReviews.mockReset().mockResolvedValue({
      reviews: h.reviews,
      total: 1,
      globalVerifiedCount: 0,
      globalRepliedCount: 0,
      globalTotal: 1,
      globalAverageRating: 5,
      globaisDisponiveis: true,
    });

    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => armazem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        armazem.set(k, v);
      },
      removeItem: (k: string) => {
        armazem.delete(k);
      },
    });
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

    scrollOriginal = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoViewMock,
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    if (scrollOriginal) {
      Object.defineProperty(
        HTMLElement.prototype,
        "scrollIntoView",
        scrollOriginal,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
    vi.unstubAllGlobals();
  });

  async function montar(active = true) {
    const { AdminReviewsView } = await import("@/views/admin/AdminReviewsView");
    await act(async () => {
      raiz.render(<AdminReviewsView active={active} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  const chave = () =>
    hospedeiro.querySelector<HTMLButtonElement>("#enable-reviews-switch");

  const botaoPorTexto = (texto: string) =>
    Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === texto,
    ) as HTMLButtonElement | undefined;

  it("duplo clique síncrono em #enable-reviews-switch grava UMA vez e solta no finally", async () => {
    let resolver!: (ok: boolean) => void;
    h.updateConfig.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          resolver = resolve;
        }),
    );
    await montar();

    await act(async () => {
      chave()?.click();
      chave()?.click();
    });

    expect(h.updateConfig).toHaveBeenCalledTimes(1);
    expect(h.updateConfig).toHaveBeenCalledWith(
      { enableReviews: false },
      { silentSuccess: true },
    );
    expect(chave()?.disabled).toBe(true);

    await act(async () => {
      resolver(true);
    });
    expect(chave()?.disabled).toBe(false);
    expect(h.toast.success).toHaveBeenCalledTimes(1);
  });

  it("rejeição em updateConfig bloqueia 2o clique síncrono e libera a trava no finally para nova tentativa", async () => {
    const erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      let rejeitar!: (erro: Error) => void;
      h.updateConfig.mockImplementationOnce(
        () =>
          new Promise<boolean>((_resolve, reject) => {
            rejeitar = reject;
          }),
      );
      await montar();

      await act(async () => {
        chave()?.click();
        chave()?.click();
      });

      expect(h.updateConfig).toHaveBeenCalledTimes(1);
      expect(chave()?.disabled).toBe(true);

      await act(async () => {
        rejeitar(new Error("Falha de rede simulada"));
      });
      expect(chave()?.disabled).toBe(false);
      expect(h.toast.error).toHaveBeenCalledWith(
        "Erro ao atualizar a configuração",
      );

      // Sem `configEmVooRef.current = false` no finally, o clique seguinte seria ignorado.
      h.updateConfig.mockResolvedValueOnce(true);
      await act(async () => {
        chave()?.click();
      });
      expect(h.updateConfig).toHaveBeenCalledTimes(2);
      expect(h.toast.success).toHaveBeenCalledTimes(1);
    } finally {
      erroConsole.mockRestore();
    }
  });

  it("novo onFocus antes de 300ms cancela o timer anterior de scrollIntoView", async () => {
    vi.useFakeTimers();
    await montar();

    await act(async () => {
      botaoPorTexto("Responder")?.click();
    });
    const campo = hospedeiro.querySelector("textarea");
    expect(campo).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    await act(async () => {
      campo!.blur();
      campo!.focus();
    });

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    // Sem clearTimeout, o 1o timer (t=300ms) teria disparado em t=350ms.
    expect(scrollIntoViewMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
  });

  it("fechar resposta (Cancelar) antes de 300ms cancela o timer de scrollIntoView", async () => {
    vi.useFakeTimers();
    await montar();

    await act(async () => {
      botaoPorTexto("Responder")?.click();
    });
    expect(hospedeiro.querySelector("textarea")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(100);
      botaoPorTexto("Cancelar")?.click();
    });
    expect(hospedeiro.querySelector("textarea")).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it("unmount antes de 300ms cancela o timer de scrollIntoView", async () => {
    vi.useFakeTimers();
    await montar();

    await act(async () => {
      botaoPorTexto("Responder")?.click();
    });
    expect(hospedeiro.querySelector("textarea")).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(100);
      raiz.unmount();
    });

    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it("não chama scrollIntoView se o campo for desconectado do DOM antes do timer disparar", async () => {
    vi.useFakeTimers();
    await montar();

    await act(async () => {
      botaoPorTexto("Responder")?.click();
    });
    const campo = hospedeiro.querySelector("textarea");
    expect(campo).toBeTruthy();

    // Desconecta o campo manualmente sem acionar Cancelar nem unmount
    Object.defineProperty(campo!, "isConnected", {
      configurable: true,
      get: () => false,
    });

    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });
});
