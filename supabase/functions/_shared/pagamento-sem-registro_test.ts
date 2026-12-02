// @ts-nocheck
/**
 * Pagamento sem registro (02/12/2026) — a anotação do dinheiro que o Mercado Pago recebeu e o app não conhece.
 *
 * O que este arquivo fixa:
 *   (B1) `anotarPagamentoSemRegistro` chama a RPC `anotar_pagamento_sem_registro` com os 5 parâmetros e NUNCA lança:
 *        erro do banco, `PGRST202` (a função ainda não existe no banco: migration por aplicar), exceção síncrona,
 *        promessa rejeitada, resposta que não é 'nova'/'repetida' e prazo estourado devolvem 'falhou'; o log leva só
 *        o CÓDIGO do erro (nunca a mensagem, que pode carregar dado). Valor ilegível/negativo/enorme vai como null e
 *        o valor legível vai como TEXTO ("50.00"), nunca como decimal de JS. `pedido_id` que não é UUID vai como null.
 *        Cobrança sem identificador (a chave da linha) nem chama o banco.
 *   (B2) a chave do aviso (a do #2391 para "sem pedido"; UMA chave por cobrança para os demais tipos), o texto (sem
 *        promessa de ação, sem "devolva", sem dado da cliente), o link e a repasse de `exigirReserva`.
 *
 * NENHUMA chamada real: o banco é um dublê, o push é um dublê.
 */
import { assert, assertEquals, assertNotEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  anotarPagamentoSemRegistro,
  avisarPagamentoSemRegistro,
  chaveDoAvisoSemRegistro,
  montarAvisoSemRegistro,
  TETO_DA_ANOTACAO_MS,
  TIPOS_SEM_REGISTRO,
  tipoDoDesfechoSemRegistro,
} from "./pagamento-sem-registro.ts";

globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const PEDIDO = "3f2b8c1e-7a4d-4e6b-9c1a-5d2e8f0a1b2c";
const ORDER_ID = "ORD01JP84C939T20S0P1DN382FQ6K";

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

/** Banco dublê: só `rpc`, que registra as chamadas e responde o que o teste mandar. */
function bancoQueResponde(resposta: (nome: string, args: any) => unknown) {
  const chamadas: Array<{ nome: string; args: any }> = [];
  const supabase = {
    rpc: (nome: string, args: any) => {
      chamadas.push({ nome, args });
      return resposta(nome, args);
    },
  };
  return { supabase, chamadas };
}

const base = { tipo: "aprovado_sem_pedido", pedidoId: PEDIDO, mpId: ORDER_ID, valor: 50, origem: "varredura" } as const;

// ── (B1) a chamada da RPC ────────────────────────────────────────────────

Deno.test("(B1) chama a RPC com exatamente os 5 parâmetros e devolve 'nova'", async () => {
  const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
  const r = await anotarPagamentoSemRegistro({ supabase, ...base });
  assertEquals(r, "nova");
  assertEquals(chamadas.length, 1);
  assertEquals(chamadas[0].nome, "anotar_pagamento_sem_registro");
  assertEquals(chamadas[0].args, {
    p_tipo: "aprovado_sem_pedido",
    p_pedido_id: PEDIDO,
    p_mp_id: ORDER_ID,
    p_valor: "50.00",
    p_origem: "varredura",
  });
});

Deno.test("(B1) 'repetida' passa adiante", async () => {
  const { supabase } = bancoQueResponde(() => Promise.resolve({ data: "repetida", error: null }));
  assertEquals(await anotarPagamentoSemRegistro({ supabase, ...base }), "repetida");
});

Deno.test("(B1) os 5 tipos e as 3 origens aceitos são exatamente os da migration", async () => {
  assertEquals([...TIPOS_SEM_REGISTRO], [
    "aprovado_sem_pedido",
    "aprovado_sem_cobranca_gravada",
    "aprovado_nao_confirmado",
    "aprovado_em_pedido_encerrado",
    "estorno_sem_registro",
  ]);
  for (const origem of ["webhook", "varredura", "reconciliacao"]) {
    const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
    assertEquals(await anotarPagamentoSemRegistro({ supabase, ...base, origem }), "nova");
    assertEquals(chamadas[0].args.p_origem, origem);
  }
});

