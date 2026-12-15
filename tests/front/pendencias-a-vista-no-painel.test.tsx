// @vitest-environment jsdom
//
// O painel não pode dizer "Tudo em dia" enquanto há pendência que pede ação:
//   1. reembolso de devolução CONCLUÍDA que o Mercado Pago não fez;
//   2. "O produto voltou" e dinheiro de pedido cancelado, sem prazo de validade;
//   3. devolução recebida (falta concluir) e coleta a fazer;
//   4. falha de leitura não é zero.
//
// O dublê do banco APLICA os filtros da consulta sobre linhas em memória: é
// assim que se prova que o que já foi resolvido sai da conta.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Linha = Record<string, any>;

const banco = vi.hoisted(() => ({
  tabelas: {} as Record<string, Array<Record<string, any>>>,
  comErro: new Set<string>(),
  selects: [] as Array<{ tabela: string; colunas: string }>,
  rpcs: new Map<string, { data: unknown; error: unknown }>(),
}));

vi.mock("@/lib/supabase", () => {
  const valor = (linha: Record<string, any>, coluna: string) =>
    coluna
      .split(".")
      .reduce((alvo: any, parte) => alvo && Reflect.get(alvo, parte), linha) ??
    null;

  const partes = (texto: string) => {
    const saida: string[] = [];
    let nivel = 0;
    let atual = "";
    for (const letra of texto) {
      if (letra === "(") nivel += 1;
      if (letra === ")") nivel -= 1;
      if (letra === "," && nivel === 0) {
        saida.push(atual);
        atual = "";
      } else atual += letra;
    }
    saida.push(atual);
    return saida;
  };

  const condicao = (linha: Record<string, any>, texto: string): boolean => {
    if (texto.startsWith("and(")) {
      return partes(texto.slice(4, -1)).every((p) => condicao(linha, p));
    }
    const [coluna, op, ...resto] = texto.split(".");
    const atual = valor(linha, coluna);
    const alvo = resto.join(".");
    if (op === "not") return !condicao(linha, `${coluna}.${alvo}`);
    if (op === "is") {
      return alvo === "null" ? atual === null : String(atual) === alvo;
    }
    if (op === "eq") return String(atual) === alvo;
    if (op === "neq") return atual !== null && String(atual) !== alvo;
    if (op === "in") {
      return alvo.slice(1, -1).split(",").includes(String(atual));
    }
    throw new Error(`operador não previsto no dublê: ${texto}`);
  };

  function consulta(tabela: string) {
    const filtros: Array<(l: Record<string, any>) => boolean> = [];
    let limite: number | null = null;
    let cabeca = false;
    let contar = false;
    const b: any = {};
    const filtrar = (f: (l: Record<string, any>) => boolean) => {
      filtros.push(f);
      return b;
    };
    b.select = (colunas = "*", opcoes?: { head?: boolean; count?: string }) => {
      cabeca = opcoes?.head === true;
      contar = Boolean(opcoes?.count);
      banco.selects.push({ tabela, colunas });
      return b;
    };
    b.eq = (c: string, v: unknown) => filtrar((l) => valor(l, c) === v);
    b.neq = (c: string, v: unknown) =>
      filtrar((l) => valor(l, c) !== null && valor(l, c) !== v);
    b.is = (c: string, v: unknown) => filtrar((l) => valor(l, c) === v);
    b.in = (c: string, v: unknown[]) => filtrar((l) => v.includes(valor(l, c)));
    b.gte = (c: string, v: string) => filtrar((l) => String(valor(l, c)) >= v);
    // `not is null` e `not eq`: nos dois, NULL não passa pelo `eq` negado.
    b.not = (c: string, op: string, v: unknown) =>
      filtrar((l) =>
        op === "is"
          ? valor(l, c) !== v
          : valor(l, c) !== null && valor(l, c) !== v,
      );
    b.or = (texto: string) =>
      filtrar((l) => partes(texto).some((p) => condicao(l, p)));
    b.order = () => b;
    b.range = () => b;
    b.abortSignal = () => b;
    b.limit = (n: number) => {
      limite = n;
      return b;
    };
    b.maybeSingle = () => Promise.resolve({ data: null, error: null });
    // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
    b.then = (ok: any, falha?: any) => {
      if (banco.comErro.has(tabela)) {
        return Promise.resolve({
          data: null,
          count: null,
          error: { message: "caiu" },
        }).then(ok, falha);
      }
      const linhas: Array<Record<string, any>> =
        Reflect.get(banco.tabelas, tabela) ?? [];
      const todas = linhas.filter((l) => filtros.every((f) => f(l)));
      return Promise.resolve({
        data: cabeca ? null : todas.slice(0, limite ?? todas.length),
        count: contar ? todas.length : null,
        error: null,
      }).then(ok, falha);
    };
    return b;
  }

  return {
    supabase: {
      from: (tabela: string) => consulta(tabela),
      rpc: (nome: string) =>
        Promise.resolve(
          banco.rpcs.get(nome) ?? { data: { total_count: 0 }, error: null },
        ),
      channel: () => {
        const canal: any = {};
        canal.on = () => canal;
        canal.subscribe = () => canal;
        return canal;
      },
      removeChannel: () => {},
    },
  };
});

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "adm-1" },
    session: { user: { id: "adm-1" } },
    isAdmin: true,
  }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));
