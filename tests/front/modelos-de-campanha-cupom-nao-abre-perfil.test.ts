// Modelos de campanha que oferecem cupom devem levar a cliente para onde ela
// pode comprar (vitrine ou busca), nunca para /profile (tela sem produto nem
// cupom e que joga visitante deslogada no login).
import { MODELOS_DE_CAMPANHA } from "@/lib/modelos-de-campanha";
import { describe, expect, it } from "vitest";

const modelos = Object.values(MODELOS_DE_CAMPANHA);

describe("modelos de campanha com cupom", () => {
  it("nenhum modelo cujo texto cita 'cupom' usa url '/profile'", () => {
    const comCupom = modelos.filter((modelo) => {
      const texto = [
        modelo.title,
        modelo.desc,
        modelo.mensagem.title,
        modelo.mensagem.body,
      ].join(" ");
      return /cupom/i.test(texto);
    });

    expect(comCupom.length).toBeGreaterThan(0);
    for (const modelo of comCupom) {
      expect(modelo.mensagem.url).not.toBe("/profile");
    }
  });

  it("modelo 'Cupom de boas-vindas' abre a vitrine ('/')", () => {
    expect(MODELOS_DE_CAMPANHA.value.mensagem.url).toBe("/");
  });
});
