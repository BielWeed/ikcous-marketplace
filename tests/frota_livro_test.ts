// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes do próprio arquivo e os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/livro.mjs — o livro de runs VIRTUAIS da frota
 * (E2 T2, PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o run virtual nasce `in_progress` (A3), com o headSha recebido (vazio ou
 *    fora do formato = recusa, nada gravado);
 *  - nada com cara de segredo entra no livro: log com sbp_/eyJ/ghs_ (e título
 *    ou input) recusa ANTES da escrita — o arquivo fica byte a byte igual;
 *  - listarRuns devolve o MESMO que a leitura real (dependenciasReais com um
 *    dublê do `gh run list` que obedece --created/--status/--limit) para o
 *    mesmo conjunto de runs, numa tabela de janelas desde/ate/emAndamento,
 *    inclusive o JANELA_ESTOUROU;
 *  - o id virtual mora num espaço que nenhum id do GitHub alcança e é um
 *    inteiro positivo seguro (o que esperarRun e o diário aceitam);
 *  - livro ausente = vazio (e nada é criado só por ler); livro corrompido =
 *    erro alto, nunca livro vazio, e nada é sobrescrito;
 *  - escrita atômica: a queda no meio deixa o livro anterior inteiro e a
 *    memória igual ao disco;
 *  - (T6a, livro v2) o log mora em `logs/<id>.log` e o livro.json é só o
 *    índice, com o sha256 e os bytes de cada log: o log vai ao disco (fsync +
 *    rename) ANTES de o índice começar a ser escrito; log adulterado, cortado
 *    ou ausente = LIVRO_ILEGIVEL no logDoRun; log acima de 1 MiB =
 *    LOG_GRANDE_DEMAIS, nada gravado; livro v1 no disco = LIVRO_ILEGIVEL; e
 *    o desempenho é guardado por contagem, nunca por relógio de parede;
 *  - (T6b) os ESCRITORES do livro ({ runId, attempt, desde }, no formato que o
 *    manifesto da T6s e o leitor da T9 esperam): registrarEscritor é
 *    idempotente, recusa id do espaço do livro e entrada torta, e vai ao disco
 *    antes de voltar; o livro lido do disco passa pelas mesmas recusas;
 *  - (T6b) UMA instância por arquivo: a 2ª no mesmo caminho lança
 *    LIVRO_EM_USO, a que falhou ao abrir não prende o caminho, e `encerrar()`
 *    o libera (e só o de quem encerrou: encerrar duas vezes não solta o de
 *    outro).
 *
 * O DESEMPENHO (revisão Opus de 01/12, que SUBSTITUIU o critério da spec e o
 * da hub; e, na T6b, a razão de CPU que a própria T6a tinha posto no lugar): a
 * spec dizia "1.500 runs × 4 KB em menos de 8 s", e depois "até 2,0 × o piso de
 * fsync do disco". Os dois medem o DISCO, não o código: o fsync fixo do Windows
 * (~3,4 ms) esconde o termo quadrático e, no ubuntu do CI, com fsync barato, o
 * teto de relógio podia dar vermelho falso com o código certo. A razão de CPU
 * "livro / JSON.stringify(índice final)" que veio depois também media tempo: o
 * código certo deu 0,98 a 2,02 em 5 rodadas e o mutante mais leve 3,27, com o
 * teto em 2,5 — estreito demais para um runner que não conhecemos. Por isso o
 * teste NÃO tem teto de tempo, nem absoluto nem relativo; só imprime as medidas.
 * Quem guarda são CONTAGENS, que não dependem da máquina:
 *   (1) com um fs sem efeito (só registra open, write, fsync e rename): cada
 *       escrita do índice tem bytes = o índice inteiro e no máximo ~600 B por
 *       run (pega o "log dentro do índice"); por run, exatamente 3 fsync e 1
 *       arquivo de log de 4.096 B;
 *   (2) com 1.500 runs, três contadores por run, cada um com teto ≥ 10 × o
 *       valor medido no código certo e MUITO abaixo do dos mutantes: os
 *       caracteres que passam por JSON.stringify (o mutante que reserializa o
 *       índice a cada escrita cresce com N²), as chamadas de regex (o que varre
 *       o livro inteiro atrás de segredo a cada escrita cresce com N²) e as de
 *       structuredClone (zero no certo; o mutante que clona o livro a cada
 *       escrita faz ~2 por run). E a LINEARIDADE: o custo por run com 1.500 runs
 *       não passa de 1,25 × o com 300 (pega o N² mesmo que o teto absoluto
 *       tenha folga demais).
 * O CUSTO QUE FICA: o índice inteiro é regravado a cada escrita, quadrático em
 * bytes, com constante ~10× menor que a do v1 (que carregava o log dentro do
 * índice). REFERÊNCIA HISTÓRICA: o v1 levou 83,09 s para os mesmos 1.500 runs
 * × 4 KB nesta máquina (a T2 tinha medido ~75 s para 1.350).
 *
 * Disco de verdade numa pasta temporária; relógio e `gh` são dublês; nenhuma
 * rede, nenhum token. Os "segredos" daqui são inventados.
 */
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import * as fsReal from "node:fs";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARQUIVO_DO_LIVRO,
  ID_BASE_DO_LIVRO,
  LIMITE_DO_LOG,
  PASTA_DOS_LOGS,
  VERSAO_DO_LIVRO,
  criarLivro,
  ehIdDoLivro,
} from "../scripts/frota/orquestrador/livro.mjs";
import { dependenciasReais } from "../scripts/frota/publicar-release.mjs";

const SHA = "a".repeat(40);
const SHA2 = "b".repeat(40);
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const CAMPOS_DA_LISTA = [
  "conclusion",
  "createdAt",
  "databaseId",
  "displayTitle",
  "headSha",
  "status",
  "updatedAt",
];
/** Ids reais de runs do repositório da frota (dez/2026: ~4,6e10). */
const IDS_DO_GITHUB = [1, 9753949763, 46254443286, 99_999_999_999_999];

const pasta = () => Deno.makeTempDirSync({ prefix: "livro-" });
const relogioEm = (t) => {
  const r = { t, agora: () => r.t };
  return r;
};
const abrir = (dir, relogio = relogioEm(T0), extra = {}) =>
  criarLivro({
    caminho: path.join(dir, ARQUIVO_DO_LIVRO),
    relogio,
    ...extra,
  });
const conferir = (titulo = "conferir 235a-x em loja-a", headSha = SHA) => ({
  workflow: CONFERIR,
  displayTitle: titulo,
  headSha,
  inputs: { consulta: "235a-x", projeto: "loja-a", expected_sha: headSha },
});
const lerDisco = (dir) =>
  Deno.readTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const caminhoDoLog = (dir, id) => path.join(dir, PASTA_DOS_LOGS, `${id}.log`);
/**
 * Uma CÓPIA da pasta do livro, em outro caminho: o "outro processo" que lê o
 * mesmo artefato (a T6j restaura assim). O caminho é outro, então não esbarra na
 * trava de uma instância por arquivo; o livro original segue aberto.
 */
const copiaDe = (dir) => {
  const novo = pasta();
  fsReal.cpSync(dir, novo, { recursive: true });
  return novo;
};
const abrirCopia = (dir, relogio, extra) => abrir(copiaDe(dir), relogio, extra);
/** Os arquivos que existem em logs/ (nenhum, se a pasta nem existe). */
const arquivosDeLog = (dir) => {
  try {
    return fsReal.readdirSync(path.join(dir, PASTA_DOS_LOGS)).sort();
  } catch (e) {
    if (e?.code === "ENOENT") return [];
    throw e;
  }
};

/**
 * Grava `runs` (cada um com o `log` em texto, ou null em andamento) como um
 * livro v2 de verdade: índice com sha256/bytes e um logs/<id>.log por run
 * terminado — o formato que o próprio livro escreve.
 */
function gravarLivroV2(dir, runs) {
  fsReal.mkdirSync(path.join(dir, PASTA_DOS_LOGS), { recursive: true });
  const indice = runs.map(({ log, ...r }) => {
    if (log === null)
      return { ...r, logArquivo: null, logSha256: null, logBytes: null };
    const bytes = Buffer.from(log, "utf8");
    fsReal.writeFileSync(caminhoDoLog(dir, r.databaseId), bytes);
    return {
      ...r,
      logArquivo: `${PASTA_DOS_LOGS}/${r.databaseId}.log`,
      logSha256: sha256(bytes),
      logBytes: bytes.length,
    };
  });
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 2, escritores: [], runs: indice }),
  );
}

// Segredos INVENTADOS, no formato que o varredor reconhece.
const SEGREDOS = {
  sbp: `sbp_${"0123456789abcdef".repeat(3)}`,
  // montado em pedaços: o secretlint do pre-commit não pode ver um JWT inteiro
  jwt: `${"eyJ"}hbGciOiJIUzI1NiJ9.${"eyJ"}yb2xlIjoic2VydmljZSJ9.c2lnbmF0dXJh`,
  ghs: `ghs_${"A1b2C3d4E5".repeat(4)}`,
};

// ------------------------------------------------------------ nascimento

Deno.test("livro: o run virtual nasce in_progress, com o headSha recebido, e vai ao disco", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  assertEquals(run.status, "in_progress");
  assertEquals(
    run.conclusion,
    "",
    "como o gh: run em andamento tem conclusion vazia",
  );
  assertEquals(run.headSha, SHA);
  assertEquals(run.createdAt, new Date(T0).toISOString());
  assertEquals(run.updatedAt, run.createdAt);
  assert(ehIdDoLivro(run.databaseId));
  const lista = await livro.listarRuns(CONFERIR);
  assertEquals(lista.length, 1);
  assertEquals(Object.keys(lista[0]).sort(), CAMPOS_DA_LISTA);
  assertEquals(lista[0].status, "in_progress");
  const disco = JSON.parse(lerDisco(dir));
  assertEquals(disco.versao, 2);
  assertEquals(VERSAO_DO_LIVRO, 2);
  assertEquals(disco.runs.length, 1);
  assertEquals(disco.runs[0].status, "in_progress");
  // v2: em andamento não tem log — nem no índice, nem em logs/
  assertEquals("log" in disco.runs[0], false, "o log não mora no índice");
  assertEquals(disco.runs[0].logArquivo, null);
  assertEquals(disco.runs[0].logSha256, null);
  assertEquals(disco.runs[0].logBytes, null);
  assertEquals(arquivosDeLog(dir), []);
});

