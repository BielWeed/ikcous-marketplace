// @ts-nocheck
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes do próprio arquivo e de mapas fechados dos dublês. */
/**
 * scripts/frota/orquestrador/job/restauracao.mjs, `restaurarParaOJob` — baixa,
 * confere e copia o artefato do run anterior para a pasta do job (01/12/2026,
 * tarefa T6j da SPEC-T6-FROTA-NO-JOB; a ESCOLHA do run é da T6i e tem o teste
 * dela em frota_job_restauracao_test.ts).
 *
 * O QUE ESTES TESTES MEDEM (gh e relógio são dublês; o artefato é feito pelo
 * gravarManifesto e pelo criarLivro de verdade; a pasta é do disco de verdade):
 *  - copia SÓ diario.json, livro.json e logs/<id>.log; o manifesto.json não vai
 *    e trava.json no artefato derruba a restauração (nunca é copiado);
 *  - manifesto que não bate (hash, tamanho, arquivo a mais ou a menos, outro
 *    run, outro commit, forma antiga { nome: sha256 }) = RECUSA, e a pasta do
 *    job volta a ficar vazia; artefato sem diario.json (ou sem livro.json) é
 *    inválido;
 *  - cada escritor do livro é confirmado na API como frota.yml DESTA versão,
 *    terminado e criado antes do restaurado, com a tentativa LIDA DO GITHUB (o
 *    manifesto diz attempt 1 e não prova nada); o que não se confirma derruba
 *    tudo. Um escritor que virou re-run DEPOIS de terminar (run_attempt inteiro
 *    > 1) não derruba: sai de runsDoLivro (`foraDoLivro`) e conta como apply
 *    sem loja; tentativa ilegível, run atual, posterior, outra versão, não
 *    terminado e 404 continuam recusando (cadeia R1 re-run -> R2 -> R3);
 *  - com fonteNoLivro true o restaurado TEM de constar dos escritores do
 *    manifesto (NOTA-1); livro e manifesto têm de ter os MESMOS escritores,
 *    re-run ou não;
 *  - runsDoLivro = atual ∪ escritores ∪ restaurado, só da proveniência; com
 *    fonteNoLivro false (re-run) o restaurado NÃO entra, nem pelo id restaurado
 *    nem pelos escritores (as duas portas), e isso é recalculado a cada vez;
 *    posteriores e runsDoLivro nunca se cruzam;
 *  - o livro v2 sai aberto, com o run atual (GITHUB_RUN_ID em TEXTO) registrado
 *    como escritor { runId: número, attempt: 1 };
 *  - falha no meio da cópia desfaz tudo; destino que já tem coisa é recusado
 *    sem tocar; a pasta temporária do download some em todo desfecho; lista
 *    paginada; lista que não foi lida inteira recusa; nenhum `gh run delete`.
 */
import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import { gravarManifesto } from "../scripts/frota/orquestrador/job/artefato.mjs";
import { runsDoLivroDaProveniencia } from "../scripts/frota/orquestrador/job/deps-do-job.mjs";
import {
  PAGINAS_MAXIMAS_DE_RUNS,
  RUNS_DA_VERSAO_MAXIMOS,
  restaurarParaOJob,
  runIdDoJob,
  runsDoLivroDaRestauracao,
} from "../scripts/frota/orquestrador/job/restauracao.mjs";
import { criarLivro } from "../scripts/frota/orquestrador/livro.mjs";

