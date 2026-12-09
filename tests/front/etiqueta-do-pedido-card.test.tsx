// @vitest-environment jsdom
//
// EtiquetaDoPedidoCard — a emissão de etiqueta migrou de Admin > Frete
// (busca global de pedido) para DENTRO da ficha do pedido: o card recebe o
// `orderId` já escolhido e busca SÓ esse pedido. Porta as garantias de
// DINHEIRO do card antigo (EtiquetasEnvioCard):
//
//   1. montar NUNCA invoca a edge — só lê o pedido;
//   2. consulta filtra pelo orderId da prop;
//   3. 1º clique abre confirmação SEM invocar;
//   4. confirmar invoca com body EXATO { action: "gerar_etiqueta", orderId };
//   5. dois cliques rápidos = UMA invocação;
//   6. sucesso mostra rastreio + link e chama onTrackingAtualizado;
//   7. `already` mostra "nada foi comprado de novo";
//   8. erro de negócio (formato REAL do supabase-js v2) mostra a mensagem do
//      corpo e persiste na tela;
//   9. `resgate` refaz a leitura (cai em emitida) e NUNCA reapresenta o
//      botão de compra;
//  10. indisponível (cada motivo) nunca mostra "Gerar etiqueta";
//  11. emitida mostra "Atualizar rastreio", que invoca consultar_rastreio;
//  12. offline desabilita os botões de ação;
//  13. troca de orderId descarta a resposta antiga em voo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const AVISO_ETIQUETA_PAGA =
  "Confira no Melhor Envio se ainda é possível cancelar a etiqueta e solicitar o reembolso.";

const {
  invokeMock,
  pedidoState,
  leituraDoPedidoMock,
  eventosState,
  tabelasLidas,
  eqChamadas,
  colunasPedidas,
} = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  leituraDoPedidoMock: vi.fn(),
  // O histórico de envio (`order_shipping_events`) é uma leitura À PARTE, só
  // quando o pedido já tem vínculo com etiqueta (lote 227).
  eventosState: {
    data: [] as any,
    error: null as { message: string } | null,
    lanca: false,
  },
  tabelasLidas: [] as string[],
  pedidoState: {
    data: null as any,
    error: null as { message: string } | null,
  },
  eqChamadas: [] as string[],
  // A STRING que `select(...)` recebeu — sem capturar isso o mock aceitaria
  // QUALQUER coluna (inclusive nenhuma) e a suíte ficaria verde mesmo se um
  // refator apagasse `shipping_label_id`/`payment_status`/o campo do
  // serviço do checkout da consulta real, quebrando a elegibilidade em
  // produção sem nenhum teste vermelho (mesmo achado do card antigo,
  // admin-etiquetas-lista-pagina-busca-e-marca-emitidas.test.tsx).
  colunasPedidas: [] as string[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      tabelasLidas.push(tabela);
      if (tabela === "order_shipping_events") {
        return {
          select: (_colunas: string) => ({
            eq: (_coluna: string, valor: string) => {
              eqChamadas.push(valor);
              if (eventosState.lanca) {
                return Promise.reject(new Error("rede caiu"));
              }
              return Promise.resolve({
                data: eventosState.data,
                error: eventosState.error,
              });
            },
          }),
        };
      }
      return {
        select: (colunas: string) => {
          colunasPedidas.push(colunas);
          return {
            eq: (_coluna: string, valor: string) => {
              eqChamadas.push(valor);
              return {
                maybeSingle: leituraDoPedidoMock,
              };
            },
          };
        },
      };
    },
    functions: { invoke: invokeMock },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Digita num `<input>` controlado pelo React: setar `.value` direto não
 * dispara o `onChange` porque o React intercepta o setter nativo para
 * detectar mudança real — passar pelo setter do PROTÓTIPO (truque padrão de
 * teste em jsdom) é o que faz o evento `input` disparar o handler de verdade.
 */
function digitarNoInput(el: HTMLInputElement, valor: string): void {
  // Pega o descritor do PRÓPRIO protótipo do elemento (não de `window.
  // HTMLInputElement`) — em ambiente de teste pode haver mais de um realm
  // jsdom, e o setter do realm errado lança "not a valid instance".
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(el),
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function pedido(over: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    status: "processing",
    payment_status: "pago",
    shipping: 24.9,
    shipping_cost: null,
    tracking_code: null,
    shipping_label_id: null,
    shipping_label_url: null,
    notes: null,
    shipping_option_id: "melhor-envio-3",
    // CPF válido de teste (exigido pelo Melhor Envio) — quem quer testar o
    // portão de CPF sobrescreve com `null`/inválido.
    cpf: "52998224725",
    ...over,
  };
}

