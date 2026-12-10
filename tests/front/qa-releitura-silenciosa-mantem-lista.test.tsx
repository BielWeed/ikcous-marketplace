// @vitest-environment jsdom
//
// Item 3: AdminQAView e ProductQA — a releitura por tempo real e após
// responder precisa ser silenciosa: não trava a tela enquanto carrega e,
// quando falha em rede fraca, mantém na tela a lista já carregada sem aviso
// de erro nem apagão.
vi.hoisted(() => {
  if (typeof globalThis.BroadcastChannel === "undefined") {
    class BroadcastChannelFalso {
      postMessage(): void {}
      addEventListener(): void {}
      removeEventListener(): void {}
      close(): void {}
    }
    (globalThis as unknown as Record<string, unknown>).BroadcastChannel =
      BroadcastChannelFalso;
  }
});

import { ProductQA } from "@/components/ui/custom/ProductQA";
import { limparCachesDeAdmin } from "@/utils/admin_cache";
import { AdminQAView } from "@/views/admin/AdminQAView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  leituraAdminFalha: false,
  leituraProdutoFalha: false,
  portaoAdmin: null as Promise<void> | null,
  portaoProduto: null as Promise<void> | null,
  ouvinteQuestions: null as ((payload: Record<string, unknown>) => void) | null,
  leiturasAdmin: 0,
  leiturasProduto: 0,
}));

const perguntaAdmin = {
  id: "q-admin-1",
  product_id: "prod-admin-1",
  user_id: "cliente-1",
  question: "Tem em azul?",
  answers: [],
  created_at: "2026-11-07T12:00:00Z",
  user: { full_name: "Maria Teste" },
  product: { nome: "Camiseta" },
};

const perguntaProduto = {
  id: "q-prod-1",
  product_id: "prod-silencioso",
  user_id: "cliente-2",
  question: "Serve para presente?",
  created_at: "2026-11-07T12:00:00Z",
  user: { nome_publico: "Ana Teste", avatar_url: null },
  product: { nome: "Caneca", imagem_url: null },
  answers: [],
};

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: () => {
      const canal: Record<string, unknown> = {};
      canal.on = (
        _tipo: string,
        filtro: { table?: string; filter?: string },
        cb: (payload: Record<string, unknown>) => void,
      ) => {
        if (filtro?.table === "questions" && !h.ouvinteQuestions) {
          h.ouvinteQuestions = cb;
        }
        return canal;
      };
      canal.subscribe = () => canal;
      return canal;
    },
    removeChannel: () => Promise.resolve("ok"),
    rpc: (fn: string) => {
      if (
        fn === "answer_question_atomic" ||
        fn === "answer_question_if_current"
      ) {
        return Promise.resolve({ data: true, error: null });
      }
      h.leiturasAdmin += 1;
      const responder = () =>
        h.leituraAdminFalha
          ? { data: null, error: { message: "Failed to fetch" } }
          : {
              data: { data: [perguntaAdmin], total_count: 1 },
              error: null,
            };
      const promessa = h.portaoAdmin
        ? h.portaoAdmin.then(responder)
        : Promise.resolve(responder());
      return Object.assign(promessa, { abortSignal: () => promessa });
    },
    from: (tabela: string) => {
      const builder: Record<string, unknown> = {};
      const encadear = () => builder;
      builder.select = encadear;
      builder.eq = encadear;
      builder.in = encadear;
      builder.order = encadear;
      builder.limit = encadear;
      builder.abortSignal = encadear;
      builder.maybeSingle = encadear;
      // biome-ignore lint/suspicious/noThenProperty: builder thenable simulado do Supabase
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (tabela === "questions") {
          h.leiturasProduto += 1;
          const responder = () =>
            h.leituraProdutoFalha
              ? { data: null, error: { message: "Failed to fetch" } }
              : { data: [perguntaProduto], error: null };
          const promessa = h.portaoProduto
            ? h.portaoProduto.then(responder)
            : Promise.resolve(responder());
          return promessa.then(resolve);
        }
        if (tabela === "vw_questions_with_answers_count") {
          return Promise.resolve({ count: 1, error: null }).then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return builder;
    },
  },
}));

