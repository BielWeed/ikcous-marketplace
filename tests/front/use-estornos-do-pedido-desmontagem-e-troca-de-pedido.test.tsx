// @vitest-environment jsdom
//
// Defesa em profundidade de contrato financeiro em `useEstornosDoPedido`:
//  1. Desmontagem com mutação em voo não dispara queries inúteis (`order_refunds`
//     nem `pedido_reembolsos_e_saldo`) em nenhum ramo pós-ação.
//  2. Troca de `orderId` na mesma instância (mesmo com idênticos `status` e
//     `paymentStatus`) invalida imediatamente `pedidoCarregado`, limpa saldo/
//     linhas/erro do pedido anterior, impede releitura antiga de sobrescrever
//     ou derrubar o pedido novo para erro (`relerAteValer`), e isola `enviando`
//     e `enviandoRef` por `orderId` (inclusive no ciclo A -> B -> A).
import { useEstornosDoPedido } from "@/hooks/useEstornosDoPedido";
import { act, createElement, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArmazenamentoComCota } from "./helpers/armazenamento-com-cota";

interface SaldoFake {
  total: number;
  valor_estornado: number;
  em_voo: number;
  em_duvida: number;
  manual: number;
  disponivel: number;
  reservado_por_fora: number;
  linhas: Array<Record<string, unknown>>;
}

function criarSaldo(
  disponivel: number,
  extra: Partial<SaldoFake> = {},
): SaldoFake {
  return {
    total: disponivel,
    valor_estornado: 0,
    em_voo: 0,
    em_duvida: 0,
    manual: 0,
    disponivel,
    reservado_por_fora: 0,
    linhas: [],
    ...extra,
  };
}

