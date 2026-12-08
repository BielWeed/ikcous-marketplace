/* eslint-disable security/detect-non-literal-fs-filename -- a pasta vem do job (T6v-3) e cada caminho é <pasta>/<nome lido do readdir> que já passou pela lista branca; link simbólico é recusado antes de abrir (e o open usa O_NOFOLLOW onde existe), então nada fora da pasta é lido. */
/**
 * artefato.mjs — o manifesto do artefato que o job da frota sobe no fim
 * (01/12/2026, SPEC-T6-FROTA-NO-JOB-01-12, §1.2 e invariante 10, tarefa T6s).
 *
 * POR QUE EXISTE: o próximo run da mesma versão restaura o diário, o livro e
 * os logs deste (T6j). O que ele restaura decide o que já foi aplicado em
 * cada loja; então o artefato só pode levar os nomes que a restauração
 * conhece, e cada arquivo leva o sha256 e os bytes, para a restauração
 * recusar o que não bate.
 *
 * A LISTA BRANCA (ehNomeDoArtefato, a mesma régua que a restauração reusa):
 *   diario.json            (ARQUIVO_DO_DIARIO do diario.mjs)
 *   livro.json             (ARQUIVO_DO_LIVRO do livro.mjs, importado)
 *   logs/<id>.log          id = inteiro seguro sem zero à esquerda (o id
 *                          virtual do livro, D1)
 * O manifesto.json é o próprio manifesto: pode existir (rodar de novo o
 * sobrescreve) e nunca se lista. trava.json NUNCA entra.
 *
 * FALHA FECHADA (erro com codigo ARTEFATO_RECUSADO; nada é gravado):
 *  - qualquer outro nome na pasta ou em logs/ (resumo, passos/, sobra de
 *    temporário, trava.json) — nunca "ignora e segue";
 *  - subpasta fora de logs/, pasta dentro de logs/, entrada que não é arquivo
 *    comum (ou logs/ que não é pasta);
 *  - link simbólico ou junção em qualquer ponto, inclusive a própria pasta;
 *  - arquivo que não se lê;
 *  - cabeçalho fora do formato ({ sha, runId, attempt: 1, escritores }), ou
 *    com chave a mais.
 *
 * O QUE ELE NÃO FAZ: não varre segredo (varredura.mjs, T6t, num passo
 * próprio) e não exige que diário e livro existam (quem decide se o artefato
 * serve para restaurar é a T6j). Chamar só DEPOIS que nada mais escreve na
 * pasta (o transporte encerrado e a trava do diário solta): o hash é do
 * instante da leitura.
 *
 * ESCRITA: o JSON inteiro num temporário (criado exclusivo, com fsync) e um
 * rename o põe no lugar; a falha no meio não deixa sobra. Rodar duas vezes
 * sobre a mesma pasta dá o mesmo manifesto.
 *
 * LEITURA (T6j, `lerManifesto`): é o ÚNICO leitor do manifesto. A restauração
 * do job (restauracao.mjs) e o release (livro-da-frota.mjs, T9) o usam; os
 * dois conferem o resto (nomes e hashes da pasta) por conta própria.
 */

import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import path from "node:path";
import { ARQUIVO_DA_TRAVA, ARQUIVO_DO_DIARIO } from "../diario.mjs";
import { ARQUIVO_DO_LIVRO, PASTA_DOS_LOGS, ehIdDoLivro } from "../livro.mjs";

export { ARQUIVO_DO_LIVRO, PASTA_DOS_LOGS };
export const VERSAO_DO_MANIFESTO = 1;
export const ARQUIVO_DO_MANIFESTO = "manifesto.json";
/**
 * Quantos escritores um manifesto pode ter para ser LIDO (a restauração e a
 * T9 usam o mesmo teto). O gravador (gravarManifesto) não tem teto: um
 * manifesto com mais que isto é gravado e depois recusado na leitura.
 */
