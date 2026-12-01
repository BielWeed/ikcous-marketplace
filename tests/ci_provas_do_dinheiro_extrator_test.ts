// @ts-nocheck
// EXTRATOR DAS NOTAS DO RPC-CI (scripts/ci/provas-do-dinheiro.mjs, 01/12/2026):
// tira do job `contrato-dinheiro` o bloco de comentário colado acima de cada
// passo de prova (`node tests/banco/rodar-isolado.cjs tests/banco/<x>.cjs`) e
// o devolve como dado — o resto do YAML fica byte a byte. É o passo 2 do plano
// equipe/escala-de-assinantes/PLANO-RPC-CI-DIVIDIR-01-12.md; aplicar no
// rpc-ci.yml real é o passo 3 (aqui o real só se lê).
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { extrair } from "../scripts/ci/provas-do-dinheiro.mjs";

const SCRIPT = fromFileUrl(
  new URL("../scripts/ci/provas-do-dinheiro.mjs", import.meta.url),
);

const NOTA_A = [
  "      # Prova A: primeira linha da nota.",
  "      # segunda linha, com acento e `crase`.",
].join("\n");
const NOTA_B = "      # Prova B (20261662000000): uma linha só.";
const NOTA_C = [
  "      # Prova C: depois de linha em branco.",
  "      #",
  "      # (parágrafo novo dentro da mesma nota)",
].join("\n");

const EXEMPLO = `# CABEÇALHO do workflow: fica.
#   segunda linha do cabeçalho.

name: RPC CI (exemplo)

on:
  # comentário de on: fica.
  pull_request:
    paths:
      - "supabase/migrations/**"

jobs:
  contrato-dinheiro:
    name: Invariantes (exemplo)
    runs-on: ubuntu-latest
    services:
      postgres:
        # comentário de services: fica.
        image: postgres:17
    steps:
      - uses: actions/checkout@v7
      # comentário do npm ci: fica.
      - run: npm ci
      - name: Aplica as migrations do zero
        id: aplica
        run: node tests/banco/aplicar-migrations.cjs supabase/migrations
      # comentário do passo tipos: fica.
      - name: Gera tipos
        id: tipos
        run: node tests/banco/gerar-tipos-efemeros.cjs
${NOTA_A}
      - name: Prova viva A
        if: \${{ !cancelled() && steps.aplica.outcome == 'success' }}
        run: node tests/banco/rodar-isolado.cjs tests/banco/a-viva.cjs
${NOTA_B}
      - name: Prova viva B (20261662000000)
        if: \${{ !cancelled() && steps.aplica.outcome == 'success' }}
        timeout-minutes: 4
        env:
          ALVO: chave
        run: node tests/banco/rodar-isolado.cjs tests/banco/b-viva.cjs
      - name: Prova viva sem nota
        if: \${{ !cancelled() && steps.aplica.outcome == 'success' }}
        run: node tests/banco/rodar-isolado.cjs tests/banco/sem-nota-viva.cjs

${NOTA_C}
      - name: Prova viva C
        if: \${{ !cancelled() && steps.aplica.outcome == 'success' }}
        run: node tests/banco/rodar-isolado.cjs tests/banco/c-viva.cjs
      # comentário do passo que NÃO é prova isolada: fica.
      - name: Prova os invariantes de dinheiro
        if: \${{ !cancelled() && steps.aplica.outcome == 'success' }}
        run: node tests/banco/invariantes-dinheiro.cjs

  provas-informacionais:
    name: Informacionais (exemplo)
    runs-on: ubuntu-latest
    steps:
      # prova isolada de OUTRO job: fica.
      - name: Prova viva informacional
        run: node tests/banco/rodar-isolado.cjs tests/banco/info-viva.cjs
`;

const FICAM = [
  "# CABEÇALHO do workflow: fica.",
  "  # comentário de on: fica.",
  "        # comentário de services: fica.",
  "      # comentário do npm ci: fica.",
  "      # comentário do passo tipos: fica.",
  "      # comentário do passo que NÃO é prova isolada: fica.",
  "      # prova isolada de OUTRO job: fica.",
];

Deno.test("extrair: as notas saem verbatim, presas ao passo e à prova certos", () => {
  const { provas } = extrair(EXEMPLO);
  const porProva = Object.fromEntries(provas.map((p) => [p.prova, p]));
  assertEquals(porProva["tests/banco/a-viva.cjs"], {
    passo: "Prova viva A",
    prova: "tests/banco/a-viva.cjs",
    nota: NOTA_A,
  });
  assertEquals(porProva["tests/banco/b-viva.cjs"], {
    passo: "Prova viva B (20261662000000)",
    prova: "tests/banco/b-viva.cjs",
    nota: NOTA_B,
  });
  assertEquals(porProva["tests/banco/c-viva.cjs"].nota, NOTA_C);
});

