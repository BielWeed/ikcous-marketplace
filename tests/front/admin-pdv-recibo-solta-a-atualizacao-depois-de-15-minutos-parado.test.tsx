// @vitest-environment jsdom
//
// Recibo do balcão na tela: a marca de operação sensível ("recibo-do-pdv")
// protege a lojista enquanto ela envia ou imprime o recibo, mas NÃO pode
// segurar a atualização do app para sempre num tablet parado no caixa.
//
// Regra (decisão do sócio, 12/12/2026): a proteção vale por 15 minutos sem
// nenhum toque/interação no app (contado pela HORA do último toque, para não
// depender de cronômetro que o navegador pode congelar em segundo plano).
// Passados 15 min sem toque, solta sozinha e toques depois disso não a
// re-armam enquanto o mesmo recibo estiver na tela. "Nova venda", sair da
// tela e um recibo novo seguem soltando e voltando a proteger.
//
// Molde: tests/front/admin-pdv-recibo-na-tela-segura-a-atualizacao.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock, invokeMock, fromMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  invokeMock: vi.fn(),
  fromMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    from: fromMock,
    functions: { invoke: invokeMock },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

// Sem câmera: botão "bipar" para registrar uma segunda venda na mesma tela.
vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: ({
    aberto,
    aoLer,
  }: {
    readonly aberto: boolean;
    readonly aoLer: (leitura: {
      readonly codigo: string;
      readonly formato: string;
    }) => void;
  }) =>
    aberto ? (
      <button
        type="button"
        onClick={() => aoLer({ codigo: "78912345", formato: "ean_13" })}
      >
        bipar
      </button>
    ) : null,
}));

