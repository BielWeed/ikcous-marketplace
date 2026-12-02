/* eslint-disable security/detect-object-injection -- as chaves de `lojas` vêm do diário já aberto (refs validados por RE_REF no diario.mjs) e as de `saida` são esses mesmos refs. */
/**
 * fechar-restaurados.mjs — o que o diário RESTAURADO diz de um disparo cujo
 * run morreu com o job anterior (01/12/2026, tarefa T6k da
 * SPEC-T6-FROTA-NO-JOB-01-12, invariante 12; ponto de entrada da T6m).
 *
 * POR QUE EXISTE: o job anterior pode ter morrido (prazo, OOM, cancelamento)
 * com um disparo EM_VOO no diário. O run dele era VIRTUAL (id do livro,
 * >= 2^52): quem o esperava era o processo que morreu, e ninguém mais o
 * espera. A restauração (T6j) traz diário e livro do mesmo artefato; aqui o
 * diário passa a dizer o que o livro sabe — nem mais, nem menos.
 *
 * O MAPEAMENTO (só disparo EM_VOO com id VIRTUAL; `ehIdDoLivro`):
 *   livro `completed success`           anotarFim SUCESSO (o que o esperarRun
 *                                       teria anotado se o job tivesse vivido);
 *   livro `completed` com outra         o que o esperarRun diz da conclusão
 *   conclusão                           (FALHOU/<conclusão>, ou INCERTO se a
 *                                       conclusão for desconhecida): o
 *                                       vocabulário é o do próprio esperar.mjs,
 *                                       chamado de verdade — nada reescrito;
 *   livro `in_progress`                 INCERTO / JOB_ANTERIOR_MORREU;
 *   run AUSENTE do livro                INCERTO / JOB_ANTERIOR_MORREU (o diário
 *                                       aponta para um run que o livro não
 *                                       prova: nada a afirmar — o SPEC não
 *                                       diz este caso; é a decisão fechada);
 *   run do livro que NÃO é o do         INCERTO / JOB_ANTERIOR_MORREU (outro
 *   disparo (sha ou título diferentes)  commit ou outros inputs: livro e diário
 *                                       de origens diferentes; nunca SUCESSO).
 * O que NUNCA se mexe: id REAL do GitHub (< 2^52: o run é do GitHub e a
 * frota o espera pela API), disparo que não está EM_VOO (DISPARANDO, TERMINOU:
 * já tem desfecho ou espera o humano, e anotarFim só aceita uma vez) e o
 * LIVRO (esta função só LÊ: o run que ficou `in_progress` continua assim; quem
 * decide o que fazer com ele é a T6m, D11, B-1 do crítico de conjunto).
 *
 * IDEMPOTENTE: depois da 1ª passada nenhum disparo está EM_VOO com run virtual;
 * a 2ª não acha nada e não escreve no diário (nem o `atualizadoEm` muda). O
 * `anotarFim` do diário só aceita um fim por disparo — duplicar é impossível.
 * ATOMICIDADE: primeiro LÊ e decide tudo (a parte que pode falhar: o livro
 * ilegível, JANELA_ESTOUROU); só então grava, um disparo por vez (cada
 * gravação do diário é atômica por arquivo). Leitura que falha = lança e o
 * diário fica como estava; disco que falha no meio = lança, o que já foi
 * gravado é válido e a próxima passada continua do que falta.
 *
 * FALHA FECHADA: nada aqui vira "pronto". O pior desvio possível é INCERTO
 * (o humano ou a D11 olham o ledger); SUCESSO só nasce de `completed success`
 * do MESMO commit e do MESMO título que o disparo pediu.
 *
 * O LIVRO é lido por `listarRuns` (a única leitura pública dele), com a
 * janela inteira [2018, agora + 1 h]: com 1.000 ou mais runs do workflow o
 * livro, como o GitHub, não devolve a lista sem faixa de datas (JANELA_ESTOUROU).
 *
 * O PONTO DE ENTRADA DA T6m (B-1, CONTRATOS "noite, 5"): para fechar NO LIVRO o
 * apply restaurado em andamento daquela loja (decisão da T6m, não daqui), ela
 * precisa saber, POR LOJA, quais applies restaurados estão em andamento:
 *   1. logo depois de restaurar, ANTES de o transporte abrir qualquer passo
 *      desta execução: `lerAppliesEmAndamentoDoLivro(livro)` tira o retrato
 *      dos applies virtuais `in_progress` (tudo o que está em andamento
 *      nesse instante veio do disco; depois, os do próprio job se misturariam);
 *   2. quando precisar: `appliesRestauradosEmAndamento({ estadoDoDiario,
 *      runsDoLivro: retrato })` (pura) devolve `{ [ref da loja]: [...] }`.
 * A ligação loja → run é a do DIÁRIO (a chave de `lojas` e o `runId` do
 * disparo), conferida com o livro (mesmo commit, mesmo título). O disparo
 * entra na lista já FECHADO (TERMINOU: INCERTO por esta função, nesta ou numa
 * execução anterior, ou até resolvido à mão): o run segue `in_progress` no
 * livro em todos esses casos, e é isso que trava a ficha. O que ainda está
 * EM_VOO no diário NÃO entra: depois de `fecharRestaurados` nenhum restaurado
 * continua assim; os únicos seriam do job novo (retrato tirado tarde).
 */