Deno.test("livro: headSha vazio, ausente ou fora do formato é recusado e NADA é gravado", () => {
  const dir = pasta();
  const livro = abrir(dir);
  for (const headSha of [
    "",
    undefined,
    null,
    "abc",
    SHA.toUpperCase(),
    ` ${SHA}`,
  ])
    assertThrows(
      () => livro.registrar({ ...conferir(), headSha }),
      Error,
      "headSha",
    );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

Deno.test("livro: workflow e título inválidos são recusados antes de gravar", () => {
  const dir = pasta();
  const livro = abrir(dir);
  assertThrows(() => livro.registrar({ ...conferir(), workflow: "" }));
  assertThrows(() => livro.registrar({ ...conferir(), workflow: "../x.yml" }));
  assertThrows(() => livro.registrar({ ...conferir(), displayTitle: "" }));
  assertThrows(() =>
    livro.registrar({ ...conferir(), inputs: { consulta: 5 } }),
  );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

// ------------------------------------------------------------ sem segredo

for (const [nome, segredo] of Object.entries(SEGREDOS)) {
  Deno.test(`livro: log com ${nome} é recusado e o livro no disco fica byte a byte igual`, async () => {
    const dir = pasta();
    const relogio = relogioEm(T0);
    const livro = abrir(dir, relogio);
    const run = livro.registrar(conferir());
    const antes = lerDisco(dir);
    relogio.t += 30_000;
    assertThrows(
      () =>
        livro.concluir(run.databaseId, {
          conclusion: "success",
          log: `linha 1\nchave=${segredo}\nVEREDITO-CONSULTA ok\n`,
        }),
      Error,
      "segredo",
    );
    assertEquals(lerDisco(dir), antes, "nada gravado");
    assertEquals(arquivosDeLog(dir), [], "nem o arquivo do log");
    // nem em memória: o run continua em andamento e sem log
    const [lido] = await livro.listarRuns(CONFERIR);
    assertEquals(lido.status, "in_progress");
    await assertRejects(() => livro.logDoRun(run.databaseId));
    // e quem reabre o livro vê o mesmo
    livro.encerrar();
    const [relido] = await abrir(dir, relogio).listarRuns(CONFERIR);
    assertEquals(relido.status, "in_progress");
  });
}

Deno.test("livro: segredo no título ou nos inputs do run é recusado e nada é gravado", () => {
  const dir = pasta();
  const livro = abrir(dir);
  assertThrows(
    () => livro.registrar(conferir(`conferir x em ${SEGREDOS.ghs}`)),
    Error,
    "segredo",
  );
  assertThrows(
    () =>
      livro.registrar({ ...conferir(), inputs: { consulta: SEGREDOS.sbp } }),
    Error,
    "segredo",
  );
  assertThrows(
    () => livro.registrar({ ...conferir(), inputs: { token: "x" } }),
    Error,
    "segredo",
  );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

// ------------------------------------------------------------ conclusão e log

Deno.test("livro: concluir grava status/conclusion/updatedAt e o log; logDoRun devolve o log", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const run = livro.registrar(conferir());
  relogio.t += 45_000;
  const fim = livro.concluir(run.databaseId, {
    conclusion: "success",
    log: "VEREDITO-CONSULTA consulta=235a-x\n",
  });
  assertEquals(fim.status, "completed");
  assertEquals(fim.conclusion, "success");
  assertEquals(fim.updatedAt, new Date(T0 + 45_000).toISOString());
  assertEquals(fim.createdAt, new Date(T0).toISOString());
  assertEquals(
    await livro.logDoRun(run.databaseId),
    "VEREDITO-CONSULTA consulta=235a-x\n",
  );
  // o mesmo id como texto (o real faz String(Number(id)))
  assertEquals(
    await livro.logDoRun(String(run.databaseId)),
    "VEREDITO-CONSULTA consulta=235a-x\n",
  );
  // outra instância lê o mesmo do disco (a retomada: o livro anterior se encerra)
  livro.encerrar();
  const outro = abrir(dir, relogio);
  const [lido] = await outro.listarRuns(CONFERIR);
  assertEquals(lido, {
    databaseId: run.databaseId,
    displayTitle: "conferir 235a-x em loja-a",
    headSha: SHA,
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0 + 45_000).toISOString(),
    conclusion: "success",
    status: "completed",
  });
  assertEquals(
    await outro.logDoRun(run.databaseId),
    "VEREDITO-CONSULTA consulta=235a-x\n",
  );
});

// ------------------------------------------------------------ log em arquivo (T6a)

Deno.test("livro v2: concluir grava logs/<id>.log e o índice guarda o arquivo, o sha256 e os BYTES (não os caracteres)", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const run = livro.registrar(conferir());
  relogio.t += 10_000;
  // acento: mais bytes que caracteres ("ção", "í" e "é")
  const log = "aplicação concluída é\nVEREDITO-CONSULTA consulta=235a-x\n";
  const bytes = Buffer.from(log, "utf8");
  assertNotEquals(bytes.length, log.length);
  livro.concluir(run.databaseId, { conclusion: "success", log });
  assertEquals(arquivosDeLog(dir), [`${run.databaseId}.log`]);
  assertEquals(
    new Uint8Array(fsReal.readFileSync(caminhoDoLog(dir, run.databaseId))),
    new Uint8Array(bytes),
    "o arquivo é o log, byte a byte",
  );
  const texto = lerDisco(dir);
  const [indice] = JSON.parse(texto).runs;
  assertEquals(indice.logArquivo, `${PASTA_DOS_LOGS}/${run.databaseId}.log`);
  assertEquals(indice.logSha256, sha256(bytes));
  assertEquals(indice.logBytes, bytes.length);
  assertEquals("log" in indice, false);
  assertEquals(texto.includes("VEREDITO"), false, "o índice não leva o log");
  assertEquals(await livro.logDoRun(run.databaseId), log);
  assertEquals(await abrirCopia(dir, relogio).logDoRun(run.databaseId), log);
  // log vazio vale (o run que não escreveu nada): arquivo de 0 bytes
  const vazio = livro.registrar(conferir());
  livro.concluir(vazio.databaseId, { conclusion: "failure", log: "" });
  assertEquals(await livro.logDoRun(vazio.databaseId), "");
  assertEquals(
    JSON.parse(lerDisco(dir)).runs.find(
      (r) => r.databaseId === vazio.databaseId,
    ).logBytes,
    0,
  );
});

/**
 * fs espião: anota, na ordem, cada open/fsync/rename com o caminho do arquivo
 * (o fsync é anotado pelo caminho que o descritor abriu).
 */
function fsQueAnota() {
  const eventos = [];
  const doFd = new Map();
  const fs = {
    ...fsReal,
    openSync: (p, ...resto) => {
      const fd = fsReal.openSync(p, ...resto);
      doFd.set(fd, String(p));
      eventos.push(["open", String(p)]);
      return fd;
    },
    fsyncSync: (fd) => {
      eventos.push(["fsync", doFd.get(fd)]);
      return fsReal.fsyncSync(fd);
    },
    renameSync: (de, para) => {
      eventos.push(["rename", String(de), String(para)]);
      return fsReal.renameSync(de, para);
    },
  };
  return { fs, eventos };
}

Deno.test("livro v2: o log vai ao disco (fsync + rename) ANTES de o índice começar a ser escrito", () => {
  const dir = pasta();
  const { fs, eventos } = fsQueAnota();
  const livro = abrir(dir, relogioEm(T0), { fs });
  const run = livro.registrar(conferir());
  eventos.length = 0;
  livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  const final = caminhoDoLog(dir, run.databaseId);
  const indice = path.join(dir, ARQUIVO_DO_LIVRO);
  const ehTmpDe = (p, alvo) => String(p).startsWith(`${alvo}.tmp-`);
  const pos = (achar) => eventos.findIndex(achar);
  const fsyncDoLog = pos(([op, p]) => op === "fsync" && ehTmpDe(p, final));
  const renameDoLog = pos(
    ([op, de, para]) => op === "rename" && ehTmpDe(de, final) && para === final,
  );
  const abreIndice = pos(([op, p]) => op === "open" && ehTmpDe(p, indice));
  const renameDoIndice = pos(
    ([op, , para]) => op === "rename" && para === indice,
  );
  const ordem = JSON.stringify(eventos);
  assert(fsyncDoLog >= 0, `o log tem fsync: ${ordem}`);
  assert(renameDoLog > fsyncDoLog, `rename do log depois do fsync: ${ordem}`);
  assert(abreIndice > renameDoLog, `o índice só começa depois: ${ordem}`);
  assert(renameDoIndice > abreIndice, ordem);
});

Deno.test("livro v2: a queda entre o log e o índice deixa o run em andamento (disco e memória), e concluir de novo vale", async () => {
  const dir = pasta();
  let cairNoIndice = false;
  const fs = {
    ...fsReal,
    renameSync: (de, para) => {
      if (cairNoIndice && String(para).endsWith(ARQUIVO_DO_LIVRO))
        throw Object.assign(new Error("energia acabou"), { code: "EIO" });
      return fsReal.renameSync(de, para);
    },
  };
  const livro = abrir(dir, relogioEm(T0), { fs });
  const run = livro.registrar(conferir());
  const antes = lerDisco(dir);
  cairNoIndice = true;
  assertThrows(() =>
    livro.concluir(run.databaseId, { conclusion: "success", log: "um\n" }),
  );
  assertEquals(lerDisco(dir), antes, "o índice é o último inteiro");
  const [lido] = await livro.listarRuns(CONFERIR);
  assertEquals(lido.status, "in_progress", "a memória não andou");
  // o arquivo que sobrou não vale nada sem o índice
  const [relido] = await abrirCopia(dir).listarRuns(CONFERIR);
  assertEquals(relido.status, "in_progress");
  cairNoIndice = false;
  livro.concluir(run.databaseId, { conclusion: "failure", log: "dois\n" });
  assertEquals(await livro.logDoRun(run.databaseId), "dois\n");
  assertEquals(await abrirCopia(dir).logDoRun(run.databaseId), "dois\n");
  assertEquals(
    arquivosDeLog(dir).filter((n) => n.includes(".tmp-")),
    [],
    "o temporário sai",
  );
});

Deno.test("livro v2: log adulterado (mesmo tamanho), cortado, aumentado ou ausente = LIVRO_ILEGIVEL no logDoRun", async () => {
  const log = "VEREDITO-CONSULTA consulta=235a-x ok\n";
  const casos = {
    "um byte trocado, mesmo tamanho": (p) =>
      fsReal.writeFileSync(p, log.replace("ok", "OK")),
    cortado: (p) => fsReal.writeFileSync(p, log.slice(0, 10)),
    aumentado: (p) => fsReal.writeFileSync(p, `${log}VEREDITO-CONSULTA x\n`),
    ausente: (p) => fsReal.unlinkSync(p),
    "virou pasta": (p) => {
      fsReal.unlinkSync(p);
      fsReal.mkdirSync(p);
    },
  };
  for (const [nome, estragar] of Object.entries(casos)) {
    const dir = pasta();
    const livro = abrir(dir);
    const run = livro.registrar(conferir());
    livro.concluir(run.databaseId, { conclusion: "success", log });
    estragar(caminhoDoLog(dir, run.databaseId));
    for (const l of [livro, abrirCopia(dir)]) {
      const e = await assertRejects(() => l.logDoRun(run.databaseId));
      assertEquals(e.codigo, "LIVRO_ILEGIVEL", `${nome}: ${e.message}`);
    }
  }
  // o sha256 trocado no índice (o arquivo intacto) também não passa
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  livro.concluir(run.databaseId, { conclusion: "success", log });
  const disco = JSON.parse(lerDisco(dir));
  disco.runs[0].logSha256 = sha256(Buffer.from("outro log"));
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify(disco),
  );
  livro.encerrar();
  const e = await assertRejects(() => abrir(dir).logDoRun(run.databaseId));
  assertEquals(e.codigo, "LIVRO_ILEGIVEL", e.message);
});

Deno.test("livro v2: log no disco com segredo, mesmo com o hash batendo, = LIVRO_ILEGIVEL (o lido passa pela varredura)", async () => {
  const dir = pasta();
  gravarLivroV2(dir, [
    {
      databaseId: ID_BASE_DO_LIVRO + 1,
      workflow: CONFERIR,
      displayTitle: "x",
      headSha: SHA,
      inputs: {},
      status: "completed",
      conclusion: "success",
      createdAt: new Date(T0).toISOString(),
      updatedAt: new Date(T0).toISOString(),
      log: `x ${SEGREDOS.sbp}\n`,
    },
  ]);
  const e = await assertRejects(() =>
    abrir(dir).logDoRun(ID_BASE_DO_LIVRO + 1),
  );
  assertEquals(e.codigo, "LIVRO_ILEGIVEL", e.message);
  assertEquals(e.message.includes(SEGREDOS.sbp), false, "nunca ecoa o valor");
});

Deno.test("livro v2: log acima de 1 MiB (em BYTES) = LOG_GRANDE_DEMAIS e nada gravado; exatamente 1 MiB vale", async () => {
  assertEquals(LIMITE_DO_LOG, 1024 * 1024);
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  const antes = lerDisco(dir);
  const grandes = [
    "x".repeat(LIMITE_DO_LOG + 1),
    // menos de 1 Mi caracteres, mais de 1 MiB em bytes (ç = 2 bytes)
    "ç".repeat(LIMITE_DO_LOG / 2 + 1),
  ];
  for (const log of grandes) {
    const e = assertThrows(() =>
      livro.concluir(run.databaseId, { conclusion: "success", log }),
    );
    assertEquals(e.codigo, "LOG_GRANDE_DEMAIS", e.message);
    assertEquals(lerDisco(dir), antes, "o índice fica igual");
    assertEquals(arquivosDeLog(dir), [], "nem o arquivo do log");
    const [lido] = await livro.listarRuns(CONFERIR);
    assertEquals(lido.status, "in_progress");
  }
  const cheio = "x".repeat(LIMITE_DO_LOG);
  livro.concluir(run.databaseId, { conclusion: "success", log: cheio });
  assertEquals(await livro.logDoRun(run.databaseId), cheio);
});

Deno.test("livro v2: índice com logBytes acima do teto, logArquivo fora de logs/<id>.log ou o log inline = LIVRO_ILEGIVEL na abertura", () => {
  const base = () => {
    const dir = pasta();
    const livro = abrir(dir);
    const run = livro.registrar(conferir());
    livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
    livro.encerrar();
    return { dir, disco: JSON.parse(lerDisco(dir)) };
  };
  const estragos = {
    "logBytes acima de 1 MiB": (r) => (r.logBytes = LIMITE_DO_LOG + 1),
    "logBytes negativo": (r) => (r.logBytes = -1),
    "logBytes texto": (r) => (r.logBytes = "3"),
    "logArquivo para fora": (r) => (r.logArquivo = "../livro.json"),
    "logArquivo de outro run": (r) =>
      (r.logArquivo = `${PASTA_DOS_LOGS}/${r.databaseId + 1}.log`),
    "logSha256 curto": (r) => (r.logSha256 = "abc"),
    "logSha256 maiúsculo": (r) => (r.logSha256 = r.logSha256.toUpperCase()),
    "o log de volta no índice (v1 disfarçado)": (r) => (r.log = "ok\n"),
    "em andamento com arquivo": (r) => {
      r.status = "in_progress";
      r.conclusion = "";
    },
    "campo a mais": (r) => (r.extra = 1),
  };
  for (const [nome, estragar] of Object.entries(estragos)) {
    const { dir, disco } = base();
    estragar(disco.runs[0]);
    const texto = JSON.stringify(disco);
    Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO), texto);
    const e = assertThrows(() => abrir(dir));
    assertEquals(e.codigo, "LIVRO_ILEGIVEL", `${nome}: ${e.message}`);
    assertEquals(lerDisco(dir), texto, `${nome}: nada sobrescrito`);
  }
});

