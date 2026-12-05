// @vitest-environment jsdom
/**
 * AuthContext — encerramento local no boot (`encerrarSessaoLocalDoBoot`) quando
 * `signOut({ scope: "local" })` retorna `{ error }` ou lança exceção SEM emitir
 * `SIGNED_OUT`:
 * 1. Limpa `user`, `session`, `profile`, `adminStatus="not-admin"`,
 *    `adminVerificacaoFalhou=false`, `isPasswordRecovery=false`, `localStorage`
 *    (`sb-*-auth-token`, `sb-*-code-verifier`, carrinho/caches) e cópia em
 *    memória, SEM `toast.error` e sem spinner infinito (`loading=false`,
 *    `adminStatus="not-admin"`).
 * 2. Cobre os 4 pontos do boot: normal (`isDefinitivelyInvalid` e `else`) e
 *    sessão tardia (`isDefinitivelyInvalid` e `!verifiedUser`).
 * 3. Troca concorrente para conta B enquanto `signOut({ scope: "local" })` está
 *    em voo: nunca derruba a conta B nem apaga os dados locais dela.
 * 4. Preserva CONTA-02 (`AuthRetryableFetchError`) e CONTA-02b (`429`).
 */
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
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
    },
    rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => ({
          single: () =>
            Promise.resolve({ data: null, error: { message: "sem perfil" } }),
        }),
      }),
    })),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Snapshot {
  hasSession: boolean;
  sessionUserId: string | null;
  userId: string | null;
  profile: unknown;
  loading: boolean;
  adminStatus: "unknown" | "admin" | "not-admin";
  adminVerificacaoFalhou: boolean;
  isPasswordRecovery: boolean;
  signUp: (
    email: string,
    senha: string,
    fullName: string,
    phone: string,
    cpf?: string,
  ) => Promise<boolean>;
}

type AuthChangeCallback = (
  event: string,
  session: unknown,
) => void | Promise<void>;

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: React.Context<any>;
  readonly aoAtualizar: (snapshot: Snapshot) => void;
}) {
  const ctx = useContext(authContext) as {
    session: { user?: { id: string } } | null;
    user: { id: string } | null;
    profile: unknown;
    loading: boolean;
    adminStatus: "unknown" | "admin" | "not-admin";
    adminVerificacaoFalhou: boolean;
    isPasswordRecovery: boolean;
    signUp: Snapshot["signUp"];
  };
  aoAtualizar({
    hasSession: !!ctx.session,
    sessionUserId: ctx.session?.user?.id ?? null,
    userId: ctx.user?.id ?? null,
    profile: ctx.profile,
    loading: ctx.loading,
    adminStatus: ctx.adminStatus,
    adminVerificacaoFalhou: ctx.adminVerificacaoFalhou,
    isPasswordRecovery: ctx.isPasswordRecovery,
    signUp: ctx.signUp,
  });
  return null;
}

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

function sessaoDe(userId: string) {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `tok-${userId}`,
  };
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function semearStorageDaSessao(userId: string) {
  localStorage.setItem(
    "sb-teste-auth-token",
    JSON.stringify({
      access_token: `tok-${userId}`,
      user: { id: userId, app_metadata: {} },
    }),
  );
  localStorage.setItem("sb-teste-auth-token-code-verifier", "pkce-teste");
  localStorage.setItem("marketplace_cart_v1", JSON.stringify([{ id: "p1" }]));
  localStorage.setItem(`ikcous_orders_cache_${userId}`, "[]");
}

function adiar<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: Error) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

