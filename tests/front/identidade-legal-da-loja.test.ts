// A loja pode dizer QUEM é (razão social, CNPJ ou CPF) e por onde falar
// (e-mail de atendimento), de forma opcional. Estas são as regras puras:
// o documento só vale com o dígito verificador certo, o e-mail só com forma de
// e-mail, o que está em branco vira "não disse" (null) e a linha que a cliente
// lê só junta o que existe. Nada aqui toca banco nem tela.
import { describe, expect, it } from "vitest";

import {
  type IdentidadeLegalDaLoja,
  documentoValido,
  emailDeAtendimentoValido,
  formatarDocumento,
  identidadeLegalDaLoja,
  identidadeLegalParaGravar,
  linhaDoResponsavel,
} from "@/lib/identidade-legal-da-loja";
import { codificarPunycode } from "@/lib/punycode-rotulo";

describe("documentoValido — CPF e CNPJ pelo dígito verificador", () => {
  it.each([
    ["529.982.247-25", "cpf"],
    ["52998224725", "cpf"],
    ["11.222.333/0001-81", "cnpj"],
    ["11222333000181", "cnpj"],
    // O exemplo OFICIAL da Receita para o CNPJ alfanumérico (valido desde
    // julho de 2026): base 12ABC34501DE, verificadores 35.
    ["12.ABC.345/01DE-35", "cnpj"],
    ["12abc34501de35", "cnpj"],
  ])("aceita %s como %s", (valor, tipo) => {
    expect(documentoValido(valor)).toBe(tipo);
  });

  it.each([
    ["CPF com o último dígito errado", "529.982.247-24"],
    ["CNPJ com o último dígito errado", "11.222.333/0001-82"],
    ["CNPJ alfanumérico com verificador errado", "12.ABC.345/01DE-36"],
    ["CPF de dígito repetido", "111.111.111-11"],
    ["CNPJ de dígito repetido", "00.000.000/0000-00"],
    ["curto demais", "1234567890"],
    ["12 caracteres", "112223330001"],
    ["comprido demais", "112223330001811"],
    ["só letras", "ABCDEFGHIJKLMN"],
    ["vazio", ""],
    ["espaços", "   "],
  ])("recusa %s", (_nome, valor) => {
    expect(documentoValido(valor)).toBeNull();
  });

  it("os dois dígitos verificadores contam: trocar qualquer um reprova", () => {
    expect(documentoValido("52998224715")).toBeNull();
    expect(documentoValido("52998224725")).toBe("cpf");
    expect(documentoValido("11222333000171")).toBeNull();
    expect(documentoValido("11222333000181")).toBe("cnpj");
  });

  it("letra no meio de um CPF não vale (CPF é só número)", () => {
    expect(documentoValido("5299822472A")).toBeNull();
  });
});

describe("formatarDocumento — máscara para mostrar", () => {
  it("CPF", () =>
    expect(formatarDocumento("52998224725")).toBe("529.982.247-25"));
  it("CNPJ", () =>
    expect(formatarDocumento("11222333000181")).toBe("11.222.333/0001-81"));
  it("CNPJ alfanumérico, em maiúsculas", () =>
    expect(formatarDocumento("12abc34501de35")).toBe("12.ABC.345/01DE-35"));
  it("no meio da digitação, mascara o que já tem (até 11 dígitos é CPF; passou disso, CNPJ)", () => {
    expect(formatarDocumento("5299")).toBe("529.9");
    expect(formatarDocumento("112223")).toBe("112.223");
    expect(formatarDocumento("1122233300018")).toBe("11.222.333/0001-8");
    expect(formatarDocumento("12ABC")).toBe("12.ABC");
  });
  it("vazio continua vazio", () => expect(formatarDocumento("")).toBe(""));
  // A máscara não pode ESCONDER excesso: 15 dígitos cortados em 14 viravam um
  // CNPJ válido que a lojista nunca digitou e que seguia para o banco.
  it("passou de 14 caracteres: mostra TUDO sem máscara, nada é cortado", () => {
    expect(formatarDocumento("112223330001819")).toBe("112223330001819");
    expect(formatarDocumento("11.222.333/0001-81-9")).toBe("112223330001819");
    expect(formatarDocumento("11222333000181234567")).toBe(
      "11222333000181234567",
    );
  });
  it("o que a máscara devolve para excesso NÃO vira documento válido", () => {
    const mostrado = formatarDocumento("112223330001819");
    expect(documentoValido(mostrado)).toBeNull();
  });
});