export const ESCRITORES_MAXIMOS = 50;
/** O artefato do run acima disto (bytes, o `size_in_bytes` do GitHub) não se baixa: a restauração e a T9 recusam. */
export const TAMANHO_MAXIMO_DO_ARTEFATO = 256 * 1024 * 1024;
/** Um manifesto maior que isto (bytes) não se lê: 1.500 logs ficam em ~150 KiB. */
const TETO_DO_MANIFESTO = 8 * 1024 * 1024;

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_HEX64 = /^[0-9a-f]{64}$/;
const RE_LOG = /^([1-9][0-9]*)\.log$/;
const NA_RAIZ = new Set([ARQUIVO_DO_DIARIO, ARQUIVO_DO_LIVRO]);
const CHAVES_DO_CABECALHO = ["sha", "runId", "attempt", "escritores"];
const CHAVES_DO_ESCRITOR = ["runId", "attempt", "desde"];
const CHAVES_DO_MANIFESTO = [
  "versao",
  "sha",
  "runId",
  "attempt",
  "escritores",
  "arquivos",
];
const CHAVES_DO_ARQUIVO = ["sha256", "bytes"];

/** Erro com `codigo` ARTEFATO_RECUSADO. */
function recusa(mensagem) {
  return Object.assign(new Error(`artefato: ${mensagem}`), {
    codigo: "ARTEFATO_RECUSADO",
  });
}

/** O nome para a mensagem: entre aspas e curto. */
const citar = (nome) => JSON.stringify(String(nome).slice(0, 120));

const inteiroPositivo = (v) => Number.isSafeInteger(v) && v > 0;
/** Id de run do GitHub: inteiro positivo seguro e FORA do espaço de ids do livro. */
const idDeRun = (v) => inteiroPositivo(v) && !ehIdDoLivro(v);

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const mesmasChaves = (obj, chaves) => {
  const k = Object.keys(obj);
  return (
    k.length === chaves.length && chaves.every((c) => Object.hasOwn(obj, c))
  );
};

/** O nome de um log (só o que vem depois de "logs/") é <id>.log com id seguro? */
function ehNomeDeLog(nome) {
  const m = RE_LOG.exec(nome);
  return m !== null && Number.isSafeInteger(Number(m[1]));
}

/**
 * O nome relativo (com "/") pode estar no artefato? Só os da lista branca:
 * nada de "..", ".", absoluto, barra invertida, segmento vazio, trava.json
 * nem o próprio manifesto.
 * @param {unknown} nome
 * @returns {boolean}
 */
export function ehNomeDoArtefato(nome) {
  if (typeof nome !== "string") return false;
  if (NA_RAIZ.has(nome)) return true;
  const partes = nome.split("/");
  return (
    partes.length === 2 &&
    partes[0] === PASTA_DOS_LOGS &&
    ehNomeDeLog(partes[1])
  );
}

/** Confere o cabeçalho e devolve uma cópia só com as chaves conhecidas. */
function cabecalhoValido(cabecalho) {
  if (!ehObjeto(cabecalho)) throw recusa("o cabeçalho do manifesto não veio");
  if (!mesmasChaves(cabecalho, CHAVES_DO_CABECALHO))
    throw recusa(
      `o cabeçalho tem de ter exatamente ${CHAVES_DO_CABECALHO.join(", ")}`,
    );
  const { sha, runId, attempt, escritores } = cabecalho;
  if (typeof sha !== "string" || !RE_SHA.test(sha))
    throw recusa("sha precisa ter 40 hex minúsculos");
  if (!inteiroPositivo(runId))
    throw recusa("runId precisa ser inteiro positivo");
  // D7: tentativa maior que 1 é recusada na entrada; nunca chega a subir
  if (attempt !== 1) throw recusa("attempt precisa ser 1 (D7)");
  if (!Array.isArray(escritores))
    throw recusa("escritores precisa ser uma lista");
  const copia = escritores.map((e, i) => {
    if (
      !ehObjeto(e) ||
      !mesmasChaves(e, CHAVES_DO_ESCRITOR) ||
      !inteiroPositivo(e.runId) ||
      !inteiroPositivo(e.attempt) ||
      typeof e.desde !== "string" ||
      e.desde.length === 0
    )
      throw recusa(`escritor ${i} fora do formato { runId, attempt, desde }`);
    return { runId: e.runId, attempt: e.attempt, desde: e.desde };
  });
  return { sha, runId, attempt, escritores: copia };
}

/** lstat que vira recusa. */
function info(caminho, rel) {
  try {
    return fsNode.lstatSync(caminho);
  } catch (e) {
    throw recusa(`${citar(rel)} não se lê (${e?.code ?? "erro"})`);
  }
}

/** readdir ordenado que vira recusa. */
function listar(caminho, rel) {
  try {
    return fsNode.readdirSync(caminho).sort();
  } catch (e) {
    throw recusa(`${citar(rel)} não se lê (${e?.code ?? "erro"})`);
  }
}

