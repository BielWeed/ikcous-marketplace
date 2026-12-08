// @vitest-environment jsdom
//
// O PIX pago depois que o pedido venceu sozinho (`pago_apos_expirar`): a
// varredura cancela sem gravar histórico com autor, então a fonte de
// cancelamentos do sino nunca o via e o dinheiro ficava parado sem aviso.
// Aqui a fonte nova do hook: o pedido aparece na lista e conta na bolinha;
// quando a devolução sai (vira `estornado`) a leitura deixa de trazê-lo; e o
// cancelamento da cliente (histórico com autor) do mesmo pedido não duplica.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CLIENTE = "c1111111-1111-4111-8111-111111111111";
const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";

const {
  pagosDepois,
  ledger,
  saldoDoServidor,
  historico,
  consultasDePagosDepois,
  loadProductsFalso,
} = vi.hoisted(() => ({
  // As linhas do banco: o dublê só as devolve à consulta que pede
  // `status = cancelled` E `payment_status = pago_apos_expirar`.
  pagosDepois: { linhas: [] as Array<Record<string, unknown>> },
  // `order_refunds`: o que o Mercado Pago está devolvendo (ou já devolveu).
  ledger: {
    linhas: [] as Array<Record<string, unknown>>,
    erro: null as unknown,
  },
  // `pedido_reembolsos_e_saldo` (LOTE-753c): o veredito do servidor por
  // pedido. `null` = o padrão (as linhas do ledger, nada em dúvida).
  saldoDoServidor: { resposta: null as unknown },
  historico: { resposta: { data: [], error: null } as unknown },
  consultasDePagosDepois: [] as Array<Array<[string, ...unknown[]]>>,
  loadProductsFalso: vi.fn(),
}));

function construir(tabela: string) {
  const b: Record<string, unknown> = {};
  const chamadas: Array<[string, ...unknown[]]> = [];
  for (const nome of [
    "select",
    "eq",
    "in",
    "or",
    "is",
    "not",
    "gte",
    "order",
    "limit",
    "range",
  ]) {
    // eslint-disable-next-line security/detect-object-injection -- chave de uma lista fixa de métodos do dublê
    b[nome] = vi.fn((...args: unknown[]) => {
      chamadas.push([nome, ...args]);
      return b;
    });
  }
  const pedeOsPagosDepois = () =>
    chamadas.some(
      (c) => c[0] === "eq" && c[1] === "status" && c[2] === "cancelled",
    ) &&
    chamadas.some(
      (c) =>
        c[0] === "eq" &&
        c[1] === "payment_status" &&
        c[2] === "pago_apos_expirar",
    );
  b.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }));
  // biome-ignore lint/suspicious/noThenProperty: dubla o query builder thenable do Supabase
  b.then = (resolve: unknown, reject?: unknown) => {
    if (tabela === "marketplace_orders" && pedeOsPagosDepois()) {
      consultasDePagosDepois.push(chamadas);
    }
    return Promise.resolve(
      tabela === "marketplace_order_history"
        ? historico.resposta
        : tabela === "order_refunds"
          ? { data: ledger.linhas, error: ledger.erro }
          : tabela === "profiles"
            ? { data: [], error: null }
            : tabela === "marketplace_orders" && pedeOsPagosDepois()
              ? {
                  data: pagosDepois.linhas,
                  count: pagosDepois.linhas.length,
                  error: null,
                }
              : { data: [], count: 0, error: null },
    ).then(resolve as never, reject as never);
  };
  return b;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => construir(tabela)),
    rpc: vi.fn((nome: string) =>
      Promise.resolve(
        nome === "admin_devolucoes_listar"
          ? {
              data: { total: 0, contagem: { solicitada: 0 }, itens: [] },
              error: null,
            }
          : nome === "pedido_reembolsos_e_saldo"
            ? (saldoDoServidor.resposta ?? {
                data: saldo(ledger.linhas.map((linha) => linhaJulgada(linha))),
                error: null,
              })
            : nome === "admin_desistencias_listar"
              ? { data: { total: 0, itens: [] }, error: null }
              : { data: { total_count: 0 }, error: null },
      ),
    ),
  },
}));
// A linha como `pedido_reembolsos_e_saldo` a devolve (veredito do servidor).
function linhaJulgada(
  linha: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    id: linha.id ?? "linha-sem-id",
    status: linha.status,
    amount: linha.amount,
    pode_ter_saido: false,
    por_fora_liberado_em: null,
    por_fora_apos_espera_liberado: false,
    substituida_por_manual: false,
    eh_pix: true,
    ...extra,
  };
}

