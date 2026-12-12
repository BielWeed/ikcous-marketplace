// @vitest-environment jsdom
//
// Lote 354 (4): busca com espaço duplo ("camiseta  azul") encontra "Camiseta
// Azul" nas telas tocadas (AdminBannersView, FolhaEditarVitrine,
// MensagemDeCompartilhar e lista-de-escolha/busca.ts) sem alterar
// `normalizeText` nem deslocar índices de `partesDoTrecho`. Em
// AdminBannersView > "Trocar" produto, com termo digitado o produto atual não
// fica preso na lista, permitindo exibir "Nenhum produto correspondente".
import {
  filtrarOpcoes,
  partesDoTrecho,
} from "@/components/admin/primitivos/lista-de-escolha/busca";
import { normalizarParaBusca } from "@/lib/normalizar-para-busca";
import { normalizeText } from "@/lib/utils";
import type { Product } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { abrirNovoBannerPelaBarra } from "./helpers/editor-de-banner";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const estadoBanners = vi.hoisted(() => ({
  banners: [] as Record<string, unknown>[],
  products: [] as {
    id: string;
    name: string;
    images: string[];
    price: number;
  }[],
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    config: { primaryColor: "#FFBF00" },
  }),
}));

vi.mock("@/components/admin/minha-loja/modelos-de-mensagem", async (ori) => {
  const real =
    await ori<
      typeof import("@/components/admin/minha-loja/modelos-de-mensagem")
    >();
  return {
    ...real,
    PRESETS: [
      ...real.PRESETS,
      {
        name: "Camiseta Azul",
        description: "Modelo para oferta de camiseta.",
        text: "Confira [nome] por [preco]: [link]",
      },
    ],
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: estadoBanners.banners,
    isLoaded: true,
    uploadBannerImage: vi.fn(),
    addBanner: vi.fn(),
    updateBanner: vi.fn(),
    deleteBanner: vi.fn(),
    deleteStorageFile: vi.fn().mockResolvedValue(undefined),
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: estadoBanners.products,
  }),
}));

vi.mock("@/hooks/useCoupons", () => ({ useCoupons: () => ({}) }));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => "toast-id"),
  }),
}));

const { MensagemDeCompartilhar } = await import(
  "@/components/admin/minha-loja/MensagemDeCompartilhar"
);
const { FolhaEditarVitrine } = await import(
  "@/components/admin/vitrines/FolhaEditarVitrine"
);
const { AdminBannersView } = await import("@/views/admin/AdminBannersView");

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

