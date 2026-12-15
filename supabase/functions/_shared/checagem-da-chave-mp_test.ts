// @ts-nocheck
/**
 * Checagem proativa da chave do Mercado Pago da loja (02/12/2026).
 *
 * O que este arquivo fixa:
 *   (A) a tabela de respostas do MP: só 401/403 DUAS VEZES SEGUIDAS é "recusada"; timeout, 429, 5xx,
 *       erro de rede e resposta torta são "não sei" (nada é marcado); 401 uma vez e depois 200 é "válida";
 *   (B) quem é checado: só a chave do LOJISTA. Loja sem chave ("sem_chave"), chave que não decifra
 *       ("ilegivel") e a chave da plataforma ("da_plataforma") não fazem NENHUMA chamada, leitura ou gravação;
 *   (C) o contador de rodadas seguidas (linha própria em app_settings, SEM migration), o aviso só na 3ª
 *       rodada, no máximo UM por dia, o contador que zera quando a chave volta a valer;
 *   (D) o aviso: texto exato, sem segredo; push que falha ou reserva que falha nunca derrubam nada.
 *
 * NENHUMA chamada real: `fetch` global bloqueado, banco em memória, token de mentira.
 */
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { FakeTime } from "jsr:@std/testing@1.0.21/time";
import {
  AVISO_DA_CHAVE_RECUSADA,
  conferirAChaveDaLoja,
  ORCAMENTO_DA_CHECAGEM_MS,
  perguntarSeAChaveValeu,
  RODADAS_ATE_AVISAR,
} from "./checagem-da-chave-mp.ts";
import {
  bancoDaChecagem,
  CHAVE_DO_CONTADOR_FALSA,
  mpRoteirizado,
  type RespostaRoteirizada,
} from "./checagem-da-chave-mp_fixtures.ts";

// O `setTimeout` de verdade, capturado ANTES de qualquer `FakeTime` (os testes dos prazos padrão
// esperam o trabalho real do `Response` com ele, enquanto o relógio falso fica parado).
const setTimeoutReal = globalThis.setTimeout;
const esperaReal = (ms: number) => new Promise<void>((r) => setTimeoutReal(r, ms));
async function ate(condicao: () => boolean, tetoMs = 3_000) {
  for (let t = 0; t < tetoMs && !condicao(); t += 5) await esperaReal(5);
}

// Nenhum teste deste arquivo pode falar com a rede de verdade.
globalThis.fetch = () => {
  throw new Error("chamada real ao fetch bloqueada no teste");
};

const TOKEN = "APP_USR-token-ficticio-da-checagem-7777";
const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
const T0 = Date.UTC(2026, 11, 2, 15, 0, 0); // 02/12/2026 12:00 em Brasília

const TEXTO_DO_AVISO =
  "O Mercado Pago recusou a chave da sua loja; seus clientes não conseguem pagar pelo app. Toque em Testar conexão e depois cole a chave nova. Se o Mercado Pago continuar recusando, fale com o suporte dele: a conta pode estar bloqueada.";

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

// ── (A) a tabela de respostas do Mercado Pago ───────────────────────────

