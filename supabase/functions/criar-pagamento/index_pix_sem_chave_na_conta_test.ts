// @ts-nocheck
/**
 * Conta do Mercado Pago sem chave Pix (02/12/2026), no ponto onde a cliente a
 * sente: o POST de criação do PIX.
 *
 * Antes: o MP recusa a order (HTTP 400, "Collector user without key enabled for
 * QR render", código 13253), a cliente lê "Não foi possível gerar a cobrança."
 * com "Tentar de novo" em ciclo, e ninguém na loja fica sabendo.
 *
 * Agora: o MESMO status 502 (contrato antigo intacto: quem ignora `codigo`
 * continua lendo `error` e oferecendo "Tentar de novo"), mais um `codigo`
 * ADITIVO e uma frase hedgeada que NÃO afirma a causa (o 13253 já apareceu
 * numa conta que tinha chave — relato de 2021) e NÃO traz `terminal` (um
 * "terminal" esconderia o retry que, se a lojista cadastrar a chave ou o MP se
 * recuperar, funciona). O log ganha uma marca fixa e pesquisável.
 *
 * Os testes de borda: formatos do corpo (`cause[]`, `errors[]`, só texto),
 * status que NÃO podem entrar (401/403 = credencial, 409, 5xx), a ordem com
 * "pagar a si mesma", nada gravado no pedido, retry depois de a causa sumir, e
 * nada do corpo do MP (e-mail do pagador, token) na resposta nem no log.
 *
 * Banco e Mercado Pago são locais e falsos; nenhuma cobrança real é criada.
 */
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const COMPRADOR = "c1111111-1111-4111-8111-111111111111";
const PEDIDO = "a1111111-1111-4111-8111-111111111111";
const EMAIL_DA_CLIENTE = "cliente.sigilosa@example.com";
const TOKEN_DA_LOJA = "APP_USR-token-da-loja-que-nao-pode-vazar";

const FRASE_NOVA = "Não conseguimos gerar o Pix agora. Fale com a loja ou escolha outro jeito de pagar.";
const FRASE_GENERICA = "Não foi possível gerar a cobrança.";
const MARCA_NO_LOG = "criar-pagamento: pix_sem_chave_na_conta";

function pedido(): Record<string, unknown> {
  return {
    id: PEDIDO,
    total: 149.9,
    user_id: COMPRADOR,
    status: "pending",
    payment_status: "aguardando",
    payment_method: "online",
    gateway_payment_id: null,
    tentativas_de_pagamento: 0,
    expires_at: "2099-01-01T00:00:00.000Z",
    customer_data: { email: EMAIL_DA_CLIENTE },
  };
}

/** Mesmo dublê de index_pix_valida_pagador_do_corpo_test.ts, contando escritas. */
function banco(linha: Record<string, unknown>) {
  const registro = { escritas: 0, leiturasDePedido: 0 };
  return {
    registro,
    cliente: {
      from(tabela: string) {
        if (tabela === "store_config") {
          return {
            select: (colunas: string) => ({
              limit: () => ({
                maybeSingle: async () => ({
                  data: colunas === "pagamento_online" ? { pagamento_online: true } : null,
                  error: null,
                }),
              }),
            }),
          };
        }
        assertEquals(tabela, "marketplace_orders");
        registro.leiturasDePedido++;
        const filtros: Array<(l: Record<string, unknown>) => boolean> = [];
        let colunas = "";
        let valores: Record<string, unknown> | undefined;
        const consulta = {
          select(selecao: string) {
            colunas = selecao;
            return consulta;
          },
          update(mudancas: Record<string, unknown>) {
            valores = mudancas;
            return consulta;
          },
          eq(campo: string, valor: unknown) {
            filtros.push((l) => Reflect.get(l, campo) === valor);
            return consulta;
          },
          neq(campo: string, valor: unknown) {
            filtros.push((l) => Reflect.get(l, campo) !== valor);
            return consulta;
          },
          is(campo: string, valor: unknown) {
            filtros.push((l) => Reflect.get(l, campo) === valor);
            return consulta;
          },
          maybeSingle() {
            if (!filtros.every((f) => f(linha))) return Promise.resolve({ data: null, error: null });
            if (valores) {
              registro.escritas++;
              Object.assign(linha, valores);
            }
            const selecionadas = new Set(colunas.split(",").map((c) => c.trim()));
            return Promise.resolve({
              data: Object.fromEntries(Object.entries(linha).filter(([c]) => selecionadas.has(c))),
              error: null,
            });
          },
        };
        return consulta;
      },
    },
  };
}

const ORDER_CRIADA = (corpo: Record<string, unknown>) => ({
  id: "ORDPIX1",
  external_reference: corpo.external_reference,
  total_amount: corpo.total_amount,
  status: "action_required",
  status_detail: "waiting_transfer",
  transactions: {
    payments: [{ id: "PAY-1", payment_method: { id: "pix", type: "bank_transfer", qr_code: "QR-1" } }],
  },
});

type RespostaDoMp = { status: number; corpo: unknown };

