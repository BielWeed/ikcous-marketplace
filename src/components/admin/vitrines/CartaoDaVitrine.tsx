import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import { Switch } from "@/components/ui/switch";
import {
  toqueAtravessouJanela,
  type useCarenciaDeToque,
} from "@/hooks/useCarenciaDeToque";
import { imagemRedimensionada, usarImagemOriginal } from "@/lib/imageUrl";
import {
  type LayoutDeOfertas,
  normalizarLayoutDeOfertas,
} from "@/lib/layout-de-ofertas";
import { pluralizar } from "@/lib/pluralizar";
import { cn } from "@/lib/utils";
import type { Product } from "@/types";
import { Reorder, useDragControls } from "framer-motion";
import {
  ArrowDown,
  ArrowUp,
  EyeOff,
  GripVertical,
  Hand,
  Tag,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  QUANTIDADE_PADRAO,
  type SecaoDaHome,
  tipoDaVitrine,
  tituloExibido,
} from "./tipos";

/** Miniaturas que cabem na linha do cartão no celular; o resto vira "+N". */
const MINIATURAS_VISIVEIS = 5;

/** Padrão fora de Ofertas: cartões do carrossel, cortados nas bordas (30x20). */
const ICONE_DO_CARROSSEL =
  "M0 1h6v18H0M9 1h12v18H9zM24 1h6M24 1v18h6M0 4h3v8H0M12 4h6v8h-6zM27 4h3v8h-3zM0 15h3m9 0h6m9 0h3";

/** Os quatro layouts, na ordem do seletor; miniaturas com viewBox 30x20. */
const OPCOES_DE_LAYOUT: readonly {
  layout: LayoutDeOfertas;
  nome: string;
  icone: string;
}[] = [
  {
    layout: "padrao",
    nome: "Padrão",
    icone: "M2 1h26v18H2zM5 4h20v9H5zM5 16h12m3 0h5",
  },
  {
    layout: "compacto",
    nome: "Compacto",
    icone:
      "M1 1h10v18H1zM14 1h10v18H14zM27 1h3M27 1v18h3M3 4h6v8H3zM16 4h6v8h-6zM3 15h6m7 0h6",
  },
  {
    layout: "lateral",
    nome: "Lateral",
    icone: "M1 2h28v16H1zM4 5h9v10H4zM16 6h10M16 10h7M16 14h4",
  },
  {
    layout: "lateral-duplo",
    nome: "Lateral em duas fileiras",
    icone: "M1 1h28v8H1zM1 11h28v8H1zM3 3h5v4H3zM3 13h5v4H3zM11 4h14M11 14h14",
  },
];

/**
 * O cartão de UMA vitrine — o mesmo molde para todas (de fábrica ou
 * personalizadas, ligadas ou desligadas): nome, tipo, liga/desliga e as fotos
 * dos produtos. Tocar em qualquer lugar do cartão abre o painel de edição
 * (o botão "esticado" por trás cobre o cartão inteiro; o liga/desliga, as
 * setas e a alça de arrastar ficam POR CIMA dele).
 *
 * Desligada: borda tracejada, fundo vazado, nome e fotos apagados — dá para
 * ver de longe o que a loja não está mostrando.
 */
/**
 * Foto de 42 px: pede a versão pequena, cai para a original se a pequena falha
 * e, se nem assim, troca para o ícone (antes ficava o ícone de imagem quebrada).
 */
function FotoDaMiniatura({ foto }: { readonly foto: string | undefined }) {
  const [fotoComErro, setFotoComErro] = useState<string | null>(null);
  if (!foto || foto === fotoComErro)
    return <Tag className="size-4 text-zinc-600" />;
  return (
    <img
      src={imagemRedimensionada(foto, { width: 120, quality: 70 })}
      alt=""
      loading="lazy"
      decoding="async"
      onError={(e) => {
        if (!usarImagemOriginal(e.currentTarget, foto)) setFotoComErro(foto);
      }}
      className="size-full object-cover"
    />
  );
}

