// @ts-nocheck
/**
 * webhook-mercadopago — o webhook ANOTA o dinheiro sem registro (02/12/2026).
 *
 * Hoje o webhook só escreve no LOG quando o MP diz que um pagamento foi aprovado (ou devolvido) e o app não o
 * conhece. O MP recebe 200, não reenvia, e ninguém mais olha. Este arquivo fixa as TRÊS anotações novas
 * (`anotar_pagamento_sem_registro`, origem 'webhook'), cada uma SEM mudar a resposta nem o log de antes:
 *   (B8)  aprovado SEM pedido (o ramo do #2391): anota 'aprovado_sem_pedido'; o aviso e o 200 ficam idênticos;
 *   (B9)  a RPC devolve 'divergente' ou 'inexistente': aprovado -> 'aprovado_sem_cobranca_gravada' /
 *         'aprovado_sem_pedido' (só anota); estornado -> 'estorno_sem_registro' (anota E avisa, chave própria);
 *   (B10) a RPC IGNORA um 'pago' (pedido já recusado/estornado): anota 'aprovado_em_pedido_encerrado' e avisa UMA vez.
 * A anotação que FALHA (função ainda não aplicada no banco, erro, exceção) nunca muda a resposta.
 *
 * NENHUMA chamada real: o banco é um dublê, o MP é um dublê, o push é um dublê.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";

const SEGREDO = "segredo-webhook-sem-registro";
const UUID_PEDIDO = "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b";
const ID_PAGAMENTO = "999";

type Linha = Record<string, unknown>;

async function comAmbiente<T>(fn: () => Promise<T>): Promise<T> {
  const base: Record<string, string> = { MP_WEBHOOK_SECRET: SEGREDO, MP_ACCESS_TOKEN: "token-de-teste" };
  const anteriores = Object.keys(base).map((k) => [k, Deno.env.get(k)] as const);
  for (const [k, v] of Object.entries(base)) Deno.env.set(k, v);
  try {
    return await fn();
  } finally {
    for (const [k, v] of anteriores) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

/** Captura console.* durante `fn` e devolve tudo que foi logado. */
async function comLogsCapturados<T>(fn: () => Promise<T>): Promise<{ resultado: T; logs: string[] }> {
  const reais = { log: console.log, warn: console.warn, error: console.error };
  const logs: string[] = [];
  const guardar = (...a: unknown[]) => {
    logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x) ?? String(x))).join(" "));
  };
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  try {
    return { resultado: await fn(), logs };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

async function assinar(dataId: string, ts: number, xRequestId: string): Promise<string> {
  const manifesto = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(SEGREDO), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const assinado = await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(manifesto));
  return Array.from(new Uint8Array(assinado)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function notificacao(dataId: string, tipo: string): Promise<Request> {
  const ts = Math.floor(Date.now() / 1000);
  const requestId = "req-sem-registro";
  const v1 = await assinar(dataId, ts, requestId);
  return new Request("http://localhost/webhook-mercadopago", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId },
    body: JSON.stringify({ type: tipo, data: { id: dataId } }),
  });
}

function casa(linha: Linha, filtros: Array<[string, unknown]>): boolean {
  return filtros.every(([coluna, valor]) => (Reflect.get(linha, coluna) ?? null) === valor);
}

type OpcoesDoBanco = {
  pedidos: Linha[];
  resultadoConfirmar?: string;
  anotar?: "nova" | "pgrst202" | "erro" | "lanca";
};

