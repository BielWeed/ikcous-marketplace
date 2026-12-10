import {
  fatosDoPedidoPossivel,
  formasNaEntregaOferecidas,
  liberacoesDaLinha,
  linkDoPedidoPeloWhatsapp,
  lojaAindaNaoRecebePedido,
  mensagemDoCarrinhoNoWhatsapp,
} from "@/lib/loja-se-preparando";
// A LOJA NOVA SÓ VENDE O QUE CONFIRMOU (28/11/2026, migration 20261655000000): a
// regra pura que a vitrine e o painel leem. A vitrine recebe dois booleanos da
// leitura pública (`entrega_local_liberada`, `pagamento_na_entrega_liberado`);
// o painel lê as datas da ficha (`entrega_confirmada_em`, `pagamento_confirmado_em`).
// Ausente (banco antes da migration) = liberado: o comportamento de antes.
import { describe, expect, it } from "vitest";

describe("liberacoesDaLinha", () => {
  it("a leitura pública traz os dois booleanos como estão", () => {
    expect(
      liberacoesDaLinha({
        entrega_local_liberada: false,
        pagamento_na_entrega_liberado: true,
      }),
    ).toEqual({
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
    });
  });

  it("a ficha do painel traz as datas: NULL = pendente, data = liberado", () => {
    expect(
      liberacoesDaLinha({
        entrega_confirmada_em: null,
        pagamento_confirmado_em: "2026-11-28T10:00:00+00:00",
      }),
    ).toEqual({
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: true,
    });
  });

  it("o booleano da leitura pública vence a data (as duas nunca brigam, mas o público é o contrato da vitrine)", () => {
    expect(
      liberacoesDaLinha({
        entrega_local_liberada: true,
        entrega_confirmada_em: null,
      }),
    ).toEqual({ entregaLocalLiberada: true });
  });

  it("banco sem nada disso (antes da migration): nenhum campo — e a ausência lê como liberado", () => {
    expect(liberacoesDaLinha({ store_name: "Loja" })).toEqual({});
  });

  it("o cache offline já em camelCase passa adiante; lixo não vira booleano", () => {
    expect(
      liberacoesDaLinha({
        entregaLocalLiberada: false,
        pagamentoNaEntregaLiberado: "sim",
      }),
    ).toEqual({ entregaLocalLiberada: false });
  });
});

describe("formasNaEntregaOferecidas", () => {
  it("pagamento na entrega pendente: nenhuma forma na entrega (como a loja que só vende pelo app)", () => {
    expect(
      formasNaEntregaOferecidas({
        formasPagamentoEntrega: ["pix", "card", "cash"],
        pagamentoNaEntregaLiberado: false,
      }),
    ).toEqual([]);
  });

  it("liberado ou ausente: as formas da loja, normalizadas como sempre", () => {
    expect(
      formasNaEntregaOferecidas({
        formasPagamentoEntrega: ["cash", "pix"],
        pagamentoNaEntregaLiberado: true,
      }),
    ).toEqual(["cash", "pix"]);
    expect(
      formasNaEntregaOferecidas({ formasPagamentoEntrega: undefined }),
    ).toEqual(["pix", "card", "cash"]);
  });
});

