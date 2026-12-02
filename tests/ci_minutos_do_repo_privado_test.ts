// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-unsafe-regex -- teste: as chaves vêm de constantes do próprio arquivo e a regex só valida expressão de workflow versionado */
/**
 * Os minutos do GitHub Actions no repo PRIVADO (01/12/2026) — o que os
 * workflows prometem e que só se vê rodando o CI (e cada rodada custa cota).
 *
 *   (a) NODE_OPTIONS (teto de heap de 4 GB) só onde o `tsc` estourou: jobs
 *       Tipos e Build do ci.yml e os passos de build das Jornadas e do PWA.
 *       Fora do `env:` do workflow, para os forks do vitest (2 por runner de
 *       8 GB) e os workers do Playwright não herdarem 4 GB cada.
 *   (b) os testes de tela usam os 2 núcleos (`--maxWorkers=2`, o padrão
 *       quando `vars.CI_FRONT_WORKERS` não existe); o padrão do vitest 4 em
 *       runner de 2 CPU é UM trabalhador. O dono liga o runner de 4 vCPU só
 *       neste job (`vars.CI_RUNNER_FRONT`, depois `vars.CI_RUNNER`, depois
 *       `ubuntu-latest`) e sobe `CI_FRONT_WORKERS` junto, sem PR.
 *   (b2) todo job do ci.yml e o das Jornadas têm `timeout-minutes`: o padrão
 *       do GitHub é 360 min, e dois `npm ci` travados já gastaram 307 min
 *       (02/12/2026). O teto de cada job está em TETO_DE_MINUTOS abaixo.
 *   (c) concurrency: push novo num PR comum cancela a rodada velha do MESMO
 *       PR; push na base e PR de release (claude/release-*) nunca são
 *       cancelados nem enfileirados (um grupo por commit).
 *   (d) Jornadas e PWA (informacionais) em PR só rodam no trem e na release;
 *       push na base e workflow_dispatch continuam rodando.
 *
 * (c) e (d) AVALIAM as expressões `${{ }}` reais do YAML contra contextos de
 * evento (PR comum, PR de release, push na base, dispatch), em vez de
 * comparar texto: o que importa é a decisão, não a grafia. A sintaxe usada
 * nas expressões (&&, ||, !, ==, startsWith, 'literal') é a mesma em JS; o
 * tradutor abaixo recusa qualquer coisa fora disso.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import {
  assert,
  assertEquals,
  assertNotEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const ler = (nome: string) =>
  parse(
    Deno.readTextFileSync(
      new URL(`../.github/workflows/${nome}`, import.meta.url),
    ),
  );

const NODE_OPTIONS = "--max-old-space-size=4096";

/** Avalia UMA expressão de `${{ }}` contra o contexto `github`. */
function avaliar(expr: string, github: Record<string, string>) {
  const permitido =
    /^(\s|github\.[a-z_]+|startsWith|'[^']*'|&&|\|\||!=|!(?!=)|==|\(|\)|,)+$/;
  assert(
    permitido.test(expr),
    `expressão fora do subconjunto conhecido: ${expr}`,
  );
  const js = expr.replace(/(!=|==)/g, (op) => (op === "!=" ? "!==" : "==="));
  const startsWith = (a: string, b: string) =>
    String(a ?? "")
      .toLowerCase()
      .startsWith(String(b).toLowerCase());
  return new Function("github", "startsWith", `return (${js});`)(
    github,
    startsWith,
  );
}

/** Resolve um campo do YAML: texto com `${{ }}` interpolados, ou expressão pura. */
function resolver(valor: unknown, github: Record<string, string>) {
  if (typeof valor === "boolean") return valor;
  const s = String(valor);
  const pura = s.match(/^\$\{\{(.*)\}\}$/s);
  if (pura && !pura[1].includes("${{")) return avaliar(pura[1], github);
  return s.replace(/\$\{\{(.*?)\}\}/g, (_, e) => String(avaliar(e, github)));
}

