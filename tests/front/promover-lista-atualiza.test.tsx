// @vitest-environment jsdom
//
// Promover a administrador, na LISTA de Clientes: depois de dar (ou tirar) o
// acesso, o selo do cartão muda na hora, sem recarregar a tela, e o cache de
// módulo da lista acompanha (senão voltar à tela mostraria o cargo velho).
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

import { cachedCustomersData, limparCachesDeAdmin } from "@/utils/admin_cache";
import type { AdminCustomersView as TipoClientes } from "@/views/admin/AdminCustomersView";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  paraOnde: "admin" as "admin" | "customer",
  // O que o banco devolve ao LER a lista (null = a lista fixa `clientes`) e
  // quantas leituras já houve.
  listaDoBanco: null as unknown[] | null,
  leituras: vi.fn(),
}));

function conta(id: string, nome: string, role: string) {
  return {
    id,
    email: `${id}@teste.com`,
    full_name: nome,
    phone: null,
    role,
    created_at: "2026-08-01T00:00:00Z",
    orders_count: 0,
    total_spent: 0,
    last_order_date: null,
  };
}

const clientes = [
  conta("a1", "Paulo Lima", "customer"),
  conta("a2", "Rita Gomes", "admin"),
  conta("a3", "Caio Alves", "gerente"),
];

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args: unknown) => {
      if (nome === "get_admin_customers_paged") {
        h.leituras();
        return Promise.resolve({
          data: {
            data: h.listaDoBanco ?? clientes,
            total_count: 3,
            stats: {
              total_customers: 3,
              global_ltv: 0,
              global_orders: 0,
              new_customers_30d: 0,
            },
          },
          error: null,
        });
      }
      return h.rpc(nome, args);
    },
    from: () => ({
      select: () => {
        const resposta = Promise.resolve({ data: [], error: null });
        return Object.assign(resposta, {
          in: () => resposta,
          eq: () => resposta,
          order: () => resposta,
          maybeSingle: () =>
            Promise.resolve({ data: { user_id: "dono-1" }, error: null }),
        });
      },
    }),
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "dono-1" } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({
    prefetchView: vi.fn(),
    prefetchAll: vi.fn(),
    prefetchViewPromise: vi.fn(),
    prefetchImage: vi.fn(),
  }),
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

let AdminCustomersView: typeof TipoClientes;
let limparDonoDaLoja: () => void;

beforeAll(async () => {
  ({ AdminCustomersView } = await import("@/views/admin/AdminCustomersView"));
  ({ limparDonoDaLoja } = await import("@/hooks/useDonoDaLoja"));
}, 60_000);

