// @vitest-environment jsdom
//
// Lote 357 (1a): desistências por contato a conferir entram na contagem de
// `useDevolucoesAbertas` (em paralelo e tolerando falha) e aparecem somadas no
// selo numérico e no `aria-label` do botão "Devoluções" em Pedidos.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDevolucoesAbertas } from "@/hooks/useDevolucoesAdmin";
import { rotuloBotaoDevolucoes } from "@/views/admin/AdminOrdersView";

type Resposta = { data: unknown; error: unknown };

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: h.rpc,
    from: vi.fn(() => ({
      select: vi.fn(() => Promise.resolve({ count: 0, error: null })),
    })),
  },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-1" },
    isAdmin: true,
    contaAindaTemAcessoAdmin: () => true,
  }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [],
    totalOrders: 0,
    isLoaded: true,
    loading: false,
    erroDaListagem: null,
    loadOrders: vi.fn(),
    updateOrderStatus: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/hooks/useAnularVendaDoBalcao", () => ({
  useAnularVendaDoBalcao: () => ({ anular: vi.fn() }),
}));
vi.mock("@/hooks/useNumerosDosPedidos", () => ({
  useNumerosDosPedidos: () => ({
    paraPreparar: 0,
    aguardandoPagamento: 0,
    aCaminho: 0,
    abertosComPagamentoAConferir: 0,
    finalizados: 0,
    pagoECancelado: 0,
    falhou: { finalizados: false, pagoECancelado: false },
    recarregar: vi.fn(),
    pedirRecarga: vi.fn(),
  }),
}));
vi.mock("@/hooks/useEstornosEmCursoDosPedidos", () => ({
  useEstornosEmCursoDosPedidos: () => ({ porPedido: {}, recarregar: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pendente() {
  let resolver!: (resposta: Resposta) => void;
  const promessa = new Promise<Resposta>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

function respostaDevolucoes(contagem: Record<string, number>): Resposta {
  return {
    data: { total: 0, contagem, itens: [] },
    error: null,
  };
}

function respostaDesistencias(total: number): Resposta {
  return {
    data: { total, itens: [] },
    error: null,
  };
}

const esperar = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("rotuloBotaoDevolucoes — singular, plural e partes zeradas", () => {
  it.each([
    [null, null, "Devoluções"],
    [0, 0, "Devoluções"],
    [0, undefined, "Devoluções"],
    [1, 0, "Devoluções, 1 em andamento"],
    [2, 0, "Devoluções, 2 em andamento"],
    [0, 1, "Devoluções, 1 desistência por contato a conferir"],
    [0, 3, "Devoluções, 3 desistências por contato a conferir"],
    [2, 1, "Devoluções, 2 em andamento e 1 desistência por contato a conferir"],
    [
      1,
      2,
      "Devoluções, 1 em andamento e 2 desistências por contato a conferir",
    ],
    [null, 1, "Devoluções, 1 desistência por contato a conferir"],
    [2, null, "Devoluções, 2 em andamento"],
  ] as const)(
    "abertas=%j, desistencias=%j -> %s",
    (abertas, desistencias, esperado) => {
      expect(rotuloBotaoDevolucoes(abertas, desistencias)).toBe(esperado);
    },
  );
});

describe("useDevolucoesAbertas — lê devoluções e desistências em paralelo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let lido: ReturnType<typeof useDevolucoesAbertas>;

  function Sonda({ ativo = true }: { ativo?: boolean }) {
    const resultado = useDevolucoesAbertas(ativo);
    useEffect(() => {
      lido = resultado;
    });
    return null;
  }

  beforeEach(() => {
    h.rpc.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  it("consulta as duas RPCs em paralelo (desistências sem itens) e expõe as contagens", async () => {
    const devPendente = pendente();
    const desPendente = pendente();
    h.rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucoes_listar") return devPendente.promessa;
      if (nome === "admin_desistencias_listar") return desPendente.promessa;
      return Promise.resolve({ data: null, error: null });
    });

    await act(async () => {
      raiz.render(<Sonda ativo={true} />);
    });

    // Ambas já foram disparadas juntas, sem uma esperar a outra.
    expect(h.rpc).toHaveBeenCalledWith("admin_devolucoes_listar", {
      p_limite: 1,
    });
    expect(h.rpc).toHaveBeenCalledWith("admin_desistencias_listar", {
      p_ler_itens: false,
    });

    await act(async () => {
      devPendente.resolver(respostaDevolucoes({ solicitada: 1, aprovada: 1 }));
      desPendente.resolver(respostaDesistencias(3));
      await esperar();
    });

    expect(lido).toEqual({ abertas: 2, solicitadas: 1, desistencias: 3 });
  });

  it("falha em desistências não derruba a contagem de devoluções e preserva valor anterior na releitura", async () => {
    h.rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucoes_listar") {
        return Promise.resolve(respostaDevolucoes({ solicitada: 2 }));
      }
      if (nome === "admin_desistencias_listar") {
        return Promise.reject(new Error("falha temporária"));
      }
      return Promise.resolve({ data: null, error: null });
    });

    await act(async () => {
      raiz.render(<Sonda ativo={true} />);
    });
    await act(async () => {
      await esperar();
    });

    expect(lido).toEqual({ abertas: 2, solicitadas: 2, desistencias: null });

    // Chegam desistências numa releitura; depois a leitura de desistências falha de novo e mantém o 1.
    h.rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucoes_listar") {
        return Promise.resolve(respostaDevolucoes({ solicitada: 2 }));
      }
      return Promise.resolve(respostaDesistencias(1));
    });
    await act(async () => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
      await esperar();
    });
    expect(lido).toEqual({ abertas: 2, solicitadas: 2, desistencias: 1 });

    h.rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucoes_listar") {
        return Promise.resolve(respostaDevolucoes({ solicitada: 3 }));
      }
      return Promise.resolve({ data: null, error: { message: "falhou" } });
    });
    await act(async () => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
      await esperar();
    });
    expect(lido).toEqual({ abertas: 3, solicitadas: 3, desistencias: 1 });
  });

  it("falha em devoluções não derruba desistências e resposta atrasada de desistências não volta o número", async () => {
    const desAntiga = pendente();
    let chamadaDes = 0;
    h.rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucoes_listar") {
        return Promise.resolve({ data: null, error: { message: "falhou" } });
      }
      chamadaDes += 1;
      if (chamadaDes === 1) return desAntiga.promessa;
      return Promise.resolve(respostaDesistencias(4));
    });

    await act(async () => {
      raiz.render(<Sonda ativo={true} />);
    });
    await act(async () => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
      await esperar();
    });
    expect(lido).toEqual({ abertas: null, solicitadas: 0, desistencias: 4 });

    await act(async () => {
      desAntiga.resolver(respostaDesistencias(9));
      await esperar();
    });
    expect(lido).toEqual({ abertas: null, solicitadas: 0, desistencias: 4 });
  });
});

