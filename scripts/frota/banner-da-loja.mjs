#!/usr/bin/env node
/**
 * banner-da-loja.mjs: desenha o banner de boas-vindas com a logo da loja e o
 * grava numa loja ainda NÃO ENTREGUE, para ela nascer arrumada. Depois a
 * lojista troca ou apaga no painel (Banners). Roda no computador do dono,
 * depois do marca-da-base.mjs.
 *
 *   node scripts/frota/banner-da-loja.mjs --loja <slug> --ref <ref> --logo <arquivo>
 *     --nome "<nome da loja>" --primaria "#RRGGBB" [--destaque "#RRGGBB"]
 *     [--sem-nome] [--previa <pasta>] [--aplicar]
 *
 * O padrão é o ENSAIO: desenha (e salva em --previa, para olhar), lê a loja
 * (SQL só de leitura) e não lê a chave de serviço nem escreve. `--sem-nome` é
 * para a logo que já traz o nome escrito.
 *
 * O que este arquivo garante (tests/frota_banner_da_loja_test.ts trava):
 *  - a chave de serviço vive só na memória: nunca em saída, erro ou arquivo;
 *  - não roda na IKCOUS, na Savy nem nos alvos legados;
 *  - só entra em loja sem conta de usuário, sem dona e sem entrega concluída,
 *    com o domínio <slug>.vercel.app; sem provar isso, não grava;
 *  - só envia ao balde `banners` (sem sobrescrever) e só INSERE uma linha, de
 *    id fixo por loja: banner que esta ferramenta não criou para tudo, o dela
 *    nunca é alterado, e repetir não duplica;
 *  - o arquivo que a lojista mandou nunca sobe: só a arte redesenhada.
 *
 * Saída: SIM (0), NÃO (1) ou INCERTO (2: o último pedido pode ter sido
 * aplicado, ou não deu para ler o que era preciso).
 */
/* eslint-disable security/detect-non-literal-fs-filename -- os caminhos são o --logo e a --previa que o dono passa na própria máquina (com nomes fixos dentro) e o lojas.json do repositório. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { criarAcessoOAuth } from "./acesso-oauth.mjs";
import { ErroDaArte, desenharBanner } from "./arte-do-banner.mjs";
import { entreguePorBase, exigirLojaNova } from "./carregar-catalogo.mjs";
import { criarCofreDpapi } from "./cofre-local.mjs";
import { escolherChaveDeServico } from "./criar-dona.mjs";
import { carregarNucleo } from "./kit-da-marca.mjs";
import {
  ESTADO_DESCONHECIDO,
  ErroDaGestao,
  buscarComPrazo,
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
const RE_COR = /^#[0-9a-fA-F]{6}$/;
const MAIOR_NOME = 80;
const MAIOR_WEBP = 20 * 1024 * 1024;
const USO =
  'Uso: node scripts/frota/banner-da-loja.mjs --loja <slug> --ref <20 letras da loja> --logo <arquivo> --nome "<nome da loja>" --primaria "#RRGGBB" [--destaque "#RRGGBB"] [--sem-nome] [--previa <pasta>] [--aplicar]';

class ErroDoBanner extends Error {
  /** @param {string} mensagem texto SEM chave nem corpo de resposta */
  constructor(mensagem, veredito = NAO) {
    super(mensagem);
    this.name = "ErroDoBanner";
    this.veredito = veredito;
  }
}

// ─── os argumentos ──────────────────────────────────────────────────────────

/** O motivo do pedido estar errado, ou null. Nunca ecoa o que veio. */
function problemaDoPedido({ loja, ref, logo, nome, primaria, destaque }) {
  const slug = String(loja ?? "");
  if (!RE_SLUG.test(slug) || slug.startsWith("-") || slug.endsWith("-")) {
    return "falta --loja (o slug).";
  }
  if (!RE_REF.test(String(ref))) return "falta --ref (20 letras minúsculas).";
  if (!logo) return "falta --logo (o arquivo da logo).";
  const limpo = String(nome ?? "").trim();
  if (!limpo || limpo.length > MAIOR_NOME || /\p{Cc}/u.test(limpo)) {
    return `falta --nome (o nome da loja, até ${MAIOR_NOME} letras).`;
  }
  if (!RE_COR.test(String(primaria))) return 'falta --primaria ("#RRGGBB").';
  if (destaque !== undefined && !RE_COR.test(String(destaque))) {
    return '--destaque precisa ser "#RRGGBB".';
  }
  return null;
}

const COM_VALOR = new Map([
  ["--loja", "loja"],
  ["--ref", "ref"],
  ["--logo", "logo"],
  ["--nome", "nome"],
  ["--primaria", "primaria"],
  ["--destaque", "destaque"],
  ["--previa", "previa"],
]);

