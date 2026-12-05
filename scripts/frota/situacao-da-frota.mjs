#!/usr/bin/env node
/* eslint-disable security/detect-object-injection -- as chaves vêm de mapas fechados deste arquivo e dos refs/domínios que a própria sonda devolve; nenhuma vem de quem chama. */
/* eslint-disable security/detect-non-literal-fs-filename -- o único caminho de escrita é o $GITHUB_STEP_SUMMARY que o próprio runner do GitHub entrega; não há entrada remota. */
// SITUAÇÃO DA FROTA: um quadro INFORMATIVO, de fora (como o cliente vê), de
// quais lojas estão com o front ATRÁS, EM DIA ou SEM RESPOSTA / FORA DO AR POR
// DECISÃO. Só leitura, sem segredo, sem estado: abre /version.json e "/" de
// cada endereço da lista de reserva da política (a MESMA sonda do
// conferir-frota.mjs, reaproveitada; nada duplicado) e escreve uma tabela em
// markdown no stdout e em $GITHUB_STEP_SUMMARY.
//
// NÃO É PORTÃO. Todo quadro abre com "INFORMATIVO: este quadro NÃO libera
// release; o portão de release é outro." e fecha com o que NÃO foi conferido.
// Este script não importa o portão de release e não decide nada: quem libera
// release é o fluxo próprio da frota, que confere banco, functions e o resto.
//
// COMO LÊ A FROTA: o front é UM projeto Vercel só, e `vercel promote` leva todos
// os domínios de uma vez; então o version.json de cada loja é o mesmo build, e
// o que muda de loja para loja é o estado dela. "Atrás" quer dizer: o front
// que este endereço serve tem um codeSha diferente da REFERÊNCIA.
//
// REFERÊNCIA: o `--sha` informado (40 hex, opcional) ou, sem ele, o que a loja
// IKCOUS (o canário, cadastro lojas.json "ikcous-publicada") serve. Por isso
// ele NÃO detecta frota inteira velha: se a referência é o próprio canário e
// ele estiver velho, todos aparecem "em dia". Sem `--sha` e sem canário lido,
// ninguém é dito "atrás" nem "em dia" (o quadro avisa em voz alta).
//
// FORA DE "ATRÁS" (vão para "sem resposta / fora do ar por decisão", mesmo com
// versão velha): loja adormecida (503) ou encerrada (410) pelo contrato do
// porteiro, banco da loja indisponível, manutenção (503 sem marcador),
// domínio próprio com redirecionamento 308, endereço que não respondeu e
// version.json que não foi lido.
//
// NÃO LIDOS: o topo do quadro diz "Endereços: N · lidos: x · NÃO LIDOS: k". É NÃO
// LIDO todo endereço do grupo "sem resposta" que não é decisão provada (adormecida,
// encerrada, banco fora, manutenção, 308 respondido): inclui página sem resposta
// com a versão lida. Com k > 0 sai UM `::warning::` de texto fixo. NÃO LIDO é
// INCERTEZA, nunca "em dia".
//
// PRAZO GLOBAL (PRAZO_DO_QUADRO_MS, 8 min; o workflow corta em 15): passado o
// prazo, os pedidos que faltam são recusados na hora, sem rede e sem dormir, e
// cada endereço que o prazo cortou vira "sem resposta: prazo do quadro
// esgotado" (nunca "atrás" nem "em dia"). O quadro SEMPRE sai.
//
// USO:
//   node scripts/frota/situacao-da-frota.mjs [--sha <40hex>]
//
// SAÍDA: 0 sempre que a lista de lojas foi lida (mesmo com loja atrás ou toda a
// frota sem resposta); 1 se NÃO conseguiu ler a lista de lojas (política ou
// cadastro ilegível, ou lista vazia); 2 = erro de uso (argumento ou --sha
// inválido). SÓ LEITURA, SEM DEPENDÊNCIAS (Node 20, ESM).
//
// ENV (só para teste): FROTA_URL_MODELO (padrão "https://{dominio}"),
//                      FROTA_TIMEOUT_MS (padrão 15000).

import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  TIMEOUT_DA_SONDA_MS,
  alegaForaDoAr,
  bancoIndisponivel,
  inventariar,
  lerPolitica,
  lojaForaDoAr,
  problemasDoContrato,
  refDaLojaSondada,
} from "./conferir-frota.mjs";

