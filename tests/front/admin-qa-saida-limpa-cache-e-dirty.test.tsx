// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const estado = {
    perguntas: [] as unknown[],
    getQAStatsImpl: async (): Promise<unknown> => ({
      status: "ok",
      total: 1,
      pending: 1,
      answered: 0,
      rate: 0,
    }),
  };

  function getQAStats() {
    return estado.getQAStatsImpl();
  }

  function getAllQuestions() {
    return Promise.resolve({
      questions: estado.perguntas,
      total: estado.perguntas.length,
    });
  }

  function subscribeToQuestions() {
    return () => {};
  }

  return { estado, getQAStats, getAllQuestions, subscribeToQuestions };
});

vi.mock("@/hooks/useQuestions", () => ({
  useQuestions: () => ({
    questions: h.estado.perguntas,
    loading: false,
    getQuestionsByProduct: vi.fn(),
    getAllQuestions: h.getAllQuestions,
    addQuestion: vi.fn(),
    addAnswer: vi.fn(),
    deleteQuestion: vi.fn(),
    subscribeToQuestions: h.subscribeToQuestions,
    getQAStats: h.getQAStats,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(), info: vi.fn() },
}));

import { avancarGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function diferida<T>() {
  let resolve!: (valor: T) => void;
  let reject!: (erro: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("AdminQAView — limpeza de cache de stats, geração em voo e unmount dirty (L19b-1)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    avancarGeracaoDosCachesDeAdmin();
    h.estado.perguntas = [
      {
        id: "q-1",
        userId: "cliente-1",
        productId: "prod-1",
        productName: "Produto Teste",
        customerName: "Maria Teste",
        question: "Vocês entregam hoje?",
        createdAt: new Date("2026-08-20T10:00:00Z").toISOString(),
        answers: [],
      },
    ];
    h.estado.getQAStatsImpl = async () => ({
      status: "ok",
      total: 1,
      pending: 1,
      answered: 0,
      rate: 0,
    });

    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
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
    avancarGeracaoDosCachesDeAdmin();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const esperarTick = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  const texto = () => (hospedeiro.textContent ?? "").replace(/\s+/g, " ");

  it("avancarGeracaoDosCachesDeAdmin limpa cachedQAStats para a próxima sessão não herdar números antigos", async () => {
    h.estado.getQAStatsImpl = async () => ({
      status: "ok",
      total: 12,
      pending: 7,
      answered: 5,
      rate: 42,
    });
    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await esperarTick();

    expect(texto()).toContain("5 de 12");
    expect(texto()).toContain("Pendentes 7");

    // Desmonta e simula logout/troca de conta avançando geração dos caches admin.
    await act(async () => {
      raiz.unmount();
    });
    avancarGeracaoDosCachesDeAdmin();

    // Próxima montagem ainda aguardando stats da nova conta: NÃO pode nascer com 5 de 12 / 7.
    const pendente = diferida<unknown>();
    h.estado.getQAStatsImpl = () => pendente.promise;
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await esperarTick();

    expect(texto()).not.toContain("5 de 12");
    expect(texto()).not.toContain("Pendentes 7");
  });

  it("fetchStats em voo que resolve ok após avancarGeracaoDosCachesDeAdmin é descartado e não repovoa o cache", async () => {
    const primeira = diferida<unknown>();
    h.estado.getQAStatsImpl = () => primeira.promise;
    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await esperarTick();

    // Troca de sessão enquanto a leitura anterior ainda está em voo.
    avancarGeracaoDosCachesDeAdmin();

    await act(async () => {
      primeira.resolve({
        status: "ok",
        total: 50,
        pending: 25,
        answered: 25,
        rate: 50,
      });
      await Promise.resolve();
    });
    await esperarTick();

    expect(texto()).not.toContain("25 de 50");
    expect(texto()).not.toContain("Pendentes 25");

    // Remontagem seguinte com consulta pendente confirma que cachedQAStats não foi repovoado.
    await act(async () => {
      raiz.unmount();
    });
    const segunda = diferida<unknown>();
    h.estado.getQAStatsImpl = () => segunda.promise;
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await esperarTick();

    expect(texto()).not.toContain("25 de 50");
    expect(texto()).not.toContain("Pendentes 25");
  });

  it("fetchStats em voo que rejeita (catch) ou devolve status error após troca de geração não liga statsUnavailable", async () => {
    const erroSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consultaRejeitada = diferida<unknown>();
    h.estado.getQAStatsImpl = () => consultaRejeitada.promise;

    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await esperarTick();

    avancarGeracaoDosCachesDeAdmin();

    await act(async () => {
      consultaRejeitada.reject(new Error("401 sessão encerrada"));
      await Promise.resolve();
    });
    await esperarTick();

    expect(texto()).not.toContain("Erro ao atualizar");
    expect(texto()).not.toContain("— respondidas");
    expect(erroSpy).not.toHaveBeenCalled();

    // Também cobre retorno { status: "error" } da geração antiga.
    await act(async () => {
      raiz.unmount();
    });
    const consultaErro = diferida<unknown>();
    h.estado.getQAStatsImpl = () => consultaErro.promise;
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await esperarTick();

    avancarGeracaoDosCachesDeAdmin();

    await act(async () => {
      consultaErro.resolve({ status: "error", error: new Error("RLS negada") });
      await Promise.resolve();
    });
    await esperarTick();

    expect(texto()).not.toContain("Erro ao atualizar");
    expect(texto()).not.toContain("— respondidas");
    expect(erroSpy).not.toHaveBeenCalled();
  });

  it("unmount com texto digitado na folha chama onSetDirty(false) via ref", async () => {
    const onSetDirty = vi.fn();
    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(
        <AdminQAView
          onNavigate={() => {}}
          active={true}
          onSetDirty={onSetDirty}
        />,
      );
    });
    await esperarTick();

    const responder = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Responder",
    );
    expect(responder).toBeTruthy();
    await act(async () => {
      responder?.click();
    });

    const campo = document.getElementById(
      "merchant-answer",
    ) as HTMLTextAreaElement | null;
    expect(campo).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, "Rascunho não salvo");
      campo?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(true);

    // Desmonta diretamente com a folha ainda aberta e suja.
    await act(async () => {
      raiz.unmount();
    });
    expect(onSetDirty).toHaveBeenLastCalledWith(false);
  });

  it("troca de referência da prop onSetDirty enquanto há rascunho não dispara false espúrio e desmonta limpando a referência mais recente", async () => {
    const onSetDirty1 = vi.fn();
    const onSetDirty2 = vi.fn();
    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(
        <AdminQAView
          onNavigate={() => {}}
          active={true}
          onSetDirty={onSetDirty1}
        />,
      );
    });
    await esperarTick();

    const responder = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Responder",
    );
    await act(async () => {
      responder?.click();
    });

    const campo = document.getElementById(
      "merchant-answer",
    ) as HTMLTextAreaElement | null;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo, "Resposta em andamento");
      campo?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onSetDirty1).toHaveBeenLastCalledWith(true);
    onSetDirty1.mockClear();

    // Pai re-renderiza passando uma nova identidade de onSetDirty.
    await act(async () => {
      raiz.render(
        <AdminQAView
          onNavigate={() => {}}
          active={true}
          onSetDirty={onSetDirty2}
        />,
      );
    });
    await esperarTick();

    expect(onSetDirty1).not.toHaveBeenCalled();
    expect(onSetDirty2).toHaveBeenCalledWith(true);
    expect(onSetDirty2).not.toHaveBeenCalledWith(false);

    await act(async () => {
      raiz.unmount();
    });
    expect(onSetDirty2).toHaveBeenLastCalledWith(false);
  });
});
