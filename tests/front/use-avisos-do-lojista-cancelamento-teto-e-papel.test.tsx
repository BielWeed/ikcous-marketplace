// @vitest-environment jsdom
//
// Duas regras da fonte "cliente cancelou" do sino do lojista que nenhum teste
// prendia (apanhadas por mutacao):
//
// 1. O TETO: a consulta do historico pede os 100 cancelamentos MAIS NOVOS
//    (`order created_at desc` + `limit 100`). Os testes de lista cortada
//    entregam 100 linhas ao hook, mas nenhum conferia o numero que o hook PEDE
//    ao banco: mudar o teto para 99 (ou tirar a ordem) passava em tudo, e o
//    cancelamento mais antigo de um pedido pago sumia sem aviso nenhum.
// 2. QUEM E EXCLUIDO: so quem o `profiles` diz que e `admin`. Autor com papel
//    `customer` ou com perfil sem papel (null) e cancelamento do CLIENTE e
//    aparece. Trocar "e admin" por "nao e customer" escondia o pedido pago
//    cancelado por uma conta sem papel preenchido.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CLIENTE = "c1111111-1111-4111-8111-111111111111";
const SEM_PAPEL = "c2222222-2222-4222-8222-222222222222";
const ADMIN = "a1111111-1111-4111-8111-111111111111";

const {
  historico,
  perfis,
  eventosDeEnvio,
  chamadasDoHistorico,
  chamadasDosEventos,
  loadProductsFalso,
} = vi.hoisted(() => ({
  historico: { resposta: { data: [], error: null } as unknown },
  perfis: { resposta: { data: [], error: null } as unknown },
  eventosDeEnvio: { resposta: { data: [], error: null } as unknown },
  chamadasDoHistorico: [] as Array<[string, ...unknown[]]>,
  chamadasDosEventos: [] as Array<[string, ...unknown[]]>,
  loadProductsFalso: vi.fn(),
}));

