// @vitest-environment jsdom
//
// O aviso de pedido novo (push) da lojista não pode ficar desligado em silêncio
// fora da tela Início. O hook `usePushNotifications` só montava no Início (o
// cartão), na tela de avisos e fora do painel (o convite) — e dois efeitos de
// CICLO DE VIDA dele ficavam sem rodar em Pedidos, Produtos, PDV:
//
//   (A) o religar sozinho depois que a atualização obrigatória ou a recuperação
//       de chunk desregistra o service worker (a inscrição morre) e o app
//       recarrega no MESMO endereço (ex.: /admin-orders): sem passar pelo
//       Início, os avisos ficavam mortos sem sinal na tela;
//   (B) a mensagem `TIPO_INSCRICAO_DE_PUSH_TROCOU`: o service worker renova a
//       inscrição e avisa as janelas, mas sem o hook montado o endereço novo
//       se perdia.
//
// O conserto monta, dentro do AdminLayout, um componente SEM TELA que cuida só
// desses dois efeitos. O cartão do Início e a tela de avisos passam a não cuidar
// (senão haveria dois ouvintes da mesma mensagem). As regras NÃO mudam: só
// religa com o marcador da conta ligado E a permissão já "granted"; nunca pede
// permissão ao navegador; nunca religa quem desligou de propósito.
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

/** Duble do query builder de contagem do Supabase (`head: true`). */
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
const TROCOU = { tipo: "ikcous:inscricao-de-push-trocou" };

async function assentar() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
}

function inscricaoFalsa(endpoint: string) {
  return {
    endpoint,
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { p256dh: "p", auth: "a" } }),
  };
}

let servico: EventTarget & { ready?: Promise<unknown> };

