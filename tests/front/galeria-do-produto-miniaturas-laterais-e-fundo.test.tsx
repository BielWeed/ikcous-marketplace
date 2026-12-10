import { readFileSync } from "node:fs";
// @vitest-environment jsdom
//
// Contrato da galeria de fotos sem setas, com coluna lateral de miniaturas
// dentro da moldura (abaixo de 1024px) e fundo decorativo borrado da própria
// foto, além do espelho no PhoneSimulator e da limpeza do CSS de desktop.
import { PhoneSimulator } from "@/components/admin/PhoneSimulator";
import { GaleriaDoProduto } from "@/components/ui/custom/GaleriaDoProduto";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  type Mock,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { shippingCoverage: "national", freeShippingMin: 0 },
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SUPABASE = (nome: string) =>
  `https://gnjsrucsmjkajijrakzr.supabase.co/storage/v1/object/public/produtos/${nome}.jpg`;

const TRES_FOTOS = [SUPABASE("a"), SUPABASE("b"), SUPABASE("c")];

function configurarMatchMedia(computador: boolean) {
  vi.stubGlobal(
    "matchMedia",
    (consulta: string) =>
      ({
        matches: computador && consulta.includes("min-width: 1024px"),
        media: consulta,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

describe("GaleriaDoProduto — sem setas, miniaturas laterais e fundo borrado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let aoMudar: Mock<(indice: number) => void>;

  function GaleriaControlada({
    fotos = TRES_FOTOS,
    inicial = 0,
  }: {
    fotos?: string[];
    inicial?: number;
  }) {
    const [indice, setIndice] = useState(inicial);
    return (
      <GaleriaDoProduto
        fotos={fotos}
        nome="Tênis"
        indice={indice}
        onMudarIndice={(novo) => {
          aoMudar(novo);
          setIndice(novo);
        }}
      />
    );
  }

  beforeEach(() => {
    aoMudar = vi.fn<(indice: number) => void>();
    configurarMatchMedia(false);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("com 3 fotos não existe Foto anterior nem Próxima foto, e clicar em Foto 3 de 3 muda a foto atual", () => {
    const scrollTo = vi.fn();
    const clientWidthAnterior = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientWidth",
    );
    const scrollToAnterior = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollTo",
    );
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get: () => 300,
    });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value: scrollTo,
    });
    try {
      act(() => raiz.render(<GaleriaControlada />));

      expect(
        hospedeiro.querySelector("button[aria-label='Foto anterior']"),
      ).toBeNull();
      expect(
        hospedeiro.querySelector("button[aria-label='Próxima foto']"),
      ).toBeNull();

      const foto1 = hospedeiro.querySelector<HTMLButtonElement>(
        "button[aria-label='Foto 1 de 3']",
      );
      const foto3 = hospedeiro.querySelector<HTMLButtonElement>(
        "button[aria-label='Foto 3 de 3']",
      );
      expect(foto1?.getAttribute("aria-current")).toBe("true");
      expect(foto1?.classList.contains("border-primary-legivel")).toBe(true);
      expect(foto3?.classList.contains("border-white")).toBe(true);

      act(() => {
        foto3?.click();
      });

      expect(aoMudar).toHaveBeenLastCalledWith(2);
      expect(foto3?.getAttribute("aria-current")).toBe("true");
      expect(foto1?.hasAttribute("aria-current")).toBe(false);
      expect(foto3?.classList.contains("border-primary-legivel")).toBe(true);
      expect(foto1?.classList.contains("border-white")).toBe(true);
      expect(
        hospedeiro.querySelector("[aria-live='polite']")?.textContent,
      ).toBe("Foto 3 de 3");
      expect(scrollTo).toHaveBeenLastCalledWith({
        left: 600,
        behavior: "smooth",
      });
    } finally {
      if (clientWidthAnterior) {
        Object.defineProperty(
          HTMLElement.prototype,
          "clientWidth",
          clientWidthAnterior,
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
      }
      if (scrollToAnterior) {
        Object.defineProperty(
          HTMLElement.prototype,
          "scrollTo",
          scrollToAnterior,
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
      }
    }
  });

  it("no computador também não existem setas e continuam as miniaturas embaixo", () => {
    configurarMatchMedia(true);
    act(() => raiz.render(<GaleriaControlada />));

    expect(
      hospedeiro.querySelector("button[aria-label='Foto anterior']"),
    ).toBeNull();
    expect(
      hospedeiro.querySelector("button[aria-label='Próxima foto']"),
    ).toBeNull();
    expect(
      hospedeiro.querySelectorAll("button[aria-label^='Ver foto']"),
    ).toHaveLength(3);
  });

  it("coluna lateral fica dentro da moldura, à esquerda, com classes de tamanho, borda e alvo de toque", () => {
    act(() => raiz.render(<GaleriaControlada />));

    const moldura = hospedeiro.querySelector("[data-produto-peca='foto']");
    const botao1 = moldura?.querySelector<HTMLButtonElement>(
      "button[aria-label='Foto 1 de 3']",
    );
    const coluna = botao1?.parentElement;

    expect(moldura).not.toBeNull();
    expect(coluna).not.toBeNull();
    expect(coluna?.className).toContain("left-2");
    expect(coluna?.className).toContain("top-1/2");
    expect(coluna?.className).toContain("-translate-y-1/2");
    expect(coluna?.className).toContain("gap-1.5");
    expect(coluna?.className).toContain("overflow-y-auto");
    expect(coluna?.className).toContain("scrollbar-hide");
    expect(coluna?.classList.contains("lg:hidden")).toBe(true);

    expect(botao1?.className).toContain("size-9");
    expect(botao1?.className).toContain("min-[360px]:size-10");
    // rounded-lg neste tema vale 24px e virava bolinha; sem border-solid a borda nao pinta.
    expect(botao1?.className).toContain("rounded-[10px]");
    expect(botao1?.className).toContain("border-solid");
    expect(botao1?.className).toContain("border-2");
    expect(botao1?.className).toContain("after:-inset-1");

    const img = botao1?.querySelector("img");
    expect(img?.className).toContain("object-cover");
    expect(img?.getAttribute("src")).toContain("width=200");
  });

  it("miniatura lateral reaproveita a nova tentativa e acompanha o tentar de novo da foto grande", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const fotos = ["https://cdn.example/1.jpg", "https://cdn.example/2.jpg"];
    act(() => raiz.render(<GaleriaControlada fotos={fotos} />));

    const slide = hospedeiro.querySelector(
      "[role='group'][aria-label='1 de 2']",
    );
    const botaoLateral = hospedeiro.querySelector<HTMLButtonElement>(
      "button[aria-label='Foto 1 de 2']",
    );

    const falharAsDuas = () => {
      act(() => {
        slide?.querySelector("img")?.dispatchEvent(new Event("error"));
        botaoLateral?.querySelector("img")?.dispatchEvent(new Event("error"));
      });
    };

    falharAsDuas();
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    falharAsDuas();
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    falharAsDuas();

    expect(botaoLateral?.querySelector("img")).toBeNull();
    expect(botaoLateral?.textContent).toBe("Sem foto");

    act(() => {
      slide?.querySelector<HTMLButtonElement>("button")?.click();
    });

    expect(botaoLateral?.querySelector("img")?.getAttribute("src")).toBe(
      `${fotos[0]}?_r=3`,
    );
  });

  it("quando as miniaturas não cabem na vertical, a coluna rola para manter a atual visível", () => {
    const oitoFotos = Array.from({ length: 8 }, (_, i) =>
      SUPABASE(`foto-${i + 1}`),
    );
    act(() => raiz.render(<GaleriaControlada fotos={oitoFotos} />));

    const primeira = hospedeiro.querySelector<HTMLButtonElement>(
      "button[aria-label='Foto 1 de 8']",
    );
    const coluna = primeira?.parentElement as HTMLDivElement;
    const rolarColuna = vi.fn();

    Object.defineProperty(coluna, "scrollHeight", {
      configurable: true,
      get: () => 400,
    });
    Object.defineProperty(coluna, "clientHeight", {
      configurable: true,
      get: () => 160,
    });
    Object.defineProperty(coluna, "scrollTop", {
      configurable: true,
      writable: true,
      value: 0,
    });
    Object.defineProperty(coluna, "scrollTo", {
      configurable: true,
      value: rolarColuna,
    });
    [...coluna.children].forEach((filho, i) => {
      Object.defineProperty(filho, "offsetTop", {
        configurable: true,
        get: () => 2 + i * 46,
      });
      Object.defineProperty(filho, "offsetHeight", {
        configurable: true,
        get: () => 40,
      });
    });

    const setima = hospedeiro.querySelector<HTMLButtonElement>(
      "button[aria-label='Foto 7 de 8']",
    );
    act(() => {
      setima?.click();
    });

    expect(rolarColuna).toHaveBeenCalledWith({
      top: 2 + 6 * 46 + 40 + 2 - 160,
      behavior: "smooth",
    });
  });

  it("fundo decorativo borrado usa 200px, lazy fora da primeira, some na falha e falha em silêncio", () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    act(() => raiz.render(<GaleriaControlada />));

    const slides = [
      ...hospedeiro.querySelectorAll<HTMLElement>(
        "[role='group'][aria-roledescription='foto']",
      ),
    ];
    const [slide1, slide2] = slides;
    const principal1 = slide1?.querySelector<HTMLImageElement>("img");
    const fundo1 = slide1?.querySelector<HTMLImageElement>(
      "img[aria-hidden='true']",
    );
    const fundo2 = slide2?.querySelector<HTMLImageElement>(
      "img[aria-hidden='true']",
    );

    expect(principal1?.className).toContain("object-contain");
    expect(principal1?.className).toContain("main-product-image");

    expect(fundo1).not.toBeNull();
    expect(fundo1?.getAttribute("alt")).toBe("");
    expect(fundo1?.getAttribute("loading")).toBe("eager");
    expect(fundo1?.getAttribute("src")).toContain(
      "width=200&resize=contain&quality=80",
    );
    expect(fundo1?.className).toContain("object-cover");
    expect(fundo1?.className).toContain("scale-110");
    expect(fundo1?.className).toContain("blur-2xl");
    expect(fundo1?.className).toContain("opacity-60");
    expect(fundo2?.getAttribute("loading")).toBe("lazy");

    // Falha do próprio fundo decorativo: tenta original e depois some em silêncio.
    act(() => {
      fundo2?.dispatchEvent(new Event("error"));
    });
    expect(fundo2?.getAttribute("src")).toBe(TRES_FOTOS[1]);
    act(() => {
      fundo2?.dispatchEvent(new Event("error"));
    });
    expect(slide2?.querySelector("img[aria-hidden='true']")).toBeNull();
    expect(slide2?.querySelector("img.main-product-image")).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // Falha da foto principal esconde o fundo decorativo (espera e desistência).
    act(() => {
      principal1?.dispatchEvent(new Event("error"));
    });
    act(() => {
      principal1?.dispatchEvent(new Event("error"));
    });
    expect(slide1?.querySelector("img[aria-hidden='true']")).toBeNull();
  });

  it("não há fundo decorativo em produto sem foto", () => {
    act(() => raiz.render(<GaleriaControlada fotos={[""]} />));
    expect(hospedeiro.querySelectorAll("img")).toHaveLength(0);
    expect(hospedeiro.textContent).toContain("Sem foto");
  });

  it("produto-desktop.css não mantém mais regras das setas removidas", () => {
    const css = readFileSync("src/views/customer/produto-desktop.css", "utf8");
    expect(css).not.toContain("Foto anterior");
    expect(css).not.toContain("Próxima foto");
  });
});

