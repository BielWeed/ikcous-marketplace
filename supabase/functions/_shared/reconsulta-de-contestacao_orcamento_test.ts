/**
 * Blindagem de orçamento de tempo e teto de aviso em `reconsulta-de-contestacao.ts`.
 *
 * Em escala (150-300 lojas), uma fila de contestações presas com MP lento ou um
 * push service pendurado não pode consumir a janela inteira do cron
 * (`reconciliar-pagamentos`) nem travar o rodízio (`girar`) ou o webhook
 * (`recuperarContestacaoPeloCaso`).
 *
 * Nada aqui toca rede nem banco: o cliente Supabase e o MP são dublês.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import type { Aviso } from "./aviso-ao-lojista.ts";
import {
  type ClienteDaReconsulta,
  ORCAMENTO_DA_RECONSULTA_MS,
  reconsultarContestacoesPresas,
  recuperarContestacaoPeloCaso,
  TETO_DO_AVISO_DA_RECONSULTA_MS,
} from "./reconsulta-de-contestacao.ts";

const VENDEDOR = "1234567";
const TOKEN_SECRETO = "token-secreto-do-lojista-nao-pode-vazar";
const AGORA = Date.parse("2026-10-04T12:00:00.000Z");
const HORA = 60 * 60 * 1000;
const ha = (horas: number) => new Date(AGORA - horas * HORA).toISOString();

interface LinhaDeTeste {
  id: string;
  order_id: string;
  updated_at: string;
  status: string;
  solicitado_por: string;
  mp_status: string;
  mp_chargeback_id: string | null;
  mp_chargeback_case_id: string | null;
}

interface PedidoDeTeste {
  id: string;
  gateway_payment_id: string;
  total: number;
  valor_estornado: number;
  payment_status: string | null;
  paid_at: string | null;
  status: string;
}

function pedidoId(indice: number): string {
  return `00000000-0000-4000-8000-${String(indice).padStart(12, "0")}`;
}

function orderMpId(indice: number): string {
  return `ORDTST${String(indice).padStart(6, "0")}`;
}

function linhaPresa(
  id: string,
  orderId: string,
  horas: number,
  extra: Partial<LinhaDeTeste> = {},
): LinhaDeTeste {
  return {
    id,
    order_id: orderId,
    updated_at: ha(horas),
    status: "em_processamento",
    solicitado_por: "sistema",
    mp_status: "charged_back",
    mp_chargeback_id: null,
    mp_chargeback_case_id: null,
    ...extra,
  };
}

function pedidoDe(orderId: string, orderMp: string): PedidoDeTeste {
  return {
    id: orderId,
    gateway_payment_id: orderMp,
    total: 149.9,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: "2026-10-01T00:00:00Z",
    status: "paid",
  };
}

function orderContestada(args: {
  id: string;
  ref: string;
  cbkId?: string;
  caseId?: string;
  detalhePagamento?: string;
}) {
  const {
    id,
    ref,
    cbkId = "CBK1",
    caseId = "CASE1",
    detalhePagamento = "reimbursed",
  } = args;
  return {
    id,
    status: "charged_back",
    status_detail: detalhePagamento,
    external_reference: ref,
    total_amount: "149.90",
    payer: {
      email: "pagador-privado@exemplo.invalid",
      identification: { type: "CPF", number: "99988877766" },
    },
    transactions: {
      payments: [{ id: "PAY1", amount: "149.90", status: "charged_back", status_detail: detalhePagamento }],
      chargebacks: [{ id: cbkId, case_id: caseId, transaction_id: "PAY1", status: "" }],
    },
  };
}

function casoDoMp(id: string, coverage: boolean | null, amount = 149.9) {
  return {
    id,
    amount,
    currency: "BRL",
    coverage_applied: coverage,
  };
}

/** Banco dublê com filtros reais (`eq`/`neq`/`lt`), ordenação e registro de escritas. */
function banco(opts: {
  linhas: LinhaDeTeste[];
  pedidos: Map<string, PedidoDeTeste | null>;
}) {
  const toques: Array<{ id: unknown; valores: Record<string, unknown> }> = [];
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const leiturasDePedido: string[] = [];

  const construtor = () => {
    const filtros: Array<[string, string, unknown]> = [];
    let teto = Infinity;
    let ordem: { coluna: string; asc: boolean } | null = null;
    const resolver = () => {
      let r = opts.linhas.filter((l) =>
        filtros.every(([op, coluna, valor]) => {
          const atual = Reflect.get(l, coluna);
          if (op === "eq") return atual === valor;
          if (op === "neq") return atual !== valor;
          return String(atual) < String(valor);
        })
      );
      if (ordem) {
        const { coluna, asc } = ordem;
        r = [...r].sort((a, b) =>
          String(Reflect.get(a, coluna)) < String(Reflect.get(b, coluna)) ? (asc ? -1 : 1) : asc ? 1 : -1
        );
      }
      return { data: r.slice(0, teto).map((l) => ({ ...l })), error: null };
    };
    const q = {
      eq(coluna: string, valor: unknown) {
        filtros.push(["eq", coluna, valor]);
        return q;
      },
      neq(coluna: string, valor: unknown) {
        filtros.push(["neq", coluna, valor]);
        return q;
      },
      lt(coluna: string, valor: unknown) {
        filtros.push(["lt", coluna, valor]);
        return q;
      },
      order(coluna: string, o?: { ascending?: boolean }) {
        ordem = { coluna, asc: o?.ascending ?? true };
        return q;
      },
      limit(n: number) {
        teto = n;
        return q;
      },
      then(res: (v: unknown) => void, rej?: (e: unknown) => void) {
        return Promise.resolve(resolver()).then(res, rej);
      },
    };
    return q;
  };

  const supabase: ClienteDaReconsulta = {
    from(tabela: string) {
      if (tabela === "order_refunds") {
        return {
          select: () => construtor(),
          update(valores: Record<string, unknown>) {
            const filtros: Array<[string, unknown]> = [];
            const cortes: Array<[string, string]> = [];
            const q = {
              eq(coluna: string, valor: unknown) {
                filtros.push([coluna, valor]);
                return q;
              },
              lt(coluna: string, valor: string) {
                cortes.push([coluna, valor]);
                return q;
              },
              then(res: (v: unknown) => void, rej?: (e: unknown) => void) {
                toques.push({ id: filtros.find(([c]) => c === "id")?.[1], valores });
                for (const l of opts.linhas) {
                  if (
                    filtros.every(([c, v]) => Reflect.get(l, c) === v) &&
                    cortes.every(([c, v]) => String(Reflect.get(l, c)) < v)
                  ) {
                    Object.assign(l, valores);
                  }
                }
                return Promise.resolve({ data: null, error: null }).then(res, rej);
              },
            };
            return q;
          },
        };
      }
      if (tabela === "marketplace_orders") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              maybeSingle: () => {
                leiturasDePedido.push(id);
                const p = opts.pedidos.get(id);
                return Promise.resolve({ data: p === undefined ? null : p, error: null });
              },
            }),
          }),
        };
      }
      throw new Error(`from inesperado no dublê: ${tabela}`);
    },
    rpc(nome: string, args: Record<string, unknown> = {}) {
      rpcs.push({ nome, args });
      return Promise.resolve({
        data: { resultado: "liberado", aviso: null, valor_estornado: 0 },
        error: null,
      });
    },
  };

  return { supabase, toques, rpcs, leiturasDePedido };
}

