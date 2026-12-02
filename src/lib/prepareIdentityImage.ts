import { limparExifJpeg } from "./jpeg-sem-exif";
import type { IdentityAsset } from "./storeIdentity";

export type IdentityImageErrorCode =
  | "IDENTITY_IMAGE_INVALID"
  | "IDENTITY_IMAGE_SIZE"
  | "IDENTITY_IMAGE_FORMAT"
  | "IDENTITY_IMAGE_ANIMATED_WEBP"
  | "IDENTITY_IMAGE_DIMENSIONS"
  | "IDENTITY_IMAGE_DECODE"
  | "IDENTITY_IMAGE_CANCELED"
  | "IDENTITY_IMAGE_TIMEOUT";
export class IdentityImageError extends Error {
  readonly code: IdentityImageErrorCode;
  constructor(code: IdentityImageErrorCode) {
    super(code);
    this.name = "IdentityImageError";
    this.code = code;
  }
}
export interface PreparedIdentityImage {
  readonly blob: Blob;
  readonly asset: IdentityAsset;
}
export interface PrepareIdentityImageOptions {
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  /** Logo da loja (cabeçalho e abertura): foto grande é reduzida antes do envio. */
  readonly reduzirParaLogo?: boolean;
}

export interface PrepareIdentityAppIconsOptions
  extends PrepareIdentityImageOptions {
  readonly primaryColor: string;
  readonly logoUrl?: string;
}

type Format = "png" | "jpeg" | "webp" | "svg" | "ico";
const formats = new Map<Format, readonly [IdentityAsset["media_type"], string]>(
  [
    ["png", ["image/png", "png"]],
    ["jpeg", ["image/jpeg", "jpg"]],
    ["webp", ["image/webp", "webp"]],
    ["svg", ["image/svg+xml", "svg"]],
    ["ico", ["image/vnd.microsoft.icon", "ico"]],
  ],
);

function invalidFormat(): never {
  throw new IdentityImageError("IDENTITY_IMAGE_FORMAT");
}

function validateWebp(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = view.getUint32(4, true) + 8;
  if (end < 12 || end > bytes.length) invalidFormat();
  let offset = 12;
  let frames = 0;
  while (offset < end) {
    if (end - offset < 8) invalidFormat();
    const length = view.getUint32(offset + 4, true);
    const next = offset + 8 + length + (length % 2);
    if (next > end) invalidFormat();
    if (
      view.getUint8(offset) === 65 &&
      bytes[offset + 1] === 78 &&
      bytes[offset + 2] === 77 &&
      bytes[offset + 3] === 70
    )
      frames++;
    if (frames > 1)
      throw new IdentityImageError("IDENTITY_IMAGE_ANIMATED_WEBP");
    offset = next;
  }
}

function validateIco(bytes: Uint8Array): void {
  if (bytes.length < 6) invalidFormat();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4, true);
  const end = 6 + count * 16;
  if (!count || end > bytes.length) invalidFormat();
  for (let offset = 6; offset < end; offset += 16) {
    const length = view.getUint32(offset + 8, true);
    const start = view.getUint32(offset + 12, true);
    if (!length || start < end || start + length > bytes.length)
      invalidFormat();
  }
  // Entry dimensions encode 0 as 256; none is the unique size of this container.
}

function identify(bytes: Uint8Array): Format {
  if (
    [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes.at(i) === byte)
  )
    return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpeg";
  if (
    bytes[0] === 82 &&
    bytes[1] === 73 &&
    bytes[2] === 70 &&
    bytes[3] === 70 &&
    bytes[8] === 87 &&
    bytes[9] === 69 &&
    bytes[10] === 66 &&
    bytes[11] === 80
  ) {
    validateWebp(bytes);
    return "webp";
  }
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) {
    validateIco(bytes);
    return "ico";
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const document = new DOMParser().parseFromString(text, "application/xml");
    if (
      document.getElementsByTagNameNS("*", "parsererror").length ||
      document.documentElement.localName !== "svg" ||
      document.documentElement.namespaceURI !== "http://www.w3.org/2000/svg"
    )
      invalidFormat();
    return "svg";
  } catch {
    return invalidFormat();
  }
}

