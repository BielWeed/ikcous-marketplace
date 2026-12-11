// @vitest-environment jsdom
//
// Financeiro — saldo por dia no Extrato e erro na lista de contas:
//  1) dias FUTUROS (previstos) nunca mostram saldo do dia (`saldoAoFim: null`
//     e sem "Saldo" nem "Saldo —" na tela);
//  2) quando a lista de contas falhou ou ficou velha (`contas.erro`), o Extrato
//     esconde o saldo por dia e avisa, sem mentir sobre o período;
//  3) na AbaVisao, `contas.erro` também aparece com botão para tentar de novo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcFalso } = vi.hoisted(() => ({ rpcFalso: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcFalso } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/admin/financeiro/FluxoDeCaixaGrafico", () => ({
  FluxoDeCaixaGrafico: () => null,
}));

import { AbaExtrato } from "@/components/admin/financeiro/AbaExtrato";
import { agruparExtratoPorDia, formatarDiaPorExtenso } from "@/lib/financeiro";
import {
  CONTA_BANCARIA,
  type ContaFinanceira,
  type DataIso,
  type LinhaDoExtrato,
} from "@/types/financeiro";
import { AdminFinanceiroView } from "@/views/admin/AdminFinanceiroView";
import { escolherNaLista } from "./helpers/lista-de-escolha";

const HOJE = "2026-10-23" as const;

function linhaPura(
  parcial: Partial<LinhaDoExtrato> & Pick<LinhaDoExtrato, "id" | "data">,
): LinhaDoExtrato {
  return {
    origem: "manual",
    tipo: "entrada",
    status: "realizado",
    valor: 0,
    contaId: CONTA_BANCARIA,
    contaNome: "Conta bancária",
    contaDestinoId: null,
    contaDestinoNome: null,
    categoriaId: null,
    categoriaNome: "Vendas",
    descricao: "Lançamento de prova",
    formaPagamento: null,
    pedidoId: null,
    vencimento: null,
    editavel: false,
    ...parcial,
  };
}

const CONTA_BANCO: ContaFinanceira = {
  id: CONTA_BANCARIA,
  nome: "Conta bancária",
  tipo: "banco",
  saldoInicial: 0,
  saldoInicialEm: "2026-10-22",
  ativa: true,
  ordem: 1,
  sistema: true,
  saldo: 500,
};

const CONTA_BANCO_RPC = {
  id: CONTA_BANCARIA,
  nome: "Conta bancária",
  tipo: "banco",
  saldo_inicial: 0,
  saldo_inicial_em: "2026-10-22",
  ativa: true,
  ordem: 1,
  sistema: true,
  saldo: 500,
};

const EXTRATO_RPC = [
  {
    id: "fut-1",
    origem: "manual",
    tipo: "saida",
    status: "previsto",
    valor: 200,
    data: "2026-10-30",
    vencimento: "2026-10-30",
    conta_id: CONTA_BANCARIA,
    conta_nome: "Conta bancária",
    categoria_nome: "Despesas",
    descricao: "Aluguel futuro",
    editavel: true,
  },
  {
    id: "hoje-1",
    origem: "venda_online",
    tipo: "entrada",
    status: "realizado",
    valor: 100,
    data: "2026-10-23",
    conta_id: CONTA_BANCARIA,
    conta_nome: "Conta bancária",
    categoria_nome: "Vendas",
    descricao: "Venda de hoje",
    editavel: false,
  },
  {
    id: "antes-1",
    origem: "venda_online",
    tipo: "entrada",
    status: "realizado",
    valor: 50,
    data: "2026-10-21",
    conta_id: CONTA_BANCARIA,
    conta_nome: "Conta bancária",
    categoria_nome: "Vendas",
    descricao: "Venda antiga",
    editavel: false,
  },
];

