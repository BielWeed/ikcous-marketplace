// @vitest-environment jsdom
//
// TROCAR A SENHA derruba as OUTRAS sessões da mesma conta (02/12/2026).
//
// O defeito: `updatePassword` só chamava `supabase.auth.updateUser({ password })`.
// A senha mudava, mas o celular perdido ou roubado seguia logado — e quem está com
// ele continua cancelando pedido e pedindo estorno com a senha antiga já morta.
// O conserto é `signOut({ scope: "others" })` DEPOIS da troca confirmada: encerra
// todas as sessões da conta menos esta (o PC do balcão pede login de novo; este
// aparelho segue entrando).
//
// As bordas que importam:
// - troca RECUSADA (ou sem resposta ou exceção) NÃO derruba ninguém: a senha pode
//   não ter mudado;
// - a derrubada falhar (erro devolvido, exceção ou rede pendurada) NÃO desfaz a troca
//   nem vira erro na tela: a senha FOI trocada, a pessoa ouve "Senha atualizada",
//   a senha nova nunca vaza no console e a sessão atual permanece intacta;
// - nunca `global` nem `local`: sairia ESTE aparelho (o que acabou de trocar a senha).
//
// Mesmo padrão de auth-context-cadastro-e-nova-senha-cada-sinal-do-erro.test.tsx
// (AuthProvider de verdade, supabase dublado).
import { act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      updateUser: vi.fn(),
      resend: vi.fn(),
      resetPasswordForEmail: vi.fn(),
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

const PRAZO_DA_AUTENTICACAO_MS = 15_000;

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

interface Snapshot {
  session: { access_token?: string; user?: { id?: string } } | null;
  user: { id?: string } | null;
  updatePassword: (novaSenha: string) => Promise<boolean>;
}

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: React.Context<any>;
  readonly aoAtualizar: (snapshot: Snapshot) => void;
}) {
  const ctx = useContext(authContext) as Snapshot;
  aoAtualizar({
    session: ctx.session,
    user: ctx.user,
    updatePassword: ctx.updatePassword,
  });
  return null;
}

