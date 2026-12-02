/**
 * resolver-incertos.mjs — a D11 e o B-1 (01/12/2026, tarefa T6m da
 * SPEC-T6-FROTA-NO-JOB-01-12; B-1 do crítico de conjunto, decisão da hub):
 * o apply INCERTO que veio de um job anterior se resolve SOZINHO pela
 * atomicidade do ledger — e, antes, o run dele é FECHADO NO LIVRO.
 *
 * POR QUE O LIVRO É FECHADO ANTES (B-1): o apply que morreu no prazo, foi
 * morto pelo `encerrar` ou saiu 0 com o log recusado fica `in_progress` no
 * livro PARA SEMPRE (transporte-local.mjs). A T4 (evidencia-combinada +
 * evidenciaDaProva) faz apply em andamento vencer QUALQUER ficha "a" do mesmo
 * banco, até as posteriores: a ficha lida agora volta SEM_EVIDENCIA, o diário
 * recusa os três "como foi" e a loja (e, como a frota para no 1º erro, todas
 * as de depois) fica parada até um commit novo na base. Fechar o run no livro
 * faz a ficha "a" NOVA (um conferir só de leitura) voltar a ser a prova.
 *
 * AS QUATRO INVARIANTES DO FECHAMENTO (o revisor Opus as confere):
 *  1. NUNCA produz sucesso que o ledger não confirmou. A conclusão é
 *     `cancelled`, o log é uma linha ("fim desconhecido, resolvido pelo
 *     ledger"); quem prova é a ficha nova + o ledger (decidirAutoResolucao),
 *     nunca o fechamento. ESCOLHA DA CONCLUSÃO, dentro do que a T4 já aceita e
 *     SEM mudar a T4: a T4 lê de um apply só `status`, `createdAt` e
 *     `updatedAt` (evidenciaDaProva: `r.status !== "completed"` ou data depois
 *     do início da ficha) — qualquer conclusão serve a ela; a T9 só lê
 *     `success` (do frota.yml e da ficha); o esperar.mjs lê toda conclusão
 *     que não é `success` como FALHOU. `cancelled` é "terminou sem confirmar
 *     sucesso": nunca é lido como sucesso por ninguém, e `neutral`/`skipped`
 *     (que o GitHub trata como "passou" em checagens) ficam de fora.
 *  2. Só se fecha o apply de loja cujo disparo, no DIÁRIO, é INCERTO ainda
 *     sem resolução (ou já resolvido à mão e ainda `in_progress`), e só run
 *     VIRTUAL (id do espaço do livro, >= 2^52) que está no RETRATO tirado logo
 *     depois de restaurar e antes de qualquer passo do job novo: o run do job
 *     novo, o id real do GitHub, o run órfão sem disparo no diário e o run de
 *     outro commit ou outro título nunca entram (appliesRestauradosEmAndamento
 *     confere a ligação loja -> run do diário contra o livro).
 *  3. A ficha só vale se for do conferir que ESTE código disparou
 *     (`prova.runId`), estritamente posterior ao fechamento, e do mesmo SHA
 *     (o diário e o portão já exigem o resto: depois do disparo; título,
 *     commit e ferramenta do topo).
 *  4. Todos os applies restaurados em andamento são fechados ANTES do 1º
 *     conferir: um apply em andamento de OUTRA entrada do mesmo banco (a
 *     `tocaEsteBanco` da T4 olha o banco, não só o disparo) travaria a ficha
 *     de quem vem primeiro. Cada um é fechado pelo disparo da própria loja.
 *
 * O QUE SE RESOLVE (D11): disparo de apply, id virtual, `pedeResolver`, e
 *   - INCERTO (qualquer motivo: JOB_ANTERIOR_MORREU, PRAZO...); ou
 *   - FALHOU, só se o log do run no livro tem a marca "ESTADO DESCONHECIDO"
 *     que o aplicar-migrations.cjs imprime quando a transação pode ter
 *     comitado (T6w, item a) — e SÓ PARA "rodou". FALHOU sem a marca (a
 *     VERIFICAÇÃO depois do commit, erro conhecido, log recusado) continua
 *     FALHOU: "falha não se repete sozinha" (D-1) e quem olha é um humano.
 * POR QUE O FALHOU NUNCA VIRA "nao-rodou": a marca é larga demais. O
 * aplicar-migrations.cjs (:443) a imprime para qualquer erro do envelope que
 * não seja da trava, inclusive os bloqueios da impressão digital (FP_DIVERGIU,
 * FP_TABELA_AUSENTE, FP_SEM_PK), cuja mensagem diz "nada foi gravado"; e a
 * prova BEGIN/ROLLBACK roda SEM a impressão digital, então uma migration que
 * altera linhas existentes passa nela e falha sempre igual no envelope. Um
 * FALHOU com ledger vazio + ficha NEGATIVA + trava livre liberaria o refazer
 * a cada job, para sempre. Só o "rodou" tem prova do COMMIT (todas as versões
 * no ledger + ficha POSITIVA); o resto de um FALHOU é null e quem olha é um
 * humano. O "nao-rodou" automático é do INCERTO (fim desconhecido de verdade).
 * A decisão é a de `decidirAutoResolucao` (T6l): "rodou" com todas as versões
 * no ledger e ficha POSITIVA; "nao-rodou" (só INCERTO) com nenhuma versão,
 * ficha NEGATIVA e a trava (pg_locks 20261201,1) lida e LIVRE; o resto é null
 * e NADA é gravado: o disparo segue pendente (a loja para; o código de saída
 * do job é o INCERTO de `codigoDaFrota`, que a T6v calcula dos pendentes).
 *
 * A TRAVA: o repositório NÃO tem leitor do pg_locks (o conferir não o expõe).
 * Esta função recebe `lerTrava({ ref, projeto, disparo }) -> { lida, livre }`
 * e, sem ele, ou com resposta que não seja exatamente { lida: true, livre:
 * true }, ou com erro, a trava vale como NÃO LIDA: o "nao-rodou" nunca sai
 * sozinho (o "rodou" não depende dela: todas as versões no ledger são COMMITs
 * feitos). Quem escreve o leitor é a T6v/T13.
 * A TRAVA É LIDA DUAS VEZES, ANTES E DEPOIS DO CONFERIR (achado da revisão Opus,
 * 01/12/2026): lida só depois, um apply ainda rodando no servidor enquanto o
 * conferir lê (ledger vazio, ficha NEGATIVA) e que faz COMMIT antes da leitura
 * deixaria a trava livre e geraria um "nao-rodou" falso = migration repetida em
 * banco de cliente. A 1ª leitura é antes de disparar o conferir (se já veio ruim
 * o conferir sai igual, porque o "rodou" não depende da trava, mas a 2ª não se
 * faz); a 2ª é depois da ficha e do ledger lidos. O "nao-rodou" exige as DUAS
 * em { lida: true, livre: true }; qualquer outra coisa nas duas, inclusive
 * exceção, é INCERTO. NÃO fecha o apply que começa depois da 1ª e acaba antes
 * da 2ª com o ledger lido no meio (a requisição do runner morto já foi entregue
 * ao banco quando um job novo nasce: é um apply de OUTRA origem, e a T8 e a
 * guarda VERSAO_JA_REGISTRADA cuidam).
 *
 * O CONFERIR é só leitura: workflow `conferir-banco-da-loja.yml` com
 * { consulta, projeto, expected_sha }, pelo `api` do transporte. Nunca
 * `gravar_ledger`, nunca `aplicar`. Ele não é anotado no diário: não
 * deixa efeito, e o run virtual fica no livro.
 *
 * ANTES DE CRESCER (01/12/2026), os dois limites da fase 2, que é em série:
 *  - TETO: no máximo `p.tetoDeConferir` (padrão TETO_DE_CONFERIR_POR_JOB)
 *    conferir NOVOS por job, contando também a tentativa que o gh recusa; o
 *    resto PARA com TETO_DE_CONFERIR_DO_JOB (em `parados`, sem gravar nada) e o
 *    job seguinte continua dali. Sem ele, 300 lojas com apply FALHOU parado
 *    eram 300 conferir seguidos, a cada job, comendo a janela e a cota;
 *  - MEMÓRIA, SÓ DO FALHOU (no LIVRO, que o artefato leva de um job ao outro; o
 *    diário não muda de formato): o conferir deste SHA para a mesma loja e
 *    consulta, concluído com sucesso, criado depois do fim do apply e com menos
 *    de 3 h, é REAPROVEITADO em vez de pedir outro (e não gasta o teto), e passa
 *    por todas as conferências da ficha de um conferir novo (mesmo run, depois
 *    do fechamento, mesmo SHA). Serve ao FALHOU porque o único desfecho dele, o
 *    "rodou", um commit não desfaz: evidência de até 3 h vale. O INCERTO NÃO
 *    reaproveita: o "nao-rodou" dele depende da trava de AGORA, e a 2ª passada
 *    que "reconfere com a trava de agora" (ver IDEMPOTENTE) é o desenho. Livro
 *    que não se lê = sem memória (o teto segura).
 *
 * QUEM GRAVOU: este módulo abre o diário da pasta (como a T6o) com
 * usuario = "frota-no-job (ledger atômico)" e host = o informado; `quem` =
 * `usuario@host`. Quem chama NÃO pode estar segurando a trava da mesma pasta
 * (DIARIO_RECUSOU, codigo 2). ORDEM NO JOB (T6v-2): restaurar -> abrir o diário
 * -> fecharRestaurados (T6k) -> retrato do livro -> fechar o diário -> ESTA
 * função -> aplicarResolucoes (T6o: item que a auto-resolução já fechou cai
 * em NAO_PEDE_RESOLUCAO, código 2) -> atualizarFrota.
 *
 * IDEMPOTENTE: depois de resolvido o disparo não pede mais ninguém; o run já
 * fechado não é fechado de novo (o retrato só tem `in_progress`); uma 2ª
 * passada sobre um INCERTO que ficou null reconfere com a trava de agora.
 *
 * O QUE FICA DE FORA, e por quê: o disparo caído sem id (DISPARANDO / INCERTO
 * SEM_ID) — o run que ele talvez tenha deixado no livro não tem ligação com o
 * diário, e adivinhar a ligação por título é o que o appliesRestaurados...
 * recusa de propósito.
 */

