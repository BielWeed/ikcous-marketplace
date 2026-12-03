// @ts-nocheck
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  avisarCancelamentosDoCliente,
  FRASE_DA_ETIQUETA_PAGA,
} from "./aviso-de-cancelamento-do-cliente.ts";

const AGORA = Date.parse("2026-10-14T15:00:00Z");
const PEDIDO_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const PEDIDO_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const CLIENTE = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";

const CPF_PII = "123.456.789-00";
const TOKEN_SEGREDO = "APP_USR-segredo";
const EMAIL_PII = "cliente@x.com";

const ERRO_POSTGREST_COM_PII = {
  code: "23505",
  message: `CPF ${CPF_PII} token ${TOKEN_SEGREDO}`,
  details: `email ${EMAIL_PII}`,
  hint: `Authorization: Bearer ${TOKEN_SEGREDO}`,
};

function historico(id: string, orderId = PEDIDO_A) {
  return {
    id,
    order_id: orderId,
    old_status: "processing",
    new_status: "cancelled",
    created_by: CLIENTE,
    created_at: new Date(AGORA - 10 * 60 * 1000).toISOString(),
  };
}

function pedido(id = PEDIDO_A, extra: Record<string, unknown> = {}) {
  return {
    id,
    user_id: CLIENTE,
    customer_name: "Ana Teste",
    total: 120,
    total_amount: 120,
    payment_status: "pago",
    status: "cancelled",
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    shipping_label_id: "label-999",
    pickup_address: null,
    ...extra,
  };
}

function criarBanco(opts: {
  historico: Array<Record<string, unknown>>;
  pedidos: Array<Record<string, unknown>>;
  erroEventosEnvio?: unknown;
  lancarEventosEnvio?: unknown;
}) {
  return {
    from(tabela: string) {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        not: () => q,
        gte: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => {
          if (tabela === "marketplace_order_history") {
            return Promise.resolve({ data: opts.historico, error: null }).then(res, rej);
          }
          if (tabela === "marketplace_orders") {
            return Promise.resolve({ data: opts.pedidos, error: null }).then(res, rej);
          }
          if (tabela === "profiles") {
            return Promise.resolve({ data: [{ id: CLIENTE, role: "customer" }], error: null }).then(res, rej);
          }
          if (tabela === "order_shipping_events") {
            if (opts.lancarEventosEnvio) {
              return Promise.reject(opts.lancarEventosEnvio).then(res, rej);
            }
            if (opts.erroEventosEnvio) {
              return Promise.resolve({ data: null, error: opts.erroEventosEnvio }).then(res, rej);
            }
            return Promise.resolve({ data: [], error: null }).then(res, rej);
          }
          return Promise.resolve({ data: [], error: null }).then(res, rej);
        },
      };
      return q;
    },
  };
}

function serializar(args: unknown[]): string {
  return args.map((a) => {
    if (a instanceof Error) return `${a.name}: ${a.message} ${a.stack ?? ""}`;
    if (typeof a === "object" && a !== null) return JSON.stringify(a);
    return String(a);
  }).join(" ");
}

