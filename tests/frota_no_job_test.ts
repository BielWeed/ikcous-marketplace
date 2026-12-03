// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes e fixtures do próprio arquivo. */
/**
 * scripts/frota/frota-no-job.mjs — PARTE 1: a pré-checagem do job da frota
 * (01/12/2026, tarefa T6v-1 da SPEC-T6-FROTA-NO-JOB-01-12; contratos em
 * CONTRATOS-T6J-T6V-01-12: "Inventário do job", "Org ao vivo", "Pausa do login").
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o caminho feliz devolve o ESTADO da pré-checagem (entradas, topo,
 *    inventário, org, alertas), que é o contrato da T6v-2 — e nunca um token;
 *  - ENTRADA RUIM = código 2 com NENHUMA chamada às dependências (espiões
 *    zerados, inclusive o CLI da org), e a mensagem nunca ecoa o valor
 *    recebido; vale também para o token das lojas fora da régua da T3
 *    (/^[\x21-\x7e]{8,}$/), sem rede;
 *  - a ORDEM: entradas → topo do ramo → sha_anterior no checkout → inventário
 *    → org ao vivo (espiões que registram a sequência); topo diferente do
 *    sha, ilegível ou que lança = código 2 e o inventário nem é lido;
 *  - org-central inválida (a T6d LANÇA) = 2; problemas do inventário (dois
 *    canários) = 2 e nenhuma loja entra; org ao vivo vazia, ilegível, sem
 *    nenhuma das lojas, ou CLI que lança = 2 (INVENTARIO_INVALIDO);
 *  - `recusadas != vazio` é ALERTA no resultado (não derruba): as de FORA_DA_ORG
 *    ao vivo e as do cadastro que não são as esperadas;
 *  - o canário só em `inventario.canario`, nunca em `lojas`; IKCOUS, Savy e as
 *    lojas de teste nunca chegam a nenhuma lista de lojas (espião do que a
 *    org ao vivo recebe e do estado devolvido), nem com o segredo da org;
 *  - guardas de profundidade: dependência que MENTE (devolve IKCOUS em `lojas`,
 *    canário em `lojas`, loja que não estava no inventário, nenhuma loja) = 2;
 *  - o motivo nunca leva o token (nem quando a dependência o ecoa) nem a
 *    mensagem do erro lançado;
 *  - 0 lojas é pré-checagem válida; deps faltando = 2; ambiente não mudado;
 *  - o arquivo não roda nada ao ser importado, e rodado direto sem as entradas sai com 2.
 *
 * Nenhuma rede, nenhum git, nenhum supabase: tudo é dublê; os "tokens" são marcas.
 *
 * T6v-2: `executarFrotaNoJob` virou o job INTEIRO até `atualizarFrota` (parte 2,
 * testada em frota_no_job_parte2_test.ts); a pré-checagem é `preChecarFrotaNoJob`,
 * importada aqui sob o nome antigo para estes testes continuarem os mesmos.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ETAPAS_DA_PRECHECAGEM,
  preChecarFrotaNoJob as executarFrotaNoJob,
} from "../scripts/frota/frota-no-job.mjs";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import { montarInventarioDoJob } from "../scripts/frota/orquestrador/job/inventario-do-job.mjs";
import { conferirOrgAoVivo } from "../scripts/frota/orquestrador/job/org-ao-vivo.mjs";
import { ID_BASE_DO_LIVRO } from "../scripts/frota/orquestrador/livro.mjs";
import { CODIGO } from "../scripts/frota/orquestrar-release.mjs";

const SHA = "a1".repeat(20);
const SHA_ANTERIOR = "b2".repeat(20);
const TOKEN_GH = "MARCA-TOKEN-DO-GITHUB-0001";
const TOKEN_LOJAS = "MARCA-TOKEN-SUPABASE-LOJAS-0002";
const RAMO = "refs/heads/claude/app-major-upgrade-wmc8x2";
const RAMO_CURTO = "claude/app-major-upgrade-wmc8x2";
const REF_RES = "abcdefghijklmnopqrst";

const IKCOUS = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const ALMEIDA = "cuemaffjmhkebhmghbap";
const UM = "aaaaaaaaaabbbbbbbbbb";
const DOIS = "ccccccccccdddddddddd";
const TRES = "eeeeeeeeeeffffffffff";
const DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const ORG = Object.freeze({
  slug: "qwertyuiopasdfghjklz",
  nome: "IKCOUS Lojas",
  chaveDoCofre: "org-ikcous-lojas",
  segredoDoGitHub: DA_ORG,
});
const OUTRA_ORG = "outraorgqualquerxyzw";

// ------------------------------------------------------------- o ambiente

function envBom() {
  return {
    FROTA_SHA: SHA,
    FROTA_SHA_ANTERIOR: SHA_ANTERIOR,
    FROTA_CANARIO_PROVA: "46254443286",
    FROTA_LOGIN_CONFERIDO: "sim",
    FROTA_RESOLUCOES: JSON.stringify([
      { id: `${REF_RES}#2`, como: "nao-rodou", motivo: "conferi o Actions" },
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
    PATH: "/usr/bin:/bin",
    HOME: "/home/runner",
  };
}

/** O env bom com `muda` por cima; valor `undefined` = a variável não existe. */
function envCom(muda) {
  return Object.fromEntries(
    Object.entries({ ...envBom(), ...muda }).filter(([, v]) => v !== undefined),
  );
}

// ------------------------------------------------------ o mundo (cadastro)

const assinante = (projeto, ref, segredoDoToken, apelido = projeto) => ({
  projeto,
  ref,
  classe: "assinante",
  apelido,
  segredoDoToken,
  functionsNomeadas: true,
  refDasFunctions: ref,
});
const canal = (nome, alvo, extra = {}) => ({
  nome,
  migrations: alvo,
  functions: alvo,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});
const cadastroDe = (...lojas) => ({
  lojas: Object.fromEntries(lojas.map((l) => [l.projeto, l])),
});

/** IKCOUS (canário) e Savy com segredo próprio, e duas lojas da org. */
function mundo() {
  return {
    cadastro: cadastroDe(
      assinante(
        "ikcous-publicada",
        IKCOUS,
        "SUPABASE_ACCESS_TOKEN_IKCOUS",
        "CAF",
      ),
      assinante("savy", SAVY, "SUPABASE_ACCESS_TOKEN_SAVY", "Savy"),
      assinante("loja-um", UM, DA_ORG, "Loja Um"),
      assinante("loja-dois", DOIS, DA_ORG, "Loja Dois"),
    ),
    canais: {
      canais: {
        [IKCOUS]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
        [SAVY]: canal("Savy", "savy"),
        [UM]: canal("Loja Um", "loja-um"),
        [DOIS]: canal("Loja Dois", "loja-dois"),
      },
    },
    orgCentral: ORG,
  };
}

/** Um item como o `supabase projects list -o json` devolve. */
const projeto = (ref, slug = ORG.slug) => ({
  id: ref,
  ref,
  name: `projeto ${ref}`,
  organization_slug: slug,
});
const LISTA_DA_ORG = JSON.stringify([projeto(UM), projeto(DOIS)]);

// ----------------------------------------------------------- os espiões

