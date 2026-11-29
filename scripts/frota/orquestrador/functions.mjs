/**
 * functions.mjs — as edge functions de UMA loja, depois do banco PRONTO
 * (29/11/2026, tarefa 11 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11; D-1 do
 * sócio: a frota publica functions, falha não repete sozinha).
 *
 * O QUE PUBLICAR (functionsDaRelease, uma vez por release): o fecho de
 * importações de cada function entre o SHA anterior e o da release, pela régua
 * do portão (arquivosEsperados + classificarFuncao de publicar-release.mjs:
 * o pacote do SHA anterior faz o papel do "baixado do ar"), mais a function
 * cujo verify_jwt mudou no config.toml (só o deploy aplica o verify_jwt).
 *
 * PARA UMA LOJA (publicarFunctionsDaLoja, chamada pela loja.mjs SÓ com o banco
 * pronto — banco → functions → front): antes de qualquer disparo, PARA se uma
 * function não é publicável pelo canal (FORA_DO_CANAL), não tem prova de boot
 * (SEM_PROVA_DE_BOOT) ou o topo do ramo tem functions/config diferentes da
 * release (TOPO_DIFERENTE). Depois, UMA function por vez:
 *   disparo do publicar-functions.yml com aquele nome (o `disparar` da loja:
 *   anota no diário → disparar.mjs → espera) → o verify_jwt no ar tem de ser
 *   o do config.toml do SHA (VERIFY_JWT; o workflow nunca recebe flag) → a
 *   prova de boot (prova-de-boot.mjs).
 * Qualquer problema PARA a loja antes da function seguinte, com
 * `function` e `comandoDeVolta` (republicar a partir do SHA anterior: as
 * linhas para colar e o disparo), que NUNCA é executado aqui.
 *
 * RETOMADA: a function cuja publicação o diário já tem como SUCESSO nesta
 * execução não se publica de novo — só se prova outra vez (a prova é só
 * leitura e a chamada é inofensiva). O run em voo a loja.mjs já esperou (o
 * mesmo id) antes de chegar aqui.
 */

import {
  arquivosEsperados,
  classificarFuncao,
  verifyJwtDoConfig,
} from "../publicar-release.mjs";
import { CHAMADAS_INOFENSIVAS, provarBoot } from "./prova-de-boot.mjs";

export const WORKFLOW_DAS_FUNCTIONS = "publicar-functions.yml";
/** A etapa no diário (a mesma de ETAPAS_DE_CONSERTO do portão). */
export const ETAPA_DAS_FUNCTIONS = "publicar-functions";

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_FUNCAO = /^[a-z][a-z0-9-]+$/;
const CONFIG = "supabase/config.toml";

/** O verify_jwt de `nome` num config.toml lido (sem bloco: true, o padrão do Supabase). */
const verifyJwtDe = (mapa, nome) =>
  new Map(Object.entries(mapa)).get(nome) ?? true;

/**
 * As functions que a release muda, na ordem de `funcoesDoSha`:
 * [{ nome, motivo }]. `lerArquivoNoSha(sha, caminho)` → texto ou null (o
 * leitor do portão, síncrono).
 */
export function functionsDaRelease({
  sha,
  shaAnterior,
  funcoesDoSha,
  lerArquivoNoSha,
}) {
  if (!RE_SHA.test(String(sha)) || !RE_SHA.test(String(shaAnterior)))
    throw new Error(
      "functionsDaRelease: sha e shaAnterior precisam ter 40 hex",
    );
  if (!Array.isArray(funcoesDoSha))
    throw new Error("functionsDaRelease: funcoesDoSha precisa ser uma lista");
  if (typeof lerArquivoNoSha !== "function")
    throw new Error("functionsDaRelease: sem lerArquivoNoSha");
  const ler = (s, c) => {
    const v = lerArquivoNoSha(s, c);
    if (v !== null && typeof v !== "string")
      throw new Error(
        `functionsDaRelease: lerArquivoNoSha devolveu ${typeof v} para ${c} (precisa ser texto ou null, na hora)`,
      );
    return v;
  };
  const vjAnterior = verifyJwtDoConfig(ler(shaAnterior, CONFIG));
  const vjRelease = verifyJwtDoConfig(ler(sha, CONFIG));
  const mudam = [];
  for (const nome of funcoesDoSha) {
    const motivos = [];
    const doSha = arquivosEsperados(nome, (c) => ler(sha, c));
    const doAnterior = arquivosEsperados(nome, (c) => ler(shaAnterior, c));
    // o pacote do SHA anterior no papel do "baixado do ar" (só o que existe)
    const publicado = new Map(
      [...doAnterior].filter(([, conteudo]) => conteudo !== null),
    );
    const c = classificarFuncao(publicado, doSha, doAnterior);
    if (c.estado === "NAO_PRONTA") motivos.push(c.divergentes.join(", "));
    const antes = verifyJwtDe(vjAnterior, nome);
    const agora = verifyJwtDe(vjRelease, nome);
    if (antes !== agora)
      motivos.push(`verify_jwt ${antes} → ${agora} no config.toml`);
    if (motivos.length) mudam.push({ nome, motivo: motivos.join("; ") });
  }
  return mudam;
}