describe("AdminOrdersView — botão Devoluções soma desistências no selo e no aria-label", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    h.rpc.mockReset();
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montarCom(abertas: number, desistencias: number) {
    h.rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucoes_listar") {
        return Promise.resolve(respostaDevolucoes({ solicitada: abertas }));
      }
      if (nome === "admin_desistencias_listar") {
        return Promise.resolve(respostaDesistencias(desistencias));
      }
      return Promise.resolve({ data: null, error: null });
    });
    const { AdminOrdersView } = await import("@/views/admin/AdminOrdersView");
    await act(async () => {
      raiz.render(<AdminOrdersView active={true} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar();
    });
    const botao = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Devoluções"]',
    );
    expect(botao).not.toBeNull();
    return botao!;
  }

  it("com 2 devoluções em andamento e 1 desistência: selo mostra 3 e aria-label diz as duas partes", async () => {
    const botao = await montarCom(2, 1);
    expect(botao.getAttribute("aria-label")).toBe(
      "Devoluções, 2 em andamento e 1 desistência por contato a conferir",
    );
    const spans = Array.from(botao.querySelectorAll("span"));
    expect(spans.map((s) => s.textContent)).toEqual(["Devoluções", "3"]);
  });

  it("só com 1 desistência por contato (0 devoluções formais): selo mostra 1 e aria-label cita só desistência", async () => {
    const botao = await montarCom(0, 1);
    expect(botao.getAttribute("aria-label")).toBe(
      "Devoluções, 1 desistência por contato a conferir",
    );
    const spans = Array.from(botao.querySelectorAll("span"));
    expect(spans.map((s) => s.textContent)).toEqual(["Devoluções", "1"]);
  });

  it("só com 2 desistências por contato: plural no aria-label e selo 2", async () => {
    const botao = await montarCom(0, 2);
    expect(botao.getAttribute("aria-label")).toBe(
      "Devoluções, 2 desistências por contato a conferir",
    );
    const spans = Array.from(botao.querySelectorAll("span"));
    expect(spans.map((s) => s.textContent)).toEqual(["Devoluções", "2"]);
  });

  it("sem devoluções nem desistências: sem selo numérico e aria-label simples", async () => {
    const botao = await montarCom(0, 0);
    expect(botao.getAttribute("aria-label")).toBe("Devoluções");
    const spans = Array.from(botao.querySelectorAll("span"));
    expect(spans.map((s) => s.textContent)).toEqual(["Devoluções"]);
  });
});