Deno.test("livro v2: livro da versão 1 no disco = LIVRO_ILEGIVEL (não há v1 em produção: nada a migrar) e nada sobrescrito", () => {
  const dir = pasta();
  const texto = JSON.stringify({
    versao: 1,
    runs: [
      {
        databaseId: ID_BASE_DO_LIVRO + 1,
        workflow: CONFERIR,
        displayTitle: "x",
        headSha: SHA,
        inputs: {},
        status: "completed",
        conclusion: "success",
        createdAt: new Date(T0).toISOString(),
        updatedAt: new Date(T0).toISOString(),
        log: "VEREDITO-CONSULTA ok\n",
      },
    ],
  });
  Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO), texto);
  const e = assertThrows(() => abrir(dir));
  assertEquals(e.codigo, "LIVRO_ILEGIVEL", e.message);
  assertEquals(lerDisco(dir), texto);
  assertEquals(arquivosDeLog(dir), [], "nada migrado por baixo");
});

const LOG_DE_4KB = "linha de log do passo da frota, sem segredo nenhum aqui\n"
  .repeat(80)
  .slice(0, 4096);
/** Teto de bytes por run no índice (medido: ~535 B; o log dentro do índice passa de 4.600 B). */
const BYTES_POR_RUN_NO_INDICE = 600;

/**
 * fs sem efeito: registra open, write, fsync e rename e não grava NADA no
 * disco (nem lê: o livro abre vazio). `aoPublicar(pub)` roda a cada rename:
 * { tipo: "indice" | "log", para, bytes, fsyncs, texto } — `texto` (o que foi
 * escrito, em utf-8) só vem com `capturar`, e `bytes` e `fsyncs` são o que
 * aquele arquivo recebeu ANTES de ser renomeado para o nome final.
 */
function fsSemEfeito({ capturar = false, aoPublicar = () => {} } = {}) {
  const abertos = new Map();
  const doCaminho = new Map();
  let proximoFd = 100;
  const rastro = { publicacoes: [], fsyncs: 0 };
  const fs = {
    ...fsReal,
    mkdirSync: () => {},
    unlinkSync: () => {},
    closeSync: () => {},
    readFileSync: (p) => {
      throw Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
    },
    openSync: (p) => {
      const fd = ++proximoFd;
      const arq = {
        caminho: String(p),
        bytes: 0,
        fsyncs: 0,
        partes: capturar ? [] : null,
      };
      abertos.set(fd, arq);
      doCaminho.set(arq.caminho, arq);
      return fd;
    },
    writeSync: (fd, buf, desde = 0, tamanho = buf.length - desde) => {
      const arq = abertos.get(fd);
      arq.bytes += tamanho;
      if (arq.partes)
        arq.partes.push(Buffer.from(buf.subarray(desde, desde + tamanho)));
      return tamanho;
    },
    fsyncSync: (fd) => {
      abertos.get(fd).fsyncs += 1;
      rastro.fsyncs += 1;
    },
    renameSync: (de, para) => {
      const arq = doCaminho.get(String(de));
      const pub = {
        tipo: path.basename(String(de)).startsWith(ARQUIVO_DO_LIVRO)
          ? "indice"
          : "log",
        para: String(para),
        bytes: arq.bytes,
        fsyncs: arq.fsyncs,
        texto: arq.partes ? Buffer.concat(arq.partes).toString("utf8") : null,
      };
      rastro.publicacoes.push({ ...pub, texto: null });
      aoPublicar(pub);
    },
  };
  return { fs, rastro };
}

/**
 * `n` × (registrar + concluir com 4 KB) num livro com o fs dado: o tempo em ms
 * (só para o humano ver). O livro se encerra no fim: o caminho é o mesmo em
 * toda chamada, e uma instância por arquivo.
 */
function rodarLivroCom(
  fs,
  n,
  caminho = path.join("livro-virtual", ARQUIVO_DO_LIVRO),
) {
  const relogio = relogioEm(T0);
  const livro = criarLivro({ caminho, relogio, fs });
  try {
    const inicio = performance.now();
    for (let i = 0; i < n; i++) {
      const run = livro.registrar(
        conferir(`conferir 235a-x em loja-${i % 70}`),
      );
      relogio.t += 1000;
      livro.concluir(run.databaseId, {
        conclusion: "success",
        log: LOG_DE_4KB,
      });
    }
    return performance.now() - inicio;
  } finally {
    livro.encerrar();
  }
}

Deno.test("livro v2: guardas determinísticas — cada escrita do índice cabe em ~600 B por run, e cada run faz exatamente 3 fsync e 1 log de 4.096 B", () => {
  assertEquals(Buffer.byteLength(LOG_DE_4KB), 4096);
  const N = 1500;
  let escritasDoIndice = 0;
  const { fs, rastro } = fsSemEfeito({
    capturar: true,
    aoPublicar: (pub) => {
      if (pub.tipo !== "indice") return;
      escritasDoIndice += 1;
      // a escrita k do índice: registrar (k ímpar) ou concluir (k par) do run ceil(k/2)
      const runsEsperados = Math.ceil(escritasDoIndice / 2);
      assertEquals(
        pub.bytes,
        Buffer.byteLength(pub.texto),
        "bytes = o índice inteiro",
      );
      assert(
        pub.bytes <= BYTES_POR_RUN_NO_INDICE * runsEsperados + 64,
        `a escrita ${escritasDoIndice} do índice tem ${pub.bytes} B para ${runsEsperados} runs: mais de ${BYTES_POR_RUN_NO_INDICE} B por run (o log foi parar no índice?)`,
      );
      assertEquals(pub.fsyncs, 1, "o índice tem fsync antes do rename");
      if (escritasDoIndice % 250 === 1 || escritasDoIndice === 2 * N) {
        const indice = JSON.parse(pub.texto);
        assertEquals(indice.versao, 2);
        assertEquals(indice.runs.length, runsEsperados);
        assertEquals(
          indice.runs.at(-1).status,
          escritasDoIndice % 2 === 1 ? "in_progress" : "completed",
        );
        for (const r of indice.runs) assertEquals("log" in r, false);
      }
    },
  });
  rodarLivroCom(fs, N);

  const doIndice = rastro.publicacoes.filter((p) => p.tipo === "indice");
  const dosLogs = rastro.publicacoes.filter((p) => p.tipo === "log");
  assertEquals(doIndice.length, 2 * N, "2 escritas do índice por run");
  assertEquals(dosLogs.length, N, "1 log por run");
  for (const p of dosLogs) {
    assertEquals(p.bytes, 4096, p.para);
    assertEquals(p.fsyncs, 1, `${p.para}: o log tem fsync antes do rename`);
    assert(/logs[\\/]\d+\.log$/.test(p.para), p.para);
  }
  assertEquals(
    new Set(dosLogs.map((p) => p.para)).size,
    N,
    "um arquivo por run",
  );
  // 3 por run: registrar, log, índice do concluir — nem mais, nem menos
  assertEquals(rastro.fsyncs, 3 * N);
  console.log(
    `  guardas: ${rastro.fsyncs} fsync para ${N} runs (3 por run); índice final ${doIndice.at(-1).bytes} B (${(doIndice.at(-1).bytes / N).toFixed(0)} B por run); ${dosLogs.length} logs de ${dosLogs[0].bytes} B`,
  );
});