const VALORES: Array<[string, unknown, string | null]> = [
  ["inteiro", 50, "50.00"],
  ["uma casa", 12.5, "12.50"],
  ["duas casas", 19.99, "19.99"],
  ["zero (o CHECK da tabela aceita >= 0)", 0, "0.00"],
  ["texto numérico", "19.9", "19.90"],
  ["texto com espaço em volta", " 7 ", "7.00"],
  ["decimal de JS (0.1 + 0.2) vira dois algarismos exatos", 0.1 + 0.2, "0.30"],
  ["negativo", -1, null],
  ["negativo em texto", "-0.01", null],
  ["NaN", Number.NaN, null],
  ["Infinity", Number.POSITIVE_INFINITY, null],
  ["texto não numérico", "abc", null],
  ["texto vazio", "", null],
  ["só espaços", "   ", null],
  ["nulo", null, null],
  ["indefinido", undefined, null],
  ["objeto", { a: 1 }, null],
  ["booleano", true, null],
  ["maior que numeric(12,2)", 1e12, null],
  ["notação científica enorme", 1e21, null],
];
for (const [nome, entrada, esperado] of VALORES) {
  Deno.test(`(B1) valor ${nome}: vai como ${esperado === null ? "null" : `texto "${esperado}"`}`, async () => {
    const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
    assertEquals(await anotarPagamentoSemRegistro({ supabase, ...base, valor: entrada }), "nova");
    assertEquals(chamadas[0].args.p_valor, esperado);
  });
}

Deno.test("(B1) pedido_id que não é UUID vai como null (a coluna é uuid e sem chave estrangeira)", async () => {
  for (const pedidoId of ["ext_ref_1234", "", "   ", null, undefined, 42, "3f2b8c1e-7a4d-4e6b-9c1a", `${PEDIDO}x`]) {
    const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
    assertEquals(await anotarPagamentoSemRegistro({ supabase, ...base, pedidoId }), "nova");
    assertEquals(chamadas[0].args.p_pedido_id, null, `pedido_id ${String(pedidoId)} deveria virar null`);
  }
});

Deno.test("(B1) UUID em maiúsculas é UUID e passa", async () => {
  const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
  await anotarPagamentoSemRegistro({ supabase, ...base, pedidoId: PEDIDO.toUpperCase() });
  assertEquals(chamadas[0].args.p_pedido_id, PEDIDO.toUpperCase());
});

Deno.test("(B1) cobrança sem identificador (a chave da linha) nem chama o banco: 'falhou'", async () => {
  for (const mpId of ["", "   ", null, undefined, {}, [], Number.NaN, 0, -3]) {
    const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
    const { resultado } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base, mpId }));
    assertEquals(resultado, "falhou", `mpId ${JSON.stringify(mpId)}`);
    assertEquals(chamadas.length, 0);
  }
});

Deno.test("(B1) identificador numérico (pagamento clássico) vira texto", async () => {
  const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
  await anotarPagamentoSemRegistro({ supabase, ...base, mpId: 123456789012 });
  assertEquals(chamadas[0].args.p_mp_id, "123456789012");
});

Deno.test("(B1) tipo ou origem fora da lista (erro de quem chama) nem chama o banco: 'falhou'", async () => {
  for (const mudar of [{ tipo: "qualquer" }, { tipo: undefined }, { origem: "tela" }, { origem: undefined }]) {
    const { supabase, chamadas } = bancoQueResponde(() => Promise.resolve({ data: "nova", error: null }));
    const { resultado } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base, ...mudar }));
    assertEquals(resultado, "falhou");
    assertEquals(chamadas.length, 0);
  }
});

// ── (B1) tudo que falha vira 'falhou' e nunca lança ─────────────────────

Deno.test("(B1) PGRST202 (a função ainda não existe no banco): 'falhou', e o log leva só o código", async () => {
  const mensagem = "Could not find the function public.anotar_pagamento_sem_registro(p_mp_id) com cliente@exemplo.com";
  const { supabase } = bancoQueResponde(() => Promise.resolve({ data: null, error: { code: "PGRST202", message: mensagem } }));
  const { resultado, logs } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
  assertEquals(resultado, "falhou");
  const todo = logs.join("\n");
  assert(todo.includes("PGRST202"), "o código é o que fica no log");
  assert(!todo.includes("cliente@exemplo.com"), "a mensagem do erro nunca vai ao log");
  assert(!todo.includes(mensagem));
});