/** Pede o Pix; o MP falso responde, em ordem, o que `respostas` mandar. */
async function pedirPix(respostas: RespostaDoMp[], b = banco(pedido())) {
  const logs: string[] = [];
  const erroOriginal = console.error;
  console.error = (...args: unknown[]) => {
    logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  const chamadas: string[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    chamadas.push(`${init?.method ?? "GET"} ${String(input)}`);
    const vez = respostas[Math.min(chamadas.length - 1, respostas.length - 1)];
    const corpoEnviado = init?.body ? JSON.parse(String(init.body)) : {};
    const corpo = vez.status < 300 ? ORDER_CRIADA(corpoEnviado) : vez.corpo;
    return new Response(JSON.stringify(corpo), { status: vez.status });
  };
  const token = `cabecalho.${btoa(JSON.stringify({ sub: COMPRADOR }))}.assinatura`;
  try {
    Deno.env.delete("MP_SANDBOX_PAYER_EMAIL");
    const resposta = await handler(
      new Request("http://localhost/criar-pagamento", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: token },
        body: JSON.stringify({ orderId: PEDIDO, metodo: "pix" }),
      }),
      {
        supabase: b.cliente,
        fetchImpl,
        credenciaisMp: { origem: "lojista", token: TOKEN_DA_LOJA, segredoWebhook: "WEBHOOK-FALSO", publicKey: "PUBLICA-FALSA" },
      },
    );
    const texto = await resposta.text();
    return { resposta, texto, corpo: JSON.parse(texto), logs, chamadas, registro: b.registro };
  } finally {
    console.error = erroOriginal;
  }
}

// Os três formatos possíveis do corpo (a pesquisa NÃO verificou qual deles a
// Orders API usa para "conta sem chave Pix"): todos chegam à cliente igual.
const CORPOS_DA_RECUSA = [
  {
    nome: "cause[] (formato dos relatos da API antiga)",
    corpo: {
      message: "Collector user without key enabled for QR render",
      error: "bad_request",
      status: 400,
      cause: [{ code: 13253, description: "Collector user without key enabled for QR render" }],
    },
  },
  {
    nome: "errors[] com o código",
    corpo: { errors: [{ code: "13253", message: "x" }], data: { payer: { email: EMAIL_DA_CLIENTE } } },
  },
  {
    nome: "só texto, em errors[].details",
    corpo: { errors: [{ code: "bad_request", details: ["Collector user without key enabled for QR render"] }] },
  },
  {
    nome: "só texto, em message de topo",
    corpo: { message: "Collector user without key enabled for QR render", error: "bad_request" },
  },
];

for (const caso of CORPOS_DA_RECUSA) {
  Deno.test(`handler PIX: 400 de conta sem chave Pix (${caso.nome}) -> 502 com codigo novo e frase hedgeada, sem terminal`, async () => {
    const { resposta, corpo, texto, logs, registro } = await pedirPix([{ status: 400, corpo: caso.corpo }]);

    assertEquals(resposta.status, 502);
    assertEquals(corpo.error, FRASE_NOVA);
    assertEquals(corpo.codigo, "pix-indisponivel-na-loja");
    // Contrato aditivo: só `error` (que o app velho lê) e `codigo`. Sem `terminal`.
    assertEquals(Object.keys(corpo).sort(), ["codigo", "error"]);
    assertEquals(corpo.terminal, undefined);
    // Nada foi gravado no pedido: a vaga segue livre, o retry é seguro.
    assertEquals(registro.escritas, 0);
    // A frase não afirma a causa.
    assertEquals(/n[ãa]o ativou|sem chave/i.test(corpo.error), false);
    // O corpo do MP (e-mail da cliente, texto da recusa) nunca chega à cliente...
    assertEquals(texto.includes(EMAIL_DA_CLIENTE), false);
    assertEquals(texto.toLowerCase().includes("collector"), false);
    assertEquals(texto.includes(TOKEN_DA_LOJA), false);
    // ...e o log tem a marca fixa, sem e-mail da cliente nem token.
    const log = logs.join("\n");
    assertStringIncludes(log, MARCA_NO_LOG);
    assertStringIncludes(log, "origem: lojista");
    assertEquals(log.includes(EMAIL_DA_CLIENTE), false);
    assertEquals(log.includes(TOKEN_DA_LOJA), false);
  });
}

Deno.test("handler PIX CONTROLE: 400 que NÃO é de conta sem chave -> a frase genérica de sempre, sem codigo e sem a marca no log", async () => {
  const { resposta, corpo, logs } = await pedirPix([
    { status: 400, corpo: { errors: [{ code: "property_value", message: "payer.email invalid" }] } },
  ]);
  assertEquals(resposta.status, 502);
  assertEquals(corpo, { error: FRASE_GENERICA });
  assertEquals(logs.join("\n").includes(MARCA_NO_LOG), false);
});