const SHA = "a1".repeat(20);
const OUTRO_SHA = "c3".repeat(20);
const BASE = "claude/frota-integracao";
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const AGORA = Date.parse("2026-12-01T12:00:00Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const ATUAL = 46_300_000_099;
const R = 46_300_000_050; // o run de onde se restaura
const E1 = 46_300_000_010; // um escritor mais velho
const E2 = 46_300_000_020;
const P = 46_300_000_070; // um run posterior ao restaurado, sem artefato

const hash = (b) => createHash("sha256").update(b).digest("hex");
const existe = (p) => {
  try {
    fsNode.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

// ------------------------------------------------------------ dados da API

/** Um frota.yml como a API lista; `horasAtras` é a idade em relação a AGORA. */
function run(id, horasAtras, campos = {}) {
  return {
    id,
    path: ".github/workflows/frota.yml",
    event: "workflow_dispatch",
    head_branch: BASE,
    head_sha: SHA,
    status: "completed",
    conclusion: "failure",
    run_attempt: 1,
    created_at: iso(AGORA - horasAtras * HORA),
    ...campos,
  };
}
const runAtual = (campos = {}) =>
  run(ATUAL, 0.02, { status: "in_progress", conclusion: null, ...campos });

function artefatoRest(runId, campos = {}) {
  return {
    id: runId + 7,
    name: `frota-${SHA}-run${runId}-t1`,
    size_in_bytes: 4096,
    expired: false,
    created_at: iso(AGORA - HORA),
    expires_at: iso(AGORA + 2 * DIA),
    workflow_run: { id: runId, head_branch: BASE, head_sha: SHA },
    ...campos,
  };
}
const nomeDe = (runId) => `frota-${SHA}-run${runId}-t1`;

// ------------------------------------------------------------ o artefato de verdade

const limpezas = [];
/** Os livros que as restaurações abriram: o teste os solta no fim. */
const livrosAbertos = [];
function pastaTemporaria(prefixo) {
  const d = fsNode.mkdtempSync(path.join(os.tmpdir(), prefixo));
  limpezas.push(d);
  return d;
}

/**
 * Um artefato BOM do run `runId`: o livro v2 real (com `escritores` e uma
 * prova virtual com log), o diário e o manifesto gravados pelo gravador.
 * Devolve { dir, provaId }. Os testes estragam o `dir` depois, à mão.
 * `citaORun` (padrão true): todo run se registra no livro ao restaurar, então
 * o artefato que ele sobe SEMPRE o cita entre os escritores (a NOTA-1 exige
 * isso do restaurado); `false` fabrica o artefato forjado que não o cita.
 */
function construirArtefato({
  runId = R,
  escritores: citados = [],
  citaORun = true,
  diario = '{"versao":1,"nota":"ção"}\n',
  comLivro = true,
  comDiario = true,
  manifesto = true,
} = {}) {
  const escritores =
    citaORun && !citados.includes(runId) ? [...citados, runId] : citados;
  const dir = pastaTemporaria("frota-art-");
  let provaId = null;
  if (comLivro) {
    const livro = criarLivro({
      caminho: path.join(dir, "livro.json"),
      relogio: { agora: () => AGORA - 5 * HORA },
    });
    for (const id of escritores)
      livro.registrarEscritor({ runId: id, attempt: 1 });
    const v = livro.registrar({
      workflow: "conferir-banco-da-loja.yml",
      displayTitle: "conferir 9a-x em loja-a",
      headSha: SHA,
      inputs: { consulta: "9a-x", projeto: "loja-a", expected_sha: SHA },
    });
    livro.concluir(v.databaseId, {
      conclusion: "success",
      log: "VEREDITO-CONSULTA ok\n",
    });
    provaId = v.databaseId;
    livro.encerrar();
  }
  if (comDiario) fsNode.writeFileSync(path.join(dir, "diario.json"), diario);
  if (manifesto) regravarManifesto(dir, runId, escritores);
  return { dir, provaId };
}

/** O manifesto do que está em `dir` agora (como a T6v-3 faria). */
function regravarManifesto(dir, runId, escritores) {
  gravarManifesto(dir, {
    sha: SHA,
    runId,
    attempt: 1,
    escritores: escritores.map((id) => ({
      runId: id,
      attempt: 1,
      desde: "2026-12-01T07:00:00.000Z",
    })),
  });
}

// ------------------------------------------------------------ o gh falso

function ghFalso(cfg = {}) {
  const chamadas = [];
  const lista = cfg.runs ?? [];
  const resposta = (caminho) => {
    const url = new URL(`https://api.invalido/${caminho}`);
    const partes = url.pathname.split("/").filter(Boolean);
    assertEquals(partes[0], "repos");
    assertEquals(`${partes[1]}/${partes[2]}`, REPO_DA_FROTA);
    const resto = partes.slice(3).join("/");
    const q = (k) => url.searchParams.get(k);
    if (resto === "actions/workflows/frota.yml/runs") {
      // SEM filtro de ramo, de SHA nem de status: o chamador lista todos. Só a leitura
      // de ANTES DE CRESCER (lista acima do teto de páginas) filtra por SHA e por status,
      // e o GitHub não devolve mais de 1.000 resultados por consulta com filtro.
      let visiveis = lista;
      let comFiltro = false;
      for (const k of ["branch", "head_sha", "event", "status"]) {
        if (q(k) === null) continue;
        assertEquals(
          cfg.aceitarFiltros,
          true,
          `a lista não pode filtrar por ${k}`,
        );
        assert(k === "head_sha" || k === "status", `filtro inesperado: ${k}`);
        comFiltro = true;
        visiveis = visiveis.filter((r) => r[k] === q(k));
      }
      const total = visiveis.length;
      if (comFiltro) visiveis = visiveis.slice(0, 1000);
      const por = Number(q("per_page"));
      const pagina = Number(q("page"));
      assertEquals(por, 100);
      return {
        total_count: cfg.totalCount ?? total,
        workflow_runs: visiveis.slice((pagina - 1) * por, pagina * por),
      };
    }
    let m = /^actions\/runs\/(\d+)\/artifacts$/.exec(resto);
    if (m) {
      const todos = cfg.artefatos?.[m[1]] ?? [];
      const por = Number(q("per_page"));
      const pagina = Number(q("page"));
      return {
        total_count: todos.length,
        artifacts: todos.slice((pagina - 1) * por, pagina * por),
      };
    }
    m = /^actions\/runs\/(\d+)$/.exec(resto);
    if (m) {
      const id = Number(m[1]);
      if (cfg.apiRun && id in cfg.apiRun) {
        if (cfg.apiRun[id] === null)
          throw new Error("gh api falhou: gh: Not Found (HTTP 404)");
        return cfg.apiRun[id];
      }
      const r = [...lista, ...(cfg.outrosRuns ?? [])].find((x) => x.id === id);
      if (!r) throw new Error("gh api falhou: gh: Not Found (HTTP 404)");
      return r;
    }
    throw new Error(`api inesperada: ${caminho}`);
  };
  const rodarGh = async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    const erro = cfg.falhar?.(args, chamadas.length);
    if (erro) throw erro;
    if (args[0] === "api") {
      const r = resposta(args[1]);
      return typeof r === "string" ? r : JSON.stringify(r);
    }
    if (args[0] === "run" && args[1] === "download") {
      assertEquals(args[2], String(cfg.baixaDe ?? R));
      const i = (f) => args[args.indexOf(f) + 1];
      assertEquals(i("--repo"), REPO_DA_FROTA);
      const dir = i("--dir");
      const nome = i("--name");
      const fonte = cfg.arquivos?.[nome];
      if (fonte === undefined)
        throw new Error("gh run download falhou: no valid artifact");
      const alvo = cfg.aninhar ? path.join(dir, nome) : dir;
      fsNode.mkdirSync(alvo, { recursive: true });
      if (typeof fonte === "function") fonte(alvo);
      else fsNode.cpSync(fonte, alvo, { recursive: true });
      return "";
    }
    throw new Error(`gh inesperado: ${args.join(" ")}`);
  };
  const baixou = () =>
    chamadas.filter((c) => c.args[0] === "run" && c.args[1] === "download");
  return { chamadas, rodarGh, baixou };
}

/**
 * O cenário padrão: o run R terminou há 5 h com artefato bom (escritores E1, mais
 * velho e também terminado, e o próprio R: todo run se registra no livro ao
 * restaurar, então o artefato dele o cita); o atual é o ATUAL. `art` é o { dir } do artefato.
 */
function cenario({
  escritores = [E1, R],
  runs,
  artefatos,
  art,
  gh: ghExtra = {},
  runIdAtual = String(ATUAL),
} = {}) {
  const a = art ?? construirArtefato({ escritores });
  const lista = runs ?? [run(E1, 12), run(R, 5), runAtual()];
  const gh = ghFalso({
    runs: lista,
    artefatos: artefatos ?? { [R]: [artefatoRest(R)] },
    arquivos: { [nomeDe(R)]: a.dir },
    ...ghExtra,
  });
  const raiz = pastaTemporaria("frota-destino-");
  const destino = path.join(raiz, "frota"); // não existe ainda
  const temporarias = [];
  const opcoes = {
    rodarGh: gh.rodarGh,
    sha: SHA,
    base: BASE,
    runIdAtual,
    destino,
    relogio: { agora: () => AGORA },
    criarPastaTemporaria: () => {
      const d = pastaTemporaria("frota-baixa-");
      temporarias.push(d);
      return d;
    },
  };
  return { gh, art: a, destino, raiz, temporarias, opcoes };
}

async function restaurar(c, extra = {}) {
  const r = await restaurarParaOJob({ ...c.opcoes, ...extra });
  if (r.livro) livrosAbertos.push(r.livro);
  return r;
}

/** Os arquivos (relativos, com "/") que há em `pasta`, em ordem. */
function arquivosDe(pasta, rel = "") {
  if (!existe(pasta)) return [];
  const saida = [];
  for (const nome of fsNode.readdirSync(pasta).sort()) {
    const abs = path.join(pasta, nome);
    const relativo = rel ? `${rel}/${nome}` : nome;
    if (fsNode.lstatSync(abs).isDirectory())
      saida.push(`${relativo}/`, ...arquivosDe(abs, relativo));
    else saida.push(relativo);
  }
  return saida;
}

/**
 * Tira UM link (junção no Windows, symlink no Linux) sem seguir para o que ele aponta.
 * O `unlink` serve nos dois (medido no Windows com junção); o `rmdir` só serve na junção
 * do Windows e dá ENOTDIR no symlink do Linux, que é o que derrubava este teste no CI.
 */
const tiraLink = (caminho) => fsNode.unlinkSync(caminho);

const recusado = (r, motivo) => {
  assertEquals(r.estado, "RECUSA", JSON.stringify(r));
  assertEquals(r.motivo, motivo, JSON.stringify(r));
  return r;
};

/** Roda o teste e, no fim, solta os livros e apaga as pastas (sem seguir link). */
function teste(nome, fn) {
  Deno.test(nome, async () => {
    try {
      await fn();
    } finally {
      while (livrosAbertos.length > 0) livrosAbertos.pop().encerrar();
      while (limpezas.length > 0)
        fsNode.rmSync(limpezas.pop(), { recursive: true, force: true });
    }
  });
}

/** O destino tem de estar como estava: vazio (ou nem existir). */
const destinoVazio = (c) => assertEquals(arquivosDe(c.destino), []);
const semTemporarias = (c) =>
  assertEquals(
    c.temporarias.filter(existe),
    [],
    "a pasta temporária do download não foi apagada",
  );

// ============================================================ controle

teste(
  "controle: restaura só diario.json, livro.json e logs/<id>.log, e abre o livro com o run atual",
  async () => {
    const c = cenario();
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.runId, R);
    assertEquals(r.fonteNoLivro, true);
    assertEquals(r.posteriores, []);
    assertEquals(r.artefato, { id: R + 7, nome: nomeDe(R) });
    // só a lista branca; sem manifesto.json, sem trava.json
    assertEquals(arquivosDe(c.destino), [
      "diario.json",
      "livro.json",
      "logs/",
      `logs/${c.art.provaId}.log`,
    ]);
    // o conteúdo é byte a byte o do artefato
    for (const rel of ["diario.json", `logs/${c.art.provaId}.log`])
      assertEquals(
        fsNode.readFileSync(path.join(c.destino, ...rel.split("/"))),
        fsNode.readFileSync(path.join(c.art.dir, ...rel.split("/"))),
      );
    // o livro aberto lê o log restaurado e tem o run atual como escritor (número!)
    assertEquals(
      r.livro
        .escritores()
        .map((e) => [e.runId, e.attempt])
        .sort(),
      [
        [E1, 1],
        [R, 1],
        [ATUAL, 1],
      ].sort(),
    );
    assertEquals(typeof r.livro.escritores()[1].runId, "number");
    assert(
      (await r.livro.logDoRun(c.art.provaId)).includes("VEREDITO-CONSULTA"),
    );
    // runsDoLivro = atual ∪ escritores ∪ restaurado
    assertEquals(r.runsDoLivro, [E1, R, ATUAL]);
    semTemporarias(c);
  },
);

teste(
  "controle: só `gh api` de leitura e UM `gh run download`; nunca gh run delete",
  async () => {
    const c = cenario();
    await restaurar(c);
    assertEquals(c.gh.baixou().length, 1);
    const [d] = c.gh.baixou();
    assertEquals(d.args.slice(0, 3), ["run", "download", String(R)]);
    assertEquals(d.opcoes.timeout, 180_000);
    for (const { args } of c.gh.chamadas)
      assert(
        args[0] === "api" || (args[0] === "run" && args[1] === "download"),
        `chamada fora do combinado: ${args.join(" ")}`,
      );
  },
);

teste(
  "controle: o download aninhado em <nome>/ (comportamento do gh) também serve",
  async () => {
    const c = cenario({ gh: { aninhar: true } });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assert(existe(path.join(c.destino, "diario.json")));
  },
);

teste(
  "o GITHUB_RUN_ID chega como TEXTO: vira número no escritor e no runsDoLivro",
  async () => {
    const c = cenario({ runIdAtual: String(ATUAL) });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO");
    const atual = r.livro.escritores().find((e) => e.runId === ATUAL);
    assertEquals(atual.attempt, 1);
    assert(r.runsDoLivro.includes(ATUAL));
    assert(r.runsDoLivro.every((id) => typeof id === "number"));
  },
);

teste("o run atual como NÚMERO também serve; texto torto não", async () => {
  const c = cenario({ runIdAtual: ATUAL });
  assertEquals((await restaurar(c)).estado, "RESTAURADO");
  for (const torto of [
    "",
    " 46300000099",
    "46300000099 ",
    "0",
    "-5",
    "1e3",
    "0x10",
    "046300000099",
    "abc",
    "1.5",
    String(2 ** 53),
    null,
    undefined,
    {},
  ]) {
    assertEquals(runIdDoJob(torto), null, JSON.stringify(torto));
    const c2 = cenario();
    recusado(await restaurar(c2, { runIdAtual: torto }), "CONTEXTO_INVALIDO");
    destinoVazio(c2);
    assertEquals(
      c2.gh.chamadas.length,
      0,
      "recusou ANTES de falar com o GitHub",
    );
  }
});

teste(
  "sha e ramo tortos = CONTEXTO_INVALIDO, sem falar com o GitHub",
  async () => {
    for (const mudanca of [
      { sha: "abc" },
      { sha: "A".repeat(40) },
      { base: "" },
    ]) {
      const c = cenario();
      recusado(await restaurar(c, mudanca), "CONTEXTO_INVALIDO");
      assertEquals(c.gh.chamadas.length, 0);
    }
  },
);

// ============================================================ o que se copia

teste(
  "trava.json NO artefato (sem constar do manifesto) = recusa, e nunca chega à pasta do job",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    fsNode.writeFileSync(path.join(art.dir, "trava.json"), '{"pid":1}');
    const c = cenario({ art });
    recusado(await restaurar(c), "ARTEFATO_ESTRANHO");
    destinoVazio(c);
    assert(!existe(path.join(c.destino, "trava.json")));
    semTemporarias(c);
  },
);

