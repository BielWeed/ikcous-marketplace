import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { isViewTransitionSupported } from "@/hooks/useViewTransition";
import { ehMarcadorDeFoto } from "@/lib/foto-do-produto";
import {
  comMarcaDeTentativa,
  conjuntoComMarcaDeTentativa,
  conjuntoDeImagens,
  imagemRedimensionada,
  usarImagemOriginal,
} from "@/lib/imageUrl";
import { cn } from "@/lib/utils";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

// Mesma sequência do LazyImage (vitrine): espera (ms) antes de cada nova
// tentativa AUTOMÁTICA de uma foto que falhou. O tamanho da lista é o teto --
// depois dela só o toque da cliente tenta de novo.
const ESPERAS_DE_NOVA_TENTATIVA_MS: readonly number[] = [1500, 3000];

// ±20% sobre a espera, para fotos que falham juntas não tentarem em rajada.
function comVariacao(esperaMs: number): number {
  return Math.round(esperaMs * (0.8 + Math.random() * 0.4));
}

/**
 * Foto que falha numa rede fraca não é definitiva na primeira vez. `ciclo`
 * conta os pedidos já refeitos: serve de `key` da <img> (elemento novo, pedido
 * novo) e de marca na URL (`_r=N`, para não reaproveitar uma falha guardada).
 * A original tentada pelo `usarImagemOriginal` (transformação fora do ar) vem
 * ANTES; só a falha da original gasta uma tentativa automática.
 */
function useFotoQueTentaDeNovo(foto: string) {
  const [ciclo, setCiclo] = useState(0);
  const [desistiu, setDesistiu] = useState(false);
  const [aguardandoRetentativa, setAguardandoRetentativa] = useState(false);
  const automaticasRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const limparTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  useEffect(() => limparTimer, [limparTimer]);

  const aoFalhar = (imagem: HTMLImageElement) => {
    if (usarImagemOriginal(imagem, comMarcaDeTentativa(foto, ciclo))) return;
    const espera = ESPERAS_DE_NOVA_TENTATIVA_MS.at(automaticasRef.current);
    if (espera === undefined) {
      setAguardandoRetentativa(false);
      setDesistiu(true);
      return;
    }
    setAguardandoRetentativa(true);
    if (timerRef.current) return;
    automaticasRef.current += 1;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setAguardandoRetentativa(false);
      setCiclo((c) => c + 1);
    }, comVariacao(espera));
  };

  // Toque da cliente no aviso: pede de novo na hora e devolve o fôlego das
  // tentativas automáticas.
  const tentarDeNovo = useCallback(() => {
    limparTimer();
    automaticasRef.current = 0;
    setAguardandoRetentativa(false);
    setDesistiu(false);
    setCiclo((c) => c + 1);
  }, [limparTimer]);

  return { ciclo, desistiu, aguardandoRetentativa, aoFalhar, tentarDeNovo };
}

interface FotoDaFaixaProps {
  foto: string;
  nome: string;
  posicao: number;
  /** Só a primeira foto, quando a transição de vista está ligada. */
  comTransicao: boolean;
  aoTentarDeNovo?: () => void;
}

