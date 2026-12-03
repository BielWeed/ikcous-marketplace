/**
 * Trava dos tetos de tempo em `.github/workflows/aplicar-migrations.yml`
 * (hardening de timeout, 02/12/2026).
 *
 * Por quê:
 *   - Sem `timeout-minutes`, o padrão do GitHub Actions é 360 min: um `npm ci`
 *     travado ou runner preso queima até 6 h de cota do repo privado e segura
 *     a fila de concorrência do banco da loja.
 *   - Ao mesmo tempo, `timeout-minutes` curto demais (ex.: 15 min) no job ou
 *     no passo de apply é PERIGOSO: cada chamada à Management API em
 *     `scripts/publicacao/aplicar-migrations.cjs` tem `AbortSignal.timeout(300000)`
 *     (5 min), e matar um apply em curso deixa a loja em ESTADO DESCONHECIDO
 *     (a transação pode continuar no servidor Postgres depois do SIGKILL).
 *   - O teto seguro do job `aplicar` é EXATAMENTE 25 min — alinhado a
 *     `PRAZOS_DO_TRANSPORTE_MS.aplicar` (25 min em `transporte-local.mjs`) e
 *     5 min abaixo de `PRAZOS_POR_ETAPA_MS.aplicar` (30 min em `esperar.mjs`).
 *   - O passo `npm ci` tem teto isolado de 5 min para evitar travamento em
 *     download de pacotes sem nunca encurtar o tempo disponível para o apply.
 *
 * A mesma função `verificarTimeouts` julga o YAML real e os mutantes abaixo:
 * cada defeito plantado precisa falhar na chave certa.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { PRAZOS_POR_ETAPA_MS } from "../scripts/frota/orquestrador/esperar.mjs";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const WORKFLOW = join(RAIZ, ".github/workflows/aplicar-migrations.yml");
const SCRIPT_APPLY = join(RAIZ, "scripts/publicacao/aplicar-migrations.cjs");
const SCRIPT_ESPERAR = join(RAIZ, "scripts/frota/orquestrador/esperar.mjs");
const SCRIPT_TRANSPORTE = join(
  RAIZ,
  "scripts/frota/orquestrador/transporte-local.mjs",
);

const TIMEOUT_JOB_APLICAR_MIN = 25;
const TIMEOUT_NPM_CI_MIN = 5;
const MINUTO_MS = 60_000;

interface StepDoc {
  name?: unknown;
  uses?: unknown;
  run?: unknown;
  "timeout-minutes"?: unknown;
}

interface JobDoc {
  name?: unknown;
  "runs-on"?: unknown;
  "timeout-minutes"?: unknown;
  steps?: StepDoc[];
}

interface WorkflowDoc {
  jobs?: Record<string, JobDoc>;
}

function exigir(chave: string, condicao: unknown, mensagem: string): void {
  if (!condicao) throw new Error(`[${chave}] ${mensagem}`);
}

function ehPassoNpmCi(passo: StepDoc): boolean {
  return typeof passo?.run === "string" && /\bnpm\s+ci\b/.test(passo.run);
}

function ehPassoDeApplyOuSql(passo: StepDoc): boolean {
  const nome = typeof passo?.name === "string" ? passo.name : "";
  const run = typeof passo?.run === "string" ? passo.run : "";
  if (
    /aplicar-migrations\.cjs|impressao-digital\.sql|\bpsql\b|database\/query/.test(
      run,
    )
  ) {
    return true;
  }
  return /\bapply\b|\bmigrations?\b/i.test(nome);
}

/**
 * Julga o YAML de `aplicar-migrations.yml` (o real ou um mutante).
 * Lança com prefixo `[CHAVE]` na primeira violação.
 */