teste(
  "trava.json constando do manifesto (à mão) = manifesto ilegível, nada copiado",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    fsNode.writeFileSync(path.join(art.dir, "trava.json"), '{"pid":1}');
    const m = JSON.parse(
      fsNode.readFileSync(path.join(art.dir, "manifesto.json"), "utf8"),
    );
    m.arquivos["trava.json"] = {
      sha256: hash('{"pid":1}'),
      bytes: 9,
    };
    fsNode.writeFileSync(
      path.join(art.dir, "manifesto.json"),
      JSON.stringify(m),
    );
    const c = cenario({ art });
    recusado(await restaurar(c), "ARTEFATO_ESTRANHO");
    destinoVazio(c);
  },
);

for (const [nome, estragar] of [
  ["resumo.md", (d) => fsNode.writeFileSync(path.join(d, "resumo.md"), "x")],
  [
    "passos/ (pasta fora de logs/)",
    (d) => {
      fsNode.mkdirSync(path.join(d, "passos"));
      fsNode.writeFileSync(path.join(d, "passos", "1.md"), "x");
    },
  ],
  [
    "log com nome fora do padrão",
    (d) => fsNode.writeFileSync(path.join(d, "logs", "x.txt"), "x"),
  ],
]) {
  teste(
    `arquivo estranho no artefato (${nome}) = recusa, destino vazio`,
    async () => {
      const art = construirArtefato({ escritores: [E1] });
      estragar(art.dir);
      const c = cenario({ art });
      recusado(await restaurar(c), "ARTEFATO_ESTRANHO");
      destinoVazio(c);
      semTemporarias(c);
    },
  );
}

teste(
  "logs/ sendo JUNÇÃO para fora = recusa (o link NÃO é seguido) e o que há fora fica quieto",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    const fora = pastaTemporaria("frota-fora-");
    fsNode.writeFileSync(path.join(fora, "1.log"), "de fora");
    // troca logs/ por uma junção
    fsNode.rmSync(path.join(art.dir, "logs"), { recursive: true });
    fsNode.symlinkSync(fora, path.join(art.dir, "logs"), "junction");
    const c = cenario({
      art,
      gh: {
        // o gh dublê copia o link como link (cpSync não dereferencia)
        arquivos: undefined,
      },
    });
    // o download do dublê: copia a pasta preservando a junção
    c.gh = ghFalso({
      runs: [run(E1, 12), run(R, 5), runAtual()],
      artefatos: { [R]: [artefatoRest(R)] },
      arquivos: {
        [nomeDe(R)]: (alvo) => {
          for (const nome of fsNode.readdirSync(art.dir)) {
            const o = path.join(art.dir, nome);
            if (fsNode.lstatSync(o).isSymbolicLink())
              fsNode.symlinkSync(
                fsNode.readlinkSync(o),
                path.join(alvo, nome),
                "junction",
              );
            else fsNode.cpSync(o, path.join(alvo, nome), { recursive: true });
          }
        },
      },
    });
    c.opcoes.rodarGh = c.gh.rodarGh;
    try {
      recusado(await restaurar(c), "ARTEFATO_ESTRANHO");
      destinoVazio(c);
      assertEquals(
        fsNode.readFileSync(path.join(fora, "1.log"), "utf8"),
        "de fora",
      );
    } finally {
      // tira a junção ANTES de apagar as pastas (nunca recursivo através dela)
      tiraLink(path.join(art.dir, "logs"));
      for (const d of c.temporarias) {
        const j = path.join(d, "logs");
        if (existe(j) && fsNode.lstatSync(j).isSymbolicLink())
          tiraLink(j);
      }
    }
    assertEquals(
      fsNode.readFileSync(path.join(fora, "1.log"), "utf8"),
      "de fora",
    );
  },
);

// ============================================================ o manifesto

teste(
  "hash que não bate (arquivo trocado depois do manifesto) = recusa; destino volta a ficar vazio",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    // mesmo tamanho, outro conteúdo: só o hash denuncia
    const antigo = fsNode.readFileSync(
      path.join(art.dir, "diario.json"),
      "utf8",
    );
    fsNode.writeFileSync(
      path.join(art.dir, "diario.json"),
      antigo.replace("versao", "versaX"),
    );
    const c = cenario({ art });
    recusado(await restaurar(c), "MANIFESTO_NAO_BATE");
    destinoVazio(c);
    semTemporarias(c);
  },
);

teste("tamanho que não bate (arquivo cortado) = recusa", async () => {
  const art = construirArtefato({ escritores: [E1] });
  fsNode.writeFileSync(path.join(art.dir, "diario.json"), "{}");
  const c = cenario({ art });
  recusado(await restaurar(c), "MANIFESTO_NAO_BATE");
  destinoVazio(c);
});

teste(
  "o hash do ÚLTIMO arquivo é o que não bate: o que já tinha sido copiado é desfeito",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    const log = path.join(art.dir, "logs", `${art.provaId}.log`);
    const texto = fsNode.readFileSync(log, "utf8");
    fsNode.writeFileSync(log, texto.replace("ok", "ko"));
    const c = cenario({ art });
    recusado(await restaurar(c), "MANIFESTO_NAO_BATE");
    destinoVazio(c);
  },
);

teste(
  "arquivo do manifesto que falta na pasta, e arquivo a mais que o manifesto não lista = recusa",
  async () => {
    const faltando = construirArtefato({ escritores: [E1] });
    fsNode.rmSync(path.join(faltando.dir, "logs", `${faltando.provaId}.log`));
    const c1 = cenario({ art: faltando });
    recusado(await restaurar(c1), "MANIFESTO_NAO_BATE");
    destinoVazio(c1);

    const sobrando = construirArtefato({ escritores: [E1] });
    fsNode.writeFileSync(path.join(sobrando.dir, "logs", "99.log"), "extra");
    const c2 = cenario({ art: sobrando });
    recusado(await restaurar(c2), "MANIFESTO_NAO_BATE");
    destinoVazio(c2);
  },
);

teste(
  "manifesto de OUTRO run (a mesma pasta copiada para o artefato errado) ou de OUTRO commit = recusa",
  async () => {
    const outroRun = construirArtefato({ runId: R + 1, escritores: [E1] });
    const c1 = cenario({ art: outroRun });
    recusado(await restaurar(c1), "MANIFESTO_NAO_BATE");
    destinoVazio(c1);

    const outroSha = construirArtefato({ escritores: [E1] });
    const m = JSON.parse(
      fsNode.readFileSync(path.join(outroSha.dir, "manifesto.json"), "utf8"),
    );
    m.sha = OUTRO_SHA;
    fsNode.writeFileSync(
      path.join(outroSha.dir, "manifesto.json"),
      JSON.stringify(m),
    );
    const c2 = cenario({ art: outroSha });
    recusado(await restaurar(c2), "MANIFESTO_NAO_BATE");
    destinoVazio(c2);
  },
);

teste(
  "manifesto na forma ANTIGA { nome: sha256 } = ilegível (a tabela 1.2 da spec está errada)",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    const m = JSON.parse(
      fsNode.readFileSync(path.join(art.dir, "manifesto.json"), "utf8"),
    );
    m.arquivos = Object.fromEntries(
      Object.entries(m.arquivos).map(([n, v]) => [n, v.sha256]),
    );
    fsNode.writeFileSync(
      path.join(art.dir, "manifesto.json"),
      JSON.stringify(m),
    );
    const c = cenario({ art });
    recusado(await restaurar(c), "MANIFESTO_ILEGIVEL");
    destinoVazio(c);
  },
);

teste("sem manifesto.json, ou manifesto torto = recusa", async () => {
  const sem = construirArtefato({ escritores: [E1], manifesto: false });
  const c1 = cenario({ art: sem });
  recusado(await restaurar(c1), "MANIFESTO_ILEGIVEL");
  const torto = construirArtefato({ escritores: [E1] });
  fsNode.writeFileSync(path.join(torto.dir, "manifesto.json"), "{nao");
  const c2 = cenario({ art: torto });
  recusado(await restaurar(c2), "MANIFESTO_ILEGIVEL");
  destinoVazio(c2);
});

