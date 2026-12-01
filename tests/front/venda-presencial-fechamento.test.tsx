// @vitest-environment jsdom
//
// Tarefa C3.4 (plano §5.3) — o fechamento de VERDADE: `AdminPdvView` chama
// `registrar_venda_presencial` por nome, com idempotência, e traduz o erro
// para português via `mensagemDaFalhaDaVenda` (src/lib/erro-da-venda-
// presencial.ts). Este arquivo cobre os DOIS: a integração (a view + as
// seções reais, com `useVendaPresencial` de verdade) e a função pura de
// tradução de erro, isolada, sem montar componente nenhum.
//
// Sem `@testing-library/react`: `createRoot` + `act` do React puro (molde:
// tests/front/leitor-de-codigo-componente.test.tsx e
// tests/front/admin-pdv-registro-no-roteador.test.tsx, que já bipa através
// da view real do mesmo jeito).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// `vi.hoisted` porque as fábricas de mock abaixo são IÇADAS para o topo do
// módulo pelo Vitest — `registrarImplRef` é o que cada teste troca para
// decidir o que a RPC de fechamento devolve (sucesso, `ja_existia`, ou uma
// rejeição crua, como uma retentativa de rede faria).
const { rpcMock, invokeMock, codigoBipadoRef, registrarImplRef } = vi.hoisted(
  () => ({
    rpcMock: vi.fn(),
    invokeMock: vi.fn(),
    codigoBipadoRef: { atual: "" },
    registrarImplRef: {
      atual: null as
        | ((params: any) => Promise<{ data: unknown; error: unknown }>)
        | null,
    },
  }),
);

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
  toast: { error: vi.fn(), success: vi.fn() },
}));

// L10: o rascunho do caixa é do usuário (`admin_pdv_venda_draft:<uid>`).
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

// O mesmo dublê pedido pela tarefa C3.2 e reaproveitado por C3.3: um botão
// "bipar" que chama `aoLer` com o código que o teste armou — nenhum destes
// casos precisa de câmera.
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