const J = (status: number) => ({ status });
const TABELA: Array<{ nome: string; roteiro: RespostaRoteirizada[]; esperado: string; chamadas: number }> = [
  { nome: "200", roteiro: [J(200)], esperado: "valida", chamadas: 1 },
  { nome: "401 uma vez e depois 200", roteiro: [J(401), J(200)], esperado: "valida", chamadas: 2 },
  { nome: "403 uma vez e depois 200", roteiro: [J(403), J(200)], esperado: "valida", chamadas: 2 },
  { nome: "401 + 401", roteiro: [J(401), J(401)], esperado: "recusada", chamadas: 2 },
  { nome: "403 + 403", roteiro: [J(403), J(403)], esperado: "recusada", chamadas: 2 },
  { nome: "401 + 403", roteiro: [J(401), J(403)], esperado: "recusada", chamadas: 2 },
  { nome: "403 + 401", roteiro: [J(403), J(401)], esperado: "recusada", chamadas: 2 },
  { nome: "401 + 429", roteiro: [J(401), J(429)], esperado: "nao_sei", chamadas: 2 },
  { nome: "401 + 500", roteiro: [J(401), J(500)], esperado: "nao_sei", chamadas: 2 },
  { nome: "401 + timeout", roteiro: [J(401), "timeout"], esperado: "nao_sei", chamadas: 2 },
  { nome: "401 + erro de rede", roteiro: [J(401), "rede"], esperado: "nao_sei", chamadas: 2 },
  { nome: "401 + 200 com JSON torto", roteiro: [J(401), { status: 200, crua: "{torto" }], esperado: "nao_sei", chamadas: 2 },
  { nome: "429", roteiro: [J(429)], esperado: "nao_sei", chamadas: 1 },
  { nome: "500", roteiro: [J(500)], esperado: "nao_sei", chamadas: 1 },
  { nome: "502", roteiro: [J(502)], esperado: "nao_sei", chamadas: 1 },
  { nome: "503", roteiro: [J(503)], esperado: "nao_sei", chamadas: 1 },
  { nome: "400 (nem 401 nem 403 é recusa)", roteiro: [J(400)], esperado: "nao_sei", chamadas: 1 },
  { nome: "404", roteiro: [J(404)], esperado: "nao_sei", chamadas: 1 },
  { nome: "redirecionamento 302", roteiro: [J(302)], esperado: "nao_sei", chamadas: 1 },
  { nome: "timeout", roteiro: ["timeout"], esperado: "nao_sei", chamadas: 1 },
  { nome: "erro de rede", roteiro: ["rede"], esperado: "nao_sei", chamadas: 1 },
  { nome: "200 com JSON torto", roteiro: [{ status: 200, crua: "{torto" }], esperado: "nao_sei", chamadas: 1 },
  { nome: "200 com corpo que não é objeto (array)", roteiro: [{ status: 200, crua: "[1,2]" }], esperado: "nao_sei", chamadas: 1 },
  { nome: "200 com corpo vazio", roteiro: [{ status: 200, crua: "" }], esperado: "nao_sei", chamadas: 1 },
];

for (const caso of TABELA) {
  Deno.test(`(A) MP responde ${caso.nome}: ${caso.esperado}, ${caso.chamadas} chamada(s)`, async () => {
    const mp = mpRoteirizado(caso.roteiro);
    const { resultado, logs } = await comLogsCapturados(() =>
      perguntarSeAChaveValeu({
        token: TOKEN,
        fetchImpl: mp.fetchImpl,
        pausaEntreAsDuasMs: 0,
        tempoLimiteDaChamadaMs: 40,
      })
    );
    assertEquals(resultado, caso.esperado);
    assertEquals(mp.chamadas.length, caso.chamadas);
    for (const c of mp.chamadas) {
      assertEquals(c.url, "https://api.mercadopago.com/users/me", "só leitura, rota fixa");
      assertEquals(c.metodo, "GET");
      assertEquals(c.redirect, "manual", "o Authorization não acompanha redirecionamento");
      assertEquals(c.autorizacao, `Bearer ${TOKEN}`);
    }
    assert(!logs.some((l) => l.includes(TOKEN)), "o token nunca vai ao log");
  });
}

Deno.test("(A) há uma pausa entre as duas perguntas (a recusa precisa se repetir, não só aparecer)", async () => {
  const marcas: number[] = [];
  const fetchImpl = () => {
    marcas.push(performance.now());
    return Promise.resolve(new Response("{}", { status: 401 }));
  };
  const resultado = await perguntarSeAChaveValeu({ token: TOKEN, fetchImpl, pausaEntreAsDuasMs: 60, tempoLimiteDaChamadaMs: 500 });
  assertEquals(resultado, "recusada");
  assertEquals(marcas.length, 2);
  assert(marcas[1] - marcas[0] >= 55, `esperava ~60 ms entre as duas, veio ${marcas[1] - marcas[0]}`);
});

Deno.test("(A) cada pergunta tem teto próprio: um MP que nunca responde não prende a checagem", async () => {
  const mp = mpRoteirizado(["timeout"]);
  const inicio = performance.now();
  const resultado = await perguntarSeAChaveValeu({
    token: TOKEN,
    fetchImpl: mp.fetchImpl,
    pausaEntreAsDuasMs: 0,
    tempoLimiteDaChamadaMs: 30,
  });
  assertEquals(resultado, "nao_sei");
  assert(performance.now() - inicio < 1000);
});

