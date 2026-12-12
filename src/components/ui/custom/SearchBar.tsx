import { TelaDoCabecalhoContext } from "@/components/desktop/telaDoCabecalhoContext";
import { Button } from "@/components/ui/button";
import { LimiteDePedaco } from "@/components/ui/custom/LimiteDePedaco";
import { Input } from "@/components/ui/input";
import { useStore } from "@/contexts/StoreContext";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useCategories } from "@/hooks/useCategories";
import { useProducts } from "@/hooks/useProducts";
import {
  TEXTO_BUSCA_SEM_PRODUTOS,
  TITULO_BUSCA_SEM_PRODUTOS,
  formaAparece,
  normalizarParaBusca,
  palavrasDaBusca,
  pontuadorDaBusca,
  produtoCombinaComBusca,
} from "@/lib/busca-de-produtos";
import { soFotosReais } from "@/lib/foto-do-produto";
import { chaveDaCategoria } from "@/lib/gestao-de-categorias";
import { miniaturaDaSugestao, usarImagemOriginal } from "@/lib/imageUrl";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { cn, formatCurrency, normalizeText } from "@/lib/utils";
import { produtoDisponivel } from "@/lib/vitrine";
import type { Product, View } from "@/types";
import { haptic } from "@/utils/haptic";
import { ArrowRight, Search, Sparkles, Tag, X } from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

// A caixinha só precisa do desenho da categoria quando há categoria na resposta: carregado sob demanda.
const IconeDaCategoriaBuscada = lazy(() =>
  import("./IconeDaCategoriaBuscada").then((m) => ({
    default: m.IconeDaCategoriaBuscada,
  })),
);

interface SearchBarProps {
  readonly value: string;
  readonly onChange: (value: string, todasAsCategorias?: boolean) => void;
  readonly onProductClick?: (id: string) => void;
  readonly onCategorySelect?: (category: string) => void;
  readonly placeholder?: string;
  readonly className?: string;
  readonly telaAtual?: View;
}

interface ScoredProduct extends Product {
  score: number;
}

/** A categoria tem todas as palavras da busca (qualquer forma: "anel" -> "Anéis")? */
const categoriaCombina = (
  categoria: string,
  palavras: ReturnType<typeof palavrasDaBusca>,
): boolean => {
  const texto = normalizarParaBusca(categoria);
  return (
    palavras.length > 0 &&
    palavras.every((formas) => formas.some((f) => formaAparece(texto, f)))
  );
};

/**
 * O nome da categoria COMEÇA com o que se digitou (autocompletar)? Para uma
 * palavra só, vale também o plural irregular ("anel" -> "Anéis"); a forma de
 * palavra inteira não pode ser só o começo de outra ("cases" não sugere "Casa").
 */
const categoriaComecaCom = (
  categoria: string,
  query: string,
  palavras: ReturnType<typeof palavrasDaBusca>,
): boolean => {
  const texto = normalizarParaBusca(categoria);
  if (texto.startsWith(query)) return true;
  if (palavras.length !== 1) return false;
  return palavras[0].some(
    (f) =>
      texto.startsWith(f.texto) &&
      !(f.palavraInteira && /[a-z0-9]/.test(texto.charAt(f.texto.length))),
  );
};

