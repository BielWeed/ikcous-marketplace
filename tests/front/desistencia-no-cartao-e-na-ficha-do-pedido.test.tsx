// @vitest-environment jsdom
//
// A cliente desistia e nem o cartão nem a ficha do pedido diziam: a lojista
// enviava a mercadoria de quem já desistiu. Agora os dois mostram o aviso (a
// conferir OU já conferida) com atalho para Devoluções. Leitura que falha não
// quebra a lista nem passa por "não há desistência"; loja sem a função nova
// continua como era.
import {
  consumirDesistenciasConferidas,
  espiarDesistenciasConferidas,
} from "@/lib/desistencias-do-painel";
import type { Order } from "@/types";
import type { AdminOrdersView as TipoTela } from "@/views/admin/AdminOrdersView";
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

import { construtorDeContagens } from "./apoio/contagens-do-topo";

const { rpc, onNavigate } = vi.hoisted(() => ({
  rpc: vi.fn(),
  onNavigate: vi.fn(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));

function consultaDaFicha() {
  const construtor = construtorDeContagens() as unknown as Record<
    string,
    unknown
  >;
  construtor.maybeSingle = () => Promise.resolve({ data: null, error: null });
  return construtor;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: vi.fn(() => consultaDaFicha()),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

let mockOrders: Order[] = [];

vi.mock("@/hooks/useOrders", async () => {
  const real =
    await vi.importActual<typeof import("@/hooks/useOrders")>(
      "@/hooks/useOrders",
    );
  return {
    ErroPedidoMudou: real.ErroPedidoMudou,
    useOrders: () => ({
      orders: mockOrders,
      loadOrders: vi.fn(),
      updateOrderStatus: vi.fn(),
      totalOrders: mockOrders.length,
      isLoaded: true,
      loading: false,
    }),
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const COM = "11111111-1111-4111-8111-111111111111";
const SEM = "22222222-2222-4222-8222-222222222222";

function pedido(id: string, sobre: Partial<Order> = {}): Order {
  return {
    id,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    status: "pending",
    paymentStatus: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    cancelledAfterShipping: false,
    ...sobre,
  } as Order;
}

type Modo = "ok" | "falha" | "ausente";
let modo: Modo;
let situacao: "a_conferir" | "conferida";

function responder(nome: string) {
  if (nome !== "admin_desistencias_dos_pedidos") {
    return { data: null, error: { code: "XX000", message: "fora do caso" } };
  }
  if (modo === "ausente")
    return { data: null, error: { code: "PGRST202", message: "sem função" } };
  if (modo === "falha")
    return { data: null, error: { code: "08006", message: "caiu" } };
  return {
    data: [
      {
        pedido_id: COM,
        status: situacao,
        protocolo: "DES-ABC234",
        recebida_em: "2026-11-28T21:20:00Z",
      },
    ],
    error: null,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;
let Tela: typeof TipoTela;

beforeAll(async () => {
  ({ AdminOrdersView: Tela } = await import("@/views/admin/AdminOrdersView"));
}, 60_000);

beforeEach(() => {
  mockOrders = [pedido(COM), pedido(SEM)];
  modo = "ok";
  situacao = "a_conferir";
  consumirDesistenciasConferidas();
  onNavigate.mockReset();
  rpc.mockReset();
  rpc.mockImplementation((nome: string) => Promise.resolve(responder(nome)));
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
  vi.stubGlobal("ResizeObserver", ObservadorStub);
  vi.stubGlobal("IntersectionObserver", ObservadorStub);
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

async function abrir(selectedOrderId?: string) {
  await act(async () => {
    raiz.render(
      <Tela
        onNavigate={onNavigate}
        active={true}
        selectedOrderId={selectedOrderId}
      />,
    );
  });
}

const cartoes = () => [
  ...hospedeiro.querySelectorAll<HTMLElement>('[data-testid="pedido-card"]'),
];
const cartaoDe = (id: string) =>
  cartoes().find((c) => c.querySelector(`[data-abrir-pedido="${id}"]`));
const avisos = () => [
  ...hospedeiro.querySelectorAll<HTMLElement>(
    '[data-testid="aviso-de-desistencia"]',
  ),
];
const falha = () =>
  hospedeiro.querySelector<HTMLElement>(
    '[data-testid="falha-ao-conferir-desistencia"]',
  );
async function tocar(dentro: Element | null | undefined, texto: string) {
  const alvo = [...(dentro?.querySelectorAll("button") ?? [])].find(
    (b) => b.textContent?.trim() === texto,
  );
  expect(alvo, `botão "${texto}"`).toBeDefined();
  await act(async () => alvo?.click());
}
async function voltarAoApp() {
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

describe("cartão do pedido", () => {
  it("avisa só no pedido com desistência e leva a Devoluções", async () => {
    await abrir();

    expect(rpc).toHaveBeenCalledWith("admin_desistencias_dos_pedidos", {
      p_pedidos: [COM, SEM],
    });
    expect(avisos()).toHaveLength(1);
    const texto = cartaoDe(COM)?.textContent ?? "";
    expect(texto).toContain("A cliente pediu para desistir");
    expect(texto).toContain("DES-ABC234");
    expect(texto).toContain("Não envie nem entregue antes de falar com ela");
    expect(cartaoDe(SEM)?.textContent).not.toContain("desistir");

    await tocar(cartaoDe(COM), "Ver em Devoluções");
    expect(onNavigate).toHaveBeenCalledWith("admin-devolucoes", undefined);
    expect(onNavigate).not.toHaveBeenCalledWith("admin-orders", COM);
    expect(espiarDesistenciasConferidas()).toBe(false);
  });

  it("já conferida continua avisada, e o atalho abre nas conferidas", async () => {
    situacao = "conferida";
    await abrir();

    expect(cartaoDe(COM)?.textContent).toContain("já conferida");
    await tocar(cartaoDe(COM), "Ver em Devoluções");
    expect(espiarDesistenciasConferidas()).toBe(true);
  });

  it("pedido finalizado avisa sem mandar não enviar", async () => {
    mockOrders = [pedido(COM, { status: "delivered" })];
    await abrir();
    // O filtro "Em Aberto" é do servidor; aqui o hook entrega o que mandamos.
    const texto = cartaoDe(COM)?.textContent ?? "";
    expect(texto).toContain("A cliente pediu para desistir");
    expect(texto).not.toContain("Não envie");
  });

  it("falha na leitura: a lista continua e a tela diz que não conferiu", async () => {
    modo = "falha";
    await abrir();

    expect(cartoes()).toHaveLength(2);
    expect(avisos()).toHaveLength(0);
    expect(falha()?.textContent).toContain(
      "Não consegui conferir se há desistência",
    );

    modo = "ok";
    await tocar(falha(), "Tentar de novo");
    expect(falha()).toBeNull();
    expect(avisos()).toHaveLength(1);
  });

  it("releitura que falha não apaga o aviso que já estava na tela", async () => {
    await abrir();
    modo = "falha";
    await voltarAoApp();

    expect(avisos()).toHaveLength(1);
    expect(falha()).not.toBeNull();
  });

  it("relê ao voltar ao app e passa a mostrar a desistência que chegou", async () => {
    modo = "ausente";
    await abrir();
    expect(avisos()).toHaveLength(0);

    modo = "ok";
    await voltarAoApp();
    expect(avisos()).toHaveLength(1);
  });

  it("loja sem a função nova: a lista é a de sempre, sem aviso de erro", async () => {
    modo = "ausente";
    await abrir();

    expect(cartoes()).toHaveLength(2);
    expect(avisos()).toHaveLength(0);
    expect(falha()).toBeNull();
  });
});

describe("ficha do pedido", () => {
  it("mostra o aviso com o atalho para Devoluções", async () => {
    await abrir(COM);

    expect(cartoes()).toHaveLength(0);
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0].textContent).toContain("DES-ABC234");
    await tocar(avisos()[0], "Ver em Devoluções");
    expect(onNavigate).toHaveBeenCalledWith("admin-devolucoes", undefined);
  });

  it("pedido sem desistência não ganha aviso", async () => {
    await abrir(SEM);

    expect(avisos()).toHaveLength(0);
    expect(falha()).toBeNull();
  });

  it("falha na leitura: a ficha diz que não conferiu", async () => {
    modo = "falha";
    await abrir(COM);

    expect(avisos()).toHaveLength(0);
    expect(falha()?.textContent).toContain(
      "Não consegui conferir se há desistência",
    );
  });
});
