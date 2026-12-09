// @vitest-environment jsdom
//
// Cartão do desenho Compacto (vitrines da Home): a foto fica LIMPA, só com o
// coração de favoritos. "% OFF" e "Restam N" moravam em pastilhas brancas sobre
// a foto (canto de cima e de baixo à esquerda); passam para uma linha própria
// no texto do cartão, depois do preço e antes do botão (pedido aprovado pelo
// dono, 09/12/2026). As regras de QUANDO cada selo aparece não mudam -- quem as
// prova é `ofertas-bordas-do-selo-do-estoque-e-da-economia.test.tsx`.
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
const linha = (cartao: HTMLElement) =>
  cartao.querySelector<HTMLElement>("[data-selos-oferta]");

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("desenho Compacto - selos fora da foto", () => {
  it("desconto + estoque baixo: a foto só tem o coração e os dois selos moram numa linha própria", async () => {
    const cartao = await montar(produto("a"));
    const fotoDoCartao = foto(cartao);

    expect(fotoDoCartao.textContent).not.toMatch(/OFF|Resta/);
    expect(fotoDoCartao.querySelectorAll("button")).toHaveLength(1);

    const selos = linha(cartao);
    expect(selos).not.toBeNull();
    expect(fotoDoCartao.contains(selos)).toBe(false);
    expect(selos?.textContent).toContain("18% OFF");
    expect(selos?.textContent).toContain("Restam 4");
    expect(selos?.children).toHaveLength(2);
  });

  it("a linha vem depois do preço e antes do botão de compra", async () => {
    const cartao = await montar(produto("a"));
    const selos = linha(cartao) as HTMLElement;
    const preco = cartao.querySelector("[data-preco-oferta]") as HTMLElement;
    const botao = cartao.querySelector("[data-compra-oferta]") as HTMLElement;

    const SEGUE = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(preco.compareDocumentPosition(selos) & SEGUE).toBeTruthy();
    expect(selos.compareDocumentPosition(botao) & SEGUE).toBeTruthy();
  });

  it("as pílulas ficam lado a lado e quebram para a linha de baixo se faltar largura", async () => {
    const cartao = await montar(produto("a"));
    const selos = linha(cartao) as HTMLElement;
    expect(selos.className).toMatch(/\bflex\b/);
    expect(selos.className).toMatch(/\bflex-wrap\b/);
    expect(selos.className).toMatch(/\bgap-2\b/);
  });

  it("só desconto: a linha tem uma pílula, a do desconto", async () => {
    const cartao = await montar(produto("a", { stock: 50 }));
    const selos = linha(cartao);
    expect(selos?.children).toHaveLength(1);
    expect(selos?.textContent).toBe("18% OFF");
    expect(foto(cartao).textContent).not.toMatch(/OFF|Resta/);
  });

  it("só estoque baixo: a linha tem uma pílula, a do estoque", async () => {
    const cartao = await montar(produto("a", { originalPrice: 82 }));
    const selos = linha(cartao);
    expect(selos?.children).toHaveLength(1);
    expect(selos?.textContent).toBe("Restam 4");
  });

  it("nenhum selo: a linha NÃO existe (nem um espaço vazio)", async () => {
    const cartao = await montar(produto("a", { originalPrice: 82, stock: 50 }));
    expect(linha(cartao)).toBeNull();
  });

  it("estoque 1 diz 'Resta 1!' e esgotado diz 'Esgotado', sempre na linha de baixo", async () => {
    const um = await montar(produto("a", { originalPrice: 82, stock: 1 }));
    expect(linha(um)?.textContent).toBe("Resta 1!");
    expect(foto(um).textContent).not.toMatch(/Resta/);

    const esgotado = await montar(
      produto("a", { originalPrice: 82, stock: 0 }),
    );
    expect(linha(esgotado)?.textContent).toBe("Esgotado");
    expect(foto(esgotado).textContent).not.toMatch(/Esgotado/);
  });

  it("estoque 10 ainda avisa, 11 não", async () => {
    const dez = await montar(produto("a", { originalPrice: 82, stock: 10 }));
    expect(linha(dez)?.textContent).toBe("Restam 10");
    const onze = await montar(produto("a", { originalPrice: 82, stock: 11 }));
    expect(linha(onze)).toBeNull();
  });

  it("a pílula do desconto usa o token do selo de desconto e a do estoque baixo é âmbar", async () => {
    const cartao = await montar(produto("a"));
    const [desconto, estoque] = Array.from(
      (linha(cartao) as HTMLElement).children,
    ) as HTMLElement[];
    expect(desconto.className).toContain("bg-emerald-50");
    expect(desconto.className).toContain("text-emerald-700");
    expect(estoque.className).toMatch(/bg-amber-/);
    expect(estoque.className).toMatch(/text-amber-/);
  });

  it("cartão único (desenho largo, foto ao lado) também não pinta selo sobre a foto", async () => {
    await renderizar([produto("a")]);
    const cartao = host.querySelector(
      '[data-oferta-compacta="a"]',
    ) as HTMLElement;
    expect(foto(cartao).textContent).not.toMatch(/OFF|Resta/);
    expect(cartao.textContent).toContain("18% OFF");
    expect(cartao.textContent).toContain("Restam 4");
  });
});
