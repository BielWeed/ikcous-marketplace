// @vitest-environment jsdom
import { BuscaDeProduto } from "@/components/admin/pdv/BuscaDeProduto";
import { ClienteDaVenda } from "@/components/admin/pdv/ClienteDaVenda";
import { useProducts } from "@/hooks/useProducts";
import {
  ehBuscaPorNumeroDoPedido,
  statusDaBuscaDePedidos,
} from "@/lib/aviso-de-numero-repetido";
import {
  recorteDaListaDePedidos,
  termoDeBuscaDoPedido,
} from "@/lib/filtro-da-lista-de-pedidos";
import {
  normalizarTextoDeBuscaDoPainel,
  prepararTextoDeBuscaDoPainel,
} from "@/lib/texto-de-busca-do-painel";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  chamadasProdutos: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args: Record<string, unknown>) => {
      if (nome !== "get_admin_products_paged") {
        throw new Error(`RPC não mockada neste teste: ${nome}`);
      }
      mock.chamadasProdutos.push(args);
      return {
        abortSignal: async () => ({
          data: { data: [], total_count: 0 },
          error: null,
        }),
      };
    },
    auth: { refreshSession: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type ApiProdutos = ReturnType<typeof useProducts>;

function SondaProdutos({ onReady }: { onReady: (api: ApiProdutos) => void }) {
  const api = useProducts({ autoFetch: false });
  useEffect(() => {
    onReady(api);
  });
  return null;
}

async function colarNoCampo(hospedeiro: HTMLElement, valor: string) {
  const campo = hospedeiro.querySelector("input");
  if (!campo) throw new Error("Campo de busca não encontrado");
  await act(async () => {
    campo.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

describe("busca do painel — limpa controles de direção colados do WhatsApp/Contatos", () => {
  let hospedeiros: HTMLDivElement[];
  let raizes: Root[];

  beforeEach(() => {
    vi.clearAllMocks();
    mock.chamadasProdutos = [];
    hospedeiros = [];
    raizes = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  });

  afterEach(() => {
    for (const raiz of raizes) act(() => raiz.unmount());
    for (const hospedeiro of hospedeiros) hospedeiro.remove();
    vi.restoreAllMocks();
  });

  function criarRaiz() {
    const hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    hospedeiros.push(hospedeiro);
    const raiz = createRoot(hospedeiro);
    raizes.push(raiz);
    return { hospedeiro, raiz };
  }

  it("limpa telefone e nome em normalizar/prepararTextoDeBuscaDoPainel (pedidos, clientes, balcão)", () => {
    expect(
      normalizarTextoDeBuscaDoPainel("\u202A+55 11 99999-8888\u202C"),
    ).toBe("+55 11 99999-8888");
    expect(prepararTextoDeBuscaDoPainel("\u200EMaria\u200B  Silva\uFEFF")).toBe(
      "Maria Silva",
    );
    expect(prepararTextoDeBuscaDoPainel(" \u200E\u200F\u2066\u2069 ")).toBe("");
  });

  it("limpa controle de direção antes do # em pedidos e reconhece busca por número", () => {
    expect(termoDeBuscaDoPedido("\u200E#3884BE")).toBe("3884BE");
    expect(termoDeBuscaDoPedido("\u202A # \u200F 3884BE \u202C")).toBe(
      "3884BE",
    );
    expect(ehBuscaPorNumeroDoPedido("\u200E#3884BE")).toBe(true);
    expect(statusDaBuscaDePedidos("open", "\u200E#3884BE")).toBe("all");
    expect(
      recorteDaListaDePedidos({
        searchQuery: "\u200E#3884BE\u200F",
        dateRange: {},
      }).searchQuery,
    ).toBe("3884BE");
  });

  it("useProducts envia p_search limpo ao RPC get_admin_products_paged", async () => {
    const { raiz } = criarRaiz();
    let api!: ApiProdutos;
    await act(async () => {
      raiz.render(<SondaProdutos onReady={(a) => (api = a)} />);
    });

    await act(async () => {
      await api.loadProducts(0, 12, {
        search: "\u200EAnel\u200B Ouro\u202C",
        silent: true,
      });
    });
    expect(mock.chamadasProdutos.at(-1)).toMatchObject({
      p_search: "Anel Ouro",
    });

    await act(async () => {
      await api.loadProductsSemCusto({
        search: "\u202AAliança\u202C",
        silent: true,
      });
    });
    expect(mock.chamadasProdutos.at(-1)).toMatchObject({
      p_search: "Aliança",
    });
  });

  it("balcão (ClienteDaVenda e BuscaDeProduto) limpa texto colado antes de consultar", async () => {
    const buscarClientes = vi
      .fn()
      .mockResolvedValue({ clientes: [], total: 0 });
    const clienteDom = criarRaiz();
    await act(async () => {
      clienteDom.raiz.render(
        <ClienteDaVenda
          cliente={{ tipo: "sem_cliente" }}
          despachar={vi.fn()}
          buscarClientes={buscarClientes}
        />,
      );
    });
    buscarClientes.mockClear();

    await colarNoCampo(clienteDom.hospedeiro, "\u202A+55 11 99999-8888\u202C");
    expect(buscarClientes).toHaveBeenCalledWith("+55 11 99999-8888");

    const buscarProdutos = vi
      .fn()
      .mockResolvedValue({ produtos: [], total: 0 });
    const produtoDom = criarRaiz();
    await act(async () => {
      produtoDom.raiz.render(
        <BuscaDeProduto
          despachar={vi.fn()}
          buscarProdutos={buscarProdutos}
          visivel
        />,
      );
    });
    buscarProdutos.mockClear();

    // 1 letra visível + invisível continua abaixo do mínimo de 2 letras: não consulta.
    await colarNoCampo(produtoDom.hospedeiro, "\u200Ea");
    expect(buscarProdutos).not.toHaveBeenCalled();

    await colarNoCampo(produtoDom.hospedeiro, "\u200EAnel\u202C");
    expect(buscarProdutos).toHaveBeenCalledWith("Anel", 0);
  });
});