/**
 * Roda `corpo` SÍNCRONO contando, sem relógio, o que o livro faz de caro:
 *   - `stringify`: os CARACTERES que saem de JSON.stringify;
 *   - `regex`: as chamadas de RegExp.prototype.test/.exec e de
 *     String.prototype.match/matchAll/replace/replaceAll/search com regex (a
 *     varredura de segredo é feita com regex);
 *   - `clones`: as chamadas de structuredClone.
 * Os embrulhos só existem dentro do corpo e SEMPRE se desfazem (finally); as
 * asserções ficam fora, com o mundo restaurado. Não há outro meio de contar
 * estas chamadas: o livro as faz nos globais.
 */
function contando(corpo) {
  const c = { stringify: 0, regex: 0, clones: 0 };
  const orig = {
    stringify: JSON.stringify,
    test: RegExp.prototype.test,
    exec: RegExp.prototype.exec,
    clone: globalThis.structuredClone,
  };
  const doString = {};
  for (const nome of ["match", "matchAll", "replace", "replaceAll", "search"])
    doString[nome] = String.prototype[nome];
  try {
    JSON.stringify = function (...args) {
      const texto = orig.stringify.apply(this, args);
      if (typeof texto === "string") c.stringify += texto.length;
      return texto;
    };
    RegExp.prototype.test = function (...args) {
      c.regex += 1;
      return orig.test.apply(this, args);
    };
    RegExp.prototype.exec = function (...args) {
      c.regex += 1;
      return orig.exec.apply(this, args);
    };
    for (const [nome, original] of Object.entries(doString))
      String.prototype[nome] = function (...args) {
        if (args[0] instanceof RegExp) c.regex += 1;
        return original.apply(this, args);
      };
    globalThis.structuredClone = function (...args) {
      c.clones += 1;
      return orig.clone.apply(this, args);
    };
    corpo();
  } finally {
    JSON.stringify = orig.stringify;
    RegExp.prototype.test = orig.test;
    RegExp.prototype.exec = orig.exec;
    for (const [nome, original] of Object.entries(doString))
      String.prototype[nome] = original;
    globalThis.structuredClone = orig.clone;
  }
  return c;
}

/**
 * Os tetos POR RUN, com 1.500 runs: cada um tem ≥ 10 × o valor medido no código
 * certo (1.034 caracteres e 348 chamadas de regex por run, zero structuredClone;
 * o teste imprime as medidas) e fica MUITO abaixo do dos mutantes (reserializar o índice a cada escrita: ~800.000 caracteres por run;
 * varrer o livro atrás de segredo a cada escrita: 130.000 a 265.000 chamadas por run;
 * clonar o livro a cada escrita: 2 por run, contra zero).
 */
const TETO_STRINGIFY_POR_RUN = 12000;
const TETO_REGEX_POR_RUN = 4000;
const TETO_CLONES_POR_RUN = 0;

Deno.test("livro v2: contagens sem relógio — com 1.500 runs, o custo por run fica sob o teto e não cresce com o tamanho do livro", () => {
  const N = 1500;
  const pequeno = contando(() => rodarLivroCom(fsSemEfeito().fs, 300));
  const grande = contando(() => rodarLivroCom(fsSemEfeito().fs, N));
  const porRun = (c, n) => ({
    stringify: c.stringify / n,
    regex: c.regex / n,
    clones: c.clones / n,
  });
  const g = porRun(grande, N);
  const p = porRun(pequeno, 300);
  console.log(
    `  por run (1.500 runs): ${g.stringify.toFixed(0)} caracteres em JSON.stringify (teto ${TETO_STRINGIFY_POR_RUN}); ${g.regex.toFixed(1)} chamadas de regex (teto ${TETO_REGEX_POR_RUN}); ${g.clones} structuredClone (teto ${TETO_CLONES_POR_RUN}). Com 300 runs: ${p.stringify.toFixed(0)} / ${p.regex.toFixed(1)} / ${p.clones}`,
  );
  assert(
    g.stringify > 0 && g.regex > 0,
    "os contadores precisam estar contando (o livro serializa e varre segredo em cada run)",
  );
  assert(
    g.stringify <= TETO_STRINGIFY_POR_RUN,
    `${g.stringify.toFixed(0)} caracteres por run passam por JSON.stringify (teto ${TETO_STRINGIFY_POR_RUN}): o livro reserializa o índice inteiro a cada escrita?`,
  );
  assert(
    g.regex <= TETO_REGEX_POR_RUN,
    `${g.regex.toFixed(1)} chamadas de regex por run (teto ${TETO_REGEX_POR_RUN}): o livro varre o livro inteiro atrás de segredo a cada escrita?`,
  );
  assert(
    g.clones <= TETO_CLONES_POR_RUN,
    `${g.clones} structuredClone por run (teto ${TETO_CLONES_POR_RUN}): o livro clona o estado a cada escrita?`,
  );
  // a linearidade: o custo por run com 1.500 runs não passa de 1,25 × o com 300
  assert(
    g.stringify <= 1.25 * p.stringify,
    `JSON.stringify por run cresceu de ${p.stringify.toFixed(0)} (300 runs) para ${g.stringify.toFixed(0)} (1.500): custo quadrático`,
  );
  assert(
    g.regex <= 1.25 * p.regex,
    `regex por run cresceu de ${p.regex.toFixed(1)} (300 runs) para ${g.regex.toFixed(1)} (1.500): custo quadrático`,
  );
});

Deno.test("livro v2: o livro.json é compacto, com um run por linha, e o JSON.parse dá o mesmo que o objeto", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const a = livro.registrar(conferir("conferir 1a-x em loja-a"));
  relogio.t += 1000;
  livro.concluir(a.databaseId, { conclusion: "success", log: "ok\n" });
  relogio.t += 1000;
  const b = livro.registrar(conferir("conferir 1a-x em loja-b"));
  const texto = lerDisco(dir);
  const linhas = texto.split("\n");
  assertEquals(linhas.at(-1), "", "termina com quebra de linha");
  assertEquals(linhas[0], '{"versao":2,"escritores":[],"runs":[');
  assertEquals(linhas.at(-2), "]}");
  const dosRuns = linhas.slice(1, -2);
  assertEquals(dosRuns.length, 2, "um run por linha");
  assert(dosRuns[0].endsWith(","), "vírgula no fim da linha, menos na última");
  assertEquals(dosRuns[1].endsWith(","), false);
  const todo = JSON.parse(texto);
  assertEquals(todo.versao, 2);
  assertEquals(
    dosRuns.map((l) => JSON.parse(l.replace(/,$/, ""))),
    todo.runs,
    "cada linha é um run inteiro e válido",
  );
  assertEquals(
    todo.runs.map((r) => r.databaseId),
    [a.databaseId, b.databaseId],
  );
  assertEquals(todo.runs[0].status, "completed");
  assertEquals(todo.runs[1].status, "in_progress");
  // outra instância lê o mesmo (e o livro reabre sem erro)
  assertEquals(await abrirCopia(dir, relogio).logDoRun(a.databaseId), "ok\n");
});

Deno.test("livro v2: no disco de verdade, 300 runs × 4 KB se gravam e se leem de volta inteiros (os tempos são só para o humano ver)", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const ids = [];
  const inicio = performance.now();
  for (let i = 0; i < 300; i++) {
    const run = livro.registrar(conferir(`conferir 235a-x em loja-${i % 70}`));
    relogio.t += 1000;
    livro.concluir(run.databaseId, { conclusion: "success", log: LOG_DE_4KB });
    ids.push(run.databaseId);
  }
  console.log(
    `  disco real: 300 runs × 4 KB em ${((performance.now() - inicio) / 1000).toFixed(2)} s (histórico: o v1, 1.500 runs = 83 s)`,
  );
  assertEquals(arquivosDeLog(dir).length, 300);
  livro.encerrar();
  const relido = abrir(dir, relogio);
  for (const id of [ids[0], ids[150], ids[299]])
    assertEquals(await relido.logDoRun(id), LOG_DE_4KB);
  assertEquals(JSON.parse(lerDisco(dir)).runs.length, 300);
});

Deno.test("livro: concluir duas vezes, run desconhecido ou conclusão fora do GitHub são recusados", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  assertThrows(() =>
    livro.concluir(run.databaseId, { conclusion: "deu certo", log: "" }),
  );
  assertThrows(() => livro.concluir(run.databaseId, { conclusion: "success" }));
  livro.concluir(run.databaseId, { conclusion: "failure", log: "erro\n" });
  const antes = lerDisco(dir);
  const e = assertThrows(() =>
    livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" }),
  );
  assertEquals(e.codigo, "RUN_JA_CONCLUIDO");
  assertEquals(lerDisco(dir), antes, "a conclusão não se troca");
  assertEquals(
    assertThrows(() =>
      livro.concluir(run.databaseId + 1, { conclusion: "success", log: "" }),
    ).codigo,
    "RUN_DESCONHECIDO",
  );
  assertEquals(
    (await assertRejects(() => livro.logDoRun(46254443286))).codigo,
    "RUN_DESCONHECIDO",
  );
  const emVoo = livro.registrar(conferir());
  assertEquals(
    (await assertRejects(() => livro.logDoRun(emVoo.databaseId))).codigo,
    "RUN_EM_ANDAMENTO",
    "como o gh: run em andamento não tem log",
  );
});

Deno.test("livro: o objeto devolvido é cópia — mexer nele não muda o livro", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  run.status = "completed";
  run.conclusion = "success";
  const [lido] = await livro.listarRuns(CONFERIR);
  lido.headSha = SHA2;
  const [relido] = await livro.listarRuns(CONFERIR);
  assertEquals(relido.status, "in_progress");
  assertEquals(relido.headSha, SHA);
});

// ------------------------------------------------------------ id virtual

