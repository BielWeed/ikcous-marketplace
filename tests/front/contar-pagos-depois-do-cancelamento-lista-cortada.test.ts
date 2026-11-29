// LOTE-772 (mutante vivo do trem-256): a bolinha do sino conta "pelo menos 1"
// quando a leitura dos pagos depois do cancelamento corta no teto
// (`TETO_DE_PAGOS_DEPOIS`). As 100 linhas lidas podem estar todas devolvidas,
// mas as outras 50 nunca foram conferidas: dizer 0 apagaria o sino com
// dinheiro talvez parado. Trocar `Math.max(pedemAcao, 1)` por `pedemAcao` não
// derrubava teste nenhum.
import { afterEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  contagem: 0,
  linhas: [] as Array<Record<string, unknown>>,
}));

// Dublê do query builder: a contagem `head` devolve só o número; a leitura
// da lista devolve as linhas e o mesmo número.
function criarBuilder() {
  let soContagem = false;
  const builder: any = {};
  builder.select = vi.fn((_colunas: string, opcoes?: { head?: boolean }) => {
    soContagem = opcoes?.head === true;
    return builder;
  });
  for (const nome of ["eq", "order", "limit"]) {
    // eslint-disable-next-line security/detect-object-injection -- chave de uma lista fixa de métodos do dublê
    builder[nome] = vi.fn(() => builder);
  }
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve(
      soContagem
        ? { count: estado.contagem, error: null }
        : { data: estado.linhas, count: estado.contagem, error: null },
    ).then(resolve, reject);
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((tabela: string) => {
      if (tabela !== "marketplace_orders") {
        throw new Error(`o dublê não esperava ler ${tabela}`);
      }
      return criarBuilder();
    }),
    rpc: vi.fn(() => {
      throw new Error("o dublê não esperava RPC: nada a conferir no ledger");
    }),
  },
}));

import {
  TETO_DE_PAGOS_DEPOIS,
  contarPagosDepoisDoCancelamento,
} from "@/lib/pagos-depois-do-cancelamento";

/** Pedido pago depois de cancelado e JÁ devolvido por inteiro. */
const jaDevolvido = (i: number) => ({
  id: `pedido-${i}`,
  customer_name: "Cliente Fictícia",
  total: 100,
  valor_estornado: 100,
  paid_at: "2026-11-28T15:00:00.000Z",
  updated_at: "2026-11-28T15:00:01.000Z",
  status: "cancelled",
  payment_status: "pago_apos_expirar",
});

afterEach(() => {
  estado.contagem = 0;
  estado.linhas = [];
});

describe("contarPagosDepoisDoCancelamento — lista cortada no teto", () => {
  it("150 no banco, as 100 lidas já devolvidas: conta 1, nunca 0", async () => {
    estado.contagem = 150;
    estado.linhas = Array.from({ length: TETO_DE_PAGOS_DEPOIS }, (_, i) =>
      jaDevolvido(i),
    );
    await expect(contarPagosDepoisDoCancelamento()).resolves.toBe(1);
  });

  it("controle: exatamente 100 no banco, todas lidas e já devolvidas: conta 0", async () => {
    estado.contagem = TETO_DE_PAGOS_DEPOIS;
    estado.linhas = Array.from({ length: TETO_DE_PAGOS_DEPOIS }, (_, i) =>
      jaDevolvido(i),
    );
    await expect(contarPagosDepoisDoCancelamento()).resolves.toBe(0);
  });
});
