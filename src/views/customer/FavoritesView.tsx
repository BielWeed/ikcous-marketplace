import { GRADE_DE_PRODUTOS_NO_COMPUTADOR } from "@/components/desktop/medidas";
import { FaixaDeCatalogoParcial } from "@/components/ui/custom/FaixaDeCatalogoParcial";
import { ProductCard } from "@/components/ui/custom/ProductCard";
import {
  classeDaListaDaLoja,
  protegerToqueFora,
} from "@/components/ui/custom/lista-da-loja";
import "@/components/ui/custom/lista-da-loja.css";
import { useStore } from "@/contexts/StoreContext";
import { useFavorites } from "@/hooks/useFavorites";
import { usePrefetchOnHover } from "@/hooks/usePrefetchOnHover";
import { compararNomes } from "@/lib/comparar-nomes";
import { promessasDeFrete } from "@/lib/estrategias-de-frete";
import { precoDeVitrine } from "@/lib/preco-de-vitrine";
import { cn } from "@/lib/utils";
import "./FavoritesView.css";
import type { Product, View } from "@/types";
import { haptic } from "@/utils/haptic";
import {
  ArrowDownUp,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Heart,
  RotateCw,
} from "lucide-react";
import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

interface FavoritesViewProps {
  favorites: Product[];
  loading?: boolean;
  onToggleFavorite: (product: Product) => void;
  onProductClick: (productId: string) => void;
  onNavigate: (view: View) => void;
  selectedProductId?: string;
  /** Controla se a aba está visível: inativa desliga os listeners globais de
   * rolagem/teclado/resize dos atalhos de categoria, evitando reflow em aba oculta. */
  isActive?: boolean;
  /** O carrinho do App (mesma função que a Home recebe). Sem ela os cards
   * ficam sem como adicionar: viram "Ver produto" em vez de fingir que
   * adicionaram. */
  onAddToCart?: (
    product: Product,
    quantity?: number,
    variantId?: string,
    variantNames?: string,
  ) => unknown;
}

/** Quantos itens cada categoria mostra antes de "Ver todos". */
const ITENS_POR_CATEGORIA = 3;
/** Atalhos de categoria só valem a pena a partir de 3 categorias. */
const CATEGORIAS_PARA_ATALHOS = 3;
const SEM_CATEGORIA = "Outros";
const TECLAS_DE_ROLAGEM = new Set([
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "ArrowUp",
  "ArrowDown",
  " ",
]);

const textoDeProdutos = (n: number) =>
  `${n} ${n === 1 ? "produto" : "produtos"}`;

/**
 * Favoritos que não chegaram ao servidor depois do login ficam numa fila
 * invisível (não entram na lista nem nos corações). Esta linha diz quantos
 * faltam e deixa tentar na hora: o retry automático só roda quando a internet
 * volta, e falha do servidor com a rede de pé nunca dispara esse sinal.
 */
function AvisoDeFavoritosRetidos({
  quantidade,
  onTentarAgora,
}: Readonly<{ quantidade: number; onTentarAgora: () => Promise<void> }>) {
  const [tentando, setTentando] = useState(false);
  const tentandoRef = useRef(false);
  if (quantidade <= 0) return null;
  const tentar = async () => {
    if (tentandoRef.current) return;
    tentandoRef.current = true;
    setTentando(true);
    try {
      await onTentarAgora();
    } finally {
      tentandoRef.current = false;
      setTentando(false);
    }
  };
  return (
    <div
      role="status"
      data-favoritos-aviso=""
      className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100 lg:mx-0"
    >
      <span>
        {quantidade}{" "}
        {quantidade === 1
          ? "favorito ainda está sendo salvo"
          : "favoritos ainda estão sendo salvos"}
      </span>
      <button
        type="button"
        onClick={() => {
          void tentar();
        }}
        disabled={tentando}
        className="min-h-11 rounded-full px-3 font-semibold underline underline-offset-2 disabled:opacity-60"
      >
        {tentando ? "Tentando..." : "Tentar agora"}
      </button>
    </div>
  );
}

/**
 * Favorito de quem tem conta cujo produto a loja pausou (ou tirou do catálogo)
 * some da lista; sem este aviso a pessoa achava que tinha perdido o favorito.
 */
