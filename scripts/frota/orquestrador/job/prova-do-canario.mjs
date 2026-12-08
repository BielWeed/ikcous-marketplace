/**
 * prova-do-canario.mjs — a prova composta do canário, toda lida no GitHub
 * (01/12/2026, tarefa T6g da SPEC-T6-FROTA-NO-JOB-01-12, D4 e B3 do
 * REDESENHO).
 *
 * POR QUE EXISTE: o job da frota (T6) não publica o canário (a IKCOUS, que
 * recebe a versão primeiro). Ele recebe só o id de um run (`canario_prova`)
 * e, a partir dele, tem de PROVAR, lendo o GitHub, que o canário terminou
 * PRONTA nesta versão — a prova libera a versão para TODAS as lojas da org.
 * Um run sozinho não prova PRONTA (é um estado composto), e um id digitado
 * por quem dispara nunca vale por si: tudo é relido aqui.
 *
 * A PROVA (D4), na ordem, e a primeira que falha recusa:
 *   (1) o run `runIdProva` (inteiro positivo seguro, fora do espaço do livro),
 *       lido pela API REST (`lerRun(id)` = GET repos/…/actions/runs/<id>):
 *       path conferir-banco-da-loja.yml ou publicar-functions.yml; status
 *       completed e conclusion success; head_sha = sha; head_branch = a base;
 *       event workflow_dispatch; título = o run-name do workflow no projeto
 *       do canário ("conferir <consulta> em ikcous-publicada" ou "publicar
 *       functions em ikcous-publicada: <functions>"); criado há menos de
 *       `validadeHoras`;
 *   B3 nenhum publicar-functions.yml do canário, de QUALQUER SHA, criado
 *       depois do início do run de prova, nem ainda em andamento, nem
 *       terminado depois desse início (a prova pode ter lido o meio do
 *       deploy). Título que não diz a loja conta como do canário;
 *   (3) se a versão muda functions (`functionsDaRelease(sha, shaAnterior)`
 *       não vazia): TODAS elas passaram pelo canário nesta versão — a união
 *       das functions (lidas do título, `cobranca` expandido) dos
 *       publicar-functions.yml do canário deste SHA com sucesso, criados
 *       depois do FIM do último run do canário que não é deste SHA com
 *       sucesso (o Re-run de um deploy antigo mantém o created_at e termina
 *       depois), dentro da validade e antes da prova, conferidos pela API
 *       com os campos de (1). Sem run do canário na validade =
 *       FUNCTIONS_SEM_RUN_NO_CANARIO; o resto =
 *       FUNCTIONS_DO_CANARIO_NAO_SAO_DESTA_VERSAO;
 *   (2) todo lote de `lotesDaVersao` com a ficha "a" POSITIVA por
 *       `evidenciaDaProva` (a de publicar-release.mjs, ligada pelo job às
 *       leituras SÓ do GitHub, sem livro), no projeto do canário.
 * Só então → { ok: true, prova: { ref, sha, estado: "PRONTA", runId } }, a
 * forma que `recusaDaProvaDoCanario` (frota.mjs) aceita. Senão → { ok: false,
 * motivo, detalhe }.
 *
 * FALHA FECHADA: leitura que lança, lista que não é lista, data que não se
 * lê, ficha que não é POSITIVA — nada disso vira "pronto" nem "nenhum".
 *
 * A MENSAGEM DE RECUSA só leva o que este arquivo controla ou já validou
 * (nomes fixos, ids inteiros, SHAs de 40 hex, consultas do cadastro): nunca
 * o texto de um erro nem um título vindo do GitHub — o detalhe vai para o
 * log do job.
 *
 * LIMITE ANOTADO (B3): deploy de function feito pelo CLI do PC não aparece
 * no GitHub e não é visto aqui. Desfazer no canário = criar a tag de parar.
 *
 * Nada aqui dispara, grava ou publica: só leitura, pelas funções injetadas.
 */

import {
  FOLGA_DO_RELOGIO_MS,
  RUNS_LIDOS_POR_WORKFLOW,
  VIDA_MAXIMA_DE_UM_RUN_MS,
} from "../../publicar-release.mjs";