Deno.test("(B1) outro erro do banco: 'falhou', log só com o código", async () => {
  const { supabase } = bancoQueResponde(() =>
    Promise.resolve({ data: null, error: { code: "23514", message: "violação com 12345678900 dentro" } })
  );
  const { resultado, logs } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
  assertEquals(resultado, "falhou");
  assert(logs.join("\n").includes("23514"));
  assert(!logs.join("\n").includes("12345678900"));
});

Deno.test("(B1) erro sem código aproveitável: 'falhou' com 'sem_codigo' (texto livre nunca vira código)", async () => {
  const { supabase } = bancoQueResponde(() =>
    Promise.resolve({ data: null, error: { code: "isto é texto livre muito longo com dados", message: "x" } })
  );
  const { resultado, logs } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
  assertEquals(resultado, "falhou");
  assert(logs.join("\n").includes("sem_codigo"));
  assert(!logs.join("\n").includes("texto livre"));
});

Deno.test("(B1) exceção síncrona dentro do rpc: 'falhou', não lança", async () => {
  const { supabase } = bancoQueResponde(() => {
    throw new Error("rede caiu com token-secreto-123");
  });
  const { resultado, logs } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
  assertEquals(resultado, "falhou");
  assert(!logs.join("\n").includes("token-secreto-123"), "a mensagem da exceção nunca vai ao log");
});

Deno.test("(B1) promessa rejeitada: 'falhou', não lança", async () => {
  const { supabase } = bancoQueResponde(() => Promise.reject(new Error("banco caiu")));
  const { resultado } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
  assertEquals(resultado, "falhou");
});

Deno.test("(B1) banco ausente ou sem rpc: 'falhou', não lança", async () => {
  for (const supabase of [undefined, null, {}, { rpc: 5 }]) {
    const { resultado } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
    assertEquals(resultado, "falhou");
  }
});

Deno.test("(B1) resposta que não é 'nova' nem 'repetida': 'falhou' (não dá para afirmar que gravou)", async () => {
  for (const data of [null, undefined, "", "ok", "NOVA", 1, true, { a: 1 }]) {
    const { supabase } = bancoQueResponde(() => Promise.resolve({ data, error: null }));
    const { resultado } = await comLogsCapturados(() => anotarPagamentoSemRegistro({ supabase, ...base }));
    assertEquals(resultado, "falhou", `data ${JSON.stringify(data)}`);
  }
});

Deno.test("(B1) prazo: banco que não responde devolve 'falhou' no teto e não prende quem chamou", async () => {
  const { supabase } = bancoQueResponde(() => new Promise(() => {}));
  const antes = performance.now();
  const { resultado, logs } = await comLogsCapturados(() =>
    anotarPagamentoSemRegistro({ supabase, ...base, tetoMs: 40 })
  );
  assertEquals(resultado, "falhou");
  assert(performance.now() - antes < 1_000, "voltou no teto, não ficou esperando");
  assert(logs.join("\n").includes("prazo"));
});

Deno.test("(B1) o teto padrão da anotação é curto (3 s): uma anotação lenta não come a rodada", () => {
  assertEquals(TETO_DA_ANOTACAO_MS, 3_000);
});

Deno.test("(B1) chamar duas vezes repassa o que o banco diz (idempotência mora na função SQL)", async () => {
  let n = 0;
  const { supabase } = bancoQueResponde(() => Promise.resolve({ data: ++n === 1 ? "nova" : "repetida", error: null }));
  assertEquals(await anotarPagamentoSemRegistro({ supabase, ...base }), "nova");
  assertEquals(await anotarPagamentoSemRegistro({ supabase, ...base }), "repetida");
});

// ── (B2) chave, texto e link do aviso ───────────────────────────────────

Deno.test("(B2) a chave de 'aprovado sem pedido' é EXATAMENTE a do #2391 (pedido:cobrança)", () => {
  assertEquals(
    chaveDoAvisoSemRegistro({ tipo: "aprovado_sem_pedido", pedidoId: PEDIDO, mpId: ORDER_ID }),
    `pagamento_sem_pedido:${PEDIDO}:${ORDER_ID}`,
  );
});

