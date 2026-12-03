// @ts-nocheck
/**
 * Varredura do Mercado Pago (02/12/2026) — `varrerOMercadoPago` (B5) e as janelas de tempo.
 *
 * O que este arquivo fixa:
 *   (G) os PORTÕES: desligada, sem chave própria da lojista (chave da plataforma, ilegível, ausente) e fora do
 *       minuto 0 a 9 UTC não chamam NADA (nem Mercado Pago, nem banco, nem push); sem tempo sobrando, idem, com log;
 *   (J) as JANELAS: as últimas 3 h inteiras + UMA fatia de 3 h do resto das 72 h, escolhida pela hora, numa grade
 *       fixa; em 24 rodadas seguidas toda fatia que fica no alcance o tempo todo é varrida;
 *   (F) o fluxo: cada anomalia anota UMA vez (origem 'varredura') e avisa UMA vez com `exigirReserva: true`; o que
 *       é "ok", "em voo", "outra cobrança", "recebido na entrega", de outro canal ou sem prova da loja NÃO acusa;
 *       leitura do banco que falha NÃO acusa nada; função de anotar ausente (PGRST202) não impede o aviso;
 *   (N) NUNCA confirma, cria, cancela nem devolve: o banco só recebe as RPCs de anotar e de reservar aviso;
 *   (L) o log leva só o resumo (contagens), nunca o corpo da order, e-mail, CPF nem token.
 *
 * NENHUMA chamada real: `fetch` global bloqueado, banco em memória, push dublê, token de mentira.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  janelasDaVarredura,
  ORCAMENTO_DA_VARREDURA_MS,
  varrerOMercadoPago,
} from "./varredura-do-mercado-pago.ts";

globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const TOKEN = "APP_USR-token-ficticio-da-varredura-9999";
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const APP = "874202490252970";
// 02/12/2026 15:05 UTC: minuto 5 = dentro da hora da varredura
const AGORA = Date.UTC(2026, 11, 2, 15, 5, 0);

const uuid = (n: number) => `3f2b8c1e-7a4d-4e6b-9c1a-${String(n).padStart(12, "0")}`;
const ordId = (n: number) => `ORD${String(n).padStart(26, "0")}`;
const iso = (ms: number) => new Date(ms).toISOString();

/** Uma order aprovada, assentada há 2 h, do app certo. */
function order(n: number, mudar: Record<string, unknown> = {}) {
  return {
    id: ordId(n),
    type: "online",
    status: "processed",
    status_detail: "accredited",
    external_reference: uuid(n),
    total_amount: "50.00",
    total_paid_amount: "50.00",
    created_date: iso(AGORA - 3 * HORA),
    last_updated_date: iso(AGORA - 2 * HORA),
    integration_data: { application_id: APP },
    payer: { email: "pagadora@exemplo.com", identification: { number: "12345678900" } },
    ...mudar,
  };
}

/** O pedido no banco que CASA com a order `n` (mesma cobrança, já pago). */
function pedidoQueCasa(n: number, mudar: Record<string, unknown> = {}) {
  return { id: uuid(n), gateway_payment_id: ordId(n), payment_status: "pago", paid_at: iso(AGORA - 2 * HORA), ...mudar };
}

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

type Passo = { status?: number; corpo?: unknown; crua?: string } | "rede";

/** Mercado Pago dublê: a chamada N devolve o passo N (a última se acabar o roteiro) e todas são contadas. */
function mpRoteirizado(roteiro: Passo[]) {
  const chamadas: Array<{ url: URL; autorizacao: string; redirect?: string }> = [];
  const fetchImpl = (url: string | URL, init?: RequestInit): Promise<Response> => {
    const cab = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url: new URL(String(url)), autorizacao: cab.Authorization ?? "", redirect: init?.redirect });
    const passo = roteiro[Math.min(chamadas.length - 1, roteiro.length - 1)];
    if (passo === "rede") return Promise.reject(new TypeError("falha de rede (dublê)"));
    return Promise.resolve(new Response(passo.crua ?? JSON.stringify(passo.corpo ?? {}), { status: passo.status ?? 200 }));
  };
  return { fetchImpl, chamadas };
}
const lista = (orders: unknown[], total = orders.length): Passo => ({ status: 200, corpo: { data: orders, paging: { total: String(total) } } });
const VAZIA = lista([]);

type OpcoesDoBanco = {
  pedidos?: Array<Record<string, unknown>>;
  leitura?: "erro" | "lanca" | "trava";
  /** Só o bloco de leitura de número N (1 = o primeiro) dá erro; os outros respondem normal. */
  falharNoBloco?: number;
  /** Falha só na leitura histórica de prova de application_id (não na leitura dos pedidos citados). */
  leituraHistorica?: "erro" | "lanca" | "trava";
  anotar?: "pgrst202" | "erro" | "lanca";
  reservaFalha?: boolean;
};