const require = createRequire(import.meta.url);

/** A frase que abre TODO quadro: ele só informa, não libera nada. */
export const AVISO_INFORMATIVO =
  "INFORMATIVO: este quadro NÃO libera release; o portão de release é outro.";

/**
 * O ÚNICO `::warning::` do quadro: texto FIXO, nada vindo da rede. Sai quando
 * há endereço NÃO LIDO (sem resposta ou sem version.json): é incerteza, nunca
 * "em dia".
 */
export const AVISO_NAO_LIDOS =
  "::warning::Situação da frota: há endereços NÃO LIDOS (sem resposta ou sem leitura completa). Isso é incerteza, não é 'em dia'. Veja a linha NÃO LIDOS no topo do quadro.";

/**
 * Prazo GLOBAL do quadro (8 min): o workflow corta em 15 min, e uma frota
 * inteira fora do ar levaria ~52 s por endereço por vaga (300 lojas, 6 vagas:
 * ~43 min) e não sairia quadro nenhum.
 */
export const PRAZO_DO_QUADRO_MS = 480000;

/** O estado de quem o prazo cortou: em "sem resposta" e sem `lida`, logo NÃO LIDO. */
const ESTADO_DO_PRAZO = "sem resposta: prazo do quadro esgotado";
const esperarDeVerdade = (ms) => new Promise((r) => setTimeout(r, ms));

const RE_SHA = /^[0-9a-f]{40}$/;
/** A chave da loja canário no cadastro (scripts/frota/lojas.json). */
const CHAVE_DO_CANARIO = "ikcous-publicada";

const TITULOS = Object.freeze({
  atras: "## ATRÁS",
  "em-dia": "## EM DIA",
  "sem-resposta": "## SEM RESPOSTA / FORA DO AR POR DECISÃO",
});

/** O que o quadro NÃO conferiu: a última seção de todo relatório. */
const NAO_CONFERIDO = Object.freeze([
  "O banco de cada loja: se as migrations estão aplicadas, se o projeto Supabase está de pé além do que o porteiro já respondeu.",
  "As edge functions de cada loja: se estão publicadas e na versão da release.",
  "A tela do celular do cliente: o service worker pode servir tela velha mesmo com o version.json novo.",
  "Endereços fora da lista de reserva da política: um endereço novo na Vercel só entra aqui depois de entrar na lista (o inventário completo é o `--vercel` do conferir-frota, que só roda na máquina do dono).",
  "O isolamento entre lojas (ficha, título e ref iguais nas amostras): isso é o trabalho do conferir-frota, e este quadro não o repete.",
]);

// ---------------------------------------------------------------- saneamento
// TUDO que veio da rede (version.json, cabeçalhos, mensagens de erro) é dado
// hostil: o quadro vai para o resumo do run (markdown renderizado pelo GitHub)
// e para o log (onde `::comando::` no começo de linha vira comando do runner).

/** Controles (inclui \r, \n, tab), C1 e os separadores de linha do Unicode. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: o ponto deste regex é justamente casar caracteres de controle vindos da rede.
const RE_CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
/** Os mesmos, menos a quebra de linha: o quadro inteiro tem várias linhas. */
const RE_CONTROLES_MENOS_QUEBRA =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: idem: casa controles vindos da rede.
  /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g;

/**
 * Texto livre vindo da rede -> texto inofensivo: só letras, dígitos, espaço e
 * `. _ + : = -` (sem crase, `<`, `>`, colchetes, parênteses, `!`, `/`, `@`,
 * `|`, `*`, nem aspas), sem `::` e sem `www.` (o GitHub transformaria em link),
 * com no máximo `max` caracteres.
 */
export function limparTextoDaRede(valor, max = 80) {
  const limpo = String(valor ?? "")
    .replace(RE_CONTROLES, " ")
    .replace(/[^\p{L}\p{N} ._+:=-]/gu, "")
    .replace(/:+/g, ":")
    .replace(/www\./gi, "www ")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.length > max ? `${limpo.slice(0, max)}…` : limpo;
}

/** Última barreira do quadro e das mensagens de log: sem controle (exceto \n) e sem `::`. */
const blindar = (texto) =>
  String(texto).replace(RE_CONTROLES_MENOS_QUEBRA, " ").replace(/:{2,}/g, ":");

const celula = (s) =>
  blindar(String(s ?? "").replace(RE_CONTROLES, " "))
    .replace(/\s+/g, " ")
    .trim()
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|");