import * as fsNode from "node:fs";
import path from "node:path";
import { provaDoApply as provaDoApplyReal } from "../../orquestrar-release.mjs";
import {
  ARQUIVO_DO_DIARIO,
  abrirDiario as abrirDiarioReal,
  pedeResolver,
} from "../diario.mjs";
import { dispararRun } from "../disparar.mjs";
import { REPO_DA_FROTA, criarDisjuntor, esperarRun } from "../esperar.mjs";
import { ehIdDoLivro } from "../livro.mjs";
import { tituloDoRun } from "../transporte-local.mjs";
import { decidirAutoResolucao } from "./auto-resolucao.mjs";
import {
  WORKFLOW_DO_APPLY,
  appliesRestauradosEmAndamento,
  defeitoDoRunDoDisparo,
  lerRunsDoLivro,
} from "./fechar-restaurados.mjs";
import { JANELA_DO_JOB_MS } from "./janela.mjs";

/** O `usuario` da resolução automática (SPEC, D11). */
export const USUARIO_DA_AUTO_RESOLUCAO = "frota-no-job (ledger atômico)";
/** Não é sucesso para ninguém (ver o cabeçalho, invariante 1). */
export const CONCLUSAO_DO_FECHAMENTO = "cancelled";
/** O log de UMA linha do run fechado; é também como o 2º passe o reconhece. */
export const LOG_DO_FECHAMENTO = "fim desconhecido, resolvido pelo ledger\n";
export const CODIGO_DA_RECUSA = 2;
/**
 * O TETO DE CONFERIR POR JOB (ANTES DE CRESCER). A fase 2 é em SÉRIE (um conferir
 * por vez) e roda antes de a frota andar: sem teto, 300 lojas com apply parado
 * viravam 300 conferir seguidos, comendo a janela do job e a cota. O orçamento
 * da fase é 1/6 da janela em que lojas novas abrem (JANELA_DO_JOB_MS, 270 min =
 * 45 min) e um conferir leva ~3 min [estimado: a medição real é da T13]; o que
 * passar do teto PARA com motivo TETO_DE_CONFERIR_DO_JOB e o job seguinte
 * continua dali (o que já foi conferido se reaproveita, ver abaixo).
 */