/** Recusa link e o que não é arquivo comum. */
function exigirArquivo(st, rel) {
  if (st.isSymbolicLink())
    throw recusa(`${citar(rel)} é um link simbólico — não seguimos`);
  if (!st.isFile()) throw recusa(`${citar(rel)} não é arquivo comum`);
}

/**
 * Lê um arquivo sem seguir link (O_NOFOLLOW onde existe; o lstat de antes
 * cobre o Windows) e devolve os bytes do MESMO descritor. `bytesEsperados`
 * (opcional): o tamanho que o manifesto diz; diferente = recusa ANTES de ler,
 * para um arquivo trocado por um enorme não ser carregado.
 * @param {string} caminho
 * @param {string} rel o nome relativo, só para a mensagem
 * @param {number} [bytesEsperados]
 * @returns {Buffer}
 */
export function lerBytesDoArtefato(caminho, rel, bytesEsperados) {
  const semSeguir = fsNode.constants.O_NOFOLLOW ?? 0;
  let fd;
  try {
    fd = fsNode.openSync(caminho, fsNode.constants.O_RDONLY | semSeguir);
  } catch (e) {
    throw recusa(`${citar(rel)} não se lê (${e?.code ?? "erro"})`);
  }
  try {
    const st = fsNode.fstatSync(fd);
    if (!st.isFile()) throw recusa(`${citar(rel)} não é arquivo comum`);
    if (bytesEsperados !== undefined && st.size !== bytesEsperados)
      throw recusa(`${citar(rel)} não tem o tamanho que o manifesto diz`);
    return fsNode.readFileSync(fd);
  } catch (e) {
    if (e?.codigo === "ARTEFATO_RECUSADO") throw e;
    throw recusa(`${citar(rel)} não se lê (${e?.code ?? "erro"})`);
  } finally {
    fsNode.closeSync(fd);
  }
}

/** { sha256, bytes } do conteúdo lido (sem seguir link). */
function resumoDoArquivo(caminho, rel) {
  const conteudo = lerBytesDoArtefato(caminho, rel);
  return {
    sha256: createHash("sha256").update(conteudo).digest("hex"),
    bytes: conteudo.length,
  };
}

/**
 * Os nomes relativos da lista branca que existem na pasta, em ordem (o
 * manifesto.json não conta). Qualquer outro nome, link, pasta fora de logs/ ou
 * a trava = erro ARTEFATO_RECUSADO: nunca "ignora e segue". É a mesma conferência
 * do gravador, e a restauração a reusa na pasta baixada.
 * @param {string} pasta
 * @returns {string[]}
 */
export function nomesDaPasta(pasta) {
  const raiz = info(pasta, ".");
  if (raiz.isSymbolicLink())
    throw recusa("a pasta do artefato é um link simbólico — não seguimos");
  if (!raiz.isDirectory())
    throw recusa("o caminho do artefato não é uma pasta");

  const nomes = [];
  for (const nome of listar(pasta, ".")) {
    const st = info(path.join(pasta, nome), nome);
    if (nome === ARQUIVO_DO_MANIFESTO) {
      // o manifesto de uma chamada anterior: será sobrescrito, nunca listado
      exigirArquivo(st, nome);
      continue;
    }
    if (nome === ARQUIVO_DA_TRAVA)
      throw recusa(
        `${citar(nome)} na pasta: a trava nunca entra no artefato (soltar a trava do diário antes do manifesto)`,
      );
    if (NA_RAIZ.has(nome)) {
      exigirArquivo(st, nome);
      nomes.push(nome);
      continue;
    }
    if (nome === PASTA_DOS_LOGS) {
      if (st.isSymbolicLink())
        throw recusa(`${citar(nome)} é um link simbólico — não seguimos`);
      if (!st.isDirectory()) throw recusa(`${citar(nome)} não é uma pasta`);
      for (const log of listar(path.join(pasta, nome), nome)) {
        const rel = `${PASTA_DOS_LOGS}/${log}`;
        const stLog = info(path.join(pasta, PASTA_DOS_LOGS, log), rel);
        if (stLog.isSymbolicLink())
          throw recusa(`${citar(rel)} é um link simbólico — não seguimos`);
        if (stLog.isDirectory())
          throw recusa(
            `${citar(rel)}: pasta dentro de logs/ não entra no artefato`,
          );
        if (!ehNomeDoArtefato(rel))
          throw recusa(
            `${citar(rel)} fora da lista branca (logs/<id>.log): arquivo estranho no artefato`,
          );
        exigirArquivo(stLog, rel);
        nomes.push(rel);
      }
      continue;
    }
    if (st.isDirectory())
      throw recusa(
        `${citar(nome)}: subpasta fora de logs/ não entra no artefato`,
      );
    throw recusa(
      `${citar(nome)} fora da lista branca (diario.json, livro.json, logs/<id>.log): arquivo estranho no artefato`,
    );
  }
  return nomes;
}

