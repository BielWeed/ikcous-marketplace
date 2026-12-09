// @vitest-environment jsdom
//
// Cartão do desenho Compacto (vitrines da Home), desenho COMPACTO aprovado pelo
// dono (09/12/2026, ~300 px de altura em vez de ~392): a foto fica LIMPA (só o
// coração); o "% OFF" é uma pílula pequena (20 px, 11 px) na MESMA linha do
// "De: R$ ..." riscado, sem quebrar; o preço vem logo abaixo; "Restam N" e
// "Esgotado" viram texto pequeno sem moldura embaixo do preço. As duas linhas
// têm altura reservada, para os cartões da faixa terem a mesma altura. As
// regras de QUANDO cada selo aparece não mudam -- quem as prova é
// `ofertas-bordas-do-selo-do-estoque-e-da-economia.test.tsx`.
import { PremiumOffers } from "@/components/ui/custom/PremiumOffers";
import type { Product } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { enableReviews: false, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: () => {} }),
}));
vi.mock("@/utils/cartAnimation", () => ({
  triggerFlyingCartAnimation: () => {},
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light() {}, medium() {}, heavy() {} },
}));
vi.mock("@/components/LazyImage", () => ({
  LazyImage: ({
    src,
    alt,
    className,
  }: { src: string; alt: string; className: string }) => (
    <img src={src} alt={alt} className={className} />
  ),
}));
await import("@/components/ui/custom/OfertasCompactas");
const { OfertasCompactasEsqueleto } = await import(
  "@/components/ui/custom/OfertasCompactasEsqueleto"
);

const embla = vi.hoisted(() => ({
  selectedScrollSnap: vi.fn(() => 0),
  on: vi.fn(),
  off: vi.fn(),
  scrollNext: vi.fn(),
}));
vi.mock("embla-carousel-react", () => ({
  default: vi.fn(() => [() => {}, embla]),
}));

const produto = (id: string, ajustes: Partial<Product> = {}): Product =>
  ({
    id,
    name: `Produto ${id}`,
    price: 82,
    originalPrice: 100,
    images: ["https://exemplo.test/a.png"],
    description: "",
    category: "Teste",
    stock: 4,
    isActive: true,
    freeShipping: false,
    ...ajustes,
  }) as Product;

let host: HTMLDivElement;
let root: Root;

async function renderizar(produtos: Product[]) {
  await act(async () => {
    root.render(
      <PremiumOffers
        products={produtos}
        favorites={[]}
        layout="compacto"
        vitrineDeOfertas={false}
        onAddToCart={() => 1}
        onProductClick={() => {}}
        onToggleFavorite={() => {}}
        title="Lançamentos"
      />,
    );
  });
}

// Duas ofertas: com UMA só o cartão vira o "largo" (foto ao lado), que é outro
// desenho. O segundo produto é neutro (sem selo nenhum) e só ocupa a vaga.
async function montar(alvo: Product) {
  const vizinho = produto("vizinho", {
    price: 50,
    originalPrice: 50,
    stock: 50,
  });
  await renderizar([alvo, vizinho]);
  const cartao = host.querySelector<HTMLElement>(
    `[data-oferta-compacta="${alvo.id}"]`,
  );
  if (!cartao) throw new Error("cartão do alvo não apareceu");
  return cartao;
}

const foto = (cartao: HTMLElement) =>
  cartao.querySelector<HTMLElement>("[data-foto-oferta]") as HTMLElement;
const linhaAntiga = (cartao: HTMLElement) =>
  cartao.querySelector<HTMLElement>("[data-linha-preco-antigo]");
const selo = (cartao: HTMLElement) =>
  cartao.querySelector<HTMLElement>("[data-selo-desconto]");
const estoque = (cartao: HTMLElement) =>
  cartao.querySelector<HTMLElement>("[data-estoque-oferta]");
