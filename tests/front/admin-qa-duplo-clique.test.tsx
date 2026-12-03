// @vitest-environment jsdom
// Regressão: duplo clique síncrono e fechamento no mesmo frame em AdminQAView.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  offline: false,
  estado: {
    stats: {
      status: "ok",
      total: 1,
      pending: 1,
      answered: 0,
      rate: 0,
    } as unknown,
    perguntas: [] as unknown[],
  },
  addAnswer: vi.fn(),
  ultimoAoPublicar: null as (() => unknown) | null,
}));

vi.mock("@/hooks/useQuestions", () => ({
  useQuestions: () => ({
    questions: h.estado.perguntas,
    loading: false,
    erroDaListagemAdmin: false,
    getQuestionsByProduct: vi.fn(),
    getAllQuestions: () =>
      Promise.resolve({
        questions: h.estado.perguntas,
        total: h.estado.perguntas.length,
      }),
    addQuestion: vi.fn(),
    addAnswer: h.addAnswer,
    deleteQuestion: vi.fn(),
    subscribeToQuestions: () => () => {},
    getQAStats: async () => h.estado.stats,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => h.offline,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock(
  "@/components/admin/atendimento/FolhaDeResposta",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@/components/admin/atendimento/FolhaDeResposta")
      >();
    return {
      FolhaDeResposta: (
        props: Parameters<typeof original.FolhaDeResposta>[0],
      ) => {
        h.ultimoAoPublicar = props.aoPublicar;
        return <original.FolhaDeResposta {...props} />;
      },
    };
  },
);

import { toast } from "sonner";

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pergunta(resposta?: string) {
  return {
    id: "q-1",
    userId: "cliente-1",
    productId: "prod-1",
    productName: "Produto de Teste",
    customerName: "Maria Teste",
    question: "Vocês enviam para o interior?",
    createdAt: new Date("2026-08-20T10:00:00Z").toISOString(),
    answers: resposta
      ? [
          {
            id: "r-1",
            questionId: "q-1",
            answer: resposta,
            createdAt: new Date("2026-08-21T10:00:00Z").toISOString(),
          },
        ]
      : [],
  };
}

describe("AdminQAView — duplo clique e fechamento no mesmo frame", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    h.offline = false;
    h.ultimoAoPublicar = null;
    h.estado.stats = {
      status: "ok",
      total: 1,
      pending: 1,
      answered: 0,
      rate: 0,
    };
    h.estado.perguntas = [pergunta()];

    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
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
      setItem: (chave: string, valor: string) => armazem.set(chave, valor),
      removeItem: (chave: string) => armazem.delete(chave),
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AdminQAView } = await import("@/views/admin/AdminQAView");
    await act(async () => {
      raiz.render(<AdminQAView onNavigate={() => {}} active={true} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function botao(rotulo: RegExp) {
    const achado = Array.from(document.body.querySelectorAll("button")).find(
      (b) => rotulo.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
    );
    if (!achado) throw new Error(`Botão ausente: ${rotulo}`);
    return achado as HTMLButtonElement;
  }

  function campo() {
    const el = document.getElementById(
      "merchant-answer",
    ) as HTMLTextAreaElement | null;
    if (!el) throw new Error("Campo de resposta ausente");
    return el;
  }

  async function digitar(texto: string) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campo(), texto);
      campo().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("duplo clique síncrono no mesmo act em Publicar resposta dispara apenas 1 addAnswer", async () => {
    let concluir!: (ok: boolean) => void;
    h.addAnswer.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          concluir = resolve;
        }),
    );
    await montar();
    await act(async () => {
      botao(/^Responder a Maria/).click();
    });
    await digitar("Resposta única");

    const publicar = botao(/Publicar resposta/);
    await act(async () => {
      publicar.click();
      publicar.click();
    });

    expect(h.addAnswer).toHaveBeenCalledTimes(1);

    await act(async () => concluir(true));
    expect(document.getElementById("merchant-answer")).toBeNull();
  });

  it("handleCloseDialog no mesmo frame do envio não fecha a folha nem abre descarte", async () => {
    let concluir!: (ok: boolean) => void;
    h.addAnswer.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          concluir = resolve;
        }),
    );
    // Caso em que isDirty === false (resposta pré-preenchida): antes do conserto,
    // handleCloseDialog fechava a folha imediatamente no mesmo frame!
    h.estado.perguntas = [pergunta("Resposta pronta")];
    await montar();
    await act(async () => {
      botao(/^Editar resposta a Maria/).click();
    });

    const publicar = botao(/Publicar resposta/);
    const descartar = botao(/^Descartar$/);
    await act(async () => {
      publicar.click();
      descartar.click();
    });

    expect(h.addAnswer).toHaveBeenCalledTimes(1);
    expect(document.getElementById("merchant-answer")).not.toBeNull();
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();

    await act(async () => concluir(true));
    expect(document.getElementById("merchant-answer")).toBeNull();
  });

  it("early returns (vazio, offline, aviso de outro aparelho) não prendem o Set", async () => {
    h.addAnswer.mockResolvedValue(true);
    await montar();
    await act(async () => {
      botao(/^Responder a Maria/).click();
    });

    // 1. Vazio / só espaços
    await digitar("   ");
    await act(async () => {
      h.ultimoAoPublicar?.();
    });
    expect(toast.error).toHaveBeenCalledWith("A resposta não pode ser vazia.");
    expect(h.addAnswer).not.toHaveBeenCalled();

    // 2. Offline
    h.offline = true;
    await montar();
    await digitar("Texto offline");
    await act(async () => {
      h.ultimoAoPublicar?.();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Você está offline",
      expect.anything(),
    );
    expect(h.addAnswer).not.toHaveBeenCalled();

    // Volta online
    h.offline = false;
    // 3. Aviso de mudança em outro aparelho (exige 2º clique deliberado)
    h.estado.perguntas = [pergunta("Resposta de outro aparelho")];
    await montar();

    await act(async () => {
      botao(/Publicar resposta/).click();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Esta pergunta mudou em outro aparelho.",
      expect.anything(),
    );
    expect(h.addAnswer).not.toHaveBeenCalled();

    // 2º clique deliberado envia normalmente (Set não ficou preso por nenhum dos early returns)
    await act(async () => {
      botao(/Publicar resposta/).click();
    });
    expect(h.addAnswer).toHaveBeenCalledTimes(1);
  });

  it("após falha ou rejeição no finally permite nova tentativa", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.addAnswer
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error("Erro inesperado"))
      .mockResolvedValueOnce(true);

    await montar();
    await act(async () => {
      botao(/^Responder a Maria/).click();
    });
    await digitar("Resposta com retry");

    await act(async () => {
      botao(/Publicar resposta/).click();
    });
    expect(h.addAnswer).toHaveBeenCalledTimes(1);
    expect(document.getElementById("merchant-answer")).not.toBeNull();

    await act(async () => {
      botao(/Publicar resposta/).click();
    });
    expect(h.addAnswer).toHaveBeenCalledTimes(2);
    expect(document.getElementById("merchant-answer")).not.toBeNull();

    await act(async () => {
      botao(/Publicar resposta/).click();
    });
    expect(h.addAnswer).toHaveBeenCalledTimes(3);
    expect(document.getElementById("merchant-answer")).toBeNull();
  });
});
