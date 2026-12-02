// @vitest-environment jsdom
//
// O carrinho tem teto de 100 LINHAS (produto + variação), não só de unidades.
//
// A migration 20261696000000 faz create_marketplace_order_v23/v24 recusarem
// lista com mais de 100 linhas com a frase "Quantidade inválida para um dos
// itens.", que não explica o motivo. O carrinho não limitava linhas: uma loja
// com grade de 60 variações vendia 2 produtos de grade inteira (120 linhas) e a
// cliente só descobria no último toque. Agora o carrinho avisa na hora:
//   1. a 101ª linha DISTINTA não entra e a cliente lê o aviso em português;
//   2. somar quantidade a uma linha que já existe continua permitido;
//   3. exatamente 100 linhas passa (o teto é "mais de 100");
//   4. carrinho antigo já salvo com 120 linhas NÃO é apagado nem cortado;
//   5. o "Desfazer" da lixeira não devolve uma linha por cima do teto.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CartProvider, useCartContext } from "@/contexts/CartContext";
import {
  AVISO_DO_TETO_DE_LINHAS,
  ID_DO_AVISO_DO_TETO_DE_LINHAS,
  MAX_LINHAS_DO_CARRINHO,
} from "@/lib/limite-de-quantidade";
import type { CartItem, Product } from "@/types";

const toastError = vi.fn();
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
    error: (...args: unknown[]) => toastError(...args),
    info: (...args: unknown[]) => toastInfo(...args),
    success: vi.fn(),
    warning: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão de
// tests/front/cart-context-estoque-zero-tira-o-item.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FRASE_DA_CLIENTE =
  "Seu carrinho chegou a 100 itens diferentes. Finalize este pedido e faça outro para o resto.";

function produto(id: string, variacoes = 0): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 10,
    images: [],
    category: "geral",
    stock: 50,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
    ...(variacoes > 0
      ? {
          variants: Array.from({ length: variacoes }, (_, i) => ({
            id: `${id}-v${i}`,
            productId: id,
            name: "Tamanho",
            value: `T${i}`,
            stockIncrement: 50,
            active: true,
          })),
        }
      : {}),
  };
}

function linhaSalva(id: string): CartItem {
  return { product: produto(id), quantity: 1, lastModifiedAt: Date.now() };
}

/** `n` linhas de produtos distintos já salvas no aparelho. */
function carrinhoSalvoCom(n: number): CartItem[] {
  return Array.from({ length: n }, (_, i) => linhaSalva(`salvo-${i}`));
}

type Estado = ReturnType<typeof useCartContext>;

function Sonda({ onEstado }: Readonly<{ onEstado: (e: Estado) => void }>) {
  const estado = useCartContext();
  useEffect(() => {
    onEstado(estado);
  });
  return null;
}

