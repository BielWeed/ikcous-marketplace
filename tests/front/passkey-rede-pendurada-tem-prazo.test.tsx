// @vitest-environment jsdom
//
// Passkey em 4G pendurado (conecta e não responde):
//  - entrarComPasskey / cadastrarPasskey (AuthContext): abrem a janela de
//    digital/rosto do aparelho, então o prazo é de 120 s (nunca 20 s).
//  - list / delete (SecaoPasskey): chamadas de rede comuns, prazo de 20 s.
//  - Respostas que chegam depois do prazo não deixam a tela em estado
//    incoerente nem disparam sucesso atrasado.
import { type Context, act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
  signInWithPasskey: vi.fn(),
  registerPasskey: vi.fn(),
  passkeyList: vi.fn(),
  passkeyDelete: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: mocks.toast,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      getUser: mocks.getUser,
      onAuthStateChange: mocks.onAuthStateChange,
      signOut: mocks.signOut,
      signInWithPasskey: mocks.signInWithPasskey,
      registerPasskey: mocks.registerPasskey,
      passkey: {
        list: mocks.passkeyList,
        delete: mocks.passkeyDelete,
      },
    },
    rpc: vi.fn().mockResolvedValue({ data: false, error: null }),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PRAZO_CERIMONIA_MS = 120_000;
const PRAZO_LISTA_E_REMOCAO_MS = 20_000;
const PENDENTE = Symbol("pendente");

