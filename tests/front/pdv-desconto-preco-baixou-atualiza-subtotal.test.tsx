// @vitest-environment jsdom
//
// Achado 2: quando o preço de uma peça baixa em outro aparelho e o desconto já
// digitado no balcão passa a ser maior que o novo subtotal, a RPC recusa com
// 22023 ANTES de chegar ao PDV01 (sem devolver os novos preços). O balcão relê
// os preços reais do cupom, atualiza o subtotal visível, avisa que o valor
// mudou sem sugerir "Começar uma venda nova", trava o botão só até o desconto
// caber no novo subtotal e conclui com a mesma chave de idempotência.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const {
  rpcMock,
  invokeMock,
  fromMock,
  codigoBipadoRef,
  registrarImplRef,
  produtosNoBancoRef,
  variacoesNoBancoRef,
  falhaNaReleituraRef,
} = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  invokeMock: vi.fn(),
  fromMock: vi.fn(),
  codigoBipadoRef: { atual: "" },
  registrarImplRef: {
    atual: null as
      | ((params: any) => Promise<{ data: unknown; error: unknown }>)
      | null,
  },
  produtosNoBancoRef: {
    atual: [] as Array<{ id: string; preco_venda: number }>,
  },
  variacoesNoBancoRef: {
    atual: [] as Array<{
      id: string;
      product_id: string;
      price_override: number | null;
    }>,
  },
  falhaNaReleituraRef: { atual: false },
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
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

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

import {
  mensagemDaFalhaDaVenda,
  recusaDeDescontoMaiorQueSubtotal,
} from "@/lib/erro-da-venda-presencial";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const PECA_CEM_REAIS = {
  encontrado: true,
  origem: "produto" as const,
  codigo: "78910000",
  produto: {
    id: "prod-100",
    nome: "Vestido Floral",
    ativo: true,
    preco_venda: 100,
    estoque: 5,
    imagem: null,
    codigo_barras: "78910000",
    tem_variantes: false,
  },
  variante: null,
  preco: 100,
  estoque: 5,
  variacoes: [],
};

const PECA_COM_VARIACAO = {
  encontrado: true,
  origem: "variante" as const,
  codigo: "78920000",
  produto: {
    id: "prod-var",
    nome: "Blusa Tricô",
    ativo: true,
    preco_venda: 120,
    estoque: 4,
    imagem: null,
    codigo_barras: null,
    tem_variantes: true,
  },
  variante: {
    variant_id: "var-m",
    nome: "Tamanho",
    valor: "M",
    preco_proprio: 100,
    estoque: 4,
    ativa: true,
    imagem: null,
  },
  preco: 100,
  estoque: 4,
  variacoes: [],
};

const ERRO_DESCONTO_MAIOR = {
  code: "22023",
  message: "O desconto não pode ser maior que o subtotal da venda.",
};

