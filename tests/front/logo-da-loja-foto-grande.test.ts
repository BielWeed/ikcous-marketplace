import { createHash, webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import {
  IdentityImageError,
  prepareIdentityImage,
} from "@/lib/prepareIdentityImage";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// L5-21 (caça "foto do celular no painel", 02/12): a foto do iPhone escolhida
// como logo entrava inteira (ou, passando de 20 MB, era recusada). Aqui o
// decodificador é falso e o canvas também; os bytes e as medidas são reais
// (sharp + image-dimensions). Só o runner de Chromium certifica pixel de verdade.
const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new (html: string) => { window: { DOMParser: typeof DOMParser } };
};
const dom = new JSDOM("");
const MB = 1024 * 1024;

// PNG sintético: assinatura + IHDR + (tRNS opcional) + IDAT de zeros + IEND.
// O image-dimensions só lê o IHDR; o decodificador é falso, então o recheio basta.
function pngSintetico(
  largura: number,
  altura: number,
  opcoes: { tipoDeCor: 2 | 6; bytes: number; trns?: boolean },
) {
  const chunk = (tipo: string, dados: Uint8Array) => {
    const saida = new Uint8Array(12 + dados.length);
    const view = new DataView(saida.buffer);
    view.setUint32(0, dados.length);
    saida.set(new TextEncoder().encode(tipo), 4);
    saida.set(dados, 8);
    return saida;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, largura);
  v.setUint32(4, altura);
  ihdr[8] = 8;
  ihdr[9] = opcoes.tipoDeCor;
  const partes = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    ...(opcoes.trns ? [chunk("tRNS", new Uint8Array(6))] : []),
    chunk("IDAT", new Uint8Array(opcoes.bytes)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = partes.reduce((soma, p) => soma + p.length, 0);
  const saida = new Uint8Array(total);
  let posicao = 0;
  for (const parte of partes) {
    saida.set(parte, posicao);
    posicao += parte.length;
  }
  return saida;
}
const arquivo = (bytes: Uint8Array, type: string) =>
  new Blob([new Uint8Array(bytes)], { type });
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const opcoesDaLogo = () => ({
  signal: new AbortController().signal,
  reduzirParaLogo: true,
});
const semOpcao = () => ({ signal: new AbortController().signal });

let dimensoesDaImagem = { largura: 32, altura: 16 };
let canvases: {
  largura: number;
  altura: number;
  tipo?: string;
  qualidade?: unknown;
  desenhos: unknown[][];
}[];
let semContexto = false;
// true: o canvas devolve pixels de foto (ruído, PNG pesado); false: arte chapada.
let canvasDeFoto = false;
class ImagemFalsa {
  src = "";
  onload = null;
  onerror = null;
  get naturalWidth() {
    return dimensoesDaImagem.largura;
  }
  get naturalHeight() {
    return dimensoesDaImagem.altura;
  }
  async decode() {}
  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
}
beforeEach(() => {
  canvases = [];
  semContexto = false;
  canvasDeFoto = false;
  dimensoesDaImagem = { largura: 32, altura: 16 };
  vi.stubGlobal("Image", ImagemFalsa);
  vi.stubGlobal("DOMParser", dom.window.DOMParser);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("document", {
    createElement: (nome: string) => {
      if (nome !== "canvas") throw Error("UNEXPECTED_DOM");
      const registro = {
        largura: 0,
        altura: 0,
        desenhos: [] as unknown[][],
        tipo: undefined as string | undefined,
        qualidade: undefined as unknown,
      };
      canvases.push(registro);
      return {
        set width(valor: number) {
          registro.largura = valor;
        },
        set height(valor: number) {
          registro.altura = valor;
        },
        getContext: () =>
          semContexto
            ? null
            : {
                fillRect: () => {},
                drawImage: (...args: unknown[]) => registro.desenhos.push(args),
              },
        toBlob(
          retorno: (blob: Blob | null) => void,
          tipo: string,
          qualidade?: unknown,
        ) {
          registro.tipo = tipo;
          registro.qualidade = qualidade;
          const base = sharp({
            create: {
              width: registro.largura,
              height: registro.altura,
              channels: canvasDeFoto ? 3 : 4,
              background: "red",
              ...(canvasDeFoto
                ? { noise: { type: "gaussian", mean: 128, sigma: 60 } }
                : {}),
            },
          });
          void (tipo === "image/jpeg" ? base.jpeg() : base.png())
            .toBuffer()
            .then((buffer) =>
              retorno(new Blob([new Uint8Array(buffer)], { type: tipo })),
            );
        },
      };
    },
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:unit-test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("logo da loja a partir de foto de celular (L5-21)", () => {
  describe("sem a opção (como era; vale para fontes, favicon e ícones)", () => {
    it("PNG de 4032 x 3024 entra e sai com os mesmos bytes e as mesmas medidas", async () => {
      const original = pngSintetico(4032, 3024, {
        tipoDeCor: 2,
        bytes: 3 * MB,
      });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        semOpcao(),
      );
      expect(pronto.asset).toMatchObject({
        media_type: "image/png",
        width: 4032,
        height: 3024,
        bytes: original.length,
        sha256: sha(original),
      });
      expect(canvases).toHaveLength(0);
    });

    it("PNG de 25 MB (foto do iPhone convertida) é recusado por tamanho", async () => {
      const original = pngSintetico(4032, 3024, {
        tipoDeCor: 2,
        bytes: 25 * MB,
      });
      await expect(
        prepareIdentityImage(arquivo(original, "image/png"), semOpcao()),
      ).rejects.toMatchObject({ code: "IDENTITY_IMAGE_SIZE" });
    });
  });

  describe("com reduzirParaLogo", () => {
    it("PNG opaco de 25 MB (foto) é aceito e sai como JPEG de até 1024 px", async () => {
      canvasDeFoto = true;
      dimensoesDaImagem = { largura: 4032, altura: 3024 };
      const original = pngSintetico(4032, 3024, {
        tipoDeCor: 2,
        bytes: 25 * MB,
      });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.media_type).toBe("image/jpeg");
      expect(pronto.asset.width).toBe(1024);
      expect(pronto.asset.height).toBe(768);
      expect(pronto.asset.bytes).toBe(pronto.blob.size);
      expect(pronto.blob.size).toBeLessThan(1 * MB);
      expect(canvases.at(-1)).toMatchObject({
        largura: 1024,
        altura: 768,
        tipo: "image/jpeg",
      });
    });

    it("JPEG de foto 4032 x 3024 continua JPEG, em até 1024 px", async () => {
      dimensoesDaImagem = { largura: 4032, altura: 3024 };
      const original = new Uint8Array(
        await sharp({
          create: {
            width: 4032,
            height: 3024,
            channels: 3,
            background: "blue",
          },
        })
          .jpeg()
          .toBuffer(),
      );
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/jpeg"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.media_type).toBe("image/jpeg");
      expect(Math.max(pronto.asset.width!, pronto.asset.height!)).toBe(1024);
      expect(canvases.at(-1)?.tipo).toBe("image/jpeg");
    });

    it("foto em pé (3024 x 4032) reduz pelo lado maior", async () => {
      canvasDeFoto = true;
      dimensoesDaImagem = { largura: 3024, altura: 4032 };
      const original = pngSintetico(3024, 4032, {
        tipoDeCor: 2,
        bytes: 3 * MB,
      });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.width).toBe(768);
      expect(pronto.asset.height).toBe(1024);
    });

    it("PNG com transparência (canal alfa) continua PNG: não vira fundo preto", async () => {
      canvasDeFoto = true; // pesado o bastante para virar JPEG se fosse opaco
      dimensoesDaImagem = { largura: 3000, altura: 2000 };
      const original = pngSintetico(3000, 2000, {
        tipoDeCor: 6,
        bytes: 2 * MB,
      });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.media_type).toBe("image/png");
      expect(pronto.asset.width).toBe(1024);
      expect(pronto.asset.height).toBe(683);
      expect(canvases.at(-1)?.tipo).toBe("image/png");
    });

    it("PNG sem canal alfa mas com tRNS (cor transparente) continua PNG", async () => {
      canvasDeFoto = true;
      dimensoesDaImagem = { largura: 3000, altura: 2000 };
      const original = pngSintetico(3000, 2000, {
        tipoDeCor: 2,
        bytes: 2 * MB,
        trns: true,
      });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.media_type).toBe("image/png");
    });

    it("logo que já cabe em 1024 px não é tocada", async () => {
      const original = pngSintetico(800, 600, { tipoDeCor: 6, bytes: 5000 });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.sha256).toBe(sha(original));
      expect(pronto.asset.width).toBe(800);
      expect(canvases).toHaveLength(0);
    });

    it("se a versão reduzida não ficar menor, fica a original", async () => {
      dimensoesDaImagem = { largura: 1100, altura: 1100 };
      const original = pngSintetico(1100, 1100, { tipoDeCor: 6, bytes: 100 });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.sha256).toBe(sha(original));
      expect(pronto.asset.width).toBe(1100);
    });

    it("arte chapada em PNG sem transparência fica PNG (JPEG borraria a borda)", async () => {
      dimensoesDaImagem = { largura: 3000, altura: 2000 };
      const original = pngSintetico(3000, 2000, {
        tipoDeCor: 2,
        bytes: 2 * MB,
      });
      const pronto = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      );
      expect(pronto.asset.media_type).toBe("image/png");
      expect(pronto.asset.width).toBe(1024);
    });

    it("logo pequena, mas com mais de 20 MB, continua recusada por tamanho", async () => {
      const original = pngSintetico(800, 600, { tipoDeCor: 2, bytes: 21 * MB });
      await expect(
        prepareIdentityImage(arquivo(original, "image/png"), opcoesDaLogo()),
      ).rejects.toMatchObject({ code: "IDENTITY_IMAGE_SIZE" });
    });

    it("passando de 50 MB ainda é recusada por tamanho", async () => {
      const original = pngSintetico(4032, 3024, {
        tipoDeCor: 2,
        bytes: 51 * MB,
      });
      await expect(
        prepareIdentityImage(arquivo(original, "image/png"), opcoesDaLogo()),
      ).rejects.toMatchObject({ code: "IDENTITY_IMAGE_SIZE" });
    });

    it("sem canvas disponível, falha como imagem que não abriu", async () => {
      semContexto = true;
      dimensoesDaImagem = { largura: 4032, altura: 3024 };
      const original = pngSintetico(4032, 3024, {
        tipoDeCor: 2,
        bytes: 3 * MB,
      });
      const erro = await prepareIdentityImage(
        arquivo(original, "image/png"),
        opcoesDaLogo(),
      ).catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(IdentityImageError);
      expect(erro).toMatchObject({ code: "IDENTITY_IMAGE_DECODE" });
    });

    it("SVG não é reduzido (já é vetor)", async () => {
      const pronto = await prepareIdentityImage(
        new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>']),
        opcoesDaLogo(),
      );
      expect(pronto.asset.media_type).toBe("image/svg+xml");
      expect(canvases).toHaveLength(0);
    });
  });
});