function verificarTimeouts(yamlTexto: string): void {
  const doc = parse(yamlTexto) as WorkflowDoc | null;
  exigir(
    "JOB_PRESENTE",
    doc !== null && typeof doc === "object" && doc.jobs?.aplicar !== undefined,
    "o workflow não declara o job `aplicar`",
  );

  const job = doc!.jobs!.aplicar;
  const timeoutJob = job["timeout-minutes"];
  exigir(
    "JOB_TIMEOUT",
    typeof timeoutJob === "number" &&
      Number.isInteger(timeoutJob) &&
      timeoutJob === TIMEOUT_JOB_APLICAR_MIN,
    `job \`aplicar\` precisa de timeout-minutes: ${TIMEOUT_JOB_APLICAR_MIN} (achado: ${JSON.stringify(timeoutJob)})`,
  );

  const passos = Array.isArray(job.steps) ? job.steps : [];

  const passosNpmCi = passos.filter(ehPassoNpmCi);
  exigir(
    "NPM_CI_PRESENTE",
    passosNpmCi.length === 1,
    `esperava exatamente 1 passo \`npm ci\` (achados: ${passosNpmCi.length})`,
  );

  const timeoutNpmCi = passosNpmCi[0]["timeout-minutes"];
  exigir(
    "NPM_CI_TIMEOUT",
    typeof timeoutNpmCi === "number" &&
      Number.isInteger(timeoutNpmCi) &&
      timeoutNpmCi === TIMEOUT_NPM_CI_MIN,
    `o passo \`npm ci\` precisa de timeout-minutes: ${TIMEOUT_NPM_CI_MIN} (achado: ${JSON.stringify(timeoutNpmCi)})`,
  );

  const passosApply = passos.filter(ehPassoDeApplyOuSql);
  exigir(
    "APPLY_PRESENTE",
    passosApply.length >= 1,
    "nenhum passo de apply/execução de SQL encontrado no job `aplicar`",
  );

  for (const passo of passosApply) {
    const t = passo["timeout-minutes"];
    const ok =
      t === undefined ||
      (typeof t === "number" &&
        Number.isInteger(t) &&
        t >= TIMEOUT_JOB_APLICAR_MIN);
    exigir(
      "APPLY_SEM_TIMEOUT_CURTO",
      ok,
      `passo de apply (${JSON.stringify(passo.name ?? passo.run)}) não pode ter timeout curto (< ${TIMEOUT_JOB_APLICAR_MIN} min); achado: ${JSON.stringify(t)}`,
    );
  }
}

const lerWorkflow = () => Deno.readTextFileSync(WORKFLOW);

Deno.test("aplicar-migrations.yml: job aplicar tem timeout-minutes 25, npm ci tem 5 e passo de apply não tem timeout curto", () => {
  const yaml = lerWorkflow();
  verificarTimeouts(yaml);

  // O passo real de apply não fixa timeout próprio (herda os 25 min do job).
  const doc = parse(yaml) as WorkflowDoc;
  const passoApply = (doc.jobs?.aplicar?.steps ?? []).find(
    (p) => p.name === "Prova, apply e verificação",
  );
  assert(passoApply !== undefined, "passo 'Prova, apply e verificação' sumiu");
  assertEquals(passoApply["timeout-minutes"], undefined);
});

Deno.test("aplicar-migrations.yml: timeout de 25 min está alinhado ao orquestrador e acima do AbortSignal por query", () => {
  const doc = parse(lerWorkflow()) as WorkflowDoc;
  const timeoutMin = doc.jobs?.aplicar?.["timeout-minutes"];
  assertEquals(timeoutMin, TIMEOUT_JOB_APLICAR_MIN);
  const timeoutMs = (timeoutMin as number) * MINUTO_MS;

  // Alinhado ao transporte local (25 min) e abaixo do esperar.mjs (30 min = 25 + fila).
  const transporteTexto = Deno.readTextFileSync(SCRIPT_TRANSPORTE);
  const blocoTransporte = transporteTexto.match(
    /PRAZOS_DO_TRANSPORTE_MS\s*=\s*Object\.freeze\(\{([\s\S]*?)\}\)/,
  );
  assert(
    blocoTransporte !== null,
    "PRAZOS_DO_TRANSPORTE_MS não encontrado em transporte-local.mjs",
  );
  const matchAplicarTransporte = blocoTransporte[1].match(
    /\baplicar:\s*(\d+)\s*\*\s*60_000\b/,
  );
  assert(
    matchAplicarTransporte !== null,
    "prazo de aplicar não encontrado em PRAZOS_DO_TRANSPORTE_MS",
  );
  const prazoTransporteAplicarMs =
    Number(matchAplicarTransporte[1]) * MINUTO_MS;
  assertEquals(timeoutMs, prazoTransporteAplicarMs);
  assert(
    timeoutMs < PRAZOS_POR_ETAPA_MS.aplicar,
    `timeout do job (${timeoutMs} ms) precisa ficar abaixo do prazo de esperar.mjs (${PRAZOS_POR_ETAPA_MS.aplicar} ms)`,
  );

  // Acima do timeout individual de cada query SQL (AbortSignal.timeout(300000) = 5 min).
  const scriptApply = Deno.readTextFileSync(SCRIPT_APPLY);
  const m = scriptApply.match(/AbortSignal\.timeout\((\d+)\)/);
  assert(
    m !== null,
    "AbortSignal.timeout não encontrado em aplicar-migrations.cjs",
  );
  const timeoutQueryMs = Number(m[1]);
  assertEquals(timeoutQueryMs, 300_000);
  assert(
    timeoutMs >= timeoutQueryMs * 5,
    `timeout do job (${timeoutMs} ms) precisa comportar múltiplas queries de ${timeoutQueryMs} ms`,
  );
});