/**
 * O caminho de volta de UMA function: republicar a partir do SHA anterior pelo
 * mesmo workflow (o verify_jwt sai do config.toml daquele commit). O dispatch
 * pede um ramo, e o workflow exige expected_sha igual ao commit do run: as
 * linhas criam um ramo no SHA anterior e disparam nele. Só texto e dado —
 * nada aqui executa.
 */
export function comandoDeVolta({ shaAnterior, projeto, funcao }) {
  if (!RE_SHA.test(String(shaAnterior)))
    throw new Error("comandoDeVolta: shaAnterior precisa ter 40 hex");
  const ramo = `volta-functions/${shaAnterior.slice(0, 12)}`;
  const disparo = {
    workflow: WORKFLOW_DAS_FUNCTIONS,
    ref: ramo,
    inputs: { projeto, functions: funcao, expected_sha: shaAnterior },
  };
  return {
    linhas: [
      `git push origin ${shaAnterior}:refs/heads/${ramo}`,
      [
        `gh workflow run ${WORKFLOW_DAS_FUNCTIONS} --ref "${ramo}"`,
        ...Object.entries(disparo.inputs).map(([k, v]) => `-f "${k}=${v}"`),
      ].join(" "),
    ],
    disparo,
  };
}

/**
 * Publica e prova as `release.functions` na loja. Recebe da loja.mjs o
 * `disparar(passo, disparo)` (→ { runId } ou { parada }) e o `parar(motivo,
 * detalhe, { passo, evidencia })`; `passos` é a lista da loja (acrescenta a
 * prova de cada function). Devolve null (todas publicadas e provadas) ou a
 * PARADA, com `function` e, depois de qualquer disparo, `comandoDeVolta`.
 */
