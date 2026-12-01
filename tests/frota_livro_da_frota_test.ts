// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes do próprio arquivo e de mapas fechados dos dublês. */
/**
 * scripts/frota/orquestrador/livro-da-frota.mjs — o release (publicar-release.mjs)
 * junta o livro.json do ÚLTIMO frota.yml com sucesso, e só se a ORIGEM do
 * artefato estiver provada (E2 T9, PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * A CONFIANÇA vem das condições sobre o run e a árvore, nunca do conteúdo do
 * artefato (o job que o escreve roda código do repositório). Cada condição tem
 * o seu teste de recusa, e o mutante que a tira cai:
 *   path = .github/workflows/frota.yml · event = workflow_dispatch · head_branch
 *   = a base · head_sha = a versão · status completed + conclusion success ·
 *   run_attempt 1 · árvore de frota.yml + orquestrador/ + frota-no-job.mjs
 *   igual à do topo · artefato do PRÓPRIO run, com o nome certo, não expirado ·
 *   manifesto e hashes batendo.
 * Os buracos pedidos: run de outro ramo/workflow/motor com o mesmo SHA; mais de
 * um sucesso (vale o mais novo); artefato expirado (sem voltar ao mais velho);
 * livro em outro formato; paginação da lista; sha_anterior diferente (não
 * decide nada). Nada de rede: `gh`, git e relógio são dublês, e o livro do
 * artefato é gravado pelo criarLivro de verdade.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import {
  CAMINHOS_DO_MOTOR_DA_FROTA,
  CAMINHO_DO_FROTA,
  ESCRITORES_MAXIMOS,
  PAGINAS_MAXIMAS,
  POR_PAGINA,
  carregarLivroDaFrota,
  criarFonteDaFrota,
  descreverLivroDaFrota,
  nomeDoArtefatoDaFrota,
} from "../scripts/frota/orquestrador/livro-da-frota.mjs";
import {
  ARQUIVO_DO_LIVRO,
  ID_BASE_DO_LIVRO,
  criarLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import {
  dependenciasReais,
  prontidaoDaLoja,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "a".repeat(40); // a versão
const OUTRO_SHA = "b".repeat(40);
const TOPO = "d".repeat(40);
const BASE_SERVIDA = "c".repeat(40);
const RAMO = "claude/app-major-upgrade-wmc8x2";
const REF = "abcdefghijabcdefghij";
const PROJETO = "loja-a";
const CONSULTA = "9a-fixture-aplicado";
const VERSAO = "20261201000000";
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const FROTA = "frota.yml";
const MIN = 60_000;
const HORA = 3_600_000;
const DIA = 24 * HORA;
const T0 = Date.parse("2026-12-01T12:00:00Z");
const AGORA = T0;
const TITULO = `conferir ${CONSULTA} em ${PROJETO}`;
const R = 46_300_000_001; // o frota.yml que escreveu o livro
const CAMINHOS_DO_MOTOR = [
  ".github/workflows/frota.yml",
  "scripts/frota/orquestrador",
  "scripts/frota/frota-no-job.mjs",
];

const iso = (ms) => new Date(ms).toISOString();
const valorDe = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const hash = (texto) => createHash("sha256").update(texto).digest("hex");
const tamanho = (texto) => new TextEncoder().encode(texto).length;
const existe = (p) => {
  try {
    Deno.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
/** O nome do artefato, escrito aqui de novo (o oráculo não é o módulo testado). */
const nomeDe = (sha, id) => `frota-${sha}-run${id}-t1`;

// ------------------------------------------------------------ dados

/** Um run no formato do REST (`GET …/actions/workflows/frota.yml/runs`). */
const runRest = (id, criadoEm, over = {}) => ({
  id,
  path: ".github/workflows/frota.yml",
  event: "workflow_dispatch",
  head_branch: RAMO,
  head_sha: SHA,
  status: "completed",
  conclusion: "success",
  run_attempt: 1,
  created_at: iso(criadoEm),
  updated_at: iso(criadoEm + 20 * MIN),
  display_title: `frota ${SHA.slice(0, 12)}`,
  ...over,
});

/** O mesmo run no formato do `gh run list --json` (o que a evidência combinada lê). */
const runDaLista = (r) => ({
  databaseId: r.id,
  displayTitle: r.display_title ?? "frota",
  headSha: r.head_sha,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  conclusion: r.status === "completed" ? r.conclusion : "",
  status: r.status,
});

/** O artefato de um run, como o REST o lista. */
const artefatoRest = (runId, over = {}) => ({
  id: 7_000_000 + (runId % 1_000_000),
  name: nomeDe(SHA, runId),
  expired: false,
  expires_at: iso(AGORA + 5 * DIA),
  size_in_bytes: 4096,
  workflow_run: { id: runId, head_branch: RAMO, head_sha: SHA },
  ...over,
});

const veredito = (sha) =>
  `passo 1\nVEREDITO-CONSULTA consulta=${CONSULTA} ref=${REF} sha=${sha} linhas=5 ok_false=0 ok_nao_booleano=0 rol=ok\nfim\n`;

/**
 * O livro v2 de verdade: o criarLivro registra os `escritores` e conclui uma
 * prova virtual em `quando`. Devolve o livro.json, os logs/<id>.log (o v2 guarda
 * o log em arquivo) e o id da prova.
 */
function livroComProva({
  headSha = SHA,
  quando = T0 - 20 * MIN,
  escritores = [],
} = {}) {
  const dir = Deno.makeTempDirSync({ prefix: "lf-livro-" });
  const relogio = { t: quando, agora: () => relogio.t };
  const livro = criarLivro({
    caminho: path.join(dir, ARQUIVO_DO_LIVRO),
    relogio,
  });
  for (const id of escritores) {
    try {
      // um número é o run na tentativa 1; um objeto traz a tentativa
      livro.registrarEscritor(
        typeof id === "number" ? { runId: id, attempt: 1 } : id,
      );
    } catch {
      // id que o livro recusa (teste de manifesto torto): o livro fica sem ele
    }
  }
  const run = livro.registrar({
    workflow: CONFERIR,
    displayTitle: TITULO,
    headSha,
    inputs: { consulta: CONSULTA, projeto: PROJETO, expected_sha: headSha },
  });
  relogio.t += 20_000;
  livro.concluir(run.databaseId, {
    conclusion: "success",
    log: veredito(headSha),
  });
  livro.encerrar();
  const logs = {};
  const pastaDosLogs = path.join(dir, "logs");
  for (const nome of Deno.readDirSync(pastaDosLogs))
    logs[`logs/${nome.name}`] = Deno.readTextFileSync(
      path.join(pastaDosLogs, nome.name),
    );
  return {
    texto: Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO)),
    logs,
    proofId: run.databaseId,
    comecoDaProva: quando,
  };
}

/** Os arquivos de um artefato bom do run `runId`, com o manifesto conferindo. */
function arquivosDoArtefato({
  runId = R,
  sha = SHA,
  escritores = [],
  // o livro: o objeto de livroComProva, ou o TEXTO do livro.json à mão. O
  // padrão é um livro v2 cujos escritores são os do manifesto.
  livro = livroComProva({ escritores: escritores.map((e) => e.runId) }),
  extras = {},
  cabecalho = {},
} = {}) {
  const arquivos = {
    "livro.json": typeof livro === "string" ? livro : livro.texto,
    "diario.json": '{"versao":1}\n',
    ...(typeof livro === "string" ? {} : livro.logs),
    ...extras,
  };
  const manifesto = {
    versao: 1,
    sha,
    runId,
    attempt: 1,
    escritores,
    arquivos: Object.fromEntries(
      Object.entries(arquivos).map(([nome, t]) => [
        nome,
        { sha256: hash(t), bytes: tamanho(t) },
      ]),
    ),
    ...cabecalho,
  };
  return {
    ...arquivos,
    "manifesto.json": `${JSON.stringify(manifesto, null, 2)}\n`,
  };
}

function escrever(dir, arquivos) {
  for (const [rel, texto] of Object.entries(arquivos)) {
    const destino = path.join(dir, ...rel.split("/"));
    Deno.mkdirSync(path.dirname(destino), { recursive: true });
    Deno.writeTextFileSync(destino, texto);
  }
}

// ------------------------------------------------------------ o gh falso

/**
 * Dublê do `gh`: `api` serve os runs do frota.yml (com os filtros do REST e a
 * paginação, a menos que `ignoraFiltros`), os artefatos de cada run e o run por
 * id; `run download` escreve os arquivos do artefato na pasta pedida; `run
 * list` e `run view --log` são o que a evidência combinada lê.
 */
function ghFalso(cfg = {}) {
  const chamadas = [];
  const listaDoFrota = cfg.runs ?? [];
  const resposta = (caminho) => {
    const url = new URL(`https://api.invalido/${caminho}`);
    const partes = url.pathname.split("/").filter(Boolean);
    assertEquals(`${partes[1]}/${partes[2]}`, REPO_DA_FROTA);
    const resto = partes.slice(3).join("/");
    const q = (k) => url.searchParams.get(k);
    if (resto === "actions/workflows/frota.yml/runs") {
      let lista = [...listaDoFrota];
      if (!cfg.ignoraFiltros) {
        if (q("event")) lista = lista.filter((r) => r.event === q("event"));
        if (q("branch"))
          lista = lista.filter((r) => r.head_branch === q("branch"));
        if (q("head_sha"))
          lista = lista.filter((r) => r.head_sha === q("head_sha"));
        if (q("status"))
          lista = lista.filter(
            (r) => r.conclusion === q("status") || r.status === q("status"),
          );
      }
      const por = Number(q("per_page"));
      const pagina = Number(q("page") ?? 1);
      assertEquals(por, POR_PAGINA_ESPERADA);
      return {
        total_count: cfg.totalCount ?? lista.length,
        workflow_runs: lista.slice((pagina - 1) * por, pagina * por),
      };
    }
    let m = /^actions\/runs\/(\d+)\/artifacts$/.exec(resto);
    if (m) {
      const todos = cfg.artefatos?.[m[1]] ?? [];
      const por = Number(q("per_page"));
      const pagina = Number(q("page") ?? 1);
      return {
        total_count: todos.length,
        artifacts: todos.slice((pagina - 1) * por, pagina * por),
      };
    }
    m = /^actions\/runs\/(\d+)$/.exec(resto);
    if (m) {
      const r = [...listaDoFrota, ...(cfg.outrosRuns ?? [])].find(
        (x) => String(x.id) === m[1],
      );
      if (!r) throw new Error("gh api falhou: gh: Not Found (HTTP 404)");
      return r;
    }
    m = /^git\/ref\/heads\/(.+)$/.exec(resto);
    if (m) return { object: { type: "commit", sha: cfg.topo ?? TOPO } };
    throw new Error(`api inesperada: ${caminho}`);
  };
  const rodarGh = async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    const erro = cfg.falhar?.(args, chamadas.length);
    if (erro) throw erro;
    if (args[0] === "api") return JSON.stringify(resposta(args[1]));
    if (args[0] === "run" && args[1] === "download") {
      assertEquals(valorDe(args, "--repo"), REPO_DA_FROTA);
      const nome = valorDe(args, "--name");
      const dir = valorDe(args, "--dir");
      const conteudo = cfg.arquivos?.[nome];
      if (conteudo === undefined)
        throw new Error("gh run download falhou: no valid artifact");
      if (typeof conteudo === "function") conteudo(dir);
      else escrever(cfg.aninhar ? path.join(dir, nome) : dir, conteudo);
      return "";
    }
    if (args[0] === "run" && args[1] === "list") {
      assertEquals(valorDe(args, "--repo"), REPO_DA_FROTA);
      const wf = valorDe(args, "--workflow");
      const base =
        wf === FROTA ? listaDoFrota.map(runDaLista) : (cfg.listas?.[wf] ?? []);
      return JSON.stringify(base);
    }
    if (args[0] === "run" && args[1] === "view") {
      const log = cfg.logs?.[args[2]];
      if (log === undefined) throw new Error(`HTTP 404: run ${args[2]}`);
      return log;
    }
    throw new Error(`gh inesperado: ${args.join(" ")}`);
  };
  const downloads = () =>
    chamadas.filter((c) => c.args[0] === "run" && c.args[1] === "download");
  const listagens = () =>
    chamadas.filter(
      (c) =>
        c.args[0] === "api" && /workflows\/frota\.yml\/runs/.test(c.args[1]),
    );
  return { chamadas, rodarGh, downloads, listagens };
}
const POR_PAGINA_ESPERADA = 100;

