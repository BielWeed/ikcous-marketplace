import { Plus, ReceiptText } from "lucide-react";
import { useMemo, useState } from "react";

import { useExtratoFinanceiro } from "@/hooks/useFinanceiro";
import {
  type DiaDoExtrato,
  agruparExtratoPorDia,
  formatarDiaPorExtenso,
  paraCentavos,
  rotuloDaOrigem,
  sentidoDoLancamento,
} from "@/lib/financeiro";
import { cn } from "@/lib/utils";
import type {
  ContaFinanceira,
  DataIso,
  IntervaloDeDatas,
  LinhaDoExtrato,
} from "@/types/financeiro";
import type { AbrirFolha } from "./navegacao";
import {
  CLASSE_BOTAO_SECUNDARIO,
  Dinheiro,
  EsqueletoDeLista,
  EstadoDeErro,
  EstadoVazio,
  Etiqueta,
  Segmentado,
  corDoValor,
  useValoresEstaoOcultos,
} from "./partes";
import {
  CLASSE_CARTAO_DA_LISTA,
  CLASSE_CARTAO_DO_TOPO,
  CLASSE_ROTULO_CAIXA_ALTA,
  ChipDaConta,
  EsqueletoDoTopo,
  ParDoTopo,
  classeDoValorDaLinha,
  classeDoValorDoTopo,
  tituloDoDia,
} from "./partesDoExtrato";

type FiltroDoTipo = "todos" | "entradas" | "saidas" | "previstos";

function passaNoFiltro(
  linha: LinhaDoExtrato,
  filtro: FiltroDoTipo,
  contaFiltrada: string | null,
): boolean {
  if (filtro === "todos") return true;
  if (filtro === "previstos") return linha.status === "previsto";
  const sentido = sentidoDoLancamento(linha, contaFiltrada);
  return filtro === "entradas" ? sentido > 0 : sentido < 0;
}

/** Lançamentos desenhados de cada vez; "Ver mais" soma outro bloco. */
const TAMANHO_DO_BLOCO = 100;

/**
 * Corta os dias visíveis no primeiro dia em que a soma de linhas chega ao
 * limite: o dia nunca fica pela metade (o cabeçalho traz o total do dia
 * inteiro). Só limita o que se DESENHA — totais e saldo vêm de `grupos`.
 */
function cortarEmBloco<T extends { readonly linhas: readonly unknown[] }>(
  dias: readonly T[],
  limite: number,
): T[] {
  let desenhadas = 0;
  const corte: T[] = [];
  for (const dia of dias) {
    if (desenhadas >= limite) break;
    corte.push(dia);
    desenhadas += dia.linhas.length;
  }
  return corte;
}

function LinhaDoExtratoItem({
  linha,
  contaFiltrada,
  aoAbrir,
}: {
  readonly linha: LinhaDoExtrato;
  readonly contaFiltrada: string | null;
  readonly aoAbrir: (linha: LinhaDoExtrato) => void;
}) {
  const ocultos = useValoresEstaoOcultos();
  const sentido = sentidoDoLancamento(linha, contaFiltrada);
  const previsto = linha.status === "previsto";
  const cancelado = linha.status === "cancelado";
  const conta =
    linha.tipo === "transferencia"
      ? `${linha.contaNome ?? "—"} → ${linha.contaDestinoNome ?? "—"}`
      : (linha.contaNome ?? "—");
  const categoria =
    linha.tipo === "transferencia"
      ? "Transferência"
      : (linha.categoriaNome ?? rotuloDaOrigem(linha.origem));
  // Previsto e cancelado ficam de fora dos totais (só o realizado conta).
  const foraDoTotal = previsto || cancelado;

  return (
    <li className="border-t border-solid border-admin-border first:border-t-0">
      <button
        type="button"
        onClick={() => aoAbrir(linha)}
        className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl py-3 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300"
      >
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block break-words text-base font-semibold leading-snug text-white",
              cancelado && "line-through",
            )}
          >
            {linha.descricao}
            {previsto ? (
              <span className="ml-2 align-middle">
                <Etiqueta tom="aviso">Previsto</Etiqueta>
              </span>
            ) : null}
            {cancelado ? (
              <span className="ml-2 align-middle">
                <Etiqueta tom="perigo">Cancelado</Etiqueta>
              </span>
            ) : null}
          </span>
          <span className="mt-1 block break-words text-sm leading-snug text-zinc-400">
            {categoria} · {conta}
            {foraDoTotal ? " · não entra no total" : ""}
          </span>
        </span>
        <Dinheiro
          valor={linha.valor}
          sentido={sentido}
          className={cn(
            classeDoValorDaLinha(linha.valor, sentido !== 0, ocultos),
            foraDoTotal
              ? "text-zinc-400"
              : sentido === 0
                ? "text-zinc-300"
                : corDoValor(sentido),
            cancelado && "line-through",
          )}
        />
      </button>
    </li>
  );
}

