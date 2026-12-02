// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-unsafe-regex -- teste: as chaves vêm de nomes de variável do próprio workflow versionado e a regex só valida o `runs-on` dele */
/**
 * O INTERRUPTOR DE RUNNER (01/12/2026) — a parte pesada do CI pode rodar em
 * máquinas da Ubicloud (~1/5 do preço por minuto do GitHub) trocando UMA
 * variável do repositório, sem mexer em código.
 *
 *   runs-on: ${{ vars.CI_RUNNER || 'ubuntu-latest' }}
 *
 * COMO O DONO LIGA E DESLIGA (Settings > Secrets and variables > Actions >
 * aba Variables > "New repository variable"):
 *   - variável `CI_RUNNER` NÃO existe (ou vazia) -> `ubuntu-latest`, o runner
 *     do GitHub, IDÊNTICO ao de antes deste interruptor. É o estado de hoje.
 *   - `CI_RUNNER = ubicloud-standard-2` (ou `-4`, `-8`...) -> Ubicloud.
 *   - voltar ao GitHub = apagar a variável (ou trocar o valor para
 *     `ubuntu-latest`). Efeito na rodada seguinte; nada para reverter no código.
 *   - `CI_RUNNER = ubicloud-standard-2-ubuntu-2604` -> Ubicloud NO MESMO Ubuntu
 *     do `ubuntu-latest` de hoje (26.04). Sem sufixo, o rótulo da Ubicloud é
 *     Ubuntu 24.04: trocaria de fornecedor E de sistema. Sufixos oficiais:
 *     `-ubuntu-2204`, `-ubuntu-2404`, `-ubuntu-2604`, e mais nada.
 * Só `ubuntu-latest` e `ubicloud-standard-N` (com o sufixo de sistema OPCIONAL
 * acima) são valores aceitos (RUNNER_ACEITO abaixo). Valor fora disso é erro de
 * digitação: o job ficaria esperando um runner que não existe, então a regra
 * está escrita aqui, não só na cabeça.
 *
 * O QUE ESTES TESTES FECHAM
 *   (a) todo job SEM segredo dos cinco workflows de CI pesado usa o interruptor;
 *   (b) job que usa segredo, ambiente protegido ou GITHUB_TOKEN com escrita
 *       NUNCA usa — fica no GitHub, com o segredo dentro da casa (hoje: o job
 *       `objetos` do ci.yml; publicação, frota e cofre estão em outros
 *       workflows e também não usam);
 *   (c) variável ausente ou vazia cai em `ubuntu-latest` (o GitHub devolve
 *       string vazia para variável que não existe, e `||` troca vazio pelo
 *       padrão); e o padrão é o runner de hoje, não outro.
 *   (d) UMA exceção de forma: o job de testes de tela (`ci.yml:test-front`)
 *       lê `vars.CI_RUNNER_FRONT || vars.CI_RUNNER || 'ubuntu-latest'`, para o
 *       dono dar runner de 4 vCPU só a ele (o mais pesado do CI) sem PR. A
 *       variável específica vem primeiro e, vazia, cai no interruptor geral.
 *
 * O detector de "usa segredo" é testado com jobs de mentira para provar que
 * ele enxerga cada sinal — sem isso o (b) passaria vazio se ele cegasse.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const PASTA = new URL("../.github/workflows/", import.meta.url);

const ler = (nome: string) =>
  parse(Deno.readTextFileSync(new URL(nome, PASTA)));

/** Os cinco workflows de CI pesado, os únicos onde o interruptor existe. */
const ALVOS = [
  "ci.yml",
  "e2e-jornadas.yml",
  "pwa-ci.yml",
  "rpc-ci.yml",
  "db-ci.yml",
];

const VARIAVEL = "CI_RUNNER";
const PADRAO = "ubuntu-latest";
const INTERRUPTOR = `\${{ vars.${VARIAVEL} || '${PADRAO}' }}`;

/** O único job com variável própria antes do interruptor geral. */
const VARIAVEL_FRONT = "CI_RUNNER_FRONT";
const INTERRUPTOR_FRONT = `\${{ vars.${VARIAVEL_FRONT} || vars.${VARIAVEL} || '${PADRAO}' }}`;
const JOB_DO_FRONT = "ci.yml:test-front";

/** Só estes rótulos são valores legítimos de CI_RUNNER. */
const RUNNER_ACEITO =
  /^(ubuntu-latest|ubicloud-standard-\d+(-ubuntu-(2204|2404|2604))?)$/;

