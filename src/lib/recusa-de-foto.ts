/** HEIC/HEIF (iPhone/Samsung): precisa ser decodificado e convertido para JPEG antes de subir. */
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

const ehSvg = (f: File) =>
  /^image\/svg/i.test(f.type.trim()) || /\.svg$/i.test(f.name);

/**
 * O arquivo é uma imagem? Sem tipo (ou tipo genérico), vale a extensão; PDF,
 * planilha, vídeo e SVG nunca passam. É o mesmo teste do envio de foto, para
 * quem só precisa saber "é imagem?" antes de entregar o arquivo a esse envio.
 */
export const ehImagem = (f: File) =>
  !ehSvg(f) &&
  (f.type && f.type !== "application/octet-stream"
    ? f.type.startsWith("image/")
    : /\.(jpe?g|png|webp|gif|avif)$/i.test(f.name));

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

const LADO_MAXIMO_HEIC = 1600;
const QUALIDADE_JPEG_HEIC = 0.85;

function nomeComExtensaoJpg(nome: string): string {
  if (/\.jpe?g$/i.test(nome)) return nome;
  const base = nome.replace(/\.[^./\\]+$/, "");
  return `${base || "foto"}.jpg`;
}

interface ImagemDecodificada {
  fonte: CanvasImageSource;
  largura: number;
  altura: number;
  liberar(): void;
}

const PRAZO_DA_DECODIFICACAO_MS = 20_000;

async function decodificarImagem(
  arquivo: File,
): Promise<ImagemDecodificada | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(arquivo, {
        imageOrientation: "from-image",
      });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          fonte: bitmap,
          largura: bitmap.width,
          altura: bitmap.height,
          liberar: () => bitmap.close?.(),
        };
      }
      bitmap.close?.();
    } catch {
      // cai na segunda opinião via <img>
    }
  }
  if (
    typeof Image !== "function" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return null;
  }
  let endereco: string;
  try {
    endereco = URL.createObjectURL(arquivo);
  } catch {
    return null;
  }
  const revogar = () => {
    if (typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(endereco);
    }
  };
  // Navegador que sabe abrir foto tem `decode`; sem ele não há o que esperar. O
  // prazo cobre o `<img>` que nunca dispara `load` nem `error`.
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const elemento = new Image();
    if (typeof elemento.decode !== "function") {
      resolve(null);
      return;
    }
    const prazo = setTimeout(() => resolve(null), PRAZO_DA_DECODIFICACAO_MS);
    elemento.onload = () => {
      clearTimeout(prazo);
      resolve(elemento);
    };
    elemento.onerror = () => {
      clearTimeout(prazo);
      resolve(null);
    };
    elemento.src = endereco;
  });
  if (!img) {
    revogar();
    return null;
  }
  const largura = img.naturalWidth || img.width;
  const altura = img.naturalHeight || img.height;
  if (largura <= 0 || altura <= 0) {
    revogar();
    return null;
  }
  return {
    fonte: img,
    largura,
    altura,
    liberar: revogar,
  };
}

export interface OpcoesConversaoHeic {
  ladoMaximo?: number;
  qualidade?: number;
}

/**
 * Tenta decodificar HEIC/HEIF no próprio aparelho (Safari/PWA no iPhone) e
 * regravar como JPEG real via canvas. Se o aparelho não decodificar HEIC
 * (Android/desktop) ou o canvas falhar, devolve `null` — NUNCA devolve o
 * arquivo HEIC cru.
 */
export async function converterHeicParaJpeg(
  arquivo: File,
  opcoes?: OpcoesConversaoHeic,
): Promise<File | null> {
  if (!ehHeic(arquivo) || typeof document === "undefined") return null;
  const ladoMaximo = opcoes?.ladoMaximo ?? LADO_MAXIMO_HEIC;
  const qualidade = opcoes?.qualidade ?? QUALIDADE_JPEG_HEIC;
  try {
    const decodificada = await decodificarImagem(arquivo);
    if (!decodificada) return null;
    const canvas = document.createElement("canvas");
    try {
      const maiorLado = Math.max(decodificada.largura, decodificada.altura);
      const escala = maiorLado > ladoMaximo ? ladoMaximo / maiorLado : 1;
      canvas.width = Math.max(1, Math.round(decodificada.largura * escala));
      canvas.height = Math.max(1, Math.round(decodificada.altura * escala));
      const ctx = canvas.getContext("2d");
      if (!ctx || typeof canvas.toBlob !== "function") return null;
      // JPEG não tem canal alfa: pinta fundo branco antes de desenhar.
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(decodificada.fonte, 0, 0, canvas.width, canvas.height);
    } finally {
      decodificada.liberar();
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", qualidade),
    );
    if (!blob || blob.size === 0 || blob.type !== "image/jpeg") {
      return null;
    }
    return new File([blob], nomeComExtensaoJpg(arquivo.name), {
      type: "image/jpeg",
      lastModified: arquivo.lastModified,
    });
  } catch {
    return null;
  }
}

export type FotoPreparada =
  | { arquivo: File; recusa: null }
  | { arquivo: null; recusa: string };

/**
 * Valida a foto (produto, banner) e, quando for HEIC/HEIF, tenta decodificar e
 * converter para JPEG no aparelho. Sem decodificador de HEIC, mantém a mesma
 * mensagem amigável de `recusaDeFoto` e nunca deixa o HEIC cru passar.
 */
export async function prepararFoto(f: File): Promise<FotoPreparada> {
  if (ehHeic(f)) {
    if (f.size > 12 * 1024 * 1024) {
      return {
        arquivo: null,
        recusa: `O arquivo "${f.name}" excede o tamanho limite de 12 MB. Envie uma imagem menor.`,
      };
    }
    const convertida = await converterHeicParaJpeg(f);
    if (!convertida) {
      return {
        arquivo: null,
        recusa:
          recusaDeFoto(f) ??
          `Não conseguimos abrir a foto "${f.name}". Salve como JPG ou PNG e tente de novo.`,
      };
    }
    const recusaConvertida = recusaDeFoto(convertida);
    if (recusaConvertida) {
      return { arquivo: null, recusa: recusaConvertida };
    }
    return { arquivo: convertida, recusa: null };
  }
  const recusa = recusaDeFoto(f);
  if (recusa) return { arquivo: null, recusa };
  return { arquivo: comTipoDaExtensao(f), recusa: null };
}
