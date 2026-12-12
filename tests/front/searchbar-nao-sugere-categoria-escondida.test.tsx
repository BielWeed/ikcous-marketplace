// @vitest-environment jsdom
//
// A busca do topo sugeria, em "Categorias Encontradas" e em "Sugestões de
// Busca", uma categoria que a lojista escondeu da vitrine (a tela /search e a
// Home já a tiravam). Agora a caixinha usa a mesma régua: nome em minúscula e
// sem espaço nas pontas; se a lista de categorias ainda não chegou, não tira
// nada (só tira o que sabe estar escondido).
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, Product } from "@/types";

const estado = vi.hoisted(() => ({
  produtos: [] as unknown[],
  categorias: [] as unknown[],
  carregando: false,
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: estado.produtos }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: estado.categorias,
    isLoading: estado.carregando,
  }),
  categoriasEmMemoria: () => estado.categorias,
}));
vi.mock("@/lib/dataVault", () => ({
  DataVault: { init: async () => ({ getAll: async () => [] }) },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));
vi.mock("@/hooks/useCart", () => ({ useCart: () => ({ cart: [] }) }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const produto = (nome: string, category: string): Product =>
  ({
    id: nome,
    name: nome,
    description: "",
    price: 100,
    images: [],
    category,
    stock: 5,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  }) as Product;
const categoria = (name: string, isActive: boolean): Category =>
  ({ id: name, name, slug: name, isActive, createdAt: "" }) as Category;

describe("busca do topo — categoria escondida não é sugerida", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estado.produtos = [
      produto("Camisa Azul", "Vestidos"),
      produto("Blusa Verde", "Vestuário"),
    ];
    estado.categorias = [];
    estado.carregando = false;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function buscarPor(termo: string) {
    const { SearchBar } = await import("@/components/ui/custom/SearchBar");
    function Involucro() {
      const [valor, setValor] = useState("");
      return <SearchBar value={valor} onChange={setValor} />;
    }
    await act(async () => {
      raiz.render(<Involucro />);
    });
    const campo = hospedeiro.querySelector("input") as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      campo.focus();
      setter?.call(campo, termo);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await Promise.resolve();
    });
    // o desenho da categoria é um pedaço carregado sob demanda
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const buscarPorVest = () => buscarPor("vest");

  // Os botões de um bloco da caixinha, pelo título dele.
  const botoesDoBloco = (titulo: string) => {
    const bloco = [...hospedeiro.querySelectorAll("span")].find(
      (t) => t.textContent === titulo,
    )?.parentElement?.parentElement;
    return [...(bloco?.querySelectorAll("button") ?? [])].map((b) =>
      b.textContent?.trim(),
    );
  };

  it("sem nenhuma escondida, as duas categorias aparecem nos dois blocos", async () => {
    estado.categorias = [
      categoria("Vestidos", true),
      categoria("Vestuário", true),
    ];
    await buscarPorVest();

    expect(botoesDoBloco("Categorias Encontradas")).toEqual([
      "Vestidos",
      "Vestuário",
    ]);
    expect(botoesDoBloco("Sugestões de Busca")).toEqual([
      "Vestidos",
      "Vestuário",
    ]);
  });

  it("mostra so as tres primeiras categorias compativeis na ordem do catalogo", async () => {
    estado.produtos = [
      produto("Camisa Azul", "Vestidos"),
      produto("Blusa Verde", "Vestuário"),
      produto("Saia Longa", "Vestes"),
      produto("Calca Preta", "Vestimentas"),
    ];
    estado.categorias = [
      categoria("Vestimentas", true),
      categoria("Vestes", true),
      categoria("Vestuário", true),
      categoria("Vestidos", true),
    ];
    await buscarPorVest();

    expect(botoesDoBloco("Categorias Encontradas")).toEqual([
      "Vestidos",
      "Vestuário",
      "Vestes",
    ]);
  });

  it("a categoria escondida some de 'Categorias Encontradas' e das sugestões; a outra fica", async () => {
    estado.categorias = [
      categoria("Vestidos", false),
      categoria("Vestuário", true),
    ];
    await buscarPorVest();

    expect(botoesDoBloco("Categorias Encontradas")).toEqual(["Vestuário"]);
    expect(botoesDoBloco("Sugestões de Busca")).toEqual(["Vestuário"]);
  });

  it("a régua é a da vitrine: maiúscula e espaço nas pontas não escapam", async () => {
    estado.categorias = [
      categoria("  VESTIDOS ", false),
      categoria("Vestuário", true),
    ];
    await buscarPorVest();

    expect(botoesDoBloco("Categorias Encontradas")).toEqual(["Vestuário"]);
    expect(botoesDoBloco("Sugestões de Busca")).toEqual(["Vestuário"]);
  });

  it("lista de categorias que ainda não chegou: não tira nada", async () => {
    estado.categorias = [];
    await buscarPorVest();

    expect(botoesDoBloco("Categorias Encontradas")).toEqual([
      "Vestidos",
      "Vestuário",
    ]);
  });

  it("deduplica categorias iguais e mantém a primeira grafia", async () => {
    const prod = (id: string, name: string, category: string): Product => ({
      ...produto(name, category),
      id,
    });
    estado.produtos = [
      prod("55555555-5555-4555-8555-555555555501", "Camisa", "Roupas"),
      prod("55555555-5555-4555-8555-555555555502", "Blusa", "roupas"),
      prod("55555555-5555-4555-8555-555555555503", "Calça", "Roupas "),
    ];
    estado.categorias = [
      {
        ...categoria("Roupas", true),
        id: "55555555-5555-4555-8555-555555555510",
      },
    ];
    await buscarPor("roup");

    expect(botoesDoBloco("Categorias Encontradas")).toEqual(["Roupas"]);
    expect(botoesDoBloco("Sugestões de Busca")).toEqual(["Roupas"]);
  });

  it("não oferece Geral fora das categorias ativas", async () => {
    const prod = (id: string, name: string, category: string): Product => ({
      ...produto(name, category),
      id,
    });
    estado.produtos = [
      prod("66666666-6666-4666-8666-666666666601", "Item Solto", "Geral"),
      prod("66666666-6666-4666-8666-666666666602", "Vestido", "Vestidos"),
    ];
    estado.categorias = [
      {
        ...categoria("Vestidos", true),
        id: "66666666-6666-4666-8666-666666666610",
      },
    ];
    await buscarPor("geral");

    expect(botoesDoBloco("Categorias Encontradas")).toEqual([]);
  });

  it("enquanto as categorias carregam, não descarta Geral", async () => {
    const prod = (id: string, name: string, category: string): Product => ({
      ...produto(name, category),
      id,
    });
    estado.produtos = [
      prod("77777777-7777-4777-8777-777777777701", "Item Solto", "Geral"),
    ];
    estado.categorias = [
      {
        ...categoria("Vestidos", true),
        id: "77777777-7777-4777-8777-777777777710",
      },
    ];
    estado.carregando = true;
    await buscarPor("geral");

    expect(botoesDoBloco("Categorias Encontradas")).toEqual(["Geral"]);
  });
});
