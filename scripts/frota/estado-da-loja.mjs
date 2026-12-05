#!/usr/bin/env node
/* eslint-disable security/detect-object-injection -- as chaves vêm de canais-de-backend.json/politica.json versionados e de refs já validados por RE_REF; nenhuma vem de rede. */
/**
 * estado-da-loja.mjs — o ÚNICO jeito de pôr uma loja para dormir, acordá-la ou encerrá-la (plano L8, Lote 4, 26/11/2026).
 *
 * POR QUE IMPRIME SQL EM VEZ DE EXECUTAR: a caderneta de produção (public.frota_lojas) mora no banco de IKCOUS_FROTA_URL (o projeto
 * antigo até a virada de docs/runbooks/caderneta-muda-de-banco.md; depois, o banco da IKCOUS), que só o MCP Supabase da sessão
 * alcança para escrever; nenhum workflow escreve lá. Então quem DECIDE é este comando (confere tudo o que dá para conferir daqui) e quem EXECUTA
 * é a sessão, rodando pelo MCP a ÚNICA instrução impressa. As travas que não dependem deste comando moram no banco
 * (migration 20261470000000: a porta public.frota_mudar_estado e o gatilho de frota_lojas).
 *
 * Uso:
 *   node scripts/frota/estado-da-loja.mjs --ver [--loja <id>]
 *   node scripts/frota/estado-da-loja.mjs --adormecer --loja <id> --ref <ref> --sha <40hex> --motivo "por <nome>: <texto>"
 *   node scripts/frota/estado-da-loja.mjs --acordar --loja <id> --ref <ref> --base <40hex> --sha <40hex> --motivo "por <nome>: <texto>" [--confirmar "REABRIR <id>"] [--sem-conferir-passos "<por que>"]
 *   node scripts/frota/estado-da-loja.mjs --encerrar --loja <id> --ref <ref> --sha <40hex> --motivo "por <nome>: <texto>" --confirmar "ENCERRAR <id>" [--de ativa|adormecida]
 *   node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja <id> --ref <ref> --sha <o --sha da instrução> --base <a --base da instrução>
 *   node scripts/frota/estado-da-loja.mjs --depois-de-mudar --loja <id> --ref <ref> --para adormecida|encerrada|ativa --sha <o --sha da instrução>
 *
 * O que cada um confere ANTES de imprimir:
 *   - todos: politica.json lojasQueNuncaDormem existe, não é vazia e só tem refs de 20 letras (sem ela nada sai, nem o --ver);
 *   - --ver: só um SELECT (nunca supabase_url nem publishable_key) das lojas e das 20 últimas mudanças do histórico;
 *   - os três que mudam: id, ref, sha, base e motivo no formato (o motivo começa com "por <nome>: ", porque o rastro do banco grava
 *     quem = postgres pelo MCP); o ref não é de uma loja que nunca dorme (IKCOUS, Savy); a loja tem canal de backend (ou é só front):
 *     sem canal o --acordar recusaria, então nenhuma das três imprime nada (nunca pôr para dormir o que não se acorda); a confirmação é
 *     a frase exata; --sha é a release que a produção serve AGORA (version.json dos endereços de politica.json enderecosDeReserva, no
 *     contrato de conferir-frota.mjs, todos iguais);
 *   - --acordar: a prontidão DAQUELA loja contra a release atual (a mesma régua do publicar-release.mjs), com a base = a release em que
 *     ela dormiu. Faltando migration, prova de objetos ou function, NÃO imprime a chamada: imprime os comandos de conserto só dela.
 *     Function que falta na loja e que a release NÃO mudou não impede o acordar: a chamada sai, e o comando de publicá-la vai no AVISO.
 *     ANTES de tudo isso (e sem rede), a conferência dos passos do nova-loja (02/12/2026, achado 3 da caça "loja nova pagou"): se este PC
 *     tem o estado local da loja (%LOCALAPPDATA%\ikcous\frota\nova-loja\<id>.json, o que o nova-loja grava), os passos `banco`,
 *     `segredos` e `login` têm de estar SIM nele; senão RECUSA e diz qual falta e o comando de conferir. "Sem estado local" é só: o
 *     arquivo da loja não existe (ou a máquina não tem a pasta, ou o id não é um que o nova-loja cria): as lojas antigas (IKCOUS, Savy,
 *     de teste) seguem como sempre. Estado ilegível, torto ou sem o leitor = RECUSA (falha fechada). A saída explícita, para quem montou
 *     a loja em OUTRO PC (o estado é por PC): --sem-conferir-passos "<por que>", que pula SÓ esta conferência e grava o porquê no motivo
 *     da instrução (o histórico da caderneta guarda até 200 caracteres: motivo + porquê têm de caber).
 * A instrução impressa vale 30 minutos (p_valido_ate); a porta recusa a vencida e a que vale mais de 1 hora.
 *
 * --depois-de-acordar (OBRIGATÓRIO depois de rodar a instrução de acordar): a porta não sabe qual release está no ar (p_sha é só
 * gravado), então uma instrução impressa para a release A e rodada depois que a frota publicou a B acorda a loja servindo a B com o
 * banco pronto só para a A. Este passo lê a release em produção AGORA: igual ao --sha da instrução, a prontidão conferida na
 * impressão vale; diferente, roda a prontidão da loja para a release atual a partir da --base. Não imprime SQL.
 * Saída: 0 = instrução impressa (no --depois-de-acordar: loja pronta para o que está no ar); 1 = recusado ou loja não pronta
 * (inclui falha de rede); 2 = uso errado.
 *
 * --depois-de-mudar (OBRIGATÓRIO depois de rodar a instrução de adormecer, encerrar ou acordar, e de ESPERAR MAIS de 60 s): a reserva
 * da caderneta (docs/runbooks/reserva-da-caderneta.md) leva só loja ativa e é montada pelo AR de agora, que o porteiro guarda por até 60 s.
 * Sem este passo, a loja que dormiu ou encerrou continuaria na reserva (e abriria por ela se a caderneta caísse) e a que acordou
 * ficaria fora dela. O passo monta a reserva do ar atual e a grava com `gravarReserva` (a mesma regra "só entra loja ativa" do
 * reserva-da-caderneta.mjs); a loja tem de já estar no estado de --para (fora da reserva se adormecida ou encerrada, dentro se ativa),
 * senão ele NÃO grava e manda esperar e rodar de novo. Reserva desligada (globalConfigId null): uma linha e sai 0. Pode rodar de
 * novo à vontade: reserva igual não grava (a Global Config tem cota de gravações). Não imprime SQL.
 * Saída: 0 = reserva em dia ou desligada; 1 = reserva NÃO regravada (aviso alto: a loja pode continuar na reserva; inclui falta de
 * login na Vercel, rede e porteiro ainda não refletindo; o comando exato para rodar de novo vai no stdout); 2 = uso errado.
 * Roteiro: docs/runbooks/estado-de-vida-da-loja.md.
 */

