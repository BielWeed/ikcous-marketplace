// @vitest-environment jsdom
//
// Issue #99 (ADMIN-070) — em `deleteProduct` (src/hooks/useProducts.ts), a
// mídia do produto ia para `backup/` no Storage ANTES do soft-delete no
// banco. Se o UPDATE em `produtos` falhasse, o catch fazia rollback do state
// e do cache — mas os arquivos JÁ tinham sido movidos no Storage, então o
// produto "restaurado" na listagem ficava com todas as fotos quebradas
// (URLs apontando para um caminho que não existe mais).
//
// Este arquivo testa o hook isoladamente, sem montar nenhuma view — mesmo
// padrão de use-busca-cep.test.tsx: um componente sonda mínimo que só existe
// para montar `useProducts` e expor a API do hook para o teste chamar
// diretamente. `@/lib/supabase` é mockado com um dublê fluente que registra
// CADA chamada (tabela, payload, storage move) numa lista ordenada — é essa
// lista que prova a ordem das fases, não uma leitura de tela.
//
// `@/lib/mappers` é mockado com um `mapProductFromDB` "identidade" (só
// remapeia os nomes de campo) de propósito: o mapper REAL sempre substitui
// `images: []` por uma URL de placeholder (extractProductImages), então não
// dá para alcançar o caminho "produto sem imagens" através dele. O que este
// arquivo testa é o que `deleteProduct` faz com `product.images`, não o
// mapeamento de linha do banco — isso já é coberto em mappers.test.ts.
import { useProducts } from "@/hooks/useProducts";
import {
  MENSAGEM_PRODUTO_EXCLUSAO_SEM_RESPOSTA,
  PRAZO_DE_GRAVAR_O_PRODUTO_MS,
} from "@/lib/prazo-da-requisicao";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Chamada =
  | { tipo: "update"; tabela: string; payload: any; id: string }
  // Laudo 0109 (A2): o backup da mídia era `.move` no storage e passou a
  // `.copy` — URLs legadas de imagem são compartilhadas (produto duplicado
  // antes de a duplicação copiar arquivos) e mover o arquivo do produto
  // excluído apagava as fotos do sobrevivente. A ORDEM das fases que este
  // arquivo prende não muda: só a operação do storage, que agora é cópia.
  | { tipo: "copy"; from: string; to: string };

// Todo o estado mutável referenciado DENTRO dos factories de `vi.mock` abaixo
// precisa nascer via `vi.hoisted` — este arquivo tem um `import` estático de
// `@/hooks/useProducts` no topo (obrigatório: `Sonda` usa o hook como JSX),
// e imports estáticos avaliam ANTES de qualquer `const` do módulo. Como
// `vi.mock` é hoisted para o topo do arquivo, os factories rodam nesse
// momento (ao carregar `@/hooks/useProducts`, que importa `sonner` e
// `@/lib/supabase`) — um `const toastSuccess = vi.fn()` comum ainda estaria
// em TDZ nesse ponto. Mesmo problema documentado no comentário de
// `mockConfig` em address-form-cep-race.test.tsx.
const mock = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  fetchProductsContext: vi.fn().mockResolvedValue(undefined),
  ordem: [] as Chamada[],
  resultadoUpdateProdutos: [] as Array<{ error: any }>,
  /** Rede pendurada: o UPDATE do soft-delete nunca responde. */
  updateProdutosPendurado: false,
  resultadoMove: (async () => ({ error: null })) as () => Promise<{
    error: any;
  }>,
  /** O UPDATE de mídia (imagem_urls) do backup rejeita em vez de responder. */
  updateDeMidiaRejeita: false,
  rpcRowsAdmin: [] as any[],
  produtosNoBanco: [] as Record<string, any>[],
  variacaoNoBanco: {} as Record<string, any>,
  /** Várias variações do produto (a leitura das fotos devolve todas). */
  variacoesNoBanco: null as Record<string, any>[] | null,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: mock.fetchProductsContext,
  }),
}));

