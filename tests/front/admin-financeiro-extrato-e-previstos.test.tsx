// @vitest-environment jsdom
//
// Financeiro — Extrato e A pagar, pela tela inteira:
//  - o extrato agrupa por dia com o resultado realizado do dia (previsto não
//    entra) e o sinal escrito (+R$ / −R$);
//  - venda é linha DERIVADA do pedido: o detalhe leva ao pedido
//    (`onNavigate("admin-orders", id)`), sem ação de cancelar;
//  - lançamento manual cancela com MOTIVO (`fin_lancamento_cancelar`);
//  - "Dar baixa" no a pagar manda data e conta (`fin_lancamento_baixar`);
//    estorno em andamento aparece sem ação, com a explicação.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso } = vi.hoisted(() => ({ rpcFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/admin/financeiro/FluxoDeCaixaGrafico", () => ({
  FluxoDeCaixaGrafico: () => null,
}));

import type { View } from "@/types";
import {
  CONTA_BANCARIA,
  CONTA_CAIXA_DA_LOJA,
  CONTA_MERCADO_PAGO,
} from "@/types/financeiro";
import { AdminFinanceiroView } from "@/views/admin/AdminFinanceiroView";
import { escolherNaLista, valorDaLista } from "./helpers/lista-de-escolha";

const PEDIDO = "11111111-2222-3333-4444-555555abc123";

const CONTAS = [
  {
    id: CONTA_CAIXA_DA_LOJA,
    nome: "Caixa da loja",
    tipo: "caixa",
    ativa: true,
    ordem: 1,
    sistema: true,
    saldo: 100,
  },
  {
    id: CONTA_BANCARIA,
    nome: "Conta bancária",
    tipo: "banco",
    ativa: true,
    ordem: 2,
    sistema: true,
    saldo: 900,
  },
  {
    id: CONTA_MERCADO_PAGO,
    nome: "Mercado Pago",
    tipo: "mercado_pago",
    ativa: true,
    ordem: 3,
    sistema: true,
    saldo: 150,
  },
];

const EXTRATO = [
  {
    id: "v1",
    origem: "venda_online",
    tipo: "entrada",
    status: "realizado",
    valor: 150,
    data: "2026-09-20",
    conta_id: CONTA_MERCADO_PAGO,
    conta_nome: "Mercado Pago",
    categoria_nome: "Vendas",
    descricao: "Venda #abc123",
    forma_pagamento: "online",
    pedido_id: PEDIDO,
    editavel: false,
  },
  {
    id: "m1",
    origem: "manual",
    tipo: "saida",
    status: "realizado",
    valor: 80,
    data: "2026-09-20",
    conta_id: CONTA_BANCARIA,
    conta_nome: "Conta bancária",
    categoria_nome: "Internet",
    descricao: "Internet de setembro",
    editavel: true,
  },
  {
    id: "m2",
    origem: "manual",
    tipo: "saida",
    status: "previsto",
    valor: 1200,
    data: "2026-09-30",
    conta_id: CONTA_BANCARIA,
    conta_nome: "Conta bancária",
    categoria_nome: "Aluguel",
    descricao: "Aluguel",
    vencimento: "2026-09-30",
    editavel: true,
  },
];

const A_PAGAR = [
  {
    id: "p1",
    // Como o banco grava: a parcela já vem na descrição.
    descricao: "Fornecedor de camisetas (1/2)",
    valor: 500,
    vencimento: "2026-09-01",
    vencido: true,
    conta_id: CONTA_BANCARIA,
    conta_nome: "Conta bancária",
    categoria_nome: "Mercadoria",
    parcela: 1,
    parcelas: 2,
    origem: "manual",
  },
  {
    id: "e1",
    descricao: "Estorno do pedido #999xyz",
    valor: 60,
    // Dia em que o estorno foi pedido: já passou, e mesmo assim não é atraso.
    vencimento: "2026-09-02",
    vencido: true,
    conta_id: CONTA_MERCADO_PAGO,
    conta_nome: "Mercado Pago",
    origem: "estorno",
    pedido_id: "99999999-0000-0000-0000-000000999xyz",
  },
];

