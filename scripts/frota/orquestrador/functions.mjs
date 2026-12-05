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
 * function da lista da frota não é publicável pelo canal, ou se uma que o
 * canal não publica está no ar com código ou verify_jwt diferente da release
 * (FORA_DO_CANAL; com a lista no ar ilegível no começo, esta segunda
 * conferência se refaz no fim, antes de qualquer PRONTA), não tem prova de boot
 * (SEM_PROVA_DE_BOOT) ou o topo do ramo tem functions/config diferentes da
 * release (TOPO_DIFERENTE). Depois, um GRUPO por vez:
 *   disparo do publicar-functions.yml com os nomes do grupo (o `disparar` da
 *   loja: anota no diário → disparar.mjs → espera) → uma listagem → para
 *   cada function, em ordem: o verify_jwt no ar tem de ser o do config.toml
 *   do SHA (VERIFY_JWT; o workflow nunca recebe flag) → a âncora → o código
 *   → a prova de boot (prova-de-boot.mjs).
 * OS GRUPOS (01/12/2026, tarefa 4 do PLANO-E1-01-12): no CANÁRIO, e na loja
 * sem a marca `canario` (o lado seguro), uma function por disparo — é ele
 * que prova a release, e a volta é de uma function só. Na loja COMUM
 * (`canario: false`), as com prova de boot que não são do login saem num
 * disparo só ("a,b,c", na ordem de `comProva`: o input já aceita lista), e
 * as do login (FUNCTIONS_DE_LOGIN) uma por disparo, depois. As sem prova
 * (manuais) nunca saem. N disparos por loja viram 1 (+ os do login).
 * Qualquer problema PARA a loja antes da function seguinte, com
 * `function` e `comandoDeVolta` (republicar a partir do SHA anterior: as
 * linhas para colar e o disparo), que NUNCA é executado aqui. A volta é do
 * GRUPO inteiro: as do lote saíram juntas, voltam juntas. R3 (01/12/2026,
 * tarefa 5 do PLANO-E1-01-12): ela republica do SHA anterior DA FROTA, e só
 * é volta de verdade na loja que servia esse SHA no ensaio (`shasServidos`
 * = [shaAnterior]); nas outras, `semVoltaAutomatica`: o texto diz que não há
 * volta automática e aponta o run da publicação, que registra no resumo o
 * que estava no ar ANTES.
 *
 * RETOMADA: a function cuja publicação o diário já tem como SUCESSO nesta
 * execução (sozinha ou num lote) não se publica de novo — só se prova outra
 * vez (a prova é só leitura e a chamada é inofensiva); a âncora é por
 * function (diario.mjs `publicacoes`). O run em voo a loja.mjs já esperou (o
 * mesmo id) antes de chegar aqui.
 */

import {
  DOWNLOADS_EM_PARALELO_POR_LOJA,
  arquivosEsperadosNoSha,
  classificarFuncao,
  mapearEmParalelo,
  verifyJwtDoConfig,
} from "../publicar-release.mjs";
import { REPO_DA_FROTA } from "./esperar.mjs";
import { CHAMADAS_INOFENSIVAS, provarBoot } from "./prova-de-boot.mjs";

export const WORKFLOW_DAS_FUNCTIONS = "publicar-functions.yml";
/** A etapa no diário (a mesma de ETAPAS_DE_CONSERTO do portão). */
export const ETAPA_DAS_FUNCTIONS = "publicar-functions";

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_FUNCAO = /^[a-z][a-z0-9-]+$/;
const CONFIG = "supabase/config.toml";
/**
 * As functions do LOGIN (o código por e-mail): nunca entram num lote — cada
 * uma sai sozinha, com a prova e a volta dela — e a release que muda uma
 * delas pausa a frota depois do canário (orquestrar-release.mjs).
 */
