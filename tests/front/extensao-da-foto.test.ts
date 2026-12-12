import { extensaoDaFoto } from "@/lib/extensao-da-foto";
import { describe, expect, it } from "vitest";

const arq = (nome: string, tipo: string) =>
  new File(["x"], nome, { type: tipo });

describe("extensaoDaFoto", () => {
  it.each([
    ["IMG_1234", "image/jpeg", "jpg"],
    ["foto.jpeg", "image/jpeg", "jpg"],
    ["foto.jpg", "image/jpg", "jpg"],
    ["foto.ação", "image/png", "png"],
    ["foto.🔥", "image/webp", "webp"],
    ["animacao", "image/gif", "gif"],
    ["nova", "image/avif", "avif"],
    ["sem-ponto", "IMAGE/PNG; charset=utf-8", "png"],
  ])(
    "deriva a extensão do tipo: (%s, '%s') -> %s",
    (nome, tipo, esperada) => {
      expect(extensaoDaFoto(arq(nome, tipo))).toBe(esperada);
    },
  );

  it.each([
    ["foto.PNG", "", "png"],
    ["foto.jpeg", "", "jpeg"],
    ["minha.foto.webp", "application/octet-stream", "webp"],
    ["foto.jp2", "image/jp2", "jp2"],
  ])(
    "sem tipo mapeado, usa a extensão segura do nome em minúsculas: (%s, '%s') -> %s",
    (nome, tipo, esperada) => {
      expect(extensaoDaFoto(arq(nome, tipo))).toBe(esperada);
    },
  );

  it.each([
    "IMG_1234",
    "IMG",
    ".png",
    "foto.",
    "foto.a",
    "foto.extensao",
    "foto.ação",
    "foto.🔥",
    "foto.jp g",
    "pasta.com/foto",
    "",
  ])("nome '%s' sem tipo e sem extensão segura cai em jpg", (nome) => {
    expect(extensaoDaFoto(arq(nome, ""))).toBe("jpg");
    expect(extensaoDaFoto(arq(nome, "application/octet-stream"))).toBe("jpg");
  });
});