export function lerArgumentos(argv) {
  const errado = (motivo) => new Error(`${motivo}\n${USO}`);
  const pedido = { aplicar: false, semNome: false };
  const resto = [...argv];
  while (resto.length > 0) {
    const nome = resto.shift();
    if (nome === "--aplicar") pedido.aplicar = true;
    else if (nome === "--sem-nome") pedido.semNome = true;
    else if (COM_VALOR.has(nome)) pedido[COM_VALOR.get(nome)] = resto.shift();
    // o texto não volta para a tela: pode ser uma chave colada no lugar errado
    else throw errado("há um argumento que não conheço (não impresso).");
  }
  const problema = problemaDoPedido(pedido);
  if (problema) throw errado(problema);
  return pedido;
}

// ─── a logo ─────────────────────────────────────────────────────────────────

// uma vez por processo: o carregador escreve e apaga um arquivo temporário
let nucleoDaMarca;
const nucleo = () => {
  nucleoDaMarca ??= carregarNucleo();
  return nucleoDaMarca;
};

const ehWebp = (bytes) =>
  bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
  bytes.subarray(8, 12).toString("latin1") === "WEBP";

/** WebP vira PNG aqui; o resto passa pelas conferências do kit-da-marca. */
async function emFormatoDoKit(arquivo, lerLogo) {
  const info = await stat(arquivo).catch(() => null);
  if (info?.isFile() && info.size <= MAIOR_WEBP) {
    const bytes = await readFile(arquivo);
    if (ehWebp(bytes)) {
      try {
        return await sharp(bytes, { limitInputPixels: 8192 * 8192 })
          .autoOrient()
          .png()
          .toBuffer();
      } catch {
        throw new ErroDaArte("não consegui ler a imagem do logo (WebP).");
      }
    }
  }
  return lerLogo(arquivo);
}

/** A logo redesenhada em PNG (sem EXIF nem script), como no kit-da-marca. */
export async function lerLogoDaLoja(arquivo) {
  const { lerLogo, normalizarLogo } = await nucleo();
  return normalizarLogo(await emFormatoDoKit(arquivo, lerLogo));
}

// ─── a arte ─────────────────────────────────────────────────────────────────

const sha256 = (dados) => createHash("sha256").update(dados).digest("hex");

