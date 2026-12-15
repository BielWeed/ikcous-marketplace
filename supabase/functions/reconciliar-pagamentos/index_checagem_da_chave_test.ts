// @ts-nocheck
/**
 * reconciliar-pagamentos — a CHECAGEM da chave do Mercado Pago dentro da rodada (02/12/2026).
 *
 * O que este arquivo fixa (a decisão do sócio, item por item):
 *   (1) a checagem é o ÚLTIMO passo antes de gravar o batimento: a rodada recusada grava
 *       degradado com "pagamentos" e a gravação do batimento continua sendo a última coisa da rodada;
 *   (2) só vira "recusada" com 401/403 duas vezes; "não sei" (429, 5xx, rede, timeout, torto) não muda NADA
 *       na resposta; chave válida também não;
 *   (3) loja SEM chave, chave que NÃO decifra e chave da plataforma: ZERO pergunta ao MP, ZERO escrita
 *       no banco, resposta IDÊNTICA à de sem checagem (o alarme de "sem chave" de hoje não muda; só o novo
 *       sinal distingue os dois);
 *   (4) a checagem NUNCA muda a resposta: rodada com checagem que lança === rodada sem checagem; checagem
 *       que trava só espera o teto; sem sobra de tempo no orçamento da rodada, nem começa;
 *   (5) o aviso à lojista: 3ª rodada seguida recusada = UM aviso; 4ª no mesmo dia = nenhum; dia seguinte =
 *       outro; chave que volta a valer zera; push que falha ou lança não muda a rodada;
 *   (6) nenhuma chamada real, nenhum token em log, resposta ou aviso.
 */
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { handler } from "./index.ts";
import {
  bancoDaChecagem,
  CHAVE_DO_CONTADOR_FALSA,
  mpRoteirizado,
  type RespostaRoteirizada,
} from "../_shared/checagem-da-chave-mp_fixtures.ts";
import {
  CHAVE_CIFRA_TESTE,
  CHAVE_SERVICE_ROLE_FALSA,
  registroMpDeTeste,
  TOKEN_LOJISTA_FALSO,
} from "../_shared/credenciais-mp_fixtures.ts";

// Nenhum teste deste arquivo pode falar com a rede de verdade.
globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const SEGREDO = "segredo-ficticio-da-checagem-da-chave";
Deno.env.set("RECONCILIACAO_SECRET", SEGREDO);
Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
Deno.env.delete("MP_ACCESS_TOKEN");

const MINUTO = 60_000;
const T0 = Date.UTC(2026, 11, 2, 15, 0, 0);
const PORTA = "saude_da_reconciliacao_registrar";
const TEXTO_DA_ETAPA = "O Mercado Pago recusou a chave da loja.";
const RECUSA: RespostaRoteirizada[] = [{ status: 401 }, { status: 401 }];
const OK: RespostaRoteirizada[] = [{ status: 200 }];

function requisicao() {
  return new Request("http://localhost/reconciliar-pagamentos", {
    method: "POST",
    headers: { "x-reconciliacao-secret": SEGREDO },
  });
}

async function bancoDeLojista(opcoes: Record<string, unknown> = {}) {
  return bancoDaChecagem({
    registroMp: await registroMpDeTeste(),
    chaveDoClient: CHAVE_SERVICE_ROLE_FALSA,
    ...opcoes,
  });
}

type Rodada = {
  roteiro?: RespostaRoteirizada[];
  /** Epoch ms do relógio de calendário da checagem. */
  quando?: number;
  checagem?: Record<string, unknown>;
  pushes?: unknown[];
  push?: () => Promise<number>;
  agora?: () => number;
};

