#!/usr/bin/env node
/* eslint-disable security/detect-object-injection -- as chaves são as etapas fechadas deste arquivo (conferir/aplicar/functions) e os nomes de opção já conferidos em lerArgumentos; nenhuma vem de entrada remota. */
/* eslint-disable security/detect-non-literal-fs-filename -- grava só nos arquivos que o dono passa em --saida/--json; nenhuma entrada remota vira caminho. */
/**
 * medir-tempo-da-release.mjs — quanto tempo uma release levou para chegar ao
 * banco e às functions de cada loja (29/11/2026).
 *
 * POR QUE EXISTE: o dono perguntou, antes de vender em massa, se "parte por
 * parte demora". O front sobe para todas as lojas num promote só; banco e
 * functions sobem loja por loja, run por run (PLANO-ORQUESTRADOR-BANCO-EM-LOTE
 * -29-11). Sem uma medida do ANTES, ninguém sabe se o orquestrador melhorou
 * alguma coisa. Este comando é a régua: a mesma conta antes e depois.
 *
 * O QUE ELE LÊ (só leitura, `gh run list` / `gh run view`): os runs dos três
 * workflows que levam uma release ao backend de uma loja, nos SHAs pedidos, e
 * acha a loja e a etapa pelo TÍTULO do run, os mesmos títulos que o portão
 * (publicar-release.mjs) usa como evidência:
 *   - conferir-banco-da-loja.yml  `conferir <consulta> em <projeto>`
 *   - aplicar-migrations.yml      `aplicar em <projeto>: <migracoes>`
 *   - publicar-functions.yml      `publicar functions em <projeto>: <functions>`
 *     (antes do run-name de 29/11 o título era só o nome do workflow; aí a
 *     loja vem do nome do job, `Publica em <projeto>`).
 * Um SHA só costuma não bastar: o banco sobe do SHA do PR que trouxe a
 * migration e as functions do SHA da release. Por isso --sha se repete.
 *
 * AS CONTAS (por loja, por etapa e no total):
 *   execução = início → fim de cada run (updatedAt de um run terminado);
 *   fila     = criado → início (startedAt do GitHub). ATENÇÃO: o startedAt
 *              é o início da TENTATIVA; num run de uma tentativa ele costuma
 *              ser igual ao criado, e a espera por runner ou pelo grupo de
 *              concorrência do banco fica DENTRO da execução;
 *   janela   = do primeiro disparo ao último fim;
 *   parado   = janela menos a união dos intervalos dos runs: o tempo em que
 *              nada rodava (quem dispara pensando, lendo log, esperando).
 * Run em andamento ou com data ilegível fica fora das somas e é listado; run
 * que falhou CONTA (o tempo foi gasto) e é listado.
 *
 * Uso:
 *   node scripts/frota/medir-tempo-da-release.mjs --sha <40hex> [--sha <40hex>...] [--saida <arquivo.md>] [--json <arquivo>]
 * Saída: 0 = medido; 1 = nenhum run achado ou o gh falhou; 2 = uso errado.
 * Nunca dispara, cancela nem repete run: o gh que a coleta recebe recusa tudo
 * que não seja `run list` e `run view` sem --log.
 */

import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Workflow → etapa. A ordem é a ordem da release numa loja. */
const ETAPAS_POR_WORKFLOW = new Map([
  ["conferir-banco-da-loja.yml", "conferir"],
  ["aplicar-migrations.yml", "aplicar"],
  ["publicar-functions.yml", "functions"],
]);
export const WORKFLOWS_DA_RELEASE = [...ETAPAS_POR_WORKFLOW.keys()];
const ETAPAS = [...ETAPAS_POR_WORKFLOW.values()];
/** O título do publicar antes do run-name de 29/11 (o `name:` do workflow). */
export const TITULO_ANTIGO_DO_PUBLICAR = "Publicar edge functions (Supabase)";
/** Runs pedidos por (workflow, SHA). Lista que volta cheia é recusada. */
export const LIMITE_POR_LISTA = 200;
const CAMPOS_DO_RUN =
  "databaseId,displayTitle,createdAt,startedAt,updatedAt,status,conclusion";
