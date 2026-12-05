// Dublê das contagens de cabeçalho do topo de Pedidos (`useNumerosDosPedidos`)
// para os testes que montam `AdminOrdersView` com `@/lib/supabase` mocado.
//
// Desde 02/12/2026 "Finalizados" e o aviso de pago-e-cancelado saem de
// contagens `head: true` em `marketplace_orders` (antes vinham de
// `deliveredTotal` e `paidOnCancelled` da RPC `get_admin_analytics_v2`). Um
// `from: vi.fn()` solto devolve `undefined`, e a contagem vira "não sei" (a
// tela avisa que não conferiu os alertas) — por isso estes testes entregam
// um builder que responde as contagens:
//
//   - `entregues`        = status = 'delivered'                 -> "Finalizados"
//   - `pagoECancelado`   = payment_status IN (3 formas de dinheiro recebido)
//                          AND status = 'cancelled'             -> aviso de alertas
//   - qualquer outra consulta: `outras` (0 por padrão).
//
// `undefined` num dos dois faz AQUELA contagem falhar (`error` preenchido).
import { vi } from "vitest";

const PAGAMENTOS_COM_DINHEIRO = "pago,pago_apos_expirar,recebido_na_entrega";

export const contagensDoTopo = {
  entregues: 0 as number | undefined,
  pagoECancelado: 0 as number | undefined,
  outras: 0,
  /** Cadeias de filtro de cada consulta feita, na ordem. */
  cadeias: [] as string[][],
};

export function zerarContagensDoTopo() {
  contagensDoTopo.entregues = 0;
  contagensDoTopo.pagoECancelado = 0;
  contagensDoTopo.outras = 0;
  contagensDoTopo.cadeias = [];
}

export const ehContagemDoPagoECancelado = (cadeia: string[]) =>
  cadeia.includes(`in:payment_status:${PAGAMENTOS_COM_DINHEIRO}`) &&
  cadeia.includes("eq:status:cancelled");

export const ehContagemDosEntregues = (cadeia: string[]) =>
  cadeia.length === 1 && cadeia[0] === "eq:status:delivered";

/** O que o `from("marketplace_orders")` mocado devolve. */
export function construtorDeContagens() {
  const cadeia: string[] = [];
  contagensDoTopo.cadeias.push(cadeia);
  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.in = vi.fn((coluna: string, valores: readonly string[]) => {
    cadeia.push(`in:${coluna}:${valores.join(",")}`);
    return builder;
  });
  builder.eq = vi.fn((coluna: string, valor: string) => {
    cadeia.push(`eq:${coluna}:${valor}`);
    return builder;
  });
  builder.or = vi.fn((filtro: string) => {
    cadeia.push(`or:${filtro}`);
    return builder;
  });
  // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase — mesmo padrão de pedidos-numeros-do-topo.
  builder.then = (resolve: unknown, reject?: unknown) => {
    const valor = ehContagemDoPagoECancelado(cadeia)
      ? contagensDoTopo.pagoECancelado
      : ehContagemDosEntregues(cadeia)
        ? contagensDoTopo.entregues
        : contagensDoTopo.outras;
    return Promise.resolve(
      valor === undefined
        ? { count: null, error: { message: "caiu" } }
        : { count: valor, error: null },
    ).then(resolve as never, reject as never);
  };
  return builder;
}