// Importado DEPOIS dos `vi.mock` acima — a view REAL, com a máquina de
// estados REAL (C3.1) e as seções reais (C3.2/C3.3), é o que estes casos
// precisam para provar a chamada de verdade da RPC de fechamento.
import {
  estadoInicialDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { mensagemDaFalhaDaVenda } from "@/lib/erro-da-venda-presencial";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const PRODUTO_SIMPLES = {
  encontrado: true,
  origem: "produto" as const,
  codigo: "78912345",
  produto: {
    id: "produto-1",
    nome: "Camiseta Lisa",
    ativo: true,
    preco_venda: 39.9,
    estoque: 10,
    imagem: null,
    codigo_barras: "78912345",
    tem_variantes: false,
  },
  variante: null,
  preco: 39.9,
  estoque: 10,
  variacoes: [],
};

function pedidoDeExemplo(id: string) {
  return {
    id,
    created_at: "2026-09-17T12:00:00.000Z",
    total: 39.9,
    subtotal: 39.9,
    discount: 0,
    payment_method: "cash" as const,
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

describe("mensagemDaFalhaDaVenda (função pura, C3.4)", () => {
  it("42501 repassa a frase do banco e não convida a tentar de novo", () => {
    expect(
      mensagemDaFalhaDaVenda({
        code: "42501",
        message: "Acesso negado: só a loja registra venda no balcão.",
      }),
    ).toEqual({
      mensagem: "Acesso negado: só a loja registra venda no balcão.",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: true,
    });
  });

  it("22023 de estoque é a ÚNICA recusa de validação que convida a tentar de novo", () => {
    const r = mensagemDaFalhaDaVenda({
      code: "22023",
      message:
        "Estoque insuficiente para o produto Camiseta Lisa (Disponível: 1, Solicitado: 2)",
    });
    expect(r).toEqual({
      mensagem:
        "Estoque insuficiente para o produto Camiseta Lisa (Disponível: 1, Solicitado: 2)",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    });
  });

  it("22023 de outra recusa (ex.: motivo do desconto) NÃO convida a tentar de novo", () => {
    expect(
      mensagemDaFalhaDaVenda({
        code: "22023",
        message: "Informe o motivo do desconto.",
      }),
    ).toEqual({
      mensagem: "Informe o motivo do desconto.",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: false,
    });
  });

  it("23505 diz que a venda não entrou e qual é a saída, sem jargão de 'chave'", () => {
    expect(
      mensagemDaFalhaDaVenda({
        code: "23505",
        message: "duplicate key value violates unique constraint",
      }),
    ).toEqual({
      mensagem:
        "Esta venda não foi registrada. Toque em Começar uma venda nova e registre de novo.",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: false,
    });
  });

  it("23505 depois de uma resposta perdida não afirma que a venda não entrou", () => {
    const falha = mensagemDaFalhaDaVenda(
      {
        code: "23505",
        message: "duplicate key value violates unique constraint",
      },
      true,
    );
    expect(falha.mensagem).not.toContain("não foi registrada");
    expect(falha.mensagem).toContain("Pedidos");
    expect(falha.podeTentarDeNovo).toBe(false);
  });

  it("PGRST202 diz que o balcão não está liberado neste servidor", () => {
    expect(
      mensagemDaFalhaDaVenda({ code: "PGRST202", message: "schema cache" }),
    ).toEqual({
      mensagem:
        "O balcão ainda não está liberado neste servidor. Avise quem cuida do app.",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: false,
    });
  });

  it("erro sem `code` (rede caindo) vira a frase honesta do D3 e convida a tentar de novo", () => {
    expect(mensagemDaFalhaDaVenda(new TypeError("Failed to fetch"))).toEqual({
      mensagem:
        "Não consegui falar com o servidor. Mantenha esta tela aberta e tente de novo quando a conexão voltar.",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    });
  });

  it("`code` vazio (formato do postgrest-js quando o fetch falha) é falha de rede, não código desconhecido", () => {
    expect(
      mensagemDaFalhaDaVenda({
        code: "",
        message: "TypeError: Failed to fetch",
        details: "",
        hint: "",
      }),
    ).toEqual({
      mensagem:
        "Não consegui falar com o servidor. Mantenha esta tela aberta e tente de novo quando a conexão voltar.",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    });
  });

  it("DOMException nunca aparece crua na tela", () => {
    const dom = new DOMException("The operation was aborted.", "AbortError");
    const r = mensagemDaFalhaDaVenda(dom);
    expect(r.mensagem).not.toContain("AbortError");
    expect(r.mensagem).not.toContain("DOMException");
    expect(r.mensagem).not.toContain("operation was aborted");
    expect(r.podeTentarDeNovo).toBe(true);
  });
});

describe("AdminPdvView — fechamento de verdade (C3.4)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string, params: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: PRODUTO_SIMPLES, error: null };
      }
      if (nome === "registrar_venda_presencial") {
        if (!registrarImplRef.atual) {
          throw new Error(
            "teste esqueceu de armar registrarImplRef.atual antes de clicar em Registrar venda",
          );
        }
        return registrarImplRef.atual(params);
      }
      if (nome === "buscar_clientes_do_balcao") {
        return {
          data: {
            data: [
              {
                id: "cliente-1",
                full_name: "Maria Cliente",
                // Forma REAL de `buscar_clientes_do_balcao` (migration
                // 20261530000000, a mesma chave da 20261392000000:
                // `COALESCE(p.whatsapp, u.phone) AS phone`) —
                // a chave NUNCA é `whatsapp`.
                phone: "034 99999-1234",
                email: "maria@example.com",
              },
            ],
          },
          error: null,
        };
      }
      throw new Error(`RPC inesperada no teste de fechamento: ${nome}`);
    });
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    registrarImplRef.atual = null;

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

  // Bipa o produto simples, avança para "fechamento" e escolhe "Dinheiro" —
  // o ponto de partida comum de quase todo caso deste arquivo.
  async function montarAtePagamentoEscolhido(): Promise<void> {
    codigoBipadoRef.atual = PRODUTO_SIMPLES.codigo;
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "bipar")!.click();
    });
    await avancar();

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();
  }

  function chamadasDeRegistro(): any[][] {
    return rpcMock.mock.calls.filter(
      ([nome]) => nome === "registrar_venda_presencial",
    );
  }

  it.each([
    {
      caso: "com desconto envia o motivo",
      desconto: 5,
      observacao: "Fidelidade",
    },
    {
      caso: "ao zerar o desconto omite o motivo anterior",
      desconto: 0,
      observacao: null,
    },
  ])("$caso", async ({ desconto, observacao }) => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: false,
        order: {
          ...pedidoDeExemplo("11111111-1111-1111-1111-111111111111"),
          discount: desconto,
          total: 39.9 - desconto,
        },
        items: [],
      },
      error: null,
    });
    await montarAtePagamentoEscolhido();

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

    await digitarCampo("desconto-da-venda", "500");
    await digitarCampo("motivo-do-desconto", "Fidelidade");
    if (desconto === 0) {
      await digitarCampo("desconto-da-venda", "0");
      expect(document.getElementById("motivo-do-desconto")).toBeNull();
    }

    const botao = localizarBotaoPorTexto(hospedeiro, "Registrar venda")!;
    expect(botao.disabled).toBe(false);
    await act(async () => {
      botao.click();
    });
    await avancar();

    const chamadas = chamadasDeRegistro();
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0][1]).toMatchObject({
      p_desconto: desconto,
      p_observacao: observacao,
      p_total_esperado: desconto === 5 ? 34.9 : 39.9,
    });
  });

  it("caso 1 — sucesso: os 9 parâmetros por nome, `p_itens` com 3 chaves, recibo, rascunho apagado, e-mail disparado, sem aviso ao lojista", async () => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: false,
        order: pedidoDeExemplo("11111111-1111-1111-1111-111111111111"),
        items: [
          {
            id: "item-1",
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

    await montarAtePagamentoEscolhido();

    const botao = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
    });
    await avancar();

    const chamadas = chamadasDeRegistro();
    expect(chamadas).toHaveLength(1);
    const params = chamadas[0][1];

    // Os 9 parâmetros, POR NOME — nenhum a mais, nenhum a menos.
    expect(Object.keys(params).sort()).toEqual(
      [
        "p_cliente_nome",
        "p_cliente_user_id",
        "p_cliente_whatsapp",
        "p_desconto",
        "p_idempotency_key",
        "p_itens",
        "p_observacao",
        "p_pagamento",
        "p_total_esperado",
      ].sort(),
    );
    // `p_itens` com EXATAMENTE as três chaves que a RPC lê — nunca preço
    // nem nome (contexto da tarefa, fato 3).
    expect(params.p_itens).toEqual([
      { product_id: "produto-1", variant_id: null, quantity: 1 },
    ]);
    expect(params.p_pagamento).toBe("cash");
    expect(params.p_cliente_user_id).toBeNull();
    expect(params.p_cliente_nome).toBeNull();
    expect(params.p_cliente_whatsapp).toBeNull();
    expect(params.p_desconto).toBe(0);
    expect(params.p_total_esperado).toBe(39.9);
    expect(typeof params.p_idempotency_key).toBe("string");

    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(localStorage.getItem("admin_pdv_venda_draft:lojista-1")).toBeNull();

    expect(invokeMock).toHaveBeenCalledWith("send-order-confirmation", {
      body: { orderId: "11111111-1111-1111-1111-111111111111" },
    });
    expect(
      invokeMock.mock.calls.some(([nome]) => nome === "notify-new-order"),
    ).toBe(false);
  });

  it("cartão na maquininha: só registra após conferir e envia card à RPC", async () => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: false,
        order: {
          ...pedidoDeExemplo("11111111-1111-1111-1111-111111111111"),
          payment_method: "card",
        },
        items: [],
      },
      error: null,
    });
    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Cartão na maquininha")!.click();
    });
    await avancar();

    const botao = localizarBotaoPorTexto(hospedeiro, "Registrar venda")!;
    const conferencia = hospedeiro.querySelector(
      'input[type="checkbox"]',
    ) as HTMLInputElement;
    expect(conferencia).not.toBeNull();
    expect(conferencia.checked).toBe(false);
    expect(botao.disabled).toBe(true);
    await act(async () => {
      botao.click();
    });
    await avancar();
    expect(chamadasDeRegistro()).toHaveLength(0);

    await act(async () => {
      conferencia.click();
    });
    await avancar();
    expect(conferencia.checked).toBe(true);
    expect(botao.disabled).toBe(false);
    await act(async () => {
      botao.click();
    });
    await avancar();

    expect(chamadasDeRegistro()).toHaveLength(1);
    expect(chamadasDeRegistro()[0][1].p_pagamento).toBe("card");
    expect(hospedeiro.textContent).toContain("Compra na loja");
  });

  it.each(["cash", "pix"] as const)(
    "%s: valor mudou — atualiza preços sem perder cliente, desconto, pagamento ou chave, e exige nova conferência",
    async (pagamento) => {
      const cliente = {
        tipo: "avulso" as const,
        nome: "Cliente Teste",
        whatsapp: "11999990000",
      };
      const item = {
        chave: "produto-1::variante-1",
        productId: "produto-1",
        variantId: "variante-1",
        nome: "Camiseta Lisa",
        variacao: "M",
        preco: 39.9,
        quantidade: 3,
        estoque: 10,
        imagem: "",
      };
      localStorage.setItem(
        "admin_pdv_venda_draft:lojista-1",
        serializarRascunho({
          ...estadoInicialDaVenda(() => "chave-da-venda-teste"),
          etapa: "fechamento",
          itens: [item],
          cliente,
          pagamento,
          desconto: 5,
          motivoDoDesconto: "Fidelidade",
        }),
      );
      registrarImplRef.atual = async () => ({
        data: null,
        error: {
          code: "PDV01",
          message: "O valor da venda mudou.",
          details: JSON.stringify({
            total: 144.7,
            itens: [
              {
                product_id: "produto-1",
                variant_id: "variante-1",
                price: 49.9,
              },
            ],
          }),
        },
      });
      await act(async () => {
        raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
      });
      await avancar();
      const botao = () =>
        localizarBotaoPorTexto(hospedeiro, "Registrar venda")!;
      const conferir = () =>
        (
          hospedeiro.querySelector('input[type="checkbox"]') as HTMLInputElement
        ).click();
      if (pagamento === "pix") {
        await act(async () => {
          conferir();
        });
        await avancar();
      }
      expect(botao().disabled).toBe(false);
      await act(async () => {
        botao().click();
      });
      await avancar(400);

      expect(hospedeiro.textContent).toContain(
        "O valor mudou: agora é R$ 144,70. Confira e registre de novo.",
      );
      expect(invokeMock).not.toHaveBeenCalled();
      const rascunho = JSON.parse(
        localStorage.getItem("admin_pdv_venda_draft:lojista-1")!,
      );
      expect(rascunho).toMatchObject({
        cliente,
        pagamento,
        desconto: 5,
        motivoDoDesconto: "Fidelidade",
        chaveDeIdempotencia: "chave-da-venda-teste",
        itens: [{ ...item, preco: 49.9 }],
      });
      if (pagamento === "pix") {
        expect(botao().disabled).toBe(true);
        await act(async () => {
          conferir();
        });
        await avancar();
      }
      expect(botao().disabled).toBe(false);
      registrarImplRef.atual = async () => ({
        data: {
          ja_existia: false,
          order: {
            ...pedidoDeExemplo("22222222-2222-2222-2222-222222222222"),
            total: 144.7,
            subtotal: 149.7,
            discount: 5,
            payment_method: pagamento,
          },
          items: [],
        },
        error: null,
      });
      await act(async () => {
        botao().click();
      });
      await avancar();
      const chamadas = chamadasDeRegistro();
      expect(chamadas).toHaveLength(2);
      expect(chamadas[0][1].p_total_esperado).toBe(114.7);
      for (const [, params] of chamadas) {
        expect(params.p_itens).toEqual([
          { product_id: "produto-1", variant_id: "variante-1", quantity: 3 },
        ]);
      }
      expect(chamadas[1][1]).toMatchObject({
        p_total_esperado: 144.7,
        p_idempotency_key: "chave-da-venda-teste",
        p_desconto: 5,
        p_observacao: "Fidelidade",
        p_pagamento: pagamento,
        p_cliente_nome: cliente.nome,
        p_cliente_whatsapp: cliente.whatsapp,
      });
      expect(hospedeiro.textContent).toContain("Compra na loja");
    },
  );

  it("caso 2 — `ja_existia: true` mostra o recibo gravado mesmo quando o total esperado é outro", async () => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: true,
        order: {
          ...pedidoDeExemplo("22222222-2222-2222-2222-222222222222"),
          total: 120,
          subtotal: 120,
        },
        items: [],
      },
      error: null,
    });

    await montarAtePagamentoEscolhido();

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("Compra na loja");
    // O banco devolveu a venda ANTIGA (R$ 120) e a tela tinha R$ 39,90: não é
    // mais um recibo mudo — o alerta vermelho aponta a diferença (caso 8b).
    expect(hospedeiro.querySelector('[role="alert"]')?.textContent).toContain(
      "Entrou uma venda diferente da que estava na tela",
    );
    expect(hospedeiro.textContent).toContain("120,00");
    expect(chamadasDeRegistro()[0][1].p_total_esperado).toBe(39.9);
  });

  it("caso 3 — retentativa: a primeira rejeita por rede, a segunda registra — as DUAS com o MESMO `p_idempotency_key`", async () => {
    let numeroDaChamada = 0;
    registrarImplRef.atual = async () => {
      numeroDaChamada += 1;
      if (numeroDaChamada === 1) {
        throw new TypeError("Failed to fetch");
      }
      return {
        data: {
          ja_existia: false,
          order: pedidoDeExemplo("33333333-3333-3333-3333-333333333333"),
          items: [],
        },
        error: null,
      };
    };

    await montarAtePagamentoEscolhido();
    const botao = () =>
      localizarBotaoPorTexto(hospedeiro, "Registrar venda") as
        | HTMLButtonElement
        | undefined;

    await act(async () => {
      botao()!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain(
      "Não consegui falar com o servidor",
    );

    await act(async () => {
      botao()!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("Compra na loja");

    const chamadas = chamadasDeRegistro();
    expect(chamadas).toHaveLength(2);
    expect(chamadas[0][1].p_idempotency_key).toBe(
      chamadas[1][1].p_idempotency_key,
    );
  });

  it("caso 5 — falha 22023 preserva itens na tela e no rascunho, e não muda a chave de idempotência", async () => {
    registrarImplRef.atual = async () => ({
      data: null,
      error: {
        code: "22023",
        message:
          "Estoque insuficiente para o produto Camiseta Lisa (Disponível: 1, Solicitado: 1)",
      },
    });

    await montarAtePagamentoEscolhido();

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    // Tempo para o debounce de gravação do rascunho (atrasoDeGravacaoMs
    // padrão de 300ms em useVendaPresencial.ts) correr de verdade.
    await avancar(400);

    expect(hospedeiro.textContent).toContain(
      "Estoque insuficiente para o produto Camiseta Lisa",
    );
    // O item continua na tela: `CupomDaVenda` segue montado sob o
    // fechamento enquanto a etapa não é "recibo" (AdminPdvView.tsx).
    expect(hospedeiro.textContent).toContain("Camiseta Lisa");

    const bruto = localStorage.getItem("admin_pdv_venda_draft:lojista-1");
    expect(bruto).toBeTruthy();
    const rascunho = JSON.parse(bruto as string);
    expect(rascunho.itens).toHaveLength(1);
    const chaveAntes = rascunho.chaveDeIdempotencia as string;
    expect(typeof chaveAntes).toBe("string");

    // Retentativa: a MESMA chave é reenviada — é a prova, dentro do mesmo
    // caso, de que a falha não girou a chave (o pior defeito possível,
    // listado nos riscos da tarefa).
    registrarImplRef.atual = async (params: any) => {
      expect(params.p_idempotency_key).toBe(chaveAntes);
      return {
        data: {
          ja_existia: false,
          order: pedidoDeExemplo("44444444-4444-4444-4444-444444444444"),
          items: [],
        },
        error: null,
      };
    };
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("Compra na loja");
  });

  it("caso 6 — 'Nova venda' gera uma chave de idempotência NOVA para a venda seguinte", async () => {
    const chavesRecebidas: string[] = [];
    registrarImplRef.atual = async (params: any) => {
      chavesRecebidas.push(params.p_idempotency_key);
      return {
        data: {
          ja_existia: false,
          order: pedidoDeExemplo(`pedido-${chavesRecebidas.length}`),
          items: [],
        },
        error: null,
      };
    };

    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("Compra na loja");

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Nova venda")!.click();
    });
    await avancar();

    // Venda NOVA, do zero: bipa de novo, fecha, escolhe pagamento, registra.
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "bipar")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(chavesRecebidas).toHaveLength(2);
    expect(chavesRecebidas[0]).not.toBe(chavesRecebidas[1]);
  });

  it("caso 7 — o recibo mostra os itens que a RPC gravou (`data.items`), não os da TELA no momento do clique", async () => {
    // A tela tem 2 unidades ANTES do fechamento. Na retentativa, a RPC
    // devolve `ja_existia: true` com a única unidade que gravou de verdade.
    // O recibo vem de `resposta.items`; `estado.itens` só fornece imagem e
    // variação por product_id+variant_id, nunca quantidade ou preço.
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: true,
        order: pedidoDeExemplo("55555555-5555-5555-5555-555555555555"),
        items: [
          {
            id: "item-1",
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

    codigoBipadoRef.atual = PRODUTO_SIMPLES.codigo;
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "bipar")!.click();
    });
    await avancar();

    // A quantidade só pode ser alterada enquanto o cupom está aberto.
    await act(async () => {
      (
        hospedeiro.querySelector(
          '[aria-label="Aumentar quantidade de Camiseta Lisa"]',
        ) as HTMLButtonElement
      ).click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("2");
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(chamadasDeRegistro()).toHaveLength(1);
    expect(chamadasDeRegistro()[0][1].p_itens).toEqual([
      { product_id: "produto-1", variant_id: null, quantity: 2 },
    ]);
    // O recibo mostra o que o BANCO gravou (1x), nunca o que a tela tinha
    // no momento do clique (2x) — senão o balconista cobra R$ 79,80 e o
    // pedido registrado (e o estoque baixado) são de R$ 39,90.
    const linhaDoRecibo = hospedeiro.querySelector(".pdv-receipt-lines li");
    expect(linhaDoRecibo?.textContent).toContain("Camiseta Lisa");
    expect(linhaDoRecibo?.textContent).toContain("1 un. × R$ 39,90");
    expect(linhaDoRecibo?.textContent).not.toContain("2 un.");
  });

  it("caso 8 — `jaExistia: true` acende um aviso visível no recibo (a tela não fica muda sobre o duplo toque)", async () => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: true,
        order: pedidoDeExemplo("66666666-6666-6666-6666-666666666666"),
        items: [
          {
            id: "item-1",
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

    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("já tinha sido registrada");
  });

  it("caso 8b — rede caiu, a lojista deu desconto e tentou de novo: o banco devolve a venda ANTIGA e a tela grita a diferença (R$ 39,90 entrou × R$ 34,90 na tela)", async () => {
    let chamadas = 0;
    registrarImplRef.atual = async () => {
      chamadas += 1;
      if (chamadas === 1) {
        return {
          data: null,
          error: { code: "", message: "TypeError: Failed to fetch" },
        };
      }
      // Mesma chave: o banco devolve o pedido que JÁ gravou (sem desconto).
      return {
        data: {
          ja_existia: true,
          order: pedidoDeExemplo("77777777-7777-7777-7777-777777777777"),
          items: [
            {
              id: "item-1",
              product_id: "produto-1",
              variant_id: null,
              quantity: 1,
              price: 39.9,
              product_name: "Camiseta Lisa",
            },
          ],
        },
        error: null,
      };
    };

    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain(
      "Não sabemos se a venda foi registrada",
    );

    // Com a venda "talvez gravada", as edições voltam a valer (mesma chave).
    await digitarNoCampo("desconto-da-venda", "500");
    await digitarNoCampo("motivo-do-desconto", "Fidelidade");
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(chamadasDeRegistro()).toHaveLength(2);
    expect(chamadasDeRegistro()[1][1].p_idempotency_key).toBe(
      chamadasDeRegistro()[0][1].p_idempotency_key,
    );
    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta).not.toBeNull();
    const texto = alerta!.textContent ?? "";
    expect(texto).toContain("Entrou uma venda diferente da que estava na tela");
    expect(texto).toContain("R$ 39,90");
    expect(texto).toContain("R$ 34,90");
    // Lote 770: a venda gravada continua valendo; a tela nunca manda anular.
    expect(texto).toContain("Ela continua valendo.");
    expect(texto).not.toMatch(/anule esta venda/i);
  });

  it("caso 8c — rede caiu e a lojista tentou de novo SEM mudar nada: o recibo da venda que entrou, sem alerta vermelho", async () => {
    let chamadas = 0;
    registrarImplRef.atual = async () => {
      chamadas += 1;
      if (chamadas === 1) {
        return {
          data: null,
          error: { code: "", message: "TypeError: Failed to fetch" },
        };
      }
      return {
        data: {
          ja_existia: true,
          order: pedidoDeExemplo("77777777-7777-7777-7777-777777777777"),
          items: [
            {
              id: "item-1",
              product_id: "produto-1",
              variant_id: null,
              quantity: 1,
              price: 39.9,
              product_name: "Camiseta Lisa",
            },
          ],
        },
        error: null,
      };
    };

    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(hospedeiro.textContent).toContain("já tinha sido registrada");
    expect(hospedeiro.textContent).not.toContain("Anule esta venda");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
  });

  it("caso 9 — 23505 (chave queimada) desabilita 'Registrar venda' e oferece 'Começar uma venda nova' com chave nova", async () => {
    registrarImplRef.atual = async () => ({
      data: null,
      error: {
        code: "23505",
        message: "duplicate key value violates unique constraint",
      },
    });

    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar(400);

    expect(hospedeiro.textContent).toContain(
      "Esta venda não foi registrada. Toque em Começar uma venda nova e registre de novo.",
    );
    const botaoRegistrar = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botaoRegistrar.disabled).toBe(true);

    const chaveQueimada = JSON.parse(
      localStorage.getItem("admin_pdv_venda_draft:lojista-1") as string,
    ).chaveDeIdempotencia as string;

    const botaoNovaVenda = localizarBotaoPorTexto(
      hospedeiro,
      "Começar uma venda nova",
    ) as HTMLButtonElement;
    expect(botaoNovaVenda).toBeTruthy();

    registrarImplRef.atual = async (params: any) => {
      expect(params.p_idempotency_key).not.toBe(chaveQueimada);
      return {
        data: {
          ja_existia: false,
          order: pedidoDeExemplo("77777777-7777-7777-7777-777777777777"),
          items: [],
        },
        error: null,
      };
    };

    await act(async () => {
      botaoNovaVenda.click();
    });
    await avancar();
    // O toque só abre a pergunta; quem apaga a venda é o botão da janela.
    await act(async () => {
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '[data-testid="confirmar-acao"] button',
        ),
      )
        .find((b) => b.textContent?.includes("Apagar e começar outra"))
        ?.click();
    });
    await avancar();

    // Venda nova, do zero, com a chave nova.
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "bipar")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(hospedeiro.textContent).toContain("Compra na loja");
  });

  it("caso 10 — 42501 convida a entrar de novo na conta", async () => {
    registrarImplRef.atual = async () => ({
      data: null,
      error: {
        code: "42501",
        message: "Acesso negado: só a loja registra venda no balcão.",
      },
    });

    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar(400);

    expect(hospedeiro.textContent).toContain(
      "Acesso negado: só a loja registra venda no balcão.",
    );
    expect(hospedeiro.textContent).toContain("entre de novo na conta");
    const botaoRegistrar = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(botaoRegistrar.disabled).toBe(true);
  });

  // ---- Defeito 2 da caçada do balcão: o WhatsApp do cliente CADASTRADO ----
  //
  // O banco devolve em `customer_data.whatsapp` o que a tela mandou em
  // `p_cliente_whatsapp`; o recibo liga o "Enviar por WhatsApp" a partir
  // dele. Este dublê faz o mesmo eco, para provar a corrente inteira.
  function armarRegistroQueEcoaOCliente(): void {
    registrarImplRef.atual = async (params: any) => ({
      data: {
        ja_existia: false,
        order: {
          ...pedidoDeExemplo("88888888-8888-8888-8888-888888888888"),
          user_id: params.p_cliente_user_id,
          customer_name: params.p_cliente_nome ?? "Cliente do teste",
          customer_data: { whatsapp: params.p_cliente_whatsapp },
        },
        items: [],
      },
      error: null,
    });
  }

  async function digitarNoCampo(
    id: string,
    valor: string,
    inputType?: string,
  ): Promise<void> {
    await act(async () => {
      const campo = document.getElementById(id) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        globalThis.HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(campo, valor);
      campo.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType }),
      );
    });
    await avancar(300);
  }

  async function biparEAbrirCliente(): Promise<void> {
    codigoBipadoRef.atual = PRODUTO_SIMPLES.codigo;
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "bipar")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Cliente")!.click();
    });
    await avancar();
  }

  async function pagarEmDinheiroERegistrar(): Promise<void> {
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
  }

  it("caso 11 — cliente CADASTRADO: o WhatsApp do perfil vai para a RPC e o recibo liga 'Enviar por WhatsApp'", async () => {
    armarRegistroQueEcoaOCliente();
    await biparEAbrirCliente();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Buscar cliente")!.click();
    });
    await avancar();
    await digitarNoCampo("busca-de-cliente-do-balcao", "maria");
    // A linha da lista mostra o TELEFONE (e não o e-mail) quando existe.
    expect(
      localizarBotaoPorTexto(hospedeiro, "Maria Cliente")!.textContent,
    ).toContain("034 99999-1234");
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Maria Cliente")!.click();
    });
    await avancar();
    await pagarEmDinheiroERegistrar();

    const params = chamadasDeRegistro()[0][1];
    expect(params.p_cliente_user_id).toBe("cliente-1");
    expect(params.p_cliente_nome).toBeNull();
    expect(params.p_cliente_whatsapp).toBe("034 99999-1234");

    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(hospedeiro.textContent).not.toContain("cliente sem WhatsApp");
    const botao = localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!;
    expect(botao.disabled).toBe(false);
    const abrir = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      act(() => botao.click());
      expect(abrir).toHaveBeenCalledWith(
        expect.stringMatching(/^https:\/\/wa\.me\/5534999991234\?text=/),
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      abrir.mockRestore();
    }
  });

  it("caso 11b — cliente AVULSO segue mandando nome e WhatsApp digitados (sem user_id)", async () => {
    armarRegistroQueEcoaOCliente();
    await biparEAbrirCliente();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Cliente avulso")!.click();
    });
    await avancar();
    await digitarNoCampo("nome-do-cliente-avulso", "Fulano de Tal");
    await digitarNoCampo("whatsapp-do-cliente-avulso", "11988887777");
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Confirmar cliente avulso")!.click();
    });
    await avancar();
    await pagarEmDinheiroERegistrar();

    const params = chamadasDeRegistro()[0][1];
    expect(params.p_cliente_user_id).toBeNull();
    expect(params.p_cliente_nome).toBe("Fulano de Tal");
    expect(params.p_cliente_whatsapp).toBe("11988887777");
    expect(
      localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!.disabled,
    ).toBe(false);
  });

  it("uma tecla a mais no fim do celular de DDD 55 não troca o destino do recibo", async () => {
    armarRegistroQueEcoaOCliente();
    await biparEAbrirCliente();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Cliente avulso")!.click();
    });
    await avancar();
    await digitarNoCampo("nome-do-cliente-avulso", "Cliente Teste");
    const id = "whatsapp-do-cliente-avulso";
    await digitarNoCampo(id, "55912345678");

    const campo = document.querySelector<HTMLInputElement>(`#${id}`)!;
    expect(campo.value).toBe("(55) 91234-5678");
    await digitarNoCampo(id, `${campo.value}9`, "insertText");
    expect(campo.value).toBe("(55) 91234-5678");

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Confirmar cliente avulso")!.click();
    });
    await avancar();
    await pagarEmDinheiroERegistrar();

    expect(chamadasDeRegistro()[0][1].p_cliente_whatsapp).toBe("55912345678");
    const abrir = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      act(() =>
        localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!.click(),
      );
      expect(abrir).toHaveBeenCalledWith(
        expect.stringMatching(/^https:\/\/wa\.me\/5555912345678\?text=/),
        "_blank",
        "noopener,noreferrer",
      );
    } finally {
      abrir.mockRestore();
    }
  });

  it("um dígito inserido no meio de celular avulso com DDD 55 não vira DDI", async () => {
    armarRegistroQueEcoaOCliente();
    await biparEAbrirCliente();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Cliente avulso")!.click();
    });
    await avancar();
    await digitarNoCampo("nome-do-cliente-avulso", "Cliente Teste");
    const id = "whatsapp-do-cliente-avulso";
    await digitarNoCampo(id, "55912345678");

    const campo = document.querySelector<HTMLInputElement>(`#${id}`)!;
    expect(campo.value).toBe("(55) 91234-5678");
    const cursor = "(55) 91".length;
    campo.setSelectionRange(cursor, cursor);
    await digitarNoCampo(
      id,
      `${campo.value.slice(0, cursor)}3${campo.value.slice(cursor)}`,
      "insertText",
    );
    expect(campo.value.replace(/\D/g, "")).toBe("559132345678");
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(hospedeiro.textContent).toContain("Número inválido");

    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Confirmar cliente avulso")!.click();
    });
    await avancar();
    await pagarEmDinheiroERegistrar();

    expect(chamadasDeRegistro()).toHaveLength(1);
    expect(chamadasDeRegistro()[0][1].p_cliente_whatsapp).toBeNull();
    expect(
      localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!.disabled,
    ).toBe(true);
  });

  it.each([
    "119876543219",
    "1198765432199",
    "+55 (55) 11 2345-6789",
    "987654321",
    "",
  ])(
    "registra a venda avulsa sem gravar o WhatsApp ausente ou inválido (%j)",
    async (whatsapp) => {
      armarRegistroQueEcoaOCliente();
      await biparEAbrirCliente();
      await act(async () => {
        localizarBotaoPorTexto(hospedeiro, "Cliente avulso")!.click();
      });
      await avancar();
      await digitarNoCampo("nome-do-cliente-avulso", "Cliente Teste");
      const id = "whatsapp-do-cliente-avulso";
      // Colar 12 dígitos sobre um número igual nos primeiros 11 não é
      // digitar uma tecla extra: todo o número colado deve ficar visível.
      if (whatsapp === "119876543219") {
        await digitarNoCampo(id, "11987654321");
      }
      await digitarNoCampo(id, whatsapp, "insertFromPaste");

      const campo = document.querySelector<HTMLInputElement>(
        "#whatsapp-do-cliente-avulso",
      )!;
      expect(campo.value.replace(/\D/g, "")).toBe(whatsapp.replace(/\D/g, ""));
      if (whatsapp) {
        expect(campo.getAttribute("aria-invalid")).toBe("true");
        expect(hospedeiro.textContent).toContain("Número inválido");
      } else {
        expect(campo.getAttribute("aria-invalid")).not.toBe("true");
      }

      await act(async () => {
        localizarBotaoPorTexto(hospedeiro, "Confirmar cliente avulso")!.click();
      });
      await avancar();
      await pagarEmDinheiroERegistrar();

      expect(chamadasDeRegistro()).toHaveLength(1);
      expect(chamadasDeRegistro()[0][1]).toMatchObject({
        p_cliente_nome: "Cliente Teste",
        p_cliente_whatsapp: null,
      });
      expect(
        localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!.disabled,
      ).toBe(true);
    },
  );

  it("recibo de venda já gravada não abre WhatsApp para número inválido", async () => {
    registrarImplRef.atual = async () => ({
      data: {
        ja_existia: false,
        order: {
          ...pedidoDeExemplo("88888888-8888-8888-8888-888888888888"),
          customer_name: "Cliente Teste",
          customer_data: { whatsapp: "1198765432199" },
        },
        items: [],
      },
      error: null,
    });
    await biparEAbrirCliente();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Sem cliente")!.click();
    });
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Confirmar sem cliente")!.click();
    });
    await avancar();
    await pagarEmDinheiroERegistrar();

    const abrir = vi.spyOn(window, "open").mockReturnValue(null);
    try {
      const botao = localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!;
      expect(botao.disabled).toBe(true);
      act(() => botao.click());
      expect(abrir).not.toHaveBeenCalled();
    } finally {
      abrir.mockRestore();
    }
  });

  it("caso 11c — cadastrado SEM WhatsApp no perfil manda null (o banco não ganha texto vazio) e o recibo explica", async () => {
    rpcMock.mockImplementation(async (nome: string, params: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: PRODUTO_SIMPLES, error: null };
      }
      if (nome === "buscar_clientes_do_balcao") {
        return {
          data: {
            data: [
              {
                id: "cliente-2",
                full_name: "Ana Sem Zap",
                phone: null,
                email: "ana@example.com",
              },
            ],
          },
          error: null,
        };
      }
      return registrarImplRef.atual!(params);
    });
    armarRegistroQueEcoaOCliente();
    await biparEAbrirCliente();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Buscar cliente")!.click();
    });
    await avancar();
    await digitarNoCampo("busca-de-cliente-do-balcao", "ana");
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Ana Sem Zap")!.click();
    });
    await avancar();
    await pagarEmDinheiroERegistrar();

    expect(chamadasDeRegistro()[0][1].p_cliente_whatsapp).toBeNull();
    expect(hospedeiro.textContent).toContain(
      "Indisponível: cliente sem WhatsApp.",
    );
    expect(
      localizarBotaoPorTexto(hospedeiro, "Enviar por WhatsApp")!.disabled,
    ).toBe(true);
  });

  // ---- Defeito 3 da caçada do balcão: falha de rede não prova "não gravou" ----
  //
  // O prazo de 20 s (ou a rede caindo) pode estourar DEPOIS de o banco
  // gravar. A tela não pode afirmar que a venda não foi registrada: a mesma
  // chave de idempotência (caso 3) faz a nova tentativa devolver o recibo.
  const NAO_FOI_REGISTRADA = /n[ãa]o foi registrada/i;

  it("caso 12 — rede caiu na resposta: a tela não afirma 'não foi registrada' e explica quando o recibo pode ser recuperado", async () => {
    // O formato REAL do supabase-js/postgrest-js quando o fetch falha: não
    // lança, devolve `error` com `code: ""` (nunca um TypeError solto).
    const chaves: string[] = [];
    registrarImplRef.atual = async (params: any) => {
      chaves.push(params.p_idempotency_key);
      return {
        data: null,
        error: {
          code: "",
          message: "TypeError: Failed to fetch",
          details: "",
          hint: "",
        },
      };
    };
    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    const aviso = hospedeiro.querySelector('[role="alert"]')!;
    expect(aviso.textContent).not.toMatch(NAO_FOI_REGISTRADA);
    expect(aviso.textContent).toContain(
      "Não sabemos se a venda foi registrada",
    );
    expect(aviso.textContent).toContain(
      "Se a venda já foi registrada e não foi anulada, reenviar o mesmo cupom sem limpar a tela pode recuperar o recibo.",
    );
    expect(aviso.textContent).toContain("tente de novo");

    // A saída é TENTAR DE NOVO com a mesma chave — nunca "Começar uma venda
    // nova", que giraria a chave e poderia duplicar a venda.
    const registrar = localizarBotaoPorTexto(
      hospedeiro,
      "Registrar venda",
    ) as HTMLButtonElement;
    expect(registrar.disabled).toBe(false);
    expect(localizarBotaoPorTexto(hospedeiro, "Começar uma venda nova")).toBe(
      undefined,
    );
    await act(async () => {
      registrar.click();
    });
    await avancar();
    expect(chaves).toHaveLength(2);
    expect(chaves[1]).toBe(chaves[0]);
  });

  it("caso 12b — o prazo de 20 s estourou: mesma frase honesta, e o botão segue liberado para tentar de novo", async () => {
    registrarImplRef.atual = () => new Promise(() => {});
    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar(20_000);

    const aviso = hospedeiro.querySelector('[role="alert"]')!;
    expect(aviso.textContent).not.toMatch(NAO_FOI_REGISTRADA);
    expect(aviso.textContent).toContain(
      "Não sabemos se a venda foi registrada",
    );
    expect(
      (
        localizarBotaoPorTexto(
          hospedeiro,
          "Registrar venda",
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("caso 12c — recusa DEFINITIVA do banco (estoque) continua dizendo que não foi possível registrar", async () => {
    registrarImplRef.atual = async () => ({
      data: null,
      error: {
        code: "22023",
        message: "Estoque insuficiente para o produto Camiseta Lisa",
      },
    });
    await montarAtePagamentoEscolhido();
    await act(async () => {
      localizarBotaoPorTexto(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    const aviso = hospedeiro.querySelector('[role="alert"]')!;
    expect(aviso.textContent).toContain("Não foi possível registrar a venda");
    expect(aviso.textContent).not.toContain("Não sabemos");
  });
});