function AvisoDeFavoritosIndisponiveis({
  quantidade,
  onLimpar,
}: Readonly<{ quantidade: number; onLimpar: () => Promise<void> }>) {
  const [limpando, setLimpando] = useState(false);
  const limpandoRef = useRef(false);
  if (quantidade <= 0) return null;
  const limpar = async () => {
    if (limpandoRef.current) return;
    limpandoRef.current = true;
    setLimpando(true);
    try {
      await onLimpar();
    } finally {
      limpandoRef.current = false;
      setLimpando(false);
    }
  };
  return (
    <div
      role="status"
      data-favoritos-aviso=""
      className="mx-4 mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100 lg:mx-0"
    >
      {quantidade === 1
        ? "1 favorito seu não está disponível na loja."
        : `${quantidade} favoritos seus não estão disponíveis na loja.`}
      <button
        type="button"
        disabled={limpando}
        onClick={() => {
          void limpar();
        }}
        className="ml-2 min-h-11 rounded-full px-3 font-semibold underline underline-offset-2 disabled:opacity-60"
      >
        {limpando ? "Limpando..." : "Limpar indisponíveis"}
      </button>
    </div>
  );
}

interface Secao {
  nome: string;
  itens: Product[];
}

const ROTULO_ORDEM = new Map([
  ["menor", "Menor preço"],
  ["maior", "Maior preço"],
  ["nome", "A–Z"],
]);

