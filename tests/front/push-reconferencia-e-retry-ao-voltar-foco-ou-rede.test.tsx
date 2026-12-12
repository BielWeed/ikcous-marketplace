// @vitest-environment jsdom
//
// Achado 1: o celular da lojista não pode ficar silenciosamente mudo após
// dessincronia com o banco (404/410, troca de senha, pushsubscriptionchange
// offline) ou 1 falha de rede no religar automático depois de uma limpeza do
// app.
//
// O que este teste prova (todos os cenários falhariam antes da correção):
// 1. Abertura offline (`dequemEAInscricao` = "desconhecido"): ao voltar a
//    internet (`online`), revalida no servidor; se a linha sumiu, solta a
//    inscrição morta e religa automaticamente.
// 2. Linha sumiu no servidor com o app aberto: ao voltar ao foco após o
//    intervalo de reconferência (mesmo endpoint local), revalida no servidor,
//    solta a inscrição morta e religa automaticamente.
// 3. Falha transitória no religar automático fora da aba Início (em Pedidos):
//    mostra faixa discreta visível no painel (sem toast) e, quando a internet
//    volta (`online`), libera a trava, religa automaticamente e esconde a faixa.
// 4. Controle negativo: quem desligou de propósito (sem marcador) nunca é
//    religado ao voltar o foco ou a rede e não vê a faixa de aviso.
import type { View } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.fn();
const requestPermission = vi.fn();
const getSubscriptionNoNavegador = vi.fn();
const subscribeNoNavegador = vi.fn();
const dono = vi.fn();
const toastSucesso = vi.fn();
const toastErro = vi.fn();

let usuarioAtual: { id: string } | null = null;

function criarContagemBuilder() {
  const builder: any = {};
  builder.select = () => builder;
  builder.in = () => builder;
  builder.or = () => builder;
  builder.is = () => builder;
  builder.eq = () => builder;
  builder.not = () => builder;
  builder.neq = () => builder;
  builder.gte = () => builder;
  builder.limit = () => builder;
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase.
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve({ count: 0, error: null }).then(resolve, reject);
  return builder;
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuarioAtual, isAdmin: true }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSucesso(...a),
    error: (...a: unknown[]) => toastErro(...a),
    warning: vi.fn(),
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    // O religar sozinho confere a sessão no servidor antes de gravar.
    auth: {
      getUser: async () => ({ data: { user: usuarioAtual }, error: null }),
    },
    from: (tabela: string) => {
      if (tabela === "push_subscriptions") {
        return {
          upsert,
          delete: () => ({ eq: async () => ({ error: null }) }),
        };
      }
      return criarContagemBuilder();
    },
    rpc: () =>
      Promise.resolve({
        data: { total_count: 0, total: 0, itens: [], contagem: {} },
        error: null,
      }),
    channel: () => {
      const canal: any = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: () => undefined,
  },
}));
vi.mock("@/lib/inscricao-de-push-da-conta", () => ({
  dequemEAInscricao: (...a: unknown[]) => dono(...a),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja de Teste" } }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: () => undefined,
    fetchCategoryAnalytics: () => undefined,
  }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: () => undefined }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: () => undefined }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CHAVE_DA_LOJISTA = "ikcous_push_avisos_ligados:lojista-1";

async function assentar() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 45));
  });
}

interface InscricaoFalsa {
  endpoint: string;
  unsubscribe: ReturnType<typeof vi.fn>;
  toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
}

let inscricaoAtual: InscricaoFalsa | null = null;

function criarInscricao(endpoint: string): InscricaoFalsa {
  const sub: InscricaoFalsa = {
    endpoint,
    unsubscribe: vi.fn(async () => {
      if (inscricaoAtual === sub) inscricaoAtual = null;
      return true;
    }),
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
  };
  return sub;
}

function instalarNavegadorComPush(permissao: NotificationPermission) {
  const servico = Object.assign(new EventTarget(), {
    ready: Promise.resolve({
      pushManager: {
        getSubscription: getSubscriptionNoNavegador,
        subscribe: subscribeNoNavegador,
      },
    }),
  });
  Object.defineProperty(globalThis.navigator, "serviceWorker", {
    value: servico,
    configurable: true,
    writable: true,
  });
  vi.stubGlobal("Notification", { permission: permissao, requestPermission });
  vi.stubGlobal("PushManager", class {});
}

