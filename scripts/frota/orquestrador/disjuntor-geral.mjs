/**
 * disjuntor-geral.mjs — a decisão PURA "depois da falha de uma loja, a frota
 * segue ou a janela fecha?" (LOTE Q, tarefa Q2, 02/12/2026).
 *
 * Hoje a 1ª loja que não fica PRONTA fecha a janela inteira (frota.mjs): uma
 * loja ruim segura as outras 299. Com a `quarentena` ligada (politica.json), a
 * falha de poucas lojas, com causa que é DELAS, deixa de fechar a janela. Este
 * módulo só responde sim ou não; ninguém o chama ainda (a tarefa Q3 liga ao
 * frota.mjs). NÃO é o `criarDisjuntor` do esperar.mjs, que conta 3 falhas
 * seguidas da API do GitHub: o nome "disjuntor geral" é deste, e não se
 * misturam.
 *
 * `avaliarDisjuntorGeral({ paradas, totalDeLojas, quarentena, refsProtegidos,
 * refDoCanario, foraDoEnsaio? })` devolve `{ aberto, motivo?, locais?, teto? }`.
 * `foraDoEnsaio` (inteiro >= 0, ausente = 0, plano C7 A8) = as lojas do job que
 * não responderam ao ensaio: SOMAM no teto (6.), nunca no "mesmo erro" (5.); no
 * resultado que ABRE por TETO, `locais` é paradas + de fora (o número que
 * passou do teto) e `foraDoEnsaio` diz quantas eram de fora.
 *   aberto:true   FECHA a janela (o comportamento de hoje);
 *   aberto:false  a falha é de lojas isoladas, dentro do teto: a frota segue.
 * Abre quando (a ordem é a da conferência):
 *   1. a quarentena está desligada (`ativa:false`, ausente ou torta): sempre,
 *      com o motivo "quarentena desligada" — mantém o comportamento de hoje;
 *   2. a entrada é torta (paradas que não é lista, total que não é inteiro
 *      >= 1, ref de 20 letras inválido, mesma loja duas vezes, mais paradas
 *      que lojas, lista de protegidos vazia, canário ausente): FALHA FECHADA;
 *   3. algum motivo é SISTÊMICO (SISTEMICOS) ou DESCONHECIDO: causa que não
 *      é de uma loja só, ou que ninguém classificou — uma loja basta;
 *   4. a loja parada é o canário, a IKCOUS ou a Savy (`refsProtegidos`, lidos
 *      de politica.json › lojasQueNuncaDormem por `refsProtegidosDe`; o
 *      canário vem do inventário): qualquer falha nelas fecha;
 *   5. o MESMO par (código, etapa) aparece em 2 ou mais lojas: é padrão, não
 *      azar de uma loja — abre mesmo abaixo do teto;
 *   6. as paradas LOCAIS passam do teto: max(tetoDeLojas, ceil(tetoPercentual %
 *      de totalDeLojas)). 3 em 20 lojas ainda segue; 4 fecha.
 * `totalDeLojas` é o das lojas do JOB: sem as adormecidas (FORA_DO_AR) nem as
 * recusadas (RECUSADA); `totalDeLojasDoJob` faz essa conta.
 *
 * Cada parada: { ref, motivo, etapa? } — a etapa também pode vir em
 * `passo.etapa` (a forma do loja.mjs) ou em `workflow`. Parada sem etapa tem o
 * par (código, sem etapa): duas assim com o mesmo código abrem (lado seguro).
 * Etapa que existe e não é texto (objeto, número…) é entrada torta: abre.
 *
 * LOCAIS = códigos de parada do loja.mjs/functions.mjs cuja causa é o estado
 * DAQUELA loja (o run dela falhou ou estourou o prazo, o banco dela não está
 * pronto, a ficha dela precisa de mão humana). Todo o resto é sistêmico ou
 * desconhecido: inclui DISPARO_INCERTO e RUN_INCERTO (um run pode ter
 * nascido), RUN_ALHEIO, SEM_PROGRESSO, FROTA_PAROU (a janela já fechou), os
 * motivos do que é igual para todas (FORA_DO_CANAL, TOPO_DIFERENTE…) e os da
 * prova de boot das functions. Código novo que ninguém classificou cai em
 * "desconhecido" = abre: classificar um código como local é decisão
 * explícita, nunca padrão.
 *
 * Pura: não lê arquivo, não escreve, não olha o relógio, não altera a entrada.
 */

