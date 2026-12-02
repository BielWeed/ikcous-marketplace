/* eslint-disable security/detect-non-literal-fs-filename -- só LÊ: a pasta vem do passo do job (--varrer, T6v-4) e cada caminho é <pasta>/<nome lido do readdir>; link simbólico é recusado antes de abrir, então nada fora da pasta é lido. */
/**
 * varredura.mjs — a varredura de segredo que roda ANTES de o artefato do job
 * da frota subir (01/12/2026, SPEC-T6-FROTA-NO-JOB-01-12, invariante 13,
 * tarefa T6t).
 *
 * POR QUE EXISTE: o artefato (diário, livro, logs/) fica para baixar no
 * Actions. Se um token escapou para um log — inteiro, escapado num JSON ou
 * embrulhado em base64 —, ele não pode subir. O modo `--varrer <pasta>` (T6v-4)
 * chama `varrerPasta` num passo próprio, com os segredos no ambiente DAQUELE
 * passo; esta função não lê o ambiente: recebe os valores como argumento.
 *
 * O QUE PROCURA, em todo arquivo da pasta (recursivo) e no nome de cada
 * entrada:
 *  - o valor exato de cada segredo (bytes UTF-8);
 *  - a forma JSON-escapada (uma vez, com `\/`, e duas vezes: JSON dentro de
 *    string JSON), quando difere do valor cru;
 *  - a base64 (e a base64url) em 3 alinhamentos. Um valor no meio de um blob
 *    base64 começa num byte de posição 0, 1 ou 2 módulo 3 do blob; cada
 *    deslocamento gera uma sequência de caracteres diferente. Codificar só o
 *    valor (alinhamento 0) deixa passar os outros dois. Por isso cada
 *    alinhamento é codificado com o deslocamento na frente e só os caracteres
 *    que dependem APENAS do valor viram agulha (os das pontas misturam bits
 *    do vizinho, que não conhecemos);
 *  - os padrões de valor de `exigirSemSegredo` (VALORES_DE_SEGREDO, do
 *    diario.mjs — reusados, não copiados) e `ghs_` sem fronteira de palavra
 *    antes (o `\bgh[pousr]_` do diário não pega um ghs_ colado em texto).
 *    O padrão de NOME de campo (`token`, `secret`…) fica de fora: num log ele
 *    é texto comum ("SUPABASE_ACCESS_TOKEN ausente") e travaria todo job.
 *
 * POR BYTES, EM BLOCOS: o arquivo é lido em blocos (1 MiB por padrão) e cada
 * bloco é varrido junto com os últimos `sobreposicao` bytes do anterior. A
 * sobreposição é (maior agulha − 1), no mínimo JANELA_DOS_PADROES: assim um
 * valor partido entre dois blocos aparece inteiro na vista seguinte. O mesmo
 * achado visto duas vezes (dentro da sobreposição) conta uma.
 *
 * O ACHADO diz arquivo relativo (com "/"), posição em BYTES e tipo — nunca o
 * valor nem trecho dele. Se o segredo está no NOME de uma entrada, o nome é
 * trocado por "[nome oculto N]" no retorno e nas mensagens.
 *
 * RECUSA (erro com codigo VARREDURA_IMPOSSIVEL; o job sai com 5):
 *  - segredo ausente, que não é texto, vazio ou com menos de
 *    TAMANHO_MINIMO_DO_SEGREDO caracteres (agulha curta não varre de
 *    verdade); nome de segredo que não é maiúsculas, dígitos e _;
 *  - pasta que não existe, que não é pasta, ou que é link;
 *  - link simbólico (ou junção) em qualquer ponto da árvore: não seguimos,
 *    o artefato não pode levar o que está fora da pasta;
 *  - entrada que não é arquivo comum nem pasta (fifo, socket, dispositivo);
 *  - arquivo que não se lê.
 * Pasta vazia ou limpa = { achados: [], arquivos }.
 *
 * SÓ LEITURA: nada é escrito, apagado ou movido; rodar duas vezes dá o mesmo.
 */

import { Buffer } from "node:buffer";
import * as fsNode from "node:fs";
import path from "node:path";
import { VALORES_DE_SEGREDO } from "../diario.mjs";

/** Os segredos que o job da frota sempre entrega à varredura (invariante 13). */
export const SEGREDOS_DA_VARREDURA = Object.freeze([
  "SUPABASE_ACCESS_TOKEN_LOJAS",
  "GH_TOKEN",
]);
export const TAMANHO_MINIMO_DO_SEGREDO = 16;
export const TAMANHO_DO_BLOCO = 1024 * 1024;
/**
 * Sobreposição mínima para os padrões (que não têm tamanho fixo): todo padrão
 * de VALORES_DE_SEGREDO e o ghs_ se reconhecem com prefixo literal + o mínimo
 * do quantificador — o maior é `github_pat_` + 20 = 31 bytes — mais 1 byte de
 * contexto para o `\b`. 64 dá folga se um padrão um pouco maior entrar lá.
 */
export const JANELA_DOS_PADROES = 64;
const RE_NOME_DO_SEGREDO = /^[A-Z][A-Z0-9_]*$/;