function mp(opts: {
  orders?: Map<string, { status: number; corpo?: unknown }>;
  casos?: Map<string, { status: number; corpo?: unknown }>;
  aoConsultarOrder?: (orderId: string) => void;
}) {
  const chamadas: string[] = [];
  const fetchImpl: typeof fetch = (url, init) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    chamadas.push(u);
    const headers = new Headers(init?.headers);
    if (u.includes("/v1/chargebacks/") && headers.get("X-Caller-Id") !== VENDEDOR) {
      return Promise.resolve(new Response("{}", { status: 403 }));
    }
    const o = u.match(/\/v1\/orders\/([^/?]+)$/);
    if (o) {
      opts.aoConsultarOrder?.(o[1]);
      const alvo = opts.orders?.get(o[1]);
      if (!alvo) return Promise.resolve(new Response("{}", { status: 404 }));
      return Promise.resolve(new Response(JSON.stringify(alvo.corpo ?? {}), { status: alvo.status }));
    }
    const c = u.match(/\/v1\/chargebacks\/([^/?]+)$/);
    if (c) {
      const alvo = opts.casos?.get(c[1]);
      if (!alvo) return Promise.resolve(new Response("{}", { status: 404 }));
      return Promise.resolve(new Response(JSON.stringify(alvo.corpo ?? {}), { status: alvo.status }));
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  return { fetchImpl, chamadas };
}

function montarFila(quantidade: number) {
  const linhas: LinhaDeTeste[] = [];
  const pedidos = new Map<string, PedidoDeTeste | null>();
  const orders = new Map<string, { status: number; corpo?: unknown }>();
  const casos = new Map<string, { status: number; corpo?: unknown }>();
  for (let i = 1; i <= quantidade; i++) {
    const pid = pedidoId(i);
    const oid = orderMpId(i);
    const cbk = `CBK${i}`;
    const caseId = `CASE${i}`;
    linhas.push(linhaPresa(`L${i}`, pid, 24 - i));
    pedidos.set(pid, pedidoDe(pid, oid));
    orders.set(oid, {
      status: 200,
      corpo: orderContestada({ id: oid, ref: pid, cbkId: cbk, caseId }),
    });
    casos.set(caseId, { status: 200, corpo: casoDoMp(caseId, true) });
  }
  return { linhas, pedidos, orders, casos };
}

async function capturandoLogs<T>(fn: () => Promise<T>) {
  const erros: string[] = [];
  const avisosLog: string[] = [];
  const logs: string[] = [];
  const [e, w, l] = [console.error, console.warn, console.log];
  const formatar = (itens: unknown[]) =>
    itens
      .map((x) => {
        if (x instanceof Error) return `${x.name}: ${x.message}`;
        if (typeof x === "object" && x !== null) return JSON.stringify(x);
        return String(x);
      })
      .join(" ");
  console.error = (...a: unknown[]) => void erros.push(formatar(a));
  console.warn = (...a: unknown[]) => void avisosLog.push(formatar(a));
  console.log = (...a: unknown[]) => void logs.push(formatar(a));
  try {
    const valor = await fn();
    return { valor, erros, avisosLog, logs };
  } finally {
    [console.error, console.warn, console.log] = [e, w, l];
  }
}

// ── constantes exportadas ────────────────────────────────────────────────────

Deno.test("constantes de orçamento e teto de aviso exportadas com os valores do contrato", () => {
  assertEquals(ORCAMENTO_DA_RECONSULTA_MS, 25_000);
  assertEquals(TETO_DO_AVISO_DA_RECONSULTA_MS, 5_000);
});

// ── 1. orçamento estourado no meio da fila ───────────────────────────────────

Deno.test("orçamento estourado após 2 de 5 pedidos: processa só 2, não consulta nem gira os 3 restantes e emite warn sem PII", async () => {
  const fila = montarFila(5);
  const b = banco({ linhas: fila.linhas, pedidos: fila.pedidos });
  let relogio = AGORA;
  const m = mp({
    orders: fila.orders,
    casos: fila.casos,
    aoConsultarOrder: () => {
      relogio += 5_000;
    },
  });

  const { valor: resumo, avisosLog } = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: b.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: m.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => relogio,
      orcamentoMs: 10_000,
    })
  );

  // Contrato estrito de ResumoDaReconsulta preservado.
  assertEquals(resumo, {
    vistas: 2,
    reconsultadas: 2,
    emAberto: 0,
    resolvidasAntes: 0,
    conservadas: 0,
    falhas: 0,
  });
  assertEquals(
    m.chamadas.filter((u) => u.includes("/v1/orders/")).map((u) => u.split("/").at(-1)),
    [orderMpId(1), orderMpId(2)],
  );
  assertEquals(b.toques.map((t) => t.id), ["L1", "L2"]);
  assertEquals(b.leiturasDePedido, [pedidoId(1), pedidoId(2)]);
  assertEquals(b.rpcs.length, 2);

  // Warn contém contagem de adiados e ZERO PII, token ou dado do MP.
  assertEquals(avisosLog.length, 1);
  const warn = avisosLog[0];
  assert(warn.includes("3"), `esperava contagem de 3 adiados no warn: ${warn}`);
  assert(!warn.includes(TOKEN_SECRETO), "token vazou no warn");
  assert(!warn.includes(VENDEDOR), "seller ID vazou no warn");
  assert(!warn.includes("pagador-privado@exemplo.invalid"), "e-mail vazou no warn");
  assert(!warn.includes("99988877766"), "CPF vazou no warn");
  for (let i = 1; i <= 5; i++) {
    assert(!warn.includes(pedidoId(i)), `UUID de pedido ${i} vazou no warn`);
    assert(!warn.includes(orderMpId(i)), `orderId do MP ${i} vazou no warn`);
  }
});