teste("escritor do manifesto com attempt 2 (anomalia) = recusa", async () => {
  const art = construirArtefato({ escritores: [E1] });
  const m = JSON.parse(
    fsNode.readFileSync(path.join(art.dir, "manifesto.json"), "utf8"),
  );
  m.escritores[0].attempt = 2;
  fsNode.writeFileSync(path.join(art.dir, "manifesto.json"), JSON.stringify(m));
  const c = cenario({ art });
  recusado(await restaurar(c), "MANIFESTO_ILEGIVEL");
  destinoVazio(c);
});

teste(
  "artefato SEM diario.json é INVÁLIDO (a pasta sem diário gera manifesto válido e restauraria nada)",
  async () => {
    const art = construirArtefato({ escritores: [E1], comDiario: false });
    const c = cenario({ art });
    recusado(await restaurar(c), "ARTEFATO_SEM_DIARIO");
    destinoVazio(c);
    semTemporarias(c);
  },
);

teste(
  "artefato totalmente vazio (manifesto válido e vazio) = ARTEFATO_SEM_DIARIO",
  async () => {
    const art = construirArtefato({
      escritores: [],
      comLivro: false,
      comDiario: false,
    });
    const c = cenario({ art, escritores: [] });
    recusado(await restaurar(c), "ARTEFATO_SEM_DIARIO");
    destinoVazio(c);
  },
);

teste(
  "artefato com diário mas sem livro.json = ARTEFATO_SEM_LIVRO",
  async () => {
    const art = construirArtefato({ escritores: [E1], comLivro: false });
    const c = cenario({ art });
    recusado(await restaurar(c), "ARTEFATO_SEM_LIVRO");
    destinoVazio(c);
  },
);

teste(
  "livro.json ilegível (hash bate, formato não): recusa e a pasta volta a ficar vazia",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    fsNode.writeFileSync(path.join(art.dir, "livro.json"), '{"versao":1}');
    fsNode.rmSync(path.join(art.dir, "logs"), { recursive: true });
    regravarManifesto(art.dir, R, [E1, R]);
    const c = cenario({ art });
    recusado(await restaurar(c), "LIVRO_ILEGIVEL");
    destinoVazio(c);
  },
);

teste(
  "artefato grande demais, ou sem size_in_bytes legível = recusa ANTES de baixar",
  async () => {
    for (const size_in_bytes of [
      256 * 1024 * 1024 + 1,
      undefined,
      "4096",
      -1,
    ]) {
      const c = cenario({
        artefatos: { [R]: [artefatoRest(R, { size_in_bytes })] },
      });
      recusado(await restaurar(c), "ARTEFATO_GRANDE_DEMAIS");
      assertEquals(c.gh.baixou().length, 0);
      destinoVazio(c);
    }
    // no teto exato ainda serve
    const c = cenario({
      artefatos: {
        [R]: [artefatoRest(R, { size_in_bytes: 256 * 1024 * 1024 })],
      },
    });
    assertEquals((await restaurar(c)).estado, "RESTAURADO");
  },
);

// ============================================================ escritores

const ESCRITOR_QUE_NAO_SE_CONFIRMA = [
  ["não existe mais (404)", { apiRun: { [E1]: null } }],
  [
    "é de outro commit",
    { apiRun: { [E1]: run(E1, 12, { head_sha: OUTRO_SHA }) } },
  ],
  [
    "é de outro ramo",
    { apiRun: { [E1]: run(E1, 12, { head_branch: "main" }) } },
  ],
  [
    "é de outro workflow",
    {
      apiRun: {
        [E1]: run(E1, 12, { path: ".github/workflows/aplicar-migrations.yml" }),
      },
    },
  ],
  [
    "foi disparado por outro evento",
    { apiRun: { [E1]: run(E1, 12, { event: "push" }) } },
  ],
  [
    "ainda está em andamento",
    { apiRun: { [E1]: run(E1, 12, { status: "in_progress" }) } },
  ],
  [
    "vem sem run_attempt",
    { apiRun: { [E1]: run(E1, 12, { run_attempt: undefined }) } },
  ],
  [
    "vem com run_attempt em texto",
    { apiRun: { [E1]: run(E1, 12, { run_attempt: "1" }) } },
  ],
  ["foi criado DEPOIS do run restaurado", { apiRun: { [E1]: run(E1, 1) } }],
  [
    "foi criado no mesmo instante do restaurado",
    { apiRun: { [E1]: run(E1, 5) } },
  ],
  [
    "vem sem created_at",
    { apiRun: { [E1]: run(E1, 12, { created_at: undefined }) } },
  ],
  ["responde com o id de outro run", { apiRun: { [E1]: run(E1 + 1, 12) } }],
  ["responde algo que não é objeto (uma lista)", { apiRun: { [E1]: [1] } }],
];

for (const [nome, gh] of ESCRITOR_QUE_NAO_SE_CONFIRMA) {
  teste(
    `escritor que ${nome} = RECUSA; nada fica na pasta do job`,
    async () => {
      const c = cenario({ gh });
      const r = recusado(await restaurar(c), "ESCRITOR_NAO_CONFIRMADO");
      assertEquals(r.detalhe, { run: E1 });
      destinoVazio(c);
      semTemporarias(c);
      assertEquals(c.gh.baixou().length, 1, "baixou, mas não copiou nada");
    },
  );
}

teste(
  "o GitHub não responde ao confirmar o escritor (não é 404) = RECUSA GITHUB_NAO_RESPONDEU",
  async () => {
    const c = cenario({
      gh: {
        falhar: (args) =>
          args[0] === "api" && args[1].endsWith(`/actions/runs/${E1}`)
            ? new Error("gh api falhou: HTTP 502")
            : null,
      },
    });
    recusado(await restaurar(c), "GITHUB_NAO_RESPONDEU");
    destinoVazio(c);
  },
);

teste(
  "o escritor é o PRÓPRIO run atual, ou um run posterior ao restaurado = RECUSA",
  async () => {
    const c1 = cenario({
      art: construirArtefato({ escritores: [ATUAL] }),
      runs: [run(R, 5), runAtual()],
    });
    recusado(await restaurar(c1), "ESCRITOR_NAO_CONFIRMADO");
    destinoVazio(c1);

    // P é posterior a R na lista, mesmo que a API de run diga outra coisa
    const c2 = cenario({
      art: construirArtefato({ escritores: [P] }),
      runs: [run(R, 5), run(P, 3), runAtual()],
      gh: { apiRun: { [P]: run(P, 20) } },
    });
    recusado(await restaurar(c2), "ESCRITOR_NAO_CONFIRMADO");
    destinoVazio(c2);
  },
);

teste(
  "escritores do livro e do manifesto diferentes = RECUSA, e o livro solta o caminho",
  async () => {
    // o livro tem E2 que o manifesto não conhece
    const art = construirArtefato({ escritores: [E1, E2] });
    const m = JSON.parse(
      fsNode.readFileSync(path.join(art.dir, "manifesto.json"), "utf8"),
    );
    m.escritores = m.escritores.filter((e) => e.runId !== E2);
    fsNode.writeFileSync(
      path.join(art.dir, "manifesto.json"),
      JSON.stringify(m),
    );
    const c = cenario({
      art,
      runs: [run(E1, 12), run(E2, 11), run(R, 5), runAtual()],
    });
    recusado(await restaurar(c), "ESCRITORES_NAO_BATEM");
    destinoVazio(c);
    // o manifesto tem E2 que o livro não conhece
    const art2 = construirArtefato({ escritores: [E1] });
    const m2 = JSON.parse(
      fsNode.readFileSync(path.join(art2.dir, "manifesto.json"), "utf8"),
    );
    m2.escritores.push({
      runId: E2,
      attempt: 1,
      desde: "2026-12-01T07:00:00.000Z",
    });
    fsNode.writeFileSync(
      path.join(art2.dir, "manifesto.json"),
      JSON.stringify(m2),
    );
    const c2 = cenario({
      art: art2,
      runs: [run(E1, 12), run(E2, 11), run(R, 5), runAtual()],
    });
    recusado(await restaurar(c2), "ESCRITORES_NAO_BATEM");
    destinoVazio(c2);
    // e depois da recusa o mesmo destino ainda abre (o livro foi solto)
    const ok = cenario();
    const r = await restaurarParaOJob({ ...ok.opcoes, destino: c2.destino });
    if (r.livro) livrosAbertos.push(r.livro);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
  },
);

teste(
  "o mesmo escritor com tentativas diferentes no livro e no manifesto = RECUSA",
  async () => {
    const art = construirArtefato({ escritores: [E1] });
    // o livro ganha {E1, 2}: o manifesto só pode dizer attempt 1
    const livro = criarLivro({ caminho: path.join(art.dir, "livro.json") });
    livro.registrarEscritor({ runId: E1, attempt: 2 });
    livro.encerrar();
    regravarManifesto(art.dir, R, [E1, R]);
    const c = cenario({ art });
    recusado(await restaurar(c), "ESCRITORES_NAO_BATEM");
    destinoVazio(c);
  },
);

