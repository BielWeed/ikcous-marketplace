// @vitest-environment jsdom
//
// Lote T53-E (T53-03 — Pedidos do Cliente na Escala 300):
// 1. Paginação real em `useOrders` para a cliente: `.range(0, 50)` na 1ª página
//    (51 linhas pedidas -> fatia 50 e marca `temMaisPedidosDoCliente`),
//    `carregarMaisPedidosDoCliente()` com `.range(offset, offset + 50)`,
//    deduplicação contra clique duplo e fronteira repetida, prazo com
//    `aguardarComPrazo`, guarda contra troca de conta e preservação de páginas
//    antigas + Realtime/pagamento em refreshes da 1ª página.
// 2. Teto de 50 pedidos no snapshot do `localStorage`, sem duplo
//    `JSON.stringify`, preservando a semântica de cache só no fetch.
// 3. Proibição absoluta de cooldown em `visibilitychange` (retorno do PIX).
// 4. Botão "Carregar mais pedidos" em `CartView` (loading, erro recuperável e
//    oculto quando `temMaisPedidosDoCliente` é `false`).
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order } from "@/types";
import { ArmazenamentoComCota } from "./helpers/armazenamento-com-cota";

type ConsultaPendente = {
  usuario: string | null;
  faixa: [number, number] | null;
  sinal: AbortSignal | null;
  resolve: (corpo: unknown) => void;
  reject: (erro: unknown) => void;
};

const rede = vi.hoisted(() => ({
  consultas: [] as Array<ConsultaPendente>,
  eventos: new Map<string, (payload: unknown) => Promise<void>>(),
}));

const conta = vi.hoisted(() => ({
  atual: "cliente-paginacao-1",
  usuarios: new Map<string, { id: string }>(),
}));

const estadoCartMock = vi.hoisted(() => ({
  usarDubleCart: false,
  pedidos: [] as Order[],
  temMais: false,
  carregandoMais: false,
  erroMais: null as string | null,
  carregarMais: vi.fn<() => Promise<Order[]>>(),
  fetchUserOrders: vi.fn<() => Promise<Order[]>>(),
}));

vi.mock("@/lib/supabase", () => {
  const builder = (tabela: string) => {
    let usuario: string | null = null;
    let faixa: [number, number] | null = null;
    let sinal: AbortSignal | null = null;
    const alvo: Record<string, unknown> = {
      select: () => alvo,
      eq: (coluna: string, valor: string) => {
        if (coluna === "user_id") usuario = valor;
        return alvo;
      },
      order: () => alvo,
      range: (inicio: number, fim: number) => {
        faixa = [inicio, fim];
        return alvo;
      },
      limit: () => alvo,
      or: () => alvo,
      in: () => alvo,
      abortSignal: (s: AbortSignal) => {
        sinal = s;
        return alvo;
      },
      single: () => alvo,
      maybeSingle: () => alvo,
    };
    // biome-ignore lint/suspicious/noThenProperty: mock de consulta Supabase precisa ser awaitable
    Object.defineProperty(alvo, "then", {
      value: (res: (v: unknown) => unknown, rej: (r: unknown) => unknown) =>
        new Promise((resolve, reject) => {
          if (tabela === "marketplace_orders") {
            rede.consultas.push({ usuario, faixa, sinal, resolve, reject });
          } else {
            resolve({ data: [], error: null, count: 0 });
          }
        }).then(res, rej),
    });
    return alvo;
  };
  const canal = () => {
    const alvo: Record<string, unknown> = {
      on: (
        _tipo: string,
        filtro: { filter?: string },
        handler: (payload: unknown) => Promise<void>,
      ) => {
        rede.eventos.set(filtro.filter ?? "", handler);
        return alvo;
      },
      subscribe: (cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return alvo;
      },
    };
    return alvo;
  };
  return {
    supabase: {
      from: (tabela: string) => builder(tabela),
      rpc: () => builder("rpc"),
      channel: () => canal(),
      removeChannel: () => Promise.resolve(),
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: conta.atual } } },
          error: null,
        }),
      },
    },
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => {
    let user = conta.usuarios.get(conta.atual);
    if (!user) {
      user = { id: conta.atual };
      conta.usuarios.set(conta.atual, user);
    }
    return { user, isAdmin: false, loading: false };
  },
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 10, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({
    cart: [],
    shippingFee: 10,
    updateQuantity: () => {},
    removeFromCart: () => {},
    selectedShippingOption: null,
    setSelectedShippingOption: () => {},
    setShippingCep: () => {},
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: vi.fn(),
    loading: false,
    erroAoCarregar: false,
  }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));