describe("AuthContext — trocar a senha derruba as outras sessões", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  async function montar(
    sessaoInicial: { access_token: string; user: { id: string } } | null = null,
  ) {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    const { toast } = await import("sonner");

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: sessaoInicial as never },
      error: null,
    });
    if (sessaoInicial) {
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: sessaoInicial.user as never },
        error: null,
      });
    }
    vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    } as unknown as ReturnType<typeof supabase.auth.onAuthStateChange>);

    const aoAtualizar = vi.fn();
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const ultimoEstado = () => aoAtualizar.mock.calls.at(-1)?.[0] as Snapshot;
    const estado = ultimoEstado();
    return { supabase, toast, ultimoEstado, ...estado };
  }

  const trocaConfirmada = { data: { user: {} }, error: null } as never;

  it("troca confirmada: derruba as OUTRAS sessões (scope others), depois da troca, preserva esta sessão e devolve true", async () => {
    const sessaoAtual = {
      access_token: "token-deste-aparelho",
      user: { id: "user-1" },
    };
    const { supabase, toast, ultimoEstado, updatePassword } =
      await montar(sessaoAtual);
    vi.mocked(supabase.auth.updateUser).mockResolvedValue(trocaConfirmada);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: null,
    } as never);

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("  Nova Senha 1  ");
    });

    expect(resultado).toBe(true);
    // Uma vez só, e SÓ `others`: `global`/`local` tirariam ESTE aparelho.
    expect(supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({
      scope: "others",
    });
    // Derruba depois da troca, nunca antes (antes da troca confirmada a senha
    // antiga ainda vale e não há o que proteger).
    expect(
      vi.mocked(supabase.auth.updateUser).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(supabase.auth.signOut).mock.invocationCallOrder[0],
    );
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
    // A sessão deste aparelho continua intacta.
    expect(ultimoEstado().session?.access_token).toBe("token-deste-aparelho");
    expect(ultimoEstado().user?.id).toBe("user-1");
  });

  it.each([
    ["senha fraca", { code: "weak_password", message: "x", status: 422 }],
    ["senha igual", { code: "same_password", message: "x", status: 422 }],
    [
      "reautenticação pedida",
      { code: "reauthentication_needed", message: "x", status: 401 },
    ],
    [
      "link vencido",
      { name: "AuthSessionMissingError", message: "x", status: 400 },
    ],
    ["erro sem causa conhecida", { message: "x", status: 500 }],
  ])(
    "troca RECUSADA (%s): não derruba ninguém e devolve false",
    async (_nome, erro) => {
      const { supabase, updatePassword } = await montar();
      vi.mocked(supabase.auth.updateUser).mockResolvedValue({
        data: { user: null },
        error: erro,
      } as never);

      let resultado = true;
      await act(async () => {
        resultado = await updatePassword("senha-ficticia-1");
      });

      expect(resultado).toBe(false);
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
    },
  );

  it("troca lança exceção inesperada: propaga o erro e não derruba ninguém", async () => {
    const { supabase, updatePassword } = await montar();
    vi.mocked(supabase.auth.updateUser).mockRejectedValue(
      new Error("quota-storage"),
    );

    await expect(
      act(async () => {
        await updatePassword("senha-ficticia-1");
      }),
    ).rejects.toThrow("quota-storage");

    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("troca sem resposta no prazo (a senha pode ou não ter mudado): não derruba ninguém", async () => {
    const { supabase, toast, updatePassword } = await montar();
    vi.mocked(supabase.auth.updateUser).mockReturnValue(
      new Promise(() => {}) as never,
    );
    vi.useFakeTimers();

    let resultado: boolean | undefined;
    await act(async () => {
      void updatePassword("senha-ficticia-1").then((valor) => {
        resultado = valor;
      });
      await vi.advanceTimersByTimeAsync(PRAZO_DA_AUTENTICACAO_MS);
    });

    expect(resultado).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(supabase.auth.signOut).not.toHaveBeenCalled();
  });

  it("derrubada devolve erro (rede caída): a troca vale — true, 'Senha atualizada', nenhum toast de erro, e o erro é registrado sem vazar a senha", async () => {
    const { supabase, toast, updatePassword } = await montar();
    vi.mocked(supabase.auth.updateUser).mockResolvedValue(trocaConfirmada);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: { message: "rede caida", status: 500 },
    } as never);

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("senha-secreta-nao-vaza-1");
    });

    expect(resultado).toBe(true);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    const registrado = vi
      .mocked(console.error)
      .mock.calls.map((chamada) => chamada.join(" "))
      .join("\n");
    expect(registrado).toMatch(/outras sess/i);
    expect(registrado).toContain("rede caida");
    expect(registrado).not.toContain("senha-secreta-nao-vaza-1");
  });

  it("derrubada LANÇA exceção: a troca vale — true, 'Senha atualizada', nenhum toast de erro", async () => {
    const { supabase, toast, updatePassword } = await montar();
    vi.mocked(supabase.auth.updateUser).mockResolvedValue(trocaConfirmada);
    vi.mocked(supabase.auth.signOut).mockRejectedValue(
      new Error("falha-inesperada-do-sdk"),
    );

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("senha-ficticia-1");
    });

    expect(resultado).toBe(true);
    // Sem esta linha o teste passava mesmo sem a derrubada existir.
    expect(supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({
      scope: "others",
    });
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("derrubada pendurada na rede: a tela não espera para sempre — true no prazo, sem toast de erro", async () => {
    const { supabase, toast, updatePassword } = await montar();
    vi.mocked(supabase.auth.updateUser).mockResolvedValue(trocaConfirmada);
    vi.mocked(supabase.auth.signOut).mockReturnValue(
      new Promise(() => {}) as never,
    );
    vi.useFakeTimers();

    let resultado: boolean | undefined;
    await act(async () => {
      void updatePassword("senha-ficticia-1").then((valor) => {
        resultado = valor;
      });
      await vi.advanceTimersByTimeAsync(PRAZO_DA_AUTENTICACAO_MS);
    });

    expect(resultado).toBe(true);
    expect(supabase.auth.signOut).toHaveBeenCalledExactlyOnceWith({
      scope: "others",
    });
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("trocar duas vezes seguidas: cada troca confirmada derruba as outras (idempotente, sem acumular estado)", async () => {
    const { supabase, updatePassword } = await montar();
    vi.mocked(supabase.auth.updateUser).mockResolvedValue(trocaConfirmada);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: null,
    } as never);

    await act(async () => {
      await updatePassword("senha-ficticia-1");
    });
    await act(async () => {
      await updatePassword("senha-ficticia-2");
    });

    expect(supabase.auth.signOut).toHaveBeenCalledTimes(2);
    for (const chamada of vi.mocked(supabase.auth.signOut).mock.calls) {
      expect(chamada).toEqual([{ scope: "others" }]);
    }
  });
});