// One deadline covers every await. Promise.race also handles late rejections;
// checkpoints prevent a late resolution from starting the next operation.
function lifetime(signal: AbortSignal, timeoutMs: number) {
  const deadline = performance.now() + timeoutMs;
  let ended: IdentityImageError | undefined;
  let reject!: (error: IdentityImageError) => void;
  const stopped = new Promise<never>((_resolve, no) => {
    reject = no;
  });
  const stop = (code: IdentityImageErrorCode) => {
    if (!ended) {
      ended = new IdentityImageError(code);
      reject(ended);
    }
  };
  const abort = () => stop("IDENTITY_IMAGE_CANCELED");
  const timer = setTimeout(() => stop("IDENTITY_IMAGE_TIMEOUT"), timeoutMs);
  signal.addEventListener("abort", abort, { once: true });
  void stopped.catch(() => {});
  const check = () => {
    if (signal.aborted) abort();
    if (performance.now() >= deadline) stop("IDENTITY_IMAGE_TIMEOUT");
    if (ended) throw ended;
  };
  return {
    check,
    async wait<T>(
      operation: () => Promise<T>,
      code: IdentityImageErrorCode,
    ): Promise<T> {
      check();
      try {
        const result = await Promise.race([operation(), stopped]);
        check();
        return result;
      } catch (error) {
        check();
        throw error instanceof IdentityImageError
          ? error
          : new IdentityImageError(code);
      }
    },
    dispose() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    },
  };
}

// image-dimensions 2.5.1 misses marker fill bytes allowed by ITU T.81
// B.1.1.2/E.2.1. Adapt only its query copy; remove when upstream passes these
// regressions. Segment payloads and everything from the first SOF stay intact.
function jpegDimensionBytes(bytes: Uint8Array): Uint8Array {
  const query = new Uint8Array(bytes.length);
  query.set(bytes.subarray(0, 2));
  let offset = 2;
  let written = 2;
  while (offset < bytes.length) {
    if (bytes.at(offset) !== 255)
      throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
    while (bytes.at(offset) === 255) offset++;
    const marker = bytes.at(offset);
    if (
      marker === undefined ||
      marker === 0 ||
      marker === 1 ||
      (marker >= 208 && marker <= 218) ||
      offset + 2 >= bytes.length
    )
      throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
    const length = bytes[offset + 1] * 256 + bytes[offset + 2];
    const end = offset + 1 + length;
    const sof = marker >= 192 && marker <= 195;
    if (length < (sof ? 8 : 2) || end > bytes.length)
      throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
    query[written++] = 255;
    if (sof) {
      query.set(bytes.subarray(offset), written);
      return query.slice(0, written + bytes.length - offset);
    }
    query.set(bytes.subarray(offset, end), written);
    written += end - offset;
    offset = end;
  }
  throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
}

const MAX_BYTES_DA_IMAGEM = 20 * 1024 * 1024;

