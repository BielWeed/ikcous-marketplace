/* eslint-disable security/detect-non-literal-fs-filename -- a pasta de destino vem do job ($RUNNER_TEMP/frota), a temporária é criada aqui, e cada caminho é <pasta>/<nome da lista branca do manifesto>; link simbólico é recusado antes de abrir. */
/* eslint-disable security/detect-object-injection -- as chaves são nomes da lista branca (diario.json, livro.json, logs/<id>.log) já conferidos contra o manifesto e campos fixos do REST. */
/**
 * restauracao.mjs — de qual run anterior o job da frota restaura o diário e
 * o livro (01/12/2026, tarefa T6i da SPEC-T6-FROTA-NO-JOB-01-12, invariante
 * 10 e B2 do REDESENHO).
 *
 * POR QUE EXISTE: o job da frota (frota.yml) roda até 330 min e pode morrer.
 * A execução seguinte da MESMA versão continua de onde a anterior parou,
 * restaurando `diario.json`/`livro.json` do artefato que ela subiu. Escolher
 * o run errado custa caro dos dois lados: restaurar de um run velho esquece
 * um apply que rodou depois (INCERTO e FALHA_ANTERIOR somem, e o apply que
 * falhou repete sozinho); restaurar de um artefato que não é o do run
 * acredita num diário falso.
 *
 * O QUE ELE DEVOLVE (`escolherRestauracao(runs, artefatos, ctx)`, PURA):
 *   { estado: "RESTAURAR", runId, artefato: { id, nome }, fonteNoLivro,
 *     posteriores }
 *       o run desta versão MAIS NOVO com artefato válido (B2). `fonteNoLivro`
 *       é true só quando o run escolhido tem `run_attempt === 1`. Quando é
 *       false (re-run: a tentativa 1 subiu o artefato e houve tentativa 2+),
 *       o diário da tentativa 1 é restaurado — é ele que guarda FALHA_ANTERIOR
 *       e INCERTO (D-1) —, mas a T6j põe esse run FORA de runsDoLivro, e ele
 *       conta como apply sem loja pela regra (d) da T4: a dúvida "a tentativa
 *       2 fez algo depois do artefato?" fica do lado conservador. O mesmo vale
 *       para um ESCRITOR do livro que virou re-run depois (a T6j o tira de
 *       runsDoLivro em vez de recusar);
 *   { estado: "DESCONFIADO", motivo: "SEM_ARTEFATO_VALIDO", posteriores }
 *       nenhum run anterior desta versão teve artefato válido;
 *   { estado: "RECUSA", motivo, detalhe }
 *       não dá para escolher com segurança (falha fechada).
 * `posteriores` = ids dos runs desta versão, já terminados, criados DEPOIS do
 * escolhido (todos, no DESCONFIADO), em ordem de criação. Eles ficam FORA de
 * runsDoLivro e por isso contam como apply sem loja definida (regra d da T4):
 * é a T6j que monta runsDoLivro e confere que nenhum deles entrou.
 *
 * AS ENTRADAS, na forma da API REST do GitHub (apiVersion 2022-11-28):
 *   runs       itens de GET repos/…/actions/workflows/frota.yml/runs (ou
 *              …/actions/runs): { id, path, event, head_branch, head_sha,
 *              status, run_attempt, created_at }. `path` pode vir com
 *              `@<ref>`, que se tira (como disparar.mjs). QUEM CHAMA lista
 *              os frota.yml SEM filtrar por ramo nem SHA: a checagem de
 *              "outro frota.yml ativo" só vê o que estiver na lista. O run
 *              atual tem de estar nela;
 *   artefatos  itens de GET repos/…/actions/artifacts (ou da lista de cada
 *              run): { id, name, expired, expires_at, workflow_run: { id,
 *              head_branch, head_sha } };
 *   ctx        { sha (40 hex minúsculo), base (o ramo), runIdAtual
 *              (GITHUB_RUN_ID), agoraMs }.
 *
 * AS REGRAS, na ordem (a primeira recusa vale):
 *   1. contexto e listas legíveis; frota.yml com id inteiro positivo, fora do
 *      espaço virtual do livro (2^52), sem repetição (LISTA_ILEGIVEL);
 *   2. o run atual está na lista (RUN_ATUAL_AUSENTE) e é desta versão
 *      (RUN_ATUAL_ALHEIO);
 *   3. nenhum OUTRO frota.yml — de qualquer ramo, SHA ou evento — com status
 *      diferente de `completed` (em andamento, na fila, status ausente ou
 *      estranho): OUTRO_FROTA_ATIVO;
 *   4. "desta versão" = path frota.yml, event workflow_dispatch, head_branch
 *      = base, head_sha = sha. O resto é ignorado (nem fonte, nem
 *      posterior). Data que não se lê num run desta versão = DATA_ILEGIVEL;
 *      created_at igual ao do run atual = EMPATE_DE_CRIACAO;
 *   5. fonte = run desta versão, criado ANTES do atual, com artefato válido
 *      (o da tentativa 1), seja qual for a tentativa em que o run está agora
 *      (invariante 10: "o artefato da tentativa 1 do run escolhido"; o re-run
 *      não muda created_at). O mais novo vence; empate de created_at dele com
 *      outro run desta versão = EMPATE_DE_CRIACAO (não dá para dizer quem é
 *      posterior); dois artefatos válidos para ele = ARTEFATO_DUPLICADO;
 *      `run_attempt` do escolhido que não é inteiro ≥ 1 (ausente, texto,
 *      zero) = TENTATIVA_ILEGIVEL — sem ele não se sabe `fonteNoLivro`, e
 *      ignorar o run perderia o diário dele. Num run sem artefato válido a
 *      tentativa não importa para a ESCOLHA (mas ver a guarda, regra 6);
 *   6. A GUARDA DO RE-RUN. Run desta versão, terminado, com `run_attempt`
 *      diferente de 1 e SEM artefato -t1 válido, que seja MAIS NOVO (created_at)
 *      que o run escolhido — ou qualquer um, se não há fonte nenhuma — =
 *      RECUSA RERUN_SEM_ARTEFATO (`detalhe` só com o id). `run_attempt`
 *      ilegível nas mesmas condições = RECUSA TENTATIVA_ILEGIVEL: não se
 *      descarta em silêncio um run que talvez tenha sido re-executado. Run
 *      MAIS VELHO que a fonte não interfere; run de outra versão é ignorado.
 *      POR QUÊ: a premissa "o GitHub mantém o artefato -t1 depois de um
 *      re-run" NÃO foi verificada — as fontes se contradizem (uma diz que o
 *      re-run completo apaga os artefatos anteriores, outra que só ficam os
 *      da última tentativa). Se o -t1 sumir, o diário que guarda
 *      FALHA_ANTERIOR/INCERTO (D-1) some junto, e sem a guarda o job
 *      restauraria de um run mais velho ou cairia em DESCONFIADO, e o apply
 *      que falhou repetiria sozinho, em silêncio. É falha fechada: o custo é
 *      aquele SHA ficar parado até um humano resolver, e é raro (exige um
 *      "Re-run" manual num run da versão). "DESCONFIADO" fica para a versão
 *      que de fato nunca rodou;
 *   7. artefato válido para o run R: nome EXATO `frota-<sha>-run<R>-t1`
 *      (tentativa 1; -t2 ou qualquer -tN com N > 1, sufixo, maiúscula, zero
 *      à esquerda = ignorado: a tentativa 2+ recusa na entrada pela D7 e não
 *      sobe nada; um -tN existir é anomalia, nunca fonte),
 *      `id` inteiro positivo, `expired === false`, `expires_at` legível e depois de `agoraMs`,
 *      `workflow_run.id === R` (ausente = ignorado) e, quando vierem,
 *      `workflow_run.head_sha`/`head_branch` iguais aos da versão.
 *
 * FRONTEIRA COM A T6j: aqui só o METADADO que a API dá. O conteúdo (os
 * hashes do `manifesto.json`, os nomes de arquivo, `trava.json` de fora) é
 * conferido pela T6j depois de baixar, e manifesto que não bate = RECUSA lá
 * — sem voltar aqui para pegar um run mais velho (por isso o resultado não
 * traz alternativas): artefato de run da base que não bate é anomalia para
 * humano, não "sem artefato".
 *
 * A MENSAGEM DE RECUSA só leva ids inteiros já validados: nunca um texto
 * vindo do GitHub (título, ramo, nome de artefato).
 *
 * `escolherRestauracao` não lê rede, disco ou relógio: tudo chega pelos
 * argumentos. O que lê e escreve (T6j, `restaurarParaOJob`, no fim do arquivo)
 * recebe o `gh`, o disco e o relógio pelos argumentos também.
 *
 * T6j — `restaurarParaOJob`: lista os frota.yml e os artefatos pela API,
 * escolhe (escolherRestauracao), baixa o artefato escolhido para uma pasta
 * temporária, confere nome por nome e hash por hash contra o manifesto, confirma
 * cada escritor do livro como frota.yml DESTA versão na API e SÓ ENTÃO copia
 * `diario.json`, `livro.json` e `logs/<id>.log` para a pasta do job. Abre o
 * livro v2, registra o run atual como escritor e devolve o que o job precisa
 * (livro aberto, runsDoLivro, proveniência). Qualquer recusa = nada na pasta do
 * job (a cópia é desfeita) e o job sai com código 2 sem subir diário nem livro.
 */