/**
 * Os padrões, cada um com o tipo que vai no achado. O número de `valor-N` é a
 * posição (a partir de 1) em VALORES_DE_SEGREDO do diario.mjs — o tipo não
 * leva o texto da regex.
 */
export const PADROES_DA_VARREDURA = Object.freeze([
  ...VALORES_DE_SEGREDO.map((re, i) => ({ tipo: `padrao:valor-${i + 1}`, re })),
  { tipo: "padrao:ghs_", re: /ghs_[A-Za-z0-9]{20,}/ },
]);

/** Erro com `codigo` VARREDURA_IMPOSSIVEL. A mensagem nunca leva valor. */
function impossivel(mensagem) {
  return Object.assign(new Error(`varredura: ${mensagem}`), {
    codigo: "VARREDURA_IMPOSSIVEL",
  });
}

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * A parte da base64 que só depende do valor, com `deslocamento` bytes de
 * qualquer coisa antes dele. O caractere i cobre os bits [6i, 6i+6); os bits
 * do valor são [8d, 8(d+n)). Fica o i com 6i ≥ 8d e 6i+6 ≤ 8(d+n).
 */
function base64DoMeio(bytes, deslocamento, url) {
  const comPrefixo = Buffer.concat([Buffer.alloc(deslocamento), bytes]);
  const b64 = comPrefixo.toString(url ? "base64url" : "base64");
  const inicio = Math.ceil((8 * deslocamento) / 6);
  const fim = Math.floor((8 * (deslocamento + bytes.length)) / 6);
  return b64.slice(inicio, fim);
}

/** As agulhas de um segredo: [{ tipo, bytes }], sem repetir o mesmo texto. */
function agulhasDe(nome, valor) {
  const vistas = new Set();
  const agulhas = [];
  const juntar = (forma, texto) => {
    if (vistas.has(texto)) return;
    vistas.add(texto);
    agulhas.push({
      tipo: `${nome}:${forma}`,
      bytes: Buffer.from(texto, "utf8"),
    });
  };
  juntar("exato", valor);
  const json = JSON.stringify(valor).slice(1, -1);
  juntar("json", json);
  juntar("json-barra", json.replaceAll("/", "\\/"));
  juntar("json-duplo", JSON.stringify(json).slice(1, -1));
  const bytes = Buffer.from(valor, "utf8");
  for (const deslocamento of [0, 1, 2])
    juntar(`base64-${deslocamento}`, base64DoMeio(bytes, deslocamento, false));
  for (const deslocamento of [0, 1, 2])
    juntar(
      `base64url-${deslocamento}`,
      base64DoMeio(bytes, deslocamento, true),
    );
  return agulhas;
}

/** Confere os segredos e devolve as agulhas de todos. Lança se não dá. */
function agulhasDosSegredos(segredos) {
  if (!ehObjeto(segredos))
    throw impossivel(
      "os segredos não vieram (esperado um objeto nome → valor)",
    );
  for (const nome of SEGREDOS_DA_VARREDURA)
    if (!Object.hasOwn(segredos, nome))
      throw impossivel(
        `${nome} ausente — sem ele não dá para varrer de verdade`,
      );
  const agulhas = [];
  for (const [nome, valor] of Object.entries(segredos)) {
    if (!RE_NOME_DO_SEGREDO.test(nome))
      throw impossivel(
        "nome de segredo fora do formato (maiúsculas, dígitos e _)",
      );
    if (typeof valor !== "string" || valor.length < TAMANHO_MINIMO_DO_SEGREDO)
      throw impossivel(
        `${nome} vazio, ausente ou com menos de ${TAMANHO_MINIMO_DO_SEGREDO} caracteres — não dá para varrer de verdade`,
      );
    agulhas.push(...agulhasDe(nome, valor));
  }
  return agulhas;
}

/**
 * Procura agulhas e padrões em `vista` (bytes), que começa no byte `inicio`
 * do arquivo. Chama `achar(posicao, tipo)` com a posição absoluta.
 */
function procurar(vista, inicio, agulhas, achar) {
  for (const { tipo, bytes } of agulhas) {
    for (
      let i = vista.indexOf(bytes);
      i !== -1;
      i = vista.indexOf(bytes, i + 1)
    )
      achar(inicio + i, tipo);
  }
  // latin1: 1 caractere = 1 byte, então o índice da regex é o byte.
  const texto = vista.toString("latin1");
  for (const { tipo, re } of PADROES_DA_VARREDURA) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- a fonte é uma regex fixa deste módulo ou do diario.mjs; só se acrescenta a flag g.
    const global = new RegExp(re.source, `${re.flags}g`);
    for (const m of texto.matchAll(global)) {
      // No começo de uma vista que não é o começo do arquivo, o `\b` vê um
      // "começo de texto" falso. Essa posição já foi varrida, com o contexto
      // verdadeiro antes dela, na vista anterior (que tinha `sobreposicao` ≥
      // JANELA_DOS_PADROES bytes depois dela).
      if (m.index === 0 && inicio > 0) continue;
      achar(inicio + m.index, tipo);
    }
  }
}

