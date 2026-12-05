// @vitest-environment jsdom
//
// Lote 3 do Trem 14 — `AdminCustomersView` + `CartaoCliente` + `FolhaClientes`
// + `PromoverAdminConfirmacao`:
//  1. Na transição `active: true -> false`, fecham `showHelpModal`, `menuAberto`
//     e `confirmacaoAberta` (quando não está em voo), sem reabrir ao voltar.
//  2. Se a gravação de cargo estiver em voo, `active: true -> false` NÃO fecha
//     a confirmação antes da resposta do banco.
//  3. Montar `CartaoCliente` com `active={false}` não trava a abertura na
//     montagem (guarda só na transição `true -> false`, padrão DesfazerRecebimento).
//  4. Voltar do aparelho em `FolhaClientes -> PromoverAdminConfirmacao` não sofre
//     corrida com `history.back()`, fecha só a confirmação quando parada, recusa
//     fechar e repõe a entrada quando `emVooRef.current === true`, e devolve a
//     entrada ao fechar por Cancelar (sem deixar entrada morta no histórico).
//  5. `PromoverAdminConfirmacao` isolado também integra `useVoltarFechaAFolha`
//     antes do `if (!acao) return null;` (regras de hooks e bloqueio em voo).
import { act } from "react";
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

import { limparCachesDeAdmin } from "@/utils/admin_cache";
import type { Customer } from "@/utils/admin_cache";
import type { AdminCustomersView as TipoClientes } from "@/views/admin/AdminCustomersView";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  definirCargo: vi.fn(),
}));