function saldo(linhas: Array<Record<string, unknown>>, emDuvida = 0) {
  return {
    total: 100,
    valor_estornado: 0,
    em_voo: 0,
    em_duvida: emDuvida,
    manual: 0,
    disponivel: 0,
    reservado_por_fora: 0,
    linhas,
  };
}

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: loadProductsFalso }),
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Leitura {
  avisos: Array<{ id: string; tipo: string; titulo: string; detalhe: string }>;
  quantidadeNoCracha: number;
  fontesComFalha: string[];
  recarregar: () => void;
}

const raizes: Array<{ unmount: () => void }> = [];

async function montar() {
  const { useAvisosDoLojista } = await import("@/hooks/useAvisosDoLojista");
  const leituras: Leitura[] = [];
  function Sonda() {
    leituras.push(useAvisosDoLojista() as unknown as Leitura);
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  raizes.push(root);
  await act(async () => {
    root.render(createElement(Sonda));
  });
  await act(async () => {});
  return () => leituras[leituras.length - 1];
}

const PAGO_DEPOIS = {
  id: PEDIDO,
  customer_name: "Maria Silva",
  total: 149.9,
  paid_at: "2026-11-28T15:00:00.000Z",
  updated_at: "2026-11-28T15:00:01.000Z",
  status: "cancelled",
  payment_status: "pago_apos_expirar",
  valor_estornado: 0,
};

beforeEach(() => {
  pagosDepois.linhas = [];
  ledger.linhas = [];
  ledger.erro = null;
  saldoDoServidor.resposta = null;
  consultasDePagosDepois.length = 0;
  historico.resposta = { data: [], error: null };
  loadProductsFalso.mockImplementation(() =>
    Promise.resolve({ products: [], total: 0 }),
  );
});

afterEach(() => {
  for (const raiz of raizes.splice(0)) {
    act(() => raiz.unmount());
  }
  document.body.innerHTML = "";
});

describe("useAvisosDoLojista — pagamento que chegou depois do cancelamento", () => {
  it("o PIX pago depois do vencimento aparece na lista e conta na bolinha", async () => {
    pagosDepois.linhas = [PAGO_DEPOIS];
    const ultima = await montar();

    expect(ultima().fontesComFalha).toEqual([]);
    expect(ultima().avisos).toEqual([
      expect.objectContaining({
        id: `pago_depois:${PEDIDO}`,
        tipo: "pago_depois",
        titulo: "Pedido #4F5A6B de Maria Silva pago depois de cancelado",
      }),
    ]);
    expect(ultima().quantidadeNoCracha).toBe(1);
    // O banco filtra; a consulta pede os mais antigos primeiro, com teto.
    expect(consultasDePagosDepois[0]).toContainEqual(["limit", 100]);
  });

  it("devolvido (vira estornado): o pedido sai da leitura e o aviso some", async () => {
    pagosDepois.linhas = [PAGO_DEPOIS];
    const ultima = await montar();
    expect(ultima().quantidadeNoCracha).toBe(1);

    // A devolução saiu: o banco não devolve mais o pedido nesta consulta.
    pagosDepois.linhas = [];
    await act(async () => {
      ultima().recarregar();
    });
    await act(async () => {});

    expect(ultima().avisos).toEqual([]);
    expect(ultima().quantidadeNoCracha).toBe(0);
  });

  it("linha que não é mais pago_apos_expirar não vira aviso, mesmo se o banco a devolver", async () => {
    pagosDepois.linhas = [{ ...PAGO_DEPOIS, payment_status: "estornado" }];
    const ultima = await montar();

    expect(ultima().avisos).toEqual([]);
    expect(ultima().quantidadeNoCracha).toBe(0);
  });

  it("a cliente que cancelou e pagou depois (histórico com autor) não ganha dois avisos", async () => {
    pagosDepois.linhas = [PAGO_DEPOIS];
    historico.resposta = {
      data: [
        {
          id: "h1",
          order_id: PEDIDO,
          old_status: "pending",
          created_by: CLIENTE,
          created_at: new Date().toISOString(),
          marketplace_orders: {
            id: PEDIDO,
            user_id: CLIENTE,
            customer_name: "Maria Silva",
            total: 149.9,
            payment_status: "pago_apos_expirar",
            status: "cancelled",
            cancelled_after_shipping: false,
          },
        },
      ],
      count: 1,
      error: null,
    };
    const ultima = await montar();

    expect(ultima().avisos.map((a) => a.id)).toEqual([`pago_depois:${PEDIDO}`]);
    expect(ultima().quantidadeNoCracha).toBe(1);
  });

  it("a fonte que cai entra em fontesComFalha, sem derrubar a tela", async () => {
    const { supabase } = await import("@/lib/supabase");
    const original = vi.mocked(supabase.from).getMockImplementation();
    vi.mocked(supabase.from).mockImplementation(((tabela: string) => {
      const b = construir(tabela) as Record<string, unknown>;
      if (tabela !== "marketplace_orders") return b;
      const eq = b.eq as (...a: unknown[]) => unknown;
      b.eq = vi.fn((coluna: string, valor: unknown) => {
        if (coluna === "payment_status" && valor === "pago_apos_expirar") {
          throw new Error("rede caiu");
        }
        return eq(coluna, valor);
      });
      return b;
    }) as never);
    try {
      const ultima = await montar();
      expect(ultima().fontesComFalha).toEqual(["pago_depois"]);
    } finally {
      vi.mocked(supabase.from).mockImplementation(original as never);
    }
  });

  // Revisão de 29/11/2026: o sino mandava devolver o TOTAL. Devolução parcial
  // mantém `pago_apos_expirar` (`concluir_estorno` só grava `estornado` quando
  // o acumulado chega ao total), e a ficha diz "Devolver R$ 60,00".
  it("pedido de R$ 100 com R$ 40 já devolvidos: o sino pede R$ 60, não R$ 100", async () => {
    pagosDepois.linhas = [{ ...PAGO_DEPOIS, total: 100, valor_estornado: 40 }];
    const ultima = await montar();

    const [aviso] = ultima().avisos;
    expect(aviso.detalhe).toMatch(/^Falta devolver R\$\s60,00 de R\$\s100,00/);
    expect(ultima().quantidadeNoCracha).toBe(1);
    // A consulta traz o que já foi devolvido.
    expect(
      consultasDePagosDepois[0].find((c) => c[0] === "select")?.[1],
    ).toContain("valor_estornado");
  });

  it("tudo já devolvido (ainda pago_apos_expirar): não aparece nem conta", async () => {
    pagosDepois.linhas = [{ ...PAGO_DEPOIS, total: 100, valor_estornado: 100 }];
    const ultima = await montar();

    expect(ultima().avisos).toEqual([]);
    expect(ultima().quantidadeNoCracha).toBe(0);
  });

  it("devolução em andamento no Mercado Pago: diz 'em andamento' e NÃO manda devolver", async () => {
    pagosDepois.linhas = [{ ...PAGO_DEPOIS, total: 100 }];
    ledger.linhas = [
      {
        order_id: PEDIDO,
        amount: 100,
        status: "solicitado",
        solicitado_por: "admin",
        tentativas: 0,
      },
    ];
    const ultima = await montar();

    const [aviso] = ultima().avisos;
    expect(aviso.detalhe).toContain("Devolução em andamento");
    expect(aviso.detalhe).not.toMatch(/devolva (o dinheiro|só)/);
    // Nada a fazer agora: a bolinha não conta (a mesma regra da lista).
    expect(ultima().quantidadeNoCracha).toBe(0);
  });

  it("a leitura do que está em curso falhou: não manda devolver, manda abrir o pedido", async () => {
    pagosDepois.linhas = [{ ...PAGO_DEPOIS, total: 100 }];
    ledger.erro = { message: "rede caiu" };
    const ultima = await montar();

    const [aviso] = ultima().avisos;
    expect(aviso.detalhe).toContain("Não deu para conferir");
    expect(aviso.detalhe).not.toMatch(/devolva (o dinheiro|só)/);
    expect(ultima().quantidadeNoCracha).toBe(1);
    expect(ultima().fontesComFalha).toEqual([]);
  });
});

// LOTE-753c (revisão Opus, 29/11/2026): a ficha mostra o `disponivel` do
// servidor (`pedido__saldo_a_estornar`, 20261241000000), que desconta a linha
// parada que PODE ter saído e o "por fora" parcial. O sino lia só as linhas
// em curso e concluídas: "R$ 100,00 — devolva" com a ficha dizendo R$ 60 —
// a lojista pagava R$ 40 a mais. Em dúvida: pede ato, SEM valor.
describe("useAvisosDoLojista — devolução que pode já ter saído (LOTE-753c)", () => {
  const PEDIDO_DE_100 = { ...PAGO_DEPOIS, total: 100 };

  function esperaEmDuvida(ultima: () => Leitura) {
    const [aviso] = ultima().avisos;
    expect(aviso.detalhe).toMatch(/abra o pedido/i);
    expect(aviso.detalhe).not.toMatch(/R\$/);
    expect(aviso.detalhe).not.toMatch(/devolva/i);
    expect(ultima().quantidadeNoCracha).toBe(1);
    expect(ultima().fontesComFalha).toEqual([]);
  }

  it("(a) linha FALHOU que pode ter saído: nada de 'R$ 100,00 — devolva'", async () => {
    pagosDepois.linhas = [PEDIDO_DE_100];
    const falhou = {
      id: "r-a",
      order_id: PEDIDO,
      amount: 40,
      status: "falhou",
    };
    ledger.linhas = [falhou];
    saldoDoServidor.resposta = {
      data: saldo([linhaJulgada(falhou, { pode_ter_saido: true })], 40),
      error: null,
    };
    const ultima = await montar();
    esperaEmDuvida(ultima);
  });

  it("(b) linha RECUSADA depois de envio autorizado: abre o pedido", async () => {
    pagosDepois.linhas = [PEDIDO_DE_100];
    const recusado = {
      id: "r-b",
      order_id: PEDIDO,
      amount: 40,
      status: "recusado",
    };
    ledger.linhas = [recusado];
    saldoDoServidor.resposta = {
      data: saldo([linhaJulgada(recusado, { pode_ter_saido: true })], 40),
      error: null,
    };
    const ultima = await montar();
    esperaEmDuvida(ultima);
  });

  it("(c) devolvido POR FORA em parte (linha concluída depois pelo MP): abre o pedido", async () => {
    pagosDepois.linhas = [{ ...PEDIDO_DE_100, valor_estornado: 40 }];
    const concluida = {
      id: "r-c",
      order_id: PEDIDO,
      amount: 40,
      status: "concluido",
      solicitado_por: "admin",
    };
    ledger.linhas = [concluida];
    saldoDoServidor.resposta = {
      data: saldo([
        linhaJulgada(concluida, {
          pode_ter_saido: true,
          por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
        }),
      ]),
      error: null,
    };
    const ultima = await montar();
    esperaEmDuvida(ultima);
  });

  it("(d) linha FALHOU e depois devolvida por fora em parte: abre o pedido", async () => {
    pagosDepois.linhas = [PEDIDO_DE_100];
    const falhou = {
      id: "r-d",
      order_id: PEDIDO,
      amount: 40,
      status: "falhou",
    };
    ledger.linhas = [falhou];
    saldoDoServidor.resposta = {
      data: saldo([
        linhaJulgada(falhou, {
          pode_ter_saido: true,
          por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
        }),
      ]),
      error: null,
    };
    const ultima = await montar();
    esperaEmDuvida(ultima);
  });

  it("a conferência no servidor falhou: lado seguro, abre o pedido", async () => {
    pagosDepois.linhas = [PEDIDO_DE_100];
    ledger.linhas = [
      { id: "r-e", order_id: PEDIDO, amount: 40, status: "falhou" },
    ];
    saldoDoServidor.resposta = { data: null, error: { message: "caiu" } };
    const ultima = await montar();
    esperaEmDuvida(ultima);
  });

  it("controle: parcial pelo Mercado Pago (concluída, sem dúvida) continua 'Falta devolver R$ 60,00'", async () => {
    pagosDepois.linhas = [{ ...PEDIDO_DE_100, valor_estornado: 40 }];
    ledger.linhas = [
      {
        id: "r-ok",
        order_id: PEDIDO,
        amount: 40,
        status: "concluido",
        solicitado_por: "admin",
      },
    ];
    const ultima = await montar();

    const [aviso] = ultima().avisos;
    expect(aviso.detalhe).toMatch(/^Falta devolver R\$\s60,00 de R\$\s100,00/);
    expect(ultima().quantidadeNoCracha).toBe(1);
  });
});
