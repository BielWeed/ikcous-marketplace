import { useIconesPeloNome } from "@/hooks/useIconesPeloNome";
import { IconeDaCategoria, iconeDaCategoria } from "@/lib/icones-de-categoria";
import type { Category } from "@/types";
import { haptic } from "@/utils/haptic";
import { RotateCw } from "lucide-react";
import { memo, useEffect, useRef } from "react";

interface CategoryFilterProps {
  categories: Category[];
  selectedCategory: string;
  onCategoryChange: (category: string) => void;
  isLoading?: boolean;
  vertical?: boolean;
  erro?: boolean;
  onTentarDeNovo?: () => void;
}

// Mesma altura de 80px nos estados vazio, carregando e pronto: o catálogo não salta.
// No celular ela é mínima: com letra grande o bloco cresce, senão o nome sumia.
// Com 68px cabem ~5 categorias e meia em 390px; a próxima cortada indica rolagem.
const FAIXA =
  "scrollbar-hide flex w-full min-w-0 gap-0 overflow-x-auto overscroll-x-contain px-1 py-1";
const BOTAO_TENTAR =
  "my-auto ml-2 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/50 dark:focus-visible:ring-white/70 lg:my-0 lg:ml-0 lg:w-full lg:justify-start lg:gap-2 lg:rounded-[10px] lg:px-2.5 lg:py-2";
const ICONE_TENTAR = "flex size-3.5 shrink-0 items-center justify-center";
const SVG_TENTAR = "size-3.5";

export const CategoryFilter = memo(function CategoryFilter({
  categories,
  selectedCategory,
  onCategoryChange,
  isLoading,
  vertical = false,
  erro = false,
  onTentarDeNovo,
}: CategoryFilterProps) {
  // Sem ícone salvo na categoria, o do catálogo que combina com o nome (chega depois; antes vale o de sempre).
  const pelosNomes = useIconesPeloNome(categories, !isLoading);
  const faixaRef = useRef<HTMLDivElement>(null);

  // Uma categoria aberta por link pode estar fora da parte visível da
  // lista. Centraliza só dentro dela: scrollIntoView rolaria a página junto.
  useEffect(() => {
    const faixa = faixaRef.current;
    const chip = faixa?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (isLoading || !faixa || !chip) return;
    const area = faixa.getBoundingClientRect();
    const botao = chip.getBoundingClientRect();
    const semMovimento = globalThis.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    )?.matches;
    const inicio = vertical ? botao.top - area.top : botao.left - area.left;
    const rolagem = vertical ? faixa.scrollTop : faixa.scrollLeft;
    const janela = vertical ? faixa.clientHeight : faixa.clientWidth;
    const tamanho = vertical ? chip.offsetHeight : chip.offsetWidth;
    const centro = Math.max(0, inicio + rolagem - (janela - tamanho) / 2);
    faixa.scrollTo?.({
      ...(vertical ? { top: centro } : { left: centro }),
      behavior: semMovimento ? "auto" : "smooth",
    });
  }, [selectedCategory, isLoading, vertical]);

  if (isLoading) {
    return (
      <div role="status" className="flex w-full items-center">
        <span className="sr-only">Carregando categorias</span>
        <div data-home-lista-categorias="" className={FAIXA} aria-hidden="true">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              data-testid="categoria-skeleton"
              className="flex h-[80px] w-[68px] shrink-0 flex-col items-center max-lg:h-auto max-lg:min-h-[80px]"
            >
              <div className="size-12 animate-pulse rounded-2xl bg-muted" />
              <div className="mt-1.5 h-4 w-14 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const allCategories = [
    { id: "all", name: "Todas", icone: "todas", iconeForma: null },
    ...categories.filter((c) => c.isActive),
  ];
  const mostrarTentarDeNovo = Boolean(
    erro && onTentarDeNovo && allCategories.length === 1,
  );
  return (
    <div className="flex w-full items-center">
      <div ref={faixaRef} data-home-lista-categorias="" className={FAIXA}>
        {allCategories.map((category) => {
          const isActive = selectedCategory === category.name;
          const sugerido =
            category.icone || category.iconeForma
              ? undefined
              : pelosNomes.get(category.name);
          return (
            <button
              type="button"
              key={category.id}
              onClick={() => {
                haptic.light();
                onCategoryChange(category.name);
              }}
              aria-label={`Selecionar categoria ${category.name}`}
              title={category.name}
              aria-pressed={isActive}
              className="group flex h-[80px] w-[68px] shrink-0 flex-col items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/50 dark:focus-visible:ring-white/70 max-lg:h-auto max-lg:min-h-[80px] lg:w-auto lg:min-w-[80px] lg:px-3"
            >
              <span
                className={`flex size-12 shrink-0 items-center justify-center rounded-2xl border transition-colors ${
                  isActive
                    ? "border-foreground bg-foreground text-card"
                    : "border-border bg-card text-muted-foreground group-hover:border-muted-foreground"
                }`}
              >
                <IconeDaCategoria
                  icone={sugerido?.icone ?? iconeDaCategoria(category)}
                  forma={category.iconeForma ?? sugerido?.forma}
                  className="size-6"
                />
              </span>
              <span
                className={`mt-1.5 line-clamp-1 w-full px-0.5 text-xs lg:line-clamp-none lg:whitespace-nowrap ${isActive ? "font-extrabold text-foreground" : "font-medium text-muted-foreground"}`}
              >
                {category.name}
              </span>
              <span
                aria-hidden="true"
                className={`mt-1 size-1 rounded-full ${isActive ? "bg-foreground" : "bg-transparent"}`}
              />
            </button>
          );
        })}
        {mostrarTentarDeNovo && (
          <button
            type="button"
            onClick={() => {
              haptic.light();
              onTentarDeNovo?.();
            }}
            className={BOTAO_TENTAR}
          >
            <span className={ICONE_TENTAR}>
              <RotateCw aria-hidden="true" className={SVG_TENTAR} />
            </span>
            <span>Tentar de novo</span>
          </button>
        )}
      </div>
    </div>
  );
});