Deno.test("comentários: aplicar-migrations.yml documenta os 25 min e esperar.mjs reflete o teto", () => {
  const yaml = lerWorkflow();
  const comentariosYaml = yaml
    .split(/\r?\n/)
    .filter((l) => l.trim().startsWith("#"))
    .join("\n");
  assert(
    /\b25\s*min\b/i.test(comentariosYaml),
    "comentário em aplicar-migrations.yml precisa documentar o teto de 25 min",
  );
  assert(
    /orquestrador/i.test(comentariosYaml),
    "comentário em aplicar-migrations.yml precisa registrar o alinhamento ao orquestrador",
  );

  const esperarTexto = Deno.readTextFileSync(SCRIPT_ESPERAR);
  assert(
    !esperarTexto.includes("o aplicar não tem"),
    "esperar.mjs ainda afirma que o aplicar não tem timeout-minutes",
  );
  assertStringIncludes(esperarTexto, "aplicar 25 min");
});

Deno.test("mutantes: cada violação de timeout no YAML real reprova na chave certa", () => {
  const real = lerWorkflow();
  // Pré-condição: o arquivo real passa (em LF e em CRLF).
  verificarTimeouts(real);
  verificarTimeouts(real.replace(/\r?\n/g, "\r\n"));

  const exigirMutanteFalha = (
    descricao: string,
    yamlMutado: string,
    chaveEsperada: string,
  ) => {
    assert(yamlMutado !== real, `mutante não alterou o YAML: ${descricao}`);
    assertThrows(
      () => verificarTimeouts(yamlMutado),
      Error,
      `[${chaveEsperada}]`,
      `mutante vivo (${descricao}): deveria falhar em [${chaveEsperada}]`,
    );
  };

  // 1. Documento vazio / sem job aplicar
  assertThrows(() => verificarTimeouts(""), Error, "[JOB_PRESENTE]");
  assertThrows(
    () => verificarTimeouts("jobs:\n  outro:\n    runs-on: ubuntu-latest\n"),
    Error,
    "[JOB_PRESENTE]",
  );

  // 2. Job `aplicar` sem timeout-minutes (volta ao padrão de 360 min)
  exigirMutanteFalha(
    "job sem timeout-minutes",
    real.replace(/^ {4}timeout-minutes:\s*25\r?\n/m, ""),
    "JOB_TIMEOUT",
  );

  // 3. Job `aplicar` com timeout curto (15 min rejeitado pelo cético, 24 min na borda) ou errado
  for (const ruim of ["15", "24", "26", "60", "0", "-25", '"25"']) {
    exigirMutanteFalha(
      `job com timeout-minutes: ${ruim}`,
      real.replace(
        /^ {4}timeout-minutes:\s*25/m,
        `    timeout-minutes: ${ruim}`,
      ),
      "JOB_TIMEOUT",
    );
  }

  // 4. Passo `npm ci` sem timeout-minutes
  exigirMutanteFalha(
    "npm ci sem timeout-minutes",
    real.replace(/(-\s+run:\s+npm ci\r?\n) {8}timeout-minutes:\s*5\r?\n/, "$1"),
    "NPM_CI_TIMEOUT",
  );

  // 5. Passo `npm ci` com valor errado (4, 6, 15, 0, string)
  for (const ruim of ["4", "6", "15", "0", '"5"']) {
    exigirMutanteFalha(
      `npm ci com timeout-minutes: ${ruim}`,
      real.replace(
        /(-\s+run:\s+npm ci\r?\n {8}timeout-minutes:\s*)5/,
        `$1${ruim}`,
      ),
      "NPM_CI_TIMEOUT",
    );
  }

  // 6. Passo `npm ci` duplicado
  exigirMutanteFalha(
    "npm ci duplicado",
    real.replace(
      /(- run: npm ci\r?\n {8}timeout-minutes: 5\r?\n)/,
      "$1      - run: npm ci\n        timeout-minutes: 5\n",
    ),
    "NPM_CI_PRESENTE",
  );

  // 7. Passo de apply com timeout curto (< 25 min: 5, 15, 24 ou string)
  for (const curto of ["5", "15", "24", "0", '"25"']) {
    exigirMutanteFalha(
      `passo de apply com timeout-minutes: ${curto}`,
      real.replace(
        /(-\s+name:\s+"Prova, apply e verificação"\r?\n)/,
        `$1        timeout-minutes: ${curto}\n`,
      ),
      "APPLY_SEM_TIMEOUT_CURTO",
    );
  }

  // 8. Passo extra chamando aplicar-migrations.cjs com timeout curto
  exigirMutanteFalha(
    "passo extra de apply com timeout curto",
    `${real.trimEnd()}\n      - name: Extra\n        timeout-minutes: 10\n        run: node scripts/publicacao/aplicar-migrations.cjs\n`,
    "APPLY_SEM_TIMEOUT_CURTO",
  );

  // 9. Controle positivo na borda: passo de apply com timeout explícito de 25 min não é timeout curto
  const applyCom25 = real.replace(
    /(-\s+name:\s+"Prova, apply e verificação"\r?\n)/,
    "$1        timeout-minutes: 25\n",
  );
  assert(applyCom25 !== real, "controle positivo não alterou o YAML");
  verificarTimeouts(applyCom25);
});
