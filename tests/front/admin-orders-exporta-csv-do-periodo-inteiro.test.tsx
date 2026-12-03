// @vitest-environment jsdom
// Hook e tela reais: reduzir a exportação à página deve perder 3 dos 15 pedidos.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  erro: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    auth: {
      getSession: mocks.getSession,
    },
    from: vi.fn(),
    channel: vi.fn(),
    removeChannel: vi.fn(),
    functions: { invoke: vi.fn() },
  },
}));
let sessaoDeTeste: { user: { id: string } | null; isAdmin: boolean };
let adminConfirmado: string | null;
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    ...sessaoDeTeste,
    contaAindaTemAcessoAdmin: (id: string) => adminConfirmado === id,
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, isLoaded: true, updateConfig: vi.fn() }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({ stats: null, fetchExecutiveSummary: vi.fn() }),
  clearAnalyticsCache: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { error: mocks.erro, success: vi.fn(), info: vi.fn() },
}));

import { useOrders } from "@/hooks/useOrders";
import { AdminOrdersView } from "@/views/admin/AdminOrdersView";

// @ts-expect-error flag interna do React, sem tipo público
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Argumentos = Record<string, string | number>;
// Todos os pedidos do dublê nasceram no mesmo instante. Desde 27/11/2026 o CSV
// lê por CHAVE: a 1ª página vai com o fim do período do filtro e as seguintes
// com a data do último pedido lido (esta), não com o número da página.
const CRIADO_EM = "2026-09-01T12:00:00.000Z";
type Resposta = {
  data: { data: ReturnType<typeof pedido>[]; total_count: number } | null;
  error: Error | null;
};
function pedido(numero: number, pagamento = "aguardando") {
  return {
    id: `pedido-${String(numero).padStart(6, "0")}`,
    customer_name: `Cliente ${numero}`,
    customer_data: { whatsapp: "11999999999" },
    items: [],
    total: 100,
    valor_estornado: numero === 15 ? 30 : 0,
    status: "pending",
    payment_status: pagamento,
    payment_method: "pix",
    created_at: CRIADO_EM,
    updated_at: "2026-09-01T12:00:00.000Z",
  };
}
function resposta(
  pedidos: ReturnType<typeof pedido>[],
  total = pedidos.length,
): Resposta {
  return { data: { data: pedidos, total_count: total }, error: null };
}
function consulta(resultado: Promise<Resposta>) {
  return Object.assign(resultado, { abortSignal: () => resultado });
}

let hook: ReturnType<typeof useOrders>;
function AlvoHook() {
  const atual = useOrders(true, true);
  useEffect(() => {
    hook = atual;
  });
  return null;
}

