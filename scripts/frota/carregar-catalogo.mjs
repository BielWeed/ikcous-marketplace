#!/usr/bin/env node
/**
 * carregar-catalogo.mjs: grava numa loja NOVA o catálogo que a lojista aprovou
 * (plano 2026-12-08-carga-do-catalogo; passo a passo em
 * docs/runbooks/carregar-catalogo.md). Roda no computador do dono.
 *
 *   node scripts/frota/carregar-catalogo.mjs --lista <lista.json> --ref <ref> --revisao
 *   node scripts/frota/carregar-catalogo.mjs --lista <lista.json> --ref <ref>
 *   node scripts/frota/carregar-catalogo.mjs --lista <lista.json> --ref <ref> --assinatura <sha> --gravar
 *
 * `--ligar-desligados 4,7` (no ensaio e no --gravar) completa e liga SÓ esses
 * números de cartão, quando já estão na loja desligados; sem isso, produto
 * desligado não é tocado.
 *
 * O padrão é o ENSAIO: lê a loja (SQL só de leitura) e mostra o que faria. Ele
 * não lê a chave de serviço e não escreve na loja.
 *
 * Gravando (o que este arquivo garante, travado em
 * tests/frota_carregar_catalogo_test.ts):
 *  - a chave de serviço vem do mesmo caminho do criar-dona (autorização da org
 *    central + api-keys), vive só na memória e nunca é impressa; nenhuma
 *    mensagem de erro leva chave ou corpo de resposta;
 *  - só INSERE em categorias, produtos e product_variants, só envia ao balde
 *    `products` e só altera o `ativo` de produto deste lote: o inserido nesta
 *    rodada e o desligado cujo número foi pedido em `--ligar-desligados`;
 *  - o produto só liga depois de conferidas as fotos no balde e a grade;
 *  - para no primeiro erro e diz o que gravou; rodar de novo não duplica;
 *  - não roda nas lojas que já vendem.
 *
 * Loja entregue por base (a reserva `ikcous_reserva_entrega` deste projeto com
 * `pronta`): a lojista já usa o painel, então pedido e produto dela viram aviso
 * e o item da lista com o mesmo nome fica de fora. Sem essa prova, só loja
 * vazia.
 *
 * Saída: SIM (0), NÃO (1) ou INCERTO (2: o último pedido pode ter sido aplicado,
 * ou não deu para ler o que era preciso).
 */
/* eslint-disable security/detect-non-literal-fs-filename -- os caminhos são a lista que o dono passa em --lista, as fotos dela (só relativos, sem `..`, conferidos por listaDoCatalogo), a revisao.html ao lado e o lojas.json do repositório. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assinaturaDaLista } from "../catalogo/assinaturaDaLista.ts";
import { conferirLista } from "../catalogo/listaDoCatalogo.ts";
import { paginaDeRevisao } from "../catalogo/paginaDeRevisao.ts";
import { planoDeCarga } from "../catalogo/planoDeCarga.ts";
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
const RE_SHA256 = /^[0-9a-f]{64}$/;
const USO =
  "Uso: node scripts/frota/carregar-catalogo.mjs --lista <lista.json> --ref <20 letras da loja> [--revisao | --assinatura <sha> [--ligar-desligados <números, ex.: 4,7>] [--gravar]]";

class ErroDaCarga extends Error {
  /** @param {string} mensagem texto SEM chave nem corpo de resposta */
  constructor(mensagem, veredito = NAO) {
    super(mensagem);
    this.name = "ErroDaCarga";
    this.veredito = veredito;
  }
}

// ─── os argumentos ──────────────────────────────────────────────────────────