describe("PhoneSimulator — espelha galeria sem setas, com miniaturas laterais e fundo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  it("no modo página com 3 fotos não há setas, há fundo borrado e clicar em Foto 3 de 3 troca a foto", () => {
    function SimuladorControlado() {
      const [indice, setIndice] = useState(0);
      return (
        <PhoneSimulator
          onClose={() => {}}
          formData={{
            name: "Jaqueta",
            description: "Descrição",
            price: "199",
            costPrice: "100",
            originalPrice: "",
            stock: "5",
            category: "Casacos",
            images: TRES_FOTOS,
            freeShipping: false,
            isBestseller: false,
            isActive: true,
            variants: [],
          }}
          previewMode="page"
          setPreviewMode={() => {}}
          previewImgIndex={indice}
          setPreviewImgIndex={setIndice}
          previewSelectedVariants={{}}
          setPreviewSelectedVariants={() => {}}
          activeDetailTab="description"
          setActiveDetailTab={() => {}}
        />
      );
    }

    act(() => raiz.render(<SimuladorControlado />));

    expect(
      document.body.querySelector("button[aria-label='Foto anterior']"),
    ).toBeNull();
    expect(
      document.body.querySelector("button[aria-label='Próxima foto']"),
    ).toBeNull();

    const fundo = document.body.querySelector<HTMLImageElement>(
      "img[aria-hidden='true']",
    );
    expect(fundo).not.toBeNull();
    expect(fundo?.className).toContain("object-cover");
    expect(fundo?.className).toContain("blur-2xl");

    const foto3 = document.body.querySelector<HTMLButtonElement>(
      "button[aria-label='Foto 3 de 3']",
    );
    expect(foto3).not.toBeNull();
    act(() => {
      foto3?.click();
    });

    expect(foto3?.getAttribute("aria-current")).toBe("true");
    expect(document.body.querySelector("img")?.getAttribute("src")).toBe(
      TRES_FOTOS[2],
    );
  });
});
