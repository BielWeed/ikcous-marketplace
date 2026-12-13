import { LazyImage } from "@/components/LazyImage";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO } from "@/lib/cor-do-preco-promocional";
import { LIMIAR_PADRAO_DE_ESTOQUE } from "@/lib/limiar-de-estoque";
import { percentualDeDesconto } from "@/lib/percentual-de-desconto";
import { textoEstoqueBaixo } from "@/lib/texto-estoque-baixo";
import { cn, formatCurrency } from "@/lib/utils";
import type { Product } from "@/types";
import {
  coresDoNome,
  estiloDaAmostra,
  nomeEhDeCor,
} from "@/utils/cor-da-variacao";
import {
  type EixoDaVariacao,
  type ModeloDeEixos,
  disponibilidadeDoValor,
} from "@/utils/eixos-da-variacao";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ImageIcon,
  Loader2,
  ShoppingCart,
} from "lucide-react";
import type { ComponentProps } from "react";
import { QuantitySelector } from "./QuantitySelector";

function BolinhaDaCor({
  eixo,
  valor,
  selecionada = false,
}: {
  eixo: EixoDaVariacao;
  valor?: string;
  selecionada?: boolean;
}) {
  const amostra = valor && nomeEhDeCor(eixo.nome) ? coresDoNome(valor) : [];
  return amostra.length > 0 ? (
    <span
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 rounded-full border",
        selecionada
          ? "border-transparent ring-1 ring-white"
          : "border-black/15",
      )}
      style={estiloDaAmostra(amostra)}
    />
  ) : null;
}

interface FolhaDeOpcoesProps {
  id: string;
  product: Product;
  modelo: ModeloDeEixos;
  escolhas: Map<string, string>;
  eixoAberto: string | null;
  aviso: { chave: string; texto: string } | null;
  imagem: string;
  preco: number;
  /** O preço é o MENOR entre opções de preços diferentes (nada escolhido). */
  aPartirDe?: boolean;
  estoque: number;
  quantidade: number;
  indisponivel: boolean;
  cartStatus: "idle" | "loading" | "success";
  avisoDeAdicionado: string;
  onAbrirEixo: (chave: string | null) => void;
  onEscolher: (chave: string, valor: string) => void;
  onQuantidade: (quantidade: number) => void;
  onAdicionar: () => void;
  onDetalhes: () => void;
}

export function focarEscolhaDaFolha(id: string, eixo: string | null) {
  const raiz = document.getElementById(id);
  const painel =
    eixo === null ? null : document.getElementById(`${id}-${eixo}`);
  (
    painel?.querySelector<HTMLButtonElement>("button:not(:disabled)") ??
    raiz?.querySelector<HTMLButtonElement>(
      '[data-testid="product-card-options-add"]',
    )
  )?.focus();
}

// Corpo estático: o estado e a entrega ao carrinho ficam no ProductCard.
// A página usa o mesmo portal sem perder o corpo compacto das opções do card.
export function FolhaDeOpcoes({
  aberta,
  onMudar,
  ...props
}: ComponentProps<typeof SheetContent> & {
  aberta: boolean;
  onMudar: (aberta: boolean) => void;
}) {
  // O Voltar do celular fecha só a folha, como nas outras folhas da casa.
  useVoltarFechaAFolha(aberta, () => onMudar(false));
  return (
    <Sheet open={aberta} onOpenChange={onMudar}>
      <SheetContent side="bottom" showCloseButton={false} {...props} />
    </Sheet>
  );
}

