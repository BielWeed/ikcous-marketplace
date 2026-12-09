#!/usr/bin/env node
/**
 * endereco-com-nome.mjs: troca o endereço neutro de uma loja EM BRANCO
 * (<slug>.vercel.app) pelo endereço com o nome da lojista (<nome>.vercel.app),
 * depois da venda e ANTES da entrega. O slug interno da loja não muda.
 *
 *   node scripts/frota/endereco-com-nome.mjs --loja <slug> --nome <nome>
 *   node scripts/frota/endereco-com-nome.mjs --loja <slug> --nome <nome> \
 *        --caderneta <atestado> --aplicar
 *
 * O padrão é o ENSAIO: lê só arquivos deste computador; nenhuma rede. Ele
 * imprime um SELECT para o banco da caderneta (o de IKCOUS_FROTA_URL, que só o
 * MCP da sessão lê); o que ele devolve é o <atestado>. O `--aplicar` não toca
 * em nada sem ele: a caderneta tem de ter a porta public.frota_trocar_dominio e
 * a loja tem de estar lá, ATIVA (adormecida, o porteiro responde 503 e a troca
 * nunca termina). Sem essa conferência o SQL final falharia com o endereço novo
 * já no projeto da Vercel, o que para a publicação de toda a frota.
 *
 * Com `--aplicar`, na ordem: confere a loja (sem conta, em manutenção, não
 * entregue) e o login; reserva o nome no projeto da Vercel (nome de outro =
 * NÃO, e nada mais muda); grava a ficha (e a reserva de entrega) numa
 * transação; passa o login para o endereço novo; e pergunta ao porteiro. A
 * caderneta fica no banco de IKCOUS_FROTA_URL, que este comando não escreve:
 * ele imprime o SQL, a sessão roda, e o comando se REPETE. Só com o porteiro
 * servindo a
 * loja no endereço novo ele atualiza canais-de-backend.json e politica.json
 * (que precisam de PR). Enquanto a troca não termina e o PR não entra, a
 * publicação da frota para (o endereço novo está no projeto sem cadastro).
 *
 * Na gestão, a base passa a atender pelo nome novo ao rodar lá o
 * `ligar-base.mjs --loja <slug>` (o slug não muda; o nome vem da reserva).
 *
 * Só serve ANTES da entrega: depois dela há conta, app instalado e links
 * compartilhados no endereço neutro, e este comando recusa.
 *
 * DESFAZER (à mão, só antes da entrega): rode public.frota_trocar_dominio com
 * de/para invertidos (o endereço neutro já fica como 'antigo' para a loja);
 * volte store_config.dominio_publico, o site_url/lista do Auth e o slug da
 * reserva de entrega; reverta os dois arquivos; tire o endereço novo do projeto
 * na Vercel.
 *
 * Saída: SIM (0), NÃO (1) ou INCERTO (2: ensaio, algo ficou pela metade ou não
 * deu para ler).
 */
/* eslint-disable security/detect-non-literal-fs-filename -- os caminhos são os três arquivos de cadastro do repositório (nomes fixos) e a pasta do estado local (exigirPastaSegura), com o slug já validado, sem separadores. */
/* eslint-disable security/detect-object-injection -- as chaves são o slug e o ref já validados por formato, sobre JSON do próprio repositório. */
import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { criarAcessoOAuth } from "./acesso-oauth.mjs";
import { criarCofreDpapi, exigirPastaSegura } from "./cofre-local.mjs";
import {
  CODIGOS_DE_ENDERECO_ALHEIO,
  ErroDoComando,
  LOJAS_LEGADAS,
  LOJAS_PROTEGIDAS,
  REFS_PROTEGIDOS,
  alvoNaVercel,
  argsDaReserva,
  codigoDaVercel,
  criarEstadoEmArquivo,
  jsonDaCli,
  lerEnderecoNoProjeto,
  pastaPadraoDoEstado,
  rodarVercelPeloCli,
  statusDaRecusaEmTexto,
} from "./nova-loja.mjs";
import {
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  criarClienteGestao,
} from "./supabase-gestao.mjs";

const require = createRequire(import.meta.url);
const { CAMINHO_LOJAS, RE_REF } = require("./lojas.cjs");
const { carregarOrgCentral } = require("./org-central.cjs");
const {
  Parada,
  classificarSiteUrl,
  conferirPatch,
  padraoDaLista,
  siteUrlDe,
} = require("../publicacao/login-da-loja-regras.cjs");

const SIM = "SIM";
const NAO = "NÃO";
const INCERTO = "INCERTO";
const PRAZO_PADRAO_MS = 60_000;
const PRAZO_DO_PORTEIRO_MS = 20_000;
const USO =
  "Uso: node scripts/frota/endereco-com-nome.mjs --loja <slug> --nome <nome> [--caderneta <atestado> --aplicar]";
/** Os alvos legados que não podem depender de o lojas.json estar inteiro. */
const REFS_LEGADOS = Object.freeze([
  "dekxabvqdsuukijblazl",
  "lofznuxcvezrhxsgjqyg",
]);
/** A regra da ficha da gestão (public/lib-ficha.js) mais a do ligar-base: o
 * nome tem de servir aos dois, senão o botão não entrega a loja. */