// ============================================================ runsDoLivro e fonteNoLivro

teste(
  "runsDoLivro vem SÓ da proveniência: atual ∪ escritores confirmados ∪ restaurado, e o deps-do-job (T6r) aceita a mesma proveniência",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [E1, E2] }),
      runs: [run(E1, 12), run(E2, 8), run(R, 5), runAtual()],
    });
    const r = await restaurar(c);
    assertEquals(r.runsDoLivro, [E1, E2, R, ATUAL]);
    assertEquals(
      [
        ...runsDoLivroDaProveniencia({
          runIdAtual: ATUAL,
          restauracao: r.proveniencia,
        }),
      ].sort((a, b) => a - b),
      r.runsDoLivro,
    );
    assertEquals(Object.keys(r.proveniencia).sort(), [
      "escritores",
      "fonteNoLivro",
      "runId",
    ]);
    // a proveniência é cópia: mexer nela não mexe no resto
    r.proveniencia.escritores.pop();
    assertEquals(r.escritores.length, 3);
  },
);

/** O cenário do RE-RUN: R está na lista com run_attempt 2; o artefato -t1 é o da tentativa 1. */
function cenarioDeReRun({ escritores = [R, E1] } = {}) {
  return cenario({
    art: construirArtefato({ escritores }),
    runs: [run(E1, 12), run(R, 5, { run_attempt: 2 }), runAtual()],
  });
}

teste(
  "fonteNoLivro false, PORTA 1: o id RESTAURADO não entra em runsDoLivro (nem sendo o único)",
  async () => {
    // o livro não cita R como escritor: só o id restaurado poderia pô-lo no conjunto
    const c = cenario({
      art: construirArtefato({ escritores: [E1], citaORun: false }),
      runs: [run(E1, 12), run(R, 5, { run_attempt: 2 }), runAtual()],
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.fonteNoLivro, false);
    assertEquals(r.runId, R);
    assert(!r.runsDoLivro.includes(R), JSON.stringify(r.runsDoLivro));
    assertEquals(r.runsDoLivro, [E1, ATUAL]);
    // o diário e o livro da tentativa 1 vieram mesmo assim (é neles que mora o INCERTO)
    assert(existe(path.join(c.destino, "diario.json")));
  },
);

teste(
  "fonteNoLivro false, PORTA 2: o id restaurado não volta pelos ESCRITORES do livro",
  async () => {
    const c = cenarioDeReRun({ escritores: [R, E1] });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.fonteNoLivro, false);
    // o par { R, 1 } ESTÁ no livro (o livro só acrescenta)...
    assert(r.livro.escritores().some((e) => e.runId === R && e.attempt === 1));
    assert(r.escritores.some((e) => e.runId === R));
    // ...e mesmo assim R fica fora
    assert(!r.runsDoLivro.includes(R), JSON.stringify(r.runsDoLivro));
    assertEquals(r.runsDoLivro, [E1, ATUAL]);
    // e o deps-do-job tira R do conjunto pela proveniência, igual
    assertEquals(
      [
        ...runsDoLivroDaProveniencia({
          runIdAtual: ATUAL,
          restauracao: r.proveniencia,
        }),
      ].sort((a, b) => a - b),
      r.runsDoLivro,
    );
  },
);

teste(
  "fonteNoLivro é RECALCULADO a cada restauração: o mesmo artefato com R na tentativa 1 põe R de volta",
  async () => {
    const art = construirArtefato({ escritores: [R, E1] });
    const reRun = cenario({
      art,
      runs: [run(E1, 12), run(R, 5, { run_attempt: 2 }), runAtual()],
    });
    const a = await restaurar(reRun);
    assert(!a.runsDoLivro.includes(R));
    const normal = cenario({
      art,
      runs: [run(E1, 12), run(R, 5, { run_attempt: 1 }), runAtual()],
    });
    const b = await restaurar(normal);
    assertEquals(b.fonteNoLivro, true);
    assert(b.runsDoLivro.includes(R));
    assertEquals(b.runsDoLivro, [E1, R, ATUAL]);
  },
);

teste(
  "com fonteNoLivro true, o restaurado também tem de ser confirmado (run_attempt 1 na API)",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [R, E1] }),
      gh: { apiRun: { [R]: run(R, 5, { run_attempt: 2 }) } },
    });
    const r = await restaurar(c);
    recusado(r, "ESCRITOR_NAO_CONFIRMADO");
    assertEquals(r.detalhe, { run: R });
    destinoVazio(c);
  },
);

// ============================================================ escritor que virou re-run DEPOIS de terminar
// (AJUSTAR-1 da revisão Opus, 01/12/2026). R1 rodou na tentativa 1 e subiu o artefato; alguém
// fez Re-run (R1 está na tentativa 2 no GitHub); R2 restaurou de R1; R3 restaura de R2 e vê R1
// entre os escritores com run_attempt 2. Recusar aqui travaria a versão para sempre (o apply de R2
// já aconteceu). O escritor re-run SAI de runsDoLivro (conta como apply sem loja, regra d) em vez
// de derrubar a restauração. A `attempt` do manifesto é a de quando o run ESCREVEU (sempre 1,
// D7); só a que o GitHub diz AGORA decide.

teste(
  "um ESCRITOR que virou re-run depois de terminar sai de runsDoLivro (regra d) em vez de derrubar a restauração",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [E1, R] }),
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.fonteNoLivro, true);
    assertEquals(r.foraDoLivro, [E1]);
    assert(!r.runsDoLivro.includes(E1), JSON.stringify(r.runsDoLivro));
    assertEquals(r.runsDoLivro, [R, ATUAL]);
    // o manifesto e o livro continuam contando E1 (o livro só acrescenta) e a conferência
    // "livro = manifesto" não foi afrouxada: só a derivação de runsDoLivro tirou E1
    assert(r.escritores.some((e) => e.runId === E1 && e.attempt === 1));
    assert(r.livro.escritores().some((e) => e.runId === E1 && e.attempt === 1));
    // a proveniência (o que o deps-do-job usa) não leva E1, e o deps-do-job chega ao mesmo conjunto
    assert(!r.proveniencia.escritores.some((e) => e.runId === E1));
    assertEquals(
      [
        ...runsDoLivroDaProveniencia({
          runIdAtual: ATUAL,
          restauracao: r.proveniencia,
        }),
      ].sort((a, b) => a - b),
      r.runsDoLivro,
    );
    // o diário e o livro vieram inteiros
    assert(existe(path.join(c.destino, "diario.json")));
  },
);

teste(
  "escritor attempt 1 (nunca re-executado) segue em runsDoLivro e foraDoLivro fica vazio",
  async () => {
    const r = await restaurar(cenario());
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.foraDoLivro, []);
    assertEquals(r.runsDoLivro, [E1, R, ATUAL]);
  },
);

teste(
  "o escritor re-run vale pelo que o GITHUB diz, nunca pelo attempt do manifesto (o manifesto sempre diz 1)",
  async () => {
    // a lista (T6i) diz tentativa 1 e a API de run diz tentativa 3: a API é quem decide
    const c = cenario({
      art: construirArtefato({ escritores: [E1, R] }),
      gh: { apiRun: { [E1]: run(E1, 12, { run_attempt: 3 }) } },
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.foraDoLivro, [E1]);
    assertEquals(r.runsDoLivro, [R, ATUAL]);
    // e o contrário: a API diz 1 e a lista, 2 (o artefato -t1 existe): o escritor segue dentro
    const c2 = cenario({
      art: construirArtefato({ escritores: [E1, R] }),
      gh: { apiRun: { [E1]: run(E1, 12, { run_attempt: 1 }) } },
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
    });
    const r2 = await restaurar(c2);
    assertEquals(r2.estado, "RESTAURADO", JSON.stringify(r2));
    assertEquals(r2.foraDoLivro, []);
    assertEquals(r2.runsDoLivro, [E1, R, ATUAL]);
  },
);

teste(
  "restaurado re-run (fonteNoLivro false) E escritor re-run: os dois ficam fora, o atual é o único no conjunto",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [R, E1] }),
      runs: [
        run(E1, 12, { run_attempt: 2 }),
        run(R, 5, { run_attempt: 2 }),
        runAtual(),
      ],
      artefatos: { [R]: [artefatoRest(R)], [E1]: [artefatoRest(E1)] },
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.fonteNoLivro, false);
    assertEquals(r.foraDoLivro, [E1]);
    assertEquals(r.runsDoLivro, [ATUAL]);
  },
);

