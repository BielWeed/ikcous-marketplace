/* eslint-disable security/detect-non-literal-fs-filename -- os caminhos são a pasta de trabalho (<RUNNER_TEMP>/frota) e a pasta do artefato (FROTA_PASTA_DO_ARTEFATO, que vem do workflow, nunca de rede), mais nomes fixos (diario.json, livro.json, resumo.md) ou lidos do readdir e aprovados pela lista branca do artefato; link simbólico é recusado antes de copiar e a pasta é exigida vazia e fora do repositório. */
/**
 * frota-no-job.mjs — o programa que o workflow frota.yml (T7) roda UMA vez por
 * versão (01/12/2026, tarefas T6v-1 e T6v-2 da SPEC-T6-FROTA-NO-JOB-01-12).
 *
 *   PARTE 1 (T6v-1)  `preChecarFrotaNoJob`: a PRÉ-CHECAGEM. Não toca loja,
 *                    banco, transporte nem arquivo; só lê, pelas dependências
 *                    que recebe, e decide se o job pode seguir.
 *   PARTE 2 (T6v-2)  `executarFrotaNoJob`: a pré-checagem e, passando, a ORDEM
 *                    do job (ver "A PARTE 2" no fim do cabeçalho): restaura,
 *                    fecha os restaurados, resolve os incertos, aplica as
 *                    resoluções do dono, prova o canário, monta o ensaio e roda
 *                    `atualizarFrota` em modo externo.
 *   PARTE 3 (T6v-3)  a janela dos 270 min, o prazo de fim (315 min), o refresco
 *                    das fichas, o resumo, o manifesto e o artefato (ver "A
 *                    PARTE 3" no fim do cabeçalho).
 *   PARTE 4 (T6v-4)  o `main` real, o `rodarGh`/`provarCanario` reais, o
 *                    `process.exit` explícito e o modo `--varrer` (ver "A
 *                    PARTE 4" no fim do cabeçalho).
 *
 * `preChecarFrotaNoJob(env, deps)` — `env` é o ambiente (o `main` passa
 * `process.env`; nunca é alterado). Tudo o que lê o mundo vem de `deps`, e
 * NENHUMA dependência é chamada antes de as entradas passarem:
 *
 *   deps.topoDoRamo(ramo)            → SHA do topo da base, ao vivo (GitHub);
 *                                      `ramo` sem o "refs/heads/"
 *   deps.commitExiste(sha)           → true se o commit existe no checkout
 *                                      (a T7 traz o histórico); só `true` vale
 *   deps.carregarLojas()             → o cadastro VALIDADO (lojas.cjs)
 *   deps.lerCanais()                 → canais-de-backend (publicar-release)
 *   deps.carregarOrgCentral()        → o org-central validado
 *   deps.montarInventarioDoJob(a)    → a T6d ({cadastro, canais, orgCentral});
 *                                      LANÇA se o org-central é inválido
 *   deps.conferirOrgAoVivo(a)        → a T6e ({lojas, slug, token, ambiente})
 *
 * A ORDEM (cada passo só roda se o anterior passou; a primeira falha encerra):
 *   1. entradas (T6c) e régua do token das lojas — puras, sem dependência;
 *   2. as dependências todas presentes;
 *   3. topo da base lido ao vivo; tem de ser o `sha` deste disparo;
 *   4. `sha_anterior` existe no checkout;
 *   5. inventário (T6d) com o cadastro validado — lido DEPOIS do topo;
 *   6. org ao vivo (T6e) com o token das lojas.
 *
 * O QUE DEVOLVE — O CONTRATO COM A T6v-2:
 *
 *   { ok: false, codigo: 2, etapa, motivo }
 *       `codigo` é o USO do orquestrar-release (entrada ou pré-checagem: nada
 *       foi disparado nem tocado). `etapa` é uma de ETAPAS_DA_PRECHECAGEM.
 *       `motivo` diz o campo ou a regra, e NUNCA o valor recebido, nem a
 *       mensagem do erro de uma dependência, nem um token (varrido do texto).
 *       Qualquer exceção, de qualquer dependência, também vira isto.
 *
 *   { ok: true,
 *     entradas,       as da T6c, já convertidas: sha, shaAnterior,
 *                     canarioProva, loginConferido, resolucoes, emVoo, runId,
 *                     attempt (1), actor, pasta (RUNNER_TEMP). Sem token;
 *     topo,           o SHA lido ao vivo (== entradas.sha);
 *     orgCentral,     { slug, nome, segredoDoGitHub } — só nomes, nunca o valor
 *                     do token; o token a T6v-2 lê do ambiente (T3: `tokenDaOrg`);
 *     inventario,     {
 *         lojas,      as lojas a atualizar: do inventário da T6d E confirmadas
 *                     ao vivo na org; pode ser [] (0 lojas é válido: a T6v-2
 *                     diz PRONTA sem abrir processo). NUNCA tem o canário, nem
 *                     IKCOUS, Savy ou loja de teste (guarda dupla, por ref);
 *         canario,    o ref do canário — SÓ aqui, para conferir a prova (D4);
 *                     a T6v-2 o entrega a `atualizarFrota` como `canarioProvado`,
 *                     não dentro de `lojas`;
 *         recusadas,  [{projeto, ref, motivo, detalhe}]: as da T6d mais as
 *                     FORA_DA_ORG ao vivo (T6e), nesta ordem;
 *         problemas,  sempre [] (qualquer problema do inventário é recusa) },
 *     alertas }       [{tipo, mensagem, recusadas}] para o resumo (T6v-3); NÃO
 *                     derrubam o job. Hoje dois tipos:
 *                       RECUSADAS_DO_CADASTRO  loja do cadastro fora do job sem
 *                         que ELA mesma confirme o motivo do desenho: só são
 *                         esperadas (sem alerta) NUNCA_NO_JOB e LOJA_DE_TESTE de
 *                         um ref da lista fixa (IKCOUS, Savy, 3 lojas de teste)
 *                         e CANARIO do ref do canário. O texto do motivo não
 *                         basta: LOJA_DE_TESTE e NUNCA_NO_JOB também nascem do
 *                         refDasFunctions (o nome da loja não decide nada
 *                         desde 02/12/2026), e uma assinante real nessas
 *                         regras tem de aparecer no alerta (motivo e ref vão
 *                         no texto e em `recusadas`);
 *                       FORA_DA_ORG_AO_VIVO  loja que o cadastro põe na org e o
 *                         `supabase projects list` não confirma (contrato da
 *                         T6e: lista paginada ou cortada cai aqui, o lado
 *                         seguro — a T6v-3 mostra no resumo, nunca em silêncio).
 *
 * O QUE A PARTE 1 NÃO FAZ (a parte 2, abaixo, faz): comparar `sha_anterior`
 * com o único SHA que o canário serve (a sondagem pública, T6f); restaurar o
 * artefato; conferir a prova do canário (T6g); a pausa do login (T6h:
 * `sha_anterior` ausente é ERRO, nunca "sem pausa"); as resoluções contra o
 * diário restaurado (T6o). O `sha`/topo DEPOIS desta leitura é da janela (T6v-3).
 *
 * ===========================================================================
 * A PARTE 2 — `executarFrotaNoJob(env, deps)` (T6v-2)
 * ===========================================================================
 * Pré-checagem (acima) e, só se ela passou, esta ORDEM (cada passo só roda se
 * o anterior passou; a pasta de trabalho é `<RUNNER_TEMP>/frota`, N-1 do
 * crítico de conjunto; o dono do diário aberto é quem o fecha):
 *
 *   1. restaurarParaOJob (T6j)      RECUSA = código 2; o livro v2 vem ABERTO
 *   2. ABRIR o diário da pasta      (só se restaurou um artefato)
 *   3. fecharRestaurados (T6k)      EM_VOO de run morto -> INCERTO/SUCESSO
 *   4. lerAppliesEmAndamentoDoLivro o RETRATO dos applies virtuais em andamento,
 *                                   tirado ANTES de qualquer passo do job novo
 *   5. FECHAR o diário              a T6m e a T6o abrem o diário da pasta e
 *                                   recusam (DIARIO_RECUSOU) se a trava é nossa
 *   6. resolverAppliesIncertos (T6m)  D11 + B-1: fecha o apply restaurado NO
 *                                   LIVRO e decide pela ficha "a" + ledger
 *   7. aplicarResolucoes (T6o)      as resoluções que o dono passou no disparo
 *   8. evidência: contexto da release, pausa do login (T6h, recalculada aqui),
 *                 prova do canário (T6g) e o ensaio do job (T6f, preguiçoso)
 *   9. ABRIR o diário e `atualizarFrota` em modo externo (T5)
 *
 * COMO AS COISAS SE LIGAM (cada uma é um teste):
 *  - UM livro só: o que a restauração abriu é o mesmo que a fonte combinada
 *    (portão, `provaDoApply`), o transporte, a T6k e a T6m leem e gravam. O
 *    `concluir` da T6m e a ficha lida logo depois têm de ver a mesma instância.
 *  - O canário (IKCOUS) vem só em `inventario.canario` e NUNCA em `lojas`
 *    (A-1 do crítico de conjunto); a IKCOUS e a Savy nunca chegam ao transporte.
 *  - 0 lojas é PRONTA, código 0, sem abrir processo. Prova do canário que não
 *    se lê/prova = CANARIO_PAROU, sem abrir processo (o ensaio nem roda).
 *  - NENHUM leitor de trava (pg_locks) é passado à T6m: ele não existe no
 *    repositório (T6v-3/T13). Sem ele nenhum "nao-rodou" automático sai: lado
 *    seguro. O "rodou" automático exige ledger completo e ficha POSITIVA.
 *  - Qualquer recusa antes de `atualizarFrota` (restauração, T6k, T6m, T6o,
 *    release, diário) = código 2 e `semArtefato: true` (B2): o job NÃO sobe
 *    diário nem livro. `atualizarFrota` que LANÇA no meio = código 3 (o diário
 *    pode ter disparo em voo) e o artefato sobe, como no orquestrar-release.
 *
 * O QUE DEVOLVE (nunca lança):
 *   { ok: false, codigo, etapa, motivo, semArtefato }
 *       codigo 2 (recusa, semArtefato true) ou 3 (frota lançou no meio,
 *       semArtefato false); `etapa` é de ETAPAS_DA_PRECHECAGEM ou
 *       ETAPAS_DA_PARTE_2; `motivo` sem token nem a mensagem de erro de fora;
 *   { ok: true, codigo, estado, resultado, semArtefato: false, ... }
 *       `resultado` = o de `atualizarFrota` (as lojas de fora do ensaio com o
 *       motivo REAL no `detalhe`, não o "por decisão" da frota.mjs);
 *       `codigo` = codigoDaFrota (3 se há disparo pendente no diário) e, se a
 *       frota deu PRONTA com loja que o ensaio deixou de fora, 1 (nunca 0:
 *       "pronta" com loja sem a versão é o 0 calado do crítico T6f);
 *       mais restauracao, fechadosRestaurados, autoResolucao,
 *       resolucoesGravadas, provaDoCanario, ensaio, lojasDeFora, alertas
 *       (os da pré-checagem e LOJAS_FORA_DO_ENSAIO), pendentes, pasta.
 *
 * ===========================================================================
 * A PARTE 3 — o fim do job (T6v-3), dentro de `executarFrotaNoJob`
 * ===========================================================================
 *   a. JANELA (270 min): a loja que a janela fechou antes de abrir fica
 *      NAO_ABERTA com o motivo da janela; o resultado é FROTA_DIVIDIDA e a saída
 *      é 1. As lojas de fora do ensaio seguem como na parte 2.
 *   b. PRAZO DE FIM (315 min): o transporte encerra, o livro, o resumo e o
 *      manifesto são gravados e o job sai (código 3 se a frota não terminou).
 *   c. REFRESCO (T6u): depois de `atualizarFrota` e ANTES de `encerrar`, mesmo
 *      com FROTA_DIVIDIDA, num try/catch. A saída é o MAIOR entre o código da
 *      frota e o do refresco; loja cuja ficha não volta POSITIVA é rebaixada a
 *      PARADA (REFRESCO_NEGATIVO); loja com ficha vencida não alcançada NÃO é
 *      PRONTA e a saída não é 0. No código 3 o refresco NÃO roda.
 *   d. RESUMO: `resumo.md` (e o GITHUB_STEP_SUMMARY) com as lojas por gravidade,
 *      TODAS as paradas com motivo, detalhe e conserto, o texto de fora do
 *      nosso controle escapado como Markdown e os alertas (LOJAS_FORA_DO_ENSAIO,
 *      RECUSADAS_DO_CADASTRO, FORA_DA_ORG_AO_VIVO). Passando de ~900 KB, as
 *      PRONTA são cortadas e o resumo diz quantas.
 *   e. ARTEFATO: uma pasta SÓ DO ARTEFATO (`FROTA_PASTA_DO_ARTEFATO`) com
 *      `diario.json`, `livro.json`, `logs/<id>.log` e o `manifesto.json`,
 *      montada DEPOIS de soltar a trava e encerrar o transporte. Link continua
 *      link (nada é seguido). Só monta/sobe com `semArtefato === false`.
 *   f. O que vem depois da frota (pendentes, código, lojas de fora, limpeza) é
 *      protegido pela guarda do código 3; livro que recusa segredo ou é
 *      incerto = código 3.
 *   O retorno é plano (sem Map, Set nem Date) e sem nenhum segredo.
 *   Códigos: 0 PRONTA; 1 janela/loja parada; 2 uso, entrada, inventário,
 *   restauração ou recusa; 3 livro recusa segredo/incerto ou a frota lançou;
 *   4 pausa do login; 5 vazamento (T6v-4).
 *
 * O ponto de encaixe do refresco, do resumo e do manifesto é entre `abrirParte2`
 * e o `encerrar` que ela devolve; o transporte, o diário e o livro continuam
 * abertos até `encerrar()`.
 *
 * AS DEPENDÊNCIAS DA PARTE 2 (`deps`, além das sete da pré-checagem): só
 * `rodarGh` (o `gh` do job, sem orçamento) e `provarCanario` (T6g ligada às
 * leituras só do GitHub) não têm padrão: a T6v-4 as monta. O resto tem o
 * módulo real como padrão e o nome do módulo como chave (restaurarParaOJob,
 * abrirDiario, fecharRestaurados, lerAppliesEmAndamentoDoLivro,
 * resolverAppliesIncertos, aplicarResolucoes, dependenciasDoJob,
 * criarTransporte, sondarLojas, montarEnsaioDoJob, contextoDaRelease,
 * pausaDoLogin, functionsDaRelease, atualizarFrota, criarOrcamento,
 * criarRitmo), mais relogio, raizDoRepo, rodarSupabase, executarGhDaApi, spawn,
 * sobrescritas, provaDeBoot e atualizarLoja — todas opcionais.
 *
 * ===========================================================================
 * A PARTE 4 — o `main` (T6v-4), no fim do arquivo
 * ===========================================================================
 * Importar este arquivo não roda nada. Rodado direto (`node frota-no-job.mjs`),
 * `rodarComoPrograma` roda o `main` e SAI com `process.exit(código)` explícito,
 * depois de esvaziar stdout e stderr (ver o comentário dela: sem o exit, o
 * prazo vencido deixaria o processo pendurado até os 330 min do job).
 *
 *   sem argumento       a frota: entradas FROTA_* válidas, SÓ ENTÃO as
 *                       dependências reais (`montarDependenciasReais`), a frota,
 *                       as linhas `FROTA {...}` (linhasDoLog) no stdout e o código;
 *   `--varrer <pasta>`  a varredura de segredo do artefato (invariante 13),
 *                       SEM ler as entradas FROTA_* (A-2): 0, ou 5 (nunca sobe);
 *   qualquer outra coisa  uso, código 2 (um typo nunca roda a frota inteira).
 *
 * O CÓDIGO: o da frota (0 a 4); resposta fora do contrato = 3; exceção = 2 antes
 * da frota, 3 depois dela (o diário diz o que ficou em voo), 5 no `--varrer`.
 * Código 2 escreve uma linha no GITHUB_STEP_SUMMARY. O leitor de trava é
 * `deps.lerTrava` (só chega à T6m), ligado em `montarDependenciasReais` quando o
 * ambiente traz o token da org; `provaDeBoot` e `lerTagDeParar` NÃO são
 * passados: os padrões da parte 2 valem.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fsNode from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inventariar } from "./conferir-frota.mjs";
import { montarAlertaAoDono } from "./orquestrador/alerta-ao-dono.mjs";
import { ARQUIVO_DO_DIARIO, abrirDiario } from "./orquestrador/diario.mjs";
import { RELOGIO_REAL, REPO_DA_FROTA } from "./orquestrador/esperar.mjs";
import { atualizarFrota } from "./orquestrador/frota.mjs";
import { functionsDaRelease } from "./orquestrador/functions.mjs";
import {
  ARQUIVO_DO_LIVRO,
  ARQUIVO_DO_MANIFESTO,
  PASTA_DOS_LOGS,
  ehNomeDoArtefato,
  gravarManifesto,
  lerBytesDoArtefato,
  lerManifesto,
  nomesDaPasta,
} from "./orquestrador/job/artefato.mjs";
import { dependenciasDoJob } from "./orquestrador/job/deps-do-job.mjs";
import { montarEnsaioDoJob } from "./orquestrador/job/ensaio-do-job.mjs";
import {
  CODIGO_DE_ENTRADA_INVALIDA,
  RAMO_DA_FROTA,
  lerEntradasDoJob,
} from "./orquestrador/job/entradas.mjs";
import {
  fecharRestaurados,
  lerAppliesEmAndamentoDoLivro,
  lerRunsDoLivro,
} from "./orquestrador/job/fechar-restaurados.mjs";
import {
  MOTIVOS_DO_JOB,
  montarInventarioDoJob,
} from "./orquestrador/job/inventario-do-job.mjs";
import {
  PRAZO_DE_FIM_MS,
  criarJanela,
  temporizadorReal,
} from "./orquestrador/job/janela.mjs";
import { conferirOrgAoVivo } from "./orquestrador/job/org-ao-vivo.mjs";
import { pausaDoLogin } from "./orquestrador/job/pausa-do-login.mjs";
import {
  CANARIO_DO_JOB,
  provarCanario,
} from "./orquestrador/job/prova-do-canario.mjs";
import { refrescarFichas } from "./orquestrador/job/refresco.mjs";
import {
  ResolucaoRecusada,
  aplicarResolucoes,
  identidadeDoJob,
} from "./orquestrador/job/resolucoes.mjs";
import {
  ResolverIncertosRecusado,
  TETO_DE_CONFERIR_POR_JOB,
  resolverAppliesIncertos,
} from "./orquestrador/job/resolver-incertos.mjs";
import { restaurarParaOJob } from "./orquestrador/job/restauracao.mjs";
import {
  criarOrcamentoDaApi,
  criarRitmoDoTransporte,
} from "./orquestrador/job/ritmo-e-orcamento.mjs";
import {
  criarDiagnosticoDaTrava,
  ligarLeitorDeTrava,
} from "./orquestrador/job/transporte-da-trava.mjs";
import {
  SEGREDOS_DA_VARREDURA,
  varrerPasta,
} from "./orquestrador/job/varredura.mjs";
import { ehIdDoLivro } from "./orquestrador/livro.mjs";
import { atualizarBancoDaLoja } from "./orquestrador/loja.mjs";
import { chamarPelaRede } from "./orquestrador/prova-de-boot.mjs";
import {
  exigirPastaForaDoRepo,
  gravarResumo,
  semChaves,
} from "./orquestrador/resumo.mjs";
import {
  REFS_NUNCA_TOCADAS,
  WORKFLOWS_DO_TRANSPORTE,
  criarTransporteLocal,
} from "./orquestrador/transporte-local.mjs";
import { CODIGO, codigoDaFrota } from "./orquestrar-release.mjs";
import {
  contextoDaRelease,
  dependenciasReais,
  evidenciaDaProva,
  lerCanais,
  migrationsDaRelease,
  rodar,
} from "./publicar-release.mjs";

export const ETAPAS_DA_PRECHECAGEM = Object.freeze({
  ENTRADAS: "ENTRADAS",
  TOKEN: "TOKEN",
  TOPO: "TOPO",
  SHA_ANTERIOR: "SHA_ANTERIOR",
  INVENTARIO: "INVENTARIO",
  ORG_AO_VIVO: "ORG_AO_VIVO",
  INTERNO: "INTERNO",
});
const E = ETAPAS_DA_PRECHECAGEM;

/** As sete dependências que a pré-checagem usa (o contrato do topo do arquivo). */
const NOMES_DAS_DEPENDENCIAS = Object.freeze([
  "topoDoRamo",
  "commitExiste",
  "carregarLojas",
  "lerCanais",
  "carregarOrgCentral",
  "montarInventarioDoJob",
  "conferirOrgAoVivo",
]);

