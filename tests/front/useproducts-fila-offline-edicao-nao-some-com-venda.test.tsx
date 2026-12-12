// @vitest-environment jsdom
//
// Achado 2 da caça de 02/12 (lojista em dois aparelhos): a edição feita SEM
// internet era descartada quando uma venda mexia no mesmo produto antes de ela
// sincronizar. A venda faz UPDATE em `produtos` (estoque), o gatilho avança
// `ultima_atualizacao`, e a fila exigia a versão-base inteira: a digitação
// da lojista se perdia, com um aviso amarelo que passa em segundos.
//
// Agora a fila compara só os CAMPOS que a edição mexeu. Versão avançada por
// venda, sem mexer nesses campos, não derruba a edição; campo que mudou de
// verdade (ou estoque/vendidos, que a venda calcula) segura a edição inteira
// NA FILA, marcada, com aviso fixo que mostra o que ela digitou.
import { _syncOfflineUpdatesParaTeste, useProducts } from "@/hooks/useProducts";
import type { Product } from "@/types";
import { TruthGate } from "@/utils/truth_gate";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BASE = "2026-12-02T10:00:00.123456+00:00";
const DEPOIS_DA_VENDA = "2026-12-02T10:05:00.654321+00:00";

const mock = vi.hoisted(() => ({
  products: [] as Product[],
  // A linha de `produtos` no servidor e a versão dela.
  linha: {} as Record<string, unknown>,
  version: "",
  payloads: [] as Record<string, unknown>[],
  filtrosDoUpdate: [] as [string, unknown][],
  leituras: 0,
  atualizacoes: 0,
  // O que a releitura pediu ao banco: de que tabela e quais colunas.
  releituras: [] as { tabela: string; colunas: string }[],
  tabelasDoUpdate: [] as string[],
  aposALeitura: undefined as undefined | (() => void),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: mock.products,
    loadingProducts: false,
    fetchProducts: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "sync"),
    dismiss: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => ({
      abortSignal: async () => ({
        data: { data: [], total_count: 0 },
        error: null,
      }),
    }),
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "lojista-1" } } },
      }),
    },
    from: (tabela: string) => ({
      // Leitura da linha atual (a fila relê o produto quando a versão mudou).
      select: (colunas = "*") => {
        mock.releituras.push({ tabela, colunas });
        const filtros = new Map<string, unknown>();
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          is: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          maybeSingle: async () => {
            mock.leituras += 1;
            // Como o banco real: `authenticated` não lê a coluna `custo` de
            // `produtos` (migrations 20261070 e 20261160), então `select *`
            // (ou pedir `custo`) nela dá 42501. O admin lê o custo pela view.
            if (
              tabela === "produtos" &&
              (colunas === "*" || colunas.split(",").includes("custo"))
            ) {
              return {
                data: null,
                error: {
                  code: "42501",
                  message: "permission denied for table produtos",
                },
              };
            }
            // Linha excluída (ou de outra loja): a consulta não acha nada.
            if (!mock.linha) return { data: null, error: null };
            const lida = { ...mock.linha, ultima_atualizacao: mock.version };
            mock.aposALeitura?.();
            return { data: lida, error: null };
          },
        };
        return consulta;
      },
      // O UPDATE só altera a linha se TODAS as condições casarem.
      update: (payload: Record<string, unknown>) => {
        mock.tabelasDoUpdate.push(tabela);
        const filtros = new Map<string, unknown>();
        const consulta = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            mock.filtrosDoUpdate.push([coluna, valor]);
            return consulta;
          },
          is: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return consulta;
          },
          select: async () => {
            mock.atualizacoes += 1;
            if (filtros.get("ultima_atualizacao") !== mock.version) {
              return { data: [], error: null };
            }
            mock.payloads.push(payload);
            Object.assign(mock.linha, payload);
            mock.version = "2026-12-02T11:00:00+00:00";
            return {
              data: [{ id: "p1", ultima_atualizacao: mock.version }],
              error: null,
            };
          },
        };
        return consulta;
      },
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CHAVE = "products_offline_updates_queue:lojista-1";
type Api = ReturnType<typeof useProducts>;