describe("lojaAindaNaoRecebePedido", () => {
  const base = {
    pagamentoPeloApp: true,
    pagamentoNaEntregaLiberado: true,
    entregaLocalLiberada: true,
    retiradaLigada: false,
    soEntregaNaCidade: false,
  };

  it("loja confirmada: recebe", () => {
    expect(lojaAindaNaoRecebePedido(base)).toBe(false);
  });

  it("sem pagamento pelo app e com o pagamento na entrega pendente: não recebe", () => {
    expect(
      lojaAindaNaoRecebePedido({
        ...base,
        pagamentoPeloApp: false,
        pagamentoNaEntregaLiberado: false,
      }),
    ).toBe(true);
  });

  it("pagamento na entrega pendente mas com pagamento pelo app: recebe", () => {
    expect(
      lojaAindaNaoRecebePedido({ ...base, pagamentoNaEntregaLiberado: false }),
    ).toBe(false);
  });

  it("entrega pendente, sem retirada e sem transportadora possível (sem app ou só na cidade): não recebe", () => {
    expect(
      lojaAindaNaoRecebePedido({
        ...base,
        entregaLocalLiberada: false,
        pagamentoPeloApp: false,
      }),
    ).toBe(true);
    expect(
      lojaAindaNaoRecebePedido({
        ...base,
        entregaLocalLiberada: false,
        soEntregaNaCidade: true,
      }),
    ).toBe(true);
  });

  it("entrega pendente com retirada, ou com transportadora possível: recebe", () => {
    expect(
      lojaAindaNaoRecebePedido({
        ...base,
        entregaLocalLiberada: false,
        retiradaLigada: true,
        pagamentoPeloApp: false,
      }),
    ).toBe(false);
    expect(
      lojaAindaNaoRecebePedido({ ...base, entregaLocalLiberada: false }),
    ).toBe(false);
  });

  it("pagamento pelo app ligado sem entrega local, sem retirada, sem promoção e provado sem transportadora: não recebe", () => {
    expect(
      lojaAindaNaoRecebePedido({
        ...base,
        pagamentoPeloApp: true,
        pagamentoNaEntregaLiberado: false,
        entregaLocalLiberada: false,
        retiradaLigada: false,
        soEntregaNaCidade: false,
        transportadoraLigada: false,
        freteGratisPorProdutoNacional: false,
      }),
    ).toBe(true);
  });

  it("CONTROLE: com transportadora ligada, ou desconhecida (vitrine), ou com frete grátis nacional por produto: recebe", () => {
    const semEntregaLocal = {
      ...base,
      pagamentoPeloApp: true,
      pagamentoNaEntregaLiberado: false,
      entregaLocalLiberada: false,
      retiradaLigada: false,
      soEntregaNaCidade: false,
    };
    expect(
      lojaAindaNaoRecebePedido({
        ...semEntregaLocal,
        transportadoraLigada: true,
      }),
    ).toBe(false);
    expect(
      lojaAindaNaoRecebePedido({
        ...semEntregaLocal,
        transportadoraLigada: null,
      }),
    ).toBe(false);
    expect(lojaAindaNaoRecebePedido(semEntregaLocal)).toBe(false);
    expect(
      lojaAindaNaoRecebePedido({
        ...semEntregaLocal,
        transportadoraLigada: false,
        freteGratisPorProdutoNacional: true,
      }),
    ).toBe(false);
  });

  it("fatosDoPedidoPossivel: só libera por promoção nacional quando a estratégia nacional é por_produto (ou espelho legado sem a coluna nova)", () => {
    const baseConfig = {
      entregaLocalLiberada: false,
      pagamentoNaEntregaLiberado: false,
      shippingCoverage: "national",
    };
    expect(
      lojaAindaNaoRecebePedido(
        fatosDoPedidoPossivel(
          {
            ...baseConfig,
            nationalShippingStrategy: "desligado",
            freeShippingMin: -1,
          },
          true,
          { transportadoraLigada: false },
        ),
      ),
    ).toBe(true);
    expect(
      lojaAindaNaoRecebePedido(
        fatosDoPedidoPossivel(
          { ...baseConfig, nationalShippingStrategy: "por_produto" },
          true,
          { transportadoraLigada: false },
        ),
      ),
    ).toBe(false);
    expect(
      lojaAindaNaoRecebePedido(
        fatosDoPedidoPossivel({ ...baseConfig, freeShippingMin: -1 }, true, {
          transportadoraLigada: false,
        }),
      ),
    ).toBe(false);
  });
});

describe("mensagemDoCarrinhoNoWhatsapp", () => {
  it("escreve os itens do carrinho, com a variação e a quantidade", () => {
    expect(
      mensagemDoCarrinhoNoWhatsapp([
        { nome: "Vestido Azul", variacao: "Tamanho: M", quantidade: 2 },
        { nome: "Brinco", quantidade: 1 },
      ]),
    ).toBe(
      "Olá! Quero fazer um pedido:\n- 2x Vestido Azul (Tamanho: M)\n- 1x Brinco",
    );
  });

  it("carrinho vazio: só a saudação", () => {
    expect(mensagemDoCarrinhoNoWhatsapp([])).toBe(
      "Olá! Quero fazer um pedido.",
    );
  });
});

