import { GrupoDeOpcoes } from "@/components/admin/GrupoDeOpcoes";
import { CabecaDeSecao } from "@/components/admin/shipping/primitivas-direcao-d";
import {
  estrategiaTemAlcanceEditavel,
  precoComDescontoNacional,
  resumoDaEstrategiaNacional,
} from "@/lib/estrategias-de-frete";
import { parseValorBR } from "@/lib/financeiro";
import { formatCurrency } from "@/lib/utils";
import type { EstrategiaDeFreteNacional } from "@/types";
import { AlertCircle } from "lucide-react";
import { memo, useEffect, useState } from "react";

/**
 * Seção "Estratégia" da tela `AdminShippingNationalView` (T4, 23/09/2026) —
 * mesma gramática direção D de `FreteGratisBloco.tsx`: 5 pills radiogroup +
 * painel de edição fora da pill. O que muda daqui para lá:
 *
 * - a estratégia NACIONAL tem um quinto membro (`desconto_na_mais_barata`),
 *   que não existe no local;
 * - o ALCANCE (mais barata / todas) é campo próprio, só para as 3
 *   estratégias de GRÁTIS (`estrategiaTemAlcanceEditavel`) — o desconto é
 *   sempre "mais barata" por definição, então não mostra o painel;
 * - a PRÉVIA em reais só existe no desconto, e usa a MESMA conta em
 *   centavos da edge (`precoComDescontoNacional`, espelho de
 *   `aplicarEstrategiaNacional`).
 *
 * O componente é CONTROLADO: toda decisão sobre o que o clique SIGNIFICA
 * (ex.: pré-selecionar "mais_barata" ao sair de "desligado" pela primeira
 * vez) mora na view (`AdminShippingNationalView`), que já conhece o valor
 * anterior — aqui só desenha o que recebeu.
 */

const ESTRATEGIAS: readonly {
  readonly id: EstrategiaDeFreteNacional;
  readonly nome: string;
  readonly desc: string;
}[] = [
  {
    id: "desligado",
    nome: "Não dar frete grátis",
    desc: "O cliente paga o preço da transportadora.",
  },
  {
    id: "acima_de_valor",
    nome: "Grátis acima de um valor",
    desc: "Pedidos a partir do valor não pagam o frete.",
  },
  {
    id: "sempre",
    nome: "Sempre grátis",
    desc: "Nenhum pedido paga o frete da transportadora.",
  },
  {
    id: "por_produto",
    nome: "Só produtos marcados",
    desc: "Se o carrinho tiver pelo menos um produto marcado como “frete grátis” no cadastro, o frete de todo o pedido sai grátis.",
  },
  {
    id: "desconto_na_mais_barata",
    nome: "Desconto no frete",
    desc: "Uma porcentagem ou um valor a menos na opção mais barata.",
  },
];

const PREVIEW_EXEMPLOS = [24.9, 41.3] as const;

// Dinheiro como a lojista escreve ("1.234,50"). Vazio é zero; texto que não é
// dinheiro chega ao pai como NaN, para o Salvar recusar em vez de transformar
// o valor em zero. Vale para o mínimo e para o desconto em R$.
function reaisDoTexto(texto: string): number {
  return texto.trim() === "" ? 0 : (parseValorBR(texto) ?? Number.NaN);
}

function textoDeReais(valor: number): string {
  if (valor === 0) return "";
  // Inteiro fica sem casas ("100"); com centavos usa a vírgula ("1.234,50"),
  // porque "1234.5" seria relido como 12.345 (o ponto é milhar em pt-BR).
  if (!Number.isFinite(valor) || Number.isInteger(valor)) return String(valor);
  return formatCurrency(valor).replace(/R\$\s*/, "");
}

/** Dinheiro como a pessoa escreve, sempre com centavos: "R$ 24,90". */
function reaisComCentavos(valor: number): string {
  const seguro = Number.isFinite(valor) ? valor : 0;
  return `R$ ${seguro.toFixed(2).replace(".", ",")}`;
}