const RE_SHA = /^[0-9a-f]{40}$/;
const RE_REF = /^[a-z]{20}$/;
/**
 * A régua do token da T3 (transporte-local.mjs, exigirToken): texto de 8 ou
 * mais caracteres ASCII imprimíveis, sem espaço, tabulação nem quebra de linha.
 * A T6c só confere presença e tamanho; quem precisa do valor como ele é (o
 * CLI e os filhos) confere aqui, antes de qualquer leitura.
 */
const RE_TOKEN_DA_ORG = /^[\x21-\x7e]{8,}$/;
const MAXIMO_DO_DETALHE = 600;
/** Abaixo disto não se varre o texto atrás de segredo (apagaria palavra comum). */
const MINIMO_PARA_VARRER = 8;

/** Recusa que se lança dentro da pré-checagem e vira o `{ ok: false }`. */
class PreChecagemRecusada extends Error {
  constructor(etapa, motivo) {
    super(motivo);
    this.etapa = etapa;
  }
}

function recusar(etapa, motivo) {
  throw new PreChecagemRecusada(etapa, motivo);
}

/** Só o código do erro, se for número ou nome em maiúsculas — nunca a mensagem. */
function codigoSeguro(erro) {
  const c = erro?.code;
  if (typeof c === "number") return ` (código ${c})`;
  return typeof c === "string" && /^[A-Z_]{1,30}$/.test(c) ? ` (${c})` : "";
}

/**
 * Chama uma dependência. Falha, síncrona ou assíncrona, vira recusa da
 * `etapa` SEM a mensagem do erro (ela pode citar linha de comando, saída do
 * gh ou um token).
 */
async function chamar(etapa, nome, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PreChecagemRecusada) throw e;
    return recusar(
      etapa,
      `${nome} falhou${codigoSeguro(e)}; a mensagem do erro não é impressa`,
    );
  }
}

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const ehLista = Array.isArray;

/** `objeto[nome]`; o `nome` é sempre um dos nomes fixos deste arquivo. */
function campo(objeto, nome) {
  // eslint-disable-next-line security/detect-object-injection -- `nome` nunca vem de fora: são as listas fixas deste arquivo.
  return objeto[nome];
}

/** O ref está na lista fixa (IKCOUS, Savy, lojas de teste)? `hasOwn` recusa `__proto__`. */
const nuncaTocada = (ref) =>
  typeof ref === "string" && Object.hasOwn(REFS_NUNCA_TOCADAS, ref);

/**
 * A recusa do cadastro é o DESENHO (não vira alerta) só quando a PRÓPRIA LOJA
 * confirma o motivo; o texto do motivo sozinho não basta, porque os mesmos
 * motivos também nascem do `refDasFunctions` (LOJA_DE_TESTE e NUNCA_NO_JOB):
 * uma assinante real com as functions da IKCOUS, ou de uma loja de teste,
 * ficaria fora do job calada.
 *   NUNCA_NO_JOB, LOJA_DE_TESTE  o ref da recusada está na lista fixa da T3
 *                                (IKCOUS, Savy, as 3 lojas de teste);
 *   CANARIO                      o ref da recusada é o canário do inventário.
 * Todo o resto é alerta, com o motivo e o ref à vista.
 */
function recusaEsperada(r, canario) {
  const ref = r?.ref;
  if (typeof ref !== "string") return false;
  if (
    r.motivo === MOTIVOS_DO_JOB.NUNCA_NO_JOB ||
    r.motivo === MOTIVOS_DO_JOB.LOJA_DE_TESTE
  )
    return nuncaTocada(ref);
  if (r.motivo === MOTIVOS_DO_JOB.CANARIO) return ref === canario;
  return false;
}

/** Só os campos de texto que o resumo usa; nada mais do objeto original passa. */
function enxugar(r) {
  const t = (v) => (typeof v === "string" ? v : null);
  return {
    projeto: t(r?.projeto),
    ref: t(r?.ref),
    motivo: t(r?.motivo),
    detalhe: t(r?.detalhe),
  };
}

function limitar(texto) {
  return texto.length > MAXIMO_DO_DETALHE
    ? `${texto.slice(0, MAXIMO_DO_DETALHE)}…`
    : texto;
}

/** O inventário que a T6d devolveu: forma, problemas e as guardas por ref. */
function exigirInventarioValido(inv) {
  if (
    !ehObjeto(inv) ||
    !ehLista(inv.lojas) ||
    !ehLista(inv.recusadas) ||
    !ehLista(inv.problemas)
  )
    recusar(
      E.INVENTARIO,
      "o inventário do job veio numa forma que não é a combinada",
    );
  if (inv.problemas.length > 0)
    recusar(
      E.INVENTARIO,
      `INVENTARIO_INVALIDO, nenhuma loja entra: ${limitar(inv.problemas.map(String).join("; "))}`,
    );
  if (typeof inv.canario !== "string" || !RE_REF.test(inv.canario))
    recusar(
      E.INVENTARIO,
      "o inventário do job não tem UM canário (a prova do canário precisa dele)",
    );
  const vistos = new Set();
  for (const l of inv.lojas) {
    if (!ehObjeto(l) || typeof l.ref !== "string" || !RE_REF.test(l.ref))
      recusar(E.INVENTARIO, "loja do inventário do job sem ref de 20 letras");
    if (nuncaTocada(l.ref))
      recusar(
        E.INVENTARIO,
        "uma loja da lista fixa (IKCOUS, Savy ou loja de teste) apareceu nas lojas do job: o job nunca a toca",
      );
    if (l.ref === inv.canario)
      recusar(
        E.INVENTARIO,
        "o canário apareceu dentro de `lojas`: ele fica só em `canario`, para conferir a prova",
      );
    if (vistos.has(l.ref))
      recusar(E.INVENTARIO, "uma loja aparece duas vezes no inventário do job");
    vistos.add(l.ref);
  }
}

/**
 * A resposta da org ao vivo: ok, e cada loja do inventário ou foi confirmada ou
 * foi recusada — nenhuma some, nenhuma nova aparece, nenhuma é as duas coisas.
 * → o Set dos refs confirmados.
 */
function exigirOrgAoVivoCoerente(org, inventario) {
  if (!ehObjeto(org) || org.ok !== true)
    recusar(
      E.ORG_AO_VIVO,
      `INVENTARIO_INVALIDO: a org ao vivo não confirmou o inventário${
        ehObjeto(org) && typeof org.detalhe === "string"
          ? `: ${limitar(org.detalhe)}`
          : ""
      }`,
    );
  if (!ehLista(org.lojas) || !ehLista(org.recusadas))
    recusar(
      E.ORG_AO_VIVO,
      "a org ao vivo respondeu numa forma que não é a combinada",
    );
  const doInventario = new Set(inventario.lojas.map((l) => l.ref));
  const confirmadas = new Set();
  for (const l of org.lojas) {
    const ref = ehObjeto(l) ? l.ref : undefined;
    if (!doInventario.has(ref) || confirmadas.has(ref))
      recusar(
        E.ORG_AO_VIVO,
        "a org ao vivo confirmou uma loja que não estava no inventário (ou a repetiu)",
      );
    confirmadas.add(ref);
  }
  const recusadas = new Set();
  for (const r of org.recusadas) {
    const ref = ehObjeto(r) ? r.ref : undefined;
    if (!doInventario.has(ref) || confirmadas.has(ref) || recusadas.has(ref))
      recusar(
        E.ORG_AO_VIVO,
        "a org ao vivo recusou uma loja que não estava no inventário, a repetiu, ou a confirmou também",
      );
    recusadas.add(ref);
  }
  if (confirmadas.size + recusadas.size !== doInventario.size)
    recusar(
      E.ORG_AO_VIVO,
      "a org ao vivo deixou uma loja do inventário sem confirmar nem recusar",
    );
  if (doInventario.size > 0 && confirmadas.size === 0)
    recusar(
      E.ORG_AO_VIVO,
      "INVENTARIO_INVALIDO: nenhuma loja do inventário aparece na org ao vivo",
    );
  return confirmadas;
}

function montarAlertas(inventario, orgRecusadas) {
  const alertas = [];
  const doCadastro = inventario.recusadas
    .filter((r) => !recusaEsperada(r, inventario.canario))
    .map(enxugar);
  if (doCadastro.length > 0)
    alertas.push({
      tipo: "RECUSADAS_DO_CADASTRO",
      mensagem: `${doCadastro.length} loja(s) do cadastro ficaram fora do job sem ser pelo desenho (o desenho é só IKCOUS, Savy e as 3 lojas de teste, por ref, e o canário): ninguém as atualiza neste disparo. ${limitar(doCadastro.map((r) => `${r.ref ?? "sem ref"} (${r.motivo ?? "sem motivo"})`).join("; "))}`,
      recusadas: doCadastro,
    });
  if (orgRecusadas.length > 0)
    alertas.push({
      tipo: "FORA_DA_ORG_AO_VIVO",
      mensagem: `${orgRecusadas.length} loja(s) que o cadastro põe na org não foram confirmadas pelo supabase projects list: ficam de fora (lista paginada ou cortada cai aqui, o lado seguro)`,
      recusadas: orgRecusadas.map(enxugar),
    });
  return alertas;
}

