// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/entradas.mjs — as entradas do job da frota
 * validadas antes de tudo (01/12/2026, tarefa T6c da
 * SPEC-T6-FROTA-NO-JOB-01-12, §1.1 e D7).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o caminho feliz devolve os inputs já convertidos e os metadados do run
 *    (runId, attempt, actor, pasta) — e NUNCA o valor de um token;
 *  - cada linha da tabela da §1.1 (inputs e ambiente) recusa com código 2,
 *    dizendo QUAL campo e QUAL regra;
 *  - `GITHUB_RUN_ATTEMPT` 2+ é código 2 com tudo certo e com qualquer input
 *    (D7: o re-run reaproveita os inputs; retomar = disparar de novo);
 *  - a mensagem de recusa nunca ecoa o valor recebido (valores-marca);
 *  - `login_conferido` só vira true com o texto exato "sim";
 *  - a função é pura: não muda o objeto recebido e só olha o que recebe.
 *
 * Nenhuma rede, nenhum token de verdade: os "tokens" daqui são marcas.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import { lerEntradasDoJob } from "../scripts/frota/orquestrador/job/entradas.mjs";
import { ID_BASE_DO_LIVRO } from "../scripts/frota/orquestrador/livro.mjs";

const SHA = "a1".repeat(20);
const SHA_ANTERIOR = "b2".repeat(20);
const TOKEN_GH = "MARCA-TOKEN-DO-GITHUB-0001";
const TOKEN_LOJAS = "MARCA-TOKEN-SUPABASE-LOJAS-0002";
const RAMO = "refs/heads/claude/app-major-upgrade-wmc8x2";
const REF = "abcdefghijklmnopqrst";

function envBom() {
  return {
    FROTA_SHA: SHA,
    FROTA_SHA_ANTERIOR: SHA_ANTERIOR,
    FROTA_CANARIO_PROVA: "46254443286",
    FROTA_LOGIN_CONFERIDO: "sim",
    FROTA_RESOLUCOES: JSON.stringify([
      { id: `${REF}#2`, como: "nao-rodou", motivo: "conferi o Actions" },
    ]),
    FROTA_EM_VOO: "7",
    GITHUB_SHA: SHA,
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: RAMO,
    GITHUB_REPOSITORY: REPO_DA_FROTA,
    GITHUB_WORKFLOW_REF: `${REPO_DA_FROTA}/.github/workflows/frota.yml@${RAMO}`,
    GITHUB_RUN_ID: "12345678901",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_ACTOR: "BielWeed",
    RUNNER_TEMP: "/home/runner/work/_temp",
    GH_TOKEN: TOKEN_GH,
    SUPABASE_ACCESS_TOKEN_LOJAS: TOKEN_LOJAS,
  };
}

/** O env bom com `muda` por cima; valor `undefined` = a variável não existe. */
function envCom(muda) {
  return Object.fromEntries(
    Object.entries({ ...envBom(), ...muda }).filter(([, v]) => v !== undefined),
  );
}

const resolucao = (extra = {}) => ({
  id: `${REF}#1`,
  como: "rodou",
  motivo: "conferido",
  ...extra,
});

/** Recusa com código 2, o campo no motivo, e nenhum valor recebido ecoado. */
function exigirRecusa(muda, campo, ecoProibido = []) {
  const env = envCom(muda);
  const r = lerEntradasDoJob(env);
  const quem = `${campo} ${JSON.stringify(muda).slice(0, 120)}`;
  assertEquals(r.ok, false, `${quem}: devia recusar`);
  assertEquals(r.codigo, 2, `${quem}: código`);
  assertEquals(typeof r.motivo, "string", `${quem}: motivo`);
  // `${campo}:` ou `${campo}[`: FROTA_SHA não pode passar por FROTA_SHA_ANTERIOR
  assert(
    r.motivo.includes(`${campo}:`) || r.motivo.includes(`${campo}[`),
    `${quem}: o motivo diz o campo (${r.motivo})`,
  );
  assertEquals(r.entradas, undefined, `${quem}: recusa não devolve entradas`);
  const proibidos = [
    TOKEN_GH,
    TOKEN_LOJAS,
    ...ecoProibido,
    ...Object.values(muda).filter(
      (v) => typeof v === "string" && v.length >= 6,
    ),
  ];
  for (const p of proibidos)
    assert(
      !r.motivo.includes(p),
      `${quem}: o motivo ecoou um valor recebido (${r.motivo})`,
    );
  return r;
}