function conta(id: string, nome: string, role = "customer"): Customer {
  return {
    id,
    email: `${id}@fixture.invalid`,
    full_name: nome,
    phone: "11999990000",
    role,
    created_at: "2026-08-01T00:00:00Z",
    orders_count: 1,
    total_spent: 50,
  };
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args: unknown) => {
      if (nome === "get_admin_customers_paged") {
        return h.rpc(nome, args);
      }
      return h.definirCargo(nome, args);
    },
    from: () => ({
      select: () => ({
        maybeSingle: () =>
          Promise.resolve({ data: { user_id: "dono-1" }, error: null }),
      }),
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "dono-1" } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

import { CartaoCliente } from "@/components/admin/users/CartaoCliente";
import { PromoverAdminConfirmacao } from "@/components/admin/users/PromoverAdminConfirmacao";
import { limparDonoDaLoja } from "@/hooks/useDonoDaLoja";

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));
const tela = () =>
  `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

let AdminCustomersView: typeof TipoClientes;

beforeAll(async () => {
  ({ AdminCustomersView } = await import("@/views/admin/AdminCustomersView"));
}, 60_000);

describe("Clientes — transição de aba inativa e Voltar na confirmação de cargo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let navegacoesDoApp: string[];
  const ouvintes: Array<(e: PopStateEvent) => void> = [];

  beforeEach(() => {
    limparDonoDaLoja();
    limparCachesDeAdmin();
    h.rpc.mockReset();
    h.definirCargo.mockReset();
    h.rpc.mockResolvedValue({
      data: {
        data: [conta("c1", "Maria Silva")],
        total_count: 1,
        stats: {
          total_customers: 1,
          global_ltv: 50,
          global_orders: 1,
          new_customers_30d: 0,
        },
      },
      error: null,
    });

    globalThis.history.replaceState({ view: "home" }, "", "/");
    globalThis.history.pushState({ view: "admin-customers" }, "", "/clientes");
    navegacoesDoApp = [];
    let mostrada = tela();
    const ouvinte = () => {
      const alvo = tela();
      if (alvo === mostrada) return;
      mostrada = alvo;
      navegacoesDoApp.push(alvo);
    };
    ouvintes.push(ouvinte);
    globalThis.addEventListener("popstate", ouvinte);

    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    vi.stubGlobal("localStorage", {
      getItem: () => "compact",
      setItem: () => {},
      removeItem: () => {},
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    act(() => raiz.unmount());
    await act(async () => {
      await esperar(80);
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    document.body.className = "";
    document.body.removeAttribute("style");
    for (const o of ouvintes.splice(0)) {
      globalThis.removeEventListener("popstate", o);
    }
    limparCachesDeAdmin();
    limparDonoDaLoja();
    vi.unstubAllGlobals();
  });

  const dialogo = () => document.querySelector('[role="dialog"]');
  const confirmacao = () => document.querySelector('[role="alertdialog"]');
  const botaoPorTexto = (texto: string) =>
    [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes(texto),
    );
  const deixarPassar = (ms = 120) =>
    act(async () => {
      await esperar(ms);
    });

  async function renderLista(active: boolean) {
    await act(async () => {
      raiz.render(<AdminCustomersView active={active} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar(400);
    });
  }

  async function apertarVoltar() {
    await act(async () => {
      globalThis.history.back();
      await esperar(80);
    });
  }

  async function abrirConfirmacaoNoCartao(active = true) {
    await act(async () => {
      raiz.render(
        <CartaoCliente
          customer={conta("c1", "Maria Silva")}
          active={active}
          onNavigate={vi.fn()}
          onPrefetch={vi.fn()}
        />,
      );
      await esperar(10);
    });
    const gatilho = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label^="Gestão de Cliente"]',
    );
    await act(async () => {
      gatilho?.click();
      await esperar(20);
    });
    await act(async () => {
      botaoPorTexto("Tornar administrador")?.click();
      await esperar(20);
    });
  }

  it("na transição active: true -> false na lista, fecha showHelpModal, menuAberto e confirmacaoAberta sem reabrir ao voltar", async () => {
    await renderLista(true);

    // 1. Guia de ajuda aberto -> troca de aba fecha e voltar não reabre.
    const ajuda = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label="Guia de Clientes e Ajuda"]',
    );
    await act(async () => {
      ajuda?.click();
      await esperar(10);
    });
    expect(dialogo()).not.toBeNull();

    await act(async () => {
      raiz.render(<AdminCustomersView active={false} onNavigate={vi.fn()} />);
    });
    await deixarPassar();
    expect(dialogo()).toBeNull();

    await act(async () => {
      raiz.render(<AdminCustomersView active={true} onNavigate={vi.fn()} />);
    });
    expect(dialogo()).toBeNull();

    // 2. Menu do cartão aberto -> troca de aba fecha.
    const gatilho = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label="Gestão de Cliente: Maria Silva"]',
    );
    await act(async () => {
      gatilho?.click();
      await esperar(20);
    });
    expect(dialogo()).not.toBeNull();

    await act(async () => {
      raiz.render(<AdminCustomersView active={false} onNavigate={vi.fn()} />);
    });
    await deixarPassar();
    expect(dialogo()).toBeNull();

    // 3. Volta a ficar ativa, abre confirmação (sem gravar) -> troca de aba fecha.
    await act(async () => {
      raiz.render(<AdminCustomersView active={true} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>(
          '[aria-label="Gestão de Cliente: Maria Silva"]',
        )
        ?.click();
      await esperar(20);
    });
    await act(async () => {
      botaoPorTexto("Tornar administrador")?.click();
      await esperar(20);
    });
    expect(confirmacao()).not.toBeNull();

    await act(async () => {
      raiz.render(<AdminCustomersView active={false} onNavigate={vi.fn()} />);
    });
    await deixarPassar();
    expect(confirmacao()).toBeNull();

    await act(async () => {
      raiz.render(<AdminCustomersView active={true} onNavigate={vi.fn()} />);
    });
    expect(confirmacao()).toBeNull();
  });

  it("com a gravação de cargo em voo, active: true -> false NÃO fecha a confirmação", async () => {
    let resolverRpc!: (v: unknown) => void;
    h.definirCargo.mockReturnValue(
      new Promise((resolve) => {
        resolverRpc = resolve;
      }),
    );

    await abrirConfirmacaoNoCartao(true);
    expect(confirmacao()).not.toBeNull();

    await act(async () => {
      botaoPorTexto("Dar acesso de administrador")?.click();
      await esperar(10);
    });

    await act(async () => {
      raiz.render(
        <CartaoCliente
          customer={conta("c1", "Maria Silva")}
          active={false}
          onNavigate={vi.fn()}
          onPrefetch={vi.fn()}
        />,
      );
      await esperar(10);
    });
    expect(confirmacao()).not.toBeNull();

    await act(async () => {
      resolverRpc({
        data: { user_id: "c1", de: "customer", para: "admin", mudou: true },
        error: null,
      });
    });
    await deixarPassar();
    expect(confirmacao()).toBeNull();
  });

  it("montar CartaoCliente com active={false} não bloqueia abrir a folha na montagem", async () => {
    await act(async () => {
      raiz.render(
        <CartaoCliente
          customer={conta("c1", "Maria Silva")}
          active={false}
          onNavigate={vi.fn()}
          onPrefetch={vi.fn()}
        />,
      );
      await esperar(10);
    });
    const gatilho = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label^="Gestão de Cliente"]',
    );
    await act(async () => {
      gatilho?.click();
      await esperar(20);
    });
    expect(dialogo()).not.toBeNull();
  });

  it("FolhaClientes -> PromoverAdminConfirmacao sem corrida com history.back(): Voltar fecha só a confirmação e o próximo Voltar navega", async () => {
    await abrirConfirmacaoNoCartao(true);
    // Espera além do popstate assíncrono de qualquer history.back() indevido.
    await act(async () => {
      await esperar(200);
    });

    expect(dialogo()).toBeNull();
    expect(confirmacao()).not.toBeNull();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    // 1º Voltar fecha só a confirmação e mantém /clientes.
    await apertarVoltar();
    expect(confirmacao()).toBeNull();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.history.state?.view).toBe("admin-customers");
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);

    // 2º Voltar vai direto para home (sem entrada extra sobrando no histórico).
    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["home|/"]);
  });

  it("fechar a confirmação pelo botão Cancelar devolve a entrada de histórico sem deixar sobra", async () => {
    await abrirConfirmacaoNoCartao(true);
    await act(async () => {
      await esperar(150);
    });

    await act(async () => {
      botaoPorTexto("Cancelar")?.click();
      await esperar(200);
    });
    expect(confirmacao()).toBeNull();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);

    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["home|/"]);
  });

  it("com a gravação de cargo em voo, Voltar do aparelho não fecha a confirmação nem sai da tela (inclusive em 2 Voltar seguidos)", async () => {
    let resolverRpc!: (v: unknown) => void;
    h.definirCargo.mockReturnValue(
      new Promise((resolve) => {
        resolverRpc = resolve;
      }),
    );

    await abrirConfirmacaoNoCartao(true);
    await act(async () => {
      await esperar(150);
    });

    await act(async () => {
      botaoPorTexto("Dar acesso de administrador")?.click();
      await esperar(10);
    });

    await apertarVoltar();
    expect(confirmacao()).not.toBeNull();
    expect(navegacoesDoApp).toEqual([]);

    // O 1º Voltar devolveu a entrada (`return false`): o 2º Voltar também fica.
    await apertarVoltar();
    expect(confirmacao()).not.toBeNull();
    expect(navegacoesDoApp).toEqual([]);

    await act(async () => {
      resolverRpc({
        data: { user_id: "c1", de: "customer", para: "admin", mudou: true },
        error: null,
      });
    });
    await deixarPassar(200);
    expect(confirmacao()).toBeNull();

    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["home|/"]);
  });

  it("PromoverAdminConfirmacao isolado integra useVoltarFechaAFolha antes do early return e respeita emVooRef", async () => {
    let resolverRpc!: (v: unknown) => void;
    h.definirCargo.mockReturnValue(
      new Promise((resolve) => {
        resolverRpc = resolve;
      }),
    );
    const aoFechar = vi.fn();
    const cliente = conta("c1", "Maria Silva");

    // Começa com `acao={null}` e depois abre com `acao="promover"` (prova Rules of Hooks).
    await act(async () => {
      raiz.render(
        <PromoverAdminConfirmacao
          acao={null}
          aberta={false}
          customer={cliente}
          aoFechar={aoFechar}
          aoConcluir={vi.fn()}
          retornoDoFoco={{ current: null }}
        />,
      );
      await esperar(10);
    });
    await act(async () => {
      raiz.render(
        <PromoverAdminConfirmacao
          acao="promover"
          aberta
          customer={cliente}
          aoFechar={aoFechar}
          aoConcluir={vi.fn()}
          retornoDoFoco={{ current: null }}
        />,
      );
      await esperar(10);
    });
    expect(confirmacao()).not.toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    // Inicia chamada em voo e aperta Voltar: não fecha e não chama aoFechar.
    await act(async () => {
      botaoPorTexto("Dar acesso de administrador")?.click();
      await esperar(10);
    });
    await apertarVoltar();
    expect(aoFechar).not.toHaveBeenCalled();
    expect(confirmacao()).not.toBeNull();
    expect(navegacoesDoApp).toEqual([]);

    await act(async () => {
      resolverRpc({
        data: { user_id: "c1", de: "customer", para: "admin", mudou: true },
        error: null,
      });
      await esperar(20);
    });
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });
});