vi.mock("@/components/ui/custom/CartItemsList", () => ({
  CartItemsList: () => <div data-testid="itens" />,
}));
vi.mock("@/components/ui/custom/ShippingCalculator", () => ({
  ShippingCalculator: () => <div data-testid="calculadora" />,
}));
vi.mock("@/components/ui/custom/ShippingProgress", () => ({
  ShippingProgress: () => <div data-testid="progresso" />,
}));
vi.mock("@/components/ui/custom/CartFooterSummary", () => ({
  CartFooterSummary: () => <div data-testid="rodape" />,
}));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => <div data-testid="busca-pedido" />,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({
  EmptyCart: () => <div data-testid="carrinho-vazio" />,
}));

vi.mock("@/hooks/useOrders", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useOrders")>();
  return {
    ...real,
    useOrders: (
      enabled?: boolean,
      isAdmin?: boolean,
      options?: Parameters<typeof real.useOrders>[2],
    ) => {
      if (estadoCartMock.usarDubleCart) {
        return {
          orders: estadoCartMock.pedidos,
          loading: false,
          isLoaded: true,
          ordersLoadError: null,
          fetchUserOrders: estadoCartMock.fetchUserOrders,
          temMaisPedidosDoCliente: estadoCartMock.temMais,
          carregandoMaisPedidosDoCliente: estadoCartMock.carregandoMais,
          erroCarregarMaisPedidosDoCliente: estadoCartMock.erroMais,
          carregarMaisPedidosDoCliente: estadoCartMock.carregarMais,
        } as unknown as ReturnType<typeof real.useOrders>;
      }
      return real.useOrders(enabled, isAdmin, options);
    },
  };
});

import { PRAZO_DA_CONSULTA_DE_PEDIDOS_MS, useOrders } from "@/hooks/useOrders";
import { CartView } from "@/views/customer/CartView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function linhaPedido(
  indice: number,
  usuario = conta.atual,
  overrides: Record<string, unknown> = {},
) {
  const numero = String(indice).padStart(3, "0");
  // Indice menor = pedido mais recente (ordem DESC do banco).
  const baseMs = Date.parse("2026-12-01T12:00:00.000Z") - indice * 60_000;
  const iso = new Date(baseMs).toISOString();
  return {
    id: `ped-${numero}`,
    user_id: usuario,
    customer_name: "Cliente Teste",
    customer_data: { whatsapp: "34999999999" },
    items: [
      {
        id: `item-${numero}`,
        order_id: `ped-${numero}`,
        product_id: "prod-1",
        variant_id: null,
        quantity: 1,
        price: 50,
        product_name: `Peça ${numero}`,
        image_url: null,
        product: { imagem_url: null, imagem_urls: null },
      },
    ],
    address: null,
    total: 50,
    subtotal: 50,
    shipping: 0,
    discount: 0,
    payment_method: "pix",
    payment_status: "aguardando",
    status: indice <= 2 ? "pending" : "delivered",
    created_at: iso,
    updated_at: iso,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    ...overrides,
  };
}

function criarLinhas(de: number, ateInclusivo: number, usuario = conta.atual) {
  const lista = [];
  for (let i = de; i <= ateInclusivo; i += 1) {
    lista.push(linhaPedido(i, usuario));
  }
  return lista;
}