Deno.test("livro: id virtual é inteiro positivo seguro, acima de qualquer id do GitHub, e nunca se repete", () => {
  assertEquals(ID_BASE_DO_LIVRO, 2 ** 52);
  for (const id of IDS_DO_GITHUB)
    assertEquals(ehIdDoLivro(id), false, String(id));
  assertEquals(ehIdDoLivro(-5), false);
  assertEquals(ehIdDoLivro(`${ID_BASE_DO_LIVRO + 1}`), false, "texto não é id");
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  const ids = [];
  // vários no mesmo milissegundo, e o relógio andando para TRÁS
  for (let i = 0; i < 5; i++) ids.push(livro.registrar(conferir()).databaseId);
  relogio.t -= 3600_000;
  for (let i = 0; i < 3; i++) ids.push(livro.registrar(conferir()).databaseId);
  relogio.t = Date.parse("2099-12-31T23:59:59Z");
  ids.push(livro.registrar(conferir()).databaseId);
  for (const id of ids) {
    assert(
      Number.isSafeInteger(id) && id > 0,
      `${id}: esperarRun/diário aceitam`,
    );
    assert(ehIdDoLivro(id));
    for (const real of IDS_DO_GITHUB) assertNotEquals(id, real);
    assert(id > Math.max(...IDS_DO_GITHUB));
  }
  assertEquals(new Set(ids).size, ids.length, "nenhum repetido");
  for (let i = 1; i < ids.length; i++)
    assert(ids[i] > ids[i - 1], "crescente, mesmo com o relógio voltando");
  // a retomada (outra instância, relógio atrasado) continua acima do maior
  livro.encerrar();
  const retomado = abrir(dir, relogioEm(T0 - 86_400_000));
  const novo = retomado.registrar(conferir()).databaseId;
  assert(novo > Math.max(...ids));
});

Deno.test("livro: dois livros em milissegundos diferentes não repetem id (juntar livros de execuções distintas)", () => {
  const a = abrir(pasta(), relogioEm(T0)).registrar(conferir()).databaseId;
  const b = abrir(pasta(), relogioEm(T0 + 1)).registrar(conferir()).databaseId;
  assertNotEquals(a, b);
});

// ------------------------------------------------------------ disco

Deno.test("livro: ausente = livro vazio, e ler não cria arquivo", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  assertEquals(await livro.listarRuns(CONFERIR), []);
  assertEquals(
    await livro.listarRuns(APLICAR, {
      desde: T0 - 1000,
      ate: T0,
      emAndamento: true,
    }),
    [],
  );
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
  // pasta que ainda não existe: a primeira escrita a cria
  const funda = path.join(dir, "a", "b");
  const l2 = criarLivro({
    caminho: path.join(funda, ARQUIVO_DO_LIVRO),
    relogio: relogioEm(T0),
  });
  l2.registrar(conferir());
  assert(fsReal.existsSync(path.join(funda, ARQUIVO_DO_LIVRO)));
});

/** O índice v2 de um run em andamento (sem log). */
const SEM_LOG = { logArquivo: null, logSha256: null, logBytes: null };
/** O índice v2 do run ID_BASE_DO_LIVRO + 1 terminado com log vazio (o arquivo não é lido na abertura). */
const LOG_VAZIO = {
  logArquivo: `${PASTA_DOS_LOGS}/${ID_BASE_DO_LIVRO + 1}.log`,
  logSha256: sha256(Buffer.alloc(0)),
  logBytes: 0,
};

Deno.test("livro: corrompido ou fora do formato = erro alto LIVRO_ILEGIVEL, nunca livro vazio, e nada sobrescrito", () => {
  const casos = [
    '{"versao":2,"runs":[{"databaseId"',
    "",
    "null",
    '{"versao":3,"runs":[]}',
    '{"versao":1,"runs":[]}',
    '{"versao":2}',
    '{"versao":2,"runs":{}}',
    // T6b: o v2 tem `escritores` (sem o campo, ou torto, ou com campo a mais, não é o livro)
    '{"versao":2,"runs":[]}',
    '{"versao":2,"escritores":{},"runs":[]}',
    '{"versao":2,"escritores":null,"runs":[]}',
    '{"versao":2,"escritores":[],"runs":[],"extra":1}',
    '{"versao":1,"escritores":[],"runs":[]}',
    // id fora do espaço do livro (um id do GitHub)
    JSON.stringify({
      versao: 2,
      escritores: [],
      runs: [
        {
          databaseId: 46254443286,
          workflow: CONFERIR,
          displayTitle: "x",
          headSha: SHA,
          inputs: {},
          status: "completed",
          conclusion: "success",
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          ...LOG_VAZIO,
        },
      ],
    }),
    // headSha vazio
    JSON.stringify({
      versao: 2,
      escritores: [],
      runs: [
        {
          databaseId: ID_BASE_DO_LIVRO + 1,
          workflow: CONFERIR,
          displayTitle: "x",
          headSha: "",
          inputs: {},
          status: "in_progress",
          conclusion: "",
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          ...SEM_LOG,
        },
      ],
    }),
    // segredo gravado por fora (no índice)
    JSON.stringify({
      versao: 2,
      escritores: [],
      runs: [
        {
          databaseId: ID_BASE_DO_LIVRO + 1,
          workflow: CONFERIR,
          displayTitle: `x ${SEGREDOS.sbp}`,
          headSha: SHA,
          inputs: {},
          status: "completed",
          conclusion: "success",
          createdAt: new Date(T0).toISOString(),
          updatedAt: new Date(T0).toISOString(),
          ...LOG_VAZIO,
        },
      ],
    }),
  ];
  for (const texto of casos) {
    const dir = pasta();
    const arquivo = path.join(dir, ARQUIVO_DO_LIVRO);
    Deno.writeTextFileSync(arquivo, texto);
    const e = assertThrows(() => abrir(dir));
    assertEquals(
      e.codigo,
      "LIVRO_ILEGIVEL",
      `${texto.slice(0, 60)}: ${e.message}`,
    );
    assertEquals(Deno.readTextFileSync(arquivo), texto, "nada sobrescrito");
  }
});

Deno.test("livro: id repetido no arquivo = LIVRO_ILEGIVEL", () => {
  const dir = pasta();
  const run = {
    databaseId: ID_BASE_DO_LIVRO + 7,
    workflow: CONFERIR,
    displayTitle: "x",
    headSha: SHA,
    inputs: {},
    status: "completed",
    conclusion: "success",
    createdAt: new Date(T0).toISOString(),
    updatedAt: new Date(T0).toISOString(),
    ...LOG_VAZIO,
    logArquivo: `${PASTA_DOS_LOGS}/${ID_BASE_DO_LIVRO + 7}.log`,
  };
  // um só vale (o controle: o defeito é a repetição, não o run)
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 2, escritores: [], runs: [run] }),
  );
  abrir(dir).encerrar();
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 2, escritores: [], runs: [run, run] }),
  );
  const e = assertThrows(() => abrir(dir));
  assertEquals(e.codigo, "LIVRO_ILEGIVEL");
  assert(e.message.includes("repetido"), e.message);
});

Deno.test("livro: escrita atômica — a queda entre o temporário e o rename deixa o livro anterior inteiro (disco e memória)", async () => {
  const dir = pasta();
  let cair = null;
  const fsQueCai = {
    ...fsReal,
    renameSync: (de, para) => {
      if (cair === "rename")
        throw Object.assign(new Error("energia acabou"), { code: "EIO" });
      return fsReal.renameSync(de, para);
    },
    writeSync: (...args) => {
      if (cair === "write")
        throw Object.assign(new Error("disco cheio"), { code: "ENOSPC" });
      return fsReal.writeSync(...args);
    },
  };
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio, { fs: fsQueCai });
  const run = livro.registrar(conferir());
  const antes = lerDisco(dir);
  for (const modo of ["rename", "write"]) {
    cair = modo;
    assertThrows(
      () =>
        livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" }),
      Error,
    );
    assertThrows(() => livro.registrar(conferir("conferir y em loja-b")));
    assertEquals(lerDisco(dir), antes, `${modo}: o disco é o último inteiro`);
    JSON.parse(antes);
    const lista = await livro.listarRuns(CONFERIR);
    assertEquals(lista.length, 1, `${modo}: a memória não andou sem o disco`);
    assertEquals(lista[0].status, "in_progress");
    assertEquals(
      fsReal.readdirSync(dir).filter((n) => n.includes(".tmp-")),
      [],
      `${modo}: o temporário sai`,
    );
  }
  cair = null;
  livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  assertEquals(await livro.logDoRun(run.databaseId), "ok\n");
});

// ------------------------------------------------------------ filtros = o real

const TETO_DO_GITHUB = 1000;
const valorDe = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};
const segundo = (iso) => Math.floor(Date.parse(iso) / 1000) * 1000;

/** Dublê do GitHub (o mesmo de frota_publicar_release_janela_de_runs_test):
 * do mais novo ao mais antigo, --created inclusivo por segundo, --status,
 * nunca mais de 1000 por busca. */
function githubComFiltros(runsPorWorkflow) {
  const rodarGh = async (args) => {
    assertEquals(args.slice(0, 2), ["run", "list"]);
    const workflow = valorDe(args, "--workflow");
    const limite = Number(valorDe(args, "--limit"));
    const created = valorDe(args, "--created");
    const status = valorDe(args, "--status");
    let runs = [...(runsPorWorkflow[workflow] ?? [])].sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
        b.databaseId - a.databaseId,
    );
    if (created !== undefined) {
      const [de, ate] = created.split("..").map((s) => Date.parse(s));
      runs = runs.filter(
        (r) => segundo(r.createdAt) >= de && segundo(r.createdAt) <= ate,
      );
    }
    if (status !== undefined) runs = runs.filter((r) => r.status === status);
    return JSON.stringify(runs.slice(0, Math.min(limite, TETO_DO_GITHUB)));
  };
  return { rodarGh };
}

/** No Windows o resolverCliVercel só confere se `vercel.cmd` e o vc.js EXISTEM
 * no PATH (nunca os executa): arquivos vazios numa pasta temporária bastam. */
async function comDependenciasReais(corpo, opcoes) {
  if (Deno.build.os !== "windows")
    return await corpo(dependenciasReais(opcoes));
  const dir = Deno.makeTempDirSync();
  Deno.mkdirSync(`${dir}/node_modules/vercel/dist`, { recursive: true });
  Deno.writeTextFileSync(`${dir}/vercel.cmd`, "");
  Deno.writeTextFileSync(`${dir}/node_modules/vercel/dist/vc.js`, "");
  const antes = Deno.env.get("PATH") ?? "";
  Deno.env.set("PATH", `${dir};${antes}`);
  try {
    return await corpo(dependenciasReais(opcoes));
  } finally {
    Deno.env.set("PATH", antes);
    Deno.removeSync(dir, { recursive: true });
  }
}

/**
 * `n` runs (com o log em texto, para o gravarLivroV2), um a cada `passo` ms antes de T0 (o mais
 * novo primeiro), alternando os dois workflows; `emVoo(i)` marca os que ainda
 * não terminaram (alguns BEM antigos, para o emAndamento).
 */