describe("EtiquetaDoPedidoCard", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    vi.clearAllMocks();
    eqChamadas.length = 0;
    colunasPedidas.length = 0;
    pedidoState.data = pedido();
    pedidoState.error = null;
    leituraDoPedidoMock
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve({ data: pedidoState.data, error: pedidoState.error }),
      );
    eventosState.data = [];
    eventosState.error = null;
    eventosState.lanca = false;
    tabelasLidas.length = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    // As travas de reentrada (`geracaoDaEtiquetaEmVoo`/`cpfEmVoo`/
    // `rastreioEmVoo`) vivem em escopo de MÓDULO (2ª rodada da revisão Opus
    // sobre aadbf4c — precisam sobreviver ao desmonte/remonte do card via
    // `key`), e o módulo só é importado UMA vez por todo o arquivo de teste
    // (o `import()` dinâmico é cacheado): sem zerar aqui, um `orderId` que
    // ficou "em voo" e não passou pelo `finally` de um teste anterior (ex.:
    // suíte interrompida no meio) vazaria para o teste seguinte.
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
  });

  async function abrirCard(
    orderId = "11111111-1111-1111-1111-111111111111",
    props: Record<string, unknown> = {},
  ) {
    const { EtiquetaDoPedidoCard } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard orderId={orderId} isOffline={false} {...props} />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    return { EtiquetaDoPedidoCard };
  }

  const botao = (texto: string) =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;

  it("montar NÃO invoca a edge — só lê o pedido pelo orderId da prop", async () => {
    await abrirCard();
    expect(invokeMock).not.toHaveBeenCalled();
    expect(eqChamadas).toEqual(["11111111-1111-1111-1111-111111111111"]);
    // Guarda de verdade (herdada do card antigo, achado ANOTADO): sem checar
    // a STRING de `select()`, um refator que apagasse `shipping_label_id`,
    // `payment_status` ou o campo do serviço do checkout continuaria verde
    // aqui e quebraria a elegibilidade em produção sem teste vermelho.
    expect(colunasPedidas[0]).toMatch(/shipping_label_id/);
    expect(colunasPedidas[0]).toMatch(/payment_status/);
    expect(colunasPedidas[0]).toMatch(/status/);
    expect(colunasPedidas[0]).toMatch(/shipping_option_id/);
    // O CPF (exigido pelo Melhor Envio em `to.document`) entra pela mesma
    // costura JSON do serviço do checkout — sem checar, um refator que
    // apagasse `customer_data->>cpf` continuaria verde aqui e todo pedido
    // pareceria "precisa_cpf" para sempre em produção.
    expect(colunasPedidas[0]).toMatch(/customer_data->>cpf/);
  });

  it("1º clique em 'Gerar etiqueta' NÃO invoca — abre a confirmação", async () => {
    await abrirCard();
    expect(botao("Gerar etiqueta")).toBeTruthy();

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });

    expect(invokeMock).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toMatch(/saldo da SUA conta/i);
    expect(botao("Confirmar e gerar")).toBeTruthy();
    // Cobertura herdada do card antigo (EtiquetasEnvioCard): a confirmação
    // mostra o frete PAGO DESTE pedido (pedido() tem shipping: 24.9), não um
    // valor genérico — achado da revisão Opus sobre a migração (aadbf4c).
    expect(hospedeiro.textContent).toMatch(/R\$\s*24,90/);
  });

  it("Voltar fecha só a confirmação de gerar etiqueta e devolve o foco", async () => {
    const rotaDaFicha = "/admin-orders?id=11111111-1111-1111-1111-111111111111";
    globalThis.history.replaceState(
      { view: "admin-orders" },
      "",
      "/admin-orders",
    );
    globalThis.history.pushState(
      { view: "admin-orders", id: "11111111-1111-1111-1111-111111111111" },
      "",
      rotaDaFicha,
    );
    await abrirCard();
    const voltou = new Promise<void>((resolve) => {
      globalThis.addEventListener("popstate", () => resolve(), {
        once: true,
        capture: true,
      });
    });
    await act(async () => botao("Gerar etiqueta")?.click());
    expect(botao("Confirmar e gerar")).toBeTruthy();

    await act(async () => {
      globalThis.history.back();
      await voltou;
    });

    expect(globalThis.location.pathname + globalThis.location.search).toBe(
      rotaDaFicha,
    );
    expect(botao("Confirmar e gerar")).toBeUndefined();
    expect(document.activeElement).toBe(botao("Gerar etiqueta"));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("Voltar de Produtos não é consumido pela confirmação da ficha oculta", async () => {
    const { consumirVoltarDaFolhaAntesDaGuarda } = await import(
      "@/hooks/useVoltarFechaAFolha"
    );
    const orderId = "11111111-1111-1111-1111-111111111111";
    const rotaDaFicha = `/admin-orders?id=${orderId}`;
    globalThis.history.replaceState(
      { view: "admin-orders", id: orderId },
      "",
      rotaDaFicha,
    );
    await abrirCard(orderId, { active: true });
    await act(async () => botao("Gerar etiqueta")?.click());
    expect(botao("Confirmar e gerar")).toBeTruthy();

    globalThis.history.pushState(
      { view: "admin-products" },
      "",
      "/admin-products",
    );
    await abrirCard(orderId, { active: false });
    // Reproduz a entrada que o navegador já restaurou quando o App recebe popstate.
    globalThis.history.replaceState(
      { view: "admin-orders", id: orderId },
      "",
      rotaDaFicha,
    );
    let consumiu = false;
    await act(async () => {
      consumiu = consumirVoltarDaFolhaAntesDaGuarda(
        new PopStateEvent("popstate"),
      );
    });

    expect(consumiu).toBe(false);
    await abrirCard(orderId, { active: true });
    expect(botao("Confirmar e gerar")).toBeUndefined();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("confirmar invoca com body EXATO { action: 'gerar_etiqueta', orderId }", async () => {
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        already: false,
        tracking_code: "ME1",
        label_url: "https://melhorenvio.com.br/imprimir/x",
        label_id: "lbl-1",
      },
    });
    await abrirCard();
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });

    expect(invokeMock).toHaveBeenCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "gerar_etiqueta",
        orderId: "11111111-1111-1111-1111-111111111111",
      },
    });
  });

  it("dois cliques rápidos em 'Confirmar e gerar' disparam UMA única invocação", async () => {
    let resolver: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolver = resolve;
      }),
    );
    await abrirCard();
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });

    await act(async () => {
      const btn = botao("Confirmar e gerar")!;
      btn.click();
      btn.click();
    });

    expect(invokeMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver({
        data: {
          success: true,
          already: false,
          tracking_code: "ME1",
          label_url: null,
          label_id: "lbl-1",
        },
      });
      await esperarMicrotarefas();
    });
  });

  it("sucesso relê o pedido cancelado e mantém o rastreio sem oferecer postagem", async () => {
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        already: false,
        tracking_code: "ME23002OWZ7BR",
        label_url: "https://melhorenvio.com.br/imprimir/abc",
        label_id: "lbl-1",
      },
    });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(undefined, { onTrackingAtualizado });
    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-1",
      shipping_label_url: "https://melhorenvio.com.br/imprimir/abc",
      tracking_code: "ME23002OWZ7BR",
    });

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(
      hospedeiro.querySelector('[data-testid="codigo-rastreio"]')?.textContent,
    ).toBe("ME23002OWZ7BR");
    const linkEtiqueta = hospedeiro.querySelector<HTMLAnchorElement>(
      'a[href="https://melhorenvio.com.br/imprimir/abc"]',
    );
    expect(linkEtiqueta).toBeNull();
    expect(hospedeiro.textContent).not.toContain("Abrir etiqueta");
    expect(hospedeiro.textContent).toContain("Pedido cancelado — não postar");
    expect(onTrackingAtualizado).toHaveBeenCalledWith(
      "11111111-1111-1111-1111-111111111111",
      "ME23002OWZ7BR",
    );
    expect(hospedeiro.textContent).toContain(
      "Etiqueta gerada e vinculada ao pedido!",
    );
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toBe(
      AVISO_ETIQUETA_PAGA,
    );
  });

  it("cancelado com etiqueta paga mesmo após falha de geração avisa ao reler e ao reabrir", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await abrirCard();
    invokeMock.mockResolvedValue({
      data: null,
      error: {
        context: new Response(
          JSON.stringify({ error: "Falhou o arquivo", resgate: true }),
          { status: 502 },
        ),
      },
    });
    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-paga",
    });
    eventosState.data = [
      {
        event_type: "erro",
        payload: { etapa: "generate", label_id: "lbl-paga" },
      },
    ];
    await act(async () => botao("Gerar etiqueta")?.click());
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });

    const aviso = () => hospedeiro.querySelector('[role="alert"]')?.textContent;
    expect(aviso()).toBe(AVISO_ETIQUETA_PAGA);
    expect(toast.success).not.toHaveBeenCalled();

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    await abrirCard();
    expect(aviso()).toBe(AVISO_ETIQUETA_PAGA);
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("cancelar a etiqueta no provedor limpa o aviso ao consultar e ao reabrir, apesar da URL antiga", async () => {
    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-paga",
      shipping_label_url: "https://imprimir.teste/etiqueta",
    });
    const aviso = () => hospedeiro.querySelector('[role="alert"]');
    await abrirCard();
    expect(aviso()).not.toBeNull();

    invokeMock.mockResolvedValue({
      data: {
        success: true,
        label_id: "lbl-paga",
        status_etiqueta: "cancelled",
      },
    });
    eventosState.data = [
      {
        event_type: "rastreio_consultado",
        payload: { status_etiqueta: "cancelled", label_id: "lbl-paga" },
      },
    ];
    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });
    expect(aviso()).toBeNull();

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    await abrirCard();
    expect(aviso()).toBeNull();
  });

  it("avisa que a etiqueta está cancelada ao consultar o rastreio e ao reabrir o card", async () => {
    const urlAntiga = "https://imprimir.teste/etiqueta";
    const linkDaEtiqueta = () =>
      hospedeiro.querySelector(`a[href="${urlAntiga}"]`);
    pedidoState.data = pedido({
      shipping_label_id: "lbl-cancelada",
      shipping_label_url: urlAntiga,
    });
    await abrirCard();
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(linkDaEtiqueta()?.textContent).toBe("Abrir etiqueta");
    expect(linkDaEtiqueta()?.getAttribute("rel")).toMatch(/noopener/);
    expect(hospedeiro.textContent).not.toContain(
      "Pedido cancelado — não postar",
    );
    expect(botao("Atualizar rastreio")).toBeTruthy();

    const resultado = {
      label_id: "lbl-cancelada",
      status_etiqueta: "canceled",
    };
    invokeMock.mockResolvedValue({ data: { success: true, ...resultado } });
    eventosState.data = [
      { event_type: "rastreio_consultado", payload: resultado },
    ];
    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });

    const conferirCancelamento = () => {
      expect(linkDaEtiqueta()).toBeNull();
      expect(botao("Atualizar rastreio")).toBeUndefined();
      expect(hospedeiro.textContent).not.toContain("Etiqueta emitida");
      expect(hospedeiro.textContent).toContain(
        "Etiqueta cancelada no Melhor Envio",
      );
      expect(botao("Gerar etiqueta")).toBeUndefined();
    };
    conferirCancelamento();

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    await abrirCard();
    conferirCancelamento();
  });

  it("already: true — mostra que nada foi comprado de novo", async () => {
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        already: true,
        tracking_code: null,
        label_url: "https://melhorenvio.com.br/imprimir/existia",
        label_id: "lbl-existia",
      },
    });
    await abrirCard();
    // O banco já tem a etiqueta que a edge diz existir; a tela a relê depois.
    pedidoState.data = pedido({
      shipping_label_id: "lbl-existia",
      shipping_label_url: "https://melhorenvio.com.br/imprimir/existia",
    });

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain(
      "Este pedido já tinha etiqueta — nada foi comprado de novo.",
    );
    // Cobertura herdada do card antigo: `already` mostra o link da etiqueta
    // EXISTENTE (achado da revisão Opus sobre a migração, aadbf4c) — sem
    // isso a lojista não tem como abrir/reimprimir a etiqueta já paga.
    const linkEtiquetaExistente = hospedeiro.querySelector<HTMLAnchorElement>(
      'a[href="https://melhorenvio.com.br/imprimir/existia"]',
    );
    expect(linkEtiquetaExistente).toBeTruthy();
    expect(linkEtiquetaExistente?.getAttribute("rel")).toMatch(/noopener/);
  });

  function recusaPorPreco(precoEtiqueta: number) {
    return {
      data: null,
      error: {
        name: "FunctionsHttpError",
        context: new Response(
          JSON.stringify({
            error: "O preço da etiqueta passou do frete pago.",
            code: "preco_acima_do_frete",
            precoEtiqueta,
            fretePago: 2490,
          }),
          { status: 409 },
        ),
      },
    };
  }

  async function pedirPrecoDaEtiqueta() {
    await abrirCard();
    await act(async () => botao("Gerar etiqueta")?.click());
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
  }

  it("mostra os dois preços e só envia o novo teto quando a lojista confirma", async () => {
    invokeMock
      .mockResolvedValueOnce(recusaPorPreco(2491))
      .mockResolvedValueOnce(recusaPorPreco(2600));
    await pedirPrecoDaEtiqueta();

    const pergunta = () =>
      hospedeiro
        .querySelector('[role="alertdialog"]')
        ?.textContent?.replace(/\s+/g, " ");
    expect(pergunta()).toContain(
      "A etiqueta custa R$ 24,91, e a cliente pagou R$ 24,90 de frete. Comprar mesmo assim?",
    );
    expect(botao("Confirmar e gerar")).toBeUndefined();
    expect(document.activeElement).toBe(botao("Cancelar"));
    expect(invokeMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      botao("Comprar por R$ 24,91")?.click();
      await esperarMicrotarefas();
    });
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenLastCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "gerar_etiqueta",
        orderId: "11111111-1111-1111-1111-111111111111",
        aceitoAte: 2491,
      },
    });
    expect(pergunta()).toContain("A etiqueta custa R$ 26,00");
    expect(botao("Comprar por R$ 26,00")).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  it("cancelar o preço maior não compra e não carrega o preço para a próxima tentativa", async () => {
    invokeMock.mockResolvedValueOnce(recusaPorPreco(2491));
    await pedirPrecoDaEtiqueta();
    expect(botao("Comprar por R$ 24,91")).toBeTruthy();

    await act(async () => botao("Cancelar")?.click());
    expect(hospedeiro.querySelector('[role="alertdialog"]')).toBeNull();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    await act(async () => botao("Gerar etiqueta")?.click());
    expect(botao("Comprar por")).toBeUndefined();
    expect(botao("Confirmar e gerar")).toBeTruthy();
  });

  it("erro de negócio no formato REAL do SDK (FunctionsHttpError + context): mensagem persiste na tela", async () => {
    invokeMock.mockResolvedValue({
      data: null,
      error: {
        name: "FunctionsHttpError",
        context: new Response(
          JSON.stringify({
            error: "Token do Melhor Envio não configurado.",
          }),
          { status: 400 },
        ),
      },
    });
    await abrirCard();

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]')?.textContent,
    ).toBe("Token do Melhor Envio não configurado.");
    // Continua na confirmação para tentar de novo — erro comum não é resgate.
    expect(botao("Confirmar e gerar")).toBeTruthy();
    // Sem código de rastreio inventado: o erro não pode fazer a tela
    // fingir que a etiqueta foi emitida.
    expect(
      hospedeiro.querySelector('[data-testid="codigo-rastreio"]'),
    ).toBeNull();
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      "Token do Melhor Envio não configurado.",
    );
  });

  // Caça 9 (polimento): a frase de reserva quando o servidor nem responde
  // falava em "Edge Function" — jargão que a lojista não entende.
  it("falha do servidor sem corpo de resposta: a frase é em português simples, sem 'Edge Function'", async () => {
    invokeMock.mockResolvedValue({
      data: null,
      error: { name: "FunctionsRelayError", message: "relay" },
    });
    await abrirCard();

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    const mostrado =
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]')?.textContent ??
      "";
    expect(mostrado).toBe(
      "Não foi possível falar com o servidor de etiquetas. Tente de novo.",
    );
    expect(mostrado).not.toContain("Edge Function");
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(mostrado);
  });

  it("409 desconhecido (endereço da conta mudou de CEP — endereco_mudou: true, SEM resgate nem precisa_cpf): mensagem aparece e a tela continua na confirmação, não trata como resgate", async () => {
    // 2ª rodada da revisão de risco (item A): a edge devolve um 409 NOVO
    // (endereço da conta mudou depois da compra) que não é `resgate` nem
    // `precisa_cpf`. `mensagemDeErroInvocacao` já é agnóstica ao STATUS —
    // só olha o corpo (`error`/`resgate`/`precisa_cpf`) — então este card
    // não precisou de nenhuma mudança de código: este teste prova que o
    // 409 desconhecido cai no MESMO ramo do 400 comum (mensagem persiste,
    // continua em "Confirmar e gerar", nunca vira "emitida").
    const mensagemEnderecoMudou =
      "O endereço da conta da cliente mudou de CEP depois da compra (era 01310-100, agora 69005-070). Confirme com a cliente antes de gerar a etiqueta.";
    invokeMock.mockResolvedValue({
      data: null,
      error: {
        name: "FunctionsHttpError",
        context: new Response(
          JSON.stringify({
            error: mensagemEnderecoMudou,
            endereco_mudou: true,
          }),
          { status: 409 },
        ),
      },
    });
    await abrirCard();

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]')?.textContent,
    ).toBe(mensagemEnderecoMudou);
    // Continua na confirmação — NÃO é resgate (não tem `shipping_label_id`
    // pra cair sozinho em "emitida") e não é o portão de CPF.
    expect(botao("Confirmar e gerar")).toBeTruthy();
    expect(
      hospedeiro.querySelector('[data-testid="codigo-rastreio"]'),
    ).toBeNull();
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(mensagemEnderecoMudou);
  });

  it("resgate: refaz a leitura do pedido (mantém o vínculo) e NUNCA reapresenta 'Confirmar e gerar'", async () => {
    const mensagemResgate =
      "Já existe uma geração de etiqueta em andamento para este pedido.";
    invokeMock.mockResolvedValueOnce({
      data: null,
      error: {
        name: "FunctionsHttpError",
        context: new Response(
          JSON.stringify({
            error: mensagemResgate,
            label_id: "lbl-corrida",
            resgate: true,
          }),
          { status: 409 },
        ),
      },
    });
    await abrirCard();

    // Depois da resposta de resgate, a releitura do pedido devolve a
    // etiqueta só reservada por OUTRA geração — ainda não é compra paga.
    pedidoState.data = pedido({
      shipping_label_id: "lbl-corrida",
      shipping_label_url: null,
      tracking_code: null,
    });

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(botao("Confirmar e gerar")).toBeUndefined();
    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]')?.textContent,
    ).toBe(mensagemResgate);
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(mensagemResgate);
  });

  it.each([
    ["cancelled", "cancelado"],
    ["delivered", "entregue"],
  ])(
    "indisponível (status %s): mostra o motivo e não oferece 'Gerar etiqueta'",
    async (status, trechoEsperado) => {
      pedidoState.data = pedido({ status });
      await abrirCard();
      // `RegExp` não-literal com termo de `it.each` dispara
      // security/detect-non-literal-regexp (ReDoS) — sem risco real aqui
      // (lista fechada de 2 strings), mas o `.includes` evita o aviso.
      expect(hospedeiro.textContent?.toLowerCase()).toContain(
        trechoEsperado.toLowerCase(),
      );
      expect(botao("Gerar etiqueta")).toBeUndefined();
    },
  );

  it("indisponível (não pago): mostra o motivo do pagamento, sem botão de compra", async () => {
    pedidoState.data = pedido({ payment_status: "aguardando" });
    await abrirCard();
    expect(hospedeiro.textContent).toMatch(/pagamento confirmado/i);
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("indisponível (SuperFrete): mostra o nome do serviço, sem botão de compra", async () => {
    pedidoState.data = pedido({ shipping_option_id: "superfrete-1" });
    await abrirCard();
    expect(hospedeiro.textContent).toMatch(/SuperFrete \(PAC\)/);
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("indisponível (Frenet sem nota): orienta sem código interno nem botão de compra", async () => {
    pedidoState.data = pedido({ shipping_option_id: "frenet-JTE_INT" });
    await abrirCard();
    const aviso = hospedeiro.querySelector(
      '[data-testid="etiqueta-indisponivel"] p',
    );
    expect(aviso?.textContent).toBe(
      "Frete cotado e cobrado pela Frenet — gere a etiqueta no site da Frenet.",
    );
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("indisponível (retirada na loja): sem botão de compra", async () => {
    pedidoState.data = pedido({ shipping_option_id: "store-pickup" });
    await abrirCard();
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("indisponível (exige agência): sem botão de compra", async () => {
    pedidoState.data = pedido({ shipping_option_id: "melhor-envio-12" });
    await abrirCard();
    expect(hospedeiro.textContent).toMatch(/agência de coleta/i);
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("indisponível (sem serviço do ME): sem botão de compra", async () => {
    pedidoState.data = pedido({ shipping_option_id: null });
    await abrirCard();
    expect(hospedeiro.textContent).toMatch(/Melhor Envio/i);
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("emitida: mostra 'Atualizar rastreio', que invoca consultar_rastreio com o orderId", async () => {
    pedidoState.data = pedido({
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://melhorenvio.com.br/imprimir/ja",
      tracking_code: "ME999",
    });
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        tracking_code: "ME999NOVO",
        status_etiqueta: "posted",
      },
    });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(undefined, { onTrackingAtualizado });

    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(botao("Atualizar rastreio")).toBeTruthy();

    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });

    expect(invokeMock).toHaveBeenCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "consultar_rastreio",
        orderId: "11111111-1111-1111-1111-111111111111",
      },
    });
    expect(onTrackingAtualizado).toHaveBeenCalledWith(
      "11111111-1111-1111-1111-111111111111",
      "ME999NOVO",
    );
  });

  it("mostra e repassa o código já salvo em outro aparelho sem anunciar nova gravação", async () => {
    pedidoState.data = pedido({
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
      tracking_code: "MANUAL-ANTIGO",
    });
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        label_id: "lbl-ja-existe",
        tracking_code: "ME23002OWZ7BR",
        rastreio_atualizado: false,
      },
    });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(undefined, { onTrackingAtualizado });
    expect(hospedeiro.textContent).toContain("MANUAL-ANTIGO");

    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain("ME23002OWZ7BR");
    expect(hospedeiro.textContent).not.toContain("MANUAL-ANTIGO");
    expect(onTrackingAtualizado).toHaveBeenCalledExactlyOnceWith(
      "11111111-1111-1111-1111-111111111111",
      "ME23002OWZ7BR",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(
      "O código de rastreio já está atualizado.",
    );
  });

  it("relê o rastreio apagado em outro aparelho quando a consulta preserva a edição", async () => {
    const etiqueta = {
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
    };
    pedidoState.data = pedido({ ...etiqueta, tracking_code: "MANUAL-ANTIGO" });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(undefined, { onTrackingAtualizado });
    expect(hospedeiro.textContent).toContain("MANUAL-ANTIGO");

    pedidoState.data = pedido(etiqueta);
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        label_id: "lbl-ja-existe",
        tracking_code: null,
        rastreio_atualizado: false,
        rastreio_preservado: true,
      },
    });

    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).not.toContain("MANUAL-ANTIGO");
    expect(hospedeiro.textContent).toContain("Ainda sem código");
    expect(onTrackingAtualizado).toHaveBeenCalledExactlyOnceWith(
      "11111111-1111-1111-1111-111111111111",
      "",
    );
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("O rastreio foi alterado em outro aparelho."),
    );
    expect(toast.info).not.toHaveBeenCalledWith(
      expect.stringContaining("A transportadora ainda não publicou o código"),
    );
  });

  it("relê a etiqueta trocada sem avisar que o código de rastreio mudou", async () => {
    const tracking_code = "ME23002OWZ7BR";
    const linkDaEtiqueta = () =>
      hospedeiro.querySelector("a")?.getAttribute("href");
    pedidoState.data = pedido({
      shipping_label_id: "lbl-antiga",
      shipping_label_url: "https://imprimir.teste/antiga",
      tracking_code,
    });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(undefined, { onTrackingAtualizado });
    expect(linkDaEtiqueta()).toBe("https://imprimir.teste/antiga");

    pedidoState.data = pedido({
      shipping_label_id: "lbl-nova",
      shipping_label_url: "https://imprimir.teste/nova",
      tracking_code,
    });
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        label_id: "lbl-antiga",
        tracking_code,
        rastreio_atualizado: false,
        rastreio_preservado: true,
      },
    });

    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });

    expect(linkDaEtiqueta()).toBe("https://imprimir.teste/nova");
    expect(hospedeiro.textContent).toContain(tracking_code);
    // A ficha pode estar com um código mais velho: recebe o salvo mesmo sem aviso.
    expect(onTrackingAtualizado).toHaveBeenCalledExactlyOnceWith(
      "11111111-1111-1111-1111-111111111111",
      tracking_code,
    );
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("não avisa nem repassa o rastreio do pedido anterior ao trocar de ficha durante a releitura", async () => {
    const etiqueta = {
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
    };
    pedidoState.data = pedido({ ...etiqueta, tracking_code: "ME-ANTIGO" });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(ORDER_A, { onTrackingAtualizado });

    const pedidoRelido = pedido({ ...etiqueta, tracking_code: "ME-NOVO" });
    let concluirReleitura: () => void = () => {};
    const releitura = new Promise((resolve) => {
      concluirReleitura = () => resolve({ data: pedidoRelido, error: null });
    });
    leituraDoPedidoMock.mockClear().mockReturnValueOnce(releitura);
    invokeMock.mockResolvedValue({ data: { rastreio_preservado: true } });

    await act(async () => {
      botao("Atualizar rastreio")?.click();
    });
    expect(leituraDoPedidoMock).toHaveBeenCalledTimes(1);

    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await abrirCard(ORDER_B, { onTrackingAtualizado });
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    await act(async () => {
      concluirReleitura();
    });

    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(onTrackingAtualizado).not.toHaveBeenCalled();
  });

  it("avisa quando não consegue recarregar o pedido em vez de dizer que o código está atualizado", async () => {
    pedidoState.data = pedido({
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
      tracking_code: "ME-ANTIGO",
    });
    await abrirCard();

    pedidoState.data = null;
    invokeMock.mockResolvedValue({ data: { rastreio_preservado: true } });
    await act(async () => {
      botao("Atualizar rastreio")?.click();
    });

    expect(toast.info).toHaveBeenCalledWith(
      "Não foi possível recarregar o pedido agora. Tente novamente.",
    );
    expect(toast.info).not.toHaveBeenCalledWith(
      "O código de rastreio já está atualizado.",
    );
  });

  it("não repete o aviso de edição em outro aparelho quando o cartão já mostra o código salvo", async () => {
    const etiqueta = {
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
    };
    pedidoState.data = pedido({ ...etiqueta, tracking_code: "ME-ANTIGO" });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(ORDER_A, { onTrackingAtualizado });
    expect(hospedeiro.textContent).toContain("ME-ANTIGO");

    pedidoState.data = pedido({ ...etiqueta, tracking_code: "ME-NOVO" });
    invokeMock.mockResolvedValue({ data: { rastreio_preservado: true } });

    await act(async () => {
      botao("Atualizar rastreio")?.click();
    });
    expect(hospedeiro.textContent).toContain("ME-NOVO");
    const avisoDeEdicao = expect.stringContaining(
      "O rastreio foi alterado em outro aparelho.",
    );
    expect(toast.info).toHaveBeenCalledWith(avisoDeEdicao);
    vi.mocked(toast.info).mockClear();
    onTrackingAtualizado.mockClear();

    await act(async () => {
      botao("Atualizar rastreio")?.click();
    });
    expect(onTrackingAtualizado).toHaveBeenCalledExactlyOnceWith(
      ORDER_A,
      "ME-NOVO",
    );
    expect(toast.info).not.toHaveBeenCalledWith(avisoDeEdicao);
  });

  it("só o id reservado mantém o rótulo anterior sem nova compra nem aviso de etiqueta paga", async () => {
    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-reservada",
      tracking_code: "CODIGO-MANUAL",
    });
    await abrirCard();

    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(botao("Confirmar e gerar")).toBeUndefined();
  });

  it("emitida: 'Atualizar rastreio' com erro de negócio mostra a mensagem do corpo no toast (herdado de admin-shipping-etiqueta-melhor-envio.test.tsx)", async () => {
    pedidoState.data = pedido({
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
      tracking_code: null,
    });
    invokeMock.mockResolvedValue({
      data: null,
      error: {
        name: "FunctionsHttpError",
        context: new Response(
          JSON.stringify({
            error: "O Melhor Envio recusou o token (não autenticado).",
          }),
          { status: 502 },
        ),
      },
    });
    await abrirCard();

    await act(async () => {
      botao("Atualizar rastreio")?.click();
      await esperarMicrotarefas();
    });

    expect(vi.mocked(toast.error)).toHaveBeenCalledWith(
      "O Melhor Envio recusou o token (não autenticado).",
    );
    // O erro de CONSULTA não pode derrubar o card para "confirmar"/apagar a
    // etiqueta já emitida — continua mostrando "Atualizar rastreio".
    expect(botao("Atualizar rastreio")).toBeTruthy();
  });

  // ── Lote 227: compra de etiqueta INDETERMINADA ────────────────────────────
  // O pagamento deu tempo esgotado ou erro do Melhor Envio: o vínculo fica
  // (impede a compra dupla), mas a tela não pode dizer "Etiqueta emitida" em
  // verde sem confirmação.
  const eventoIndeterminado = (extra: Record<string, unknown> = {}) => ({
    event_type: "erro",
    created_at: "2026-10-27T10:00:00Z",
    error_message: "Falha indeterminada no checkout/geração da etiqueta: x",
    payload: {
      etapa: "checkout_indeterminado",
      label_id: "lbl-incerta",
      ...extra,
    },
  });

  it("compra indeterminada: âmbar 'Conferindo a etiqueta no Melhor Envio' com 'Conferir de novo' — nunca 'Etiqueta emitida' em verde, nunca o botão de compra", async () => {
    pedidoState.data = pedido({ shipping_label_id: "lbl-incerta" });
    eventosState.data = [eventoIndeterminado({ pago_confirmado: false })];
    await abrirCard();

    // o histórico é lido À PARTE, do pedido certo, só porque já há vínculo
    expect(tabelasLidas).toEqual([
      "marketplace_orders",
      "order_shipping_events",
    ]);
    expect(eqChamadas).toEqual([
      "11111111-1111-1111-1111-111111111111",
      "11111111-1111-1111-1111-111111111111",
    ]);
    expect(hospedeiro.textContent).toContain(
      "Conferindo a etiqueta no Melhor Envio",
    );
    expect(hospedeiro.textContent).not.toContain("Etiqueta emitida");
    expect(hospedeiro.textContent).not.toContain("Ainda sem código");
    expect(botao("Conferir de novo")).toBeTruthy();
    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(botao("Confirmar e gerar")).toBeUndefined();
    expect(botao("Atualizar rastreio")).toBeUndefined();
    const aviso = hospedeiro.querySelector(
      '[data-testid="etiqueta-conferindo"]',
    );
    expect(aviso).not.toBeNull();
    expect(aviso?.innerHTML).toContain("text-amber-400");
    expect(aviso?.innerHTML).not.toContain("text-emerald-400");
    // o número da etiqueta aparece para a lojista achar no Melhor Envio
    expect(hospedeiro.textContent).toContain("lbl-incerta");
  });

  it("compra indeterminada: 'Conferir de novo' consulta o Melhor Envio; com código de rastreio a etiqueta vira 'emitida'", async () => {
    pedidoState.data = pedido({ shipping_label_id: "lbl-incerta" });
    eventosState.data = [eventoIndeterminado()];
    invokeMock.mockResolvedValue({
      data: { success: true, tracking_code: "ME123456789BR" },
    });
    const onTrackingAtualizado = vi.fn();
    await abrirCard(undefined, { onTrackingAtualizado });

    await act(async () => {
      botao("Conferir de novo")?.click();
      await esperarMicrotarefas();
    });

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "consultar_rastreio",
        orderId: "11111111-1111-1111-1111-111111111111",
      },
    });
    expect(onTrackingAtualizado).toHaveBeenCalledWith(
      "11111111-1111-1111-1111-111111111111",
      "ME123456789BR",
    );
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(hospedeiro.textContent).not.toContain("Conferindo a etiqueta");
    expect(toast.success).toHaveBeenCalled();
  });

  it("compra indeterminada: sem código ainda, continua 'conferindo' e diz a verdade (não confirma, não libera a compra)", async () => {
    pedidoState.data = pedido({ shipping_label_id: "lbl-incerta" });
    eventosState.data = [eventoIndeterminado()];
    invokeMock.mockResolvedValue({
      data: { success: true, tracking_code: null },
    });
    await abrirCard();

    await act(async () => {
      botao("Conferir de novo")?.click();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain(
      "Conferindo a etiqueta no Melhor Envio",
    );
    expect(hospedeiro.textContent).not.toContain("Etiqueta emitida");
    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("ainda não confirmou"),
    );
    // só a CONSULTA foi chamada: nada que compre ou solte o vínculo
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it("compra indeterminada: dois toques seguidos em 'Conferir de novo' fazem UMA consulta", async () => {
    pedidoState.data = pedido({ shipping_label_id: "lbl-incerta" });
    eventosState.data = [eventoIndeterminado()];
    let resolver: (v: unknown) => void = () => {};
    invokeMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolver = resolve;
        }),
    );
    await abrirCard();

    await act(async () => {
      botao("Conferir de novo")?.click();
      botao("Conferir de novo")?.click();
      await esperarMicrotarefas();
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolver({ data: { success: true, tracking_code: null } });
      await esperarMicrotarefas();
    });
  });

  it("compra indeterminada offline: 'Conferir de novo' fica desabilitado", async () => {
    pedidoState.data = pedido({ shipping_label_id: "lbl-incerta" });
    eventosState.data = [eventoIndeterminado()];
    await abrirCard(undefined, { isOffline: true });
    expect(botao("Conferir de novo")?.disabled).toBe(true);
  });

  it("compra CONFIRMADA (só o arquivo falhou) ou etiqueta gerada depois: segue 'Etiqueta emitida'", async () => {
    pedidoState.data = pedido({ shipping_label_id: "lbl-paga" });
    eventosState.data = [
      eventoIndeterminado({ label_id: "lbl-paga", pago_confirmado: true }),
    ];
    await abrirCard();
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(hospedeiro.textContent).not.toContain("Conferindo a etiqueta");
  });

  it("sem vínculo com etiqueta o histórico nem é lido (o caminho de sempre não ganha uma consulta)", async () => {
    pedidoState.data = pedido();
    await abrirCard();
    expect(tabelasLidas).toEqual(["marketplace_orders"]);
    expect(botao("Gerar etiqueta")).toBeTruthy();
  });

  it("a consulta confirma a etiqueta liberada mesmo que ainda não exista código de rastreio", async () => {
    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-paga",
    });
    eventosState.data = [eventoIndeterminado({ label_id: "lbl-paga" })];
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        label_id: "lbl-paga",
        status_etiqueta: "released",
        tracking_code: null,
        rastreio_atualizado: false,
      },
    });
    await abrirCard();
    await act(async () => {
      botao("Conferir de novo")?.click();
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(toast.success).toHaveBeenCalledWith(
      "Etiqueta confirmada no Melhor Envio!",
    );
    expect(toast.success).not.toHaveBeenCalledWith("Rastreio atualizado!");
    expect(hospedeiro.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("releitura sem histórico preserva a confirmação do mesmo id, mas não de outra etiqueta", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-paga",
    });
    eventosState.data = [
      { event_type: "etiqueta_gerada", payload: { label_id: "lbl-paga" } },
    ];
    await abrirCard(undefined, {
      status: "processing",
      shippingLabelIdDaFicha: "lbl-paga",
    });
    const aviso = () => hospedeiro.querySelector('[role="alert"]');
    expect(aviso()).not.toBeNull();

    eventosState.error = { message: "histórico indisponível" };
    await abrirCard(undefined, {
      status: "shipping",
      shippingLabelIdDaFicha: "lbl-paga",
    });
    expect(aviso()).not.toBeNull();

    pedidoState.data = pedido({
      status: "cancelled",
      shipping_label_id: "lbl-nova",
    });
    await abrirCard(undefined, {
      status: "shipping",
      shippingLabelIdDaFicha: "lbl-nova",
    });
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(aviso()).toBeNull();
  });

  it("histórico ilegível na primeira leitura: mantém o rótulo da base e NUNCA reabre a compra", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    pedidoState.data = pedido({ shipping_label_id: "lbl-incerta" });
    eventosState.error = { message: "sem permissão" };
    await abrirCard();
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(botao("Tentar de novo")).toBeUndefined();

    eventosState.error = null;
    eventosState.lanca = true;
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await abrirCard();
    expect(hospedeiro.textContent).toContain("Etiqueta emitida");
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("offline desabilita 'Gerar etiqueta'", async () => {
    await abrirCard(undefined, { isOffline: true });
    expect(botao("Gerar etiqueta")?.disabled).toBe(true);
  });

  it("offline desabilita 'Atualizar rastreio' no estado emitida", async () => {
    pedidoState.data = pedido({
      shipping_label_id: "lbl-ja-existe",
      shipping_label_url: "https://imprimir.teste/etiqueta",
      tracking_code: "ME999",
    });
    await abrirCard(undefined, { isOffline: true });
    expect(botao("Atualizar rastreio")?.disabled).toBe(true);
  });

  it("erro de leitura do pedido: mostra 'Tentar de novo' e não quebra", async () => {
    pedidoState.data = null;
    pedidoState.error = { message: "falha de rede" };
    await abrirCard();
    expect(botao("Tentar de novo")).toBeTruthy();
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("troca de orderId descarta a resposta antiga em voo", async () => {
    let resolverAntigo: (v: unknown) => void = () => {};
    const antigo = new Promise((resolve) => {
      resolverAntigo = resolve;
    });
    let chamadaEq = 0;
    const { EtiquetaDoPedidoCard } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );

    // Sobrescreve o mock só para esta consulta: a primeira `eq` fica presa
    // (simula uma resposta de rede lenta que chega DEPOIS da troca de
    // orderId); a segunda resolve na hora com um pedido diferente.
    const supabaseMod = await import("@/lib/supabase");
    const fromOriginal = supabaseMod.supabase.from;
    (supabaseMod.supabase.from as unknown) = (table: any) => {
      if (table !== "marketplace_orders") return fromOriginal(table);
      return {
        select: () => ({
          eq: (_coluna: string, valor: string) => {
            chamadaEq += 1;
            const minhaChamada = chamadaEq;
            return {
              maybeSingle: () =>
                minhaChamada === 1
                  ? antigo
                  : Promise.resolve({
                      data: pedido({
                        id: valor,
                        shipping_option_id: "store-pickup",
                      }),
                      error: null,
                    }),
            };
          },
        }),
      };
    };

    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          orderId="aaaaaaaa-0000-0000-0000-000000000000"
          isOffline={false}
        />,
      );
    });
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          orderId="bbbbbbbb-1111-1111-1111-111111111111"
          isOffline={false}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    // A resposta do orderId NOVO já chegou (pedido de retirada — indisponível).
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    // Agora a resposta ANTIGA (que ficou presa) chega — não pode sobrescrever
    // o que já está na tela.
    await act(async () => {
      resolverAntigo({
        data: pedido({
          id: "aaaaaaaa-0000-0000-0000-000000000000",
          shipping_option_id: "melhor-envio-3",
        }),
        error: null,
      });
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(botao("Gerar etiqueta")).toBeUndefined();

    // Restaura o mock original — sem isso, o monkey-patch de `supabase.from`
    // vaza para TODOS os testes seguintes deste arquivo (achado ao acrescentar
    // os testes de CPF abaixo: eles quebravam só quando a suíte inteira
    // rodava, nunca isolados — clássico sintoma de vazamento entre testes).
    (supabaseMod.supabase.from as unknown) = fromOriginal;
  });

  // ── CPF do destinatário (requisito novo: Melhor Envio exige `to.document`) ──

  it("precisa_cpf (CPF ausente): mostra o campo de CPF e NÃO oferece 'Gerar etiqueta'", async () => {
    pedidoState.data = pedido({ cpf: null });
    await abrirCard();
    expect(botao("Gerar etiqueta")).toBeUndefined();
    expect(hospedeiro.querySelector("#cpf-destinatario")).toBeTruthy();
    expect(botao("Salvar CPF")).toBeTruthy();
    expect(hospedeiro.textContent).toMatch(/exige o CPF do destinatário/i);
  });

  it("precisa_cpf (CPF inválido salvo): mostra o motivo de inválido, não de ausente", async () => {
    pedidoState.data = pedido({ cpf: "11111111111" });
    await abrirCard();
    expect(hospedeiro.textContent).toMatch(
      /CPF salvo neste pedido é inválido/i,
    );
  });

  it("precisa_cpf: CPF inválido digitado NÃO invoca a edge — mostra erro local persistente", async () => {
    pedidoState.data = pedido({ cpf: null });
    await abrirCard();
    const campo =
      hospedeiro.querySelector<HTMLInputElement>("#cpf-destinatario")!;
    await act(async () => {
      digitarNoInput(campo, "111.111.111-11");
    });
    await act(async () => {
      botao("Salvar CPF")?.click();
    });
    expect(invokeMock).not.toHaveBeenCalled();
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    const erro = document.getElementById(
      campo.getAttribute("aria-describedby") ?? "",
    );
    expect(erro?.textContent).toMatch(/CPF inválido/i);
    expect(erro?.getAttribute("role")).toBe("alert");
  });

  it("precisa_cpf: falha do servidor fica ligada ao campo sem duplicar o alerta do toast", async () => {
    pedidoState.data = pedido({ cpf: null });
    invokeMock.mockResolvedValue({
      data: null,
      error: { name: "FunctionsRelayError", message: "relay" },
    });
    await abrirCard();
    const campo =
      hospedeiro.querySelector<HTMLInputElement>("#cpf-destinatario")!;
    await act(async () => {
      digitarNoInput(campo, "529.982.247-25");
    });
    await act(async () => {
      botao("Salvar CPF")?.click();
      await esperarMicrotarefas();
    });
    const erro = document.getElementById(
      campo.getAttribute("aria-describedby") ?? "",
    );
    const mensagem =
      "Não foi possível falar com o servidor de etiquetas. Tente de novo.";
    expect(erro?.textContent).toBe(mensagem);
    expect(toast.error).toHaveBeenCalledWith(mensagem);
    expect(erro?.getAttribute("role")).toBeNull();
    expect(campo.getAttribute("aria-invalid")).toBe("true");
  });

  it("precisa_cpf: salvar invoca a edge com body EXATO { action: 'definir_cpf_destinatario', orderId, cpf: <11 dígitos SEM máscara> }", async () => {
    pedidoState.data = pedido({ cpf: null });
    invokeMock.mockResolvedValue({ data: { success: true, cpf_final: "25" } });
    await abrirCard();
    const campo =
      hospedeiro.querySelector<HTMLInputElement>("#cpf-destinatario")!;
    await act(async () => {
      digitarNoInput(campo, "529.982.247-25");
    });
    await act(async () => {
      botao("Salvar CPF")?.click();
      await esperarMicrotarefas();
    });
    expect(invokeMock).toHaveBeenCalledWith("melhor-envio-etiqueta", {
      body: {
        action: "definir_cpf_destinatario",
        orderId: "11111111-1111-1111-1111-111111111111",
        cpf: "52998224725",
      },
    });
  });

  it("precisa_cpf: depois de salvar com sucesso, relê o pedido e mostra 'Gerar etiqueta' (sai de precisa_cpf sozinho, sem estado local otimista)", async () => {
    pedidoState.data = pedido({ cpf: null });
    invokeMock.mockResolvedValueOnce({
      data: { success: true, cpf_final: "25" },
    });
    await abrirCard();

    // Depois do salvamento, o BANCO já tem o CPF — é a releitura que traz.
    pedidoState.data = pedido({ cpf: "52998224725" });

    const campo =
      hospedeiro.querySelector<HTMLInputElement>("#cpf-destinatario")!;
    await act(async () => {
      digitarNoInput(campo, "52998224725");
    });
    await act(async () => {
      botao("Salvar CPF")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(botao("Gerar etiqueta")).toBeTruthy();
    expect(hospedeiro.querySelector("#cpf-destinatario")).toBeNull();
  });

  it("gerar_etiqueta NUNCA leva o cpf no body — o cpf só viaja pela action definir_cpf_destinatario", async () => {
    invokeMock.mockResolvedValue({
      data: {
        success: true,
        already: false,
        tracking_code: null,
        label_url: null,
        label_id: "lbl-1",
      },
    });
    await abrirCard(); // pedido() já tem cpf válido -> disponivel
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    const chamada = invokeMock.mock.calls.find(
      (c) => c[0] === "melhor-envio-etiqueta",
    );
    expect(chamada?.[1]?.body).not.toHaveProperty("cpf");
  });

  it("gerar_etiqueta responde 400 precisa_cpf (tela desatualizada): relê o pedido e cai no estado de CPF, com a mensagem visível", async () => {
    invokeMock.mockResolvedValueOnce({
      data: null,
      error: {
        name: "FunctionsHttpError",
        context: new Response(
          JSON.stringify({
            error: "Este pedido não tem o CPF do destinatário.",
            precisa_cpf: true,
          }),
          { status: 400 },
        ),
      },
    });
    await abrirCard();

    // A releitura traz o que a edge de fato viu: pedido sem CPF.
    pedidoState.data = pedido({ cpf: null });

    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(hospedeiro.querySelector("#cpf-destinatario")).toBeTruthy();
    expect(
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]')?.textContent,
    ).toBe("Este pedido não tem o CPF do destinatário.");
  });

  it("CPF inteiro nunca aparece no DOM — a confirmação de compra mostra só a máscara", async () => {
    await abrirCard(); // pedido() já tem cpf válido -> disponivel
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    const textoCpf =
      hospedeiro.querySelector('[data-testid="cpf-mascarado"]')?.textContent ??
      "";
    expect(textoCpf).toContain("25");
    expect(hospedeiro.textContent).not.toContain("52998224725");
  });

  it("frete acima de mil reais sai com ponto de milhar na confirmação de compra", async () => {
    pedidoState.data = pedido({ shipping: 1299.9 });
    await abrirCard();
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    const texto =
      hospedeiro.textContent?.replaceAll(String.fromCharCode(160), " ") ?? "";
    expect(texto).toContain("Frete pago pelo cliente: R$ 1.299,90");
    expect(texto).not.toContain("1299,90");
    expect(texto).not.toContain("R$ R$");
  });

  // ── Corrida: pedido troca de A para B com uma chamada de A ainda em voo ──
  // (achado da revisão Opus sobre o commit aadbf4c: 5-20 s de geração de
  // etiqueta é tempo de sobra para o lojista trocar de ficha no meio).

  const ORDER_A = "11111111-1111-1111-1111-111111111111";
  const ORDER_B = "bbbbbbbb-1111-1111-1111-111111111111";

  it("gerar_etiqueta em voo + troca A→B: a resposta de A NÃO vira 'emitida' em B, sem link de A, onTrackingAtualizado nunca chamado com o código de A", async () => {
    let resolverA: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolverA = resolve;
      }),
    );
    const onTrackingAtualizado = vi.fn();
    await abrirCard(ORDER_A, { onTrackingAtualizado });
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
    });

    // Troca para B enquanto a compra de A está em voo.
    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await abrirCard(ORDER_B, { onTrackingAtualizado });
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    // A resposta ATRASADA de A chega só agora.
    await act(async () => {
      resolverA({
        data: {
          success: true,
          already: false,
          tracking_code: "ME-DE-A",
          label_url: "https://melhorenvio.com.br/imprimir/de-A",
          label_id: "lbl-A",
        },
      });
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(
      hospedeiro.querySelector(
        'a[href="https://melhorenvio.com.br/imprimir/de-A"]',
      ),
    ).toBeNull();
    expect(onTrackingAtualizado).not.toHaveBeenCalledWith(ORDER_A, "ME-DE-A");
  });

  it("consultar_rastreio em voo + troca A→B: o rastreio de A NÃO aparece sobre B e onTrackingAtualizado nunca é chamado com ele", async () => {
    pedidoState.data = pedido({
      shipping_label_id: "lbl-A",
      shipping_label_url: "https://imprimir.teste/etiqueta-a",
      tracking_code: "ME-ANTIGO-A",
    });
    let resolverA: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolverA = resolve;
      }),
    );
    const onTrackingAtualizado = vi.fn();
    await abrirCard(ORDER_A, { onTrackingAtualizado });
    await act(async () => {
      botao("Atualizar rastreio")?.click();
    });

    // Troca para B enquanto a consulta de A está em voo.
    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await abrirCard(ORDER_B, { onTrackingAtualizado });
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    await act(async () => {
      resolverA({
        data: {
          success: true,
          tracking_code: "ME-NOVO-DE-A",
          status_etiqueta: "posted",
        },
      });
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(onTrackingAtualizado).not.toHaveBeenCalledWith(
      ORDER_A,
      "ME-NOVO-DE-A",
    );
  });

  it("definir_cpf_destinatario em voo + troca A→B: o resultado de A não grava/mostra nada sobre B", async () => {
    pedidoState.data = pedido({ cpf: null });
    let resolverA: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolverA = resolve;
      }),
    );
    await abrirCard(ORDER_A);
    const campo =
      hospedeiro.querySelector<HTMLInputElement>("#cpf-destinatario")!;
    await act(async () => {
      digitarNoInput(campo, "52998224725");
    });
    await act(async () => {
      botao("Salvar CPF")?.click();
    });

    // Troca para B enquanto o salvamento de A está em voo.
    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await abrirCard(ORDER_B);
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    await act(async () => {
      resolverA({ data: { success: true, cpf_final: "25" } });
      await esperarMicrotarefas();
    });

    // B continua mostrando B (indisponível) — nem o campo de CPF nem
    // "Gerar etiqueta" herdados do desfecho de A aparecem.
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(hospedeiro.querySelector("#cpf-destinatario")).toBeNull();
    expect(botao("Gerar etiqueta")).toBeUndefined();
  });

  it("resgate em voo + troca A→B: a releitura do resgate NÃO busca A por cima de B (prova pelo id que cada `.eq` recebeu)", async () => {
    let resolverA: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolverA = resolve;
      }),
    );
    await abrirCard(ORDER_A);
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
    });

    // Troca para B enquanto a geração de A está em voo.
    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await abrirCard(ORDER_B);
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    // Até aqui, só A (leitura inicial) e B (leitura da troca) foram lidos.
    expect(eqChamadas).toEqual([ORDER_A, ORDER_B]);

    // A resposta de A chega DEPOIS da troca: é um resgate (409) — se a
    // guarda não existisse, o handler releria o pedido pelo `orderId` da
    // CLOSURE velha (A), gerando um 3º `.eq` com o id de A.
    await act(async () => {
      resolverA({
        data: null,
        error: {
          name: "FunctionsHttpError",
          context: new Response(
            JSON.stringify({
              error:
                "Já existe uma geração de etiqueta em andamento para este pedido.",
              label_id: "lbl-corrida-A",
              resgate: true,
            }),
            { status: 409 },
          ),
        },
      });
      await esperarMicrotarefas();
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(eqChamadas).toEqual([ORDER_A, ORDER_B]);
    expect(
      hospedeiro.querySelector('[data-testid="erro-etiqueta"]'),
    ).toBeNull();
  });

  // ── Corrida MODELANDO PRODUÇÃO: com `key={orderId}` a troca A→B DESMONTA
  // a instância de A de verdade (React não reaproveita) — os 5 testes de
  // corrida acima usam `abrirCard`, que re-renderiza a MESMA instância com
  // uma prop nova, sem `key`, e por isso nunca passam por este caminho. 2ª
  // rodada da revisão Opus sobre aadbf4c: é exatamente esta diferença que
  // fazia a guarda por `useRef` escrito no corpo do render nunca disparar em
  // produção (`OrderDetail.tsx` usa `key={order.id}`).

  it("[PRODUÇÃO] key={orderId} desmonta A ao trocar para B: resposta atrasada de A não chama onTrackingAtualizado nem mostra toast de sucesso/erro de A", async () => {
    const { EtiquetaDoPedidoCard } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    let resolverA: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolverA = resolve;
      }),
    );
    const onTrackingAtualizado = vi.fn();

    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          key={ORDER_A}
          orderId={ORDER_A}
          isOffline={false}
          onTrackingAtualizado={onTrackingAtualizado}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
    });

    // Troca para B com `key` diferente — DESMONTA a instância de A de
    // verdade, igual `OrderDetail.tsx` faz ao trocar de pedido.
    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          key={ORDER_B}
          orderId={ORDER_B}
          isOffline={false}
          onTrackingAtualizado={onTrackingAtualizado}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    // A resposta ATRASADA de A chega só agora, sobre a instância JÁ
    // DESMONTADA (o `fetch`/`invoke` em voo sobrevive na closure mesmo sem
    // o componente estar mais na árvore).
    await act(async () => {
      resolverA({
        data: {
          success: true,
          already: false,
          tracking_code: "ME-DE-A",
          label_url: "https://melhorenvio.com.br/imprimir/de-A",
          label_id: "lbl-A",
        },
      });
      await esperarMicrotarefas();
    });

    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);
    expect(onTrackingAtualizado).not.toHaveBeenCalled();
    expect(vi.mocked(toast.success)).not.toHaveBeenCalled();
    expect(vi.mocked(toast.error)).not.toHaveBeenCalled();
  });

  it("[PRODUÇÃO] A→B→A com a compra de A ainda em voo: o 2º 'Confirmar e gerar' de A (instância NOVA, pós-desmonte) não dispara 2ª invocação — trava de reentrada sobrevive ao desmonte por estar em escopo de MÓDULO", async () => {
    const { EtiquetaDoPedidoCard } = await import(
      "@/components/admin/orders/EtiquetaDoPedidoCard"
    );
    let resolverA: (v: unknown) => void = () => {};
    invokeMock.mockReturnValue(
      new Promise((resolve) => {
        resolverA = resolve;
      }),
    );

    // 1) Abre A, confirma a compra — fica em voo (resolverA ainda não foi
    // chamado).
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          key={ORDER_A}
          orderId={ORDER_A}
          isOffline={false}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    await act(async () => {
      botao("Confirmar e gerar")?.click();
    });
    expect(invokeMock).toHaveBeenCalledTimes(1);

    // 2) Troca para B — DESMONTA a instância de A com a compra ainda em voo.
    pedidoState.data = pedido({
      id: ORDER_B,
      shipping_option_id: "store-pickup",
    });
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          key={ORDER_B}
          orderId={ORDER_B}
          isOffline={false}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    expect(hospedeiro.textContent).toMatch(/retirada na loja/i);

    // 3) Volta para A — MONTA UMA INSTÂNCIA NOVA (3ª), sem nenhuma memória
    // de que uma compra de A já está em voo: se a trava fosse por INSTÂNCIA
    // (o `useRef<Set>` de antes desta correção), o Set desta instância
    // nasceria VAZIO e um 2º clique em "Confirmar e gerar" passaria
    // despercebido — comprando a etiqueta duas vezes (dinheiro de verdade).
    pedidoState.data = pedido({ id: ORDER_A });
    await act(async () => {
      raiz.render(
        <EtiquetaDoPedidoCard
          key={ORDER_A}
          orderId={ORDER_A}
          isOffline={false}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    // Os botões TÊM de existir: sem isto, um card ainda carregando faria o
    // clique não acontecer e o teste passaria sem provar a trava.
    expect(botao("Gerar etiqueta")).toBeTruthy();
    await act(async () => {
      botao("Gerar etiqueta")?.click();
    });
    expect(botao("Confirmar e gerar")).toBeTruthy();
    await act(async () => {
      botao("Confirmar e gerar")?.click();
    });

    // A compra original de A continua em voo — a trava de MÓDULO ainda tem
    // ORDER_A dentro, então este clique NÃO pode invocar de novo, e AVISA.
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("em andamento"),
    );

    // Limpeza: resolve a chamada original para não vazar estado pendente
    // entre testes (o `beforeEach` seguinte também zera a trava, mas a
    // promise em si ficaria pendurada sem isto).
    await act(async () => {
      resolverA({
        data: {
          success: true,
          already: false,
          tracking_code: "ME-A",
          label_url: null,
          label_id: "lbl-A",
        },
      });
      await esperarMicrotarefas();
    });
  });

  // ── Teclado e leitor de tela (lote r66-a) ────────────────────────────────
  // O botão "Gerar etiqueta" SAI da tela quando a confirmação abre (e a
  // confirmação sai quando se cancela): sem mandar o foco, ele caía no corpo
  // da página e o aviso de custo ("comprada com o saldo da SUA conta") nunca
  // era lido. O foco vai para "Cancelar" (o lado seguro) -- NUNCA para
  // "Confirmar e gerar", que gasta o saldo.
  describe("foco e anúncio da confirmação de compra", () => {
    it("ao abrir a confirmação o foco vai para 'Cancelar' e NÃO para 'Confirmar e gerar'", async () => {
      await abrirCard();
      await act(async () => {
        botao("Gerar etiqueta")?.click();
      });

      expect(botao("Cancelar")).toBeTruthy();
      expect(document.activeElement).toBe(botao("Cancelar"));
      expect(document.activeElement).not.toBe(botao("Confirmar e gerar"));
      // Só moveu o foco: nada foi comprado.
      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("o quadro de confirmação é um alertdialog com nome e descrição que trazem o aviso de custo", async () => {
      await abrirCard();
      await act(async () => {
        botao("Gerar etiqueta")?.click();
      });

      const quadro = hospedeiro.querySelector('[role="alertdialog"]');
      expect(quadro).toBeTruthy();
      const nome = document.getElementById(
        quadro!.getAttribute("aria-labelledby") ?? "",
      );
      const descricao = document.getElementById(
        quadro!.getAttribute("aria-describedby") ?? "",
      );
      expect(nome?.textContent).toMatch(/saldo da SUA conta/i);
      expect(descricao?.textContent).toMatch(/R\$\s*24,90/);
      expect(descricao?.textContent).toMatch(/CPF do destinatário/);
      // O quadro contém os dois botões (o foco em 'Cancelar' fica DENTRO dele).
      expect(quadro?.contains(document.activeElement)).toBe(true);
    });

    it("'Cancelar' devolve o foco ao botão 'Gerar etiqueta' sem invocar a edge", async () => {
      await abrirCard();
      await act(async () => {
        botao("Gerar etiqueta")?.click();
      });
      await act(async () => {
        botao("Cancelar")?.click();
      });

      expect(botao("Confirmar e gerar")).toBeUndefined();
      expect(botao("Gerar etiqueta")).toBeTruthy();
      expect(document.activeElement).toBe(botao("Gerar etiqueta"));
      expect(invokeMock).not.toHaveBeenCalled();
    });

    it("abrir, cancelar e abrir de novo: o foco acompanha cada passo", async () => {
      await abrirCard();
      for (let volta = 0; volta < 2; volta++) {
        await act(async () => {
          botao("Gerar etiqueta")?.click();
        });
        expect(document.activeElement).toBe(botao("Cancelar"));
        await act(async () => {
          botao("Cancelar")?.click();
        });
        expect(document.activeElement).toBe(botao("Gerar etiqueta"));
      }
    });

    it("só carregar o card NÃO rouba o foco de quem já estava em outro campo", async () => {
      const outro = document.createElement("input");
      document.body.appendChild(outro);
      outro.focus();
      try {
        await abrirCard();
        expect(botao("Gerar etiqueta")).toBeTruthy();
        expect(document.activeElement).toBe(outro);
      } finally {
        outro.remove();
      }
    });

    it("compra recusada (a confirmação continua na tela) NÃO move o foco por conta própria", async () => {
      invokeMock.mockResolvedValue({
        data: null,
        error: {
          name: "FunctionsHttpError",
          context: new Response(
            JSON.stringify({
              error: "Pedido com problema.",
              endereco_mudou: true,
            }),
            { status: 409 },
          ),
        },
      });
      await abrirCard();
      await act(async () => {
        botao("Gerar etiqueta")?.click();
      });
      // A pessoa foi até "Confirmar e gerar" por conta própria.
      const confirmar = botao("Confirmar e gerar")!;
      confirmar.focus();
      expect(document.activeElement).toBe(confirmar);
      await act(async () => {
        confirmar.click();
        await esperarMicrotarefas();
      });
      await act(async () => {
        await esperarMicrotarefas();
      });

      // Voltou para a confirmação com o erro; o foco ficou onde ela o deixou.
      expect(
        hospedeiro.querySelector('[data-testid="erro-etiqueta"]'),
      ).toBeTruthy();
      expect(document.activeElement).not.toBe(botao("Cancelar"));
    });

    it("compra concluída (volta a 'ocioso' sem clique em Cancelar) NÃO puxa o foco para 'Gerar etiqueta'", async () => {
      invokeMock.mockResolvedValue({
        data: {
          success: true,
          already: false,
          tracking_code: "ME1",
          label_url: null,
          label_id: "lbl-1",
        },
      });
      await abrirCard();
      pedidoState.data = pedido({
        shipping_label_id: "lbl-1",
        tracking_code: "ME1",
      });
      await act(async () => {
        botao("Gerar etiqueta")?.click();
      });
      await act(async () => {
        botao("Confirmar e gerar")?.click();
        await esperarMicrotarefas();
      });
      await act(async () => {
        await esperarMicrotarefas();
      });

      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(botao("Gerar etiqueta")).toBeUndefined();
      expect(document.activeElement).not.toBe(botao("Gerar etiqueta"));
    });
  });
});
