// CHAVE DA COMPRA — a FORMA da impressão é fixa (golden).
//
// Se este teste quebrou porque você mudou a fórmula, a chave de quem está no
// meio de um envio deixa de bater e o mesmo carrinho pode virar dois pedidos:
// passe a fórmula ANTIGA em `legada` (mecanismo existente: `chavePara` /
// `prepararEnvio` com `{ legada }`) e só então atualize o golden. Veja
// 679db6610 (28/11, #2095), que trocou a fórmula v2 por v3 sem ponte.
//
// Por quê: a chave guardada (localStorage, 30 min) só é reconhecida se a
// impressão guardada for IGUAL à de agora, ou igual a `legada`. Quem enviou o
// pedido, perdeu a resposta e atualizou o app nesse intervalo volta com a
// fórmula nova; sem ponte, nasce chave nova e o servidor grava o 2º pedido.
//
// Os outros testes de impressão (`...-ordem-decimais-e-cada-campo`) provam
// que cada campo gira a chave; nenhum fixava o TEXTO exato. Estes fixam.
import { describe, expect, it, vi } from "vitest";

import {
  type ArmazenamentoSimples,
  type CompraParaImpressao,
  criarGerenciadorDeChave,
  impressaoDaCompra,
} from "@/lib/chave-do-pedido";

const AVISO_DO_GOLDEN =
  "Mudou a fórmula da impressão: passe a ANTIGA em `legada` e só então atualize o golden (679db6610).";

describe("impressaoDaCompra — texto exato (golden)", () => {
  it("compra completa: itens ordenados, valor dos itens em centavos e os 6 campos de entrega/pagamento", () => {
    const compra: CompraParaImpressao = {
      items: [
        { product_id: "p-2", variant_id: "v-1", quantity: 1 },
        { product_id: "p-1", variant_id: null, quantity: 2 },
      ],
      totalAmount: 150,
      shippingCost: 20,
      destinationCep: "01310100",
      shippingOptionId: "local-delivery",
      couponCode: "BEMVINDO",
      addressId: "end-1",
      cepDoEndereco: "01310100",
      paymentMethod: "online",
    };

    expect(impressaoDaCompra(compra), AVISO_DO_GOLDEN).toBe(
      "v3~p-1::2|p-2:v-1:1~13000~01310100~local-delivery~BEMVINDO~end-1~01310100~online",
    );
  });

  it("compra mínima: campos opcionais ausentes viram vazio, sem sumir da posição", () => {
    const compra: CompraParaImpressao = {
      items: [{ product_id: "p-9", quantity: 3 }],
      totalAmount: 59.9,
      shippingCost: 19.9,
    };

    expect(impressaoDaCompra(compra), AVISO_DO_GOLDEN).toBe(
      "v3~p-9::3~4000~~~~~~",
    );
  });

  it("dinheiro com ruído de ponto flutuante e a mesma peça em duas variações", () => {
    const compra: CompraParaImpressao = {
      items: [
        { product_id: "p-5", variant_id: "tam-m", quantity: 1 },
        { product_id: "p-5", variant_id: "tam-g", quantity: 2 },
      ],
      totalAmount: 40.43,
      shippingCost: 7.1,
      destinationCep: "20040020",
      shippingOptionId: "sedex",
      couponCode: "NATAL10",
      addressId: null,
      cepDoEndereco: null,
      paymentMethod: "cash",
    };

    expect(impressaoDaCompra(compra), AVISO_DO_GOLDEN).toBe(
      "v3~p-5:tam-g:2|p-5:tam-m:1~3333~20040020~sedex~NATAL10~~~cash",
    );
  });
});

describe("ponte `legada` — a chave guardada com a fórmula ANTIGA ainda é reconhecida", () => {
  // O texto `v2~...` abaixo é só ilustração do mecanismo (a fórmula real antiga não precisa ser reproduzida), não um valor de produção.
  const FORMULA_ANTIGA =
    "v2~p-1::2~15000~2000~01310100~local-delivery~BEMVINDO~end-1~01310100~online";
  const FORMULA_NOVA =
    "v3~p-1::2~13000~01310100~local-delivery~BEMVINDO~end-1~01310100~online";
  const REGISTRO = "ikcous-chave-do-pedido:convidado";

  function armazenamentoEmMemoria(): ArmazenamentoSimples & {
    cru: Map<string, string>;
  } {
    const cru = new Map<string, string>();
    return {
      cru,
      getItem: (k) => cru.get(k) ?? null,
      setItem: (k, v) => void cru.set(k, v),
      removeItem: (k) => void cru.delete(k),
    };
  }

  function appEnviaEPerdeAResposta() {
    const armazenamento = armazenamentoEmMemoria();
    const agora = () => 1_000_000;
    const appAntigo = criarGerenciadorDeChave(
      armazenamento,
      () => "chave-do-envio-sem-resposta",
      { agora },
    );
    expect(appAntigo.chavePara(FORMULA_ANTIGA)).toBe(
      "chave-do-envio-sem-resposta",
    );
    return { armazenamento, agora };
  }

  it("app novo + `legada` = fórmula antiga: reusa a MESMA chave, avisa e migra o registro", () => {
    const { armazenamento, agora } = appEnviaEPerdeAResposta();
    const aoReutilizar = vi.fn();
    const appNovo = criarGerenciadorDeChave(
      armazenamento,
      () => "chave-nova-que-NAO-pode-nascer",
      { agora },
    );

    expect(
      appNovo.chavePara(FORMULA_NOVA, { legada: FORMULA_ANTIGA, aoReutilizar }),
    ).toBe("chave-do-envio-sem-resposta");
    expect(aoReutilizar).toHaveBeenCalledTimes(1);

    const guardado = JSON.parse(armazenamento.cru.get(REGISTRO) ?? "null");
    expect(guardado.impressao).toBe(FORMULA_NOVA);
    expect(guardado.chave).toBe("chave-do-envio-sem-resposta");
  });

  it("o mesmo vale no caminho do Finalizar (`prepararEnvio`)", () => {
    const { armazenamento, agora } = appEnviaEPerdeAResposta();
    const appNovo = criarGerenciadorDeChave(
      armazenamento,
      () => "chave-nova-que-NAO-pode-nascer",
      { agora },
    );

    expect(
      appNovo.prepararEnvio(FORMULA_NOVA, undefined, {
        legada: FORMULA_ANTIGA,
      }),
    ).toEqual({ chave: "chave-do-envio-sem-resposta" });
  });

  it("SEM `legada`, a fórmula nova não reconhece a chave antiga e a chave gira (o risco que o golden protege)", () => {
    const { armazenamento, agora } = appEnviaEPerdeAResposta();
    const appNovo = criarGerenciadorDeChave(armazenamento, () => "chave-nova", {
      agora,
    });

    expect(appNovo.chavePara(FORMULA_NOVA)).toBe("chave-nova");
  });

  it("`legada` de OUTRA compra não empresta a chave", () => {
    const { armazenamento, agora } = appEnviaEPerdeAResposta();
    const appNovo = criarGerenciadorDeChave(armazenamento, () => "chave-nova", {
      agora,
    });

    expect(
      appNovo.chavePara(FORMULA_NOVA, {
        legada: "v2~outra-compra",
      }),
    ).toBe("chave-nova");
  });
});
