// @vitest-environment jsdom
//
// Issue #122 — dois defeitos da mesma família em AuthContext.tsx: (1) `logout`
// só limpa estado no caminho feliz do `supabase.auth.signOut()` — com a rede
// caída, `signOut` devolve erro e o `else` que limpa nunca roda, então o app
// fica "logado" e o token continua no `localStorage`; (2) o listener de
// `SIGNED_OUT` limpa `'app.favorites'` (chave morta, zero writers) e nunca
// toca `ikcous_orders_cache_${userId}` nem `ikcous_addresses_cache_${userId}`
// — dado pessoal (pedidos, CEP, rua, número, destinatário) sobrevive ao
// logout num dispositivo compartilhado.
//
// Mesmo padrão de tests/front/auth-admin-check.test.tsx: sem
// @testing-library/react (vitest.config.ts documenta a escolha), `createRoot`
// + `act` puro do React, e uma Sonda que REPORTA o contexto por callback (não
// por mutação de variável fechada — é isso que `react-hooks/globals` reprova).
// `vi.resetModules()` + `await import(...)` só para `@/contexts/AuthContext`,
// pelo mesmo motivo do outro arquivo: `checkInFlight`/`initPromise` são
// variáveis de módulo, compartilhadas entre instâncias de `AuthProvider` que
// reimportem o MESMO módulo.
import { criarGerenciadorDeChave } from "@/lib/chave-do-pedido";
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

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão de
// auth-admin-check.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Snapshot {
  hasSession: boolean;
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
    session: unknown;
    user: { id: string } | null;
    logout: () => Promise<void>;
  };
  aoAtualizar({
    hasSession: !!ctx.session,
    userId: ctx.user?.id ?? null,
    logout: ctx.logout,
  });
  return null;
}

function ultimoEstado(
  aoAtualizar: ReturnType<typeof vi.fn>,
): Snapshot | undefined {
  const chamadas = aoAtualizar.mock.calls;
  return chamadas.at(-1)?.[0];
}

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function montarProvider() {
  vi.resetModules();
  const { AuthContext, AuthProvider } = await import("@/contexts/AuthContext");
  return { AuthContext, AuthProvider };
}

// Node 25 pisa em `localStorage` global antes do jsdom — mesmo contorno de
// auth-admin-check.test.tsx.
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

function todasAsChaves(): string[] {
  const chaves: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k) chaves.push(k);
  }
  return chaves;
}

function sessaoDe(userId: string) {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `tok-${userId}`,
  };
}