describe("AuthContext — boot com falha de signOut local limpa estado/storage e respeita troca concorrente", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const casosBootNormal = [
    {
      nome: "else final (user: null, error: null) + signOut retorna { error }",
      respostaGetUser: { data: { user: null }, error: null },
      modoFalhaSignOut: "error" as const,
    },
    {
      nome: "else final (user: null, error: null) + signOut lança exceção",
      respostaGetUser: { data: { user: null }, error: null },
      modoFalhaSignOut: "throw" as const,
    },
    {
      nome: "else final (user: null, erro 401 não classificado) + signOut retorna { error }",
      respostaGetUser: {
        data: { user: null },
        error: { status: 401, message: "JWT malformado" },
      },
      modoFalhaSignOut: "error" as const,
    },
    {
      nome: "isDefinitivelyInvalid (403) + signOut retorna { error }",
      respostaGetUser: {
        data: { user: null },
        error: { status: 403, message: "Forbidden" },
      },
      modoFalhaSignOut: "error" as const,
    },
    {
      nome: "isDefinitivelyInvalid (Invalid token) + signOut lança exceção",
      respostaGetUser: {
        data: { user: null },
        error: { status: 401, message: "Invalid token" },
      },
      modoFalhaSignOut: "throw" as const,
    },
    {
      nome: "else final + signOut retorna { error: null } sem emitir SIGNED_OUT",
      respostaGetUser: { data: { user: null }, error: null },
      modoFalhaSignOut: "silencioso" as const,
    },
  ];

  it.each(casosBootNormal)(
    "boot normal ($nome): limpa user/session/profile/adminStatus e localStorage sem toast.error",
    async ({ respostaGetUser, modoFalhaSignOut }) => {
      vi.resetModules();
      semearStorageDaSessao("conta-a");
      const { AuthContext, AuthProvider } = await import(
        "@/contexts/AuthContext"
      );
      const { supabase } = await import("@/lib/supabase");
      const { toast } = await import("sonner");

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessaoDe("conta-a") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue(
        respostaGetUser as never,
      );
      vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never);
      if (modoFalhaSignOut === "error") {
        vi.mocked(supabase.auth.signOut).mockResolvedValue({
          error: { message: "storage falhou" } as never,
        });
      } else if (modoFalhaSignOut === "throw") {
        vi.mocked(supabase.auth.signOut).mockRejectedValue(
          new Error("falha de storage"),
        );
      } else {
        vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
      }

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await act(async () => {
        for (let i = 0; i < 4; i++) await esperarMicrotarefas();
      });
      erroConsole.mockRestore();

      const final = aoAtualizar.mock.calls.at(-1)![0];
      expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
      expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(final.hasSession).toBe(false);
      expect(final.userId).toBeNull();
      expect(final.profile).toBeNull();
      expect(final.loading).toBe(false);
      expect(final.adminStatus).toBe("not-admin");
      expect(final.adminVerificacaoFalhou).toBe(false);
      expect(final.isPasswordRecovery).toBe(false);
      expect(localStorage.getItem("sb-teste-auth-token")).toBeNull();
      expect(
        localStorage.getItem("sb-teste-auth-token-code-verifier"),
      ).toBeNull();
      expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
      expect(localStorage.getItem("ikcous_orders_cache_conta-a")).toBeNull();
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      nome: "sessão tardia 403 + signOut retorna { error }",
      respostaGetUser: {
        data: { user: null },
        error: { status: 403, message: "Forbidden" },
      },
      modoFalhaSignOut: "error" as const,
    },
    {
      nome: "sessão tardia sem user + signOut lança exceção",
      respostaGetUser: { data: { user: null }, error: null },
      modoFalhaSignOut: "throw" as const,
    },
  ])(
    "$nome: limpa estado, profile, adminStatus e localStorage sem toast.error",
    async ({ respostaGetUser, modoFalhaSignOut }) => {
      vi.useFakeTimers();
      vi.resetModules();
      semearStorageDaSessao("conta-tardia");
      // Simula estado limpo antes do timeout de 3s para cair na sessão tardia.
      localStorage.removeItem("sb-teste-auth-token");

      const { AuthContext, AuthProvider } = await import(
        "@/contexts/AuthContext"
      );
      const { supabase } = await import("@/lib/supabase");
      const { toast } = await import("sonner");

      const getSessionAdiado = adiar<unknown>();
      vi.mocked(supabase.auth.getSession).mockReturnValue(
        getSessionAdiado.promessa as never,
      );
      vi.mocked(supabase.auth.getUser).mockResolvedValue(
        respostaGetUser as never,
      );
      vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never);
      vi.mocked(supabase.rpc).mockImplementation(((nome: string) => {
        if (nome === "get_my_complete_profile") {
          return Promise.resolve({
            data: [{ full_name: "Conta Tardia" }],
            error: null,
          });
        }
        return Promise.resolve({ data: false, error: null });
      }) as never);
      if (modoFalhaSignOut === "error") {
        vi.mocked(supabase.auth.signOut).mockResolvedValue({
          error: { message: "falha local" } as never,
        });
      } else {
        vi.mocked(supabase.auth.signOut).mockRejectedValue(
          new Error("falha local"),
        );
      }

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });

      // Grava token no localStorage como o SDK persistiria ao hidratar a sessão.
      localStorage.setItem(
        "sb-teste-auth-token",
        JSON.stringify({ access_token: "tok-conta-tardia" }),
      );
      await act(async () => {
        getSessionAdiado.resolver({
          data: { session: sessaoDe("conta-tardia") },
          error: null,
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      erroConsole.mockRestore();

      const final = aoAtualizar.mock.calls.at(-1)![0];
      expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);
      expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(final.hasSession).toBe(false);
      expect(final.userId).toBeNull();
      expect(final.profile).toBeNull();
      expect(final.loading).toBe(false);
      expect(final.adminStatus).toBe("not-admin");
      expect(localStorage.getItem("sb-teste-auth-token")).toBeNull();
      expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      nome: "boot normal (403)",
      respostaGetUser: {
        data: { user: null },
        error: { status: 403, message: "Forbidden" },
      },
    },
    {
      nome: "boot normal (else sem user)",
      respostaGetUser: { data: { user: null }, error: null },
    },
  ])(
    "troca concorrente para conta B durante signOut local no $nome NÃO derruba conta B nem limpa seu token",
    async ({ respostaGetUser }) => {
      vi.resetModules();
      semearStorageDaSessao("conta-a");
      const { AuthContext, AuthProvider } = await import(
        "@/contexts/AuthContext"
      );
      const { supabase } = await import("@/lib/supabase");

      let callbackAuth: AuthChangeCallback = () => {};
      vi.mocked(supabase.auth.onAuthStateChange).mockImplementation(((
        cb: AuthChangeCallback,
      ) => {
        callbackAuth = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }) as never);

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessaoDe("conta-a") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue(
        respostaGetUser as never,
      );

      const signOutPendente = adiar<{ error: { message: string } | null }>();
      vi.mocked(supabase.auth.signOut).mockReturnValue(
        signOutPendente.promessa as never,
      );
      vi.mocked(supabase.rpc).mockResolvedValue({
        data: false,
        error: null,
      } as never);

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await act(async () => {
        for (let i = 0; i < 4; i++) await esperarMicrotarefas();
      });

      // Boot já disparou signOut({ scope: "local" }) para conta-a e está aguardando.
      expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);

      // Conta B entra concorrentemente antes de o signOut de A terminar.
      localStorage.setItem(
        "sb-teste-auth-token",
        JSON.stringify({ access_token: "tok-conta-b" }),
      );
      await act(async () => {
        await callbackAuth("SIGNED_IN", sessaoDe("conta-b"));
        for (let i = 0; i < 4; i++) await esperarMicrotarefas();
      });
      expect(aoAtualizar.mock.calls.at(-1)![0].userId).toBe("conta-b");

      // Agora o signOut antigo de conta-a resolve com erro (sem SIGNED_OUT).
      await act(async () => {
        signOutPendente.resolver({ error: { message: "falha local" } });
        for (let i = 0; i < 4; i++) await esperarMicrotarefas();
      });
      erroConsole.mockRestore();

      const final = aoAtualizar.mock.calls.at(-1)![0];
      expect(final.hasSession).toBe(true);
      expect(final.userId).toBe("conta-b");
      expect(final.sessionUserId).toBe("conta-b");
      expect(localStorage.getItem("sb-teste-auth-token")).toContain(
        "tok-conta-b",
      );
    },
  );

  it.each([
    {
      nome: "CONTA-02 (AuthRetryableFetchError 502)",
      erro: new AuthRetryableFetchError("Service Unavailable", 502),
    },
    {
      nome: "CONTA-02b (AuthApiError 429)",
      erro: new AuthApiError(
        "Too Many Requests",
        429,
        "over_request_rate_limit",
      ),
    },
  ])(
    "preserva $nome: não chama signOut e mantém sessão e storage intactos",
    async ({ erro }) => {
      vi.resetModules();
      semearStorageDaSessao("conta-ativa");
      const { AuthContext, AuthProvider } = await import(
        "@/contexts/AuthContext"
      );
      const { supabase } = await import("@/lib/supabase");

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessaoDe("conta-ativa") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: null },
        error: erro,
      } as never);
      vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never);

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await act(async () => {
        for (let i = 0; i < 4; i++) await esperarMicrotarefas();
      });
      erroConsole.mockRestore();

      const final = aoAtualizar.mock.calls.at(-1)![0];
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
      expect(final.hasSession).toBe(true);
      expect(final.userId).toBe("conta-ativa");
      expect(localStorage.getItem("sb-teste-auth-token")).not.toBeNull();
      expect(localStorage.getItem("marketplace_cart_v1")).not.toBeNull();
    },
  );

  it("aparelho cheio (token só na memória) e encerramentosDaSessaoRef: boot com signOut falho esquece token da memória e barra CPF pendente de signUp em voo", async () => {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    const { localStorageSeguro } = await import("@/lib/armazenamento-seguro");
    const { CHAVE_CPF_PENDENTE } = await import(
      "@/lib/cpf-pendente-do-cadastro"
    );

    const getUserAdiado = adiar<{
      data: { user: null };
      error: { status: number; message: string };
    }>();
    const signUpAdiado = adiar<{
      data: { user: { id: string }; session: null };
      error: null;
    }>();

    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: sessaoDe("conta-a") as never },
      error: null,
    });
    vi.mocked(supabase.auth.getUser).mockReturnValue(
      getUserAdiado.promessa as never,
    );
    vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    } as never);
    vi.mocked(supabase.auth.signOut).mockResolvedValue({
      error: { message: "falha local" } as never,
    });
    vi.mocked(supabase.auth.signUp).mockReturnValue(
      signUpAdiado.promessa as never,
    );

    // Simula aparelho cheio para gravar o token só na cópia em memória.
    const spySetItem = vi
      .spyOn(localStorage, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      });
    const seguro = localStorageSeguro();
    seguro.setItem("sb-teste-auth-token", '{"access_token":"tok-mem"}');
    seguro.setItem("chave-nao-auth", "fica");
    spySetItem.mockRestore();

    const erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
    const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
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

    // Inicia um signUp com CPF antes de o boot encerrar a sessão.
    const promessaCadastro = aoAtualizar.mock.calls
      .at(-1)![0]
      .signUp(
        "novo@fixture.invalid",
        "senhaForte123",
        "Teste",
        "",
        "52998224725",
      );

    // Boot recebe 403 e signOut falha sem emitir SIGNED_OUT.
    await act(async () => {
      getUserAdiado.resolver({
        data: { user: null },
        error: { status: 403, message: "Forbidden" },
      });
      for (let i = 0; i < 4; i++) await esperarMicrotarefas();
    });
    erroConsole.mockRestore();

    // Token da memória foi esquecido; chave não-auth permanece.
    expect(seguro.getItem("sb-teste-auth-token")).toBeNull();
    expect(seguro.getItem("chave-nao-auth")).toBe("fica");

    // signUp antigo termina depois do encerramento do boot: não pode gravar CPF.
    await act(async () => {
      signUpAdiado.resolver({
        data: { user: { id: "novo-user" }, session: null },
        error: null,
      });
      await promessaCadastro;
    });
    expect(localStorage.getItem(CHAVE_CPF_PENDENTE)).toBeNull();
  });

  it("troca concorrente para conta B durante signOut local na sessão tardia NÃO derruba conta B", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");

    let callbackAuth: AuthChangeCallback = () => {};
    vi.mocked(supabase.auth.onAuthStateChange).mockImplementation(((
      cb: AuthChangeCallback,
    ) => {
      callbackAuth = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);

    const getSessionAdiado = adiar<unknown>();
    const signOutPendente = adiar<{ error: { message: string } | null }>();
    vi.mocked(supabase.auth.getSession).mockReturnValue(
      getSessionAdiado.promessa as never,
    );
    vi.mocked(supabase.auth.getUser).mockResolvedValue({
      data: { user: null },
      error: { status: 403, message: "Forbidden" },
    } as never);
    vi.mocked(supabase.auth.signOut).mockReturnValue(
      signOutPendente.promessa as never,
    );
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: false,
      error: null,
    } as never);

    const erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});
    const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await act(async () => {
      getSessionAdiado.resolver({
        data: { session: sessaoDe("conta-tardia-a") },
        error: null,
      });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(supabase.auth.signOut).toHaveBeenCalledTimes(1);

    // Conta B entra antes de signOut da sessão tardia resolver.
    localStorage.setItem(
      "sb-teste-auth-token",
      JSON.stringify({ access_token: "tok-conta-b" }),
    );
    await act(async () => {
      await callbackAuth("SIGNED_IN", sessaoDe("conta-b"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(aoAtualizar.mock.calls.at(-1)![0].userId).toBe("conta-b");

    await act(async () => {
      signOutPendente.resolver({ error: { message: "falha local" } });
      await vi.advanceTimersByTimeAsync(0);
    });
    erroConsole.mockRestore();

    const final = aoAtualizar.mock.calls.at(-1)![0];
    expect(final.hasSession).toBe(true);
    expect(final.userId).toBe("conta-b");
    expect(localStorage.getItem("sb-teste-auth-token")).toContain(
      "tok-conta-b",
    );
  });
});
