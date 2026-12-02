// Chamados de centenas de lojas caem num único WhatsApp do dono: o botão
// "Suporte pelo WhatsApp" do painel abria `wa.me/<número>` sem texto, e ele
// não sabia de qual loja vinha. O link agora abre a conversa já dizendo o nome
// e o endereço da loja. O número destino é o mesmo de sempre.
import {
  MAXIMO_DO_NOME_NO_SUPORTE,
  linkDeSuporteWhatsappDaLoja,
  linkWhatsappDoCliente,
} from "@/lib/whatsapp-do-cliente";
import { describe, expect, it } from "vitest";

const NUMERO = "34999999999";
const BASE = "https://wa.me/5534999999999";

function textoDe(link: string | null): string {
  expect(link).not.toBeNull();
  const url = new URL(link as string);
  return url.searchParams.get("text") ?? "";
}

describe("linkDeSuporteWhatsappDaLoja", () => {
  it("abre a conversa dizendo o nome e o endereço da loja", () => {
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome: "Doces da Ana",
      endereco: "doces.example.com.br",
    });
    expect(link).toBe(
      `${BASE}?text=${encodeURIComponent(
        "Olá! Sou da loja Doces da Ana (doces.example.com.br) e preciso de ajuda com: ",
      )}`,
    );
  });

  it("mantém o número destino exatamente como o link sem texto", () => {
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome: "Loja",
      endereco: "loja.example.com",
    });
    expect((link as string).split("?")[0]).toBe(linkWhatsappDoCliente(NUMERO));
  });

  it("número que não abre conversa continua sem link", () => {
    expect(
      linkDeSuporteWhatsappDaLoja("12345", { nome: "Loja", endereco: "a.com" }),
    ).toBeNull();
    expect(linkDeSuporteWhatsappDaLoja(null, { nome: "Loja" })).toBeNull();
    expect(linkDeSuporteWhatsappDaLoja(undefined, undefined)).toBeNull();
  });

  it("sem endereço, diz só o nome", () => {
    const texto = textoDe(
      linkDeSuporteWhatsappDaLoja(NUMERO, { nome: "Doces da Ana" }),
    );
    expect(texto).toBe(
      "Olá! Sou da loja Doces da Ana e preciso de ajuda com: ",
    );
  });

  it("sem nome, diz só o endereço", () => {
    const texto = textoDe(
      linkDeSuporteWhatsappDaLoja(NUMERO, { endereco: "doces.example.com.br" }),
    );
    expect(texto).toBe(
      "Olá! Sou da loja do endereço doces.example.com.br e preciso de ajuda com: ",
    );
  });

  it.each([
    [undefined],
    [{}],
    [{ nome: null, endereco: null }],
    [{ nome: "   ", endereco: "\n\t" }],
  ])("sem nome nem endereço (%j) cai numa mensagem genérica", (loja) => {
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, loja);
    const texto = textoDe(link);
    expect(texto).toBe("Olá! Preciso de ajuda com a minha loja: ");
    expect(link).not.toContain("undefined");
    expect(link).not.toContain("null");
    expect((link as string).startsWith(`${BASE}?text=`)).toBe(true);
  });

  it("nome com acento, emoji, &, ? e # chega inteiro e sem quebrar a URL", () => {
    const nome = "Café & Cia? #1 Açaí 🍓";
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome,
      endereco: "cafe.example.com",
    }) as string;
    const url = new URL(link);
    // Um único parâmetro, sem fragmento: nada do nome escapou para a URL.
    expect([...url.searchParams.keys()]).toEqual(["text"]);
    expect(url.hash).toBe("");
    expect(url.searchParams.get("text")).toBe(
      `Olá! Sou da loja ${nome} (cafe.example.com) e preciso de ajuda com: `,
    );
    // Nenhum caractere reservado cru depois do "?text=".
    expect(link.slice(link.indexOf("?text=") + 6)).not.toMatch(/[&?#\s]/);
  });

  it("nome gigante é cortado e a URL fica abaixo do limite", () => {
    const nome = "Loja ".repeat(400);
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome,
      endereco: "loja.example.com",
    }) as string;
    const texto = textoDe(link);
    expect(texto.length).toBeLessThan(200);
    expect(texto).toContain("(loja.example.com)");
    expect(link.length).toBeLessThan(1500);
  });

  it("corta o nome em MAXIMO_DO_NOME_NO_SUPORTE letras, sem partir emoji ao meio", () => {
    const nome = "🍓".repeat(MAXIMO_DO_NOME_NO_SUPORTE + 30);
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, { nome }) as string;
    const texto = textoDe(link);
    expect(texto).toBe(
      `Olá! Sou da loja ${"🍓".repeat(MAXIMO_DO_NOME_NO_SUPORTE)} e preciso de ajuda com: `,
    );
    expect(link.length).toBeLessThan(1500);
  });

  it("nome gigante de emoji (o pior caso da codificação) ainda cabe na URL", () => {
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome: "🍓".repeat(5000),
      endereco: `${"a".repeat(60)}.example.com`,
    }) as string;
    expect(link.length).toBeLessThan(1500);
  });

  it("o limite do link vale mesmo no pior caso das duas partes juntas", () => {
    // 60 emoji (12 caracteres cada, codificados) + 100 letras de 3 bytes (9
    // cada): passa de 1500 se só cada parte for limitada.
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome: "🍓".repeat(MAXIMO_DO_NOME_NO_SUPORTE),
      endereco: "あ".repeat(100),
    }) as string;
    expect(link.length).toBeLessThanOrEqual(1500);
    expect(textoDe(link)).toBe("Olá! Preciso de ajuda com a minha loja: ");
  });

  it("quebra de linha e espaços repetidos no nome viram um espaço só", () => {
    const texto = textoDe(
      linkDeSuporteWhatsappDaLoja(NUMERO, {
        nome: "  Doces\n\n da   Ana\t",
        endereco: " doces.example.com ",
      }),
    );
    expect(texto).toBe(
      "Olá! Sou da loja Doces da Ana (doces.example.com) e preciso de ajuda com: ",
    );
  });

  it("endereço absurdo de longo não é cortado ao meio: some, e fica o nome", () => {
    const texto = textoDe(
      linkDeSuporteWhatsappDaLoja(NUMERO, {
        nome: "Doces da Ana",
        endereco: `${"a".repeat(300)}.example.com`,
      }),
    );
    expect(texto).toBe(
      "Olá! Sou da loja Doces da Ana e preciso de ajuda com: ",
    );
  });

  it("letra solta de emoji (substituto órfão) é descartada, sem lançar", () => {
    expect(() =>
      linkDeSuporteWhatsappDaLoja(NUMERO, { nome: "Loja \uD83C" }),
    ).not.toThrow();
    const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
      nome: "Loja \uD83C",
      endereco: "loja.example.com",
    });
    expect(textoDe(link)).toContain("loja.example.com");
  });

  it("espaço dentro do endereço não entra na mensagem: só entra domínio sem espaços", () => {
    expect(
      textoDe(
        linkDeSuporteWhatsappDaLoja(NUMERO, {
          nome: "X",
          endereco: "loja exemplo .com",
        }),
      ),
    ).toBe("Olá! Sou da loja X (lojaexemplo.com) e preciso de ajuda com: ");
    expect(
      textoDe(
        linkDeSuporteWhatsappDaLoja(NUMERO, { endereco: "loja exemplo .com" }),
      ),
    ).toBe(
      "Olá! Sou da loja do endereço lojaexemplo.com e preciso de ajuda com: ",
    );
  });

  describe("a fronteira do limite do link (1500)", () => {
    const NOME = "🍓".repeat(MAXIMO_DO_NOME_NO_SUPORTE);

    /** Endereço (de "あ" + "a") que leva o link a EXATAMENTE `alvo` caracteres. */
    function enderecoParaLinkDe(alvo: number): string {
      const semEndereco = (endereco: string) =>
        `${BASE}?text=${encodeURIComponent(
          `Olá! Sou da loja ${NOME} (${endereco}) e preciso de ajuda com: `,
        )}`.length;
      const falta = alvo - semEndereco("");
      // "あ" custa 9 caracteres codificados; "a" custa 1.
      const endereco =
        "あ".repeat(Math.floor(falta / 9)) + "a".repeat(falta % 9);
      expect(semEndereco(endereco)).toBe(alvo);
      expect(endereco.length).toBeLessThanOrEqual(100);
      return endereco;
    }

    it("link com exatamente 1500 caracteres mantém o nome e o endereço", () => {
      const endereco = enderecoParaLinkDe(1500);
      const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
        nome: NOME,
        endereco,
      }) as string;
      expect(link.length).toBe(1500);
      expect(textoDe(link)).toBe(
        `Olá! Sou da loja ${NOME} (${endereco}) e preciso de ajuda com: `,
      );
    });

    it("link com 1501 caracteres cai para a mensagem genérica", () => {
      const link = linkDeSuporteWhatsappDaLoja(NUMERO, {
        nome: NOME,
        endereco: enderecoParaLinkDe(1501),
      }) as string;
      expect(textoDe(link)).toBe("Olá! Preciso de ajuda com a minha loja: ");
      expect(link.length).toBeLessThanOrEqual(1500);
    });
  });
});