/** O cenário de um sucesso só (o run R) com o artefato bom; `ajuste` mexe antes de montar. */
function cenario({
  runs,
  artefatos,
  arquivos,
  gh: ghExtra = {},
  topoDoRamo,
  arvoreIgual,
} = {}) {
  const lista = runs ?? [runRest(R, T0 - 30 * MIN)];
  const gh = ghFalso({
    runs: lista,
    artefatos: artefatos ?? { [R]: [artefatoRest(R)] },
    arquivos: arquivos ?? { [nomeDe(SHA, R)]: arquivosDoArtefato() },
    ...ghExtra,
  });
  const pastas = [];
  const topos = [];
  const arvores = [];
  const opcoes = {
    sha: SHA,
    ramo: RAMO,
    rodarGh: gh.rodarGh,
    topoDoRamo:
      topoDoRamo ??
      (async (ramo) => {
        topos.push(ramo);
        return TOPO;
      }),
    arvoreIgual:
      arvoreIgual ??
      (async (a, b, caminhos) => {
        arvores.push({ a, b, caminhos });
        return true;
      }),
    relogio: { agora: () => AGORA },
    criarPasta: () => {
      const d = Deno.makeTempDirSync({ prefix: "lf-baixa-" });
      pastas.push(d);
      return d;
    },
  };
  return { gh, pastas, topos, arvores, opcoes };
}
const carregar = (c) => carregarLivroDaFrota(c.opcoes);
const semPastasSobrando = (c) =>
  assertEquals(
    c.pastas.filter(existe),
    [],
    "a pasta temporária do artefato não foi apagada",
  );

async function recusado(c, motivo) {
  const r = await carregar(c);
  assertEquals(r.valido, false, JSON.stringify(r));
  assertEquals(r.motivo, motivo, JSON.stringify(r));
  semPastasSobrando(c);
  return r;
}

// ------------------------------------------------------------ controle

Deno.test("controle: run, artefato, motor e manifesto certos = o livro entra, só para leitura", async () => {
  const c = cenario();
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runId, R);
  assertEquals(r.runsDoLivro, [R]);
  const virtuais = await r.livro.listarRuns(CONFERIR, {});
  assertEquals(virtuais.length, 1);
  assert(virtuais[0].databaseId >= ID_BASE_DO_LIVRO);
  assertEquals(virtuais[0].displayTitle, TITULO);
  // só leitura: o chamador não alcança registrar nem concluir
  assertEquals(Object.keys(r.livro).sort(), ["listarRuns", "logDoRun"]);
  assertStringIncludes(
    await r.livro.logDoRun(virtuais[0].databaseId),
    "VEREDITO-CONSULTA",
  );
  // a árvore comparada é a do motor da frota: a versão contra o topo lido ao vivo
  assertEquals(c.topos, [RAMO]);
  assertEquals(c.arvores, [{ a: SHA, b: TOPO, caminhos: CAMINHOS_DO_MOTOR }]);
  assertEquals([...CAMINHOS_DO_MOTOR_DA_FROTA], CAMINHOS_DO_MOTOR);
  assertEquals(CAMINHO_DO_FROTA, ".github/workflows/frota.yml");
  assertEquals(nomeDoArtefatoDaFrota(SHA, R), nomeDe(SHA, R));
  // o download pede o artefato do run, pelo nome exato, numa pasta própria
  const [d] = c.gh.downloads();
  assertEquals(d.args.slice(0, 3), ["run", "download", String(R)]);
  assertEquals(valorDe(d.args, "--name"), nomeDe(SHA, R));
  assertEquals(valorDe(d.args, "--repo"), REPO_DA_FROTA);
  assertEquals(valorDe(d.args, "--dir"), c.pastas[0]);
  // a pasta VIVE enquanto a fonte vive (o livro v2 lê os logs dela), e some com o liberar
  assert(c.pastas.every(existe), "a pasta sumiu antes de a fonte terminar");
  await r.liberar();
  semPastasSobrando(c);
});

Deno.test("controle: o path com @ref (como o GitHub devolve run de ramo que não é o padrão) vale", async () => {
  const c = cenario({
    runs: [
      runRest(R, T0 - 30 * MIN, {
        path: `.github/workflows/frota.yml@refs/heads/${RAMO}`,
      }),
    ],
  });
  assertEquals((await carregar(c)).valido, true);
});

Deno.test("controle: a pasta do download com o artefato aninhado em <nome>/ (comportamento do gh) também serve", async () => {
  const c = cenario({ gh: { aninhar: true } });
  const r = await carregar(c);
  assertEquals(r.valido, true);
  await r.liberar();
  semPastasSobrando(c);
});

// ------------------------------------------------------------ condições do run

const RUNS_QUE_NAO_SAO_DA_FROTA_DESTA_VERSAO = [
  ["outro workflow", { path: ".github/workflows/aplicar-migrations.yml" }],
  [
    "outro workflow com o mesmo prefixo",
    { path: ".github/workflows/frota.yml.bak" },
  ],
  ["workflow de outra pasta", { path: ".github/frota.yml" }],
  ["path ausente", { path: undefined }],
  ["evento push", { event: "push" }],
  ["evento schedule", { event: "schedule" }],
  ["evento workflow_run", { event: "workflow_run" }],
  ["evento pull_request", { event: "pull_request" }],
  ["evento ausente", { event: undefined }],
  ["outro ramo", { head_branch: "claude/outro-ramo" }],
  ["ramo com a base como prefixo", { head_branch: `${RAMO}-copia` }],
  ["ramo ausente", { head_branch: undefined }],
  ["outro SHA (headSha ≠ versão)", { head_sha: OUTRO_SHA }],
  ["SHA em maiúsculas", { head_sha: SHA.toUpperCase() }],
  ["SHA ausente", { head_sha: undefined }],
  ["ainda em andamento", { status: "in_progress", conclusion: null }],
  [
    "em andamento mesmo com conclusion success (estado incoerente)",
    { status: "in_progress", conclusion: "success" },
  ],
  ["status ausente", { status: undefined }],
  ["na fila", { status: "queued", conclusion: null }],
  ["terminou com failure", { conclusion: "failure" }],
  ["terminou cancelled", { conclusion: "cancelled" }],
  ["terminou skipped", { conclusion: "skipped" }],
  ["terminou timed_out", { conclusion: "timed_out" }],
  ["terminou sem conclusão", { conclusion: null }],
  ["segunda tentativa (re-run)", { run_attempt: 2 }],
  ["tentativa ausente", { run_attempt: undefined }],
  ["tentativa em texto", { run_attempt: "1" }],
];
for (const [nome, over] of RUNS_QUE_NAO_SAO_DA_FROTA_DESTA_VERSAO) {
  Deno.test(`run recusado (${nome}): sem o livro, mesmo se o servidor ignorar os filtros e entregá-lo; nada é baixado`, async () => {
    const c = cenario({
      runs: [runRest(R, T0 - 30 * MIN, over)],
      gh: { ignoraFiltros: true },
    });
    const r = await recusado(c, "SEM_RUN_COM_SUCESSO");
    assertEquals(c.gh.downloads().length, 0);
    assertEquals(c.arvores.length, 0, "nem compara a árvore sem run válido");
    assert(!("livro" in r));
  });
}