export function CartaoDaVitrine({
  secao,
  indice,
  total,
  produtosEmExibicao,
  foraDaFaixa = null,
  escolhidos: escolhidosVivos,
  aoAbrir,
  aoAlternarAtiva,
  aoMover,
  aoSoltar,
  aoAlterarLayout,
  travado,
  catalogoFora = false,
  toqueCedo,
}: {
  readonly secao: SecaoDaHome;
  readonly indice: number;
  readonly total: number;
  readonly produtosEmExibicao: readonly Product[];
  /** "Ficaram de fora desta faixa: 2 esgotados, 1 sem foto" (vitrine automática com exclusões). */
  readonly foraDaFaixa?: string | null;
  /** Quantos dos escolhidos ainda existem na loja (o excluído não conta). */
  readonly escolhidos?: number;
  readonly aoAbrir: (id: string, gatilho: HTMLButtonElement) => void;
  readonly aoAlternarAtiva: (id: string) => void;
  readonly aoMover: (indice: number, direcao: "up" | "down") => void;
  readonly aoSoltar: () => void;
  readonly aoAlterarLayout: (id: string, layout: LayoutDeOfertas) => void;
  /** Ordem sendo gravada: nada no cartão responde até o banco confirmar. */
  readonly travado: boolean;
  /** Produtos ainda sem ler (ou erro): lista vazia não quer dizer "sem produtos". */
  readonly catalogoFora?: boolean;
  /** `useCarenciaDeToque` da lista: a vitrine que veio para baixo do dedo espera. */
  readonly toqueCedo?: ReturnType<typeof useCarenciaDeToque>;
}) {
  const toqueForaDeHora = (
    evento: Parameters<typeof toqueAtravessouJanela>[0],
  ) => toqueAtravessouJanela(evento) || toqueCedo?.(evento);
  const setaAcionada = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (travado || !setaAcionada.current) return;
    const seta = setaAcionada.current;
    setaAcionada.current = null;
    if (
      document.activeElement === document.body ||
      document.activeElement === seta
    )
      seta.focus();
  }, [travado, indice]);
  const controles = useDragControls();
  const titulo = tituloExibido(secao);
  const { rotulo, Icone } = tipoDaVitrine(secao);
  const manual = (secao.productIds?.length ?? 0) > 0;
  const escolhidos = escolhidosVivos ?? secao.productIds?.length ?? 0;
  const maximo = secao.maxItems ?? QUANTIDADE_PADRAO;
  const visiveis = produtosEmExibicao.slice(0, MINIATURAS_VISIVEIS);
  const restantes = produtosEmExibicao.length - visiveis.length;

  return (
    <Reorder.Item
      as="div"
      value={secao}
      dragListener={false}
      dragControls={controles}
      onDragEnd={aoSoltar}
      className="relative list-none"
    >
      <div
        data-testid="cartao-vitrine"
        data-vitrine-id={secao.id}
        data-ativa={secao.active ? "true" : "false"}
        className={cn(
          "relative rounded-2xl border p-3 pl-2 transition-colors lg:p-5 lg:pl-4 xl:grid xl:grid-cols-2 xl:gap-x-6",
          secao.active
            ? "border-admin-border bg-zinc-900/40"
            : "border-dashed border-admin-border bg-transparent",
        )}
      >
        <button
          type="button"
          aria-label={`Editar vitrine ${titulo}`}
          onClick={(evento) => aoAbrir(secao.id, evento.currentTarget)}
          disabled={travado}
          className="absolute inset-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold/60"
        >
          <span
            aria-hidden="true"
            data-ajuste-so-desktop=""
            data-ajuste-vitrine-editar=""
          >
            Editar
          </span>
        </button>

        <div
          data-ajuste-vitrine-cabecalho=""
          className="pointer-events-none relative flex items-center gap-1.5 xl:col-span-2"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Arrastar vitrine ${titulo} para reordenar`}
            onPointerDown={(evento) => controles.start(evento)}
            disabled={travado}
            className="pointer-events-auto relative flex h-9 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-zinc-400 before:absolute before:-inset-x-2.5 before:-inset-y-1 before:content-[''] active:cursor-grabbing"
          >
            <GripVertical className="size-4" />
          </button>

          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "truncate text-[15px] font-bold tracking-tight",
                secao.active ? "text-white" : "text-zinc-400",
              )}
            >
              {titulo}
            </p>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-zinc-400">
              <span className="inline-flex items-center gap-1 rounded-[7px] bg-white/5 px-1.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                <Icone className="size-3 text-zinc-400" />
                {rotulo}
              </span>
              <span
                aria-hidden="true"
                className="size-[3px] rounded-full bg-zinc-600"
              />
              {secao.active ? (
                <span className="whitespace-nowrap">
                  {manual
                    ? pluralizar(escolhidos, "escolhido", "escolhidos")
                    : "automático"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-zinc-400">
                  <EyeOff className="size-3" />
                  oculta da loja
                </span>
              )}
              <span data-ajuste-so-desktop="" data-ajuste-vitrine-quantidade="">
                Até {maximo}
                {!secao.active && manual
                  ? ` · ${pluralizar(escolhidos, "escolhido", "escolhidos")}`
                  : ""}
              </span>
            </div>
          </div>

          <Switch
            checked={secao.active}
            onClick={toqueForaDeHora}
            onCheckedChange={() => aoAlternarAtiva(secao.id)}
            aria-label={`Exibir na loja: ${titulo}`}
            disabled={travado}
            // A chave do painel inteiro (chave-do-painel.css): trilho 44×26
            // verde quando ligada, cinza quando desligada, bolinha branca com
            // sombra, nos três temas. Antes o trilho ligado era `bg-foreground`
            // (branco no Escuro) com a bolinha branca do Switch base: ligada,
            // a bolinha sumia (1,04:1).
            // Tablet (768 px+): 1 px fora dos 26 px do desenho o toque caía no
            // "Editar vitrine" que fica atrás. A área de toque da chave é
            // 44×44 (26 do trilho + 9 em cima e embaixo) e NÃO se alarga além
            // dos 44 do trilho: o resto do cartão segue clicável para editar.
            className={cn(CHAVE_DO_PAINEL, "pointer-events-auto")}
          />
          <span
            aria-hidden="true"
            data-ajuste-so-desktop=""
            data-ajuste-vitrine-visibilidade=""
          >
            {secao.active ? "Visível" : "Oculta"}
          </span>
        </div>

        <div
          data-miniaturas
          className={cn(
            "pointer-events-none relative ml-7 mt-3 flex flex-wrap items-center gap-1.5 xl:col-start-1 xl:row-start-2",
            !secao.active && "opacity-40 grayscale",
          )}
        >
          {visiveis.length === 0 ? (
            <span className="flex h-[42px] items-center rounded-[12px] border border-dashed border-admin-border-strong px-3 text-xs font-semibold text-zinc-400">
              {catalogoFora ? "—" : "Sem produtos"}
            </span>
          ) : (
            visiveis.map((produto) => (
              <span
                key={produto.id}
                className="relative flex size-[42px] shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-admin-border bg-zinc-800"
                title={produto.name}
              >
                <FotoDaMiniatura foto={produto.images?.[0]} />
              </span>
            ))
          )}
          {restantes > 0 ? (
            <span className="flex size-[42px] shrink-0 items-center justify-center rounded-[12px] bg-white/5 text-xs font-bold text-zinc-300">
              +{restantes}
            </span>
          ) : null}
        </div>
        {foraDaFaixa ? (
          <p
            data-testid="vitrine-fora-da-faixa"
            className={cn(
              "pointer-events-none relative ml-7 mt-1.5 text-xs font-medium text-zinc-400 xl:col-span-2 xl:row-start-3",
              !secao.active && "opacity-60",
            )}
          >
            {foraDaFaixa}
          </p>
        ) : null}

        <div
          data-ajuste-vitrine-controles=""
          className="pointer-events-none relative ml-7 mt-3 flex flex-wrap items-center gap-1.5 xl:col-start-2 xl:row-start-2 xl:ml-0"
        >
          <span
            className={cn(
              "flex h-[30px] items-center whitespace-nowrap rounded-[10px] border border-admin-border bg-white/5 px-2.5 text-xs font-semibold text-zinc-300",
              !secao.active && "opacity-50",
            )}
          >
            Até {maximo}
          </span>
          {manual ? (
            <span
              className={cn(
                "flex h-[30px] items-center whitespace-nowrap gap-1.5 rounded-[10px] border border-admin-gold/25 bg-admin-gold/10 px-2.5 text-xs font-semibold text-admin-gold",
                !secao.active && "opacity-50",
              )}
            >
              <Hand className="size-3.5" />
              Escolhidos ({escolhidos})
            </span>
          ) : (
            <span
              className={cn(
                "flex h-[30px] items-center whitespace-nowrap rounded-[10px] border border-admin-border bg-white/5 px-2.5 text-xs font-semibold text-zinc-300",
                !secao.active && "opacity-50",
              )}
            >
              Escolher produtos
            </span>
          )}

          <div className="pointer-events-auto ml-auto flex gap-1">
            <button
              type="button"
              onClick={(evento) => {
                if (toqueForaDeHora(evento)) return;
                if (!travado && indice > 0) {
                  if (document.activeElement === evento.currentTarget)
                    setaAcionada.current = evento.currentTarget;
                  aoMover(indice, "up");
                }
              }}
              aria-disabled={travado || indice === 0}
              aria-label={`Subir vitrine ${titulo}`}
              title="Subir"
              className="flex size-11 items-center justify-center rounded-[10px] border border-solid border-admin-border bg-white/5 text-zinc-300 transition-colors hover:bg-white/10 hover:text-white aria-disabled:opacity-25"
            >
              <ArrowUp className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={(evento) => {
                if (toqueForaDeHora(evento)) return;
                if (!travado && indice < total - 1) {
                  if (document.activeElement === evento.currentTarget)
                    setaAcionada.current = evento.currentTarget;
                  aoMover(indice, "down");
                }
              }}
              aria-disabled={travado || indice === total - 1}
              aria-label={`Descer vitrine ${titulo}`}
              title="Descer"
              className="flex size-11 items-center justify-center rounded-[10px] border border-solid border-admin-border bg-white/5 text-zinc-300 transition-colors hover:bg-white/10 hover:text-white aria-disabled:opacity-25"
            >
              <ArrowDown className="size-3.5" />
            </button>
          </div>
        </div>
        <div
          data-ajuste-vitrine-layouts=""
          className="pointer-events-none relative -mb-1.5 ml-7 mt-1.5 flex flex-wrap items-center gap-1 text-xs font-semibold text-zinc-300 xl:col-span-2 xl:row-start-4"
        >
          Layout
          {OPCOES_DE_LAYOUT.map(({ layout, nome, icone }) => {
            const marcado = normalizarLayoutDeOfertas(secao.layout) === layout;
            return (
              <button
                type="button"
                key={layout}
                aria-label={`Layout ${nome}`}
                aria-pressed={marcado}
                disabled={travado}
                onClick={(evento) => {
                  if (!toqueForaDeHora(evento))
                    aoAlterarLayout(secao.id, layout);
                }}
                className="pointer-events-auto h-11 disabled:opacity-50"
              >
                <span
                  className={cn(
                    "flex h-8 items-center gap-1 rounded-[10px] border px-1.5",
                    marcado
                      ? "border-solid border-foreground bg-admin-hover text-foreground"
                      : "border-admin-border bg-white/5",
                  )}
                >
                  <svg
                    aria-hidden="true"
                    width="30"
                    height="20"
                    viewBox="0 0 30 20"
                    fill="none"
                    stroke="currentColor"
                  >
                    <path
                      d={
                        layout === "padrao" && secao.id !== "offers"
                          ? ICONE_DO_CARROSSEL
                          : icone
                      }
                    />
                  </svg>
                  {nome}
                  {marcado && " ✓"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Reorder.Item>
  );
}