export const TEMPO_TIPICO_DO_CONFERIR_MS = 3 * 60_000;
export const ORCAMENTO_DA_FASE_DE_CONFERIR_MS = JANELA_DO_JOB_MS / 6;
export const TETO_DE_CONFERIR_POR_JOB = Math.floor(
  ORCAMENTO_DA_FASE_DE_CONFERIR_MS / TEMPO_TIPICO_DO_CONFERIR_MS,
);
/**
 * Um conferir do livro (deste SHA, da mesma loja e consulta) só se reaproveita
 * se tem menos que isto: o mesmo limite do refresco (IDADE_MAXIMA_DA_FICHA_MS),
 * folgado dentro das 6 h de validade da ficha no portão.
 */
export const IDADE_MAXIMA_DO_CONFERIR_REAPROVEITADO_MS = 3 * 3_600_000;
const WORKFLOW_DO_CONFERIR = "conferir-banco-da-loja.yml";
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_RAMO = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;
const RE_VERSAO_DO_ARQUIVO = /^(\d{13,14})_[^/]+\.sql$/;
const RE_ESTADO_DESCONHECIDO = /ESTADO DESCONHECIDO/;
const RE_CONTROLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Recusa desta porta: `codigo` 2 e `motivo` (o nome da regra). */
export class ResolverIncertosRecusado extends Error {
  constructor(motivo, mensagem) {
    super(mensagem);
    this.name = "ResolverIncertosRecusado";
    this.codigo = CODIGO_DA_RECUSA;
    this.motivo = motivo;
  }
}

