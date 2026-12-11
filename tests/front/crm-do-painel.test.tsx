// @vitest-environment jsdom
// A geometria do carrossel é verificada à parte; esta suíte verifica dados/navegação.
vi.mock("embla-carousel-react", () => ({
  default: () => [vi.fn(), undefined],
}));
//
// Dashboard CRM (rota `admin-crm`, 26/09/2026). Monta a tela de verdade com
// o Supabase dublado e prova:
//   - os chips de período chamam `crm_visao` com as datas certas (fuso de
//     São Paulo, relógio fixo);
//   - as abas trocam de painel (Visão geral → Clientes → Canais → Funil);
//   - na aba Clientes, `crm_clientes` recebe segmento/paginação, cada linha
//     tem o WhatsApp com o texto do segmento e "Ver cliente" abre a ficha;
//   - o funil/pipeline leva à tela de Pedidos.
// Os blocos do dashboard antigo (gráficos) são dublados: o assunto aqui é
// a casca nova do CRM. O carrossel "Métricas principais" (KpiSummaryCards)
// saiu da tela em 28/09/2026 — não existe mais para dublar.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  respostas: new Map<string, { data: unknown; error: unknown }>(),
  aoMudarPedido: null as null | (() => void),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args?: unknown) => {
      h.rpc(nome, args);
      return Promise.resolve(
        h.respostas.get(nome) ?? { data: null, error: null },
      );
    },
    channel: () => {
      const canal: Record<string, unknown> = {
        on: (_: string, filtro: { table: string }, callback: () => void) => {
          if (filtro.table === "marketplace_orders") {
            h.aoMudarPedido = callback;
            canal.escutaPedidos = true;
          }
          return canal;
        },
        subscribe: () => canal,
      };
      return canal;
    },
    // Remover o canal de pedidos desliga de verdade a escuta: quem sai de cena
    // não pode mais receber o evento.
    removeChannel: (canal: Record<string, unknown>) => {
      if (canal.escutaPedidos) h.aoMudarPedido = null;
    },
  },
}));

