import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronRight,
  Lock,
  ReceiptText,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { LocalBufferedTextarea } from "@/components/admin/LocalBufferedInput";
import { CampoDeEscolha } from "@/components/admin/primitivos/lista-de-escolha/CampoDeEscolha";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { baixarLancamento, cancelarLancamento } from "@/hooks/useFinanceiro";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  ehDataIso,
  ehLancamentoJaResolvido,
  formatarData,
  mensagemDeErroFinanceiro,
  origemVemDoPedido,
  rotuloDaForma,
  rotuloDaOrigem,
  rotuloDoStatus,
  sentidoDoLancamento,
} from "@/lib/financeiro";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import type {
  ContaFinanceira,
  DataIso,
  LinhaDoExtrato,
} from "@/types/financeiro";
import { ContextoDeOrigemDaFolha, FolhaFinanceira } from "./FolhaFinanceira";
import { IconeDaForma } from "./IconeDaForma";
import { ContextoDoDescarte, PerguntaDeDescarte } from "./descarte";
import { IconeDaOrigem } from "./icones";
import type { AlvoDaBaixa, AlvoDoCancelamento } from "./navegacao";
import {
  CLASSE_BOTAO_PERIGO,
  CLASSE_BOTAO_PRIMARIO,
  CLASSE_BOTAO_SECUNDARIO,
  CLASSE_CAMPO,
  Campo,
  Dinheiro,
  EstadoDeErro,
  Etiqueta,
  corDoValor,
  focarPrimeiroCampoComErro,
  useConfirmacaoFinanceira,
} from "./partes";

/** Repetiu baixa/cancelamento que já valeu: a lista é relida (via `aoSalvar`) e a frase do servidor segue. */
function fraseDaReleitura(erro: unknown): string {
  return `${mensagemDeErroFinanceiro(erro)} Atualizei a lista para você conferir.`;
}

