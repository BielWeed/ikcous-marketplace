// @ts-nocheck
/**
 * passosDeConserto (scripts/frota/publicar-release.mjs) — o próximo passo
 * seguro de cada loja como DADO (29/11/2026, tarefa 4 do PLANO-ORQUESTRADOR-
 * BANCO-EM-LOTE-29-11): o orquestrador da frota vai disparar os workflows a
 * partir desta lista, sem reler o texto que o portão imprime.
 *
 * O QUE ESTES TESTES MEDEM:
 *  - caracterização: `comandosDeConserto` segue BYTE A BYTE igual ao de antes
 *    da extração. Os casos de tests/fixtures/frota-conserto-caracterizacao.json
 *    foram GRAVADOS da versão de antes da extração enquanto rodavam as
 *    provas do portão (publicar_release, bordas, paralelo, estado_da_loja,
 *    conferir, reserva): 1506 chamadas, 981 entradas distintas, 17 formas de
 *    saída; ficaram até dois casos por forma, só com os campos que a função
 *    lê;
 *  - a lista estruturada carrega TUDO o que o texto diz: remontar o texto a
 *    partir de { nota, disparos: [{ workflow, ref, inputs }] } dá a mesma
 *    saída, linha a linha;
 *  - cada passo diz a loja, a parte (banco, functions ou null = a loja
 *    inteira), a etapa e, no banco, a consulta do lote; cada workflow só
 *    aparece na etapa dele, e todo disparo leva o expected_sha do topo e o
 *    ramo;
 *  - as bordas que param: sem o topo do ramo, lote nuncaAplicar com decisão
 *    APLICAR, arquivo de migration faltando — nenhum disparo; nada pendente =
 *    lista vazia.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ETAPAS_DE_CONSERTO,
  comandoDeConferirLogin,
  comandosDeConserto,
  passosDeConserto,
} from "../scripts/frota/publicar-release.mjs";

const reviver = (_k, v) =>
  v && typeof v === "object" && Array.isArray(v.__map) ? new Map(v.__map) : v;
const CASOS = JSON.parse(
  Deno.readTextFileSync(
    new URL("./fixtures/frota-conserto-caracterizacao.json", import.meta.url),
  ),
  reviver,
);
const args = ({ loja, pront, canal, ctx }) => [loja, pront, canal, ctx];

/** O texto que o portão imprime, remontado SÓ da estrutura (independente do código). */
const remontar = (passos) =>
  passos.flatMap((p) => [
    `# ${p.nota}`,
    ...p.disparos.map((d) =>
      [
        `gh workflow run ${d.workflow} --ref "${d.ref}"`,
        ...Object.entries(d.inputs).map(([k, v]) => `-f "${k}=${v}"`),
      ].join(" "),
    ),
  ]);

const WORKFLOW_DA_ETAPA = {
  conferir: "conferir-banco-da-loja.yml",
  backfill: "conferir-banco-da-loja.yml",
  aplicar: "aplicar-migrations.yml",
  "publicar-functions": "publicar-functions.yml",
};

Deno.test("caracterização: comandosDeConserto é byte a byte o de antes em todos os casos gravados das provas do portão", () => {
  assertEquals(CASOS.length, 28);
  for (const [i, c] of CASOS.entries())
    assertEquals(comandosDeConserto(...args(c.entrada)), c.saida, `caso ${i}`);
});

Deno.test("passosDeConserto: remontar o texto da estrutura dá a mesma saída — nada do passo fica só no texto", () => {
  for (const [i, c] of CASOS.entries())
    assertEquals(
      remontar(passosDeConserto(...args(c.entrada))),
      c.saida,
      `caso ${i}`,
    );
});

Deno.test("passosDeConserto: loja, parte, etapa e consulta; cada workflow só na etapa dele, com o topo e o ramo", () => {
  const vistas = new Set();
  for (const [i, c] of CASOS.entries()) {
    const { loja, ctx } = c.entrada;
    for (const p of passosDeConserto(...args(c.entrada))) {
      const onde = `caso ${i}: ${p.nota}`;
      vistas.add(p.etapa);
      assertEquals(p.loja, loja.ref, onde);
      assert(ETAPAS_DE_CONSERTO.includes(p.etapa), onde);
      assert([null, "banco", "functions"].includes(p.parte), onde);
      if (p.parte === null) assertEquals(p.etapa, "parado", onde);
      if (["conferir", "backfill", "aplicar"].includes(p.etapa)) {
        assertEquals(p.parte, "banco", onde);
        assert(typeof p.consulta === "string" && p.consulta, onde);
      }
      if (p.etapa === "publicar-functions") assertEquals(p.parte, "functions");
      if (p.parte !== "banco") assertEquals(p.consulta, null, onde);
      const w = WORKFLOW_DA_ETAPA[p.etapa];
      if (!w) {
        assertEquals(p.disparos, [], onde);
        continue;
      }
      assert(p.disparos.length >= 1, onde);
      for (const d of p.disparos) {
        assertEquals(d.workflow, w, onde);
        assertEquals(d.ref, ctx.ramo, onde);
        assertEquals(d.inputs.expected_sha, ctx.topo, onde);
      }
    }
  }
  // as provas do portão passam por todas as etapas
  assertEquals([...vistas].sort(), [...ETAPAS_DE_CONSERTO].sort());
});