vi.mock("@/components/layouts/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/views/admin/AdminCouponsView", () => ({
  AdminCouponsView: () => <p>Cupons fictícios</p>,
}));
vi.mock("@/views/admin/AdminCustomersView", () => ({
  AdminCustomersView: () => <p>Clientes fictícios</p>,
}));
vi.mock("@/views/admin/AdminUserDetailView", () => ({
  AdminUserDetailView: ({ onBack }: { onBack: () => void }) => (
    <button type="button" onClick={onBack}>
      Voltar da ficha
    </button>
  ),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn().mockResolvedValue(null),
    fetchCategoryAnalytics: vi.fn().mockResolvedValue(null),
    stats: null,
    categoryData: null,
    error: null,
    categoryError: null,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "adm-1" } }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja do Gabriel" } }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/components/admin/dashboard/OperationalPerformanceChart", () => ({
  OperationalPerformanceChart: () => null,
}));
vi.mock("@/components/admin/dashboard/StrategicIntelligenceBlocks", () => ({
  StrategicIntelligenceBlocks: () => null,
}));
vi.mock("@/components/admin/dashboard/TopProductsList", () => ({
  TopProductsList: () => null,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VISAO = {
  kpis: {
    receita: 5000,
    receita_anterior: 4000,
    pedidos: 40,
    pedidos_anterior: 50,
    ticket_medio: 125,
    ticket_medio_anterior: 80,
    clientes_compradores: 30,
    clientes_novos: 6,
    taxa_recompra: 0.333,
    receita_recorrente_pct: 0.58,
    ltv_medio: 410,
    receita_em_risco: 2200,
    taxa_devolucao: 0.025,
  },
  canais: [
    { canal: "presencial", receita: 2000, pedidos: 25, ticket_medio: 80 },
    { canal: "online", receita: 3000, pedidos: 15, ticket_medio: 200 },
  ],
  formas: [
    { forma: "pix", receita: 3500, pedidos: 20 },
    // Valor REAL de fin__forma_do_pedido — nunca "cash" (achado N2 da
    // re-revisão).
    { forma: "dinheiro", receita: 1500, pedidos: 20 },
  ],
  funil: {
    // Sempre null no banco de verdade (`crm_visao` nunca mede isso hoje) —
    // é o formato REAL que faz a nota "ainda não são medidos" aparecer.
    visitas: null,
    produtos_vistos: null,
    carrinhos: 120,
    pedidos_criados: 60,
    pedidos_pagos: 40,
  },
  pipeline: [
    { status: "processing", quantidade: 3, mais_antigo_em: null },
    { status: "pending", quantidade: 2, mais_antigo_em: null },
  ],
  segmentos: [
    { segmento: "campeoes", clientes: 4, receita: 1800 },
    { segmento: "em_risco", clientes: 2, receita: 2200 },
  ],
};

const CLIENTES = {
  total: 2,
  clientes: [
    {
      chave: "u-1",
      user_id: "u-1",
      nome: "Ana Souza",
      whatsapp: "(11) 98765-4321",
      pedidos: 6,
      receita: 900,
      dias_sem_comprar: 12,
      segmento: "campeoes",
      canal_preferido: "online",
    },
    {
      chave: "92999990000",
      user_id: null,
      nome: "Bruno do Balcão",
      whatsapp: "92999990000",
      pedidos: 1,
      receita: 80,
      dias_sem_comprar: 200,
      segmento: "em_risco",
      canal_preferido: "presencial",
    },
  ],
};

const texto = (el: Element | null) =>
  (el?.textContent ?? "").replace(/\u00a0/g, " ");

async function esperarAte(condicao: () => boolean, timeoutMs = 3000) {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > timeoutMs) {
      throw new Error(
        `esperarAte: não aconteceu em ${timeoutMs}ms — corpo: ${texto(document.body).slice(0, 400)}`,
      );
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

function botao(raiz: HTMLElement, alvo: string) {
  const achado = Array.from(raiz.querySelectorAll("button")).find(
    (b) => texto(b).trim() === alvo || texto(b).includes(alvo),
  );
  if (!achado) throw new Error(`botão "${alvo}" não encontrado`);
  return achado;
}

function chamadasDe(nome: string) {
  return h.rpc.mock.calls.filter(([n]) => n === nome).map(([, args]) => args);
}

describe("Dashboard CRM", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const onNavigate = vi.fn();
  const scrollToOriginal = HTMLElement.prototype.scrollTo;

  // O CRM entra no AdminArea por lazyWithPreload: a 1ª carga de cada rodada
  // compila o CRM inteiro (2 a 4 s medidos em 25/11/2026 com a máquina cheia).
  // Isso não é comportamento da tela; sem este aquecimento, a compilação cai
  // dentro dos 3 s do `esperarAte` do 1º teste e ele falha só quando o
  // computador está ocupado. O vi.resetModules() não desfaz a compilação.
  beforeAll(async () => {
    await import("@/components/layouts/AdminArea");
    await import("@/views/admin/AdminCrmView");
  }, 60_000);

  beforeEach(() => {
    // Relógio fixo só no Date (os setTimeout continuam reais): 12h de
    // 26/09/2026 em São Paulo.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-26T15:00:00Z"));
    vi.resetModules();
    HTMLElement.prototype.scrollTo = vi.fn();
    h.aoMudarPedido = null;
    h.rpc.mockClear();
    h.respostas.clear();
    h.respostas.set("crm_visao", { data: VISAO, error: null });
    h.respostas.set("crm_clientes", { data: CLIENTES, error: null });
    onNavigate.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    HTMLElement.prototype.scrollTo = scrollToOriginal;
    vi.useRealTimers();
  });

  async function montar() {
    const { AdminCrmView } = await import("@/views/admin/AdminCrmView");
    await act(async () => {
      raiz.render(<AdminCrmView active={true} onNavigate={onNavigate} />);
    });
    await esperarAte(() => chamadasDe("crm_visao").length >= 1);
  }

  it("ao voltar da ficha conserva aba, período, grupo, busca e página; sair do CRM reinicia", async () => {
    vi.useRealTimers();
    h.respostas.set("crm_clientes", {
      data: { ...CLIENTES, total: 45 },
      error: null,
    });
    const { AdminArea } = await import("@/components/layouts/AdminArea");
    let tela: import("@/types").View = "admin-crm";
    const voltarAntigo = vi.fn();
    const navegar = (nova: import("@/types").View) => {
      tela = nova;
      desenhar();
    };
    const desenhar = () =>
      raiz.render(
        <AdminArea
          currentView={tela}
          onNavigate={navegar}
          selectedProductId="u-1"
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={voltarAntigo}
          backOverride={null}
          isTransitionSupported={true}
        />,
      );
    await act(async () => desenhar());
    await esperarAte(
      () => !!hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    );
    await act(async () => botao(hospedeiro, "7 dias").click());
    await act(async () => botao(hospedeiro, "Clientes").click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    const grupo = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ].find(
      (b) =>
        b.hasAttribute("aria-pressed") && texto(b).includes("Podem não voltar"),
    )!;
    await act(async () => grupo.click());
    const busca = hospedeiro.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(busca, "Ana");
      busca.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Durante a consulta, a paginação não pode usar o total anterior.
    const contador = () =>
      texto(
        hospedeiro.querySelector(
          '[data-testid="paginacao-admin"]:not([aria-busy="true"])',
        ),
      );
    const exibePaginaDois = () => contador().includes("Exibindo 21 - 40 de 45");
    await esperarAte(
      () =>
        chamadasDe("crm_clientes").at(-1)?.p_busca === "Ana" && !!contador(),
    );
    await act(async () => botao(hospedeiro, "Próximo").click());
    await esperarAte(exibePaginaDois);
    expect(chamadasDe("crm_clientes").at(-1)?.p_offset).toBe(20);
    await act(async () => botao(hospedeiro, "Ver cliente").click());
    await esperarAte(() => texto(hospedeiro).includes("Voltar da ficha"));
    await act(async () => botao(hospedeiro, "Voltar da ficha").click());
    expect(voltarAntigo).not.toHaveBeenCalled();
    expect(tela).toBe("admin-crm");
    expect(
      hospedeiro
        .querySelector('[aria-label="Clientes"]')
        ?.getAttribute("aria-selected"),
    ).toBe("true");
    expect(hospedeiro.querySelector<HTMLInputElement>("input")?.value).toBe(
      "Ana",
    );
    expect(chamadasDe("crm_clientes").at(-1)).toMatchObject({
      p_busca: "Ana",
      p_segmento: "em_risco",
      p_offset: 20,
    });
    await esperarAte(exibePaginaDois);
    expect(
      [...hospedeiro.querySelectorAll("button")]
        .find(
          (b) =>
            b.hasAttribute("aria-pressed") &&
            texto(b).includes("Podem não voltar"),
        )
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    // O voltar do navegador muda a rota sem usar o botão interno da ficha.
    await act(async () => navegar("admin-user-detail"));
    await esperarAte(() => texto(hospedeiro).includes("Voltar da ficha"));
    await act(async () => navegar("admin-crm"));
    expect(
      hospedeiro
        .querySelector('[aria-label="Clientes"]')
        ?.getAttribute("aria-selected"),
    ).toBe("true");
    await esperarAte(exibePaginaDois);
    await act(async () => botao(hospedeiro, "Visão").click());
    expect(botao(hospedeiro, "7 dias").getAttribute("aria-pressed")).toBe(
      "true",
    );
    // Navegar para outra seção encerra esta visita; uma abertura nova começa limpa.
    await act(async () => navegar("admin-coupons"));
    await esperarAte(
      () => !hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    );
    await act(async () => navegar("admin-crm"));
    expect(
      hospedeiro
        .querySelector('[aria-label="Visão geral"]')
        ?.getAttribute("aria-selected"),
    ).toBe("true");
    const periodoNovo = hospedeiro.querySelector('[aria-label="Período"]')!;
    expect(
      [...periodoNovo.querySelectorAll("button")]
        .find((b) => texto(b) === "30 dias")
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("Próximo e Anterior levam ao topo do contêiner da lista", async () => {
    h.respostas.set("crm_clientes", {
      data: { ...CLIENTES, total: 45 },
      error: null,
    });
    hospedeiro.className = "admin-scroll-container";
    const scrollTo = vi.fn();
    hospedeiro.scrollTo = scrollTo;
    await montar();
    await act(async () => botao(hospedeiro, "Clientes").click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => botao(hospedeiro, "Próximo").click());
    await esperarAte(() => chamadasDe("crm_clientes").at(-1)?.p_offset === 20);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
    scrollTo.mockClear();
    await act(async () => botao(hospedeiro, "Anterior").click());
    await esperarAte(() => chamadasDe("crm_clientes").at(-1)?.p_offset === 0);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: "instant" });
  });

  it("a rolagem ao topo vale só para a troca de página, não para recarga em tempo real nem para a busca", async () => {
    vi.useRealTimers();
    h.respostas.set("crm_clientes", {
      data: { ...CLIENTES, total: 45 },
      error: null,
    });
    hospedeiro.className = "admin-scroll-container";
    const scrollTo = vi.fn();
    hospedeiro.scrollTo = scrollTo;
    await montar();
    await act(async () => botao(hospedeiro, "Clientes").click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    await act(async () => botao(hospedeiro, "Próximo").click());
    await esperarAte(() => chamadasDe("crm_clientes").at(-1)?.p_offset === 20);
    await esperarAte(() => scrollTo.mock.calls.length >= 1);
    expect(scrollTo).toHaveBeenCalledTimes(1);

    // Recarga por tempo real (pedido novo): a lista muda, a tela não pula.
    scrollTo.mockClear();
    const antesDoPedido = chamadasDe("crm_clientes").length;
    expect(h.aoMudarPedido).toBeTypeOf("function");
    await act(async () => {
      h.aoMudarPedido!();
      await new Promise((resolve) => setTimeout(resolve, 1700));
    });
    await esperarAte(() => chamadasDe("crm_clientes").length > antesDoPedido);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(scrollTo).not.toHaveBeenCalled();

    // Digitar na busca também recarrega a lista, sem levar ao topo.
    const busca = hospedeiro.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(busca, "Ana");
      busca.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await esperarAte(
      () => chamadasDe("crm_clientes").at(-1)?.p_busca === "Ana",
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(scrollTo).not.toHaveBeenCalled();
  }, 15000);

  it("com a ficha aberta, o CRM escondido não busca clientes de novo quando entra pedido", async () => {
    vi.useRealTimers();
    const { AdminArea } = await import("@/components/layouts/AdminArea");
    let tela: import("@/types").View = "admin-crm";
    const navegar = (nova: import("@/types").View) => {
      tela = nova;
      desenhar();
    };
    const desenhar = () =>
      raiz.render(
        <AdminArea
          currentView={tela}
          onNavigate={navegar}
          selectedProductId="u-1"
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={true}
        />,
      );
    await act(async () => desenhar());
    await esperarAte(
      () => !!hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    );
    await act(async () => botao(hospedeiro, "Clientes").click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    expect(h.aoMudarPedido).toBeTypeOf("function");
    await act(async () => botao(hospedeiro, "Ver cliente").click());
    await esperarAte(() => texto(hospedeiro).includes("Voltar da ficha"));
    // O CRM segue montado (guarda aba e página), só que escondido.
    expect(
      hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    ).not.toBeNull();

    // Deixa assentar a carga de entrada das telas (o dublê de analytics muda
    // de função a cada render e refaz a escuta) antes de simular o evento.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
    const antes = chamadasDe("crm_clientes").length;
    // Escondido, o CRM já não escuta pedidos. Se ainda escutasse, o evento
    // recarregaria a lista escondida depois da espera de 1,5 s + 0,15 s; as
    // atualizações de estado só aparecem fora do `act` que dispara o evento.
    await act(async () => {
      h.aoMudarPedido?.();
    });
    for (let i = 0; i < 21; i++) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 100)));
    }
    expect(chamadasDe("crm_clientes")).toHaveLength(antes);
    expect(h.aoMudarPedido).toBeNull();
  }, 15000);

  it("Clientes na barra depois do CRM encerra a visita: abrir cliente e Voltar usa o voltar antigo, não o CRM", async () => {
    vi.useRealTimers();
    const { AdminArea } = await import("@/components/layouts/AdminArea");
    let tela: import("@/types").View = "admin-crm";
    const voltarAntigo = vi.fn();
    const navegar = (nova: import("@/types").View) => {
      tela = nova;
      desenhar();
    };
    const desenhar = () =>
      raiz.render(
        <AdminArea
          currentView={tela}
          onNavigate={navegar}
          selectedProductId="u-1"
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={voltarAntigo}
          backOverride={null}
          isTransitionSupported={true}
        />,
      );
    await act(async () => desenhar());
    await esperarAte(
      () => !!hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    );
    await act(async () => navegar("admin-customers"));
    await esperarAte(() => texto(hospedeiro).includes("Clientes fictícios"));
    expect(
      hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    ).toBeNull();
    await act(async () => navegar("admin-user-detail"));
    await esperarAte(() => texto(hospedeiro).includes("Voltar da ficha"));
    // Esta ficha não veio do CRM: o CRM não pode reaparecer escondido nem ser o destino.
    expect(
      hospedeiro.querySelector('[aria-label="Seções dos relatórios"]'),
    ).toBeNull();
    await act(async () => botao(hospedeiro, "Voltar da ficha").click());
    expect(voltarAntigo).toHaveBeenCalledTimes(1);
    expect(tela).not.toBe("admin-crm");
  });

  it("mudança em tempo real atualiza a lista junto dos números sem recarga infinita", async () => {
    vi.useRealTimers();
    await montar();
    await act(async () => botao(hospedeiro, "Clientes").click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    const antes = chamadasDe("crm_clientes").length;
    const resumosAntes = chamadasDe("crm_visao").length;
    expect(h.aoMudarPedido).toBeTypeOf("function");
    h.respostas.set("crm_clientes", {
      data: {
        ...CLIENTES,
        total: 3,
        clientes: [
          ...CLIENTES.clientes,
          {
            ...CLIENTES.clientes[0],
            chave: "u-3",
            user_id: "u-3",
            nome: "Clara Fictícia",
          },
        ],
      },
      error: null,
    });
    await act(async () => {
      h.aoMudarPedido!();
      await new Promise((resolve) => setTimeout(resolve, 1700));
    });
    await esperarAte(
      () =>
        chamadasDe("crm_clientes").length > antes &&
        chamadasDe("crm_visao").length > resumosAntes,
    );
    expect(chamadasDe("crm_clientes")).toHaveLength(antes + 1);
    expect(texto(hospedeiro)).toContain("Clara Fictícia");
    expect(chamadasDe("crm_visao").length).toBeGreaterThan(resumosAntes);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1700)));
    expect(chamadasDe("crm_clientes")).toHaveLength(antes + 1);
  });

  it("abre em 30 dias e cada chip de período chama crm_visao com as datas certas", async () => {
    await montar();
    expect(chamadasDe("crm_visao").at(-1)).toEqual({
      p_inicio: "2026-08-28",
      p_fim: "2026-09-26",
    });

    const esperados: [string, string][] = [
      ["Mês", "2026-09-01"],
      ["Hoje", "2026-09-26"],
      ["7 dias", "2026-09-20"],
      ["90 dias", "2026-06-29"],
      ["Ano", "2026-01-01"],
    ];
    for (const [chip, inicio] of esperados) {
      const antes = chamadasDe("crm_visao").length;
      if (chip === "Ano" || chip === "90 dias") {
        await act(async () =>
          hospedeiro
            .querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!
            .dispatchEvent(
              new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
            ),
        );
        const item = [
          ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
        ].find((e) => texto(e) === chip)!;
        expect(item).toBeTruthy();
        await act(async () => item.click());
      } else {
        await act(async () => botao(hospedeiro, chip).click());
      }
      await esperarAte(() => chamadasDe("crm_visao").length > antes);
      expect(chamadasDe("crm_visao").at(-1)).toEqual({
        p_inicio: inicio,
        p_fim: "2026-09-26",
      });
      expect(botao(hospedeiro, chip).getAttribute("aria-pressed")).toBe("true");
    }
  });

  it("Funil e pedidos lê crm_visitas com o período do chip, e de novo ao trocar de chip", async () => {
    h.respostas.set("crm_visitas", {
      data: {
        contando_desde: "2026-01-01",
        visitas: 42,
        canais: [{ canal: "direto", visitas: 42 }],
        previas: 0,
      },
      error: null,
    });
    await montar();
    // Aba fechada: ninguém pergunta quantas pessoas abriram a loja.
    expect(chamadasDe("crm_visitas")).toHaveLength(0);

    const aba = Array.from(hospedeiro.querySelectorAll('[role="tab"]')).find(
      (t) => t.getAttribute("aria-label") === "Funil e pedidos",
    ) as HTMLButtonElement;
    await act(async () => aba.click());
    await esperarAte(() => chamadasDe("crm_visitas").length >= 1);
    expect(chamadasDe("crm_visitas").at(-1)).toEqual({
      p_inicio: "2026-08-28",
      p_fim: "2026-09-26",
    });
    await esperarAte(() => texto(hospedeiro).includes("entradas"));

    await act(async () => botao(hospedeiro, "7 dias").click());
    await esperarAte(() => chamadasDe("crm_visitas").length >= 2);
    expect(chamadasDe("crm_visitas").at(-1)).toEqual({
      p_inicio: "2026-09-20",
      p_fim: "2026-09-26",
    });
  });

  it('N3 da re-revisão: a legenda "vs. 30 dias antes" usa text-zinc-400, não text-zinc-500', async () => {
    await montar();
    const legenda = Array.from(
      hospedeiro.querySelectorAll(".metricas-painel-secundarias > div"),
    ).find((el) => texto(el).includes("vs. 30 dias antes"));
    expect(legenda).not.toBeUndefined();
    expect(legenda?.classList.contains("text-admin-text-soft")).toBe(true);
    expect(legenda?.classList.contains("text-zinc-500")).toBe(false);
  });

  it("Visão geral mostra os números do período com a variação escrita", async () => {
    await montar();
    await esperarAte(() => texto(hospedeiro).includes("R$ 5.000,00"));
    const pagina = texto(hospedeiro);
    expect(pagina).toContain("+25%"); // receita 5000 vs 4000
    expect(pagina).toContain("−20%"); // pedidos 40 vs 50
    expect(pagina).toContain("Fizeram a 1ª compra válida no período: 6");
    expect(pagina).toContain("Taxa de recompra");
    expect(pagina).toContain("33,3%");
    expect(pagina).toContain("Receita em risco");
    expect(
      hospedeiro.querySelector(
        'section[aria-label="Histórico completo da loja"]',
      ),
    ).not.toBeNull();
    // O carrossel "Métricas principais" (KpiSummaryCards) saiu da tela
    // (28/09/2026): duplicava estes mesmos 8 números do período. Este
    // componente NÃO é dublado neste teste — se alguém voltar a importá-lo
    // em VisaoGeralDoCrm, o texto real do carrossel apareceria aqui.
    expect(pagina).not.toContain("Métricas Principais");
  });

  it("as abas trocam de painel e só a aba visível fica à mostra", async () => {
    await montar();
    // Acha pelo nome acessível (`aria-label`), não pelo texto visível: no
    // celular a aba mostra um rótulo curto (ex.: "Funil") e só a partir de
    // `sm` mostra o completo — mas o nome acessível é sempre o completo nas
    // duas telas, então é ele que identifica a aba de forma estável.
    const aba = (rotulo: string) =>
      Array.from(hospedeiro.querySelectorAll('[role="tab"]')).find(
        (t) => t.getAttribute("aria-label") === rotulo,
      ) as HTMLButtonElement;
    const painel = (id: string) =>
      hospedeiro.querySelector(`#crm-painel-${id}`) as HTMLElement | null;

    expect(aba("Visão geral").getAttribute("aria-selected")).toBe("true");

    await act(async () => aba("Canais").click());
    await esperarAte(() => texto(painel("canais")).includes("Loja física"));
    expect(aba("Canais").getAttribute("aria-selected")).toBe("true");
    expect(painel("visao")?.hidden).toBe(true);
    expect(painel("canais")?.hidden).toBe(false);
    expect(texto(painel("canais"))).toContain("App (online)");
    expect(texto(painel("canais"))).toContain("PIX");
    expect(texto(painel("canais"))).toContain("70%");

    await act(async () => aba("Funil e pedidos").click());
    await esperarAte(() => texto(painel("funil")).includes("Pedidos pagos"));
    expect(painel("canais")?.hidden).toBe(true);
    expect(texto(painel("funil"))).toContain("Pedidos criados no período");
    expect(texto(painel("funil"))).toContain("Pedidos pagos no período");
    expect(texto(painel("funil"))).not.toContain("66,7%");
    // Sem número de visitas, a ajuda não confunde indisponibilidade com
    // ausência de medição. Produtos vistos continuam sem medição.
    await act(async () =>
      painel("funil")!
        .querySelector<HTMLButtonElement>(
          '[aria-label="Entender Funil do app"]',
        )!
        .click(),
    );
    const ajudaDoFunil = texto(document.querySelector('[role="dialog"]'));
    expect(ajudaDoFunil).toContain(
      "A etapa de visitas só aparece quando há um número disponível.",
    );
    expect(ajudaDoFunil).toContain("Produtos vistos ainda não são medidos.");
    expect(ajudaDoFunil).not.toContain("Visitas e produtos vistos");
    expect(ajudaDoFunil).toContain("Carrinhos contam só quem tem conta.");
    expect(ajudaDoFunil).toContain(
      "Pedidos do app incluem compras com e sem conta.",
    );
    expect(ajudaDoFunil).toContain(
      "Pedidos cancelados, devolvidos ou estornados por inteiro ficam fora dos pagos.",
    );
    await act(async () =>
      [
        ...document.querySelectorAll<HTMLButtonElement>(
          '[role="dialog"] button',
        ),
      ]
        .find((b) => texto(b) === "Entendi")!
        .click(),
    );
    await act(async () => botao(painel("funil")!, "Em separação").click());
    expect(onNavigate).toHaveBeenLastCalledWith("admin-orders");

    // Seta para a direita volta ciclando até a primeira aba.
    await act(async () => {
      aba("Funil e pedidos").dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(aba("Visão geral").getAttribute("aria-selected")).toBe("true");
  });

  it("Clientes: lista com WhatsApp pronto, filtro por segmento e ficha do cliente", async () => {
    await montar();
    const abaClientes = Array.from(
      hospedeiro.querySelectorAll('[role="tab"]'),
    ).find((t) => texto(t) === "Clientes") as HTMLButtonElement;
    await act(async () => abaClientes.click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));

    expect(chamadasDe("crm_clientes").at(-1)).toEqual({
      p_segmento: null,
      p_busca: null,
      p_limite: 20,
      p_offset: 0,
    });

    const whatsapp = hospedeiro.querySelector(
      'a[href^="https://wa.me/5511987654321"]',
    );
    expect(whatsapp).not.toBeNull();
    const href = whatsapp?.getAttribute("href") ?? "";
    expect(decodeURIComponent(href.split("?text=")[1] ?? "")).toMatch(
      /^Oi, Ana! Aqui é da Loja do Gabriel\./,
    );
    expect(whatsapp?.getAttribute("target")).toBe("_blank");

    // Cliente de balcão (sem conta) não tem "Ver cliente"; o com conta tem.
    const painelClientes = hospedeiro.querySelector(
      "#crm-painel-clientes",
    ) as HTMLElement;
    const verCliente = Array.from(
      painelClientes.querySelectorAll("button"),
    ).filter((b) => texto(b).includes("Ver cliente"));
    expect(verCliente).toHaveLength(1);
    await act(async () => verCliente[0].click());
    expect(onNavigate).toHaveBeenLastCalledWith("admin-user-detail", "u-1");

    // Toque no segmento "Podem não voltar" (slug em_risco) filtra a lista no banco.
    const antes = chamadasDe("crm_clientes").length;
    const segmento = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) =>
        b.getAttribute("aria-pressed") !== null &&
        texto(b).includes("Podem não voltar"),
    ) as HTMLButtonElement;
    await act(async () => segmento.click());
    await esperarAte(() => chamadasDe("crm_clientes").length > antes);
    expect(chamadasDe("crm_clientes").at(-1)).toMatchObject({
      p_segmento: "em_risco",
      p_offset: 0,
    });
    expect(segmento.getAttribute("aria-pressed")).toBe("true");
  });

  it("no celular, a barra vira grade sem rolar: abas têm rótulo curto com nome acessível prefixado por ele; períodos ficam por extenso", async () => {
    // Print do celular (Gabriel, 27/09): "FUNIL E PEDIDOS" e "Ano" saíam
    // cortados porque os trilhos rolavam na horizontal (`overflow-x-auto`).
    // Vira grade de colunas iguais — sem scroll. As abas ganham um rótulo
    // curto SÓ visível abaixo de `sm` (span `.sm:hidden` — jsdom não aplica
    // a media query, então o teste tem de ler o span certo, não o
    // `textContent` do botão inteiro, que sempre contém "Funil e pedidos" e
    // faria `toContain("Funil")` passar mesmo com o span vazio); o nome
    // acessível (aria-label) é o rótulo completo mas SEMPRE começa pelo
    // texto curto (WCAG 2.5.3 — Label in Name, achado da re-revisão).
    // Períodos NÃO têm rótulo curto nem aria-label: "7 dias"/"30 dias"/
    // "90 dias" cabem inteiros em 360/375 (medido pela re-revisão) e
    // abreviar ("7d") quebraria comando de voz, cujo texto ditado é o que
    // a pessoa VÊ — o texto visível já É o nome acessível.
    await montar();
    const tablist = hospedeiro.querySelector('[role="tablist"]') as HTMLElement;
    const grupoPeriodo = hospedeiro.querySelector(
      '[role="group"][aria-label="Período"]',
    ) as HTMLElement;

    expect(tablist.className).not.toContain("overflow-x-auto");
    expect(grupoPeriodo.className).not.toContain("overflow-x-auto");
    expect(tablist.className).toContain("grid-cols-4");
    expect(grupoPeriodo.className).toContain("grid-cols-5");

    const spanCurto = (botao: HTMLElement) =>
      Array.from(botao.querySelectorAll("span")).find((s) =>
        s.classList.contains("sm:hidden"),
      ) ?? null;

    const abaFunil = Array.from(
      tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((t) => t.getAttribute("aria-label") === "Funil e pedidos");
    expect(
      abaFunil,
      'nome acessível "Funil e pedidos" sumiu',
    ).not.toBeUndefined();
    expect(texto(spanCurto(abaFunil!)), "span do rótulo curto").toBe("Funil");
    expect(abaFunil!.getAttribute("aria-label")).toMatch(/^Funil/);

    const abaVisao = Array.from(
      tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((t) => t.getAttribute("aria-label") === "Visão geral");
    expect(abaVisao, 'nome acessível "Visão geral" sumiu').not.toBeUndefined();
    expect(texto(spanCurto(abaVisao!)), "span do rótulo curto").toBe("Visão");
    expect(abaVisao!.getAttribute("aria-label")).toMatch(/^Visão/);

    const mais = grupoPeriodo.querySelector<HTMLButtonElement>(
      '[aria-haspopup="menu"]',
    )!;
    expect(mais).toBeTruthy();
    await act(async () =>
      mais.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      ),
    );
    const periodo90Dias = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ].find((e) => texto(e) === "90 dias");
    expect(periodo90Dias).toBeTruthy();
    expect(periodo90Dias!.textContent).toBe("90 dias");
    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
  });

  it("'Ver quem pode não voltar' na Visão geral abre Clientes já filtrado", async () => {
    await montar();
    await esperarAte(() =>
      texto(hospedeiro).includes("Ver quem pode não voltar"),
    );
    await act(async () =>
      botao(hospedeiro, "Ver quem pode não voltar").click(),
    );
    await esperarAte(() => chamadasDe("crm_clientes").length >= 1);
    expect(chamadasDe("crm_clientes").at(-1)).toMatchObject({
      p_segmento: "em_risco",
    });
  });

  it("conferência final (achado 1): CLICAVEL_DO_CRM e os botões do CRM que usam border* têm border-solid — o reset global (`button { border: none }`) zera o border-style, e o utilitário `border` só define largura", async () => {
    const { CLICAVEL_DO_CRM } = await import(
      "@/components/admin/crm/PecasDoCrm"
    );
    expect(CLICAVEL_DO_CRM).toContain("border-solid");

    await montar();
    const sincronizar = botao(hospedeiro, "Sincronizar");
    expect(sincronizar.className).toContain("border-solid");

    // K-F: o botão de ajuda é só a área de toque de 44px; a borda mora no círculo interno.
    const ajuda = hospedeiro.querySelector(
      'button[aria-label="Guia de Ajuda e Informações"] > span[aria-hidden="true"]',
    );
    expect(ajuda?.className).toContain("border-solid");

    const periodoMes = botao(hospedeiro, "Mês");
    expect(periodoMes.className).toContain("border-solid");

    const abaClientes = Array.from(
      hospedeiro.querySelectorAll('[role="tab"]'),
    ).find((t) => texto(t) === "Clientes") as HTMLButtonElement;
    await act(async () => abaClientes.click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    const painelClientes = hospedeiro.querySelector(
      "#crm-painel-clientes",
    ) as HTMLElement;
    const verCliente = Array.from(
      painelClientes.querySelectorAll("button"),
    ).find((b) => texto(b).includes("Ver cliente")) as HTMLButtonElement;
    expect(verCliente.className).toContain("border-solid");
  });

  it("conferência final (achado 1): 'Tentar de novo' da Visão geral (erro do crm_visao) tem border-solid", async () => {
    h.respostas.set("crm_visao", {
      data: null,
      error: { message: "falhou" },
    });
    await montar();
    await esperarAte(() => texto(hospedeiro).includes("Tentar de novo"));
    const retry = botao(hospedeiro, "Tentar de novo");
    expect(retry.className).toContain("border-solid");
  });

  it("conferência final (achado 1): 'Tentar de novo' de Clientes (erro do crm_clientes) tem border-solid", async () => {
    h.respostas.set("crm_clientes", {
      data: null,
      error: { message: "falhou" },
    });
    await montar();
    const abaClientes = Array.from(
      hospedeiro.querySelectorAll('[role="tab"]'),
    ).find((t) => texto(t) === "Clientes") as HTMLButtonElement;
    await act(async () => abaClientes.click());
    await esperarAte(() =>
      texto(hospedeiro).includes("Não foi possível carregar os clientes"),
    );
    const painelClientes = hospedeiro.querySelector(
      "#crm-painel-clientes",
    ) as HTMLElement;
    const retry = Array.from(painelClientes.querySelectorAll("button")).find(
      (b) => texto(b).includes("Tentar de novo"),
    ) as HTMLButtonElement;
    expect(retry.className).toContain("border-solid");
  });

  it.each(["grupo", "busca"])(
    "Clientes: Todos não confunde total filtrado por %s com total geral",
    async (filtro) => {
      h.respostas.set("crm_clientes", {
        data: { ...CLIENTES, total: 23 },
        error: null,
      });
      await montar();
      const aba = hospedeiro.querySelector(
        "#crm-aba-clientes",
      ) as HTMLButtonElement;
      await act(async () => aba.click());
      await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
      const painel = hospedeiro.querySelector(
        "#crm-painel-clientes",
      ) as HTMLElement;
      const filtros = painel.querySelector('[aria-label="Filtrar por grupo"]')!;
      const todos = filtros.querySelector("button")!;
      expect(texto(todos).trim()).toBe("Todos 23");

      if (filtro === "grupo") {
        h.respostas.set("crm_clientes", {
          data: { total: 3, clientes: [CLIENTES.clientes[1]] },
          error: null,
        });
        await act(async () =>
          botao(filtros as HTMLElement, "Podem não voltar").click(),
        );
        await esperarAte(() => !texto(painel).includes("Ana Souza"));
        expect(texto(todos).trim()).toBe("Todos");
        expect(texto(painel)).toContain("Na lista filtrada");
        return;
      }
      h.respostas.set("crm_clientes", {
        data: { total: 1, clientes: [CLIENTES.clientes[0]] },
        error: null,
      });
      const campo = painel.querySelector(
        "#crm-busca-cliente",
      ) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setter?.call(campo, "ana");
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await esperarAte(() => !texto(painel).includes("Bruno do Balcão"));
      expect(texto(todos).trim()).toBe("Todos");
      expect(texto(painel)).toContain("Na lista filtrada");
    },
    8000,
  );

  it("Clientes recebe a falha do resumo e permite buscar os grupos de novo", async () => {
    h.respostas.set("crm_visao", {
      data: null,
      error: { message: "Falha de rede" },
    });
    await montar();
    await act(async () =>
      (
        hospedeiro.querySelector("#crm-aba-clientes") as HTMLButtonElement
      ).click(),
    );
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    const painel = hospedeiro.querySelector(
      "#crm-painel-clientes",
    ) as HTMLElement;
    expect(texto(painel)).toContain("Não deu para buscar os números");
    const filtros = painel.querySelector('[aria-label="Filtrar por grupo"]')!;
    expect(texto(botao(filtros as HTMLElement, "Melhores clientes"))).toContain(
      "—",
    );
    h.respostas.set("crm_visao", { data: VISAO, error: null });
    await act(async () => botao(painel, "Tentar de novo").click());
    await esperarAte(() =>
      texto(botao(filtros as HTMLElement, "Melhores clientes")).includes("4"),
    );
    expect(texto(painel)).not.toContain("Não deu para buscar os números");
  }, 8000);

  it("Clientes avisa quando a atualização dos grupos falha e preserva os dados guardados", async () => {
    await montar();
    await act(async () =>
      (
        hospedeiro.querySelector("#crm-aba-clientes") as HTMLButtonElement
      ).click(),
    );
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));
    await esperarAte(() => !botao(hospedeiro, "Sincronizar").disabled);
    h.respostas.set("crm_visao", {
      data: null,
      error: { message: "Falha de rede" },
    });
    await act(async () => botao(hospedeiro, "Sincronizar").click());
    const painel = hospedeiro.querySelector(
      "#crm-painel-clientes",
    ) as HTMLElement;
    await esperarAte(() =>
      texto(painel).includes(
        "Não deu para atualizar · mostrando a última busca",
      ),
    );
    const aviso = painel.querySelector('[role="alert"]') as HTMLElement;
    expect(texto(botao(aviso, "Tentar de novo"))).toContain("Tentar de novo");
    expect(texto(botao(painel, "Melhores clientes"))).toContain("4");
    h.respostas.set("crm_visao", { data: VISAO, error: null });
    await act(async () => botao(aviso, "Tentar de novo").click());
    await esperarAte(() => !botao(hospedeiro, "Sincronizar").disabled);
    expect(texto(painel)).not.toContain("Não deu para atualizar");
  }, 8000);

  it("Clientes: 'Mostrando: Podem não voltar · N' usa o total filtrado pela busca, não o bruto do segmento", async () => {
    // esperarAte mede o próprio timeout com Date.now(), que este describe
    // deixa CONGELADO (vi.useFakeTimers({ toFake: ["Date"] })) — sem
    // timeout de teste próprio e mais curto, uma condição que nunca fica
    // verdadeira trava até o timeout padrão do Vitest (bem mais lento).
    await montar();
    const abaClientes = Array.from(
      hospedeiro.querySelectorAll('[role="tab"]'),
    ).find((t) => texto(t) === "Clientes") as HTMLButtonElement;
    await act(async () => abaClientes.click());
    await esperarAte(() => texto(hospedeiro).includes("Ana Souza"));

    // Segmento "Podem não voltar" tem 2 clientes no total (VISAO.segmentos) — sem
    // busca, o texto usa esse bruto normalmente.
    const segmento = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) =>
        b.getAttribute("aria-pressed") !== null &&
        texto(b).includes("Podem não voltar"),
    ) as HTMLButtonElement;
    await act(async () => segmento.click());
    await esperarAte(() =>
      texto(hospedeiro).includes("Mostrando: Podem não voltar · 2"),
    );

    // Busca por "Bruno": só 1 dos 2 clientes do segmento bate — a RPC
    // devolve total=1, e a "Mostrando" tem de acompanhar, não travar em 2.
    h.respostas.set("crm_clientes", {
      data: { total: 1, clientes: [CLIENTES.clientes[1]] },
      error: null,
    });
    const campoDeBusca = hospedeiro.querySelector(
      "#crm-busca-cliente",
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campoDeBusca.focus();
      setter?.call(campoDeBusca, "Bruno");
      campoDeBusca.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await esperarAte(() =>
      texto(hospedeiro).includes("Mostrando: Podem não voltar · 1"),
    );
    expect(texto(hospedeiro)).not.toContain("Mostrando: Podem não voltar · 2");
  }, 8000);
});
