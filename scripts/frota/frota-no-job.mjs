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
 *   T6v-3            janela dos 270 min, refresco das fichas, resumo, manifesto
 *                    e o artefato; T6v-4: o `main` real e o modo `--varrer`.
 *
 * `preChecarFrotaNoJob(env, deps)` — `env` é o ambiente (a T6v-4 passa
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
 *                         basta: LOJA_DE_TESTE também nasce do NOME da loja e
 *                         NUNCA_NO_JOB do refDasFunctions, e uma assinante real
 *                         nessas regras tem de aparecer no alerta (motivo e ref
 *                         vão no texto e em `recusadas`);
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
 * O QUE A T6v-3 PRECISA SABER: o ponto de encaixe do refresco, do resumo e do
 * manifesto é entre `abrirParte2` e o `encerrar` que ela devolve; o transporte,
 * o diário e o livro continuam abertos até `encerrar()`.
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
 * Importar este arquivo não roda nada. Rodado direto, o esqueleto sai com
 * código 2 e não toca nada: o workflow nunca pode ver "sucesso" de um job que
 * ainda não tem `main` (o `main` é a T6v-4).
 */

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inventariar } from "./conferir-frota.mjs";
import { abrirDiario } from "./orquestrador/diario.mjs";
import { RELOGIO_REAL } from "./orquestrador/esperar.mjs";
import { atualizarFrota } from "./orquestrador/frota.mjs";
import { functionsDaRelease } from "./orquestrador/functions.mjs";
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
} from "./orquestrador/job/fechar-restaurados.mjs";
import { MOTIVOS_DO_JOB } from "./orquestrador/job/inventario-do-job.mjs";
import { pausaDoLogin } from "./orquestrador/job/pausa-do-login.mjs";
import {
  ResolucaoRecusada,
  aplicarResolucoes,
  identidadeDoJob,
} from "./orquestrador/job/resolucoes.mjs";
import {
  ResolverIncertosRecusado,
  resolverAppliesIncertos,
} from "./orquestrador/job/resolver-incertos.mjs";
import { restaurarParaOJob } from "./orquestrador/job/restauracao.mjs";
import {
  criarOrcamentoDaApi,
  criarRitmoDoTransporte,
} from "./orquestrador/job/ritmo-e-orcamento.mjs";
import { chamarPelaRede } from "./orquestrador/prova-de-boot.mjs";
import {
  REFS_NUNCA_TOCADAS,
  criarTransporteLocal,
} from "./orquestrador/transporte-local.mjs";
import { CODIGO, codigoDaFrota } from "./orquestrar-release.mjs";
import { contextoDaRelease } from "./publicar-release.mjs";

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
 * motivos nascem de outras regras (LOJA_DE_TESTE também sai do NOME da loja;
 * NUNCA_NO_JOB também sai do `refDasFunctions`): uma assinante real chamada
 * "almeida-modas", ou com as functions da IKCOUS, ficaria fora do job calada.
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

/**
 * Monta e roda a parte 2 até `atualizarFrota` terminar. Devolve
 * `{ resultado, encerrar }`: `encerrar()` fecha o transporte, o diário e o
 * livro (nessa ordem, sem lançar) e é de QUEM CHAMA — a T6v-3 faz o refresco,
 * o resumo e o manifesto entre os dois. Se lançar, já fechou tudo o que abriu.
 * @returns {Promise<{ resultado: object, encerrar: () => Promise<void> }>}
 */
export async function abrirParte2(pre, env, deps) {
  const recursos = { livro: null, diario: null, transporte: null };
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
      await tentar(() =>
        transporte.encerrar({
          motivo: "fim da frota",
          esperaMs: ESPERA_DO_ENCERRAMENTO_MS,
        }),
      );
    const diario = recursos.diario;
    recursos.diario = null;
    if (diario) await tentar(() => diario.fechar());
    const livro = recursos.livro;
    recursos.livro = null;
    if (livro) await tentar(() => livro.encerrar());
  };
  try {
    return { resultado: await rodarParte2(pre, env, deps, recursos), encerrar };
  } catch (e) {
    await encerrar();
    throw e;
  }
}