const RESUMO_RPC = {
  periodo: { inicio: "2026-10-01", fim: "2026-10-31" },
  saldo_total: 500,
  contas: [
    { id: CONTA_BANCARIA, nome: "Conta bancária", tipo: "banco", saldo: 500 },
  ],
  entradas: 100,
  saidas: 0,
  resultado: 100,
  a_receber: { total: 0, vencido: 0, proximos_7_dias: 0 },
  a_pagar: { total: 200, vencido: 0, proximos_7_dias: 0 },
  por_forma: [],
  por_canal: { online: 100, presencial: 0 },
  serie: [],
  caixa_aberto: null,
};

const normalizar = (texto: string | null | undefined) =>
  (texto ?? "").replace(/\s+/g, " ").trim();

async function esperar() {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("agruparExtratoPorDia — dias futuros não mostram saldo do dia", () => {
  it("dia posterior a hoje sai com saldoAoFim null; hoje e passado mantêm a reconstrução", () => {
    const grupos = agruparExtratoPorDia(
      [
        linhaPura({
          id: "futuro",
          data: "2026-10-30",
          tipo: "saida",
          status: "previsto",
          valor: 200,
        }),
        linhaPura({
          id: "hoje",
          data: "2026-10-23",
          tipo: "entrada",
          valor: 100,
        }),
        linhaPura({
          id: "passado",
          data: "2026-10-20",
          tipo: "saida",
          valor: 30,
        }),
        linhaPura({
          id: "antes-marco",
          data: "2026-10-05",
          tipo: "entrada",
          valor: 20,
        }),
      ],
      {
        contaFiltrada: CONTA_BANCARIA,
        saldoAtual: 500,
        marco: "2026-10-10",
        hoje: HOJE,
      },
    );

    const saldoDe = (dia: string) =>
      grupos.find((g) => g.dia === dia)?.saldoAoFim;
    expect(saldoDe("2026-10-30")).toBeNull();
    expect(saldoDe("2026-10-23")).toBe(500);
    expect(saldoDe("2026-10-20")).toBe(400);
    expect(saldoDe("2026-10-05")).toBeNull();
  });

  it("mesmo com lançamento realizado em data futura, o saldo ancorado em hoje não desloca", () => {
    const grupos = agruparExtratoPorDia(
      [
        linhaPura({
          id: "futuro-realizado",
          data: "2026-10-25",
          tipo: "entrada",
          status: "realizado",
          valor: 75,
        }),
        linhaPura({
          id: "hoje",
          data: "2026-10-23",
          tipo: "entrada",
          valor: 100,
        }),
      ],
      {
        contaFiltrada: CONTA_BANCARIA,
        saldoAtual: 500,
        hoje: HOJE,
      },
    );
    expect(grupos.find((g) => g.dia === "2026-10-25")?.saldoAoFim).toBeNull();
    expect(grupos.find((g) => g.dia === "2026-10-23")?.saldoAoFim).toBe(500);
  });
});

describe("Extrato e Visão — dia futuro sem saldo e aviso de contas.erro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-23T15:00:00Z"));
    rpcFalso.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
  });

  const cartaoDoDia = (dia: DataIso) =>
    hospedeiro.querySelector(
      `section[aria-label="${formatarDiaPorExtenso(dia)}"]`,
    );

  const botao = (rotulo: string) =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => normalizar(b.textContent) === rotulo,
    );

  it("no Extrato, dia futuro não mostra Saldo nem traço; hoje mostra o saldo e antes do marco mantém traço", async () => {
    rpcFalso.mockImplementation(async (nome: string) => {
      switch (nome) {
        case "fin_contas_listar":
          return { data: [CONTA_BANCO_RPC], error: null };
        case "fin_extrato":
          return { data: EXTRATO_RPC, error: null };
        case "fin_resumo":
          return { data: RESUMO_RPC, error: null };
        case "fin_caixa_atual":
          return { data: null, error: null };
        default:
          return { data: [], error: null };
      }
    });

    await act(async () => {
      raiz.render(<AdminFinanceiroView onNavigate={vi.fn()} active />);
    });
    await esperar();

    const abaExtrato = [
      ...hospedeiro.querySelectorAll<HTMLElement>('[role="tab"]'),
    ].find((t) => normalizar(t.textContent) === "Extrato");
    expect(abaExtrato).toBeDefined();
    await act(async () => {
      abaExtrato?.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await esperar();
    await act(async () => {
      escolherNaLista("fin-extrato-conta", CONTA_BANCARIA);
    });
    await esperar();

    const futuro = cartaoDoDia("2026-10-30");
    expect(futuro).not.toBeNull();
    expect(normalizar(futuro?.textContent)).toContain("Aluguel futuro");
    expect(normalizar(futuro?.textContent)).not.toContain("Saldo");
    expect(normalizar(futuro?.textContent)).not.toContain("—");

    const hoje = cartaoDoDia("2026-10-23");
    expect(normalizar(hoje?.textContent)).toContain("Saldo R$ 500,00");

    const antes = cartaoDoDia("2026-10-21");
    expect(normalizar(antes?.textContent)).toContain("Saldo —");
  });

  it("no Extrato, quando a lista de contas está velha (erroContas), esconde o saldo por dia e avisa com tentar de novo", async () => {
    rpcFalso.mockResolvedValue({ data: EXTRATO_RPC, error: null });
    const tentarContas = vi.fn();

    const montarExtrato = async (erroContas: string | null) => {
      await act(async () => {
        raiz.render(
          <AbaExtrato
            ativo
            intervalo={{ inicio: "2026-10-01", fim: "2026-10-31" }}
            hoje={HOJE}
            versao={0}
            contas={[CONTA_BANCO]}
            erroContas={erroContas}
            aoTentarContas={tentarContas}
            rotuloDoPeriodo="Outubro de 2026"
            abrirFolha={vi.fn()}
            aoNovoLancamento={vi.fn()}
          />,
        );
      });
      await esperar();
    };

    await montarExtrato(null);
    await act(async () => {
      escolherNaLista("fin-extrato-conta", CONTA_BANCARIA);
    });
    await esperar();
    expect(normalizar(cartaoDoDia("2026-10-23")?.textContent)).toContain(
      "Saldo R$ 500,00",
    );

    // Releitura das contas falhou: a lista em memória é velha e não pode gerar saldo por dia.
    await montarExtrato("Sem conexão com a internet.");
    expect(normalizar(cartaoDoDia("2026-10-23")?.textContent)).not.toContain(
      "Saldo",
    );
    expect(normalizar(hospedeiro.textContent)).not.toContain(
      "O saldo por dia aparece quando o período chega até hoje.",
    );

    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta).not.toBeNull();
    expect(normalizar(alerta?.textContent)).toContain("saldo por dia");
    expect(normalizar(alerta?.textContent)).toContain(
      "Sem conexão com a internet.",
    );

    const tentar = botao("Tentar de novo");
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });
    expect(tentarContas).toHaveBeenCalledTimes(1);
  });

  it("na AbaVisao, erro ao carregar contas aparece com botão de tentar de novo e limpa ao recuperar", async () => {
    let contasFalham = true;
    rpcFalso.mockImplementation(async (nome: string) => {
      switch (nome) {
        case "fin_contas_listar":
          if (contasFalham) {
            return { data: null, error: new Error("Failed to fetch") };
          }
          return { data: [CONTA_BANCO_RPC], error: null };
        case "fin_resumo":
          return { data: RESUMO_RPC, error: null };
        case "fin_caixa_atual":
          return { data: null, error: null };
        default:
          return { data: [], error: null };
      }
    });

    await act(async () => {
      raiz.render(<AdminFinanceiroView onNavigate={vi.fn()} active />);
    });
    await esperar();

    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta).not.toBeNull();
    expect(normalizar(alerta?.textContent)).toContain(
      "Não foi possível atualizar a lista de contas.",
    );

    const tentar = botao("Tentar de novo");
    expect(tentar).toBeDefined();
    contasFalham = false;
    await act(async () => {
      tentar?.click();
    });
    await esperar();

    expect(
      rpcFalso.mock.calls.filter(([nome]) => nome === "fin_contas_listar"),
    ).toHaveLength(2);
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
  });
});
