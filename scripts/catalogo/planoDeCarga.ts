// O plano de carga: a lista aprovada + o que a loja tem hoje -> o que inserir,
// em ordem. Regras (plano 2026-12-08-carga-do-catalogo):
//  - só com a assinatura aprovada, na loja do `ref` que está na lista, sem
//    pedido e sem produto ou variação que não seja deste lote;
//  - exceção, SÓ em loja entregue por base (`entreguePorBase`): a lojista já
//    usa o painel, então pedido e produto dela (com a grade dele) viram aviso,
//    e o item da lista com o nome de um produto dela fica de fora;
//  - só INSERE o que não existe. Linha que existe e difere da lista para tudo
//    e diz a diferença: nada é sobrescrito;
//  - produto nasce desligado e liga depois de foto e grade. O que JÁ EXISTE
//    desligado pode ter sido desligado pela lojista: só é completado e ligado
//    se o número dele vier em `ligarDesligados`, a única mudança em linha
//    existente;
//  - id fixo por produto e nome de foto tirado do SHA-256: repetir não duplica.
//
// Com qualquer problema, nenhuma operação sai.
//
// PURO: sem disco e sem rede.
import { createHash } from "node:crypto";
import {
  nomeMarcado,
  nomesDasCopias,
} from "../../src/lib/piramide-da-foto-nomes.ts";
import { assinaturaDaLista } from "./assinaturaDaLista.ts";
import { chaveDaCategoria, slugDaCategoria } from "./categoriaDoCatalogo.ts";
import { conferirLista } from "./listaDoCatalogo.ts";
import type { Item, ListaConferida } from "./listaDoCatalogo.ts";

export type Linha = Record<string, unknown>;

export interface EstadoDaLoja {
  /** a reserva de entrega desta loja está pronta (quem lê é o comando) */
  entreguePorBase: boolean;
  temPedido: boolean;
  produtos: Linha[];
  variacoes: Linha[];
  categorias: Linha[];
}

export type Operacao =
  | { tipo: "categoria"; linha: Linha }
  | {
      tipo: "foto";
      numero: number;
      caminho: string;
      sha256: string;
      base: string;
    }
  | { tipo: "produto"; numero: number; linha: Linha }
  | { tipo: "variacao"; numero: number; linha: Linha }
  | {
      tipo: "ligar";
      numero: number;
      id: string;
      /** arquivos do balde que têm de existir antes de ligar */
      arquivos: string[];
      /** variações que têm de existir antes de ligar */
      variacoes: string[];
    };

export interface Plano {
  problemas: string[];
  operacoes: Operacao[];
  avisos: string[];
  /** já estão na loja, desligados, e o plano não os toca */
  desligados: { numero: number; nome: string }[];
  /** ficam de fora: a lojista já tem no painel um produto com este nome */
  repetidos: { numero: number; nome: string; noPainel: string }[];
  conferida: ListaConferida;
}