export const EstrategiaNacionalBloco = memo(function EstrategiaNacionalBloco({
  estrategia,
  minimo,
  tipoDesconto,
  valorDesconto,
  alcance,
  onEscolherEstrategia,
  onMinimo,
  onTipoDesconto,
  onValorDesconto,
  onAlcance,
  desabilitado,
  mostrarCabecalho = true,
}: {
  readonly estrategia: EstrategiaDeFreteNacional;
  readonly minimo: number;
  readonly tipoDesconto: "percentual" | "fixo" | null;
  readonly valorDesconto: number;
  readonly alcance: "mais_barata" | "todas";
  readonly onEscolherEstrategia: (
    estrategia: EstrategiaDeFreteNacional,
  ) => void;
  readonly onMinimo: (valor: number) => void;
  readonly onTipoDesconto: (tipo: "percentual" | "fixo") => void;
  readonly onValorDesconto: (valor: number) => void;
  readonly onAlcance: (alcance: "mais_barata" | "todas") => void;
  readonly desabilitado?: boolean;
  readonly mostrarCabecalho?: boolean;
}) {
  const [textoDoMinimo, setTextoDoMinimo] = useState(() =>
    textoDeReais(minimo),
  );
  const [textoDoDesconto, setTextoDoDesconto] = useState(() =>
    textoDeReais(valorDesconto),
  );
  // Preserve a escrita (inclusive inválida); sincronize apenas mudanças
  // externas, como a configuração carregada ou a resposta do Salvar.
  useEffect(() => {
    setTextoDoMinimo((atual) =>
      Object.is(reaisDoTexto(atual), minimo) ? atual : textoDeReais(minimo),
    );
  }, [minimo]);
  useEffect(() => {
    setTextoDoDesconto((atual) =>
      Object.is(reaisDoTexto(atual), valorDesconto)
        ? atual
        : textoDeReais(valorDesconto),
    );
  }, [valorDesconto]);
  const ehDesconto = estrategia === "desconto_na_mais_barata";
  const minimoNaoEDinheiro = !Number.isFinite(minimo) || minimo < 0;
  const minimoInvalido = ehDesconto ? minimoNaoEDinheiro : !(minimo > 0);
  // Fora do desconto, o campo vazio/zero já é explicado pelo erro da tela
  // ("maior que R$ 0"); aqui só o texto que não é dinheiro ganha aviso próprio.
  const idAvisoMinimo = ehDesconto
    ? "erro-minimo-desconto"
    : "erro-minimo-frete-gratis";
  const mostraAvisoMinimo = ehDesconto ? minimoInvalido : minimoNaoEDinheiro;
  const descontoEmReais = tipoDesconto === "fixo";
  const descontoInvalido =
    descontoEmReais && (!Number.isFinite(valorDesconto) || valorDesconto < 0);
  const mostraMinimo = estrategia === "acima_de_valor" || ehDesconto;
  const mostraAlcance = estrategiaTemAlcanceEditavel(estrategia);

  // REVISÃO (correção 2): o cabeçalho descreve o RASCUNHO do formulário, não
  // o que está salvo no banco — "estado salvo:" mentia. Rótulo alinhado ao
  // irmão local (`FreteGratisBloco`, que já diz "estratégia:"). E com o
  // desconto escolhido mas o TIPO ainda não (percentual/fixo), a conta de
  // `resumoDaEstrategiaNacional` cairia no ramo "fixo" por padrão e mostraria
  // "R$ 0 na mais barata" — um valor que a lojista nunca escolheu.
  const estadoTexto =
    ehDesconto && tipoDesconto === null
      ? "desconto — escolha o tipo"
      : resumoDaEstrategiaNacional({
          nationalShippingStrategy: estrategia,
          nationalShippingMin: minimo,
          nationalDiscountType: tipoDesconto,
          nationalDiscountValue: valorDesconto,
          nationalBenefitScope: alcance,
        });

  return (
    <section
      id="bloco-estrategia-nacional"
      aria-label="Estratégia"
      className="scroll-mt-24"
    >
      {mostrarCabecalho && (
        <CabecaDeSecao
          titulo="Estratégia"
          estado={
            <>
              estratégia:{" "}
              <b className="font-semibold text-zinc-200">{estadoTexto}</b>
            </>
          }
        />
      )}
      <p className="text-[12.5px] text-zinc-500">
        Vale para o frete da transportadora.
      </p>
      <GrupoDeOpcoes
        aria-label="Estratégia de frete nacional"
        className="flex flex-col gap-2.5 py-5 "
      >
        {ESTRATEGIAS.map((e) => {
          const ativo = estrategia === e.id;
          return (
            <button
              key={e.id}
              type="button"
              role="radio"
              aria-checked={ativo}
              disabled={desabilitado}
              onClick={() => onEscolherEstrategia(e.id)}
              className={`flex min-h-11 items-start gap-2.5 rounded-xl border border-solid px-4 py-3 text-left transition-colors duration-200 disabled:pointer-events-none disabled:opacity-50 ${
                ativo
                  ? "border-admin-accent/70 bg-admin-accent/10"
                  : "border-admin-border hover:border-white/25"
              }`}
            >
              <span
                aria-hidden="true"
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-black ${
                  ativo
                    ? "border-admin-accent bg-admin-accent text-zinc-950"
                    : "border-zinc-600 text-transparent"
                }`}
              >
                ✓
              </span>
              <span>
                <span
                  className={`block text-sm font-semibold ${
                    ativo ? "text-zinc-100" : "text-zinc-400"
                  }`}
                >
                  {e.nome}
                </span>
                <span
                  className={`mt-0.5 block text-[11.5px] leading-snug ${
                    ativo ? "text-zinc-400" : "text-zinc-500"
                  }`}
                >
                  {e.desc}
                </span>
              </span>
            </button>
          );
        })}
      </GrupoDeOpcoes>

      {/* Tipo do desconto — pills próprias, FORA do radiogroup da estratégia
          (dois grupos de radio distintos, cada um com sua semântica). */}
      {ehDesconto && (
        <div className="border-t border-admin-border pb-1 pt-4 duration-200 animate-in fade-in">
          <GrupoDeOpcoes
            aria-label="Tipo de desconto"
            className="flex flex-wrap gap-2"
          >
            {(["percentual", "fixo"] as const).map((tipo) => {
              const ativo = tipoDesconto === tipo;
              return (
                <button
                  key={tipo}
                  type="button"
                  role="radio"
                  aria-checked={ativo}
                  disabled={desabilitado}
                  onClick={() => onTipoDesconto(tipo)}
                  className={`min-h-11 rounded-lg border border-solid px-3.5 py-2 text-[12.5px] font-bold transition-colors disabled:pointer-events-none disabled:opacity-50 ${
                    ativo
                      ? "border-admin-accent/70 bg-admin-accent/10 text-zinc-100"
                      : "border-admin-border text-zinc-400 hover:border-white/25"
                  }`}
                >
                  {tipo === "percentual" ? "Porcentagem" : "Valor em R$"}
                </button>
              );
            })}
          </GrupoDeOpcoes>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-admin-border bg-admin-surface px-4 py-2 lg:focus-within:ring-2 lg:focus-within:ring-sky-300">
              {tipoDesconto === "fixo" && (
                <span className="text-xs font-semibold text-zinc-500">R$</span>
              )}
              {/* Em R$ é TEXTO (como o mínimo): "1.234,50" é dinheiro.
                  O percentual segue número inteiro simples. */}
              <input
                aria-label="Desconto"
                aria-invalid={descontoEmReais ? descontoInvalido : undefined}
                aria-describedby={
                  descontoInvalido ? "erro-valor-desconto" : undefined
                }
                id="frete-nacional-valor-desconto"
                type={descontoEmReais ? "text" : "number"}
                min={descontoEmReais ? undefined : "0"}
                step={descontoEmReais ? undefined : "1"}
                inputMode={descontoEmReais ? "decimal" : "numeric"}
                value={
                  descontoEmReais
                    ? textoDoDesconto
                    : valorDesconto === 0 || !Number.isFinite(valorDesconto)
                      ? ""
                      : valorDesconto
                }
                // Mesma trava do `LocalBufferedInput`: com o foco no número,
                // a roda subia/descia a porcentagem (15 virava 14) enquanto a
                // lojista só rolava a página. Tirar o foco devolve a roda à
                // página. Em R$ o campo é texto e a roda não o muda.
                onWheel={(ev) => {
                  if (
                    ev.currentTarget.type === "number" &&
                    document.activeElement === ev.currentTarget
                  ) {
                    ev.currentTarget.blur();
                  }
                }}
                onChange={(ev) => {
                  const texto = ev.target.value;
                  if (descontoEmReais) {
                    setTextoDoDesconto(texto);
                    onValorDesconto(reaisDoTexto(texto));
                  } else {
                    onValorDesconto(texto === "" ? 0 : Number(texto));
                  }
                }}
                placeholder={tipoDesconto === "percentual" ? "15" : "5"}
                disabled={desabilitado || tipoDesconto === null}
                className="w-24 bg-transparent text-center text-xl font-bold tabular-nums text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-0 disabled:opacity-50 [&::-webkit-inner-spin-button]:appearance-none"
              />
              {tipoDesconto === "percentual" && (
                <span className="text-xs font-semibold text-zinc-500">%</span>
              )}
            </div>
            <span className="text-[13px] text-zinc-500">
              o desconto que a cliente ganha na cotação mais barata
            </span>
            {descontoInvalido && (
              <p
                id="erro-valor-desconto"
                role="alert"
                className="w-full text-xs text-red-300"
              >
                Escreva o valor do desconto em reais, como 5 ou 12,50.
              </p>
            )}
          </div>

          {tipoDesconto !== null && valorDesconto > 0 && (
            <div className="mt-4 rounded-2xl border border-admin-border bg-zinc-900/40 p-4">
              <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Prévia (exemplo)
              </p>
              <div className="mt-2 space-y-1">
                {PREVIEW_EXEMPLOS.map((exemplo) => (
                  <p key={exemplo} className="text-[13px] text-zinc-300">
                    <span className="text-zinc-500 line-through">
                      {reaisComCentavos(exemplo)}
                    </span>{" "}
                    →{" "}
                    <span className="font-bold text-admin-accent">
                      {reaisComCentavos(
                        precoComDescontoNacional(
                          exemplo,
                          tipoDesconto,
                          valorDesconto,
                        ),
                      )}
                    </span>
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mínimo — "acima de X" obrigatório, mínimo do desconto opcional. */}
      {mostraMinimo && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-admin-border pb-1 pt-4 duration-200 animate-in fade-in">
          <div className="flex items-center gap-1.5 rounded-xl border border-admin-border bg-admin-surface px-4 py-2 lg:focus-within:ring-2 lg:focus-within:ring-sky-300">
            <span className="text-xs font-semibold text-zinc-500">R$</span>
            <input
              aria-label={ehDesconto ? "Pedido mínimo" : "A partir de"}
              aria-invalid={minimoInvalido}
              aria-describedby={mostraAvisoMinimo ? idAvisoMinimo : undefined}
              id="frete-nacional-minimo"
              type="text"
              inputMode="decimal"
              value={textoDoMinimo}
              onChange={(ev) => {
                const texto = ev.target.value;
                setTextoDoMinimo(texto);
                onMinimo(reaisDoTexto(texto));
              }}
              placeholder={ehDesconto ? "opcional" : "199"}
              disabled={desabilitado}
              className="w-28 bg-transparent text-center text-xl font-bold tabular-nums text-zinc-100 placeholder-zinc-600 focus:outline-none focus:ring-0 disabled:opacity-50 [&::-webkit-inner-spin-button]:appearance-none"
            />
          </div>
          <span className="text-[13px] text-zinc-500">
            {ehDesconto
              ? "mínimo de compra para o desconto valer — vazio é sem mínimo"
              : "a partir deste valor, o frete nacional sai grátis"}
          </span>
          {mostraAvisoMinimo && (
            <p
              id={idAvisoMinimo}
              role="alert"
              className="w-full text-xs text-red-300"
            >
              {ehDesconto
                ? "Informe um pedido mínimo válido, de R$ 0 ou mais, para o desconto."
                : "Escreva o valor em reais, como 199 ou 1.234,50."}
            </p>
          )}
        </div>
      )}

      {/* Alcance — só para as estratégias de GRÁTIS; o desconto é sempre
          "mais barata" por definição. */}
      {mostraAlcance && (
        <div className="border-t border-admin-border pb-1 pt-4 duration-200 animate-in fade-in">
          <p className="mb-2 text-xs font-bold text-zinc-300">
            Qual entrega fica grátis?
          </p>
          <GrupoDeOpcoes
            aria-label="Alcance do frete grátis nacional"
            className="flex flex-wrap gap-2"
          >
            {[
              { id: "mais_barata" as const, nome: "Só a mais barata" },
              { id: "todas" as const, nome: "Qualquer uma" },
            ].map((a) => {
              const ativo = alcance === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={ativo}
                  disabled={desabilitado}
                  onClick={() => onAlcance(a.id)}
                  className={`min-h-11 rounded-lg border border-solid px-3.5 py-2 text-[12.5px] font-bold transition-colors disabled:pointer-events-none disabled:opacity-50 ${
                    ativo
                      ? "border-admin-accent/70 bg-admin-accent/10 text-zinc-100"
                      : "border-admin-border text-zinc-400 hover:border-white/25"
                  }`}
                >
                  {a.nome}
                </button>
              );
            })}
          </GrupoDeOpcoes>

          {alcance === "todas" && (
            <p className="mt-3 flex flex-wrap items-start gap-2 text-[12.5px] leading-snug text-amber-300">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Com “Qualquer uma”, se o cliente escolher a entrega expressa, o
                frete dela fica por sua conta.
              </span>
              <button
                type="button"
                onClick={() => onAlcance("mais_barata")}
                disabled={desabilitado}
                className="flex min-h-11 shrink-0 items-center rounded-lg border border-solid border-amber-500/30 px-2.5 py-1 text-[11px] font-bold text-amber-300 transition-colors hover:border-amber-400/50 hover:text-amber-200 active:scale-95 disabled:pointer-events-none disabled:opacity-50"
              >
                Limitar à mais barata
              </button>
            </p>
          )}
        </div>
      )}
    </section>
  );
});
