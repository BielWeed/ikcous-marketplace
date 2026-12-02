/**
 * evidencia-combinada.mjs — o livro de runs VIRTUAIS (livro.mjs) e a lista
 * REAL do GitHub numa fonte só (01/12/2026, tarefa T4 do
 * PLANO-E2-UM-DISPARO-POR-VERSAO-01-12).
 *
 * POR QUE EXISTE: no E2 a prova de banco de cada loja nasce dentro do job da
 * frota, como run virtual no livro; mas o banco continua podendo ser tocado
 * por fora (um apply manual, outro disparo da frota). O portão
 * (publicar-release.mjs: prontidaoDaLoja → evidenciaDaProva → decidirLote)
 * lê a evidência por DUAS funções só, `listarRuns(workflow, { desde, ate,
 * emAndamento })` e `logDoRun(id)`. Esta fonte responde as duas com a MESMA
 * assinatura e o MESMO formato de dependenciasReais, juntando as duas
 * origens: o portão não muda uma linha e decide sobre o conjunto.
 *
 * AS REGRAS (todas em falha FECHADA: o que não se afirma não vira prova):
 *   (a) apply REAL depois de uma prova virtual do mesmo banco vence a prova:
 *       a lista de aplicar-migrations.yml traz os applies do GitHub junto com
 *       os do livro, e evidenciaDaProva aplica a regra de sempre (apply em
 *       execução, ou terminado depois do início da prova, vence) → SEM_EVIDENCIA;
 *   (b) prova virtual com headSha ≠ SHA da versão não vale, mesmo com a
 *       árvore igual: o log dela não sai (erro `code` SEM_EVIDENCIA; a
 *       prontidaoDaLoja o converte em SEM_EVIDENCIA). Log de run virtual que
 *       esta fonte nunca listou também não sai (o commit dele não foi visto);
 *   (c) a janela estourada de QUALQUER das fontes (lista real, livro, lista
 *       do frota.yml) sobe como o erro `code` JANELA_ESTOUROU, o mesmo de
 *       lerRunsEmFaixas → evidenciaDaProva devolve JANELA_ESTOUROU e o lote PARA;
 *   (d) TODO frota.yml da lista REAL — na fila, rodando OU terminado — entra
 *       na lista de applies como um apply sem alvo (título "frota.yml …", que
 *       não casa "aplicar em X:"), com status/createdAt/updatedAt reais:
 *       evidenciaDaProva o conta em TODA loja pela regra de sempre (em
 *       execução, ou terminado depois do início da prova, vence). Um frota.yml
 *       aplica por dentro do livro DELE, que esta fonte não vê; terminado
 *       depois da prova, pode ter tocado o banco depois dela. Ficam de fora só
 *       os runs que ESCREVERAM este livro (`runsDoLivro`: o frota.yml em que o
 *       job roda e, se o livro foi restaurado, os de antes) — os applies deles
 *       estão no próprio livro, e sem isso o job nunca teria prova. Lista do
 *       frota.yml que não se lê = erro: nunca "nenhuma frota";
 *   (e) run virtual RESTAURADO ainda in_progress (já no livro quando esta
 *       fonte nasceu: a execução anterior morreu no meio do passo) é INCERTO:
 *       continua na lista como in_progress (prova que não terminou não vale;
 *       apply que não terminou vence a prova do banco dele, porque pode ter
 *       gravado), `ehIncerto(run)` o aponta e o log dele dá erro `code`
 *       INCERTO. NÃO há comando que o conclua no livro, e preencher a
 *       resolução não o destrava (a ficha "a" volta SEM_EVIDENCIA enquanto ele
 *       está aberto): quem resolve é o agente, publicando uma versão NOVA (o
 *       livro dela nasce limpo). Ver "Passo órfão" em
 *       docs/runbooks/producao-unica-fonte.md;
 *   (f) logDoRun vai pelo id: `ehIdDoLivro` → livro; inteiro positivo seguro
 *       fora desse espaço → `gh run view <id> --log` no repositório da frota.
 *       Id do GitHub dentro do espaço do livro tornaria o roteamento ambíguo:
 *       a lista inteira recusa com `code` ID_DO_GITHUB_INVALIDO (o único
 *       código novo deste módulo; nenhum dos existentes diz isso).
 *
 * O CACHE DA LISTA REAL E A COTA DO TOKEN (60 s, relógio injetável): uma
 * leitura por workflow serve toda pergunta que caia dentro dela nos 60 s
 * seguintes ao seu início, sem NENHUMA chamada — a janela pedida tem de estar
 * coberta (`desde` igual ou mais novo, `ate` até o instante da leitura, e
 * emAndamento só se a guardada o tinha). Guarda a PROMESSA (leituras ao mesmo
 * tempo dividem uma chamada); falha de rede sai do cache na hora; o
 * JANELA_ESTOUROU fica, só para a MESMA janela e só pelos 60 s. O preço, aceito
 * no plano: um run real criado depois da leitura só aparece depois dela (a
 * trava mútua da T8 é quem fecha essa porta).
 *
 * POR QUE NÃO BASTAVA RELER A CADA 60 S (medido em 01/12/2026): o GITHUB_TOKEN
 * do job dá 1.000 requisições por hora ao repositório, e `gh run list` cobra 1
 * (resolver o workflow) + 1 por página de 100: conferir (1.335 runs) = 11 só
 * na leitura sem filtro, aplicar (342) = 5. Reler as três listas a cada minuto
 * gastava ~20 por minuto (~1.200/h) e o job saía pelo piso de 150 restantes
 * com 50–100 lojas feitas. Agora, PASSADOS os 60 s, a fonte faz UMA chamada
 * por workflow (a SENTINELA: `total_count` + o run mais novo, 1 requisição) e
 * só relê a lista se a impressão mudou. O que isso NÃO muda: um run novo
 * (apply, conferir, frota.yml) continua visível na primeira conferência depois
 * dos 60 s — o mesmo prazo de antes. A conferência só renova uma leitura
 * enquanto TODAS estas condições valem (qualquer uma falha = lê de novo, a
 * falha fechada de sempre):
 *   - a impressão foi tirada ANTES da leitura (um run que nasce no meio dela
 *     entra na lista e muda a impressão seguinte; o contrário o esconderia);
 *   - a lista não tinha run em andamento (fora os do próprio livro, que esta
 *     fonte escreve): run em andamento muda de estado sem mudar a impressão,
 *     então ele nunca é "conferido", é relido a cada 60 s como antes;
 *   - a sentinela respondeu e a impressão é IGUAL (resposta que falha, torta
 *     ou sem `total_count` nunca vale como "igual");
 *   - a leitura tem menos de VIDA_MAXIMA_DA_LISTA_REAL_MS (15 min): o que a
 *     sentinela não enxerga (um run terminado antigo que foi re-executado —
 *     a T8 recusa re-run em loja da org) tem prazo, não é eterno;
 *   - a janela pedida continua coberta (a mesma regra de cobertura).
 * SÓ O JOB LIGA ISSO (opção `vidaMaximaDaLista`, passada por deps-do-job.mjs).
 * No PC (portão da release: livro-da-frota / dependenciasReais({ frota })) não
 * falta cota e ninguém relê a lista na hora de decidir: o padrão é a vida de
 * 60 s, a conferência fica desligada, nem a sentinela é chamada, e a lista é
 * relida aos 60 s como antes (um re-run manual de apply antigo não se esconde).
 * O livro não tem cache: é local e lido sempre — o run que o PRÓPRIO job cria
 * aparece na hora, sem chamada nenhuma.
 *
 * ORDEM: do mais novo ao mais antigo (createdAt; o empate fica com o id
 * maior), como lerRunsEmFaixas — nenhum run de nenhuma fonte se perde, e cada
 * run sai como cópia (mexer na lista não mexe no cache nem no livro).
 *
 * Só LÊ: nada aqui dispara, grava no livro ou fala com outro lugar que não o
 * `gh run list`/`gh run view --log` do repositório da frota.
 */

