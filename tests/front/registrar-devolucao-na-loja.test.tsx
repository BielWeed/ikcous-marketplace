// @vitest-environment jsdom
//
// "Registrar devolução" na ficha do pedido pago na mão (porta nova
// `admin_devolucao_registrar_na_loja`, migration 20261716000000). A tela não
// faz conta de dinheiro: itens, prazos e política vêm de
// `devolucao_elegibilidade`, o valor é o que `devolucoes_do_pedido` responde.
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
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PORTA = "admin_devolucao_registrar_na_loja";
const NAO_LIBERADA =
  "Esta função ainda não está liberada neste servidor. Avise quem cuida do app.";
const VIRA_TROCA = "esta devolução entra como troca";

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
        variacaoNomeNaCompra: "Tamanho",
        variacaoValorNaCompra: "M",
      },
    ],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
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

function elegibilidade(parcial: Record<string, unknown> = {}) {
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
    ],
    politica: {
      prazo_arrependimento_dias: 7,
      prazo_troca_dias: 30,
      prazo_vicio_dias: 90,
      aceita_troca: true,
      aceita_vale: true,
      categorias_sem_troca: [],
    },
    ...parcial,
  };
}

const RESUMO = {
  id: "dev-1",
  protocolo: "DV261008-ABCDE",
  status: "recebida",
  tipo: "vicio",
  resolucao_desejada: "reembolso",
  metodo_retorno: "entrega_na_loja",
  valor_itens: 47.13,
  created_at: "2026-10-08T14:00:00.000Z",
};

/** O que o banco de mentira responde; cada teste troca o que precisa. */
let banco: {
  elegibilidade: () => Promise<unknown>;
  registrar: () => Promise<unknown>;
  lista: unknown[];
};

const chamadas = (nome: string) =>
  rpcMock.mock.calls.filter(([n]) => n === nome);