/** Banco dublê: só o que o webhook toca nestes cenários; qualquer outra tabela/RPC estoura (e o teste cai). */
function bancoFalso(opts: OpcoesDoBanco) {
  const chamadasRpc: Array<{ nome: string; args: Linha }> = [];
  const avisos = new Map<string, { enviado: boolean }>();
  const rpc = (nome: string, args: Linha) => {
    chamadasRpc.push({ nome, args });
    if (nome === "confirmar_pagamento") return Promise.resolve({ data: opts.resultadoConfirmar ?? "pago", error: null });
    if (nome === "anotar_pagamento_sem_registro") {
      if (opts.anotar === "pgrst202") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "nao existe" } });
      if (opts.anotar === "erro") return Promise.resolve({ data: null, error: { code: "23514", message: "check" } });
      if (opts.anotar === "lanca") throw new Error("rpc lançou (dublê)");
      return Promise.resolve({ data: "nova", error: null });
    }
    if (nome === "reservar_aviso_ao_lojista") {
      const chave = String(args.p_chave);
      const existente = avisos.get(chave);
      if (existente) return Promise.resolve({ data: existente.enviado ? "enviado" : "em_envio", error: null });
      avisos.set(chave, { enviado: false });
      return Promise.resolve({ data: "reservado", error: null });
    }
    if (nome === "confirmar_aviso_ao_lojista") {
      const existente = avisos.get(String(args.p_chave));
      if (existente) existente.enviado = true;
      return Promise.resolve({ data: Boolean(existente), error: null });
    }
    if (nome === "liberar_aviso_ao_lojista") return Promise.resolve({ data: avisos.delete(String(args.p_chave)), error: null });
    throw new Error(`rpc inesperada nos testes: ${nome}`);
  };
  const from = (tabela: string) => {
    if (tabela === "app_settings") {
      return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) };
    }
    if (tabela !== "marketplace_orders") throw new Error(`tabela inesperada nos testes: ${tabela}`);
    return {
      select(_colunas: string) {
        const filtros: Array<[string, unknown]> = [];
        const cadeia = {
          eq(coluna: string, valor: unknown) {
            filtros.push([coluna, valor]);
            return cadeia;
          },
          maybeSingle() {
            return Promise.resolve({ data: opts.pedidos.find((l) => casa(l, filtros)) ?? null, error: null });
          },
        };
        return cadeia;
      },
    };
  };
  return {
    supabase: { rpc, from },
    avisos,
    chamadasRpc,
    anotacoes: () => chamadasRpc.filter((c) => c.nome === "anotar_pagamento_sem_registro").map((c) => c.args),
    reservas: () => chamadasRpc.filter((c) => c.nome === "reservar_aviso_ao_lojista").map((c) => String(c.args.p_chave)),
  };
}

function pedido(extra: Linha = {}): Linha {
  return {
    id: UUID_PEDIDO,
    gateway_payment_id: ID_PAGAMENTO,
    total: 100,
    total_amount: 100,
    valor_estornado: 0,
    payment_status: "aguardando",
    paid_at: null,
    status: "pending",
    ...extra,
  };
}

/**
 * O pedido que tem OUTRA cobrança gravada: é o que faz uma devolução notificada por `payment` cair no ramo
 * "estorno de cobrança órfã" (o ledger NÃO é tocado) e seguir até `confirmar_pagamento` com 'estornado' — o único
 * jeito de um estorno chegar à RPC e ela dizer 'divergente'.
 */
const pedidoDeOutraCobranca = () => pedido({ gateway_payment_id: "555" });

const APROVADO = { id: 999, status: "approved", transaction_amount: 100, external_reference: UUID_PEDIDO };
const ESTORNADO = { id: 999, status: "refunded", transaction_amount: 100, external_reference: UUID_PEDIDO };

type Alerta = { title: string; body: string; url: string };

async function receber(banco: ReturnType<typeof bancoFalso>, corpoDoMp: Linha) {
  const alertas: Alerta[] = [];
  const { resultado, logs } = await comLogsCapturados(() =>
    comAmbiente(async () =>
      handler(await notificacao(ID_PAGAMENTO, "payment"), {
        supabase: banco.supabase,
        fetchImpl: () => Promise.resolve(new Response(JSON.stringify(corpoDoMp), { status: 200 })),
        enviarPush: () => Promise.resolve(),
        enviarComprovante: () => Promise.resolve(),
        enviarAvisoAtrasado: () => Promise.resolve(),
        enviarPushContado: ({ aviso }: { aviso: Alerta }) => {
          alertas.push(aviso);
          return Promise.resolve(1);
        },
        dormir: () => Promise.resolve(),
      } as never)
    )
  );
  return { status: resultado.status, corpo: await resultado.json(), alertas, logs };
}

// ── (B8) aprovado SEM pedido ─────────────────────────────────────────────