export const FUNCTIONS_DE_LOGIN = Object.freeze([
  "send-otp-email",
  "auth-send-email",
]);
/** Os nomes de um disparo de functions ("a,b,c" → [a, b, c]). */
const nomesDoDisparo = (d) =>
  String(d?.inputs?.functions ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);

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
    const doSha = arquivosEsperadosNoSha(lerArquivoNoSha, sha, nome, {
      onde: "functionsDaRelease",
    });
    const doAnterior = arquivosEsperadosNoSha(
      lerArquivoNoSha,
      shaAnterior,
      nome,
      { onde: "functionsDaRelease" },
    );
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
  // o repositório da frota, explícito nas duas linhas: o `origin` e o padrão
  // do gh são os do checkout de quem cola, que pode ser um fork ou um clone
  return {
    linhas: [
      `git push https://github.com/${REPO_DA_FROTA}.git ${shaAnterior}:refs/heads/${ramo}`,
      [
        `gh workflow run ${WORKFLOW_DAS_FUNCTIONS} --repo "${REPO_DA_FROTA}" --ref "${ramo}"`,
        ...Object.entries(disparo.inputs).map(([k, v]) => `-f "${k}=${v}"`),
      ].join(" "),
    ],
    repo: REPO_DA_FROTA,
    disparo,
  };
}

/**
 * R3: a loja NÃO servia o SHA anterior da frota (`shasServidos` do ensaio),
 * então republicar dele não devolve o que ela tinha. Nenhum comando: o texto
 * diz isso e aponta os `runs` que publicaram — cada um registra no resumo
 * ("No ar ANTES em <ref>") o que estava no ar antes do deploy, e é de lá que
 * um humano republica. Só texto e dado — nada aqui executa.
 */
export function semVoltaAutomatica({
  ref,
  shaAnterior,
  shasServidos,
  funcoes,
  runs,
}) {
  const ids = [...new Set(runs ?? [])].filter(
    (id) => Number.isSafeInteger(id) && id > 0,
  );
  const servia = (Array.isArray(shasServidos) ? shasServidos : []).join(", ");
  return {
    semVolta: true,
    linhas: [
      `# sem volta automática de ${funcoes}: a loja ${ref} não estava no SHA anterior da frota (${shaAnterior}) — servia ${servia || "nenhum SHA lido"}; republicar dele não devolveria o que ela tinha`,
      ...(ids.length
        ? [
            `# o que estava no ar ANTES está registrado no run ${ids.join(", ")} (resumo do run, "No ar ANTES em ${ref}"): republicar de lá, à mão`,
            ...ids.map((id) => `gh run view ${id} --repo "${REPO_DA_FROTA}"`),
          ]
        : [
            `# o registro "antes" fica no run desta publicação, que não tem id: achar o run de ${WORKFLOW_DAS_FUNCTIONS} no Actions e republicar de lá, à mão`,
          ]),
    ],
    repo: REPO_DA_FROTA,
    disparo: null,
    runs: ids,
  };
}

/**
 * As functions que este canal NÃO publica e que mesmo assim se conferem no ar
 * (R2 da revisão do 2e): as do SHA fora de `functionsPublicaveis` e as de
 * `funcoesNaoPublicadas` (hoje a send-order-whatsapp, despublicada em
 * 11/08/2026), que o contexto da release tira de `funcoesDoSha`. A frota
 * nunca as publica; só se recusa a dar a loja como PRONTA com uma delas no ar
 * com código ou verify_jwt diferente do SHA da release.
 */
export function functionsForaDoCanal({ canal, release }) {
  const publicaveis = new Set(canal?.functionsPublicaveis ?? []);
  return [
    ...new Set([
      ...(release?.contexto?.funcoesDoSha ?? []),
      ...(release?.canais?.funcoesNaoPublicadas ?? []),
    ]),
  ].filter((n) => RE_FUNCAO.test(String(n)) && !publicaveis.has(n));
}

const MAXIMO_DO_TRECHO = 300;
const trecho = (e) => String(e?.message ?? e).slice(0, MAXIMO_DO_TRECHO);

