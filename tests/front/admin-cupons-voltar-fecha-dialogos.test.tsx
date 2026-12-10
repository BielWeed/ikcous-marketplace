// @vitest-environment jsdom
//
// Voltar do celular com diálogos das telas de cupom abertos:
//  1. Formulário (`AdminCouponFormView`): com "Essa data já passou" aberto, o
//     Voltar fecha SÓ o diálogo (via `useVoltarFechaAFolha` com `antesDaGuarda`)
//     e NÃO empilha "Alterações Não Salvas"; fechar por "Voltar e ajustar"
//     devolve a entrada sem disparar a guarda.
//  2. Lista (`AdminCouponsView`): com o guia ou "Excluir cupom?" abertos, o
//     Voltar fecha SÓ o diálogo e mantém a tela na lista de cupons; fechar por
//     "Entendi" ou "Cancelar" devolve a entrada para o Voltar seguinte sair.
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import type { Coupon } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockCoupons: Coupon[] = [];
const addCoupon = vi.fn();
const updateCoupon = vi.fn();
const deleteCoupon = vi.fn();
const refreshCoupons = vi.fn();

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({
    coupons: mockCoupons,
    loading: false,
    erroDaListagem: null,
    addCoupon,
    updateCoupon,
    deleteCoupon,
    refreshCoupons,
    alcanceSuportado: false,
    alcanceSondado: false,
    listarClientesDoCupom: vi.fn().mockResolvedValue([]),
    definirClientesDoCupom: vi.fn(),
    buscarClientesParaCupom: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableCoupons: true,
      formasPagamentoEntrega: ["pix", "card", "cash"],
    },
    isLoaded: true,
    updateConfig: vi.fn().mockResolvedValue(true),
    configIndisponivel: false,
    refresh: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));

const cupomBase: Coupon = {
  id: "c1",
  code: "PROMO10",
  type: "percentage",
  value: 10,
  usageCount: 0,
  active: true,
};

let raiz: Root;
let hospedeiro: HTMLDivElement;
let navegacoesDoApp: string[];
let tentativasDaGuarda: number;
const ouvintes: Array<(e: PopStateEvent) => void> = [];

