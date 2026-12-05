// @vitest-environment jsdom
//
// Lote T38-Front-A (T38-03 — DINHEIRO): desconto e motivo do desconto no PDV
// não podem perder edição quando a lojista toca em "Registrar venda" em < 200ms
// sem disparar `blur` (comportamento do iOS WebKit), nem no mesmo tick antes de
// o timer do input bufferizado rodar, nem sobrescrever um campo pelo outro
// quando os dois flushes acontecem no mesmo ciclo.
import { act, useReducer } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock, invokeMock, fromMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  invokeMock: vi.fn(),
  fromMock: vi.fn(),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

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
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

import { FechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";
import {
  type EstadoDaVenda,
  type ItemDoCupom,
  estadoInicialDaVenda,
  reducerDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

// 2 × R$ 39,90 = R$ 79,80.
const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 2,
  estoque: 10,
  imagem: "",
};

function botao(raizDom: ParentNode, texto: string): HTMLButtonElement {
  const achado = [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  );
  if (!achado) throw new Error(`Botão "${texto}" não encontrado`);
  return achado as HTMLButtonElement;
}

function propsReactDoBotao(b: HTMLButtonElement): {
  disabled?: boolean;
  onClick?: () => Promise<void>;
} {
  const props = Object.entries(b).find(([chave]) =>
    chave.startsWith("__reactProps$"),
  )?.[1] as { disabled?: boolean; onClick?: () => Promise<void> } | undefined;
  if (!props?.onClick) throw new Error("Botão sem onClick do React");
  return props;
}

function digitarSemBlur(id: string, valor: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  if (!el) throw new Error(`Campo #${id} não encontrado`);
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function Hospedeiro({
  inicial,
  aoRegistrarVenda,
  aoAtualizarEstado,
}: {
  readonly inicial: EstadoDaVenda;
  readonly aoRegistrarVenda: (estadoNoClique: EstadoDaVenda) => Promise<void>;
  readonly aoAtualizarEstado?: (estado: EstadoDaVenda) => void;
}) {
  const [estado, despachar] = useReducer(reducerDaVenda, inicial);
  aoAtualizarEstado?.(estado);
  return (
    <FechamentoDaVenda
      estado={estado}
      despachar={despachar}
      aoRegistrarVenda={() => aoRegistrarVenda(estado)}
      limparCupom={vi.fn()}
    />
  );
}

describe("T38-03 — FechamentoDaVenda: desconto sem blur (iOS), trava de rascunho e closures", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    rpcMock.mockReset();
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    fromMock.mockReset();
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
  });

  it("iOS sem blur em < 200ms: digitar desconto com motivo já preenchido e clicar em 50ms envia o desconto novo na RPC, nunca o valor cheio", async () => {
    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "registrar_venda_presencial") {
        return {
          data: {
            ja_existia: false,
            order: {
              id: "abcdef12-3456-7890-abcd-ef1234567890",
              created_at: "2026-12-03T12:00:00.000Z",
              total: 74.8,
              subtotal: 79.8,
              discount: 5,
              payment_method: "cash",
              user_id: null,
              customer_name: "Venda no balcão",
              customer_data: {},
            },
            items: [
              {
                product_id: "produto-1",
                variant_id: null,
                quantity: 2,
                price: 39.9,
                product_name: "Camiseta Lisa",
              },
            ],
          },
          error: null,
        };
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    localStorage.setItem(
      "admin_pdv_venda_draft:lojista-1",
      serializarRascunho({
        ...estadoInicialDaVenda(() => "chave-ios-desconto"),
        etapa: "fechamento",
        itens: [ITEM],
        pagamento: "cash",
        desconto: 0,
        motivoDoDesconto: "Cliente fidelidade",
      }),
    );

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar(10);

    // Digita R$ 5,00 sem disparar blur e toca em Registrar venda após apenas 50ms (< 200ms).
    await act(async () => {
      digitarSemBlur("desconto-da-venda", "500");
    });
    await avancar(50);

    const btnRegistrar = botao(hospedeiro, "Registrar venda");
    expect(btnRegistrar.disabled).toBe(false);
    await act(async () => {
      btnRegistrar.click();
    });
    await avancar(10);

    const chamadas = rpcMock.mock.calls.filter(
      ([nome]) => nome === "registrar_venda_presencial",
    );
    expect(chamadas).toHaveLength(1);
    const args = chamadas[0][1] as Record<string, unknown>;
    expect(args.p_desconto).toBe(5);
    expect(args.p_total_esperado).toBe(74.8);
    expect(args.p_observacao).toBe("Cliente fidelidade");
  });

  it("sem motivo preenchido: digitar desconto e tentar registrar em 50ms sem blur bloqueia pedindo o motivo (nunca envia valor cheio)", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    const inicial: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-sem-motivo"),
      etapa: "fechamento",
      itens: [ITEM],
      pagamento: "cash",
    };

    await act(async () => {
      raiz.render(
        <Hospedeiro inicial={inicial} aoRegistrarVenda={aoRegistrarVenda} />,
      );
    });

    await act(async () => {
      digitarSemBlur("desconto-da-venda", "500");
    });
    await avancar(50);

    const btnRegistrar = botao(hospedeiro, "Registrar venda");
    expect(btnRegistrar.disabled).toBe(true);
    expect(hospedeiro.textContent).toContain("Informe o motivo do desconto.");
    await act(async () => {
      btnRegistrar.click();
    });
    expect(aoRegistrarVenda).not.toHaveBeenCalled();
  });

  it("no MESMO tick (0ms, antes do setTimeout(0)): rascunho bufferizado trava o botão e a guarda síncrona impede envio com valor velho", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    const inicial: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-mesmo-tick"),
      etapa: "fechamento",
      itens: [ITEM],
      pagamento: "cash",
      desconto: 0,
      motivoDoDesconto: "Fidelidade",
    };

    await act(async () => {
      raiz.render(
        <Hospedeiro inicial={inicial} aoRegistrarVenda={aoRegistrarVenda} />,
      );
    });

    const btnRegistrar = botao(hospedeiro, "Registrar venda");
    expect(btnRegistrar.disabled).toBe(false);

    // Digita sem avançar timer nenhum e tenta clicar no mesmo tick (inclusive via onClick direto).
    await act(async () => {
      digitarSemBlur("desconto-da-venda", "500");
      await propsReactDoBotao(btnRegistrar).onClick?.();
    });

    expect(aoRegistrarVenda).not.toHaveBeenCalled();
    expect(botao(hospedeiro, "Registrar venda").disabled).toBe(true);

    // Depois que o timer de 0ms entrega o desconto, o botão destrava e envia com desconto 5.
    await avancar(0);
    expect(botao(hospedeiro, "Registrar venda").disabled).toBe(false);
    await act(async () => {
      botao(hospedeiro, "Registrar venda").click();
    });
    expect(aoRegistrarVenda).toHaveBeenCalledTimes(1);
    expect(aoRegistrarVenda.mock.calls[0][0].desconto).toBe(5);
  });

  it("desconto + motivo editados no mesmo ciclo (antes do re-render) não sobrescrevem um ao outro em nenhuma ordem", async () => {
    let estadoAtual: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-mesmo-ciclo"),
      etapa: "fechamento",
      itens: [ITEM],
      pagamento: "cash",
      desconto: 5,
      motivoDoDesconto: "Fidelidade",
    };

    await act(async () => {
      raiz.render(
        <Hospedeiro
          inicial={estadoAtual}
          aoRegistrarVenda={vi.fn().mockResolvedValue(undefined)}
          aoAtualizarEstado={(e) => {
            estadoAtual = e;
          }}
        />,
      );
    });

    // Ordem 1: desconto e motivo alterados no mesmo tick (dois timers disparam juntos).
    await act(async () => {
      digitarSemBlur("desconto-da-venda", "1000"); // R$ 10,00
      digitarSemBlur("motivo-do-desconto", "Mostruário");
    });
    await avancar(0);

    expect(estadoAtual.desconto).toBe(10);
    expect(estadoAtual.motivoDoDesconto).toBe("Mostruário");

    // Ordem 2 (inversa): motivo primeiro, desconto depois no mesmo tick.
    await act(async () => {
      digitarSemBlur("motivo-do-desconto", "Vitrine");
      digitarSemBlur("desconto-da-venda", "1500"); // R$ 15,00
    });
    await avancar(0);

    expect(estadoAtual.desconto).toBe(15);
    expect(estadoAtual.motivoDoDesconto).toBe("Vitrine");
  });

  it("controle: digitar no campo de troco (dinheiro recebido) não bloqueia o botão Registrar no mesmo tick", async () => {
    const aoRegistrarVenda = vi.fn().mockResolvedValue(undefined);
    const inicial: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-troco-livre"),
      etapa: "fechamento",
      itens: [ITEM],
      pagamento: "cash",
    };

    await act(async () => {
      raiz.render(
        <Hospedeiro inicial={inicial} aoRegistrarVenda={aoRegistrarVenda} />,
      );
    });

    await act(async () => {
      digitarSemBlur("dinheiro-recebido", "10000");
    });

    // Mesmo antes de avançar o timer do campo de troco, Registrar venda continua livre.
    expect(botao(hospedeiro, "Registrar venda").disabled).toBe(false);
  });
});