describe("emailDeAtendimentoValido", () => {
  it.each([
    ["a@café。com", "a@xn--caf-dma.com", true],
    ["a@café．com", "a@xn--caf-dma.com", true],
    ["a@café｡com", "a@xn--caf-dma.com", true],
    ["a@café。.com", "a@xn--caf-dma9931d.com", false],
    ["a@xn--café.com", "a@xn--xn--caf-hya.com", false],
    [
      `a@${"J̌".repeat(29)}.com`,
      `a@xn--${codificarPunycode("ǰ".repeat(29))}.com`,
      true,
    ],
    ["a@loja.K", "a@loja.k", false],
    ["a@loja.KR", "a@loja.kr", true],
  ])("valida %j e %j com o mesmo veredito (%s)", (unicode, ascii, valido) => {
    expect(emailDeAtendimentoValido(unicode)).toBe(valido);
    expect(emailDeAtendimentoValido(ascii)).toBe(valido);
  });

  it.each(["?", "#", "%", "/", "&", "=", "+", "_", "-", "̌"])(
    "não deixa %j indevido num rótulo com acento, em Unicode nem em xn--",
    (caractere) => {
      const rotulo = `${caractere}café`;
      expect(emailDeAtendimentoValido(`a@${rotulo}.com`)).toBe(false);
      expect(
        emailDeAtendimentoValido(`a@xn--${codificarPunycode(rotulo)}.com`),
      ).toBe(false);
    },
  );

  it("recusa e-mail sem ponto no domínio, inclusive com TLD de mais de uma letra", () => {
    expect(emailDeAtendimentoValido("a@com")).toBe(false);
  });

  it("aplica o teto de segurança antes de aparar espaços", () => {
    const email = "a@loja.com";
    const limite = 4 * 254;
    expect(emailDeAtendimentoValido(email.padStart(limite))).toBe(true);
    expect(emailDeAtendimentoValido(email.padStart(limite + 1))).toBe(false);
  });
  it.each(["café", "münchen", "é‍", "a​b", "bücher", "é­x"])(
    "valida %j do mesmo jeito em Unicode e em xn--",
    (rotulo) => {
      const corpo = codificarPunycode(rotulo);
      expect(corpo).not.toBeNull();
      expect(emailDeAtendimentoValido(`contato@${rotulo}.com.br`)).toBe(
        emailDeAtendimentoValido(`contato@xn--${corpo}.com.br`),
      );
    },
  );

  it.each(["é‍", "a​b", "é­x", "a﻿é", "é\u0085", "é "])(
    "recusa controle, separador ou formato invisível em %j nas duas grafias",
    (rotulo) => {
      const corpo = codificarPunycode(rotulo);
      expect(corpo).not.toBeNull();
      expect(emailDeAtendimentoValido(`contato@${rotulo}.com.br`)).toBe(false);
      expect(emailDeAtendimentoValido(`contato@xn--${corpo}.com.br`)).toBe(
        false,
      );
    },
  );

  it("mede o limite de 254 do e-mail na forma xn--, igual nas duas grafias", () => {
    // 5 rótulos de 47 "é": em Unicode o e-mail tem 245 caracteres, em xn-- 275.
    const rotulo = "é".repeat(47);
    const corpo = codificarPunycode(rotulo);
    const unicode = `a@${Array(5).fill(rotulo).join(".")}.com`;
    const ascii = `a@${Array(5).fill(`xn--${corpo}`).join(".")}.com`;
    expect(unicode.length).toBeLessThanOrEqual(254);
    expect(ascii.length).toBeGreaterThan(254);
    expect(emailDeAtendimentoValido(unicode)).toBe(false);
    expect(emailDeAtendimentoValido(ascii)).toBe(false);
    // Quatro rótulos cabem (2 + 4×58 + 4 = 238 na forma xn--): aceito nas duas.
    const unicode4 = `a@${Array(4).fill(rotulo).join(".")}.com`;
    const ascii4 = `a@${Array(4).fill(`xn--${corpo}`).join(".")}.com`;
    expect(emailDeAtendimentoValido(unicode4)).toBe(true);
    expect(emailDeAtendimentoValido(ascii4)).toBe(true);
  });

  it.each([
    [57, true],
    [58, false],
  ])(
    "mede o limite de 63 caracteres depois de recodificar (%i acentos)",
    (n, valido) => {
      const rotulo = "é".repeat(n);
      const corpo = codificarPunycode("é".repeat(n));
      expect(corpo).not.toBeNull();
      expect(emailDeAtendimentoValido(`a@${rotulo}.com`)).toBe(valido);
      expect(emailDeAtendimentoValido(`a@xn--${corpo}.com`)).toBe(valido);

      // O corpo que codifica a sequência decomposta não é uma grafia canônica.
      const corpoDecomposto = codificarPunycode(rotulo);
      expect(emailDeAtendimentoValido(`a@xn--${corpoDecomposto}.com`)).toBe(
        false,
      );
    },
  );

  it.each([
    "atendimento@loja.com.br",
    "contato@XN--CAF-DMA.com.br",
    "contato@café.com.br",
    "contato@xn--caf-dma.com.br",
    "contato@café.xn--p1ai",
    "contato@xn--bcher-kva.com",
    "contato@loja.xn--p1ai",
    "contato@loja.भरत",
    "A@sub.lo-ja.CO",
    `a@${"a".repeat(63)}.com`,
    "a@loja.com.br",
    "a@mail.loja.com",
    "a..b@loja.com",
    "a@b.co",
    "oi+loja@dominio.com",
    "Atendimento@Loja.COM.br",
    "nome_sobrenome-1@sub.dominio.com",
  ])("aceita %s (maiúscula, acento e sinal de mais continuam valendo)", (e) =>
    expect(emailDeAtendimentoValido(e)).toBe(true),
  );
  it.each([
    "<script>alert(1)</script>@x.io",
    "<b>@x.io",
    "x@y.z?subject=oi",
    "x@y.com?cc=a@b.com",
    "x@y.z&bcc=a",
    "x@y.z#topo",
    'x"y@z.com',
    "x'y@z.com",
    "x@y.z>",
    "a@b@c.com",
    "a b@c.com",
    "a@b .com",
    "joão.silva@loja.com.br",
    "contato@loja.भारत",
  ])("recusa %j (forma que não é de um e-mail comum)", (e) =>
    expect(emailDeAtendimentoValido(e)).toBe(false),
  );
  // Cada caractere proibido sozinho, no começo, no meio e no domínio: um
  // validador que esquece UM deles tem de derrubar pelo menos um destes.
  it.each([
    "<x@y.com",
    "a<b@y.com",
    "x@y<.com",
    "x@y.c<om",
    "x>@y.com",
    "a>b@y.com",
    "x@y.c>om",
    "a`b@y.com",
    "`x@y.com",
    "x@y`.com",
    "x@y.c`om",
    "a&b@y.com",
    "x@y&z.com",
    "a#b@y.com",
    "x@y#z.com",
    "a?b@y.com",
    "x@y?z.com",
    'a"b@y.com',
    'x@y"z.com',
    "a'b@y.com",
    "x@y'z.com",
    "maria,silva@gmail.com",
    "a;b@x.com",
    "a@b,c.com",
    "a@b;c.com",
  ])("recusa %j (um só caractere proibido já basta)", (e) =>
    expect(emailDeAtendimentoValido(e)).toBe(false),
  );
  it("recusa vírgula e ponto e vírgula em qualquer posição e continua aceitando maria@gmail.com", () => {
    expect(emailDeAtendimentoValido("maria,silva@gmail.com")).toBe(false);
    expect(emailDeAtendimentoValido("a;b@x.com")).toBe(false);
    expect(emailDeAtendimentoValido("maria@gmail.com")).toBe(true);
  });
  it("o limite é 254 caracteres, o mesmo da CHECK do banco", () => {
    expect(emailDeAtendimentoValido(`${"a".repeat(248)}@b.com`)).toBe(true);
    expect(emailDeAtendimentoValido(`${"a".repeat(249)}@b.com`)).toBe(false);
  });
  it.each([
    "a@-loja.com.br",
    "contato@loja.xn--0",
    "contato@xn--0.com.br",
    "contato@xn--ab.com.br",
    "contato@xn--.com.br",
    "contato@xn---.com.br",
    "contato@é‍.com.br",
    "contato@xn--9ca850n.com.br",
    // U+FEFF no fim: `trim()` o apagaria e a forma Unicode passaria, enquanto
    // a xn-- equivalente é recusada (revisão do #2153).
    "contato@loja.café﻿",
    `contato@loja.xn--${codificarPunycode("café﻿")}`,
    "contato@loja.com.br ",
    "contato@café.xn--ab.com.br",
    "contato@xn--caf-dma.xn--ab.com.br",
    "contato@xn--6a.com.br",
    `a@${"a".repeat(64)}.com`,
    "a@loja.com:80",
    "a@loja.com/caminho",
    "a@loja.com\\caminho",
    "a@%6coja.com",
    "a@loja-.com.br",
    "a@lo_ja.com",
    "a@loja.c",
    "a@loja.c0m",
    "a@loja..com",
    "a@.loja.com",
    "a@loja.com.",
    "sem-arroba.com",
    "a@b",
    "a@@b.com",
    "a b@c.com",
    "@b.com",
    "a@.com",
    "",
    `${"a".repeat(250)}@b.com`,
  ])("recusa %j", (e) => expect(emailDeAtendimentoValido(e)).toBe(false));
});

