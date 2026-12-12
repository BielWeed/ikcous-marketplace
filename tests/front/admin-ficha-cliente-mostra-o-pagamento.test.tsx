// @vitest-environment jsdom
//
// Caça "Clientes no painel" (01/12/2026), item 1 — a aba Pedidos da ficha da
// cliente só mostrava o ANDAMENTO e o valor de cada pedido:
//   - PIX pago depois de vencer aparecia só "Cancelado" (o banco guarda
//     status 'cancelled' + payment_status 'pago_apos_expirar') e o resumo o
//     jogava em "fora da conta": a lojista respondia à cliente que não recebeu;
//     o resumo diz "pago fora do fluxo" (LOTE-799): o mesmo 'pago_apos_expirar'
//     nasce também de pedido CANCELADO pago depois, não só de PIX vencido;
//   - PIX ainda não pago lia "Novo Pedido R$ X", igual a um pago;
//   - devolução total com o pedido ainda "Finalizado" ficava verde, e o total
//     não somava sem explicação.
// Cada linha passa a ter o MESMO selo de pagamento da tela de Pedidos
// (`PaymentStatusBadge`), e o resumo separa os pagos depois de vencer.
import type { AdminUserDetailView as TipoTelaFicha } from "@/views/admin/AdminUserDetailView";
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

type PedidoFalso = {
  id: string;
  status: string;
  total: number;
  payment_status: string | null;
};