describe("push: reconferência e retry ao voltar foco ou internet (achado 1)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
    localStorage.clear();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "A".repeat(64));
    usuarioAtual = { id: "lojista-1" };
    inscricaoAtual = null;
    upsert.mockResolvedValue({ error: null });
    dono.mockResolvedValue("esta-conta");
    getSubscriptionNoNavegador.mockImplementation(async () => inscricaoAtual);
    subscribeNoNavegador.mockImplementation(async () => {
      const nova = criarInscricao("https://push.exemplo/renovado");
      inscricaoAtual = nova;
      return nova;
    });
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
    act(() => raiz.unmount());
    hospedeiro.remove();
    Reflect.deleteProperty(globalThis.navigator, "serviceWorker");
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function montarPainel(currentView: View = "admin-orders") {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz.render(
        <AdminLayout currentView={currentView} onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
    await assentar();
  }

  it("abriu sem rede (desconhecido): ao voltar a internet, revalida, solta inscrição ausente no banco e religa", async () => {
    instalarNavegadorComPush("granted");
    localStorage.setItem(CHAVE_DA_LOJISTA, "1");
    const antiga = criarInscricao("https://push.exemplo/antigo");
    inscricaoAtual = antiga;
    dono.mockResolvedValueOnce("desconhecido");

    await montarPainel("admin-orders");

    // Offline não destrói nada.
    expect(dono).toHaveBeenCalledTimes(1);
    expect(antiga.unsubscribe).not.toHaveBeenCalled();
    expect(subscribeNoNavegador).not.toHaveBeenCalled();

    // A internet volta e o servidor informa que o endpoint antigo não existe mais.
    dono.mockResolvedValueOnce("outra-conta");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();
    await assentar();

    expect(dono).toHaveBeenCalledTimes(2);
    expect(antiga.unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({
      endpoint: "https://push.exemplo/renovado",
      user_id: "lojista-1",
    });
  });

  it("linha sumiu no banco com o app aberto: ao voltar ao foco após 60s com o mesmo endpoint local, revalida e religa", async () => {
    instalarNavegadorComPush("granted");
    localStorage.setItem(CHAVE_DA_LOJISTA, "1");
    const antiga = criarInscricao("https://push.exemplo/mesmo-endpoint");
    inscricaoAtual = antiga;
    dono.mockResolvedValueOnce("esta-conta");

    await montarPainel("admin-orders");
    expect(dono).toHaveBeenCalledTimes(1);
    expect(antiga.unsubscribe).not.toHaveBeenCalled();

    // Avança além do intervalo de reconferência no foco (60 s) e a linha some.
    vi.setSystemTime(new Date("2026-12-10T12:02:00.000Z"));
    dono.mockResolvedValueOnce("outra-conta");

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await assentar();
    await assentar();

    expect(dono).toHaveBeenCalledTimes(2);
    expect(antiga.unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({
      endpoint: "https://push.exemplo/renovado",
      user_id: "lojista-1",
    });
  });

  it("falha transitória no religar em Pedidos: mostra faixa no painel e retenta sozinho ao voltar a internet", async () => {
    instalarNavegadorComPush("granted");
    localStorage.setItem(CHAVE_DA_LOJISTA, "1");
    subscribeNoNavegador.mockRejectedValueOnce(new Error("sem rede"));
    const consoleErro = vi.spyOn(console, "error").mockImplementation(() => {});

    await montarPainel("admin-orders");

    expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
    expect(toastErro).not.toHaveBeenCalled();
    const faixa = hospedeiro.querySelector("[data-aviso-push-parou]");
    expect(faixa).not.toBeNull();
    expect(faixa?.textContent).toContain("parou de receber avisos de pedido");
    expect(faixa?.textContent).toContain("Religar avisos");

    // A rede estabiliza: `online` libera a trava, religa e remove a faixa.
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await assentar();
    await assentar();

    expect(subscribeNoNavegador).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(hospedeiro.querySelector("[data-aviso-push-parou]")).toBeNull();
    consoleErro.mockRestore();
  });

  it("controle: quem desligou de propósito (sem marcador) não religa no online/focus nem vê faixa", async () => {
    instalarNavegadorComPush("granted");

    await montarPainel("admin-orders");
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("focus"));
    });
    await assentar();

    expect(subscribeNoNavegador).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(hospedeiro.querySelector("[data-aviso-push-parou]")).toBeNull();
  });

  it("inscrição presente: negada mostra faixa, liberada some", async () => {
    instalarNavegadorComPush("denied");
    localStorage.setItem(CHAVE_DA_LOJISTA, "1");
    const guardada = criarInscricao("https://push.exemplo/guardada");
    inscricaoAtual = guardada;

    await montarPainel("admin-orders");

    const faixa = hospedeiro.querySelector("[data-aviso-push-parou]");
    expect(faixa).not.toBeNull();
    expect(faixa?.textContent).toContain("Avisos de pedido bloqueados");
    expect(faixa?.textContent).not.toContain("Religar avisos");

    vi.stubGlobal("Notification", { permission: "granted", requestPermission });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await assentar();

    expect(hospedeiro.querySelector("[data-aviso-push-parou]")).toBeNull();
    expect(guardada.unsubscribe).not.toHaveBeenCalled();
  });
});