const NOMES_RESERVADOS = Object.freeze([
  "ikcous",
  "ikcous-publicada",
  "savy",
  "loja",
  "lojas",
  "sandbox",
  "admin",
  "www",
  "api",
  "app",
  "gestao",
  "painel",
  "org-ikcous-lojas",
]);
// eslint-disable-next-line security/detect-unsafe-regex -- o tamanho é conferido antes (até 24) e os grupos começam por hífen, sem ambiguidade.
const RE_NOME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const nomeNoFormato = (v) =>
  typeof v === "string" && v.length >= 2 && v.length <= 24 && RE_NOME.test(v);
const hostDe = (nome) => `${nome}.vercel.app`;

class ErroDoEndereco extends Error {
  /** @param {string} mensagem texto SEM chave nem corpo de resposta */
  constructor(mensagem, veredito = NAO) {
    super(mensagem);
    this.name = "ErroDoEndereco";
    this.veredito = veredito;
  }
}

// ─── o pedido ───────────────────────────────────────────────────────────────

export function lerArgumentos(argv) {
  const errado = (motivo) => new Error(`${motivo}\n${USO}`);
  const pedido = { aplicar: false };
  const resto = [...argv];
  while (resto.length > 0) {
    const nome = resto.shift();
    if (nome === "--aplicar") pedido.aplicar = true;
    else if (nome === "--loja") pedido.loja = resto.shift();
    else if (nome === "--nome") pedido.nome = resto.shift();
    else if (nome === "--caderneta") pedido.caderneta = resto.shift();
    // o texto não volta para a tela: pode ser uma chave colada no lugar errado
    else throw errado("há um argumento que não conheço (não impresso).");
  }
  if (!pedido.loja) throw errado("falta --loja (o slug da loja preparada).");
  if (!pedido.nome) throw errado("falta --nome (o nome da loja da lojista).");
  return pedido;
}

const nomeProibido = (nome) =>
  NOMES_RESERVADOS.includes(nome) || /ikcous|savy/.test(nome);

function sugestoes(nome) {
  return [`${nome}-loja`, `loja-${nome}`, `${nome}2`]
    .filter((s) => nomeNoFormato(s) && !nomeProibido(s))
    .join(", ");
}

const comSugestao = (nome) => {
  const s = sugestoes(nome);
  return s ? ` Sugestões para conferir: ${s}.` : "";
};

function exigirPedido({ loja, nome }) {
  if (!nomeNoFormato(loja)) {
    throw new ErroDoEndereco("falta --loja (o slug da loja preparada).");
  }
  if (!nomeNoFormato(nome)) {
    throw new ErroDoEndereco(
      "o --nome tem de ter de 2 a 24 letras minúsculas, números e hífens simples, começando por letra (sem acento, ponto ou espaço). Nada foi feito.",
    );
  }
  if (nomeProibido(nome)) {
    throw new ErroDoEndereco(`o nome ${nome} é reservado. Nada foi feito.`);
  }
  if (nome === loja) {
    throw new ErroDoEndereco(
      "o --nome é o próprio endereço neutro da loja: não há o que trocar.",
    );
  }
}

// ─── antes de qualquer rede ─────────────────────────────────────────────────

const recusaDeLojaQueExiste = (slug) =>
  new ErroDoEndereco(
    `a loja ${slug} (ou o projeto dela) é de uma loja que já existe: o endereço só se troca em loja nova. Nada foi feito.`,
  );

function lerCadastro(arquivos) {
  try {
    const textos = {
      canais: arquivos.ler("canais-de-backend.json"),
      politica: arquivos.ler("politica.json"),
    };
    const lojas = JSON.parse(arquivos.ler("lojas.json"))?.lojas;
    const canais = JSON.parse(textos.canais)?.canais;
    const politica = JSON.parse(textos.politica);
    const ok =
      [lojas, canais, politica].every(
        (x) => x !== null && typeof x === "object",
      ) &&
      LOJAS_PROTEGIDAS.every((n) => RE_REF.test(String(lojas[n]?.ref))) &&
      Array.isArray(politica.enderecosEsperados) &&
      Array.isArray(politica.enderecosDeReserva);
    if (!ok) throw new Error("forma");
    return { lojas, canais, politica, textos };
  } catch {
    throw new ErroDoEndereco(
      "não consegui ler lojas.json (com a IKCOUS e a Savy), canais-de-backend.json e politica.json de scripts/frota; nada foi feito.",
      INCERTO,
    );
  }
}

/** { feito }: o cadastro deste checkout já registra o endereço novo? */
function conferirCadastro(cadastro, { loja, ref, nome }) {
  const { lojas, canais, politica } = cadastro;
  for (const [n, l] of Object.entries(lojas)) {
    const protegida =
      LOJAS_PROTEGIDAS.includes(n) ||
      LOJAS_LEGADAS.includes(n) ||
      l?.classe === "legado";
    if (protegida && (l?.ref === ref || l?.refDasFunctions === ref)) {
      throw recusaDeLojaQueExiste(loja);
    }
  }
  const neutro = hostDe(loja);
  const novo = hostDe(nome);
  const registrado = canais[ref]?.enderecoDeReserva;
  const reservas = politica.enderecosDeReserva;
  if (
    lojas[loja]?.ref !== ref ||
    (registrado !== neutro && registrado !== novo) ||
    (!reservas.includes(neutro) && !reservas.includes(novo))
  ) {
    throw new ErroDoEndereco(
      `o cadastro deste checkout não tem a loja ${loja} com o projeto ${ref} no endereço ${neutro} (lojas.json, canais-de-backend.json, politica.json): junte antes o PR do cadastro, ou ela já foi trocada para outro nome. Nada foi feito.`,
    );
  }
  const feito = registrado === novo;
  const ocupado =
    Object.hasOwn(lojas, nome) ||
    Object.entries(canais).some(
      ([r, c]) => r !== ref && c?.enderecoDeReserva === novo,
    ) ||
    politica.enderecosEsperados.some(
      (x) => x?.dominio === novo || x?.para === novo,
    ) ||
    (!feito && reservas.includes(novo));
  if (ocupado) {
    throw new ErroDoEndereco(
      `o endereço ${novo} já é de outra loja no cadastro.${comSugestao(nome)} Nada foi feito.`,
    );
  }
  return { feito };
}