const BASE = "refs/heads/claude/app-major-upgrade-wmc8x2";
const pr = (n: number, head: string, sha: string) => ({
  event_name: "pull_request",
  ref: `refs/pull/${n}/merge`,
  head_ref: head,
  sha,
});
const push = (sha: string) => ({
  event_name: "push",
  ref: BASE,
  head_ref: "",
  sha,
});
const dispatch = (sha: string) => ({
  event_name: "workflow_dispatch",
  ref: "refs/heads/claude/lote-800-x",
  head_ref: "",
  sha,
});

const WORKFLOWS_DE_PR = [
  "ci.yml",
  "e2e-jornadas.yml",
  "pwa-ci.yml",
  "db-ci.yml",
  "rpc-ci.yml",
];

for (const nome of WORKFLOWS_DE_PR) {
  Deno.test(`${nome}: concurrency cancela só PR comum`, () => {
    const { group, "cancel-in-progress": cancel } = ler(nome).concurrency;
    const g = (ctx) => resolver(group, ctx);
    const c = (ctx) => resolver(cancel, ctx);

    // PR comum: o 2º push cai no MESMO grupo e cancela o 1º.
    const lote1 = pr(10, "claude/lote-800-fotos", "aaa1");
    const lote2 = pr(10, "claude/lote-800-fotos", "aaa2");
    assertEquals(g(lote1), g(lote2));
    assertEquals(c(lote2), true);
    // Outro PR não cancela este.
    assertNotEquals(g(lote1), g(pr(11, "claude/lote-801-x", "bbb1")));
    // Trem é PR comum: push novo cancela a rodada velha.
    assertEquals(c(pr(12, "claude/trem-259", "ccc1")), true);

    // PR de release: cada push com a sua prova — nada cancela, nada enfileira.
    const rel1 = pr(20, "claude/release-1.5.258", "ddd1");
    const rel2 = pr(20, "claude/release-1.5.258", "ddd2");
    assertNotEquals(g(rel1), g(rel2));
    assertEquals(c(rel2), false);
    // Release com o nome antigo (hífens) também.
    assertEquals(c(pr(21, "claude/release-1-5-248", "eee1")), false);
    // A casa também nomeia release como `claude/rel-` (rel-249, rel-1.5.252, rel-253).
    const curta1 = pr(22, "claude/rel-253", "hhh1");
    const curta2 = pr(22, "claude/rel-253", "hhh2");
    assertNotEquals(g(curta1), g(curta2));
    assertEquals(c(curta2), false);
    // ...mas `claude/rel` sozinho não é release: `claude/relatorio-*` é PR comum.
    const relat1 = pr(23, "claude/relatorio-x", "iii1");
    const relat2 = pr(23, "claude/relatorio-x", "iii2");
    assertEquals(g(relat1), g(relat2));
    assertEquals(c(relat2), true);

    // Push na base: um grupo por commit, nunca cancelado.
    assertNotEquals(g(push("fff1")), g(push("fff2")));
    assertEquals(c(push("fff2")), false);
    // Push na base não cai no grupo de nenhum PR.
    assertNotEquals(g(push("aaa1")), g(lote1));

    // Dispatch manual: nunca cancelado.
    assertEquals(c(dispatch("ggg1")), false);

    // O grupo carrega o nome do workflow (não colide com os outros).
    const prefixo = String(g(lote1)).split("-refs/")[0];
    assert(prefixo.length > 0 && !prefixo.includes("${{"), prefixo);
  });
}

Deno.test("grupos de workflows diferentes nunca colidem", () => {
  const ctx = pr(10, "claude/lote-800-fotos", "aaa1");
  const grupos = WORKFLOWS_DE_PR.map((n) =>
    resolver(ler(n).concurrency.group, ctx),
  );
  assertEquals(new Set(grupos).size, grupos.length);
});