async function rpcPadrao(nome: string, args?: Record<string, unknown>) {
  switch (nome) {
    case "fin_contas_listar":
      return { data: CONTAS, error: null };
    case "fin_extrato":
      return { data: EXTRATO, error: null };
    case "fin_previstos":
      return { data: args?.p_tipo === "saida" ? A_PAGAR : [], error: null };
    case "fin_resumo":
      return { data: { saldo_total: 0 }, error: null };
    case "fin_lancamento_cancelar":
    case "fin_lancamento_baixar":
      return { data: { id: args?.p_id, status: "ok" }, error: null };
    default:
      return { data: [], error: null };
  }
}

const normalizar = (t: string | null | undefined) =>
  (t ?? "").replace(/\s+/g, " ");

async function esperar() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function botaoEm(raiz: ParentNode, rotulo: string | RegExp): HTMLButtonElement {
  const achado = [...raiz.querySelectorAll("button")].find((b) => {
    const texto = normalizar(b.textContent).trim();
    return typeof rotulo === "string" ? texto === rotulo : rotulo.test(texto);
  });
  if (!achado) throw new Error(`botão ${String(rotulo)} não existe`);
  return achado as HTMLButtonElement;
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await esperar();
}

const folha = () =>
  document.querySelector('[data-slot="sheet-content"]') as HTMLElement | null;