export const FavoritesView = React.memo(function FavoritesView({
  favorites,
  loading = false,
  onToggleFavorite,
  onProductClick,
  onNavigate,
  selectedProductId,
  isActive = true,
  onAddToCart,
}: FavoritesViewProps) {
  const {
    config,
    products,
    loadingProducts,
    catalogoErro,
    catalogoParcial,
    fetchProducts,
  } = useStore();
  const [tentandoCatalogo, setTentandoCatalogo] = useState(false);
  const tentandoCatalogoRef = useRef(false);
  const tentarCatalogoDeNovo = async () => {
    if (tentandoCatalogoRef.current) return;
    tentandoCatalogoRef.current = true;
    setTentandoCatalogo(true);
    try {
      await fetchProducts();
    } finally {
      tentandoCatalogoRef.current = false;
      setTentandoCatalogo(false);
    }
  };
  // B3 do item 2 da fila (19/09): o selo "Frete Grátis" do card obedece ao
  // preset da LOJA (ProductCard-520), derivado do MESMO config que já
  // alimentava `showRating` — mesmo padrão do ProductView.
  const promessasDaLoja = useMemo(() => promessasDeFrete(config), [config]);
  const { prefetchView } = usePrefetchOnHover();
  // A LISTA continua vindo por props (App.tsx é o dono do fluxo); o estado
  // de ERRO do fetch vem direto do contexto — falha de consulta não pode
  // renderizar o mesmo "lista vazia" de quem nunca favoritou nada.
  const {
    erro: favoritosErro,
    refresh: favoritosRefresh,
    pendingCount,
    retentarPendentes,
    favoritosIndisponiveis,
    favoritosSalvos,
    limparIndisponiveis,
  } = useFavorites();
  const indisponiveis = favoritosIndisponiveis ?? 0;
  // Catálogo vazio não confirma indisponível para quem tem conta (não há o
  // que limpar), mas a lista vazia também não pode dizer que não há favoritos.
  const semNenhumDisponivel = indisponiveis > 0 || (favoritosSalvos ?? 0) > 0;
  const idBase = useId();
  const listaRef = useRef<HTMLDivElement>(null);
  const tituloFavoritosRef = useRef<HTMLHeadingElement>(null);
  const focoAposRemover = useRef<HTMLButtonElement | null | undefined>(
    undefined,
  );
  const [idRemovido, setIdRemovido] = useState<string | null>(null);
  const remocaoConfirmada =
    idRemovido !== null &&
    !favorites.some((produto) => produto.id === idRemovido)
      ? idRemovido
      : null;

  useLayoutEffect(() => {
    if (!remocaoConfirmada || focoAposRemover.current === undefined) return;
    const alvo = focoAposRemover.current;
    focoAposRemover.current = undefined;
    if (document.activeElement !== document.body) return;
    (alvo?.isConnected ? alvo : tituloFavoritosRef.current)?.focus();
  }, [remocaoConfirmada]);
  const [comDesconto, setComDesconto] = useState(false);
  const tituloDaListaRef = useRef<HTMLHeadingElement>(null);
  const focarListaAposLimpar = useRef(false);

  useLayoutEffect(() => {
    if (comDesconto || !focarListaAposLimpar.current) return;
    focarListaAposLimpar.current = false;
    tituloDaListaRef.current?.focus();
  }, [comDesconto]);

  const [ordem, setOrdem] = useState("original");
  // Fechar a lista da ordem num toque fora não pode apertar o que está embaixo.
  // Escondida em outra aba, a tela não registra escuta global nenhuma.
  useEffect(() => (isActive ? protegerToqueFora() : undefined), [isActive]);
  const [expandidas, setExpandidas] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [categoriaAtiva, setCategoriaAtiva] = useState("");
  const travarRef = useRef<(() => void) | null>(null);

  const { descontos, secoes, total } = useMemo(() => {
    const promocionais = new Set<string>();
    for (const produto of favorites) {
      // UI-191 (G3): "Com desconto" é o preço de VITRINE (menor das opções à
      // venda) abaixo do "De" -- o mesmo que o card mostra.
      if (precoDeVitrine(produto).precoOriginal !== null) {
        promocionais.add(produto.id);
      }
    }
    const visiveis = favorites.filter(
      (produto) => !comDesconto || promocionais.has(produto.id),
    );
    // A ordem recebida já é a da lista salva. Nunca ordenar a prop no lugar.
    if (ordem === "nome") {
      visiveis.sort((a, b) => compararNomes(a.name, b.name));
    } else if (ordem !== "original") {
      visiveis.sort(
        (a, b) =>
          (precoDeVitrine(a).preco - precoDeVitrine(b).preco) *
          (ordem === "maior" ? -1 : 1),
      );
    }
    // As seções seguem a ordem em que cada categoria aparece na lista SALVA
    // (não pulam de lugar ao trocar a ordem); a ordem escolhida vale dentro
    // de cada uma.
    const porCategoria = new Map<string, Product[]>();
    for (const produto of favorites) {
      porCategoria.set(produto.category || SEM_CATEGORIA, []);
    }
    for (const produto of visiveis) {
      porCategoria.get(produto.category || SEM_CATEGORIA)?.push(produto);
    }
    const secoes: Secao[] = [];
    for (const [nome, itens] of porCategoria) {
      if (itens.length > 0) secoes.push({ nome, itens });
    }
    return { descontos: promocionais.size, secoes, total: visiveis.length };
  }, [favorites, comDesconto, ordem]);

  const idDaSecao = (indice: number) => `${idBase}-secao-${indice}`;
  const mostrarAtalhos = secoes.length >= CATEGORIAS_PARA_ATALHOS;
  const chaveDasSecoes = secoes.map((secao) => secao.nome).join("\u0000");
  const atalhoAtivo = secoes.some((secao) => secao.nome === categoriaAtiva)
    ? categoriaAtiva
    : (secoes[0]?.nome ?? "");

  // O atalho ativo acompanha a seção que está na tela, nos DOIS sentidos da
  // rolagem. Calculado por POSIÇÃO a cada rolagem (e não por "seção que
  // entrou"): um observador de interseção só avisa de quem entra, e rolando
  // para cima a seção de cima nunca "entra" de novo. Regra: ativa é a última
  // seção cujo topo já passou de 35% da altura da tela; no fim da página, a
  // última (seções curtas no fim nunca chegariam ao topo). A rolagem pode ser
  // da janela ou de um contêiner: o `capture` pega as duas.
  useEffect(() => {
    if (!mostrarAtalhos || !isActive) return;
    let quadro = 0;
    let pendente = false;
    const calcular = (alvo: EventTarget | null) => {
      const secoesEl =
        listaRef.current?.querySelectorAll<HTMLElement>("[data-secao]");
      if (!secoesEl || secoesEl.length === 0) return;
      // Rolagem de algo que não contém a lista (ex.: a faixa de atalhos
      // andando de lado) não diz nada sobre a seção em vista.
      if (alvo instanceof Element && !alvo.contains(listaRef.current)) return;
      const rolado = alvo instanceof Element ? alvo : document.documentElement;
      const noFim =
        rolado.scrollHeight > rolado.clientHeight + 2 &&
        rolado.scrollTop + rolado.clientHeight >= rolado.scrollHeight - 2;
      let ativa = secoesEl[0];
      if (noFim) {
        ativa = secoesEl[secoesEl.length - 1];
      } else {
        const linha = window.innerHeight * 0.35;
        for (const el of secoesEl) {
          if (el.getBoundingClientRect().top <= linha) ativa = el;
        }
      }
      const nome = ativa.dataset.secao;
      if (nome) setCategoriaAtiva(nome);
    };
    // Toque num atalho: o chip tocado vale até a rolagem suave ACABAR. Sem
    // isso o chip perderia o destaque no primeiro quadro (a posição ainda é a
    // antiga), passaria por todas as seções do caminho e, numa seção curta
    // perto do fim, a última tomaria o destaque. Quem solta a trava: o evento
    // `scrollend` (quando o navegador tem), ~150ms sem rolagem (nem todo
    // celular dispara `scrollend`), o teto de ~1s, ou o usuário pegando o
    // comando (toque, roda do mouse, tecla de rolagem). Soltar NÃO recalcula:
    // a próxima rolagem manual é que volta a mandar.
    // O Chrome dispara um `scrollend` ESPÚRIO logo no começo da rolagem suave
    // (medido: 1ms depois do primeiro `scroll`, ainda na posição inicial); por
    // isso o `scrollend` só vale depois que a posição realmente andou.
    let travado = false;
    let posicaoInicial: number | null = null;
    let andou = false;
    let ocioso: ReturnType<typeof setTimeout> | undefined;
    let teto: ReturnType<typeof setTimeout> | undefined;
    const liberar = () => {
      travado = false;
      clearTimeout(ocioso);
      clearTimeout(teto);
    };
    const esperarFimDaRolagem = (ms: number) => {
      clearTimeout(ocioso);
      ocioso = setTimeout(liberar, ms);
    };
    travarRef.current = () => {
      travado = true;
      posicaoInicial = null;
      andou = false;
      clearTimeout(teto);
      teto = setTimeout(liberar, 1000);
      // Se a página nem chegar a rolar (já estava lá), nenhum scroll virá.
      esperarFimDaRolagem(300);
    };
    const aoRolar = (evento: Event) => {
      if (travado) {
        const posicao = (
          evento.target instanceof Element
            ? evento.target
            : document.documentElement
        ).scrollTop;
        if (posicaoInicial === null) posicaoInicial = posicao;
        else if (posicao !== posicaoInicial) andou = true;
        esperarFimDaRolagem(150);
        return;
      }
      agendar(evento);
    };
    const agendar = (evento: Event) => {
      if (pendente) return;
      pendente = true;
      quadro = window.requestAnimationFrame(() => {
        pendente = false;
        // Um quadro agendado ANTES do toque não pode sobrescrevê-lo.
        if (!travado) calcular(evento.target);
      });
    };
    const aoFimDaRolagem = () => {
      if (andou) liberar();
    };
    const aoAssumirComando = (evento: Event) => {
      if (
        evento.type === "keydown" &&
        !TECLAS_DE_ROLAGEM.has((evento as KeyboardEvent).key)
      ) {
        return;
      }
      liberar();
    };
    const opcoes = { capture: true, passive: true } as const;
    document.addEventListener("scroll", aoRolar, opcoes);
    document.addEventListener("scrollend", aoFimDaRolagem, opcoes);
    document.addEventListener("touchstart", aoAssumirComando, opcoes);
    document.addEventListener("wheel", aoAssumirComando, opcoes);
    document.addEventListener("keydown", aoAssumirComando, opcoes);
    window.addEventListener("resize", aoRolar, { passive: true });
    return () => {
      document.removeEventListener("scroll", aoRolar, { capture: true });
      document.removeEventListener("scrollend", aoFimDaRolagem, {
        capture: true,
      });
      document.removeEventListener("touchstart", aoAssumirComando, {
        capture: true,
      });
      document.removeEventListener("wheel", aoAssumirComando, {
        capture: true,
      });
      document.removeEventListener("keydown", aoAssumirComando, {
        capture: true,
      });
      window.removeEventListener("resize", aoRolar);
      if (pendente) window.cancelAnimationFrame(quadro);
      liberar();
      travarRef.current = null;
    };
  }, [mostrarAtalhos, chaveDasSecoes, isActive]);

  const irParaSecao = (nome: string, indice: number) => {
    setCategoriaAtiva(nome);
    travarRef.current?.();
    const reduzir = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    document.getElementById(idDaSecao(indice))?.scrollIntoView?.({
      behavior: reduzir ? "auto" : "smooth",
      block: "start",
    });
  };

  const alternarSecao = (nome: string) => {
    setExpandidas((atual) => {
      const proximo = new Set(atual);
      if (!proximo.delete(nome)) proximo.add(nome);
      return proximo;
    });
  };

  const handleToggleFavorite = useCallback(
    (product: Product) => {
      haptic.light();
      onToggleFavorite(product);
    },
    [onToggleFavorite],
  );

  const removerPeloCoracao = useCallback(
    (produto: Product, evento: React.MouseEvent) => {
      focoAposRemover.current = undefined;
      if (document.activeElement === evento.currentTarget) {
        const cartoes = Array.from(
          listaRef.current?.querySelectorAll(".favorites-product-card") ?? [],
        );
        const atual = cartoes.findIndex((cartao) =>
          cartao.contains(evento.currentTarget),
        );
        if (atual >= 0) {
          const vizinho = cartoes[atual + 1] ?? cartoes[atual - 1];
          focoAposRemover.current =
            vizinho?.querySelector<HTMLButtonElement>("h3 button") ?? null;
        }
      }
      setIdRemovido(produto.id);
      handleToggleFavorite(produto);
    },
    [handleToggleFavorite],
  );

  const handleProductClick = useCallback(
    (productId: string) => {
      haptic.medium();
      onProductClick(productId);
    },
    [onProductClick],
  );

  // Mesmos dois caminhos da Home. O card chama `onAddToCart(produto, clique)`:
  // o invólucro entrega só o produto — o clique no lugar de `quantity` viraria
  // quantidade. Com opções (tamanho/cor), o card abre a folha e entrega
  // variação + quantidade escolhidas.
  const handleAddToCart = useCallback(
    (product: Product) => onAddToCart?.(product),
    [onAddToCart],
  );
  const handleAddToCartWithVariants = useCallback(
    (
      product: Product,
      variantId: string | undefined,
      variantNames: string,
      quantity = 1,
    ) => {
      return onAddToCart?.(product, quantity, variantId, variantNames);
    },
    [onAddToCart],
  );

  const handlePrefetchProductDetail = useCallback(() => {
    prefetchView("product-detail");
  }, [prefetchView]);

  // A lista é o cruzamento dos ids salvos com o catálogo: sem catálogo ela
  // vem vazia mesmo para quem tem favoritos. Carregando ou falhado, a tela não
  // pode afirmar "você ainda não tem favoritos" (Home e Busca já separam isso).
  // Só a 1ª página na tela (1ª visita de loja grande) também é "sem catálogo":
  // o favorito pode estar numa página que ainda não chegou.
  const semCatalogo =
    favorites.length === 0 &&
    (products.length === 0 || catalogoParcial === true);

  if (loading || (semCatalogo && (loadingProducts || tentandoCatalogo))) {
    return (
      <div
        data-favoritos-view="carregando"
        className="pb-customer min-h-full overflow-x-hidden bg-background"
      >
        <header data-favoritos-cabecalho="" className="px-4 pb-4 pt-5 lg:px-0">
          <h1 className="text-3xl font-bold tracking-tight">Favoritos</h1>
        </header>
        <div
          role="status"
          aria-label="Carregando favoritos"
          className="px-4 lg:grid lg:grid-cols-2 lg:gap-4 lg:px-0"
        >
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              data-favoritos-cartao-esqueleto=""
              className="flex min-h-[112px] items-center gap-3 border-b border-border py-2"
            >
              <div className="size-[88px] shrink-0 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                <div className="h-4 w-1/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              </div>
              <div hidden aria-hidden="true" data-favoritos-acoes-esqueleto="">
                <span />
                <span />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (favoritosErro && favorites.length === 0) {
    return (
      <div
        data-favoritos-view="erro"
        className="pb-customer flex min-h-full flex-col items-center justify-center px-4 py-16 text-center"
      >
        <div className="mb-5 flex size-20 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-950/40">
          <Heart aria-hidden="true" className="size-9 text-amber-600" />
        </div>
        <h2 className="mb-2 text-lg font-bold text-foreground">
          Não conseguimos carregar
        </h2>
        <p className="mb-7 max-w-xs text-sm leading-relaxed text-muted-foreground">
          {favoritosErro} Verifique sua conexão e tente de novo.
        </p>
        <button
          type="button"
          onClick={() => favoritosRefresh()}
          className="min-h-11 rounded-full bg-foreground px-6 text-sm font-semibold text-background active:scale-95"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  if (semCatalogo && catalogoErro) {
    return (
      <div
        role="alert"
        data-favoritos-view="erro"
        className="pb-customer flex min-h-full flex-col items-center justify-center px-4 py-16 text-center"
      >
        <div className="mb-5 flex size-20 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-950/40">
          <Heart aria-hidden="true" className="size-9 text-amber-600" />
        </div>
        <h2 className="mb-2 text-lg font-bold text-foreground">
          Não conseguimos carregar
        </h2>
        <p className="mb-7 max-w-xs text-sm leading-relaxed text-muted-foreground">
          Não deu para carregar os produtos da loja. Verifique sua conexão e
          tente de novo.
        </p>
        <button
          type="button"
          onClick={() => {
            void tentarCatalogoDeNovo();
          }}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-foreground px-6 text-sm font-semibold text-background active:scale-95"
        >
          <RotateCw aria-hidden="true" className="size-4" />
          Tentar de novo
        </button>
      </div>
    );
  }

  const anuncioDosFavoritos = (
    <p role="status" className="sr-only">
      {favorites.length === 0
        ? "Nenhum favorito"
        : remocaoConfirmada !== null
          ? `Favorito removido. ${favorites.length} ${favorites.length === 1 ? "restante" : "restantes"}`
          : total === 0
            ? "Nenhum favorito com esses filtros."
            : `${total} ${total === 1 ? "produto encontrado" : "produtos encontrados"}`}
    </p>
  );

  if (favorites.length === 0) {
    // Defeito da prova de rua (01/09): para o DONO da loja (logado como
    // admin) a lista do contexto carrega o catálogo INTEIRO, inclusive
    // pausados — e a sugestão acabava anunciando produto que a loja não
    // está vendendo. Sugestão só de produto ATIVO.
    const suggestedProducts =
      products?.filter((p) => p.isActive).slice(0, 4) || [];

    return (
      <div
        data-favoritos-view="vazio"
        className="pb-customer min-h-full min-w-0 overflow-x-hidden bg-background text-foreground"
      >
        {anuncioDosFavoritos}
        <header data-favoritos-cabecalho="" className="px-4 pb-4 pt-5 lg:px-0">
          <h1
            ref={tituloFavoritosRef}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight"
          >
            Favoritos
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {semNenhumDisponivel
              ? "Nenhum produto disponível agora"
              : "Nenhum produto salvo ainda"}
          </p>
        </header>

        <AvisoDeFavoritosIndisponiveis
          quantidade={indisponiveis}
          onLimpar={limparIndisponiveis}
        />
        <AvisoDeFavoritosRetidos
          quantidade={pendingCount ?? 0}
          onTentarAgora={() => retentarPendentes({ avisarFalha: true })}
        />

        <div
          data-favoritos-painel="vazio"
          className="flex flex-col items-center px-6 pb-6 pt-10 text-center lg:items-center lg:px-0 lg:py-12 lg:text-center [html[data-theme-mode=glass]_&]:bg-card"
        >
          <div className="mb-6 grid size-28 place-items-center rounded-full bg-muted">
            <Heart
              aria-hidden="true"
              className="size-12 text-muted-foreground"
            />
          </div>
          <h2 className="text-xl font-bold">
            {semNenhumDisponivel
              ? "Seus favoritos estão indisponíveis agora"
              : "Você ainda não tem favoritos"}
          </h2>
          <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted-foreground">
            Toque no coração de um produto para guardar ele aqui.
          </p>
          <button
            type="button"
            onClick={() => {
              haptic.medium();
              onNavigate("home");
            }}
            className="mt-6 flex min-h-12 items-center gap-2 rounded-full bg-foreground px-8 text-sm font-semibold text-card active:scale-95"
          >
            Ver produtos
            <ArrowRight aria-hidden="true" className="size-4" />
          </button>
        </div>

        {/* Quick Suggestions Block */}
        {suggestedProducts.length > 0 && (
          <div
            data-favoritos-sugestoes=""
            className="mx-4 mt-4 border-t border-border pt-6 lg:mx-0"
          >
            <div className="mb-4">
              {/* UI-191 (G7): são só os 4 primeiros produtos ativos -- "Mais
                  Amados" afirmava um ranking que a loja não mede. */}
              <h3 className="text-base font-bold">Alguns produtos da loja</h3>
              <p className="text-xs text-muted-foreground">
                Toque no coração para salvar nos seus favoritos.
              </p>
            </div>

            <div
              data-favoritos-grade-sugestoes=""
              className={cn(
                "grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3",
                GRADE_DE_PRODUTOS_NO_COMPUTADOR,
                "lg:gap-x-6 lg:gap-y-10",
                // Só 4 sugestões: com 5 colunas sobrava um furo à direita.
                "xl:grid-cols-4",
              )}
            >
              {suggestedProducts.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  isFavorite={false}
                  onToggleFavorite={handleToggleFavorite}
                  onClick={handleProductClick}
                  onAddToCart={onAddToCart ? handleAddToCart : undefined}
                  onAddToCartWithVariants={
                    onAddToCart ? handleAddToCartWithVariants : undefined
                  }
                  showRating={config.enableReviews}
                  promessasDeFrete={promessasDaLoja}
                  onMouseEnter={handlePrefetchProductDetail}
                  onTouchStart={handlePrefetchProductDetail}
                  selectedProductId={selectedProductId}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-favoritos-view="lista"
      className="pb-customer min-h-full min-w-0 overflow-x-hidden bg-background text-foreground"
    >
      {anuncioDosFavoritos}
      <header
        data-favoritos-cabecalho=""
        className="flex flex-wrap items-center justify-between gap-3 px-4 pb-3 pt-5 lg:px-0"
      >
        <div className="min-w-0">
          <h1
            ref={tituloFavoritosRef}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight"
          >
            Favoritos
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {textoDeProdutos(favorites.length)} que você salvou
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="favorites-chip"
            aria-pressed={comDesconto}
            onClick={() => {
              setIdRemovido(null);
              setComDesconto(!comDesconto);
            }}
          >
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-emerald-600"
            />
            Com desconto{descontos > 0 ? ` ${descontos}` : ""}
          </button>
          <label
            className={cn("favorites-chip relative", classeDaListaDaLoja())}
            aria-current={ordem !== "original" ? "true" : undefined}
          >
            <ArrowDownUp aria-hidden="true" className="size-4" />
            {ROTULO_ORDEM.get(ordem) ?? "Ordem"}
            <select
              aria-label="Ordem dos favoritos"
              className="absolute inset-0 size-full cursor-pointer opacity-0"
              value={ordem}
              onChange={(event) => setOrdem(event.target.value)}
            >
              <optgroup label="Ordenar por">
                <option value="original">Ordem original</option>
                <option value="menor">Menor preço</option>
                <option value="maior">Maior preço</option>
                <option value="nome">A–Z</option>
              </optgroup>
            </select>
          </label>
        </div>
      </header>

      <AvisoDeFavoritosIndisponiveis
        quantidade={indisponiveis}
        onLimpar={limparIndisponiveis}
      />
      <AvisoDeFavoritosRetidos
        quantidade={pendingCount ?? 0}
        onTentarAgora={() => retentarPendentes({ avisarFalha: true })}
      />
      {catalogoParcial === true &&
        catalogoErro === true &&
        (!loadingProducts || tentandoCatalogo) && (
          <FaixaDeCatalogoParcial
            tentando={tentandoCatalogo || loadingProducts}
            onTentarDeNovo={() => {
              void tentarCatalogoDeNovo();
            }}
            className="mx-4 mb-3 lg:mx-0"
          />
        )}

      {/* A releitura falhou DEPOIS de a lista carregar: o contexto mantém a
       * lista antiga e só grava `erro`. Sem este recado, a lista velha parecia
       * atual (favorito tirado em outro aparelho seguia com o coração cheio).
       * Com a lista vazia o erro tem tela própria (mais acima). O `erro` é
       * limpo no próximo sucesso, e o recado some junto. */}
      {favoritosErro && (
        <div
          role="status"
          data-favoritos-aviso=""
          className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 text-[13px] leading-5 text-amber-800 dark:text-amber-300 lg:mx-0"
        >
          <p className="py-2">
            Não conseguimos atualizar seus favoritos. A lista pode estar
            desatualizada.
          </p>
          <button
            type="button"
            onClick={() => favoritosRefresh()}
            className="min-h-11 shrink-0 rounded-xl px-2 font-bold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {mostrarAtalhos && (
        <nav
          aria-label="Categorias"
          className="favorites-atalhos mx-4 mb-1 flex min-w-0 gap-2 overflow-x-auto pb-1 lg:mx-0"
        >
          {secoes.map((secao, indice) => (
            <button
              key={secao.nome}
              type="button"
              className="favorites-chip"
              aria-current={atalhoAtivo === secao.nome ? "true" : undefined}
              onClick={() => irParaSecao(secao.nome, indice)}
            >
              {secao.nome} {secao.itens.length}
            </button>
          ))}
        </nav>
      )}

      {total === 0 && (
        <div
          data-favoritos-painel="filtro"
          className="px-4 py-10 text-center text-sm"
        >
          <div hidden aria-hidden="true">
            <Heart />
          </div>
          <p className="text-muted-foreground">
            Nenhum favorito com esses filtros.
          </p>
          <button
            type="button"
            className="mt-3 min-h-11 rounded-full border border-border bg-card px-5 font-semibold text-card-foreground"
            onClick={() => {
              focarListaAposLimpar.current = true;
              setIdRemovido(null);
              setComDesconto(false);
            }}
          >
            Limpar filtros
          </button>
        </div>
      )}

      <div ref={listaRef} className="px-4 lg:px-0">
        {secoes.map((secao, indice) => {
          const aberta = expandidas.has(secao.nome);
          const temMais = secao.itens.length > ITENS_POR_CATEGORIA;
          const itens =
            aberta || !temMais
              ? secao.itens
              : secao.itens.slice(0, ITENS_POR_CATEGORIA);
          const idTitulo = `${idDaSecao(indice)}-titulo`;
          const idLista = `${idDaSecao(indice)}-lista`;
          return (
            <section
              key={secao.nome}
              id={idDaSecao(indice)}
              data-secao={secao.nome}
              aria-labelledby={idTitulo}
              className="scroll-mt-4 pt-5"
            >
              <div
                data-favoritos-secao-titulo=""
                className="flex items-baseline justify-between gap-3"
              >
                <h2
                  id={idTitulo}
                  ref={indice === 0 ? tituloDaListaRef : undefined}
                  tabIndex={indice === 0 ? -1 : undefined}
                  className="min-w-0 break-words text-lg font-bold"
                >
                  {secao.nome}
                </h2>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {textoDeProdutos(secao.itens.length)}
                </span>
              </div>
              <ul id={idLista} className="lg:grid lg:grid-cols-2 lg:gap-4">
                {itens.map((product) => (
                  <li key={product.id} className="lg:min-w-0 lg:max-w-full">
                    <ProductCard
                      layout="linha"
                      className="favorites-product-card"
                      product={product}
                      isFavorite={true}
                      onToggleFavorite={removerPeloCoracao}
                      onClick={handleProductClick}
                      onAddToCart={onAddToCart ? handleAddToCart : undefined}
                      onAddToCartWithVariants={
                        onAddToCart ? handleAddToCartWithVariants : undefined
                      }
                      showRating={config.enableReviews}
                      promessasDeFrete={promessasDaLoja}
                      onMouseEnter={handlePrefetchProductDetail}
                      onTouchStart={handlePrefetchProductDetail}
                      selectedProductId={selectedProductId}
                    />
                  </li>
                ))}
              </ul>
              {temMais && (
                <div
                  data-favoritos-expandir=""
                  className="mt-3 flex justify-center"
                >
                  <button
                    type="button"
                    className="favorites-chip"
                    aria-expanded={aberta}
                    aria-controls={idLista}
                    onClick={() => alternarSecao(secao.nome)}
                  >
                    {aberta
                      ? "Mostrar menos"
                      : `Ver todos (${secao.itens.length})`}
                    {aberta ? (
                      <ChevronUp aria-hidden="true" className="size-4" />
                    ) : (
                      <ChevronDown aria-hidden="true" className="size-4" />
                    )}
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div
        data-favoritos-rodape=""
        className="flex justify-center px-4 pb-4 pt-6"
      >
        <button
          onClick={() => {
            haptic.medium();
            onNavigate("home");
          }}
          type="button"
          aria-label="Ver mais produtos"
          className="group flex min-h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold text-foreground active:scale-95 motion-reduce:transition-none"
        >
          Ver mais produtos
          <ArrowRight aria-hidden="true" className="size-4" />
        </button>
      </div>
    </div>
  );
});