const { loadProducts } = vi.hoisted(() => ({ loadProducts: vi.fn() }));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const DEVOLUCAO = "d1111111-1111-4111-8111-111111111111";
const ANTIGO = "2026-10-01T12:00:00.000Z";

function devolucao(extra: Linha = {}): Linha {
  return {
    id: DEVOLUCAO,
    protocolo: "DEV-77",
    order_id: PEDIDO,
    status: "concluida",
    resolucao_final: "reembolso",
    reembolso_manual: false,
    refund_id: "r1",
    valor_reembolso: 40,
    metodo_retorno: "envio_proprio",
    concluida_em: ANTIGO,
    recebida_em: ANTIGO,
    aprovada_em: ANTIGO,
    order_refunds: { status: "falhou" },
    marketplace_orders: { customer_name: "Ana", payment_status: "pago" },
    ...extra,
  };
}

function pedido(extra: Linha = {}): Linha {
  return {
    id: PEDIDO,
    customer_name: "Ana Costa",
    total: 100,
    valor_estornado: 0,
    status: "cancelled",
    payment_status: null,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    paid_at: null,
    updated_at: ANTIGO,
    pickup_address: null,
    devolucoes: [],
    ...extra,
  };
}

const PAINEL_RPC = {
  hoje: {
    receita: 350,
    online: 200,
    presencial: 150,
    pedidos: 4,
    receita_semana_passada: 280,
  },
  mes: {
    receita: 12345.67,
    receita_mes_anterior: 10000,
    pedidos: 80,
    ticket_medio: 154.32,
    lucro_estimado: 4321.09,
  },
  saldo_total: 8765.43,
  a_receber_7d: 0,
  a_pagar_7d: 0,
  contas_vencidas: 0,
  pendencias: {
    pedidos_para_preparar: 0,
    devolucoes_abertas: 0,
    caixa_aberto: false,
    estoque_baixo: 0,
  },
  serie_14d: [{ dia: "2026-12-13", receita: 350 }],
};

const texto = (el: Element | null) =>
  (el?.textContent ?? "").replace(/\u00a0/g, " ");

async function esperarAte(condicao: () => boolean, timeoutMs = 3000) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(
        `esperarAte: não aconteceu em ${timeoutMs}ms — corpo: ${texto(document.body).slice(0, 600)}`,
      );
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

let tela: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  vi.resetModules();
  banco.tabelas = {};
  banco.comErro = new Set();
  banco.selects = [];
  banco.rpcs = new Map([
    ["painel_inicio", { data: PAINEL_RPC, error: null }],
    [
      "admin_devolucoes_listar",
      {
        data: { total: 0, itens: [], contagem: { solicitada: 0 } },
        error: null,
      },
    ],
    [
      "admin_desistencias_listar",
      { data: { total: 0, itens: [] }, error: null },
    ],
  ]);
  loadProducts.mockResolvedValue({ products: [], total: 0 });
  localStorage.clear();
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      postMessage() {}
      close() {}
      addEventListener() {}
      removeEventListener() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  localStorage.clear();
});