type HookExposto = ReturnType<typeof useOrders> & {
  temMaisPedidosDoCliente?: boolean;
  carregandoMaisPedidosDoCliente?: boolean;
  erroCarregarMaisPedidosDoCliente?: string | null;
  carregarMaisPedidosDoCliente?: () => Promise<Order[]>;
};

const exposto = new Map<string, HookExposto>();
const hook = () => exposto.get("atual") as HookExposto;

function SondaUseOrders() {
  const resultado = useOrders(true, false) as HookExposto;
  useEffect(() => {
    exposto.set("atual", resultado);
  });
  return null;
}

describe("useOrders — paginação do cliente, preservação no refresh e teto de localStorage", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: ArmazenamentoComCota;
  let seqUsuario = 0;

  async function montar() {
    await act(async () => {
      raiz.render(<SondaUseOrders />);
    });
  }

  beforeEach(() => {
    estadoCartMock.usarDubleCart = false;
    seqUsuario += 1;
    conta.atual = `cliente-paginacao-${seqUsuario}`;
    rede.consultas.length = 0;
    rede.eventos.clear();
    exposto.clear();
    // Dublê isolado de localStorage por teste: no Node 24 (CI Linux) o global
    // é o `Storage` Proxy do jsdom, em que `vi.spyOn(localStorage, "setItem")`
    // grava uma chave `"setItem"` em vez de interceptar o método; no Node 25 o
    // setup instala um objeto de reserva que não herda de `Storage.prototype`.
    // Stubar `ArmazenamentoComCota` garante comportamento idêntico nos dois.
    armazem = new ArmazenamentoComCota(Number.POSITIVE_INFINITY);
    vi.stubGlobal("localStorage", armazem);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    // Sem `localStorage.clear()` após desfazer stubs (no Node 25 o global volta
    // ao experimental quebrado até o próximo `beforeEach`). Cada teste nasce
    // com uma instância limpa de `ArmazenamentoComCota`.
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("consulta inicial aplica .range(0, 50), fatia 51 linhas para 50 e expõe temMaisPedidosDoCliente = true (limite exato 50 -> false)", async () => {
    await montar();

    let promessa1!: Promise<Order[]>;
    await act(async () => {
      promessa1 = hook().fetchUserOrders();
    });
    expect(rede.consultas).toHaveLength(1);
    expect(rede.consultas[0].faixa).toEqual([0, 50]);

    await act(async () => {
      rede.consultas[0].resolve({
        data: criarLinhas(1, 51),
        error: null,
      });
      await promessa1;
    });

    expect(hook().orders).toHaveLength(50);
    expect(hook().orders[0].id).toBe("ped-001");
    expect(hook().orders[49].id).toBe("ped-050");
    expect(hook().temMaisPedidosDoCliente).toBe(true);

    // Limite exato: exatamente 50 linhas retornadas = não há mais páginas.
    let promessa2!: Promise<Order[]>;
    await act(async () => {
      promessa2 = hook().fetchUserOrders();
    });
    expect(rede.consultas).toHaveLength(2);
    expect(rede.consultas[1].faixa).toEqual([0, 50]);
    await act(async () => {
      rede.consultas[1].resolve({
        data: criarLinhas(1, 50),
        error: null,
      });
      await promessa2;
    });

    expect(hook().orders).toHaveLength(50);
    expect(hook().temMaisPedidosDoCliente).toBe(false);
  });

  it("carregarMaisPedidosDoCliente carrega página 2 com .range(50, 100), deduplica clique duplo e fronteira repetida e não grava localStorage", async () => {
    await montar();
    const setItemSpy = vi.spyOn(armazem, "setItem");

    let p1!: Promise<Order[]>;
    await act(async () => {
      p1 = hook().fetchUserOrders();
    });
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 51), error: null });
      await p1;
    });
    expect(hook().temMaisPedidosDoCliente).toBe(true);
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(setItemSpy).toHaveBeenCalledWith(
      `ikcous_orders_cache_${conta.atual}`,
      expect.any(String),
    );
    const cacheAposPagina1 = armazem.getItem(
      `ikcous_orders_cache_${conta.atual}`,
    );
    expect(cacheAposPagina1).toBeTruthy();
    expect(JSON.parse(cacheAposPagina1 as string)).toHaveLength(50);

    // Clique duplo concorrente: apenas 1 consulta deve sair.
    let p2a!: Promise<Order[]>;
    let p2b!: Promise<Order[]>;
    await act(async () => {
      p2a = hook().carregarMaisPedidosDoCliente!();
      p2b = hook().carregarMaisPedidosDoCliente!();
    });
    expect(rede.consultas).toHaveLength(2);
    expect(rede.consultas[1].faixa).toEqual([50, 100]);
    expect(hook().carregandoMaisPedidosDoCliente).toBe(true);

    // Página 2 traz ped-050 repetido na fronteira + ped-051..ped-065 (16 linhas <= 50).
    await act(async () => {
      rede.consultas[1].resolve({
        data: criarLinhas(50, 65),
        error: null,
      });
      await Promise.all([p2a, p2b]);
    });

    expect(hook().carregandoMaisPedidosDoCliente).toBe(false);
    expect(hook().temMaisPedidosDoCliente).toBe(false);
    expect(hook().erroCarregarMaisPedidosDoCliente).toBeNull();
    expect(hook().orders).toHaveLength(65);
    expect(new Set(hook().orders.map((p) => p.id)).size).toBe(65);
    expect(hook().orders[64].id).toBe("ped-065");
    // Carregar página extra NÃO reescreve localStorage.
    expect(setItemSpy).toHaveBeenCalledTimes(1);
  });

  it("refresh subsequente preserva páginas já carregadas + atualizações de Realtime/pagamento e grava no máximo 50 no localStorage com 1 JSON.stringify", async () => {
    await montar();

    // Página 1 (51 linhas -> 50 em memória, temMais = true)
    let p1!: Promise<Order[]>;
    await act(async () => {
      p1 = hook().fetchUserOrders();
    });
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 51), error: null });
      await p1;
    });

    // Página 2 (20 linhas -> 70 em memória, temMais = false)
    let p2!: Promise<Order[]>;
    await act(async () => {
      p2 = hook().carregarMaisPedidosDoCliente!();
    });
    await act(async () => {
      rede.consultas[1].resolve({ data: criarLinhas(51, 70), error: null });
      await p2;
    });
    expect(hook().orders).toHaveLength(70);
    expect(hook().temMaisPedidosDoCliente).toBe(false);

    // Realtime atualiza ped-001 (pág 1) para PAGO em T2 e ped-060 (pág 2) para shipping em T2.
    const entregar = rede.eventos.get(`user_id=eq.${conta.atual}`);
    expect(entregar).toBeDefined();
    const t2 = "2026-12-02T10:00:00.000Z";
    await act(async () => {
      await entregar!({
        eventType: "UPDATE",
        new: linhaPedido(1, conta.atual, {
          status: "processing",
          payment_status: "pago",
          updated_at: t2,
        }),
        old: { id: "ped-001" },
      });
      await entregar!({
        eventType: "UPDATE",
        new: linhaPedido(60, conta.atual, {
          status: "shipping",
          updated_at: t2,
        }),
        old: { id: "ped-060" },
      });
    });

    // Agora dispara refresh da 1ª página: traz ped-000 novo + ped-001 VELHO (T1 aguardando) .. ped-050 (51 linhas).
    const stringifySpy = vi.spyOn(JSON, "stringify");
    let refresh!: Promise<Order[]>;
    await act(async () => {
      refresh = hook().fetchUserOrders(true);
    });
    expect(rede.consultas).toHaveLength(3);
    expect(rede.consultas[2].faixa).toEqual([0, 50]);

    await act(async () => {
      rede.consultas[2].resolve({
        data: criarLinhas(0, 50),
        error: null,
      });
      await refresh;
    });

    // Todos os 71 pedidos preservados (ped-000..ped-070), sem duplicatas e sem perder ped-050..ped-070.
    expect(hook().orders).toHaveLength(71);
    expect(new Set(hook().orders.map((p) => p.id)).size).toBe(71);
    expect(hook().orders[0].id).toBe("ped-000");
    expect(hook().orders[1].id).toBe("ped-001");
    expect(hook().orders[1].paymentStatus).toBe("pago");
    expect(hook().orders[1].status).toBe("processing");
    expect(hook().orders[50].id).toBe("ped-050");
    expect(hook().orders[60].id).toBe("ped-060");
    expect(hook().orders[60].status).toBe("shipping");
    expect(hook().orders[70].id).toBe("ped-070");
    // Páginas antigas já tinham sido esgotadas: não ressuscita o botão.
    expect(hook().temMaisPedidosDoCliente).toBe(false);

    // localStorage recebe NO MÁXIMO 50 pedidos (os 50 mais recentes) e com APENAS 1 JSON.stringify!
    const cacheRaw = localStorage.getItem(`ikcous_orders_cache_${conta.atual}`);
    expect(cacheRaw).toBeTruthy();
    const cache = JSON.parse(cacheRaw as string) as Order[];
    expect(cache).toHaveLength(50);
    expect(cache[0].id).toBe("ped-000");
    expect(cache[1].paymentStatus).toBe("pago");
    expect(cache[49].id).toBe("ped-049");
    expect(stringifySpy).toHaveBeenCalledTimes(1);
  });

  it("erro e estouro de prazo em carregarMaisPedidosDoCliente expõem erro recuperável sem perder pedidos nem apagar temMais", async () => {
    vi.useFakeTimers();
    await montar();

    let p1!: Promise<Order[]>;
    await act(async () => {
      p1 = hook().fetchUserOrders();
    });
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 51), error: null });
      await p1;
    });

    // Estoura prazo na 2ª página (consulta pendurada).
    let p2!: Promise<Order[]>;
    await act(async () => {
      p2 = hook().carregarMaisPedidosDoCliente!();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DE_PEDIDOS_MS + 100);
      await p2;
    });

    expect(hook().carregandoMaisPedidosDoCliente).toBe(false);
    expect(hook().erroCarregarMaisPedidosDoCliente).toBeTruthy();
    expect(hook().temMaisPedidosDoCliente).toBe(true);
    expect(hook().orders).toHaveLength(50);

    // Nova tentativa funciona e limpa o erro.
    let p3!: Promise<Order[]>;
    await act(async () => {
      p3 = hook().carregarMaisPedidosDoCliente!();
    });
    await act(async () => {
      rede.consultas[2].resolve({ data: criarLinhas(51, 55), error: null });
      await p3;
    });

    expect(hook().erroCarregarMaisPedidosDoCliente).toBeNull();
    expect(hook().temMaisPedidosDoCliente).toBe(false);
    expect(hook().orders).toHaveLength(55);
  });

  it("troca de conta durante carregarMaisPedidosDoCliente descarta a resposta tardia da conta anterior", async () => {
    await montar();

    let p1!: Promise<Order[]>;
    await act(async () => {
      p1 = hook().fetchUserOrders();
    });
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 51), error: null });
      await p1;
    });

    let p2!: Promise<Order[]>;
    await act(async () => {
      p2 = hook().carregarMaisPedidosDoCliente!();
    });
    expect(rede.consultas).toHaveLength(2);

    // Troca de conta antes da resposta da página 2 chegar.
    conta.atual = `cliente-paginacao-outra-${seqUsuario}`;
    await montar();
    expect(hook().orders).toEqual([]);
    expect(hook().temMaisPedidosDoCliente).toBe(false);

    // Resposta tardia da conta antiga chega depois.
    await act(async () => {
      rede.consultas[1].resolve({
        data: criarLinhas(51, 60, `cliente-paginacao-${seqUsuario}`),
        error: null,
      });
      await p2;
    });

    expect(hook().orders).toEqual([]);
    expect(hook().temMaisPedidosDoCliente).toBe(false);
  });

  it("PROIBIÇÃO PIX: visibilitychange dispara releitura imediata após 500 ms repetidas vezes sem cooldown", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    await montar();

    // 1ª volta do app do banco (PIX)
    act(() => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(rede.consultas).toHaveLength(1);
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 2), error: null });
    });

    // 2ª volta logo em seguida (sem cooldown!)
    act(() => {
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(rede.consultas).toHaveLength(2);
  });

  it("corrida fetchUserOrders em voo + carregarMaisPedidosDoCliente terminando primeiro: página 1 fica no topo, página 2 no fim e localStorage guarda os 50 mais recentes", async () => {
    await montar();

    // Carga inicial: 50 mais recentes em memória (ped-001..ped-050), temMais = true.
    let p1!: Promise<Order[]>;
    await act(async () => {
      p1 = hook().fetchUserOrders();
    });
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 51), error: null });
      await p1;
    });
    expect(hook().orders).toHaveLength(50);

    // 1) Refresh da 1ª página sai e fica EM VOO (idsNoInicio = ped-001..ped-050).
    let refreshEmVoo!: Promise<Order[]>;
    await act(async () => {
      refreshEmVoo = hook().fetchUserOrders(true);
    });
    expect(rede.consultas).toHaveLength(2);
    expect(rede.consultas[1].faixa).toEqual([0, 50]);

    // 2) Enquanto o refresh voa, a cliente carrega a página 2 (ped-051..ped-100) e ela termina PRIMEIRO.
    let pagina2!: Promise<Order[]>;
    await act(async () => {
      pagina2 = hook().carregarMaisPedidosDoCliente!();
    });
    expect(rede.consultas).toHaveLength(3);
    expect(rede.consultas[2].faixa).toEqual([50, 100]);
    await act(async () => {
      rede.consultas[2].resolve({ data: criarLinhas(51, 100), error: null });
      await pagina2;
    });
    expect(hook().orders).toHaveLength(100);

    // 3) Agora o refresh da 1ª página resolve: página 2 NÃO pode sofrer unshift nem sobrescrever localStorage.
    let retornoRefresh!: Order[];
    await act(async () => {
      rede.consultas[1].resolve({ data: criarLinhas(1, 51), error: null });
      retornoRefresh = await refreshEmVoo;
    });

    expect(hook().orders).toHaveLength(100);
    expect(hook().orders[0].id).toBe("ped-001");
    expect(hook().orders[49].id).toBe("ped-050");
    expect(hook().orders[50].id).toBe("ped-051");
    expect(hook().orders[99].id).toBe("ped-100");

    // localStorage preserva os 50 mais recentes (ped-001..ped-050), nunca ped-051..ped-100.
    const cache = JSON.parse(
      localStorage.getItem(`ikcous_orders_cache_${conta.atual}`) ?? "[]",
    ) as Order[];
    expect(cache).toHaveLength(50);
    expect(cache[0].id).toBe("ped-001");
    expect(cache[49].id).toBe("ped-050");

    // Retorno de fetchUserOrders devolve apenas a 1ª página revalidada (sem antigosPreservados stale).
    expect(retornoRefresh).toHaveLength(50);
    expect(retornoRefresh.some((p) => p.id === "ped-051")).toBe(false);
  });

  it("retorno Promise<Order[]> de fetchUserOrders devolve somente os pedidos revalidados da 1ª página (sem antigosPreservados stale)", async () => {
    await montar();

    let p1!: Promise<Order[]>;
    await act(async () => {
      p1 = hook().fetchUserOrders();
    });
    await act(async () => {
      rede.consultas[0].resolve({ data: criarLinhas(1, 51), error: null });
      await p1;
    });

    let p2!: Promise<Order[]>;
    await act(async () => {
      p2 = hook().carregarMaisPedidosDoCliente!();
    });
    await act(async () => {
      rede.consultas[1].resolve({ data: criarLinhas(51, 70), error: null });
      await p2;
    });
    expect(hook().orders).toHaveLength(70);

    // Refresh traz ped-000 novo + ped-001..ped-049 (empurrando ped-050 para #51).
    let promessaRefresh!: Promise<Order[]>;
    await act(async () => {
      promessaRefresh = hook().fetchUserOrders();
    });
    expect(rede.consultas).toHaveLength(3);
    let retorno!: Order[];
    await act(async () => {
      rede.consultas[2].resolve({ data: criarLinhas(0, 50), error: null });
      retorno = await promessaRefresh;
    });

    // O estado em memória preserva todos os 71 pedidos...
    expect(hook().orders).toHaveLength(71);
    // ...mas o retorno de fetchUserOrders contém APENAS os 50 efetivamente revalidados na 1ª página.
    expect(retorno).toHaveLength(50);
    expect(retorno[0].id).toBe("ped-000");
    expect(retorno[49].id).toBe("ped-049");
    expect(retorno.some((p) => p.id === "ped-050")).toBe(false);
    expect(retorno.some((p) => p.id === "ped-055")).toBe(false);
  });
});