// ── 2. progresso garantido e limitePedidos: 0 ────────────────────────────────

Deno.test("orcamentoMs: 0 com limitePedidos > 0 garante progresso em exatamente 1 pedido; com limitePedidos: 0 mantém vistas: 0", async () => {
  // orcamentoMs: 0 e limitePedidos: 3 -> processa exatamente 1
  const filaA = montarFila(3);
  const bA = banco({ linhas: filaA.linhas, pedidos: filaA.pedidos });
  const mA = mp({ orders: filaA.orders, casos: filaA.casos });
  const rA = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: bA.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: mA.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => AGORA,
      orcamentoMs: 0,
      limitePedidos: 3,
    })
  );
  assertEquals(rA.valor, {
    vistas: 1,
    reconsultadas: 1,
    emAberto: 0,
    resolvidasAntes: 0,
    conservadas: 0,
    falhas: 0,
  });
  assertEquals(bA.toques.map((t) => t.id), ["L1"]);
  assertEquals(rA.avisosLog.length, 1);
  assert(rA.avisosLog[0].includes("2"), `esperava 2 adiados no warn: ${rA.avisosLog[0]}`);

  // tempoRestante: () => 0 e limitePedidos: 3 -> processa exatamente 1
  const filaB = montarFila(3);
  const bB = banco({ linhas: filaB.linhas, pedidos: filaB.pedidos });
  const mB = mp({ orders: filaB.orders, casos: filaB.casos });
  const rB = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: bB.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: mB.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => AGORA,
      orcamentoMs: 25_000,
      tempoRestante: () => 0,
      limitePedidos: 3,
    })
  );
  assertEquals(rB.valor.vistas, 1);
  assertEquals(bB.toques.map((t) => t.id), ["L1"]);
  assertEquals(rB.avisosLog.length, 1);

  // limitePedidos: 0 com orcamentoMs: 0 e tempoRestante: () => 0 -> mantém vistas: 0
  const filaC = montarFila(3);
  const bC = banco({ linhas: filaC.linhas, pedidos: filaC.pedidos });
  const mC = mp({ orders: filaC.orders, casos: filaC.casos });
  const rC = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: bC.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: mC.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => AGORA,
      orcamentoMs: 0,
      tempoRestante: () => 0,
      limitePedidos: 0,
    })
  );
  assertEquals(rC.valor, {
    vistas: 0,
    reconsultadas: 0,
    emAberto: 0,
    resolvidasAntes: 0,
    conservadas: 0,
    falhas: 0,
  });
  // 1 único pedido elegível com orcamentoMs: 0 -> processa 1 e NÃO emite warn de adiados
  const filaD = montarFila(1);
  const bD = banco({ linhas: filaD.linhas, pedidos: filaD.pedidos });
  const mD = mp({ orders: filaD.orders, casos: filaD.casos });
  const rD = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: bD.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: mD.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => AGORA,
      orcamentoMs: 0,
      limitePedidos: 5,
    })
  );
  assertEquals(rD.valor.vistas, 1);
  assertEquals(rD.valor.reconsultadas, 1);
  assertEquals(rD.avisosLog, []);
});

