import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { QuantitySelector } from "@/components/ui/custom/QuantitySelector";
import { chaveDaLinha, chaveDoItem, somarUso } from "@/lib/escolhas-do-item";
import {
  capaDeReservaDoItem,
  fotoDoItemDoCarrinho,
} from "@/lib/foto-do-item-do-carrinho";
import { ehMarcadorDeFoto } from "@/lib/foto-do-produto";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/lib/limiar-de-estoque";
import { miniaturaDeCompra } from "@/lib/miniatura-de-compra";
import { percentualDeDesconto } from "@/lib/percentual-de-desconto";
import { pluralizar } from "@/lib/pluralizar";
import { precoVendido } from "@/lib/preco-vendido";
import { cn, formatCurrency } from "@/lib/utils";
import type { CartItem, Product, ProductVariant } from "@/types";
import { haptic } from "@/utils/haptic";
import { AnimatePresence, motion } from "framer-motion";
import { Trash2 } from "lucide-react";
import { memo, useMemo } from "react";

/**
 * Pré-calcula em O(N) o estoque disponível de cada linha do carrinho
 * (indexado por `chaveDoItem(item)`), preservando a semântica exata de
 * `estoqueDaLinha` (`src/lib/escolhas-do-item.ts`):
 *   - ignora linhas sem `product.id` (localStorage antigo corrompido);
 *   - sem `variantId`: `product.stock || 0`;
 *   - `!principal`: `0` quando `product.variants` tem itens, senão `product.stock || 0`;
 *   - `principal.active === false`: `0`;
 *   - múltiplas linhas dividindo variação (inclusive em `outrasVariantIds`)
 *     descontam apenas o uso das OUTRAS chaves do mesmo produto, sem
 *     auto-desconto na própria chave.
 */
export function calcularEstoquePorChave(
  cart: readonly CartItem[],
): Map<string, number> {
  const usoPorProduto = new Map<string, Map<string, number>>();
  const qtdPorProdutoEChave = new Map<string, Map<string, number>>();

  for (const linha of cart) {
    if (!linha?.product?.id) continue;
    const productId = linha.product.id;
    const chaveLinha = chaveDaLinha(linha);
    const qtd = Number.isFinite(linha.quantity) ? linha.quantity : 0;

    let qtdsDoProduto = qtdPorProdutoEChave.get(productId);
    if (!qtdsDoProduto) {
      qtdsDoProduto = new Map<string, number>();
      qtdPorProdutoEChave.set(productId, qtdsDoProduto);
    }
    qtdsDoProduto.set(chaveLinha, (qtdsDoProduto.get(chaveLinha) ?? 0) + qtd);

    let uso = usoPorProduto.get(productId);
    if (!uso) {
      uso = new Map<string, number>();
      usoPorProduto.set(productId, uso);
    }
    somarUso(uso, linha, qtd);
  }

  const variantesPorProduto = new Map<Product, Map<string, ProductVariant>>();
  const obterVariantes = (
    produto: Product,
  ): Map<string, ProductVariant> | null => {
    const lista = produto.variants;
    if (!lista || lista.length === 0) return null;
    let mapa = variantesPorProduto.get(produto);
    if (!mapa) {
      mapa = new Map<string, ProductVariant>();
      for (const v of lista) {
        if (!mapa.has(v.id)) mapa.set(v.id, v);
      }
      variantesPorProduto.set(produto, mapa);
    }
    return mapa;
  };

  const estoquePorChave = new Map<string, number>();

  for (const item of cart) {
    if (!item?.product?.id) continue;
    const chaveUnica = chaveDoItem(item);
    if (estoquePorChave.has(chaveUnica)) continue;

    if (!item.variantId) {
      estoquePorChave.set(chaveUnica, item.product.stock || 0);
      continue;
    }

    const variantes = obterVariantes(item.product);
    const principal = variantes?.get(item.variantId);
    if (!principal) {
      estoquePorChave.set(chaveUnica, variantes ? 0 : item.product.stock || 0);
      continue;
    }
    if (principal.active === false) {
      estoquePorChave.set(chaveUnica, 0);
      continue;
    }

    const productId = item.product.id;
    const chaveLinha = chaveDaLinha(item);
    const usoTotal = usoPorProduto.get(productId);
    const qtdPropria = qtdPorProdutoEChave.get(productId)?.get(chaveLinha) ?? 0;

    const idsDaLinha = new Set<string>([item.variantId]);
    if (item.outrasVariantIds) {
      for (const id of item.outrasVariantIds) {
        if (id) idsDaLinha.add(id);
      }
    }

    const sobra = (id: string, estoque: number): number => {
      const totalUsado = usoTotal?.get(id) ?? 0;
      const usadoPorOutras = idsDaLinha.has(id)
        ? totalUsado - qtdPropria
        : totalUsado;
      return estoque - usadoPorOutras;
    };

    let menor = sobra(principal.id, principal.stockIncrement);
    if (item.outrasVariantIds) {
      for (const id of item.outrasVariantIds) {
        const variacao = variantes?.get(id);
        const estoque =
          !variacao || variacao.active === false ? 0 : variacao.stockIncrement;
        menor = Math.min(menor, sobra(id, estoque));
      }
    }
    estoquePorChave.set(chaveUnica, menor);
  }

  return estoquePorChave;
}

