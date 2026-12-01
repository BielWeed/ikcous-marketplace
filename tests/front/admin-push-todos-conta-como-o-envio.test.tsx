// @vitest-environment jsdom
//
// Avisar clientes: o número de "Todos os clientes" (no botão do público e na
// pergunta "Push para N aparelhos inscritos") vinha de uma contagem DIRETA da
// tabela de inscrições — e a tabela também guarda o aparelho da lojista (o
// aviso de pedido novo inscreve o celular dela ali). O ENVIO, desde a
// 20261693000000, lê `get_segmented_push_targets`, que deixa a equipe da loja
// de fora. Com só a lojista inscrita a tela dizia "Todos os clientes · 1",
// ela confirmava "Push para 1 aparelho inscrito" e o envio achava 0 ("O número
// de aparelhos mudou de 1 para 0"). Agora o número de "Todos" vem de
// `get_segmented_push_count` — a MESMA regra do envio —, então tela, pergunta e
// envio contam o mesmo público.
//
// O banco falso abaixo guarda as inscrições com a marca `equipe`: a contagem
// direta da tabela vê todas (como a RLS do admin vê), as duas RPCs só as de
// cliente (como a regra do banco).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Inscricao = {
  user_id: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  equipe: boolean;
};

const { banco } = vi.hoisted(() => ({
  banco: {
    inscricoes: [] as Inscricao[],
    chamadasDeRpc: [] as { nome: string; segmento: string }[],
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { realTimeSalesAlerts: false },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ isSupported: false, subscribe: vi.fn() }),
}));
vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const invokeSendPush = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "push_subscriptions") {
        // Contagem direta da tabela: enxerga a lojista também.
        return {
          select: () =>
            Promise.resolve({ count: banco.inscricoes.length, error: null }),
        };
      }
      if (tabela === "push_notifications_log") {
        return {
          select: () => ({
            not: () => ({
              order: () => ({
                limit: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
          insert: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: "log-1" }, error: null }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (tabela === "notificacoes") {
        return { insert: () => Promise.resolve({ error: null }) };
      }
      return {
        select: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
          eq: () => ({ order: () => encadeavelVazio() }),
        }),
      };
    },
    rpc: (nome: string, args: { p_segment: string }) => {
      banco.chamadasDeRpc.push({ nome, segmento: args.p_segment });
      // Regra do banco: campanha é para CLIENTE; a equipe fica de fora. Os
      // grupos (vip, inactive, new) ficam vazios aqui — o assunto é "Todos".
      const clientes = banco.inscricoes
        .filter((i) => !i.equipe)
        .map(({ equipe: _equipe, ...linha }) => linha);
      const lista = args.p_segment === "all" ? clientes : [];
      const r =
        nome === "get_segmented_push_count"
          ? Promise.resolve({ data: lista.length, error: null })
          : Promise.resolve({ data: lista, error: null });
      return Object.assign(r, { order: () => r, range: () => r });
    },
    functions: { invoke: invokeSendPush },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function encadeavelVazio(): Promise<{ data: never[]; error: null }> {
  const p = Promise.resolve({ data: [] as never[], error: null });
  return Object.assign(p, {
    order: () => encadeavelVazio(),
    range: () => encadeavelVazio(),
  });
}

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

const inscricao = (id: string, equipe: boolean): Inscricao => ({
  user_id: id,
  endpoint: `https://push.example/${id}`,
  p256dh: `p-${id}`,
  auth: `a-${id}`,
  equipe,
});

describe("AdminPushView — o número de 'Todos os clientes' é o mesmo do envio", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    invokeSendPush.mockResolvedValue({
      data: { enviados: 1, falharam: 0, falhas: [] },
      error: null,
    });
    banco.inscricoes = [];
    banco.chamadasDeRpc = [];

    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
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
    vi.restoreAllMocks();
  });

  async function abrirTela() {
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(<AdminPushView onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar(80);
    });
  }

  function digitar(
    elemento: HTMLInputElement | HTMLTextAreaElement,
    valor: string,
  ) {
    const prototipo =
      elemento instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototipo, "value")?.set?.call(
      elemento,
      valor,
    );
    elemento.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function preencherMensagem() {
    const campoTitulo =
      hospedeiro.querySelector<HTMLInputElement>("#push-title");
    const campoCorpo =
      hospedeiro.querySelector<HTMLTextAreaElement>("#push-body");
    await act(async () => {
      digitar(campoTitulo!, "Oferta de sábado");
      digitar(campoCorpo!, "Corre que acaba hoje!");
    });
    await act(async () => {
      await esperar(260);
    });
  }

  const botaoDoPublicoTodos = () =>
    Array.from(
      hospedeiro.querySelectorAll<HTMLButtonElement>(
        '[data-testid="carrossel-publico"] button',
      ),
    ).find((b) => (b.textContent ?? "").includes("Todos os clientes"));

  // O número do selo do botão "Todos os clientes" (o primeiro `font-mono`).
  const seloDeTodos = () =>
    botaoDoPublicoTodos()?.querySelector(".font-mono")?.textContent;

  const botaoEnviar = () =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Enviar agora para"),
    ) as HTMLButtonElement;

  const janela = () =>
    document.querySelector<HTMLElement>('[data-testid="confirmar-acao"]');

  it("só a lojista inscrita: 'Todos os clientes' mostra 0, o público fica travado e o envio também", async () => {
    banco.inscricoes = [inscricao("dona", true)];
    await abrirTela();
    await preencherMensagem();

    expect(seloDeTodos()).toBe("0");
    expect(botaoDoPublicoTodos()?.disabled).toBe(true);
    expect(botaoDoPublicoTodos()?.textContent).toContain(
      "nenhum aparelho de cliente cadastrado ainda",
    );
    expect(botaoEnviar().textContent).toContain("0 aparelhos");
    expect(botaoEnviar().disabled).toBe(true);

    await act(async () => {
      botaoEnviar().click();
    });
    await act(async () => {
      await esperar(80);
    });
    expect(janela()).toBeNull();
    expect(invokeSendPush).not.toHaveBeenCalled();
  });

  it("lojista + 1 cliente: mostra 1, a pergunta diz 1 aparelho e o envio vai para a cliente sem aviso de 'mudou'", async () => {
    banco.inscricoes = [inscricao("dona", true), inscricao("cliente", false)];
    await abrirTela();
    await preencherMensagem();

    expect(seloDeTodos()).toBe("1");
    expect(botaoEnviar().textContent).toContain("1 aparelho");
    expect(botaoEnviar().disabled).toBe(false);

    await act(async () => {
      botaoEnviar().click();
    });
    await act(async () => {
      await esperar(80);
    });
    expect(janela()?.textContent).toContain("Push para 1 aparelho inscrito");

    const confirmar = Array.from(
      janela()?.querySelectorAll("button") ?? [],
    ).find((b) => (b.textContent ?? "").includes("Enviar agora"));
    await act(async () => {
      confirmar?.click();
    });
    await act(async () => {
      await esperar(120);
    });

    // Nenhuma segunda pergunta, nenhum "mudou de N para M".
    expect(janela()).toBeNull();
    expect(invokeSendPush).toHaveBeenCalledTimes(1);
    expect(invokeSendPush.mock.lastCall?.[1].body.tokens).toEqual([
      {
        endpoint: "https://push.example/cliente",
        keys: { p256dh: "p-cliente", auth: "a-cliente" },
      },
    ]);
    const { toast } = await import("sonner");
    const tudoQueOToastDisse = JSON.stringify([
      ...vi.mocked(toast.success).mock.calls,
      ...vi.mocked(toast.error).mock.calls,
      ...vi.mocked(toast.warning).mock.calls,
    ]);
    expect(tudoQueOToastDisse).not.toContain("mudou");
  });

  it("o número de 'Todos' é medido pela mesma regra do envio (get_segmented_push_count 'all')", async () => {
    banco.inscricoes = [inscricao("dona", true), inscricao("cliente", false)];
    await abrirTela();

    expect(banco.chamadasDeRpc).toContainEqual({
      nome: "get_segmented_push_count",
      segmento: "all",
    });
  });
});