Deno.test("(A) os tetos padrão cabem no que o plano prometeu: <= 4 s por pergunta e <= 12 s no total", () => {
  // O orçamento total da etapa (checagem + contador + push) é 12 s de perguntas + o teto do push (5 s).
  assertEquals(ORCAMENTO_DA_CHECAGEM_MS, 12_000 + 5_000);
});

// Os PRAZOS PADRÃO (sem passar `pausaEntreAsDuasMs` nem `tempoLimiteDaChamadaMs`) em tempo falso: o relógio só
// anda quando o teste manda, e cada `setTimeout` armado é gravado (o prazo de 4 s de uma pergunta é armado
// pelo `fetchComTempo`; a pausa de 3 s, por `perguntarSeAChaveValeu`). Nenhum outro teste usa os padrões.
// ATENÇÃO: o `FakeTime` devolve o `setTimeout` dele a cada `tickAsync`, então a gravação só enxerga o que foi
// armado ANTES do 1º tick (a 1ª pergunta e a pausa); o teto da 2ª pergunta é provado pelo relógio, não por ela.
async function comRelogioFalsoEPrazosGravados(
  corpo: (relogio: FakeTime, prazos: number[]) => Promise<void>,
) {
  using relogio = new FakeTime();
  const prazos: number[] = [];
  const setTimeoutFalso = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...resto: unknown[]) => {
    prazos.push(Number(ms));
    return setTimeoutFalso(fn, ms, ...resto);
  }) as typeof setTimeout;
  try {
    await corpo(relogio, prazos);
  } finally {
    globalThis.setTimeout = setTimeoutFalso;
  }
}

Deno.test("(A) padrão: 401 e a 2ª pergunta só sai depois de 3 s de pausa (nem antes, nem depois)", async () => {
  const mp = mpRoteirizado([J(401), J(401)]);
  await comRelogioFalsoEPrazosGravados(async (relogio, prazos) => {
    let resultado: string | undefined;
    const andamento = perguntarSeAChaveValeu({ token: TOKEN, fetchImpl: mp.fetchImpl })
      .then((r) => { resultado = r; });
    await ate(() => prazos.length >= 2);
    assertEquals(prazos.slice(0, 2), [4_000, 3_000], "1ª pergunta com teto de 4 s, depois a pausa de 3 s");
    assertEquals(mp.chamadas.length, 1, "a 2ª pergunta ainda não saiu: está na pausa");
    await relogio.tickAsync(2_999);
    await esperaReal(30);
    assertEquals(mp.chamadas.length, 1, "faltando 1 ms para os 3 s, a pausa ainda segura a 2ª pergunta");
    await relogio.tickAsync(1);
    await ate(() => mp.chamadas.length >= 2);
    assertEquals(mp.chamadas.length, 2, "aos 3 s exatos a 2ª pergunta sai");
    await andamento;
    assertEquals(resultado, "recusada");
  });
});

Deno.test("(A) padrão: um MP que nunca responde é cortado aos 4 s da 1ª pergunta (não aos 40 s) e vira 'não sei'", async () => {
  const mp = mpRoteirizado(["timeout"]);
  await comRelogioFalsoEPrazosGravados(async (relogio, prazos) => {
    let resultado: string | undefined;
    const andamento = perguntarSeAChaveValeu({ token: TOKEN, fetchImpl: mp.fetchImpl })
      .then((r) => { resultado = r; });
    await ate(() => prazos.length >= 1);
    assertEquals(prazos, [4_000]);
    await relogio.tickAsync(3_999);
    await esperaReal(30);
    assertEquals(resultado, undefined, "faltando 1 ms, a pergunta ainda espera");
    await relogio.tickAsync(1);
    await andamento;
    assertEquals(resultado, "nao_sei", "estourou o teto na 1ª pergunta: 'não sei', sem 2ª pergunta");
    assertEquals(mp.chamadas.length, 1);
  });
});