import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import os from "node:os";
import path from "node:path";
import { ARQUIVO_DO_DIARIO } from "../diario.mjs";
import { REPO_DA_FROTA } from "../esperar.mjs";
import { criarLivro } from "../livro.mjs";
import { STATUS_QUE_TRAVAM } from "../trava-mutua.mjs";
import {
  ARQUIVO_DO_LIVRO,
  ARQUIVO_DO_MANIFESTO,
  PASTA_DOS_LOGS,
  TAMANHO_MAXIMO_DO_ARTEFATO,
  lerBytesDoArtefato,
  lerManifesto,
  mesmosEscritores,
  nomesDaPasta,
} from "./artefato.mjs";

export const CAMINHO_DO_FROTA = ".github/workflows/frota.yml";
const EVENTO = "workflow_dispatch";
const RE_SHA = /^[0-9a-f]{40}$/;
/** livro.mjs, ID_BASE_DO_LIVRO: um id dali nunca é de um run do GitHub. */
const ID_BASE_DO_LIVRO = 2 ** 52;

/** O nome que o job dá ao artefato da tentativa 1 (a T7 usa o mesmo). */
export const nomeDoArtefato = (sha, runId) => `frota-${sha}-run${runId}-t1`;

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const ehIdDeRun = (id) =>
  Number.isSafeInteger(id) && id > 0 && id < ID_BASE_DO_LIVRO;
const caminhoDo = (run) => String(run.path ?? "").replace(/@.*$/, "");
const instante = (v) =>
  typeof v === "string" && v !== "" ? Date.parse(v) : Number.NaN;
const recusa = (motivo, detalhe) => ({ estado: "RECUSA", motivo, detalhe });

function ehDestaVersao(run, ctx) {
  return (
    caminhoDo(run) === CAMINHO_DO_FROTA &&
    run.event === EVENTO &&
    run.head_branch === ctx.base &&
    run.head_sha === ctx.sha
  );
}

function artefatoValido(art, runId, ctx) {
  if (art.name !== nomeDoArtefato(ctx.sha, runId)) return false;
  if (!Number.isSafeInteger(art.id) || art.id <= 0) return false;
  if (art.expired !== false) return false;
  const expira = instante(art.expires_at);
  if (!Number.isFinite(expira) || expira <= ctx.agoraMs) return false;
  const wr = art.workflow_run;
  if (!ehObjeto(wr) || wr.id !== runId) return false;
  if (wr.head_sha != null && wr.head_sha !== ctx.sha) return false;
  if (wr.head_branch != null && wr.head_branch !== ctx.base) return false;
  return true;
}