/** Grava `texto` em `destino` de uma vez: temporário exclusivo com fsync + rename. */
function gravarInteiro(destino, texto) {
  const temporario = `${destino}.tmp-${process.pid}`;
  try {
    const fd = fsNode.openSync(temporario, "wx");
    try {
      fsNode.writeSync(fd, texto);
      fsNode.fsyncSync(fd);
    } finally {
      fsNode.closeSync(fd);
    }
    fsNode.renameSync(temporario, destino);
  } catch (e) {
    try {
      fsNode.unlinkSync(temporario);
    } catch {
      /* já não existe */
    }
    throw recusa(`o manifesto não foi gravado (${e?.code ?? "erro"})`);
  }
}

/**
 * Confere a pasta do artefato contra a lista branca e grava manifesto.json
 * nela: { versao, sha, runId, attempt, escritores, arquivos: { nome: {
 * sha256, bytes } } }, com os nomes em ordem.
 * @param {string} pasta
 * @param {{ sha: string, runId: number, attempt: 1,
 *   escritores: { runId: number, attempt: number, desde: string }[] }} cabecalho
 * @returns o manifesto gravado
 */
export function gravarManifesto(pasta, cabecalho) {
  const cab = cabecalhoValido(cabecalho);
  const arquivos = new Map();
  for (const rel of nomesDaPasta(pasta))
    arquivos.set(
      rel,
      resumoDoArquivo(path.join(pasta, ...rel.split("/")), rel),
    );
  const manifesto = {
    versao: VERSAO_DO_MANIFESTO,
    ...cab,
    arquivos: Object.fromEntries(arquivos),
  };
  gravarInteiro(
    path.join(pasta, ARQUIVO_DO_MANIFESTO),
    `${JSON.stringify(manifesto, null, 2)}\n`,
  );
  return manifesto;
}

// ------------------------------------------------------------------ leitura

/** Erro de leitura do manifesto, com `codigo` MANIFESTO_ILEGIVEL ou MANIFESTO_NAO_BATE. */
function manifestoRecusado(codigo, mensagem) {
  return Object.assign(new Error(`manifesto: ${mensagem}`), { codigo });
}
const ilegivel = (m) => manifestoRecusado("MANIFESTO_ILEGIVEL", m);

/** Lê o texto do manifesto sem seguir link e sem passar do teto. */
function textoDoManifesto(caminho) {
  let st;
  try {
    st = fsNode.lstatSync(caminho);
  } catch (e) {
    throw ilegivel(`não se lê (${e?.code ?? "erro"})`);
  }
  if (st.isSymbolicLink()) throw ilegivel("é um link simbólico — não seguimos");
  if (!st.isFile()) throw ilegivel("não é arquivo comum");
  if (st.size > TETO_DO_MANIFESTO) throw ilegivel("grande demais para ler");
  try {
    return lerBytesDoArtefato(caminho, ARQUIVO_DO_MANIFESTO).toString("utf8");
  } catch (e) {
    throw ilegivel(String(e?.message ?? "não se lê").slice(0, 160));
  }
}

/**
 * O ÚNICO leitor do manifesto.json: lê `caminho`, confere a FORMA (qualquer
 * defeito = MANIFESTO_ILEGIVEL) e depois o que ele diz (outro commit ou outro
 * run = MANIFESTO_NAO_BATE). Devolve o manifesto como está no arquivo:
 * { versao: 1, sha, runId, attempt: 1, escritores: [{ runId, attempt: 1,
 *   desde }], arquivos: { nome: { sha256, bytes } } }.
 *
 * O que ele exige além do que o gravador exige: escritor com attempt 1 (uma
 * tentativa 2 nunca escreve: o job a recusa na entrada, D7), runId de run do
 * GitHub (fora do espaço do livro), escritor sem repetição, no máximo
 * ESCRITORES_MAXIMOS, nomes de `arquivos` só da lista branca e sha256/bytes
 * em cada um. NÃO confere a pasta (nomes e hashes dos arquivos): quem baixa
 * faz isso com o que este devolve.
 * @param {string} caminho o manifesto.json
 * @param {{ sha: string, runId: number }} esperado o commit e o run de onde o
 *   artefato deve ter vindo (obrigatório: o leitor não confere proveniência
 *   por adivinhação)
 */