/**
 * O código de `nome` no ar é o do SHA? O download do portão (deps.baixarFuncao)
 * contra o pacote do SHA, pelo critério do portão SEM base (classificarFuncao
 * com base null: toda diferença conta — o mesmo do functions-da-loja.mjs).
 * → { estado: "EM_DIA" | "CODIGO" | "NAO_LIDA", detalhe }.
 */
async function codigoNoAr({ ref, nome, sha, deps }) {
  let baixados;
  try {
    const lista = await deps.baixarFuncao(ref, nome);
    if (!Array.isArray(lista)) throw new Error("download fora do formato");
    baixados = new Map();
    for (const a of lista) {
      if (typeof a?.caminho !== "string" || typeof a?.conteudo !== "string")
        throw new Error("download fora do formato");
      baixados.set(a.caminho, a.conteudo);
    }
  } catch (e) {
    return { estado: "NAO_LIDA", detalhe: `o download falhou: ${trecho(e)}` };
  }
  const esperados = arquivosEsperadosNoSha(deps.lerArquivoNoSha, sha, nome, {
    onde: "codigoNoAr",
  });
  const c = classificarFuncao(baixados, esperados, null);
  return c.estado === "EM_DIA"
    ? { estado: "EM_DIA", detalhe: "" }
    : { estado: "CODIGO", detalhe: c.divergentes.slice(0, 5).join(", ") };
}

/**
 * O que a LOJA tem no ar de cada uma das `nomes`, contra o SHA da release: o
 * "anterior" de cada loja é o que ela tem publicado, não o SHA anterior da
 * frota (a loja que parou numa release não recebeu as functions dela). Uma
 * leitura da lista e um download por function (até
 * `DOWNLOADS_EM_PARALELO_POR_LOJA` em paralelo por loja, sempre devolvendo
 * `porNome` na ordem exata de `nomes`). → { lida: false, erro } (a lista não
 * se leu: não dá para saber) ou { lida: true, porNome: Map nome → { estado,
 * detalhe } }, estado EM_DIA, AUSENTE, VERIFY_JWT, CODIGO ou NAO_LIDA (o
 * download falhou).
 */
export async function functionsNoAr({ ref, nomes, sha, verifyJwt, deps }) {
  let lista;
  try {
    lista = await deps.listarFuncoes(ref);
    if (!Array.isArray(lista))
      throw new Error("a lista de functions não é uma lista");
  } catch (e) {
    return { lida: false, erro: trecho(e) };
  }
  const porSlug = new Map();
  for (const f of lista) {
    if (f && typeof f.slug === "string" && !porSlug.has(f.slug))
      porSlug.set(f.slug, f);
  }
  const entradas = await mapearEmParalelo(
    nomes,
    DOWNLOADS_EM_PARALELO_POR_LOJA,
    async (nome) => {
      const viva = porSlug.get(nome);
      const esperado = verifyJwtDe(verifyJwt, nome);
      if (!viva)
        return [nome, { estado: "AUSENTE", detalhe: "não está no ar" }];
      if (viva.verify_jwt !== esperado)
        return [
          nome,
          {
            estado: "VERIFY_JWT",
            detalhe: `verify_jwt ${viva.verify_jwt} no ar, ${esperado} no config.toml`,
          },
        ];
      return [nome, await codigoNoAr({ ref, nome, sha, deps })];
    },
  );
  return { lida: true, porNome: new Map(entradas) };
}