function runsDoLivro(n, passo, emVoo = () => false) {
  const runs = [];
  for (let i = 0; i < n; i++) {
    const criado = T0 - 60_000 - i * passo;
    const andando = emVoo(i);
    runs.push({
      databaseId: ID_BASE_DO_LIVRO + 1 + (n - i),
      workflow: i % 5 === 0 ? APLICAR : CONFERIR,
      displayTitle: `conferir 1a-x em loja-${String(i % 70).padStart(2, "0")}`,
      headSha: i % 2 ? SHA : SHA2,
      inputs: {},
      status: andando ? "in_progress" : "completed",
      conclusion: andando ? "" : i % 7 ? "success" : "failure",
      createdAt: new Date(criado).toISOString(),
      updatedAt: new Date(criado + (andando ? 0 : 30_000)).toISOString(),
      log: andando ? null : `log ${i}\n`,
    });
  }
  return runs;
}

const daLista = (r) => ({
  databaseId: r.databaseId,
  displayTitle: r.displayTitle,
  headSha: r.headSha,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  conclusion: r.conclusion,
  status: r.status,
});

/**
 * Grava `runs` como livro v2 (índice + logs/) e compara, janela por janela,
 * o listarRuns do livro com o de dependenciasReais (dublê do gh sobre os
 * MESMOS runs). Devolve os resultados (o `v` de cada janela, ou o `codigo`
 * do erro).
 */
async function compararComOReal(runs, janelas) {
  const dir = pasta();
  gravarLivroV2(dir, runs);
  const livro = abrir(dir);
  const porWorkflow = {};
  for (const r of runs) (porWorkflow[r.workflow] ??= []).push(daLista(r));
  const gh = githubComFiltros(porWorkflow);
  const resultados = [];
  await comDependenciasReais(
    async (reais) => {
      for (const [workflow, janela] of janelas) {
        const nome = `${workflow} ${JSON.stringify(janela)}`;
        const real = await reais.listarRuns(workflow, janela).then(
          (v) => ({ v }),
          (e) => ({ codigo: e?.code, mensagem: e?.message }),
        );
        const virtual = await livro.listarRuns(workflow, janela).then(
          (v) => ({ v }),
          (e) => ({ codigo: e?.code, mensagem: e?.message }),
        );
        // o único erro esperado é o estouro da janela: qualquer outro (dublê
        // quebrado, import errado) não pode passar como "os dois falharam igual"
        if (!real.v)
          assertEquals(real.codigo, "JANELA_ESTOUROU", real.mensagem);
        assertEquals(virtual, real, nome);
        if (real.v) {
          assert(real.v.length > 0 || workflow === "outro.yml", nome);
          for (const r of virtual.v)
            assertEquals(Object.keys(r).sort(), CAMPOS_DA_LISTA, nome);
        }
        resultados.push(virtual);
      }
    },
    { rodarGh: gh.rodarGh },
  );
  return resultados;
}

const HORA = 3600_000;

Deno.test("livro: filtros = o real — menos de 1000 runs: a história inteira, na mesma ordem, em qualquer janela", async () => {
  const runs = runsDoLivro(300, 61_000, (i) => i === 3 || i === 250);
  const r = await compararComOReal(runs, [
    [CONFERIR, {}],
    [CONFERIR, { desde: T0 - HORA, ate: T0 + HORA }],
    [APLICAR, { desde: T0 - 2 * HORA, ate: T0, emAndamento: true }],
    [APLICAR, { desde: T0 + HORA, ate: T0 + 2 * HORA }],
    ["outro.yml", { desde: T0 - HORA, ate: T0 }],
  ]);
  // como o real: abaixo do teto do GitHub não há filtro — vem tudo
  assertEquals(r[0].v.length, 240);
  assertEquals(r[1].v.length, 240);
  assertEquals(r[3].v.length, 60, "janela no futuro ainda traz a história");
  assertEquals(r[4].v, []);
});

Deno.test("livro: filtros = o real — mais de 1000 runs: faixa inclusiva por segundo, emAndamento antes do desde, e o estouro sem janela", async () => {
  // 2600 runs a cada 7,5 s (~5,4 h); 2080 do conferir, 520 do aplicar;
  // em andamento: alguns recentes e alguns ANTES de qualquer desde da tabela
  const emVoo = (i) =>
    i === 2 || i === 1801 || i === 2590 || i === 2591 || i === 2593;
  const runs = runsDoLivro(2600, 7_500, emVoo);
  // um run do conferir num segundo cheio: o limite cai EXATAMENTE nele
  const doMeio = runs[1302];
  assertEquals(doMeio.workflow, CONFERIR);
  const meio = Date.parse(doMeio.createdAt);
  assertEquals(meio % 1000, 0);
  const r = await compararComOReal(runs, [
    [CONFERIR, { desde: meio, ate: T0 + HORA }],
    [CONFERIR, { desde: meio + 1, ate: T0 + HORA }],
    [CONFERIR, { desde: meio - HORA, ate: meio }],
    [CONFERIR, { desde: meio - HORA, ate: meio, emAndamento: true }],
    [APLICAR, { desde: T0 - 2 * HORA, ate: T0 + HORA }],
    [APLICAR, { desde: T0 - 2 * HORA, ate: T0 + HORA, emAndamento: true }],
    // sem janela com 1000+ runs: o real estoura (JANELA_ESTOUROU), o livro também
    [CONFERIR, {}],
    [CONFERIR, { desde: T0, ate: T0 - HORA }],
  ]);
  const ids = (k) => new Set(r[k].v.map((x) => x.databaseId));
  const antigoEmVoo = runs[2591].databaseId; // conferir, em andamento, bem antes
  const antigoTerminado = runs[2599].databaseId; // conferir, terminado, bem antes
  assertEquals(runs[2591].workflow, CONFERIR);
  assertEquals(runs[2599].workflow, CONFERIR);
  // filtro de fato: nem tudo vem
  assert(r[0].v.length < 2080, String(r[0].v.length));
  // `desde` inclusivo no segundo: o run do limite entra; um ms depois, o segundo é o mesmo
  assert(ids(0).has(doMeio.databaseId));
  assert(
    ids(1).has(doMeio.databaseId),
    "a busca é por segundo (o desde cai no segundo)",
  );
  // emAndamento traz o antigo em andamento, nunca o antigo terminado
  assertEquals(ids(2).has(antigoEmVoo), false);
  assert(ids(3).has(antigoEmVoo));
  assertEquals(ids(3).has(antigoTerminado), false);
  assertEquals(r[6].codigo, "JANELA_ESTOUROU");
  assertEquals(r[7].codigo, "JANELA_ESTOUROU");
});

// ------------------------------------------------------------ escritores (T6b)

const ESCRITOR_A = { runId: 46254443286, attempt: 1 };
const ESCRITOR_B = { runId: 46254443999, attempt: 1 };
const iso = (t) => new Date(t).toISOString();

/**
 * Um escritor do livro é um que os DOIS leitores aceitam? As regras são cópia
 * do que está nas duas pontas (conferidas em 01/12): o manifesto da T6s
 * (job/artefato.mjs, `cabecalhoValido`: chaves exatas runId/attempt/desde,
 * runId e attempt inteiros positivos seguros, desde texto não vazio) e o
 * leitor da T9 (livro-da-frota.mjs, `lerManifesto`: as mesmas chaves, runId
 * `ehIdDeRun` = inteiro positivo seguro FORA do espaço do livro, attempt
 * inteiro seguro ≥ 1, desde texto não vazio).
 */
function escritorQueOsLeitoresAceitam(e) {
  const chaves = Object.keys(e).sort().join(",") === "attempt,desde,runId";
  const t6s =
    chaves &&
    Number.isSafeInteger(e.runId) &&
    e.runId > 0 &&
    Number.isSafeInteger(e.attempt) &&
    e.attempt > 0 &&
    typeof e.desde === "string" &&
    e.desde.length > 0;
  const t9 =
    chaves &&
    Number.isSafeInteger(e.runId) &&
    e.runId > 0 &&
    !ehIdDoLivro(e.runId) &&
    Number.isSafeInteger(e.attempt) &&
    e.attempt >= 1 &&
    typeof e.desde === "string" &&
    e.desde !== "";
  return Boolean(t6s && t9);
}

Deno.test("escritores: registrarEscritor grava { runId, attempt, desde } no formato que a T6s e a T9 leem, e vai ao disco antes de voltar", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const livro = abrir(dir, relogio);
  assertEquals(livro.escritores(), [], "livro novo: nenhum escritor");
  relogio.t += 5_000;
  const a = livro.registrarEscritor(ESCRITOR_A);
  assertEquals(a, { ...ESCRITOR_A, desde: iso(T0 + 5_000) });
  assertEquals(Object.keys(a).sort(), ["attempt", "desde", "runId"]);
  assert(escritorQueOsLeitoresAceitam(a), JSON.stringify(a));
  // já no disco, antes de voltar (um livro novo, em outra pasta, lê o mesmo)
  assertEquals(JSON.parse(lerDisco(dir)).escritores, [a]);
  assertEquals(
    lerDisco(dir),
    `{"versao":2,"escritores":[{"runId":${a.runId},"attempt":1,"desde":"${a.desde}"}],"runs":[]}\n`,
    "o índice: o campo escritores entre a versão e os runs",
  );
  relogio.t += 5_000;
  const b = livro.registrarEscritor(ESCRITOR_B);
  assertEquals(livro.escritores(), [a, b], "na ordem em que entraram");
  for (const e of livro.escritores())
    assert(escritorQueOsLeitoresAceitam(e), JSON.stringify(e));
  // o que o livro devolve é cópia
  livro.escritores()[0].runId = 1;
  a.attempt = 99;
  assertEquals(livro.escritores()[0].runId, ESCRITOR_A.runId);
  assertEquals(livro.escritores()[0].attempt, 1);
  // os runs gravados depois levam os escritores junto; e a retomada os lê
  const run = livro.registrar(conferir());
  livro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  assertEquals(JSON.parse(lerDisco(dir)).escritores.length, 2);
  livro.encerrar();
  const retomado = abrir(dir, relogio);
  assertEquals(retomado.escritores(), [
    { ...ESCRITOR_A, desde: iso(T0 + 5_000) },
    { ...ESCRITOR_B, desde: iso(T0 + 10_000) },
  ]);
  assertEquals(
    (await retomado.listarRuns(CONFERIR)).length,
    1,
    "os runs continuam",
  );
});

