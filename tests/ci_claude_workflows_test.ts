// @ts-nocheck
/**
 * Regras de segurança e cota dos workflows do robô Claude (`claude.yml` e
 * `claude-draft.yml`):
 *
 *   1. `timeout-minutes: 20` nos dois jobs (evita o teto de 360 min do GitHub
 *      Actions em runs travados no repositório privado).
 *   2. `concurrency` com grupos distintos (`claude-...` vs `claude-draft-...`)
 *      por número de issue/PR (com fallback em `github.run_id`) e
 *      `cancel-in-progress: false` (enfileira sem cancelar parecer em curso).
 *   3. PROIBIDO `persist-credentials: false` no `actions/checkout`: no modo
 *      `tag`, a `anthropics/claude-code-action` executa `git fetch` no
 *      repositório privado ANTES de chamar `replaceCheckoutCredentials()`.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertNotMatch,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const lerTexto = (nome: string) =>
  Deno.readTextFileSync(
    new URL(`../.github/workflows/${nome}`, import.meta.url),
  );

const semComentarios = (texto: string) =>
  texto
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");

const ler = (nome: string) => parse(lerTexto(nome));

const ALVOS = [
  { arquivo: "claude.yml", jobId: "claude", prefixo: "claude" },
  {
    arquivo: "claude-draft.yml",
    jobId: "claude-draft",
    prefixo: "claude-draft",
  },
] as const;

/** Resolve o padrão `prefixo-${{ a || b || c }}` em cenários de issue/PR/fallback. */
function resolverGrupo(
  grupo: unknown,
  ctx: { issueNumber?: number; prNumber?: number; runId: string },
): string {
  const s = String(grupo ?? "");
  const m = s.match(
    /^([a-z-]+)-\$\{\{\s*github\.event\.issue\.number\s*\|\|\s*github\.event\.pull_request\.number\s*\|\|\s*github\.run_id\s*\}\}$/,
  );
  assert(m, `grupo de concurrency fora do formato esperado: ${s}`);
  const id = ctx.issueNumber ?? ctx.prNumber ?? ctx.runId;
  return `${m[1]}-${id}`;
}

for (const { arquivo, jobId, prefixo } of ALVOS) {
  Deno.test(`${arquivo}: job ${jobId} tem timeout-minutes de 20`, () => {
    const wf = ler(arquivo);
    const job = Object.entries(wf.jobs ?? {}).find(([id]) => id === jobId)?.[1];
    assert(job, `job ${jobId} não encontrado em ${arquivo}`);
    assertEquals(job["timeout-minutes"], 20);
  });

  Deno.test(`${arquivo}: concurrency enfileira por issue/PR sem cancelar em andamento`, () => {
    const wf = ler(arquivo);
    assert(wf.concurrency, `${arquivo}: falta bloco concurrency`);
    assertEquals(wf.concurrency["cancel-in-progress"], false);
    assertEquals(wf.concurrency.queue, "max");
    assertEquals(
      wf.concurrency.group,
      `${prefixo}-\${{ github.event.issue.number || github.event.pull_request.number || github.run_id }}`,
    );

    assertEquals(
      resolverGrupo(wf.concurrency.group, { issueNumber: 42, runId: "9001" }),
      `${prefixo}-42`,
    );
    assertEquals(
      resolverGrupo(wf.concurrency.group, { prNumber: 77, runId: "9002" }),
      `${prefixo}-77`,
    );
    assertEquals(
      resolverGrupo(wf.concurrency.group, { runId: "9003" }),
      `${prefixo}-9003`,
    );
  });

  Deno.test(`${arquivo}: checkout NÃO desliga persist-credentials (quebraria git fetch no repo privado)`, () => {
    const texto = lerTexto(arquivo);
    assertNotMatch(
      semComentarios(texto),
      /persist-credentials\s*:\s*false/i,
      `${arquivo}: PROIBIDO persist-credentials: false (claude-code-action faz git fetch antes de replaceCheckoutCredentials())`,
    );
    const wf = ler(arquivo);
    const job = Object.entries(wf.jobs ?? {}).find(([id]) => id === jobId)?.[1];
    const checkout = (job?.steps ?? []).find((s) =>
      String(s?.uses ?? "").startsWith("actions/checkout@"),
    );
    assert(checkout, `${arquivo}: passo actions/checkout não encontrado`);
    assertNotEquals(checkout.with?.["persist-credentials"], false);
    assertStringIncludes(texto, "replaceCheckoutCredentials()");
  });
}

Deno.test("claude.yml e claude-draft.yml nunca colidem no mesmo PR/issue", () => {
  const gClaude = resolverGrupo(ler("claude.yml").concurrency?.group, {
    prNumber: 123,
    runId: "1",
  });
  const gDraft = resolverGrupo(ler("claude-draft.yml").concurrency?.group, {
    prNumber: 123,
    runId: "1",
  });
  assertNotEquals(gClaude, gDraft);
});
