// @vitest-environment jsdom
//
// Achado 6:
// - Caso A: inverter SKU e/ou código de barras entre duas variações da mesma
//   grade (P <-> M) deve concluir no mesmo salvamento (sem bloqueio no blur e
//   sem colisão 23505 no loop linha a linha da RPC).
// - Caso B: excluir uma variação e mover o código de barras dela para o
//   produto-pai deve concluir no mesmo salvamento (liberando a variação antes
//   do UPDATE de `produtos.codigo_barras`); se a variação tiver vendas e for
//   recusada por FK, o código não é movido para o pai.
// - Controle: código em outro produto (ou em variação desconhecida da tela)
//   continua bloqueado.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const banco = vi.hoisted(() => ({
  produto: {} as Record<string, any>,
  variacoes: [] as Record<string, any>[],
  outrasVariacoes: [] as Record<string, any>[],
  recusadasPorFk: [] as string[],
  chamadasRpcGrade: [] as any[],
  versao: 0,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ isAdmin: true, user: { id: "lojista-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    products: [],
    loadingProducts: false,
    fetchProducts: banco.refresh,
    config: { shippingCoverage: "national" },
  }),
}));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: vi.fn() }));
vi.mock("sonner", () => ({
  toast: {
    error: banco.toastError,
    success: banco.toastSuccess,
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

function avancarVersao() {
  banco.produto.ultima_atualizacao = `2026-12-10T15:00:0${++banco.versao}.123456+00:00`;
}

// Dublê que reproduz a ordem real da RPC `salvar_produto_com_grade` (migration
// 20261395100000) e os índices únicos NÃO deferidos + gatilho de código de
// barras entre produto e variação (migration 20261347000000).
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    rpc: async (nome: string, parametros: any) => {
      if (nome === "buscar_por_codigo_barras") {
        const codigo = parametros.p_codigo as string;
        if (banco.produto.codigo_barras === codigo) {
          return {
            data: {
              encontrado: true,
              origem: "produto",
              codigo,
              produto: {
                id: banco.produto.id,
                nome: banco.produto.nome,
                ativo: true,
                preco_venda: banco.produto.preco_venda,
                estoque: banco.produto.estoque,
                imagem: null,
                codigo_barras: codigo,
                tem_variantes: banco.variacoes.length > 0,
              },
              variante: null,
              preco: banco.produto.preco_venda,
              estoque: banco.produto.estoque,
              variacoes: [],
            },
            error: null,
          };
        }
        const todas = [...banco.variacoes, ...banco.outrasVariacoes];
        const achada = todas.find((v) => v.codigo_barras === codigo);
        if (achada) {
          return {
            data: {
              encontrado: true,
              origem: "variante",
              codigo,
              produto: {
                id: achada.product_id,
                nome: achada.product_name ?? banco.produto.nome,
                ativo: true,
                preco_venda: banco.produto.preco_venda,
                estoque: banco.produto.estoque,
                imagem: null,
                codigo_barras: null,
                tem_variantes: true,
              },
              variante: {
                variant_id: achada.id,
                nome: achada.name,
                valor: achada.value,
                preco_proprio: achada.price_override ?? null,
                estoque: achada.stock_increment,
                ativa: achada.active,
                imagem: null,
              },
              preco: achada.price_override ?? banco.produto.preco_venda,
              estoque: achada.stock_increment,
              variacoes: [],
            },
            error: null,
          };
        }
        return {
          data: {
            encontrado: false,
            origem: null,
            codigo: "",
            produto: null,
            variante: null,
            preco: null,
            estoque: null,
            variacoes: [],
          },
          error: null,
        };
      }

      if (nome !== "salvar_produto_com_grade") {
        throw new Error(`RPC inesperada: ${nome}`);
      }
      banco.chamadasRpcGrade.push(structuredClone(parametros));

      if (
        parametros.p_base_atualizado_em !== null &&
        parametros.p_base_atualizado_em !== banco.produto.ultima_atualizacao
      ) {
        return { data: null, error: { code: "PRD01" } };
      }

      // Simulação transacional: trabalha em cópias e só comita ao final.
      const produtoTmp = structuredClone(banco.produto);
      let variacoesTmp = structuredClone(banco.variacoes);

      // Passo 1 da RPC: UPDATE produtos (antes de DELETE em product_variants!)
      if (
        parametros.p_produto &&
        Object.keys(parametros.p_produto).length > 0
      ) {
        const novoCodigo = parametros.p_produto.codigo_barras;
        if (
          typeof novoCodigo === "string" &&
          novoCodigo.trim() !== "" &&
          [...variacoesTmp, ...banco.outrasVariacoes].some(
            (v) => v.codigo_barras === novoCodigo,
          )
        ) {
          return {
            data: null,
            error: {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "product_variants_codigo_barras_unico"',
            },
          };
        }
        Object.assign(produtoTmp, parametros.p_produto);
      }

      // Passo 2 da RPC: DELETE de p_apagar
      const apagadas: string[] = [];
      const recusadas: string[] = [];
      for (const idApagar of parametros.p_apagar as string[]) {
        if (banco.recusadasPorFk.includes(idApagar)) {
          recusadas.push(idApagar);
          continue;
        }
        const antes = variacoesTmp.length;
        variacoesTmp = variacoesTmp.filter((v) => v.id !== idApagar);
        if (variacoesTmp.length < antes) apagadas.push(idApagar);
      }

      // Passo 3 da RPC: loop linha a linha em p_variantes com índices únicos imediatos.
      for (const item of parametros.p_variantes as any[]) {
        const todas = [...variacoesTmp, ...banco.outrasVariacoes];
        if (
          item.sku &&
          todas.some((v) => v.id !== item.id && v.sku === item.sku)
        ) {
          return {
            data: null,
            error: {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "product_variants_sku_key"',
            },
          };
        }
        if (
          item.codigo_barras &&
          (produtoTmp.codigo_barras === item.codigo_barras ||
            todas.some(
              (v) => v.id !== item.id && v.codigo_barras === item.codigo_barras,
            ))
        ) {
          return {
            data: null,
            error: {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "product_variants_codigo_barras_unico"',
            },
          };
        }
        if (item.id) {
          const alvo = variacoesTmp.find((v) => v.id === item.id);
          if (!alvo) return { data: null, error: { code: "PRD01" } };
          Object.assign(alvo, {
            name: item.name,
            value: item.value,
            sku: item.sku,
            codigo_barras: item.codigo_barras,
            price_override: item.price_override,
            active: item.active,
            image_url: item.image_url,
            ...("stock_increment" in item
              ? { stock_increment: item.stock_increment }
              : {}),
          });
        } else {
          variacoesTmp.push({
            id: `v-nova-${variacoesTmp.length + 1}`,
            product_id: produtoTmp.id,
            ...item,
          });
        }
      }

      banco.produto = produtoTmp;
      banco.variacoes = variacoesTmp;
      avancarVersao();
      return {
        data: {
          ultima_atualizacao: banco.produto.ultima_atualizacao,
          apagadas,
          recusadas,
        },
        error: null,
      };
    },
    from: (tabela: string) => {
      if (tabela === "product_variants") {
        return {
          select: () => ({
            eq: () =>
              Object.assign(
                Promise.resolve({
                  data: structuredClone(banco.variacoes),
                  error: null,
                }),
                {
                  in: async (_: string, ids: string[]) => ({
                    data: structuredClone(
                      banco.variacoes.filter((v) => ids.includes(v.id)),
                    ),
                    error: null,
                  }),
                },
              ),
            in: async (coluna: string, valores: string[]) => ({
              data: structuredClone(
                [...banco.variacoes, ...banco.outrasVariacoes]
                  .filter((v) => valores.includes(Reflect.get(v, coluna)))
                  .map((v) => ({
                    ...v,
                    produtos: {
                      nome: v.product_name ?? banco.produto.nome,
                      deleted_at: null,
                    },
                  })),
              ),
              error: null,
            }),
          }),
        };
      }
      if (tabela !== "vw_produtos_admin") {
        throw new Error(`Tabela inesperada: ${tabela}`);
      }
      return {
        select: () => {
          const consulta = {
            eq: () => consulta,
            is: () => consulta,
            single: async () => ({
              data: structuredClone(banco.produto),
              error: null,
            }),
            maybeSingle: async () => ({
              data: structuredClone(banco.produto),
              error: null,
            }),
          };
          return consulta;
        },
      };
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let host: HTMLDivElement;

async function digitar(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  expect(campo).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
  });
}

async function sairDoCampo(id: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  expect(campo).not.toBeNull();
  await act(async () => {
    campo.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    campo.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
  });
}

function botaoPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")]
    .filter((b) => b.textContent?.trim() === texto)
    .at(-1) as HTMLButtonElement | undefined;
}

async function clicar(texto: string) {
  const botao = botaoPorTexto(texto);
  expect(botao).toBeDefined();
  expect(botao!.disabled).toBe(false);
  await act(async () => {
    botao!.click();
    await new Promise((r) => setTimeout(r, 50));
  });
}

async function montar() {
  const { AdminProductFormView } = await import(
    "@/views/admin/AdminProductFormView"
  );
  await act(async () => {
    raiz.render(
      <AdminProductFormView
        productId="p-1"
        onNavigate={vi.fn()}
        onSetDirty={vi.fn()}
        userId="lojista-1"
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
}

async function abrirEdicaoDaVariacao(valor: string) {
  const botao = host.querySelector<HTMLButtonElement>(
    `[aria-label="Editar variação ${valor}"]`,
  );
  expect(botao).not.toBeNull();
  await act(async () => {
    botao!.click();
  });
}

async function excluirVariacaoDaTela(valor: string) {
  const lixeira = host.querySelector<HTMLButtonElement>(
    `[aria-label="Excluir variação ${valor}"]`,
  );
  expect(lixeira).not.toBeNull();
  await act(async () => {
    lixeira!.click();
  });
  await clicar("Excluir Variante");
}

beforeEach(() => {
  vi.clearAllMocks();
  banco.versao = 0;
  banco.recusadasPorFk = [];
  banco.chamadasRpcGrade = [];
  banco.outrasVariacoes = [];
  banco.produto = {
    id: "p-1",
    nome: "Camiseta Básica",
    descricao: "Algodão",
    preco_venda: 50,
    estoque: 10,
    categoria: "Geral",
    ativo: true,
    codigo_barras: null,
    imagem_urls: [],
    ultima_atualizacao: "2026-12-10T15:00:00.123456+00:00",
  };
  banco.variacoes = [
    {
      id: "v-p",
      product_id: "p-1",
      name: "Tamanho",
      value: "P",
      sku: "CAM-M",
      codigo_barras: "7890000000002",
      stock_increment: 4,
      price_override: null,
      active: true,
    },
    {
      id: "v-m",
      product_id: "p-1",
      name: "Tamanho",
      value: "M",
      sku: "CAM-P",
      codigo_barras: "7890000000001",
      stock_increment: 6,
      price_override: null,
      active: true,
    },
  ];
  banco.refresh.mockResolvedValue(undefined);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  localStorage.clear();
  sessionStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});

afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe("troca de SKU/código de barras na grade e migração para o produto-pai", () => {
  it("Caso A: inverte SKU e código de barras entre P e M em um único salvamento atômico", async () => {
    await montar();

    // Edita P: coloca SKU e código de barras que ainda pertencem a M no banco.
    await abrirEdicaoDaVariacao("P");
    await digitar("variant-sku", "CAM-P");
    await digitar("variant-codigo-barras", "7890000000001");
    await sairDoCampo("variant-codigo-barras");
    expect(document.body.textContent).not.toContain("Este código já está em");
    await clicar("Salvar variação");

    // Enquanto M ainda tem o mesmo código na tela, o botão Salvar fica bloqueado.
    expect(botaoPorTexto("Salvar alterações")!.disabled).toBe(true);

    // Edita M: coloca SKU e código de barras que antes estavam em P.
    await abrirEdicaoDaVariacao("M");
    await digitar("variant-sku", "CAM-M");
    await digitar("variant-codigo-barras", "7890000000002");
    await sairDoCampo("variant-codigo-barras");
    expect(document.body.textContent).not.toContain("Este código já está em");
    await clicar("Salvar variação");

    await clicar("Salvar alterações");

    expect(banco.toastError).not.toHaveBeenCalled();
    expect(banco.toastSuccess).toHaveBeenCalledWith("Produto atualizado!");
    expect(banco.chamadasRpcGrade).toHaveLength(1);
    // Passo de limpeza prependido na mesma transação, sem tocar no estoque.
    const enviadas = banco.chamadasRpcGrade[0].p_variantes as any[];
    expect(enviadas.slice(0, 2)).toEqual([
      expect.objectContaining({ id: "v-p", sku: null, codigo_barras: null }),
      expect.objectContaining({ id: "v-m", sku: null, codigo_barras: null }),
    ]);
    expect(enviadas[0]).not.toHaveProperty("stock_increment");
    expect(enviadas[1]).not.toHaveProperty("stock_increment");
    expect(banco.variacoes).toEqual([
      expect.objectContaining({
        id: "v-p",
        sku: "CAM-P",
        codigo_barras: "7890000000001",
        stock_increment: 4,
      }),
      expect.objectContaining({
        id: "v-m",
        sku: "CAM-M",
        codigo_barras: "7890000000002",
        stock_increment: 6,
      }),
    ]);
  });

  it("Caso B: exclui variação única e move o código de barras dela para o produto-pai no mesmo salvamento", async () => {
    banco.variacoes = [
      {
        id: "v-u",
        product_id: "p-1",
        name: "Tamanho",
        value: "Único",
        sku: "CAM-U",
        codigo_barras: "7890000000001",
        stock_increment: 5,
        price_override: null,
        active: true,
      },
    ];
    await montar();

    await excluirVariacaoDaTela("Único");
    await digitar("product-codigo-barras", "7890000000001");
    await sairDoCampo("product-codigo-barras");
    expect(document.body.textContent).not.toContain("Este código já está em");

    await clicar("Salvar alterações");

    expect(banco.toastError).not.toHaveBeenCalled();
    expect(banco.toastSuccess).toHaveBeenCalledWith("Produto atualizado!");
    expect(banco.chamadasRpcGrade).toHaveLength(2);
    expect(banco.chamadasRpcGrade[0].p_produto).not.toHaveProperty(
      "codigo_barras",
    );
    expect(banco.chamadasRpcGrade[0].p_apagar).toEqual(["v-u"]);
    expect(banco.chamadasRpcGrade[1]).toMatchObject({
      p_base_atualizado_em: "2026-12-10T15:00:01.123456+00:00",
      p_produto: { codigo_barras: "7890000000001" },
      p_variantes: [],
      p_apagar: [],
    });
    expect(banco.variacoes).toEqual([]);
    expect(banco.produto.codigo_barras).toBe("7890000000001");
  });

  it("Caso B (ordem inversa): colar o código no produto-pai antes de excluir a variação limpa o erro assim que ela é excluída", async () => {
    banco.variacoes = [
      {
        id: "v-u",
        product_id: "p-1",
        name: "Tamanho",
        value: "Único",
        sku: null,
        codigo_barras: "7890000000001",
        stock_increment: 5,
        price_override: null,
        active: true,
      },
    ];
    await montar();

    await digitar("product-codigo-barras", "7890000000001");
    await sairDoCampo("product-codigo-barras");
    expect(botaoPorTexto("Salvar alterações")!.disabled).toBe(true);

    await excluirVariacaoDaTela("Único");
    expect(document.body.textContent).not.toContain("Este código já está em");
    expect(botaoPorTexto("Salvar alterações")!.disabled).toBe(false);

    await clicar("Salvar alterações");
    expect(banco.variacoes).toEqual([]);
    expect(banco.produto.codigo_barras).toBe("7890000000001");
  });

  it("Caso B com variação vendida recusada por FK: não tenta gravar o código no produto-pai e devolve a variação à tela", async () => {
    banco.variacoes = [
      {
        id: "v-u",
        product_id: "p-1",
        name: "Tamanho",
        value: "Único",
        sku: null,
        codigo_barras: "7890000000001",
        stock_increment: 5,
        price_override: null,
        active: true,
      },
    ];
    banco.recusadasPorFk = ["v-u"];
    await montar();

    await excluirVariacaoDaTela("Único");
    await digitar("product-codigo-barras", "7890000000001");
    await sairDoCampo("product-codigo-barras");
    await clicar("Salvar alterações");

    expect(banco.chamadasRpcGrade).toHaveLength(1);
    expect(banco.produto.codigo_barras).toBeNull();
    expect(banco.variacoes).toHaveLength(1);
    expect(banco.variacoes[0].codigo_barras).toBe("7890000000001");
  });

  it("controle: variação de outro produto (ou criada em outro aparelho) continua bloqueada", async () => {
    banco.outrasVariacoes = [
      {
        id: "v-outro-aparelho",
        product_id: "p-1",
        product_name: "Camiseta Básica",
        name: "Tamanho",
        value: "GG",
        sku: "CAM-GG",
        codigo_barras: "7890000000099",
        stock_increment: 2,
        price_override: null,
        active: true,
      },
    ];
    await montar();

    await abrirEdicaoDaVariacao("P");
    await digitar("variant-codigo-barras", "7890000000099");
    await sairDoCampo("variant-codigo-barras");

    expect(document.body.textContent).toContain(
      "Este código já está em Camiseta Básica, variação Tamanho: GG",
    );
  });
});
