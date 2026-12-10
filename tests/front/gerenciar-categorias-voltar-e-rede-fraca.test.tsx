// @vitest-environment jsdom
//
// Regressão do achado 4 (Gerenciar categorias no celular da lojista):
//  - Caso A: Voltar do celular com renomeação pendente NÃO sai da aba Produtos
//    nem descarta o nome digitado — pergunta antes dentro da folha, informa
//    `onSetDirty(true)` à tela-mãe e ignora Escape sintético do AdminLayout.
//  - Caso B: Com requisição em voo (`ocupado !== null`) em rede fraca, X, Esc
//    e Voltar do celular não fecham a folha; e se a folha desmontar antes da
//    falha chegar, `toast.error` ainda avisa a lojista (espelhando `toast.success`).
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const {
  rpcMock,
  loadProducts,
  renameCategory,
  deleteCategory,
  setCategoryActive,
  updateCategory,
  toastSuccess,
  toastError,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  loadProducts: vi.fn(),
  renameCategory: vi.fn(),
  deleteCategory: vi.fn(),
  setCategoryActive: vi.fn(),
  updateCategory: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

const PRODUTO_EXEMPLO = {
  id: "prod-1",
  name: "Produto Exemplo",
  category: "Joias",
  images: ["https://proj.supabase.co/storage/v1/object/public/products/p1.jpg"],
  isActive: true,
  stock: 5,
  price: 100,
  costPrice: 40,
};

const CATEGORIA_JOIAS = {
  id: "c-joias",
  nome: "Joias",
  slug: "joias",
  ativo: true,
  produtos: 1,
  produtos_excluidos: 0,
  banners: 0,
  regra_devolucao: 0,
};

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcMock } }));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    products: [PRODUTO_EXEMPLO],
    loading: false,
    deleteProduct: vi.fn(),
    toggleProductStatus: vi.fn(),
    addProduct: vi.fn(),
    loadProducts,
  }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    stats: { inventory: { totalCost: 200, totalValue: 500 } },
    fetchExecutiveSummary: vi.fn().mockResolvedValue(null),
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [
      { id: "c-joias", name: "Joias", slug: "joias", isActive: true },
    ],
    addCategory: vi.fn(),
    renameCategory,
    deleteCategory,
    setCategoryActive,
    updateCategory,
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));
vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError, loading: vi.fn() },
}));