/**
 * As dependências, todas espiãs: cada chamada entra em `log` (a sequência) e
 * em `args[nome]`. `troca` substitui a função de uma dependência (que ainda é
 * espiada). O CLI da org (`cli`) responde `lista` e guarda cada chamada.
 */
function montarDeps({
  mundoDoTeste = mundo(),
  lista = LISTA_DA_ORG,
  troca = {},
} = {}) {
  const log = [];
  const args = {};
  const chamadasDoCli = [];
  const executarArquivo = async (comando, argumentos, opcoes) => {
    chamadasDoCli.push({ comando, argumentos, opcoes });
    if (typeof lista === "function") return lista();
    return { stdout: lista };
  };
  const base = {
    topoDoRamo: async () => SHA,
    commitExiste: async () => true,
    carregarLojas: () => mundoDoTeste.cadastro,
    lerCanais: () => mundoDoTeste.canais,
    carregarOrgCentral: () => mundoDoTeste.orgCentral,
    montarInventarioDoJob,
    conferirOrgAoVivo: (a) => conferirOrgAoVivo({ ...a, executarArquivo }),
  };
  const deps = {};
  for (const [nome, fn] of Object.entries({ ...base, ...troca })) {
    args[nome] = [];
    // sem `async`: uma dependência que lança de forma síncrona também chega
    deps[nome] = (...a) => {
      log.push(nome);
      args[nome].push(a);
      return fn(...a);
    };
  }
  return { deps, log, args, chamadasDoCli };
}

const NOMES_DAS_DEPS = [
  "topoDoRamo",
  "commitExiste",
  "carregarLojas",
  "lerCanais",
  "carregarOrgCentral",
  "montarInventarioDoJob",
  "conferirOrgAoVivo",
];

const refsDe = (lojas) => lojas.map((l) => l.ref);
const projetosDe = (lojas) => lojas.map((l) => l.projeto);

/** Falhou com código 2, na etapa certa, e o motivo não leva nenhum dos `ecos`. */
function exigirDois(r, etapa, ecos = []) {
  assertEquals(
    r.ok,
    false,
    `devia recusar: ${JSON.stringify(r).slice(0, 200)}`,
  );
  assertEquals(r.codigo, 2);
  assertEquals(r.etapa, etapa, `etapa: ${r.motivo}`);
  assertEquals(typeof r.motivo, "string");
  assert(r.motivo.length > 0);
  for (const eco of [...ecos, TOKEN_GH, TOKEN_LOJAS]) {
    assert(!r.motivo.includes(eco), `o motivo ecoou "${eco}": ${r.motivo}`);
  }
  assert(!("inventario" in r), "recusa não carrega inventário");
  assert(!("entradas" in r), "recusa não carrega entradas");
}

// ============================================================= o caminho

Deno.test("o código de saída da pré-checagem é o USO do orquestrador", () => {
  assertEquals(CODIGO.USO, 2);
  assertEquals(
    Object.keys(ETAPAS_DA_PRECHECAGEM).sort(),
    [
      "ENTRADAS",
      "INTERNO",
      "INVENTARIO",
      "ORG_AO_VIVO",
      "SHA_ANTERIOR",
      "TOKEN",
      "TOPO",
    ].sort(),
  );
  assert(Object.isFrozen(ETAPAS_DA_PRECHECAGEM));
});

Deno.test("caminho feliz: devolve o estado da pré-checagem, sem token", async () => {
  const { deps, chamadasDoCli } = montarDeps();
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  // entradas validadas (as da T6c)
  assertEquals(r.entradas.sha, SHA);
  assertEquals(r.entradas.shaAnterior, SHA_ANTERIOR);
  assertEquals(r.entradas.canarioProva, 46254443286);
  assertEquals(r.entradas.loginConferido, true);
  assertEquals(r.entradas.emVoo, 7);
  assertEquals(r.entradas.runId, 12345678901);
  assertEquals(r.entradas.resolucoes.length, 1);
  // o topo lido ao vivo
  assertEquals(r.topo, SHA);
  // o inventário: só as lojas da org confirmadas ao vivo; canário à parte
  assertEquals(projetosDe(r.inventario.lojas), ["loja-um", "loja-dois"]);
  assertEquals(r.inventario.canario, IKCOUS);
  assertEquals(r.inventario.problemas, []);
  assertEquals(
    r.inventario.recusadas.map((x) => [x.ref, x.motivo]),
    [
      [IKCOUS, "NUNCA_NO_JOB"],
      [SAVY, "NUNCA_NO_JOB"],
    ],
  );
  // a org central (só nomes, nunca o valor do token)
  assertEquals(r.orgCentral, {
    slug: ORG.slug,
    nome: ORG.nome,
    segredoDoGitHub: DA_ORG,
  });
  // as recusas esperadas (IKCOUS/Savy) não são alerta
  assertEquals(r.alertas, []);
  // uma única leitura do CLI, e nenhum token no estado
  assertEquals(chamadasDoCli.length, 1);
  const json = JSON.stringify(r);
  assert(!json.includes(TOKEN_LOJAS), "o token das lojas vazou no estado");
  assert(!json.includes(TOKEN_GH), "o GH_TOKEN vazou no estado");
});

Deno.test("o estado é uma cópia: mexer nele não mexe no que a dependência devolveu", async () => {
  const m = mundo();
  const inv = montarInventarioDoJob({
    cadastro: m.cadastro,
    canais: m.canais,
    orgCentral: m.orgCentral,
  });
  const { deps } = montarDeps({ troca: { montarInventarioDoJob: () => inv } });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  r.inventario.lojas.pop();
  r.inventario.recusadas.pop();
  assertEquals(inv.lojas.length, 2);
  assertEquals(inv.recusadas.length, 2);
});

Deno.test("ordem: entradas → topo → sha_anterior no checkout → inventário → org ao vivo", async () => {
  const { deps, log, args } = montarDeps();
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(log[0], "topoDoRamo", "o topo é a primeira leitura");
  assertEquals(log[1], "commitExiste");
  const pos = (n) => log.indexOf(n);
  for (const n of ["carregarLojas", "lerCanais", "carregarOrgCentral"])
    assert(pos("topoDoRamo") < pos(n), `o topo vem antes de ${n}`);
  for (const n of ["carregarLojas", "lerCanais", "carregarOrgCentral"])
    assert(pos(n) < pos("montarInventarioDoJob"), `${n} antes de montar`);
  assert(pos("montarInventarioDoJob") < pos("conferirOrgAoVivo"));
  assertEquals(log.length, NOMES_DAS_DEPS.length, `cada uma uma vez: ${log}`);
  // o ramo lido é o da frota, sem o "refs/heads/"; o commit checado é o anterior
  assertEquals(args.topoDoRamo[0], [RAMO_CURTO]);
  assertEquals(args.commitExiste[0], [SHA_ANTERIOR]);
});

Deno.test("a org ao vivo recebe o cadastro VALIDADO e o token das lojas (não o GH_TOKEN)", async () => {
  const m = mundo();
  const { deps, args, chamadasDoCli } = montarDeps({ mundoDoTeste: m });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  // o que foi ao inventário é exatamente o que as leituras devolveram
  const [montar] = args.montarInventarioDoJob[0];
  assertEquals(montar.cadastro, m.cadastro);
  assertEquals(montar.canais, m.canais);
  assertEquals(montar.orgCentral, m.orgCentral);
  // o CLI: chaves exatas, e o token é o das lojas
  assertEquals(chamadasDoCli.length, 1);
  const env = chamadasDoCli[0].opcoes.env;
  assertEquals(Object.keys(env).sort(), [
    "HOME",
    "PATH",
    "SUPABASE_ACCESS_TOKEN",
  ]);
  assertEquals(env.SUPABASE_ACCESS_TOKEN, TOKEN_LOJAS);
  assertEquals(chamadasDoCli[0].argumentos, ["projects", "list", "-o", "json"]);
});

