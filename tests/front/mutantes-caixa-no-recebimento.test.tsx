// @vitest-environment jsdom
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import {
  AvisoDeCaixaNoRecebimento,
  ConfirmarRecebimento,
} from "@/components/admin/orders/ConfirmarRecebimento";
import type { Order, OrderStatus, PaymentMethod } from "@/types";
import type { SituacaoDoCaixa } from "@/types/financeiro";
import type { ReactNode } from "react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const avancar = vi.fn();
const receber = vi.fn();
const selecionar = vi.fn();
const anular = vi.fn();
const pedido = (sobre: Partial<Order> = {}): Order => ({
  id: "pedido-abc123",
  customer: {
    name: "Maria Aparecida dos Santos Albuquerque",
    whatsapp: "11999999999",
  },
  items: [
    {
      productId: "p1",
      name: "Caneca térmica Inox 500 ml",
      quantity: 2,
      price: 10,
      image: "",
    },
  ],
  subtotal: 20,
  total: 20,
  shipping: 0,
  discount: 0,
  status: "pending",
  paymentMethod: "online",
  paymentStatus: "pago",
  createdAt: "2026-10-17T12:00:00Z",
  updatedAt: "2026-10-17T12:00:00Z",
  cancelledAfterShipping: false,
  ...sobre,
});
const botao = (texto: string) => {
  const contexto = document.querySelector('[role="dialog"]') ?? document.body;
  return [...contexto.querySelectorAll("button")].find(
    (b) =>
      b.textContent?.trim() === texto || b.getAttribute("aria-label") === texto,
  );
};
async function clicar(texto: string) {
  const b = botao(texto);
  expect(b, texto).toBeTruthy();
  await act(async () => b!.click());
}
async function abrirAcoes() {
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        'button[aria-label^="Ações do pedido"]',
      )!
      .click(),
  );
}
function montar(
  order: Order,
  offline = false,
  consultarCaixa?: () => Promise<SituacaoDoCaixa>,
) {
  act(() =>
    root.render(
      <AdminOrderCard
        order={order}
        viewMode="compact"
        onSelect={selecionar}
        onWhatsApp={vi.fn()}
        onRegistrarPagamento={receber}
        consultarCaixa={consultarCaixa}
        registrandoPagamento={false}
        onStatusChange={avancar}
        onReceberAntesDeAvancar={receber}
        onAnularVenda={anular}
        isOffline={offline}
        destaquePrimario
      />,
    ),
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  avancar.mockResolvedValue(undefined);
  receber.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const consultarCaixa = vi.hoisted(() => vi.fn());

vi.mock("@/lib/situacao-do-caixa", () => ({
  consultarSituacaoDoCaixa: consultarCaixa,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn((nome: string) =>
      nome === "devolucoes_do_pedido" ? { data: [], error: null } : undefined,
    ),
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
      }),
    }),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {},
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/components/ui/alert-dialog", async () => {
  const { cloneElement, createContext, useContext, useState } = await import(
    "react"
  );
  // 15/10/2026: `DesfazerRecebimento` usa o AlertDialog SEM `open` (aberto
  // pelo `AlertDialogTrigger`); o das trocas de status é controlado por
  // `open`. O mock atende os dois: com `open`, igual a antes; sem `open`, o
  // gatilho abre e o conteúdo só aparece depois do toque.
  const Estado = createContext<{
    aberto: boolean;
    abrir: () => void;
  } | null>(null);
  return {
    AlertDialog: ({
      open,
      children,
    }: {
      open?: boolean;
      children: ReactNode;
    }) => {
      const [interno, setInterno] = useState(false);
      if (open !== undefined) return open ? <div>{children}</div> : null;
      return (
        <Estado.Provider
          value={{ aberto: interno, abrir: () => setInterno(true) }}
        >
          {children}
        </Estado.Provider>
      );
    },
    AlertDialogTrigger: ({
      children,
    }: {
      asChild?: boolean;
      children: React.ReactElement<{ onClick?: (e: unknown) => void }>;
    }) => {
      const estado = useContext(Estado);
      return cloneElement(children, {
        onClick: (e: unknown) => {
          children.props.onClick?.(e);
          estado?.abrir();
        },
      });
    },
    AlertDialogContent: ({ children }: { children: ReactNode }) => {
      const estado = useContext(Estado);
      if (estado && !estado.aberto) return null;
      return <div role="alertdialog">{children}</div>;
    },
    AlertDialogHeader: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    AlertDialogFooter: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    AlertDialogTitle: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    AlertDialogDescription: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    AlertDialogAction: ({
      children,
      onClick,
    }: {
      children: ReactNode;
      onClick?: () => void;
    }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
    AlertDialogCancel: ({
      children,
      onClick,
    }: {
      children: ReactNode;
      onClick?: () => void;
    }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
  };
});
function pedidoFake(overrides: {
  id: string;
  status?: OrderStatus;
  paymentMethod?: PaymentMethod;
  pagamentoRecebidoEm?: string | null;
}): Order {
  return {
    id: overrides.id,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    // Vazio de propósito: com item nenhum, `OrderItemsCard` não monta
    // `LazyImage`, que cria `new IntersectionObserver` — ausente no jsdom
    // deste projeto e fora do escopo desta tarefa. Mesma saída do outro
    // describe de `painel-avisa-pedido-pago-e-cancelado.test.tsx` que
    // também monta <OrderDetail> direto.
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: overrides.paymentMethod ?? "cash",
    status: overrides.status ?? "shipping",
    paymentStatus: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
    returnedToSellerAt: null,
    pagamentoRecebidoEm: overrides.pagamentoRecebidoEm ?? null,
    pagamentoRecebidoPor: null,
  };
}

function botaoComTexto(hospedeiro: HTMLElement, textoParcial: string) {
  return Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(textoParcial),
  );
}

