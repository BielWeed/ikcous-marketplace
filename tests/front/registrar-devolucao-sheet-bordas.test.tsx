// @vitest-environment jsdom
//
// Bordas da folha "Registrar devolução" (loja registra a devolução de um pedido
// do balcão): sem peça marcada nada vai ao banco, peça com quantidade zero não
// viaja, resposta que o app não entende vira aviso e o valor mostrado depois de
// registrar é sempre o da devolução NOVA, nunca o de uma antiga da mesma lista.
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PORTA = "admin_devolucao_registrar_na_loja";

function pedido(parcial: Partial<Order> = {}): Order {
  return {
    id: "ped-1",
    customer: {
      name: "Venda no balcão",
      whatsapp: "",
      address: "",
      number: "",
      neighborhood: "",
      city: "",
      state: "",
    },
    items: [
      {
        id: "linha-1",
        productId: "p1",
        name: "Camiseta",
        price: 50,
        quantity: 2,
        image: "",
      },
      {
        id: "linha-2",
        productId: "p2",
        name: "Calça",
        price: 80,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 180,
    shipping: 0,
    discount: 0,
    total: 180,
    paymentMethod: "cash",
    status: "delivered",
    paymentStatus: "recebido_na_entrega",
    createdAt: "2026-10-07T14:00:00.000Z",
    updatedAt: "2026-10-07T14:00:00.000Z",
    cancelledAfterShipping: false,
    pagamentoRecebidoEm: "2026-10-07T14:00:00.000Z",
    canal: "presencial",
    ...parcial,
  };
}

function elegibilidade() {
  return {
    pode: true,
    motivo_bloqueio: null,
    entregue_em: "2026-10-07T14:00:00.000Z",
    dias_desde_entrega: 1,
    modalidade: "local",
    metodos: ["entrega_na_loja"],
    prazos: {
      arrependimento_ate: null,
      troca_ate: "2026-11-06",
      vicio_ate: "2027-01-05",
    },
    janelas: { arrependimento: false, troca: true, vicio: true },
    itens: [
      {
        order_item_id: "linha-1",
        product_id: "p1",
        product_name: "Camiseta",
        image_url: null,
        quantidade: 2,
        ja_devolvida: 0,
        disponivel: 2,
        valor_unitario: 50,
      },
      {
        order_item_id: "linha-2",
        product_id: "p2",
        product_name: "Calça",
        image_url: null,
        quantidade: 1,
        ja_devolvida: 0,
        disponivel: 1,
        valor_unitario: 80,
      },
    ],
    politica: {
      prazo_arrependimento_dias: 7,
      prazo_troca_dias: 30,
      prazo_vicio_dias: 90,
      aceita_troca: true,
      aceita_vale: true,
      categorias_sem_troca: [],
    },
  };
}

const NOVA = {
  id: "dev-nova",
  protocolo: "DV261215-NOVA1",
  tipo: "vicio",
  status: "recebida",
};

// Uma devolução ANTIGA, já concluída, de R$ 10,00: não impede registrar outra.
const ANTIGA = {
  id: "dev-antiga",
  protocolo: "DV261001-ANTIG",
  status: "concluida",
  tipo: "vicio",
  resolucao_desejada: "reembolso",
  metodo_retorno: "entrega_na_loja",
  valor_itens: 10,
  created_at: "2026-10-01T14:00:00.000Z",
};

// A devolução NOVA como a lista do pedido a traz depois de registrada: R$ 50,00
// (uma Camiseta), bem diferente dos R$ 10,00 da antiga.
const NOVA_NA_LISTA = {
  ...ANTIGA,
  id: NOVA.id,
  protocolo: NOVA.protocolo,
  status: "recebida",
  valor_itens: 50,
  created_at: "2026-12-15T14:00:00.000Z",
};

let registrarResposta: () => Promise<unknown>;
let listaDoPedido: unknown[];
// Enquanto preenchida, a releitura da lista (`devolucoes_do_pedido`) fica
// parada: dá para olhar a folha ANTES de a lista trazer a devolução nova.
let segurarLista: Promise<void> | null;

describe("registrar devolução na loja: bordas da folha", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    registrarResposta = () => Promise.resolve({ data: NOVA, error: null });
    listaDoPedido = [ANTIGA];
    segurarLista = null;
    rpcMock.mockReset();
    rpcMock.mockImplementation((nome: string) => {
      if (nome === "devolucao_elegibilidade") {
        return Promise.resolve({ data: elegibilidade(), error: null });
      }
      if (nome === PORTA) return registrarResposta();
      if (nome === "devolucoes_do_pedido") {
        return (segurarLista ?? Promise.resolve()).then(() => ({
          data: listaDoPedido,
          error: null,
        }));
      }
      return Promise.resolve({ data: null, error: null });
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  const folha = () =>
    document.querySelector<HTMLElement>("[data-folha-inferior]");
  const botao = (texto: string, dentro: ParentNode = document.body) =>
    [...dentro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
  const radio = (grupo: string, valor: string) =>
    folha()?.querySelector<HTMLInputElement>(
      `input[name="${grupo}"][value="${valor}"]`,
    ) ?? null;
  const confirmar = () =>
    folha()?.querySelector<HTMLButtonElement>(
      '[data-testid="confirmar-devolucao-na-loja"]',
    ) ?? null;
  const chamadasDaPorta = () =>
    rpcMock.mock.calls.filter(([nome]) => nome === PORTA);

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el).toBeTruthy();
    await act(async () => {
      el?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    await act(async () => {
      el?.click();
    });
  }

  async function abrir() {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(<OrderDetail order={pedido()} onStatusChange={vi.fn()} />);
    });
    await clicar(botao("Registrar devolução", hospedeiro));
  }

  const maisUma = (nome: string) =>
    folha()?.querySelector<HTMLButtonElement>(
      `button[aria-label="Devolver mais uma: ${nome}"]`,
    );

  async function motivoEResolucao() {
    await clicar(radio("motivo", "defeito"));
    await clicar(radio("resolucao", "reembolso"));
  }

  it("motivo e resolução escolhidos, mas NENHUMA peça: o botão fica desligado e nada vai ao banco", async () => {
    await abrir();
    await motivoEResolucao();
    expect(confirmar()?.disabled).toBe(true);
    await clicar(confirmar());
    expect(chamadasDaPorta()).toHaveLength(0);
  });

  it("com duas peças listadas e só uma marcada, só a marcada vai ao banco", async () => {
    await abrir();
    await clicar(maisUma("Camiseta"));
    await motivoEResolucao();
    await clicar(confirmar());
    expect(chamadasDaPorta()).toHaveLength(1);
    expect(chamadasDaPorta()[0][1]).toMatchObject({
      p_itens: [{ order_item_id: "linha-1", quantidade: 1 }],
    });
    // A peça que ficou em zero não viaja nem como item vazio.
    expect(chamadasDaPorta()[0][1].p_itens).toHaveLength(1);
  });

  it("resposta do banco que o app não entende: a lojista lê que não deu para confirmar, não fica sem aviso", async () => {
    registrarResposta = () =>
      Promise.resolve({ data: { ok: true }, error: null });
    await abrir();
    await clicar(maisUma("Camiseta"));
    await motivoEResolucao();
    await clicar(confirmar());
    const aviso = folha()?.querySelector('[role="alert"]');
    expect(aviso?.textContent ?? "").toContain(
      "Não consegui confirmar com o servidor",
    );
    expect(folha()?.textContent).not.toContain("registrada");
  });

  it("enquanto a lista não traz a devolução nova, não mostra o valor de uma ANTIGA como se fosse dela; quando traz, mostra o valor DELA", async () => {
    await abrir();
    await clicar(maisUma("Camiseta"));
    await motivoEResolucao();
    let liberarLista!: () => void;
    segurarLista = new Promise<void>((resolve) => {
      liberarLista = resolve;
    });
    await clicar(confirmar());
    const texto = folha()?.textContent ?? "";
    expect(texto).toContain("DV261215-NOVA1");
    expect(texto).not.toContain("Valor dos itens");
    expect(texto).not.toContain("10,00");

    // A releitura termina e a lista agora traz a devolução nova (e a antiga).
    listaDoPedido = [NOVA_NA_LISTA, ANTIGA];
    await act(async () => {
      liberarLista();
    });
    const situacao = folha()?.querySelector('[role="status"]');
    expect(situacao?.textContent).toContain("Valor dos itens");
    expect(situacao?.textContent).toMatch(/R\$\s*50,00/);
    expect(situacao?.textContent).not.toContain("10,00");
  });
});
