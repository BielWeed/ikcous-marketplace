// @vitest-environment jsdom
//
// Achado 8 da auditoria de 20/08/2026
// (docs/auditoria/2026-08-20-painel-pedidos-produtos.md): a conta de margem e
// ROI do cartão detalhado de produto usava `costPrice || 0` — "sem custo
// cadastrado" virava "custo é zero", e custo zero produzia margem de 100%
// (o melhor número do painel) junto com ROI de 0% no MESMO cartão. A
// etiqueta "Custo Suspeito" também pulava exatamente esse caso, porque a
// condição exigia `costPrice > 0`.
//
// PRIMEIRA ETAPA da correção: `hasCost` separou os dois estados que o
// `|| 0` do hook fundia — e, enquanto o hook achava null em 0, zero contava
// como ausência: a tela mostrava "—" (precedente de AdminCustomersView.tsx:
// 249-250, "Ticket Médio") em vez de afirmar número que ninguém mediu.
//
// SEGUNDA ETAPA (este arquivo, migration 20261024000000): o hook parou de
// achatar e os dois estados chegam DISTINTOS do banco. null = sem custo
// medido → segue sem afirmar número ("—"); 0 = brinde de custo zero DE
// PROPÓSITO → volta a afirmar margem 100% verdadeira, capital R$ 0,00 e
// etiqueta "Custo Suspeito". Com custo real (> 0) a conta continua BYTE A
// BYTE a mesma de sempre.
//
// Monta `AdminProductsView` de verdade (sem @testing-library: createRoot +
// act do React puro), mesmo padrão de
// admin-products-kpi-apos-mexer-no-catalogo.test.tsx — reaproveitado aqui
// porque já resolveu os mesmos obstáculos de montar esta tela (Radix sem
// PointerEvent, IntersectionObserver/ResizeObserver/matchMedia ausentes no
// jsdom). A visualização padrão é "compact" (não mostra margem/ROI); os
// testes pré-carregam `admin_products_view_mode = "detailed"` no dublê de
// `localStorage` para cair direto no cartão detalhado, que é onde o achado
// 8 vive.
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deleteProduct = vi.fn();
const addProduct = vi.fn();
const loadProducts = vi.fn();
const toggleProductStatus = vi.fn();
const onNavigate = vi.fn();
const fetchExecutiveSummary = vi.fn();

// Mutado por cada teste antes de montar — é o que o mock de `useProducts`
// abaixo devolve.
let produtosMock: any[] = [];

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: produtosMock,
    fetchProduct: async (id: string) =>
      produtosMock.find((produto) => produto.id === id),
    loading: false,
    deleteProduct,
    toggleProductStatus,
    addProduct,
    loadProducts,
    // Laudo 0109 (A2): a duplicação agora copia os arquivos do storage
    // antes de criar a cópia — aqui basta a identidade, o storage não é o
    // assunto deste arquivo.
    copiarImagemParaDuplicacao: async (url: string) => url,
  }),
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: {
      inventory: {
        totalCost: 500,
        totalValue: 900,
        totalRevenue: 900,
        revenueWithoutCost: 0,
        productsWithoutCost: 0,
        productsWithCost: 1,
      },
    },
    fetchExecutiveSummary,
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

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
    disabled,
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({
    open,
    children,
  }: {
    open: boolean;
    children: ReactNode;
  }) => (open ? <div>{children}</div> : null),
  AlertDialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogDescription: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AlertDialogAction: ({
    children,
    onClick,
    "aria-label": ariaLabel,
  }: {
    children: ReactNode;
    onClick?: () => void;
    "aria-label"?: string;
  }) => (
    <button type="button" onClick={onClick} aria-label={ariaLabel}>
      {children}
    </button>
  ),
  AlertDialogCancel: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
  },
}));

// jsdom não implementa IntersectionObserver -- LazyImage (usado pelo card de
// produto) cria um a cada montagem.
class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// jsdom não implementa ResizeObserver -- embla-carousel-react (usado por
// AdminKpiCarousel) cria um a cada montagem.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão já
// usado em address-form-cep-race.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function montarProduto(overrides: Record<string, unknown>) {
  produtosMock = [
    {
      id: "prod-1",
      name: "Produto de Teste",
      category: "Geral",
      images: [
        "https://proj.supabase.co/storage/v1/object/public/products/foto1.jpg",
      ],
      isActive: true,
      stock: 20,
      price: 100,
      ...overrides,
    },
  ];
}

