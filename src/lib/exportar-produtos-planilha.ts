import { dataLocal } from "@/lib/data-local-csv";
import { hojeEmSaoPaulo } from "@/lib/financeiro";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import type { Product } from "@/types";

export type CelulaDoProduto = string | number;
export async function lerCatalogoInteiro(
  lerPagina: (
    pagina: number,
  ) => Promise<{ products: Product[]; total: number }>,
): Promise<Product[]> {
  const produtos: Product[] = [];
  const ids = new Set<string>();
  let total: number | undefined;
  for (let pagina = 0; ; pagina++) {
    const resposta = await lerPagina(pagina);
    total ??= resposta.total;
    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      total !== resposta.total ||
      (resposta.products.length === 0 && produtos.length < total)
    ) {
      throw new Error("O catálogo mudou durante a leitura. Tente novamente.");
    }
    for (const produto of resposta.products) {
      if (!produto.id || ids.has(produto.id))
        throw new Error("O catálogo mudou durante a leitura. Tente novamente.");
      ids.add(produto.id);
      produtos.push(produto);
    }
    if (produtos.length === total) return produtos;
    if (produtos.length > total)
      throw new Error("Não foi possível conferir o catálogo.");
  }
}

interface OpcoesDaPlanilha {
  conta: string;
  nomeLoja: string;
  comCustos: boolean;
  sinal: AbortSignal;
  podeContinuar: () => boolean;
}

export async function exportarProdutosPlanilha(
  opcoes: OpcoesDaPlanilha,
): Promise<"xlsx" | "csv" | "vazio"> {
  const [
    { supabase },
    { mapProductFromDB },
    { aguardarComPrazo, PRAZO_DA_CONSULTA_DO_PAINEL_MS },
    { sessaoAindaEhDoDono },
  ] = await Promise.all([
    import("@/lib/supabase"),
    import("@/lib/mappers"),
    import("@/lib/prazo-da-requisicao"),
    import("@/lib/sessao-ainda-e-do-dono"),
  ]);
  const conferir = async () => {
    const sessaoValida = await aguardarComPrazo(
      sessaoAindaEhDoDono(opcoes.conta),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      () => new Error("A sessão não respondeu."),
    );
    opcoes.sinal.throwIfAborted();
    if (!opcoes.podeContinuar() || !sessaoValida)
      throw new Error("A sessão mudou.");
  };
  const produtos = await lerCatalogoInteiro(async (pagina) => {
    await conferir();
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .rpc("get_admin_products_paged", {
            p_search: "",
            p_category: "all",
            p_status: "all",
            p_stock: "all",
            p_page: pagina,
            p_page_size: 200,
          })
          .abortSignal(opcoes.sinal),
      ),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      () => new Error("A leitura demorou demais."),
    );
    if (error) throw error;
    const resposta = data as { data: unknown[]; total_count: number } | null;
    if (
      !resposta ||
      !Array.isArray(resposta.data) ||
      resposta.total_count == null
    )
      throw new Error("Catálogo indisponível.");
    return {
      products: resposta.data.map(mapProductFromDB),
      total: Number(resposta.total_count),
    };
  });
  if (produtos.length === 0) {
    await conferir();
    return "vazio";
  }
  let formato: "xlsx" | "csv" = "xlsx";
  let blob: Blob;
  try {
    const { gerarXlsx } = await import("./planilha-xlsx");
    blob = new Blob(
      [gerarXlsx(linhasDosProdutos(produtos, opcoes.comCustos, "xlsx"))],
      {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    );
  } catch {
    formato = "csv";
    blob = new Blob([produtosEmCsv(produtos, opcoes.comCustos)], {
      type: "text/csv;charset=utf-8",
    });
  }
  await conferir();
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  const loja =
    opcoes.nomeLoja
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || "loja";
  link.download = `produtos-${loja}-${hojeEmSaoPaulo()}.${formato}`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return formato;
}

function numeroFinito(valor: unknown): number | undefined {
  return typeof valor === "number" && Number.isFinite(valor)
    ? valor === 0
      ? 0
      : valor
    : undefined;
}

export function produtosEmCsv(produtos: Product[], comCustos: boolean): string {
  const linhas = linhasDosProdutos(produtos, comCustos);
  const cabecalho = linhas[0];
  const conteudo = linhas
    .map((linha) =>
      linha
        .map((valor, i) => {
          if (typeof valor === "number") {
            if (!Number.isFinite(valor)) return '""';
            const normalizado = valor === 0 ? 0 : valor;
            const decimal =
              String(cabecalho.at(i)).includes("(R$)") ||
              cabecalho.at(i) === "Margem (%)";
            return (
              decimal ? normalizado.toFixed(2) : String(normalizado)
            ).replace(".", ",");
          }
          return `"${valor.replace(/"/g, '""')}"`;
        })
        .join(";"),
    )
    .join("\r\n");
  return `${String.fromCharCode(0xfeff)}${conteudo}`;
}