// ------------------------------------------------------------ o caminho

Deno.test("caminho feliz: inputs convertidos + metadados do run, nada mais", () => {
  const r = lerEntradasDoJob(envBom());
  assertEquals(r, {
    ok: true,
    entradas: {
      sha: SHA,
      shaAnterior: SHA_ANTERIOR,
      canarioProva: 46254443286,
      loginConferido: true,
      resolucoes: [
        { id: `${REF}#2`, como: "nao-rodou", motivo: "conferi o Actions" },
      ],
      emVoo: 7,
      runId: 12345678901,
      attempt: 1,
      actor: "BielWeed",
      pasta: "/home/runner/work/_temp",
    },
  });
});

Deno.test("o retorno nunca carrega o valor de um token", () => {
  const r = lerEntradasDoJob(envBom());
  assert(r.ok);
  const tudo = JSON.stringify(r);
  assert(!tudo.includes(TOKEN_GH), "GH_TOKEN no retorno");
  assert(!tudo.includes(TOKEN_LOJAS), "SUPABASE_ACCESS_TOKEN_LOJAS no retorno");
});

Deno.test("padrões: resoluções ausentes/vazias = [], em_voo ausente/vazio = 10, login ausente = false", () => {
  for (const vazio of [undefined, ""]) {
    const r = lerEntradasDoJob(
      envCom({
        FROTA_RESOLUCOES: vazio,
        FROTA_EM_VOO: vazio,
        FROTA_LOGIN_CONFERIDO: vazio,
      }),
    );
    assert(r.ok, `vazio=${vazio}: ${r.motivo}`);
    assertEquals(r.entradas.resolucoes, []);
    assertEquals(r.entradas.emVoo, 10);
    assertEquals(r.entradas.loginConferido, false);
  }
});

// T6c-b (achado do revisor do frota.yml, T7): o YAML só valida `resolucoes`
// quando a variável é não vazia, então `resolucoes: ""` EXPLÍCITO chega aqui
// como FROTA_RESOLUCOES="" (e um campo com só espaços também pode chegar).
// Vazio e só-espaços valem como a variável ausente: lista vazia, sem recusa.
// NBSP e BOM (U+00A0, U+FEFF) por código: o formatador os reescreve como
// caracteres invisíveis se vierem como escape dentro da string.
const SO_ESPACOS = [
  " ",
  "   ",
  "\t",
  "\n",
  "\r\n",
  "  \n\t  ",
  String.fromCharCode(0x00a0),
  String.fromCharCode(0xfeff),
];

Deno.test("FROTA_RESOLUCOES vazio ou só espaços = [], igual à variável ausente", () => {
  const ausente = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: undefined }));
  assert(ausente.ok, ausente.motivo);
  for (const v of ["", ...SO_ESPACOS]) {
    const quem = `FROTA_RESOLUCOES=${JSON.stringify(v)}`;
    let r;
    try {
      r = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: v }));
    } catch (e) {
      throw new Error(`${quem}: lançou ${e?.name} (nunca pode quebrar)`);
    }
    assert(r.ok, `${quem}: ${r.motivo}`);
    assertEquals(r.entradas.resolucoes, [], quem);
    // o resto das entradas é idêntico ao da variável ausente
    assertEquals(r.entradas, ausente.entradas, quem);
  }
});

Deno.test("FROTA_RESOLUCOES vazio/só espaços devolve uma lista nova a cada chamada", () => {
  for (const v of ["", "   "]) {
    const a = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: v }));
    a.entradas.resolucoes.push("mexida");
    const b = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: v }));
    assertEquals(b.entradas.resolucoes, [], JSON.stringify(v));
  }
});

Deno.test("FROTA_RESOLUCOES vazio/só espaços não afrouxa as outras regras", () => {
  for (const v of ["", "   ", "\n"]) {
    // re-run: recusado mesmo com resoluções vazias (D7)
    let r = lerEntradasDoJob(
      envCom({ FROTA_RESOLUCOES: v, GITHUB_RUN_ATTEMPT: "2" }),
    );
    assertEquals(r.ok, false, JSON.stringify(v));
    assertEquals(r.codigo, 2);
    assert(r.motivo.includes("GITHUB_RUN_ATTEMPT"), r.motivo);
    // input seguinte da fila continua sendo conferido
    r = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: v, FROTA_EM_VOO: "0" }));
    assertEquals(r.ok, false, JSON.stringify(v));
    assertEquals(r.codigo, 2);
    assert(r.motivo.includes("FROTA_EM_VOO"), r.motivo);
    r = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: v, FROTA_SHA: "xyz" }));
    assertEquals(r.ok, false, JSON.stringify(v));
    assertEquals(r.codigo, 2);
    assert(r.motivo.includes("FROTA_SHA"), r.motivo);
  }
});