/** Renderiza o hook e devolve a leitura sempre atual dele. */
async function montarHook<R>(usar: () => R): Promise<() => R> {
  const leituras: R[] = [];
  function Sonda({ aoLer }: { readonly aoLer: (valor: R) => void }) {
    aoLer(usar());
    return null;
  }
  await act(async () => {
    raiz.render(<Sonda aoLer={(valor) => leituras.push(valor)} />);
  });
  return () => leituras[leituras.length - 1];
}

async function lerAvisos() {
  const { useAvisosDoLojista } = await import("@/hooks/useAvisosDoLojista");
  const atual = await montarHook(useAvisosDoLojista);
  await esperarAte(() => !atual().carregando);
  return atual();
}

/** O sino aceso (`true`) ou apagado, depois de a conferência terminar. */
async function lerSino() {
  const { AdminLayout } = await import("@/components/layouts/AdminLayout");
  await act(async () => {
    raiz.render(
      <AdminLayout currentView="admin-dashboard" onNavigate={vi.fn()}>
        <div />
      </AdminLayout>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
  });
  const sino = tela.querySelector('header button[aria-label^="Notificações"]');
  expect(sino?.getAttribute("title")).not.toBe("Falha ao conferir avisos");
  return (
    sino?.getAttribute("aria-label") === "Notificações, há avisos para conferir"
  );
}

async function abrirInicio(onNavigate = vi.fn()) {
  const { AdminDashboardView } = await import(
    "@/views/admin/AdminDashboardView"
  );
  await act(async () => {
    raiz.render(<AdminDashboardView active={true} onNavigate={onNavigate} />);
  });
  await esperarAte(() => texto(tela).includes("R$ 12.345,67"));
  const paraFazer = () =>
    tela.querySelector<HTMLElement>(
      '[aria-labelledby="inicio-para-fazer-titulo"]',
    )!;
  const tocar = (trecho: string) => {
    const botao = Array.from(paraFazer().querySelectorAll("button")).find((b) =>
      texto(b).includes(trecho),
    );
    expect(botao, `linha com "${trecho}"`).toBeTruthy();
    act(() => botao!.click());
  };
  return { paraFazer, tocar };
}

describe("reembolso de devolução concluída que não saiu", () => {
  it("aparece em Avisos, abrindo a ficha da devolução", async () => {
    banco.tabelas.devolucoes = [devolucao()];
    const { avisos, fontesComFalha } = await lerAvisos();
    expect(fontesComFalha).toEqual([]);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      tipo: "devolucao",
      titulo: "Confira o reembolso da devolução DEV-77",
      destino: { view: "admin-devolucoes", id: DEVOLUCAO },
      contaNoCracha: true,
    });
  });

  it("acende o sino", async () => {
    banco.tabelas.devolucoes = [
      devolucao({ order_refunds: { status: "recusado" } }),
    ];
    expect(await lerSino()).toBe(true);
  });

  it("ganha linha no Para fazer e leva à ficha", async () => {
    banco.tabelas.devolucoes = [devolucao()];
    const onNavigate = vi.fn();
    const { paraFazer, tocar } = await abrirInicio(onNavigate);
    expect(texto(paraFazer())).not.toContain("Tudo em dia");
    tocar("1 reembolso de devolução não concluído");
    expect(onNavigate).toHaveBeenCalledWith("admin-devolucoes", DEVOLUCAO);
  });

  it.each([
    [
      "nova tentativa em andamento",
      { order_refunds: { status: "solicitado" } },
    ],
    [
      "nova tentativa no Mercado Pago",
      { order_refunds: { status: "em_processamento" } },
    ],
    ["nova tentativa concluída", { order_refunds: { status: "concluido" } }],
    ["já devolvi por fora", { reembolso_manual: true, refund_id: null }],
    [
      "pedido já devolvido por inteiro",
      {
        marketplace_orders: {
          customer_name: "Ana",
          payment_status: "estornado",
        },
      },
    ],
  ])("resolvido (%s) não vira alarme", async (_nome, extra) => {
    banco.tabelas.devolucoes = [devolucao(extra)];
    const { avisos } = await lerAvisos();
    expect(avisos).toEqual([]);
    act(() => raiz.unmount());
    raiz = createRoot(tela);
    expect(await lerSino()).toBe(false);
  });

  it("só pede colunas que o banco deixa a loja ler em devolucoes", async () => {
    banco.tabelas.devolucoes = [devolucao()];
    await lerAvisos();
    const colunas = banco.selects
      .filter((s) => s.tabela === "devolucoes")
      .map((s) => s.colunas);
    expect(colunas.length).toBeGreaterThan(0);
    for (const c of colunas) {
      expect(c).not.toContain("*");
      expect(c).not.toContain("observacao_inspecao");
    }
  });
});