Deno.test("(B8) aprovado sem pedido: anota 'aprovado_sem_pedido' (5 parâmetros, origem 'webhook') e o aviso e o 200 ficam IDÊNTICOS aos do #2391", async () => {
  const banco = bancoFalso({ pedidos: [] });
  const r = await receber(banco, { ...APROVADO, transaction_amount: 180 });
  assertEquals(r.status, 200);
  assertEquals(r.corpo, { ok: true, ignorado: "pagamento aprovado sem pedido" });
  assertEquals(banco.anotacoes(), [{
    p_tipo: "aprovado_sem_pedido",
    p_pedido_id: UUID_PEDIDO,
    p_mp_id: ID_PAGAMENTO,
    p_valor: "180.00",
    p_origem: "webhook",
  }]);
  assertEquals(r.alertas.length, 1);
  assertEquals(r.alertas[0].title, "Pagamento aprovado sem pedido");
  assert(r.alertas[0].body.includes("R$ 180,00") && r.alertas[0].body.includes("devolva") && r.alertas[0].body.includes("refaça"));
  assertEquals(r.alertas[0].url, "/admin-orders");
  assertEquals(banco.reservas(), [`pagamento_sem_pedido:${UUID_PEDIDO}:${ID_PAGAMENTO}`], "a chave do #2391, intacta");
  assert(r.logs.some((l) => l.includes("SEM pedido")), "o log técnico de antes continua");
});

Deno.test("(B8) a anotação que falha (PGRST202, erro, lança) NÃO muda a resposta nem o aviso", async () => {
  const base = await receber(bancoFalso({ pedidos: [] }), { ...APROVADO, transaction_amount: 180 });
  for (const anotar of ["pgrst202", "erro", "lanca"] as const) {
    const banco = bancoFalso({ pedidos: [], anotar });
    const r = await receber(banco, { ...APROVADO, transaction_amount: 180 });
    assertEquals(r.status, base.status, anotar);
    assertEquals(r.corpo, base.corpo, anotar);
    assertEquals(r.alertas, base.alertas, anotar);
    assertEquals(banco.anotacoes().length, 1, anotar);
  }
});

Deno.test("(B8) sem valor legível: anota com valor nulo (nunca 'R$ 0,00')", async () => {
  const banco = bancoFalso({ pedidos: [] });
  const { transaction_amount: _ignorado, ...semValor } = APROVADO;
  await receber(banco, semValor);
  assertEquals(banco.anotacoes().length, 1);
  assertEquals(banco.anotacoes()[0].p_valor, null);
});

Deno.test("(B8) reentrega do MP: anota de novo (a função SQL soma `vezes`) e o aviso NÃO se repete", async () => {
  const banco = bancoFalso({ pedidos: [] });
  const primeira = await receber(banco, APROVADO);
  const segunda = await receber(banco, APROVADO);
  assertEquals(primeira.alertas.length, 1);
  assertEquals(segunda.alertas.length, 0);
  assertEquals(banco.anotacoes().length, 2);
});

Deno.test("(B8) pagamento que NÃO é aprovação (pendente) e sem pedido: não anota", async () => {
  const banco = bancoFalso({ pedidos: [] });
  await receber(banco, { ...APROVADO, status: "pending" });
  assertEquals(banco.anotacoes(), []);
});

Deno.test("(B8) CONTROLE: pedido que EXISTE com total ilegível segue com o aviso de antes e NÃO anota", async () => {
  const banco = bancoFalso({ pedidos: [pedido({ total: 0, total_amount: null })] });
  const r = await receber(banco, APROVADO);
  assertEquals(r.corpo.ignorado, "total do pedido inválido");
  assertEquals(banco.anotacoes(), []);
});

// ── (B9) a RPC devolve 'divergente' ou 'inexistente' ─────────────────────