vi.mock("@/lib/mappers", () => ({
  mapProductFromDB: (row: any) => ({
    id: row.id,
    name: row.nome,
    description: row.descricao || "",
    price: row.preco_venda,
    stock: row.estoque,
    category: row.categoria || "Geral",
    images: row.imagem_urls || [],
    isActive: row.ativo ?? true,
    isBestseller: false,
    freeShipping: false,
    sold: 0,
    variants: (row.product_variants || []).map((v: any) => ({
      id: v.id,
      productId: v.product_id,
      name: v.name,
      value: v.value,
      sku: v.sku,
      stockIncrement: v.stock_increment,
      priceOverride: v.price_override,
      active: v.active,
      imageUrl: v.image_url,
    })),
    createdAt: "2026-01-01T00:00:00.000Z",
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: mock.toastSuccess,
    error: mock.toastError,
    loading: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string) => {
      if (nome === "get_admin_products_paged") {
        return {
          abortSignal: () =>
            Promise.resolve({
              data: {
                data: mock.rpcRowsAdmin,
                total_count: mock.rpcRowsAdmin.length,
              },
              error: null,
            }),
        };
      }
      throw new Error(`RPC não mockada neste teste: ${nome}`);
    },
    from: (tabela: string) => ({
      select: () => consulta(tabela),
      update: (payload: Record<string, unknown>) => consulta(tabela, payload),
    }),
    storage: {
      from: () => ({
        copy: async (from: string, to: string) => {
          mock.ordem.push({ tipo: "copy", from, to });
          return mock.resultadoMove();
        },
        getPublicUrl: (path: string) => ({
          data: {
            publicUrl: `https://proj.supabase.co/storage/v1/object/public/products/${path}`,
          },
        }),
      }),
    },
    auth: { refreshSession: vi.fn() },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão já
// usado em address-form-cep-race.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function consulta(tabela: string, payload?: Record<string, unknown>) {
  const filtros = new Map<string, unknown>();
  async function executar() {
    if (tabela === "product_variants" && !payload && mock.variacoesNoBanco) {
      return { error: null, data: mock.variacoesNoBanco };
    }
    const rows =
      tabela === "product_variants"
        ? [mock.variacaoNoBanco]
        : mock.produtosNoBanco;
    const row = rows.find(
      (row) =>
        row.id &&
        [...filtros].every(([coluna, valor]) => {
          // Map evita indexar o objeto com chave variável (regra de lint).
          const celula = new Map(Object.entries(row)).get(coluna);
          return Array.isArray(celula) && typeof valor === "string"
            ? `{${celula.map((item: string) => JSON.stringify(item)).join(",")}}` ===
                valor
            : celula === valor;
        }),
    );
    if (!row) return { error: null, data: [] };
    if (payload) {
      mock.ordem.push({ tipo: "update", tabela, payload, id: row.id });
      if (tabela === "produtos") {
        if (mock.updateDeMidiaRejeita && payload.imagem_urls)
          throw new Error("rede caiu no UPDATE de mídia");
        if (mock.updateProdutosPendurado) return new Promise<never>(() => {});
      }
      const resultado =
        tabela === "produtos"
          ? mock.resultadoUpdateProdutos.shift()
          : undefined;
      if (resultado?.error) return { ...resultado, data: null };
      Object.assign(row, payload);
    }
    return { error: null, data: [{ ...row }] };
  }
  const query = {
    eq(coluna: string, valor: unknown) {
      filtros.set(coluna, valor);
      return query;
    },
    is(coluna: string, valor: unknown) {
      return query.eq(coluna, valor);
    },
    filter(coluna: string, operador: string, valor: unknown) {
      if (operador !== "eq")
        throw new Error(`Operador não simulado: ${operador}`);
      return query.eq(coluna, valor);
    },
    select: executar,
    // biome-ignore lint/suspicious/noThenProperty: simula a consulta aguardável do PostgREST.
    then: (
      resolve: (value: unknown) => unknown,
      reject: (error: unknown) => unknown,
    ) => executar().then(resolve, reject),
  };
  return query;
}

type ApiUseProducts = ReturnType<typeof useProducts>;

function Sonda({ onReady }: { onReady: (api: ApiUseProducts) => void }) {
  const api = useProducts({ autoFetch: false });
  useEffect(() => {
    onReady(api);
  });
  return null;
}

const produtoComDuasImagens = {
  id: "prod-del-1",
  nome: "Produto Teste Delete",
  descricao: "Descrição",
  preco_venda: 50,
  estoque: 3,
  categoria: "Geral",
  imagem_urls: [
    "https://proj.supabase.co/storage/v1/object/public/products/foto1.jpg",
    "https://proj.supabase.co/storage/v1/object/public/products/foto2.jpg",
  ],
  ativo: true,
  product_variants: [
    {
      id: "var-1",
      product_id: "prod-del-1",
      name: "Cor",
      value: "Azul",
      sku: "SKU-1",
      stock_increment: 3,
      price_override: null,
      active: true,
      image_url:
        "https://proj.supabase.co/storage/v1/object/public/products/variante1.jpg",
    },
  ],
};

const produtoSemImagens = {
  id: "prod-del-2",
  nome: "Produto Sem Fotos",
  descricao: "Descrição",
  preco_venda: 20,
  estoque: 1,
  categoria: "Geral",
  imagem_urls: [],
  ativo: true,
  product_variants: [],
};

describe("useProducts.deleteProduct — #99 ordem das fases", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let apiRef: ApiUseProducts | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // `vi.clearAllMocks()` — não `resetAllMocks`/`restoreAllMocks` — de
    // propósito: as duas outras apagam a implementação dos `vi.fn()`
    // guardados em `mock` (criado uma única vez via `vi.hoisted`), incluindo
    // o `mockResolvedValue` de `fetchProductsContext` abaixo. Isso já
    // quebrou o SEGUNDO teste da suíte inteira (o primeiro `afterEach` com
    // `restoreAllMocks()` zerava `fetchProductsContext` para um stub sem
    // implementação, e o `Sonda` nem chegava a montar).
    vi.clearAllMocks();
    mock.fetchProductsContext.mockResolvedValue(undefined);
    mock.ordem.length = 0;
    mock.resultadoUpdateProdutos.length = 0;
    mock.updateProdutosPendurado = false;
    mock.updateDeMidiaRejeita = false;
    mock.resultadoMove = async () => ({ error: null });
    mock.rpcRowsAdmin = [produtoComDuasImagens];
    mock.variacoesNoBanco = null;
    apiRef = undefined;
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // useProducts.ts tem um efeito não relacionado ao que este arquivo testa
    // (sincronizar fila offline) que, com `navigator.onLine` true (padrão do
    // jsdom), agenda um `setTimeout(..., 1000)` REAL a cada montagem — sem
    // isto, esse timer sobrevive ao `raiz.unmount()` (não tem cleanup
    // próprio) e explode depois que o teste já terminou, tentando ler
    // `localStorage` de um ambiente já desmontado ("Unhandled Rejection").
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    consoleErrorSpy.mockRestore();
  });

  async function montarECarregar() {
    await act(async () => {
      raiz.render(
        <Sonda
          onReady={(api) => {
            apiRef = api;
          }}
        />,
      );
    });
    mock.produtosNoBanco = mock.rpcRowsAdmin.map((produto) => ({
      ...produto,
      deleted_at: null,
      imagem_url: produto.imagem_urls[0] ?? null,
    }));
    mock.variacaoNoBanco = { ...mock.rpcRowsAdmin[0].product_variants[0] };
    await act(async () => {
      await apiRef!.loadProducts(0, 10);
    });
  }

  it.each(["individual", "em lote"])(
    "exclusão %s arquiva as fotos atuais do banco e não as da lista antiga",
    async (modo) => {
      await montarECarregar();
      const fotoAtual = produtoComDuasImagens.imagem_urls[0].replace(
        "foto1",
        "produto-atual",
      );
      const variacaoAtual = fotoAtual.replace(
        "produto-atual",
        "variacao-atual",
      );
      mock.produtosNoBanco[0].imagem_urls = [fotoAtual];
      mock.produtosNoBanco[0].imagem_url = fotoAtual;
      mock.variacaoNoBanco.image_url = variacaoAtual;

      await act(async () => {
        const resultado =
          modo === "individual"
            ? await apiRef!.deleteProduct("prod-del-1")
            : await apiRef!.deleteProducts(["prod-del-1"]);
        expect(resultado).toBe(true);
      });

      expect(
        mock.ordem.flatMap((c) => (c.tipo === "copy" ? [c.from] : [])).sort(),
      ).toEqual(["produto-atual.jpg", "variacao-atual.jpg"]);
      expect(mock.produtosNoBanco[0].imagem_url).toMatch(
        /backup\/produto-atual_/,
      );
      expect(mock.variacaoNoBanco.image_url).toBe(variacaoAtual);
      expect(
        mock.ordem.some(
          (c) => c.tipo === "update" && c.tabela === "product_variants",
        ),
      ).toBe(false);
    },
  );

  it("lote com lista desatualizada preserva a data da exclusão feita em outro aparelho", async () => {
    mock.rpcRowsAdmin = [produtoComDuasImagens, produtoSemImagens];
    await montarECarregar();
    const dataOriginal = "2026-01-02T10:00:00.000Z";
    mock.produtosNoBanco[1].deleted_at = dataOriginal;
    mock.produtosNoBanco[1].ativo = false;

    await act(async () => {
      await apiRef!.deleteProducts(["prod-del-2", "prod-del-1"]);
    });

    expect(mock.produtosNoBanco[1].deleted_at).toBe(dataOriginal);
    expect(mock.toastSuccess).not.toHaveBeenCalled();
    expect(mock.toastError).toHaveBeenCalledWith(
      expect.stringMatching(/não foi excluído/i),
    );
  });

  it.each([
    "restauração",
    "edição",
    "edição só da capa",
    "edição só da galeria",
  ])(
    "backup atrasado não regrava URLs após %s no outro aparelho",
    async (mudanca) => {
      await montarECarregar();
      const fotoNova = produtoComDuasImagens.imagem_urls[0].replace(
        "foto1",
        "nova",
      );
      let concluir!: () => void;
      const copia = new Promise<{ error: null }>((resolve) => {
        concluir = () => resolve({ error: null });
      });
      mock.resultadoMove = () => copia;

      await act(async () => {
        expect(await apiRef!.deleteProduct("prod-del-1")).toBe(true);
      });
      expect(mock.ordem.some((c) => c.tipo === "copy")).toBe(true);
      if (mudanca === "restauração") {
        mock.produtosNoBanco[0].deleted_at = null;
      } else {
        if (mudanca !== "edição só da capa") {
          mock.produtosNoBanco[0].imagem_urls = [fotoNova];
        }
        if (mudanca !== "edição só da galeria") {
          mock.produtosNoBanco[0].imagem_url = fotoNova;
        }
        if (mudanca === "edição") mock.variacaoNoBanco.image_url = fotoNova;
      }
      const fotos = mock.produtosNoBanco[0].imagem_urls;
      const capa = mock.produtosNoBanco[0].imagem_url;
      const variante = mock.variacaoNoBanco.image_url;

      await act(async () => concluir());

      expect(mock.produtosNoBanco[0].imagem_urls).toEqual(fotos);
      expect(mock.produtosNoBanco[0].imagem_url).toBe(capa);
      expect(mock.variacaoNoBanco.image_url).toBe(variante);
    },
  );

  it("soft-delete no banco acontece ANTES de mover qualquer mídia para backup/", async () => {
    await montarECarregar();

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-del-1");
    });

    expect(resultado).toBe(true);
    expect(mock.toastSuccess).toHaveBeenCalledWith("Produto removido");

    // A primeira chamada de toda a operação tem de ser o UPDATE em
    // `produtos` (o soft-delete) — nenhum `move` de Storage pode vir antes.
    expect(mock.ordem[0]).toMatchObject({
      tipo: "update",
      tabela: "produtos",
      id: "prod-del-1",
    });
    expect((mock.ordem[0] as any).payload).toMatchObject({
      ativo: false,
    });
    expect((mock.ordem[0] as any).payload.deleted_at).toBeTruthy();

    // As chamadas de `move` (mídia) só podem aparecer DEPOIS do índice 0.
    const indicesDeMove = mock.ordem
      .map((c, i) => (c.tipo === "copy" ? i : -1))
      .filter((i) => i >= 0);
    expect(indicesDeMove.length).toBeGreaterThan(0);
    expect(Math.min(...indicesDeMove)).toBeGreaterThan(0);
  });

  it("falha no soft-delete: NUNCA move mídia, e o rollback restaura o produto na lista", async () => {
    await montarECarregar();
    mock.resultadoUpdateProdutos = [{ error: { message: "conexão perdida" } }];

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-del-1");
    });

    expect(resultado).toBe(false);
    expect(mock.toastError).toHaveBeenCalledWith("Erro ao excluir produto");

    // Critério de aceite central da #99: se o UPDATE falha, nenhuma foto foi
    // movida — antes do conserto, o laço de backup rodava ANTES do UPDATE,
    // então uma falha aqui já deixava as imagens órfãs no Storage mesmo com
    // o produto de volta na listagem.
    const chamadasDeMove = mock.ordem.filter((c) => c.tipo === "copy");
    expect(chamadasDeMove).toHaveLength(0);

    // Rollback: o produto continua na lista local.
    expect(apiRef!.products.map((p) => p.id)).toContain("prod-del-1");
  });

  // Rede "pendurada" (conecta e não responde): sem prazo o UPDATE do
  // soft-delete nunca voltava, `deleteProduct` nunca devolvia e a tela ficava
  // em "Recarregando…" para sempre, sem dizer se excluiu. Estourou: devolve
  // `false`, o produto volta à lista e a frase NÃO afirma que falhou (o
  // servidor pode ter excluído): manda conferir a lista. Nenhuma foto é movida.
  it("UPDATE do soft-delete pendurado: passado o prazo devolve false, restaura o produto e manda conferir a lista", async () => {
    await montarECarregar();
    mock.updateProdutosPendurado = true;
    vi.useFakeTimers();

    let resultado: boolean | undefined | "pendente" = "pendente";
    await act(async () => {
      void apiRef!.deleteProduct("prod-del-1").then((r) => {
        resultado = r;
      });
      await vi.advanceTimersByTimeAsync(PRAZO_DE_GRAVAR_O_PRODUTO_MS - 1);
    });
    // Dentro do prazo: segue esperando, o produto já saiu da lista (otimista).
    expect(resultado).toBe("pendente");
    expect(apiRef!.products.map((p) => p.id)).not.toContain("prod-del-1");
    expect(mock.toastError).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(resultado).toBe(false);
    expect(mock.toastError).toHaveBeenCalledTimes(1);
    expect(mock.toastError).toHaveBeenCalledWith(
      MENSAGEM_PRODUTO_EXCLUSAO_SEM_RESPOSTA,
      expect.objectContaining({ duration: expect.any(Number) }),
    );
    expect(mock.toastSuccess).not.toHaveBeenCalled();
    expect(apiRef!.products.map((p) => p.id)).toContain("prod-del-1");
    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(0);
  });

  // Achado da revisão de contexto limpo (Trilha 1, #98/#99): o nome original
  // deste teste prometia provar que uma falha de mídia não desfaz o
  // soft-delete — mas `mock.resultadoMove` só simula uma falha "suave" (o
  // Storage responde `{ error }`), e `backupStorageFile` (useProducts.ts)
  // ENGOLE esse tipo de erro: registra em console.error e devolve a URL
  // ORIGINAL, nunca `null` nem uma exceção. Ou seja, mesmo o código ANTERIOR
  // à #99 (mídia antes do soft-delete, sem try/catch dedicado) chegava ao
  // mesmo resultado — `resultado === true`, `toastSuccess` chamado,
  // `toastError` não chamado, UPDATE de soft-delete presente — porque a
  // "falha" nunca vira uma exceção capaz de estourar o try/catch de nenhuma
  // das duas versões. Nenhuma das quatro asserções abaixo distingue antes de
  // depois.
  //
  // Renomeado para o que ele realmente prova: uma guarda de regressão de que
  // o comportamento atual (falha suave de Storage não impede o soft-delete
  // nem gera erro pro admin) continua valendo — não um teste que provaria a
  // ordem da #99 (essa prova já está no teste anterior, que compara índices
  // em `mock.ordem`).
  it("guarda de regressão: falha suave de Storage na fase de mídia não desfaz o soft-delete nem devolve erro ao admin", async () => {
    await montarECarregar();
    mock.resultadoMove = async () => ({
      error: { message: "Storage indisponível" },
    });

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProduct("prod-del-1");
    });

    // O soft-delete já tinha sido confirmado com sucesso — a falha de mídia
    // (best-effort, depois) não pode reverter isso nem virar "Erro ao
    // excluir produto" para o admin.
    expect(resultado).toBe(true);
    expect(mock.toastSuccess).toHaveBeenCalledWith("Produto removido");
    expect(mock.toastError).not.toHaveBeenCalled();
    expect(apiRef!.products.map((p) => p.id)).not.toContain("prod-del-1");

    // O soft-delete de fato rodou antes da falha de mídia.
    expect(
      mock.ordem.some(
        (c) =>
          c.tipo === "update" &&
          c.tabela === "produtos" &&
          c.id === "prod-del-1",
      ),
    ).toBe(true);
  });

  // A mídia é best-effort e roda DEPOIS do soft-delete confirmado e da lista
  // atualizada. Antes, `deleteProduct` aguardava o backup (Storage + UPDATEs
  // sem prazo): se uma chamada ficasse sem resposta, a função nunca devolvia
  // e a tela de produtos ficava em "atualizando" — ao excluir o último
  // produto, nunca chegava ao estado vazio.
  it("backup das fotos PENDURADO: a exclusão já devolve true, atualiza a lista e avisa 'Produto removido'", async () => {
    await montarECarregar();
    mock.resultadoMove = () => new Promise<never>(() => {});

    let resultado: boolean | undefined | "pendente" = "pendente";
    await act(async () => {
      void apiRef!.deleteProduct("prod-del-1").then((r) => {
        resultado = r;
      });
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(resultado).toBe(true);
    expect(mock.toastSuccess).toHaveBeenCalledWith("Produto removido");
    expect(mock.toastError).not.toHaveBeenCalled();
    expect(mock.fetchProductsContext).toHaveBeenCalled();
    expect(apiRef!.products.map((p) => p.id)).not.toContain("prod-del-1");
    // O backup foi disparado (a ordem soft-delete -> mídia continua), só não
    // é esperado.
    expect(mock.ordem[0]).toMatchObject({ tipo: "update", tabela: "produtos" });
    expect(mock.ordem.some((c) => c.tipo === "copy")).toBe(true);
  });

  it("backup que REJEITA (Storage ou UPDATE de mídia): não vira 'Erro ao excluir produto' nem promessa rejeitada solta", async () => {
    const naoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => naoTratadas.push(motivo);
    process.on("unhandledRejection", ouvir);
    try {
      await montarECarregar();
      mock.resultadoMove = async () => {
        throw new Error("Storage derrubou a conexão");
      };
      mock.updateDeMidiaRejeita = true;

      let resultado: boolean | undefined;
      await act(async () => {
        resultado = await apiRef!.deleteProduct("prod-del-1");
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(resultado).toBe(true);
      expect(mock.toastSuccess).toHaveBeenCalledWith("Produto removido");
      expect(mock.toastError).not.toHaveBeenCalled();
      expect(apiRef!.products.map((p) => p.id)).not.toContain("prod-del-1");
      // A falha só fica registrada no console, nada escapa.
      expect(consoleErrorSpy).toHaveBeenCalled();
      expect(naoTratadas).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvir);
    }
  });

  it("produto sem imagens não escreve imagem_urls/imagem_url à toa", async () => {
    mock.rpcRowsAdmin = [produtoSemImagens];
    await montarECarregar();

    await act(async () => {
      await apiRef!.deleteProduct("prod-del-2");
    });

    // Sem imagens para mover, a fase de mídia não tem nada a fazer — o único
    // UPDATE em `produtos` é o soft-delete, sem um segundo UPDATE zerando
    // imagem_urls/imagem_url à toa (o que o código antigo fazia sempre,
    // mesmo sem imagem nenhuma).
    const updatesEmProdutos = mock.ordem.filter(
      (c) => c.tipo === "update" && c.tabela === "produtos",
    );
    expect(updatesEmProdutos).toHaveLength(1);
    expect((updatesEmProdutos[0] as any).payload.imagem_urls).toBeUndefined();

    expect(mock.ordem.filter((c) => c.tipo === "copy")).toHaveLength(0);
  });

  it("os dois backups de imagem rodam em paralelo (Promise.all), não em sequência", async () => {
    await montarECarregar();

    const pendentes = new Map<string, () => void>();
    mock.resultadoMove = () =>
      new Promise((resolve) => {
        // Cada chamada de move() pendura sua própria resolução — se o
        // código ainda usasse `for...of` com `await` sequencial, a SEGUNDA
        // chamada de move() só apareceria em `ordem` depois que a primeira
        // resolvesse. Com Promise.all, as duas aparecem antes de qualquer
        // uma resolver.
        pendentes.set(`resolver-${pendentes.size}`, () =>
          resolve({ error: null }),
        );
      });

    // A exclusão não espera o backup. Deixa as leituras do dublê
    // terminarem sem resolver nenhuma cópia antes de inspecionar a ordem.
    await act(async () => {
      await apiRef!.deleteProduct("prod-del-1");
    });

    try {
      const chamadasDeMovePendentes = mock.ordem.filter(
        (c) => c.tipo === "copy",
      );
      // As DUAS chamadas de move (uma por imagem) já foram disparadas, mesmo
      // com nenhuma delas ainda resolvida — só um Promise.all alcança isso.
      expect(chamadasDeMovePendentes).toHaveLength(2);
    } finally {
      // SEMPRE drena os resolvers pendentes, mesmo se a asserção acima
      // falhar (RED, antes do conserto) — senão `promessaDelete` fica presa
      // para sempre e vaza um `act()` aberto para o próximo teste do
      // arquivo (foi exatamente isso que aconteceu na primeira versão deste
      // arquivo: o teste seguinte quebrava com "Cannot read properties of
      // undefined" porque este aqui nunca soltava o `act()`). Roda um número
      // FIXO de rodadas, sem sair cedo quando `pendentes` estiver vazio no
      // meio do caminho: no código ANTIGO (sequencial) a segunda/terceira
      // chamada de move() só nasce alguns microtasks DEPOIS da anterior
      // resolver — sair no primeiro "vazio" corta o dreno antes dela
      // aparecer e trava `promessaDelete` para sempre (foi o que aconteceu
      // na segunda versão: "Test timed out in 5000ms").
      for (let rodada = 0; rodada < 15; rodada++) {
        const pendentesAgora = [...pendentes.values()];
        pendentes.clear();
        for (const resolver of pendentesAgora) resolver();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      }
    }
  });

  it("falha no backup de uma foto é logada sem mudar o endereço da variação", async () => {
    await montarECarregar();
    mock.resultadoMove = async () => ({
      error: { message: "Storage indisponível" },
    });

    await act(async () => {
      await apiRef!.deleteProduct("prod-del-1");
    });

    const updatesEmVariantes = mock.ordem.filter(
      (c) => c.tipo === "update" && c.tabela === "product_variants",
    );
    expect(updatesEmVariantes).toHaveLength(0);
    expect(mock.variacaoNoBanco.image_url).toBe(
      produtoComDuasImagens.product_variants[0].image_url,
    );
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("Error copying file"),
      { message: "Storage indisponível" },
      "variante1.jpg",
      expect.stringContaining("backup/variante1_"),
    );
  });
});

