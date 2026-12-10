// @vitest-environment jsdom
//
// Zero de tronco depois do código do país ("+55 (011) 99999-8888",
// "+55 034 99999-8888", "0055 011 99999-8888"): antes, tirar o 55 deixava o
// zero na frente do DDD, a máscara mostrava "(01) 19999-98888", o checkout
// aprovava porque a validação limpava o zero na segunda passagem, e o pedido
// ia com 12 dígitos e quebrava a etiqueta reversa. No LocalBufferedInput com
// `preservarExcessoTelefone`, a guarda de `> 13` dígitos crus travava antes de
// chamar `telefone-br` e rejeitava "+55 (011) 99999-8888".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { validarWhatsappDaLoja } from "@/components/admin/minha-loja/contato";
import {
  celularBrasileiroCompleto,
  limparTelefoneBrasileiro,
  mascaraTelefoneDoCadastro,
  mascaraWhatsappBr,
  telefoneDaLojaParaExibicao,
} from "@/lib/telefone-br";
import {
  linkWhatsappDoCliente,
  linkWhatsappDoClienteDoBalcao,
} from "@/lib/whatsapp-do-cliente";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function teclarSeguido(
  mascara: (novo: string, anterior?: string) => string,
  texto: string,
): string {
  let campo = "";
  for (const tecla of texto) campo = mascara(campo + tecla, campo);
  return campo;
}

describe("limparTelefoneBrasileiro — zero de tronco depois do 55", () => {
  it.each([
    ["+55 (011) 99999-8888", "11999998888"],
    ["+55 034 99999-8888", "34999998888"],
    ["0055 011 99999-8888", "11999998888"],
    ["0055 (034) 99999-8888", "34999998888"],
    ["55 011 99999-8888", "11999998888"],
    ["+55 (011) 3333-4444", "1133334444"],
    ["0055 011 3333-4444", "1133334444"],
    ["+55 (055) 99999-8888", "55999998888"],
    ["0055 055 99999-8888", "55999998888"],
    ["+55 (055) 3333-4444", "5533334444"],
    ["+55 0011 99999-8888", "11999998888"],
  ])("colar %s remove o 55 e o zero do DDD → %s", (entrada, esperado) => {
    expect(limparTelefoneBrasileiro(entrada)).toBe(esperado);
  });

  it("DDD 55 (Rio Grande do Sul) em todas as formas válidas é preservado", () => {
    expect(limparTelefoneBrasileiro("55999998888")).toBe("55999998888");
    expect(limparTelefoneBrasileiro("(55) 99999-8888")).toBe("55999998888");
    expect(limparTelefoneBrasileiro("5533334444")).toBe("5533334444");
    expect(limparTelefoneBrasileiro("055 99999-8888")).toBe("55999998888");
    expect(limparTelefoneBrasileiro("(055) 3333-4444")).toBe("5533334444");
    expect(limparTelefoneBrasileiro("014 55 99999-8888")).toBe("55999998888");
    expect(limparTelefoneBrasileiro("+55 55 99999-8888")).toBe("55999998888");
    expect(limparTelefoneBrasileiro("5555999998888")).toBe("55999998888");
    expect(limparTelefoneBrasileiro("0055 55 99999-8888")).toBe("55999998888");
  });

  it("números válidos de outros países (inclusive com 0 local) passam intactos", () => {
    expect(limparTelefoneBrasileiro("+351 912 345 678")).toBe("351912345678");
    expect(limparTelefoneBrasileiro("+44 7911 123456")).toBe("447911123456");
    expect(limparTelefoneBrasileiro("+44 (0) 7911 123456")).toBe(
      "4407911123456",
    );
    expect(limparTelefoneBrasileiro("+54 011 1234-5678")).toBe("5401112345678");
    expect(limparTelefoneBrasileiro("+51 987 654 321")).toBe("51987654321");
    expect(limparTelefoneBrasileiro("00351 912 345 678")).toBe("351912345678");
    expect(limparTelefoneBrasileiro("0044 07911 123456")).toBe("4407911123456");
    expect(limparTelefoneBrasileiro("0054 011 1234-5678")).toBe(
      "5401112345678",
    );
  });

  it("excesso real e digitação sem '+' não são reinterpretados como 55 + zero", () => {
    expect(limparTelefoneBrasileiro("55 11 99999-88889")).toBe(
      "55119999988889",
    );
    expect(limparTelefoneBrasileiro("55 011 99999-88889")).toBe(
      "550119999988889",
    );
    expect(limparTelefoneBrasileiro("0055 011 99999-88889")).toBe(
      "550119999988889",
    );
    expect(limparTelefoneBrasileiro("55 0011 9999-8888")).toBe(
      "55001199998888",
    );
    expect(limparTelefoneBrasileiro("55011999998888", { colagem: false })).toBe(
      "55011999998888",
    );
  });
});

