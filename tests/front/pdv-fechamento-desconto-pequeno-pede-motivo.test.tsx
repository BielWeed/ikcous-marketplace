// @vitest-environment jsdom
//
// Balcão, tela Fechar venda: qualquer desconto maior que zero exige o motivo,
// até o menor possível (R$ 0,01). O servidor recusa desconto sem motivo
// (`registrar_venda_presencial`, migration 20261162000000:286), então a tela só
// repete a recusa cedo, em português, travando o botão. A regra era testada
// com desconto de R$ 10,00; trocar `desconto > 0` por `desconto > 1` na tela
// (descontos de até R$ 1,00 passariam sem motivo e só o servidor reclamaria,
// depois da viagem de rede) não derrubava teste nenhum.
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
  vendaPodeSerRegistrada,
} from "@/hooks/useVendaPresencial";

// 2 × R$ 39,90 = R$ 79,80.
const ITEM: ItemDoCupom = {
  chave: chaveDoItemDoCupom("produto-1", null),
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 2,
  estoque: 10,
  imagem: "",
};

const MENSAGEM_DO_MOTIVO = "Informe o motivo do desconto.";

function estadoDeFechamento(): EstadoDaVenda {
  return {
    ...estadoInicialDaVenda(() => "chave-fixa-de-teste"),
    etapa: "fechamento",
    itens: [ITEM],
    pagamento: "cash",
  };
}

function botaoPorTexto(raizDom: ParentNode, texto: string): HTMLButtonElement {
  const achado = [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  );
  if (!achado) throw new Error(`botão "${texto}" não encontrado`);
  return achado as HTMLButtonElement;
}

function digitar(id: string, valor: string): void {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) throw new Error(`campo #${id} não encontrado`);
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
  });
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

describe("vendaPodeSerRegistrada — desconto pequeno também pede o motivo", () => {
  it.each([0.01, 0.5, 1])(
    "desconto de R$ %s sem motivo é recusado, pedindo o motivo",
    (desconto) => {
      const estado = {
        ...estadoDeFechamento(),
        desconto,
        motivoDoDesconto: "",
      };
      expect(vendaPodeSerRegistrada(estado)).toEqual({
        ok: false,
        motivo: MENSAGEM_DO_MOTIVO,
      });
    },
  );

  it("o mesmo desconto de R$ 0,01 COM motivo é aceito (controle: o que trava é a falta do motivo)", () => {
    const estado = {
      ...estadoDeFechamento(),
      desconto: 0.01,
      motivoDoDesconto: "Arredondamento",
    };
    expect(vendaPodeSerRegistrada(estado)).toEqual({ ok: true });
  });
});

describe("FechamentoDaVenda — desconto de R$ 0,01 sem motivo trava o Registrar venda", () => {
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

  async function montar(): Promise<void> {
    await act(async () => {
      raiz.render(<Hospedeiro inicial={estadoDeFechamento()} />);
    });
    await avancar();
  }

  it("sem desconto o botão está livre; com R$ 0,01 e sem motivo trava e pede o motivo; com o motivo destrava", async () => {
    await montar();
    expect(botaoPorTexto(hospedeiro, "Registrar venda").disabled).toBe(false);
    expect(hospedeiro.textContent).not.toContain(MENSAGEM_DO_MOTIVO);

    // O campo de desconto digita pelos CENTAVOS: "1" é R$ 0,01.
    await act(async () => {
      digitar("desconto-da-venda", "1");
    });
    await avancar(50);

    expect(hospedeiro.textContent).toContain("- R$ 0,01");
    expect(botaoPorTexto(hospedeiro, "Registrar venda").disabled).toBe(true);
    expect(hospedeiro.textContent).toContain(MENSAGEM_DO_MOTIVO);

    await act(async () => {
      digitar("motivo-do-desconto", "Arredondamento");
    });
    await avancar(50);

    expect(botaoPorTexto(hospedeiro, "Registrar venda").disabled).toBe(false);
    expect(hospedeiro.textContent).not.toContain(MENSAGEM_DO_MOTIVO);
  });
});
