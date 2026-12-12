// @vitest-environment jsdom
//
// Caça por mutação (25/11/2026) na limpeza do "Sair" (AuthContext): três
// apagamentos sem nenhum teste. Cada um deixa dado pessoal para a PRÓXIMA
// pessoa que abrir o app no mesmo aparelho (balcão, tablet compartilhado):
//   - `ikcous_recently_viewed` (chave antiga de "vistos recentemente");
//   - `ikcous_is_admin_<qualquer conta>` (o atalho "é lojista?" de OUTRA conta
//     que já passou por este aparelho — a varredura por prefixo, não a chave
//     da conta que está saindo);
//   - o cache de avaliações por produto (pode trazer avaliação ainda não
//     aprovada e o nome de quem a escreveu).
// E o controle: o que NÃO é da conta (tema, rascunho por usuário) fica.
import { act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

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

type AuthChangeCallback = (
  event: string,
  session: unknown,
) => void | Promise<void>;

function Sonda({ authContext }: { readonly authContext: React.Context<any> }) {
  useContext(authContext);
  return null;
}

const esperar = () => new Promise<void>((r) => setTimeout(r, 0));

// Node 25 pisa em `localStorage` global antes do jsdom — mesmo contorno dos
// outros testes de AuthContext.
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

const todasAsChaves = () =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));

describe("Sair: chaves esquecidas que ficariam para a próxima pessoa", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let aoMudarAuth: AuthChangeCallback;

  beforeAll(async () => {
    // Aquece o import pesado do provider (a 1ª compilação do Vite é lenta).
    await import("@/contexts/AuthContext");
  }, 60_000);

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    vi.resetModules();
    const { AuthContext, AuthProvider } = await import(
      "@/contexts/AuthContext"
    );
    const { supabase } = await import("@/lib/supabase");
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    } as never);
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: null,
      error: null,
    } as never);
    vi.mocked(supabase.auth.onAuthStateChange).mockImplementation(((
      cb: AuthChangeCallback,
    ) => {
      aoMudarAuth = cb;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }) as never);

    await act(async () => {
      raiz.render(
        <AuthProvider>
          <Sonda authContext={AuthContext} />
        </AuthProvider>,
      );
    });
    await act(async () => {
      await esperar();
    });
    await act(async () => {
      await aoMudarAuth("SIGNED_IN", {
        user: { id: "user-a", app_metadata: {} },
        access_token: "tok-user-a",
      });
      await esperar();
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("apaga os vistos recentes, o atalho de lojista de QUALQUER conta e o cache de avaliações", async () => {
    const { REVIEWS_CACHE_KEY_PREFIX } = await import(
      "@/lib/cache-de-avaliacoes"
    );
    localStorage.setItem("ikcous_recently_viewed", '["p1","p2"]');
    localStorage.setItem("ikcous_is_admin_outra-conta", "true");
    localStorage.setItem(`${REVIEWS_CACHE_KEY_PREFIX}produto-1`, "[]");

    await act(async () => {
      await aoMudarAuth("SIGNED_OUT", null);
      await esperar();
    });

    expect(localStorage.getItem("ikcous_recently_viewed")).toBeNull();
    expect(localStorage.getItem("ikcous_is_admin_outra-conta")).toBeNull();
    expect(
      localStorage.getItem(`${REVIEWS_CACHE_KEY_PREFIX}produto-1`),
    ).toBeNull();
  });

  it("apaga o rastro de navegação (recomendações, registros LRU, histórico PWA e Markov) e preserva tema e rascunho por usuário", async () => {
    const { getRecsCache } = await import("@/hooks/useRecomendacoesDeProduto");
    localStorage.setItem(
      "ikcous_recs_v2_cache_abc",
      JSON.stringify([{ id: "rec-1" }]),
    );
    // Hidrata o mapa em memória (`memoryRecsCache`) antes do Sair.
    expect(getRecsCache("abc")).toEqual([{ id: "rec-1" }]);
    localStorage.setItem(
      "ikcous_lru:ikcous_recs_v2_cache_",
      JSON.stringify(["ikcous_recs_v2_cache_abc"]),
    );
    localStorage.setItem(
      "ikcous_lru:ikcous_reviews_cache_",
      JSON.stringify(["ikcous_reviews_cache_abc"]),
    );
    localStorage.setItem("pwa_nav_history", JSON.stringify(["/", "/cart"]));
    localStorage.setItem("markov_/cart", JSON.stringify({ "/checkout": 2 }));
    localStorage.setItem("ikcous_theme", "dark");
    localStorage.setItem("admin_pdv_venda_draft:user-a", '{"itens":[]}');
    // Vizinhos que NÃO são rastro de quem saiu: a lista branca `pwa_` segue
    // protegendo o resto do PWA, o apagamento é por chave/prefixo exato, e
    // favoritos e a chave da devolução não entram nesta limpeza.
    localStorage.setItem("pwa_last_update_check_at", "123");
    localStorage.setItem("xmarkov_/cart", "{}");
    localStorage.setItem("ikcous_favorites", '["p1"]');
    localStorage.setItem("ikcous-chave-da-devolucao:ped-1", "chave");

    await act(async () => {
      await aoMudarAuth("SIGNED_OUT", null);
      await esperar();
    });

    expect(localStorage.getItem("pwa_last_update_check_at")).toBe("123");
    expect(localStorage.getItem("xmarkov_/cart")).toBe("{}");
    expect(localStorage.getItem("ikcous_favorites")).toBe('["p1"]');
    expect(localStorage.getItem("ikcous-chave-da-devolucao:ped-1")).toBe(
      "chave",
    );
    expect(localStorage.getItem("ikcous_recs_v2_cache_abc")).toBeNull();
    expect(localStorage.getItem("ikcous_lru:ikcous_recs_v2_cache_")).toBeNull();
    expect(localStorage.getItem("ikcous_lru:ikcous_reviews_cache_")).toBeNull();
    expect(localStorage.getItem("pwa_nav_history")).toBeNull();
    expect(localStorage.getItem("markov_/cart")).toBeNull();
    expect(getRecsCache("abc")).toBeNull();
    expect(localStorage.getItem("ikcous_theme")).toBe("dark");
    expect(localStorage.getItem("admin_pdv_venda_draft:user-a")).toBe(
      '{"itens":[]}',
    );
  });

  it("controle: o que não é da conta fica (tema, rascunho por usuário, filtro de lista)", async () => {
    localStorage.setItem("ikcous_theme", "dark");
    localStorage.setItem("admin_pdv_venda_draft:user-a", '{"itens":[]}');
    localStorage.setItem("admin_orders_view_mode", "cards");
    localStorage.setItem("ikcous_recently_viewed", '["p1"]');

    await act(async () => {
      await aoMudarAuth("SIGNED_OUT", null);
      await esperar();
    });

    const restantes = todasAsChaves();
    expect(restantes).toContain("ikcous_theme");
    expect(restantes).toContain("admin_pdv_venda_draft:user-a");
    expect(restantes).toContain("admin_orders_view_mode");
    expect(restantes).not.toContain("ikcous_recently_viewed");
  });
});
