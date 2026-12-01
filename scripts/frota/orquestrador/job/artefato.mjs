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
 *   livro.json             (ARQUIVO_DO_LIVRO do livro.mjs, frota-t4 — ainda
 *                          fora desta base: o nome é o mesmo e o teste o fixa)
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
 */

import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import path from "node:path";
import { ARQUIVO_DA_TRAVA, ARQUIVO_DO_DIARIO } from "../diario.mjs";

export const VERSAO_DO_MANIFESTO = 1;
export const ARQUIVO_DO_MANIFESTO = "manifesto.json";
/** O mesmo nome de livro.mjs (ARQUIVO_DO_LIVRO), que ainda não está nesta base. */
export const ARQUIVO_DO_LIVRO = "livro.json";
export const PASTA_DOS_LOGS = "logs";

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_LOG = /^([1-9][0-9]*)\.log$/;
const NA_RAIZ = new Set([ARQUIVO_DO_DIARIO, ARQUIVO_DO_LIVRO]);
const CHAVES_DO_CABECALHO = ["sha", "runId", "attempt", "escritores"];
const CHAVES_DO_ESCRITOR = ["runId", "attempt", "desde"];

/** Erro com `codigo` ARTEFATO_RECUSADO. */
function recusa(mensagem) {
  return Object.assign(new Error(`artefato: ${mensagem}`), {
    codigo: "ARTEFATO_RECUSADO",
  });
}

/** O nome para a mensagem: entre aspas e curto. */
const citar = (nome) => JSON.stringify(String(nome).slice(0, 120));

const inteiroPositivo = (v) => Number.isSafeInteger(v) && v > 0;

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
 * cobre o Windows) e devolve { sha256, bytes } do MESMO conteúdo lido.
 */
function resumoDoArquivo(caminho, rel) {
  const semSeguir = fsNode.constants.O_NOFOLLOW ?? 0;
  let fd;
  try {
    fd = fsNode.openSync(caminho, fsNode.constants.O_RDONLY | semSeguir);
  } catch (e) {
    throw recusa(`${citar(rel)} não se lê (${e?.code ?? "erro"})`);
  }
  try {
    if (!fsNode.fstatSync(fd).isFile())
      throw recusa(`${citar(rel)} não é arquivo comum`);
    const conteudo = fsNode.readFileSync(fd);
    return {
      sha256: createHash("sha256").update(conteudo).digest("hex"),
      bytes: conteudo.length,
    };
  } catch (e) {
    if (e?.codigo === "ARTEFATO_RECUSADO") throw e;
    throw recusa(`${citar(rel)} não se lê (${e?.code ?? "erro"})`);
  } finally {
    fsNode.closeSync(fd);
  }
}

/** Os nomes relativos da lista branca que existem na pasta, em ordem. */
function nomesDaPasta(pasta) {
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
