// @vitest-environment jsdom
//
// Pedido com "Frete Grátis (Promoção)" (`free-shipping-promo`) para fora da
// região: `calculate-shipping` devolve só `free-shipping-promo` sem cotar
// transportadora, e a edge `melhor-envio-etiqueta` aceita `serviceId` escolhido
// pela lojista. Como a etiqueta é paga com o saldo da lojista no Melhor Envio,
// o card carrega os serviços da conta, consulta o preço real antes de debitar
// (`aceitoAte: 0` → 409 `preco_acima_do_frete`) e só compra depois que o valor
// aparece e ela confirma explicitamente.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORDER_A = "11111111-1111-1111-1111-111111111111";
const ORDER_B = "22222222-2222-2222-2222-222222222222";
const CPF_VALIDO = "52998224725";
const URL_ETIQUETA = "https://melhorenvio.com.br/imprimir/promo-1";

const { invokeMock, pedidoState, leituraDoPedidoMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  pedidoState: {
    data: null as Record<string, unknown> | null,
    error: null as { message: string } | null,
  },
  leituraDoPedidoMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "order_shipping_events") {
        return {
          select: () => ({
            eq: () => Promise.resolve({ data: [], error: null }),
          }),
        };
      }
      return {
        select: () => ({
          eq: (_coluna: string, valor: string) => ({
            maybeSingle: () => leituraDoPedidoMock(valor),
          }),
        }),
      };
    },
    functions: { invoke: invokeMock },
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pedidoPromo(over: Record<string, unknown> = {}) {
  return {
    id: ORDER_A,
    status: "processing",
    payment_status: "pago",
    shipping: 0,
    shipping_cost: 0,
    tracking_code: null,
    shipping_label_id: null,
    shipping_label_url: null,
    notes: "Frete Escolhido: Frete Grátis (Promoção) (Prazo: não calculado)",
    shipping_option_id: "free-shipping-promo",
    cpf: CPF_VALIDO,
    ...over,
  };
}

const RESPOSTA_CONFIG_COM_CHAVE = {
  data: {
    success: true,
    modo: "multi",
    ligados: ["melhor_envio"],
    provedores: {
      melhor_envio: {
        tem_chave: true,
        sandbox: false,
        servicos: ["1", "2"],
      },
    },
  },
  error: null,
};

const RESPOSTA_LISTA_SERVICOS = {
  data: {
    success: true,
    servicos: [
      { codigo: "1", transportadora: "Correios", servico: "PAC" },
      { codigo: "2", transportadora: "Correios", servico: "SEDEX" },
      { codigo: "3", transportadora: "Jadlog", servico: ".Package" },
      // Exige agência de coleta — deve ser filtrado fora do seletor.
      { codigo: "12", transportadora: "LATAM Cargo", servico: "éFácil" },
      { codigo: "15", transportadora: "Azul Cargo", servico: "Amanhã" },
      { codigo: "16", transportadora: "Azul Cargo", servico: "e-Commerce" },
      { codigo: "22", transportadora: "Buslog", servico: "Rodoviário" },
    ],
  },
  error: null,
};

function recusaPorPreco(precoEtiqueta: number, fretePago = 0) {
  return {
    data: null,
    error: {
      name: "FunctionsHttpError",
      context: new Response(
        JSON.stringify({
          error: "O preço da etiqueta precisa de confirmação antes da compra.",
          code: "preco_acima_do_frete",
          precoEtiqueta,
          fretePago,
        }),
        { status: 409 },
      ),
    },
  };
}