function Sonda({ ready }: { ready: (api: Api) => void }) {
  const api = useProducts();
  useEffect(() => ready(api));
  return null;
}

function guardar(
  updates: Partial<Product>,
  baseCampos?: Partial<Product>,
  extra: Record<string, unknown> = {},
) {
  localStorage.setItem(
    CHAVE,
    JSON.stringify([
      {
        id: "p1",
        productName: "Caneca",
        updates,
        ...(baseCampos ? { baseCampos } : {}),
        timestamp: Date.now(),
        baseUpdatedAt: BASE,
        ...extra,
      },
    ]),
  );
}

function filaGuardada(): Record<string, unknown>[] {
  return JSON.parse(localStorage.getItem(CHAVE) ?? "[]");
}

/** Uma venda: desconta 1 do estoque e o gatilho avança a versão. */
function vendaMexeNoProduto() {
  mock.linha.estoque = Number(mock.linha.estoque) - 1;
  mock.version = DEPOIS_DA_VENDA;
}

/** O aviso fixo (o 2º argumento do último `toast.warning`). */
function avisoFixo() {
  const chamadas = vi.mocked(toast.warning).mock.calls;
  const [mensagem, opcoes] = chamadas[chamadas.length - 1] ?? [];
  return { mensagem: String(mensagem), opcoes: opcoes as any };
}

