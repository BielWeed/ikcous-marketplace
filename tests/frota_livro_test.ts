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
 *    o desempenho é guardado por contagem e por CPU, nunca por relógio de parede.
 *
 * O DESEMPENHO (revisão Opus de 01/12, que SUBSTITUIU o critério da spec e o
 * da hub): a spec dizia "1.500 runs × 4 KB em menos de 8 s", e depois "até
 * 2,0 × o piso de fsync do disco". Os dois medem o DISCO, não o código: o fsync
 * fixo do Windows (~3,4 ms) esconde o termo quadrático (nenhum mutante
 * quadrático morria) e, no ubuntu do CI, com fsync barato, mandam os bytes e a
 * CPU e o teto de relógio podia dar vermelho falso com o código certo. Por
 * isso o teste NÃO tem teto de tempo de parede; só imprime as medidas. Quem
 * guarda são:
 *   (1) contagens determinísticas, com um fs sem efeito (só registra open,
 *       write, fsync e rename): cada escrita do índice tem bytes = o índice
 *       inteiro e no máximo ~600 B por run (pega o "log dentro do índice");
 *       por run, exatamente 3 fsync e 1 arquivo de log de 4.096 B;
 *   (2) UMA razão de CPU calibrada na mesma execução: o livro (1.500 runs,
 *       sem disco) gasta no máximo 2,5 × a CPU de JSON.stringify(índice final)
 *       repetido 1.500 vezes (pega a varredura e a reserialização do livro
 *       inteiro a cada escrita). O teto saiu dos números MEDIDOS: o livro
 *       aprovado reconstrói e codifica o índice inteiro a cada escrita (join
 *       ~0,4 s + utf-8 ~0,5 s), e isso já custa tanto quanto a referência, então
 *       a razão dele é 1,2–1,7 (a estimativa de 0,36 não se confirmou e o teto
 *       de 0,6 reprovava o código certo). Os mutantes quadráticos dão 3,3 (só a
 *       varredura global no registrar), 6,0 e 8,1; 2,5 fica entre os dois lados.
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
    JSON.stringify({ versao: 2, runs: indice }),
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
  // outra instância lê o mesmo do disco (a retomada)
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
  assertEquals(await abrir(dir, relogio).logDoRun(run.databaseId), log);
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
  const [relido] = await abrir(dir).listarRuns(CONFERIR);
  assertEquals(relido.status, "in_progress");
  cairNoIndice = false;
  livro.concluir(run.databaseId, { conclusion: "failure", log: "dois\n" });
  assertEquals(await livro.logDoRun(run.databaseId), "dois\n");
  assertEquals(await abrir(dir).logDoRun(run.databaseId), "dois\n");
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
    for (const l of [livro, abrir(dir)]) {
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

/** `n` × (registrar + concluir com 4 KB) num livro com o fs dado: o tempo em ms. */
function rodarLivroCom(
  fs,
  n,
  caminho = path.join("livro-virtual", ARQUIVO_DO_LIVRO),
) {
  const relogio = relogioEm(T0);
  const livro = criarLivro({ caminho, relogio, fs });
  const inicio = performance.now();
  for (let i = 0; i < n; i++) {
    const run = livro.registrar(conferir(`conferir 235a-x em loja-${i % 70}`));
    relogio.t += 1000;
    livro.concluir(run.databaseId, { conclusion: "success", log: LOG_DE_4KB });
  }
  return performance.now() - inicio;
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

Deno.test("livro v2: CPU do livro (sem disco) ≤ 2,5 × a de JSON.stringify(índice final) × 1.500, calibrada na mesma execução", () => {
  const N = 1500;
  // o índice final: o que a última escrita gravaria
  let texto = "";
  const gravado = fsSemEfeito({
    capturar: true,
    aoPublicar: (p) => {
      if (p.tipo === "indice") texto = p.texto;
    },
  });
  rodarLivroCom(gravado.fs, N);
  const indiceFinal = JSON.parse(texto);
  assertEquals(indiceFinal.runs.length, N);

  const sem = () => fsSemEfeito().fs;
  rodarLivroCom(sem(), 300); // aquece o JIT
  // o mínimo de 3 repetições dos DOIS lados (o melhor caso de cada um): o
  // ruído da máquina entra igual no livro e na referência
  const livro = Math.min(
    rodarLivroCom(sem(), N),
    rodarLivroCom(sem(), N),
    rodarLivroCom(sem(), N),
  );
  // a referência: reserializar o índice final a cada uma das 1.500 escritas
  const referencia = () => {
    const inicio = performance.now();
    for (let i = 0; i < N; i++) JSON.stringify(indiceFinal);
    return performance.now() - inicio;
  };
  referencia(); // aquece
  const ref = Math.min(referencia(), referencia(), referencia());
  const razao = livro / ref;
  console.log(
    `  CPU sem disco: livro=${(livro / 1000).toFixed(2)} s  referência(JSON.stringify × ${N})=${(ref / 1000).toFixed(2)} s  razão=${razao.toFixed(2)} (teto 2,5)`,
  );
  assert(
    razao <= 2.5,
    `o livro gastou ${(livro / 1000).toFixed(2)} s de CPU, ${razao.toFixed(2)} × os ${(ref / 1000).toFixed(2)} s de reserializar o índice final ${N} vezes (teto 2,5): reserializa ou varre o livro inteiro a cada escrita?`,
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
  assertEquals(linhas[0], '{"versao":2,"runs":[');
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
  assertEquals(await abrir(dir, relogio).logDoRun(a.databaseId), "ok\n");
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
    // id fora do espaço do livro (um id do GitHub)
    JSON.stringify({
      versao: 2,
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
    JSON.stringify({ versao: 2, runs: [run] }),
  );
  abrir(dir);
  Deno.writeTextFileSync(
    path.join(dir, ARQUIVO_DO_LIVRO),
    JSON.stringify({ versao: 2, runs: [run, run] }),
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