teste(
  "CADEIA R1(re-run) -> R2 -> R3: R3 restaura de R2 SEM recusar, com R1 fora de runsDoLivro",
  async () => {
    const R1 = E1;
    const R2 = R;
    const R3 = ATUAL;
    // 1) R2 restaura de R1, que depois virou re-run (tentativa 2); o artefato -t1 de R1 existe
    const artR1 = construirArtefato({ runId: R1, escritores: [R1] });
    const c2 = cenario({
      art: artR1,
      runs: [
        run(R1, 12, { run_attempt: 2 }),
        run(R2, 5, { status: "in_progress", conclusion: null }),
      ],
      artefatos: { [R1]: [artefatoRest(R1)] },
      runIdAtual: String(R2),
      gh: { baixaDe: R1, arquivos: { [nomeDe(R1)]: artR1.dir } },
    });
    const r2 = await restaurar(c2);
    assertEquals(r2.estado, "RESTAURADO", JSON.stringify(r2));
    assertEquals(r2.runId, R1);
    assertEquals(r2.fonteNoLivro, false);
    assertEquals(r2.runsDoLivro, [R2]); // R1 fora: conta como apply sem loja
    // 2) R2 trabalha, termina e sobe o artefato: o livro e o diário que a pasta tem agora, e um
    // manifesto com os escritores { R1, 1 } e { R2, 1 } (o attempt do manifesto é o de quando escreveu)
    r2.livro.encerrar();
    livrosAbertos.splice(livrosAbertos.indexOf(r2.livro), 1);
    const artR2 = pastaTemporaria("frota-art-r2-");
    fsNode.cpSync(c2.destino, artR2, { recursive: true });
    regravarManifesto(artR2, R2, [R1, R2]);
    // 3) R3 restaura de R2; no GitHub R1 está na tentativa 2 (e R2 na 1)
    const c3 = cenario({
      art: { dir: artR2 },
      runs: [
        run(R1, 12, { run_attempt: 2 }),
        run(R2, 5),
        run(R3, 0.02, { status: "in_progress", conclusion: null }),
      ],
      artefatos: { [R2]: [artefatoRest(R2)] },
      runIdAtual: String(R3),
    });
    const r3 = await restaurar(c3);
    assertEquals(r3.estado, "RESTAURADO", JSON.stringify(r3));
    assertEquals(r3.runId, R2);
    assertEquals(r3.fonteNoLivro, true);
    assertEquals(r3.foraDoLivro, [R1]);
    assertEquals(r3.runsDoLivro, [R2, R3]);
    assert(!r3.runsDoLivro.includes(R1));
    // o livro de R3 conta os três (R1, R2 e o próprio R3), e o job de R3 sobe artefato de novo
    assertEquals(
      r3.livro
        .escritores()
        .map((e) => e.runId)
        .sort((a, b) => a - b),
      [R1, R2, R3],
    );
    // R4 restauraria de R3 e ia ler R1 de novo: recalculado, nunca guardado (aqui, o mesmo R2 -> R3)
    assertEquals(
      [
        ...runsDoLivroDaProveniencia({
          runIdAtual: R3,
          restauracao: r3.proveniencia,
        }),
      ].sort((a, b) => a - b),
      [R2, R3],
    );
  },
);

// O escritor re-run só passa quando continua sendo, fora a tentativa, um frota.yml DESTA versão,
// terminado e criado ANTES do restaurado. Cada linha estraga uma coisa só de um escritor que ESTÁ
// na tentativa 2 (a lista da T6i o descreve como terminado e antigo; a API de run é quem muda).
const ESCRITOR_RERUN_QUE_NAO_SE_CONFIRMA = [
  [
    "ainda em andamento",
    { status: "in_progress", conclusion: null },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  ["sem status", { status: undefined }, "ESCRITOR_NAO_CONFIRMADO"],
  [
    "de OUTRA versão (head_sha)",
    { head_sha: OUTRO_SHA },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  [
    "de outro ramo",
    { head_branch: "claude/outro-ramo" },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  [
    "de outro workflow",
    { path: ".github/workflows/aplicar-migrations.yml" },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  ["de outro evento", { event: "push" }, "ESCRITOR_NAO_CONFIRMADO"],
  [
    "criado DEPOIS do restaurado",
    { created_at: iso(AGORA - 3 * HORA) },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  [
    "criado no MESMO instante do restaurado",
    { created_at: iso(AGORA - 5 * HORA) },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  ["com outro id na resposta", { id: E1 + 1 }, "ESCRITOR_NAO_CONFIRMADO"],
  ["com run_attempt 0", { run_attempt: 0 }, "ESCRITOR_NAO_CONFIRMADO"],
  ["com run_attempt negativo", { run_attempt: -2 }, "ESCRITOR_NAO_CONFIRMADO"],
  ["com run_attempt nulo", { run_attempt: null }, "ESCRITOR_NAO_CONFIRMADO"],
  [
    "com run_attempt ausente",
    { run_attempt: undefined },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
  ["com run_attempt em texto", { run_attempt: "2" }, "ESCRITOR_NAO_CONFIRMADO"],
  [
    "com run_attempt fracionário",
    { run_attempt: 1.5 },
    "ESCRITOR_NAO_CONFIRMADO",
  ],
];
for (const [nome, over, motivo] of ESCRITOR_RERUN_QUE_NAO_SE_CONFIRMA) {
  teste(
    `escritor re-run ${nome} = RECUSA ${motivo} (a exceção é só para a tentativa)`,
    async () => {
      const c = cenario({
        art: construirArtefato({ escritores: [E1, R] }),
        gh: { apiRun: { [E1]: run(E1, 12, { run_attempt: 2, ...over }) } },
      });
      const r = recusado(await restaurar(c), motivo);
      assertEquals(r.detalhe, { run: E1 });
      destinoVazio(c);
    },
  );
}

teste(
  "escritor re-run que o GitHub não conhece (404) = RECUSA; que o GitHub não responde = GITHUB_NAO_RESPONDEU",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [E1, R] }),
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
      gh: { apiRun: { [E1]: null } },
    });
    recusado(await restaurar(c), "ESCRITOR_NAO_CONFIRMADO");
    destinoVazio(c);
    const c2 = cenario({
      art: construirArtefato({ escritores: [E1, R] }),
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
      gh: {
        falhar: (args) =>
          args[0] === "api" && args[1].endsWith(`/actions/runs/${E1}`)
            ? new Error("gh api falhou: HTTP 502")
            : null,
      },
    });
    recusado(await restaurar(c2), "GITHUB_NAO_RESPONDEU");
    destinoVazio(c2);
  },
);

teste(
  "o run ATUAL entre os escritores continua recusando, mesmo na tentativa 2; e o POSTERIOR ao restaurado também, mesmo que a API o diga re-run antigo",
  async () => {
    const c1 = cenario({
      art: construirArtefato({ escritores: [ATUAL, R] }),
      runs: [run(R, 5), runAtual({ run_attempt: 2 })],
      gh: { apiRun: { [ATUAL]: run(ATUAL, 0.02, { run_attempt: 2 }) } },
    });
    recusado(await restaurar(c1), "ESCRITOR_NAO_CONFIRMADO");
    destinoVazio(c1);
    // a API do run atual mente (terminado, tentativa 1, data antiga): ele continua recusado
    // pela porta do id, sem depender de a data o denunciar
    const c1b = cenario({
      art: construirArtefato({ escritores: [ATUAL, R] }),
      gh: { apiRun: { [ATUAL]: run(ATUAL, 20, { run_attempt: 1 }) } },
    });
    const r1b = recusado(await restaurar(c1b), "ESCRITOR_NAO_CONFIRMADO");
    assertEquals(r1b.detalhe, { run: ATUAL });
    destinoVazio(c1b);
    // P é posterior a R na lista (tentativa 1, sem artefato); a API diz tentativa 2 e data antiga
    const c2 = cenario({
      art: construirArtefato({ escritores: [P, R] }),
      runs: [run(R, 5), run(P, 3), runAtual()],
      gh: { apiRun: { [P]: run(P, 20, { run_attempt: 2 }) } },
    });
    const r2 = recusado(await restaurar(c2), "ESCRITOR_NAO_CONFIRMADO");
    assertEquals(r2.detalhe, { run: P });
    destinoVazio(c2);
  },
);

teste(
  "o RESTAURADO com fonteNoLivro true continua exigindo run_attempt 1 na API (re-run só vale como escritor ANTERIOR)",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [E1, R] }),
      gh: { apiRun: { [R]: run(R, 5, { run_attempt: 3 }) } },
    });
    const r = recusado(await restaurar(c), "ESCRITOR_NAO_CONFIRMADO");
    assertEquals(r.detalhe, { run: R });
    destinoVazio(c);
  },
);

teste(
  "NOTA-1: com fonteNoLivro true o restaurado TEM de estar nos escritores do manifesto (artefato forjado não o põe no conjunto de graça)",
  async () => {
    // o manifesto e o livro concordam, mas nenhum cita R: só o id restaurado o poria em runsDoLivro
    const c = cenario({
      art: construirArtefato({ escritores: [E1], citaORun: false }),
    });
    const r = recusado(await restaurar(c), "ESCRITOR_NAO_CONFIRMADO");
    assertEquals(r.detalhe, { run: R });
    destinoVazio(c);
    // sem nenhum escritor, idem
    const c2 = cenario({
      art: construirArtefato({ escritores: [], citaORun: false }),
    });
    recusado(await restaurar(c2), "ESCRITOR_NAO_CONFIRMADO");
    destinoVazio(c2);
  },
);

