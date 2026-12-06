// @vitest-environment jsdom
//
// Painel simples (C9): cada função tem UMA porta. "Avisar clientes" mora em
// Clientes (AtalhosDaAba); a barra lateral do computador não tem mais um
// segundo botão para a mesma tela. Os subcabeçalhos de Banners e Vitrines
// dizem o nome único da tela (`NOMES_DO_PAINEL`), não "Gerenciador de
// Banners" / "Vitrines & Carrosséis". "Notificações" continua: é o sino, que
// é outra função (receber, não enviar).
import type { View } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Duble do query builder de contagem do Supabase (`head: true`). */
function criarContagemBuilder() {
  const builder: any = {};
  builder.select = vi.fn(() => builder);
  builder.in = vi.fn(() => builder);
  builder.or = vi.fn(() => builder);
  builder.is = vi.fn(() => builder);
  // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase — mesmo padrão de sino-do-painel-leva-as-notificacoes.
  builder.then = (resolve: any, reject?: any) =>
    Promise.resolve({ count: 0, error: null }).then(resolve, reject);
  return builder;
}

let configDaLoja: { storeName?: string; logoUrl?: string } = {};

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: configDaLoja }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => criarContagemBuilder()),
    rpc: vi.fn(() =>
      Promise.resolve({
        data: { total_count: 0, total: 0, itens: [], contagem: {} },
        error: null,
      }),
    ),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));