describe("linkWhatsappDoCliente continua igual (sem texto)", () => {
  it("devolve o link puro, sem ?text=", () => {
    expect(linkWhatsappDoCliente(NUMERO)).toBe(BASE);
  });
});

// A limpeza de "letra solta" de emoji (substituto órfão) tem de ficar IDÊNTICA
// à versão anterior, que usava lookbehind: iPhone antigo (Safari < 16.4) não
// entende lookbehind e a regex LANÇAVA no desenho do painel. Estes casos
// travam o comportamento; a ausência de lookbehind em si é travada em
// `sem-lookbehind-em-regex-do-src.test.ts`.
describe("limpeza de substituto órfão no nome da loja", () => {
  const ALTO = "\uD83C"; // metade de cima de um emoji, sozinha
  const BAIXO = "\uDE00"; // metade de baixo de um emoji, sozinha
  const EMOJI = "\uD83D\uDE00"; // 😀 inteiro (par válido)

  const casos: Array<[string, string, string]> = [
    ["emoji válido fica inteiro", `Loja ${EMOJI}`, `Loja ${EMOJI}`],
    ["emoji válido no meio fica inteiro", `A${EMOJI}B`, `A${EMOJI}B`],
    ["alto órfão no fim some", `Loja ${ALTO}`, "Loja"],
    ["alto órfão no meio some", `Loja${ALTO}Doce`, "LojaDoce"],
    ["baixo órfão no começo some", `${BAIXO}Loja`, "Loja"],
    ["baixo órfão no meio some", `Loja${BAIXO}Doce`, "LojaDoce"],
    ["alto seguido de par: só o órfão some", `A${ALTO}${EMOJI}`, `A${EMOJI}`],
    [
      "par seguido de baixo: só o órfão some",
      `A${EMOJI}${BAIXO}B`,
      `A${EMOJI}B`,
    ],
    ["baixo seguido de alto invertidos somem", `A${BAIXO}${ALTO}B`, "AB"],
    ["texto sem emoji não muda", "Doces da Ana", "Doces da Ana"],
  ];

  it.each(casos)("%s", (_nome, entrada, esperado) => {
    const texto = textoDe(
      linkDeSuporteWhatsappDaLoja(NUMERO, { nome: entrada }),
    );
    expect(texto).toBe(`Olá! Sou da loja ${esperado} e preciso de ajuda com: `);
  });

  it("string vazia, só órfãos invertidos e null caem na mensagem genérica", () => {
    const generica = "Olá! Preciso de ajuda com a minha loja: ";
    expect(textoDe(linkDeSuporteWhatsappDaLoja(NUMERO, { nome: "" }))).toBe(
      generica,
    );
    expect(
      textoDe(linkDeSuporteWhatsappDaLoja(NUMERO, { nome: BAIXO + ALTO })),
    ).toBe(generica);
    expect(textoDe(linkDeSuporteWhatsappDaLoja(NUMERO, { nome: null }))).toBe(
      generica,
    );
  });
});
