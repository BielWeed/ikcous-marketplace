import { montarMensagemWhatsappDoProduto } from "@/lib/mensagem-whatsapp-do-produto";
import { describe, expect, it } from "vitest";

describe("montarMensagemWhatsappDoProduto", () => {
  it("monta mensagem com produto, variação e preço quando disponível", () => {
    expect(
      montarMensagemWhatsappDoProduto({
        nomeDoProduto: "Camisa Polo",
        variacoes: [{ name: "Tamanho", value: "G" }],
        preco: 89.9,
        faltaAlgo: false,
        esgotado: false,
      }),
    ).toBe(
      "Olá! Tenho interesse no produto: Camisa Polo (Tamanho: G) - R$ 89,90",
    );
  });

  it("não inclui preço quando o produto ou a variação está esgotado/pausado", () => {
    expect(
      montarMensagemWhatsappDoProduto({
        nomeDoProduto: "Camisa Polo",
        variacoes: [],
        preco: 89.9,
        faltaAlgo: false,
        esgotado: true,
      }),
    ).toBe("Olá! Tenho interesse no produto: Camisa Polo");

    expect(
      montarMensagemWhatsappDoProduto({
        nomeDoProduto: "Camisa Polo",
        variacoes: [{ name: "Tamanho", value: "G" }],
        preco: 89.9,
        faltaAlgo: false,
        esgotado: true,
      }),
    ).toBe("Olá! Tenho interesse no produto: Camisa Polo (Tamanho: G)");
  });

  it("não inclui preço quando a escolha de variações está incompleta", () => {
    expect(
      montarMensagemWhatsappDoProduto({
        nomeDoProduto: "Camisa Polo",
        variacoes: [{ name: "Cor", value: "Azul" }],
        preco: 89.9,
        faltaAlgo: true,
        esgotado: false,
      }),
    ).toBe("Olá! Tenho interesse no produto: Camisa Polo (Cor: Azul)");
  });

  it("remove substitutos UTF-16 órfãos no nome e nas variações sem quebrar encodeURIComponent", () => {
    const ALTO = "\uD83D";
    const BAIXO = "\uDE00";
    const mensagem = montarMensagemWhatsappDoProduto({
      nomeDoProduto: `Camisa ${ALTO} Verão ☀️${BAIXO}`,
      variacoes: [
        { name: `Cor${ALTO}`, value: `Azul${BAIXO} 👕` },
        { name: "Tamanho", value: ALTO },
      ],
      preco: 59.9,
      faltaAlgo: false,
      esgotado: false,
    });

    expect(mensagem).toBe(
      "Olá! Tenho interesse no produto: Camisa  Verão ☀️ (Cor: Azul 👕) - R$ 59,90",
    );
    expect(() => encodeURIComponent(mensagem)).not.toThrow();
    expect(decodeURIComponent(encodeURIComponent(mensagem))).toBe(mensagem);
  });
});
