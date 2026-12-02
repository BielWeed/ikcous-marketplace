// @vitest-environment jsdom
//
// A tela "Avisar clientes" deixava a lojista mandar "Promoção de hoje!" para
// toda a lista com a loja PAUSADA (ou em manutenção): a cliente tocava no aviso,
// montava o carrinho e só no último clique lia "Esta loja não está aceitando
// pedidos". A tela não dizia nada.
//
// Conserto: a tela lê o mesmo dado que o Início usa
// (`situacao_das_vendas_da_loja()`) e mostra, acima do botão de enviar, uma
// linha em português simples. Só AVISA: o botão continua funcionando (o aviso
// pode ser sobre um pedido já feito).
//
// O que este arquivo prende:
//   1. Loja pausada e loja em manutenção: a linha aparece, antes do botão.
//   2. Loja que aceita pedido, resposta torta ou leitura que falha: nada
//      aparece (na dúvida a tela não afirma pausa).
//   3. O botão de enviar não é travado pela pausa.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { respostaDaSituacao } = vi.hoisted(() => ({
  respostaDaSituacao: {
    atual: (() =>
      Promise.resolve({ data: null, error: null })) as () => unknown,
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
  usePushNotifications: () => ({ isSupported: true, subscribe: vi.fn() }),
}));

vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "push_subscriptions") {
        return {
          select: () => Promise.resolve({ count: 8, error: null }),
        };
      }
      return {
        select: () => ({
          not: () => ({
            order: () => ({
              limit: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
          eq: () => ({
            order: () =>
              Object.assign(Promise.resolve({ data: [], error: null }), {
                range: () => Promise.resolve({ data: [], error: null }),
              }),
          }),
        }),
      };
    },
    rpc: (nome: string) =>
      nome === "situacao_das_vendas_da_loja"
        ? respostaDaSituacao.atual()
        : Promise.resolve({ data: 0, error: null }),
    functions: { invoke: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function esperar(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const PAUSADA = {
  aceita: false,
  motivo: "vendas_pausadas",
  pausada_desde: "2026-12-01",
};

describe("Avisar clientes — avisa na tela quando a loja não está vendendo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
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

  const texto = () => hospedeiro.textContent ?? "";
  const aviso = () =>
    hospedeiro.querySelector<HTMLElement>("[data-aviso-da-loja-parada]");

  async function abrirTela(situacao: () => unknown) {
    respostaDaSituacao.atual = situacao;
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(<AdminPushView onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await esperar(50);
    });
  }

  function botaoEnviar(): HTMLButtonElement {
    const botao = Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("Enviar agora para"),
    );
    expect(botao).toBeTruthy();
    return botao as HTMLButtonElement;
  }

  it("loja com as vendas pausadas: a tela diz, em palavras simples, antes do botão", async () => {
    await abrirTela(() => Promise.resolve({ data: PAUSADA, error: null }));

    expect(aviso()).not.toBeNull();
    expect(aviso()?.textContent).toContain("vendas pausadas");
    expect(aviso()?.textContent).toContain("não vai conseguir fazer pedido");
    // Acima do botão de enviar.
    expect(
      aviso()!.compareDocumentPosition(botaoEnviar()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("loja em manutenção: também avisa, com a palavra dela", async () => {
    await abrirTela(() =>
      Promise.resolve({
        data: { aceita: false, motivo: "manutencao", pausada_desde: null },
        error: null,
      }),
    );

    expect(aviso()?.textContent).toContain("em manutenção");
  });

  it("só avisa: o botão de enviar não é travado pela pausa", async () => {
    // O botão pode estar travado por outros motivos (aqui, sem texto digitado
    // ou sem alcance); o que se prende é que a pausa não muda o estado dele.
    await abrirTela(() =>
      Promise.resolve({
        data: { aceita: true, motivo: null, pausada_desde: null },
        error: null,
      }),
    );
    const estadoComLojaVendendo = botaoEnviar().disabled;
    expect(aviso()).toBeNull();

    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await abrirTela(() => Promise.resolve({ data: PAUSADA, error: null }));

    expect(aviso()).not.toBeNull();
    expect(botaoEnviar().disabled).toBe(estadoComLojaVendendo);
  });

  it("loja que aceita pedido: nenhum aviso", async () => {
    await abrirTela(() =>
      Promise.resolve({
        data: { aceita: true, motivo: null, pausada_desde: null },
        error: null,
      }),
    );

    expect(aviso()).toBeNull();
    expect(texto()).not.toContain("vendas pausadas");
  });

  it("leitura que falha, que estoura ou resposta torta: nenhum aviso e a tela segue", async () => {
    await abrirTela(() =>
      Promise.resolve({ data: null, error: { message: "sem a função" } }),
    );
    expect(aviso()).toBeNull();
    expect(texto()).toContain("Enviar agora para");
  });

  it("leitura que explode (rejeita): nenhum aviso e a tela segue", async () => {
    await abrirTela(() => Promise.reject(new Error("rede")));
    expect(aviso()).toBeNull();
    expect(texto()).toContain("Enviar agora para");
  });

  it("resposta torta (aceita sem motivo contraditório): nenhum aviso", async () => {
    await abrirTela(() =>
      Promise.resolve({
        data: { aceita: true, motivo: "vendas_pausadas" },
        error: null,
      }),
    );
    expect(aviso()).toBeNull();
  });
});