export function lerManifesto(caminho, esperado) {
  if (
    !ehObjeto(esperado) ||
    typeof esperado.sha !== "string" ||
    !RE_SHA.test(esperado.sha) ||
    !idDeRun(esperado.runId)
  )
    throw new TypeError(
      "lerManifesto: diga o sha (40 hex) e o runId (inteiro de run do GitHub) esperados",
    );
  let m;
  try {
    m = JSON.parse(textoDoManifesto(caminho));
  } catch (e) {
    if (e?.codigo === "MANIFESTO_ILEGIVEL") throw e;
    throw ilegivel("não é JSON");
  }
  if (!ehObjeto(m) || !mesmasChaves(m, CHAVES_DO_MANIFESTO))
    throw ilegivel(
      `o manifesto tem de ter exatamente ${CHAVES_DO_MANIFESTO.join(", ")}`,
    );
  if (m.versao !== VERSAO_DO_MANIFESTO) throw ilegivel("versão desconhecida");
  if (typeof m.sha !== "string" || !RE_SHA.test(m.sha))
    throw ilegivel("sha precisa ter 40 hex minúsculos");
  if (!idDeRun(m.runId))
    throw ilegivel("runId precisa ser id de run do GitHub");
  // D7: tentativa maior que 1 nunca sobe artefato; um manifesto dela é anomalia
  if (m.attempt !== 1) throw ilegivel("attempt precisa ser 1 (D7)");
  if (!Array.isArray(m.escritores) || m.escritores.length > ESCRITORES_MAXIMOS)
    throw ilegivel(
      `escritores precisa ser uma lista de até ${ESCRITORES_MAXIMOS}`,
    );
  const vistos = new Set();
  for (const e of m.escritores) {
    if (
      !ehObjeto(e) ||
      !mesmasChaves(e, CHAVES_DO_ESCRITOR) ||
      !idDeRun(e.runId) ||
      e.attempt !== 1 ||
      typeof e.desde !== "string" ||
      e.desde === ""
    )
      throw ilegivel("escritor fora do formato { runId, attempt: 1, desde }");
    if (vistos.has(e.runId)) throw ilegivel("escritor repetido");
    vistos.add(e.runId);
  }
  if (!ehObjeto(m.arquivos)) throw ilegivel("arquivos precisa ser um objeto");
  for (const [nome, info] of Object.entries(m.arquivos)) {
    if (
      !ehNomeDoArtefato(nome) ||
      !ehObjeto(info) ||
      !mesmasChaves(info, CHAVES_DO_ARQUIVO) ||
      typeof info.sha256 !== "string" ||
      !RE_HEX64.test(info.sha256) ||
      !Number.isSafeInteger(info.bytes) ||
      info.bytes < 0
    )
      throw ilegivel(
        `arquivos[${citar(nome)}] fora da lista branca ou do formato { sha256, bytes }`,
      );
  }
  if (m.sha !== esperado.sha || m.runId !== esperado.runId)
    throw manifestoRecusado(
      "MANIFESTO_NAO_BATE",
      "o commit ou o run do manifesto não é o esperado",
    );
  return m;
}

/**
 * Os mesmos { runId, attempt } nas duas listas de escritores (a do livro e a
 * do manifesto), sem sobrar, faltar nem repetir.
 * @param {{ runId: number, attempt: number }[]} doLivro
 * @param {{ runId: number, attempt: number }[]} doManifesto
 * @returns {boolean}
 */
export function mesmosEscritores(doLivro, doManifesto) {
  const chave = (e) => `${e.runId}#${e.attempt}`;
  const a = new Set(doLivro.map(chave));
  const b = new Set(doManifesto.map(chave));
  return (
    doLivro.length === a.size &&
    doManifesto.length === b.size &&
    a.size === b.size &&
    [...a].every((k) => b.has(k))
  );
}
