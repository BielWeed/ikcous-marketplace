// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-require -- teste: as chaves vêm de constantes e de mapas fechados deste arquivo; o require é do arquivo fixo org-central.cjs. */
/**
 * O workflow `.github/workflows/frota.yml` (T7 do plano E2, 01/12/2026): roda o
 * job da frota num ÚNICO disparo por versão, percorrendo as lojas da org
 * central com o segredo da org (SUPABASE_ACCESS_TOKEN_LOJAS).
 *
 * O RISCO É SEGREDO + PERMISSÃO: este é o único workflow cujo job enxerga o token
 * de gestão de TODOS os bancos da org. O que estes testes medem, no texto do
 * YAML (lido e julgado por `verificarEstrutura`):
 *  - GATILHO: só `workflow_dispatch` (nenhum código de PR roda aqui com o
 *    segredo; nada de push, schedule, workflow_run, workflow_call);
 *  - SEGREDO: o ÚNICO segredo referenciado é o da org (`segredoDoGitHub` de
 *    org-central.json, que termina em `_LOJAS`); só em DOIS passos (a frota e a
 *    varredura), nunca em env de job/workflow, nunca em `with`/`run`; nada de
 *    `secrets: inherit`, de coleção de segredos nem de `secrets.GITHUB_TOKEN`;
 *  - RUNNER: `runs-on: ubuntu-latest` LITERAL, sem expressão e sem `vars.` em
 *    lugar nenhum (o segredo nunca fica atrás do interruptor do Ubicloud);
 *  - AMBIENTE: `environment: cofre-das-lojas` (o dono o cria; o teste só exige a
 *    referência, nunca que ele exista);
 *  - PERMISSÕES mínimas (contents/actions: read), timeout 330, concorrência
 *    `frota-das-lojas` SEM cancelar;
 *  - ações pinadas por SHA, checkout sem credencial gravada e com histórico (o
 *    job compara sha_anterior..sha), NENHUM npm/npx no job (o grafo do job só
 *    usa módulos node:);
 *  - ORDEM: o 1º passo valida as entradas SEM checkout e SEM segredo; a varredura
 *    de segredo vem antes do upload; o upload é `always()` MAS só sobe se a
 *    varredura passou; um job que termina sem artefato falha alto;
 *  - o nome do artefato é o de `nomeDoArtefato(sha, runId)` da restauração
 *    (T6i): `frota-<sha>-run<id>-t<tentativa>`.
 * E, RODADO em bash (`verificarComportamento`), o bloco do 1º passo: recusa cada
 * entrada fora da regra, com código 1, sem nunca ecoar o valor recebido.
 *
 * MUTANTES (a prova de que o teste enxerga o defeito): `verificarEstrutura` e
 * `verificarComportamento` são as MESMAS funções que julgam o arquivo de
 * verdade; o bloco "mutantes" planta cada defeito de volta num texto e exige
 * que a verificação fique VERMELHA NA GUARDA CERTA (cada recusa leva a chave
 * entre colchetes, e o mutante diz qual chave espera).
 */
import { createRequire } from "node:module";
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const WORKFLOW = join(RAIZ, ".github/workflows/frota.yml");
/** O script espera a variável que vem do cadastro da org central. */
const SEGREDO_DA_ORG = require(
  join(RAIZ, "scripts/frota/org-central.cjs"),
).carregarOrgCentral().segredoDoGitHub;
const SEGREDO_DO_COFRE = "SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS";

/** A base: o ramo em que a frota roda (RAMO_DA_FROTA de entradas.mjs, T6c). */
const BASE = "claude/app-major-upgrade-wmc8x2";
const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const SHA_ANTERIOR = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";
const MARCADOR = "MARCADOR-QUE-NUNCA-PODE-APARECER";

/**
 * A LISTA FECHADA do job (T7b): este é o único job do repositório que enxerga o token
 * de gestão de TODOS os bancos. Passo ou action a mais, mesmo pinado por SHA, é código
 * de terceiro (ou um empacotador da pasta de trabalho) rodando perto do segredo; então
 * a lista de passos e a de `uses` são EXATAS: mudar uma exige mudar este teste de
 * propósito. O SHA inteiro está na lista (não só o nome da action): um commit
 * "impostor" de um fork do mesmo repositório também tem 40 hex.
 */
const ACTIONS_PERMITIDAS = [
  "actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683",
  "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020",
  "supabase/setup-cli@689adcfb80d947100a1eab127289b97d1fb07b13",
  "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
];
/** Os passos, na ordem de hoje: `uses` sem o SHA, ou `run:` + id (ou o nome, sem id). */
const PASSOS_EXATOS = [
  "run:Confere as entradas antes de checkout e de segredos",
  "actions/checkout",
  "actions/setup-node",
  "supabase/setup-cli",
  "run:frota",
  "run:varredura",
  "actions/upload-artifact",
  "run:Falha se a frota terminou sem artefato",
];
/** A mesma versão FIXA do CLI do Supabase de publicar-functions.yml. */
const VERSAO_DO_CLI = "3.0.0";
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };

// ---------------------------------------------------------------- utilitários

/** O arquivo lido com quebras de linha LF (o Windows pode checar em CRLF). */
const FONTE_WORKFLOW = (): string =>
  Deno.readTextFileSync(WORKFLOW).replace(/\r\n/g, "\n");

/** O arquivo sem as linhas de comentário (o cabeçalho explica o que NÃO faz). */
function semComentariosYaml(yaml: string): string {
  return yaml
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
}

/** Recusa com a chave da guarda entre colchetes (o mutante confere a chave). */
function exigir(chave: string, condicao: unknown, mensagem: string) {
  if (!condicao) throw new Error(`[${chave}] ${mensagem}`);
}

function igual(chave: string, real: unknown, esperado: unknown, quem: string) {
  const a = JSON.stringify(real);
  const b = JSON.stringify(esperado);
  exigir(chave, a === b, `${quem}: veio ${a}, esperava ${b}`);
}