interface CartItemCardProps {
  item: CartItem;
  /** Quanto ESTA linha pode levar: pré-calculado em O(N) por CartItemsList
   *  preservando a semântica exata de `estoqueDaLinha`. */
  estoqueDaEscolha: number;
  estaRemovendo: boolean;
  algumRemovendo: boolean;
  onUpdateQuantity: (
    productId: string,
    quantity: number,
    variantId?: string,
  ) => void;
  onRemove: (productId: string, variantId?: string) => void;
}

const CartItemCard = memo(function CartItemCard({
  item,
  estoqueDaEscolha,
  estaRemovendo,
  algumRemovendo,
  onUpdateQuantity,
  onRemove,
}: Readonly<CartItemCardProps>) {
  // A identidade da linha: o id da variação, ou `idA~idB` quando o produto de
  // cadastro antigo tem duas escolhas separadas (escolhas-do-item.ts). É ela
  // que remover/mudar quantidade/marcar "removendo" usam -- Azul-P e Azul-M
  // são linhas diferentes.
  // Sem variação segue `undefined`, como as telas sempre repassaram.
  const chaveDaVariacao = chaveDaLinha(item) || undefined;

  // O carrinho tem que mostrar a mesma coisa que o checkout
  // (CheckoutView.tsx:891): preferir `variantNames`, que ja vem
  // montado como "Grupo: Opcao" (ProductView.tsx:593-595). Item
  // gravado no localStorage (marketplace_cart_v1) ANTES de
  // `variantNames` existir nao tem esse campo -- por isso o fallback
  // busca o par completo (nome do grupo + valor da opcao), nunca so
  // o `name`, que e' o defeito medido ("BRINQUEDO . COR").
  const variantText =
    item.variantNames ||
    (item.variantId
      ? (() => {
          const variant = item.product.variants?.find(
            (v) => v.id === item.variantId,
          );
          return variant ? `${variant.name}: ${variant.value}` : undefined;
        })()
      : undefined);

  // Duas variações do mesmo produto não podem ter botões com o mesmo nome
  // para o leitor de tela: o rótulo da linha leva a variação.
  const nomeDaLinha = variantText
    ? `${item.product.name} (${variantText})`
    : item.product.name;

  // A foto é a da cor escolhida (quando tem) ou a do produto.
  const fotoDaLinha = fotoDoItemDoCarrinho(item);
  const capa = capaDeReservaDoItem(item, fotoDaLinha);
  const semFoto = (
    <div className="flex size-full items-center justify-center px-2 text-center text-xs font-medium text-muted-foreground">
      Sem foto
    </div>
  );

  const variant = item.variantId
    ? item.product.variants?.find((v) => v.id === item.variantId)
    : null;
  // Laudo 31/08 (menor E): regra única em preco-vendido.ts —
  // `||` tratava o override ZERO como ausência.
  const price = precoVendido(item.product, variant);
  const hasDiscount =
    item.product.originalPrice && item.product.originalPrice > price;
  // Desconto abaixo de meio por cento arredonda para 0: o selo "-0%" não
  // aparece, mas o preço riscado continua.
  const pctOff = hasDiscount
    ? percentualDeDesconto(item.product.originalPrice, price)
    : 0;

  const itemKey = `${item.product.id}-${chaveDaVariacao || "default"}`;

  return (
    <motion.div
      layout={algumRemovendo}
      initial={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0, marginBottom: 0, overflow: "hidden" }}
      transition={{ duration: 0.3, ease: "easeInOut" }}
      className="relative overflow-hidden rounded-[18px]"
    >
      <div
        data-carrinho-peca="linha"
        className={cn(
          "relative z-10 flex flex-wrap gap-3 rounded-[18px] border border-border bg-background p-3 transition-opacity",
          estaRemovendo && "opacity-50",
        )}
      >
        <div className="size-16 flex-shrink-0 overflow-hidden rounded-xl bg-muted min-[380px]:size-20">
          <ImagemComFallback
            src={
              ehMarcadorDeFoto(fotoDaLinha)
                ? undefined
                : miniaturaDeCompra(fotoDaLinha)
            }
            original={fotoDaLinha}
            alt=""
            className="size-full object-cover"
            fallback={
              capa ? (
                <ImagemComFallback
                  src={miniaturaDeCompra(capa)}
                  original={capa}
                  alt=""
                  className="size-full object-cover"
                  fallback={semFoto}
                />
              ) : (
                semFoto
              )
            }
          />
        </div>

        <div
          data-carrinho-peca="dados-item"
          // Letra grande: sem 6rem ao lado da foto, os dados (e a quantidade)
          // descem para baixo dela em vez de sair do cartão.
          className="flex min-w-[min(100%,6rem)] flex-1 flex-col"
        >
          <div
            data-carrinho-peca="nome-e-remover"
            className="flex items-start justify-between gap-2"
          >
            <h2 className="line-clamp-2 min-w-0 flex-1 break-words text-[15px] font-semibold leading-snug text-foreground">
              {item.product.name}
            </h2>
            <button
              data-remover-item={itemKey}
              aria-disabled={estaRemovendo || undefined}
              onClick={() => {
                if (estaRemovendo) return;
                haptic.medium();
                onRemove(item.product.id, chaveDaVariacao);
              }}
              className="relative -mr-1 -mt-0.5 flex size-7 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors before:absolute before:-inset-2 before:content-[''] hover:text-red-600 active:scale-90 dark:hover:text-red-400"
              aria-label={`Remover ${nomeDaLinha}`}
            >
              <Trash2 className="size-[18px]" />
            </button>
          </div>

          <p
            data-carrinho-peca="variacao"
            className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] text-muted-foreground"
          >
            <span className="min-w-0 break-words">
              {item.product.category}
              {variantText && (
                <>
                  <span className="mx-1">•</span>
                  <span
                    data-testid="cart-item-variacao"
                    className="text-foreground/70"
                  >
                    {variantText}
                  </span>
                </>
              )}
            </span>
            {/* Estoque acima do limiar todo no carrinho: o "+" trava e, sem
                esta frase, a cliente não sabe por quê (até o limiar, o "Só N
                restantes" ao lado já conta). */}
            {estoqueDaEscolha > LIMIAR_PADRAO_DE_ESTOQUE &&
              item.quantity >= estoqueDaEscolha && (
                <span className="inline-flex min-w-0 items-center gap-1.5 break-words font-semibold text-amber-700 dark:text-amber-400">
                  <span className="size-1.5 rounded-full bg-amber-500" />
                  Máximo disponível: {estoqueDaEscolha}
                </span>
              )}
            {estoqueDaEscolha <= LIMIAR_PADRAO_DE_ESTOQUE &&
              estoqueDaEscolha > 0 && (
                <span className="inline-flex min-w-0 items-center gap-1.5 break-words font-semibold text-amber-700 dark:text-amber-400">
                  <span className="size-1.5 rounded-full bg-amber-500" />
                  Só {estoqueDaEscolha}{" "}
                  {estoqueDaEscolha === 1 ? "restante" : "restantes"}
                </span>
              )}
          </p>

          <div
            data-carrinho-peca="preco-e-quantidade"
            className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-2"
          >
            <div className="flex flex-col justify-end">
              {hasDiscount && (
                <div className="mb-0.5 flex items-center gap-1.5 text-xs leading-none">
                  <span className="text-muted-foreground line-through">
                    <span className="sr-only">Preço original: </span>
                    {formatCurrency(item.product.originalPrice ?? 0)}
                  </span>
                  {pctOff > 0 && (
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      -{pctOff}%
                    </span>
                  )}
                </div>
              )}
              <p className="text-lg font-bold leading-none tracking-tight text-foreground">
                {hasDiscount && (
                  <span className="sr-only">Preço com desconto: </span>
                )}
                {formatCurrency(price)}
                {item.quantity > 1 && (
                  <span
                    data-testid="cart-item-preco-cada"
                    className="ml-1 text-xs font-medium text-muted-foreground"
                  >
                    cada
                  </span>
                )}
              </p>
            </div>

            <QuantitySelector
              quantity={item.quantity}
              maxQuantity={estoqueDaEscolha}
              onChange={(qty) =>
                onUpdateQuantity(item.product.id, qty, chaveDaVariacao)
              }
              size="pill"
              produto={nomeDaLinha}
            />
          </div>
        </div>
      </div>
    </motion.div>
  );
});

