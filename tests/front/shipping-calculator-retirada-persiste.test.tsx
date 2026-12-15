// @vitest-environment jsdom
//
// A RETIRADA ESCOLHIDA SOBREVIVE AO RECARREGAR (laudo do cético, 1.5.330).
//
// Quem escolhia "Retirar na loja" perdia a escolha ao recarregar a página (ou
// quando o iPhone fecha o app instalado): a cotação nova rodava sem "escolha
// anterior" e a regra da casa marcava a entrega mais barata, sem aviso. Agora
// o fato "a cliente escolheu retirar" fica no sessionStorage (id, CEP,
// carrinho, conta, hora) e a calculadora o restaura como escolha da CLIENTE —
// só se a retirada AINDA existir na lista recotada. O preço nunca vem do que
// foi guardado.
//
// "Recarregar" aqui = desmontar tudo e montar de novo com o MESMO
// sessionStorage/localStorage (o estado de React, que é o que o iPhone perde,
// nasce vazio). Mesmo molde de shipping-calculator-retirada-na-loja.test.tsx.
import { act, useEffect, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CartItem, Product, ShippingOption } from "@/types";

const invoke = vi.fn();
vi.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/contexts/CartContext", () => ({
  useCartState: () => ({ freteGratis: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { freeShippingMin: 0 }, isLoaded: true }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn() },
}));

const CHAVE_DA_MARCA = "ikcous-retirada-escolhida-v1";
const AVISO = "A retirada não está mais disponível.";
const DUAS_HORAS = 2 * 60 * 60 * 1000;

