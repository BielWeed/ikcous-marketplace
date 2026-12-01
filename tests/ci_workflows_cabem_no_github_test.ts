// @ts-nocheck
// TRAVA DE TAMANHO DOS WORKFLOWS (01/12/2026): o GitHub recusa arquivo de
// workflow acima de 500 KB — e o rpc-ci.yml, que ganha um passo por prova de
// dinheiro, já passava de 285 KB crescendo ~8 KB/dia. No dia em que passar,
// o workflow some do Actions (nenhum check roda) em vez de ficar vermelho.
// O teto daqui é 400 KB por arquivo: avisa com ~100 KB de folga, antes do
// GitHub. Conta BYTES (o GitHub mede bytes; acento é 2 bytes em UTF-8).
// O que fazer quando passar: equipe/escala-de-assinantes/PLANO-RPC-CI-DIVIDIR-01-12.md.
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const TETO_BYTES = 400 * 1024;
const RAIZ = fromFileUrl(new URL("..", import.meta.url));

/** Entradas cujo tamanho em bytes passa do teto (igual ao teto ainda cabe). */
function excedentes(arquivos, teto) {
  return arquivos.filter((a) => a.bytes > teto);
}

const ehWorkflow = (nome) => /\.ya?ml$/.test(nome);
const ehAction = (nome) => /^action\.ya?ml$/.test(nome);

function existe(caminho) {
  try {
    Deno.statSync(caminho);
    return true;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  }
}

/** action.yml/action.yaml em qualquer profundidade de .github/actions/. */
function actionsEm(pasta, relativo, saida) {
  for (const e of Deno.readDirSync(pasta)) {
    const rel = `${relativo}/${e.name}`;
    if (e.isDirectory) actionsEm(join(pasta, e.name), rel, saida);
    else if (e.isFile && ehAction(e.name)) saida.push(rel);
  }
}

/**
 * Lê .github/workflows/*.yml (só o nível de cima, como o GitHub) e
 * .github/actions/**\/action.y*ml de `raiz`, com o tamanho em BYTES do disco
 * (Deno.statSync().size — nunca o .length de uma string, que conta UTF-16).
 */
function lerWorkflows(raiz) {
  const nomes = [];
  const workflows = join(raiz, ".github", "workflows");
  for (const e of Deno.readDirSync(workflows)) {
    if (e.isFile && ehWorkflow(e.name))
      nomes.push(`.github/workflows/${e.name}`);
  }
  const actions = join(raiz, ".github", "actions");
  if (existe(actions)) actionsEm(actions, ".github/actions", nomes);
  return nomes
    .sort()
    .map((nome) => ({ nome, bytes: Deno.statSync(join(raiz, nome)).size }));
}

function mensagem(achados, teto) {
  return [
    `Workflow acima do teto de ${teto} B (o GitHub recusa acima de 500 KB e o workflow some do Actions):`,
    ...achados.map((a) => `  - ${a.nome}: ${a.bytes} B`),
    "Ver o PLANO-RPC-CI (equipe/escala-de-assinantes/PLANO-RPC-CI-DIVIDIR-01-12.md):",
    "tirar as notas das provas para tests/banco/provas-do-dinheiro.json ou dividir o arquivo.",
  ].join("\n");
}

Deno.test("excedentes: 409.601 B passa do teto de 400×1024 e é acusado pelo nome", () => {
  const achados = excedentes(
    [
      { nome: ".github/workflows/pequeno.yml", bytes: 1_000 },
      { nome: ".github/workflows/gordo.yml", bytes: 409_601 },
    ],
    400 * 1024,
  );
  assertEquals(
    achados.map((a) => a.nome),
    [".github/workflows/gordo.yml"],
  );
});

