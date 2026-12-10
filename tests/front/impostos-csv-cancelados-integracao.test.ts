// Integração de `lerLinhasParaOContador` + `montarCsvDoContador` com dublê do
// Supabase aplicando os filtros reais (eq/neq/in/gt/not/gte/lte/order/range).
//
// Prova:
//  1. Pedido pago e cancelado sem estorno concluído sai no CSV na data do
//     cancelamento, fechando a receita com a tela de Impostos / DRE;
//  2. Estorno do mesmo pedido concluído no mês seguinte NÃO desconta de novo
//     (mês seguinte só com esse estorno devolve null);
//  3. Devolução manual parcial em mês anterior ao cancelamento: a leitura
//     consulta `devolucoes` SEM tocar colunas sem SELECT de coluna
//     (`saida_registrada_em`, `origem_saida`, `observacao_inspecao`) e busca a
//     janela anterior em `fin_extrato` (SECURITY DEFINER), respeitando a data
//     efetiva de `fin__movimentos` e abatendo só o restante na data do
//     cancelamento;
//  4. Falha ou página incompleta na leitura dos pedidos cancelados rejeita
//     (nunca devolve arquivo parcial).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Linha = Record<string, unknown>;

const valorDe = (linha: Linha, coluna: string): unknown =>
  Object.entries(linha).find(([nome]) => nome === coluna)?.[1];

interface TabelaFalsa {
  linhas: Linha[];
  erro?: unknown;
  countForcado?: number;
}

const CONTA = "conta-admin-fixture";