const SEM_LOJA = "(sem loja)";
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_PROJETO = "[a-z0-9][a-z0-9-]*";
const TITULOS = {
  conferir: new RegExp(`^conferir ([0-9a-z][0-9a-z-]*) em (${RE_PROJETO})$`),
  aplicar: new RegExp(`^aplicar em (${RE_PROJETO}): ([^\\r\\n]+)$`),
  functions: new RegExp(
    `^publicar functions em (${RE_PROJETO}): ([^\\r\\n]+)$`,
  ),
};
const RE_JOB_DO_PUBLICAR = new RegExp(`^Publica em (${RE_PROJETO})$`);

class UsoErrado extends Error {}

const USO =
  "uso: node scripts/frota/medir-tempo-da-release.mjs --sha <40hex> [--sha <40hex>...] [--saida <arquivo.md>] [--json <arquivo>]";

/**
 * Etapa e loja de um run, pelo título. `nomesDosJobs` só serve ao publicar
 * antigo (sem run-name): exatamente UM job `Publica em <projeto>`. Devolve
 * null se o workflow não é da release; loja null se o título não diz.
 */
export function classificarRun(workflow, run, nomesDosJobs = null) {
  const etapa = ETAPAS_POR_WORKFLOW.get(workflow);
  if (!etapa) return null;
  const titulo = String(run?.displayTitle ?? "");
  const m = TITULOS[etapa].exec(titulo);
  if (m) {
    // conferir: (consulta, projeto); aplicar/functions: (projeto, detalhe)
    return etapa === "conferir"
      ? { etapa, loja: m[2], detalhe: m[1] }
      : { etapa, loja: m[1], detalhe: m[2] };
  }
  if (etapa === "functions" && titulo === TITULO_ANTIGO_DO_PUBLICAR) {
    const lojas = (Array.isArray(nomesDosJobs) ? nomesDosJobs : [])
      .map((n) => RE_JOB_DO_PUBLICAR.exec(String(n))?.[1])
      .filter(Boolean);
    return { etapa, loja: lojas.length === 1 ? lojas[0] : null, detalhe: "" };
  }
  return { etapa, loja: null, detalhe: "" };
}

const tempo = (texto) => {
  const t = Date.parse(texto ?? "");
  return Number.isFinite(t) ? t : null;
};

/** Soma o comprimento da união de intervalos [inicio, fim] (ms). */
function uniao(intervalos) {
  const ordenados = [...intervalos].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let atual = null;
  for (const [i, f] of ordenados) {
    if (!atual || i > atual[1]) {
      if (atual) total += atual[1] - atual[0];
      atual = [i, f];
    } else if (f > atual[1]) atual[1] = f;
  }
  if (atual) total += atual[1] - atual[0];
  return total;
}

function etapasVazias() {
  return Object.fromEntries(
    ETAPAS.map((e) => [e, { runs: 0, execucaoMs: 0, filaMs: 0 }]),
  );
}

/** Junta um grupo de runs medidos numa linha (loja ou total). */
function resumir(medidos) {
  if (!medidos.length)
    return {
      runs: 0,
      etapas: etapasVazias(),
      execucaoMs: 0,
      filaMs: 0,
      inicio: null,
      fim: null,
      janelaMs: 0,
      ocupadoMs: 0,
      paradoMs: 0,
    };
  const etapas = etapasVazias();
  let execucaoMs = 0;
  let filaMs = 0;
  for (const r of medidos) {
    etapas[r.etapa].runs += 1;
    etapas[r.etapa].execucaoMs += r.execucaoMs;
    etapas[r.etapa].filaMs += r.filaMs;
    execucaoMs += r.execucaoMs;
    filaMs += r.filaMs;
  }
  const inicio = Math.min(...medidos.map((r) => r.criado));
  const fim = Math.max(...medidos.map((r) => r.fim));
  const janelaMs = fim - inicio;
  const ocupadoMs = uniao(medidos.map((r) => [r.criado, r.fim]));
  return {
    runs: medidos.length,
    etapas,
    execucaoMs,
    filaMs,
    inicio: new Date(inicio).toISOString(),
    fim: new Date(fim).toISOString(),
    janelaMs,
    ocupadoMs,
    paradoMs: janelaMs - ocupadoMs,
  };
}