const { estado } = vi.hoisted(() => ({
  estado: { orders: [] as PedidoFalso[] },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "admin-1" } }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () =>
      Promise.resolve({
        data: {
          profile: {
            id: "00000000-0000-4000-8000-000000000001",
            full_name: "Cliente de Prova",
            role: "customer",
            created_at: "2026-02-07T00:00:00Z",
            email: "prova@exemplo.com",
            whatsapp: "34999999999",
          },
          orders: estado.orders.map((o) => ({
            ...o,
            created_at: "2026-08-18T00:00:00Z",
            items: [],
          })),
          cart_items: [],
          addresses: [],
        },
        error: null,
      }),
    from: () => ({
      select: () => ({
        in: () => Promise.resolve({ data: [], error: null }),
        // A aba Voz do Cliente lê `reviews`/`questions` com `.eq().order()`.
        eq: () => ({
          order: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
      delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
    }),
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperar(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("AdminUserDetailView — a aba Pedidos diz se o pedido foi pago", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let TelaFicha: typeof TipoTelaFicha;

  beforeAll(async () => {
    ({ AdminUserDetailView: TelaFicha } = await import(
      "@/views/admin/AdminUserDetailView"
    ));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function abrirFicha() {
    const AdminUserDetailView = TelaFicha;
    await act(async () => {
      raiz.render(
        <AdminUserDetailView
          userId="00000000-0000-4000-8000-000000000001"
          onBack={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperar(50);
    });
  }

  const texto = () => (hospedeiro.textContent ?? "").replace(/\s+/g, " ");

  /** A linha da tabela do pedido cujo número termina em `final`. */
  function linhaDoPedido(final: string): HTMLElement {
    const botao = hospedeiro.querySelector<HTMLElement>(
      `[aria-label^="Abrir o pedido"][aria-label$="${final}"]`,
    );
    const linha = botao?.closest<HTMLElement>('[role="row"], tr');
    if (!linha) throw new Error(`Linha do pedido ${final} não achada`);
    return linha;
  }

  const textoDa = (el: HTMLElement) =>
    (el.textContent ?? "").replace(/\s+/g, " ");

  /** Texto de cada `span` — o número do card cola no texto vizinho. */
  const spans = () =>
    [...hospedeiro.querySelectorAll("span")].map((s) =>
      (s.textContent ?? "").replace(/\s+/g, " ").trim(),
    );

  it("PIX pago depois de vencer não fica só 'Cancelado': leva o selo de atenção", async () => {
    estado.orders = [
      {
        id: "aaaa1111-0000-0000-0000-00000000a001",
        status: "cancelled",
        total: 80,
        payment_status: "pago_apos_expirar",
      },
    ];
    await abrirFicha();

    const linha = linhaDoPedido("a001".toUpperCase());
    expect(textoDa(linha)).toContain("Pago fora do fluxo");
    // A frase inteira fica no `title` (selo compacto, coluna estreita).
    expect(
      linha.querySelector('[title="Pago fora do fluxo — precisa de atenção"]'),
    ).not.toBeNull();
  });

  it("PIX ainda não pago diz que aguarda pagamento, diferente de um pago", async () => {
    estado.orders = [
      {
        id: "bbbb2222-0000-0000-0000-00000000b002",
        status: "pending",
        total: 50,
        payment_status: "aguardando",
      },
      {
        id: "cccc3333-0000-0000-0000-00000000c003",
        status: "pending",
        total: 50,
        payment_status: "pago",
      },
    ];
    await abrirFicha();

    const aguardando = textoDa(linhaDoPedido("B002"));
    const pago = textoDa(linhaDoPedido("C003"));
    expect(aguardando).toMatch(/Aguardando pgto\./);
    expect(pago).not.toMatch(/Aguardando/);
    expect(pago).toMatch(/Pago/);
  });

  it("devolução total com o pedido finalizado mostra 'Estornado', não só o verde", async () => {
    estado.orders = [
      {
        id: "dddd4444-0000-0000-0000-00000000d004",
        status: "delivered",
        total: 120,
        payment_status: "estornado",
      },
    ];
    await abrirFicha();

    expect(textoDa(linhaDoPedido("D004"))).toContain("Estornado");
  });

  it("o resumo separa os pagos fora do fluxo dos que ficaram fora da conta", async () => {
    estado.orders = [
      {
        id: "eeee5555-0000-0000-0000-00000000e005",
        status: "cancelled",
        total: 80,
        payment_status: "pago_apos_expirar",
      },
      {
        id: "ffff6666-0000-0000-0000-00000000f006",
        status: "cancelled",
        total: 40,
        payment_status: "expirado",
      },
      {
        id: "abab7777-0000-0000-0000-00000000a007",
        status: "delivered",
        total: 30,
        payment_status: "pago",
      },
    ];
    await abrirFicha();

    expect(texto()).toMatch(/1 pedido pago fora do fluxo — veja em Pedidos/i);
    // O que sobra fora da conta é só o cancelado de verdade.
    expect(spans()).toContain("1 fora da conta");
    expect(spans()).not.toContain("2 fora da conta");
  });

  it("dois pagos fora do fluxo: plural, e sem 'fora da conta' quando não sobra nenhum", async () => {
    estado.orders = [
      {
        id: "acac8888-0000-0000-0000-00000000a008",
        status: "cancelled",
        total: 80,
        payment_status: "pago_apos_expirar",
      },
      {
        id: "adad9999-0000-0000-0000-00000000a009",
        status: "cancelled",
        total: 60,
        payment_status: "pago_apos_expirar",
      },
    ];
    await abrirFicha();

    expect(texto()).toMatch(/2 pedidos pagos fora do fluxo — veja em Pedidos/i);
    expect(texto()).not.toMatch(/fora da conta/i);
  });

  it("pago fora do fluxo que a loja seguiu adiante já conta: não sai de 'fora da conta'", async () => {
    // Pedido 'pago_apos_expirar' que a lojista levou para "Em Separação" CONTA
    // (não é cancelado) e já está no total: não é descarte, então nem tira do
    // "fora da conta" nem ganha a linha de pagos fora do fluxo.
    estado.orders = [
      {
        id: "afaf1111-0000-0000-0000-00000000a011",
        status: "processing",
        total: 80,
        payment_status: "pago_apos_expirar",
      },
      {
        id: "agag2222-0000-0000-0000-00000000a012",
        status: "cancelled",
        total: 40,
        payment_status: "expirado",
      },
    ];
    await abrirFicha();

    expect(texto()).not.toMatch(/fora do fluxo — veja em Pedidos/i);
    expect(spans()).toContain("1 fora da conta");
  });

  it("ficha sem pago fora do fluxo não ganha a linha nova", async () => {
    estado.orders = [
      {
        id: "aeae0000-0000-0000-0000-00000000a010",
        status: "cancelled",
        total: 80,
        payment_status: "expirado",
      },
    ];
    await abrirFicha();

    expect(texto()).not.toMatch(/fora do fluxo — veja em Pedidos/i);
    expect(spans()).toContain("1 fora da conta");
  });
});
