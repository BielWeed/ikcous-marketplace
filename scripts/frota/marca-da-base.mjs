#!/usr/bin/env node
/**
 * marca-da-base.mjs: grava a marca numa loja EM BRANCO sem o dono copiar e
 * colar a chave secreta (passo a marca de docs/runbooks/ligar-loja-nova.md).
 * Roda no computador do dono, depois do kit-da-marca.mjs.
 *
 *   node scripts/frota/marca-da-base.mjs --loja <slug> --ref <ref> --kit <pasta>
 *   node scripts/frota/marca-da-base.mjs --loja <slug> --ref <ref> --kit <pasta> --aplicar
 *   node scripts/frota/marca-da-base.mjs ... --trocar [--aplicar]
 *
 * O padrão é o ENSAIO: confere que a loja está em branco (SQL só de leitura) e
 * não pede a chave de serviço nem escreve na loja. Com `--aplicar` a chave vem
 * do mesmo caminho do criar-dona (autorização da org central + api-keys) e o
 * identidade-bootstrap roda NESTE processo.
 *
 * O que este arquivo garante (tests/frota_marca_da_base_test.ts trava):
 *  - a chave de serviço vive só na memória: nunca em saída, erro, arquivo,
 *    variável de ambiente do processo ou argumento (não há argumento para ela);
 *  - não roda na IKCOUS, na Savy nem nos alvos legados de teste;
 *  - só serve para loja em branco: com qualquer conta de usuário ou dona, ou
 *    sem dar para provar que não há, para antes de pedir a chave;
 *  - a ficha tem de ter o domínio <slug>.vercel.app (o projeto é o da loja);
 *  - sem `--trocar`, nunca sobrescreve uma marca (quem garante é o
 *    identidade-bootstrap);
 *  - com `--trocar` (pôr a marca da lojista numa base antes da entrega, ou
 *    voltar a neutra), só sobrescreve em base de entrega (a linha única de
 *    `ikcous_reserva_entrega` deste ref e endereço) sem conta, sem pedido, em
 *    manutenção e que nenhum pedido reservou; isso é conferido antes de ler a
 *    chave e de novo logo antes de gravar. A gravação é uma só, comparada com
 *    a marca lida: não há momento sem marca;
 *  - com `--trocar`, não monta por cima de outra loja: o nome gravado tem de
 *    ser o provisório, o mesmo do pacote, ou o pacote tem de ser o provisório
 *    (limpeza). A gestão não olha a marca ao dizer que a base está livre.
 *
 * Saída: SIM (0), NÃO (1) ou INCERTO (2: a marca pode ter sido gravada, ou não
 * deu para ler o que era preciso).
 */
/* eslint-disable security/detect-non-literal-fs-filename -- os caminhos são a pasta que o dono passa em --kit (com o slug já validado, sem separadores) e o lojas.json do repositório. */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { principal as bootstrapDaIdentidade } from "../identidade-bootstrap.mjs";
import { criarAcessoOAuth } from "./acesso-oauth.mjs";
import { criarCofreDpapi } from "./cofre-local.mjs";
import { escolherChaveDeServico } from "./criar-dona.mjs";
import {
  LOJAS_LEGADAS,
  LOJAS_PROTEGIDAS,
  REFS_PROTEGIDOS,
} from "./nova-loja.mjs";
import {
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  criarClienteGestao,
} from "./supabase-gestao.mjs";

const require = createRequire(import.meta.url);
const { CAMINHO_LOJAS, RE_REF } = require("./lojas.cjs");
const { carregarOrgCentral } = require("./org-central.cjs");

const SIM = "SIM";
const NAO = "NÃO";
const INCERTO = "INCERTO";
const PRAZO_PADRAO_MS = 60_000;
const RE_SLUG = /^[a-z0-9-]{1,63}$/;
const RE_PUBLICAVEL = /^sb_publishable_[A-Za-z0-9_-]{8,200}$/;
const RELATORIO = "relatorio-marca.json";
/** O nome de uma base que não é de ninguém ("Loja" é o das primeiras). */
const NOMES_PROVISORIOS = ["Sua loja", "Loja"];
const USO =
  "Uso: node scripts/frota/marca-da-base.mjs --loja <slug> --ref <20 letras da loja> --kit <pasta do kit-da-marca> [--trocar] [--aplicar]";

