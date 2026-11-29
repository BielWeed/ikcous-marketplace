// @vitest-environment jsdom
import { ProductQA } from "@/components/ui/custom/ProductQA";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  perguntas: vi.fn(),
  sucesso: vi.fn(),
  erro: vi.fn(),
  ouvirAbas: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-ficticio" }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/lib/canal-de-abas", () => ({
  criarCanalDeAbas: () => ({
    addEventListener: h.ouvirAbas,
    removeEventListener: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast: { error: h.erro, success: h.sucesso } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: h.rpc,
    from: (tabela: string) => ({
      select: () =>
        tabela === "questions"
          ? {
              eq: () => ({
                order: () => ({ limit: () => ({ abortSignal: h.perguntas }) }),
              }),
            }
          : {
              in: () => ({
                eq: () => ({
                  eq: () => ({ abortSignal: async () => ({ data: [] }) }),
                }),
              }),
            },
    }),
  },
}));

// @ts-expect-error flag de teste interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const arquivo = {
  id: "resposta-a",
  question_id: "pergunta-a",
  created_at: "2026-11-01T10:00:00.123456+00:00",
  answer: "Resposta que abriu",
};
const salvaNoPainel = {
  ...arquivo,
  created_at: "2026-11-01T10:00:00.123457+00:00",
  answer: "Resposta mais nova do painel",
};

let root: Root;
let host: HTMLDivElement;
let produto = 0;

function lista(respostas: (typeof arquivo)[]) {
  return {
    data: [
      {
        id: "pergunta-a",
        user_id: "cliente-ficticio",
        product_id: `produto-${produto}`,
        question: "Tem em outras cores?",
        created_at: "2026-11-01T09:00:00Z",
        answers: respostas,
      },
    ],
    error: null,
  };
}

function campo() {
  return host.querySelector("textarea")!;
}

async function abrir(texto: string) {
  const botao = [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
  expect(botao).toBeDefined();
  await act(async () => botao!.click());
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(campo(), "Meu rascunho");
    campo().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function enviar(rotulo: string) {
  const botao = host.querySelector<HTMLButtonElement>(
    `button[title="${rotulo}"]`,
  );
  expect(botao).not.toBeNull();
  await act(async () => botao!.click());
}

beforeEach(() => {
  vi.resetAllMocks();
  produto += 1;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

it("não comemora o conflito, mantém o rascunho e só reenvia sobre a resposta exibida", async () => {
  h.perguntas
    .mockResolvedValueOnce(lista([arquivo]))
    .mockResolvedValue(lista([salvaNoPainel]));
  h.rpc
    .mockResolvedValueOnce({ data: false, error: null })
    .mockResolvedValue({ data: true, error: null });
  await act(async () =>
    root.render(<ProductQA productId={`produto-${produto}`} />),
  );
  await abrir("Editar Resposta");
  await enviar("Salvar edição");

  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Outra resposta foi salva enquanto você editava. Confira antes de enviar de novo.",
  );
  expect(campo().value).toBe("Meu rascunho");
  expect(host.textContent).toContain(salvaNoPainel.answer);
  expect(h.sucesso).not.toHaveBeenCalled();
  expect(h.rpc).toHaveBeenCalledExactlyOnceWith("answer_question_if_current", {
    p_question_id: "pergunta-a",
    p_answer: "Meu rascunho",
    p_versao_vista: {
      id: arquivo.id,
      createdAt: arquivo.created_at,
      answer: arquivo.answer,
    },
  });

  await enviar("Salvar edição");
  expect(h.rpc).toHaveBeenLastCalledWith("answer_question_if_current", {
    p_question_id: "pergunta-a",
    p_answer: "Meu rascunho",
    p_versao_vista: {
      id: salvaNoPainel.id,
      createdAt: salvaNoPainel.created_at,
      answer: salvaNoPainel.answer,
    },
  });
  expect(h.sucesso).toHaveBeenCalledExactlyOnceWith("Resposta enviada!");
  expect(campo()).toBeNull();
});

it("envia a ausência de resposta quando abriu a caixa vazia", async () => {
  h.perguntas.mockResolvedValue(lista([]));
  h.rpc.mockResolvedValue({ data: true, error: null });
  await act(async () =>
    root.render(<ProductQA productId={`produto-${produto}`} />),
  );
  await abrir("Responder Pergunta");
  await enviar("Enviar resposta");

  expect(h.rpc).toHaveBeenCalledExactlyOnceWith("answer_question_if_current", {
    p_question_id: "pergunta-a",
    p_answer: "Meu rascunho",
    p_versao_vista: null,
  });
});

it("uma releitura da vitrine durante a edição não troca o que foi visto ao abrir", async () => {
  h.perguntas
    .mockResolvedValueOnce(lista([arquivo]))
    .mockResolvedValue(lista([salvaNoPainel]));
  h.rpc.mockResolvedValue({ data: false, error: null });
  await act(async () =>
    root.render(<ProductQA productId={`produto-${produto}`} />),
  );
  await abrir("Editar Resposta");
  const avisoDeOutraAba = h.ouvirAbas.mock.lastCall?.[1];
  expect(avisoDeOutraAba).toBeTypeOf("function");
  await act(async () => {
    avisoDeOutraAba({
      data: {
        type: "questions_change",
        questionId: "pergunta-a",
      },
    });
  });
  expect(host.textContent).toContain(salvaNoPainel.answer);
  expect(campo().value).toBe("Meu rascunho");
  await enviar("Salvar edição");

  expect(h.rpc).toHaveBeenCalledWith(
    "answer_question_if_current",
    expect.objectContaining({
      p_versao_vista: {
        id: arquivo.id,
        createdAt: arquivo.created_at,
        answer: arquivo.answer,
      },
    }),
  );
});