async function prepararImagem(
  file: Blob,
  options: PrepareIdentityImageOptions,
  maxBytes: number,
): Promise<PreparedIdentityImage> {
  let scope: ReturnType<typeof lifetime> | undefined;
  let url: string | undefined;
  let image: HTMLImageElement | undefined;
  try {
    const signal = options?.signal;
    const suppliedTimeout = options?.timeoutMs;
    const timeoutMs = suppliedTimeout === undefined ? 30000 : suppliedTimeout;
    if (
      !(file instanceof Blob) ||
      !(signal instanceof AbortSignal) ||
      !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 120000
    )
      throw new IdentityImageError("IDENTITY_IMAGE_INVALID");
    const size = file.size;
    if (!Number.isInteger(size) || size < 1 || size > maxBytes)
      throw new IdentityImageError("IDENTITY_IMAGE_SIZE");
    scope = lifetime(signal, timeoutMs);
    const buffer = await scope.wait(
      () => file.arrayBuffer(),
      "IDENTITY_IMAGE_INVALID",
    );
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== size)
      throw new IdentityImageError("IDENTITY_IMAGE_SIZE");
    // Own the copy, including against a caller overriding Blob.arrayBuffer().
    const bytes = new Uint8Array(new Uint8Array(buffer));
    const format = identify(bytes);
    scope.check();
    let dimensions: { width: number; height: number } | undefined;
    if (format === "png" || format === "jpeg" || format === "webp") {
      const { imageDimensionsFromData } = await scope.wait(
        () => import("image-dimensions"),
        "IDENTITY_IMAGE_DIMENSIONS",
      );
      try {
        const result = imageDimensionsFromData(
          format === "jpeg" ? jpegDimensionBytes(bytes) : bytes,
        );
        if (
          !result ||
          result.type !== format ||
          !Number.isInteger(result.width) ||
          !Number.isInteger(result.height) ||
          result.width < 1 ||
          result.height < 1 ||
          result.width > 8192 ||
          result.height > 8192
        )
          throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
        dimensions = { width: result.width, height: result.height };
      } catch {
        throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
      }
    }
    scope.check();
    const [mediaType, extension] = formats.get(format)!;
    const bytesParaUpload = format === "jpeg" ? limparExifJpeg(bytes) : bytes;
    const blob = new Blob([bytesParaUpload], { type: mediaType });
    await scope.wait(() => {
      url = URL.createObjectURL(blob);
      image = new Image();
      image.src = url;
      return image.decode();
    }, "IDENTITY_IMAGE_DECODE");
    if (
      format === "svg" &&
      image &&
      (image.naturalWidth > 8192 || image.naturalHeight > 8192)
    )
      throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
    const digest = await scope.wait(
      () => crypto.subtle.digest("SHA-256", bytesParaUpload),
      "IDENTITY_IMAGE_INVALID",
    );
    const sha256 = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    if (!/^[a-f0-9]{64}$/.test(sha256))
      throw new IdentityImageError("IDENTITY_IMAGE_INVALID");
    scope.check();
    const asset: IdentityAsset = Object.freeze({
      path: `v1/${sha256}/image.${extension}`,
      sha256,
      media_type: mediaType,
      bytes: blob.size,
      ...dimensions,
    });
    return Object.freeze({ blob, asset });
  } catch (error) {
    throw error instanceof IdentityImageError
      ? error
      : new IdentityImageError("IDENTITY_IMAGE_INVALID");
  } finally {
    scope?.dispose();
    if (image) {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
    }
    if (url !== undefined) URL.revokeObjectURL(url);
  }
}

export function prepareIdentityImage(
  file: Blob,
  options: PrepareIdentityImageOptions,
): Promise<PreparedIdentityImage> {
  return options?.reduzirParaLogo === true
    ? prepararLogo(file, options)
    : prepararImagem(file, options, MAX_BYTES_DA_IMAGEM);
}

const LOGO_LADO_MAXIMO = 1024;
// A foto do celular costuma passar de 20 MB quando o iPhone a converte em PNG;
// a logo é reduzida aqui, então a entrada aceita mais que o arquivo final.
const LOGO_ENTRADA_MAXIMA = 50 * 1024 * 1024;
// PNG sem transparência que, já reduzido, ainda pesa isto é foto, não arte.
const LOGO_PNG_FOTO_BYTES = 512 * 1024;
const LOGO_JPEG_QUALIDADE = 0.88;
// Os chunks que dizem se há transparência vêm antes do primeiro IDAT, no
// começo do arquivo: ler só essa fatia evita copiar um PNG de 50 MB de novo.
const LOGO_LEITURA_PNG = 64 * 1024;

// Só devolve false quando consegue provar que o PNG é opaco; na dúvida, mantém
// a transparência (o PNG reduzido nunca pinta de preto o que era vazado).
function pngTemTransparencia(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const tipo = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (tipo === "IHDR") {
      const cor = bytes[offset + 17];
      if (cor === 4 || cor === 6) return true;
    } else if (tipo === "tRNS") return true;
    else if (tipo === "IDAT") return false;
    offset += 12 + view.getUint32(offset);
  }
  return true;
}

// Só PNG, JPEG e WebP são reduzidos (e por isso aceitam até 50 MB). SVG, ICO e o
// que não se reconhece ficam em 20 MB, e a recusa vem ANTES de ler o arquivo.
async function limiteDaLogo(file: Blob): Promise<number> {
  try {
    if (!(file instanceof Blob)) return MAX_BYTES_DA_IMAGEM;
    const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every(
      (v, i) => b.at(i) === v,
    );
    const jpeg = b[0] === 255 && b[1] === 216 && b[2] === 255;
    const webp =
      [82, 73, 70, 70].every((v, i) => b.at(i) === v) &&
      [87, 69, 66, 80].every((v, i) => b.at(i + 8) === v);
    return png || jpeg || webp ? LOGO_ENTRADA_MAXIMA : MAX_BYTES_DA_IMAGEM;
  } catch {
    return MAX_BYTES_DA_IMAGEM;
  }
}