const tela = () =>
  `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

function instalarAppSimulado(obterSujo?: () => boolean) {
  let mostrada = tela();
  // Registrado em captura ANTES da folha: reproduz o navegador real, onde o
  // listener de App.tsx acorda antes da folha e consulta `antesDaGuarda`.
  const ouvinte = (evento: PopStateEvent) => {
    if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
    if (obterSujo?.()) {
      tentativasDaGuarda += 1;
      return;
    }
    const alvo = tela();
    if (alvo === mostrada) return;
    mostrada = alvo;
    navegacoesDoApp.push(alvo);
  };
  ouvintes.push(ouvinte);
  globalThis.addEventListener("popstate", ouvinte, true);
}

async function apertarVoltar() {
  await act(async () => {
    globalThis.history.back();
    await esperar(60);
  });
  await act(async () => {
    await esperar(60);
  });
}

const botaoPorTexto = (texto: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === texto,
  );

beforeEach(() => {
  vi.clearAllMocks();
  updateCoupon.mockResolvedValue(undefined);
  addCoupon.mockResolvedValue({ id: "novo" });
  deleteCoupon.mockResolvedValue(undefined);
  mockCoupons = [cupomBase];
  navegacoesDoApp = [];
  tentativasDaGuarda = 0;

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
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  for (const o of ouvintes.splice(0)) {
    globalThis.removeEventListener("popstate", o, true);
  }
  vi.unstubAllGlobals();
});

describe("AdminCouponFormView — Voltar fecha só 'Essa data já passou' sem empilhar 'Alterações Não Salvas'", () => {
  async function abrirDialogoDataPassada() {
    globalThis.history.replaceState(
      { view: "admin-coupons" },
      "",
      "/admin-coupons",
    );
    globalThis.history.pushState(
      { view: "admin-coupon-form", id: "c1" },
      "",
      "/admin-coupon-form?id=c1",
    );
    let sujo = false;
    instalarAppSimulado(() => sujo);

    const { AdminCouponFormView } = await import(
      "@/views/admin/AdminCouponFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminCouponFormView
          couponId="c1"
          onNavigate={vi.fn()}
          onSetDirty={(dirty) => {
            sujo = dirty;
          }}
        />,
      );
      await esperar(0);
    });

    const campoData = hospedeiro.querySelector(
      "#coupon-valid-until",
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(campoData, "2020-01-10");
      campoData.dispatchEvent(new Event("input", { bubbles: true }));
      await esperar(0);
    });
    expect(sujo).toBe(true);

    await act(async () => {
      botaoPorTexto("Salvar Cupom")?.click();
      await esperar(0);
    });
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Essa data já passou");
  }

  it("Voltar fecha só 'Essa data já passou' e não aciona a guarda; o Voltar seguinte aciona", async () => {
    await abrirDialogoDataPassada();
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();

    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(tentativasDaGuarda).toBe(0);
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-coupon-form");
    expect(updateCoupon).not.toHaveBeenCalled();

    // Sem diálogo aberto, o Voltar seguinte aciona a guarda normalmente.
    await apertarVoltar();
    expect(tentativasDaGuarda).toBe(1);
  });

  it("fechar por 'Voltar e ajustar' devolve a entrada sem disparar a guarda", async () => {
    await abrirDialogoDataPassada();

    await act(async () => {
      botaoPorTexto("Voltar e ajustar")?.click();
      await esperar(150);
    });

    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
    expect(tentativasDaGuarda).toBe(0);
    expect(navegacoesDoApp).toEqual([]);

    await apertarVoltar();
    expect(tentativasDaGuarda).toBe(1);
  });
});

describe("AdminCouponsView — Voltar fecha só o guia ou 'Excluir cupom?' sem sair da tela", () => {
  async function montarLista() {
    globalThis.history.replaceState(
      { view: "admin-settings" },
      "",
      "/admin-settings",
    );
    globalThis.history.pushState(
      { view: "admin-coupons" },
      "",
      "/admin-coupons",
    );
    instalarAppSimulado();

    const { AdminCouponsView } = await import("@/views/admin/AdminCouponsView");
    await act(async () => {
      raiz.render(<AdminCouponsView active={true} onNavigate={vi.fn()} />);
      await esperar(0);
    });
  }

  it("com o guia aberto, Voltar fecha só o guia e fica na lista; o próximo Voltar sai", async () => {
    await montarLista();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Guia de Cupons e Ajuda"]',
        )
        ?.click();
      await esperar(0);
    });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "Guia de Campanhas Promocionais",
    );
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-coupons");

    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["admin-settings|/admin-settings"]);
  });

  it("fechar o guia por 'Entendi' devolve a entrada: o Voltar seguinte sai de primeira", async () => {
    await montarLista();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Guia de Cupons e Ajuda"]',
        )
        ?.click();
      await esperar(0);
    });
    await act(async () => {
      botaoPorTexto("Entendi")?.click();
      await esperar(150);
    });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
    expect(navegacoesDoApp).toEqual([]);

    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["admin-settings|/admin-settings"]);
  });

  it("com 'Excluir cupom?' aberto, Voltar fecha só o diálogo sem excluir e fica na lista", async () => {
    await montarLista();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Excluir cupom PROMO10"]',
        )
        ?.click();
      await esperar(0);
    });
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Excluir cupom?");
    expect(globalThis.history.state?.folhaDePolitica).toBe(true);

    await apertarVoltar();

    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(deleteCoupon).not.toHaveBeenCalled();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-coupons");

    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["admin-settings|/admin-settings"]);
  });

  it("fechar 'Excluir cupom?' por 'Cancelar' devolve a entrada: o Voltar seguinte sai de primeira", async () => {
    await montarLista();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Excluir cupom PROMO10"]',
        )
        ?.click();
      await esperar(0);
    });
    await act(async () => {
      botaoPorTexto("Cancelar")?.click();
      await esperar(150);
    });

    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(deleteCoupon).not.toHaveBeenCalled();
    expect(globalThis.history.state?.folhaDePolitica).not.toBe(true);
    expect(navegacoesDoApp).toEqual([]);

    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["admin-settings|/admin-settings"]);
  });
});