import {
  RUNS_LIDOS_POR_WORKFLOW,
  lerRunsEmFaixas,
  rodar,
} from "../publicar-release.mjs";
import { REPO_DA_FROTA } from "./esperar.mjs";
import { ehIdDoLivro } from "./livro.mjs";

/** Quanto uma leitura da lista real serve (do início dela). */
export const TTL_DA_LISTA_REAL_MS = 60_000;
/**
 * Quanto a MESMA leitura pode ser mantida por conferências no JOB (depois, lê
 * de novo). Só o job passa isto (`vidaMaximaDaLista`); sem a opção a conferência
 * fica DESLIGADA e vale o comportamento de sempre (relê aos 60 s).
 */
export const VIDA_MAXIMA_DA_LISTA_REAL_MS = 15 * 60_000;
/** O workflow da frota no job (T7): fora do livro, vale como apply em toda loja. */
export const WORKFLOW_DA_FROTA = "frota.yml";
const WORKFLOW_DO_APPLY = "aplicar-migrations.yml";
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_WORKFLOW = /^[a-z0-9][a-z0-9._-]*\.ya?ml$/;
const CAMPOS_DA_LISTA =
  "databaseId,displayTitle,headSha,createdAt,updatedAt,conclusion,status";

/** Erro com `code` (o campo que evidenciaDaProva e lerRunsEmFaixas leem). */
function recusa(code, mensagem) {
  return Object.assign(new Error(`evidência combinada: ${code}: ${mensagem}`), {
    code,
  });
}

