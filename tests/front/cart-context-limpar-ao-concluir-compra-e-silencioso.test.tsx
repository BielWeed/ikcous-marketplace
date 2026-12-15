// @vitest-environment jsdom
//
// Defeito (carrinho-checkout-4): depois de finalizar o pedido, o carrinho era
// esvaziado pelo mesmo `clearCart` do botão "Limpar tudo" e disparava o aviso
// "Carrinho limpo" por cima da tela de sucesso. O aviso só faz sentido quando
// a PESSOA esvazia o carrinho; ao concluir a compra a limpeza é silenciosa.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CartProvider, useCartContext } from "@/contexts/CartContext";
import {
  lerRascunhoDoCheckout,
  rascunhoVazio,
  salvarRascunhoDoCheckout,
} from "@/lib/rascunho-do-checkout";
import {
  lerRetiradaEscolhida,
  salvarRetiradaEscolhida,
} from "@/lib/retirada-escolhida";
import type { CartItem, Product } from "@/types";

const toastInfo = vi.fn();

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    info: (...args: unknown[]) => toastInfo(...args),
    success: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produto: Product = {
  id: "prod-1",
  name: "Produto Teste",
  description: "",
  price: 10,
  images: [],
  category: "geral",
  stock: 5,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: new Date(0).toISOString(),
};

type Contexto = ReturnType<typeof useCartContext>;

function Sonda({ onEstado }: Readonly<{ onEstado: (c: Contexto) => void }>) {
  const contexto = useCartContext();
  useEffect(() => {
    onEstado(contexto);
  }, [contexto, onEstado]);
  return null;
}

describe("CartContext — 'Carrinho limpo' só aparece quando a pessoa esvazia", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let atual: Contexto;

  beforeEach(async () => {
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    toastInfo.mockClear();
    const item: CartItem = {
      product: produto,
      quantity: 1,
      lastModifiedAt: Date.now(),
    };
    localStorage.setItem("marketplace_cart_v1", JSON.stringify([item]));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda onEstado={(c) => (atual = c)} />
        </CartProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("limpar pelo botão (sem opção) esvazia e avisa 'Carrinho limpo'", async () => {
    expect(atual.cart).toHaveLength(1);

    await act(async () => {
      atual.clearCart();
    });

    expect(atual.cart).toHaveLength(0);
    expect(toastInfo).toHaveBeenCalledWith("Carrinho limpo");
  });

  it("esvaziar a compra limpa troco e cupom sem apagar a observação do rascunho", async () => {
    salvarRascunhoDoCheckout(sessionStorage, {
      ...rascunhoVazio(),
      contaDosDados: null,
      dadosDoVisitanteAlteradosEm: Date.now(),
      notas: "Tocar a campainha.",
      cupom: "CUPOM10",
      trocoPara: "100",
    });
    expect(lerRascunhoDoCheckout(sessionStorage)?.trocoPara).toBe("100");

    await act(async () => {
      atual.clearCart();
    });

    const rascunho = lerRascunhoDoCheckout(sessionStorage);
    expect(rascunho).toMatchObject({
      notas: "Tocar a campainha.",
      cupom: null,
    });
    expect(rascunho?.trocoPara).toBeUndefined();
  });

  function marcarRetirada() {
    salvarRetiradaEscolhida(sessionStorage, {
      opcaoId: "store-pickup",
      cep: "38500000",
      assinatura: "prod-1:1",
      conta: null,
    });
  }
  const marcaDeRetirada = () =>
    lerRetiradaEscolhida(sessionStorage, {
      cep: "38500000",
      assinatura: "prod-1:1",
      conta: null,
    });

  it("esvaziar o carrinho apaga a escolha de 'Retirar na loja' guardada na sessão", async () => {
    marcarRetirada();
    expect(marcaDeRetirada()).toBe("store-pickup");

    await act(async () => {
      atual.clearCart({ silencioso: true });
    });

    expect(marcaDeRetirada()).toBeNull();
  });

  it("concluir a compra do visitante apaga a escolha de 'Retirar na loja'", async () => {
    marcarRetirada();

    await act(async () => {
      atual.concluirCompra([{ product: produto, quantity: 1 }]);
    });

    expect(atual.cart).toHaveLength(0);
    expect(marcaDeRetirada()).toBeNull();
  });

  it("limpar por conclusão de compra (silencioso) esvazia sem nenhum aviso", async () => {
    expect(atual.cart).toHaveLength(1);

    await act(async () => {
      atual.clearCart({ silencioso: true });
    });

    expect(atual.cart).toHaveLength(0);
    expect(toastInfo).not.toHaveBeenCalled();
  });
});