/** A foto grande de uma posição da faixa, com nova tentativa e aviso. */
function FotoDaFaixa({
  foto,
  nome,
  posicao,
  comTransicao,
  aoTentarDeNovo,
}: FotoDaFaixaProps) {
  const { ciclo, desistiu, aguardandoRetentativa, aoFalhar, tentarDeNovo } =
    useFotoQueTentaDeNovo(foto);
  const [cicloCarregado, setCicloCarregado] = useState<number | null>(null);
  const [fundoFalhouNoCiclo, setFundoFalhouNoCiclo] = useState<number | null>(
    null,
  );
  if (!foto || ehMarcadorDeFoto(foto)) {
    return (
      <div
        role="img"
        aria-label={`${nome} (sem foto)`}
        className="flex size-full items-center justify-center bg-zinc-100"
      >
        <span className="px-2 text-center text-xs font-medium text-zinc-600">
          Sem foto
        </span>
      </div>
    );
  }
  const mostrarFundo =
    !desistiu && !aguardandoRetentativa && fundoFalhouNoCiclo !== ciclo;
  return (
    <>
      {!desistiu && (
        <img
          key={ciclo}
          src={comMarcaDeTentativa(
            imagemRedimensionada(foto, { width: 960, quality: 80 }),
            ciclo,
          )}
          srcSet={conjuntoComMarcaDeTentativa(
            conjuntoDeImagens(foto, [480, 640, 960, 1280], 80) || undefined,
            ciclo,
          )}
          // Ocupa a largura toda no celular; a partir do desktop fica limitada pela altura.
          sizes="(min-width: 1024px) 720px, 100vw"
          alt={nome}
          draggable={false}
          onLoad={() => setCicloCarregado(ciclo)}
          onError={(event) => {
            setCicloCarregado(null);
            aoFalhar(event.currentTarget);
          }}
          className="main-product-image relative z-[1] h-full w-auto max-w-full select-none object-contain"
          // Só a primeira foto é pedida já; as outras esperam a faixa
          // chegar perto delas.
          loading={posicao === 0 ? "eager" : "lazy"}
          fetchPriority={posicao === 0 ? "high" : "auto"}
          decoding="async"
          style={
            {
              viewTransitionName: comTransicao ? "product-image" : undefined,
              opacity: cicloCarregado === ciclo ? undefined : 0,
            } as CSSProperties
          }
        />
      )}
      {/* Cópia decorativa borrada da própria foto (200px, mesma das miniaturas):
          preenche a moldura atrás da imagem inteira sem cortá-la. Fica depois
          no DOM (atrás via z-0) para manter a foto principal como primeira
          <img>; some quando a foto falha e desaparece em silêncio se ela mesma
          falhar. */}
      {mostrarFundo && (
        <img
          key={`fundo-${ciclo}`}
          src={comMarcaDeTentativa(
            imagemRedimensionada(foto, { width: 200, quality: 80 }),
            ciclo,
          )}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={(event) => {
            if (
              usarImagemOriginal(
                event.currentTarget,
                comMarcaDeTentativa(foto, ciclo),
              )
            ) {
              return;
            }
            setFundoFalhouNoCiclo(ciclo);
          }}
          loading={posicao === 0 ? "eager" : "lazy"}
          decoding="async"
          className="pointer-events-none absolute inset-0 z-0 size-full scale-110 select-none object-cover opacity-60 blur-2xl"
        />
      )}
      {/* Falha definitiva (as novas tentativas automáticas acabaram): aviso
          discreto, e o toque pede a foto de novo. `z-10` e `stopPropagation`
          como no LazyImage: o toque não pode cair na foto nem subir. */}
      {desistiu && (
        <button
          type="button"
          aria-label={`A foto de ${nome} não carregou. Toque para tentar de novo`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            tentarDeNovo();
            aoTentarDeNovo?.();
          }}
          className="absolute inset-0 z-10 flex items-center justify-center bg-zinc-50"
        >
          <span className="px-2 text-center text-xs font-medium text-zinc-600">
            Toque para tentar de novo
          </span>
        </button>
      )}
    </>
  );
}

/** Miniatura reutilizada na lateral (celular) e embaixo (computador): tenta de novo sozinha. */
function Miniatura({
  foto,
  posicao,
  registrarRetentativa,
  classeDaImagem,
}: {
  foto: string;
  posicao: number;
  registrarRetentativa: (posicao: number, retentar: () => void) => () => void;
  classeDaImagem: string;
}) {
  const { ciclo, desistiu, aoFalhar, tentarDeNovo } =
    useFotoQueTentaDeNovo(foto);
  if (!foto || ehMarcadorDeFoto(foto) || desistiu) {
    return (
      <span
        ref={(elemento) => {
          if (elemento && desistiu) {
            return registrarRetentativa(posicao, tentarDeNovo);
          }
        }}
        aria-hidden="true"
        className="flex size-full items-center justify-center bg-zinc-100 text-center text-[10px] leading-tight text-zinc-600"
      >
        Sem foto
      </span>
    );
  }
  return (
    <img
      key={ciclo}
      src={comMarcaDeTentativa(
        imagemRedimensionada(foto, { width: 200, quality: 80 }),
        ciclo,
      )}
      alt=""
      draggable={false}
      onError={(event) => aoFalhar(event.currentTarget)}
      loading="lazy"
      decoding="async"
      className={classeDaImagem}
    />
  );
}

interface GaleriaDoProdutoProps {
  /** Todas as fotos da galeria, na ordem em que a cliente as percorre. */
  fotos: string[];
  nome: string;
  /** Foto em primeiro plano (0 = a primeira). */
  indice: number;
  onMudarIndice: (indice: number) => void;
  /** Botões que flutuam sobre a foto (favoritar, compartilhar). */
  acoes?: ReactNode;
}

