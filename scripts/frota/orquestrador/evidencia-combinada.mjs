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
 *       INCERTO. Quem resolve é um humano (concluir no livro);
 *   (f) logDoRun vai pelo id: `ehIdDoLivro` → livro; inteiro positivo seguro
 *       fora desse espaço → `gh run view <id> --log` no repositório da frota.
 *       Id do GitHub dentro do espaço do livro tornaria o roteamento ambíguo:
 *       a lista inteira recusa com `code` ID_DO_GITHUB_INVALIDO (o único
 *       código novo deste módulo; nenhum dos existentes diz isso).
 *
 * O CACHE DA LISTA REAL (60 s, relógio injetável): uma leitura por workflow
 * serve toda pergunta que caia dentro dela nos 60 s seguintes ao seu início —
 * a janela pedida tem de estar coberta (`desde` igual ou mais novo, `ate` até
 * o instante da leitura, e emAndamento só se a guardada o tinha). Guarda a
 * PROMESSA (leituras ao mesmo tempo dividem uma chamada); falha de rede sai do
 * cache na hora; o JANELA_ESTOUROU fica, só para a MESMA janela. O PREÇO,
 * aceito no plano: um run real criado depois da leitura só aparece na
 * próxima, até 60 s depois (a trava mútua da T8 é quem fecha essa porta).
 * O livro não tem cache: é local e lido sempre.
 *
 * ORDEM: do mais novo ao mais antigo (createdAt; o empate fica com o id
 * maior), como lerRunsEmFaixas — nenhum run de nenhuma fonte se perde, e cada
 * run sai como cópia (mexer na lista não mexe no cache nem no livro).
 *
 * Só LÊ: nada aqui dispara, grava no livro ou fala com outro lugar que não o
 * `gh run list`/`gh run view --log` do repositório da frota.
 */

import { execFile } from "node:child_process";
import {
  RUNS_LIDOS_POR_WORKFLOW,
  falhaDeComandoEhTransitoria,
  lerRunsEmFaixas,
} from "../publicar-release.mjs";
import { REPO_DA_FROTA } from "./esperar.mjs";
import { ehIdDoLivro } from "./livro.mjs";

/** Quanto uma leitura da lista real serve (do início dela). */
export const TTL_DA_LISTA_REAL_MS = 60_000;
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

/** O `gh` de verdade (os testes passam um dublê): o mesmo `rodar` do portão. */
function ghReal(args, opcoes = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      {
        timeout: opcoes.timeout ?? 180_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      },
      (erro, stdout, stderr) => {
        if (erro) {
          const linha = String(stderr || "")
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean)
            .pop();
          const falha = new Error(
            `gh ${args[0]} ${args[1] ?? ""} falhou${linha ? `: ${linha.slice(0, 200)}` : ""}`,
          );
          // rede/tempo: comUmaRetentativa (o portão) repete UMA vez
          if (falhaDeComandoEhTransitoria(erro, stderr))
            falha.transitorio = true;
          reject(falha);
          return;
        }
        resolve(String(stdout));
      },
    );
  });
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

  /** A lista REAL de `workflow` para a janela `p`, com o cache de 60 s. */
  const listaReal = (workflow, p) => {
    const t = agora();
    const e = cache.get(workflow);
    if (
      e &&
      t >= e.lidoEm &&
      t - e.lidoEm < TTL_DA_LISTA_REAL_MS &&
      (e.estado === "estouro" ? mesmaJanela(e, p) : cobre(e, p))
    )
      return e.promessa;
    const nova = { lidoEm: t, ...p, estado: "lendo" };
    nova.promessa = lerRunsEmFaixas({ ...p, buscar: buscarNoGh(workflow) });
    cache.set(workflow, nova);
    nova.promessa.then(
      () => {
        nova.estado = "lida";
      },
      (erro) => {
        // o estouro FICA (a mesma janela estoura igual); a falha de rede sai
        if (erro?.code === "JANELA_ESTOUROU") nova.estado = "estouro";
        else if (cache.get(workflow) === nova) cache.delete(workflow);
      },
    );
    return nova.promessa;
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
              `o run virtual ${n} veio de uma execução anterior ainda em andamento: o fim dele é desconhecido — resolver à mão (concluir no livro)`,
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
