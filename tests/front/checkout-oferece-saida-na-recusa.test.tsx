// A garantia do item 3, presa por teste: NENHUMA das recusas que a função viva
// do banco escreve pode cair no caso genérico "confira antes de tentar de novo".
//
// O teste exercita a função pura exportada pela view, não a view inteira — ela
// arrasta useAuth, useOrders, useCoupons, confetti e Supabase, e nada disso é o
// que esta tarefa muda.
import { decidirSaidaDoCheckout } from "@/views/customer/CheckoutView";
import { describe, expect, it, vi } from "vitest";

// CheckoutView importa `supabase` de "@/lib/supabase" (para o fluxo real de
// pedido), e aquele módulo valida variável de ambiente na própria avaliação
// (`src/lib/env.ts`, via `src/lib/supabase.ts:6`). Esta máquina tem `.env`;
// o CI não tem nenhum, e o import explode antes do primeiro teste rodar —
// mesmo padrão de `checkout-view-erro-de-pedido-traduzido.test.tsx:93`. O
// teste aqui só usa a função pura `decidirSaidaDoCheckout`, então o valor
// mockado nunca é chamado; ele existe só para o módulo carregar sem `.env`.
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

// As frases vêm das migrations que criam `create_marketplace_order_v23/v24` —
// não são inventadas aqui. A âncora que impede elas de mudarem no SQL sem
// ninguém ver é `tests/front/recusa-do-pedido-ancora-nas-migrations.test.ts`.
const RECUSAS_REAIS_DO_BANCO = [
  "Endereço inválido ou não pertence ao usuário.",
  "Quantidade inválida para um dos itens.",
  "Escolha uma variação para o produto Tênis.",
  "Produto Caneca não disponível.",
  "Estoque insuficiente para o produto Caneca (Disponível: 2, Solicitado: 5)",
  "Estoque insuficiente para o produto Caneca",
  "Entrega local não disponível para o CEP informado.",
  "A cotação de frete expirou. Calcule o frete novamente e refaça o pedido.",
  "Cupom X inválido ou expirado.",
  "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.",
  // Item 3c (12/09/2026): a porta da entrega e a chave de idempotência.
  "A loja ainda está configurando a entrega. Fale com a loja.",
  "Compra sem conta é só com entrega na cidade da loja. Entre na sua conta para receber em outro endereço.",
  "Esta loja só faz entrega na cidade dela. Confira o CEP de entrega.",
  "Informe o CEP de entrega.",
  "Não foi possível criar o pedido. Atualize a página e tente de novo.",
  "O frete foi cotado para outro CEP. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo.",
  // Issue #645 (08/10/2026, migration 20261203000000): a loja desligou os
  // cupons entre a tela e o clique — o pedido NÃO nasceu, a saída é tirar o
  // cupom (nunca "Ver meus pedidos", que trava o botão de finalizar).
  "Os cupons estão desativados nesta loja.",
];

describe("nenhuma recusa real do banco cai no caso genérico", () => {
  for (const mensagem of RECUSAS_REAIS_DO_BANCO) {
    it(`tem ação própria: ${mensagem.slice(0, 42)}`, () => {
      const r = decidirSaidaDoCheckout({ code: "P0001", message: mensagem });
      expect(r.acao).not.toBe("conferir_antes");
    });
  }

  it("cupons desligados -> a ação é tirar o cupom, e a frase do banco é preservada", () => {
    const r = decidirSaidaDoCheckout({
      code: "P0001",
      message: "Os cupons estão desativados nesta loja.",
    });
    expect(r.acao).toBe("remover_cupom");
    expect(r.mensagem).toBe("Os cupons estão desativados nesta loja.");
  });

  it("a frase do banco é preservada, não reescrita", () => {
    const mensagem = "Cupom X inválido ou expirado.";
    expect(
      decidirSaidaDoCheckout({ code: "P0001", message: mensagem }).mensagem,
    ).toBe(mensagem);
  });
});