/**
 * Publica e prova as functions que ESTA loja não tem no ar como a release.
 * Recebe da loja.mjs o `disparar(passo, disparo)` (→ { runId, id } ou
 * { parada }) e o `parar(motivo, detalhe, { passo, evidencia })`; `passos` é
 * a lista da loja (acrescenta o que a loja tinha no ar e a prova de cada
 * function).
 *
 * O QUE PUBLICAR NESTA LOJA: as publicáveis do canal entre as functions do
 * SHA cujo código ou verify_jwt no ar não é o da release (functionsNoAr), e
 * as que esta execução já publicou (retomada). Se a lista no ar não se lê,
 * não dá para saber: TODAS as publicáveis do SHA (republicar o mesmo código
 * só custa a prova). `release.functions` (functionsDaRelease, a lista da
 * frota) só decide a trava FORA_DO_CANAL — uma loja que não terminou a
 * release N recebe na N+1 as functions que mudaram só na N.
 *
 * Devolve null (o que estava diferente foi publicado, provado e o código no
 * ar conferido; o resto já estava EM_DIA), a PARADA (com `function` e, depois
 * de qualquer disparo, `comandoDeVolta`) ou a PAUSA_POS_CANARIO: as functions
 * com prova saíram e foram provadas, e `manuais` lista as que não têm chamada
 * inofensiva (prova-de-boot.mjs) — essas um humano publica e prova.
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
  const { functions: daFrota, shaAnterior, contexto, sha } = release;
  const publicaveis = new Set(canal.functionsPublicaveis ?? []);
  const doSha = (contexto.funcoesDoSha ?? []).filter((n) => publicaveis.has(n));
  const foraDoCanal = functionsForaDoCanal({ canal, release });
  if (!daFrota.length && !doSha.length && !foraDoCanal.length) return null;
  const passoDe = (nome) => ({
    etapa: ETAPA_DAS_FUNCTIONS,
    consulta: null,
    nota: `publicar a function ${nome} (banco já pronto)`,
  });
  // R3: só é volta de verdade na loja que servia o SHA anterior da frota
  const naAnterior =
    Array.isArray(loja.shasServidos) &&
    loja.shasServidos.length === 1 &&
    loja.shasServidos[0] === shaAnterior;
  /** O caminho de volta do grupo `nomes`, publicado pelos `runs`. */
  const voltaDe = ({ nomes, runs }) =>
    naAnterior
      ? comandoDeVolta({
          shaAnterior,
          projeto: canal.functions,
          funcao: nomes.join(","),
        })
      : semVoltaAutomatica({
          ref: loja.ref,
          shaAnterior,
          shasServidos: loja.shasServidos,
          funcoes: nomes.join(","),
          runs,
        });
  /** `volta` = false, ou { nomes, runs } do grupo que saiu junto. */
  const pararCom = (
    motivo,
    detalhe,
    nome,
    { evidencia = {}, volta = false } = {},
  ) => ({
    ...parar(motivo, detalhe, { passo: passoDe(nome), evidencia }),
    function: nome,
    ...(volta ? { comandoDeVolta: voltaDe(volta) } : {}),
  });

  // ----------------------------------------- antes de qualquer disparo
  const fora = daFrota.find((n) => !publicaveis.has(n));
  if (fora)
    return pararCom(
      "FORA_DO_CANAL",
      `a function ${fora} mudou na release, mas o canal ${canal.functions} só publica ${[...publicaveis].join(", ") || "(nenhuma declarada)"} — decisão do dono antes de publicar`,
      fora,
    );

  // as já publicadas nesta execução (retomada), sozinhas ou num lote: não se
  // publicam de novo
  const publicada = new Map();
  for (const d of diario.estado().lojas?.[loja.ref]?.disparos ?? [])
    if (
      d.workflow === WORKFLOW_DAS_FUNCTIONS &&
      d.situacao === "TERMINOU" &&
      d.resultado?.estado === "SUCESSO"
    )
      for (const n of nomesDoDisparo(d)) publicada.set(n, d);

  // o que ESTA loja tem no ar, contra o SHA da release (as fora do canal
  // também: a frota não as publica, mas não dá a loja como PRONTA com uma
  // delas velha no ar)
  const vjDaRelease = contexto.verifyJwt ?? {};
  const antes = await functionsNoAr({
    ref: loja.ref,
    nomes: [...doSha, ...foraDoCanal],
    sha,
    verifyJwt: vjDaRelease,
    deps,
  });
  /** As fora do canal no ar (`noAr` = functionsNoAr) → a PARADA, ou null. */
  const conferirForaDoCanal = (noAr) => {
    if (!noAr.lida)
      return pararCom(
        "LEITURA_FALHOU",
        `a lista de functions no ar não se leu (${noAr.erro}): sem ela não se sabe se ${foraDoCanal.join(", ")} (fora do canal ${canal.functions}) está velha no ar`,
        foraDoCanal[0],
      );
    for (const nome of foraDoCanal) {
      const { estado, detalhe } = noAr.porNome.get(nome);
      if (estado === "NAO_LIDA")
        return pararCom(
          "LEITURA_FALHOU",
          `o código de ${nome} (fora do canal ${canal.functions}) no ar não foi lido: ${detalhe} — sem ele, a loja não fica PRONTA`,
          nome,
        );
      if (estado === "CODIGO" || estado === "VERIFY_JWT")
        return pararCom(
          "FORA_DO_CANAL",
          `a function ${nome} está no ar nesta loja diferente da release (${estado}: ${detalhe}), e o canal ${canal.functions} não a publica — decisão do dono: a loja não fica PRONTA com ela velha`,
          nome,
          { evidencia: { noAr: `${estado}: ${detalhe}` } },
        );
    }
    return null;
  };
  // lida agora: decide antes de qualquer disparo; não lida: no fim, de novo
  if (foraDoCanal.length && antes.lida) {
    const parada = conferirForaDoCanal(antes);
    if (parada) return parada;
  }
  const foraNoFim = async () =>
    foraDoCanal.length && !antes.lida
      ? conferirForaDoCanal(
          await functionsNoAr({
            ref: loja.ref,
            nomes: foraDoCanal,
            sha,
            verifyJwt: vjDaRelease,
            deps,
          }),
        )
      : null;
  const aPublicar = doSha.filter(
    (n) =>
      !antes.lida ||
      antes.porNome.get(n).estado !== "EM_DIA" ||
      publicada.has(n),
  );
  passos.push({
    etapa: "functions-no-ar",
    lida: antes.lida,
    ...(antes.lida
      ? {
          diferentes: Object.fromEntries(
            [...antes.porNome]
              .filter(([, v]) => v.estado !== "EM_DIA")
              .map(([n, v]) => [n, `${v.estado}: ${v.detalhe}`]),
          ),
        }
      : { erro: antes.erro }),
    aPublicar,
  });
  if (!aPublicar.length) return foraNoFim();

  const manuais = aPublicar.filter(
    (n) => !Object.hasOwn(CHAMADAS_INOFENSIVAS, n),
  );
  const comProva = aPublicar.filter((n) =>
    Object.hasOwn(CHAMADAS_INOFENSIVAS, n),
  );
  if (
    comProva.some((n) => !publicada.has(n)) &&
    (!RE_SHA.test(String(contexto.topo)) ||
      contexto.topoFunctionsIgual !== true)
  )
    return pararCom(
      "TOPO_DIFERENTE",
      `o topo ${contexto.topo ?? "(não lido)"} de ${contexto.ramo} tem functions ou config.toml diferentes da release: nenhuma function sai dele`,
      comProva.find((n) => !publicada.has(n)),
    );

  /**
   * Publica (o que ainda não saiu nesta execução) e prova um GRUPO: um
   * disparo com os nomes dele, uma listagem, e cada function em ordem. →
   * null, ou a PARADA (a volta é do grupo inteiro).
   */
  const publicarGrupo = async (grupo) => {
    for (const nome of grupo)
      if (!RE_FUNCAO.test(nome))
        throw new Error(
          `publicarFunctionsDaLoja: nome de function inválido ${nome}`,
        );
    const lista = grupo.join(",");
    const novas = grupo.filter((n) => !publicada.has(n));
    // de onde vem cada uma: { id, desdeMs, retomada, anterior }; e os runs
    // que publicaram o grupo (o registro "antes" de cada um, para a volta)
    const origem = new Map();
    const runs = [];
    const doGrupo = () => ({ nomes: grupo, runs });
    for (const nome of grupo.filter((n) => publicada.has(n))) {
      const anterior = publicada.get(nome);
      runs.push(anterior.runId);
      origem.set(nome, {
        id: anterior.id,
        desdeMs: Date.parse(anterior.disparadoEm),
        retomada: true,
        anterior,
      });
    }
    if (novas.length) {
      const desdeMs = relogio.agora();
      const r = await disparar(passoDe(novas.join(",")), {
        workflow: WORKFLOW_DAS_FUNCTIONS,
        ref: contexto.ramo,
        inputs: {
          projeto: canal.functions,
          functions: novas.join(","),
          expected_sha: contexto.topo,
        },
      });
      // a frota parou antes deste disparo: nada dele saiu, não há volta
      if (r.naoDisparou) return { ...r.parada, function: novas.join(",") };
      if (r.parada) {
        runs.push(r.parada.evidencia?.runId);
        return {
          ...r.parada,
          function: novas.join(","),
          comandoDeVolta: voltaDe(doGrupo()),
        };
      }
      runs.push(r.runId);
      for (const nome of novas)
        origem.set(nome, {
          id: r.id,
          desdeMs,
          retomada: false,
          anterior: null,
        });
    }

    let noAr;
    try {
      noAr = await deps.listarFuncoes(loja.ref);
    } catch (e) {
      return pararCom(
        "LEITURA_FALHOU",
        `as functions no ar não foram listadas depois de publicar ${lista}: ${trecho(e)}`,
        lista,
        { volta: doGrupo() },
      );
    }
    for (const nome of grupo) {
      // o verify_jwt é SEMPRE o do config.toml do SHA da release
      const verifyJwt = verifyJwtDe(vjDaRelease, nome);
      const { id: idDoDisparo, desdeMs, retomada, anterior } = origem.get(nome);
      const viva = (Array.isArray(noAr) ? noAr : []).find(
        (f) => f?.slug === nome,
      );
      if (!viva)
        return pararCom(
          "NAO_PUBLICADA",
          `o run publicou, mas ${nome} não aparece entre as functions no ar`,
          nome,
          { volta: doGrupo() },
        );
      if (viva.verify_jwt !== verifyJwt)
        return pararCom(
          "VERIFY_JWT",
          `${nome} está no ar com verify_jwt ${viva.verify_jwt}, e o config.toml da release diz ${verifyJwt}`,
          nome,
          {
            evidencia: { noAr: viva.verify_jwt, configToml: verifyJwt },
            volta: doGrupo(),
          },
        );

      // A ÂNCORA: a version/updated_at logo depois da publicação vai ao
      // diário (uma por function, também no lote); na retomada, mudou =
      // alguém publicou por cima (o comando de volta, à mão): o código da
      // release pode não estar mais no ar
      const ancora = {
        version: viva.version ?? null,
        updatedAt: viva.updated_at ?? null,
      };
      if (ancora.version === null && ancora.updatedAt === null)
        return pararCom(
          "LEITURA_FALHOU",
          `a lista de functions não trouxe version nem updated_at de ${nome}: sem a âncora, a retomada não confere o que está no ar`,
          nome,
          { volta: doGrupo() },
        );
      let anotada = null;
      if (anterior)
        anotada =
          nomesDoDisparo(anterior).length > 1
            ? (new Map(Object.entries(anterior.publicacoes ?? {})).get(nome) ??
              null)
            : (anterior.publicacao ?? null);
      let ancoradaNaRetomada = false;
      if (retomada && anotada) {
        if (
          anotada.version !== ancora.version ||
          anotada.updatedAt !== ancora.updatedAt
        )
          return pararCom(
            "FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO",
            `${nome} mudou no ar depois que esta execução a publicou (version ${anotada.version} → ${ancora.version}, updated_at ${anotada.updatedAt} → ${ancora.updatedAt}): alguém publicou por cima (o comando de volta?) — a frota não republica sozinha`,
            nome,
            {
              evidencia: {
                anotada: {
                  version: anotada.version,
                  updatedAt: anotada.updatedAt,
                },
                noAr: ancora,
              },
              volta: doGrupo(),
            },
          );
      } else {
        // a primeira vez (ou a execução caiu entre o fim do run e a âncora:
        // o código conferido logo abaixo é que decide se o que está no ar
        // serve)
        try {
          diario.anotarPublicacao(idDoDisparo, { ...ancora, funcao: nome });
        } catch (e) {
          return pararCom("DIARIO_RECUSOU", trecho(e), nome, {
            volta: doGrupo(),
          });
        }
        ancoradaNaRetomada = retomada;
      }

      // o código no ar é o da release (não só "algo subiu")
      const codigo = await codigoNoAr({ ref: loja.ref, nome, sha, deps });
      if (codigo.estado !== "EM_DIA")
        return pararCom(
          codigo.estado === "NAO_LIDA" ? "LEITURA_FALHOU" : "CODIGO_DIFERENTE",
          codigo.estado === "NAO_LIDA"
            ? `o código de ${nome} no ar não foi lido depois de publicar: ${codigo.detalhe}`
            : `o código de ${nome} no ar não é o da release ${sha}: ${codigo.detalhe}`,
          nome,
          { evidencia: { divergentes: codigo.detalhe }, volta: doGrupo() },
        );

      const prova = await provarBoot({
        ref: loja.ref,
        funcao: nome,
        verifyJwt,
        desdeMs,
        chamar: provaDeBoot.chamar,
        lerLogs: provaDeBoot.lerLogs,
        // os NOMES dos segredos da loja (a auth-send-email: achado 3)
        listarSegredos: provaDeBoot.listarSegredos,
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
        ...(ancoradaNaRetomada ? { ancoradaNaRetomada } : {}),
      });
      if (!prova.ok)
        return pararCom(
          prova.motivo,
          `a prova de boot de ${nome} deu ${prova.motivo}: a loja para, a function seguinte não sai, e nada se repete sozinho — o comando de volta republica ${grupo.join(", ")} a partir de ${shaAnterior}`,
          nome,
          { evidencia: prova.evidencia, volta: doGrupo() },
        );
    }
    return null;
  };

  // ------------------------------------------------- um grupo por vez
  const doLogin = (n) => FUNCTIONS_DE_LOGIN.includes(n);
  const grupos = (
    loja.canario === false
      ? [
          comProva.filter((n) => !doLogin(n)),
          ...comProva.filter(doLogin).map((n) => [n]),
        ]
      : comProva.map((n) => [n])
  ).filter((g) => g.length);
  for (const grupo of grupos) {
    const parada = await publicarGrupo(grupo);
    if (parada) return parada;
  }

  const paradaDaFora = await foraNoFim();
  if (paradaDaFora) return paradaDaFora;
  if (manuais.length)
    return {
      ...parar(
        "SEM_PROVA_DE_BOOT",
        `${manuais.join(", ")} não ${manuais.length > 1 ? "têm" : "tem"} chamada inofensiva conhecida (prova-de-boot.mjs): sem prova de boot a frota não a publica — um humano publica e prova; as outras functions já saíram e foram provadas`,
        {
          passo: passoDe(manuais[0]),
          evidencia: {
            manuais: manuais.map((n) => ({
              function: n,
              noAr: antes.lida ? antes.porNome.get(n).estado : "lista não lida",
            })),
          },
        },
      ),
      estado: "PAUSA_POS_CANARIO",
      manuais,
    };
  return null;
}
