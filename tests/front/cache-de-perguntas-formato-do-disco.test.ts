// @vitest-environment jsdom
//
// Cache de perguntas por produto (`src/lib/cache-de-perguntas.ts`):
// o disco (`localStorage`) pode guardar lixo de versão antiga, extensão ou
// edição manual (ex.: `"[{}]"` derrubaria `ProductQA.tsx` ao acessar
// `q.answers.length`). Formato inválido vale como "sem cache", remove a chave
// corrompida e devolve `null` sem poluir a memória.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  esquecerPerguntasGuardadas,
  getQuestionsCache,
  updateQuestionsCache,
} from "@/lib/cache-de-perguntas";
import { PREFIXO_DE_PERGUNTAS } from "@/lib/copias-por-produto";

const chavePub = (produto: string) => `${PREFIXO_DE_PERGUNTAS}${produto}:pub`;

const perguntaValida = (overrides: Record<string, unknown> = {}) => ({
  id: "q-1",
  productId: "p1",
  customerName: "Maria S.",
  question: "Tem garantia?",
  createdAt: "2026-12-01T10:00:00Z",
  answers: [
    {
      id: "a-1",
      questionId: "q-1",
      answer: "Sim, 90 dias.",
      createdAt: "2026-12-01T11:00:00Z",
    },
  ],
  ...overrides,
});

beforeEach(() => {
  localStorage.clear();
  esquecerPerguntasGuardadas();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("cache de perguntas — validação do formato lido do disco", () => {
  it.each([
    ["objeto solto", "{}"],
    ["texto", '"abc"'],
    ["número", "123"],
    ["nulo", "null"],
    ["lista com nulo", "[null]"],
    ["lista com objeto vazio", "[{}]"],
    ["id não é string", JSON.stringify([perguntaValida({ id: 42 })])],
    [
      "question não é string",
      JSON.stringify([perguntaValida({ question: null })]),
    ],
    [
      "customerName não é string nem nulo/ausente",
      JSON.stringify([perguntaValida({ customerName: 123 })]),
    ],
    [
      "answers não é lista",
      JSON.stringify([perguntaValida({ answers: "nenhuma" })]),
    ],
    [
      "item de answers não é objeto",
      JSON.stringify([perguntaValida({ answers: [null] })]),
    ],
    [
      "item de answers é objeto vazio",
      JSON.stringify([perguntaValida({ answers: [{}] })]),
    ],
    [
      "answer dentro de answers não é string",
      JSON.stringify([
        perguntaValida({ answers: [{ id: "a-1", answer: 999 }] }),
      ]),
    ],
  ])(
    "formato ruim (%s): devolve null, apaga a chave e não grava em memória",
    (_nome, bruto) => {
      const chave = chavePub("p1");
      localStorage.setItem(chave, bruto);

      expect(getQuestionsCache("p1", undefined)).toBeNull();
      expect(localStorage.getItem(chave)).toBeNull();
      expect(getQuestionsCache("p1", undefined)).toBeNull();
    },
  );

  it("lista vazia válida é cache (devolve [], não null)", () => {
    const chave = chavePub("p1");
    localStorage.setItem(chave, "[]");

    expect(getQuestionsCache("p1", undefined)).toEqual([]);
    expect(localStorage.getItem(chave)).toBe("[]");
  });

  it("aceita pergunta válida com customerName string, null ou omitido", () => {
    localStorage.setItem(
      chavePub("p-str"),
      JSON.stringify([perguntaValida({ customerName: "Ana" })]),
    );
    localStorage.setItem(
      chavePub("p-null"),
      JSON.stringify([perguntaValida({ customerName: null })]),
    );
    const semNome = { ...perguntaValida(), customerName: undefined };
    localStorage.setItem(chavePub("p-undef"), JSON.stringify([semNome]));

    expect(getQuestionsCache("p-str", undefined)).toHaveLength(1);
    expect(getQuestionsCache("p-null", undefined)).toHaveLength(1);
    expect(getQuestionsCache("p-undef", undefined)).toHaveLength(1);
  });

  it("JSON quebrado devolve null, registra o erro e não lança", () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(chavePub("p-json"), "{quebrado");

    expect(getQuestionsCache("p-json", undefined)).toBeNull();
    expect(erro).toHaveBeenCalledTimes(1);
  });

  it("não mistura chave pública com chave autenticada da conta", () => {
    updateQuestionsCache("p1", "user-1", [perguntaValida() as never]);
    expect(getQuestionsCache("p1", undefined)).toBeNull();
    expect(getQuestionsCache("p1", "user-1")).toHaveLength(1);
  });
});