Deno.test("extrair: passo de prova SEM comentário dá nota vazia", () => {
  const { provas } = extrair(EXEMPLO);
  assertEquals(
    provas.find((p) => p.prova === "tests/banco/sem-nota-viva.cjs"),
    {
      passo: "Prova viva sem nota",
      prova: "tests/banco/sem-nota-viva.cjs",
      nota: "",
    },
  );
});

Deno.test("extrair: a ordem das provas é a ordem dos passos; só o job contrato-dinheiro", () => {
  const { provas } = extrair(EXEMPLO);
  assertEquals(
    provas.map((p) => [p.passo, p.prova]),
    [
      ["Prova viva A", "tests/banco/a-viva.cjs"],
      ["Prova viva B (20261662000000)", "tests/banco/b-viva.cjs"],
      ["Prova viva sem nota", "tests/banco/sem-nota-viva.cjs"],
      ["Prova viva C", "tests/banco/c-viva.cjs"],
    ],
  );
});

Deno.test("extrair: o que não é nota de prova fica no YAML; as notas saem", () => {
  const { yamlSemNotas } = extrair(EXEMPLO);
  const linhas = yamlSemNotas.split("\n");
  for (const fica of FICAM) assert(linhas.includes(fica), `sumiu: ${fica}`);
  for (const nota of [NOTA_A, NOTA_B, NOTA_C]) {
    for (const linha of nota.split("\n"))
      assert(!linhas.includes(linha), `ficou: ${linha}`);
  }
  // Só linhas de nota saem: o resto é o original, na mesma ordem, linha a linha.
  const notas = new Set([NOTA_A, NOTA_B, NOTA_C].flatMap((n) => n.split("\n")));
  assertEquals(
    yamlSemNotas,
    EXEMPLO.split("\n")
      .filter((l) => !notas.has(l))
      .join("\n"),
  );
});

Deno.test("extrair: parse(antes) deep-equals parse(depois)", () => {
  const { yamlSemNotas } = extrair(EXEMPLO);
  assert(yamlSemNotas.length < EXEMPLO.length);
  assertEquals(parse(yamlSemNotas), parse(EXEMPLO));
});

Deno.test("extrair: fim de linha CRLF é preservado nas linhas que ficam", () => {
  const crlf = EXEMPLO.replaceAll("\n", "\r\n");
  const { yamlSemNotas, provas } = extrair(crlf);
  assertEquals(
    yamlSemNotas,
    extrair(EXEMPLO).yamlSemNotas.replaceAll("\n", "\r\n"),
  );
  assertEquals(provas, extrair(EXEMPLO).provas);
});

Deno.test("extrair: YAML sem o job contrato-dinheiro é recusado (não devolve lista vazia calada)", () => {
  let erro;
  try {
    extrair("jobs:\n  outro:\n    steps:\n      - run: x\n");
  } catch (e) {
    erro = e;
  }
  assert(erro, "devia recusar");
  assertStringIncludes(String(erro.message), "contrato-dinheiro");
});

// A nota é só o comentário NA indentação do item de passo (`      - name:`).
// Comentário com outro recuo colado em cima do passo não é nota: fica no YAML
// e encerra a subida — o que está acima dele também fica.
const RECUO = `jobs:
  contrato-dinheiro:
    steps:
      - name: Gera tipos
        run: node tests/banco/gerar-tipos-efemeros.cjs
        # recuado (8), colado à prova D: é do passo de cima, fica.
      - name: Prova viva D
        run: node tests/banco/rodar-isolado.cjs tests/banco/d-viva.cjs
      # acima do recuado: fica, porque o recuado encerra a nota.
        # recuado (8), entre a nota e o passo E: fica.
      - name: Prova viva E
        run: node tests/banco/rodar-isolado.cjs tests/banco/e-viva.cjs
    # recuado (4), em cima da nota de F: fica.
      # Prova F: a nota de verdade.
      - name: Prova viva F
        run: node tests/banco/rodar-isolado.cjs tests/banco/f-viva.cjs
`;

Deno.test("extrair: comentário com recuo diferente do item não é nota e fica no YAML", () => {
  const { provas, yamlSemNotas } = extrair(RECUO);
  assertEquals(
    provas.map((p) => [p.prova, p.nota]),
    [
      ["tests/banco/d-viva.cjs", ""],
      ["tests/banco/e-viva.cjs", ""],
      ["tests/banco/f-viva.cjs", "      # Prova F: a nota de verdade."],
    ],
  );
  // Só a linha da nota de F sai; todo comentário fora do recuo fica.
  assertEquals(
    yamlSemNotas,
    RECUO.split("\n")
      .filter((l) => l !== "      # Prova F: a nota de verdade.")
      .join("\n"),
  );
});

