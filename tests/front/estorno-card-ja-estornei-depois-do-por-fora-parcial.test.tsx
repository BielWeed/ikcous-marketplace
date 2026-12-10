// @vitest-environment jsdom
//
// LOTE-782: o pedido devolvido em DUAS partes. A lojista usou a saída dos 7 dias para R$ 40 (devolvidos por
// fora; a saída é PARCIAL porque não cobre o saldo) e pagou os R$ 60 que faltavam por PIX, também por fora.
// Antes, a ficha só oferecia "Devolver R$ 60,00" PELO MERCADO PAGO (risco de pagar duas vezes) e a lista
// mandava abrir a ficha: o pedido ficava "para conferir" para sempre, sem nenhuma ação que o fechasse.
//
// Agora a ficha oferece "Já estornei os R$ 60,00 que faltam" SÓ quando a única dúvida do pedido é o por fora
// já registrado (o saldo da ficha é um número conhecido): a pergunta confirma o SALDO do servidor, nunca o
// total do pedido, e o "sim" abre a folha "Como você devolveu o dinheiro?" (FolhaDaOrigemDoReembolso) antes
// de gravar — o mesmo fluxo de AdminOrdersView — para registrar a origem certa no Financeiro.
// Linha que ainda pode ter saído (em dúvida), devolução em andamento ou pedido sem por fora: nada muda.
//
// Pedido já estornado: a conta fechou. O servidor recusa nova devolução de pedido estornado, então o cartão
// diz "Todo o valor pago já foi devolvido." em vez de um "Devolver" que só daria erro.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  desligarDialogoDeConfirmacao,
  ligarDialogoDeConfirmacao,
} from "./duble-dialogo-de-confirmacao";

import type { LinhaEstornoDoPedido } from "@/hooks/useEstornosDoPedido";
import type { Order } from "@/types";

