// @vitest-environment jsdom
//
// Simulador de lucratividade em Produtos (`AdminProductsView`):
// - campos de preço e custo aceitam formato brasileiro (type="text" + inputMode="decimal")
//   e leem via `parseValorBR`: "1.234,56" vira R$ 1.234,56 (não R$ 1,23);
// - valor negativo é tratado como vazio/0 (não calcula margem/retorno, sem toast);
// - estoque aceita só inteiro ≥ 0 (type="text" + inputMode="numeric"): "2,5" vira 2;
// - custo "0" explícito (brinde) calcula margem 100,0% e mantém retorno como "—";
// - custo vazio segue mostrando "Informe preço e custo para avaliar a margem".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [],
    loading: false,
    deleteProduct: vi.fn(),
    toggleProductStatus: vi.fn(),
    addProduct: vi.fn(),
    loadProducts: vi.fn().mockResolvedValue({ products: [], total: 0 }),
    copiarImagemParaDuplicacao: async (url: string) => url,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: {
      inventory: {
        totalCost: 0,
        totalValue: 0,
        totalRevenue: 0,
        revenueWithoutCost: 0,
        productsWithoutCost: 0,
        productsWithCost: 0,
      },
    },
    fetchExecutiveSummary: vi.fn().mockResolvedValue(null),
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [], addCategory: vi.fn() }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const semNbsp = (texto: string | null | undefined) =>
  (texto ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("AdminProductsView — simulador de lucratividade", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("PointerEvent", MouseEvent);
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

  async function abrirSimulador() {
    const { AdminProductsView } = await import(
      "@/views/admin/AdminProductsView"
    );
    await act(async () => {
      raiz.render(<AdminProductsView onNavigate={vi.fn()} active={true} />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });

    const botaoGuia = hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Guia e simulador"]',
    );
    expect(botaoGuia).not.toBeNull();
    await act(async () => {
      botaoGuia?.click();
      await esperarMicrotarefas();
    });

    const abaSimulador = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Simulador",
    ) as HTMLButtonElement | undefined;
    expect(abaSimulador).toBeDefined();
    await act(async () => {
      abaSimulador?.click();
      await esperarMicrotarefas();
    });
  }

  async function definirCampo(id: string, valor: string) {
    const campo = document.getElementById(id) as HTMLInputElement | null;
    if (!campo) throw new Error(`Campo #${id} ausente.`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(campo, valor);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function dialogo(): HTMLElement {
    const el = document.querySelector('[role="dialog"]') as HTMLElement | null;
    if (!el) throw new Error("Diálogo do simulador ausente.");
    return el;
  }

  function valorDaCaixa(rotulo: string): string {
    const p = [...dialogo().querySelectorAll("p")].find(
      (el) => el.textContent?.trim() === rotulo,
    );
    if (!p?.nextElementSibling) {
      throw new Error(`Caixa '${rotulo}' ausente.`);
    }
    return semNbsp(p.nextElementSibling.textContent);
  }

  it("usa campos text com teclado decimal para reais e numeric para estoque", async () => {
    await abrirSimulador();

    const custo = document.getElementById("sim-cost") as HTMLInputElement;
    const preco = document.getElementById("sim-price") as HTMLInputElement;
    const estoque = document.getElementById("sim-stock") as HTMLInputElement;

    expect(custo.type).toBe("text");
    expect(custo.getAttribute("inputmode")).toBe("decimal");
    expect(preco.type).toBe("text");
    expect(preco.getAttribute("inputmode")).toBe("decimal");
    expect(estoque.type).toBe("text");
    expect(estoque.getAttribute("inputmode")).toBe("numeric");
  });

  it("lê '1.234,56' e '1.234' no custo/preço como reais em pt-BR, nunca R$ 1,23", async () => {
    await abrirSimulador();

    await definirCampo("sim-cost", "1.234,56");
    await definirCampo("sim-price", "2.234,56");
    await definirCampo("sim-stock", "1");

    expect(valorDaCaixa("Capital de Lote (Custo)")).toBe("R$ 1.234,56");
    expect(valorDaCaixa("Lucro bruto por unidade")).toBe("R$ 1.000,00");
    expect(valorDaCaixa("Lucro bruto do lote simulado")).toBe("R$ 1.000,00");
    expect(semNbsp(dialogo().textContent)).toContain(
      "Faturamento Potencial: R$ 2.234,56",
    );
    expect(semNbsp(dialogo().textContent)).not.toContain("R$ 1,23");

    await definirCampo("sim-cost", "1.234");
    await definirCampo("sim-price", "2.000");
    expect(valorDaCaixa("Capital de Lote (Custo)")).toBe("R$ 1.234,00");
    expect(valorDaCaixa("Lucro bruto por unidade")).toBe("R$ 766,00");
  });

  it("valor negativo não calcula margem nem retorno e não dispara toast", async () => {
    await abrirSimulador();

    await definirCampo("sim-cost", "-10");
    await definirCampo("sim-price", "100,00");
    await definirCampo("sim-stock", "5");

    expect(valorDaCaixa("Margem de Lucro")).toBe("—");
    expect(valorDaCaixa("Lucro sobre o custo (por unidade)")).toBe("—");
    expect(valorDaCaixa("Capital de Lote (Custo)")).toBe("R$ 0,00");
    expect(semNbsp(dialogo().textContent)).toContain(
      "Informe preço e custo para avaliar a margem",
    );

    await definirCampo("sim-cost", "10,00");
    await definirCampo("sim-price", "-15");

    expect(valorDaCaixa("Margem de Lucro")).toBe("—");
    expect(valorDaCaixa("Lucro sobre o custo (por unidade)")).toBe("—");
    expect(semNbsp(dialogo().textContent)).toContain(
      "Faturamento Potencial: R$ 0,00",
    );

    await definirCampo("sim-price", "15,00");
    await definirCampo("sim-stock", "-5");

    expect(
      (document.getElementById("sim-stock") as HTMLInputElement).value,
    ).toBe("");
    expect(valorDaCaixa("Capital de Lote (Custo)")).toBe("R$ 0,00");
    expect(valorDaCaixa("Lucro bruto do lote simulado")).toBe("R$ 0,00");

    expect(toastMock.error).not.toHaveBeenCalled();
    expect(toastMock.warning).not.toHaveBeenCalled();
    expect(toastMock.info).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("estoque '2,5' descarta os decimais e vira 2", async () => {
    await abrirSimulador();

    await definirCampo("sim-cost", "10,00");
    await definirCampo("sim-price", "15,00");
    await definirCampo("sim-stock", "2,5");

    expect(
      (document.getElementById("sim-stock") as HTMLInputElement).value,
    ).toBe("2");
    expect(valorDaCaixa("Capital de Lote (Custo)")).toBe("R$ 20,00");
    expect(valorDaCaixa("Lucro bruto do lote simulado")).toBe("R$ 10,00");
    expect(semNbsp(dialogo().textContent)).toContain(
      "Faturamento Potencial: R$ 30,00",
    );
  });

  it("custo '0' explícito calcula margem 100,0% e retorno sobre custo fica em '—'", async () => {
    await abrirSimulador();

    await definirCampo("sim-cost", "0");
    await definirCampo("sim-price", "100,00");
    await definirCampo("sim-stock", "10");

    expect(valorDaCaixa("Margem de Lucro")).toBe("100,0%");
    expect(valorDaCaixa("Lucro sobre o custo (por unidade)")).toBe("—");
    expect(valorDaCaixa("Lucro bruto por unidade")).toBe("R$ 100,00");
    expect(valorDaCaixa("Capital de Lote (Custo)")).toBe("R$ 0,00");
    expect(semNbsp(dialogo().textContent)).toContain(
      "Margem Excelente (Alta Rentabilidade)",
    );
    expect(semNbsp(dialogo().textContent)).not.toContain(
      "Informe preço e custo para avaliar a margem",
    );
    expect(semNbsp(dialogo().textContent)).not.toContain("Infinity");
    expect(semNbsp(dialogo().textContent)).not.toContain("NaN");
  });

  it("campo de custo vazio mostra 'Informe preço e custo para avaliar a margem'", async () => {
    await abrirSimulador();

    await definirCampo("sim-cost", "");
    await definirCampo("sim-price", "100,00");

    expect(valorDaCaixa("Margem de Lucro")).toBe("—");
    expect(valorDaCaixa("Lucro sobre o custo (por unidade)")).toBe("—");
    expect(semNbsp(dialogo().textContent)).toContain(
      "Informe preço e custo para avaliar a margem",
    );
  });
});
