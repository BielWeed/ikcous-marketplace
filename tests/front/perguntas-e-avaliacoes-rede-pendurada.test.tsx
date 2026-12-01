import { useQuestions } from "@/hooks/useQuestions";
import { useReviews } from "@/hooks/useReviews";
import { PREFIXO_DE_PERGUNTAS } from "@/lib/copias-por-produto";
// @vitest-environment jsdom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  pendurarEnvio: false,
  pendurarLeitura: false,
  falharLeitura: false,
  linhas: [] as unknown[],
  conferida: null as unknown,
  falharConferencia: false,
  desmarcar: vi.fn(),
  gravarPergunta: null as
    | ((linha: {
        id?: string;
        product_id: string;
        user_id: string;
        question: string;
      }) => unknown)
    | null,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "comprador-ficticio" }, isAdmin: false }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/lib/atualizacao/operacao-sensivel", () => ({
  marcarOperacaoSensivel: () => h.desmarcar,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      let envio = false;
      let conferencia = false;
      const b: any = {};
      for (const nome of [
        "select",
        "eq",
        "order",
        "in",
        "maybeSingle",
        "single",
        "abortSignal",
      ]) {
        // eslint-disable-next-line security/detect-object-injection -- nomes fixos do builder de teste
        b[nome] = () => b;
      }
      b.limit = () => b;
      b.maybeSingle = () => {
        conferencia = true;
        return b;
      };
      let pergunta: Parameters<NonNullable<typeof h.gravarPergunta>>[0];
      b.insert = (linha: typeof pergunta) => {
        pergunta = linha;
        envio = true;
        return b;
      };
      // biome-ignore lint/suspicious/noThenProperty: builder Supabase simulado
      b.then = (resolve: any, reject: any) => {
        const resposta = envio
          ? tabela === "questions" && h.gravarPergunta
            ? h.gravarPergunta(pergunta)
            : h.pendurarEnvio
              ? new Promise(() => {})
              : {
                  data: {
                    id: "nova",
                    product_id: "produto-rede",
                    question: "Tem azul?",
                    created_at: "2026-11-07T00:00:00Z",
                  },
                  error: null,
                }
          : conferencia
            ? {
                data: tabela === "reviews" ? h.conferida : null,
                error: h.falharConferencia ? { message: "rede caiu" } : null,
              }
            : h.pendurarLeitura
              ? new Promise(() => {})
              : h.falharLeitura
                ? { data: null, error: { message: "rede caiu" } }
                : { data: tabela === "questions" ? h.linhas : [], error: null };
        return Promise.resolve(resposta).then(resolve, reject);
      };
      return b;
    },
  },
}));
// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let raiz: Root;
let host: HTMLDivElement;
let reviews: ReturnType<typeof useReviews>;
let questions: ReturnType<typeof useQuestions>;
function Sonda() {
  const r = useReviews();
  const q = useQuestions();
  useEffect(() => {
    reviews = r;
    questions = q;
  });
  return null;
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  h.pendurarEnvio = false;
  h.pendurarLeitura = false;
  h.falharLeitura = false;
  h.linhas = [];
  h.conferida = null;
  h.falharConferencia = false;
  h.gravarPergunta = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
  host = document.createElement("div");
  raiz = createRoot(host);
  await act(async () => {
    raiz.render(<Sonda />);
  });
});
afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  window.localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("pergunta confirmada na releitura após prazo limpa o campo e desliga o reenvio", async () => {
  const { ProductQA } = await import("@/components/ui/custom/ProductQA");
  document.body.appendChild(host);
  await act(async () => {
    raiz.render(<ProductQA productId="produto-formulario-prazo" />);
  });
  const input = host.querySelector<HTMLInputElement>("#qa-new-question")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "Tem azul?");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  h.gravarPergunta = ({ id }) => {
    h.linhas = [{ ...linha, id }];
    return new Promise(() => {});
  };
  const linha = {
    product_id: "produto-formulario-prazo",
    user_id: "comprador-ficticio",
    question: "Tem azul?",
    created_at: "2026-11-07T00:00:00Z",
    answers: [],
  };
  const enviar = host.querySelector<HTMLButtonElement>(
    '[aria-label="Enviar pergunta"]',
  )!;
  await act(async () => {
    enviar.click();
    await vi.advanceTimersByTimeAsync(15001);
  });
  expect(input.value).toBe("");
  expect(enviar.disabled).toBe(true);
  expect(host.textContent).toContain("Tem azul?");
});
it("pergunta já recebida após prazo devolve confirmação para limpar o formulário", async () => {
  let idRecebido: string | undefined;
  h.gravarPergunta = ({ id }) => {
    idRecebido = id;
    h.linhas = [{ ...linha, id }];
    return new Promise(() => {});
  };
  const linha = {
    product_id: "produto-prazo-confirmado",
    user_id: "comprador-ficticio",
    question: "Tem azul?",
    created_at: "2026-11-07T00:00:00Z",
    answers: [],
  };
  let resultado: unknown = null;
  await act(async () => {
    void questions
      .addQuestion({
        productId: "produto-prazo-confirmado",
        question: "Tem azul?",
      })
      .then((r) => {
        resultado = r;
      });
    await vi.advanceTimersByTimeAsync(15001);
  });
  expect(idRecebido).toEqual(expect.any(String));
  expect(resultado).toMatchObject({ id: idRecebido });
  expect(questions.questions.map((q) => q.id)).toContain(idRecebido);
});
it.each(["antes", "depois"])(
  "primeiro envio gravando %s do reenvio deixa uma só linha",
  async (ordem) => {
    let concluirPrimeiro: (() => void) | undefined;
    let envios = 0;
    h.gravarPergunta = (linha) => {
      const id = linha.id ?? String(++envios);
      const gravar = () => {
        if (h.linhas.some((q) => (q as { id: string }).id === id))
          return {
            data: null,
            error: { code: "23505", message: 'violates "questions_pkey"' },
          };
        const data = { ...linha, id, created_at: "2026-11-07T00:00:00Z" };
        h.linhas.push(data);
        return { data, error: null };
      };
      if (!concluirPrimeiro)
        return new Promise((resolve) => {
          concluirPrimeiro = () => resolve(gravar());
        });
      return gravar();
    };

    const pergunta = { productId: "produto-reenvio", question: "Tem azul?" };
    let primeiro: unknown;
    await act(async () => {
      void questions.addQuestion(pergunta).then((r) => {
        primeiro = r;
      });
      await vi.advanceTimersByTimeAsync(15001);
    });
    expect(primeiro).toBeNull();
    expect(h.linhas).toHaveLength(0);

    await act(async () => {
      if (ordem === "antes") concluirPrimeiro?.();
      expect(await questions.addQuestion(pergunta)).toBeTruthy();
      if (ordem === "depois") concluirPrimeiro?.();
    });
    expect(h.linhas).toHaveLength(1);
  },
);

