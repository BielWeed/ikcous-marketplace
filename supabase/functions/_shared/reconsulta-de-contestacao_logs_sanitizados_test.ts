// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  reconsultarContestacoesPresas,
  recuperarContestacaoPeloCaso,
} from "./reconsulta-de-contestacao.ts";

const AGORA = Date.parse("2026-10-05T12:00:00Z");
const PEDIDO_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const PEDIDO_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const ORDER_A = "ORD01LOGCONTESTACAO000001";
const VENDEDOR = "7777777";

const CPF_PII = "123.456.789-00";
const TOKEN_SEGREDO = "APP_USR-segredo";
const EMAIL_PII = "cliente@x.com";

const ERRO_POSTGREST_COM_PII = {
  code: "23505",
  message: `CPF ${CPF_PII} token ${TOKEN_SEGREDO}`,
  details: `email ${EMAIL_PII}`,
  hint: `Authorization: Bearer ${TOKEN_SEGREDO}`,
};

function linhaPresa(
  id: string,
  orderId: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    order_id: orderId,
    solicitado_por: "sistema",
    status: "em_processamento",
    mp_status: "charged_back",
    mp_chargeback_id: null,
    mp_chargeback_case_id: null,
    updated_at: new Date(AGORA - 8 * 3600 * 1000).toISOString(),
    ...extra,
  };
}

function pedidoDe(id: string, gatewayId: string): Record<string, unknown> {
  return {
    id,
    gateway_payment_id: gatewayId,
    total: 100,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: "2026-10-01T00:00:00Z",
    status: "processing",
  };
}

function orderContestada() {
  return {
    id: ORDER_A,
    status: "charged_back",
    status_detail: "in_process",
    external_reference: PEDIDO_A,
    total_amount: "100.00",
    transactions: {
      payments: [{ id: "PAY1", amount: "100.00", status: "charged_back", status_detail: "in_process" }],
      chargebacks: [{ id: "CBK1", case_id: "CASE1", transaction_id: "PAY1", status: "" }],
    },
  };
}

function casoDoMp(caseId: string) {
  return {
    id: caseId,
    amount: 100,
    currency: "BRL",
    coverage_applied: null,
  };
}

