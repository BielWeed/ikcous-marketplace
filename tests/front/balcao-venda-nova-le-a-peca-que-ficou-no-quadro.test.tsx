// @vitest-environment jsdom
//
// Balcão — depois de "Fechar venda" com a peça ainda na frente da câmera, a
// venda SEGUINTE ignorava o mesmo código, sem bipe: o leitor fica montado
// (escondido) e continuava lembrando do código da venda anterior. Aqui o
// leitor e o hook são os de verdade; só a câmera e o decodificador são dublês.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: rpcMock } }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/leitor/decodificador", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("@/lib/leitor/decodificador")>()),
  // A peça nunca sai do quadro: todo quadro analisado traz o mesmo código.
  criarDecodificador: async () => ({
    motor: "nativo" as const,
    entrada: "video" as const,
    formatos: ["ean_13"],
    detectar: async () => [{ codigo: "78912345", formato: "ean_13" }],
    encerrar: () => {},
  }),
}));

import { AdminPdvView } from "@/views/admin/AdminPdvView";

const PECA = {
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

describe("Balcão — a peça que ficou no quadro vale de novo na venda nova", () => {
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
    Object.defineProperty(HTMLMediaElement.prototype, "srcObject", {
      configurable: true,
      writable: true,
      value: null,
    });
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      writable: true,
      value: () => Promise.resolve(),
    });
    Object.defineProperty(HTMLMediaElement.prototype, "readyState", {
      configurable: true,
      get: () => 4,
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => {} }] }),
      },
    });
    vi.useFakeTimers();
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "buscar_por_codigo_barras") {
        return { data: PECA, error: null };
      }
      if (nome === "registrar_venda_presencial") {
        return {
          data: {
            ja_existia: false,
            order: {
              id: "pedido-1",
              created_at: new Date().toISOString(),
              total: 39.9,
              subtotal: 39.9,
              discount: 0,
              payment_method: "cash",
              user_id: null,
              customer_name: "Venda no balcão",
              customer_data: { whatsapp: null, canal: "presencial" },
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
        };
      }
      return { data: { data: [] }, error: null };
    });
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

  async function avancar(ms = 0): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function clicar(texto: string): Promise<void> {
    const botao = [...hospedeiro.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    );
    expect(botao, `botão "${texto}" não está na tela`).toBeDefined();
    await act(async () => {
      botao?.click();
    });
    await avancar(600);
  }

  const leituras = () =>
    rpcMock.mock.calls.filter(([nome]) => nome === "buscar_por_codigo_barras")
      .length;

  it("cancelar a venda com a peça no quadro não a devolve ao cupom", async () => {
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={() => {}} />);
    });
    await avancar(3000);
    expect(hospedeiro.textContent).toContain("Camiseta Lisa");

    await clicar("Limpar a tela da venda");
    await clicar("Limpar esta venda da tela");
    await avancar(3000);
    expect(leituras()).toBe(1);
    expect(hospedeiro.textContent).not.toContain("Camiseta Lisa");
  });

  it("dentro da venda não soma de novo; depois de registrada, a venda nova lê a peça", async () => {
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={() => {}} />);
    });
    await avancar(3000);
    expect(leituras()).toBe(1);

    // Mesma venda: ir ao fechamento e voltar religa a câmera e não soma outra.
    await clicar("Fechar venda");
    await clicar("Voltar");
    await avancar(3000);
    expect(leituras()).toBe(1);

    await clicar("Fechar venda");
    await clicar("Dinheiro");
    await clicar("Registrar venda");
    expect(hospedeiro.textContent).toContain("Compra na loja");

    await clicar("Nova venda");
    await avancar(3000);
    expect(leituras()).toBe(2);
    expect(hospedeiro.textContent).toContain("Camiseta Lisa");
  });
});