Deno.test("excedentes: exatamente no teto ainda cabe; 1 byte acima não", () => {
  assertEquals(
    excedentes([{ nome: "a.yml", bytes: TETO_BYTES }], TETO_BYTES),
    [],
  );
  assertEquals(
    excedentes([{ nome: "a.yml", bytes: TETO_BYTES + 1 }], TETO_BYTES).length,
    1,
  );
});

Deno.test("mensagem: diz qual arquivo passou, quantos bytes, e manda ver o PLANO-RPC-CI", () => {
  const texto = mensagem(
    [{ nome: ".github/workflows/rpc-ci.yml", bytes: 409_601 }],
    TETO_BYTES,
  );
  assertStringIncludes(texto, ".github/workflows/rpc-ci.yml: 409601 B");
  assertStringIncludes(texto, "PLANO-RPC-CI");
});

Deno.test("lerWorkflows: conta BYTES, acha action.y*ml aninhada e ignora o resto", () => {
  const tmp = Deno.makeTempDirSync({ prefix: "workflows-cabem-" });
  try {
    Deno.mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    Deno.mkdirSync(join(tmp, ".github", "workflows", "sub"), {
      recursive: true,
    });
    Deno.mkdirSync(join(tmp, ".github", "actions", "a", "b"), {
      recursive: true,
    });
    // "ação" = 4 caracteres, 6 bytes em UTF-8.
    Deno.writeTextFileSync(
      join(tmp, ".github", "workflows", "acento.yml"),
      "ação",
    );
    Deno.writeTextFileSync(
      join(tmp, ".github", "workflows", "LEIA-ME.md"),
      "x",
    );
    Deno.writeTextFileSync(
      join(tmp, ".github", "workflows", "sub", "fundo.yml"),
      "x",
    );
    Deno.writeTextFileSync(
      join(tmp, ".github", "actions", "a", "b", "action.yaml"),
      "xy",
    );
    Deno.writeTextFileSync(
      join(tmp, ".github", "actions", "a", "outro.yml"),
      "x",
    );
    assertEquals(lerWorkflows(tmp), [
      { nome: ".github/actions/a/b/action.yaml", bytes: 2 },
      { nome: ".github/workflows/acento.yml", bytes: 6 },
    ]);
  } finally {
    Deno.removeSync(tmp, { recursive: true });
  }
});

Deno.test("lerWorkflows: repositório sem .github/actions não quebra a leitura", () => {
  const tmp = Deno.makeTempDirSync({ prefix: "workflows-cabem-" });
  try {
    Deno.mkdirSync(join(tmp, ".github", "workflows"), { recursive: true });
    Deno.writeTextFileSync(join(tmp, ".github", "workflows", "ci.yml"), "abc");
    assertEquals(lerWorkflows(tmp), [
      { nome: ".github/workflows/ci.yml", bytes: 3 },
    ]);
  } finally {
    Deno.removeSync(tmp, { recursive: true });
  }
});

// Sem este, a trava fica cega: se a leitura não achar nada, `excedentes([])`
// é vazio e o teste de baixo passa verde sem ter medido um arquivo sequer.
Deno.test("repositório real: a leitura acha pelo menos o rpc-ci.yml e o ci.yml, com tamanho", () => {
  const lidos = lerWorkflows(RAIZ);
  const nomes = lidos.map((a) => a.nome);
  assert(
    nomes.includes(".github/workflows/rpc-ci.yml"),
    `rpc-ci.yml não lido: ${nomes.join(", ")}`,
  );
  assert(
    nomes.includes(".github/workflows/ci.yml"),
    `ci.yml não lido: ${nomes.join(", ")}`,
  );
  assert(
    lidos.find((a) => a.nome === ".github/workflows/rpc-ci.yml").bytes >
      100 * 1024,
  );
});

Deno.test("repositório real: nenhum workflow nem action passa de 400 KB", () => {
  const achados = excedentes(lerWorkflows(RAIZ), TETO_BYTES);
  assertEquals(achados, [], mensagem(achados, TETO_BYTES));
});