// ---- CLI (só em pasta temporária; o rpc-ci.yml real NÃO é tocado aqui) ----

function pastaFalsa(yaml = EXEMPLO) {
  const raiz = Deno.makeTempDirSync({ prefix: "provas-do-dinheiro-" });
  Deno.mkdirSync(join(raiz, ".github", "workflows"), { recursive: true });
  Deno.mkdirSync(join(raiz, "tests", "banco"), { recursive: true });
  Deno.writeTextFileSync(
    join(raiz, ".github", "workflows", "rpc-ci.yml"),
    yaml,
  );
  return raiz;
}

async function rodarCli(...args) {
  const saida = await new Deno.Command("node", {
    args: [SCRIPT, ...args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const dec = new TextDecoder();
  return {
    code: saida.code,
    out: dec.decode(saida.stdout),
    err: dec.decode(saida.stderr),
  };
}

Deno.test("CLI sem --aplicar: só mede, não grava nada", async () => {
  const raiz = pastaFalsa();
  try {
    const r = await rodarCli("--raiz", raiz);
    assertEquals(r.code, 0, r.err);
    assertStringIncludes(r.out, "4 provas");
    assertEquals(
      Deno.readTextFileSync(join(raiz, ".github", "workflows", "rpc-ci.yml")),
      EXEMPLO,
    );
    assertEquals([...Deno.readDirSync(join(raiz, "tests", "banco"))], []);
  } finally {
    Deno.removeSync(raiz, { recursive: true });
  }
});

Deno.test("CLI --aplicar: grava o YAML sem notas e o JSON com as provas na ordem", async () => {
  const raiz = pastaFalsa();
  try {
    const r = await rodarCli("--aplicar", "--raiz", raiz);
    assertEquals(r.code, 0, r.err);
    const esperado = extrair(EXEMPLO);
    assertEquals(
      Deno.readTextFileSync(join(raiz, ".github", "workflows", "rpc-ci.yml")),
      esperado.yamlSemNotas,
    );
    const json = Deno.readTextFileSync(
      join(raiz, "tests", "banco", "provas-do-dinheiro.json"),
    );
    assertEquals(JSON.parse(json), esperado.provas);
    assert(json.endsWith("\n"));
  } finally {
    Deno.removeSync(raiz, { recursive: true });
  }
});

Deno.test("CLI --aplicar 2ª vez: recusa, porque reextrair apagaria as notas do JSON", async () => {
  const raiz = pastaFalsa();
  try {
    assertEquals((await rodarCli("--aplicar", "--raiz", raiz)).code, 0);
    const yml = Deno.readTextFileSync(
      join(raiz, ".github", "workflows", "rpc-ci.yml"),
    );
    const json = Deno.readTextFileSync(
      join(raiz, "tests", "banco", "provas-do-dinheiro.json"),
    );
    const r = await rodarCli("--aplicar", "--raiz", raiz);
    assert(r.code !== 0, "devia recusar");
    assertStringIncludes(r.err, "provas-do-dinheiro.json");
    assertEquals(
      Deno.readTextFileSync(join(raiz, ".github", "workflows", "rpc-ci.yml")),
      yml,
    );
    assertEquals(
      Deno.readTextFileSync(
        join(raiz, "tests", "banco", "provas-do-dinheiro.json"),
      ),
      json,
    );
  } finally {
    Deno.removeSync(raiz, { recursive: true });
  }
});

// O job existe mas não tem passo de prova isolada (a única prova está noutro
// job, que o extrator não lê): --aplicar não grava um JSON vazio.
const SEM_PROVA = `jobs:
  contrato-dinheiro:
    runs-on: ubuntu-latest
    steps:
      # comentário de passo que não é prova isolada: fica.
      - name: Prova os invariantes de dinheiro
        run: node tests/banco/invariantes-dinheiro.cjs

  provas-informacionais:
    runs-on: ubuntu-latest
    steps:
      # prova isolada de OUTRO job: não conta.
      - name: Prova viva informacional
        run: node tests/banco/rodar-isolado.cjs tests/banco/info-viva.cjs
`;

Deno.test("CLI --aplicar sem nenhuma prova no contrato-dinheiro: recusa e não grava nada", async () => {
  const raiz = pastaFalsa(SEM_PROVA);
  try {
    assertEquals(extrair(SEM_PROVA).provas, []);
    const r = await rodarCli("--aplicar", "--raiz", raiz);
    assert(r.code !== 0, "devia recusar");
    assertStringIncludes(r.err, "Nenhuma prova");
    assertEquals(
      Deno.readTextFileSync(join(raiz, ".github", "workflows", "rpc-ci.yml")),
      SEM_PROVA,
    );
    assertEquals([...Deno.readDirSync(join(raiz, "tests", "banco"))], []);
  } finally {
    Deno.removeSync(raiz, { recursive: true });
  }
});