/** Detalhe de uma linha do extrato, com as ações que ela permite. */
export function DetalheDoLancamentoFolha({
  linha,
  aoFechar,
  aoCancelar,
  aoBaixar,
  aoAbrirPedido,
}: {
  readonly linha: LinhaDoExtrato;
  readonly aoFechar: () => void;
  readonly aoCancelar: (alvo: AlvoDoCancelamento) => void;
  readonly aoBaixar: (alvo: AlvoDaBaixa) => void;
  readonly aoAbrirPedido: (pedidoId: string) => void;
}) {
  const sentido = sentidoDoLancamento(linha);
  const cancelado = linha.status === "cancelado";
  const podeMexer = linha.editavel && !cancelado;
  const doPedido = origemVemDoPedido(linha.origem);

  const itens: { rotulo: string; valor: ReactNode }[] = [
    { rotulo: "Data", valor: formatarData(linha.data) },
    ...(linha.vencimento
      ? [{ rotulo: "Vencimento", valor: formatarData(linha.vencimento) }]
      : []),
    ...(linha.tipo === "transferencia"
      ? [
          { rotulo: "De", valor: linha.contaNome ?? "—" },
          { rotulo: "Para", valor: linha.contaDestinoNome ?? "—" },
        ]
      : [{ rotulo: "Conta", valor: linha.contaNome ?? "—" }]),
    ...(linha.tipo === "transferencia"
      ? []
      : [
          {
            rotulo: "Categoria",
            valor: linha.categoriaNome ?? "Sem categoria",
          },
        ]),
    ...(linha.formaPagamento
      ? [
          {
            rotulo: "Forma",
            valor: (
              <>
                <IconeDaForma forma={linha.formaPagamento} className="mr-1.5" />
                {rotuloDaForma(linha.formaPagamento)}
              </>
            ),
          },
        ]
      : []),
    { rotulo: "Origem", valor: rotuloDaOrigem(linha.origem) },
    { rotulo: "Situação", valor: rotuloDoStatus(linha.status) },
  ];

  return (
    <FolhaFinanceira
      titulo={linha.descricao}
      icone={linha.tipo === "transferencia" ? ArrowLeftRight : ReceiptText}
      matiz={linha.tipo === "transferencia" ? "#BA9AFF" : "#FF9F5A"}
      descricao={rotuloDaOrigem(linha.origem)}
      aoFechar={aoFechar}
      rodape={
        podeMexer || linha.pedidoId ? (
          <div className="flex flex-col gap-3">
            {linha.pedidoId ? (
              <button
                type="button"
                onClick={() => aoAbrirPedido(linha.pedidoId ?? "")}
                className={`${CLASSE_BOTAO_PRIMARIO} flex-1`}
              >
                Abrir pedido #{numeroDoPedido(linha.pedidoId)}
                <ChevronRight aria-hidden="true" className="size-4" />
              </button>
            ) : null}
            {podeMexer && linha.status === "previsto" ? (
              <button
                type="button"
                onClick={() =>
                  aoBaixar({
                    id: linha.id,
                    descricao: linha.descricao,
                    valor: linha.valor,
                    contaId: linha.contaId,
                    lado: linha.tipo === "entrada" ? "entrada" : "saida",
                    vencimento: linha.vencimento,
                  })
                }
                className={`${CLASSE_BOTAO_PRIMARIO} flex-1`}
              >
                Dar baixa
              </button>
            ) : null}
            {podeMexer ? (
              <button
                type="button"
                onClick={() =>
                  aoCancelar({
                    id: linha.id,
                    descricao: linha.descricao,
                    valor: linha.valor,
                  })
                }
                className={`${CLASSE_BOTAO_PERIGO} flex-1`}
              >
                Cancelar lançamento
              </button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-admin-border bg-white/5">
            <IconeDaOrigem
              origem={linha.origem}
              tipo={linha.tipo}
              className="size-5 text-zinc-300"
            />
          </div>
          <div className="min-w-0">
            <Dinheiro
              valor={linha.valor}
              sentido={sentido}
              className={`text-3xl font-black ${
                cancelado
                  ? "text-zinc-400 line-through"
                  : sentido === 0
                    ? "text-zinc-200"
                    : corDoValor(sentido)
              }`}
            />
            <div className="mt-1 flex flex-wrap gap-1.5">
              {linha.status === "previsto" ? (
                <Etiqueta tom="aviso">Previsto</Etiqueta>
              ) : null}
              {cancelado ? <Etiqueta>Cancelado</Etiqueta> : null}
              {linha.status === "realizado" ? (
                <Etiqueta>Realizado</Etiqueta>
              ) : null}
            </div>
          </div>
        </div>

        <dl className="flex flex-col gap-1">
          {itens.map((item) => (
            <div
              key={item.rotulo}
              className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
            >
              <dt className="text-zinc-400">{item.rotulo}</dt>
              <dd className="max-w-full break-words text-right font-bold text-zinc-100">
                {item.valor}
              </dd>
            </div>
          ))}
        </dl>

        {doPedido ? (
          <p className="flex items-start gap-2 rounded-xl border border-admin-border bg-admin-surface p-3 text-xs text-zinc-400">
            <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            Este valor vem do pedido — o Financeiro só lê. Para mudar, mexa no
            pedido (pagamento, estorno ou devolução).
          </p>
        ) : null}
        {cancelado ? (
          <p className="rounded-2xl bg-white/5 p-3 text-xs leading-relaxed text-zinc-400">
            O registro fica guardado, sem contar nos totais. Para corrigir,
            lance de novo.
          </p>
        ) : null}
        {linha.tipo === "transferencia" ? (
          <p className="rounded-2xl bg-violet-400/5 p-3 text-xs leading-relaxed text-zinc-400">
            No extrato de todas as contas, aparece sem sinal. Na conta de origem
            é saída (−); na de destino, entrada (+). Fora do resultado.
          </p>
        ) : null}
        {/* A tela não tem edição (nem do previsto): corrigir é cancelar e lançar de novo. */}
        {podeMexer ? (
          <p className="text-xs text-zinc-400">
            Para corrigir, cancele e lance de novo.
          </p>
        ) : null}
      </div>
    </FolhaFinanceira>
  );
}

/** "Dar baixa": o previsto vira realizado na data e na conta escolhidas. */
export function BaixarLancamentoFolha({
  alvo,
  hoje,
  contas,
  aoMudarEnviando,
  aoFechar,
  aoSalvar,
  aoMudarSujo,
}: {
  readonly alvo: AlvoDaBaixa;
  readonly hoje: DataIso;
  readonly contas: readonly ContaFinanceira[];
  /** Avisa a view que há gravação no ar: enquanto dura, a folha não fecha. */
  readonly aoMudarEnviando?: (enviando: boolean) => void;
  readonly aoFechar: () => void;
  readonly aoSalvar: (mensagem: string, tom?: "sucesso" | "informacao") => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const [dataEditada, setDataEditada] = useState<string | null>(null);
  const recebimento = alvo.lado === "entrada";
  const data = dataEditada ?? (recebimento ? null : hoje);
  const [contaEscolhida, setContaEscolhida] = useState<string | null>(null);
  const [erroData, setErroData] = useState<string | null>(null);
  const [erroDoServidor, setErroDoServidor] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  // O servidor só baixa em conta ATIVA ("Escolha uma conta ativa."). Se a conta do
  // lançamento foi desativada, ela não é oferecida nem vem como padrão: o campo
  // começa vazio e a baixa só confirma depois de escolher uma conta ativa. Conta
  // que a lista não traz (ainda carregando) não conta como desativada.
  const contaOriginalDesativada = contas.some(
    (c) => c.id === alvo.contaId && !c.ativa,
  );
  const contaInicial = contaOriginalDesativada ? "" : (alvo.contaId ?? "");
  const contaId = contaEscolhida ?? contaInicial;
  const faltaEscolherConta = contaOriginalDesativada && contaId === "";

  const sujo =
    (recebimento ? data !== null : data !== hoje) || contaId !== contaInicial;
  useLayoutEffect(() => {
    aoMudarSujo(sujo);
  }, [sujo, aoMudarSujo]);

  async function confirmar() {
    if (enviandoRef.current || faltaEscolherConta) return;
    // No recebimento, só o servidor pode decidir o dia e recusar data futura.
    if (data !== null && !ehDataIso(data)) {
      setErroData("Informe a data.");
      focarPrimeiroCampoComErro(["fin-baixa-data"]);
      return;
    }
    if (!recebimento && data !== null && data > hoje) {
      setErroData(
        "A baixa é do que já aconteceu: a data não pode ser no futuro.",
      );
      focarPrimeiroCampoComErro(["fin-baixa-data"]);
      return;
    }
    setErroData(null);
    enviandoRef.current = true;
    aoMudarEnviando?.(true);
    setEnviando(true);
    setErroDoServidor(null);
    const fim = marcarOperacaoSensivel("baixa-financeira");
    try {
      await baixarLancamento({
        id: alvo.id,
        ...(data === null ? {} : { data }),
        contaId: contaId || null,
      });
      confirmarVisualmente({
        titulo:
          alvo.lado === "entrada"
            ? "Recebimento registrado."
            : "Pagamento registrado.",
        descricao: alvo.descricao,
        valor: alvo.valor,
        sentido: alvo.lado === "entrada" ? 1 : -1,
        linhas: [
          ...(data === null
            ? []
            : [
                {
                  rotulo: recebimento ? "Recebido em" : "Pago em",
                  texto: formatarData(data),
                },
              ]),
          {
            rotulo: alvo.lado === "entrada" ? "Entrou em" : "Saiu de",
            texto:
              contas.find((c) => c.id === (contaId || alvo.contaId))?.nome ??
              "A conta do lançamento",
          },
          { rotulo: "Situação", texto: "Realizado" },
        ],
      });
      aoSalvar(
        alvo.lado === "entrada"
          ? "Recebimento registrado."
          : "Pagamento registrado.",
      );
    } catch (erro) {
      if (ehLancamentoJaResolvido(erro))
        aoSalvar(fraseDaReleitura(erro), "informacao");
      else setErroDoServidor(mensagemDeErroFinanceiro(erro));
    } finally {
      fim();
      enviandoRef.current = false;
      aoMudarEnviando?.(false);
      setEnviando(false);
    }
  }

  const ativas = contas.filter((c) => c.ativa);
  const rotuloDaContaVazia = contaOriginalDesativada
    ? "Escolha uma conta ativa…"
    : "A conta do lançamento";

  return (
    <FolhaFinanceira
      titulo={
        alvo.lado === "entrada"
          ? "Registrar recebimento"
          : "Registrar pagamento"
      }
      descricao={alvo.descricao}
      icone={alvo.lado === "entrada" ? ArrowDownLeft : ArrowUpRight}
      matiz={alvo.lado === "entrada" ? "#2DD4BF" : "#FF9F5A"}
      aoFechar={aoFechar}
      fecharBloqueado={enviando}
      rodape={
        <div className="flex flex-col gap-3">
          {erroDoServidor ? <EstadoDeErro mensagem={erroDoServidor} /> : null}
          <button
            type="button"
            disabled={enviando || faltaEscolherConta}
            onClick={() => void confirmar()}
            className={CLASSE_BOTAO_PRIMARIO}
          >
            {enviando ? "Registrando…" : "Confirmar baixa"}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-2xl border border-admin-border bg-admin-surface p-4">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-zinc-400">
            Valor · baixa integral
          </p>
          <Dinheiro
            valor={alvo.valor}
            sentido={alvo.lado === "entrada" ? 1 : -1}
            className={`text-2xl font-black ${alvo.lado === "entrada" ? "text-emerald-400" : "text-red-400"}`}
          />
          {alvo.vencimento ? (
            <p className="mt-1 text-xs text-zinc-400">
              Vencimento {formatarData(alvo.vencimento)}
            </p>
          ) : null}
        </div>
        {recebimento ? (
          <div>
            {data === null ? (
              <p className="mb-2 text-sm text-zinc-400">
                A baixa usa o dia de Brasília no momento da confirmação.
              </p>
            ) : null}
            <label
              htmlFor="fin-baixa-outra-data"
              className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"
            >
              <input
                id="fin-baixa-outra-data"
                type="checkbox"
                checked={data !== null}
                disabled={enviando}
                className="size-5 accent-foreground"
                onChange={(e) => {
                  setDataEditada(e.target.checked ? "" : null);
                  setErroData(null);
                  setErroDoServidor(null);
                }}
              />
              Escolher outra data
            </label>
          </div>
        ) : null}
        {data !== null ? (
          <Campo
            id="fin-baixa-data"
            rotulo={recebimento ? "Recebido em" : "Pago em"}
            erro={erroData ?? undefined}
            ajuda="A baixa é do que já aconteceu. A data não pode ser futura."
          >
            <input
              id="fin-baixa-data"
              disabled={enviando}
              type="date"
              value={data}
              max={recebimento ? undefined : hoje}
              onChange={(e) => setDataEditada(e.target.value)}
              className={CLASSE_CAMPO}
            />
          </Campo>
        ) : null}
        <CampoDeEscolha
          id="fin-baixa-conta"
          rotulo={alvo.lado === "entrada" ? "Entrou em" : "Saiu de"}
          ajuda={
            contaOriginalDesativada
              ? `A conta original está desativada: escolha ${alvo.lado === "entrada" ? "em que conta o dinheiro entrou" : "de onde saiu o dinheiro"} ou reative a conta em Contas.`
              : "A conta do lançamento ou outra conta ativa."
          }
          desabilitado={enviando}
          valor={contaId}
          aoMudar={setContaEscolhida}
          // A conta do lançamento que a lista ainda não trouxe cai aqui: a
          // baixa vai com ela, então o campo diz isso.
          placeholder={rotuloDaContaVazia}
          opcoes={[
            // Vazio é opção de verdade: vai sem conta e o servidor usa a do
            // lançamento (ou, com ela desativada, a baixa não confirma).
            { valor: "", rotulo: rotuloDaContaVazia },
            ...ativas.map((c) => ({ valor: c.id, rotulo: c.nome })),
          ]}
        />
        <p className="rounded-2xl bg-teal-400/5 p-3 text-xs leading-relaxed text-zinc-400">
          O valor é fixo, integral. Não pode ser alterado e não há baixa
          parcial.
        </p>
      </div>
    </FolhaFinanceira>
  );
}

/** Cancelar um lançamento manual — sempre com motivo (trilha de auditoria). */
export function CancelarLancamentoDialogo({
  alvo,
  aoMudarEnviando,
  aoFechar,
  aoPedirParaFechar = aoFechar,
  aoSalvar,
  aoMudarSujo,
}: {
  readonly alvo: AlvoDoCancelamento;
  /** Avisa a view que há gravação no ar: enquanto dura, a janela não fecha. */
  readonly aoMudarEnviando?: (enviando: boolean) => void;
  readonly aoFechar: () => void;
  readonly aoPedirParaFechar?: () => void;
  readonly aoSalvar: (mensagem: string, tom?: "sucesso" | "informacao") => void;
  readonly aoMudarSujo: (sujo: boolean) => void;
}) {
  const confirmarVisualmente = useConfirmacaoFinanceira();
  const descarte = useContext(ContextoDoDescarte);
  const resolverOrigem = useContext(ContextoDeOrigemDaFolha);
  const manterRef = useRef<HTMLButtonElement>(null);
  const origemRef = useRef<HTMLElement | null>(null);
  const [motivo, setMotivo] = useState("");
  const motivoRef = useRef("");
  const { registro: registroDeRascunhos, descarregarRascunhos } =
    useRascunhosBufferizados({ propagarAoPai: true });
  const atualizarMotivo = (proximo: string) => {
    motivoRef.current = proximo;
    setMotivo(proximo);
  };
  const [tentou, setTentou] = useState(false);
  const [erroDoServidor, setErroDoServidor] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoRef = useRef(false);

  const motivoLimpo = motivo.trim();
  // `trim()` não tira U+200B e afins: motivo só de invisíveis não vale.
  const motivoValido =
    motivoLimpo.length >= 3 && nomeTemConteudoVisivel(motivoLimpo);
  const erroMotivo =
    tentou && !motivoValido
      ? "Conte em poucas palavras por que está cancelando."
      : undefined;

  async function confirmar() {
    if (enviandoRef.current) return;
    descarregarRascunhos();
    setTentou(true);
    const motivoAtual = motivoRef.current.trim();
    const valido =
      motivoAtual.length >= 3 && nomeTemConteudoVisivel(motivoAtual);
    if (!valido) {
      focarPrimeiroCampoComErro(["fin-cancelar-motivo"]);
      return;
    }
    enviandoRef.current = true;
    aoMudarEnviando?.(true);
    setEnviando(true);
    setErroDoServidor(null);
    try {
      await cancelarLancamento({ id: alvo.id, motivo: motivoAtual });
      confirmarVisualmente({
        titulo: "Lançamento cancelado.",
        descricao: alvo.descricao,
        valor: alvo.valor,
        linhas: [{ rotulo: "Motivo", texto: motivoAtual }],
        nota: "O registro continua guardado e não conta no saldo nem no resultado.",
      });
      aoSalvar("Lançamento cancelado.");
    } catch (erro) {
      if (ehLancamentoJaResolvido(erro))
        aoSalvar(fraseDaReleitura(erro), "informacao");
      else setErroDoServidor(mensagemDeErroFinanceiro(erro));
    } finally {
      enviandoRef.current = false;
      aoMudarEnviando?.(false);
      setEnviando(false);
    }
  }

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <AlertDialog
        open
        onOpenChange={(aberto) => {
          if (!aberto) aoPedirParaFechar();
        }}
      >
        <AlertDialogContent
          overlayClassName="z-[130]"
          onOpenAutoFocus={(e) => {
            const ativo = document.activeElement;
            origemRef.current =
              ativo instanceof HTMLElement && ativo !== document.body
                ? ativo
                : null;
            e.preventDefault();
            manterRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            const destino = resolverOrigem
              ? resolverOrigem()
              : origemRef.current;
            origemRef.current = null;
            if (!destino?.isConnected) return;
            e.preventDefault();
            destino.focus({ preventScroll: true });
          }}
          className="z-[130] max-w-md rounded-3xl border border-admin-border bg-admin-raised p-5 text-white"
        >
          <div inert={descarte.perguntando} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-3 text-xl font-bold text-white">
                <X
                  aria-hidden="true"
                  className="size-7 shrink-0 text-red-400"
                />
                Cancelar lançamento?
              </AlertDialogTitle>
              <AlertDialogDescription className="text-zinc-400">
                “{alvo.descricao}” (<Dinheiro valor={alvo.valor} />) deixa de
                contar no saldo e no resultado. O registro fica guardado,
                marcado como cancelado.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Campo id="fin-cancelar-motivo" rotulo="Motivo" erro={erroMotivo}>
              <LocalBufferedTextarea
                id="fin-cancelar-motivo"
                disabled={enviando}
                value={motivo}
                maxLength={300}
                rows={3}
                delay={100}
                placeholder="Ex.: lançado em duplicidade"
                onInput={(evento) =>
                  aoMudarSujo(evento.currentTarget.value.trim() !== "")
                }
                onFlush={atualizarMotivo}
                className={`${CLASSE_CAMPO} py-2`}
              />
            </Campo>
            {erroDoServidor ? <EstadoDeErro mensagem={erroDoServidor} /> : null}
            <AlertDialogFooter className="gap-2">
              <button
                ref={manterRef}
                type="button"
                disabled={enviando}
                onClick={aoFechar}
                className={CLASSE_BOTAO_SECUNDARIO}
              >
                Manter
              </button>
              <button
                type="button"
                disabled={enviando}
                onClick={() => void confirmar()}
                className={CLASSE_BOTAO_PERIGO}
              >
                {enviando ? "Cancelando…" : "Cancelar lançamento"}
              </button>
            </AlertDialogFooter>
          </div>
          {descarte.perguntando ? (
            <PerguntaDeDescarte
              aoContinuar={descarte.aoContinuar}
              aoDescartar={descarte.aoDescartar}
            />
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </RascunhosBufferizados.Provider>
  );
}
