// @vitest-environment jsdom
//
// Foto de devolução com MENOS de 400 KB não passa pelo redimensionamento (que
// redesenha a imagem e já perde o EXIF): subia crua, com o GPS do aparelho do
// cliente (onde ele mora) guardado no arquivo. Agora passa pelo mesmo
// `arquivoJpegSemExif` de produto e banner. PNG e WebP (também aceitos pelo
// bucket `devolucoes`) sobem como vieram, com o mesmo tipo.
//
// Storage é DUBLÊ: nada sobe de verdade.
import type { DevolucaoDoCliente } from "@/hooks/useDevolucaoCliente";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comExif, exifComGps, jpegSintetico } from "./fixtures/jpeg-com-gps";

const { rpc, upload, from } = vi.hoisted(() => {
  const upload = vi.fn();
  return {
    rpc: vi.fn(),
    upload,
    from: vi.fn(() => ({ upload, remove: vi.fn() })),
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc, storage: { from } },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const raizes: Array<{ unmount: () => void }> = [];

async function montarSonda() {
  const { useDevolucaoCliente } = await import("@/hooks/useDevolucaoCliente");
  const leituras: DevolucaoDoCliente[] = [];
  function Sonda() {
    leituras.push(useDevolucaoCliente("o-1", false));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  raizes.push(root);
  await act(async () => {
    root.render(createElement(Sonda));
  });
  return () => leituras[leituras.length - 1];
}

const bytesDe = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: null, error: null });
  upload.mockResolvedValue({ data: { path: "x" }, error: null });
});

afterEach(() => {
  for (const raiz of raizes.splice(0)) act(() => raiz.unmount());
});

describe("useDevolucaoCliente — foto pequena não leva o GPS do cliente", () => {
  it("JPEG pequeno com GPS sobe SEM o EXIF, como JPEG", async () => {
    const atual = await montarSonda();
    const comGps = new File([comExif(jpegSintetico, exifComGps())], "f.jpg", {
      type: "image/jpeg",
    });
    expect(comGps.size).toBeLessThan(400 * 1024);
    let desfecho: unknown;
    await act(async () => {
      desfecho = await atual().enviarFoto(comGps, "u-1");
    });
    expect(desfecho).toMatchObject({ ok: true });
    const enviado = upload.mock.calls[0][1] as File;
    expect(enviado.type).toBe("image/jpeg");
    expect(await bytesDe(enviado)).toEqual(jpegSintetico);
    expect(upload.mock.calls[0][2]).toEqual({
      contentType: "image/jpeg",
      upsert: false,
    });
  });

  it.each([
    ["image/png", "f.png"],
    ["image/webp", "f.webp"],
  ])("%s sobe como veio, com o mesmo tipo", async (tipo, nome) => {
    const atual = await montarSonda();
    const arquivo = new File(["conteudo"], nome, { type: tipo });
    await act(async () => {
      await atual().enviarFoto(arquivo, "u-1");
    });
    expect(upload.mock.calls[0][1]).toBe(arquivo);
    expect(upload.mock.calls[0][2]).toEqual({
      contentType: tipo,
      upsert: false,
    });
  });
});
