// @vitest-environment jsdom
//
// Lote 3 do Trem 14 — `AdminUserDetailView`:
//  1. "Remover Item?" segue o mesmo contrato seguro de "Limpar Carrinho?":
//     permanece aberto durante a operação, desabilita Cancelar/Ação ("Removendo…"),
//     lixeiras e "Limpar Carrinho", e bloqueia fechamento por Escape/onOpenChange.
//  2. Operações de carrinho isoladas por token (`operacaoCarrinhoRef`) + reset
//     de travas na troca de cliente: o `finally` tardio do cliente A nunca
//     derruba a trava nem fecha o diálogo do cliente B.
//  3. `vw_produtos_admin` recebe `productIds` deduplicados.
//  4. `carregarVoz(true)` em `useRevalidarAoVoltar` atualiza sem piscar
//     esqueleto nem apagar a voz atual, preserva conteúdo em erro silencioso e
//     mantém "Tentar novamente" não silencioso.
//  5. Linhas do carrinho usam `key={item.id}` (preserva a linha correta ao
//     remover o primeiro item).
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

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  produtos: vi.fn(),
  voz: vi.fn(),
  apagar: vi.fn(),
}));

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
            in: (_campo: string, ids: string[]) => mocks.produtos(ids),
          }),
        };
      }
      return {
        select: () => ({
          eq: (_campo: string, userId: string) => ({
            order: () => mocks.voz(tabela, userId),
          }),
        }),
      };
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

