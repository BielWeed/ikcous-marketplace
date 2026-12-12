// @vitest-environment jsdom
//
// Quando o navegador bloqueia ou recusa o `sessionStorage`, a folha de
// devolução grava o rascunho na cópia em memória de `sessionStorageSeguro()`.
// A varredura do "Sair" (`limparTodosOsRascunhosDaDevolucao`) olhava só o
// `globalThis.sessionStorage`, deixando o texto da cliente anterior vivo na
// memória da aba depois do logout ou da troca de conta. Agora também limpa a
// cópia em memória, respeitando `excetoConta` na troca direta de conta.
//
// Molde: tests/front/devolucao-rascunho-limpa-no-logout.test.tsx.
import { type Context, act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RascunhoDaDevolucao } from "@/lib/rascunho-da-devolucao";

const PREFIXO = "ikcous:rascunho-da-devolucao:";
// Contém o prefixo, mas não começa por ele: não é rascunho de devolução.
const CHAVE_PARECIDA = `outro:${PREFIXO}user-a:pedido-1`;
const CHAVE_DE_OUTRO_PREFIXO = "ikcous:outra-chave-da-aba";

const RASCUNHO_A: RascunhoDaDevolucao = {
  passo: 3,
  itens: [["oi-1", 1]],
  motivo: "desisti",
  detalhe: "texto que só a cliente A escreveu",
  resolucao: "reembolso",
  metodo: null,
  fotos: 2,
};

const RASCUNHO_B: RascunhoDaDevolucao = {
  passo: 2,
  itens: [["oi-2", 1]],
  motivo: "defeito",
  detalhe: "rascunho da cliente B que acabou de entrar",
  resolucao: "troca",
  metodo: null,
  fotos: 1,
};

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      getUser: vi.fn(),
      onAuthStateChange: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      resend: vi.fn(),
    },
    rpc: vi.fn(),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({
              data: null,
              error: { message: "não usado nestes testes" },
            }),
        }),
      }),
    })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Snapshot {
  userId: string | null;
  logout: () => Promise<void>;
}

type AuthChangeCallback = (
  event: string,
  session: unknown,
) => void | Promise<void>;

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: Context<any>;
  readonly aoAtualizar: (snapshot: Snapshot) => void;
}) {
  const ctx = useContext(authContext) as {
    user: { id: string } | null;
    logout: () => Promise<void>;
  };
  aoAtualizar({
    userId: ctx.user?.id ?? null,
    logout: ctx.logout,
  });
  return null;
}

function ultimoEstado(
  aoAtualizar: ReturnType<typeof vi.fn>,
): Snapshot | undefined {
  return aoAtualizar.mock.calls.at(-1)?.[0];
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function criarArmazemFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

function criarArmazemCheio() {
  return {
    getItem: (_chave: string) => null,
    setItem: (_chave: string, _valor: string) => {
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError",
      );
    },
    removeItem: (_chave: string) => {},
    clear: () => {},
    key: (_index: number) => null,
    get length() {
      return 0;
    },
  };
}

function bloquearSessionStorage(): () => void {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  return () => {
    if (original) {
      Object.defineProperty(globalThis, "sessionStorage", original);
    } else {
      Reflect.deleteProperty(globalThis, "sessionStorage");
    }
  };
}

function sessaoDe(userId: string) {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `sessao-${userId}`,
  };
}