/** Banco em memória: SÓ lê `marketplace_orders`; qualquer escrita em tabela falha o teste. */
function banco(opcoes: OpcoesDoBanco = {}) {
  const todosPedidos = [...(opcoes.pedidos ?? [])];
  const pedidos = new Map(todosPedidos.map((p) => [String(p.id), p]));
  const consultas: Array<{ tabela: string; colunas: string; ids: string[] }> = [];
  const consultasHistoricas: Array<{ tabela: string; colunas: string; filtros: Record<string, unknown>; limite?: number }> = [];
  const rpcs: Array<{ nome: string; args: any }> = [];
  const tabelas: string[] = [];
  const anotadas = new Map<string, any>();
  const avisos = new Map<string, string>();
  const supabase = {
    from: (tabela: string) => {
      tabelas.push(tabela);
      const q: any = { ids: null as string[] | null, filtros: {} as Record<string, unknown>, ordem: null as { col: string; asc: boolean } | null, limite: undefined as number | undefined };
      q.select = (colunas: string) => {
        q.colunas = colunas;
        return q;
      };
      q.in = (coluna: string, valores: string[]) => {
        if (coluna === "id") q.ids = valores;
        else q.filtros[`in:${coluna}`] = valores;
        return q;
      };
      q.eq = (coluna: string, valor: unknown) => {
        q.filtros[`eq:${coluna}`] = valor;
        return q;
      };
      q.like = (coluna: string, padrao: string) => {
        q.filtros[`like:${coluna}`] = padrao;
        return q;
      };
      q.order = (coluna: string, opts?: { ascending?: boolean }) => {
        q.ordem = { col: coluna, asc: opts?.ascending !== false };
        return q;
      };
      q.limit = (n: number) => {
        q.limite = n;
        return q;
      };
      const escritaProibida = (verbo: string) => () => {
        throw new Error(`escrita proibida na varredura: ${tabela}.${verbo}`);
      };
      q.update = escritaProibida("update");
      q.insert = escritaProibida("insert");
      q.upsert = escritaProibida("upsert");
      q.delete = escritaProibida("delete");
      q.then = (resolver: (v: unknown) => unknown, rejeitar?: (e: unknown) => unknown) => {
        if (tabela !== "marketplace_orders") return Promise.reject(new Error(`leitura inesperada de ${tabela}`)).then(resolver, rejeitar);
        if (q.ids !== null) {
          consultas.push({ tabela, colunas: q.colunas, ids: q.ids });
          if (opcoes.leitura === "lanca") return Promise.reject(new Error("banco caiu")).then(resolver, rejeitar);
          if (opcoes.leitura === "trava") return new Promise(() => {});
          if (opcoes.leitura === "erro" || opcoes.falharNoBloco === consultas.length) {
            return Promise.resolve({ data: null, error: { code: "57014", message: "leitura fora do ar" } }).then(resolver, rejeitar);
          }
          const linhas = q.ids.map((id: string) => pedidos.get(id)).filter(Boolean);
          return Promise.resolve({ data: linhas, error: null }).then(resolver, rejeitar);
        }
        consultasHistoricas.push({ tabela, colunas: q.colunas, filtros: { ...q.filtros }, limite: q.limite });
        if (opcoes.leituraHistorica === "lanca") return Promise.reject(new Error("banco historico caiu")).then(resolver, rejeitar);
        if (opcoes.leituraHistorica === "trava") return new Promise(() => {});
        if (opcoes.leituraHistorica === "erro") {
          return Promise.resolve({ data: null, error: { code: "57014", message: "leitura historica fora do ar" } }).then(resolver, rejeitar);
        }
        let linhas = [...todosPedidos];
        for (const [chave, valor] of Object.entries(q.filtros)) {
          const [op, col] = chave.split(":");
          if (op === "eq") linhas = linhas.filter((l) => Reflect.get(l, col) === valor);
          else if (op === "in") linhas = linhas.filter((l) => (valor as unknown[]).includes(Reflect.get(l, col)));
          else if (op === "like") {
            const prefixo = String(valor).endsWith("%") ? String(valor).slice(0, -1) : String(valor);
            linhas = linhas.filter((l) => {
              const v = Reflect.get(l, col);
              return typeof v === "string" && v.startsWith(prefixo);
            });
          }
        }
        if (q.ordem) {
          const { col, asc } = q.ordem;
          linhas.sort((a, b) => {
            const va = String(Reflect.get(a, col) ?? "");
            const vb = String(Reflect.get(b, col) ?? "");
            return asc ? va.localeCompare(vb) : vb.localeCompare(va);
          });
        }
        if (typeof q.limite === "number") linhas = linhas.slice(0, q.limite);
        return Promise.resolve({ data: linhas, error: null }).then(resolver, rejeitar);
      };
      return q;
    },
    rpc: (nome: string, args: any) => {
      rpcs.push({ nome, args });
      if (nome === "anotar_pagamento_sem_registro") {
        if (opcoes.anotar === "pgrst202") return Promise.resolve({ data: null, error: { code: "PGRST202", message: "nao existe" } });
        if (opcoes.anotar === "erro") return Promise.resolve({ data: null, error: { code: "23514", message: "check" } });
        if (opcoes.anotar === "lanca") throw new Error("rpc lançou");
        const ja = anotadas.has(args.p_mp_id);
        anotadas.set(args.p_mp_id, args);
        return Promise.resolve({ data: ja ? "repetida" : "nova", error: null });
      }
      if (nome === "reservar_aviso_ao_lojista") {
        if (opcoes.reservaFalha) return Promise.resolve({ data: null, error: { message: "reserva fora do ar" } });
        if (avisos.get(args.p_chave) === "enviado") return Promise.resolve({ data: "enviado", error: null });
        avisos.set(args.p_chave, "reservado");
        return Promise.resolve({ data: "reservado", error: null });
      }
      if (nome === "confirmar_aviso_ao_lojista") avisos.set(args.p_chave, "enviado");
      if (nome === "liberar_aviso_ao_lojista") avisos.delete(args.p_chave);
      return Promise.resolve({ data: true, error: null });
    },
  };
  return { supabase, consultas, consultasHistoricas, rpcs, tabelas, anotadas, avisos };
}

function pushDuble(entregues = 1) {
  const enviados: Array<{ title: string; body: string; url: string }> = [];
  const enviarPushContado = ({ aviso }) => {
    enviados.push(aviso);
    return Promise.resolve(entregues);
  };
  return { enviados, enviarPushContado };
}

async function varrer(
  opcoes: { banco?: ReturnType<typeof banco>; mp?: ReturnType<typeof mpRoteirizado>; push?: ReturnType<typeof pushDuble> } & Record<string, unknown> = {},
) {
  const b = opcoes.banco ?? banco();
  const mp = opcoes.mp ?? mpRoteirizado([VAZIA]);
  const push = opcoes.push ?? pushDuble();
  const { banco: _b, mp: _m, push: _p, deps, ...resto } = opcoes;
  const { resultado, logs } = await comLogsCapturados(() =>
    varrerOMercadoPago({
      supabase: b.supabase,
      origem: "lojista",
      token: TOKEN,
      fetchImpl: mp.fetchImpl,
      enviarPushContado: push.enviarPushContado,
      deps: { agora: () => AGORA, tempoLimiteDaChamadaMs: 200, ...(deps as object) },
      ...resto,
    })
  );
  return { resumo: resultado, logs, b, mp, push };
}

// ── (G) os portões ───────────────────────────────────────────────────────

function nadaTocado(r: Awaited<ReturnType<typeof varrer>>) {
  assertEquals(r.mp.chamadas.length, 0, "nenhuma pergunta ao Mercado Pago");
  assertEquals(r.b.tabelas.length, 0, "nenhuma leitura do banco");
  assertEquals(r.b.rpcs.length, 0, "nenhuma RPC");
  assertEquals(r.push.enviados.length, 0, "nenhum push");
}

Deno.test("(G) desligada: não chama nada", async () => {
  const r = await varrer({ deps: { desligada: true } });
  assertEquals(r.resumo.rodou, false);
  nadaTocado(r);
});

for (const origem of ["ambiente", "indisponivel", null, undefined, "", "plataforma"]) {
  Deno.test(`(G) credencial de origem ${JSON.stringify(origem) ?? "ausente"} (não é a chave da lojista): não chama nada`, async () => {
    const r = await varrer({ origem });
    assertEquals(r.resumo.rodou, false);
    nadaTocado(r);
  });
}

for (const token of [null, undefined, ""]) {
  Deno.test(`(G) sem token (${JSON.stringify(token) ?? "ausente"}): não chama nada`, async () => {
    const r = await varrer({ token });
    assertEquals(r.resumo.rodou, false);
    nadaTocado(r);
  });
}

for (const minuto of [10, 11, 15, 30, 45, 59]) {
  Deno.test(`(G) minuto ${minuto} UTC (fora de 0 a 9): não chama nada`, async () => {
    const r = await varrer({ deps: { agora: () => Date.UTC(2026, 11, 2, 15, minuto, 30) } });
    assertEquals(r.resumo.rodou, false);
    nadaTocado(r);
  });
}