export function lerArgumentos(argv) {
  const errado = (motivo) => new Error(`${motivo}\n${USO}`);
  const pedido = { gravar: false, revisao: false, ligarDesligados: [] };
  const resto = [...argv];
  while (resto.length > 0) {
    const nome = resto.shift();
    if (nome === "--gravar") pedido.gravar = true;
    else if (nome === "--revisao") pedido.revisao = true;
    else if (nome === "--ligar-desligados") {
      const numeros = (resto.shift() ?? "").split(",");
      if (!numeros.every((n) => /^[1-9]\d{0,8}$/.test(n))) {
        throw errado(
          "--ligar-desligados exige os números dos cartões, separados por vírgula (ex.: 4,7).",
        );
      }
      pedido.ligarDesligados = numeros.map(Number);
    } else if (nome === "--lista") pedido.lista = resto.shift();
    else if (nome === "--ref") pedido.ref = resto.shift();
    else if (nome === "--assinatura") pedido.assinatura = resto.shift() ?? "";
    else throw errado(`não conheço o argumento ${nome}.`);
  }
  if (!pedido.lista) throw errado("falta --lista.");
  if (!RE_REF.test(String(pedido.ref))) {
    throw errado("falta --ref (20 letras minúsculas).");
  }
  if (pedido.assinatura !== undefined && !RE_SHA256.test(pedido.assinatura)) {
    throw errado("--assinatura não é uma assinatura (64 letras e números).");
  }
  if (pedido.gravar && pedido.revisao) {
    throw errado("--gravar e --revisao são passos diferentes.");
  }
  if (pedido.gravar && pedido.assinatura === undefined) {
    throw errado("--gravar exige a --assinatura que a lojista aprovou.");
  }
  return pedido;
}

// ─── antes de qualquer rede ─────────────────────────────────────────────────

/** Recusa as lojas que já vendem; sem conseguir ler quais são, não segue. */
export function exigirLojaNova(ref, lojasBrutas) {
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
    throw new ErroDaCarga(
      "não consegui ler scripts/frota/lojas.json (com a IKCOUS e a Savy) para conferir que esta loja não é uma delas; nada foi feito.",
      INCERTO,
    );
  }
  const protegidos = new Set(REFS_PROTEGIDOS);
  for (const [nome, l] of Object.entries(lojas)) {
    if (
      LOJAS_PROTEGIDAS.includes(nome) ||
      LOJAS_LEGADAS.includes(nome) ||
      l?.classe === "legado"
    ) {
      protegidos.add(l?.ref).add(l?.refDasFunctions);
    }
  }
  if (protegidos.has(ref)) {
    throw new ErroDaCarga(
      `o projeto ${ref} é de uma loja que já existe: o carregador só entra em loja nova. Nada foi feito.`,
    );
  }
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function lerFotoDaPasta(pasta, caminho) {
  try {
    return await readFile(path.join(pasta, caminho));
  } catch {
    throw new ErroDaCarga(`não achei a foto ${caminho} na pasta da lista.`);
  }
}

/** A lista, conferida e assinada, com o SHA-256 de cada foto. */
async function lerLista(arquivo, ref) {
  let lista;
  try {
    const texto = await readFile(arquivo, "utf8");
    lista = JSON.parse(texto.replace(/^﻿/, ""));
  } catch {
    throw new ErroDaCarga(
      `não consegui ler a lista ${arquivo} (o arquivo existe e é um JSON?).`,
    );
  }
  const conferida = conferirLista(lista);
  if (conferida.erros.length > 0) {
    throw new ErroDaCarga(conferida.erros.join("; "));
  }
  if (conferida.ref !== ref) {
    throw new ErroDaCarga(
      `a lista é da loja ${conferida.ref}, e o --ref é ${ref}: não é a mesma. Nada foi feito.`,
    );
  }
  const pasta = path.dirname(path.resolve(arquivo));
  const fotos = new Map();
  for (const caminho of new Set(conferida.itens.flatMap((i) => i.fotos))) {
    fotos.set(caminho, sha256(await lerFotoDaPasta(pasta, caminho)));
  }
  return {
    lista,
    conferida,
    pasta,
    fotos,
    assinatura: assinaturaDaLista(lista, fotos),
  };
}

// ─── o que se mostra ────────────────────────────────────────────────────────