class ErroDaMarca extends Error {
  /** @param {string} mensagem texto SEM chave nem corpo de resposta */
  constructor(mensagem, veredito = NAO) {
    super(mensagem);
    this.name = "ErroDaMarca";
    this.veredito = veredito;
  }
}

// ─── os argumentos ──────────────────────────────────────────────────────────

/** O motivo do pedido estar errado, ou null. Nunca ecoa o que veio. */
function problemaDoPedido({ loja, ref, kit }) {
  const slug = String(loja);
  if (!RE_SLUG.test(slug) || slug.startsWith("-") || slug.endsWith("-")) {
    return "falta --loja (o slug da loja).";
  }
  if (!RE_REF.test(String(ref))) return "falta --ref (20 letras minúsculas).";
  if (typeof kit !== "string" || kit === "") {
    return "falta --kit (a pasta que o kit-da-marca gerou).";
  }
  return null;
}

export function lerArgumentos(argv) {
  const errado = (motivo) => new Error(`${motivo}\n${USO}`);
  const pedido = { aplicar: false };
  const resto = [...argv];
  while (resto.length > 0) {
    const nome = resto.shift();
    if (nome === "--aplicar") pedido.aplicar = true;
    else if (nome === "--trocar") pedido.trocar = true;
    else if (nome === "--loja") pedido.loja = resto.shift();
    else if (nome === "--ref") pedido.ref = resto.shift();
    else if (nome === "--kit") pedido.kit = resto.shift();
    // o texto não volta para a tela: pode ser uma chave colada no lugar errado
    else throw errado("há um argumento que não conheço (não impresso).");
  }
  const problema = problemaDoPedido(pedido);
  if (problema) throw errado(problema);
  return pedido;
}

// ─── antes de qualquer rede ─────────────────────────────────────────────────

/** Recusa as lojas que já vendem e os alvos legados, pelo nome e pelo ref (a
 * mesma regra do carregar-catalogo); sem ler quais são, não segue. */
function exigirLojaNova(slug, ref, lojasBrutas) {
  const recusa = () =>
    new ErroDaMarca(
      `a loja ${slug} (projeto ${ref}) é de uma loja que já existe: a marca da base só entra em loja nova. Nada foi feito.`,
    );
  if (
    slug === "ikcous" ||
    LOJAS_PROTEGIDAS.includes(slug) ||
    LOJAS_LEGADAS.includes(slug) ||
    REFS_PROTEGIDOS.includes(ref)
  ) {
    throw recusa();
  }
  let lojas;
  try {
    lojas = lojasBrutas()?.lojas;
  } catch {
    lojas = undefined;
  }
  const legivel =
    lojas !== null &&
    typeof lojas === "object" &&
    LOJAS_PROTEGIDAS.every((nome) =>
      RE_REF.test(String(Reflect.get(lojas, nome)?.ref)),
    );
  if (!legivel) {
    throw new ErroDaMarca(
      "não consegui ler scripts/frota/lojas.json (com a IKCOUS e a Savy) para conferir que esta loja não é uma delas; nada foi feito.",
      INCERTO,
    );
  }
  for (const [nome, l] of Object.entries(lojas)) {
    const protegida =
      LOJAS_PROTEGIDAS.includes(nome) ||
      LOJAS_LEGADAS.includes(nome) ||
      l?.classe === "legado";
    if (protegida && (l?.ref === ref || l?.refDasFunctions === ref)) {
      throw recusa();
    }
  }
}

/** O pacote do kit-da-marca está lá, e (para gravar) o relatório não. */
function exigirKit(kit, slug, aplicar) {
  const faltando = ["branding-assets.json", "valores.json"].filter(
    (nome) => !existsSync(path.join(kit, slug, nome)),
  );
  if (faltando.length > 0) {
    throw new ErroDaMarca(
      `não achei ${slug}/${faltando.join(` nem ${slug}/`)} na pasta do --kit: gere o pacote com scripts/frota/kit-da-marca.mjs, com o mesmo --loja. Nada foi feito.`,
    );
  }
  if (aplicar && existsSync(path.join(kit, RELATORIO))) {
    throw new ErroDaMarca(
      `a pasta do --kit já tem ${RELATORIO} (de uma gravação anterior): leia-o. Para conferir de novo, renomeie o arquivo e repita. Nada foi feito.`,
    );
  }
}