function contextoValido(ctx) {
  return (
    ehObjeto(ctx) &&
    typeof ctx.sha === "string" &&
    RE_SHA.test(ctx.sha) &&
    typeof ctx.base === "string" &&
    ctx.base !== "" &&
    ehIdDeRun(ctx.runIdAtual) &&
    Number.isFinite(ctx.agoraMs)
  );
}

/**
 * Escolhe o run de onde restaurar. Pura: não muda as listas e não lê nada
 * além dos argumentos.
 */
export function escolherRestauracao(runs, artefatos, ctx) {
  if (!contextoValido(ctx))
    return recusa(
      "CONTEXTO_INVALIDO",
      "sha, base, runIdAtual ou agoraMs torto",
    );
  if (!Array.isArray(runs) || !Array.isArray(artefatos))
    return recusa(
      "LISTA_ILEGIVEL",
      "a lista de runs ou de artefatos não é lista",
    );
  if (!runs.every(ehObjeto) || !artefatos.every(ehObjeto))
    return recusa("LISTA_ILEGIVEL", "item da lista que não é objeto");

  // 1. os frota.yml: id legível e sem repetição
  const frotas = runs.filter((r) => caminhoDo(r) === CAMINHO_DO_FROTA);
  const ids = new Set();
  for (const r of frotas) {
    if (!ehIdDeRun(r.id))
      return recusa(
        "LISTA_ILEGIVEL",
        "frota.yml com id que não é de run do GitHub",
      );
    if (ids.has(r.id))
      return recusa("LISTA_ILEGIVEL", `o run ${r.id} aparece duas vezes`);
    ids.add(r.id);
  }

  // 2. o run atual (procurado na lista toda: com outro path, é ALHEIO)
  const atual = runs.find((r) => r.id === ctx.runIdAtual);
  if (!atual)
    return recusa(
      "RUN_ATUAL_AUSENTE",
      `o run ${ctx.runIdAtual} não está na lista`,
    );
  if (!ehDestaVersao(atual, ctx))
    return recusa(
      "RUN_ATUAL_ALHEIO",
      `o run ${ctx.runIdAtual} não é desta versão`,
    );
  const criadoAtual = instante(atual.created_at);
  if (!Number.isFinite(criadoAtual))
    return recusa("DATA_ILEGIVEL", `o run ${atual.id} sem created_at legível`);

  // 3. nenhum outro frota.yml ativo, de qualquer versão
  const ativos = frotas.filter(
    (r) => r.id !== atual.id && r.status !== "completed",
  );
  if (ativos.length > 0)
    return recusa(
      "OUTRO_FROTA_ATIVO",
      `frota.yml em andamento ou na fila: ${ativos.map((r) => r.id).join(", ")}`,
    );

  // 4. os runs desta versão, com a data lida
  const daVersao = [];
  for (const r of frotas) {
    if (r.id === atual.id || !ehDestaVersao(r, ctx)) continue;
    const criado = instante(r.created_at);
    if (!Number.isFinite(criado))
      return recusa("DATA_ILEGIVEL", `o run ${r.id} sem created_at legível`);
    if (criado === criadoAtual)
      return recusa(
        "EMPATE_DE_CRIACAO",
        `o run ${r.id} foi criado no mesmo instante que o atual`,
      );
    daVersao.push({ id: r.id, criado, tentativa: r.run_attempt });
  }
  // mais velho primeiro; o id só desempata a ordem da saída
  daVersao.sort((a, b) => a.criado - b.criado || a.id - b.id);

  // A GUARDA: dentre `lista`, o primeiro run terminado que NÃO é tentativa 1
  // (re-run, ou run_attempt ilegível) e não tem artefato -t1 válido. Devolve a
  // recusa, ou null. Ver "A GUARDA DO RE-RUN" no cabeçalho.
  const reRunSemArtefato = (lista) => {
    for (const o of lista) {
      if (o.tentativa === 1) continue;
      if (artefatos.some((a) => artefatoValido(a, o.id, ctx))) continue;
      return Number.isSafeInteger(o.tentativa) && o.tentativa > 1
        ? recusa(
            "RERUN_SEM_ARTEFATO",
            `o run ${o.id} foi re-executado e não tem o artefato da tentativa 1`,
          )
        : recusa(
            "TENTATIVA_ILEGIVEL",
            `o run ${o.id} sem run_attempt legível e sem artefato: não se sabe se houve re-run`,
          );
    }
    return null;
  };

  // 5. a fonte: o mais novo antes do atual com artefato válido (o da
  // tentativa 1), mesmo que o run tenha sido re-executado depois
  for (const r of [...daVersao].reverse()) {
    if (r.criado > criadoAtual) continue;
    const validos = artefatos.filter((a) => artefatoValido(a, r.id, ctx));
    if (validos.length === 0) continue;
    if (validos.length > 1)
      return recusa(
        "ARTEFATO_DUPLICADO",
        `o run ${r.id} tem ${validos.length} artefatos válidos`,
      );
    const empatado = daVersao.find(
      (o) => o.id !== r.id && o.criado === r.criado,
    );
    if (empatado)
      return recusa(
        "EMPATE_DE_CRIACAO",
        `os runs ${r.id} e ${empatado.id} foram criados no mesmo instante`,
      );
    if (!Number.isSafeInteger(r.tentativa) || r.tentativa < 1)
      return recusa(
        "TENTATIVA_ILEGIVEL",
        `o run ${r.id} sem run_attempt legível: não se sabe se houve re-run`,
      );
    const suspeito = reRunSemArtefato(
      daVersao.filter((o) => o.criado > r.criado),
    );
    if (suspeito) return suspeito;
    return {
      estado: "RESTAURAR",
      runId: r.id,
      artefato: { id: validos[0].id, nome: nomeDoArtefato(ctx.sha, r.id) },
      // re-run: o diário da tentativa 1 vem, mas o run fica FORA de
      // runsDoLivro e conta como apply sem loja (regra d)
      fonteNoLivro: r.tentativa === 1,
      posteriores: daVersao.filter((o) => o.criado > r.criado).map((o) => o.id),
    };
  }

  // sem fonte nenhuma: só é "versão que nunca rodou" se não há re-run suspeito
  const suspeito = reRunSemArtefato(daVersao);
  if (suspeito) return suspeito;
  return {
    estado: "DESCONFIADO",
    motivo: "SEM_ARTEFATO_VALIDO",
    posteriores: daVersao.map((o) => o.id),
  };
}

