// @ts-nocheck
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { reemitirReembolsoDaDevolucao } from "./reemissao-do-reembolso.ts";

const DEVOLUCAO = "d0000000-0000-4000-8000-000000000091";
const ESPERADA = "e0000000-0000-4000-8000-000000000092";
const PEDIDO_ID = "a0000000-0000-4000-8000-000000000093";
const ADMIN = "b0000000-0000-4000-8000-000000000094";
const ORDER = "ORD01ABCDEFOLUIMWQKDXYZ99";

const CPF_PII = "123.456.789-00";
const TOKEN_SEGREDO = "APP_USR-segredo";
const EMAIL_PII = "cliente@x.com";

const ERRO_POSTGREST_COM_PII = {
  code: "23505",
  message: `CPF ${CPF_PII} token ${TOKEN_SEGREDO}`,
  details: `email ${EMAIL_PII}`,
  hint: `Authorization: Bearer ${TOKEN_SEGREDO}`,
};

type FakeOpts = {
  erroDevolucao?: unknown;
  erroLinha?: unknown;
  erroPedido?: unknown;
  pedidoAusente?: boolean;
  erroIds?: unknown;
  erroRpc?: unknown;
};

function supabaseFalso(opts: FakeOpts) {
  return {
    rpc() {
      return Promise.resolve({
        data: opts.erroRpc ? null : { resultado: "reemitido", detalhe: "tentativa_nova" },
        error: opts.erroRpc ?? null,
      });
    },
    from(tabela: string) {
      let ehListaDeIds = false;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        neq: () => q,
        not: () => {
          ehListaDeIds = true;
          return q;
        },
        maybeSingle: () => q,
        then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => {
          if (tabela === "devolucoes") {
            if (opts.erroDevolucao) {
              return Promise.resolve({ data: null, error: opts.erroDevolucao }).then(res, rej);
            }
            return Promise.resolve({ data: { id: DEVOLUCAO, order_id: PEDIDO_ID }, error: null }).then(res, rej);
          }
          if (tabela === "order_refunds" && !ehListaDeIds) {
            if (opts.erroLinha) {
              return Promise.resolve({ data: null, error: opts.erroLinha }).then(res, rej);
            }
            return Promise.resolve({ data: { id: ESPERADA, order_id: PEDIDO_ID, amount: 50 }, error: null }).then(res, rej);
          }
          if (tabela === "marketplace_orders") {
            if (opts.erroPedido) {
              return Promise.resolve({ data: null, error: opts.erroPedido }).then(res, rej);
            }
            if (opts.pedidoAusente) {
              return Promise.resolve({ data: null, error: null }).then(res, rej);
            }
            return Promise.resolve({
              data: {
                id: PEDIDO_ID,
                gateway_payment_id: ORDER,
                total: 100,
                valor_estornado: 0,
                payment_status: "pago",
                paid_at: "2026-10-01T00:00:00Z",
                status: "delivered",
              },
              error: null,
            }).then(res, rej);
          }
          if (tabela === "order_refunds" && ehListaDeIds) {
            if (opts.erroIds) {
              return Promise.resolve({ data: null, error: opts.erroIds }).then(res, rej);
            }
            return Promise.resolve({ data: [], error: null }).then(res, rej);
          }
          return Promise.resolve({ data: null, error: null }).then(res, rej);
        },
      };
      return q;
    },
  };
}

const buscarMpSemReembolso: typeof fetch = () =>
  Promise.resolve(
    new Response(
      JSON.stringify({
        id: ORDER,
        status: "processed",
        transactions: { payments: [{ id: "PAY1", status: "processed" }] },
      }),
      { status: 200 },
    ),
  );

function serializar(args: unknown[]): string {
  return args.map((a) => {
    if (a instanceof Error) return `${a.name}: ${a.message} ${a.stack ?? ""}`;
    if (typeof a === "object" && a !== null) return JSON.stringify(a);
    return String(a);
  }).join(" ");
}

async function rodarCapturandoLogs(opts: FakeOpts) {
  const erros: unknown[][] = [];
  const avisos: unknown[][] = [];
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args: unknown[]) => void erros.push(args);
  console.warn = (...args: unknown[]) => void avisos.push(args);
  try {
    const resposta = await reemitirReembolsoDaDevolucao({
      supabase: supabaseFalso(opts),
      devolucaoId: DEVOLUCAO,
      refundEsperado: ESPERADA,
      ator: ADMIN,
      token: TOKEN_SEGREDO,
      buscar: buscarMpSemReembolso,
    });
    return { resposta, erros, avisos };
  } finally {
    console.error = origError;
    console.warn = origWarn;
  }
}

function exigirLogSanitizado(
  chamadas: unknown[][],
  rotulo: string,
  prefixoEsperado: string,
  codigoEsperado: string,
) {
  assert(chamadas.length > 0, `${rotulo}: esperava ao menos um console.error`);
  const texto = chamadas.map(serializar).join("\n");
  assert(
    texto.includes(prefixoEsperado),
    `${rotulo}: prefixo esperado '${prefixoEsperado}' ausente no log: ${texto}`,
  );
  assert(
    texto.includes(codigoEsperado),
    `${rotulo}: codigo seguro esperado '${codigoEsperado}' ausente no log: ${texto}`,
  );
  assertEquals(texto.includes(CPF_PII), false, `${rotulo}: VAZOU CPF no log: ${texto}`);
  assertEquals(texto.includes(TOKEN_SEGREDO), false, `${rotulo}: VAZOU TOKEN no log: ${texto}`);
  assertEquals(texto.includes(EMAIL_PII), false, `${rotulo}: VAZOU EMAIL no log: ${texto}`);
  assertEquals(texto.includes("CPF "), false, `${rotulo}: vazou trecho de message no log: ${texto}`);
  for (const args of chamadas) {
    for (const arg of args) {
      assertEquals(typeof arg, "string", `${rotulo}: nao pode passar objeto/Error bruto ao console.error`);
    }
  }
}