function mostrarPendencias(conferida, escrever) {
  if (conferida.faltamPrecos.length > 0) {
    escrever("FALTAM PREÇOS (pergunte à lojista):");
    for (const i of conferida.faltamPrecos) {
      escrever(`  nº ${i.numero} ${i.nome}`);
    }
  }
  const fora = conferida.itens.filter((i) => i.situacao !== "pronto");
  if (fora.length > 0) {
    escrever("Ficam de FORA desta carga:");
    for (const i of fora) {
      escrever(
        `  nº ${i.numero} ${i.nome} (${i.situacao}): ${i.motivos.join("; ")}`,
      );
    }
  }
}

function mostrarRepetidos(repetidos, escrever) {
  if (repetidos.length === 0) return;
  escrever(
    "Ficam de FORA porque a lojista já tem no painel um produto com o mesmo nome:",
  );
  for (const { numero, nome, noPainel } of repetidos) {
    escrever(`  nº ${numero} ${nome} (no painel: "${noPainel}")`);
  }
}

function mostrarPlano(operacoes, deFora, escrever) {
  const reais = (v) => `R$ ${Number(v).toFixed(2).replace(".", ",")}`;
  if (operacoes.length === 0) {
    escrever(
      deFora > 0
        ? "Nada a gravar."
        : "Nada a gravar: o que está pronto na lista já está na loja.",
    );
    return;
  }
  escrever("O que a carga faz, em ordem:");
  for (const op of operacoes) {
    if (op.tipo === "categoria") {
      escrever(`  criar a categoria ${op.linha.nome}`);
    } else if (op.tipo === "foto") {
      escrever(`  enviar a foto ${op.caminho} (nº ${op.numero})`);
    } else if (op.tipo === "produto") {
      escrever(
        `  inserir nº ${op.numero} ${op.linha.nome}, ${reais(op.linha.preco_venda)}, estoque ${op.linha.estoque}`,
      );
    } else if (op.tipo === "variacao") {
      const preco =
        op.linha.price_override === null
          ? "preço do produto"
          : reais(op.linha.price_override);
      escrever(
        `    variação ${op.linha.name} ${op.linha.value}, estoque ${op.linha.stock_increment}, ${preco}`,
      );
    } else {
      escrever(`  vai LIGAR na vitrine o produto nº ${op.numero}`);
    }
  }
}

// ─── a loja de hoje (só leitura) ────────────────────────────────────────────

/** UMA linha. `leitura_filtrada` verdadeiro = a segurança por linha vale para
 * quem está lendo, e "não há pedido" não provaria nada. */
const SQL_ESTADO = `SELECT
  (row_security_active('public.marketplace_orders')
    OR row_security_active('public.produtos')
    OR row_security_active('public.product_variants')
    OR row_security_active('public.categorias')) AS leitura_filtrada,
  EXISTS (SELECT 1 FROM public.marketplace_orders) AS tem_pedido,
  to_regclass('public.ikcous_reserva_entrega') IS NOT NULL AS tem_reserva,
  (SELECT store_name FROM public.store_config WHERE id = 1) AS nome_da_loja,
  (SELECT dominio_publico FROM public.store_config WHERE id = 1) AS dominio,
  (SELECT COALESCE(jsonb_agg(to_jsonb(p)), '[]'::jsonb) FROM (
    SELECT id, nome, descricao, categoria, codigo, codigo_barras, preco_venda,
      preco_original, estoque, ativo, deleted_at, imagem_url, imagem_urls,
      peso_kg, largura_cm, altura_cm, comprimento_cm
    FROM public.produtos) p) AS produtos,
  (SELECT COALESCE(jsonb_agg(to_jsonb(v)), '[]'::jsonb) FROM (
    SELECT id, product_id, name, value, sku, codigo_barras, stock_increment,
      price_override, active
    FROM public.product_variants) v) AS variacoes,
  (SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM (
    SELECT id, nome, slug, ativo FROM public.categorias) c) AS categorias;`;

/** Só em projeto que tem a tabela: consultar a que não existe é erro. */
const SQL_RESERVA = "SELECT ref, pronta FROM public.ikcous_reserva_entrega;";

/** A entrega desta loja foi concluída? Uma linha, deste projeto e pronta. */
export async function entreguePorBase(gestao, ref) {
  const linhas = await gestao.consultarBanco(ref, SQL_RESERVA, {
    somenteLeitura: true,
  });
  return (
    Array.isArray(linhas) &&
    linhas.length === 1 &&
    linhas[0]?.ref === ref &&
    linhas[0].pronta === true
  );
}