const textoSeguro = (e) =>
  String(e?.message ?? e)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .slice(0, 300);

function exigirEntradas(p) {
  const falha = (campo, regra) => {
    throw new ResolverIncertosRecusado(
      "ENTRADA",
      `resolverAppliesIncertos: ${campo}: ${regra}`,
    );
  };
  if (!RE_SHA.test(String(p.sha))) falha("sha", "precisa ter 40 hex");
  if (
    typeof p.ramo !== "string" ||
    !RE_RAMO.test(p.ramo) ||
    p.ramo.includes("..")
  )
    falha("ramo", "precisa ser o ramo da release");
  if (typeof p.pasta !== "string" || p.pasta === "")
    falha("pasta", "precisa ser a pasta do diário");
  if (
    typeof p.host !== "string" ||
    p.host.trim() === "" ||
    p.host.length > 100 ||
    RE_CONTROLE.test(p.host)
  )
    falha("host", "precisa ser um texto curto sem controle (ex.: `run 123`)");
  if (
    typeof p.livro?.listarRuns !== "function" ||
    typeof p.livro?.logDoRun !== "function" ||
    typeof p.livro?.concluir !== "function"
  )
    falha("livro", "precisa ter listarRuns, logDoRun e concluir");
  if (!Array.isArray(p.retrato))
    falha("retrato", "precisa ser o retrato de lerAppliesEmAndamentoDoLivro");
  if (typeof p.api !== "function")
    falha("api", "precisa ser o api do transporte");
  if (typeof p.lerRun !== "function")
    falha("lerRun", "precisa ser o lerRun do transporte");
  if (typeof p.ritmo?.vez !== "function") falha("ritmo", "precisa ter vez()");
  if (
    typeof p.relogio?.agora !== "function" ||
    typeof p.relogio?.dormir !== "function"
  )
    falha("relogio", "precisa ter agora() e dormir(ms)");
  if (p.lerTrava !== undefined && typeof p.lerTrava !== "function")
    falha("lerTrava", "precisa ser uma função, ou ficar de fora");
  if (
    p.tetoDeConferir !== undefined &&
    !(Number.isSafeInteger(p.tetoDeConferir) && p.tetoDeConferir >= 1)
  )
    falha("tetoDeConferir", "precisa ser um inteiro de 1 em diante");
}

/** As versões (13-14 dígitos) do `migracoes` do apply; null se algum nome foge do padrão. */
function versoesDoApply(migracoes) {
  const nomes = String(migracoes ?? "")
    .split(",")
    .map((n) => n.trim());
  const versoes = nomes.map((n) => RE_VERSAO_DO_ARQUIVO.exec(n)?.[1]);
  if (nomes.length === 0 || versoes.some((v) => !v)) return null;
  return versoes;
}

const indexar = (runs) => new Map(runs.map((r) => [r.databaseId, r]));