/** Um uuid (versão 8) tirado do conteúdo: o mesmo pedido, o mesmo id. */
function idFixo(...partes: (string | number)[]): string {
  const h = createHash("sha256").update(partes.join("\n")).digest("hex");
  const variante = ((Number.parseInt(h.charAt(16), 16) & 3) | 8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variante}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const idDoProduto = (ref: string, numero: number): string =>
  idFixo("produto", ref, numero);

const idDaVariacao = (
  ref: string,
  numero: number,
  nome: string,
  valor: string,
): string =>
  idFixo("variacao", ref, numero, nome.toLowerCase(), valor.toLowerCase());

const texto = (v: unknown): string =>
  v === null || v === undefined ? "" : String(v);
const centavos = (v: unknown): number | null =>
  v === null || v === undefined ? null : Math.round(Number(v) * 100);

const NUMERICOS_EM_DINHEIRO = new Set([
  "preco_venda",
  "preco_original",
  "price_override",
]);

/** Os campos de `esperada` que a linha do banco tem diferentes. */
function diferencas(esperada: Linha, existente: Linha): string[] {
  return Object.entries(esperada).flatMap(([campo, valor]) => {
    // `ativo` do produto tem regra própria (ligar); o resto se compara
    if (campo === "id" || campo === "ativo") return [];
    const atual = Reflect.get(existente, campo);
    let igual: boolean;
    if (NUMERICOS_EM_DINHEIRO.has(campo)) {
      igual = centavos(atual) === centavos(valor);
    } else if (Array.isArray(valor)) {
      igual = JSON.stringify(atual ?? []) === JSON.stringify(valor);
    } else {
      igual = texto(atual) === texto(valor);
    }
    return igual
      ? []
      : [
          `${campo}: na loja ${JSON.stringify(atual ?? null)}, na lista ${JSON.stringify(valor)}`,
        ];
  });
}

interface FotoDoItem {
  caminho: string;
  sha256: string;
  base: string;
  arquivos: string[];
  url: string;
}

function fotosDoItem(
  item: Item,
  ref: string,
  fotos: ReadonlyMap<string, string>,
): FotoDoItem[] {
  return item.fotos.map((caminho) => {
    const sha256 = fotos.get(caminho) ?? "";
    const base = idFixo("foto", idDoProduto(ref, item.numero), sha256);
    const original = nomeMarcado(base, "w", "jpg");
    return {
      caminho,
      sha256,
      base,
      arquivos: [...(nomesDasCopias(original) ?? []), original],
      url: `https://${ref}.supabase.co/storage/v1/object/public/products/${original}`,
    };
  });
}

function linhaDoProduto(
  item: Item,
  ref: string,
  categoria: string | null,
  urls: string[],
): Linha {
  const medidas = Object.entries({
    peso_kg: item.pesoKg,
    largura_cm: item.larguraCm,
    altura_cm: item.alturaCm,
    comprimento_cm: item.comprimentoCm,
    // ausente fica de fora: o banco aplica o padrão do frete
  }).filter(([, valor]) => valor !== null);
  return {
    id: idDoProduto(ref, item.numero),
    nome: item.nome,
    descricao: item.descricao,
    categoria,
    codigo: item.sku,
    codigo_barras: item.codigoBarras,
    preco_venda: item.preco,
    preco_original: item.precoOriginal,
    estoque: item.estoque,
    imagem_url: urls.at(0) ?? null,
    imagem_urls: urls,
    ativo: false,
    ...Object.fromEntries(medidas),
  };
}

function linhasDasVariacoes(item: Item, ref: string): Linha[] {
  return item.variacoes.map((v) => ({
    id: idDaVariacao(ref, item.numero, v.nome, v.valor),
    product_id: idDoProduto(ref, item.numero),
    name: v.nome,
    value: v.valor,
    sku: v.sku,
    codigo_barras: v.codigoBarras,
    stock_increment: v.estoque,
    // null = o checkout cobra o preço do produto
    price_override: v.preco,
    active: true,
  }));
}

/** O que há na loja e não é deste lote. */
function conteudoAlheio(
  conferida: ListaConferida,
  ref: string,
  estado: EstadoDaLoja,
): { produtos: Linha[]; variacoes: Linha[] } {
  const produtos = new Set(
    conferida.itens.map((i) => idDoProduto(ref, i.numero)),
  );
  const variacoes = new Set(
    conferida.itens.flatMap((i) =>
      i.variacoes.map((v) => idDaVariacao(ref, i.numero, v.nome, v.valor)),
    ),
  );
  return {
    produtos: estado.produtos.filter((p) => !produtos.has(texto(p.id))),
    variacoes: estado.variacoes.filter((v) => !variacoes.has(texto(v.id))),
  };
}

const foraDoLote = (p: Linha): string =>
  `a loja já tem um produto fora deste lote: "${texto(p.nome)}"`;
const variacaoForaDoLote = (v: Linha): string =>
  `a loja já tem uma variação fora deste lote: "${texto(v.name)} ${texto(v.value)}"`;

/** "É o mesmo produto": caixa, acento, espaço e pontuação não separam. */
const chaveDoNome = (nome: string): string =>
  slugDaCategoria(nome) || nome.trim().toLowerCase();

/** SKU e código de barras do que vai entrar que já são de outra linha. */
function codigosJaUsados(
  itens: Item[],
  ref: string,
  estado: EstadoDaLoja,
): string[] {
  const chave = (v: unknown) => texto(v).trim().toLowerCase();
  const donos = (pares: [unknown, unknown][]) => {
    const mapa = new Map<string, Set<string>>();
    for (const [codigo, id] of pares) {
      if (chave(codigo) === "") continue;
      const ids = mapa.get(chave(codigo)) ?? new Set<string>();
      mapa.set(chave(codigo), ids.add(texto(id)));
    }
    return mapa;
  };
  const skus = donos([
    ...estado.produtos.map((p): [unknown, unknown] => [p.codigo, p.id]),
    ...estado.variacoes.map((v): [unknown, unknown] => [v.sku, v.id]),
  ]);
  const barras = donos(
    [...estado.produtos, ...estado.variacoes].map((l): [unknown, unknown] => [
      l.codigo_barras,
      l.id,
    ]),
  );
  const problemas: string[] = [];
  const conferir = (
    rotulo: string,
    codigo: string | null,
    id: string,
    mapa: Map<string, Set<string>>,
  ) => {
    if (codigo === null) return;
    if ([...(mapa.get(chave(codigo)) ?? [])].some((dono) => dono !== id)) {
      problemas.push(`${rotulo} ${codigo} já é de outro item no banco da loja`);
    }
  };
  for (const item of itens) {
    const id = idDoProduto(ref, item.numero);
    conferir("o SKU", item.sku, id, skus);
    conferir("o código de barras", item.codigoBarras, id, barras);
    for (const v of item.variacoes) {
      const idV = idDaVariacao(ref, item.numero, v.nome, v.valor);
      conferir("o SKU", v.sku, idV, skus);
      conferir("o código de barras", v.codigoBarras, idV, barras);
    }
  }
  return problemas;
}

export function planoDeCarga({
  lista,
  fotos,
  assinaturaAprovada,
  ref,
  estado,
  ligarDesligados = [],
}: {
  lista: unknown;
  /** caminho (como está na lista) -> SHA-256 do arquivo */
  fotos: ReadonlyMap<string, string>;
  assinaturaAprovada: string;
  /** a loja onde se vai gravar (`--ref`) */
  ref: string;
  estado: EstadoDaLoja;
  /** números dos itens que, já na loja e desligados, são completados e ligados */
  ligarDesligados?: readonly number[];
}): Plano {
  const conferida = conferirLista(lista);
  const avisos = conferida.itens.flatMap((i) =>
    i.avisos.map((aviso) => `nº ${i.numero}: ${aviso}`),
  );
  const parar = (problemas: string[]): Plano => ({
    problemas,
    operacoes: [],
    avisos,
    desligados: [],
    repetidos: [],
    conferida,
  });

  if (conferida.erros.length > 0) return parar(conferida.erros);
  if (conferida.ref !== ref) {
    return parar([
      `a lista é da loja ${conferida.ref}, e o --ref é ${ref}: não é a mesma`,
    ]);
  }
  if (assinaturaDaLista(lista, fotos) !== assinaturaAprovada) {
    return parar([
      "a lista (ou uma foto) mudou depois da aprovação: a assinatura não é a aprovada",
    ]);
  }
  const entregue = estado.entreguePorBase === true;
  if (estado.temPedido) {
    if (!entregue) {
      return parar([
        "a loja já tem pedido: o carregador só entra em loja nova",
      ]);
    }
    avisos.push(
      "a loja já tem pedido (loja entregue: a carga segue e não toca nele)",
    );
  }

  const produtos = new Map(estado.produtos.map((p) => [texto(p.id), p]));
  const alheio = conteudoAlheio(conferida, ref, estado);
  const recusasDoAlheio: string[] = [];
  /** nome -> como está escrito no produto do painel (apagado não conta) */
  const doPainel = new Map<string, string>();
  if (entregue) {
    for (const p of alheio.produtos) {
      if (p.deleted_at) continue;
      avisos.push(`${foraDoLote(p)} (fica como está)`);
      doPainel.set(chaveDoNome(texto(p.nome)), texto(p.nome));
    }
    // a grade do produto do painel é dele; estranha num produto DO LOTE recusa
    const alheios = new Set(alheio.produtos.map((p) => texto(p.id)));
    recusasDoAlheio.push(
      ...alheio.variacoes
        .filter((v) => !alheios.has(texto(v.product_id)))
        .map(variacaoForaDoLote),
    );
  } else {
    recusasDoAlheio.push(
      ...alheio.produtos.map(foraDoLote),
      ...alheio.variacoes.map(variacaoForaDoLote),
    );
  }

  // o do lote já ligado não fica "de fora" (nada nele muda); o apagado segue
  // para a recusa de sempre
  const repetidos: Plano["repetidos"] = conferida.prontos.flatMap((i) => {
    const noPainel = doPainel.get(chaveDoNome(i.nome));
    const doLote = produtos.get(idDoProduto(ref, i.numero));
    return noPainel === undefined ||
      doLote?.ativo === true ||
      doLote?.deleted_at
      ? []
      : [{ numero: i.numero, nome: i.nome, noPainel }];
  });
  const deFora = new Set(repetidos.map((r) => r.numero));
  const aCarregar = conferida.prontos.filter((i) => !deFora.has(i.numero));

  const prontos = new Set(conferida.prontos.map((i) => i.numero));
  const problemas = [
    ...ligarDesligados
      .filter((n) => !prontos.has(n))
      .map(
        (n) => `--ligar-desligados: o nº ${n} não é item pronto desta lista`,
      ),
    ...recusasDoAlheio,
    ...codigosJaUsados(aCarregar, ref, estado),
  ];
  const operacoes: Operacao[] = [];
  const desligados: Plano["desligados"] = [];

  // categorias: reaproveita pelo endereço; cria a que falta
  const categorias = new Map<string, string>();
  const nomeDaCategoria = (pedida: string | null): string | null => {
    if (pedida === null) return null;
    const slug = slugDaCategoria(pedida);
    const jaVista = categorias.get(slug);
    if (jaVista !== undefined) return jaVista;
    const existente =
      estado.categorias.find(
        (c) => (texto(c.slug) || slugDaCategoria(texto(c.nome))) === slug,
      ) ??
      estado.categorias.find(
        (c) => chaveDaCategoria(texto(c.nome)) === chaveDaCategoria(pedida),
      );
    const nome = existente ? texto(existente.nome) : pedida;
    if (!existente) {
      operacoes.push({
        tipo: "categoria",
        linha: { id: idFixo("categoria", ref, slug), nome, slug, ativo: true },
      });
    } else if (existente.ativo === false) {
      avisos.push(`a categoria "${nome}" está escondida na loja`);
    }
    categorias.set(slug, nome);
    return nome;
  };
  const categoriaDe = new Map(
    aCarregar.map((i) => [i.numero, nomeDaCategoria(i.categoria)]),
  );

  const variacoes = new Map(estado.variacoes.map((v) => [texto(v.id), v]));

  for (const item of conferida.itens) {
    const id = idDoProduto(ref, item.numero);
    const existente = produtos.get(id);
    const quem = `nº ${item.numero} "${item.nome}"`;
    if (item.situacao !== "pronto") {
      if (existente) {
        problemas.push(
          `${quem} já está na loja, mas na lista está ${item.situacao}: ${item.motivos.join("; ")}`,
        );
      }
      continue;
    }
    if (deFora.has(item.numero)) continue;

    const imagens = fotosDoItem(item, ref, fotos);
    const linha = linhaDoProduto(
      item,
      ref,
      categoriaDe.get(item.numero) ?? null,
      imagens.map((f) => f.url),
    );
    const grade = linhasDasVariacoes(item, ref);

    if (existente) {
      if (existente.deleted_at) {
        problemas.push(`${quem} foi apagado no painel da loja`);
        continue;
      }
      problemas.push(
        ...diferencas(linha, existente).map((d) => `${quem}: ${d}`),
      );
    } else {
      for (const { caminho, sha256, base } of imagens) {
        operacoes.push({
          tipo: "foto",
          numero: item.numero,
          caminho,
          sha256,
          base,
        });
      }
      operacoes.push({ tipo: "produto", numero: item.numero, linha });
    }

    // desligado que já estava lá: sem o pedido, nem grade nem ligar
    const intocado =
      existente !== undefined &&
      existente.ativo !== true &&
      !ligarDesligados.includes(item.numero);

    for (const variacao of grade) {
      const atual = variacoes.get(texto(variacao.id));
      const nome = `${texto(variacao.name)} ${texto(variacao.value)}`;
      if (atual) {
        problemas.push(
          ...diferencas(variacao, atual).map(
            (d) => `${quem}, variação ${nome}: ${d}`,
          ),
        );
      } else if (existente?.ativo === true) {
        problemas.push(
          `${quem} está ligado na loja sem a variação ${nome} (apagada no painel?)`,
        );
      } else if (!intocado) {
        operacoes.push({
          tipo: "variacao",
          numero: item.numero,
          linha: variacao,
        });
      }
    }

    if (intocado) {
      desligados.push({ numero: item.numero, nome: item.nome });
    } else if (existente?.ativo !== true) {
      operacoes.push({
        tipo: "ligar",
        numero: item.numero,
        id,
        arquivos: imagens.flatMap((f) => f.arquivos),
        variacoes: grade.map((v) => texto(v.id)),
      });
    }
  }

  return problemas.length > 0
    ? parar(problemas)
    : { problemas, operacoes, avisos, desligados, repetidos, conferida };
}
