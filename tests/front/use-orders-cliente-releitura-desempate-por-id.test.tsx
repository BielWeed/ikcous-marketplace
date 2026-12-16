// @vitest-environment jsdom
//
// Meus pedidos (useOrders, lado da cliente): ao rereler a 1ª página, o servidor
// ordena por `created_at DESC, id DESC`. Quando dois pedidos têm a MESMA data,
// quem decide o que é "mais antigo que o corte da página" é o id. Com o
// desempate invertido, um pedido já guardado no aparelho, com a data do corte e
// id menor (portanto depois dele na ordem do banco), era tratado como "mais
// novo que o corte, mas ausente da resposta" e sumia da lista até a cliente
// tocar em "Carregar mais".
// Dados 100% inventados. (Dublês copiados de
// useorders-paginacao-e-teto-localstorage.test.tsx.)
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order } from "@/types";
import { ArmazenamentoComCota } from "./helpers/armazenamento-com-cota";

type ConsultaPendente = {
  resolve: (corpo: unknown) => void;
  reject: (erro: unknown) => void;
};

const rede = vi.hoisted(() => ({
  consultas: [] as Array<ConsultaPendente>,
}));

const conta = vi.hoisted(() => ({
  atual: "cliente-desempate-1",
  usuarios: new Map<string, { id: string }>(),
}));

vi.mock("@/lib/supabase", () => {
  const builder = (tabela: string) => {
    const alvo: Record<string, unknown> = {
      select: () => alvo,
      eq: () => alvo,
      order: () => alvo,
      range: () => alvo,
      limit: () => alvo,
      or: () => alvo,
      in: () => alvo,
      abortSignal: () => alvo,
      single: () => alvo,
      maybeSingle: () => alvo,
    };
    // biome-ignore lint/suspicious/noThenProperty: mock de consulta Supabase precisa ser awaitable
    Object.defineProperty(alvo, "then", {
      value: (res: (v: unknown) => unknown, rej: (r: unknown) => unknown) =>
        new Promise((resolve, reject) => {
          if (tabela === "marketplace_orders") {
            rede.consultas.push({ resolve, reject });
          } else {
            resolve({ data: [], error: null, count: 0 });
          }
        }).then(res, rej),
    });
    return alvo;
  };
  const canal = () => {
    const alvo: Record<string, unknown> = {
      on: () => alvo,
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

import { useOrders } from "@/hooks/useOrders";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const DATA_DO_CORTE = "2026-12-01T09:00:00.000Z";

// Uma linha como o banco devolve (`marketplace_orders`).
function linhaPedido(
  indice: number,
  usuario: string,
  sobrescritas: Record<string, unknown> = {},
) {
  const numero = String(indice).padStart(3, "0");
  // Índice menor = pedido mais recente (ordem DESC do banco).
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
    status: "delivered",
    created_at: iso,
    updated_at: iso,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    ...sobrescritas,
  };
}

// O mesmo pedido, no formato que o aparelho guarda no cache local.
function pedidoDoCache(id: string, createdAt: string): Order {
  return {
    id,
    customer: { name: "Cliente Inventada", whatsapp: "34999990000" },
    items: [
      {
        productId: "p1",
        name: `Peça ${id}`,
        price: 10,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 10,
    shipping: 0,
    discount: 0,
    total: 10,
    paymentMethod: "pix",
    status: "delivered",
    createdAt,
    updatedAt: createdAt,
    cancelledAfterShipping: false,
  };
}

const exposto = new Map<string, ReturnType<typeof useOrders>>();
const hook = () => exposto.get("atual") as ReturnType<typeof useOrders>;

function ExpoeUseOrders() {
  const resultado = useOrders(true, false);
  useEffect(() => {
    exposto.set("atual", resultado);
  });
  return null;
}

describe("useOrders (cliente): releitura da 1ª página com pedidos de data idêntica", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let seqUsuario = 0;

  beforeEach(() => {
    seqUsuario += 1;
    conta.atual = `cliente-desempate-${seqUsuario}`;
    rede.consultas.length = 0;
    exposto.clear();
    // Cache local isolado por teste (mesmo motivo dos testes de paginação: o
    // `localStorage` global muda de forma entre versões do Node).
    vi.stubGlobal(
      "localStorage",
      new ArmazenamentoComCota(Number.POSITIVE_INFINITY),
    );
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("o pedido de mesma data e id MENOR que o do corte continua na lista (e não duplica)", async () => {
    // Cache do aparelho: 49 pedidos mais novos + 'ped-050a', com a data do corte.
    const cache: Order[] = [];
    for (let i = 1; i <= 49; i += 1) {
      const n = String(i).padStart(3, "0");
      cache.push(
        pedidoDoCache(
          `ped-${n}`,
          new Date(
            Date.parse("2026-12-01T12:00:00.000Z") - i * 60_000,
          ).toISOString(),
        ),
      );
    }
    cache.push(pedidoDoCache("ped-050a", DATA_DO_CORTE));
    localStorage.setItem(
      `ikcous_orders_cache_${conta.atual}`,
      JSON.stringify(cache),
    );

    await act(async () => {
      raiz.render(<ExpoeUseOrders />);
    });
    expect(hook().orders.map((p) => p.id)).toContain("ped-050a");

    // Servidor (created_at DESC, id DESC): 49 mais novos, 'ped-050b' (o corte
    // da página) e 'ped-050a' como 51ª linha, já fora da página.
    const linhas = [
      ...Array.from({ length: 49 }, (_, i) => linhaPedido(i + 1, conta.atual)),
      linhaPedido(50, conta.atual, {
        id: "ped-050b",
        created_at: DATA_DO_CORTE,
        updated_at: DATA_DO_CORTE,
      }),
      linhaPedido(50, conta.atual, {
        id: "ped-050a",
        created_at: DATA_DO_CORTE,
        updated_at: DATA_DO_CORTE,
      }),
    ];
    let releitura!: Promise<Order[]>;
    await act(async () => {
      releitura = hook().fetchUserOrders(true);
    });
    expect(rede.consultas).toHaveLength(1);
    await act(async () => {
      rede.consultas[0].resolve({ data: linhas, error: null });
      await releitura;
    });

    const ids = hook().orders.map((p) => p.id);
    expect(hook().temMaisPedidosDoCliente).toBe(true);
    expect(ids).toContain("ped-050b");
    // 'ped-050a' vem DEPOIS do corte na ordem do banco (id menor): fica na lista.
    expect(ids).toContain("ped-050a");
    expect(new Set(ids).size).toBe(ids.length);
  });
});
