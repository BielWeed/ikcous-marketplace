// @vitest-environment jsdom
//
// Quando o banco estoura o tempo (o Supabase corta a consulta de quem está
// logado aos 8 s: SQLSTATE 57014, "canceling statement due to statement
// timeout", HTTP 500 com `code` no corpo), a lista de produtos do painel NÃO
// pode repetir a mesma consulta pesada: repetir só gasta mais banco de uma loja
// que já está lenta. Mesmo ajuste do resumo do painel (#2405).
// Os outros erros seguem como sempre (rede caída e 500 comum: 4 tentativas,
// com as esperas de 500, 1000 e 2000 ms).
import { useProducts } from "@/hooks/useProducts";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  chamadas: 0,
  resposta: (async () => ({ data: null, error: null })) as () => Promise<any>,
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string) => {
      if (nome !== "get_admin_products_paged") {
        throw new Error(`RPC não mockada neste teste: ${nome}`);
      }
      mock.chamadas++;
      return { abortSignal: () => mock.resposta() };
    },
    auth: {
      refreshSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Api = ReturnType<typeof useProducts>;

function Sonda({ onReady }: { onReady: (api: Api) => void }) {
  const api = useProducts({ autoFetch: false });
  useEffect(() => {
    onReady(api);
  });
  return null;
}

const tempoEsgotadoDoBanco = {
  code: "57014",
  message: "canceling statement due to statement timeout",
  details: null,
  hint: null,
};

describe("useProducts: o banco estoura o tempo na lista de produtos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let api!: Api;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2026-12-02T15:00:00Z"));
    mock.chamadas = 0;
    vi.spyOn(console, "error").mockImplementation(() => {});
    // O efeito da fila offline agenda um timer real quando online.
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(<Sonda onReady={(a) => (api = a)} />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function lerEEsperar(ms: number) {
    const estado: { pronto: boolean; valor?: unknown } = { pronto: false };
    await act(async () => {
      void api.loadProducts(0, 12, { silent: true }).then((valor) => {
        estado.pronto = true;
        estado.valor = valor;
      });
      await vi.advanceTimersByTimeAsync(ms);
    });
    return estado;
  }

  it("57014 (tempo do banco esgotado) chama o banco UMA vez só e não repete", async () => {
    mock.resposta = async () => ({ data: null, error: tempoEsgotadoDoBanco });
    const leitura = await lerEEsperar(10_000);
    expect(mock.chamadas).toBe(1);
    expect(leitura.pronto).toBe(true);
    expect(leitura.valor).toBeNull();
  });

  it("só o texto 'canceling statement due to statement timeout' (sem código) também não repete", async () => {
    mock.resposta = async () => ({
      data: null,
      error: { message: "canceling statement due to statement timeout" },
    });
    const leitura = await lerEEsperar(10_000);
    expect(mock.chamadas).toBe(1);
    expect(leitura.valor).toBeNull();
  });

  it("a RPC que LANÇA o tempo esgotado também não repete", async () => {
    mock.resposta = async () => {
      throw tempoEsgotadoDoBanco;
    };
    const leitura = await lerEEsperar(10_000);
    expect(mock.chamadas).toBe(1);
    expect(leitura.valor).toBeNull();
  });

  it("rede caída na 1ª tentativa e 57014 na 2ª: para na 2ª, sem esperar as outras", async () => {
    mock.resposta = async () =>
      mock.chamadas === 1
        ? { data: null, error: { message: "TypeError: Failed to fetch" } }
        : { data: null, error: tempoEsgotadoDoBanco };
    const leitura = await lerEEsperar(10_000);
    expect(mock.chamadas).toBe(2);
    expect(leitura.pronto).toBe(true);
    expect(leitura.valor).toBeNull();
  });

  it("rede caída (sem código nem status) segue com 4 tentativas", async () => {
    mock.resposta = async () => ({
      data: null,
      error: { message: "TypeError: Failed to fetch" },
    });
    const leitura = await lerEEsperar(3500);
    expect(mock.chamadas).toBe(4);
    expect(leitura.pronto).toBe(true);
    expect(leitura.valor).toBeNull();
  });

  it("a RPC que LANÇA erro de rede também segue com 4 tentativas", async () => {
    mock.resposta = async () => {
      throw new TypeError("Failed to fetch");
    };
    const leitura = await lerEEsperar(3500);
    expect(mock.chamadas).toBe(4);
    expect(leitura.pronto).toBe(true);
  });

  it("erro 500 de outra natureza segue com 4 tentativas", async () => {
    mock.resposta = async () => ({
      data: null,
      error: { code: "XX000", status: 500, message: "boom" },
    });
    const leitura = await lerEEsperar(3500);
    expect(mock.chamadas).toBe(4);
    expect(leitura.pronto).toBe(true);
    expect(leitura.valor).toBeNull();
  });
});
