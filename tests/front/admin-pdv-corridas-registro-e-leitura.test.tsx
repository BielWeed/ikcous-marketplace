// @vitest-environment jsdom
//
// Risco alto (PDV — AdminPdvView):
// 1. Trava síncrona `registrandoVendaRef` no `aoRegistrarVenda` (impede 2 RPCs
//    no mesmo tick e destrava no `finally` após erro).
// 2. Resposta atrasada de `venda_registrada` após girar a chave (venda nova)
//    não sobrescreve nem limpa o cupom atual.
// 3. Erro atrasado no `catch` de `aoLerCodigo` após cancelar/limpar a venda não
//    exibe toast de erro fantasma na venda nova.
// 4. Regra crítica do cético: em retry legítimo com `ja_existia === true`,
//    `send-order-confirmation` CONTINUA sendo invocada (deduplicação é atômica
//    no banco via `reivindicar_email_de_confirmacao`).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

import type { PropsDoFechamentoDaVenda } from "@/components/admin/pdv/FechamentoDaVenda";

const {
  rpcMock,
  invokeMock,
  toastErro,
  toastSucesso,
  codigoBipadoRef,
  capturaFechamentoRef,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  invokeMock: vi.fn(),
  toastErro: vi.fn(),
  toastSucesso: vi.fn(),
  codigoBipadoRef: { atual: "" },
  capturaFechamentoRef: {
    atual: null as PropsDoFechamentoDaVenda | null,
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    functions: { invoke: invokeMock },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));

vi.mock("sonner", () => ({
  toast: { error: toastErro, success: toastSucesso },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: ({
    aberto,
    aoLer,
  }: {
    aberto: boolean;
    aoLer: (leitura: { codigo: string; formato: string }) => void;
  }) =>
    aberto ? (
      <button
        type="button"
        onClick={() =>
          aoLer({ codigo: codigoBipadoRef.atual, formato: "ean_13" })
        }
      >
        bipar
      </button>
    ) : null,
}));

vi.mock("@/components/admin/pdv/FechamentoDaVenda", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/components/admin/pdv/FechamentoDaVenda")
    >();
  return {
    ...real,
    FechamentoDaVenda: (props: PropsDoFechamentoDaVenda) => {
      capturaFechamentoRef.atual = props;
      return <real.FechamentoDaVenda {...props} />;
    },
  };
});

import { AdminPdvView } from "@/views/admin/AdminPdvView";

function produto(codigo: string, nome: string) {
  return {
    encontrado: true,
    origem: "produto" as const,
    codigo,
    produto: {
      id: `id-${codigo}`,
      nome,
      ativo: true,
      preco_venda: 49.9,
      estoque: 10,
      imagem: null,
      codigo_barras: codigo,
      tem_variantes: false,
    },
    variante: null,
    preco: 49.9,
    estoque: 10,
    variacoes: [],
  };
}

function respostaVenda(id: string, jaExistia: boolean) {
  return {
    data: {
      ja_existia: jaExistia,
      order: {
        id,
        created_at: "2026-12-02T12:00:00.000Z",
        total: 49.9,
        subtotal: 49.9,
        discount: 0,
        payment_method: "cash" as const,
        user_id: null,
        customer_name: "Venda no balcão",
        customer_data: null,
        status: "delivered",
      },
      items: [
        {
          product_id: "id-111",
          variant_id: null,
          quantity: 1,
          price: 49.9,
          product_name: "Camiseta Lisa",
        },
      ],
    },
    error: null,
  };
}