/** O nome que o pacote vai gravar (só o --trocar precisa dele). */
function nomeDoKit(kit, slug) {
  let nome;
  try {
    nome = JSON.parse(
      readFileSync(path.join(kit, slug, "valores.json"), "utf8"),
    )?.store_name;
  } catch {
    nome = undefined;
  }
  if (typeof nome !== "string" || nome.trim() === "") {
    throw new ErroDaMarca(
      `não consegui ler o nome da loja em ${slug}/valores.json: gere o pacote de novo. Nada foi feito.`,
    );
  }
  return nome.trim();
}

// ─── a loja está em branco? (só leitura) ────────────────────────────────────

/** UMA linha. `leitura_filtrada` verdadeiro = a segurança por linha vale para
 * quem está lendo, e "zero contas" não provaria nada. */
const SQL_EM_BRANCO = `SELECT
  (row_security_active('auth.users')
    OR row_security_active('public.dono_da_loja')
    OR row_security_active('public.store_config')) AS leitura_filtrada,
  (SELECT count(*) FROM auth.users)::int AS contas,
  (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
  (SELECT dominio_publico FROM public.store_config WHERE id = 1) AS dominio_publico;`;

async function exigirEmBranco(gestao, ref, dominio) {
  const linhas = await gestao.consultarBanco(ref, SQL_EM_BRANCO, {
    somenteLeitura: true,
  });
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  const contagem = (n) => Number.isSafeInteger(n) && n >= 0;
  if (
    l?.leitura_filtrada !== false ||
    !contagem(l.contas) ||
    !contagem(l.donos)
  ) {
    throw new ErroDaMarca(
      "não deu para provar que a loja está em branco (a leitura veio filtrada ou fora do formato); nada foi gravado.",
      INCERTO,
    );
  }
  if (l.contas > 0 || l.donos > 0) {
    throw new ErroDaMarca(
      `a loja já tem ${l.contas} conta(s) de usuário e ${l.donos} dona(s): este comando só serve para loja em branco. A marca de loja em uso se troca no painel (Ajustes > Minha loja). Nada foi gravado.`,
    );
  }
  if (l.dominio_publico !== dominio) {
    throw new ErroDaMarca(
      `a ficha deste projeto não tem o domínio ${dominio}: confira o --loja e o --ref (e se o passo dominio já foi feito). Nada foi gravado.`,
    );
  }
}

// ─── a base ainda não foi entregue? (só no --trocar, só leitura) ────────────

/** UMA linha, como a de cima. */
const SQL_DA_TROCA = `SELECT
  row_security_active('public.marketplace_orders') AS leitura_filtrada,
  EXISTS (SELECT 1 FROM public.marketplace_orders) AS tem_pedido,
  (SELECT manutencao FROM public.store_config WHERE id = 1) AS manutencao,
  (SELECT store_name FROM public.store_config WHERE id = 1) AS nome_atual,
  to_regclass('public.ikcous_reserva_entrega') IS NOT NULL AS tem_reserva;`;

/** Só em projeto que tem a tabela: consultar a que não existe é erro. */
const SQL_RESERVA = `SELECT
  row_security_active('public.ikcous_reserva_entrega') AS leitura_filtrada,
  (SELECT COALESCE(jsonb_agg(jsonb_build_object('ref', ref, 'slug', slug,
      'pronta', pronta, 'em_entrega', pedido_id IS NOT NULL)), '[]'::jsonb)
    FROM public.ikcous_reserva_entrega) AS reservas;`;

async function umaLinha(gestao, ref, sql) {
  const linhas = await gestao.consultarBanco(ref, sql, {
    somenteLeitura: true,
  });
  return Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
}

const semProva = () =>
  new ErroDaMarca(
    "não deu para provar que a base ainda não foi entregue (a leitura veio filtrada ou fora do formato); nada foi gravado.",
    INCERTO,
  );

const paraATela = (nome) => nome.replace(/\p{Cc}/gu, " ");

/** A marca gravada não é de outra loja que a que o pacote traz. */
function exigirMarcaDestaLoja(atual, nova) {
  if (
    atual === "" ||
    atual === nova ||
    NOMES_PROVISORIOS.includes(atual) ||
    NOMES_PROVISORIOS.includes(nova)
  ) {
    return;
  }
  throw new ErroDaMarca(
    `esta base está montada com a marca de "${paraATela(atual)}" e o pacote é de "${paraATela(nova)}": não monte uma loja por cima de outra. Limpe a base antes (docs/runbooks/pedido-de-loja-nova.md, desistência) ou use outra. Nada foi gravado.`,
  );
}

