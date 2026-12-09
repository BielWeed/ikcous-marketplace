/* eslint-disable security/detect-non-literal-fs-filename -- --dir e --logo sao caminhos que o OPERADOR local passa na propria maquina; dentro de --dir, os segmentos sao o slug validado (sem separadores), o sha256 calculado aqui e nomes fixos deste arquivo. */
// Pacote de imagens da marca de uma loja nova, no formato que
// scripts/identidadeBootstrap.ts (lerKit) le. Lancador: scripts/frota/kit-da-marca.mjs.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {
  type BrandingAssets,
  type IdentityAsset,
  type IdentityAssetRole,
  MAX_IDENTITY_ASSET_BYTES,
  parseBrandingAssets,
} from "../src/lib/storeIdentity";
import {
  type Valores,
  montarIdentidade,
  slugValido,
} from "./identidadeBootstrap";

export interface PedidoDoKit {
  readonly dir: string;
  readonly loja: string;
  readonly nome: string;
  readonly primaria: string;
  readonly secundaria: string;
  readonly destaque: string;
  readonly cidade?: string | null;
  readonly uf?: string | null;
  readonly logo?: string | null;
}

export interface KitGerado {
  readonly assets: BrandingAssets;
  readonly mapa: string;
  readonly arquivoDeValores: string;
}

export class KitDaMarcaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KitDaMarcaError";
  }
}

// So' para a regua local: montarIdentidade precisa de um projeto para montar o
// logo_url, e a regra que ela aplica nao depende de qual projeto e'.
const PROJETO_DE_CONFERENCIA = "https://abcdefghijklmnopqrst.supabase.co";
const LADO_DO_LOGO = 1024;
const LIMITE_DE_PIXELS = 8192 * 8192;
const BRANCO = "#FFFFFF";
const ESCURO = "#18181B";

interface Cores {
  readonly primaria: string;
  readonly secundaria: string;
  readonly destaque: string;
}
interface Imagem {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
}
interface Desenho {
  readonly nome: string;
  readonly imagem: Imagem;
}
type Desenhos = Readonly<Record<IdentityAssetRole, Desenho>>;

// A cor entra no texto de um SVG: o formato e' conferido antes de qualquer uso.
export function cor(valor: string, flag: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(valor))
    throw new KitDaMarcaError(`cor invalida em ${flag}: use "#RRGGBB"`);
  return valor.toUpperCase();
}