/** Logo da loja: foto de celular (4032 px, PNG de dezenas de MB) cabe em 1024 px. */
async function prepararLogo(
  file: Blob,
  options: PrepareIdentityImageOptions,
): Promise<PreparedIdentityImage> {
  const lido = await prepararImagem(file, options, await limiteDaLogo(file));
  const { media_type: origem, width, height } = lido.asset;
  if (
    !width ||
    !height ||
    Math.max(width, height) <= LOGO_LADO_MAXIMO ||
    origem === "image/svg+xml" ||
    origem === "image/vnd.microsoft.icon"
  ) {
    if (lido.asset.bytes > MAX_BYTES_DA_IMAGEM)
      throw new IdentityImageError("IDENTITY_IMAGE_SIZE");
    return lido;
  }
  const scope = lifetime(options.signal, options.timeoutMs ?? 30000);
  const image = new Image();
  let url: string | undefined;
  try {
    const temTransparencia =
      origem === "image/webp" ||
      (origem === "image/png" &&
        pngTemTransparencia(
          new Uint8Array(
            await scope.wait(
              () => lido.blob.slice(0, LOGO_LEITURA_PNG).arrayBuffer(),
              "IDENTITY_IMAGE_INVALID",
            ),
          ),
        ));
    await scope.wait(() => {
      url = URL.createObjectURL(lido.blob);
      image.src = url;
      return image.decode();
    }, "IDENTITY_IMAGE_DECODE");
    const maior = Math.max(image.naturalWidth, image.naturalHeight);
    if (!(maior > 0)) throw new IdentityImageError("IDENTITY_IMAGE_DECODE");
    const escala = Math.min(1, LOGO_LADO_MAXIMO / maior);
    const largura = Math.max(1, Math.round(image.naturalWidth * escala));
    const altura = Math.max(1, Math.round(image.naturalHeight * escala));
    const canvas = document.createElement("canvas");
    canvas.width = largura;
    canvas.height = altura;
    const context = canvas.getContext("2d");
    if (!context) throw new IdentityImageError("IDENTITY_IMAGE_DECODE");
    context.drawImage(image, 0, 0, largura, altura);
    const exportar = (tipo: string, qualidade?: number) =>
      scope.wait(
        () =>
          new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (result) =>
                result
                  ? resolve(result)
                  : reject(new IdentityImageError("IDENTITY_IMAGE_DECODE")),
              tipo,
              qualidade,
            );
          }),
        "IDENTITY_IMAGE_DECODE",
      );
    let saida =
      origem === "image/jpeg"
        ? await exportar("image/jpeg", LOGO_JPEG_QUALIDADE)
        : await exportar("image/png");
    if (
      origem === "image/png" &&
      !temTransparencia &&
      saida.size > LOGO_PNG_FOTO_BYTES
    )
      saida = await exportar("image/jpeg", LOGO_JPEG_QUALIDADE);
    const reduzido = await scope.wait(
      () => prepararImagem(saida, options, MAX_BYTES_DA_IMAGEM),
      "IDENTITY_IMAGE_INVALID",
    );
    // Reduzir nunca pode piorar: se não ficou menor (e a original cabe), fica ela.
    return reduzido.asset.bytes >= lido.asset.bytes &&
      lido.asset.bytes <= MAX_BYTES_DA_IMAGEM
      ? lido
      : reduzido;
  } catch (error) {
    // Canvas que não deu conta (memória, sem contexto): a logo que já cabia
    // antes da redução continua cabendo; só a que passa de 20 MB não tem volta.
    if (
      error instanceof IdentityImageError &&
      error.code === "IDENTITY_IMAGE_DECODE" &&
      lido.asset.bytes <= MAX_BYTES_DA_IMAGEM
    )
      return lido;
    throw error;
  } finally {
    scope.dispose();
    image.removeAttribute("src");
    if (url !== undefined) URL.revokeObjectURL(url);
  }
}

const LOGO_TIMEOUT_MS = 8000;

