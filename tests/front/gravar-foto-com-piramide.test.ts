import { gravarFotoComPiramide } from "@/lib/gravar-foto-com-piramide";
import { LADOS } from "@/lib/piramide-da-foto-nomes";
import { expect, it, vi } from "vitest";

const base = "aabbccdd-0000-4000-8000-aabbccddeeff";
const foto = new File(["original"], "foto.jpg", { type: "image/jpeg" });
const piramide = async () => ({
  marca: "w" as const,
  copias: LADOS.map((lado) => ({
    lado,
    arquivo: new Blob(["cópia"], { type: "image/webp" }),
  })),
});

it("envia a original sem marca se uma cópia falha, mesmo com a limpeza pendurada", async () => {
  const original = `${base}.jpg`;
  const bucket = {
    upload: vi.fn(async (caminho: string) => ({
      error: caminho === original ? null : new Error("cópia indisponível"),
    })),
    remove: vi.fn(() => new Promise(() => {})),
    getPublicUrl: () => ({
      data: { publicUrl: "https://example.test/foto.jpg" },
    }),
  };
  const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(
      gravarFotoComPiramide({ bucket, base, ext: "jpg", foto, piramide }),
    ).resolves.toBe(original);
    expect(bucket.remove).toHaveBeenCalledOnce();
  } finally {
    aviso.mockRestore();
  }
}, 1000);

it.each([
  { falhouCopia: true, cenario: "envia a original sem marca" },
  { falhouCopia: false, cenario: "propaga a falha da original marcada" },
])("$cenario mesmo quando a limpeza rejeita", async ({ falhouCopia }) => {
  const semMarca = `${base}.jpg`;
  const marcada = `${base}-vw.jpg`;
  const copias = [`${base}-240.webp`, `${base}-480.webp`, `${base}-960.webp`];
  const erroDaOriginal = new Error("original indisponível");
  const erroDaLimpeza = new Error("limpeza indisponível");
  const bucket = {
    upload: vi.fn(async (caminho: string) => ({
      error:
        caminho === marcada
          ? erroDaOriginal
          : falhouCopia && caminho === copias[0]
            ? new Error("cópia indisponível")
            : null,
    })),
    remove: vi.fn().mockRejectedValue(erroDaLimpeza),
    getPublicUrl: () => ({
      data: { publicUrl: "https://example.test/foto.jpg" },
    }),
  };
  const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const envio = gravarFotoComPiramide({
      bucket,
      base,
      ext: "jpg",
      foto,
      piramide,
    });
    if (falhouCopia) {
      await expect(envio).resolves.toBe(semMarca);
    } else {
      await expect(envio).rejects.toBe(erroDaOriginal);
    }
    expect(bucket.remove).toHaveBeenCalledExactlyOnceWith(copias);
    expect(aviso).toHaveBeenCalledWith(
      expect.stringContaining("cópias não apagadas"),
      copias,
      erroDaLimpeza,
    );
  } finally {
    aviso.mockRestore();
  }
});
