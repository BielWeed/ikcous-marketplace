import { branding } from "@/config/branding";
import {
  mensagemDoStatusNoWhatsapp,
  rotuloDoStatusParaACliente,
} from "@/lib/mensagem-do-status-no-whatsapp";
// A mensagem que o botão de WhatsApp do painel abre para a cliente. Até a
// 1.5.107 ela dizia só "foi atualizado. Status: Enviado", sem o código de
// rastreio: a lojista tinha de digitar o código à mão, e a cliente que comprou
// como convidada (sem conta, sem sino, sem e-mail) não recebia nada além disso.
//
// Só ganha instruções extras para entrega com rastreio ou retirada pronta.
import { describe, expect, it } from "vitest";

const base = {
  nomeDoCliente: "Ana",
  numeroDoPedido: "A1B2C3",
  rotuloDoStatus: "Em Trânsito",
  nomeDaLoja: "Savy",
  status: "shipping" as const,
  retiradaNaLoja: false,
};

const retiradaPronta = {
  ...base,
  retiradaNaLoja: true,
  rotuloDoStatus: "Pronto para retirar",
};
const enderecoDeRetirada = "Rua São José, #42 & Cia";
const horarioDeAtendimento = "Seg a sex, das 9h às 18h";

describe("mensagemDoStatusNoWhatsapp", () => {
  it("usa o nome padrão da marca quando o nome da loja é invisível", () => {
    const mensagem = mensagemDoStatusNoWhatsapp({
      ...base,
      nomeDaLoja: "​",
    });
    expect(mensagem).toContain(`Obrigado por comprar na ${branding.appName}!`);
  });
  it("diz que o pedido está em separação, não que já foi separado", () => {
    const msg = mensagemDoStatusNoWhatsapp({
      ...base,
      status: "processing",
      rotuloDoStatus: rotuloDoStatusParaACliente("processing"),
    });
    expect(msg).toContain("Status: Em separação\n");
  });

  it.each([
    [
      enderecoDeRetirada,
      horarioDeAtendimento,
      "Retire em: Rua São José, #42 & Cia\nHorário: Seg a sex, das 9h às 18h\n",
    ],
    [
      enderecoDeRetirada,
      undefined,
      "Retire em: Rua São José, #42 & Cia\nConfirme o horário de retirada com a loja antes de vir.\n",
    ],
    [null, horarioDeAtendimento, "Horário: Seg a sex, das 9h às 18h\n"],
    [
      undefined,
      null,
      "Confirme o horário de retirada com a loja antes de vir.\n",
    ],
    ["  ", "  ", "Confirme o horário de retirada com a loja antes de vir.\n"],
  ])(
    "retirada pronta com endereço %s e horário %s",
    (endereco, horario, linhas) => {
      const dados = {
        ...retiradaPronta,
        enderecoDeRetirada: endereco,
        horarioDeAtendimento: horario,
      };
      expect(mensagemDoStatusNoWhatsapp(dados)).toBe(
        `Olá Ana!\n\nSeu pedido #A1B2C3 foi atualizado.\nStatus: Pronto para retirar\n${linhas}\nObrigado por comprar na Savy!`,
      );
    },
  );

  it("pede confirmação quando o endereço longo da loja perde o CEP no corte", () => {
    const mensagem = mensagemDoStatusNoWhatsapp({
      ...retiradaPronta,
      enderecoDeRetirada: `Rua ${"das Flores ".repeat(10)}, 123, ${"Bloco Azul ".repeat(7)} — ${"Bairro Novo ".repeat(6)}, ${"Cidade Nova ".repeat(7)}/MG — CEP 38500-000`,
      horarioDeAtendimento,
    });
    expect(mensagem).toMatch(
      /Retire em: .*…\n\(endereço resumido — confirme com a loja\)\nHorário:/,
    );
  });

  it("limita o endereço sem enviar um horário cortado", () => {
    const mensagem = mensagemDoStatusNoWhatsapp({
      ...retiradaPronta,
      enderecoDeRetirada: "界".repeat(5000),
      horarioDeAtendimento: "á".repeat(5000),
    });
    const url = `https://wa.me/5534999999999?text=${encodeURIComponent(mensagem)}`;
    expect(url.length).toBeLessThan(2000);
    expect(mensagem).toMatch(/Retire em: 界+…\n/);
    expect(mensagem).toContain(
      "Confirme o horário de retirada com a loja antes de vir.",
    );
    expect(mensagem).not.toContain("Horário: ");
    expect(new URL(url).searchParams.get("text")).toBe(mensagem);
  });

  it.each(["a".repeat(201), "á".repeat(109)])(
    "não envia parte do horário se exceder um dos dois limites",
    (horario) => {
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...retiradaPronta,
        horarioDeAtendimento: horario,
      });
      expect(mensagem).toContain(
        "Confirme o horário de retirada com a loja antes de vir.",
      );
      expect(mensagem).not.toContain("Horário: ");
    },
  );

  it("entrega a caminho não usa os dados de retirada", () => {
    const dados = {
      ...base,
      rotuloDoStatus: "A caminho",
      enderecoDeRetirada,
      horarioDeAtendimento,
    };
    expect(mensagemDoStatusNoWhatsapp(dados)).toBe(
      "Olá Ana!\n\nSeu pedido #A1B2C3 foi atualizado.\nStatus: A caminho\n\nObrigado por comprar na Savy!",
    );
  });
  it("sem rastreio, o texto é o de sempre, byte a byte", () => {
    expect(mensagemDoStatusNoWhatsapp(base)).toBe(
      "Olá Ana!\n\nSeu pedido #A1B2C3 foi atualizado.\nStatus: Em Trânsito\n\nObrigado por comprar na Savy!",
    );
  });

  it("enviado, de entrega e com código: leva o código e o link de rastreio", () => {
    expect(
      mensagemDoStatusNoWhatsapp({
        ...base,
        codigoDeRastreio: "AB123456789BR",
      }),
    ).toBe(
      "Olá Ana!\n\nSeu pedido #A1B2C3 foi atualizado.\nStatus: Em Trânsito\n" +
        "Código de rastreio: AB123456789BR\n" +
        "Acompanhe a entrega: https://www.melhorrastreio.com.br/rastreio/AB123456789BR\n\n" +
        "Obrigado por comprar na Savy!",
    );
  });

  it("limpa o código como o resto do app: sem espaços e em maiúsculas", () => {
    const msg = mensagemDoStatusNoWhatsapp({
      ...base,
      codigoDeRastreio: " ab 123 456 789 br\n",
    });
    expect(msg).toContain("Código de rastreio: AB123456789BR\n");
    expect(msg).toContain("/rastreio/AB123456789BR\n");
  });

  it("código vazio, só espaços ou nulo não vira linha de rastreio", () => {
    const semRastreio = mensagemDoStatusNoWhatsapp(base);
    for (const codigo of ["", "   ", "\n", null, undefined]) {
      expect(
        mensagemDoStatusNoWhatsapp({ ...base, codigoDeRastreio: codigo }),
      ).toBe(semRastreio);
    }
  });

  it("código legado só com pontuação não acrescenta código nem link à mensagem", () => {
    expect(
      mensagemDoStatusNoWhatsapp({ ...base, codigoDeRastreio: ".." }),
    ).toBe(mensagemDoStatusNoWhatsapp(base));
  });

  it("não acrescenta rastreio se o código legado for um link", () => {
    expect(
      mensagemDoStatusNoWhatsapp({
        ...base,
        codigoDeRastreio:
          "HTTPS://WWW.MELHORRASTREIO.COM.BR/RASTREIO/AA123456789BR",
      }),
    ).toBe(mensagemDoStatusNoWhatsapp(base));
  });

  it("retirada na loja nunca leva rastreio (ninguém está levando nada)", () => {
    const msg = mensagemDoStatusNoWhatsapp({
      ...base,
      rotuloDoStatus: "Pronto para retirar",
      retiradaNaLoja: true,
      codigoDeRastreio: "AB123456789BR",
    });
    expect(msg).not.toContain("rastreio");
    expect(msg).not.toContain("Acompanhe");
  });

  it("fora de 'enviado' não leva rastreio, mesmo com código gravado", () => {
    for (const status of [
      "pending",
      "processing",
      "delivered",
      "cancelled",
    ] as const) {
      const msg = mensagemDoStatusNoWhatsapp({
        ...base,
        status,
        codigoDeRastreio: "AB123456789BR",
      });
      expect(msg, status).not.toContain("rastreio");
    }
  });

  it("pedido cancelado não agradece a compra: avisa o cancelamento e abre a conversa", () => {
    const msg = mensagemDoStatusNoWhatsapp({
      ...base,
      status: "cancelled",
      rotuloDoStatus: "Cancelado",
    });
    expect(msg).toBe(
      "Olá Ana!\n\nSeu pedido #A1B2C3 foi atualizado.\nStatus: Cancelado\n\n" +
        "Qualquer dúvida sobre o cancelamento, é só responder esta mensagem.",
    );
    expect(msg).not.toContain("Obrigado");
  });

  it("retirada concluída diz 'Retirado' e mantém o fecho de agradecimento", () => {
    const msg = mensagemDoStatusNoWhatsapp({
      ...base,
      status: "delivered",
      retiradaNaLoja: true,
      rotuloDoStatus: rotuloDoStatusParaACliente("delivered", true),
    });
    expect(msg).toContain("Status: Retirado\n");
    expect(msg).not.toContain("Entregue");
    expect(msg.endsWith("Obrigado por comprar na Savy!")).toBe(true);
  });

  it("o nome do cliente e da loja entram sem tratamento extra (como antes)", () => {
    const msg = mensagemDoStatusNoWhatsapp({
      ...base,
      nomeDoCliente: "Cliente",
      nomeDaLoja: "Loja & Cia",
    });
    expect(msg.startsWith("Olá Cliente!")).toBe(true);
    expect(msg.endsWith("Obrigado por comprar na Loja & Cia!")).toBe(true);
  });

  // Pedido antigo com o nome só de espaços: o `||` do chamador tomava "   "
  // por nome e a mensagem abria "Olá    !". O nome é tratado aqui, na fonte.
  it.each([
    ["só espaços", "   ", "Olá Cliente!"],
    ["vazio", "", "Olá Cliente!"],
    ["com espaços nas pontas", "  Maria  ", "Olá Maria!"],
    ["com espaços sobrando no meio", "  Maria   Silva ", "Olá Maria Silva!"],
  ])("nome do cliente %s", (_descricao, nomeDoCliente, abertura) => {
    const msg = mensagemDoStatusNoWhatsapp({ ...base, nomeDoCliente });
    expect(
      msg.startsWith(`${abertura}

`),
    ).toBe(true);
  });

  describe("blindagem contra surrogates UTF-16 órfãos", () => {
    it("endereço e horário com surrogates órfãos não lançam URIError nem acusam resumo falso", () => {
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...retiradaPronta,
        nomeDoCliente: "Ana\uD83D 👋",
        nomeDaLoja: "Savy\uDC00 🛍️",
        enderecoDeRetirada: "Rua das Flores, 42\uD83D\nPerto da praça 🎉",
        horarioDeAtendimento: "Seg a sex \uD83C9h–18h \uDFFF👋",
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      expect(mensagem).toContain("Olá Ana 👋!\n\n");
      expect(mensagem).toContain(
        "Retire em: Rua das Flores, 42\nPerto da praça 🎉\n",
      );
      expect(mensagem).not.toContain("endereço resumido");
      expect(mensagem).toContain("Horário: Seg a sex 9h–18h 👋\n");
      expect(mensagem).toContain("Obrigado por comprar na Savy 🛍️!");
    });

    it("campos compostos apenas por surrogates órfãos caem nos fallbacks seguros", () => {
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...retiradaPronta,
        nomeDoCliente: "\uD83D",
        nomeDaLoja: "\uDC00\uD83C",
        enderecoDeRetirada: "  \uD83D  ",
        horarioDeAtendimento: "\uDE00",
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      expect(mensagem.startsWith("Olá Cliente!\n\n")).toBe(true);
      expect(mensagem).not.toContain("Retire em:");
      expect(mensagem).not.toContain("Horário:");
      expect(mensagem).toContain(
        "Confirme o horário de retirada com a loja antes de vir.\n",
      );
      expect(mensagem).toContain(
        `Obrigado por comprar na ${branding.appName}!`,
      );
    });

    it("endereço longo com surrogates órfãos e emojis na fronteira trunca sem partir par substituto", () => {
      const endereco = `${"😀".repeat(40)}\uD83D${"👩🏽\u200d🍳".repeat(30)}\uDC00`;
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...retiradaPronta,
        enderecoDeRetirada: endereco,
        horarioDeAtendimento,
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      const linha = mensagem.match(/Retire em: (.*)\n/)?.[1] ?? "";
      expect(linha.endsWith("…")).toBe(true);
      expect(encodeURIComponent(linha).length).toBeLessThanOrEqual(950);
      expect(mensagem).toContain("(endereço resumido — confirme com a loja)\n");
      expect(
        new URL(
          `https://wa.me/5534999999999?text=${encodeURIComponent(mensagem)}`,
        ).searchParams.get("text"),
      ).toBe(mensagem);
    });

    it("surrogate órfão no número do pedido ou rótulo nunca quebra encodeURIComponent no chamador", () => {
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...base,
        numeroDoPedido: "A1\uD83DB2",
        rotuloDoStatus: "A caminho \uDC00🎉",
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      expect(mensagem).toContain("Seu pedido #A1B2 foi atualizado.\n");
      expect(mensagem).toContain("Status: A caminho 🎉\n");
    });

    it("endereço acima de 300 caracteres com surrogate órfão não falha no loop por caractere", () => {
      const endereco = `Rua \uD83D${"das Flores ".repeat(30)}${"😀".repeat(20)}`;
      expect(endereco.length).toBeGreaterThan(300);
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...retiradaPronta,
        enderecoDeRetirada: endereco,
        horarioDeAtendimento,
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      expect(mensagem).toContain("(endereço resumido — confirme com a loja)\n");
    });

    it("horário com surrogate órfão sem endereço não lança URIError na checagem de tamanho", () => {
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...retiradaPronta,
        enderecoDeRetirada: null,
        horarioDeAtendimento: "Seg a sex 9h–18h \uD83D👋",
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      expect(mensagem).toContain("Horário: Seg a sex 9h–18h 👋\n");
    });

    it("código de rastreio com surrogate órfão não lança URIError e monta o link válido", () => {
      const mensagem = mensagemDoStatusNoWhatsapp({
        ...base,
        codigoDeRastreio: "AB123456789BR\uD83D",
      });
      expect(() => encodeURIComponent(mensagem)).not.toThrow();
      expect(mensagem).toContain("Código de rastreio: AB123456789BR\n");
      expect(mensagem).toContain(
        "Acompanhe a entrega: https://www.melhorrastreio.com.br/rastreio/AB123456789BR\n",
      );

      const soOrfao = mensagemDoStatusNoWhatsapp({
        ...base,
        codigoDeRastreio: "\uD83D",
      });
      expect(() => encodeURIComponent(soOrfao)).not.toThrow();
      expect(soOrfao).toBe(mensagemDoStatusNoWhatsapp(base));
    });
  });
});