// ============================================================================
// T6j — restaurar de verdade (rede e disco entram pelos argumentos)
// ============================================================================

const POR_PAGINA = 100;
/** 30 páginas = 3.000 frota.yml: acima disso a lista sem filtro não se lê inteira (lerRunsDaFrota passa a ler por filtro). */
export const PAGINAS_MAXIMAS_DE_RUNS = 30;
/** Com filtro o GitHub não devolve mais de 1.000 resultados por consulta: 10 páginas de 100. */
export const PAGINAS_DO_FILTRO = 10;
const PAGINAS_MAXIMAS_DE_ARTEFATOS = 5;
/** Mais runs que isto numa MESMA versão: algo está errado, e não se adivinha. */
export const RUNS_DA_VERSAO_MAXIMOS = 100;
const RE_DECIMAL = /^[1-9][0-9]*$/;
const RE_LOG = /^logs\/[1-9][0-9]*\.log$/;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Recusa que sobe até `restaurarParaOJob` e vira `{ estado: "RECUSA", motivo, detalhe }`. */
class Recusa extends Error {
  constructor(motivo, detalhe) {
    super(`restauração: ${motivo}`);
    this.motivo = motivo;
    this.detalhe = detalhe;
  }
}
const recusar = (motivo, detalhe) => {
  throw new Recusa(motivo, detalhe);
};

/** Falha do `gh`: `http404` diz se foi "não achei" (a única que não é "o GitHub não respondeu"). */
class FalhaDoGh extends Error {
  constructor(http404) {
    super("restauração: o gh falhou");
    this.http404 = http404;
  }
}

/**
 * O id do run atual como número: o GITHUB_RUN_ID chega como TEXTO decimal
 * (sem zero à esquerda, sinal ou espaço); número inteiro seguro também serve.
 * Qualquer outra coisa = null.
 */
export function runIdDoJob(v) {
  const n = typeof v === "string" ? (RE_DECIMAL.test(v) ? Number(v) : null) : v;
  return ehIdDeRun(n) ? n : null;
}

/** GET pelo `gh api`: o JSON. O que não for JSON é RESPOSTA_ILEGIVEL, nunca "vazio". */
async function lerApi(rodarGh, caminho) {
  let saida;
  try {
    saida = await rodarGh(["api", caminho], { timeout: 120_000 });
  } catch (e) {
    throw new FalhaDoGh(/HTTP 404/.test(String(e?.message)));
  }
  try {
    return JSON.parse(saida);
  } catch {
    return recusar("RESPOSTA_ILEGIVEL");
  }
}

/**
 * As páginas de uma lista do REST. `completa` é verdadeiro só quando a lista
 * acabou de verdade: o total já lido, ou página curta que fecha com o
 * `total_count`. Página curta com `total_count` MAIOR que o lido é resposta
 * cortada (nunca "a lista é essa"), e `total_count` acima do que as páginas
 * máximas alcançam nem se tenta ler até o fim.
 */
async function lerPaginasAte(rodarGh, base, campo, paginasMaximas) {
  const itens = [];
  let maiorTotal = null;
  for (let pagina = 1; pagina <= paginasMaximas; pagina++) {
    const corpo = await lerApi(
      rodarGh,
      `${base}${base.includes("?") ? "&" : "?"}per_page=${POR_PAGINA}&page=${pagina}`,
    );
    if (
      !ehObjeto(corpo) ||
      !Array.isArray(corpo[campo]) ||
      !corpo[campo].every(ehObjeto)
    )
      recusar("RESPOSTA_ILEGIVEL");
    itens.push(...corpo[campo]);
    const total = Number.isSafeInteger(corpo.total_count)
      ? corpo.total_count
      : null;
    // o GitHub, depois do corte de 1.000 sob filtro, devolve a página seguinte com
    // total_count 0 e nenhum item: total que ENCOLHE no meio da leitura é lista cortada
    // (nunca "completa com o que já se leu")
    if (total !== null && maiorTotal !== null && total < maiorTotal)
      return { itens, completa: false };
    // e total que NÃO SE LÊ (nulo, ausente, texto, fracionário) depois de um legível também: a
    // página curta dele nunca fecha a lista (o negativo, da página 2 em diante, cai na guarda de
    // cima: -1 < maiorTotal)
    if (total === null && maiorTotal !== null)
      return { itens, completa: false };
    // itens a MAIS que o total (inclusive na página 1: total -1, 0 ou 5 com 100 itens) nunca é
    // resposta válida: sem esta guarda o `itens.length >= total` de baixo fecharia a lista na hora.
    // 0 itens com total 0 é lista vazia legítima e continua passando
    if (total !== null && itens.length > total)
      return { itens, completa: false };
    if (total !== null) maiorTotal = total;
    if (total !== null && itens.length >= total)
      return { itens, completa: true };
    if (total !== null && total > paginasMaximas * POR_PAGINA)
      return { itens, completa: false };
    if (corpo[campo].length < POR_PAGINA)
      return { itens, completa: total === null };
  }
  return { itens, completa: false };
}

