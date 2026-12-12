// @vitest-environment jsdom
//
// Ficha do cliente no painel (aba Carrinho): a miniatura do item usava
// item.product.images[0] direto, ignorando a foto da variação escolhida e
// entregando placehold.co ao AvatarImage quando o produto não tinha foto.
// Agora usa fotoDoItemDoCarrinho e só passa a URL ao AvatarImage quando não é
// marcador de foto (sem foto real cai no AvatarFallback).
import type { AdminUserDetailView as TipoTelaFicha } from "@/views/admin/AdminUserDetailView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

type ItemDoBanco = {
  id: string;
  product_id: string;
  quantity: number;
  variant_id: string | null;
};

type VarianteDoBanco = {
  id: string;
  product_id: string;
  name: string;
  value: string;
  stock_increment: number;
  price_override: number | null;
  active: boolean;
  image_url?: string | null;
};

type ProdutoDoBanco = {
  id: string;
  nome: string;
  preco_venda: number;
  estoque: number;
  ativo: boolean;
  imagem_urls: string[];
  product_variants: VarianteDoBanco[];
};

const FOTO_CAPA = "https://fotos.test/camiseta-capa.jpg";
const FOTO_AZUL = "https://fotos.test/camiseta-azul.jpg";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  itens: [] as ItemDoBanco[],
  produtos: [] as ProdutoDoBanco[],
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "admin-1" } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: (tabela: string) => {
      if (tabela === "vw_produtos_admin") {
        return {
          select: () => ({
            in: () => Promise.resolve({ data: mocks.produtos, error: null }),
          }),
        };
      }
      const vazia = (): unknown =>
        Object.assign(Promise.resolve({ data: [], error: null }), {
          eq: vazia,
          in: vazia,
          is: vazia,
          order: vazia,
          limit: vazia,
          not: vazia,
        });
      return { select: vazia };
    },
  },
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarFicha(userId: string) {
  return {
    data: {
      profile: {
        id: userId,
        full_name: `Cliente ${userId}`,
        avatar_url: null,
        role: "customer",
        created_at: "2026-02-07T00:00:00Z",
        email: `${userId}@fixture.invalid`,
        whatsapp: "11988887777",
      },
      orders: [],
      cart_items: mocks.itens,
      addresses: [],
    },
    error: null,
  };
}