describe("CSV de todos os pedidos do filtro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  let textoCsv: string;
  let baixar: ReturnType<typeof vi.spyOn>;
  let exportacao: (args: Argumentos) => Promise<Resposta>;

  function chamadasExportacao() {
    return mocks.rpc.mock.calls.filter(
      ([nome, args]) =>
        nome === "get_admin_orders_paged" && args.p_page_size === 100,
    );
  }
  function botao() {
    // Desde 12/09/2026 o botão é compacto: o texto VISÍVEL é só "CSV" e o
    // rótulo por extenso vive no nome acessível (aria-label). Procurar pelo
    // nome acessível é o que continua descrevendo o que o lojista ouve/lê.
    const encontrado = Array.from(
      document.body.querySelectorAll("button"),
    ).find((item) =>
      /Exportar CSV|Gerando CSV/.test(item.getAttribute("aria-label") || ""),
    );
    expect(encontrado).toBeDefined();
    return encontrado!;
  }
  async function montarTela() {
    await act(async () => {
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    // Espera o botão ficar clicável em vez de um prazo fixo: com 400ms fixos o
    // teste falhava 4 em 6 vezes mesmo no código original (medido em
    // 12/09/2026) — a tela ainda carregava, o botão nascia desabilitado e o
    // clique não exportava.
    await act(async () =>
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Filtros e ferramentas"]',
        )!
        .click(),
    );
    const limite = Date.now() + 5000;
    for (;;) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      const pronto = Array.from(document.body.querySelectorAll("button")).find(
        (item) =>
          /Exportar CSV/.test(item.getAttribute("aria-label") || "") &&
          !item.disabled,
      );
      if (pronto || Date.now() > limite) break;
    }
  }

  beforeEach(() => {
    sessaoDeTeste = { user: { id: "admin-teste" }, isAdmin: true };
    adminConfirmado = "admin-teste";
    mocks.getSession.mockReset().mockImplementation(async () => ({
      data: {
        session: sessaoDeTeste.user ? { user: sessaoDeTeste.user } : null,
      },
    }));
    mocks.rpc.mockReset();
    mocks.erro.mockClear();
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => armazem.set(chave, valor),
      removeItem: (chave: string) => armazem.delete(chave),
    });
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }));
    textoCsv = "";
    const BlobOriginal = globalThis.Blob;
    vi.stubGlobal(
      "Blob",
      class extends BlobOriginal {
        constructor(partes: BlobPart[], opcoes?: BlobPropertyBag) {
          super(partes, opcoes);
          textoCsv = partes.join("");
        }
      },
    );
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: vi.fn(() => "blob:csv"),
        revokeObjectURL: vi.fn(),
      }),
    );
    baixar = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    exportacao = async (args) => {
      const primeira = args.p_end_date !== CRIADO_EM;
      const inicio = primeira ? 1 : 13;
      const quantidade = primeira ? 12 : 3;
      return resposta(
        Array.from({ length: quantidade }, (_, i) =>
          pedido(inicio + i, String(args.p_payment_status)),
        ),
        15,
      );
    };
    mocks.rpc.mockImplementation((nome: string, args: Argumentos) => {
      if (nome !== "get_admin_orders_paged" || args.p_page_size === 200)
        return consulta(Promise.resolve(resposta([])));
      if (args.p_page_size === 100) return consulta(exportacao(args));
      return consulta(
        Promise.resolve(
          resposta(
            Array.from({ length: 12 }, (_, i) =>
              pedido(i + 1, String(args.p_payment_status)),
            ),
            15,
          ),
        ),
      );
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // O banco compara `created_at` com o texto como TIMESTAMPTZ e roda em UTC:
  // "2026-09-01" cru virava 21:00 de 31/08 em Brasília. A tela manda o INSTANTE
  // de início e de fim do dia da loja (-03:00), e a busca sem o "#" que o app
  // mostra antes do número do pedido.
  const casos = [
    {
      status: "pending",
      busca: "Ana",
      buscaEnviada: "Ana",
      inicio: "2026-09-01",
      fim: "2026-09-08",
      inicioEnviado: "2026-09-01T00:00:00-03:00",
      fimEnviado: "2026-09-08T23:59:59.999-03:00",
      pagamento: "aguardando",
    },
    {
      status: "delivered",
      busca: "José",
      buscaEnviada: "José",
      inicio: "2026-08-01",
      fim: "2026-08-31",
      inicioEnviado: "2026-08-01T00:00:00-03:00",
      fimEnviado: "2026-08-31T23:59:59.999-03:00",
      pagamento: "pago",
    },
    {
      status: "all",
      busca: "  #3884BE ",
      buscaEnviada: "3884BE",
      inicio: "2026-10-14",
      fim: "2026-10-14",
      inicioEnviado: "2026-10-14T00:00:00-03:00",
      fimEnviado: "2026-10-14T23:59:59.999-03:00",
      pagamento: "all",
    },
  ];

  function guardarFiltro(caso: (typeof casos)[number]) {
    armazem.set("admin_orders_filter_v2", JSON.stringify(caso.status));
    armazem.set("admin_orders_search_query", JSON.stringify(caso.busca));
    armazem.set(
      "admin_orders_date_range",
      JSON.stringify({ start: caso.inicio, end: caso.fim }),
    );
    armazem.set("admin_orders_payment_filter", JSON.stringify(caso.pagamento));
  }

  it.each(casos)(
    "baixa 15 linhas e percorre duas páginas com filtro $status e datas ativas ($inicio a $fim, busca '$busca')",
    async (caso) => {
      guardarFiltro(caso);
      await montarTela();
      await act(async () => {
        botao().click();
      });
      expect(textoCsv.split("\r\n").slice(1)).toHaveLength(15);
      expect(textoCsv).toContain("#000015");
      const linha = textoCsv
        .split("\r\n")
        .find((l) => l.startsWith("#000015;"));
      expect(linha?.split(";").slice(-2)).toEqual(["30,00", "70,00"]);
      expect(baixar).toHaveBeenCalledTimes(1);
      expect(chamadasExportacao().map(([, args]) => args)).toEqual(
        // A 2ª página continua da data do último pedido lido (a chave), que
        // fica dentro do período; o resto do recorte é o mesmo.
        [caso.fimEnviado, CRIADO_EM].map((fim) => ({
          p_page: 0,
          p_page_size: 100,
          p_status: caso.status,
          p_search: caso.buscaEnviada,
          p_start_date: caso.inicioEnviado,
          p_end_date: fim,
          p_payment_status: caso.pagamento,
          // C4.4: a exportação respeita o filtro de canal da lista; sem chip
          // marcado, o hook manda 'all' (e a RPC de 8 args recebe o default).
          p_canal: "all",
        })),
      );
    },
  );

  it.each(casos)(
    "a LISTA da tela manda o mesmo recorte do CSV ($inicio a $fim, busca '$busca')",
    async (caso) => {
      guardarFiltro(caso);
      await montarTela();
      const chamadasDaLista = () =>
        mocks.rpc.mock.calls.filter(
          ([nome, args]) =>
            nome === "get_admin_orders_paged" && args.p_page_size === 12,
        );
      // A lista carrega depois de um atraso (debounce) e o botão do CSV pode
      // já estar ligado pelo cache da tela anterior: espera a chamada de fato.
      const limite = Date.now() + 5000;
      while (chamadasDaLista().length === 0 && Date.now() < limite) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
      const daLista = chamadasDaLista();
      expect(daLista.length).toBeGreaterThan(0);
      for (const [, args] of daLista) {
        expect(args.p_search).toBe(caso.buscaEnviada);
        expect(args.p_start_date).toBe(caso.inicioEnviado);
        expect(args.p_end_date).toBe(caso.fimEnviado);
      }
    },
  );

  it("sem data escolhida a lista e o CSV não mandam limite nenhum", async () => {
    await montarTela();
    await act(async () => {
      botao().click();
    });
    const todas = mocks.rpc.mock.calls.filter(
      ([nome]) => nome === "get_admin_orders_paged",
    );
    expect(todas.length).toBeGreaterThan(0);
    for (const [, args] of todas) {
      expect(args.p_start_date).toBe("");
    }
    // Limite de período nenhum: a lista e a 1ª página do CSV vão sem fim; as
    // páginas seguintes do CSV levam só a chave (a data do último lido).
    const doCsv = chamadasExportacao().map(([, args]) => args.p_end_date);
    expect(doCsv[0]).toBe("");
    expect(doCsv.slice(1).every((fim) => fim === CRIADO_EM)).toBe(true);
    for (const [, args] of todas.filter(([, a]) => a.p_page_size !== 100)) {
      expect(args.p_end_date).toBe("");
    }
  });

  it("não baixa o CSV se a conta sair durante a consulta", async () => {
    let liberar!: (valor: Resposta) => void;
    exportacao = () =>
      new Promise((resolve) => {
        liberar = resolve;
      });
    await montarTela();
    await act(async () => botao().click());
    expect(chamadasExportacao()).toHaveLength(1);
    await act(async () => {
      sessaoDeTeste = { user: null, isAdmin: false };
      raiz.render(<AdminOrdersView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => liberar(resposta([pedido(1)])));
    expect(baixar).not.toHaveBeenCalled();
  });

  it.each(["outra conta", "cargo revogado"])(
    "bloqueia o download na conferência final: %s, sem atualizar a tela",
    async (caso) => {
      await montarTela();
      const sessoesAntes = mocks.getSession.mock.calls.length;
      mocks.getSession.mockImplementationOnce(async () => {
        // O contexto já recebeu o novo veredito, mas ainda não publicou um render.
        if (caso === "cargo revogado") adminConfirmado = null;
        const id = caso === "outra conta" ? "outro-admin" : "admin-teste";
        return { data: { session: { user: { id } } } };
      });
      await act(async () => botao().click());

      expect(chamadasExportacao()).toHaveLength(2);
      expect(sessaoDeTeste).toEqual({
        user: { id: "admin-teste" },
        isAdmin: true,
      });
      expect(baixar).not.toHaveBeenCalled();
      expect(mocks.getSession).toHaveBeenCalledTimes(sessoesAntes + 1);
      expect(mocks.erro).toHaveBeenCalledWith(
        "A sessão mudou ou você perdeu o acesso ao painel. O CSV não foi baixado.",
      );
    },
  );

  it("mantém o botão desabilitado enquanto gera e não baixa arquivo se a segunda página falhar", async () => {
    let liberar!: (valor: Resposta) => void;
    exportacao = (args) =>
      args.p_end_date === ""
        ? Promise.resolve(
            resposta(
              Array.from({ length: 12 }, (_, i) => pedido(i + 1)),
              15,
            ),
          )
        : new Promise((resolve) => {
            liberar = resolve;
          });
    await montarTela();
    await act(async () => {
      botao().click();
      botao().click();
    });
    expect(botao().getAttribute("aria-label")).toBe("Gerando CSV...");
    expect(botao().disabled).toBe(true);
    expect(baixar).not.toHaveBeenCalled();
    expect(chamadasExportacao()).toHaveLength(2);
    await act(async () => {
      liberar({ data: null, error: new Error("RPC indisponível") });
    });
    expect(mocks.erro).toHaveBeenCalledWith(
      "Não foi possível gerar o CSV. Tente de novo.",
    );
    expect(baixar).not.toHaveBeenCalled();
    expect(botao().disabled).toBe(false);
  });

  it("com mais de 5000 pedidos no filtro a tela mostra a frase do teto, não o 'Tente de novo'", async () => {
    exportacao = async () => resposta([pedido(1)], 5001);
    await montarTela();
    await act(async () => {
      botao().click();
    });
    expect(mocks.erro).toHaveBeenCalledWith(
      "O CSV permite até 5000 pedidos. Reduza o período do filtro.",
    );
    expect(baixar).not.toHaveBeenCalled();
  });

  it("preserva página, total e loading da tela depois de buscar o filtro inteiro", async () => {
    await act(async () => {
      raiz.render(<AlvoHook />);
    });
    await act(async () => {
      await hook.loadOrders(1, 12, "pending");
    });
    const antes = {
      orders: hook.orders,
      total: hook.totalOrders,
      loading: hook.loading,
    };
    await act(async () => {
      const todos = await hook.buscarPedidosDoFiltroParaExportar({
        statusFilter: "pending",
      });
      expect(todos).toHaveLength(15);
      expect(todos[14].customer.name).toBe("Cliente 15");
    });
    expect(hook.orders).toBe(antes.orders);
    expect(hook.totalOrders).toBe(antes.total);
    expect(hook.loading).toBe(antes.loading);
    await act(async () => {
      raiz.render(<AlvoHook key="nova-instancia" />);
    });
    expect(hook.orders).toBe(antes.orders);
    expect(hook.totalOrders).toBe(antes.total);
  });

  it.each([
    {
      nome: "teto de 5000 pedidos",
      corpo: resposta([pedido(1)], 5001),
      mensagem: /5000/,
    },
    {
      nome: "página vazia antes do total",
      corpo: resposta([], 15),
      mensagem: /complet|incomplet/i,
    },
    {
      nome: "erro da RPC",
      corpo: { data: null, error: new Error("RPC indisponível") },
      mensagem: /RPC indisponível/,
    },
  ])(
    "recusa $nome sem produzir resultado parcial",
    async ({ corpo, mensagem }) => {
      exportacao = async () => corpo;
      await act(async () => {
        raiz.render(<AlvoHook />);
      });
      await expect(hook.buscarPedidosDoFiltroParaExportar({})).rejects.toThrow(
        mensagem,
      );
      expect(chamadasExportacao()).toHaveLength(1);
    },
  );

  it("devolve lista vazia quando o filtro não tem pedidos", async () => {
    exportacao = async () => resposta([]);
    await act(async () => {
      raiz.render(<AlvoHook />);
    });
    await expect(hook.buscarPedidosDoFiltroParaExportar({})).resolves.toEqual(
      [],
    );
  });

  it("recusa pedido repetido entre páginas em vez de completar o total com duplicatas", async () => {
    exportacao = async () => resposta([pedido(1)], 2);
    await act(async () => {
      raiz.render(<AlvoHook />);
    });
    await expect(hook.buscarPedidosDoFiltroParaExportar({})).rejects.toThrow(
      /complet/i,
    );
  });

  it("interrompe se o total mudar entre as páginas", async () => {
    exportacao = async (args) =>
      resposta([pedido(Number(args.p_page) + 1)], args.p_page === 0 ? 2 : 3);
    await act(async () => {
      raiz.render(<AlvoHook />);
    });
    await expect(hook.buscarPedidosDoFiltroParaExportar({})).rejects.toThrow(
      /complet/i,
    );
    expect(chamadasExportacao()).toHaveLength(2);
  });

  it("aceita exatamente 5000 pedidos", async () => {
    exportacao = async (args) =>
      resposta(
        // Como o banco: depois do 5000º a página vem vazia.
        Array.from({ length: 100 }, (_, i) => Number(args.p_page) * 100 + i + 1)
          .filter((n) => n <= 5000)
          .map((n) => pedido(n)),
        5000,
      );
    await act(async () => {
      raiz.render(<AlvoHook />);
    });
    await expect(
      hook.buscarPedidosDoFiltroParaExportar({}),
    ).resolves.toHaveLength(5000);
    // 5000 pedidos no MESMO instante: a 1ª leitura da chave relê a página
    // que já veio (o empate inteiro) e só então anda pela posição dentro
    // do empate — uma chamada a mais que a leitura por posição — e a última
    // página cheia ainda pede a seguinte (vazia) para conferir o fim.
    expect(chamadasExportacao()).toHaveLength(52);
  });

  it.each([
    ["lotes de 10", (i: number) => Math.floor(i / 10)],
    [
      "lotes alternados de 99 e 1",
      (i: number) => 2 * Math.floor(i / 100) + (i % 100 === 99 ? 1 : 0),
    ],
  ] as const)(
    "aceita 5000 pedidos em %s, sem repetir nem pular pedidos",
    async (_, lote) => {
      // Ordem da RPC: data decrescente e, no empate, id decrescente.
      const pedidos = Array.from({ length: 5000 }, (_, i) => ({
        ...pedido(5000 - i),
        created_at: new Date(
          Date.UTC(2026, 8, 1, 12) - lote(i) * 1000,
        ).toISOString(),
      }));
      exportacao = async (args) => {
        const fim = String(args.p_end_date ?? "");
        const ateOFim = fim
          ? pedidos.filter((p) => p.created_at <= fim)
          : pedidos;
        const tamanho = Number(args.p_page_size);
        const inicio = Number(args.p_page) * tamanho;
        return resposta(
          ateOFim.slice(inicio, inicio + tamanho),
          ateOFim.length,
        );
      };
      await act(async () => {
        raiz.render(<AlvoHook />);
      });

      const todos = await hook.buscarPedidosDoFiltroParaExportar({});
      expect(todos.map(({ id }) => id)).toEqual(pedidos.map(({ id }) => id));
    },
  );

  it("interrompe no teto de páginas quando a RPC nunca completa a contagem", async () => {
    // Cada chamada traz UM pedido novo e a contagem nunca fecha.
    let chamada = 0;
    exportacao = async () => {
      chamada += 1;
      return resposta([pedido(chamada)], 5000);
    };
    await act(async () => {
      raiz.render(<AlvoHook />);
    });
    await expect(hook.buscarPedidosDoFiltroParaExportar({})).rejects.toThrow(
      /incompleta/i,
    );
    // Mesmo com algum progresso, respostas inconsistentes não podem
    // deixar a exportação girando sem limite.
    expect(chamadasExportacao()).toHaveLength(102);
  });
});