describe("rascunho da devolução em memória — limpo no logout", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desfazerBloqueio: (() => void) | null;

  beforeEach(() => {
    vi.resetAllMocks();
    desfazerBloqueio = null;
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    desfazerBloqueio?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarLogadoComSessaoBloqueada() {
    vi.resetModules();
    desfazerBloqueio = bloquearSessionStorage();

    // Importados juntos depois de `resetModules()` para compartilhar exatamente
    // a mesma memória de `armazenamento-seguro` que o `AuthContext` usa.
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    const { sessionStorageSeguro } = await import("@/lib/armazenamento-seguro");
    const { lerRascunhoDaDevolucao, salvarRascunhoDaDevolucao } = await import(
      "@/lib/rascunho-da-devolucao"
    );

    (
      supabase.auth.getSession as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ data: { session: null }, error: null });
    (supabase.rpc as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: null,
    });

    let callback: AuthChangeCallback = () => {};
    (
      supabase.auth.onAuthStateChange as unknown as ReturnType<typeof vi.fn>
    ).mockImplementation((cb: AuthChangeCallback) => {
      callback = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });

    const aoAtualizar = vi.fn();
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      callback("SIGNED_IN", sessaoDe("user-a"));
      await esperarMicrotarefas();
    });

    return {
      callback: () => callback,
      aoAtualizar,
      supabase,
      sessao: sessionStorageSeguro(),
      lerRascunhoDaDevolucao,
      salvarRascunhoDaDevolucao,
    };
  }

  it("com sessionStorage bloqueado, SIGNED_OUT apaga da memória todos os rascunhos de devolução e preserva chaves de outros prefixos", async () => {
    const {
      callback,
      aoAtualizar,
      sessao,
      lerRascunhoDaDevolucao,
      salvarRascunhoDaDevolucao,
    } = await montarLogadoComSessaoBloqueada();
    expect(ultimoEstado(aoAtualizar)?.userId).toBe("user-a");

    salvarRascunhoDaDevolucao(sessao, "user-a", "pedido-1", RASCUNHO_A);
    salvarRascunhoDaDevolucao(sessao, "user-a", "pedido-2", RASCUNHO_A);
    salvarRascunhoDaDevolucao(sessao, "user-b", "pedido-3", RASCUNHO_B);
    sessao.setItem(CHAVE_PARECIDA, "fica");
    sessao.setItem(CHAVE_DE_OUTRO_PREFIXO, "fica");

    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")?.detalhe).toBe(
      RASCUNHO_A.detalhe,
    );

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")).toBeNull();
    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-2")).toBeNull();
    expect(lerRascunhoDaDevolucao(sessao, "user-b", "pedido-3")).toBeNull();
    expect(sessao.getItem(CHAVE_PARECIDA)).toBe("fica");
    expect(sessao.getItem(CHAVE_DE_OUTRO_PREFIXO)).toBe("fica");
  });

  it("com sessionStorage bloqueado, logout() com signOut() falhando também apaga os rascunhos da memória", async () => {
    const {
      aoAtualizar,
      supabase,
      sessao,
      lerRascunhoDaDevolucao,
      salvarRascunhoDaDevolucao,
    } = await montarLogadoComSessaoBloqueada();

    salvarRascunhoDaDevolucao(sessao, "user-a", "pedido-1", RASCUNHO_A);
    sessao.setItem(CHAVE_DE_OUTRO_PREFIXO, "fica");
    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")).not.toBeNull();

    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });

    const estado = ultimoEstado(aoAtualizar)!;
    await act(async () => {
      await estado.logout();
      await esperarMicrotarefas();
    });

    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")).toBeNull();
    expect(sessao.getItem(CHAVE_DE_OUTRO_PREFIXO)).toBe("fica");
  });

  it("com sessionStorage bloqueado, troca direta de conta apaga a conta anterior e prefixo parecido, mas preserva a conta que entrou", async () => {
    const {
      callback,
      sessao,
      lerRascunhoDaDevolucao,
      salvarRascunhoDaDevolucao,
    } = await montarLogadoComSessaoBloqueada();

    salvarRascunhoDaDevolucao(sessao, "user-a", "pedido-1", RASCUNHO_A);
    salvarRascunhoDaDevolucao(sessao, "user-b", "pedido-2", RASCUNHO_B);
    salvarRascunhoDaDevolucao(sessao, "user-b2", "pedido-3", RASCUNHO_A);
    sessao.setItem(CHAVE_DE_OUTRO_PREFIXO, "fica");

    const cb = callback();
    await act(async () => {
      cb("SIGNED_IN", sessaoDe("user-b"));
      await esperarMicrotarefas();
    });

    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")).toBeNull();
    // Prefixo parecido (`user-b2` vs `user-b:`) NÃO escapa da limpeza.
    expect(lerRascunhoDaDevolucao(sessao, "user-b2", "pedido-3")).toBeNull();
    expect(lerRascunhoDaDevolucao(sessao, "user-b", "pedido-2")?.detalhe).toBe(
      RASCUNHO_B.detalhe,
    );
    expect(sessao.getItem(CHAVE_DE_OUTRO_PREFIXO)).toBe("fica");
  });

  it("com sessionStorage cheio (QuotaExceededError), limparTodosOsRascunhosDaDevolucao limpa a memória e respeita excetoConta", async () => {
    vi.resetModules();
    vi.stubGlobal("sessionStorage", criarArmazemCheio());

    const { sessionStorageSeguro } = await import("@/lib/armazenamento-seguro");
    const {
      lerRascunhoDaDevolucao,
      limparTodosOsRascunhosDaDevolucao,
      salvarRascunhoDaDevolucao,
    } = await import("@/lib/rascunho-da-devolucao");

    const sessao = sessionStorageSeguro();
    salvarRascunhoDaDevolucao(sessao, "user-a", "pedido-1", RASCUNHO_A);
    salvarRascunhoDaDevolucao(sessao, "user-b", "pedido-2", RASCUNHO_B);
    expect(globalThis.sessionStorage.length).toBe(0);
    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")).not.toBeNull();
    expect(lerRascunhoDaDevolucao(sessao, "user-b", "pedido-2")).not.toBeNull();

    limparTodosOsRascunhosDaDevolucao("user-b");
    expect(lerRascunhoDaDevolucao(sessao, "user-a", "pedido-1")).toBeNull();
    expect(lerRascunhoDaDevolucao(sessao, "user-b", "pedido-2")?.detalhe).toBe(
      RASCUNHO_B.detalhe,
    );

    limparTodosOsRascunhosDaDevolucao();
    expect(lerRascunhoDaDevolucao(sessao, "user-b", "pedido-2")).toBeNull();
  });
});
