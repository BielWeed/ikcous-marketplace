// @vitest-environment jsdom
//
// LOTE-758 (29/11/2026) — tela do pedido do painel no desenho aprovado pelo
// dono (docs/mockups/pedido-hoje-x-novo.png, lado NOVO). Pedido dele: "o ícone
// do WhatsApp não é original; esse amarelo nas escritas". Só aparência: os
// cliques, os nomes acessíveis e as frases de sempre continuam (as suítes da
// ficha seguem valendo). Aqui se prova o que o desenho novo promete:
//   - WhatsApp com o glifo OFICIAL e o rótulo "WhatsApp" escrito;
//   - número do pedido neutro (sem dourado) e data "1 set 2026 · 11:32";
//   - espera virou pílula "Esperando há N dias": neutra de 3 a 6 dias, âmbar
//     de 7 em diante, com a frase inteira de antes para o leitor de tela;
//   - trilha sem dourado;
//   - no pagamento, o valor que falta receber em destaque próprio, sem
//     quebrar a frase "Falta receber na entrega · R$ 100,00".
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import type { Order, OrderStatus, PaymentMethod } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn((nome: string) =>
      nome === "devolucoes_do_pedido" ? { data: [], error: null } : undefined,
    ),
    from: () => {
      const consulta = {
        select: () => consulta,
        eq: () => consulta,
        in: () => consulta,
        abortSignal: () => consulta,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return consulta;
    },
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const DIA = 24 * 60 * 60 * 1000;

function pedidoFake(
  overrides: {
    status?: OrderStatus;
    paymentMethod?: PaymentMethod;
    paymentStatus?: Order["paymentStatus"];
    createdAt?: string;
  } = {},
): Order {
  return {
    id: "ped-lote758-7451e0",
    customer: {
      name: "Cliente Teste",
      whatsapp: "34999887766",
      address: "Rua das Flores",
      number: "120",
      neighborhood: "Centro",
      city: "Cidade Exemplo",
      state: "SP",
    },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: overrides.paymentMethod ?? "pix",
    status: overrides.status ?? "pending",
    paymentStatus: overrides.paymentStatus ?? null,
    createdAt: overrides.createdAt ?? "2026-09-01T14:32:00.000Z",
    updatedAt: "2026-09-01T14:32:00.000Z",
    cancelledAfterShipping: false,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
  };
}

describe("ficha do pedido no desenho do LOTE-758", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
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

  async function renderizar(order: Order) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={order}
          onStatusChange={vi.fn()}
          onRegistrarPagamento={vi.fn(async () => {})}
        />,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  const cabecalho = () => hospedeiro.querySelector("header");
  const dinheiro = () =>
    hospedeiro.querySelector<HTMLElement>('[data-testid="bloco-dinheiro"]');

  it("WhatsApp: glifo oficial (o mesmo de IconeWhatsapp) e o rótulo escrito, com o nome acessível de sempre", async () => {
    await renderizar(pedidoFake());

    const botao = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Conversar no WhatsApp"]',
    );
    expect(botao).not.toBeNull();
    expect(botao?.textContent).toBe("WhatsApp");
    const oficial = document.createElement("div");
    oficial.innerHTML = renderToStaticMarkup(<IconeWhatsapp />);
    const caminhoOficial = oficial.querySelector("path")?.getAttribute("d");
    expect(caminhoOficial).toBeTruthy();
    expect(botao?.querySelector("path")?.getAttribute("d")).toBe(
      caminhoOficial,
    );
    expect(botao?.querySelector(".lucide-message-circle")).toBeNull();
    // Pílula de 44 px com o verde oficial só no glifo e no contorno.
    expect(botao?.className).toContain("h-11");
    expect(botao?.className).toContain("rounded-full");
    // O reset de src/index.css (`button { border: none }`) apaga o contorno
    // de qualquer <button> sem `border-solid` (medido no navegador real).
    expect(botao?.className).toContain("border-solid");
  });

  it("título: número do pedido neutro, sem dourado; data curta '1 set 2026 · 11:32' (horário de Brasília)", async () => {
    await renderizar(pedidoFake({ status: "processing" }));

    const titulo = hospedeiro.querySelector("h1");
    expect(titulo?.textContent).toBe("Pedido #7451E0");
    expect(titulo?.outerHTML).not.toContain("admin-gold");
    expect(titulo?.className).toContain("text-2xl");
    expect(titulo?.className).toContain("font-semibold");
    expect(cabecalho()?.textContent).toContain("1 set 2026 · 11:32");
  });

  it("espera de 10 dias: pílula âmbar 'Esperando há 10 dias', com a frase inteira para o leitor de tela", async () => {
    await renderizar(
      pedidoFake({ createdAt: new Date(Date.now() - 10 * DIA).toISOString() }),
    );

    const pilula = hospedeiro.querySelector<HTMLElement>(
      '[data-testid="espera-do-pedido"]',
    );
    expect(pilula).not.toBeNull();
    expect(pilula?.querySelector('span[aria-hidden="true"]')?.textContent).toBe(
      "Esperando há 10 dias",
    );
    expect(pilula?.querySelector(".sr-only")?.textContent).toBe(
      "Este pedido espera você há 10 dias.",
    );
    expect(pilula?.className).toContain("text-amber-300");
    expect(pilula?.className).toContain("rounded-full");
  });

  it("espera de 4 dias: a mesma pílula, NEUTRA (sem âmbar)", async () => {
    await renderizar(
      pedidoFake({ createdAt: new Date(Date.now() - 4 * DIA).toISOString() }),
    );

    const pilula = hospedeiro.querySelector<HTMLElement>(
      '[data-testid="espera-do-pedido"]',
    );
    expect(pilula?.textContent).toContain("Esperando há 4 dias");
    expect(pilula?.className).toContain("text-zinc-300");
    expect(pilula?.className).not.toContain("amber");
  });

  it("espera de 2 dias: sem pílula (aparece a partir de 3, como antes)", async () => {
    await renderizar(
      pedidoFake({ createdAt: new Date(Date.now() - 2 * DIA).toISOString() }),
    );

    expect(
      hospedeiro.querySelector('[data-testid="espera-do-pedido"]'),
    ).toBeNull();
  });

  it("trilha: nenhuma etapa pinta de dourado", async () => {
    await renderizar(pedidoFake({ status: "processing" }));

    const trilha = hospedeiro.querySelector(
      'ol[aria-label="Etapas do pedido"]',
    );
    expect(trilha).not.toBeNull();
    expect(trilha?.outerHTML).not.toContain("admin-gold");
  });

  it("pagamento: forma em chip, e o valor que falta receber em destaque próprio sem quebrar a frase", async () => {
    await renderizar(pedidoFake());

    const bloco = dinheiro();
    const chip = bloco?.querySelector<HTMLElement>(
      '[data-testid="forma-de-pagamento"]',
    );
    expect(chip?.textContent).toBe("PIX");
    expect(chip?.className).toContain("rounded-full");
    const valor = bloco?.querySelector<HTMLElement>(
      '[data-testid="valor-da-situacao"]',
    );
    expect(valor?.textContent).toBe("R$ 100,00");
    expect(valor?.className).toContain("text-[17px]");
    // A frase continua inteira para quem lê (e para as suítes de sempre).
    expect(bloco?.textContent).toContain(
      "Falta receber na entrega · R$ 100,00",
    );
  });
});