// --------------------------------------------------------------- bordas

const TOPO = "c".repeat(40);
const LOJA = { titulo: "Loja B", ref: "b".repeat(20) };
const CANAL = {
  migrations: "loja-b",
  functions: "loja-b",
  functionsPublicaveis: ["nova-fn"],
};
const CTX = {
  ramo: "release",
  topo: TOPO,
  topoBancoIgual: true,
  topoFunctionsIgual: true,
  nomesPorVersao: new Map([["20269990000000", "20269990000000_x.sql"]]),
};
const PROVA = "99a-conferir-algo-aplicado";
const prontLote = (decisao, lote = {}) => ({
  lotes: [{ consulta: PROVA, decisao, faltam: ["20269990000000"], lote }],
  funcoes: [{ nome: "nova-fn", estado: "NAO_PRONTA", motivo: "x" }],
  bancoPronto: false,
});

Deno.test("passosDeConserto: sem o topo do ramo, UM passo parado da loja inteira e nenhum disparo", () => {
  const passos = passosDeConserto(
    LOJA,
    prontLote({ acao: "CONFERIR", consultas: [PROVA], motivo: "x" }),
    CANAL,
    { ...CTX, topo: null },
  );
  assertEquals(passos.length, 1);
  assertEquals(passos[0].parte, null);
  assertEquals(passos[0].etapa, "parado");
  assertEquals(passos[0].disparos, []);
});

Deno.test("passosDeConserto: APLICAR num lote nuncaAplicar, ou com arquivo faltando, é parado — nenhum disparo de apply", () => {
  const aplicar = { acao: "APLICAR", versoes: ["20269990000000"], motivo: "y" };
  for (const [pront, ctx] of [
    [prontLote(aplicar, { nuncaAplicar: true }), CTX],
    [prontLote(aplicar), { ...CTX, nomesPorVersao: new Map() }],
  ]) {
    const banco = passosDeConserto(LOJA, pront, CANAL, ctx).filter(
      (p) => p.parte === "banco",
    );
    assertEquals(banco.length, 1);
    assertEquals(banco[0].etapa, "parado");
    assertEquals(banco[0].consulta, PROVA);
    assertEquals(banco[0].disparos, []);
  }
  // controle: o mesmo lote, normal e com o arquivo, aplica com o nome completo
  const [p] = passosDeConserto(LOJA, prontLote(aplicar), CANAL, CTX);
  assertEquals(p.etapa, "aplicar");
  assertEquals(p.disparos, [
    {
      workflow: "aplicar-migrations.yml",
      ref: "release",
      inputs: {
        projeto: "loja-b",
        expected_sha: TOPO,
        migracoes: "20269990000000_x.sql",
      },
    },
  ]);
});

Deno.test("passosDeConserto: functions esperam o banco (etapa esperar-banco, sem disparo) e saem com o banco pronto", () => {
  const antes = passosDeConserto(
    LOJA,
    prontLote({ acao: "NADA", motivo: "" }),
    CANAL,
    CTX,
  );
  assertEquals(
    antes.map((p) => [p.parte, p.etapa, p.disparos.length]),
    [["functions", "esperar-banco", 0]],
  );
  const depois = passosDeConserto(
    LOJA,
    { ...prontLote({ acao: "NADA", motivo: "" }), bancoPronto: true },
    CANAL,
    CTX,
  );
  assertEquals(depois.length, 1);
  assertEquals(depois[0].etapa, "publicar-functions");
  assertEquals(depois[0].disparos[0].inputs, {
    projeto: "loja-b",
    functions: "nova-fn",
    expected_sha: TOPO,
  });
});