describe('"O produto voltou" pendente não some com a idade', () => {
  const fora = () => pedido({ cancelled_after_shipping: true });

  it("aparece em Avisos semanas depois, mesmo sem a janela de cancelamentos", async () => {
    banco.tabelas.marketplace_orders = [fora()];
    const { avisos } = await lerAvisos();
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      destino: { view: "admin-orders", id: PEDIDO },
      contaNoCracha: true,
    });
    expect(avisos[0].titulo).toContain("o produto ainda não voltou");
    expect(avisos[0].detalhe).toContain(
      'toque em "O produto voltou" na lista de cancelados',
    );
    expect(avisos[0].destino.noPainelDeCancelados).toBe(true);
  });

  it("acende o sino", async () => {
    banco.tabelas.marketplace_orders = [fora()];
    expect(await lerSino()).toBe(true);
  });

  it.each([
    ["1 pedido cancelado esperando o produto voltar", 1],
    ["2 pedidos cancelados esperando o produto voltar", 2],
  ])(
    "ganha linha no Para fazer (%s) e leva à lista de cancelados, não à ficha",
    async (frase, quantos) => {
      banco.tabelas.marketplace_orders = [
        fora(),
        ...(quantos === 2 ? [{ ...fora(), id: DEVOLUCAO }] : []),
      ];
      const onNavigate = vi.fn();
      const { paraFazer, tocar } = await abrirInicio(onNavigate);
      expect(texto(paraFazer())).not.toContain("Tudo em dia");
      tocar(frase);
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith("admin-orders");
      const { consumirPedidoDoPainelDeCancelados } = await import(
        "@/lib/aviso-leva-aos-cancelados"
      );
      expect(consumirPedidoDoPainelDeCancelados()).toEqual({
        pedidoId: quantos === 1 ? PEDIDO : null,
      });
    },
  );

  it("some quando a loja confirma que voltou", async () => {
    banco.tabelas.marketplace_orders = [
      pedido({
        cancelled_after_shipping: true,
        returned_to_seller_at: ANTIGO,
      }),
    ];
    const { avisos } = await lerAvisos();
    expect(avisos).toEqual([]);
    act(() => raiz.unmount());
    raiz = createRoot(tela);
    expect(await lerSino()).toBe(false);
  });
});

describe("o mesmo pedido não vira dois avisos", () => {
  const CLIENTE = "c1111111-1111-4111-8111-111111111111";
  const cancelamentoRecente = (doPedido: Linha): Linha => ({
    id: "h1",
    order_id: PEDIDO,
    old_status: "shipping",
    new_status: "cancelled",
    created_by: CLIENTE,
    created_at: new Date().toISOString(),
    marketplace_orders: { ...doPedido, user_id: CLIENTE },
  });

  it("cancelamento recente e produto por voltar: um cartão, que conta no sino", async () => {
    const saiu = pedido({ cancelled_after_shipping: true });
    banco.tabelas.marketplace_orders = [saiu];
    banco.tabelas.marketplace_order_history = [cancelamentoRecente(saiu)];
    const { avisos } = await lerAvisos();
    expect(avisos.map((a) => a.tipo)).toEqual(["cancelamento"]);
    expect(avisos[0].contaNoCracha).toBe(true);
  });

  it("pago depois de cancelado e já na rua: o dinheiro E a volta do produto aparecem", async () => {
    const saiu = pedido({
      cancelled_after_shipping: true,
      payment_status: "pago_apos_expirar",
    });
    banco.tabelas.marketplace_orders = [saiu];
    banco.tabelas.marketplace_order_history = [cancelamentoRecente(saiu)];
    const { avisos } = await lerAvisos();
    expect(avisos.map((a) => a.tipo)).toEqual(["pago_depois", "devolucao"]);
    expect(avisos[1].titulo).toContain("o produto ainda não voltou");
  });
});