/**
 * A medição. `itens` = [{ workflow, run, jobs? }] (jobs = nomes dos jobs, só
 * para o publicar antigo). Run repetido (mesmo databaseId) conta uma vez.
 */
export function medirRelease(itens) {
  const vistos = new Set();
  const medidos = [];
  const emAndamento = [];
  const ilegiveis = [];
  const naoSucesso = [];
  for (const { workflow, run, jobs } of itens) {
    const c = classificarRun(workflow, run, jobs);
    if (!c) continue;
    const id = run?.databaseId;
    if (vistos.has(id)) continue;
    vistos.add(id);
    const ficha = {
      databaseId: id,
      titulo: String(run?.displayTitle ?? ""),
      etapa: c.etapa,
      loja: c.loja ?? SEM_LOJA,
      conclusao: run?.conclusion ?? null,
    };
    if (run?.status !== "completed") {
      emAndamento.push({ ...ficha, status: run?.status ?? null });
      continue;
    }
    const criado = tempo(run.createdAt);
    const iniciado = tempo(run.startedAt) ?? criado;
    const fim = tempo(run.updatedAt);
    if (
      criado === null ||
      fim === null ||
      iniciado < criado ||
      fim < iniciado
    ) {
      ilegiveis.push(ficha);
      continue;
    }
    if (run.conclusion !== "success") naoSucesso.push(ficha);
    medidos.push({
      ...ficha,
      criado,
      fim,
      execucaoMs: fim - iniciado,
      filaMs: iniciado - criado,
    });
  }
  const porLoja = new Map();
  for (const r of medidos) {
    if (!porLoja.has(r.loja)) porLoja.set(r.loja, []);
    porLoja.get(r.loja).push(r);
  }
  const lojas = [...porLoja.entries()]
    .map(([loja, rs]) => ({ loja, ...resumir(rs) }))
    .sort(
      (a, b) =>
        (a.loja === SEM_LOJA) - (b.loja === SEM_LOJA) ||
        Date.parse(a.inicio) - Date.parse(b.inicio),
    );
  return {
    total: resumir(medidos),
    lojas,
    emAndamento,
    ilegiveis,
    naoSucesso,
  };
}

/** "1 h 05 min 03 s", "4 min 12 s", "18 s" (arredonda para baixo). */
export function formatarDuracao(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(s / 3600);
  const min = Math.floor((s % 3600) / 60);
  const seg = s % 60;
  const dois = (n) => String(n).padStart(2, "0");
  if (h) return `${h} h ${dois(min)} min ${dois(seg)} s`;
  if (min) return `${min} min ${dois(seg)} s`;
  return `${seg} s`;
}

const celula = (texto) =>
  String(texto ?? "")
    .replaceAll("|", "\\|")
    .replace(/\r?\n/g, " ");