function criarBanco(opts: {
  linhas: Array<Record<string, unknown>>;
  pedidos: Map<string, Record<string, unknown>>;
  erroToque?: unknown;
  erroFreshGate?: unknown;
  erroPedido?: unknown;
  erroOutroPedido?: unknown;
  erroRpc?: unknown;
}) {
  let leiturasOrderRefunds = 0;
  const toques: Array<Record<string, unknown>> = [];

  const supabase = {
    from(tabela: string) {
      let modo: "select" | "update" = "select";
      let temNeqOrderId = false;
      let colunas = "";
      let valoresUpdate: Record<string, unknown> | null = null;
      const filtros: Array<[string, string, unknown]> = [];

      const q: Record<string, unknown> = {
        select(cols = "") {
          colunas = cols;
          return q;
        },
        update(v: Record<string, unknown>) {
          modo = "update";
          valoresUpdate = v;
          return q;
        },
        eq(c: string, v: unknown) {
          filtros.push(["eq", c, v]);
          return q;
        },
        neq(c: string, v: unknown) {
          if (c === "order_id") temNeqOrderId = true;
          filtros.push(["neq", c, v]);
          return q;
        },
        lt(c: string, v: unknown) {
          filtros.push(["lt", c, v]);
          return q;
        },
        order() {
          return q;
        },
        limit() {
          return q;
        },
        maybeSingle() {
          return q;
        },
        then(res: (v: unknown) => void, rej?: (e: unknown) => void) {
          if (tabela === "order_refunds") {
            if (modo === "update") {
              if (opts.erroToque) {
                return Promise.resolve({ data: null, error: opts.erroToque }).then(res, rej);
              }
              toques.push({ valores: valoresUpdate, filtros: [...filtros] });
              return Promise.resolve({ data: null, error: null }).then(res, rej);
            }
            if (temNeqOrderId) {
              if (opts.erroOutroPedido) {
                return Promise.resolve({ data: null, error: opts.erroOutroPedido }).then(res, rej);
              }
              const filtradas = opts.linhas.filter((l) =>
                filtros.every(([op, c, v]) => {
                  const val = Reflect.get(l, c);
                  if (op === "eq") return val === v;
                  if (op === "neq") return val !== v;
                  return true;
                })
              );
              return Promise.resolve({ data: filtradas, error: null }).then(res, rej);
            }
            leiturasOrderRefunds++;
            if (opts.erroFreshGate && leiturasOrderRefunds >= 2 && colunas.includes("mp_chargeback_id")) {
              return Promise.resolve({ data: null, error: opts.erroFreshGate }).then(res, rej);
            }
            const filtradas = opts.linhas.filter((l) =>
              filtros.every(([op, c, v]) => {
                const val = Reflect.get(l, c);
                if (op === "eq") return val === v;
                if (op === "neq") return val !== v;
                if (op === "lt") return String(val) < String(v);
                return true;
              })
            );
            return Promise.resolve({ data: filtradas, error: null }).then(res, rej);
          }

          if (tabela === "marketplace_orders") {
            if (opts.erroPedido) {
              return Promise.resolve({ data: null, error: opts.erroPedido }).then(res, rej);
            }
            const idFiltro = filtros.find(([op, c]) => op === "eq" && c === "id");
            const pedido = idFiltro ? opts.pedidos.get(String(idFiltro[2])) ?? null : null;
            return Promise.resolve({ data: pedido, error: null }).then(res, rej);
          }

          return Promise.resolve({ data: null, error: null }).then(res, rej);
        },
      };
      return q;
    },
    rpc() {
      if (opts.erroRpc) return Promise.resolve({ data: null, error: opts.erroRpc });
      return Promise.resolve({
        data: { resultado: "ja_reservado", aviso: null, valor_estornado: 0 },
        error: null,
      });
    },
  };

  return { supabase, toques };
}

