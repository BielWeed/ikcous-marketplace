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

// Importado antes de o beforeEach trocar a URL global por um falso.
const { gerarXlsx: gerarXlsxReal } = await vi.importActual<
  typeof import("@/lib/planilha-xlsx")
>("@/lib/planilha-xlsx");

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
      "Cadastrado em",
      "Pedidos",
      "Total já comprado (R$)",
      "Último pedido em",
    ]);
    expect(linhas.at(1)).toEqual([
      "Cliente inventada",
      "cliente@example.test",
      "001234",
      "Cliente",
      "2026-11-28T12:30:00Z",
      2,
      19.5,
      "",
    ]);
    expect(linhas.at(-1).slice(1, 3)).toEqual(["", ""]);
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
  });

  it("exporta Cadastrado em e Último pedido em como datas reais do Excel no fuso da loja", async () => {
    pagina(
      [
        {
          ...cliente,
          id: "c1",
          created_at: "2026-11-28T12:30:00Z",
          last_order_date: "2026-11-28T01:45:00Z",
        },
        {
          ...cliente,
          id: "c2",
          created_at: "2026-12-02T12:00:00Z",
          last_order_date: null,
        },
      ],
      2,
    );

    await expect(exportar()).resolves.toBe("xlsx");
    const [linhas, aba] = gerarXlsx.mock.calls[0] ?? [];
    expect(linhas[0][4]).toBe("Cadastrado em");
    expect(linhas[0][7]).toBe("Último pedido em");
    expect(linhas[1][4]).toBe("2026-11-28T12:30:00Z");
    expect(linhas[1][7]).toBe("2026-11-28T01:45:00Z");
    expect(linhas[2][7]).toBe("");

    const xml = new TextDecoder().decode(gerarXlsxReal(linhas, aba));
    const planilha = /<worksheet[\s\S]*<\/worksheet>/.exec(xml)?.[0];
    expect(planilha).toBeDefined();
    const doc = new DOMParser().parseFromString(planilha!, "application/xml");
    expect(doc.querySelector("parsererror")).toBeNull();

    const cadastrado1 = doc.querySelector('c[r="E2"]');
    const ultimoPedido1 = doc.querySelector('c[r="H2"]');
    const cadastrado2 = doc.querySelector('c[r="E3"]');
    const ultimoPedido2 = doc.querySelector('c[r="H3"]');

    expect(cadastrado1?.getAttribute("t")).toBeNull();
    expect(cadastrado1?.getAttribute("s")).toBe("6");
    expect(ultimoPedido1?.getAttribute("t")).toBeNull();
    expect(ultimoPedido1?.getAttribute("s")).toBe("6");
    expect(cadastrado2?.getAttribute("t")).toBeNull();
    expect(cadastrado2?.getAttribute("s")).toBe("6");
    expect(ultimoPedido2).toBeNull();

    const serialCadastro1 = Number(
      cadastrado1?.querySelector("v")?.textContent,
    );
    const serialUltimo1 = Number(
      ultimoPedido1?.querySelector("v")?.textContent,
    );
    const serialCadastro2 = Number(
      cadastrado2?.querySelector("v")?.textContent,
    );

    // 2026-11-28T12:30:00Z -> 28/11/2026 09:30 em Brasília (UTC-3).
    expect(serialCadastro1).toBeCloseTo(
      Date.UTC(2026, 10, 28, 9, 30) / 86400000 + 25569,
      8,
    );
    // 2026-11-28T01:45:00Z -> 27/11/2026 22:45 em Brasília (UTC-3).
    expect(serialUltimo1).toBeCloseTo(
      Date.UTC(2026, 10, 27, 22, 45) / 86400000 + 25569,
      8,
    );
    // 2026-12-02T12:00:00Z -> 02/12/2026 09:00 em Brasília (ordena depois de 28/11).
    expect(serialCadastro2).toBeCloseTo(
      Date.UTC(2026, 11, 2, 9, 0) / 86400000 + 25569,
      8,
    );
    expect(serialCadastro2).toBeGreaterThan(serialCadastro1);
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