/** O relatório em markdown (o que vai para MEDICAO-TEMPO-RELEASE-*.md). */
export function formatarMarkdown(m, { shas, geradoEm }) {
  const d = formatarDuracao;
  const linhas = [
    "# Tempo da release no banco e nas functions",
    "",
    `Medido em ${geradoEm} por scripts/frota/medir-tempo-da-release.mjs (só leitura).`,
    `SHAs: ${shas.map((s) => `\`${s}\``).join(", ")}`,
    "",
    "## Total",
    "",
    `- Janela total (primeiro disparo → último fim): **${d(m.total.janelaMs)}**${m.total.inicio ? ` (${m.total.inicio} → ${m.total.fim})` : ""}`,
    `- Runs medidos: ${m.total.runs}`,
    `- Execução somada dos runs: ${d(m.total.execucaoMs)}; fila somada: ${d(m.total.filaMs)}`,
    `- Algum run rodando: ${d(m.total.ocupadoMs)}; nada rodando (parado entre runs): ${d(m.total.paradoMs)}`,
    "",
    "## Por loja",
    "",
    "| Loja | Runs | Janela | Execução | Parado entre runs | conferir (runs / execução) | aplicar (runs / execução) | functions (runs / execução) |",
    "|---|---|---|---|---|---|---|---|",
  ];
  for (const l of m.lojas) {
    const e = (nome) =>
      `${l.etapas[nome].runs} / ${d(l.etapas[nome].execucaoMs)}`;
    linhas.push(
      `| ${celula(l.loja)} | ${l.runs} | ${d(l.janelaMs)} | ${d(l.execucaoMs)} | ${d(l.paradoMs)} | ${e("conferir")} | ${e("aplicar")} | ${e("functions")} |`,
    );
  }
  if (!m.lojas.length) linhas.push("| (nenhum run) | 0 | | | | | | |");
  const lista = (titulo, rs) => {
    if (!rs.length) return;
    linhas.push("", `## ${titulo}`, "");
    for (const r of rs)
      linhas.push(
        `- run ${r.databaseId} (${r.etapa}, ${celula(r.loja)}): ${celula(r.titulo)}${r.conclusao ? ` — ${r.conclusao}` : ""}`,
      );
  };
  lista("Runs que não terminaram em sucesso (contam no tempo)", m.naoSucesso);
  lista("Runs em andamento (fora das somas)", m.emAndamento);
  lista("Runs com data ilegível (fora das somas)", m.ilegiveis);
  linhas.push(
    "",
    "Execução = início → fim de cada run; fila = criado → início; janela = primeiro disparo → último fim;",
    "parado = janela menos a união dos intervalos dos runs (tempo em que nada rodava).",
    "O startedAt do GitHub é o início da tentativa: num run de uma tentativa a fila sai ~0 e a espera por runner fica na execução.",
    "",
  );
  return linhas.join("\n");
}

/**
 * Embrulha um executor do gh e recusa, ANTES de rodar, tudo que não seja
 * leitura de run: só `run list` e `run view` (sem --log, que é grande e não
 * serve à conta).
 */
export function ghSoLeitura(executarGh) {
  return async (args) => {
    const ok =
      Array.isArray(args) &&
      args[0] === "run" &&
      (args[1] === "list" || args[1] === "view") &&
      !args.includes("--log") &&
      !args.includes("--log-failed");
    if (!ok)
      throw new Error(
        `o medidor só lê runs (gh run list / gh run view); recusado: gh ${Array.isArray(args) ? args.join(" ") : String(args)}`,
      );
    return executarGh(args);
  };
}

/**
 * Lê os runs dos três workflows da release em cada SHA (`--commit`). Lista
 * que volta com LIMITE_POR_LISTA runs é recusada: pode ter sido cortada.
 */
export async function coletarRuns({ shas, gh }) {
  const leitor = ghSoLeitura(gh);
  const itens = [];
  for (const sha of shas) {
    for (const workflow of WORKFLOWS_DA_RELEASE) {
      const runs = JSON.parse(
        await leitor([
          "run",
          "list",
          "--workflow",
          workflow,
          "--commit",
          sha,
          "--limit",
          String(LIMITE_POR_LISTA),
          "--json",
          CAMPOS_DO_RUN,
        ]),
      );
      if (!Array.isArray(runs))
        throw new Error(`gh run list de ${workflow} não devolveu uma lista`);
      if (runs.length >= LIMITE_POR_LISTA)
        throw new Error(
          `${workflow} em ${sha} devolveu ${runs.length} runs, o limite da leitura: a medição pode estar cortada; nada foi medido`,
        );
      for (const run of runs) {
        let jobs;
        if (
          workflow === "publicar-functions.yml" &&
          run?.displayTitle === TITULO_ANTIGO_DO_PUBLICAR
        ) {
          const v = JSON.parse(
            await leitor([
              "run",
              "view",
              String(Number(run.databaseId)),
              "--json",
              "jobs",
            ]),
          );
          jobs = (v?.jobs ?? []).map((j) => j?.name);
        }
        itens.push({ workflow, run, jobs });
      }
    }
  }
  return itens;
}