import { esperarRun } from "../esperar.mjs";
import { ehIdDoLivro } from "../livro.mjs";
import { WORKFLOWS_DO_TRANSPORTE, tituloDoRun } from "../transporte-local.mjs";

/** O motivo do INCERTO de um run que ninguém mais espera (SPEC, invariante 12). */
export const MOTIVO_JOB_ANTERIOR_MORREU = "JOB_ANTERIOR_MORREU";
export const WORKFLOW_DO_APPLY = "aplicar-migrations.yml";
/** Antes de qualquer run do livro (e do GitHub Actions): o começo da janela da leitura. */
const INICIO_DA_JANELA_MS = Date.parse("2018-01-01T00:00:00Z");
/** Folga para o relógio desta máquina diferir do que gravou o livro. */
const FOLGA_DA_JANELA_MS = 3600 * 1000;
const RELOGIO_REAL = Object.freeze({ agora: () => Date.now() });
/** esperarRun não dorme com run terminado; se dormisse, seria erro nosso. */
const RELOGIO_SEM_ESPERA = Object.freeze({
  agora: () => 0,
  dormir: () => {
    throw new Error(
      "fechar-restaurados: esperarRun tentou esperar um run já terminado",
    );
  },
});

function exigirRelogio(relogio) {
  if (typeof relogio?.agora !== "function")
    throw new Error("fechar-restaurados: relógio ausente");
  const t = relogio.agora();
  if (!Number.isFinite(t))
    throw new Error(`fechar-restaurados: relógio inválido (${String(t)})`);
  return t;
}

function exigirLivro(livro) {
  if (typeof livro?.listarRuns !== "function")
    throw new Error("fechar-restaurados: livro sem listarRuns");
}

/**
 * Todos os runs do `workflow` que o livro guarda, no formato do `gh run list`
 * (databaseId, displayTitle, headSha, createdAt, updatedAt, conclusion,
 * status), do mais novo ao mais antigo. Lê só; erro do livro (LIVRO_ILEGIVEL,
 * JANELA_ESTOUROU) sobe como está.
 */
export async function lerRunsDoLivro(livro, workflow, relogio = RELOGIO_REAL) {
  exigirLivro(livro);
  const agora = exigirRelogio(relogio);
  return livro.listarRuns(workflow, {
    desde: INICIO_DA_JANELA_MS,
    ate: agora + FOLGA_DA_JANELA_MS,
  });
}

/**
 * O retrato dos applies VIRTUAIS ainda `in_progress` no livro agora. Tire-o
 * logo depois de restaurar, antes de o transporte abrir passo desta execução
 * (ver o cabeçalho): é a entrada `runsDoLivro` de
 * `appliesRestauradosEmAndamento`.
 */