function instalarNavegadorComPush(permissao: NotificationPermission) {
  servico = Object.assign(new EventTarget(), {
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

async function mensagemDoServiceWorker(data: unknown) {
  await act(async () => {
    servico.dispatchEvent(Object.assign(new Event("message"), { data }));
  });
  await assentar();
}

describe("avisos do aparelho: ciclo de vida fora do Início, dentro do painel", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.resetModules();
    localStorage.clear();
    vi.stubEnv("VITE_VAPID_PUBLIC_KEY", "A".repeat(64));
    usuarioAtual = { id: "lojista-1" };
    upsert.mockResolvedValue({ error: null });
    dono.mockResolvedValue("esta-conta");
    getSubscriptionNoNavegador.mockResolvedValue(null);
    subscribeNoNavegador.mockImplementation(async () =>
      inscricaoFalsa("https://push.exemplo/aparelho-1"),
    );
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
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** O painel numa tela que NÃO é o Início (o cartão não está montado). */
  async function montarPainel(
    currentView: View,
    comCartao = false,
  ): Promise<void> {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    const { CartaoDeAvisosDoAparelho } = await import(
      "@/components/admin/inicio/CartaoDeAvisosDoAparelho"
    );
    await act(async () => {
      raiz.render(
        <AdminLayout currentView={currentView} onNavigate={vi.fn()}>
          {comCartao ? <CartaoDeAvisosDoAparelho /> : <div />}
        </AdminLayout>,
      );
    });
    await assentar();
  }

  describe("(A) religar sozinho depois da limpeza do app", () => {
    it("em Pedidos: marcador + granted + sem inscrição religa UMA vez, sem perguntar e sem aviso na tela", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");

      await montarPainel("admin-orders");

      expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
      expect(upsert).toHaveBeenCalledTimes(1);
      expect(upsert.mock.calls[0]?.[0]).toMatchObject({
        endpoint: "https://push.exemplo/aparelho-1",
        user_id: "lojista-1",
      });
      expect(requestPermission).not.toHaveBeenCalled();
      expect(toastSucesso).not.toHaveBeenCalled();
      expect(toastErro).not.toHaveBeenCalled();
    });

    it("CONTROLE: sem marcador (desligou de propósito) não religa nem pergunta", async () => {
      instalarNavegadorComPush("granted");

      await montarPainel("admin-orders");

      expect(subscribeNoNavegador).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
      expect(requestPermission).not.toHaveBeenCalled();
    });

    it.each(["default", "denied"] as const)(
      "CONTROLE: permissão '%s' com marcador não religa e nunca pergunta ao navegador",
      async (permissao) => {
        instalarNavegadorComPush(permissao);
        localStorage.setItem(CHAVE_DA_LOJISTA, "1");

        await montarPainel("admin-orders");

        expect(subscribeNoNavegador).not.toHaveBeenCalled();
        expect(upsert).not.toHaveBeenCalled();
        expect(requestPermission).not.toHaveBeenCalled();
      },
    );

    it("CONTROLE: marcador de OUTRA conta não vale para a lojista logada", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem("ikcous_push_avisos_ligados:outra-pessoa", "1");

      await montarPainel("admin-orders");

      expect(subscribeNoNavegador).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    });

    it("CONTROLE: aparelho que já está inscrito não é inscrito de novo", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");
      getSubscriptionNoNavegador.mockResolvedValue(
        inscricaoFalsa("https://push.exemplo/aparelho-1"),
      );

      await montarPainel("admin-orders");

      expect(subscribeNoNavegador).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    });

    it("CONTROLE: sem conta logada nada é religado", async () => {
      instalarNavegadorComPush("granted");
      usuarioAtual = null;
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");

      await montarPainel("admin-orders");

      expect(subscribeNoNavegador).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    });

    it("falha ao religar é silenciosa (sem aviso na tela) e não repete ao trocar de tela", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");
      subscribeNoNavegador.mockRejectedValue(new Error("push service fora"));
      const consoleErro = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      await montarPainel("admin-orders");
      expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
      expect(toastErro).not.toHaveBeenCalled();

      // A lojista vai para Produtos: o painel segue montado, só troca a tela.
      await montarPainel("admin-products");

      expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
      expect(toastErro).not.toHaveBeenCalled();
      consoleErro.mockRestore();
    });
  });

  describe("(B) o navegador trocou a inscrição sozinho", () => {
    beforeEach(() => {
      // Antes da troca: inscrito (endereço velho, desta conta). Depois dela o SW
      // já reinscreveu e `subscribe` com a mesma chave devolve a nova.
      getSubscriptionNoNavegador.mockResolvedValue(inscricaoFalsa("velho"));
      subscribeNoNavegador.mockImplementation(async () =>
        inscricaoFalsa("novo"),
      );
    });

    it("em Pedidos: grava o endereço novo desta conta, sem perguntar e sem aviso na tela", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");
      await montarPainel("admin-orders");
      expect(upsert).not.toHaveBeenCalled();

      await mensagemDoServiceWorker(TROCOU);

      expect(upsert).toHaveBeenCalledTimes(1);
      expect(upsert.mock.calls[0]?.[0]).toMatchObject({
        endpoint: "novo",
        user_id: "lojista-1",
      });
      expect(requestPermission).not.toHaveBeenCalled();
      expect(toastSucesso).not.toHaveBeenCalled();
      expect(toastErro).not.toHaveBeenCalled();
    });

    it("CONTROLE: sem marcador a mensagem não grava nada", async () => {
      instalarNavegadorComPush("granted");
      getSubscriptionNoNavegador.mockResolvedValue(null);
      await montarPainel("admin-orders");

      await mensagemDoServiceWorker(TROCOU);

      expect(subscribeNoNavegador).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    });

    it("CONTROLE: permissão que não é 'granted' não grava nem pergunta", async () => {
      instalarNavegadorComPush("default");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");
      await montarPainel("admin-orders");

      await mensagemDoServiceWorker(TROCOU);

      expect(upsert).not.toHaveBeenCalled();
      expect(requestPermission).not.toHaveBeenCalled();
    });

    it("CONTROLE: outra mensagem do service worker é ignorada", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");
      await montarPainel("admin-orders");

      await mensagemDoServiceWorker({
        tipo: "ikcous:abrir-pedido-do-aviso",
        pedidoId: "B",
      });

      expect(upsert).not.toHaveBeenCalled();
    });
  });

  describe("Início com o cartão E o componente sem tela montados", () => {
    it("(A) religa UMA só vez: uma inscrição no navegador e uma gravação", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");

      await montarPainel("admin-dashboard", true);

      expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
      expect(upsert).toHaveBeenCalledTimes(1);
      expect(requestPermission).not.toHaveBeenCalled();
    });

    it("(B) UMA mensagem do service worker vira UMA gravação (não dois ouvintes disputando)", async () => {
      instalarNavegadorComPush("granted");
      localStorage.setItem(CHAVE_DA_LOJISTA, "1");
      getSubscriptionNoNavegador.mockResolvedValue(inscricaoFalsa("velho"));
      subscribeNoNavegador.mockImplementation(async () =>
        inscricaoFalsa("novo"),
      );
      await montarPainel("admin-dashboard", true);
      expect(upsert).not.toHaveBeenCalled();

      await mensagemDoServiceWorker(TROCOU);

      expect(subscribeNoNavegador).toHaveBeenCalledTimes(1);
      expect(upsert).toHaveBeenCalledTimes(1);
    });
  });
});
