/**
 * frota-no-job.mjs — o programa que o workflow frota.yml (T7) roda UMA vez por
 * versão (01/12/2026, tarefa T6v-1 da SPEC-T6-FROTA-NO-JOB-01-12). ESTA TAREFA
 * É SÓ A PARTE 1: a PRÉ-CHECAGEM. Ela não toca loja, banco, transporte nem
 * arquivo; só lê, pelas dependências que recebe, e decide se o job pode seguir.
 * A T6v-2 (restauração, auto-resolução, evidência, atualizarFrota) consome o
 * estado devolvido aqui; a T6v-3 fecha janela, resumo e manifesto; a T6v-4
 * monta o `main` real (e o modo `--varrer`).
 *
 * `executarFrotaNoJob(env, deps)` — `env` é o ambiente (a T6v-4 passa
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
 * O QUE ESTA PARTE NÃO FAZ (e a T6v-2 precisa fazer): comparar `sha_anterior`
 * com o único SHA que o canário serve (precisa da sondagem pública, T6f);
 * restaurar o artefato; conferir a prova do canário (T6g); a pausa do login
 * (T6h: `sha_anterior` ausente é ERRO, nunca "sem pausa"); as resoluções contra
 * o diário restaurado (T6o); o `sha`/topo DEPOIS desta leitura (a janela relê).
 *
 * Importar este arquivo não roda nada. Rodado direto, o esqueleto sai com
 * código 2 e não toca nada: o workflow nunca pode ver "sucesso" de um job que
 * ainda não tem `main` (o `main` é a T6v-4).
 */

import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CODIGO_DE_ENTRADA_INVALIDA,
  RAMO_DA_FROTA,
  lerEntradasDoJob,
} from "./orquestrador/job/entradas.mjs";
import { MOTIVOS_DO_JOB } from "./orquestrador/job/inventario-do-job.mjs";
import { REFS_NUNCA_TOCADAS } from "./orquestrador/transporte-local.mjs";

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

/**
 * A pré-checagem do job. NUNCA lança: o que não se lê nem se afirma é código 2.
 * @param {Record<string, unknown>} env  o ambiente (a T6v-4 passa process.env)
 * @param {object} deps  as sete dependências do topo do arquivo
 */
export async function executarFrotaNoJob(env, deps) {
  const segredos = [];
  try {
    // os tokens do ambiente, para varrer do motivo qualquer eco de dependência
    if (ehObjeto(env))
      for (const nome of ["GH_TOKEN", "SUPABASE_ACCESS_TOKEN_LOJAS"]) {
        const v = campo(env, nome);
        if (typeof v === "string" && v.length >= MINIMO_PARA_VARRER)
          segredos.push(v);
      }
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
