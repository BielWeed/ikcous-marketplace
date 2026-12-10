// @vitest-environment jsdom
//
// Achado 4: no Fechar venda, tocar em "Cancelar" ou apertar Voltar do celular
// no diálogo "Apagar a venda em andamento?" (`useConfirmarAcao`) fechava o
// FechamentoDaVenda inteiro em navegadores reais, porque o ouvinte `popstate`
// do App corre primeiro e `useConfirmarAcao` não passava `antesDaGuarda = true`
// ao `useVoltarFechaAFolha`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    functions: { invoke: vi.fn() },
  },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: () => null,
}));

import {
  type ItemDoCupom,
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const CHAVE_DO_RASCUNHO = "admin_pdv_venda_draft:lojista-1";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

describe("FechamentoDaVenda — Cancelar/Voltar em 'Apagar a venda em andamento?' mantém o fechamento aberto no navegador real", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desvioDoApp: (() => void) | null;
  let ouvinteDoApp: ((e: PopStateEvent) => void) | null;

  const onSetBackOverride = vi.fn((fn: unknown) => {
    desvioDoApp =
      typeof fn === "function"
        ? (fn as () => (() => void) | null)()
        : (fn as (() => void) | null);
  });

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    rpcMock.mockReset();
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: "23505", message: "duplicate key" },
    });

    desvioDoApp = null;
    onSetBackOverride.mockClear();

    globalThis.history.replaceState(
      { view: "admin-orders" },
      "",
      "/admin-orders",
    );
    globalThis.history.pushState({ view: "admin-pdv" }, "", "/admin-pdv");

    // Ordem real do App.tsx: `consumirVoltarDaFolhaAntesDaGuarda` antes de
    // `backOverrideRef.current()`. Captura ANTES da montagem reproduz a ordem
    // de disparo do navegador real no jsdom.
    ouvinteDoApp = (e: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(e)) return;
      if (desvioDoApp) {
        desvioDoApp();
      }
    };
    globalThis.addEventListener("popstate", ouvinteDoApp, true);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    if (ouvinteDoApp) {
      globalThis.removeEventListener("popstate", ouvinteDoApp, true);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function abrirConfirmacaoDeVendaNova(): Promise<void> {
    localStorage.setItem(
      CHAVE_DO_RASCUNHO,
      serializarRascunho({
        ...estadoInicialDaVenda(() => "chave-23505"),
        etapa: "fechamento",
        itens: [ITEM],
        pagamento: "cash",
      }),
    );
    await act(async () => {
      raiz.render(
        <AdminPdvView
          onNavigate={vi.fn()}
          active
          onSetBackOverride={onSetBackOverride}
        />,
      );
      await esperar(20);
    });
    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
      await esperar(40);
    });
    await act(async () => {
      botao(hospedeiro, "Começar uma venda nova")!.click();
      await esperar(40);
    });
    expect(
      document.querySelector('[data-testid="confirmar-acao"]'),
    ).not.toBeNull();
  }

  it("tocar em 'Cancelar' fecha só o diálogo e mantém o Fechar venda aberto", async () => {
    await abrirConfirmacaoDeVendaNova();

    const dialogo = document.querySelector('[data-testid="confirmar-acao"]')!;
    await act(async () => {
      botao(dialogo, "Cancelar")!.click();
      await esperar(80);
    });
    await act(async () => {
      await esperar(80);
    });

    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();
    expect(
      hospedeiro.querySelector('[aria-label="Cobrança da venda"]'),
    ).not.toBeNull();
    expect(globalThis.history.state?.modal).toBe("pdv");
  });

  it("apertar Voltar do celular fecha só o diálogo; um segundo Voltar fecha o Fechar venda", async () => {
    await abrirConfirmacaoDeVendaNova();

    await act(async () => {
      globalThis.history.back();
      await esperar(80);
    });
    await act(async () => {
      await esperar(80);
    });

    expect(document.querySelector('[data-testid="confirmar-acao"]')).toBeNull();
    expect(
      hospedeiro.querySelector('[aria-label="Cobrança da venda"]'),
    ).not.toBeNull();
    expect(globalThis.history.state?.modal).toBe("pdv");

    // Segundo Voltar fecha normalmente a tela de fechamento para o cupom.
    await act(async () => {
      globalThis.history.back();
      await esperar(80);
    });
    await act(async () => {
      await esperar(80);
    });
    expect(
      hospedeiro.querySelector('[aria-label="Cobrança da venda"]'),
    ).toBeNull();
    expect(botao(hospedeiro, "Fechar venda")).toBeDefined();
  });
});