Deno.test("(A) padrão: 401 e depois um MP que nunca responde é cortado aos 4 s da 2ª pergunta", async () => {
  const mp = mpRoteirizado([J(401), "timeout"]);
  await comRelogioFalsoEPrazosGravados(async (relogio, prazos) => {
    let resultado: string | undefined;
    const andamento = perguntarSeAChaveValeu({ token: TOKEN, fetchImpl: mp.fetchImpl })
      .then((r) => { resultado = r; });
    await ate(() => prazos.length >= 2);
    assertEquals(prazos, [4_000, 3_000]);
    await relogio.tickAsync(3_000); // fim da pausa
    await ate(() => mp.chamadas.length >= 2); // a 2ª pergunta saiu, com o teto dela já armado
    await relogio.tickAsync(3_999);
    await esperaReal(30);
    assertEquals(resultado, undefined, "faltando 1 ms, a 2ª pergunta ainda espera");
    await relogio.tickAsync(1);
    await andamento;
    assertEquals(resultado, "nao_sei", "a 2ª pergunta estourou o teto: nada fica marcado como recusado");
    assertEquals(mp.chamadas.length, 2);
  });
});

// ── (B) quem é checado ──────────────────────────────────────────────────

function ambienteDaChecagem(opcoes: Record<string, unknown> = {}) {
  const banco = bancoDaChecagem(opcoes);
  const pushes: unknown[] = [];
  let entregues = 1;
  const argumentos = (extra: Record<string, unknown> = {}) => ({
    supabase: banco.supabase,
    origem: "lojista",
    token: TOKEN,
    rotulo: "reconciliar-pagamentos",
    enviarPushContado: (a: { aviso: unknown }) => {
      pushes.push(a.aviso);
      return Promise.resolve(entregues);
    },
    ...extra,
  });
  return { banco, pushes, argumentos, entregar: (n: number) => (entregues = n) };
}

const SEM_PAUSA = { pausaEntreAsDuasMs: 0, tempoLimiteDaChamadaMs: 40 };

for (
  const caso of [
    { nome: "loja SEM chave (ambiente sem token)", origem: "ambiente", token: null, estado: "sem_chave" },
    { nome: "chave que NÃO decifra (indisponível)", origem: "indisponivel", token: null, estado: "ilegivel" },
    { nome: "loja que roda na chave da plataforma", origem: "ambiente", token: "token-da-plataforma-falso", estado: "da_plataforma" },
  ]
) {
  Deno.test(`(B) ${caso.nome}: estado "${caso.estado}", ZERO chamada ao MP, ZERO acesso ao banco, ZERO aviso`, async () => {
    const e = ambienteDaChecagem();
    const mp = mpRoteirizado([{ status: 401 }]);
    const r = await conferirAChaveDaLoja(
      e.argumentos({ origem: caso.origem, token: caso.token, fetchImpl: mp.fetchImpl, deps: { ...SEM_PAUSA, agora: () => T0 } }),
    );
    assertEquals(r.estado, caso.estado);
    assertEquals(mp.chamadas.length, 0);
    assertEquals(e.banco.tabelas, []);
    assertEquals(e.banco.rpcs, []);
    assertEquals(e.pushes, []);
  });
}

Deno.test("(B) desligada: nenhuma chamada, nenhum acesso", async () => {
  const e = ambienteDaChecagem();
  const mp = mpRoteirizado([{ status: 401 }]);
  const r = await conferirAChaveDaLoja(e.argumentos({ fetchImpl: mp.fetchImpl, deps: { desligada: true } }));
  assertEquals(r.estado, "nao_sei");
  assertEquals(mp.chamadas.length, 0);
  assertEquals(e.banco.tabelas, []);
});

// ── (C) o contador, o aviso e o limite de um por dia ────────────────────

type Rodada = { roteiro: RespostaRoteirizada[]; agora: number };
async function rodar(e: ReturnType<typeof ambienteDaChecagem>, r: Rodada, extraDeps: Record<string, unknown> = {}) {
  const mp = mpRoteirizado(r.roteiro);
  const res = await conferirAChaveDaLoja(
    e.argumentos({ fetchImpl: mp.fetchImpl, deps: { ...SEM_PAUSA, agora: () => r.agora, ...extraDeps } }),
  );
  return { ...res, mp };
}
const RECUSA: RespostaRoteirizada[] = [{ status: 401 }, { status: 401 }];
const OK: RespostaRoteirizada[] = [{ status: 200 }];

