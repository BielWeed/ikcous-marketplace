// @vitest-environment jsdom
//
// LOTE-799 (01/12/2026), item 1 — a ficha da cliente não relia ao voltar ao
// app: a lojista abria a ficha, deixava aberta, a cliente pagava em outro
// lugar e, horas depois, a ficha ainda dizia "Aguardando pgto." (selo, resumo
// e total velhos). A ficha passa a reler com o MESMO gatilho do CRM
// (`useRevalidarAoVoltar`, uma leitura silenciosa a cada 30 s). O que protege:
//  - voltar depois de 30 s relê e troca o selo, sem esqueleto no meio;
//  - voltar antes de 30 s não relê; ficha que falhou ao carregar também não;
//  - com a janela de remover item aberta, ou a remoção ainda em voo, não relê
//    (a releitura trocaria a rodada e a resposta da remoção seria descartada);
//  - a resposta atrasada de uma releitura não grava por cima da ficha nova.
import type { AdminUserDetailView as TipoTelaFicha } from "@/views/admin/AdminUserDetailView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

type Resultado = { data: unknown; error: { message: string } | null };

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), apagar: vi.fn() }));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "admin-1" } }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({
        in: () =>
          Promise.resolve({
            data: [
              {
                id: "produto-1",
                nome: "Camiseta de prova",
                preco_venda: 10,
                estoque: 5,
                ativo: true,
                imagens: [],
                product_variants: [],
              },
            ],
            error: null,
          }),
        eq: () => ({
          order: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
      delete: () => {
        const consulta = Object.assign(mocks.apagar(), {
          select: () => consulta,
          eq: () => consulta,
          is: () => consulta,
          in: () => consulta,
        });
        return consulta;
      },
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperar(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function adiar() {
  let resolver!: (resultado: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const PEDIDO = "aaaa1111-0000-0000-0000-00000000a001";
const CLIENTE_A = "00000000-0000-4000-8000-00000000000a";
const CLIENTE_B = "00000000-0000-4000-8000-00000000000b";

function ficha(id: string, pagamento: string, comCarrinho = false): Resultado {
  const rotulo = id === CLIENTE_A ? "A" : id === CLIENTE_B ? "B" : id;
  return {
    data: {
      profile: {
        id,
        full_name: `Cliente ${rotulo}`,
        role: "customer",
        created_at: "2026-02-07T00:00:00Z",
        email: "prova@exemplo.com",
        whatsapp: "34999999999",
      },
      orders: [
        {
          id: PEDIDO,
          status: "pending",
          total: 80,
          payment_status: pagamento,
          created_at: "2026-08-18T00:00:00Z",
          items: [],
        },
      ],
      cart_items: comCarrinho
        ? [{ id: "linha-1", product_id: "produto-1", quantity: 1 }]
        : [],
      addresses: [],
    },
    error: null,
  };
}

describe("AdminUserDetailView — a ficha relê ao voltar ao app", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let TelaFicha: typeof TipoTelaFicha;

  beforeAll(async () => {
    ({ AdminUserDetailView: TelaFicha } = await import(
      "@/views/admin/AdminUserDetailView"
    ));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // Só o relógio de parede é falso: a trava de 30 s lê `Date.now()`, e os
    // `setTimeout` das esperas e dos prazos seguem reais.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function abrirFicha(userId = CLIENTE_A) {
    await act(async () => {
      raiz.render(
        <TelaFicha userId={userId} onBack={vi.fn()} onNavigate={vi.fn()} />,
      );
    });
    await act(async () => {
      await esperar(50);
    });
  }

  function passar(ms: number) {
    vi.setSystemTime(Date.now() + ms);
  }

  async function voltarAoApp() {
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar(50);
    });
  }

  const textoDa = (el: Element | null) =>
    (el?.textContent ?? "").replace(/\s+/g, " ");

  function linhaDoPedido(): HTMLElement {
    const botao = hospedeiro.querySelector<HTMLElement>(
      '[aria-label^="Abrir o pedido"][aria-label$="A001"]',
    );
    const linha = botao?.closest<HTMLElement>('[role="row"], tr');
    if (!linha) throw new Error("Linha do pedido A001 não achada");
    return linha;
  }

  it("voltar depois de 30 s relê: o selo velho de 'Aguardando' vira 'Pago'", async () => {
    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "aguardando"));
    await abrirFicha();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(textoDa(linhaDoPedido())).toMatch(/Aguardando pgto\./);

    // A cliente pagou em outro lugar enquanto a ficha ficou aberta.
    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "pago"));
    passar(30_000);
    await voltarAoApp();

    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    const linha = textoDa(linhaDoPedido());
    expect(linha).not.toMatch(/Aguardando/);
    expect(linha).toMatch(/Pago/);
  });

  it("voltar antes de 30 s não relê", async () => {
    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "aguardando"));
    await abrirFicha();

    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "pago"));
    passar(29_999);
    await voltarAoApp();

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(textoDa(linhaDoPedido())).toMatch(/Aguardando pgto\./);
  });

  async function clicarNaLixeira() {
    const aba = [...hospedeiro.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes("Carrinho"),
    );
    if (!aba) throw new Error("Aba Carrinho não encontrada.");
    await act(async () => {
      aba.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
    });
    const lixeira = hospedeiro.querySelector<HTMLButtonElement>(
      'button[title="Remover do Carrinho"]',
    );
    if (!lixeira) throw new Error("Lixeira do item não encontrada.");
    await act(async () => {
      lixeira.click();
    });
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  }

  it("ficha que falhou ao carregar não relê ao voltar: fica o 'Tentar novamente'", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "caiu" } });
    await abrirFicha();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);

    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "pago"));
    passar(30_000);
    await voltarAoApp();

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("com a janela de remover item aberta, voltar não relê", async () => {
    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "aguardando", true));
    await abrirFicha();
    await clicarNaLixeira();

    passar(30_000);
    await voltarAoApp();

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("com a remoção do item ainda em voo, voltar não relê nem perde o aviso", async () => {
    const { toast } = await import("sonner");
    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "aguardando", true));
    await abrirFicha();
    await clicarNaLixeira();

    const remocao = adiar();
    mocks.apagar.mockReturnValue(remocao.promessa);
    const confirmar = [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Remover Item",
    );
    if (!confirmar) throw new Error("Confirmação de remoção não encontrada.");
    await act(async () => {
      confirmar.click();
    });
    // O diálogo permanece aberto e travado enquanto a remoção segue em voo.
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    const acaoEmVoo = [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[role="alertdialog"] button',
      ),
    ].find((b) => b.textContent?.trim() === "Removendo…");
    expect(acaoEmVoo?.disabled).toBe(true);

    passar(30_000);
    await voltarAoApp();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);

    await act(async () => {
      remocao.resolver({ data: [{ id: "linha-1" }], error: null });
      await esperar(50);
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Item removido com sucesso!");
    // A única releitura é a da própria remoção.
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("a resposta atrasada de uma releitura não grava por cima da ficha nova", async () => {
    mocks.rpc.mockResolvedValue(ficha(CLIENTE_A, "aguardando"));
    await abrirFicha(CLIENTE_A);

    // A releitura de A fica pendurada na rede...
    const releituraDeA = adiar();
    mocks.rpc.mockImplementation((_nome, { p_user_id }) =>
      p_user_id === CLIENTE_A
        ? releituraDeA.promessa
        : Promise.resolve(ficha(CLIENTE_B, "aguardando")),
    );
    passar(30_000);
    await voltarAoApp();
    expect(mocks.rpc).toHaveBeenCalledTimes(2);

    // ...a lojista abre a ficha de B, que chega primeiro...
    await abrirFicha(CLIENTE_B);
    expect(textoDa(hospedeiro)).toContain("Cliente B");

    // ...e a resposta velha de A, quando chega, é descartada.
    await act(async () => {
      releituraDeA.resolver(ficha(CLIENTE_A, "pago"));
      await esperar(50);
    });
    expect(textoDa(hospedeiro)).toContain("Cliente B");
    expect(textoDa(hospedeiro)).not.toContain("Cliente A");
  });
});
