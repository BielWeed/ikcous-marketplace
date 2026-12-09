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
    Reflect.deleteProperty(navigator, "serviceWorker");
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

  // ---------------------------------------------------------------------------
  // PUSH dos outros aparelhos (09/12/2026). Web Push não usa sessão: derrubar
  // a sessão do celular roubado NÃO para o aviso no bloqueio de tela (nome da
  // cliente e valor de cada pedido novo). O que para é apagar a linha da conta
  // em `push_subscriptions`. Apaga as da MESMA conta que não são deste aparelho.
  // ---------------------------------------------------------------------------
  const ENDPOINT_DESTE_APARELHO = "https://push.exemplo/este-aparelho";

  type Filtro = readonly ["eq" | "neq", string, unknown];

  // Dublê do `.delete().eq(...).neq(...)` do supabase: registra cada filtro,
  // devolve `resultado` quando aguardado (como o builder de verdade, que é
  // "thenable") e deixa ver a ordem em relação ao `signOut`.
  function dublarApagarPush(resultado: unknown = { error: null }) {
    const filtros: Filtro[] = [];
    // Uma Promise de verdade com `eq`/`neq` pendurados: aguardável como o
    // builder do supabase, e a cada chamada devolve a mesma cadeia.
    const cadeia: Promise<unknown> & {
      eq: (coluna: string, valor: unknown) => unknown;
      neq: (coluna: string, valor: unknown) => unknown;
    } = Object.assign(Promise.resolve(resultado), {
      eq: (coluna: string, valor: unknown) => {
        filtros.push(["eq", coluna, valor]);
        return cadeia;
      },
      neq: (coluna: string, valor: unknown) => {
        filtros.push(["neq", coluna, valor]);
        return cadeia;
      },
    });
    const apagar = vi.fn(() => cadeia);
    return { apagar, filtros };
  }

  function ligarDubleDoBanco(
    supabase: { from: unknown },
    apagar: ReturnType<typeof vi.fn>,
  ) {
    (supabase.from as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      delete: apagar,
    } as never);
  }

  function chamadasAoPush(supabase: { from: unknown }) {
    const chamadas = (supabase.from as unknown as ReturnType<typeof vi.fn>).mock
      .calls as unknown[][];
    return chamadas.filter((chamada) => chamada[0] === "push_subscriptions");
  }

  // O navegador deste aparelho: `getSubscription` devolve o que o teste manda.
  function simularNavegadorComPush(
    getSubscription: () => Promise<{ endpoint: string } | null>,
  ) {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistration: () =>
          Promise.resolve({ pushManager: { getSubscription } }),
      },
    });
    vi.stubGlobal("PushManager", class {});
  }

  const trocaConfirmadaDe = (id: string) =>
    ({ data: { user: { id } }, error: null }) as never;

  async function trocarSenhaComPushNoBanco(opcoes?: {
    sessao?: boolean;
    resposta?: never;
    resultadoDoDelete?: unknown;
    signOut?: "ok" | "erro" | "lanca";
  }) {
    const sessao =
      opcoes?.sessao === false
        ? null
        : { access_token: "token-deste-aparelho", user: { id: "user-1" } };
    const montado = await montar(sessao);
    const { supabase } = montado;
    vi.mocked(supabase.auth.updateUser).mockResolvedValue(
      opcoes?.resposta ?? trocaConfirmadaDe("user-1"),
    );
    const modo = opcoes?.signOut ?? "ok";
    if (modo === "ok") {
      vi.mocked(supabase.auth.signOut).mockResolvedValue({
        error: null,
      } as never);
    } else if (modo === "erro") {
      vi.mocked(supabase.auth.signOut).mockResolvedValue({
        error: { message: "rede caida", status: 500 },
      } as never);
    } else {
      vi.mocked(supabase.auth.signOut).mockRejectedValue(new Error("sdk"));
    }
    const banco = dublarApagarPush(opcoes?.resultadoDoDelete);
    ligarDubleDoBanco(supabase, banco.apagar);
    return { ...montado, ...banco };
  }

  it("push: apaga as inscrições da MESMA conta que NÃO são deste aparelho (eq user_id, neq endpoint) e só depois da derrubada das sessões", async () => {
    simularNavegadorComPush(() =>
      Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
    );
    const { supabase, toast, updatePassword, apagar, filtros } =
      await trocarSenhaComPushNoBanco();

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("Nova Senha 1");
    });

    expect(resultado).toBe(true);
    expect(chamadasAoPush(supabase)).toHaveLength(1);
    expect(apagar).toHaveBeenCalledTimes(1);
    expect(filtros).toEqual([
      ["eq", "user_id", "user-1"],
      ["neq", "endpoint", ENDPOINT_DESTE_APARELHO],
    ]);
    // O endpoint deste aparelho NUNCA entra como alvo do delete (só como neq).
    expect(filtros).not.toContainEqual([
      "eq",
      "endpoint",
      ENDPOINT_DESTE_APARELHO,
    ]);
    // Sessões primeiro: com a sessão do ladrão ainda viva, o app aberto nele
    // religaria o aviso logo depois de apagado.
    expect(
      vi.mocked(supabase.auth.signOut).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(supabase.from).mock.invocationCallOrder[0]);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("push: este aparelho SEM inscrição no navegador — apaga todas as da conta (sem neq)", async () => {
    simularNavegadorComPush(() => Promise.resolve(null));
    const { updatePassword, filtros } = await trocarSenhaComPushNoBanco();

    await act(async () => {
      await updatePassword("Nova Senha 1");
    });

    expect(filtros).toEqual([["eq", "user_id", "user-1"]]);
  });

  it("push: navegador sem push (sem service worker) — apaga todas as da conta, sempre com o filtro de user_id", async () => {
    // Sem `navigator.serviceWorker` (jsdom padrão): este aparelho não tem
    // inscrição, nada a preservar.
    const { updatePassword, filtros } = await trocarSenhaComPushNoBanco();

    await act(async () => {
      await updatePassword("Nova Senha 1");
    });

    expect(filtros).toEqual([["eq", "user_id", "user-1"]]);
  });

  it("push: não consegue saber qual é a inscrição deste aparelho (getSubscription falha) — NÃO apaga nada, e a troca vale", async () => {
    simularNavegadorComPush(() => Promise.reject(new Error("navegador")));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { supabase, toast, updatePassword } =
      await trocarSenhaComPushNoBanco();

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("Nova Senha 1");
    });

    expect(resultado).toBe(true);
    // Apagar sem saber poderia apagar a inscrição DESTE aparelho: não se
    // destrói o que não se sabe.
    expect(chamadasAoPush(supabase)).toHaveLength(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("push: a resposta da troca sem id — usa a conta da sessão deste aparelho", async () => {
    simularNavegadorComPush(() =>
      Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
    );
    const { updatePassword, filtros } = await trocarSenhaComPushNoBanco({
      resposta: trocaConfirmada,
    });

    await act(async () => {
      await updatePassword("Nova Senha 1");
    });

    expect(filtros).toEqual([
      ["eq", "user_id", "user-1"],
      ["neq", "endpoint", ENDPOINT_DESTE_APARELHO],
    ]);
  });

  it("push: SEM saber de qual conta (resposta sem id e sem sessão) — não chama o banco (sem filtro de user_id um admin apagaria a frota inteira)", async () => {
    const { supabase, toast, updatePassword } = await trocarSenhaComPushNoBanco(
      { sessao: false, resposta: trocaConfirmada },
    );

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("Nova Senha 1");
    });

    expect(resultado).toBe(true);
    expect(chamadasAoPush(supabase)).toHaveLength(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("push: o banco devolve erro — a troca vale (true, sem toast de erro), o erro vai para o console e a senha não vaza", async () => {
    simularNavegadorComPush(() =>
      Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
    );
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { toast, updatePassword, apagar } = await trocarSenhaComPushNoBanco({
      resultadoDoDelete: { error: { message: "rls negou", code: "42501" } },
    });

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("senha-secreta-nao-vaza-2");
    });

    expect(resultado).toBe(true);
    expect(apagar).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
    const registrado = [
      ...aviso.mock.calls,
      ...vi.mocked(console.error).mock.calls,
    ]
      .map((chamada) => chamada.map(String).join(" "))
      .join("\n");
    expect(registrado).toContain("rls negou");
    expect(registrado).not.toContain("senha-secreta-nao-vaza-2");
  });

  it("push: o banco LANÇA exceção — a troca vale (true, sem toast de erro)", async () => {
    simularNavegadorComPush(() =>
      Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { supabase, toast, updatePassword } =
      await trocarSenhaComPushNoBanco();
    (supabase.from as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (() => {
        throw new Error("rede-do-banco");
      }) as never,
    );

    let resultado = false;
    await act(async () => {
      resultado = await updatePassword("Nova Senha 1");
    });

    expect(resultado).toBe(true);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Senha atualizada com sucesso!",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("push: o banco pendurado na rede — a tela não espera para sempre (true no prazo, sem toast de erro)", async () => {
    simularNavegadorComPush(() =>
      Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { toast, updatePassword, apagar } = await trocarSenhaComPushNoBanco({
      resultadoDoDelete: new Promise(() => {}),
    });
    vi.useFakeTimers();

    let resultado: boolean | undefined;
    await act(async () => {
      void updatePassword("Nova Senha 1").then((valor) => {
        resultado = valor;
      });
      await vi.advanceTimersByTimeAsync(PRAZO_DA_AUTENTICACAO_MS);
    });

    expect(apagar).toHaveBeenCalledTimes(1);
    expect(resultado).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ["devolve erro", "erro"],
    ["lança exceção", "lanca"],
  ] as const)(
    "push: a derrubada das sessões %s — as inscrições da conta saem do mesmo jeito (o vazamento não depende da rede da derrubada)",
    async (_nome, modo) => {
      simularNavegadorComPush(() =>
        Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
      );
      const { updatePassword, filtros } = await trocarSenhaComPushNoBanco({
        signOut: modo,
      });

      let resultado = false;
      await act(async () => {
        resultado = await updatePassword("Nova Senha 1");
      });

      expect(resultado).toBe(true);
      expect(filtros).toEqual([
        ["eq", "user_id", "user-1"],
        ["neq", "endpoint", ENDPOINT_DESTE_APARELHO],
      ]);
    },
  );

  it.each([
    ["senha fraca", { code: "weak_password", message: "x", status: 422 }],
    ["erro sem causa conhecida", { message: "x", status: 500 }],
  ])(
    "push: troca RECUSADA (%s) — não apaga inscrição nenhuma",
    async (_nome, erro) => {
      simularNavegadorComPush(() =>
        Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
      );
      const { supabase, updatePassword, apagar } =
        await trocarSenhaComPushNoBanco();
      vi.mocked(supabase.auth.updateUser).mockResolvedValue({
        data: { user: null },
        error: erro,
      } as never);

      let resultado = true;
      await act(async () => {
        resultado = await updatePassword("senha-ficticia-1");
      });

      expect(resultado).toBe(false);
      expect(apagar).not.toHaveBeenCalled();
      expect(chamadasAoPush(supabase)).toHaveLength(0);
    },
  );

  it("push: trocar duas vezes — cada troca apaga de novo só as de fora (idempotente: apagar o que já não existe não é erro)", async () => {
    simularNavegadorComPush(() =>
      Promise.resolve({ endpoint: ENDPOINT_DESTE_APARELHO }),
    );
    const { updatePassword, apagar, filtros } =
      await trocarSenhaComPushNoBanco();

    await act(async () => {
      await updatePassword("senha-ficticia-1");
    });
    await act(async () => {
      await updatePassword("senha-ficticia-2");
    });

    expect(apagar).toHaveBeenCalledTimes(2);
    expect(filtros).toEqual([
      ["eq", "user_id", "user-1"],
      ["neq", "endpoint", ENDPOINT_DESTE_APARELHO],
      ["eq", "user_id", "user-1"],
      ["neq", "endpoint", ENDPOINT_DESTE_APARELHO],
    ]);
  });
});
