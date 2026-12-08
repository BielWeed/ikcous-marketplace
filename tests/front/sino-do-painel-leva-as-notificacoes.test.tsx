// @vitest-environment jsdom
//
// O sino do cabeçalho do painel (AdminLayout.tsx, bloco "Right:
// Notifications") passa a ter UM destino só: a tela de Notificações do
// lojista, onde os avisos ficam listados. O sino é a porta da tela; não é
// mais um atalho que adivinha qual alerta o lojista quis ver.
//
// ATENCAO: este arquivo SUBSTITUI `sino-do-painel-leva-onde-o-alerta-aponta
// .test.tsx`, que foi apagado de proposito. Aquele teste prendia o
// comportamento ANTIGO — a escada `pedido > pergunta > push`, em que o
// clique escolhia entre tres telas conforme o que estivesse pendente. A
// escada existia porque nao havia tela de notificacoes: o sino tinha de
// chutar um destino. Agora ha, e chutar virou defeito. O teste antigo nao
// estava errado nem incomodo — ele descrevia com precisao um comportamento
// que deixou de ser o desejado, e por isso saiu junto com ele.
//
// Os dois primeiros casos sao o par que prova que a escada foi REMOVIDA, e
// nao rearrumada: com pedido pendente e com absolutamente nada pendente, o
// destino e o MESMO. Qualquer escada que sobreviva, em qualquer ordem,
// derruba um dos dois.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FILTRO_POSTGREST_PAGAMENTO_NA_ENTREGA,
  inicioDaJanelaDeRecebimento,
} from "@/lib/recebimentos-por-marcar";

// Reatribuiveis por caso: cada contagem alimenta um degrau da escada antiga,
// e e variando as tres que se prova que nenhum degrau sobrou.
let PEDIDOS_PENDENTES = 0;
let PERGUNTAS_PENDENTES = 0;
let AVALIACOES_SEM_RESPOSTA = 0;
let DEVOLUCOES_SOLICITADAS = 0;
let DEVOLUCOES_EM_OUTROS_ESTADOS = 0;
let FALHA_DEVOLUCOES: "erro" | "resposta-invalida" | null = null;
// Pedidos de privacidade ainda abertos (14/10/2026): quinta fonte do sino.
let PRIVACIDADE_ABERTOS = 0;
let FALHA_PRIVACIDADE: "erro" | "sem-numero" | null = null;
// Filtros pedidos à tabela de privacidade: a contagem tem de ser só dos ABERTOS.
const FILTROS_DA_PRIVACIDADE: Array<[string, unknown]> = [];

// Pedidos ENTREGUES, pagos na entrega, sem recebimento marcado (14/10/2026):
// a consulta nova do sino, em `marketplace_orders`, distinguida da dos
// pedidos pendentes pelo `.eq("status", "delivered")`.
let RECEBIMENTOS_POR_MARCAR = 0;
let TOTAIS_ZERADOS: {
  id: string;
  total: number;
  subtotal: number;
  discount: number;
  shipping: number;
}[] = [];
// Politica de devolucao da loja (15/10/2026): a janela do sino segue o prazo
// dela. `null` = a leitura nao trouxe nada (cai em 365 dias).
let POLITICA_DA_LOJA: unknown = null;
const FILTROS_DE_RECEBIMENTO: Array<[string, ...unknown[]]> = [];

