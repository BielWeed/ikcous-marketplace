// @vitest-environment jsdom
//
// Lote E (Escala 300): pool de concorrência limitada (CONCORRENCIA_RPC_DUVIDA = 5)
// e cancelamento cooperativo (`deveContinuar`) em `useEstornosEmCursoDosPedidos`
// e `lerEstornosDosPedidos`.
// Dados 100% fictícios.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface LinhaDoLedger {
  id: string;
  order_id: string;
  amount: number;
  status: string;
  solicitado_por: string | null;
  tentativas: number | null;
}

interface RespostaOrderRefunds {
  data: LinhaDoLedger[] | null;
  error: { message: string } | null;
}

interface RespostaRpc {
  data: unknown;
  error: { message: string } | null;
}

interface ControleDePromessa<T> {
  promessa: Promise<T>;
  resolver: (valor: T) => void;
  rejeitar: (erro: unknown) => void;
}

function criarAdiada<T>(): ControleDePromessa<T> {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

const duble = vi.hoisted(() => ({
  responderOrderRefunds: null as
    | ((loteIds: string[]) => Promise<RespostaOrderRefunds>)
    | null,
  responderRpc: null as
    | ((nome: string, args: { p_order_id?: string }) => Promise<RespostaRpc>)
    | null,
  chamadasOrderRefunds: 0,
  chamadasRpc: 0,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela !== "order_refunds") {
        throw new Error(`tabela inesperada: ${tabela}`);
      }
      let loteIds: string[] = [];
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.in = (coluna: string, valores: string[]) => {
        if (coluna === "order_id") loteIds = valores;
        return builder;
      };
      // biome-ignore lint/suspicious/noThenProperty: dublê do query builder thenable do Supabase.
      builder.then = (resolve: unknown, reject?: unknown) => {
        duble.chamadasOrderRefunds += 1;
        const promessa = duble.responderOrderRefunds
          ? duble.responderOrderRefunds(loteIds)
          : Promise.resolve({ data: [], error: null });
        return promessa.then(resolve as never, reject as never);
      };
      return builder;
    },
    rpc: (nome: string, args: { p_order_id?: string }) => {
      duble.chamadasRpc += 1;
      if (duble.responderRpc) {
        return duble.responderRpc(nome, args);
      }
      return Promise.resolve({ data: null, error: { message: "sem dublê" } });
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import {
  type EstornoEmCurso,
  lerEstornosDosPedidos,
  useEstornosEmCursoDosPedidos,
} from "@/hooks/useEstornosEmCursoDosPedidos";

function saldoLimpo(linha: LinhaDoLedger, extra: Record<string, unknown> = {}) {
  return {
    total: 100,
    valor_estornado: 0,
    em_voo: 0,
    em_duvida: 0,
    manual: 0,
    disponivel: 60,
    reservado_por_fora: 0,
    linhas: [
      {
        id: linha.id,
        status: linha.status,
        amount: linha.amount,
        pode_ter_saido: false,
        por_fora_liberado_em: null,
        por_fora_apos_espera_liberado: false,
        substituida_por_manual: false,
        eh_pix: true,
        ...extra,
      },
    ],
  };
}

function criarPedidos(quantidade: number) {
  return Array.from({ length: quantidade }, (_, i) => ({
    id: `ped-${String(i + 1).padStart(2, "0")}`,
    valorEstornado: 0,
  }));
}

function criarLinhasParadas(
  pedidos: readonly { id: string }[],
): LinhaDoLedger[] {
  return pedidos.map((pedido, i) => ({
    id: `ref-${pedido.id}`,
    order_id: pedido.id,
    amount: 40,
    status: i % 2 === 0 ? "falhou" : "concluido",
    solicitado_por: "admin",
    tentativas: 1,
  }));
}

async function drenarMicrotarefas(rodadas = 6) {
  for (let i = 0; i < rodadas; i++) {
    await Promise.resolve();
  }
}

type RetornoHook = ReturnType<typeof useEstornosEmCursoDosPedidos>;

let raiz: Root | null = null;
let hospedeiro: HTMLDivElement | null = null;

function montarSonda(
  pedidosIniciais: ReadonlyArray<{ id: string; valorEstornado?: number }>,
) {
  let ultimo: RetornoHook | null = null;
  let renders = 0;

  function Sonda({
    pedidos,
  }: Readonly<{
    pedidos: ReadonlyArray<{ id: string; valorEstornado?: number }>;
  }>) {
    const valor = useEstornosEmCursoDosPedidos(pedidos);
    useEffect(() => {
      ultimo = valor;
      renders += 1;
    });
    return null;
  }

  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);

  const renderizar = async (
    pedidos: ReadonlyArray<{ id: string; valorEstornado?: number }>,
  ) => {
    await act(async () => {
      raiz?.render(<Sonda pedidos={pedidos} />);
    });
  };

  return {
    montar: () => renderizar(pedidosIniciais),
    renderizar,
    ultimo: () => ultimo!,
    situacao: (id: string): EstornoEmCurso | undefined =>
      ultimo?.porPedido.get(id),
    renders: () => renders,
    desmontar: async () => {
      if (!raiz) return;
      const atual = raiz;
      raiz = null;
      await act(async () => {
        atual.unmount();
      });
    },
  };
}

beforeEach(() => {
  duble.responderOrderRefunds = null;
  duble.responderRpc = null;
  duble.chamadasOrderRefunds = 0;
  duble.chamadasRpc = 0;
});

afterEach(async () => {
  if (raiz) {
    const atual = raiz;
    raiz = null;
    await act(async () => {
      atual.unmount();
    });
  }
  hospedeiro?.remove();
  hospedeiro = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useEstornosEmCursoDosPedidos — pool de concorrência limitada e cancelamento cooperativo", () => {
  it("20 pedidos em dúvida executam com concorrência máxima exatamente <= 5 e preservam resultados + fail-closed", async () => {
    const pedidos = criarPedidos(20);
    const linhas = criarLinhasParadas(pedidos);
    const linhaPorPedido = new Map(linhas.map((l) => [l.order_id, l]));

    duble.responderOrderRefunds = async () => ({ data: linhas, error: null });

    let emVoo = 0;
    let maxEmVoo = 0;
    const filaPendentes: Array<{
      orderId: string;
      controle: ControleDePromessa<RespostaRpc>;
    }> = [];

    duble.responderRpc = (nome, args) => {
      expect(nome).toBe("pedido_reembolsos_e_saldo");
      const orderId = args.p_order_id ?? "";
      emVoo += 1;
      maxEmVoo = Math.max(maxEmVoo, emVoo);
      const controle = criarAdiada<RespostaRpc>();
      filaPendentes.push({ orderId, controle });
      return controle.promessa.finally(() => {
        emVoo -= 1;
      });
    };

    const sonda = montarSonda(pedidos);
    await sonda.montar();
    await act(async () => {
      await drenarMicrotarefas();
    });

    // 1ª onda: exatamente 5 em voo (nunca 20 de uma vez).
    expect(duble.chamadasRpc).toBe(5);
    expect(emVoo).toBe(5);
    expect(maxEmVoo).toBe(5);

    // Drena onda por onda misturando:
    // - ped-03: em_duvida > 0 -> emDuvida: true
    // - ped-07: por_fora_liberado_em !== null -> emDuvida: true
    // - ped-11: exceção na RPC -> fail-closed emDuvida: true
    // - ped-15: error do Supabase -> fail-closed emDuvida: true
    // - demais: limpos -> emDuvida: false
    while (filaPendentes.length > 0) {
      const onda = filaPendentes.splice(0, filaPendentes.length);
      await act(async () => {
        for (const item of onda) {
          const linha = linhaPorPedido.get(item.orderId)!;
          if (item.orderId === "ped-11") {
            item.controle.rejeitar(new Error("falha de rede na RPC"));
          } else if (item.orderId === "ped-15") {
            item.controle.resolver({
              data: null,
              error: { message: "503 indisponível" },
            });
          } else if (item.orderId === "ped-03") {
            item.controle.resolver({
              data: {
                ...saldoLimpo(linha, { pode_ter_saido: true }),
                em_duvida: 40,
              },
              error: null,
            });
          } else if (item.orderId === "ped-07") {
            item.controle.resolver({
              data: saldoLimpo(linha, {
                por_fora_liberado_em: "2026-11-20T12:00:00.000Z",
              }),
              error: null,
            });
          } else {
            item.controle.resolver({
              data: saldoLimpo(linha),
              error: null,
            });
          }
        }
        await drenarMicrotarefas();
      });
      expect(maxEmVoo).toBeLessThanOrEqual(5);
    }

    expect(duble.chamadasRpc).toBe(20);
    expect(maxEmVoo).toBe(5);
    expect(emVoo).toBe(0);

    const emDuvidaEsperados = new Set(["ped-03", "ped-07", "ped-11", "ped-15"]);
    for (const pedido of pedidos) {
      const s = sonda.situacao(pedido.id);
      const linha = linhaPorPedido.get(pedido.id)!;
      expect(s).toEqual({
        tipo: "conferido",
        emCurso: 0,
        pedidoPeloApp: 0,
        sistema: 0,
        semConfirmacao: 0,
        concluido: linha.status === "concluido" ? 40 : 0,
        emDuvida: emDuvidaEsperados.has(pedido.id),
      });
    }
  });

  it("desmontar no meio da 1ª onda impede disparar as ondas seguintes e não atualiza estado pós-unmount", async () => {
    const pedidos = criarPedidos(20);
    const linhas = criarLinhasParadas(pedidos);
    const linhaPorPedido = new Map(linhas.map((l) => [l.order_id, l]));
    const erroConsole = vi.spyOn(console, "error").mockImplementation(() => {});

    duble.responderOrderRefunds = async () => ({ data: linhas, error: null });

    const pendentes: Array<{
      orderId: string;
      controle: ControleDePromessa<RespostaRpc>;
    }> = [];
    duble.responderRpc = (_nome, args) => {
      const controle = criarAdiada<RespostaRpc>();
      pendentes.push({ orderId: args.p_order_id ?? "", controle });
      return controle.promessa;
    };

    const sonda = montarSonda(pedidos);
    await sonda.montar();
    await act(async () => {
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(pendentes).toHaveLength(5);

    const rendersAntesDoDesmonte = sonda.renders();
    await sonda.desmontar();

    // Resolve a 1ª onda já desmontado: pool deve parar e nunca abrir a 2ª onda.
    await act(async () => {
      for (const item of pendentes) {
        item.controle.resolver({
          data: saldoLimpo(linhaPorPedido.get(item.orderId)!),
          error: null,
        });
      }
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(duble.chamadasRpc).toBeLessThan(20);
    expect(sonda.renders()).toBe(rendersAntesDoDesmonte);
    expect(erroConsole).not.toHaveBeenCalled();
  });

  it("disparar novo voo (recarregar) no meio da 1ª onda cancela ondas seguintes do voo antigo", async () => {
    const pedidos = criarPedidos(20);
    const linhasVoo1 = criarLinhasParadas(pedidos);
    const linhaPorPedido = new Map(linhasVoo1.map((l) => [l.order_id, l]));

    let numeroDoVoo = 0;
    duble.responderOrderRefunds = async () => {
      numeroDoVoo += 1;
      if (numeroDoVoo === 1) {
        return { data: linhasVoo1, error: null };
      }
      // Voo 2: só `solicitado` (sem RPC de dúvida) com R$ 25 em ped-01.
      return {
        data: [
          {
            id: "ref-novo-01",
            order_id: "ped-01",
            amount: 25,
            status: "solicitado",
            solicitado_por: "admin",
            tentativas: 0,
          },
        ],
        error: null,
      };
    };

    const pendentesVoo1: Array<{
      orderId: string;
      controle: ControleDePromessa<RespostaRpc>;
    }> = [];
    duble.responderRpc = (_nome, args) => {
      const controle = criarAdiada<RespostaRpc>();
      pendentesVoo1.push({ orderId: args.p_order_id ?? "", controle });
      return controle.promessa;
    };

    const sonda = montarSonda(pedidos);
    await sonda.montar();
    await act(async () => {
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(sonda.situacao("ped-01")).toEqual({ tipo: "conferindo" });

    // Inicia voo 2 enquanto a 1ª onda do voo 1 ainda está pendurada.
    await act(async () => {
      sonda.ultimo().recarregar();
      await drenarMicrotarefas();
    });

    expect(sonda.situacao("ped-01")).toEqual({
      tipo: "conferido",
      emCurso: 25,
      pedidoPeloApp: 25,
      sistema: 0,
      semConfirmacao: 0,
      concluido: 0,
      emDuvida: false,
    });

    // Resolve as 5 RPCs atrasadas do voo 1: não deve disparar pedidos 6..20
    // nem sobrescrever o estado do voo 2.
    await act(async () => {
      for (const item of pendentesVoo1) {
        item.controle.resolver({
          data: {
            ...saldoLimpo(linhaPorPedido.get(item.orderId)!),
            em_duvida: 40,
          },
          error: null,
        });
      }
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(duble.chamadasRpc).toBeLessThan(20);
    expect(sonda.situacao("ped-01")).toMatchObject({
      tipo: "conferido",
      emCurso: 25,
      emDuvida: false,
    });
  });

  it("esvaziar a lista no meio da 1ª onda também interrompe o voo anterior sem disparar ondas seguintes", async () => {
    const pedidos = criarPedidos(20);
    const linhas = criarLinhasParadas(pedidos);
    const linhaPorPedido = new Map(linhas.map((l) => [l.order_id, l]));

    duble.responderOrderRefunds = async () => ({ data: linhas, error: null });

    const pendentes: Array<{
      orderId: string;
      controle: ControleDePromessa<RespostaRpc>;
    }> = [];
    duble.responderRpc = (_nome, args) => {
      const controle = criarAdiada<RespostaRpc>();
      pendentes.push({ orderId: args.p_order_id ?? "", controle });
      return controle.promessa;
    };

    const sonda = montarSonda(pedidos);
    await sonda.montar();
    await act(async () => {
      await drenarMicrotarefas();
    });
    expect(duble.chamadasRpc).toBe(5);

    await sonda.renderizar([]);

    await act(async () => {
      for (const item of pendentes) {
        item.controle.resolver({
          data: saldoLimpo(linhaPorPedido.get(item.orderId)!),
          error: null,
        });
      }
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(sonda.ultimo().porPedido.size).toBe(0);
  });

  it("estouro do prazo de 20.000 ms marca expirou, devolve nao_conferido e impede novas ondas quando a 1ª onda resolver tarde", async () => {
    vi.useFakeTimers();
    const pedidos = criarPedidos(20);
    const linhas = criarLinhasParadas(pedidos);
    const linhaPorPedido = new Map(linhas.map((l) => [l.order_id, l]));

    duble.responderOrderRefunds = async () => ({ data: linhas, error: null });

    const pendentes: Array<{
      orderId: string;
      controle: ControleDePromessa<RespostaRpc>;
    }> = [];
    duble.responderRpc = (_nome, args) => {
      const controle = criarAdiada<RespostaRpc>();
      pendentes.push({ orderId: args.p_order_id ?? "", controle });
      return controle.promessa;
    };

    const sonda = montarSonda(pedidos);
    await sonda.montar();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(sonda.situacao("ped-01")).toEqual({ tipo: "conferindo" });

    // 1 ms antes do prazo: ainda conferindo.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(19_999);
    });
    expect(sonda.situacao("ped-01")).toEqual({ tipo: "conferindo" });
    expect(duble.chamadasRpc).toBe(5);

    // Bate 20.000 ms: expirou -> todos viram nao_conferido (nunca mapa parcial).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    for (const pedido of pedidos) {
      expect(sonda.situacao(pedido.id)).toEqual({ tipo: "nao_conferido" });
    }

    // 1ª onda responde tarde (antes do ciclo de 15s): pool já sabe que expirou
    // e não dispara pedidos 6..20 nem grava mapa parcial na tela.
    await act(async () => {
      for (const item of pendentes) {
        item.controle.resolver({
          data: saldoLimpo(linhaPorPedido.get(item.orderId)!),
          error: null,
        });
      }
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(5);
    expect(duble.chamadasRpc).toBeLessThan(20);
    for (const pedido of pedidos) {
      expect(sonda.situacao(pedido.id)).toEqual({ tipo: "nao_conferido" });
    }
  });

  it("lerEstornosDosPedidos limita concorrência dos lotes de order_refunds em <= 5 (650 pedidos = 7 lotes) e preserva o contrato", async () => {
    const ids = Array.from(
      { length: 650 },
      (_, i) => `lote-ped-${String(i + 1).padStart(3, "0")}`,
    );

    let lotesEmVoo = 0;
    let maxLotesEmVoo = 0;
    const lotesPendentes: Array<{
      loteIds: string[];
      controle: ControleDePromessa<RespostaOrderRefunds>;
    }> = [];

    duble.responderOrderRefunds = (loteIds) => {
      lotesEmVoo += 1;
      maxLotesEmVoo = Math.max(maxLotesEmVoo, lotesEmVoo);
      const controle = criarAdiada<RespostaOrderRefunds>();
      lotesPendentes.push({ loteIds, controle });
      return controle.promessa.finally(() => {
        lotesEmVoo -= 1;
      });
    };

    const leituraPromessa = lerEstornosDosPedidos(ids);
    await drenarMicrotarefas();

    // 7 lotes de até 100 IDs, mas no máximo 5 simultâneos!
    expect(duble.chamadasOrderRefunds).toBe(5);
    expect(lotesEmVoo).toBe(5);
    expect(maxLotesEmVoo).toBe(5);

    while (lotesPendentes.length > 0) {
      const onda = lotesPendentes.splice(0, lotesPendentes.length);
      for (const item of onda) {
        const primeiroId = item.loteIds[0];
        item.controle.resolver({
          data: [
            {
              id: `ref-${primeiroId}`,
              order_id: primeiroId,
              amount: 10,
              status: "solicitado",
              solicitado_por: "admin",
              tentativas: 0,
            },
          ],
          error: null,
        });
      }
      await drenarMicrotarefas();
      expect(maxLotesEmVoo).toBeLessThanOrEqual(5);
    }

    const mapa = await leituraPromessa;
    expect(duble.chamadasOrderRefunds).toBe(7);
    expect(maxLotesEmVoo).toBe(5);
    expect(mapa).not.toBeNull();
    expect(mapa?.size).toBe(650);
    expect(mapa?.get("lote-ped-001")).toMatchObject({
      tipo: "conferido",
      emCurso: 10,
      pedidoPeloApp: 10,
    });
    expect(mapa?.get("lote-ped-601")).toMatchObject({
      tipo: "conferido",
      emCurso: 10,
      pedidoPeloApp: 10,
    });
    expect(mapa?.get("lote-ped-650")).toMatchObject({
      tipo: "conferido",
      emCurso: 0,
    });
  });

  it("lerEstornosDosPedidos: entrada vazia não chama o banco; exceção num lote interrompe lotes seguintes e devolve null", async () => {
    const vazio = await lerEstornosDosPedidos([]);
    expect(vazio?.size).toBe(0);
    expect(duble.chamadasOrderRefunds).toBe(0);

    const ids = Array.from({ length: 650 }, (_, i) => `erro-ped-${i + 1}`);
    const pendentes: ControleDePromessa<RespostaOrderRefunds>[] = [];
    duble.responderOrderRefunds = () => {
      const controle = criarAdiada<RespostaOrderRefunds>();
      pendentes.push(controle);
      return controle.promessa;
    };

    const leituraPromessa = lerEstornosDosPedidos(ids);
    await drenarMicrotarefas();
    expect(duble.chamadasOrderRefunds).toBe(5);

    // Lote 1 falha com exceção; lotes 2..5 terminam depois sem disparar 6 e 7.
    pendentes[0].rejeitar(new Error("conexão interrompida"));
    await drenarMicrotarefas();
    for (const pendente of pendentes.slice(1)) {
      pendente.resolver({ data: [], error: null });
    }
    await drenarMicrotarefas();

    await expect(leituraPromessa).resolves.toBeNull();
    expect(duble.chamadasOrderRefunds).toBe(5);
  });

  it("erro { error } do Supabase no 1º lote de 7 interrompe lotes seguintes, não chama RPC e devolve null", async () => {
    const ids = Array.from({ length: 650 }, (_, i) => `err-resp-ped-${i + 1}`);
    const pendentes: ControleDePromessa<RespostaOrderRefunds>[] = [];
    duble.responderOrderRefunds = () => {
      const controle = criarAdiada<RespostaOrderRefunds>();
      pendentes.push(controle);
      return controle.promessa;
    };

    const leituraPromessa = lerEstornosDosPedidos(ids);
    await drenarMicrotarefas();
    expect(duble.chamadasOrderRefunds).toBe(5);

    pendentes[0].resolver({ data: null, error: { message: "503" } });
    for (const [indice, pendente] of pendentes.slice(1).entries()) {
      const idDoLote = ids.at((indice + 1) * 100) ?? "err-resp-ped-101";
      pendente.resolver({
        data: [
          {
            id: `ref-ok-${indice + 1}`,
            order_id: idDoLote,
            amount: 50,
            status: "falhou",
            solicitado_por: "admin",
            tentativas: 1,
          },
        ],
        error: null,
      });
    }
    await drenarMicrotarefas();

    await expect(leituraPromessa).resolves.toBeNull();
    expect(duble.chamadasOrderRefunds).toBe(5);
    expect(duble.chamadasRpc).toBe(0);
  });

  it("order_refunds que responde depois de estourar 20.000 ms não dispara nenhuma RPC de dúvida nem grava mapa parcial", async () => {
    vi.useFakeTimers();
    const pedidos = criarPedidos(20);
    const linhas = criarLinhasParadas(pedidos);
    const leituraLenta = criarAdiada<RespostaOrderRefunds>();

    duble.responderOrderRefunds = () => leituraLenta.promessa;
    duble.responderRpc = async () => ({ data: null, error: null });

    const sonda = montarSonda(pedidos);
    await sonda.montar();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });

    for (const pedido of pedidos) {
      expect(sonda.situacao(pedido.id)).toEqual({ tipo: "nao_conferido" });
    }

    // Resposta tardia de order_refunds chega depois do estouro: não pode
    // abrir nenhuma RPC de dúvida nem sobrescrever `nao_conferido`.
    await act(async () => {
      leituraLenta.resolver({ data: linhas, error: null });
      await drenarMicrotarefas();
    });

    expect(duble.chamadasRpc).toBe(0);
    for (const pedido of pedidos) {
      expect(sonda.situacao(pedido.id)).toEqual({ tipo: "nao_conferido" });
    }
  });
});