const sha7 = (sha) => String(sha).slice(0, 7);
// Só o que parece versão (começa por número): "www.evil.com" e "a.b.com" casariam
// com um \w.+- solto e o GitHub os transformaria em link na coluna "Front".
const RE_VERSAO_NUMERICA = /^\d[\d.]{0,19}$/;
const RE_VERSAO_COM_SUFIXO = /^\d[\d.]{0,19}[+-][\w.+-]{1,30}$/;
const versaoExibivel = (v) =>
  RE_VERSAO_NUMERICA.test(v) || RE_VERSAO_COM_SUFIXO.test(v);

/** "1.5.260 (a158075)", "?" no que fugir do formato, ou "—" quando o version.json não foi lido. */
function descreverFront(versao) {
  if (!versao || typeof versao.codeSha !== "string") return "—";
  const v =
    typeof versao.codeVersion === "string" &&
    versao.codeVersion.length <= 40 &&
    versaoExibivel(versao.codeVersion)
      ? limparTextoDaRede(versao.codeVersion, 40)
      : "?";
  return `${v} (${RE_SHA.test(versao.codeSha) ? sha7(versao.codeSha) : "?"})`;
}

/**
 * Escolhe a régua do "atrás": o sha informado ou o que o canário serve.
 * Devolve { sha, origem: "informada"|"canario", dominio?, motivo? }; `sha` é
 * null quando não há régua (canário sem ficha lida ou sem version.json dentro do
 * contrato).
 */
export function escolherReferencia(sondas, { sha = null, refCanario = null }) {
  if (sha) return { sha, origem: "informada" };
  const canario = (sondas ?? []).find(
    (s) =>
      refCanario &&
      refDaLojaSondada(s.ficha) === refCanario &&
      s.versao &&
      problemasDoContrato(s.versao).length === 0,
  );
  if (canario) {
    return {
      sha: canario.versao.codeSha,
      origem: "canario",
      dominio: canario.dominio,
    };
  }
  return {
    sha: null,
    origem: "canario",
    motivo:
      "o canário (IKCOUS) não respondeu com a ficha dele e um version.json válido, e nenhum --sha foi informado",
  };
}

/** Primeira explicação legível de por que uma sonda não leu nada. */
function motivoSemLeitura(sonda) {
  const erros = [sonda.erroVersao, ...(sonda.errosPagina ?? [])].filter(
    Boolean,
  );
  return erros.length
    ? limparTextoDaRede(erros[0])
    : "nenhum pedido foi respondido";
}

/**
 * Põe UM endereço num dos três grupos. Pura: só lê a `sonda` (saída de
 * sondarEndereco). `esperado` é o papel declarado na política
 * ("manutencao"|"redirecionamento"|null = loja).
 *
 * Só vira "atras" ou "em-dia" quem teve o version.json lido DENTRO do contrato
 * e não está num estado de decisão (adormecida, encerrada, banco fora,
 * manutenção, 308). "Em dia" ainda exige a página de loja normal (200, caderneta
 * hit, amostras iguais): versão igual com a página quebrada não é "em dia".
 */