function produto(): Product {
  return {
    id: "prod-1",
    name: "Blusa Teste",
    description: "",
    price: 50,
    images: [],
    category: "Roupas",
    stock: 50,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

function carrinho(quantity = 1): CartItem[] {
  return [{ product: produto(), quantity }];
}

const LOCAL: ShippingOption = {
  id: "local-delivery",
  name: "Entrega Local",
  price: 10,
  deliveryDays: 1,
  provider: "local",
};
const RETIRADA: ShippingOption = {
  id: "store-pickup",
  name: "Retirar na loja",
  price: 0,
  deliveryDays: 0,
  provider: "pickup",
  pickupAddress: "Rua Fictícia de Teste, 100 — Centro",
};
const SEDEX: ShippingOption = {
  id: "melhor-envio-2",
  name: "Entrega expressa",
  price: 54.88,
  deliveryDays: 4,
  provider: "melhor_envio",
};
const PAC: ShippingOption = {
  id: "melhor-envio-1",
  name: "Entrega econômica",
  price: 26.41,
  deliveryDays: 8,
  provider: "melhor_envio",
};

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function armazenamentoDeMapa(mapa: Map<string, string>) {
  return {
    getItem: (chave: string) => mapa.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      mapa.set(chave, valor);
    },
    removeItem: (chave: string) => {
      mapa.delete(chave);
    },
  };
}

interface Opcoes {
  conta?: string | null;
  quantidade?: number;
  cep?: string | null;
}

describe("ShippingCalculator — a retirada escolhida sobrevive ao recarregar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let local: Map<string, string>;
  let sessao: Map<string, string>;

  // Espelha o CartContext: a opção, QUEM a escolheu e o CEP cotado.
  const pai = {
    selecionada: null as ShippingOption | null,
    daCliente: false,
    alterarCarrinho: (_itens: CartItem[]) => {},
  };

  beforeEach(() => {
    vi.useFakeTimers();
    local = new Map<string, string>();
    sessao = new Map<string, string>();
    vi.stubGlobal("localStorage", armazenamentoDeMapa(local));
    vi.stubGlobal("sessionStorage", armazenamentoDeMapa(sessao));
    invoke.mockReset();
    invoke.mockResolvedValue({
      data: { options: [LOCAL, RETIRADA], cotacaoIncompleta: false },
      error: null,
    });
    pai.selecionada = null;
    pai.daCliente = false;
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
    vi.useRealTimers();
  });

  async function drenar() {
    await act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    });
  }

  async function montar({
    conta = null,
    quantidade = 1,
    cep = "38500000",
  }: Opcoes = {}) {
    const { ShippingCalculator } = await import(
      "@/components/ui/custom/ShippingCalculator"
    );
    function PaiComoCarrinho() {
      const [itens, setItens] = useState<CartItem[]>(carrinho(quantidade));
      const [escolha, setEscolha] = useState<{
        opcao: ShippingOption | null;
        daCliente: boolean;
      }>({ opcao: null, daCliente: false });
      const [cepDaSelecao, setCepDaSelecao] = useState<string | null>(null);
      useEffect(() => {
        pai.selecionada = escolha.opcao;
        pai.daCliente = escolha.daCliente;
        pai.alterarCarrinho = setItens;
      }, [escolha]);
      return (
        <ShippingCalculator
          cart={itens}
          selectedOption={escolha.opcao}
          selecaoEscolhidaPelaCliente={escolha.daCliente}
          onSelectOption={(opcao, origem = "automatica") =>
            setEscolha({
              opcao,
              daCliente: opcao !== null && origem === "cliente",
            })
          }
          cepDestino={cep}
          cepDaSelecao={cepDaSelecao}
          onCepValidated={setCepDaSelecao}
          contaDoCliente={conta}
        />
      );
    }
    await act(async () => {
      raiz.render(<PaiComoCarrinho />);
    });
    await drenar();
  }

  // O iPhone fechou o app (ou F5): o estado de React some, o storage fica.
  async function recarregar(opcoes: Opcoes = {}) {
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    pai.selecionada = null;
    pai.daCliente = false;
    await montar(opcoes);
  }

  function botaoDe(nome: string) {
    return [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(nome),
    );
  }

  async function tocar(nome: string) {
    await act(async () => {
      botaoDe(nome)?.click();
    });
  }

  async function mudarCarrinhoPara(quantidade: number) {
    await act(async () => {
      pai.alterarCarrinho(carrinho(quantidade));
    });
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    await drenar();
  }

  it("clicar em 'Retirar na loja' grava SÓ o fato (sem preço); clicar em outra opção apaga", async () => {
    await montar();
    expect(sessao.has(CHAVE_DA_MARCA)).toBe(false);

    await tocar("Retirar na loja");
    const marca = JSON.parse(sessao.get(CHAVE_DA_MARCA) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(marca).toMatchObject({
      opcaoId: "store-pickup",
      cep: "38500000",
      conta: null,
    });
    expect(Object.keys(marca)).not.toContain("price");
    expect(Object.keys(marca)).not.toContain("opcao");
    // nada em localStorage além do cache de cotação de sempre
    expect([...local.keys()].some((k) => k.includes("retirada"))).toBe(false);

    await tocar("Entrega Local");
    expect(sessao.has(CHAVE_DA_MARCA)).toBe(false);
  });

  it("recarregar: a retirada volta marcada, como escolha da CLIENTE, com o objeto FRESCO da cotação nova", async () => {
    await montar();
    await tocar("Retirar na loja");
    expect(pai.selecionada?.id).toBe("store-pickup");

    const fresca = { ...RETIRADA, pickupAddress: "Endereço novo, 200" };
    invoke.mockResolvedValue({
      data: { options: [LOCAL, fresca], cotacaoIncompleta: false },
      error: null,
    });
    await recarregar();

    expect(pai.selecionada).toBe(fresca);
    expect(pai.selecionada?.price).toBe(0);
    expect(pai.daCliente).toBe(true);
    expect(botaoDe("Retirar na loja")?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(hospedeiro.textContent).not.toContain(AVISO);
  });

  it("recarregar com a cotação vinda do CACHE local também restaura a retirada", async () => {
    invoke.mockResolvedValue({
      data: {
        options: [LOCAL, RETIRADA],
        cotacaoIncompleta: false,
        revisaoConfig: "rev-1",
      },
      error: null,
    });
    await montar();
    await tocar("Retirar na loja");
    expect(invoke).toHaveBeenCalledTimes(1);

    await recarregar();

    // 1 cotação + 1 consulta de revisão: a lista veio do cache.
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(pai.selecionada?.id).toBe("store-pickup");
    expect(pai.daCliente).toBe(true);
  });

  it("sem escolha de retirada antes do recarregar: nada muda (a entrega mais barata continua automática)", async () => {
    await montar();
    expect(pai.selecionada?.id).toBe("local-delivery");
    await recarregar();
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);
  });

  it("a retirada SUMIU da lista: cai na entrega mais barata, AVISA e apaga a marca (não ressuscita depois)", async () => {
    await montar();
    await tocar("Retirar na loja");

    invoke.mockResolvedValue({
      data: { options: [SEDEX, PAC], cotacaoIncompleta: false },
      error: null,
    });
    await recarregar();

    expect(pai.selecionada?.id).toBe("melhor-envio-1");
    expect(pai.daCliente).toBe(false);
    expect(hospedeiro.textContent).toContain(AVISO);
    expect(sessao.has(CHAVE_DA_MARCA)).toBe(false);

    // a retirada volta à lista num novo recarregar: já não é "escolha dela".
    invoke.mockResolvedValue({
      data: { options: [LOCAL, RETIRADA], cotacaoIncompleta: false },
      error: null,
    });
    await recarregar();
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);
  });

  it("outra opção escolhida DEPOIS não é sobrescrita: nem na recotação, nem no recarregar", async () => {
    invoke.mockResolvedValue({
      data: { options: [LOCAL, RETIRADA, SEDEX], cotacaoIncompleta: false },
      error: null,
    });
    await montar();
    await tocar("Retirar na loja");
    await recarregar();
    expect(pai.selecionada?.id).toBe("store-pickup");

    // depois de restaurada, ela escolhe a entrega expressa...
    await tocar("Ver outras opções");
    await tocar(SEDEX.name);
    expect(pai.selecionada?.id).toBe("melhor-envio-2");
    expect(sessao.has(CHAVE_DA_MARCA)).toBe(false);

    // ...a recotação (quantidade mudou) respeita a escolha nova...
    await mudarCarrinhoPara(2);
    expect(pai.selecionada?.id).toBe("melhor-envio-2");

    // ...e o próximo recarregar não traz a retirada de volta.
    await recarregar({ quantidade: 2 });
    expect(pai.selecionada?.id).not.toBe("store-pickup");
    expect(pai.daCliente).toBe(false);
  });

  it("carrinho diferente do da escolha: NÃO restaura (a marca fica para quem voltar ao carrinho de antes)", async () => {
    await montar();
    await tocar("Retirar na loja");

    await recarregar({ quantidade: 2 });
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);
    expect(sessao.has(CHAVE_DA_MARCA)).toBe(true);

    await recarregar({ quantidade: 1 });
    expect(pai.selecionada?.id).toBe("store-pickup");
  });

  it("CEP diferente do da escolha: NÃO restaura", async () => {
    await montar();
    await tocar("Retirar na loja");

    await recarregar({ cep: "01001000" });
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);
  });

  it("marca vencida (mais de 2 h): NÃO restaura", async () => {
    await montar();
    await tocar("Retirar na loja");

    await act(async () => {
      vi.advanceTimersByTime(DUAS_HORAS + 1000);
    });
    await recarregar();
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);
    expect(sessao.has(CHAVE_DA_MARCA)).toBe(false);
  });

  it("dentro da validade (1 h 59): restaura", async () => {
    await montar();
    await tocar("Retirar na loja");

    await act(async () => {
      vi.advanceTimersByTime(DUAS_HORAS - 60_000);
    });
    await recarregar();
    expect(pai.selecionada?.id).toBe("store-pickup");
  });

  it("marca de OUTRA conta: NÃO restaura; a do convidado vale para quem entrou no meio da compra", async () => {
    await montar({ conta: "conta-1" });
    await tocar("Retirar na loja");

    await recarregar({ conta: "conta-2" });
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);

    // convidado escolheu retirar, depois entrou na conta (mesma compra)
    sessao.clear();
    await recarregar({ conta: null });
    await tocar("Retirar na loja");
    await recarregar({ conta: "conta-3" });
    expect(pai.selecionada?.id).toBe("store-pickup");
  });

  it("marca ilegível no storage: ignorada sem derrubar a calculadora", async () => {
    sessao.set(CHAVE_DA_MARCA, "{isto-nao-e-json");
    await montar();
    expect(pai.selecionada?.id).toBe("local-delivery");
    expect(pai.daCliente).toBe(false);
  });

  it("loja SÓ-RETIRO (a lista só tem a retirada): sem marca fica sem escolha; com marca, restaura", async () => {
    invoke.mockResolvedValue({
      data: { options: [RETIRADA], cotacaoIncompleta: false },
      error: null,
    });
    await montar();
    expect(pai.selecionada).toBeNull();

    await tocar("Retirar na loja");
    expect(pai.selecionada?.id).toBe("store-pickup");

    await recarregar();
    expect(pai.selecionada?.id).toBe("store-pickup");
    expect(pai.daCliente).toBe(true);
  });

  it("restaurada, a retirada ainda SOBREVIVE à recotação por mudança de quantidade (marca renovada para o carrinho novo)", async () => {
    await montar();
    await tocar("Retirar na loja");
    await recarregar();
    expect(pai.selecionada?.id).toBe("store-pickup");

    await mudarCarrinhoPara(2);
    expect(pai.selecionada?.id).toBe("store-pickup");

    // a marca acompanhou o carrinho novo: recarregar com 2 un ainda restaura
    await recarregar({ quantidade: 2 });
    expect(pai.selecionada?.id).toBe("store-pickup");
  });
});
