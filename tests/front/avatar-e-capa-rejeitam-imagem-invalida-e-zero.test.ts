// @vitest-environment jsdom
//
// Regressão da Peça 3 do Trem 8: `compressImage` (avatars.ts) e
// `compressCoverImage` (covers.ts) precisam rejeitar com `IMAGEM_ILEGIVEL`
// quando a imagem decodificada tem dimensão 0x0 (ex.: SVG sem width/height),
// quando `getContext("2d")` é nulo, quando `drawImage`/`toDataURL` lança erro,
// ou quando `toDataURL` devolve `"data:,"`; além de garantir largura/altura >= 1
// em proporções extremas e anexar `onload`/`onerror` antes de `img.src`.
import { IMAGEM_ILEGIVEL } from "@/utils/avatars";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface ModoImagem {
  width: number;
  height: number;
  sincrono: boolean;
}

describe("compressImage e compressCoverImage — defesa contra 0x0, data:, e exceção síncrona", () => {
  let modoImagem: ModoImagem;
  let contexto: {
    fillStyle: string;
    fillRect: ReturnType<typeof vi.fn>;
    drawImage: ReturnType<typeof vi.fn>;
  } | null;
  let resultadoToDataURL: string;
  let canvasRegistrado: { width: number; height: number } | null;

  beforeEach(() => {
    modoImagem = { width: 64, height: 64, sincrono: false };
    contexto = {
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    };
    resultadoToDataURL = "data:image/jpeg;base64,OK";
    canvasRegistrado = null;

    class ImagemControlavel {
      width = modoImagem.width;
      height = modoImagem.height;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      #src = "";

      set src(valor: string) {
        this.#src = valor;
        if (modoImagem.sincrono) {
          this.onload?.();
        } else {
          setTimeout(() => this.onload?.(), 0);
        }
      }
      get src() {
        return this.#src;
      }
    }

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function (this: HTMLCanvasElement) {
        canvasRegistrado = { width: this.width, height: this.height };
        return contexto as any;
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(
      () => resultadoToDataURL,
    );
    vi.stubGlobal("Image", ImagemControlavel);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("rejeita com IMAGEM_ILEGIVEL quando img.width === 0 ou img.height === 0 (ex.: SVG 0x0)", async () => {
    modoImagem.width = 0;
    modoImagem.height = 0;
    const { compressImage } = await import("@/utils/avatars");
    const { compressCoverImage } = await import("@/utils/covers");

    await expect(compressImage("data:image/svg+xml,<svg/>")).rejects.toThrow(
      IMAGEM_ILEGIVEL,
    );
    await expect(
      compressCoverImage("data:image/svg+xml,<svg/>"),
    ).rejects.toThrow(IMAGEM_ILEGIVEL);
  });

  it("mantém canvas com largura e altura >= 1 mesmo em proporção extrema", async () => {
    const { compressImage } = await import("@/utils/avatars");
    const { compressCoverImage } = await import("@/utils/covers");

    modoImagem.width = 10000;
    modoImagem.height = 1;
    await expect(compressImage("data:image/png;base64,AA")).resolves.toBe(
      "data:image/jpeg;base64,OK",
    );
    expect(canvasRegistrado?.width).toBeGreaterThanOrEqual(1);
    expect(canvasRegistrado?.height).toBeGreaterThanOrEqual(1);

    modoImagem.width = 1;
    modoImagem.height = 10000;
    await expect(compressCoverImage("data:image/png;base64,AA")).resolves.toBe(
      "data:image/jpeg;base64,OK",
    );
    expect(canvasRegistrado?.width).toBeGreaterThanOrEqual(1);
    expect(canvasRegistrado?.height).toBeGreaterThanOrEqual(1);
  });

  it("rejeita com IMAGEM_ILEGIVEL quando getContext('2d') devolve null", async () => {
    contexto = null;
    const { compressImage } = await import("@/utils/avatars");
    const { compressCoverImage } = await import("@/utils/covers");

    await expect(compressImage("data:image/png;base64,AA")).rejects.toThrow(
      IMAGEM_ILEGIVEL,
    );
    await expect(
      compressCoverImage("data:image/png;base64,AA"),
    ).rejects.toThrow(IMAGEM_ILEGIVEL);
  });

  it('rejeita com IMAGEM_ILEGIVEL quando toDataURL devolve "data:,"', async () => {
    resultadoToDataURL = "data:,";
    const { compressImage } = await import("@/utils/avatars");
    const { compressCoverImage } = await import("@/utils/covers");

    await expect(compressImage("data:image/png;base64,AA")).rejects.toThrow(
      IMAGEM_ILEGIVEL,
    );
    await expect(
      compressCoverImage("data:image/png;base64,AA"),
    ).rejects.toThrow(IMAGEM_ILEGIVEL);
  });

  it("rejeita com IMAGEM_ILEGIVEL se drawImage lançar exceção dentro do onload", async () => {
    contexto!.drawImage.mockImplementation(() => {
      throw new Error("IndexSizeError");
    });
    const { compressImage } = await import("@/utils/avatars");
    const { compressCoverImage } = await import("@/utils/covers");

    await expect(compressImage("data:image/png;base64,AA")).rejects.toThrow(
      IMAGEM_ILEGIVEL,
    );
    await expect(
      compressCoverImage("data:image/png;base64,AA"),
    ).rejects.toThrow(IMAGEM_ILEGIVEL);
  });

  it("resolve normalmente quando onload dispara de forma síncrona na atribuição de img.src", async () => {
    modoImagem.sincrono = true;
    const { compressImage } = await import("@/utils/avatars");
    const { compressCoverImage } = await import("@/utils/covers");

    await expect(compressImage("data:image/png;base64,AA")).resolves.toBe(
      "data:image/jpeg;base64,OK",
    );
    await expect(compressCoverImage("data:image/png;base64,AA")).resolves.toBe(
      "data:image/jpeg;base64,OK",
    );
  });
});