export async function lerAppliesEmAndamentoDoLivro(
  livro,
  relogio = RELOGIO_REAL,
) {
  const runs = await lerRunsDoLivro(livro, WORKFLOW_DO_APPLY, relogio);
  return runs.filter(
    (r) => ehIdDoLivro(r.databaseId) && r.status === "in_progress",
  );
}

/** O run `run` do livro é o que o disparo `d` do diário (da release `sha`) pediu? Texto do defeito, ou null. */
export function defeitoDoRunDoDisparo(d, run, sha) {
  if (run.headSha !== sha)
    return `o run do livro é do commit ${String(run.headSha)}, e o diário é da release ${sha}`;
  if (!WORKFLOWS_DO_TRANSPORTE.includes(d.workflow))
    return `o workflow ${String(d.workflow)} não é do transporte local`;
  if (run.displayTitle !== tituloDoRun(d.workflow, d.inputs ?? {}))
    return "o título do run do livro não é o do disparo (outros inputs)";
  return null;
}

/**
 * Decide o fim de UM disparo EM_VOO com id virtual, só lendo. `run` = o run
 * do livro (ou undefined). Devolve { estado, motivo, conclusao, porque }.
 */
async function decidirFim(d, run, sha) {
  const incerto = (porque) => ({
    estado: "INCERTO",
    motivo: MOTIVO_JOB_ANTERIOR_MORREU,
    conclusao: null,
    porque,
  });
  if (!run) return incerto("SEM_RUN_NO_LIVRO");
  if (defeitoDoRunDoDisparo(d, run, sha) !== null)
    return incerto("RUN_DO_LIVRO_NAO_E_DO_DISPARO");
  if (run.status !== "completed") return incerto("EM_ANDAMENTO_NO_LIVRO");
  // o vocabulário de um run terminado é o do esperar.mjs: ele roda de verdade
  // (o run já terminou: não espera nada), em vez de uma cópia da tabela dele
  const w = await esperarRun({
    id: run.databaseId,
    etapa: "conferir",
    lerRun: async () => ({
      databaseId: run.databaseId,
      status: run.status,
      conclusion: run.conclusion,
    }),
    relogio: RELOGIO_SEM_ESPERA,
  });
  return {
    estado: w.estado,
    motivo: w.motivo ?? null,
    conclusao: w.conclusao ?? null,
    porque: "CONCLUIDO_NO_LIVRO",
  };
}

/**
 * QUANDO CHAMAR (ajuste da revisão Opus da T6k): logo depois de restaurar e
 * ANTES de qualquer passo do job novo. Depois que o job novo abre um passo, o
 * disparo dele também está EM_VOO, com run virtual em andamento e o mesmo
 * commit: esta função o fecharia como INCERTO/JOB_ANTERIOR_MORREU, e o
 * `anotarFim` ao vivo do job lançaria "já terminou". A T6v-2 cumpre a ordem
 * (restauração → fechar → retrato → atualizarFrota); se esta função lançar, o
 * job sai com código ≠ 0 (nada foi gravado: tudo é decidido antes).
 *
 * Fecha no `diario` (o objeto de `abrirDiario`, aberto) os disparos EM_VOO
 * com id virtual, pelo que o `livro` (a instância restaurada, só lida) diz.
 * Devolve { fechados, deixados }: `fechados` = [{ id, loja, runId, estado,
 * motivo, conclusao, porque }] do que foi gravado; `deixados` = [{ id, loja,
 * runId, porque: "ID_REAL_DO_GITHUB" }] do que ficou como estava.
 */