teste(
  "NOTA-1 não pega o re-run: com fonteNoLivro false o restaurado fica fora de qualquer jeito (o artefato dele pode não o citar)",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [E1], citaORun: false }),
      runs: [run(E1, 12), run(R, 5, { run_attempt: 2 }), runAtual()],
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.fonteNoLivro, false);
  },
);

teste(
  "ESCRITORES_NAO_BATEM não foi afrouxado pelo re-run: livro e manifesto diferem SÓ no escritor re-run e ainda recusa",
  async () => {
    // (a) o livro tem { E1, 2 } a mais (a 2 nunca escreve: D7); o manifesto só diz { E1, 1 }
    const artA = construirArtefato({ escritores: [E1, R] });
    const livro = criarLivro({ caminho: path.join(artA.dir, "livro.json") });
    livro.registrarEscritor({ runId: E1, attempt: 2 });
    livro.encerrar();
    regravarManifesto(artA.dir, R, [E1, R]);
    const cA = cenario({
      art: artA,
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
    });
    recusado(await restaurar(cA), "ESCRITORES_NAO_BATEM");
    destinoVazio(cA);
    // (b) o manifesto cita E1 (re-run no GitHub) e o livro não
    const artB = construirArtefato({ escritores: [R] });
    regravarManifesto(artB.dir, R, [E1, R]);
    const cB = cenario({
      art: artB,
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
    });
    recusado(await restaurar(cB), "ESCRITORES_NAO_BATEM");
    destinoVazio(cB);
    // (c) o livro cita E1 (re-run no GitHub) e o manifesto não
    const artC = construirArtefato({ escritores: [E1, R] });
    regravarManifesto(artC.dir, R, [R]);
    const cC = cenario({
      art: artC,
      runs: [run(E1, 12, { run_attempt: 2 }), run(R, 5), runAtual()],
    });
    recusado(await restaurar(cC), "ESCRITORES_NAO_BATEM");
    destinoVazio(cC);
  },
);

