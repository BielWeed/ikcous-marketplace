// A lista do catálogo: o que a IA leu do PDF ou das fotos da loja, antes de a
// lojista aprovar (plano 2026-12-08-carga-do-catalogo).
//
// Forma: { "ref": "<20 letras do projeto da loja>", "produtos": [ {
//   numero, nome, descricao?, categoria?, preco, precoOriginal?, fontePreco?,
//   estoque?, sku?, codigoBarras?, fotos?, pesoKg?, larguraCm?, alturaCm?,
//   comprimentoCm?, variacoes?: [ { nome, valor, estoque, preco?, sku?,
//   codigoBarras? } ] } ] }
//
// Cada item sai "pronto", "pendente" (falta preço ou estoque) ou "recusado"
// (dado contraditório). Só o pronto vai para a loja. Nada aqui inventa preço
// nem estoque: preço ausente, zero ou ambíguo fica `null`, e o preço chega como
// TEXTO, porque o JSON lê 1.300 (mil e trezentos) como 1.3 sem avisar.
//
// PURO: sem disco e sem rede.
import {
  REGEX_CODIGO_BARRAS,
  normalizarCodigoBarras,
} from "../../src/lib/codigo-de-barras.ts";
import { acimaDoTetoDePreco } from "../../src/utils/teto-de-preco.ts";
import { TruthGate } from "../../src/utils/truth_gate.ts";
import { erroDaCategoria } from "./categoriaDoCatalogo.ts";

export type Situacao = "pronto" | "pendente" | "recusado";

export interface Variacao {
  nome: string;
  valor: string;
  estoque: number | null;
  /** `null` = herda o preço do produto (ou falta, ver `faltaPreco`). */
  preco: number | null;
  faltaPreco: boolean;
  sku: string | null;
  codigoBarras: string | null;
}

export interface Item {
  numero: number;
  situacao: Situacao;
  motivos: string[];
  avisos: string[];
  /** algum preço (do produto, o "de" ou de variação) falta ou é ambíguo */
  faltaPreco: boolean;
  nome: string;
  descricao: string | null;
  categoria: string | null;
  preco: number | null;
  precoOriginal: number | null;
  fontePreco: string | null;
  estoque: number | null;
  sku: string | null;
  codigoBarras: string | null;
  fotos: string[];
  pesoKg: number | null;
  larguraCm: number | null;
  alturaCm: number | null;
  comprimentoCm: number | null;
  variacoes: Variacao[];
}

export interface ListaConferida {
  ref: string | null;
  /** erro da lista inteira: com qualquer um, nada fica pronto */
  erros: string[];
  itens: Item[];
  prontos: Item[];
  faltamPrecos: Item[];
}

const RE_REF = /^[a-z]{20}$/;
const CAMPOS_DA_LISTA = new Set(["ref", "produtos"]);
const CAMPOS_DO_PRODUTO = new Set([
  "numero",
  "nome",
  "descricao",
  "categoria",
  "preco",
  "precoOriginal",
  "fontePreco",
  "estoque",
  "sku",
  "codigoBarras",
  "fotos",
  "pesoKg",
  "larguraCm",
  "alturaCm",
  "comprimentoCm",
  "variacoes",
]);
const CAMPOS_DA_VARIACAO = new Set([
  "nome",
  "valor",
  "estoque",
  "preco",
  "sku",
  "codigoBarras",
]);
/** Acima disto, peso (kg) ou medida (cm) é erro de digitação. */
const TETO_DE_PESO_E_MEDIDA = 1000;
/** o maior valor da coluna `integer` do banco */
const TETO_DE_ESTOQUE = 2_147_483_647;

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const ausente = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === "string" && v.trim() === "");

export type PrecoLido = { valor: number } | { valor: null; motivo: string };

/** O preço em reais, só quando o texto não deixa dúvida. */
export function lerPreco(bruto: unknown): PrecoLido {
  if (ausente(bruto)) return { valor: null, motivo: "preço ausente" };
  if (typeof bruto !== "string") {
    return {
      valor: null,
      motivo: 'o preço precisa vir como texto entre aspas, ex.: "49,90"',
    };
  }
  const t = bruto.trim().replace(/^R\$\s*/i, "");
  let normal: string | null = null;
  if (/^\d+$/.test(t)) normal = t;
  else if (/^\d+[.,]\d{1,2}$/.test(t)) normal = t.replace(",", ".");
  // eslint-disable-next-line security/detect-unsafe-regex -- grupos de tamanho fixo separados por ponto: sem retrocesso que cresça.
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(t))
    normal = t.replaceAll(".", "").replace(",", ".");
  if (normal === null) {
    return { valor: null, motivo: `preço ambíguo ou ilegível: "${t}"` };
  }
  const valor = Number(normal);
  if (!(valor > 0)) {
    return { valor: null, motivo: "o preço precisa ser maior que zero" };
  }
  return { valor };
}