Deno.test("passosDeConserto: nada pendente = lista vazia; duas chamadas dão o mesmo e não se misturam", () => {
  const vazio = { lotes: [], funcoes: [], bancoPronto: true };
  assertEquals(passosDeConserto(LOJA, vazio, CANAL, CTX), []);
  assertEquals(comandosDeConserto(LOJA, vazio, CANAL, CTX), []);
  const pront = prontLote({
    acao: "CONFERIR",
    consultas: [PROVA, "99b-antes"],
    motivo: "x",
  });
  const a = passosDeConserto(LOJA, pront, CANAL, CTX);
  a[0].disparos[0].inputs.consulta = "mexido";
  const b = passosDeConserto(LOJA, pront, CANAL, CTX);
  assertEquals(
    b[0].disparos.map((d) => d.inputs.consulta),
    [PROVA, "99b-antes"],
  );
});

// ---------------------------------------------------------------- caça de mutantes 3 (02/12): banco e functions em projetos DIFERENTES
// Nos dados reais de hoje `migrations` e `functions` têm o mesmo nome em todo canal, então trocar um pelo outro passava despercebido
// (mutantes R09 e R10). A frota é de 150-300 lojas: o tipo de loja nova pode separá-los. Aqui eles são diferentes de propósito.

const CANAL_SEPARADO = {
  migrations: "banco-a",
  functions: "funcoes-b",
  functionsPublicaveis: ["nova-fn"],
};

const projetosDoWorkflow = (passos, workflow) =>
  passos
    .flatMap((p) => p.disparos)
    .filter((d) => d.workflow === workflow)
    .map((d) => d.inputs.projeto);

Deno.test("passosDeConserto com migrations != functions: o apply e a conferência do BANCO vão para o projeto do banco; só publicar-functions vai para o das functions (R09, R10)", () => {
  const conferir = passosDeConserto(
    LOJA,
    prontLote({
      acao: "CONFERIR",
      consultas: [PROVA, "99b-antes"],
      motivo: "x",
    }),
    CANAL_SEPARADO,
    CTX,
  );
  assertEquals(projetosDoWorkflow(conferir, "conferir-banco-da-loja.yml"), [
    "banco-a",
    "banco-a",
  ]);
  assertEquals(projetosDoWorkflow(conferir, "publicar-functions.yml"), []);

  const backfill = passosDeConserto(
    LOJA,
    prontLote(
      { acao: "BACKFILL", motivo: "z" },
      { backfillLedger: "20269990000000" },
    ),
    CANAL_SEPARADO,
    CTX,
  );
  assertEquals(projetosDoWorkflow(backfill, "conferir-banco-da-loja.yml"), [
    "banco-a",
  ]);

  const aplicar = passosDeConserto(
    LOJA,
    prontLote({
      acao: "APLICAR",
      versoes: ["20269990000000"],
      motivo: "y",
    }),
    CANAL_SEPARADO,
    CTX,
  );
  assertEquals(projetosDoWorkflow(aplicar, "aplicar-migrations.yml"), [
    "banco-a",
  ]);

  const functions = passosDeConserto(
    LOJA,
    { ...prontLote({ acao: "NADA", motivo: "" }), bancoPronto: true },
    CANAL_SEPARADO,
    CTX,
  );
  assertEquals(projetosDoWorkflow(functions, "publicar-functions.yml"), [
    "funcoes-b",
  ]);
  assertEquals(projetosDoWorkflow(functions, "conferir-banco-da-loja.yml"), []);
  assertEquals(projetosDoWorkflow(functions, "aplicar-migrations.yml"), []);

  // o texto impresso (comandosDeConserto) leva os mesmos projetos
  const texto = comandosDeConserto(
    LOJA,
    { ...prontLote({ acao: "NADA", motivo: "" }), bancoPronto: true },
    CANAL_SEPARADO,
    CTX,
  ).join("\n");
  assert(texto.includes('-f "projeto=funcoes-b"'), texto);
  assert(!texto.includes("banco-a"), texto);
});

Deno.test("comandoDeConferirLogin com functions != migrations: o login da loja vai para o projeto das functions", () => {
  const cmd = comandoDeConferirLogin(CANAL_SEPARADO, {
    ramo: "release",
    topo: TOPO,
  });
  assert(cmd.includes('-f "projeto=funcoes-b"'), cmd);
  assert(!cmd.includes("banco-a"), cmd);
  // sem o topo do ramo nunca sai com expected_sha vazio
  assertEquals(
    comandoDeConferirLogin(CANAL_SEPARADO, { ramo: "release", topo: null }),
    null,
  );
});