describe("CartContext — teto de 100 linhas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let atual: Estado;

  beforeEach(() => {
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
    toastError.mockClear();
    toastInfo.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarCom(salvo: CartItem[]) {
    if (salvo.length > 0) {
      localStorage.setItem("marketplace_cart_v1", JSON.stringify(salvo));
    }
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda
            onEstado={(e) => {
              atual = e;
            }}
          />
        </CartProvider>,
      );
    });
  }

  it("o teto é 100 e a frase é a que a cliente lê", () => {
    expect(MAX_LINHAS_DO_CARRINHO).toBe(100);
    expect(AVISO_DO_TETO_DE_LINHAS).toBe(FRASE_DA_CLIENTE);
  });

  it("a 101ª linha distinta NÃO entra e mostra o aviso em português", async () => {
    await montarCom(carrinhoSalvoCom(100));
    expect(atual.cart).toHaveLength(100); // âncora: o carrinho cheio hidratou

    let entrou = -1;
    await act(async () => {
      entrou = atual.addToCart(produto("novo"), 1);
    });

    expect(entrou).toBe(0);
    expect(atual.cart).toHaveLength(100);
    expect(atual.cart.some((i) => i.product.id === "novo")).toBe(false);
    expect(toastError).toHaveBeenCalledWith(FRASE_DA_CLIENTE, {
      id: ID_DO_AVISO_DO_TETO_DE_LINHAS,
    });
  });

  it("a 101ª linha por VARIAÇÃO nova do mesmo produto também é recusada", async () => {
    // Grade de 60 variações: 2 produtos de grade inteira passariam de 100.
    const grade = produto("grade", 60);
    await montarCom([]);
    for (let i = 0; i < 60; i++) {
      await act(async () => {
        atual.addToCart(grade, 1, `grade-v${i}`);
      });
    }
    const segunda = produto("grade2", 60);
    for (let i = 0; i < 40; i++) {
      await act(async () => {
        atual.addToCart(segunda, 1, `grade2-v${i}`);
      });
    }
    expect(atual.cart).toHaveLength(100);
    expect(toastError).not.toHaveBeenCalled();

    let entrou = -1;
    await act(async () => {
      entrou = atual.addToCart(segunda, 1, "grade2-v40");
    });

    expect(entrou).toBe(0);
    expect(atual.cart).toHaveLength(100);
    expect(toastError).toHaveBeenCalledWith(FRASE_DA_CLIENTE, {
      id: ID_DO_AVISO_DO_TETO_DE_LINHAS,
    });
  });

  it("somar quantidade a uma linha que JÁ existe continua permitido com 100 linhas", async () => {
    await montarCom(carrinhoSalvoCom(100));

    let entrou = -1;
    await act(async () => {
      entrou = atual.addToCart(produto("salvo-7"), 2);
    });

    expect(entrou).toBe(2);
    expect(atual.cart).toHaveLength(100);
    expect(atual.cart.find((i) => i.product.id === "salvo-7")?.quantity).toBe(
      3,
    );
    expect(toastError).not.toHaveBeenCalled();
  });

  it("chegar a EXATAMENTE 100 linhas passa: a 100ª entra sem aviso", async () => {
    await montarCom(carrinhoSalvoCom(99));

    let entrou = -1;
    await act(async () => {
      entrou = atual.addToCart(produto("a-centesima"), 1);
    });

    expect(entrou).toBe(1);
    expect(atual.cart).toHaveLength(100);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("carrinho ANTIGO com 120 linhas: não é apagado nem cortado, e nenhuma linha nova entra", async () => {
    await montarCom(carrinhoSalvoCom(120));

    // Nada de apagar/truncar em silêncio ao abrir.
    expect(atual.cart).toHaveLength(120);

    let entrou = -1;
    await act(async () => {
      entrou = atual.addToCart(produto("novo"), 1);
    });
    expect(entrou).toBe(0);
    expect(atual.cart).toHaveLength(120);
    expect(toastError).toHaveBeenCalledWith(FRASE_DA_CLIENTE, {
      id: ID_DO_AVISO_DO_TETO_DE_LINHAS,
    });

    // Somar a uma linha existente segue valendo (não aumenta o número de linhas).
    await act(async () => {
      atual.addToCart(produto("salvo-0"), 1);
    });
    expect(atual.cart).toHaveLength(120);
    expect(atual.cart.find((i) => i.product.id === "salvo-0")?.quantity).toBe(
      2,
    );
  });

  it("vários itens recusados em sequência (comprar de novo): o aviso sai sempre com o MESMO id, então aparece uma vez só", async () => {
    await montarCom(carrinhoSalvoCom(100));

    for (const id of ["a", "b", "c"]) {
      await act(async () => {
        atual.addToCart(produto(id), 1);
      });
    }

    expect(atual.cart).toHaveLength(100);
    expect(toastError).toHaveBeenCalledTimes(3);
    const ids = toastError.mock.calls.map(
      (chamada) => (chamada[1] as { id?: string } | undefined)?.id,
    );
    expect(ids).toEqual(Array(3).fill(ID_DO_AVISO_DO_TETO_DE_LINHAS));
    expect(ID_DO_AVISO_DO_TETO_DE_LINHAS).toBeTruthy();
  });

  it("'Desfazer' da lixeira não devolve a linha por cima do teto", async () => {
    await montarCom(carrinhoSalvoCom(100));

    await act(async () => {
      atual.removeFromCart("salvo-3", undefined, { comDesfazer: true });
    });
    expect(atual.cart).toHaveLength(99);
    const desfazer = toastInfo.mock.calls
      .map((c) => c[1] as { action?: { onClick: () => void } } | undefined)
      .find((opcoes) => opcoes?.action)?.action?.onClick;
    expect(desfazer).toBeDefined();

    // A cliente enche a vaga que sobrou com OUTRO produto.
    await act(async () => {
      atual.addToCart(produto("ocupa-a-vaga"), 1);
    });
    expect(atual.cart).toHaveLength(100);

    toastError.mockClear();
    await act(async () => {
      desfazer?.();
    });

    expect(atual.cart).toHaveLength(100);
    expect(atual.cart.some((i) => i.product.id === "salvo-3")).toBe(false);
    expect(toastError).toHaveBeenCalledWith(FRASE_DA_CLIENTE, {
      id: ID_DO_AVISO_DO_TETO_DE_LINHAS,
    });
  });
});