export function classificarSituacao(
  sonda,
  { esperado = null, referenciaSha = null, nomes = new Map() } = {},
) {
  const { ficha, versao, dominio } = sonda;
  const fora = esperado ? null : lojaForaDoAr(sonda);
  const ref = fora?.ref ?? refDaLojaSondada(ficha) ?? null;
  const nome = ref ? (nomes.get(ref) ?? ref) : null;
  // `lida`: o endereço foi observado e o estado dele está provado (loja lida, ou
  // decisão que o porteiro respondeu). Em "sem resposta", o PADRÃO é `lida:
  // false` = NÃO LIDO (ver `naoFoiLida`): estado novo nasce como incerteza.
  const linha = (grupo, estado, lida = true) => ({
    dominio,
    loja: nome ? `${nome} — ${dominio}` : dominio,
    grupo,
    estado,
    front: descreverFront(versao),
    lida,
  });
  const decisao = (estado, lida = false) => linha("sem-resposta", estado, lida);

  // O prazo global do quadro cortou a leitura deste endereço: NÃO LIDO, nunca
  // "atrás" nem "em dia", mesmo com parte do que foi lido antes do corte.
  if (sonda.cortadaPeloPrazo === true) return decisao(ESTADO_DO_PRAZO);

  // 308 = domínio próprio (declarado na política ou não): não é loja de front.
  const redirecionou =
    ficha?.status === 308 || sonda.redirecionamento?.status === 308;
  if (esperado === "redirecionamento" || redirecionou) {
    if (redirecionou)
      return decisao(
        "domínio próprio (redirecionamento 308), não é loja de front",
        true,
      );
    return decisao(
      `domínio próprio declarado, mas não respondeu 308 (${ficha ? `HTTP ${ficha.status}` : "sem resposta"})`,
    );
  }
  if (fora)
    return decisao(
      `${fora.estado} por decisão (fora do ar de propósito)`,
      true,
    );
  if (esperado === "manutencao")
    return decisao(
      `manutenção declarada (${ficha ? `HTTP ${ficha.status}` : "sem resposta"})`,
      Boolean(ficha),
    );
  if (ficha && !esperado && alegaForaDoAr(ficha))
    return decisao(
      "alega estar fora do ar, mas a resposta foge do contrato do porteiro (não confiável)",
    );
  if (ficha && !esperado && bancoIndisponivel(sonda))
    return decisao("banco da loja indisponível (503 do porteiro)", true);
  if (ficha?.status === 503)
    return decisao("manutenção (503 sem marcador de banco)", true);

  if (!ficha && !versao)
    return decisao(`sem resposta: ${motivoSemLeitura(sonda)}`);
  if (!versao)
    return decisao(
      `version.json não lido (${limparTextoDaRede(sonda.erroVersao ?? "sem leitura")}); página HTTP ${ficha?.status ?? "?"}`,
    );
  const problemas = problemasDoContrato(versao);
  if (problemas.length)
    return decisao(
      `version.json fora do contrato: ${limparTextoDaRede(problemas[0])}`,
    );
  if (!referenciaSha)
    return decisao(
      "versão lida, sem referência para comparar (ver o topo do quadro)",
      true, // lida: quem avisa é o "SEM REFERÊNCIA" do topo
    );

  if (versao.codeSha !== referenciaSha) {
    const lado = ficha ? "" : "; a página não respondeu";
    return linha(
      "atras",
      `atrás: serve ${sha7(versao.codeSha)}, a referência é ${sha7(referenciaSha)}${lado}`,
    );
  }
  if (!ficha) return decisao("versão em dia, mas a página não respondeu");
  if (ficha.estavel === false)
    return decisao(
      "versão em dia, mas as amostras da página divergem entre si",
    );
  if (ficha.status !== 200 || ficha.caderneta !== "hit")
    return decisao(
      `versão em dia, mas a página respondeu HTTP ${ficha.status} (caderneta ${limparTextoDaRede(ficha.caderneta ?? "ausente", 40)})`,
    );
  return linha("em-dia", "em dia");
}

/**
 * A linha é NÃO LIDA? É quando está no grupo "sem resposta" e NÃO é um estado
 * provado (`lida`): endereço sem resposta, version.json não lido ou fora do
 * contrato, página que não respondeu com a versão lida, domínio próprio que
 * não deu 308, resposta que alega estar fora do ar sem provar, prazo do quadro
 * esgotado. NÃO contam: loja adormecida ou encerrada por decisão, banco
 * indisponível, manutenção e 308 respondido (o porteiro respondeu e provou),
 * nem "sem referência" (o topo já avisa). O critério é o GRUPO, nunca o texto:
 * estado novo em "sem resposta" conta até alguém marcar que está provado.
 */
export const naoFoiLida = (linha) =>
  linha?.grupo === "sem-resposta" && linha?.lida !== true;

function tabela(linhas) {
  if (!linhas.length) return ["(nenhuma)", ""];
  return [
    "| Loja | Front | Estado |",
    "| --- | --- | --- |",
    ...linhas.map(
      (l) => `| ${celula(l.loja)} | ${celula(l.front)} | ${celula(l.estado)} |`,
    ),
    "",
  ];
}

function descreverReferencia(referencia) {
  if (referencia.sha && referencia.origem === "informada")
    return `Referência de "atrás": o SHA informado, \`${referencia.sha}\`.`;
  if (referencia.sha)
    return `Referência de "atrás": o que a loja IKCOUS (o canário, ${referencia.dominio}) serve agora, \`${referencia.sha}\`. Este quadro NÃO detecta frota inteira velha: se o canário estiver velho, todos aparecem "em dia". Para comparar com uma release específica, informe o \`sha\`.`;
  return `SEM REFERÊNCIA: ${referencia.motivo}. Por isso ninguém foi classificado como "atrás" nem "em dia"; informe o \`sha\` da release para comparar.`;
}