function criarMp(opts: {
  orderStatus?: number;
  orderCorpo?: unknown;
  casoCorpo?: unknown;
} = {}) {
  const fetchImpl: typeof fetch = (entrada) => {
    const url = String(entrada);
    if (url.includes("/v1/orders/")) {
      return Promise.resolve(
        new Response(JSON.stringify(opts.orderCorpo ?? orderContestada()), {
          status: opts.orderStatus ?? 200,
        }),
      );
    }
    if (url.includes("/v1/chargebacks/")) {
      return Promise.resolve(
        new Response(JSON.stringify(opts.casoCorpo ?? casoDoMp("CASE1")), { status: 200 }),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  return { fetchImpl };
}

function serializar(args: unknown[]): string {
  return args.map((a) => {
    if (a instanceof Error) return `${a.name}: ${a.message} ${a.stack ?? ""}`;
    if (typeof a === "object" && a !== null) return JSON.stringify(a);
    return String(a);
  }).join(" ");
}

async function capturandoLogs<T>(fn: () => Promise<T>) {
  const erros: unknown[][] = [];
  const avisos: unknown[][] = [];
  const logs: unknown[][] = [];
  const origError = console.error;
  const origWarn = console.warn;
  const origLog = console.log;
  console.error = (...args: unknown[]) => void erros.push(args);
  console.warn = (...args: unknown[]) => void avisos.push(args);
  console.log = (...args: unknown[]) => void logs.push(args);
  try {
    const valor = await fn();
    return { valor, erros, avisos, logs };
  } finally {
    console.error = origError;
    console.warn = origWarn;
    console.log = origLog;
  }
}

function exigirLogsSemPii(
  chamadas: unknown[][],
  rotulo: string,
  prefixoEsperado: string,
  codigoEsperado: string,
) {
  assert(chamadas.length > 0, `${rotulo}: esperava console.error`);
  const texto = chamadas.map(serializar).join("\n");
  assert(
    texto.includes(prefixoEsperado),
    `${rotulo}: prefixo '${prefixoEsperado}' ausente no log: ${texto}`,
  );
  assert(
    texto.includes(codigoEsperado),
    `${rotulo}: codigo seguro '${codigoEsperado}' ausente no log: ${texto}`,
  );
  assertEquals(texto.includes(CPF_PII), false, `${rotulo}: VAZOU CPF no log: ${texto}`);
  assertEquals(texto.includes(TOKEN_SEGREDO), false, `${rotulo}: VAZOU TOKEN no log: ${texto}`);
  assertEquals(texto.includes(EMAIL_PII), false, `${rotulo}: VAZOU EMAIL no log: ${texto}`);
  assertEquals(texto.includes("CPF "), false, `${rotulo}: vazou trecho de message no log: ${texto}`);
  for (const args of chamadas) {
    for (const arg of args) {
      assertEquals(arg instanceof Error, false, `${rotulo}: nao pode passar instancia Error crua`);
      if (typeof arg === "object" && arg !== null && "erro" in arg) {
        const val = Reflect.get(arg, "erro");
        assertEquals(typeof val, "string", `${rotulo}: campo erro no payload deve ser string sanitizada`);
      }
    }
  }
}

Deno.test("reconsulta-de-contestacao (girar ~L277): erro PostgREST com PII ao renovar updated_at preserva prefixo 'updated_at', emite '23505' e NAO vaza PII", async () => {
  const b = criarBanco({
    linhas: [linhaPresa("L1", PEDIDO_A)],
    pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
    erroToque: ERRO_POSTGREST_COM_PII,
  });
  const m = criarMp();
  const { valor: resumo, erros } = await capturandoLogs(() =>
    reconsultarContestacoesPresas({
      supabase: b.supabase,
      token: TOKEN_SEGREDO,
      vendedorId: VENDEDOR,
      fetchImpl: m.fetchImpl,
      avisar: () => Promise.resolve(),
      agora: () => AGORA,
    })
  );
  assertEquals([resumo.reconsultadas, resumo.falhas], [1, 0]);
  exigirLogsSemPii(erros, "girar updated_at", "updated_at", "23505");
});

Deno.test("reconsulta-de-contestacao (loop ~L558): erro PostgREST com PII no fresh gate, leitura do pedido, consulta de ambiguidade ou RPC NAO vaza PII", async () => {
  // Fresh gate falha com PostgREST + PII
  {
    const b = criarBanco({
      linhas: [linhaPresa("L1", PEDIDO_A)],
      pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
      erroFreshGate: ERRO_POSTGREST_COM_PII,
    });
    const { valor: resumo, erros } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp().fetchImpl,
        avisar: () => Promise.resolve(),
        agora: () => AGORA,
      })
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop freshGate", "reconsulta da contestação presa falhou", "23505");
  }

  // Leitura de marketplace_orders falha com PostgREST + PII
  {
    const b = criarBanco({
      linhas: [linhaPresa("L1", PEDIDO_A)],
      pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
      erroPedido: ERRO_POSTGREST_COM_PII,
    });
    const { valor: resumo, erros } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp().fetchImpl,
        avisar: () => Promise.resolve(),
        agora: () => AGORA,
      })
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop erroPedido", "reconsulta da contestação presa falhou", "23505");
  }

  // existeOutroPedidoComOCaso falha com TypeError contendo PII
  {
    const b = criarBanco({
      linhas: [linhaPresa("L1", PEDIDO_A, { mp_chargeback_id: "CBK1", mp_chargeback_case_id: "CASE1" })],
      pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
      erroOutroPedido: new TypeError(`CPF ${CPF_PII} token ${TOKEN_SEGREDO} ${EMAIL_PII}`),
    });
    const { valor: resumo, erros } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp().fetchImpl,
        avisar: () => Promise.resolve(),
        agora: () => AGORA,
      })
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop TypeError", "reconsulta da contestação presa falhou", "TypeError");
  }

  // code contaminado por segredo no erro da RPC -> erro_inesperado
  {
    const b = criarBanco({
      linhas: [linhaPresa("L1", PEDIDO_A)],
      pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
      erroRpc: { code: TOKEN_SEGREDO, message: `CPF ${CPF_PII}`, details: EMAIL_PII },
    });
    const { valor: resumo, erros } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp().fetchImpl,
        avisar: () => Promise.resolve(),
        agora: () => AGORA,
      })
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop code contaminado", "reconsulta da contestação presa falhou", "erro_inesperado");
  }
});

