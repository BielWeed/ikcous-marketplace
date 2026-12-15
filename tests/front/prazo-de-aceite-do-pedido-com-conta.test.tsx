// @vitest-environment jsdom
//
// O pedido de CONTA na entrega/retirada que a loja não aceita é cancelado pelo
// banco em 7 dias (`expirar_pedidos_vencidos`, migration 20261703000000), e só
// o criado a partir do início da regra. O painel precisa dizer o MESMO prazo
// que já dizia para a visitante — no cartão do pedido e na pergunta de
// "Desfazer" o recebimento — sem ameaçar o que o banco nunca cancela.
import { readFileSync } from "node:fs";
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import { DesfazerRecebimento } from "@/components/admin/orders/DesfazerRecebimento";
import { AVISO_DE_ACEITE_DA_CONTA } from "@/lib/aviso-de-aceite-da-visitante";
import {
  DIAS_PARA_VENCER_PEDIDO_DE_CONTA,
  INICIO_DA_REGRA_DE_CONTA_ISO,
  contaPendentePassouDoPrazo,
  prazoParaAceitarConta,
} from "@/lib/vagas-de-visitante";
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const DIA_MS = 24 * 60 * 60 * 1000;
const INICIO_MS = Date.parse("2026-12-03T18:00:00.000Z");

// Terça, 15/12, às 10h de São Paulo: vence terça, 22/12, às 10h.
const pedido = (sobre: Partial<Order> = {}): Order => ({
  id: "pedido-ficticio-conta",
  userId: "conta-ficticia",
  customer: { name: "Cliente Fictícia", whatsapp: "" },
  items: [],
  subtotal: 10,
  total: 10,
  shipping: 0,
  discount: 0,
  status: "pending",
  paymentMethod: "cash",
  createdAt: "2026-12-15T13:00:00+00:00",
  updatedAt: "2026-12-15T13:00:00+00:00",
  cancelledAfterShipping: false,
  ...sobre,
});

const criadoEm = (ms: number) => new Date(ms).toISOString();

describe("o cálculo do prazo do pedido de conta", () => {
  it("usa os mesmos dias e o mesmo início que a função do banco", () => {
    const sql = readFileSync(
      "supabase/migrations/20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql",
      "utf8",
    );
    const inicio =
      /v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := '([^']+)'/.exec(
        sql,
      )![1];
    const dias =
      /v_dias_para_vencer_pedido_de_conta CONSTANT integer := (\d+)/.exec(
        sql,
      )![1];
    expect(Date.parse(INICIO_DA_REGRA_DE_CONTA_ISO)).toBe(
      Date.parse(inicio.replace(" ", "T").replace("+00", "+00:00")),
    );
    expect(Date.parse(INICIO_DA_REGRA_DE_CONTA_ISO)).toBe(INICIO_MS);
    expect(DIAS_PARA_VENCER_PEDIDO_DE_CONTA).toBe(Number(dias));
  });

  it("diz dia da semana, data e hora 7 dias depois (só o dia da semana leria como hoje)", () => {
    expect(prazoParaAceitarConta(pedido())).toBe("terça-feira, 22/12, 10h");
    expect(
      prazoParaAceitarConta(pedido({ createdAt: "2026-12-15T13:30:00+00:00" })),
    ).toBe("terça-feira, 22/12, 10h30");
  });

  it("o pedido criado antes do início da regra nunca vence", () => {
    expect(
      prazoParaAceitarConta(pedido({ createdAt: criadoEm(INICIO_MS - 1) })),
    ).toBeNull();
    expect(
      prazoParaAceitarConta(pedido({ createdAt: criadoEm(INICIO_MS) })),
    ).not.toBeNull();
    expect(
      contaPendentePassouDoPrazo(
        pedido({ createdAt: criadoEm(INICIO_MS - 1) }),
        INICIO_MS + 365 * DIA_MS,
      ),
    ).toBe(false);
  });

  it("fora do que o banco cancela: sem conta, pago pelo app, aceito, recebido ou data ilegível", () => {
    for (const sobre of [
      { userId: undefined },
      { paymentMethod: "online" as const },
      { status: "processing" as const },
      { status: "cancelled" as const },
      { paymentStatus: "recebido_na_entrega" as const },
      { gatewayPaymentId: "cobranca-ficticia" },
      { createdAt: "2026-12-15T13:00:00" },
      { createdAt: "invalida" },
    ]) {
      expect(prazoParaAceitarConta(pedido(sobre))).toBeNull();
    }
  });

  it("passou do prazo só a partir de 7 dias completos", () => {
    const criado = Date.parse("2026-12-15T13:00:00Z");
    expect(contaPendentePassouDoPrazo(pedido(), criado + 7 * DIA_MS - 1)).toBe(
      false,
    );
    expect(contaPendentePassouDoPrazo(pedido(), criado + 7 * DIA_MS)).toBe(
      true,
    );
    expect(contaPendentePassouDoPrazo(pedido(), Number.NaN)).toBe(false);
    expect(
      contaPendentePassouDoPrazo(
        pedido({ userId: undefined }),
        criado + 30 * DIA_MS,
      ),
    ).toBe(false);
  });

  it("a frase da confirmação diz o mesmo número de dias", () => {
    expect(AVISO_DE_ACEITE_DA_CONTA).toBe(
      `A loja tem até ${DIAS_PARA_VENCER_PEDIDO_DE_CONTA} dias para aceitar o pedido; sem aceite, ele é cancelado.`,
    );
  });
});