function luminancia(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((inicio) => {
    const canal = Number.parseInt(hex.slice(inicio, inicio + 2), 16) / 255;
    return canal <= 0.04045 ? canal / 12.92 : ((canal + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contraste(a: string, b: string): number {
  const [menor, maior] = [luminancia(a), luminancia(b)].sort((x, y) => x - y);
  return (maior + 0.05) / (menor + 0.05);
}

const hexDe = (canais: readonly number[]) =>
  `#${canais.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

async function emPng(imagem: ReturnType<typeof sharp>): Promise<Imagem> {
  const { data, info } = await imagem
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// Sacola de compras, sem texto: nao depende de fonte instalada. O desenho cabe
// na area segura do icone adaptativo (circulo de 80% do lado).
function simbolo(cores: Cores, lado: number, raio: number): Buffer {
  const traco =
    contraste(cores.secundaria, cores.primaria) >= 3
      ? cores.secundaria
      : contraste(BRANCO, cores.primaria) >= contraste(ESCURO, cores.primaria)
        ? BRANCO
        : ESCURO;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 512 512"><rect width="512" height="512" rx="${raio}" fill="${cores.primaria}"/><path d="M150 176h212l20 224H130z" fill="${traco}"/><path d="M200 176v-24a56 56 0 0 1 112 0v24" fill="none" stroke="${traco}" stroke-width="24"/><path d="M208 220v8a48 48 0 0 0 96 0v-8" fill="none" stroke="${cores.primaria}" stroke-width="22" stroke-linecap="round"/><path d="M134 356h244l4 44H130z" fill="${cores.destaque}"/></svg>`,
  );
}

async function desenhosNeutros(cores: Cores): Promise<Desenhos> {
  // Os papeis de icone sao quadrados cheios: o sistema arredonda, e o selo de
  // notificacao (prepareIdentityBadge) precisa de fundo uniforme na borda.
  const quadrado = (lado: number, raio = 0) =>
    emPng(sharp(simbolo(cores, lado, raio)));
  const logo = { nome: "logo.png", imagem: await quadrado(512, 96) };
  const og = await emPng(
    sharp({
      create: {
        width: 1200,
        height: 630,
        channels: 4,
        background: cores.primaria,
      },
    }).composite([{ input: simbolo(cores, 630, 0), gravity: "centre" }]),
  );
  return {
    header: logo,
    loader: logo,
    favicon: { nome: "favicon-64.png", imagem: await quadrado(64, 96) },
    apple_touch: { nome: "apple-touch-180.png", imagem: await quadrado(180) },
    icon_192: { nome: "icon-192.png", imagem: await quadrado(192) },
    icon_512: { nome: "icon-512.png", imagem: await quadrado(512) },
    maskable_512: { nome: "maskable-512.png", imagem: await quadrado(512) },
    og: { nome: "og-1200x630.png", imagem: og },
  };
}

export async function lerLogo(arquivo: string): Promise<Buffer> {
  const ilegivel = "nao consegui ler o logo: confira o caminho do arquivo";
  const info = await fs.stat(arquivo).catch(() => null);
  if (!info?.isFile()) throw new KitDaMarcaError(ilegivel);
  if (info.size === 0)
    throw new KitDaMarcaError("o arquivo do logo esta vazio");
  if (info.size > MAX_IDENTITY_ASSET_BYTES)
    throw new KitDaMarcaError("logo grande demais: o limite e' 20 MB");
  const bytes = await fs.readFile(arquivo).catch(() => {
    throw new KitDaMarcaError(ilegivel);
  });
  const png = bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  const jpeg = bytes.subarray(0, 3).toString("hex") === "ffd8ff";
  const texto = png || jpeg ? "" : bytes.toString("utf8");
  const svg = texto.trimStart().startsWith("<") && /<svg[\s/>]/.test(texto);
  if (!png && !jpeg && !svg)
    throw new KitDaMarcaError("o logo precisa ser PNG, JPEG ou SVG");
  return bytes;
}

// Tudo que vem de fora e' REDESENHADO em PNG: o arquivo original (script de SVG,
// localizacao no EXIF) nunca entra no pacote. O SVG vai como bytes, sem caminho
// base, entao o librsvg nao busca arquivo nem rede (o teste prova).
export async function normalizarLogo(bytes: Buffer): Promise<Imagem> {
  const opcoes = { limitInputPixels: LIMITE_DE_PIXELS };
  try {
    const meta = await sharp(bytes, opcoes).metadata();
    if (!["png", "jpeg", "svg"].includes(meta.format ?? ""))
      throw new Error("formato");
    const maior = Math.max(meta.width ?? 0, meta.height ?? 0);
    const density =
      meta.format === "svg" && maior > 0
        ? Math.min(100000, Math.max(1, (72 * LADO_DO_LOGO) / maior))
        : undefined;
    return await emPng(
      sharp(bytes, { ...opcoes, ...(density ? { density } : {}) })
        .autoOrient()
        .resize(LADO_DO_LOGO, LADO_DO_LOGO, {
          fit: "inside",
          withoutEnlargement: true,
        })
        .toColourspace("srgb")
        .ensureAlpha(),
    );
  } catch {
    throw new KitDaMarcaError(
      "nao consegui ler a imagem do logo (arquivo corrompido ou com pixels demais)",
    );
  }
}

// Logo sem transparencia: continua o fundo dele (cor do canto). Com
// transparencia: a primeira cor em que ele aparece, comecando pela da loja.
async function fundoPara(logo: Imagem, primaria: string): Promise<string> {
  const pixels = await sharp(logo.data).ensureAlpha().raw().toBuffer();
  const soma = [0, 0, 0];
  let peso = 0;
  let opaco = true;
  for (let i = 0; i < pixels.length; i += 4) {
    const alfa = pixels.readUInt8(i + 3);
    if (alfa !== 255) opaco = false;
    peso += alfa;
    soma[0] += pixels.readUInt8(i) * alfa;
    soma[1] += pixels.readUInt8(i + 1) * alfa;
    soma[2] += pixels.readUInt8(i + 2) * alfa;
  }
  if (peso === 0)
    throw new KitDaMarcaError("o logo saiu todo transparente: nada a mostrar");
  if (opaco) return hexDe([...pixels.subarray(0, 3)]);
  const media = hexDe(soma.map((total) => total / peso));
  return (
    [primaria, BRANCO, ESCURO].find((fundo) => contraste(media, fundo) >= 2) ??
    BRANCO
  );
}

async function desenhosDoLogo(
  bytes: Buffer,
  primaria: string,
): Promise<Desenhos> {
  const logo = await normalizarLogo(bytes);
  const fundo = await fundoPara(logo, primaria);
  const tela = async (
    largura: number,
    altura: number,
    caixaL: number,
    caixaA: number,
  ) => {
    const dentro = await sharp(logo.data)
      .resize(
        Math.max(1, Math.floor(caixaL)),
        Math.max(1, Math.floor(caixaA)),
        { fit: "inside" },
      )
      .png()
      .toBuffer();
    return emPng(
      sharp({
        create: {
          width: largura,
          height: altura,
          channels: 4,
          background: fundo,
        },
      }).composite([{ input: dentro, gravity: "centre" }]),
    );
  };
  const icone = (lado: number, ocupa: number) =>
    tela(lado, lado, lado * ocupa, lado * ocupa);
  // Icone adaptativo: a diagonal do logo cabe no circulo de 80% do lado.
  const escala = (0.8 * 512) / Math.hypot(logo.width, logo.height);
  const cabecalho = { nome: "logo.png", imagem: logo };
  return {
    header: cabecalho,
    loader: cabecalho,
    favicon: { nome: "favicon-64.png", imagem: await icone(64, 0.92) },
    apple_touch: {
      nome: "apple-touch-180.png",
      imagem: await icone(180, 0.8),
    },
    icon_192: { nome: "icon-192.png", imagem: await icone(192, 0.8) },
    icon_512: { nome: "icon-512.png", imagem: await icone(512, 0.8) },
    maskable_512: {
      nome: "maskable-512.png",
      imagem: await tela(512, 512, logo.width * escala, logo.height * escala),
    },
    og: { nome: "og-1200x630.png", imagem: await tela(1200, 630, 900, 450) },
  };
}

function montarMapa(desenhos: Desenhos) {
  const objetos = new Map<string, Buffer>();
  const descrever = ({ nome, imagem }: Desenho): IdentityAsset => {
    const sha256 = createHash("sha256").update(imagem.data).digest("hex");
    const caminho = `v1/${sha256}/${nome}`;
    objetos.set(caminho, imagem.data);
    return {
      path: caminho,
      sha256,
      media_type: "image/png",
      bytes: imagem.data.length,
      width: imagem.width,
      height: imagem.height,
    };
  };
  const header = descrever(desenhos.header);
  // A regua de verdade confere papeis, tamanhos e nomes.
  const assets = parseBrandingAssets({
    version: 1,
    originals: [header],
    header,
    loader: descrever(desenhos.loader),
    favicon: descrever(desenhos.favicon),
    apple_touch: descrever(desenhos.apple_touch),
    icon_192: descrever(desenhos.icon_192),
    icon_512: descrever(desenhos.icon_512),
    maskable_512: descrever(desenhos.maskable_512),
    og: descrever(desenhos.og),
  });
  return { assets, objetos };
}

export async function gerarKitDaMarca(pedido: PedidoDoKit): Promise<KitGerado> {
  const { dir, loja } = pedido;
  if (!dir) throw new KitDaMarcaError("falta a pasta de destino (--dir)");
  if (!slugValido(loja))
    throw new KitDaMarcaError(
      "slug da loja invalido: so' letras minusculas, numeros e hifen (ate 63)",
    );
  const cores: Cores = {
    primaria: cor(pedido.primaria, "--primaria"),
    secundaria: cor(pedido.secundaria, "--secundaria"),
    destaque: cor(pedido.destaque, "--destaque"),
  };
  const valores: Valores = {
    store_name: pedido.nome.trim(),
    primary_color: cores.primaria,
    secondary_color: cores.secundaria,
    accent_color: cores.destaque,
    store_city: pedido.cidade?.trim() || null,
    store_state: pedido.uf?.trim().toUpperCase() || null,
  };

  const desenhos = pedido.logo
    ? await desenhosDoLogo(await lerLogo(pedido.logo), cores.primaria)
    : await desenhosNeutros(cores);
  const { assets, objetos } = montarMapa(desenhos);
  // A mesma regua do bootstrap e do porteiro, ANTES de escrever o primeiro byte.
  try {
    montarIdentidade(
      { loja, assets, objetos: new Map() },
      valores,
      PROJETO_DE_CONFERENCIA,
    );
  } catch (error) {
    throw new KitDaMarcaError(
      `${(error as Error).message} (confira: nome de 1 a 160 letras, UF com 2 letras, cor primaria diferente de #000000)`,
    );
  }

  const pastaDaLoja = path.join(dir, loja);
  const mapa = path.join(pastaDaLoja, "branding-assets.json");
  const arquivoDeValores = path.join(pastaDaLoja, "valores.json");
  await fs.mkdir(pastaDaLoja, { recursive: true });
  // O mapa e' o que torna o kit legivel: sai primeiro e volta por ultimo, para
  // uma escrita interrompida nao misturar pacote velho com valores novos.
  await fs.rm(mapa, { force: true });
  for (const [caminho, bytes] of objetos) {
    const [, sha256, nome] = caminho.split("/");
    const pasta = path.join(dir, "objetos", sha256);
    await fs.mkdir(pasta, { recursive: true });
    await fs.writeFile(path.join(pasta, nome), bytes);
  }
  await fs.writeFile(arquivoDeValores, `${JSON.stringify(valores, null, 2)}\n`);
  await fs.writeFile(mapa, `${JSON.stringify(assets, null, 2)}\n`);
  return { assets, mapa, arquivoDeValores };
}