import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  criarExecutorVercel,
  inventariar,
  lerPolitica,
  problemasDoContrato,
  validarVersao,
} from "./conferir-frota.mjs";
import {
  comRetentativaNasLeiturasCli,
  comandosDeConserto,
  contextoDaRelease,
  dependenciasReais,
  lerCanais,
  lojasDoInventario,
  prontidaoDaLoja,
} from "./publicar-release.mjs";
import {
  configDaReserva,
  criarVercelApi,
  descreverDiferenca,
  enderecosIndeterminados,
  gravarReserva,
  lojasObrigatoriasDosCanais,
  montarReserva,
} from "./reserva-da-caderneta.mjs";

const RE_REF = /^[a-z]{20}$/;
const RE_LOJA = /^[a-z0-9-]{1,64}$/;
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_MOTIVO = /^[\p{L}\p{N} .,:;()/-]{3,200}$/u;
/**
 * O motivo COMEÇA com quem fez: "por <nome>: <motivo>". O rastro do banco grava quem = session_user, que pelo MCP é sempre postgres;
 * sem o nome no motivo, o histórico não diz quem pôs a loja para dormir. Nome de 2 a 41 caracteres (letra no começo e no fim), e
 * pelo menos 3 caracteres de motivo depois dos dois-pontos.
 */
const RE_AUTOR = /^[Pp]or \p{L}[\p{L}\p{N} .-]{0,39}\p{L}: \S.{2,}$/u;
/** Quanto tempo a instrução impressa vale (a porta recusa acima de 60). */
export const VALIDADE_MINUTOS = 30;
const ACOES = new Set([
  "--ver",
  "--adormecer",
  "--acordar",
  "--encerrar",
  "--depois-de-acordar",
  "--depois-de-mudar",
]);
/** Para onde a loja foi (o estado em que a reserva da caderneta tem de refletir a loja). */
const PARAS = new Set(["adormecida", "encerrada", "ativa"]);
const OPCOES = new Set([
  "--loja",
  "--ref",
  "--sha",
  "--base",
  "--motivo",
  "--confirmar",
  "--de",
  "--para",
  "--sem-conferir-passos",
]);
/** O que cada ação exige e o que ela aceita (além do que exige). */
const FORMA = {
  ver: { exige: [], aceita: ["loja"] },
  adormecer: { exige: ["loja", "ref", "sha", "motivo"], aceita: [] },
  acordar: {
    exige: ["loja", "ref", "base", "sha", "motivo"],
    aceita: ["confirmar", "sem-conferir-passos"],
  },
  encerrar: {
    exige: ["loja", "ref", "sha", "motivo", "confirmar"],
    aceita: ["de"],
  },
  "depois-de-acordar": { exige: ["loja", "ref", "sha", "base"], aceita: [] },
  "depois-de-mudar": { exige: ["loja", "ref", "para", "sha"], aceita: [] },
};

class UsoErrado extends Error {}

/** O motivo que a porta grava: com a saída explícita, o porquê do pulo entra nele (é o único rastro que a caderneta guarda). */
function motivoDaPorta(motivo, pulo) {
  return pulo === undefined
    ? motivo
    : `${motivo} (sem conferir os passos do nova-loja: ${pulo})`;
}

/** Lê e valida a FORMA dos argumentos. Erro aqui é uso errado (saída 2). */
export function lerArgumentos(argv) {
  let acao = null;
  const v = {};
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (ACOES.has(x)) {
      if (acao)
        throw new UsoErrado(
          "uma ação só (--ver, --adormecer, --acordar, --encerrar, --depois-de-acordar ou --depois-de-mudar)",
        );
      acao = x.slice(2);
    } else if (OPCOES.has(x)) {
      const valor = argv[++i];
      if (valor === undefined || valor.startsWith("--"))
        throw new UsoErrado(`${x} exige um valor`);
      const nome = x.slice(2);
      if (Object.hasOwn(v, nome)) throw new UsoErrado(`${x} repetido`);
      v[nome] = valor;
    } else throw new UsoErrado(`argumento desconhecido: ${x}`);
  }
  if (!acao)
    throw new UsoErrado(
      "falta a ação (--ver, --adormecer, --acordar, --encerrar, --depois-de-acordar ou --depois-de-mudar)",
    );
  const forma = FORMA[acao];
  for (const k of forma.exige)
    if (!Object.hasOwn(v, k)) throw new UsoErrado(`--${acao} exige --${k}`);
  for (const k of Object.keys(v))
    if (!forma.exige.includes(k) && !forma.aceita.includes(k))
      throw new UsoErrado(`--${acao} não aceita --${k}`);
  if (v.loja !== undefined && !RE_LOJA.test(v.loja))
    throw new UsoErrado(
      "--loja: só letras minúsculas, números e hífen (1 a 64)",
    );
  if (v.ref !== undefined && !RE_REF.test(v.ref))
    throw new UsoErrado(
      "--ref: 20 letras minúsculas (o project_ref do Supabase da loja)",
    );
  for (const k of ["sha", "base"])
    if (v[k] !== undefined && !RE_SHA.test(v[k]))
      throw new UsoErrado(`--${k}: 40 caracteres hexadecimais minúsculos`);
  if (v.motivo !== undefined && !RE_MOTIVO.test(v.motivo))
    throw new UsoErrado(
      "--motivo: de 3 a 200 caracteres, só letras, números, espaço e . , : ; ( ) / -",
    );
  if (v.motivo !== undefined && !RE_AUTOR.test(v.motivo))
    throw new UsoErrado(
      '--motivo tem de começar com quem fez, no formato "por <nome>: <motivo>" (ex.: "por Gabriel: assinatura vencida em 20/11"): o rastro do banco grava quem = postgres pelo MCP, e o autor de verdade só fica registrado no motivo',
    );
  if (v["sem-conferir-passos"] !== undefined) {
    if (!RE_MOTIVO.test(v["sem-conferir-passos"]))
      throw new UsoErrado(
        "--sem-conferir-passos exige o porquê de pular: de 3 a 200 caracteres, só letras, números, espaço e . , : ; ( ) /  -",
      );
    // o histórico da caderneta recusa motivo de mais de 200 caracteres: o porquê do pulo entra no motivo da instrução
    if (motivoDaPorta(v.motivo, v["sem-conferir-passos"]).length > 200)
      throw new UsoErrado(
        "--motivo + o porquê do --sem-conferir-passos passam de 200 caracteres (o limite da caderneta): encurte os dois",
      );
  }
  if (v.de !== undefined && v.de !== "ativa" && v.de !== "adormecida")
    throw new UsoErrado("--de: ativa ou adormecida");
  if (v.para !== undefined && !PARAS.has(v.para))
    throw new UsoErrado("--para: adormecida, encerrada ou ativa");
  return { acao, ...v };
}

