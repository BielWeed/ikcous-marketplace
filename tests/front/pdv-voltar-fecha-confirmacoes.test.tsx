// @vitest-environment jsdom
//
// Achado 3: Voltar do celular com "Anular venda", "Nova venda" ou "Limpar a
// tela da venda?" aberto saía da tela Vender (destruindo recibo, motivo e
// recuperação de divergência) ou fechava o FechamentoDaVenda por baixo da
// confirmação. O "App" simulado registra `popstate` em captura ANTES da tela
// (mesma ordem do navegador real em App.tsx): pergunta primeiro às folhas
// `antesDaGuarda`, depois ao `backOverride` e só então navega.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock, invokeMock, registrarImplRef, anularImplRef } = vi.hoisted(
  () => ({
    rpcMock: vi.fn(),
    invokeMock: vi.fn(),
    registrarImplRef: {
      atual: null as
        | ((params: unknown) => Promise<{ data: unknown; error: unknown }>)
        | null,
    },
    anularImplRef: {
      atual: null as
        | ((params: unknown) => Promise<{ data: unknown; error: unknown }>)
        | null,
    },
  }),
);

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    from: vi.fn(),
    functions: { invoke: invokeMock },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: () => null,
}));

import {
  type EstadoDaVenda,
  type ItemDoCupom,
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { consumirVoltarDaFolhaAntesDaGuarda } from "@/hooks/useVoltarFechaAFolha";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const CHAVE_DO_RASCUNHO = "admin_pdv_venda_draft:lojista-1";
const ORDER_ID = "11111111-1111-1111-1111-111111111111";

const CAMISETA: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

const MEIA: ItemDoCupom = {
  chave: "produto-2::",
  productId: "produto-2",
  variantId: null,
  nome: "Meia Branca",
  variacao: null,
  preco: 15,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function digitarMotivo(texto: string): void {
  const campo = document.querySelector("textarea") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(campo, texto);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("PDV — Voltar do celular fecha só as confirmações abertas", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let desvioDoApp: (() => void) | null;
  let navegacoesDoApp: string[];
  let ouvinteDoApp: ((e: PopStateEvent) => void) | null;

  const tela = () =>
    `${globalThis.history.state?.view}|${globalThis.location.pathname}`;

  const onSetBackOverride = vi.fn((fn: unknown) => {
    desvioDoApp =
      typeof fn === "function"
        ? (fn as () => (() => void) | null)()
        : (fn as (() => void) | null);
  });

  beforeEach(() => {
    localStorage.clear();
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
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string, params: unknown) => {
      if (nome === "registrar_venda_presencial") {
        return registrarImplRef.atual!(params);
      }
      if (nome === "anular_venda_presencial") {
        return anularImplRef.atual!(params);
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: false,
        order: {
          id: ORDER_ID,
          created_at: "2026-12-10T12:00:00.000Z",
          total: 39.9,
          subtotal: 39.9,
          discount: 0,
          payment_method: "cash",
          user_id: null,
          customer_name: "Venda no balcão",
          customer_data: { whatsapp: null, canal: "presencial" },
          status: "delivered",
        },
        items: [
          {
            product_id: "produto-1",
            variant_id: null,
            quantity: 1,
            price: 39.9,
            product_name: "Camiseta Lisa",
          },
        ],
      },
      error: null,
    });
    anularImplRef.atual = async () => ({
      data: { order_id: ORDER_ID, ja_anulada: false },
      error: null,
    });

    desvioDoApp = null;
    navegacoesDoApp = [];
    onSetBackOverride.mockClear();

    globalThis.history.replaceState(
      { view: "admin-orders" },
      "",
      "/admin-orders",
    );
    globalThis.history.pushState({ view: "admin-pdv" }, "", "/admin-pdv");
    let mostrada = tela();
    ouvinteDoApp = (e: PopStateEvent) => {
      if (consumirVoltarDaFolhaAntesDaGuarda(e)) return;
      if (desvioDoApp) {
        desvioDoApp();
        return;
      }
      const alvo = tela();
      if (alvo === mostrada) return;
      mostrada = alvo;
      navegacoesDoApp.push(alvo);
    };
    // Captura ANTES da tela: reproduz a ordem do navegador real no jsdom.
    globalThis.addEventListener("popstate", ouvinteDoApp, true);

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    if (ouvinteDoApp) {
      globalThis.removeEventListener("popstate", ouvinteDoApp, true);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function montar(extra: Partial<EstadoDaVenda> = {}): Promise<void> {
    localStorage.setItem(
      CHAVE_DO_RASCUNHO,
      serializarRascunho({
        ...estadoInicialDaVenda(() => "chave-voltar-confirmacoes"),
        etapa: "cupom",
        itens: [CAMISETA],
        pagamento: "cash",
        ...extra,
      }),
    );
    await act(async () => {
      raiz.render(
        <AdminPdvView
          onNavigate={vi.fn()}
          active
          onSetBackOverride={onSetBackOverride}
        />,
      );
      await esperar(20);
    });
  }

  async function clicar(texto: string): Promise<void> {
    const alvo = botao(hospedeiro, texto);
    expect(alvo, `botão "${texto}" ausente`).toBeDefined();
    await act(async () => {
      alvo!.click();
      await esperar(40);
    });
  }

  async function apertarVoltar(): Promise<void> {
    await act(async () => {
      globalThis.history.back();
      await esperar(60);
    });
    await act(async () => {
      await esperar(60);
    });
  }

  it("no Recibo, Voltar fecha só o formulário 'Anular venda' e mantém o recibo na tela", async () => {
    await montar({ etapa: "fechamento" });
    await clicar("Registrar venda");
    await act(async () => {
      await esperar(80);
    });
    expect(hospedeiro.textContent).toContain("Compra na loja");

    await clicar("Anular venda");
    await act(async () => {
      digitarMotivo("cliente desistiu");
    });
    expect(
      hospedeiro.querySelector('[aria-label="Anular venda"]'),
    ).not.toBeNull();

    await apertarVoltar();

    expect(hospedeiro.querySelector('[aria-label="Anular venda"]')).toBeNull();
    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(botao(hospedeiro, "Anular venda")).toBeDefined();
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-pdv");
  });

  it("com 'Anulando…' em andamento, Voltar mantém o formulário aberto e não sai do PDV", async () => {
    let resolverAnulacao!: (v: { data: unknown; error: unknown }) => void;
    anularImplRef.atual = () =>
      new Promise((resolve) => {
        resolverAnulacao = resolve;
      });
    await montar({ etapa: "fechamento" });
    await clicar("Registrar venda");
    await act(async () => {
      await esperar(80);
    });

    await clicar("Anular venda");
    await act(async () => {
      digitarMotivo("engano no caixa");
    });
    await clicar("Confirmar anulação");
    expect(hospedeiro.textContent).toContain("Anulando");

    await apertarVoltar();
    await apertarVoltar();

    expect(hospedeiro.textContent).toContain("Anulando");
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-pdv");

    await act(async () => {
      resolverAnulacao({
        data: { order_id: ORDER_ID, ja_anulada: false },
        error: null,
      });
      await esperar(60);
    });
    expect(hospedeiro.textContent).toContain("Venda anulada");
  });

  it("no Recibo divergente, Voltar e Esc fecham só a confirmação 'Nova venda' e preservam os itens da tela", async () => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: true,
        order: {
          id: ORDER_ID,
          created_at: "2026-12-10T12:00:00.000Z",
          total: 39.9,
          subtotal: 39.9,
          discount: 0,
          payment_method: "cash",
          user_id: null,
          customer_name: "Venda no balcão",
          customer_data: { whatsapp: null, canal: "presencial" },
          status: "delivered",
        },
        items: [
          {
            product_id: "produto-1",
            variant_id: null,
            quantity: 1,
            price: 39.9,
            product_name: "Camiseta Lisa",
          },
        ],
      },
      error: null,
    });
    await montar({ etapa: "fechamento", itens: [CAMISETA, MEIA] });
    await clicar("Registrar venda");
    await act(async () => {
      await esperar(80);
    });
    expect(hospedeiro.textContent).toContain("Manter a venda");

    // 1) Voltar do celular fecha só "Nova venda".
    await clicar("Nova venda");
    expect(
      hospedeiro.querySelector('[aria-label="Nova venda"]'),
    ).not.toBeNull();
    await apertarVoltar();
    expect(hospedeiro.querySelector('[aria-label="Nova venda"]')).toBeNull();
    expect(hospedeiro.textContent).toContain("Manter a venda");
    expect(navegacoesDoApp).toEqual([]);

    // 2) Esc também fecha só "Nova venda".
    await clicar("Nova venda");
    const painel = hospedeiro.querySelector('[aria-label="Nova venda"]')!;
    await act(async () => {
      painel
        .querySelector("button")!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
      await esperar(60);
    });
    expect(hospedeiro.querySelector('[aria-label="Nova venda"]')).toBeNull();
    expect(hospedeiro.textContent).toContain("Manter a venda");
    expect(navegacoesDoApp).toEqual([]);

    // 3) "Sim, nova venda" não deixa entrada sobrando no histórico.
    await clicar("Nova venda");
    await clicar("Sim, nova venda");
    await act(async () => {
      await esperar(80);
    });
    expect(globalThis.history.state?.folhaDePolitica).toBeUndefined();
  });

  it("no Cupom, Voltar com 'Limpar a tela da venda?' aberto fecha só a confirmação e mantém o cupom", async () => {
    await montar({ etapa: "cupom" });
    await clicar("Limpar a tela da venda");
    expect(hospedeiro.textContent).toContain("Limpar a tela da venda?");

    await apertarVoltar();

    expect(hospedeiro.textContent).not.toContain("Limpar a tela da venda?");
    expect(hospedeiro.textContent).toContain("Camiseta Lisa");
    expect(navegacoesDoApp).toEqual([]);
    expect(globalThis.location.pathname).toBe("/admin-pdv");
  });

  it("no Fechamento, Voltar com 'Limpar a tela da venda?' aberto fecha primeiro a pergunta e mantém o Fechamento aberto", async () => {
    await montar({ etapa: "fechamento" });
    expect(hospedeiro.textContent).toContain("Fechar venda");

    await clicar("Limpar a tela da venda");
    expect(hospedeiro.textContent).toContain("Limpar a tela da venda?");

    // 1º Voltar fecha APENAS a caixa "Limpar a tela da venda?".
    await apertarVoltar();
    expect(hospedeiro.textContent).not.toContain("Limpar a tela da venda?");
    expect(
      hospedeiro.querySelector('[aria-label="Cobrança da venda"]'),
    ).not.toBeNull();
    expect(navegacoesDoApp).toEqual([]);

    // 2º Voltar fecha o Fechamento de volta para o cupom.
    await apertarVoltar();
    expect(
      hospedeiro.querySelector('[aria-label="Cobrança da venda"]'),
    ).toBeNull();
    expect(botao(hospedeiro, "Fechar venda")).toBeDefined();
    expect(navegacoesDoApp).toEqual([]);
  });
});
