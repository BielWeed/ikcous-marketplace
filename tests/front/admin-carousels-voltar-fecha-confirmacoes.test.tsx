// @vitest-environment jsdom
//
// Regressão (Lote 360 #5a) em AdminCarouselsView:
// Os três diálogos de confirmação ("Voltar ao automático?", "Voltar às 3
// vitrines de fábrica?" e "Excluir a vitrine …?") não tinham entrada de
// histórico: o Voltar físico saía da tela inteira de Vitrines.
// Agora o Voltar fecha só o aviso (sem gravar e sem sair da tela) e a
// transição folha ↔ confirmação não dispara corrida de `history.back()`.
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const VITRINE_UUID = "36000005-0001-4000-8000-000000000001";
const PRODUTO_UUID = "36000005-0002-4000-8000-000000000002";

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const onNavigate = vi.fn();
const updateConfig = vi.fn(async () => true);

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      homeSections: [
        {
          id: VITRINE_UUID,
          title: "Presentes",
          active: true,
          isCustom: true,
          maxItems: 6,
          productIds: [PRODUTO_UUID],
        },
      ],
    },
    updateConfig,
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [
      {
        id: PRODUTO_UUID,
        name: "Kit Presente",
        price: 99,
        images: ["https://cdn.fixture.invalid/kit.jpg"],
        isActive: true,
        stock: 5,
      },
    ],
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const { AdminCarouselsView } = await import("@/views/admin/AdminCarouselsView");

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));

const folha = () => document.querySelector<HTMLElement>('[role="dialog"]');
const confirmacao = () =>
  document.querySelector<HTMLElement>('[role="alertdialog"]');

function botaoPorTextoOuAria(rotulo: string, escopo: ParentNode = document) {
  const encontrado = [
    ...escopo.querySelectorAll<HTMLButtonElement>("button"),
  ].find(
    (b) =>
      b.textContent?.trim() === rotulo ||
      b.getAttribute("aria-label") === rotulo,
  );
  expect(encontrado, `botão "${rotulo}" não encontrado`).toBeDefined();
  return encontrado!;
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
    await esperar(20);
  });
}

async function apertarVoltar() {
  await act(async () => {
    globalThis.history.back();
    await esperar(70);
  });
}

describe("AdminCarouselsView — Voltar físico fecha só as confirmações", () => {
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
      { view: "admin-carousels" },
      "",
      "/admin/carousels",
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
    await act(async () => {
      raiz.render(createElement(AdminCarouselsView, { onNavigate }));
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

  it("Voltar ao automático?: sobrevive à troca da folha, Voltar fecha só o aviso e próximo Voltar sai", async () => {
    await clicar(botaoPorTextoOuAria("Editar vitrine Presentes"));
    expect(folha()).not.toBeNull();

    await clicar(botaoPorTextoOuAria("Automático", folha()!));
    // Espera macrotasks para provar ausência de corrida com o fechamento da folha.
    await act(async () => {
      await esperar(80);
    });
    expect(confirmacao()?.textContent).toContain("Voltar ao automático?");
    expect(folha()).toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();
    expect(confirmacao()).toBeNull();
    expect(folha()).toBeNull();
    expect(updateConfig).not.toHaveBeenCalled();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/admin/carousels");

    // Próximo Voltar sai normalmente da tela de Vitrines.
    await apertarVoltar();
    expect(guardaDoApp).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/");
  });

  it("Excluir a vitrine?: Voltar fecha só a confirmação sem excluir; Cancelar reabre a folha com histórico íntegro", async () => {
    await clicar(botaoPorTextoOuAria("Editar vitrine Presentes"));
    await clicar(botaoPorTextoOuAria("Excluir", folha()!));
    await act(async () => {
      await esperar(80);
    });
    expect(confirmacao()?.textContent).toContain(
      'Excluir a vitrine "Presentes"?',
    );
    expect(folha()).toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    // Cancelar volta para a folha sem derrubar a entrada do histórico.
    await clicar(botaoPorTextoOuAria("Cancelar", confirmacao()!));
    await act(async () => {
      await esperar(80);
    });
    expect(confirmacao()).toBeNull();
    expect(folha()).not.toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    // Pede exclusão de novo e fecha pelo Voltar físico.
    await clicar(botaoPorTextoOuAria("Excluir", folha()!));
    await act(async () => {
      await esperar(80);
    });
    expect(confirmacao()?.textContent).toContain(
      'Excluir a vitrine "Presentes"?',
    );

    await apertarVoltar();
    expect(confirmacao()).toBeNull();
    expect(folha()).toBeNull();
    expect(updateConfig).not.toHaveBeenCalled();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/admin/carousels");
  });

  it("Voltar às 3 vitrines de fábrica?: Voltar fecha só a confirmação e Cancelar devolve a entrada", async () => {
    const abrirRestaurar = async () => {
      const gatilho = botaoPorTextoOuAria("Mais ações");
      await act(async () => {
        gatilho.dispatchEvent(
          new MouseEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
            ctrlKey: false,
          }),
        );
        await esperar(20);
      });
      const item = [
        ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
      ].find((el) => el.textContent?.includes("Restaurar padrão"));
      expect(item).toBeDefined();
      await clicar(item!);
    };

    await abrirRestaurar();
    expect(confirmacao()?.textContent).toContain(
      "Voltar às 3 vitrines de fábrica?",
    );
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();
    expect(confirmacao()).toBeNull();
    expect(updateConfig).not.toHaveBeenCalled();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/admin/carousels");

    // Reabrir e cancelar pelo botão devolve a entrada; próximo Voltar sai.
    await abrirRestaurar();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);
    await clicar(botaoPorTextoOuAria("Cancelar", confirmacao()!));
    await act(async () => {
      await esperar(70);
    });
    expect(confirmacao()).toBeNull();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();

    await apertarVoltar();
    expect(guardaDoApp).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/");
  });
});