async function rodar(banco: ReturnType<typeof bancoDaChecagem>, r: Rodada = {}) {
  const mp = mpRoteirizado(r.roteiro ?? OK);
  const reais = { log: console.log, warn: console.warn, error: console.error };
  const logs: string[] = [];
  const guardar = (...a: unknown[]) => {
    logs.push(a.map((x) => (typeof x === "string" ? x : x instanceof Error ? `${x.name}: ${x.message} ${x.stack}` : JSON.stringify(x) ?? String(x))).join(" "));
  };
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  try {
    const resposta = await handler(requisicao(), {
      supabase: banco.supabase,
      fetchImpl: mp.fetchImpl,
      enviarPush: () => Promise.resolve(),
      enviarComprovante: () => Promise.resolve(),
      enviarAvisoAtrasado: () => Promise.resolve(),
      enviarPushContado: (a: { aviso: unknown }) => {
        r.pushes?.push(a.aviso);
        return r.push ? r.push() : Promise.resolve(1);
      },
      vendedorId: "123456",
      ...(r.agora ? { agora: r.agora } : {}),
      // 02/12/2026: a varredura horária (só no minuto UTC 0 a 9) também pergunta ao MP; estes testes contam as
      // chamadas ("a única chamada ao MP é GET /users/me"). A varredura é coberta em index_varredura_do_mp_test.ts.
      varredura: { desligada: true },
      checagemDaChave: {
        pausaEntreAsDuasMs: 0,
        tempoLimiteDaChamadaMs: 50,
        agora: () => r.quando ?? T0,
        ...(r.checagem ?? {}),
      },
    });
    return { status: resposta.status, corpo: await resposta.json(), logs, mp };
  } finally {
    console.log = reais.log;
    console.warn = reais.warn;
    console.error = reais.error;
  }
}

/** A mesma rodada SEM checagem: a régua de "a resposta não mudou". */
async function semChecagem(opcoes: Record<string, unknown> = {}, r: Rodada = {}) {
  return rodar(await bancoDeLojista(opcoes), { ...r, checagem: { desligada: true } });
}

// ── (1) e (2) a rodada recusada, e as que não mudam nada ────────────────