async function lerEstado(gestao, ref) {
  const linhas = await gestao.consultarBanco(ref, SQL_ESTADO, {
    somenteLeitura: true,
  });
  const l = Array.isArray(linhas) && linhas.length === 1 ? linhas[0] : null;
  if (
    typeof l?.leitura_filtrada !== "boolean" ||
    typeof l.tem_pedido !== "boolean" ||
    ![l.produtos, l.variacoes, l.categorias].every(Array.isArray)
  ) {
    throw new ErroDaCarga(
      "a leitura da loja voltou fora do formato esperado; nada foi gravado.",
      INCERTO,
    );
  }
  if (l.leitura_filtrada) {
    throw new ErroDaCarga(
      "a leitura da loja está filtrada pela segurança do banco: não dá para afirmar que não há pedido nem produto; nada foi gravado.",
      INCERTO,
    );
  }
  return {
    nome: String(l.nome_da_loja ?? "(sem nome)"),
    dominio: String(l.dominio ?? "(sem domínio)"),
    estado: {
      entreguePorBase:
        l.tem_reserva === true && (await entreguePorBase(gestao, ref)),
      temPedido: l.tem_pedido,
      produtos: l.produtos,
      variacoes: l.variacoes,
      categorias: l.categorias,
    },
  };
}

// ─── a escrita na loja ──────────────────────────────────────────────────────

/** A última conferência antes de escrever: nada entra com preço zero. */
export function exigirPrecos(operacoes) {
  const positivo = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
  const nuloOuPositivo = (v) => v === null || v === undefined || positivo(v);
  for (const op of operacoes) {
    const ruim =
      (op.tipo === "produto" &&
        !(
          positivo(op.linha.preco_venda) &&
          nuloOuPositivo(op.linha.preco_original)
        )) ||
      (op.tipo === "variacao" && !nuloOuPositivo(op.linha.price_override));
    if (ruim) {
      throw new ErroDaCarga(
        "o plano tem um preço zero ou inválido; nada foi gravado.",
      );
    }
  }
}

const TABELAS = new Set(["categorias", "produtos", "product_variants"]);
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
  return new ErroDaCarga(
    `${onde}: a loja respondeu HTTP ${status}${extra}.`,
    status >= 500 || status < 300 ? INCERTO : NAO,
  );
}