function pendurada<T = unknown>() {
  let resolver!: (valor: T) => void;
  const promessa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const h = vi.hoisted(() => ({
  leiturasDeLinhas: [] as string[],
  leiturasDeSaldo: [] as string[],
  rpcsDeMutacao: [] as Array<{ nome: string; args: Record<string, unknown> }>,
  responderLinhas: null as
    | null
    | ((orderId: string) => Promise<{ data: unknown; error: unknown }>),
  responderSaldo: null as
    | null
    | ((orderId: string) => Promise<{ data: unknown; error: unknown }>),
  responderRpc: null as
    | null
    | ((
        nome: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: unknown }>),
  responderInvoke: null as
    | null
    | ((
        nome: string,
        args: unknown,
      ) => Promise<{ data: unknown; error: unknown }>),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      let id = "";
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (_col: string, val: string) => {
        id = val;
        return builder;
      };
      builder.order = () => {
        h.leiturasDeLinhas.push(id);
        return h.responderLinhas
          ? h.responderLinhas(id)
          : Promise.resolve({ data: [], error: null });
      };
      return builder;
    },
    rpc: (nome: string, args: Record<string, unknown>) => {
      if (nome === "pedido_reembolsos_e_saldo") {
        const id = String(args?.p_order_id ?? "");
        h.leiturasDeSaldo.push(id);
        return h.responderSaldo
          ? h.responderSaldo(id)
          : Promise.resolve({ data: criarSaldo(100), error: null });
      }
      h.rpcsDeMutacao.push({ nome, args });
      return h.responderRpc
        ? h.responderRpc(nome, args)
        : Promise.resolve({ data: { refund_id: "refund-1" }, error: null });
    },
    functions: {
      invoke: (nome: string, args: unknown) =>
        h.responderInvoke
          ? h.responderInvoke(nome, args)
          : Promise.resolve({ data: { status: "concluido" }, error: null }),
    },
  },
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Retorno = ReturnType<typeof useEstornosDoPedido>;

describe("useEstornosDoPedido — desmontagem e troca de orderId", () => {
  let raiz: Root;
  let host: HTMLDivElement;
  let atual!: Retorno;

  function Sonda({
    orderId,
    status = "cancelled",
    paymentStatus = "pago",
  }: {
    orderId: string;
    status?: string;
    paymentStatus?: string | null;
  }) {
    const retorno = useEstornosDoPedido(orderId, status, paymentStatus);
    useEffect(() => {
      atual = retorno;
    });
    return null;
  }

  async function renderizar(
    orderId: string,
    status = "cancelled",
    paymentStatus: string | null = "pago",
  ) {
    await act(async () => {
      raiz.render(createElement(Sonda, { orderId, status, paymentStatus }));
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "localStorage",
      new ArmazenamentoComCota(Number.POSITIVE_INFINITY),
    );
    h.leiturasDeLinhas = [];
    h.leiturasDeSaldo = [];
    h.rpcsDeMutacao = [];
    h.responderLinhas = null;
    h.responderSaldo = null;
    h.responderRpc = null;
    h.responderInvoke = null;
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    {
      caso: "solicitarEstorno com erro da RPC",
      acao: (hook: Retorno) =>
        hook.solicitarEstorno({ amount: 50, motivo: "", quantidadeVista: 0 }),
      resposta: { data: null, error: { message: "recusado" } },
    },
    {
      caso: "solicitarEstorno com ja_repetida",
      acao: (hook: Retorno) =>
        hook.solicitarEstorno({ amount: 50, motivo: "", repetindo: "r-old" }),
      resposta: {
        data: { refund_id: "r-new", ja_repetida: true },
        error: null,
      },
    },
    {
      caso: "solicitarEstorno com ja_registrada",
      acao: (hook: Retorno) =>
        hook.solicitarEstorno({ amount: 50, motivo: "", quantidadeVista: 0 }),
      resposta: {
        data: { refund_id: "r-dup", ja_registrada: true, amount: 50 },
        error: null,
      },
    },
    {
      caso: "registrarPorForaAposEspera com erro",
      acao: (hook: Retorno) => hook.registrarPorForaAposEspera("r-1"),
      resposta: { data: null, error: { message: "falhou" } },
    },
    {
      caso: "registrarPorForaAposEspera recusado pelo servidor",
      acao: (hook: Retorno) => hook.registrarPorForaAposEspera("r-1"),
      resposta: {
        data: {
          resultado: "aguarde",
          detalhe: "antes_de_7_dias",
          refund_id: "r-1",
          liberado_a_partir_de: "2026-12-10T10:00:00Z",
        },
        error: null,
      },
    },
    {
      caso: "registrarPorForaAposEspera com sucesso",
      acao: (hook: Retorno) => hook.registrarPorForaAposEspera("r-1"),
      resposta: {
        data: {
          resultado: "registrado",
          detalhe: "apos_espera",
          risco_de_dobro: true,
          payment_status: "estornado",
          refund_id: "r-1",
        },
        error: null,
      },
    },
    {
      caso: "registrarEstornoManual com sucesso",
      acao: (hook: Retorno) => hook.registrarEstornoManual(),
      resposta: { data: null, error: null },
    },
  ])(
    "desmontar com $caso em voo não dispara queries pós-unmount",
    async ({ acao, resposta }) => {
      const porta = pendurada<{ data: unknown; error: unknown }>();
      h.responderRpc = () => porta.promessa;

      await renderizar("ped-unmount");
      expect(h.leiturasDeLinhas).toEqual(["ped-unmount"]);
      expect(h.leiturasDeSaldo).toEqual(["ped-unmount"]);
      h.leiturasDeLinhas = [];
      h.leiturasDeSaldo = [];

      let promessa!: Promise<unknown>;
      act(() => {
        promessa = acao(atual);
      });
      act(() => raiz.unmount());

      await act(async () => {
        porta.resolver(resposta);
        await promessa;
      });

      expect(h.leiturasDeLinhas).toEqual([]);
      expect(h.leiturasDeSaldo).toEqual([]);
    },
  );

  it("trocar de orderId com mesmo status/paymentStatus zera imediatamente pedidoCarregado, saldo, linhas e erro até B responder", async () => {
    const portaSaldoB = pendurada<{ data: unknown; error: unknown }>();
    const portaLinhasB = pendurada<{ data: unknown; error: unknown }>();
    const linhaA = {
      id: "r-A",
      amount: 30,
      status: "solicitado",
      solicitado_por: "lojista",
      mp_status: null,
      mp_status_detail: null,
      tentativas: 1,
      ultimo_erro: null,
      motivo: null,
      created_at: "2026-12-01T10:00:00Z",
      concluido_em: null,
    };

    h.responderLinhas = (id) =>
      id === "ped-A"
        ? Promise.resolve({ data: [linhaA], error: null })
        : portaLinhasB.promessa;
    h.responderSaldo = (id) =>
      id === "ped-A"
        ? Promise.resolve({
            data: criarSaldo(70, {
              total: 100,
              em_voo: 30,
              linhas: [
                {
                  id: "r-A",
                  status: "solicitado",
                  amount: 30,
                  pode_ter_saido: false,
                  por_fora_liberado_em: null,
                  por_fora_apos_espera_liberado: false,
                  substituida_por_manual: false,
                  eh_pix: false,
                },
              ],
            }),
            error: null,
          })
        : portaSaldoB.promessa;

    await renderizar("ped-A", "cancelled", "pago");
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(70);
    expect(atual.linhas.map((l) => l.id)).toEqual(["r-A"]);

    // Mesmo status e paymentStatus, outro orderId: nunca pode herdar pedidoCarregado nem saldo de A.
    await renderizar("ped-B", "cancelled", "pago");
    expect(atual.pedidoCarregado).toBe(false);
    expect(atual.disponivel).toBe(0);
    expect(atual.pago).toBe(0);
    expect(atual.linhas).toEqual([]);
    expect(atual.erro).toBe(false);
    expect(atual.carregando).toBe(true);

    await act(async () => {
      portaLinhasB.resolver({ data: [], error: null });
      portaSaldoB.resolver({ data: criarSaldo(40), error: null });
    });

    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(40);
    expect(atual.linhas).toEqual([]);
    expect(atual.carregando).toBe(false);
  });

  it("trocar de um pedido em erro para outro pedido limpa erro imediatamente", async () => {
    const portaSaldoB = pendurada<{ data: unknown; error: unknown }>();
    h.responderSaldo = (id) =>
      id === "ped-erro"
        ? Promise.resolve({ data: null, error: { message: "falhou" } })
        : portaSaldoB.promessa;

    await renderizar("ped-erro");
    expect(atual.erro).toBe(true);

    await renderizar("ped-ok");
    expect(atual.erro).toBe(false);
    expect(atual.pedidoCarregado).toBe(false);

    await act(async () => {
      portaSaldoB.resolver({ data: criarSaldo(55), error: null });
    });
    expect(atual.erro).toBe(false);
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(55);
  });

  it("mutação em voo de A que conclui após trocar para B não dispara leitura de A nem altera B", async () => {
    const portaRpcA = pendurada<{ data: unknown; error: unknown }>();
    h.responderSaldo = (id) =>
      Promise.resolve({
        data: criarSaldo(id === "ped-A" ? 100 : 50),
        error: null,
      });
    h.responderRpc = (_nome, args) =>
      args.p_order_id === "ped-A"
        ? portaRpcA.promessa
        : Promise.resolve({ data: { refund_id: "r-B" }, error: null });

    await renderizar("ped-A");
    const solicitarDeA = atual.solicitarEstorno;
    let promessaA!: Promise<void>;
    act(() => {
      promessaA = solicitarDeA({ amount: 25, motivo: "", quantidadeVista: 0 });
    });

    await renderizar("ped-B");
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(50);
    h.leiturasDeLinhas = [];
    h.leiturasDeSaldo = [];

    // A falha na RPC de A tentaria reler A (linha 448): após a troca para B, não pode consultar A nem tocar B.
    await act(async () => {
      portaRpcA.resolver({ data: null, error: { message: "recusado" } });
      await promessaA;
    });

    expect(h.leiturasDeLinhas).toEqual([]);
    expect(h.leiturasDeSaldo).toEqual([]);
    expect(atual.disponivel).toBe(50);
    expect(atual.erro).toBe(false);
    expect(atual.pedidoCarregado).toBe(true);
  });

  it("relerAteValer em voo de A não relê A nem sobrescreve ou derruba B para erro quando orderId troca", async () => {
    vi.useFakeTimers();
    const portaRpcA = pendurada<{ data: unknown; error: unknown }>();
    let leituraEmVooA: ReturnType<
      typeof pendurada<{ data: unknown; error: unknown }>
    > | null = null;
    let contarLeiturasA = 0;

    h.responderLinhas = (id) => {
      if (id === "ped-A") {
        contarLeiturasA += 1;
        if (contarLeiturasA === 2) {
          leituraEmVooA = pendurada<{ data: unknown; error: unknown }>();
          return leituraEmVooA.promessa;
        }
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({ data: [], error: null });
    };
    h.responderSaldo = (id) =>
      Promise.resolve({
        data: criarSaldo(id === "ped-A" ? 999 : 80),
        error: null,
      });
    h.responderRpc = () => portaRpcA.promessa;

    await renderizar("ped-A");
    let promessaA!: Promise<void>;
    act(() => {
      promessaA = atual.solicitarEstorno({
        amount: 100,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    // Estoura prazo de 20s da RPC -> entra em relerAteValer() (tentativa 1 de 3).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(leituraEmVooA).not.toBeNull();

    // Troca para ped-B enquanto relerAteValer() de A aguarda a leitura descartada.
    await renderizar("ped-B");
    expect(atual.disponivel).toBe(80);
    expect(atual.erro).toBe(false);
    h.leiturasDeLinhas = [];
    h.leiturasDeSaldo = [];

    // Solta a leitura antiga de A e também a resposta tardia da RPC de A.
    await act(async () => {
      leituraEmVooA?.resolver({ data: [], error: null });
      await promessaA;
      portaRpcA.resolver({ data: { refund_id: "r-A-tardia" }, error: null });
      await vi.advanceTimersByTimeAsync(0);
    });

    // Nenhuma 2ª tentativa de A, nenhuma releitura tardia de A, e B segue intacto.
    expect(h.leiturasDeLinhas).toEqual([]);
    expect(h.leiturasDeSaldo).toEqual([]);
    expect(atual.erro).toBe(false);
    expect(atual.disponivel).toBe(80);
    expect(atual.pedidoCarregado).toBe(true);
  });

  it("relerAteValer na 3ª tentativa descartada pela troca de orderId não derruba B para erro (:303)", async () => {
    vi.useFakeTimers();
    const portaRpcA = pendurada<{ data: unknown; error: unknown }>();
    const linhaAtivaA = {
      id: "r-ativo-A",
      amount: 10,
      status: "solicitado",
      solicitado_por: "lojista",
      mp_status: null,
      mp_status_detail: null,
      tentativas: 1,
      ultimo_erro: null,
      motivo: null,
      created_at: "2026-12-01T10:00:00Z",
      concluido_em: null,
    };
    const portasA: Array<
      ReturnType<typeof pendurada<{ data: unknown; error: unknown }>>
    > = [];
    let contarLeiturasA = 0;

    h.responderLinhas = (id) => {
      if (id === "ped-A") {
        contarLeiturasA += 1;
        if (contarLeiturasA === 1) {
          return Promise.resolve({ data: [linhaAtivaA], error: null });
        }
        const p = pendurada<{ data: unknown; error: unknown }>();
        portasA.push(p);
        return p.promessa;
      }
      return Promise.resolve({ data: [], error: null });
    };
    h.responderSaldo = (id) =>
      Promise.resolve({
        data: criarSaldo(id === "ped-A" ? 90 : 75),
        error: null,
      });
    h.responderRpc = () => portaRpcA.promessa;

    await renderizar("ped-A");
    let promessaA!: Promise<void>;
    act(() => {
      promessaA = atual.solicitarEstorno({
        amount: 90,
        motivo: "",
        quantidadeVista: 1,
      });
    });

    // Estoura RPC (20s; o interval de 15s também disparou antes) -> tentativa 1 é a última porta criada.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    const tentativa1 = portasA.at(-1)!;
    // visibilitychange atropela tentativa 1, e soltamos tentativa 1 -> tentativa 2 nasce.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      tentativa1.resolver({ data: [linhaAtivaA], error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    const tentativa2 = portasA.at(-1)!;
    expect(tentativa2).not.toBe(tentativa1);
    // visibilitychange atropela tentativa 2, e soltamos tentativa 2 -> tentativa 3 nasce.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      tentativa2.resolver({ data: [linhaAtivaA], error: null });
      await vi.advanceTimersByTimeAsync(0);
    });
    const tentativa3 = portasA.at(-1)!;
    expect(tentativa3).not.toBe(tentativa2);

    // Troca para ped-B durante a 3ª e última tentativa de relerAteValer de A.
    await renderizar("ped-B");
    expect(atual.disponivel).toBe(75);
    expect(atual.erro).toBe(false);

    // Solta a 3ª tentativa de A (retorna false): a linha pós-loop não pode marcar erro em B!
    await act(async () => {
      tentativa3.resolver({ data: [linhaAtivaA], error: null });
      await promessaA;
    });

    expect(atual.erro).toBe(false);
    expect(atual.disponivel).toBe(75);
    expect(atual.pedidoCarregado).toBe(true);
  });

  it("enviando e enviandoRef são isolados por orderId: A em voo não trava B, finally de A não destrava B, e voltar para A mantém A travado", async () => {
    const portaRpcA = pendurada<{ data: unknown; error: unknown }>();
    const portaRpcB = pendurada<{ data: unknown; error: unknown }>();

    h.responderSaldo = (id) =>
      Promise.resolve({
        data: criarSaldo(id === "ped-A" ? 100 : 60),
        error: null,
      });
    h.responderRpc = (_nome, args) =>
      args.p_order_id === "ped-A" ? portaRpcA.promessa : portaRpcB.promessa;

    await renderizar("ped-A");
    let promessaA!: Promise<void>;
    act(() => {
      promessaA = atual.solicitarEstorno({
        amount: 20,
        motivo: "",
        quantidadeVista: 0,
      });
    });
    expect(atual.enviando).toBe(true);
    expect(h.rpcsDeMutacao).toHaveLength(1);

    // Troca para B: não está travado por A e consegue iniciar envio próprio.
    await renderizar("ped-B");
    expect(atual.enviando).toBe(false);

    let promessaB!: Promise<void>;
    act(() => {
      promessaB = atual.solicitarEstorno({
        amount: 30,
        motivo: "",
        quantidadeVista: 0,
      });
    });
    expect(atual.enviando).toBe(true);
    expect(h.rpcsDeMutacao).toHaveLength(2);

    // A termina enquanto B segue em voo: o finally de A NÃO pode destravar B!
    await act(async () => {
      portaRpcA.resolver({ data: null, error: { message: "recusado A" } });
      await promessaA;
    });
    expect(atual.enviando).toBe(true);

    // Segundo toque em B continua bloqueado enquanto B está em voo.
    await act(async () => {
      await atual.solicitarEstorno({
        amount: 30,
        motivo: "",
        quantidadeVista: 0,
      });
    });
    expect(h.rpcsDeMutacao).toHaveLength(2);

    // Agora testa A -> B -> A: volta para B já em voo depois de trocar para A.
    await renderizar("ped-A");
    expect(atual.enviando).toBe(false);

    await renderizar("ped-B");
    expect(atual.enviando).toBe(true);
    await act(async () => {
      await atual.solicitarEstorno({
        amount: 30,
        motivo: "",
        quantidadeVista: 0,
      });
    });
    expect(h.rpcsDeMutacao).toHaveLength(2);

    // Quando B termina, B é liberado.
    await act(async () => {
      portaRpcB.resolver({ data: { refund_id: "r-B" }, error: null });
      await promessaB;
    });
    expect(atual.enviando).toBe(false);
  });

  it("ciclo A -> B (leitura pendente enquanto estorno de A termina) -> A não ressuscita saldo velho de A", async () => {
    const portaRpcA = pendurada<{ data: unknown; error: unknown }>();
    const portaSaldoB = pendurada<{ data: unknown; error: unknown }>();
    const portaSaldoA2 = pendurada<{ data: unknown; error: unknown }>();
    let leiturasA = 0;

    h.responderSaldo = (id) => {
      if (id === "ped-A") {
        leiturasA += 1;
        if (leiturasA === 1) {
          return Promise.resolve({ data: criarSaldo(100), error: null });
        }
        return portaSaldoA2.promessa;
      }
      return portaSaldoB.promessa;
    };
    h.responderRpc = () => portaRpcA.promessa;

    await renderizar("ped-A");
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(100);

    // Estorno de R$ 50 inicia em A e a tela troca para B (cuja leitura fica pendente).
    let promessaA!: Promise<void>;
    act(() => {
      promessaA = atual.solicitarEstorno({
        amount: 50,
        motivo: "",
        quantidadeVista: 0,
      });
    });

    await renderizar("ped-B");
    expect(atual.pedidoCarregado).toBe(false);

    // Estorno de A conclui no servidor enquanto a tela está em B.
    await act(async () => {
      portaRpcA.resolver({ data: { refund_id: "r-A-50" }, error: null });
      await promessaA;
    });

    // Volta para A com a 2ª leitura em voo: não pode ressuscitar o saldo velho R$ 100!
    await renderizar("ped-A");
    expect(atual.pedidoCarregado).toBe(false);
    expect(atual.disponivel).toBe(0);
    expect(atual.carregando).toBe(true);

    // Quando a 2ª leitura de A responde, mostra o saldo real pós-estorno (R$ 50).
    await act(async () => {
      portaSaldoA2.resolver({ data: criarSaldo(50), error: null });
    });
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(50);
    expect(atual.carregando).toBe(false);
  });

  it("ciclo A (falha -> erro=true) -> B (sucesso) -> A (nova leitura em voo) não mostra erro fantasma em A", async () => {
    const portaSaldoA2 = pendurada<{ data: unknown; error: unknown }>();
    let leiturasA = 0;

    h.responderSaldo = (id) => {
      if (id === "ped-A") {
        leiturasA += 1;
        if (leiturasA === 1) {
          return Promise.resolve({
            data: null,
            error: { message: "falhou A" },
          });
        }
        return portaSaldoA2.promessa;
      }
      return Promise.resolve({ data: criarSaldo(60), error: null });
    };

    await renderizar("ped-A");
    expect(atual.erro).toBe(true);

    await renderizar("ped-B");
    expect(atual.erro).toBe(false);
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(60);

    // Volta para A com a nova leitura em voo: erro da visita anterior não pode reaparecer.
    await renderizar("ped-A");
    expect(atual.erro).toBe(false);
    expect(atual.pedidoCarregado).toBe(false);
    expect(atual.carregando).toBe(true);

    await act(async () => {
      portaSaldoA2.resolver({ data: criarSaldo(100), error: null });
    });
    expect(atual.erro).toBe(false);
    expect(atual.pedidoCarregado).toBe(true);
    expect(atual.disponivel).toBe(100);
  });
});