async function preChecar(env, deps) {
  // 1. as entradas, puras: nenhuma dependência foi tocada ainda
  const lidas = lerEntradasDoJob(env);
  if (!lidas.ok) recusar(E.ENTRADAS, lidas.motivo);
  const { entradas } = lidas;
  const token = env.SUPABASE_ACCESS_TOKEN_LOJAS;
  if (typeof token !== "string" || !RE_TOKEN_DA_ORG.test(token))
    recusar(
      E.TOKEN,
      "SUPABASE_ACCESS_TOKEN_LOJAS: precisa ser texto sem espaço nem quebra de linha, só ASCII imprimível (a régua do token da org)",
    );

  // 2. as dependências existem (falta de uma é defeito de quem montou o job)
  for (const nome of NOMES_DAS_DEPENDENCIAS)
    if (!ehObjeto(deps) || typeof campo(deps, nome) !== "function")
      recusar(E.INTERNO, `dependência ausente: ${nome}`);

  // 3. o topo da base, ao vivo, ANTES do inventário
  const ramo = RAMO_DA_FROTA.replace(/^refs\/heads\//, "");
  const lido = await chamar(E.TOPO, "topoDoRamo", () => deps.topoDoRamo(ramo));
  const topo = typeof lido === "string" ? lido.trim() : "";
  if (!RE_SHA.test(topo))
    recusar(
      E.TOPO,
      "o topo do ramo não veio como um SHA de 40 hexadecimais minúsculos",
    );
  if (topo !== entradas.sha)
    recusar(
      E.TOPO,
      "o topo do ramo não é o sha deste disparo: o ramo andou desde o disparo",
    );

  // 4. o sha_anterior existe no checkout
  const existe = await chamar(E.SHA_ANTERIOR, "commitExiste", () =>
    deps.commitExiste(entradas.shaAnterior),
  );
  if (existe !== true)
    recusar(
      E.SHA_ANTERIOR,
      "o sha_anterior não existe no checkout (falta o histórico, ou o SHA está errado)",
    );

  // 5. o inventário, com o cadastro VALIDADO
  const cadastro = await chamar(E.INVENTARIO, "carregarLojas", () =>
    deps.carregarLojas(),
  );
  const canais = await chamar(E.INVENTARIO, "lerCanais", () =>
    deps.lerCanais(),
  );
  const orgCentral = await chamar(E.INVENTARIO, "carregarOrgCentral", () =>
    deps.carregarOrgCentral(),
  );
  const inventario = await chamar(E.INVENTARIO, "montarInventarioDoJob", () =>
    deps.montarInventarioDoJob({ cadastro, canais, orgCentral }),
  );
  exigirInventarioValido(inventario);
  if (
    !ehObjeto(orgCentral) ||
    typeof orgCentral.nome !== "string" ||
    typeof orgCentral.segredoDoGitHub !== "string" ||
    !(orgCentral.slug === null || typeof orgCentral.slug === "string")
  )
    recusar(
      E.INVENTARIO,
      "a org-central veio numa forma que não é a combinada",
    );

  // 6. a org ao vivo
  const org = await chamar(E.ORG_AO_VIVO, "conferirOrgAoVivo", () =>
    deps.conferirOrgAoVivo({
      lojas: [...inventario.lojas],
      slug: orgCentral.slug,
      token,
      ambiente: env,
    }),
  );
  const confirmadas = exigirOrgAoVivoCoerente(org, inventario);

  return {
    ok: true,
    entradas,
    topo,
    orgCentral: {
      slug: orgCentral.slug,
      nome: orgCentral.nome,
      segredoDoGitHub: orgCentral.segredoDoGitHub,
    },
    inventario: {
      // as lojas são as DO INVENTÁRIO (T6d), na ordem dele, que a org confirmou:
      // a org ao vivo só filtra, nunca troca o objeto da loja
      lojas: inventario.lojas.filter((l) => confirmadas.has(l.ref)),
      canario: inventario.canario,
      recusadas: [
        ...inventario.recusadas.map(enxugar),
        ...org.recusadas.map(enxugar),
      ],
      problemas: [],
    },
    alertas: montarAlertas(inventario, org.recusadas),
  };
}

/** Tira do texto o valor de qualquer segredo conhecido do ambiente. */
function semSegredo(texto, segredos) {
  let limpo = texto;
  for (const s of segredos) limpo = limpo.split(s).join("[omitido]");
  return limpo;
}

/** Os tokens do ambiente com tamanho de varrer: saem de todo texto que sobe. */
function segredosDoAmbiente(env) {
  const segredos = [];
  if (ehObjeto(env))
    for (const nome of ["GH_TOKEN", "SUPABASE_ACCESS_TOKEN_LOJAS"]) {
      const v = campo(env, nome);
      if (typeof v === "string" && v.length >= MINIMO_PARA_VARRER)
        segredos.push(v);
    }
  return segredos;
}

/**
 * A pré-checagem do job (a PARTE 1). NUNCA lança: o que não se lê nem se
 * afirma é código 2.
 * @param {Record<string, unknown>} env  o ambiente (a T6v-4 passa process.env)
 * @param {object} deps  as sete dependências do topo do arquivo
 */
export async function preChecarFrotaNoJob(env, deps) {
  const segredos = [];
  try {
    // os tokens do ambiente, para varrer do motivo qualquer eco de dependência
    // (dentro do try: um getter que lança no ambiente também vira código 2)
    segredos.push(...segredosDoAmbiente(env));
    return await preChecar(env, deps);
  } catch (e) {
    const recusa =
      e instanceof PreChecagemRecusada
        ? e
        : new PreChecagemRecusada(
            E.INTERNO,
            "erro inesperado na pré-checagem; a mensagem do erro não é impressa",
          );
    return {
      ok: false,
      codigo: CODIGO_DE_ENTRADA_INVALIDA,
      etapa: recusa.etapa,
      motivo: semSegredo(recusa.message, segredos),
    };
  }
}

// ============================================================ A PARTE 2

export const ETAPAS_DA_PARTE_2 = Object.freeze({
  DEPENDENCIAS: "DEPENDENCIAS",
  RESTAURACAO: "RESTAURACAO",
  MONTAGEM: "MONTAGEM",
  DIARIO: "DIARIO",
  FECHAR_RESTAURADOS: "FECHAR_RESTAURADOS",
  RESOLVER_INCERTOS: "RESOLVER_INCERTOS",
  RESOLUCOES: "RESOLUCOES",
  RELEASE: "RELEASE",
  FROTA: "FROTA",
  INTERNO: "INTERNO",
});
const P2 = ETAPAS_DA_PARTE_2;

/** Sem estas duas a parte 2 não roda (não há padrão: a T6v-4 as monta). */
const DEPENDENCIAS_OBRIGATORIAS_DA_PARTE_2 = Object.freeze([
  "rodarGh",
  "provarCanario",
]);

/** As que têm padrão real e que um teste pode trocar: se vierem, são função. */
const DEPENDENCIAS_SUBSTITUIVEIS_DA_PARTE_2 = Object.freeze([
  "criarOrcamento",
  "criarRitmo",
  "restaurarParaOJob",
  "dependenciasDoJob",
  "criarTransporte",
  "abrirDiario",
  "fecharRestaurados",
  "lerAppliesEmAndamentoDoLivro",
  "resolverAppliesIncertos",
  "aplicarResolucoes",
  "contextoDaRelease",
  "pausaDoLogin",
  "functionsDaRelease",
  "sondarLojas",
  "montarEnsaioDoJob",
  "atualizarFrota",
  "atualizarLoja",
  // o PONTO onde o leitor de trava (pg_locks) entra: `lerTrava({ ref, projeto,
  // disparo }) -> { lida, livre }`. Só chega à T6m (resolverAppliesIncertos);
  // sem ele nenhum "nao-rodou" automático sai (lado seguro). Quem o monta é o
  // `montarDependenciasReais` (transporte-da-trava.mjs), só com token da org válido
  "lerTrava",
  // a parte 3 (T6v-3)
  "criarJanela",
  "lerTagDeParar",
  "refrescarFichas",
  "temporizador",
  "gravarResumo",
  "gravarManifesto",
  "escreverResumoDoPasso",
]);

/** Quanto o transporte espera filho vivo ao encerrar (nada vivo = não espera). */
const ESPERA_DO_ENCERRAMENTO_MS = 30_000;
const MAXIMO_DA_RECUSA = 1000;
const RE_CONTROLE_GLOBAL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const RAMO_CURTO = RAMO_DA_FROTA.replace(/^refs\/heads\//, "");
/** A raiz do checkout: o job roda `node scripts/frota/frota-no-job.mjs` dela. */
const RAIZ_DO_REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

/** Recusa da parte 2. `semArtefato`: o job NÃO monta pasta de artefato (B2). */
class Parte2Recusada extends Error {
  constructor(
    etapa,
    motivo,
    { codigoDeSaida = CODIGO_DE_ENTRADA_INVALIDA, semArtefato = true } = {},
  ) {
    super(motivo);
    this.etapa = etapa;
    this.codigoDeSaida = codigoDeSaida;
    this.semArtefato = semArtefato;
  }
}

function recusar2(etapa, motivo, opcoes) {
  throw new Parte2Recusada(etapa, motivo, opcoes);
}

/** O nome do erro de fora (`codigo` ou `code`, em maiúsculas ou número) — nunca a mensagem. */
function marcaDoErro(e) {
  const c =
    typeof e?.codigo === "string" || typeof e?.codigo === "number"
      ? e.codigo
      : e?.code;
  if (typeof c === "number") return ` (código ${c})`;
  return typeof c === "string" && /^[A-Z_]{1,30}$/.test(c) ? ` (${c})` : "";
}

/**
 * Um erro vindo de uma peça vira recusa da `etapa`. As recusas das PRÓPRIAS
 * portas da T6m e da T6o (classes com `codigo` 2 e `motivo`) trazem a mensagem
 * delas (são escritas para isso e nunca repetem o valor recebido); qualquer
 * outro erro não: a mensagem pode citar linha de comando, saída do gh ou token.
 * Nenhuma recusa presume que o livro ou o diário ficaram como estavam: quem
 * recusa já fechou o que abriu, e o job não sobe nenhum dos dois.
 */
function recusaDe(etapa, nome, e) {
  if (e instanceof Parte2Recusada) return e;
  if (e instanceof ResolverIncertosRecusado || e instanceof ResolucaoRecusada)
    return new Parte2Recusada(
      etapa,
      `${nome} recusou (${String(e.motivo)}): ${e.message}`,
    );
  return new Parte2Recusada(
    etapa,
    `${nome} falhou${marcaDoErro(e)}; a mensagem do erro não é impressa`,
  );
}

async function passo(etapa, nome, fn) {
  try {
    return await fn();
  } catch (e) {
    throw recusaDe(etapa, nome, e);
  }
}

/** Texto que sobe (motivo, resumo): sem o valor de segredo, sem controle, com teto. */
function limpar(texto, segredos) {
  return semSegredo(String(texto), segredos)
    .replace(RE_CONTROLE_GLOBAL, " ")
    .slice(0, MAXIMO_DA_RECUSA);
}

/** Cópia profunda de dado simples, com o valor de segredo tirado de todo texto. */
function limparProfundo(v, segredos) {
  if (typeof v === "string") return semSegredo(v, segredos);
  // Map, Set e Date viram `{}` num Object.entries: o retorno do job é dado simples
  // (ninguém deve depender deles), mas se um aparecer, o dado não some calado
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Set) return [...v].map((x) => limparProfundo(x, segredos));
  if (v instanceof Map)
    return Object.fromEntries(
      [...v].map(([k, x]) => [String(k), limparProfundo(x, segredos)]),
    );
  if (Array.isArray(v)) return v.map((x) => limparProfundo(x, segredos));
  if (ehObjeto(v))
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, limparProfundo(x, segredos)]),
    );
  return v;
}

/** A linha que destrava um disparo NO JOB: não há terminal, o dono dispara de novo. */
const comandoDeResolverDoJob = (id) =>
  `# ${id}: disparar a frota de novo com o input resolucoes='[{"id":"${id}","como":"<rodou|nao-rodou|falhou-corrigido>","motivo":"<o que foi conferido no Actions>"}]' (o orquestrar-release.mjs --resolver é do PC, não existe no job)`;

/**
 * As lojas que o ensaio deixou DE FORA mostram o motivo real: a frota.mjs
 * escreve "fora do ar por decisão" para elas, e a loja NÃO está adormecida.
 */
function comOMotivoDasLojasDeFora(resultado, lojasDeFora) {
  if (lojasDeFora.length === 0) return resultado;
  const porRef = new Map(lojasDeFora.map((l) => [l.ref, l]));
  return {
    ...resultado,
    lojas: resultado.lojas.map((l) => {
      const fora = porRef.get(l.ref);
      return fora
        ? {
            ...l,
            motivo: MOTIVO_DA_LOJA_DE_FORA,
            detalhe: `fora deste disparo, NÃO adormecida: ${fora.motivo}`,
          }
        : l;
    }),
  };
}
const MOTIVO_DA_LOJA_DE_FORA = "FORA_DO_ENSAIO";

/** Os recursos que o job abre, e o que a parte 3 precisa ler depois que eles fecham. */
function novosRecursos() {
  return {
    livro: null,
    diario: null,
    transporte: null,
    /** O livro do job: nunca zerado; depois de `encerrar` ainda LÊ (listarRuns, escritores). */
    livroDoJob: null,
    /** O que o `transporte.encerrar` devolveu (os applies que ele deixou EM ANDAMENTO). */
    encerramento: null,
    /** Os escritores do livro, lidos ANTES de ele fechar: vão ao manifesto. */
    escritores: null,
  };
}

/**
 * Monta e roda a parte 2 até o fim da frota E do refresco (o "depois da frota",
 * dentro da guarda do código 3). Devolve `{ resultado, encerrar }`:
 * `encerrar()` fecha o transporte, o diário e o livro (nessa ordem, sem lançar)
 * e é de QUEM CHAMA — `executarFrotaNoJob` o chama DEPOIS do refresco e ANTES do
 * resumo e do manifesto. Se lançar, já fechou tudo o que abriu.
 * `opcoes.inicioMs` = o início do PROCESSO (a janela e o prazo contam daqui);
 * `opcoes.recursos` = onde a parte 3 lê o que sobra depois de fechar.
 * @returns {Promise<{ resultado: object, encerrar: () => Promise<void> }>}
 */
export async function abrirParte2(pre, env, deps, opcoes = {}) {
  const recursos = opcoes.recursos ?? novosRecursos();
  const encerrar = async () => {
    const tentar = async (fn) => {
      try {
        await fn();
      } catch {
        /* melhor esforço: o que sobra de aberto sai com o processo */
      }
    };
    const transporte = recursos.transporte;
    recursos.transporte = null;
    if (transporte)
      await tentar(async () => {
        const fim = await transporte.encerrar({
          motivo: "fim da frota",
          esperaMs: ESPERA_DO_ENCERRAMENTO_MS,
        });
        if (ehObjeto(fim)) recursos.encerramento = fim;
      });
    const diario = recursos.diario;
    recursos.diario = null;
    if (diario) await tentar(() => diario.fechar());
    const livro = recursos.livro;
    recursos.livro = null;
    if (livro) {
      // os escritores vão ao manifesto: lidos antes de o livro fechar
      await tentar(() => {
        recursos.escritores = livro.escritores();
      });
      await tentar(() => livro.encerrar());
    }
  };
  try {
    return {
      resultado: await rodarParte2(pre, env, deps, recursos, opcoes.inicioMs),
      encerrar,
    };
  } catch (e) {
    await encerrar();
    throw e;
  }
}