/** O que o carregador sabe fazer na loja, e mais nada. */
function clienteDaLoja({ ref, chave, tipo, fetch: fetchFn, prazoMs }) {
  const base = `https://${ref}.supabase.co`;
  const autorizacao = {
    apikey: chave,
    // a secreta não é JWT: só no apikey (como no criar-dona)
    ...(tipo === "jwt" ? { authorization: `Bearer ${chave}` } : {}),
  };
  const pedir = (onde, caminho, init) =>
    buscarComPrazo(
      fetchFn,
      `${base}${caminho}`,
      { redirect: "manual", ...init },
      prazoMs,
      onde,
    );

  async function linhas(onde, caminho, metodo, corpo) {
    const { status, texto } = await pedir(onde, caminho, {
      method: metodo,
      headers: {
        ...autorizacao,
        accept: "application/json",
        ...(corpo
          ? {
              "content-type": "application/json",
              prefer: "return=representation",
            }
          : {}),
      },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
    const resposta = jsonOuNull(texto);
    if (status < 200 || status > 299 || !Array.isArray(resposta)) {
      throw recusa(onde, status, texto);
    }
    return resposta;
  }

  return {
    async inserir(tabela, linha) {
      if (!TABELAS.has(tabela)) throw new ErroDaCarga("tabela não permitida.");
      const onde = `inserir em ${tabela}`;
      const gravadas = await linhas(onde, `/rest/v1/${tabela}`, "POST", linha);
      if (gravadas.length !== 1) {
        throw new ErroDaCarga(
          `${onde}: a loja não confirmou a linha.`,
          INCERTO,
        );
      }
    },

    /** Envia ao balde; arquivo de mesmo nome já lá é o mesmo conteúdo. */
    async enviar({ nome, tipo: tipoDoArquivo, bytes }) {
      const onde = `enviar a foto ${nome}`;
      const { status, texto } = await pedir(
        onde,
        `/storage/v1/object/products/${encodeURIComponent(nome)}`,
        {
          method: "POST",
          headers: {
            ...autorizacao,
            "content-type": tipoDoArquivo,
            "cache-control": "max-age=31536000",
            "x-upsert": "false",
          },
          body: bytes,
        },
      );
      if (status === 200 || status === 201) return;
      const erro = jsonOuNull(texto);
      if (status === 409 || String(erro?.statusCode) === "409") return;
      throw recusa(onde, status, texto);
    },

    async exigirNoBalde(nome) {
      const onde = `conferir a foto ${nome} no balde`;
      const { status } = await pedir(
        onde,
        `/storage/v1/object/public/products/${encodeURIComponent(nome)}`,
        { method: "HEAD" },
      );
      if (status !== 200) {
        throw new ErroDaCarga(
          `${onde}: a loja respondeu HTTP ${status}; o produto fica desligado.`,
          INCERTO,
        );
      }
    },

    async exigirGrade(id, variacoes) {
      const onde = "conferir a grade";
      const ativas = await linhas(
        onde,
        `/rest/v1/product_variants?product_id=eq.${id}&active=eq.true&select=id`,
        "GET",
      );
      const ids = new Set(ativas.map((v) => v?.id));
      if (!variacoes.every((v) => ids.has(v))) {
        throw new ErroDaCarga(
          `${onde}: faltam variações na loja; o produto fica desligado.`,
          INCERTO,
        );
      }
    },

    async ligar(id) {
      const onde = "ligar o produto";
      const ligados = await linhas(
        onde,
        `/rest/v1/produtos?id=eq.${id}&ativo=eq.false&deleted_at=is.null`,
        "PATCH",
        { ativo: true },
      );
      if (ligados.length !== 1) {
        throw new ErroDaCarga(
          `${onde}: nenhuma linha mudou (alguém mexeu na loja agora?).`,
          INCERTO,
        );
      }
    },
  };
}

async function preparar(prepararFoto, pasta, op) {
  const bytes = await lerFotoDaPasta(pasta, op.caminho);
  if (sha256(bytes) !== op.sha256) {
    throw new ErroDaCarga(
      `a foto ${op.caminho} mudou durante a carga; nada foi gravado.`,
    );
  }
  return prepararFoto(bytes, { base: op.base, rotulo: op.caminho });
}

/** Executa o plano em ordem, anotando em `gravados` o que já entrou. */
async function gravar(loja, operacoes, preparadas, gravados) {
  for (const op of operacoes) {
    if (op.tipo === "categoria") {
      await loja.inserir("categorias", op.linha);
      gravados.push(`categoria ${op.linha.nome}`);
    } else if (op.tipo === "foto") {
      for (const arquivo of preparadas.get(op).arquivos) {
        await loja.enviar(arquivo);
      }
      gravados.push(`foto ${op.caminho}`);
    } else if (op.tipo === "produto") {
      await loja.inserir("produtos", op.linha);
      gravados.push(`produto nº ${op.numero} (desligado)`);
    } else if (op.tipo === "variacao") {
      await loja.inserir("product_variants", op.linha);
      gravados.push(
        `variação ${op.linha.name} ${op.linha.value} do nº ${op.numero}`,
      );
    } else {
      for (const nome of op.arquivos) await loja.exigirNoBalde(nome);
      if (op.variacoes.length > 0) {
        await loja.exigirGrade(op.id, op.variacoes);
      }
      await loja.ligar(op.id);
      gravados.push(`ligado o nº ${op.numero}`);
    }
  }
}

// ─── o comando ──────────────────────────────────────────────────────────────

const prepararComSharp = async (bytes, opcoes) =>
  (await import("../catalogo/fotoDoProduto.mjs")).prepararFoto(bytes, opcoes);

/** Mensagem que pode ir à tela: as nossas; do resto, só o nome do erro. */
function textoSeguro(e) {
  if (
    e instanceof ErroDaCarga ||
    e instanceof ErroDaGestao ||
    e?.name === "ErroDaFoto"
  ) {
    return e.message;
  }
  const nome = /^[A-Za-z]{1,40}$/.test(String(e?.name)) ? e.name : "erro";
  return `falha do tipo ${nome} (detalhe não impresso)`;
}

async function escreverRevisao(lida, prepararFoto, escrever) {
  const miniaturas = new Map();
  for (const caminho of lida.fotos.keys()) {
    const { arquivos } = await prepararFoto(
      await lerFotoDaPasta(lida.pasta, caminho),
      { base: "00000000-0000-8000-8000-000000000000", rotulo: caminho },
    );
    const media = arquivos.find((a) => a.nome.endsWith("-480.webp"));
    miniaturas.set(
      caminho,
      `data:image/webp;base64,${Buffer.from(media.bytes).toString("base64")}`,
    );
  }
  const destino = path.join(lida.pasta, "revisao.html");
  await writeFile(
    destino,
    paginaDeRevisao(lida.conferida, {
      assinatura: lida.assinatura,
      fotos: miniaturas,
    }),
  );
  mostrarPendencias(lida.conferida, escrever);
  escrever(`Assinatura desta versão: ${lida.assinatura}`);
  return {
    veredito: SIM,
    mensagem: `página de revisão escrita em ${destino}; nada foi gravado na loja. Mande o arquivo à lojista; qualquer mudança na lista ou nas fotos gera outra assinatura.`,
  };
}

async function executar(pedido, d, gravados, saida) {
  const { escrever } = d;
  if (!RE_REF.test(String(pedido.ref))) {
    throw new ErroDaCarga(`--ref inválido. ${USO}`);
  }
  if (pedido.gravar && !pedido.assinatura) {
    throw new ErroDaCarga(
      "--gravar exige a --assinatura que a lojista aprovou. Nada foi feito.",
    );
  }
  exigirLojaNova(pedido.ref, d.lojasBrutas);
  const lida = await lerLista(pedido.lista, pedido.ref);
  saida.assinatura = lida.assinatura;
  if (pedido.revisao) {
    return escreverRevisao(lida, d.prepararFoto, escrever);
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
  const { nome, dominio, estado } = await lerEstado(gestao, pedido.ref);
  escrever(`Loja: ${nome} (${dominio}), projeto ${pedido.ref}`);
  if (estado.entreguePorBase) {
    escrever("  (loja já entregue à lojista: o que é dela no painel fica)");
  }
  escrever(`Assinatura desta lista: ${lida.assinatura}`);
  if (!pedido.assinatura) {
    escrever("  (sem --assinatura: ainda não conferida com a aprovada)");
  }

  const plano = planoDeCarga({
    lista: lida.lista,
    fotos: lida.fotos,
    assinaturaAprovada: pedido.assinatura ?? lida.assinatura,
    ref: pedido.ref,
    estado,
    ligarDesligados: pedido.ligarDesligados ?? [],
  });
  mostrarPendencias(plano.conferida, escrever);
  if (plano.avisos.length > 0) {
    escrever("Avisos:");
    for (const aviso of plano.avisos) escrever(`  ${aviso}`);
  }
  if (plano.problemas.length > 0) {
    throw new ErroDaCarga(
      `a carga não segue, e nada foi gravado: ${plano.problemas.join("; ")}`,
    );
  }
  if (plano.conferida.prontos.length === 0) {
    throw new ErroDaCarga("nenhum item da lista está pronto para a loja.");
  }
  mostrarRepetidos(plano.repetidos, escrever);
  const deFora = plano.repetidos.length;
  mostrarPlano(plano.operacoes, deFora, escrever);
  for (const { numero, nome } of plano.desligados) {
    escrever(
      `  nº ${numero} ${nome} continua DESLIGADO; se foi uma carga interrompida, rode com --ligar-desligados ${numero}`,
    );
  }
  const restam = `${
    plano.desligados.length > 0
      ? ` ${plano.desligados.length} produto(s) continuam DESLIGADOS (listados acima).`
      : ""
  }${
    deFora > 0
      ? ` ${deFora} item(ns) ficaram de FORA por terem o nome de um produto do painel (listados acima).`
      : ""
  }`;
  exigirPrecos(plano.operacoes);

  // todas as fotos abrem antes da primeira escrita (no ensaio também)
  const preparadas = new Map();
  for (const op of plano.operacoes.filter((o) => o.tipo === "foto")) {
    const pronta = await preparar(d.prepararFoto, lida.pasta, op);
    if (pedido.gravar) preparadas.set(op, pronta);
  }

  if (!pedido.gravar) {
    return {
      veredito: SIM,
      mensagem: `ensaio: nada foi gravado. Para gravar, repita com --assinatura ${lida.assinatura}${pedido.ligarDesligados?.length ? ` --ligar-desligados ${pedido.ligarDesligados.join(",")}` : ""} --gravar (a assinatura tem de ser a que a lojista aprovou).${restam}`,
    };
  }
  if (plano.operacoes.length === 0) {
    return {
      veredito: SIM,
      mensagem:
        deFora > 0
          ? `nada a gravar.${restam}`
          : `nada a gravar: a loja já tem tudo o que está pronto na lista.${restam}`,
    };
  }

  const servico = escolherChaveDeServico(
    await gestao.pedir("chavesComSegredo", {
      ref: pedido.ref,
      consulta: { reveal: "true" },
    }),
  );
  if (servico === null) {
    throw new ErroDaCarga(
      "não achei a chave de serviço inteira da loja (a autorização da org central tem o escopo secrets:read?). Nada foi gravado.",
    );
  }
  const loja = clienteDaLoja({
    ref: pedido.ref,
    chave: servico.chave,
    tipo: servico.tipo,
    fetch: d.fetch,
    prazoMs: d.prazoMs,
  });
  await gravar(loja, plano.operacoes, preparadas, gravados);
  const ligados = plano.operacoes.filter((o) => o.tipo === "ligar").length;
  return {
    veredito: SIM,
    mensagem: `carga gravada: ${ligados} produto(s) ligados agora. Confira a loja em ${dominio}.${restam}`,
  };
}

/**
 * @param {{ lista: string, ref: string, assinatura?: string, gravar?: boolean,
 *   revisao?: boolean }} pedido
 * @returns {Promise<{ veredito: "SIM"|"NÃO"|"INCERTO", mensagem: string,
 *   gravados: string[], assinatura?: string }>}
 */
export async function carregarCatalogo(pedido, deps = {}) {
  const out = deps.out ?? ((linha) => console.log(linha));
  // o que veio da loja ou da lista não comanda o terminal
  const limpo = (linha) => linha.replace(/\p{Cc}/gu, " ");
  const gravados = [];
  const saida = {};
  try {
    const d = {
      fetch: deps.fetch ?? globalThis.fetch,
      cofre: deps.cofre ?? criarCofreDpapi(),
      agora: deps.agora ?? Date.now,
      lojasBrutas:
        deps.lojasBrutas ??
        (() => JSON.parse(readFileSync(CAMINHO_LOJAS, "utf8"))),
      prepararFoto: deps.prepararFoto ?? prepararComSharp,
      prazoMs: deps.prazoMs ?? PRAZO_PADRAO_MS,
      escrever: (linha) => out(limpo(linha)),
    };
    const r = await executar(pedido, d, gravados, saida);
    return { ...r, mensagem: limpo(r.mensagem), gravados, ...saida };
  } catch (e) {
    const incerto =
      e?.veredito === INCERTO || e?.codigo === ESTADO_DESCONHECIDO;
    const andamento =
      gravados.length > 0
        ? ` JÁ GRAVADO antes de parar: ${gravados.join(", ")}. Rode o ensaio de novo para ver o que falta (repetir não duplica); produto que ficou desligado só liga com --ligar-desligados e o número dele.`
        : "";
    return {
      veredito: incerto ? INCERTO : NAO,
      mensagem: limpo(`${textoSeguro(e)}${andamento}`),
      gravados,
      ...saida,
    };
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
  const r = await carregarCatalogo(pedido);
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