describe("o painel diz o prazo do pedido de conta", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  function montarCartao(order: Order) {
    act(() =>
      root.render(
        <AdminOrderCard
          order={order}
          viewMode="compact"
          onSelect={() => {}}
          onWhatsApp={() => {}}
          onRegistrarPagamento={() => {}}
          registrandoPagamento={false}
        />,
      ),
    );
  }

  it("cartão: conta sem aceite mostra até quando aceitar", () => {
    montarCartao(pedido());
    expect(host.textContent).toContain(
      "Aceite até terça-feira, 22/12, 10h, ou o pedido é cancelado e as peças voltam para a loja.",
    );
  });

  it("cartão: conta anterior à regra, ou já recebida, não promete cancelar", () => {
    montarCartao(pedido({ createdAt: "2026-11-27T12:00:00+00:00" }));
    expect(host.textContent).not.toContain("Aceite até");
    montarCartao(pedido({ paymentStatus: "recebido_na_entrega" }));
    expect(host.textContent).not.toContain("Aceite até");
  });

  const FRASE_DA_CONTA =
    "Como este pedido com conta ainda não foi aceito e já passou dos 7 dias, desfazer o recebimento faz o sistema cancelá-lo sozinho e devolver as peças ao estoque na próxima conferência. Se a compra ainda vale, aceite o pedido antes de desfazer.";

  async function abrirDesfazer(order: Order, agora: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(agora));
    act(() =>
      root.render(
        <DesfazerRecebimento
          order={order}
          leituraDeDevolucoes={{
            devolucoes: [],
            carregando: false,
            erro: false,
            conferindoReembolsoManual: false,
            recarregar: vi.fn(),
          }}
          aoDesfazer={vi.fn()}
          className="h-11"
        />,
      ),
    );
    await act(async () => {
      host.querySelector("button")!.click();
    });
    return document.querySelector('[role="alertdialog"]')!.textContent;
  }

  const recebido = {
    paymentStatus: "recebido_na_entrega" as const,
    pagamentoRecebidoEm: "2026-12-15T14:00:00+00:00",
  };

  it("desfazer: conta com mais de 7 dias avisa do cancelamento", async () => {
    const texto = await abrirDesfazer(pedido(recebido), "2026-12-22T14:00:00Z");
    expect(texto).toContain(FRASE_DA_CONTA);
    expect(texto).not.toContain("sem conta");
  });

  it("desfazer: conta dentro dos 7 dias não avisa", async () => {
    const texto = await abrirDesfazer(pedido(recebido), "2026-12-22T12:00:00Z");
    expect(texto).not.toContain("cancelá-lo");
  });

  it("desfazer: conta anterior à regra, por mais velha que seja, não avisa", async () => {
    const texto = await abrirDesfazer(
      pedido({ ...recebido, createdAt: "2026-11-10T12:00:00+00:00" }),
      "2026-12-22T14:00:00Z",
    );
    expect(texto).not.toContain("cancelá-lo");
  });
});
