// @vitest-environment jsdom
//
// 27/11/2026 — o Pix que ficou para trás quando o iPhone fechou o app.
//
// A cliente usa a loja instalada (PWA). Finaliza no Pix (o carrinho é
// esvaziado na criação do pedido), vai ao app do banco e o iPhone fecha o app
// da loja. Ao reabrir, o app abre no Início, não no checkout — e o App apaga
// de propósito o "pedido pendente" guardado na aba (a página não carregou no
// checkout). Ela via o Início com o carrinho vazio e NADA dizia que havia um
// pedido esperando pagamento: refazia o pedido (duplicado) ou, se já tinha
// pago, comprava de novo.
//
// Agora a cliente LOGADA vê, no Início e no carrinho vazio, um aviso lido DO
// BANCO (nunca do armazenamento da aba): "Você tem um pedido aguardando
// pagamento — #XXXX · R$ Y" com "Ver e pagar" (leva ao detalhe do pedido, onde
// já existe "Retomar pagamento"). A regra é a MESMA do botão "Retomar
// pagamento" (`podeRetomarPagamento`): só o BANCO decide se o pedido expirou
// (`status = 'pending'` + `payment_status` aguardando/recusado), nunca o
// relógio do aparelho (caça "relógio do aparelho errado", 02/12/2026).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { STATUS_QUE_PODEM_RETOMAR_PAGAMENTO } from "@/lib/pode-retomar-pagamento";
import { formatCurrency } from "@/lib/utils";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Linha = {
  id: string;
  total: number;
  status: string;
  payment_status: string | null;
  expires_at: string | null;
  created_at: string;
};

const h = vi.hoisted(() => ({
  usuario: null as null | { id: string },
  // Cada consulta chama esta função para saber o que o "banco" devolve.
  resposta: (() =>
    Promise.resolve({ data: [], error: null })) as () => Promise<{
    data: unknown;
    error: unknown;
  }>,
  consultas: [] as Array<{
    tabela: string;
    chamadas: Array<[string, unknown[]]>;
  }>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      const registro = { tabela, chamadas: [] as Array<[string, unknown[]]> };
      h.consultas.push(registro);
      const consulta: Record<string, unknown> = {};
      const anotar =
        (metodo: string) =>
        (...args: unknown[]) => {
          registro.chamadas.push([metodo, args]);
          return consulta;
        };
      Object.assign(consulta, {
        select: anotar("select"),
        eq: anotar("eq"),
        in: anotar("in"),
        order: anotar("order"),
        limit: anotar("limit"),
        abortSignal: anotar("abortSignal"),
      });
      // biome-ignore lint/suspicious/noThenProperty: o construtor do supabase é "thenable".
      consulta.then = (
        aoResolver: (valor: unknown) => unknown,
        aoFalhar: (erro: unknown) => unknown,
      ) =>
        h.resposta().then((resposta) => {
          const ordenarMaisNovo = registro.chamadas.some(
            ([metodo, [coluna, opcoes]]) =>
              metodo === "order" &&
              coluna === "created_at" &&
              (opcoes as { ascending?: boolean } | undefined)?.ascending ===
                false,
          );
          return aoResolver(
            ordenarMaisNovo && Array.isArray(resposta.data)
              ? {
                  ...resposta,
                  data: [...(resposta.data as Linha[])].sort((a, b) =>
                    b.created_at.localeCompare(a.created_at),
                  ),
                }
              : resposta,
          );
        }, aoFalhar);
      return consulta;
    },
  },
}));

const ID_A = "11111111-2222-3333-4444-5555550abc12";
const ID_B = "11111111-2222-3333-4444-5555550def34";

function linha(parcial: Partial<Linha> = {}): Linha {
  return {
    id: ID_A,
    total: 129.9,
    status: "pending",
    payment_status: "aguardando",
    expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
    created_at: new Date().toISOString(),
    ...parcial,
  };
}

function bancoDevolve(linhas: Linha[]) {
  h.resposta = () => Promise.resolve({ data: linhas, error: null });
}

