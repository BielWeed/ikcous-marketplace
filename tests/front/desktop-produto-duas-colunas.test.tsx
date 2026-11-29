// @vitest-environment jsdom
// F3: os tokens do computador nunca alteram as classes nem a ordem do celular.
import type { Product } from "@/types";
import { ProductView } from "@/views/customer/ProductView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classesDoCelular } from "./classes-do-celular";

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({
    reviews: [],
    loading: false,
    getReviewsByProduct: vi.fn(),
    markHelpful: vi.fn(),
    subscribeToReviews: () => () => {},
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    trackRecommendationClick: vi.fn(),
    fetchRecommendations: vi.fn().mockResolvedValue([]),
  }),
}));
vi.mock("@/hooks/useFavorites", () => ({
  useFavorites: () => ({ isFavorite: () => false, toggleFavorite: vi.fn() }),
}));
vi.mock("@/hooks/useRecomendacoesDeProduto", () => ({
  useRecomendacoesDeProduto: () => ({
    recomendacoes: [],
    carregando: true,
    consultado: false,
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, profile: null, isAdmin: false }),
}));
vi.mock("@/hooks/useQuestions", () => ({
  useQuestions: () => ({
    questions: [],
    loading: false,
    error: null,
    getQuestionsByProduct: vi.fn(),
    subscribeToQuestions: () => () => {},
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      enableReviews: true,
      whatsappNumber: "11999999999",
      storeLegalName: nomeLegal,
    },
    isLoaded: true,
  }),
}));

let nomeLegal: string | undefined;

// @ts-expect-error flag de teste do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produto: Product = {
  id: "produto-desktop",
  name: "Blusa de teste",
  description: "Descrição da blusa",
  price: 100,
  images: ["/foto-1.png", "/foto-2.png"],
  category: "Roupas",
  stock: 10,
  sold: 0,
  isActive: true,
  isBestseller: false,
  freeShipping: false,
  createdAt: "2026-09-28T12:00:00Z",
};