/** Duble do query builder de contagem do Supabase (`head: true`). */
function criarContagemBuilder(contagem: number, tabela = "") {
  const builder: any = {};
  const calls: Array<[string, ...unknown[]]> = [];
  const ehRecebimento = () =>
    calls.some(
      (c) => c[0] === "eq" && c[1] === "status" && c[2] === "delivered",
    );
  const passa = (nome: string) =>
    vi.fn((...args: unknown[]) => {
      calls.push([nome, ...args]);
      return builder;
    });
  builder.select = vi.fn(() => builder);
  builder.maybeSingle = vi.fn(() =>
    Promise.resolve({ data: POLITICA_DA_LOJA, error: null }),
  );
  builder.in = vi.fn(() => builder);
  builder.or = passa("or");
  builder.is = passa("is");
  builder.eq = vi.fn((coluna: string, valor: unknown) => {
    calls.push(["eq", coluna, valor]);
    if (tabela === "pedidos_de_privacidade") {
      FILTROS_DA_PRIVACIDADE.push([coluna, valor]);
    }
    return builder;
  });
  builder.gte = passa("gte");
  builder.order = passa("order");
  builder.range = passa("range");
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase — mesmo padrão de dashboard-escuta-a-tabela-certa e admin-layout-cracha-pedidos-pendentes.
  builder.then = (resolve: any, reject?: any) => {
    if (tabela === "pedidos_de_privacidade" && FALHA_PRIVACIDADE) {
      return Promise.resolve(
        FALHA_PRIVACIDADE === "erro"
          ? { count: null, error: new Error("falha simulada") }
          : { count: null, error: null },
      ).then(resolve, reject);
    }
    if (ehRecebimento()) {
      FILTROS_DE_RECEBIMENTO.push(...calls);
      if (calls.some((c) => c[0] === "eq" && c[1] === "total" && c[2] === 0)) {
        return Promise.resolve({
          data: TOTAIS_ZERADOS,
          error: null,
        }).then(resolve, reject);
      }
      return Promise.resolve({
        count: RECEBIMENTOS_POR_MARCAR,
        error: null,
      }).then(resolve, reject);
    }
    return Promise.resolve({ count: contagem, error: null }).then(
      resolve,
      reject,
    );
  };
  return builder;
}

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    // A contagem depende da TABELA: sem separar, o caso da avaliacao mediria
    // a contagem de pedidos e passaria com o codigo errado.
    from: vi.fn((tabela: string) =>
      criarContagemBuilder(
        tabela === "reviews"
          ? AVALIACOES_SEM_RESPOSTA
          : tabela === "pedidos_de_privacidade"
            ? PRIVACIDADE_ABERTOS
            : PEDIDOS_PENDENTES,
        tabela,
      ),
    ),
    rpc: vi.fn((nome: string) => {
      if (nome === "admin_desistencias_listar") {
        return Promise.resolve({ data: { total: 0, itens: [] }, error: null });
      }
      return Promise.resolve(
        nome === "admin_devolucoes_listar"
          ? {
              data: FALHA_DEVOLUCOES
                ? null
                : {
                    total: DEVOLUCOES_SOLICITADAS,
                    itens: [],
                    contagem: {
                      solicitada: DEVOLUCOES_SOLICITADAS,
                      aprovada: DEVOLUCOES_EM_OUTROS_ESTADOS,
                      em_transito: DEVOLUCOES_EM_OUTROS_ESTADOS,
                      recebida: DEVOLUCOES_EM_OUTROS_ESTADOS,
                    },
                  },
              error:
                FALHA_DEVOLUCOES === "erro"
                  ? new Error("falha simulada")
                  : null,
            }
          : {
              data: { total_count: PERGUNTAS_PENDENTES },
              error: null,
            },
      );
    }),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/hooks/useOnlineStatus", async (importOriginal) => {
  const diagnostico = {
    isOffline: false,
    latency: 0,
    quality: "excellent",
  } as const;
  return {
    ...(await importOriginal<typeof import("@/hooks/useOnlineStatus")>()),
    useConnectionDiagnostics: () => diagnostico,
  };
});

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos vizinhos deste diretório.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Espera até `condicao()` ficar verdadeira — mesmo helper usado em
 * admin-layout-cracha-pedidos-pendentes.test.tsx. */