/** Um id por loja: é como a ferramenta reconhece o banner que ela criou. */
function idDoBanner(ref) {
  const h = sha256(`ikcous:banner-da-loja:${ref}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Nome pelo conteúdo: arquivo de mesmo nome já no balde é o mesmo arquivo. */
function arquivosDaArte(ref, arte) {
  const base = `https://${ref}.supabase.co/storage/v1/object/public/banners/`;
  return [
    ["celular", arte.celular],
    ["computador", arte.computador],
  ].map(([tela, bytes]) => {
    const nome = `banner-da-loja-${sha256(bytes).slice(0, 32)}-${tela}.jpg`;
    return { tela, nome, bytes, url: `${base}${nome}` };
  });
}

async function salvarPrevia(pasta, arquivos, escrever) {
  await mkdir(pasta, { recursive: true });
  for (const { tela, bytes } of arquivos) {
    const destino = path.resolve(pasta, `banner-${tela}.jpg`);
    await writeFile(destino, bytes);
    escrever(`Prévia (${tela}): ${destino}`);
  }
}

// ─── a loja (só leitura) ────────────────────────────────────────────────────

/** UMA linha. `leitura_filtrada` verdadeiro = a segurança por linha vale para
 * quem está lendo, e "zero contas" não provaria nada. */
const SQL_LOJA = `SELECT
  (row_security_active('auth.users')
    OR row_security_active('public.dono_da_loja')
    OR row_security_active('public.store_config')
    OR row_security_active('public.banners')) AS leitura_filtrada,
  (SELECT count(*) FROM auth.users)::int AS contas,
  (SELECT count(*) FROM public.dono_da_loja)::int AS donos,
  (SELECT dominio_publico FROM public.store_config WHERE id = 1) AS dominio_publico,
  to_regclass('public.ikcous_reserva_entrega') IS NOT NULL AS tem_reserva,
  EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = to_regclass('public.banners')
      AND attname = 'desktop_image_url' AND NOT attisdropped) AS tem_arte_do_computador,
  (SELECT COALESCE(jsonb_agg(to_jsonb(b)), '[]'::jsonb)
    FROM public.banners b) AS banners;`;

/** Os banners da loja, depois de provar que ela é uma base não entregue. */
async function bannersDaBase(gestao, ref, dominio) {
  const linhas = await gestao.consultarBanco(ref, SQL_LOJA, {
    somenteLeitura: true,
  });
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  const contagem = (n) => Number.isSafeInteger(n) && n >= 0;
  if (
    l?.leitura_filtrada !== false ||
    !contagem(l.contas) ||
    !contagem(l.donos) ||
    typeof l.tem_reserva !== "boolean" ||
    !Array.isArray(l.banners)
  ) {
    throw new ErroDoBanner(
      "não deu para provar que a loja não foi entregue (a leitura veio filtrada ou fora do formato); nada foi gravado.",
      INCERTO,
    );
  }
  if (l.contas > 0 || l.donos > 0) {
    throw new ErroDoBanner(
      `a loja já tem ${l.contas} conta(s) de usuário e ${l.donos} dona(s): este comando só serve para loja ainda não entregue. Banner de loja em uso se faz no painel (Banners). Nada foi gravado.`,
    );
  }
  if (l.tem_reserva && (await entreguePorBase(gestao, ref))) {
    throw new ErroDoBanner(
      "a loja já foi entregue (a reserva de entrega dela está pronta): banner agora se faz no painel. Nada foi gravado.",
    );
  }
  if (l.dominio_publico !== dominio) {
    throw new ErroDoBanner(
      `a ficha deste projeto não tem o domínio ${dominio}: confira o --loja e o --ref. Nada foi gravado.`,
    );
  }
  if (l.tem_arte_do_computador !== true) {
    throw new ErroDoBanner(
      "o banco desta loja não tem a imagem do computador no banner (desktop_image_url): atualize o banco antes. Nada foi gravado.",
    );
  }
  return l.banners;
}

// ─── a escrita ──────────────────────────────────────────────────────────────

const RE_CODIGO_DO_BANCO = /^(PGRST\d{1,4}|[0-9A-Z]{5})$/;

function jsonOuNull(texto) {
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

/** Resposta que não é sucesso: só o status e o código do banco, nunca o corpo. */
function recusa(onde, status, texto) {
  const codigo = jsonOuNull(texto)?.code;
  const extra = RE_CODIGO_DO_BANCO.test(String(codigo)) ? `, ${codigo}` : "";
  return new ErroDoBanner(
    `${onde}: a loja respondeu HTTP ${status}${extra}. Repetir completa o que faltar, sem duplicar.`,
    status >= 500 || status < 300 ? INCERTO : NAO,
  );
}

/** Envia as duas artes, confere no balde e só então insere a linha. */
async function gravar({ ref, servico, arquivos, linha, d }) {
  const autorizacao = {
    apikey: servico.chave,
    // a secreta não é JWT: só no apikey (como no criar-dona)
    ...(servico.tipo === "jwt"
      ? { authorization: `Bearer ${servico.chave}` }
      : {}),
  };
  const pedir = (onde, caminho, init) =>
    buscarComPrazo(
      d.fetch,
      `https://${ref}.supabase.co${caminho}`,
      { redirect: "manual", ...init },
      d.prazoMs,
      onde,
    );

  for (const { tela, nome, bytes } of arquivos) {
    const onde = `enviar a arte do ${tela}`;
    const { status, texto } = await pedir(
      onde,
      `/storage/v1/object/banners/${nome}`,
      {
        method: "POST",
        headers: {
          ...autorizacao,
          "content-type": "image/jpeg",
          "cache-control": "max-age=31536000",
          "x-upsert": "false",
        },
        body: bytes,
      },
    );
    const repetido =
      status === 409 || String(jsonOuNull(texto)?.statusCode) === "409";
    if (status !== 200 && status !== 201 && !repetido) {
      throw recusa(onde, status, texto);
    }
  }
  for (const { tela, nome } of arquivos) {
    const onde = `conferir a arte do ${tela} no balde`;
    const { status } = await pedir(
      onde,
      `/storage/v1/object/public/banners/${nome}`,
      { method: "HEAD" },
    );
    if (status !== 200) {
      throw new ErroDoBanner(
        `${onde}: a loja respondeu HTTP ${status}; o banner não foi criado.`,
        INCERTO,
      );
    }
  }
  const onde = "criar o banner";
  const { status, texto } = await pedir(onde, "/rest/v1/banners", {
    method: "POST",
    headers: {
      ...autorizacao,
      accept: "application/json",
      "content-type": "application/json",
      prefer: "return=representation",
    },
    body: JSON.stringify(linha),
  });
  const gravadas = jsonOuNull(texto);
  if (status === 409 && gravadas?.code === "23505") {
    throw new ErroDoBanner(
      "outra rodada criou o banner ao mesmo tempo (nada foi duplicado): rode o ensaio para conferir.",
      INCERTO,
    );
  }
  if (status < 200 || status > 299 || gravadas?.length !== 1) {
    throw recusa(onde, status, texto);
  }
}

// ─── o comando ──────────────────────────────────────────────────────────────

async function executar(pedido, d) {
  const problema = problemaDoPedido(pedido);
  if (problema) throw new ErroDoBanner(`${problema} Nada foi feito.`);
  const { loja, ref } = pedido;
  const nome = pedido.nome.trim();
  const dominio = `${loja}.vercel.app`;
  exigirLojaNova(ref, d.lojasBrutas);

  // o desenho vem antes da rede: logo que não abre para aqui
  const arte = await desenharBanner({
    logo: await lerLogoDaLoja(pedido.logo),
    nome,
    primaria: pedido.primaria,
    destaque: pedido.destaque,
    semNome: pedido.semNome,
  });
  const arquivos = arquivosDaArte(ref, arte);
  if (pedido.previa) await salvarPrevia(pedido.previa, arquivos, d.out);
  if (arte.ampliada) {
    d.out("Atenção: a logo é pequena e pode sair borrada; peça uma maior.");
  }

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
  const banners = await bannersDaBase(gestao, ref, dominio);
  d.out(`Loja ${loja} (${dominio}), projeto ${ref}: não entregue.`);

  const [celular, computador] = arquivos;
  const id = idDoBanner(ref);
  const meu = banners.find((b) => b?.id === id);
  if (meu) {
    if (
      meu.image_url === celular.url &&
      meu.desktop_image_url === computador.url
    ) {
      return {
        veredito: SIM,
        mensagem: "o banner já está na loja; nada foi gravado.",
      };
    }
    throw new ErroDoBanner(
      "a loja já tem o banner desta ferramenta com outra arte, e ela não é trocada por aqui: ajuste no painel (Banners). Nada foi gravado.",
    );
  }
  if (banners.length > 0) {
    throw new ErroDoBanner(
      `a loja já tem ${banners.length} banner(s) que esta ferramenta não criou; nada foi mexido nem gravado.`,
    );
  }
  if (!pedido.aplicar) {
    return {
      veredito: SIM,
      mensagem:
        "ensaio: nada foi gravado e a chave de serviço não foi lida. Olhe a prévia (--previa) e repita com --aplicar.",
    };
  }

  const servico = escolherChaveDeServico(
    await gestao.pedir("chavesComSegredo", {
      ref,
      consulta: { reveal: "true" },
    }),
  );
  if (servico === null) {
    throw new ErroDoBanner(
      "não achei a chave de serviço inteira da loja (a autorização da org central tem o escopo secrets:read?). Nada foi gravado.",
    );
  }
  await gravar({
    ref,
    servico,
    arquivos,
    d,
    linha: {
      id,
      image_url: celular.url,
      desktop_image_url: computador.url,
      // o título não é desenhado (textos desligados): é o nome na lista do
      // painel e a descrição da imagem para o leitor de tela
      title: nome,
      subtitle: "",
      button_text: "",
      badge_text: "",
      link: null,
      position: "home_top",
      active: true,
      order: 1,
      template_type: "default",
      show_text_overlay: false,
      start_date: null,
      end_date: null,
    },
  });
  return {
    veredito: SIM,
    mensagem: `banner criado no topo da loja. Confira em ${dominio}.`,
  };
}

/** Mensagem que pode ir à tela: as nossas; do resto, só o nome do erro. */
function textoSeguro(e) {
  if (
    e instanceof ErroDoBanner ||
    e instanceof ErroDaArte ||
    e instanceof ErroDaGestao ||
    e?.name === "ErroDaCarga" ||
    e?.name === "KitDaMarcaError"
  ) {
    return e.message;
  }
  const nome = /^[A-Za-z]{1,40}$/.test(String(e?.name)) ? e.name : "erro";
  return `falha do tipo ${nome} (detalhe não impresso)`;
}

/**
 * @param {{ loja: string, ref: string, logo: string, nome: string,
 *   primaria: string, destaque?: string, semNome?: boolean, previa?: string,
 *   aplicar?: boolean }} pedido
 * @returns {Promise<{ veredito: "SIM"|"NÃO"|"INCERTO", mensagem: string }>}
 */
export async function bannerDaLoja(pedido, deps = {}) {
  const out = deps.out ?? ((linha) => console.log(linha));
  try {
    return await executar(pedido, {
      fetch: deps.fetch ?? globalThis.fetch,
      cofre: deps.cofre ?? criarCofreDpapi(),
      agora: deps.agora ?? Date.now,
      lojasBrutas:
        deps.lojasBrutas ??
        (() => JSON.parse(readFileSync(CAMINHO_LOJAS, "utf8"))),
      prazoMs: deps.prazoMs ?? PRAZO_PADRAO_MS,
      out,
    });
  } catch (e) {
    const incerto =
      e?.veredito === INCERTO || e?.codigo === ESTADO_DESCONHECIDO;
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
  const r = await bannerDaLoja(pedido);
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