describe("EtiquetaDoPedidoCard — Frete Grátis (Promoção) com seletor e confirmação de valor", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    vi.clearAllMocks();
    pedidoState.data = pedidoPromo();
    pedidoState.error = null;
    leituraDoPedidoMock
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve({ data: pedidoState.data, error: pedidoState.error }),
      );
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    const { _resetTravasDeReentranciaParaTeste } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    _resetTravasDeReentranciaParaTeste();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function abrirCard(
    orderId = ORDER_A,
    props: Partial<{
      isOffline: boolean;
      onTrackingAtualizado: (id: string, codigo: string) => void;
    }> = {},
  ) {
    const { EtiquetaDoPedidoCard } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          orderId={orderId}
          isOffline={props.isOffline ?? false}
          onTrackingAtualizado={props.onTrackingAtualizado}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  const botao = (texto: string) =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;

  const seletor = () =>
    hospedeiro.querySelector<HTMLSelectElement>(
      '[data-testid="seletor-servico-etiqueta"] select',
    );

  async function escolherServico(codigo: string) {
    const select = seletor();
    expect(select).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value",
      )?.set;
      setter?.call(select, codigo);
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("carrega serviços (sem agência), mostra o valor real antes de comprar e só emite após confirmação explícita", async () => {
    const onTrackingAtualizado = vi.fn();
    invokeMock.mockImplementation((nome: string, opcoes: { body: any }) => {
      if (nome === "calculate-shipping") {
        if (opcoes.body.action === "ler_configuracao_frete") {
          return Promise.resolve(RESPOSTA_CONFIG_COM_CHAVE);
        }
        if (opcoes.body.action === "list_services") {
          return Promise.resolve(RESPOSTA_LISTA_SERVICOS);
        }
      }
      if (nome === "melhor-envio-etiqueta") {
        if (opcoes.body.aceitoAte === 0) {
          return Promise.resolve(recusaPorPreco(2350, 0));
        }
        if (opcoes.body.aceitoAte === 2350) {
          return Promise.resolve({
            data: {
              success: true,
              already: false,
              label_id: "lbl-promo-1",
              label_url: URL_ETIQUETA,
              tracking_code: "ME-PROMO-123",
            },
            error: null,
          });
        }
      }
      return Promise.reject(new Error(`Chamada inesperada: ${nome}`));
    });

    await abrirCard(ORDER_A, { onTrackingAtualizado });

    // Carregou a config e a lista de serviços — nunca chamou melhor-envio-etiqueta ao montar.
    expect(invokeMock).toHaveBeenCalledWith("calculate-shipping", {
      body: { action: "ler_configuracao_frete" },
    });
    expect(invokeMock).toHaveBeenCalledWith("calculate-shipping", {
      body: { action: "list_services", provider: "melhor_envio" },
    });
    expect(
      invokeMock.mock.calls.filter(([n]) => n === "melhor-envio-etiqueta"),
    ).toHaveLength(0);

    // Filtra fora os 4 serviços que exigem agência e agrupa serviços da loja primeiro.
    const opcoes = [...(seletor()?.querySelectorAll("option") ?? [])].map(
      (o) => ({ value: o.value, texto: o.textContent }),
    );
    expect(opcoes.map((o) => o.value)).toEqual(["", "1", "2", "3"]);
    const grupos = [...(seletor()?.querySelectorAll("optgroup") ?? [])].map(
      (g) => g.label,
    );
    expect(grupos).toEqual([
      "Serviços usados na loja",
      "Outros serviços do Melhor Envio",
    ]);

    // Começa sem serviço escolhido: botão desabilitado, sem diálogo de compra.
    expect(botao("Ver valor da etiqueta")?.disabled).toBe(true);
    expect(hospedeiro.querySelector('[role="alertdialog"]')).toBeNull();

    // Seleciona Correios — PAC e consulta o valor.
    await escolherServico("1");
    expect(botao("Ver valor da etiqueta")?.disabled).toBe(false);

    await act(async () => {
      botao("Ver valor da etiqueta")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    // 1ª chamada envia aceitoAte: 0 para consultar preço sem debitar saldo.
    expect(invokeMock).toHaveBeenLastCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "gerar_etiqueta",
        orderId: ORDER_A,
        serviceId: "1",
        aceitoAte: 0,
      },
    });

    // Mostra o valor, o serviço escolhido, avisa que sai do saldo e foca em Cancelar.
    const dialogo = hospedeiro.querySelector('[role="alertdialog"]');
    const textoDialogo = dialogo?.textContent?.replace(/\s+/g, " ") ?? "";
    expect(textoDialogo).toContain("A etiqueta custa R$ 23,50");
    expect(textoDialogo).toContain("saldo da SUA conta no Melhor Envio");
    expect(textoDialogo).toContain("frete grátis");
    expect(textoDialogo).toContain("Serviço: Correios — PAC");
    expect(document.activeElement).toBe(botao("Cancelar"));
    expect(botao("Comprar por R$\u00a023,50")).toBeTruthy();

    // Confirmação explícita: envia o serviceId e o aceitoAte confirmado.
    pedidoState.data = pedidoPromo({
      shipping_label_id: "lbl-promo-1",
      shipping_label_url: URL_ETIQUETA,
      tracking_code: "ME-PROMO-123",
    });
    await act(async () => {
      botao("Comprar por R$\u00a023,50")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(invokeMock).toHaveBeenLastCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "gerar_etiqueta",
        orderId: ORDER_A,
        serviceId: "1",
        aceitoAte: 2350,
      },
    });
    expect(hospedeiro.textContent).toContain(
      "Etiqueta gerada e vinculada ao pedido!",
    );
    expect(
      hospedeiro.querySelector(`a[href="${URL_ETIQUETA}"]`)?.textContent,
    ).toContain("Abrir etiqueta");
    expect(onTrackingAtualizado).toHaveBeenCalledWith(ORDER_A, "ME-PROMO-123");
  });

  it("trocar o serviço após ver o valor fecha a confirmação e nunca reaproveita o aceitoAte do serviço anterior", async () => {
    invokeMock.mockImplementation((nome: string, opcoes: { body: any }) => {
      if (nome === "calculate-shipping") {
        return Promise.resolve(
          opcoes.body.action === "ler_configuracao_frete"
            ? RESPOSTA_CONFIG_COM_CHAVE
            : RESPOSTA_LISTA_SERVICOS,
        );
      }
      if (opcoes.body.serviceId === "1") {
        return Promise.resolve(recusaPorPreco(2350, 0));
      }
      return Promise.resolve(recusaPorPreco(3890, 0));
    });

    await abrirCard();
    await escolherServico("1");
    await act(async () => {
      botao("Ver valor da etiqueta")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    expect(botao("Comprar por R$\u00a023,50")).toBeTruthy();

    // Troca para SEDEX ("2"): confirmação fecha e preço pendente zera.
    await escolherServico("2");
    expect(hospedeiro.querySelector('[role="alertdialog"]')).toBeNull();
    expect(botao("Ver valor da etiqueta")?.disabled).toBe(false);

    // Consulta de SEDEX envia aceitoAte: 0 (nunca 2350 de PAC!).
    await act(async () => {
      botao("Ver valor da etiqueta")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(invokeMock).toHaveBeenLastCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "gerar_etiqueta",
        orderId: ORDER_A,
        serviceId: "2",
        aceitoAte: 0,
      },
    });
    expect(botao("Comprar por R$\u00a038,90")).toBeTruthy();
    expect(
      hospedeiro.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Serviço: Correios — SEDEX");
  });

  it("cancelar a confirmação não compra e devolve o foco ao botão 'Ver valor da etiqueta'", async () => {
    invokeMock.mockImplementation((nome: string, opcoes: { body: any }) => {
      if (nome === "calculate-shipping") {
        return Promise.resolve(
          opcoes.body.action === "ler_configuracao_frete"
            ? RESPOSTA_CONFIG_COM_CHAVE
            : RESPOSTA_LISTA_SERVICOS,
        );
      }
      return Promise.resolve(recusaPorPreco(2350, 0));
    });

    await abrirCard();
    await escolherServico("1");
    await act(async () => {
      botao("Ver valor da etiqueta")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    const chamadasAntesDeCancelar = invokeMock.mock.calls.filter(
      ([n]) => n === "melhor-envio-etiqueta",
    ).length;
    expect(chamadasAntesDeCancelar).toBe(1);

    await act(async () => {
      botao("Cancelar")?.click();
    });

    expect(hospedeiro.querySelector('[role="alertdialog"]')).toBeNull();
    expect(
      invokeMock.mock.calls.filter(([n]) => n === "melhor-envio-etiqueta"),
    ).toHaveLength(1);
    expect(document.activeElement).toBe(botao("Ver valor da etiqueta"));
  });

  it("se o preço subir entre a consulta e a confirmação, pede nova confirmação sem comprar", async () => {
    invokeMock.mockImplementation((nome: string, opcoes: { body: any }) => {
      if (nome === "calculate-shipping") {
        return Promise.resolve(
          opcoes.body.action === "ler_configuracao_frete"
            ? RESPOSTA_CONFIG_COM_CHAVE
            : RESPOSTA_LISTA_SERVICOS,
        );
      }
      if (opcoes.body.aceitoAte === 0) {
        return Promise.resolve(recusaPorPreco(2350, 0));
      }
      return Promise.resolve(recusaPorPreco(2690, 0));
    });

    await abrirCard();
    await escolherServico("1");
    await act(async () => {
      botao("Ver valor da etiqueta")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    await act(async () => {
      botao("Comprar por R$\u00a023,50")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(botao("Comprar por R$\u00a026,90")).toBeTruthy();
    expect(document.activeElement).toBe(botao("Cancelar"));
    expect(hospedeiro.textContent).not.toContain("Etiqueta gerada");
  });

  it("erro de negócio ao consultar valor volta para o seletor sem abrir botão de compra", async () => {
    invokeMock.mockImplementation((nome: string, opcoes: { body: any }) => {
      if (nome === "calculate-shipping") {
        return Promise.resolve(
          opcoes.body.action === "ler_configuracao_frete"
            ? RESPOSTA_CONFIG_COM_CHAVE
            : RESPOSTA_LISTA_SERVICOS,
        );
      }
      return Promise.resolve({
        data: null,
        error: {
          name: "FunctionsHttpError",
          context: new Response(
            JSON.stringify({
              error: "Serviço não disponível para este CEP.",
            }),
            { status: 400 },
          ),
        },
      });
    });

    await abrirCard();
    await escolherServico("3");
    await act(async () => {
      botao("Ver valor da etiqueta")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]')?.textContent,
    ).toBe("Serviço não disponível para este CEP.");
    expect(toast.error).toHaveBeenCalledWith(
      "Serviço não disponível para este CEP.",
    );
    expect(hospedeiro.querySelector('[role="alertdialog"]')).toBeNull();
    expect(botao("Confirmar e gerar")).toBeUndefined();
    expect(botao("Ver valor da etiqueta")).toBeTruthy();
  });

  it("pedido free-shipping-promo sem CPF pede CPF antes; após salvar, carrega o seletor de serviço", async () => {
    pedidoState.data = pedidoPromo({ cpf: null });
    invokeMock.mockImplementation((nome: string, opcoes: { body: any }) => {
      if (nome === "melhor-envio-etiqueta") {
        pedidoState.data = pedidoPromo({ cpf: CPF_VALIDO });
        return Promise.resolve({
          data: { success: true, cpf_final: "25" },
          error: null,
        });
      }
      if (nome === "calculate-shipping") {
        return Promise.resolve(
          opcoes.body.action === "ler_configuracao_frete"
            ? RESPOSTA_CONFIG_COM_CHAVE
            : RESPOSTA_LISTA_SERVICOS,
        );
      }
      return Promise.reject(new Error(`Chamada inesperada: ${nome}`));
    });

    await abrirCard();

    // Enquanto falta CPF, não consulta serviços do Melhor Envio.
    expect(hospedeiro.querySelector("#cpf-destinatario")).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalled();

    const input =
      hospedeiro.querySelector<HTMLInputElement>("#cpf-destinatario")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, CPF_VALIDO);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      botao("Salvar CPF")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(seletor()).toBeTruthy();
    expect(botao("Ver valor da etiqueta")).toBeTruthy();
  });

  it("loja sem chave do Melhor Envio orienta a lojista sem chamar list_services", async () => {
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        modo: "multi",
        ligados: ["superfrete"],
        provedores: {
          melhor_envio: { tem_chave: false, sandbox: false, servicos: null },
        },
      },
      error: null,
    });

    await abrirCard();

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("calculate-shipping", {
      body: { action: "ler_configuracao_frete" },
    });
    expect(
      hospedeiro.querySelector('[data-testid="etiqueta-sem-chave-me"]')
        ?.textContent,
    ).toContain("Ajustes → Entrega e frete");
    expect(seletor()).toBeNull();
  });

  it("falha ao listar serviços mostra erro e 'Tentar de novo' recupera o seletor", async () => {
    let tentativasLista = 0;
    invokeMock.mockImplementation((_nome: string, opcoes: { body: any }) => {
      if (opcoes.body.action === "ler_configuracao_frete") {
        return Promise.resolve(RESPOSTA_CONFIG_COM_CHAVE);
      }
      tentativasLista += 1;
      if (tentativasLista === 1) {
        return Promise.resolve({
          data: {
            success: false,
            error: "Melhor Envio não respondeu direito agora.",
          },
          error: null,
        });
      }
      return Promise.resolve(RESPOSTA_LISTA_SERVICOS);
    });

    await abrirCard();

    expect(
      hospedeiro.querySelector('[data-testid="erro-servicos-etiqueta"]')
        ?.textContent,
    ).toContain("Melhor Envio não respondeu direito agora.");

    await act(async () => {
      botao("Tentar de novo")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(seletor()).toBeTruthy();
    expect(tentativasLista).toBe(2);
  });

  it("offline não consulta serviços e carrega automaticamente quando a conexão volta", async () => {
    invokeMock.mockImplementation((_nome: string, opcoes: { body: any }) =>
      Promise.resolve(
        opcoes.body.action === "ler_configuracao_frete"
          ? RESPOSTA_CONFIG_COM_CHAVE
          : RESPOSTA_LISTA_SERVICOS,
      ),
    );

    await abrirCard(ORDER_A, { isOffline: true });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(
      hospedeiro.querySelector('[data-testid="servicos-offline"]'),
    ).toBeTruthy();

    await abrirCard(ORDER_A, { isOffline: false });
    expect(seletor()).toBeTruthy();
  });

  it("trocar de pedido descarta resposta atrasada de serviços do pedido anterior", async () => {
    let resolverConfigA: (v: unknown) => void = () => {};
    invokeMock.mockImplementation((_nome: string, opcoes: { body: any }) => {
      if (opcoes.body.action === "ler_configuracao_frete") {
        return new Promise((resolve) => {
          resolverConfigA = resolve;
        });
      }
      return Promise.resolve(RESPOSTA_LISTA_SERVICOS);
    });

    await abrirCard(ORDER_A);
    expect(
      hospedeiro.querySelector('[data-testid="carregando-servicos-etiqueta"]'),
    ).toBeTruthy();

    // Troca para pedido B normal (melhor-envio-3) antes da resposta de A voltar.
    pedidoState.data = pedidoPromo({
      id: ORDER_B,
      shipping: 24.9,
      shipping_option_id: "melhor-envio-3",
      notes: "Frete Escolhido: Jadlog — .Package (Prazo: 4 dias)",
    });
    await abrirCard(ORDER_B);

    await act(async () => {
      resolverConfigA(RESPOSTA_CONFIG_COM_CHAVE);
      await esperarMicrotarefas();
    });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(seletor()).toBeNull();
    expect(botao("Gerar etiqueta")).toBeTruthy();
  });

  it("controle: pedido com melhor-envio-3 não chama calculate-shipping ao montar", async () => {
    pedidoState.data = pedidoPromo({
      shipping: 24.9,
      shipping_option_id: "melhor-envio-3",
      notes: "Frete Escolhido: Jadlog — .Package (Prazo: 4 dias)",
    });

    await abrirCard();

    expect(invokeMock).not.toHaveBeenCalled();
    expect(seletor()).toBeNull();
    expect(botao("Gerar etiqueta")).toBeTruthy();
  });
});