describe("identidadeLegalParaGravar — o que vai ao banco", () => {
  it("tudo em branco é válido e grava null (a loja não disse)", () => {
    expect(
      identidadeLegalParaGravar({ razaoSocial: "", documento: "", email: "" }),
    ).toEqual({
      valido: true,
      valores: {
        storeLegalName: null,
        storeLegalDocument: null,
        storeSupportEmail: null,
      },
    });
    expect(
      identidadeLegalParaGravar({
        razaoSocial: "   ",
        documento: " ",
        email: "  ",
      }),
    ).toMatchObject({ valido: true });
  });

  it("grava quatro rótulos decompostos na forma NFC, dentro do limite do banco", () => {
    const rotulos = (rotulo: string) => Array(4).fill(rotulo).join(".");
    const bruto = `A@${rotulos("é".repeat(47))}.com`;
    const ascii = `A@${rotulos(`xn--${codificarPunycode("é".repeat(47))}`)}.com`;
    const esperado = `A@${rotulos("é".repeat(47))}.com`;
    expect(bruto.length).toBe(385);
    expect(esperado.length).toBeLessThanOrEqual(254);
    for (const email of [bruto, ascii]) {
      expect(emailDeAtendimentoValido(email)).toBe(true);
      expect(
        identidadeLegalParaGravar({ razaoSocial: "", documento: "", email }),
      ).toMatchObject({
        valido: true,
        valores: { storeSupportEmail: esperado },
      });
    }
  });

  it("preenchido grava limpo: nome aparado, documento sem máscara, domínio canônico", () => {
    expect(
      identidadeLegalParaGravar({
        razaoSocial: "  Loja da Ana   Ltda ",
        documento: "11.222.333/0001-81",
        email: " Atendimento@Loja.com.br ",
      }),
    ).toEqual({
      valido: true,
      valores: {
        storeLegalName: "Loja da Ana Ltda",
        storeLegalDocument: "11222333000181",
        storeSupportEmail: "Atendimento@loja.com.br",
      },
    });
  });

  it("CNPJ alfanumérico grava em maiúsculas", () => {
    expect(
      identidadeLegalParaGravar({
        razaoSocial: "",
        documento: "12.abc.345/01de-35",
        email: "",
      }),
    ).toMatchObject({
      valido: true,
      valores: { storeLegalDocument: "12ABC34501DE35" },
    });
  });

  it("documento inválido NÃO grava e diz o motivo em português simples", () => {
    const r = identidadeLegalParaGravar({
      razaoSocial: "Loja",
      documento: "11.222.333/0001-82",
      email: "",
    });
    expect(r.valido).toBe(false);
    if (!r.valido) {
      expect(r.erros.documento).toMatch(/CNPJ|CPF/);
      expect(r.erros.razaoSocial).toBeUndefined();
      expect(r.erros.email).toBeUndefined();
    }
  });

  it("e-mail inválido NÃO grava", () => {
    const r = identidadeLegalParaGravar({
      razaoSocial: "",
      documento: "",
      email: "isso-nao-e-email",
    });
    expect(r.valido).toBe(false);
    if (!r.valido) expect(r.erros.email).toMatch(/e-mail/i);
  });

  it("e-mail com cara de link ou de código NÃO grava, com o mesmo aviso simples", () => {
    for (const email of ["x@y.z?subject=oi", "<b>@x.io"]) {
      const r = identidadeLegalParaGravar({
        razaoSocial: "",
        documento: "",
        email,
      });
      expect(r.valido).toBe(false);
      if (!r.valido) expect(r.erros.email).toMatch(/nome@dominio\.com/);
    }
  });

  it("razão social comprida demais NÃO grava (limite do banco: 200)", () => {
    const r = identidadeLegalParaGravar({
      razaoSocial: "x".repeat(201),
      documento: "",
      email: "",
    });
    expect(r.valido).toBe(false);
    if (!r.valido) expect(r.erros.razaoSocial).toBeDefined();
    expect(
      identidadeLegalParaGravar({
        razaoSocial: "x".repeat(200),
        documento: "",
        email: "",
      }).valido,
    ).toBe(true);
  });

  it("todos os erros vêm juntos (a lojista corrige de uma vez)", () => {
    const r = identidadeLegalParaGravar({
      razaoSocial: "x".repeat(201),
      documento: "123",
      email: "x",
    });
    expect(r.valido).toBe(false);
    if (!r.valido)
      expect(Object.keys(r.erros).sort()).toEqual([
        "documento",
        "email",
        "razaoSocial",
      ]);
  });
});

