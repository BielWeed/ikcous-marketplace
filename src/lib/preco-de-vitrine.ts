// Sem `import` de `@/types` DE PROPÓSITO: esta regra também roda na borda (a
// prévia do link, `src/hospedagem/precoDaPrevia.ts`), onde o bundler não
// resolve o alias `@/` e o grafo de `middleware.ts` só aceita módulos puros
// (`tests/front/porteiro-grafo-da-borda-so-modulos-puros.test.ts`). Por isso os
// tipos abaixo descrevem só os campos que a regra lê; `Product` e
// `ProductVariant` do app cabem neles por estrutura.
import { percentualDeDesconto } from "./percentual-de-desconto";

export interface VarianteDeVitrine {
  name: string;
  active: boolean;
  stockIncrement?: number;
  priceOverride?: number | null;
}

interface ProdutoDeVitrine {
  price: number;
  originalPrice?: number | null;
  variants?: VarianteDeVitrine[];
}

/**
 * O preço que a VITRINE (card, faixa de Ofertas, Favoritos, ordenação por
 * preço) pode anunciar para um produto -- UI-191, G3.
 *
 * Antes cada tela lia `product.price` e `product.originalPrice` direto. Com
 * variação isso anunciava um preço que nenhuma opção à venda tinha: produto a
 * 50 com "De" 70, tamanho P (sem preço próprio) esgotado e tamanho G a 90 com
 * estoque aparecia como "De 70 · Por 50 · 29% OFF", entrava em Ofertas com
 * "Economize R$ 20" e, ao escolher G, o preço virava 90, acima do "De".
 *
 * A regra: o preço de vitrine é o MENOR preço entre as opções ATIVAS COM
 * ESTOQUE. Riscado, "% OFF" e economia só existem quando esse preço é menor
 * que o "De". Só exibição: o preço COBRADO continua sendo o do servidor, por
 * variação (`precoDaEscolha`); nada aqui entra no carrinho nem no pedido.
 */
export interface PrecoDeVitrine {
  /** O menor preço entre as opções à venda. */
  preco: number;
  /** As opções à venda custam coisas diferentes: a vitrine diz "a partir de". */
  aPartirDe: boolean;
  /** O "De" riscado; `null` quando `preco` não é menor que ele. */
  precoOriginal: number | null;
  /** Percentual inteiro de desconto (0 = sem desconto real). */
  desconto: number;
  /** Quanto se economiza, em reais (0 = sem desconto real). */
  economia: number;
}

const comparar = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function ehPrecoValido(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isFinite(valor) && valor >= 0;
}

/** Critério único da vitrine para considerar uma variação com estoque à venda. */
export function varianteTemEstoque(
  variante: Pick<VarianteDeVitrine, "stockIncrement">,
): boolean {
  return (variante.stockIncrement ?? 0) > 0;
}

/**
 * Algum grupo ativo sem nenhuma opção com estoque: o produto está esgotado e a
 * vitrine deixa de filtrar por estoque ao escolher o preço (`precoDeVitrine`).
 */
export function algumGrupoSemEstoque(
  grupos: Map<string, Pick<VarianteDeVitrine, "stockIncrement">[]>,
): boolean {
  return Array.from(grupos.values()).some(
    (grupo) => !grupo.some(varianteTemEstoque),
  );
}

/** Preço cobrado pela opção: `priceOverride` válido (>= 0) ou o preço base. */
export function precoEfetivoDaVariante(
  variante: Pick<VarianteDeVitrine, "priceOverride">,
  precoBase: number,
): number {
  return ehPrecoValido(variante.priceOverride)
    ? variante.priceOverride
    : precoBase;
}

/** O primeiro grupo na mesma ordem usada para escolher o preço da compra. */
export function nomeDoGrupoPrincipal(nomes: Iterable<string>): string {
  return Array.from(nomes).sort(comparar)[0];
}

/**
 * Agrupa as variações ativas por nome e devolve os grupos e as opções do grupo
 * principal (na mesma ordem que `precosPossiveis` usa para precificar).
 */
export function opcoesAtivasDoGrupoPrincipal<T extends VarianteDeVitrine>(
  variantes: readonly T[] | undefined,
): { grupos: Map<string, T[]>; principais: T[] } {
  const ativas = (variantes ?? []).filter((variante) => variante.active);
  const grupos = new Map<string, T[]>();
  for (const variante of ativas) {
    const grupo = grupos.get(variante.name);
    if (grupo) grupo.push(variante);
    else grupos.set(variante.name, [variante]);
  }
  if (grupos.size === 0) return { grupos, principais: [] };
  const nomePrincipal = nomeDoGrupoPrincipal(grupos.keys());
  return { grupos, principais: grupos.get(nomePrincipal) ?? [] };
}

/**
 * Os preços possíveis de UMA compra, pela mesma regra que o servidor cobra:
 * o preço é o da variação PRINCIPAL da escolha -- a do grupo de nome menor
 * (`ordenarPelaGrade`), que no cadastro antigo com Cor e Tamanho é a Cor -- e
 * o estoque é o de TODAS as escolhidas (levar "Azul P" precisa de azul E de P).
 */
export function precosPossiveis(
  produto: ProdutoDeVitrine,
  apenasComEstoque: boolean,
): number[] {
  const { grupos, principais } = opcoesAtivasDoGrupoPrincipal(produto.variants);
  if (grupos.size === 0) {
    return ehPrecoValido(produto.price)
      ? [produto.price === 0 ? 0 : produto.price]
      : [];
  }

  if (apenasComEstoque && algumGrupoSemEstoque(grupos)) {
    return [];
  }

  return principais
    .filter((variante) => !apenasComEstoque || varianteTemEstoque(variante))
    .map((variante) => precoEfetivoDaVariante(variante, produto.price))
    .filter(ehPrecoValido)
    .map((valor) => (valor === 0 ? 0 : valor));
}

export function precoDeVitrine(produto: ProdutoDeVitrine): PrecoDeVitrine {
  const aVenda = precosPossiveis(produto, true);
  // Nada à venda (tudo sem estoque): o card ainda precisa de um preço, o menor
  // entre as opções ativas -- mostra "Esgotado" por cima.
  const precos = aVenda.length > 0 ? aVenda : precosPossiveis(produto, false);
  if (precos.length === 0) {
    return {
      preco: 0,
      aPartirDe: false,
      precoOriginal: null,
      desconto: 0,
      economia: 0,
    };
  }
  const preco = Math.min(...precos);
  const aPartirDe = new Set(precos).size > 1;

  const original = produto.originalPrice;
  const precoC = Math.round(preco * 100);
  const originalValido = ehPrecoValido(original);
  const originalC = originalValido ? Math.round(original * 100) : 0;
  const comDesconto =
    originalValido &&
    Number.isFinite(originalC) &&
    Number.isFinite(precoC) &&
    originalC > precoC;
  return {
    preco,
    aPartirDe,
    precoOriginal: comDesconto ? original : null,
    desconto: comDesconto ? percentualDeDesconto(original, preco) : 0,
    economia: comDesconto ? (originalC - precoC) / 100 : 0,
  };
}