async function esperarAte(
  condicao: () => boolean,
  { timeoutMs = 2000, passoMs = 20 } = {},
) {
  await act(async () => {
    const inicio = Date.now();
    while (!condicao()) {
      if (Date.now() - inicio > timeoutMs) {
        throw new Error(
          `esperarAte: condição não ficou verdadeira em ${timeoutMs}ms`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, passoMs));
    }
  });
}

describe("AdminLayout — o sino abre as Notificações do lojista", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-17T15:00:00-03:00"));
    PEDIDOS_PENDENTES = 0;
    PERGUNTAS_PENDENTES = 0;
    AVALIACOES_SEM_RESPOSTA = 0;
    DEVOLUCOES_SOLICITADAS = 0;
    DEVOLUCOES_EM_OUTROS_ESTADOS = 0;
    FALHA_DEVOLUCOES = null;
    PRIVACIDADE_ABERTOS = 0;
    FALHA_PRIVACIDADE = null;
    FILTROS_DA_PRIVACIDADE.length = 0;
    RECEBIMENTOS_POR_MARCAR = 0;
    TOTAIS_ZERADOS = [];
    POLITICA_DA_LOJA = null;
    FILTROS_DE_RECEBIMENTO.length = 0;
    vi.clearAllMocks();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Monta o painel e devolve o `onNavigate` espiao e o botao do sino. */
  async function montarPainel() {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    const onNavigate = vi.fn();

    await act(async () => {
      raiz.render(
        <AdminLayout currentView="admin-dashboard" onNavigate={onNavigate}>
          <div />
        </AdminLayout>,
      );
    });

    // O botão do sino é o envoltório de 44px (A3); o `size-7` agora mora no
    // círculo de dentro. O cabeçalho é o do celular — a lateral tem outra porta.
    const sino = hospedeiro.querySelector(
      'header button[aria-label^="Notificações"]',
    );
    expect(sino).toBeTruthy();
    return { onNavigate, sino: sino as HTMLButtonElement };
  }

  /** Espera a busca inicial das contagens ter respondido. */
  async function esperarContagensChegarem() {
    const { supabase } = await import("@/lib/supabase");
    await esperarAte(() => (supabase.rpc as any).mock.calls.length > 0);
    // Um flush a mais: a RPC ter sido CHAMADA nao e a resposta ter virado
    // estado. Sem ele o clique mediria a tela antes de o cracha existir.
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("mantém Notificações acima das abas e Perfil no rodapé do computador", async () => {
    const { onNavigate } = await montarPainel();
    await esperarContagensChegarem();
    const lateral = hospedeiro.querySelector("aside")!;
    const nav = lateral.querySelector("nav")!;
    const botoes = [...nav.querySelectorAll("button")];
    const sino = nav.querySelector<HTMLButtonElement>(
      'button[aria-label^="Notificações"]',
    )!;
    expect(botoes.slice(0, 3).map((botao) => botao.textContent)).toEqual([
      "Vender",
      "Notificações",
      "Início",
    ]);
    expect(botoes[1]).toBe(sino);
    const perfil = [
      ...lateral.querySelectorAll<HTMLButtonElement>("footer button"),
    ].find((botao) => botao.textContent?.trim() === "Voltar ao perfil")!;
    expect(perfil).toBeTruthy();
    expect(sino.textContent).toBe("Notificações");
    await act(async () => perfil.click());
    await act(async () => sino.click());
    expect(onNavigate.mock.calls).toEqual([
      ["profile"],
      ["admin-notifications"],
    ]);
  });

  it("com pedido pendente, o sino abre as Notificações — não a lista de Pedidos", async () => {
    PEDIDOS_PENDENTES = 3;
    PERGUNTAS_PENDENTES = 5;

    const { onNavigate, sino } = await montarPainel();

    // Espera a contagem aparecer no cracha da nav: e a prova de que a busca
    // inicial rodou e a escada antiga TERIA escolhido "admin-orders" aqui.
    const botaoPedidos = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Pedidos"),
    );
    expect(botaoPedidos).toBeTruthy();
    await esperarAte(
      () =>
        botaoPedidos?.textContent?.includes(String(PEDIDOS_PENDENTES)) ?? false,
    );

    await act(async () => {
      sino.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    expect(onNavigate).toHaveBeenCalledWith("admin-notifications");
  });

  it("sem nada pendente, o sino abre O MESMO lugar — a escada não foi rearrumada", async () => {
    const { onNavigate, sino } = await montarPainel();
    await esperarContagensChegarem();

    await act(async () => {
      sino.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    // Este caso e o de cima sao um par: com alerta e sem alerta, o MESMO
    // destino. Uma escada rearrumada passaria em um deles; nenhuma passa nos
    // dois.
    expect(onNavigate).toHaveBeenCalledWith("admin-notifications");
  });

  it("nenhum destino antigo do sino é chamado — nem Push, nem Pedidos, nem Perguntas", async () => {
    PEDIDOS_PENDENTES = 2;
    PERGUNTAS_PENDENTES = 7;
    AVALIACOES_SEM_RESPOSTA = 1;

    const { onNavigate, sino } = await montarPainel();
    await esperarContagensChegarem();

    await act(async () => {
      sino.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    // Controle negativo com TODAS as contagens acesas: qualquer degrau da
    // escada que tenha sobrevivido acende um destes tres.
    expect(onNavigate).not.toHaveBeenCalledWith("admin-push");
    expect(onNavigate).not.toHaveBeenCalledWith("admin-orders");
    expect(onNavigate).not.toHaveBeenCalledWith("admin-qa");
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("só com avaliação sem resposta, a bolinha vermelha do sino acende", async () => {
    AVALIACOES_SEM_RESPOSTA = 4;

    const { sino } = await montarPainel();

    // Pedido e pergunta em ZERO de proposito: se a bolinha continuasse
    // olhando so os dois, este caso ficaria apagado e o lojista teria uma
    // avaliacao esperando com o sino sem alerta nenhum.
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.querySelector("span")).toBeTruthy();
  });
  it("no computador, a barra lateral tem porta para as Notificações", async () => {
    const { onNavigate } = await montarPainel();

    // A `<aside>` e a barra lateral do computador: ela nasce com
    // `hidden ... lg:flex`, ou seja, so existe a partir de 1024px. O sino
    // mora no cabecalho `lg:hidden`, que e o OPOSTO — entao uma porta que so
    // exista no sino deixa esta tela inalcancavel no computador. Foi
    // exatamente esse o defeito que a revisao de contexto limpo pegou: zero
    // portas visiveis acima de 1024px.
    const barraLateral = hospedeiro.querySelector("aside");
    expect(barraLateral).toBeTruthy();

    const porta = Array.from(
      (barraLateral as HTMLElement).querySelectorAll("button"),
    ).find((b) => b.textContent?.includes("Notificações"));
    expect(porta).toBeTruthy();

    await act(async () => {
      (porta as HTMLButtonElement).dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    expect(onNavigate).toHaveBeenCalledWith("admin-notifications");
  });

  it("só com pergunta sem resposta, a bolinha vermelha do sino acende", async () => {
    PERGUNTAS_PENDENTES = 6;

    const { sino } = await montarPainel();

    // Este caso veio do teste apagado e voltou de proposito: sem ele, apagar
    // `pendingQuestionsCount > 0` da condicao da bolinha passa na suite
    // inteira, e o lojista fica com pergunta esperando e o sino apagado.
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.querySelector("span")).toBeTruthy();

    // O dible de `rpc` ignora os argumentos: com `p_filter: "all"` a bolinha
    // acenderia por toda pergunta ja respondida e o caso acima seguiria verde.
    const { supabase } = await import("@/lib/supabase");
    expect(supabase.rpc).toHaveBeenCalledWith("get_admin_questions_paged", {
      p_search: "",
      p_filter: "pending",
      p_page: 0,
      p_page_size: 1,
    });
  });

  it("só com pedido entregue sem recebimento marcado, a bolinha acende — e a consulta é a mesma regra da lista", async () => {
    RECEBIMENTOS_POR_MARCAR = 2;

    const { sino } = await montarPainel();

    // Tudo mais em ZERO de proposito: se a bolinha nao olhasse a fonte nova,
    // a lojista teria cliente impedida de pedir devolucao e o sino apagado.
    await esperarAte(() => sino.querySelector("span") !== null);
    expect(sino.querySelector("span")).toBeTruthy();
    expect(FILTROS_DE_RECEBIMENTO).toContainEqual([
      "eq",
      "status",
      "delivered",
    ]);
    expect(FILTROS_DE_RECEBIMENTO).toContainEqual([
      "or",
      FILTRO_POSTGREST_PAGAMENTO_NA_ENTREGA,
    ]);
    expect(FILTROS_DE_RECEBIMENTO).toContainEqual([
      "is",
      "payment_status",
      null,
    ]);
    const gte = FILTROS_DE_RECEBIMENTO.find((f) => f[0] === "gte");
    expect(gte?.[1]).toBe("updated_at");
    // Sem configuracao da loja a janela e o teto do banco: 365 dias (o aviso
    // pode sobrar, nunca some para quem tem prazo longo).
    expect(gte?.[2]).toBe(inicioDaJanelaDeRecebimento(Date.now(), 365));
  });

  it("a bolinha ignora só o pedido zerado com a conta batendo", async () => {
    RECEBIMENTOS_POR_MARCAR = 1;
    const brinde = {
      id: "brinde",
      total: 0,
      subtotal: 90,
      discount: 90,
      shipping: 0,
    };
    TOTAIS_ZERADOS = [brinde];
    const { sino } = await montarPainel();
    await esperarContagensChegarem();
    expect(sino.querySelector("span")).toBeNull();

    TOTAIS_ZERADOS = [{ ...brinde, discount: 0 }];
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(sino.querySelector("span")).not.toBeNull();
  });

  it("a janela da bolinha segue o prazo de devolucao que a loja configurou", async () => {
    RECEBIMENTOS_POR_MARCAR = 2;
    POLITICA_DA_LOJA = { prazo_vicio_dias: 180 };

    const { sino } = await montarPainel();

    await esperarAte(() => sino.querySelector("span") !== null);
    const gte = FILTROS_DE_RECEBIMENTO.find((f) => f[0] === "gte");
    expect(gte?.[1]).toBe("updated_at");
    expect(gte?.[2]).toBe(inicioDaJanelaDeRecebimento(Date.now(), 180));
  });

  it("salvar outro prazo de devolucao recalcula o sino sem recarregar", async () => {
    RECEBIMENTOS_POR_MARCAR = 2;
    POLITICA_DA_LOJA = { prazo_vicio_dias: 90 };
    const { sino } = await montarPainel();
    await esperarAte(() => sino.querySelector("span") !== null);
    const cortes = () =>
      FILTROS_DE_RECEBIMENTO.filter((f) => f[0] === "gte").map((f) => f[2]);
    expect(cortes().at(-1)).toBe(inicioDaJanelaDeRecebimento(Date.now(), 90));

    // A lojista salva 30 dias em Configuracoes (o painel avisa por evento).
    POLITICA_DA_LOJA = { prazo_vicio_dias: 30 };
    await act(async () => {
      window.dispatchEvent(new Event("admin:recontar-avisos"));
    });
    await esperarAte(
      () => cortes().at(-1) === inicioDaJanelaDeRecebimento(Date.now(), 30),
    );
    expect(cortes().at(-1)).toBe(inicioDaJanelaDeRecebimento(Date.now(), 30));
  });

  it("com tudo zerado, a bolinha do sino fica APAGADA", async () => {
    const { sino } = await montarPainel();
    await esperarContagensChegarem();

    // Controle negativo da bolinha: os outros casos so provam que ela ACENDE.
    // Uma bolinha acesa sem condicao nenhuma passaria em todos eles.
    expect(sino.querySelector("span")).toBeNull();
    expect(hospedeiro.querySelector("aside .admin-lateral-aviso")).toBeNull();
  });

  it("só com devolução solicitada, acende o sino e o aviso da barra lateral", async () => {
    DEVOLUCOES_SOLICITADAS = 2;
    const { sino } = await montarPainel();
    await esperarContagensChegarem();

    expect(sino.querySelector("span")).not.toBeNull();
    const porta = Array.from(hospedeiro.querySelectorAll("aside button")).find(
      (b) => b.textContent?.includes("Notificações"),
    );
    expect(porta).toBeTruthy();
    expect(
      porta?.querySelector('.admin-lateral-aviso[aria-hidden="true"]'),
    ).toBeTruthy();
    const { supabase } = await import("@/lib/supabase");
    expect(supabase.rpc).toHaveBeenCalledWith("admin_devolucoes_listar", {
      p_status: "solicitada",
      p_limite: 1,
    });
  });

  it("devoluções aprovadas, em trânsito ou recebidas não acendem o sino", async () => {
    DEVOLUCOES_EM_OUTROS_ESTADOS = 3;
    const { sino } = await montarPainel();
    await esperarContagensChegarem();
    expect(sino.querySelector("span")).toBeNull();
  });

  it.each(["erro", "resposta-invalida"] as const)(
    "acende por dúvida quando a consulta de devoluções retorna %s e apaga ao recuperar",
    async (falha) => {
      FALHA_DEVOLUCOES = falha;
      const { sino } = await montarPainel();
      await esperarContagensChegarem();
      expect(sino.querySelector("span")).not.toBeNull();

      FALHA_DEVOLUCOES = null;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(sino.querySelector("span")).toBeNull();
    },
  );

  it("só com pedido de privacidade aberto, acende o sino e o aviso da barra lateral — contando só os ABERTOS", async () => {
    PRIVACIDADE_ABERTOS = 2;
    const { sino } = await montarPainel();
    await esperarContagensChegarem();

    expect(sino.querySelector("span")).not.toBeNull();
    const porta = Array.from(hospedeiro.querySelectorAll("aside button")).find(
      (b) => b.textContent?.includes("Notificações"),
    );
    expect(
      porta?.querySelector('.admin-lateral-aviso[aria-hidden="true"]'),
    ).toBeTruthy();
    // Sem este filtro a bolinha ficaria acesa para sempre depois de a loja
    // responder todos os pedidos.
    expect(FILTROS_DA_PRIVACIDADE).toContainEqual(["situacao", "aberto"]);
  });

  it("pedido de privacidade já respondido (zero abertos) não acende o sino", async () => {
    PRIVACIDADE_ABERTOS = 0;
    const { sino } = await montarPainel();
    await esperarContagensChegarem();
    expect(sino.querySelector("span")).toBeNull();
  });

  it.each(["erro", "sem-numero"] as const)(
    "acende por dúvida quando a leitura dos pedidos de privacidade falha (%s) e apaga ao recuperar",
    async (falha) => {
      FALHA_PRIVACIDADE = falha;
      const { sino } = await montarPainel();
      await esperarContagensChegarem();
      expect(sino.querySelector("span")).not.toBeNull();

      FALHA_PRIVACIDADE = null;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(sino.querySelector("span")).toBeNull();
    },
  );

  it("apaga quando a última devolução solicitada sai da pendência ao voltar ao painel", async () => {
    DEVOLUCOES_SOLICITADAS = 1;
    const { sino } = await montarPainel();
    await esperarContagensChegarem();
    expect(sino.querySelector("span")).not.toBeNull();

    DEVOLUCOES_SOLICITADAS = 0;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(sino.querySelector("span")).toBeNull();
  });
});
