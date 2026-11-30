// O número do pedido (#A1B2C3) são os 6 últimos caracteres do id. Dois
// pedidos podem terminar igual: quem busca exatamente o número vê os dois e
// precisa saber disso antes de mexer em um deles. Decisão do sócio (30/11): o
// número NÃO muda; a busca avisa o gêmeo.
import { describe, expect, it } from "vitest";

import { avisoDeNumeroRepetido } from "@/lib/aviso-de-numero-repetido";

const pedido = (id: string) => ({ id });
const GEMEO_1 = pedido("11111111-1111-4111-8111-111111a1b2c3");
const GEMEO_2 = pedido("22222222-2222-4222-8222-222222a1b2c3");
const GEMEO_3 = pedido("33333333-3333-4333-8333-333333A1B2C3");
const OUTRO = pedido("44444444-4444-4444-8444-444444ffffff");

describe("avisoDeNumeroRepetido", () => {
  it("dois pedidos da página terminam com o número buscado: avisa com N=2", () => {
    expect(avisoDeNumeroRepetido("A1B2C3", [GEMEO_1, OUTRO, GEMEO_2])).toBe(
      "2 pedidos terminam com #A1B2C3 — confira o nome e a data antes de mexer.",
    );
  });

  it("conta todos os gêmeos (N=3), sem diferença de maiúsculas no id", () => {
    expect(
      avisoDeNumeroRepetido("a1b2c3", [GEMEO_1, GEMEO_2, GEMEO_3, OUTRO]),
    ).toBe(
      "3 pedidos terminam com #A1B2C3 — confira o nome e a data antes de mexer.",
    );
  });

  it("aceita o número como o app o mostra: com # e espaços", () => {
    expect(avisoDeNumeroRepetido("  # a1b2c3 ", [GEMEO_1, GEMEO_2])).toBe(
      "2 pedidos terminam com #A1B2C3 — confira o nome e a data antes de mexer.",
    );
  });

  it("um pedido só (ou nenhum) com o número: nada a avisar", () => {
    expect(avisoDeNumeroRepetido("A1B2C3", [GEMEO_1, OUTRO])).toBeNull();
    expect(avisoDeNumeroRepetido("A1B2C3", [OUTRO])).toBeNull();
    expect(avisoDeNumeroRepetido("A1B2C3", [])).toBeNull();
  });

  it("busca que não é exatamente um número de pedido não avisa, mesmo com gêmeos na página", () => {
    const pagina = [GEMEO_1, GEMEO_2];
    // Parte do número, número com sobra, nome, telefone, vazio.
    expect(avisoDeNumeroRepetido("A1B2C", pagina)).toBeNull();
    expect(avisoDeNumeroRepetido("A1B2C3D", pagina)).toBeNull();
    expect(avisoDeNumeroRepetido("1A1B2C3", pagina)).toBeNull();
    expect(avisoDeNumeroRepetido("Maria", pagina)).toBeNull();
    expect(avisoDeNumeroRepetido("A1B2G3", pagina)).toBeNull();
    expect(avisoDeNumeroRepetido("", pagina)).toBeNull();
    expect(avisoDeNumeroRepetido(undefined, pagina)).toBeNull();
  });
});
