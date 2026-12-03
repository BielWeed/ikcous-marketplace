// Protege as bordas do buffer da pistola USB (`repeat` e só-espaços) e do
// decodificador nativo (`new BarcodeDetector()` lançando exceção).
// Roda em `environment: "node"` (módulos puros, sem DOM).
import {
  type TeclaDoLeitor,
  criarBufferDoLeitorFisico,
} from "@/lib/leitor/buffer-do-leitor-fisico";
import {
  ErroDoDecodificador,
  type ModuloZxingReader,
  criarDecodificador,
} from "@/lib/leitor/decodificador";
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("buffer da pistola: auto-repeat e só-espaços", () => {
  let t = 0;
  const agora = () => t;
  let lidos: string[];

  beforeEach(() => {
    t = 1000;
    lidos = [];
  });

  function tecla(
    key: string,
    extra: Partial<TeclaDoLeitor> = {},
  ): TeclaDoLeitor {
    return { key, ...extra };
  }

  function enviar(
    buffer: ReturnType<typeof criarBufferDoLeitorFisico>,
    eventos: readonly TeclaDoLeitor[],
    passoMs = 10,
  ): void {
    for (const evento of eventos) {
      buffer.aoPressionarTecla(evento);
      t += passoMs;
    }
  }

  it("tecla segurada (evento.repeat === true) limpa o buffer e não vira leitura", () => {
    const buffer = criarBufferDoLeitorFisico({
      aoLer: (codigo) => lidos.push(codigo),
      agora,
    });
    const preventDefault = vi.fn();

    // Primeira tecla não repetida seguida de auto-repeat rápido do SO.
    enviar(buffer, [
      tecla("7", { repeat: false }),
      tecla("7", { repeat: true }),
      tecla("7", { repeat: true }),
      tecla("7", { repeat: true }),
      tecla("7", { repeat: true }),
    ]);
    buffer.aoPressionarTecla(tecla("Enter", { preventDefault }));

    expect(lidos).toEqual([]);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("repeat no meio de uma sequência descarta o que havia acumulado antes", () => {
    const buffer = criarBufferDoLeitorFisico({
      aoLer: (codigo) => lidos.push(codigo),
      agora,
    });
    const preventDefault = vi.fn();

    enviar(buffer, [
      tecla("7"),
      tecla("8"),
      tecla("9", { repeat: true }),
      tecla("1"),
      tecla("2"),
    ]);
    buffer.aoPressionarTecla(tecla("Enter", { preventDefault }));

    // "78" foi limpo no repeat; sobrou só "12" (abaixo do mínimo de 4).
    expect(lidos).toEqual([]);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("Enter com repeat === true não dispara leitura nem preventDefault", () => {
    const buffer = criarBufferDoLeitorFisico({
      aoLer: (codigo) => lidos.push(codigo),
      agora,
    });
    const preventDefault = vi.fn();

    enviar(buffer, [tecla("0"), tecla("0"), tecla("1"), tecla("2")]);
    buffer.aoPressionarTecla(tecla("Enter", { repeat: true, preventDefault }));

    expect(lidos).toEqual([]);
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("pistola real (repeat: false) com dígitos repetidos e zeros à esquerda continua lendo", () => {
    const buffer = criarBufferDoLeitorFisico({
      aoLer: (codigo) => lidos.push(codigo),
      agora,
    });
    const preventDefault = vi.fn();

    enviar(
      buffer,
      [..."0012345"].map((k) => tecla(k, { repeat: false })),
    );
    buffer.aoPressionarTecla(tecla("Enter", { repeat: false, preventDefault }));

    expect(lidos).toEqual(["0012345"]);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it("buffer só com espaços em branco não dispara aoLer nem chama preventDefault no Enter", () => {
    const buffer = criarBufferDoLeitorFisico({
      aoLer: (codigo) => lidos.push(codigo),
      agora,
    });
    const preventDefault = vi.fn();

    enviar(buffer, [
      tecla(" "),
      tecla(" "),
      tecla(" "),
      tecla(" "),
      tecla(" "),
    ]);
    buffer.aoPressionarTecla(tecla("Enter", { preventDefault }));

    expect(lidos).toEqual([]);
    expect(preventDefault).not.toHaveBeenCalled();

    // Depois do descarte, uma leitura válida funciona normalmente.
    t += 200;
    enviar(
      buffer,
      [..."0012345"].map((k) => tecla(k)),
    );
    buffer.aoPressionarTecla(tecla("Enter", { preventDefault }));
    expect(lidos).toEqual(["0012345"]);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });
});

describe("decodificador: falha no construtor nativo degrada limpo para ZXing", () => {
  it("quando getSupportedFormats aprova mas new BarcodeDetector() lança, degrada para zxing", async () => {
    class BarcodeDetectorQueLancaNoNew {
      static getSupportedFormats = vi
        .fn()
        .mockResolvedValue(["ean_13", "code_128"]);
      constructor() {
        throw new TypeError("formato rejeitado na construção");
      }
      detect = vi.fn(async () => []);
    }

    const readBarcodes = vi.fn(async () => [
      { text: "7891000315507", format: "EAN13" },
    ]);
    const carregarFallback = vi.fn(
      async (): Promise<ModuloZxingReader> => ({ readBarcodes }),
    );

    const decodificador = await criarDecodificador({
      escopo: { BarcodeDetector: BarcodeDetectorQueLancaNoNew as never },
      carregarFallback,
    });

    expect(decodificador.motor).toBe("zxing");
    expect(decodificador.entrada).toBe("imageData");
    expect(carregarFallback).not.toHaveBeenCalled();

    const imagem = {
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    } as unknown as ImageData;
    const leituras = await decodificador.detectar(imagem);
    expect(leituras).toEqual([{ codigo: "7891000315507", formato: "ean_13" }]);
    expect(carregarFallback).toHaveBeenCalledTimes(1);
  });

  it("quando getSupportedFormats lança síncronamente, degrada para zxing sem vazar erro", async () => {
    class BarcodeDetectorSincronoQueLanca {
      static getSupportedFormats(): Promise<readonly string[]> {
        throw new Error("falha síncrona na API nativa");
      }
      detect = vi.fn(async () => []);
    }

    const carregarFallback = vi.fn(
      async (): Promise<ModuloZxingReader> => ({
        readBarcodes: vi.fn(async () => []),
      }),
    );

    const decodificador = await criarDecodificador({
      escopo: { BarcodeDetector: BarcodeDetectorSincronoQueLanca as never },
      carregarFallback,
    });

    expect(decodificador.motor).toBe("zxing");
  });

  it("quando new BarcodeDetector() lança e carregarFallback é null, rejeita com sem_suporte", async () => {
    class BarcodeDetectorQueLancaNoNew {
      static getSupportedFormats = vi
        .fn()
        .mockResolvedValue(["ean_13", "code_128"]);
      constructor() {
        throw new TypeError("falhou");
      }
      detect = vi.fn(async () => []);
    }

    await expect(
      criarDecodificador({
        escopo: { BarcodeDetector: BarcodeDetectorQueLancaNoNew as never },
        carregarFallback: null,
      }),
    ).rejects.toSatisfy(
      (erro: unknown) =>
        erro instanceof ErroDoDecodificador && erro.origem === "sem_suporte",
    );
  });
});
