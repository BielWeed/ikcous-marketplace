// @vitest-environment jsdom
//
// Lote 770 — de ponta a ponta na tela real (AdminPdvView + máquina real, só o
// Supabase falso): depois do "já existia" divergente, "vender só o que falta"
// manda ao banco SÓ a diferença, com uma chave NOVA. E o controle do bem maior:
// a retentativa de rede continua com a MESMA chave (nenhuma venda em dobro), e
// o "já existia" idêntico à tela não oferece venda nova nenhuma.
//
// Molde de montagem: balcao-duvida-da-venda-sobrevive-a-segunda-falha.test.tsx.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock, invokeMock, codigoBipadoRef, tentativasRef } = vi.hoisted(
  () => ({
    rpcMock: vi.fn(),
    invokeMock: vi.fn(),
    codigoBipadoRef: { atual: "" },
    // Uma resposta por chamada a `registrar_venda_presencial`, na ordem.
    tentativasRef: {
      fila: [] as Array<() => Promise<{ data: unknown; error: unknown }>>,
      chamadas: [] as Array<{
        chave: string;
        itens: Array<{ product_id: string; quantity: number }>;
      }>,
    },
  }),
);

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: rpcMock, functions: { invoke: invokeMock } },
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

import { AdminPdvView } from "@/views/admin/AdminPdvView";

function produto(id: string, nome: string, codigo: string, preco: number) {
  return {
    encontrado: true,
    origem: "produto" as const,
    codigo,
    produto: {
      id,
      nome,
      ativo: true,
      preco_venda: preco,
      estoque: 10,
      imagem: null,
      codigo_barras: codigo,
      tem_variantes: false,
    },
    variante: null,
    preco,
    estoque: 10,
    variacoes: [],
  };
}

const CANECA = produto("produto-1", "Caneca Azul", "78900001", 50);
const PRATO = produto("produto-2", "Prato Fundo", "78900002", 30);
const PRODUTOS = new Map([
  [CANECA.codigo, CANECA],
  [PRATO.codigo, PRATO],
]);

const ORDER_ID = "11111111-1111-1111-1111-11111111abcd";
const TITULO_DA_DUVIDA = "Não sabemos se a venda foi registrada";

const perdeuARede = () => Promise.reject(new TypeError("Failed to fetch"));

/** O banco devolve a venda que ele JÁ tinha com aquela chave: só a Caneca. */
const vendaJaExistiaSoComACaneca = () =>
  Promise.resolve({
    data: {
      ja_existia: true,
      order: {
        id: ORDER_ID,
        created_at: "2026-11-29T13:07:00.000Z",
        total: 50,
        subtotal: 50,
        discount: 0,
        payment_method: "cash",
        user_id: null,
        customer_name: "Venda no balcão",
        customer_data: {},
      },
      items: [
        {
          product_id: "produto-1",
          variant_id: null,
          quantity: 1,
          price: 50,
          product_name: "Caneca Azul",
        },
      ],
    },
    error: null,
  });