const { tabelas, chamadas, rpc, getSession } = vi.hoisted(() => ({
  tabelas: new Map<string, TabelaFalsa>(),
  chamadas: [] as Array<{ tabela: string; metodo: string; args: unknown[] }>,
  rpc: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("@/lib/supabase", () => {
  const from = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    const ordens: Array<{ coluna: string; cresc: boolean }> = [];
    let colunas: string[] | null = null;
    let limite = 1000;
    let deslocamento = 0;
    let contagemExata = false;
    const registrar = (metodo: string, args: unknown[]) =>
      chamadas.push({ tabela, metodo, args });

    const executar = async () => {
      const t = tabelas.get(tabela) ?? { linhas: [] };
      if (t.erro) return { data: null, count: null, error: t.erro };
      let linhas = t.linhas.filter((l) => filtros.every((f) => f(l)));
      for (const { coluna, cresc } of [...ordens].reverse()) {
        linhas = [...linhas].sort((a, b) => {
          const x = String(valorDe(a, coluna));
          const y = String(valorDe(b, coluna));
          return (x < y ? -1 : x > y ? 1 : 0) * (cresc ? 1 : -1);
        });
      }
      const total = t.countForcado ?? linhas.length;
      linhas = linhas.slice(deslocamento, deslocamento + limite);
      const projetadas = colunas
        ? linhas.map((l) =>
            Object.fromEntries(colunas?.map((c) => [c, valorDe(l, c)]) ?? []),
          )
        : linhas;
      return {
        data: projetadas,
        count: contagemExata ? total : null,
        error: null,
      };
    };

    const construtor = {
      select(cols: string, opcoes?: { count?: "exact" }) {
        registrar("select", [cols, opcoes]);
        contagemExata = opcoes?.count === "exact";
        colunas =
          cols.trim() === "*" ? null : cols.split(",").map((c) => c.trim());
        return construtor;
      },
      eq(coluna: string, valor: unknown) {
        registrar("eq", [coluna, valor]);
        filtros.push((l) => valorDe(l, coluna) === valor);
        return construtor;
      },
      neq(coluna: string, valor: unknown) {
        registrar("neq", [coluna, valor]);
        filtros.push((l) => valorDe(l, coluna) !== valor);
        return construtor;
      },
      in(coluna: string, valores: readonly unknown[]) {
        registrar("in", [coluna, valores]);
        filtros.push((l) => valores.includes(valorDe(l, coluna)));
        return construtor;
      },
      gt(coluna: string, valor: number) {
        registrar("gt", [coluna, valor]);
        filtros.push((l) => Number(valorDe(l, coluna)) > valor);
        return construtor;
      },
      not(coluna: string, operador: string, valor: unknown) {
        registrar("not", [coluna, operador, valor]);
        if (operador === "is" && valor === null) {
          filtros.push(
            (l) =>
              valorDe(l, coluna) !== null && valorDe(l, coluna) !== undefined,
          );
        }
        return construtor;
      },
      gte(coluna: string, valor: string) {
        registrar("gte", [coluna, valor]);
        filtros.push((l) => String(valorDe(l, coluna)) >= valor);
        return construtor;
      },
      lte(coluna: string, valor: string) {
        registrar("lte", [coluna, valor]);
        filtros.push((l) => String(valorDe(l, coluna)) <= valor);
        return construtor;
      },
      order(coluna: string, opcoes?: { ascending?: boolean }) {
        registrar("order", [coluna, opcoes]);
        ordens.push({ coluna, cresc: opcoes?.ascending !== false });
        return construtor;
      },
      range(de: number, ate: number) {
        registrar("range", [de, ate]);
        deslocamento = de;
        limite = Math.min(ate - de + 1, 1000);
        return construtor;
      },
      // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase
      then(
        resolver: (v: unknown) => unknown,
        rejeitar?: (e: unknown) => unknown,
      ) {
        return executar().then(resolver, rejeitar);
      },
    };
    return construtor;
  };
  return {
    supabase: {
      from: vi.fn(from),
      rpc,
      auth: { getSession },
    },
  };
});

import { lerLinhasParaOContador } from "@/hooks/useImpostos";
import { montarCsvDoContador } from "@/lib/fiscal/csv-do-contador";

const AGORA = new Date(2026, 10, 5, 10, 0);

const linhasDoCsv = (texto: string): string[] =>
  texto.replace(/^\uFEFF/, "").split("\r\n");

beforeEach(() => {
  tabelas.clear();
  chamadas.length = 0;
  rpc.mockReset();
  getSession.mockReset();
  getSession.mockResolvedValue({
    data: { session: { user: { id: CONTA } } },
    error: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("lerLinhasParaOContador + montarCsvDoContador — integração de cancelamentos", () => {
  it("inclui pedido pago e cancelado sem estorno na data do cancelamento e não duplica quando o estorno sai no mês seguinte", async () => {
    const pedidoId = "00000000-0000-4000-8000-000000a1b2c3";
    tabelas.set("marketplace_orders", {
      linhas: [
        {
          id: pedidoId,
          status: "cancelled",
          total: 150,
          payment_status: "pago",
          pagamento_recebido_em: null,
          paid_at: "2026-10-05T15:00:00Z",
          cancelled_after_shipping: false,
          returned_to_seller_at: null,
          created_at: "2026-10-05T14:55:00Z",
          customer_name: "Maria Silva",
          canal: "online",
          estorno_manual_registrado_em: null,
          updated_at: "2026-10-10T15:00:00Z",
        },
      ],
    });
    tabelas.set("marketplace_order_history", {
      linhas: [
        {
          id: "h-1",
          order_id: pedidoId,
          old_status: "processing",
          new_status: "cancelled",
          created_at: "2026-10-10T18:00:00Z",
        },
      ],
    });

    rpc.mockImplementation(
      async (nome: string, args: { p_inicio: string; p_fim: string }) => {
        if (nome !== "fin_extrato") {
          return { data: null, error: { code: "PGRST202" } };
        }
        if (args.p_inicio === "2026-10-01") {
          return {
            data: [
              {
                id: "v-1",
                origem: "venda_online",
                tipo: "entrada",
                status: "realizado",
                valor: 150,
                data: "2026-10-05",
                descricao: "Pedido #A1B2C3 · Maria Silva",
                pedido_id: pedidoId,
              },
            ],
            error: null,
          };
        }
        // Em novembro o estorno finalmente conclui.
        return {
          data: [
            {
              id: "e-1",
              origem: "estorno",
              tipo: "saida",
              status: "realizado",
              valor: 150,
              data: "2026-11-04",
              descricao: "Estorno do pedido #A1B2C3",
              pedido_id: pedidoId,
            },
          ],
          error: null,
        };
      },
    );

    const linhasOutubro = await lerLinhasParaOContador(
      { modo: "mensal", referencia: "2026-10" },
      CONTA,
    );
    const csvOutubro = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      ...linhasOutubro,
      agora: AGORA,
    });
    expect(csvOutubro).not.toBeNull();
    expect(linhasDoCsv(csvOutubro?.texto ?? "")).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Receita do dia;05/10/2026;;;150,00;",
      "Pedido cancelado;10/10/2026;;;150,00;Pedido #A1B2C3 · Maria Silva",
    ]);
    // Pedido criado/pago dentro de outubro: nenhuma consulta extra a `fin_extrato`.
    expect(rpc).toHaveBeenCalledTimes(1);

    // No mês seguinte (novembro), o estorno desse mesmo pedido é suprimido.
    const linhasNovembro = await lerLinhasParaOContador(
      { modo: "mensal", referencia: "2026-11" },
      CONTA,
    );
    const csvNovembro = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-11",
      ...linhasNovembro,
      agora: AGORA,
    });
    expect(csvNovembro).toBeNull();
  });

  it("abate devolução parcial do mês anterior usando `fin_extrato` sem selecionar colunas restritas de `devolucoes`", async () => {
    const pedidoId = "00000000-0000-4000-8000-000000d4e5f6";
    tabelas.set("marketplace_orders", {
      linhas: [
        {
          id: pedidoId,
          status: "cancelled",
          total: 100,
          payment_status: "pago",
          pagamento_recebido_em: null,
          paid_at: "2026-09-20T15:00:00Z",
          cancelled_after_shipping: false,
          returned_to_seller_at: null,
          created_at: "2026-09-20T14:50:00Z",
          customer_name: "Carlos Costa",
          canal: "online",
          estorno_manual_registrado_em: null,
          updated_at: "2026-10-05T15:00:00Z",
        },
      ],
    });
    tabelas.set("marketplace_order_history", {
      linhas: [
        {
          id: "h-2",
          order_id: pedidoId,
          old_status: "delivered",
          new_status: "cancelled",
          created_at: "2026-10-05T15:00:00Z",
        },
      ],
    });
    tabelas.set("devolucoes", {
      linhas: [
        {
          id: "dev-1",
          order_id: pedidoId,
          status: "concluida",
          reembolso_manual: true,
          valor_reembolso: 40,
          // Mesmo que concluida_em esteja em outubro, `fin_extrato` (SECURITY DEFINER)
          // enxerga `saida_registrada_em` em 28/09 e devolve o movimento na janela de setembro.
          concluida_em: "2026-10-02T15:00:00Z",
        },
      ],
    });

    rpc.mockImplementation(
      async (nome: string, args: { p_inicio: string; p_fim: string }) => {
        if (nome !== "fin_extrato") {
          return { data: null, error: { code: "PGRST202" } };
        }
        if (args.p_inicio === "2026-10-01" && args.p_fim === "2026-10-31") {
          return { data: [], error: null };
        }
        // Janela anterior: 2026-09-20 até 2026-09-30.
        if (args.p_inicio === "2026-09-20" && args.p_fim === "2026-09-30") {
          return {
            data: [
              {
                id: "devolucao:dev-1",
                origem: "devolucao",
                tipo: "saida",
                status: "realizado",
                valor: 40,
                data: "2026-09-28",
                descricao: "Reembolso da devolução DEV-1",
                pedido_id: pedidoId,
              },
            ],
            error: null,
          };
        }
        return { data: [], error: null };
      },
    );

    const linhas = await lerLinhasParaOContador(
      { modo: "mensal", referencia: "2026-10" },
      CONTA,
    );
    const csv = montarCsvDoContador({
      modo: "mensal",
      referencia: "2026-10",
      ...linhas,
      agora: AGORA,
    });

    expect(csv).not.toBeNull();
    // 100 do pedido - 40 devolvidos em setembro = 60,00 no dia do cancelamento.
    expect(linhasDoCsv(csv?.texto ?? "")).toEqual([
      "Tipo;Data;Competência;Vencimento;Valor (R$);Descrição",
      "Pedido cancelado;05/10/2026;;;60,00;Pedido #D4E5F6 · Carlos Costa",
    ]);

    // Prova que `devolucoes` nunca seleciona colunas sem GRANT SELECT para authenticated.
    const selectsDeDevolucoes = chamadas
      .filter((c) => c.tabela === "devolucoes" && c.metodo === "select")
      .map((c) => String(c.args[0]));
    expect(selectsDeDevolucoes.length).toBeGreaterThan(0);
    for (const cols of selectsDeDevolucoes) {
      expect(cols).not.toContain("saida_registrada_em");
      expect(cols).not.toContain("origem_saida");
      expect(cols).not.toContain("observacao_inspecao");
    }
  });

  it("rejeita sem devolver parcial se a leitura dos pedidos cancelados falhar ou vier incompleta", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    tabelas.set("marketplace_orders", {
      linhas: [],
      erro: { code: "XX000", message: "erro interno" },
    });

    await expect(
      lerLinhasParaOContador({ modo: "mensal", referencia: "2026-10" }, CONTA),
    ).rejects.toThrow();

    // Página com contagem divergente (leitura incompleta) também rejeita.
    tabelas.set("marketplace_orders", {
      linhas: [],
      countForcado: 2,
    });
    await expect(
      lerLinhasParaOContador({ modo: "mensal", referencia: "2026-10" }, CONTA),
    ).rejects.toThrow(/pedidos cancelados/i);
  });
});