// ─── o SQL ──────────────────────────────────────────────────────────────────

function exigirFormatos({ ref, slug, nome }) {
  if (!RE_REF.test(String(ref)) || !nomeNoFormato(slug) || !nomeNoFormato(nome))
    throw new ErroDoEndereco("valor fora do formato para montar o SQL.");
}

/** UMA transação no banco da loja. A reserva de entrega vem primeiro: o UPDATE
 * trava a linha, e a gestão (que reserva a entrega nessa linha) espera ou já
 * ganhou — nos dois casos a conferência vê o estado final. */
export function sqlDaLojaNova({ ref, slug, nome }) {
  exigirFormatos({ ref, slug, nome });
  return `BEGIN;
SET LOCAL ROLE postgres;
SET LOCAL lock_timeout = '10s';
DO $troca$
DECLARE v_n integer;
BEGIN
  IF to_regclass('public.ikcous_reserva_entrega') IS NOT NULL THEN
    UPDATE public.ikcous_reserva_entrega SET slug = '${nome}'
     WHERE ref = '${ref}' AND slug IN ('${slug}', '${nome}') AND pedido_id IS NULL
       AND NOT pronta AND (lease_ate IS NULL OR lease_ate <= now());
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = 'IKN03', MESSAGE = 'a reserva de entrega mudou ou a entrega comecou';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users) THEN
    RAISE EXCEPTION USING ERRCODE = 'IKN01', MESSAGE = 'a loja ja tem conta';
  END IF;
  UPDATE public.store_config SET dominio_publico = '${hostDe(nome)}'
   WHERE id = 1 AND manutencao IS TRUE AND dominio_publico IN ('${hostDe(slug)}', '${hostDe(nome)}');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'IKN02', MESSAGE = 'a ficha nao esta em manutencao no endereco esperado';
  END IF;
END
$troca$;
SELECT true AS gravado;
COMMIT;`;
}

/** O SELECT (só leitura) para o banco da caderneta: UMA linha, uma coluna, no
 * formato <porta>:<estado>:<ref>:<dominio>, mesmo quando a loja não está lá. */
export function sqlConferirCaderneta({ slug }) {
  if (!nomeNoFormato(slug)) {
    throw new ErroDoEndereco("valor fora do formato para montar o SQL.");
  }
  return `SELECT concat_ws(':',
  CASE WHEN to_regprocedure('public.frota_trocar_dominio(text, text, text, text, text, timestamptz)') IS NULL
       THEN 'sem-troca' ELSE 'com-troca' END,
  CASE WHEN fl.id IS NULL THEN 'sem-loja' WHEN NOT fl.ativa THEN 'desligada' ELSE fl.estado END,
  coalesce(fl.project_ref, '-'),
  coalesce(fl.dominio_publico, '-')
) AS atestado
FROM (SELECT 1) AS um
LEFT JOIN public.frota_lojas fl ON fl.id = '${slug}';`;
}

const RE_ATESTADO =
  /^(com-troca|sem-troca):(ativa|adormecida|encerrada|desligada|sem-loja):([a-z]{20}|-):([a-z0-9.-]{1,253})$/;

const COMO_ATESTAR = (slug) =>
  `Rode este SELECT (só leitura) no banco da caderneta, o banco de IKCOUS_FROTA_URL, pelo MCP do Supabase, e repita com --caderneta <o atestado que ele mostrar>:\n${sqlConferirCaderneta({ slug })}`;

/** Antes de tocar em QUALQUER coisa: o SQL final da caderneta tem de poder
 * funcionar. O atestado não é a prova final (o porteiro, no fim, é). */
function exigirCaderneta(d, { loja, nome, ref }, atestado) {
  const m = RE_ATESTADO.exec(String(atestado ?? ""));
  if (!m) {
    d.out(COMO_ATESTAR(loja));
    throw new ErroDoEndereco(
      "falta o --caderneta com o atestado do SELECT acima (a caderneta só o MCP da sessão lê). Nada foi feito.",
      INCERTO,
    );
  }
  const [, porta, estado, refLa, dominio] = m;
  const nao = (motivo) => new ErroDoEndereco(`${motivo} Nada foi feito.`);
  if (porta !== "com-troca") {
    throw nao(
      "a caderneta (banco de IKCOUS_FROTA_URL) não tem a função public.frota_trocar_dominio: aplique lá a migration 20261570000000 (prova 194b antes, 194a depois) e confira de novo.",
    );
  }
  if (estado === "sem-loja") {
    throw nao(`a loja ${loja} não está na caderneta (frota_lojas).`);
  }
  if (refLa !== ref) {
    throw nao(
      `a caderneta mostra a loja ${loja} com o ref ${refLa}, e o estado local tem o ref ${ref}: não é a mesma loja.`,
    );
  }
  if (estado !== "ativa") {
    throw nao(
      `a caderneta mostra a loja ${loja} ${estado}: fora do ar, o porteiro não a serve e a troca nunca terminaria. Acorde-a antes (node scripts/frota/estado-da-loja.mjs --acordar).`,
    );
  }
  if (dominio !== hostDe(loja) && dominio !== hostDe(nome)) {
    throw nao(
      `a caderneta mostra a loja ${loja} no endereço ${dominio}, não em ${hostDe(loja)} (nem em ${hostDe(nome)}).`,
    );
  }
}