const pedidoEmDinheiro = pedido({ paymentMethod: "cash", paymentStatus: null });
const textoDoCaixa =
  "O caixa está fechado. Se você registrar o recebimento agora, ele aparece no Extrato, mas não entra na conferência do caixa. Para incluir esse valor na conferência, abra o caixa antes de registrar.";

it("retira o aviso do cartão se o recebimento for registrado em outro aparelho", async () => {
  const consultar = vi
    .fn<() => Promise<SituacaoDoCaixa>>()
    .mockResolvedValue("fechado");
  montar(pedidoEmDinheiro, false, consultar);
  await clicar("Marcar como recebido");
  expect(document.body.textContent).toContain(textoDoCaixa);

  montar(
    { ...pedidoEmDinheiro, pagamentoRecebidoEm: "2026-10-17T12:30:00Z" },
    false,
    consultar,
  );
  expect(document.body.textContent).not.toContain(textoDoCaixa);
});

it("retira o aviso do cartão se o total da entrega for integralmente descontado", async () => {
  const consultar = vi
    .fn<() => Promise<SituacaoDoCaixa>>()
    .mockResolvedValue("fechado");
  const emEntrega: Order = { ...pedidoEmDinheiro, status: "shipping" };
  montar(emEntrega, false, consultar);
  await abrirAcoes();
  await clicar("Avançar → Finalizado");
  expect(document.body.textContent).toContain(textoDoCaixa);

  montar({ ...emEntrega, total: 0, discount: 20 }, false, consultar);
  expect(document.body.textContent).not.toContain(textoDoCaixa);
});

it("não consulta o caixa do cartão se a confirmação de entrega ficar desatualizada", async () => {
  const consultar = vi
    .fn<() => Promise<SituacaoDoCaixa>>()
    .mockResolvedValue("fechado");
  const emEntrega: Order = {
    ...pedidoEmDinheiro,
    status: "shipping",
    paymentMethod: "pix",
  };
  montar(emEntrega, false, consultar);
  await abrirAcoes();
  await clicar("Avançar → Finalizado");
  expect(document.body.textContent).toContain("Recebi");
  consultar.mockClear();

  montar(
    { ...emEntrega, status: "delivered", paymentMethod: "cash" },
    false,
    consultar,
  );
  expect(consultar).not.toHaveBeenCalled();
});

it.each(["pix", "card"] as const)(
  "não consulta o caixa ao marcar recebimento em %s no cartão",
  async (paymentMethod) => {
    const consultar = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValue("fechado");
    montar({ ...pedidoEmDinheiro, paymentMethod }, false, consultar);
    await clicar("Marcar como recebido");
    expect(document.body.textContent).toContain(
      "Recebeu os R$ 20,00 deste pedido?",
    );
    expect(consultar).not.toHaveBeenCalled();
  },
);