const classes = (el: Element | null) => (el?.className ?? "").split(/\s+/);
const SEGUE = Node.DOCUMENT_POSITION_FOLLOWING;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("desenho Compacto - selo na linha do preço antigo, estoque em texto", () => {
  it("a foto só tem o coração: nenhum selo sobre ela", async () => {
    const cartao = await montar(produto("a"));
    expect(foto(cartao).textContent).not.toMatch(/OFF|Resta|Esgotado/);
    expect(foto(cartao).querySelectorAll("button")).toHaveLength(1);
    expect(cartao.querySelector("[data-selos-oferta]")).toBeNull();
  });

  it("o 'X% OFF' mora na MESMA linha do 'De: R$ ...' riscado, uma linha só", async () => {
    const cartao = await montar(produto("a"));
    const linha = linhaAntiga(cartao) as HTMLElement;
    expect(linha).not.toBeNull();
    expect(selo(cartao)?.parentElement).toBe(linha);
    expect(linha.textContent).toContain("De: R$");
    expect(linha.textContent).toContain("18% OFF");
    const classesDaLinha = classes(linha);
    expect(classesDaLinha).toContain("flex");
    expect(classesDaLinha).toContain("items-center");
    expect(classesDaLinha).not.toContain("flex-wrap");
    expect(classesDaLinha).toContain("h-5");
  });

  it("a pílula é pequena (20 px, 11 px negrito) e usa o token do selo de desconto", async () => {
    const cartao = await montar(produto("a"));
    const c = classes(selo(cartao));
    expect(c).toEqual(
      expect.arrayContaining(["h-5", "text-[11px]", "font-bold", "px-2"]),
    );
    expect(c).toEqual(
      expect.arrayContaining(["rounded-full", "shrink-0", "whitespace-nowrap"]),
    );
    expect(c).toEqual(
      expect.arrayContaining([
        "border-emerald-200",
        "bg-emerald-50",
        "text-emerald-700",
      ]),
    );
    expect(selo(cartao)?.textContent).toBe("18% OFF");
  });

  it("se faltar largura, quem encolhe é o preço antigo (trunca), nunca o selo", async () => {
    const cartao = await montar(produto("a"));
    const antigo = linhaAntiga(cartao)?.firstElementChild as HTMLElement;
    expect(antigo.textContent).toContain("De: R$");
    expect(classes(antigo)).toEqual(
      expect.arrayContaining([
        "min-w-0",
        "truncate",
        "line-through",
        "text-[11px]",
      ]),
    );
    expect(classes(selo(cartao))).not.toContain("truncate");
  });

  it("o 'De:' só fala ao leitor de tela: na tela o preço antigo não perde largura para ele", async () => {
    const cartao = await montar(produto("a"));
    const antigo = linhaAntiga(cartao)?.firstElementChild as HTMLElement;
    const lido = antigo.querySelector(".sr-only") as HTMLElement;
    expect(lido?.textContent).toBe("De: ");
    // Tirado o trecho só-para-leitor, o que se vê é o preço, sem "De:".
    const visivel = Array.from(antigo.childNodes)
      .filter((n) => n !== lido)
      .map((n) => n.textContent)
      .join("");
    expect(visivel).toMatch(/^R\$\s?[\d.,]+$/);
    expect(visivel).not.toContain("De");
    // E o leitor de tela continua ouvindo "De: R$ ..." inteiro.
    expect(antigo.textContent).toMatch(/^De: R\$/);
  });

  it("ordem: linha do preço antigo, preço, estoque, botão", async () => {
    const cartao = await montar(produto("a"));
    const antigo = linhaAntiga(cartao) as HTMLElement;
    const preco = cartao.querySelector("[data-preco-oferta]") as HTMLElement;
    const botao = cartao.querySelector("[data-compra-oferta]") as HTMLElement;
    expect(antigo.compareDocumentPosition(preco) & SEGUE).toBeTruthy();
    expect(
      preco.compareDocumentPosition(estoque(cartao) as HTMLElement) & SEGUE,
    ).toBeTruthy();
    expect(
      (estoque(cartao) as HTMLElement).compareDocumentPosition(botao) & SEGUE,
    ).toBeTruthy();
  });

  it("'Restam N' é texto âmbar pequeno, sem moldura (sem fundo nem borda)", async () => {
    const cartao = await montar(produto("a"));
    const e = estoque(cartao) as HTMLElement;
    expect(e.textContent).toBe("Restam 4");
    const texto = e.firstElementChild as HTMLElement;
    const c = classes(texto);
    expect(c).toEqual(
      expect.arrayContaining(["text-[11px]", "font-bold", "text-amber-800"]),
    );
    expect(texto.className).not.toMatch(/\b(bg-|border|rounded|px-)/);
  });

  it("'Resta 1!' e 'Esgotado' também são texto; Esgotado é vermelho escuro", async () => {
    const um = await montar(produto("a", { originalPrice: 82, stock: 1 }));
    expect(estoque(um)?.textContent).toBe("Resta 1!");
    expect(foto(um).textContent).not.toMatch(/Resta/);

    const fim = await montar(produto("a", { originalPrice: 82, stock: 0 }));
    expect(estoque(fim)?.textContent).toBe("Esgotado");
    expect(classes(estoque(fim)?.firstElementChild ?? null)).toContain(
      "text-red-800",
    );
    expect(foto(fim).textContent).not.toMatch(/Esgotado/);
  });

  it("estoque 10 ainda avisa, 11 não (a linha continua reservada, vazia)", async () => {
    const dez = await montar(produto("a", { originalPrice: 82, stock: 10 }));
    expect(estoque(dez)?.textContent).toBe("Restam 10");
    const onze = await montar(produto("a", { originalPrice: 82, stock: 11 }));
    expect(estoque(onze)).not.toBeNull();
    expect(estoque(onze)?.textContent).toBe("");
  });

  it("sem desconto: a linha do preço antigo continua lá, vazia e com a mesma altura", async () => {
    const com = await montar(produto("a"));
    const sem = await montar(produto("a", { originalPrice: 82, stock: 50 }));
    expect(selo(sem)).toBeNull();
    expect(linhaAntiga(sem)).not.toBeNull();
    expect(linhaAntiga(sem)?.textContent).toBe("");
    expect(classes(linhaAntiga(sem))).toContain("h-5");
    expect(classes(linhaAntiga(sem))).toEqual(classes(linhaAntiga(com)));
    expect(classes(estoque(sem))).toEqual(classes(estoque(com)));
    expect(classes(estoque(sem))).toContain("h-3.5");
  });

  it("todos os cartões da faixa têm a mesma reserva de altura, com ou sem selo", async () => {
    await renderizar([
      produto("a"),
      produto("b", { originalPrice: 82, stock: 50 }),
      produto("c", { originalPrice: 82, stock: 0 }),
    ]);
    const cartoes = Array.from(
      host.querySelectorAll<HTMLElement>("[data-oferta-compacta]"),
    );
    expect(cartoes).toHaveLength(3);
    for (const c of cartoes) expect(c.className).toContain("min-h-[310px]");
  });

  it("leitor de tela: selo e estoque são texto real, sem aria-hidden", async () => {
    const cartao = await montar(produto("a"));
    for (const el of [
      selo(cartao),
      estoque(cartao),
      estoque(cartao)?.firstElementChild,
    ]) {
      expect(el?.closest("[aria-hidden]")).toBeNull();
      expect(el?.getAttribute("aria-hidden")).toBeNull();
    }
  });

  it("o botão de compra segue com alvo de toque de 44 px", async () => {
    const cartao = await montar(produto("a"));
    const botao = cartao.querySelector("[data-compra-oferta]") as HTMLElement;
    expect(classes(botao)).toEqual(
      expect.arrayContaining(["min-h-11", "min-w-11"]),
    );
  });

  it("cartão único (largo, foto ao lado): selo pequeno na linha do preço antigo, foto limpa", async () => {
    await renderizar([produto("a")]);
    const cartao = host.querySelector(
      '[data-oferta-compacta="a"]',
    ) as HTMLElement;
    expect(foto(cartao).textContent).not.toMatch(/OFF|Resta/);
    expect(selo(cartao)?.parentElement).toBe(linhaAntiga(cartao));
    expect(linhaAntiga(cartao)?.textContent).toContain("De: R$");
    expect(cartao.textContent).toContain("18% OFF");
    expect(cartao.textContent).toContain("Restam 4");
    expect(cartao.className).toContain("min-h-[290px]");
  });
});