/**
 * A MEMÓRIA do conferir (ANTES DE CRESCER): o conferir que um job anterior (ou
 * esta mesma passada) já fez DESTE SHA para a mesma loja e consulta está no
 * LIVRO, que vai e volta no artefato. Reaproveitá-lo é o que impede o FALHOU
 * parado de pedir um conferir novo a cada job. Só vale o que o `reaproveitavel`
 * confirma (ver nele). Livro que não se lê = sem memória (o teto segura).
 */
async function lerConferirsRecentes(livro, relogio) {
  const agora = relogio.agora();
  try {
    return await livro.listarRuns(WORKFLOW_DO_CONFERIR, {
      desde: agora - IDADE_MAXIMA_DO_CONFERIR_REAPROVEITADO_MS - 3_600_000,
      ate: agora + 3_600_000,
    });
  } catch {
    return [];
  }
}

/**
 * O conferir mais novo que serve de ficha para o disparo `d`: do livro (id
 * virtual), concluído com sucesso, com o título que o disparo do conferir teria
 * (loja e consulta), deste SHA, criado DEPOIS de `base` (o fim do apply, ou o
 * fechamento dele: antes disso a ficha não prova nada) e com menos de
 * IDADE_MAXIMA_DO_CONFERIR_REAPROVEITADO_MS. null = não há.
 */
function conferirReaproveitavel({ conferirs, d, projeto, sha, base, agora }) {
  if (!Number.isFinite(base)) return null;
  const titulo = tituloDoRun(WORKFLOW_DO_CONFERIR, {
    consulta: d.consulta,
    projeto,
    expected_sha: sha,
  });
  let melhor = null;
  for (const r of conferirs) {
    if (
      !ehIdDoLivro(r.databaseId) ||
      r.displayTitle !== titulo ||
      r.headSha !== sha ||
      r.status !== "completed" ||
      r.conclusion !== "success"
    )
      continue;
    const criado = Date.parse(r.createdAt);
    const fim = Date.parse(r.updatedAt);
    if (!Number.isFinite(criado) || !Number.isFinite(fim)) continue;
    if (!(criado > base)) continue;
    if (agora - fim > IDADE_MAXIMA_DO_CONFERIR_REAPROVEITADO_MS) continue;
    if (melhor === null || criado > melhor.criado) melhor = { r, criado };
  }
  return melhor?.r ?? null;
}

/**
 * Resolve os applies INCERTOS restaurados da `pasta` (ver o cabeçalho).
 * → { resolvidos, parados, fechadosNoLivro, ignorados, conferirsDisparados,
 * conferirsReaproveitados }; lança
 * ResolverIncertosRecusado (codigo 2) para entrada torta, diário que não abre
 * e livro que não se lê. Entrada torta, diário e a 1ª leitura do livro lançam
 * ANTES de qualquer fechamento ou disparo; a RELEITURA do livro depois de
 * fechar runs (fase 1 -> fase 2) pode lançar DEPOIS de já ter fechado: é
 * inofensivo (o fechamento é `cancelled`, nada vai ao diário, e a 2ª passada é
 * idempotente: o run já fechado não é fechado de novo).
 *
 * @param {object} p
 * @param {string} p.pasta     a pasta do diário (o que a restauração trouxe)
 * @param {string} p.sha       a release
 * @param {string} p.ramo      o ramo da release (o `ref` do dispatch)
 * @param {boolean} p.restaurado `true` só se a restauração trouxe o diário
 * @param {string} p.host      `run <GITHUB_RUN_ID>`
 * @param {object} p.livro     a instância RESTAURADA (listarRuns, logDoRun, concluir)
 * @param {Array}  p.retrato   lerAppliesEmAndamentoDoLivro, tirado antes de qualquer passo
 * @param {Function} p.api     o `api` do transporte (só o conferir sai por ele)
 * @param {Function} p.lerRun  o `lerRun` do transporte
 * @param {object} p.ritmo     criarRitmo()
 * @param {object} p.relogio   { agora(), dormir(ms) }
 * @param {Function} [p.lerTrava] ({ ref, projeto, disparo }) -> { lida, livre }
 * @param {object} [p.deps]    { provaDoApply, abrirDiario, fs, repo, ... } e o que a
 *                             provaDoApply lê (inventario, portao, relogio)
 */