describe("useProducts.deleteProducts (lote) — #99 mesma ordem do unitário", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let apiRef: ApiUseProducts | undefined;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mock.fetchProductsContext.mockResolvedValue(undefined);
    mock.ordem.length = 0;
    mock.resultadoUpdateProdutos.length = 0;
    mock.updateDeMidiaRejeita = false;
    mock.resultadoMove = async () => ({ error: null });
    mock.rpcRowsAdmin = [produtoComDuasImagens, produtoSemImagens];
    apiRef = undefined;
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    consoleErrorSpy.mockRestore();
  });

  async function montarECarregar() {
    await act(async () => {
      raiz.render(
        <Sonda
          onReady={(api) => {
            apiRef = api;
          }}
        />,
      );
    });
    mock.produtosNoBanco = mock.rpcRowsAdmin.map((produto) => ({
      ...produto,
      deleted_at: null,
      imagem_url: produto.imagem_urls[0] ?? null,
    }));
    mock.variacaoNoBanco = { ...mock.rpcRowsAdmin[0].product_variants[0] };
    await act(async () => {
      await apiRef!.loadProducts(0, 10);
    });
  }

  it("soft-delete de cada produto acontece ANTES de mover a mídia daquele produto — mesmo defeito da #99, 90 linhas abaixo", async () => {
    await montarECarregar();

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProducts(["prod-del-1"]);
    });

    expect(resultado).toBe(true);

    // A primeira chamada de toda a operação tem de ser o UPDATE em
    // `produtos` (o soft-delete) — nenhum `move` de Storage pode vir antes.
    // Antes do conserto, as linhas 926-957 (mídia) rodavam ANTES do UPDATE
    // com `imagem_urls` — exatamente o defeito da #99, sem chamador nenhum
    // até hoje.
    expect(mock.ordem[0]).toMatchObject({
      tipo: "update",
      tabela: "produtos",
      id: "prod-del-1",
    });
    expect((mock.ordem[0] as any).payload).toMatchObject({ ativo: false });
    expect((mock.ordem[0] as any).payload.imagem_urls).toBeUndefined();

    const indicesDeMove = mock.ordem
      .map((c, i) => (c.tipo === "copy" ? i : -1))
      .filter((i) => i >= 0);
    expect(indicesDeMove.length).toBeGreaterThan(0);
    expect(Math.min(...indicesDeMove)).toBeGreaterThan(0);
  });

  it("falha no soft-delete de um produto do lote NUNCA move mídia, e o rollback restaura o lote inteiro", async () => {
    await montarECarregar();
    mock.resultadoUpdateProdutos = [{ error: { message: "conexão perdida" } }];

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProducts(["prod-del-1", "prod-del-2"]);
    });

    expect(resultado).toBe(false);
    expect(mock.toastError).toHaveBeenCalledWith("Erro ao excluir produtos");

    // O primeiro produto do lote já falha no soft-delete — nenhuma foto foi
    // movida para nenhum dos dois produtos.
    const chamadasDeMove = mock.ordem.filter((c) => c.tipo === "copy");
    expect(chamadasDeMove).toHaveLength(0);

    expect(apiRef!.products.map((p) => p.id)).toContain("prod-del-1");
    expect(apiRef!.products.map((p) => p.id)).toContain("prod-del-2");
  });

  it("lote de UM produto so: o aviso fala no singular ('1 produto removido')", async () => {
    await montarECarregar();

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProducts(["prod-del-1"]);
    });

    expect(resultado).toBe(true);
    expect(mock.toastSuccess).toHaveBeenCalledWith("1 produto removido");
    expect(mock.toastSuccess).not.toHaveBeenCalledWith("1 produtos removidos");
  });

  // Mesma regra do unitário: o backup da mídia é best-effort e NÃO segura o
  // lote. Antes, `deleteProducts` aguardava o backup de cada produto DENTRO do
  // laço — um backup pendurado parava o lote no meio (os demais produtos nem
  // eram excluídos) e a tela ficava em "atualizando" para sempre.
  it("backup das fotos PENDURADO: o lote exclui TODOS os produtos, atualiza a lista e devolve true", async () => {
    await montarECarregar();
    mock.resultadoMove = () => new Promise<never>(() => {});

    let resultado: boolean | undefined | "pendente" = "pendente";
    await act(async () => {
      void apiRef!.deleteProducts(["prod-del-1", "prod-del-2"]).then((r) => {
        resultado = r;
      });
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(resultado).toBe(true);
    expect(mock.toastSuccess).toHaveBeenCalledWith("2 produtos removidos");
    expect(mock.toastError).not.toHaveBeenCalled();
    expect(mock.fetchProductsContext).toHaveBeenCalled();
    // Os DOIS soft-deletes aconteceram, mesmo com o backup do primeiro preso.
    const softDeletes = mock.ordem.filter(
      (c) =>
        c.tipo === "update" &&
        c.tabela === "produtos" &&
        (c as any).payload.deleted_at,
    );
    expect(softDeletes.map((c: any) => c.id)).toEqual([
      "prod-del-1",
      "prod-del-2",
    ]);
  });

  it("backup que REJEITA no lote: não vira 'Erro ao excluir produtos' nem promessa rejeitada solta", async () => {
    const naoTratadas: unknown[] = [];
    const ouvir = (motivo: unknown) => naoTratadas.push(motivo);
    process.on("unhandledRejection", ouvir);
    try {
      await montarECarregar();
      mock.resultadoMove = async () => {
        throw new Error("Storage derrubou a conexão");
      };
      mock.updateDeMidiaRejeita = true;

      let resultado: boolean | undefined;
      await act(async () => {
        resultado = await apiRef!.deleteProducts(["prod-del-1", "prod-del-2"]);
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(resultado).toBe(true);
      expect(mock.toastSuccess).toHaveBeenCalledWith("2 produtos removidos");
      expect(mock.toastError).not.toHaveBeenCalled();
      expect(naoTratadas).toEqual([]);
    } finally {
      process.off("unhandledRejection", ouvir);
    }
  });

  it("lote com sucesso: mídia depois do soft-delete de CADA produto, best-effort", async () => {
    await montarECarregar();

    let resultado: boolean | undefined;
    await act(async () => {
      resultado = await apiRef!.deleteProducts(["prod-del-1", "prod-del-2"]);
    });

    expect(resultado).toBe(true);
    expect(mock.toastSuccess).toHaveBeenCalledWith("2 produtos removidos");

    const updatesEmProdutos = mock.ordem.filter(
      (c) => c.tipo === "update" && c.tabela === "produtos",
    );
    // prod-del-1 tem imagens: 1 UPDATE de soft-delete + 1 UPDATE de mídia
    // (imagem_urls). prod-del-2 não tem imagens: só o soft-delete — sem um
    // segundo UPDATE zerando imagem_urls/imagem_url à toa.
    expect(updatesEmProdutos).toHaveLength(3);

    const updatesDoProd2 = updatesEmProdutos.filter(
      (c: any) => c.id === "prod-del-2",
    );
    expect(updatesDoProd2).toHaveLength(1);
    expect((updatesDoProd2[0] as any).payload.imagem_urls).toBeUndefined();
  });
  // Lote 793: excluir produto copiava para backup/ a foto da galeria mais uma
  // vez POR VARIAÇÃO que a usava (a variação guarda o MESMO endereço). O
  // backup da galeria já cobre essa foto; a da variação que não está na
  // galeria continua ganhando a sua cópia, uma vez só.
  it("foto da variação que já é da galeria (ou repetida entre variações) é copiada uma vez só", async () => {
    await montarECarregar();
    const [foto1, foto2] = produtoComDuasImagens.imagem_urls;
    const soDaVariacao = produtoComDuasImagens.product_variants[0].image_url;
    mock.variacoesNoBanco = [
      { id: "v1", product_id: "prod-del-1", image_url: foto1 },
      { id: "v2", product_id: "prod-del-1", image_url: foto1 },
      { id: "v3", product_id: "prod-del-1", image_url: soDaVariacao },
      { id: "v4", product_id: "prod-del-1", image_url: soDaVariacao },
      { id: "v5", product_id: "prod-del-1", image_url: null },
    ];

    await act(async () => {
      await apiRef!.deleteProduct("prod-del-1");
    });

    const copiadas = mock.ordem
      .filter((c) => c.tipo === "copy")
      .map((c: any) => c.from)
      .sort();
    expect(copiadas).toEqual(
      [foto1, foto2, soDaVariacao]
        .map((url) => url.split("/public/products/")[1])
        .sort(),
    );
  });
});