Deno.test("ci.yml: NODE_OPTIONS só nos jobs Tipos e Build", () => {
  const ci = ler("ci.yml");
  assertEquals(ci.env.NODE_OPTIONS, undefined, "não no env do workflow");
  assertEquals(ci.jobs.typecheck.env?.NODE_OPTIONS, NODE_OPTIONS);
  assertEquals(ci.jobs.build.env?.NODE_OPTIONS, NODE_OPTIONS);
  for (const [id, job] of Object.entries(ci.jobs)) {
    if (id === "typecheck" || id === "build") continue;
    assertEquals(job.env?.NODE_OPTIONS, undefined, `job ${id}`);
    for (const passo of job.steps) {
      assertEquals(passo.env?.NODE_OPTIONS, undefined, `passo de ${id}`);
      assert(!String(passo.run ?? "").includes("NODE_OPTIONS"), id);
    }
  }
});

/**
 * Resolve uma cadeia `vars.A || vars.B || 'literal'` (ou número) como o GitHub:
 * variável inexistente vale texto vazio, e `||` pula o vazio. Recusa o resto.
 */
function resolverCadeiaDeVars(expr: string, vars: Record<string, string>) {
  for (const termo of expr.split("||").map((t) => t.trim())) {
    const v = termo.match(/^vars\.([A-Z_]+)$/);
    if (v) {
      if (vars[v[1]]) return vars[v[1]];
      continue;
    }
    const lit = termo.match(/^'([^']*)'$|^(\d+)$/);
    assert(lit, `termo fora do subconjunto conhecido: ${termo}`);
    return lit[1] ?? lit[2];
  }
  return "";
}

const ci = () => ler("ci.yml").jobs["test-front"];
const passoDoFront = (job) => {
  const passo = job.steps.find((p) =>
    String(p.run ?? "").includes("test:front"),
  );
  assert(passo, "passo do test:front ausente");
  return String(passo.run);
};

Deno.test("ci.yml: testes de tela seguem cobrindo os 2 shards, com os nomes exigidos pelo ruleset", () => {
  const job = ci();
  assertEquals(job.strategy.matrix.shard, [1, 2]);
  assertEquals(job.name, "Testes front (shard ${{ matrix.shard }}/2)");
  const run = passoDoFront(job);
  assert(run.includes("--shard=${{ matrix.shard }}/2"), run);
  assert(run.includes("--retry=1"), run);
});

Deno.test("ci.yml: testes de tela — runner cai em CI_RUNNER e depois em ubuntu-latest", () => {
  const runsOn = String(ci()["runs-on"]);
  const m = runsOn.match(/^\$\{\{(.*)\}\}$/s);
  assert(m, `runs-on sem expressão: ${runsOn}`);
  const r = (vars: Record<string, string>) => resolverCadeiaDeVars(m[1], vars);
  // Sem as variáveis: o runner do GitHub, como antes.
  assertEquals(r({}), "ubuntu-latest");
  assertEquals(r({ CI_RUNNER_FRONT: "", CI_RUNNER: "" }), "ubuntu-latest");
  // Só o interruptor geral: o job acompanha os outros.
  assertEquals(
    r({ CI_RUNNER: "ubicloud-standard-2-ubuntu-2604" }),
    "ubicloud-standard-2-ubuntu-2604",
  );
  // CI_RUNNER_FRONT vazia não esconde o geral.
  assertEquals(
    r({ CI_RUNNER_FRONT: "", CI_RUNNER: "ubicloud-standard-2-ubuntu-2604" }),
    "ubicloud-standard-2-ubuntu-2604",
  );
  // O dono liga o runner de 4 vCPU só aqui, e os outros jobs ficam como estão.
  assertEquals(
    r({
      CI_RUNNER_FRONT: "ubicloud-standard-4-ubuntu-2604",
      CI_RUNNER: "ubicloud-standard-2-ubuntu-2604",
    }),
    "ubicloud-standard-4-ubuntu-2604",
  );
});