import { normalizarQuarentena } from "../conferir-frota.mjs";

const RE_REF = /^[a-z]{20}$/;

/**
 * Motivos que não são de UMA loja só (a lista fechada do plano). Conferidos
 * contra o código real (loja.mjs, frota.mjs): ERRO é a exceção que o
 * frota.mjs transforma em parada; LIMITE, DISPARO_RECUSADO, RAMO_ANDOU e
 * DIARIO_RECUSOU vêm do dispatch e do diário; TRAVA_DE_TEXTO, REAPLICAR e
 * PORTAO_PAROU são travas do portão que valem para o lote todo; JANELA_DO_JOB,
 * SINAL_DE_PARAR, ORCAMENTO_DA_API, LEITURA_DO_TOPO_FALHOU e
 * LEITURA_DA_TAG_FALHOU são os motivos com que a janela do job (job/janela.mjs)
 * fecha para a frota inteira (plano C7, A6: o teste lê o texto da janela e
 * exige cada motivo aqui, por nome).
 */
export const SISTEMICOS = Object.freeze([
  "ERRO",
  "LIMITE",
  "DISPARO_RECUSADO",
  "DIARIO_RECUSOU",
  "RAMO_ANDOU",
  "TRAVA_DE_TEXTO",
  "REAPLICAR",
  "PORTAO_PAROU",
  "JANELA_DO_JOB",
  "SINAL_DE_PARAR",
  "ORCAMENTO_DA_API",
  "LEITURA_DO_TOPO_FALHOU",
  "LEITURA_DA_TAG_FALHOU",
]);

/** Motivos de causa LOCAL (ver o cabeçalho): a única porta para a frota seguir. */
export const LOCAIS = Object.freeze([
  "RUN_FALHOU",
  "PRAZO",
  "BANCO_NAO_PRONTO",
  "LEITURA_FALHOU",
  "RESOLVER_A_MAO",
  "FALHA_ANTERIOR",
  "APPLY_MANUAL",
  "BACKFILL_MANUAL",
  "NAO_PUBLICADA",
  "CODIGO_DIFERENTE",
  "VERIFY_JWT",
]);

const SISTEMICOS_SET = new Set(SISTEMICOS);
const LOCAIS_SET = new Set(LOCAIS);

/** Os estados de uma loja DO JOB (frota.mjs); FORA_DO_AR e RECUSADA ficam de fora. */
const ESTADOS_DO_JOB = new Set([
  "PRONTA",
  "PARADA",
  "ERRO",
  "NAO_ABERTA",
  "PAUSA_POS_CANARIO",
]);

/**
 * O denominador do percentual: quantas lojas o job tem, de uma lista de
 * estados (um por loja do inventário). Adormecidas (FORA_DO_AR) e recusadas
 * (RECUSADA) não contam; estado desconhecido também não (denominador menor =
 * teto menor = o lado seguro).
 */
export function totalDeLojasDoJob(estados) {
  if (!Array.isArray(estados)) return 0;
  return estados.filter((e) => ESTADOS_DO_JOB.has(e)).length;
}

/**
 * Os refs das lojas que nunca dormem (IKCOUS e Savy), de politica.json ›
 * lojasQueNuncaDormem. Lista ausente, vazia ou com ref torto devolve []: o
 * `avaliarDisjuntorGeral` trata [] como entrada torta e abre.
 */
export function refsProtegidosDe(politica) {
  const lista = politica?.lojasQueNuncaDormem;
  if (!Array.isArray(lista) || lista.length === 0) return [];
  const refs = lista.map((l) => l?.ref);
  return refs.every((r) => typeof r === "string" && RE_REF.test(r)) ? refs : [];
}

/**
 * Por que o disjuntor abriu, em código fixo (o alerta ao dono traduz cada um
 * para português simples; quem lê o `motivo` técnico é só quem investiga).
 * A "quarentena desligada" não tem causa: é o comportamento de sempre.
 */