/** Todas as páginas de uma lista do REST; não ler até o fim = LISTA_INCOMPLETA. */
async function lerPaginas(rodarGh, base, campo, paginasMaximas) {
  const lida = await lerPaginasAte(rodarGh, base, campo, paginasMaximas);
  if (!lida.completa) recusar("LISTA_INCOMPLETA");
  return lida.itens;
}

/**
 * Os frota.yml que a escolha (`escolherRestauracao`) precisa ver: o run atual,
 * todo run desta versão (qualquer estado) e todo run que não terminou (de
 * qualquer versão: é o que dá OUTRO_FROTA_ATIVO). Lista sem filtro até
 * PAGINAS_MAXIMAS_DE_RUNS, como sempre foi.
 *
 * ANTES DE CRESCER: o histórico do frota.yml só cresce, e acima do teto a lista
 * inteira não se lê. Em vez de recusar para sempre, lê só o que a escolha usa,
 * por filtro: o SHA da versão (todos os estados) e cada estado de "não
 * terminou" (a lista da trava mútua), mais a primeira página sem filtro (que
 * pega um estado que a lista não conhece, entre os 100 mais novos). Com filtro
 * o GitHub devolve no máximo 1.000 por consulta, e consulta que passa disso
 * (ou que vem cortada) = LISTA_INCOMPLETA: o que não se leu não decide. O mesmo
 * run lido duas vezes vale pela leitura mais recente.
 * @param {{ rodarGh: Function, sha: string }} p
 */
export async function lerRunsDaFrota({ rodarGh, sha }) {
  if (!RE_SHA.test(String(sha))) recusar("CONTEXTO_INVALIDO");
  const base = `repos/${REPO_DA_FROTA}/actions/workflows/frota.yml/runs`;
  const toda = await lerPaginasAte(
    rodarGh,
    base,
    "workflow_runs",
    PAGINAS_MAXIMAS_DE_RUNS,
  );
  if (toda.completa) return toda.itens;
  const porId = new Map();
  const semId = [];
  const juntar = (itens) => {
    for (const r of itens)
      if (ehIdDeRun(r.id)) porId.set(r.id, r);
      else semId.push(r);
  };
  juntar(toda.itens);
  juntar(
    await lerPaginas(
      rodarGh,
      `${base}?head_sha=${sha}`,
      "workflow_runs",
      PAGINAS_DO_FILTRO,
    ),
  );
  for (const status of STATUS_QUE_TRAVAM)
    juntar(
      await lerPaginas(
        rodarGh,
        `${base}?status=${status}`,
        "workflow_runs",
        PAGINAS_DO_FILTRO,
      ),
    );
  return [...porId.values(), ...semId];
}

/**
 * Os ids dos frota.yml cujos applies estão DENTRO do livro restaurado (o
 * `runsDoLivro` da evidência combinada), só da PROVENIÊNCIA:
 *   atual ∪ escritores do livro ∪ run restaurado,
 * menos o run restaurado quando `fonteNoLivro` é false (re-run): ele não entra
 * pelo id restaurado NEM volta pelos escritores (o par { R, 1 } fica no
 * livro.json para sempre, porque o livro só acrescenta). Sem restauração
 * (null), só o run atual. Recalculada a cada restauração, nunca guardada.
 * Os escritores que viraram re-run depois de terminar (`foraDoLivro`) já vêm
 * tirados de `restaurado.escritores`: quem monta a proveniência os tira, e o
 * deps-do-job chega ao mesmo conjunto pela mesma lista.
 * @param {{ runIdAtual: number, restaurado: null | { runId: number,
 *   fonteNoLivro: boolean, escritores: { runId: number }[] } }} p
 * @returns {number[]} em ordem crescente
 */
export function runsDoLivroDaRestauracao({ runIdAtual, restaurado }) {
  const conjunto = new Set([runIdAtual]);
  if (restaurado) {
    for (const e of restaurado.escritores)
      if (restaurado.fonteNoLivro || e.runId !== restaurado.runId)
        conjunto.add(e.runId);
    if (restaurado.fonteNoLivro) conjunto.add(restaurado.runId);
  }
  return [...conjunto].sort((a, b) => a - b);
}

/** Confere que o destino não existe (e o cria) ou existe vazio; senão DESTINO_NAO_VAZIO. */
function prepararDestino(fs, destino) {
  let st = null;
  try {
    st = fs.lstatSync(destino);
  } catch (e) {
    if (e?.code !== "ENOENT") recusar("DESTINO_NAO_VAZIO");
  }
  if (st === null) {
    try {
      fs.mkdirSync(destino, { recursive: true });
    } catch {
      recusar("DESTINO_NAO_VAZIO");
    }
    return;
  }
  if (st.isSymbolicLink() || !st.isDirectory()) recusar("DESTINO_NAO_VAZIO");
  let entradas;
  try {
    entradas = fs.readdirSync(destino);
  } catch {
    return recusar("DESTINO_NAO_VAZIO");
  }
  if (entradas.length > 0) recusar("DESTINO_NAO_VAZIO");
}

/** O que o gh baixou: a pasta com os arquivos (ou aninhada em <nome>/, como o gh às vezes faz). */
function raizDoDownload(dir, nome) {
  const entradas = fsNode.readdirSync(dir);
  if (entradas.length === 1 && entradas[0] === nome) {
    // lstat: um link para pasta NÃO é pasta aqui (e a conferência dos nomes o recusa)
    if (fsNode.lstatSync(path.join(dir, nome)).isDirectory())
      return path.join(dir, nome);
  }
  return dir;
}

/**
 * Grava `bytes` em `alvo` que NÃO existe (O_EXCL), com fsync. `criou(alvo)` é
 * chamado assim que o arquivo passa a existir (e só então): se a gravação falhar
 * no meio, o pela metade é nosso e sai; um arquivo que já estava lá não é.
 */