export function lerArgumentos(argv) {
  const shas = [];
  let saida = null;
  let json = null;
  for (let i = 0; i < argv.length; i++) {
    const op = argv[i];
    const valor = argv[i + 1];
    if (!["--sha", "--saida", "--json"].includes(op))
      throw new UsoErrado(`opção desconhecida: ${String(op)}`);
    if (valor === undefined || valor.startsWith("--"))
      throw new UsoErrado(`${op} precisa de um valor`);
    i++;
    if (op === "--sha") {
      if (!RE_SHA.test(valor))
        throw new UsoErrado(
          `--sha precisa ser o SHA completo (40 hex minúsculos): ${valor}`,
        );
      if (!shas.includes(valor)) shas.push(valor);
    } else if (op === "--saida") saida = valor;
    else json = valor;
  }
  if (!shas.length) throw new UsoErrado("falta --sha");
  return { shas, saida, json };
}

/**
 * `deps`: gh(args) → stdout (texto), escrever(linha), gravar(arquivo, texto)?,
 * agora()? (ms). Nunca lança: erro vira código.
 */
export async function executar(argv, deps) {
  const escrever = deps.escrever ?? console.log;
  let a;
  try {
    a = lerArgumentos(argv);
  } catch (e) {
    if (!(e instanceof UsoErrado)) throw e;
    escrever(e.message);
    escrever(USO);
    return { codigo: 2 };
  }
  let itens;
  try {
    itens = await coletarRuns({ shas: a.shas, gh: deps.gh });
  } catch (e) {
    escrever(`NÃO MEDIDO: ${e?.message ?? String(e)}`);
    return { codigo: 1 };
  }
  const m = medirRelease(itens);
  if (!m.total.runs && !m.emAndamento.length && !m.ilegiveis.length) {
    escrever(
      `NÃO MEDIDO: nenhum run de ${WORKFLOWS_DA_RELEASE.join(", ")} nos SHAs ${a.shas.join(", ")}`,
    );
    return { codigo: 1 };
  }
  const agora = deps.agora ? deps.agora() : Date.now();
  const md = formatarMarkdown(m, {
    shas: a.shas,
    geradoEm: new Date(agora).toISOString(),
  });
  escrever(md);
  const gravar =
    deps.gravar ?? ((arquivo, texto) => writeFileSync(arquivo, texto));
  if (a.saida) gravar(a.saida, md);
  if (a.json)
    gravar(a.json, `${JSON.stringify({ shas: a.shas, ...m }, null, 2)}\n`);
  return { codigo: 0, medicao: m };
}

function ghReal(args) {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      { maxBuffer: 32 * 1024 * 1024, timeout: 120000, windowsHide: true },
      (erro, stdout, stderr) => {
        if (erro)
          reject(
            new Error(
              `gh ${args.slice(0, 2).join(" ")} falhou: ${String(
                stderr || erro.message,
              )
                .trim()
                .slice(0, 300)}`,
            ),
          );
        else resolve(stdout);
      },
    );
  });
}

export async function main(argv = process.argv.slice(2)) {
  try {
    return (await executar(argv, { gh: ghReal })).codigo;
  } catch (e) {
    console.error(`erro inesperado (${e?.message ?? String(e)})`);
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then((c) => {
    process.exitCode = c;
  });
}
