// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs — o ritmo de chamadas e
 * o orçamento de `gh` da frota rodando DENTRO do job (T6q do plano E2,
 * SPEC-T6-FROTA-NO-JOB, invariantes 5 e 6, 01/12/2026).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o ritmo do job é de 120 por minuto e 7200 por hora, passado explícito:
 *    120 vezes seguidas não esperam, a 121ª espera o minuto inteiro (119 ou
 *    121 seriam outro teto); e ele NÃO usa a semente do diário — instantes
 *    recentes oferecidos como `jaDisparados` ou como diário não atrasam a
 *    primeira vez (o `criarRitmo` do disparar.mjs, sem parâmetros, é o de
 *    30/min e 400/h);
 *  - o embrulho do `rodarGh` conta TODA chamada, inclusive a que lança (síncrona
 *    ou rejeitada: a requisição pode ter saído), devolve e lança exatamente o
 *    que o `gh` de baixo devolve e lança, e repassa `args` e `opcoes`;
 *  - o contador esquece a chamada com 1 h ou mais (3.599.999 ms ainda conta,
 *    3.600.000 ms já não, a mesma régua do `criarRitmo`) e nunca esquece antes;
 *  - o orçamento está acima com 801 chamadas na última hora, e não com 800;
 *    ler o contador não o consome.
 *
 * Relógio e `gh` são dublês: nenhuma rede, nenhum sleep real.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ORCAMENTO_DE_GH_POR_HORA,
  RITMO_DO_JOB_POR_HORA,
  RITMO_DO_JOB_POR_MINUTO,
  criarOrcamentoDeGh,
  criarRitmoDoJob,
} from "../scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs";

const T0 = Date.parse("2026-12-01T12:00:00Z");
const MINUTO = 60_000;
const HORA = 3_600_000;

function relogioFalso() {
  let t = T0;
  const sonos = [];
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      sonos.push(ms);
      t += ms;
    },
    andar: (ms) => {
      t += ms;
    },
    sonos,
    passou: () => t - T0,
  };
}

/** Um `gh` de mentira que anota o que recebeu e devolve o texto pedido. */
function ghDeDuble(resposta = "{}") {
  const chamadas = [];
  const rodarGh = (args, opcoes) => {
    chamadas.push({ args, opcoes });
    return Promise.resolve(resposta);
  };
  return { chamadas, rodarGh };
}

// ─── o ritmo do job ────────────────────────────────────────────────────────

Deno.test("ritmo do job: os tetos são 120 por minuto e 7200 por hora", () => {
  assertEquals(RITMO_DO_JOB_POR_MINUTO, 120);
  assertEquals(RITMO_DO_JOB_POR_HORA, 7200);
});

Deno.test("ritmo do job: 120 vezes seguidas não esperam, a 121ª espera o minuto", async () => {
  const relogio = relogioFalso();
  const ritmo = criarRitmoDoJob({ relogio });
  for (let i = 0; i < 120; i++) await ritmo.vez();
  // 119 por minuto faria a 120ª esperar; 121 deixaria a 121ª passar direto
  assertEquals(relogio.sonos, []);
  assertEquals(relogio.passou(), 0);
  await ritmo.vez();
  assertEquals(relogio.sonos, [MINUTO]);
  assertEquals(relogio.passou(), MINUTO);
});

Deno.test("ritmo do job: a hora cheia de 120 por minuto cabe inteira (7200), sem espera extra", async () => {
  const relogio = relogioFalso();
  const ritmo = criarRitmoDoJob({ relogio });
  // 60 minutos × 120: só as 59 viradas de minuto esperam; a 7200ª não espera
  for (let i = 0; i < 7200; i++) await ritmo.vez();
  assertEquals(relogio.sonos.length, 59);
  assert(relogio.sonos.every((ms) => ms === MINUTO));
  assertEquals(relogio.passou(), 59 * MINUTO);
});

Deno.test("ritmo do job: NÃO usa a semente do diário (jaDisparados e diário recentes não atrasam)", async () => {
  const relogio = relogioFalso();
  const agora = relogio.agora();
  const recentes = Array.from({ length: 500 }, (_, i) => agora - 1000 + i);
  const ritmo = criarRitmoDoJob({
    relogio,
    jaDisparados: recentes,
    diario: { estado: () => ({ lojas: { x: { disparos: recentes } } }) },
  });
  await ritmo.vez();
  assertEquals(relogio.passou(), 0);
});

// ─── o contador de gh ──────────────────────────────────────────────────────

Deno.test("orçamento: o teto é de 800 chamadas por hora", () => {
  assertEquals(ORCAMENTO_DE_GH_POR_HORA, 800);
});

Deno.test("orçamento: começa em zero e não está acima", () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  assertEquals(orcamento.chamadasNaUltimaHora(), 0);
  assertEquals(orcamento.acimaDoOrcamento(), false);
});