/** Devolve o nome gravado hoje na loja ("" = sem nome). */
async function exigirBaseNaoEntregue(gestao, ref, slug) {
  const l = await umaLinha(gestao, ref, SQL_DA_TROCA);
  if (
    l?.leitura_filtrada !== false ||
    typeof l.tem_pedido !== "boolean" ||
    typeof l.tem_reserva !== "boolean"
  ) {
    throw semProva();
  }
  if (l.tem_pedido) {
    throw new ErroDaMarca(
      "a loja já tem pedido: não é uma base em branco. Nada foi gravado.",
    );
  }
  if (l.manutencao !== true) {
    throw new ErroDaMarca(
      "a loja não está em manutenção: a marca só se troca em base fora do ar. Nada foi gravado.",
    );
  }
  const semReserva = () =>
    new ErroDaMarca(
      `este projeto não é uma base de entrega do endereço ${slug} (falta a linha única de ikcous_reserva_entrega com este ref e endereço): sem ela não dá para provar que a loja não foi entregue. Nada foi gravado.`,
    );
  if (!l.tem_reserva) throw semReserva();
  const r = await umaLinha(gestao, ref, SQL_RESERVA);
  if (r?.leitura_filtrada !== false || !Array.isArray(r.reservas)) {
    throw semProva();
  }
  const [reserva] = r.reservas;
  if (
    r.reservas.length !== 1 ||
    reserva?.ref !== ref ||
    reserva.slug !== slug
  ) {
    throw semReserva();
  }
  if (reserva.pronta !== false) {
    throw new ErroDaMarca(
      "esta base já foi entregue: a marca se troca no painel da loja. Nada foi gravado.",
    );
  }
  if (reserva.em_entrega !== false) {
    throw new ErroDaMarca(
      "a entrega desta base já começou (um pedido a reservou): espere terminar e troque a marca pelo painel. Nada foi gravado.",
    );
  }
  return String(l.nome_atual ?? "").trim();
}

// ─── as chaves e o bootstrap ────────────────────────────────────────────────

/** A publicável e a de serviço, da mesma lista. Só na memória. */
async function lerChaves(gestao, ref) {
  const lista = await gestao.pedir("chavesComSegredo", {
    ref,
    consulta: { reveal: "true" },
  });
  const servico = escolherChaveDeServico(lista);
  if (servico === null) {
    throw new ErroDaMarca(
      "não achei a chave de serviço inteira da loja (a autorização da org central tem o escopo secrets:read?). Nada foi gravado.",
    );
  }
  const publicaveis = lista.filter(
    (k) => k?.type === "publishable" && RE_PUBLICAVEL.test(String(k.api_key)),
  );
  const publica =
    publicaveis.find((k) => k.name === "default") ?? publicaveis[0];
  if (!publica) {
    throw new ErroDaMarca(
      "não achei a chave publicável (sb_publishable_…) da loja. Nada foi gravado.",
    );
  }
  return { servico: servico.chave, publica: publica.api_key };
}

/** As saídas do identidade-bootstrap (CODIGOS_DE_SAIDA em
 * scripts/identidadeBootstrap.ts). Em 1 (inesperado, inclusive gravação sem
 * resposta) e 6 (prova falhou DEPOIS de gravar) a marca pode estar no banco. */
function desfecho(codigo, slug, trocar) {
  if (codigo === 0) {
    return {
      veredito: SIM,
      mensagem: `a marca está na loja ${slug}. O ${RELATORIO}, na pasta do --kit, diz se foi gravada agora ("aplicado": true, "prova": "ok") ou se já estava.`,
    };
  }
  if (codigo === 1 || codigo === 6) {
    return {
      veredito: INCERTO,
      mensagem: `o identidade-bootstrap parou sem confirmar (saída ${codigo}, motivo acima): a marca PODE ter sido gravada. ${
        trocar ? "Repetir com o mesmo pacote" : "Repetir não sobrescreve nada"
      }: se já gravou, ele responde que a marca já é essa.`,
    };
  }
  return {
    veredito: NAO,
    mensagem: `o identidade-bootstrap recusou (saída ${codigo}, motivo acima): a marca não foi gravada no banco.`,
  };
}

// ─── o comando ──────────────────────────────────────────────────────────────