describe("dinheiro de pedido cancelado não some com a idade", () => {
  it.each(["pago", "recebido_na_entrega"])(
    "%s sem devolução: aparece em Avisos e acende o sino",
    async (pagamento) => {
      banco.tabelas.marketplace_orders = [
        pedido({ payment_status: pagamento }),
      ];
      const { avisos } = await lerAvisos();
      expect(avisos).toHaveLength(1);
      expect(avisos[0]).toMatchObject({
        tipo: "pago_depois",
        destino: { view: "admin-orders", id: PEDIDO },
        contaNoCracha: true,
      });
      expect(avisos[0].titulo).toContain("devolva o dinheiro");
      expect(avisos[0].detalhe).toContain("100,00");
      expect(avisos[0].detalhe).toContain('"Já devolvi ao cliente"');
      expect(avisos[0].destino.noPainelDeCancelados).toBe(true);
      act(() => raiz.unmount());
      raiz = createRoot(tela);
      expect(await lerSino()).toBe(true);
    },
  );

  it("pago pelo app: a ficha tem a devolução, o aviso continua abrindo a ficha", async () => {
    banco.tabelas.marketplace_orders = [
      pedido({ payment_status: "pago", payment_method: "online" }),
    ];
    const { avisos } = await lerAvisos();
    expect(avisos[0].destino).toEqual({ view: "admin-orders", id: PEDIDO });
    expect(avisos[0].detalhe).toMatch(/abra o pedido para devolver$/);
  });

  it("pago na mão, parte já devolvida por fora: diz quanto falta e o botão", async () => {
    banco.tabelas.marketplace_orders = [
      pedido({
        payment_status: "recebido_na_entrega",
        payment_method: "cash",
        valor_estornado: 30,
      }),
    ];
    const { avisos } = await lerAvisos();
    expect(avisos[0].detalhe.replace(/\u00a0/g, " ")).toBe(
      'Falta devolver R$ 70,00: depois toque em "Já devolvi ao cliente" na lista de cancelados',
    );
    expect(avisos[0].destino.noPainelDeCancelados).toBe(true);
  });

  it.each([
    [
      "devolução em andamento no Mercado Pago",
      { payment_status: "pago" },
      [
        {
          id: "r1",
          order_id: PEDIDO,
          amount: 100,
          status: "solicitado",
          solicitado_por: "cliente",
          tentativas: 0,
        },
      ],
    ],
    ["já estornado", { payment_status: "estornado" }, []],
    [
      "devolvido por fora numa devolução",
      {
        payment_status: "recebido_na_entrega",
        devolucoes: [
          {
            status: "concluida",
            reembolso_manual: true,
            valor_reembolso: 100,
          },
        ],
      },
      [],
    ],
  ])("%s: não pede nada", async (_nome, extra, ledger) => {
    banco.tabelas.marketplace_orders = [pedido(extra)];
    banco.tabelas.order_refunds = ledger;
    const { avisos, fontesComFalha } = await lerAvisos();
    expect(fontesComFalha).toEqual([]);
    expect(avisos).toEqual([]);
    act(() => raiz.unmount());
    raiz = createRoot(tela);
    expect(await lerSino()).toBe(false);
  });

  it("produto ainda na rua: pede a volta do produto, não o dinheiro", async () => {
    banco.tabelas.marketplace_orders = [
      pedido({ payment_status: "pago", cancelled_after_shipping: true }),
    ];
    const { avisos } = await lerAvisos();
    expect(avisos.map((a) => a.tipo)).toEqual(["devolucao"]);
  });
});