describe("CartView — botão 'Carregar mais pedidos' na aba Meus Pedidos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  const pedidoExemplo: Order = {
    id: "ped-001",
    customer: { name: "Maria", whatsapp: "34999999999" },
    items: [
      {
        productId: "p1",
        name: "Vestido Teste",
        price: 120,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 120,
    shipping: 0,
    discount: 0,
    total: 120,
    paymentMethod: "pix",
    status: "delivered",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    cancelledAfterShipping: false,
  };

  async function renderizar() {
    await act(async () => {
      raiz.render(<CartView onNavigate={() => {}} initialTab="orders" />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const buscarBotao = (textoEsperado: string) =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === textoEsperado,
    ) as HTMLButtonElement | undefined;

  beforeEach(() => {
    estadoCartMock.usarDubleCart = true;
    estadoCartMock.pedidos = [pedidoExemplo];
    estadoCartMock.temMais = false;
    estadoCartMock.carregandoMais = false;
    estadoCartMock.erroMais = null;
    estadoCartMock.carregarMais.mockReset().mockResolvedValue([]);
    estadoCartMock.fetchUserOrders
      .mockReset()
      .mockResolvedValue([pedidoExemplo]);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    estadoCartMock.usarDubleCart = false;
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  it("não exibe botão quando temMaisPedidosDoCliente é false e exibe quando é true disparando carregarMaisPedidosDoCliente", async () => {
    estadoCartMock.temMais = false;
    await renderizar();
    expect(buscarBotao("Carregar mais pedidos")).toBeUndefined();

    estadoCartMock.temMais = true;
    await renderizar();
    const botao = buscarBotao("Carregar mais pedidos");
    expect(botao).toBeDefined();
    expect(botao?.disabled).toBe(false);

    await act(async () => {
      botao?.click();
    });
    expect(estadoCartMock.carregarMais).toHaveBeenCalledTimes(1);
  });

  it("mostra estado desabilitado 'Carregando...' durante a busca e erro recuperável com 'Tentar novamente'", async () => {
    estadoCartMock.temMais = true;
    estadoCartMock.carregandoMais = true;
    await renderizar();

    const carregando = buscarBotao("Carregando...");
    expect(carregando).toBeDefined();
    expect(carregando?.disabled).toBe(true);

    estadoCartMock.carregandoMais = false;
    estadoCartMock.erroMais = "Não conseguimos carregar mais pedidos agora.";
    await renderizar();

    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain(
      "Não conseguimos carregar mais pedidos agora.",
    );
    const tentar = buscarBotao("Tentar novamente");
    expect(tentar).toBeDefined();
    expect(tentar?.disabled).toBe(false);

    await act(async () => {
      tentar?.click();
    });
    expect(estadoCartMock.carregarMais).toHaveBeenCalledTimes(1);
  });
});