/** Mantém o PNG original de 512 e prepara os tamanhos exigidos pelo schema. */
export async function prepareIdentityAppIcons(
  file: Blob,
  options: PrepareIdentityAppIconsOptions,
) {
  const original = await prepareIdentityImage(file, options);
  if (
    original.asset.media_type !== "image/png" ||
    original.asset.width !== 512 ||
    original.asset.height !== 512
  )
    throw new IdentityImageError("IDENTITY_IMAGE_DIMENSIONS");
  const scope = lifetime(options.signal, options.timeoutMs ?? 30000);
  let url: string | undefined;
  const image = new Image();
  const logo = new Image();
  try {
    await scope.wait(() => {
      url = URL.createObjectURL(original.blob);
      image.src = url;
      return image.decode();
    }, "IDENTITY_IMAGE_DECODE");
    async function resize(size: number, background?: string) {
      scope.check();
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) throw new IdentityImageError("IDENTITY_IMAGE_DECODE");
      if (background !== undefined) {
        context.fillStyle = background;
        context.fillRect(0, 0, size, size);
      }
      context.drawImage(image, 0, 0, size, size);
      const blob = await scope.wait(
        () =>
          new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (result) =>
                result
                  ? resolve(result)
                  : reject(new IdentityImageError("IDENTITY_IMAGE_DECODE")),
              "image/png",
            );
          }),
        "IDENTITY_IMAGE_DECODE",
      );
      return scope.wait(
        () => prepareIdentityImage(blob, options),
        "IDENTITY_IMAGE_INVALID",
      );
    }
    async function maskable() {
      scope.check();
      async function render(foreground: HTMLImageElement, maximumSize: number) {
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 512;
        const context = canvas.getContext("2d");
        if (!context) throw new IdentityImageError("IDENTITY_IMAGE_DECODE");
        context.fillStyle = options.primaryColor;
        context.fillRect(0, 0, 512, 512);
        const scale = Math.min(
          maximumSize / foreground.naturalWidth,
          maximumSize / foreground.naturalHeight,
        );
        const width = foreground.naturalWidth * scale;
        const height = foreground.naturalHeight * scale;
        context.drawImage(
          foreground,
          (512 - width) / 2,
          (512 - height) / 2,
          width,
          height,
        );
        return scope.wait(
          () =>
            new Promise<Blob>((resolve, reject) => {
              canvas.toBlob(
                (result) =>
                  result
                    ? resolve(result)
                    : reject(new IdentityImageError("IDENTITY_IMAGE_DECODE")),
                "image/png",
              );
            }),
          "IDENTITY_IMAGE_DECODE",
        );
      }

      // A logo vem da rede da loja: prazo PRÓPRIO e curto. Ao estourar, cai na
      // mesma reserva de uma logo que não carrega, em vez de gastar o prazo do
      // envio inteiro e derrubá-lo com IDENTITY_IMAGE_TIMEOUT.
      async function decodeLogo() {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await scope.wait(() => {
            logo.src = options.logoUrl!;
            return Promise.race([
              logo.decode(),
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                  () => reject(new IdentityImageError("IDENTITY_IMAGE_DECODE")),
                  LOGO_TIMEOUT_MS,
                );
              }),
            ]);
          }, "IDENTITY_IMAGE_DECODE");
        } finally {
          clearTimeout(timer);
        }
      }

      let blob: Blob | undefined;
      if (options.logoUrl) {
        try {
          logo.crossOrigin = "anonymous";
          await decodeLogo();
          if (logo.naturalWidth > 0 && logo.naturalHeight > 0)
            blob = await render(logo, 512 * 0.7);
        } catch (error) {
          if (
            error instanceof IdentityImageError &&
            error.code !== "IDENTITY_IMAGE_DECODE"
          )
            throw error;
          logo.removeAttribute("src");
        }
      }
      blob ??= await render(image, 512 * 0.8);
      return scope.wait(
        () => prepareIdentityImage(blob, options),
        "IDENTITY_IMAGE_INVALID",
      );
    }
    const small = await resize(192);
    // O iOS pinta a transparência do ícone de preto: o do iPhone nasce com fundo
    // na cor do app (ou branco, se a cor não for #RRGGBB — nunca preto).
    const apple = await resize(
      180,
      /^#[0-9a-f]{6}$/i.test(options.primaryColor)
        ? options.primaryColor
        : "#FFFFFF",
    );
    const masked = await maskable();
    return Object.freeze({
      icon_512: original,
      maskable_512: masked,
      icon_192: small,
      apple_touch: apple,
    });
  } finally {
    scope.dispose();
    image.removeAttribute("src");
    logo.removeAttribute("src");
    if (url !== undefined) URL.revokeObjectURL(url);
  }
}
