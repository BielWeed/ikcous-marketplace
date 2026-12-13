// @vitest-environment jsdom
//
// Lojista no dia seguinte, internet fraca: a pergunta "ela é dona?" passa de
// 3 s e o cartão "Modo admin / Acessar painel" sumia do Perfil sem aviso nem
// "Tentar de novo" (o botão só existia nas telas do painel).
//
// Regra presa aqui: só quem o servidor JÁ CONFIRMOU como dona neste aparelho
// (marca gravada por uma resposta real) vê o aviso com "Tentar de novo". O
// aviso NÃO abre o painel: "Acessar painel" continua dependendo do "sim" do
// servidor. Cliente comum, com rede boa ou ruim, segue sem ver nada.
//
// AuthProvider e ProfileView reais; só o Supabase e as listas são dublês.
import { supabase } from "@/lib/supabase";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      getUser: vi.fn(),
      onAuthStateChange: vi.fn(),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    rpc: vi.fn(),
    from: vi.fn(),
  },
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    deleteAddress: async () => true,
    loading: false,
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ orders: [], fetchUserOrders: async () => [] }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "Loja", whatsappNumber: "34999999999" },
  }),
}));

vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: () => <div />,
}));
vi.mock("@/components/ui/custom/OrderTimeline", () => ({
  OrderTimeline: () => <div />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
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

type Pendente = { resolve: (v: unknown) => void };

const comoMock = (f: unknown) => f as ReturnType<typeof vi.fn>;

describe("Perfil da lojista quando a checagem de dona fica sem resposta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    vi.stubGlobal("ResizeObserver", ObservadorStub);
    vi.stubGlobal("IntersectionObserver", ObservadorStub);
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const cartao = () =>
    hospedeiro.querySelector<HTMLElement>('[data-perfil-peca="painel"]');
  const botaoDoCartao = (texto: string) =>
    [...(cartao()?.querySelectorAll("button") ?? [])].find((b) =>
      b.textContent?.includes(texto),
    );

  async function passar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  /** Abre o Perfil e anuncia o login de `userId`; a fila guarda cada pergunta
   * `is_admin` para o teste responder (ou deixar sem resposta). */
  async function abrirPerfil(userId: string, marca: string | null) {
    vi.resetModules();
    const { AuthProvider } = await import("@/contexts/AuthContext");
    const { ProfileView } = await import("@/views/customer/ProfileView");

    const sessao = {
      user: {
        id: userId,
        email: "pessoa@exemplo.com",
        app_metadata: {},
        user_metadata: {},
      },
      access_token: `tok-${userId}`,
    };
    comoMock(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });
    let emitir: (evento: string, s: unknown) => void = () => {};
    comoMock(supabase.auth.onAuthStateChange).mockImplementation(
      (cb: (evento: string, s: unknown) => void) => {
        emitir = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    );
    const fila: Pendente[] = [];
    comoMock(supabase.rpc).mockImplementation((nome: string) => {
      if (nome === "is_admin") {
        return new Promise((resolve) => {
          fila.push({ resolve });
        });
      }
      return Promise.resolve({ data: null, error: null });
    });
    comoMock(supabase.from).mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: {} }),
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    }));

    vi.useFakeTimers();
    await act(async () => {
      raiz.render(
        <AuthProvider>
          <ProfileView onNavigate={() => {}} />
        </AuthProvider>,
      );
    });
    await passar(0);
    // Gravada depois do boot sem sessão: nele, a marca sozinha é resíduo de
    // conta antiga e a limpeza a apagaria.
    if (marca !== null) {
      localStorage.setItem(`ikcous_is_admin_${userId}`, marca);
    }
    comoMock(supabase.auth.getSession).mockResolvedValue({
      data: { session: sessao },
      error: null,
    });
    await act(async () => {
      emitir("SIGNED_IN", sessao);
    });
    await passar(0);
    // Prova de que o Perfil desta pessoa está na tela (e não o carregando).
    await passar(2600);
    expect(hospedeiro.textContent).toContain("pessoa@exemplo.com");
    return { fila };
  }

  it("dona já confirmada neste aparelho vê o aviso e o Tentar de novo, sem acesso ao painel", async () => {
    const { fila } = await abrirPerfil("dona", "true");
    await passar(1000);

    expect(cartao()?.textContent).toContain("Não deu para confirmar");
    expect(botaoDoCartao("Tentar de novo")).toBeDefined();
    expect(botaoDoCartao("Acessar painel")).toBeUndefined();

    const antes = fila.length;
    await act(async () => {
      botaoDoCartao("Tentar de novo")!.click();
    });
    await passar(0);
    expect(fila.length).toBe(antes + 1);
    // Enquanto pergunta de novo, o cartão não some e o botão não repete.
    expect(botaoDoCartao("Verificando")?.disabled).toBe(true);

    await act(async () => {
      fila.at(-1)!.resolve({ data: true, error: null });
    });
    await passar(0);
    expect(botaoDoCartao("Acessar painel")).toBeDefined();
    expect(cartao()?.textContent).not.toContain("Não deu para confirmar");
  });

  it("segunda falha devolve o Tentar de novo habilitado", async () => {
    await abrirPerfil("dona", "true");
    await passar(1000);

    await act(async () => {
      botaoDoCartao("Tentar de novo")!.click();
    });
    await passar(3100);

    expect(botaoDoCartao("Tentar de novo")?.disabled).toBe(false);
    expect(botaoDoCartao("Acessar painel")).toBeUndefined();
  });

  it("se o servidor responde que não é mais dona, o cartão some", async () => {
    const { fila } = await abrirPerfil("dona", "true");
    await passar(1000);

    await act(async () => {
      botaoDoCartao("Tentar de novo")!.click();
    });
    await passar(0);
    await act(async () => {
      fila.at(-1)!.resolve({ data: false, error: null });
    });
    await passar(0);

    expect(cartao()).toBeNull();
    expect(localStorage.getItem("ikcous_is_admin_dona")).toBe("false");
  });

  it.each([
    ["sem marca no aparelho", null],
    ["com a marca de cliente", "false"],
  ])("cliente %s não vê nada com a internet fraca", async (_nome, marca) => {
    await abrirPerfil("cliente", marca);
    await passar(1000);

    expect(cartao()).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Modo admin");
    expect(hospedeiro.textContent).not.toContain("Acessar painel");
    expect(hospedeiro.textContent).not.toContain("Não deu para confirmar");
  });
});