const vendaNova = () =>
  Promise.resolve({
    data: {
      ja_existia: false,
      order: {
        id: "22222222-2222-2222-2222-22222222ef01",
        created_at: "2026-11-29T13:09:00.000Z",
        total: 30,
        subtotal: 30,
        discount: 0,
        payment_method: "cash",
        user_id: null,
        customer_name: "Venda no balcão",
        customer_data: {},
      },
      items: [
        {
          product_id: "produto-2",
          variant_id: null,
          quantity: 1,
          price: 30,
          product_name: "Prato Fundo",
        },
      ],
    },
    error: null,
  });

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find(
    (b) =>
      b.textContent?.includes(texto) || b.getAttribute("aria-label") === texto,
  ) as HTMLButtonElement | undefined;
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("Balcão — vender só o que falta, de ponta a ponta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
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
    vi.useFakeTimers();
    tentativasRef.fila = [];
    tentativasRef.chamadas = [];
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string, params: any) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: PRODUTOS.get(params.p_codigo), error: null };
      }
      if (nome === "registrar_venda_presencial") {
        tentativasRef.chamadas.push({
          chave: params.p_idempotency_key,
          itens: params.p_itens,
        });
        const proxima = tentativasRef.fila.shift();
        if (!proxima) throw new Error("tentativa sem resposta combinada");
        return proxima();
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function clicar(texto: string): Promise<void> {
    const alvo = botao(hospedeiro, texto);
    expect(alvo, `botão "${texto}" ausente`).toBeTruthy();
    await act(async () => {
      alvo!.click();
    });
    await avancar();
  }

  async function bipar(codigo: string): Promise<void> {
    codigoBipadoRef.atual = codigo;
    await clicar("bipar");
  }

  /** Caneca no cupom, Dinheiro, "Registrar venda" com a 1ª resposta. */
  async function registrarACaneca(): Promise<void> {
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
    await bipar(CANECA.codigo);
    await clicar("Fechar venda");
    await clicar("Dinheiro");
    await clicar("Registrar venda");
  }

  it("(2) a tela ganhou o Prato depois da dúvida; o banco devolve a venda só com a Caneca → 'vender só o que falta' manda SÓ o Prato, com chave nova", async () => {
    tentativasRef.fila = [perdeuARede, vendaJaExistiaSoComACaneca, vendaNova];
    await registrarACaneca();
    expect(hospedeiro.textContent).toContain(TITULO_DA_DUVIDA);

    // A caixa volta ao cupom e acrescenta o Prato (mesma chave: regra do reenvio).
    await clicar("Voltar à venda");
    await bipar(PRATO.codigo);
    await clicar("Fechar venda");
    await clicar("Registrar venda");

    expect(tentativasRef.chamadas).toHaveLength(2);
    expect(tentativasRef.chamadas[1].chave).toBe(
      tentativasRef.chamadas[0].chave,
    );
    expect(hospedeiro.textContent).toContain("Ela continua valendo.");
    expect(hospedeiro.textContent).not.toMatch(/anule esta venda/i);

    await clicar("Manter a venda #11ABCD");
    // De volta ao cupom, só com o Prato.
    expect(hospedeiro.textContent).toContain("Prato Fundo");
    expect(hospedeiro.textContent).not.toContain("Caneca Azul");
    await clicar("Fechar venda");
    await clicar("Registrar venda");

    expect(tentativasRef.chamadas).toHaveLength(3);
    const terceira = tentativasRef.chamadas[2];
    expect(terceira.itens).toEqual([
      { product_id: "produto-2", variant_id: null, quantity: 1 },
    ]);
    expect(terceira.chave).not.toBe(tentativasRef.chamadas[0].chave);
    expect(terceira.chave).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(hospedeiro.textContent).not.toContain("continua valendo");
  });

  it("(5) controle: rede caiu e a caixa reenviou SEM mexer → mesma chave nas duas chamadas; 'já existia' igual à tela não oferece venda nova", async () => {
    tentativasRef.fila = [perdeuARede, vendaJaExistiaSoComACaneca];
    await registrarACaneca();
    expect(hospedeiro.textContent).toContain(TITULO_DA_DUVIDA);
    await clicar("Registrar venda");

    expect(tentativasRef.chamadas).toHaveLength(2);
    expect(tentativasRef.chamadas[1].chave).toBe(
      tentativasRef.chamadas[0].chave,
    );
    expect(tentativasRef.chamadas[1].itens).toEqual(
      tentativasRef.chamadas[0].itens,
    );
    expect(hospedeiro.textContent).toContain("Compra na loja");
    expect(hospedeiro.textContent).toContain("já tinha sido registrada");
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(botao(hospedeiro, "Manter a venda")).toBeUndefined();
    expect(botao(hospedeiro, "Saíram")).toBeUndefined();
    expect(botao(hospedeiro, "Imprimir")?.disabled).toBe(false);
  });

  it("(5) variante: depois da dúvida, mexer num item (tirar e pôr de novo) mantém a chave no reenvio", async () => {
    tentativasRef.fila = [perdeuARede, vendaJaExistiaSoComACaneca];
    await registrarACaneca();
    await clicar("Voltar à venda");
    await bipar(PRATO.codigo);
    await clicar("Remover Prato Fundo da venda");
    await clicar("Fechar venda");
    await clicar("Registrar venda");

    expect(tentativasRef.chamadas).toHaveLength(2);
    expect(tentativasRef.chamadas[1].chave).toBe(
      tentativasRef.chamadas[0].chave,
    );
    // A tela voltou a ser só a Caneca: recibo sem divergência.
    expect(hospedeiro.querySelector('[role="alert"]')).toBeNull();
    expect(botao(hospedeiro, "Manter a venda")).toBeUndefined();
  });
});