function CabecalhoDoDia({
  grupo,
  hoje,
  diaPorExtenso,
  comSaldoPorDia,
  comFiltroDeTipo,
}: {
  readonly grupo: DiaDoExtrato;
  readonly hoje: DataIso;
  readonly diaPorExtenso: string;
  /** A tela sabe reconstruir o saldo por dia (conta escolhida, período até hoje). */
  readonly comSaldoPorDia: boolean;
  readonly comFiltroDeTipo?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pb-2 pt-4 lg:border-b lg:border-admin-border lg:pb-3">
      <h3 className="min-w-0 text-base font-bold text-white">
        {tituloDoDia(grupo.dia, hoje, diaPorExtenso)}
      </h3>
      <p className="flex flex-wrap items-baseline justify-end gap-x-3 text-sm text-zinc-400">
        {/* Com a frase longa do filtro, o texto quebra linha; o valor, não. */}
        <span className={comFiltroDeTipo ? "min-w-0" : "whitespace-nowrap"}>
          {comFiltroDeTipo ? "Resultado do dia, sem o filtro de tipo" : "Dia"}{" "}
          <Dinheiro
            valor={grupo.resultado}
            comSinal
            className={cn(
              "whitespace-nowrap font-semibold",
              corDoValor(grupo.resultado),
            )}
          />
        </span>
        {grupo.saldoAoFim !== null ? (
          <span className="whitespace-nowrap">
            Saldo{" "}
            <Dinheiro
              valor={grupo.saldoAoFim}
              className="whitespace-nowrap font-semibold text-zinc-200"
            />
          </span>
        ) : comSaldoPorDia && grupo.dia <= hoje ? (
          // Dia ANTES do saldo inicial da conta: o saldo de hoje nunca somou
          // esse dinheiro, então não existe número honesto — traço, nunca
          // R$ 0,00 nem valor reconstruído. Dias futuros (previstos) ficam sem
          // saldo algum. O traço não é valor: não depende de "Ocultar" e não
          // revela tamanho nenhum.
          <span className="whitespace-nowrap">
            Saldo{" "}
            <span aria-hidden="true" className="font-semibold text-zinc-400">
              —
            </span>
            <span className="sr-only">indisponível antes do saldo inicial</span>
          </span>
        ) : null}
      </p>
    </div>
  );
}

/**
 * Aba "Extrato": tudo o que entrou e saiu (e o que está previsto), agrupado
 * por dia, com o total do dia. Com uma conta escolhida e o período chegando
 * até hoje, cada dia mostra também o saldo da conta ao fim dele.
 */