describe("identidadeLegalDaLoja — o que a vitrine lê do config", () => {
  it("config sem nada preenchido = null (nada muda para ninguém)", () => {
    expect(identidadeLegalDaLoja({})).toBeNull();
    expect(
      identidadeLegalDaLoja({
        storeLegalName: null,
        storeLegalDocument: null,
        storeSupportEmail: null,
      }),
    ).toBeNull();
    expect(
      identidadeLegalDaLoja({
        storeLegalName: "   ",
        storeLegalDocument: "",
        storeSupportEmail: " ",
      }),
    ).toBeNull();
  });

  it("devolve o que existe, com o documento já formatado e tipado", () => {
    expect(
      identidadeLegalDaLoja({
        storeLegalName: " Loja da Ana Ltda ",
        storeLegalDocument: "11222333000181",
        storeSupportEmail: "oi@loja.com",
      }),
    ).toEqual<IdentidadeLegalDaLoja>({
      razaoSocial: "Loja da Ana Ltda",
      tipoDoDocumento: "cnpj",
      documento: "11.222.333/0001-81",
      email: "oi@loja.com",
    });
  });

  it("mostra a mesma forma canônica que a gravação, sem mudar a parte local", () => {
    for (const email of [
      " Atendimento+Loja@CAFÉ。COM ",
      "Atendimento+Loja@XN--CAF-DMA.COM",
    ]) {
      expect(identidadeLegalDaLoja({ storeSupportEmail: email })?.email).toBe(
        "Atendimento+Loja@café.com",
      );
    }
  });

  it("só o e-mail também conta", () => {
    expect(identidadeLegalDaLoja({ storeSupportEmail: "oi@loja.com" })).toEqual(
      {
        razaoSocial: null,
        tipoDoDocumento: null,
        documento: null,
        email: "oi@loja.com",
      },
    );
  });

  it("documento gravado por fora com dígito errado NÃO é mostrado (nunca mostra um CNPJ que não existe)", () => {
    expect(
      identidadeLegalDaLoja({
        storeLegalName: "Loja",
        storeLegalDocument: "11222333000182",
      }),
    ).toEqual({
      razaoSocial: "Loja",
      tipoDoDocumento: null,
      documento: null,
      email: null,
    });
  });

  it("e-mail gravado por fora sem forma de e-mail NÃO é mostrado", () => {
    expect(
      identidadeLegalDaLoja({ storeSupportEmail: "lixo", storeLegalName: "L" }),
    ).toMatchObject({ email: null });
    // nem o que tem cara de código, separador de destinatário ou link (passa na CHECK do banco, não aqui)
    for (const lixo of [
      "<script>x</script>@x.io",
      "x@y.z?subject=oi",
      "maria,silva@gmail.com",
      "a;b@x.com",
    ]) {
      expect(
        identidadeLegalDaLoja({ storeSupportEmail: lixo, storeLegalName: "L" }),
      ).toMatchObject({ email: null });
    }
    expect(
      identidadeLegalDaLoja({
        storeSupportEmail: "maria@gmail.com",
        storeLegalName: "L",
      }),
    ).toMatchObject({ email: "maria@gmail.com" });
  });
});

