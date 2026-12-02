import { rotaDoBackupDaArte } from "@/lib/backup-da-arte-do-banner";
import { describe, expect, it } from "vitest";

const PASTA =
  "https://novalojagratisaaaaaa.supabase.co/storage/v1/object/public/banners/";
const HORA = 1_800_000_000_000;

describe("rotaDoBackupDaArte", () => {
  it("arquivo do bucket: copia para backup/<nome>_<hora>.<ext>", () => {
    expect(rotaDoBackupDaArte(`${PASTA}1791-abc.jpg`, HORA)).toEqual({
      tipo: "copiar",
      origem: "1791-abc.jpg",
      destino: `backup/1791-abc_${HORA}.jpg`,
    });
  });

  it("nome marcado (-vw): a marca fica no nome, a hora vem depois", () => {
    expect(
      rotaDoBackupDaArte(`${PASTA}1791565996435-7tdkqgfb019-vw.png`, HORA),
    ).toEqual({
      tipo: "copiar",
      origem: "1791565996435-7tdkqgfb019-vw.png",
      destino: `backup/1791565996435-7tdkqgfb019-vw_${HORA}.png`,
    });
  });

  it("nome com espaço codificado: a origem é o nome de verdade", () => {
    expect(rotaDoBackupDaArte(`${PASTA}minha%20arte.png`, HORA)).toEqual({
      tipo: "copiar",
      origem: "minha arte.png",
      destino: `backup/minha arte_${HORA}.png`,
    });
  });

  it("sem extensão: a hora vai no fim", () => {
    expect(rotaDoBackupDaArte(`${PASTA}semextensao`, HORA)).toEqual({
      tipo: "copiar",
      origem: "semextensao",
      destino: `backup/semextensao_${HORA}`,
    });
  });

  it("já dentro de backup/: não mexe", () => {
    expect(rotaDoBackupDaArte(`${PASTA}backup/a_1.png`, HORA)).toEqual({
      tipo: "backup",
    });
  });

  it.each([
    ["vazio", ""],
    ["nulo", null],
    ["indefinido", undefined],
    ["não é endereço", "banner.png"],
    ["placeholder no bucket", `${PASTA}placeholder.png`],
    ["placeholder de outro host", "https://placehold.co/600x200"],
    [
      "outro bucket",
      "https://x.supabase.co/storage/v1/object/public/products/a.png",
    ],
    ["pasta do bucket sem arquivo", PASTA],
    ["subpasta que não é backup", `${PASTA}pasta/a.png`],
    ["barra codificada", `${PASTA}a%2Fb.png`],
    ["sobe de pasta", `${PASTA}%2E%2E%2Fsegredo.png`],
    ["codificação quebrada", `${PASTA}%E0%A4%A.png`],
  ])("fora do que é nosso (%s): segue o caminho de sempre", (_nome, url) => {
    expect(rotaDoBackupDaArte(url as string | null | undefined, HORA)).toEqual({
      tipo: "fora",
    });
  });
});
