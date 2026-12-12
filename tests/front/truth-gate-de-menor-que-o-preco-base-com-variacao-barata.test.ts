// Truth Gate (`src/utils/truth_gate.ts`): promoção só numa variação ("De" menor
// ou igual ao preço base, mas maior que o menor preço entre as opções ativas).
// A trava de gravação usa a mesma conta sem olhar estoque (`precosPossiveis`
// com `apenasComEstoque = false`), para que uma variação barata esgotada não
// trave edição/pausa e o comportamento sem variações siga idêntico ao de antes.
import { TruthGate } from "@/utils/truth_gate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  // O gate loga cada recibo e cada aborto; sem isto a saída vira ruído.
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Códigos de violação (sem o prefixo "Axiom violation: "), ou [] se passou. */
function violacoes(
  payload: Record<string, unknown>,
  contexto?: { mode?: "create" | "patch" },
): string[] {
  try {
    TruthGate.verifyProductAxiom(payload, { mode: contexto?.mode });
    return [];
  } catch (e) {
    return String((e as Error).message)
      .replace(/^Validação de \w+ Falhou: /, "")
      .split(", ")
      .map((v) => v.replace("Axiom violation: ", ""));
  }
}

const variacao = (
  value: string,
  priceOverride: number | null,
  opcoes?: { active?: boolean; stockIncrement?: number },
) => ({
  id: `v-${value.toLowerCase()}`,
  productId: "p-1",
  name: "Tamanho",
  value,
  priceOverride,
  stockIncrement: opcoes?.stockIncrement ?? 5,
  active: opcoes?.active ?? true,
});

describe('TruthGate: "De" menor que o preço base quando existe variação mais barata', () => {
  const gradeComMiniBarata = [variacao("Mini", 70), variacao("G", 100)];

  it('aceita "De" 90 (e 70,01) com base 100 quando Mini ativa custa 70', () => {
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: gradeComMiniBarata,
      }),
    ).toEqual([]);
    expect(
      violacoes({
        price: 100,
        originalPrice: 70.01,
        variants: gradeComMiniBarata,
      }),
    ).toEqual([]);
  });

  it('aceita também na criação (`mode: "create"`) com grade e "De" 90', () => {
    expect(
      violacoes(
        {
          name: "Camiseta",
          stock: 10,
          price: 100,
          originalPrice: 90,
          variants: gradeComMiniBarata,
        },
        { mode: "create" },
      ),
    ).toEqual([]);
  });

  it('recusa "De" 70 (igual) e "De" 60 (menor) que a variação Mini de 70', () => {
    expect(
      violacoes({
        price: 100,
        originalPrice: 70,
        variants: gradeComMiniBarata,
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
    expect(
      violacoes({
        price: 100,
        originalPrice: 60,
        variants: gradeComMiniBarata,
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
  });

  it('produto SEM variações (ausente ou []) com "De" 90 e base 100 continua recusando', () => {
    expect(violacoes({ price: 100, originalPrice: 90 })).toEqual([
      "original_price_must_be_greater_than_promo_price",
    ]);
    expect(violacoes({ price: 100, originalPrice: 90, variants: [] })).toEqual([
      "original_price_must_be_greater_than_promo_price",
    ]);
  });

  it('Mini ativa com ESTOQUE 0 e "De" 90 continua passando (não olha estoque)', () => {
    const gradeComMiniEsgotada = [
      variacao("Mini", 70, { stockIncrement: 0, active: true }),
      variacao("G", 100, { stockIncrement: 5, active: true }),
    ];
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: gradeComMiniEsgotada,
      }),
    ).toEqual([]);
  });

  it('variação INATIVA mais barata não conta: "De" 90 com base 100 recusa', () => {
    const gradeComMiniInativa = [
      variacao("Mini", 70, { active: false }),
      variacao("G", 100, { active: true }),
    ];
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: gradeComMiniInativa,
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: [variacao("Mini", 70, { active: false })],
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
  });

  it("variação ativa sem preço próprio herda o base; variação com override 0 reduz o piso para 0", () => {
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: [variacao("Normal", null)],
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: [variacao("Brinde", 0), variacao("G", 100)],
      }),
    ).toEqual([]);
    expect(
      violacoes({
        price: 100,
        originalPrice: 0,
        variants: [variacao("Brinde", 0), variacao("G", 100)],
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
  });

  it("entrada estragada na grade (null) não derruba o gate: vale a conta das outras opções", () => {
    // Fila offline velha ou cofre corrompido podem trazer `null` no meio da grade.
    // O gate nunca pode lançar TypeError: ele responde com a regra de sempre
    // (`violacoes` devolveria a mensagem do TypeError no lugar do código).
    // Sem opção mais barata ativa, o "De" 90 segue recusado.
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: [null, variacao("G", 100)],
      }),
    ).toEqual(["original_price_must_be_greater_than_promo_price"]);
    // Com a Mini ativa de 70 ao lado do null, o "De" 90 passa como na loja.
    expect(
      violacoes({
        price: 100,
        originalPrice: 90,
        variants: [null, variacao("Mini", 70), variacao("G", 100)],
      }),
    ).toEqual([]);
  });
});