// ── 3. tempoRestante menor vence orcamentoMs (Math.min) ──────────────────────

Deno.test("tempoRestante injetado menor que orcamentoMs vence (Math.min) e interrompe após o 1º pedido; orçamento local menor também vence tempoRestante folgado", async () => {
  // tempoRestante externo esgota enquanto orçamento local ainda tem 25 s
  const fila1 = montarFila(4);
  const b1 = banco({ linhas: fila1.linhas, pedidos: fila1.pedidos });
  let sobraExterna = 5_000;
  const m1 = mp({
    orders: fila1.orders,
    casos: fila1.casos,
    aoConsultarOrder: () => {
      sobraExterna = 0;
    },
  });

  const r1 = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: b1.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: m1.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => AGORA,
      orcamentoMs: 25_000,
      tempoRestante: () => sobraExterna,
    })
  );

  assertEquals(r1.valor.vistas, 1);
  assertEquals(r1.valor.reconsultadas, 1);
  assertEquals(b1.toques.map((t) => t.id), ["L1"]);
  assertEquals(r1.avisosLog.length, 1);
  assert(r1.avisosLog[0].includes("3"), `esperava 3 adiados no warn: ${r1.avisosLog[0]}`);

  // Controle simétrico: orcamentoMs local (5 s) vence tempoRestante folgado (60 s)
  const fila2 = montarFila(4);
  const b2 = banco({ linhas: fila2.linhas, pedidos: fila2.pedidos });
  let relogio = AGORA;
  const m2 = mp({
    orders: fila2.orders,
    casos: fila2.casos,
    aoConsultarOrder: () => {
      relogio += 5_000;
    },
  });

  const r2 = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: b2.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: m2.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => relogio,
      orcamentoMs: 5_000,
      tempoRestante: () => 60_000,
    })
  );

  assertEquals(r2.valor.vistas, 1);
  assertEquals(b2.toques.map((t) => t.id), ["L1"]);
  assertEquals(r2.avisosLog.length, 1);
});