/** O canário do job (canais-de-backend.json `canario: true`; o teste confere). */
export const CANARIO_DO_JOB = Object.freeze({
  ref: "cafkrminfnokvgjqtkle",
  projeto: "ikcous-publicada",
  projetosNoMesmoBanco: Object.freeze(["loja"]),
});
/**
 * O apelido `cobranca` do publicar-functions.yml (a lista inteira, sem
 * espaços, igual a "cobranca") = as cinco do Mercado Pago, na ordem do YAML.
 * Espelho do bash do workflow; o teste lê o YAML e confere que não divergem.
 */
export const FUNCTIONS_DO_APELIDO_COBRANCA = Object.freeze([
  "criar-pagamento",
  "webhook-mercadopago",
  "reconciliar-pagamentos",
  "estornar-pagamento",
  "credenciais-mercado-pago",
]);
/** A base (canais-de-backend.json `ramoDaRelease`; o teste confere). */
export const RAMO_DA_PROVA = "claude/app-major-upgrade-wmc8x2";

const WF_CONFERIR = "conferir-banco-da-loja.yml";
const WF_FUNCTIONS = "publicar-functions.yml";
const HORA_MS = 3_600_000;
const RE_SHA = /^[0-9a-f]{40}$/;
/** Nome de function: a regra do publicar-functions.yml (`^[a-z][a-z0-9-]+$`). */
const RE_FUNCAO = /^[a-z][a-z0-9-]+$/;
/**
 * O espaço dos ids virtuais do livro (livro.mjs, ID_BASE_DO_LIVRO = 2^52, na
 * branch da T4): um id dali nunca é de um run do GitHub. Trocar pelo import
 * de `ehIdDoLivro` quando livro.mjs estiver nesta base.
 */
const ID_BASE_DO_LIVRO = 2 ** 52;

const P = CANARIO_DO_JOB.projeto;
/** O run-name de cada workflow no projeto do canário (os YAML, linha run-name). */
const TITULO_DO_CANARIO = new Map([
  [WF_CONFERIR, (t) => /^conferir \S+ em ikcous-publicada$/.test(t)],
  [
    WF_FUNCTIONS,
    (t) => /^publicar functions em ikcous-publicada:( |$)/.test(t),
  ],
]);
/**
 * As functions que o título de um publicar-functions do canário diz que ele
 * publicou, como o bash do workflow lê o input: a lista inteira sem espaços
 * igual a "cobranca" = as cinco do Mercado Pago; senão os pedaços separados
 * por vírgula ou espaço. → Set dos nomes, ou null se o título não se lê
 * (sem o prefixo, lista vazia, pedaço fora da forma). Título CORTADO pelo
 * GitHub só pode listar DE MENOS (um nome pela metade não é a function).
 */
function functionsDoTitulo(titulo) {
  const m = /^publicar functions em ikcous-publicada:(.*)$/s.exec(
    String(titulo ?? ""),
  );
  if (!m) return null;
  const lista = m[1];
  if (lista.replace(/\s+/g, "") === "cobranca")
    return new Set(FUNCTIONS_DO_APELIDO_COBRANCA);
  const pedacos = lista.split(/[\s,]+/).filter(Boolean);
  if (!pedacos.length || pedacos.some((n) => !RE_FUNCAO.test(n))) return null;
  return new Set(pedacos);
}
/** O projeto que o título de um publicar-functions diz, ou null se não diz. */
const projetoDoFunctions = (t) =>
  /^publicar functions em ([a-z0-9-]+):( |$)/.exec(String(t ?? ""))?.[1] ??
  null;

const recusa = (motivo, detalhe) => ({ ok: false, motivo, detalhe });
/** Só o SHA que é SHA se mostra; o resto vem de fora e não se ecoa. */
const shaOuNao = (s) => (RE_SHA.test(String(s)) ? s : "fora da forma");
const idOuNao = (n) => (Number.isSafeInteger(n) ? String(n) : "?");
const nomeOuNao = (c) => (/^[a-z0-9-]{1,120}$/.test(c) ? c : "fora da forma");
/** Os estados que evidenciaDaProva devolve (publicar-release.mjs). */
const ESTADOS_DA_FICHA = new Set([
  "POSITIVA",
  "NEGATIVA",
  "SEM_EVIDENCIA",
  "JANELA_ESTOUROU",
]);