describe("controles — o teste acima precisa poder falhar", () => {
  it("um P0001 que ninguém previu AINDA cai em conferir_antes", () => {
    // Controle negativo: se tudo virasse ação própria, o teste de cima passaria
    // por vacuidade. O caso desconhecido continua sendo o caso desconhecido.
    const r = decidirSaidaDoCheckout({
      code: "P0001",
      message: "Recusa que ninguém escreveu ainda.",
    });
    expect(r.acao).toBe("conferir_antes");
  });

  it("erro sem código nenhum falha FECHADO, nunca em 'tente de novo'", () => {
    // Repetir um pedido que pode ter nascido debita estoque duas vezes e queima
    // cupom de uso único. Este é o caso que mais dói e o mais fácil de errar.
    const r = decidirSaidaDoCheckout(new Error("rede caiu"));
    expect(r.acao).toBe("conferir_antes");
  });

  it.each(["PGRST301", "PGRST303"])(
    "%s pede para entrar, sem mandar procurar um pedido que não saiu",
    (code) => {
      expect(decidirSaidaDoCheckout({ code })).toEqual({
        acao: "entrar_na_conta",
        mensagem:
          "Sua sessão venceu. Entre de novo e finalize; nenhum pedido foi criado.",
      });
    },
  );

  it("uma retentativa recusada não nega que o envio anterior criou o pedido", () => {
    const recusa = decidirSaidaDoCheckout(
      { code: "PGRST301" },
      { pedidoPodeTerSidoCriado: true },
    );
    expect(recusa.acao).toBe("entrar_na_conta");
    expect(recusa.resultado).toBe("incerto");
    expect(recusa.mensagem).toContain("confira Meus pedidos");
    expect(recusa.mensagem).not.toContain("nenhum pedido foi criado");
  });

  it("as outras recusas do portão do PostgREST viram 'tentar de novo'", () => {
    // Eles provam que a chamada nem chegou ao Postgres: não há pedido para
    // conferir, e mandar procurar um mandaria a pessoa atrás de nada.
    for (const code of ["PGRST202", "PGRST302"]) {
      expect(decidirSaidaDoCheckout({ code }).acao, code).toBe(
        "tentar_de_novo",
      );
    }
  });
});

describe("quem compra SEM CONTA — o conferir_antes vira reenvio da mesma compra (14/10/2026)", () => {
  // A busca de "Ver meus pedidos" exige e-mail e o número do pedido; a
  // convidada não tem nenhum dos dois.
  const SEM_CONTA = { semConta: true };

  it("erro sem código: reenviar_mesma_compra, e a frase não manda conferir pedidos", () => {
    const r = decidirSaidaDoCheckout(new Error("rede caiu"), SEM_CONTA);
    expect(r.acao).toBe("reenviar_mesma_compra");
    expect(r.mensagem).toContain("não sai em dobro");
    expect(r.mensagem).not.toMatch(/confira seus pedidos/i);
  });

  it("sem resposta em 30 s (PEDIDO_SEM_RESPOSTA): reenviar_mesma_compra", () => {
    const r = decidirSaidaDoCheckout(
      { code: "PEDIDO_SEM_RESPOSTA" },
      SEM_CONTA,
    );
    expect(r.acao).toBe("reenviar_mesma_compra");
  });

  it("COM conta (ou sem informar): nada muda, segue conferir_antes", () => {
    const erros = [new Error("rede caiu"), { code: "PEDIDO_SEM_RESPOSTA" }];
    for (const erro of erros) {
      expect(decidirSaidaDoCheckout(erro).acao).toBe("conferir_antes");
      expect(decidirSaidaDoCheckout(erro, { semConta: false }).acao).toBe(
        "conferir_antes",
      );
    }
  });

  it("P0001 COM texto do banco, mesmo desconhecido: o pedido NÃO nasceu, então não vira reenvio", () => {
    const r = decidirSaidaDoCheckout(
      { code: "P0001", message: "Recusa que ninguém escreveu ainda." },
      SEM_CONTA,
    );
    expect(r.acao).toBe("conferir_antes");
  });

  it("recusa conhecida mantém sua ação; falha de rede reenvia a compra congelada", () => {
    expect(
      decidirSaidaDoCheckout(
        { code: "P0001", message: "Cupom X inválido ou expirado." },
        SEM_CONTA,
      ).acao,
    ).toBe("remover_cupom");
    expect(
      decidirSaidaDoCheckout(
        { code: "", message: "TypeError: Failed to fetch" },
        SEM_CONTA,
      ).acao,
    ).toBe("reenviar_mesma_compra");
  });
});