export const CAUSAS = Object.freeze([
  "ENTRADA_INVALIDA",
  "SISTEMICO",
  "DESCONHECIDO",
  "PROTEGIDA",
  "MESMO_ERRO",
  "TETO",
]);
const aberto = (causa, motivo, extra = {}) => ({
  aberto: true,
  causa,
  motivo,
  ...extra,
});
const ehObjeto = (x) =>
  x !== null && typeof x === "object" && !Array.isArray(x);
/** O código de uma parada para uma frase: curto e entre aspas, venha o que vier. */
const citar = (texto) => JSON.stringify(String(texto).slice(0, 60));

/** Os lugares onde a etapa de uma parada pode estar (a forma do loja.mjs é `passo.etapa`). */
const candidatasDaEtapa = (p) => [
  p.etapa,
  p.passo?.etapa,
  p.workflow,
  p.evidencia?.workflow,
];

/**
 * A etapa da parada está num formato que não se entende? Ausente (undefined ou
 * null) é "sem etapa"; texto é etapa; qualquer outra coisa (objeto, número,
 * lista, booleano) ou um `passo` que não é objeto é torto, e torto abre: a
 * decisão "é o mesmo erro?" não pode se apoiar num par que não se leu.
 */
function etapaTorta(p) {
  if (p.passo !== undefined && p.passo !== null && !ehObjeto(p.passo))
    return true;
  return candidatasDaEtapa(p).some(
    (c) => c !== undefined && c !== null && typeof c !== "string",
  );
}

/** A etapa da parada (`etapa`, `passo.etapa`, `workflow`) ou null. */
function etapaDe(p) {
  for (const c of candidatasDaEtapa(p))
    if (typeof c === "string" && c !== "") return c;
  return null;
}

/**
 * O teto de lojas com problema: o maior entre `tetoDeLojas` e `tetoPercentual`
 * % de `totalDeLojas`, arredondado PARA CIMA (3 em 20 lojas, 5 em 100, 15 em
 * 300). O arredondamento em 9 casas tira o ruído de ponto flutuante: 1,1 % de
 * 1000 dá 11,000000000000002 e não pode virar 12. `quarentena` já vem de
 * `normalizarQuarentena` (os números certos, ou os padrão 3 e 5 %). Pura; é a
 * ÚNICA conta do teto: o disjuntor geral e o ensaio do frota.mjs (plano C7,
 * A7) a usam, para as duas nunca divergirem.
 */
export function tetoDeParadas(quarentena, totalDeLojas) {
  const porPercentual = Math.ceil(
    Math.round(((quarentena.tetoPercentual * totalDeLojas) / 100) * 1e9) / 1e9,
  );
  return Math.max(quarentena.tetoDeLojas, porPercentual);
}