Deno.test("ci.yml: testes de tela — --maxWorkers vem de CI_FRONT_WORKERS e o padrão continua 2", () => {
  const run = passoDoFront(ci());
  const m = run.match(/--maxWorkers=\$\{\{(.*?)\}\}(\s|$)/);
  assert(m, `--maxWorkers sem a variável: ${run}`);
  assertEquals(resolverCadeiaDeVars(m[1], {}), "2");
  assertEquals(resolverCadeiaDeVars(m[1], { CI_FRONT_WORKERS: "" }), "2");
  assertEquals(resolverCadeiaDeVars(m[1], { CI_FRONT_WORKERS: "4" }), "4");
  // O número não vem de nenhuma outra variável (nada de ler CI_RUNNER aqui).
  assert(!/vars\.CI_RUNNER/.test(m[1]), m[1]);
});

Deno.test("ci.yml: testes de tela não usam segredo (por isso podem sair do runner do GitHub)", () => {
  const texto = JSON.stringify(ci());
  assert(!/\bsecrets\s*[.[]/.test(texto), "job de tela passou a usar secrets");
  assertEquals(ci().environment, undefined);
});

for (const [nome, jobId, buildsEsperados] of [
  ["e2e-jornadas.yml", "jornadas", 1],
  ["pwa-ci.yml", "pwa", 2],
] as const) {
  Deno.test(`${nome}: NODE_OPTIONS só nos passos de build`, () => {
    const wf = ler(nome);
    assertEquals(wf.env.NODE_OPTIONS, undefined, "não no env do workflow");
    const job = wf.jobs[jobId];
    assertEquals(job.env?.NODE_OPTIONS, undefined, "não no env do job");
    const builds = job.steps.filter((p) =>
      String(p.run ?? "").includes("npm run build"),
    );
    assertEquals(builds.length, buildsEsperados);
    for (const b of builds)
      assertEquals(b.env?.NODE_OPTIONS, NODE_OPTIONS, b.name);
    for (const p of job.steps) {
      if (builds.includes(p)) continue;
      assertEquals(p.env?.NODE_OPTIONS, undefined, p.name ?? p.uses);
    }
  });

  Deno.test(`${nome}: em PR só roda no trem e na release`, () => {
    const job = ler(nome).jobs[jobId];
    assert(job.if, "job sem if");
    const roda = (ctx) => avaliar(String(job.if), ctx);
    assertEquals(roda(pr(10, "claude/lote-800-fotos", "a")), false);
    assertEquals(roda(pr(10, "dependabot/npm_and_yarn/x", "a")), false);
    assertEquals(roda(pr(12, "claude/trem-259", "a")), true);
    assertEquals(roda(pr(20, "claude/release-1.5.258", "a")), true);
    assertEquals(roda(pr(22, "claude/rel-253", "a")), true);
    assertEquals(roda(pr(23, "claude/relatorio-x", "a")), false);
    assertEquals(roda(push("a")), true);
    assertEquals(roda(dispatch("a")), true);
    // Continua informacional: não vira portão por engano.
    assertEquals(job["continue-on-error"], true);
  });
}

/**
 * Teto de `timeout-minutes` de cada job do ci.yml (02/12/2026). Sem ele o
 * GitHub deixa o job rodar 360 min: dois `npm ci` travados gastaram 307 min e
 * seguraram PRs por horas. Os tetos têm folga sobre o medido (shard do front
 * já chegou a 45 min no runner ubuntu-latest de 2 vCPU).
 */
const TETO_DE_MINUTOS = {
  typecheck: 15,
  "test-deno": 15,
  "test-front": 60,
  build: 15,
  secrets: 10,
  lint: 20,
  docs: 5,
  objetos: 10,
};

Deno.test("ci.yml: todo job tem timeout-minutes, com o teto combinado", () => {
  const { jobs } = ler("ci.yml");
  // Job novo no ci.yml sem teto combinado aqui também reprova: decida o teto.
  assertEquals(Object.keys(jobs).sort(), Object.keys(TETO_DE_MINUTOS).sort());
  for (const [id, teto] of Object.entries(TETO_DE_MINUTOS)) {
    assertEquals(jobs[id]["timeout-minutes"], teto, `job ${id}`);
  }
});

Deno.test("e2e-jornadas.yml: o job das Jornadas tem timeout-minutes de 20 (como o pwa-ci.yml)", () => {
  assertEquals(ler("e2e-jornadas.yml").jobs.jornadas["timeout-minutes"], 20);
  assertEquals(ler("pwa-ci.yml").jobs.pwa["timeout-minutes"], 20);
});

/**
 * Os testes de tela (os 2 shards, ~15-30 min cada) só começam depois de Tipos
 * e Build passarem (02/12/2026). O Build falha em ~2 min e, sem `needs:`, os
 * shards rodavam inteiros à toa (~996 min em 24 h medidos). Seguro porque
 * "Build e tamanho" e "Tipos" são verificações EXIGIDAS pelo ruleset: Build
 * vermelho já deixa o PR vermelho, e o shard pulado não esconde nada.
 */
Deno.test("ci.yml: os shards do front esperam Tipos e Build", () => {
  const { jobs } = ler("ci.yml");
  const needs = [].concat(jobs["test-front"].needs ?? []).sort();
  assertEquals(needs, ["build", "typecheck"]);
  // Cada id citado existe, e os nomes exigidos pelo ruleset seguem os mesmos.
  assertEquals(jobs.build.name, "Build e tamanho");
  assertEquals(jobs.typecheck.name, "Tipos");
  assertEquals(
    jobs["test-front"].name,
    "Testes front (shard ${{ matrix.shard }}/2)",
  );
});

Deno.test("ci.yml: só os shards do front esperam outro job (nada ganha needs por engano)", () => {
  for (const [id, job] of Object.entries(ler("ci.yml").jobs)) {
    if (id === "test-front") continue;
    assertEquals(job.needs, undefined, `job ${id}`);
  }
});

/**
 * Dependabot (02/12/2026): 734 min de CI em 24 h, 4 PRs novos de uma vez e 3
 * reprovados no Build (lucide-react 0.562 -> 1.80, framer-motion 12 -> 13 e o
 * grupo minor-patch). Cada PR dele roda o CI inteiro (~49 min cobrados).
 *   - major de lucide-react e de framer-motion fica de fora (cada um pede
 *     revisão própria; o framer-motion 14 já foi aberto e fechado, PR #830);
 *   - no máximo 2 PRs abertos por ecossistema;
 *   - `rebase-strategy: disabled` segue (cada rebase dispara o CI de novo).
 */
const dependabot = () =>
  parse(
    Deno.readTextFileSync(
      new URL("../.github/dependabot.yml", import.meta.url),
    ),
  );
const dependabotTexto = () =>
  Deno.readTextFileSync(new URL("../.github/dependabot.yml", import.meta.url));

Deno.test("dependabot.yml: major de lucide-react e framer-motion ignorado, minor e patch não", () => {
  const npm = dependabot().updates.find(
    (u) => u["package-ecosystem"] === "npm",
  );
  for (const nome of ["lucide-react", "framer-motion"]) {
    const regra = npm.ignore.find((i) => i["dependency-name"] === nome);
    assert(regra, `${nome} sem regra em ignore`);
    assertEquals(regra["update-types"], ["version-update:semver-major"], nome);
  }
  // O motivo está escrito junto (o arquivo exige: "Cada linha tem o motivo").
  for (const nome of ["lucide-react", "framer-motion"]) {
    const comentarios = dependabotTexto()
      .split("\n")
      .filter((linha) => linha.trim().startsWith("#"));
    assert(
      comentarios.some((linha) => linha.includes(nome)),
      `sem comentário com o motivo citando ${nome}`,
    );
  }
});

Deno.test("dependabot.yml: no máximo 2 PRs abertos por ecossistema e sem rebase automático", () => {
  const { updates } = dependabot();
  assertEquals(updates.map((u) => u["package-ecosystem"]).sort(), [
    "github-actions",
    "npm",
  ]);
  for (const u of updates) {
    assertEquals(u["open-pull-requests-limit"], 2, u["package-ecosystem"]);
    assertEquals(u["rebase-strategy"], "disabled", u["package-ecosystem"]);
  }
});