Deno.test("reemissao-do-reembolso: todos os 5 pontos de console.error sanitizam erro PostgREST com PII e emitem apenas o codigo seguro", async () => {
  // 1. erroDevolucao
  {
    const { resposta, erros } = await rodarCapturandoLogs({ erroDevolucao: ERRO_POSTGREST_COM_PII });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "erroDevolucao", "[reemissao] erro ao ler a devolução:", "23505");
  }

  // 2. erroLinha
  {
    const { resposta, erros } = await rodarCapturandoLogs({ erroLinha: ERRO_POSTGREST_COM_PII });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "erroLinha", "[reemissao] erro ao ler a linha de reembolso:", "23505");
  }

  // 3a. erroPedido
  {
    const { resposta, erros } = await rodarCapturandoLogs({ erroPedido: ERRO_POSTGREST_COM_PII });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "erroPedido", "[reemissao] erro ao ler o pedido:", "23505");
  }

  // 3b. pedido ausente sem erroPostgREST
  {
    const { resposta, erros } = await rodarCapturandoLogs({ pedidoAusente: true });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "pedidoAusente", "[reemissao] erro ao ler o pedido:", "nao_encontrado");
    assertEquals(erros.map(serializar).join("\n").includes(PEDIDO_ID), false);
  }

  // 4. erroIds
  {
    const { resposta, erros } = await rodarCapturandoLogs({ erroIds: ERRO_POSTGREST_COM_PII });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "erroIds", "[reemissao] erro ao ler os reembolsos já reivindicados:", "23505");
  }

  // 5. error da RPC reemitir_reembolso_da_devolucao
  {
    const { resposta, erros } = await rodarCapturandoLogs({ erroRpc: ERRO_POSTGREST_COM_PII });
    assertEquals(resposta.http, 500);
    assertEquals(JSON.stringify(resposta.corpo).includes(CPF_PII), false);
    assertEquals(JSON.stringify(resposta.corpo).includes(TOKEN_SEGREDO), false);
    exigirLogSanitizado(erros, "erroRpc", "[reemissao] reemitir_reembolso_da_devolucao falhou:", "23505");
  }
});

Deno.test("reemissao-do-reembolso: bordas de erro (code contaminado, TypeError com PII, Error.name contaminado, HTTP 503, AbortError) nao vazam PII/segredo", async () => {
  // code contaminado com token -> erro_inesperado
  {
    const { resposta, erros } = await rodarCapturandoLogs({
      erroDevolucao: { code: TOKEN_SEGREDO, message: `CPF ${CPF_PII}`, details: EMAIL_PII },
    });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "code contaminado", "[reemissao] erro ao ler a devolução:", "erro_inesperado");
  }

  // TypeError com PII na mensagem -> TypeError
  {
    const { resposta, erros } = await rodarCapturandoLogs({
      erroLinha: new TypeError(`CPF ${CPF_PII} token ${TOKEN_SEGREDO} ${EMAIL_PII}`),
    });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "TypeError com PII", "[reemissao] erro ao ler a linha de reembolso:", "TypeError");
  }

  // Error com .name contaminado por segredo -> Error
  {
    const erroNomeSujeira = new Error(`CPF ${CPF_PII} ${EMAIL_PII}`);
    erroNomeSujeira.name = TOKEN_SEGREDO;
    const { resposta, erros } = await rodarCapturandoLogs({ erroPedido: erroNomeSujeira });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "Error.name contaminado", "[reemissao] erro ao ler o pedido:", "Error");
  }

  // Objeto com status HTTP 503 e PII -> HTTP 503
  {
    const { resposta, erros } = await rodarCapturandoLogs({
      erroIds: { status: 503, message: `CPF ${CPF_PII} ${TOKEN_SEGREDO}`, details: EMAIL_PII },
    });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "HTTP 503", "[reemissao] erro ao ler os reembolsos já reivindicados:", "HTTP 503");
  }

  // DOMException AbortError com PII -> tempo_esgotado
  {
    const { resposta, erros } = await rodarCapturandoLogs({
      erroRpc: new DOMException(`CPF ${CPF_PII} ${TOKEN_SEGREDO} ${EMAIL_PII}`, "AbortError"),
    });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "AbortError", "[reemissao] reemitir_reembolso_da_devolucao falhou:", "tempo_esgotado");
  }

  // Erro como string crua contendo PII/segredo -> erro_inesperado
  {
    const { resposta, erros } = await rodarCapturandoLogs({
      erroDevolucao: `CPF ${CPF_PII} token ${TOKEN_SEGREDO} ${EMAIL_PII}`,
    });
    assertEquals(resposta.http, 500);
    exigirLogSanitizado(erros, "string crua com PII", "[reemissao] erro ao ler a devolução:", "erro_inesperado");
  }
});
