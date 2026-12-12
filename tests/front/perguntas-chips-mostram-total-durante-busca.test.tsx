// @vitest-environment jsdom
//
// Lote 357 (2): os chips de Perguntas (`Pendentes` e `Todas`) mostram totais
// da loja (`getQAStats`), que não mudam com a busca. Durante uma busca ativa,
// ambos devem se qualificar com "(total)" no mesmo padrão de Avaliações.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const estado = {
    stats: { status: "ok", total: 6, pending: 2, answered: 4, rate: 67 } as
      | {
          status: "ok";
          total: number;
          pending: number;
          answered: number;
          rate: number;
        }
      | { status: "error"; total: 0; pending: 0; answered: 0; rate: 0 },
  };
  const getAllQuestions = vi.fn(async (..._args: unknown[]) => ({
    questions: [],
    total: 0,
  }));
  const getQAStats = vi.fn(async () => estado.stats);
  return { estado, getAllQuestions, getQAStats };
});

vi.mock("@/hooks/useQuestions", () => ({
  useQuestions: () => ({
    questions: [],
    loading: false,
    getQuestionsByProduct: vi.fn(),
    getAllQuestions: h.getAllQuestions,
    addQuestion: vi.fn(),
    addAnswer: vi.fn(),
    deleteQuestion: vi.fn(),
    subscribeToQuestions: () => () => {},
    getQAStats: h.getQAStats,
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("AdminQAView — chips mostram '(total)' durante a busca", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const armazem = new Map<string, string>();

  beforeEach(() => {
    h.estado.stats = {
      status: "ok",
      total: 6,
      pending: 2,
      answered: 4,
      rate: 67,
    };
    h.getAllQuestions.mockClear();
    h.getQAStats.mockClear();
    armazem.clear();
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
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
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montar() {
    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await act(async () => {
      await esperar();
    });
  }

  const norm = (t: string | null | undefined) =>
    (t ?? "").replace(/\s+/g, " ").trim();
  const textosDosChips = () => {
    const grupo = hospedeiro.querySelector(
      '[role="group"][aria-label="Filtrar perguntas"]',
    );
    expect(grupo).not.toBeNull();
    return Array.from(grupo!.querySelectorAll("button")).map((b) =>
      norm(b.textContent),
    );
  };

  it("sem busca: chips mostram os números sem '(total)'", async () => {
    await montar();
    expect(textosDosChips()).toEqual(["Pendentes 2", "Todas 6"]);
  });

  it("busca só com espaços não qualifica os chips com '(total)'", async () => {
    armazem.set("admin_qa_search_query", JSON.stringify("   "));
    await montar();
    expect(textosDosChips()).toEqual(["Pendentes 2", "Todas 6"]);
  });

  it("com busca ativa: chips qualificam ambos os números com '(total)'", async () => {
    armazem.set("admin_qa_search_query", JSON.stringify("caneta"));
    await montar();
    expect(textosDosChips()).toEqual([
      "Pendentes 2 (total)",
      "Todas 6 (total)",
    ]);
  });

  it("quando as estatísticas falham, mantém '—' mesmo com busca ativa (nunca '— (total)')", async () => {
    h.estado.stats = {
      status: "error",
      total: 0,
      pending: 0,
      answered: 0,
      rate: 0,
    };
    armazem.set("admin_qa_search_query", JSON.stringify("caneta"));
    await montar();
    expect(textosDosChips()).toEqual(["Pendentes —", "Todas —"]);
  });
});