const COLUNAS_DE_CUSTO = ["Custo (R$)", "Lucro por unidade (R$)", "Margem (%)"];

/**
 * Só texto recebe apóstrofo: valores numéricos negativos continuam números.
 * Defesa do CSV, onde o Excel interpreta o conteúdo; no XLSX o inlineStr já é texto puro.
 */
function textoSeguro(valor: CelulaDoProduto): CelulaDoProduto {
  return typeof valor === "string" && /^[\t\r\n]|^\s*[=+@-]/.test(valor)
    ? `'${valor}`
    : valor;
}

/** `formato` padrão é "csv" (protegido): só o XLSX, que não executa texto, pede o dado cru. */
export function linhasDosProdutos(
  produtos: Product[],
  comCustos: boolean,
  formato: "xlsx" | "csv" = "csv",
): CelulaDoProduto[][] {
  const cabecalho = [
    "Código/SKU",
    "Nome",
    "Categoria",
    "Status",
    "Preço (R$)",
    "Preço original (R$)",
    ...(comCustos ? COLUNAS_DE_CUSTO : []),
    "Estoque",
    "Variante",
    "SKU da variante",
    "Variante ativa",
    "Código de barras",
    "Código de barras da variante",
    "Peso (kg)",
    "Largura (cm)",
    "Altura (cm)",
    "Comprimento (cm)",
    "Descrição",
    "Fotos",
    "Foto da variante",
    "Destaque",
    "Frete grátis",
    "Etiquetas",
    "Estoque mínimo",
    "ID do produto",
    "ID da variante",
    "Criado em",
    "Atualizado em",
  ];
  return [
    cabecalho,
    ...produtos.flatMap((p) => {
      const grade = p.variants ?? [];
      const estoqueBase = numeroFinito(p.stock);
      const mostrarBase =
        grade.length === 0 ||
        ((estoqueBase ?? 0) > 0 && !grade.some((v) => v.active));
      const variantes = mostrarBase ? [undefined, ...grade] : grade;
      return variantes.map((v) => {
        const preco = numeroFinito(v?.priceOverride ?? p.price);
        const precoOriginal =
          preco !== undefined
            ? precoDeVitrine({ price: preco, originalPrice: p.originalPrice })
                .precoOriginal
            : null;
        const custo = numeroFinito(p.costPrice);
        const lucro =
          preco !== undefined && custo !== undefined
            ? numeroFinito(Math.round((preco - custo) * 100) / 100)
            : undefined;
        const margem =
          lucro !== undefined && preco !== undefined && preco > 0
            ? numeroFinito(Math.round((lucro / preco) * 10000) / 100)
            : undefined;
        const estoqueLinha = v ? numeroFinito(v.stockIncrement) : estoqueBase;
        return [
          p.sku ?? "",
          p.name,
          p.category,
          !p.isActive
            ? "Oculto da loja"
            : (estoqueBase ?? 0) > 0
              ? "Em Operação"
              : "Esgotado",
          preco ?? "",
          precoOriginal ?? "",
          ...(comCustos ? [custo ?? "", lucro ?? "", margem ?? ""] : []),
          estoqueLinha ?? "",
          v ? `${v.name}: ${v.value}` : "",
          v?.sku ?? "",
          v ? (v.active ? "Sim" : "Não") : "",
          p.codigoBarras ?? "",
          v?.codigoBarras ?? "",
          numeroFinito(p.weightKg) ?? "",
          numeroFinito(p.widthCm) ?? "",
          numeroFinito(p.heightCm) ?? "",
          numeroFinito(p.lengthCm) ?? "",
          p.description,
          p.images
            .filter((url) => {
              try {
                return new URL(url).hostname !== "placehold.co";
              } catch {
                return true;
              }
            })
            .join("\n"),
          v?.imageUrl ?? "",
          p.isBestseller ? "Sim" : "Não",
          p.freeShipping ? "Sim" : "Não",
          p.tags?.join(", ") ?? "",
          numeroFinito(p.estoqueMinimo) ?? "",
          p.id,
          v?.id ?? "",
          formato === "csv" ? dataLocal(p.createdAt ?? "") : p.createdAt,
          formato === "csv"
            ? dataLocal(p.updatedAt ?? "")
            : (p.updatedAt ?? ""),
        ].map((celula) => (formato === "csv" ? textoSeguro(celula) : celula));
      });
    }),
  ];
}