function adiar() {
  let resolver!: (resultado: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const CLIENTE_A = "00000000-0000-4000-8000-00000000000a";
const CLIENTE_B = "00000000-0000-4000-8000-00000000000b";

function fichaComItens(
  userId: string,
  itens: Array<{
    id: string;
    product_id: string;
    quantity: number;
    variant_id?: string | null;
  }> = [
    {
      id: `linha-${userId}-1`,
      product_id: "prod-1",
      quantity: 1,
      variant_id: null,
    },
  ],
): Resultado {
  return {
    data: {
      profile: {
        id: userId,
        full_name: `Cliente ${userId}`,
        role: "customer",
        created_at: "2026-02-07T00:00:00Z",
        email: `${userId}@fixture.invalid`,
        whatsapp: "11988887777",
      },
      orders: [],
      cart_items: itens,
      addresses: [],
    },
    error: null,
  };
}

function listaProdutos(ids: string[]): Resultado {
  return {
    data: ids.map((id) => ({
      id,
      nome: `Produto ${id}`,
      preco_venda: 25,
      estoque: 5,
      ativo: true,
      imagens: [],
      product_variants: [
        { id: "var-a", name: "Cor", value: "Azul", price: 25, stock: 3 },
        { id: "var-b", name: "Cor", value: "Verde", price: 25, stock: 3 },
      ],
    })),
    error: null,
  };
}

describe("AdminUserDetailView — contrato de remoção, token entre clientes, voz silenciosa e chaves", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let TelaFicha: typeof TipoTelaFicha;

  beforeAll(async () => {
    ({ AdminUserDetailView: TelaFicha } = await import(
      "@/views/admin/AdminUserDetailView"
    ));
  }, 60_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockReset();
    mocks.produtos.mockReset();
    mocks.voz.mockReset();
    mocks.apagar.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.rpc.mockImplementation((_nome: string, args: { p_user_id: string }) =>
      Promise.resolve(fichaComItens(args.p_user_id)),
    );
    mocks.produtos.mockImplementation((ids: string[]) =>
      Promise.resolve(listaProdutos(ids)),
    );
    mocks.voz.mockResolvedValue({ data: [], error: null });
    mocks.apagar.mockResolvedValue({ data: [{ id: "ok" }], error: null });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const esperar = (ms = 20) => new Promise<void>((r) => setTimeout(r, ms));

  async function abrirFicha(userId = CLIENTE_A) {
    await act(async () => {
      raiz.render(
        <TelaFicha userId={userId} onBack={vi.fn()} onNavigate={vi.fn()} />,
      );
    });
    await act(async () => {
      await esperar();
    });
  }

  async function abrirAba(nome: string) {
    const aba = [...hospedeiro.querySelectorAll('[role="tab"]')].find((b) =>
      b.textContent?.includes(nome),
    );
    if (!aba) throw new Error(`Aba ${nome} não encontrada`);
    await act(async () => {
      aba.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
    });
    await act(async () => {
      await esperar(10);
    });
  }

  function botaoLimparNaPagina(): HTMLButtonElement {
    const btn = [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.trim() === "Limpar Carrinho");
    if (!btn) throw new Error("Botão Limpar Carrinho ausente");
    return btn;
  }

  function lixeiras(): HTMLButtonElement[] {
    return [
      ...hospedeiro.querySelectorAll<HTMLButtonElement>(
        'button[title="Remover do Carrinho"]',
      ),
    ];
  }

  function botoesNoDialogo(): HTMLButtonElement[] {
    return [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[role="alertdialog"] button',
      ),
    ];
  }

  it("Remover Item? permanece aberto e trava Cancelar, Ação, lixeiras e Limpar Carrinho até o fim da remoção", async () => {
    const exclusao = adiar();
    mocks.apagar.mockReturnValueOnce(exclusao.promessa);

    await abrirFicha(CLIENTE_A);
    await abrirAba("Carrinho");

    await act(async () => {
      lixeiras()[0]?.click();
    });
    const confirmar = botoesNoDialogo().find(
      (b) => b.textContent?.trim() === "Remover Item",
    );
    expect(confirmar).toBeDefined();

    await act(async () => {
      confirmar?.click();
    });

    // Diálogo continua aberto, botões desabilitados e Escape não fecha em voo.
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    const acaoEmVoo = botoesNoDialogo().find(
      (b) => b.textContent?.trim() === "Removendo…",
    );
    const cancelarEmVoo = botoesNoDialogo().find(
      (b) => b.textContent?.trim() === "Cancelar",
    );
    expect(acaoEmVoo?.disabled).toBe(true);
    expect(cancelarEmVoo?.disabled).toBe(true);
    expect(botaoLimparNaPagina().disabled).toBe(true);
    expect(lixeiras().every((b) => b.disabled)).toBe(true);

    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

    // Conclui remoção -> diálogo fecha e botões liberam.
    await act(async () => {
      exclusao.resolver({ data: [{ id: "linha-A-1" }], error: null });
      await esperar();
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(botaoLimparNaPagina().disabled).toBe(false);
    expect(lixeiras().every((b) => !b.disabled)).toBe(true);
  });

  it.each(["remoção", "limpeza"] as const)(
    "finally tardio da %s do cliente A não solta trava nem fecha diálogo aberto no cliente B",
    async (operacao) => {
      const operacaoA = adiar();
      const operacaoB = adiar();
      mocks.apagar
        .mockReturnValueOnce(operacaoA.promessa)
        .mockReturnValueOnce(operacaoB.promessa);

      await abrirFicha(CLIENTE_A);
      await abrirAba("Carrinho");

      if (operacao === "remoção") {
        await act(async () => lixeiras()[0]?.click());
        await act(async () => {
          botoesNoDialogo()
            .find((b) => b.textContent?.trim() === "Remover Item")
            ?.click();
        });
      } else {
        await act(async () => botaoLimparNaPagina().click());
        await act(async () => {
          botoesNoDialogo()
            .find((b) => b.textContent?.trim() === "Limpar Carrinho")
            ?.click();
        });
      }
      expect(mocks.apagar).toHaveBeenCalledTimes(1);

      // Troca para o cliente B com a operação de A ainda pendente.
      await abrirFicha(CLIENTE_B);
      await abrirAba("Carrinho");

      // Em B as travas precisam nascer soltas mesmo com A ainda em voo.
      expect(botaoLimparNaPagina().disabled).toBe(false);
      expect(lixeiras()[0]?.disabled).toBe(false);

      // Inicia a mesma operação em B (diálogo aberto e trava ativa em B).
      if (operacao === "remoção") {
        await act(async () => lixeiras()[0]?.click());
        await act(async () => {
          botoesNoDialogo()
            .find((b) => b.textContent?.trim() === "Remover Item")
            ?.click();
        });
      } else {
        await act(async () => botaoLimparNaPagina().click());
        await act(async () => {
          botoesNoDialogo()
            .find((b) => b.textContent?.trim() === "Limpar Carrinho")
            ?.click();
        });
      }
      expect(mocks.apagar).toHaveBeenCalledTimes(2);
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

      // Operação tardia de A termina agora: NÃO pode fechar o diálogo de B nem
      // soltar a trava de B.
      await act(async () => {
        operacaoA.resolver({ data: [{ id: "linha-A-1" }], error: null });
        await esperar();
      });
      expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(botaoLimparNaPagina().disabled).toBe(true);
      expect(lixeiras()[0]?.disabled).toBe(true);

      // Ao concluir B, aí sim o diálogo de B fecha e libera.
      await act(async () => {
        operacaoB.resolver({ data: [{ id: "linha-B-1" }], error: null });
        await esperar();
      });
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(botaoLimparNaPagina().disabled).toBe(false);
    },
  );

  it("deduplica productIds enviados para vw_produtos_admin quando há múltiplas variações do mesmo produto", async () => {
    mocks.rpc.mockResolvedValue(
      fichaComItens(CLIENTE_A, [
        { id: "l1", product_id: "prod-1", quantity: 1, variant_id: "var-a" },
        { id: "l2", product_id: "prod-1", quantity: 2, variant_id: "var-b" },
        { id: "l3", product_id: "prod-2", quantity: 1, variant_id: null },
      ]),
    );

    await abrirFicha(CLIENTE_A);

    expect(mocks.produtos).toHaveBeenCalledTimes(1);
    expect(mocks.produtos).toHaveBeenCalledWith(["prod-1", "prod-2"]);
  });

  it("usa key={item.id} nas linhas do carrinho, preservando o nó DOM do 2º item quando o 1º é removido", async () => {
    mocks.rpc.mockResolvedValueOnce(
      fichaComItens(CLIENTE_A, [
        { id: "l1", product_id: "prod-1", quantity: 1, variant_id: null },
        { id: "l2", product_id: "prod-2", quantity: 1, variant_id: null },
      ]),
    );

    await abrirFicha(CLIENTE_A);
    await abrirAba("Carrinho");

    const linhasAntes = [
      ...hospedeiro.querySelectorAll<HTMLTableRowElement>("tbody tr"),
    ];
    // 2 itens + linha de Total estimado
    expect(linhasAntes).toHaveLength(3);
    linhasAntes[1].dataset.identidadeLinha = "item-l2";

    // Remove o 1º item e devolve apenas o 2º item na releitura.
    mocks.rpc.mockResolvedValueOnce(
      fichaComItens(CLIENTE_A, [
        { id: "l2", product_id: "prod-2", quantity: 1, variant_id: null },
      ]),
    );
    await act(async () => lixeiras()[0]?.click());
    await act(async () => {
      botoesNoDialogo()
        .find((b) => b.textContent?.trim() === "Remover Item")
        ?.click();
      await esperar();
    });

    const linhasDepois = [
      ...hospedeiro.querySelectorAll<HTMLTableRowElement>("tbody tr"),
    ];
    expect(linhasDepois).toHaveLength(2);
    expect(linhasDepois[0].dataset.identidadeLinha).toBe("item-l2");
  });

  it("revalidação ao voltar chama carregarVoz(true) sem piscar skeleton, atualiza com dados novos e preserva conteúdo se falhar em silêncio", async () => {
    const avaliacao = (id: string, texto: string) => ({
      id,
      product_id: "prod-1",
      product: { nome: "Produto Teste" },
      rating: 5,
      comment: texto,
      status: "publicada",
      helpful: 0,
      merchant_reply: null,
      created_at: "2026-10-01T12:00:00Z",
    });

    mocks.voz.mockImplementation((tabela: string) =>
      Promise.resolve({
        data:
          tabela === "reviews" ? [avaliacao("r1", "Avaliação inicial")] : [],
        error: null,
      }),
    );

    await abrirFicha(CLIENTE_A);
    await abrirAba("Voz");
    expect(hospedeiro.textContent).toContain("Avaliação inicial");

    // Revalidação após 30s com a consulta da voz ainda pendente: o texto atual
    // permanece visível (não zera nem pisca skeleton).
    const releituraReviews = adiar();
    const releituraQuestions = adiar();
    mocks.voz.mockImplementation((tabela: string) =>
      tabela === "reviews"
        ? releituraReviews.promessa
        : releituraQuestions.promessa,
    );

    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar();
    });
    expect(hospedeiro.textContent).toContain("Avaliação inicial");

    await act(async () => {
      releituraReviews.resolver({
        data: [
          avaliacao("r1", "Avaliação inicial"),
          avaliacao("r2", "Avaliação nova"),
        ],
        error: null,
      });
      releituraQuestions.resolver({ data: [], error: null });
      await esperar();
    });
    expect(hospedeiro.textContent).toContain("Avaliação nova");

    // Se uma releitura silenciosa falhar, o conteúdo já carregado continua na tela.
    mocks.voz.mockResolvedValue({
      data: null,
      error: { message: "oscilação de rede" },
    });
    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar();
    });
    expect(hospedeiro.textContent).toContain("Avaliação nova");
    expect(hospedeiro.textContent).not.toContain(
      "Não conseguimos carregar o que este cliente escreveu.",
    );
  });

  it("Tentar novamente na aba Voz não é tratado como silencioso (não recebe MouseEvent como true)", async () => {
    mocks.voz.mockResolvedValueOnce({
      data: null,
      error: { message: "falha inicial" },
    });
    mocks.voz.mockResolvedValueOnce({ data: [], error: null });

    await abrirFicha(CLIENTE_A);
    await abrirAba("Voz");
    expect(hospedeiro.textContent).toContain(
      "Não conseguimos carregar o que este cliente escreveu.",
    );

    // Próxima chamada fica pendente: clicar "Tentar novamente" precisa ligar
    // o estado carregando (sumir a mensagem de erro e mostrar skeleton).
    const novaTentativa = adiar();
    mocks.voz.mockReturnValue(novaTentativa.promessa);
    const tentar = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Tentar novamente",
    );
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });
    expect(hospedeiro.textContent).not.toContain(
      "Não conseguimos carregar o que este cliente escreveu.",
    );

    await act(async () => {
      novaTentativa.resolver({ data: [], error: null });
      await esperar();
    });
    expect(hospedeiro.textContent).toContain("Nada Escrito Ainda");
  });

  it("falha da revalidação silenciosa durante retry da Voz mantém erro e Tentar novamente (nunca 'Nada Escrito Ainda')", async () => {
    mocks.voz.mockResolvedValueOnce({
      data: null,
      error: { message: "falha inicial" },
    });
    mocks.voz.mockResolvedValueOnce({ data: [], error: null });

    await abrirFicha(CLIENTE_A);
    await abrirAba("Voz");
    expect(hospedeiro.textContent).toContain(
      "Não conseguimos carregar o que este cliente escreveu.",
    );

    // Inicia retry ("Tentar novamente") que fica pendente na rede.
    const retryPendente = adiar();
    mocks.voz.mockReturnValue(retryPendente.promessa);
    const tentar = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Tentar novamente",
    );
    expect(tentar).toBeDefined();
    await act(async () => {
      tentar?.click();
    });

    // Enquanto o retry está em voo, voltar ao app dispara `carregarVoz(true)`
    // que cancela o retry e falha: como a Voz nunca carregou, o erro e o botão
    // "Tentar novamente" precisam aparecer (nunca "Nada Escrito Ainda").
    mocks.voz.mockResolvedValue({
      data: null,
      error: { message: "falha na volta" },
    });
    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar();
    });

    expect(hospedeiro.textContent).toContain(
      "Não conseguimos carregar o que este cliente escreveu.",
    );
    expect(hospedeiro.textContent).not.toContain("Nada Escrito Ainda");
    const tentarDeNovo = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Tentar novamente",
    );
    expect(tentarDeNovo).toBeDefined();
  });

  it("useRevalidarAoVoltar mantém trava emVoo ativa até fetchUserData(true) e carregarVoz(true) terminarem", async () => {
    await abrirFicha(CLIENTE_A);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.voz).toHaveBeenCalledTimes(2);

    // 1ª volta ao app: fetchUserData(true) resolve rápido, mas carregarVoz(true)
    // continua pendente. `emVoo` de useRevalidarAoVoltar precisa segurar novas
    // voltas até ambas terminarem.
    const vozReviewsPendente = adiar();
    const vozQuestionsPendente = adiar();
    mocks.voz.mockImplementation((tabela: string) =>
      tabela === "reviews"
        ? vozReviewsPendente.promessa
        : vozQuestionsPendente.promessa,
    );

    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar();
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.voz).toHaveBeenCalledTimes(4);

    // Mesmo passando mais 30 s, enquanto carregarVoz(true) segue pendente,
    // `emVoo` bloqueia uma nova revalidação concorrente.
    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar();
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.voz).toHaveBeenCalledTimes(4);

    // Quando carregarVoz(true) conclui, `emVoo` solta e a próxima volta relê.
    mocks.voz.mockResolvedValue({ data: [], error: null });
    await act(async () => {
      vozReviewsPendente.resolver({ data: [], error: null });
      vozQuestionsPendente.resolver({ data: [], error: null });
      await esperar();
    });

    vi.setSystemTime(Date.now() + 30_000);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await esperar();
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    expect(mocks.voz).toHaveBeenCalledTimes(6);
  });
});
