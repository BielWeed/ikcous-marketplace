/** HEIC/HEIF (iPhone/Samsung): o navegador não abre, então não dá para reduzir. */
export const ehHeic = (f: File) =>
  /^image\/hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);

/**
 * GIF pode ser animado: o canvas só guarda o 1º quadro, então ele NÃO é
 * reduzido no envio (`redimensionarImagem`) e sobe como veio. Como não dá para
 * encolher, o peso é barrado antes, aqui — vai inteiro ao celular da cliente.
 */
export const TETO_DE_GIF = 3 * 1024 * 1024;

const ehGif = (f: File) =>
  f.type === "image/gif" ||
  ((!f.type || f.type === "application/octet-stream") &&
    /\.gif$/i.test(f.name));

/**
 * O arquivo é uma imagem? Sem tipo (ou tipo genérico), vale a extensão; PDF,
 * planilha e vídeo nunca passam. É o mesmo teste do envio de foto, para quem
 * só precisa saber "é imagem?" antes de entregar o arquivo a esse envio.
 */
export const ehImagem = (f: File) =>
  f.type && f.type !== "application/octet-stream"
    ? f.type.startsWith("image/")
    : /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name);

const TIPO_DA_EXTENSAO: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

/**
 * A foto com o tipo deduzido da extensão, quando chegou sem tipo (ou com tipo
 * genérico). Compressão, redimensionamento e miniaturas só olham o tipo: sem
 * ele, a foto subia crua. Com tipo declarado (ou extensão fora da lista, como
 * HEIC), devolve o PRÓPRIO arquivo. Chamar só depois de `recusaDeFoto`.
 */
export function comTipoDaExtensao(f: File): File {
  if (f.type && f.type !== "application/octet-stream") return f;
  const tipo = TIPO_DA_EXTENSAO[f.name.split(".").pop()?.toLowerCase() ?? ""];
  if (!tipo) return f;
  return new File([f], f.name, { type: tipo, lastModified: f.lastModified });
}

/**
 * Por que o arquivo NÃO pode virar foto (produto, banner), ou `null` se pode.
 * Sem tipo (ou tipo genérico), vale a extensão; PDF, planilha e vídeo nunca passam.
 */
export function recusaDeFoto(f: File): string | null {
  if (ehHeic(f)) {
    return `Não conseguimos abrir a foto "${f.name}". Salve como JPG ou PNG e tente de novo.`;
  }
  if (!ehImagem(f)) {
    return "Esse arquivo não é uma foto. Envie JPG, PNG ou WebP.";
  }
  if (ehGif(f) && f.size > TETO_DE_GIF) {
    return `O arquivo "${f.name}" excede o tamanho limite de 3 MB para GIF. Envie uma imagem menor.`;
  }
  if (f.size > 12 * 1024 * 1024) {
    return `O arquivo "${f.name}" excede o tamanho limite de 12 MB. Envie uma imagem menor.`;
  }
  return null;
}