it("mantém equivalência, forma do banco e idempotência em 3.500 domínios com semente fixa", () => {
  let estado = 0x2153;
  const sortear = (limite: number) => {
    estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
    return (estado >>> 16) % limite;
  };
  const alfabeto = [
    "a",
    "Z",
    "J",
    "2",
    "é",
    "É",
    "e",
    "́",
    "̌",
    "K",
    "‍",
    "﻿",
    " ",
    "-",
    ".",
    "。",
    "．",
    "｡",
    "xn--",
    "?",
    "#",
    "%",
  ];
  const pontos = [".", "。", "．", "｡"];
  const checkDoBanco = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
  let aceitos = 0;
  let internacionais = 0;
  let comPontoAlternativo = 0;

  for (let i = 0; i < 3500; i++) {
    const rotulo = Array.from(
      { length: 1 + sortear(7) },
      () => alfabeto[sortear(alfabeto.length)],
    ).join("");
    const dominio = `${rotulo}${pontos[sortear(pontos.length)]}${i % 2 === 0 ? "COM" : "café"}`;
    const email = `a@${dominio}`;
    const gravacao = identidadeLegalParaGravar({
      razaoSocial: "",
      documento: "",
      email,
    });
    expect(gravacao.valido, email).toBe(emailDeAtendimentoValido(email));
    if (!gravacao.valido) continue;
    const salvo = gravacao.valores.storeSupportEmail ?? "";
    aceitos++;
    if (/\P{ASCII}/u.test(salvo)) internacionais++;
    if (/[。．｡]/u.test(dominio)) comPontoAlternativo++;
    expect(salvo, email).toMatch(checkDoBanco);
    expect([...salvo].length, email).toBeLessThanOrEqual(254);
    expect(salvo, email).not.toMatch(/[?#%]/);
    expect(
      identidadeLegalParaGravar({
        razaoSocial: "",
        documento: "",
        email: salvo,
      }),
      email,
    ).toEqual(gravacao);

    const ascii = salvo
      .slice(2)
      .split(".")
      .map((parte) =>
        /\P{ASCII}/u.test(parte) ? `xn--${codificarPunycode(parte)}` : parte,
      )
      .join(".");
    expect(emailDeAtendimentoValido(`a@${ascii}`), email).toBe(true);
    expect(
      identidadeLegalDaLoja({ storeSupportEmail: `a@${ascii}` })?.email,
      email,
    ).toBe(salvo);
  }
  expect(aceitos).toBeGreaterThan(100);
  expect(internacionais).toBeGreaterThan(50);
  expect(comPontoAlternativo).toBeGreaterThan(50);
});

describe("linhaDoResponsavel — a frase que a cliente lê", () => {
  const completa: IdentidadeLegalDaLoja = {
    razaoSocial: "Loja da Ana Ltda",
    tipoDoDocumento: "cnpj",
    documento: "11.222.333/0001-81",
    email: "oi@loja.com",
  };

  it("completa", () => {
    expect(linhaDoResponsavel(completa)).toBe(
      "Responsável: Loja da Ana Ltda — CNPJ 11.222.333/0001-81 — contato: oi@loja.com",
    );
  });

  it("CPF diz CPF", () => {
    expect(
      linhaDoResponsavel({
        ...completa,
        tipoDoDocumento: "cpf",
        documento: "529.982.247-25",
      }),
    ).toBe(
      "Responsável: Loja da Ana Ltda — CPF 529.982.247-25 — contato: oi@loja.com",
    );
  });

  it("só junta o que existe", () => {
    expect(linhaDoResponsavel({ ...completa, email: null })).toBe(
      "Responsável: Loja da Ana Ltda — CNPJ 11.222.333/0001-81",
    );
    expect(
      linhaDoResponsavel({
        ...completa,
        documento: null,
        tipoDoDocumento: null,
      }),
    ).toBe("Responsável: Loja da Ana Ltda — contato: oi@loja.com");
    expect(
      linhaDoResponsavel({
        razaoSocial: null,
        tipoDoDocumento: "cnpj",
        documento: "11.222.333/0001-81",
        email: null,
      }),
    ).toBe("Responsável: CNPJ 11.222.333/0001-81");
  });

  it("sem razão social e sem documento não há responsável a declarar (só e-mail não é 'responsável')", () => {
    expect(
      linhaDoResponsavel({
        razaoSocial: null,
        tipoDoDocumento: null,
        documento: null,
        email: "oi@loja.com",
      }),
    ).toBeNull();
    expect(linhaDoResponsavel(null)).toBeNull();
  });
});