async function rodarParte2(pre, env, deps, recursos) {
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
  if (typeof restauracao?.livro?.encerrar === "function")
    recursos.livro = restauracao.livro;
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

  // 6. a D11 + B-1 (sem leitor de trava: nenhum "nao-rodou" automático)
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
  let resultado;
  try {
    resultado = await dep(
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
      ensaio: "externo",
      canarioProvado: provaDoCanario.ok ? prova.prova : null,
      loginConferido: entradas.loginConferido,
      ...(deps.atualizarLoja ? { atualizarLoja: deps.atualizarLoja } : {}),
    });
    if (!ehObjeto(resultado) || !ehLista(resultado.lojas))
      throw new Error("resultado da frota fora da forma");
  } catch (e) {
    // o diário pode ter disparo em voo: o artefato sobe e o código é INCERTO
    throw new Parte2Recusada(
      P2.FROTA,
      `a frota lançou no meio${marcaDoErro(e)}; o diário diz o que ficou em voo (a mensagem do erro não é impressa)`,
      { codigoDeSaida: CODIGO.INCERTO, semArtefato: false },
    );
  }

  const lojasDeFora = ehLista(ensaioDoJob?.lojasDeFora)
    ? ensaioDoJob.lojasDeFora.map((l) => ({
        ref: l.ref,
        alvo: l.alvo,
        motivo: l.motivo,
      }))
    : [];
  const pendentes = diario.pendentes();
  let codigo = codigoDaFrota(resultado, pendentes);
  // "pronta" com loja que o ensaio deixou de fora não é 0: o 0 calado do T6f
  if (codigo === CODIGO.PRONTA && lojasDeFora.length > 0)
    codigo = CODIGO.PARADA;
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
      estado: resultado.estado,
      resultado: comOMotivoDasLojasDeFora(resultado, lojasDeFora),
      semArtefato: false,
      entradas,
      topo: pre.topo,
      orgCentral: pre.orgCentral,
      inventario: pre.inventario,
      alertas,
      restauracao: restaurado
        ? {
            estado: "RESTAURADO",
            runId: restauracao.runId,
            fonteNoLivro: restauracao.fonteNoLivro,
            posteriores: restauracao.posteriores,
            foraDoLivro: restauracao.foraDoLivro,
            runsDoLivro: restauracao.runsDoLivro,
          }
        : {
            estado: "DESCONFIADO",
            motivo: restauracao.motivo ?? null,
            posteriores: restauracao.posteriores ?? [],
            runsDoLivro: restauracao.runsDoLivro,
          },
      fechadosRestaurados,
      autoResolucao,
      resolucoesGravadas,
      provaDoCanario,
      ensaio: ensaioDoJob ? { ensaio: ensaioDoJob.ensaio, lojasDeFora } : null,
      lojasDeFora,
      pendentes,
      pasta,
    },
    segredos,
  );
}

/**
 * O job até `atualizarFrota` (PARTE 1 + PARTE 2). NUNCA lança: devolve
 * `{ ok: false, codigo, etapa, motivo, semArtefato }` ou `{ ok: true, codigo,
 * estado, resultado, ... }` (ver "O QUE DEVOLVE" no cabeçalho). Fecha o
 * transporte, o diário e o livro antes de devolver; a T6v-3 troca o
 * `encerrar()` daqui pelo dela, depois do refresco, do resumo e do manifesto.
 * @param {Record<string, unknown>} env  o ambiente (a T6v-4 passa process.env)
 * @param {object} deps  as sete da pré-checagem + as da parte 2 (cabeçalho)
 */
export async function executarFrotaNoJob(env, deps) {
  const pre = await preChecarFrotaNoJob(env, deps);
  if (!pre.ok) return { ...pre, semArtefato: true };
  const segredos = segredosDoAmbiente(env);
  let aberta = null;
  try {
    aberta = await abrirParte2(pre, env, deps);
    return aberta.resultado;
  } catch (e) {
    const recusa =
      e instanceof Parte2Recusada
        ? e
        : new Parte2Recusada(
            P2.INTERNO,
            "erro inesperado na parte 2; a mensagem do erro não é impressa",
          );
    return {
      ok: false,
      codigo: recusa.codigoDeSaida,
      etapa: recusa.etapa,
      motivo: limpar(recusa.message, segredos),
      semArtefato: recusa.semArtefato,
    };
  } finally {
    if (aberta) await aberta.encerrar();
  }
}

/**
 * O esqueleto do `main`: a T6v-4 o monta de verdade. Enquanto isso, sai com 2
 * e não toca nada, para um workflow que o chame nunca ver "sucesso" de graça.
 */
export async function main() {
  console.error(
    "frota-no-job: o main ainda não foi montado (T6v-4); nada foi lido nem tocado",
  );
  return CODIGO_DE_ENTRADA_INVALIDA;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then((c) => {
    process.exitCode = c;
  });
}