/** Varre um arquivo por blocos com sobreposição. */
function varrerArquivo(caminho, agulhas, sobreposicao, bloco, achar) {
  const fd = fsNode.openSync(caminho, "r");
  try {
    const buf = Buffer.alloc(sobreposicao + bloco);
    let guardados = 0; // bytes da vista anterior que ficaram no começo de buf
    let inicio = 0; // posição, no arquivo, de buf[0]
    for (;;) {
      const lidos = fsNode.readSync(fd, buf, guardados, bloco, null);
      if (lidos === 0) return;
      const fim = guardados + lidos;
      procurar(buf.subarray(0, fim), inicio, agulhas, achar);
      const manter = Math.min(sobreposicao, fim);
      buf.copy(buf, 0, fim - manter, fim);
      inicio += fim - manter;
      guardados = manter;
    }
  } finally {
    fsNode.closeSync(fd);
  }
}

/**
 * Varre a pasta inteira atrás de segredo. Só leitura.
 * @param {string} pasta
 * @param {Record<string, string>} segredos SUPABASE_ACCESS_TOKEN_LOJAS e
 *   GH_TOKEN (obrigatórios) e outros, se quiser; nome → valor.
 * @param {{ tamanhoDoBloco?: number }} [opcoes]
 * @returns {{ achados: {arquivo: string, posicao: number|null, tipo: string}[], arquivos: number }}
 *   `posicao` é o byte no arquivo; null quando o achado é no NOME.
 */
export function varrerPasta(pasta, segredos, opcoes = {}) {
  const agulhas = agulhasDosSegredos(segredos);
  const bloco = opcoes.tamanhoDoBloco ?? TAMANHO_DO_BLOCO;
  if (!Number.isSafeInteger(bloco) || bloco < 1)
    throw impossivel("tamanhoDoBloco tem de ser inteiro ≥ 1");
  const maiorAgulha = Math.max(...agulhas.map((a) => a.bytes.length));
  const sobreposicao = Math.max(maiorAgulha - 1, JANELA_DOS_PADROES);

  let raiz;
  try {
    raiz = fsNode.lstatSync(pasta);
  } catch (e) {
    throw impossivel(`a pasta não se lê (${e?.code ?? "erro"})`);
  }
  if (raiz.isSymbolicLink())
    throw impossivel("a pasta é um link simbólico — não seguimos");
  if (!raiz.isDirectory()) throw impossivel("o caminho não é uma pasta");

  const achados = [];
  const ocultos = new Map();
  /** O nome que pode aparecer no retorno: o relativo, ou "[nome oculto N]". */
  const nomeSeguro = (rel) => {
    if (ocultos.has(rel)) return ocultos.get(rel);
    const doNome = [];
    procurar(Buffer.from(rel, "utf8"), 0, agulhas, (_p, tipo) =>
      doNome.push(tipo),
    );
    if (doNome.length === 0) return rel;
    const oculto = `[nome oculto ${ocultos.size + 1}]`;
    ocultos.set(rel, oculto);
    for (const tipo of new Set(doNome))
      achados.push({ arquivo: oculto, posicao: null, tipo: `nome:${tipo}` });
    return oculto;
  };

  let arquivos = 0;
  const pilha = [""];
  while (pilha.length > 0) {
    const relDaPasta = pilha.pop();
    let nomes;
    try {
      nomes = fsNode.readdirSync(path.join(pasta, relDaPasta)).sort();
    } catch (e) {
      throw impossivel(
        `${nomeSeguro(relDaPasta) || "."} não se lê (${e?.code ?? "erro"})`,
      );
    }
    // ordem inversa na pilha: a pasta sai em ordem alfabética
    for (const nome of nomes.reverse()) {
      const rel = relDaPasta ? `${relDaPasta}/${nome}` : nome;
      const seguro = nomeSeguro(rel);
      const caminho = path.join(pasta, ...rel.split("/"));
      let info;
      try {
        info = fsNode.lstatSync(caminho);
      } catch (e) {
        throw impossivel(`${seguro} não se lê (${e?.code ?? "erro"})`);
      }
      if (info.isSymbolicLink())
        throw impossivel(`${seguro} é um link simbólico — não seguimos`);
      if (info.isDirectory()) {
        pilha.push(rel);
        continue;
      }
      if (!info.isFile())
        throw impossivel(`${seguro} não é arquivo comum nem pasta`);
      const vistos = new Set();
      try {
        varrerArquivo(
          caminho,
          agulhas,
          sobreposicao,
          bloco,
          (posicao, tipo) => {
            const chave = `${posicao}:${tipo}`;
            if (vistos.has(chave)) return;
            vistos.add(chave);
            achados.push({ arquivo: seguro, posicao, tipo });
          },
        );
      } catch (e) {
        throw impossivel(`${seguro} não se lê (${e?.code ?? "erro"})`);
      }
      arquivos++;
    }
  }

  achados.sort(
    (a, b) =>
      a.arquivo.localeCompare(b.arquivo) ||
      (a.posicao ?? -1) - (b.posicao ?? -1) ||
      a.tipo.localeCompare(b.tipo),
  );
  return { achados, arquivos };
}