/**
 * Resolve o `runs-on` como o GitHub resolve: lê `vars.X || 'padrao'` (ou, no
 * job de tela, `vars.F || vars.X || 'padrao'`), com variável inexistente
 * valendo string vazia. Recusa qualquer outra forma.
 */
function resolverRunner(runsOn: unknown, vars: Record<string, string>) {
  const m = String(runsOn).match(
    /^\$\{\{\s*((?:vars\.[A-Z_]+\s*\|\|\s*)+)'([^']+)'\s*\}\}$/,
  );
  assert(m, `runs-on fora da forma do interruptor: ${runsOn}`);
  const nomes = [...m[1].matchAll(/vars\.([A-Z_]+)/g)].map((x) => x[1]);
  assertEquals(
    nomes[nomes.length - 1],
    VARIAVEL,
    "o interruptor geral é sempre a última variável antes do padrão",
  );
  for (const nome of nomes.slice(0, -1))
    assertEquals(nome, VARIAVEL_FRONT, "variável extra fora do desenho");
  for (const nome of nomes) if (vars[nome]) return vars[nome];
  return m[2];
}

const usaInterruptor = (runsOn: unknown) =>
  /\bvars\.CI_RUNNER\b/.test(String(runsOn));

/**
 * Por que este job NÃO pode sair do GitHub. Lista vazia = job sem segredo.
 * `wf` entra por causa de `permissions:` do workflow, herdado pelo job que não
 * declara as suas.
 */
