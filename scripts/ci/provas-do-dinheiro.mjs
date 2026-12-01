#!/usr/bin/env node
/* eslint-disable security/detect-non-literal-fs-filename, security/detect-object-injection -- lê e grava só o rpc-ci.yml e o tests/banco/provas-do-dinheiro.json da raiz deste repositório (ou da pasta temporária que o teste passa em --raiz); os índices são posições de linha do próprio texto lido. */
/**
 * EXTRATOR DAS NOTAS DO RPC-CI (01/12/2026).
 *
 * POR QUE: o GitHub recusa workflow acima de 500 KB, e o rpc-ci.yml cresce um
 * passo por prova de dinheiro (~1 KB cada, ~8 KB/dia). ~41% do arquivo são as
 * notas de comentário coladas acima de cada passo de prova — história útil,
 * mas que o Actions não lê. Este script as tira do YAML e as guarda como dado
 * em tests/banco/provas-do-dinheiro.json, sem mudar o que o YAML significa.
 * Plano: equipe/escala-de-assinantes/PLANO-RPC-CI-DIVIDIR-01-12.md (passos 2-3).
 *
 * O QUE É NOTA: no job `contrato-dinheiro`, o bloco de linhas de comentário
 * CONTÍGUAS, na indentação do item de passo, imediatamente acima de um
 * `- name:` cujo `run:` é exatamente
 * `node tests/banco/rodar-isolado.cjs tests/banco/<x>.cjs`. A nota sai
 * verbatim (as linhas inteiras, com indentação e `#`, unidas por "\n").
 * Fica tudo o mais: cabeçalho, comentários de `on:`/`services`, dos passos
 * `aplica`/`tipos`, de passo que roda outra coisa, e de outros jobs. Nenhuma
 * linha que não seja nota muda (nem o fim de linha, CRLF ou LF).
 *
 * USO:
 *   node scripts/ci/provas-do-dinheiro.mjs [--raiz <pasta>]            só mede
 *   node scripts/ci/provas-do-dinheiro.mjs --aplicar [--raiz <pasta>]  grava
 * --aplicar recusa se o JSON já existe: reextrair de um YAML já sem notas
 * gravaria nota "" em todas as provas e apagaria as que estão no JSON.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const JOB = "contrato-dinheiro";
const RUN_DE_PROVA =
  /^\s+run:\s*node tests\/banco\/rodar-isolado\.cjs (tests\/banco\/[^\s"']+\.cjs)\s*$/;

const semCR = (linha) => linha.replace(/\r$/, "");
const indentacao = (linha) => /^ */.exec(linha)[0].length;
const ehBranca = (linha) => semCR(linha).trim() === "";
const ehComentario = (linha) => /^\s*#/.test(linha);

/** Tira aspas simples ou duplas que envolvem o valor inteiro de `name:`. */
function valorDoNome(bruto) {
  const v = bruto.trim();
  const m = /^"(.*)"$/.exec(v) ?? /^'(.*)'$/.exec(v);
  return m ? m[1] : v;
}

/** [inicio, fim) das linhas do job `contrato-dinheiro` (sem a linha do nome). */
function limitesDoJob(linhas) {
  const ijobs = linhas.findIndex((l) => /^jobs:\s*$/.test(semCR(l)));
  const inicio =
    ijobs < 0
      ? -1
      : linhas.findIndex(
          (l, i) => i > ijobs && new RegExp(`^  ${JOB}:\\s*$`).test(semCR(l)),
        );
  if (inicio < 0) {
    throw new Error(`job "${JOB}" não encontrado em jobs: — nada a extrair.`);
  }
  let fim = inicio + 1;
  // O job acaba na próxima chave de indentação <= 2 (outro job ou chave de topo).
  while (fim < linhas.length && !/^ {0,2}[^\s#]/.test(linhas[fim])) fim++;
  return [inicio + 1, fim];
}

/** Índice da última linha do passo que começa em `i` (item em `ind` colunas). */
function fimDoPasso(linhas, i, fim, ind) {
  let ultimo = i;
  for (let j = i + 1; j < fim; j++) {
    if (ehBranca(linhas[j])) continue;
    if (indentacao(linhas[j]) <= ind) break;
    ultimo = j;
  }
  return ultimo;
}

/**
 * @param {string} yamlTexto o rpc-ci.yml inteiro
 * @returns {{ yamlSemNotas: string, provas: { passo: string, prova: string, nota: string }[] }}
 */
export function extrair(yamlTexto) {
  const linhas = yamlTexto.split("\n");
  const [inicio, fim] = limitesDoJob(linhas);
  const isteps = linhas.findIndex(
    (l, i) => i >= inicio && i < fim && /^ {4}steps:\s*$/.test(semCR(l)),
  );
  if (isteps < 0) throw new Error(`job "${JOB}" sem steps:.`);

  const remover = new Set();
  const provas = [];
  for (let i = isteps + 1; i < fim; i++) {
    const m = /^( +)- name:(.*)$/.exec(semCR(linhas[i]));
    if (!m) continue;
    const ind = m[1].length;
    const ultimo = fimDoPasso(linhas, i, fim, ind);
    let prova = null;
    for (let j = i + 1; j <= ultimo; j++) {
      const r = RUN_DE_PROVA.exec(semCR(linhas[j]));
      if (r && indentacao(linhas[j]) === ind + 2) prova = r[1];
    }
    if (prova === null) continue;
    let k = i;
    while (
      k - 1 > isteps &&
      ehComentario(linhas[k - 1]) &&
      indentacao(linhas[k - 1]) === ind
    )
      k--;
    for (let j = k; j < i; j++) remover.add(j);
    provas.push({
      passo: valorDoNome(m[2]),
      prova,
      nota: linhas.slice(k, i).map(semCR).join("\n"),
    });
  }

  return {
    yamlSemNotas: linhas.filter((_, i) => !remover.has(i)).join("\n"),
    provas,
  };
}

function principal(argv) {
  const aplicar = argv.includes("--aplicar");
  const iraiz = argv.indexOf("--raiz");
  const raiz =
    iraiz >= 0
      ? resolve(argv[iraiz + 1])
      : resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const arqYaml = join(raiz, ".github", "workflows", "rpc-ci.yml");
  const arqJson = join(raiz, "tests", "banco", "provas-do-dinheiro.json");

  const antes = readFileSync(arqYaml, "utf8");
  const { yamlSemNotas, provas } = extrair(antes);
  const bytesAntes = new TextEncoder().encode(antes).length;
  const bytesDepois = new TextEncoder().encode(yamlSemNotas).length;
  const comNota = provas.filter((p) => p.nota !== "").length;
  console.log(
    `${provas.length} provas (${comNota} com nota); rpc-ci.yml ${bytesAntes} B -> ${bytesDepois} B ` +
      `(-${bytesAntes - bytesDepois} B).`,
  );
  if (!aplicar) {
    console.log("Só medição: nada gravado (use --aplicar para gravar).");
    return 0;
  }
  if (provas.length === 0) {
    console.error("Nenhuma prova encontrada: nada gravado.");
    return 1;
  }
  if (existsSync(arqJson)) {
    console.error(
      `${arqJson} já existe: a extração é de uma vez só (reextrair apagaria as notas). Nada gravado.`,
    );
    return 1;
  }
  // JSON antes do YAML: se a 2ª gravação falhar, as notas já estão guardadas.
  writeFileSync(arqJson, `${JSON.stringify(provas, null, 2)}\n`);
  writeFileSync(arqYaml, yamlSemNotas);
  console.log(`Gravados ${arqJson} e ${arqYaml}.`);
  return 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = principal(process.argv.slice(2));
}