teste(
  "posteriores: ficam FORA de runsDoLivro (contam como apply pela regra d) e os dois conjuntos não se cruzam",
  async () => {
    const c = cenario({
      art: construirArtefato({ escritores: [E1] }),
      runs: [run(E1, 12), run(R, 5), run(P, 3), runAtual()],
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    assertEquals(r.posteriores, [P]);
    assertEquals(
      r.runsDoLivro.filter((id) => r.posteriores.includes(id)),
      [],
    );
    assertEquals(r.runsDoLivro, [E1, R, ATUAL]);
  },
);

teste(
  "runsDoLivroDaRestauracao: sem restauração é só o atual; recusa nada por conta própria",
  () => {
    assertEquals(
      runsDoLivroDaRestauracao({ runIdAtual: 9, restaurado: null }),
      [9],
    );
    assertEquals(
      runsDoLivroDaRestauracao({
        runIdAtual: 9,
        restaurado: {
          runId: 5,
          fonteNoLivro: true,
          escritores: [{ runId: 3 }, { runId: 5 }],
        },
      }),
      [3, 5, 9],
    );
    assertEquals(
      runsDoLivroDaRestauracao({
        runIdAtual: 9,
        restaurado: {
          runId: 5,
          fonteNoLivro: false,
          escritores: [{ runId: 3 }, { runId: 5 }],
        },
      }),
      [3, 9],
    );
  },
);

// ============================================================ DESCONFIADO e recusas da T6i

teste(
  "nenhum run anterior: DESCONFIADO, livro vazio aberto com o run atual, sem baixar nada",
  async () => {
    const c = cenario({ runs: [runAtual()], artefatos: {} });
    const r = await restaurar(c);
    assertEquals(r.estado, "DESCONFIADO", JSON.stringify(r));
    assertEquals(r.motivo, "SEM_ARTEFATO_VALIDO");
    assertEquals(r.proveniencia, null);
    assertEquals(r.runsDoLivro, [ATUAL]);
    assertEquals(r.posteriores, []);
    assertEquals(c.gh.baixou().length, 0);
    // sem diário: o job começa do zero, desconfiado
    assertEquals(arquivosDe(c.destino), ["livro.json"]);
    assertEquals(
      r.livro.escritores().map((e) => [e.runId, e.attempt]),
      [[ATUAL, 1]],
    );
  },
);

teste(
  "DESCONFIADO com runs anteriores sem artefato: eles vão em posteriores e ficam fora do conjunto",
  async () => {
    const c = cenario({
      runs: [run(R, 5), run(P, 3), runAtual()],
      artefatos: {},
    });
    const r = await restaurar(c);
    assertEquals(r.estado, "DESCONFIADO");
    assertEquals(r.posteriores, [R, P]);
    assertEquals(r.runsDoLivro, [ATUAL]);
  },
);

teste(
  "outro frota.yml em andamento = RECUSA OUTRO_FROTA_ATIVO, sem baixar e sem tocar na pasta",
  async () => {
    const c = cenario({
      runs: [run(R, 5), run(P, 1, { status: "queued" }), runAtual()],
    });
    recusado(await restaurar(c), "OUTRO_FROTA_ATIVO");
    assertEquals(c.gh.baixou().length, 0);
    destinoVazio(c);
  },
);

teste("o run atual não está na lista = RECUSA RUN_ATUAL_AUSENTE", async () => {
  const c = cenario({ runs: [run(E1, 12), run(R, 5)] });
  recusado(await restaurar(c), "RUN_ATUAL_AUSENTE");
  destinoVazio(c);
});

teste(
  "re-run sem artefato -t1 = RECUSA RERUN_SEM_ARTEFATO (a guarda da T6i vale aqui)",
  async () => {
    const c = cenario({
      runs: [run(E1, 12), run(R, 5), run(P, 3, { run_attempt: 2 }), runAtual()],
    });
    recusado(await restaurar(c), "RERUN_SEM_ARTEFATO");
    assertEquals(c.gh.baixou().length, 0);
    destinoVazio(c);
  },
);

// ============================================================ a listagem

teste(
  "a lista é paginada: o frota.yml ativo na 3ª página é visto, e o run atual também",
  async () => {
    const muitos = Array.from({ length: 250 }, (_, i) =>
      run(46_200_000_000 + i, 100 + i, { head_sha: OUTRO_SHA }),
    );
    const ativo = run(46_299_000_000, 2, {
      head_sha: OUTRO_SHA,
      status: "queued",
    });
    const c1 = cenario({ runs: [...muitos, ativo, run(R, 5), runAtual()] });
    // o ativo está na página 3 (índice 250): recusa
    recusado(await restaurar(c1), "OUTRO_FROTA_ATIVO");
    const paginas = c1.gh.chamadas.filter(
      (x) =>
        x.args[0] === "api" && /workflows\/frota\.yml\/runs/.test(x.args[1]),
    );
    assertEquals(paginas.length, 3);

    // o run atual só aparece na página 3 e a restauração segue
    const c2 = cenario({
      runs: [...muitos, run(E1, 12), run(R, 5), runAtual()],
    });
    assertEquals((await restaurar(c2)).estado, "RESTAURADO");
  },
);

teste(
  "ANTES DE CRESCER: lista acima do teto de páginas NÃO trava a restauração: lê por SHA e por estado e restaura (o run atual, o da versão e o ativo estão fora das 30 páginas)",
  async () => {
    const cheia = Array.from(
      { length: PAGINAS_MAXIMAS_DE_RUNS * 100 + 50 },
      (_, i) => run(46_100_000_000 + i, 100, { head_sha: OUTRO_SHA }),
    );
    // sem outro ativo: o R (desta versão) e o atual ficam no fim da lista, fora das 30 páginas
    const c = cenario({
      runs: [...cheia, run(E1, 12), run(R, 5), runAtual()],
      gh: { aceitarFiltros: true },
    });
    assertEquals((await restaurar(c)).estado, "RESTAURADO");
    const listas = c.gh.chamadas.filter((x) =>
      /workflows\/frota\.yml\/runs/.test(x.args[1] ?? ""),
    );
    assert(listas.length <= 10, `chamadas à lista: ${listas.length}`);

    // um frota.yml em andamento de OUTRA versão, também fora das 30 páginas, ainda trava
    const ativo = run(46_099_000_000, 2, {
      head_sha: OUTRO_SHA,
      status: "queued",
    });
    const c2 = cenario({
      runs: [...cheia, ativo, run(R, 5), runAtual()],
      gh: { aceitarFiltros: true },
    });
    recusado(await restaurar(c2), "OUTRO_FROTA_ATIVO");
    destinoVazio(c2);
  },
);

teste(
  "ANTES DE CRESCER: se até a leitura por SHA passa do teto do GitHub = RECUSA LISTA_INCOMPLETA (o que não se leu não decide)",
  async () => {
    const daVersao = Array.from({ length: 1200 }, (_, i) =>
      run(46_100_000_000 + i, 100 + i * 0.001),
    );
    const cheia = Array.from(
      { length: PAGINAS_MAXIMAS_DE_RUNS * 100 + 50 },
      (_, i) => run(46_000_000_000 + i, 200, { head_sha: OUTRO_SHA }),
    );
    const c = cenario({
      runs: [...daVersao, ...cheia, run(R, 5), runAtual()],
      gh: { aceitarFiltros: true },
    });
    recusado(await restaurar(c), "LISTA_INCOMPLETA");
    destinoVazio(c);
  },
);

teste(
  "lista cortada (página curta com total_count maior, e a leitura por filtro também) = RECUSA LISTA_INCOMPLETA, nunca a lista pela metade",
  async () => {
    const c = cenario({
      runs: [run(E1, 12), run(R, 5), runAtual()],
      gh: { totalCount: 500, aceitarFiltros: true },
    });
    recusado(await restaurar(c), "LISTA_INCOMPLETA");
    destinoVazio(c);
  },
);

teste(
  "runs demais na MESMA versão = RECUSA (não se adivinha entre centenas)",
  async () => {
    const muitos = Array.from({ length: RUNS_DA_VERSAO_MAXIMOS + 1 }, (_, i) =>
      run(46_000_000_000 + i, 200 - i * 0.01),
    );
    const c = cenario({ runs: [...muitos, runAtual()], artefatos: {} });
    recusado(await restaurar(c), "RUNS_DEMAIS_NA_VERSAO");
    assertEquals(c.gh.baixou().length, 0);
  },
);

teste(
  "gh que falha, ou resposta que não é JSON nem lista = RECUSA (nunca 'nenhum run')",
  async () => {
    const c1 = cenario({
      gh: {
        falhar: (args) =>
          args[0] === "api" ? new Error("gh api falhou: HTTP 500") : null,
      },
    });
    recusado(await restaurar(c1), "GITHUB_NAO_RESPONDEU");
    destinoVazio(c1);

    const c2 = cenario();
    c2.opcoes.rodarGh = async () => "isto não é json";
    recusado(await restaurar(c2), "RESPOSTA_ILEGIVEL");

    const c3 = cenario();
    c3.opcoes.rodarGh = async () => JSON.stringify({ workflow_runs: "nada" });
    recusado(await restaurar(c3), "RESPOSTA_ILEGIVEL");

    const c4 = cenario();
    c4.opcoes.rodarGh = async () => JSON.stringify({ workflow_runs: [1, 2] });
    recusado(await restaurar(c4), "RESPOSTA_ILEGIVEL");
  },
);

teste(
  "o download falha (artefato some entre a lista e o download) = RECUSA DOWNLOAD_FALHOU; temporária apagada",
  async () => {
    const c = cenario({ gh: { arquivos: {} } });
    recusado(await restaurar(c), "DOWNLOAD_FALHOU");
    destinoVazio(c);
    semTemporarias(c);
  },
);

// ============================================================ o disco

teste(
  "falha NO MEIO da cópia (disco cheio no 2º arquivo) = RECUSA GRAVACAO_FALHOU e o destino volta a ficar vazio",
  async () => {
    const c = cenario();
    let gravacoes = 0;
    const fsQueFalha = {
      ...fsNode,
      writeSync: (...args) => {
        gravacoes += 1;
        if (gravacoes === 2)
          throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
        return fsNode.writeSync(...args);
      },
    };
    recusado(await restaurar(c, { fs: fsQueFalha }), "GRAVACAO_FALHOU");
    assert(
      gravacoes >= 2,
      "a falha tinha de acontecer depois de uma gravação boa",
    );
    destinoVazio(c);
    semTemporarias(c);
    // e rodar de novo, com o disco bom, restaura inteiro
    const r = await restaurar(c);
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
  },
);

teste(
  "toda gravação no destino é CRIAÇÃO exclusiva (wx): nunca sobrescreve nem segue um link plantado",
  async () => {
    const c = cenario();
    const flags = [];
    const fsEspiao = {
      ...fsNode,
      openSync: (caminho, flag, ...resto) => {
        if (String(caminho).startsWith(c.destino))
          flags.push([path.basename(caminho), flag]);
        return fsNode.openSync(caminho, flag, ...resto);
      },
    };
    const r = await restaurar(c, { fs: fsEspiao });
    assertEquals(r.estado, "RESTAURADO", JSON.stringify(r));
    const doDestino = flags.filter(
      ([nome]) => nome !== "livro.json" && !nome.includes(".tmp-"),
    );
    assert(doDestino.length >= 2, JSON.stringify(flags));
    for (const [nome, flag] of doDestino) assertEquals(flag, "wx", nome);
  },
);

teste(
  "um arquivo PLANTADO no destino no meio da cópia (corrida) = RECUSA, e só o que a restauração criou é desfeito",
  async () => {
    const c = cenario();
    let plantou = false;
    const fsComCorrida = {
      ...fsNode,
      openSync: (caminho, flag, ...resto) => {
        // depois do diario.json (o 1º), antes do livro.json: alguém cria o livro.json
        if (
          String(caminho) === path.join(c.destino, "livro.json") &&
          !plantou
        ) {
          plantou = true;
          fsNode.writeFileSync(caminho, "plantado por outro");
        }
        return fsNode.openSync(caminho, flag, ...resto);
      },
    };
    recusado(await restaurar(c, { fs: fsComCorrida }), "GRAVACAO_FALHOU");
    assert(plantou);
    // o diario.json que NÓS gravamos saiu; o que o outro plantou ficou como estava
    assertEquals(arquivosDe(c.destino), ["livro.json"]);
    assertEquals(
      fsNode.readFileSync(path.join(c.destino, "livro.json"), "utf8"),
      "plantado por outro",
    );
    semTemporarias(c);
  },
);

teste(
  "erro que ninguém previu (o relógio quebra) = RECUSA ERRO_INESPERADO com só o nome do erro, nunca lança",
  async () => {
    const c = cenario();
    const r = await restaurar(c, {
      relogio: {
        agora: () => {
          throw new TypeError("segredo-no-texto-do-erro");
        },
      },
    });
    recusado(r, "ERRO_INESPERADO");
    assertEquals(r.detalhe, { erro: "TypeError" });
    assert(!JSON.stringify(r).includes("segredo-no-texto-do-erro"));
    destinoVazio(c);
  },
);

teste(
  "destino que JÁ TEM um diario.json = RECUSA DESTINO_NAO_VAZIO; o arquivo que estava lá não muda",
  async () => {
    const c = cenario();
    fsNode.mkdirSync(c.destino, { recursive: true });
    fsNode.writeFileSync(
      path.join(c.destino, "diario.json"),
      "do job de agora",
    );
    recusado(await restaurar(c), "DESTINO_NAO_VAZIO");
    assertEquals(
      fsNode.readFileSync(path.join(c.destino, "diario.json"), "utf8"),
      "do job de agora",
    );
    assertEquals(arquivosDe(c.destino), ["diario.json"]);
    assertEquals(
      c.gh.chamadas.length,
      0,
      "recusou antes de falar com o GitHub",
    );
  },
);

teste(
  "destino que é um arquivo, ou tem qualquer coisa (até trava.json) = RECUSA",
  async () => {
    const c = cenario();
    fsNode.mkdirSync(c.raiz, { recursive: true });
    fsNode.writeFileSync(c.destino, "arquivo");
    recusado(await restaurar(c), "DESTINO_NAO_VAZIO");

    const c2 = cenario();
    fsNode.mkdirSync(c2.destino, { recursive: true });
    fsNode.writeFileSync(path.join(c2.destino, "trava.json"), "{}");
    recusado(await restaurar(c2), "DESTINO_NAO_VAZIO");
  },
);

teste(
  "rodar de novo sobre o destino já restaurado = DESTINO_NAO_VAZIO, e a primeira restauração fica intacta",
  async () => {
    const c = cenario();
    const primeira = await restaurar(c);
    assertEquals(primeira.estado, "RESTAURADO");
    const antes = fsNode.readFileSync(
      path.join(c.destino, "livro.json"),
      "utf8",
    );
    recusado(await restaurar(c), "DESTINO_NAO_VAZIO");
    assertEquals(
      fsNode.readFileSync(path.join(c.destino, "livro.json"), "utf8"),
      antes,
    );
    // o livro da primeira continua aberto e escreve
    primeira.livro.registrarEscritor({ runId: E2, attempt: 1 });
  },
);

teste(
  "destino que existe e está vazio serve (o runner cria a pasta antes)",
  async () => {
    const c = cenario();
    fsNode.mkdirSync(c.destino, { recursive: true });
    assertEquals((await restaurar(c)).estado, "RESTAURADO");
  },
);

teste(
  "a pasta temporária do download some em todo desfecho (sucesso, recusa, falha)",
  async () => {
    const bom = cenario();
    await restaurar(bom);
    assertEquals(bom.temporarias.length, 1);
    semTemporarias(bom);

    const ruim = cenario({ gh: { apiRun: { [E1]: null } } });
    await restaurar(ruim);
    assertEquals(ruim.temporarias.length, 1);
    semTemporarias(ruim);
  },
);

teste(
  "dependência obrigatória faltando = TypeError (erro de quem chama, não recusa)",
  async () => {
    const c = cenario();
    for (const extra of [
      { rodarGh: undefined },
      { destino: "" },
      { destino: undefined },
      { relogio: {} },
    ]) {
      let erro = null;
      try {
        await restaurarParaOJob({ ...c.opcoes, ...extra });
      } catch (e) {
        erro = e;
      }
      assert(erro instanceof TypeError, JSON.stringify(extra));
    }
  },
);
