// @vitest-environment jsdom
//
// Venda de balcão em dinheiro com dois celulares (tela velha):
// - Ao escolher Dinheiro o caixa estava aberto (sem aviso).
// - Outro aparelho fecha o caixa antes de tocar em "Registrar venda".
// - No 1º toque em "Registrar venda", reconferir o caixa: se fechou, NÃO
//   grava ainda — mostra o aviso de caixa fechado que já existe e avisa que
//   pode tocar de novo para registrar mesmo assim.
// - No 2º toque em "Registrar venda", registra a venda normalmente.
// - Se a releitura falhar (sem internet / erro), não trava a venda.
// - Toque duplo nunca grava duas vezes.
//
// Sem @testing-library: `createRoot` + `act`, padrão da casa.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// `useOnlineStatus` devolve `true` quando está OFFLINE.
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import {
  type FormaDePagamentoDoBalcao,
  useVendaPresencial,
} from "@/hooks/useVendaPresencial";
import type { SituacaoDoCaixa } from "@/types/financeiro";

const AVISO_CAIXA_FECHADO =
  "O caixa está fechado. Se você registrar o recebimento agora, ele aparece no Extrato, mas não entra na conferência do caixa. Para incluir esse valor na conferência, abra o caixa antes de registrar.";

const ITEM = {
  chave: "produto-1:sem-variacao",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta",
  variacao: null,
  preco: 49.9,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

function criarArmazenamentoEmMemoria() {
  const dados = new Map<string, string>();
  return {
    getItem: (chave: string) => dados.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      dados.set(chave, valor);
    },
    removeItem: (chave: string) => {
      dados.delete(chave);
    },
  };
}

function botaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function esperar(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const despacharRef: {
  atual: ReturnType<typeof useVendaPresencial>["despachar"] | null;
} = { atual: null };

function Hospedeiro({
  consultarCaixa,
  aoAbrirCaixa,
  aoRegistrarVenda,
}: {
  readonly consultarCaixa: () => Promise<SituacaoDoCaixa>;
  readonly aoAbrirCaixa: () => void;
  readonly aoRegistrarVenda: () => Promise<void>;
}) {
  const { estado, despachar, limparCupom } = useVendaPresencial({
    armazenamento: criarArmazenamentoEmMemoria(),
  });
  useEffect(() => {
    despacharRef.atual = despachar;
  }, [despachar]);
  return (
    <FechamentoDaVenda
      estado={estado}
      despachar={despachar}
      aoRegistrarVenda={aoRegistrarVenda}
      limparCupom={limparCupom}
      consultarCaixa={consultarCaixa}
      aoAbrirCaixa={aoAbrirCaixa}
    />
  );
}

describe("FechamentoDaVenda — reconferência do caixa ao registrar em dinheiro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  function aviso(): HTMLElement | null {
    return (
      [...hospedeiro.querySelectorAll<HTMLElement>('[role="status"]')].find(
        (el) => el.textContent?.includes(AVISO_CAIXA_FECHADO),
      ) ?? null
    );
  }

  async function montar(
    consultarCaixa: () => Promise<SituacaoDoCaixa>,
    aoRegistrarVenda: () => Promise<void> = vi
      .fn()
      .mockResolvedValue(undefined),
    aoAbrirCaixa: () => void = vi.fn(),
  ): Promise<void> {
    await act(async () => {
      raiz.render(
        <Hospedeiro
          consultarCaixa={consultarCaixa}
          aoAbrirCaixa={aoAbrirCaixa}
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });
    await act(async () => {
      despacharRef.atual?.({
        tipo: "item_adicionado_manualmente",
        item: ITEM,
        em: Date.now(),
      });
    });
    await esperar();
  }

  async function escolher(forma: FormaDePagamentoDoBalcao): Promise<void> {
    await act(async () => {
      despacharRef.atual?.({ tipo: "pagamento_escolhido", pagamento: forma });
    });
    await esperar();
  }

  it("caixa fechou em outro aparelho: 1º toque mostra o aviso existente sem gravar; 2º toque registra mesmo assim", async () => {
    const consultar = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValueOnce("aberto")
      .mockResolvedValueOnce("fechado");
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    const aoAbrirCaixa = vi.fn();

    await montar(consultar, aoRegistrarVenda, aoAbrirCaixa);
    await escolher("cash");

    expect(aviso()).toBeNull();
    expect(consultar).toHaveBeenCalledTimes(1);

    // 1º toque: reconfere e descobre que fechou em outro aparelho.
    await act(async () => {
      botaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await esperar();

    expect(consultar).toHaveBeenCalledTimes(2);
    expect(aoRegistrarVenda).not.toHaveBeenCalled();
    expect(aviso(), "o aviso de caixa fechado não apareceu").not.toBeNull();
    expect(botaoPorTexto(aviso()!, "Abrir caixa")).toBeDefined();
    expect(hospedeiro.textContent).toContain(
      "O caixa fechou em outro aparelho.",
    );

    // 2º toque: o aviso já foi visto, então registra normalmente.
    await act(async () => {
      botaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await esperar();

    expect(consultar).toHaveBeenCalledTimes(2);
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("caixa continua aberto na reconferência: registra direto no 1º toque", async () => {
    const consultar = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValue("aberto");
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);

    await montar(consultar, aoRegistrarVenda);
    await escolher("cash");

    await act(async () => {
      botaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await esperar();

    expect(consultar).toHaveBeenCalledTimes(2);
    expect(aviso()).toBeNull();
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("releitura devolve erro ou rejeita (sem internet): não trava e registra a venda", async () => {
    const consultarErro = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValueOnce("aberto")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);

    await montar(consultarErro, aoRegistrarVenda);
    await escolher("cash");

    await act(async () => {
      botaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await esperar();

    expect(consultarErro).toHaveBeenCalledTimes(2);
    expect(aviso()).toBeNull();
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("releitura devolve 'nunca_aberto': não trava e registra a venda", async () => {
    const consultar = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValueOnce("aberto")
      .mockResolvedValueOnce("nunca_aberto");
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);

    await montar(consultar, aoRegistrarVenda);
    await escolher("cash");

    await act(async () => {
      botaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await esperar();

    expect(consultar).toHaveBeenCalledTimes(2);
    expect(aviso()).toBeNull();
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("toque duplo síncrono enquanto reconfere o caixa não grava duas vezes", async () => {
    let soltarReconferencia: (s: SituacaoDoCaixa) => void = () => {};
    const consultar = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValueOnce("aberto")
      .mockImplementationOnce(
        () =>
          new Promise<SituacaoDoCaixa>((resolver) => {
            soltarReconferencia = resolver;
          }),
      );
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);

    await montar(consultar, aoRegistrarVenda);
    await escolher("cash");

    const btn = botaoPorTexto(hospedeiro, "Registrar venda")!;
    await act(async () => {
      btn.click();
      btn.click();
    });

    expect(consultar).toHaveBeenCalledTimes(2);
    expect(aoRegistrarVenda).not.toHaveBeenCalled();

    await act(async () => {
      soltarReconferencia("aberto");
    });
    await esperar();

    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("PIX na hora não consulta o caixa ao registrar", async () => {
    const consultar = vi
      .fn<() => Promise<SituacaoDoCaixa>>()
      .mockResolvedValue("fechado");
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);

    await montar(consultar, aoRegistrarVenda);
    await escolher("pix");

    const caixaConferencia = hospedeiro.querySelector<HTMLInputElement>(
      "#conferi-o-pagamento",
    )!;
    await act(async () => {
      caixaConferencia.click();
    });
    await esperar();

    await act(async () => {
      botaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await esperar();

    expect(consultar).not.toHaveBeenCalled();
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });
});