function consultaPendente() {
  let resolver!: (situacao: SituacaoDoCaixa) => void;
  const resposta = new Promise<SituacaoDoCaixa>((resolve) => {
    resolver = resolve;
  });
  return { consultar: vi.fn(() => resposta), resolver };
}

it("ignora o caixa fechado de uma consulta substituída por outra mais recente", async () => {
  const antiga = consultaPendente();
  const nova = consultaPendente();
  await act(async () =>
    root.render(
      <AvisoDeCaixaNoRecebimento consultarCaixa={antiga.consultar} />,
    ),
  );
  expect(antiga.consultar).toHaveBeenCalledTimes(1);
  await act(async () =>
    root.render(<AvisoDeCaixaNoRecebimento consultarCaixa={nova.consultar} />),
  );
  expect(nova.consultar).toHaveBeenCalledTimes(1);

  await act(async () => nova.resolver("aberto"));
  await act(async () => antiga.resolver("fechado"));
  expect(host.textContent).not.toContain(textoDoCaixa);
});

it("não anuncia caixa fechado se a consulta resolver durante a saída da janela", async () => {
  // O navegador fornece estilo computado vivo ao Radix; o jsdom dá uma cópia.
  // Simula só esse ponto para a janela real permanecer montada durante a saída.
  const estilo = globalThis.getComputedStyle;
  vi.spyOn(globalThis, "getComputedStyle").mockImplementation(
    (elemento, pseudo) => {
      const calculado = estilo(elemento, pseudo);
      if (elemento.matches('[data-slot="dialog-content"]')) {
        Object.defineProperty(calculado, "animationName", {
          get: () =>
            elemento.getAttribute("data-state") === "closed"
              ? "sair"
              : "entrar",
        });
      }
      return calculado;
    },
  );
  const pendente = consultaPendente();
  await act(async () =>
    root.render(
      <ConfirmarRecebimento
        total={20}
        consultarCaixa={pendente.consultar}
        aoConfirmar={async () => {}}
      />,
    ),
  );
  await clicar("Marcar como recebido");
  expect(pendente.consultar).toHaveBeenCalledTimes(1);
  const janela = document.querySelector('[role="dialog"]');
  expect(janela?.getAttribute("data-state")).toBe("open");

  await clicar("Ainda não");
  expect(janela?.isConnected).toBe(true);
  expect(janela?.getAttribute("data-state")).toBe("closed");
  await act(async () => pendente.resolver("fechado"));
  expect(janela?.textContent).not.toContain(textoDoCaixa);
});

async function montarFicha(order: Order) {
  const { OrderDetail } = await import("@/components/admin/orders/OrderDetail");
  await act(async () =>
    root.render(
      <OrderDetail
        order={order}
        onStatusChange={avancar}
        onRegistrarPagamento={receber}
      />,
    ),
  );
}

async function abrirConfirmacaoDaFicha() {
  const botaoAvancar = botaoComTexto(host, "Avançar");
  expect(botaoAvancar).toBeDefined();
  await act(async () => botaoAvancar!.click());
  expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain(
    "Recebeu os R$ 100,00 deste pedido?",
  );
}

it.each(["pix", "card"] as const)(
  "não consulta o caixa ao finalizar entrega em %s na ficha",
  async (paymentMethod) => {
    consultarCaixa.mockReset().mockResolvedValue("fechado");
    await montarFicha(pedidoFake({ id: "pedido-entrega", paymentMethod }));
    await abrirConfirmacaoDaFicha();
    expect(consultarCaixa).not.toHaveBeenCalled();
  },
);

it("não consulta o caixa para outro pedido ao trocar de ficha com a confirmação aberta", async () => {
  consultarCaixa.mockReset().mockResolvedValue("aberto");
  await montarFicha(pedidoFake({ id: "pedido-anterior" }));
  await abrirConfirmacaoDaFicha();
  expect(consultarCaixa).toHaveBeenCalledTimes(1);

  await montarFicha(pedidoFake({ id: "outro-pedido" }));
  expect(host.querySelector('[role="alertdialog"]')).toBeNull();
  expect(consultarCaixa).toHaveBeenCalledTimes(1);
});
