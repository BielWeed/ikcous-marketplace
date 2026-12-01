// @ts-nocheck
/**
 * O COFRE DAS LOJAS (01/12/2026): o segredo de conta Supabase
 * (`SUPABASE_ACCESS_TOKEN*`) deixa de ser lido no nível do repositório — onde
 * qualquer workflow de qualquer branch, inclusive o YAML de um PR, o alcança —
 * e passa a existir só no GitHub Environment `cofre-das-lojas`, cuja regra de
 * branch só aceita a base (`claude/app-major-upgrade-wmc8x2`).
 *
 * O que este teste trava, lendo TODOS os .github/workflows/*.yml (sem rede):
 *
 *   (a) todo job que cita `secrets.SUPABASE_ACCESS_TOKEN*` declara
 *       `environment: { name: cofre-das-lojas, deployment: false }` — sem o
 *       environment, o job não enxerga o segredo do cofre; com o nome errado,
 *       enxergaria um cofre sem regra de branch;
 *   (b) nenhum `env:` de topo de workflow cita o segredo (escaparia de (a));
 *   (c) em workflow com gatilho `pull_request`/`pull_request_target`, o job
 *       que cita o segredo só roda no push para a base: o `if` do JOB exige
 *       `github.event_name == 'push'` E `github.ref` da base, sem `||` que o
 *       reabra. Num PR, pedir o environment seria recusado pela regra de
 *       branch (vermelho); por isso o job é PULADO no PR e nunca recebe o
 *       segredo ali;
 *   (d) nenhum desses jobs é um dos 6 checks exigidos pelo ruleset (pular ou
 *       recusar um deles travaria todo PR);
 *   (e) TRAVA DE ORDEM (revisão Opus, 01/12/2026): se esta mudança for juntada
 *       antes de o dono criar o cofre, o GitHub cria `cofre-das-lojas` sozinho,
 *       VAZIO e sem regra de branch, e tudo seguiria lendo o segredo do
 *       repositório sem ninguém perceber. Por isso o 1º passo de cada job é o
 *       `id: cofre`, que falha fechado se a variável de environment
 *       `COFRE_DAS_LOJAS` (gravada só no cofre, pelo dono) não for "1". A
 *       variável entra por `env:` e o shell compara "$COFRE" — nunca `${{ }}`
 *       dentro do script. O script é RODADO de verdade (bash) com valores bons
 *       e ruins.
 *
 * Controles vermelhos: o mesmo verificador, aplicado a YAML em memória sem o
 * environment, com o nome errado, sem o `if` e com `if` reaberto por `||`,
 * REPROVA — prova de que o verde dos workflows reais não é vacuidade.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const DIR = fromFileUrl(new URL("../.github/workflows/", import.meta.url));
const COFRE = "cofre-das-lojas";
const BASE = "claude/app-major-upgrade-wmc8x2";
const RE_SEGREDO = /secrets\.SUPABASE_ACCESS_TOKEN\w*/;

/** Os 6 checks que o ruleset da base exige (nomes de job, não ids). */
const CHECKS_EXIGIDOS = [
  "Build e tamanho",
  "Catraca de lint",
  "Testes front (shard 1/2)",
  "Testes front (shard 2/2)",
  "Testes (Deno — edge + unit)",
  "Tipos",
];

/** Os jobs que citavam o segredo em 01/12/2026 (arquivo:job). Piso, não
 * lista fechada: job novo com o segredo entra sozinho na regra (a). */
const JOBS_CONHECIDOS = [
  "aplicar-migrations.yml:aplicar",
  "ativar-email-do-login.yml:email",
  "ativar-google-do-login.yml:google",
  "ci.yml:objetos",
  "conferir-banco-da-loja.yml:conferir",
  "conferir-banco-da-loja.yml:ledger",
  "conferir-banco-da-loja.yml:verificar-ikcous-original",
  "conferir-banco-da-loja.yml:verificar-ikcous-publicado",
  "instalar-chave-da-loja.yml:instalar",
  "login-da-loja.yml:login",
  "medir-auth-da-loja.yml:medir",
  "medir-token-da-org.yml:medir",
  "objetos-da-frota.yml:objetos",
  "publicar-functions.yml:publicar",
];

function gatilhos(doc): string[] {
  const on = doc.on ?? doc[true];
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on;
  return Object.keys(on ?? {});
}

