// @vitest-environment jsdom
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Secao = {
  id: string;
  title: string;
  active: boolean;
  maxItems?: number;
  productIds?: string[];
  isCustom?: boolean;
  layout?: "padrao" | "compacto" | "lateral" | "lateral-duplo";
};

const secaoLancamentos: Secao = {
  id: "new_arrivals",
  title: "Últimos Lançamentos",
  active: true,
  maxItems: 6,
  productIds: [],
  isCustom: false,
};
const secaoKits: Secao = {
  id: "custom_1",
  title: "Kits de presente",
  active: true,
  maxItems: 6,
  productIds: ["p1"],
  isCustom: true,
};

const produto = (id: string, nome: string, criado: number) => ({
  id,
  name: nome,
  price: 100,
  category: "Perfumaria",
  images: [`https://img.exemplo/${id}.jpg`],
  stock: 5,
  isActive: true,
  createdTime: criado,
});

let PRODUTOS = [
  produto("p1", "Kit Perfume", 4),
  produto("p2", "Body Splash", 3),
];
let configDaLoja: { homeSections?: Secao[] } = {};
const updateConfig = vi.fn(async (_: unknown) => true);
let offline = false;

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja, updateConfig }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: PRODUTOS }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => offline,
}));

const toastError = vi.fn();
const toastSuccess = vi.fn();
const toastInfo = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError, info: toastInfo },
}));

vi.mock("framer-motion", async (importOriginal) => {
  const real = await importOriginal<typeof import("framer-motion")>();
  return {
    ...real,
    Reorder: {
      Group: (props: { children: React.ReactNode }) =>
        createElement("div", { "data-testid": "grupo" }, props.children),
      Item: (props: { children: React.ReactNode }) =>
        createElement("div", null, props.children),
    },
  };
});

const { AdminCarouselsView } = await import("@/views/admin/AdminCarouselsView");

let raiz: Root;
let hospedeiro: HTMLDivElement;

async function montar() {
  await act(async () => {
    raiz.render(createElement(AdminCarouselsView, { onNavigate: vi.fn() }));
  });
}

const porRotulo = (rotulo: string, raizBusca: ParentNode = document) => {
  const el = raizBusca.querySelector<HTMLElement>(`[aria-label="${rotulo}"]`);
  if (!el) throw new Error(`sem elemento com aria-label "${rotulo}"`);
  return el;
};

const botaoComTexto = (texto: string, raizBusca: ParentNode = document) => {
  const achado = Array.from(
    raizBusca.querySelectorAll<HTMLElement>("button"),
  ).find((b) => b.textContent?.trim() === texto);
  if (!achado) throw new Error(`sem botão "${texto}"`);
  return achado;
};