const useEstornosDoPedidoMock = vi.fn();
vi.mock("@/hooks/useEstornosDoPedido", () => ({
  useEstornosDoPedido: (orderId: string) => useEstornosDoPedidoMock(orderId),
}));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const pedido: Order = {
  id: "pedido-duas-partes-1",
  customer: { name: "Maria Teste", whatsapp: "34999999999" },
  items: [
    {
      productId: "prod-1",
      name: "Blusa Teste",
      price: 100,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "online",
  status: "cancelled",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
  paymentStatus: "pago",
};

function linha(
  extra: Partial<LinhaEstornoDoPedido> = {},
): LinhaEstornoDoPedido {
  return {
    id: "refund-por-fora",
    amount: 40,
    status: "falhou",
    solicitado_por: "lojista",
    mp_status: null,
    mp_status_detail: null,
    tentativas: 1,
    ultimo_erro: null,
    motivo: null,
    created_at: "2026-11-01T10:00:00.000Z",
    concluido_em: null,
    pode_ter_saido: true,
    // A saída dos 7 dias JÁ foi usada nesta linha (por fora PARCIAL: sem a marca de substituída).
    por_fora_liberado_em: "2026-11-09T10:00:00.000Z",
    por_fora_apos_espera_liberado: false,
    substituida_por_manual: false,
    eh_pix: true,
    ...extra,
  };
}

const registrarEstornoManualMock = vi.fn();
const solicitarEstornoMock = vi.fn().mockResolvedValue(undefined);
const recarregarMock = vi.fn();

/** O pedido do defeito: R$ 100, R$ 40 por fora registrados, R$ 60 ainda na conta da ficha. */
function hookDuasPartes(extra: Record<string, unknown> = {}) {
  return {
    linhas: [linha()],
    pago: 100,
    devolvido: 0,
    manual: 40,
    emCurso: 0,
    emDuvida: 0,
    disponivel: 60,
    reservadoPorFora: 0,
    carregando: false,
    pedidoCarregado: true,
    erro: false,
    recarregar: recarregarMock,
    solicitarEstorno: solicitarEstornoMock,
    registrarPorForaAposEspera: vi.fn().mockResolvedValue(true),
    registrarEstornoManual: registrarEstornoManualMock,
    lerHistoricoDoCaixa: vi
      .fn()
      .mockResolvedValue({ data: [{ id: "sessao-1" }], error: null }),
    enviando: false,
    ...extra,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  registrarEstornoManualMock.mockReset();
  registrarEstornoManualMock.mockResolvedValue(undefined);
  solicitarEstornoMock.mockClear();
  recarregarMock.mockClear();
  for (const f of Object.values(toastMock)) f.mockClear();
  useEstornosDoPedidoMock.mockReset();
  ligarDialogoDeConfirmacao();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  desligarDialogoDeConfirmacao();
  act(() => {
    raiz.unmount();
  });
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

async function montar(order: Order = pedido) {
  const { EstornoCard } = await import("@/components/admin/orders/EstornoCard");
  await act(async () => {
    raiz.render(<EstornoCard order={order} />);
  });
}

const normalizar = (v: string | null) => (v ?? "").replace(/\s+/g, " ");
const texto = () => normalizar(hospedeiro.textContent);
const botao = (alvo: string) =>
  Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
    normalizar(b.textContent).includes(alvo),
  );

const folhaOrigem = () =>
  Array.from(document.querySelectorAll('[role="dialog"]')).find((el) =>
    normalizar(el.textContent).includes("Como você devolveu o dinheiro?"),
  );
const botaoDaFolha = (alvo: string) =>
  Array.from(folhaOrigem()?.querySelectorAll("button") ?? []).find((b) =>
    normalizar(b.textContent).includes(alvo),
  );

async function tocar(b: HTMLButtonElement | undefined) {
  await act(async () => {
    b?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("EstornoCard — o pedido devolvido em duas partes ganha o 'Já estornei' na ficha", () => {
  it("por fora parcial registrado e saldo de R$ 60: oferece 'Já estornei os R$ 60,00 que faltam' ao lado do Devolver", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    await montar();
    expect(botao("Já estornei os R$ 60,00 que faltam")).toBeDefined();
    expect(botao("Devolver R$ 60,00")).toBeDefined();
  });

  it("a pergunta confirma o SALDO da ficha (R$ 60,00), abre a folha da origem sem gravar antes e envia a origem escolhida", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    const confirmMock = vi.fn().mockReturnValue(true);
    vi.stubGlobal("confirm", confirmMock);
    await montar();
    await tocar(botao("Já estornei os R$ 60,00 que faltam"));

    expect(confirmMock).toHaveBeenCalledTimes(1);
    const pergunta = normalizar(confirmMock.mock.calls[0][0]);
    expect(pergunta).toContain("R$ 60,00");
    expect(pergunta).toContain("R$ 40,00");
    expect(pergunta).toContain("Maria Teste");
    expect(pergunta).not.toContain("R$ 100,00");

    // Antes de escolher de onde saiu o dinheiro, nada é gravado.
    expect(registrarEstornoManualMock).not.toHaveBeenCalled();
    expect(folhaOrigem()).toBeDefined();
    expect(normalizar(folhaOrigem()?.textContent ?? null)).toContain(
      "R$ 60,00 para Maria Teste",
    );

    await tocar(botaoDaFolha("PIX ou transferência da conta da loja"));
    expect(registrarEstornoManualMock).toHaveBeenCalledTimes(1);
    expect(registrarEstornoManualMock).toHaveBeenCalledWith("banco_pix");
    expect(solicitarEstornoMock).not.toHaveBeenCalled();
    expect(toastMock.success).toHaveBeenCalledTimes(1);
    expect(folhaOrigem()).toBeUndefined();
  });

  it.each([
    ["Dinheiro do caixa (gaveta)", "gaveta"],
    ["PIX ou transferência da conta da loja", "banco_pix"],
    ["Estorno na maquininha", "maquininha"],
    ["Pelo Mercado Pago (no site ou app dele)", "mp_painel"],
  ] as const)(
    "escolher '%s' na folha registra com origem '%s'",
    async (rotulo, origem) => {
      useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
      vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
      await montar();
      await tocar(botao("Já estornei os R$ 60,00 que faltam"));
      await tocar(botaoDaFolha(rotulo));

      expect(registrarEstornoManualMock).toHaveBeenCalledExactlyOnceWith(
        origem,
      );
    },
  );

  it("cancelar a folha da origem fecha sem gravar e solta o botão", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    await montar();
    await tocar(botao("Já estornei os R$ 60,00 que faltam"));
    expect(folhaOrigem()).toBeDefined();

    await tocar(botaoDaFolha("Cancelar"));
    expect(folhaOrigem()).toBeUndefined();
    expect(registrarEstornoManualMock).not.toHaveBeenCalled();
    expect(botao("Já estornei os R$ 60,00 que faltam")?.disabled).toBe(false);
  });

  it("o não da pergunta não abre a folha nem registra nada", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
    await montar();
    await tocar(botao("Já estornei os R$ 60,00 que faltam"));
    expect(folhaOrigem()).toBeUndefined();
    expect(registrarEstornoManualMock).not.toHaveBeenCalled();
  });

  it("recusa do servidor (22023) aparece com a frase dele e o cartão relê", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    registrarEstornoManualMock.mockRejectedValue({
      code: "22023",
      message:
        "Este pedido não tem mais nada a devolver: o valor já saiu por outro caminho (devolução ou estorno).",
    });
    await montar();
    await tocar(botao("Já estornei os R$ 60,00 que faltam"));
    await tocar(botaoDaFolha("Dinheiro do caixa (gaveta)"));
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(String(toastMock.error.mock.calls[0][0])).toContain(
      "não tem mais nada a devolver",
    );
    expect(recarregarMock).toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(folhaOrigem()).toBeUndefined();
  });

  it("sem resposta da rede: não diz que falhou nem que registrou; manda conferir e relê", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    const { erroDeConsultaSemResposta } = await import(
      "@/lib/prazo-da-requisicao"
    );
    registrarEstornoManualMock.mockRejectedValue(erroDeConsultaSemResposta());
    await montar();
    await tocar(botao("Já estornei os R$ 60,00 que faltam"));
    await tocar(botaoDaFolha("Estorno na maquininha"));
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    const aviso = String(toastMock.error.mock.calls[0][0]);
    expect(aviso).toContain("Não dá para saber");
    expect(recarregarMock).toHaveBeenCalled();
    expect(folhaOrigem()).toBeUndefined();
  });

  it.each([
    [
      "linha que ainda pode ter saído (em dúvida, não liberada)",
      { emDuvida: 40, linhas: [linha({ por_fora_liberado_em: null })] },
    ],
    [
      "dúvida a mais além do por fora",
      {
        emDuvida: 20,
        linhas: [
          linha(),
          linha({ id: "outra", amount: 20, por_fora_liberado_em: null }),
        ],
      },
    ],
    [
      "devolução em andamento pelo Mercado Pago",
      {
        emCurso: 60,
        disponivel: 0,
        linhas: [
          linha(),
          linha({
            id: "viva",
            amount: 60,
            status: "solicitado",
            por_fora_liberado_em: null,
          }),
        ],
      },
    ],
    [
      // Revisão Opus do #2322: a trava `emCurso === 0` precisa de um caso SÓ dela. Com saldo ainda > 0 (R$ 40)
      // e R$ 20 em curso no Mercado Pago, o "sim" viraria a linha em curso em "recusado" e fecharia o pedido
      // com a cliente R$ 20 sem receber.
      "parte em curso no Mercado Pago e saldo ainda aberto",
      {
        emCurso: 20,
        disponivel: 40,
        linhas: [
          linha(),
          linha({
            id: "em-curso",
            amount: 20,
            status: "solicitado",
            por_fora_liberado_em: null,
          }),
        ],
      },
    ],
    [
      "pedido sem nenhum por fora (o Já estornei de sempre mora na lista)",
      { manual: 0, disponivel: 100, linhas: [] },
    ],
    [
      "linha substituída por reembolso manual (não é por fora parcial)",
      { linhas: [linha({ substituida_por_manual: true })] },
    ],
  ])("não oferece o 'Já estornei' com %s", async (_rotulo, extra) => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes(extra));
    await montar();
    expect(botao("Já estornei")).toBeUndefined();
  });

  it("pedido entregue com por fora: não oferece (a saída é a da devolução do produto)", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    await montar({ ...pedido, status: "delivered" });
    expect(botao("Já estornei")).toBeUndefined();
  });

  it("pedido já estornado: a conta fechou — 'Todo o valor pago já foi devolvido.', sem Devolver nem Já estornei, mesmo com saldo na conta", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    await montar({ ...pedido, paymentStatus: "estornado" });
    expect(texto()).toContain("Todo o valor pago já foi devolvido.");
    expect(botao("Devolver")).toBeUndefined();
    expect(botao("Já estornei")).toBeUndefined();
  });

  it("enquanto registra, o botão fica desligado (o segundo toque não registra de novo)", async () => {
    useEstornosDoPedidoMock.mockReturnValue(hookDuasPartes());
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    let terminar: () => void = () => {};
    registrarEstornoManualMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          terminar = resolve;
        }),
    );
    await montar();
    await tocar(botao("Já estornei os R$ 60,00 que faltam"));
    await tocar(botaoDaFolha("PIX ou transferência da conta da loja"));
    const durante = botao("Registrando");
    expect(durante).toBeDefined();
    expect(durante?.disabled).toBe(true);
    await tocar(durante);
    expect(registrarEstornoManualMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      terminar();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(folhaOrigem()).toBeUndefined();
  });
});