/** O run no formato do `gh run list --json`, copiado. */
const daLista = (r) => ({
  databaseId: r.databaseId,
  displayTitle: r.displayTitle,
  headSha: r.headSha,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  conclusion: r.conclusion,
  status: r.status,
});

/** Horário sem leitura conta como o mais novo (aparece primeiro, nunca some no fim). */
const instante = (r) => {
  const t = Date.parse(r.createdAt);
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};
const doMaisNovo = (a, b) =>
  instante(b) - instante(a) || Number(b.databaseId) - Number(a.databaseId);

/**
 * O `gh` de verdade (os testes passam um dublê): o próprio `rodar` do portão,
 * sem cópia — tempo, buffer e a marca `transitorio` (comUmaRetentativa repete
 * UMA vez) vêm de lá. O repositório da frota vai sempre nos `args` (--repo).
 */
function ghReal(args, opcoes = {}) {
  return rodar("gh", args, opcoes);
}

/**
 * A impressão da lista de um workflow, da resposta da sentinela
 * (`GET …/actions/workflows/<arquivo>/runs?per_page=1`): total de runs + o run
 * mais novo (id, estado, conclusão, última atualização). `null` = resposta que
 * não se entende — nunca vale como "igual" (falha fechada).
 */
export function impressaoDaSentinela(bruto) {
  let j;
  try {
    j = JSON.parse(bruto);
  } catch {
    return null;
  }
  const total = j?.total_count;
  if (!Number.isSafeInteger(total) || total < 0) return null;
  if (!Array.isArray(j.workflow_runs)) return null;
  if (total === 0) return j.workflow_runs.length === 0 ? "vazio" : null;
  const r = j.workflow_runs[0];
  if (!Number.isSafeInteger(r?.id) || r.id <= 0) return null;
  return JSON.stringify([
    total,
    r.id,
    r.status ?? null,
    r.conclusion ?? null,
    r.updated_at ?? null,
  ]);
}

/** A leitura guardada cobre o pedido? (só para leitura que deu certo ou em curso) */
function cobre(e, p) {
  const desdeOk =
    e.desde === undefined || (Number.isFinite(p.desde) && e.desde <= p.desde);
  const ateOk =
    e.ate === undefined ||
    e.ate >= Math.min(p.ate ?? Number.POSITIVE_INFINITY, e.lidoEm);
  return desdeOk && ateOk && (e.emAndamento || !p.emAndamento);
}

const mesmaJanela = (e, p) =>
  e.desde === p.desde && e.ate === p.ate && e.emAndamento === p.emAndamento;

/**
 * A fonte combinada. `livro` = criarLivro(...) (o do job); `sha` = o SHA da
 * versão (40 hex); `rodarGh(args, opcoes)` = o gh (dublê nos testes);
 * `relogio` = { agora() ms } — o MESMO do livro (é ele que separa o run
 * restaurado do registrado depois); `runsDoLivro` = id(s) dos frota.yml que
 * escreveram este livro (um número, lista ou Set; ausente ou vazio = nenhum:
 * todo frota.yml conta).
 * Devolve { listarRuns, logDoRun, ehIncerto }.
 */