export async function fecharRestaurados({
  diario,
  livro,
  relogio = RELOGIO_REAL,
}) {
  if (
    typeof diario?.estado !== "function" ||
    typeof diario?.anotarFim !== "function"
  )
    throw new Error("fechar-restaurados: diário sem estado/anotarFim");
  exigirLivro(livro);
  exigirRelogio(relogio);
  const estado = diario.estado();
  const porWorkflow = new Map();
  const runDoLivro = async (workflow, id) => {
    if (!porWorkflow.has(workflow))
      porWorkflow.set(
        workflow,
        new Map(
          (await lerRunsDoLivro(livro, workflow, relogio)).map((r) => [
            r.databaseId,
            r,
          ]),
        ),
      );
    return porWorkflow.get(workflow).get(id);
  };
  const decididos = [];
  const deixados = [];
  for (const [loja, l] of Object.entries(estado.lojas ?? {}))
    for (const d of l.disparos) {
      if (d.situacao !== "EM_VOO") continue;
      if (!ehIdDoLivro(d.runId)) {
        deixados.push({
          id: d.id,
          loja,
          runId: d.runId,
          porque: "ID_REAL_DO_GITHUB",
        });
        continue;
      }
      // um workflow fora do transporte nunca teve run no livro: nem se lê
      const run = WORKFLOWS_DO_TRANSPORTE.includes(d.workflow)
        ? await runDoLivro(d.workflow, d.runId)
        : undefined;
      decididos.push({
        id: d.id,
        loja,
        runId: d.runId,
        ...(await decidirFim(d, run, estado.sha)),
      });
    }
  // tudo lido e decidido: agora só gravação
  for (const f of decididos)
    diario.anotarFim(f.id, {
      estado: f.estado,
      motivo: f.motivo,
      conclusao: f.conclusao,
    });
  return { fechados: decididos, deixados };
}

/**
 * Por loja, os applies RESTAURADOS em andamento no livro (a T6m os fecha no
 * livro; esta função só LISTA, e não decide a conclusão). Pura.
 *   estadoDoDiario  o `diario.estado()` (a ligação loja → run é a dele);
 *   runsDoLivro     o retrato de `lerAppliesEmAndamentoDoLivro`, tirado antes
 *                   de o job abrir passo próprio (os restaurados e só eles).
 * Entra só o disparo de apply cujo run: é VIRTUAL, está `in_progress`, é do
 * mesmo commit do diário e tem o título que o disparo pediu — e é listado só
 * sob a loja do diário que o disparou (nunca a de outra). Qualquer dúvida
 * deixa o disparo FORA da lista: não fechar é o lado seguro (a loja para).
 * Devolve { [ref]: [{ disparoId, runId, projeto, migracoes, situacao,
 * estado, resolvido }] }, `estado` = o fim anotado (ou null se ainda EM_VOO).
 */
export function appliesRestauradosEmAndamento({ estadoDoDiario, runsDoLivro }) {
  if (
    estadoDoDiario === null ||
    typeof estadoDoDiario !== "object" ||
    estadoDoDiario.lojas === null ||
    typeof estadoDoDiario.lojas !== "object"
  )
    throw new Error("fechar-restaurados: estado do diário ausente");
  if (!Array.isArray(runsDoLivro))
    throw new Error("fechar-restaurados: runsDoLivro precisa ser uma lista");
  const emAndamento = new Map(
    runsDoLivro
      .filter((r) => ehIdDoLivro(r?.databaseId) && r.status === "in_progress")
      .map((r) => [r.databaseId, r]),
  );
  const saida = {};
  for (const [loja, l] of Object.entries(estadoDoDiario.lojas))
    for (const d of l.disparos ?? []) {
      if (d.workflow !== WORKFLOW_DO_APPLY || !ehIdDoLivro(d.runId)) continue;
      // ainda EM_VOO no diário = não é restaurado já fechado: é do job NOVO (o
      // retrato foi tirado tarde) ou a T6k ainda não rodou. Fora da lista.
      if (d.situacao !== "TERMINOU") continue;
      const run = emAndamento.get(d.runId);
      if (!run || defeitoDoRunDoDisparo(d, run, estadoDoDiario.sha) !== null)
        continue;
      (saida[loja] ??= []).push({
        disparoId: d.id,
        runId: d.runId,
        projeto: d.inputs?.projeto ?? null,
        migracoes: d.inputs?.migracoes ?? null,
        situacao: d.situacao,
        estado: d.resultado?.estado ?? null,
        resolvido: Boolean(d.resolucao),
      });
    }
  return saida;
}