Deno.test("(C) 2 rodadas recusadas: sem aviso; a 3ª: UM aviso com o texto exato; a 4ª no mesmo dia: nenhum", async () => {
  const e = ambienteDaChecagem();
  const r1 = await rodar(e, { roteiro: RECUSA, agora: T0 });
  assertEquals(r1.estado, "recusada");
  await rodar(e, { roteiro: RECUSA, agora: T0 + 10 * MINUTO });
  assertEquals(e.pushes, [], "duas rodadas ainda não bastam");
  assertEquals(RODADAS_ATE_AVISAR, 3);

  await rodar(e, { roteiro: RECUSA, agora: T0 + 20 * MINUTO });
  assertEquals(e.pushes.length, 1);
  assertEquals(e.pushes[0], { title: "Pagamento pelo app parado", body: TEXTO_DO_AVISO, url: "/admin-settings?id=pagamentos" });
  assertEquals(e.pushes[0], AVISO_DA_CHAVE_RECUSADA);

  await rodar(e, { roteiro: RECUSA, agora: T0 + 30 * MINUTO });
  await rodar(e, { roteiro: RECUSA, agora: T0 + 40 * MINUTO });
  assertEquals(e.pushes.length, 1, "no máximo UM aviso por dia por loja");
});

Deno.test("(C) no dia seguinte, com a chave ainda recusada: outro aviso", async () => {
  const e = ambienteDaChecagem();
  for (let i = 0; i < 3; i++) await rodar(e, { roteiro: RECUSA, agora: T0 + i * 10 * MINUTO });
  assertEquals(e.pushes.length, 1);
  // Mantém a sequência viva até o dia seguinte (rodadas de 10 em 10 min não cabem no teste; basta uma por salto).
  let t = T0 + 20 * MINUTO;
  while (t < T0 + DIA + 20 * MINUTO) {
    t += 30 * MINUTO;
    await rodar(e, { roteiro: RECUSA, agora: t });
  }
  assertEquals(e.pushes.length, 2, "um por dia: o segundo dia ganha o seu");
});

Deno.test("(C) a chave do aviso do dia segue o dia de BRASÍLIA (UTC-3), não o de Greenwich", async () => {
  const e = ambienteDaChecagem();
  // 03/12 02:30 UTC = 02/12 23:30 em Brasília.
  const base = Date.UTC(2026, 11, 3, 2, 30, 0);
  for (let i = 0; i < 3; i++) await rodar(e, { roteiro: RECUSA, agora: base + i * 10 * MINUTO });
  const reservas = e.banco.rpcs.filter((r) => r.nome === "reservar_aviso_ao_lojista").map((r) => r.args.p_chave);
  assert(reservas.length >= 1);
  // A rodada das 23:50 (Brasília) ainda é dia 02; a do dia 03 só depois das 00:00 de Brasília.
  assertEquals(reservas[0], "mp-chave-recusada:2026-12-02");
});

Deno.test("(C) chave volta a valer: o contador zera e as recusas seguintes recomeçam do 1 (nenhum aviso)", async () => {
  const e = ambienteDaChecagem();
  await rodar(e, { roteiro: RECUSA, agora: T0 });
  await rodar(e, { roteiro: RECUSA, agora: T0 + 10 * MINUTO });
  assert(e.banco.configuracoes.has(CHAVE_DO_CONTADOR_FALSA));
  const v = await rodar(e, { roteiro: OK, agora: T0 + 20 * MINUTO });
  assertEquals(v.estado, "valida");
  assert(!e.banco.configuracoes.has(CHAVE_DO_CONTADOR_FALSA), "a linha do contador some");
  await rodar(e, { roteiro: RECUSA, agora: T0 + 30 * MINUTO });
  await rodar(e, { roteiro: RECUSA, agora: T0 + 40 * MINUTO });
  assertEquals(e.pushes, [], "recomeçou do 1: duas recusadas depois da volta ainda não avisam");
});