// ── 4. avisar pendurado respeita tetoDoAvisoMs sem travar ────────────────────

Deno.test("avisar pendurado em reconsultarContestacoesPresas respeita tetoDoAvisoMs curto, conclui girar(ids) e segue para o próximo pedido", async () => {
  const pid1 = pedidoId(1);
  const pid2 = pedidoId(2);
  const oid1 = orderMpId(1);
  const oid2 = orderMpId(2);

  const b = banco({
    linhas: [linhaPresa("L1", pid1, 9), linhaPresa("L2", pid2, 8)],
    pedidos: new Map([
      [pid1, pedidoDe(pid1, oid1)],
      [pid2, pedidoDe(pid2, oid2)],
    ]),
  });
  // Pedido 1: order 404 (sem vínculo) -> conservar -> chama avisar (pendurado) -> girar(L1).
  // Pedido 2: order e caso válidos -> resolve normalmente após o teto do pedido 1.
  const m = mp({
    orders: new Map([
      [oid1, { status: 404 }],
      [oid2, { status: 200, corpo: orderContestada({ id: oid2, ref: pid2, cbkId: "CBK2", caseId: "CASE2" }) }],
    ]),
    casos: new Map([["CASE2", { status: 200, corpo: casoDoMp("CASE2", true) }]]),
  });

  const chavesAvisadas: string[] = [];
  const liberadores: Array<() => void> = [];
  const avisarPendurado = (chave: string, _aviso: Aviso) => {
    chavesAvisadas.push(chave);
    return new Promise<void>((resolve) => {
      liberadores.push(resolve);
    });
  };

  try {
    const inicio = performance.now();
    const { valor: resumo } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SECRETO,
        vendedorId: VENDEDOR,
        fetchImpl: m.fetchImpl,
        avisar: avisarPendurado,
        agora: () => AGORA,
        tetoDoAvisoMs: 20,
      })
    );
    const duracao = performance.now() - inicio;

    assert(duracao < 2_000, `esperava retorno rápido pelo teto de 20 ms, levou ${duracao} ms`);
    assertEquals(chavesAvisadas, [`contestacao_indefinida:${pid1}:order_nao_encontrada`]);
    assertEquals(resumo, {
      vistas: 2,
      reconsultadas: 1,
      emAberto: 0,
      resolvidasAntes: 0,
      conservadas: 1,
      falhas: 0,
    });
    assertEquals(b.toques.map((t) => t.id), ["L1", "L2"], "girar(ids) tem de rodar mesmo com avisar pendurado");
  } finally {
    for (const liberar of liberadores) liberar();
    await Promise.resolve();
  }
});