Deno.test("recusada (401 + 401): a etapa 'pagamentos' falha com o texto novo, o resto da resposta é IDÊNTICO ao de sem checagem, e o batimento continua sendo a última coisa da rodada", async () => {
  const base = await semChecagem();
  assertEquals(base.corpo.degradado, false);

  const banco = await bancoDeLojista();
  const r = await rodar(banco, { roteiro: RECUSA });

  assertEquals(r.status, 200);
  assertEquals(r.mp.chamadas.length, 2);
  assertEquals(r.corpo, {
    ...base.corpo,
    degradado: true,
    fila_vazia: false,
    etapas: {
      ...base.corpo.etapas,
      pagamentos: { ok: false, erro: TEXTO_DA_ETAPA, processados: 0, falhas: 1 },
    },
  });
  const gravacoes = banco.rpcs.filter((c) => c.nome === PORTA);
  assertEquals(gravacoes.map((g) => g.args), [{ p_degradado: true, p_etapas_com_falha: ["pagamentos"] }]);
  assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`, "o batimento é a última coisa da rodada");
  assertEquals(banco.ordem.at(-2), "from:app_settings", "a checagem (contador) é o passo imediatamente antes do batimento");
});

for (
  const caso of [
    { nome: "válida (200)", roteiro: OK },
    { nome: "429", roteiro: [{ status: 429 }] },
    { nome: "500", roteiro: [{ status: 500 }] },
    { nome: "timeout", roteiro: ["timeout"] },
    { nome: "erro de rede", roteiro: ["rede"] },
    { nome: "200 com JSON torto", roteiro: [{ status: 200, crua: "{torto" }] },
    { nome: "401 uma vez e depois 200", roteiro: [{ status: 401 }, { status: 200 }] },
    { nome: "401 e depois 429", roteiro: [{ status: 401 }, { status: 429 }] },
  ] as Array<{ nome: string; roteiro: RespostaRoteirizada[] }>
) {
  Deno.test(`MP ${caso.nome}: a resposta da rodada é IDÊNTICA à de sem checagem e o batimento sai saudável`, async () => {
    const base = await semChecagem();
    const banco = await bancoDeLojista();
    const r = await rodar(banco, { roteiro: caso.roteiro });
    assertEquals(r.status, base.status);
    assertEquals(r.corpo, base.corpo);
    assertEquals(banco.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args), [
      { p_degradado: false, p_etapas_com_falha: [] },
    ]);
  });
}

// ── (3) quem NÃO é checado ──────────────────────────────────────────────

Deno.test("loja SEM chave: o alarme de hoje não muda (mesma resposta de sem checagem, com o texto antigo), ZERO pergunta ao MP, ZERO escrita", async () => {
  // Sem registro do lojista e sem MP_ACCESS_TOKEN no ambiente: origem "ambiente", sem token.
  const opcoes = { registroMp: null };
  const base = await semChecagem(opcoes);
  assertEquals(base.corpo.etapas.pagamentos.erro, "Credencial do Mercado Pago indisponível.");

  const banco = await bancoDeLojista(opcoes);
  const r = await rodar(banco, { roteiro: RECUSA });
  assertEquals(r.corpo, base.corpo);
  assertEquals(r.corpo.etapas.pagamentos.erro, "Credencial do Mercado Pago indisponível.", "o texto de 'sem chave' é o de sempre, NÃO o de 'recusada'");
  assertEquals(r.mp.chamadas.length, 0);
  assertEquals(banco.escritasNasConfiguracoes, []);
  assertEquals(banco.rpcs.filter((c) => c.nome.includes("aviso")), []);
});

Deno.test("chave que NÃO decifra (cofre ausente): continua contando como falha como hoje, ZERO pergunta ao MP, ZERO escrita", async () => {
  const registro = await registroMpDeTeste();
  Deno.env.delete("MP_CHAVES_ENCRYPTION_KEY");
  try {
    const base = await rodar(await bancoDeLojista({ registroMp: registro }), { checagem: { desligada: true } });
    assertEquals(base.corpo.etapas.pagamentos.ok, false);
    const banco = await bancoDeLojista({ registroMp: registro });
    const r = await rodar(banco, { roteiro: RECUSA });
    assertEquals(r.corpo, base.corpo);
    assertEquals(r.corpo.etapas.pagamentos.erro, "Credencial do Mercado Pago indisponível.");
    assertEquals(r.mp.chamadas.length, 0);
    assertEquals(banco.escritasNasConfiguracoes, []);
  } finally {
    Deno.env.set("MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE);
  }
});

Deno.test("loja que roda na chave da plataforma (MP_ACCESS_TOKEN, sem chave própria): não é checada", async () => {
  Deno.env.set("MP_ACCESS_TOKEN", "token-da-plataforma-falso");
  try {
    const opcoes = { registroMp: null };
    const base = await semChecagem(opcoes);
    const banco = await bancoDeLojista(opcoes);
    const r = await rodar(banco, { roteiro: RECUSA });
    assertEquals(r.corpo, base.corpo);
    assertEquals(r.mp.chamadas.length, 0);
    assertEquals(banco.escritasNasConfiguracoes, []);
  } finally {
    Deno.env.delete("MP_ACCESS_TOKEN");
  }
});

// ── (4) a checagem nunca muda a resposta ────────────────────────────────

Deno.test("rodada com checagem que LANÇA === rodada sem checagem (síncrono e assíncrono), e o batimento sai igual", async () => {
  const base = await semChecagem();
  for (
    const perguntar of [
      () => {
        throw new Error("boom síncrono (dublê)");
      },
      () => Promise.reject(new Error("boom assíncrono (dublê)")),
    ]
  ) {
    const banco = await bancoDeLojista();
    const r = await rodar(banco, { checagem: { perguntar } });
    assertEquals(r.status, base.status);
    assertEquals(r.corpo, base.corpo);
    assertEquals(banco.rpcs.filter((c) => c.nome === PORTA).map((g) => g.args), [
      { p_degradado: false, p_etapas_com_falha: [] },
    ]);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
  }
});

Deno.test("checagem que TRAVA para sempre: a rodada espera só o teto da etapa e responde IGUAL", async () => {
  const base = await semChecagem();
  const banco = await bancoDeLojista();
  const inicio = performance.now();
  const r = await rodar(banco, { checagem: { perguntar: () => new Promise(() => {}), orcamentoMs: 60 } });
  assert(performance.now() - inicio < 2000, "não pode ficar presa na checagem");
  assertEquals(r.corpo, base.corpo);
  assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
});

Deno.test("SÓ roda se sobrar tempo no orçamento da rodada: com 17 s de sobra roda; com um milissegundo a menos, não pergunta nada", async () => {
  // ORCAMENTO_TOTAL (115 s) - decorrido - teto do batimento (5 s) >= 12 s de perguntas + 5 s de push.
  const relogio = (decorrido: number) => {
    let primeira = true;
    return () => {
      if (primeira) {
        primeira = false;
        return 0;
      }
      return decorrido;
    };
  };
  const roda = await rodar(await bancoDeLojista(), { roteiro: RECUSA, agora: relogio(93_000) });
  assertEquals(roda.mp.chamadas.length, 2, "93 s gastos: sobram exatamente 17 s, roda");
  assertEquals(roda.corpo.etapas.pagamentos.erro, TEXTO_DA_ETAPA);

  const base = await rodar(await bancoDeLojista(), { checagem: { desligada: true }, agora: relogio(93_001) });
  const banco = await bancoDeLojista();
  const pula = await rodar(banco, { roteiro: RECUSA, agora: relogio(93_001) });
  assertEquals(pula.mp.chamadas.length, 0, "sem sobra, nem pergunta");
  assertEquals(pula.corpo, base.corpo);
  assertEquals(banco.escritasNasConfiguracoes, []);
});

// ── (5) o contador e o aviso, ponta a ponta pela rodada ─────────────────

Deno.test("3 rodadas recusadas: 2 sem aviso, a 3ª com UM (texto exato), a 4ª no mesmo dia sem; no dia seguinte outro", async () => {
  const banco = await bancoDeLojista();
  const pushes: unknown[] = [];
  const passo = (quando: number) => rodar(banco, { roteiro: RECUSA, quando, pushes });

  await passo(T0);
  await passo(T0 + 10 * MINUTO);
  assertEquals(pushes.length, 0);
  await passo(T0 + 20 * MINUTO);
  assertEquals(pushes, [{
    title: "Pagamento pelo app parado",
    body: "O Mercado Pago recusou a chave da sua loja; seus clientes não conseguem pagar pelo app. Toque em Testar conexão e depois cole a chave nova. Se o Mercado Pago continuar recusando, fale com o suporte dele: a conta pode estar bloqueada.",
    url: "/admin-settings?id=pagamentos",
  }]);
  await passo(T0 + 30 * MINUTO);
  assertEquals(pushes.length, 1, "a 4ª rodada do mesmo dia não repete");

  // Rodadas de 30 em 30 min até passar da meia-noite de Brasília (03:00 UTC = T0 + 12 h).
  for (let t = T0 + 60 * MINUTO; t <= T0 + 13 * 60 * MINUTO; t += 30 * MINUTO) await passo(t);
  assertEquals(pushes.length, 2, "no dia seguinte, outro aviso");
});

Deno.test("chave volta a valer: o contador zera e nenhum aviso sai depois", async () => {
  const banco = await bancoDeLojista();
  const pushes: unknown[] = [];
  await rodar(banco, { roteiro: RECUSA, quando: T0, pushes });
  await rodar(banco, { roteiro: RECUSA, quando: T0 + 10 * MINUTO, pushes });
  await rodar(banco, { roteiro: OK, quando: T0 + 20 * MINUTO, pushes });
  assert(!banco.configuracoes.has(CHAVE_DO_CONTADOR_FALSA));
  await rodar(banco, { roteiro: RECUSA, quando: T0 + 30 * MINUTO, pushes });
  await rodar(banco, { roteiro: RECUSA, quando: T0 + 40 * MINUTO, pushes });
  assertEquals(pushes, []);
});

Deno.test("push que FALHA ou LANÇA na 3ª rodada: a resposta é IDÊNTICA à da rodada com push que funciona", async () => {
  const comContador = { contadorInicial: { seguidas: 2, ultima_em: T0 } };
  const quando = T0 + 10 * MINUTO;
  const boa = await rodar(await bancoDeLojista(comContador), { roteiro: RECUSA, quando });
  for (
    const push of [() => Promise.resolve(0), () => Promise.reject(new Error("push fora do ar (dublê)")), () => {
      throw new Error("push lançou síncrono (dublê)");
    }]
  ) {
    const banco = await bancoDeLojista(comContador);
    const r = await rodar(banco, { roteiro: RECUSA, quando, push });
    assertEquals(r.status, boa.status);
    assertEquals(r.corpo, boa.corpo);
    assertEquals(banco.ordem.at(-1), `rpc:${PORTA}`);
  }
});

Deno.test("contador sem leitura/gravação (banco de configurações fora do ar): rodada recusada, resposta igual e NENHUM aviso", async () => {
  const boa = await rodar(await bancoDeLojista(), { roteiro: RECUSA });
  for (const falha of [{ falharLeituraDoContador: true }, { falharGravacaoDoContador: true }]) {
    const pushes: unknown[] = [];
    const banco = await bancoDeLojista({ ...falha, contadorInicial: { seguidas: 2, ultima_em: T0 } });
    const r = await rodar(banco, { roteiro: RECUSA, quando: T0 + 10 * MINUTO, pushes });
    assertEquals(r.corpo, boa.corpo);
    assertEquals(pushes, []);
  }
});

// ── (6) nada de segredo, nada de rede real ──────────────────────────────

Deno.test("o token nunca aparece em log, resposta ou aviso, e a única chamada ao MP é GET /users/me", async () => {
  const banco = await bancoDeLojista();
  const pushes: unknown[] = [];
  const todos: Array<Awaited<ReturnType<typeof rodar>>> = [];
  for (let i = 0; i < 3; i++) todos.push(await rodar(banco, { roteiro: RECUSA, quando: T0 + i * 10 * MINUTO, pushes }));
  todos.push(await rodar(banco, { roteiro: [{ status: 500 }], quando: T0 + 40 * MINUTO, pushes }));
  todos.push(await rodar(banco, { roteiro: ["rede"], quando: T0 + 50 * MINUTO, pushes }));

  for (const r of todos) {
    assert(!r.logs.some((l) => l.includes(TOKEN_LOJISTA_FALSO)), "token em log");
    assert(!JSON.stringify(r.corpo).includes(TOKEN_LOJISTA_FALSO), "token na resposta");
    for (const c of r.mp.chamadas) {
      assertEquals(c.url, "https://api.mercadopago.com/users/me");
      assertEquals(c.metodo, "GET");
    }
  }
  assert(!JSON.stringify(pushes).includes(TOKEN_LOJISTA_FALSO));
  assert(![...banco.configuracoes.entries()].some(([k, v]) => k === CHAVE_DO_CONTADOR_FALSA && v.includes(TOKEN_LOJISTA_FALSO)));
  // As 5 rodadas × (2 + 2 + 2 + 1 + 1 perguntas) — nada além de /users/me.
  assertEquals(todos.map((r) => r.mp.chamadas.length), [2, 2, 2, 1, 1]);
});
