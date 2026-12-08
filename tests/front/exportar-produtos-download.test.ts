import { exportarProdutosPlanilha } from "@/lib/exportar-produtos-planilha";
import * as planilha from "@/lib/planilha-xlsx";
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, sessao } = vi.hoisted(() => ({ rpc: vi.fn(), sessao: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/lib/sessao-ainda-e-do-dono", () => ({
  sessaoAindaEhDoDono: sessao,
}));

let opcoes: Parameters<typeof exportarProdutosPlanilha>[0];
let links: HTMLAnchorElement[];
const linha = (id: string) => ({
  id,
  nome: "Produto de teste",
  preco_venda: 10,
  custo: 3,
  estoque: 20,
  ativo: true,
  product_variants: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  sessao.mockResolvedValue(true);
  opcoes = {
    conta: "conta-teste",
    nomeLoja: "Loja Árvore",
    comCustos: true,
    sinal: new AbortController().signal,
    podeContinuar: () => true,
  };
  links = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    links.push(this);
  });
  vi.stubGlobal(
    "URL",
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => "blob:arquivo-de-teste"),
      revokeObjectURL: vi.fn(),
    }),
  );
  vi.useFakeTimers();
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

function resposta(data: unknown) {
  return { abortSignal: vi.fn().mockResolvedValue({ data, error: null }) };
}