Deno.test("avisar pendurado em recuperarContestacaoPeloCaso (ramo ambiguo) respeita tetoDoAvisoMs curto sem travar", async () => {
  const pid1 = pedidoId(1);
  const pid2 = pedidoId(2);
  const b = banco({
    linhas: [
      linhaPresa("L1", pid1, 7, { mp_chargeback_id: "CBK1", mp_chargeback_case_id: "CASE-AMB" }),
      linhaPresa("L2", pid2, 7, { mp_chargeback_id: "CBK2", mp_chargeback_case_id: "CASE-AMB" }),
    ],
    pedidos: new Map([
      [pid1, pedidoDe(pid1, orderMpId(1))],
      [pid2, pedidoDe(pid2, orderMpId(2))],
    ]),
  });
  const m = mp({});

  const chavesAvisadas: string[] = [];
  const liberadores: Array<() => void> = [];
  const avisarPendurado = (chave: string, _aviso: Aviso) => {
    chavesAvisadas.push(chave);
    return new Promise<void>((resolve) => {
      liberadores.push(resolve);
    });
  };

  try {
    const inicio = performance.now();
    const { valor: desfecho } = await capturandoLogs(() =>
      recuperarContestacaoPeloCaso({
        supabase: b.supabase,
        token: TOKEN_SECRETO,
        vendedorId: VENDEDOR,
        fetchImpl: m.fetchImpl,
        avisar: avisarPendurado,
        caseId: "CASE-AMB",
        agora: () => AGORA,
        tetoDoAvisoMs: 20,
      })
    );
    const duracao = performance.now() - inicio;

    assert(duracao < 2_000, `esperava retorno rápido pelo teto de 20 ms, levou ${duracao} ms`);
    assertEquals(desfecho, "ambiguo");
    assertEquals(chavesAvisadas, [`contestacao_indefinida:${pid1}:caso_em_mais_de_um_pedido`]);
    assertEquals(m.chamadas, []);
    assertEquals(b.rpcs, []);
  } finally {
    for (const liberar of liberadores) liberar();
    await Promise.resolve();
  }
});

Deno.test("avisar pendurado em recuperarContestacaoPeloCaso (caminho do reconsultor) respeita tetoDoAvisoMs e conclui girar(ids)", async () => {
  const pid1 = pedidoId(1);
  const oid1 = orderMpId(1);
  const b = banco({
    linhas: [linhaPresa("L1", pid1, 7, { mp_chargeback_id: "CBK1", mp_chargeback_case_id: "CASE-CONTRA" })],
    pedidos: new Map([[pid1, pedidoDe(pid1, oid1)]]),
  });
  // Order 404 + caso contra a loja -> registrarContestacaoConhecida conserva e chama avisar -> girar(L1).
  const m = mp({
    orders: new Map([[oid1, { status: 404 }]]),
    casos: new Map([["CASE-CONTRA", { status: 200, corpo: casoDoMp("CASE-CONTRA", false) }]]),
  });

  const chavesAvisadas: string[] = [];
  const liberadores: Array<() => void> = [];
  const avisarPendurado = (chave: string, _aviso: Aviso) => {
    chavesAvisadas.push(chave);
    return new Promise<void>((resolve) => {
      liberadores.push(resolve);
    });
  };

  try {
    const inicio = performance.now();
    const { valor: desfecho } = await capturandoLogs(() =>
      recuperarContestacaoPeloCaso({
        supabase: b.supabase,
        token: TOKEN_SECRETO,
        vendedorId: VENDEDOR,
        fetchImpl: m.fetchImpl,
        avisar: avisarPendurado,
        caseId: "CASE-CONTRA",
        agora: () => AGORA,
        tetoDoAvisoMs: 20,
      })
    );
    const duracao = performance.now() - inicio;

    assert(duracao < 2_000, `esperava retorno rápido pelo teto de 20 ms, levou ${duracao} ms`);
    assertEquals(desfecho, "conservada");
    assertEquals(chavesAvisadas, [`contestacao_indefinida:${pid1}:CBK1`]);
    assertEquals(b.toques.map((t) => t.id), ["L1"]);
  } finally {
    for (const liberar of liberadores) liberar();
    await Promise.resolve();
  }
});