describe("esqueleto reserva a MESMA altura do cartão compacto", () => {
  const alturaMinima = (el: Element | null) =>
    Number(/min-h-\[(\d+)px\]/.exec(el?.className ?? "")?.[1]);

  it("cartão do esqueleto = cartão real; recipiente = cartão + 102 px de cabeçalho/folgas", async () => {
    const cartao = await montar(produto("a"));
    const real = alturaMinima(cartao);
    expect(real).toBe(310);
    await act(async () => {
      root.render(<OfertasCompactasEsqueleto />);
    });
    const esqueletoCartao = host.querySelector("[data-cartao-esqueleto]");
    expect(alturaMinima(esqueletoCartao)).toBe(real);
    expect(
      alturaMinima(host.querySelector('[data-testid="esqueleto-ofertas"]')),
    ).toBe(real + 102);
  });

  it("seção real e esqueleto reservam a mesma altura", async () => {
    await montar(produto("a"));
    const secao = alturaMinima(
      host.querySelector('[data-testid="ofertas-compactas"]'),
    );
    await act(async () => {
      root.render(<OfertasCompactasEsqueleto />);
    });
    expect(
      alturaMinima(host.querySelector('[data-testid="esqueleto-ofertas"]')),
    ).toBe(secao);
    expect(secao).toBe(412);
  });

  it("o miolo do esqueleto tem as mesmas duas linhas reservadas do cartão (20 px e 14 px)", async () => {
    await act(async () => {
      root.render(<OfertasCompactasEsqueleto />);
    });
    const cartao = host.querySelector("[data-cartao-esqueleto]") as HTMLElement;
    expect(cartao.querySelector(".h-5")).not.toBeNull();
    expect(cartao.querySelector(".h-3\\.5")).not.toBeNull();
  });
});