function criarLocalStorageFake() {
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

interface SnapshotAuth {
  entrarComPasskey: () => Promise<{ ok: boolean; mensagem?: string }>;
  cadastrarPasskey: () => Promise<{ ok: boolean; mensagem?: string }>;
}

function SondaAuth({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: Context<unknown>;
  readonly aoAtualizar: (snapshot: SnapshotAuth) => void;
}) {
  const ctx = useContext(authContext) as SnapshotAuth;
  aoAtualizar({
    entrarComPasskey: ctx.entrarComPasskey,
    cadastrarPasskey: ctx.cadastrarPasskey,
  });
  return null;
}

describe("passkey — rede pendurada tem prazo e resposta tardia não bagunça a tela", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarAuth(sessao: { user: { id: string } } | null = null) {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );

    let emitirEvento: ((evento: string, session: unknown) => void) | null =
      null;
    mocks.getSession.mockResolvedValue({
      data: { session: sessao },
      error: null,
    });
    mocks.getUser.mockResolvedValue({
      data: { user: sessao?.user ?? null },
      error: null,
    });
    mocks.onAuthStateChange.mockImplementation((cb) => {
      emitirEvento = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });

    const aoAtualizar = vi.fn();
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <SondaAuth
            authContext={AuthContext as unknown as Context<unknown>}
            aoAtualizar={aoAtualizar}
          />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const ctx = aoAtualizar.mock.calls.at(-1)?.[0] as SnapshotAuth;
    return {
      ctx,
      emitirEvento: (evento: string, s: unknown) => emitirEvento?.(evento, s),
    };
  }

  function botao(texto: string): HTMLButtonElement | undefined {
    return Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(texto),
    );
  }

  async function passar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("entrarComPasskey aguarda 120 s (não corta em 20 s) e devolve mensagem em português ao estourar", async () => {
    const { ctx } = await montarAuth(null);
    let resolverTardio!: (valor: { data: unknown; error: unknown }) => void;
    mocks.signInWithPasskey.mockReturnValue(
      new Promise((resolve) => {
        resolverTardio = resolve;
      }),
    );

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let resultado: { ok: boolean; mensagem?: string } | typeof PENDENTE =
      PENDENTE;
    await act(async () => {
      void ctx.entrarComPasskey().then((valor) => {
        resultado = valor;
      });
    });

    // 20 s não podem cortar: a pessoa pode ainda estar na janela de digital/rosto.
    await passar(20_000);
    expect(resultado).toBe(PENDENTE);

    await passar(PRAZO_CERIMONIA_MS - 20_000 - 1);
    expect(resultado).toBe(PENDENTE);

    await passar(1);
    expect(resultado).not.toBe(PENDENTE);
    const r = resultado as unknown as { ok: boolean; mensagem?: string };
    expect(r.ok).toBe(false);
    expect(r.mensagem).toMatch(/conexão está lenta/i);

    // Resposta tardia após o prazo não altera o resultado já entregue.
    await act(async () => {
      resolverTardio({ data: { session: {} }, error: null });
    });
    expect((resultado as unknown as { ok: boolean }).ok).toBe(false);
  });

  it("cadastrarPasskey aguarda 120 s (não corta em 20 s), orienta conferir a lista e não aceita troca de conta no meio", async () => {
    const { ctx, emitirEvento } = await montarAuth({
      user: { id: "cliente-1" },
    });
    mocks.registerPasskey.mockReturnValue(new Promise(() => {}));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let resultado: { ok: boolean; mensagem?: string } | typeof PENDENTE =
      PENDENTE;
    await act(async () => {
      void ctx.cadastrarPasskey().then((valor) => {
        resultado = valor;
      });
    });

    await passar(20_000);
    expect(resultado).toBe(PENDENTE);

    await passar(PRAZO_CERIMONIA_MS - 20_000 - 1);
    expect(resultado).toBe(PENDENTE);

    await passar(1);
    expect(resultado).not.toBe(PENDENTE);
    const r = resultado as unknown as { ok: boolean; mensagem?: string };
    expect(r.ok).toBe(false);
    expect(r.mensagem).toMatch(/conexão está lenta/i);
    expect(r.mensagem).toMatch(/lista de aparelhos/i);

    // Se a pessoa sair da conta enquanto a cerimônia está aberta, não confirma sucesso.
    let resolverCadastro!: (valor: { data: unknown; error: unknown }) => void;
    mocks.registerPasskey.mockReturnValueOnce(
      new Promise((resolve) => {
        resolverCadastro = resolve;
      }),
    );
    let resultadoSaida: { ok: boolean; mensagem?: string } | typeof PENDENTE =
      PENDENTE;
    await act(async () => {
      void ctx.cadastrarPasskey().then((valor) => {
        resultadoSaida = valor;
      });
      emitirEvento("SIGNED_OUT", null);
      resolverCadastro({ data: { id: "pk-x" }, error: null });
    });
    await passar(0);
    expect(resultadoSaida).toMatchObject({ ok: false });
  });

  it("SecaoPasskey: list pendurado estoura em 20 s, mostra Tentar de novo e descarta resposta tardia", async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { AuthContext } = await import("@/contexts/AuthContext");
    const { SecaoPasskey } = await import("@/components/account/SecaoPasskey");

    let resolverListaTardia!: (v: { data: unknown; error: unknown }) => void;
    mocks.passkeyList.mockReturnValueOnce(
      new Promise((resolve) => {
        resolverListaTardia = resolve;
      }),
    );

    await act(async () => {
      raiz.render(
        <AuthContext.Provider
          value={
            {
              user: { id: "cliente-1" },
              cadastrarPasskey: vi.fn(),
            } as never
          }
        >
          <SecaoPasskey />
        </AuthContext.Provider>,
      );
    });

    expect(hospedeiro.textContent).toContain("Carregando aparelhos…");

    await passar(PRAZO_LISTA_E_REMOCAO_MS - 1);
    expect(hospedeiro.textContent).toContain("Carregando aparelhos…");

    await passar(1);
    expect(hospedeiro.textContent).not.toContain("Carregando aparelhos…");
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toMatch(
      /conexão está lenta/i,
    );
    expect(botao("Tentar de novo")).toBeDefined();

    // Resposta tardia da listagem que já estourou não pode sobrescrever a tela.
    await act(async () => {
      resolverListaTardia({
        data: [{ id: "pk-velha", friendly_name: "Aparelho velho" }],
        error: null,
      });
    });
    await passar(0);
    expect(hospedeiro.textContent).not.toContain("Aparelho velho");
    expect(botao("Tentar de novo")).toBeDefined();
  });

  it("SecaoPasskey: delete pendurado estoura em 20 s, libera botão e resposta tardia de sucesso atualiza a lista sem toast atrasado", async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { AuthContext } = await import("@/contexts/AuthContext");
    const { SecaoPasskey } = await import("@/components/account/SecaoPasskey");

    mocks.passkeyList.mockResolvedValue({
      data: [
        {
          id: "pk-1",
          friendly_name: "Celular principal",
          created_at: "2026-12-01T15:00:00Z",
        },
        {
          id: "pk-2",
          friendly_name: "Outro celular",
          created_at: "2026-12-02T15:00:00Z",
        },
      ],
      error: null,
    });

    let resolverDeleteTardio!: (v: { error: unknown }) => void;
    mocks.passkeyDelete.mockReturnValueOnce(
      new Promise((resolve) => {
        resolverDeleteTardio = resolve;
      }),
    );

    await act(async () => {
      raiz.render(
        <AuthContext.Provider
          value={
            {
              user: { id: "cliente-1" },
              cadastrarPasskey: vi.fn(),
            } as never
          }
        >
          <SecaoPasskey />
        </AuthContext.Provider>,
      );
    });
    await passar(0);

    expect(hospedeiro.textContent).toContain("Celular principal");

    await act(async () => {
      botao("Remover")?.click();
    });
    await act(async () => {
      botao("Confirmar")?.click();
    });

    expect(botao("Removendo…")?.disabled).toBe(true);

    await passar(PRAZO_LISTA_E_REMOCAO_MS - 1);
    expect(botao("Removendo…")?.disabled).toBe(true);

    await passar(1);
    expect(botao("Removendo…")).toBeUndefined();
    expect(botao("Confirmar")?.disabled).toBe(false);
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toMatch(
      /conexão está lenta/i,
    );
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toMatch(
      /lista de aparelhos/i,
    );
    expect(mocks.toast.success).not.toHaveBeenCalled();

    // Se o servidor concluir a remoção depois do prazo, a lista fica coerente
    // sem disparar toast de sucesso atrasado nem prender novas ações.
    await act(async () => {
      resolverDeleteTardio({ error: null });
    });
    await passar(0);
    expect(hospedeiro.textContent).not.toContain("Celular principal");
    expect(hospedeiro.textContent).toContain("Outro celular");
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });
});