Deno.test("não muda o ambiente recebido", async () => {
  const env = Object.freeze(envBom());
  const { deps } = montarDeps();
  const r = await executarFrotaNoJob(env, deps);
  assertEquals(r.ok, true);
  assertEquals(env.GH_TOKEN, TOKEN_GH);
});

// ====================================== entrada ruim = 2, ninguém chamado

const CASOS_DE_ENTRADA_RUIM = [
  ["run_attempt 2", { GITHUB_RUN_ATTEMPT: "2" }, "ENTRADAS", []],
  [
    "evento que não é workflow_dispatch",
    { GITHUB_EVENT_NAME: "MARCA-ECO-EVENTO" },
    "ENTRADAS",
    ["MARCA-ECO-EVENTO"],
  ],
  [
    "ramo errado",
    { GITHUB_REF: "refs/heads/MARCA-ECO-RAMO" },
    "ENTRADAS",
    ["MARCA-ECO-RAMO"],
  ],
  [
    "sha torto",
    { FROTA_SHA: "MARCA-ECO-SHA", GITHUB_SHA: "MARCA-ECO-SHA" },
    "ENTRADAS",
    ["MARCA-ECO-SHA"],
  ],
  [
    "sha diferente do GITHUB_SHA",
    { GITHUB_SHA: "c3".repeat(20) },
    "ENTRADAS",
    ["c3".repeat(20)],
  ],
  ["sha_anterior igual ao sha", { FROTA_SHA_ANTERIOR: SHA }, "ENTRADAS", []],
  [
    "sha_anterior torto",
    { FROTA_SHA_ANTERIOR: "MARCA-ECO-ANTERIOR" },
    "ENTRADAS",
    ["MARCA-ECO-ANTERIOR"],
  ],
  ["sha_anterior ausente", { FROTA_SHA_ANTERIOR: undefined }, "ENTRADAS", []],
  ["canario_prova zero", { FROTA_CANARIO_PROVA: "0" }, "ENTRADAS", []],
  [
    "canario_prova no espaço do livro",
    { FROTA_CANARIO_PROVA: String(ID_BASE_DO_LIVRO + 1) },
    "ENTRADAS",
    [String(ID_BASE_DO_LIVRO + 1)],
  ],
  ["em_voo 11", { FROTA_EM_VOO: "11" }, "ENTRADAS", []],
  [
    "resolucoes que não é JSON",
    { FROTA_RESOLUCOES: '[{"MARCA-ECO-RES' },
    "ENTRADAS",
    ["MARCA-ECO-RES"],
  ],
  ["GH_TOKEN ausente", { GH_TOKEN: undefined }, "ENTRADAS", []],
  [
    "token das lojas curto demais",
    { SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-ECO-1" },
    "ENTRADAS",
    ["MARCA-ECO-1"],
  ],
  // da régua da T3: passam o tamanho da T6c, e a régua os recusa
  [
    "token das lojas com espaço",
    { SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-ECO-TOKEN COM ESPACO" },
    "TOKEN",
    ["MARCA-ECO-TOKEN"],
  ],
  [
    "token das lojas com quebra de linha no fim",
    { SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-ECO-TOKEN-LINHA-0123456\n" },
    "TOKEN",
    ["MARCA-ECO-TOKEN"],
  ],
  [
    "token das lojas com acento",
    { SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-ECO-TOKEN-AÇÃO-0123456" },
    "TOKEN",
    ["MARCA-ECO-TOKEN"],
  ],
  [
    "token das lojas com tabulação",
    { SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-ECO-TOKEN\t0123456789" },
    "TOKEN",
    ["MARCA-ECO-TOKEN"],
  ],
  [
    "token das lojas com DEL",
    { SUPABASE_ACCESS_TOKEN_LOJAS: "MARCA-ECO-TOKEN-0123456\x7f" },
    "TOKEN",
    ["MARCA-ECO-TOKEN"],
  ],
];

for (const [nome, muda, etapa, ecos] of CASOS_DE_ENTRADA_RUIM) {
  Deno.test(`entrada ruim (${nome}): código 2, nenhuma dependência chamada, sem eco`, async () => {
    const { deps, log, chamadasDoCli } = montarDeps();
    const r = await executarFrotaNoJob(envCom(muda), deps);
    exigirDois(r, etapa, ecos);
    assertEquals(log, [], "nenhuma dependência pode ser chamada");
    assertEquals(chamadasDoCli.length, 0, "o CLI não pode ser chamado");
  });
}

Deno.test("token das lojas no limite da régua: 16 caracteres imprimíveis passam", async () => {
  const { deps } = montarDeps();
  const r = await executarFrotaNoJob(
    envCom({ SUPABASE_ACCESS_TOKEN_LOJAS: "!~aZ09!~aZ09!~aZ" }),
    deps,
  );
  assertEquals(r.ok, true);
});

Deno.test("sem dependências (ou torta) = código 2 INTERNO, sem lançar e sem chamar a que existe", async () => {
  for (const deps of [
    undefined,
    null,
    {},
    42,
    { topoDoRamo: "não é função" },
  ]) {
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "INTERNO");
  }
  // só o topo existe: faltam as outras, e nem o topo pode ser lido
  const chamadas = [];
  const r = await executarFrotaNoJob(envBom(), {
    topoDoRamo: async () => {
      chamadas.push("topoDoRamo");
      return SHA;
    },
  });
  exigirDois(r, "INTERNO");
  assertStringIncludes(r.motivo, "commitExiste");
  assertEquals(chamadas, []);
});

Deno.test("exceção inesperada (ambiente com getter que lança) = código 2 INTERNO, nunca lança", async () => {
  const env = envBom();
  Object.defineProperty(env, "FROTA_EM_VOO", {
    enumerable: true,
    get() {
      throw new Error("MARCA-ECO-GETTER");
    },
  });
  const { deps, log } = montarDeps();
  const r = await executarFrotaNoJob(env, deps);
  exigirDois(r, "INTERNO", ["MARCA-ECO-GETTER"]);
  assertEquals(log, []);
  // e o getter no token, que é lido antes de tudo para a varredura de segredo
  const env2 = envBom();
  Object.defineProperty(env2, "GH_TOKEN", {
    enumerable: true,
    get() {
      throw new Error("MARCA-ECO-GETTER-2");
    },
  });
  const r2 = await executarFrotaNoJob(env2, montarDeps().deps);
  exigirDois(r2, "INTERNO", ["MARCA-ECO-GETTER-2"]);
});

Deno.test("ambiente que não é objeto = 2 sem chamar ninguém", async () => {
  for (const env of [undefined, null, "texto", 7]) {
    const { deps, log } = montarDeps();
    const r = await executarFrotaNoJob(env, deps);
    assertEquals(r.ok, false);
    assertEquals(r.codigo, 2);
    assertEquals(log, []);
  }
});

// =========================================================== o topo vivo

Deno.test("topo diferente do sha = 2, e o inventário nem é lido", async () => {
  const outro = "c3".repeat(20);
  const { deps, log, chamadasDoCli } = montarDeps({
    troca: { topoDoRamo: async () => outro },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "TOPO", [outro, SHA]);
  assertStringIncludes(r.motivo, "andou");
  assertEquals(log, ["topoDoRamo"]);
  assertEquals(chamadasDoCli.length, 0);
});

Deno.test("topo ilegível (não é SHA) = 2, sem eco", async () => {
  for (const topo of [
    "MARCA-ECO-TOPO",
    "",
    null,
    undefined,
    123,
    "A1".repeat(20),
  ]) {
    const { deps, log } = montarDeps({
      troca: { topoDoRamo: async () => topo },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "TOPO", ["MARCA-ECO-TOPO"]);
    assertStringIncludes(r.motivo, "SHA de 40", "diz que o topo não é um SHA");
    assertEquals(log, ["topoDoRamo"]);
  }
});

Deno.test("topo com espaço em volta (como o gh devolve) é aceito se for o sha", async () => {
  const { deps } = montarDeps({
    troca: { topoDoRamo: async () => ` ${SHA}\n` },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(r.topo, SHA);
});

Deno.test("a leitura do topo que falha (assíncrona ou síncrona) = 2, sem a mensagem do erro", async () => {
  const falhas = [
    async () => {
      throw new Error("MARCA-ECO-ERRO-DO-GH com ghs_vazado");
    },
    () => {
      throw new Error("MARCA-ECO-ERRO-SINCRONO");
    },
    () => Promise.reject(new Error("MARCA-ECO-ERRO-REJEITADO")),
  ];
  for (const f of falhas) {
    const { deps, log } = montarDeps({ troca: { topoDoRamo: f } });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "TOPO", [
      "MARCA-ECO-ERRO-DO-GH",
      "ghs_vazado",
      "MARCA-ECO-ERRO-SINCRONO",
      "MARCA-ECO-ERRO-REJEITADO",
    ]);
    assertEquals(log, ["topoDoRamo"]);
  }
});

// ===================================================== sha_anterior (git)

Deno.test("sha_anterior que não existe no checkout = 2; só o topo foi lido antes", async () => {
  const { deps, log } = montarDeps({
    troca: { commitExiste: async () => false },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "SHA_ANTERIOR", [SHA_ANTERIOR]);
  assertEquals(log, ["topoDoRamo", "commitExiste"]);
});

Deno.test("commitExiste que devolve outra coisa que `true`, ou que lança = 2", async () => {
  for (const f of [
    async () => "sim",
    async () => 1,
    async () => undefined,
    async () => null,
    async () => {
      throw new Error("MARCA-ECO-GIT");
    },
  ]) {
    const { deps, log } = montarDeps({ troca: { commitExiste: f } });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "SHA_ANTERIOR", ["MARCA-ECO-GIT"]);
    assertEquals(log, ["topoDoRamo", "commitExiste"]);
  }
});

// ================================================ inventário (T6d) e org

Deno.test("org-central inválida (a T6d lança) = 2, a org ao vivo não é consultada", async () => {
  for (const torto of [
    { ...ORG, campoQueNaoExiste: 1 },
    { ...ORG, slug: 123 },
    null,
  ]) {
    const m = mundo();
    m.orgCentral = torto;
    const { deps, chamadasDoCli, log } = montarDeps({ mundoDoTeste: m });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "INVENTARIO");
    assertEquals(chamadasDoCli.length, 0);
    assert(!log.includes("conferirOrgAoVivo"));
  }
});

Deno.test("leitura do cadastro, dos canais ou da org-central que lança = 2, sem a mensagem", async () => {
  for (const nome of ["carregarLojas", "lerCanais", "carregarOrgCentral"]) {
    const { deps, chamadasDoCli, log } = montarDeps({
      troca: {
        [nome]: () => {
          throw new Error("MARCA-ECO-ARQUIVO-TORTO");
        },
      },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "INVENTARIO", ["MARCA-ECO-ARQUIVO-TORTO"]);
    assertEquals(chamadasDoCli.length, 0);
    assert(!log.includes("montarInventarioDoJob"));
  }
});

Deno.test("dois canários: problema do inventário = 2 e nenhuma loja segue", async () => {
  const m = mundo();
  m.canais.canais[UM].canario = true;
  const { deps, chamadasDoCli, log } = montarDeps({ mundoDoTeste: m });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "INVENTARIO");
  assertStringIncludes(r.motivo, "canário");
  assertEquals(chamadasDoCli.length, 0);
  assert(!log.includes("conferirOrgAoVivo"));
});

Deno.test("org sem slug com loja no segredo da org: contradição do cadastro = 2", async () => {
  const m = mundo();
  m.orgCentral = { ...ORG, slug: null };
  const { deps, chamadasDoCli } = montarDeps({ mundoDoTeste: m });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "INVENTARIO");
  assertEquals(chamadasDoCli.length, 0);
});

Deno.test("inventário de uma forma que não é a combinada = 2", async () => {
  const bom = () =>
    montarInventarioDoJob({
      cadastro: mundo().cadastro,
      canais: mundo().canais,
      orgCentral: ORG,
    });
  const tortos = [
    null,
    "texto",
    { ...bom(), lojas: "nao-e-lista" },
    { ...bom(), recusadas: undefined },
    { ...bom(), problemas: undefined },
    { ...bom(), canario: 42 },
    { ...bom(), canario: "curto" },
    { ...bom(), canario: null },
  ];
  const duplicada = bom();
  duplicada.lojas = [...duplicada.lojas, duplicada.lojas[0]];
  tortos.push(duplicada);
  const semRef = bom();
  semRef.lojas = [{ ...semRef.lojas[0], ref: "curto" }];
  tortos.push(semRef);
  for (const inv of tortos) {
    const { deps, chamadasDoCli } = montarDeps({
      troca: { montarInventarioDoJob: () => inv },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "INVENTARIO");
    assertEquals(chamadasDoCli.length, 0);
  }
});

Deno.test("org ao vivo: lista vazia com inventário não vazio = 2 (nunca 'nenhuma loja, pronto')", async () => {
  const { deps, chamadasDoCli } = montarDeps({ lista: "[]" });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "ORG_AO_VIVO");
  assertEquals(chamadasDoCli.length, 1);
});

Deno.test("org ao vivo: lista em que nenhuma loja aparece = 2", async () => {
  const lista = JSON.stringify([projeto(TRES), projeto(IKCOUS)]);
  const { deps } = montarDeps({ lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "ORG_AO_VIVO");
});

Deno.test("org ao vivo: todas as lojas na org errada = 2", async () => {
  const lista = JSON.stringify([
    projeto(UM, OUTRA_ORG),
    projeto(DOIS, OUTRA_ORG),
  ]);
  const { deps } = montarDeps({ lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "ORG_AO_VIVO", [OUTRA_ORG]);
});

Deno.test("org ao vivo: lista ilegível (não JSON, não lista, item sem ref) = 2, sem eco", async () => {
  for (const lista of [
    "MARCA-ECO-LISTA não é json",
    '{"nao":"e lista"}',
    JSON.stringify([{ organization_slug: ORG.slug }]),
    "",
  ]) {
    const { deps } = montarDeps({ lista });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO", ["MARCA-ECO-LISTA"]);
  }
});

Deno.test("org ao vivo: CLI que lança ou sai com erro = 2, sem a mensagem", async () => {
  for (const lista of [
    () => {
      throw new Error("MARCA-ECO-CLI com sbp_tokenvazado");
    },
    () => ({ stdout: "x", code: 1 }),
  ]) {
    const { deps } = montarDeps({ lista });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO", ["MARCA-ECO-CLI", "sbp_tokenvazado"]);
  }
});

Deno.test("a org ao vivo que lança (a dependência toda) = 2, sem a mensagem", async () => {
  const { deps } = montarDeps({
    troca: {
      conferirOrgAoVivo: () => {
        throw new Error("MARCA-ECO-ORG-LANCOU");
      },
    },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "ORG_AO_VIVO", ["MARCA-ECO-ORG-LANCOU"]);
});

Deno.test("o detalhe da org ao vivo que ecoa o token não chega ao motivo (varredura de segredo)", async () => {
  const { deps } = montarDeps({
    troca: {
      conferirOrgAoVivo: async () => ({
        ok: false,
        motivo: "INVENTARIO_INVALIDO",
        detalhe: `deu ruim com ${TOKEN_LOJAS} e com ${TOKEN_GH} no meio`,
      }),
    },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "ORG_AO_VIVO");
  assertStringIncludes(r.motivo, "deu ruim");
});

// ================================================== recusadas = alerta

Deno.test("loja fora da org ao vivo: ALERTA (não derruba); a que ficou segue", async () => {
  const lista = JSON.stringify([projeto(UM), projeto(DOIS, OUTRA_ORG)]);
  const { deps } = montarDeps({ lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(projetosDe(r.inventario.lojas), ["loja-um"]);
  const alerta = r.alertas.find((a) => a.tipo === "FORA_DA_ORG_AO_VIVO");
  assert(alerta, `alertas: ${JSON.stringify(r.alertas)}`);
  assertEquals(
    alerta.recusadas.map((x) => [x.projeto, x.ref, x.motivo]),
    [["loja-dois", DOIS, "FORA_DA_ORG"]],
  );
  assertEquals(typeof alerta.mensagem, "string");
  // a recusada ao vivo também consta das recusadas do inventário
  assert(
    r.inventario.recusadas.some(
      (x) => x.ref === DOIS && x.motivo === "FORA_DA_ORG",
    ),
  );
  // o nome da outra org nunca é impresso (a T6e já não o põe)
  assert(!JSON.stringify(r).includes(OUTRA_ORG));
});

Deno.test("loja do cadastro recusada por motivo que não é o esperado: ALERTA; IKCOUS/Savy não são", async () => {
  const m = mundo();
  m.cadastro.lojas["loja-legada"] = assinante(
    "loja-legada",
    TRES,
    "SUPABASE_ACCESS_TOKEN_LEGADA",
    "Legada",
  );
  m.canais.canais[TRES] = canal("Legada", "loja-legada");
  const { deps } = montarDeps({ mundoDoTeste: m });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(projetosDe(r.inventario.lojas), ["loja-um", "loja-dois"]);
  const alerta = r.alertas.find((a) => a.tipo === "RECUSADAS_DO_CADASTRO");
  assert(alerta, `alertas: ${JSON.stringify(r.alertas)}`);
  assertEquals(
    alerta.recusadas.map((x) => x.ref),
    [TRES],
    "só a inesperada; IKCOUS e Savy (NUNCA_NO_JOB) não entram no alerta",
  );
});

Deno.test("os dois alertas juntos, na ordem: cadastro, depois ao vivo", async () => {
  const m = mundo();
  m.cadastro.lojas["loja-legada"] = assinante(
    "loja-legada",
    TRES,
    "SUPABASE_ACCESS_TOKEN_LEGADA",
  );
  m.canais.canais[TRES] = canal("Legada", "loja-legada");
  const lista = JSON.stringify([projeto(UM), projeto(DOIS, OUTRA_ORG)]);
  const { deps } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(
    r.alertas.map((a) => a.tipo),
    ["RECUSADAS_DO_CADASTRO", "FORA_DA_ORG_AO_VIVO"],
  );
});

// ======================== o canário e as lojas que nunca se tocam (espião)

Deno.test("o canário só em `inventario.canario`: nunca em `lojas`, nem no que a org ao vivo recebe", async () => {
  const { deps, args } = montarDeps();
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(r.inventario.canario, IKCOUS);
  assert(!refsDe(r.inventario.lojas).includes(IKCOUS));
  for (const [{ lojas }] of args.conferirOrgAoVivo)
    assert(!refsDe(lojas).includes(IKCOUS), "o canário foi à org ao vivo");
});

Deno.test("IKCOUS e Savy com o segredo da org: nunca chegam a nenhuma lista de lojas", async () => {
  const m = mundo();
  m.cadastro.lojas["ikcous-publicada"].segredoDoToken = DA_ORG;
  m.cadastro.lojas.savy.segredoDoToken = DA_ORG;
  // e a org ao vivo até "confirma" as duas: o filtro tem de ter vindo antes
  const lista = JSON.stringify([
    projeto(UM),
    projeto(DOIS),
    projeto(IKCOUS),
    projeto(SAVY),
  ]);
  const { deps, args } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  for (const lojas of [
    r.inventario.lojas,
    ...args.conferirOrgAoVivo.map(([a]) => a.lojas),
  ]) {
    assertEquals(refsDe(lojas), [UM, DOIS]);
    for (const proibida of [IKCOUS, SAVY])
      assert(
        !refsDe(lojas).includes(proibida),
        `${proibida} numa lista de lojas`,
      );
  }
});

Deno.test("loja de teste (Almeida) com nome neutro e o segredo da org: nunca entra", async () => {
  const m = mundo();
  m.cadastro.lojas["loja-neutra"] = assinante("loja-neutra", ALMEIDA, DA_ORG);
  m.canais.canais[ALMEIDA] = canal("Neutra", "loja-neutra");
  const lista = JSON.stringify([projeto(UM), projeto(DOIS), projeto(ALMEIDA)]);
  const { deps, args } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(refsDe(r.inventario.lojas), [UM, DOIS]);
  assertEquals(refsDe(args.conferirOrgAoVivo[0][0].lojas), [UM, DOIS]);
});

Deno.test("0 lojas na org é pré-checagem VÁLIDA (a T6v-2 diz PRONTA, sem tocar ninguém)", async () => {
  const cheio = mundo();
  const sem = (obj, chaves) =>
    Object.fromEntries(
      Object.entries(obj).filter(([k]) => !chaves.includes(k)),
    );
  const m = {
    ...cheio,
    cadastro: { lojas: sem(cheio.cadastro.lojas, ["loja-um", "loja-dois"]) },
    canais: { canais: sem(cheio.canais.canais, [UM, DOIS]) },
  };
  const { deps, chamadasDoCli } = montarDeps({ mundoDoTeste: m });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(r.inventario.lojas, []);
  assertEquals(r.inventario.canario, IKCOUS);
  assertEquals(r.alertas, []);
  assertEquals(
    chamadasDoCli.length,
    0,
    "com 0 lojas não há o que conferir ao vivo",
  );
});

// ============================ guardas de profundidade (dependência mente)

const inventarioReal = () => {
  const m = mundo();
  return montarInventarioDoJob({
    cadastro: m.cadastro,
    canais: m.canais,
    orgCentral: ORG,
  });
};

for (const [nome, ref] of [
  ["IKCOUS", IKCOUS],
  ["Savy", SAVY],
  ["Almeida", ALMEIDA],
]) {
  Deno.test(`dependência que devolve ${nome} em \`lojas\` = 2, a org ao vivo nem é chamada`, async () => {
    const inv = inventarioReal();
    inv.lojas.push({ ref, projeto: "intrusa", canal: {} });
    const { deps, chamadasDoCli, log } = montarDeps({
      troca: { montarInventarioDoJob: () => inv },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "INVENTARIO");
    assertEquals(chamadasDoCli.length, 0);
    assert(!log.includes("conferirOrgAoVivo"));
  });
}

Deno.test("dependência que devolve o canário dentro de `lojas` = 2 (canário que NÃO é da lista fixa)", async () => {
  // o canário é uma loja comum: só a regra "canário nunca em lojas" o segura
  const inv = inventarioReal();
  inv.canario = TRES;
  inv.lojas.push({ ref: TRES, projeto: "canario-comum", canal: {} });
  const { deps, chamadasDoCli } = montarDeps({
    troca: { montarInventarioDoJob: () => inv },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  exigirDois(r, "INVENTARIO");
  assertStringIncludes(r.motivo, "canário");
  assertEquals(chamadasDoCli.length, 0);
});

Deno.test("a org ao vivo que devolve loja que não estava no inventário = 2", async () => {
  for (const intrusa of [IKCOUS, SAVY, TRES]) {
    const { deps } = montarDeps({
      troca: {
        conferirOrgAoVivo: async ({ lojas }) => ({
          ok: true,
          motivo: null,
          lojas: [...lojas, { ref: intrusa, projeto: "intrusa" }],
          recusadas: [],
        }),
      },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO");
  }
});

Deno.test("a org ao vivo que devolve ok com NENHUMA loja confirmada (inventário não vazio) = 2", async () => {
  const respostas = [
    // nada confirmado, nada recusado: as lojas sumiram
    { ok: true, motivo: null, lojas: [], recusadas: [] },
    // nada confirmado, TODAS recusadas: "nenhuma loja aparece" é leitura ruim,
    // nunca "nenhuma loja a fazer, PRONTA"
    {
      ok: true,
      motivo: null,
      lojas: [],
      recusadas: [
        { ref: UM, projeto: "loja-um", motivo: "FORA_DA_ORG" },
        { ref: DOIS, projeto: "loja-dois", motivo: "FORA_DA_ORG" },
      ],
    },
  ];
  for (const resposta of respostas) {
    const { deps } = montarDeps({
      troca: { conferirOrgAoVivo: async () => resposta },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO");
  }
  const { deps } = montarDeps({
    troca: { conferirOrgAoVivo: async () => respostas[1] },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertStringIncludes(r.motivo, "nenhuma loja");
});

Deno.test("a org ao vivo que deixa uma loja sumir (nem confirmada nem recusada), ou a conta duas vezes = 2", async () => {
  const doRef = (ref) => ({ ref, projeto: `p-${ref}` });
  const respostas = [
    // DOIS some
    { ok: true, motivo: null, lojas: [{ ref: UM }], recusadas: [] },
    // UM confirmada e recusada ao mesmo tempo
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }, { ref: DOIS }],
      recusadas: [doRef(UM)],
    },
    // UM confirmada duas vezes
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }, { ref: UM }],
      recusadas: [],
    },
    // recusada que não era do inventário
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }, { ref: DOIS }],
      recusadas: [doRef(TRES)],
    },
    // a conta fecha (2 = 2), mas uma confirmada é de fora: TROCOU DOIS por IKCOUS
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }, { ref: IKCOUS }],
      recusadas: [],
    },
    // a conta fecha, mas a recusada é de fora: TROCOU DOIS por TRES
    { ok: true, motivo: null, lojas: [{ ref: UM }], recusadas: [doRef(TRES)] },
  ];
  for (const resposta of respostas) {
    const { deps } = montarDeps({
      troca: { conferirOrgAoVivo: async () => resposta },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO");
  }
});

Deno.test("a org ao vivo com resposta torta (sem lojas, sem recusadas, nula) = 2", async () => {
  for (const resposta of [
    null,
    "ok",
    { ok: true, lojas: "x", recusadas: [] },
    { ok: true, lojas: [], recusadas: "x" },
    { ok: true },
    { motivo: "INVENTARIO_INVALIDO" },
  ]) {
    const { deps } = montarDeps({
      troca: { conferirOrgAoVivo: async () => resposta },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO");
  }
});

// ===================================================================
// T6v-1b — a recusa só é "esperada" quando a PRÓPRIA LOJA confirma o motivo.
// (Bloqueio do revisor Opus na T6v-1: o filtro olhava só o TEXTO do motivo.)
// ===================================================================

const BRAND_MELIZ = "htblgvlosaihdgckokld";
const SPACE = "bgwpxpcbffxazrxjduns";
const REF_ALMEIDA_MODAS = "mmmmmmmmmmnnnnnnnnnn";
const REF_CLONE = "ppppppppppqqqqqqqqqq";
const REF_OUTRO = "rrrrrrrrrrssssssssss";

const alertaDoCadastro = (r) =>
  r.alertas.find((a) => a.tipo === "RECUSADAS_DO_CADASTRO");

/** O inventário REAL da T6d com mais uma recusa (a dependência "diz" que recusou). */
function inventarioComRecusa(extra) {
  const inv = inventarioReal();
  inv.recusadas.push(extra);
  return inv;
}

Deno.test("CASO A: assinante real 'almeida-modas' (ref comum, segredo da org): ENTRA no job, sem recusa e sem alerta (o NOME não recusa mais ninguém; era o defeito de 02/12)", async () => {
  const m = mundo();
  m.cadastro.lojas["almeida-modas"] = assinante(
    "almeida-modas",
    REF_ALMEIDA_MODAS,
    DA_ORG,
    "Almeida Modas",
  );
  m.canais.canais[REF_ALMEIDA_MODAS] = canal("Almeida Modas", "almeida-modas");
  const lista = JSON.stringify([
    projeto(UM),
    projeto(DOIS),
    projeto(REF_ALMEIDA_MODAS),
  ]);
  const { deps } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(refsDe(r.inventario.lojas), [UM, DOIS, REF_ALMEIDA_MODAS]);
  assertEquals(
    r.inventario.recusadas.find((x) => x.ref === REF_ALMEIDA_MODAS),
    undefined,
  );
  assertEquals(r.alertas, []);
});

Deno.test("CASO A2: loja real com refDasFunctions igual ao da Space (ref do banco comum, segredo da org): fora do job, mas COM alerta (o ref das functions é onde o deploy cai)", async () => {
  const m = mundo();
  m.cadastro.lojas["loja-clone"] = {
    ...assinante("loja-clone", REF_CLONE, DA_ORG, "Loja Clone"),
    refDasFunctions: SPACE,
  };
  m.canais.canais[REF_CLONE] = canal("Loja Clone", "loja-clone");
  const lista = JSON.stringify([
    projeto(UM),
    projeto(DOIS),
    projeto(REF_CLONE),
  ]);
  const { deps } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(refsDe(r.inventario.lojas), [UM, DOIS]);
  const recusa = r.inventario.recusadas.find((x) => x.ref === REF_CLONE);
  assertEquals(recusa?.motivo, "LOJA_DE_TESTE");
  const alerta = alertaDoCadastro(r);
  assert(alerta, `alertas: ${JSON.stringify(r.alertas)}`);
  assertEquals(
    alerta.recusadas.map((x) => [x.ref, x.motivo]),
    [[REF_CLONE, "LOJA_DE_TESTE"]],
  );
  assertStringIncludes(alerta.mensagem, REF_CLONE);
  assertStringIncludes(alerta.mensagem, "LOJA_DE_TESTE");
});

Deno.test("CASO B: loja real com refDasFunctions igual ao da IKCOUS (segredo da org): fora do job, mas COM alerta", async () => {
  const m = mundo();
  m.cadastro.lojas["loja-clone"] = {
    ...assinante("loja-clone", REF_CLONE, DA_ORG, "Loja Clone"),
    refDasFunctions: IKCOUS,
  };
  m.canais.canais[REF_CLONE] = canal("Loja Clone", "loja-clone");
  const lista = JSON.stringify([
    projeto(UM),
    projeto(DOIS),
    projeto(REF_CLONE),
  ]);
  const { deps } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(refsDe(r.inventario.lojas), [UM, DOIS]);
  const recusa = r.inventario.recusadas.find((x) => x.ref === REF_CLONE);
  assertEquals(recusa?.motivo, "NUNCA_NO_JOB");
  const alerta = alertaDoCadastro(r);
  assert(alerta, `alertas: ${JSON.stringify(r.alertas)}`);
  assertEquals(
    alerta.recusadas.map((x) => [x.ref, x.motivo]),
    [[REF_CLONE, "NUNCA_NO_JOB"]],
  );
  assertStringIncludes(alerta.mensagem, REF_CLONE);
});

Deno.test("as 5 lojas da lista fixa, por REF (nome neutro e segredo da org): fora de `lojas` e SEM alerta", async () => {
  const m = mundo();
  m.cadastro.lojas["ikcous-publicada"].segredoDoToken = DA_ORG;
  m.cadastro.lojas.savy.segredoDoToken = DA_ORG;
  for (const [nome, ref] of [
    ["neutra-a", ALMEIDA],
    ["neutra-b", BRAND_MELIZ],
    ["neutra-c", SPACE],
  ]) {
    m.cadastro.lojas[nome] = assinante(nome, ref, DA_ORG);
    m.canais.canais[ref] = canal(nome, nome);
  }
  const lista = JSON.stringify(
    [UM, DOIS, IKCOUS, SAVY, ALMEIDA, BRAND_MELIZ, SPACE].map((x) =>
      projeto(x),
    ),
  );
  const { deps, args } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(refsDe(r.inventario.lojas), [UM, DOIS]);
  assertEquals(refsDe(args.conferirOrgAoVivo[0][0].lojas), [UM, DOIS]);
  assertEquals(
    r.inventario.recusadas.map((x) => x.ref).sort(),
    [IKCOUS, SAVY, ALMEIDA, BRAND_MELIZ, SPACE].sort(),
    "as cinco constam das recusadas",
  );
  assertEquals(r.alertas, []);
});

Deno.test("loja de teste da lista fixa que TAMBÉM tem 'almeida' no nome: recusa esperada, sem alerta", async () => {
  const m = mundo();
  m.cadastro.lojas["almeida-store"] = assinante(
    "almeida-store",
    ALMEIDA,
    DA_ORG,
    "Almeida Store",
  );
  m.canais.canais[ALMEIDA] = canal("Almeida Store", "almeida-store");
  const lista = JSON.stringify([projeto(UM), projeto(DOIS), projeto(ALMEIDA)]);
  const { deps } = montarDeps({ mundoDoTeste: m, lista });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(refsDe(r.inventario.lojas), [UM, DOIS]);
  assertEquals(r.alertas, []);
});

Deno.test("canário COMUM (não é da lista fixa): CANARIO esperado quando o ref é o do canário, sem alerta", async () => {
  const m = mundo();
  m.canais.canais[IKCOUS].canario = false;
  m.canais.canais[UM].canario = true;
  const { deps } = montarDeps({ mundoDoTeste: m });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
  assertEquals(r.inventario.canario, UM);
  assertEquals(refsDe(r.inventario.lojas), [DOIS]);
  assert(
    r.inventario.recusadas.some((x) => x.ref === UM && x.motivo === "CANARIO"),
  );
  assertEquals(r.alertas, []);
});

// A dependência diz "recusei por X" para uma loja que NÃO confirma X: alerta.
const RECUSAS_QUE_A_LOJA_NAO_CONFIRMA = [
  [
    "NUNCA_NO_JOB com ref comum",
    { projeto: "x", ref: REF_OUTRO, motivo: "NUNCA_NO_JOB", detalhe: "d" },
  ],
  [
    "LOJA_DE_TESTE com ref comum",
    { projeto: "x", ref: REF_OUTRO, motivo: "LOJA_DE_TESTE", detalhe: "d" },
  ],
  [
    "CANARIO de uma loja que não é o canário",
    { projeto: "x", ref: REF_OUTRO, motivo: "CANARIO", detalhe: "d" },
  ],
  [
    "NUNCA_NO_JOB sem ref (null)",
    { projeto: "x", ref: null, motivo: "NUNCA_NO_JOB", detalhe: "d" },
  ],
  [
    "LOJA_DE_TESTE com ref __proto__ (herdado, não da lista)",
    { projeto: "x", ref: "__proto__", motivo: "LOJA_DE_TESTE", detalhe: "d" },
  ],
  [
    "NUNCA_NO_JOB com ref constructor (herdado, não da lista)",
    { projeto: "x", ref: "constructor", motivo: "NUNCA_NO_JOB", detalhe: "d" },
  ],
  [
    "CANARIO sem ref (null)",
    { projeto: "x", ref: null, motivo: "CANARIO", detalhe: "d" },
  ],
  [
    "FORA_DA_ORG de uma loja da lista fixa (outro motivo nunca é esperado)",
    { projeto: "x", ref: IKCOUS, motivo: "FORA_DA_ORG", detalhe: "d" },
  ],
  [
    "motivo que não existe, de uma loja da lista fixa",
    { projeto: "x", ref: SAVY, motivo: "MARCA-MOTIVO-NOVO", detalhe: "d" },
  ],
];

for (const [nome, extra] of RECUSAS_QUE_A_LOJA_NAO_CONFIRMA) {
  Deno.test(`recusa que a loja não confirma (${nome}): ALERTA`, async () => {
    const inv = inventarioComRecusa(extra);
    const { deps } = montarDeps({
      troca: { montarInventarioDoJob: () => inv },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    assertEquals(r.ok, true, JSON.stringify(r).slice(0, 300));
    const alerta = alertaDoCadastro(r);
    assert(alerta, `sem alerta: ${JSON.stringify(r.alertas)}`);
    assertEquals(
      alerta.recusadas.map((x) => x.motivo),
      [extra.motivo],
      "só a que a loja não confirma entra no alerta (IKCOUS e Savy do mundo, não)",
    );
  });
}

Deno.test("recusa esperada e não esperada juntas: o alerta leva SÓ a não esperada", async () => {
  const inv = inventarioComRecusa({
    projeto: "x",
    ref: REF_OUTRO,
    motivo: "NUNCA_NO_JOB",
    detalhe: "d",
  });
  const { deps } = montarDeps({ troca: { montarInventarioDoJob: () => inv } });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(
    alertaDoCadastro(r).recusadas.map((x) => x.ref),
    [REF_OUTRO],
  );
});

// ----------------------------------------------- lacunas anotadas pelo revisor

Deno.test("R10: topo que difere do sha só no fim (ou só depois dos 12 primeiros) = 2", async () => {
  const fim = `${SHA.slice(0, 39)}${SHA.endsWith("1") ? "2" : "1"}`;
  const meio = `${SHA.slice(0, 12)}${SHA[12] === "f" ? "e" : "f"}${SHA.slice(13)}`;
  for (const topo of [fim, meio]) {
    assertEquals(topo.length, 40);
    assert(topo !== SHA);
    const { deps, log } = montarDeps({
      troca: { topoDoRamo: async () => topo },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "TOPO", [topo]);
    assertStringIncludes(r.motivo, "andou");
    assertEquals(log, ["topoDoRamo"]);
  }
});

Deno.test("R06: o código do erro da dependência só aparece se for número ou NOME em maiúsculas", async () => {
  const comCodigo = (code) => () => {
    throw Object.assign(new Error("MARCA-ECO-MENSAGEM"), { code });
  };
  // texto que não é nome de erro: nunca chega ao motivo
  for (const code of [
    "MARCA-ECO-CODE com espaço e ghs_vazado",
    "enoent",
    "ENOENT\nMARCA-ECO-LINHA",
    "A".repeat(31),
    "",
  ]) {
    const { deps } = montarDeps({ troca: { topoDoRamo: comCodigo(code) } });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "TOPO", [
      "MARCA-ECO",
      "ghs_vazado",
      "enoent",
      "A".repeat(31),
    ]);
    assert(!r.motivo.includes("(código"), "texto não é número");
  }
  // o que é nome ou número de erro aparece
  for (const [code, esperado] of [
    ["ENOENT", "(ENOENT)"],
    ["ERR_X", "(ERR_X)"],
    [128, "(código 128)"],
  ]) {
    const { deps } = montarDeps({ troca: { topoDoRamo: comCodigo(code) } });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "TOPO", ["MARCA-ECO-MENSAGEM"]);
    assertStringIncludes(r.motivo, esperado);
  }
});

Deno.test("R01/R02: a org ao vivo que mistura confirmada, recusada repetida e loja que sumiu = 2", async () => {
  const doRef = (ref) => ({ ref, projeto: `p-${ref}`, motivo: "FORA_DA_ORG" });
  const respostas = [
    // UM confirmada e TAMBÉM recusada, e DOIS sumiu: a conta (1+1) fecha com 2
    { ok: true, motivo: null, lojas: [{ ref: UM }], recusadas: [doRef(UM)] },
    // DOIS recusada duas vezes, UM confirmada: a conta por conjunto (1+1) fecha
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }],
      recusadas: [doRef(DOIS), doRef(DOIS)],
    },
    // UM confirmada duas vezes e DOIS recusada: a conta por conjunto (1+1) fecha
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }, { ref: UM }],
      recusadas: [doRef(DOIS)],
    },
    // DOIS confirmada e recusada duas vezes
    {
      ok: true,
      motivo: null,
      lojas: [{ ref: UM }, { ref: DOIS }],
      recusadas: [doRef(DOIS), doRef(DOIS)],
    },
  ];
  for (const resposta of respostas) {
    const { deps } = montarDeps({
      troca: { conferirOrgAoVivo: async () => resposta },
    });
    const r = await executarFrotaNoJob(envBom(), deps);
    exigirDois(r, "ORG_AO_VIVO");
  }
});

Deno.test("R08: as lojas do estado são as DO INVENTÁRIO, não os objetos que a org ao vivo devolveu", async () => {
  const m = mundo();
  const inv = montarInventarioDoJob({
    cadastro: m.cadastro,
    canais: m.canais,
    orgCentral: m.orgCentral,
  });
  const { deps } = montarDeps({
    troca: {
      montarInventarioDoJob: () => inv,
      // a org confirma os mesmos refs, mas devolve objetos "enxutos" e outros
      conferirOrgAoVivo: async ({ lojas }) => ({
        ok: true,
        motivo: null,
        lojas: lojas.map((l) => ({ ref: l.ref, projeto: "MARCA-DA-ORG" })),
        recusadas: [],
      }),
    },
  });
  const r = await executarFrotaNoJob(envBom(), deps);
  assertEquals(r.ok, true);
  assertEquals(r.inventario.lojas, inv.lojas);
  assert(
    r.inventario.lojas.every((l) => l.projeto !== "MARCA-DA-ORG" && l.canal),
    "o estado trouxe o objeto da org ao vivo em vez do da T6d",
  );
  // e o array do estado nunca é o do inventário
  assert(r.inventario.lojas !== inv.lojas);
  assert(r.inventario.recusadas !== inv.recusadas);
});

// ======================================== o arquivo não roda ao importar

const CAMINHO = new URL("../scripts/frota/frota-no-job.mjs", import.meta.url);

Deno.test("importar o arquivo não roda nada nem fixa código de saída", async () => {
  const filho = new Deno.Command("node", {
    args: [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(CAMINHO.href)}); console.log("IMPORTADO:" + String(process.exitCode));`,
    ],
    stdout: "piped",
    stderr: "piped",
  });
  const saida = await filho.output();
  const texto = new TextDecoder().decode(saida.stdout);
  assertEquals(saida.code, 0, new TextDecoder().decode(saida.stderr));
  assertEquals(texto.trim(), "IMPORTADO:undefined");
});

Deno.test("rodado direto SEM as entradas FROTA_* (só os tokens), sai com 2 antes de montar qualquer dependência real e não ecoa token (o main é da T6v-4)", async () => {
  // de propósito SEM FROTA_*: o `main` real recusa na etapa ENTRADAS; com o
  // ambiente completo ele rodaria a frota de verdade (gh, supabase)
  const { FROTA_SHA, FROTA_SHA_ANTERIOR, FROTA_CANARIO_PROVA, ...semEntradas } =
    envBom();
  void FROTA_SHA;
  void FROTA_SHA_ANTERIOR;
  void FROTA_CANARIO_PROVA;
  const filho = new Deno.Command("node", {
    args: [
      decodeURIComponent(CAMINHO.pathname).replace(/^\/([A-Za-z]:)/, "$1"),
    ],
    // o ambiente do job por cima do herdado (o PATH tem de achar o node)
    env: { ...semEntradas, PATH: Deno.env.get("PATH") ?? "" },
    stdout: "piped",
    stderr: "piped",
  });
  const saida = await filho.output();
  assertEquals(saida.code, 2);
  const erro = new TextDecoder().decode(saida.stderr);
  assertStringIncludes(erro, "ENTRADAS");
  assert(!erro.includes(TOKEN_GH) && !erro.includes(TOKEN_LOJAS));
});
