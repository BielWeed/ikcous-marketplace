// @vitest-environment jsdom
//
// Regressão (Lote 360 #5b) em AdminFornecedoresView:
// O diálogo de exclusão (`paraExcluir`, "Excluir <nome>?") não tinha entrada
// de histórico, então o Voltar físico saía da tela inteira de Fornecedores.
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import type { Fornecedor } from "@/lib/fornecedores";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FORNECEDOR_UUID = "36000005-0003-4000-8000-000000000003";

const mocks = vi.hoisted(() => ({
  excluir: vi.fn(),
  criar: vi.fn(),
  editar: vi.fn(),
  favoritar: vi.fn(),
  recarregar: vi.fn(),
}));

const FORNECEDOR: Fornecedor = {
  id: FORNECEDOR_UUID,
  nome: "Atacado Fixture",
  whatsapp: "11900000000",
  instagram: null,
  site: null,
  cidade: "São Paulo",
  uf: "SP",
  observacoes: null,
  favorito: false,
};

vi.mock("@/hooks/useFornecedores", () => {
  class ErroDosFornecedores extends Error {}
  return {
    ErroDosFornecedores,
    mensagemDeErroDosFornecedores: (erro: unknown) =>
      erro instanceof ErroDosFornecedores
        ? erro.message
        : "Não deu certo agora. Tente de novo em instantes.",
    useFornecedores: () => ({
      fornecedores: [FORNECEDOR],
      carregando: false,
      erro: null,
      recarregar: mocks.recarregar,
      criar: mocks.criar,
      editar: mocks.editar,
      favoritar: mocks.favoritar,
      excluir: mocks.excluir,
    }),
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));
const confirmacao = () =>
  document.querySelector<HTMLElement>('[role="alertdialog"]');

describe("AdminFornecedoresView — Voltar físico fecha só a confirmação de exclusão", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let guardaDoApp: ReturnType<typeof vi.fn<() => void>>;
  let ouvirApp: (evento: PopStateEvent) => void;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    globalThis.history.replaceState({ view: "home" }, "", "/");
    globalThis.history.pushState(
      { view: "admin-fornecedores" },
      "",
      "/admin-fornecedores",
    );

    guardaDoApp = vi.fn<() => void>();
    ouvirApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      guardaDoApp();
    };
    globalThis.addEventListener("popstate", ouvirApp);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    const { AdminFornecedoresView } = await import(
      "@/views/admin/AdminFornecedoresView"
    );
    await act(async () => {
      raiz.render(
        <AdminFornecedoresView
          active={true}
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
        />,
      );
      await esperar(20);
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    globalThis.removeEventListener("popstate", ouvirApp);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function abrirExclusao() {
    const botao = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.getAttribute("aria-label") === "Excluir Atacado Fixture");
    expect(botao).toBeDefined();
    await act(async () => {
      botao!.click();
      await esperar(20);
    });
  }

  it("Voltar físico fecha só Excluir Atacado Fixture? sem excluir, e Cancelar devolve a entrada", async () => {
    await abrirExclusao();
    expect(confirmacao()?.textContent).toContain("Excluir Atacado Fixture?");
    expect(globalThis.history.state).toMatchObject({
      view: "admin-fornecedores",
      folhaDePolitica: true,
    });

    await act(async () => {
      globalThis.history.back();
      await esperar(70);
    });

    expect(confirmacao()).toBeNull();
    expect(mocks.excluir).not.toHaveBeenCalled();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/admin-fornecedores");

    // Reabrir e cancelar devolve a entrada; o próximo Voltar sai normalmente.
    await abrirExclusao();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
    const cancelar = [
      ...confirmacao()!.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.trim() === "Cancelar");
    expect(cancelar).toBeDefined();
    await act(async () => {
      cancelar!.click();
      await esperar(70);
    });

    expect(confirmacao()).toBeNull();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();

    await act(async () => {
      globalThis.history.back();
      await esperar(70);
    });
    expect(guardaDoApp).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/");
  });
});
