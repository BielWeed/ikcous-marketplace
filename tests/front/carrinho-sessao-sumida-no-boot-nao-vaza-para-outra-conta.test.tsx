// @vitest-environment jsdom
//
// Lote 323: quando o token da sessão da conta A sumiu do aparelho antes do
// boot, `limparSessaoAusenteNoBoot()` apaga `marketplace_cart_v1` no disco mas
// o `CartProvider` já carregou a sacola na montagem com `user = null`. Sem o
// aviso na janela, o item "pA" fica na memória e vaza para a conta B no login.
import { mapProductFromDB } from "@/lib/mappers";
import type { CartItem } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "./duble-consulta-paginada";

type CallbackAuth = (evento: string, sessao: unknown) => void | Promise<void>;

interface SessaoFake {
  user: { id: string; app_metadata: Record<string, unknown> };
  access_token: string;
  refresh_token: string;
  expires_at: number;
}

const mundo = vi.hoisted(() => ({
  sessaoAtual: null as SessaoFake | null,
  itensNoBanco: [] as Record<string, unknown>[],
  rpc: vi.fn(),
  callbackAuth: null as CallbackAuth | null,
}));

const produtos = [
  { id: "pA", nome: "Camiseta da conta A", preco_venda: 49.9, estoque: 10 },
  { id: "pB", nome: "Jaqueta da conta B", preco_venda: 120, estoque: 10 },
  { id: "pV", nome: "Boné do visitante", preco_venda: 35, estoque: 10 },
].map((p) => ({ ...p, ativo: true, imagens: [] }));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/lib/inscricao-de-push-da-conta", () => ({
  apagarInscricoesDosOutrosAparelhos: vi.fn(async () => {}),
  cancelarInscricaoDaConta: vi.fn(async () => {}),
  soltarInscricaoDoAparelho: vi.fn(async () => {}),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: { session: mundo.sessaoAtual },
        error: null,
      })),
      getUser: vi.fn(async () => ({
        data: { user: mundo.sessaoAtual?.user ?? null },
        error: null,
      })),
      onAuthStateChange: vi.fn((cb: CallbackAuth) => {
        mundo.callbackAuth = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      signOut: vi.fn(async () => ({ error: null })),
    },
    rpc: (nome: string, parametros?: unknown) => mundo.rpc(nome, parametros),
    from: (tabela: string) => ({
      select: () => ({
        eq: () => {
          const dados =
            tabela === "cart_items"
              ? { data: mundo.itensNoBanco.slice(), error: null }
              : { data: null, error: null };
          return Object.assign(Promise.resolve(dados), {
            single: () =>
              Promise.resolve({
                data: null,
                error: { message: "sem perfil" },
              }),
          });
        },
        in: comPaginacao(async (_coluna: string, ids: string[]) =>
          tabela === "product_variants"
            ? { data: [], error: null }
            : {
                data: produtos.filter((p) => ids.includes(p.id)),
                error: null,
              },
        ),
      }),
    }),
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
    }),
    removeChannel: async () => "ok",
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Retrato {
  userId: string | null;
  authLoading: boolean;
  cartIds: string[];
  cartLoading: boolean;
  // O "Sair" da tela, o mesmo `logout` que o botão chama.
  sair: () => Promise<void>;
}

