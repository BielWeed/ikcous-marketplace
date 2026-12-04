/**
 * entradas.mjs — as entradas do job da frota, validadas ANTES de tudo
 * (01/12/2026, tarefa T6c da SPEC-T6-FROTA-NO-JOB-01-12, §1.1 e D7).
 *
 * POR QUE EXISTE: o job da frota (workflow frota.yml, T7) publica uma versão
 * em todas as lojas. Qualquer entrada fora da regra tem de parar o job com
 * código 2 antes de qualquer leitura de rede — e esta função é essa porta.
 * Ela é PURA: recebe o objeto de ambiente (a T6v passa `process.env`), não
 * lê `process.env` sozinha, não faz rede, não muda o objeto recebido.
 *
 * O QUE DEVOLVE:
 *   { ok: true, entradas }  com os inputs já convertidos (sha, shaAnterior,
 *                           canarioProva, loginConferido, resolucoes, emVoo)
 *                           e os metadados do run (runId, attempt, actor,
 *                           pasta = RUNNER_TEMP, a pasta de trabalho);
 *   { ok: false, codigo: 2, motivo }  na PRIMEIRA regra que falha.
 * Os TOKENS (GH_TOKEN, SUPABASE_ACCESS_TOKEN_LOJAS) só têm a presença
 * conferida: o valor nunca sai daqui — fica no ambiente para quem o usa.
 *
 * A MENSAGEM DE RECUSA diz o campo e a regra, e NUNCA o valor recebido (nem
 * de input, nem de token): o motivo vai para o log do job, e um input é
 * texto livre de quem disparou. Nem a mensagem do JSON.parse entra (o V8
 * cita trechos do texto lido).
 *
 * D7: `GITHUB_RUN_ATTEMPT` diferente de "1" é recusado SEMPRE, e é a
 * primeira regra conferida — o re-run reaproveita os inputs originais e
 * divide o mesmo run_id; retomar = disparar de novo.
 *
 * O QUE NÃO É DAQUI: o sha contra o topo vivo do ramo e o sha_anterior
 * contra o canário (T6v), e as resoluções contra o diário restaurado (T6o).
 * Aqui só a forma.
 */

import { COMOS_DO_RESOLVER } from "../diario.mjs";
import { REPO_DA_FROTA } from "../esperar.mjs";
import { JANELA_MAXIMA } from "../frota.mjs";
import { ehIdDoLivro } from "../livro.mjs";

export const CODIGO_DE_ENTRADA_INVALIDA = 2;
export const RAMO_DA_FROTA = "refs/heads/claude/app-major-upgrade-wmc8x2";
/**
 * O GITHUB_WORKFLOW_REF exato (owner/repo/caminho@ref, como o GitHub o
 * preenche): outro repo, outro arquivo com frota.yml no nome, outra ref ou
 * tag não passam — comparação inteira, nunca "contém" (decisão da hub, T6c).
 */
export const WORKFLOW_DA_FROTA = `${REPO_DA_FROTA}/.github/workflows/frota.yml@${RAMO_DA_FROTA}`;
/** Padrão da escala 300 (T54-02): 10 lojas ao mesmo tempo; o teto segue 10 (fila Docker). */
export const EM_VOO_PADRAO = 10;
export const EM_VOO_MAXIMO = JANELA_MAXIMA;
export const MAXIMO_DE_RESOLUCOES = 20;
export const MAXIMO_DO_MOTIVO = 500;
export const MINIMO_DO_TOKEN_DAS_LOJAS = 16;

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_INTEIRO_POSITIVO = /^[1-9][0-9]*$/;
/** 1 ou 2 dígitos sem zero à esquerda; a faixa 1..EM_VOO_MAXIMO vem depois. */
const RE_EM_VOO = /^[1-9][0-9]?$/;
/** `<ref>#<n>`: o ref de 20 letras e o número do disparo (diario.mjs). */
const RE_ID_DA_RESOLUCAO = /^[a-z]{20}#[1-9][0-9]*$/;
const CHAVES_DA_RESOLUCAO = ["como", "id", "motivo"];

/** Recusa que se lança dentro da validação e vira o `{ ok: false }`. */
class EntradaInvalida extends Error {}