/** Para a sessão rodar no banco da caderneta (IKCOUS_FROTA_URL), pelo MCP.
 * Usa a porta de troca da migration 20261570000000. Se ela não existir, ou o
 * nome for o endereço de outra loja, a transação inteira volta atrás. */
export function sqlDaCadernetaNova({ ref, slug, nome }) {
  exigirFormatos({ ref, slug, nome });
  return `BEGIN;
INSERT INTO public.frota_enderecos_que_encaminham (host, loja_id, motivo)
  VALUES ('${hostDe(nome)}', '${slug}', 'novo-em-preparo')
  ON CONFLICT (host) DO NOTHING;
SELECT * FROM public.frota_trocar_dominio(
  p_id => '${slug}',
  p_ref => '${ref}',
  p_de => '${hostDe(slug)}',
  p_para => '${hostDe(nome)}',
  p_motivo => 'endereco com o nome da loja, antes da entrega',
  p_valido_ate => clock_timestamp() + interval '30 minutes'
);
COMMIT;`;
}

const SQL_LOJA = `SELECT
  (row_security_active('auth.users')
    OR row_security_active('public.dono_da_loja')
    OR row_security_active('public.store_config')) AS leitura_filtrada,
  (SELECT count(*) FROM auth.users)::int AS contas,
  (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
  (SELECT manutencao FROM public.store_config WHERE id = 1) AS manutencao,
  (SELECT dominio_publico FROM public.store_config WHERE id = 1) AS dominio,
  (to_regclass('public.ikcous_reserva_entrega') IS NOT NULL) AS tem_reserva;`;

// o e-mail da reserva nunca é lido: só se há pedido
const SQL_RESERVA = `SELECT
  row_security_active('public.ikcous_reserva_entrega') AS leitura_filtrada,
  ref, slug,
  (pedido_id IS NOT NULL) AS em_entrega,
  pronta,
  (lease_ate IS NOT NULL AND lease_ate > now()) AS em_execucao
FROM public.ikcous_reserva_entrega;`;

// ─── a loja (banco) ─────────────────────────────────────────────────────────

async function lerLoja(gestao, ref) {
  const naoProva = (o_que) =>
    new ErroDoEndereco(
      `não deu para provar que a loja está em branco (${o_que}); nada mais foi gravado.`,
      INCERTO,
    );
  const linhas = await gestao.consultarBanco(ref, SQL_LOJA);
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  const contagem = (n) => Number.isSafeInteger(n) && n >= 0;
  if (
    l?.leitura_filtrada !== false ||
    !contagem(l.contas) ||
    !contagem(l.donos) ||
    typeof l.tem_reserva !== "boolean"
  ) {
    throw naoProva("a leitura veio filtrada ou fora do formato");
  }
  let reserva = null;
  if (l.tem_reserva) {
    const r = await gestao.consultarBanco(ref, SQL_RESERVA);
    if (
      !Array.isArray(r) ||
      r.length !== 1 ||
      r[0]?.leitura_filtrada !== false
    ) {
      throw naoProva(
        "a tabela da reserva de entrega existe sem exatamente uma linha legível",
      );
    }
    reserva = r[0];
  }
  return { ...l, reserva };
}

function exigirNaoEntregue(l, { ref, loja, nome }) {
  const nao = (o_que) =>
    new ErroDoEndereco(
      `${o_que}: o endereço só se troca em loja em branco e ainda não entregue. Nada foi feito.`,
    );
  if (l.contas > 0 || l.donos > 0) {
    throw nao(`a loja já tem ${l.contas} conta(s) e ${l.donos} dona(s)`);
  }
  if (l.manutencao !== true) throw nao("a loja não está em manutenção");
  if (l.dominio !== hostDe(loja) && l.dominio !== hostDe(nome)) {
    throw nao(
      `a ficha deste projeto não está em ${hostDe(loja)} (nem em ${hostDe(nome)})`,
    );
  }
  const r = l.reserva;
  if (r === null) return;
  if (r.ref !== ref || (r.slug !== loja && r.slug !== nome)) {
    throw nao(
      "a reserva de entrega desta base é de outra loja ou de outro nome",
    );
  }
  if (r.pronta !== false || r.em_entrega !== false || r.em_execucao !== false) {
    throw nao("a entrega desta loja já começou ou terminou");
  }
}

const RECUSAS_DO_BANCO = Object.freeze({
  IKN01: "a loja ganhou uma conta",
  IKN02: "a ficha saiu da manutenção ou mudou de endereço",
  IKN03: "a entrega desta loja começou (ou a reserva mudou)",
});