Deno.test("(B2) os outros tipos usam UMA chave por cobrança, sem o pedido, igual para webhook e varredura", () => {
  for (const tipo of TIPOS_SEM_REGISTRO.filter((t) => t !== "aprovado_sem_pedido")) {
    const chave = chaveDoAvisoSemRegistro({ tipo, pedidoId: PEDIDO, mpId: ORDER_ID });
    assertEquals(chave, `pagamento_sem_registro:${ORDER_ID}`);
    assertEquals(chaveDoAvisoSemRegistro({ tipo, pedidoId: "outro", mpId: ORDER_ID }), chave, "o pedido não entra");
  }
});

Deno.test("(B2) tipos diferentes da MESMA cobrança colidem de propósito (um aviso só por cobrança)", () => {
  const a = chaveDoAvisoSemRegistro({ tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, mpId: ORDER_ID });
  const b = chaveDoAvisoSemRegistro({ tipo: "aprovado_sem_cobranca_gravada", pedidoId: PEDIDO, mpId: ORDER_ID });
  assertEquals(a, b);
  assertNotEquals(a, chaveDoAvisoSemRegistro({ tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, mpId: "ORD0OUTRA" }));
});

const PROMESSAS = /devolva|devolver|vamos|tentando novamente|resolvid|refa[cç]a|reembols/i;

Deno.test("(B2) texto: sem promessa de ação, sem 'devolva', só valor, número e 'confira no painel do Mercado Pago'", () => {
  for (const tipo of TIPOS_SEM_REGISTRO) {
    const aviso = montarAvisoSemRegistro({ tipo, pedidoId: PEDIDO, valor: 1234.5 });
    const texto = `${aviso.title} ${aviso.body}`;
    assert(!PROMESSAS.test(texto), `${tipo}: promete ação: ${texto}`);
    assert(/confira no painel do Mercado Pago/i.test(aviso.body), `${tipo}: falta "confira no painel"`);
    assert(aviso.title.length > 0 && aviso.title.length <= 60);
    assert(!/@|\d{11}/.test(texto.replace("1.234,50", "")), `${tipo}: parece dado pessoal`);
  }
});

Deno.test("(B2) 'aprovado sem pedido' diz que pode ser de outro canal da mesma conta (a conta do MP pode ser compartilhada)", () => {
  const aviso = montarAvisoSemRegistro({ tipo: "aprovado_sem_pedido", pedidoId: PEDIDO, valor: 50 });
  assert(/outro canal da mesma conta/i.test(aviso.body));
});

Deno.test("(B2) valor em reais quando legível; sem valor, o texto não inventa", () => {
  const com = montarAvisoSemRegistro({ tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, valor: 1234.5 });
  assert(com.body.includes("R$ 1.234,50"), com.body);
  for (const valor of [null, undefined, -5, Number.NaN, "abc", 0]) {
    const sem = montarAvisoSemRegistro({ tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, valor });
    assert(!sem.body.includes("R$"), `valor ${String(valor)} não deveria aparecer: ${sem.body}`);
  }
});

Deno.test("(B2) o número do pedido é o que a lojista vê (6 últimos caracteres do identificador)", () => {
  const aviso = montarAvisoSemRegistro({ tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, valor: 10 });
  assert(aviso.body.includes(`#${PEDIDO.slice(-6).toUpperCase()}`), aviso.body);
});

Deno.test("(B2) link: sem pedido na tela, /admin-orders; com pedido, /admin-orders?id=", () => {
  assertEquals(montarAvisoSemRegistro({ tipo: "aprovado_sem_pedido", pedidoId: PEDIDO, valor: 1 }).url, "/admin-orders");
  for (const tipo of TIPOS_SEM_REGISTRO.filter((t) => t !== "aprovado_sem_pedido")) {
    assertEquals(
      montarAvisoSemRegistro({ tipo, pedidoId: PEDIDO, valor: 1 }).url,
      `/admin-orders?id=${encodeURIComponent(PEDIDO)}`,
    );
    assertEquals(montarAvisoSemRegistro({ tipo, pedidoId: "nao-uuid", valor: 1 }).url, "/admin-orders");
    assertEquals(montarAvisoSemRegistro({ tipo, pedidoId: null, valor: 1 }).url, "/admin-orders");
  }
});

Deno.test("(B2) pedido que não é UUID não vira número no texto nem entra no link", () => {
  const aviso = montarAvisoSemRegistro({ tipo: "aprovado_nao_confirmado", pedidoId: "<script>", valor: 1 });
  assert(!aviso.body.includes("<script>") && !aviso.url.includes("script"));
});