async function executar(pedido, d, andamento) {
  const problema = problemaDoPedido(pedido);
  if (problema) throw new ErroDaMarca(`${problema} Nada foi feito.`);
  const { loja, ref } = pedido;
  const kit = path.resolve(pedido.kit);
  const dominio = `${loja}.vercel.app`;
  exigirLojaNova(loja, ref, d.lojasBrutas);
  exigirKit(kit, loja, pedido.aplicar);
  const nomeNovo = pedido.trocar ? nomeDoKit(kit, loja) : null;

  const acesso = criarAcessoOAuth({
    cofre: d.cofre,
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
  /** No --trocar devolve o nome gravado hoje; sem ele, null. */
  const conferirLoja = async () => {
    await exigirEmBranco(gestao, ref, dominio);
    if (!pedido.trocar) return null;
    const atual = await exigirBaseNaoEntregue(gestao, ref, loja);
    exigirMarcaDestaLoja(atual, nomeNovo);
    return atual;
  };
  const nomeAtual = await conferirLoja();
  d.out(`Loja ${loja} (${dominio}), projeto ${ref}: em branco.`);
  if (pedido.trocar) {
    d.out(
      `Base ainda não entregue, em manutenção e sem pedido. Nome gravado hoje: "${paraATela(nomeAtual) || "(sem nome)"}".`,
    );
  }
  if (!pedido.aplicar) {
    return {
      veredito: SIM,
      mensagem: pedido.trocar
        ? "ensaio: nada foi gravado e a chave de serviço não foi lida. Para trocar a marca, repita com --trocar --aplicar."
        : "ensaio: nada foi gravado e a chave de serviço não foi lida. Para gravar, repita com --aplicar (uma marca que já esteja na loja só é conferida na gravação, que nunca sobrescreve).",
    };
  }

  const chaves = await lerChaves(gestao, ref);
  // a chave vai num objeto em memória: nem em process.env, nem em argumento
  const argv = [
    "--alvo-novo",
    loja,
    "--ref",
    ref,
    "--dominio",
    dominio,
    "--kit",
    kit,
    "--valores",
    path.join(kit, loja, "valores.json"),
    "--aplicar",
    "--saida",
    path.join(kit, RELATORIO),
  ];
  const ambiente = {
    VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
    VITE_SUPABASE_ANON_KEY: chaves.publica,
    SUPABASE_SERVICE_ROLE_KEY: chaves.servico,
  };
  const trocarMarca = {
    async conferirAntesDeGravar() {
      try {
        await conferirLoja();
      } catch (e) {
        d.out(textoSeguro(e));
        throw e;
      }
    },
  };
  andamento.gravando = true;
  return desfecho(
    await d.bootstrap(argv, ambiente, {
      fetchImpl: d.fetch,
      ...(pedido.trocar ? { trocarMarca } : {}),
    }),
    loja,
    pedido.trocar,
  );
}

/** Mensagem que pode ir à tela: as nossas; do resto, só o nome do erro. */
function textoSeguro(e) {
  if (e instanceof ErroDaMarca || e instanceof ErroDaGestao) return e.message;
  const nome = /^[A-Za-z]{1,40}$/.test(String(e?.name)) ? e.name : "erro";
  return `falha do tipo ${nome} (detalhe não impresso)`;
}

/**
 * @param {{ loja: string, ref: string, kit: string, aplicar?: boolean,
 *   trocar?: boolean }} pedido
 * @returns {Promise<{ veredito: "SIM"|"NÃO"|"INCERTO", mensagem: string }>}
 */
export async function marcaDaBase(pedido, deps = {}) {
  const andamento = { gravando: false };
  try {
    return await executar(
      pedido,
      {
        fetch: deps.fetch ?? globalThis.fetch,
        cofre: deps.cofre ?? criarCofreDpapi(),
        agora: deps.agora ?? Date.now,
        lojasBrutas:
          deps.lojasBrutas ??
          (() => JSON.parse(readFileSync(CAMINHO_LOJAS, "utf8"))),
        prazoMs: deps.prazoMs ?? PRAZO_PADRAO_MS,
        bootstrap: deps.bootstrap ?? bootstrapDaIdentidade,
        out: deps.out ?? ((linha) => console.log(linha)),
      },
      andamento,
    );
  } catch (e) {
    const incerto =
      andamento.gravando ||
      e?.veredito === INCERTO ||
      e?.codigo === ESTADO_DESCONHECIDO;
    return { veredito: incerto ? INCERTO : NAO, mensagem: textoSeguro(e) };
  }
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
  const r = await marcaDaBase(pedido);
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
