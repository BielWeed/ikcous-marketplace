// @ts-nocheck
/**
 * Conta do Mercado Pago SEM chave Pix (02/12/2026): `recusaPorContaSemChavePix`.
 *
 * O que a pesquisa do dia 02/12 estabeleceu, e o que NÃO estabeleceu:
 *   - a doc oficial exige chave Pix ativa na conta para gerar Pix, e o erro
 *     "Collector user without key enabled for QR render" (código 13253) é o
 *     que relatos públicos (2021 e 2024) mostram como HTTP 400 `bad_request`
 *     com `cause[0].code: 13253` — da API ANTIGA de pagamentos;
 *   - o formato exato na Orders API (a que o app usa) NÃO foi verificado: pode
 *     vir em `cause[]`, em `errors[]` ou só como texto. O reconhecedor lê os
 *     três e estes testes provam os três;
 *   - o 13253 já apareceu numa conta que TINHA chave (relato de 2021, sumiu no
 *     dia seguinte): é SINAL, não prova — por isso o reconhecedor só diz sim/não
 *     e quem o usa fala hedgeado com a cliente;
 *   - o 403 `PA_UNAUTHORIZED_RESULT_FROM_POLICIES` é, na tabela oficial da
 *     Orders API, "conta bloqueada e chaves revogadas": é credencial recusada
 *     (outro caminho, outra frase), NUNCA este reconhecedor.
 */
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  CODIGO_PIX_INDISPONIVEL_NA_LOJA,
  MENSAGEM_PIX_INDISPONIVEL_NA_LOJA,
  recusaPorContaSemChavePix,
} from "./mercadopago.ts";

Deno.test("conta sem chave Pix: o código e a frase combinados, hedgeados e em português simples", () => {
  assertEquals(CODIGO_PIX_INDISPONIVEL_NA_LOJA, "pix-indisponivel-na-loja");
  assertEquals(
    MENSAGEM_PIX_INDISPONIVEL_NA_LOJA,
    "Não conseguimos gerar o Pix agora. Fale com a loja ou escolha outro jeito de pagar.",
  );
  // O caso de 2021 mostra falso positivo: a frase NUNCA afirma a causa.
  for (const afirmacao of [/n[ãa]o ativou/i, /sem chave/i, /chave pix/i, /mercado pago/i]) {
    assertEquals(afirmacao.test(MENSAGEM_PIX_INDISPONIVEL_NA_LOJA), false, String(afirmacao));
  }
});

for (
  const [rotulo, corpo] of [
    // Formato dos relatos públicos (API antiga): cause[] com código numérico.
    [
      "cause[].code numérico 13253 (formato dos relatos de 2021/2024)",
      {
        message: "Collector user without key enabled for QR render",
        error: "bad_request",
        status: 400,
        cause: [{ code: 13253, description: "Collector user without key enabled for QR render", data: null }],
      },
    ],
    ["cause[].code 13253 sem nenhum texto", { error: "bad_request", cause: [{ code: 13253 }] }],
    ["cause[].code como STRING '13253'", { cause: [{ code: "13253" }] }],
    // Formato da Orders API (`errors[]`): o código pode vir como número ou texto.
    ["errors[].code numérico 13253", { errors: [{ code: 13253, message: "qualquer coisa" }] }],
    ["errors[].code '13253'", { errors: [{ code: "13253", details: ["x"] }] }],
    // Só texto: nenhum código reconhecível.
    [
      "errors[].message com a frase",
      { errors: [{ code: "bad_request", message: "Collector user without key enabled for QR render" }] },
    ],
    [
      "errors[].details com a frase",
      { errors: [{ code: "bad_request", details: ["Collector user without key enabled for QR render."] }] },
    ],
    ["message de topo com a frase, sem cause nem errors", { message: "Collector user without key enabled for QR render" }],
    ["frase em CAIXA ALTA", { message: "COLLECTOR USER WITHOUT KEY ENABLED FOR QR RENDER" }],
    ["frase dentro de texto maior", { message: "bad_request: Collector user without key enabled for QR render (13253)" }],
    ["cause[].description só com a frase", { cause: [{ description: "Collector user without key enabled for QR render" }] }],
    // O código certo no meio de outros erros.
    [
      "13253 depois de outros códigos",
      { errors: [{ code: "property_value" }, { code: 13253 }], cause: [{ code: 2062 }] },
    ],
  ] as const
) {
  Deno.test(`conta sem chave Pix: reconhece ${rotulo}`, () => {
    assertEquals(recusaPorContaSemChavePix(400, corpo), true);
  });
}