interface Problemas {
  recusas: string[];
  pendencias: string[];
}

function lerTexto(v: unknown, campo: string, p: Problemas): string | null {
  if (ausente(v)) return null;
  if (typeof v !== "string") {
    p.recusas.push(`${campo} precisa ser texto`);
    return null;
  }
  return v.trim();
}

function cabeNoBanco(n: number, de: string, p: Problemas): number | null {
  if (n <= TETO_DE_ESTOQUE) return n;
  p.recusas.push(`estoque ${de} passa do máximo de ${TETO_DE_ESTOQUE}`);
  return null;
}

function lerEstoque(v: unknown, de: string, p: Problemas): number | null {
  if (ausente(v)) {
    p.pendencias.push(`falta o estoque ${de}`);
    return null;
  }
  const n = typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) {
    p.recusas.push(`estoque ${de} precisa ser um número inteiro, 0 ou mais`);
    return null;
  }
  return cabeNoBanco(n, de, p);
}

function lerMedida(v: unknown, campo: string, p: Problemas): number | null {
  if (ausente(v)) return null;
  if (typeof v !== "number" || !(v > 0 && v <= TETO_DE_PESO_E_MEDIDA)) {
    p.recusas.push(`${campo} precisa ser um número maior que zero`);
    return null;
  }
  return v;
}

function lerCodigo(v: unknown, p: Problemas): string | null {
  const texto = lerTexto(v, "codigoBarras", p);
  if (texto === null) return null;
  const codigo = normalizarCodigoBarras(texto);
  if (!REGEX_CODIGO_BARRAS.test(codigo)) {
    p.recusas.push("código de barras fora do formato do painel");
    return null;
  }
  return codigo;
}

function conferirCampos(o: Objeto, aceitos: Set<string>, p: Problemas): void {
  for (const campo of Object.keys(o)) {
    if (!aceitos.has(campo)) p.recusas.push(`campo desconhecido: ${campo}`);
  }
}

/** Preço opcional (o "de" e o da variação): ausente é diferente de ilegível. */
function precoOpcional(
  v: unknown,
  de: string,
  p: Problemas,
): { valor: number | null; falta: boolean } {
  if (ausente(v)) return { valor: null, falta: false };
  const lido = lerPreco(v);
  if (lido.valor === null) {
    p.pendencias.push(`${de}: ${lido.motivo}`);
    return { valor: null, falta: true };
  }
  if (acimaDoTetoDePreco(lido.valor)) {
    p.recusas.push(`${de} passa do máximo de R$ 9.999.999,99`);
  }
  return { valor: lido.valor, falta: false };
}

function lerVariacao(v: unknown, p: Problemas): Variacao | null {
  if (!ehObjeto(v)) {
    p.recusas.push("variação fora do formato");
    return null;
  }
  conferirCampos(v, CAMPOS_DA_VARIACAO, p);
  const nome = lerTexto(v.nome, "nome da variação", p) ?? "";
  const valor = lerTexto(v.valor, "valor da variação", p) ?? "";
  if (nome === "" || valor === "") {
    p.recusas.push("variação sem nome ou sem valor");
  }
  const de = `da variação ${nome} ${valor}`.trim();
  const preco = precoOpcional(v.preco, `preço ${de}`, p);
  return {
    nome,
    valor,
    estoque: lerEstoque(v.estoque, de, p),
    preco: preco.valor,
    faltaPreco: preco.falta,
    sku: lerTexto(v.sku, "sku", p),
    codigoBarras: lerCodigo(v.codigoBarras, p),
  };
}