describe("F3 — produto no computador e celular preservado", () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => {
    nomeLegal = undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("CSS", { escape: (v: string) => v });
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
    vi.stubGlobal("matchMedia", undefined);
    host = document.createElement("main");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.getElementById("product-structured-data")?.remove();
    vi.unstubAllGlobals();
  });

  async function montar(dados = produto) {
    await act(async () =>
      root.render(
        <ProductView
          product={dados}
          isFavorite={false}
          onToggleFavorite={() => {}}
          onAddToCart={() => {}}
          onBack={() => {}}
        />,
      ),
    );
  }
  function elemento(seletor: string, raiz: ParentNode = host): HTMLElement {
    const el = raiz.querySelector<HTMLElement>(seletor);
    expect(el, seletor).not.toBeNull();
    return el!;
  }
  function classe(
    seletor: string,
    celular: string,
    desktop: string,
    raiz: ParentNode = host,
  ) {
    const el = elemento(seletor, raiz);
    expect(classesDoCelular(el.className)).toBe(celular);
    expect(el.classList.contains(desktop)).toBe(true);
    return el;
  }

  it("identifica quem vende abaixo do preço do produto", async () => {
    nomeLegal = "Loja Exemplo Moda LTDA";
    await montar();
    const link = host.querySelector('a[href="/about-store"]');
    const linha = link?.parentElement;
    expect(linha?.textContent).toContain("Vendido por Loja Exemplo Moda LTDA");
    expect(linha?.previousElementSibling?.textContent).toMatch(/100,00/);
  });

  it("F3.1 mantém a ordem e a cadeia das seções, com wrappers neutros no celular", async () => {
    await montar();
    // Raiz da view: no desktop recusa o encolhimento do wrapper da cliente
    // (App.tsx) -- sem isso, com o rodapé da loja montado como irmão dentro
    // do container de rolagem, ele caía no MEIO da página (prévia 29/09) e a
    // descrição rolava por baixo do bloco preto.
    const raiz = host.firstElementChild!;
    expect(classesDoCelular(raiz.className)).toBe(
      "pb-customer relative min-h-full bg-background text-foreground",
    );
    expect(raiz.classList.contains("lg:shrink-0")).toBe(true);
    expect(raiz.classList.contains("lg:pb-0")).toBe(true);
    const titulo = elemento("h1");
    const compra = titulo.parentElement!.parentElement!;
    expect(classesDoCelular(compra.className)).toBe("");
    expect(compra.classList.contains("lg:sticky")).toBe(true);
    expect(compra.classList.contains("lg:row-span-2")).toBe(true);
    expect(compra.classList.contains("lg:col-start-2")).toBe(true);
    const info = compra.parentElement!;
    expect(classesDoCelular(info.className)).toBe("px-5 py-4");
    expect(info.classList.contains("lg:contents")).toBe(true);
    const grade = info.parentElement!;
    expect(classesDoCelular(grade.className)).toBe("");
    expect(grade.classList.contains("lg:grid")).toBe(true);
    const secoes = elemento("#details-section").parentElement!;
    expect(classesDoCelular(secoes.className)).toBe("");
    expect(
      secoes.contains(elemento("nav[aria-label='Seções do produto']")),
    ).toBe(true);
    expect(secoes.contains(elemento("#reviews-section"))).toBe(true);
    expect(secoes.contains(elemento("#chat-section"))).toBe(true);
    expect(host.querySelector(".h-44")).toBeNull();
    expect(host.firstElementChild!.classList.contains("pb-customer")).toBe(
      true,
    );
    const textos = [
      "Início",
      "Blusa de teste",
      "R$ 100,00",
      "Adicionar ao Carrinho",
      "Detalhes",
      "Descrição da blusa",
      "Ainda sem avaliações",
      "Perguntas ao vendedor",
      "Você também pode gostar",
    ];
    const texto = host.textContent!;
    const indices = textos.map((t) => texto.indexOf(t));
    expect(indices.every((i) => i >= 0)).toBe(true);
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  it("F3.1b o cartão de compra cabe abaixo do cabeçalho de 73px e não usa a variável do celular", async () => {
    await montar();
    const compra = elemento("h1").parentElement!.parentElement!;
    const tokens = [...compra.classList];
    // P41: a 1024x768 o cartão passava 53px da janela porque o teto descontava
    // `--header-height` (52px do celular) em vez dos 121px do cabeçalho do PC
    // (P80, 1.5.195: sem a faixa de categorias de texto, são 73px).
    expect(tokens).toContain("lg:max-h-[calc(100dvh-73px-48px)]");
    expect(tokens).toContain("lg:top-6");
    expect(tokens).toContain("lg:overflow-y-auto");
    expect(compra.className).not.toContain("--header-height");
    // Celular intacto: o teto novo só existe com prefixo lg:.
    expect(classesDoCelular(compra.className)).toBe("");
  });

  it("F3.2 limita a galeria, mantém as setas visíveis e oculta só os pontos no desktop", async () => {
    await montar();
    const foto = elemento(".main-product-image");
    // foto > encaixe da foto > faixa que rola > caixa da galeria.
    const caixa = foto.parentElement!.parentElement!.parentElement!;
    expect(classesDoCelular(caixa.className)).toBe(
      "group relative aspect-[4/3] overflow-hidden rounded-b-[2rem] bg-[#F8F9FA] sm:aspect-[4/3]",
    );
    expect(caixa.classList.contains("lg:rounded-3xl")).toBe(true);
    expect(
      caixa.classList.contains(
        "lg:max-h-[calc(100dvh-var(--header-height)-220px)]",
      ),
    ).toBe(true);
    expect(caixa.classList.contains("lg:h-[70vh]")).toBe(false);
    // P52: a moldura cinza ocupa a coluna inteira; a foto segue centralizada.
    expect(caixa.classList.contains("lg:w-full")).toBe(true);
    expect(caixa.classList.contains("lg:aspect-square")).toBe(true);
    expect(foto.getAttribute("sizes")).toBe("(min-width: 1024px) 720px, 100vw");
    expect(
      elemento(
        "button[aria-label='Foto 1 de 2']",
      ).parentElement!.classList.contains("lg:hidden"),
    ).toBe(true);
    expect(
      elemento(
        "button[aria-label='Foto anterior']",
      ).parentElement!.classList.contains("lg:!opacity-100"),
    ).toBe(true);
  });

  it.each([false, true])(
    "F3.4 conserva título e preço, inclusive promoção=%s",
    async (promocao) => {
      await montar({ ...produto, originalPrice: promocao ? 150 : undefined });
      classe(
        "h1",
        // Caça 30 (06/11): `break-words` entrou no título (nome com palavra ou
        // link longo saía cortado na borda da tela).
        "break-words text-xl font-black leading-tight tracking-tight text-foreground",
        "lg:text-3xl",
      );
      classe(
        "span[class*='text-[30px]']",
        `text-[30px] font-bold tracking-tight ${promocao ? "text-emerald-600" : "text-foreground"}`,
        "lg:text-4xl",
      );
      const comprar = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Adicionar ao Carrinho"),
      )!;
      expect(comprar.classList.contains("lg:h-12")).toBe(true);
      expect(comprar.classList.contains("lg:text-xs")).toBe(true);
      // O CTA ocupa a linha inteira no desktop: dividindo a linha com
      // quantidade e WhatsApp, o rótulo transbordava e era cortado pela
      // borda do cartão (prévia 29/09, 1440px).
      expect(comprar.classList.contains("lg:basis-full")).toBe(true);
      const linhaDeAcao = comprar.parentElement!;
      expect(classesDoCelular(linhaDeAcao.className)).toBe(
        "mb-5 flex items-center gap-2",
      );
      expect(linhaDeAcao.classList.contains("lg:flex-wrap")).toBe(true);
    },
  );

  it("P33 mantém WhatsApp ao lado da quantidade antes da compra só no PC", async () => {
    await montar();
    const whatsapp = elemento("button[aria-label='Dúvidas no WhatsApp']");
    const comprar = elemento("button[aria-label='Adicionar ao carrinho']");
    expect(whatsapp.parentElement).toBe(comprar.parentElement);
    expect(classesDoCelular(whatsapp.className)).toBe(
      "flex items-center justify-center whitespace-nowrap bg-[#25D366] font-semibold text-[#0B141A] shadow-sm transition-[background-color,transform] duration-150 hover:bg-[#20C25E] active:scale-[0.98] active:bg-[#1DAE55] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 shrink-0 rounded-full order-3 size-[52px]",
    );
    expect(whatsapp.classList.contains("lg:order-none")).toBe(true);
    expect(whatsapp.classList.contains("lg:size-12")).toBe(true);
    expect(comprar.classList.contains("lg:basis-full")).toBe(true);
  });

  it("F3.5 esconde a barra dockada e sua reserva só no desktop", async () => {
    await montar();
    expect(host.querySelector(".h-44")).toBeNull();
    expect(host.firstElementChild!.classList.contains("lg:pb-0")).toBe(true);
    expect(
      elemento(".bottom-docked-navigation", document).classList.contains(
        "lg:hidden",
      ),
    ).toBe(true);
  });

  it("F3.6 alinha as abas e dá escala de leitura à descrição e perguntas", async () => {
    await montar();
    const abas = classe(
      "nav[aria-label='Seções do produto']",
      "mx-auto flex w-full max-w-[290px] items-center gap-0.5 rounded-full border border-zinc-200/40 bg-zinc-100/60 p-0.5",
      "lg:mx-0",
    );
    // Desktop: abas de site -- linha inteira com separador embaixo, não a
    // pílula flutuante de 360px (prévia 29/09).
    expect(abas.classList.contains("lg:max-w-none")).toBe(true);
    expect(abas.classList.contains("rounded-full")).toBe(true);
    // A barra sticky não sangra a coluna com as margens negativas do celular.
    expect(abas.parentElement!.classList.contains("lg:mx-0")).toBe(true);
    // O indicador ativo vira um traço preto rente ao separador: o pill
    // (motion.div) é o primeiro filho do botão com aria-current.
    const pill = abas.querySelector("button[aria-current='true'] > div");
    expect(pill).not.toBeNull();
    expect(pill!.classList.contains("lg:rounded-full")).toBe(true);
    classe(
      "#details-section p",
      "text-sm leading-relaxed text-muted-foreground",
      "lg:text-base",
    );
    expect(
      elemento("#details-section p").parentElement!.classList.contains(
        "lg:max-w-prose",
      ),
    ).toBe(true);
    expect(elemento("#chat-section h2").textContent).toBe(
      "Perguntas ao vendedor",
    );
  });

  it("F3.7 relacionados em três colunas sem alterar a grade de celular", async () => {
    await montar();
    classe(
      ".grid-cols-2",
      "-mx-4 grid grid-cols-2 gap-2 px-2",
      "lg:grid-cols-3",
    );
  });

  it("F3.3 monta miniaturas só no computador e o clique troca a foto", async () => {
    await montar();
    expect(
      host.querySelector("button[aria-label='Ver foto 2 de 2']"),
    ).toBeNull();
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q === "(min-width: 1024px)",
    }));
    await montar();
    const miniatura = elemento("button[aria-label='Ver foto 2 de 2']");
    await act(async () => miniatura.click());
    // AnimatePresence conserva a imagem de saída durante a transição.
    expect(
      host.querySelector(".main-product-image[src='/foto-2.png']"),
    ).not.toBeNull();
    expect(miniatura.getAttribute("aria-current")).toBe("true");
  });

  it("F3.3 sem miniaturas para foto única; variação com imagem própria NÃO esconde as outras fotos", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q === "(min-width: 1024px)",
    }));
    await montar({ ...produto, images: ["/foto-1.png"] });
    expect(host.querySelector("button[aria-label^='Ver foto']")).toBeNull();
    await montar({
      ...produto,
      variants: [
        {
          id: "v-m",
          productId: produto.id,
          name: "Tamanho",
          value: "M",
          active: true,
          stockIncrement: 5,
          imageUrl: "/foto-m.png",
        },
      ],
    });
    const tamanho = [...host.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "M",
    )!;
    expect(tamanho).toBeDefined();
    await act(async () => tamanho.click());
    // A foto da variação entra no fim da faixa (o produto não a tem) e as
    // fotos do produto continuam lá, com as miniaturas.
    const fotos = [...host.querySelectorAll(".main-product-image")];
    expect(fotos.map((f) => f.getAttribute("src"))).toEqual([
      "/foto-1.png",
      "/foto-2.png",
      "/foto-m.png",
    ]);
    expect(
      host.querySelectorAll("button[aria-label^='Ver foto']"),
    ).toHaveLength(3);
    expect(
      elemento("button[aria-label='Ver foto 3 de 3']").getAttribute(
        "aria-current",
      ),
    ).toBe("true");
  });

  it("mostra a foto original da IKCOUS sem pedir transformação indisponível", async () => {
    const foto =
      "https://cafkrminfnokvgjqtkle.supabase.co/storage/v1/object/public/produtos/1770364033063.jpg";
    await montar({ ...produto, images: [foto] });
    const imagem = elemento(".main-product-image") as HTMLImageElement;
    expect(imagem.src).toBe(foto);
    expect(imagem.getAttribute("srcset")).toBeNull();
  });

  it("se uma loja perder transformação, a foto principal recai para o original", async () => {
    const foto =
      "https://gnjsrucsmjkajijrakzr.supabase.co/storage/v1/object/public/produtos/foto.jpg";
    await montar({ ...produto, images: [foto] });
    const imagem = elemento(".main-product-image") as HTMLImageElement;
    expect(imagem.src).toContain("/render/image/public/");
    expect(imagem.getAttribute("srcset")).toContain("480w");
    await act(async () => imagem.dispatchEvent(new Event("error")));
    expect(imagem.src).toBe(foto);
    expect(imagem.getAttribute("srcset")).toBeNull();
  });
});