const painel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const confirmacao = () =>
  document.querySelector<HTMLElement>('[role="alertdialog"]');

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  updateConfig.mockReset();
  updateConfig.mockImplementation(async () => true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  offline = false;
  PRODUTOS = [produto("p1", "Kit Perfume", 4), produto("p2", "Body Splash", 3)];
  configDaLoja = {
    homeSections: [secaoLancamentos, secaoKits],
  };
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

describe("Item 3 — Corrida gravacaoEmAndamentoRef × onFlush × botões", () => {
  it("focar o título e clicar em Concluir sem alterar o nome durante travado NÃO gera falso erro vermelho", async () => {
    let resolver!: (ok: boolean) => void;
    updateConfig.mockImplementationOnce(
      () =>
        new Promise<boolean>((r) => {
          resolver = r;
        }),
    );

    await montar();
    await clicar(porRotulo("Editar vitrine Kits de presente"));
    // Dispara outra gravação (alterar quantidade) -> gravacaoEmAndamentoRef fica ocupado
    await clicar(botaoComTexto("8", painel() as HTMLElement));
    expect(updateConfig).toHaveBeenCalledTimes(1);

    const campo = painel()?.querySelector<HTMLInputElement>(
      "#vitrine-title-custom_1",
    ) as HTMLInputElement;
    await act(async () => {
      campo.focus();
      campo.blur();
    });

    await clicar(botaoComTexto("Concluir", painel() as HTMLElement));
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(painel()).toBeNull();
    expect(updateConfig).toHaveBeenCalledTimes(1);

    await act(async () => resolver(true));
  });

  it("guarda de gravacaoEmAndamentoRef impede handler de curadoria de abrir diálogo durante gravação em andamento", async () => {
    let resolver!: (ok: boolean) => void;
    updateConfig.mockImplementationOnce(
      () =>
        new Promise<boolean>((r) => {
          resolver = r;
        }),
    );

    await montar();
    await clicar(porRotulo("Editar vitrine Kits de presente"));
    const campo = painel()?.querySelector<HTMLInputElement>(
      "#vitrine-title-custom_1",
    ) as HTMLInputElement;
    const btnProduto = painel()?.querySelector<HTMLButtonElement>(
      '[data-produto-id="p1"]',
    ) as HTMLButtonElement;

    // Mesmo turno síncrono: digita/blur inicia gravacaoEmAndamentoRef, e antes do re-render de travado, clica em p1
    await act(async () => {
      campo.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(campo, "Novo Titulo");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      campo.blur();
      btnProduto.click();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(confirmacao()).toBeNull();
    expect(painel()).not.toBeNull();

    await act(async () => resolver(true));
  });

  it("guarda de gravacaoEmAndamentoRef impede aoVoltarAoAutomatico e aoPedirExclusao durante gravação em andamento", async () => {
    let resolver!: (ok: boolean) => void;
    updateConfig.mockImplementationOnce(
      () =>
        new Promise<boolean>((r) => {
          resolver = r;
        }),
    );

    await montar();
    await clicar(porRotulo("Editar vitrine Kits de presente"));
    const campo = painel()?.querySelector<HTMLInputElement>(
      "#vitrine-title-custom_1",
    ) as HTMLInputElement;

    await act(async () => {
      campo.focus();
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(campo, "Novo Titulo");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      campo.blur();
      botaoComTexto("Automático", painel() as HTMLElement).click();
      botaoComTexto("Excluir", painel() as HTMLElement).click();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(confirmacao()).toBeNull();
    expect(painel()).not.toBeNull();

    await act(async () => resolver(true));
  });
});

describe("Item 5 — handleUpdateLayout no-op", () => {
  it("clicar no layout já selecionado (inclusive Padrão quando undefined) não grava nem acusa offline", async () => {
    offline = true;
    await montar();
    const cartao = document.querySelector<HTMLElement>(
      '[data-vitrine-id="new_arrivals"]',
    ) as HTMLElement;
    await clicar(porRotulo("Layout Padrão", cartao));

    expect(updateConfig).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe("Item 6 — Polimentos 7D e 7E", () => {
  it("7D: desmarcar o único produto de vitrine ainda em modo automático não dispara gravação no-op", async () => {
    PRODUTOS = [produto("p1", "Único Produto", 4)];
    configDaLoja = { homeSections: [secaoLancamentos] };
    await montar();

    await clicar(porRotulo("Editar vitrine Últimos Lançamentos"));
    const btnProduto = painel()?.querySelector<HTMLButtonElement>(
      '[data-produto-id="p1"]',
    ) as HTMLButtonElement;
    expect(btnProduto.getAttribute("aria-pressed")).toBe("true");

    await clicar(btnProduto);
    expect(updateConfig).not.toHaveBeenCalled();
    expect(confirmacao()).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("7E: ao fechar a folha, os produtos continuam marcados durante os 320ms da animação de saída", async () => {
    const getComputedOriginal = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const estilo = getComputedOriginal(el, pseudo);
      if (
        el instanceof Element &&
        el.hasAttribute("data-folha-inferior") &&
        el.getAttribute("data-state") === "closed"
      ) {
        return { ...estilo, animationName: "fadeOut" } as CSSStyleDeclaration;
      }
      return estilo;
    });

    await montar();
    await clicar(porRotulo("Editar vitrine Kits de presente"));
    expect(
      painel()
        ?.querySelector('[data-produto-id="p1"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Inicia fechamento pelo X (sem esperar os 320ms expirarem)
    await act(async () => {
      porRotulo("Fechar", painel() as HTMLElement).click();
    });

    // A folha continua montada animando a saída (data-state="closed") por 320ms;
    // os marcados não podem piscar para false durante a saída.
    const folhaSaindo = document.querySelector<HTMLElement>(
      "[data-folha-inferior]",
    );
    expect(folhaSaindo).not.toBeNull();
    expect(
      folhaSaindo
        ?.querySelector('[data-produto-id="p1"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
  });
});