function lerVariacoes(v: unknown, p: Problemas): Variacao[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    p.recusas.push("variacoes precisa ser uma lista");
    return [];
  }
  const variacoes = v.flatMap((bruta) => lerVariacao(bruta, p) ?? []);
  const vistas = new Set<string>();
  for (const { nome, valor } of variacoes) {
    const chave = `${nome.toLowerCase()}\n${valor.toLowerCase()}`;
    if (vistas.has(chave)) {
      p.recusas.push(`variação repetida: ${nome} ${valor}`);
    }
    vistas.add(chave);
  }
  return variacoes;
}

/** Só caminho relativo, dentro da pasta da lista. */
function caminhoDeFoto(f: unknown): f is string {
  if (typeof f !== "string" || f.trim() !== f || f === "") return false;
  if (f.includes("\\") || f.includes(":") || f.startsWith("/")) return false;
  return f.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

function lerFotos(v: unknown, p: Problemas): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every(caminhoDeFoto)) {
    p.recusas.push(
      "fotos precisa ser uma lista de caminhos dentro da pasta da lista",
    );
    return [];
  }
  if (new Set(v).size !== v.length) p.recusas.push("foto repetida");
  return [...v];
}

function avisoDeFrete(item: Item): string | null {
  const semPeso = item.pesoKg === null;
  const semMedida =
    item.larguraCm === null ||
    item.alturaCm === null ||
    item.comprimentoCm === null;
  const semNenhuma =
    item.larguraCm === null &&
    item.alturaCm === null &&
    item.comprimentoCm === null;
  if (semPeso && semNenhuma) {
    return "FALTA peso (o frete vai calcular 300 g, 15x15x15)";
  }
  if (semPeso) return "FALTA peso (o frete vai calcular 300 g)";
  if (semMedida) {
    return "FALTA medidas (o frete vai calcular 15 cm no que faltar)";
  }
  return null;
}

/** A TruthGate escreve no console a cada conferência; no terminal é ruído. */
function semRuido<T>(fn: () => T): T {
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.log = log;
    console.error = error;
  }
}

function conferirNaTruthGate(item: Item, p: Problemas): void {
  try {
    semRuido(() => {
      TruthGate.verifyProductAxiom(
        {
          name: item.nome,
          price: item.preco,
          stock: item.estoque,
          originalPrice: item.precoOriginal,
        },
        { mode: "create" },
      );
      for (const v of item.variacoes) {
        TruthGate.verifyVariantAxiom({
          name: v.nome,
          value: v.valor,
          stockIncrement: v.estoque,
          priceOverride: v.preco,
        });
      }
    });
  } catch (e) {
    p.recusas.push(e instanceof Error ? e.message : "recusado pela TruthGate");
  }
}

function lerItem(o: Objeto, numero: number): Item & Problemas {
  const p: Problemas = { recusas: [], pendencias: [] };
  conferirCampos(o, CAMPOS_DO_PRODUTO, p);
  const nome = lerTexto(o.nome, "nome", p) ?? "";
  if (nome === "") p.recusas.push("produto sem nome");

  const lido = lerPreco(o.preco);
  if (lido.valor === null) p.pendencias.push(`falta o preço: ${lido.motivo}`);
  else if (acimaDoTetoDePreco(lido.valor)) {
    p.recusas.push("preço passa do máximo de R$ 9.999.999,99");
  }
  const original = precoOpcional(o.precoOriginal, 'preço "de"', p);
  if (
    original.valor !== null &&
    lido.valor !== null &&
    original.valor <= lido.valor
  ) {
    p.recusas.push('o preço "de" precisa ser maior que o preço de venda');
  }

  let categoria = lerTexto(o.categoria, "categoria", p);
  if (categoria !== null) {
    const erro = erroDaCategoria(categoria);
    if (erro) p.recusas.push(erro);
    categoria = categoria.replace(/\s+/g, " ");
  }

  const variacoes = lerVariacoes(o.variacoes, p);
  const avisos: string[] = [];
  let estoque: number | null;
  if (variacoes.length > 0) {
    // com grade, o estoque do produto é a soma das variações ligadas
    // (src/utils/estoque-das-variacoes.ts); aqui todas nascem ligadas
    estoque = variacoes.every((v) => v.estoque !== null)
      ? cabeNoBanco(
          variacoes.reduce((soma, v) => soma + (v.estoque ?? 0), 0),
          "somado das variações",
          p,
        )
      : null;
    if (!ausente(o.estoque) && Number(o.estoque) !== estoque) {
      avisos.push(
        `o estoque solto (${String(o.estoque)}) foi ignorado: com grade vale a soma das variações`,
      );
    }
  } else {
    estoque = lerEstoque(o.estoque, "do produto", p);
  }

  const item: Item & Problemas = {
    numero,
    situacao: "pronto",
    motivos: [],
    avisos,
    faltaPreco:
      lido.valor === null ||
      original.falta ||
      variacoes.some((v) => v.faltaPreco),
    nome,
    descricao: lerTexto(o.descricao, "descricao", p),
    categoria,
    preco: lido.valor,
    precoOriginal: original.valor,
    fontePreco: lerTexto(o.fontePreco, "fontePreco", p),
    estoque,
    sku: lerTexto(o.sku, "sku", p),
    codigoBarras: lerCodigo(o.codigoBarras, p),
    fotos: lerFotos(o.fotos, p),
    pesoKg: lerMedida(o.pesoKg, "pesoKg", p),
    larguraCm: lerMedida(o.larguraCm, "larguraCm", p),
    alturaCm: lerMedida(o.alturaCm, "alturaCm", p),
    comprimentoCm: lerMedida(o.comprimentoCm, "comprimentoCm", p),
    variacoes,
    ...p,
  };
  const frete = avisoDeFrete(item);
  if (frete) avisos.push(frete);
  if (p.recusas.length === 0 && p.pendencias.length === 0) {
    conferirNaTruthGate(item, p);
  }
  return item;
}

