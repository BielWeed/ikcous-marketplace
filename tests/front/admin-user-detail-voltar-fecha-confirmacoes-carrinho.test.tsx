// @vitest-environment jsdom
//
// Regressão (Lote 360 #5c) em AdminUserDetailView:
// Os diálogos "Remover Item?" (`cartItemToRemove`) e "Limpar Carrinho?"
// (`idsParaLimpar`) não tinham entrada de histórico: o Voltar físico saía
// da ficha inteira do cliente. Agora fecham só o diálogo (e, com operação
// em andamento, seguram o diálogo e repõem a entrada).
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADMIN_UUID = "36000005-0004-4000-8000-000000000004";
const CLIENTE_UUID = "36000005-0005-4000-8000-000000000005";
const PRODUTO_UUID = "36000005-0006-4000-8000-000000000006";
const LINHA_UUID = "36000005-0007-4000-8000-000000000007";

type Resultado = { data: unknown; error: { message: string } | null };

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  apagar: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: ADMIN_UUID } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/utils/haptic", () => ({
  haptic: { light: vi.fn(), medium: vi.fn(), success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: (tabela: string) => {
      if (tabela === "cart_items") {
        return {
          delete: () => {
            const consulta = Object.assign(mocks.apagar(), {
              select: () => consulta,
              eq: () => consulta,
              is: () => consulta,
              in: () => consulta,
            });
            return consulta;
          },
        };
      }
      if (tabela === "vw_produtos_admin") {
        return {
          select: () => ({
            in: () =>
              Promise.resolve({
                data: [
                  {
                    id: PRODUTO_UUID,
                    nome: "Produto de Prova",
                    preco_venda: 50,
                    estoque: 5,
                    ativo: true,
                    imagens: [],
                    product_variants: [],
                  },
                ],
                error: null,
              }),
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

const esperar = (ms = 60) => new Promise<void>((r) => setTimeout(r, ms));
const confirmacao = () =>
  document.querySelector<HTMLElement>('[role="alertdialog"]');

function adiar() {
  let resolver!: (resultado: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

function criarFicha(userId: string): Resultado {
  return {
    data: {
      profile: {
        id: userId,
        full_name: "Cliente Fixture",
        role: "customer",
        created_at: "2026-02-07T00:00:00Z",
        email: "cliente@fixture.invalid",
        whatsapp: "11988887777",
      },
      orders: [],
      cart_items: [
        {
          id: LINHA_UUID,
          product_id: PRODUTO_UUID,
          quantity: 1,
          variant_id: null,
        },
      ],
      addresses: [],
    },
    error: null,
  };
}

describe("AdminUserDetailView — Voltar físico fecha só Remover Item? e Limpar Carrinho?", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let guardaDoApp: ReturnType<typeof vi.fn<() => void>>;
  let ouvirApp: (evento: PopStateEvent) => void;

  beforeEach(async () => {
    vi.clearAllMocks();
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

    mocks.rpc.mockImplementation((_nome: string, args: { p_user_id: string }) =>
      Promise.resolve(criarFicha(args.p_user_id)),
    );
    mocks.apagar.mockResolvedValue({ data: [{ id: LINHA_UUID }], error: null });

    globalThis.history.replaceState(
      { view: "admin-customers" },
      "",
      "/admin-customers",
    );
    globalThis.history.pushState(
      { view: "admin-user-detail", id: CLIENTE_UUID },
      "",
      `/admin-user-detail?id=${CLIENTE_UUID}`,
    );

    guardaDoApp = vi.fn<() => void>();
    ouvirApp = (evento: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(evento)) return;
      guardaDoApp();
    };
    globalThis.addEventListener("popstate", ouvirApp);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);

    const { AdminUserDetailView } = await import(
      "@/views/admin/AdminUserDetailView"
    );
    await act(async () => {
      raiz.render(
        <AdminUserDetailView
          userId={CLIENTE_UUID}
          onBack={vi.fn()}
          onNavigate={vi.fn()}
        />,
      );
      await esperar(40);
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    globalThis.removeEventListener("popstate", ouvirApp);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function abrirAbaCarrinho() {
    const aba = [...hospedeiro.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Carrinho"),
    );
    expect(aba).toBeDefined();
    await act(async () => {
      aba!.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
      await esperar(20);
    });
  }

  async function abrirRemoverItem() {
    const lixeira = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Remover do Carrinho"]',
    );
    expect(lixeira).not.toBeNull();
    await act(async () => {
      lixeira!.click();
      await esperar(20);
    });
  }

  async function abrirLimparCarrinho() {
    const gatilho = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.trim() === "Limpar Carrinho");
    expect(gatilho).toBeDefined();
    await act(async () => {
      gatilho!.click();
      await esperar(20);
    });
  }

  function botaoNoDialogo(texto: string) {
    const botao = [
      ...confirmacao()!.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.trim() === texto);
    expect(botao, `botão "${texto}" no diálogo não encontrado`).toBeDefined();
    return botao!;
  }

  it("Remover Item?: Voltar fecha só o aviso sem apagar, e Cancelar devolve a entrada", async () => {
    await abrirAbaCarrinho();
    await abrirRemoverItem();

    expect(confirmacao()?.textContent).toContain("Remover Item?");
    expect(globalThis.history.state).toMatchObject({
      view: "admin-user-detail",
      folhaDePolitica: true,
    });

    await act(async () => {
      globalThis.history.back();
      await esperar(70);
    });

    expect(confirmacao()).toBeNull();
    expect(mocks.apagar).not.toHaveBeenCalled();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/admin-user-detail");

    // Reabrir e cancelar devolve a entrada; próximo Voltar volta à lista de clientes.
    await abrirRemoverItem();
    await act(async () => {
      botaoNoDialogo("Cancelar").click();
      await esperar(70);
    });

    expect(confirmacao()).toBeNull();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();

    await act(async () => {
      globalThis.history.back();
      await esperar(70);
    });
    expect(guardaDoApp).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/admin-customers");
  });

  it("Limpar Carrinho?: Voltar fecha só o aviso sem apagar e próximo Voltar sai da ficha", async () => {
    await abrirAbaCarrinho();
    await abrirLimparCarrinho();

    expect(confirmacao()?.textContent).toContain("Limpar Carrinho?");
    expect(globalThis.history.state).toMatchObject({
      view: "admin-user-detail",
      folhaDePolitica: true,
    });

    await act(async () => {
      globalThis.history.back();
      await esperar(70);
    });

    expect(confirmacao()).toBeNull();
    expect(mocks.apagar).not.toHaveBeenCalled();
    expect(guardaDoApp).not.toHaveBeenCalled();
    expect(globalThis.location.pathname).toBe("/admin-user-detail");

    await act(async () => {
      globalThis.history.back();
      await esperar(70);
    });
    expect(guardaDoApp).toHaveBeenCalledTimes(1);
    expect(globalThis.location.pathname).toBe("/admin-customers");
  });

  it("com remoção em andamento, Voltar mantém o diálogo aberto e repõe a entrada", async () => {
    const exclusao = adiar();
    mocks.apagar.mockReturnValue(exclusao.promessa);

    await abrirAbaCarrinho();
    await abrirRemoverItem();

    await act(async () => {
      botaoNoDialogo("Remover Item").click();
      await esperar(20);
    });
    expect(mocks.apagar).toHaveBeenCalledTimes(1);
    expect(confirmacao()?.textContent).toContain("Removendo…");

    try {
      await act(async () => {
        globalThis.history.back();
        await esperar(70);
      });

      // Recusou fechar em voo: diálogo continua aberto, entrada reposta, não saiu.
      expect(confirmacao()?.textContent).toContain("Remover Item?");
      expect(globalThis.history.state?.folhaDePolitica).toBe(true);
      expect(guardaDoApp).not.toHaveBeenCalled();
      expect(globalThis.location.pathname).toBe("/admin-user-detail");
    } finally {
      await act(async () => {
        exclusao.resolver({ data: [{ id: LINHA_UUID }], error: null });
        await esperar(70);
      });
    }

    expect(confirmacao()).toBeNull();
  });
});