for (
  const [rotulo, corpo] of [
    ["400 comum de campo", { errors: [{ code: "property_value", message: "payer.email invalid" }] }],
    ["cartão: invalid_card_token", { errors: [{ code: "invalid_card_token", message: "Invalid card token" }] }],
    ["Payments: 2062 Invalid card token", { message: "Invalid card token", cause: [{ code: 2062 }] }],
    ["pagar a si mesma", { errors: [{ code: "invalid_users", message: "Invalid users involved" }] }],
    // Códigos que só PARECEM o 13253.
    ["código 132530", { cause: [{ code: 132530 }] }],
    ["código 1325", { cause: [{ code: 1325 }] }],
    ["código '13253x'", { cause: [{ code: "13253x" }] }],
    ["código ' 13253' com espaço", { cause: [{ code: " 13253" }] }],
    ["13253 como CHAVE do corpo e não como código", { 13253: "x", message: "bad request" }],
    ["13253 no campo `error` de topo (palavra-código, não é o campo de código)", { error: 13253 }],
    // Texto parecido, mas que NÃO é a frase: não inventar o que o MP não disse.
    ["só 'Collector user'", { message: "Collector user not found" }],
    ["'without key' sem o resto", { message: "request without key" }],
    ["'QR render' sem a chave", { message: "QR render failed" }],
    ["a frase partida entre dois campos", { message: "Collector user without key", errors: [{ message: "enabled for QR render" }] }],
  ] as const
) {
  Deno.test(`conta sem chave Pix: NÃO reconhece ${rotulo}`, () => {
    assertEquals(recusaPorContaSemChavePix(400, corpo), false);
  });
}

Deno.test("conta sem chave Pix: só o HTTP 400 vale — 403 PA_UNAUTHORIZED, outros 4xx, 5xx, rede e 2xx ficam como hoje", () => {
  const corpo = { cause: [{ code: 13253, description: "Collector user without key enabled for QR render" }] };
  for (const status of [0, 200, 201, 399, 401, 402, 403, 404, 408, 409, 422, 423, 429, 500, 502, 503, 400.5, NaN]) {
    assertEquals(recusaPorContaSemChavePix(status, corpo), false, `status ${status}`);
  }
  // O 403 da tabela oficial (conta bloqueada, chaves revogadas) é credencial recusada.
  assertEquals(
    recusaPorContaSemChavePix(403, {
      errors: [{ code: "PA_UNAUTHORIZED_RESULT_FROM_POLICIES", message: "A conta está bloqueada" }],
    }),
    false,
  );
  assertEquals(recusaPorContaSemChavePix(400, corpo), true);
});

Deno.test("conta sem chave Pix: corpo ausente, não-objeto ou lista não reconhece e não lança", () => {
  for (
    const corpo of [
      undefined,
      null,
      "Collector user without key enabled for QR render",
      13253,
      true,
      [],
      [{ cause: [{ code: 13253 }] }],
    ]
  ) {
    assertEquals(recusaPorContaSemChavePix(400, corpo), false, String(corpo));
  }
  // Campos com tipo errado são ignorados, nunca lançam.
  assertEquals(recusaPorContaSemChavePix(400, { errors: "x", cause: 3, message: 7 }), false);
  assertEquals(recusaPorContaSemChavePix(400, { errors: [null, 3, { details: [null, 5] }], cause: [null, "x", []] }), false);
  assertEquals(recusaPorContaSemChavePix(400, { errors: { code: 13253 }, cause: { code: 13253 } }), false);
});

Deno.test("conta sem chave Pix: o reconhecedor devolve só sim/não — a frase da cliente não carrega nada do corpo do MP", () => {
  const corpo = {
    message: "Collector user without key enabled for QR render",
    cause: [{ code: 13253 }],
    data: { payer: { email: "cliente@exemplo.com", identification: { number: "12345678909" } } },
  };
  assertEquals(recusaPorContaSemChavePix(400, corpo), true);
  assertEquals(MENSAGEM_PIX_INDISPONIVEL_NA_LOJA.includes("cliente@exemplo.com"), false);
  assertStringIncludes(MENSAGEM_PIX_INDISPONIVEL_NA_LOJA, "Fale com a loja");
});