async function gravarNaLoja(gestao, pedido, antes, andamento) {
  const { ref, loja, nome } = pedido;
  const feita = (l) =>
    l.dominio === hostDe(nome) &&
    (l.reserva === null || l.reserva.slug === nome);
  if (feita(antes)) return;
  andamento.escreveu = true;
  try {
    await gestao.consultarBanco(ref, sqlDaLojaNova({ ref, slug: loja, nome }));
  } catch (e) {
    const motivo = Object.hasOwn(RECUSAS_DO_BANCO, String(e?.sqlstate))
      ? RECUSAS_DO_BANCO[e.sqlstate]
      : null;
    if (motivo) {
      throw new ErroDoEndereco(
        `o banco recusou a troca: ${motivo}. A transação voltou atrás: ficha, reserva e login ficaram como estavam.`,
      );
    }
    // sem resposta ou erro sem nome: a releitura abaixo diz se gravou
  }
  const depois = await lerLoja(gestao, ref);
  if (!feita(depois)) {
    throw new ErroDoEndereco(
      "a gravação da ficha não se confirmou na releitura. Repita o mesmo comando.",
      INCERTO,
    );
  }
}

// ─── o login ────────────────────────────────────────────────────────────────

const apontaPara = (entrada, host) => {
  try {
    return new URL(entrada.trim().replace(/\*+/g, "x")).hostname === host;
  } catch {
    return entrada.includes(host);
  }
};

/** O PATCH que leva o login para o endereço novo, ou null se já está. O neutro
 * SAI da lista: um endereço largado não pode continuar recebendo a volta de um
 * login. */