/**
 * Galeria de fotos da página do produto.
 *
 * As fotos ficam lado a lado numa faixa que rola na horizontal com ENCAIXE
 * (CSS scroll-snap): no celular a cliente passa as fotos com o dedo, e quem
 * resolve o gesto, a inércia e o encaixe é o próprio navegador -- sem
 * biblioteca e sem tratar toque na mão. Miniaturas na lateral esquerda (abaixo
 * de 1024px) e embaixo (no computador) andam a faixa até a foto pedida.
 *
 * A foto em primeiro plano é a que está encaixada na faixa; `indice` e a
 * posição de rolagem se mantêm iguais nos dois sentidos (ver `destinoRef`).
 */
export function GaleriaDoProduto({
  fotos,
  nome,
  indice,
  onMudarIndice,
  acoes,
}: GaleriaDoProdutoProps) {
  const computador = useTelaDeComputador();
  // Só miniaturas que desistiram oferecem uma retentativa. Um conjunto por
  // posição permite registrar tanto a miniatura lateral quanto a do computador
  // sem uma apagar a outra; a retirada do aviso remove a própria ação.
  const retentativasDasMiniaturas = useRef(new Map<number, Set<() => void>>());
  const registrarRetentativaDaMiniatura = useCallback(
    (posicao: number, retentar: () => void) => {
      const mapa = retentativasDasMiniaturas.current;
      let conjunto = mapa.get(posicao);
      if (!conjunto) {
        conjunto = new Set();
        mapa.set(posicao, conjunto);
      }
      conjunto.add(retentar);
      return () => {
        conjunto.delete(retentar);
        if (conjunto.size === 0) mapa.delete(posicao);
      };
    },
    [],
  );
  const faixaRef = useRef<HTMLDivElement>(null);
  const colunaMiniaturasRef = useRef<HTMLDivElement>(null);
  // Foto que uma rolagem INICIADA POR NÓS (miniatura, escolha de variação)
  // ainda está alcançando. Enquanto existe, os eventos de rolagem do caminho
  // são ignorados -- sem isso a miniatura ativa piscaria por todas as fotos do
  // meio e o efeito de baixo refaria o pedido.
  const destinoRef = useRef<number | null>(null);
  // Foto que a cliente está vendo, para o observador de largura (abaixo) não
  // depender do índice do render em que foi criado.
  const indiceRef = useRef(indice);
  // Última largura medida pelo observador (0 = ainda não mede, ex.: sem
  // ResizeObserver): um scroll que chega com outra largura veio do reencaixe
  // do navegador, não da cliente.
  const larguraRef = useRef(0);
  const total = fotos.length;

  // `indice` mudou por fora (miniatura, variação): leva a faixa até lá. Se a
  // faixa já está ali (o gesto da cliente foi quem mudou o índice), não faz
  // nada. Com um destino NOSSO ainda pendente a faixa pode "estar" na foto
  // pedida só porque o deslize anterior mal começou: aí o pedido novo segue e
  // cancela o antigo.
  useEffect(() => {
    indiceRef.current = indice;
    const faixa = faixaRef.current;
    if (!faixa || faixa.clientWidth === 0) return;
    const atual = Math.round(faixa.scrollLeft / faixa.clientWidth);
    if (atual === indice && destinoRef.current === null) return;
    destinoRef.current = indice;
    const semMovimento = globalThis.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    )?.matches;
    faixa.scrollTo?.({
      left: indice * faixa.clientWidth,
      behavior: semMovimento ? "auto" : "smooth",
    });
  }, [indice]);

  // Quando há muitas fotos e a coluna lateral rola na vertical, mantém a
  // miniatura atual visível dentro da própria coluna (sem rolar a página).
  useEffect(() => {
    const coluna = colunaMiniaturasRef.current;
    if (!coluna || coluna.scrollHeight <= coluna.clientHeight) return;
    const ativa = coluna.children.item(indice) as HTMLElement | null;
    if (!ativa) return;
    const margem = 2;
    const topoDaAtiva = ativa.offsetTop - margem;
    const fundoDaAtiva = ativa.offsetTop + ativa.offsetHeight + margem;
    let destino: number | null = null;
    if (topoDaAtiva < coluna.scrollTop) {
      destino = Math.max(0, topoDaAtiva);
    } else if (fundoDaAtiva > coluna.scrollTop + coluna.clientHeight) {
      destino = fundoDaAtiva - coluna.clientHeight;
    }
    if (destino === null) return;
    const semMovimento = globalThis.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    )?.matches;
    coluna.scrollTo?.({
      top: destino,
      behavior: semMovimento ? "auto" : "smooth",
    });
  }, [indice, total]);

  // O navegador avisa quando a rolagem assenta: libera o filtro acima mesmo
  // que a rolagem tenha parado antes do destino (ex.: foto removida).
  useEffect(() => {
    const faixa = faixaRef.current;
    if (!faixa) return;
    const assentou = () => {
      destinoRef.current = null;
    };
    faixa.addEventListener("scrollend", assentou);
    return () => faixa.removeEventListener("scrollend", assentou);
  }, []);

  // A largura da faixa mudou (janela redimensionada, tablet ou celular
  // girado): o navegador guarda o scrollLeft em PIXELS e reencaixa na foto
  // mais próxima -- medido em 15/11, 1280 -> 1000 -> 1280 px na foto 3 mostrava
  // a 4. Devolve a faixa à foto da cliente (rolagem instantânea) e marca o
  // destino para o aviso de rolagem dessa troca não virar escolha dela.
  useEffect(() => {
    const faixa = faixaRef.current;
    if (!faixa || typeof ResizeObserver === "undefined") return;
    larguraRef.current = faixa.clientWidth;
    const observador = new ResizeObserver(() => {
      const largura = faixa.clientWidth;
      if (largura === larguraRef.current) return;
      larguraRef.current = largura;
      if (largura === 0) return;
      const alvo = indiceRef.current * largura;
      if (faixa.scrollLeft === alvo) return;
      destinoRef.current = indiceRef.current;
      faixa.scrollTo?.({ left: alvo, behavior: "auto" });
    });
    observador.observe(faixa);
    return () => observador.disconnect();
  }, []);

  const aoRolar = () => {
    const faixa = faixaRef.current;
    if (!faixa || faixa.clientWidth === 0) return;
    // O scroll do reencaixe pode chegar ANTES do observador: não o leia como
    // escolha da cliente -- o observador já vai devolver a faixa à foto dela.
    if (larguraRef.current && faixa.clientWidth !== larguraRef.current) return;
    const atual = Math.round(faixa.scrollLeft / faixa.clientWidth);
    if (destinoRef.current !== null) {
      if (atual === destinoRef.current) destinoRef.current = null;
      return;
    }
    if (atual !== indice && atual >= 0 && atual < total) onMudarIndice(atual);
  };

  // A cliente pegou a faixa (dedo, roda do mouse, teclado): o gesto dela
  // manda, qualquer destino pendente nosso deixa de valer.
  const gestoDaCliente = () => {
    destinoRef.current = null;
  };

  const varias = total > 1;

  return (
    <>
      <div
        data-produto-peca="foto"
        className={cn(
          "group relative aspect-[4/3] overflow-hidden rounded-b-[2rem] bg-[#F8F9FA] sm:aspect-[4/3]",
          "lg:aspect-square lg:w-full lg:max-h-[calc(100dvh-var(--header-height)-220px)] lg:rounded-3xl",
          // Ring sutil de definição: a caixa #F8F9FA sobre página branca
          // "sumia" no desktop (achado da prévia de 29/09) -- o traço
          // quase invisível separa a galeria do fundo sem virar cartão.
          "lg:ring-1 lg:ring-zinc-950/5",
        )}
      >
        <div
          ref={faixaRef}
          // tabIndex: a faixa é rolável -- sem foco, o teclado não a alcança.
          tabIndex={varias ? 0 : undefined}
          role={varias ? "region" : undefined}
          aria-roledescription={varias ? "carrossel" : undefined}
          aria-label={varias ? `Fotos de ${nome}` : undefined}
          onScroll={aoRolar}
          onPointerDown={gestoDaCliente}
          onWheel={gestoDaCliente}
          onKeyDown={gestoDaCliente}
          className={cn(
            "scrollbar-hide relative flex size-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
          )}
        >
          {total === 0 && (
            <FotoDaFaixa foto="" nome={nome} posicao={0} comTransicao={false} />
          )}
          {fotos.map((foto, posicao) => (
            <div
              key={`${foto}-${posicao}`}
              role={varias ? "group" : undefined}
              aria-roledescription={varias ? "foto" : undefined}
              aria-label={varias ? `${posicao + 1} de ${total}` : undefined}
              // `relative` + `isolate` + `overflow-hidden`: o fundo borrado e o
              // aviso de nova tentativa ficam presos a ESTA foto, e o `z-10` do
              // aviso não vaza para as miniaturas nem ações da moldura.
              className="relative isolate flex size-full shrink-0 basis-full snap-center snap-always items-center justify-center overflow-hidden"
            >
              <FotoDaFaixa
                foto={foto}
                nome={nome}
                posicao={posicao}
                aoTentarDeNovo={() => {
                  const retentativas =
                    retentativasDasMiniaturas.current.get(posicao);
                  if (!retentativas) return;
                  for (const retentar of [...retentativas]) {
                    retentar();
                  }
                }}
                comTransicao={
                  isViewTransitionSupported && posicao === 0 && indice === 0
                }
              />
            </div>
          ))}
        </div>

        {/* Coluna de miniaturas na lateral esquerda (abaixo de 1024px): fica
            dentro da moldura sem mexer na altura da galeria. O `::after` com
            `-inset-1` amplia o alvo de toque sobre a área de padding (32+8 =
            40px abaixo de 360px, 36+8 = 44px em 360px+) saindo só 2px além da
            borda de 2px, sem invadir a vizinha (gap-1.5 = 6px). */}
        {varias && (
          <div
            ref={colunaMiniaturasRef}
            // `p-1`: o anel de foco ocupa 3px e o `overflow` o cortava.
            className={cn(
              "scrollbar-hide absolute left-2 top-1/2 z-10 flex max-h-[calc(100%-16px)] -translate-y-1/2 flex-col gap-1.5 overflow-y-auto overscroll-y-contain p-1",
              "lg:hidden",
            )}
          >
            {fotos.map((foto, posicao) => (
              <button
                key={`${foto}-${posicao}`}
                type="button"
                onClick={() => onMudarIndice(posicao)}
                aria-label={`Foto ${posicao + 1} de ${total}`}
                aria-current={posicao === indice ? "true" : undefined}
                className={cn(
                  "relative size-9 shrink-0 rounded-[10px] border-2 border-solid bg-zinc-50 shadow-sm transition-colors",
                  "min-[360px]:size-10",
                  "after:absolute after:-inset-1 after:content-['']",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-legivel focus-visible:ring-offset-1",
                  posicao === indice
                    ? "border-primary-legivel"
                    : "border-white",
                )}
              >
                <span className="block size-full overflow-hidden rounded-[8px]">
                  <Miniatura
                    foto={foto}
                    posicao={posicao}
                    registrarRetentativa={registrarRetentativaDaMiniatura}
                    classeDaImagem="size-full object-cover"
                  />
                </span>
              </button>
            ))}
          </div>
        )}

        {/* O leitor de tela ouve a foto nova quando a faixa muda. */}
        {varias && (
          <span aria-live="polite" className="sr-only">
            {`Foto ${indice + 1} de ${total}`}
          </span>
        )}

        {acoes}
      </div>

      {computador && varias && (
        <div
          data-produto-peca="miniaturas"
          className="lg:mt-4 lg:flex lg:flex-wrap lg:gap-3"
          role="group"
          aria-label="Fotos do produto"
        >
          {fotos.map((foto, posicao) => (
            <button
              key={`${foto}-${posicao}`}
              type="button"
              aria-label={`Ver foto ${posicao + 1} de ${total}`}
              aria-current={posicao === indice ? "true" : undefined}
              onClick={() => onMudarIndice(posicao)}
              className={cn(
                "lg:size-[72px] lg:overflow-hidden lg:rounded-xl lg:border-2 lg:bg-zinc-50 lg:p-1 lg:transition-colors lg:focus-visible:outline-none lg:focus-visible:ring-2 lg:focus-visible:ring-primary-legivel lg:focus-visible:ring-offset-2 lg:shadow-sm",
                posicao === indice
                  ? "lg:border-primary-legivel"
                  : "lg:border-zinc-200 lg:hover:border-zinc-400",
              )}
            >
              <Miniatura
                foto={foto}
                posicao={posicao}
                registrarRetentativa={registrarRetentativaDaMiniatura}
                classeDaImagem="lg:size-full lg:object-contain"
              />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