interface CartItemsListProps {
  cart: CartItem[];
  removingId: string | null;
  removingIds?: ReadonlySet<string>;
  onUpdateQuantity: (
    productId: string,
    quantity: number,
    variantId?: string,
  ) => void;
  onRemove: (productId: string, variantId?: string) => void;
  handleClearCart: () => void;
}

export const CartItemsList = memo(function CartItemsList({
  cart,
  removingId,
  removingIds,
  onUpdateQuantity,
  onRemove,
  handleClearCart,
}: Readonly<CartItemsListProps>) {
  const cartCount = cart.reduce((sum, item) => sum + (item.quantity || 0), 0);
  const estoquePorChave = useMemo(() => calcularEstoquePorChave(cart), [cart]);
  const algumRemovendo = removingId !== null || Boolean(removingIds?.size);

  return (
    <div>
      <p
        data-carrinho-peca="contagem"
        className="mb-3 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground"
      >
        {cartCount} {cartCount === 1 ? "Item Adicionado" : "Itens Adicionados"}
      </p>

      {/* UI-191 (G8): antes este bloco dizia "Instabilidade detectada" e "o
          carrinho excedeu o limite seguro", mas NADA limita as linhas ao
          adicionar (nem o app nem o servidor) -- era um susto sem causa. Agora
          é só um aviso calmo, com a saída de recomeçar do zero. */}
      {cart.length > 50 && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-[18px] border border-border p-4">
          <p className="min-w-0 text-[13px] text-muted-foreground">
            Seu carrinho tem {pluralizar(cart.length, "item", "itens")} na
            lista. Para recomeçar, esvazie o carrinho.
          </p>
          <button
            type="button"
            onClick={handleClearCart}
            className="h-11 shrink-0 rounded-xl bg-foreground px-4 text-[13px] font-semibold text-background transition-colors hover:bg-foreground/90"
          >
            Esvaziar carrinho
          </button>
        </div>
      )}

      <div className="space-y-3">
        <AnimatePresence mode="popLayout">
          {cart
            .filter((item) => item?.product?.id)
            .map((item) => {
              const itemKey = `${item.product.id}-${chaveDaLinha(item) || "default"}`;
              const estaRemovendo =
                removingId === itemKey || Boolean(removingIds?.has(itemKey));
              return (
                <CartItemCard
                  key={itemKey}
                  item={item}
                  estoqueDaEscolha={estoquePorChave.get(chaveDoItem(item)) ?? 0}
                  estaRemovendo={estaRemovendo}
                  algumRemovendo={algumRemovendo}
                  onUpdateQuantity={onUpdateQuantity}
                  onRemove={onRemove}
                />
              );
            })}
        </AnimatePresence>
      </div>
    </div>
  );
});
