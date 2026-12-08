// @vitest-environment node
// A foto do catálogo antes de subir (scripts/catalogo/fotoDoProduto.mjs): em
// pé, sem os dados do celular de quem fotografou, no tamanho do painel e com a
// pirâmide de cópias que a vitrine sabe ler. Imagens geradas aqui.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
// @ts-expect-error Node entry é JavaScript nativo, sem declaração de tipos.
import { prepararFoto } from "../../scripts/catalogo/fotoDoProduto.mjs";
import {
  copiasDe,
  marcaDoNome,
  nomesDasCopias,
} from "../../src/lib/piramide-da-foto-nomes";

const BASE = "0f8fad5b-d9cb-469f-a165-70867728950e";

interface Arquivo {
  nome: string;
  tipo: string;
  bytes: Uint8Array;
}
const preparar = (bytes: Uint8Array, base = BASE) =>
  prepararFoto(bytes, { base, rotulo: "fotos/a.jpg" }) as Promise<{
    original: string;
    arquivos: Arquivo[];
  }>;

const imagem = (width: number, height: number) =>
  sharp({
    create: { width, height, channels: 3, background: "#336699" },
  });

describe("prepararFoto", () => {
  it("gira pela orientação, apaga o EXIF e entrega JPEG de até 1600 px", async () => {
    const deitada = await imagem(3000, 2000)
      .withExif({ IFD0: { Copyright: "inventado" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect((await sharp(deitada).metadata()).exif).toBeDefined();

    const { original, arquivos } = await preparar(deitada);
    const jpeg = arquivos.find((a) => a.nome === original);
    const meta = await sharp(jpeg?.bytes).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([1067, 1600]);
    for (const arquivo of arquivos) {
      const m = await sharp(arquivo.bytes).metadata();
      expect(m.exif).toBeUndefined();
      expect(m.orientation).toBeUndefined();
    }
  });

  it("gera as três cópias WebP e a original marcada, que sobe por último", async () => {
    const { original, arquivos } = await preparar(
      await imagem(2000, 1000).png().toBuffer(),
    );
    expect(marcaDoNome(original)).toEqual({
      base: BASE,
      marca: "w",
      ext: "jpg",
    });
    expect(arquivos.map((a) => a.nome)).toEqual([
      ...(nomesDasCopias(original) ?? []),
      original,
    ]);
    expect(arquivos.map((a) => a.tipo)).toEqual([
      "image/webp",
      "image/webp",
      "image/webp",
      "image/jpeg",
    ]);
    const lados = [];
    for (const arquivo of arquivos) {
      const m = await sharp(arquivo.bytes).metadata();
      lados.push(Math.max(m.width ?? 0, m.height ?? 0));
    }
    expect(lados).toEqual([240, 480, 960, 1600]);
    // o leitor da vitrine acha exatamente os mesmos nomes
    const url = `https://refdalojanovaaaaaaaa.supabase.co/storage/v1/object/public/products/${original}`;
    expect(copiasDe(url)?.map((c) => c.url.split("/").pop())).toEqual(
      arquivos.slice(0, 3).map((a) => a.nome),
    );
  });

  it("não amplia foto pequena", async () => {
    const { arquivos } = await preparar(
      await imagem(100, 80).jpeg().toBuffer(),
    );
    expect(arquivos).toHaveLength(4);
    for (const arquivo of arquivos) {
      const m = await sharp(arquivo.bytes).metadata();
      expect([m.width, m.height]).toEqual([100, 80]);
    }
  });

  it("para com mensagem clara no arquivo que não abre (HEIC)", async () => {
    const heic = new Uint8Array([
      0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99, 0, 0, 0, 0, 109, 105,
      102, 49, 104, 101, 105, 99,
    ]);
    await expect(preparar(heic)).rejects.toThrow(/fotos\/a\.jpg.*HEIC.*JPG/s);
    await expect(preparar(new Uint8Array(0))).rejects.toThrow(/fotos\/a\.jpg/);
  });

  it("recusa base que a vitrine não reconheceria", async () => {
    const bytes = await imagem(10, 10).jpeg().toBuffer();
    await expect(preparar(bytes, "produto-1")).rejects.toThrow(/base/);
  });
});