function Sonda({
  usarAuth,
  usarCart,
  aoAtualizar,
}: {
  readonly usarAuth: () => {
    user: { id: string } | null;
    loading: boolean;
    logout: () => Promise<void>;
  };
  readonly usarCart: () => { cart: CartItem[]; isLoading: boolean };
  readonly aoAtualizar: (retrato: Retrato) => void;
}) {
  const { user, loading, logout } = usarAuth();
  const { cart, isLoading } = usarCart();
  useEffect(() => {
    aoAtualizar({
      userId: user?.id ?? null,
      authLoading: loading,
      cartIds: cart.map((item) => item.product.id),
      cartLoading: isLoading,
      sair: logout,
    });
  }, [user, loading, logout, cart, isLoading, aoAtualizar]);
  return null;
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
    key: (indice: number) => Array.from(armazem.keys()).at(indice) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

function sessaoDe(userId: string): SessaoFake {
  return {
    user: { id: userId, app_metadata: {} },
    access_token: `acesso-${userId}`,
    refresh_token: `atualizar-${userId}`,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  };
}

function esperarCiclo(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function produto(id: string) {
  return mapProductFromDB({
    ...produtos.find((p) => p.id === id),
    product_variants: [],
  });
}

function linhaDoBanco(productId: string, quantity = 1) {
  return {
    product_id: productId,
    variant_id: "",
    quantity,
    updated_at: new Date(Date.now() - 1000).toISOString(),
  };
}

describe("carrinho: sessão sumida antes do boot não vaza para outra conta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    mundo.sessaoAtual = null;
    mundo.itensNoBanco = [];
    mundo.callbackAuth = null;
    mundo.rpc.mockImplementation(async (nome: string) => {
      if (nome === "is_admin") return { data: false, error: null };
      return { data: null, error: null };
    });
    vi.stubGlobal("localStorage", criarArmazemFake());
    vi.stubGlobal("sessionStorage", criarArmazemFake());
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
      },
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarProviders() {
    vi.resetModules();
    const { AuthProvider } = await import("@/contexts/AuthContext");
    const { useAuth } = await import("@/hooks/useAuth");
    const { CartProvider, useCartContext } = await import(
      "@/contexts/CartContext"
    );
    const aoAtualizar = vi.fn<(retrato: Retrato) => void>();

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <CartProvider>
            <Sonda
              usarAuth={useAuth}
              usarCart={useCartContext}
              aoAtualizar={aoAtualizar}
            />
          </CartProvider>
        </AuthProvider>,
      );
    });

    const ultimo = (): Retrato => {
      const chamada = aoAtualizar.mock.calls.at(-1);
      if (!chamada) throw new Error("Sonda não renderizou");
      return chamada[0];
    };

    const emitir = async (evento: string, sessao: SessaoFake | null) => {
      await act(async () => {
        await mundo.callbackAuth?.(evento, sessao);
      });
    };

    const sair = async () => {
      const clicarSair = ultimo().sair;
      await act(async () => {
        await clicarSair();
      });
    };

    return { ultimo, emitir, sair };
  }

  it("limpa a sacola de A no boot sem token e impede vazamento no login de B", async () => {
    // Sem `sb-*-auth-token`: só a sacola de A e resíduos da conta no aparelho.
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([
        { product: produto("pA"), quantity: 1, lastModifiedAt: 1 },
      ]),
    );
    localStorage.setItem(
      "marketplace_cart_confirmado_v1",
      JSON.stringify({ uid: "conta-a", entradas: ["pA-=1"] }),
    );
    localStorage.setItem("ikcous_orders_cache_conta-a", '[{"id":"ped-a"}]');

    const { ultimo, emitir } = await montarProviders();
    await act(async () => {
      await esperarCiclo();
      await esperarCiclo();
    });
    await emitir("INITIAL_SESSION", null);
    await act(async () => {
      await esperarCiclo();
    });

    // Após o boot, o visitante fica sem itens de A na memória e no disco.
    expect(ultimo().userId).toBeNull();
    expect(ultimo().authLoading).toBe(false);
    expect(ultimo().cartIds).toEqual([]);
    expect(localStorage.getItem("marketplace_cart_v1")).toBeNull();

    // Conta B entra no aparelho compartilhado e carrega só a própria sacola.
    const sessaoB = sessaoDe("conta-b");
    mundo.sessaoAtual = sessaoB;
    mundo.itensNoBanco = [linhaDoBanco("pB")];
    await emitir("SIGNED_IN", sessaoB);
    await act(async () => {
      await esperarCiclo();
      await esperarCiclo();
    });

    expect(ultimo().userId).toBe("conta-b");
    expect(ultimo().authLoading).toBe(false);
    expect(ultimo().cartLoading).toBe(false);
    expect(ultimo().cartIds).toEqual(["pB"]);
    expect(ultimo().cartIds).not.toContain("pA");
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("pB");
    expect(localStorage.getItem("marketplace_cart_v1")).not.toContain("pA");
  });

  it("preserva a sacola de visitante quando nunca houve conta no aparelho", async () => {
    localStorage.setItem(
      "marketplace_cart_v1",
      JSON.stringify([
        { product: produto("pV"), quantity: 1, lastModifiedAt: 1 },
      ]),
    );

    const { ultimo, emitir } = await montarProviders();
    await act(async () => {
      await esperarCiclo();
      await esperarCiclo();
    });
    await emitir("INITIAL_SESSION", null);
    await act(async () => {
      await esperarCiclo();
    });

    expect(ultimo().userId).toBeNull();
    expect(ultimo().cartIds).toEqual(["pV"]);
    expect(localStorage.getItem("marketplace_cart_v1")).toContain("pV");
  });

  it("Sair com sacola: a sacola zera na hora e a conta seguinte não herda nada", async () => {
    const sessaoA = sessaoDe("conta-a");
    mundo.sessaoAtual = sessaoA;
    mundo.itensNoBanco = [linhaDoBanco("pA")];

    const { ultimo, emitir, sair } = await montarProviders();
    await emitir("INITIAL_SESSION", sessaoA);
    await act(async () => {
      await esperarCiclo();
      await esperarCiclo();
    });

    // Ponto de partida: a conta A está dentro e a sacola dela chegou.
    expect(ultimo().userId).toBe("conta-a");
    expect(ultimo().cartIds).toEqual(["pA"]);

    // A cliente toca em Sair. O navegador confirma a saída com o evento.
    mundo.sessaoAtual = null;
    await sair();
    await emitir("SIGNED_OUT", null);
    await act(async () => {
      await esperarCiclo();
    });

    expect(ultimo().userId).toBeNull();
    expect(ultimo().cartIds).toEqual([]);
    expect(localStorage.getItem("marketplace_cart_v1") ?? "").not.toContain(
      "pA",
    );

    // A conta B entra no mesmo aparelho e só vê a própria sacola.
    const sessaoB = sessaoDe("conta-b");
    mundo.sessaoAtual = sessaoB;
    mundo.itensNoBanco = [linhaDoBanco("pB")];
    await emitir("SIGNED_IN", sessaoB);
    await act(async () => {
      await esperarCiclo();
      await esperarCiclo();
    });

    expect(ultimo().userId).toBe("conta-b");
    expect(ultimo().cartIds).toEqual(["pB"]);
    expect(ultimo().cartIds).not.toContain("pA");
    expect(localStorage.getItem("marketplace_cart_v1") ?? "").not.toContain(
      "pA",
    );
  });
});