async function rodarBash(script: string, env: Record<string, string>) {
  const r = await new Deno.Command("bash", {
    args: ["-c", script],
    cwd: RAIZ,
    env,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const dec = new TextDecoder();
  return { codigo: r.code, saida: dec.decode(r.stdout) + dec.decode(r.stderr) };
}

/** O que o runner põe no ambiente do passo + os FROTA_* de um disparo certo. */
const ENV_VALIDA: Record<string, string> = {
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: `refs/heads/${BASE}`,
  GITHUB_SHA: SHA,
  FROTA_SHA: SHA,
  FROTA_SHA_ANTERIOR: SHA_ANTERIOR,
  FROTA_CANARIO_PROVA: "46715246494",
  FROTA_LOGIN_CONFERIDO: "nao",
  FROTA_RESOLUCOES: "[]",
  FROTA_EM_VOO: "5",
};

/** As funções que o Actions TEM (uma inventada só falha no GitHub, nunca aqui). */
const FUNCOES_DO_ACTIONS = new Set([
  "contains",
  "startsWith",
  "endsWith",
  "format",
  "join",
  "toJSON",
  "fromJSON",
  "hashFiles",
  "case",
  "success",
  "always",
  "cancelled",
  "failure",
]);

const ENV_DA_FROTA = [
  "FROTA_CANARIO_PROVA",
  "FROTA_EM_VOO",
  "FROTA_LOGIN_CONFERIDO",
  "FROTA_PASTA_DO_ARTEFATO",
  "FROTA_RESOLUCOES",
  "FROTA_SHA",
  "FROTA_SHA_ANTERIOR",
  "GH_TOKEN",
  "SUPABASE_ACCESS_TOKEN_LOJAS",
];

// ------------------------------------------- verificação da ESTRUTURA (texto)

/** Julga um texto de workflow (o real ou um mutante). Lança na 1ª violação. */
function verificarEstrutura(yamlCru: string) {
  const yaml = semComentariosYaml(yamlCru);
  const doc = parse(yamlCru);

  // GATILHO: SÓ workflow_dispatch
  const gatilhos = doc.on ?? doc[true];
  igual("GATILHO", Object.keys(gatilhos ?? {}), ["workflow_dispatch"], "on");
  for (const proibido of [
    "pull_request_target",
    "pull_request",
    "push:",
    "schedule",
    "workflow_run",
    "workflow_call",
    "issue_comment",
    "repository_dispatch",
  ]) {
    exigir(
      "GATILHO",
      !yaml.includes(proibido),
      `gatilho proibido: ${proibido}`,
    );
  }

  // ENTRADAS: as três da T7 (obrigatórias) + as três que o contrato da T6 pede
  const entradas = gatilhos.workflow_dispatch.inputs;
  igual(
    "ENTRADAS",
    Object.keys(entradas).sort(),
    [
      "canario_prova",
      "em_voo",
      "login_conferido",
      "resolucoes",
      "sha",
      "sha_anterior",
    ],
    "inputs",
  );
  for (const nome of ["sha", "sha_anterior", "canario_prova"]) {
    exigir("ENTRADAS", entradas[nome].required === true, `${nome} obrigatório`);
    exigir("ENTRADAS", entradas[nome].type === "string", `${nome} é texto`);
  }
  igual("ENTRADAS", entradas.login_conferido.options, ["nao", "sim"], "login");
  exigir("ENTRADAS", entradas.login_conferido.type === "choice", "choice");
  igual("ENTRADAS", entradas.login_conferido.default, "nao", "login padrão");
  exigir("ENTRADAS", entradas.resolucoes.type === "string", "resolucoes texto");
  igual("ENTRADAS", entradas.resolucoes.default, "[]", "resolucoes padrão");
  exigir("ENTRADAS", entradas.em_voo.type === "choice", "em_voo é escolha");
  igual(
    "ENTRADAS",
    entradas.em_voo.options,
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
    "em_voo opções",
  );
  igual(
    "ENTRADAS",
    entradas.em_voo.default,
    "10",
    "em_voo padrão (escala 300)",
  );

  // PERMISSÕES mínimas
  igual(
    "PERMISSOES",
    doc.permissions,
    { contents: "read", actions: "read" },
    "permissions",
  );
  // nenhuma escrita por job nem env global (o segredo nunca nasce em escopo largo)
  exigir("ENV_GLOBAL", doc.env === undefined, "env no escopo do workflow");
  exigir("ENV_GLOBAL", doc.defaults === undefined, "defaults no workflow");

  // CONCORRÊNCIA: um grupo só, NUNCA cancela o que está rodando
  igual(
    "CONCORRENCIA",
    doc.concurrency,
    { group: "frota-das-lojas", "cancel-in-progress": false },
    "concurrency",
  );

  // o único job, no runner hospedado LITERAL
  igual("JOB", Object.keys(doc.jobs), ["frota"], "jobs");
  const job = doc.jobs.frota;
  exigir(
    "RUNS_ON",
    job["runs-on"] === "ubuntu-latest",
    `runs-on precisa ser o texto ubuntu-latest, veio ${JSON.stringify(job["runs-on"])}`,
  );
  exigir("VARS", !/\bvars\./.test(yaml), "nenhuma expressão vars. no arquivo");
  exigir("TIMEOUT", job["timeout-minutes"] === 330, "timeout-minutes: 330");
  exigir(
    "ENVIRONMENT",
    job.environment === "cofre-das-lojas",
    `environment precisa ser cofre-das-lojas, veio ${JSON.stringify(job.environment)}`,
  );
  // O comentário não pode prometer proteção que o GitHub não dá: se o environment
  // citado não existe, o GitHub o CRIA sem nenhuma regra (o job começa, com o segredo
  // do repositório e sem restrição de ramo).
  exigir(
    "ENVIRONMENT_COMENTARIO",
    !/environment[^.]*(nem come[cç]a|n[aã]o (come[cç]a|inicia|roda))/i.test(
      yamlCru
        .split("\n")
        .filter((l) => /^\s*#/.test(l))
        .map((l) => l.replace(/^\s*#\s?/, ""))
        .join(" "),
    ),
    "o comentário afirma que o job não começa sem o environment (o GitHub cria um sem proteção)",
  );
  exigir("ENV_GLOBAL", job.env === undefined, "env no escopo do job");
  exigir(
    "JOB",
    job.if === undefined,
    "job condicional (falha seria silenciosa)",
  );
  exigir(
    "JOB",
    job.container === undefined && job.services === undefined,
    "container/services",
  );
  exigir("JOB", job.strategy === undefined, "matriz/estratégia no job");
  exigir("CONTINUE", !yaml.includes("continue-on-error"), "continue-on-error");

  // SEGREDO: nada de herdar, de coleção; o único nome é o da org
  exigir(
    "SECRETS_INHERIT",
    !/^\s*secrets\s*:/m.test(yaml) && !/inherit/.test(yaml),
    "secrets: inherit",
  );
  exigir(
    "SECRETS_INHERIT",
    !/toJSON\(secrets\)|secrets\[|secrets\s*\}\}/.test(yaml),
    "coleção de segredos",
  );
  const nomesDeSegredo = [...yaml.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map(
    (m) => m[1],
  );
  igual(
    "SEGREDO_UNICO",
    [...new Set(nomesDeSegredo)],
    [SEGREDO_DO_COFRE],
    "segredos referenciados (só a entrada exclusiva do cofre)",
  );

  const passos = job.steps;
  exigir("ORDEM", Array.isArray(passos) && passos.length >= 6, "passos");
  const idDe = (id: string) => passos.findIndex((p) => p.id === id);
  // só o JOB tem timeout (330); um teto menor num passo cortaria a frota no meio
  for (const p of passos) {
    exigir(
      "TIMEOUT",
      p["timeout-minutes"] === undefined,
      `timeout-minutes no passo ${p.name ?? p.uses}: só o job tem teto`,
    );
  }

  // ORDEM: o 1º passo valida SEM checkout e SEM segredo
  const primeiro = passos[0];
  exigir(
    "PRIMEIRO_PASSO",
    primeiro.run && !primeiro.uses,
    "o 1º passo é a validação das entradas, em bash, sem ação de terceiro",
  );
  igual(
    "PRIMEIRO_PASSO",
    Object.keys(primeiro.env ?? {}).sort(),
    [
      "FROTA_CANARIO_PROVA",
      "FROTA_EM_VOO",
      "FROTA_LOGIN_CONFERIDO",
      "FROTA_RESOLUCOES",
      "FROTA_SHA",
      "FROTA_SHA_ANTERIOR",
    ],
    "env do 1º passo",
  );
  exigir(
    "PRIMEIRO_PASSO",
    !JSON.stringify(primeiro).includes("secrets."),
    "o 1º passo não vê segredo",
  );
  exigir(
    "PRIMEIRO_PASSO",
    !/curl|wget|\bgh\b|\bnode\b|supabase/.test(primeiro.run),
    "o 1º passo não toca rede nem programa",
  );

  // PIN: toda ação por SHA de commit (40 hex), com o comentário da versão
  for (const p of passos.filter((x) => x.uses)) {
    exigir(
      "PIN",
      /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(p.uses),
      `ação sem pin por SHA: ${p.uses}`,
    );
  }
  exigir(
    "PIN",
    !/uses:\s*\S+@(?![0-9a-f]{40}\b)\S+/.test(yaml),
    "alguma ação pinada por tag ou ramo",
  );

  // CLI DO SUPABASE: a versão FIXA de publicar-functions.yml (nunca `latest`)
  const cli = passos.find((p) =>
    String(p.uses ?? "").startsWith("supabase/setup-cli@"),
  );
  exigir("CLI_VERSAO", cli !== undefined, "o passo do setup-cli sumiu");
  igual(
    "CLI_VERSAO",
    cli.with,
    { version: VERSAO_DO_CLI },
    "setup-cli: só a versão, fixa",
  );

  // CHECKOUT: depois da validação, sem credencial gravada, com histórico
  const iCheckout = passos.findIndex((p) =>
    String(p.uses ?? "").startsWith("actions/checkout@"),
  );
  exigir("CHECKOUT", iCheckout > 0, "o checkout vem depois da validação");
  const checkout = passos[iCheckout];
  exigir(
    "CHECKOUT",
    checkout.with?.["persist-credentials"] === false,
    "persist-credentials: false",
  );
  exigir(
    "CHECKOUT",
    checkout.with?.["fetch-depth"] === 0,
    "fetch-depth: 0 (o job compara sha_anterior..sha)",
  );
  exigir(
    "CHECKOUT",
    checkout.with?.ref === "${{ github.sha }}",
    "checkout no SHA do run",
  );

  // NPM: nada de instalador de pacote (o grafo do job só usa módulos node:)
  for (const p of passos) {
    exigir(
      "NPM",
      !/\b(npm|npx|pnpm|yarn|bun|corepack)\b/.test(String(p.run ?? "")),
      `gerenciador de pacote no passo ${p.name}`,
    );
  }
  exigir(
    "NPM",
    !yaml.includes("actions/cache") && !/^\s*cache\s*:/m.test(yaml),
    "cache de dependência (não há dependência)",
  );

  // RUN_INTERPOLADO: nenhuma entrada dentro de `run:` (injeção de comando)
  for (const p of passos) {
    exigir(
      "RUN_INTERPOLADO",
      !String(p.run ?? "").includes("${{"),
      `\${{ }} dentro de run: ${p.name}`,
    );
  }

  // só funções que o Actions TEM
  for (const [, expressao] of yaml.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
    for (const [, nome] of expressao.matchAll(
      /([A-Za-z_][A-Za-z0-9_]*)\s*\(/g,
    )) {
      exigir(
        "FUNCAO",
        FUNCOES_DO_ACTIONS.has(nome),
        `função inexistente no Actions: ${nome}()`,
      );
    }
  }

  // O PASSO DA FROTA: o único que roda o programa, com o segredo da org
  const iFrota = idDe("frota");
  exigir(
    "FROTA_PASSO",
    iFrota > iCheckout,
    "o passo da frota vem depois do checkout",
  );
  const frota = passos[iFrota];
  exigir(
    "FROTA_PASSO",
    frota.run === "node scripts/frota/frota-no-job.mjs",
    `o passo da frota roda só o programa, veio ${JSON.stringify(frota.run)}`,
  );
  igual(
    "FROTA_PASSO",
    Object.keys(frota.env ?? {}).sort(),
    ENV_DA_FROTA,
    "env da frota",
  );
  for (const [nome, valor] of [
    ["FROTA_SHA", "${{ inputs.sha }}"],
    ["FROTA_SHA_ANTERIOR", "${{ inputs.sha_anterior }}"],
    ["FROTA_CANARIO_PROVA", "${{ inputs.canario_prova }}"],
    ["FROTA_LOGIN_CONFERIDO", "${{ inputs.login_conferido }}"],
    ["FROTA_RESOLUCOES", "${{ inputs.resolucoes }}"],
    ["FROTA_EM_VOO", "${{ inputs.em_voo }}"],
    ["GH_TOKEN", "${{ github.token }}"],
    [SEGREDO_DA_ORG, `\${{ secrets.${SEGREDO_DO_COFRE} }}`],
  ]) {
    igual("FROTA_PASSO", frota.env[nome], valor, `env ${nome}`);
  }
  const pastaDoArtefato = frota.env.FROTA_PASTA_DO_ARTEFATO;
  igual(
    "FROTA_PASSO",
    pastaDoArtefato,
    "${{ runner.temp }}/frota-artefato",
    "pasta SÓ DO ARTEFATO",
  );
  exigir(
    "FROTA_PASSO",
    frota.if === undefined,
    "o passo da frota não é condicional",
  );

  // SEGREDO: só nestes DOIS passos (a frota e a varredura), só em env:
  const comSegredo = passos
    .filter((p) => JSON.stringify(p).includes("secrets."))
    .map((p) => p.id);
  igual(
    "SEGREDO_ESCOPO",
    comSegredo,
    ["frota", "varredura"],
    "passos com segredo",
  );
  for (const p of passos.filter((x) =>
    JSON.stringify(x).includes("secrets."),
  )) {
    exigir(
      "SEGREDO_ESCOPO",
      !JSON.stringify({ ...p, env: undefined }).includes("secrets."),
      `segredo fora de env: no passo ${p.id}`,
    );
  }

  // A VARREDURA: depois da frota, mesmo se ela falhar; só ela libera o upload
  const iVarredura = idDe("varredura");
  exigir("VARREDURA", iVarredura > iFrota, "a varredura vem depois da frota");
  const varredura = passos[iVarredura];
  exigir(
    "VARREDURA",
    String(varredura.if ?? "").includes("always()"),
    "a varredura roda mesmo se a frota falhar",
  );
  exigir(
    "VARREDURA",
    String(varredura.run ?? "").includes(
      'node scripts/frota/frota-no-job.mjs --varrer "$FROTA_PASTA_DO_ARTEFATO"',
    ),
    "a varredura chama o modo --varrer na pasta do artefato",
  );
  igual(
    "VARREDURA",
    Object.keys(varredura.env ?? {}).sort(),
    ["FROTA_PASTA_DO_ARTEFATO", "GH_TOKEN", "SUPABASE_ACCESS_TOKEN_LOJAS"],
    "env da varredura",
  );
  igual(
    "VARREDURA",
    varredura.env.FROTA_PASTA_DO_ARTEFATO,
    pastaDoArtefato,
    "pasta",
  );
  igual(
    "VARREDURA",
    varredura.env[SEGREDO_DA_ORG],
    `\${{ secrets.${SEGREDO_DO_COFRE} }}`,
    "a varredura recebe o valor do cofre na variável da org",
  );
  // "subir=sim" só DEPOIS do node (a linha vem depois de `--varrer` no script)
  const scriptVarredura = String(varredura.run ?? "");
  const iVarrer = scriptVarredura.indexOf("--varrer");
  const iSubir = scriptVarredura.indexOf("subir=sim");
  exigir(
    "VARREDURA",
    iVarrer >= 0 && iSubir > iVarrer && /set -e/.test(scriptVarredura),
    "subir=sim só depois da varredura limpa, com set -e",
  );

  // O UPLOAD: always() (sobe o diário mesmo com a frota vermelha), mas SÓ com a
  // varredura limpa; pinado; nome da restauração; falha alto; retenção curta
  const iUpload = passos.findIndex((p) =>
    String(p.uses ?? "").startsWith("actions/upload-artifact@"),
  );
  exigir("UPLOAD", iUpload > iVarredura, "o upload vem depois da varredura");
  const upload = passos[iUpload];
  exigir(
    "ALWAYS",
    String(upload.if ?? "").includes("always()"),
    "upload com always()",
  );
  exigir(
    "UPLOAD_PORTAO",
    String(upload.if ?? "").includes("steps.varredura.outputs.subir == 'sim'"),
    "o upload só sobe se a varredura liberou (achou segredo = não sobe)",
  );
  exigir(
    "UPLOAD",
    upload.with?.name ===
      "frota-${{ github.sha }}-run${{ github.run_id }}-t${{ github.run_attempt }}",
    `nome do artefato fora do padrão de nomeDoArtefato, veio ${JSON.stringify(upload.with?.name)}`,
  );
  igual(
    "UPLOAD",
    upload.with?.path,
    "${{ runner.temp }}/frota-artefato",
    "path do artefato é a pasta SÓ DO ARTEFATO",
  );
  igual("UPLOAD", upload.with?.path, pastaDoArtefato, "path = pasta do passo");
  igual(
    "UPLOAD",
    upload.with?.["if-no-files-found"],
    "error",
    "upload sem arquivo falha alto",
  );
  const retencao = upload.with?.["retention-days"];
  exigir(
    "UPLOAD",
    Number.isInteger(retencao) && retencao >= 1 && retencao <= 14,
    `retenção curta (1 a 14 dias), veio ${retencao}`,
  );
  exigir(
    "UPLOAD",
    upload.with?.overwrite === undefined &&
      upload.with?.["include-hidden-files"] === undefined,
    "sem overwrite nem arquivos ocultos",
  );
  igual(
    "UPLOAD",
    Object.keys(upload.with ?? {}).sort(),
    ["if-no-files-found", "name", "path", "retention-days"],
    "chaves do upload",
  );
  exigir("UPLOAD", upload.env === undefined, "o upload não recebe env");

  // a GUARDA FINAL: frota verde sem artefato subido = falha alto
  const guarda = passos[passos.length - 1];
  exigir(
    "GUARDA",
    iUpload < passos.length - 1,
    "a guarda vem depois do upload",
  );
  exigir(
    "GUARDA",
    String(guarda.if ?? "").includes("always()") &&
      String(guarda.if ?? "").includes("steps.frota.outcome == 'success'") &&
      String(guarda.if ?? "").includes(
        "steps.varredura.outputs.subir != 'sim'",
      ),
    "a guarda roda com always() quando a frota passou e o artefato não subiu",
  );
  exigir("GUARDA", /exit 1/.test(String(guarda.run ?? "")), "a guarda reprova");

  // REFERÊNCIAS: todo `steps.<id>` aponta para um passo que vem ANTES
  passos.forEach((p, i) => {
    const texto = JSON.stringify({ if: p.if, env: p.env, with: p.with });
    for (const [, id] of texto.matchAll(/steps\.([A-Za-z0-9_-]+)\./g)) {
      exigir(
        "REFERENCIA",
        idDe(id) >= 0 && idDe(id) < i,
        `o passo ${p.name} cita steps.${id}, que não vem antes`,
      );
    }
  });

  // o NOME do artefato, renderizado, é o de nomeDoArtefato (restauracao.mjs, T6i)
  const renderizar = (t: string, tentativa: string) =>
    t
      .replace("${{ github.sha }}", SHA)
      .replace("${{ github.run_id }}", "46715246494")
      .replace("${{ github.run_attempt }}", tentativa);
  igual(
    "ARTEFATO_NOME",
    renderizar(upload.with.name, "1"),
    `frota-${SHA}-run46715246494-t1`,
    "nome da tentativa 1 (a única que sobe)",
  );
  exigir(
    "ARTEFATO_NOME",
    !renderizar(upload.with.name, "1").includes("${{"),
    "expressão sobrando no nome",
  );

  // LISTA FECHADA (por último, para os defeitos específicos cairem na guarda deles):
  // só as 4 actions auditadas, cada uma no SHA auditado, e SÓ estes passos, nesta ordem
  for (const p of passos.filter((x) => x.uses)) {
    exigir(
      "USES",
      ACTIONS_PERMITIDAS.includes(p.uses),
      `action fora da lista fechada: ${p.uses}`,
    );
  }
  igual(
    "PASSOS",
    passos.map((p) =>
      p.uses ? String(p.uses).split("@")[0] : `run:${p.id ?? p.name}`,
    ),
    PASSOS_EXATOS,
    "lista de passos do job (exata, na ordem)",
  );
}

// ---------------------------------- verificação do COMPORTAMENTO (bash rodado)

/** Roda o bloco do 1º passo, com a entrada certa trocada num campo. */
function validar(run: string, troca: Record<string, string> = {}) {
  return rodarBash(run, {
    PATH: Deno.env.get("PATH") ?? "",
    ...ENV_VALIDA,
    ...troca,
  });
}

/** Cada entrada fora da regra é recusada (código 1) sem ecoar o valor. */
async function verificarComportamento(yamlCru: string) {
  const doc = parse(yamlCru);
  const run = doc.jobs.frota.steps[0].run;
  assert(typeof run === "string", "[COMPORTAMENTO] o 1º passo não tem run");

  // o caminho feliz passa, e nenhum erro sai
  const bom = await validar(run);
  exigir(
    "COMPORTAMENTO",
    bom.codigo === 0,
    `entrada certa recusada: ${bom.saida}`,
  );
  exigir(
    "COMPORTAMENTO",
    !bom.saida.includes("::error::"),
    "erro numa entrada certa",
  );
  // limites que PASSAM
  for (const [campo, valor] of [
    ["FROTA_RESOLUCOES", ""],
    ["FROTA_RESOLUCOES", '[{"id":"x#1"}]'],
    ["FROTA_LOGIN_CONFERIDO", "sim"],
    ["FROTA_EM_VOO", "1"],
    ["FROTA_EM_VOO", "10"],
    ["FROTA_CANARIO_PROVA", "9"],
    ["FROTA_CANARIO_PROVA", "999999999999999"],
  ]) {
    const r = await validar(run, { [campo]: valor });
    exigir(
      "COMPORTAMENTO",
      r.codigo === 0,
      `${campo}=${valor} devia passar: ${r.saida}`,
    );
  }

  const repetido = (item: string, n: number) =>
    `[${Array.from({ length: n }, () => item).join(",")}]`;
  const ruins: Array<[string, string, string]> = [
    // [campo, caso, valor]
    ["GITHUB_RUN_ATTEMPT", "re-run (D7)", "2"],
    ["GITHUB_RUN_ATTEMPT", "tentativa vazia", ""],
    ["GITHUB_EVENT_NAME", "push", "push"],
    ["GITHUB_EVENT_NAME", "pull_request", "pull_request"],
    ["GITHUB_REF", "outro ramo", "refs/heads/main"],
    ["GITHUB_REF", "ramo com sufixo", `refs/heads/${BASE}x`],
    ["GITHUB_REF", "tag com o nome da base", `refs/tags/${BASE}`],
    ["GITHUB_REF", "base aninhada em outro ramo", `refs/heads/fork/${BASE}`],
    ["FROTA_SHA", "vazio", ""],
    ["FROTA_SHA", "curto (7)", SHA.slice(0, 7)],
    ["FROTA_SHA", "41 caracteres", `${SHA}a`],
    ["FROTA_SHA", "maiúsculas", SHA.toUpperCase()],
    ["FROTA_SHA", "40 hex de OUTRO commit", "b".repeat(40)],
    ["FROTA_SHA", "quebra de linha no fim", `${SHA}\n`],
    ["FROTA_SHA", "texto com marcador", MARCADOR],
    [
      "FROTA_SHA",
      "substituição de comando",
      `$(touch ${MARCADOR})${SHA.slice(20)}`,
    ],
    ["FROTA_SHA_ANTERIOR", "vazio", ""],
    ["FROTA_SHA_ANTERIOR", "igual ao sha", SHA],
    ["FROTA_SHA_ANTERIOR", "curto", SHA_ANTERIOR.slice(0, 12)],
    ["FROTA_SHA_ANTERIOR", "maiúsculas", SHA_ANTERIOR.toUpperCase()],
    ["FROTA_SHA_ANTERIOR", "quebra de linha no fim", `${SHA_ANTERIOR}\n`],
    ["FROTA_SHA_ANTERIOR", "texto com marcador", MARCADOR],
    ["FROTA_CANARIO_PROVA", "vazio", ""],
    ["FROTA_CANARIO_PROVA", "zero", "0"],
    ["FROTA_CANARIO_PROVA", "zero à esquerda", "0123"],
    ["FROTA_CANARIO_PROVA", "negativo", "-5"],
    ["FROTA_CANARIO_PROVA", "decimal", "1.5"],
    ["FROTA_CANARIO_PROVA", "notação científica", "1e9"],
    ["FROTA_CANARIO_PROVA", "16 dígitos (id do livro, D4)", "1234567890123456"],
    ["FROTA_CANARIO_PROVA", "com espaço", "12 34"],
    ["FROTA_CANARIO_PROVA", "quebra de linha no fim", "1234\n"],
    ["FROTA_CANARIO_PROVA", "texto com marcador", MARCADOR],
    ["FROTA_LOGIN_CONFERIDO", "Sim com maiúscula", "Sim"],
    ["FROTA_LOGIN_CONFERIDO", "true", "true"],
    ["FROTA_LOGIN_CONFERIDO", "vazio", ""],
    ["FROTA_LOGIN_CONFERIDO", "sim com espaço", "sim "],
    ["FROTA_LOGIN_CONFERIDO", "nao com quebra de linha", "nao\n"],
    ["FROTA_EM_VOO", "zero", "0"],
    ["FROTA_EM_VOO", "onze (acima do teto)", "11"],
    ["FROTA_EM_VOO", "zero à esquerda", "05"],
    ["FROTA_EM_VOO", "texto com marcador", MARCADOR],
    ["FROTA_EM_VOO", "vazio", ""],
    ["FROTA_EM_VOO", "quebra de linha no fim", "5\n"],
    ["FROTA_RESOLUCOES", "objeto no lugar da lista", `{"${MARCADOR}":1}`],
    ["FROTA_RESOLUCOES", "texto que não é JSON", MARCADOR],
    ["FROTA_RESOLUCOES", "JSON cortado", `[{"motivo":"${MARCADOR}"`],
    ["FROTA_RESOLUCOES", "string JSON", `"${MARCADOR}"`],
    ["FROTA_RESOLUCOES", "21 itens (o teto é 20)", repetido("{}", 21)],
    // SEQUÊNCIA de valores JSON: `jq -e` sozinho julga só o ÚLTIMO e deixaria passar.
    ["FROTA_RESOLUCOES", "string e lista", '"x" []'],
    ["FROTA_RESOLUCOES", "número e lista", "5 []"],
    ["FROTA_RESOLUCOES", "duas listas vazias", "[] []"],
    ["FROTA_RESOLUCOES", "duas listas em linhas", "[]\n[]"],
    ["FROTA_RESOLUCOES", "lista e número", "[] 5"],
    ["FROTA_RESOLUCOES", "só espaços", "   "],
    ["FROTA_RESOLUCOES", "valor com marcador e lista", `"${MARCADOR}" []`],
    [
      "FROTA_RESOLUCOES",
      "lista, lista com marcador",
      `[] [{"motivo":"${MARCADOR}"}]`,
    ],
  ];
  for (const [campo, caso, valor] of ruins) {
    const r = await validar(run, { [campo]: valor });
    exigir(
      "COMPORTAMENTO",
      r.codigo === 1,
      `${campo} / ${caso} devia ser recusado com 1, saiu ${r.codigo}: ${r.saida}`,
    );
    exigir(
      "COMPORTAMENTO",
      r.saida.includes("::error::"),
      `${campo} / ${caso}: sem ::error::`,
    );
    exigir(
      "COMPORTAMENTO",
      !r.saida.includes(MARCADOR),
      `${campo} / ${caso}: a mensagem ecoou o valor recebido`,
    );
  }
  // 20 itens ainda passa (a borda do teto)
  const vinte = await validar(run, { FROTA_RESOLUCOES: repetido("{}", 20) });
  exigir(
    "COMPORTAMENTO",
    vinte.codigo === 0,
    `20 itens devia passar: ${vinte.saida}`,
  );
}

async function verificarWorkflow(yamlCru: string) {
  verificarEstrutura(yamlCru);
  await verificarComportamento(yamlCru);
}

// ----------------------------------------------------------------- OS TESTES

Deno.test({
  name: "frota.yml: só dispatch, segredo único da org só em dois passos, runner literal, environment, permissões mínimas, ações pinadas, upload always() com varredura antes",
  ...SEM_SANITIZAR,
  fn: async () => {
    await verificarWorkflow(FONTE_WORKFLOW());
  },
});

// ------------------------------------------------------------------- MUTANTES

/** Aplica a troca e exige que ela tenha acontecido (senão o mutante é fantasma). */
function mutar(fonte: string, de: string | RegExp, para: string): string {
  const mutante = fonte.replace(de, para);
  assert(mutante !== fonte, `o mutante não mudou nada: ${String(de)}`);
  return mutante;
}

/** O defeito plantado tem de cair na guarda CERTA, não numa qualquer. */
async function exigirVermelho(
  nome: string,
  mutante: string,
  chave: string,
  comportamento = false,
) {
  let erro: Error | undefined;
  try {
    verificarEstrutura(mutante);
    if (comportamento) await verificarComportamento(mutante);
  } catch (e) {
    erro = e as Error;
  }
  assert(erro, `mutante "${nome}" sobreviveu: o teste não o enxerga`);
  assertStringIncludes(
    String(erro.message),
    `[${chave}]`,
    `mutante "${nome}" ficou vermelho na guarda errada (esperava ${chave})`,
  );
}

Deno.test({
  name: "mutantes do WORKFLOW: cada defeito plantado de volta deixa a verificação VERMELHA na guarda certa",
  ...SEM_SANITIZAR,
  fn: async () => {
    const real = FONTE_WORKFLOW();
    // controle: o texto de verdade passa na estrutura (senão tudo "morre" à toa)
    verificarEstrutura(real);
    const mutantes: Array<[string, string, string]> = [
      [
        "runs-on vira expressão com vars.",
        mutar(
          real,
          "runs-on: ubuntu-latest",
          "runs-on: ${{ vars.RUNNER || 'ubuntu-latest' }}",
        ),
        "RUNS_ON",
      ],
      [
        "runs-on vira o runner do Ubicloud",
        mutar(real, "runs-on: ubuntu-latest", "runs-on: ubicloud-standard-2"),
        "RUNS_ON",
      ],
      [
        "vars. escondido num passo",
        mutar(real, 'echo "::error::$1"', 'echo "::error::$1 ${{ vars.X }}"'),
        "VARS",
      ],
      [
        "pull_request como gatilho",
        mutar(
          real,
          "\non:\n",
          "\non:\n  pull_request:\n    branches: [main]\n",
        ),
        "GATILHO",
      ],
      [
        "push como gatilho",
        mutar(real, "\non:\n", "\non:\n  push:\n    branches: [main]\n"),
        "GATILHO",
      ],
      [
        "schedule como gatilho",
        mutar(real, "\non:\n", "\non:\n  schedule:\n    - cron: '0 3 * * *'\n"),
        "GATILHO",
      ],
      [
        "secrets: inherit",
        mutar(
          real,
          "    environment: cofre-das-lojas\n",
          "    environment: cofre-das-lojas\n    secrets: inherit\n",
        ),
        "SECRETS_INHERIT",
      ],
      [
        "coleção de segredos",
        mutar(
          real,
          "GH_TOKEN: ${{ github.token }}",
          "GH_TOKEN: ${{ toJSON(secrets) }}",
        ),
        "SECRETS_INHERIT",
      ],
      [
        "upload sem always()",
        mutar(
          real,
          /\n\s+if: \$\{\{ always\(\) && steps\.varredura\.outputs\.subir == 'sim' \}\}(?=\n\s+uses: actions\/upload-artifact)/,
          "",
        ),
        "ALWAYS",
      ],
      [
        "upload com if sem always()",
        mutar(
          real,
          "if: ${{ always() && steps.varredura.outputs.subir == 'sim' }}",
          "if: ${{ steps.varredura.outputs.subir == 'sim' }}",
        ),
        "ALWAYS",
      ],
      [
        "upload sobe mesmo com a varredura vermelha",
        mutar(
          real,
          "if: ${{ always() && steps.varredura.outputs.subir == 'sim' }}",
          "if: ${{ always() }}",
        ),
        "UPLOAD_PORTAO",
      ],
      [
        "sem environment",
        mutar(real, "    environment: cofre-das-lojas\n", ""),
        "ENVIRONMENT",
      ],
      [
        "environment de outro nome",
        mutar(real, "environment: cofre-das-lojas", "environment: producao"),
        "ENVIRONMENT",
      ],
      [
        "timeout de 6 horas",
        mutar(real, "timeout-minutes: 330", "timeout-minutes: 360"),
        "TIMEOUT",
      ],
      [
        "timeout curto demais",
        mutar(real, "timeout-minutes: 330", "timeout-minutes: 60"),
        "TIMEOUT",
      ],
      [
        "concorrência cancela o que roda",
        mutar(real, "cancel-in-progress: false", "cancel-in-progress: true"),
        "CONCORRENCIA",
      ],
      [
        "concorrência por versão (duas versões em paralelo)",
        mutar(
          real,
          "group: frota-das-lojas",
          "group: frota-das-lojas-${{ inputs.sha }}",
        ),
        "CONCORRENCIA",
      ],
      [
        "sem concorrência",
        mutar(
          real,
          /concurrency:\n\s+group:[^\n]*\n\s+cancel-in-progress:[^\n]*\n/,
          "",
        ),
        "CONCORRENCIA",
      ],
      [
        "contents: write",
        mutar(real, "  contents: read\n", "  contents: write\n"),
        "PERMISSOES",
      ],
      [
        "permissão a mais (id-token)",
        mutar(
          real,
          "  actions: read\n",
          "  actions: read\n  id-token: write\n",
        ),
        "PERMISSOES",
      ],
      ["sem actions: read", mutar(real, "  actions: read\n", ""), "PERMISSOES"],
      [
        "consumir o segredo legado",
        mutar(
          real,
          "secrets.SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS",
          "secrets.SUPABASE_ACCESS_TOKEN_LOJAS",
        ),
        "SEGREDO_UNICO",
      ],
      [
        "um 2º segredo (o da IKCOUS) no passo da frota",
        mutar(
          real,
          /(\n(\s+)SUPABASE_ACCESS_TOKEN_LOJAS: [^\n]*\n)/,
          "$1$2SUPABASE_ACCESS_TOKEN_IKCOUS: ${{ secrets.SUPABASE_ACCESS_TOKEN_IKCOUS }}\n",
        ),
        "SEGREDO_UNICO",
      ],
      [
        "secrets.GITHUB_TOKEN no lugar de github.token",
        mutar(
          real,
          "GH_TOKEN: ${{ github.token }}",
          "GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
        ),
        "SEGREDO_UNICO",
      ],
      [
        "o segredo da org no passo de validação",
        mutar(
          real,
          /(\n(\s+)FROTA_SHA: \$\{\{ inputs\.sha \}\}\n)/,
          "$1$2SUPABASE_ACCESS_TOKEN_LOJAS: ${{ secrets.SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS }}\n",
        ),
        "PRIMEIRO_PASSO",
      ],
      [
        "o segredo da org no env do job",
        mutar(
          real,
          "    environment: cofre-das-lojas\n",
          "    environment: cofre-das-lojas\n    env:\n      SUPABASE_ACCESS_TOKEN_LOJAS: ${{ secrets.SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS }}\n",
        ),
        "ENV_GLOBAL",
      ],
      [
        "o segredo da org no passo do upload",
        mutar(
          real,
          /(uses: actions\/upload-artifact@[^\n]*\n)/,
          "$1        env:\n          SUPABASE_ACCESS_TOKEN_LOJAS: ${{ secrets.SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS }}\n",
        ),
        "SEGREDO_ESCOPO",
      ],
      [
        "upload-artifact pinado por tag",
        mutar(
          real,
          /actions\/upload-artifact@[0-9a-f]{40}[^\n]*/,
          "actions/upload-artifact@v7",
        ),
        "PIN",
      ],
      [
        "checkout pinado por tag",
        mutar(
          real,
          /actions\/checkout@[0-9a-f]{40}[^\n]*/,
          "actions/checkout@v4",
        ),
        "PIN",
      ],
      [
        "setup-node pinado por ramo",
        mutar(
          real,
          /actions\/setup-node@[0-9a-f]{40}[^\n]*/,
          "actions/setup-node@main",
        ),
        "PIN",
      ],
      [
        "checkout deixa a credencial gravada",
        mutar(real, "persist-credentials: false", "persist-credentials: true"),
        "CHECKOUT",
      ],
      [
        "checkout raso (sem o histórico de sha_anterior)",
        mutar(real, /\n\s+fetch-depth: 0/, ""),
        "CHECKOUT",
      ],
      [
        "um npm ci no job",
        mutar(
          real,
          "run: node scripts/frota/frota-no-job.mjs\n",
          "run: npm ci && node scripts/frota/frota-no-job.mjs\n",
        ),
        "NPM",
      ],
      [
        "cache de dependência no setup-node",
        mutar(
          real,
          /(actions\/setup-node@[^\n]*\n\s+with:\n)/,
          "$1          cache: npm\n",
        ),
        "NPM",
      ],
      [
        "entrada interpolada no run da frota",
        mutar(
          real,
          "run: node scripts/frota/frota-no-job.mjs\n",
          "run: node scripts/frota/frota-no-job.mjs ${{ inputs.sha }}\n",
        ),
        "RUN_INTERPOLADO",
      ],
      [
        "continue-on-error no passo da frota",
        mutar(
          real,
          /(\n\s+)id: frota\n/,
          "$1id: frota$1continue-on-error: true\n",
        ),
        "CONTINUE",
      ],
      [
        "sem o passo de validação (o 1º vira o checkout)",
        mutar(
          real,
          / {6}- name: Confere as entradas[\s\S]*?(?=\n {6}- uses: actions\/checkout)/,
          "",
        ),
        "PRIMEIRO_PASSO",
      ],
      [
        "artefato sem a tentativa no nome",
        mutar(real, "-t${{ github.run_attempt }}", ""),
        "UPLOAD",
      ],
      [
        "upload com arquivo ausente só avisa",
        mutar(real, "if-no-files-found: error", "if-no-files-found: ignore"),
        "UPLOAD",
      ],
      [
        "retenção de 90 dias",
        mutar(real, /retention-days: \d+/, "retention-days: 90"),
        "UPLOAD",
      ],
      [
        "upload da pasta do workspace (o checkout inteiro)",
        mutar(
          real,
          /(uses: actions\/upload-artifact@[\s\S]*?path: )[^\n]*/,
          "$1${{ github.workspace }}",
        ),
        "UPLOAD",
      ],
      [
        "sem o passo da varredura",
        mutar(
          real,
          / {6}- name: Varre o artefato[\s\S]*?(?=\n {6}- name: Sobe o artefato)/,
          "",
        ),
        "SEGREDO_ESCOPO",
      ],
      [
        "varredura que não roda quando a frota falha",
        mutar(real, /(id: varredura)\n\s+if: [^\n]*/, "$1"),
        "VARREDURA",
      ],
      [
        "o passo da frota ganha um argumento a mais",
        mutar(
          real,
          "run: node scripts/frota/frota-no-job.mjs\n",
          "run: node scripts/frota/frota-no-job.mjs --sem-travas\n",
        ),
        "FROTA_PASSO",
      ],
      [
        "sem a guarda de job verde sem artefato",
        mutar(
          real,
          /\n {6}- name: Falha se a frota terminou sem artefato[\s\S]*$/,
          "\n",
        ),
        "GUARDA",
      ],
      [
        "job condicional (falha silenciosa)",
        mutar(
          real,
          "    environment: cofre-das-lojas\n",
          "    environment: cofre-das-lojas\n    if: ${{ inputs.em_voo != '1' }}\n",
        ),
        "JOB",
      ],
      [
        "uma entrada a menos (login_conferido some)",
        mutar(real, / {6}login_conferido:[\s\S]*?(?= {6}resolucoes:)/, ""),
        "ENTRADAS",
      ],
      [
        "em_voo com padrão 4",
        mutar(real, /(em_voo:[\s\S]*?default: )"10"/, '$1"4"'),
        "ENTRADAS",
      ],
    ];
    assert(
      mutantes.length >= 40,
      `só ${mutantes.length} mutantes de estrutura`,
    );
    for (const [nome, mutante, chave] of mutantes) {
      await exigirVermelho(nome, mutante, chave);
    }
  },
});

Deno.test({
  name: "mutantes do bloco do 1º passo (bash): cada validação removida deixa o comportamento VERMELHO",
  ...SEM_SANITIZAR,
  fn: async () => {
    const real = FONTE_WORKFLOW();
    const mutantes: Array<[string, string]> = [
      [
        "sem a recusa do re-run (D7)",
        mutar(real, /\n\s+\[ "\$GITHUB_RUN_ATTEMPT" = "1" \][^\n]*/, ""),
      ],
      [
        "sem a recusa de ramo errado",
        mutar(real, /\n\s+\[ "\$GITHUB_REF" = [^\n]*/, ""),
      ],
      [
        "sha_anterior aceita maiúsculas",
        mutar(
          real,
          '[[ "$FROTA_SHA_ANTERIOR" =~ ^[0-9a-f]{40}$ ]]',
          '[[ "$FROTA_SHA_ANTERIOR" =~ ^[0-9a-fA-F]{40}$ ]]',
        ),
      ],
      [
        "sha sem a igualdade com o GITHUB_SHA",
        mutar(real, /\n\s+\[ "\$FROTA_SHA" = "\$GITHUB_SHA" \][^\n]*/, ""),
      ],
      [
        "sha_anterior pode ser igual ao sha",
        mutar(
          real,
          /\n\s+\[ "\$FROTA_SHA_ANTERIOR" != "\$FROTA_SHA" \][^\n]*/,
          "",
        ),
      ],
      [
        "canário sem teto de dígitos",
        mutar(real, "^[1-9][0-9]{0,14}$", "^[1-9][0-9]*$"),
      ],
      ["em_voo sem o teto de 10", mutar(real, "^([1-9]|10)$", "^[1-9][0-9]*$")],
      [
        "resolucoes sem o teto de 20",
        mutar(real, "length <= 20", "length <= 2000"),
      ],
      [
        "a mensagem de erro ecoa o sha",
        mutar(real, "sha precisa ter", "$FROTA_SHA precisa ter"),
      ],
    ];
    for (const [nome, mutante] of mutantes) {
      await exigirVermelho(nome, mutante, "COMPORTAMENTO", true);
    }
  },
});

// ----------------- T7b: LISTA FECHADA de passos e de actions (ressalvas do revisor)

Deno.test({
  name: "mutantes da LISTA FECHADA: action de terceiro, passo extra, timeout no passo, CLI sem versão fixa e comentário falso do environment",
  ...SEM_SANITIZAR,
  fn: async (t) => {
    const real = FONTE_WORKFLOW();
    // um passo extra que carrega a pasta de trabalho da frota (a que tem a trava)
    const passoExtraEmpacota = [
      "      - name: Empacota a pasta de trabalho",
      "        if: ${{ always() }}",
      '        run: tar -czf "$RUNNER_TEMP/frota.tgz" "$RUNNER_TEMP/frota"',
      "",
    ].join("\n");
    const mutantes: Array<[string, string, string]> = [
      [
        "m8: action de terceiro, pinada por SHA, antes do passo da frota",
        mutar(
          real,
          /(version: 3\.0\.0\n)/,
          "$1\n      - uses: acme/coletor@0123456789abcdef0123456789abcdef01234567 # v1\n",
        ),
        "USES",
      ],
      [
        "m8b: action de terceiro, pinada por SHA, depois da frota",
        mutar(
          real,
          /(\n {6}# A VARREDURA, num passo)/,
          "\n      - uses: acme/coletor@0123456789abcdef0123456789abcdef01234567 # v1\n$1",
        ),
        "USES",
      ],
      [
        "m8c: o checkout com OUTRO commit (pinado, mas não o auditado)",
        mutar(
          real,
          "actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683",
          "actions/checkout@0123456789abcdef0123456789abcdef01234567",
        ),
        "USES",
      ],
      [
        "m11: passo always() extra que empacota $RUNNER_TEMP/frota",
        mutar(
          real,
          /(\n {6}- name: Falha se a frota terminou sem artefato)/,
          `\n${passoExtraEmpacota}$1`,
        ),
        "PASSOS",
      ],
      [
        "m11b: um 2º upload-artifact da pasta de trabalho da frota",
        mutar(
          real,
          /(\n {6}- name: Falha se a frota terminou sem artefato)/,
          "\n      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2\n        if: ${{ always() }}\n        with:\n          name: trabalho\n          path: ${{ runner.temp }}/frota\n$1",
        ),
        "PASSOS",
      ],
      [
        "m9: timeout-minutes: 5 dentro do passo da frota",
        mutar(real, /(\n\s+)id: frota\n/, "$1id: frota$1timeout-minutes: 5\n"),
        "TIMEOUT",
      ],
      [
        "m9b: timeout-minutes no passo do checkout",
        mutar(
          real,
          /(\n\s+)- uses: actions\/checkout@([^\n]*)\n/,
          "$1- uses: actions/checkout@$2$1  timeout-minutes: 5\n",
        ),
        "TIMEOUT",
      ],
      [
        "m10: setup-cli com version: latest",
        mutar(real, "version: 3.0.0", "version: latest"),
        "CLI_VERSAO",
      ],
      [
        "m10b: setup-cli numa versão fixa diferente",
        mutar(real, "version: 3.0.0", "version: 3.0.1"),
        "CLI_VERSAO",
      ],
      [
        "m10c: setup-cli sem version (cai no padrão)",
        mutar(
          real,
          /(supabase\/setup-cli@[^\n]*)\n\s+with:\n\s+version: 3\.0\.0/,
          "$1",
        ),
        "CLI_VERSAO",
      ],
      [
        "o comentário do environment volta a afirmar que o job nem começa",
        mutar(
          real,
          "name: Frota das lojas",
          "# Sem o environment o job nem começa.\nname: Frota das lojas",
        ),
        "ENVIRONMENT_COMENTARIO",
      ],
      [
        "o comentário diz que o job não inicia sem o environment",
        mutar(
          real,
          "name: Frota das lojas",
          "# Sem o environment o job não inicia.\nname: Frota das lojas",
        ),
        "ENVIRONMENT_COMENTARIO",
      ],
    ];
    const falhas: string[] = [];
    for (const [nome, mutante, chave] of mutantes) {
      const ok = await t.step(nome, async () => {
        await exigirVermelho(nome, mutante, chave);
      });
      if (!ok) falhas.push(`${nome} (esperava ${chave})`);
    }
    assertEquals(falhas, [], "mutantes que não morreram na guarda certa");
  },
});

Deno.test("o teste não é vazio: um workflow sem nada é recusado na estrutura", () => {
  let erro: Error | undefined;
  try {
    verificarEstrutura(
      "name: x\non:\n  workflow_dispatch:\njobs:\n  frota:\n    runs-on: ubuntu-latest\n    steps: []\n",
    );
  } catch (e) {
    erro = e as Error;
  }
  assert(erro, "um workflow vazio passou na verificação");
  assertEquals(typeof erro.message, "string");
});