import { GerenciarCategorias } from "@/components/admin/categorias/GerenciarCategorias";
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { esquecerOCatalogoCarregado } from "@/lib/catalogo-de-icones";
import { marcarEscapeSintetico } from "@/lib/escape-sintetico";
import { erroDeConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import { AdminProductsView } from "@/views/admin/AdminProductsView";

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const esperar = (ms = 40) => new Promise<void>((r) => setTimeout(r, ms));

function botao(nome: string, escopo: ParentNode = document): HTMLButtonElement {
  const achado = [...escopo.querySelectorAll("button")].find(
    (b) =>
      b.getAttribute("aria-label") === nome || b.textContent?.trim() === nome,
  );
  if (!achado) throw new Error(`Botão "${nome}" não está na tela.`);
  return achado;
}

function campoDoNome(): HTMLInputElement {
  const campo = document.querySelector<HTMLInputElement>(
    "#nome-da-categoria-c-joias",
  );
  if (!campo) throw new Error("Campo do nome não está na tela.");
  return campo;
}

function digitar(texto: string) {
  const campo = campoDoNome();
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set?.call(campo, texto);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

async function esperarAte(condicao: () => boolean, limiteMs = 5000) {
  const fim = Date.now() + limiteMs;
  while (Date.now() < fim && !condicao()) {
    await act(async () => {
      await esperar(25);
    });
  }
  expect(condicao()).toBe(true);
}

describe("Gerenciar categorias — Voltar do celular com edição pendente e rede fraca", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let navegacoesDoApp: string[];
  let bloqueiosDeDirtyDoApp: number;
  let appDirty: boolean;
  const ouvintes: Array<(e: PopStateEvent) => void> = [];

  const telaAtual = () =>
    `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

  beforeEach(() => {
    vi.clearAllMocks();
    esquecerOCatalogoCarregado();
    rpcMock
      .mockReset()
      .mockImplementation((nome: string) =>
        nome === "categorias_com_uso"
          ? Promise.resolve({ data: [CATEGORIA_JOIAS], error: null })
          : Promise.resolve({ data: [], error: null }),
      );
    loadProducts
      .mockReset()
      .mockResolvedValue({ products: [PRODUTO_EXEMPLO], total: 1 });
    renameCategory.mockReset();
    deleteCategory.mockReset();
    setCategoryActive.mockReset();
    updateCategory.mockReset();

    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );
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
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });

    globalThis.history.replaceState(
      { view: "admin-orders" },
      "",
      "/admin-orders",
    );
    globalThis.history.pushState(
      { view: "admin-products" },
      "",
      "/admin-products",
    );
    navegacoesDoApp = [];
    bloqueiosDeDirtyDoApp = 0;
    appDirty = false;
    let mostrada = telaAtual();
    // Simula a ordem do App.tsx: primeiro `consumirVoltarDaFolhaAntesDaGuarda`,
    // depois a guarda de alterações não salvas, depois troca de tela.
    const ouvinteDoApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      if (appDirty) {
        bloqueiosDeDirtyDoApp += 1;
        return;
      }
      const alvo = telaAtual();
      if (alvo === mostrada) return;
      mostrada = alvo;
      navegacoesDoApp.push(alvo);
    };
    ouvintes.push(ouvinteDoApp);
    globalThis.addEventListener("popstate", ouvinteDoApp);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    for (const o of ouvintes.splice(0)) {
      globalThis.removeEventListener("popstate", o);
    }
    vi.unstubAllGlobals();
  });

  async function apertarVoltar() {
    await act(async () => {
      globalThis.history.back();
      await esperar(80);
    });
  }

  it("Caso A (AdminProductsView): Voltar do celular com renomeação pendente pergunta dentro da folha sem sair de Produtos nem perder o texto", async () => {
    const onSetDirty = vi.fn((sujo: boolean) => {
      appDirty = sujo;
    });
    await act(async () => {
      raiz.render(
        <AdminProductsView
          active={true}
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
        />,
      );
    });

    // Abre Filtros -> Gerenciar categorias.
    await act(async () => {
      botao("Filtros", hospedeiro).click();
    });
    await act(async () => {
      botao("Gerenciar categorias").click();
    });
    await esperarAte(() =>
      [...document.querySelectorAll("button")].some(
        (b) => b.getAttribute("aria-label") === "Renomear Joias",
      ),
    );

    // Começa a renomear e digita um novo nome.
    await act(async () => {
      botao("Renomear Joias").click();
    });
    await act(async () => {
      digitar("Anéis");
    });

    expect(onSetDirty).toHaveBeenLastCalledWith(true);
    expect(appDirty).toBe(true);

    // 1º Voltar do celular: abre a pergunta de descarte dentro da folha, sem sair de Produtos.
    await apertarVoltar();
    expect(navegacoesDoApp).toEqual([]);
    expect(bloqueiosDeDirtyDoApp).toBe(0);
    expect(globalThis.location.pathname).toBe("/admin-products");
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Descartar o que você escreveu?");
    expect(campoDoNome().value).toBe("Anéis");

    // 2º Voltar do celular com a pergunta aberta = "Continuar editando".
    await apertarVoltar();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(campoDoNome().value).toBe("Anéis");
    expect(navegacoesDoApp).toEqual([]);

    // 3º Voltar pergunta de novo (a entrada foi re-empurrada).
    await apertarVoltar();
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Descartar o que você escreveu?");

    // Confirmar "Descartar" fecha a folha, limpa o dirty e mantém em Produtos.
    await act(async () => {
      botao("Descartar").click();
      await esperar(120);
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(appDirty).toBe(false);
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-products");

    // Próximo Voltar sai normalmente para Pedidos (nenhuma entrada fantasma sobrou).
    await apertarVoltar();
    expect(navegacoesDoApp).toEqual(["admin-orders|/admin-orders"]);
  });

  it("Escape sintético do AdminLayout não fecha a folha nem descarta a renomeação pendente", async () => {
    const onFechar = vi.fn();
    await act(async () => {
      raiz.render(<GerenciarCategorias aberta onFechar={onFechar} />);
      await esperar(20);
    });
    await act(async () => {
      botao("Renomear Joias").click();
    });
    await act(async () => {
      digitar("Anéis");
    });

    const escapeSintetico = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    });
    marcarEscapeSintetico(escapeSintetico);

    await act(async () => {
      document.dispatchEvent(escapeSintetico);
      await esperar(20);
    });

    expect(onFechar).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(campoDoNome().value).toBe("Anéis");
  });

  it("Caso B (rede fraca): enquanto gravação está em voo, X, Esc e Voltar não fecham a folha e erro dispara toast.error", async () => {
    let rejeitar!: (erro: Error) => void;
    renameCategory.mockImplementationOnce(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );
    const onFechar = vi.fn();
    await act(async () => {
      raiz.render(<GerenciarCategorias aberta onFechar={onFechar} />);
      await esperar(20);
    });
    await act(async () => {
      botao("Renomear Joias").click();
    });
    await act(async () => {
      digitar("Anéis");
    });
    await act(async () => {
      botao("Salvar nome").click();
    });

    // Enquanto em voo: X desabilitado; clique no X, Esc real e Voltar do celular não fecham.
    const botaoFechar = botao("Fechar");
    expect(botaoFechar.disabled).toBe(true);
    await act(async () => {
      botaoFechar.click();
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await apertarVoltar();

    expect(onFechar).not.toHaveBeenCalled();
    expect(navegacoesDoApp).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    // Quando a rede fraca falha/estoura prazo: mostra alerta na linha, dispara toast.error e libera o X.
    const frase =
      "Sem resposta da rede. Não sabemos se o nome foi trocado. Confira na lista antes de tentar de novo.";
    await act(async () => {
      rejeitar(erroDeConsultaSemResposta(frase));
      await esperar(20);
    });

    expect(toastError).toHaveBeenCalledWith(frase);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(frase);
    expect(botao("Fechar").disabled).toBe(false);
  });

  it("Caso B (unmount durante rede fraca): se a folha desmontar em voo e a gravação falhar, toast.error ainda notifica", async () => {
    let rejeitar!: (erro: Error) => void;
    setCategoryActive.mockImplementationOnce(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );
    await act(async () => {
      raiz.render(<GerenciarCategorias aberta onFechar={vi.fn()} />);
      await esperar(20);
    });
    await act(async () => {
      botao("Esconder Joias da vitrine").click();
    });

    // Simula fechamento/troca forçada de tela enquanto a requisição ainda está em voo.
    act(() => raiz.unmount());

    const frase =
      "Sem resposta da rede. Não sabemos se a vitrine mudou. Confira na lista antes de tentar de novo.";
    await act(async () => {
      rejeitar(erroDeConsultaSemResposta(frase));
      await esperar(20);
    });

    expect(toastError).toHaveBeenCalledWith(frase);
  });
});