export async function resolverAppliesIncertos(p) {
  exigirEntradas(p);
  const {
    pasta,
    sha,
    ramo,
    host,
    livro,
    retrato,
    api,
    lerRun,
    ritmo,
    relogio,
  } = p;
  const deps = p.deps ?? {};
  const resultado = {
    resolvidos: [],
    parados: [],
    fechadosNoLivro: [],
    ignorados: [],
    conferirsDisparados: 0,
    conferirsReaproveitados: 0,
  };
  const teto = p.tetoDeConferir ?? TETO_DE_CONFERIR_POR_JOB;
  const fs = deps.fs ?? fsNode;
  if (
    p.restaurado !== true ||
    !fs.existsSync(path.join(pasta, ARQUIVO_DO_DIARIO))
  )
    return resultado; // modo desconfiado: não há o que resolver (e não se cria diário vazio)

  let diario;
  try {
    diario = (deps.abrirDiario ?? abrirDiarioReal)({
      pasta,
      sha,
      usuario: USUARIO_DA_AUTO_RESOLUCAO,
      host,
      relogio,
    }).diario;
  } catch (e) {
    throw new ResolverIncertosRecusado(
      "DIARIO_RECUSOU",
      `o diário não abriu (${e?.codigo ?? "ERRO"}): ${textoSeguro(e)}`,
    );
  }
  try {
    const estado = diario.estado();
    const lerAplicacoes = async () => {
      try {
        return indexar(await lerRunsDoLivro(livro, WORKFLOW_DO_APPLY, relogio));
      } catch (e) {
        throw new ResolverIncertosRecusado(
          "LIVRO_NAO_LEU",
          `o livro não se lê (${e?.codigo ?? "ERRO"}): ${textoSeguro(e)}`,
        );
      }
    };
    let aplicacoes = await lerAplicacoes();

    // ---- fase 1: fechar NO LIVRO todo apply restaurado em andamento (B-1)
    const fechadoEm = new Map(); // id do disparo -> instante do fechamento
    const lista = appliesRestauradosEmAndamento({
      estadoDoDiario: estado,
      runsDoLivro: retrato,
    });
    for (const [loja, itens] of Object.entries(lista))
      for (const it of itens) {
        // INCERTO (ainda pendente ou já resolvido à mão, que não é motivo para
        // deixar o run travando a ficha do banco): o resto não se fecha
        const fechavel = it.situacao === "TERMINOU" && it.estado === "INCERTO";
        if (!fechavel) {
          resultado.ignorados.push({
            id: it.disparoId,
            loja,
            porque: "ESTADO_NAO_FECHAVEL",
          });
          continue;
        }
        const atual = aplicacoes.get(it.runId);
        if (!atual || atual.status !== "in_progress") continue; // já fechado
        try {
          const fechado = livro.concluir(it.runId, {
            conclusion: CONCLUSAO_DO_FECHAMENTO,
            log: LOG_DO_FECHAMENTO,
          });
          fechadoEm.set(it.disparoId, Date.parse(fechado.updatedAt));
          resultado.fechadosNoLivro.push({
            id: it.disparoId,
            loja,
            runId: it.runId,
            conclusao: CONCLUSAO_DO_FECHAMENTO,
            apenasFechou: it.resolvido === true,
          });
        } catch (e) {
          resultado.parados.push({
            id: it.disparoId,
            loja,
            porque: "FECHAMENTO_FALHOU",
            detalhe: textoSeguro(e),
          });
        }
      }
    if (resultado.fechadosNoLivro.length > 0)
      aplicacoes = await lerAplicacoes();

    // ---- fase 2: conferir e decidir, um disparo por vez
    const lerProva = deps.provaDoApply ?? provaDoApplyReal;
    const disjuntor = criarDisjuntor();
    const conferirsRecentes = await lerConferirsRecentes(livro, relogio);
    const parou = (d, loja, porque, detalhe = null) =>
      resultado.parados.push({ id: d.id, loja, porque, detalhe });
    const ignorou = (d, loja, porque) =>
      resultado.ignorados.push({ id: d.id, loja, porque });

    for (const [loja, l] of Object.entries(estado.lojas ?? {}))
      for (const d of l.disparos ?? []) {
        if (d.workflow !== WORKFLOW_DO_APPLY || !ehIdDoLivro(d.runId)) continue;
        if (!pedeResolver(d)) continue;
        const fim = d.resultado?.estado;
        if (fim !== "INCERTO" && fim !== "FALHOU") continue;
        if (resultado.parados.some((x) => x.id === d.id)) continue; // o fechamento falhou
        const run = aplicacoes.get(d.runId);
        if (run && defeitoDoRunDoDisparo(d, run, sha) !== null) {
          ignorou(d, loja, "RUN_NAO_E_DO_DISPARO");
          continue;
        }
        if (fim === "FALHOU") {
          if (run?.status !== "completed" || run.conclusion !== "failure") {
            ignorou(d, loja, "FALHOU_SEM_RUN_DE_FALHA");
            continue;
          }
          let log = "";
          try {
            log = await livro.logDoRun(d.runId);
          } catch {
            /* sem log legível não há marca */
          }
          if (!RE_ESTADO_DESCONHECIDO.test(log)) {
            ignorou(d, loja, "FALHOU_SEM_A_MARCA_DO_ESTADO_DESCONHECIDO");
            continue;
          }
        }
        if (run?.status === "in_progress") {
          parou(d, loja, "RUN_EM_ANDAMENTO_NAO_FECHADO");
          continue;
        }
        const projeto = d.inputs?.projeto;
        if (
          typeof d.consulta !== "string" ||
          d.consulta === "" ||
          typeof projeto !== "string" ||
          projeto === ""
        ) {
          parou(d, loja, "SEM_CONSULTA_OU_PROJETO");
          continue;
        }
        const versoes = versoesDoApply(d.inputs?.migracoes);
        if (!versoes) {
          parou(d, loja, "MIGRACOES_FORA_DO_PADRAO");
          continue;
        }
        // o instante a partir do qual a ficha vale: o fechamento (ou o fim do run já concluído)
        const base =
          fechadoEm.get(d.id) ?? (run ? Date.parse(run.updatedAt) : Number.NaN);

        // a 1ª leitura da trava, ANTES do conferir (só o INCERTO tem "nao-rodou"; num FALHOU a
        // trava nem se lê): se um apply ainda roda no servidor agora, a trava está ocupada e o
        // "nao-rodou" fica fora; se ela já está livre, a 2ª leitura (depois do ledger lido) tem
        // de confirmar. Só as DUAS, exatamente { lida: true, livre: true }, liberam o "nao-rodou".
        // Se esta falhar o conferir sai igual: o "rodou" não depende da trava e precisa dele.
        const lerTravaAgora = async () => {
          try {
            const t = await p.lerTrava({ ref: loja, projeto, disparo: d.id });
            return t?.lida === true && t?.livre === true;
          } catch {
            return false;
          }
        };
        const travaLivreAntes =
          fim === "INCERTO" && p.lerTrava ? await lerTravaAgora() : false;

        // o conferir: só leitura (nunca aplicar, nunca gravar_ledger). Antes de pedir
        // outro, o que este SHA já conferiu para esta loja e consulta (ver `lerConferirsRecentes`)
        const feito =
          fim === "FALHOU"
            ? conferirReaproveitavel({
                conferirs: conferirsRecentes,
                d,
                projeto,
                sha,
                base,
                agora: relogio.agora(),
              })
            : null;
        let disparado;
        if (feito) {
          disparado = { runId: feito.databaseId };
          resultado.conferirsReaproveitados += 1;
        } else {
          if (resultado.conferirsDisparados >= teto) {
            parou(
              d,
              loja,
              "TETO_DE_CONFERIR_DO_JOB",
              `já saíram ${teto} conferir neste job (o teto); rode o job de novo: o que já foi conferido se reaproveita e o resto avança`,
            );
            continue;
          }
          resultado.conferirsDisparados += 1;
          try {
            disparado = await dispararRun({
              disparo: {
                workflow: WORKFLOW_DO_CONFERIR,
                ref: ramo,
                inputs: { consulta: d.consulta, projeto, expected_sha: sha },
              },
              api,
              relogio,
              ritmo,
              repo: deps.repo ?? REPO_DA_FROTA,
            });
          } catch (e) {
            parou(d, loja, "CONFERIR_NAO_SAIU", textoSeguro(e));
            continue;
          }
          if (disparado.estado !== "DISPARADO") {
            parou(
              d,
              loja,
              "CONFERIR_NAO_SAIU",
              `${disparado.estado}${disparado.motivo ? `/${disparado.motivo}` : ""}`,
            );
            continue;
          }
          let espera;
          try {
            espera = await esperarRun({
              id: disparado.runId,
              etapa: "conferir",
              lerRun,
              relogio,
              disjuntor,
            });
          } catch (e) {
            parou(d, loja, "CONFERIR_NAO_TERMINOU", textoSeguro(e));
            continue;
          }
          if (espera.estado !== "SUCESSO") {
            parou(
              d,
              loja,
              "CONFERIR_NAO_TERMINOU",
              `${espera.estado}${espera.motivo ? `/${espera.motivo}` : ""}`,
            );
            continue;
          }
        }

        // a ficha "a" lida agora (a mesma leitura do --resolver)
        let lida;
        try {
          lida = await lerProva(d, { sha }, deps);
        } catch (e) {
          parou(d, loja, "SEM_PROVA", textoSeguro(e));
          continue;
        }
        if (lida === null || typeof lida !== "object" || lida.problema) {
          parou(
            d,
            loja,
            "SEM_PROVA",
            textoSeguro(lida?.problema ?? "a leitura não devolveu a ficha"),
          );
          continue;
        }
        const prova = lida.prova;
        const conclusiva =
          prova?.estado === "POSITIVA" || prova?.estado === "NEGATIVA";
        if (!conclusiva) {
          parou(
            d,
            loja,
            "SEM_DECISAO_DO_LEDGER",
            `a ficha está ${String(prova?.estado)}: ${textoSeguro(lida.motivoDaFicha ?? "")}`,
          );
          continue;
        }
        if (prova.runId !== disparado.runId) {
          parou(
            d,
            loja,
            "FICHA_DE_OUTRO_RUN",
            `a ficha lida é do run ${String(prova.runId)}, e o conferir disparado aqui é o ${disparado.runId}`,
          );
          continue;
        }
        const criado = Date.parse(String(prova.criadoEm ?? ""));
        if (
          !Number.isFinite(criado) ||
          (Number.isFinite(base) && !(criado > base))
        ) {
          parou(
            d,
            loja,
            "FICHA_ANTERIOR_AO_FECHAMENTO",
            `a ficha é de ${String(prova.criadoEm)} e o apply só acabou (ou foi fechado) em ${new Date(base).toISOString()}`,
          );
          continue;
        }

        // o ledger e a ficha, nas formas que a T6l lê
        const ledger = {
          lido: prova.ledger?.lido === true,
          versoes,
          doApply: Array.isArray(prova.ledger?.doApply)
            ? prova.ledger.doApply
            : [],
        };
        const ficha = {
          ok: prova.estado === "POSITIVA",
          estado: prova.estado,
          motivo: lida.motivoDaFicha ?? "",
          run: { databaseId: prova.runId, createdAt: prova.criadoEm },
        };
        // a 2ª leitura da trava, DEPOIS do conferir e do ledger lido: só importa para o
        // "nao-rodou" (nada no ledger e ficha negativa) e só se a 1ª já veio livre; senão fica
        // `lida: false` e a T6l não tem como devolver "nao-rodou" (ver "O QUE SE RESOLVE" e
        // "A TRAVA" no cabeçalho). Num FALHOU nenhuma das duas se lê.
        let trava = { lida: false };
        if (
          travaLivreAntes &&
          ledger.lido &&
          ledger.doApply.length === 0 &&
          prova.estado === "NEGATIVA" &&
          (await lerTravaAgora())
        )
          trava = { lida: true, livre: true };
        const como = decidirAutoResolucao(ledger, ficha, trava);
        if (como === null) {
          parou(
            d,
            loja,
            "SEM_DECISAO_DO_LEDGER",
            `${fim}: ledger ${ledger.doApply.length} de ${versoes.length} versões, ficha ${prova.estado}`,
          );
          continue;
        }
        const motivo = `auto-resolução D11 (ledger atômico): ${como}; ledger com ${ledger.doApply.length} de ${versoes.length} versões do apply; ficha ${d.consulta} ${prova.estado} do run ${prova.runId}${como === "nao-rodou" ? "; trava do banco lida e livre" : ""}`;
        try {
          diario.resolverDisparo(d.id, { como, motivo, prova });
        } catch (e) {
          parou(d, loja, "DIARIO_RECUSOU", textoSeguro(e));
          continue;
        }
        resultado.resolvidos.push({
          id: d.id,
          loja,
          como,
          runDaFicha: prova.runId,
        });
      }
    return resultado;
  } finally {
    diario.fechar();
  }
}