import {
  chaveDoItemDoCupom,
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { decidirMomentoSeguro } from "@/lib/atualizacao/momento-seguro";
import {
  haOperacaoSensivel,
  motivosDeOperacaoSensivel,
} from "@/lib/atualizacao/operacao-sensivel";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const MINUTO_MS = 60_000;

const ITEM = {
  chave: chaveDoItemDoCupom("produto-1", null),
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta",
  variacao: null,
  preco: 40,
  quantidade: 1,
  estoque: 10,
  imagem: "",
};

const PRODUTO_BIPADO = {
  encontrado: true,
  origem: "produto" as const,
  codigo: "78912345",
  produto: {
    id: "produto-1",
    nome: "Camiseta",
    ativo: true,
    preco_venda: 40,
    estoque: 10,
    imagem: null,
    codigo_barras: "78912345",
    tem_variantes: false,
  },
  variante: null,
  preco: 40,
  estoque: 10,
  variacoes: [],
};

const GRAVADO = {
  id: "item-1",
  product_id: "produto-1",
  variant_id: null,
  quantity: 1,
  price: 40,
  product_name: "Camiseta",
};

function respostaDaVenda(sequencia: number) {
  const sufixo = String(sequencia).padStart(12, "0");
  return {
    ja_existia: false,
    order: {
      id: `99999999-9999-9999-9999-${sufixo}`,
      created_at: "2026-12-12T12:00:00.000Z",
      total: 40,
      subtotal: 40,
      discount: 0,
      payment_method: "cash" as const,
      user_id: null,
      customer_name: "Venda no balcão",
      customer_data: null,
    },
    items: [GRAVADO],
  };
}

function localizarBotaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function momentoEmSegundoPlano() {
  return decidirMomentoSeguro({
    view: "admin-pdv",
    adminDirty: false,
    pedidoPendenteDoCheckout: false,
    documentoOculto: true,
    trocouDeTela: false,
  });
}

describe("AdminPdvView — o recibo solta a atualização depois de 15 minutos parado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let sequenciaDaVenda: number;
  let visibilidade: "visible" | "hidden";

  function definirVisibilidade(proxima: "visible" | "hidden"): void {
    visibilidade = proxima;
    document.dispatchEvent(new Event("visibilitychange"));
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    visibilidade = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibilidade,
    );
    vi.spyOn(document, "hidden", "get").mockImplementation(
      () => visibilidade === "hidden",
    );

    localStorage.clear();
    sequenciaDaVenda = 0;
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: PRODUTO_BIPADO, error: null };
      }
      if (nome === "fin_caixa_atual") {
        return { data: null, error: null };
      }
      if (nome === "fin_caixa_historico") {
        return { data: [], error: null };
      }
      if (nome === "registrar_venda_presencial") {
        sequenciaDaVenda += 1;
        return { data: respostaDaVenda(sequenciaDaVenda), error: null };
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    fromMock.mockReset();
    fromMock.mockImplementation((tabela: string) => {
      if (tabela === "marketplace_orders") {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: { status: "delivered" },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        select: () => ({
          in: () => ({
            eq: () => ({
              is: async () => ({ data: [], error: null }),
            }),
          }),
        }),
      };
    });

    localStorage.setItem(
      "admin_pdv_venda_draft:lojista-1",
      serializarRascunho({
        ...estadoInicialDaVenda(() => "chave-da-venda-teste"),
        etapa: "fechamento",
        itens: [ITEM],
        pagamento: "cash",
      }),
    );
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
    vi.useRealTimers();
    vi.restoreAllMocks();
    expect(haOperacaoSensivel()).toBe(false);
  });

  async function clicarNoBotao(texto: string): Promise<void> {
    const botao = localizarBotaoPorTexto(hospedeiro, texto);
    expect(botao, `botão "${texto}" deveria existir`).toBeDefined();
    await act(async () => {
      botao!.click();
    });
    await avancar();
  }

  async function montarERegistrar(): Promise<void> {
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    await clicarNoBotao("Registrar venda");
  }

  async function registrarNovaVendaNoCaixa(): Promise<void> {
    await clicarNoBotao("bipar");
    await clicarNoBotao("Fechar venda");
    await clicarNoBotao("Dinheiro");
    await clicarNoBotao("Registrar venda");
  }

  const reciboNaTela = () =>
    document.querySelector("[data-tema-fixo]") !== null;

  it("(1) recibo na tela, 14 min sem toque: continua marcado e segura a atualização", async () => {
    await montarERegistrar();
    expect(reciboNaTela()).toBe(true);

    await avancar(14 * MINUTO_MS);

    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(true);
    expect(motivosDeOperacaoSensivel()).toContain("recibo-do-pdv");
    const decisao = momentoEmSegundoPlano();
    expect(decisao.instalarAgora).toBe(false);
    expect(decisao.livre).toBe(false);
    expect(decisao.bloqueio).toBe("operacao-sensivel");
  });

  it("(2) recibo na tela, 15 min sem toque: solta e a atualização não é mais vetada", async () => {
    await montarERegistrar();
    expect(haOperacaoSensivel()).toBe(true);

    await avancar(15 * MINUTO_MS);

    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(false);
    expect(motivosDeOperacaoSensivel()).not.toContain("recibo-do-pdv");
    const decisao = momentoEmSegundoPlano();
    expect(decisao.instalarAgora).toBe(true);
    expect(decisao.livre).toBe(true);
    expect(decisao.bloqueio).toBeNull();
  });

  it("(3) toque aos 10 min reinicia a contagem (20 min marcada; 25 min solta)", async () => {
    await montarERegistrar();

    await avancar(10 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(true);

    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });

    await avancar(10 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(true);
    expect(motivosDeOperacaoSensivel()).toContain("recibo-do-pdv");
    expect(momentoEmSegundoPlano().instalarAgora).toBe(false);

    await avancar(5 * MINUTO_MS);
    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(false);
    expect(motivosDeOperacaoSensivel()).not.toContain("recibo-do-pdv");
    expect(momentoEmSegundoPlano().instalarAgora).toBe(true);
  });

  it.each([
    "pointerdown",
    "keydown",
    "touchstart",
    "click",
    "scroll",
    "wheel",
  ] as const)(
    "(3b) interação '%s' em qualquer parte do app aos 10 min reinicia o prazo de 15 min",
    async (evento) => {
      await montarERegistrar();
      await avancar(10 * MINUTO_MS);

      const alvoExterno = document.createElement("div");
      document.body.appendChild(alvoExterno);
      try {
        act(() => {
          // `scroll` não borbulha na DOM real: disparar com `bubbles: false`
          // num elemento fora do recibo prova a escuta em fase de captura.
          alvoExterno.dispatchEvent(
            new Event(evento, { bubbles: evento !== "scroll" }),
          );
        });
      } finally {
        alvoExterno.remove();
      }

      await avancar(10 * MINUTO_MS);
      expect(haOperacaoSensivel()).toBe(true);

      await avancar(5 * MINUTO_MS);
      expect(haOperacaoSensivel()).toBe(false);
    },
  );

  it("(4) depois de solta, nenhum toque re-arma a proteção enquanto é o mesmo recibo", async () => {
    await montarERegistrar();
    await avancar(15 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(false);

    act(() => {
      for (const tipo of [
        "pointerdown",
        "keydown",
        "touchstart",
        "click",
        "scroll",
        "wheel",
      ]) {
        hospedeiro.dispatchEvent(new Event(tipo, { bubbles: true }));
        document.body.dispatchEvent(new Event(tipo, { bubbles: true }));
      }
    });

    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(false);
    expect(motivosDeOperacaoSensivel()).not.toContain("recibo-do-pdv");
    expect(momentoEmSegundoPlano().instalarAgora).toBe(true);
  });

  it("(4b) timer congelado por 20 min: toque tardio solta pela hora sem re-armar", async () => {
    await montarERegistrar();
    expect(haOperacaoSensivel()).toBe(true);

    vi.setSystemTime(Date.now() + 20 * MINUTO_MS);
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });

    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(false);
    expect(motivosDeOperacaoSensivel()).not.toContain("recibo-do-pdv");
  });

  it("(5) 'Nova venda' solta como hoje e um recibo NOVO volta a proteger por 15 min", async () => {
    await montarERegistrar();
    await avancar(15 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(false);

    await clicarNoBotao("Nova venda");
    expect(reciboNaTela()).toBe(false);
    expect(haOperacaoSensivel()).toBe(false);

    await registrarNovaVendaNoCaixa();
    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(true);
    expect(motivosDeOperacaoSensivel()).toContain("recibo-do-pdv");

    await avancar(14 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(true);

    await avancar(MINUTO_MS);
    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(false);
  });

  it("(5b) 'Nova venda' antes dos 15 min e sair da tela continuam soltando na hora", async () => {
    await montarERegistrar();
    await avancar(2 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(true);

    await clicarNoBotao("Nova venda");
    expect(reciboNaTela()).toBe(false);
    expect(haOperacaoSensivel()).toBe(false);

    await registrarNovaVendaNoCaixa();
    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(true);

    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);

    expect(haOperacaoSensivel()).toBe(false);
  });

  it("(6) aba oculta por 30 min e volta a visível: solta pela hora", async () => {
    await montarERegistrar();
    expect(haOperacaoSensivel()).toBe(true);

    // Ocultar o app NÃO solta (a lojista pode ter ido ao WhatsApp enviar o recibo).
    act(() => {
      definirVisibilidade("hidden");
    });
    expect(haOperacaoSensivel()).toBe(true);
    expect(momentoEmSegundoPlano().instalarAgora).toBe(false);

    // Relógio avança 30 min sem rodar cronômetros (página congelada em segundo plano).
    vi.setSystemTime(Date.now() + 30 * MINUTO_MS);
    act(() => {
      definirVisibilidade("visible");
    });

    expect(reciboNaTela()).toBe(true);
    expect(haOperacaoSensivel()).toBe(false);
    expect(motivosDeOperacaoSensivel()).not.toContain("recibo-do-pdv");
    expect(momentoEmSegundoPlano().instalarAgora).toBe(true);
  });

  it("(6b) aba oculta 10 min congelada: recalcula ao voltar e solta aos 15 min", async () => {
    await montarERegistrar();

    act(() => {
      definirVisibilidade("hidden");
    });
    vi.setSystemTime(Date.now() + 10 * MINUTO_MS);
    act(() => {
      definirVisibilidade("visible");
    });
    expect(haOperacaoSensivel()).toBe(true);

    await avancar(4 * MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(true);

    await avancar(MINUTO_MS);
    expect(haOperacaoSensivel()).toBe(false);
  });
});