Deno.test("(C) rodada em que o MP não deu para saber NÃO mexe no contador (nem soma, nem zera, nem avisa)", async () => {
  const e = ambienteDaChecagem();
  await rodar(e, { roteiro: RECUSA, agora: T0 });
  await rodar(e, { roteiro: RECUSA, agora: T0 + 10 * MINUTO });
  const antes = e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA);
  for (const incerto of [[{ status: 429 }], [{ status: 500 }], ["timeout"], ["rede"]] as RespostaRoteirizada[][]) {
    const r = await rodar(e, { roteiro: incerto, agora: T0 + 15 * MINUTO });
    assertEquals(r.estado, "nao_sei");
  }
  assertEquals(e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA), antes);
  assertEquals(e.pushes, []);
  // E a 3ª recusa de verdade ainda fecha a conta.
  await rodar(e, { roteiro: RECUSA, agora: T0 + 20 * MINUTO });
  assertEquals(e.pushes.length, 1);
});

Deno.test("(C) a sequência velha não vale: sem rodada recusada há mais de 35 min o contador recomeça do 1", async () => {
  const e = ambienteDaChecagem();
  await rodar(e, { roteiro: RECUSA, agora: T0 });
  await rodar(e, { roteiro: RECUSA, agora: T0 + 10 * MINUTO });
  // Um buraco de 3 h (cron parado, ou só rodadas incertas): isto NÃO é a 3ª rodada SEGUIDA.
  await rodar(e, { roteiro: RECUSA, agora: T0 + 3 * 60 * MINUTO });
  assertEquals(e.pushes, []);
  assertEquals(JSON.parse(e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA)).seguidas, 1);
});

Deno.test("(C) relógio que andou para trás (última rodada no FUTURO): a sequência não vale, recomeça do 1 e nenhum aviso sai", async () => {
  // 2 seguidas, marcadas 10 min À FRENTE de agora: sem a guarda `>= 0`, a diferença negativa cabia
  // na janela de 35 min, a conta virava 3 e o aviso saía com uma sequência que nunca existiu.
  const e = ambienteDaChecagem({ contadorInicial: { seguidas: 2, ultima_em: T0 + 10 * MINUTO } });
  const r = await rodar(e, { roteiro: RECUSA, agora: T0 });
  assertEquals(r.estado, "recusada");
  assertEquals(e.pushes, [], "uma marca no futuro não completa a 3ª rodada seguida");
  assertEquals(JSON.parse(e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA)), { seguidas: 1, ultima_em: T0 });
});

Deno.test("(C) contador corrompido ou com forma estranha vale como zero (e é reescrito), sem lançar", async () => {
  for (const lixo of ["não é json", "[]", "null", { seguidas: "três", ultima_em: 1 }, { seguidas: -4, ultima_em: T0 }, { seguidas: 2 }]) {
    const e = ambienteDaChecagem({ contadorInicial: lixo });
    const r = await rodar(e, { roteiro: RECUSA, agora: T0 });
    assertEquals(r.estado, "recusada");
    assertEquals(JSON.parse(e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA)).seguidas, 1);
    assertEquals(e.pushes, []);
  }
});

Deno.test("(C) contador que não dá para ler ou gravar: recusada continua recusada, mas NENHUM aviso (não dá para contar)", async () => {
  for (const falha of [{ falharLeituraDoContador: true }, { falharGravacaoDoContador: true }]) {
    const e = ambienteDaChecagem({ ...falha, contadorInicial: { seguidas: 2, ultima_em: T0 } });
    const antes = e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA);
    const r = await rodar(e, { roteiro: RECUSA, agora: T0 + MINUTO });
    assertEquals(r.estado, "recusada");
    assertEquals(e.pushes, []);
    // Leitura fora do ar não pode ser lida como "zero" e sobrescrever a contagem verdadeira.
    assertEquals(e.banco.configuracoes.get(CHAVE_DO_CONTADOR_FALSA), antes);
    assertEquals(e.banco.escritasNasConfiguracoes, []);
  }
});

Deno.test("(C) valida com a gravação fora do ar: só loga, não lança", async () => {
  const e = ambienteDaChecagem({ falharGravacaoDoContador: true, contadorInicial: { seguidas: 2, ultima_em: T0 } });
  const r = await rodar(e, { roteiro: OK, agora: T0 + MINUTO });
  assertEquals(r.estado, "valida");
});