Deno.test("FROTA_RESOLUCOES: espaço em volta de uma lista válida segue valendo; texto solto segue recusado", () => {
  const lista = JSON.stringify([resolucao()]);
  const r = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: `  \n${lista}\n  ` }));
  assert(r.ok, r.motivo);
  assertEquals(r.entradas.resolucoes, [resolucao()]);
  // vazio não vira licença para texto que não é lista
  for (const v of [" x ", "  []x", "[] []", " null "])
    exigirRecusa({ FROTA_RESOLUCOES: v }, "FROTA_RESOLUCOES");
});

Deno.test("login_conferido: só o texto exato 'sim' vira true", () => {
  const casos = [
    ["sim", true],
    ["nao", false],
    ["Sim", false],
    ["SIM", false],
    [" sim", false],
    ["sim ", false],
    ["true", false],
    ["1", false],
    ["yes", false],
  ];
  for (const [valor, esperado] of casos) {
    const r = lerEntradasDoJob(envCom({ FROTA_LOGIN_CONFERIDO: valor }));
    assert(r.ok, `${valor}: ${r.motivo}`);
    assertEquals(r.entradas.loginConferido, esperado, JSON.stringify(valor));
  }
});

Deno.test("bordas aceitas: em_voo 1 e 10, 20 resoluções, motivo de 500, token de 16", () => {
  for (const v of ["1", "10"]) {
    const r = lerEntradasDoJob(envCom({ FROTA_EM_VOO: v }));
    assert(r.ok, `em_voo ${v}: ${r.motivo}`);
    assertEquals(r.entradas.emVoo, Number(v));
  }
  const vinte = Array.from({ length: 20 }, (_, i) =>
    resolucao({ id: `${REF}#${i + 1}` }),
  );
  let r = lerEntradasDoJob(envCom({ FROTA_RESOLUCOES: JSON.stringify(vinte) }));
  assert(r.ok, r.motivo);
  assertEquals(r.entradas.resolucoes.length, 20);
  r = lerEntradasDoJob(
    envCom({
      FROTA_RESOLUCOES: JSON.stringify([
        resolucao({ motivo: "x".repeat(500) }),
      ]),
    }),
  );
  assert(r.ok, r.motivo);
  r = lerEntradasDoJob(
    envCom({ SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-16-CARACTE" }),
  );
  assert(r.ok, r.motivo);
  for (const como of ["rodou", "nao-rodou", "falhou-corrigido"]) {
    r = lerEntradasDoJob(
      envCom({ FROTA_RESOLUCOES: JSON.stringify([resolucao({ como })]) }),
    );
    assert(r.ok, `${como}: ${r.motivo}`);
  }
});

Deno.test("as resoluções devolvidas são cópias com só id/como/motivo", () => {
  const r = lerEntradasDoJob(envBom());
  assert(r.ok);
  for (const item of r.entradas.resolucoes)
    assertEquals(Object.keys(item).sort(), ["como", "id", "motivo"]);
});

// ------------------------------------------------- D7: run_attempt 2+

Deno.test("D7: run_attempt 2 com TUDO certo = código 2", () => {
  const r = exigirRecusa({ GITHUB_RUN_ATTEMPT: "2" }, "GITHUB_RUN_ATTEMPT");
  assert(/D7|re-?run|tentativa/i.test(r.motivo), r.motivo);
});

Deno.test("D7: run_attempt 2+ é código 2 com QUALQUER input, e o motivo é o attempt", () => {
  const inputsRuins = {
    FROTA_SHA: "MARCA-SHA-RUIM",
    FROTA_CANARIO_PROVA: "MARCA-CANARIO",
    FROTA_RESOLUCOES: "MARCA{json",
    FROTA_EM_VOO: "MARCA-EM-VOO",
  };
  for (const tentativa of ["2", "3", "10"]) {
    exigirRecusa({ GITHUB_RUN_ATTEMPT: tentativa }, "GITHUB_RUN_ATTEMPT");
    exigirRecusa(
      { ...inputsRuins, GITHUB_RUN_ATTEMPT: tentativa },
      "GITHUB_RUN_ATTEMPT",
    );
    exigirRecusa(
      { FROTA_LOGIN_CONFERIDO: "sim", GITHUB_RUN_ATTEMPT: tentativa },
      "GITHUB_RUN_ATTEMPT",
    );
  }
});

Deno.test("run_attempt ausente, vazio ou fora do formato = código 2", () => {
  for (const v of [undefined, "", "01", "1.0", " 1", "0", "um"])
    exigirRecusa({ GITHUB_RUN_ATTEMPT: v }, "GITHUB_RUN_ATTEMPT");
});

// ------------------------------------------- a tabela 1.1: os inputs

Deno.test("FROTA_SHA: ausente, fora de 40 hex minúsculos, ou diferente de GITHUB_SHA", () => {
  exigirRecusa({ FROTA_SHA: undefined }, "FROTA_SHA");
  exigirRecusa({ FROTA_SHA: "" }, "FROTA_SHA");
  exigirRecusa({ FROTA_SHA: `MARCA${"a".repeat(35)}` }, "FROTA_SHA");
  exigirRecusa({ FROTA_SHA: "A1".repeat(20) }, "FROTA_SHA");
  exigirRecusa({ FROTA_SHA: "a1".repeat(19) }, "FROTA_SHA");
  exigirRecusa({ FROTA_SHA: `${SHA}0` }, "FROTA_SHA");
  // formato certo, mas não é o SHA deste run
  exigirRecusa({ FROTA_SHA: "c3".repeat(20) }, "FROTA_SHA", [SHA]);
  // sem GITHUB_SHA não há com quem conferir
  exigirRecusa({ GITHUB_SHA: undefined }, "FROTA_SHA", [SHA]);
});

Deno.test("FROTA_SHA_ANTERIOR: ausente, fora do formato, ou igual ao sha", () => {
  exigirRecusa({ FROTA_SHA_ANTERIOR: undefined }, "FROTA_SHA_ANTERIOR");
  exigirRecusa(
    { FROTA_SHA_ANTERIOR: `MARCA${"b".repeat(35)}` },
    "FROTA_SHA_ANTERIOR",
  );
  exigirRecusa({ FROTA_SHA_ANTERIOR: "B2".repeat(20) }, "FROTA_SHA_ANTERIOR");
  exigirRecusa({ FROTA_SHA_ANTERIOR: SHA }, "FROTA_SHA_ANTERIOR", [SHA]);
});

Deno.test("FROTA_CANARIO_PROVA: inteiro positivo seguro, fora do espaço do livro", () => {
  for (const v of [
    undefined,
    "",
    "0",
    "-5",
    "12.5",
    "1e3",
    "0123",
    " 123",
    "MARCA-CANARIO",
    "9007199254740993",
    String(ID_BASE_DO_LIVRO),
    String(ID_BASE_DO_LIVRO + 7),
  ])
    exigirRecusa({ FROTA_CANARIO_PROVA: v }, "FROTA_CANARIO_PROVA");
  // o último id antes do livro ainda é do GitHub
  const r = lerEntradasDoJob(
    envCom({ FROTA_CANARIO_PROVA: String(ID_BASE_DO_LIVRO - 1) }),
  );
  assert(r.ok, r.motivo);
  assertEquals(r.entradas.canarioProva, ID_BASE_DO_LIVRO - 1);
});

Deno.test("FROTA_RESOLUCOES: JSON que não se lê ou que não é lista", () => {
  for (const v of ["MARCA{json", "{}", "null", '"MARCA-TEXTO"', "42", "[,]"])
    exigirRecusa({ FROTA_RESOLUCOES: v }, "FROTA_RESOLUCOES");
});

Deno.test("FROTA_RESOLUCOES: mais de 20 itens", () => {
  const vinteEUm = Array.from({ length: 21 }, (_, i) =>
    resolucao({ id: `${REF}#${i + 1}` }),
  );
  exigirRecusa(
    { FROTA_RESOLUCOES: JSON.stringify(vinteEUm) },
    "FROTA_RESOLUCOES",
  );
});

Deno.test("FROTA_RESOLUCOES: item que não é objeto, ou com chave a mais/a menos", () => {
  const itens = [
    "MARCA-ITEM",
    null,
    [resolucao()],
    { id: `${REF}#1`, como: "rodou" },
    { id: `${REF}#1`, motivo: "conferido" },
    { como: "rodou", motivo: "conferido" },
    resolucao({ quem: "MARCA-QUEM" }),
    resolucao({ prova: { run: 1 } }),
  ];
  for (const item of itens)
    exigirRecusa(
      { FROTA_RESOLUCOES: JSON.stringify([item]) },
      "FROTA_RESOLUCOES",
    );
});

Deno.test("FROTA_RESOLUCOES: id fora de <ref>#<n>", () => {
  for (const id of [
    "MARCA-ID#1",
    `${REF}`,
    `${REF}#`,
    `${REF}#0`,
    `${REF}#01`,
    `${REF}#-1`,
    `${REF}#1.5`,
    `${REF.toUpperCase()}#1`,
    `${REF}x#1`,
    "#1",
    ` ${REF}#1`,
    42,
  ])
    exigirRecusa(
      { FROTA_RESOLUCOES: JSON.stringify([resolucao({ id })]) },
      "FROTA_RESOLUCOES",
      typeof id === "string" && id.length >= 6 ? [id] : [],
    );
});

Deno.test("FROTA_RESOLUCOES: id repetido", () => {
  exigirRecusa(
    {
      FROTA_RESOLUCOES: JSON.stringify([
        resolucao({ como: "rodou" }),
        resolucao({ como: "nao-rodou" }),
      ]),
    },
    "FROTA_RESOLUCOES",
    [`${REF}#1`],
  );
});

Deno.test("FROTA_RESOLUCOES: como fora de rodou|nao-rodou|falhou-corrigido", () => {
  for (const como of ["MARCA-COMO", "Rodou", "nao_rodou", "", null, 1])
    exigirRecusa(
      { FROTA_RESOLUCOES: JSON.stringify([resolucao({ como })]) },
      "FROTA_RESOLUCOES",
      typeof como === "string" && como.length >= 6 ? [como] : [],
    );
});

Deno.test("FROTA_RESOLUCOES: motivo vazio, só espaço, acima de 500 ou não-texto", () => {
  const longo = `MARCA${"y".repeat(496)}`;
  for (const motivo of ["", "   ", longo, null, 7, ["MARCA-LISTA"]])
    exigirRecusa(
      { FROTA_RESOLUCOES: JSON.stringify([resolucao({ motivo })]) },
      "FROTA_RESOLUCOES",
      typeof motivo === "string" && motivo.length >= 6 ? [motivo] : [],
    );
});

Deno.test("FROTA_EM_VOO: fora de 1..10", () => {
  for (const v of ["0", "11", "-1", "5.0", " 5", "05", "MARCA-EM-VOO", "100"])
    exigirRecusa({ FROTA_EM_VOO: v }, "FROTA_EM_VOO");
});

// ----------------------------------------- a tabela 1.1: o ambiente

Deno.test("GITHUB_EVENT_NAME: só workflow_dispatch", () => {
  for (const v of [undefined, "", "push", "MARCA-EVENTO", "workflow_run"])
    exigirRecusa({ GITHUB_EVENT_NAME: v }, "GITHUB_EVENT_NAME");
});

Deno.test("GITHUB_REF: só o ramo base", () => {
  for (const v of [
    undefined,
    "refs/heads/main",
    "refs/tags/claude/app-major-upgrade-wmc8x2",
    `${RAMO}-MARCA`,
    "refs/heads/claude/MARCA",
  ])
    exigirRecusa({ GITHUB_REF: v }, "GITHUB_REF");
});

Deno.test("GITHUB_REPOSITORY: igual a REPO_DA_FROTA, caixa inclusive", () => {
  for (const v of [
    undefined,
    "MARCA/fork-da-frota",
    REPO_DA_FROTA.toLowerCase(),
    `${REPO_DA_FROTA}-MARCA`,
  ])
    exigirRecusa({ GITHUB_REPOSITORY: v }, "GITHUB_REPOSITORY");
});

Deno.test("GITHUB_WORKFLOW_REF: o exato <repo>/.github/workflows/frota.yml@<ramo> passa", () => {
  const r = lerEntradasDoJob(
    envCom({
      GITHUB_WORKFLOW_REF:
        "BielWeed/ikcous-marketplace/.github/workflows/frota.yml@refs/heads/claude/app-major-upgrade-wmc8x2",
    }),
  );
  assert(r.ok, r.motivo);
});

Deno.test("GITHUB_WORKFLOW_REF: só o exato — outro arquivo, outro repo, outra ref ou tag = código 2", () => {
  const W = ".github/workflows";
  for (const v of [
    undefined,
    "",
    // outro arquivo
    `${REPO_DA_FROTA}/${W}/publicar-release.yml@${RAMO}`,
    `${REPO_DA_FROTA}/${W}/MARCA-frota.yml@${RAMO}`,
    `${REPO_DA_FROTA}/${W}/frota.yaml@${RAMO}`,
    `${REPO_DA_FROTA}/${W}/sub/${W}/frota.yml@${RAMO}`,
    `${REPO_DA_FROTA}/MARCA/${W}/frota.yml@${RAMO}`,
    // outro repo (fork, nome com sufixo, caixa, repo que contém o nosso)
    `MARCA/fork-da-frota/${W}/frota.yml@${RAMO}`,
    `${REPO_DA_FROTA}-MARCA/${W}/frota.yml@${RAMO}`,
    `${REPO_DA_FROTA.toLowerCase()}/${W}/frota.yml@${RAMO}`,
    `MARCA/${REPO_DA_FROTA}/${W}/frota.yml@${RAMO}`,
    `${W}/frota.yml@${RAMO}`,
    // outra ref, tag, sufixo, sem ref
    `${REPO_DA_FROTA}/${W}/frota.yml@refs/heads/main`,
    `${REPO_DA_FROTA}/${W}/frota.yml@refs/tags/claude/app-major-upgrade-wmc8x2`,
    `${REPO_DA_FROTA}/${W}/frota.yml@${RAMO}-MARCA`,
    `${REPO_DA_FROTA}/${W}/frota.yml@refs/pull/1/merge`,
    `${REPO_DA_FROTA}/${W}/frota.yml@`,
    `${REPO_DA_FROTA}/${W}/frota.yml`,
    // espaço nas pontas
    ` ${REPO_DA_FROTA}/${W}/frota.yml@${RAMO}`,
    `${REPO_DA_FROTA}/${W}/frota.yml@${RAMO}\n`,
  ])
    exigirRecusa({ GITHUB_WORKFLOW_REF: v }, "GITHUB_WORKFLOW_REF");
});

Deno.test("GITHUB_RUN_ID: inteiro positivo seguro", () => {
  for (const v of [
    undefined,
    "",
    "0",
    "-3",
    "12.5",
    "MARCA-RUN",
    "9007199254740993",
  ])
    exigirRecusa({ GITHUB_RUN_ID: v }, "GITHUB_RUN_ID");
});

Deno.test("GITHUB_ACTOR, RUNNER_TEMP e GH_TOKEN: presentes e não vazios", () => {
  for (const campo of ["GITHUB_ACTOR", "RUNNER_TEMP", "GH_TOKEN"])
    for (const v of [undefined, "", "   "]) exigirRecusa({ [campo]: v }, campo);
});

Deno.test("SUPABASE_ACCESS_TOKEN_LOJAS: presente e com 16+ caracteres", () => {
  for (const v of [undefined, "", "MARCA-15-CARACT", "   "])
    exigirRecusa(
      { SUPABASE_ACCESS_TOKEN_LOJAS: v },
      "SUPABASE_ACCESS_TOKEN_LOJAS",
    );
});

// --------------------------------------------------- pureza e lixo

Deno.test("pura: não muda o objeto recebido (congelado) e o resultado não depende de chamada anterior", () => {
  const env = Object.freeze(envBom());
  const antes = JSON.stringify(env);
  const a = lerEntradasDoJob(env);
  lerEntradasDoJob(Object.freeze(envCom({ GITHUB_RUN_ATTEMPT: "2" })));
  const b = lerEntradasDoJob(env);
  assertEquals(JSON.stringify(env), antes);
  assertEquals(a, b);
  a.entradas.resolucoes.push("mexida");
  assertEquals(lerEntradasDoJob(env).entradas.resolucoes.length, 1);
});

Deno.test("env que não é objeto, ou variável que não é texto = código 2", () => {
  for (const env of [undefined, null, "MARCA-ENV", 42]) {
    const r = lerEntradasDoJob(env);
    assertEquals(r.ok, false);
    assertEquals(r.codigo, 2);
  }
  exigirRecusa({ GITHUB_RUN_ATTEMPT: 1 }, "GITHUB_RUN_ATTEMPT");
  exigirRecusa({ FROTA_EM_VOO: 5 }, "FROTA_EM_VOO");
  exigirRecusa({ GH_TOKEN: { valor: TOKEN_GH } }, "GH_TOKEN");
});