function gravarNovo(fs, alvo, bytes, criou) {
  const fd = fs.openSync(alvo, "wx");
  criou(alvo);
  try {
    let escritos = 0;
    while (escritos < bytes.length)
      escritos += fs.writeSync(fd, bytes, escritos, bytes.length - escritos);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

const existe = (fs, caminho) => {
  try {
    fs.lstatSync(caminho);
    return true;
  } catch {
    return false;
  }
};

/**
 * Desfaz SÓ o que esta restauração criou no destino: os arquivos de `feito`
 * (cada um é registrado assim que passa a existir, então o pela metade também sai) e a
 * pasta logs/ se foi ela que a criou (rmdir: só some se estiver vazia). Um
 * arquivo que já estava lá, ou que outro processo plantou, não é nosso e fica.
 * Melhor esforço, nunca recursivo, nunca segue link.
 */
function desfazerDestino(fs, destino, feito) {
  const tentar = (f) => {
    try {
      f();
    } catch {
      /* melhor esforço: o job sai com código 2 e não sobe nada */
    }
  };
  for (const alvo of feito.arquivos) tentar(() => fs.unlinkSync(alvo));
  if (feito.pastaLogs)
    tentar(() => fs.rmdirSync(path.join(destino, PASTA_DOS_LOGS)));
}

/**
 * Cada escritor do manifesto tem de ser um frota.yml DESTA versão, terminado e
 * criado ANTES do run restaurado, com a tentativa lida de GET runs/<id> (nunca
 * do manifesto). O run atual e qualquer posterior no livro = recusa. O que a
 * API não confirma derruba a restauração inteira: proveniência que não se
 * afirma inteira não vale.
 *
 * A TENTATIVA tem duas leituras (AJUSTAR-1 da revisão Opus, 01/12/2026):
 *   - run_attempt 1 = escritor normal, dentro de runsDoLivro;
 *   - run_attempt inteiro > 1 = o run escreveu na tentativa 1 (D7: a 2+ nunca
 *     escreve) e alguém fez Re-run DEPOIS de ele terminar. Não derruba a
 *     restauração (recusar travaria a versão para sempre: o apply do run
 *     seguinte, que restaurou dele, já aconteceu) e SAI de runsDoLivro, como o
 *     restaurado re-run (fonteNoLivro false): conta como apply sem loja (regra
 *     d), com o `updatedAt` da tentativa 2, e toda prova anterior ao fim dela
 *     perde o valor. Fica só mais conservador, nunca mais permissivo;
 *   - qualquer outra coisa (ausente, 0, texto, fracionário) = recusa.
 * O `attempt` do manifesto é o de quando o run ESCREVEU (sempre 1) e não entra
 * na conta: só o que o GitHub diz agora. Devolve os ids que ficam FORA do livro.
 *
 * O restaurado com fonteNoLivro true TEM de constar dos escritores do próprio
 * manifesto (todo run se registra ao restaurar, então o artefato dele o cita):
 * sem isso a confirmação por API abaixo nunca o tocaria, e um artefato forjado
 * poria o id dele em runsDoLivro de graça.
 */
async function confirmarEscritores({ rodarGh, manifesto, escolha, runs, ctx }) {
  const restaurado = escolha.runId;
  const criadoRestaurado = instante(
    runs.find((r) => r.id === restaurado)?.created_at,
  );
  const posteriores = new Set(escolha.posteriores);
  const ids = [...new Set(manifesto.escritores.map((e) => e.runId))];
  if (escolha.fonteNoLivro && !ids.includes(restaurado))
    recusar("ESCRITOR_NAO_CONFIRMADO", { run: restaurado });
  const foraDoLivro = [];
  for (const id of ids) {
    if (id === ctx.runIdAtual || posteriores.has(id))
      recusar("ESCRITOR_NAO_CONFIRMADO", { run: id });
    if (id === restaurado && !escolha.fonteNoLivro) continue;
    let run;
    try {
      run = await lerApi(rodarGh, `repos/${REPO_DA_FROTA}/actions/runs/${id}`);
    } catch (e) {
      if (e instanceof FalhaDoGh && e.http404)
        recusar("ESCRITOR_NAO_CONFIRMADO", { run: id });
      throw e;
    }
    // o restaurado com fonteNoLivro true só vale na tentativa 1 (re-run dele seria fonteNoLivro false)
    const reRun =
      id !== restaurado &&
      Number.isSafeInteger(run?.run_attempt) &&
      run.run_attempt > 1;
    if (
      !ehObjeto(run) ||
      run.id !== id ||
      !ehDestaVersao(run, ctx) ||
      run.status !== "completed" ||
      !(run.run_attempt === 1 || reRun) ||
      !(id === restaurado || instante(run.created_at) < criadoRestaurado)
    )
      recusar("ESCRITOR_NAO_CONFIRMADO", { run: id });
    if (reRun) foraDoLivro.push(id);
  }
  return foraDoLivro;
}

/**
 * Baixa o artefato para `tmp`, confere tudo e copia para `destino`. Devolve o
 * manifesto lido e os escritores re-run (`foraDoLivro`). Qualquer recusa depois
 * da primeira gravação desfaz o destino.
 */
async function baixarConferirECopiar({
  rodarGh,
  fs,
  tmp,
  destino,
  feito,
  escolha,
  artefatos,
  runs,
  ctx,
}) {
  const nomeDoArtefato_ = escolha.artefato.nome;
  const registro = artefatos.find(
    (a) => a.id === escolha.artefato.id && a.name === nomeDoArtefato_,
  );
  const tamanho = registro?.size_in_bytes;
  if (
    !Number.isSafeInteger(tamanho) ||
    tamanho < 0 ||
    tamanho > TAMANHO_MAXIMO_DO_ARTEFATO
  )
    recusar("ARTEFATO_GRANDE_DEMAIS", { run: escolha.runId });

  try {
    await rodarGh(
      [
        "run",
        "download",
        String(escolha.runId),
        "--repo",
        REPO_DA_FROTA,
        "--name",
        nomeDoArtefato_,
        "--dir",
        tmp,
      ],
      { timeout: 180_000 },
    );
  } catch {
    recusar("DOWNLOAD_FALHOU", { run: escolha.runId });
  }

  // 1. o que veio é só a lista branca, sem link, e o manifesto o descreve inteiro
  let raiz;
  let nomes;
  try {
    raiz = raizDoDownload(tmp, nomeDoArtefato_);
    nomes = nomesDaPasta(raiz);
  } catch (e) {
    if (e?.codigo === "ARTEFATO_RECUSADO") return recusar("ARTEFATO_ESTRANHO");
    return recusar("DOWNLOAD_FALHOU", { run: escolha.runId });
  }
  let manifesto;
  try {
    manifesto = lerManifesto(path.join(raiz, ARQUIVO_DO_MANIFESTO), {
      sha: ctx.sha,
      runId: escolha.runId,
    });
  } catch (e) {
    if (
      e?.codigo === "MANIFESTO_ILEGIVEL" ||
      e?.codigo === "MANIFESTO_NAO_BATE"
    )
      return recusar(e.codigo);
    throw e;
  }
  const listados = Object.keys(manifesto.arquivos).sort();
  const presentes = [...nomes].sort();
  if (
    listados.length !== presentes.length ||
    !listados.every((n, i) => n === presentes[i])
  )
    recusar("MANIFESTO_NAO_BATE");
  // pasta vazia gera manifesto válido e vazio: não restauraria nada
  if (!listados.includes(ARQUIVO_DO_DIARIO)) recusar("ARTEFATO_SEM_DIARIO");
  if (!listados.includes(ARQUIVO_DO_LIVRO)) recusar("ARTEFATO_SEM_LIVRO");

  // 2. a proveniência: cada escritor é um frota.yml desta versão (API); os que
  // viraram re-run depois de terminar ficam fora de runsDoLivro
  const foraDoLivro = await confirmarEscritores({
    rodarGh,
    manifesto,
    escolha,
    runs,
    ctx,
  });

  // 3. a cópia: cada arquivo é lido UMA vez, conferido e gravado; falha desfaz
  try {
    if (listados.some((n) => RE_LOG.test(n))) {
      fs.mkdirSync(path.join(destino, PASTA_DOS_LOGS));
      feito.pastaLogs = true;
    }
    for (const rel of listados) {
      const esperado = manifesto.arquivos[rel];
      const origem = path.join(raiz, ...rel.split("/"));
      if (fsNode.lstatSync(origem).size !== esperado.bytes)
        recusar("MANIFESTO_NAO_BATE");
      const bytes = lerBytesDoArtefato(origem, rel, esperado.bytes);
      if (sha256(bytes) !== esperado.sha256) recusar("MANIFESTO_NAO_BATE");
      const alvo = path.join(destino, ...rel.split("/"));
      gravarNovo(fs, alvo, bytes, (a) => feito.arquivos.push(a));
    }
  } catch (e) {
    // quem chama (o catch de restaurarParaOJob) desfaz o destino
    if (e instanceof Recusa) throw e;
    if (e?.codigo === "ARTEFATO_RECUSADO") return recusar("ARTEFATO_ESTRANHO");
    return recusar("GRAVACAO_FALHOU");
  }
  return { manifesto, foraDoLivro };
}

const apagarPastaPadrao = (dir) => {
  fsNode.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
};

/**
 * Restaura diário, livro e logs do run anterior da MESMA versão para `destino`
 * (a pasta do job, que tem de estar vazia ou não existir), abre o livro v2 e
 * registra o run atual como escritor. É o que o job chama no começo.
 *
 * Entrada:
 *   rodarGh   (args, { timeout }) → Promise do texto de saída; o `gh` do job
 *   sha       40 hex minúsculos (a versão), base (o ramo), runIdAtual (o
 *             GITHUB_RUN_ID: texto decimal ou número)
 *   destino   a pasta do job ($RUNNER_TEMP/frota)
 *   relogio   { agora() ms } (padrão Date.now); fs, criarPastaTemporaria e
 *             apagarPasta existem para os testes
 *
 * Saída (nunca lança por causa do que lê: erro conhecido ou não, é RECUSA):
 *   { estado: "RESTAURADO", runId, fonteNoLivro, artefato, posteriores,
 *     escritores, foraDoLivro, proveniencia: { runId, fonteNoLivro, escritores },
 *     runsDoLivro, livro }
 *   { estado: "DESCONFIADO", motivo, posteriores, escritores: [],
 *     foraDoLivro: [], proveniencia: null, runsDoLivro: [atual], livro }
 *                                                        (nada a restaurar)
 *   { estado: "RECUSA", motivo, detalhe? }   (job sai com código 2; destino intocado)
 * `livro` é o livro v2 ABERTO (em destino/livro.json), com o run atual já
 * registrado como escritor { runId, attempt: 1 }: quem recebe é dono dele e o
 * encerra. `proveniencia` é a forma que o deps-do-job.mjs (T6r) aceita:
 * runsDoLivro vem SÓ dela, nunca de variável de ambiente. `escritores` é a
 * lista INTEIRA do manifesto (igual à do livro); `foraDoLivro` são os ids dos
 * escritores que viraram re-run no GitHub depois de terminar: não constam da
 * `proveniencia`, nem de `runsDoLivro` (contam como apply sem loja, regra d).
 *
 * Não é idempotente de propósito: rodar de novo sobre um destino já restaurado
 * é DESTINO_NAO_VAZIO e nada muda.
 */
export async function restaurarParaOJob({
  rodarGh,
  sha,
  base,
  runIdAtual,
  destino,
  relogio = { agora: () => Date.now() },
  fs = fsNode,
  criarPastaTemporaria = () =>
    fsNode.mkdtempSync(path.join(os.tmpdir(), "frota-restaurar-")),
  apagarPasta = apagarPastaPadrao,
} = {}) {
  if (typeof rodarGh !== "function")
    throw new TypeError("restaurarParaOJob: sem o gh");
  if (typeof destino !== "string" || destino === "")
    throw new TypeError("restaurarParaOJob: sem a pasta de destino");
  if (typeof relogio?.agora !== "function")
    throw new TypeError("restaurarParaOJob: sem relógio");

  let livro = null;
  // o que ESTA restauração criou no destino (para desfazer só isso)
  const feito = { arquivos: [], pastaLogs: false };
  try {
    const atual = runIdDoJob(runIdAtual);
    const agoraMs = relogio.agora();
    const ctx = { sha, base, runIdAtual: atual, agoraMs };
    if (!contextoValido(ctx)) recusar("CONTEXTO_INVALIDO");

    prepararDestino(fs, destino);

    // 1. a lista de TODOS os frota.yml (sem filtro de ramo nem de SHA)
    const runs = await lerRunsDaFrota({ rodarGh, sha });
    const daVersao = runs.filter(
      (r) => ehIdDeRun(r.id) && r.id !== atual && ehDestaVersao(r, ctx),
    );
    if (daVersao.length > RUNS_DA_VERSAO_MAXIMOS)
      recusar("RUNS_DEMAIS_NA_VERSAO");
    const artefatos = [];
    for (const r of daVersao)
      artefatos.push(
        ...(await lerPaginas(
          rodarGh,
          `repos/${REPO_DA_FROTA}/actions/runs/${r.id}/artifacts`,
          "artifacts",
          PAGINAS_MAXIMAS_DE_ARTEFATOS,
        )),
      );

    // 2. o run de onde restaurar (T6i)
    const escolha = escolherRestauracao(runs, artefatos, ctx);
    if (escolha.estado === "RECUSA")
      return {
        estado: "RECUSA",
        motivo: escolha.motivo,
        detalhe: escolha.detalhe,
      };

    let manifesto = null;
    let foraDoLivro = [];
    if (escolha.estado === "RESTAURAR") {
      const tmp = criarPastaTemporaria();
      try {
        ({ manifesto, foraDoLivro } = await baixarConferirECopiar({
          rodarGh,
          fs,
          tmp,
          destino,
          feito,
          escolha,
          artefatos,
          runs,
          ctx,
        }));
      } finally {
        try {
          apagarPasta(tmp);
        } catch {
          /* sobra a pasta temporária; a decisão não depende dela */
        }
      }
    }

    // 3. o livro v2 aberto: o do artefato, ou um vazio; e o run atual como escritor
    const caminhoDoLivro = path.join(destino, ARQUIVO_DO_LIVRO);
    // o livro.json que o criarLivro vier a CRIAR é nosso (o do artefato já está em feito)
    if (!existe(fs, caminhoDoLivro)) feito.arquivos.push(caminhoDoLivro);
    try {
      livro = criarLivro({
        caminho: path.join(destino, ARQUIVO_DO_LIVRO),
        relogio,
        fs,
      });
    } catch (e) {
      if (e?.codigo === "LIVRO_ILEGIVEL") recusar("LIVRO_ILEGIVEL");
      throw e;
    }
    if (
      manifesto !== null &&
      !mesmosEscritores(livro.escritores(), manifesto.escritores)
    )
      recusar("ESCRITORES_NAO_BATEM");
    try {
      livro.registrarEscritor({ runId: atual, attempt: 1 });
    } catch (e) {
      recusar("ESCRITOR_ATUAL_RECUSADO", { codigo: String(e?.codigo ?? "") });
    }

    const posteriores = [...escolha.posteriores];
    if (escolha.estado === "DESCONFIADO")
      return {
        estado: "DESCONFIADO",
        motivo: escolha.motivo,
        posteriores,
        escritores: [],
        foraDoLivro: [],
        proveniencia: null,
        runsDoLivro: runsDoLivroDaRestauracao({
          runIdAtual: atual,
          restaurado: null,
        }),
        livro,
      };
    const escritores = manifesto.escritores.map((e) => ({ ...e }));
    // a proveniência (o que o deps-do-job usa para o runsDoLivro dele) já NÃO leva os
    // escritores re-run: é só aqui que eles saem, e os dois cálculos chegam ao mesmo
    // conjunto. A comparação livro = manifesto (acima) usou a lista inteira.
    const proveniencia = {
      runId: escolha.runId,
      fonteNoLivro: escolha.fonteNoLivro,
      escritores: escritores
        .filter((e) => !foraDoLivro.includes(e.runId))
        .map((e) => ({ ...e })),
    };
    return {
      estado: "RESTAURADO",
      runId: escolha.runId,
      fonteNoLivro: escolha.fonteNoLivro,
      artefato: { ...escolha.artefato },
      posteriores,
      escritores,
      foraDoLivro: [...foraDoLivro],
      proveniencia,
      runsDoLivro: runsDoLivroDaRestauracao({
        runIdAtual: atual,
        restaurado: proveniencia,
      }),
      livro,
    };
  } catch (e) {
    // qualquer recusa: o livro solta o caminho e o destino volta a ficar vazio
    try {
      livro?.encerrar();
    } catch {
      /* já encerrado */
    }
    desfazerDestino(fs, destino, feito);
    if (e instanceof Recusa)
      return {
        estado: "RECUSA",
        motivo: e.motivo,
        ...(e.detalhe ? { detalhe: e.detalhe } : {}),
      };
    if (e instanceof FalhaDoGh)
      return { estado: "RECUSA", motivo: "GITHUB_NAO_RESPONDEU" };
    return {
      estado: "RECUSA",
      motivo: "ERRO_INESPERADO",
      detalhe: { erro: String(e?.name ?? "Error") },
    };
  }
}