Deno.test("reconsulta-de-contestacao (avisarComTeto/conservar ~L191 e ~L334): erro PostgREST com PII e Error.name contaminado sao sanitizados via codigoSeguroDoErro", async () => {
  // 1. avisar rejeita com objeto PostgREST contendo PII + code 23505 (caminho conservar em cron)
  {
    const b = criarBanco({
      linhas: [linhaPresa("L1", PEDIDO_A)],
      pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
    });
    const { valor: resumo, erros } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp({ orderStatus: 404, orderCorpo: {} }).fetchImpl,
        avisar: () => Promise.reject(ERRO_POSTGREST_COM_PII),
        agora: () => AGORA,
      })
    );
    assertEquals([resumo.conservadas, resumo.falhas], [1, 0]);
    assertEquals(b.toques.length, 1);
    const errosDoAviso = erros.filter((args) => serializar(args).includes("aviso da contestação presa falhou"));
    exigirLogsSemPii(errosDoAviso, "avisar PostgREST", "aviso da contestação presa falhou", "23505");
  }

  // 2. avisar rejeita com Error cujo .name foi contaminado com APP_USR-segredo (ramo ambiguo do webhook)
  {
    const erroNomeContaminado = new Error(`CPF ${CPF_PII} ${EMAIL_PII}`);
    erroNomeContaminado.name = TOKEN_SEGREDO;
    const b = criarBanco({
      linhas: [
        linhaPresa("L1", PEDIDO_A, { mp_chargeback_id: "CBK1", mp_chargeback_case_id: "CASE-AMB" }),
        linhaPresa("L2", PEDIDO_B, { mp_chargeback_id: "CBK2", mp_chargeback_case_id: "CASE-AMB" }),
      ],
      pedidos: new Map([
        [PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)],
        [PEDIDO_B, pedidoDe(PEDIDO_B, "ORD02")],
      ]),
    });
    const { valor: desfecho, erros } = await capturandoLogs(() =>
      recuperarContestacaoPeloCaso({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp().fetchImpl,
        avisar: () => Promise.reject(erroNomeContaminado),
        caseId: "CASE-AMB",
        agora: () => AGORA,
      })
    );
    assertEquals(desfecho, "ambiguo");
    const errosDoAviso = erros.filter((args) => serializar(args).includes("aviso do caso em mais de um pedido falhou"));
    exigirLogsSemPii(
      errosDoAviso,
      "avisar Error.name contaminado",
      "aviso do caso em mais de um pedido falhou",
      "Error",
    );
  }

  // 3. avisar rejeita com DOMException AbortError contendo PII -> tempo_esgotado
  {
    const b = criarBanco({
      linhas: [linhaPresa("L1", PEDIDO_A)],
      pedidos: new Map([[PEDIDO_A, pedidoDe(PEDIDO_A, ORDER_A)]]),
    });
    const { valor: resumo, erros } = await capturandoLogs(() =>
      reconsultarContestacoesPresas({
        supabase: b.supabase,
        token: TOKEN_SEGREDO,
        vendedorId: VENDEDOR,
        fetchImpl: criarMp({ orderStatus: 404, orderCorpo: {} }).fetchImpl,
        avisar: () => Promise.reject(new DOMException(`CPF ${CPF_PII} ${TOKEN_SEGREDO} ${EMAIL_PII}`, "AbortError")),
        agora: () => AGORA,
      })
    );
    assertEquals([resumo.conservadas, resumo.falhas], [1, 0]);
    const errosDoAviso = erros.filter((args) => serializar(args).includes("aviso da contestação presa falhou"));
    exigirLogsSemPii(errosDoAviso, "avisar AbortError", "aviso da contestação presa falhou", "tempo_esgotado");
  }
});