/** O quadro em markdown. Sempre abre com o rótulo e fecha com o que não foi conferido. */
export function montarQuadro({ linhas, referencia }) {
  const naoLidos = linhas.filter(naoFoiLida).length;
  const out = [AVISO_INFORMATIVO, "", "# Situação da frota", ""];
  out.push(
    `Endereços: ${linhas.length} · lidos: ${linhas.length - naoLidos} · NÃO LIDOS: ${naoLidos}`,
    "",
  );
  out.push(descreverReferencia(referencia), "");
  out.push(
    "Inventário: PARCIAL — a lista de reserva da política, sem a Vercel; NÃO é a frota inteira.",
    "",
  );
  for (const grupo of ["atras", "em-dia", "sem-resposta"]) {
    const doGrupo = linhas.filter((l) => l.grupo === grupo);
    out.push(`${TITULOS[grupo]} (${doGrupo.length})`, "");
    out.push(...tabela(doGrupo));
  }
  out.push("## O que NÃO foi conferido", "");
  for (const item of NAO_CONFERIDO) out.push(`- ${item}`);
  out.push("");
  return blindar(out.join("\n"));
}

/**
 * Lê a lista de lojas da política, sonda cada endereço e monta o quadro.
 * Lança se a lista não pôde ser lida (política sem endereços).
 * `opcoes`: sha, refCanario, nomes, e o I/O injetável da sonda (fetchImpl,
 * esperar, modelo, timeoutMs).
 */
export async function situacaoDaFrota(politica, opcoes = {}) {
  const {
    sha = null,
    refCanario = null,
    prazoMs = PRAZO_DO_QUADRO_MS,
    relogio = Date.now,
    fetchImpl = fetch,
    esperar = esperarDeVerdade,
    modelo = "https://{dominio}",
    ...restoDasOpcoes
  } = opcoes;
  if (
    !Array.isArray(politica?.enderecosEsperados) ||
    !Array.isArray(politica?.enderecosDeReserva) ||
    politica.enderecosEsperados.length + politica.enderecosDeReserva.length ===
      0
  )
    throw new Error("a lista de lojas da política está ilegível ou vazia");
  if (!(Number.isFinite(prazoMs) && prazoMs >= 0))
    throw new Error(
      "prazoMs precisa ser um número de milissegundos, 0 ou mais",
    );
  // PRAZO GLOBAL: passado o prazo, todo pedido da sonda é recusado NA HORA (sem
  // rede) e toda pausa de nova tentativa volta na hora; o endereço que tiver
  // um pedido recusado é NÃO LIDO. Assim o quadro sempre sai, e nunca com um
  // endereço meio lido dito "atrás" ou "em dia". A comparação falha para o lado
  // seguro: relógio que devolve NaN conta como prazo esgotado.
  const inicio = relogio();
  const esgotado = () => !(relogio() - inicio < prazoMs);
  const recusadas = [];
  const fetchComPrazo = (url, init) => {
    if (esgotado()) {
      recusadas.push(String(url));
      return Promise.reject(
        Object.assign(new Error("prazo do quadro esgotado"), {
          name: "PrazoDoQuadroEsgotado",
        }),
      );
    }
    return fetchImpl(url, init);
  };
  const esperarComPrazo = (ms) =>
    esgotado() ? Promise.resolve() : esperar(ms);
  const inventario = await inventariar(politica, {
    ...restoDasOpcoes,
    modelo,
    fetchImpl: fetchComPrazo,
    esperar: esperarComPrazo,
    pedirVercel: false,
  });
  // Os URLs dos pedidos de um endereço começam pelo prefixo do modelo + "/".
  const cortadoPeloPrazo = (dominio) => {
    const prefixo = `${modelo.replaceAll("{dominio}", dominio).replace(/\/+$/, "")}/`;
    return recusadas.some((url) => url.startsWith(prefixo));
  };
  const sondas = inventario.sondas.map((sonda) =>
    cortadoPeloPrazo(sonda.dominio)
      ? { ...sonda, cortadaPeloPrazo: true }
      : sonda,
  );
  const esperados = new Map(
    politica.enderecosEsperados.map((e) => [e.dominio, e.estado]),
  );
  const nomes = new Map(
    (politica.lojasQueNuncaDormem ?? []).map((l) => [l.ref, l.nome]),
  );
  // Sonda cortada pelo prazo é leitura pela metade: nunca vira régua.
  const referencia = escolherReferencia(
    sondas.filter((s) => !s.cortadaPeloPrazo),
    { sha, refCanario },
  );
  const linhas = sondas.map((sonda) =>
    classificarSituacao(sonda, {
      esperado: esperados.get(sonda.dominio) ?? null,
      referenciaSha: referencia.sha,
      nomes,
    }),
  );
  return {
    linhas,
    referencia,
    inventario: { origem: inventario.origem, dominios: inventario.dominios },
    naoLidos: linhas.filter(naoFoiLida).length,
    quadro: montarQuadro({ linhas, referencia }),
  };
}

