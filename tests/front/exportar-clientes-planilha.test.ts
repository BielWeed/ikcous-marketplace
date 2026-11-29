// @vitest-environment jsdom
import { exportarClientesPlanilha } from "@/lib/exportar-clientes-planilha";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, gerarXlsx, sessao } = vi.hoisted(() => ({
  rpc: vi.fn(),
  gerarXlsx: vi.fn(),
  sessao: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/lib/planilha-xlsx", () => ({ gerarXlsx }));
vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: sessao,
}));

const cliente = {
  id: "cliente-1",
  full_name: "Cliente inventada",
  email: "cliente@example.test",
  phone: "001234",
  role: "customer",
  orders_count: 2,
  total_spent: 19.5,
  created_at: "2026-11-28T12:30:00Z",
  last_order_date: null,
};

function pagina(dados: unknown[], total: number) {
  rpc.mockReturnValueOnce({
    abortSignal: async () => ({
      data: { data: dados, total_count: total },
      error: null,
    }),
  });
}

function exportar() {
  return exportarClientesPlanilha({
    conta: "conta-teste",
    sinal: new AbortController().signal,
    podeContinuar: () => true,
  });
}

const criarUrl = vi.fn(() => "blob:teste");

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal("URL", { createObjectURL: criarUrl, revokeObjectURL: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  sessao.mockResolvedValue(true);
  gerarXlsx.mockReturnValue(new Uint8Array());
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("planilha de clientes", () => {
  it("exporta todas as páginas sem busca e preserva telefone como texto", async () => {
    pagina(
      Array.from({ length: 200 }, (_, i) => ({ ...cliente, id: String(i) })),
      201,
    );
    pagina([{ ...cliente, id: "ultima", phone: null, email: null }], 201);

    await expect(exportar()).resolves.toBe("xlsx");
    expect(rpc).toHaveBeenNthCalledWith(1, "get_admin_customers_paged", {
      p_page: 0,
      p_page_size: 200,
      p_search: "",
      p_sort_field: "created_at",
      p_sort_direction: "asc",
    });
    expect(rpc).toHaveBeenNthCalledWith(2, "get_admin_customers_paged", {
      p_page: 1,
      p_page_size: 200,
      p_search: "",
      p_sort_field: "created_at",
      p_sort_direction: "asc",
    });
    const [linhas, aba] = gerarXlsx.mock.calls[0] ?? [];
    expect(aba).toBe("Clientes");
    expect(linhas).toHaveLength(202);
    expect(linhas.at(0)).toEqual([
      "Nome",
      "E-mail",
      "Telefone",
      "Tipo de conta",
      "Cadastro",
      "Pedidos",
      "Total já comprado (R$)",
      "Último pedido",
    ]);
    expect(linhas.at(1)).toEqual([
      "Cliente inventada",
      "cliente@example.test",
      "001234",
      "Cliente",
      "28/11/2026 09:30",
      2,
      19.5,
      "",
    ]);
    expect(linhas.at(-1).slice(1, 3)).toEqual(["", ""]);
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  });

  it("exporta a data e a hora do último pedido no fuso da loja", async () => {
    pagina([{ ...cliente, last_order_date: "2026-11-28T01:45:00Z" }], 1);

    await expect(exportar()).resolves.toBe("xlsx");
    const [linhas] = gerarXlsx.mock.calls[0] ?? [];
    expect(linhas[0][7]).toBe("Último pedido");
    expect(linhas[1][7]).toBe("27/11/2026 22:45");
  });

  it("avisa que a lista mudou e não baixa se um cliente repetir entre páginas", async () => {
    pagina(
      Array.from({ length: 200 }, (_, i) => ({ ...cliente, id: String(i) })),
      201,
    );
    pagina([{ ...cliente, id: "199" }], 201);

    await expect(exportar()).rejects.toThrow(/a lista mudou/i);
    expect(gerarXlsx).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it("não gera arquivo quando a lista está vazia", async () => {
    pagina([], 0);
    await expect(exportar()).resolves.toBe("vazio");
    expect(gerarXlsx).not.toHaveBeenCalled();
  });

  it("recusa resultado parcial ou sem as chaves de contato", async () => {
    pagina([cliente], 201);
    await expect(exportar()).rejects.toThrow();
    pagina([{ ...cliente, phone: undefined }], 1);
    await expect(exportar()).rejects.toThrow();
    expect(criarUrl).not.toHaveBeenCalled();
  });

  it("não baixa a planilha se trocar de conta depois da leitura", async () => {
    sessao.mockResolvedValueOnce(true).mockResolvedValue(false);
    pagina([cliente], 1);
    await expect(exportar()).rejects.toThrow();
    expect(criarUrl).not.toHaveBeenCalled();
  });

  it("não baixa resultado parcial quando a segunda consulta falha", async () => {
    pagina(
      Array.from({ length: 200 }, (_, i) => ({ ...cliente, id: String(i) })),
      201,
    );
    rpc.mockReturnValueOnce({
      abortSignal: async () => ({ data: null, error: new Error("falhou") }),
    });
    await expect(exportar()).rejects.toThrow();
    expect(gerarXlsx).not.toHaveBeenCalled();
  });
});