async function rodarParte2(pre, env, deps, recursos, inicioDoJob) {
  const { entradas } = pre;
  const { sha, shaAnterior } = entradas;
  const segredos = segredosDoAmbiente(env);

  // 0. as dependências e a identidade do job: nada foi tocado
  for (const nome of DEPENDENCIAS_OBRIGATORIAS_DA_PARTE_2)
    if (typeof campo(deps, nome) !== "function")
      recusar2(P2.DEPENDENCIAS, `dependência ausente: ${nome}`);
  // as substituíveis, se vierem, são função: conferido AQUI, antes de tocar em
  // qualquer coisa (conferir no uso apanharia o erro com o diário já aberto)
  for (const nome of DEPENDENCIAS_SUBSTITUIVEIS_DA_PARTE_2)
    if (
      campo(deps, nome) !== undefined &&
      typeof campo(deps, nome) !== "function"
    )
      recusar2(P2.DEPENDENCIAS, `dependência inválida (não é função): ${nome}`);
  const dep = (nome, padrao) => {
    const v = campo(deps, nome);
    if (v === undefined) return padrao;
    if (typeof v !== "function")
      recusar2(P2.DEPENDENCIAS, `dependência inválida (não é função): ${nome}`);
    return v;
  };
  const relogio = deps.relogio ?? RELOGIO_REAL;
  if (
    typeof relogio?.agora !== "function" ||
    typeof relogio?.dormir !== "function"
  )
    recusar2(P2.DEPENDENCIAS, "relogio precisa ter agora() e dormir(ms)");
  // o início do PROCESSO: a janela (270 min) e o prazo (315 min) contam daqui
  const inicioMs = inicioDoJob ?? deps.inicioMs ?? relogio.agora();
  if (!Number.isFinite(inicioMs))
    recusar2(P2.DEPENDENCIAS, "inicioMs precisa ser um número (ms)");
  if (
    deps.limiteDoResumoBytes !== undefined &&
    !(
      Number.isSafeInteger(deps.limiteDoResumoBytes) &&
      deps.limiteDoResumoBytes > 0
    )
  )
    recusar2(
      P2.DEPENDENCIAS,
      "limiteDoResumoBytes precisa ser um inteiro positivo",
    );
  const identidade = await passo(P2.DEPENDENCIAS, "identidadeDoJob", () =>
    identidadeDoJob(env),
  );
  const pasta = path.join(entradas.pasta, "frota");
  const tokenDaOrg = campo(env, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const orcamento = await passo(P2.MONTAGEM, "criarOrcamento", () =>
    dep("criarOrcamento", criarOrcamentoDaApi)({ relogio }),
  );

  // 1. restaurar: o livro v2 volta ABERTO, com o run atual como escritor
  const restauracao = await passo(P2.RESTAURACAO, "restaurarParaOJob", () =>
    dep(
      "restaurarParaOJob",
      restaurarParaOJob,
    )({
      rodarGh: orcamento.envolverGh(deps.rodarGh),
      sha,
      base: RAMO_CURTO,
      runIdAtual: entradas.runId,
      destino: pasta,
      relogio,
    }),
  );
  if (typeof restauracao?.livro?.encerrar === "function") {
    recursos.livro = restauracao.livro;
    recursos.livroDoJob = restauracao.livro;
  }
  if (!ehObjeto(restauracao) || typeof restauracao.estado !== "string")
    recusar2(P2.RESTAURACAO, "a restauração respondeu numa forma desconhecida");
  if (restauracao.estado === "RECUSA")
    recusar2(
      P2.RESTAURACAO,
      `restauração recusada: ${String(restauracao.motivo)}${
        ehObjeto(restauracao.detalhe)
          ? ` ${JSON.stringify(restauracao.detalhe)}`
          : ""
      }`,
    );
  if (
    restauracao.estado !== "RESTAURADO" &&
    restauracao.estado !== "DESCONFIADO"
  )
    recusar2(P2.RESTAURACAO, "a restauração respondeu um estado desconhecido");
  // só um artefato restaurado traz diário; sem ele não há o que fechar nem resolver
  const restaurado = restauracao.estado === "RESTAURADO";
  const { livro } = restauracao;

  // o portão e o transporte, no MESMO livro (nada é disparado ainda)
  const portao = await passo(P2.MONTAGEM, "dependenciasDoJob", () =>
    dep(
      "dependenciasDoJob",
      dependenciasDoJob,
    )({
      sha,
      livro,
      relogio,
      runIdAtual: entradas.runId,
      restauracao: restaurado ? restauracao.proveniencia : null,
      tokenDaOrg,
      ambiente: env,
      rodarGh: deps.rodarGh,
      rodarSupabase: deps.rodarSupabase,
      executarGhDaApi: deps.executarGhDaApi,
      orcamento,
      sobrescritas: deps.sobrescritas,
    }),
  );
  if (!ehObjeto(portao))
    recusar2(
      P2.MONTAGEM,
      "dependenciasDoJob respondeu numa forma desconhecida",
    );
  const transporte = await passo(P2.MONTAGEM, "criarTransporte", () =>
    dep(
      "criarTransporte",
      criarTransporteLocal,
    )({
      sha,
      ramo: RAMO_CURTO,
      raizDoRepo: deps.raizDoRepo ?? RAIZ_DO_REPO,
      pasta,
      livro,
      tokenDaOrg,
      relogio,
      ...(deps.spawn ? { spawn: deps.spawn } : {}),
    }),
  );
  recursos.transporte = transporte;
  if (
    typeof transporte?.api !== "function" ||
    typeof transporte?.lerRun !== "function" ||
    typeof transporte?.encerrar !== "function"
  )
    recusar2(P2.MONTAGEM, "o transporte não tem api, lerRun e encerrar");
  const ritmo = await passo(P2.MONTAGEM, "criarRitmo", () =>
    dep("criarRitmo", criarRitmoDoTransporte)({ relogio }),
  );
  // a janela dos 270 min (e as travas do job): UM embrulho de `atualizarLoja`;
  // a loja que ela não deixou abrir é NAO_ABERTA (nunca PRONTA, nunca "adormecida")
  const janela = await passo(P2.MONTAGEM, "criarJanela", () =>
    dep(
      "criarJanela",
      criarJanela,
    )({
      inicioMs,
      relogio,
      lerTopo: () => deps.topoDoRamo(RAMO_CURTO),
      lerTag: deps.lerTagDeParar ?? lerTagPeloGh(portao.rodarGh),
      orcamento,
      api: portao.api,
      sha,
    }),
  );
  const envolvida = await passo(P2.MONTAGEM, "envolverAtualizarLoja", () =>
    janela.envolverAtualizarLoja(dep("atualizarLoja", atualizarBancoDaLoja)),
  );
  const atualizarLojaDoJob = async (args) => {
    const r = await envolvida(args);
    if (
      ehObjeto(r) &&
      r.daJanela === true &&
      (!ehLista(r.passos) || r.passos.length === 0)
    )
      return {
        estado: "NAO_ABERTA",
        ref: r.ref ?? args?.loja?.ref ?? null,
        motivo: r.motivo ?? null,
        detalhe: r.detalhe ?? null,
        passos: [],
        daJanela: true,
      };
    return r;
  };
  const temporizador = dep("temporizador", temporizadorReal);

  const abrir = dep("abrirDiario", abrirDiario);
  const abrirDoJob = (nome) =>
    passo(P2.DIARIO, nome, () => {
      const aberto = abrir({
        pasta,
        sha,
        usuario: identidade.usuario,
        host: identidade.host,
        relogio,
      });
      if (typeof aberto?.diario?.fechar !== "function")
        recusar2(P2.DIARIO, "o diário não abriu numa forma conhecida");
      recursos.diario = aberto.diario;
      return aberto.diario;
    });
  const soltarODiario = () => {
    const d = recursos.diario;
    recursos.diario = null;
    d?.fechar();
  };

  // 2-5. com o diário ABERTO: fechar os restaurados e tirar o retrato do livro,
  // ANTES de qualquer passo do job novo; depois FECHAR (a T6m e a T6o o abrem)
  let fechadosRestaurados = { fechados: [], deixados: [] };
  let retrato = [];
  if (restaurado) {
    const diario = await abrirDoJob("abrirDiario (restaurados)");
    try {
      fechadosRestaurados = await passo(
        P2.FECHAR_RESTAURADOS,
        "fecharRestaurados",
        () =>
          dep(
            "fecharRestaurados",
            fecharRestaurados,
          )({ diario, livro, relogio }),
      );
      retrato = await passo(
        P2.FECHAR_RESTAURADOS,
        "lerAppliesEmAndamentoDoLivro",
        () =>
          dep("lerAppliesEmAndamentoDoLivro", lerAppliesEmAndamentoDoLivro)(
            livro,
            relogio,
          ),
      );
    } finally {
      soltarODiario();
    }
  }

  // o que a ficha "a" (provaDoApply) lê: as lojas do job, o portão e o relógio
  const inventarioDoJob = () => ({
    lojas: pre.inventario.lojas,
    canario: pre.inventario.canario,
    recusadas: pre.inventario.recusadas,
    problemas: [],
  });
  const depsDaProva = { inventario: inventarioDoJob, portao, relogio };

  // 6. a D11 + B-1 (sem leitor de trava, nenhum "nao-rodou" automático)
  const autoResolucao = await passo(
    P2.RESOLVER_INCERTOS,
    "resolverAppliesIncertos",
    () =>
      dep(
        "resolverAppliesIncertos",
        resolverAppliesIncertos,
      )({
        pasta,
        sha,
        ramo: RAMO_CURTO,
        restaurado,
        host: identidade.host,
        livro,
        retrato,
        api: transporte.api,
        lerRun: transporte.lerRun,
        ritmo,
        relogio,
        deps: depsDaProva,
        // só se vier: sem a chave, a T6m não tem leitor (nenhum "nao-rodou" sozinho)
        ...(typeof deps.lerTrava === "function"
          ? { lerTrava: deps.lerTrava }
          : {}),
      }),
  );

  // 7. as resoluções do dono (depois da auto-resolução: o que ela já fechou
  // cai em NAO_PEDE_RESOLUCAO, e a mensagem diz isso)
  const resolucoesGravadas = await passo(
    P2.RESOLUCOES,
    "aplicarResolucoes",
    async () => {
      try {
        return await dep(
          "aplicarResolucoes",
          aplicarResolucoes,
        )({
          resolucoes: entradas.resolucoes,
          env,
          pasta,
          sha,
          restaurado,
          deps: depsDaProva,
        });
      } catch (e) {
        if (
          e instanceof ResolucaoRecusada &&
          e.motivo === "NAO_PEDE_RESOLUCAO"
        ) {
          const sozinhas = (autoResolucao?.resolvidos ?? [])
            .map((r) => r.id)
            .filter((id) => entradas.resolucoes.some((r) => r.id === id));
          if (sozinhas.length > 0)
            throw new ResolucaoRecusada(
              e.motivo,
              `${e.message}. ${sozinhas.join(", ")} já foi resolvido SOZINHO nesta execução, pela conferência do ledger (D11): tire-o da lista resolucoes e dispare de novo`,
            );
        }
        throw e;
      }
    },
  );

  // 8. a release: contexto, functions e a pausa do login (recalculada AQUI)
  const { politica, canais } = portao;
  const contexto = await passo(P2.RELEASE, "contextoDaRelease", () =>
    dep(
      "contextoDaRelease",
      contextoDaRelease,
    )({ sha, politica, canais, deps: portao }),
  );
  if (!ehObjeto(contexto) || !ehLista(contexto.funcoesDoSha))
    recusar2(P2.RELEASE, "o contexto da release veio numa forma desconhecida");
  const pausarDepoisDoCanario = await passo(P2.RELEASE, "pausaDoLogin", () =>
    dep(
      "pausaDoLogin",
      pausaDoLogin,
    )({
      sha,
      shaAnterior,
      funcoesDoSha: contexto.funcoesDoSha,
      lerArquivoNoSha: portao.lerArquivoNoSha,
    }),
  );
  const functions = await passo(P2.RELEASE, "functionsDaRelease", async () =>
    (
      await dep(
        "functionsDaRelease",
        functionsDaRelease,
      )({
        sha,
        shaAnterior,
        funcoesDoSha: contexto.funcoesDoSha,
        lerArquivoNoSha: portao.lerArquivoNoSha,
      })
    ).map((f) => f.nome),
  );
  const release = { sha, canais, contexto, functions, shaAnterior };

  // a prova do canário: o que não se lê nem se prova é CANARIO_PAROU, nunca erro
  let prova;
  try {
    prova = await deps.provarCanario({
      sha,
      shaAnterior,
      runIdProva: entradas.canarioProva,
      validadeHoras: canais?.validadeDaEvidenciaHoras ?? 6,
      agora: relogio.agora(),
      portao,
      contexto,
    });
  } catch (e) {
    prova = {
      ok: false,
      motivo: "PROVA_NAO_LIDA",
      detalhe: `a prova do canário lançou${marcaDoErro(e)}; a mensagem do erro não é impressa`,
    };
  }
  const provaDoCanario =
    ehObjeto(prova) && prova.ok === true && ehObjeto(prova.prova)
      ? { ok: true, runId: prova.prova.runId ?? null }
      : {
          ok: false,
          motivo: ehObjeto(prova)
            ? String(prova.motivo ?? "SEM_MOTIVO")
            : "PROVA_ILEGIVEL",
          detalhe: ehObjeto(prova) ? String(prova.detalhe ?? "") : "",
        };

  // o ensaio do job (T6f) é PREGUIÇOSO: a atualizarFrota só o chama depois da
  // prova do canário (sem prova, nem a sondagem sai)
  let ensaioDoJob = null;
  const ensaiar = async () => {
    const sondagem = await dep("sondarLojas", (p, pt) =>
      inventariar(p, { pedirVercel: false, fetchImpl: pt.fetchImpl }),
    )(politica, portao);
    ensaioDoJob = dep(
      "montarEnsaioDoJob",
      montarEnsaioDoJob,
    )({
      sondagem,
      politica,
      canais,
      inventario: pre.inventario,
      sha,
      shaAnterior,
      problemasDoContexto: contexto.problemas ?? [],
    });
    return ensaioDoJob.ensaio;
  };
  const provaDeBoot = deps.provaDeBoot ?? {
    chamar: chamarPelaRede({
      chavePublicaDe: (ref) => ensaioDoJob?.chavesPublicas?.get(ref),
      fetchImpl: portao.fetchImpl,
    }),
    listarSegredos: portao.listarSegredos,
  };

  // 9. a frota, em modo externo, com o diário de novo aberto (a trava é nossa)
  const diario = await abrirDoJob("abrirDiario (frota)");
  const comPrazo = (fn) =>
    comPrazoDeFim(fn, { relogio, inicioMs, temporizador });
  const doCodigo3 = (o, e) =>
    new Parte2Recusada(
      P2.FROTA,
      `${o}${marcaDoErro(e)}; o diário diz o que ficou em voo (a mensagem do erro não é impressa)`,
      { codigoDeSaida: CODIGO.INCERTO, semArtefato: false },
    );
  let resultado;
  try {
    const feita = await comPrazo(() =>
      dep(
        "atualizarFrota",
        atualizarFrota,
      )({
        release,
        inventario: {
          lojas: [...pre.inventario.lojas],
          canario: pre.inventario.canario,
          recusadas: [...pre.inventario.recusadas],
          problemas: [],
        },
        ensaiar,
        emVoo: entradas.emVoo,
        deps: portao,
        provaDeBoot,
        diario,
        api: transporte.api,
        lerRun: transporte.lerRun,
        relogio,
        ritmo,
        pausarDepoisDoCanario,
        comandoDeResolver: comandoDeResolverDoJob,
        // a quarentena e as lojas que nunca dormem (desligada = a 1ª parada fecha)
        politica,
        ensaio: "externo",
        canarioProvado: provaDoCanario.ok ? prova.prova : null,
        loginConferido: entradas.loginConferido,
        atualizarLoja: atualizarLojaDoJob,
      }),
    );
    if (feita.prazo)
      throw new Parte2Recusada(
        P2.FROTA,
        `o prazo de fim do job (${PRAZO_DE_FIM_MS / 60_000} min) chegou com a frota ainda rodando: o transporte foi encerrado e o diário diz o que ficou em voo`,
        { codigoDeSaida: CODIGO.INCERTO, semArtefato: false },
      );
    resultado = feita.valor;
    if (!ehObjeto(resultado) || !ehLista(resultado.lojas))
      throw new Error("resultado da frota fora da forma");
  } catch (e) {
    // o diário pode ter disparo em voo: o artefato sobe e o código é INCERTO
    if (e instanceof Parte2Recusada) throw e;
    throw doCodigo3("a frota lançou no meio", e);
  }

  // 10. o DEPOIS da frota — refresco, pendentes, código, lojas de fora, limpeza —
  // tudo dentro da guarda do código 3: um erro aqui, com as lojas já tocadas,
  // nunca sai como "2 sem artefato"
  try {
    return await depoisDaFrota({
      pre,
      env,
      dep,
      comPrazo,
      segredos,
      resultado,
      ensaioDoJob,
      release,
      portao,
      transporte,
      ritmo,
      relogio,
      inicioMs,
      janela,
      diario,
      pasta,
      restauracao,
      restaurado,
      fechadosRestaurados,
      autoResolucao,
      resolucoesGravadas,
      provaDoCanario,
    });
  } catch (e) {
    if (e instanceof Parte2Recusada) throw e;
    throw doCodigo3("o fechamento depois da frota lançou", e);
  }
}

// ============================================================ A PARTE 3

/** As lojas que não pedem nada a ninguém: PRONTA, adormecida/fora do ar e de teste. */
const ESTADOS_QUE_NAO_DIVIDEM = new Set(["PRONTA", "FORA_DO_AR", "RECUSADA"]);
export const MOTIVO_REFRESCO_NAO_ALCANCOU = "REFRESCO_NAO_ALCANCOU";
const MAXIMO_DA_MENSAGEM_DO_REFRESCO = 300;

/** Tira o valor de qualquer segredo do texto e troca as chaves (JWT, tokens) — ANTES de escapar. */
function textoSeguro(texto, segredos) {
  return semChaves(semSegredo(String(texto ?? ""), segredos));
}

/**
 * O refresco, a frota e o resto podem ser cortados aos 315 min do processo:
 * `fn` corre contra um temporizador; vence quem chegar primeiro. O temporizador
 * é SEMPRE cancelado (um setTimeout vivo seguraria o processo por horas).
 * → { prazo: true } ou { valor }; erro de `fn` sobe como está.
 */
async function comPrazoDeFim(fn, { relogio, inicioMs, temporizador }) {
  const restante = Math.max(0, inicioMs + PRAZO_DE_FIM_MS - relogio.agora());
  const t = temporizador(restante);
  try {
    if (
      typeof t?.promessa?.then !== "function" ||
      typeof t.cancelar !== "function"
    )
      throw new Error("temporizador fora da forma ({ promessa, cancelar })");
    const vencedor = await Promise.race([
      Promise.resolve()
        .then(fn)
        .then(
          (valor) => ({ valor }),
          (erro) => ({ erro, falhou: true }),
        ),
      t.promessa.then(() => ({ prazo: true })),
    ]);
    if (vencedor.prazo) return { prazo: true };
    if (vencedor.falhou) throw vencedor.erro;
    return { valor: vencedor.valor };
  } finally {
    t?.cancelar?.();
  }
}

/**
 * A leitura da tag de parar pelo gh do job (o EMBRULHADO, que conta a cota):
 * `matching-refs` devolve a lista (vazia = não existe), sem depender de 404.
 * Só vale a tag de nome EXATO. O que não se lê LANÇA: a janela fecha (falha fechada).
 */
function lerTagPeloGh(rodarGh) {
  return async (nome) => {
    if (typeof rodarGh !== "function")
      throw new Error("sem gh para ler a tag de parar");
    const saida = await rodarGh(
      ["api", `repos/${REPO_DA_FROTA}/git/matching-refs/tags/${nome}`],
      { timeout: 120_000 },
    );
    let lista;
    try {
      lista = JSON.parse(String(saida));
    } catch {
      throw new Error("a lista de tags não é JSON");
    }
    if (!Array.isArray(lista))
      throw new Error("a lista de tags não é uma lista");
    return lista.some((x) => x?.ref === `refs/tags/${nome}`);
  };
}

/** O que a janela diz AGORA (null = aberta). Nunca lança. */
function fechamentoDaJanela(janela) {
  try {
    const m = janela?.motivo?.();
    return ehObjeto(m) && typeof m.motivo === "string"
      ? { motivo: m.motivo, detalhe: String(m.detalhe ?? "") }
      : null;
  } catch {
    return null;
  }
}

/** As lojas PRONTA (sem o canário) sem prova de ficha viram PARADA: nunca PRONTA sem prova. */
function rebaixarProntas(lojas, detalhe, codigo) {
  const naoAlcancadas = [];
  const novas = lojas.map((l) => {
    if (l?.estado !== "PRONTA" || l.canario === true) return l;
    naoAlcancadas.push({
      ref: l.ref,
      titulo: l.titulo ?? null,
      motivo: MOTIVO_REFRESCO_NAO_ALCANCOU,
      detalhe,
    });
    return {
      ...l,
      estado: "PARADA",
      motivo: MOTIVO_REFRESCO_NAO_ALCANCOU,
      detalhe,
      refresco: { resultado: "NAO_ALCANCADA", consultas: [] },
    };
  });
  return {
    lojas: novas,
    codigo,
    refresco: {
      estado: "FROTA_DIVIDIDA",
      codigo,
      falhou: codigo === 3,
      linhasDoResumo: [detalhe],
      rebaixadas: [],
      naoAlcancadas,
      frescas: [],
      refrescadas: [],
      disparos: 0,
      fechadoPor: null,
    },
  };
}

/**
 * O refresco devolveu o que se combinou? Lança se não: nunca se confia no que
 * mente. A única mudança de estado que ele pode fazer é PRONTA → PARADA (o
 * rebaixamento); tudo o mais tem de voltar IGUAL. Outra troca (NAO_ABERTA →
 * PARADA, PRONTA → FORA_DO_AR, PARADA → PRONTA…) é um refresco que mente, e
 * as PRONTA caem para PARADA no `refrescarOJob`.
 */
export function exigirRefrescoCoerente(r, antes) {
  if (!ehObjeto(r) || !ehLista(r.lojas) || r.lojas.length !== antes.length)
    throw new Error("o refresco devolveu uma forma que não é a combinada");
  if (r.codigo !== 0 && r.codigo !== 1)
    throw new Error("o código do refresco não é 0 nem 1");
  for (const [i, a] of antes.entries()) {
    // eslint-disable-next-line security/detect-object-injection -- `i` vem do `entries()` de uma lista.
    const d = r.lojas[i];
    if (!ehObjeto(d) || d.ref !== a?.ref || typeof d.estado !== "string")
      throw new Error("o refresco trocou ou perdeu uma loja");
    // o refresco só REBAIXA PRONTA para PARADA; o resto volta igual
    if (
      d.estado !== a?.estado &&
      !(a?.estado === "PRONTA" && d.estado === "PARADA")
    )
      throw new Error(
        "o refresco mudou o estado de uma loja além do rebaixamento de PRONTA para PARADA",
      );
  }
}

const refsDe = (lista) =>
  ehLista(lista)
    ? lista.map((x) => (typeof x === "string" ? x : x?.ref)).filter(Boolean)
    : [];
const enxutaDoAviso = (a) => ({
  ref: a?.ref ?? null,
  titulo: a?.titulo ?? null,
  motivo: a?.motivo ?? null,
  detalhe: a?.detalhe ?? null,
});

/**
 * Refaz as fichas das lojas PRONTA (T6u) DEPOIS da frota e ANTES de fechar o
 * transporte. → { lojas, codigo, refresco } com as lojas JÁ rebaixadas.
 * Exceção, forma torta ou prazo de fim = as PRONTA viram PARADA, e o código não
 * é 0 (3 se lançou, 1 se o tempo acabou): nunca PRONTA sem a prova.
 */
async function refrescarOJob(c) {
  const { resultado, pre, ensaioDoJob, release, portao, transporte } = c;
  const antes = resultado.lojas;
  if (!antes.some((l) => l?.estado === "PRONTA" && l.canario !== true))
    return { lojas: antes, codigo: 0, refresco: null };
  try {
    const feito = await c.comPrazo(() =>
      c.dep(
        "refrescarFichas",
        refrescarFichas,
      )({
        lojas: antes,
        inventario: pre.inventario,
        ensaio: ensaioDoJob?.ensaio,
        release,
        deps: portao,
        transporte: { api: transporte.api, lerRun: transporte.lerRun },
        relogio: c.relogio,
        ritmo: c.ritmo,
        inicioMs: c.inicioMs,
        emVoo: pre.entradas.emVoo,
        valoresSecretos: [
          campo(c.env, "SUPABASE_ACCESS_TOKEN_LOJAS"),
          campo(c.env, "GH_TOKEN"),
        ].filter((v) => typeof v === "string"),
      }),
    );
    if (feito.prazo)
      return rebaixarProntas(
        antes,
        `o prazo de fim do job (${PRAZO_DE_FIM_MS / 60_000} min) chegou durante o refresco: a ficha desta loja não foi refeita (rodar de novo refaz só as vencidas)`,
        1,
      );
    const r = feito.valor;
    exigirRefrescoCoerente(r, antes);
    return {
      lojas: r.lojas,
      codigo: r.codigo,
      refresco: {
        estado: typeof r.estado === "string" ? r.estado : null,
        codigo: r.codigo,
        falhou: false,
        linhasDoResumo: ehLista(r.linhasDoResumo)
          ? r.linhasDoResumo.map(String)
          : [],
        rebaixadas: ehLista(r.rebaixadas)
          ? r.rebaixadas.map(enxutaDoAviso)
          : [],
        naoAlcancadas: ehLista(r.naoAlcancadas)
          ? r.naoAlcancadas.map(enxutaDoAviso)
          : [],
        frescas: refsDe(r.frescas),
        refrescadas: refsDe(r.refrescadas),
        disparos: ehLista(r.disparos) ? r.disparos.length : 0,
        fechadoPor: ehObjeto(r.fechadoPor)
          ? {
              motivo: String(r.fechadoPor.motivo ?? ""),
              detalhe: String(r.fechadoPor.detalhe ?? ""),
            }
          : null,
      },
    };
  } catch (e) {
    // só a recusa de uso da PRÓPRIA peça diz a mensagem (é texto fixo dela)
    const dela =
      typeof e?.message === "string" &&
      e.message.startsWith("refrescarFichas: ")
        ? `: ${textoSeguro(e.message, c.segredos).replace(RE_CONTROLE_GLOBAL, " ").slice(0, MAXIMO_DA_MENSAGEM_DO_REFRESCO)}`
        : "; a mensagem do erro não é impressa";
    return rebaixarProntas(
      antes,
      `o refresco das fichas falhou${marcaDoErro(e)}${dela}: a ficha desta loja não ficou provada neste job (rodar de novo)`,
      3,
    );
  }
}

/** O que sobra do job depois da frota: refresco, pendentes, código e a limpeza do retorno. */
async function depoisDaFrota(c) {
  const { pre, resultado, ensaioDoJob, janela, diario, segredos } = c;
  const { entradas } = pre;
  const lojasDeFora = ehLista(ensaioDoJob?.lojasDeFora)
    ? ensaioDoJob.lojasDeFora.map((l) => ({
        ref: l.ref,
        alvo: l.alvo,
        motivo: l.motivo,
      }))
    : [];
  // a janela como estava quando a frota terminou (antes de o refresco gastar tempo)
  const fechamento = fechamentoDaJanela(janela);
  const refrescado = await refrescarOJob(c);
  const dividida = refrescado.lojas.some(
    (l) => !ESTADOS_QUE_NAO_DIVIDEM.has(l?.estado),
  );
  const final = {
    ...resultado,
    estado:
      resultado.estado === "PRONTA" && dividida
        ? "FROTA_DIVIDIDA"
        : resultado.estado,
    lojas: refrescado.lojas,
  };
  // os pendentes se leem com o diário ainda aberto (o encerrar o fecha depois)
  const pendentes = diario.pendentes();
  let codigo = codigoDaFrota(final, pendentes);
  // "pronta" com loja que o ensaio deixou de fora não é 0: o 0 calado do T6f
  if (codigo === CODIGO.PRONTA && lojasDeFora.length > 0)
    codigo = CODIGO.PARADA;
  // o maior dos dois: o refresco nunca BAIXA o código da frota
  codigo = Math.max(codigo, refrescado.codigo);
  const alertas = [
    ...pre.alertas,
    ...(lojasDeFora.length > 0
      ? [
          {
            tipo: "LOJAS_FORA_DO_ENSAIO",
            mensagem: `${lojasDeFora.length} loja(s) do job não responderam ao ensaio e ficaram DE FORA desta versão (não estão adormecidas): rodar de novo quando responderem`,
            lojas: lojasDeFora,
          },
        ]
      : []),
  ];

  return limparProfundo(
    {
      ok: true,
      codigo,
      estado: final.estado,
      resultado: comOMotivoDasLojasDeFora(final, lojasDeFora),
      semArtefato: false,
      entradas,
      topo: pre.topo,
      orgCentral: pre.orgCentral,
      inventario: pre.inventario,
      alertas,
      restauracao: c.restaurado
        ? {
            estado: "RESTAURADO",
            runId: c.restauracao.runId,
            fonteNoLivro: c.restauracao.fonteNoLivro,
            posteriores: c.restauracao.posteriores,
            foraDoLivro: c.restauracao.foraDoLivro,
            runsDoLivro: c.restauracao.runsDoLivro,
          }
        : {
            estado: "DESCONFIADO",
            motivo: c.restauracao.motivo ?? null,
            posteriores: c.restauracao.posteriores ?? [],
            runsDoLivro: c.restauracao.runsDoLivro,
          },
      fechadosRestaurados: c.fechadosRestaurados,
      autoResolucao: c.autoResolucao,
      resolucoesGravadas: c.resolucoesGravadas,
      provaDoCanario: c.provaDoCanario,
      ensaio: ensaioDoJob ? { ensaio: ensaioDoJob.ensaio, lojasDeFora } : null,
      lojasDeFora,
      janela: fechamento,
      refresco: refrescado.refresco,
      pendentes,
      pasta: c.pasta,
    },
    segredos,
  );
}

// ------------------------------------------------------------- o resumo

/** Escapa Markdown de texto VINDO DE FORA (log, erro, o que o dono digitou). Uma linha só. */
export function escaparMarkdown(texto) {
  return (
    String(texto ?? "")
      .replace(RE_CONTROLE_GLOBAL, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/[\\`*~[\]()#|!]/g, "\\$&")
      // `_` solto abre ênfase; entre letras ou números (MOTIVO_DA_LOJA) não abre nada
      .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, "\\_")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/@/g, "&#64;")
  );
}

/** Linha de um bloco de código: sem controle e sem cerca que feche o bloco. */
const linhaDeCodigo = (texto, segredos) =>
  textoSeguro(texto, segredos)
    .replace(RE_CONTROLE_GLOBAL, " ")
    .replace(/`{3,}/g, "'''");

/** Do mais grave ao menos: paradas, fora do ensaio, NAO_ABERTA, fora do ar/recusadas, PRONTA. */
function grupoDaLoja(l) {
  if (l?.estado === "PRONTA") return 4;
  if (l?.estado === "NAO_ABERTA") return 2;
  if (l?.estado === "RECUSADA") return 3;
  if (l?.estado === "FORA_DO_AR")
    return l.motivo === MOTIVO_DA_LOJA_DE_FORA ? 1 : 3;
  return 0;
}

/** As lojas por gravidade (estável: a ordem do inventário dentro de cada grupo). */
export function ordenarPorGravidade(lojas) {
  return lojas
    .map((l, i) => [l, i])
    .sort((a, b) => grupoDaLoja(a[0]) - grupoDaLoja(b[0]) || a[1] - b[1])
    .map(([l]) => l);
}

/** Um contador que o resolver devolve: inteiro seguro >= 0; qualquer outra coisa vale 0. */
const contadorDoResolver = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/**
 * O resolver parou alguma loja pelo teto de conferir? Só uma lista com um item
 * de motivo EXATAMENTE `TETO_DE_CONFERIR_DO_JOB` vale; qualquer outra forma
 * (ausente, texto, item torto) é "não". Só informa: o código de saída e o
 * estado das lojas não passam por aqui.
 */
const pararamPeloTetoDeConferir = (parados) =>
  Array.isArray(parados) &&
  parados.some((p) => p?.porque === "TETO_DE_CONFERIR_DO_JOB");

const NOMES_DOS_GRUPOS = [
  "paradas",
  "foraDoEnsaio",
  "naoAbertas",
  "foraDoAr",
  "prontas",
];
const MAXIMO_DE_ITENS_DO_ALERTA = 100;
const MAXIMO_DAS_PARADAS_DETALHADAS = 40;
/** O step summary do GitHub aceita 1 MiB: o teto é folgado (~900 KB). */
export const LIMITE_DO_RESUMO_BYTES = 900 * 1024;
const RE_CODIGO_SEGURO = /[^A-Za-z0-9_.#:/=-]/g;

/** O conserto de uma loja que não terminou, em linhas de texto (nada é executado). */
function consertoDaLoja(l, parada, retomada, quarentena) {
  if (parada?.ref === l.ref && ehLista(parada.comandos))
    return parada.comandos.map(String);
  // em quarentena: o conserto é o dela (a frota seguiu sem ela)
  const deQuarentena = ehLista(quarentena)
    ? quarentena.find((q) => q?.ref === l.ref && ehLista(q.comandos))
    : null;
  if (deQuarentena) return deQuarentena.comandos.map(String);
  const resolver = ehLista(l.resolver) ? l.resolver.map(String) : [];
  const linhas = [];
  if (resolver.length)
    linhas.push(
      "# destravar: conferir o run no Actions e dizer como foi (no job: o input resolucoes do próximo disparo):",
      ...resolver,
    );
  if (
    l.motivo === "REFRESCO_NEGATIVO" ||
    l.motivo === MOTIVO_REFRESCO_NAO_ALCANCOU
  )
    linhas.push(
      "# a ficha desta loja não ficou provada neste job; não há comando de resolução: rodar a frota de novo refaz só as fichas vencidas",
    );
  else if (l.estado === "NAO_ABERTA")
    linhas.push(
      "# esta loja não abriu (a janela ou a frota parou): rodar a frota de novo continua daqui",
    );
  else
    linhas.push(
      "# conferir no Actions o que o filho fez e, depois do conserto, rodar a frota de novo (continua de onde parou)",
    );
  linhas.push(retomada);
  return linhas;
}

/**
 * O resumo do job em Markdown, ESCAPADO, com TODAS as lojas paradas (motivo,
 * detalhe e conserto), os alertas, a janela, o refresco e o livro. Cabe em
 * `limite` bytes: acima disso corta primeiro as PRONTA (e diz quantas), depois
 * detalha só as primeiras paradas, e por fim corta o texto.
 */
export function montarResumoMd(
  d,
  { segredos = [], limite = LIMITE_DO_RESUMO_BYTES } = {},
) {
  const esc = (t) => escaparMarkdown(textoSeguro(t, segredos));
  const cod = (t) => `\`${String(t ?? "-").replace(RE_CODIGO_SEGURO, "?")}\``;
  const nome = (l) => `${esc(l.titulo ?? l.ref)} (${cod(l.ref)})`;
  const grupos = Object.fromEntries(NOMES_DOS_GRUPOS.map((n) => [n, []]));
  for (const l of d.lojas) grupos[NOMES_DOS_GRUPOS[grupoDaLoja(l)]].push(l);
  const bytes = (t) => Buffer.byteLength(t, "utf8");

  const construir = (nivel) => {
    const L = ["# Frota das lojas — resumo do job", ""];
    // o ALERTA AO DONO vem antes de tudo (só com disjuntor aberto ou loja em quarentena)
    const alerta = montarAlertaAoDono({
      disjuntorGeral: d.disjuntorGeral,
      quarentena: d.quarentena,
      parada: d.parada,
      lojas: d.lojas,
      retomada: linhaDeCodigo(d.retomada, segredos),
      esc,
      cod,
    });
    if (alerta) L.push(...alerta);
    L.push(
      `**Estado: ${esc(d.estado)}**${
        d.estadoDaFrota && d.estadoDaFrota !== d.estado
          ? ` (a frota terminou ${esc(d.estadoDaFrota)}; o fim do job ficou INCERTO: ver Alertas)`
          : ""
      } · saída **${d.codigo}** · release ${cod(String(d.sha).slice(0, 12))} · lojas em voo: ${esc(d.emVoo ?? "-")} · canário: ${cod(d.canario)}`,
      "",
    );
    const contagem = d.lojas.length
      ? `Lojas: ${grupos.paradas.length} parada(s) · ${grupos.foraDoEnsaio.length} fora do ensaio · ${grupos.naoAbertas.length} NAO_ABERTA · ${grupos.foraDoAr.length} fora do ar/recusada(s) · ${grupos.prontas.length} PRONTA`
      : "Nenhuma loja deste job chegou a ter resultado.";
    L.push(contagem, "");
    // as conferências da auto-resolução: uma linha só, e só quando houve alguma (sem o campo, ou
    // com 0 e 0, o resumo é byte a byte o de antes)
    const feitas = d.conferencias;
    if (
      ehObjeto(feitas) &&
      Number.isSafeInteger(feitas.disparadas) &&
      Number.isSafeInteger(feitas.reaproveitadas) &&
      feitas.disparadas >= 0 &&
      feitas.reaproveitadas >= 0 &&
      feitas.disparadas + feitas.reaproveitadas > 0
    )
      L.push(
        `Conferências: ${feitas.disparadas} disparadas, ${feitas.reaproveitadas} reaproveitadas`,
        "",
      );
    // o teto de conferir é parada DE PROPÓSITO, não defeito: a frase diz isso (só com a marca
    // exatamente `true`; sem ela o resumo é byte a byte o de antes)
    if (d.parouPeloTetoDeConferir === true)
      L.push(
        `O job fez ${TETO_DE_CONFERIR_POR_JOB} pedidos de conferência e parou de propósito (limite de segurança). Rode de novo: ele continua de onde parou.`,
        "",
      );
    if (d.motivoDoJob)
      L.push(`**O job parou no meio:** ${esc(d.motivoDoJob)}`, "");
    if (d.janela)
      L.push(
        `> A janela de lojas novas FECHOU: ${esc(d.janela.motivo)} — ${esc(d.janela.detalhe)}`,
        "",
      );
    if (d.alertas.length) {
      L.push("## Alertas", "");
      for (const a of d.alertas) {
        L.push(`- **${esc(a.tipo)}** — ${esc(a.mensagem)}`);
        const itens = [
          ...(ehLista(a.recusadas) ? a.recusadas : []),
          ...(ehLista(a.lojas) ? a.lojas : []),
        ];
        for (const x of itens.slice(0, MAXIMO_DE_ITENS_DO_ALERTA))
          L.push(
            `  - ${cod(x?.ref)}${x?.projeto ? ` ${esc(x.projeto)}` : ""}${x?.alvo ? ` ${esc(x.alvo)}` : ""}: ${esc(x?.motivo ?? "sem motivo")}${x?.detalhe ? ` — ${esc(x.detalhe)}` : ""}`,
          );
        if (itens.length > MAXIMO_DE_ITENS_DO_ALERTA)
          L.push(`  - … e mais ${itens.length - MAXIMO_DE_ITENS_DO_ALERTA}`);
      }
      L.push("");
    }
    if (grupos.paradas.length) {
      L.push(`## Lojas que PARARAM (${grupos.paradas.length})`, "");
      for (const [i, l] of grupos.paradas.entries()) {
        L.push(
          `### ${nome(l)} — ${esc(l.estado)} ${esc(l.motivo ?? "")}`,
          "",
          `- Versão: ${esc(l.versao ?? "-")}`,
          `- Detalhe: ${esc(l.detalhe ?? "sem detalhe")}`,
        );
        if (ehLista(d.quarentena) && d.quarentena.some((q) => q?.ref === l.ref))
          L.push("- Em quarentena: a frota seguiu sem esta loja.");
        if (nivel >= 2 && i >= MAXIMO_DAS_PARADAS_DETALHADAS) {
          L.push("");
          continue;
        }
        L.push(
          "- Conserto (só texto: nada aqui foi executado):",
          "",
          "```",
          ...consertoDaLoja(l, d.parada, d.retomada, d.quarentena).map((x) =>
            linhaDeCodigo(x, segredos),
          ),
          "```",
          "",
        );
      }
    }
    if (grupos.foraDoEnsaio.length) {
      L.push(`## Fora do ensaio (${grupos.foraDoEnsaio.length})`, "");
      for (const l of grupos.foraDoEnsaio)
        L.push(`- ${nome(l)}: ${esc(l.detalhe ?? l.motivo)}`);
      L.push("");
    }
    if (grupos.naoAbertas.length) {
      L.push(`## Não abertas — NAO_ABERTA (${grupos.naoAbertas.length})`, "");
      if (nivel >= 3)
        L.push("A lista passou do teto de tamanho: ver resumo.json.");
      else
        for (const l of grupos.naoAbertas)
          L.push(
            `- ${nome(l)}: ${esc(l.motivo ?? "")} ${esc(l.detalhe ?? "")}`,
          );
      L.push("");
    }
    if (grupos.foraDoAr.length) {
      L.push(
        `## Fora do ar por decisão ou de teste (${grupos.foraDoAr.length})`,
        "",
      );
      if (nivel >= 3)
        L.push("A lista passou do teto de tamanho: ver resumo.json.");
      else
        for (const l of grupos.foraDoAr)
          L.push(`- ${nome(l)}: ${esc(l.estado)} ${esc(l.motivo ?? "")}`);
      L.push("");
    }
    if (grupos.prontas.length) {
      L.push(`## PRONTA (${grupos.prontas.length})`, "");
      if (nivel >= 1)
        L.push(
          `${grupos.prontas.length} lojas PRONTA omitidas (o resumo passou do teto de ${Math.round(limite / 1024)} KB; estão em resumo.json).`,
        );
      else for (const l of grupos.prontas) L.push(`- ${nome(l)}`);
      L.push("");
    }
    if (d.resolucoes.length) {
      L.push(`## Resoluções do dono (${d.resolucoes.length})`, "");
      for (const r of d.resolucoes)
        L.push(`- ${cod(r.id)} — ${esc(r.como)} — ${esc(r.motivo ?? "")}`);
      L.push("");
    }
    if (d.refresco?.linhasDoResumo?.length) {
      L.push("## Refresco final das fichas", "");
      for (const x of d.refresco.linhasDoResumo.slice(
        0,
        MAXIMO_DE_ITENS_DO_ALERTA,
      ))
        L.push(`- ${esc(x)}`);
      L.push("");
    }
    if (
      d.livro.emAndamento.length ||
      d.livro.aplicarEmAndamento.length ||
      d.livro.ilegivel
    ) {
      L.push(
        "## Livro INCERTO",
        "",
        d.livro.ilegivel
          ? `- O livro não se leu: ${esc(d.livro.ilegivel)}`
          : `- Run(s) ainda EM ANDAMENTO no livro: ${d.livro.emAndamento.length}; applies que o encerramento deixou em andamento: ${d.livro.aplicarEmAndamento.length} — INCERTO: o ledger de cada loja decide (resolver pelo input resolucoes).`,
        "",
      );
    }
    L.push(
      "## Rodar de novo",
      "",
      "```",
      linhaDeCodigo(d.retomada, segredos),
      "```",
      "",
    );
    return `${L.join("\n")}\n`;
  };

  let texto = construir(0);
  for (const nivel of [1, 2, 3]) {
    if (bytes(texto) <= limite) break;
    texto = construir(nivel);
  }
  if (bytes(texto) > limite) {
    const aviso =
      "\n\n… (texto cortado no teto de tamanho; o resumo.json tem tudo)\n";
    texto = `${Buffer.from(texto, "utf8")
      .subarray(0, Math.max(0, limite - bytes(aviso)))
      .toString("utf8")}${aviso}`;
  }
  // a última palavra: nenhum segredo, de nenhum campo, passa daqui
  return textoSeguro(texto, segredos);
}

/** Grava o texto inteiro de uma vez (temporário + rename). */
function gravarTextoInteiro(destino, texto) {
  const tmp = `${destino}.tmp-${process.pid}`;
  try {
    fsNode.writeFileSync(tmp, texto, "utf8");
    fsNode.renameSync(tmp, destino);
  } finally {
    try {
      fsNode.unlinkSync(tmp);
    } catch {
      /* já foi renomeado */
    }
  }
}

// ------------------------------------------------------------ o livro

/**
 * O livro DEPOIS de encerrar: run virtual que não terminou (apply morto pelo
 * encerrar, log recusado por segredo ou grande: INCERTO) ou livro que não se
 * lê = código 3. Só lê. → { emAndamento, aplicarEmAndamento, ilegivel }
 */
async function auditarLivro(recursos, relogio) {
  const aplicarEmAndamento = ehLista(recursos.encerramento?.aplicarEmAndamento)
    ? [...recursos.encerramento.aplicarEmAndamento]
    : [];
  const emAndamento = new Set();
  let ilegivel = null;
  try {
    if (!recursos.livroDoJob) throw new Error("sem livro");
    for (const workflow of WORKFLOWS_DO_TRANSPORTE)
      for (const r of await lerRunsDoLivro(
        recursos.livroDoJob,
        workflow,
        relogio,
      ))
        if (ehIdDoLivro(r.databaseId) && r.status !== "completed")
          emAndamento.add(r.databaseId);
  } catch (e) {
    ilegivel = `a leitura do livro falhou${marcaDoErro(e)}; a mensagem do erro não é impressa`;
  }
  return { emAndamento: [...emAndamento], aplicarEmAndamento, ilegivel };
}

// ---------------------------------------------------------- o artefato

/** Recusa do artefato do job: a mensagem é texto fixo daqui. */
class ArtefatoDoJobRecusado extends Error {}

/** `a` contém `b` (ou é ele)? Caminhos já resolvidos. */
const contem = (a, b) => {
  const r = path.relative(a, b);
  return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
};

/**
 * Monta a pasta SÓ DO ARTEFATO: copia `diario.json`, `livro.json` e
 * `logs/<id>.log` (a lista branca) da pasta de trabalho, e chama
 * `gravarManifesto` NELA. A pasta de trabalho tem `passos/`, `resumo.*`,
 * `loja-*.md` e a trava, e o manifesto a recusaria. A cópia NÃO segue link
 * (`dereference: false`): o link chega à pasta do artefato como link e o
 * manifesto o recusa. Só roda com a trava solta e o transporte encerrado.
 * Falha no meio desfaz SÓ o que ela criou (nunca apaga recursivo).
 */
function montarArtefato({ de, para, sha, runId, escritores, gravar }) {
  const exigir = (ok, msg) => {
    if (!ok) throw new ArtefatoDoJobRecusado(msg);
  };
  exigir(
    typeof para === "string" && path.isAbsolute(para),
    "a pasta do artefato precisa ser um caminho absoluto",
  );
  const origem = path.resolve(de);
  const destino = path.resolve(para);
  exigirPastaForaDoRepo(destino);
  exigir(
    !contem(origem, destino) && !contem(destino, origem),
    "a pasta do artefato não pode estar dentro da pasta de trabalho, nem conter ela",
  );
  const criada = !fsNode.existsSync(destino);
  fsNode.mkdirSync(destino, { recursive: true });
  const feitos = [];
  const desfazer = () => {
    for (const f of feitos.reverse()) {
      try {
        fsNode.unlinkSync(f);
      } catch {
        /* já não existe */
      }
    }
    for (const dir of [
      path.join(destino, PASTA_DOS_LOGS),
      ...(criada ? [destino] : []),
    ]) {
      try {
        fsNode.rmdirSync(dir);
      } catch {
        /* não vazio ou já foi: nunca recursivo */
      }
    }
  };
  try {
    exigir(
      fsNode.readdirSync(destino).length === 0,
      "a pasta do artefato não está vazia",
    );
    const copiar = (rel) => {
      const daqui = path.join(origem, ...rel.split("/"));
      const para2 = path.join(destino, ...rel.split("/"));
      fsNode.cpSync(daqui, para2, {
        dereference: false,
        errorOnExist: true,
        force: false,
        recursive: false,
      });
      feitos.push(para2);
    };
    for (const nome of [ARQUIVO_DO_DIARIO, ARQUIVO_DO_LIVRO]) {
      let st = null;
      try {
        st = fsNode.lstatSync(path.join(origem, nome));
      } catch {
        /* não existe: o job pode não ter escrito nada nele */
      }
      if (st) copiar(nome);
    }
    let logs = null;
    try {
      logs = fsNode.lstatSync(path.join(origem, PASTA_DOS_LOGS));
    } catch {
      /* sem logs */
    }
    if (logs) {
      exigir(
        logs.isDirectory() && !logs.isSymbolicLink(),
        "logs/ não é uma pasta comum",
      );
      fsNode.mkdirSync(path.join(destino, PASTA_DOS_LOGS));
      for (const nome of fsNode
        .readdirSync(path.join(origem, PASTA_DOS_LOGS))
        .sort()) {
        // o que não é <id>.log (sobra de temporário) nunca viaja
        if (ehNomeDoArtefato(`${PASTA_DOS_LOGS}/${nome}`))
          copiar(`${PASTA_DOS_LOGS}/${nome}`);
      }
    }
    const manifesto = gravar(destino, { sha, runId, attempt: 1, escritores });
    feitos.push(path.join(destino, "manifesto.json"));
    return {
      gravado: true,
      pasta: destino,
      arquivos: ehObjeto(manifesto?.arquivos)
        ? Object.keys(manifesto.arquivos)
        : feitos.map((f) =>
            path.relative(destino, f).split(path.sep).join("/"),
          ),
    };
  } catch (e) {
    desfazer();
    throw e;
  }
}

// -------------------------------------------------------------- o fim

/** O texto de uma falha para o retorno: só mensagem de recusa NOSSA, o resto é o código. */
function falhaSegura(prefixo, e, segredos) {
  const nossa =
    e instanceof ArtefatoDoJobRecusado ||
    (e?.codigo === "ARTEFATO_RECUSADO" && typeof e.message === "string");
  return nossa
    ? `${prefixo}: ${textoSeguro(e.message, segredos).replace(RE_CONTROLE_GLOBAL, " ").slice(0, 400)}`
    : `${prefixo}${marcaDoErro(e)}; a mensagem do erro não é impressa`;
}

/**
 * O estado que o resumo e a linha FIM mostram ao lado da saída. O fim do job
 * (livro incerto ou ilegível, artefato) pode levar a saída a 3 quando a frota
 * sozinha deu menos, e "Estado: PRONTA · saída 3" desencontra: nesse caso o
 * rótulo é INCERTO (o estado da frota vai por extenso, ao lado). Só o RÓTULO
 * muda; o código de saída é o mesmo.
 */
function rotuloDoEstado(estadoDaFrota, codigoDaFrota, codigoFinal) {
  return codigoFinal === CODIGO.INCERTO && codigoDaFrota < CODIGO.INCERTO
    ? "INCERTO"
    : estadoDaFrota;
}

/**
 * O fim do job, DEPOIS de o transporte, o diário e o livro fecharem: a
 * auditoria do livro, o resumo (arquivos e GITHUB_STEP_SUMMARY) e o artefato com
 * o manifesto — nesta ordem; só monta artefato com `semArtefato === false`.
 * NUNCA lança. `bruto` = o resultado ok da parte 2 (ou null no código 3).
 * → { codigo, alertas, livro, resumo, resumoDoPasso, artefato, linhasDoLog }
 */
async function fecharOJob({
  pre,
  env,
  deps,
  recursos,
  bruto,
  base,
  segredos,
  relogio,
}) {
  const { entradas } = pre;
  const pasta = path.join(entradas.pasta, "frota");
  const dep = (nome, padrao) =>
    typeof campo(deps, nome) === "function" ? campo(deps, nome) : padrao;
  let codigo = 0;
  const alertas = [];

  // 1. o livro: apply em andamento (INCERTO) ou ilegível = 3
  let livro = { emAndamento: [], aplicarEmAndamento: [], ilegivel: null };
  if (bruto) {
    livro = await auditarLivro(recursos, relogio);
    if (livro.ilegivel) {
      codigo = Math.max(codigo, CODIGO.INCERTO);
      alertas.push({ tipo: "LIVRO_ILEGIVEL", mensagem: livro.ilegivel });
    } else if (livro.emAndamento.length || livro.aplicarEmAndamento.length) {
      codigo = Math.max(codigo, CODIGO.INCERTO);
      alertas.push({
        tipo: "LIVRO_INCERTO",
        mensagem: `${livro.emAndamento.length} run(s) do livro EM ANDAMENTO e ${livro.aplicarEmAndamento.length} apply(s) deixado(s) em andamento pelo encerramento: o resultado deles é INCERTO (o ledger de cada loja decide)`,
      });
    }
  }

  // 2. o resumo
  const retomada = `gh workflow run frota.yml --repo ${REPO_DA_FROTA} --ref ${RAMO_CURTO} -f sha=${entradas.sha} -f sha_anterior=${entradas.shaAnterior} -f canario_prova=${entradas.canarioProva} -f em_voo=${entradas.emVoo}`;
  const gravadasDoDono = new Set(
    (bruto?.resolucoesGravadas?.gravadas ?? []).map((g) => g.id),
  );
  const todosOsAlertas = [...(bruto?.alertas ?? pre.alertas), ...alertas];
  const codigoDoResumo = Math.max(bruto?.codigo ?? base.codigo, codigo);
  const lojasOrdenadas = bruto
    ? ordenarPorGravidade(bruto.resultado.lojas)
    : [];
  const estadoDaFrota = bruto ? bruto.estado : "INCERTO";
  const codigoDaFrotaSozinha = bruto?.codigo ?? base.codigo;
  const dados = {
    estado: rotuloDoEstado(estadoDaFrota, codigoDaFrotaSozinha, codigoDoResumo),
    estadoDaFrota,
    codigo: codigoDoResumo,
    sha: entradas.sha,
    emVoo: entradas.emVoo,
    canario: pre.inventario.canario,
    lojas: lojasOrdenadas,
    parada: bruto?.resultado.parada ?? null,
    // só existem com a quarentena ligada (frota.mjs); alimentam o ALERTA AO DONO
    quarentena: bruto?.resultado.quarentena ?? null,
    disjuntorGeral: bruto?.resultado.disjuntorGeral ?? null,
    alertas: todosOsAlertas,
    janela: bruto?.janela ?? null,
    refresco: bruto?.refresco ?? null,
    resolucoes: entradas.resolucoes.filter((r) => gravadasDoDono.has(r.id)),
    conferencias: {
      disparadas: contadorDoResolver(bruto?.autoResolucao?.conferirsDisparados),
      reaproveitadas: contadorDoResolver(
        bruto?.autoResolucao?.conferirsReaproveitados,
      ),
    },
    parouPeloTetoDeConferir: pararamPeloTetoDeConferir(
      bruto?.autoResolucao?.parados,
    ),
    livro,
    retomada,
    motivoDoJob: bruto ? null : base.motivo,
  };
  const texto = montarResumoMd(dados, {
    segredos,
    limite: deps.limiteDoResumoBytes ?? LIMITE_DO_RESUMO_BYTES,
  });
  let resumo = { gravado: false, motivo: "não tentou" };
  try {
    const resultadoDoResumo = limparProfundo(
      bruto
        ? {
            ...bruto.resultado,
            lojas: lojasOrdenadas,
            conferirsDisparados: contadorDoResolver(
              bruto.autoResolucao?.conferirsDisparados,
            ),
            conferirsReaproveitados: contadorDoResolver(
              bruto.autoResolucao?.conferirsReaproveitados,
            ),
          }
        : {
            estado: "INCERTO",
            sha: entradas.sha,
            emVoo: entradas.emVoo,
            canario: pre.inventario.canario,
            lojas: [],
            problemas: [base.motivo],
            recusadas: pre.inventario.recusadas,
          },
      segredos,
    );
    dep(
      "gravarResumo",
      gravarResumo,
    )({ pasta, resultado: resultadoDoResumo, retomada });
    // o resumo.md do job (escapado, com TODAS as paradas) vale no lugar do da gravarResumo
    gravarTextoInteiro(path.join(pasta, "resumo.md"), texto);
    resumo = { gravado: true };
  } catch (e) {
    resumo = {
      gravado: false,
      motivo: `o resumo não gravou${marcaDoErro(e)}; a mensagem do erro não é impressa`,
    };
    codigo = Math.max(codigo, CODIGO.PARADA);
  }
  let resumoDoPasso = { gravado: false, motivo: "SEM_GITHUB_STEP_SUMMARY" };
  const alvoDoPasso = campo(env, "GITHUB_STEP_SUMMARY");
  if (typeof alvoDoPasso === "string" && alvoDoPasso !== "")
    try {
      dep("escreverResumoDoPasso", (c, t) =>
        fsNode.appendFileSync(c, t, "utf8"),
      )(alvoDoPasso, `${texto}\n`);
      resumoDoPasso = { gravado: true };
    } catch (e) {
      resumoDoPasso = {
        gravado: false,
        motivo: `o GITHUB_STEP_SUMMARY não gravou${marcaDoErro(e)}; a mensagem do erro não é impressa`,
      };
      codigo = Math.max(codigo, CODIGO.PARADA);
    }

  // 3. o artefato (só com semArtefato falso) e o manifesto
  let artefato;
  const pastaDoArtefato =
    campo(env, "FROTA_PASTA_DO_ARTEFATO") ??
    path.join(entradas.pasta, "frota-artefato");
  try {
    artefato = montarArtefato({
      de: pasta,
      para: pastaDoArtefato,
      sha: entradas.sha,
      runId: entradas.runId,
      escritores: ehLista(recursos.escritores) ? recursos.escritores : [],
      gravar: dep("gravarManifesto", gravarManifesto),
    });
  } catch (e) {
    artefato = {
      gravado: false,
      pasta: null,
      motivo: falhaSegura("o artefato não foi montado", e, segredos),
    };
    codigo = Math.max(codigo, CODIGO.INCERTO);
  }

  // 4. a linha do log do job (T10 lê as palavras daqui): sem segredo
  const lojas = bruto?.resultado.lojas ?? [];
  const motivos = [
    ...new Set(
      [
        bruto?.janela?.motivo,
        ...lojas.filter((l) => l?.estado !== "PRONTA").map((l) => l?.motivo),
      ].filter((m) => typeof m === "string" && /^[A-Z_]{3,40}$/.test(m)),
    ),
  ];
  const final = Math.max(codigoDaFrotaSozinha, codigo);
  const rotulo = rotuloDoEstado(estadoDaFrota, codigoDaFrotaSozinha, final);
  const linhasDoLog = [
    `FROTA ${JSON.stringify(
      limparProfundo(
        {
          evento: "FIM",
          estado: rotulo,
          ...(rotulo !== estadoDaFrota ? { estadoDaFrota } : {}),
          codigo: final,
          motivos,
          paradas: lojas.filter((l) => grupoDaLoja(l) === 0).length,
          naoAbertas: lojas.filter((l) => l?.estado === "NAO_ABERTA").length,
          prontas: lojas.filter((l) => l?.estado === "PRONTA").length,
          livroIncerto:
            livro.emAndamento.length > 0 ||
            livro.aplicarEmAndamento.length > 0 ||
            livro.ilegivel !== null,
          resumo: resumo.gravado,
          artefato: artefato.gravado,
        },
        segredos,
      ),
    )}`,
  ];
  return {
    codigo,
    alertas,
    livro,
    resumo,
    resumoDoPasso,
    artefato,
    linhasDoLog,
  };
}

/**
 * O job inteiro (PARTE 1 + PARTE 2 + PARTE 3). NUNCA lança: devolve
 * `{ ok: false, codigo, etapa, motivo, semArtefato }` ou `{ ok: true, codigo,
 * estado, resultado, ... }` (ver "O QUE DEVOLVE" no cabeçalho). A ordem do fim:
 * frota, refresco, encerrar (transporte, diário, livro), resumo, manifesto.
 * @param {Record<string, unknown>} env  o ambiente (a T6v-4 passa process.env)
 * @param {object} deps  as sete da pré-checagem + as da parte 2 e 3 (cabeçalho)
 */
export async function executarFrotaNoJob(env, deps) {
  const relogio =
    ehObjeto(deps) && typeof deps.relogio?.agora === "function"
      ? deps.relogio
      : RELOGIO_REAL;
  // o início do PROCESSO: antes de ler qualquer coisa
  const inicioMs =
    ehObjeto(deps) && Number.isFinite(deps.inicioMs)
      ? deps.inicioMs
      : relogio.agora();
  const pre = await preChecarFrotaNoJob(env, deps);
  if (!pre.ok) return { ...pre, semArtefato: true };
  const segredos = segredosDoAmbiente(env);
  const recursos = novosRecursos();
  let aberta = null;
  try {
    aberta = await abrirParte2(pre, env, deps, { inicioMs, recursos });
  } catch (e) {
    const recusa =
      e instanceof Parte2Recusada
        ? e
        : new Parte2Recusada(
            P2.INTERNO,
            "erro inesperado na parte 2; a mensagem do erro não é impressa",
          );
    const base = {
      ok: false,
      codigo: recusa.codigoDeSaida,
      etapa: recusa.etapa,
      motivo: limpar(recusa.message, segredos),
      semArtefato: recusa.semArtefato,
    };
    // recusa (2): nada subiu e nada se monta. Código 3 (a frota lançou, ou o
    // prazo): o `abrirParte2` já fechou tudo e o artefato sai do disco
    if (recusa.semArtefato) return base;
    const fim = await fecharOJob({
      pre,
      env,
      deps,
      recursos,
      bruto: null,
      base,
      segredos,
      relogio,
    });
    return {
      ...base,
      codigo: Math.max(base.codigo, fim.codigo),
      resumo: fim.resumo,
      resumoDoPasso: fim.resumoDoPasso,
      artefato: fim.artefato,
      linhasDoLog: fim.linhasDoLog,
    };
  }
  await aberta.encerrar();
  const bruto = aberta.resultado;
  const fim = await fecharOJob({
    pre,
    env,
    deps,
    recursos,
    bruto,
    base: bruto,
    segredos,
    relogio,
  });
  return limparProfundo(
    {
      ...bruto,
      codigo: Math.max(bruto.codigo, fim.codigo),
      alertas: [...bruto.alertas, ...fim.alertas],
      livro: fim.livro,
      resumo: fim.resumo,
      resumoDoPasso: fim.resumoDoPasso,
      artefato: fim.artefato,
      linhasDoLog: fim.linhasDoLog,
    },
    segredos,
  );
}

// ============================================================ A PARTE 4 (T6v-4)

const requerer = createRequire(import.meta.url);

/**
 * O 5 é só do `--varrer`: a pasta do artefato tem segredo, ou não deu para
 * varrer de verdade (segredo ausente ou curto, pasta que não se lê), ou o
 * manifesto não é o da pasta. O job NÃO sobe o artefato com 5.
 */
export const CODIGO_DE_VAZAMENTO = 5;

const USO_DO_PROGRAMA =
  "uso: node scripts/frota/frota-no-job.mjs (a frota, com as entradas FROTA_* no ambiente) ou node scripts/frota/frota-no-job.mjs --varrer <pasta do artefato>";
const TETO_DO_MANIFESTO_BYTES = 8 * 1024 * 1024;
const ESPERA_DO_ESVAZIAR_MS = 5_000;

/**
 * Os argumentos. NADA além de "nenhum" (a frota) e `--varrer <pasta>`: um typo
 * (`--varre`, `--varrer=x`) é uso (2), nunca "roda a frota inteira".
 * @returns {{ modo: "frota" } | { modo: "varrer", pasta: string } | { modo: "uso", motivo: string }}
 */
export function lerArgumentos(argv) {
  if (!ehLista(argv) || argv.some((a) => typeof a !== "string"))
    return {
      modo: "uso",
      motivo: "os argumentos não vieram como uma lista de textos",
    };
  if (argv.length === 0) return { modo: "frota" };
  if (argv[0] === "--varrer") {
    if (argv.length !== 2 || argv[1] === "")
      return {
        modo: "uso",
        motivo: "--varrer pede UMA pasta (--varrer <pasta do artefato>)",
      };
    return { modo: "varrer", pasta: argv[1] };
  }
  return {
    modo: "uso",
    motivo: "argumento desconhecido (o valor não é impresso)",
  };
}

/** O início do PROCESSO (a janela de 270 min e o prazo de 315 contam daqui): agora − uptime. */
export function inicioDoProcesso({
  agora = () => Date.now(),
  uptime = () => process.uptime(),
} = {}) {
  return agora() - Math.round(uptime() * 1000);
}

/**
 * O manifesto.json da pasta do artefato confere com a PASTA: só nomes da lista
 * branca (nenhum resumo, loja-*.md, passos/ nem trava.json que um passo extra
 * do YAML tenha copiado para lá), nenhum link, e o mesmo conjunto de nomes, com
 * sha256 e bytes batendo. Lança (ArtefatoDoJobRecusado, ou ARTEFATO_RECUSADO
 * da própria `artefato.mjs`) se não confere. NÃO confere runId nem sha contra o
 * ambiente por conta própria: `identidade` ({ sha, runId }) é o que o chamador
 * sabe (o `--varrer` passa GITHUB_SHA e GITHUB_RUN_ID do runner, que não são as
 * entradas FROTA_* do A-2); sem ela, vale o que o próprio manifesto declara.
 * @returns {{ arquivos: string[] }}
 */
export function conferirManifestoDoArtefato(pasta, identidade = null) {
  const recusa = (m) => new ArtefatoDoJobRecusado(m);
  // a lista branca da PASTA (link, trava, subpasta e nome estranho lançam)
  const nomes = nomesDaPasta(pasta);
  const caminho = path.join(pasta, ARQUIVO_DO_MANIFESTO);
  let st;
  try {
    st = fsNode.lstatSync(caminho);
  } catch {
    throw recusa("não há manifesto.json na pasta do artefato");
  }
  if (st.isSymbolicLink() || !st.isFile())
    throw recusa("o manifesto.json não é um arquivo comum");
  if (st.size > TETO_DO_MANIFESTO_BYTES)
    throw recusa("o manifesto.json é grande demais para ler");
  let bruto;
  try {
    bruto = JSON.parse(
      lerBytesDoArtefato(caminho, ARQUIVO_DO_MANIFESTO).toString("utf8"),
    );
  } catch {
    throw recusa("o manifesto.json não é JSON");
  }
  let manifesto;
  try {
    // o leitor único confere a FORMA (chaves exatas, lista branca, sha256/bytes);
    // a identidade esperada é a que o próprio arquivo diz (a pasta é deste run)
    manifesto = lerManifesto(caminho, { sha: bruto?.sha, runId: bruto?.runId });
  } catch (e) {
    throw recusa(
      `o manifesto.json não tem a forma combinada${typeof e?.codigo === "string" ? ` (${e.codigo})` : ""}`,
    );
  }
  // quando se sabe de onde a pasta tem de ser (o sha e o run DESTE job), o
  // manifesto não pode ser de outro commit nem de outro run
  if (
    identidade !== null &&
    (manifesto.sha !== identidade.sha || manifesto.runId !== identidade.runId)
  )
    throw recusa(
      "o manifesto é de outro commit ou de outro run, não deste job",
    );
  const doManifesto = Object.keys(manifesto.arquivos).sort();
  const daPasta = [...nomes].sort();
  if (
    doManifesto.length !== daPasta.length ||
    doManifesto.some((n, i) => n !== daPasta.at(i))
  )
    throw recusa(
      "os nomes do manifesto não são os da pasta (arquivo a mais ou a menos)",
    );
  for (const nome of daPasta) {
    // eslint-disable-next-line security/detect-object-injection -- `nome` saiu das chaves do próprio manifesto, já na lista branca.
    const esperado = manifesto.arquivos[nome];
    const conteudo = lerBytesDoArtefato(
      path.join(pasta, ...nome.split("/")),
      nome,
      esperado.bytes,
    );
    if (createHash("sha256").update(conteudo).digest("hex") !== esperado.sha256)
      throw recusa(`${nome} não bate com o sha256 do manifesto`);
  }
  return { arquivos: daPasta };
}

/** A mensagem de um erro que é NOSSO (texto fixo, sem valor); o resto vira só o código. */
function textoDoErroDaVarredura(prefixo, e) {
  const nosso =
    e instanceof ArtefatoDoJobRecusado ||
    e?.codigo === "ARTEFATO_RECUSADO" ||
    e?.codigo === "VARREDURA_IMPOSSIVEL";
  return nosso && typeof e.message === "string"
    ? `${prefixo}: ${e.message}`
    : `${prefixo}${marcaDoErro(e)}; a mensagem do erro não é impressa`;
}

/**
 * O modo `--varrer <pasta>` (invariante 13; CONTRATOS "noite, 3" e "noite, 5"
 * A-2): procura o valor exato de `SUPABASE_ACCESS_TOKEN_LOJAS` e de `GH_TOKEN`
 * (e a forma JSON e a base64) e os padrões de token em TODO arquivo da pasta, e
 * confere o manifesto contra a pasta. NÃO lê nem valida as entradas FROTA_*: o
 * passo do YAML só entrega a pasta e os dois segredos. Só leitura.
 * → { codigo: 0 | 5, linhas }; o achado diz arquivo, byte e tipo, NUNCA o valor.
 */
export function varrerOArtefato(pasta, env) {
  const segredos = segredosDoAmbiente(env);
  const linhas = [];
  let codigo = 0;
  const falha = (texto) => {
    codigo = CODIGO_DE_VAZAMENTO;
    linhas.push(limpar(texto, segredos));
  };
  let varrida = null;
  try {
    varrida = varrerPasta(
      pasta,
      Object.fromEntries(
        SEGREDOS_DA_VARREDURA.map((nome) => [nome, campo(env, nome)]),
      ),
    );
  } catch (e) {
    falha(textoDoErroDaVarredura("a varredura não pôde ser feita", e));
  }
  for (const a of varrida?.achados ?? [])
    falha(
      `VAZAMENTO em ${a.arquivo}${a.posicao === null ? "" : ` (byte ${a.posicao})`}: ${a.tipo}`,
    );
  let conferido = null;
  try {
    // o sha e o run DESTE job (variáveis do runner, não as entradas FROTA_*)
    const sha = campo(env, "GITHUB_SHA");
    const runId = Number(campo(env, "GITHUB_RUN_ID"));
    if (
      typeof sha !== "string" ||
      !RE_SHA.test(sha) ||
      !Number.isSafeInteger(runId) ||
      runId <= 0
    )
      throw new ArtefatoDoJobRecusado(
        "GITHUB_SHA e GITHUB_RUN_ID do runner não vieram no formato certo: não dá para provar de onde é o manifesto",
      );
    conferido = conferirManifestoDoArtefato(pasta, { sha, runId });
  } catch (e) {
    falha(textoDoErroDaVarredura("o manifesto não confere com a pasta", e));
  }
  if (codigo === 0)
    linhas.push(
      `varredura limpa: ${varrida.arquivos} arquivo(s) sem segredo; o manifesto confere com ${conferido.arquivos.length} nome(s) da lista branca`,
    );
  return { codigo, linhas };
}

/** As lojas do lote que a versão exige no CANÁRIO: migration NOVA em relação ao sha anterior (a régua do `exigeProva` da prontidão). */
async function lotesDaVersaoNoCanario({ portao, contexto, shaAnterior }) {
  if (!ehLista(contexto?.requeridas))
    throw new Error("o contexto da release não traz as migrations exigidas");
  const naBase = new Set(
    migrationsDaRelease(await portao.listarMigrationsNoSha(shaAnterior), {
      migrationsForaDaRelease: [],
    }),
  );
  const novas = contexto.requeridas.filter((v) => !naBase.has(v));
  // falha FECHADA: sem a lista de lotes não se sabe o que o canário deve provar
  if (!ehLista(portao.canais?.provasDeObjetos))
    throw new Error("os canais não trazem provasDeObjetos (a lista de lotes)");
  return portao.canais.provasDeObjetos
    .filter(
      (p) =>
        p.soNosRefs === undefined || p.soNosRefs.includes(CANARIO_DO_JOB.ref),
    )
    .filter((p) => (p.versoes ?? []).some((v) => novas.includes(v)))
    .map((p) => ({ consulta: p.consulta }));
}

/**
 * A prova do canário (T6g) ligada ao job: `deps.provarCanario({ sha,
 * shaAnterior, runIdProva, validadeHoras, agora, portao, contexto })`. Tudo é
 * lido NO GITHUB, pelo gh embrulhado do portão (que conta a cota):
 *  - `lerRun` = GET repos/<frota>/actions/runs/<id>;
 *  - `listarRuns` e a lista da ficha "a" = a do `dependenciasReais` SÓ do GitHub,
 *    NUNCA a do portão (que é a fonte combinada com o livro: o frota.yml de
 *    outras execuções entraria como "apply sem loja" e derrubaria a ficha);
 *  - `lotesDaVersao` = os lotes com migration nova (ver lotesDaVersaoNoCanario).
 * As quatro leituras injetáveis só mudam em teste.
 */
export function ligarProvaDoCanario(opcoes = {}) {
  const provar = opcoes.provarCanario ?? provarCanario;
  const ficha = opcoes.evidenciaDaProva ?? evidenciaDaProva;
  const funcoes = opcoes.functionsDaRelease ?? functionsDaRelease;
  const reais = opcoes.dependenciasReais ?? dependenciasReais;
  return async ({
    sha,
    shaAnterior,
    runIdProva,
    validadeHoras,
    agora,
    portao,
    contexto,
  }) => {
    const soGitHub = reais({
      rodarGh: portao.rodarGh,
      rodarSupabase: () => {
        throw new Error("a prova do canário só lê o GitHub, nunca o Supabase");
      },
    });
    const depsDaFicha = {
      ...portao,
      listarRuns: soGitHub.listarRuns,
      logDoRun: soGitHub.logDoRun,
    };
    return provar({
      sha,
      shaAnterior,
      runIdProva,
      validadeHoras,
      agora,
      lerRun: async (id) => {
        if (!Number.isSafeInteger(id) || id <= 0)
          throw new Error("id de run fora da forma");
        return JSON.parse(
          await portao.rodarGh(
            ["api", `repos/${REPO_DA_FROTA}/actions/runs/${id}`],
            { timeout: 120_000 },
          ),
        );
      },
      listarRuns: soGitHub.listarRuns,
      lotesDaVersao: () =>
        lotesDaVersaoNoCanario({ portao, contexto, shaAnterior }),
      evidenciaDaProva: (a) =>
        ficha({ ...a, topo: contexto.topo, deps: depsDaFicha }),
      functionsDaRelease: (s, sa) =>
        funcoes({
          sha: s,
          shaAnterior: sa,
          funcoesDoSha: contexto.funcoesDoSha,
          lerArquivoNoSha: portao.lerArquivoNoSha,
        }),
    });
  };
}

/**
 * O ambiente dos filhos que ESTE arquivo cria (`gh`, `gh api -i` e o `git` do
 * commitExiste): o do job SEM o token da org (eles não o usam). NÃO cobre o
 * `git` que o portão (`dependenciasReais`, publicar-release.mjs) abre sozinho
 * (listarMigrationsNoSha, lerArquivoNoSha, arvoreIgual, topoDoRamo): o `rodar`
 * dele herda o processo inteiro, e a troca é de outro arquivo.
 */
function semOTokenDaOrg(env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([k, v]) => k !== "SUPABASE_ACCESS_TOKEN_LOJAS" && typeof v === "string",
    ),
  );
}

/**
 * O `gh api -i` do job (a `api` da janela, da cota e do refresco): o MESMO
 * contrato do `ghComEntrada` do disparar.mjs (spawn de `gh`, sem shell, stdin
 * com a entrada, 60 s de prazo, `windowsHide`, → { stdout, stderr, codigo };
 * morto por sinal REJEITA), mas com o ambiente EXATO dos filhos: o `ghComEntrada`
 * não passa `env` e herdaria o processo inteiro, token da org incluído.
 */
function executarGhDaApiSemOTokenDaOrg(envDosFilhos, gerar) {
  return (args, entrada) =>
    new Promise((resolve, reject) => {
      const filho = gerar("gh", args, {
        windowsHide: true,
        timeout: 60_000,
        env: envDosFilhos,
      });
      let stdout = "";
      let stderr = "";
      filho.stdout.on("data", (b) => {
        stdout += b;
      });
      filho.stderr.on("data", (b) => {
        stderr += b;
      });
      filho.on("error", reject);
      filho.on("close", (codigo, sinal) => {
        // morto pelo prazo: a resposta se perdeu (o POST pode ter chegado)
        if (sinal) reject(new Error(`gh interrompido (${sinal})`));
        else resolve({ stdout, stderr, codigo });
      });
      filho.stdin.end(entrada ?? "");
    });
}

/**
 * As dependências REAIS do job (as sete da pré-checagem, `rodarGh` e
 * `provarCanario`). Só cria funções: nada fala com a rede, o gh, o git ou o
 * disco até a frota chamar. O `main` só chama isto DEPOIS das entradas válidas.
 *
 * O QUE NÃO VAI AQUI, DE PROPÓSITO:
 *  - `provaDeBoot`: a da parte 2 já liga a chamada de rede às chaves públicas do
 *    ENSAIO de cada loja; passar outra daqui a trocaria sem as chaves;
 *  - `lerTagDeParar`: a da parte 2 lê pelo gh EMBRULHADO do portão (conta a cota);
 *
 * O QUE VAI AQUI, COM CUIDADO:
 *  - `lerTrava`: o leitor de pg_locks (transporte-da-trava.mjs), LIGADO quando
 *    o ambiente traz um token da org válido (a mesma régua da pré-checagem);
 *    sem token fica de fora (a T6m não recebe a chave: nenhum "nao-rodou"
 *    sozinho). O token entra SÓ no fechamento do transporte (cabeçalho
 *    Authorization para api.supabase.com): o `envDosFilhos` segue sem ele, e o
 *    token vem sempre do `env` (`opcoes.trava` não o troca). Um `opcoes.lerTrava`
 *    de fora prevalece (teste). O transporte ecoa o ref REAL da URL que
 *    respondeu, nunca o pedido, ou uma troca de alvo passaria calada.
 *
 *    O `escreverLog` (a linha vai ao log do job) liga o `diagnostico` do leitor:
 *    UMA linha por (código do motivo, ref) por execução quando a trava NÃO foi
 *    lida, com o código e a loja, nunca o token, a URL nem a mensagem de erro.
 *    Sem ele o leitor segue mudo (quem chama direto, em teste).
 * @param {Record<string, string|undefined>} env
 * @param {{ rodar?: Function, spawn?: Function, raiz?: string, prova?: object, lerTrava?: Function, trava?: object, escreverLog?: (linha: string) => void }} [opcoes]
 */
export function montarDependenciasReais(env, opcoes = {}) {
  const executar = opcoes.rodar ?? rodar;
  const raiz = opcoes.raiz ?? RAIZ_DO_REPO;
  const envDosFilhos = semOTokenDaOrg(env);
  const tokenDaOrg = campo(env, "SUPABASE_ACCESS_TOKEN_LOJAS");
  const lerTrava =
    opcoes.lerTrava ??
    (typeof tokenDaOrg === "string" && RE_TOKEN_DA_ORG.test(tokenDaOrg)
      ? ligarLeitorDeTrava({
          // o log do job: uma linha por falha de leitura (o motivo, nunca o texto do erro)
          diagnostico:
            typeof opcoes.escreverLog === "function"
              ? criarDiagnosticoDaTrava(opcoes.escreverLog)
              : undefined,
          ...opcoes.trava,
          token: tokenDaOrg,
        })
      : undefined);
  const rodarGh = (args, o = {}) =>
    executar("gh", args, { ...o, env: o.env ?? envDosFilhos });
  return {
    // o topo da base, ao vivo, pela API (sem `git fetch`: o checkout já tem o sha)
    topoDoRamo: async (ramo) => {
      if (typeof ramo !== "string" || !/^[A-Za-z0-9._/-]+$/.test(ramo))
        throw new Error("ramo fora da forma");
      let lido;
      try {
        lido = JSON.parse(
          await rodarGh([
            "api",
            `repos/${REPO_DA_FROTA}/git/ref/heads/${ramo}`,
          ]),
        );
      } catch (e) {
        if (e instanceof SyntaxError)
          throw new Error("a resposta do GitHub não é JSON");
        throw e;
      }
      const sha = lido?.object?.sha;
      if (lido?.object?.type !== "commit" || !RE_SHA.test(String(sha)))
        throw new Error("o ramo não aponta para um commit");
      return sha;
    },
    // CONTRATOS "noite, 4": `commitExiste` real = `git cat-file -e <sha>^{commit}`
    commitExiste: async (sha) => {
      if (typeof sha !== "string" || !RE_SHA.test(sha)) return false;
      try {
        await executar(
          "git",
          ["-C", raiz, "cat-file", "-e", `${sha}^{commit}`],
          { env: envDosFilhos },
        );
        return true;
      } catch {
        return false;
      }
    },
    carregarLojas: () => requerer("./lojas.cjs").carregarLojas(),
    lerCanais: () => lerCanais(),
    carregarOrgCentral: () =>
      requerer("./org-central.cjs").carregarOrgCentral(),
    montarInventarioDoJob,
    conferirOrgAoVivo,
    rodarGh,
    executarGhDaApi: executarGhDaApiSemOTokenDaOrg(
      envDosFilhos,
      opcoes.spawn ?? spawn,
    ),
    provarCanario: ligarProvaDoCanario(opcoes.prova),
    lerTrava,
  };
}

/** O código que sai da resposta da frota: inteiro de 0 a 4, e 0 só com `ok: true`. O que mente é 3. */
function codigoDaResposta(r) {
  const c = ehObjeto(r) ? r.codigo : undefined;
  if (!Number.isInteger(c) || c < 0 || c > CODIGO.PAUSA_POS_CANARIO)
    return CODIGO.INCERTO;
  return c === CODIGO.PRONTA && r.ok !== true ? CODIGO.INCERTO : c;
}

/**
 * O `main`: argumentos → (entradas → dependências → a frota → as linhas do log)
 * ou (--varrer). Devolve o código de saída e NUNCA lança: qualquer exceção é
 * código ≠ 0 (2 antes de abrir a frota, 3 depois — o diário diz o que ficou em
 * voo —, 5 no `--varrer`), sem a mensagem do erro. Quem sai do processo é o
 * `rodarComoPrograma`.
 *
 * `opcoes` (tudo só muda em teste): env, argv, log, erro, agora, uptime,
 * inicioMs, lerEntradas, montarDeps, dependencias, executar,
 * escreverResumoDoPasso.
 */
export async function main(opcoes = {}) {
  const env = opcoes.env ?? process.env;
  const log = opcoes.log ?? ((t) => console.log(t));
  const erro = opcoes.erro ?? ((t) => console.error(t));
  let segredos = [];
  let fase = "ARGUMENTOS";

  const imprimir = (escrever, texto) => {
    try {
      escrever(semSegredo(String(texto), segredos));
    } catch {
      /* a saída é melhor esforço: o código é o que vale */
    }
  };
  const noPasso = (texto) => {
    try {
      const alvo = campo(env, "GITHUB_STEP_SUMMARY");
      if (typeof alvo !== "string" || alvo === "") return;
      (
        opcoes.escreverResumoDoPasso ??
        ((c, t) => fsNode.appendFileSync(c, t, "utf8"))
      )(alvo, texto);
    } catch {
      /* sem o summary o código continua o mesmo */
    }
  };
  const codigoDeEtapa = (etapa) =>
    String(etapa ?? "-").replace(/[^A-Za-z0-9_]/g, "?");
  /** Recusa de USO (2): nada foi lido nem tocado nas lojas. */
  const recusar = (etapa, motivo) => {
    const texto = textoSeguro(limpar(motivo, segredos), segredos);
    imprimir(
      erro,
      `frota-no-job: recusou antes de abrir a frota (código 2), etapa ${codigoDeEtapa(etapa)}: ${texto}`,
    );
    noPasso(
      `**Frota recusada (código 2)** — etapa \`${codigoDeEtapa(etapa)}\`: ${escaparMarkdown(texto)}. Nenhuma loja foi atualizada e nenhum artefato subiu.\n`,
    );
    return CODIGO_DE_ENTRADA_INVALIDA;
  };

  try {
    const inicioMs = opcoes.inicioMs ?? inicioDoProcesso(opcoes);
    const args = lerArgumentos(opcoes.argv ?? process.argv.slice(2));
    // a fase vem do modo ANTES de tocar no ambiente: um getter que lança nele
    // é 5 no `--varrer` (o artefato não sobe) e 2 na frota
    fase = args.modo === "varrer" ? "VARREDURA" : "ARGUMENTOS";
    segredos = segredosDoAmbiente(env);
    if (args.modo === "uso")
      return recusar("ARGUMENTOS", `${args.motivo}. ${USO_DO_PROGRAMA}`);

    if (args.modo === "varrer") {
      const v = varrerOArtefato(args.pasta, env);
      for (const l of v.linhas) imprimir(v.codigo === 0 ? log : erro, l);
      return v.codigo;
    }

    fase = "ENTRADAS";
    const lidas = (opcoes.lerEntradas ?? lerEntradasDoJob)(env);
    if (lidas?.ok !== true)
      return recusar("ENTRADAS", lidas?.motivo ?? "entradas inválidas");

    fase = "DEPENDENCIAS";
    const deps = (opcoes.montarDeps ?? montarDependenciasReais)(env, {
      ...opcoes.dependencias,
      // o log do job, pelo `imprimir` (que também varre os segredos do ambiente)
      escreverLog: (linha) => imprimir(log, linha),
    });

    fase = "FROTA";
    const r = await (opcoes.executar ?? executarFrotaNoJob)(env, {
      ...deps,
      inicioMs,
    });
    fase = "FIM";
    for (const l of ehObjeto(r) && ehLista(r.linhasDoLog) ? r.linhasDoLog : [])
      if (typeof l === "string") imprimir(log, l);
    if (
      ehObjeto(r) &&
      r.ok === false &&
      r.codigo === CODIGO_DE_ENTRADA_INVALIDA
    )
      return recusar(r.etapa, r.motivo);
    return codigoDaResposta(r);
  } catch (e) {
    const codigo =
      fase === "VARREDURA"
        ? CODIGO_DE_VAZAMENTO
        : fase === "FROTA" || fase === "FIM"
          ? CODIGO.INCERTO
          : CODIGO_DE_ENTRADA_INVALIDA;
    const marca = marcaDoErro(e);
    imprimir(
      erro,
      `frota-no-job: erro inesperado na fase ${fase}${marca} (código ${codigo}); a mensagem do erro não é impressa`,
    );
    noPasso(
      `**Frota com erro inesperado (código ${codigo})** — fase \`${fase}\`${marca}. A mensagem do erro não é impressa; ${codigo === CODIGO.INCERTO ? "o diário do artefato diz o que ficou em voo" : "nenhuma loja foi atualizada"}.\n`,
    );
    return codigo;
  }
}

/** Espera o stdout e o stderr esvaziarem (ou 5 s): `process.exit` logo depois de escrever pode perder o que está na fila de um pipe. */
function esvaziarAsSaidas() {
  const esvaziar = (fluxo) =>
    new Promise((pronto) => {
      try {
        fluxo.write("", () => pronto());
      } catch {
        pronto();
      }
    });
  return Promise.race([
    Promise.all([esvaziar(process.stdout), esvaziar(process.stderr)]),
    new Promise((pronto) => setTimeout(pronto, ESPERA_DO_ESVAZIAR_MS).unref()),
  ]);
}

/**
 * O programa: roda o `main` e SAI com `process.exit(código)` EXPLÍCITO. Sem o
 * exit, o processo ficaria vivo até o tempo-limite do job (330 min) quando o
 * prazo vence: `atualizarFrota` e `refrescarFichas` continuam em fundo (o
 * `Promise.race` do prazo não os cancela) e os passos `always()` do YAML, que
 * varrem e sobem o artefato, nunca começariam. Nunca devolve sem sair.
 */
export async function rodarComoPrograma(opcoes = {}) {
  const sair = opcoes.sair ?? ((c) => process.exit(c));
  let codigo = CODIGO.INCERTO;
  try {
    const c = await (opcoes.main ?? main)(opcoes);
    if (Number.isInteger(c) && c >= 0 && c <= CODIGO_DE_VAZAMENTO) codigo = c;
  } catch {
    /* o main não lança; se lançar, o código fica INCERTO (3), nunca 0 */
  }
  try {
    await (opcoes.esvaziar ?? esvaziarAsSaidas)();
  } catch {
    /* melhor esforço */
  }
  sair(codigo);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  rodarComoPrograma().catch(() => process.exit(CODIGO.INCERTO));
}