it("avaliação existente após prazo não confirma o envio atual", async () => {
  // 27/11/2026 (20261641000000): a conferência "já avaliou?" tem de responder
  // antes de gravar — se ela falha, nada é enviado. Aqui ela responde "nenhuma"
  // (outro aparelho ainda não tinha gravado), o envio fica sem resposta e a
  // conferência depois do prazo acha a avaliação antiga.
  h.pendurarEnvio = true;
  h.conferida = { id: "avaliacao-antiga" };
  let resultado: unknown = null;
  await act(async () => {
    void reviews
      .addReview({ productId: "produto-confirmado", rating: 5, comment: "Bom" })
      .then((r) => {
        resultado = r;
      });
    await vi.advanceTimersByTimeAsync(15001);
  });
  expect(resultado).toMatchObject({ id: "avaliacao-antiga" });
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(
    "Já existe uma avaliação sua para este produto. Não conseguimos confirmar este envio.",
  );
  expect(toast.error).not.toHaveBeenCalled();
});

it.each(["sem resultado", "com erro"])(
  "avaliação sem resposta mantém o aviso de dúvida quando a conferência termina %s",
  async (conferencia) => {
    h.pendurarEnvio = true;
    h.falharConferencia = conferencia === "com erro";

    let resultado: unknown;
    await act(async () => {
      const envio = reviews.addReview({
        productId: "produto-sem-confirmacao",
        rating: 5,
        comment: "Bom",
      });
      await vi.advanceTimersByTimeAsync(15001);
      resultado = await envio;
    });

    expect(resultado).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "A conexão está lenta. Sua avaliação pode ter sido recebida. Confira antes de tentar de novo.",
    );
  },
);