describe("Registrar devolução na ficha do pedido", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    banco = {
      elegibilidade: () =>
        Promise.resolve({ data: elegibilidade(), error: null }),
      registrar: () => {
        banco.lista = [RESUMO];
        return Promise.resolve({
          data: {
            id: "dev-1",
            protocolo: "DV261008-ABCDE",
            tipo: "vicio",
            status: "recebida",
          },
          error: null,
        });
      },
      lista: [],
    };
    rpcMock.mockReset();
    rpcMock.mockImplementation((nome: string) => {
      if (nome === "devolucao_elegibilidade") return banco.elegibilidade();
      if (nome === PORTA) return banco.registrar();
      if (nome === "devolucoes_do_pedido") {
        return Promise.resolve({ data: banco.lista, error: null });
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

  async function renderizar(order: Order, props: { isOffline?: boolean } = {}) {
    const { OrderDetail } = await import(
      "@/components/admin/orders/OrderDetail"
    );
    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={vi.fn()} {...props} />,
      );
    });
  }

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

  async function clicar(el: HTMLElement | null | undefined) {
    expect(el).toBeTruthy();
    // Um toque de verdade começa por um pointerdown, que desarma o guardião do
    // clique pós-fecho deixado pelo toque no véu.
    await act(async () => {
      el?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    await act(async () => {
      el?.click();
    });
  }

  async function abrir(order: Order = pedido()) {
    await renderizar(order);
    await clicar(botao("Registrar devolução", hospedeiro));
  }

  async function preencher(motivo = "defeito", resolucao = "reembolso") {
    await clicar(
      folha()?.querySelector<HTMLButtonElement>(
        'button[aria-label="Devolver mais uma: Camiseta (Tamanho M)"]',
      ),
    );
    await clicar(radio("motivo", motivo));
    await clicar(radio("resolucao", resolucao));
  }

  it("o botão aparece no pedido pago na mão e não lê nada antes do toque", async () => {
    await renderizar(pedido());
    expect(botao("Registrar devolução", hospedeiro)).toBeDefined();
    expect(chamadas("devolucao_elegibilidade")).toHaveLength(0);
  });

  it.each([
    ["pago pelo app", { paymentMethod: "online", paymentStatus: "pago" }],
    ["cobrança do Mercado Pago gravada", { gatewayPaymentId: "ORD01" }],
    ["ainda não entregue", { status: "processing" }],
  ] as const)("o botão não aparece: %s", async (_nome, mudanca) => {
    await renderizar(pedido(mudanca as Partial<Order>));
    expect(botao("Registrar devolução", hospedeiro)).toBeUndefined();
  });

  it("o botão não aparece com uma devolução já em andamento", async () => {
    banco.lista = [RESUMO];
    await renderizar(pedido());
    expect(botao("Registrar devolução", hospedeiro)).toBeUndefined();
  });

  it("sem internet o botão fica desligado", async () => {
    await renderizar(pedido(), { isOffline: true });
    expect(botao("Registrar devolução", hospedeiro)?.disabled).toBe(true);
  });

  it("no balcão diz ANTES que sem defeito vira troca e não oferece reembolso", async () => {
    await abrir();
    expect(folha()?.textContent).toContain(VIRA_TROCA);
    expect(folha()?.textContent).toContain("o reembolso não é aceito");
    await clicar(radio("motivo", "desisti"));
    expect(radio("resolucao", "reembolso")).toBeNull();
    expect(radio("resolucao", "troca")).not.toBeNull();
    expect(radio("resolucao", "vale")).not.toBeNull();
    await clicar(radio("motivo", "defeito"));
    expect(radio("resolucao", "reembolso")).not.toBeNull();
  });

  it("dentro do prazo de desistência não fala em troca forçada", async () => {
    banco.elegibilidade = () =>
      Promise.resolve({
        data: elegibilidade({
          janelas: { arrependimento: true, troca: true, vicio: true },
        }),
        error: null,
      });
    await abrir(pedido({ canal: "online" }));
    expect(folha()?.textContent).not.toContain(VIRA_TROCA);
  });

  it("reembolso escolhido no defeito não sobrevive à troca para um motivo sem defeito", async () => {
    await abrir();
    await preencher("defeito", "reembolso");
    expect(confirmar()?.disabled).toBe(false);
    await clicar(radio("motivo", "desisti"));
    expect(confirmar()?.disabled).toBe(true);
    await clicar(confirmar());
    expect(chamadas(PORTA)).toHaveLength(0);
  });

  it("motivo fora de qualquer prazo aberto fica desligado", async () => {
    banco.elegibilidade = () =>
      Promise.resolve({
        data: elegibilidade({
          janelas: { arrependimento: false, troca: false, vicio: true },
        }),
        error: null,
      });
    await abrir();
    expect(radio("motivo", "desisti")?.disabled).toBe(true);
    expect(radio("motivo", "defeito")?.disabled).toBe(false);
  });

  it("registra com o que foi escolhido e mostra o valor que o banco respondeu", async () => {
    await abrir();
    expect(confirmar()?.disabled).toBe(true);
    await preencher();
    await clicar(confirmar());
    expect(chamadas(PORTA)).toEqual([
      [
        PORTA,
        {
          p_order_id: "ped-1",
          p_itens: [{ order_item_id: "linha-1", quantidade: 1 }],
          p_motivo: "defeito",
          p_detalhe: "",
          p_resolucao: "reembolso",
        },
      ],
    ]);
    const texto = folha()?.textContent ?? "";
    expect(texto).toContain("DV261008-ABCDE");
    expect(texto).toContain("47,13");
    expect(confirmar()).toBeNull();
    // a ficha releu as devoluções e o botão sumiu (há uma em andamento)
    expect(botao("Registrar devolução", hospedeiro)).toBeUndefined();
  });

  it("antes de registrar a folha não mostra valor nenhum em reais", async () => {
    await abrir();
    await preencher();
    expect(folha()?.textContent).not.toContain("R$");
  });

  it("a quantidade não passa do que o banco diz estar disponível", async () => {
    await abrir();
    const mais = () =>
      folha()?.querySelector<HTMLButtonElement>(
        'button[aria-label="Devolver mais uma: Camiseta (Tamanho M)"]',
      );
    await clicar(mais());
    await clicar(mais());
    expect(mais()?.disabled).toBe(true);
    await clicar(radio("motivo", "defeito"));
    await clicar(radio("resolucao", "troca"));
    await clicar(confirmar());
    expect(chamadas(PORTA)[0]?.[1]).toMatchObject({
      p_itens: [{ order_item_id: "linha-1", quantidade: 2 }],
    });
  });

  it("dois toques = uma chamada, e a folha não fecha com o envio no ar", async () => {
    let responder: (v: unknown) => void = () => {};
    banco.registrar = () =>
      new Promise((resolve) => {
        responder = resolve;
      });
    await abrir();
    await preencher();
    const enviar = confirmar();
    await act(async () => {
      enviar?.click();
      enviar?.click();
    });
    await clicar(folha()?.querySelector<HTMLElement>('[aria-label="Fechar"]'));
    expect(folha()).not.toBeNull();
    expect(chamadas(PORTA)).toHaveLength(1);
    await act(async () => {
      responder({ data: null, error: { code: "23505", message: "x" } });
    });
    expect(chamadas(PORTA)).toHaveLength(1);
  });

  it.each([
    ["PGRST202", "Could not find the function public.admin_devolucao_x"],
    ["42883", "function public.x(uuid) does not exist"],
  ])("servidor sem a função (%s): frase de leigo", async (code, message) => {
    banco.registrar = () =>
      Promise.resolve({ data: null, error: { code, message } });
    await abrir();
    await preencher();
    await clicar(confirmar());
    expect(folha()?.querySelector('[role="alert"]')?.textContent).toBe(
      NAO_LIBERADA,
    );
    expect(folha()?.textContent).not.toContain("function");
  });

  it("mostra a recusa que o banco escreveu", async () => {
    const frase = "Esta loja não trabalha com vale-troca.";
    banco.registrar = () =>
      Promise.resolve({
        data: null,
        error: { code: "22023", message: frase },
      });
    await abrir();
    await preencher();
    await clicar(confirmar());
    expect(folha()?.querySelector('[role="alert"]')?.textContent).toBe(frase);
  });

  // Em 360x740 a recusa nascia no fim do corpo que rola, abaixo do visível.
  it("a recusa fica fora do corpo que rola, colada no rodapé do botão", async () => {
    banco.registrar = () =>
      Promise.resolve({
        data: null,
        error: { code: "22023", message: "Recusado." },
      });
    await abrir();
    await preencher();
    await clicar(confirmar());
    const alerta = folha()?.querySelector('[role="alert"]');
    expect(alerta).toBeTruthy();
    expect(alerta?.closest("[data-ajuste-vitrine-corpo]")).toBeNull();
    const rodape = confirmar()?.closest('[data-slot="sheet-footer"]');
    expect(rodape?.previousElementSibling?.contains(alerta ?? null)).toBe(true);
  });

  it("devolução repetida (23505) não mostra texto técnico", async () => {
    banco.registrar = () =>
      Promise.resolve({
        data: null,
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "x_idx"',
        },
      });
    await abrir();
    await preencher();
    await clicar(confirmar());
    expect(folha()?.querySelector('[role="alert"]')?.textContent).toBe(
      "Já existe uma devolução em andamento para este pedido. A cliente pode ter aberto pelo app: confira em Devoluções.",
    );
  });

  it("sem resposta do servidor não afirma que falhou e relê as devoluções", async () => {
    banco.registrar = () => {
      // gravou, mas a resposta se perdeu no caminho
      banco.lista = [RESUMO];
      return Promise.resolve({
        data: null,
        error: { code: "", message: "TypeError: Failed to fetch" },
      });
    };
    await abrir();
    await preencher();
    const leiturasAntes = chamadas("devolucoes_do_pedido").length;
    await clicar(confirmar());
    expect(folha()?.querySelector('[role="alert"]')?.textContent).toContain(
      "Não consegui confirmar com o servidor.",
    );
    expect(chamadas("devolucoes_do_pedido").length).toBeGreaterThan(
      leiturasAntes,
    );
    expect(chamadas(PORTA)).toHaveLength(1);
  });

  it("pedido que o banco bloqueia mostra o motivo dele e não deixa enviar", async () => {
    const frase = "O prazo para devolução ou troca deste pedido terminou.";
    banco.elegibilidade = () =>
      Promise.resolve({
        data: elegibilidade({ pode: false, motivo_bloqueio: frase }),
        error: null,
      });
    await abrir();
    expect(folha()?.textContent).toContain(frase);
    expect(confirmar()).toBeNull();
  });

  it("falha ao conferir o pedido oferece tentar de novo", async () => {
    let tentativas = 0;
    banco.elegibilidade = () => {
      tentativas += 1;
      return Promise.resolve(
        tentativas === 1
          ? { data: null, error: { code: "", message: "Failed to fetch" } }
          : { data: elegibilidade(), error: null },
      );
    };
    await abrir();
    expect(confirmar()).toBeNull();
    await clicar(botao("Tentar de novo", folha() as HTMLElement));
    expect(confirmar()).not.toBeNull();
  });

  it("trocar de pedido fecha a folha e não leva o que foi marcado", async () => {
    await abrir();
    await preencher();
    await renderizar(pedido({ id: "ped-2" }));
    expect(folha()?.getAttribute("data-state") ?? "closed").toBe("closed");
    expect(chamadas(PORTA)).toHaveLength(0);
  });

  // Fechar pelo botão tem de devolver a entrada do histórico: senão o Voltar
  // seguinte do Android não faz nada.
  const vigiarHistorico = () =>
    vi.spyOn(history, "back").mockImplementation(() => {
      globalThis.dispatchEvent(new PopStateEvent("popstate"));
    });

  async function voltarDoAparelho() {
    await act(async () => {
      globalThis.dispatchEvent(new PopStateEvent("popstate"));
    });
  }

  it.each([
    ["Cancelar", () => botao("Cancelar", folha() as HTMLElement)],
    ["o X", () => folha()?.querySelector<HTMLElement>('[aria-label="Fechar"]')],
  ])("fechar por %s devolve a entrada do histórico", async (_nome, alvo) => {
    const voltar = vigiarHistorico();
    await abrir();
    expect(voltar).not.toHaveBeenCalled();
    await clicar(alvo());
    expect(voltar).toHaveBeenCalledTimes(1);
  });

  it("fechar depois de registrar devolve a entrada do histórico", async () => {
    const voltar = vigiarHistorico();
    await abrir();
    await preencher();
    await clicar(confirmar());
    await clicar(botao("Fechar", folha() as HTMLElement));
    expect(voltar).toHaveBeenCalledTimes(1);
  });

  it("a folha que some porque o pedido deixou de aceitar devolve a entrada", async () => {
    const voltar = vigiarHistorico();
    await abrir();
    await renderizar(pedido({ status: "processing" }));
    expect(voltar).toHaveBeenCalledTimes(1);
  });

  it("o Voltar do aparelho fecha a folha sem voltar duas vezes", async () => {
    const voltar = vigiarHistorico();
    await abrir();
    await voltarDoAparelho();
    expect(confirmar()).toBeNull();
    expect(voltar).not.toHaveBeenCalled();
  });

  it("o Voltar do aparelho não fecha a folha com o envio no ar", async () => {
    let responder: (v: unknown) => void = () => {};
    banco.registrar = () =>
      new Promise((resolve) => {
        responder = resolve;
      });
    const voltar = vigiarHistorico();
    await abrir();
    await preencher();
    await clicar(confirmar());
    await voltarDoAparelho();
    expect(confirmar()).not.toBeNull();
    await act(async () => {
      responder({ data: null, error: { code: "23505", message: "x" } });
    });
    // o envio acabou sem registrar: o que foi preenchido segue ali e pergunta
    await voltarDoAparelho();
    expect(pergunta()).not.toBeNull();
    await descartar();
    expect(confirmar()).toBeNull();
    // a entrada reposta pelo Voltar recusado é devolvida uma vez
    expect(voltar).toHaveBeenCalledTimes(1);
  });

  async function escrever(texto: string) {
    const campo = folha()?.querySelector("textarea");
    expect(campo).toBeTruthy();
    const definir = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      definir?.call(campo, texto);
      campo?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it('motivo "Outro" só registra com o porquê escrito', async () => {
    const PEDIDO_DE_DETALHE =
      "Escreva em poucas palavras por que a peça voltou.";
    await abrir();
    await preencher("outro", "troca");
    expect(folha()?.textContent).toContain(PEDIDO_DE_DETALHE);
    expect(confirmar()?.disabled).toBe(true);
    // só espaços e caractere invisível não contam
    await escrever("  \u200b  ");
    expect(confirmar()?.disabled).toBe(true);
    await clicar(confirmar());
    expect(chamadas(PORTA)).toHaveLength(0);
    await escrever("  veio buscar outra cor  ");
    expect(folha()?.textContent).not.toContain(PEDIDO_DE_DETALHE);
    await clicar(confirmar());
    expect(chamadas(PORTA)[0]?.[1]).toMatchObject({
      p_motivo: "outro",
      p_detalhe: "veio buscar outra cor",
    });
  });

  it("só o chip escolhido fica destacado", async () => {
    await abrir();
    await preencher("defeito", "reembolso");
    const destacados = [
      ...(folha()?.querySelectorAll("label.border-admin-gold input") ?? []),
    ].map((r) => r.getAttribute("value"));
    expect(destacados).toEqual(["defeito", "reembolso"]);
  });

  it("os motivos aparecem na voz da loja, com os mesmos valores gravados", async () => {
    await abrir();
    const motivos = Object.fromEntries(
      [
        ...(folha()?.querySelectorAll<HTMLInputElement>(
          'input[name="motivo"]',
        ) ?? []),
      ].map((r) => [r.value, r.closest("label")?.textContent?.trim()]),
    );
    expect(motivos).toEqual({
      tamanho_pequeno: "Ficou pequeno",
      tamanho_grande: "Ficou grande",
      nao_gostei: "Não agradou",
      cor_diferente: "Cor diferente do esperado",
      desisti: "Desistência da compra",
      defeito: "Veio com defeito",
      avariado_no_transporte: "Chegou danificado",
      produto_errado: "Produto errado",
      faltando_peca: "Falta peça ou item",
      diferente_do_anuncio: "Diferente do anúncio",
      outro: "Outro motivo",
    });
  });

  const pergunta = () =>
    folha()?.querySelector<HTMLElement>('[role="alertdialog"]') ?? null;
  const quantidadeMarcada = () =>
    folha()?.querySelector('button[aria-label^="Devolver mais uma"]')
      ?.previousElementSibling?.textContent;
  const maisUma = () =>
    folha()?.querySelector<HTMLButtonElement>(
      'button[aria-label="Devolver mais uma: Camiseta (Tamanho M)"]',
    );
  const x = () =>
    folha()?.querySelector<HTMLElement>('[aria-label="Fechar"]') ?? null;
  const cancelar = () => botao("Cancelar", folha() as HTMLElement);
  const botaoDescartar = () => botao("Descartar", folha() as HTMLElement);

  /** O relógio passa da carência do "Descartar" antes do toque. */
  async function descartar() {
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
    await clicar(botaoDescartar());
  }

  async function apertarEsc() {
    await act(async () => {
      folha()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
  }

  async function tocarNoVeu() {
    // o Radix liga o "toque fora" num setTimeout depois de a folha abrir
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      document
        .querySelector('[data-slot="sheet-overlay"]')
        ?.dispatchEvent(
          new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
        );
    });
  }

  const SAIDAS = [
    ["o X", () => clicar(x())],
    ["Cancelar", () => clicar(botao("Cancelar", folha() as HTMLElement))],
    ["o Esc", () => apertarEsc()],
    ["o toque no véu", () => tocarNoVeu()],
    ["o Voltar do aparelho", () => voltarDoAparelho()],
  ] as const;

  it.each(SAIDAS)(
    "com algo preenchido, %s pergunta e nada se perde",
    async (_nome, sair) => {
      const voltar = vigiarHistorico();
      await abrir();
      await preencher();
      await escrever("veio rasgada");
      await sair();
      expect(pergunta()?.textContent).toContain(
        "Descartar o que foi preenchido?",
      );
      expect(voltar).not.toHaveBeenCalled();
      // o foco cai na saída que não apaga nada
      expect(document.activeElement?.textContent).toBe("Continuar preenchendo");
      await clicar(botao("Continuar preenchendo", folha() as HTMLElement));
      expect(pergunta()).toBeNull();
      expect(quantidadeMarcada()).toBe("1");
      expect(radio("motivo", "defeito")?.checked).toBe(true);
      expect(folha()?.querySelector("textarea")?.value).toBe("veio rasgada");
      expect(confirmar()?.disabled).toBe(false);
    },
  );

  it.each(SAIDAS)(
    "sem nada preenchido, %s fecha direto, sem perguntar",
    async (_nome, sair) => {
      vigiarHistorico();
      await abrir();
      await sair();
      expect(pergunta()).toBeNull();
      expect(confirmar()).toBeNull();
    },
  );

  it.each([
    ["só uma peça", () => clicar(maisUma())],
    ["só o motivo", () => clicar(radio("motivo", "defeito"))],
    ["só o detalhe", () => escrever("voltou")],
  ])("%s já conta como preenchido", async (_nome, mexer) => {
    await abrir();
    await mexer();
    await clicar(x());
    expect(pergunta()).not.toBeNull();
  });

  it("descartar fecha, devolve a entrada do histórico e reabre em branco", async () => {
    const voltar = vigiarHistorico();
    await abrir();
    await preencher();
    await clicar(x());
    await descartar();
    expect(confirmar()).toBeNull();
    expect(voltar).toHaveBeenCalledTimes(1);
    expect(chamadas(PORTA)).toHaveLength(0);
    await clicar(botao("Registrar devolução", hospedeiro));
    expect(pergunta()).toBeNull();
    expect(quantidadeMarcada()).toBe("0");
  });

  // Medido em 360 a 430 px: "Descartar" nascia em cima do "Cancelar" do rodapé.
  it('na pergunta, "Descartar" vem em cima e o foco fica em "Continuar preenchendo"', async () => {
    await abrir();
    await preencher();
    await clicar(cancelar());
    expect(
      [...(pergunta()?.querySelectorAll("button") ?? [])].map(
        (b) => b.textContent,
      ),
    ).toEqual(["Descartar", "Continuar preenchendo"]);
    expect(document.activeElement?.textContent).toBe("Continuar preenchendo");
  });

  it('o "Descartar" ignora o toque nos primeiros 400 ms de cada pergunta', async () => {
    const relogio = vi.spyOn(Date, "now").mockReturnValue(5_000_000);
    await abrir();
    await preencher();
    await clicar(cancelar());
    for (const passados of [0, 399]) {
      relogio.mockReturnValue(5_000_000 + passados);
      await clicar(botaoDescartar());
      expect(pergunta()).not.toBeNull();
      expect(quantidadeMarcada()).toBe("1");
    }
    // a carência recomeça quando a pergunta reabre
    await clicar(botao("Continuar preenchendo", folha() as HTMLElement));
    relogio.mockReturnValue(5_010_000);
    await clicar(cancelar());
    await clicar(botaoDescartar());
    expect(pergunta()).not.toBeNull();
    relogio.mockReturnValue(5_010_400);
    await clicar(botaoDescartar());
    expect(confirmar()).toBeNull();
    expect(chamadas(PORTA)).toHaveLength(0);
  });

  it("com a pergunta na tela, o fundo não recebe toque", async () => {
    await abrir();
    await preencher();
    await clicar(x());
    expect(maisUma()?.closest("[inert]")).not.toBeNull();
    expect(confirmar()?.closest("[inert]")).not.toBeNull();
    expect(x()?.closest("[inert]")).not.toBeNull();
    expect(pergunta()?.closest("[inert]")).toBeNull();
  });

  it.each([
    ["o Esc", () => apertarEsc()],
    ["o toque no véu", () => tocarNoVeu()],
    ["o Voltar do aparelho", () => voltarDoAparelho()],
  ])(
    "com a pergunta na tela, %s é continuar preenchendo",
    async (_nome, sair) => {
      await abrir();
      await preencher();
      await clicar(x());
      await sair();
      expect(pergunta()).toBeNull();
      expect(quantidadeMarcada()).toBe("1");
      // e o gesto seguinte volta a perguntar, sem tirar da tela
      await sair();
      expect(pergunta()).not.toBeNull();
    },
  );

  it("depois de registrar, o X fecha direto", async () => {
    await abrir();
    await preencher();
    await clicar(confirmar());
    await clicar(x());
    expect(pergunta()).toBeNull();
    expect(folha()).toBeNull();
  });
});