describe("AdminProductsView — achado 8: produto sem custo não afirma margem/ROI falsos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    loadProducts.mockResolvedValue({ products: produtosMock, total: 1 });
    fetchExecutiveSummary.mockResolvedValue(null);
    addProduct.mockResolvedValue(undefined);
    toggleProductStatus.mockResolvedValue(true);

    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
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
    // Mesmo padrão de admin-products-kpi-apos-mexer-no-catalogo.test.tsx: um
    // Map de verdade, pré-carregado com "detailed" — a visualização padrão
    // real é "compact" (AdminProductsView.tsx:169-172) e não mostra
    // margem/ROI/etiqueta nenhuma; o achado 8 vive só no cartão detalhado.
    const armazem = new Map<string, string>([
      ["admin_products_view_mode", "detailed"],
    ]);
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

  async function montar() {
    const { AdminProductsView } = await import(
      "@/views/admin/AdminProductsView"
    );

    await act(async () => {
      raiz.render(<AdminProductsView onNavigate={onNavigate} active={true} />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    const abrir = hospedeiro.querySelector<HTMLButtonElement>(
      `button[aria-controls="metricas-produto-${produtosMock[0].id}"]`,
    );
    expect(abrir).not.toBeNull();
    await act(async () => abrir?.click());
  }

  /** Raiz do cartão detalhado de UM produto — classe exclusiva
   * (`content-visibility-detailed-card`, AdminProductsView.tsx:1462).
   * Necessário para escopar as buscas abaixo: o rótulo "Dinheiro parado em
   * estoque" (antes "Capital Alocado")
   * também existe no dicionário do modal de ajuda global (~linha 920),
   * sempre presente no DOM mesmo fechado (Radix Dialog sem `forceMount`
   * ainda assim renderizou o conteúdo neste jsdom) — sem escopo, `find()`
   * pegava esse rótulo primeiro e devolvia `null` (o parágrafo de
   * explicação ao lado dele não é o valor que este teste quer). */
  function cartaoDoProduto(): HTMLElement {
    const cartao = hospedeiro.querySelector(
      ".content-visibility-detailed-card",
    );
    if (!cartao)
      throw new Error("Cartão detalhado do produto não está na tela.");
    return cartao as HTMLElement;
  }

  /** Os spans de margem e ROI compartilham a mesma combinação de classes,
   * exclusiva do cartão detalhado (AdminProductsView.tsx:~1569/~1596) —
   * ordem de aparição no DOM é margem primeiro, ROI depois, pela ordem do
   * JSX. */
  function lerMargemERoi() {
    const spans = [
      ...cartaoDoProduto().querySelectorAll(
        "span.font-black.tracking-tighter.tabular-nums",
      ),
    ];
    expect(spans).toHaveLength(2);
    return {
      margemTexto: spans[0].textContent,
      roiTexto: spans[1].textContent,
    };
  }

  /** Acha o valor pelo RÓTULO vizinho ("Dinheiro parado em estoque" /
   * "Lucro bruto do estoque"),
   * escopado ao cartão do produto — em vez de por classe Tailwind com
   * barra (`text-white/80`), que exigiria escapar "/" no seletor CSS. */
  function lerValorPeloRotulo(rotulo: string): string | null {
    const elementoRotulo = [
      ...cartaoDoProduto().querySelectorAll("span, p"),
    ].find((el) => el.textContent === rotulo);
    const valor = elementoRotulo?.nextElementSibling;
    // O lucro vem de `formatarBRLComSinal` (espaço sem quebra depois do "R$").
    return valor?.textContent?.replace(/\u00a0/g, " ") ?? null;
  }

  function lerCapitalEPotencial() {
    return {
      capitalTexto: lerValorPeloRotulo("Dinheiro parado em estoque"),
      potencialTexto: lerValorPeloRotulo("Lucro bruto do estoque"),
    };
  }

  it("custo AUSENTE (costPrice indefinido): não afirma 100,0% nem 100.0% em lugar nenhum, mostra '—'", async () => {
    montarProduto({ price: 100, stock: 10 });
    // biome-ignore lint/performance/noDelete: o cenario deste teste e a propriedade AUSENTE, nao presente-com-undefined. Trocar por `= undefined` deixaria a chave existindo e testaria outro caso — o proprio nome do teste diz "costPrice indefinido".
    delete produtosMock[0].costPrice;

    await montar();

    const { margemTexto, roiTexto } = lerMargemERoi();
    expect(margemTexto).toBe("—");
    expect(roiTexto).toBe("—");
    expect(hospedeiro.textContent).not.toContain("100,0%");
    expect(hospedeiro.textContent).not.toContain("100.0%");

    const { capitalTexto, potencialTexto } = lerCapitalEPotencial();
    expect(capitalTexto).toBe("—");
    expect(potencialTexto).toBe("—");
  });

  it("custo AUSENTE: mostra a etiqueta de aviso", async () => {
    montarProduto({ price: 100, stock: 10 });
    // biome-ignore lint/performance/noDelete: o cenario deste teste e a propriedade AUSENTE, nao presente-com-undefined. Trocar por `= undefined` deixaria a chave existindo e testaria outro caso — o proprio nome do teste diz "costPrice indefinido".
    delete produtosMock[0].costPrice;

    await montar();

    expect(hospedeiro.textContent).toContain("Sem Custo Cadastrado");
  });

  // Segunda etapa (migration 20261024000000): agora custo zero MEDIDO chega
  // do banco como 0 e ausência chega como null. O brinde de custo zero de
  // propósito volta a afirmar números — e "Sem Custo Cadastrado" fica só
  // para quem não tem custo nenhum.
  it("custo ZERO medido (brinde de propósito): margem 100% afirmada, capital R$ 0,00 e etiqueta Custo Suspeito", async () => {
    montarProduto({ price: 100, stock: 10, costPrice: 0 });

    await montar();

    // Margem = (100-0)/100*100 = 100%. Número verdadeiro: o produto não tem
    // custo, e é isso que a margem diz.
    // Onda J: percentual em pt-BR, com vírgula.
    const { margemTexto } = lerMargemERoi();
    expect(margemTexto).toBe("100,0%");

    // ROI = (100-0)/0*100 = divisão por zero — não é número, vira "—".
    const { roiTexto } = lerMargemERoi();
    expect(roiTexto).toBe("—");

    // invested = 0 * 10 = 0 ; totalProfit = 100*10 - 0 = 1000.
    const { capitalTexto, potencialTexto } = lerCapitalEPotencial();
    expect(capitalTexto).toBe("R$ 0,00");
    expect(potencialTexto).toBe("+R$ 1.000,00");

    expect(hospedeiro.textContent).toContain("Custo Suspeito");
    expect(hospedeiro.textContent).not.toContain("Sem Custo Cadastrado");
  });

  it("custo AUSENTE de verdade (costPrice null): segue sem afirmar número e mostra Sem Custo Cadastrado", async () => {
    montarProduto({ price: 100, stock: 10, costPrice: null });

    await montar();

    const { margemTexto, roiTexto } = lerMargemERoi();
    expect(margemTexto).toBe("—");
    expect(roiTexto).toBe("—");

    const { capitalTexto, potencialTexto } = lerCapitalEPotencial();
    expect(capitalTexto).toBe("—");
    expect(potencialTexto).toBe("—");

    expect(hospedeiro.textContent).toContain("Sem Custo Cadastrado");
    expect(hospedeiro.textContent).not.toContain("Custo Suspeito");
  });

  it("caso-limite (regressão): custo NORMAL continua com os números de sempre, sem etiqueta de aviso", async () => {
    montarProduto({ price: 15, stock: 20, costPrice: 10 });

    await montar();

    const { margemTexto, roiTexto } = lerMargemERoi();
    // margin = (15-10)/15*100 = 33.333...% ; roi = (15-10)/10*100 = 50%
    expect(margemTexto).toBe("33,3%");
    expect(roiTexto).toBe("50,0%");

    const { capitalTexto, potencialTexto } = lerCapitalEPotencial();
    // invested = 10 * 20 = 200 ; totalProfit = 15*20 - 200 = 100
    expect(capitalTexto).toBe("R$ 200,00");
    // Achado 14 da auditoria de 20/08/2026: "Lucro bruto do estoque" passou a usar
    // `minimumFractionDigits: 2`, como os vizinhos — "+R$ 100", sem casas
    // decimais, deixou de ser um jeito válido de escrever dinheiro aqui.
    expect(potencialTexto).toBe("+R$ 100,00");

    expect(hospedeiro.textContent).not.toContain("Sem Custo Cadastrado");
    expect(hospedeiro.textContent).not.toContain("Custo Suspeito");

    // Resto do jargão (painel simples, onda 3): os cartões do topo e a
    // ajuda falam a língua da loja; o número continua o mesmo.
    const tela = hospedeiro.textContent ?? "";
    expect(tela).toContain("Dinheiro parado em estoque");
    expect(tela).toContain("Lucro bruto potencial");
    // O KPI do topo é markup ((Preço−Custo)÷Custo): "Margem" é só a do
    // produto, calculada sobre o preço. Os dois não podem ter o mesmo nome.
    // Onda J: o CARTÃO do topo se chama "Lucro sobre o custo" (sem
    // ROI/Portfólio). Procurar só o texto na tela passaria com o rótulo do
    // cartão revertido, porque o cartão detalhado do produto também usa essa
    // frase — então sobe do subtítulo (exclusivo do cartão) até o menor
    // elemento que tem o rótulo, e esse elemento tem que ser o cartão:
    // com o valor (900 − 500) ÷ 500 = "80,0%" e sem rótulo de outro cartão.
    await act(async () =>
      hospedeiro
        .querySelector<HTMLButtonElement>(
          'section[aria-label="Métricas de Produtos"] button[aria-expanded]',
        )!
        .click(),
    );
    const subtitulo = [...hospedeiro.querySelectorAll("*")].find(
      (el) => el.textContent === "Média do estoque com custo",
    );
    expect(subtitulo, "subtítulo do cartão do topo ausente").toBeDefined();
    let cartaoDoKpi = subtitulo?.parentElement ?? null;
    while (
      cartaoDoKpi &&
      !cartaoDoKpi.textContent?.includes("Lucro sobre o custo")
    ) {
      cartaoDoKpi = cartaoDoKpi.parentElement;
    }
    expect(cartaoDoKpi?.textContent).toContain("80,0%");
    expect(cartaoDoKpi?.textContent).not.toContain("Lucro bruto potencial");
    expect(cartaoDoKpi?.textContent).not.toContain("Margem de Lucro");
    expect(tela).not.toContain("Margem %");
    expect(tela).not.toContain("Retorno sobre o custo");
    expect(tela).not.toContain("Capital Alocado");
    expect(tela).not.toContain("Lucro Potencial");
    expect(tela).not.toContain("Rendimento %");
    // Botões da lista: verbo + substantivo em minúscula, como o resto do painel.
    expect(tela).toContain("Novo produto");
    expect(tela).not.toContain("Novo Produto");
  });

  it("custo na faixa suspeita (0,05): etiqueta continua aparecendo, como hoje", async () => {
    montarProduto({ price: 10, stock: 5, costPrice: 0.05 });

    await montar();

    expect(hospedeiro.textContent).toContain("Custo Suspeito");
    expect(hospedeiro.textContent).not.toContain("Sem Custo Cadastrado");

    // Custo > 0 aqui: a conta roda normalmente, não vira "—".
    const { margemTexto, roiTexto } = lerMargemERoi();
    expect(margemTexto).not.toBe("—");
    expect(roiTexto).not.toBe("—");
  });

  // Custo "0" digitado de propósito (brinde) NÃO entra aqui: calcula margem
  // 100% e fica coberto em admin-products-simulador-valores-e-custo-zero.
  it.each([
    ["sim-cost", ""],
    ["sim-price", ""],
    ["sim-price", "0"],
  ])(
    "simulador com %s = '%s': duas medidas indefinidas, sem diagnóstico de risco",
    async (id, valor) => {
      montarProduto({ price: 15, stock: 20, costPrice: 10 });
      await montar();
      const ajuda = hospedeiro.querySelector<HTMLButtonElement>(
        'button[aria-label="Guia e simulador"]',
      );
      expect(ajuda).not.toBeNull();
      await act(async () => ajuda!.click());
      const abrir = [...document.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Abrir simulador de margem",
      );
      expect(abrir).toBeTruthy();
      await act(async () => abrir!.click());

      const campo = document.getElementById(id) as HTMLInputElement;
      expect(campo).not.toBeNull();
      const antes = campo.closest('[role="dialog"]')!;
      expect(antes.textContent).toContain("33,3%");
      expect(antes.textContent).toContain("50,0%");
      expect(antes.textContent).toContain("Margem Saudável (Média do Mercado)");
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(campo, valor);
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const painel = campo.closest('[role="dialog"]')!;
      const medida = (rotulo: string) =>
        [...painel.querySelectorAll("p")].find((p) => p.textContent === rotulo)!
          .parentElement!;
      expect(medida("Margem de Lucro").textContent).toContain("—");
      expect(medida("Lucro sobre o custo (por unidade)").textContent).toContain(
        "—",
      );
      expect(painel.textContent).toContain(
        "Informe preço e custo para avaliar a margem",
      );
      expect(painel.textContent).not.toContain(
        "Margem Crítica (Risco de Prejuízo)",
      );
      expect(painel.textContent).not.toContain(
        "Atenção: margem bruta baixa ou negativa",
      );
    },
  );

  /** O menu de ações do card é um dublê que renderiza os itens como botões
   * reais; a duplicação pede o clique no item e a confirmação no diálogo. */
  async function duplicar() {
    const item = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Duplicar Produto"),
    ) as HTMLButtonElement;
    expect(item).toBeDefined();
    await act(async () => {
      item.click();
      await esperarMicrotarefas();
    });
    const confirmar = [...hospedeiro.querySelectorAll("button")].find(
      (b) =>
        b.getAttribute("aria-label") ===
        "Duplicar Produto: confirmar duplicação",
    ) as HTMLButtonElement;
    expect(confirmar).toBeDefined();
    await act(async () => {
      confirmar.click();
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
  }

  it("DUPLICAR produto sem custo manda costPrice null, não 0", async () => {
    // Produto sem custo: a cópia também nasce sem custo — não com um custo
    // zero que ninguém mediu (o `|| 0` fundia os dois casos). `= undefined`
    // e não `delete`: o mapper real devolve a chave PRESENTE com undefined
    // quando o custo vem null do banco — e é esse objeto que chega aqui.
    montarProduto({ price: 100, stock: 10 });
    (produtosMock[0] as any).costPrice = undefined;

    await montar();
    await duplicar();

    expect(addProduct).toHaveBeenCalledTimes(1);
    const payload = addProduct.mock.calls[0][0];
    expect(payload.name).toMatch(/^Produto de Teste \(Cópia [A-F0-9]{12}\)$/);
    expect(payload.costPrice).toBeNull();
  });

  it("DUPLICAR produto com custo ZERO medido preserva o 0 (não vira null nem some)", async () => {
    // O controle da outra metade: brinde de custo zero de propósito tem a
    // cópia com custo 0 — `?? null` preserva o zero medido.
    montarProduto({ price: 100, stock: 10, costPrice: 0 });

    await montar();
    await duplicar();

    expect(addProduct).toHaveBeenCalledTimes(1);
    expect(addProduct.mock.calls[0][0].costPrice).toBe(0);
  });

  it("sem variação e preço zero: margem é '—', nunca 0,0%", async () => {
    montarProduto({
      id: "11111111-1111-4111-8111-111111111111",
      price: 0,
      stock: 5,
      costPrice: 10,
    });

    await montar();

    const { margemTexto, roiTexto } = lerMargemERoi();
    expect(margemTexto).toBe("—");
    expect(margemTexto).not.toBe("0,0%");
    expect(roiTexto).toBe("-100,0%");
  });
});