function localizarBotao(
  container: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

async function avancar(ms = 20): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function digitarCampo(id: string, valor: string): Promise<void> {
  await act(async () => {
    const campo = document.getElementById(id) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      globalThis.HTMLInputElement.prototype,
      "value",
    )!.set!;
    setter.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await avancar(300);
}

describe("erro-da-venda-presencial — desconto maior que o subtotal", () => {
  it("reconhece 22023 de desconto > subtotal e permite ajustar sem obrigar a apagar a venda", () => {
    expect(recusaDeDescontoMaiorQueSubtotal(ERRO_DESCONTO_MAIOR)).toBe(true);
    expect(
      recusaDeDescontoMaiorQueSubtotal({
        code: "22023",
        message: "Informe o motivo do desconto.",
      }),
    ).toBe(false);

    expect(
      mensagemDaFalhaDaVenda({
        ...ERRO_DESCONTO_MAIOR,
        subtotalAtualizado: 50,
      }),
    ).toEqual({
      mensagem:
        "O valor dos itens mudou: o subtotal agora é R$ 50,00. Ajuste o desconto e registre de novo.",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    });

    expect(mensagemDaFalhaDaVenda(ERRO_DESCONTO_MAIOR)).toEqual({
      mensagem:
        "O desconto ficou maior que o subtotal atual da venda. Confira os preços, ajuste o desconto e registre de novo.",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    });
  });
});

describe("AdminPdvView — preço cai em outro aparelho com desconto aplicado", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    rpcMock.mockReset();
    fromMock.mockReset();
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    registrarImplRef.atual = null;
    produtosNoBancoRef.atual = [{ id: "prod-100", preco_venda: 100 }];
    variacoesNoBancoRef.atual = [];
    falhaNaReleituraRef.atual = false;

    rpcMock.mockImplementation(async (nome: string, params: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return {
          data:
            params.p_codigo === PECA_COM_VARIACAO.codigo
              ? PECA_COM_VARIACAO
              : PECA_CEM_REAIS,
          error: null,
        };
      }
      if (nome === "registrar_venda_presencial") {
        return registrarImplRef.atual!(params);
      }
      return { data: { data: [], total_count: 0 }, error: null };
    });

    fromMock.mockImplementation((tabela: string) => {
      const criarConsulta = (linhas: unknown[]) => {
        const promessa = Promise.resolve(
          falhaNaReleituraRef.atual
            ? { data: null, error: { message: "falha de rede" } }
            : { data: linhas, error: null },
        );
        const encadeavel: any = Object.assign(promessa, {
          in: () => encadeavel,
          eq: () => encadeavel,
          is: () => encadeavel,
        });
        return encadeavel;
      };
      return {
        select: () =>
          criarConsulta(
            tabela === "product_variants"
              ? variacoesNoBancoRef.atual
              : produtosNoBancoRef.atual,
          ),
      };
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function abrirComDesconto(codigo: string): Promise<void> {
    codigoBipadoRef.atual = codigo;
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    await act(async () => {
      localizarBotao(hospedeiro, "bipar")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotao(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();
    await digitarCampo("desconto-da-venda", "6000");
    await digitarCampo("motivo-do-desconto", "Fidelidade");
  }

  it("relê o preço novo, atualiza o subtotal para R$ 50,00, não oferece apagar a venda e conclui ao ajustar o desconto", async () => {
    let tentativa = 0;
    const chaves: string[] = [];
    registrarImplRef.atual = async (params) => {
      tentativa++;
      chaves.push(params.p_idempotency_key);
      if (tentativa === 1) {
        return { data: null, error: ERRO_DESCONTO_MAIOR };
      }
      return {
        data: {
          ja_existia: false,
          order: {
            id: "11111111-1111-1111-1111-111111111111",
            created_at: "2026-12-10T12:00:00Z",
            total: 20,
            subtotal: 50,
            discount: 30,
            payment_method: "cash",
            user_id: null,
            customer_name: "Venda no balcão",
            customer_data: null,
            status: "delivered",
          },
          items: [
            {
              product_id: "prod-100",
              variant_id: null,
              quantity: 1,
              price: 50,
              product_name: "Vestido Floral",
            },
          ],
        },
        error: null,
      };
    };

    await abrirComDesconto(PECA_CEM_REAIS.codigo);
    expect(hospedeiro.textContent).toContain("Até R$ 100,00");

    // Preço cai em outro aparelho DEPOIS que a lojista já abriu o fechamento com desconto.
    produtosNoBancoRef.atual = [{ id: "prod-100", preco_venda: 50 }];

    await act(async () => {
      localizarBotao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain(
      "O valor dos itens mudou: o subtotal agora é R$ 50,00. Ajuste o desconto e registre de novo.",
    );
    expect(hospedeiro.textContent).toContain("Até R$ 50,00");
    expect(
      localizarBotao(hospedeiro, "Começar uma venda nova"),
    ).toBeUndefined();
    // Enquanto o desconto continuar em R$ 60,00 (> R$ 50,00), o botão fica travado.
    expect(localizarBotao(hospedeiro, "Registrar venda")!.disabled).toBe(true);

    // Ao ajustar o desconto para R$ 30,00, o botão reabilita com o total real (R$ 20,00).
    await digitarCampo("desconto-da-venda", "3000");
    const botaoRegistrar = localizarBotao(hospedeiro, "Registrar venda")!;
    expect(botaoRegistrar.disabled).toBe(false);

    await act(async () => {
      botaoRegistrar.click();
    });
    await avancar();

    const registros = rpcMock.mock.calls.filter(
      ([nome]) => nome === "registrar_venda_presencial",
    );
    expect(registros).toHaveLength(2);
    expect(chaves[1]).toBe(chaves[0]);
    expect(registros[1][1]).toMatchObject({
      p_desconto: 30,
      p_total_esperado: 20,
    });
    expect(hospedeiro.textContent).toContain("Venda registrada");
  });

  it("respeita preço próprio zero (brinde) da variação na releitura e não cai no preço-base do produto", async () => {
    produtosNoBancoRef.atual = [{ id: "prod-var", preco_venda: 120 }];
    variacoesNoBancoRef.atual = [
      { id: "var-m", product_id: "prod-var", price_override: 100 },
    ];
    registrarImplRef.atual = async () => ({
      data: null,
      error: ERRO_DESCONTO_MAIOR,
    });

    await abrirComDesconto(PECA_COM_VARIACAO.codigo);
    // Variação passa a brinde (0) em outro aparelho depois do fechamento aberto.
    variacoesNoBancoRef.atual = [
      { id: "var-m", product_id: "prod-var", price_override: 0 },
    ];
    await act(async () => {
      localizarBotao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain(
      "O valor dos itens mudou: o subtotal agora é R$ 0,00. Ajuste o desconto e registre de novo.",
    );
    expect(hospedeiro.textContent).toContain("Até R$ 0,00");
    expect(
      localizarBotao(hospedeiro, "Começar uma venda nova"),
    ).toBeUndefined();
  });

  it("quando a releitura de preços falha, avisa para conferir sem oferecer apagar a venda", async () => {
    falhaNaReleituraRef.atual = true;
    registrarImplRef.atual = async () => ({
      data: null,
      error: ERRO_DESCONTO_MAIOR,
    });

    await abrirComDesconto(PECA_CEM_REAIS.codigo);
    await act(async () => {
      localizarBotao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain(
      "O desconto ficou maior que o subtotal atual da venda. Confira os preços, ajuste o desconto e registre de novo.",
    );
    expect(
      localizarBotao(hospedeiro, "Começar uma venda nova"),
    ).toBeUndefined();
  });
});
