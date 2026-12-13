// @vitest-environment jsdom
//
// Lote 357 (1b): o Início passa a mostrar uma linha própria no "Para fazer"
// quando há desistências por contato a conferir (`admin_desistencias_listar`
// sem itens), levando à tela de Devoluções e impedindo o "Tudo em dia" de
// contradizer o sino aceso.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ParaFazer } from "@/components/admin/inicio/ParaFazer";
import { consumirFiltroDeDevolucoes } from "@/lib/aviso-leva-a-devolucoes-solicitadas";
import type { PainelInicio } from "@/types/painel";

const h = vi.hoisted(() => ({
  respostas: new Map<string, { data: unknown; error: unknown }>(),
  rpc: vi.fn(),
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
      const canal = {
        on: () => canal,
        subscribe: () => canal,
      };
      return canal;
    },
    removeChannel: () => {},
  },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    session: { user: { id: "adm-1" } },
    profile: { full_name: "Gabriel Dono" },
    isAdmin: true,
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja de Teste",
      storeCity: "Manaus",
      storeState: "AM",
      logoUrl: "",
      originCep: "69000-000",
      entregaLocalLiberada: true,
      shippingCoverage: "local",
    },
    isLoaded: true,
    products: [{ isActive: true }],
    loadingProducts: false,
    catalogoErro: false,
    fetchProducts: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAINEL_ZERADO: PainelInicio = {
  hoje: {
    receita: 350,
    online: 200,
    presencial: 150,
    pedidos: 4,
    receitaSemanaPassada: 280,
  },
  mes: {
    receita: 12345.67,
    receitaMesAnterior: 10000,
    pedidos: 80,
    ticketMedio: 154.32,
    lucroEstimado: 4321.09,
  },
  saldoTotal: 8765.43,
  aReceber7d: 1200.5,
  aPagar7d: 300,
  contasVencidas: 0,
  pendencias: {
    pedidosParaPreparar: 0,
    devolucoesAbertas: 0,
    caixaAberto: false,
    estoqueBaixo: 0,
  },
  serie14d: [{ dia: "2026-09-26", receita: 350 }],
};

const PAINEL_RPC_ZERADO = {
  hoje: {
    receita: 350,
    online: 200,
    presencial: 150,
    pedidos: 4,
    receita_semana_passada: 280,
  },
  mes: {
    receita: 12345.67,
    receita_mes_anterior: 10000,
    pedidos: 80,
    ticket_medio: 154.32,
    lucro_estimado: 4321.09,
  },
  saldo_total: 8765.43,
  a_receber_7d: 1200.5,
  a_pagar_7d: 300,
  contas_vencidas: 0,
  pendencias: {
    pedidos_para_preparar: 0,
    devolucoes_abertas: 0,
    caixa_aberto: false,
    estoque_baixo: 0,
  },
  serie_14d: [{ dia: "2026-09-26", receita: 350 }],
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

describe("ParaFazer — desistências por contato", () => {
  let tela: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    consumirFiltroDeDevolucoes();
    tela = document.createElement("div");
    document.body.appendChild(tela);
    raiz = createRoot(tela);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    tela.remove();
    consumirFiltroDeDevolucoes();
  });

  it("com 1 desistência e tudo o mais zerado: mostra linha no singular, esconde 'Tudo em dia' e abre Devoluções", () => {
    const onNavigate = vi.fn();
    act(() =>
      raiz.render(
        <ParaFazer
          painel={PAINEL_ZERADO}
          desistenciasPorContato={1}
          carregando={false}
          onNavigate={onNavigate}
          preparoEmDestaque
        />,
      ),
    );

    const t = texto(tela);
    expect(t).toContain("1 desistência por contato a conferir");
    expect(t).toContain("1 pendência");
    expect(t).not.toContain("Tudo em dia");
    expect(t).not.toContain("Nenhuma pendência para resolver");

    const botao = Array.from(tela.querySelectorAll("button")).find((b) =>
      texto(b).includes("1 desistência por contato a conferir"),
    );
    expect(botao).toBeTruthy();
    act(() => botao!.click());
    expect(onNavigate).toHaveBeenCalledWith("admin-devolucoes");
    // Não força o chip "Em andamento" de devoluções formais: a fila de desistências mora no topo da tela.
    expect(consumirFiltroDeDevolucoes()).toBeNull();
  });

  it("com 3 desistências: mostra linha no plural", () => {
    act(() =>
      raiz.render(
        <ParaFazer
          painel={PAINEL_ZERADO}
          desistenciasPorContato={3}
          carregando={false}
          onNavigate={vi.fn()}
          preparoEmDestaque
        />,
      ),
    );

    const t = texto(tela);
    expect(t).toContain("3 desistências por contato a conferir");
    expect(t).not.toContain("Tudo em dia");
  });

  it("leitura que falhou (null): não diz 'Tudo em dia' e deixa tentar de novo", () => {
    const aoTentarDeNovo = vi.fn();
    act(() =>
      raiz.render(
        <ParaFazer
          painel={PAINEL_ZERADO}
          desistenciasPorContato={null}
          aoTentarDeNovo={aoTentarDeNovo}
          carregando={false}
          onNavigate={vi.fn()}
          preparoEmDestaque
        />,
      ),
    );

    const t = texto(tela);
    expect(t).not.toContain("Tudo em dia");
    expect(t).toContain("Não deu para conferir: desistências por contato");
    const botao = Array.from(tela.querySelectorAll("button")).find(
      (b) => texto(b) === "Tentar de novo",
    );
    act(() => botao!.click());
    expect(aoTentarDeNovo).toHaveBeenCalledTimes(1);
  });

  it("com 0 desistências: linha não aparece e 'Tudo em dia' continua", () => {
    for (const valor of [0, undefined]) {
      act(() =>
        raiz.render(
          <ParaFazer
            painel={PAINEL_ZERADO}
            desistenciasPorContato={valor}
            carregando={false}
            onNavigate={vi.fn()}
            preparoEmDestaque
          />,
        ),
      );
      const t = texto(tela);
      expect(t).not.toContain("desistência por contato");
      expect(t).toContain("Tudo em dia");
    }
  });
});