export function criarEvidenciaCombinada({
  livro,
  sha,
  rodarGh = ghReal,
  relogio = { agora: () => Date.now() },
  runsDoLivro = null,
  runProprio,
  vidaMaximaDaLista = TTL_DA_LISTA_REAL_MS,
} = {}) {
  if (
    typeof livro?.listarRuns !== "function" ||
    typeof livro?.logDoRun !== "function"
  )
    throw new Error("evidência combinada: sem o livro (listarRuns/logDoRun)");
  if (!RE_SHA.test(String(sha)))
    throw new Error(
      `evidência combinada: SHA da versão inválido (${JSON.stringify(sha ?? null)})`,
    );
  if (typeof rodarGh !== "function")
    throw new Error("evidência combinada: sem o gh");
  if (typeof relogio?.agora !== "function")
    throw new Error("evidência combinada: sem relógio");
  if (
    !Number.isSafeInteger(vidaMaximaDaLista) ||
    vidaMaximaDaLista < TTL_DA_LISTA_REAL_MS
  )
    throw new Error(
      `evidência combinada: vidaMaximaDaLista inválida (${String(vidaMaximaDaLista)}): inteiro de ms, no mínimo ${TTL_DA_LISTA_REAL_MS}`,
    );
  /** Conferência por sentinela só existe se a vida passa dos 60 s (o job). */
  const conferenciaLigada = vidaMaximaDaLista > TTL_DA_LISTA_REAL_MS;
  // o nome antigo ignorado em silêncio viraria "todo frota.yml conta"
  if (runProprio !== undefined)
    throw new Error(
      "evidência combinada: runProprio virou runsDoLivro (os ids dos frota.yml que escreveram o livro)",
    );
  const idsDoLivro =
    runsDoLivro === null || runsDoLivro === undefined
      ? []
      : typeof runsDoLivro === "number"
        ? [runsDoLivro]
        : Array.isArray(runsDoLivro) || runsDoLivro instanceof Set
          ? [...runsDoLivro]
          : null;
  if (
    !idsDoLivro ||
    !idsDoLivro.every(
      (id) => Number.isSafeInteger(id) && id > 0 && !ehIdDoLivro(id),
    )
  )
    throw new Error(
      `evidência combinada: runsDoLivro inválido (${JSON.stringify(runsDoLivro instanceof Set ? [...runsDoLivro] : runsDoLivro)}): ids de frota.yml no GitHub (número, lista ou Set), ou nada`,
    );
  /** Os frota.yml cujos applies estão no próprio livro (regra d). */
  const doLivro = new Set(idsDoLivro);

  const agora = () => {
    const t = relogio.agora();
    if (!Number.isSafeInteger(t) || t < 0)
      throw new Error(`evidência combinada: relógio inválido (${String(t)})`);
    return t;
  };
  /** O que já estava no livro antes disto é "restaurado" (regra e). */
  const criadoEm = agora();
  /** id virtual → { headSha, createdAt } de todo run virtual que esta fonte listou. */
  const vistos = new Map();
  /** workflow → { lidoEm, desde, ate, emAndamento, estado, promessa }. */
  const cache = new Map();

  const buscarNoGh =
    (workflow) =>
    async ({ created, status } = {}) =>
      JSON.parse(
        await rodarGh([
          "run",
          "list",
          "--workflow",
          workflow,
          ...(created ? ["--created", created] : []),
          ...(status ? ["--status", status] : []),
          "--limit",
          String(RUNS_LIDOS_POR_WORKFLOW),
          "--json",
          CAMPOS_DA_LISTA,
          // o repositório da frota, nunca o padrão do diretório
          "--repo",
          REPO_DA_FROTA,
        ]),
      );

  /** A sentinela: UMA requisição, a impressão da lista de `workflow` (null = não se entende). */
  const sentinela = async (workflow) =>
    impressaoDaSentinela(
      await rodarGh(
        [
          "api",
          `repos/${REPO_DA_FROTA}/actions/workflows/${workflow}/runs?per_page=1`,
        ],
        { timeout: 60_000 },
      ),
    );

  /** Lê a lista inteira (a impressão ANTES, depois a leitura) e a guarda. */
  const lerDeNovo = (workflow, p, t) => {
    const nova = {
      lidoEm: t,
      verificadoEm: t,
      ...p,
      estado: "lendo",
      impressao: null,
      volatil: true,
      conferencia: null,
    };
    nova.promessa = (async () => {
      // ANTES da leitura: run que nasce no meio dela entra na lista E muda a
      // impressão seguinte; tirada depois, ele ficaria nela e fora da lista
      if (conferenciaLigada)
        nova.impressao = await sentinela(workflow).catch(() => null);
      return lerRunsEmFaixas({ ...p, buscar: buscarNoGh(workflow) });
    })();
    cache.set(workflow, nova);
    nova.promessa.then(
      (lista) => {
        nova.estado = "lida";
        // run em andamento muda de estado sem mudar a impressão: nunca é conferido
        nova.volatil = lista.some(
          (r) => r?.status !== "completed" && !doLivro.has(r?.databaseId),
        );
      },
      (erro) => {
        // o estouro FICA (a mesma janela estoura igual); a falha de rede sai
        if (erro?.code === "JANELA_ESTOUROU") nova.estado = "estouro";
        else if (cache.get(workflow) === nova) cache.delete(workflow);
      },
    );
    return nova.promessa;
  };

  /**
   * A leitura guardada passou dos 60 s: uma sentinela diz se a lista ainda
   * vale. Quem pede ao mesmo tempo divide a sentinela e, se a lista mudou, a
   * releitura (o primeiro a voltar apaga a entrada; os outros acham a nova).
   */
  const conferir = (workflow, e, p, t) => {
    e.conferencia ??= {
      em: t,
      igual: sentinela(workflow).then(
        (impressao) => impressao !== null && impressao === e.impressao,
        () => false,
      ),
    };
    const { em, igual } = e.conferencia;
    return igual.then((vale) => {
      if (e.conferencia?.igual === igual) e.conferencia = null;
      if (vale) {
        // o prazo conta do INÍCIO da sentinela (o que ela viu é de depois dele)
        if (e.verificadoEm < em) e.verificadoEm = em;
        return e.promessa;
      }
      if (cache.get(workflow) === e) cache.delete(workflow);
      return listaReal(workflow, p);
    });
  };

  /** A lista REAL de `workflow` para a janela `p`: guardada, conferida ou lida. */
  const listaReal = (workflow, p) => {
    const t = agora();
    const e = cache.get(workflow);
    if (
      e &&
      t >= e.lidoEm &&
      t >= e.verificadoEm &&
      (e.estado === "estouro" ? mesmaJanela(e, p) : cobre(e, p))
    ) {
      if (t - e.verificadoEm < TTL_DA_LISTA_REAL_MS) return e.promessa;
      if (
        e.estado === "lida" &&
        !e.volatil &&
        e.impressao !== null &&
        t - e.lidoEm < vidaMaximaDaLista
      )
        return conferir(workflow, e, p, t);
    }
    return lerDeNovo(workflow, p, t);
  };

  /** Ids da lista real: inteiro positivo seguro FORA do espaço do livro. */
  const exigirIdsDoGithub = (runs, workflow) => {
    for (const r of runs) {
      const id = r?.databaseId;
      if (!Number.isSafeInteger(id) || id <= 0 || ehIdDoLivro(id))
        throw recusa(
          "ID_DO_GITHUB_INVALIDO",
          `a lista do GitHub de ${workflow} trouxe o id ${JSON.stringify(id)}: fora dos inteiros positivos ou dentro do espaço do livro (≥ 2^52), e o log iria ao lugar errado`,
        );
    }
  };

  const ehIncerto = (run) =>
    ehIdDoLivro(run?.databaseId) &&
    run.status !== "completed" &&
    !(Date.parse(run.createdAt) >= criadoEm);

  return {
    /**
     * Mesma assinatura e mesmo retorno de dependenciasReais().listarRuns:
     * (workflow, { desde, ate, emAndamento }) → Promise dos runs (formato do
     * `gh run list --json`), do mais novo ao mais antigo, das duas fontes.
     */
    async listarRuns(workflow, { desde, ate, emAndamento = false } = {}) {
      if (!RE_WORKFLOW.test(String(workflow)))
        throw new Error(
          `evidência combinada: workflow inválido (${String(workflow)})`,
        );
      const p = {
        desde: desde ?? undefined,
        ate: ate ?? undefined,
        emAndamento: emAndamento === true,
      };
      // (c) o estouro de qualquer leitura sobe como está (code JANELA_ESTOUROU)
      const reais = await listaReal(workflow, p);
      exigirIdsDoGithub(reais, workflow);
      const virtuais = await livro.listarRuns(workflow, p);
      for (const r of virtuais) {
        if (!ehIdDoLivro(r.databaseId))
          throw new Error(
            `evidência combinada: o livro devolveu o id ${r.databaseId}, fora do espaço dele`,
          );
        vistos.set(r.databaseId, {
          headSha: r.headSha,
          createdAt: r.createdAt,
        });
      }
      // (d) frota.yml de fora do livro = apply sem alvo, com os horários reais
      const frotaDeFora = [];
      if (workflow === WORKFLOW_DO_APPLY) {
        const frota = await listaReal(WORKFLOW_DA_FROTA, {
          ...p,
          emAndamento: true,
        });
        exigirIdsDoGithub(frota, WORKFLOW_DA_FROTA);
        for (const r of frota) {
          if (doLivro.has(r.databaseId)) continue;
          frotaDeFora.push({
            ...daLista(r),
            displayTitle: `${WORKFLOW_DA_FROTA} ${r.status}: ${String(r.displayTitle ?? "")}`,
          });
        }
      }
      // (a) os applies reais entram junto com os virtuais
      const todos = [...reais.map(daLista), ...virtuais, ...frotaDeFora];
      const ids = new Set();
      for (const r of todos) {
        if (ids.has(r.databaseId))
          throw recusa(
            "ID_DO_GITHUB_INVALIDO",
            `o run ${r.databaseId} veio duas vezes na lista de ${workflow}`,
          );
        ids.add(r.databaseId);
      }
      return todos.sort(doMaisNovo).map(daLista);
    },

    /** Mesma assinatura de dependenciasReais().logDoRun: (id) → Promise do log. */
    async logDoRun(id) {
      const n = Number(id);
      if (ehIdDoLivro(n)) {
        const visto = vistos.get(n);
        if (!visto)
          throw recusa(
            "SEM_EVIDENCIA",
            `o run virtual ${n} não passou pela lista desta fonte: sem o commit dele, o log não vale como prova`,
          );
        // (b) prova virtual só do SHA da versão
        if (visto.headSha !== sha)
          throw recusa(
            "SEM_EVIDENCIA",
            `o run virtual ${n} rodou no headSha ${String(visto.headSha).slice(0, 12)}, não no SHA da versão ${sha.slice(0, 12)}: não vale como prova`,
          );
        try {
          return await livro.logDoRun(n);
        } catch (e) {
          // (e) restaurado em andamento: ninguém sabe como acabou
          if (
            e?.codigo === "RUN_EM_ANDAMENTO" &&
            !(Date.parse(visto.createdAt) >= criadoEm)
          )
            throw recusa(
              "INCERTO",
              `o run virtual ${n} veio de uma execução anterior que parou no meio: ninguém sabe como terminou, e preencher a resolução não destrava este caso. A saída é publicar uma versão nova (o agente faz isso): o livro dela nasce limpo e cada loja é conferida de novo no banco`,
            );
          throw e;
        }
      }
      if (!Number.isSafeInteger(n) || n <= 0)
        throw new Error(
          `evidência combinada: id de run inválido (${String(id)})`,
        );
      return rodarGh(
        ["run", "view", String(n), "--log", "--repo", REPO_DA_FROTA],
        { timeout: 120_000 },
      );
    },

    /** (e) O run listado é virtual, de antes desta fonte, e não terminou? */
    ehIncerto,
  };
}