for (const minuto of [0, 1, 5, 9]) {
  Deno.test(`(G) minuto ${minuto} UTC (dentro de 0 a 9): pergunta ao Mercado Pago`, async () => {
    const r = await varrer({ deps: { agora: () => Date.UTC(2026, 11, 2, 15, minuto, 59) } });
    assertEquals(r.resumo.rodou, true);
    assert(r.mp.chamadas.length >= 1);
  });
}

Deno.test("(G) a hora vale pelo relógio de calendário injetado, não pelo da rodada (que pode ser relativo)", async () => {
  // um relógio relativo da rodada começaria em 0 = minuto 0: a varredura não pode usá-lo.
  const r = await varrer({ deps: { agora: () => Date.UTC(2026, 11, 2, 15, 30, 0) } });
  assertEquals(r.resumo.rodou, false);
});

Deno.test("(G) sem tempo sobrando: não chama nada e diz no log que pulou por falta de tempo", async () => {
  const r = await varrer({ tempoRestante: () => 100 });
  assertEquals(r.resumo.rodou, false);
  nadaTocado(r);
  assert(r.logs.join("\n").includes("falta de tempo"));
});

Deno.test("(G) o orçamento da varredura é de cerca de 20 s", () => {
  assert(ORCAMENTO_DA_VARREDURA_MS >= 15_000 && ORCAMENTO_DA_VARREDURA_MS <= 25_000);
});

Deno.test("(G) pergunta SÓ com a chave da lojista, em GET sem redirecionamento", async () => {
  const r = await varrer();
  assert(r.mp.chamadas.length >= 1);
  for (const c of r.mp.chamadas) {
    assertEquals(c.autorizacao, `Bearer ${TOKEN}`);
    assertEquals(c.redirect, "manual");
    assertEquals(c.url.pathname, "/v1/orders");
  }
});

// ── (J) as janelas ───────────────────────────────────────────────────────

Deno.test("(J) sempre 2 janelas: as últimas 3 h inteiras e UMA fatia de 3 h anterior", () => {
  for (let h = 0; h < 72; h++) {
    const agora = Date.UTC(2026, 11, 2, 0, 5, 0) + h * HORA;
    const [recente, fatia, ...resto] = janelasDaVarredura(agora);
    assertEquals(resto.length, 0);
    assertEquals(recente, { rotulo: "recente", desdeMs: agora - 3 * HORA, ateMs: agora });
    assertEquals(fatia.rotulo, "fatia");
    assertEquals(fatia.ateMs - fatia.desdeMs, 3 * HORA, "fatia de 3 h");
    assert(fatia.ateMs <= agora - 3 * HORA, "a fatia termina antes de começar a janela recente");
    assert(fatia.desdeMs >= agora - 72 * HORA - 3 * HORA, "e começa dentro das 72 h (com a célula da ponta)");
    assertEquals(fatia.desdeMs % (3 * HORA), 0, "a grade é FIXA (alinhada em 3 h), não anda com a rodada");
  }
});

Deno.test("(J) em 24 rodadas seguidas, TODA fatia que fica no alcance o tempo todo é varrida (qualquer hora de partida)", () => {
  const CELULA = 3 * HORA;
  for (let partida = 0; partida < 72; partida++) {
    const t0 = Date.UTC(2026, 11, 2, 0, 5, 0) + partida * HORA;
    const varridas = new Set<number>();
    for (let i = 0; i < 24; i++) varridas.add(janelasDaVarredura(t0 + i * HORA)[1].desdeMs / CELULA);
    // as células que estão no alcance em TODAS as 24 rodadas: do alcance da última até o da primeira
    const maisAntigaSempre = Math.floor((t0 + 23 * HORA - 72 * HORA) / CELULA);
    const maisNovaSempre = Math.floor(t0 / CELULA) - 2;
    assert(maisNovaSempre >= maisAntigaSempre, "há células estáveis");
    for (let c = maisAntigaSempre; c <= maisNovaSempre; c++) {
      assert(varridas.has(c), `partida ${partida}: a célula ${c} (${iso(c * CELULA)}) ficou sem varrer em 24 rodadas`);
    }
  }
});

Deno.test("(J) nenhuma rodada fica sem fatia (a ausência de célula com a hora certa cai na mais antiga)", () => {
  for (let h = 0; h < 200; h++) {
    const agora = Date.UTC(2026, 10, 20, 0, 5, 0) + h * HORA;
    assertEquals(janelasDaVarredura(agora).length, 2);
  }
});

Deno.test("(J) a varredura pergunta as 2 janelas, na ordem recente → fatia", async () => {
  const r = await varrer();
  assertEquals(r.mp.chamadas.length, 2);
  const [a, b] = r.mp.chamadas.map((c) => ({
    de: Date.parse(c.url.searchParams.get("begin_date")) + 2 * MINUTO,
    ate: Date.parse(c.url.searchParams.get("end_date")) - 2 * MINUTO,
  }));
  const [recente, fatia] = janelasDaVarredura(AGORA);
  assertEquals(a, { de: recente.desdeMs, ate: recente.ateMs });
  assertEquals(b, { de: fatia.desdeMs, ate: fatia.ateMs });
});

// ── (F) o fluxo ──────────────────────────────────────────────────────────

/** Quatro pedidos: o 1 casa (dá o application_id da loja); os outros entram em cada teste. */
function cenario(orders: unknown[], pedidos: unknown[], extra: OpcoesDoBanco = {}) {
  return { banco: banco({ pedidos: [pedidoQueCasa(1), ...pedidos], ...extra }), mp: mpRoteirizado([lista([order(1), ...orders]), VAZIA]) };
}

Deno.test("(F) aprovada SEM pedido (e com application_id da loja): anota 'aprovado_sem_pedido' e avisa, uma vez", async () => {
  const c = cenario([order(2)], []);
  const r = await varrer(c);
  assertEquals(r.resumo.rodou, true);
  const anotacoes = r.b.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro");
  assertEquals(anotacoes.length, 1);
  assertEquals(anotacoes[0].args, {
    p_tipo: "aprovado_sem_pedido",
    p_pedido_id: uuid(2),
    p_mp_id: ordId(2),
    p_valor: "50.00",
    p_origem: "varredura",
  });
  assertEquals(r.push.enviados.length, 1);
  assertEquals(r.push.enviados[0].url, "/admin-orders");
  assert(!/devolva|devolver|vamos|tentando novamente/i.test(r.push.enviados[0].body), r.push.enviados[0].body);
  assert(r.push.enviados[0].body.includes("R$ 50,00"));
  assert(r.push.enviados[0].body.includes("outro canal da mesma conta"));
  assertEquals(r.b.avisos.get(`pagamento_sem_pedido:${uuid(2)}:${ordId(2)}`), "enviado", "a chave do #2391");
  assertEquals(r.resumo.anomalias.aprovado_sem_pedido, 1);
});