describe("Financeiro — extrato e a pagar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let onNavigate: Mock<(view: View, id?: string) => void>;
  let voltar: (() => void) | null;
  const aoRegistrarVoltar = (atualizar: (() => void) | null) => {
    voltar = atualizar ? (atualizar as () => () => void)() : null;
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T15:00:00Z"));
    rpcFalso.mockReset().mockImplementation(rpcPadrao);
    onNavigate = vi.fn<(view: View, id?: string) => void>();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    voltar = null;
    await act(async () => {
      raiz.render(<AdminFinanceiroView onNavigate={onNavigate} active />);
    });
    await esperar();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  async function irPara(aba: string) {
    const gatilho = [...hospedeiro.querySelectorAll('[role="tab"]')].find(
      (t) => t.textContent === aba,
    ) as HTMLElement;
    await act(async () => {
      gatilho.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await esperar();
  }

  it("extrato por dia: resultado só do realizado, sinal escrito, venda leva ao pedido", async () => {
    await irPara("Extrato");

    const dias = [...hospedeiro.querySelectorAll("section[aria-label] h3")].map(
      (h) => normalizar(h.textContent),
    );
    expect(dias).toHaveLength(2);
    expect(dias.at(0)).toContain("30 de setembro");
    expect(dias.at(1)).toContain("20 de setembro");

    const dia20 = [...hospedeiro.querySelectorAll("section[aria-label]")].find(
      (s) => (s.getAttribute("aria-label") ?? "").includes("20 de setembro"),
    ) as HTMLElement;
    const texto20 = normalizar(dia20.textContent);
    expect(texto20).toContain("Dia +R$ 70,00");
    expect(texto20).toContain("+R$ 150,00");
    expect(texto20).toContain("−R$ 80,00");
    // O previsto do dia 30 não mexe no resultado dele.
    const dia30 = [...hospedeiro.querySelectorAll("section[aria-label]")].find(
      (s) => (s.getAttribute("aria-label") ?? "").includes("30 de setembro"),
    ) as HTMLElement;
    expect(normalizar(dia30.textContent)).toContain("Dia R$ 0,00");
    expect(normalizar(dia30.textContent)).toContain("Previsto");

    await clicar(botaoEm(hospedeiro, /^Venda #abc123/));
    const detalhe = folha() as HTMLElement;
    expect(normalizar(detalhe.textContent)).toContain(
      "Este valor vem do pedido",
    );
    expect(() => botaoEm(detalhe, "Cancelar lançamento")).toThrow();

    await clicar(botaoEm(detalhe, "Abrir pedido #ABC123"));
    expect(onNavigate).toHaveBeenCalledWith("admin-orders", PEDIDO);
    expect(folha()).toBeNull();
  });

  it("com filtro de tipo, explica que o resultado do dia inclui as linhas ocultas", async () => {
    await irPara("Extrato");
    const dia20 = hospedeiro.querySelector(
      'section[aria-label*="20 de setembro"]',
    );
    expect(normalizar(dia20?.textContent)).toContain("Dia +R$ 70,00");

    await clicar(botaoEm(hospedeiro, "Saídas"));
    expect(normalizar(dia20?.textContent)).toContain("−R$ 80,00");
    expect(normalizar(dia20?.textContent)).not.toContain("+R$ 150,00");
    expect(normalizar(dia20?.textContent)).toContain(
      "Resultado do dia, sem o filtro de tipo +R$ 70,00",
    );

    const resultado = [...(dia20?.querySelectorAll("span") ?? [])].find(
      (el) =>
        normalizar(el.textContent) ===
        "Resultado do dia, sem o filtro de tipo +R$ 70,00",
    );
    expect(resultado?.classList.contains("whitespace-nowrap")).toBe(false);
    const valor = resultado?.querySelector("span");
    expect(normalizar(valor?.textContent)).toBe("+R$ 70,00");
    expect(valor?.classList.contains("whitespace-nowrap")).toBe(true);

    await clicar(botaoEm(hospedeiro, "Tudo"));
    expect(normalizar(dia20?.textContent)).toContain("Dia +R$ 70,00");
  });

  it("a pagar: o botão do estorno diz o número do pedido como o cliente vê (#999XYZ) e abre pelo id inteiro", async () => {
    await irPara("Pagar e receber");

    const botao = botaoEm(hospedeiro, /^Abrir pedido #/);
    expect(normalizar(botao.textContent).trim()).toBe("Abrir pedido #999XYZ");

    await clicar(botao);
    expect(onNavigate).toHaveBeenCalledWith(
      "admin-orders",
      "99999999-0000-0000-0000-000000999xyz",
    );
  });

  it("lançamento manual cancela com motivo", async () => {
    await irPara("Extrato");
    await clicar(botaoEm(hospedeiro, /^Internet de setembro/));
    await clicar(botaoEm(folha() as HTMLElement, "Cancelar lançamento"));

    const dialogo = document.querySelector(
      '[role="alertdialog"]',
    ) as HTMLElement;
    expect(dialogo).not.toBeNull();

    // Sem motivo não vai.
    await clicar(botaoEm(dialogo, "Cancelar lançamento"));
    expect(rpcFalso).not.toHaveBeenCalledWith(
      "fin_lancamento_cancelar",
      expect.anything(),
    );
    expect(normalizar(dialogo.textContent)).toContain(
      "por que está cancelando",
    );

    const campo = document.getElementById(
      "fin-cancelar-motivo",
    ) as HTMLTextAreaElement;
    await act(async () => {
      campo.focus();
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(campo, "lançado em dobro");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await clicar(botaoEm(dialogo, "Cancelar lançamento"));

    expect(rpcFalso).toHaveBeenCalledWith("fin_lancamento_cancelar", {
      p_id: "m1",
      p_motivo: "lançado em dobro",
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it.each([
    ["Esc", true],
    ["Voltar", true],
    ["Esc", false],
    ["Voltar", false],
  ] as const)(
    "%s no cancelamento de lançamento (motivo digitado: %s)",
    async (atalho, sujo) => {
      window.history.replaceState({ view: "admin-financeiro" }, "");
      await act(async () => {
        raiz.render(
          <AdminFinanceiroView
            onNavigate={onNavigate}
            active
            onSetBackOverride={aoRegistrarVoltar}
          />,
        );
      });
      await irPara("Extrato");
      const abrir = async () => {
        await clicar(botaoEm(hospedeiro, /^Internet de setembro/));
        await clicar(botaoEm(folha()!, "Cancelar lançamento"));
        const campo = document.getElementById(
          "fin-cancelar-motivo",
        ) as HTMLTextAreaElement;
        expect(campo).toBeInstanceOf(HTMLTextAreaElement);
        return campo;
      };
      const campo = await abrir();
      const texto = "Lançado em duplicidade";
      if (sujo) {
        act(() => {
          campo.focus();
          Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype,
            "value",
          )?.set?.call(campo, texto);
          campo.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(campo.value).toBe(texto);
      }
      if (atalho === "Esc") {
        act(() =>
          campo.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Escape",
              bubbles: true,
              cancelable: true,
            }),
          ),
        );
      } else {
        expect(voltar).toBeInstanceOf(Function);
        window.history.replaceState({ view: "admin-financeiro" }, "");
        act(() => voltar!());
      }
      await esperar();
      if (sujo) {
        const pergunta = [
          ...document.querySelectorAll('[role="alertdialog"]'),
        ].find(
          (dialogo) =>
            dialogo.querySelector("h2")?.textContent ===
            "Descartar o que você escreveu?",
        );
        if (!pergunta && !document.getElementById("fin-cancelar-motivo")) {
          expect((await abrir()).value).toBe(texto);
        }
        expect(pergunta).toBeDefined();
        expect(campo.value).toBe(texto);
        await clicar(botaoEm(pergunta!, "Descartar"));
      }
      expect(document.getElementById("fin-cancelar-motivo")).toBeNull();
      expect(rpcFalso).not.toHaveBeenCalledWith(
        "fin_lancamento_cancelar",
        expect.anything(),
      );
    },
  );

  it("a pagar: vencido em destaque, baixa com data e conta, estorno sem ação", async () => {
    await irPara("Pagar e receber");

    const texto = normalizar(hospedeiro.textContent);
    expect(texto).toContain("Vencidos · 1");
    expect(texto).toMatch(/Venceu há \d+ dias/);
    // O estorno com vencimento no passado fica fora de "Vencidos" (a Visão
    // também não o conta) e não diz "Venceu há N dias".
    expect(texto).toContain("Em andamento · 1");
    expect(texto.split("Venceu há").length - 1).toBe(1);
    expect(texto).toContain("Fornecedor de camisetas (1/2)");
    expect(texto.split("1/2").length - 1).toBe(1);
    expect(texto).toContain("Estorno em andamento");
    expect(rpcFalso).toHaveBeenCalledWith("fin_previstos", { p_tipo: "saida" });
    // Só o manual tem "Dar baixa".
    const baixas = [...hospedeiro.querySelectorAll("button")].filter(
      (b) => normalizar(b.textContent).trim() === "Dar baixa",
    );
    expect(baixas).toHaveLength(1);

    await clicar(baixas.at(0) as HTMLButtonElement);
    const baixa = folha() as HTMLElement;
    expect(normalizar(baixa.textContent)).toContain("Registrar pagamento");

    const data = document.getElementById("fin-baixa-data") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(data, "2026-09-20");
      data.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // A conta é a lista de escolha do painel: tocar no campo e na opção.
    await act(async () =>
      escolherNaLista("fin-baixa-conta", CONTA_CAIXA_DA_LOJA),
    );
    expect(valorDaLista("fin-baixa-conta")).toBe(CONTA_CAIXA_DA_LOJA);
    // Escolher a conta fecha só a lista: a folha da baixa continua aberta.
    expect(folha()).toBe(baixa);
    await clicar(botaoEm(baixa, "Confirmar baixa"));

    expect(rpcFalso).toHaveBeenCalledWith("fin_lancamento_baixar", {
      p_id: "p1",
      p_data: "2026-09-20",
      p_conta_id: CONTA_CAIXA_DA_LOJA,
    });
    expect(folha()).toBeNull();
  });

  // Resposta que a tela espera: a gravação "no ar" até o teste soltar.
  function gravacaoNoAr(nome: string) {
    let soltar!: (resposta: { data: unknown; error: unknown }) => void;
    const promessa = new Promise<{ data: unknown; error: unknown }>(
      (resolve) => {
        soltar = resolve;
      },
    );
    const original = rpcFalso.getMockImplementation();
    rpcFalso.mockImplementation(async (chamada: string, args?: unknown) => {
      if (chamada === nome) return promessa;
      return original?.(chamada, args as Record<string, unknown>);
    });
    return soltar;
  }

  async function tentarFechar(painel: HTMLElement) {
    await act(async () => {
      painel.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await esperar();
  }

  it("a baixa não fecha enquanto grava e a falha aparece na própria folha", async () => {
    await irPara("Pagar e receber");
    const baixas = [...hospedeiro.querySelectorAll("button")].filter(
      (b) => normalizar(b.textContent).trim() === "Dar baixa",
    );
    await clicar(baixas.at(0) as HTMLButtonElement);
    const baixa = folha() as HTMLElement;
    const soltar = gravacaoNoAr("fin_lancamento_baixar");
    await clicar(botaoEm(baixa, "Confirmar baixa"));

    const x = baixa.querySelector<HTMLButtonElement>('[aria-label="Fechar"]');
    expect(x?.disabled).toBe(true);
    await tentarFechar(baixa);
    expect(folha()).toBe(baixa);

    await act(async () =>
      soltar({ data: null, error: { message: "Failed to fetch" } }),
    );
    await esperar();
    expect(folha()).toBe(baixa);
    expect(x?.disabled).toBe(false);
    expect(normalizar(baixa.textContent)).toMatch(/internet|conex|tente/i);

    // Depois da falha a folha volta a obedecer: a tela avisou que o envio
    // acabou, e o X (e o Esc) fecham de verdade. O botão ter voltado a funcionar
    // não basta: o trinco do envio mora na tela, e se ele ficar armado o X
    // clica e nada acontece.
    await tentarFechar(baixa);
    expect(folha()).toBeNull();
  });

  it("depois da falha da baixa, o X também fecha a folha", async () => {
    await irPara("Pagar e receber");
    const baixas = [...hospedeiro.querySelectorAll("button")].filter(
      (b) => normalizar(b.textContent).trim() === "Dar baixa",
    );
    await clicar(baixas.at(0) as HTMLButtonElement);
    const baixa = folha() as HTMLElement;
    const soltar = gravacaoNoAr("fin_lancamento_baixar");
    await clicar(botaoEm(baixa, "Confirmar baixa"));
    await act(async () =>
      soltar({ data: null, error: { message: "Failed to fetch" } }),
    );
    await esperar();
    expect(folha()).toBe(baixa);

    await clicar(
      baixa.querySelector<HTMLButtonElement>(
        '[aria-label="Fechar"]',
      ) as HTMLButtonElement,
    );
    expect(folha()).toBeNull();
  });

  it("o cancelamento não fecha enquanto grava e a falha aparece na própria janela", async () => {
    await irPara("Extrato");
    await clicar(botaoEm(hospedeiro, /^Internet de setembro/));
    await clicar(botaoEm(folha() as HTMLElement, "Cancelar lançamento"));
    const dialogo = document.querySelector(
      '[role="alertdialog"]',
    ) as HTMLElement;
    const campo = document.getElementById(
      "fin-cancelar-motivo",
    ) as HTMLTextAreaElement;
    await act(async () => {
      campo.focus();
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set?.call(campo, "lançado em dobro");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    const soltar = gravacaoNoAr("fin_lancamento_cancelar");
    await clicar(botaoEm(dialogo, "Cancelar lançamento"));

    expect(botaoEm(dialogo, "Manter").disabled).toBe(true);
    await tentarFechar(dialogo);
    await clicar(botaoEm(dialogo, "Manter"));
    expect(document.querySelector('[role="alertdialog"]')).toBe(dialogo);

    await act(async () =>
      soltar({ data: null, error: { message: "Failed to fetch" } }),
    );
    await esperar();
    expect(document.querySelector('[role="alertdialog"]')).toBe(dialogo);
    expect(botaoEm(dialogo, "Manter").disabled).toBe(false);
    expect(normalizar(dialogo.textContent)).toMatch(/internet|conex|tente/i);
  });
});
