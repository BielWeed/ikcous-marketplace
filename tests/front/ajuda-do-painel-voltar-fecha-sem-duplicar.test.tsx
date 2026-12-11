// @vitest-environment jsdom
//
// Regressão do botão Voltar do Android na ajuda do painel (AdminHelpModal):
// antes ela não usava `useVoltarFechaAFolha`, então o Voltar do aparelho
// caía direto no roteador do App (abrindo "Alterações não salvas" ou saindo
// da tela). Agora ela mesma fecha antes da guarda, sem duplicar onde o pai
// já trata (`AdminShippingView` e `AdminProductFormView`).
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const espera = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("AdminHelpModal — Voltar do Android fecha a ajuda sem duplicar no pai", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    globalThis.history.replaceState(
      { view: "admin-banners" },
      "",
      "/admin-banners",
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.className = "";
    globalThis.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("Voltar do Android fecha a ajuda antes da guarda do App e não sai da tela", async () => {
    const { AdminHelpModal } = await import(
      "@/components/admin/AdminHelpModal"
    );
    const onClose = vi.fn();
    const guardaDoApp = vi.fn();
    const ouvirApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      guardaDoApp();
    };
    globalThis.addEventListener("popstate", ouvirApp);

    try {
      await act(async () => {
        raiz.render(
          <AdminHelpModal
            fecharAoVoltar
            isOpen
            onClose={onClose}
            title="Guia de Banners"
          >
            <p>Ajuda</p>
          </AdminHelpModal>,
        );
      });

      expect(globalThis.history.state).toMatchObject({
        view: "admin-banners",
        folhaDePolitica: true,
      });

      await act(async () => {
        globalThis.history.back();
        await espera(60);
      });

      expect(onClose).toHaveBeenCalledTimes(1);
      expect(guardaDoApp).not.toHaveBeenCalled();
      expect(globalThis.location.pathname).toBe("/admin-banners");
    } finally {
      globalThis.removeEventListener("popstate", ouvirApp);
    }
  });

  it("fechar pelo botão devolve a entrada no histórico sem deixar órfã", async () => {
    const { AdminHelpModal } = await import(
      "@/components/admin/AdminHelpModal"
    );
    const renderizar = (aberta: boolean) =>
      act(async () => {
        raiz.render(
          <AdminHelpModal
            fecharAoVoltar
            isOpen={aberta}
            onClose={() => {}}
            title="Guia"
          >
            <p>Ajuda</p>
          </AdminHelpModal>,
        );
      });

    await renderizar(true);
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    const voltarSpy = vi.spyOn(globalThis.history, "back");
    await renderizar(false);
    await act(async () => {
      await espera(60);
    });

    expect(voltarSpy).toHaveBeenCalledTimes(1);
    expect(globalThis.history.state).toEqual({ view: "admin-banners" });
  });

  it("com fecharAoVoltar=false não empilha histórico nem intercepta o Voltar (evita duplicar no pai)", async () => {
    const { AdminHelpModal } = await import(
      "@/components/admin/AdminHelpModal"
    );
    const onClose = vi.fn();
    const pushSpy = vi.spyOn(globalThis.history, "pushState");

    await act(async () => {
      raiz.render(
        <AdminHelpModal
          isOpen
          onClose={onClose}
          title="Como cadastrar um produto"
          fecharAoVoltar={false}
        >
          <p>Ajuda</p>
        </AdminHelpModal>,
      );
    });

    expect(pushSpy).not.toHaveBeenCalled();
    expect(globalThis.history.state).toEqual({ view: "admin-banners" });
  });
});