/** Banco + push dublês para o aviso: a reserva segue a semântica de `reservar_aviso_ao_lojista`. */
function bancoDoAviso(opcoes: { reservaFalha?: boolean } = {}) {
  const estados = new Map<string, string>();
  const rpcs: Array<{ nome: string; chave?: string }> = [];
  const supabase = {
    rpc: (nome: string, args: any) => {
      rpcs.push({ nome, chave: args?.p_chave });
      if (nome === "reservar_aviso_ao_lojista") {
        if (opcoes.reservaFalha) return Promise.resolve({ data: null, error: { message: "fora do ar" } });
        const atual = estados.get(args.p_chave);
        if (atual === "enviado") return Promise.resolve({ data: "enviado", error: null });
        estados.set(args.p_chave, "reservado");
        return Promise.resolve({ data: "reservado", error: null });
      }
      if (nome === "confirmar_aviso_ao_lojista") estados.set(args.p_chave, "enviado");
      if (nome === "liberar_aviso_ao_lojista") estados.delete(args.p_chave);
      return Promise.resolve({ data: true, error: null });
    },
  };
  return { supabase, estados, rpcs };
}

Deno.test("(B2) avisa UMA vez por cobrança: a 2ª chamada com a mesma chave não repete o push", async () => {
  const { supabase, estados } = bancoDoAviso();
  const avisos: any[] = [];
  const enviarPushContado = ({ aviso }) => {
    avisos.push(aviso);
    return Promise.resolve(1);
  };
  const args = { supabase, enviarPushContado, tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, mpId: ORDER_ID, valor: 50 };
  await avisarPagamentoSemRegistro(args);
  await avisarPagamentoSemRegistro(args);
  assertEquals(avisos.length, 1);
  assertEquals(estados.get(`pagamento_sem_registro:${ORDER_ID}`), "enviado");
});

Deno.test("(B2) entrega zero libera a reserva (volta a tentar na hora seguinte)", async () => {
  const { supabase, estados } = bancoDoAviso();
  let n = 0;
  const enviarPushContado = () => Promise.resolve(n++ === 0 ? 0 : 1);
  const args = { supabase, enviarPushContado, tipo: "aprovado_nao_confirmado", pedidoId: PEDIDO, mpId: ORDER_ID, valor: 50 };
  await avisarPagamentoSemRegistro(args);
  assertEquals(estados.has(`pagamento_sem_registro:${ORDER_ID}`), false, "liberada");
  await avisarPagamentoSemRegistro(args);
  assertEquals(n, 2);
  assertEquals(estados.get(`pagamento_sem_registro:${ORDER_ID}`), "enviado");
});

Deno.test("(B2) exigirReserva é repassado: reserva que falha + exigirReserva = NENHUM push; sem exigir = avisa (falha aberta)", async () => {
  for (const [exigirReserva, esperado] of [[true, 0], [false, 1], [undefined, 1]] as const) {
    const { supabase } = bancoDoAviso({ reservaFalha: true });
    let enviados = 0;
    await comLogsCapturados(() =>
      avisarPagamentoSemRegistro({
        supabase,
        enviarPushContado: () => {
          enviados++;
          return Promise.resolve(1);
        },
        tipo: "aprovado_nao_confirmado",
        pedidoId: PEDIDO,
        mpId: ORDER_ID,
        valor: 50,
        exigirReserva,
      })
    );
    assertEquals(enviados, esperado, `exigirReserva=${exigirReserva}`);
  }
});

Deno.test("(B2) o aviso usa a chave e o texto montados (e o 'sem pedido' usa a chave do #2391)", async () => {
  const { supabase, rpcs } = bancoDoAviso();
  const avisos: any[] = [];
  await avisarPagamentoSemRegistro({
    supabase,
    enviarPushContado: ({ aviso }) => {
      avisos.push(aviso);
      return Promise.resolve(1);
    },
    tipo: "aprovado_sem_pedido",
    pedidoId: PEDIDO,
    mpId: ORDER_ID,
    valor: 50,
    exigirReserva: true,
  });
  assertEquals(rpcs[0], { nome: "reservar_aviso_ao_lojista", chave: `pagamento_sem_pedido:${PEDIDO}:${ORDER_ID}` });
  assertEquals(avisos[0], montarAvisoSemRegistro({ tipo: "aprovado_sem_pedido", pedidoId: PEDIDO, valor: 50 }));
});