const usuarioAdmin = { id: "admin-1" };
const perfilAdmin = { full_name: "Equipe Loja", avatar_url: null };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: usuarioAdmin,
    profile: perfilAdmin,
    isAdmin: true,
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("sonner", () => ({
  toast: {
    error: h.toastError,
    success: h.toastSuccess,
    loading: vi.fn(),
  },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

function digitar(el: HTMLTextAreaElement, texto: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(el, texto);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  limparCachesDeAdmin();
  h.toastError.mockClear();
  h.toastSuccess.mockClear();
  h.leituraAdminFalha = false;
  h.leituraProdutoFalha = false;
  h.portaoAdmin = null;
  h.portaoProduto = null;
  h.ouvinteQuestions = null;
  h.leiturasAdmin = 0;
  h.leiturasProduto = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});

  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  vi.stubGlobal("ResizeObserver", ObserverStub);
  vi.stubGlobal("IntersectionObserver", ObserverStub);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  limparCachesDeAdmin();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Item 3 — releitura silenciosa em AdminQAView e ProductQA", () => {
  it("AdminQAView: tempo real e pós-resposta não travam a tela nem apagam a lista se falharem", async () => {
    await act(async () => {
      raiz.render(<AdminQAView active onNavigate={() => {}} />);
    });
    await drenar();

    expect(hospedeiro.textContent).toContain("Tem em azul?");
    expect(h.ouvinteQuestions).not.toBeNull();

    // 1) Tempo real em rede fraca: mantém a tela destravada em voo e preserva a lista ao falhar
    let liberarRealtime!: () => void;
    h.portaoAdmin = new Promise<void>((resolve) => {
      liberarRealtime = resolve;
    });
    h.leituraAdminFalha = true;

    const leiturasAntesDoRealtime = h.leiturasAdmin;
    await act(async () => {
      h.ouvinteQuestions?.({ eventType: "INSERT", new: { id: "q-outra" } });
    });
    expect(h.leiturasAdmin).toBe(leiturasAntesDoRealtime + 1);

    const listaEmVoo = hospedeiro.querySelector("ul.clientes-perguntas-lista");
    expect(listaEmVoo?.className).not.toContain("pointer-events-none");
    const botaoResponder = Array.from(
      hospedeiro.querySelectorAll("button"),
    ).find((b) => b.textContent?.trim() === "Responder");
    expect(botaoResponder?.disabled).toBe(false);

    h.portaoAdmin = null;
    liberarRealtime();
    await drenar();

    expect(hospedeiro.textContent).toContain("Tem em azul?");
    expect(hospedeiro.textContent).not.toContain(
      "Não foi possível carregar as perguntas.",
    );
    expect(h.toastError).not.toHaveBeenCalled();

    // 2) Após responder com releitura que falha: sucesso cantado, sem erro e lista mantida
    await act(async () => {
      botaoResponder?.click();
    });
    const editor =
      document.body.querySelector<HTMLTextAreaElement>("#merchant-answer");
    expect(editor).not.toBeNull();
    await act(async () => {
      if (editor) digitar(editor, "Temos sim!");
    });
    const publicar = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Publicar resposta"),
    );
    expect(publicar).toBeTruthy();

    const leiturasAntesDaResposta = h.leiturasAdmin;
    await act(async () => {
      publicar?.click();
    });
    await drenar();

    expect(h.leiturasAdmin).toBe(leiturasAntesDaResposta + 1);
    expect(h.toastSuccess).toHaveBeenCalledWith(
      "Resposta enviada com sucesso!",
    );
    expect(h.toastError).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain("Tem em azul?");
    expect(hospedeiro.textContent).not.toContain(
      "Não foi possível carregar as perguntas.",
    );
  });

  it("ProductQA: tempo real e pós-resposta não mostram erro nem apagam a lista já carregada", async () => {
    await act(async () => {
      raiz.render(<ProductQA productId="prod-silencioso" />);
    });
    await drenar();

    expect(hospedeiro.textContent).toContain("Serve para presente?");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(h.ouvinteQuestions).not.toBeNull();

    // 1) Tempo real falha: mantém a lista sem spinner nem aviso de erro
    h.leituraProdutoFalha = true;
    const leiturasAntesDoRealtime = h.leiturasProduto;
    await act(async () => {
      h.ouvinteQuestions?.({
        eventType: "INSERT",
        new: { id: "q-prod-2", product_id: "prod-silencioso" },
      });
    });
    await drenar();

    expect(h.leiturasProduto).toBe(leiturasAntesDoRealtime + 1);
    expect(hospedeiro.textContent).toContain("Serve para presente?");
    expect(hospedeiro.textContent).not.toContain("Sincronizando conversas...");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();

    // 2) Após responder na vitrine com releitura que falha: lista intacta, sem erro/toast
    const abrirResposta = Array.from(
      hospedeiro.querySelectorAll("button"),
    ).find((b) => b.textContent?.includes("Responder Pergunta"));
    expect(abrirResposta).toBeTruthy();
    await act(async () => {
      abrirResposta?.click();
    });
    const editor =
      hospedeiro.querySelector<HTMLTextAreaElement>("#qa-reply-q-prod-1");
    expect(editor).not.toBeNull();
    await act(async () => {
      if (editor) digitar(editor, "Sim, vai em caixa pronta para presente!");
    });
    const enviar = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Enviar resposta"]',
    );
    expect(enviar).not.toBeNull();

    const leiturasAntesDaResposta = h.leiturasProduto;
    await act(async () => {
      enviar?.click();
    });
    await drenar();

    expect(h.leiturasProduto).toBe(leiturasAntesDaResposta + 1);
    expect(hospedeiro.textContent).toContain("Serve para presente?");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