function motivosDeSegredo(wf: any, job: any): string[] {
  const motivos: string[] = [];
  const texto = JSON.stringify(job);
  if (/\bsecrets\s*[.[]/.test(texto)) motivos.push("secrets.*");
  if (job.secrets !== undefined) motivos.push("secrets: (workflow chamado)");
  if (job.environment !== undefined) motivos.push("environment:");
  if (/\bgithub\.token\b|GITHUB_TOKEN/.test(texto))
    motivos.push("GITHUB_TOKEN");
  const perms = job.permissions ?? wf.permissions;
  if (typeof perms === "string" && /write/.test(perms))
    motivos.push(`permissions: ${perms}`);
  if (perms && typeof perms === "object")
    for (const [k, v] of Object.entries(perms))
      if (v === "write") motivos.push(`permissions.${k}: write`);
  return motivos;
}

function todosOsJobs() {
  const achados: { arquivo: string; id: string; wf: any; job: any }[] = [];
  for (const e of Deno.readDirSync(PASTA)) {
    if (!e.isFile || !/\.ya?ml$/.test(e.name)) continue;
    const wf = ler(e.name);
    for (const [id, job] of Object.entries(wf.jobs ?? {}))
      achados.push({ arquivo: e.name, id, wf, job });
  }
  return achados;
}

Deno.test("detector de segredo: enxerga cada sinal e deixa o job limpo passar", () => {
  const limpo = { "runs-on": "x", steps: [{ run: "npm ci" }] };
  assertEquals(motivosDeSegredo({}, limpo), []);
  // O nome de um job ou de uma ferramenta com "secret" não é segredo.
  assertEquals(
    motivosDeSegredo(
      {},
      { steps: [{ name: "Varredura de segredo", run: "npm run secretlint" }] },
    ),
    [],
  );
  const comSegredo = {
    steps: [{ env: { T: "${{ secrets.SUPABASE_ACCESS_TOKEN_IKCOUS }}" } }],
  };
  assertEquals(motivosDeSegredo({}, comSegredo), ["secrets.*"]);
  assertEquals(
    motivosDeSegredo({}, { steps: [{ env: { T: "${{ secrets['X'] }}" } }] }),
    ["secrets.*"],
  );
  assertEquals(motivosDeSegredo({}, { secrets: "inherit" }), [
    "secrets: (workflow chamado)",
  ]);
  assertEquals(motivosDeSegredo({}, { environment: "producao" }), [
    "environment:",
  ]);
  assertEquals(
    motivosDeSegredo({}, { steps: [{ env: { T: "${{ github.token }}" } }] }),
    ["GITHUB_TOKEN"],
  );
  assertEquals(
    motivosDeSegredo({}, { steps: [{ env: { GITHUB_TOKEN: "x" } }] }),
    ["GITHUB_TOKEN"],
  );
  // Escrita herdada do workflow conta; leitura não.
  assertEquals(
    motivosDeSegredo({ permissions: { contents: "write" } }, limpo),
    ["permissions.contents: write"],
  );
  assertEquals(
    motivosDeSegredo({ permissions: { contents: "read" } }, limpo),
    [],
  );
  assertEquals(motivosDeSegredo({ permissions: "write-all" }, limpo), [
    "permissions: write-all",
  ]);
  // Job que declara as suas permissões substitui as do workflow.
  assertEquals(
    motivosDeSegredo(
      { permissions: { contents: "write" } },
      { permissions: { contents: "read" } },
    ),
    [],
  );
  assertEquals(motivosDeSegredo({}, { permissions: { "id-token": "write" } }), [
    "permissions.id-token: write",
  ]);
});

Deno.test("(a) todo job sem segredo dos 5 workflows pesados usa o interruptor", () => {
  let vistos = 0;
  for (const { arquivo, id, wf, job } of todosOsJobs()) {
    if (!ALVOS.includes(arquivo)) continue;
    if (motivosDeSegredo(wf, job).length > 0) continue;
    vistos++;
    assertEquals(
      job["runs-on"],
      `${arquivo}:${id}` === JOB_DO_FRONT ? INTERRUPTOR_FRONT : INTERRUPTOR,
      `${arquivo}: job ${id} sem segredo deve usar o interruptor`,
    );
  }
  // Não pode passar vazio: ci.yml tem 7 jobs sem segredo, e2e 1, pwa 1, rpc 2, db 1.
  assertEquals(vistos, 12);
});

Deno.test("(b) job com segredo, ambiente ou escrita NUNCA usa o interruptor", () => {
  const protegidos: string[] = [];
  for (const { arquivo, id, wf, job } of todosOsJobs()) {
    const motivos = motivosDeSegredo(wf, job);
    if (motivos.length === 0) continue;
    protegidos.push(`${arquivo}:${id}`);
    assert(
      !usaInterruptor(job["runs-on"]),
      `${arquivo}: job ${id} usa ${motivos.join(", ")} e não pode sair do GitHub`,
    );
    assertEquals(
      job["runs-on"],
      PADRAO,
      `${arquivo}: job ${id} com segredo fica em ${PADRAO}`,
    );
  }
  // O job que motivou a regra tem de estar entre os protegidos.
  assert(protegidos.includes("ci.yml:objetos"), protegidos.join(", "));
  // E nos 5 alvos ele é o ÚNICO: se outro job ganhar segredo, alguém decide.
  const nosAlvos = protegidos.filter((p) => ALVOS.includes(p.split(":")[0]));
  assertEquals(nosAlvos, ["ci.yml:objetos"]);
});

Deno.test("o interruptor só existe nos 5 workflows de CI pesado", () => {
  for (const { arquivo, id, job } of todosOsJobs()) {
    if (ALVOS.includes(arquivo)) continue;
    assert(
      !usaInterruptor(job["runs-on"]),
      `${arquivo}: job ${id} está fora do escopo do interruptor`,
    );
  }
  // Nenhum workflow lê a variável fora do `runs-on` (ex.: dentro de um passo).
  for (const e of Deno.readDirSync(PASTA)) {
    if (!e.isFile || !/\.ya?ml$/.test(e.name)) continue;
    const texto = Deno.readTextFileSync(new URL(e.name, PASTA))
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");
    // Por LINHA: o job de tela lê duas variáveis (a própria e a geral) no mesmo runs-on.
    const linhas = texto.split("\n");
    const usos = linhas.filter((l) => /vars\.CI_RUNNER/.test(l)).length;
    const emRunsOn = linhas.filter((l) =>
      /^\s*runs-on:\s*\$\{\{\s*vars\.CI_RUNNER/.test(l),
    ).length;
    assertEquals(usos, emRunsOn, `${e.name}: vars.CI_RUNNER fora do runs-on`);
  }
});

Deno.test("(c) variável ausente ou vazia cai no runner de hoje; Ubicloud só com rótulo válido", () => {
  const vistos = new Set<string>();
  for (const { arquivo, id, job } of todosOsJobs()) {
    if (!usaInterruptor(job["runs-on"])) continue;
    const onde = `${arquivo}:${id}`;
    // O estado de hoje: variável inexistente (o GitHub a lê como "").
    assertEquals(resolverRunner(job["runs-on"], {}), PADRAO, onde);
    assertEquals(
      resolverRunner(job["runs-on"], { CI_RUNNER: "" }),
      PADRAO,
      onde,
    );
    // O dono liga a Ubicloud.
    for (const rotulo of [
      "ubicloud-standard-2",
      "ubicloud-standard-4",
      "ubicloud-standard-2-ubuntu-2604",
    ]) {
      assert(RUNNER_ACEITO.test(rotulo), `${onde}: ${rotulo} deveria valer`);
      assertEquals(
        resolverRunner(job["runs-on"], { CI_RUNNER: rotulo }),
        rotulo,
        onde,
      );
    }
    // Só o job de tela tem a variável própria; ela vale primeiro, vazia não esconde a geral.
    if (onde === JOB_DO_FRONT) {
      const f = "ubicloud-standard-4-ubuntu-2604";
      assert(RUNNER_ACEITO.test(f), f);
      assertEquals(resolverRunner(job["runs-on"], { CI_RUNNER_FRONT: f }), f);
      assertEquals(
        resolverRunner(job["runs-on"], {
          CI_RUNNER_FRONT: f,
          CI_RUNNER: "ubicloud-standard-2-ubuntu-2604",
        }),
        f,
      );
      assertEquals(
        resolverRunner(job["runs-on"], {
          CI_RUNNER_FRONT: "",
          CI_RUNNER: "ubicloud-standard-2-ubuntu-2604",
        }),
        "ubicloud-standard-2-ubuntu-2604",
      );
    }
    // Voltar ao GitHub escrevendo a palavra também funciona.
    assertEquals(
      resolverRunner(job["runs-on"], { CI_RUNNER: PADRAO }),
      PADRAO,
      onde,
    );
    vistos.add(onde);
  }
  assertEquals(vistos.size, 12);
  assert(vistos.has(JOB_DO_FRONT), "o job de tela saiu do interruptor");
});

Deno.test("(d) só o job de tela tem variável própria de runner", () => {
  for (const { arquivo, id, job } of todosOsJobs()) {
    const onde = `${arquivo}:${id}`;
    if (onde === JOB_DO_FRONT) continue;
    assert(
      !String(job["runs-on"]).includes(VARIAVEL_FRONT),
      `${onde} lê ${VARIAVEL_FRONT}: só ${JOB_DO_FRONT} pode`,
    );
  }
  // O rótulo do 4 vCPU em Ubuntu 26.04 (docs da Ubicloud, 02/12/2026) é aceito.
  assert(RUNNER_ACEITO.test("ubicloud-standard-4-ubuntu-2604"));
});

Deno.test("rótulos aceitos: ubuntu-latest e ubicloud-standard-N[-ubuntu-AAMM], nada além", () => {
  for (const bom of [
    "ubuntu-latest",
    "ubicloud-standard-2",
    "ubicloud-standard-4",
    "ubicloud-standard-8",
    // Sufixo OPCIONAL do sistema: so trocar de fornecedor, sem trocar de Ubuntu.
    "ubicloud-standard-2-ubuntu-2204",
    "ubicloud-standard-2-ubuntu-2404",
    "ubicloud-standard-2-ubuntu-2604",
    "ubicloud-standard-4-ubuntu-2604",
    "ubicloud-standard-16-ubuntu-2404",
  ])
    assert(RUNNER_ACEITO.test(bom), bom);
  for (const ruim of [
    "",
    "self-hosted",
    "ubuntu-22.04",
    "ubuntu-latest ",
    "ubicloud-standard-",
    "ubicloud-standard-2-arm",
    "ubicloud-standard-x",
    "Ubicloud-standard-2",
    "windows-latest",
    // O sufixo do sistema e so um dos tres oficiais, e so depois do N.
    "ubicloud-standard-2-ubuntu-2504",
    "ubicloud-standard-2-ubuntu-2605",
    "ubicloud-standard-2-ubuntu-260",
    "ubicloud-standard-2-ubuntu-26044",
    "ubicloud-standard-2-ubuntu-",
    "ubicloud-standard-2-ubuntu",
    "ubicloud-standard-2-ubuntu-2604-arm",
    "ubicloud-standard-2-ubuntu-2604-ubuntu-2604",
    "ubicloud-standard-2-arm-ubuntu-2604",
    "ubicloud-standard-ubuntu-2604",
    "ubicloud-standard-2-Ubuntu-2604",
    "ubicloud-standard-2ubuntu-2604",
    "ubicloud-standard-2-ubuntu-2604 ",
    " ubicloud-standard-2",
    "ubuntu-latest-ubuntu-2604",
    "ubicloud-standard-2\nx",
    "ubicloud-standard-2-ubuntu-2604\n",
  ])
    assert(!RUNNER_ACEITO.test(ruim), `deveria recusar "${ruim}"`);
  // O padrão escrito nos workflows é um rótulo aceito.
  assert(RUNNER_ACEITO.test(PADRAO));
});
