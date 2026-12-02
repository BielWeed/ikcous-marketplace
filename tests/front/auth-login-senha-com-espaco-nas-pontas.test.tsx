// @vitest-environment jsdom
//
// A lojista nova recebe a senha provisória (25 símbolos) por WhatsApp e a cola
// no login do painel. O WhatsApp/colagem costuma deixar espaço ou quebra de
// linha no começo ou no fim, e o login mandava a senha CRUA: "senha incorreta"
// com a senha certa, e o "Esqueceu a senha?" dela não tem caminho.
//
// Regra que estes testes seguram (AuthContext.login, o ponto único usado pelo
// painel e pela vitrine):
//   1. tenta SEMPRE primeiro a senha exatamente como digitada;
//   2. só se essa tentativa voltar "credenciais inválidas" E a senha tiver
//      espaço/quebra de linha nas pontas, tenta UMA segunda vez, aparada;
//   3. nunca mais de duas chamadas; outra causa de erro (conta banida, e-mail
//      não confirmado, 429) NÃO tenta de novo;
//   4. a mensagem de erro é a mesma de antes; a senha nunca vai para o log.
//
// Mesmo padrão de auth-mensagem-traduzida.test.tsx (Sonda + createRoot sobre o
// AuthContext real, supabase mockado). Todas as senhas aqui são inventadas.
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

const SENHA = "Xk9-teste-inventada-Q7!zz"; // valor de teste, não é senha real
const EMAIL = "dona@example.com";

const CREDENCIAIS_INVALIDAS = {
  status: 400,
  code: "invalid_credentials",
  message: "Invalid login credentials",
};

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
  login: (
    email: string,
    senha: string,
    audience: "customer" | "admin",
  ) => Promise<{ success: boolean; error?: any; message?: string }>;
}

function Sonda({
  authContext,
  aoAtualizar,
}: {
  readonly authContext: React.Context<any>;
  readonly aoAtualizar: (snapshot: Snapshot) => void;
}) {
  const ctx = useContext(authContext) as Snapshot;
  aoAtualizar({ login: ctx.login });
  return null;
}