function botao(raizDom: ParentNode, texto: string): HTMLButtonElement {
  const achado = [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  );
  if (!achado) throw new Error(`Botão "${texto}" não encontrado`);
  return achado as HTMLButtonElement;
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("AdminPdvView — corridas síncronas, respostas fora de ordem e ja_existia", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    rpcMock.mockReset();
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    toastErro.mockReset();
    toastSucesso.mockReset();
    capturaFechamentoRef.atual = null;
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  async function clicar(texto: string): Promise<void> {
    const el = botao(hospedeiro, texto);
    await act(async () => {
      el.click();
    });
    await avancar();
  }

  async function abrirFechamentoComDinheiro(): Promise<void> {
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    codigoBipadoRef.atual = "111";
    await clicar("bipar");
    await clicar("Fechar venda");
    await clicar("Dinheiro");
  }

  it("registrandoVendaRef impede duas chamadas simultâneas à RPC no mesmo tick e destrava após erro", async () => {
    let resolverPrimeira!: (v: unknown) => void;
    let tentativas = 0;

    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: produto("111", "Camiseta Lisa"), error: null };
      }
      if (nome === "registrar_venda_presencial") {
        tentativas += 1;
        if (tentativas === 1) {
          return new Promise((resolve) => {
            resolverPrimeira = resolve;
          });
        }
        return respostaVenda("22222222-2222-2222-2222-222222222222", false);
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    await abrirFechamentoComDinheiro();
    const props = capturaFechamentoRef.atual!;
    expect(props).toBeTruthy();

    // Dispara `aoRegistrarVenda` 2x no mesmo tick direto (independente da trava de FechamentoDaVenda).
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    await act(async () => {
      p1 = props.aoRegistrarVenda();
      p2 = props.aoRegistrarVenda();
    });
    await p2;

    const chamadas = rpcMock.mock.calls.filter(
      ([nome]) => nome === "registrar_venda_presencial",
    );
    expect(chamadas).toHaveLength(1);

    // Primeira chamada falha com erro de rede: `finally` deve liberar `registrandoVendaRef`.
    await act(async () => {
      resolverPrimeira({ data: null, error: { code: "", message: "rede" } });
      await p1.catch(() => {});
    });
    await avancar();

    // Segunda tentativa após falha deve passar normalmente.
    await act(async () => {
      await capturaFechamentoRef.atual!.aoRegistrarVenda();
    });
    await avancar();

    const chamadasDepois = rpcMock.mock.calls.filter(
      ([nome]) => nome === "registrar_venda_presencial",
    );
    expect(chamadasDepois).toHaveLength(2);
    expect(hospedeiro.textContent).toContain("Compra na loja");
  });

  it("early throw por ausência de pagamento não trava registrandoVendaRef", async () => {
    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: produto("111", "Camiseta Lisa"), error: null };
      }
      if (nome === "registrar_venda_presencial") {
        return respostaVenda("33333333-3333-3333-3333-333333333333", false);
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    codigoBipadoRef.atual = "111";
    await clicar("bipar");
    await clicar("Fechar venda");

    // Sem pagamento escolhido ainda -> early throw!
    await expect(
      capturaFechamentoRef.atual!.aoRegistrarVenda(),
    ).rejects.toThrow("meio de pagamento");

    // Depois escolhe Dinheiro e registra normalmente (ref não ficou presa).
    await clicar("Dinheiro");
    await clicar("Registrar venda");

    expect(
      rpcMock.mock.calls.filter(
        ([nome]) => nome === "registrar_venda_presencial",
      ),
    ).toHaveLength(1);
    expect(hospedeiro.textContent).toContain("Compra na loja");
  });

  it("resposta atrasada de venda_registrada após limpar o cupom não sobrescreve a venda nova", async () => {
    let resolverVendaAntiga!: (v: unknown) => void;

    rpcMock.mockImplementation(async (nome: string, params: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return {
          data:
            params?.p_codigo === "222"
              ? produto("222", "Calça Nova")
              : produto("111", "Camiseta Antiga"),
          error: null,
        };
      }
      if (nome === "registrar_venda_presencial") {
        return new Promise((resolve) => {
          resolverVendaAntiga = resolve;
        });
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    await abrirFechamentoComDinheiro();
    const { aoRegistrarVenda, limparCupom } = capturaFechamentoRef.atual!;

    // Inicia envio da venda 1 (fica pendente em voo).
    let promessaVendaAntiga!: Promise<void>;
    await act(async () => {
      promessaVendaAntiga = aoRegistrarVenda();
    });

    // Enquanto a venda 1 ainda está em voo, limpa o cupom (gira a chave) e inicia venda 2.
    await act(async () => {
      limparCupom();
    });
    await avancar();
    codigoBipadoRef.atual = "222";
    await clicar("bipar");
    expect(hospedeiro.textContent).toContain("Calça Nova");

    // A resposta atrasada da venda 1 chega agora: NÃO pode abrir o recibo nem apagar a Calça Nova!
    await act(async () => {
      resolverVendaAntiga(
        respostaVenda("11111111-1111-1111-1111-111111111111", false),
      );
      await promessaVendaAntiga;
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("Calça Nova");
    expect(hospedeiro.textContent).not.toContain("Compra na loja");
    expect(hospedeiro.textContent).not.toContain("Camiseta Antiga");
  });

  it("falha atrasada de venda antiga não suja nem destrava o envio em andamento da venda nova", async () => {
    let rejeitarVendaAntiga!: (err: unknown) => void;
    let resolverVendaNova!: (v: unknown) => void;
    let chamadasRegistro = 0;

    rpcMock.mockImplementation(async (nome: string, params: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return {
          data:
            params?.p_codigo === "222"
              ? produto("222", "Calça Nova")
              : produto("111", "Camiseta Antiga"),
          error: null,
        };
      }
      if (nome === "registrar_venda_presencial") {
        chamadasRegistro += 1;
        if (chamadasRegistro === 1) {
          return new Promise((_resolve, reject) => {
            rejeitarVendaAntiga = reject;
          });
        }
        return new Promise((resolve) => {
          resolverVendaNova = resolve;
        });
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    await abrirFechamentoComDinheiro();
    const { aoRegistrarVenda: registrarAntiga, limparCupom } =
      capturaFechamentoRef.atual!;

    let promessaAntiga!: Promise<void>;
    await act(async () => {
      promessaAntiga = registrarAntiga();
    });

    // Limpa para venda nova, bipa Calça Nova e abre fechamento novo.
    await act(async () => {
      limparCupom();
    });
    await avancar();
    codigoBipadoRef.atual = "222";
    await clicar("bipar");
    await clicar("Fechar venda");
    await clicar("Dinheiro");

    const registrarNova = capturaFechamentoRef.atual!.aoRegistrarVenda;
    let promessaNova!: Promise<void>;
    await act(async () => {
      promessaNova = registrarNova();
    });

    // Venda antiga rejeita enquanto venda nova está em voo: não pode relançar
    // nem soltar `registrandoVendaRef` da venda nova.
    await act(async () => {
      rejeitarVendaAntiga(new TypeError("Failed to fetch"));
      await promessaAntiga;
    });
    await avancar();

    // Tentar disparar venda nova de novo no mesmo voo deve seguir bloqueado.
    await act(async () => {
      await registrarNova();
    });
    expect(
      rpcMock.mock.calls.filter(
        ([nome]) => nome === "registrar_venda_presencial",
      ),
    ).toHaveLength(2);

    await act(async () => {
      resolverVendaNova(
        respostaVenda("55555555-5555-5555-5555-555555555555", false),
      );
      await promessaNova;
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("Compra na loja");
  });

  it("erro atrasado em aoLerCodigo após cancelar a venda não dispara toast na venda nova e zera o indicador", async () => {
    let rejeitarLeituraAntiga!: (erro: unknown) => void;
    let chamadasCodigo = 0;

    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        chamadasCodigo += 1;
        if (chamadasCodigo === 1) {
          return { data: produto("111", "Camiseta Lisa"), error: null };
        }
        return new Promise((_resolve, reject) => {
          rejeitarLeituraAntiga = reject;
        });
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    // Bipa peça 1 para ter cupom e bipa peça 2 cuja leitura vai falhar tarde.
    codigoBipadoRef.atual = "111";
    await clicar("bipar");
    codigoBipadoRef.atual = "222";
    await clicar("bipar");
    expect(hospedeiro.textContent).toContain("Consultando");

    // Cancela a venda (chave gira) enquanto a leitura 2 ainda está no ar.
    await clicar("Limpar a tela da venda");
    await clicar("Limpar esta venda da tela");
    await avancar(400);

    // A leitura da venda cancelada falha agora: não pode mostrar toast de erro na venda nova.
    await act(async () => {
      rejeitarLeituraAntiga(new TypeError("Failed to fetch"));
    });
    await avancar();

    expect(toastErro).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain("Consultando");
  });

  it("regra crítica: em retry legítimo com ja_existia === true, send-order-confirmation CONTINUA sendo invocada", async () => {
    const idPedido = "99999999-9999-9999-9999-999999999999";
    let tentativa = 0;

    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: produto("111", "Camiseta Lisa"), error: null };
      }
      if (nome === "registrar_venda_presencial") {
        tentativa += 1;
        if (tentativa === 1) {
          throw new TypeError("Failed to fetch");
        }
        return respostaVenda(idPedido, true);
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });

    await abrirFechamentoComDinheiro();

    // 1ª tentativa cai por queda de rede (banco gravou, mas resposta não chegou).
    await clicar("Registrar venda");
    expect(invokeMock).not.toHaveBeenCalled();

    // 2ª tentativa com a mesma chave devolve `ja_existia: true`: comprovante DEVE ser solicitado.
    await clicar("Registrar venda");
    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(invokeMock).toHaveBeenCalledWith("send-order-confirmation", {
      body: { orderId: idPedido },
    });
  });
});