export function avaliarDisjuntorGeral(entrada) {
  const {
    paradas,
    totalDeLojas,
    quarentena,
    refsProtegidos,
    refDoCanario,
    foraDoEnsaio,
  } = entrada ?? {};

  // 1. desligada: sempre aberto, sem olhar mais nada (= o comportamento de hoje)
  const q = normalizarQuarentena(quarentena);
  if (!q.ativa) return { aberto: true, motivo: "quarentena desligada" };

  // 2. entrada torta: falha fechada
  if (!Array.isArray(paradas))
    return aberto(
      "ENTRADA_INVALIDA",
      "entrada inválida: `paradas` não é uma lista",
    );
  if (!Number.isSafeInteger(totalDeLojas) || totalDeLojas < 1)
    return aberto(
      "ENTRADA_INVALIDA",
      "entrada inválida: `totalDeLojas` precisa ser um inteiro >= 1",
    );
  if (
    !Array.isArray(refsProtegidos) ||
    refsProtegidos.length === 0 ||
    !refsProtegidos.every((r) => typeof r === "string" && RE_REF.test(r))
  )
    return aberto(
      "ENTRADA_INVALIDA",
      "entrada inválida: `refsProtegidos` precisa ser uma lista não vazia de refs de 20 letras",
    );
  if (typeof refDoCanario !== "string" || !RE_REF.test(refDoCanario))
    return aberto(
      "ENTRADA_INVALIDA",
      "entrada inválida: `refDoCanario` precisa ser um ref de 20 letras",
    );
  const vistas = new Set();
  for (const p of paradas) {
    if (!ehObjeto(p) || typeof p.ref !== "string" || !RE_REF.test(p.ref))
      return aberto(
        "ENTRADA_INVALIDA",
        "entrada inválida: parada sem ref de 20 letras",
      );
    if (typeof p.motivo !== "string" || p.motivo === "")
      return aberto(
        "ENTRADA_INVALIDA",
        `entrada inválida: a parada de ${p.ref} não tem motivo`,
      );
    if (etapaTorta(p))
      return aberto(
        "ENTRADA_INVALIDA",
        `entrada inválida: a etapa da parada de ${p.ref} não é texto (formato que não se entende)`,
      );
    if (vistas.has(p.ref))
      return aberto(
        "ENTRADA_INVALIDA",
        `entrada inválida: a loja ${p.ref} aparece duas vezes`,
      );
    vistas.add(p.ref);
  }
  if (paradas.length > totalDeLojas)
    return aberto(
      "ENTRADA_INVALIDA",
      `entrada inválida: ${paradas.length} paradas para ${totalDeLojas} lojas`,
    );
  // as lojas que não responderam ao ensaio (plano C7, A8): ausente = 0; o que
  // não é inteiro >= 0, ou mais lojas que o total, é entrada torta
  const fora = foraDoEnsaio === undefined ? 0 : foraDoEnsaio;
  if (!Number.isSafeInteger(fora) || fora < 0)
    return aberto(
      "ENTRADA_INVALIDA",
      "entrada inválida: `foraDoEnsaio` precisa ser um inteiro >= 0",
    );
  if (paradas.length + fora > totalDeLojas)
    return aberto(
      "ENTRADA_INVALIDA",
      `entrada inválida: ${paradas.length} paradas e ${fora} lojas fora do ensaio para ${totalDeLojas} lojas`,
    );

  // 3. sistêmico ou desconhecido
  for (const p of paradas) {
    if (SISTEMICOS_SET.has(p.motivo))
      return aberto(
        "SISTEMICO",
        `motivo sistêmico ${p.motivo} na loja ${p.ref}: não é problema de uma loja só`,
      );
    if (!LOCAIS_SET.has(p.motivo))
      return aberto(
        "DESCONHECIDO",
        `código de parada desconhecido ${citar(p.motivo)} na loja ${p.ref}: tratado como sistêmico`,
      );
  }

  // 4. canário, IKCOUS e Savy
  const protegidos = new Set([...refsProtegidos, refDoCanario]);
  for (const p of paradas)
    if (protegidos.has(p.ref))
      return aberto(
        "PROTEGIDA",
        `a loja ${p.ref} é o canário ou uma loja que nunca dorme: qualquer falha nela fecha a janela (${p.motivo})`,
      );

  // 5. o mesmo par (código, etapa) em 2 ou mais lojas
  const porPar = new Map();
  for (const p of paradas) {
    const etapa = etapaDe(p);
    const chave = `${p.motivo}\u0000${etapa ?? ""}`;
    const lojas = porPar.get(chave) ?? [];
    lojas.push(p.ref);
    porPar.set(chave, lojas);
    if (lojas.length >= 2)
      return aberto(
        "MESMO_ERRO",
        `o mesmo erro (${p.motivo}, ${etapa ? `etapa ${etapa}` : "sem etapa"}) em ${lojas.length} lojas (${lojas.join(", ")}): é padrão, não azar de uma loja`,
      );
  }

  // 6. o teto: o maior entre tetoDeLojas e o percentual (tetoDeParadas)
  const teto = tetoDeParadas(q, totalDeLojas);
  const locais = paradas.length;
  const doEnsaio = fora > 0 ? { foraDoEnsaio: fora } : {};
  // as de fora SOMAM no teto (e só nele: nunca no "mesmo erro", que é entre paradas)
  if (locais + fora > teto)
    return aberto(
      "TETO",
      fora > 0
        ? `${locais + fora} lojas com problema (${locais} paradas e ${fora} que não responderam ao ensaio) passam do teto de ${teto} (${q.tetoDeLojas} lojas ou ${q.tetoPercentual} % das ${totalDeLojas} do job, o maior)`
        : `${locais} lojas paradas passam do teto de ${teto} (${q.tetoDeLojas} lojas ou ${q.tetoPercentual} % das ${totalDeLojas} do job, o maior)`,
      { locais: locais + fora, teto, ...doEnsaio },
    );
  return { aberto: false, locais, teto, ...doEnsaio };
}