Deno.test("escritores: registrarEscritor é idempotente — a mesma chamada de novo não duplica, não muda o desde e nem toca o disco", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const { fs, eventos } = fsQueAnota();
  const livro = abrir(dir, relogio, { fs });
  const primeiro = livro.registrarEscritor(ESCRITOR_A);
  const antes = lerDisco(dir);
  eventos.length = 0;
  relogio.t += 3_600_000; // uma hora depois
  const de_novo = livro.registrarEscritor({ ...ESCRITOR_A });
  assertEquals(de_novo, primeiro, "devolve o que já estava, com o MESMO desde");
  assertEquals(livro.escritores(), [primeiro]);
  assertEquals(lerDisco(dir), antes, "o disco não mudou");
  assertEquals(eventos, [], "nenhuma escrita (nem temporário) na repetição");
  // o mesmo run com OUTRA tentativa é outro escritor; outro run também
  const tentativa2 = livro.registrarEscritor({
    runId: ESCRITOR_A.runId,
    attempt: 2,
  });
  livro.registrarEscritor(ESCRITOR_B);
  assertEquals(
    livro.escritores().map((e) => `${e.runId}#${e.attempt}`),
    [`${ESCRITOR_A.runId}#1`, `${ESCRITOR_A.runId}#2`, `${ESCRITOR_B.runId}#1`],
  );
  // repetir o primeiro depois dos outros: continua um só e com o desde de origem
  assertEquals(livro.registrarEscritor(ESCRITOR_A), primeiro);
  assertEquals(
    livro.registrarEscritor({ runId: ESCRITOR_A.runId, attempt: 2 }),
    tentativa2,
  );
  assertEquals(livro.escritores().length, 3);
  // chamadas na mesma volta do laço de eventos
  await Promise.all(
    [1, 2, 3].map(async () =>
      livro.registrarEscritor({ runId: 46254444000, attempt: 1 }),
    ),
  );
  assertEquals(livro.escritores().length, 4);
  // e depois da retomada
  livro.encerrar();
  const retomado = abrir(dir, relogio);
  assertEquals(retomado.registrarEscritor(ESCRITOR_A), primeiro);
  assertEquals(retomado.escritores().length, 4);
});

Deno.test("escritores: entrada torta ou id do espaço do livro é recusada e NADA é gravado (nem em memória)", async () => {
  const dir = pasta();
  const livro = abrir(dir);
  const run = livro.registrar(conferir());
  const antes = lerDisco(dir);
  const tortos = {
    "sem argumento": undefined,
    null: null,
    texto: "46254443286",
    lista: [],
    "runId zero": { runId: 0, attempt: 1 },
    "runId negativo": { runId: -1, attempt: 1 },
    "runId fracionário": { runId: 1.5, attempt: 1 },
    "runId texto": { runId: "46254443286", attempt: 1 },
    "runId NaN": { runId: Number.NaN, attempt: 1 },
    "runId infinito": { runId: Number.POSITIVE_INFINITY, attempt: 1 },
    "runId acima do seguro": { runId: 2 ** 53, attempt: 1 },
    "runId ausente": { attempt: 1 },
    "attempt zero": { runId: 46254443286, attempt: 0 },
    "attempt negativo": { runId: 46254443286, attempt: -1 },
    "attempt fracionário": { runId: 46254443286, attempt: 1.5 },
    "attempt texto": { runId: 46254443286, attempt: "1" },
    "attempt ausente": { runId: 46254443286 },
    "desde de fora": { ...ESCRITOR_A, desde: "2026-01-01T00:00:00.000Z" },
    "campo a mais": { ...ESCRITOR_A, extra: 1 },
  };
  for (const [nome, entrada] of Object.entries(tortos)) {
    const e = assertThrows(
      () => livro.registrarEscritor(entrada),
      Error,
      "",
      nome,
    );
    assertEquals(e.codigo, "ESCRITOR_INVALIDO", `${nome}: ${e.message}`);
  }
  // o id do espaço do livro: o primeiro, qualquer um acima, o maior seguro e o de um run que o livro de fato guardou
  const doLivro = {
    "o primeiro id do livro": ID_BASE_DO_LIVRO,
    "o id de um run que o livro guardou": run.databaseId,
    "outro id do livro": ID_BASE_DO_LIVRO + 12345,
    "o maior inteiro seguro": Number.MAX_SAFE_INTEGER,
  };
  for (const [nome, runId] of Object.entries(doLivro)) {
    assert(ehIdDoLivro(runId), nome);
    const e = assertThrows(
      () => livro.registrarEscritor({ runId, attempt: 1 }),
      Error,
      "",
      nome,
    );
    assertEquals(e.codigo, "ESCRITOR_COM_ID_DO_LIVRO", `${nome}: ${e.message}`);
  }
  // o último id do GitHub que ainda vale: fica logo abaixo do espaço do livro
  assertEquals(
    livro.registrarEscritor({ runId: ID_BASE_DO_LIVRO - 1, attempt: 1 }).runId,
    ID_BASE_DO_LIVRO - 1,
  );
  livro.encerrar();
  // nada anterior foi gravado: só o escritor válido acima
  const lido = JSON.parse(lerDisco(dir));
  assertEquals(lido.escritores.length, 1);
  assertEquals(lido.runs.length, 1);
  assertNotEquals(lerDisco(dir), antes);
  // livro novo, nenhuma entrada boa: nem o arquivo nasce
  const dir2 = pasta();
  const vazio = abrir(dir2);
  for (const entrada of Object.values(tortos))
    assertThrows(() => vazio.registrarEscritor(entrada));
  assertEquals(vazio.escritores(), []);
  assertEquals(fsReal.existsSync(path.join(dir2, ARQUIVO_DO_LIVRO)), false);
  assertEquals((await vazio.listarRuns(CONFERIR)).length, 0);
});

Deno.test("escritores: o livro lido do disco recusa escritor torto, repetido ou com id do livro, e não sobrescreve nada", () => {
  const bom = {
    runId: 46254443286,
    attempt: 1,
    desde: iso(T0),
  };
  const runDoLivro = {
    databaseId: ID_BASE_DO_LIVRO + 7,
    workflow: CONFERIR,
    displayTitle: "x",
    headSha: SHA,
    inputs: {},
    status: "in_progress",
    conclusion: "",
    createdAt: iso(T0),
    updatedAt: iso(T0),
    ...SEM_LOG,
  };
  const com = (escritores, runs = []) =>
    JSON.stringify({ versao: 2, escritores, runs });
  // controle: o bom abre, e o livro devolve o que leu
  const dirBom = pasta();
  Deno.writeTextFileSync(path.join(dirBom, ARQUIVO_DO_LIVRO), com([bom]));
  assertEquals(abrir(dirBom).escritores(), [bom]);
  const estragos = {
    "id do espaço do livro": com([{ ...bom, runId: ID_BASE_DO_LIVRO + 5 }]),
    "id de um run que o próprio livro guardou": com(
      [{ ...bom, runId: runDoLivro.databaseId }],
      [runDoLivro],
    ),
    "o mesmo (runId, attempt) duas vezes": com([
      bom,
      { ...bom, desde: iso(T0 + 1) },
    ]),
    "campo a mais": com([{ ...bom, extra: 1 }]),
    "sem o desde": com([{ runId: bom.runId, attempt: 1 }]),
    "sem a tentativa": com([{ runId: bom.runId, desde: bom.desde }]),
    "desde vazio": com([{ ...bom, desde: "" }]),
    "desde que não é horário": com([{ ...bom, desde: "ontem" }]),
    "tentativa zero": com([{ ...bom, attempt: 0 }]),
    "runId texto": com([{ ...bom, runId: "46254443286" }]),
    "runId zero": com([{ ...bom, runId: 0 }]),
    "escritor nulo": com([null]),
    "escritor número": com([5]),
    "escritores não é lista": JSON.stringify({
      versao: 2,
      escritores: bom,
      runs: [],
    }),
    "sem o campo escritores (o índice da T6a)": JSON.stringify({
      versao: 2,
      runs: [runDoLivro],
    }),
    "v1 com escritores": JSON.stringify({
      versao: 1,
      escritores: [bom],
      runs: [],
    }),
  };
  for (const [nome, texto] of Object.entries(estragos)) {
    const dir = pasta();
    Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO), texto);
    const e = assertThrows(() => abrir(dir), Error, "", nome);
    assertEquals(e.codigo, "LIVRO_ILEGIVEL", `${nome}: ${e.message}`);
    assertEquals(lerDisco(dir), texto, `${nome}: nada sobrescrito`);
    // e a recusa não prende o caminho: o arquivo consertado abre
    Deno.writeTextFileSync(path.join(dir, ARQUIVO_DO_LIVRO), com([bom]));
    abrir(dir).encerrar();
  }
});

Deno.test("escritores: a queda ao gravar o escritor deixa o disco e a memória como estavam, e repetir vale", () => {
  const dir = pasta();
  let cair = false;
  const fs = {
    ...fsReal,
    renameSync: (de, para) => {
      if (cair)
        throw Object.assign(new Error("energia acabou"), { code: "EIO" });
      return fsReal.renameSync(de, para);
    },
  };
  const livro = abrir(dir, relogioEm(T0), { fs });
  livro.registrarEscritor(ESCRITOR_A);
  const antes = lerDisco(dir);
  cair = true;
  assertThrows(() => livro.registrarEscritor(ESCRITOR_B));
  assertEquals(lerDisco(dir), antes, "o disco é o último inteiro");
  assertEquals(livro.escritores().length, 1, "a memória não andou sem o disco");
  cair = false;
  const b = livro.registrarEscritor(ESCRITOR_B);
  assertEquals(livro.escritores().length, 2);
  assertEquals(JSON.parse(lerDisco(dir)).escritores.at(-1), b);
  assertEquals(
    fsReal.readdirSync(dir).filter((n) => n.includes(".tmp-")),
    [],
    "o temporário sai",
  );
});

// ------------------------------------------------------------ uma instância por arquivo (T6b)

Deno.test("livro em uso: a 2ª instância no mesmo caminho lança LIVRO_EM_USO (qualquer grafia do caminho), e a 1ª segue inteira", async () => {
  const dir = pasta();
  const caminho = path.join(dir, ARQUIVO_DO_LIVRO);
  const primeiro = criarLivro({ caminho, relogio: relogioEm(T0) });
  const grafias = [
    caminho,
    `${dir}${path.sep}.${path.sep}${ARQUIVO_DO_LIVRO}`,
    `${dir}${path.sep}sub${path.sep}..${path.sep}${ARQUIVO_DO_LIVRO}`,
  ];
  // no Windows o disco não distingue maiúscula de minúscula; no resto, sim
  if (path.sep === "\\") grafias.push(caminho.toUpperCase());
  for (const g of grafias) {
    const e = assertThrows(
      () => criarLivro({ caminho: g, relogio: relogioEm(T0) }),
      Error,
      "",
      g,
    );
    assertEquals(e.codigo, "LIVRO_EM_USO", `${g}: ${e.message}`);
  }
  // a tentativa recusada não escreveu nada, e a 1ª instância continua a dona
  assertEquals(fsReal.existsSync(caminho), false);
  const run = primeiro.registrar(conferir());
  primeiro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  assertEquals(await primeiro.logDoRun(run.databaseId), "ok\n");
  // outro caminho é outro livro
  const outro = abrir(pasta());
  outro.registrar(conferir());
  // um livro com `fs` de teste no mesmo caminho também esbarra (a trava é do caminho)
  assertEquals(
    assertThrows(() =>
      criarLivro({ caminho, relogio: relogioEm(T0), fs: fsSemEfeito().fs }),
    ).codigo,
    "LIVRO_EM_USO",
  );
});

