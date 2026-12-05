// @vitest-environment jsdom
//
// Lote 3 do Trem 14 — `AdminCustomersView`:
//  1. Quando `pageToFetch > maxPage`, `loading` não é solto antes da releitura
//     de `maxPage`.
//  2. `handleSort` (cabeçalho) e paginação incrementam `rodadaRef` de imediato,
//     descartando uma resposta atrasada da rodada anterior ainda durante os
//     320 ms do debounce (sem gravar por cima da tela nem do cache).
//  3. Clique no-op no cabeçalho já ativo na página 1 não deixa `loading` preso.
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

import {
  type Customer,
  cachedCustomersData,
  limparCachesDeAdmin,
} from "@/utils/admin_cache";
import type { AdminCustomersView as TipoClientes } from "@/views/admin/AdminCustomersView";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Resposta = { data: unknown; error: unknown };

function cliente(id: string, nome: string): Customer {
  return {
    id,
    full_name: nome,
    email: `${id}@fixture.invalid`,
    phone: null,
    role: "customer",
    created_at: "2026-10-01T12:00:00Z",
    orders_count: 1,
    total_spent: 50,
  };
}

function sucesso(clientes: Customer[], total: number): Resposta {
  return {
    data: {
      data: clientes,
      total_count: total,
      stats: {
        total_customers: total,
        global_ltv: 1000,
        global_orders: 10,
        new_customers_30d: 0,
      },
    },
    error: null,
  };
}