function exigirFuncao(f, nome) {
  if (typeof f !== "function")
    throw new Error(`provarCanario: sem a leitura ${nome}`);
}

/**
 * O run lido pela API (REST) é um run do canário, desta versão, terminado com
 * sucesso, num dos `workflows`? → null (é) ou { motivo, detalhe }.
 */
function recusaDoRun(run, { id, sha, workflows }) {
  if (run === null || typeof run !== "object")
    return { motivo: "PROVA_RUN_ILEGIVEL", detalhe: `run ${id} não lido` };
  const caminho = String(run.path ?? "").replace(/@.*$/, "");
  const wf = workflows.find((w) => caminho === `.github/workflows/${w}`);
  if (
    run.id !== id ||
    !wf ||
    run.head_branch !== RAMO_DA_PROVA ||
    run.event !== "workflow_dispatch"
  )
    return {
      motivo: "PROVA_RUN_ALHEIO",
      detalhe: `o run ${id} não é um ${workflows.join(" ou ")} disparado à mão (workflow_dispatch) no ramo ${RAMO_DA_PROVA}`,
    };
  if (run.head_sha !== sha)
    return {
      motivo: "PROVA_DE_OUTRO_SHA",
      detalhe: `o run ${id} é do sha ${shaOuNao(run.head_sha)}, e a versão é ${sha}`,
    };
  if (!TITULO_DO_CANARIO.get(wf)(String(run.display_title ?? "")))
    return {
      motivo: "PROVA_DE_OUTRA_LOJA",
      detalhe: `o título do run ${id} não é o de ${wf} no projeto do canário (${P})`,
    };
  if (run.status !== "completed" || run.conclusion !== "success")
    return {
      motivo: "PROVA_SEM_SUCESSO",
      detalhe: `o run ${id} não terminou com sucesso`,
    };
  return null;
}

/** Lê o run pela API; o que lança vira null (o texto do erro não sai daqui). */
async function lerRunSeguro(lerRun, id) {
  try {
    const r = await lerRun(id);
    return r !== null && typeof r === "object" ? r : null;
  } catch {
    return null;
  }
}

/**
 * Prova o canário nesta versão, só lendo. Ver o cabeçalho para a ordem e o
 * que devolve. As leituras (`lerRun`, `listarRuns`, `evidenciaDaProva`,
 * `functionsDaRelease`) são injetadas; sem uma delas, lança (erro de
 * programação, nunca prova). `lotesDaVersao` = a lista de lotes
 * ({ consulta, … }, a de provasDeObjetos) que a versão exige no canário, ou
 * uma leitura que a devolve.
 */
