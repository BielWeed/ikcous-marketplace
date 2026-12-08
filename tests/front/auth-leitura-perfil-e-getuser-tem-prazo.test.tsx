// @vitest-environment jsdom
//
// T53-05 — Rede "pendurada" (socket half-open) em `fetchProfile()` e em
// `getUser()` do boot (normal e sessão tardia):
// 1. `fetchProfile()` sem prazo travava chamadores indefinidamente quando
//    `supabase.auth.getSession()` ou `supabase.rpc("get_my_complete_profile")`
//    nunca respondiam. Agora ambos têm prazo de 15 s via `aguardarComPrazo`,
//    devolvem `false` sem apagar perfil exibido e preservam as guardas de
//    ordem (`consultaDoPerfilRef` / `perfilAplicadoRef`) e conta ativa.
// 2. `supabase.auth.getUser()` no boot normal e na sessão tardia também têm
//    prazo de 15 s via `aguardarComPrazo`. Estouro de prazo cai no `catch`
//    preservando 100% da invariante CONTA-02 (nunca chama `signOut` nem limpa
//    sessão/usuário/carrinho), libera `isVerifying.current` e
//    `isFirstMount.current` no `finally` do boot normal (desbloqueando eventos
//    futuros em `onAuthStateChange`) e não deixa timer órfão.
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

const PRAZO_MS = 15_000;
const PENDENTE = Symbol("pendente");

