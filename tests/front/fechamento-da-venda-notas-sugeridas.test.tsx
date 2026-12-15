// @vitest-environment jsdom
//
// Balcão, tela Fechar venda, pagamento em dinheiro: os botões de "quanto a
// cliente deu" (R$ 20, R$ 50, R$ 100...) saem do total em CENTAVOS INTEIROS.
// Em reais com ponto flutuante, 19,90 × 100 dá 1990.0000000000002 e 8,20 × 100
// dá 819.9999999999999: sem arredondar, a lista de notas sugeridas fica VAZIA
// justamente nos totais "quebrados" (a maioria das vendas). O troco mostrado
// continuava certo e a venda não cobrava errado, então nenhum teste via a
// falta: tirar o `Math.round` do total em centavos passava em toda a suíte.
// `admin-pdv-troco-no-dinheiro.test.tsx` só testa total redondo (R$ 79,80).
import { act, useReducer } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// `useOnlineStatus` devolve `true` quando está OFFLINE (armadilha de nome).
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import {
  type EstadoDaVenda,
  type ItemDoCupom,
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  reducerDaVenda,
} from "@/hooks/useVendaPresencial";

function estadoComUmItemDe(preco: number): EstadoDaVenda {
  const item: ItemDoCupom = {
    chave: chaveDoItemDoCupom("produto-1", null),
    productId: "produto-1",
    variantId: null,
    nome: "Camiseta Lisa",
    variacao: null,
    preco,
    quantidade: 1,
    estoque: 10,
    imagem: "",
  };
  return {
    ...estadoInicialDaVenda(() => "chave-fixa-de-teste"),
    etapa: "fechamento",
    itens: [item],
    pagamento: "cash",
  };
}

function Hospedeiro({ inicial }: { readonly inicial: EstadoDaVenda }) {
  const [estado, despachar] = useReducer(reducerDaVenda, inicial);
  return (
    <FechamentoDaVenda
      estado={estado}
      despachar={despachar}
      aoRegistrarVenda={vi.fn().mockResolvedValue(undefined)}
      limparCupom={vi.fn()}
    />
  );
}

describe("FechamentoDaVenda — notas sugeridas em dinheiro com total quebrado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function montarComTotalDe(preco: number): Promise<void> {
    await act(async () => {
      raiz.render(<Hospedeiro inicial={estadoComUmItemDe(preco)} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  function botoesDeNota(): string[] {
    return [...hospedeiro.querySelectorAll(".pdv-change-notes button")].map(
      (b) => b.textContent?.trim() ?? "",
    );
  }

  function resultadoDoTroco(): string | null {
    const texto = hospedeiro
      .querySelector(".pdv-change-result")
      ?.textContent?.trim();
    return texto ? texto : null;
  }

  it("total de R$ 19,90 em dinheiro oferece R$ 20, R$ 50 e R$ 100", async () => {
    await montarComTotalDe(19.9);

    expect(botoesDeNota()).toEqual(["R$ 20", "R$ 50", "R$ 100"]);
  });

  it.each([
    [8.2, ["R$ 10", "R$ 20", "R$ 50"]],
    [33.3, ["R$ 35", "R$ 40", "R$ 50"]],
    [16.9, ["R$ 20", "R$ 50", "R$ 100"]],
  ])(
    "total de R$ %s também oferece as três notas seguintes (nunca a lista vazia)",
    async (total, esperado) => {
      await montarComTotalDe(total);

      expect(botoesDeNota()).toEqual(esperado);
    },
  );

  it("tocar em R$ 20 num total de R$ 19,90 mostra o troco de R$ 0,10", async () => {
    await montarComTotalDe(19.9);

    const nota20 = [
      ...hospedeiro.querySelectorAll(".pdv-change-notes button"),
    ].find((b) => b.textContent?.trim() === "R$ 20") as HTMLButtonElement;
    await act(async () => {
      nota20.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(resultadoDoTroco()).toBe("Troco: R$ 0,10");
  });
});