export function CorpoDaFolhaDeOpcoes({
  id,
  product,
  modelo,
  escolhas,
  eixoAberto,
  aviso,
  imagem,
  preco,
  aPartirDe,
  estoque,
  quantidade,
  indisponivel,
  cartStatus,
  avisoDeAdicionado,
  onAbrirEixo,
  onEscolher,
  onQuantidade,
  onAdicionar,
  onDetalhes,
}: FolhaDeOpcoesProps) {
  const pendente = modelo.eixos.find((e) => !escolhas.has(e.chave));
  const oferta = !!product.originalPrice && product.originalPrice > preco;
  const desconto = oferta
    ? percentualDeDesconto(product.originalPrice, preco)
    : 0;

  return (
    <div
      id={id}
      className={cn(
        // Letra grande: cabeçalho e rodapé crescem; o corpo inteiro rola em vez
        // de esmagar as opções (com letra normal nada passa da folha). O corpo é
        // medido em rem, como a barra do checkout.
        "flex min-h-0 flex-col gap-3 px-4 pb-[calc(12px+var(--folha-folga-segura))] pt-3 text-zinc-900",
        "overflow-y-auto [container-type:inline-size]",
        "lg:flex-1 lg:w-full lg:overflow-hidden",
      )}
    >
      <SheetDescription className="sr-only">
        Escolha as opções para adicionar ao carrinho.
      </SheetDescription>
      <div className="relative flex shrink-0 gap-3">
        <div
          data-testid="product-card-options-thumbnail"
          className="flex size-[72px] shrink-0 items-center justify-center rounded-2xl border border-zinc-200 bg-zinc-100 p-[5px]"
        >
          {imagem ? (
            <LazyImage
              src={imagem}
              alt={product.name}
              priority
              sizes="60px"
              objectFit="contain"
              className="size-[60px] rounded-xl"
            />
          ) : (
            <ImageIcon aria-hidden="true" className="size-6 text-zinc-500" />
          )}
        </div>
        <div className="flex min-h-[72px] min-w-0 flex-1 flex-col justify-center gap-1">
          <SheetTitle className="line-clamp-2 break-words text-[15px] font-semibold leading-5 text-zinc-900">
            {product.name}
          </SheetTitle>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            {aPartirDe && (
              <span className="text-xs font-bold uppercase text-zinc-600">
                A partir de
              </span>
            )}
            <span
              className={cn(
                "text-lg font-bold leading-6",
                oferta && CLASSE_PRECO_PROMOCIONAL_TEXTO_PEQUENO,
              )}
            >
              {formatCurrency(preco)}
            </span>
            {oferta && (
              <>
                <span className="text-[13px] text-zinc-500 line-through">
                  <span className="sr-only">De: </span>
                  {formatCurrency(product.originalPrice!)}
                </span>
                {desconto > 0 && (
                  <span className="rounded bg-emerald-50 px-1 text-[11px] font-bold text-emerald-700">
                    {aPartirDe ? "até " : ""}-{desconto}%
                  </span>
                )}
              </>
            )}
          </div>
          <span
            className={cn(
              "pr-24 text-xs font-medium leading-4",
              estoque <= 0
                ? "text-zinc-500"
                : estoque <= LIMIAR_PADRAO_DE_ESTOQUE
                  ? "text-rose-600"
                  : "text-emerald-700",
            )}
          >
            <span aria-hidden="true">• </span>
            {estoque <= 0
              ? "Esgotado"
              : estoque <= LIMIAR_PADRAO_DE_ESTOQUE
                ? textoEstoqueBaixo(estoque)
                : `Estoque: ${estoque}`}
          </span>
        </div>
        <button
          type="button"
          onClick={onDetalhes}
          className="absolute -bottom-2 right-0 flex min-h-11 items-center gap-0.5 rounded px-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-zinc-900"
        >
          Ver detalhes <ChevronRight aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      <div
        data-testid="product-card-options-scroll"
        className={cn(
          // Letra grande: a lista não encolhe (some a janelinha de rolagem).
          "min-h-0 overflow-y-auto overscroll-contain rounded-2xl border border-zinc-200",
          "[@container_(max-width:16.99rem)]:shrink-0",
          "lg:flex-1",
        )}
      >
        {indisponivel ? (
          <p className="bg-zinc-50 px-3 py-4 text-center text-xs text-zinc-700">
            Sem opções disponíveis no momento.
          </p>
        ) : (
          modelo.eixos.map((eixo, indice) => {
            const aberto = eixoAberto === eixo.chave;
            const escolhido = escolhas.get(eixo.chave);
            const painelId = `${id}-${eixo.chave}`;
            // Só estoque global zero bloqueia o toque. Incompatibilidade com
            // a escolha atual é visual: trocar por esse valor limpa os outros
            // eixos incompatíveis, em vez de aprisionar numa combinação.
            const semEscolhas = new Map<string, string>();
            const valores = eixo.valores.map((valor) => {
              const atual = disponibilidadeDoValor(
                modelo,
                escolhas,
                eixo.chave,
                valor,
              );
              return {
                valor,
                disponivel: disponibilidadeDoValor(
                  modelo,
                  semEscolhas,
                  eixo.chave,
                  valor,
                ).disponivel,
                compativel: atual.disponivel,
                ultima: atual.ultima,
              };
            });
            const contexto = modelo.eixos
              .filter((e) => e.grupo === eixo.grupo && e.chave !== eixo.chave)
              .flatMap((e) => escolhas.get(e.chave) ?? [])
              .join(" / ");
            const avisoDoEixo =
              aviso?.chave === eixo.chave
                ? aviso.texto
                : valores.some((v) => !v.compativel) && contexto
                  ? `Opções indisponíveis em ${contexto} aparecem como indisponíveis com a sua escolha. Toque para trocar a combinação.`
                  : "";
            return (
              <div
                key={eixo.chave}
                className={cn(
                  indice > 0 && "border-t border-zinc-100",
                  aberto && "bg-zinc-50",
                )}
              >
                <button
                  type="button"
                  aria-expanded={aberto}
                  aria-controls={painelId}
                  aria-label={
                    escolhido === undefined
                      ? `${eixo.nome}: falta escolher`
                      : `${eixo.nome}: ${escolhido}. Toque para trocar`
                  }
                  onClick={() => onAbrirEixo(aberto ? null : eixo.chave)}
                  className="flex min-h-12 w-full items-center gap-2 px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-zinc-900"
                >
                  <span className="min-w-0 flex-1 break-words text-zinc-600">
                    {eixo.nome}
                  </span>
                  <BolinhaDaCor eixo={eixo} valor={escolhido} />
                  {escolhido === undefined ? (
                    <span className="rounded-full border border-zinc-900 px-2 py-1 text-xs font-semibold">
                      Escolher
                    </span>
                  ) : (
                    <span className="min-w-0 max-w-[50%] break-words font-semibold">
                      {escolhido}
                    </span>
                  )}
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      "size-4 shrink-0 text-zinc-500 transition-transform [transition-duration:180ms] motion-reduce:transition-none",
                      aberto && "rotate-180",
                    )}
                  />
                </button>
                <div
                  id={painelId}
                  aria-hidden={!aberto}
                  inert={!aberto}
                  className={cn(
                    "grid transition-[grid-template-rows] [transition-duration:180ms] motion-reduce:transition-none",
                    aberto ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
                  )}
                >
                  <div className="min-h-0 overflow-hidden">
                    <div className="flex flex-wrap gap-2 px-3 pb-3">
                      {valores.map(
                        ({ valor, disponivel, compativel, ultima }) => {
                          const apagadoPelaCombinacao =
                            disponivel && !compativel;
                          return (
                            <button
                              key={valor}
                              type="button"
                              aria-label={
                                !disponivel
                                  ? `${valor}, esgotado`
                                  : !compativel
                                    ? `${valor}, indisponível com a sua escolha. Toque para trocar`
                                    : ultima
                                      ? `${valor}, última unidade`
                                      : valor
                              }
                              disabled={!disponivel}
                              aria-pressed={escolhido === valor}
                              title={
                                !disponivel
                                  ? `${valor} — sem estoque`
                                  : !compativel
                                    ? `${valor} — indisponível nesta combinação. Toque para trocar.`
                                    : undefined
                              }
                              onClick={() => onEscolher(eixo.chave, valor)}
                              className={cn(
                                "flex min-h-11 min-w-11 max-w-full items-center justify-center gap-2 border px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-zinc-900 min-[360px]:min-w-[52px]",
                                nomeEhDeCor(eixo.nome)
                                  ? "rounded-full"
                                  : "rounded-xl",
                                escolhido === valor
                                  ? "border-zinc-900 bg-zinc-900 text-white"
                                  : apagadoPelaCombinacao
                                    ? // Esmaecido, borda tracejada e SEM risco: não se
                                      // confunde com o esgotado de vez (riscado, liso).
                                      "border-zinc-900/50 bg-zinc-100/60 text-zinc-600"
                                    : !disponivel
                                      ? "border-zinc-200 bg-zinc-100/60 text-zinc-500"
                                      : "border-zinc-200 bg-white text-zinc-900",
                                apagadoPelaCombinacao
                                  ? "border-dashed"
                                  : "border-solid",
                                !disponivel && "line-through",
                                !disponivel && "cursor-not-allowed",
                              )}
                            >
                              <BolinhaDaCor
                                eixo={eixo}
                                valor={valor}
                                selecionada={escolhido === valor}
                              />
                              <span className="min-w-0 break-words">
                                {valor}
                              </span>
                              {ultima && (
                                <span
                                  aria-hidden="true"
                                  className={
                                    escolhido === valor
                                      ? "text-white"
                                      : "text-rose-700"
                                  }
                                >
                                  · última
                                </span>
                              )}
                            </button>
                          );
                        },
                      )}
                    </div>
                    {avisoDoEixo && (
                      <p
                        role="status"
                        className="px-3 pb-3 text-xs leading-4 text-zinc-700"
                      >
                        {avisoDoEixo}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Preso ao fim do corpo: o CTA fica à vista mesmo quando o corpo rola. */}
      <div className="sticky bottom-0 shrink-0 bg-white">
        <div className="flex flex-wrap items-center gap-2.5">
          {!indisponivel && (
            <QuantitySelector
              quantity={quantidade}
              maxQuantity={Math.max(estoque, 1)}
              onChange={onQuantidade}
              size="folha"
            />
          )}
          <button
            type="button"
            data-testid="product-card-options-add"
            onClick={onAdicionar}
            aria-disabled={
              cartStatus !== "idle" || indisponivel ? true : undefined
            }
            className={cn(
              "flex h-12 min-w-[min(100%,8rem)] flex-1 items-center justify-center gap-2 rounded-[14px] px-3 text-sm font-bold leading-4 text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900",
              cartStatus === "success"
                ? "bg-emerald-700"
                : indisponivel
                  ? "bg-zinc-200 text-zinc-600"
                  : "bg-zinc-900",
            )}
          >
            {cartStatus === "loading" ? (
              <Loader2
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
              />
            ) : cartStatus === "success" ? (
              <Check aria-hidden="true" className="size-4 shrink-0" />
            ) : !pendente && !indisponivel ? (
              <ShoppingCart
                aria-hidden="true"
                className="hidden size-4 shrink-0 min-[390px]:block"
              />
            ) : null}
            <span>
              {cartStatus === "loading" ? (
                "Salvando..."
              ) : cartStatus === "success" ? (
                "No carrinho"
              ) : indisponivel ? (
                "Indisponível"
              ) : pendente ? (
                <>
                  Escolha:{" "}
                  <span className="block min-[360px]:inline">
                    {pendente.nome}
                  </span>
                </>
              ) : (
                <>
                  Adicionar<span className="hidden min-[360px]:inline"> ·</span>{" "}
                  <span className="block min-[360px]:inline">
                    {formatCurrency(preco * quantidade)}
                  </span>
                </>
              )}
            </span>
          </button>
        </div>
        {!indisponivel && estoque > 0 && quantidade >= estoque && (
          <p className="pt-3 text-xs leading-4 text-zinc-600">
            {estoque === 1
              ? "Só tem 1 unidade em estoque."
              : `Máximo de ${estoque} unidades (é o que tem em estoque).`}
          </p>
        )}
        <span role="status" aria-live="polite" className="sr-only">
          {avisoDeAdicionado}
        </span>
      </div>
    </div>
  );
}