Deno.test("(B9) aprovado + 'divergente': anota 'aprovado_sem_cobranca_gravada' (só anota, sem aviso novo); log e resposta iguais aos de antes", async () => {
  const banco = bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "divergente" });
  const r = await receber(banco, APROVADO);
  assertEquals(r.status, 200);
  assertEquals(r.corpo, { ok: true, resultado: "divergente" });
  assertEquals(banco.anotacoes(), [{
    p_tipo: "aprovado_sem_cobranca_gravada",
    p_pedido_id: UUID_PEDIDO,
    p_mp_id: ID_PAGAMENTO,
    p_valor: "100.00",
    p_origem: "webhook",
  }]);
  assertEquals(r.alertas, [], "só a varredura avisa 'sem cobrança gravada' (a chave é a mesma, nunca em dobro)");
  assert(r.logs.some((l) => l.includes("confirmar_pagamento devolveu resultado inesperado")), "o log de antes continua");
});

Deno.test("(B9) aprovado + 'inexistente': anota 'aprovado_sem_pedido' (só anota)", async () => {
  const banco = bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "inexistente" });
  const r = await receber(banco, APROVADO);
  assertEquals(r.corpo, { ok: true, resultado: "inexistente" });
  assertEquals(banco.anotacoes().map((a) => a.p_tipo), ["aprovado_sem_pedido"]);
  assertEquals(r.alertas, []);
});

for (const resultadoConfirmar of ["divergente", "inexistente"]) {
  Deno.test(`(B9) estornado + '${resultadoConfirmar}': anota 'estorno_sem_registro' E avisa (chave própria por cobrança); resposta igual`, async () => {
    const banco = bancoFalso({ pedidos: resultadoConfirmar === "inexistente" ? [] : [pedidoDeOutraCobranca()], resultadoConfirmar });
    const r = await receber(banco, ESTORNADO);
    assertEquals(r.status, 200, r.logs.join("\n"));
    assertEquals(r.corpo, { ok: true, resultado: resultadoConfirmar });
    assertEquals(banco.anotacoes().map((a) => a.p_tipo), ["estorno_sem_registro"]);
    assertEquals(banco.anotacoes()[0].p_origem, "webhook");
    assertEquals(r.alertas.length, 1);
    assertEquals(r.alertas[0].title, "Devolução do Mercado Pago para conferir");
    assert(/confira no painel do Mercado Pago/i.test(r.alertas[0].body));
    assert(!/devolva|vamos|tentando novamente|resolvid/i.test(r.alertas[0].body), r.alertas[0].body);
    assertEquals(r.alertas[0].url, `/admin-orders?id=${encodeURIComponent(UUID_PEDIDO)}`);
    assertEquals(banco.reservas(), [`pagamento_sem_registro:${ID_PAGAMENTO}`]);
  });
}

Deno.test("(B9) a anotação que falha NÃO muda a resposta, nem o aviso do estorno", async () => {
  for (const [status, resultadoConfirmar] of [[APROVADO, "divergente"], [APROVADO, "inexistente"], [ESTORNADO, "divergente"]] as const) {
    const pedidos = () => status === ESTORNADO ? [pedidoDeOutraCobranca()] : [pedido()];
    const base = await receber(bancoFalso({ pedidos: pedidos(), resultadoConfirmar }), status);
    assertEquals(base.status, 200, base.logs.join("\n"));
    for (const anotar of ["pgrst202", "erro", "lanca"] as const) {
      const r = await receber(bancoFalso({ pedidos: pedidos(), resultadoConfirmar, anotar }), status);
      assertEquals(r.status, base.status);
      assertEquals(r.corpo, base.corpo);
      assertEquals(r.alertas, base.alertas);
    }
  }
});

Deno.test("(B9) o que não é dinheiro sem registro NÃO anota: pagamento pendente com 'divergente'", async () => {
  const banco = bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "divergente" });
  await receber(banco, { ...APROVADO, status: "pending" });
  assertEquals(banco.anotacoes(), []);
});

Deno.test("(B9) o aviso do estorno sem registro não se repete na reentrega do MP", async () => {
  const banco = bancoFalso({ pedidos: [pedidoDeOutraCobranca()], resultadoConfirmar: "divergente" });
  const a = await receber(banco, ESTORNADO);
  const b = await receber(banco, ESTORNADO);
  assertEquals(a.alertas.length, 1);
  assertEquals(b.alertas.length, 0);
});

// ── (B10) a RPC IGNORA um pagamento aprovado ─────────────────────────────

