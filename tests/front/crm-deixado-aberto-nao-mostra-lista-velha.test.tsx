// @vitest-environment jsdom
// A geometria do carrossel é verificada à parte; esta suíte verifica dados.
vi.mock("embla-carousel-react", () => ({
  default: () => [vi.fn<() => void>(), undefined],
}));
//
// CRM deixado aberto por horas (caça de 01/12/2026):
// 1) o número do grupo ("Pediu e não pagou: 1") relia ao voltar ao app, mas a
//    LISTA do grupo não — e mostrava quem já pagou, com o botão de WhatsApp
//    "Posso te ajudar a finalizar a compra?". Na aba líder, a conexão ao vivo
//    que caiu e voltou também não buscava o que se perdeu no meio;
// 2) "vs. ontem, até esta hora" congelava na hora da última leitura, sem dizer
//    que hora era — agora mostra "atualizado às HH:MM" e relê a cada 15 min
//    enquanto a aba está visível;
// 3) as visitas do funil não reliam nem ao voltar nem com o aviso do banco.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resposta = { data: unknown; error: unknown };
type CanalRegistrado = {
  nome: string;
  handlers: Array<() => void>;
  aoStatus?: (status: string, err?: unknown) => void;
};

const h = vi.hoisted(() => ({
  lider: true,
  rpc: vi.fn<(nome: string, args?: unknown) => void>(),
  respostas: new Map<string, () => Promise<Resposta>>(),
  canais: [] as CanalRegistrado[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args?: unknown) => {
      h.rpc(nome, args);
      const responder = h.respostas.get(nome);
      return responder
        ? responder()
        : Promise.resolve({ data: null, error: null });
    },
    channel: (nome: string) => {
      const reg: CanalRegistrado = { nome, handlers: [] };
      h.canais.push(reg);
      const canal: Record<string, unknown> = {
        on: (_tipo: string, _filtro: unknown, handler: () => void) => {
          reg.handlers.push(handler);
          return canal;
        },
        subscribe: (aoStatus?: (status: string, err?: unknown) => void) => {
          reg.aoStatus = aoStatus;
          return canal;
        },
      };
      return canal;
    },
    removeChannel: () => Promise.resolve("ok"),
  },
}));
// Funções ESTÁVEIS entre renders (como as do hook real): funções novas a cada
// render recriariam os canais ao vivo e o teste contaria canais repetidos.
const analytics = vi.hoisted(() => ({
  fetchExecutiveSummary: () => Promise.resolve(null),
  fetchCategoryAnalytics: () => Promise.resolve(null),
  stats: null,
  categoryData: null,
  error: null,
  categoryError: null,
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => analytics,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "adm-1" } }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.lider }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja fictícia" } }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn<() => void>(), error: vi.fn<() => void>() },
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

// 14/10/2026, 14:05 em São Paulo (UTC−3): longe da meia-noite.
const AGORA = "2026-10-14T17:05:00Z";
const INTERVALO = { inicio: "2026-10-14", fim: "2026-10-14" };
const QUINZE_MINUTOS = 15 * 60_000;

const visaoCom = (pediuNaoPagou: number) => ({
  kpis: { pedidos: 3, pedidos_anterior: 2 },
  segmentos: [
    { segmento: "pediu_nao_pagou", clientes: pediuNaoPagou, receita: 0 },
  ],
});
const clientesCom = (quantos: number) => ({
  total: quantos,
  clientes: Array.from({ length: quantos }, (_, i) => ({
    chave: `cliente-${i}`,
    nome: `Cliente ${i}`,
    whatsapp: `1199999000${i}`,
    segmento: "pediu_nao_pagou",
  })),
});
const visitasCom = (visitas: number) => ({
  contando_desde: "2026-09-01",
  visitas,
  canais: [{ canal: "direto", visitas }],
  previas: 0,
});

function responder(nome: string, data: unknown) {
  h.respostas.set(nome, () => Promise.resolve({ data, error: null }));
}

const consultas = (nome: string) =>
  h.rpc.mock.calls.filter(([chamada]) => chamada === nome).length;

async function avancar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

let visibilidade: "visible" | "hidden" = "visible";

