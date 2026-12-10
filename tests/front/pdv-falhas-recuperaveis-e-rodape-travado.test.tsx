// @vitest-environment jsdom
//
// Achado 6:
// 1. Recusas recuperáveis 22023 ("Cliente não encontrado." e "Escolha uma
//    variação para o produto X.") explicam o que fazer no cupom e oferecem
//    atalho "Voltar à venda para corrigir" (sem obrigar a apagar a venda).
// 2. Qualquer falha com `podeTentarDeNovo === false` (22023, 23505, 42501,
//    PGRST301, PGRST202, venda já anulada) explica no rodapé fixo
//    (`.pdv-checkout-status`) por que "Registrar venda" está travado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import {
  type AcaoDaVenda,
  type EstadoDaVenda,
  type ItemDoCupom,
  estadoInicialDaVenda,
} from "@/hooks/useVendaPresencial";
import { mensagemDaFalhaDaVenda } from "@/lib/erro-da-venda-presencial";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("mensagemDaFalhaDaVenda — recusas 22023 recuperáveis orientam o que fazer", () => {
  it("'Cliente não encontrado.' orienta voltar à venda para trocar ou tirar o cliente", () => {
    const falha = mensagemDaFalhaDaVenda({
      code: "22023",
      message: "Cliente não encontrado.",
    });
    expect(falha.podeTentarDeNovo).toBe(false);
    expect(falha.precisaEntrarDeNovo).toBe(false);
    expect(falha.mensagem).toContain("Cliente não encontrado.");
    expect(falha.mensagem).toContain("Volte à venda");
    expect(falha.mensagem).toContain("troque ou tire o cliente");
  });

  it("'Escolha uma variação para o produto X.' nomeia o produto e orienta escolher a variação no cupom", () => {
    const falha = mensagemDaFalhaDaVenda({
      code: "22023",
      message: "Escolha uma variação para o produto Camiseta Lisa.",
    });
    expect(falha.podeTentarDeNovo).toBe(false);
    expect(falha.precisaEntrarDeNovo).toBe(false);
    expect(falha.mensagem).toContain('"Camiseta Lisa"');
    expect(falha.mensagem).toContain("Volte à venda");
    expect(falha.mensagem).toContain("escolhendo a variação");
  });

  it("'Escolha uma variação para o produto selecionado.' (fallback sem nome) usa frase natural", () => {
    const falha = mensagemDaFalhaDaVenda({
      code: "22023",
      message: "Escolha uma variação para o produto selecionado.",
    });
    expect(falha.mensagem).toContain(
      "Um produto desta venda agora tem variações.",
    );
    expect(falha.mensagem).not.toContain('"selecionado"');
    expect(falha.mensagem).toContain("Volte à venda");
  });
});

describe("FechamentoDaVenda — ação de correção e motivo no rodapé quando !podeTentarDeNovo", () => {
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

  async function montarComFalha(erro: unknown): Promise<{
    despachar: ReturnType<typeof vi.fn<(acao: AcaoDaVenda) => void>>;
    limparCupom: ReturnType<typeof vi.fn<() => void>>;
  }> {
    const traduzida = mensagemDaFalhaDaVenda(erro);
    const estado: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-achado-6"),
      etapa: "fechamento",
      itens: [ITEM],
      pagamento: "cash",
      erro: traduzida.mensagem,
      falhaDoEnvio: {
        podeTentarDeNovo: traduzida.podeTentarDeNovo,
        precisaEntrarDeNovo: traduzida.precisaEntrarDeNovo,
      },
    };
    const despachar = vi.fn<(acao: AcaoDaVenda) => void>();
    const limparCupom = vi.fn<() => void>();
    await act(async () => {
      raiz.render(
        <FechamentoDaVenda
          estado={estado}
          despachar={despachar}
          aoRegistrarVenda={vi.fn(async () => {})}
          limparCupom={limparCupom}
        />,
      );
    });
    return { despachar, limparCupom };
  }

  it.each([
    [
      "Cliente não encontrado.",
      { code: "22023", message: "Cliente não encontrado." },
    ],
    [
      "Escolha uma variação",
      {
        code: "22023",
        message: "Escolha uma variação para o produto Camiseta Lisa.",
      },
    ],
  ])(
    "%s: mostra atalho 'Voltar à venda para corrigir' sem apagar a venda e explica no rodapé",
    async (_nome, erro) => {
      const { despachar, limparCupom } = await montarComFalha(erro);

      const corrigir = botao(hospedeiro, "Voltar à venda para corrigir");
      expect(corrigir).toBeDefined();
      expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);

      const statusRodape = hospedeiro.querySelector(".pdv-checkout-status");
      expect(statusRodape?.textContent).toContain(
        "Volte à venda para corrigir o aviso acima.",
      );

      await act(async () => {
        corrigir!.click();
      });
      expect(despachar).toHaveBeenCalledWith({
        tipo: "etapa_pedida",
        etapa: "cupom",
      });
      expect(limparCupom).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "23505 (chave usada)",
      { code: "23505", message: "duplicate key" },
      "Não dá para registrar esta tentativa de novo. Veja o aviso acima.",
    ],
    [
      "PGRST202 (servidor sem função)",
      { code: "PGRST202", message: "function not found" },
      "Não dá para registrar esta tentativa de novo. Veja o aviso acima.",
    ],
    [
      "venda já anulada (22023)",
      {
        code: "22023",
        message:
          "Esta venda já foi anulada. Comece uma venda nova para registrar de novo.",
      },
      "Não dá para registrar esta tentativa de novo. Veja o aviso acima.",
    ],
    [
      "42501 (sem permissão)",
      { code: "42501", message: "Acesso negado" },
      "Saia e entre de novo na conta para registrar.",
    ],
    [
      "PGRST301 (sessão vencida)",
      { code: "PGRST301", message: "JWT expired" },
      "Saia e entre de novo na conta para registrar.",
    ],
  ])(
    "%s: rodapé fixo explica por que 'Registrar venda' está travado",
    async (_nome, erro, textoEsperado) => {
      await montarComFalha(erro);

      expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
      expect(botao(hospedeiro, "Voltar à venda para corrigir")).toBeUndefined();
      const statusRodape = hospedeiro.querySelector(".pdv-checkout-status");
      expect(statusRodape?.textContent).toContain(textoEsperado);
    },
  );
});