// ── 5. rejeição tardia pós-timeout sem UnhandledPromiseRejection ─────────────

Deno.test("avisar que rejeita APÓS estourar tetoDoAvisoMs: zero UnhandledPromiseRejection em cron e ramo ambiguo, sem vazar mensagem sensível", async () => {
  const rejeicoesNaoTratadas: unknown[] = [];
  const aoRejeitarSemTratamento = (ev: PromiseRejectionEvent) => {
    ev.preventDefault();
    rejeicoesNaoTratadas.push(ev.reason);
  };
  globalThis.addEventListener("unhandledrejection", aoRejeitarSemTratamento);

  try {
    // 5a. reconsultarContestacoesPresas (conservar -> girar conclui -> avisar rejeita depois)
    const pid1 = pedidoId(1);
    const oid1 = orderMpId(1);
    const bCron = banco({
      linhas: [linhaPresa("L1", pid1, 7)],
      pedidos: new Map([[pid1, pedidoDe(pid1, oid1)]]),
    });
    const rejeitadoresCron: Array<(erro: Error) => void> = [];

    const rCron = await capturandoLogs(async () => {
      const resumo = await reconsultarContestacoesPresas({
        supabase: bCron.supabase,
        token: TOKEN_SECRETO,
        vendedorId: VENDEDOR,
        fetchImpl: mp({ orders: new Map([[oid1, { status: 404 }]]) }).fetchImpl,
        avisar: () =>
          new Promise<void>((_resolve, reject) => {
            rejeitadoresCron.push(reject);
          }),
        agora: () => AGORA,
        tetoDoAvisoMs: 20,
      });
      // Rejeita DEPOIS que o teto de 20 ms já encerrou a espera e a função já retornou.
      for (const rej of rejeitadoresCron) rej(new Error(`falha tardia com ${TOKEN_SECRETO}`));
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      return resumo;
    });

    assertEquals(rejeitadoresCron.length, 1);
    assertEquals(rCron.valor, {
      vistas: 1,
      reconsultadas: 0,
      emAberto: 0,
      resolvidasAntes: 0,
      conservadas: 1,
      falhas: 0,
    });
    assertEquals(bCron.toques.map((t) => t.id), ["L1"]);
    assert(!rCron.erros.join(" ").includes(TOKEN_SECRETO), "mensagem do erro tardio vazou token no log");

    // 5b. recuperarContestacaoPeloCaso (ramo ambiguo -> retorna -> avisar rejeita depois)
    const pid2 = pedidoId(2);
    const bTopico = banco({
      linhas: [
        linhaPresa("L1", pid1, 7, { mp_chargeback_id: "CBK1", mp_chargeback_case_id: "CASE-AMB" }),
        linhaPresa("L2", pid2, 7, { mp_chargeback_id: "CBK2", mp_chargeback_case_id: "CASE-AMB" }),
      ],
      pedidos: new Map([
        [pid1, pedidoDe(pid1, oid1)],
        [pid2, pedidoDe(pid2, orderMpId(2))],
      ]),
    });
    const rejeitadoresTopico: Array<(erro: Error) => void> = [];

    const rTopico = await capturandoLogs(async () => {
      const desfecho = await recuperarContestacaoPeloCaso({
        supabase: bTopico.supabase,
        token: TOKEN_SECRETO,
        vendedorId: VENDEDOR,
        fetchImpl: mp({}).fetchImpl,
        avisar: () =>
          new Promise<void>((_resolve, reject) => {
            rejeitadoresTopico.push(reject);
          }),
        caseId: "CASE-AMB",
        agora: () => AGORA,
        tetoDoAvisoMs: 20,
      });
      for (const rej of rejeitadoresTopico) rej(new Error(`falha tardia topico com ${TOKEN_SECRETO}`));
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      return desfecho;
    });

    assertEquals(rejeitadoresTopico.length, 1);
    assertEquals(rTopico.valor, "ambiguo");
    assert(!rTopico.erros.join(" ").includes(TOKEN_SECRETO), "mensagem do erro tardio do tópico vazou token no log");
    assertEquals(rejeicoesNaoTratadas, [], "rejeição tardia pós-timeout não pode virar UnhandledPromiseRejection");
  } finally {
    globalThis.removeEventListener("unhandledrejection", aoRejeitarSemTratamento);
  }
});