describe("Para fazer: dinheiro a devolver", () => {
  it("leva à lista com o painel de cancelados pedido, onde está o botão", async () => {
    banco.rpcs.set("painel_inicio", {
      data: {
        ...PAINEL_RPC,
        dinheiro_a_devolver: { valor: 100, pedidos: 1 },
      },
      error: null,
    });
    const onNavigate = vi.fn();
    const { tocar } = await abrirInicio(onNavigate);
    tocar("Dinheiro a devolver");
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("admin-orders");
    const { consumirPedidoDoPainelDeCancelados } = await import(
      "@/lib/aviso-leva-aos-cancelados"
    );
    expect(consumirPedidoDoPainelDeCancelados()).toEqual({ pedidoId: null });
  });
});

describe("devolução esperando a loja depois de aprovada", () => {
  it.each([
    ["recebida", "envio_proprio", "DEV-77 recebida: falta concluir"],
    ["aprovada", "coleta", "DEV-77: falta fazer a coleta"],
  ])("%s (%s) aparece em Avisos e acende o sino", async (status, metodo, t) => {
    banco.tabelas.devolucoes = [
      devolucao({
        status,
        metodo_retorno: metodo,
        resolucao_final: null,
        refund_id: null,
        order_refunds: null,
      }),
    ];
    const { avisos } = await lerAvisos();
    expect(avisos).toHaveLength(1);
    expect(avisos[0].titulo).toContain(t);
    expect(avisos[0].destino).toEqual({
      view: "admin-devolucoes",
      id: DEVOLUCAO,
    });
    expect(avisos[0].contaNoCracha).toBe(true);
    act(() => raiz.unmount());
    raiz = createRoot(tela);
    expect(await lerSino()).toBe(true);
  });

  it("aprovada esperando a cliente enviar não é pendência da loja", async () => {
    banco.tabelas.devolucoes = [
      devolucao({
        status: "aprovada",
        resolucao_final: null,
        refund_id: null,
        order_refunds: null,
      }),
    ];
    const { avisos } = await lerAvisos();
    expect(avisos).toEqual([]);
  });
});

describe("falha de leitura não é zero", () => {
  it("desistências que não responderam: sem 'Tudo em dia', com tentar de novo", async () => {
    banco.rpcs.set("admin_desistencias_listar", {
      data: null,
      error: { message: "falhou" },
    });
    const { paraFazer, tocar } = await abrirInicio();
    expect(texto(paraFazer())).not.toContain("Tudo em dia");
    expect(texto(paraFazer())).toContain(
      "Não deu para conferir: desistências por contato",
    );

    banco.rpcs.set("admin_desistencias_listar", {
      data: { total: 0, itens: [] },
      error: null,
    });
    tocar("Tentar de novo");
    await esperarAte(() => texto(paraFazer()).includes("Tudo em dia"));
  });

  it("devoluções e pedidos que não responderam são ditos pelo nome", async () => {
    banco.comErro = new Set(["devolucoes", "marketplace_orders"]);
    const { paraFazer } = await abrirInicio();
    expect(texto(paraFazer())).not.toContain("Tudo em dia");
    expect(texto(paraFazer())).toContain("reembolsos de devolução");
    expect(texto(paraFazer())).toContain("produtos a voltar");
  });

  it("releitura que falha mantém o que estava pendente; um zero antigo vira 'não sei'", async () => {
    banco.tabelas.devolucoes = [devolucao()];
    const { usePainelInicio } = await import("@/hooks/usePainelInicio");
    const inicio = await montarHook(() => usePainelInicio(true));
    await esperarAte(() => inicio().painel !== null);
    expect(inicio().reembolsosParados).toEqual({ total: 1, id: DEVOLUCAO });
    expect(inicio().produtosParaVoltar).toEqual({ total: 0, id: null });

    banco.comErro = new Set(["devolucoes", "marketplace_orders"]);
    await act(async () => {
      await inicio().atualizar();
    });
    expect(inicio().reembolsosParados).toEqual({ total: 1, id: DEVOLUCAO });
    expect(inicio().produtosParaVoltar).toBeNull();
  });

  it("em Avisos, a fonte que caiu é declarada uma vez só", async () => {
    banco.comErro = new Set(["devolucoes"]);
    const { fontesComFalha } = await lerAvisos();
    expect(fontesComFalha).toEqual(["devolucao"]);
  });
});