describe("linkDoPedidoPeloWhatsapp", () => {
  const item = (
    n: number,
    nome = `Vestido longo estampado, manga bufante e saia evasê coleção verão modelo ${n}`,
  ) => ({
    nome,
    variacao: "Tamanho: M",
    quantidade: 1,
  });

  it("carrinho comum (8 itens) vai inteiro, sem corte", () => {
    const itens = Array.from({ length: 8 }, (_, i) => item(i + 1));
    const link = linkDoPedidoPeloWhatsapp("(11) 91234-5678", itens);
    expect(link).toBe(
      `https://wa.me/5511912345678?text=${encodeURIComponent(mensagemDoCarrinhoNoWhatsapp(itens))}`,
    );
  });

  it("carrinho grande: o link cabe em 1.800 e fecha com 'e mais N itens'", () => {
    const itens = Array.from({ length: 20 }, (_, i) => item(i + 1));
    const link = linkDoPedidoPeloWhatsapp("11912345678", itens);
    expect(link.length).toBeLessThanOrEqual(1800);
    const texto = decodeURIComponent(link.split("?text=")[1] ?? "");
    const mostrados = texto.split("\n").filter((l) => l.startsWith("- "));
    expect(mostrados.length).toBeGreaterThan(0);
    expect(mostrados.length).toBeLessThan(20);
    expect(texto.endsWith(`…e mais ${20 - mostrados.length} itens`)).toBe(true);
    expect(mostrados[0]).toBe(
      "- 1x Vestido longo estampado, manga bufante e saia evasê coleção verão modelo 1 (Tamanho: M)",
    );
  });

  it("nome enorme sozinho: corta a linha, nunca passa de 1.800 nem parte emoji", () => {
    const itens = [item(1, "Blusa 😀".repeat(900)), item(2)];
    const link = linkDoPedidoPeloWhatsapp("11912345678", itens);
    expect(link.length).toBeLessThanOrEqual(1800);
    expect(() =>
      decodeURIComponent(link.split("?text=")[1] ?? ""),
    ).not.toThrow();
  });

  it("surrogates UTF-16 órfãos em nome e variação não lançam URIError e preservam emojis e quebras de linha", () => {
    const itens = [
      {
        nome: "Vestido\uD83D 🎉",
        variacao: "Cor: Azul\uDC00 🛍️",
        quantidade: 2,
      },
      { nome: "\uD83C\uD83D👋 Blusa\uDFFF", variacao: "\uD83D", quantidade: 1 },
    ];
    expect(() => linkDoPedidoPeloWhatsapp("11912345678", itens)).not.toThrow();
    const link = linkDoPedidoPeloWhatsapp("11912345678", itens);
    expect(decodeURIComponent(link.split("?text=")[1] ?? "")).toBe(
      "Olá! Quero fazer um pedido:\n- 2x Vestido 🎉 (Cor: Azul 🛍️)\n- 1x 👋 Blusa",
    );
  });

  it("carrinho grande com surrogates órfãos e emojis no corte nunca lança URIError nem parte par substituto", () => {
    const itens = [
      {
        nome: `${"Vestido 😀\uD83D".repeat(120)}\uDC00`,
        variacao: `${"Tam 🛍️\uD83C".repeat(40)}`,
        quantidade: 1,
      },
      item(2, "Brinco \uD83D🎉"),
    ];
    expect(() => linkDoPedidoPeloWhatsapp("11912345678", itens)).not.toThrow();
    const link = linkDoPedidoPeloWhatsapp("11912345678", itens);
    expect(link.length).toBeLessThanOrEqual(1800);
    const decodificado = decodeURIComponent(link.split("?text=")[1] ?? "");
    expect(decodificado).toContain("Olá! Quero fazer um pedido:\n- 1x ");
    expect(decodificado).toContain("…e mais 1 item");
    expect(() => encodeURIComponent(decodificado)).not.toThrow();
  });
});
