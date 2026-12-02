// @vitest-environment jsdom
//
// VITRINE QUE SÓ TEM PRODUTO EXCLUÍDO SOBRANDO — a lista de ids gravada na
// vitrine guarda o id do produto que já foi excluído da loja. Quando a lojista
// tirava o último produto que ela VÊ, a tela olhava a lista crua (ainda com o
// id morto): não perguntava "Voltar ao automático?" e gravava a lista só com o
// id morto — a vitrine sumia da loja sem aviso. O diálogo também contava o
// tamanho cru ("remove 2 produtos" quando ela via 1.) Agora a decisão e o
// texto olham só os produtos que existem no catálogo.
// Molde de montagem: admin-vitrines-produto-excluido-nao-conta-como-escolhido.
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Secao = {
  id: string;
  title: string;
  active: boolean;
  maxItems?: number;
  productIds?: string[];
  isCustom?: boolean;
};

const produto = (id: string, criado: number) => ({
  id,
  name: `Produto ${id}`,
  price: 50,
  category: "Perfumaria",
  images: [`https://img.exemplo/${id}.jpg`],
  stock: 5,
  isActive: true,
  createdTime: criado,
});

const estado = {
  products: [] as ReturnType<typeof produto>[],
  config: {} as { homeSections?: Secao[] },
};
const updateConfig = vi.fn(async (_: unknown) => true);

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estado.config,
    updateConfig,
    fetchProducts: vi.fn(async () => {}),
    loadingProducts: false,
    catalogoErro: false,
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: estado.products }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const { AdminCarouselsView } = await import("@/views/admin/AdminCarouselsView");

let raiz: Root;
let hospedeiro: HTMLDivElement;

const kits = (productIds: string[]): Secao => ({
  id: "custom_1",
  title: "Kits de presente",
  active: true,
  maxItems: 6,
  productIds,
  isCustom: true,
});

const dialogo = () => document.querySelector<HTMLElement>('[role="dialog"]');
const confirmacao = () =>
  document.querySelector<HTMLElement>('[role="alertdialog"]');

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

async function abrirKits() {
  await act(async () => {
    raiz.render(createElement(AdminCarouselsView, { onNavigate: vi.fn() }));
  });
  const editar = document.querySelector<HTMLElement>(
    '[aria-label="Editar vitrine Kits de presente"]',
  );
  if (!editar) throw new Error("sem o botão de editar a vitrine");
  await clicar(editar);
}

const produtoNaFolha = (id: string) =>
  dialogo()?.querySelector<HTMLElement>(
    `[data-produto-id="${id}"]`,
  ) as HTMLElement;

const botaoDaConfirmacao = (texto: string) =>
  Array.from(confirmacao()?.querySelectorAll<HTMLElement>("button") ?? []).find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLElement;

const idsGravados = (): string[] | undefined => {
  const chamada = updateConfig.mock.calls.at(-1)?.[0] as
    | { homeSections: Secao[] }
    | undefined;
  return chamada?.homeSections.find((s) => s.id === "custom_1")?.productIds;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  estado.products = ["p1", "p2"].map((id, i) => produto(id, 10 - i));
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

describe("vitrine: tirar o último produto que a lojista vê, sobrando só id de produto excluído", () => {
  it("pergunta 'Voltar ao automático?' em vez de gravar a lista só com o id morto", async () => {
    estado.config = { homeSections: [kits(["morto", "p1"])] };
    await abrirKits();
    await clicar(produtoNaFolha("p1"));

    expect(confirmacao()?.textContent ?? "").toContain("Voltar ao automático?");
    expect(dialogo()).toBeNull();
    // Nada gravado: gravar ["morto"] fazia a vitrine sumir da loja.
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it("o texto conta só o que a lojista vê: 'remove 1 produto', não 2", async () => {
    estado.config = { homeSections: [kits(["morto", "p1"])] };
    await abrirKits();
    await clicar(produtoNaFolha("p1"));

    const texto = (confirmacao()?.textContent ?? "").replace(/\s+/g, " ");
    expect(texto).toContain("remove 1 produto da lista");
    expect(texto).not.toContain("2 produtos");
  });

  it("confirmar volta ao automático: a lista gravada fica vazia", async () => {
    estado.config = { homeSections: [kits(["morto", "p1"])] };
    await abrirKits();
    await clicar(produtoNaFolha("p1"));
    await clicar(botaoDaConfirmacao("Voltar ao automático"));

    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(idsGravados()).toEqual([]);
  });

  it("sem id morto o caminho é o mesmo (controle): pergunta e não grava", async () => {
    estado.config = { homeSections: [kits(["p1"])] };
    await abrirKits();
    await clicar(produtoNaFolha("p1"));

    expect(confirmacao()?.textContent ?? "").toContain("Voltar ao automático?");
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it("tirar um produto quando ainda sobra outro que existe grava direto (sem pergunta)", async () => {
    estado.config = { homeSections: [kits(["morto", "p1", "p2"])] };
    await abrirKits();
    await clicar(produtoNaFolha("p1"));

    expect(confirmacao()).toBeNull();
    expect(updateConfig).toHaveBeenCalledTimes(1);
    expect(idsGravados()).toEqual(["morto", "p2"]);
  });

  it("vitrine que já ficou só com id morto: 'Automático' explica sem dizer 'remove 0 produtos'", async () => {
    estado.config = { homeSections: [kits(["morto"])] };
    await abrirKits();
    const automatico = Array.from(
      dialogo()?.querySelectorAll<HTMLElement>("button") ?? [],
    ).find((b) => b.textContent?.trim() === "Automático") as HTMLElement;
    await clicar(automatico);

    const texto = (confirmacao()?.textContent ?? "").replace(/\s+/g, " ");
    expect(texto).toContain("Voltar ao automático?");
    expect(texto).not.toContain("remove 0");
    expect(texto).toContain("já foram excluídos");
  });
});
