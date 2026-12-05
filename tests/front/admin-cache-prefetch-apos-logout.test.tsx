import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: h.rpc, from: h.from },
}));

import * as cache from "@/utils/admin_cache";

function pendente() {
  let resolver!: (resposta: { data: unknown; error: null }) => void;
  const promessa = new Promise<{ data: unknown; error: null }>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const clientes = {
  data: [{ id: "cliente-ficticio", full_name: "Cliente fictício" }],
  total_count: 1,
  stats: { global_ltv: 50 },
};

describe("prefetch de admin após a limpeza da sessão", () => {
  beforeEach(() => {
    cache.limparCachesDeAdmin();
    h.rpc.mockReset();
    h.from.mockReset();
  });

  it.each(["clientes", "cupons", "avaliações", "perguntas"] as const)(
    "%s: a resposta antiga não repopula cache limpo nem substitui a conta nova",
    async (secao) => {
      const a = pendente();
      const b = pendente();
      h.rpc.mockReturnValueOnce(a.promessa).mockReturnValueOnce(b.promessa);
      const consulta = vi
        .fn()
        .mockReturnValueOnce(a.promessa)
        .mockReturnValueOnce(b.promessa);
      h.from.mockReturnValue({
        select: () => ({
          order: consulta,
        }),
      });
      const prefetch =
        secao === "clientes"
          ? cache.prefetchCustomersData
          : secao === "cupons"
            ? cache.prefetchCouponsData
            : secao === "avaliações"
              ? cache.prefetchReviewsData
              : cache.prefetchQAData;
      const ler = () =>
        secao === "clientes"
          ? cache.cachedCustomersData
          : secao === "cupons"
            ? cache.cachedCouponsData
            : secao === "avaliações"
              ? cache.cachedReviewsData
              : cache.cachedQuestionsData;
      const resposta =
        secao === "clientes"
          ? clientes
          : secao === "cupons"
            ? [{ id: "antigo" }]
            : { data: [{ id: "antigo" }] };

      const antiga = prefetch();
      cache.limparCachesDeAdmin();
      a.resolver({ data: resposta, error: null });
      await antiga;
      expect(ler()).toBeNull();

      // A próxima geração ainda pode carregar; não basta bloquear todo prefetch.
      const atual = prefetch();
      b.resolver({ data: resposta, error: null });
      await atual;
      expect(ler()).not.toBeNull();
    },
  );

  it("o painel aquece o cache com o nome completo vindo da RPC de perguntas", async () => {
    h.rpc.mockImplementation(async (nome: string) => {
      if (nome !== "get_admin_questions_paged") {
        throw new Error(`RPC inesperada: ${nome}`);
      }
      return {
        data: {
          data: [
            {
              id: "pergunta-1",
              user_id: "autora-1",
              user: { full_name: "Ana Costa Fictícia" },
              question: "Tem no tamanho M?",
            },
          ],
          total_count: 1,
        },
        error: null,
      };
    });
    h.from.mockImplementation(() => ({
      select: () => ({
        order: () => ({
          range: async () => ({ data: null, error: { code: "42501" } }),
        }),
      }),
    }));

    await cache.prefetchQAData();

    // Lote 756 (N5): a mesma primeira página do painel (10 perguntas), senão
    // o cache aquecido não bate com a página que a tela Perguntas pede.
    // LOTE-744: sem busca e sem filtro, como a tela abre (objeto exato).
    expect(h.rpc).toHaveBeenCalledWith("get_admin_questions_paged", {
      p_search: "",
      p_filter: "all",
      p_page: 0,
      p_page_size: 10,
    });
    expect(cache.cachedQuestionsData?.[0]).toMatchObject({
      id: "pergunta-1",
      customerName: "Ana Costa Fictícia",
    });
  });

  it("a resposta dos clientes da conta anterior não substitui o snapshot da conta nova", async () => {
    const a = pendente();
    h.rpc.mockReturnValueOnce(a.promessa);
    const antiga = cache.prefetchCustomersData();
    cache.limparCachesDeAdmin();
    h.rpc.mockResolvedValueOnce({
      data: { ...clientes, data: [{ id: "cliente-novo" }] },
      error: null,
    });
    await cache.prefetchCustomersData();
    const novo = cache.cachedCustomersData;
    a.resolver({ data: clientes, error: null });
    await antiga;
    expect(cache.cachedCustomersData).toBe(novo);
    expect(cache.cachedCustomersData?.customers[0].id).toBe("cliente-novo");
  });
});
