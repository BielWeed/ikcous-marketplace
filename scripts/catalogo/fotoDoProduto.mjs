/**
 * A foto do catálogo antes de subir: o mesmo resultado do envio do painel
 * (`useProducts.uploadProductImages` + `gerar-piramide.ts`), feito no PC com o
 * `sharp` em vez do canvas do navegador:
 *  - em pé, pela orientação do EXIF, e SEM EXIF (o sharp não copia metadado:
 *    sai o GPS de onde a foto foi tirada);
 *  - original em JPEG, maior lado até 1600 px, nunca ampliada;
 *  - cópias WebP de 240, 480 e 960 px (qualidade 80);
 *  - nomes de `src/lib/piramide-da-foto-nomes.ts`, na ordem de envio: as três
 *    cópias e SÓ DEPOIS a original marcada (a marca é a prova de que as cópias
 *    existem).
 */
import sharp from "sharp";
import {
  LADOS,
  marcaDoNome,
  nomeDaCopia,
  nomeMarcado,
} from "../../src/lib/piramide-da-foto-nomes.ts";

const LADO_DA_ORIGINAL = 1600;
const QUALIDADE = 80;

export class ErroDaFoto extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = "ErroDaFoto";
  }
}

const reduzir = (bytes, lado) =>
  sharp(bytes)
    .rotate()
    .resize({
      width: lado,
      height: lado,
      fit: "inside",
      withoutEnlargement: true,
    })
    // fundo branco onde a foto era transparente (JPEG não tem transparência)
    .flatten({ background: "#ffffff" });

/**
 * @param {Uint8Array} bytes o arquivo como está na pasta
 * @param {{ base: string, rotulo: string }} opcoes `base` = uuid do nome no
 *   balde; `rotulo` = o caminho que aparece na mensagem de erro
 * @returns {Promise<{ original: string, arquivos: { nome: string,
 *   tipo: "image/jpeg" | "image/webp", bytes: Buffer }[] }>}
 */
export async function prepararFoto(bytes, { base, rotulo }) {
  const original = nomeMarcado(base, "w", "jpg");
  if (marcaDoNome(original)?.base !== base) {
    throw new ErroDaFoto(
      `a base do nome da foto ${rotulo} não é um uuid: a vitrine não acharia as cópias.`,
    );
  }
  try {
    const arquivos = [];
    for (const lado of LADOS) {
      arquivos.push({
        nome: nomeDaCopia(base, lado, "w"),
        tipo: "image/webp",
        bytes: await reduzir(bytes, lado)
          .webp({ quality: QUALIDADE })
          .toBuffer(),
      });
    }
    arquivos.push({
      nome: original,
      tipo: "image/jpeg",
      bytes: await reduzir(bytes, LADO_DA_ORIGINAL)
        .jpeg({ quality: QUALIDADE })
        .toBuffer(),
    });
    return { original, arquivos };
  } catch {
    throw new ErroDaFoto(
      `não consegui abrir a foto ${rotulo}. Se for HEIC (foto de iPhone) ou outro formato diferente, converta para JPG e rode de novo.`,
    );
  }
}