describe("promover: a lista reflete o novo cargo na hora", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    limparDonoDaLoja();
    h.rpc.mockReset();
    h.leituras.mockReset();
    h.listaDoBanco = null;
    limparCachesDeAdmin();
    toast.success.mockReset();
    toast.error.mockReset();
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
      getItem: (c: string) =>
        c === "admin_customers_view_mode" ? "compact" : null,
      setItem: () => {},
      removeItem: () => {},
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => raiz.unmount());
    hospedeiro.remove();
    limparCachesDeAdmin();
    vi.unstubAllGlobals();
  });

  function selo(nome: string): string | undefined {
    for (const h4 of hospedeiro.querySelectorAll("h4")) {
      if (h4.textContent?.trim() === nome) {
        return (
          h4.parentElement?.querySelector('[data-slot="badge"]')?.textContent ??
          undefined
        );
      }
    }
    return undefined;
  }

  async function clicar(el: Element | undefined | null) {
    if (!el) throw new Error("elemento não achado");
    await act(async () => {
      (el as HTMLElement).click();
    });
    await act(async () => {
      await esperar(5);
    });
  }

  async function abrirLista() {
    await act(async () => {
      raiz.render(<AdminCustomersView active={true} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar(500);
    });
  }

  const botao = (texto: string) =>
    [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    );

  async function abrirFolhaDe(nome: string) {
    await clicar(
      hospedeiro.querySelector(`[aria-label="Gestão de Cliente: ${nome}"]`),
    );
  }

  it("promover: o selo do cartão muda de Cliente para Administrador, só nele, e o cache acompanha", async () => {
    h.rpc.mockResolvedValue({
      data: { user_id: "a1", de: "customer", para: "admin", mudou: true },
      error: null,
    });
    await abrirLista();
    expect(selo("Paulo Lima")).toBe("Cliente");
    expect(selo("Rita Gomes")).toBe("Administrador");

    await abrirFolhaDe("Paulo Lima");
    await clicar(botao("Tornar administrador"));
    await clicar(botao("Dar acesso de administrador"));

    expect(h.rpc).toHaveBeenCalledWith("definir_cargo", {
      p_user_id: "a1",
      p_cargo: "admin",
    });
    expect(selo("Paulo Lima")).toBe("Administrador");
    expect(selo("Rita Gomes")).toBe("Administrador");
    expect(selo("Caio Alves")).toBe("Gerente");
    // o cache de módulo recebe a lista nova (e mantém o resto intacto)
    const ultimo = cachedCustomersData;
    expect(ultimo?.customers.map((c) => [c.id, c.role])).toEqual([
      ["a1", "admin"],
      ["a2", "admin"],
      ["a3", "gerente"],
    ]);
    expect(ultimo?.total).toBe(3);
  });

  it.each([
    { situacao: "montada", desmontar: false },
    { situacao: "desmontada", desmontar: true },
  ])(
    "resposta atrasada da mudança de cargo não repovoa o cache limpo com a tela $situacao",
    async ({ desmontar }) => {
      const resposta = {
        data: { user_id: "a1", de: "customer", para: "admin", mudou: true },
        error: null,
      };
      const { promise, resolve } = Promise.withResolvers<typeof resposta>();
      h.rpc.mockReturnValueOnce(promise);

      await abrirLista();
      expect(cachedCustomersData?.customers[0]?.id).toBe("a1");
      await abrirFolhaDe("Paulo Lima");
      await clicar(botao("Tornar administrador"));
      await clicar(botao("Dar acesso de administrador"));
      expect(h.rpc).toHaveBeenCalledWith("definir_cargo", {
        p_user_id: "a1",
        p_cargo: "admin",
      });

      limparCachesDeAdmin();
      if (desmontar) await act(async () => raiz.render(null));
      expect(cachedCustomersData).toBeNull();

      await act(async () => resolve(resposta));
      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(cachedCustomersData).toBeNull();
    },
  );

  it("remover: o selo volta de Administrador para Cliente", async () => {
    h.rpc.mockResolvedValue({
      data: { user_id: "a2", de: "admin", para: "customer", mudou: true },
      error: null,
    });
    await abrirLista();
    await abrirFolhaDe("Rita Gomes");
    await clicar(botao("Remover acesso de administrador"));
    await clicar(botao("Tirar acesso"));
    expect(selo("Rita Gomes")).toBe("Cliente");
    expect(selo("Paulo Lima")).toBe("Cliente");
  });

  it("erro do banco: o selo NÃO muda e o cache não é tocado", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: "Acesso negado: só o dono da loja define cargos.",
      },
    });
    await abrirLista();
    await abrirFolhaDe("Paulo Lima");
    await clicar(botao("Tornar administrador"));
    const listaAntes = cachedCustomersData;
    await clicar(botao("Dar acesso de administrador"));
    expect(selo("Paulo Lima")).toBe("Cliente");
    expect(cachedCustomersData).toBe(listaAntes);
  });

  it("remover recusado pelo banco: quem continua administrador continua com o selo Administrador e o cache não é tocado", async () => {
    // O servidor recusou a retirada: a pessoa SEGUE administradora. Se a lista
    // mostrasse "Cliente", o dono acharia que o acesso acabou e ele não acabou.
    h.rpc.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: "Acesso negado: só o dono da loja define cargos.",
      },
    });
    await abrirLista();
    expect(selo("Rita Gomes")).toBe("Administrador");
    await abrirFolhaDe("Rita Gomes");
    await clicar(botao("Remover acesso de administrador"));
    const listaAntes = cachedCustomersData;
    await clicar(botao("Tirar acesso"));

    expect(h.rpc).toHaveBeenCalledWith("definir_cargo", {
      p_user_id: "a2",
      p_cargo: "customer",
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Acesso negado: só o dono da loja define cargos.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(selo("Rita Gomes")).toBe("Administrador");
    expect(selo("Paulo Lima")).toBe("Cliente");
    expect(selo("Caio Alves")).toBe("Gerente");
    expect(cachedCustomersData).toBe(listaAntes);
    // sem releitura: erro comum do banco não é "sem resposta"
    expect(h.leituras).toHaveBeenCalledTimes(1);
  });

  it("rede sem resposta ao mudar o cargo: a lista RELÊ o banco e mostra o cargo de verdade (não o palpite)", async () => {
    // A chamada nunca volta, mas o banco chegou a gravar: na releitura o
    // Paulo já é administrador. O selo nasce do banco, não da tela.
    h.rpc.mockReturnValue(new Promise(() => {}));
    await abrirLista();
    expect(h.leituras).toHaveBeenCalledTimes(1);
    expect(selo("Paulo Lima")).toBe("Cliente");

    await abrirFolhaDe("Paulo Lima");
    await clicar(botao("Tornar administrador"));
    h.listaDoBanco = [
      conta("a1", "Paulo Lima", "admin"),
      clientes[1],
      clientes[2],
    ];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      botao("Dar acesso de administrador")?.click();
      await vi.advanceTimersByTimeAsync(21_000);
    });
    vi.useRealTimers();
    await act(async () => {
      await esperar(5);
    });

    expect(toast.error).toHaveBeenCalledWith(
      "Sem resposta da rede. Confira se o acesso mudou na lista antes de tentar de novo.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(h.leituras).toHaveBeenCalledTimes(2);
    expect(selo("Paulo Lima")).toBe("Administrador");
  });

  it("erro comum do banco NÃO relê a lista (só o 'sem resposta' relê)", async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Acesso negado." },
    });
    await abrirLista();
    await abrirFolhaDe("Paulo Lima");
    await clicar(botao("Tornar administrador"));
    await clicar(botao("Dar acesso de administrador"));
    expect(h.leituras).toHaveBeenCalledTimes(1);
  });
});