function construir(tabela: string) {
  const b: Record<string, unknown> = {};
  const registra = (nome: string) =>
    vi.fn((...args: unknown[]) => {
      if (tabela === "marketplace_order_history") {
        chamadasDoHistorico.push([nome, ...args]);
      }
      if (tabela === "order_shipping_events") {
        chamadasDosEventos.push([nome, ...args]);
      }
      return b;
    });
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
    "contains",
  ]) {
    // eslint-disable-next-line security/detect-object-injection -- chave de uma lista fixa de métodos do dublê
    b[nome] = registra(nome);
  }
  b.maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }));
  // biome-ignore lint/suspicious/noThenProperty: dubla o query builder thenable do Supabase
  b.then = (resolve: unknown, reject?: unknown) =>
    Promise.resolve(
      tabela === "marketplace_order_history"
        ? historico.resposta
        : tabela === "profiles"
          ? perfis.resposta
          : tabela === "order_shipping_events"
            ? eventosDeEnvio.resposta
            : { data: [], count: 0, error: null },
    ).then(resolve as never, reject as never);
  return b;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => construir(tabela)),
    rpc: vi.fn((nome: string) => {
      if (nome === "admin_desistencias_listar") {
        return Promise.resolve({ data: { total: 0, itens: [] }, error: null });
      }
      return Promise.resolve(
        nome === "admin_devolucoes_listar"
          ? {
              data: { total: 0, contagem: { solicitada: 0 }, itens: [] },
              error: null,
            }
          : { data: { total_count: 0 }, error: null },
      );
    }),
  },
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: loadProductsFalso }),
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface Leitura {
  avisos: Array<{ tipo: string; detalhe?: string }>;
  fontesComFalha: string[];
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

function cancelamento(indice: number, autor: string) {
  const pedido = `3f2a1b8c-4d5e-4f60-9a7b-${String(indice).padStart(12, "0")}`;
  return {
    id: `h${indice}`,
    order_id: pedido,
    old_status: "pending",
    created_by: autor,
    created_at: "2026-11-24T11:00:00.000Z",
    marketplace_orders: {
      id: pedido,
      // Quem cancela e o DONO do pedido (a selecao exige created_by = user_id).
      user_id: autor,
      customer_name: "Maria Silva",
      total: 149.9,
      payment_status: "pago",
      status: "cancelled",
      cancelled_after_shipping: false,
    },
  };
}

beforeEach(() => {
  chamadasDoHistorico.length = 0;
  chamadasDosEventos.length = 0;
  historico.resposta = { data: [], error: null };
  perfis.resposta = { data: [], error: null };
  eventosDeEnvio.resposta = { data: [], error: null };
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

describe("useAvisosDoLojista — cancelamento do cliente: teto e quem e excluido", () => {
  it("pede ao banco os 100 cancelamentos MAIS NOVOS (ordem created_at desc, teto 100)", async () => {
    await montar();

    expect(chamadasDoHistorico).toContainEqual([
      "order",
      "created_at",
      { ascending: false },
    ]);
    const limite = chamadasDoHistorico.find((c) => c[0] === "limit");
    expect(limite?.[1]).toBe(100);
  });

  // 27/11/2026: a janela de 24 h e contada no banco a partir de um `desde` que
  // o APARELHO calcula. Com o relogio da lojista 3 h adiantado, o `desde`
  // ficava 3 h no futuro e os cancelamentos de pedido pago feitos entre 21 h e
  // 24 h atras sumiam do sino. A resposta nao traz a hora do servidor, entao a
  // leitura pede 12 h a mais: um relogio adiantado ate 12 h nao esconde nada.
  it.each([
    ["certo", 0],
    ["3 h adiantado", 3],
    ["12 h adiantado", 12],
  ])(
    "relogio %s: o cancelamento de 23 h 59 atras (hora real) continua na leitura",
    async (_nome, adiantadoHoras) => {
      const HORA = 3600 * 1000;
      const agoraReal = Date.parse("2026-11-27T15:00:00.000Z");
      const cancelouHa23h59 = agoraReal - 24 * HORA + 60 * 1000;
      try {
        vi.setSystemTime(agoraReal + adiantadoHoras * HORA);
        await montar();
      } finally {
        vi.useRealTimers();
      }

      const gte = chamadasDoHistorico.find((c) => c[0] === "gte");
      expect(gte?.[1]).toBe("created_at");
      expect(Date.parse(String(gte?.[2]))).toBeLessThanOrEqual(cancelouHa23h59);
    },
  );

  it("a folga e de 12 h, nao uma leitura sem fim: o desde e agora - 36 h", async () => {
    const agora = Date.parse("2026-11-27T15:00:00.000Z");
    try {
      vi.setSystemTime(agora);
      await montar();
    } finally {
      vi.useRealTimers();
    }
    const gte = chamadasDoHistorico.find((c) => c[0] === "gte");
    expect(gte?.[2]).toBe(new Date(agora - 36 * 3600 * 1000).toISOString());
  });

  // 27/11/2026: o aviso fala da etiqueta ja paga (`etiquetaPaga`) so se a
  // leitura trouxer a coluna; sem ela o pedido chega sem etiqueta e o aviso
  // volta a dizer so "o reembolso e automatico".
  it("pede o shipping_label_id do pedido embutido (o aviso da etiqueta paga depende dele)", async () => {
    await montar();

    const selecao = chamadasDoHistorico.find((c) => c[0] === "select");
    expect(String(selecao?.[1])).toMatch(
      /marketplace_orders\([^)]*\bshipping_label_id\b/,
    );
  });

  it("so o papel admin e excluido: cliente e perfil SEM papel continuam virando aviso", async () => {
    historico.resposta = {
      data: [
        cancelamento(1, CLIENTE),
        cancelamento(2, SEM_PAPEL),
        cancelamento(3, ADMIN),
      ],
      count: 3,
      error: null,
    };
    perfis.resposta = {
      data: [
        { id: CLIENTE, role: "customer" },
        { id: SEM_PAPEL, role: null },
        { id: ADMIN, role: "admin" },
      ],
      error: null,
    };

    const atual = await montar();

    expect(atual().fontesComFalha).toEqual([]);
    // Dois avisos de cancelamento (o do cliente e o do perfil sem papel); o do
    // admin nao vira aviso.
    expect(
      atual().avisos.filter((a) => a.tipo === "cancelamento"),
    ).toHaveLength(2);
  });
});

// 27/11/2026: `shipping_label_id` nunca e apagado. A etiqueta que o historico
// de envio ja viu CANCELADA no Melhor Envio nao pode mais pedir "cancele a
// etiqueta para recuperar o valor": o valor ja voltou.
describe("useAvisosDoLojista — cancelamento do cliente com etiqueta ja cancelada", () => {
  const FRASE = "cancele a etiqueta no Melhor Envio";
  function comEtiqueta(shipping_label_url: string | null = null) {
    const c = cancelamento(1, CLIENTE);
    return {
      ...c,
      old_status: "processing",
      marketplace_orders: {
        ...c.marketplace_orders,
        shipping_label_id: "label-123",
        shipping_label_url,
      },
    };
  }
  function prepararComEtiqueta(url: string | null = null) {
    historico.resposta = { data: [comEtiqueta(url)], count: 1, error: null };
    perfis.resposta = {
      data: [{ id: CLIENTE, role: "customer" }],
      error: null,
    };
  }
  const detalhe = (l: Leitura) =>
    l.avisos.find((a) => a.tipo === "cancelamento")?.detalhe ?? "";

  it("o historico de envio diz cancelada: o aviso sai SEM a frase da etiqueta", async () => {
    prepararComEtiqueta("https://exemplo.test/etiqueta");
    eventosDeEnvio.resposta = {
      data: [
        {
          order_id: comEtiqueta().order_id,
          event_type: "rastreio_consultado",
          payload: { label_id: "label-123", status_etiqueta: "canceled" },
        },
      ],
      error: null,
    };

    const atual = await montar();

    expect(atual().fontesComFalha).toEqual([]);
    expect(detalhe(atual())).toContain("o reembolso é automático");
    expect(detalhe(atual())).not.toContain(FRASE);
    expect(chamadasDosEventos).toContainEqual([
      "in",
      "order_id",
      [comEtiqueta().order_id],
    ]);
    expect(chamadasDosEventos).toContainEqual([
      "in",
      "event_type",
      ["rastreio_consultado", "etiqueta_gerada"],
    ]);
  });

  it("se o histórico falha, o link de impressão ainda confirma a compra", async () => {
    prepararComEtiqueta("https://exemplo.test/etiqueta");
    eventosDeEnvio.resposta = { data: null, error: { message: "fora do ar" } };
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});

    const atual = await montar();

    expect(atual().fontesComFalha).toEqual([]);
    expect(detalhe(atual())).toContain(FRASE);
    erro.mockRestore();
  });

  const FRASE_DE_CONFERENCIA =
    "Confira no Melhor Envio se a etiqueta deste pedido foi paga.";

  it.each(["histórico indisponível", "pedido antigo sem eventos"])(
    "estornado com %s: pede para conferir, sem afirmar que a etiqueta foi paga",
    async (cenario) => {
      prepararComEtiqueta();
      const c = comEtiqueta();
      historico.resposta = {
        data: [
          {
            ...c,
            marketplace_orders: {
              ...c.marketplace_orders,
              payment_status: "estornado",
            },
          },
        ],
        count: 1,
        error: null,
      };
      const erro = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        if (cenario === "histórico indisponível") {
          eventosDeEnvio.resposta = {
            data: null,
            error: { message: "fora do ar" },
          };
        }
        const atual = await montar();
        expect(detalhe(atual())).toContain(FRASE_DE_CONFERENCIA);
        expect(detalhe(atual())).not.toContain(FRASE);
      } finally {
        erro.mockRestore();
      }
    },
  );

  it("histórico pendurado: ao fim de 15 s mantém os dois cancelamentos, com conferência para a etiqueta", async () => {
    vi.useFakeTimers();
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      prepararComEtiqueta();
      const c = comEtiqueta();
      historico.resposta = new Promise((resolve) => {
        setTimeout(
          () =>
            resolve({
              data: [
                {
                  ...c,
                  marketplace_orders: {
                    ...c.marketplace_orders,
                    payment_status: "estornado",
                  },
                },
                cancelamento(2, CLIENTE),
              ],
              count: 2,
              error: null,
            }),
          1_000,
        );
      });
      eventosDeEnvio.resposta = new Promise(() => {});
      const atual = await montar();
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      const detalhes = atual()
        .avisos.filter((aviso) => aviso.tipo === "cancelamento")
        .map((aviso) => aviso.detalhe);
      expect(detalhes).toHaveLength(2);
      expect(detalhes).toContainEqual(
        expect.stringContaining(FRASE_DE_CONFERENCIA),
      );
      expect(detalhes).toContainEqual(
        expect.stringContaining("o reembolso é automático"),
      );
      expect(atual().fontesComFalha).not.toContain("cancelamento");
    } finally {
      vi.useRealTimers();
      erro.mockRestore();
    }
  });

  it.each([
    ["pending", "label-123", 1, FRASE_DE_CONFERENCIA],
    ["pending", "label-123", 2, FRASE_DE_CONFERENCIA],
    ["etiqueta_gerada", "label-antiga", 1, FRASE_DE_CONFERENCIA],
    ["etiqueta_gerada", "label-123", 1, FRASE],
    ["etiqueta_gerada", "label-123", 2, FRASE_DE_CONFERENCIA],
    ["canceled", "label-123", 1, ""],
  ])(
    "pedido estornado com etiqueta %s (%s), %s eventos no banco: orientação %s",
    async (status, labelId, count, orientacao) => {
      prepararComEtiqueta();
      const c = comEtiqueta();
      historico.resposta = {
        data: [
          {
            ...c,
            marketplace_orders: {
              ...c.marketplace_orders,
              payment_status: "estornado",
            },
          },
        ],
        count: 1,
        error: null,
      };
      eventosDeEnvio.resposta = {
        data: [
          {
            order_id: c.order_id,
            event_type:
              status === "etiqueta_gerada" ? status : "rastreio_consultado",
            created_at: "2026-11-20T11:00:00.000Z",
            payload: { label_id: labelId, status_etiqueta: status },
          },
        ],
        count,
        error: null,
      };

      const atual = await montar();

      if (orientacao) {
        expect(detalhe(atual())).toContain(orientacao);
      } else {
        expect(
          atual().avisos.some((aviso) => aviso.tipo === "cancelamento"),
        ).toBe(false);
      }
    },
  );

  it.each([
    [null, "label-123", true],
    ["posted", "label-antiga", true],
    ["posted", "label-123", false],
    ["delivered", "label-123", false],
    ["canceled", "label-123", false],
  ])(
    "pedido estornado, enviado e devolvido: rastreio %s (%s), precisa conferir = %s",
    async (status, labelId, precisaConferir) => {
      prepararComEtiqueta();
      const c = comEtiqueta("https://exemplo.test/etiqueta");
      historico.resposta = {
        data: [
          {
            ...c,
            old_status: "shipping",
            marketplace_orders: {
              ...c.marketplace_orders,
              payment_status: "estornado",
              returned_to_seller_at: "2026-11-24T12:00:00.000Z",
            },
          },
        ],
        count: 1,
        error: null,
      };
      const eventos = [
        ...(status
          ? [
              {
                order_id: c.order_id,
                event_type: "rastreio_consultado",
                payload: { label_id: labelId, status_etiqueta: status },
              },
            ]
          : []),
        {
          order_id: c.order_id,
          event_type: "etiqueta_gerada",
          payload: { label_id: "label-123" },
        },
      ];
      eventosDeEnvio.resposta = {
        data: eventos,
        count: eventos.length,
        error: null,
      };

      const atual = await montar();
      if (precisaConferir) {
        expect(detalhe(atual())).toContain(FRASE_DE_CONFERENCIA);
        expect(detalhe(atual())).not.toContain(FRASE);
        expect(detalhe(atual())).not.toContain("reembolso");
      } else {
        expect(
          atual().avisos.some((aviso) => aviso.tipo === "cancelamento"),
        ).toBe(false);
      }
    },
  );

  it("nenhum pedido com etiqueta: o historico de envio nem e lido", async () => {
    historico.resposta = {
      data: [cancelamento(1, CLIENTE)],
      count: 1,
      error: null,
    };
    perfis.resposta = {
      data: [{ id: CLIENTE, role: "customer" }],
      error: null,
    };

    await montar();

    expect(chamadasDosEventos).toEqual([]);
  });
});
