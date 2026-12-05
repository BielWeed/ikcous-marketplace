// Loja nova (migrations 20261652 e 20261655), caça de 02/12/2026: enquanto a
// lojista não toca "Está certo", o servidor NÃO oferece a entrega na cidade.
// O grupo "Entrega e frete" de Ajustes mostrava mesmo assim o resumo bonito
// ("R$ 10 por entrega · ..."), enquanto "Pagamentos" já escrevia "Falta: ...".
// Só o valor exatamente `false` (coluna presente e vazia) muda o texto: ausente
// (banco sem a coluna) e `true` seguem como antes.
import { subtitulosDosGrupos } from "@/components/admin/settings/grupos-de-ajustes";
import { montarEnderecoDaLoja } from "@/lib/endereco-da-loja";
import { describe, expect, it } from "vitest";

type Entrada = Parameters<typeof subtitulosDosGrupos>[0];

const ENDERECO = montarEnderecoDaLoja({
  cep: "30130010",
  rua: "Avenida Afonso Pena",
  numero: "100",
  complemento: "",
  bairro: "Centro",
  cidade: "Belo Horizonte",
  uf: "MG",
});

function subtitulo(
  grupo: "entrega" | "pagamentos",
  config: Record<string, unknown>,
) {
  const entrada = {
    config: {
      storeName: "Ateliê da Serra",
      logoUrl: "https://exemplo.test/logo.png",
      whatsappNumber: "(31) 99999-9999",
      originCep: ENDERECO.originCep,
      storeAddress: ENDERECO.storeAddress,
      localCepRange: "30000-000, 31999-999",
      freeShippingMin: 0,
      localDeliveryFee: 10,
      shippingCoverage: "local",
      storeCity: "Belo Horizonte",
      storeState: "MG",
      nationalShippingStrategy: "desligado",
      nationalShippingMin: 0,
      nationalDiscountType: null,
      nationalDiscountValue: 0,
      nationalBenefitScope: "mais_barata",
      ...config,
    },
    formasNaEntrega: ["pix", "card", "cash"],
    nivelDoPix: "off",
    nomesLigados: [],
  } as unknown as Entrada;
  return subtitulosDosGrupos(entrada).get(grupo);
}

describe("Ajustes: grupo Entrega de loja nova que ainda não confirmou", () => {
  it("entregaConfirmada false: avisa que falta confirmar, não o resumo positivo", () => {
    const texto = subtitulo("entrega", { entregaConfirmada: false });
    expect(texto).toBe("Falta: confirmar como você entrega");
    expect(texto).not.toContain("R$ 10");
  });

  it.each([
    ["confirmada", true],
    ["banco sem a coluna (ausente)", undefined],
    ["ainda não lida (null)", null],
  ])("controle, %s: o resumo de hoje continua", (_nome, confirmada) => {
    expect(subtitulo("entrega", { entregaConfirmada: confirmada })).toBe(
      "R$ 10 por entrega · Só na sua cidade",
    );
  });

  it("controle: sem CEP o motivo é o CEP, mesmo com a confirmação vazia", () => {
    expect(
      subtitulo("entrega", {
        entregaConfirmada: false,
        originCep: "",
        storeAddress: "",
      }),
    ).toBe("Falta: CEP da loja");
  });

  it("o grupo Pagamentos continua dizendo 'Falta' com a confirmação vazia", () => {
    expect(subtitulo("pagamentos", { pagamentoConfirmado: false })).toBe(
      "Falta: Como você recebe",
    );
  });
});