Deno.test("livro em uso: a abertura que falha (livro ilegível ou argumento torto) não prende o caminho", () => {
  const dir = pasta();
  const caminho = path.join(dir, ARQUIVO_DO_LIVRO);
  Deno.writeTextFileSync(
    caminho,
    '{"versao":2,"escritores":[],"runs":[{"databaseId"',
  );
  const e = assertThrows(() => criarLivro({ caminho, relogio: relogioEm(T0) }));
  assertEquals(e.codigo, "LIVRO_ILEGIVEL");
  // quem conserta o arquivo abre de novo, sem esbarrar em LIVRO_EM_USO
  Deno.writeTextFileSync(caminho, '{"versao":2,"escritores":[],"runs":[]}\n');
  assertThrows(() => criarLivro({ caminho, relogio: {} }), Error, "relógio");
  const livro = criarLivro({ caminho, relogio: relogioEm(T0) });
  livro.registrar(conferir());
  livro.encerrar();
});

Deno.test("livro em uso: encerrar() libera o caminho (a reabertura vê tudo), é idempotente e nunca solta o caminho de OUTRA instância", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const a = abrir(dir, relogio);
  const run = a.registrar(conferir());
  a.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  a.registrarEscritor(ESCRITOR_A);
  assertEquals(assertThrows(() => abrir(dir, relogio)).codigo, "LIVRO_EM_USO");
  a.encerrar();
  const b = abrir(dir, relogio); // reabre depois de fechar
  assertEquals(await b.logDoRun(run.databaseId), "ok\n");
  assertEquals(b.escritores().length, 1);
  assertEquals((await b.listarRuns(CONFERIR)).length, 1);
  b.registrar(conferir()); // a nova dona escreve
  // a 1ª, já encerrada, encerra de novo: não é erro e NÃO solta o caminho da 2ª
  a.encerrar();
  a.encerrar();
  assertEquals(assertThrows(() => abrir(dir, relogio)).codigo, "LIVRO_EM_USO");
  b.encerrar();
  b.encerrar();
  abrir(dir, relogio).encerrar();
});

Deno.test("livro em uso: instância encerrada não escreve mais (registrar, concluir, registrarEscritor), mas ainda lê; o disco da nova dona não é tocado", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  const velho = abrir(dir, relogio);
  const run = velho.registrar(conferir());
  const emVoo = velho.registrar(conferir("conferir y em loja-b"));
  velho.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  velho.encerrar();
  const novo = abrir(dir, relogio);
  const antes = lerDisco(dir);
  for (const escrever of [
    () => velho.registrar(conferir()),
    () =>
      velho.concluir(emVoo.databaseId, { conclusion: "failure", log: "x\n" }),
    () => velho.registrarEscritor(ESCRITOR_A),
  ]) {
    const e = assertThrows(escrever);
    assertEquals(e.codigo, "LIVRO_ENCERRADO", e.message);
  }
  assertEquals(lerDisco(dir), antes, "nada foi escrito pela encerrada");
  assertEquals(novo.escritores(), []);
  assertEquals((await novo.listarRuns(CONFERIR)).length, 2);
  // ler continua valendo (a memória até o encerramento; nada que escreva)
  assertEquals(await velho.logDoRun(run.databaseId), "ok\n");
  assertEquals((await velho.listarRuns(CONFERIR)).length, 2);
  assertEquals(velho.escritores(), []);
});

// ------------- caça de mutantes (2ª rodada, 02/12): o livro que não se lê

/** Um fs de verdade, menos a leitura de `alvo`, que falha com `code`; e o rastro de tudo que escreveria. */
function fsQueNaoLe(code) {
  const escritas = [];
  const espiar =
    (nome) =>
    (...args) => {
      escritas.push(nome);
      return fsReal[nome](...args);
    };
  const fs = {
    ...fsReal,
    readFileSync: (p, ...resto) => {
      if (String(p).endsWith(ARQUIVO_DO_LIVRO))
        throw Object.assign(new Error(`${code}: ${p}`), { code });
      return fsReal.readFileSync(p, ...resto);
    },
    openSync: espiar("openSync"),
    mkdirSync: espiar("mkdirSync"),
    writeSync: espiar("writeSync"),
    renameSync: espiar("renameSync"),
    unlinkSync: espiar("unlinkSync"),
  };
  return { fs, escritas };
}

Deno.test("livro: arquivo que existe mas NÃO se lê (EACCES, EIO, EMFILE, EPERM) PARA com o erro — nunca vira livro vazio, nada é gravado, e o caminho não fica preso", async () => {
  const dir = pasta();
  const primeiro = abrir(dir);
  const run = primeiro.registrar(conferir());
  primeiro.concluir(run.databaseId, { conclusion: "success", log: "ok\n" });
  primeiro.encerrar();
  const antes = lerDisco(dir);
  for (const code of ["EACCES", "EIO", "EMFILE", "EPERM"]) {
    const { fs, escritas } = fsQueNaoLe(code);
    const e = assertThrows(() => abrir(dir, relogioEm(T0), { fs }));
    assertEquals(e.code, code, "o erro de leitura sobe como ele é");
    assertEquals(escritas, [], `${code}: nada foi aberto para escrita`);
    assertEquals(lerDisco(dir), antes, `${code}: o livro.json não mudou`);
    assertEquals(arquivosDeLog(dir), [`${run.databaseId}.log`]);
  }
  // o caminho não ficou preso pelas aberturas que falharam, e o livro segue inteiro
  const depois = abrir(dir);
  const [lido] = await depois.listarRuns(CONFERIR);
  assertEquals(lido.databaseId, run.databaseId);
  assertEquals(lido.conclusion, "success");
  assertEquals(await depois.logDoRun(run.databaseId), "ok\n");
});

Deno.test("livro: só 'o arquivo não existe' (ENOENT) é livro vazio — o controle do teste acima, com o mesmo fs falso", async () => {
  const dir = pasta();
  const { fs, escritas } = fsQueNaoLe("ENOENT");
  const livro = abrir(dir, relogioEm(T0), { fs });
  assertEquals(await livro.listarRuns(CONFERIR), []);
  assertEquals(escritas, [], "ler não escreve");
  assertEquals(fsReal.existsSync(path.join(dir, ARQUIVO_DO_LIVRO)), false);
});

// ------------- caça de mutantes: a faixa por segundo, escrita parcial e o índice lido

Deno.test("livro: run criado no MEIO do segundo (…:00.500) entra na faixa que acaba no segundo cheio (…:00) — o gh trunca ao segundo, o livro também", async () => {
  // 1.500 runs a cada 7,5 s: com 1.000+ do workflow a busca usa a faixa
  // `created=<de>..<ate>`; os de índice ímpar nascem em …:00.500
  const runs = runsDoLivro(1500, 7_500);
  const naBorda = runs[1];
  assertEquals(naBorda.workflow, CONFERIR);
  const criadoEm = Date.parse(naBorda.createdAt);
  assertEquals(criadoEm % 1000, 500, "nasceu no meio do segundo");
  const ate = criadoEm - 500; // o segundo cheio em que ele nasceu
  const r = await compararComOReal(runs, [
    [CONFERIR, { desde: ate - HORA, ate }],
  ]);
  assert(
    r[0].v.some((x) => x.databaseId === naBorda.databaseId),
    "o run de …:00.500 sai na lista do portão (como no gh)",
  );
});

Deno.test("livro: escrita parcial (writeSync grava poucos bytes por vez) continua até gravar TUDO — o índice e o log saem inteiros", async () => {
  const dir = pasta();
  let chamadas = 0;
  const fs = {
    ...fsReal,
    writeSync: (fd, buf, desde, tamanho) => {
      chamadas += 1;
      return fsReal.writeSync(fd, buf, desde, Math.min(tamanho, 7));
    },
  };
  const livro = abrir(dir, relogioEm(T0), { fs });
  const run = livro.registrar(conferir());
  const log = `${"linha de log\n".repeat(40)}VEREDITO: ok\n`;
  livro.concluir(run.databaseId, { conclusion: "success", log });
  assert(chamadas > 50, `muitas escritas curtas (${chamadas})`);
  // lido por OUTRO livro (fs de verdade, cópia da pasta): índice e log inteiros
  const outro = abrirCopia(dir);
  const [lido] = await outro.listarRuns(CONFERIR);
  assertEquals(lido.conclusion, "success");
  assertEquals(await outro.logDoRun(run.databaseId), log);
  assertEquals(
    fsReal.readFileSync(caminhoDoLog(dir, run.databaseId), "utf8"),
    log,
  );
});

Deno.test("livro v2: o índice lido valida cada campo — conclusão fora da lista, em andamento com UM dos campos do log, e log de exatamente 1 MiB vale", async () => {
  const base = (log = "ok\n") => {
    const dir = pasta();
    const livro = abrir(dir);
    const andando = livro.registrar(conferir("em andamento"));
    const feito = livro.registrar(conferir("terminado"));
    livro.concluir(feito.databaseId, { conclusion: "success", log });
    livro.encerrar();
    const disco = JSON.parse(lerDisco(dir));
    return {
      dir,
      disco,
      emAndamento: disco.runs.find((r) => r.databaseId === andando.databaseId),
      terminado: disco.runs.find((r) => r.databaseId === feito.databaseId),
    };
  };
  const estragos = {
    "terminado com conclusão inventada": (r) =>
      (r.terminado.conclusion = "banana"),
    "terminado com conclusão vazia": (r) => (r.terminado.conclusion = ""),
    "em andamento só com logBytes": (r) => (r.emAndamento.logBytes = 3),
    "em andamento só com logSha256": (r) =>
      (r.emAndamento.logSha256 = r.terminado.logSha256),
    "em andamento só com logArquivo": (r) =>
      (r.emAndamento.logArquivo = r.terminado.logArquivo),
    "em andamento já com conclusão": (r) =>
      (r.emAndamento.conclusion = "success"),
  };
  for (const [nome, estragar] of Object.entries(estragos)) {
    const b = base();
    estragar(b);
    const texto = JSON.stringify(b.disco);
    Deno.writeTextFileSync(path.join(b.dir, ARQUIVO_DO_LIVRO), texto);
    const e = assertThrows(() => abrir(b.dir));
    assertEquals(e.codigo, "LIVRO_ILEGIVEL", `${nome}: ${e.message}`);
    assertEquals(lerDisco(b.dir), texto, `${nome}: nada sobrescrito`);
  }
  // o teto é INCLUSIVO também na leitura: um log de exatamente 1 MiB reabre e se lê
  const cheio = "x".repeat(LIMITE_DO_LOG);
  const b = base(cheio);
  assertEquals(b.terminado.logBytes, LIMITE_DO_LOG);
  const reaberto = abrirCopia(b.dir);
  assertEquals(await reaberto.logDoRun(b.terminado.databaseId), cheio);
});
