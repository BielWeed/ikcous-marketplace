// @vitest-environment jsdom
//
// Os rascunhos do formulário de endereço ficam em `sessionStorage` por conta/
// convidado e por endereço. No "Sair" (`SIGNED_OUT` e `logout()` mesmo com
// `signOut()` falhando) e na troca direta de conta (A -> B), todos os rascunhos
// de endereço da aba são apagados — inclusive na cópia em memória quando o
// `sessionStorage` está bloqueado. Chaves de outros prefixos continuam intactas,
// e `SIGNED_IN` reemitido para a mesma conta (volta à aba) não apaga o rascunho.
import { act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import { PREFIXO_DO_RASCUNHO_DO_ENDERECO } from "@/lib/limpar-rascunhos-do-endereco";
import {
  type RascunhoDoEndereco,
  lerRascunhoDoEndereco,
  limparTodosOsRascunhosDoEndereco,
  salvarRascunhoDoEndereco,
} from "@/lib/rascunho-do-endereco";

const CHAVE_PARECIDA = `outro:${PREFIXO_DO_RASCUNHO_DO_ENDERECO}u:user-a:novo`;
const CHAVE_DE_OUTRO_PREFIXO = "preferencia_da_aba";

const RASCUNHO: RascunhoDoEndereco = {
  name: "Casa",
  cep: "38500-000",
  street: "Rua Tiradentes",
  number: "100",
  complement: "Apto 4",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "Perto da praça",
  recipient_name: "Maria Silva",
  is_default: false,
  destinatarioEditado: true,
  apelidoOutro: false,
  camposAbertos: false,
  referenciaAberta: true,
  cepAssociado: "38500000",
  camposEditadosAMao: [],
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
  readonly authContext: React.Context<any>;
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

function sessaoDe(userId: string) {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `sessao-teste-${userId}`,
  };
}

function chavesDeRascunho(): string[] {
  const s = globalThis.sessionStorage;
  const chaves: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const chave = s.key(i);
    if (chave?.startsWith(PREFIXO_DO_RASCUNHO_DO_ENDERECO)) chaves.push(chave);
  }
  return chaves;
}

function guardarRascunhos() {
  const s = globalThis.sessionStorage;
  salvarRascunhoDoEndereco(s, "user-a", null, RASCUNHO);
  salvarRascunhoDoEndereco(s, "user-a", "end-1", RASCUNHO);
  salvarRascunhoDoEndereco(s, "user-b", "end-2", RASCUNHO);
  salvarRascunhoDoEndereco(s, null, null, RASCUNHO);
  s.setItem(CHAVE_PARECIDA, "fica");
  s.setItem(CHAVE_DE_OUTRO_PREFIXO, "fica");
  expect(chavesDeRascunho()).toHaveLength(4);
  expect(lerRascunhoDoEndereco(s, "user-a", "end-1")?.street).toBe(
    "Rua Tiradentes",
  );
}

function conferirSoOsRascunhosSairam() {
  const s = globalThis.sessionStorage;
  expect(chavesDeRascunho()).toEqual([]);
  expect(lerRascunhoDoEndereco(s, "user-a", null)).toBeNull();
  expect(lerRascunhoDoEndereco(s, "user-a", "end-1")).toBeNull();
  expect(lerRascunhoDoEndereco(s, null, null)).toBeNull();
  expect(s.getItem(CHAVE_PARECIDA)).toBe("fica");
  expect(s.getItem(CHAVE_DE_OUTRO_PREFIXO)).toBe("fica");
}

describe("rascunho do endereço — limpo no logout e na troca de conta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    limparTodosOsRascunhosDoEndereco();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    try {
      globalThis.sessionStorage.clear();
    } catch {
      // No caso de armazenamento bloqueado o acesso lança de propósito.
    }
    limparTodosOsRascunhosDoEndereco();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarLogado() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");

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

    return { callback: () => callback, aoAtualizar };
  }

  it("SIGNED_OUT apaga todos os rascunhos de endereço e preserva outros prefixos", async () => {
    const { callback, aoAtualizar } = await montarLogado();
    expect(ultimoEstado(aoAtualizar)?.userId).toBe("user-a");
    guardarRascunhos();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    conferirSoOsRascunhosSairam();
  });

  it("logout() com signOut() falhando (rede caída) também apaga os rascunhos", async () => {
    const { aoAtualizar } = await montarLogado();
    const { supabase } = await import("@/lib/supabase");
    guardarRascunhos();
    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });

    const { logout } = ultimoEstado(aoAtualizar)!;
    await act(async () => {
      await logout();
      await esperarMicrotarefas();
    });

    conferirSoOsRascunhosSairam();
  });

  it("troca direta de conta (user-a -> user-b) apaga os rascunhos da aba", async () => {
    const { callback } = await montarLogado();
    guardarRascunhos();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_IN", sessaoDe("user-b"));
      await esperarMicrotarefas();
    });

    conferirSoOsRascunhosSairam();
  });

  it("SIGNED_IN reemitido para a mesma conta (volta à aba) preserva o rascunho", async () => {
    const { callback } = await montarLogado();
    guardarRascunhos();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_IN", sessaoDe("user-a"));
      await esperarMicrotarefas();
    });

    expect(
      lerRascunhoDoEndereco(globalThis.sessionStorage, "user-a", "end-1")
        ?.street,
    ).toBe("Rua Tiradentes");
  });

  it("sessionStorage bloqueado (SecurityError): logout não lança e limpa a cópia em memória", async () => {
    const { callback } = await montarLogado();
    const { sessionStorageSeguro: sessaoDoModulo } = await import(
      "@/lib/armazenamento-seguro"
    );
    const {
      lerRascunhoDoEndereco: lerDoModulo,
      salvarRascunhoDoEndereco: salvarNoModulo,
    } = await import("@/lib/rascunho-do-endereco");

    const descOriginal = Object.getOwnPropertyDescriptor(
      globalThis,
      "sessionStorage",
    );
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("bloqueado", "SecurityError");
      },
    });
    try {
      // Com sessionStorage bloqueado, a cópia em memória de sessionStorageSeguro
      // guarda o rascunho durante a sessão e precisa sumir no logout.
      salvarNoModulo(sessaoDoModulo(), "user-a", null, RASCUNHO);
      expect(lerDoModulo(sessaoDoModulo(), "user-a", null)?.street).toBe(
        "Rua Tiradentes",
      );

      const cb = callback();
      await act(async () => {
        cb("SIGNED_OUT", null);
        await esperarMicrotarefas();
      });

      expect(lerDoModulo(sessaoDoModulo(), "user-a", null)).toBeNull();
      // Também confirma que a referência estática fora do resetModules não lança.
      expect(
        lerRascunhoDoEndereco(sessionStorageSeguro(), "user-a", null),
      ).toBeNull();
    } finally {
      if (descOriginal) {
        Object.defineProperty(globalThis, "sessionStorage", descOriginal);
      }
    }
  });
});