export async function provarCanario({
  sha,
  shaAnterior,
  runIdProva,
  validadeHoras,
  agora,
  lerRun,
  listarRuns,
  lotesDaVersao,
  evidenciaDaProva,
  functionsDaRelease,
}) {
  exigirFuncao(lerRun, "lerRun");
  exigirFuncao(listarRuns, "listarRuns");
  exigirFuncao(evidenciaDaProva, "evidenciaDaProva");
  exigirFuncao(functionsDaRelease, "functionsDaRelease");

  if (
    !RE_SHA.test(String(sha)) ||
    !RE_SHA.test(String(shaAnterior)) ||
    sha === shaAnterior ||
    !(Number.isFinite(validadeHoras) && validadeHoras > 0) ||
    !Number.isFinite(agora)
  )
    return recusa(
      "ENTRADA_INVALIDA",
      "sha e sha anterior (40 hex, diferentes), validade (horas > 0) e o instante atual são exigidos: o canário não se prova",
    );
  if (
    !(
      Number.isSafeInteger(runIdProva) &&
      runIdProva > 0 &&
      runIdProva < ID_BASE_DO_LIVRO
    )
  )
    return recusa(
      "PROVA_RUN_INVALIDO",
      "o run de prova tem de ser o id inteiro positivo de um run do GitHub (fora do espaço do livro)",
    );

  // (1) o run de prova
  const prova = await lerRunSeguro(lerRun, runIdProva);
  if (!prova)
    return recusa(
      "PROVA_RUN_ILEGIVEL",
      `o run ${runIdProva} não foi lido no GitHub: o canário não se prova`,
    );
  const r1 = recusaDoRun(prova, {
    id: runIdProva,
    sha,
    workflows: [WF_CONFERIR, WF_FUNCTIONS],
  });
  if (r1) return recusa(r1.motivo, r1.detalhe);
  const limite = agora - validadeHoras * HORA_MS;
  const inicio = Date.parse(String(prova.created_at ?? ""));
  if (
    !Number.isFinite(inicio) ||
    inicio < limite ||
    inicio > agora + FOLGA_DO_RELOGIO_MS
  )
    return recusa(
      "PROVA_VENCIDA",
      `o run ${runIdProva} não foi criado nas últimas ${validadeHoras} h`,
    );

  // As functions que a versão muda (a lista se lê antes, para B3 e (3)).
  let mudam;
  try {
    mudam = await functionsDaRelease(sha, shaAnterior);
  } catch {
    mudam = null;
  }
  // os NOMES (functionsDaRelease devolve [{ nome, motivo }]; texto também vale)
  const nomesQueMudam = Array.isArray(mudam)
    ? mudam.map((f) => (typeof f === "string" ? f : f?.nome))
    : null;
  if (
    !nomesQueMudam ||
    nomesQueMudam.some((n) => typeof n !== "string" || !RE_FUNCAO.test(n))
  )
    return recusa(
      "FUNCTIONS_ILEGIVEIS",
      "as functions que esta versão muda não foram lidas: o canário não se prova",
    );

  // B3 e (3): os publicar-functions do GitHub desde a VIDA MÁXIMA de um run
  // antes da validade (o mesmo critério do evidenciaDaProva) até depois de
  // agora, com os em andamento de qualquer idade. Por quê: o "Re-run" de um
  // deploy antigo mantém o created_at ORIGINAL (VIDA_MAXIMA_DE_UM_RUN_MS em
  // publicar-release.mjs), e a busca do GitHub é por data de criação — com a
  // janela só da validade, a reexecução de um deploy de semanas atrás que
  // devolveu o canário às functions antigas nem viria na lista.
  const comecoDaJanela =
    limite - VIDA_MAXIMA_DE_UM_RUN_MS - FOLGA_DO_RELOGIO_MS;
  let runsDeFunctions;
  try {
    runsDeFunctions = await listarRuns(WF_FUNCTIONS, {
      desde: comecoDaJanela,
      ate: agora + FOLGA_DO_RELOGIO_MS,
      emAndamento: true,
    });
  } catch {
    runsDeFunctions = null;
  }
  if (
    !Array.isArray(runsDeFunctions) ||
    runsDeFunctions.some((r) => r === null || typeof r !== "object")
  )
    return recusa(
      "LISTA_ILEGIVEL",
      `a lista de runs de ${WF_FUNCTIONS} não foi lida inteira no GitHub: o canário não se prova`,
    );
  // A lista não pode parar antes do começo da janela: com o teto do GitHub
  // (RUNS_LIDOS_POR_WORKFLOW) e o run mais antigo dela depois do começo, um
  // run do canário mais antigo pode ter ficado de fora — e "não achei um mais
  // recente" nunca se afirma sobre uma lista cortada.
  // GATILHO DE FALSO ALARME (anotado, 01/12): 1000+ publicar-functions.yml de
  // QUALQUER loja criados na janela (~65 dias + validade) também recusam,
  // mesmo com a lista inteira (lerRunsEmFaixas lê em faixas e não corta). Hoje
  // só o canário, a Savy e disparos à mão criam esses runs (as lojas do job
  // publicam pelo transporte local, sem run no GitHub), então fica longe. A
  // busca não filtra por loja no pedido: o `gh run list` não filtra pelo
  // input `projeto` nem pelo título, e o listarRuns é o de publicar-release.
  if (
    runsDeFunctions.length >= RUNS_LIDOS_POR_WORKFLOW &&
    !runsDeFunctions.some((r) => {
      const t = Date.parse(String(r.createdAt ?? ""));
      return Number.isFinite(t) && t <= comecoDaJanela;
    })
  )
    return recusa(
      "LISTA_ILEGIVEL",
      `a lista de runs de ${WF_FUNCTIONS} chegou ao teto de ${RUNS_LIDOS_POR_WORKFLOW} sem alcançar o começo da janela: o canário não se prova`,
    );
  // do canário = o título diz o projeto dele, ou não diz projeto nenhum
  const doCanario = (r) => {
    const p = projetoDoFunctions(r.displayTitle);
    return p === null || p === P;
  };
  // depois = criado, ou terminado, no instante do início da prova ou depois;
  // data que não se lê conta como depois
  const depois = (t) => {
    const ms = Date.parse(String(t ?? ""));
    return !Number.isFinite(ms) || ms >= inicio;
  };
  const mexeram = runsDeFunctions.filter(
    (r) =>
      r.databaseId !== runIdProva &&
      doCanario(r) &&
      (r.status !== "completed" ||
        depois(r.createdAt) ||
        depois(r.updatedAt ?? r.createdAt)),
  );
  if (mexeram.length)
    return recusa(
      "CANARIO_MEXIDO_DEPOIS_DA_PROVA",
      `publicar-functions no canário (run ${mexeram.map((r) => idOuNao(r.databaseId)).join(", ")}) depois do início do run de prova ${runIdProva}, ou ainda em andamento: a prova não diz o que o canário serve agora`,
    );

  // (3) a versão muda functions: TODAS elas passaram pelo canário nesta
  // versão, e nada de outra versão mexeu nele depois. Do canário = a regra do
  // B3 (título com a loja ou sem loja).
  //  - ALHEIO = run do canário que não é deste SHA com sucesso (outro SHA,
  //    ou deste SHA falho/cancelado). O título dele NUNCA se lê: conta como
  //    "mexeu em TODAS as functions". O CORTE é o fim (updatedAt) do alheio
  //    que terminou por último — por fim, nunca por criação: o Re-run de um
  //    deploy antigo mantém o created_at original e termina depois. Data de
  //    fim ilegível = recusa. Sem alheio, o corte é o começo da validade;
  //  - os que COBREM: deste SHA, com sucesso, título com a loja, criados
  //    DEPOIS do corte, dentro da validade e antes da prova (ou a própria
  //    prova), cada um conferido no GitHub (ramo, evento, sucesso, mesmo
  //    título). Título torto = recusa; título cortado só lista de menos;
  //  - a UNIÃO das functions dos que cobrem (functionsDoTitulo, com o
  //    apelido `cobranca` expandido) tem de conter todas as que a versão
  //    muda. Senão uma function da versão iria às lojas sem ter passado pelo
  //    canário.
  // Outro run deste SHA com sucesso não é alheio: publica o mesmo commit
  // (empatado ou não, a ordem entre eles não muda o que o canário serve).
  // LIMITE ACEITO: um alheio que republica function FORA das que a versão
  // muda não importaria (a frota só leva as que mudam), mas como o título do
  // alheio não se lê, ele recusa igual. FALSO ALARME ACEITO (hub, 01/12).
  // Runbook: republicar desta versão no canário as functions que faltam e
  // rodar a prova de novo depois. Em andamento: o B3, acima, já recusou.
  if (nomesQueMudam.length) {
    const naValidadeAntesDaProva = (r) => {
      const t = Date.parse(String(r.createdAt ?? ""));
      return (
        Number.isFinite(t) &&
        t >= limite &&
        (t < inicio || r.databaseId === runIdProva)
      );
    };
    const desteShaComSucesso = (r) =>
      r.headSha === sha &&
      r.status === "completed" &&
      r.conclusion === "success";
    const doCanarioNaLista = runsDeFunctions.filter(doCanario);
    if (!doCanarioNaLista.some(naValidadeAntesDaProva))
      return recusa(
        "FUNCTIONS_SEM_RUN_NO_CANARIO",
        `esta versão muda ${nomesQueMudam.length} function(s) e não há ${WF_FUNCTIONS} do canário (${P}) nas últimas ${validadeHoras} h antes da prova`,
      );
    const naoSao = (porque) =>
      recusa(
        "FUNCTIONS_DO_CANARIO_NAO_SAO_DESTA_VERSAO",
        `esta versão muda ${nomesQueMudam.length} function(s) e ${porque}: republique desta versão no canário (${P}) o que falta e rode a prova de novo`,
      );
    const alheios = doCanarioNaLista.filter((r) => !desteShaComSucesso(r));
    let corte = limite;
    for (const r of alheios) {
      const fim = Date.parse(String(r.updatedAt ?? ""));
      if (!Number.isFinite(fim))
        return naoSao(
          `o ${WF_FUNCTIONS} do canário ${idOuNao(r.databaseId)}, que não é deste sha com sucesso, tem a data de fim ilegível`,
        );
      if (fim >= corte) corte = fim;
    }
    const ultimoAlheio = alheios.find(
      (r) => Date.parse(String(r.updatedAt)) === corte,
    );
    const cobrem = doCanarioNaLista.filter((r) => {
      const t = Date.parse(String(r.createdAt ?? ""));
      return (
        desteShaComSucesso(r) &&
        projetoDoFunctions(r.displayTitle) === P &&
        Number.isSafeInteger(r.databaseId) &&
        naValidadeAntesDaProva(r) &&
        t > corte
      );
    });
    const cobertas = new Set();
    for (const c of cobrem) {
      const nomes = functionsDoTitulo(c.displayTitle);
      if (!nomes)
        return naoSao(
          `o título do ${WF_FUNCTIONS} ${idOuNao(c.databaseId)} desta versão não diz quais functions ele publicou`,
        );
      const run =
        c.databaseId === runIdProva
          ? prova
          : await lerRunSeguro(lerRun, c.databaseId);
      if (
        !run ||
        run.display_title !== c.displayTitle ||
        recusaDoRun(run, { id: c.databaseId, sha, workflows: [WF_FUNCTIONS] })
      )
        return naoSao(
          `o run ${idOuNao(c.databaseId)} não se confirma no GitHub como ${WF_FUNCTIONS} deste sha, com sucesso, disparado à mão no ramo ${RAMO_DA_PROVA}, com o mesmo título da lista`,
        );
      for (const n of nomes) cobertas.add(n);
    }
    const faltam = nomesQueMudam.filter((n) => !cobertas.has(n));
    if (faltam.length)
      return naoSao(
        `${faltam.join(", ")} não passou(aram) pelo canário nesta versão${ultimoAlheio ? ` depois do run ${idOuNao(ultimoAlheio.databaseId)} (outra versão, falho ou cancelado), que terminou depois` : ""}`,
      );
  }

  // (2) a ficha "a" de cada lote da versão, POSITIVA
  let lotes;
  try {
    lotes =
      typeof lotesDaVersao === "function"
        ? await lotesDaVersao()
        : lotesDaVersao;
  } catch {
    lotes = null;
  }
  if (
    !Array.isArray(lotes) ||
    lotes.some((l) => typeof l?.consulta !== "string" || !l.consulta)
  )
    return recusa(
      "LOTES_ILEGIVEIS",
      "os lotes de migrations desta versão não foram lidos: o canário não se prova",
    );
  for (const l of lotes) {
    let ficha;
    try {
      ficha = await evidenciaDaProva({
        consulta: l.consulta,
        projeto: P,
        projetosNoMesmoBanco: [...CANARIO_DO_JOB.projetosNoMesmoBanco],
        ref: CANARIO_DO_JOB.ref,
        sha,
        validadeHoras,
        agora,
      });
    } catch {
      ficha = null;
    }
    if (ficha?.ok !== true || ficha?.estado !== "POSITIVA")
      return recusa(
        "LOTE_SEM_FICHA_POSITIVA",
        `o lote ${nomeOuNao(l.consulta)} não tem a ficha "a" POSITIVA no canário (${ESTADOS_DA_FICHA.has(ficha?.estado) ? ficha.estado : "não lida"}${Number.isSafeInteger(ficha?.run?.databaseId) ? `, run ${ficha.run.databaseId}` : ""})`,
      );
  }

  return {
    ok: true,
    prova: {
      ref: CANARIO_DO_JOB.ref,
      sha,
      estado: "PRONTA",
      runId: runIdProva,
    },
  };
}