Deno.test("(B2) push que lança ou banco que lança: o aviso nunca lança", async () => {
  const { supabase } = bancoDoAviso();
  await comLogsCapturados(() =>
    avisarPagamentoSemRegistro({
      supabase,
      enviarPushContado: () => {
        throw new Error("push caiu");
      },
      tipo: "aprovado_nao_confirmado",
      pedidoId: PEDIDO,
      mpId: ORDER_ID,
      valor: 1,
      exigirReserva: true,
    })
  );
  await comLogsCapturados(() =>
    avisarPagamentoSemRegistro({
      supabase: { rpc: () => { throw new Error("banco caiu"); } },
      enviarPushContado: () => Promise.resolve(1),
      tipo: "aprovado_nao_confirmado",
      pedidoId: PEDIDO,
      mpId: ORDER_ID,
      valor: 1,
    })
  );
});

Deno.test("(B2) o aviso corre contra um teto: push que não volta não prende quem chamou", async () => {
  const { supabase } = bancoDoAviso();
  const antes = performance.now();
  await comLogsCapturados(() =>
    avisarPagamentoSemRegistro({
      supabase,
      enviarPushContado: () => new Promise(() => {}),
      tipo: "aprovado_nao_confirmado",
      pedidoId: PEDIDO,
      mpId: ORDER_ID,
      valor: 1,
      exigirReserva: true,
      tetoMs: 40,
    })
  );
  assert(performance.now() - antes < 1_000);
});

Deno.test("(B2) cobrança sem identificador não avisa (a chave seria 'pagamento_sem_registro:')", async () => {
  const { supabase, rpcs } = bancoDoAviso();
  let enviados = 0;
  await comLogsCapturados(() =>
    avisarPagamentoSemRegistro({
      supabase,
      enviarPushContado: () => {
        enviados++;
        return Promise.resolve(1);
      },
      tipo: "aprovado_nao_confirmado",
      pedidoId: PEDIDO,
      mpId: "",
      valor: 1,
    })
  );
  assertEquals(enviados, 0);
  assertEquals(rpcs.length, 0);
});

// ── a tradução do desfecho da RPC `confirmar_pagamento` em tipo (B7, B9, B10) ──

Deno.test("tipoDoDesfechoSemRegistro: aprovado + inexistente = sem pedido; aprovado + divergente = sem cobrança gravada", () => {
  for (const statusMapeado of ["pago", "pago_apos_expirar"]) {
    assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado, resultado: "inexistente" }), "aprovado_sem_pedido");
    assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado, resultado: "divergente" }), "aprovado_sem_cobranca_gravada");
  }
});

Deno.test("tipoDoDesfechoSemRegistro: estornado + divergente/inexistente = estorno sem registro", () => {
  assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado: "estornado", resultado: "divergente" }), "estorno_sem_registro");
  assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado: "estornado", resultado: "inexistente" }), "estorno_sem_registro");
});

Deno.test("tipoDoDesfechoSemRegistro: pago que a RPC IGNOROU = aprovado em pedido encerrado (só 'pago')", () => {
  assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado: "pago", resultado: "ignorado" }), "aprovado_em_pedido_encerrado");
  assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado: "pago_apos_expirar", resultado: "ignorado" }), null);
  assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado: "estornado", resultado: "ignorado" }), null);
});

Deno.test("tipoDoDesfechoSemRegistro: o que não é dinheiro sem registro não anota nada", () => {
  for (const statusMapeado of ["recusado", "expirado", "aguardando", null, undefined, "qualquer"]) {
    for (const resultado of ["divergente", "inexistente", "ignorado"]) {
      assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado, resultado }), null, `${statusMapeado}/${resultado}`);
    }
  }
  for (const resultado of ["pago", "pago_apos_expirar", "ja_pago", "ja_estornado", "estornado", null, undefined, 3]) {
    for (const statusMapeado of ["pago", "pago_apos_expirar", "estornado"]) {
      assertEquals(tipoDoDesfechoSemRegistro({ statusMapeado, resultado }), null, `${statusMapeado}/${resultado}`);
    }
  }
});