/** SKU e código de barras valem na loja inteira: repetiu, todos saem. */
function recusarRepetidos(
  itens: (Item & Problemas)[],
  rotulo: string,
  ler: (i: Item | Variacao) => string | null,
): void {
  const donos = new Map<string, (Item & Problemas)[]>();
  for (const item of itens) {
    for (const parte of [item, ...item.variacoes]) {
      const valor = ler(parte);
      if (valor === null) continue;
      const chave = valor.toLowerCase();
      donos.set(chave, [...(donos.get(chave) ?? []), item]);
    }
  }
  for (const [chave, envolvidos] of donos) {
    if (envolvidos.length < 2) continue;
    for (const item of new Set(envolvidos)) {
      item.recusas.push(`${rotulo} repetido: ${chave}`);
    }
  }
}

export function conferirLista(lista: unknown): ListaConferida {
  const erros: string[] = [];
  const itens: (Item & Problemas)[] = [];
  let ref: string | null = null;

  if (!ehObjeto(lista)) {
    erros.push("a lista precisa ser um objeto com ref e produtos");
  } else {
    for (const campo of Object.keys(lista)) {
      if (!CAMPOS_DA_LISTA.has(campo)) {
        erros.push(`campo desconhecido na lista: ${campo}`);
      }
    }
    if (typeof lista.ref === "string" && RE_REF.test(lista.ref)) {
      ref = lista.ref;
    } else {
      erros.push("a lista precisa do ref da loja (20 letras minúsculas)");
    }
    const produtos = lista.produtos;
    if (!Array.isArray(produtos) || produtos.length === 0) {
      erros.push("a lista não tem produtos");
    } else {
      const numeros = new Set<number>();
      for (const [posicao, o] of produtos.entries()) {
        const numero = ehObjeto(o) ? o.numero : undefined;
        if (
          !ehObjeto(o) ||
          typeof numero !== "number" ||
          !Number.isSafeInteger(numero) ||
          numero < 1
        ) {
          erros.push(`o ${posicao + 1}º produto está sem o número fixo dele`);
          continue;
        }
        if (numeros.has(numero)) erros.push(`número repetido: ${numero}`);
        numeros.add(numero);
        itens.push(lerItem(o, numero));
      }
    }
  }

  recusarRepetidos(itens, "SKU", (i) => i.sku);
  recusarRepetidos(itens, "código de barras", (i) => i.codigoBarras);

  const conferidos: Item[] = itens
    .map(({ recusas, pendencias, ...item }) => ({
      ...item,
      situacao: (recusas.length > 0
        ? "recusado"
        : pendencias.length > 0
          ? "pendente"
          : "pronto") as Situacao,
      motivos: [...recusas, ...pendencias],
    }))
    .sort((a, b) => a.numero - b.numero);

  return {
    ref,
    erros,
    itens: conferidos,
    prontos:
      erros.length > 0 ? [] : conferidos.filter((i) => i.situacao === "pronto"),
    faltamPrecos: conferidos.filter((i) => i.faltaPreco),
  };
}