it("carga inicial falhou: envio confirmado não esconde o erro nem guarda lista parcial", async () => {
  h.falharLeitura = true;
  await act(async () => {
    await questions.getQuestionsByProduct("produto-carga-falhou");
  });
  expect(questions.error).toBeTruthy();
  await act(async () => {
    await questions.addQuestion({
      productId: "produto-carga-falhou",
      question: "Tem azul?",
    });
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
  expect(questions.error).toBeTruthy();
  expect(questions.questions.map((q) => q.id)).toContain("nova");
  await act(async () => {
    await questions.getQuestionsByProduct("produto-carga-falhou");
  });
  expect(questions.error).toBeTruthy();
  expect(questions.questions.map((q) => q.id)).toEqual(["nova"]);
  expect(
    localStorage.getItem(
      `${PREFIXO_DE_PERGUNTAS}produto-carga-falhou:auth:comprador-ficticio`,
    ),
  ).toBeNull();

  // Uma leitura completa iniciada depois do envio confirma que o id não está mais na lista.
  h.falharLeitura = false;
  await act(async () => {
    await questions.getQuestionsByProduct("produto-carga-falhou");
  });
  expect(questions.error).toBeNull();
  expect(questions.questions).toEqual([]);
});
it("confirmação do mesmo id não duplica a pergunta que já veio na lista", async () => {
  h.linhas = [
    {
      id: "nova",
      product_id: "produto-sem-duplicata",
      user_id: "comprador-ficticio",
      question: "Tem azul?",
      created_at: "2026-11-07T00:00:00Z",
      answers: [],
    },
  ];
  await act(async () => {
    await questions.getQuestionsByProduct("produto-sem-duplicata");
  });
  h.pendurarLeitura = true;
  await act(async () => {
    await questions.addQuestion({
      productId: "produto-sem-duplicata",
      question: "Tem azul?",
    });
  });
  expect(questions.questions.filter((q) => q.id === "nova")).toHaveLength(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15001);
  });
});
it.each(["avaliação", "pergunta"])(
  "solta o envio de %s sem resposta e avisa da possível gravação",
  async (tipo) => {
    h.pendurarEnvio = true;
    let terminou = false;
    await act(async () => {
      const envio =
        tipo === "avaliação"
          ? reviews.addReview({
              productId: "produto-rede",
              rating: 5,
              comment: "Bom",
            })
          : questions.addQuestion({
              productId: "produto-rede",
              question: "Tem azul?",
            });
      void envio.then(() => {
        terminou = true;
      });
      await vi.advanceTimersByTimeAsync(15001);
    });
    expect(terminou).toBe(true);
    expect(h.desmarcar).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/pode ter sido recebid/),
    );
  },
);
it.each(["avaliações", "perguntas"])(
  "lista de %s pendurada sai de carregando com erro",
  async (tipo) => {
    h.pendurarLeitura = true;
    await act(async () => {
      if (tipo === "avaliações")
        void reviews.getReviewsByProduct("produto-sem-cache");
      else void questions.getQuestionsByProduct("produto-sem-cache");
      await vi.advanceTimersByTimeAsync(15001);
    });
    expect(tipo === "avaliações" ? reviews.loading : questions.loading).toBe(
      false,
    );
    expect(
      tipo === "avaliações" ? reviews.erroDaListagemProduto : questions.error,
    ).toBeTruthy();
  },
);
it.each(["sem resposta", "falha imediata"])(
  "pergunta confirmada aparece sem esperar; após releitura %s, só a lista fica marcada com erro",
  async (modo) => {
    h.pendurarLeitura = modo === "sem resposta";
    h.falharLeitura = modo === "falha imediata";
    let terminou = false;
    await act(async () => {
      void questions
        .addQuestion({
          productId: `produto-releitura-${modo}`,
          question: "Tem azul?",
        })
        .then(() => {
          terminou = true;
        });
      for (let i = 0; i < 30; i++) await Promise.resolve();
    });
    expect(terminou).toBe(true);
    expect(questions.questions.map((q) => q.id)).toContain("nova");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15001);
    });
    expect(toast.success).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
    expect(questions.error).toBe(
      "Não conseguimos carregar as perguntas deste produto.",
    );
    expect(questions.questions.map((q) => q.id)).toContain("nova");
  },
);