Deno.test("orçamento: o embrulho conta toda chamada e repassa args, opcoes e a resposta", async () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  const gh = ghDeDuble('{"ok":true}');
  const rodarGh = orcamento.envolver(gh.rodarGh);
  const args = ["api", "repos/x/y/git/ref/heads/b"];
  const opcoes = { timeout: 1234 };
  const saida = await rodarGh(args, opcoes);
  await rodarGh(["run", "list"]);
  assertEquals(saida, '{"ok":true}');
  assertStrictEquals(gh.chamadas[0].args, args);
  assertStrictEquals(gh.chamadas[0].opcoes, opcoes);
  assertEquals(gh.chamadas[1].args, ["run", "list"]);
  assertEquals(orcamento.chamadasNaUltimaHora(), 2);
});

Deno.test("orçamento: a chamada que lança (rejeitada) também conta, e o erro é o mesmo", async () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  const erro = new Error("HTTP 403: rate limit");
  const rodarGh = orcamento.envolver(() => Promise.reject(erro));
  const pego = await assertRejects(() => rodarGh(["api", "x"]));
  assertStrictEquals(pego, erro);
  assertEquals(orcamento.chamadasNaUltimaHora(), 1);
});

Deno.test("orçamento: a chamada que lança de forma síncrona também conta, e o erro é o mesmo", () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  const erro = new Error("gh não está no PATH");
  const rodarGh = orcamento.envolver(() => {
    throw erro;
  });
  const pego = assertThrows(() => rodarGh(["api", "x"]));
  assertStrictEquals(pego, erro);
  assertEquals(orcamento.chamadasNaUltimaHora(), 1);
});

Deno.test("orçamento: esquece a chamada de 1 h ou mais, e só ela", async () => {
  const relogio = relogioFalso();
  const orcamento = criarOrcamentoDeGh({ relogio });
  const rodarGh = orcamento.envolver(ghDeDuble().rodarGh);
  await rodarGh(["a"]); // em T0
  relogio.andar(MINUTO);
  await rodarGh(["b"]); // em T0 + 1 min
  // 1 ms antes de a primeira fazer 1 h: as duas ainda contam
  relogio.andar(HORA - MINUTO - 1);
  assertEquals(relogio.agora() - T0, HORA - 1);
  assertEquals(orcamento.chamadasNaUltimaHora(), 2);
  // exatamente 1 h: a primeira já foi esquecida, a segunda ainda não
  relogio.andar(1);
  assertEquals(orcamento.chamadasNaUltimaHora(), 1);
  // 1 h depois da segunda: nenhuma
  relogio.andar(MINUTO);
  assertEquals(orcamento.chamadasNaUltimaHora(), 0);
});

Deno.test("orçamento: o que foi esquecido deixa de pesar (800 velhas + 1 nova = dentro)", async () => {
  const relogio = relogioFalso();
  const orcamento = criarOrcamentoDeGh({ relogio });
  const rodarGh = orcamento.envolver(ghDeDuble().rodarGh);
  for (let i = 0; i < 801; i++) await rodarGh(["velha"]);
  assertEquals(orcamento.acimaDoOrcamento(), true);
  relogio.andar(HORA);
  await rodarGh(["nova"]);
  assertEquals(orcamento.chamadasNaUltimaHora(), 1);
  assertEquals(orcamento.acimaDoOrcamento(), false);
});

Deno.test("orçamento: 800 na última hora ainda está dentro, 801 está acima", async () => {
  const relogio = relogioFalso();
  const orcamento = criarOrcamentoDeGh({ relogio });
  const rodarGh = orcamento.envolver(ghDeDuble().rodarGh);
  for (let i = 0; i < 800; i++) await rodarGh(["a"]);
  assertEquals(orcamento.chamadasNaUltimaHora(), 800);
  assertEquals(orcamento.acimaDoOrcamento(), false);
  await rodarGh(["a"]);
  assertEquals(orcamento.chamadasNaUltimaHora(), 801);
  assertEquals(orcamento.acimaDoOrcamento(), true);
});

Deno.test("orçamento: ler o contador não o consome", async () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  const rodarGh = orcamento.envolver(ghDeDuble().rodarGh);
  await rodarGh(["a"]);
  for (let i = 0; i < 5; i++) {
    orcamento.chamadasNaUltimaHora();
    orcamento.acimaDoOrcamento();
  }
  assertEquals(orcamento.chamadasNaUltimaHora(), 1);
});

Deno.test("orçamento: dois embrulhos do mesmo orçamento somam no mesmo contador", async () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  const a = orcamento.envolver(ghDeDuble().rodarGh);
  const b = orcamento.envolver(ghDeDuble().rodarGh);
  await a(["x"]);
  await b(["y"]);
  assertEquals(orcamento.chamadasNaUltimaHora(), 2);
});

Deno.test("orçamento: embrulhar algo que não é função recusa antes de qualquer chamada", () => {
  const orcamento = criarOrcamentoDeGh({ relogio: relogioFalso() });
  assertThrows(() => orcamento.envolver(undefined), Error, "rodarGh");
});