async function mudarVisibilidade(estado: "visible" | "hidden") {
  visibilidade = estado;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

/** O notebook dormiu (mais de 30 s) e a lojista voltou ao app. */
async function voltarAoAppDepoisDe(ms: number) {
  await mudarVisibilidade("hidden");
  await avancar(ms);
  await mudarVisibilidade("visible");
  await avancar(400);
}

describe("CRM deixado aberto — lista, visitas e hora da leitura", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "Date",
      ],
    });
    vi.setSystemTime(new Date(AGORA));
    h.lider = true;
    h.rpc.mockClear();
    h.respostas.clear();
    h.canais.length = 0;
    visibilidade = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilidade,
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => raiz.unmount());
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  // ─── 1. Número e lista do grupo ───────────────────────────────────────

  async function montarNumeroELista() {
    const { useCrmVisao, useCrmClientes } = await import("@/hooks/useCrm");
    function NumeroELista() {
      const { visao } = useCrmVisao(INTERVALO, true);
      const { lista, atualizar } = useCrmClientes({
        segmento: "pediu_nao_pagou",
        busca: "",
        pagina: 0,
        porPagina: 20,
        active: true,
      });
      const numero = visao?.segmentos.find(
        (s) => s.segmento === "pediu_nao_pagou",
      )?.clientes;
      return (
        <>
          <p
            data-numero={numero ?? ""}
            data-lista={lista?.clientes.map((c) => c.chave).join(",") ?? ""}
          />
          {/* O "Sincronizar"/aviso do banco: pede uma leitura nova da lista. */}
          <button type="button" onClick={atualizar}>
            reler a lista
          </button>
        </>
      );
    }
    await act(async () => {
      raiz.render(<NumeroELista />);
    });
    await avancar(400);
  }

  const numero = () =>
    hospedeiro.querySelector("p")?.getAttribute("data-numero");
  const lista = () => hospedeiro.querySelector("p")?.getAttribute("data-lista");

  it("ela pagou com o notebook dormindo: ao voltar ao app, número E lista mostram 1", async () => {
    responder("crm_visao", visaoCom(2));
    responder("crm_clientes", clientesCom(2));
    await montarNumeroELista();
    expect(numero()).toBe("2");
    expect(lista()).toBe("cliente-0,cliente-1");

    // A cliente-1 pagou enquanto a tela estava parada.
    responder("crm_visao", visaoCom(1));
    responder("crm_clientes", clientesCom(1));
    await voltarAoAppDepoisDe(40 * 60_000);

    expect(numero()).toBe("1");
    expect(lista()).toBe("cliente-0");
  });

  it("controle: voltar em menos de 30 s não relê a lista (sem martelar o banco)", async () => {
    responder("crm_clientes", clientesCom(2));
    await montarNumeroELista();
    const antes = consultas("crm_clientes");
    await voltarAoAppDepoisDe(5_000);
    expect(consultas("crm_clientes")).toBe(antes);
  });

  it("a resposta atrasada da leitura da volta não grava por cima da leitura mais nova", async () => {
    responder("crm_clientes", clientesCom(2));
    await montarNumeroELista();
    const antes = consultas("crm_clientes");

    // A leitura da volta fica pendurada na rede (ainda com os 2 de antes)…
    let soltarAVelha: (r: Resposta) => void = () => {};
    h.respostas.set(
      "crm_clientes",
      () =>
        new Promise<Resposta>((resolver) => {
          soltarAVelha = resolver;
        }),
    );
    await voltarAoAppDepoisDe(40 * 60_000);
    expect(consultas("crm_clientes")).toBe(antes + 1);

    // …e uma leitura mais nova chega primeiro, já com 1.
    responder("crm_clientes", clientesCom(1));
    await act(async () => hospedeiro.querySelector("button")?.click());
    await avancar(400);
    expect(lista()).toBe("cliente-0");

    await act(async () => {
      soltarAVelha({ data: clientesCom(2), error: null });
    });
    await avancar(0);
    expect(lista()).toBe("cliente-0");
  });

  // ─── 1. Aba líder: a conexão ao vivo caiu e voltou ────────────────────

  async function montarDashboard(aoMudar: () => void) {
    const { useDashboardClassico } = await import("@/hooks/useCrm");
    function Dashboard() {
      useDashboardClassico(true, aoMudar);
      return null;
    }
    await act(async () => {
      raiz.render(<Dashboard />);
    });
    await avancar(400);
  }

  async function statusDosCanais(status: string) {
    await act(async () => {
      for (const canal of h.canais) canal.aoStatus?.(status);
    });
  }

  it("aba líder: conexão ao vivo que caiu e voltou relê uma vez o que se perdeu", async () => {
    h.lider = true;
    const aoMudar = vi.fn<() => void>();
    await montarDashboard(aoMudar);
    expect(h.canais).toHaveLength(4);

    // Primeira confirmação: a tela acabou de ler, nada a buscar.
    await statusDosCanais("SUBSCRIBED");
    await avancar(1600);
    expect(aoMudar).not.toHaveBeenCalled();

    // O socket caiu (notebook dormiu) e o SDK reconectou.
    await statusDosCanais("CHANNEL_ERROR");
    await statusDosCanais("SUBSCRIBED");
    await avancar(1600);
    // Os quatro canais voltando viram UMA releitura (espera de 1,5 s).
    expect(aoMudar).toHaveBeenCalledTimes(1);
  });

  // ─── Tela inteira ─────────────────────────────────────────────────────

  async function montarCrm() {
    const { AdminCrmView } = await import("@/views/admin/AdminCrmView");
    await act(async () => {
      raiz.render(<AdminCrmView active onNavigate={() => {}} />);
    });
    await avancar(400);
  }

  async function abrirAba(nome: string) {
    const aba = hospedeiro.querySelector<HTMLButtonElement>(
      `button[role="tab"][aria-label="${nome}"]`,
    );
    expect(aba, nome).toBeTruthy();
    await act(async () => {
      aba?.click();
    });
    await avancar(400);
  }

  it("aba líder na tela de Clientes: a conexão ao vivo que volta relê a lista", async () => {
    responder("crm_visao", visaoCom(2));
    responder("crm_clientes", clientesCom(2));
    await montarCrm();
    await abrirAba("Clientes");
    await statusDosCanais("SUBSCRIBED");
    const antes = consultas("crm_clientes");

    await statusDosCanais("CLOSED");
    await statusDosCanais("SUBSCRIBED");
    // A espera de 1,5 s dispara a releitura; a consulta sai no passo seguinte
    // (o React só aplica o pedido de releitura quando o `act` termina).
    await avancar(1600);
    await avancar(400);

    expect(consultas("crm_clientes")).toBe(antes + 1);
  });

  // ─── 3. Visitas do funil ──────────────────────────────────────────────

  it("visitas: voltar ao app depois de 30 s relê as visitas", async () => {
    responder("crm_visitas", visitasCom(10));
    const { useCrmVisitas } = await import("@/hooks/useCrm");
    function Visitas() {
      const { visitas } = useCrmVisitas(INTERVALO, true);
      return <p data-visitas={visitas?.visitas ?? ""} />;
    }
    await act(async () => {
      raiz.render(<Visitas />);
    });
    await avancar(400);
    expect(consultas("crm_visitas")).toBe(1);

    responder("crm_visitas", visitasCom(12));
    await voltarAoAppDepoisDe(40 * 60_000);

    expect(consultas("crm_visitas")).toBe(2);
    expect(hospedeiro.querySelector("p")?.getAttribute("data-visitas")).toBe(
      "12",
    );
  });

  it("controle: visitas — voltar em menos de 30 s não relê", async () => {
    responder("crm_visitas", visitasCom(10));
    const { useCrmVisitas } = await import("@/hooks/useCrm");
    function Visitas() {
      useCrmVisitas(INTERVALO, true);
      return null;
    }
    await act(async () => {
      raiz.render(<Visitas />);
    });
    await avancar(400);
    await voltarAoAppDepoisDe(5_000);
    expect(consultas("crm_visitas")).toBe(1);
  });

  it("visitas: o aviso de mudança no banco relê as visitas do funil (mesmo com o cache de 30 s fresco)", async () => {
    responder("crm_visitas", visitasCom(10));
    await montarCrm();
    await abrirAba("Funil e pedidos");
    expect(consultas("crm_visitas")).toBe(1);

    await act(async () => {
      for (const canal of h.canais) for (const aviso of canal.handlers) aviso();
    });
    // A espera de 1,5 s dispara a releitura; a consulta sai no passo seguinte
    // (o React só aplica o pedido de releitura quando o `act` termina).
    await avancar(1600);
    await avancar(400);

    expect(consultas("crm_visitas")).toBe(2);
  });

  // ─── 2. "atualizado às HH:MM" e releitura a cada 15 min ───────────────

  const textoDaTela = () => hospedeiro.textContent ?? "";

  it("mostra a hora da última leitura (São Paulo) e não a hora do relógio", async () => {
    responder("crm_visao", visaoCom(2));
    await montarCrm();
    expect(textoDaTela()).toContain("atualizado às 14:05");

    // 10 minutos depois, sem leitura nova da visão: a tela redesenha (troca de
    // aba) e a hora continua a da LEITURA, não a do relógio.
    await avancar(10 * 60_000);
    await abrirAba("Clientes");
    expect(textoDaTela()).toContain("atualizado às 14:05");
    expect(textoDaTela()).not.toContain("atualizado às 14:15");
  });

  it("com a aba visível, relê sozinho a cada 15 min e a hora acompanha", async () => {
    responder("crm_visao", visaoCom(2));
    await montarCrm();
    const antes = consultas("crm_visao");

    await avancar(QUINZE_MINUTOS);
    await avancar(400);

    expect(consultas("crm_visao")).toBe(antes + 1);
    expect(textoDaTela()).toContain("atualizado às 14:20");
  });

  it("aba escondida não relê sozinha; ao voltar, o relógio de 15 min volta a andar", async () => {
    responder("crm_visao", visaoCom(2));
    await montarCrm();
    const antes = consultas("crm_visao");

    // Em passos: um pedido de releitura feito dentro de um `act` só vira
    // consulta no passo seguinte — num passo só, o relógio que não parou
    // ficaria escondido atrás da releitura da volta.
    await mudarVisibilidade("hidden");
    for (let volta = 0; volta < 2; volta += 1) {
      await avancar(QUINZE_MINUTOS);
      await avancar(400);
    }
    expect(consultas("crm_visao")).toBe(antes);

    // A volta relê uma vez (o gatilho de voltar ao app)…
    await mudarVisibilidade("visible");
    await avancar(400);
    const naVolta = consultas("crm_visao");
    expect(naVolta).toBe(antes + 1);

    // …e depois o relógio de 15 min segue relendo.
    await avancar(QUINZE_MINUTOS);
    await avancar(400);
    expect(consultas("crm_visao")).toBe(naVolta + 1);
  });
});
