import type { Product, ProductVariant } from "@/types";

function arraysDeStringIguais(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a.at(i), b.at(i))) return false;
  }
  return true;
}

function varianteIgual(a: ProductVariant, b: ProductVariant): boolean {
  if (a === b) return true;
  return (
    Object.is(a.id, b.id) &&
    Object.is(a.productId, b.productId) &&
    Object.is(a.active, b.active) &&
    Object.is(a.stockIncrement, b.stockIncrement) &&
    Object.is(a.stock, b.stock) &&
    Object.is(a.priceOverride, b.priceOverride) &&
    Object.is(a.name, b.name) &&
    Object.is(a.value, b.value) &&
    Object.is(a.sku, b.sku) &&
    Object.is(a.codigoBarras, b.codigoBarras) &&
    Object.is(a.imageUrl, b.imageUrl)
  );
}

function variantesIguais(
  a: readonly ProductVariant[] | undefined,
  b: readonly ProductVariant[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const varA = a.at(i);
    const varB = b.at(i);
    if (varA === undefined || varB === undefined) {
      if (varA !== varB) return false;
      continue;
    }
    if (!varianteIgual(varA, varB)) return false;
  }
  return true;
}

/**
 * Compara dois `Product` campo a campo em O(1 + V), sem serialização JSON.
 *
 * Não reduz a comparação a `id + updatedAt` porque `product_variants`,
 * `rating`, `reviewCount`, `sold` e a união de tempo real
 * (`registroTocadoSobreARespostaDoProduto`) podem alterar o produto sem
 * trocar `updatedAt`.
 */
export function produtoIgual(a: Product, b: Product): boolean {
  if (a === b) return true;
  return (
    Object.is(a.id, b.id) &&
    Object.is(a.updatedAt, b.updatedAt) &&
    Object.is(a.price, b.price) &&
    Object.is(a.originalPrice, b.originalPrice) &&
    Object.is(a.costPrice, b.costPrice) &&
    Object.is(a.stock, b.stock) &&
    Object.is(a.estoqueDeBase, b.estoqueDeBase) &&
    Object.is(a.estoqueMinimo, b.estoqueMinimo) &&
    Object.is(a.isActive, b.isActive) &&
    Object.is(a.sold, b.sold) &&
    Object.is(a.rating, b.rating) &&
    Object.is(a.reviewCount, b.reviewCount) &&
    Object.is(a.name, b.name) &&
    Object.is(a.description, b.description) &&
    Object.is(a.category, b.category) &&
    Object.is(a.isBestseller, b.isBestseller) &&
    Object.is(a.freeShipping, b.freeShipping) &&
    Object.is(a.createdAt, b.createdAt) &&
    Object.is(a.createdTime, b.createdTime) &&
    Object.is(a.variantsUnavailable, b.variantsUnavailable) &&
    Object.is(a.metaTitle, b.metaTitle) &&
    Object.is(a.metaDescription, b.metaDescription) &&
    Object.is(a.sku, b.sku) &&
    Object.is(a.codigoBarras, b.codigoBarras) &&
    Object.is(a.weightKg, b.weightKg) &&
    Object.is(a.widthCm, b.widthCm) &&
    Object.is(a.heightCm, b.heightCm) &&
    Object.is(a.lengthCm, b.lengthCm) &&
    arraysDeStringIguais(a.images, b.images) &&
    arraysDeStringIguais(a.tags, b.tags) &&
    variantesIguais(a.variants, b.variants)
  );
}

/**
 * Compara duas listas de catálogo na mesma ordem em O(N) (fail-fast O(1) por
 * identidade ou comprimento), evitando `JSON.stringify` de catálogos inteiros.
 */
export function catalogoIgual(
  a: readonly Product[],
  b: readonly Product[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const itemA = a.at(i);
    const itemB = b.at(i);
    if (itemA === undefined || itemB === undefined) {
      if (itemA !== itemB) return false;
      continue;
    }
    if (!produtoIgual(itemA, itemB)) return false;
  }
  return true;
}