describe("AdminUserDetailView — foto da variação no carrinho", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let TelaFicha: typeof TipoTelaFicha;

  beforeAll(async () => {
    ({ AdminUserDetailView: TelaFicha } = await import(
      "@/views/admin/AdminUserDetailView"
    ));
  }, 60_000);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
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
    mocks.itens = [];
    mocks.produtos = [];
    mocks.rpc.mockImplementation((_nome: string, args: { p_user_id: string }) =>
      Promise.resolve(criarFicha(args.p_user_id)),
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function abrirAbaCarrinho() {
    await act(async () => {
      raiz.render(
        <TelaFicha
          userId="00000000-0000-4000-8000-000000000001"
          onBack={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const aba = [...hospedeiro.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Carrinho"),
    );
    if (!aba) throw new Error("Aba Carrinho não encontrada.");
    await act(async () => {
      aba.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("item com variante que tem imageUrl mostra a foto da variação, não a capa", async () => {
    const carregar = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    mocks.itens = [
      {
        id: "linha-1",
        product_id: "produto-1",
        quantity: 1,
        variant_id: "var-azul",
      },
    ];
    mocks.produtos = [
      {
        id: "produto-1",
        nome: "Camiseta de Prova",
        preco_venda: 50,
        estoque: 5,
        ativo: true,
        imagem_urls: [FOTO_CAPA],
        product_variants: [
          {
            id: "var-azul",
            product_id: "produto-1",
            name: "Cor",
            value: "Azul",
            stock_increment: 5,
            price_override: null,
            active: true,
            image_url: FOTO_AZUL,
          },
        ],
      },
    ];

    await abrirAbaCarrinho();

    expect(hospedeiro.textContent).toContain("Cor: Azul");
    expect(carregar).toHaveBeenCalledWith(FOTO_AZUL);
    expect(carregar).not.toHaveBeenCalledWith(FOTO_CAPA);
  });

  it("grade Cor x Tamanho onde só Azul/P tem foto: item Azul/G mostra a foto Azul", async () => {
    const carregar = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    mocks.itens = [
      {
        id: "linha-1",
        product_id: "produto-1",
        quantity: 1,
        variant_id: "var-azul-g",
      },
    ];
    mocks.produtos = [
      {
        id: "produto-1",
        nome: "Camiseta Grade",
        preco_venda: 50,
        estoque: 10,
        ativo: true,
        imagem_urls: [FOTO_CAPA],
        product_variants: [
          {
            id: "var-azul-p",
            product_id: "produto-1",
            name: "Cor / Tamanho",
            value: "Azul / P",
            stock_increment: 5,
            price_override: null,
            active: true,
            image_url: FOTO_AZUL,
          },
          {
            id: "var-azul-g",
            product_id: "produto-1",
            name: "Cor / Tamanho",
            value: "Azul / G",
            stock_increment: 5,
            price_override: null,
            active: true,
            image_url: null,
          },
        ],
      },
    ];

    await abrirAbaCarrinho();

    expect(carregar).toHaveBeenCalledWith(FOTO_AZUL);
    expect(carregar).not.toHaveBeenCalledWith(FOTO_CAPA);
  });

  it("produto sem foto não entrega placehold.co ao AvatarImage e cai no AvatarFallback", async () => {
    const carregar = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    mocks.itens = [
      {
        id: "linha-1",
        product_id: "produto-sem-foto",
        quantity: 1,
        variant_id: null,
      },
    ];
    mocks.produtos = [
      {
        id: "produto-sem-foto",
        nome: "Produto Sem Foto",
        preco_venda: 30,
        estoque: 5,
        ativo: true,
        imagem_urls: [],
        product_variants: [],
      },
    ];

    await abrirAbaCarrinho();

    expect(carregar).not.toHaveBeenCalled();
    expect(
      carregar.mock.calls.some(([url]) => String(url).includes("placehold.co")),
    ).toBe(false);
    expect(
      hospedeiro.querySelector('table [data-slot="avatar-fallback"]')
        ?.textContent,
    ).toBe("?");
  });

  it("variante sem foto com produto que tem capa real continua usando a capa", async () => {
    const carregar = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    mocks.itens = [
      {
        id: "linha-1",
        product_id: "produto-1",
        quantity: 1,
        variant_id: "var-verde",
      },
    ];
    mocks.produtos = [
      {
        id: "produto-1",
        nome: "Camiseta de Prova",
        preco_venda: 50,
        estoque: 5,
        ativo: true,
        imagem_urls: [FOTO_CAPA],
        product_variants: [
          {
            id: "var-verde",
            product_id: "produto-1",
            name: "Cor",
            value: "Verde",
            stock_increment: 5,
            price_override: null,
            active: true,
            image_url: null,
          },
        ],
      },
    ];

    await abrirAbaCarrinho();

    expect(carregar).toHaveBeenCalledWith(FOTO_CAPA);
  });

  it("variação com marcador de foto (placehold.co) cai na capa real do produto", async () => {
    const carregar = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    mocks.itens = [
      {
        id: "linha-1",
        product_id: "produto-1",
        quantity: 1,
        variant_id: "var-rosa",
      },
    ];
    mocks.produtos = [
      {
        id: "produto-1",
        nome: "Camiseta de Prova",
        preco_venda: 50,
        estoque: 5,
        ativo: true,
        imagem_urls: [FOTO_CAPA],
        product_variants: [
          {
            id: "var-rosa",
            product_id: "produto-1",
            name: "Cor",
            value: "Rosa",
            stock_increment: 5,
            price_override: null,
            active: true,
            image_url: "https://placehold.co/400x400?text=Sem+foto",
          },
        ],
      },
    ];

    await abrirAbaCarrinho();

    expect(carregar).toHaveBeenCalledWith(FOTO_CAPA);
    expect(carregar).not.toHaveBeenCalledWith(
      "https://placehold.co/400x400?text=Sem+foto",
    );
  });
});