describe("AdminDashboardView — busca contagem de desistências sem itens e alimenta o Para fazer", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const onNavigate = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    h.respostas.clear();
    h.rpc.mockClear();
    onNavigate.mockClear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  it("com 2 desistências a conferir e zero devoluções formais: lê só contagem, mostra a linha e não mostra 'Tudo em dia'", async () => {
    h.respostas.set("painel_inicio", { data: PAINEL_RPC_ZERADO, error: null });
    h.respostas.set("admin_desistencias_listar", {
      data: { total: 2, itens: [] },
      error: null,
    });

    const { AdminDashboardView } = await import(
      "@/views/admin/AdminDashboardView"
    );
    await act(async () => {
      raiz.render(<AdminDashboardView active={true} onNavigate={onNavigate} />);
    });
    await esperarAte(() =>
      texto(hospedeiro).includes("2 desistências por contato a conferir"),
    );

    expect(h.rpc).toHaveBeenCalledWith("admin_desistencias_listar", {
      p_ler_itens: false,
    });

    const paraFazer = hospedeiro.querySelector<HTMLElement>(
      '[aria-labelledby="inicio-para-fazer-titulo"]',
    )!;
    expect(texto(paraFazer)).toContain("1 pendência");
    expect(texto(paraFazer)).toContain("2 desistências por contato a conferir");
    expect(texto(paraFazer)).not.toContain("Tudo em dia");

    const botao = Array.from(paraFazer.querySelectorAll("button")).find((b) =>
      texto(b).includes("2 desistências por contato a conferir"),
    )!;
    act(() => botao.click());
    expect(onNavigate).toHaveBeenCalledWith("admin-devolucoes");
  });

  it("falha em admin_desistencias_listar não derruba os números do Início", async () => {
    h.respostas.set("painel_inicio", { data: PAINEL_RPC_ZERADO, error: null });
    h.respostas.set("admin_desistencias_listar", {
      data: null,
      error: { message: "falhou" },
    });

    const { AdminDashboardView } = await import(
      "@/views/admin/AdminDashboardView"
    );
    await act(async () => {
      raiz.render(<AdminDashboardView active={true} onNavigate={onNavigate} />);
    });
    await esperarAte(() => texto(hospedeiro).includes("R$ 12.345,67"));

    expect(h.rpc).toHaveBeenCalledWith("admin_desistencias_listar", {
      p_ler_itens: false,
    });
    const paraFazer = hospedeiro.querySelector<HTMLElement>(
      '[aria-labelledby="inicio-para-fazer-titulo"]',
    )!;
    expect(texto(paraFazer)).not.toContain("Tudo em dia");
    expect(texto(paraFazer)).toContain("Não deu para conferir");
    expect(texto(paraFazer)).toContain("desistências por contato");
    expect(texto(hospedeiro)).not.toContain("Não foi possível ler os números");
  });
});