Deno.test("(F) o pedido existe com OUTRA cobrança e não está pago: 'aprovado_sem_cobranca_gravada', chave única por cobrança", async () => {
  const c = cenario([order(2)], [pedidoQueCasa(2, { gateway_payment_id: "ORD0OUTRA", payment_status: "aguardando", paid_at: null })]);
  const r = await varrer(c);
  const anotacoes = r.b.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro");
  assertEquals(anotacoes.map((a) => a.args.p_tipo), ["aprovado_sem_cobranca_gravada"]);
  assertEquals(r.b.avisos.get(`pagamento_sem_registro:${ordId(2)}`), "enviado");
  assertEquals(r.push.enviados[0].url, `/admin-orders?id=${encodeURIComponent(uuid(2))}`);
});

Deno.test("(F) o pedido tem ESTA cobrança mas não foi confirmado: 'aprovado_nao_confirmado'", async () => {
  const c = cenario([order(2)], [pedidoQueCasa(2, { payment_status: "expirado", paid_at: null })]);
  const r = await varrer(c);
  assertEquals(r.b.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro").map((a) => a.args.p_tipo), ["aprovado_nao_confirmado"]);
  assertEquals(r.resumo.anomalias.aprovado_nao_confirmado, 1);
});

Deno.test("(F) o que NÃO acusa: ok, em voo, outra cobrança, recebido na entrega, outro canal, não aprovada, referência torta", async () => {
  const c = cenario(
    [
      order(2), // ok (pedido pago, mesma cobrança)
      order(3, { last_updated_date: iso(AGORA - 10 * MINUTO) }), // em voo (sem pedido, mas recente)
      order(4), // outra cobrança (pedido pago com outra)
      order(5), // recebido na entrega, mesma cobrança
      order(6, { integration_data: { application_id: "999" } }), // sem pedido, mas de outro canal
      order(7, { status_detail: "refunded" }), // reembolsada
      order(8, { external_reference: "ext_ref_1234" }), // referência torta
    ],
    [
      pedidoQueCasa(2),
      pedidoQueCasa(4, { gateway_payment_id: "ORD0OUTRA" }),
      pedidoQueCasa(5, { payment_status: "recebido_na_entrega", paid_at: null }),
    ],
  );
  const r = await varrer(c);
  assertEquals(r.resumo.ok, true);
  assertEquals(r.b.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro").length, 0);
  assertEquals(r.push.enviados.length, 0);
  assertEquals(r.resumo.classes.ok, 2, "a order 1 (que casa) e a 2");
  assertEquals(r.resumo.classes.em_voo, 1);
  assertEquals(r.resumo.classes.outra_cobranca, 1);
  assertEquals(r.resumo.classes.recebido_na_entrega, 1);
  assertEquals(r.resumo.classes.fora_do_app, 2);
  assertEquals(r.resumo.classes.nao_aprovada, 1);
});

Deno.test("(F) se NENHUMA cobrança casou com pedido do banco, 'sem pedido' não é acusado nessa rodada (sem prova de que é desta loja)", async () => {
  const b = banco({ pedidos: [] });
  const mp = mpRoteirizado([lista([order(2), order(3)]), VAZIA]);
  const r = await varrer({ banco: b, mp });
  assertEquals(b.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro").length, 0);
  assertEquals(r.push.enviados.length, 0);
  assertEquals(r.resumo.classes.sem_prova_da_loja, 2);
  assertEquals(r.resumo.ok, true);
});

Deno.test("(F) segunda hora: anotar devolve 'repetida' e o aviso NÃO se repete (a reserva já está 'enviado')", async () => {
  const c = cenario([order(2)], []);
  const primeira = await varrer(c);
  assertEquals(primeira.push.enviados.length, 1);
  const c2 = { banco: c.banco, mp: mpRoteirizado([lista([order(1), order(2)]), VAZIA]) };
  const segunda = await varrer(c2);
  assertEquals(segunda.push.enviados.length, 0);
  const anotacoes = c.banco.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro");
  assertEquals(anotacoes.length, 2, "anota de novo (idempotente: a função SQL soma `vezes`)");
  assertEquals(segunda.resumo.anotadas, 1);
});

Deno.test("(F) aviso com entrega ZERO libera a reserva e a hora seguinte tenta de novo", async () => {
  const c = cenario([order(2)], []);
  const zero = pushDuble(0);
  await varrer({ ...c, push: zero });
  assertEquals(c.banco.avisos.has(`pagamento_sem_pedido:${uuid(2)}:${ordId(2)}`), false);
  const outra = pushDuble(1);
  await varrer({ banco: c.banco, mp: mpRoteirizado([lista([order(1), order(2)]), VAZIA]), push: outra });
  assertEquals(outra.enviados.length, 1);
});

Deno.test("(F) reserva do aviso que falha: NENHUM push no escuro (exigirReserva); a anotação continua valendo", async () => {
  const c = cenario([order(2)], [], { reservaFalha: true });
  const r = await varrer(c);
  assertEquals(r.push.enviados.length, 0);
  assertEquals(c.banco.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro").length, 1);
});

Deno.test("(F) a função de anotar AINDA NÃO EXISTE no banco (PGRST202): o aviso sai do mesmo jeito e nada lança", async () => {
  const c = cenario([order(2)], [], { anotar: "pgrst202" });
  const r = await varrer(c);
  assertEquals(r.push.enviados.length, 1);
  assertEquals(r.resumo.anotadas, 0);
  assertEquals(r.resumo.anotacoesFalharam, 1);
  assert(r.logs.join("\n").includes("PGRST202"));
});

Deno.test("(F) a anotação que dá erro ou lança não impede o aviso nem a rodada", async () => {
  for (const anotar of ["erro", "lanca"] as const) {
    const c = cenario([order(2)], [], { anotar });
    const r = await varrer(c);
    assertEquals(r.resumo.rodou, true);
    assertEquals(r.push.enviados.length, 1, anotar);
  }
});

Deno.test("(F) push que lança não derruba a varredura", async () => {
  const c = cenario([order(2)], []);
  const r = await varrer({ ...c, push: { enviados: [], enviarPushContado: () => { throw new Error("push caiu"); } } });
  assertEquals(r.resumo.rodou, true);
});

// ── (F) leitura do banco que falha NÃO acusa nada ────────────────────────

for (const leitura of ["erro", "lanca", "trava"] as const) {
  Deno.test(`(F) leitura do banco que ${leitura === "trava" ? "não volta no prazo" : leitura === "erro" ? "dá erro" : "lança"}: não anota nem avisa nada, ok:false`, async () => {
    const c = cenario([order(2), order(3)], [], { leitura });
    const r = await varrer({ ...c, deps: { agora: () => AGORA, tempoLimiteDaChamadaMs: 200, tetoDaLeituraMs: 40 } });
    assertEquals(r.b.rpcs.length, 0, "nenhuma RPC, nem de anotar nem de reservar");
    assertEquals(r.push.enviados.length, 0);
    assertEquals(r.resumo.ok, false);
    assertEquals(r.resumo.rodou, true);
  });
}

Deno.test("(F) leitura que falha no 2º BLOCO (o 1º já trouxe pedidos que casam): NINGUÉM é acusado — o pedido do bloco que faltou pareceria 'sem pedido'", async () => {
  // 100 pedidos no 1º bloco (todos casam, dando o application_id da loja) + a order 500, que está no 2º bloco.
  const orders = [...Array.from({ length: 100 }, (_, i) => order(100 + i)), order(500)];
  const mp = mpRoteirizado([lista(orders), VAZIA]);
  const b = banco({
    pedidos: [...Array.from({ length: 100 }, (_, i) => pedidoQueCasa(100 + i)), pedidoQueCasa(500, { payment_status: "pago" })],
    falharNoBloco: 2,
  });
  const r = await varrer({ banco: b, mp });
  assertEquals(b.consultas.length, 2, "o 2º bloco foi tentado e falhou");
  assertEquals(r.resumo.ok, false);
  assertEquals(b.rpcs.length, 0, "nenhuma anotação, nenhuma reserva de aviso");
  assertEquals(r.push.enviados.length, 0);
  assertEquals(r.resumo.anomalias, {
    aprovado_sem_pedido: 0,
    aprovado_sem_cobranca_gravada: 0,
    aprovado_nao_confirmado: 0,
    aprovado_em_pedido_encerrado: 0,
  });
});

Deno.test("(F) banco que lança já em `from`: a varredura não lança, ok:false", async () => {
  const mp = mpRoteirizado([lista([order(1)]), VAZIA]);
  const supabase = { from: () => { throw new Error("banco caiu"); }, rpc: () => { throw new Error("banco caiu"); } };
  const { resultado } = await comLogsCapturados(() =>
    varrerOMercadoPago({ supabase, origem: "lojista", token: TOKEN, fetchImpl: mp.fetchImpl, enviarPushContado: pushDuble().enviarPushContado, deps: { agora: () => AGORA, tempoLimiteDaChamadaMs: 200 } })
  );
  assertEquals(resultado.ok, false);
});

// ── o Mercado Pago que falha ─────────────────────────────────────────────

for (const [nome, passo] of [["429", { status: 429 }], ["500", { status: 500 }], ["rede", "rede"], ["corpo torto", { status: 200, crua: "{torto" }]] as Array<[string, Passo]>) {
  Deno.test(`(F) Mercado Pago responde ${nome} nas duas janelas: ok:false, nada é anotado nem avisado, e NÃO lê o banco à toa`, async () => {
    const b = banco({ pedidos: [pedidoQueCasa(1)] });
    const mp = mpRoteirizado([passo]);
    const r = await varrer({ banco: b, mp });
    assertEquals(r.resumo.ok, false);
    assertEquals(r.resumo.vistas, 0);
    assertEquals(b.rpcs.length, 0);
    assertEquals(r.push.enviados.length, 0);
    assertEquals(b.tabelas.length, 0, "sem order nenhuma, não há o que ler");
  });
}

Deno.test("(F) uma janela falha e a outra vem: processa a que veio, mas ok:false (a varredura não viu tudo)", async () => {
  const c = { banco: banco({ pedidos: [pedidoQueCasa(1)] }), mp: mpRoteirizado([lista([order(1), order(2)]), { status: 500 }]) };
  const r = await varrer(c);
  assertEquals(r.resumo.ok, false);
  assertEquals(r.resumo.completa, false);
  assertEquals(r.resumo.anomalias.aprovado_sem_pedido, 1, "o que veio, acusa");
  assertEquals(r.push.enviados.length, 1);
});

Deno.test("(F) lista incompleta (mais de 3 páginas): ok:true, completa:false, e o log avisa", async () => {
  const cheia = lista(Array.from({ length: 100 }, (_, i) => order(1000 + i)), 400);
  const mp = mpRoteirizado([
    cheia,
    lista(Array.from({ length: 100 }, (_, i) => order(2000 + i)), 400),
    lista(Array.from({ length: 100 }, (_, i) => order(3000 + i)), 400),
    VAZIA,
  ]);
  const b = banco({ pedidos: Array.from({ length: 300 }, (_, i) => pedidoQueCasa(i < 100 ? 1000 + i : i < 200 ? 2000 + i - 100 : 3000 + i - 200)) });
  const r = await varrer({ banco: b, mp });
  assertEquals(r.resumo.ok, true);
  assertEquals(r.resumo.completa, false);
  assertEquals(r.resumo.vistas, 300);
});

// ── a leitura do banco ───────────────────────────────────────────────────

Deno.test("(F) lê o banco em blocos de no máximo 100 identificadores, só as 4 colunas, só `marketplace_orders`", async () => {
  const orders = Array.from({ length: 250 }, (_, i) => order(100 + i));
  const mp = mpRoteirizado([
    lista(orders.slice(0, 100), 250),
    lista(orders.slice(100, 200), 250),
    lista(orders.slice(200), 250),
    VAZIA,
  ]);
  // 3 páginas de uma janela só; a fatia vem vazia
  const b = banco({ pedidos: orders.map((_, i) => pedidoQueCasa(100 + i)) });
  const r = await varrer({ banco: b, mp });
  assertEquals(r.resumo.vistas, 250);
  assertEquals(b.consultas.map((c) => c.ids.length), [100, 100, 50]);
  for (const c of b.consultas) {
    assertEquals(c.tabela, "marketplace_orders");
    assertEquals(c.colunas, "id, gateway_payment_id, payment_status, paid_at");
  }
});

Deno.test("(F) ids repetidos (duas orders do mesmo pedido) são lidos uma vez", async () => {
  const mp = mpRoteirizado([lista([order(1), order(1, { id: ordId(99) })]), VAZIA]);
  const b = banco({ pedidos: [pedidoQueCasa(1)] });
  await varrer({ banco: b, mp });
  assertEquals(b.consultas.map((c) => c.ids), [[uuid(1)]]);
});

Deno.test("(F) referência em MAIÚSCULAS casa com o id em minúsculas do banco", async () => {
  const mp = mpRoteirizado([lista([order(1, { external_reference: uuid(1).toUpperCase() })]), VAZIA]);
  const b = banco({ pedidos: [pedidoQueCasa(1)] });
  const r = await varrer({ banco: b, mp });
  assertEquals(r.resumo.classes.ok, 1);
  assertEquals(b.rpcs.length, 0);
});

// ── (N) nunca mexe em pedido nem em dinheiro ─────────────────────────────

Deno.test("(N) NUNCA confirma, cria, cancela nem devolve: o banco só recebe as RPCs de anotar e de reservar/confirmar/liberar aviso", async () => {
  const c = cenario(
    [order(2), order(3), order(4)],
    [pedidoQueCasa(3, { payment_status: "expirado", paid_at: null }), pedidoQueCasa(4, { gateway_payment_id: "ORD0OUTRA", payment_status: "aguardando", paid_at: null })],
  );
  const r = await varrer(c);
  const permitidas = new Set([
    "anotar_pagamento_sem_registro", "reservar_aviso_ao_lojista", "confirmar_aviso_ao_lojista", "liberar_aviso_ao_lojista",
  ]);
  for (const x of c.banco.rpcs) assert(permitidas.has(x.nome), `RPC proibida na varredura: ${x.nome}`);
  assertEquals(r.resumo.rodou, true);
  assertEquals(c.banco.tabelas.filter((t) => t !== "marketplace_orders"), []);
  // o dublê lança em update/insert/upsert/delete: a rodada passou, logo nada foi escrito em tabela.
});

// ── (L) o log ────────────────────────────────────────────────────────────

Deno.test("(L) o log leva SÓ o resumo: nunca o corpo da order, e-mail, CPF, token nem número de pedido", async () => {
  const c = cenario([order(2), order(3, { status_detail: "refunded" })], [pedidoQueCasa(2, { payment_status: "expirado", paid_at: null })]);
  const r = await varrer(c);
  const todo = r.logs.join("\n");
  assert(!todo.includes("pagadora@exemplo.com"), todo);
  assert(!todo.includes("12345678900"), todo);
  assert(!todo.includes(TOKEN), todo);
  assert(!todo.includes(uuid(2)), "nem o identificador do pedido");
  assert(/varredura-do-mp: resumo/.test(todo), "uma linha de resumo");
  const linha = r.logs.find((l) => l.includes("varredura-do-mp: resumo"));
  assert(linha.includes('"ok":true') && /"vistas":\d+/.test(linha) && linha.includes('"completa"'), linha);
});

Deno.test("(L) o resumo diz as anomalias por tipo (o critério de passagem do canário: ok:true com vistas > 0)", async () => {
  const c = cenario([order(2)], []);
  const r = await varrer(c);
  assertEquals(r.resumo.ok, true);
  assertEquals(r.resumo.vistas, 2);
  assertEquals(r.resumo.anomalias, {
    aprovado_sem_pedido: 1,
    aprovado_sem_cobranca_gravada: 0,
    aprovado_nao_confirmado: 0,
    aprovado_em_pedido_encerrado: 0,
  });
});

// ── o prazo dentro da varredura ──────────────────────────────────────────

Deno.test("(P) sem tempo para o aviso (menos de 5 s), anota mas não avisa; o que sobrou fica para a hora seguinte", async () => {
  const c = cenario([order(2)], []);
  const tempoRestante = () => (c.banco.consultas.length > 0 ? 4_000 : 15_000);
  const r = await varrer({ ...c, tempoRestante });
  assertEquals(c.banco.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro").length, 1);
  assertEquals(r.push.enviados.length, 0);
  assertEquals(r.resumo.parouPorFaltaDeTempo, true);
  assert(r.logs.join("\n").includes("falta de tempo"));
});

Deno.test("(P) sem tempo nem para anotar (menos de 3 s) depois de ler o banco: não anota nem avisa", async () => {
  const c = cenario([order(2)], []);
  const tempoRestante = () => (c.banco.consultas.length > 0 ? 2_000 : 15_000);
  const r = await varrer({ ...c, tempoRestante });
  assertEquals(c.banco.rpcs.length, 0);
  assertEquals(r.push.enviados.length, 0);
  assertEquals(r.resumo.parouPorFaltaDeTempo, true);
});

// ── (J2) sem travar 8 células seguidas de um dia na madrugada BRT ────────

Deno.test("(J2) as 8 células de um mesmo dia nunca caem juntas num bloco de 8 h (ex.: madrugada BRT): no máximo 3 em qualquer faixa contígua de 8 h", () => {
  const CELULA = 3 * HORA;
  const inicio = Date.UTC(2026, 11, 1, 0, 5, 0);
  // Mapeia cada célula varrida ao longo de 96 horas para as horas UTC em que ela é escolhida como `fatia`.
  const visitasPorCelula = new Map<number, number[]>();
  for (let h = 0; h < 96; h++) {
    const agora = inicio + h * HORA;
    const celula = janelasDaVarredura(agora)[1].desdeMs / CELULA;
    const listaVisitas = visitasPorCelula.get(celula) ?? [];
    listaVisitas.push(agora);
    visitasPorCelula.set(celula, listaVisitas);
  }
  // Testa 6 dias consecutivos de células que ficam visíveis no alcance durante o intervalo.
  const primeiroDia = Math.floor((inicio - 48 * HORA) / (24 * HORA));
  for (let d = primeiroDia; d < primeiroDia + 4; d++) {
    const primeiraCelulaDoDia = d * 8;
    const horasUtcDaPrimeiraVisita: number[] = [];
    for (let k = 0; k < 8; k++) {
      const visitas = visitasPorCelula.get(primeiraCelulaDoDia + k) ?? [];
      assert(visitas.length >= 1, `célula ${primeiraCelulaDoDia + k} do dia ${d} nunca foi varrida`);
      horasUtcDaPrimeiraVisita.push(new Date(visitas[0]).getUTCHours());
    }
    // Em QUALQUER janela circular de 8 horas consecutivas (incluindo 00Z..07Z e 03Z..10Z = madrugada BRT), no máx. 3 de 8.
    for (let inicioFaixa = 0; inicioFaixa < 24; inicioFaixa++) {
      const naFaixa = horasUtcDaPrimeiraVisita.filter((hr) => ((hr - inicioFaixa + 24) % 24) < 8).length;
      assert(
        naFaixa <= 3,
        `dia ${d}: ${naFaixa} de 8 células caíram na faixa de 8 h iniciada às ${inicioFaixa}Z (${horasUtcDaPrimeiraVisita.join(",")})`,
      );
    }
  }
});

Deno.test("(J2) visitas sucessivas da MESMA célula dentro das 72 h não caem sempre na mesma hora UTC do dia", () => {
  const CELULA = 3 * HORA;
  const t0 = Date.UTC(2026, 11, 2, 0, 5, 0);
  const celulaAlvo = Math.floor(t0 / CELULA) - 3;
  const horasUtc: number[] = [];
  for (let h = 0; h < 72; h++) {
    const agora = t0 + h * HORA;
    if (janelasDaVarredura(agora)[1].desdeMs / CELULA === celulaAlvo) {
      horasUtc.push(new Date(agora).getUTCHours());
    }
  }
  assert(horasUtc.length >= 2, `esperava ao menos 2 visitas da célula em 72 h, vieram ${horasUtc.length}`);
  assert(new Set(horasUtc).size >= 2, `célula ficou travada na mesma hora UTC (${horasUtc.join(",")}) em todas as visitas`);
});

// ── (H) prova de application_id via histórico (restauração de backup) ───

function mpPorRota(opcoes: { janelas: Passo[]; consultaPorId?: Record<string, Passo> }) {
  const chamadas: Array<{ url: URL; autorizacao: string; redirect?: string }> = [];
  const porId = new Map<string, Passo>(Object.entries(opcoes.consultaPorId ?? {}));
  let janelaIdx = 0;
  const fetchImpl = (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url));
    const cab = (init?.headers ?? {}) as Record<string, string>;
    chamadas.push({ url: u, autorizacao: cab.Authorization ?? "", redirect: init?.redirect });
    let passo: Passo;
    if (u.pathname === "/v1/orders") {
      passo = opcoes.janelas[Math.min(janelaIdx++, opcoes.janelas.length - 1)];
    } else {
      const id = u.pathname.replace(/^\/v1\/orders\//, "");
      passo = porId.get(id) ?? { status: 404, corpo: { message: "Order not found" } };
    }
    if (passo === "rede") return Promise.reject(new TypeError("falha de rede (dublê)"));
    return Promise.resolve(new Response(passo.crua ?? JSON.stringify(passo.corpo ?? {}), { status: passo.status ?? 200 }));
  };
  return { fetchImpl, chamadas };
}

Deno.test("(H) restauração de backup (0 vendas recentes, só venda perdida na fatia): prova application_id pelo pedido histórico pago, anota e avisa", async () => {
  const historico = pedidoQueCasa(10, { created_at: iso(AGORA - 48 * HORA) });
  const b = banco({ pedidos: [historico] });
  const mp = mpPorRota({
    janelas: [VAZIA, lista([order(2)])],
    consultaPorId: {
      [ordId(10)]: { status: 200, corpo: order(10, { created_date: iso(AGORA - 48 * HORA) }) },
    },
  });
  const r = await varrer({ banco: b, mp });
  assertEquals(r.resumo.ok, true);
  assertEquals(r.resumo.completa, true);
  assertEquals(r.resumo.anomalias.aprovado_sem_pedido, 1);
  assertEquals(r.resumo.classes.sem_prova_da_loja ?? 0, 0);
  const anotacoes = b.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro");
  assertEquals(anotacoes.length, 1);
  assertEquals(anotacoes[0].args, {
    p_tipo: "aprovado_sem_pedido",
    p_pedido_id: uuid(2),
    p_mp_id: ordId(2),
    p_valor: "50.00",
    p_origem: "varredura",
  });
  assertEquals(r.push.enviados.length, 1);
  const consultasMp = mp.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/"));
  assertEquals(consultasMp.length, 1, "exatamente 1 chamada condicional ao MP pelo histórico");
  assertEquals(consultasMp[0].url.pathname, `/v1/orders/${ordId(10)}`);
  assertEquals(consultasMp[0].autorizacao, `Bearer ${TOKEN}`);
  assertEquals(consultasMp[0].redirect, "manual");
  const todoLog = r.logs.join("\n");
  assert(!todoLog.includes("pagadora@exemplo.com") && !todoLog.includes("12345678900") && !todoLog.includes(TOKEN));
});

Deno.test("(H) simulação de 23 h pós-restore sem nenhuma venda nova: toda venda perdida de qualquer hora das últimas 24 h é encontrada, provada pelo histórico, anotada e avisada uma única vez", async () => {
  // Banco restaurado às 12:05Z (09:05 BRT) contendo apenas um pedido pago de 2 dias antes.
  // 8 vendas perdidas (uma em cada célula de 3 h das últimas 24 h, antes da janela recente).
  const tRestore = Date.UTC(2026, 11, 2, 12, 5, 0);
  const CELULA = 3 * HORA;
  const ultimaCelulaAntesDaRecente = Math.floor(tRestore / CELULA) - 2;
  const vendasPerdidas = Array.from({ length: 8 }, (_, i) => {
    const celula = ultimaCelulaAntesDaRecente - i;
    const criadaEm = celula * CELULA + HORA;
    return {
      criadaEm,
      order: order(20 + i, {
        created_date: iso(criadaEm),
        last_updated_date: iso(criadaEm + 5 * MINUTO),
      }),
    };
  });
  const historico = pedidoQueCasa(10, { created_at: iso(tRestore - 50 * HORA) });
  const b = banco({ pedidos: [historico] });
  const push = pushDuble(1);
  const fetchImpl = (url: string | URL): Promise<Response> => {
    const u = new URL(String(url));
    if (u.pathname === `/v1/orders/${ordId(10)}`) {
      return Promise.resolve(new Response(JSON.stringify(order(10, { created_date: iso(tRestore - 50 * HORA) })), { status: 200 }));
    }
    const de = Date.parse(u.searchParams.get("begin_date") ?? "");
    const ate = Date.parse(u.searchParams.get("end_date") ?? "");
    const naJanela = vendasPerdidas.filter((v) => v.criadaEm >= de && v.criadaEm <= ate).map((v) => v.order);
    return Promise.resolve(new Response(JSON.stringify({ data: naJanela, paging: { total: String(naJanela.length) } }), { status: 200 }));
  };
  for (let h = 0; h < 23; h++) {
    const agora = tRestore + h * HORA;
    const r = await varrer({
      banco: b,
      mp: { fetchImpl, chamadas: [] },
      push,
      deps: { agora: () => agora, tempoLimiteDaChamadaMs: 200 },
    });
    assertEquals(r.resumo.ok, true, `hora ${h}`);
  }
  assertEquals(b.anotadas.size, 8, "todas as 8 vendas perdidas (das 8 células de 3 h do dia) foram anotadas");
  assertEquals(push.enviados.length, 8, "exatamente 1 aviso por venda perdida (sem duplicata)");
  for (let i = 0; i < 8; i++) {
    assertEquals(b.anotadas.get(ordId(20 + i))?.p_tipo, "aprovado_sem_pedido");
  }
});

Deno.test("(H) prefere pedido histórico PAGO sobre pedido expirado mais recente; se nunca houve pago, usa o ORD% mais recente", async () => {
  // Caso A: há um pedido pago anterior e um expirado mais recente -> consulta o pago primeiro (1 chamada ao MP).
  const pagoAntigo = pedidoQueCasa(10, { created_at: iso(AGORA - 48 * HORA), payment_status: "pago" });
  const expiradoRecente = pedidoQueCasa(11, { created_at: iso(AGORA - 24 * HORA), payment_status: "expirado", paid_at: null });
  const mpA = mpPorRota({
    janelas: [VAZIA, lista([order(2)])],
    consultaPorId: { [ordId(10)]: { status: 200, corpo: order(10) } },
  });
  const rA = await varrer({ banco: banco({ pedidos: [pagoAntigo, expiradoRecente] }), mp: mpA });
  assertEquals(rA.resumo.anomalias.aprovado_sem_pedido, 1);
  assertEquals(mpA.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/")).map((c) => c.url.pathname), [`/v1/orders/${ordId(10)}`]);

  // Caso B: loja nova sem nenhum pedido pago ainda, só um expirado com ORD% -> usa esse para provar a loja.
  const mpB = mpPorRota({
    janelas: [VAZIA, lista([order(2)])],
    consultaPorId: {
      [ordId(11)]: { status: 200, corpo: order(11, { status: "expired", status_detail: "expired" }) },
    },
  });
  const rB = await varrer({ banco: banco({ pedidos: [expiradoRecente] }), mp: mpB });
  assertEquals(rB.resumo.anomalias.aprovado_sem_pedido, 1);
  assertEquals(mpB.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/")).map((c) => c.url.pathname), [`/v1/orders/${ordId(11)}`]);
});

Deno.test("(H) NÃO dispara consulta histórica quando já houve casamento OU quando não há candidata sem_prova_da_loja", async () => {
  // (a) Já houve casamento nas janelas
  const b1 = banco({ pedidos: [pedidoQueCasa(1), pedidoQueCasa(10, { created_at: iso(AGORA - 48 * HORA) })] });
  const mp1 = mpPorRota({ janelas: [lista([order(1), order(2)]), VAZIA] });
  await varrer({ banco: b1, mp: mp1 });
  assertEquals(b1.consultasHistoricas.length, 0);
  assertEquals(mp1.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/")).length, 0);

  // (b) Sem casamento, mas só orders em_voo / com pedido existente / sem application_id
  const b2 = banco({ pedidos: [pedidoQueCasa(10, { created_at: iso(AGORA - 48 * HORA) })] });
  const mp2 = mpPorRota({
    janelas: [
      lista([
        order(2, { last_updated_date: iso(AGORA - 10 * MINUTO) }), // em_voo
        order(3, { integration_data: {} }), // sem application_id
      ]),
      VAZIA,
    ],
  });
  await varrer({ banco: b2, mp: mp2 });
  assertEquals(b2.consultasHistoricas.length, 0);
  assertEquals(mp2.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/")).length, 0);
});

Deno.test("(H) segurança e falhas do histórico são fail-closed: nunca acusa sem prova válida e nunca vaza PII", async () => {
  const historico = pedidoQueCasa(10, { created_at: iso(AGORA - 48 * HORA) });

  // 1. Order histórica no MP tem external_reference de OUTRO pedido -> rejeitada como prova.
  const rRefErrada = await varrer({
    banco: banco({ pedidos: [historico] }),
    mp: mpPorRota({
      janelas: [VAZIA, lista([order(2)])],
      consultaPorId: { [ordId(10)]: { status: 200, corpo: order(10, { external_reference: uuid(99) }) } },
    }),
  });
  assertEquals(rRefErrada.resumo.anomalias.aprovado_sem_pedido, 0);
  assertEquals(rRefErrada.resumo.classes.sem_prova_da_loja, 1);

  // 2. Order histórica tem application_id DIFERENTE (venda perdida era de outro canal da mesma conta) -> fora_do_app.
  const rOutroCanal = await varrer({
    banco: banco({ pedidos: [historico] }),
    mp: mpPorRota({
      janelas: [VAZIA, lista([order(2, { integration_data: { application_id: "999" } })])],
      consultaPorId: { [ordId(10)]: { status: 200, corpo: order(10) } },
    }),
  });
  assertEquals(rOutroCanal.resumo.anomalias.aprovado_sem_pedido, 0);
  assertEquals(rOutroCanal.resumo.classes.fora_do_app, 1);
  assertEquals(rOutroCanal.push.enviados.length, 0);

  // 3. consultarOrder falha (500 com PII, 404, rede) -> não lança, não acusa, ok:false, sem PII no log.
  for (
    const falha of [
      { status: 500, corpo: { payer: { email: "pagadora@exemplo.com", cpf: "12345678900" } } },
      { status: 404, corpo: { message: "not found" } },
      "rede" as Passo,
    ]
  ) {
    const rFalha = await varrer({
      banco: banco({ pedidos: [historico] }),
      mp: mpPorRota({ janelas: [VAZIA, lista([order(2)])], consultaPorId: { [ordId(10)]: falha } }),
    });
    assertEquals(rFalha.resumo.anomalias.aprovado_sem_pedido, 0);
    assertEquals(rFalha.resumo.classes.sem_prova_da_loja, 1);
    assertEquals(rFalha.resumo.ok, false);
    assertEquals(rFalha.resumo.completa, false);
    assertEquals(rFalha.push.enviados.length, 0);
    const todo = rFalha.logs.join("\n");
    assert(!todo.includes("pagadora@exemplo.com") && !todo.includes("12345678900") && !todo.includes(TOKEN));
  }

  // 4. Leitura histórica do banco falha (erro / lança / trava) -> não acusa, não lança, ok:false.
  for (const leituraHistorica of ["erro", "lanca", "trava"] as const) {
    const rBanco = await varrer({
      banco: banco({ pedidos: [historico], leituraHistorica }),
      mp: mpPorRota({ janelas: [VAZIA, lista([order(2)])] }),
      deps: { agora: () => AGORA, tempoLimiteDaChamadaMs: 200, tetoDaLeituraMs: 40 },
    });
    assertEquals(rBanco.resumo.anomalias.aprovado_sem_pedido, 0);
    assertEquals(rBanco.resumo.classes.sem_prova_da_loja, 1);
    assertEquals(rBanco.resumo.ok, false);
  }

  // 5. Sem orçamento para consulta histórica -> não chama consultarOrder, parouPorFaltaDeTempo:true, fail-closed.
  const bTempo = banco({ pedidos: [historico] });
  const mpTempo = mpPorRota({ janelas: [VAZIA, lista([order(2)])], consultaPorId: { [ordId(10)]: { status: 200, corpo: order(10) } } });
  const rTempo = await varrer({
    banco: bTempo,
    mp: mpTempo,
    tempoRestante: () => (bTempo.consultas.length > 0 ? 100 : 15_000),
  });
  assertEquals(rTempo.resumo.anomalias.aprovado_sem_pedido, 0);
  assertEquals(rTempo.resumo.classes.sem_prova_da_loja, 1);
  assertEquals(rTempo.resumo.parouPorFaltaDeTempo, true);
  assertEquals(mpTempo.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/")).length, 0);

  // 6. Histórico com gateway_payment_id clássico numérico ou verificando:... -> ignorado (0 chamadas a /v1/orders/{id}).
  const mpClassico = mpPorRota({ janelas: [VAZIA, lista([order(2)])] });
  const rClassico = await varrer({
    banco: banco({
      pedidos: [
        pedidoQueCasa(12, { gateway_payment_id: "12345678901", created_at: iso(AGORA - 48 * HORA) }),
        pedidoQueCasa(13, { gateway_payment_id: "verificando:abc:123", created_at: iso(AGORA - 47 * HORA) }),
      ],
    }),
    mp: mpClassico,
  });
  assertEquals(mpClassico.chamadas.filter((c) => c.url.pathname.startsWith("/v1/orders/")).length, 0);
  assertEquals(rClassico.resumo.classes.sem_prova_da_loja, 1);
  assertEquals(rClassico.resumo.ok, true);
});

// ── (A3) pedido encerrado (recusado/cancelado) preserva o tipo do webhook ─

Deno.test("(A3) pedido 'recusado' ou 'cancelado' com a mesma cobrança anota 'aprovado_em_pedido_encerrado' (não rebaixa o webhook) e usa a mesma chave de aviso", async () => {
  for (const status of ["recusado", "cancelado"]) {
    const c = cenario([order(2)], [pedidoQueCasa(2, { payment_status: status, paid_at: null })]);
    const r = await varrer(c);
    const anotacoes = c.banco.rpcs.filter((x) => x.nome === "anotar_pagamento_sem_registro");
    assertEquals(anotacoes.map((a) => a.args.p_tipo), ["aprovado_em_pedido_encerrado"], status);
    assertEquals(r.resumo.anomalias.aprovado_em_pedido_encerrado, 1, status);
    assertEquals(c.banco.avisos.get(`pagamento_sem_registro:${ordId(2)}`), "enviado", status);
    assert(r.push.enviados[0].body.includes("encerrado"), r.push.enviados[0].body);
  }
});