describe("AuthContext — limpeza local de sessão (issue #122)", () => {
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
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Monta o Provider sem sessão inicial, captura o callback do
   * `onAuthStateChange` para simular eventos manualmente, e loga o
   * user-a via SIGNED_IN — igual ao padrão de auth-admin-check.test.tsx. */
  async function montarLogado() {
    const { AuthContext, AuthProvider } = await montarProvider();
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

    // Loga user-a — simula a sessão viva de quem vai clicar em "Sair".
    await act(async () => {
      callback("SIGNED_IN", sessaoDe("user-a"));
      await esperarMicrotarefas();
    });

    return { supabase, callback: () => callback, aoAtualizar };
  }

  it("1. signOut() devolvendo erro (rede caída) deixa o app deslogado, sem chave -auth-token nem -code-verifier", async () => {
    const { supabase, aoAtualizar } = await montarLogado();
    expect(ultimoEstado(aoAtualizar)?.userId).toBe("user-a");

    // Chaves de sessão do supabase-js, como as que ele persiste de verdade.
    localStorage.setItem(
      "sb-teste-auth-token",
      JSON.stringify({ access_token: "tok-user-a" }),
    );
    localStorage.setItem("sb-teste-code-verifier", "verificador-pkce");

    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });

    const estado = ultimoEstado(aoAtualizar)!;
    await act(async () => {
      await estado.logout();
      await esperarMicrotarefas();
    });

    const final = ultimoEstado(aoAtualizar)!;
    expect(final.hasSession).toBe(false);
    expect(final.userId).toBeNull();

    const restantes = todasAsChaves();
    expect(restantes.some((k) => k.includes("-auth-token"))).toBe(false);
    expect(restantes.some((k) => k.includes("-code-verifier"))).toBe(false);
  });

  // Aparelho cheio: `setItem` lança e o armazenamento seguro guarda numa cópia
  // em memória. O Sair apagava só o `localStorage` cru e a cópia sobrevivia.
  describe("com o aparelho cheio (cópia em memória do armazenamento seguro)", () => {
    function encherOAparelho() {
      vi.spyOn(localStorage, "setItem").mockImplementation(() => {
        throw new DOMException(
          "The quota has been exceeded.",
          "QuotaExceededError",
        );
      });
    }

    // O `signOut` do supabase-js que dá certo emite SIGNED_OUT (é o listener
    // que limpa os dados locais); o dublê precisa fazer o mesmo.
    function sairComSucessoComoOSdk(
      supabase: Awaited<ReturnType<typeof montarLogado>>["supabase"],
      callback: () => AuthChangeCallback,
    ) {
      vi.mocked(supabase.auth.signOut).mockImplementation(async () => {
        await callback()("SIGNED_OUT", null);
        return { error: null };
      });
    }

    it("1c. Sair apaga o CEP da conta que saiu mesmo quando ele só existe na memória", async () => {
      const { supabase, callback, aoAtualizar } = await montarLogado();
      const { localStorageSeguro } = await import("@/lib/armazenamento-seguro");
      sairComSucessoComoOSdk(supabase, callback);
      encherOAparelho();
      localStorageSeguro().setItem("ikcous_last_shipping_cep", "01310-100");
      expect(localStorage.getItem("ikcous_last_shipping_cep")).toBeNull();
      expect(localStorageSeguro().getItem("ikcous_last_shipping_cep")).toBe(
        "01310-100",
      );

      await act(async () => {
        await ultimoEstado(aoAtualizar)!.logout();
        await esperarMicrotarefas();
      });

      // Para a próxima pessoa na aba (o checkout lê por aqui) o CEP não existe.
      expect(
        localStorageSeguro().getItem("ikcous_last_shipping_cep"),
      ).toBeNull();
    });

    it("1d. o SIGNED_OUT de outra aba também apaga o CEP que só está na memória", async () => {
      const { callback } = await montarLogado();
      const { localStorageSeguro } = await import("@/lib/armazenamento-seguro");
      encherOAparelho();
      localStorageSeguro().setItem("ikcous_last_shipping_cep", "01310-100");

      await act(async () => {
        callback()("SIGNED_OUT", null);
        await esperarMicrotarefas();
      });

      expect(
        localStorageSeguro().getItem("ikcous_last_shipping_cep"),
      ).toBeNull();
    });

    it("1e. limite: com o ACESSO ao localStorage bloqueado, o Sair ainda apaga o CEP da memória", async () => {
      const { supabase, callback, aoAtualizar } = await montarLogado();
      const { localStorageSeguro } = await import("@/lib/armazenamento-seguro");
      sairComSucessoComoOSdk(supabase, callback);
      const original = Object.getOwnPropertyDescriptor(
        globalThis,
        "localStorage",
      );
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
      try {
        localStorageSeguro().setItem("ikcous_last_shipping_cep", "01310-100");
        expect(localStorageSeguro().getItem("ikcous_last_shipping_cep")).toBe(
          "01310-100",
        );

        await act(async () => {
          await ultimoEstado(aoAtualizar)!.logout();
          await esperarMicrotarefas();
        });

        expect(
          localStorageSeguro().getItem("ikcous_last_shipping_cep"),
        ).toBeNull();
      } finally {
        if (original)
          Object.defineProperty(globalThis, "localStorage", original);
      }
    });

    it("1g. com o armazenamento bloqueado, o Sair apaga da memória a chave do visitante e o recibo, e guarda só a chave opaca da conta", async () => {
      const { supabase, callback, aoAtualizar } = await montarLogado();
      const { localStorageSeguro } = await import("@/lib/armazenamento-seguro");
      sairComSucessoComoOSdk(supabase, callback);
      const original = Object.getOwnPropertyDescriptor(
        globalThis,
        "localStorage",
      );
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
      try {
        const impressao = `sha256:${"ef".repeat(32)}`;
        const gravar = (dono: string | null, marca: string) =>
          criarGerenciadorDeChave(localStorageSeguro(), () => "k", {
            dono,
          }).chavePara(marca);
        gravar("user-a", impressao);
        gravar("user-b", "v3~produto~10000~01310100");
        gravar(null, impressao);
        localStorageSeguro().setItem("ikcous-pedido-concluido:user-a", "{}");

        await act(async () => {
          await ultimoEstado(aoAtualizar)!.logout();
          await esperarMicrotarefas();
        });

        const ler = (chave: string) => localStorageSeguro().getItem(chave);
        expect(ler("ikcous-chave-do-pedido:convidado")).toBeNull();
        expect(ler("ikcous-chave-do-pedido:user-b")).toBeNull();
        expect(ler("ikcous-pedido-concluido:user-a")).toBeNull();
        expect(ler("ikcous-chave-do-pedido:user-a")).not.toBeNull();
      } finally {
        localStorageSeguro().removeItem("ikcous-chave-do-pedido:user-a");
        if (original)
          Object.defineProperty(globalThis, "localStorage", original);
      }
    });

    it("1f. signOut com erro e a sessão só na memória: o ramo de erro a esquece (nada a renova depois)", async () => {
      const { supabase, aoAtualizar } = await montarLogado();
      const { localStorageSeguro } = await import("@/lib/armazenamento-seguro");
      (
        supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ error: { message: "Failed to fetch" } });
      encherOAparelho();
      const seguro = localStorageSeguro();
      seguro.setItem("sb-teste-auth-token", '{"access_token":"tok-user-a"}');
      seguro.setItem("sb-teste-auth-token-code-verifier", "verificador-pkce");
      seguro.setItem("sb-teste-auth-token-user", '{"user":{"id":"user-a"}}');
      // Não é de sessão: o que não casa com as chaves do login não é tocado.
      seguro.setItem("chave-de-outro-assunto", "fica");

      await act(async () => {
        await ultimoEstado(aoAtualizar)!.logout();
        await esperarMicrotarefas();
      });

      expect(seguro.getItem("sb-teste-auth-token")).toBeNull();
      expect(seguro.getItem("sb-teste-auth-token-code-verifier")).toBeNull();
      expect(seguro.getItem("sb-teste-auth-token-user")).toBeNull();
      expect(seguro.getItem("chave-de-outro-assunto")).toBe("fica");
    });
  });

  it.each(["sucesso", "erro"] as const)(
    "signOut pendurado libera o Sair e limpa a sessão em 10 s; %s atrasado não a restaura",
    async (respostaTardia) => {
      const { supabase, aoAtualizar } = await montarLogado();
      const { toast } = await import("sonner");
      let responder: (valor: { error: null }) => void = () => {};
      let rejeitar: (erro: Error) => void = () => {};
      vi.mocked(supabase.auth.signOut).mockReturnValue(
        new Promise((resolve, reject) => {
          responder = resolve;
          rejeitar = reject;
        }),
      );
      localStorage.setItem("sb-teste-auth-token", "sessao-ficticia");
      localStorage.setItem("sb-teste-code-verifier", "verificador-ficticio");
      localStorage.setItem("ikcous_orders_cache_user-a", "[]");
      localStorage.setItem("ikcous_addresses_cache_user-a", "[]");

      vi.useFakeTimers();
      let terminou = false;
      await act(async () => {
        void ultimoEstado(aoAtualizar)!
          .logout()
          .then(() => {
            terminou = true;
          });
        await vi.advanceTimersByTimeAsync(9_999);
      });
      expect(terminou).toBe(false);
      expect(ultimoEstado(aoAtualizar)!.hasSession).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(terminou).toBe(true);
      expect(ultimoEstado(aoAtualizar)!.hasSession).toBe(false);
      expect(ultimoEstado(aoAtualizar)!.userId).toBeNull();
      expect(localStorage.getItem("sb-teste-auth-token")).toBeNull();
      expect(localStorage.getItem("sb-teste-code-verifier")).toBeNull();
      expect(localStorage.getItem("ikcous_orders_cache_user-a")).toBeNull();
      expect(localStorage.getItem("ikcous_addresses_cache_user-a")).toBeNull();
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /saiu deste aparelho.*não foi possível confirmar/i,
        ),
      );

      await act(async () => {
        if (respostaTardia === "sucesso") responder({ error: null });
        else rejeitar(new Error("Falha fictícia atrasada"));
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(ultimoEstado(aoAtualizar)!.hasSession).toBe(false);
      expect(ultimoEstado(aoAtualizar)!.userId).toBeNull();
      expect(localStorage.getItem("sb-teste-auth-token")).toBeNull();
      expect(toast.error).toHaveBeenCalledTimes(1);
    },
  );

  // Encerrar a sessão NESTE aparelho não pode derrubar a conta nos outros: o
  // padrão do supabase-js é `scope: 'global'`, que revoga todos os refresh
  // tokens da pessoa (celular, outro navegador, o PDV do balcão).
  it("1b. Sair encerra só a sessão deste aparelho (scope local)", async () => {
    const { supabase, aoAtualizar } = await montarLogado();
    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: null });

    const estado = ultimoEstado(aoAtualizar)!;
    await act(async () => {
      await estado.logout();
      await esperarMicrotarefas();
    });

    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("2. após a limpeza, nenhuma chave com prefixo ikcous_orders_cache_ ou ikcous_addresses_cache_ permanece — inclusive de DOIS usuários diferentes", async () => {
    const { callback } = await montarLogado();

    localStorage.setItem("ikcous_orders_cache_user-a", "[]");
    localStorage.setItem("ikcous_orders_cache_user-b", "[]");
    localStorage.setItem("ikcous_addresses_cache_user-a", "[]");
    localStorage.setItem("ikcous_addresses_cache_user-b", "[]");
    // Chave morta (#122): não deve mais estar na lista do que se remove, mas
    // sua presença aqui não pode quebrar nada.
    localStorage.setItem("app.favorites", "[]");

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    const restantes = new Set(todasAsChaves());
    expect(restantes.has("ikcous_orders_cache_user-a")).toBe(false);
    expect(restantes.has("ikcous_orders_cache_user-b")).toBe(false);
    expect(restantes.has("ikcous_addresses_cache_user-a")).toBe(false);
    expect(restantes.has("ikcous_addresses_cache_user-b")).toBe(false);
  });

  it("3. marketplace_cart_v1 mantém o comportamento de hoje — apagado no SIGNED_OUT", async () => {
    const { callback } = await montarLogado();

    localStorage.setItem("marketplace_cart_v1", JSON.stringify([{ id: "x" }]));

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();
  });

  it("3b. as lápides do carrinho (linhas que a conta que saiu tirou) também são apagadas no SIGNED_OUT", async () => {
    const { callback } = await montarLogado();

    localStorage.setItem(
      "marketplace_cart_account_tombstones_v1",
      JSON.stringify([{ key: "p1-", deletedAt: Date.now() }]),
    );

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(
      localStorage.getItem("marketplace_cart_account_tombstones_v1"),
    ).toBeNull();
  });

  it("3c. a anotação das linhas que o banco confirmou no carrinho também é apagada no SIGNED_OUT", async () => {
    const { callback } = await montarLogado();

    localStorage.setItem(
      "marketplace_cart_confirmado_v1",
      JSON.stringify({ uid: "user-a", entradas: ["p1-=1"] }),
    );

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(localStorage.getItem("marketplace_cart_confirmado_v1")).toBeNull();
  });

  it("4. ikcous_last_shipping_cep e o prefixo ikcous_shipping_cache_ são removidos no SIGNED_OUT", async () => {
    const { callback } = await montarLogado();

    localStorage.setItem("ikcous_last_shipping_cep", "38500-000");
    localStorage.setItem(
      "ikcous_shipping_cache_38500000",
      JSON.stringify([{ id: "x" }]),
    );
    localStorage.setItem(
      "ikcous_shipping_cache_01310100",
      JSON.stringify([{ id: "y" }]),
    );
    // Release 1.5.3: o cache de frete ganhou a chave v2 (com o contexto da
    // loja) sob o MESMO prefixo — o logout a leva junto.
    localStorage.setItem(
      "ikcous_shipping_cache_v2_38500000",
      JSON.stringify({ contexto: "x", assinatura: "a", gravadoEm: 0 }),
    );

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    const restantes = todasAsChaves();
    expect(restantes.includes("ikcous_last_shipping_cep")).toBe(false);
    expect(restantes.some((k) => k.startsWith("ikcous_shipping_cache_"))).toBe(
      false,
    );
  });

  it("4b. a mesma conta retoma a mesma chave após SIGNED_OUT, sem guardar o registro antigo com CEP em claro", async () => {
    const { callback, aoAtualizar } = await montarLogado();
    const impressao = `sha256:${"ab".repeat(32)}`;
    const gerente = (dono: string, novaChave: string) =>
      criarGerenciadorDeChave(localStorage, () => novaChave, { dono });

    const primeiraChave = gerente("user-a", "compra-1").chavePara(impressao);
    gerente("user-b", "legada").chavePara("v3~produto~10000~01310100");
    criarGerenciadorDeChave(localStorage, () => "visitante").chavePara(
      impressao,
    );

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });
    expect(ultimoEstado(aoAtualizar)?.userId).toBeNull();
    expect(localStorage.getItem("ikcous-chave-do-pedido:user-b")).toBeNull();
    expect(localStorage.getItem("ikcous-chave-do-pedido:convidado")).toBeNull();

    await act(async () => {
      cb("SIGNED_IN", sessaoDe("user-a"));
      await esperarMicrotarefas();
    });
    expect(ultimoEstado(aoAtualizar)?.userId).toBe("user-a");
    expect(gerente("user-a", "compra-duplicada").chavePara(impressao)).toBe(
      primeiraChave,
    );
  });

  it("4c. outra conta não reutiliza a chave preservada da conta que saiu, mesmo com impressão idêntica", async () => {
    const { callback } = await montarLogado();
    const impressao = `sha256:${"cd".repeat(32)}`;
    const gerente = (dono: string, novaChave: string) =>
      criarGerenciadorDeChave(localStorage, () => novaChave, { dono });
    const primeiraChave = gerente("user-a", "compra-1").chavePara(impressao);

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });
    await act(async () => {
      cb("SIGNED_IN", sessaoDe("user-b"));
      await esperarMicrotarefas();
    });
    expect(
      localStorage.getItem("ikcous-chave-do-pedido:user-a"),
    ).not.toBeNull();
    expect(gerente("user-b", "compra-2").chavePara(impressao)).not.toBe(
      primeiraChave,
    );
  });

  it("apaga o recibo de compra recente da conta ao sair", async () => {
    const { callback } = await montarLogado();
    const chave = "ikcous-pedido-concluido:user-a";
    localStorage.setItem(chave, JSON.stringify({ numero: "12ABCD" }));
    expect(localStorage.getItem(chave)).not.toBeNull();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(localStorage.getItem(chave)).toBeNull();
  });

  // Revisão de contexto limpo do diff (achado 1) — o ramo de ERRO de `logout`
  // (rede caída em `signOut`) mexia em quatro `setState` e no `localStorage`,
  // mas deixava `activeUserIdRef.current` apontando para o usuário que saiu.
  // Cenário: `checkAdmin` dispara a RPC `is_admin` (até 3s em voo); dentro
  // dessa janela o usuário clica "Encerrar Sessão" e `signOut` falha (5xx/429)
  // enquanto a RPC ainda está pendurada. Sem zerar o ref, a resposta tardia da
  // RPC vê `activeUserIdRef.current === userId` (ainda igual) e GRAVA
  // `ikcous_is_admin_<uuid>` no localStorage do usuário que já saiu.
  it("5. signOut() falhando com uma checagem de admin em voo não deixa ikcous_is_admin_<uuid> gravado para o usuário que saiu", async () => {
    const { AuthContext, AuthProvider } = await montarProvider();
    const { supabase } = await import("@/lib/supabase");

    (
      supabase.auth.getSession as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ data: { session: null }, error: null });

    let callback: AuthChangeCallback = () => {};
    (
      supabase.auth.onAuthStateChange as unknown as ReturnType<typeof vi.fn>
    ).mockImplementation((cb: AuthChangeCallback) => {
      callback = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });

    // A RPC is_admin fica pendurada até o teste resolvê-la manualmente —
    // reproduz a janela de até 3s em que `checkAdmin` está em voo.
    let resolverIsAdmin: (v: unknown) => void = () => {};
    (supabase.rpc as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      (name: string) => {
        if (name === "is_admin") {
          return new Promise((resolve) => {
            resolverIsAdmin = resolve;
          });
        }
        return Promise.resolve({ data: null, error: null });
      },
    );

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

    // user-a entra — dispara `checkAdmin`, cuja RPC fica em voo (ver acima).
    await act(async () => {
      callback("SIGNED_IN", sessaoDe("user-a"));
      await esperarMicrotarefas();
    });

    // Usuário toca "Encerrar Sessão" dentro da janela de 3s; a rede falha.
    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });

    const estado = ultimoEstado(aoAtualizar)!;
    await act(async () => {
      await estado.logout();
      await esperarMicrotarefas();
    });

    // A RPC atrasada finalmente responde, dizendo que user-a É admin.
    await act(async () => {
      resolverIsAdmin({ data: true, error: null });
      await esperarMicrotarefas();
    });

    expect(localStorage.getItem("ikcous_is_admin_user-a")).not.toBe("true");
  });
});