interface Snapshot {
  hasSession: boolean;
  userId: string | null;
  nome: string | null;
  loading: boolean;
  fetchProfile: (passedUser?: { id: string } | null) => Promise<boolean>;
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
    profile: { full_name?: string } | null;
    loading: boolean;
    fetchProfile: (passedUser?: { id: string } | null) => Promise<boolean>;
  };
  aoAtualizar({
    hasSession: !!ctx.session,
    userId: ctx.user?.id ?? null,
    nome: ctx.profile?.full_name ?? null,
    loading: ctx.loading,
    fetchProfile: ctx.fetchProfile,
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

function adiar<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: Error) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

function conectarSignOutRealista(supabase: any) {
  let callback: AuthChangeCallback | undefined;
  vi.mocked(supabase.auth.onAuthStateChange).mockImplementation(((
    cb: AuthChangeCallback,
  ) => {
    callback = cb;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  }) as never);
  vi.mocked(supabase.auth.signOut).mockImplementation((async () => {
    await callback?.("SIGNED_OUT", null);
    return { error: null };
  }) as never);
  return {
    emitir: async (evento: string, sessao: unknown) => {
      await callback?.(evento, sessao);
    },
  };
}

describe("AuthContext — fetchProfile() e getUser() têm prazo de 15s preservando CONTA-02", () => {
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

  async function montarProvider() {
    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    return { AuthContext, AuthProvider, supabase };
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  describe("fetchProfile() — prazo em get_my_complete_profile e getSession", () => {
    it("1. rpc('get_my_complete_profile') pendurada estoura em 15s, retorna false sem travar e sem sobrescrever perfil posterior", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessaoDe("conta-a") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: { id: "conta-a" } as never },
        error: null,
      });
      vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never);
      vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });

      const consultaInicial = {
        data: [{ full_name: "Nome inicial" }],
        error: null,
      };
      const consultaPendurada = adiar<{ data: unknown; error: unknown }>();
      let chamadasPerfil = 0;
      vi.mocked(supabase.rpc).mockImplementation(((nome: string) => {
        if (nome !== "get_my_complete_profile") {
          return Promise.resolve({ data: false, error: null });
        }
        chamadasPerfil += 1;
        if (chamadasPerfil === 1) return Promise.resolve(consultaInicial);
        if (chamadasPerfil === 2) return consultaPendurada.promessa;
        return Promise.resolve({
          data: [{ full_name: "Nome mais novo" }],
          error: null,
        });
      }) as never);

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      // Deixa os timers internos do boot (3s/4s) liquidarem para medir apenas
      // o timer criado pelo `fetchProfile` sob teste.
      await avancar(4000);
      expect(aoAtualizar.mock.calls.at(-1)?.[0].nome).toBe("Nome inicial");
      expect(vi.getTimerCount()).toBe(0);

      const atual = () => aoAtualizar.mock.calls.at(-1)![0];

      // Consulta 2 pendura (nunca resolve dentro do prazo).
      let resultadoPendurado: boolean | typeof PENDENTE = PENDENTE;
      await act(async () => {
        void atual()
          .fetchProfile({ id: "conta-a" })
          .then((valor) => {
            resultadoPendurado = valor;
          });
        await vi.advanceTimersByTimeAsync(0);
      });

      // Enquanto a consulta 2 está pendurada, uma consulta 3 mais nova chega
      // aos 5s e aplica o perfil mais recente.
      await avancar(5000);
      expect(resultadoPendurado).toBe(PENDENTE);

      let resultadoMaisNovo: boolean | undefined;
      await act(async () => {
        resultadoMaisNovo = await atual().fetchProfile({ id: "conta-a" });
      });
      expect(resultadoMaisNovo).toBe(true);
      expect(atual().nome).toBe("Nome mais novo");

      // Um milissegundo antes dos 15s da consulta 2: ainda aguardando.
      await avancar(PRAZO_MS - 5000 - 1);
      const timersAntesDoPrazo = vi.getTimerCount();
      expect(resultadoPendurado).toBe(PENDENTE);

      // Exatamente aos 15s: consulta 2 rejeita pelo prazo, retorna false e
      // mantém "Nome mais novo" intacto, sem deixar timer órfão.
      await avancar(1);
      expect(resultadoPendurado).toBe(false);
      expect(atual().nome).toBe("Nome mais novo");
      expect(timersAntesDoPrazo).toBe(1);
      expect(vi.getTimerCount()).toBe(0);

      // Mesmo se o socket velho finalmente resolver depois do prazo com dado
      // antigo, não sobrescreve o perfil mais novo.
      await act(async () => {
        consultaPendurada.resolver({
          data: [{ full_name: "Nome velho atrasado" }],
          error: null,
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(atual().nome).toBe("Nome mais novo");
    });

    it("2. getSession() pendurada dentro de fetchProfile() estoura em 15s, retorna false e preserva o perfil atual", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({
        data: { session: sessaoDe("conta-a") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: { id: "conta-a" } as never },
        error: null,
      });
      vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never);
      vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
      vi.mocked(supabase.rpc).mockImplementation(((nome: string) => {
        if (nome === "get_my_complete_profile") {
          return Promise.resolve({
            data: [{ full_name: "Nome preservado" }],
            error: null,
          });
        }
        return Promise.resolve({ data: false, error: null });
      }) as never);

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await avancar(4000);
      expect(aoAtualizar.mock.calls.at(-1)?.[0].nome).toBe("Nome preservado");
      expect(vi.getTimerCount()).toBe(0);

      vi.mocked(supabase.rpc).mockClear();
      const sessaoPendurada = adiar<{
        data: { session: null };
        error: null;
      }>();
      vi.mocked(supabase.auth.getSession).mockReturnValue(
        sessaoPendurada.promessa as never,
      );

      let resultado: boolean | typeof PENDENTE = PENDENTE;
      await act(async () => {
        void aoAtualizar.mock.calls
          .at(-1)![0]
          .fetchProfile()
          .then((valor) => {
            resultado = valor;
          });
        await vi.advanceTimersByTimeAsync(0);
      });

      await avancar(PRAZO_MS - 1);
      const timersAntesDoPrazo = vi.getTimerCount();
      expect(resultado).toBe(PENDENTE);

      await avancar(1);
      expect(resultado).toBe(false);
      expect(aoAtualizar.mock.calls.at(-1)?.[0].nome).toBe("Nome preservado");
      expect(supabase.rpc).not.toHaveBeenCalled();
      expect(timersAntesDoPrazo).toBe(1);
      expect(vi.getTimerCount()).toBe(0);

      // Resposta tardia de getSession (sem sessão) após o prazo não pode apagar
      // o perfil nem disparar RPC atrasada.
      await act(async () => {
        sessaoPendurada.resolver({ data: { session: null }, error: null });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(aoAtualizar.mock.calls.at(-1)?.[0].nome).toBe("Nome preservado");
      expect(supabase.rpc).not.toHaveBeenCalled();
    });

    it("controle: fetchProfile() rápido atualiza o perfil, retorna true e limpa o timer sem esperar 15s", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessaoDe("conta-a") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: { id: "conta-a" } as never },
        error: null,
      });
      vi.mocked(supabase.auth.onAuthStateChange).mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      } as never);
      vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
      vi.mocked(supabase.rpc).mockImplementation(((nome: string) => {
        if (nome === "get_my_complete_profile") {
          return Promise.resolve({
            data: [{ full_name: "Ana Rápida" }],
            error: null,
          });
        }
        return Promise.resolve({ data: false, error: null });
      }) as never);

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await avancar(4000);
      expect(vi.getTimerCount()).toBe(0);

      let ok: boolean | undefined;
      await act(async () => {
        ok = await aoAtualizar.mock.calls.at(-1)![0].fetchProfile();
      });
      expect(ok).toBe(true);
      expect(aoAtualizar.mock.calls.at(-1)?.[0].nome).toBe("Ana Rápida");
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("getUser() no boot normal — prazo de 15s preserva CONTA-02 e libera isVerifying", () => {
    it("3. getUser() pendurado no boot normal estoura em 15s, NÃO desloga (CONTA-02), libera isVerifying/isFirstMount e não deixa timer órfão", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      const sessao = sessaoDe("user-cliente");
      const getUserPendurado = adiar<{
        data: { user: null };
        error: { status: number; message: string };
      }>();

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessao as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockReturnValue(
        getUserPendurado.promessa as never,
      );
      const { emitir } = conectarSignOutRealista(supabase);

      const perfilContaBPendente = adiar<{ data: unknown; error: unknown }>();
      let retornarPerfilPendente = false;
      vi.mocked(supabase.rpc).mockImplementation(((nome: string) => {
        if (nome === "get_my_complete_profile") {
          if (retornarPerfilPendente) return perfilContaBPendente.promessa;
          return Promise.resolve({
            data: [{ full_name: "Cliente Viva" }],
            error: null,
          });
        }
        return Promise.resolve({ data: false, error: null });
      }) as never);

      localStorage.setItem(
        "marketplace_cart_v1",
        JSON.stringify([{ id: "produto-1" }]),
      );

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await avancar(0);

      // Hidratação imediata do boot já ocorreu; getUser() segue pendurado.
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: true,
        userId: "user-cliente",
        loading: false,
      });

      // 1 ms antes do prazo de 15s: isVerifying.current ainda está true, logo
      // INITIAL_SESSION continua bloqueado pela guarda.
      await avancar(PRAZO_MS - 1);
      const timersAntesDoPrazo = vi.getTimerCount();
      await act(async () => {
        await emitir("INITIAL_SESSION", sessao);
      });
      expect(supabase.rpc).not.toHaveBeenCalled();

      // Exatamente aos 15s: timeout de getUser() dispara -> CONTA-02 (não
      // desloga, carrinho intacto), `finally` solta `isVerifying` e
      // `isFirstMount`, e zero timer órfão permanece.
      await avancar(1);
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: true,
        userId: "user-cliente",
      });
      expect(localStorage.getItem("marketplace_cart_v1")).not.toBeNull();
      expect(vi.getTimerCount()).toBe(0);

      // Prova de que `isVerifying.current` foi liberado no `finally`: agora
      // `INITIAL_SESSION` não é mais ignorado e dispara a leitura do perfil.
      await act(async () => {
        await emitir("INITIAL_SESSION", sessao);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(supabase.rpc).toHaveBeenCalledWith("get_my_complete_profile");
      expect(aoAtualizar.mock.calls.at(-1)?.[0].nome).toBe("Cliente Viva");
      expect(timersAntesDoPrazo).toBe(1);

      // Resposta tardia de 403 do socket antigo após o prazo NÃO desloga.
      await act(async () => {
        getUserPendurado.resolver({
          data: { user: null },
          error: { status: 403, message: "Forbidden" },
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: true,
        userId: "user-cliente",
      });

      // Prova de que `isFirstMount.current` também foi liberado: troca para
      // outra conta entra no caminho de transição crítica (`loading: true`).
      retornarPerfilPendente = true;
      await act(async () => {
        void emitir("SIGNED_IN", sessaoDe("user-outra"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        userId: "user-outra",
        loading: true,
      });
      await act(async () => {
        perfilContaBPendente.resolver({
          data: [{ full_name: "Outra Cliente" }],
          error: null,
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        userId: "user-outra",
        nome: "Outra Cliente",
        loading: false,
      });
    });

    it("controle: getUser() no boot normal respondendo 403 antes dos 15s continua deslogando", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: sessaoDe("user-banido") as never },
        error: null,
      });
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: null },
        error: { status: 403, message: "Forbidden" },
      } as never);
      conectarSignOutRealista(supabase);
      vi.mocked(supabase.rpc).mockResolvedValue({
        data: null,
        error: null,
      } as never);

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await avancar(0);

      expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: false,
        userId: null,
      });
      // Após os timers do boot (4s), não há timer de 15s pendente.
      await avancar(4000);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("getUser() na sessão tardia — prazo de 15s preserva CONTA-02", () => {
    it("4. getUser() pendurado na sessão tardia estoura em 15s, NÃO desloga (CONTA-02) e não deixa timer órfão", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      const getSessionAdiado = adiar<{
        data: { session: ReturnType<typeof sessaoDe> };
        error: null;
      }>();
      const getUserPendurado = adiar<{
        data: { user: null };
        error: { status: number; message: string };
      }>();

      vi.mocked(supabase.auth.getSession).mockReturnValue(
        getSessionAdiado.promessa as never,
      );
      vi.mocked(supabase.auth.getUser).mockReturnValue(
        getUserPendurado.promessa as never,
      );
      conectarSignOutRealista(supabase);
      vi.mocked(supabase.rpc).mockImplementation(((nome: string) => {
        if (nome === "get_my_complete_profile") {
          return Promise.resolve({
            data: [{ full_name: "Cliente Tardia" }],
            error: null,
          });
        }
        return Promise.resolve({ data: false, error: null });
      }) as never);

      localStorage.setItem(
        "marketplace_cart_v1",
        JSON.stringify([{ id: "produto-tardio" }]),
      );

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });

      // Vence o timeout de 3s do boot (e o safety timeout de 4s).
      await avancar(4000);
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: false,
        userId: null,
        loading: false,
      });

      // Sessão tardia chega; dispara `fetchProfile`, `checkAdmin` e `getUser()`
      // pendurado.
      await act(async () => {
        getSessionAdiado.resolver({
          data: { session: sessaoDe("user-tardio") },
          error: null,
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: true,
        userId: "user-tardio",
        nome: "Cliente Tardia",
      });

      // 1 ms antes dos 15s da verificação tardia: só resta o timer de getUser()
      // (o timer de 3s de checkAdmin já venceu antes).
      await avancar(PRAZO_MS - 1);
      const timersAntesDoPrazo = vi.getTimerCount();

      // Aos 15s: prazo vence -> CONTA-02 preservado, zero timer órfão.
      await avancar(1);
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: true,
        userId: "user-tardio",
        nome: "Cliente Tardia",
      });
      expect(localStorage.getItem("marketplace_cart_v1")).not.toBeNull();
      expect(vi.getTimerCount()).toBe(0);

      // Resposta tardia de 403 após o prazo de 15s NÃO pode mais derrubar a
      // sessão porque a verificação tardia já encerrou pelo prazo (CONTA-02).
      await act(async () => {
        getUserPendurado.resolver({
          data: { user: null },
          error: { status: 403, message: "Forbidden" },
        });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(supabase.auth.signOut).not.toHaveBeenCalled();
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: true,
        userId: "user-tardio",
      });
      expect(timersAntesDoPrazo).toBe(1);
    });

    it("controle: getUser() na sessão tardia respondendo 403 antes dos 15s continua deslogando", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(console, "log").mockImplementation(() => {});
      const { AuthContext, AuthProvider, supabase } = await montarProvider();

      const getSessionAdiado = adiar<{
        data: { session: ReturnType<typeof sessaoDe> };
        error: null;
      }>();
      vi.mocked(supabase.auth.getSession).mockReturnValue(
        getSessionAdiado.promessa as never,
      );
      vi.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: null },
        error: { status: 403, message: "Forbidden" },
      } as never);
      conectarSignOutRealista(supabase);
      vi.mocked(supabase.rpc).mockResolvedValue({
        data: false,
        error: null,
      } as never);

      const aoAtualizar = vi.fn<(snapshot: Snapshot) => void>();
      await act(async () => {
        raiz.render(
          <AuthProvider>
            <Sonda authContext={AuthContext} aoAtualizar={aoAtualizar} />
          </AuthProvider>,
        );
      });
      await avancar(4000);
      await act(async () => {
        getSessionAdiado.resolver({
          data: { session: sessaoDe("user-tardio-banido") },
          error: null,
        });
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(aoAtualizar.mock.calls.at(-1)?.[0]).toMatchObject({
        hasSession: false,
        userId: null,
      });
      // Após o timer de 3s do checkAdmin, nenhum timer de 15s permanece.
      await avancar(3000);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