export function AbaExtrato({
  ativo,
  intervalo,
  hoje,
  versao,
  contas,
  erroContas = null,
  aoTentarContas,
  rotuloDoPeriodo,
  abrirFolha,
  aoNovoLancamento,
}: {
  readonly ativo: boolean;
  readonly intervalo: IntervaloDeDatas | null;
  readonly hoje: DataIso;
  readonly versao: number;
  readonly contas: readonly ContaFinanceira[];
  readonly erroContas?: string | null;
  readonly aoTentarContas?: () => void;
  readonly rotuloDoPeriodo: string;
  readonly abrirFolha: AbrirFolha;
  readonly aoNovoLancamento: () => void;
}) {
  const ocultos = useValoresEstaoOcultos();
  const [contaId, setContaId] = useState("");
  const [filtro, setFiltro] = useState<FiltroDoTipo>("todos");
  const [ampliado, setAmpliado] = useState({
    visao: "",
    limite: TAMANHO_DO_BLOCO,
  });
  const contaFiltrada = contaId || null;
  const extrato = useExtratoFinanceiro(intervalo, contaFiltrada, ativo, versao);

  const conta = contas.find((c) => c.id === contaFiltrada) ?? null;
  const contasComErro = Boolean(erroContas);
  const saldoAtual =
    !contasComErro && conta && intervalo && intervalo.fim >= hoje
      ? conta.saldo
      : null;

  // O saldo de hoje só soma movimento a partir de `saldoInicialEm`; antes
  // dessa data o dia não tem saldo reconstruível (achado financeiro-2).
  const marco = conta?.saldoInicialEm ?? null;

  const grupos = useMemo(
    () =>
      extrato.dados
        ? agruparExtratoPorDia(extrato.dados, {
            contaFiltrada,
            saldoAtual,
            marco,
            hoje,
          })
        : [],
    [extrato.dados, contaFiltrada, saldoAtual, marco, hoje],
  );

  const visiveis = useMemo(
    () =>
      grupos
        .map((grupo) => ({
          grupo,
          linhas: grupo.linhas.filter((l) =>
            passaNoFiltro(l, filtro, contaFiltrada),
          ),
        }))
        .filter((g) => g.linhas.length > 0),
    [grupos, filtro, contaFiltrada],
  );

  const totais = useMemo(() => {
    let entradas = 0;
    let saidas = 0;
    for (const g of grupos) {
      entradas += paraCentavos(g.entradas);
      saidas += paraCentavos(g.saidas);
    }
    return {
      entradas: entradas / 100,
      saidas: saidas / 100,
      resultado: (entradas - saidas) / 100,
    };
  }, [grupos]);

  const quantidade = visiveis.reduce((soma, g) => soma + g.linhas.length, 0);

  // O limite volta ao primeiro bloco quando muda período, conta ou filtro: o
  // limite guardado vale só para a "visão" em que foi pedido.
  const visao = `${intervalo?.inicio ?? ""}:${intervalo?.fim ?? ""}:${contaId}:${filtro}`;
  const limite = ampliado.visao === visao ? ampliado.limite : TAMANHO_DO_BLOCO;
  const desenhados = useMemo(
    () => cortarEmBloco(visiveis, limite),
    [visiveis, limite],
  );
  const desenhadas = desenhados.reduce((soma, g) => soma + g.linhas.length, 0);
  const faltam = quantidade - desenhadas;
  const houveEntrada = paraCentavos(totais.entradas) > 0;
  const houveSaida = paraCentavos(totais.saidas) > 0;
  const erroSemDados =
    extrato.erro && (!extrato.dados || extrato.dados.length === 0)
      ? extrato.erro
      : null;
  const anoAtual = hoje.slice(0, 4);
  const cruzaAnos =
    (intervalo !== null &&
      intervalo.inicio.slice(0, 4) !== intervalo.fim.slice(0, 4)) ||
    (grupos.length > 1 &&
      grupos.some((g) => g.dia.slice(0, 4) !== grupos[0].dia.slice(0, 4)));

  return (
    <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
      {erroSemDados ? null : !extrato.dados ? (
        <EsqueletoDoTopo />
      ) : (
        <section
          aria-label="Resultado do período"
          data-financeiro-totais="extrato"
          className={CLASSE_CARTAO_DO_TOPO}
        >
          <h2 className={CLASSE_ROTULO_CAIXA_ALTA}>
            {rotuloDoPeriodo} · só o realizado
          </h2>
          <Dinheiro
            valor={totais.resultado}
            comSinal
            className={cn(
              classeDoValorDoTopo(totais.resultado, true, ocultos),
              corDoValor(totais.resultado),
            )}
          />
          <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <ParDoTopo rotulo="Entrou">
              <Dinheiro
                valor={totais.entradas}
                sentido={houveEntrada ? 1 : 0}
                className={cn(
                  "whitespace-nowrap text-sm font-bold",
                  corDoValor(totais.entradas),
                )}
              />
            </ParDoTopo>
            <ParDoTopo rotulo="Saiu">
              <Dinheiro
                valor={totais.saidas}
                sentido={houveSaida ? -1 : 0}
                className={cn(
                  "whitespace-nowrap text-sm font-bold",
                  corDoValor(-totais.saidas),
                )}
              />
            </ParDoTopo>
          </dl>
          {conta && saldoAtual === null && !contasComErro ? (
            <p className="text-xs leading-relaxed text-zinc-400">
              O saldo por dia aparece quando o período chega até hoje.
            </p>
          ) : null}
        </section>
      )}

      <div className="contents lg:flex lg:min-w-0 lg:flex-wrap lg:items-end lg:gap-3">
        <ChipDaConta
          id="fin-extrato-conta"
          valor={contaId}
          aoMudar={setContaId}
          contas={contas}
        />
        <Segmentado<FiltroDoTipo>
          rotulo="Mostrar"
          valor={filtro}
          aoMudar={setFiltro}
          className="lg:w-full lg:max-w-md"
          opcoes={[
            { valor: "todos", rotulo: "Tudo" },
            { valor: "entradas", rotulo: "Entradas" },
            { valor: "saidas", rotulo: "Saídas" },
            { valor: "previstos", rotulo: "Previstos" },
          ]}
        />
      </div>

      {erroContas ? (
        <EstadoDeErro
          mensagem={
            conta
              ? `Não foi possível atualizar as contas; o saldo por dia foi escondido para não mostrar um valor antigo. ${erroContas}`
              : `Não foi possível atualizar as contas; o saldo por dia fica escondido até a lista carregar de novo. ${erroContas}`
          }
          aoTentarDeNovo={aoTentarContas}
        />
      ) : null}

      {erroSemDados ? (
        <EstadoDeErro
          mensagem={erroSemDados}
          aoTentarDeNovo={extrato.recarregar}
        />
      ) : !extrato.dados ? (
        <EsqueletoDeLista linhas={6} />
      ) : (
        <>
          {extrato.erro ? (
            <EstadoDeErro
              mensagem={`Dados anteriores: a atualização não foi concluída. ${extrato.erro}`}
              aoTentarDeNovo={extrato.recarregar}
            />
          ) : null}
          {quantidade === 0 ? (
            <EstadoVazio
              icone={ReceiptText}
              titulo={
                extrato.dados.length === 0
                  ? "Nenhum lançamento no período"
                  : "Nada com esse filtro"
              }
              texto={
                extrato.dados.length === 0
                  ? "Vendas pagas aparecem aqui sozinhas. Aluguel, fornecedor e outras contas você lança à mão."
                  : "Mude Conta ou Mostrar acima. Vendas pagas aparecem aqui sozinhas; outras contas você lança à mão."
              }
              acao={
                <button
                  type="button"
                  onClick={aoNovoLancamento}
                  className={CLASSE_BOTAO_SECUNDARIO}
                >
                  <Plus aria-hidden="true" className="size-4" />
                  Novo lançamento
                </button>
              }
            />
          ) : (
            <>
              <div
                role="group"
                aria-label={`${quantidade} ${quantidade === 1 ? "lançamento" : "lançamentos"}`}
                className="flex flex-col gap-3"
              >
                {desenhados.map(({ grupo, linhas }) => {
                  const diaPorExtenso = formatarDiaPorExtenso(
                    grupo.dia,
                    cruzaAnos || grupo.dia.slice(0, 4) !== anoAtual,
                  );
                  return (
                    <section
                      key={grupo.dia}
                      aria-label={diaPorExtenso}
                      className={cn(
                        CLASSE_CARTAO_DA_LISTA,
                        "px-4 pb-1 lg:px-6",
                      )}
                    >
                      <CabecalhoDoDia
                        grupo={grupo}
                        hoje={hoje}
                        diaPorExtenso={diaPorExtenso}
                        comSaldoPorDia={saldoAtual !== null}
                        comFiltroDeTipo={filtro !== "todos"}
                      />
                      <ul className="flex flex-col">
                        {linhas.map((linha) => (
                          <LinhaDoExtratoItem
                            key={linha.id}
                            linha={linha}
                            contaFiltrada={contaFiltrada}
                            aoAbrir={(l) =>
                              abrirFolha({ tipo: "detalhe", linha: l })
                            }
                          />
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
              {faltam > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    // Parte do que ja esta desenhado para um dia grande nao
                    // prender o proximo clique no mesmo corte.
                    setAmpliado({
                      visao,
                      limite: Math.max(limite, desenhadas) + TAMANHO_DO_BLOCO,
                    });
                  }}
                  className={CLASSE_BOTAO_SECUNDARIO}
                >
                  Ver mais ({faltam}{" "}
                  {faltam === 1
                    ? "lançamento restante"
                    : "lançamentos restantes"}
                  )
                </button>
              ) : null}
              {filtro !== "todos" ? (
                <p className="text-xs leading-relaxed text-zinc-400">
                  Os totais e o total do dia não mudam ao filtrar Mostrar.
                </p>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}