// R12 (04/10/2026) — a gaveta de imagens do service worker guardava endereço
// ASSINADO de bucket privado (foto de devolução, por `createSignedUrl`), e a
// cópia sobrevivia ao logout no aparelho. A limpeza local de sessão passa a
// pedir ao SW que jogue fora tudo que não é público — e o logout não pode
// depender de o SW existir, responder ou funcionar.
describe("AuthContext — pedido de purga ao service worker no logout (R12)", () => {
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
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    // A propriedade foi definida no próprio objeto pelo teste e precisa SUMIR
    // (não virar undefined) para o `"serviceWorker" in navigator` do próximo
    // teste voltar a ser false.
    Reflect.deleteProperty(navigator, "serviceWorker");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function instalarServiceWorker(serviceWorker: unknown) {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      get: () => serviceWorker,
    });
  }

  function swQueRecebe() {
    const postMessage = vi.fn();
    instalarServiceWorker({
      controller: null,
      getRegistration: vi.fn().mockResolvedValue({ active: { postMessage } }),
    });
    return postMessage;
  }

  async function montarLogadoComo(userId: string) {
    const { AuthContext, AuthProvider } = await montarProvider();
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
      callback("SIGNED_IN", sessaoDe(userId));
      await esperarMicrotarefas();
    });
    return { supabase, callback: () => callback, aoAtualizar };
  }

  it("6. SIGNED_OUT pede ao SW ativo a purga, só com o tipo (nenhuma URL)", async () => {
    const postMessage = swQueRecebe();
    const { callback } = await montarLogadoComo("user-a");
    postMessage.mockClear();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(postMessage).toHaveBeenCalledWith({
      type: "PURGAR_ARQUIVOS_PRIVADOS",
    });
  });

  it("7. logout com signOut falhando (sem evento SIGNED_OUT) também pede a purga", async () => {
    const postMessage = swQueRecebe();
    const { supabase, aoAtualizar } = await montarLogadoComo("user-a");
    postMessage.mockClear();
    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });

    await act(async () => {
      await ultimoEstado(aoAtualizar)!.logout();
      await esperarMicrotarefas();
    });

    expect(postMessage).toHaveBeenCalledWith({
      type: "PURGAR_ARQUIVOS_PRIVADOS",
    });
  });

  it("8. troca direta de conta na mesma aba (user-a -> user-b) também pede a purga", async () => {
    const postMessage = swQueRecebe();
    const { callback } = await montarLogadoComo("user-a");
    postMessage.mockClear();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_IN", sessaoDe("user-b"));
      await esperarMicrotarefas();
    });

    expect(postMessage).toHaveBeenCalledWith({
      type: "PURGAR_ARQUIVOS_PRIVADOS",
    });
  });

  it("10. com controller vivo e getRegistration rejeitando, a mensagem chega pelo controller e o logout conclui", async () => {
    const doController = vi.fn();
    instalarServiceWorker({
      controller: { postMessage: doController },
      getRegistration: vi.fn().mockRejectedValue(new Error("InvalidState")),
    });
    const { supabase, aoAtualizar } = await montarLogadoComo("user-a");
    doController.mockClear();
    (
      supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
    ).mockResolvedValue({ error: { message: "Failed to fetch" } });

    await act(async () => {
      await ultimoEstado(aoAtualizar)!.logout();
      await esperarMicrotarefas();
    });

    expect(doController).toHaveBeenCalledWith({
      type: "PURGAR_ARQUIVOS_PRIVADOS",
    });
    expect(ultimoEstado(aoAtualizar)!.hasSession).toBe(false);
  });

  it("11. controller que lança não impede o caminho da registration (SW em espera também recebe)", async () => {
    const doEmEspera = vi.fn();
    instalarServiceWorker({
      controller: {
        postMessage: () => {
          throw new Error("controller morto");
        },
      },
      getRegistration: vi.fn().mockResolvedValue({
        active: null,
        waiting: { postMessage: doEmEspera },
      }),
    });
    const { callback } = await montarLogadoComo("user-a");
    doEmEspera.mockClear();

    const cb = callback();
    await act(async () => {
      cb("SIGNED_OUT", null);
      await esperarMicrotarefas();
    });

    expect(doEmEspera).toHaveBeenCalledWith({
      type: "PURGAR_ARQUIVOS_PRIVADOS",
    });
  });

  it.each([
    [
      "getRegistration rejeita",
      () =>
        instalarServiceWorker({
          controller: null,
          getRegistration: vi.fn().mockRejectedValue(new Error("sem SW")),
        }),
    ],
    [
      "postMessage lança",
      () =>
        instalarServiceWorker({
          controller: null,
          getRegistration: vi.fn().mockResolvedValue({
            active: {
              postMessage: () => {
                throw new Error("SW morto");
              },
            },
          }),
        }),
    ],
    [
      "ler navigator.serviceWorker lança",
      () =>
        Object.defineProperty(navigator, "serviceWorker", {
          configurable: true,
          get: () => {
            throw new Error("SecurityError");
          },
        }),
    ],
    ["navegador sem service worker", () => {}],
  ])(
    "9. %s: o logout termina igual — deslogado e sem token local",
    async (_nome, prepararSw) => {
      prepararSw();
      const { supabase, aoAtualizar } = await montarLogadoComo("user-a");
      localStorage.setItem(
        "sb-teste-auth-token",
        JSON.stringify({ access_token: "tok-user-a" }),
      );
      (
        supabase.auth.signOut as unknown as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ error: { message: "Failed to fetch" } });

      await act(async () => {
        await ultimoEstado(aoAtualizar)!.logout();
        await esperarMicrotarefas();
      });

      const final = ultimoEstado(aoAtualizar)!;
      expect(final.hasSession).toBe(false);
      expect(final.userId).toBeNull();
      expect(todasAsChaves().some((k) => k.includes("-auth-token"))).toBe(
        false,
      );
    },
  );
});