export function SearchBar({
  value,
  onChange,
  onProductClick,
  onCategorySelect,
  // Igual ao que o Header passa, de propósito: um default divergente ("Buscar
  // produtos...", com reticências) faz quem lê só a assinatura acreditar num
  // texto que a tela não mostra.
  placeholder = "Buscar produtos",
  className = "",
  telaAtual,
}: SearchBarProps) {
  const telaDoContexto = useContext(TelaDoCabecalhoContext);
  const chaveDeTela = telaAtual ?? telaDoContexto;
  const chaveDeTelaRef = useRef(chaveDeTela);
  chaveDeTelaRef.current = chaveDeTela;
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enviouNaTelaRef = useRef<View | null>(null);
  const telaAnteriorRef = useRef<View | null>(chaveDeTela);
  const valueRef = useRef(value);
  valueRef.current = value;
  const cancelarDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);
  const marcarEnvioParaHome = useCallback((texto: string) => {
    const tela = chaveDeTelaRef.current;
    enviouNaTelaRef.current =
      nomeTemConteudoVisivel(texto) &&
      tela !== null &&
      tela !== "home" &&
      tela !== "search"
        ? tela
        : null;
  }, []);
  const [fotosComErro, setFotosComErro] = useState<string[]>([]);
  const [localValue, setLocalValue] = useState(value);
  const deferredLocalValue = useDeferredValue(localValue);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { altura: teclado, alturaVisivel } = useAlturaDoTeclado();
  const inputRef = useRef<HTMLInputElement>(null);
  const { products } = useProducts();
  const temProdutosAVenda = useMemo(
    () => products.some((produto) => produto.isActive),
    [products],
  );
  // Catálogo ainda carregando ou que falhou de vez: "nenhum produto" seria
  // mentira (mesma régua da tela /search).
  const { loadingProducts, catalogoErro, catalogoParcial, fetchProducts } =
    useStore();
  // Só a 1ª página na tela (1ª visita de loja grande, o resto baixando ou
  // falhou): o termo pode estar numa página que não chegou, então vale a
  // mesma régua de "sem catálogo" -- nunca "Nenhum produto encontrado".
  const catalogoIncompleto = products.length === 0 || catalogoParcial === true;
  const [tentandoBusca, setTentandoBusca] = useState(false);
  const tentarBusca = async () => {
    if (tentandoBusca) return;
    setTentandoBusca(true);
    try {
      await fetchProducts();
    } finally {
      setTentandoBusca(false);
    }
  };

  // Categoria que a lojista escondeu não é sugerida (mesma régua da tela
  // /search: minúscula, sem espaço nas pontas). Só filtra quando a lista de
  // categorias já chegou: antes disso, nenhuma categoria é descartada.
  const { categories, isLoading: carregandoCategorias } = useCategories();
  const escondidas = useMemo(
    () =>
      new Set(
        categories
          .filter((c) => !c.isActive)
          .map((c) => chaveDaCategoria(c.name)),
      ),
    [categories],
  );
  const ativas = useMemo(
    () =>
      new Set(
        categories
          .filter((c) => c.isActive)
          .map((c) => chaveDaCategoria(c.name)),
      ),
    [categories],
  );
  const listaDeCategoriasPronta =
    !carregandoCategorias && categories.length > 0;

  // Keep localValue in sync with props
  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  // Ensure dropdown is closed whenever input is empty
  useEffect(() => {
    if (localValue.trim().length === 0) {
      setIsOpen(false);
    }
  }, [localValue]);

  // Debounced update to parent for catalog filter
  useEffect(() => {
    cancelarDebounce();
    const timer = setTimeout(() => {
      debounceTimerRef.current = null;
      if (localValue !== value) {
        marcarEnvioParaHome(localValue);
        onChange(localValue);
      }
    }, 150);
    debounceTimerRef.current = timer;

    return () => {
      clearTimeout(timer);
      if (debounceTimerRef.current === timer) {
        debounceTimerRef.current = null;
      }
    };
  }, [localValue, onChange, value, cancelarDebounce, marcarEnvioParaHome]);

  // Ao mudar de tela, descarta o rascunho não enviado e cancela o debounce,
  // exceto quando a própria busca recém-emitida na tela anterior provocou a ida
  // para a Home (protege quem continuou digitando durante a transição).
  useEffect(() => {
    const prev = telaAnteriorRef.current;
    telaAnteriorRef.current = chaveDeTela;
    if (prev === chaveDeTela) return;

    if (
      prev !== null &&
      chaveDeTela === "home" &&
      enviouNaTelaRef.current === prev
    ) {
      enviouNaTelaRef.current = null;
      return;
    }

    enviouNaTelaRef.current = null;
    cancelarDebounce();
    setLocalValue(valueRef.current);
    setIsOpen(false);
  }, [chaveDeTela, cancelarDebounce]);

  // Handle clicking outside the container to dismiss dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Devolver o foco não pode reabrir as sugestões.
  const focoDevolvido = useRef(false);
  const fecharEVoltarAoCampo = useCallback(() => {
    setIsOpen(false);
    focoDevolvido.current = true;
    inputRef.current?.focus();
    focoDevolvido.current = false;
  }, []);

  // Esc em uma sugestão (ou no véu) fecha a caixa e volta ao campo.
  // Texto so de invisivel (U+200B, U+2800...) o `trim()` nao tira: e busca vazia.
  const showDropdown = isOpen && nomeTemConteudoVisivel(localValue);
  useEffect(() => {
    if (!showDropdown) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const alvo = event.target as Node | null;
      if (!alvo || !containerRef.current?.contains(alvo)) return;
      if (alvo === inputRef.current) return;
      fecharEVoltarAoCampo();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [showDropdown, fecharEVoltarAoCampo]);

  const handleClear = () => {
    haptic.light();
    enviouNaTelaRef.current = null;
    cancelarDebounce();
    setLocalValue("");
    onChange("");
    setIsOpen(false);
    if (inputRef.current) {
      inputRef.current.focus();
    }
  };

  const handleSuggestionClick = (suggestion: string, productId?: string) => {
    haptic.medium();
    if (productId && onProductClick) {
      // O texto digitado por cima do que o App guarda (os 150 ms ainda nao
      // passaram) NAO e enviado: o App acharia a cliente na tela do produto,
      // entenderia que ela buscou algo e a levaria de volta a Home. Mas o
      // campo tambem nao pode seguir mostrando um texto que a lista nao usa:
      // ao voltar, campo e lista discordariam. Ele volta ao termo que o App
      // guarda (o mesmo que filtra a lista); a troca tambem cancela o envio
      // pendente, porque o efeito do debounce so envia se campo e App diferem.
      setLocalValue(value);
      onProductClick(productId);
      setIsOpen(false);
      return;
    }
    marcarEnvioParaHome(suggestion);
    cancelarDebounce();
    setLocalValue(suggestion);
    onChange(suggestion, true);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setIsOpen(false);
    } else if (e.key === "Enter") {
      haptic.light();
      marcarEnvioParaHome(localValue);
      cancelarDebounce();
      // `true` limpa a categoria marcada; com o campo vazio (ou so espacos)
      // nao ha busca a confirmar, entao a categoria fica como esta.
      onChange(localValue, nomeTemConteudoVisivel(localValue));
      setIsOpen(false);
      if (inputRef.current) inputRef.current.blur();
    }
  };

  // Predictive term suggestions (autocomplete letter-by-letter)
  const predictedTerms = useMemo<string[]>(() => {
    // BUSCA-010 (#20): compara SEM acento nos dois lados, mas exibe o termo
    // como ele foi cadastrado -- quem digita "alianca" ve "Alianca" sugerido.
    const query = normalizarParaBusca(deferredLocalValue);
    if (!query) return [];
    const palavras = palavrasDaBusca(query);

    const termSet = new Set<string>();
    const termosVistos = new Set<string>();
    const adicionarTermo = (termo: string) => {
      const chave = chaveDaCategoria(termo);
      if (!chave || termosVistos.has(chave)) return;
      termosVistos.add(chave);
      termSet.add(termo);
    };

    products.forEach((p) => {
      if (!p.isActive) return;

      // Extract words from product name
      const words = p.name.split(/\s+/);
      words.forEach((w) => {
        // NFC antes de filtrar: com o acento separado (NFD), "Café" perdia o
        // acento. Fica só letra/número de qualquer alfabeto; pontuação sai.
        const clean = w
          .normalize("NFC")
          .replace(/[^\p{L}\p{N}]/gu, "")
          .trim();
        const cleanNormalizado = normalizeText(clean);
        if (
          cleanNormalizado.startsWith(query) &&
          cleanNormalizado.length >= query.length
        ) {
          const formatted =
            clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
          adicionarTermo(formatted);
        }
      });

      // Category match (prefixo, como as palavras do nome; o plural irregular
      // entra: "anel" sugere "Anéis")
      if (
        categoriaComecaCom(p.category, query, palavras) &&
        !escondidas.has(chaveDaCategoria(p.category))
      ) {
        adicionarTermo(p.category);
      }
    });

    // Etiquetas (`tags`) NAO sugerem termo: a lista nunca as procurou, entao
    // a sugestao levaria a "nenhum produto". Pelo mesmo motivo, so fica o
    // termo que a regra unica da busca acha em algum produto a venda (o termo
    // vira a busca ao toque; palavra de nome com hifen, por exemplo, perde o
    // hifen aqui e deixaria de achar o proprio produto).
    // So 4 sao mostrados: o laco PARA ao juntar 4 (testar o resto varreria o
    // catalogo inteiro por termo, a cada letra digitada). Mesma ordem de antes.
    const sugeridos: string[] = [];
    for (const termo of termSet) {
      if (
        products.some((p) => p.isActive && produtoCombinaComBusca(p, termo))
      ) {
        sugeridos.push(termo);
        if (sugeridos.length === 4) break;
      }
    }
    return sugeridos;
  }, [products, deferredLocalValue, escondidas]);

  // Matching categories
  const matchingCategories = useMemo<string[]>(() => {
    const query = normalizarParaBusca(deferredLocalValue);
    if (!query) return [];
    const palavras = palavrasDaBusca(query);

    const vistas = new Set<string>();
    const encontradas: string[] = [];
    products.forEach((p) => {
      if (!p.isActive) return;
      const chave = chaveDaCategoria(p.category);
      if (!chave || vistas.has(chave)) return;
      if (!categoriaCombina(p.category, palavras)) return;
      // Só oferece atalhos que a Home aceita (ativas, quando a lista chegou).
      if (
        listaDeCategoriasPronta ? !ativas.has(chave) : escondidas.has(chave)
      ) {
        return;
      }
      vistas.add(chave);
      encontradas.push(p.category);
    });

    return encontradas.slice(0, 3);
  }, [
    products,
    deferredLocalValue,
    ativas,
    escondidas,
    listaDeCategoriasPronta,
  ]);

  // Produtos que a busca acha, do mais ao menos relevante. QUEM decide se um
  // produto entra e' `produtoCombinaComBusca` -- a mesma regra da lista da
  // Home e da tela /search (todas as palavras, plural, nome/categoria/
  // descricao + cor/tamanho das variacoes). A pontuacao aqui so ORDENA; nao
  // decide quem entra. Antes dela vem a disponibilidade, como na lista da Home:
  // com muitos achados, os 6 da caixinha nao podem ser todos esgotados.
  const allResults = useMemo<ScoredProduct[]>(() => {
    const query = normalizarParaBusca(deferredLocalValue);
    if (!query) return [];
    const pontuar = pontuadorDaBusca(query);

    const achados = products
      .filter(
        (product) => product.isActive && produtoCombinaComBusca(product, query),
      )
      .map((product) => ({ ...product, score: pontuar(product) }));
    // Disponibilidade calculada uma vez por produto, fora da comparação (loja
    // grande: dentro dela eram ~2 x n log n varreduras das variações por letra).
    const disponivel = new Map(
      achados.map((item) => [item, produtoDisponivel(item) ? 1 : 0]),
    );
    return achados.sort(
      (a, b) =>
        (disponivel.get(b) ?? 0) - (disponivel.get(a) ?? 0) ||
        b.score - a.score,
    );
  }, [products, deferredLocalValue]);

  // A caixinha mostra no maximo 6, mas o numero do titulo e' o TOTAL: e' ele
  // que a lista inteira (o "Ver todos os resultados") vai mostrar.
  // Cada um leva a capa pela MESMA regra do cartao do catalogo (ProductCard):
  // a primeira foto REAL. Cadastro antigo guarda [marcador, foto real], e olhar
  // so a posicao 0 anunciava "Sem foto" para um produto que tem foto.
  const searchResults = useMemo(
    () =>
      allResults.slice(0, 6).map((item) => ({
        ...item,
        capa: soFotosReais(item.images)[0],
      })),
    [allResults],
  );

  let anuncioDaBusca = "";
  // O resultado adiado ainda pertence ao termo anterior enquanto se digita.
  if (
    showDropdown &&
    localValue === deferredLocalValue &&
    !loadingProducts &&
    !tentandoBusca &&
    !(catalogoIncompleto && catalogoErro)
  ) {
    const total = allResults.length;
    anuncioDaBusca =
      total === 0
        ? "Nenhum produto encontrado"
        : `${total} ${total === 1 ? "resultado" : "resultados"}`;
  }

  const esconderVerTodos =
    allResults.length === 0 &&
    !catalogoIncompleto &&
    !loadingProducts &&
    !catalogoErro;

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative z-[90] w-full overflow-hidden lg:overflow-visible",
        className,
      )}
    >
      {/* Uma única borda para o campo inteiro, com foco por toque ou teclado. */}
      <div
        className={cn(
          "relative flex h-10 items-center rounded-full border border-solid border-zinc-200/90 bg-white shadow-xs transition-colors duration-150 focus-within:border-zinc-500 focus-within:shadow-none",
          showDropdown ? "z-[60]" : "z-10",
        )}
      >
        <Search
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 transition-all duration-200 z-30",
            showDropdown ? "text-zinc-900 scale-110" : "text-zinc-400",
          )}
        />

        <Input
          ref={inputRef}
          id="global-search"
          name="search"
          value={localValue}
          onFocus={() => {
            if (focoDevolvido.current) return;
            if (localValue.trim().length > 0) setIsOpen(true);
          }}
          onClick={() => {
            if (nomeTemConteudoVisivel(localValue)) setIsOpen(true);
          }}
          onChange={(e) => {
            const val = e.target.value;
            setLocalValue(val);
            setIsOpen(val.trim().length > 0);
          }}
          onKeyDown={handleKeyDown}
          aria-label="Buscar produtos"
          title="Buscar produtos"
          // O contorno interno fica visível no teclado, mesmo com a cápsula recortada.
          // 30/10/2026: no celular, com Voltar + logo + sino ao lado, o campo
          // sobra com ~140px e o texto de apoio saía cortado ("Buscar p"). A
          // reserva da direita (40px) só serve ao X de limpar, que só existe
          // com texto; a da esquerda acompanha o ícone (16 + 16px). O que
          // ainda não couber termina em reticências.
          className={cn(
            "relative z-20 h-full rounded-full border-0 bg-transparent pl-10 text-sm font-bold tracking-tight text-zinc-900 shadow-none placeholder:font-medium placeholder:text-zinc-500 focus-visible:-outline-offset-2 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-zinc-700 focus-visible:ring-0",
            localValue ? "pr-10" : "pr-3 text-ellipsis",
          )}
          placeholder={placeholder}
          autoComplete="off"
          // Link colado de 300 letras estourava a caixinha; busca de produto
          // não precisa de mais que isso.
          maxLength={100}
        />

        {localValue && (
          <button
            type="button"
            onClick={handleClear}
            // Laudo 05/09, M4: X de 20px (size-5) era alvo de toque abaixo
            // do mínimo WCAG de 24px — pseudo-elemento invisível amplia a
            // área SEM mudar o visual. Laudo Opus 07/09 (M1): o X mora
            // DENTRO do campo, então o inset horizontal fica em 4px — com
            // 8px a área invadia o input e tocar a borda direita do campo
            // APAGAVA o texto em vez de focar. 20+8=28px de largura,
            // 20+16=36px de altura (mesma grafia do Header).
            className="absolute right-3 z-30 flex size-5 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 transition-all after:absolute after:-inset-x-1 after:-inset-y-2 after:content-[''] hover:bg-zinc-900 hover:text-white active:scale-90"
            aria-label="Limpar busca"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      <div role="status" className="sr-only">
        {anuncioDaBusca}
      </div>

      {/* Instant Predictive Search Floating Dropdown - ONLY SHOWS WHEN TYPING (localValue > 0) */}
      {showDropdown && (
        <>
          {/* Backdrop Blur Overlay - Starts BELOW Header so top bar stays pure clean white */}
          <button
            type="button"
            aria-label="Fechar busca"
            onClick={(e) => {
              if (e.detail === 0) fecharEVoltarAoCampo();
              else setIsOpen(false);
            }}
            className="backdrop-blur-xs fixed inset-x-0 bottom-0 top-[calc(var(--header-height)+var(--safe-area-top))] z-[80] w-full cursor-default border-none bg-black/25 p-0 text-left duration-200 animate-in fade-in lg:top-[73px]"
          />

          {/* Floating Solid White Card directly under Search Input */}
          <div
            style={
              // O teclado do celular se sobrepõe à página: 72vh passava por
              // baixo dele. Com teclado, o limite é a área visível menos o
              // topo do cartão e uma folga.
              teclado > 0
                ? {
                    maxHeight: `min(72vh, calc(${alturaVisivel}px - var(--header-height) - var(--safe-area-top) - 18px))`,
                  }
                : undefined
            }
            className="fixed inset-x-0 top-[calc(var(--header-height)+var(--safe-area-top)+6px)] z-[100] mx-auto max-h-[72vh] w-[calc(100vw-24px)] max-w-lg overflow-y-auto rounded-[28px] border border-zinc-200/90 bg-white p-4 shadow-[0_30px_70px_-15px_rgba(0,0,0,0.35)] duration-200 animate-in fade-in slide-in-from-top-2 sm:p-5 lg:absolute lg:inset-x-auto lg:left-0 lg:top-full lg:mx-0 lg:mt-2 lg:w-full lg:max-w-none"
          >
            {/* 1. PREDICTIVE AUTOCOMPLETE TERMS */}
            {predictedTerms.length > 0 && (
              <div className="mb-4 border-b border-zinc-100 pb-3">
                <div className="mb-2 flex items-center gap-1.5">
                  <Sparkles className="size-3.5 text-amber-500" />
                  <span className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
                    Sugestões de Busca
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {predictedTerms.map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => handleSuggestionClick(term)}
                      className="shadow-2xs flex min-h-11 items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-bold text-zinc-800 transition-all hover:border-zinc-900 hover:bg-zinc-900 hover:text-white active:scale-95"
                    >
                      <Search className="size-3 opacity-60" />
                      <span>{term}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 2. MATCHING CATEGORIES BADGES */}
            {matchingCategories.length > 0 && (
              <div className="mb-4 border-b border-zinc-100 pb-3">
                <div className="mb-2 flex items-center gap-1.5">
                  <Tag className="size-3.5 text-primary" />
                  <span className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
                    Categorias Encontradas
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {matchingCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        haptic.medium();
                        enviouNaTelaRef.current = null;
                        cancelarDebounce();
                        onCategorySelect?.(cat);
                        onChange("");
                        setLocalValue("");
                        setIsOpen(false);
                      }}
                      className="shadow-2xs flex min-h-11 items-center gap-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs font-bold text-primary-legivel transition-all hover:bg-primary hover:text-primary-foreground active:scale-95"
                    >
                      {/* Se o arquivo do desenho não baixa, fica a mesma
                          etiqueta do carregamento: um ícone nunca derruba a
                          busca (nem a tela inteira). */}
                      <LimiteDePedaco
                        fallback={() => <Tag className="size-3" />}
                      >
                        <Suspense fallback={<Tag className="size-3" />}>
                          <IconeDaCategoriaBuscada
                            nome={cat}
                            className="size-3"
                          />
                        </Suspense>
                      </LimiteDePedaco>
                      <span>{cat}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 3. PRODUCT RESULTS */}
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Search className="size-3.5 text-zinc-700" />
                  <span className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
                    {/* Meia lista não tem total: a contagem mentiria. */}
                    {catalogoParcial === true
                      ? "Produtos"
                      : `Produtos (${allResults.length})`}
                  </span>
                </div>
              </div>

              {searchResults.length > 0 ? (
                <div className="divide-y divide-zinc-100">
                  {searchResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSuggestionClick(item.name, item.id)}
                      className="group flex w-full items-center justify-between rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-white"
                    >
                      <div className="flex min-w-0 items-center gap-3.5 pr-2">
                        <div className="shadow-2xs relative size-12 flex-shrink-0 overflow-hidden rounded-xl border border-zinc-200/80 bg-zinc-100">
                          {/* Sem foto de verdade (lista vazia ou so a foto de
                              reserva do mapper, que mora no site de um
                              terceiro): o mesmo "Sem foto" local do resto da
                              loja, sem pedir nada à rede -- sem internet a
                              miniatura não quebra. */}
                          {item.capa === undefined ||
                          fotosComErro.includes(item.capa) ? (
                            <div
                              data-sem-foto
                              className="flex size-full items-center justify-center px-0.5 text-center text-[9px] font-medium leading-tight text-zinc-600"
                            >
                              Sem foto
                            </div>
                          ) : (
                            <img
                              // Miniatura leve (em 3G eram várias fotos grandes
                              // por letra digitada). O mesmo helper alimenta o
                              // useCacheWarmer: a string aquecida é esta.
                              src={miniaturaDaSugestao(item.capa)}
                              onError={(event) => {
                                if (
                                  !usarImagemOriginal(
                                    event.currentTarget,
                                    item.capa,
                                  )
                                )
                                  setFotosComErro((fotos) => [
                                    ...fotos,
                                    item.capa!,
                                  ]);
                              }}
                              alt=""
                              className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                              loading="lazy"
                              decoding="async"
                            />
                          )}
                          {item.isBestseller && (
                            <span className="absolute right-0.5 top-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-white" />
                          )}
                        </div>
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-[10px] font-extrabold uppercase tracking-wider text-zinc-600">
                            {item.category}
                          </span>
                          <span className="truncate text-xs font-bold text-zinc-900 transition-colors group-hover:text-primary-legivel">
                            {item.name}
                          </span>
                          <span className="flex items-baseline gap-1.5">
                            {precoDeVitrine(item).aPartirDe && (
                              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-600">
                                A partir de
                              </span>
                            )}
                            <span className="text-xs font-black text-zinc-800">
                              {formatCurrency(precoDeVitrine(item).preco)}
                            </span>
                            {!produtoDisponivel(item) && (
                              <span className="rounded-full bg-zinc-200 px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wider text-zinc-700">
                                Esgotado
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-shrink-0 items-center gap-1.5">
                        <ArrowRight className="size-4 text-zinc-400 transition-transform group-hover:translate-x-1 group-hover:text-zinc-900" />
                      </div>
                    </button>
                  ))}
                </div>
              ) : catalogoIncompleto && (loadingProducts || tentandoBusca) ? (
                <p
                  role="status"
                  className="py-8 text-center text-xs text-zinc-600"
                >
                  Carregando busca…
                </p>
              ) : catalogoIncompleto && catalogoErro ? (
                <div role="alert" className="py-8 text-center">
                  <p className="text-xs font-bold text-zinc-700">
                    Não conseguimos carregar a busca agora
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-600">
                    Verifique sua conexão e tente de novo.
                  </p>
                  <Button
                    onClick={() => {
                      void tentarBusca();
                    }}
                    className="mt-3 min-h-11 rounded-2xl text-xs font-bold"
                  >
                    Tentar de novo
                  </Button>
                </div>
              ) : (
                <div className="py-8 text-center">
                  <p className="break-words text-xs font-bold text-zinc-700 [overflow-wrap:anywhere]">
                    {temProdutosAVenda
                      ? `Nenhum produto encontrado para "${localValue}"`
                      : TITULO_BUSCA_SEM_PRODUTOS}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-600">
                    {temProdutosAVenda
                      ? "Tente pesquisar por categorias ou termos mais genéricos."
                      : TEXTO_BUSCA_SEM_PRODUTOS}
                  </p>
                </div>
              )}
            </div>

            {/* 4. ACTION BANNER FOR FULL SEARCH RESULTS */}
            {!esconderVerTodos && (
              <div className="sticky bottom-0 -mx-4 -mb-4 mt-3 border-t border-zinc-100 bg-white px-4 pb-4 pt-2.5 sm:-mx-5 sm:-mb-5 sm:px-5 sm:pb-5">
                <button
                  type="button"
                  onClick={() => {
                    haptic.medium();
                    marcarEnvioParaHome(localValue);
                    cancelarDebounce();
                    onChange(localValue, true);
                    setIsOpen(false);
                  }}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 px-4 py-3 text-xs font-bold text-white shadow-md transition-all hover:bg-zinc-800 active:scale-[0.98]"
                >
                  <Search className="size-3.5" />
                  <span className="min-w-0 truncate">
                    Ver todos os resultados para "{localValue}"
                  </span>
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