async function digitarEm(campo: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const produtoVitrine = (id: string, name: string, category = ""): Product =>
  ({
    id,
    name,
    price: 79.9,
    category,
    images: [],
    isActive: true,
    stock: 5,
  }) as unknown as Product;

describe("normalizarParaBusca e lista-de-escolha/busca", () => {
  it("colapsa espaços internos sem alterar normalizeText", () => {
    expect(normalizarParaBusca("camiseta  azul")).toBe("camiseta azul");
    expect(normalizarParaBusca("  Camiseta\t\n  Azul  ")).toBe("camiseta azul");
    expect(normalizarParaBusca(null)).toBe("");
    expect(normalizarParaBusca(undefined)).toBe("");
    // normalizeText permanece intocado para igualdade e índices exatos.
    expect(normalizeText("camiseta  azul")).toBe("camiseta  azul");
  });

  it("filtrarOpcoes acha 'Camiseta Azul' com 'camiseta  azul' sem quebrar partesDoTrecho", () => {
    const opcoes = [
      { valor: "1", rotulo: "Camiseta Azul" },
      { valor: "2", rotulo: "Calça Preta" },
      { valor: "3", rotulo: "Tênis  Branco" },
    ];

    expect(
      filtrarOpcoes(opcoes, "camiseta  azul").map((o) => o.rotulo),
    ).toEqual(["Camiseta Azul"]);
    expect(filtrarOpcoes(opcoes, "tenis branco").map((o) => o.rotulo)).toEqual([
      "Tênis  Branco",
    ]);

    // partesDoTrecho preserva o mapeamento exato de índices no texto original.
    expect(partesDoTrecho("São Paulo", "sao")).toEqual([
      { texto: "São", achado: true },
      { texto: " Paulo", achado: false },
    ]);
    expect(partesDoTrecho("Camiseta Azul", "camiseta  azul")).toEqual([
      { texto: "Camiseta Azul", achado: false },
    ]);
  });
});

describe("busca com espaço duplo nas telas do painel", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({ view: "admin-banners" }, "", "/");
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
      clear: () => {
        armazem.clear();
      },
    });
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: false,
      media,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.spyOn(history, "back").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("FolhaEditarVitrine: 'camiseta  azul' acha 'Camiseta Azul'", async () => {
    await act(async () => {
      raiz.render(
        <FolhaEditarVitrine
          secao={{
            id: "custom_1",
            title: "Destaques",
            active: true,
            isCustom: true,
            productIds: [],
          }}
          posicao={1}
          produtos={[
            produtoVitrine("p1", "Camiseta Azul", "Moda Masculina"),
            produtoVitrine("p2", "Calça Preta", "Moda Feminina"),
          ]}
          idsEmExibicao={[]}
          aoFechar={() => {}}
          aoRenomear={async () => true}
          aoMudarQuantidade={() => {}}
          aoAlternarProduto={() => {}}
          aoVoltarAoAutomatico={() => {}}
          aoEscolherManualmente={() => {}}
        />,
      );
    });

    const campo = document.querySelector<HTMLInputElement>(
      'input[aria-label="Buscar produto"]',
    );
    expect(campo).not.toBeNull();

    await digitarEm(campo!, "camiseta  azul");
    const ids = [...document.querySelectorAll("[data-produto-id]")].map((el) =>
      el.getAttribute("data-produto-id"),
    );
    expect(ids).toEqual(["p1"]);
  });

  it("MensagemDeCompartilhar: 'camiseta  azul' acha 'Camiseta Azul' e 'ultimas  unidades' acha 'Últimas Unidades'", async () => {
    window.history.replaceState({ view: "admin-about-store" }, "", "/");
    await act(async () => {
      raiz.render(
        <MensagemDeCompartilhar
          texto="Olha que achei!"
          carga={{ texto: "Olha que achei!", id: 1 }}
          onMudar={() => {}}
        />,
      );
    });

    const abrir = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Modelos prontos ("),
    );
    expect(abrir).toBeDefined();
    await act(async () => {
      abrir?.click();
      await new Promise((r) => setTimeout(r, 50));
    });

    const campo = document.body.querySelector<HTMLInputElement>(
      "#preset-search-input",
    );
    expect(campo).not.toBeNull();

    const nomesVisiveis = () =>
      [...document.body.querySelectorAll("button span.uppercase")]
        .map((s) => s.textContent?.trim())
        // O botão "Aplicar" da folha também usa essa classe: não é um modelo.
        .filter((nome) => nome !== "Aplicar");

    await digitarEm(campo!, "camiseta  azul");
    expect(nomesVisiveis()).toEqual(["Camiseta Azul"]);

    await digitarEm(campo!, "ultimas  unidades");
    expect(nomesVisiveis()).toContain("Últimas Unidades");
  });

  it("AdminBannersView: 'camiseta  azul' acha na lista de banners e no seletor de produto, e 'Trocar' exibe estado vazio quando nada bate", async () => {
    estadoBanners.products = [
      {
        id: "p-camiseta",
        name: "Camiseta Azul",
        images: ["https://loja.test/camiseta.webp"],
        price: 79.9,
      },
      {
        id: "p-calca",
        name: "Calça Preta",
        images: ["https://loja.test/calca.webp"],
        price: 129.9,
      },
    ];
    estadoBanners.banners = [
      {
        id: "b-camiseta",
        title: "Camiseta Azul",
        subtitle: "Coleção de verão",
        badgeText: "NOVO",
        imageUrl: "https://loja.test/b1.webp",
        position: "home_top",
        active: true,
        order: 1,
        link: "/product-detail?id=p-camiseta",
      },
      {
        id: "b-calca",
        title: "Calça Preta",
        subtitle: "Inverno",
        badgeText: "",
        imageUrl: "https://loja.test/b2.webp",
        position: "home_top",
        active: true,
        order: 2,
        link: "/product-detail?id=p-calca",
      },
    ];

    await act(async () => {
      raiz.render(<AdminBannersView active onNavigate={vi.fn()} />);
    });

    // 1) Busca na lista de banners com espaço duplo
    const buscaLista = hospedeiro.querySelector<HTMLInputElement>(
      "#banner-search-input",
    );
    expect(buscaLista).not.toBeNull();
    await digitarEm(buscaLista!, "camiseta  azul");
    expect(hospedeiro.textContent).toContain("Camiseta Azul");
    expect(hospedeiro.textContent).not.toContain("Calça Preta");

    // 2) Abrir editor por modelo pronto para buscar produto
    await abrirNovoBannerPelaBarra();
    const clicar = async (rotulo: string) => {
      const botao = [...hospedeiro.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === rotulo,
      );
      expect(botao, rotulo).toBeTruthy();
      await act(async () => botao!.click());
    };
    await clicar("Modelo pronto");
    await clicar("Destaque");
    await clicar("Usar o modelo Destaque");

    const buscaProduto = hospedeiro.querySelector<HTMLInputElement>(
      "#banner-product-search",
    );
    expect(buscaProduto).not.toBeNull();
    const botoesDeResultado = () =>
      [
        ...(buscaProduto!.nextElementSibling?.querySelectorAll("button") ?? []),
      ].map((b) => b.textContent?.trim());

    await digitarEm(buscaProduto!, "camiseta  azul");
    expect(botoesDeResultado()).toEqual(["Camiseta Azul"]);

    // 3) Escolher o produto e abrir "Trocar": com termo sem resultado, o produto
    // atual não fica preso na lista e a mensagem vazia aparece.
    await clicar("Camiseta Azul");
    expect(hospedeiro.querySelector("#banner-product-search")).toBeNull();
    await clicar("Trocar");

    const buscaTrocar = hospedeiro.querySelector<HTMLInputElement>(
      "#banner-product-search",
    );
    expect(buscaTrocar).not.toBeNull();

    await digitarEm(buscaTrocar!, "vestido verde");
    const areaResultados = buscaTrocar!.nextElementSibling;
    expect(areaResultados?.querySelectorAll("button").length).toBe(0);
    expect(areaResultados?.textContent).toContain(
      "Nenhum produto correspondente encontrado",
    );

    // Termo com 2 espaços volta a achar "Camiseta Azul" durante "Trocar"
    await digitarEm(buscaTrocar!, "camiseta  azul");
    const botoesTrocar = [
      ...(areaResultados?.querySelectorAll("button") ?? []),
    ].map((b) => b.textContent?.trim());
    expect(botoesTrocar).toEqual(["Camiseta Azul"]);
  });
});