// ── (D) o aviso ─────────────────────────────────────────────────────────

Deno.test("(D) o aviso não carrega chave, dado de cliente nem número de pedido", async () => {
  const e = ambienteDaChecagem();
  for (let i = 0; i < 3; i++) await rodar(e, { roteiro: RECUSA, agora: T0 + i * 10 * MINUTO });
  const texto = JSON.stringify(e.pushes[0]);
  assert(!texto.includes(TOKEN));
  assert(!texto.includes("APP_USR"));
  assert(!/#\d|pedido|R\$/i.test(texto), "sem número de pedido nem valor");
  assertEquals(Object.keys(e.pushes[0]).sort(), ["body", "title", "url"]);
});

Deno.test("(D) o log da checagem inteira nunca contém o token", async () => {
  const e = ambienteDaChecagem();
  const { logs } = await comLogsCapturados(async () => {
    for (let i = 0; i < 3; i++) await rodar(e, { roteiro: RECUSA, agora: T0 + i * 10 * MINUTO });
    await rodar(e, { roteiro: [{ status: 500 }], agora: T0 + 40 * MINUTO });
    await rodar(e, { roteiro: ["rede"], agora: T0 + 50 * MINUTO });
  });
  assert(logs.length > 0, "a checagem registra o que viu (só status)");
  assert(!logs.some((l) => l.includes(TOKEN) || l.includes("APP_USR")));
});

Deno.test("(D) push que LANÇA: a checagem devolve o estado normal, sem lançar", async () => {
  const e = ambienteDaChecagem();
  for (let i = 0; i < 2; i++) await rodar(e, { roteiro: RECUSA, agora: T0 + i * 10 * MINUTO });
  const mp = mpRoteirizado(RECUSA);
  const r = await conferirAChaveDaLoja(
    e.argumentos({
      fetchImpl: mp.fetchImpl,
      deps: { ...SEM_PAUSA, agora: () => T0 + 20 * MINUTO },
      enviarPushContado: () => Promise.reject(new Error("push fora do ar (dublê)")),
    }),
  );
  assertEquals(r.estado, "recusada");
});

Deno.test("(D) push que não chega a ninguém (0 entregues): a reserva é liberada e a próxima rodada tenta de novo; entregue, não repete", async () => {
  const e = ambienteDaChecagem();
  e.entregar(0);
  for (let i = 0; i < 3; i++) await rodar(e, { roteiro: RECUSA, agora: T0 + i * 10 * MINUTO });
  assertEquals(e.pushes.length, 1, "tentou na 3ª rodada, ninguém recebeu");
  e.entregar(1);
  await rodar(e, { roteiro: RECUSA, agora: T0 + 30 * MINUTO });
  assertEquals(e.pushes.length, 2, "tentou de novo e dessa vez entregou");
  await rodar(e, { roteiro: RECUSA, agora: T0 + 40 * MINUTO });
  assertEquals(e.pushes.length, 2, "entregue uma vez, o dia está pago");
});

Deno.test("(D) reserva do aviso que falha: NENHUM push (um aviso por dia não pode virar um por rodada)", async () => {
  for (const falha of [{ falharReserva: true }, { reservaLanca: true }]) {
    const e = ambienteDaChecagem(falha);
    let estado = "";
    for (let i = 0; i < 4; i++) estado = (await rodar(e, { roteiro: RECUSA, agora: T0 + i * 10 * MINUTO })).estado;
    assertEquals(estado, "recusada");
    assertEquals(e.pushes, []);
  }
});

Deno.test("(D) a checagem que lança (dublê de `perguntar`) propaga para quem chamou tratar — e não deixa rastro no contador", async () => {
  const e = ambienteDaChecagem({ contadorInicial: { seguidas: 2, ultima_em: T0 } });
  await assertRejects(() =>
    conferirAChaveDaLoja(e.argumentos({
      deps: { perguntar: () => Promise.reject(new Error("boom (dublê)")), agora: () => T0 + MINUTO },
    }))
  );
  assertEquals(e.banco.escritasNasConfiguracoes, []);
  assertEquals(e.pushes, []);
});