describe("fila offline de produtos — a venda não derruba a edição", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    mock.version = BASE;
    mock.payloads = [];
    mock.filtrosDoUpdate = [];
    mock.leituras = 0;
    mock.atualizacoes = 0;
    mock.releituras = [];
    mock.tabelasDoUpdate = [];
    mock.aposALeitura = undefined;
    mock.linha = {
      id: "p1",
      nome: "Caneca",
      descricao: "Caneca de porcelana",
      preco_venda: 30,
      custo: 12,
      preco_original: null,
      estoque: 8,
      sold: 0,
      categoria: "Casa",
      ativo: true,
      deleted_at: null,
    };
    mock.products = [
      {
        id: "p1",
        name: "Caneca",
        price: 30,
        stock: 8,
        description: "Caneca de porcelana",
        category: "Casa",
        images: [],
        sold: 0,
        isActive: true,
        isBestseller: false,
        freeShipping: false,
        createdAt: BASE,
        updatedAt: BASE,
      },
    ];
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("venda mexeu só no estoque: o preço novo é aplicado, e com a versão que o servidor tem agora", async () => {
    guardar({ price: 35 }, { price: 30 });
    vendaMexeNoProduto();

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(mock.payloads).toEqual([{ preco_venda: 35 }]);
    // Nunca regrava por cima de versão que não leu: a trava é a versão LIDA.
    expect(mock.filtrosDoUpdate).toContainEqual([
      "ultima_atualizacao",
      DEPOIS_DA_VENDA,
    ]);
    // E o estoque que a venda descontou continua descontado.
    expect(mock.linha.estoque).toBe(7);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("a venda entra entre a leitura e a gravação: relê e aplica sobre a versão mais nova", async () => {
    guardar(
      { description: "Caneca nova" },
      { description: "Caneca de porcelana" },
    );
    vendaMexeNoProduto();
    let vendas = 0;
    mock.aposALeitura = () => {
      // Só a primeira leitura é atropelada por outra venda.
      if (vendas++ === 0) {
        mock.linha.estoque = Number(mock.linha.estoque) - 1;
        mock.version = "2026-12-02T10:06:00+00:00";
      }
    };

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(mock.payloads).toEqual([{ descricao: "Caneca nova" }]);
    expect(mock.leituras).toBe(2);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("o MESMO campo mudou no servidor: nada é gravado, a edição fica na fila e o aviso é fixo e mostra o que ela digitou", async () => {
    guardar({ price: 35 }, { price: 30 });
    mock.linha.preco_venda = 32;
    mock.version = DEPOIS_DA_VENDA;

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);

    expect(mock.payloads).toEqual([]);
    const [item] = filaGuardada();
    expect(item).toMatchObject({
      id: "p1",
      updates: { price: 35 },
      conflito: { campos: ["price"] },
    });
    const { mensagem, opcoes } = avisoFixo();
    expect(mensagem).toContain("Caneca");
    expect(mensagem).toContain("NÃO foi aplicada");
    expect(mensagem).toContain("preço");
    expect(mensagem).toContain("R$ 35,00");
    expect(opcoes.duration).toBe(Number.POSITIVE_INFINITY);
    expect(opcoes.id).toBe("conflito-edicao-offline:p1");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("um campo em conflito segura a edição inteira: o outro campo não vai sozinho", async () => {
    guardar(
      { price: 35, description: "Caneca nova" },
      { price: 30, description: "Caneca de porcelana" },
    );
    mock.linha.preco_venda = 32;
    mock.version = DEPOIS_DA_VENDA;

    await _syncOfflineUpdatesParaTeste("lojista-1");

    expect(mock.payloads).toEqual([]);
    expect(filaGuardada()).toHaveLength(1);
    expect(avisoFixo().mensagem).toContain("Caneca nova");
  });

  it("estoque na edição nunca é regravado depois que a versão andou, mesmo com o mesmo número", async () => {
    // Vendeu 1 e repôs 1: o número voltou a 8, mas a versão é outra e a
    // contagem que a lojista digitou é de antes das vendas.
    guardar({ stock: 6 }, { stock: 8 });
    mock.linha.estoque = 8;
    mock.version = DEPOIS_DA_VENDA;

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);

    expect(mock.payloads).toEqual([]);
    expect(filaGuardada()[0]).toMatchObject({
      conflito: { campos: ["stock"] },
    });
    expect(avisoFixo().mensagem).toContain("estoque");
  });

  it("campo que a edição não mexeu mudou no servidor e quebra uma regra do produto: segura a edição", async () => {
    // Outro aparelho pôs o preço "de antes" em R$ 33; o preço novo de R$ 35
    // ficaria acima dele (o TruthGate recusa).
    guardar({ price: 35 }, { price: 30 });
    mock.linha.preco_original = 33;
    mock.version = DEPOIS_DA_VENDA;

    await _syncOfflineUpdatesParaTeste("lojista-1");

    expect(mock.payloads).toEqual([]);
    expect(filaGuardada()).toHaveLength(1);
    expect(avisoFixo().mensagem).toContain("NÃO foi aplicada");
  });

  it("edição guardada por versão antiga do app (sem a base dos campos) não é apagada: fica na fila com aviso", async () => {
    guardar({ price: 35 });
    vendaMexeNoProduto();

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);

    expect(mock.payloads).toEqual([]);
    expect(filaGuardada()).toHaveLength(1);
    expect(avisoFixo().mensagem).toContain("NÃO foi aplicada");
  });

  it("produto excluído em outro aparelho: nada a aplicar, sai da fila com aviso", async () => {
    guardar({ price: 35 }, { price: 30 });
    vendaMexeNoProduto();
    mock.linha = null as never;

    await _syncOfflineUpdatesParaTeste("lojista-1");

    expect(mock.payloads).toEqual([]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(avisoFixo().mensagem).toContain("excluído");
  });

  it("a edição marcada não é reenviada nas passadas seguintes, mas o aviso volta", async () => {
    guardar({ price: 35 }, { price: 30 });
    mock.linha.preco_venda = 32;
    mock.version = DEPOIS_DA_VENDA;
    await _syncOfflineUpdatesParaTeste("lojista-1");
    const leiturasDaPrimeira = mock.leituras;
    const atualizacoesDaPrimeira = mock.atualizacoes;
    vi.mocked(toast.warning).mockClear();

    await _syncOfflineUpdatesParaTeste("lojista-1");

    expect(mock.leituras).toBe(leiturasDaPrimeira);
    expect(mock.atualizacoes).toBe(atualizacoesDaPrimeira);
    expect(filaGuardada()).toHaveLength(1);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(avisoFixo().opcoes.id).toBe("conflito-edicao-offline:p1");
  });

  it("'Descartar edição' tira a edição marcada da fila", async () => {
    guardar({ price: 35 }, { price: 30 });
    mock.linha.preco_venda = 32;
    mock.version = DEPOIS_DA_VENDA;
    await _syncOfflineUpdatesParaTeste("lojista-1");

    avisoFixo().opcoes.action.onClick();

    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("sem venda nenhuma, o caminho de sempre: grava com a versão-base, sem reler o produto", async () => {
    guardar({ stock: 6, price: 35 }, { stock: 8, price: 30 });

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(mock.filtrosDoUpdate).toContainEqual(["ultima_atualizacao", BASE]);
    expect(mock.payloads).toEqual([{ estoque: 6, preco_venda: 35 }]);
    expect(mock.leituras).toBe(0);
  });

  it("a releitura sai de vw_produtos_admin (que mostra o custo ao admin), nunca de produtos com *; o UPDATE segue em produtos", async () => {
    // `authenticated` não lê `custo` em `produtos`: `select *` ali dá 42501, que
    // a fila tomaria por "sem permissão" e jogaria a edição fora.
    guardar({ price: 35 }, { price: 30 });
    vendaMexeNoProduto();

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(mock.releituras).toEqual([
      { tabela: "vw_produtos_admin", colunas: "*" },
    ]);
    expect(new Set(mock.tabelasDoUpdate)).toEqual(new Set(["produtos"]));
    expect(mock.payloads).toEqual([{ preco_venda: 35 }]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    const avisos = vi.mocked(toast.warning).mock.calls.map(([m]) => String(m));
    expect(avisos.join(" ")).not.toContain("sem permissão");
  });

  it("o custo que o servidor tem agora chega à conferência do TruthGate (a view o mostra; sem custo o preço não teria contra o que ser conferido)", async () => {
    const conferir = vi.spyOn(TruthGate, "verifyProductAxiom");
    guardar({ price: 35 }, { price: 30 });
    vendaMexeNoProduto();

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(conferir).toHaveBeenCalledWith(
      expect.objectContaining({ price: 35, costPrice: 12 }),
    );
  });

  it("a gravação foi feita e a resposta se perdeu na rede: o servidor já tem o valor digitado, a edição sai da fila sem falso aviso", async () => {
    guardar({ price: 35 }, { price: 30 });
    mock.linha.preco_venda = 35;
    mock.version = DEPOIS_DA_VENDA;

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
  });

  it("estoque com o mesmo número do digitado, com a versão andada, continua sendo conflito", async () => {
    guardar({ stock: 6 }, { stock: 8 });
    mock.linha.estoque = 6;
    mock.version = DEPOIS_DA_VENDA;

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);

    expect(mock.payloads).toEqual([]);
    expect(filaGuardada()[0]).toMatchObject({
      conflito: { campos: ["stock"] },
    });
  });

  it("'Descartar edição' clicado no meio da passada: o item descartado não volta para a fila no fim dela", async () => {
    const agora = Date.now();
    localStorage.setItem(
      CHAVE,
      JSON.stringify([
        {
          id: "p1",
          productName: "Caneca",
          updates: { price: 35 },
          baseCampos: { price: 30 },
          timestamp: agora,
          baseUpdatedAt: BASE,
          conflito: { campos: ["price"], motivo: "mudou", desde: agora },
        },
        {
          id: "p2",
          productName: "Bule",
          updates: { description: "Bule novo" },
          baseCampos: { description: "Caneca de porcelana" },
          timestamp: agora,
          baseUpdatedAt: BASE,
        },
      ]),
    );
    mock.version = DEPOIS_DA_VENDA;
    // Enquanto a passada relê o 2º produto, a lojista toca em "Descartar edição"
    // no aviso do 1º.
    let descartou = false;
    mock.aposALeitura = () => {
      if (descartou) return;
      descartou = true;
      const aviso = vi
        .mocked(toast.warning)
        .mock.calls.find(
          ([, opcoes]) => (opcoes as any)?.id === "conflito-edicao-offline:p1",
        );
      (aviso?.[1] as any).action.onClick();
    };

    await _syncOfflineUpdatesParaTeste("lojista-1");

    expect(descartou).toBe(true);
    expect(mock.payloads).toEqual([{ descricao: "Bule novo" }]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
  });

  it("sem descarte, a edição marcada de outra passada continua na fila ao fim de uma passada que enviou outro produto", async () => {
    const agora = Date.now();
    localStorage.setItem(
      CHAVE,
      JSON.stringify([
        {
          id: "p1",
          productName: "Caneca",
          updates: { price: 35 },
          baseCampos: { price: 30 },
          timestamp: agora,
          baseUpdatedAt: BASE,
          conflito: { campos: ["price"], motivo: "mudou", desde: agora },
        },
        {
          id: "p2",
          productName: "Bule",
          updates: { description: "Bule novo" },
          baseCampos: { description: "Caneca de porcelana" },
          timestamp: agora,
          baseUpdatedAt: BASE,
        },
      ]),
    );
    mock.version = DEPOIS_DA_VENDA;

    await _syncOfflineUpdatesParaTeste("lojista-1");

    expect(filaGuardada().map((i) => i.id)).toEqual(["p1"]);
    expect(filaGuardada()[0]).toHaveProperty("conflito");
  });

  it("a releitura vem sem versão: nada é gravado às cegas, a edição fica na fila com aviso", async () => {
    guardar({ price: 35 }, { price: 30 });
    mock.version = null as never;

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(false);

    expect(mock.payloads).toEqual([]);
    expect(filaGuardada()[0]).toMatchObject({
      conflito: { campos: ["price"] },
    });
    expect(avisoFixo().mensagem).toContain("NÃO foi aplicada");
  });

  it("enfileirar guarda o valor que a tela via de cada campo editado e conserva o primeiro ao reeditar", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    let api: Api | undefined;
    const root = createRoot(document.createElement("div"));
    const ready = (value: Api) => {
      api = value;
    };
    try {
      await act(async () => root.render(<Sonda ready={ready} />));
      await act(async () => {
        await api?.updateProduct("p1", { price: 35 });
      });
      // A lista já mostra o preço otimista (35): a base do preço continua 30.
      mock.products = mock.products.map((p) => ({ ...p, price: 35 }));
      await act(async () => root.render(<Sonda ready={ready} />));
      await act(async () => {
        await api?.updateProduct("p1", { description: "Caneca nova" });
      });
      expect(filaGuardada()).toEqual([
        expect.objectContaining({
          baseUpdatedAt: BASE,
          updates: { price: 35, description: "Caneca nova" },
          baseCampos: { price: 30, description: "Caneca de porcelana" },
        }),
      ]);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("produto com 'De' menor que o base (promoção só numa variação): edição offline que não mexe em preço/De não vira conflito na releitura sem grade", async () => {
    // `vw_produtos_admin` volta sem `variants`; pausar o produto não pode ser
    // barrado pelo axioma do "De" sobre a linha sem grade.
    mock.linha.preco_venda = 100;
    mock.linha.preco_original = 90;
    guardar({ isActive: false }, { isActive: true });
    vendaMexeNoProduto();

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(mock.payloads).toEqual([{ ativo: false }]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("edição offline que altera preço e 'De' levando as variações do pedido passa na releitura sem grade", async () => {
    guardar(
      {
        price: 100,
        originalPrice: 90,
        variants: [
          {
            id: "v1",
            productId: "p1",
            name: "Tamanho",
            value: "Mini",
            stockIncrement: 5,
            priceOverride: 70,
            active: true,
          },
        ],
      },
      { price: 30, originalPrice: null },
    );
    vendaMexeNoProduto();

    expect(await _syncOfflineUpdatesParaTeste("lojista-1")).toBe(true);

    expect(mock.payloads).toEqual([{ preco_venda: 100, preco_original: 90 }]);
    expect(localStorage.getItem(CHAVE)).toBeNull();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