/** O `if` de job que só deixa rodar no push para a base. */
function soNoPushDaBase(se: unknown): boolean {
  if (typeof se !== "string") return false;
  const expr = se.replace(/^\$\{\{\s*|\s*\}\}$/g, "");
  return (
    !expr.includes("||") &&
    !/\bnot\b|!\s*\(/.test(expr) &&
    expr.includes("github.event_name == 'push'") &&
    expr.includes(`github.ref == 'refs/heads/${BASE}'`)
  );
}

const MSG_COFRE =
  "::error::cofre-das-lojas sem configuração (ver docs/runbooks/org-central-supabase.md, Cofre das lojas)";

/** O 1º passo do job é a trava do cofre, sem atalho que a pule. */
function passoDoCofreValido(passo): boolean {
  if (passo === null || typeof passo !== "object") return false;
  const env = passo.env ?? {};
  return (
    passo.id === "cofre" &&
    passo.uses === undefined &&
    passo.if === undefined &&
    passo["continue-on-error"] === undefined &&
    passo.shell === undefined &&
    Object.keys(env).length === 1 &&
    env.COFRE === "${{ vars.COFRE_DAS_LOJAS }}" &&
    typeof passo.run === "string" &&
    !passo.run.includes("${{") &&
    passo.run.includes('[ "$COFRE" != "1" ]') &&
    passo.run.includes("exit 1") &&
    passo.run.includes(MSG_COFRE)
  );
}

/** As violações de UM workflow já lido (nome só para a mensagem). */
function violacoes(nome: string, doc): { jobs: string[]; erros: string[] } {
  const erros: string[] = [];
  const jobs: string[] = [];
  if (RE_SEGREDO.test(JSON.stringify(doc.env ?? {})))
    erros.push(`${nome}: env de topo cita o segredo de conta Supabase`);
  const comPr = gatilhos(doc).some((g) => g.startsWith("pull_request"));
  for (const [id, job] of Object.entries(doc.jobs ?? {}) as any) {
    if (!RE_SEGREDO.test(JSON.stringify(job))) continue;
    jobs.push(`${nome}:${id}`);
    const env = job.environment;
    const noCofre =
      env !== null &&
      typeof env === "object" &&
      env.name === COFRE &&
      env.deployment === false &&
      Object.keys(env).length === 2;
    if (!noCofre)
      erros.push(
        `${nome}:${id}: lê o segredo sem environment { name: ${COFRE}, deployment: false } (tem ${JSON.stringify(env)})`,
      );
    if (comPr && !soNoPushDaBase(job.if))
      erros.push(
        `${nome}:${id}: workflow com pull_request, e o job com o segredo não se restringe ao push da base (if: ${JSON.stringify(job.if)})`,
      );
    if (CHECKS_EXIGIDOS.includes(job.name))
      erros.push(`${nome}:${id}: é check exigido pelo ruleset (${job.name})`);
    if (!passoDoCofreValido(job.steps?.[0]))
      erros.push(
        `${nome}:${id}: o 1º passo não é a trava do cofre (id: cofre, COFRE_DAS_LOJAS == "1")`,
      );
  }
  return { jobs, erros };
}

function lerTodos(): Array<[string, any]> {
  return [...Deno.readDirSync(DIR)]
    .map((e) => e.name)
    .filter((n) => n.endsWith(".yml") || n.endsWith(".yaml"))
    .sort()
    .map((n) => [n, parse(Deno.readTextFileSync(join(DIR, n)))]);
}

Deno.test("cofre: todo job que lê o segredo de conta Supabase declara o environment cofre-das-lojas; no ci.yml só no push da base", () => {
  const todosJobs: string[] = [];
  const todosErros: string[] = [];
  for (const [nome, doc] of lerTodos()) {
    const { jobs, erros } = violacoes(nome, doc);
    todosJobs.push(...jobs);
    todosErros.push(...erros);
  }
  for (const j of JOBS_CONHECIDOS)
    assert(todosJobs.includes(j), `job conhecido sumiu da varredura: ${j}`);
  assertEquals(todosErros, []);
});

Deno.test("cofre: o job do ci.yml mantém id e nome (não é check exigido) e o segredo só entra no passo do detector", () => {
  const doc = parse(Deno.readTextFileSync(join(DIR, "ci.yml")));
  const job = doc.jobs.objetos;
  assertEquals(job.name, "Código x banco (objetos usados)");
  assert(soNoPushDaBase(job.if), `if do job: ${job.if}`);
  const nomes = Object.values(doc.jobs).map((j: any) => j.name);
  for (const exigido of CHECKS_EXIGIDOS.filter((c) => !c.includes("shard")))
    assert(
      nomes.includes(exigido),
      `check exigido sumiu do ci.yml: ${exigido}`,
    );
  assert(nomes.includes("Testes front (shard ${{ matrix.shard }}/2)"));
  const comSegredo = job.steps.filter((p) =>
    RE_SEGREDO.test(JSON.stringify(p)),
  );
  assertEquals(comSegredo.length, 1, "um passo só com o segredo");
});

// ---------- controles vermelhos (YAML em memória) ----------

/** O passo do cofre como nos workflows reais (recuo de passo de job). */
const PASSO_COFRE = `      - name: Confere o cofre das lojas
        id: cofre
        env:
          COFRE: \${{ vars.COFRE_DAS_LOJAS }}
        run: |
          if [ "$COFRE" != "1" ]; then
            echo "${MSG_COFRE}"
            exit 1
          fi
`;

const JOB_DISPATCH = (extra: string, cofre = PASSO_COFRE) => `
on:
  workflow_dispatch:
jobs:
  medir:
    runs-on: ubuntu-latest
${extra}    steps:
${cofre}      - run: echo oi
        env:
          SUPABASE_ACCESS_TOKEN_LOJAS: \${{ secrets.SUPABASE_ACCESS_TOKEN_LOJAS }}
`;

const AMBIENTE = `    environment:
      name: ${COFRE}
      deployment: false
`;

Deno.test("controle: o mesmo job COM o environment passa (o verificador não reprova tudo)", () => {
  assertEquals(violacoes("x.yml", parse(JOB_DISPATCH(AMBIENTE))).erros, []);
});

Deno.test("controle vermelho: job de dispatch sem environment reprova", () => {
  const { jobs, erros } = violacoes("x.yml", parse(JOB_DISPATCH("")));
  assertEquals(jobs, ["x.yml:medir"]);
  assertEquals(erros.length, 1);
  assert(erros[0].includes("sem environment"));
});

Deno.test("controle vermelho: environment com outro nome, string solta ou sem deployment:false reprova", () => {
  for (const extra of [
    "    environment: producao\n",
    `    environment: ${COFRE}\n`,
    `    environment:\n      name: ${COFRE}\n`,
    "    environment:\n      name: outro\n      deployment: false\n",
  ]) {
    const { erros } = violacoes("x.yml", parse(JOB_DISPATCH(extra)));
    assertEquals(erros.length, 1, extra);
  }
});

Deno.test("controle vermelho: env de topo com o segredo reprova", () => {
  const yaml = `
on: workflow_dispatch
env:
  T: \${{ secrets.SUPABASE_ACCESS_TOKEN }}
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - run: echo
`;
  const { erros } = violacoes("x.yml", parse(yaml));
  assertEquals(erros.length, 1);
  assert(erros[0].includes("env de topo"));
});

const JOB_PR = (se: string) => `
on:
  pull_request:
  push:
    branches: [${BASE}]
jobs:
  objetos:
    name: Código x banco (objetos usados)
${se}    runs-on: ubuntu-latest
${AMBIENTE}    steps:
${PASSO_COFRE}      - run: node x.mjs
        env:
          SUPABASE_ACCESS_TOKEN: \${{ secrets.SUPABASE_ACCESS_TOKEN_IKCOUS }}
`;

Deno.test("controle: job de PR restrito ao push da base passa", () => {
  const se = `    if: github.event_name == 'push' && github.ref == 'refs/heads/${BASE}'\n`;
  assertEquals(violacoes("ci.yml", parse(JOB_PR(se))).erros, []);
});

Deno.test("controle vermelho: job com o segredo em workflow de pull_request sem a restrição ao push reprova", () => {
  for (const se of [
    "",
    "    if: github.event_name == 'push'\n",
    `    if: github.ref == 'refs/heads/${BASE}'\n`,
    `    if: github.event_name == 'push' && github.ref == 'refs/heads/${BASE}' || github.event_name == 'pull_request'\n`,
    `    if: \${{ !(github.event_name == 'push' && github.ref == 'refs/heads/${BASE}') }}\n`,
  ]) {
    const { erros } = violacoes("ci.yml", parse(JOB_PR(se)));
    assertEquals(erros.length, 1, se);
    assert(erros[0].includes("pull_request"), erros[0]);
  }
});

Deno.test("controle vermelho: job com o segredo que é check exigido reprova", () => {
  const yaml = JOB_DISPATCH(AMBIENTE).replace(
    "    runs-on:",
    "    name: Tipos\n    runs-on:",
  );
  const { erros } = violacoes("x.yml", parse(yaml));
  assertEquals(erros.length, 1);
  assert(erros[0].includes("check exigido"));
});

Deno.test("controle vermelho: job sem a trava do cofre, ou com a trava fora do 1º passo, reprova", () => {
  const semTrava = violacoes("x.yml", parse(JOB_DISPATCH(AMBIENTE, ""))).erros;
  assertEquals(semTrava.length, 1);
  assert(semTrava[0].includes("trava do cofre"), semTrava[0]);
  // a trava existe, mas DEPOIS do passo que lê o segredo
  const foraDoPrimeiro = JOB_DISPATCH(AMBIENTE, "") + PASSO_COFRE;
  assertEquals(parse(foraDoPrimeiro).jobs.medir.steps.length, 2);
  assertEquals(violacoes("x.yml", parse(foraDoPrimeiro)).erros.length, 1);
});

Deno.test("controle vermelho: trava do cofre com atalho (if, continue-on-error, ${{ }} no script, outra variável, sem exit) reprova", () => {
  const mutantes = [
    PASSO_COFRE.replace("id: cofre\n", "id: cofre\n        if: false\n"),
    PASSO_COFRE.replace(
      "id: cofre\n",
      "id: cofre\n        continue-on-error: true\n",
    ),
    PASSO_COFRE.replace('"$COFRE"', '"${{ vars.COFRE_DAS_LOJAS }}"'),
    PASSO_COFRE.replace("vars.COFRE_DAS_LOJAS", "vars.OUTRA"),
    PASSO_COFRE.replace("            exit 1\n", ""),
    PASSO_COFRE.replace("id: cofre", "id: outro"),
  ];
  for (const m of mutantes) {
    assert(m !== PASSO_COFRE, "o mutante tem de mudar o passo");
    const { erros } = violacoes("x.yml", parse(JOB_DISPATCH(AMBIENTE, m)));
    assertEquals(erros.length, 1, m);
  }
});

/** Roda o script do passo como o runner roda (bash), só com COFRE no env. */
async function rodarTrava(script: string, cofre: string | undefined) {
  const env: Record<string, string> = { PATH: Deno.env.get("PATH") ?? "" };
  if (cofre !== undefined) env.COFRE = cofre;
  const r = await new Deno.Command("bash", {
    args: ["-c", script],
    env,
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const dec = new TextDecoder();
  return { codigo: r.code, saida: dec.decode(r.stdout) + dec.decode(r.stderr) };
}

Deno.test("cofre: a trava REAL dos 14 jobs é a mesma e só passa com COFRE_DAS_LOJAS exatamente 1", async () => {
  const scripts = new Set<string>();
  for (const [nome, doc] of lerTodos())
    for (const [id, job] of Object.entries(doc.jobs ?? {}) as any)
      if (RE_SEGREDO.test(JSON.stringify(job))) {
        assert(passoDoCofreValido(job.steps[0]), `${nome}:${id}`);
        scripts.add(job.steps[0].run);
      }
  assertEquals(scripts.size, 1, "um texto só de trava em todos os jobs");
  const [script] = [...scripts];
  const ok = await rodarTrava(script, "1");
  assertEquals(ok.codigo, 0, ok.saida);
  assert(!ok.saida.includes("::error::"));
  // ausente (environment criado sozinho, vazio), vazio, e valores quase certos
  for (const ruim of [undefined, "", "0", "true", " 1", "1 ", "11"]) {
    const r = await rodarTrava(script, ruim);
    assertEquals(r.codigo, 1, `COFRE=${JSON.stringify(ruim)}`);
    assert(r.saida.includes(MSG_COFRE), r.saida);
  }
});