function pendente() {
  let resolver!: (resposta: Resposta) => void;
  const promessa = new Promise<Resposta>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

let AdminCustomersView: typeof TipoClientes;

beforeAll(async () => {
  ({ AdminCustomersView } = await import("@/views/admin/AdminCustomersView"));
}, 60_000);

describe("AdminCustomersView — maxPage loading e rodadaRef em ordenação/paginação", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    rpc.mockReset();
    limparCachesDeAdmin();
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) =>
        chave === "admin_customers_view_mode" ? "detailed" : null,
      setItem: () => {},
      removeItem: () => {},
    });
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
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    limparCachesDeAdmin();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function montar() {
    await act(async () => {
      raiz.render(<AdminCustomersView active={true} onNavigate={vi.fn()} />);
    });
  }

  function listaEstaCarregando() {
    return (
      hospedeiro
        .querySelector(".admin-topo-lista [aria-busy]")
        ?.getAttribute("aria-busy") === "true"
    );
  }

  function botao(texto: string): HTMLButtonElement {
    const achado = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
    if (!achado) throw new Error(`Botão "${texto}" ausente`);
    return achado;
  }

  function cabecalho(rotulo: string): HTMLElement {
    const achado = [
      ...hospedeiro.querySelectorAll<HTMLElement>('[role="button"]'),
    ].find((el) => el.textContent?.trim() === rotulo);
    if (!achado) throw new Error(`Cabeçalho "${rotulo}" ausente`);
    return achado;
  }

  it("pageToFetch > maxPage mantém loading=true até a releitura de maxPage concluir", async () => {
    const pagina0Recuperada = pendente();
    rpc
      .mockResolvedValueOnce(sucesso([cliente("c1", "João Silva")], 24))
      .mockResolvedValueOnce(sucesso([], 12))
      .mockReturnValueOnce(pagina0Recuperada.promessa);

    await montar();
    await avancar(320);
    expect(listaEstaCarregando()).toBe(false);

    // Pede página 2 (índice 1); servidor responde vazio com total=12 (maxPage=0).
    await act(async () => {
      botao("Próximo").click();
    });
    await avancar(320);
    expect(rpc).toHaveBeenCalledTimes(2);
    // Antes do efeito disparar a releitura de maxPage, loading NÃO pode ter caído.
    expect(listaEstaCarregando()).toBe(true);

    await avancar(320);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(listaEstaCarregando()).toBe(true);

    await act(async () => {
      pagina0Recuperada.resolver(
        sucesso([cliente("c2", "Maria Recuperada")], 12),
      );
    });
    expect(listaEstaCarregando()).toBe(false);
    expect(hospedeiro.textContent).toContain("Maria Recuperada");
  });

  it("handleSort incrementa rodadaRef na hora e descarta resposta atrasada da rodada anterior antes dos 320 ms", async () => {
    const rodadaAnterior = pendente();
    const novaOrdem = pendente();
    rpc
      .mockResolvedValueOnce(sucesso([cliente("c1", "João Inicial")], 24))
      .mockReturnValueOnce(rodadaAnterior.promessa)
      .mockReturnValueOnce(novaOrdem.promessa);

    await montar();
    await avancar(320);
    expect(hospedeiro.textContent).toContain("João Inicial");

    // Dispara consulta da página 2 (fica em voo).
    await act(async () => {
      botao("Próximo").click();
    });
    await avancar(320);
    expect(rpc).toHaveBeenCalledTimes(2);

    // Antes de a página 2 responder, clica no cabeçalho "Cliente" (handleSort).
    await act(async () => {
      cabecalho("Cliente").click();
    });
    await avancar(100);
    expect(rpc).toHaveBeenCalledTimes(2);

    // Resposta atrasada da página 2 chega antes do novo debounce: precisa ser descartada!
    await act(async () => {
      rodadaAnterior.resolver(sucesso([cliente("velho", "Cliente Velho")], 24));
    });
    expect(hospedeiro.textContent).not.toContain("Cliente Velho");
    expect(cachedCustomersData?.customers.map((c) => c.id)).toEqual(["c1"]);
    expect(listaEstaCarregando()).toBe(true);

    await avancar(220);
    expect(rpc).toHaveBeenCalledTimes(3);
    await act(async () => {
      novaOrdem.resolver(sucesso([cliente("novo", "Ana Nova")], 24));
    });
    expect(hospedeiro.textContent).toContain("Ana Nova");
    expect(listaEstaCarregando()).toBe(false);
  });

  it("paginação incrementa rodadaRef na hora e descarta resposta atrasada da página anterior antes dos 320 ms", async () => {
    const pagina2 = pendente();
    const pagina1 = pendente();
    rpc
      .mockResolvedValueOnce(sucesso([cliente("c1", "João Inicial")], 36))
      .mockReturnValueOnce(pagina2.promessa)
      .mockReturnValueOnce(pagina1.promessa);

    await montar();
    await avancar(320);

    await act(async () => {
      botao("Próximo").click();
    });
    await avancar(320);
    expect(rpc).toHaveBeenCalledTimes(2);

    // Antes de a página 2 chegar, volta para a página 1.
    await act(async () => {
      botao("Anterior").click();
    });
    await avancar(100);
    expect(rpc).toHaveBeenCalledTimes(2);

    await act(async () => {
      pagina2.resolver(sucesso([cliente("p2", "Cliente Pagina 2")], 36));
    });
    expect(hospedeiro.textContent).not.toContain("Cliente Pagina 2");
    expect(cachedCustomersData?.customers.map((c) => c.id)).toEqual(["c1"]);
    expect(listaEstaCarregando()).toBe(true);

    await avancar(220);
    expect(rpc).toHaveBeenCalledTimes(3);
    await act(async () => {
      pagina1.resolver(sucesso([cliente("p1", "Cliente Pagina 1")], 36));
    });
    expect(hospedeiro.textContent).toContain("Cliente Pagina 1");
    expect(listaEstaCarregando()).toBe(false);
  });

  it("1º clique no-op no cabeçalho 'Total já comprado' na página 1 não deixa loading preso", async () => {
    rpc.mockResolvedValue(sucesso([cliente("c1", "João Inicial")], 1));
    await montar();
    await avancar(320);
    expect(listaEstaCarregando()).toBe(false);

    await act(async () => {
      cabecalho("Total já comprado").click();
    });
    expect(listaEstaCarregando()).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