describe("AuthContext.login — senha provisória colada com espaço ou quebra de linha nas pontas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");

    (
      supabase.auth.getSession as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ data: { session: null }, error: null });
    (
      supabase.auth.onAuthStateChange as unknown as ReturnType<typeof vi.fn>
    ).mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });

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

    const { login } = aoAtualizar.mock.calls.at(-1)![0] as Snapshot;
    const entrar = supabase.auth.signInWithPassword as unknown as ReturnType<
      typeof vi.fn
    >;
    return { login, entrar };
  }

  async function chamar(
    login: Snapshot["login"],
    senha: string,
    audience: "customer" | "admin" = "admin",
  ) {
    let resultado!: Awaited<ReturnType<Snapshot["login"]>>;
    await act(async () => {
      resultado = await login(EMAIL, senha, audience);
    });
    return resultado;
  }

  // Simula o GoTrue: só a senha exata guardada entra.
  function contaComSenha(entrar: ReturnType<typeof vi.fn>, guardada: string) {
    entrar.mockImplementation(async ({ password }: { password: string }) =>
      password === guardada
        ? { data: { user: {}, session: {} }, error: null }
        : { data: { user: null, session: null }, error: CREDENCIAIS_INVALIDAS },
    );
  }

  it("espaço no fim: a 1a tentativa (crua) falha, a 2a (aparada) entra, e foram só 2 chamadas", async () => {
    const { login, entrar } = await montar();
    contaComSenha(entrar, SENHA);

    const resultado = await chamar(login, `${SENHA} `);

    expect(resultado).toEqual({ success: true });
    expect(entrar).toHaveBeenCalledTimes(2);
    expect(entrar.mock.calls[0][0]).toEqual({
      email: EMAIL,
      password: `${SENHA} `,
    });
    expect(entrar.mock.calls[1][0]).toEqual({ email: EMAIL, password: SENHA });
  });

  it("quebra de linha no começo e no fim (colagem do WhatsApp) também entra na 2a tentativa", async () => {
    const { login, entrar } = await montar();
    contaComSenha(entrar, SENHA);

    const resultado = await chamar(login, `\n ${SENHA}\r\n`);

    expect(resultado.success).toBe(true);
    expect(entrar).toHaveBeenCalledTimes(2);
    expect(entrar.mock.calls[1][0].password).toBe(SENHA);
  });

  it("a vitrine (audience customer) usa o mesmo ponto: entra na 2a tentativa", async () => {
    const { login, entrar } = await montar();
    contaComSenha(entrar, SENHA);

    const resultado = await chamar(login, `${SENHA}\n`, "customer");

    expect(resultado.success).toBe(true);
    expect(entrar).toHaveBeenCalledTimes(2);
  });

  it("senha exata, sem espaço: entra na 1a e faz UMA chamada só", async () => {
    const { login, entrar } = await montar();
    contaComSenha(entrar, SENHA);

    const resultado = await chamar(login, SENHA);

    expect(resultado).toEqual({ success: true });
    expect(entrar).toHaveBeenCalledTimes(1);
    expect(entrar.mock.calls[0][0].password).toBe(SENHA);
  });

  it("senha cadastrada COM espaço no fim, digitada igual: entra na 1a, sem aparar (a crua vence)", async () => {
    const { login, entrar } = await montar();
    contaComSenha(entrar, `${SENHA} `);

    const resultado = await chamar(login, `${SENHA} `);

    expect(resultado.success).toBe(true);
    expect(entrar).toHaveBeenCalledTimes(1);
    expect(entrar.mock.calls[0][0].password).toBe(`${SENHA} `);
  });

  it("senha ERRADA com espaço: no máximo 2 chamadas, e a mensagem é a mesma de hoje", async () => {
    const { login, entrar } = await montar();
    vi.spyOn(console, "error").mockImplementation(() => {});
    contaComSenha(entrar, SENHA);

    const admin = await chamar(login, "errada-inventada-1 ");
    expect(admin.success).toBe(false);
    expect(admin.error).toEqual(CREDENCIAIS_INVALIDAS);
    expect(admin.message).toBe(
      "E-mail ou senha incorretos. Verifique suas credenciais.",
    );
    expect(entrar).toHaveBeenCalledTimes(2);

    entrar.mockClear();
    const cliente = await chamar(login, " errada-inventada-2", "customer");
    expect(cliente.success).toBe(false);
    expect(cliente.error).toEqual(CREDENCIAIS_INVALIDAS);
    expect(cliente.message).toMatch(/e-?mail ou senha incorretos/i);
    expect(entrar).toHaveBeenCalledTimes(2);
  });

  // O detector de "credenciais inválidas" do login aceita QUALQUER um dos dois
  // sinais (`code` OU texto da `message`), de propósito: o GoTrue antigo não manda
  // `code`, e uma versão nova pode trocar o texto. Se um dos dois sinais sumir do
  // código, a 2a tentativa com a senha aparada deixa de existir só para quem o
  // servidor sinaliza por aquele campo, e a lojista volta a ver "senha incorreta"
  // com a senha certa colada do WhatsApp (caça de mutantes de 02/12/2026, L3/L3b:
  // o teste acima monta o erro com os DOIS campos e não distingue).
  it.each([
    [
      "só o `code` diz que é credencial inválida (texto traduzido)",
      {
        status: 400,
        code: "invalid_credentials",
        message: "Credenciais inválidas",
      },
    ],
    [
      "só o texto da `message` diz que é credencial inválida (GoTrue sem `code`)",
      { status: 400, message: "Invalid login credentials" },
    ],
  ])(
    "senha com espaço, e %s: ainda faz a 2a tentativa aparada e entra",
    async (_nome, erro) => {
      const { login, entrar } = await montar();
      entrar.mockImplementation(async ({ password }: { password: string }) =>
        password === SENHA
          ? { data: { user: {}, session: {} }, error: null }
          : { data: { user: null, session: null }, error: erro },
      );

      const resultado = await chamar(login, `${SENHA} `);

      expect(resultado).toEqual({ success: true });
      expect(entrar).toHaveBeenCalledTimes(2);
      expect(entrar.mock.calls[1][0].password).toBe(SENHA);
    },
  );

  it("senha ERRADA sem espaço nas pontas: UMA chamada só (nada a aparar)", async () => {
    const { login, entrar } = await montar();
    vi.spyOn(console, "error").mockImplementation(() => {});
    contaComSenha(entrar, SENHA);

    const resultado = await chamar(login, "errada-inventada-3");

    expect(resultado.success).toBe(false);
    expect(entrar).toHaveBeenCalledTimes(1);
  });

  it("senha só de espaços: não tenta a 2a vez com senha vazia", async () => {
    const { login, entrar } = await montar();
    vi.spyOn(console, "error").mockImplementation(() => {});
    contaComSenha(entrar, SENHA);

    const resultado = await chamar(login, "   \n ");

    expect(resultado.success).toBe(false);
    expect(entrar).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "conta banida (400, user_banned)",
      { status: 400, code: "user_banned", message: "User is banned" },
    ],
    [
      "e-mail não confirmado (400, email_not_confirmed)",
      {
        status: 400,
        code: "email_not_confirmed",
        message: "Email not confirmed",
      },
    ],
    [
      "limite de tentativas (429)",
      { status: 429, code: "over_request_rate_limit", message: "Too many" },
    ],
    ["erro do servidor (500)", { status: 500, message: "boom" }],
  ])(
    "%s com espaço na senha: NÃO tenta de novo (uma chamada só)",
    async (_nome, erro) => {
      const { login, entrar } = await montar();
      vi.spyOn(console, "error").mockImplementation(() => {});
      entrar.mockResolvedValue({
        data: { user: null, session: null },
        error: erro,
      });

      const resultado = await chamar(login, `${SENHA} `);

      expect(resultado.success).toBe(false);
      expect(resultado.error).toEqual(erro);
      expect(entrar).toHaveBeenCalledTimes(1);
    },
  );

  it("a 2a tentativa que cai num 429 mostra o aviso de limite, sem uma 3a chamada", async () => {
    const { login, entrar } = await montar();
    vi.spyOn(console, "error").mockImplementation(() => {});
    entrar
      .mockResolvedValueOnce({
        data: { user: null, session: null },
        error: CREDENCIAIS_INVALIDAS,
      })
      .mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { status: 429, message: "Too many requests" },
      });

    const resultado = await chamar(login, `${SENHA} `);

    expect(resultado.success).toBe(false);
    expect(resultado.message).toMatch(/muitas tentativas/i);
    expect(entrar).toHaveBeenCalledTimes(2);
  });

  it("a 2a tentativa que lança (rede) no login da vitrine devolve a frase genérica, sem estourar", async () => {
    const { login, entrar } = await montar();
    vi.spyOn(console, "error").mockImplementation(() => {});
    entrar
      .mockResolvedValueOnce({
        data: { user: null, session: null },
        error: CREDENCIAIS_INVALIDAS,
      })
      .mockRejectedValueOnce(new Error("rede caiu"));

    const resultado = await chamar(login, `${SENHA} `, "customer");

    expect(resultado.success).toBe(false);
    expect(resultado.message).toMatch(/não foi possível entrar agora/i);
    expect(entrar).toHaveBeenCalledTimes(2);
  });

  it("a senha nunca vai para o log, nem a crua nem a aparada", async () => {
    const { login, entrar } = await montar();
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "log").mockImplementation(() => {});
    contaComSenha(entrar, "outra-senha-inventada");

    await chamar(login, `${SENHA} `);

    const tudo = JSON.stringify([
      ...erro.mock.calls,
      ...aviso.mock.calls,
      ...info.mock.calls,
    ]);
    expect(tudo).not.toContain(SENHA);
  });
});