export async function publicarFunctionsDaLoja({
  loja,
  canal,
  release,
  deps,
  provaDeBoot,
  diario,
  relogio,
  disparar,
  parar,
  passos,
}) {
  const { functions, shaAnterior, contexto } = release;
  if (!functions.length) return null;
  const passoDe = (nome) => ({
    etapa: ETAPA_DAS_FUNCTIONS,
    consulta: null,
    nota: `publicar a function ${nome} (banco já pronto)`,
  });
  const pararCom = (
    motivo,
    detalhe,
    nome,
    { evidencia = {}, volta = false } = {},
  ) => ({
    ...parar(motivo, detalhe, { passo: passoDe(nome), evidencia }),
    function: nome,
    ...(volta
      ? {
          comandoDeVolta: comandoDeVolta({
            shaAnterior,
            projeto: canal.functions,
            funcao: nome,
          }),
        }
      : {}),
  });

  // ----------------------------------------- antes de qualquer disparo
  const publicaveis = new Set(canal.functionsPublicaveis ?? []);
  const fora = functions.find((n) => !publicaveis.has(n));
  if (fora)
    return pararCom(
      "FORA_DO_CANAL",
      `a function ${fora} mudou na release, mas o canal ${canal.functions} só publica ${[...publicaveis].join(", ") || "(nenhuma declarada)"} — decisão do dono antes de publicar`,
      fora,
    );
  const semProva = functions.find(
    (n) => !Object.hasOwn(CHAMADAS_INOFENSIVAS, n),
  );
  if (semProva)
    return pararCom(
      "SEM_PROVA_DE_BOOT",
      `a function ${semProva} não tem chamada inofensiva conhecida (prova-de-boot.mjs): sem prova de boot a frota não a publica sozinha — um humano publica e prova`,
      semProva,
    );
  if (
    !RE_SHA.test(String(contexto.topo)) ||
    contexto.topoFunctionsIgual !== true
  )
    return pararCom(
      "TOPO_DIFERENTE",
      `o topo ${contexto.topo ?? "(não lido)"} de ${contexto.ramo} tem functions ou config.toml diferentes da release: nenhuma function sai dele`,
      functions[0],
    );

  // as já publicadas nesta execução (retomada): não se publicam de novo
  const doDiario = diario.estado().lojas?.[loja.ref]?.disparos ?? [];
  const publicadaEm = new Map();
  for (const d of doDiario)
    if (
      d.workflow === WORKFLOW_DAS_FUNCTIONS &&
      d.situacao === "TERMINOU" &&
      d.resultado?.estado === "SUCESSO"
    )
      publicadaEm.set(d.inputs.functions, Date.parse(d.disparadoEm));

  // ----------------------------------------------- uma function por vez
  for (const nome of functions) {
    if (!RE_FUNCAO.test(nome))
      throw new Error(
        `publicarFunctionsDaLoja: nome de function inválido ${nome}`,
      );
    // o verify_jwt é SEMPRE o do config.toml do SHA da release
    const verifyJwt = verifyJwtDe(contexto.verifyJwt ?? {}, nome);
    let desdeMs = publicadaEm.get(nome);
    const retomada = desdeMs !== undefined;
    if (!retomada) {
      desdeMs = relogio.agora();
      const r = await disparar(passoDe(nome), {
        workflow: WORKFLOW_DAS_FUNCTIONS,
        ref: contexto.ramo,
        inputs: {
          projeto: canal.functions,
          functions: nome,
          expected_sha: contexto.topo,
        },
      });
      if (r.parada)
        return {
          ...r.parada,
          function: nome,
          comandoDeVolta: comandoDeVolta({
            shaAnterior,
            projeto: canal.functions,
            funcao: nome,
          }),
        };
    }

    let noAr;
    try {
      noAr = await deps.listarFuncoes(loja.ref);
    } catch (e) {
      return pararCom(
        "LEITURA_FALHOU",
        `as functions no ar não foram listadas depois de publicar ${nome}: ${String(e?.message ?? e).slice(0, 300)}`,
        nome,
        { volta: true },
      );
    }
    const viva = (Array.isArray(noAr) ? noAr : []).find(
      (f) => f?.slug === nome,
    );
    if (!viva)
      return pararCom(
        "NAO_PUBLICADA",
        `o run publicou, mas ${nome} não aparece entre as functions no ar`,
        nome,
        { volta: true },
      );
    if (viva.verify_jwt !== verifyJwt)
      return pararCom(
        "VERIFY_JWT",
        `${nome} está no ar com verify_jwt ${viva.verify_jwt}, e o config.toml da release diz ${verifyJwt}`,
        nome,
        {
          evidencia: { noAr: viva.verify_jwt, configToml: verifyJwt },
          volta: true,
        },
      );

    const prova = await provarBoot({
      ref: loja.ref,
      funcao: nome,
      verifyJwt,
      desdeMs,
      chamar: provaDeBoot.chamar,
      lerLogs: provaDeBoot.lerLogs,
      relogio,
      ...(provaDeBoot.esperaDosLogsMs === undefined
        ? {}
        : { esperaDosLogsMs: provaDeBoot.esperaDosLogsMs }),
    });
    passos.push({
      etapa: "prova-de-boot",
      function: nome,
      ok: prova.ok,
      motivo: prova.motivo ?? null,
      retomada,
    });
    if (!prova.ok)
      return pararCom(
        prova.motivo,
        `a prova de boot de ${nome} deu ${prova.motivo}: a loja para, a function seguinte não sai, e nada se repete sozinho — o comando de volta republica ${nome} a partir de ${shaAnterior}`,
        nome,
        { evidencia: prova.evidencia, volta: true },
      );
  }
  return null;
}