Deno.test("(B10) pago que a RPC IGNOROU: anota 'aprovado_em_pedido_encerrado' e avisa UMA vez; resposta igual", async () => {
  const banco = bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "ignorado" });
  const r = await receber(banco, APROVADO);
  assertEquals(r.status, 200);
  assertEquals(r.corpo, { ok: true, resultado: "ignorado" });
  assertEquals(banco.anotacoes(), [{
    p_tipo: "aprovado_em_pedido_encerrado",
    p_pedido_id: UUID_PEDIDO,
    p_mp_id: ID_PAGAMENTO,
    p_valor: "100.00",
    p_origem: "webhook",
  }]);
  assertEquals(r.alertas.length, 1);
  assertEquals(r.alertas[0].title, "Pagamento precisa de conferência");
  assert(r.alertas[0].body.includes("R$ 100,00") && /confira no painel do Mercado Pago/i.test(r.alertas[0].body));
  assert(!/devolva|vamos|tentando novamente|resolvid/i.test(r.alertas[0].body), r.alertas[0].body);
  assertEquals(banco.reservas(), [`pagamento_sem_registro:${ID_PAGAMENTO}`]);
  assert(r.logs.some((l) => l.includes("devolveu 'ignorado' para um pagamento APROVADO")), "o log de antes continua");
});

Deno.test("(B10) reentrega do MP: o aviso não se repete (uma vez só por cobrança)", async () => {
  const banco = bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "ignorado" });
  const a = await receber(banco, APROVADO);
  const b = await receber(banco, APROVADO);
  assertEquals(a.alertas.length, 1);
  assertEquals(b.alertas.length, 0);
  assertEquals(banco.anotacoes().length, 2, "anota de novo: a função SQL soma `vezes`");
});

Deno.test("(B10) a anotação que falha NÃO muda a resposta nem o aviso", async () => {
  const base = await receber(bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "ignorado" }), APROVADO);
  for (const anotar of ["pgrst202", "erro", "lanca"] as const) {
    const r = await receber(bancoFalso({ pedidos: [pedido()], resultadoConfirmar: "ignorado", anotar }), APROVADO);
    assertEquals(r.corpo, base.corpo);
    assertEquals(r.alertas, base.alertas);
  }
});

Deno.test("(B10) 'ignorado' que NÃO é um pago (pendente, estornado) e 'ja_pago' NÃO anotam nem avisam", async () => {
  for (const [status, resultadoConfirmar] of [[{ ...APROVADO, status: "pending" }, "ignorado"], [ESTORNADO, "ignorado"], [APROVADO, "ja_pago"], [APROVADO, "pago"]] as const) {
    const banco = bancoFalso({ pedidos: [status === ESTORNADO ? pedidoDeOutraCobranca() : pedido()], resultadoConfirmar });
    const r = await receber(banco, status);
    assertEquals(r.status, 200, r.logs.join("\n"));
    assertEquals(banco.anotacoes(), [], `${status.status}/${resultadoConfirmar}`);
    assertEquals(r.alertas.filter((a) => a.title === "Pagamento precisa de conferência"), [], `${status.status}/${resultadoConfirmar}`);
  }
});

// ── nada de dado da cliente ──────────────────────────────────────────────

Deno.test("nenhuma anotação, aviso ou log leva e-mail, CPF ou nome do pagador", async () => {
  const comPagador = { payer: { email: "pagadora@exemplo.com", identification: { number: "12345678900" }, first_name: "Maria" } };
  for (
    const [pedidos, corpo, resultadoConfirmar] of [
      [[], { ...APROVADO, ...comPagador }, "pago"],
      [[pedido()], { ...APROVADO, ...comPagador }, "divergente"],
      [[pedidoDeOutraCobranca()], { ...ESTORNADO, ...comPagador }, "divergente"],
      [[pedido()], { ...APROVADO, ...comPagador }, "ignorado"],
    ] as const
  ) {
    const banco = bancoFalso({ pedidos: [...pedidos], resultadoConfirmar });
    const r = await receber(banco, corpo);
    const todo = JSON.stringify(banco.anotacoes()) + JSON.stringify(r.alertas) + r.logs.join("\n");
    assert(!todo.includes("pagadora@exemplo.com") && !todo.includes("12345678900") && !todo.includes("Maria"), todo);
  }
});
