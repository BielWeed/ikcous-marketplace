// @vitest-environment jsdom
//
// Achado 3: produto sem variações — editar preço, promoção ou custo não pode
// entrar em loop infinito quando o banco avança `ultima_atualizacao`:
// 1. se uma venda ou outra edição manteve os três preços intactos, a releitura
//    avança a versão dos preços e o próximo salvar grava sem sobrescrever o
//    estoque vendido;
// 2. se outro aparelho realmente mudou preço/custo/promoção, o formulário
//    esconde a barra verde e abre o painel de comparação com "Confirmar preço
//    digitado" para concluir na própria tela sem precisar sair ou recarregar.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  produto: {} as Record<string, any>,
  filtros: [] as Array<Array<[string, unknown]>>,
  gravacoes: 0,
  versao: 0,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "lojista-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: banco.refresh,
    config: { shippingCoverage: "national" },
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    error: banco.toastError,
    success: banco.toastSuccess,
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

function avancarVersao() {
  banco.produto.ultima_atualizacao = `2026-12-10T13:00:0${++banco.versao}.123456+00:00`;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
    },
    from: (tabela: string) => {
      if (tabela === "product_variants") {
        return {
          select: () => ({
            eq: async () => ({ data: [], error: null }),
          }),
        };
      }
      if (tabela !== "vw_produtos_admin") {
        throw new Error(`Tabela inesperada: ${tabela}`);
      }
      return {
        select: () => {
          const consulta = {
            eq: () => consulta,
            is: () => consulta,
            single: async () => ({
              data: structuredClone(banco.produto),
              error: null,
            }),
            maybeSingle: async () => ({
              data: structuredClone(banco.produto),
              error: null,
            }),
          };
          return consulta;
        },
        update: (patch: Record<string, unknown>) => {
          const filtros: Array<[string, unknown]> = [];
          banco.filtros.push(filtros);
          const executar = async () => {
            const atual = new Map(Object.entries(banco.produto));
            if (
              !filtros.every(
                ([campo, valor]) => (atual.get(campo) ?? null) === valor,
              )
            ) {
              return { data: null, error: null };
            }
            banco.gravacoes++;
            Object.assign(banco.produto, patch);
            avancarVersao();
            return {
              data: structuredClone({
                ...banco.produto,
                product_variants: [],
              }),
              error: null,
            };
          };
          const consulta = {
            eq: (campo: string, valor: unknown) => {
              filtros.push([campo, valor]);
              return consulta;
            },
            is: (campo: string, valor: unknown) => {
              filtros.push([campo, valor]);
              return consulta;
            },
            select: () => consulta,
            single: executar,
            maybeSingle: executar,
          };
          return consulta;
        },
      };
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const navegar = vi.fn();
let raiz: Root;
let host: HTMLDivElement;

async function digitar(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  expect(campo).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
  });
}

async function salvar() {
  await act(async () => {
    const botao = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Salvar alterações",
    );
    expect(botao).toBeDefined();
    expect(botao!.disabled).toBe(false);
    botao!.click();
    await new Promise((r) => setTimeout(r, 40));
  });
}

async function montar() {
  const { AdminProductFormView } = await import(
    "@/views/admin/AdminProductFormView"
  );
  await act(async () => {
    raiz.render(
      <AdminProductFormView
        productId="p-simples"
        onNavigate={navegar}
        onSetDirty={vi.fn()}
        userId="lojista-1"
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  banco.versao = 0;
  banco.filtros = [];
  banco.gravacoes = 0;
  banco.produto = {
    id: "p-simples",
    nome: "Caneca Porcelana",
    descricao: "Branca 300ml",
    preco_venda: 50,
    custo: 20,
    preco_original: 150,
    estoque: 10,
    categoria: "Geral",
    ativo: true,
    imagem_urls: [],
    ultima_atualizacao: "2026-12-10T13:00:00.123456+00:00",
  };
  banco.refresh.mockResolvedValue(undefined);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("produto sem variações — conflito de preço e venda concorrente", () => {
  it.each([
    ["product-sale-price", "65,00", "preco_venda", 65],
    ["product-cost-price", "25,00", "custo", 25],
    ["product-original-price", "85,00", "preco_original", 85],
  ])(
    "venda concorrente com preços intactos não trava edição de %s em loop infinito",
    async (campo, digitado, coluna, valorEsperado) => {
      await montar();
      await digitar(campo, digitado);

      // Entra uma venda no app/balcão: estoque cai e versão avança, preços intactos.
      banco.produto.estoque = 9;
      avancarVersao();

      // 1ª tentativa recusa na versão T1 e relê T2 (com estoque 9).
      await salvar();
      expect(banco.gravacoes).toBe(0);

      // 2ª tentativa usa T2 (sem loop!) e grava o novo preço preservando o estoque 9.
      await salvar();
      expect(banco.gravacoes).toBe(1);
      expect(Reflect.get(banco.produto, coluna)).toBe(valorEsperado);
      expect(banco.produto.estoque).toBe(9);
      expect(banco.filtros[1]).toContainEqual([
        "ultima_atualizacao",
        "2026-12-10T13:00:01.123456+00:00",
      ]);
    },
  );

  it("quando outra aba muda o preço, mostra o painel de comparação e permite confirmar e salvar na mesma tela", async () => {
    await montar();
    await digitar("product-sale-price", "105,00");

    // Outra aba grava R$ 120,00.
    banco.produto.preco_venda = 120;
    avancarVersao();

    await salvar();

    expect(banco.gravacoes).toBe(0);
    expect(host.textContent).not.toContain("Alterações prontas para salvar");
    const alerta = host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alerta).toMatch(
      /Preço de venda.*Atual:.*120,00.*Digitado:.*105,00/s,
    );

    // Sem confirmar, clicar em Salvar novamente continua barrando a gravação.
    await salvar();
    expect(banco.gravacoes).toBe(0);
    expect(banco.produto.preco_venda).toBe(120);

    // Ao confirmar o preço digitado, o próximo Salvar grava na versão T2 mostrada.
    const botaoConfirmar = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Confirmar preço digitado",
    );
    expect(botaoConfirmar).toBeDefined();
    await act(async () => botaoConfirmar!.click());

    await salvar();
    expect(banco.gravacoes).toBe(1);
    expect(banco.produto.preco_venda).toBe(105);
    expect(banco.filtros[1]).toContainEqual([
      "ultima_atualizacao",
      "2026-12-10T13:00:01.123456+00:00",
    ]);
  });

  it("se o preço mudar de novo (T3) entre o aviso e a confirmação, recusa de novo em vez de sobrescrever", async () => {
    await montar();
    await digitar("product-sale-price", "105,00");

    banco.produto.preco_venda = 120;
    avancarVersao();
    await salvar();
    expect(banco.gravacoes).toBe(0);

    // Terceira edição chega no banco antes de ela confirmar e salvar.
    banco.produto.preco_venda = 135;
    avancarVersao();

    const botaoConfirmar = [...host.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Confirmar preço digitado",
    );
    await act(async () => botaoConfirmar!.click());
    await salvar();

    expect(banco.gravacoes).toBe(0);
    expect(banco.produto.preco_venda).toBe(135);
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(
      /Atual:.*135,00.*Digitado:.*105,00/s,
    );
  });
});