Deno.test("avisar que falha imediatamente (ou lança sincronamente) não derruba a rodada, conclui girar(ids) e não vaza segredo", async () => {
  const pid1 = pedidoId(1);
  const oid1 = orderMpId(1);
  const b = banco({
    linhas: [linhaPresa("L1", pid1, 7, { mp_chargeback_id: "CBK1", mp_chargeback_case_id: "CASE-CONTRA" })],
    pedidos: new Map([[pid1, pedidoDe(pid1, oid1)]]),
  });
  // Caminho dentro de registrarContestacaoConhecida (que não tem try/catch próprio no avisar):
  // sem avisarComTeto, exceção em avisar derrubaria o pedido como falha e impediria girar(ids).
  const m = mp({
    orders: new Map([[oid1, { status: 404 }]]),
    casos: new Map([["CASE-CONTRA", { status: 200, corpo: casoDoMp("CASE-CONTRA", false) }]]),
  });

  const { valor: resumo, erros } = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: b.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: m.fetchImpl,
      avisar: () => {
        throw new Error(`falha sincrona com ${TOKEN_SECRETO}`);
      },
      agora: () => AGORA,
      tetoDoAvisoMs: 20,
    })
  );

  assertEquals(resumo, {
    vistas: 1,
    reconsultadas: 0,
    emAberto: 0,
    resolvidasAntes: 0,
    conservadas: 1,
    falhas: 0,
  });
  assertEquals(b.toques.map((t) => t.id), ["L1"]);
  assert(!erros.join(" ").includes(TOKEN_SECRETO), "token vazou no log de erro síncrono do avisar");
});

Deno.test("borda: falha transitória (503) que estoura o orçamento no 1º pedido contabiliza falha e ainda interrompe antes do 2º pedido", async () => {
  const fila = montarFila(3);
  const b = banco({ linhas: fila.linhas, pedidos: fila.pedidos });
  fila.orders.set(orderMpId(1), { status: 503 });
  let relogio = AGORA;
  const m = mp({
    orders: fila.orders,
    casos: fila.casos,
    aoConsultarOrder: () => {
      relogio += 10_000;
    },
  });

  const { valor: resumo, avisosLog } = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: b.supabase,
      token: TOKEN_SECRETO,
      vendedorId: VENDEDOR,
      fetchImpl: m.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => relogio,
      orcamentoMs: 10_000,
    })
  );

  assertEquals(resumo, {
    vistas: 1,
    reconsultadas: 0,
    emAberto: 0,
    resolvidasAntes: 0,
    conservadas: 0,
    falhas: 1,
  });
  assertEquals(
    m.chamadas.filter((u) => u.includes("/v1/orders/")).map((u) => u.split("/").at(-1)),
    [orderMpId(1)],
  );
  assertEquals(avisosLog.length, 1);
  assert(avisosLog[0].includes("2"), `esperava 2 adiados no warn: ${avisosLog[0]}`);
});