async function rodarCapturandoLogs(
  banco: unknown,
  avisar: (chave: string, aviso: { title: string; body: string; url: string }) => Promise<void>,
) {
  const erros: unknown[][] = [];
  const avisosLog: unknown[][] = [];
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args: unknown[]) => void erros.push(args);
  console.warn = (...args: unknown[]) => void avisosLog.push(args);
  try {
    const resumo = await avisarCancelamentosDoCliente({
      supabase: banco,
      avisar,
      agora: () => AGORA,
      rotulo: "reconciliar-pagamentos",
    });
    return { resumo, erros, avisosLog };
  } finally {
    console.error = origError;
    console.warn = origWarn;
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

Deno.test("aviso-de-cancelamento-do-cliente (lerEtiquetasCanceladas ~L208): erro PostgREST com PII preserva 'histórico de envio', emite '23505', mantem frase da etiqueta e NAO vaza PII", async () => {
  const enviados: Array<{ chave: string; body: string }> = [];
  const banco = criarBanco({
    historico: [historico("h-etiqueta")],
    pedidos: [pedido(PEDIDO_A)],
    erroEventosEnvio: ERRO_POSTGREST_COM_PII,
  });
  const { resumo, erros } = await rodarCapturandoLogs(banco, (chave, aviso) => {
    enviados.push({ chave, body: aviso.body });
    return Promise.resolve();
  });

  assertEquals(resumo, { candidatos: 1, avisados: 1, ignorados: 0, falhas: 0 });
  assertEquals(enviados.length, 1);
  assertStringIncludes(enviados[0].body, FRASE_DA_ETIQUETA_PAGA);
  exigirLogsSemPii(erros, "lerEtiquetasCanceladas PostgREST", "histórico de envio", "23505");
});

Deno.test("aviso-de-cancelamento-do-cliente (lerEtiquetasCanceladas ~L208): bordas (TypeError com PII, code contaminado, HTTP 503) NAO vazam PII", async () => {
  // TypeError lançado com PII na message
  {
    const banco = criarBanco({
      historico: [historico("h-type")],
      pedidos: [pedido(PEDIDO_A)],
      lancarEventosEnvio: new TypeError(`CPF ${CPF_PII} token ${TOKEN_SEGREDO} ${EMAIL_PII}`),
    });
    const { resumo, erros } = await rodarCapturandoLogs(banco, () => Promise.resolve());
    assertEquals(resumo.avisados, 1);
    exigirLogsSemPii(erros, "lerEtiquetasCanceladas TypeError", "histórico de envio", "TypeError");
  }

  // code contaminado com token -> erro_inesperado
  {
    const banco = criarBanco({
      historico: [historico("h-contam")],
      pedidos: [pedido(PEDIDO_A)],
      erroEventosEnvio: { code: TOKEN_SEGREDO, message: `CPF ${CPF_PII}`, details: EMAIL_PII },
    });
    const { resumo, erros } = await rodarCapturandoLogs(banco, () => Promise.resolve());
    assertEquals(resumo.avisados, 1);
    exigirLogsSemPii(erros, "lerEtiquetasCanceladas code contaminado", "histórico de envio", "erro_inesperado");
  }

  // status HTTP 503 sem code -> HTTP 503
  {
    const banco = criarBanco({
      historico: [historico("h-503")],
      pedidos: [pedido(PEDIDO_A)],
      erroEventosEnvio: { status: 503, message: `CPF ${CPF_PII} ${TOKEN_SEGREDO}`, details: EMAIL_PII },
    });
    const { resumo, erros } = await rodarCapturandoLogs(banco, () => Promise.resolve());
    assertEquals(resumo.avisados, 1);
    exigirLogsSemPii(erros, "lerEtiquetasCanceladas HTTP 503", "histórico de envio", "HTTP 503");
  }
});

Deno.test("aviso-de-cancelamento-do-cliente (loop ~L293): falha ao avisar com erro PostgREST + PII emite '23505', preserva prefixo, segue para o proximo e NAO vaza PII", async () => {
  const entregues: string[] = [];
  const banco = criarBanco({
    historico: [historico("h-falha", PEDIDO_A), historico("h-ok", PEDIDO_B)],
    pedidos: [
      pedido(PEDIDO_A, { shipping_label_id: null }),
      pedido(PEDIDO_B, { shipping_label_id: null }),
    ],
  });
  const { resumo, erros } = await rodarCapturandoLogs(banco, (chave) => {
    if (chave.endsWith(":h-falha")) return Promise.reject(ERRO_POSTGREST_COM_PII);
    entregues.push(chave);
    return Promise.resolve();
  });

  assertEquals(resumo, { candidatos: 2, avisados: 1, ignorados: 0, falhas: 1 });
  assertEquals(entregues, ["cancelado_pelo_cliente:h-ok"]);
  exigirLogsSemPii(erros, "loop avisar PostgREST", "aviso de cancelamento do cliente falhou", "23505");
  assert(erros.map(serializar).join("\n").includes("h-falha"));
});

Deno.test("aviso-de-cancelamento-do-cliente (loop ~L293): bordas (TypeError com PII, Error.name contaminado, AbortError) NAO vazam PII", async () => {
  const banco = criarBanco({
    historico: [historico("h-borda")],
    pedidos: [pedido(PEDIDO_A, { shipping_label_id: null })],
  });

  // TypeError com PII
  {
    const { resumo, erros } = await rodarCapturandoLogs(
      banco,
      () => Promise.reject(new TypeError(`CPF ${CPF_PII} token ${TOKEN_SEGREDO} ${EMAIL_PII}`)),
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop TypeError", "aviso de cancelamento do cliente falhou", "TypeError");
  }

  // Error com .name contaminado por segredo -> Error
  {
    const erroNomeSujeira = new Error(`CPF ${CPF_PII} ${EMAIL_PII}`);
    erroNomeSujeira.name = TOKEN_SEGREDO;
    const { resumo, erros } = await rodarCapturandoLogs(
      banco,
      () => Promise.reject(erroNomeSujeira),
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop Error.name contaminado", "aviso de cancelamento do cliente falhou", "Error");
  }

  // DOMException AbortError com PII -> tempo_esgotado
  {
    const { resumo, erros } = await rodarCapturandoLogs(
      banco,
      () => Promise.reject(new DOMException(`CPF ${CPF_PII} ${TOKEN_SEGREDO} ${EMAIL_PII}`, "AbortError")),
    );
    assertEquals(resumo.falhas, 1);
    exigirLogsSemPii(erros, "loop AbortError", "aviso de cancelamento do cliente falhou", "tempo_esgotado");
  }
});