function exigir(condicao, campo, regra) {
  if (!condicao) throw new EntradaInvalida(`${campo}: ${regra}`);
}

/** O valor de texto do campo; `undefined` se ausente; outro tipo = recusa. */
function texto(env, campo) {
  // eslint-disable-next-line security/detect-object-injection -- `campo` é sempre um nome fixo deste arquivo.
  const v = env[campo];
  if (v === undefined) return undefined;
  exigir(typeof v === "string", campo, "precisa ser texto");
  return v;
}

function presente(env, campo) {
  const v = texto(env, campo);
  exigir(
    v !== undefined && v.trim() !== "",
    campo,
    "precisa estar presente e não vazio",
  );
  return v;
}

/** Inteiro positivo seguro escrito em decimal, sem sinal, zero à esquerda nem espaço. */
function inteiroPositivo(v) {
  if (typeof v !== "string" || !RE_INTEIRO_POSITIVO.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

function validarAmbiente(env) {
  // D7 primeiro: com re-run, nenhuma outra entrada importa.
  exigir(
    texto(env, "GITHUB_RUN_ATTEMPT") === "1",
    "GITHUB_RUN_ATTEMPT",
    "só a primeira tentativa (1) roda; re-run é recusado sempre (D7) — dispare de novo",
  );
  exigir(
    texto(env, "GITHUB_EVENT_NAME") === "workflow_dispatch",
    "GITHUB_EVENT_NAME",
    "o job só roda por workflow_dispatch",
  );
  exigir(
    texto(env, "GITHUB_REF") === RAMO_DA_FROTA,
    "GITHUB_REF",
    `o job só roda no ramo ${RAMO_DA_FROTA}`,
  );
  exigir(
    texto(env, "GITHUB_REPOSITORY") === REPO_DA_FROTA,
    "GITHUB_REPOSITORY",
    `o job só roda no repositório ${REPO_DA_FROTA}`,
  );
  exigir(
    texto(env, "GITHUB_WORKFLOW_REF") === WORKFLOW_DA_FROTA,
    "GITHUB_WORKFLOW_REF",
    // a regra pelos nomes, sem o texto esperado inteiro: um valor recebido
    // que é pedaço dele apareceria ecoado na mensagem
    "precisa ser exatamente <REPO_DA_FROTA>/.github/workflows/frota.yml@<RAMO_DA_FROTA>",
  );
  const runId = inteiroPositivo(texto(env, "GITHUB_RUN_ID"));
  exigir(
    runId !== null,
    "GITHUB_RUN_ID",
    "precisa ser um inteiro positivo seguro",
  );
  const actor = presente(env, "GITHUB_ACTOR");
  const pasta = presente(env, "RUNNER_TEMP");
  presente(env, "GH_TOKEN");
  const tokenDasLojas = presente(env, "SUPABASE_ACCESS_TOKEN_LOJAS");
  exigir(
    tokenDasLojas.length >= MINIMO_DO_TOKEN_DAS_LOJAS,
    "SUPABASE_ACCESS_TOKEN_LOJAS",
    `precisa ter pelo menos ${MINIMO_DO_TOKEN_DAS_LOJAS} caracteres`,
  );
  return { runId, attempt: 1, actor, pasta };
}

function validarResolucoes(env) {
  const campo = "FROTA_RESOLUCOES";
  const bruto = texto(env, campo);
  // Ausente, "" e só espaços valem o mesmo: lista vazia. `resolucoes: ""`
  // explícito chega aqui como "" (o passo de validação do frota.yml só confere
  // a variável quando ela é não vazia), e nunca pode quebrar o job.
  if (bruto === undefined || bruto.trim() === "") return [];
  let lido;
  try {
    lido = JSON.parse(bruto);
  } catch {
    // a mensagem do JSON.parse cita o texto lido: fica de fora de propósito
    throw new EntradaInvalida(`${campo}: não é JSON que se leia`);
  }
  exigir(Array.isArray(lido), campo, "precisa ser uma lista JSON");
  exigir(
    lido.length <= MAXIMO_DE_RESOLUCOES,
    campo,
    `no máximo ${MAXIMO_DE_RESOLUCOES} itens`,
  );
  const vistos = new Set();
  return lido.map((item, i) => {
    const onde = `${campo}[${i}]`;
    exigir(
      item !== null && typeof item === "object" && !Array.isArray(item),
      onde,
      "cada item precisa ser um objeto {id, como, motivo}",
    );
    exigir(
      Object.keys(item).sort().join(",") === CHAVES_DA_RESOLUCAO.join(","),
      onde,
      "as chaves precisam ser exatamente id, como e motivo",
    );
    const { id, como, motivo } = item;
    exigir(
      typeof id === "string" && RE_ID_DA_RESOLUCAO.test(id),
      `${onde}.id`,
      "precisa ser <ref>#<n> (ref de 20 letras minúsculas, n inteiro positivo)",
    );
    exigir(!vistos.has(id), `${onde}.id`, "repetido em outro item da lista");
    vistos.add(id);
    exigir(
      typeof como === "string" && COMOS_DO_RESOLVER.includes(como),
      `${onde}.como`,
      `precisa ser ${COMOS_DO_RESOLVER.join(", ")}`,
    );
    exigir(
      typeof motivo === "string" &&
        motivo.trim() !== "" &&
        motivo.length <= MAXIMO_DO_MOTIVO,
      `${onde}.motivo`,
      `precisa ser um texto de 1 a ${MAXIMO_DO_MOTIVO} caracteres`,
    );
    return { id, como, motivo };
  });
}

function validarInputs(env) {
  const sha = texto(env, "FROTA_SHA");
  exigir(
    sha !== undefined && RE_SHA.test(sha),
    "FROTA_SHA",
    "precisa ter 40 caracteres hexadecimais minúsculos",
  );
  exigir(
    sha === texto(env, "GITHUB_SHA"),
    "FROTA_SHA",
    "precisa ser o mesmo SHA deste run (GITHUB_SHA)",
  );
  const shaAnterior = texto(env, "FROTA_SHA_ANTERIOR");
  exigir(
    shaAnterior !== undefined && RE_SHA.test(shaAnterior),
    "FROTA_SHA_ANTERIOR",
    "precisa ter 40 caracteres hexadecimais minúsculos",
  );
  exigir(
    shaAnterior !== sha,
    "FROTA_SHA_ANTERIOR",
    "precisa ser diferente de FROTA_SHA",
  );
  const canarioProva = inteiroPositivo(texto(env, "FROTA_CANARIO_PROVA"));
  exigir(
    canarioProva !== null && !ehIdDoLivro(canarioProva),
    "FROTA_CANARIO_PROVA",
    "precisa ser o id (inteiro positivo seguro) de um run real do GitHub, fora do espaço do livro",
  );
  // choice nao/sim: só o texto exato "sim" vale; o resto é "não conferido".
  const loginConferido = texto(env, "FROTA_LOGIN_CONFERIDO") === "sim";
  const resolucoes = validarResolucoes(env);
  const emVooBruto = texto(env, "FROTA_EM_VOO");
  const emVoo =
    emVooBruto === undefined || emVooBruto === ""
      ? EM_VOO_PADRAO
      : RE_EM_VOO.test(emVooBruto)
        ? Number(emVooBruto)
        : 0;
  exigir(
    emVoo >= 1 && emVoo <= EM_VOO_MAXIMO,
    "FROTA_EM_VOO",
    `precisa ser um inteiro de 1 a ${EM_VOO_MAXIMO}`,
  );
  return { sha, shaAnterior, canarioProva, loginConferido, resolucoes, emVoo };
}

/**
 * Lê e valida as entradas do job (inputs FROTA_* e o ambiente do GitHub).
 * @param {Record<string, unknown>} env  o ambiente (a T6v passa process.env)
 * @returns {{ok: true, entradas: object} | {ok: false, codigo: 2, motivo: string}}
 */
export function lerEntradasDoJob(env) {
  try {
    exigir(
      env !== null && typeof env === "object",
      "ambiente",
      "precisa ser um objeto de variáveis",
    );
    const ambiente = validarAmbiente(env);
    const inputs = validarInputs(env);
    return { ok: true, entradas: { ...inputs, ...ambiente } };
  } catch (e) {
    if (!(e instanceof EntradaInvalida)) throw e;
    return {
      ok: false,
      codigo: CODIGO_DE_ENTRADA_INVALIDA,
      motivo: `entradas do job: ${e.message}`,
    };
  }
}
