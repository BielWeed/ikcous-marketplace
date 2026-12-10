// @vitest-environment jsdom
//
// Achado 5: a aba "Buscar" do balcão mantinha estoque e preço congelados após a
// primeira carga. Agora:
// - tem botão explícito "Atualizar" que relê estoque e preço e destrava variação
//   recém-reposta;
// - revalida ao voltar para a aba Buscar (ou ao voltar para o app) após >= 15s,
//   sem refazer consulta em alternâncias rápidas (< 15s);
// - revalida imediatamente após limpar o cupom ou após recusa de preço/estoque.
import { useLeitorDeCodigo } from "@/hooks/useLeitorDeCodigo";
import { AdminPdvView } from "@/views/admin/AdminPdvView";
import { StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke: vi.fn().mockResolvedValue({ error: null }) },
  },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" }, products: [] }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "operador" }, isAdmin: true }),
}));
vi.mock("@/hooks/useLeitorDeCodigo", () => ({ useLeitorDeCodigo: vi.fn() }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produtoComVariacao(estoqueM: number, preco = 100) {
  return {
    id: "prod-camiseta",
    nome: "Camiseta Básica",
    preco_venda: preco,
    estoque: estoqueM,
    imagem_url: null,
    imagem_urls: [],
    product_variants: [
      {
        id: "var-m",
        name: "Tamanho",
        value: "M",
        price_override: null,
        stock_increment: estoqueM,
        active: true,
        image_url: null,
      },
    ],
  };
}

function pagina(produtos: unknown[]) {
  return { data: { data: produtos, total_count: produtos.length }, error: null };
}

describe("BuscaDeProduto no balcão — revalidação de estoque e preço", () => {
  let host: HTMLDivElement;
  let raiz: Root;
  const hook = vi.mocked(useLeitorDeCodigo);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    const dados = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => dados.get(chave) ?? null,
      setItem: (chave: string, valor: string) => dados.set(chave, valor),
      removeItem: (chave: string) => dados.delete(chave),
    });
    rpc.mockReset();
    hook.mockReturnValue({
      estado: "lendo",
      erro: null,
      motor: "nativo",
      ultimaLeitura: null,
      refDoVideo: { current: null },
      tentarDeNovo: vi.fn(),
      lerCodigoDigitado: vi.fn(),
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  async function montar(): Promise<void> {
    await act(async () => {
      raiz.render(
        <StrictMode>
          <AdminPdvView onNavigate={vi.fn()} active />
        </StrictMode>,
      );
    });
  }

  function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
    return [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;
  }

  async function selecionar(modo: "bipar" | "buscar"): Promise<void> {
    await act(async () => {
      host.querySelector<HTMLButtonElement>(`#modo-${modo}-produto`)!.click();
    });
  }

  function chamadasDeBusca(): unknown[][] {
    return rpc.mock.calls.filter(
      ([nome]) => nome === "get_admin_products_paged",
    );
  }

  it("botão Atualizar relê o servidor e destrava variação recém-reposta com preço atualizado", async () => {
    let estadoDoBanco = produtoComVariacao(0, 100);
    rpc.mockImplementation(async (nome: string) => {
      if (nome === "get_admin_products_paged") return pagina([estadoDoBanco]);
      return { data: null, error: null };
    });

    await montar();
    await selecionar("buscar");

    // Abre a linha do produto: variação M aparece Esgotado e desabilitada.
    await act(async () => {
      botaoPorTexto("Camiseta Básica")!.click();
    });
    const botaoVariacaoAntes = botaoPorTexto("Tamanho M")!;
    expect(botaoVariacaoAntes.disabled).toBe(true);
    expect(botaoVariacaoAntes.textContent).toContain("Esgotado");

    // Outro aparelho repõe 5 unidades e muda o preço para R$ 89,90.
    estadoDoBanco = produtoComVariacao(5, 89.9);
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          'button[aria-label="Atualizar lista de produtos"]',
        )!
        .click();
    });

    expect(chamadasDeBusca()).toHaveLength(2);
    const botaoVariacaoDepois = botaoPorTexto("Tamanho M")!;
    expect(botaoVariacaoDepois.disabled).toBe(false);
    expect(botaoVariacaoDepois.textContent).toContain("R$ 89,90");
    expect(botaoVariacaoDepois.textContent).toContain("5 em estoque");

    // Agora consegue adicionar ao cupom normalmente.
    await act(async () => {
      botaoVariacaoDepois.click();
    });
    expect(host.textContent).toContain("R$ 89,90");
  });

  it("alternar rápido (< 15s) não refaz RPC; após >= 15s revalida ao voltar à aba Buscar ou ao app", async () => {
    let estoqueAtual = 3;
    rpc.mockImplementation(async (nome: string) => {
      if (nome === "get_admin_products_paged") {
        return pagina([produtoComVariacao(estoqueAtual, 100)]);
      }
      return { data: null, error: null };
    });

    await montar();
    await selecionar("buscar");
    expect(chamadasDeBusca()).toHaveLength(1);

    // Alternância imediata (0ms): preserva a lista sem consultar de novo.
    await selecionar("bipar");
    await selecionar("buscar");
    expect(chamadasDeBusca()).toHaveLength(1);

    // Depois de 15s em outra aba do modo, voltar para Buscar revalida.
    estoqueAtual = 1;
    await selecionar("bipar");
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    await selecionar("buscar");
    expect(chamadasDeBusca()).toHaveLength(2);

    // Depois de mais 15s com a aba Buscar aberta, voltar ao app (visibilitychange) revalida.
    estoqueAtual = 7;
    await act(async () => {
      vi.advanceTimersByTime(15_000);
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(chamadasDeBusca()).toHaveLength(3);
  });

  it("revalida imediatamente ao voltar para Buscar após recusa de preço no fechamento", async () => {
    let precoAtual = 100;
    rpc.mockImplementation(async (nome: string) => {
      if (nome === "get_admin_products_paged") {
        return pagina([
          {
            id: "prod-1",
            nome: "Caneca Térmica",
            preco_venda: precoAtual,
            estoque: 4,
            imagem_url: null,
            imagem_urls: [],
            product_variants: [],
          },
        ]);
      }
      if (nome === "registrar_venda_presencial") {
        return {
          data: null,
          error: {
            code: "PDV01",
            message: "O valor da venda mudou.",
            details: JSON.stringify({
              total: 80,
              itens: [
                { product_id: "prod-1", variant_id: null, price: 80 },
              ],
            }),
          },
        };
      }
      return { data: null, error: null };
    });

    await montar();
    await selecionar("buscar");
    expect(chamadasDeBusca()).toHaveLength(1);

    await act(async () => {
      botaoPorTexto("Caneca Térmica")!.click();
    });
    await act(async () => {
      botaoPorTexto("Fechar venda")!.click();
    });
    await act(async () => {
      botaoPorTexto("Dinheiro")!.click();
    });

    precoAtual = 80;
    await act(async () => {
      botaoPorTexto("Registrar venda")!.click();
      await vi.advanceTimersByTimeAsync(20);
    });

    // Volta à venda (0ms depois, < 15s): a aba Buscar precisa reler na hora.
    await act(async () => {
      botaoPorTexto("Voltar à venda")!.click();
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(chamadasDeBusca()).toHaveLength(2);
    expect(host.textContent).toContain("R$ 80,00");
  });

  it("revalida imediatamente ao voltar para Buscar depois de limpar o cupom", async () => {
    let estoqueAtual = 4;
    rpc.mockImplementation(async (nome: string) => {
      if (nome === "get_admin_products_paged") {
        return pagina([produtoComVariacao(estoqueAtual, 100)]);
      }
      return { data: null, error: null };
    });

    await montar();
    await selecionar("buscar");
    expect(chamadasDeBusca()).toHaveLength(1);

    await act(async () => {
      botaoPorTexto("Camiseta Básica")!.click();
    });
    await act(async () => {
      botaoPorTexto("Tamanho M")!.click();
    });

    // Limpa a venda (volta ao modo bipar) e reabre Buscar imediatamente (< 15s).
    estoqueAtual = 2;
    await act(async () => {
      botaoPorTexto("Limpar a tela da venda")!.click();
    });
    await act(async () => {
      botaoPorTexto("Limpar esta venda da tela")!.click();
      await vi.advanceTimersByTimeAsync(20);
    });

    await selecionar("buscar");
    expect(chamadasDeBusca()).toHaveLength(2);
    expect(host.textContent).toContain("2 em estoque");
  });
});
