// @vitest-environment jsdom
//
// Risco alto (PDV — FechamentoDaVenda): duplo clique síncrono no mesmo tick
// (antes de o React re-renderizar `estado.enviando = true`) e garantia de que
// early returns de validação / falhas anteriores nunca deixam `registrandoRef`
// presa.
import { act, useEffect, useRef } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { isOfflineRef } = vi.hoisted(() => ({
  isOfflineRef: { atual: false },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => isOfflineRef.atual,
}));

import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import {
  type FormaDePagamentoDoBalcao,
  type ItemDoCupom,
  useVendaPresencial,
} from "@/hooks/useVendaPresencial";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 50,
  quantidade: 1,
  estoque: 5,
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

function Hospedeiro({
  pagamentoInicial,
  aoRegistrarVenda,
}: {
  readonly pagamentoInicial?: FormaDePagamentoDoBalcao;
  readonly aoRegistrarVenda: () => Promise<void>;
}) {
  const { estado, despachar, limparCupom } = useVendaPresencial({
    armazenamento: criarArmazenamentoEmMemoria(),
  });
  const semeadoRef = useRef(false);
  useEffect(() => {
    if (semeadoRef.current) return;
    semeadoRef.current = true;
    despachar({ tipo: "item_adicionado_manualmente", item: ITEM, em: 1000 });
    if (pagamentoInicial) {
      despachar({ tipo: "pagamento_escolhido", pagamento: pagamentoInicial });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- semeadura roda só na montagem.
  }, []);
  return (
    <FechamentoDaVenda
      estado={estado}
      despachar={despachar}
      limparCupom={limparCupom}
      aoRegistrarVenda={aoRegistrarVenda}
    />
  );
}

function propsReactDoBotao(botao: HTMLButtonElement) {
  const props = Object.entries(botao).find(([chave]) =>
    chave.startsWith("__reactProps$"),
  )?.[1] as { disabled?: boolean; onClick?: () => Promise<void> } | undefined;
  if (!props?.onClick) throw new Error("Botão sem onClick do React");
  return props;
}

describe("FechamentoDaVenda — trava síncrona de registro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    isOfflineRef.atual = false;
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

  function botaoRegistrar(): HTMLButtonElement {
    const achado = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Registrar"),
    );
    if (!achado) throw new Error("Botão Registrar venda não encontrado");
    return achado as HTMLButtonElement;
  }

  it("duplo clique síncrono no mesmo tick dispara aoRegistrarVenda apenas uma vez", async () => {
    let resolverVenda!: () => void;
    const aoRegistrarVenda = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolverVenda = resolve;
        }),
    );

    await act(async () => {
      raiz.render(
        <Hospedeiro
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });

    const botao = botaoRegistrar();
    expect(botao.disabled).toBe(false);

    // Dois cliques no MESMO tick (mesmo render, antes de `estado.enviando` virar true).
    await act(async () => {
      const { onClick } = propsReactDoBotao(botao);
      void onClick?.();
      void onClick?.();
    });

    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolverVenda();
    });
  });

  it("early return de validação (sem pagamento / sem conferência) não trava a ref para o clique seguinte", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      raiz.render(
        <Hospedeiro
          pagamentoInicial="pix"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });

    const botao = botaoRegistrar();
    expect(botao.disabled).toBe(true);

    // Invoca handler enquanto `desabilitado === true` (falta conferir PIX).
    await act(async () => {
      const { onClick } = propsReactDoBotao(botao);
      await onClick?.();
    });
    expect(aoRegistrarVenda).not.toHaveBeenCalled();

    // Marca a conferência: o botão habilita e o registro deve sair normalmente.
    const check = document.getElementById(
      "conferi-o-pagamento",
    ) as HTMLInputElement;
    expect(check).toBeTruthy();
    await act(async () => {
      check.click();
    });
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
    });
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
  });

  it("após falha no registro, finally libera a ref para permitir nova tentativa", async () => {
    let tentativas = 0;
    const aoRegistrarVenda = vi.fn(async () => {
      tentativas += 1;
      if (tentativas === 1) {
        throw new TypeError("Failed to fetch");
      }
    });

    await act(async () => {
      raiz.render(
        <Hospedeiro
          pagamentoInicial="cash"
          aoRegistrarVenda={aoRegistrarVenda}
        />,
      );
    });

    await act(async () => {
      botaoRegistrar().click();
    });
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
    expect(botaoRegistrar().disabled).toBe(false);

    await act(async () => {
      botaoRegistrar().click();
    });
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(2);
  });
});