function lerArgumentos(argv) {
  const args = { sha: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sha") {
      const valor = argv[++i];
      if (!valor || valor.startsWith("--"))
        throw new Error("--sha exige um valor");
      args.sha = valor.toLowerCase();
    } else throw new Error(`argumento desconhecido: ${limparTextoDaRede(a)}`);
  }
  if (args.sha !== null && !RE_SHA.test(args.sha))
    throw new Error("--sha precisa ter 40 caracteres hexadecimais");
  return args;
}

const USO = "Uso: node scripts/frota/situacao-da-frota.mjs [--sha <40hex>]";

/** Ref do canário (IKCOUS) no cadastro de lojas; lança se o cadastro estiver ilegível. */
function lerRefDoCanario() {
  const { carregarLojas, lojaDoProjeto } = require("./lojas.cjs");
  const l = lojaDoProjeto(CHAVE_DO_CANARIO, carregarLojas());
  if (!l?.ref)
    throw new Error(`a loja ${CHAVE_DO_CANARIO} não está no cadastro`);
  return l.ref;
}

// `deps` ({ fetchImpl, esperar, lerPolitica, refCanario, prazoMs, relogio }) existe só para teste.
export async function main(
  argv = process.argv.slice(2),
  env = process.env,
  deps = {},
) {
  let args;
  try {
    args = lerArgumentos(argv);
  } catch (e) {
    console.error(`${limparTextoDaRede(e.message, 200)}\n${USO}`);
    return 2;
  }
  let politica;
  let refCanario;
  try {
    politica = (deps.lerPolitica ?? lerPolitica)();
    refCanario = deps.refCanario ?? lerRefDoCanario();
  } catch (e) {
    console.error(
      `não consegui ler a lista de lojas: ${limparTextoDaRede(e.message, 200)}`,
    );
    return 1;
  }
  let resultado;
  try {
    resultado = await situacaoDaFrota(politica, {
      sha: args.sha,
      refCanario,
      modelo: env.FROTA_URL_MODELO || "https://{dominio}",
      timeoutMs:
        Number(env.FROTA_TIMEOUT_MS) > 0
          ? Number(env.FROTA_TIMEOUT_MS)
          : TIMEOUT_DA_SONDA_MS,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.esperar ? { esperar: deps.esperar } : {}),
      ...(deps.prazoMs !== undefined ? { prazoMs: deps.prazoMs } : {}),
      ...(deps.relogio ? { relogio: deps.relogio } : {}),
    });
  } catch (e) {
    console.error(
      `não consegui ler a lista de lojas: ${limparTextoDaRede(e.message, 200)}`,
    );
    return 1;
  }
  console.log(resultado.quadro);
  // Texto FIXO (nada da rede): o runner mostra UM aviso no topo do run.
  if (resultado.naoLidos > 0) console.log(AVISO_NAO_LIDOS);
  if (env.GITHUB_STEP_SUMMARY) {
    try {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `${resultado.quadro}\n`);
    } catch (e) {
      // O quadro já saiu no stdout: o resumo do run não pode derrubar a leitura.
      console.error(
        `não consegui gravar o resumo do run: ${limparTextoDaRede(e.message, 200)}`,
      );
    }
  }
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (codigo) => {
      process.exitCode = codigo;
    },
    (e) => {
      console.error(`erro inesperado: ${limparTextoDaRede(e.message, 200)}`);
      process.exitCode = 2;
    },
  );
}