describe.each([
  ["checkout/busca de pedido", mascaraWhatsappBr],
  ["cadastro", mascaraTelefoneDoCadastro],
] as const)("máscara %s — zero de tronco depois do 55", (_nome, mascara) => {
  it.each([
    ["+55 (011) 99999-8888", "(11) 99999-8888", "11999998888"],
    ["+55 034 99999-8888", "(34) 99999-8888", "34999998888"],
    ["0055 011 99999-8888", "(11) 99999-8888", "11999998888"],
    ["+55 (055) 99999-8888", "(55) 99999-8888", "55999998888"],
    ["0055 (055) 99999-8888", "(55) 99999-8888", "55999998888"],
  ])(
    "colar %s mostra %s (11 dígitos reais, nunca '(01) 19999-98888')",
    (entrada, esperado, digitosEsperados) => {
      const campo = mascara(entrada, "");
      expect(campo).toBe(esperado);
      expect(campo.replace(/\D/g, "")).toBe(digitosEsperados);
      expect(celularBrasileiroCompleto(campo)).toBe(true);
    },
  );

  it("digitar +55 011 e +55 055 tecla a tecla descarta o 55 e o zero do DDD", () => {
    expect(teclarSeguido(mascara, "+55 011 99999-8888")).toBe(
      "(11) 99999-8888",
    );
    expect(teclarSeguido(mascara, "+55 055 99999-8888")).toBe(
      "(55) 99999-8888",
    );
  });

  it("DDD 55 tecla a tecla com 12º dígito continua intacto", () => {
    expect(teclarSeguido(mascara, "559999988885")).toBe("(55) 99999-8888");
  });
});

describe("exibição e links de WhatsApp com 55 + zero no DDD", () => {
  it("telefoneDaLojaParaExibicao formata sem deixar o zero", () => {
    expect(telefoneDaLojaParaExibicao("+55 (011) 99999-8888")).toBe(
      "(11) 99999-8888",
    );
    expect(telefoneDaLojaParaExibicao("0055 034 3333-4444")).toBe(
      "(34) 3333-4444",
    );
  });

  it("linkWhatsappDoCliente e linkWhatsappDoClienteDoBalcao geram o link brasileiro certo", () => {
    expect(linkWhatsappDoCliente("+55 (011) 99999-8888")).toBe(
      "https://wa.me/5511999998888",
    );
    expect(linkWhatsappDoCliente("0055 011 99999-8888")).toBe(
      "https://wa.me/5511999998888",
    );
    expect(linkWhatsappDoClienteDoBalcao("+55 (011) 99999-8888")).toBe(
      "https://wa.me/5511999998888",
    );
    expect(linkWhatsappDoClienteDoBalcao("0055 011 99999-8888")).toBe(
      "https://wa.me/5511999998888",
    );
    // Outro país continua intacto em linkWhatsappDoCliente e recusado no balcão.
    expect(linkWhatsappDoCliente("+44 (0) 7911 123456")).toBe(
      "https://wa.me/4407911123456",
    );
    expect(linkWhatsappDoClienteDoBalcao("+44 (0) 7911 123456")).toBeNull();
  });
});

describe('LocalBufferedInput mask="phone" — zero de tronco depois do 55', () => {
  let raiz: Root | undefined;
  let host: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    act(() => raiz?.unmount());
    host?.remove();
    raiz = undefined;
    host = undefined;
    vi.useRealTimers();
  });

  function montar(opcoes: {
    preservarExcessoTelefone?: boolean;
    ignorarTeclaExtraTelefone?: boolean;
    validate?: (val: string) => string | null;
    onFlush?: (val: string) => void;
  }) {
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    const onFlush = opcoes.onFlush ?? vi.fn();
    act(() => {
      raiz?.render(
        <LocalBufferedInput
          mask="phone"
          value=""
          delay={200}
          preservarExcessoTelefone={opcoes.preservarExcessoTelefone}
          ignorarTeclaExtraTelefone={opcoes.ignorarTeclaExtraTelefone}
          validate={opcoes.validate}
          onFlush={onFlush}
        />,
      );
    });
    const campo = host.querySelector("input") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    const colar = (texto: string) => {
      act(() => {
        campo.focus();
        setter?.call(campo, texto);
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    return { campo, colar, onFlush };
  }

  it.each([
    ["+55 (011) 99999-8888", "(11) 99999-8888", "11999998888"],
    ["+55 034 99999-8888", "(34) 99999-8888", "34999998888"],
    ["0055 011 99999-8888", "(11) 99999-8888", "11999998888"],
    ["+55 (055) 99999-8888", "(55) 99999-8888", "55999998888"],
    ["+55 (011) 3333-4444", "(11) 3333-4444", "1133334444"],
  ])(
    "com preservarExcessoTelefone, colar %s formata %s, passa na validação e entrega %s",
    (entrada, formatado, digitos) => {
      const { campo, colar, onFlush } = montar({
        preservarExcessoTelefone: true,
        validate: validarWhatsappDaLoja,
      });

      colar(entrada);

      expect(campo.value).toBe(formatado);
      expect(campo.getAttribute("aria-invalid")).not.toBe("true");

      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(onFlush).toHaveBeenLastCalledWith(digitos);
    },
  );

  it("sem preservarExcessoTelefone, colar '+55 (011) 99999-8888' e '0055 011 99999-8888' formata '(11) 99999-8888'", () => {
    const { campo, colar } = montar({});
    colar("+55 (011) 99999-8888");
    expect(campo.value).toBe("(11) 99999-8888");

    colar("");
    colar("0055 011 99999-8888");
    expect(campo.value).toBe("(11) 99999-8888");
  });

  it.each([
    ["+55 55 11 98765-4321", "555511987654321"],
    ["+55 11 98765-43219", "55119876543219"],
    ["+55 (011) 99999-88889", "550119999988889"],
    ["+55 055 11 98765-4321", "5505511987654321"],
  ])(
    "com preservarExcessoTelefone, excesso real com +55 (%s) continua preservando os dígitos e acusando erro",
    (entrada, digitosEsperados) => {
      const { campo, colar, onFlush } = montar({
        preservarExcessoTelefone: true,
        validate: validarWhatsappDaLoja,
      });

      colar(entrada);

      expect(campo.value).toBe(digitosEsperados);
      expect(campo.getAttribute("aria-invalid")).toBe("true");

      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(onFlush).toHaveBeenLastCalledWith(digitosEsperados);
    },
  );
});
