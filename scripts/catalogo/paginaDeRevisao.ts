// A página que a lojista abre no celular para conferir o catálogo antes da
// carga: um cartão por produto, com o número fixo (é por ele que ela pede
// correção), a foto, o preço, de onde o preço saiu, o peso, as medidas, o
// código de barras e o que falta.
//
// Tudo o que vem da lista foi lido de PDF e foto: entra ESCAPADO. O que falta
// aparece como "FALTA", nunca como zero. Um arquivo só, sem script e sem
// endereço externo (as fotos vão embutidas), para poder ser enviado a ela.
//
// PURO: sem disco e sem rede.
import type { Item, ListaConferida } from "./listaDoCatalogo.ts";

export interface OpcoesDaPagina {
  /** a assinatura desta versão da lista */
  assinatura: string;
  /** caminho da foto (como está na lista) -> `data:image/...;base64,` */
  fotos: ReadonlyMap<string, string>;
}

const FOTO_EMBUTIDA =
  /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

const escapar = (texto: string): string =>
  texto.replace(/[&<>"']/g, (c) => ESCAPES.get(c) ?? "");

const reais = (valor: number): string =>
  `R$ ${valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** o número como vai ser gravado, com vírgula */
const numero = (valor: number): string => String(valor).replace(".", ",");

const falta = (o_que: string): string =>
  `<strong class="falta">FALTA ${o_que}</strong>`;

const linha = (classe: string, html: string): string =>
  `<p class="${classe}">${html}</p>`;

function fotosDoCartao(item: Item, fotos: ReadonlyMap<string, string>): string {
  const imagens = item.fotos.flatMap((caminho) => {
    const url = fotos.get(caminho) ?? "";
    return FOTO_EMBUTIDA.test(url)
      ? [`<img src="${url}" alt="Foto do produto ${item.numero}">`]
      : [];
  });
  return imagens.length > 0
    ? imagens.join("")
    : linha("aviso", "<strong>SEM FOTO</strong>");
}

function gradeDoCartao(item: Item): string {
  if (item.variacoes.length === 0) return "";
  const linhas = item.variacoes.map((v) => {
    const preco = v.faltaPreco
      ? falta("PREÇO")
      : v.preco === null
        ? "mesmo preço do produto"
        : reais(v.preco);
    const estoque = v.estoque === null ? falta("ESTOQUE") : `${v.estoque} un.`;
    const barras = v.codigoBarras
      ? ` · código de barras ${escapar(v.codigoBarras)}`
      : "";
    return `<li>${escapar(`${v.nome} ${v.valor}`)}: ${preco} · ${estoque}${barras}</li>`;
  });
  return `<ul>${linhas.join("")}</ul>`;
}

/** Peso, medidas e código de barras; o que falta já sai nos avisos. */
function embalagemDoCartao(item: Item): string {
  const medidas = [
    ["largura", item.larguraCm],
    ["altura", item.alturaCm],
    ["comprimento", item.comprimentoCm],
  ] as const;
  const informadas = medidas.flatMap(([nome, valor]) =>
    valor === null ? [] : [`${nome} ${numero(valor)} cm`],
  );
  return [
    item.pesoKg === null
      ? ""
      : linha("campo", `Peso: ${numero(item.pesoKg)} kg`),
    informadas.length === 0
      ? ""
      : linha("campo", `Medidas: ${informadas.join(", ")}`),
    item.codigoBarras === null
      ? ""
      : linha("campo", `Código de barras: ${escapar(item.codigoBarras)}`),
  ].join("");
}

function cartao(item: Item, fotos: ReadonlyMap<string, string>): string {
  const partes = [
    `<h2>Nº ${item.numero} · ${escapar(item.nome || "(sem nome)")}</h2>`,
  ];
  if (item.situacao !== "pronto") {
    partes.push(
      linha(
        "fora",
        `<strong>NÃO VAI PARA A LOJA</strong>: ${item.motivos.map(escapar).join("; ")}`,
      ),
    );
  }
  partes.push(fotosDoCartao(item, fotos));
  const de =
    item.precoOriginal === null ? "" : ` <s>${reais(item.precoOriginal)}</s>`;
  partes.push(
    linha(
      "preco",
      item.preco === null ? falta("PREÇO") : `${reais(item.preco)}${de}`,
    ),
  );
  if (item.fontePreco) {
    partes.push(linha("fonte", `Preço tirado de: ${escapar(item.fontePreco)}`));
  }
  partes.push(
    linha(
      "estoque",
      item.estoque === null ? falta("ESTOQUE") : `Estoque: ${item.estoque}`,
    ),
  );
  partes.push(gradeDoCartao(item));
  if (item.categoria) {
    partes.push(linha("campo", `Categoria: ${escapar(item.categoria)}`));
  }
  if (item.sku) partes.push(linha("campo", `Código: ${escapar(item.sku)}`));
  partes.push(embalagemDoCartao(item));
  if (item.descricao) {
    partes.push(linha("descricao", escapar(item.descricao)));
  }
  for (const aviso of item.avisos) {
    partes.push(linha("aviso", escapar(aviso)));
  }
  return `<article class="${item.situacao}">${partes.join("")}</article>`;
}

const ESTILO = [
  "body{margin:0 auto;max-width:640px;padding:12px;font:17px/1.45 system-ui,sans-serif;color:#18181b;background:#f4f4f5;overflow-wrap:anywhere}",
  "article{background:#fff;border:2px solid #e4e4e7;border-radius:12px;padding:12px;margin:12px 0}",
  "article.pendente,article.recusado{border-color:#dc2626}",
  "img{display:block;max-width:100%;height:auto;margin:8px 0;border-radius:8px}",
  "h1{font-size:22px}h2{font-size:19px;margin:0 0 8px}",
  ".preco{font-size:22px;font-weight:700}.preco s{font-size:16px;color:#71717a;font-weight:400}",
  ".falta,.fora{color:#b91c1c}.aviso{color:#92400e}.fonte{color:#52525b}",
  ".descricao{white-space:pre-line}",
].join("");

export function paginaDeRevisao(
  conferida: ListaConferida,
  { assinatura, fotos }: OpcoesDaPagina,
): string {
  const fora = conferida.itens.length - conferida.prontos.length;
  return [
    "<!doctype html>",
    '<html lang="pt-BR"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Conferir o catálogo</title><style>${ESTILO}</style></head><body>`,
    "<h1>Confira os produtos da sua loja</h1>",
    `<p>${conferida.prontos.length} prontos, ${fora} de fora. Se algo estiver errado, responda dizendo o número do produto.</p>`,
    ...conferida.erros.map((e) => linha("fora", escapar(e))),
    ...conferida.itens.map((item) => cartao(item, fotos)),
    `<p>Código desta versão: ${escapar(assinatura)}</p>`,
    "</body></html>",
  ].join("\n");
}
