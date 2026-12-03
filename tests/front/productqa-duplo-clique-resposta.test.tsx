import type { Answer, Question } from "@/hooks/useQuestions";
// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// @ts-expect-error flag de teste interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const addQuestion = vi.fn();
const addAnswer = vi.fn();
const getQuestionsByProduct = vi.fn();
const subscribeToQuestions = vi.fn(() => () => {});

const estadoHook = vi.hoisted(() => ({
  questions: [] as Question[],
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "staff-1" },
    profile: { full_name: "Equipe Loja" },
    isAdmin: true,
  }),
}));

vi.mock("@/hooks/useQuestions", () => ({
  useQuestions: () => ({
    questions: estadoHook.questions,
    loading: false,
    error: null,
    getQuestionsByProduct,
    addQuestion,
    addAnswer,
    subscribeToQuestions,
  }),
}));

function pendente<T>() {
  let resolver!: (resultado: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

describe("ProductQA — trava sincrona de duplo clique ao responder", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let ProductQA: typeof import("@/components/ui/custom/ProductQA").ProductQA;

  beforeAll(async () => {
    ({ ProductQA } = await import("@/components/ui/custom/ProductQA"));
  }, 15000);

  beforeEach(async () => {
    addQuestion.mockReset();
    addAnswer.mockReset();
    getQuestionsByProduct.mockReset();
    estadoHook.questions = [
      {
        id: "q-1",
        userId: "cliente-1",
        productId: "prod-1",
        customerName: "Cliente",
        question: "Tem tamanho M?",
        createdAt: "2026-10-01T09:00:00Z",
        answers: [],
      },
    ];
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<ProductQA productId="prod-1" />);
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  function abrirEditor() {
    const botaoResponder = Array.from(
      hospedeiro.querySelectorAll("button"),
    ).find((b) => b.textContent?.includes("Responder Pergunta"));
    expect(botaoResponder).toBeDefined();
    act(() => {
      botaoResponder?.click();
    });
    const textarea = document.getElementById(
      "qa-reply-q-1",
    ) as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(textarea, "Temos sim!");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function botaoEnviarResposta() {
    return hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Enviar resposta"]',
    );
  }

  it("duplo clique sincrono dispara addAnswer uma vez e desabilita botao com aria-busy", async () => {
    const envio = pendente<boolean>();
    addAnswer.mockReturnValue(envio.promessa);

    abrirEditor();
    const botao = botaoEnviarResposta();
    expect(botao).not.toBeNull();

    // Dois cliques sincronos no mesmo bloco act (antes de re-renderizar disabled)
    act(() => {
      botao?.click();
      botao?.click();
    });

    expect(addAnswer).toHaveBeenCalledTimes(1);
    expect(botao?.disabled).toBe(true);
    expect(botao?.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      envio.resolver(true);
    });

    expect(document.getElementById("qa-reply-q-1")).toBeNull();
  });

  it("armadilha do conflito: return antecipado de edicao.conflito NAO prende a trava", async () => {
    // 1. Primeiro envio sofre conflito
    addAnswer.mockImplementationOnce(
      async (_dados: unknown, opcoes?: { onConflict?: () => void }) => {
        opcoes?.onConflict?.();
        return false;
      },
    );

    abrirEditor();
    await act(async () => {
      botaoEnviarResposta()?.click();
    });

    // Alerta de conflito esta visivel e editor segue aberto
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Outra resposta foi salva",
    );
    expect(botaoEnviarResposta()?.disabled).toBe(false);
    expect(botaoEnviarResposta()?.getAttribute("aria-busy")).toBe("false");

    // 2. Segundo clique com releitura ainda nao trazendo resposta nova -> cai no return antecipado
    getQuestionsByProduct.mockClear();
    await act(async () => {
      botaoEnviarResposta()?.click();
    });
    expect(getQuestionsByProduct).toHaveBeenCalledTimes(1);
    expect(addAnswer).toHaveBeenCalledTimes(1);
    // Critico: a trava NAO pode ter vazado presa!
    expect(botaoEnviarResposta()?.disabled).toBe(false);
    expect(botaoEnviarResposta()?.getAttribute("aria-busy")).toBe("false");

    // 3. Releitura traz resposta nova -> proximo clique envia normalmente
    const novaResposta: Answer = {
      id: "ans-outra",
      questionId: "q-1",
      userId: "staff-2",
      answer: "Resposta de outro atendente",
      createdAt: "2026-10-01T09:05:00Z",
    };
    estadoHook.questions = [
      {
        ...estadoHook.questions[0],
        answers: [novaResposta],
      },
    ];
    await act(async () => {
      raiz.render(<ProductQA productId="prod-1" />);
    });

    const envio2 = pendente<boolean>();
    addAnswer.mockReturnValueOnce(envio2.promessa);

    const botaoSalvar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Salvar edição"]',
    );
    expect(botaoSalvar).not.toBeNull();
    expect(botaoSalvar?.disabled).toBe(false);

    act(() => {
      botaoSalvar?.click();
    });
    expect(addAnswer).toHaveBeenCalledTimes(2);
    expect(botaoSalvar?.disabled).toBe(true);
    expect(botaoSalvar?.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      envio2.resolver(true);
    });
  });

  it("falha/rejeicao de addAnswer libera a trava via finally", async () => {
    const spyErro = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const envio = pendente<boolean>();
      addAnswer.mockReturnValueOnce(envio.promessa);

      abrirEditor();
      act(() => {
        botaoEnviarResposta()?.click();
      });
      expect(botaoEnviarResposta()?.disabled).toBe(true);

      await act(async () => {
        envio.rejeitar(new Error("falha de rede"));
      });

      expect(botaoEnviarResposta()?.disabled).toBe(false);
      expect(botaoEnviarResposta()?.getAttribute("aria-busy")).toBe("false");
    } finally {
      spyErro.mockRestore();
    }
  });
});