describe("download do catálogo pela porta já usada no painel", () => {
  it("usa a RPC sem filtros da tela e consulta a próxima página", async () => {
    rpc.mockImplementation((_nome, args) =>
      resposta({
        data: [linha(String(args.p_page))],
        total_count: 2,
      }),
    );
    expect(await exportarProdutosPlanilha(opcoes)).toBe("xlsx");
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.type).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(rpc).toHaveBeenNthCalledWith(1, "get_admin_products_paged", {
      p_search: "",
      p_category: "all",
      p_status: "all",
      p_stock: "all",
      p_page: 0,
      p_page_size: 200,
    });
    expect(rpc).toHaveBeenNthCalledWith(
      2,
      "get_admin_products_paged",
      expect.objectContaining({ p_page: 1 }),
    );
    expect(sessao).toHaveBeenCalledWith("conta-teste");
    expect(links).toHaveLength(1);
    expect(links[0].download).toMatch(
      /^produtos-loja-arvore-\d{4}-\d{2}-\d{2}\.xlsx$/,
    );
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:arquivo-de-teste");
  });
  it.each(["xlsx", "csv"] as const)(
    "nomeia o arquivo %s com a data de hoje",
    async (formato) => {
      vi.setSystemTime(new Date("2026-08-19T15:00:00Z"));
      rpc.mockReturnValue(resposta({ data: [linha("p1")], total_count: 1 }));
      if (formato === "csv") {
        vi.spyOn(planilha, "gerarXlsx").mockImplementationOnce(() => {
          throw new Error("não foi possível gerar");
        });
      }
      expect(await exportarProdutosPlanilha(opcoes)).toBe(formato);
      expect(links).toHaveLength(1);
      expect(links[0].download).toBe(
        `produtos-loja-arvore-2026-08-19.${formato}`,
      );
    },
  );
  it.each(["xlsx", "csv"] as const)(
    "nomeia o arquivo %s com a data de Brasília depois das 21h",
    async (formato) => {
      vi.setSystemTime(new Date("2026-11-19T01:00:00Z"));
      rpc.mockReturnValue(resposta({ data: [linha("p1")], total_count: 1 }));
      if (formato === "csv") {
        vi.spyOn(planilha, "gerarXlsx").mockImplementationOnce(() => {
          throw new Error("não foi possível gerar");
        });
      }
      expect(await exportarProdutosPlanilha(opcoes)).toBe(formato);
      expect(links).toHaveLength(1);
      expect(links[0].download).toBe(
        `produtos-loja-arvore-2026-11-18.${formato}`,
      );
    },
  );
  it("o XLSX recebe o nome cru e o CSV de reserva recebe o apóstrofo", async () => {
    rpc.mockReturnValue(
      resposta({ data: [{ ...linha("p1"), nome: "=1+1" }], total_count: 1 }),
    );
    const gerar = vi.spyOn(planilha, "gerarXlsx");
    expect(await exportarProdutosPlanilha(opcoes)).toBe("xlsx");
    const linhas = gerar.mock.calls[0][0];
    expect(linhas[1][linhas[0].indexOf("Nome")]).toBe("=1+1");
    gerar.mockImplementationOnce(() => {
      throw new Error("não foi possível gerar");
    });
    expect(await exportarProdutosPlanilha(opcoes)).toBe("csv");
    const reserva = vi.mocked(URL.createObjectURL).mock.calls[1][0] as Blob;
    expect(await reserva.text()).toContain(`"'=1+1"`);
  });
  it("falha do gerador baixa CSV automaticamente, com extensão e MIME próprios", async () => {
    rpc.mockReturnValue(resposta({ data: [linha("p1")], total_count: 1 }));
    vi.spyOn(planilha, "gerarXlsx").mockImplementationOnce(() => {
      throw new Error("não foi possível gerar");
    });
    expect(await exportarProdutosPlanilha(opcoes)).toBe("csv");
    expect(links).toHaveLength(1);
    expect(links[0].download).toMatch(/\.csv$/);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.type).toBe("text/csv;charset=utf-8");
  });
  it("texto acima do limite do Excel usa o CSV sem truncar o catálogo", async () => {
    rpc.mockReturnValue(
      resposta({
        data: [{ ...linha("p1"), nome: "a".repeat(32768) }],
        total_count: 1,
      }),
    );
    expect(await exportarProdutosPlanilha(opcoes)).toBe("csv");
    expect(links[0].download).toMatch(/\.csv$/);
  });
  it("campos numéricos corrompidos vindos da RPC geram XLSX válido em vez de derrubar para CSV com NaN", async () => {
    rpc.mockReturnValue(
      resposta({
        data: [
          {
            ...linha("p1"),
            custo: "",
            preco_original: "Infinity",
            peso_kg: "abc",
          },
          {
            ...linha("p2"),
            custo: "abc",
            preco_venda: "Infinity",
            estoque: "abc",
            largura_cm: "",
          },
        ],
        total_count: 2,
      }),
    );
    const gerar = vi.spyOn(planilha, "gerarXlsx");
    expect(await exportarProdutosPlanilha(opcoes)).toBe("xlsx");
    expect(links[0].download).toMatch(/\.xlsx$/);
    const linhas = gerar.mock.calls[0][0];
    const indice = (titulo: string) => linhas[0].indexOf(titulo);
    // p1: custo "" virou vazio (não 0), lucro e margem vazios, preço preservado
    expect(linhas[1][indice("Custo (R$)")]).toBe("");
    expect(linhas[1][indice("Lucro por unidade (R$)")]).toBe("");
    expect(linhas[1][indice("Margem (%)")]).toBe("");
    expect(linhas[1][indice("Preço original (R$)")]).toBe("");
    expect(linhas[1][indice("Peso (kg)")]).toBe("");
    // p2: nenhum NaN ou Infinity chega ao gerador de XLSX
    expect(
      linhas.flat().some((v) => typeof v === "number" && !Number.isFinite(v)),
    ).toBe(false);
  });
  it("permissão perdida na geração do XLSX impede também o fallback e o download", async () => {
    rpc.mockReturnValue(resposta({ data: [linha("p1")], total_count: 1 }));
    vi.spyOn(planilha, "gerarXlsx").mockImplementationOnce(() => {
      opcoes.podeContinuar = () => false;
      throw new Error("geração interrompida");
    });
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(links).toHaveLength(0);
  });
  it("sem sessão vigente não consulta nem baixa", async () => {
    sessao.mockResolvedValue(false);
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
    expect(links).toHaveLength(0);
  });
  it("falha na página posterior não baixa a primeira como se fosse tudo", async () => {
    rpc.mockImplementation((_nome, args) =>
      args.p_page === 0
        ? resposta({ data: [linha("p1")], total_count: 2 })
        : {
            abortSignal: vi
              .fn()
              .mockResolvedValue({ data: null, error: new Error("falha") }),
          },
    );
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow("falha");
    expect(links).toHaveLength(0);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it("permissão perdida depois da leitura impede criar arquivo baixável", async () => {
    rpc.mockImplementation(() => {
      opcoes.podeContinuar = () => false;
      return resposta({ data: [linha("p1")], total_count: 1 });
    });
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it("perder permissão enquanto a sessão final responde também impede o download", async () => {
    rpc.mockReturnValue(resposta({ data: [linha("p1")], total_count: 1 }));
    sessao.mockResolvedValueOnce(true).mockImplementationOnce(async () => {
      opcoes.podeContinuar = () => false;
      return true;
    });
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it("catálogo completo confirmado vazio não baixa arquivo", async () => {
    rpc.mockReturnValue(resposta({ data: [], total_count: 0 }));
    expect(await exportarProdutosPlanilha(opcoes)).toBe("vazio");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(links).toHaveLength(0);
  });
  it("resposta sem contagem não é tratada como catálogo vazio", async () => {
    rpc.mockReturnValue(resposta({ data: [], total_count: null }));
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it("abortada antes da leitura não baixa", async () => {
    opcoes.sinal = AbortSignal.abort();
    await expect(exportarProdutosPlanilha(opcoes)).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
    expect(links).toHaveLength(0);
  });
});