/** As lojas que nunca dormem, ou o motivo de não confiar na lista (sem ela, nada sai). */
export function refsQueNuncaDormem(politica) {
  const lista = politica?.lojasQueNuncaDormem;
  if (!Array.isArray(lista) || lista.length === 0)
    return {
      erro: "scripts/frota/politica.json não tem lojasQueNuncaDormem (ou está vazia): sem ela não há como provar que a loja não é a IKCOUS ou a Savy",
    };
  const refs = new Set();
  for (const l of lista) {
    if (typeof l?.ref !== "string" || !RE_REF.test(l.ref))
      return {
        erro: `scripts/frota/politica.json lojasQueNuncaDormem tem um ref inválido (${JSON.stringify(l?.ref)})`,
      };
    refs.add(l.ref);
  }
  return { refs };
}

/**
 * A release que a produção serve AGORA: o version.json de CADA endereço de politica.json enderecosDeReserva (os aliases do projeto
 * Vercel que servem a produção), no contrato de conferir-frota.mjs, todos com o mesmo codeSha. Qualquer falha lança (vira recusa).
 */
export async function lerReleaseEmProducao(
  politica,
  { fetchImpl = fetch, agora = Date.now(), timeoutMs = 15000 } = {},
) {
  const enderecos = politica?.enderecosDeReserva;
  if (!Array.isArray(enderecos) || enderecos.length === 0)
    throw new Error(
      "scripts/frota/politica.json não tem enderecosDeReserva: sem endereço de produção para ler o version.json",
    );
  const shas = new Set();
  for (const dominio of enderecos) {
    if (typeof dominio !== "string" || !/^[a-z0-9.-]+$/.test(dominio))
      throw new Error(
        `endereço de produção inválido em politica.json: ${JSON.stringify(dominio)}`,
      );
    let res;
    try {
      res = await fetchImpl(`https://${dominio}/version.json?t=${agora}`, {
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new Error(
        `version.json de ${dominio} não lido (${e?.message ?? e})`,
      );
    }
    if (res.status !== 200)
      throw new Error(
        `version.json de ${dominio} respondeu HTTP ${res.status}`,
      );
    const v = validarVersao(await res.text());
    if (v.erro) throw new Error(`${dominio}: ${v.erro}`);
    const problemas = problemasDoContrato(v.versao);
    if (problemas.length)
      throw new Error(
        `${dominio}: version.json fora do contrato (${problemas.join("; ")})`,
      );
    shas.add(v.versao.codeSha);
  }
  if (shas.size !== 1)
    throw new Error(
      `a produção serve mais de uma release (${[...shas].join(", ")}): espere a publicação terminar`,
    );
  return [...shas][0];
}

/** Literal SQL de texto (aspas simples dobradas) ou null. Os valores já passaram pelos formatos acima. */
export function literal(valor) {
  if (valor === null || valor === undefined) return "null";
  const s = String(valor);
  if (s.includes("\0")) throw new Error("valor com caractere nulo");
  return `'${s.replaceAll("'", "''")}'`;
}

/** A instrução --ver: só leitura, nunca a URL nem a chave do banco da loja. */
export function sqlDeVer(loja) {
  const filtroLoja = loja ? ` where fl.id = ${literal(loja)}` : "";
  const filtroHist = loja ? ` where hi.loja_id = ${literal(loja)}` : "";
  const lojas =
    "select coalesce(json_agg(json_build_object('id', fl.id, 'nome', fl.nome, 'dominio_publico', fl.dominio_publico, 'project_ref', fl.project_ref, 'ativa', fl.ativa, 'estado', fl.estado, 'estado_desde', fl.estado_desde, 'estado_sha', fl.estado_sha) order by fl.id), '[]'::json)";
  const ultimas =
    "select hi.id, hi.loja_id, hi.project_ref, hi.de, hi.para, hi.sha, hi.motivo, hi.quem, hi.em";
  return `select (${lojas} from public.frota_lojas fl${filtroLoja}) as lojas, (select coalesce(json_agg(h order by h.id desc), '[]'::json) from (${ultimas} from public.frota_estado_historico hi${filtroHist} order by hi.id desc limit 20) h) as historico;`;
}

/** A ÚNICA instrução que muda o estado: a porta, com argumentos nomeados. */
export function sqlDaPorta({
  loja,
  ref,
  de,
  para,
  sha,
  base,
  motivo,
  confirmacao,
  validoAte,
}) {
  const argumentos = [
    `p_id => ${literal(loja)}`,
    `p_ref => ${literal(ref)}`,
    `p_de => ${literal(de)}`,
    `p_para => ${literal(para)}`,
    `p_sha => ${literal(sha)}`,
    `p_base => ${literal(base)}`,
    `p_motivo => ${literal(motivo)}`,
    `p_confirmacao => ${literal(confirmacao)}`,
    `p_valido_ate => ${literal(validoAte)}::timestamptz`,
  ].join(", ");
  return `select * from public.frota_mudar_estado(${argumentos});`;
}

/**
 * Decide e devolve { codigo, saida[], erros[] } sem escrever em lugar nenhum. `deps`:
 *   politica, canais, agora() (ms), lerReleaseEmProducao(politica) → sha, depsDaRelease(sha) → as dependências do publicar-release.mjs COM o frota.yml dessa release (`frota: { sha }`)
 *   (listarMigrationsNoSha, listarFuncoesNoSha, lerArquivoNoSha, topoDoRamo, arvoreIgual, migrationList, listarFuncoes, baixarFuncao,
 *   listarRuns, logDoRun).
 */
export async function executar(argv, deps) {
  const saida = [];
  const erros = [];
  const recusa = (motivo) => {
    erros.push(`RECUSADO: ${motivo}`);
    return { codigo: 1, saida, erros };
  };
  let a;
  try {
    a = lerArgumentos(argv);
  } catch (e) {
    if (!(e instanceof UsoErrado)) throw e;
    erros.push(e.message, USO);
    return { codigo: 2, saida, erros };
  }
  const nunca = refsQueNuncaDormem(deps.politica);
  if (nunca.erro) return recusa(nunca.erro);

  if (a.acao === "ver") {
    saida.push(sqlDeVer(a.loja));
    erros.push(
      "Só leitura: rode pelo MCP no banco onde a caderneta de produção mora.",
    );
    return { codigo: 0, saida, erros };
  }

  if (nunca.refs.has(a.ref))
    return recusa(
      `o ref ${a.ref} é de uma loja que nunca dorme (politica.json lojasQueNuncaDormem): IKCOUS e Savy ficam sempre ativas`,
    );
  if (a.acao === "depois-de-acordar") return depoisDeAcordar(a, deps);
  if (a.acao === "depois-de-mudar") return depoisDeMudar(a, deps);
  // Nunca pôr para dormir (nem encerrar) uma loja que o --acordar recusaria por falta de canal: ela ficaria fora do ar mesmo pagando.
  const semVolta = semCaminhoDeVolta(a, deps);
  if (semVolta) {
    erros.push(semVolta);
    return { codigo: 1, saida, erros };
  }
  let de;
  let para;
  let confirmacao = null;
  if (a.acao === "adormecer") {
    de = "ativa";
    para = "adormecida";
  } else if (a.acao === "encerrar") {
    if (a.confirmar !== `ENCERRAR ${a.loja}`)
      return recusa(
        `encerrar exige --confirmar "ENCERRAR ${a.loja}" (e a ordem ESCRITA do dono)`,
      );
    de = a.de ?? "adormecida";
    para = "encerrada";
    confirmacao = a.confirmar;
  } else {
    if (a.confirmar !== undefined && a.confirmar !== `REABRIR ${a.loja}`)
      return recusa(
        `reabrir uma loja encerrada exige --confirmar "REABRIR ${a.loja}"`,
      );
    de = a.confirmar === undefined ? "adormecida" : "encerrada";
    para = "ativa";
    confirmacao = a.confirmar ?? null;
  }

  // Só o --acordar: a loja nova sem segredos/login/banco conferidos não sobe (e isto é local, antes de qualquer leitura de rede).
  if (a.acao === "acordar" && !(await conferirPassosDoNovaLoja(a, deps, erros)))
    return { codigo: 1, saida, erros };

  let emProducao;
  try {
    emProducao = await deps.lerReleaseEmProducao(deps.politica);
  } catch (e) {
    return recusa(`não deu para ler a release em produção: ${e.message}`);
  }
  if (emProducao !== a.sha)
    return recusa(
      `--sha ${a.sha} não é a release que a produção serve agora (${emProducao})`,
    );

  if (a.acao === "acordar") {
    const pronta = await conferirProntidao(a, deps, erros, saida);
    if (!pronta) return { codigo: 1, saida, erros };
  }

  const validoAte = new Date(
    deps.agora() + VALIDADE_MINUTOS * 60000,
  ).toISOString();
  saida.push(
    sqlDaPorta({
      loja: a.loja,
      ref: a.ref,
      de,
      para,
      sha: a.sha,
      base: a.acao === "acordar" ? a.base : null,
      motivo: motivoDaPorta(a.motivo, a["sem-conferir-passos"]),
      confirmacao,
      validoAte,
    }),
  );
  const posAcordar =
    a.acao === "acordar"
      ? ` OBRIGATÓRIO logo depois de rodar: ${comandoDepoisDeAcordar(a)} (se a release em produção mudou desde agora, ele confere o banco da loja para a nova; saída 1 = a loja está no ar com o banco atrasado).`
      : "";
  // A reserva da caderneta leva só loja ativa e é montada pelo ar de agora: o porteiro guarda a decisão por até 60 s, então regravar
  // antes disso devolve a reserva velha. Vale para as três ações que mudam o estado.
  const posMudar = ` OBRIGATÓRIO (a reserva da caderneta), depois de rodar a instrução e de esperar MAIS de 60 s: ${comandoDepoisDeMudar({ loja: a.loja, ref: a.ref, para, sha: a.sha })} (saída 1 = a reserva NÃO foi regravada e a loja pode continuar nela, ou ficar fora dela: rode de novo até sair 0).`;
  erros.push(
    `Instrução válida até ${validoAte}: rode pelo MCP no banco onde a caderneta de produção mora. Depois, em 60 s, confira o endereço da loja (docs/runbooks/estado-de-vida-da-loja.md).${posAcordar}${posMudar}`,
  );
  return { codigo: 0, saida, erros };
}

/** O passo pós-acordar com os argumentos exatos da instrução (os valores já passaram pelos formatos de lerArgumentos). */
export function comandoDepoisDeAcordar({ loja, ref, sha, base }) {
  return `node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja ${loja} --ref ${ref} --sha ${sha} --base ${base}`;
}

/**
 * --depois-de-acordar: a release em produção AGORA contra a da instrução (--sha). Igual: a prontidão conferida na impressão vale.
 * Diferente: a prontidão da loja para a release atual, a partir da --base (a mesma conferirProntidao do --acordar). Toda leitura que
 * falha é falha (saída 1), nunca "OK": a loja já está no ar.
 */
async function depoisDeAcordar(a, deps) {
  const saida = [];
  const erros = [];
  const critico = (texto, oQueFazer, shaNoAr) =>
    `CRÍTICO: a loja ${a.loja} (${a.ref}) está no ar e ${texto}. Clientes podem estar vendo a loja quebrada AGORA. ${oQueFazer}; se não resolver logo, ponha a loja para dormir de novo: node scripts/frota/estado-da-loja.mjs --adormecer --loja ${a.loja} --ref ${a.ref} --sha ${shaNoAr} --motivo "por <seu nome>: banco atrasado depois de acordar"`;
  let emProducao;
  try {
    emProducao = await deps.lerReleaseEmProducao(deps.politica);
  } catch (e) {
    erros.push(
      critico(
        `não deu para ler a release em produção (${e.message}): não há como provar que o banco dela está pronto para o que está no ar`,
        "Rode este comando de novo em 1 minuto, até sair OK",
        "<codeSha no ar>",
      ),
    );
    return { codigo: 1, saida, erros };
  }
  if (emProducao === a.sha) {
    erros.push(
      `OK: a produção ainda serve ${a.sha}, a release da instrução de acordar: a prontidão conferida quando a instrução foi impressa vale.`,
    );
    return { codigo: 0, saida, erros };
  }
  const daProntidao = [];
  const pronta = await conferirProntidao(
    { ...a, sha: emProducao },
    deps,
    daProntidao,
    saida,
    { jaNoAr: true },
  );
  if (pronta) {
    erros.push(
      ...daProntidao,
      `AVISO: a release em produção mudou de ${a.sha} (a da instrução de acordar) para ${emProducao}, e o banco da loja ${a.loja} (${a.ref}) está pronto para a ${emProducao}. OK.`,
    );
    return { codigo: 0, saida, erros };
  }
  erros.push(
    critico(
      `serve a release ${emProducao}, mas o banco dela só foi conferido para a ${a.sha} (a da instrução de acordar) e NÃO está provado pronto para a ${emProducao}`,
      "Faça o conserto abaixo (um passo por vez) e rode este comando de novo até sair OK",
      emProducao,
    ),
    ...daProntidao,
  );
  return { codigo: 1, saida, erros };
}

/** O passo da reserva com os argumentos exatos da instrução (os valores já passaram pelos formatos de lerArgumentos). */
export function comandoDepoisDeMudar({ loja, ref, para, sha }) {
  return `node scripts/frota/estado-da-loja.mjs --depois-de-mudar --loja ${loja} --ref ${ref} --para ${para} --sha ${sha}`;
}

/**
 * --depois-de-mudar: regrava a reserva da caderneta com o ar de AGORA, depois de a loja ter sido posta para dormir, encerrada ou
 * acordada. Nunca declara a reserva em dia sem provar: a loja tem de já estar no estado de --para na reserva montada (o porteiro pode
 * levar até 60 s para refletir a mudança); toda leitura ou gravação que falha é saída 1, com o comando para rodar de novo no stdout.
 * `deps.depsDaReserva()` monta o inventário e a Vercel só aqui (o CLI logado é o do dono), e a falta deles cai na saída 1.
 */
async function depoisDeMudar(a, deps) {
  const saida = [];
  const erros = [];
  const config = configDaReserva(deps.politica);
  const bloco = deps.politica?.reservaDaCaderneta;
  // Sem o bloco é erro de configuração (o --gravar também sai 1); só o null explícito é "desligada" (a store ainda não foi criada).
  const temBloco = bloco !== null && typeof bloco === "object";
  if (temBloco && config.globalConfigId === null) {
    erros.push(
      "Reserva da caderneta DESLIGADA (politica.json reservaDaCaderneta.globalConfigId é null): nada a regravar.",
    );
    return { codigo: 0, saida, erros };
  }
  const comando = comandoDepoisDeMudar(a);
  const naoRegravada = (motivo) => {
    erros.push(
      `ALERTA ALTO: a reserva da caderneta NÃO foi regravada depois de a loja ${a.loja} (${a.ref}) ir para ${a.para}: ${motivo}. ${
        a.para === "ativa"
          ? "Se a caderneta cair, a loja pode ficar sem a reserva"
          : `Se a caderneta cair, a reserva pode ainda abrir a loja ${a.para}`
      }. Rode o comando abaixo de novo, esperando MAIS de 60 s depois da instrução do banco; se o motivo for login ou CLI da Vercel ausente, entre com vercel login na sua janela do PowerShell (a credencial é sua) e rode-o.`,
    );
    saida.push(comando);
    return { codigo: 1, saida, erros };
  };
  if (!config.configurada) return naoRegravada(config.motivo);
  try {
    const { inventariar: inventariarOAr, api } = deps.depsDaReserva();
    const inventario = await inventariarOAr(deps.politica);
    // A mesma leitura do ar que o publicar-release usa (por ENDEREÇO, com o ref agrupando os endereços da loja): quem está ativa, quem
    // está fora do ar por decisão e o que não fecha (inventário parcial, ref ativo num endereço e fora em outro, endereço ilegível).
    const { lojas, foraDoAr, problemas } = lojasDoInventario(
      inventario,
      deps.politica,
    );
    if (problemas.length)
      return naoRegravada(
        `o ar de agora não está limpo (a mesma conferência do publicar-release): ${problemas.join("; ")}. Se persistir depois de esperar, rode --ver e conserte a caderneta: o mesmo project_ref em duas linhas, ou um endereço da loja com estado diferente do outro, é defeito de cadastro que também trava a publicação (conserte e rode este passo de novo; não grave a reserva à mão para contornar)`,
      );
    // IKCOUS e Savy nunca dormem: uma delas fora do ar é incidente, não decisão; sair da lista de obrigatórias esconderia isso.
    const nunca = refsQueNuncaDormem(deps.politica);
    for (const l of foraDoAr)
      if (nunca.refs?.has(l.ref))
        return naoRegravada(
          `loja de politica.json lojasQueNuncaDormem (${l.ref}) está ${l.estado} em ${l.dominios.join(", ")}: acordar no cadastro (frota_lojas.estado) antes de regravar a reserva`,
        );
    // O porteiro guarda a decisão por endereço e por instância (até 60 s): só vale a mudança que o ar JÁ mostra em todos os endereços da loja.
    const estaAtiva = lojas.some((l) => l.ref === a.ref);
    const fora = foraDoAr.find((l) => l.ref === a.ref);
    if (a.para === "ativa" ? !estaAtiva : fora?.estado !== a.para)
      return naoRegravada(
        a.para === "ativa"
          ? "o porteiro ainda não serve a loja como ativa (a decisão dele vale até 60 s)"
          : estaAtiva
            ? "o porteiro ainda serve a loja como ativa (a decisão dele vale até 60 s)"
            : fora
              ? `o porteiro mostra a loja ${fora.estado}, não ${a.para}: o --para não bate com o ar`
              : "nenhum endereço da loja respondeu fora do ar (adormecida ou encerrada): sem essa prova a reserva não é regravada",
      );
    const nova = montarReserva(inventario, {
      sha: a.sha,
      agora: deps.agora(),
      politica: deps.politica,
    });
    // Loja fora do ar por decisão não é obrigatória na reserva (a mesma conta do publicar-release): senão a loja adormecida travaria a gravação.
    const refsForaDoAr = new Set(foraDoAr.map((l) => l.ref));
    const lojasObrigatorias = lojasObrigatoriasDosCanais(
      deps.canais,
      deps.politica,
    ).filter((l) => !refsForaDoAr.has(l.ref));
    const r = await gravarReserva({
      nova,
      api,
      config,
      lojasObrigatorias,
      indeterminados: enderecosIndeterminados(inventario, deps.politica),
    });
    if (!r.ok) return naoRegravada(`${r.estado}: ${r.motivos.join("; ")}`);
    erros.push(
      `OK: a reserva da caderneta está em dia depois de a loja ${a.loja} (${a.ref}) ir para ${a.para}.`,
      ...descreverDiferenca(r.diferenca ?? { entram: [], saem: [], mudam: [] }),
      r.estado === "gravada"
        ? "Gravada e conferida na releitura."
        : "Igual à atual (só a lista de lojas conta): nada gravado.",
    );
    return { codigo: 0, saida, erros };
  } catch (e) {
    return naoRegravada(`falhou (${e?.message ?? e})`);
  }
}

/**
 * Os passos do nova-loja que o --acordar exige SIM numa loja com estado local, na ordem em que o roteiro os roda, com o que cada falta
 * custa em palavras simples (a caça de 02/12: a loja subia sem a chave do Mercado Pago e sem a reconciliação de pagamentos).
 */
export const PASSOS_EXIGIDOS_PARA_ACORDAR = Object.freeze([
  ["banco", "o banco da loja não está instalado por inteiro"],
  [
    "segredos",
    "faltam os segredos da loja: sem eles a lojista não consegue salvar as chaves do Mercado Pago (a tela diz indisponível) e um Pix com aviso perdido nunca vira pedido pago",
  ],
  [
    "login",
    "falta acertar o login da loja (endereços de volta e gancho de e-mail desligado)",
  ],
]);
/** O veredito que o nova-loja grava no estado quando o passo deu certo (nova-loja.mjs, constante SIM; um teste confere que é o mesmo). */
const VEREDITO_SIM = "SIM";

const requer = createRequire(import.meta.url);

/**
 * O estado local de UMA loja, o mesmo arquivo que o nova-loja grava (%LOCALAPPDATA%\ikcous\frota\nova-loja\<id>.json).
 * Devolve null = SEM estado local, e isso é SÓ:
 *   - o id não casa com o formato de loja que o nova-loja cria (lojas.cjs RE_PROJETO): ele nunca gravou arquivo para esse id;
 *   - esta máquina não tem pasta de estado (LOCALAPPDATA ausente ou relativo) ou o arquivo da loja não existe (ENOENT).
 * Arquivo que existe e não abre, não é JSON, ou foge do formato LANÇA (nunca vira "sem estado"): quem chama recusa.
 * `pasta` e `env` só mudam em teste (o teste nunca lê a pasta real do dono).
 */
export async function lerEstadoLocalDaLoja(
  loja,
  { pasta = undefined, env = process.env } = {},
) {
  if (typeof loja !== "string" || !requer("./lojas.cjs").RE_PROJETO.test(loja))
    return null;
  // import tardio: o nova-loja é grande e só este passo precisa dele (o --ver e os SQL não carregam nada disso)
  const { criarEstadoEmArquivo, pastaPadraoDoEstado } = await import(
    "./nova-loja.mjs"
  );
  let pastaDoEstado = pasta;
  if (pastaDoEstado === undefined) {
    try {
      pastaDoEstado = pastaPadraoDoEstado(env);
    } catch {
      return null; // sem LOCALAPPDATA não há onde o nova-loja tenha gravado nada nesta máquina
    }
  }
  return await criarEstadoEmArquivo({ pasta: pastaDoEstado }).ler(loja);
}

/**
 * A conferência dos passos do nova-loja antes de acordar. true = pode seguir (sem estado local, os três passos SIM, ou a saída
 * explícita); false = recusado, com o porquê em `erros`. Nunca lança, nunca lê a rede.
 */
async function conferirPassosDoNovaLoja(a, deps, erros) {
  const conferir = `node scripts/frota/nova-loja.mjs conferir --loja ${a.loja} --aplicar`;
  const saidaExplicita = `Se a loja foi montada em OUTRO PC (o andamento do nova-loja fica só no PC de quem a montou) e você já conferiu lá com ${conferir}, repita este mesmo comando com --sem-conferir-passos "<por que>": só esta conferência é pulada, e o porquê fica gravado no histórico da caderneta.`;
  const pulo = a["sem-conferir-passos"];
  if (pulo !== undefined) {
    erros.push(
      `AVISO: a conferência dos passos banco, segredos e login do nova-loja foi PULADA (--sem-conferir-passos: ${pulo}). O porquê vai gravado no motivo da instrução. Confirme a loja com ${conferir}.`,
    );
    return true;
  }
  if (typeof deps.lerEstadoNovaLoja !== "function") {
    erros.push(
      `RECUSADO: não há como ler o estado local da loja ${a.loja} (o leitor do andamento do nova-loja não foi montado): sem isso não dá para provar que banco, segredos e login estão prontos, e a loja não acorda. ${saidaExplicita}`,
    );
    return false;
  }
  let estado;
  try {
    estado = await deps.lerEstadoNovaLoja(a.loja);
  } catch (e) {
    erros.push(
      `RECUSADO: o estado local da loja ${a.loja} (o andamento do nova-loja neste PC) não pôde ser lido: ${String(e?.message ?? e).slice(0, 300)} Sem lê-lo não dá para provar que banco, segredos e login estão prontos, e a loja não acorda. Arrume o arquivo que a mensagem cita. ${saidaExplicita}`,
    );
    return false;
  }
  if (estado === null) return true; // sem estado local: loja antiga, como sempre
  const passos = estado?.passos;
  if (passos === null || typeof passos !== "object" || Array.isArray(passos)) {
    erros.push(
      `RECUSADO: o estado local da loja ${a.loja} veio num formato que não se entende (sem a lista de passos): não dá para provar que banco, segredos e login estão prontos, e a loja não acorda. Confira o arquivo do estado (pasta nova-loja, ${a.loja}.json). ${saidaExplicita}`,
    );
    return false;
  }
  const pendentes = [];
  for (const [nome, custo] of PASSOS_EXIGIDOS_PARA_ACORDAR) {
    const veredito = Object.hasOwn(passos, nome)
      ? passos[nome]?.veredito
      : undefined;
    if (veredito === VEREDITO_SIM) continue;
    const situacao = !Object.hasOwn(passos, nome)
      ? "ainda não rodou"
      : veredito === "NÃO" || veredito === "INCERTO"
        ? veredito
        : "veredito que não se entende";
    pendentes.push(
      `- ${nome}: ${situacao}. Para rodar: node scripts/frota/nova-loja.mjs ${nome} --loja ${a.loja} --aplicar. O que falta: ${custo}.`,
    );
  }
  if (pendentes.length === 0) return true;
  erros.push(
    `RECUSADO: a loja ${a.loja} foi montada pelo nova-loja (este PC tem o andamento dela) e ainda não terminou estes passos, então ela NÃO acorda (abriria vendendo sem o que falta):`,
    ...pendentes,
    `Depois de rodar o que falta, confira tudo (só lê): ${conferir}. ${saidaExplicita}`,
  );
  return false;
}

/** A loja só tem front (politica.json lojasSemBackendGerenciado): sem prontidão de banco, como no publicar-release. */
function soFront(a, deps) {
  return (deps.politica.lojasSemBackendGerenciado ?? []).some(
    (l) => l?.ref === a.ref,
  );
}

/**
 * A razão (linha de erro) pela qual o --acordar recusaria esta loja ANTES de olhar o banco dela — hoje, só a falta de canal de backend —
 * ou null. As três ações que mudam usam ESTA função: o que não se acorda também não se põe para dormir nem se encerra.
 */
export function semCaminhoDeVolta(a, deps) {
  if (soFront(a, deps)) return null;
  if (deps.canais?.canais?.[a.ref]) return null;
  return `RECUSADO: a loja ${a.loja} (${a.ref}) não tem canal de backend em scripts/frota/canais-de-backend.json: sem canal não há como conferir nem consertar o banco dela, e uma loja que não se acorda não se põe para dormir nem se encerra (cadastre o canal antes)`;
}

/**
 * --acordar: a loja só volta se estiver pronta para a release atual, com base = a release em que dormiu. `jaNoAr` (--depois-de-acordar):
 * a mesma régua, com o texto de quem já está no ar (o caminho é consertar o banco ou adormecê-la, não "acordar de novo").
 */
async function conferirProntidao(
  a,
  deps,
  erros,
  saida,
  { jaNoAr = false } = {},
) {
  const canais = deps.canais;
  if (soFront(a, deps)) {
    erros.push(
      `${a.ref} está em politica.json lojasSemBackendGerenciado: só front, sem prontidão de banco (como no publicar-release).`,
    );
    return true;
  }
  const canal = canais?.canais?.[a.ref];
  const semVolta = semCaminhoDeVolta(a, deps);
  if (semVolta) {
    erros.push(semVolta);
    return false;
  }
  try {
    // o sha da release: sem ele o portão não enxerga apply feito pelo frota.yml (T10)
    const d = deps.depsDaRelease(a.sha);
    const ctx = await contextoDaRelease({
      sha: a.sha,
      politica: deps.politica,
      canais,
      deps: d,
    });
    const loja = {
      ref: a.ref,
      titulo: `${canal.nome ?? a.loja} [${a.loja}]`,
      dominios: [],
      shasServidos: [a.base],
    };
    const pront = await prontidaoDaLoja(loja, canal, {
      sha: a.sha,
      deps: d,
      requeridas: ctx.requeridas,
      funcoesDoSha: ctx.funcoesDoSha,
      verifyJwt: ctx.verifyJwt,
      canais,
      agora: deps.agora(),
      topo: ctx.topo,
    });
    const naoProntas = pront.funcoes.filter((f) => f.estado === "NAO_PRONTA");
    if (pront.problemas.length === 0 && naoProntas.length === 0) {
      // Function que FALTA na loja e que a release não mudou (DERIVA_ANTIGA com `ausente`): não impede o acordar, mas sem este aviso
      // ela nunca ganhava comando (o conserto só saía para loja NÃO pronta). Vai para o stderr, nunca para a saída: o stdout continua
      // sendo a UMA instrução que se roda pelo MCP. Os comandos são os de comandosDeConserto (só impressos, com as mesmas travas de
      // banco pronto, topo lido e canal que publica); quando nenhuma linha é comando, o texto não promete um.
      const ausentes = pront.funcoes
        .filter((f) => f.estado === "DERIVA_ANTIGA" && f.ausente === true)
        .map((f) => f.nome);
      if (ausentes.length) {
        const cmds = comandosDeConserto(loja, pront, canal, ctx.ctxConserto);
        erros.push(
          `AVISO: a loja ${a.loja} (${a.ref}) não tem as functions ${ausentes.join(", ")} publicadas. A release não as mudou, então elas não impedem o acordar. ${cmds.some((l) => l.startsWith("gh ")) ? "Para publicá-las (só impresso, nada foi executado; linha com # não é comando):" : "Nenhuma tem comando de publicar daqui; o motivo:"}`,
          ...cmds,
        );
      }
      return true;
    }
    erros.push(
      jaNoAr
        ? `NÃO PRONTA: a loja ${a.loja} (${a.ref}) JÁ está no ar servindo a ${a.sha}, e o banco dela (conferido desde a ${a.base}) não está pronto para essa release. O caminho é consertar o banco (os comandos abaixo, um passo por vez, rodando este comando de novo até sair OK) ou pôr a loja para dormir de novo com o --adormecer acima.`
        : `NÃO PRONTA: a loja ${a.loja} (${a.ref}) dormiu na release ${a.base} e não está pronta para a ${a.sha}. Nada foi impresso para o banco da caderneta; primeiro o conserto abaixo (um passo por vez), depois rode este comando de novo.`,
      ...pront.problemas.map((p) => `- ${p}`),
      ...naoProntas.map((f) => `- function ${f.nome}: ${f.motivo}`),
      ...ctx.problemas.map((p) => `- ${p.alvo}: ${p.motivo}`),
    );
    saida.push(...comandosDeConserto(loja, pront, canal, ctx.ctxConserto));
    return false;
  } catch (e) {
    erros.push(
      jaNoAr
        ? `FALHOU: a prontidão da loja ${a.loja} não foi lida (${e?.message ?? e}): a loja JÁ está no ar e nada prova que o banco dela está pronto; rode este comando de novo ou ponha a loja para dormir com o --adormecer acima`
        : `RECUSADO: a prontidão da loja ${a.loja} não foi lida (${e?.message ?? e}): sem ela a loja não acorda`,
    );
    return false;
  }
}

const USO = [
  "Uso:",
  "  node scripts/frota/estado-da-loja.mjs --ver [--loja <id>]",
  '  node scripts/frota/estado-da-loja.mjs --adormecer --loja <id> --ref <ref> --sha <40hex> --motivo "por <nome>: <texto>"',
  '  node scripts/frota/estado-da-loja.mjs --acordar --loja <id> --ref <ref> --base <40hex> --sha <40hex> --motivo "por <nome>: <texto>" [--confirmar "REABRIR <id>"] [--sem-conferir-passos "<por que>"]',
  '  node scripts/frota/estado-da-loja.mjs --encerrar --loja <id> --ref <ref> --sha <40hex> --motivo "por <nome>: <texto>" --confirmar "ENCERRAR <id>" [--de ativa|adormecida]',
  "  node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja <id> --ref <ref> --sha <o --sha da instrução> --base <a --base da instrução>",
  "  node scripts/frota/estado-da-loja.mjs --depois-de-mudar --loja <id> --ref <ref> --para adormecida|encerrada|ativa --sha <o --sha da instrução>",
].join("\n");

/**
 * As dependências reais: política e canais do disco, version.json pela rede, prontidão pelos CLIs (só se --acordar pedir).
 * `fabricarPortao` só muda em teste. A prontidão decide por fichas "a" e por apply posterior a elas: o apply feito por dentro do
 * frota.yml só aparece se o portão for montado com `frota: { sha }` (a versão que a prova vale). Sem isso a prova antiga passava
 * por fresca (FALHA ABERTA) — por isso o sha é obrigatório aqui e dependenciasReais recusa sha torto.
 */
export function dependenciasDoComando({
  fabricarPortao = dependenciasReais,
  pastaDoEstado = undefined,
  env = process.env,
  esperaDeRetentativaMs = undefined,
  dormirDeRetentativa = undefined,
} = {}) {
  const politica = lerPolitica();
  const opcoesDeRetentativa = {
    ...(esperaDeRetentativaMs === undefined
      ? {}
      : { esperaMs: esperaDeRetentativaMs }),
    ...(dormirDeRetentativa === undefined
      ? {}
      : { dormir: dormirDeRetentativa }),
  };
  return {
    politica,
    canais: lerCanais(),
    agora: () => Date.now(),
    // O andamento local do nova-loja desta loja (só o --acordar pede). `pastaDoEstado` e `env` só mudam em teste.
    lerEstadoNovaLoja: (loja) =>
      lerEstadoLocalDaLoja(loja, { pasta: pastaDoEstado, env }),
    lerReleaseEmProducao: (p) => lerReleaseEmProducao(p),
    depsDaRelease: (sha) =>
      comRetentativaNasLeiturasCli(
        fabricarPortao({ frota: { sha } }),
        opcoesDeRetentativa,
      ),
    // Só o --depois-de-mudar pede: montar o CLI da Vercel logado do dono não pode quebrar o --ver nem as instruções de SQL.
    depsDaReserva: () => {
      const executorVercel = criarExecutorVercel();
      return {
        inventariar: (p) =>
          inventariar(p, { pedirVercel: true, executorVercel }),
        api: criarVercelApi(),
      };
    },
  };
}

export async function main(argv = process.argv.slice(2), deps = undefined) {
  let r;
  try {
    r = await executar(argv, deps ?? dependenciasDoComando());
  } catch (e) {
    console.error(`RECUSADO: erro inesperado: ${e?.message ?? e}`);
    return 1;
  }
  for (const l of r.erros) console.error(l);
  for (const l of r.saida) console.log(l);
  return r.codigo;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (c) => {
      process.exitCode = c;
    },
    (e) => {
      console.error(`erro inesperado: ${e?.message ?? e}`);
      process.exitCode = 1;
    },
  );
}