describe("AdminLayout — uma porta por função", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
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
  });

  async function montar(
    currentView: View,
    onNavigate: (view: View) => void = vi.fn(),
    onBack?: () => void,
  ) {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz.render(
        <AdminLayout
          currentView={currentView}
          onNavigate={onNavigate}
          onBack={onBack}
        >
          <div />
        </AdminLayout>,
      );
    });
  }

  /** Subcabeçalho acoplado ao cabeçalho (Banners / Vitrines). */
  function subcabecalho(): string | null {
    return hospedeiro.querySelector("header h1")?.textContent ?? null;
  }

  it("a barra lateral não tem botão 'Avisar clientes'", async () => {
    await montar("admin-dashboard");

    const botoes = Array.from(hospedeiro.querySelectorAll("button"));
    const avisar = botoes.filter(
      (b) =>
        b.getAttribute("aria-label") === "Avisar clientes" ||
        b.textContent?.trim() === "Avisar clientes",
    );
    expect(avisar).toHaveLength(0);
    expect(hospedeiro.querySelector("aside")).toBeTruthy();
    expect(hospedeiro.querySelector("aside")?.textContent).not.toContain(
      "Avisar clientes",
    );
  });

  it("'Notificações' continua na barra lateral e no sino do cabeçalho", async () => {
    await montar("admin-dashboard");

    expect(
      hospedeiro.querySelector('aside button[aria-label^="Notificações"]'),
    ).toBeTruthy();
    expect(
      hospedeiro.querySelector('header button[aria-label^="Notificações"]'),
    ).toBeTruthy();
  });

  it("prioriza Vender e Notificações sem duplicar destinos nem apagar a página atual", async () => {
    const navegar = vi.fn();
    await montar("admin-settings", navegar);

    const lateral = hospedeiro.querySelector(
      'aside nav[aria-label="Navegação do painel"]',
    );
    const botoes = [
      ...(lateral?.querySelectorAll<HTMLButtonElement>("button") ?? []),
    ];
    expect(botoes.map((botao) => botao.textContent?.trim())).toEqual([
      "Vender",
      "Notificações",
      "Início",
      "Pedidos",
      "Produtos",
      "Clientes",
      "Ajustes",
    ]);
    expect(lateral?.querySelector('[aria-current="page"]')?.textContent).toBe(
      "Ajustes",
    );
    for (const botao of botoes.slice(0, 2)) act(() => botao.click());
    expect(navegar.mock.calls).toEqual([
      ["admin-pdv"],
      ["admin-notifications"],
    ]);
  });

  it("marca apenas Notificações na lateral quando a caixa de avisos está aberta", async () => {
    await montar("admin-notifications");
    const atuais = hospedeiro.querySelectorAll(
      'aside nav [aria-current="page"]',
    );
    expect([...atuais].map((botao) => botao.textContent?.trim())).toEqual([
      "Notificações",
    ]);
  });

  it("mostra os detalhes da conexão no rodapé e devolve o foco ao fechar", async () => {
    await montar("admin-settings");
    const rodape = hospedeiro.querySelector("aside footer");
    const conexao = rodape?.querySelector<HTMLButtonElement>(
      "button[aria-expanded][aria-controls]",
    );
    if (!conexao)
      throw new Error("Conexão não está no rodapé da barra lateral");
    expect(conexao.textContent).toContain("Online");

    act(() => conexao.click());
    expect(conexao.getAttribute("aria-expanded")).toBe("true");
    const detalhes = document.getElementById(
      conexao.getAttribute("aria-controls") ?? "",
    );
    expect(rodape?.contains(detalhes)).toBe(true);
    expect(detalhes?.textContent).toContain("A loja está conectada.");
    const fechar = detalhes?.querySelector<HTMLButtonElement>(
      '[aria-label="Fechar detalhes da conexão"]',
    );
    act(() => fechar?.click());
    expect(conexao.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(conexao);
  });

  it("o rodapé da lateral abre o Perfil, mesmo em uma tela com retorno próprio", async () => {
    const navegar = vi.fn();
    const voltar = vi.fn();
    await montar("admin-product-form", navegar, voltar);

    const perfil = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("aside footer button"),
    ].find((botao) => botao.textContent?.trim() === "Voltar ao perfil");
    if (!perfil)
      throw new Error("O rodapé da lateral não tem Voltar ao perfil");
    act(() => perfil.click());
    expect(navegar.mock.calls).toEqual([["profile"]]);
    expect(voltar).not.toHaveBeenCalled();
  });

  it.each([
    "admin-orders",
    "admin-products",
    "admin-customers",
    "admin-settings",
    "admin-pdv",
  ] as const)(
    "em %s, Voltar no desktop leva ao Início sem mudar o Perfil no celular",
    async (view) => {
      const navegar = vi.fn();
      await montar(view, navegar);

      const botoes = [
        ...hospedeiro.querySelectorAll<HTMLButtonElement>("header button"),
      ];
      const voltar = botoes.find(
        (botao) => botao.textContent?.trim() === "Voltar",
      );
      const perfil = botoes.find(
        (botao) => botao.textContent?.trim() === "Perfil",
      );
      if (!voltar || !perfil)
        throw new Error("Voltar e Perfil devem ser separados");
      act(() => voltar.click());
      act(() => perfil.click());
      expect(navegar.mock.calls).toEqual([["admin-dashboard"], ["profile"]]);
    },
  );

  it("mostra a logo cadastrada na lateral e usa as iniciais se a imagem falhar", async () => {
    configDaLoja = {
      storeName: "Loja Exemplo",
      logoUrl: "/loja/logo-vitrine.svg",
    };
    try {
      await montar("admin-dashboard");

      const lateral = hospedeiro.querySelector("aside");
      const imagem = lateral?.querySelector("img");
      expect(imagem?.getAttribute("src")).toBe("/loja/logo-vitrine.svg");
      expect(imagem?.getAttribute("alt")).toBe("");
      act(() => imagem?.dispatchEvent(new Event("error")));
      expect(lateral?.querySelector("img")).toBeNull();
      expect(lateral?.textContent).toContain("LE");
      expect(lateral?.textContent).toContain("Loja Exemplo");
    } finally {
      configDaLoja = {};
    }
  });

  it("nas telas internas Voltar continua respeitando o retorno do painel", async () => {
    const voltar = vi.fn();
    const navegar = vi.fn();
    await montar("admin-product-form", navegar, voltar);

    const botoes = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("header button"),
    ].filter((botao) => botao.textContent?.trim() === "Voltar");
    expect(botoes).toHaveLength(2);
    for (const botao of botoes) act(() => botao.click());
    expect(voltar).toHaveBeenCalledTimes(2);
    expect(navegar).not.toHaveBeenCalled();
  });

  it("o subcabeçalho de banners diz 'Banners'", async () => {
    await montar("admin-banners");

    expect(subcabecalho()).toBe("Banners");
    expect(hospedeiro.textContent).not.toContain("Gerenciador de Banners");
  });

  it("o subcabeçalho de vitrines diz 'Vitrines'", async () => {
    await montar("admin-carousels");

    expect(subcabecalho()).toBe("Vitrines");
    expect(hospedeiro.textContent).not.toContain("Carrosséis");
  });
});