Deno.test("handler PIX CONTROLE: 400 sem corpo legível (HTML, vazio) -> frase genérica de sempre", async () => {
  for (const corpoCru of ["<html>bad</html>", ""]) {
    const b = banco(pedido());
    const erroOriginal = console.error;
    console.error = () => {};
    try {
      const token = `cabecalho.${btoa(JSON.stringify({ sub: COMPRADOR }))}.assinatura`;
      const resposta = await handler(
        new Request("http://localhost/criar-pagamento", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: token },
          body: JSON.stringify({ orderId: PEDIDO, metodo: "pix" }),
        }),
        {
          supabase: b.cliente,
          fetchImpl: async () => new Response(corpoCru, { status: 400 }),
          credenciaisMp: { origem: "lojista", token: TOKEN_DA_LOJA, segredoWebhook: "W", publicKey: "P" },
        },
      );
      assertEquals(resposta.status, 502);
      assertEquals(await resposta.json(), { error: FRASE_GENERICA });
    } finally {
      console.error = erroOriginal;
    }
  }
});

Deno.test("handler PIX: o sinal só vale no 400 — 401/403 seguem credencial recusada (503 terminal) e 409/422/500/502/503 seguem a frase genérica", async () => {
  const corpoComOSinal = CORPOS_DA_RECUSA[0].corpo;
  for (
    const caso of [
      { status: 401, esperado: 503, terminal: true },
      { status: 403, esperado: 503, terminal: true },
      { status: 409, esperado: 502, terminal: undefined },
      { status: 422, esperado: 502, terminal: undefined },
      { status: 500, esperado: 502, terminal: undefined },
      { status: 502, esperado: 502, terminal: undefined },
      { status: 503, esperado: 502, terminal: undefined },
    ]
  ) {
    const { resposta, corpo, logs } = await pedirPix([{ status: caso.status, corpo: corpoComOSinal }]);
    assertEquals(resposta.status, caso.esperado, `status ${caso.status}`);
    assertEquals(corpo.terminal, caso.terminal, `status ${caso.status}`);
    assertEquals(corpo.codigo, undefined, `status ${caso.status}`);
    assertEquals(corpo.error === FRASE_NOVA, false, `status ${caso.status}`);
    assertEquals(logs.join("\n").includes(MARCA_NO_LOG), false, `status ${caso.status}`);
  }
});

Deno.test("handler PIX: 403 PA_UNAUTHORIZED_RESULT_FROM_POLICIES (conta bloqueada) continua credencial recusada, nunca a frase do Pix", async () => {
  const { resposta, corpo } = await pedirPix([
    { status: 403, corpo: { errors: [{ code: "PA_UNAUTHORIZED_RESULT_FROM_POLICIES", message: "A conta está bloqueada" }] } },
  ]);
  assertEquals(resposta.status, 503);
  assertEquals(corpo.terminal, true);
  assertEquals(corpo.codigo, undefined);
});

Deno.test("handler PIX: sem a causa, o 400 parecido com o de 'pagar a si mesma' mantém a frase dela — a ordem dos ramos não mudou", async () => {
  const { resposta, corpo } = await pedirPix([
    { status: 400, corpo: { errors: [{ code: "invalid_users", message: "Invalid users involved" }] } },
  ]);
  assertEquals(resposta.status, 502);
  assertStringIncludes(corpo.error, "não deixa a mesma conta pagar e receber");
  assertEquals(corpo.codigo, undefined);
});

Deno.test("handler PIX: se o corpo trouxer OS DOIS sinais, vale 'pagar a si mesma' (mais específica e acionável pela própria cliente)", async () => {
  const { corpo } = await pedirPix([
    {
      status: 400,
      corpo: {
        errors: [{ code: 13253, message: "Collector user without key enabled for QR render" }, {
          code: "invalid_users",
          message: "Invalid users involved",
        }],
      },
    },
  ]);
  assertStringIncludes(corpo.error, "não deixa a mesma conta pagar e receber");
  assertEquals(corpo.codigo, undefined);
});

Deno.test("handler PIX: chamar de novo sem a causa ter sumido devolve o MESMO resultado e continua sem gravar nada (idempotente)", async () => {
  const b = banco(pedido());
  const recusa = { status: 400, corpo: CORPOS_DA_RECUSA[0].corpo };
  const primeira = await pedirPix([recusa], b);
  const segunda = await pedirPix([recusa], b);
  assertEquals(primeira.corpo, segunda.corpo);
  assertEquals(segunda.resposta.status, 502);
  assertEquals(b.registro.escritas, 0);
});

Deno.test("handler PIX: depois da recusa, o 'Tentar de novo' funciona quando o MP volta a aceitar (a lojista cadastrou a chave / o 13253 foi passageiro)", async () => {
  const b = banco(pedido());
  const recusada = await pedirPix([{ status: 400, corpo: CORPOS_DA_RECUSA[0].corpo }], b);
  assertEquals(recusada.corpo.codigo, "pix-indisponivel-na-loja");
  assertEquals(b.registro.escritas, 0);

  const tentativa2 = await pedirPix([{ status: 201, corpo: null }], b);
  assertEquals(tentativa2.resposta.status, 200);
  assertEquals(tentativa2.corpo.codigo, undefined);
  assertEquals(tentativa2.corpo.qrCode, "QR-1");
  // A cobrança só é gravada agora: a recusa de antes não deixou vaga ocupada.
  assertEquals(b.registro.escritas > 0, true);
});