async function esperar() {
  // A carga sob demanda (React.lazy) e a consulta resolvem em microtarefas.
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("Início avisa do pedido aguardando pagamento", () => {
  let raiz: Root;
  let alvo: HTMLDivElement;
  let navegar: Mock<(view: string, id?: string) => void>;

  beforeEach(() => {
    h.usuario = { id: "conta-1" };
    h.consultas.length = 0;
    bancoDevolve([]);
    navegar = vi.fn<(view: string, id?: string) => void>();
    alvo = document.createElement("div");
    document.body.append(alvo);
    raiz = createRoot(alvo);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    alvo.remove();
    vi.useRealTimers();
  });

  async function montarAviso(ativo = true) {
    const { AvisoDePedidoAguardandoPagamento } = await import(
      "@/components/ui/custom/AvisoDePedidoAguardandoPagamento"
    );
    await act(async () => {
      raiz.render(
        <AvisoDePedidoAguardandoPagamento
          userId="conta-1"
          onNavigate={navegar}
          ativo={ativo}
        />,
      );
    });
    await esperar();
  }

  async function montarPortaDaConta() {
    const { AvisoDePedidoAguardandoPagamentoDaConta } = await import(
      "@/components/ui/custom/AvisoDePedidoAguardandoPagamentoDaConta"
    );
    await act(async () => {
      raiz.render(
        <AvisoDePedidoAguardandoPagamentoDaConta
          userId={h.usuario?.id}
          onNavigate={navegar}
        />,
      );
    });
    await esperar();
  }

  function botao(nome: RegExp): HTMLButtonElement | undefined {
    return [...alvo.querySelectorAll("button")].find((b) =>
      nome.test(b.textContent ?? ""),
    );
  }

  it("Pix pendente no prazo: mostra número e valor, e 'Ver e pagar' leva ao pedido", async () => {
    bancoDevolve([linha()]);
    await montarAviso();

    expect(alvo.textContent).toContain(
      "Você tem um pedido aguardando pagamento",
    );
    expect(alvo.textContent).toContain("#0ABC12");
    expect(alvo.textContent).toContain(formatCurrency(129.9));
    // Quem já pagou não paga de novo: o aviso diz isso.
    expect(alvo.textContent).toMatch(/já pagou, não pague de novo/);

    const verEPagar = botao(/Ver e pagar/);
    expect(verEPagar).toBeDefined();
    act(() => {
      verEPagar?.click();
    });
    expect(navegar).toHaveBeenCalledWith("order-details", ID_A);
    // Um pedido só: nada de "ver todos".
    expect(botao(/Ver todos/)).toBeUndefined();
  });

  it("lê do banco só os pedidos cobráveis DESTA conta", async () => {
    bancoDevolve([linha()]);
    await montarAviso();

    const consulta = h.consultas.find((c) => c.tabela === "marketplace_orders");
    expect(consulta).toBeDefined();
    const eqs = consulta?.chamadas
      .filter(([m]) => m === "eq")
      .map(([, args]) => args);
    const ins = consulta?.chamadas
      .filter(([m]) => m === "in")
      .map(([, args]) => args);
    expect(eqs).toContainEqual(["user_id", "conta-1"]);
    expect(ins).toContainEqual([
      "status",
      [...STATUS_QUE_PODEM_RETOMAR_PAGAMENTO],
    ]);
    expect(ins).toContainEqual(["payment_status", ["aguardando", "recusado"]]);
  });

  it.each([
    ["pago", { payment_status: "pago" }],
    ["cancelado", { status: "cancelled", payment_status: "aguardando" }],
    ["vencido pelo banco", { payment_status: "expirado" }],
    ["pagamento na entrega", { payment_status: null }],
  ])("%s: sem aviso", async (_nome, parcial) => {
    bancoDevolve([linha(parcial as Partial<Linha>)]);
    await montarAviso();

    expect(alvo.textContent).not.toContain("aguardando pagamento");
    expect(botao(/Ver e pagar/)).toBeUndefined();
  });

  // 02/12/2026 — caça "relógio do aparelho errado" (L6-19): celular 30 min ou
  // 2 h adiantado via `Date.now() >= expires_at` e escondia o único atalho de
  // retorno ao Pix/cartão enquanto o pedido ainda estava `pending` no banco.
  it.each([
    ["30 min adiantado", 30 * 60_000],
    ["2 h adiantado", 120 * 60_000],
  ])(
    "relógio do aparelho %s (expires_at no passado local, banco ainda pending/aguardando): mantém o aviso",
    async (_rotulo, adiantamentoMs) => {
      bancoDevolve([
        linha({
          expires_at: new Date(Date.now() - adiantamentoMs).toISOString(),
        }),
      ]);
      await montarAviso();

      expect(alvo.textContent).toContain(
        "Você tem um pedido aguardando pagamento",
      );
      expect(alvo.textContent).toContain("#0ABC12");
      const verEPagar = botao(/Ver e pagar/);
      expect(verEPagar).toBeDefined();
      act(() => {
        verEPagar?.click();
      });
      expect(navegar).toHaveBeenCalledWith("order-details", ID_A);
    },
  );

  it("cartão recusado com o pedido ainda pendente: avisa (a mesma regra do Retomar pagamento)", async () => {
    bancoDevolve([linha({ payment_status: "recusado" })]);
    await montarAviso();

    expect(alvo.textContent).toContain(
      "Você tem um pedido aguardando pagamento",
    );
  });

  it("dois pedidos aguardando fora de ordem: 'Ver e pagar' abre o mais recente", async () => {
    bancoDevolve([
      linha({ id: ID_A, created_at: "2026-11-27T10:00:00Z" }),
      linha({ id: ID_B, total: 50, created_at: "2026-11-27T10:05:00Z" }),
    ]);
    await montarAviso();

    const verEPagar = botao(/Ver e pagar/);
    expect(verEPagar).toBeDefined();
    act(() => {
      verEPagar?.click();
    });
    expect(navegar).toHaveBeenCalledWith("order-details", ID_B);
    expect(alvo.textContent).toContain("#0DEF34");
    expect(alvo.textContent).not.toContain("#0ABC12");
    const verTodos = botao(/Ver todos/);
    expect(verTodos).toBeDefined();
    act(() => {
      verTodos?.click();
    });
    expect(navegar).toHaveBeenCalledWith("orders");
  });

  it("erro de rede: sem aviso e sem quebrar a tela", async () => {
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    expect(alvo.textContent).not.toContain("aguardando pagamento");

    h.resposta = () =>
      Promise.resolve({ data: null, error: { message: "erro do banco" } });
    await act(async () => {
      raiz.unmount();
    });
    raiz = createRoot(alvo);
    await montarAviso();
    expect(alvo.textContent).not.toContain("aguardando pagamento");
  });

  // 02/12/2026 — rede ruim. O aviso é a rede de proteção de quem pagou o Pix no
  // banco: uma leitura que falha NÃO pode apagar o que já está na tela, e a
  // leitura tem de ser tentada de novo quando a rede volta.
  function voltarAFicarVisivel() {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    return act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  }

  it("a leitura falha por rede com o aviso já na tela: o aviso continua", async () => {
    bancoDevolve([linha()]);
    await montarAviso();
    expect(alvo.textContent).toContain("aguardando pagamento");

    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await voltarAFicarVisivel();
    await esperar();

    expect(alvo.textContent).toContain("aguardando pagamento");
    expect(alvo.textContent).toContain("#0ABC12");
  });

  it("trocou a conta e a leitura da nova falhou: o aviso da conta anterior não aparece", async () => {
    bancoDevolve([linha()]);
    await montarAviso();
    expect(alvo.textContent).toContain("aguardando pagamento");

    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    const { AvisoDePedidoAguardandoPagamento } = await import(
      "@/components/ui/custom/AvisoDePedidoAguardandoPagamento"
    );
    await act(async () => {
      raiz.render(
        <AvisoDePedidoAguardandoPagamento
          userId="conta-2"
          onNavigate={navegar}
        />,
      );
    });
    await esperar();

    expect(alvo.textContent).not.toContain("aguardando pagamento");
  });

  it("a rede volta (evento online): relê o banco e o aviso aparece", async () => {
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    expect(alvo.textContent).not.toContain("aguardando pagamento");

    bancoDevolve([linha()]);
    await act(async () => {
      globalThis.dispatchEvent(new Event("online"));
    });
    await esperar();

    expect(alvo.textContent).toContain("aguardando pagamento");
  });

  it("a leitura falhou e a rede voltou sozinha: tenta de novo em segundos e o aviso aparece", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    expect(alvo.textContent).not.toContain("aguardando pagamento");

    bancoDevolve([linha()]);
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    await esperar();

    expect(alvo.textContent).toContain("aguardando pagamento");
  });

  it("rede fora de vez: no máximo 3 retentativas, com espera crescente, sem laço infinito", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    const leituras = () =>
      h.consultas.filter((c) => c.tabela === "marketplace_orders").length;
    expect(leituras()).toBe(1);

    // A primeira espera é de 3 s: 2 s depois ainda não leu de novo.
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    await esperar();
    expect(leituras()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    await esperar();
    expect(leituras()).toBe(2);

    // A espera cresce: 5 s depois da segunda falha ainda não há terceira leitura.
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await esperar();
    expect(leituras()).toBe(2);

    for (let i = 0; i < 6; i++) {
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await esperar();
    }
    // 1 leitura inicial + 3 retentativas, e para.
    expect(leituras()).toBe(4);
  });

  // 02/12/2026 — caça de mutantes: ninguém provava que a VOLTA DA REDE zera a
  // conta das retentativas. Sem o zero, depois de gastar as 3 tentativas o
  // `online` faria UMA leitura e, falhando de novo, o aviso nunca mais tentaria:
  // a pessoa que pagou no banco e perdeu o app ficaria sem a rede de proteção.
  it("gastou as 3 retentativas e a rede volta (online) ainda falhando: a contagem recomeça do 3 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    const leituras = () =>
      h.consultas.filter((c) => c.tabela === "marketplace_orders").length;
    const passar = async (ms: number) => {
      await act(async () => {
        vi.advanceTimersByTime(ms);
      });
      await esperar();
    };

    // Esgota: 1 leitura inicial + retentativas em 3 s, 8 s e 20 s, e para.
    await passar(3_000);
    await passar(8_000);
    await passar(20_000);
    expect(leituras()).toBe(4);
    await passar(120_000);
    expect(leituras()).toBe(4);

    // A rede volta, mas a leitura ainda falha: é uma leitura nova...
    await act(async () => {
      globalThis.dispatchEvent(new Event("online"));
    });
    await esperar();
    expect(leituras()).toBe(5);

    // ...e a contagem recomeçou: a 1ª retentativa volta em 3 s (não em nunca).
    await passar(2_000);
    expect(leituras()).toBe(5);
    await passar(1_000);
    expect(leituras()).toBe(6);
    // A espera também recomeçou do começo: a 2ª só depois de 8 s.
    await passar(7_000);
    expect(leituras()).toBe(6);
    await passar(1_000);
    expect(leituras()).toBe(7);
  });

  it("desmontou durante a espera da retentativa: nenhuma leitura depois", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    const leituras = () =>
      h.consultas.filter((c) => c.tabela === "marketplace_orders").length;
    expect(leituras()).toBe(1);

    await act(async () => {
      raiz.unmount();
    });
    // O afterEach desmonta a raiz de novo: dá a ele uma raiz viva.
    raiz = createRoot(alvo);
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await esperar();
    }
    expect(leituras()).toBe(1);
  });

  it("a rede volta durante a espera da retentativa: lê uma vez só, a espera pendente não lê por cima", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    h.resposta = () => Promise.reject(new TypeError("Failed to fetch"));
    await montarAviso();
    const leituras = () =>
      h.consultas.filter((c) => c.tabela === "marketplace_orders").length;
    expect(leituras()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    bancoDevolve([linha()]);
    await act(async () => {
      globalThis.dispatchEvent(new Event("online"));
    });
    await esperar();
    expect(leituras()).toBe(2);
    expect(alvo.textContent).toContain("aguardando pagamento");

    // Os 3 s da espera antiga já passaram e nada leu por cima.
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await esperar();
    }
    expect(leituras()).toBe(2);
  });

  it("a aba voltou a ficar OCULTA (visibilitychange): não lê o banco", async () => {
    bancoDevolve([linha()]);
    await montarAviso();
    const leituras = () =>
      h.consultas.filter((c) => c.tabela === "marketplace_orders").length;
    expect(leituras()).toBe(1);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    try {
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await esperar();
      expect(leituras()).toBe(1);
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
    }
  });

  it("voltar à aba depois de pagar: relê o banco e o aviso some", async () => {
    bancoDevolve([linha()]);
    await montarAviso();
    expect(alvo.textContent).toContain("aguardando pagamento");

    bancoDevolve([linha({ payment_status: "pago", status: "processing" })]);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await esperar();

    expect(alvo.textContent).not.toContain("aguardando pagamento");
  });

  it("horário de expires_at passa no relógio local com a tela aberta: não some pelo relógio, só quando o banco expirar e reler", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    bancoDevolve([
      linha({ expires_at: new Date(Date.now() + 60_000).toISOString() }),
    ]);
    await montarAviso();
    expect(alvo.textContent).toContain("aguardando pagamento");

    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    // Relógio local não derruba o aviso enquanto o servidor não mudou o status.
    expect(alvo.textContent).toContain("aguardando pagamento");

    // Quando o servidor expira o pedido e a cliente volta à aba, aí sim some.
    bancoDevolve([linha({ payment_status: "expirado", status: "cancelled" })]);
    await voltarAFicarVisivel();
    await esperar();
    expect(alvo.textContent).not.toContain("aguardando pagamento");
  });

  it("fora de vista (ativo = false): não consulta o banco", async () => {
    bancoDevolve([linha()]);
    await montarAviso(false);
    expect(h.consultas).toHaveLength(0);
    expect(alvo.textContent).not.toContain("aguardando pagamento");
  });

  it("visitante (sem conta): nenhuma consulta e nenhum aviso", async () => {
    h.usuario = null;
    bancoDevolve([linha()]);
    await montarPortaDaConta();
    expect(h.consultas).toHaveLength(0);
    expect(alvo.textContent).toBe("");
  });

  it("cliente logada pela porta da conta: carrega o aviso sob demanda e mostra", async () => {
    bancoDevolve([linha()]);
    await montarPortaDaConta();
    expect(alvo.textContent).toContain(
      "Você tem um pedido aguardando pagamento",
    );
  });
});