Deno.test("run de outro ramo/workflow MAIS NOVO não esconde o run certo mais velho: vale o certo", async () => {
  const certo = R;
  const outroRamo = runRest(R + 10, T0 - 5 * MIN, {
    head_branch: "claude/outro-ramo",
  });
  const outroWorkflow = runRest(R + 11, T0 - 4 * MIN, {
    path: ".github/workflows/conferir-banco-da-loja.yml",
  });
  const c = cenario({
    runs: [runRest(certo, T0 - 30 * MIN), outroRamo, outroWorkflow],
    gh: { ignoraFiltros: true },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runId, certo);
});

Deno.test("id do run fora dos inteiros do GitHub (≥ 2^52, o espaço do livro, ou texto) = a lista não se lê: erro, nunca 'nenhum'", async () => {
  for (const id of [ID_BASE_DO_LIVRO + 5, "46300000001", 0, -3, 1.5, null]) {
    const c = cenario({ runs: [runRest(id, T0 - 30 * MIN)] });
    await assertRejects(() => carregar(c), Error, "lista");
    assertEquals(c.gh.downloads().length, 0);
  }
});

Deno.test("item da lista que não é objeto = a lista não se lê: erro", async () => {
  const c = cenario({
    runs: [runRest(R, T0 - 30 * MIN), "lixo"],
    gh: { ignoraFiltros: true },
  });
  await assertRejects(() => carregar(c), Error, "lista");
});

Deno.test("resposta que não é JSON, ou sem workflow_runs = erro (nunca 'nenhum sucesso')", async () => {
  const c = cenario();
  for (const resposta of [
    "isso não é json",
    JSON.stringify({ total_count: 0 }),
    JSON.stringify([]),
    "null",
  ]) {
    await assertRejects(() =>
      carregarLivroDaFrota({ ...c.opcoes, rodarGh: async () => resposta }),
    );
  }
});

Deno.test("nenhum run de frota.yml = SEM_RUN_COM_SUCESSO (resposta legítima: o livro simplesmente não entra)", async () => {
  const c = cenario({ runs: [], artefatos: {}, arquivos: {} });
  await recusado(c, "SEM_RUN_COM_SUCESSO");
  assertEquals(c.gh.downloads().length, 0);
});

// ------------------------------------------------------------ qual run vale

Deno.test("mais de um sucesso para a mesma versão: vale o MAIS NOVO (por created_at, não pela posição na lista); o antigo nunca é baixado", async () => {
  const velho = runRest(R - 100, T0 - 5 * HORA);
  const novo = runRest(R, T0 - 30 * MIN, {
    // um sha_anterior diferente, no título do run: não decide nada
    display_title: `frota ${SHA.slice(0, 12)} sha_anterior=${OUTRO_SHA.slice(0, 12)}`,
  });
  const meio = runRest(R - 50, T0 - 2 * HORA);
  const c = cenario({
    // o mais novo no MEIO da lista: a ordem do servidor não manda
    runs: [velho, novo, meio],
    artefatos: {
      [velho.id]: [artefatoRest(velho.id)],
      [novo.id]: [artefatoRest(novo.id)],
      [meio.id]: [artefatoRest(meio.id)],
    },
    arquivos: {
      [nomeDe(SHA, velho.id)]: arquivosDoArtefato({ runId: velho.id }),
      [nomeDe(SHA, novo.id)]: arquivosDoArtefato({ runId: novo.id }),
      [nomeDe(SHA, meio.id)]: arquivosDoArtefato({ runId: meio.id }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runId, novo.id);
  assertEquals(c.gh.downloads().length, 1);
  assertEquals(
    valorDe(c.gh.downloads()[0].args, "--name"),
    nomeDe(SHA, novo.id),
  );
});

Deno.test("o run mais novo da versão que FALHOU não tira o sucesso anterior do livro (quem trava a prova é a evidência combinada, regra d)", async () => {
  const falhou = runRest(R + 5, T0 - 5 * MIN, { conclusion: "failure" });
  const c = cenario({ runs: [runRest(R, T0 - 30 * MIN), falhou] });
  const r = await carregar(c);
  assertEquals(r.valido, true);
  assertEquals(r.runId, R);
  assertEquals(
    r.runsDoLivro,
    [R],
    "o que falhou depois fica FORA de runsDoLivro",
  );
});

Deno.test("o run mais novo com o artefato EXPIRADO: sem livro, e o artefato do sucesso mais velho NÃO é usado no lugar", async () => {
  const velho = runRest(R - 100, T0 - 5 * HORA);
  const novo = runRest(R, T0 - 30 * MIN);
  const c = cenario({
    runs: [velho, novo],
    artefatos: {
      [velho.id]: [artefatoRest(velho.id)],
      [novo.id]: [artefatoRest(novo.id, { expired: true })],
    },
    arquivos: {
      [nomeDe(SHA, velho.id)]: arquivosDoArtefato({ runId: velho.id }),
      [nomeDe(SHA, novo.id)]: arquivosDoArtefato({ runId: novo.id }),
    },
  });
  await recusado(c, "ARTEFATO_EXPIRADO");
  assertEquals(c.gh.downloads().length, 0);
});

Deno.test("dois sucessos criados no mesmo instante = EMPATE_DE_CRIACAO (não dá para dizer o mais novo)", async () => {
  const a = runRest(R, T0 - 30 * MIN);
  const b = runRest(R + 1, T0 - 30 * MIN);
  const c = cenario({ runs: [a, b] });
  await recusado(c, "EMPATE_DE_CRIACAO");
  assertEquals(c.gh.downloads().length, 0);
});

Deno.test("empate só entre os mais velhos não atrapalha; o mais novo manda", async () => {
  const a = runRest(R - 2, T0 - 3 * HORA);
  const b = runRest(R - 1, T0 - 3 * HORA);
  const c = cenario({ runs: [a, b, runRest(R, T0 - 30 * MIN)] });
  assertEquals((await carregar(c)).valido, true);
});

Deno.test("sucesso da versão sem data legível = DATA_ILEGIVEL (sem a data não se ordena)", async () => {
  for (const created_at of [undefined, "ontem", ""]) {
    const c = cenario({
      runs: [runRest(R, T0 - 30 * MIN, { created_at })],
    });
    await recusado(c, "DATA_ILEGIVEL");
  }
});

// ------------------------------------------------------------ paginação

function muitosSucessos(n) {
  const lista = [];
  for (let i = 0; i < n; i++)
    lista.push(runRest(R - n + i, T0 - (n - i) * 10 * MIN - 30 * MIN));
  // o último é o mais novo (e fica na última página)
  return lista;
}

Deno.test("paginação: o run mais novo está na SEGUNDA página (a lista vem em páginas de 100) e é o que vale", async () => {
  const lista = muitosSucessos(130);
  const maisNovo = lista[lista.length - 1];
  const c = cenario({
    runs: lista,
    artefatos: { [maisNovo.id]: [artefatoRest(maisNovo.id)] },
    arquivos: {
      [nomeDe(SHA, maisNovo.id)]: arquivosDoArtefato({ runId: maisNovo.id }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runId, maisNovo.id);
  assertEquals(c.gh.listagens().length, 2);
  assertEquals(POR_PAGINA, 100);
});

Deno.test("paginação: exatamente PAGINAS_MAXIMAS páginas cheias e o total_count conferindo = lista inteira lida (fronteira)", async () => {
  const lista = muitosSucessos(PAGINAS_MAXIMAS * POR_PAGINA);
  const maisNovo = lista[lista.length - 1];
  const c = cenario({
    runs: lista,
    artefatos: { [maisNovo.id]: [artefatoRest(maisNovo.id)] },
    arquivos: {
      [nomeDe(SHA, maisNovo.id)]: arquivosDoArtefato({ runId: maisNovo.id }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runId, maisNovo.id);
  assertEquals(c.gh.listagens().length, PAGINAS_MAXIMAS);
});

Deno.test("paginação: mais runs que o teto de páginas = LISTA_GRANDE_DEMAIS (falha fechada), sem baixar nada", async () => {
  const lista = muitosSucessos(PAGINAS_MAXIMAS * POR_PAGINA + 1);
  const c = cenario({ runs: lista });
  await recusado(c, "LISTA_GRANDE_DEMAIS");
  assertEquals(c.gh.downloads().length, 0);
  assertEquals(c.gh.listagens().length, PAGINAS_MAXIMAS);
});

Deno.test("paginação: o mesmo run repetido em duas páginas (a lista andou no meio) não duplica nem confunde", async () => {
  const lista = muitosSucessos(100);
  const repetido = lista[0];
  const c = cenario({
    runs: [...lista, repetido],
    artefatos: {
      [lista[99].id]: [artefatoRest(lista[99].id)],
    },
    arquivos: {
      [nomeDe(SHA, lista[99].id)]: arquivosDoArtefato({ runId: lista[99].id }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runId, lista[99].id);
});

// ------------------------------------------------------------ o motor (árvore)

Deno.test("motor diferente (frota.yml, orquestrador/ ou frota-no-job.mjs mudou entre a versão e o topo) = MOTOR_DIFERENTE, nada é baixado", async () => {
  const c = cenario({
    arvoreIgual: async (a, b, caminhos) => {
      c.arvores.push({ a, b, caminhos });
      return false;
    },
  });
  await recusado(c, "MOTOR_DIFERENTE");
  assertEquals(c.gh.downloads().length, 0);
  assertEquals(c.arvores, [{ a: SHA, b: TOPO, caminhos: CAMINHOS_DO_MOTOR }]);
});

Deno.test("motor: a árvore é comparada SÓ nos três caminhos do plano (cada um deles pesa: o resto do repositório pode andar)", async () => {
  // o dublê só diz 'igual' se NENHUM dos três caminhos for diferente
  const mudou = (caminho) => async (_a, _b, caminhos) =>
    !caminhos.some((p) => p === caminho || caminho.startsWith(`${p}/`));
  for (const caminho of [
    ".github/workflows/frota.yml",
    "scripts/frota/orquestrador/transporte-local.mjs",
    "scripts/frota/frota-no-job.mjs",
  ]) {
    await recusado(cenario({ arvoreIgual: mudou(caminho) }), "MOTOR_DIFERENTE");
  }
  // e o que não é do motor não derruba o livro
  const c = cenario({ arvoreIgual: mudou("src/App.tsx") });
  assertEquals((await carregar(c)).valido, true);
});

Deno.test("topo do ramo ilegível (a leitura ao vivo falhou) = erro, nunca 'igual'", async () => {
  const c = cenario({
    topoDoRamo: async () => {
      throw new Error("topo não lido");
    },
  });
  await assertRejects(() => carregar(c), Error, "topo não lido");
  assertEquals(c.gh.downloads().length, 0);
});

Deno.test("topo que não é um SHA = erro, nunca comparado", async () => {
  for (const topo of ["main", "", "D".repeat(40), "d".repeat(39), null]) {
    const c = cenario({ topoDoRamo: async () => topo });
    await assertRejects(() => carregar(c), Error, "topo");
    assertEquals(c.arvores.length, 0);
  }
});

// ------------------------------------------------------------ o artefato

const ARTEFATOS_QUE_NAO_SERVEM = [
  ["nome de outro SHA", (r) => artefatoRest(r, { name: nomeDe(OUTRO_SHA, r) })],
  ["nome de outro run", (r) => artefatoRest(r, { name: nomeDe(SHA, r + 1) })],
  [
    "tentativa 2 (-t2)",
    (r) => artefatoRest(r, { name: `frota-${SHA}-run${r}-t2` }),
  ],
  ["sufixo no nome", (r) => artefatoRest(r, { name: `${nomeDe(SHA, r)}-x` })],
  [
    "workflow_run de outro run",
    (r) =>
      artefatoRest(r, {
        workflow_run: { id: r + 1, head_branch: RAMO, head_sha: SHA },
      }),
  ],
  [
    "workflow_run sem id",
    (r) =>
      artefatoRest(r, { workflow_run: { head_branch: RAMO, head_sha: SHA } }),
  ],
  ["workflow_run ausente", (r) => artefatoRest(r, { workflow_run: undefined })],
  [
    "workflow_run de outro ramo",
    (r) =>
      artefatoRest(r, {
        workflow_run: { id: r, head_branch: "outro", head_sha: SHA },
      }),
  ],
  [
    "workflow_run de outro SHA",
    (r) =>
      artefatoRest(r, {
        workflow_run: { id: r, head_branch: RAMO, head_sha: OUTRO_SHA },
      }),
  ],
  ["expirado (expired true)", (r) => artefatoRest(r, { expired: true })],
  ["expired ausente", (r) => artefatoRest(r, { expired: undefined })],
  [
    "expires_at no passado",
    (r) => artefatoRest(r, { expires_at: iso(AGORA - MIN) }),
  ],
  ["expires_at ilegível", (r) => artefatoRest(r, { expires_at: "amanhã" })],
  ["expires_at ausente", (r) => artefatoRest(r, { expires_at: undefined })],
  ["id ausente", (r) => artefatoRest(r, { id: undefined })],
];
for (const [nome, fazer] of ARTEFATOS_QUE_NAO_SERVEM) {
  Deno.test(`artefato recusado (${nome}): o livro não entra e nada é baixado`, async () => {
    const c = cenario({ artefatos: { [R]: [fazer(R)] } });
    const r = await carregar(c);
    assertEquals(r.valido, false, JSON.stringify(r));
    assert(
      r.motivo === "SEM_ARTEFATO" || r.motivo === "ARTEFATO_EXPIRADO",
      r.motivo,
    );
    assertEquals(c.gh.downloads().length, 0);
    semPastasSobrando(c);
  });
}

Deno.test("artefato: nenhum no run = SEM_ARTEFATO; só de outro nome = SEM_ARTEFATO", async () => {
  await recusado(cenario({ artefatos: { [R]: [] } }), "SEM_ARTEFATO");
  await recusado(
    cenario({ artefatos: { [R]: [artefatoRest(R, { name: "outra-coisa" })] } }),
    "SEM_ARTEFATO",
  );
});

Deno.test("artefato: dois válidos com o mesmo nome no run = ARTEFATO_DUPLICADO (qual vale? nenhum)", async () => {
  const c = cenario({
    artefatos: { [R]: [artefatoRest(R), artefatoRest(R, { id: 1 })] },
  });
  await recusado(c, "ARTEFATO_DUPLICADO");
  assertEquals(c.gh.downloads().length, 0);
});

Deno.test("artefato: um válido mais um expirado com o mesmo nome = o válido vale", async () => {
  const c = cenario({
    artefatos: {
      [R]: [artefatoRest(R, { id: 1, expired: true }), artefatoRest(R)],
    },
  });
  assertEquals((await carregar(c)).valido, true);
});

Deno.test("artefato maior que o teto = ARTEFATO_GRANDE_DEMAIS (não se baixa o que não cabe)", async () => {
  const c = cenario({
    artefatos: { [R]: [artefatoRest(R, { size_in_bytes: 257 * 1024 * 1024 })] },
  });
  await recusado(c, "ARTEFATO_GRANDE_DEMAIS");
  assertEquals(c.gh.downloads().length, 0);
  for (const size of [undefined, -1, "4096", 1.5]) {
    const c2 = cenario({
      artefatos: { [R]: [artefatoRest(R, { size_in_bytes: size })] },
    });
    await recusado(c2, "ARTEFATO_GRANDE_DEMAIS");
  }
});

// ------------------------------------------------------------ o conteúdo: manifesto e arquivos

const COM_MANIFESTO = (mexer) => () => {
  const a = arquivosDoArtefato();
  const m = JSON.parse(a["manifesto.json"]);
  mexer(m, a);
  return { ...a, "manifesto.json": `${JSON.stringify(m)}\n` };
};
const SEM = (nome) => () => {
  const a = arquivosDoArtefato();
  delete a[nome];
  return a;
};

const CONTEUDOS_QUE_NAO_BATEM = [
  ["sem manifesto.json", SEM("manifesto.json"), "MANIFESTO_ILEGIVEL"],
  [
    "manifesto que não é JSON",
    () => ({ ...arquivosDoArtefato(), "manifesto.json": "{nao" }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "manifesto que não é objeto",
    () => ({ ...arquivosDoArtefato(), "manifesto.json": "[]" }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "manifesto com chave a mais",
    COM_MANIFESTO((m) => {
      m.confianca = "total";
    }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "manifesto sem a chave escritores",
    COM_MANIFESTO((m) => {
      m.escritores = undefined;
    }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "versão do manifesto desconhecida",
    COM_MANIFESTO((m) => {
      m.versao = 2;
    }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "manifesto de outro SHA",
    COM_MANIFESTO((m) => {
      m.sha = OUTRO_SHA;
    }),
    "MANIFESTO_NAO_BATE",
  ],
  [
    "manifesto de outro run",
    COM_MANIFESTO((m) => {
      m.runId = R + 1;
    }),
    "MANIFESTO_NAO_BATE",
  ],
  [
    "manifesto de outra tentativa",
    COM_MANIFESTO((m) => {
      m.attempt = 2;
    }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "livro.json adulterado (o sha256 não bate)",
    () => ({
      ...arquivosDoArtefato(),
      "livro.json": arquivosDoArtefato()["livro.json"].replace(
        "success",
        "failure",
      ),
    }),
    "MANIFESTO_NAO_BATE",
  ],
  [
    "livro.json com os bytes diferentes (mesmo hash declarado, tamanho trocado)",
    COM_MANIFESTO((m) => {
      m.arquivos["livro.json"].bytes += 1;
    }),
    "MANIFESTO_NAO_BATE",
  ],
  [
    "arquivo listado no manifesto que não veio",
    SEM("diario.json"),
    "MANIFESTO_NAO_BATE",
  ],
  [
    "arquivo que veio e o manifesto não lista",
    COM_MANIFESTO((m) => {
      m.arquivos["diario.json"] = undefined;
    }),
    "MANIFESTO_NAO_BATE",
  ],
  [
    "livro.json fora do manifesto (e fora da pasta)",
    () => {
      const a = arquivosDoArtefato();
      const { "livro.json": _livro, ...resto } = a;
      const m = JSON.parse(a["manifesto.json"]);
      m.arquivos["livro.json"] = undefined;
      return { ...resto, "manifesto.json": JSON.stringify(m) };
    },
    "MANIFESTO_NAO_BATE",
  ],
  [
    "hash em maiúsculas ou torto no manifesto",
    COM_MANIFESTO((m) => {
      m.arquivos["livro.json"].sha256 =
        m.arquivos["livro.json"].sha256.toUpperCase();
    }),
    "MANIFESTO_ILEGIVEL",
  ],
  [
    "arquivo estranho na pasta (resumo.md)",
    () => arquivosDoArtefato({ extras: { "resumo.md": "oi" } }),
    "ARTEFATO_ESTRANHO",
  ],
  [
    "trava.json no artefato",
    () => arquivosDoArtefato({ extras: { "trava.json": "{}" } }),
    "ARTEFATO_ESTRANHO",
  ],
  [
    "subpasta fora de logs/ (passos/x)",
    () =>
      arquivosDoArtefato({ extras: { "passos/1/resumo-do-passo.md": "x" } }),
    "ARTEFATO_ESTRANHO",
  ],
  [
    "arquivo de nome torto dentro de logs/",
    () => arquivosDoArtefato({ extras: { "logs/x.txt": "x" } }),
    "ARTEFATO_ESTRANHO",
  ],
];
for (const [nome, fazer, motivo] of CONTEUDOS_QUE_NAO_BATEM) {
  Deno.test(`conteúdo recusado (${nome}) = ${motivo}; a pasta temporária some`, async () => {
    const c = cenario({ arquivos: { [nomeDe(SHA, R)]: fazer() } });
    await recusado(c, motivo);
  });
}

Deno.test("conteúdo: link simbólico no artefato (manifesto, livro, diário ou log) = ARTEFATO_ESTRANHO, nunca seguido, mesmo com o conteúdo certo", async () => {
  let consegue = true;
  const probe = Deno.makeTempDirSync();
  try {
    Deno.writeTextFileSync(path.join(probe, "a"), "x");
    Deno.symlinkSync(path.join(probe, "a"), path.join(probe, "b"));
  } catch {
    consegue = false; // Windows sem permissão de link: o CI Linux cobre
  }
  if (!consegue) return;
  const bom = arquivosDoArtefato({
    extras: { "logs/4503599627370497.log": "linha\n" },
  });
  // o conteúdo do link é EXATAMENTE o certo: só a natureza de link o recusa
  const comLink = (rel) => (dir) => {
    escrever(dir, bom);
    const destino = path.join(dir, ...rel.split("/"));
    const fora = path.join(probe, `fora-${rel.replace("/", "-")}`);
    Deno.writeTextFileSync(fora, bom[rel]);
    Deno.removeSync(destino);
    Deno.symlinkSync(fora, destino);
  };
  for (const rel of [
    "livro.json",
    "diario.json",
    "manifesto.json",
    "logs/4503599627370497.log",
  ]) {
    const c = cenario({ arquivos: { [nomeDe(SHA, R)]: comLink(rel) } });
    await recusado(c, "ARTEFATO_ESTRANHO");
  }
  // e a pasta logs/ virar link para uma pasta
  const logsLink = (dir) => {
    escrever(dir, arquivosDoArtefato());
    // o livro v2 já trouxe logs/ de verdade: troca a pasta pelo link
    Deno.removeSync(path.join(dir, "logs"), { recursive: true });
    const fora = path.join(probe, "pasta-logs");
    Deno.mkdirSync(fora, { recursive: true });
    Deno.symlinkSync(fora, path.join(dir, "logs"));
  };
  await recusado(
    cenario({ arquivos: { [nomeDe(SHA, R)]: logsLink } }),
    "ARTEFATO_ESTRANHO",
  );
});

Deno.test("conteúdo: os logs/<id>.log do manifesto entram na conferência (hash de cada um)", async () => {
  const bom = arquivosDoArtefato({
    extras: { "logs/4503599627370497.log": "linha\n" },
  });
  const c = cenario({ arquivos: { [nomeDe(SHA, R)]: bom } });
  assertEquals((await carregar(c)).valido, true);
  const adulterado = { ...bom, "logs/4503599627370497.log": "outra\n" };
  await recusado(
    cenario({ arquivos: { [nomeDe(SHA, R)]: adulterado } }),
    "MANIFESTO_NAO_BATE",
  );
});

// ------------------------------------------------------------ o livro em outro formato

const LIVROS_QUE_NAO_SE_LEEM = [
  ["JSON torto", "{nao"],
  [
    "versão 1 (o formato antigo, com o log dentro do índice)",
    JSON.stringify({ versao: 1, runs: [] }),
  ],
  [
    "versão 3 (que este leitor não conhece)",
    JSON.stringify({ versao: 3, runs: [], escritores: [] }),
  ],
  [
    "versão 2 sem a lista de escritores",
    JSON.stringify({ versao: 2, runs: [] }),
  ],
  ["sem a lista de runs", JSON.stringify({ versao: 1 })],
  [
    "run com id fora do livro",
    JSON.stringify({
      versao: 1,
      runs: [
        {
          databaseId: 5,
          workflow: CONFERIR,
          displayTitle: "x",
          headSha: SHA,
          inputs: {},
          status: "completed",
          conclusion: "success",
          createdAt: iso(T0),
          updatedAt: iso(T0),
          log: "x",
        },
      ],
    }),
  ],
  [
    "log com um token dentro (o livro recusa o que parece segredo)",
    JSON.stringify({
      versao: 1,
      runs: [
        {
          databaseId: ID_BASE_DO_LIVRO + 1,
          workflow: CONFERIR,
          displayTitle: TITULO,
          headSha: SHA,
          inputs: {},
          status: "completed",
          conclusion: "success",
          createdAt: iso(T0),
          updatedAt: iso(T0),
          log: "sbp_0123456789abcdef0123456789abcdef01234567",
        },
      ],
    }),
  ],
];
for (const [nome, texto] of LIVROS_QUE_NAO_SE_LEEM) {
  Deno.test(`livro em outro formato ou ilegível (${nome}) = LIVRO_ILEGIVEL (manifesto batendo não salva)`, async () => {
    const c = cenario({
      arquivos: { [nomeDe(SHA, R)]: arquivosDoArtefato({ livro: texto }) },
    });
    await recusado(c, "LIVRO_ILEGIVEL");
  });
}

// ------------------------------------------------------------ escritores (a cadeia de runs do livro)

const escritor = (runId) => ({ runId, attempt: 1, desde: iso(T0 - 4 * HORA) });

Deno.test("escritores: runs de frota.yml DESTA versão que escreveram o livro antes entram em runsDoLivro (junto com o run do artefato)", async () => {
  const antes = runRest(R - 7, T0 - 3 * HORA, { conclusion: "failure" });
  const c = cenario({
    gh: { outrosRuns: [antes] },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: [escritor(antes.id), escritor(R)],
      }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals([...r.runsDoLivro].sort(), [antes.id, R].sort());
});

const ESCRITORES_QUE_NAO_SE_CONFIRMAM = [
  ["de outro ramo", { head_branch: "claude/outro-ramo" }],
  ["de outra versão", { head_sha: OUTRO_SHA }],
  ["de outro workflow", { path: ".github/workflows/aplicar-migrations.yml" }],
  ["de outro evento", { event: "push" }],
  ["ainda em andamento", { status: "in_progress", conclusion: null }],
  [
    "em andamento mesmo com conclusion success (estado incoerente)",
    { status: "in_progress", conclusion: "success" },
  ],
  ["status ausente", { status: undefined }],
  ["criado DEPOIS do run do artefato", { created_at: iso(T0 + HORA) }],
  // O run escolhido exige run_attempt 1 (ehSucessoDaVersao). Um escritor com run_attempt
  // inteiro > 1 (Re-run depois de terminar) NÃO derruba o livro: sai de runsDoLivro (testes
  // abaixo). Só a tentativa que não se lê recusa:
  ["com run_attempt 0", { run_attempt: 0 }],
  ["com run_attempt negativo", { run_attempt: -1 }],
  ["com run_attempt ausente", { run_attempt: undefined }],
  ["com run_attempt nulo", { run_attempt: null }],
  ["com run_attempt em texto", { run_attempt: "1" }],
  ["com run_attempt fracionário", { run_attempt: 1.5 }],
];
for (const [nome, over] of ESCRITORES_QUE_NAO_SE_CONFIRMAM) {
  Deno.test(`escritor ${nome} = ESCRITOR_NAO_CONFIRMADO: o artefato inteiro cai (a proveniência não se afirma)`, async () => {
    const antes = runRest(R - 7, T0 - 3 * HORA, {
      conclusion: "failure",
      ...over,
    });
    const c = cenario({
      gh: { outrosRuns: [antes] },
      arquivos: {
        [nomeDe(SHA, R)]: arquivosDoArtefato({
          escritores: [escritor(antes.id)],
        }),
      },
    });
    await recusado(c, "ESCRITOR_NAO_CONFIRMADO");
  });
}

// ------------------------------------------------------------ escritor que virou re-run DEPOIS de terminar
// (AJUSTAR-1 da revisão Opus, 01/12/2026). R1 rodou na tentativa 1 e subiu o artefato; alguém fez
// Re-run (R1 na tentativa 2 no GitHub); o run seguinte restaurou de R1 e o artefato DELE cita R1.
// Recusar travaria a versão para sempre (SEM_EVIDENCIA: o apply do seguinte já aconteceu). O
// escritor re-run SAI de runsDoLivro (conta como apply sem loja, regra d) e o livro entra. O attempt
// do manifesto é o de quando o run ESCREVEU (sempre 1); só o que o GitHub diz AGORA decide.

Deno.test("escritor que virou re-run (run_attempt > 1) depois de terminar: o livro ENTRA, ele fica FORA de runsDoLivro e o manifesto o conta com attempt 1", async () => {
  const bom1 = runRest(R - 9, T0 - 4 * HORA, { conclusion: "failure" });
  const refeito = runRest(R - 8, T0 - 3 * HORA, {
    conclusion: "failure",
    run_attempt: 2,
  });
  const refeito3 = runRest(R - 6, T0 - 2.5 * HORA, {
    conclusion: "failure",
    run_attempt: 3,
  });
  const bom2 = runRest(R - 7, T0 - 2 * HORA, { conclusion: "failure" });
  const c = cenario({
    gh: { outrosRuns: [bom1, refeito, refeito3, bom2] },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: [
          escritor(bom1.id),
          escritor(refeito.id),
          escritor(refeito3.id),
          escritor(bom2.id),
          escritor(R),
        ],
      }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals([...r.runsDoLivro].sort(), [bom1.id, bom2.id, R].sort());
  assert(!r.runsDoLivro.includes(refeito.id));
  assert(!r.runsDoLivro.includes(refeito3.id));
  assertEquals(r.foraDoLivro, [refeito.id, refeito3.id].sort());
  await r.liberar();
});

Deno.test("escritor com run_attempt 1 (nunca re-executado): segue em runsDoLivro e foraDoLivro fica vazio", async () => {
  const antes = runRest(R - 7, T0 - 3 * HORA, { conclusion: "failure" });
  const c = cenario({
    gh: { outrosRuns: [antes] },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: [escritor(antes.id)],
      }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.foraDoLivro, []);
  assertEquals(r.runsDoLivro, [R, antes.id]);
  await r.liberar();
});

// O escritor re-run só passa quando continua sendo, fora a tentativa, um frota.yml DESTA versão
// na base, terminado e criado ANTES do run do artefato. Cada linha estraga uma coisa só.
const RERUN_QUE_NAO_SE_CONFIRMA = ESCRITORES_QUE_NAO_SE_CONFIRMAM.filter(
  ([nome]) => !nome.startsWith("com run_attempt"),
);
for (const [nome, over] of RERUN_QUE_NAO_SE_CONFIRMA) {
  Deno.test(`escritor RE-RUN ${nome} = ESCRITOR_NAO_CONFIRMADO: a exceção é só para a tentativa`, async () => {
    const antes = runRest(R - 7, T0 - 3 * HORA, {
      conclusion: "failure",
      run_attempt: 2,
      ...over,
    });
    const c = cenario({
      gh: { outrosRuns: [antes] },
      arquivos: {
        [nomeDe(SHA, R)]: arquivosDoArtefato({
          escritores: [escritor(antes.id)],
        }),
      },
    });
    const r = await recusado(c, "ESCRITOR_NAO_CONFIRMADO");
    assertEquals(r.detalhe, { run: antes.id });
  });
}

Deno.test("escritor re-run criado no MESMO instante do run do artefato = ESCRITOR_NAO_CONFIRMADO (a ordem tem de ser estrita)", async () => {
  const antes = runRest(R - 7, T0 - 30 * MIN, {
    conclusion: "failure",
    run_attempt: 2,
  });
  const c = cenario({
    gh: { outrosRuns: [antes] },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: [escritor(antes.id)],
      }),
    },
  });
  await recusado(c, "ESCRITOR_NAO_CONFIRMADO");
});

Deno.test("escritor re-run que o GitHub não conhece (404) = ESCRITOR_NAO_CONFIRMADO; que não responde (502) = erro", async () => {
  const c = cenario({
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({ escritores: [escritor(99)] }),
    },
  });
  await recusado(c, "ESCRITOR_NAO_CONFIRMADO");
  const c2 = cenario({
    gh: {
      outrosRuns: [runRest(99, T0 - 3 * HORA, { run_attempt: 2 })],
      falhar: (args) =>
        args[0] === "api" && /\/runs\/99$/.test(args[1])
          ? new Error("gh api falhou: HTTP 502")
          : null,
    },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({ escritores: [escritor(99)] }),
    },
  });
  await assertRejects(() => carregar(c2), Error, "502");
  semPastasSobrando(c2);
});

Deno.test("o RUN do artefato continua exigindo run_attempt 1: um sucesso na tentativa 2 não é escolhido, mesmo citando o escritor re-run", async () => {
  const refeito = runRest(R - 8, T0 - 3 * HORA, {
    conclusion: "failure",
    run_attempt: 2,
  });
  const c = cenario({
    runs: [runRest(R, T0 - 30 * MIN, { run_attempt: 2 })],
    gh: { outrosRuns: [refeito] },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: [escritor(refeito.id)],
      }),
    },
  });
  await recusado(c, "SEM_RUN_COM_SUCESSO");
});

Deno.test("escritores: o teto é ESCRITORES_MAXIMOS (50): exatamente 50 escritores bons entram, 51 = MANIFESTO_ILEGIVEL (acima do teto o livro é recusado, falha fechada)", async () => {
  assertEquals(ESCRITORES_MAXIMOS, 50);
  const quantos = (n) =>
    Array.from({ length: n }, (_, i) =>
      runRest(R - 1000 + i, T0 - 3 * HORA, { conclusion: "failure" }),
    );
  const cinquenta = quantos(50);
  const c = cenario({
    gh: { outrosRuns: cinquenta },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: cinquenta.map((r) => escritor(r.id)),
      }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.runsDoLivro.length, 51); // os 50 + o run do artefato
  const cinquentaEUm = quantos(51);
  const c2 = cenario({
    gh: { outrosRuns: cinquentaEUm },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: cinquentaEUm.map((x) => escritor(x.id)),
      }),
    },
  });
  await recusado(c2, "MANIFESTO_ILEGIVEL");
});

Deno.test("escritor que o GitHub não conhece (404: run apagado) = ESCRITOR_NAO_CONFIRMADO; outra falha do gh = erro", async () => {
  const c = cenario({
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({ escritores: [escritor(99)] }),
    },
  });
  await recusado(c, "ESCRITOR_NAO_CONFIRMADO");
  const c2 = cenario({
    gh: {
      outrosRuns: [runRest(99, T0 - 3 * HORA)],
      falhar: (args) =>
        args[0] === "api" && /\/runs\/99$/.test(args[1])
          ? new Error("gh api falhou: HTTP 502")
          : null,
    },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({ escritores: [escritor(99)] }),
    },
  });
  await assertRejects(() => carregar(c2), Error, "502");
  semPastasSobrando(c2);
});

Deno.test("escritores: formato torto (id do livro, id repetido na forma errada, tentativa 0, mais de 50) = MANIFESTO_ILEGIVEL", async () => {
  const ruins = [
    [escritor(ID_BASE_DO_LIVRO + 1)],
    [{ runId: 5, attempt: 0, desde: iso(T0) }],
    [{ runId: 5, attempt: 2, desde: iso(T0) }],
    [{ runId: 5, attempt: 1 }],
    [{ runId: "5", attempt: 1, desde: iso(T0) }],
    Array.from({ length: 51 }, (_, i) => escritor(1000 + i)),
  ];
  for (const escritores of ruins) {
    const c = cenario({
      arquivos: { [nomeDe(SHA, R)]: arquivosDoArtefato({ escritores }) },
    });
    await recusado(c, "MANIFESTO_ILEGIVEL");
  }
});

// ------------------------------------------------------------ falha do gh: erro, não "nenhum"

Deno.test("o gh falha na lista de runs = erro (nunca 'sem livro'); na lista de artefatos e no download também; a pasta some", async () => {
  for (const onde of [
    (a) => a[0] === "api" && /workflows\/frota\.yml\/runs/.test(a[1]),
    (a) => a[0] === "api" && /artifacts/.test(a[1]),
    (a) => a[0] === "run" && a[1] === "download",
  ]) {
    const c = cenario({
      gh: {
        falhar: (args) => (onde(args) ? new Error("gh falhou: rede") : null),
      },
    });
    await assertRejects(() => carregar(c), Error, "rede");
    semPastasSobrando(c);
  }
});

Deno.test("o download escreve e depois falha = erro, e a pasta temporária some mesmo assim", async () => {
  const c = cenario({
    arquivos: {
      [nomeDe(SHA, R)]: (dir) => {
        escrever(dir, arquivosDoArtefato());
        throw new Error("gh run download falhou: conexão caiu");
      },
    },
  });
  await assertRejects(() => carregar(c), Error, "conexão");
  semPastasSobrando(c);
});

Deno.test("entradas torta: SHA, ramo ou gh inválidos = erro na hora, antes de qualquer chamada", async () => {
  const c = cenario();
  for (const mexer of [
    { sha: "abc" },
    { sha: SHA.toUpperCase() },
    { sha: undefined },
    { ramo: "ramo com espaço" },
    { ramo: "" },
    { ramo: "../x" },
    { rodarGh: undefined },
    { topoDoRamo: undefined },
    { arvoreIgual: undefined },
  ]) {
    await assertRejects(
      () => carregarLivroDaFrota({ ...c.opcoes, ...mexer }),
      Error,
    );
  }
  assertEquals(c.gh.chamadas.length, 0);
});

// ------------------------------------------------------------ a fonte, pelo portão de verdade

const prontidao = async (fonte, agora) => {
  const r = await prontidaoDaLoja(
    { ref: REF, shasServidos: [BASE_SERVIDA] },
    { migrations: PROJETO },
    {
      sha: SHA,
      topo: SHA,
      agora,
      partes: ["banco"],
      requeridas: [VERSAO],
      canais: {
        provasDeObjetos: [{ consulta: CONSULTA, versoes: [VERSAO] }],
        validadeDaEvidenciaHoras: 6,
      },
      deps: {
        migrationList: async () =>
          `Local | Remote | Time (UTC)\n ${VERSAO} | ${VERSAO} | 2026-12-01\n`,
        listarMigrationsNoSha: async () => [],
        arvoreIgual: async () => true,
        listarRuns: fonte.listarRuns,
        logDoRun: fonte.logDoRun,
      },
    },
  );
  assertEquals(r.lotes.length, 1, JSON.stringify(r.problemas));
  return r.lotes[0].prova;
};

/** A fonte combinada com o livro do artefato; o run R termina DEPOIS da prova (como o job de verdade). */
function fonteDe(c, { relogio } = {}) {
  return criarFonteDaFrota({
    ...c.opcoes,
    relogio: relogio ?? { agora: () => AGORA },
  });
}

Deno.test("portão: o livro do último frota.yml com sucesso dá POSITIVA; o próprio frota.yml (que terminou DEPOIS da prova) não a vence", async () => {
  const c = cenario();
  const r = await prontidao(fonteDe(c), AGORA);
  assertEquals(r.estado, "POSITIVA", r.motivo);
  assert(r.run.databaseId >= ID_BASE_DO_LIVRO);
});

const FONTES_RECUSADAS = [
  [
    "de outro ramo",
    {
      runs: [runRest(R, T0 - 30 * MIN, { head_branch: "outro" })],
      gh: { ignoraFiltros: true },
    },
  ],
  [
    "de outro workflow",
    {
      runs: [runRest(R, T0 - 30 * MIN, { path: ".github/workflows/x.yml" })],
      gh: { ignoraFiltros: true },
    },
  ],
  [
    "de outro evento",
    {
      runs: [runRest(R, T0 - 30 * MIN, { event: "push" })],
      gh: { ignoraFiltros: true },
    },
  ],
  [
    "de outra versão",
    {
      runs: [runRest(R, T0 - 30 * MIN, { head_sha: OUTRO_SHA })],
      gh: { ignoraFiltros: true },
    },
  ],
  ["de motor diferente", { arvoreIgual: async () => false }],
  ["expirado", { artefatos: { [R]: [artefatoRest(R, { expired: true })] } }],
  [
    "com livro de outro formato",
    {
      arquivos: {
        [nomeDe(SHA, R)]: arquivosDoArtefato({
          livro: JSON.stringify({ versao: 2, runs: [] }),
        }),
      },
    },
  ],
  [
    "com hash que não bate",
    {
      arquivos: {
        [nomeDe(SHA, R)]: { ...arquivosDoArtefato(), "diario.json": "{}" },
      },
    },
  ],
];
for (const [nome, ajuste] of FONTES_RECUSADAS) {
  Deno.test(`portão: artefato ${nome} = SEM_EVIDENCIA ("sem run conferir…"), a prova do livro não aparece`, async () => {
    const c = cenario(ajuste);
    const fonte = fonteDe(c);
    const r = await prontidao(fonte, AGORA);
    assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
    assertStringIncludes(r.motivo, `sem run "${TITULO}"`);
    assertEquals((await fonte.diagnostico()).valido, false);
  });
}

Deno.test("portão: livro recusado + o frota.yml real terminou depois de uma prova REAL do mesmo banco = SEM_EVIDENCIA (regra d: o job pode ter aplicado)", async () => {
  // prova real (do GitHub) às T0-20min, e um frota.yml terminando às T0-10min
  const real = {
    databaseId: 46_254_000_001,
    displayTitle: TITULO,
    headSha: SHA,
    createdAt: iso(T0 - 20 * MIN),
    updatedAt: iso(T0 - 19 * MIN),
    conclusion: "success",
    status: "completed",
  };
  const c = cenario({
    runs: [runRest(R, T0 - 30 * MIN, { head_branch: "outro" })],
    gh: {
      ignoraFiltros: true,
      listas: { [CONFERIR]: [real], [APLICAR]: [] },
      logs: { [real.databaseId]: veredito(SHA) },
    },
  });
  const r = await prontidao(fonteDe(c), AGORA);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${R}`);
});

Deno.test("portão: outro frota.yml MAIS NOVO (falhou depois) vence a prova do livro anterior (ele não escreveu este livro)", async () => {
  const falhou = runRest(R + 5, T0 - 5 * MIN, { conclusion: "failure" });
  const c = cenario({ runs: [runRest(R, T0 - 30 * MIN), falhou] });
  const r = await prontidao(fonteDe(c), AGORA);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, `apply ${falhou.id}`);
});

Deno.test("portão: livro com prova de OUTRO SHA (headSha ≠ versão) não vale, mesmo no artefato certo", async () => {
  const outro = livroComProva({ headSha: OUTRO_SHA });
  const c = cenario({
    arquivos: { [nomeDe(SHA, R)]: arquivosDoArtefato({ livro: outro }) },
  });
  const r = await prontidao(fonteDe(c), AGORA);
  assertEquals(r.estado, "SEM_EVIDENCIA", r.motivo);
  assertStringIncludes(r.motivo, "headSha");
});

Deno.test("fonte: o artefato é baixado UMA vez para várias lojas e lotes (memória por processo)", async () => {
  const c = cenario();
  const fonte = fonteDe(c);
  await prontidao(fonte, AGORA);
  await prontidao(fonte, AGORA);
  await fonte.listarRuns(CONFERIR, {});
  assertEquals(c.gh.downloads().length, 1);
  assertEquals(c.gh.listagens().length, 1);
  assertEquals(c.topos.length, 1);
});

Deno.test("fonte: falha de rede NÃO fica guardada (a próxima leitura tenta de novo); decisão (recusa) fica", async () => {
  let falhando = true;
  const c = cenario({
    gh: {
      falhar: (args) =>
        falhando && args[0] === "run" && args[1] === "download"
          ? new Error("gh run download falhou: rede")
          : null,
    },
  });
  const fonte = fonteDe(c);
  await assertRejects(() => fonte.listarRuns(CONFERIR, {}), Error, "rede");
  falhando = false;
  const lista = await fonte.listarRuns(CONFERIR, {});
  assertEquals(lista.filter((r) => r.databaseId >= ID_BASE_DO_LIVRO).length, 1);

  let comparacoes = 0;
  const recusada = cenario({
    arvoreIgual: async () => {
      comparacoes++;
      return false;
    },
  });
  const f2 = fonteDe(recusada);
  await f2.listarRuns(CONFERIR, {});
  await f2.listarRuns(CONFERIR, {});
  assertEquals(
    comparacoes,
    1,
    "a recusa por motor não se refaz a cada leitura",
  );
});

Deno.test("fonte: o diagnóstico diz de onde veio o livro, ou por que não entrou", async () => {
  const bom = fonteDe(cenario());
  const d = await bom.diagnostico();
  assertEquals(d.valido, true);
  assertEquals(d.runId, R);
  const ruim = fonteDe(cenario({ arvoreIgual: async () => false }));
  const dr = await ruim.diagnostico();
  assertEquals(dr.valido, false);
  assertEquals(dr.motivo, "MOTOR_DIFERENTE");
});

// ------------------------------------------------------------ dependenciasReais (o fio de verdade)

/** No Windows o resolverCliVercel só confere se `vercel.cmd` e o vc.js EXISTEM no PATH. */
async function comPathDaVercel(corpo) {
  if (Deno.build.os !== "windows") return await corpo();
  const dir = Deno.makeTempDirSync();
  Deno.mkdirSync(`${dir}/node_modules/vercel/dist`, { recursive: true });
  Deno.writeTextFileSync(`${dir}/vercel.cmd`, "");
  Deno.writeTextFileSync(`${dir}/node_modules/vercel/dist/vc.js`, "");
  const antes = Deno.env.get("PATH") ?? "";
  Deno.env.set("PATH", `${dir};${antes}`);
  try {
    return await corpo();
  } finally {
    Deno.env.set("PATH", antes);
    Deno.removeSync(dir, { recursive: true });
  }
}

async function commitDeHead() {
  const saida = await new Deno.Command("git", {
    args: ["rev-parse", "HEAD"],
    stdout: "piped",
    stderr: "null",
  }).output();
  return new TextDecoder().decode(saida.stdout).trim();
}

Deno.test("dependenciasReais({ frota }): junta o livro do frota.yml (git de verdade para topo e árvore); sem `frota`, nada de api nem de frota.yml", async () => {
  const head = await commitDeHead();
  assertEquals(head.length, 40, "o teste precisa de um checkout git com HEAD");
  const livro = livroComProva({ headSha: head });
  const run = runRest(R, T0 - 30 * MIN, { head_sha: head });
  const artefato = artefatoRest(R, {
    name: nomeDe(head, R),
    workflow_run: { id: R, head_branch: RAMO, head_sha: head },
  });
  await comPathDaVercel(async () => {
    const gh = ghFalso({
      runs: [run],
      topo: head,
      artefatos: { [R]: [artefato] },
      arquivos: {
        [nomeDe(head, R)]: arquivosDoArtefato({
          sha: head,
          livro,
        }),
      },
      listas: { [CONFERIR]: [], [APLICAR]: [] },
    });
    const reais = dependenciasReais({
      rodarGh: gh.rodarGh,
      frota: { sha: head, relogio: { agora: () => AGORA } },
    });
    const lista = await reais.listarRuns(CONFERIR, {});
    assertEquals(lista.length, 1);
    assert(lista[0].databaseId >= ID_BASE_DO_LIVRO);
    assertEquals(lista[0].headSha, head);
    assertStringIncludes(
      await reais.logDoRun(lista[0].databaseId),
      "VEREDITO-CONSULTA",
    );
    const d = await reais.diagnosticoDoLivroDaFrota();
    assertEquals(d.valido, true);
    assertEquals(d.runId, R);
    assertStringIncludes(await reais.descricaoDoLivroDaFrota(), String(R));

    // sem `frota`: o comportamento de sempre (nenhuma chamada `api`, nada de livro)
    const gh2 = ghFalso({ listas: { [CONFERIR]: [] } });
    const antigas = dependenciasReais({ rodarGh: gh2.rodarGh });
    assertEquals(await antigas.listarRuns(CONFERIR, {}), []);
    assertEquals(gh2.chamadas.filter((x) => x.args[0] === "api").length, 0);
    assertEquals(antigas.diagnosticoDoLivroDaFrota, undefined);
  });
});

/** Conferir lido e sentinelas (api …/runs?per_page=1) chamadas, no gh do cenário. */
const leiturasDeConferir = (gh) => ({
  listas: gh.chamadas.filter(
    (x) =>
      x.args[0] === "run" && x.args[1] === "list" && x.args.includes(CONFERIR),
  ).length,
  sentinelas: gh.chamadas.filter(
    (x) => x.args[0] === "api" && /\/runs\?per_page=1$/.test(x.args[1]),
  ).length,
});

Deno.test("PC: criarFonteDaFrota RELÊ a lista de runs aos 60 s e nunca chama a sentinela da cota (essa conferência é só do job)", async () => {
  const c = cenario();
  const relogio = { t: AGORA, agora: () => relogio.t };
  const fonte = fonteDe(c, { relogio });
  await fonte.listarRuns(CONFERIR, {});
  relogio.t += 59_999;
  await fonte.listarRuns(CONFERIR, {});
  assertEquals(leiturasDeConferir(c.gh).listas, 1);
  relogio.t += 1;
  await fonte.listarRuns(CONFERIR, {});
  assertEquals(leiturasDeConferir(c.gh).listas, 2, "aos 60 s relê");
  relogio.t += 15 * MIN;
  await fonte.listarRuns(CONFERIR, {});
  assertEquals(leiturasDeConferir(c.gh).listas, 3);
  assertEquals(leiturasDeConferir(c.gh).sentinelas, 0);
});

Deno.test("PC: dependenciasReais({ frota }) RELÊ a lista de runs aos 60 s (sem sentinela)", async () => {
  const head = await commitDeHead();
  const livro = livroComProva({ headSha: head });
  const run = runRest(R, T0 - 30 * MIN, { head_sha: head });
  const artefato = artefatoRest(R, {
    name: nomeDe(head, R),
    workflow_run: { id: R, head_branch: RAMO, head_sha: head },
  });
  await comPathDaVercel(async () => {
    const gh = ghFalso({
      runs: [run],
      topo: head,
      artefatos: { [R]: [artefato] },
      arquivos: { [nomeDe(head, R)]: arquivosDoArtefato({ sha: head, livro }) },
      listas: { [CONFERIR]: [], [APLICAR]: [] },
    });
    const relogio = { t: AGORA, agora: () => relogio.t };
    const reais = dependenciasReais({
      rodarGh: gh.rodarGh,
      frota: { sha: head, relogio },
    });
    await reais.listarRuns(CONFERIR, {});
    relogio.t += 61_000;
    await reais.listarRuns(CONFERIR, {});
    relogio.t += 15 * MIN;
    await reais.listarRuns(CONFERIR, {});
    assertEquals(leiturasDeConferir(gh).listas, 3);
    assertEquals(leiturasDeConferir(gh).sentinelas, 0);
  });
});

Deno.test("dependenciasReais({ frota }): artefato de outro ramo = nenhuma prova virtual (a lista só traz o que o GitHub tem)", async () => {
  const head = await commitDeHead();
  const livro = livroComProva({ headSha: head });
  const run = runRest(R, T0 - 30 * MIN, {
    head_sha: head,
    head_branch: "outro",
  });
  await comPathDaVercel(async () => {
    const gh = ghFalso({
      runs: [run],
      ignoraFiltros: true,
      topo: head,
      artefatos: { [R]: [artefatoRest(R, { name: nomeDe(head, R) })] },
      arquivos: {
        [nomeDe(head, R)]: arquivosDoArtefato({
          sha: head,
          livro,
        }),
      },
      listas: { [CONFERIR]: [], [APLICAR]: [] },
    });
    const reais = dependenciasReais({
      rodarGh: gh.rodarGh,
      frota: { sha: head, relogio: { agora: () => AGORA } },
    });
    assertEquals(await reais.listarRuns(CONFERIR, {}), []);
    assertEquals(gh.downloads().length, 0);
    assertStringIncludes(
      await reais.descricaoDoLivroDaFrota(),
      "SEM_RUN_COM_SUCESSO",
    );
  });
});

Deno.test("dependenciasReais({ frota }): SHA inválido = erro na montagem (o portão nunca roda sem saber a versão)", async () => {
  await comPathDaVercel(async () => {
    for (const frota of [
      {},
      { sha: "abc" },
      { sha: SHA.toUpperCase() },
      null,
      "x",
    ]) {
      let erro = null;
      try {
        dependenciasReais({ rodarGh: async () => "[]", frota });
      } catch (e) {
        erro = e;
      }
      assert(erro, `frota=${JSON.stringify(frota)} devia recusar`);
    }
  });
});

// ------------------------------------------------------------ o livro v2: a pasta vive com a fonte (T6j)

Deno.test("v2: o log de uma prova se lê DEPOIS de o carregar voltar; liberar solta o livro, apaga a pasta e é idempotente", async () => {
  const c = cenario();
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(typeof r.liberar, "function");
  const [prova] = await r.livro.listarRuns(CONFERIR, {});
  // a pasta está lá, e o log mora em logs/<id>.log dentro dela
  assert(existe(path.join(c.pastas[0], "logs", `${prova.databaseId}.log`)));
  assertStringIncludes(
    await r.livro.logDoRun(prova.databaseId),
    "VEREDITO-CONSULTA",
  );
  await r.liberar();
  semPastasSobrando(c);
  await r.liberar(); // de novo: nada acontece
  // sem a pasta o log não se afirma (nunca o texto errado)
  await assertRejects(
    () => r.livro.logDoRun(prova.databaseId),
    Error,
    "não se lê",
  );
  // liberar encerrou o livro: o caminho ficou livre (senão: LIVRO_EM_USO)
  criarLivro({ caminho: path.join(c.pastas[0], ARQUIVO_DO_LIVRO) }).encerrar();
});

Deno.test("fonte.liberar(): apaga a pasta baixada; sem leitura nenhuma não faz nada; é idempotente", async () => {
  const c = cenario();
  const fonte = fonteDe(c);
  await fonte.liberar(); // nada lido ainda
  assertEquals(c.gh.chamadas.length, 0);
  await prontidao(fonte, AGORA);
  assert(c.pastas.every(existe), "a pasta tem de viver enquanto há leitura");
  await fonte.liberar();
  semPastasSobrando(c);
  await fonte.liberar();
});

Deno.test("fonte.liberar(): se a leitura falhou, não há o que soltar e não lança", async () => {
  const c = cenario({
    gh: { falhar: (args) => (args[0] === "api" ? new Error("rede") : null) },
  });
  const fonte = fonteDe(c);
  await assertRejects(() => fonte.diagnostico(), Error, "rede");
  await fonte.liberar();
});

Deno.test("saída do processo: a pasta que ninguém liberou é apagada (processo filho de verdade)", async () => {
  const fixture = Deno.makeTempDirSync({ prefix: "lf-filho-fixture-" });
  const raiz = Deno.makeTempDirSync({ prefix: "lf-filho-" });
  try {
    escrever(fixture, arquivosDoArtefato());
    const motor = new URL(
      "../scripts/frota/orquestrador/livro-da-frota.mjs",
      import.meta.url,
    ).href;
    const script = path.join(raiz, "filho.mjs");
    Deno.writeTextFileSync(
      script,
      `import { cpSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { carregarLivroDaFrota } from ${JSON.stringify(motor)};
const cfg = JSON.parse(process.argv[2]);
const rodarGh = async (args) => {
  if (args[0] === "api" && args[1].includes("workflows/frota.yml/runs"))
    return JSON.stringify({ total_count: 1, workflow_runs: [cfg.run] });
  if (args[0] === "api" && args[1].includes("/artifacts"))
    return JSON.stringify({ total_count: 1, artifacts: [cfg.artefato] });
  if (args[0] === "run" && args[1] === "download") {
    cpSync(cfg.fixture, args[args.indexOf("--dir") + 1], { recursive: true });
    return "";
  }
  throw new Error("gh inesperado " + args.join(" "));
};
const r = await carregarLivroDaFrota({
  sha: cfg.sha, ramo: cfg.ramo, rodarGh,
  topoDoRamo: async () => cfg.topo, arvoreIgual: async () => true,
  relogio: { agora: () => cfg.agora },
  criarPasta: () => mkdtempSync(path.join(cfg.raiz, "baixa-")),
});
if (!r.valido) throw new Error("recusou: " + r.motivo);
console.log("PASTA=" + path.join(cfg.raiz, process.argv[3]));
// sai SEM chamar liberar()
`,
    );
    const cfg = {
      run: runRest(R, T0 - 30 * MIN),
      artefato: artefatoRest(R),
      fixture,
      sha: SHA,
      ramo: RAMO,
      topo: TOPO,
      agora: AGORA,
      raiz,
    };
    const saida = await new Deno.Command(Deno.execPath(), {
      args: [
        "run",
        "--allow-all",
        "--no-check",
        "--sloppy-imports",
        script,
        JSON.stringify(cfg),
        "",
      ],
      stdout: "piped",
      stderr: "piped",
    }).output();
    const erro = new TextDecoder().decode(saida.stderr);
    assertEquals(saida.code, 0, erro);
    assert(new TextDecoder().decode(saida.stdout).includes("PASTA="));
    const sobras = [...Deno.readDirSync(raiz)].filter((e) =>
      e.name.startsWith("baixa-"),
    );
    assertEquals(
      sobras.map((e) => e.name),
      [],
      "a pasta baixada ficou para trás depois da saída do processo",
    );
  } finally {
    Deno.removeSync(fixture, { recursive: true });
    Deno.removeSync(raiz, { recursive: true });
  }
});

// ------------------------------------------------------------ os escritores DENTRO do livro contra os do manifesto (T6j)

Deno.test("escritores do livro v2 ≠ escritores do manifesto = ESCRITORES_NAO_BATEM (sobra, falta, tentativa trocada); a pasta some", async () => {
  const antes = runRest(R - 7, T0 - 3 * HORA, { conclusion: "failure" });
  const com = (livroEscritores, manifestoEscritores) =>
    cenario({
      gh: { outrosRuns: [antes] },
      arquivos: {
        [nomeDe(SHA, R)]: arquivosDoArtefato({
          escritores: manifestoEscritores,
          livro: livroComProva({ escritores: livroEscritores }),
        }),
      },
    });
  // o livro tem um escritor que o manifesto não conta
  await recusado(
    com([antes.id, 77], [escritor(antes.id)]),
    "ESCRITORES_NAO_BATEM",
  );
  // o manifesto conta um escritor que o livro não tem
  await recusado(com([], [escritor(antes.id)]), "ESCRITORES_NAO_BATEM");
  // os dois contam o mesmo run, mas o livro o tem na tentativa 2 (a 2 nunca escreve: D7)
  await recusado(
    com([{ runId: antes.id, attempt: 2 }], [escritor(antes.id)]),
    "ESCRITORES_NAO_BATEM",
  );
  // com o mesmo conjunto nos dois lados, entra
  const bom = com([antes.id], [escritor(antes.id)]);
  const r = await carregar(bom);
  assertEquals(r.valido, true, JSON.stringify(r));
  await r.liberar();
});

Deno.test("escritores do livro v2 ≠ escritores do manifesto continua recusando quando a diferença está SÓ no escritor re-run (a comparação não foi afrouxada)", async () => {
  const refeito = runRest(R - 7, T0 - 3 * HORA, {
    conclusion: "failure",
    run_attempt: 2,
  });
  const com = (livroEscritores, manifestoEscritores) =>
    cenario({
      gh: { outrosRuns: [refeito] },
      arquivos: {
        [nomeDe(SHA, R)]: arquivosDoArtefato({
          escritores: manifestoEscritores,
          livro: livroComProva({ escritores: livroEscritores }),
        }),
      },
    });
  // o livro tem { refeito, 2 } (a 2 nunca escreve: D7) e o manifesto só { refeito, 1 }
  await recusado(
    com(
      [{ runId: refeito.id, attempt: 2 }, R],
      [escritor(refeito.id), escritor(R)],
    ),
    "ESCRITORES_NAO_BATEM",
  );
  // o manifesto cita o re-run e o livro não
  await recusado(
    com([R], [escritor(refeito.id), escritor(R)]),
    "ESCRITORES_NAO_BATEM",
  );
  // o livro cita o re-run e o manifesto não
  await recusado(com([refeito.id, R], [escritor(R)]), "ESCRITORES_NAO_BATEM");
  // o mesmo conjunto dos dois lados, com o re-run: entra
  const bom = com([refeito.id, R], [escritor(refeito.id), escritor(R)]);
  const r = await carregar(bom);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.foraDoLivro, [refeito.id]);
  await r.liberar();
});

Deno.test("portão: o escritor re-run fica FORA de runsDoLivro e a evidência o trata como apply sem loja (regra d): a prova que começou antes do fim da tentativa 2 perde; com a tentativa 1 ele seria só escritor", async () => {
  // R1 escreveu o livro na tentativa 1, e a tentativa 2 (um Re-run) terminou às T0-12min,
  // DEPOIS do início da prova (T0-20min). O run R, o do artefato, continua sendo dono do livro.
  const comRerun = (tentativa) => {
    const r1 = runRest(R - 8, T0 - 3 * HORA, {
      conclusion: "failure",
      run_attempt: tentativa,
      updated_at: iso(T0 - 12 * MIN),
    });
    return cenario({
      runs: [runRest(R, T0 - 30 * MIN), r1],
      arquivos: {
        [nomeDe(SHA, R)]: arquivosDoArtefato({
          escritores: [escritor(r1.id), escritor(R)],
        }),
      },
    });
  };
  const re = comRerun(2);
  const fonteRe = fonteDe(re);
  const diag = await fonteRe.diagnostico();
  assertEquals(diag.valido, true, JSON.stringify(diag));
  assertEquals(diag.runsDoLivro.includes(R - 8), false);
  assertEquals(diag.foraDoLivro, [R - 8]);
  const vence = await prontidao(fonteRe, AGORA);
  assertEquals(vence.estado, "SEM_EVIDENCIA", vence.motivo);
  assertStringIncludes(vence.motivo, `apply ${R - 8}`);
  // contraste: o MESMO run na tentativa 1 é escritor do livro e não vence a prova
  const normal = comRerun(1);
  const positiva = await prontidao(fonteDe(normal), AGORA);
  assertEquals(positiva.estado, "POSITIVA", positiva.motivo);
});

Deno.test("descreverLivroDaFrota diz quantos escritores ficaram de fora por re-run", async () => {
  const refeito = runRest(R - 7, T0 - 3 * HORA, {
    conclusion: "failure",
    run_attempt: 2,
  });
  const normal1 = runRest(R - 9, T0 - 4 * HORA, { conclusion: "failure" });
  const c = cenario({
    gh: { outrosRuns: [normal1, refeito] },
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        escritores: [escritor(normal1.id), escritor(refeito.id), escritor(R)],
      }),
    },
  });
  const r = await carregar(c);
  assertStringIncludes(descreverLivroDaFrota(r), "1 escritor(es) anterior(es)");
  assertStringIncludes(descreverLivroDaFrota(r), "1 re-executado(s)");
  await r.liberar();
  const normal = await carregar(cenario());
  assertEquals(descreverLivroDaFrota(normal).includes("re-executado"), false);
  await normal.liberar();
});

// ------------------------------------------------------------ T10: o diário do artefato

Deno.test("T10: o livro válido entrega também o diario.json do artefato (já com o hash conferido) — quem dispara o job o lê daqui, sem baixar de novo", async () => {
  const diarioDoJob = { versao: 1, sha: SHA, lojas: {} };
  const c = cenario({
    arquivos: {
      [nomeDe(SHA, R)]: arquivosDoArtefato({
        extras: { "diario.json": `${JSON.stringify(diarioDoJob)}\n` },
      }),
    },
  });
  const r = await carregar(c);
  assertEquals(r.valido, true, JSON.stringify(r));
  assertEquals(r.diario, diarioDoJob);
  // o diário não vaza para o diagnóstico que o portão guarda e imprime
  const fonte = criarFonteDaFrota({ ...c.opcoes });
  assertEquals(Object.hasOwn(await fonte.diagnostico(), "diario"), false);
  // com o livro v2 (T6j) a pasta vive até liberar: cada leitura solta a sua
  await r.liberar();
  await fonte.liberar();
  semPastasSobrando(c);
});

Deno.test("T10: artefato SEM diario.json, ou com um que não é JSON, continua entrando como livro (o portão não usa o diário) — mas `diario` vem null", async () => {
  const semDiario = arquivosDoArtefato();
  const torto = arquivosDoArtefato({ extras: { "diario.json": "{nao json" } });
  for (const arquivos of [semDiario, torto]) {
    if (arquivos === semDiario) {
      // tira o diario.json do manifesto e da pasta
      const manifesto = JSON.parse(arquivos["manifesto.json"]);
      Reflect.deleteProperty(manifesto.arquivos, "diario.json");
      arquivos["manifesto.json"] = `${JSON.stringify(manifesto)}\n`;
      Reflect.deleteProperty(arquivos, "diario.json");
    }
    const c = cenario({ arquivos: { [nomeDe(SHA, R)]: arquivos } });
    const r = await carregar(c);
    assertEquals(r.valido, true, JSON.stringify(r));
    assertEquals(r.diario, null);
    await r.liberar();
  }
});

Deno.test("T10: artefato adulterado (hash do diario.json não bate) = MANIFESTO_NAO_BATE — o diário nunca chega a quem dispara sem passar pelo manifesto", async () => {
  const bom = arquivosDoArtefato();
  const c = cenario({
    arquivos: {
      [nomeDe(SHA, R)]: {
        ...bom,
        "diario.json": '{"versao":1,"x":"trocado"}\n',
      },
    },
  });
  await recusado(c, "MANIFESTO_NAO_BATE");
});