function patchDoLogin(config, { loja, nome }) {
  const neutro = hostDe(loja);
  const novo = hostDe(nome);
  const lista = config?.uri_allow_list;
  if (
    classificarSiteUrl(config?.site_url, neutro) !== "certo" &&
    classificarSiteUrl(config?.site_url, novo) !== "certo"
  ) {
    throw new ErroDoEndereco(
      `o login da loja (site_url) não aponta para ${neutro} nem para ${novo}: rode o passo login do nova-loja antes, ou confira à mão. Nada mais foi gravado.`,
    );
  }
  if (lista !== null && lista !== undefined && typeof lista !== "string") {
    throw new ErroDoEndereco(
      "a lista de endereços do login veio fora do formato.",
    );
  }
  const entradas = String(lista ?? "")
    .split(",")
    .filter((e) => e !== "");
  const sobra = entradas.filter((e) => !apontaPara(e, neutro));
  const padrao = padraoDaLista(novo);
  const nova = sobra.includes(padrao) ? sobra : [...sobra, padrao];
  const patch = {};
  if (classificarSiteUrl(config.site_url, novo) !== "certo") {
    patch.site_url = siteUrlDe(novo);
  }
  if (nova.join(",") !== entradas.join(",")) {
    patch.uri_allow_list = nova.join(",");
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

async function acertarLogin(gestao, pedido, config, andamento) {
  const patch = patchDoLogin(config, pedido);
  if (!patch) return;
  andamento.escreveu = true;
  try {
    await gestao.pedir("configAuth", {
      ref: pedido.ref,
      metodo: "PATCH",
      corpo: conferirPatch(patch),
    });
  } catch (e) {
    if (e?.codigo !== ESTADO_DESCONHECIDO) throw e;
  }
  const depois = await gestao.pedir("configAuth", { ref: pedido.ref });
  if (patchDoLogin(depois, pedido) !== null) {
    throw new ErroDoEndereco(
      "a troca do login não se confirmou na releitura. Repita o mesmo comando.",
      INCERTO,
    );
  }
}

// ─── a Vercel ───────────────────────────────────────────────────────────────

/** O endereço novo no projeto, posto POR ESTE COMANDO. Mesmo critério do passo
 * endereco do nova-loja: só a reserva que voltou aceita é "nossa". */
async function garantirEndereco(d, pedido, politica, feito, andamento) {
  const { loja, ref, nome } = pedido;
  const alvoDe = (n) => {
    const { alvo, r } = alvoNaVercel({ politica: () => politica }, n);
    if (r) throw new ErroDoEndereco(r.mensagem);
    return alvo;
  };
  const ler = async (alvo) => {
    const l = await lerEnderecoNoProjeto(d, alvo);
    if (l.ilegivel) {
      throw new ErroDoEndereco(
        `${l.ilegivel}: sem ler o projeto não sigo. Repita o mesmo comando.`,
        INCERTO,
      );
    }
    return l;
  };
  const alvo = alvoDe(nome);
  const registro = await d.registro.ler(loja);
  const nosso = registro?.nome === nome && registro?.ref === ref;
  if (registro && registro.nome !== nome && nomeNoFormato(registro.nome)) {
    if ((await ler(alvoDe(registro.nome))).noProjeto) {
      throw new ErroDoEndereco(
        `este comando já pôs ${hostDe(registro.nome)} no projeto para esta loja: termine com --nome ${registro.nome}, ou tire esse endereço em Settings > Domains e repita. Nada foi feito.`,
      );
    }
  }
  const antes = await ler(alvo);
  const verificar = (l) => {
    if (!l.verificado) {
      throw new ErroDoEndereco(
        `${alvo.host} está no projeto, mas a Vercel ainda não o verificou. Repita em um minuto.`,
        INCERTO,
      );
    }
  };
  if (antes.noProjeto) {
    if (!feito && !(nosso && registro.reservadoEm)) {
      throw new ErroDoEndereco(
        nosso
          ? `o pedido de ${alvo.host} saiu daqui sem resposta aceita e ele está no projeto: confira no registro Activity da Vercel quem o adicionou; se foi você, tire-o em Settings > Domains e repita. Nada foi gravado.`
          : `${alvo.host} já está no projeto e não foi este comando, neste computador, que o pôs (é de outra loja, ou foi posto à mão).${comSugestao(nome)} Nada foi gravado.`,
        nosso ? INCERTO : NAO,
      );
    }
    andamento.alias = alvo.host;
    verificar(antes);
    return;
  }

  const pedidoEm = new Date(d.agora()).toISOString();
  // registrado ANTES de o pedido sair: não gravou = nada sai
  await d.registro.gravar(loja, { nome, ref, pedidoEm });
  andamento.escreveu = true;
  let resposta = null;
  try {
    resposta = await d.vercel(argsDaReserva(alvo));
  } catch {
    // o pedido pode ter saído: quem diz é a releitura
  }
  const j = resposta?.codigo === 0 ? jsonDaCli(resposta.saida) : undefined;
  const aceita = j?.name === alvo.host && j?.projectId === alvo.id;
  if (aceita) {
    andamento.alias = alvo.host;
    await d.registro.gravar(loja, {
      nome,
      ref,
      pedidoEm,
      reservadoEm: new Date(d.agora()).toISOString(),
    });
  }
  const depois = await ler(alvo);
  if (depois.noProjeto) {
    if (!aceita) {
      throw new ErroDoEndereco(
        `${alvo.host} está no projeto, mas a resposta da reserva não veio aceita: confira no registro Activity da Vercel quem o adicionou. Nada foi gravado na loja.`,
        INCERTO,
      );
    }
    verificar(depois);
    return;
  }
  const codigo =
    resposta && resposta.codigo !== 0 ? codigoDaVercel(resposta) : null;
  const status = resposta ? statusDaRecusaEmTexto(resposta) : null;
  if (CODIGOS_DE_ENDERECO_ALHEIO.has(codigo) || status === 409) {
    throw new ErroDoEndereco(
      `a Vercel recusou ${alvo.host}: o nome já é de outro projeto ou conta (ou não é permitido).${comSugestao(nome)} Nada mudou na loja.`,
    );
  }
  if (codigo !== null || status !== null) {
    throw new ErroDoEndereco(
      `a Vercel recusou reservar ${alvo.host}; a releitura confirma que nada ficou no projeto.`,
    );
  }
  throw new ErroDoEndereco(
    `a resposta da reserva de ${alvo.host} não diz o que houve e ele não está no projeto. Repita o mesmo comando.`,
    INCERTO,
  );
}

// ─── o porteiro e o cadastro do repositório ─────────────────────────────────

async function porteiroServe(d, host, ref) {
  const prazo = new AbortController();
  const relogio = setTimeout(() => prazo.abort(), PRAZO_DO_PORTEIRO_MS);
  try {
    const r = await d.fetch(`https://${host}/identidade.json`, {
      redirect: "manual",
      signal: prazo.signal,
    });
    if (r.status !== 200 || r.headers.get("x-ikcous-caderneta") !== "hit") {
      await r.body?.cancel();
      return false;
    }
    const j = await r.json();
    return (
      j?.host === host &&
      j?.conexao?.supabaseUrl === `https://${ref}.supabase.co`
    );
  } catch {
    return false;
  } finally {
    clearTimeout(relogio);
  }
}

/** Os dois textos com o endereço novo; o resto byte a byte igual. Confere o
 * resultado como JSON antes de devolver. */
export function cadastroComNome({ canais, politica, neutro, novo }) {
  const eol = politica.includes("\r\n") ? "\r\n" : "\n";
  const novosCanais = canais.replace(
    `"enderecoDeReserva": "${neutro}"`,
    `"enderecoDeReserva": "${novo}"`,
  );
  // a regex exige o "[": o _comentario repete a chave, com um texto
  const lista = (texto, re) => {
    const m = re.exec(texto);
    const abre = m ? m.index + m[0].length - 1 : -1;
    // as duas listas só têm textos e objetos rasos: o 1º "]" as fecha
    const fecha = abre < 0 ? -1 : texto.indexOf("]", abre);
    if (fecha < 0) throw new ErroDoEndereco("não achei a lista na política.");
    return { abre, fecha };
  };
  const r = lista(politica, /"enderecosDeReserva"\s*:\s*\[/);
  let nova =
    politica.slice(0, r.abre) +
    politica.slice(r.abre, r.fecha).replace(`"${neutro}"`, `"${novo}"`) +
    politica.slice(r.fecha);
  const antes = JSON.parse(politica);
  if (!antes.enderecosEsperados.some((x) => x.dominio === neutro)) {
    const e = lista(nova, /"enderecosEsperados"\s*:\s*\[/);
    let fim = e.fecha - 1;
    while (/\s/.test(nova[fim])) fim--;
    const vazia = fim === e.abre;
    const linhas = [
      "    {",
      `      "dominio": "${neutro}",`,
      '      "estado": "manutencao"',
      "    }",
    ].join(eol);
    nova = `${nova.slice(0, fim + 1)}${vazia ? "" : ","}${eol}${linhas}${vazia ? `${eol}  ` : ""}${nova.slice(fim + 1)}`;
  }

  const esperado = JSON.parse(politica);
  esperado.enderecosDeReserva = esperado.enderecosDeReserva.map((x) =>
    x === neutro ? novo : x,
  );
  if (!esperado.enderecosEsperados.some((x) => x.dominio === neutro)) {
    esperado.enderecosEsperados.push({ dominio: neutro, estado: "manutencao" });
  }
  const canaisEsperados = JSON.parse(canais);
  for (const c of Object.values(canaisEsperados.canais)) {
    if (c.enderecoDeReserva === neutro) c.enderecoDeReserva = novo;
  }
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (
    !igual(JSON.parse(nova), esperado) ||
    !igual(JSON.parse(novosCanais), canaisEsperados)
  ) {
    throw new ErroDoEndereco("a edição dos arquivos não saiu como o esperado.");
  }
  return { canais: novosCanais, politica: nova };
}

function gravarCadastro(d, textos, { loja, nome }) {
  try {
    const novos = cadastroComNome({
      ...textos,
      neutro: hostDe(loja),
      novo: hostDe(nome),
    });
    if (novos.canais !== textos.canais) {
      d.arquivos.gravar("canais-de-backend.json", novos.canais);
    }
    if (novos.politica !== textos.politica) {
      d.arquivos.gravar("politica.json", novos.politica);
    }
  } catch {
    throw new ErroDoEndereco(
      `a loja já responde em ${hostDe(nome)}, mas não consegui atualizar o cadastro do repositório: em canais-de-backend.json e politica.json (enderecosDeReserva) troque ${hostDe(loja)} por ${hostDe(nome)}, e declare ${hostDe(loja)} como "manutencao" em enderecosEsperados.`,
      INCERTO,
    );
  }
}

// ─── o comando ──────────────────────────────────────────────────────────────

async function trocar(d, pedido, cadastro, feito, andamento) {
  const { loja, ref, nome } = pedido;
  const acesso = criarAcessoOAuth({
    cofre: d.cofre ?? criarCofreDpapi(),
    fetch: d.fetch,
    agora: d.agora,
  });
  const { accessToken } = await acesso.renovar({
    slug: carregarOrgCentral().chaveDoCofre,
  });
  const gestao = criarClienteGestao({
    token: accessToken,
    fetch: d.fetch,
    prazoMs: d.prazoMs,
  });

  // tudo o que se lê é conferido ANTES da primeira escrita
  const antes = await lerLoja(gestao, ref);
  exigirNaoEntregue(antes, pedido);
  const config = await gestao.pedir("configAuth", { ref });
  patchDoLogin(config, pedido);
  if (antes.reserva === null) {
    d.out(
      `Atenção: esta base ainda não tem a reserva de entrega. Na gestão, reserve-a com: node scripts/reservar-base.mjs --loja ${loja} --nome ${nome} --frota <pasta do marketplace> --aplicar (e só depois o ligar-base).`,
    );
  }

  await garantirEndereco(d, pedido, cadastro.politica, feito, andamento);
  await gravarNaLoja(gestao, pedido, antes, andamento);
  await acertarLogin(gestao, pedido, config, andamento);

  const novo = hostDe(nome);
  if (!(await porteiroServe(d, novo, ref))) {
    d.out(
      "Falta a caderneta. Rode no banco da caderneta, o banco de IKCOUS_FROTA_URL, pelo MCP do Supabase, e repita este mesmo comando:",
    );
    d.out(sqlDaCadernetaNova({ ref, slug: loja, nome }));
    return {
      veredito: INCERTO,
      mensagem: `a loja e o login já estão em ${novo}, mas o porteiro ainda não a serve lá: falta a caderneta (SQL acima). Se o SQL já rodou, espere um minuto e repita.`,
    };
  }
  gravarCadastro(d, cadastro.textos, pedido);
  return {
    veredito: SIM,
    mensagem: `a loja ${loja} responde em https://${novo}. Falta: (1) PR com scripts/frota/canais-de-backend.json e politica.json, antes de qualquer publicação; (2) antes de tocar no botão de entrega, na pasta da gestão: node scripts/ligar-base.mjs --loja ${loja} --vinculo <o BASE_n desta base> --frota <pasta do marketplace> --aplicar (a base passa a se chamar ${nome}).`,
  };
}

async function executar(pedidoRecebido, d, andamento) {
  exigirPedido(pedidoRecebido);
  const { loja, nome, aplicar } = pedidoRecebido;
  if (
    LOJAS_PROTEGIDAS.includes(loja) ||
    LOJAS_LEGADAS.includes(loja) ||
    /ikcous|savy/.test(loja)
  ) {
    throw recusaDeLojaQueExiste(loja);
  }
  const estado = d.estado ?? criarEstadoEmArquivo();
  const ref = (await estado.ler(loja))?.passos?.["criar-projeto"]?.ref;
  if (!RE_REF.test(String(ref))) {
    throw new ErroDoEndereco(
      `não há, neste computador, o projeto criado pelo nova-loja para ${loja}. Nada foi feito.`,
    );
  }
  if (REFS_PROTEGIDOS.includes(ref) || REFS_LEGADOS.includes(ref)) {
    throw recusaDeLojaQueExiste(loja);
  }
  const pedido = { loja, nome, ref };
  const cadastro = lerCadastro(d.arquivos);
  const { feito } = conferirCadastro(cadastro, pedido);

  if (!aplicar) {
    d.out(COMO_ATESTAR(loja));
    return {
      veredito: INCERTO,
      mensagem: [
        `ENSAIO, sem rede e sem gravar nada. Loja ${loja}, projeto ${ref}: ${hostDe(loja)} passaria a ser ${hostDe(nome)}.`,
        "Com --caderneta <atestado do SELECT acima> e --aplicar, depois de conferir que a loja está em branco e não entregue:",
        `  1. reserva ${hostDe(nome)} no projeto da Vercel (se o nome for de outro, para aqui);`,
        "  2. grava o endereço na ficha da loja (e na reserva de entrega);",
        `  3. passa o login para ${hostDe(nome)} e tira ${hostDe(loja)} da lista;`,
        "  4. imprime o SQL da caderneta; repetido depois dele, atualiza o cadastro do repositório.",
        `Antes: marca da loja já gravada (marca-da-base) e o pedido da gestão salvo com o endereço ${nome}.`,
      ].join("\n"),
    };
  }

  exigirCaderneta(d, pedido, pedidoRecebido.caderneta);
  const soltar = await estado.travar(loja);
  try {
    return await trocar(d, pedido, cadastro, feito, andamento);
  } finally {
    await soltar();
  }
}

/** Mensagem que pode ir à tela: as nossas; do resto, só o nome do erro. */
function textoSeguro(e) {
  if (
    e instanceof ErroDoEndereco ||
    e instanceof ErroDaGestao ||
    e instanceof ErroDoComando ||
    e instanceof Parada
  )
    return e.message;
  const nome = /^[A-Za-z]{1,40}$/.test(String(e?.name)) ? e.name : "erro";
  return `falha do tipo ${nome} (detalhe não impresso)`;
}

const registroEmArquivo = () => {
  const arquivo = (slug) =>
    path.join(
      exigirPastaSegura(pastaPadraoDoEstado()),
      // sem .json: os arquivos .json desta pasta são o estado do nova-loja
      `${slug}.endereco-com-nome`,
    );
  return {
    async ler(slug) {
      try {
        return JSON.parse(await readFile(arquivo(slug), "utf8"));
      } catch (e) {
        if (e?.code === "ENOENT") return null;
        throw new ErroDoEndereco(
          `não consegui ler ${arquivo(slug)}; nada foi feito.`,
          INCERTO,
        );
      }
    },
    async gravar(slug, r) {
      const final = arquivo(slug);
      await mkdir(path.dirname(final), { recursive: true });
      const temporario = `${final}.${randomBytes(6).toString("hex")}.tmp`;
      await writeFile(temporario, `${JSON.stringify(r)}\n`, "utf8");
      await rename(temporario, final);
    },
  };
};

const arquivosDoRepositorio = () => {
  const caminho = (nome) => path.join(path.dirname(CAMINHO_LOJAS), nome);
  return {
    ler: (nome) => readFileSync(caminho(nome), "utf8"),
    gravar: (nome, texto) => {
      const temporario = `${caminho(nome)}.${randomBytes(6).toString("hex")}.tmp`;
      writeFileSync(temporario, texto, "utf8");
      renameSync(temporario, caminho(nome));
    },
  };
};

/**
 * @param {{ loja: string, nome: string, caderneta?: string,
 *   aplicar?: boolean }} pedido
 * @returns {Promise<{ veredito: "SIM"|"NÃO"|"INCERTO", mensagem: string }>}
 */
export async function enderecoComNome(pedido, deps = {}) {
  const andamento = { escreveu: false, alias: null };
  let r;
  try {
    r = await executar(
      pedido,
      {
        fetch: deps.fetch ?? globalThis.fetch,
        cofre: deps.cofre,
        agora: deps.agora ?? Date.now,
        prazoMs: deps.prazoMs ?? PRAZO_PADRAO_MS,
        // sem padrão: a CLI real da Vercel só entra pela linha de comando
        vercel:
          deps.vercel ?? (() => Promise.reject(new Error("sem a CLI vercel"))),
        estado: deps.estado,
        registro: deps.registro ?? registroEmArquivo(),
        arquivos: deps.arquivos ?? arquivosDoRepositorio(),
        out: deps.out ?? ((linha) => console.log(linha)),
      },
      andamento,
    );
  } catch (e) {
    const veredito =
      e instanceof ErroDoEndereco
        ? e.veredito
        : andamento.escreveu || e?.codigo === ESTADO_DESCONHECIDO
          ? INCERTO
          : NAO;
    r = { veredito, mensagem: textoSeguro(e) };
  }
  if (r.veredito !== SIM && andamento.alias) {
    r.mensagem += ` ATENÇÃO: ${andamento.alias} está no projeto da Vercel; até a troca terminar (ou ele ser tirado em Settings > Domains), nenhuma publicação da frota passa.`;
  }
  return r;
}

async function principal() {
  let pedido;
  try {
    pedido = lerArgumentos(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
    return;
  }
  const r = await enderecoComNome(pedido, { vercel: rodarVercelPeloCli() });
  console.log(`${r.veredito}: ${r.mensagem}`);
  process.exitCode = r.veredito === SIM ? 0 : r.veredito === NAO ? 1 : 2;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  principal().catch((e) => {
    console.error(`${INCERTO}: ${textoSeguro(e)}`);
    process.exitCode = 2;
  });
}
