import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  RotateCcw,
  Truck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import type { Desfecho } from "@/hooks/useDevolucaoCliente";
import { useRotulosDasVariacoes } from "@/hooks/useRotulosDasVariacoes";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import {
  acoesDoCliente,
  cancelamentoDependeDaLoja,
  centavosDeCadaLinha,
  etapasDaDevolucao,
  foiDesfeitaPelaLoja,
  formatarDia,
  formatarReais,
  instrucaoParaOCliente,
  paraCentavos,
  rotuloMetodo,
  rotuloResolucao,
  rotuloStatus,
  rotuloTipo,
  tituloDoStatusParaCliente,
  tomDoStatus,
} from "@/lib/devolucao";
import {
  linkDeRastreio,
  normalizarCodigoDeRastreio,
} from "@/lib/link-de-rastreio";
import {
  PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import type {
  DevolucaoDetalhe,
  ResumoDevolucao,
  StatusDevolucao,
} from "@/types/devolucao";
import { haptic } from "@/utils/haptic";

const INTERVALO_DO_REEMBOLSO_MS = 15_000;

/**
 * Lote R1 (15/10/2026): o status da linha de `order_refunds` do reembolso
 * desta devolução, para a frase da cliente só dizer "liberado" com o dinheiro
 * confirmado. A policy `order_refunds_cliente_le` libera a linha do próprio
 * pedido. `null` = não lido ainda (ou falhou a leitura) — a frase trata como
 * "a loja está confirmando", nunca como liberado. Relê a cada 15s enquanto a
 * linha ainda não chegou a um fim (ou ainda não foi lida).
 */
function useStatusDoReembolso(refundId: string | null): string | null {
  const [lido, setLido] = useState<{ id: string; status: string } | null>(null);
  const status = lido && lido.id === refundId ? lido.status : null;
  const terminou =
    status === "concluido" || status === "falhou" || status === "recusado";

  useEffect(() => {
    if (!refundId || terminou) return;
    let ativo = true;
    let rodadaAtual = 0;
    let idIntervalo: ReturnType<typeof setInterval> | undefined;

    const ler = async () => {
      if (!ativo || document.visibilityState === "hidden") return;
      const rodada = ++rodadaAtual;
      try {
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("order_refunds")
              .select("status")
              .eq("id", refundId)
              .maybeSingle(),
          ),
          PRAZO_DA_CONSULTA_DO_CHECKOUT_MS,
          erroDeConsultaSemResposta,
        );
        const novo = (data as { status?: unknown } | null)?.status;
        if (
          ativo &&
          rodada === rodadaAtual &&
          !error &&
          typeof novo === "string"
        ) {
          setLido({ id: refundId, status: novo });
        }
      } catch {
        // Sem leitura: a frase segue "a loja está confirmando".
      }
    };

    const iniciarPolling = () => {
      if (idIntervalo !== undefined || document.visibilityState === "hidden") {
        return;
      }
      idIntervalo = setInterval(() => void ler(), INTERVALO_DO_REEMBOLSO_MS);
    };

    const pararPolling = () => {
      if (idIntervalo === undefined) return;
      clearInterval(idIntervalo);
      idIntervalo = undefined;
    };

    const aoMudarVisibilidade = () => {
      if (document.visibilityState === "hidden") {
        pararPolling();
      } else {
        void ler();
        iniciarPolling();
      }
    };

    if (document.visibilityState !== "hidden") {
      void ler();
      iniciarPolling();
    }
    document.addEventListener("visibilitychange", aoMudarVisibilidade);

    return () => {
      ativo = false;
      rodadaAtual += 1;
      pararPolling();
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    };
  }, [refundId, terminou]);

  return status;
}

interface DevolucaoDoPedidoCardProps {
  readonly atual: DevolucaoDetalhe;
  /** Devoluções anteriores do mesmo pedido (mais recente primeiro). */
  readonly anteriores: readonly ResumoDevolucao[];
  /**
   * Endereço de devolução de HOJE (política atual, ou o da loja quando a
   * política não define outro). `atual.politica` é cópia congelada no dia do
   * pedido e pode estar velha; ela só vale quando não há endereço vivo.
   */
  readonly enderecoVivo?: string | null;
  readonly enderecoDaLoja: string | null;
  readonly horarioDaLoja: string | null;
  readonly onCancelar: (id: string) => Promise<Desfecho>;
  readonly onInformarEnvio: (id: string, codigo: string) => Promise<Desfecho>;
  /**
   * Troca concluída e a peça nova veio com problema: abre o WhatsApp da loja
   * com o protocolo (quem chama monta a mensagem e o link). Só vem quando a
   * loja tem WhatsApp; sem ele o cartão mostra só a frase da orientação.
   */
  readonly onPecaDaTrocaComProblema?: (protocolo: string) => void;
}

const COR_DO_TOM = new Map([
  ["atencao", "border-amber-100 bg-amber-50 text-amber-900"],
  ["andamento", "border-sky-100 bg-sky-50 text-sky-900"],
  ["sucesso", "border-emerald-100 bg-emerald-50 text-emerald-900"],
  ["negativo", "border-red-100 bg-red-50 text-red-800"],
]);

/**
 * O cartão da devolução na tela do pedido do cliente: em que pé está (linha
 * do tempo), o protocolo, o que a loja escreveu e a PRÓXIMA coisa a fazer —
 * com o botão dela quando existe (informar o rastreio, cancelar).
 */
export function DevolucaoDoPedidoCard({
  atual,
  anteriores,
  enderecoVivo,
  enderecoDaLoja,
  horarioDaLoja,
  onCancelar,
  onInformarEnvio,
  onPecaDaTrocaComProblema,
}: DevolucaoDoPedidoCardProps) {
  const [codigo, setCodigo] = useState("");
  const [enviando, setEnviando] = useState<"cancelar" | "envio" | null>(null);
  const enviandoRef = useRef(false);
  const montadoRef = useRef(true);
  const acaoAtualRef = useRef(0);
  // `statusNoEnvio`: o status do cartão quando o rastreio foi recusado. Se a
  // releitura trouxe outro, a recusa só dizia que o cartão estava velho.
  const [erro, setErro] = useState<{
    texto: string;
    statusNoEnvio?: StatusDevolucao;
  } | null>(null);
  const [confirmandoCancelar, setConfirmandoCancelar] = useState(false);
  useVoltarFechaAFolha(confirmandoCancelar, () =>
    setConfirmandoCancelar(false),
  );

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  // Trocar para OUTRA devolução no mesmo cartão limpa estado e invalida
  // respostas em voo. Mudança só de `atual.status` preserva `erro`
  // (`envioJaAvancou`) e o restante da ficha atual.
  useEffect(() => {
    acaoAtualRef.current += 1;
    enviandoRef.current = false;
    setEnviando(null);
    setCodigo("");
    setErro(null);
    setConfirmandoCancelar(false);
  }, [atual.id]);

  // Qual cor/tamanho cada linha devolvida é (duas linhas do mesmo produto
  // não podem aparecer idênticas): o item só guarda o id da variação.
  const itensParaRotular = useMemo(
    () =>
      atual.itens.map((item) => ({
        id: item.order_item_id ?? undefined,
        variantId: item.variant_id ?? undefined,
      })),
    [atual.itens],
  );
  const rotulosDasVariacoes = useRotulosDasVariacoes(itensParaRotular, true);

  const etapas = etapasDaDevolucao(atual);
  const acoes = acoesDoCliente(atual);
  const podeCancelar = acoes.includes("cancelar");
  useEffect(() => {
    if (!podeCancelar) setConfirmandoCancelar(false);
  }, [podeCancelar]);
  const endereco =
    enderecoVivo?.trim() ||
    atual.politica?.endereco_devolucao?.trim() ||
    enderecoDaLoja?.trim() ||
    null;
  const statusDoReembolso = useStatusDoReembolso(
    atual.status === "concluida" &&
      atual.resolucao_final === "reembolso" &&
      !atual.reembolso_manual
      ? atual.refund_id
      : null,
  );
  const instrucao = instrucaoParaOCliente(
    atual,
    { endereco, horario: horarioDaLoja },
    statusDoReembolso,
  );
  const tom = tomDoStatus(atual.status);
  const resolucao = atual.resolucao_final ?? atual.resolucao_desejada;
  const semReembolso = resolucao === "troca" || resolucao === "vale";
  const valorTotal = semReembolso
    ? atual.valor_itens
    : atual.valor_itens + atual.valor_frete_ida;
  const valorReembolso = semReembolso ? null : atual.valor_reembolso;
  // Com cupom, quantidade x preço (preço de uma unidade, arredondado) não soma
  // o valor que o servidor gravou: cada linha mostra a parte dela desse valor.
  const centavosPorLinha = centavosDeCadaLinha(
    paraCentavos(atual.valor_itens),
    atual.itens,
  );
  const concluidaSemReembolso = atual.status === "concluida" && semReembolso;
  const reembolsoAjustado =
    atual.status === "concluida" &&
    atual.resolucao_final === "reembolso" &&
    atual.valor_reembolso !== null &&
    paraCentavos(atual.valor_reembolso) <
      paraCentavos(atual.valor_itens) + paraCentavos(atual.valor_frete_ida);

  // O rastreio foi recusado ("só depois da aprovação") e a releitura trouxe
  // outro status: a loja já recebeu, ou outro aparelho já informou o envio. O
  // erro contradiria o status acima; quando ele continua igual, a recusa vale.
  const envioJaAvancou =
    erro?.statusNoEnvio !== undefined && erro.statusNoEnvio !== atual.status;

  async function copiar(valor: string, rotulo: string) {
    const ok = await copiarParaClipboard(valor);
    if (ok) {
      toast.success(`${rotulo} copiado!`);
      haptic.light();
    } else {
      toast.error("Não foi possível copiar. Selecione o texto e copie.");
    }
  }

  async function cancelar() {
    setConfirmandoCancelar(false);
    // A ficha pode reler com o vínculo já preso depois que a confirmação abriu:
    // o servidor recusaria, então nem chama.
    if (enviandoRef.current || enviando || !podeCancelar) return;
    const acao = acaoAtualRef.current;
    enviandoRef.current = true;
    setEnviando("cancelar");
    setErro(null);
    try {
      const r = await onCancelar(atual.id);
      if (!montadoRef.current || acaoAtualRef.current !== acao) return;
      if (r.ok) {
        setCodigo("");
        toast.success("Devolução cancelada.");
      } else setErro({ texto: r.erro });
    } finally {
      if (montadoRef.current && acaoAtualRef.current === acao) {
        enviandoRef.current = false;
        setEnviando(null);
      }
    }
  }

  // Na etiqueta reversa o código de postagem JÁ É o rastreio: "Já postei"
  // manda ele mesmo. No envio próprio, o cliente digita o do comprovante.
  const codigoDaEtiqueta =
    atual.metodo_retorno === "etiqueta_reversa" ? atual.codigo_postagem : null;
  const podeConfirmarPostagemDaEtiqueta =
    acoes.includes("informar_envio") && codigoDaEtiqueta;

  const recargaBloqueada =
    (codigo !== "" && acoes.includes("informar_envio") && !codigoDaEtiqueta) ||
    enviando !== null;

  // O rascunho ainda não chegou ao hook de envio: ele também precisa segurar a atualização.
  useEffect(() => {
    if (!recargaBloqueada) return;
    return marcarOperacaoSensivel("rastreio-de-devolucao-digitado");
  }, [recargaBloqueada]);

  async function informarEnvio() {
    if (enviandoRef.current || enviando) return;
    // Sem espaços (inclusive do meio): a RPC só aceita letras, números e hífen.
    const codigoFinal = codigoDaEtiqueta ?? normalizarCodigoDeRastreio(codigo);
    if (codigoFinal.length < 5) {
      setErro({
        texto: "Digite o código de rastreio do comprovante de postagem.",
      });
      return;
    }
    const acao = acaoAtualRef.current;
    enviandoRef.current = true;
    setEnviando("envio");
    setErro(null);
    try {
      const r = await onInformarEnvio(atual.id, codigoFinal);
      if (!montadoRef.current || acaoAtualRef.current !== acao) return;
      if (r.ok) {
        setCodigo("");
        // Nada avisa a loja por conta própria: ela vê a devolução "A caminho" na
        // lista de Devoluções do painel. A frase não promete mais que isso.
        toast.success(
          "Pronto! Registramos o envio. A loja acompanha pela lista de Devoluções do painel.",
        );
      } else {
        setErro({ texto: r.erro, statusNoEnvio: atual.status });
      }
    } finally {
      if (montadoRef.current && acaoAtualRef.current === acao) {
        enviandoRef.current = false;
        setEnviando(null);
      }
    }
  }

  const outrasDoPedido = anteriores.length > 0 && (
    <div className="mt-4 border-t border-zinc-100 pt-3">
      <p className="text-[11px] font-bold text-zinc-500">
        Outras devoluções deste pedido
      </p>
      <ul className="mt-1 space-y-0.5">
        {anteriores.map((d) => (
          <li
            key={d.id}
            className="flex justify-between gap-3 text-xs text-zinc-600"
          >
            <span className="font-mono">{d.protocolo}</span>
            <span>
              {d.desfeita_pela_loja
                ? "Desfeita pela loja"
                : rotuloStatus(d.status)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  // A loja desfez o próprio registro ("Registrei errado"). Mostrar, e não
  // sumir com o cartão: a cliente já recebeu "Produto recebido pela loja". Sem
  // linha do tempo, itens nem valores, que eram do registro errado.
  if (foiDesfeitaPelaLoja(atual)) {
    return (
      <div
        data-testid="cartao-devolucao"
        className="rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm"
      >
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700">
            <RotateCcw className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="text-[15px] font-extrabold tracking-tight text-zinc-900">
              Registro desfeito pela loja
            </h4>
            <p className="font-mono text-xs font-bold text-zinc-500">
              {atual.protocolo}
            </p>
          </div>
        </div>
        <p className="mt-4 rounded-2xl border border-zinc-100 bg-zinc-50 p-3 text-[13px] leading-relaxed text-zinc-700">
          {instrucao} Em caso de dúvida, fale com a loja.
        </p>
        {outrasDoPedido}
      </div>
    );
  }

  return (
    <div
      data-testid="cartao-devolucao"
      className="rounded-3xl border border-zinc-100 bg-white p-5 shadow-sm"
    >
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-700">
          <RotateCcw className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-zinc-500">
            {atual.tipo === "troca" ? "Troca" : "Devolução"} ·{" "}
            {rotuloTipo(atual.tipo)}
          </p>
          <h4 className="text-[15px] font-extrabold tracking-tight text-zinc-900">
            {tituloDoStatusParaCliente(atual.status)}
          </h4>
        </div>
        <button
          type="button"
          onClick={() => void copiar(atual.protocolo, "Protocolo")}
          aria-label={`Copiar protocolo ${atual.protocolo}`}
          className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-zinc-100 bg-zinc-50 px-3 font-mono text-xs font-bold text-zinc-700"
        >
          {atual.protocolo}
          <Copy className="size-3 text-zinc-500" />
        </button>
      </div>

      {/* Linha do tempo — status é cor + texto, nunca só cor. */}
      <ol className="mt-4 flex items-start gap-1" aria-label="Andamento">
        {etapas.map((etapa) => (
          <li
            key={etapa.status}
            className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center"
            aria-current={etapa.estado === "atual" ? "step" : undefined}
          >
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full",
                etapa.estado === "feita" && "bg-zinc-900 text-white",
                etapa.estado === "atual" &&
                  "bg-white text-zinc-900 ring-2 ring-zinc-900",
                etapa.estado === "pendente" &&
                  "border border-zinc-200 text-zinc-300",
                etapa.estado === "negativa" && "bg-red-600 text-white",
              )}
            >
              {etapa.estado === "negativa" ? (
                <X className="size-3" />
              ) : etapa.estado === "feita" ? (
                <Check className="size-3" />
              ) : (
                <span className="size-1.5 rounded-full bg-current" />
              )}
            </span>
            <span
              className={cn(
                "w-full truncate text-[10px] font-semibold",
                etapa.estado === "pendente"
                  ? "text-zinc-500"
                  : etapa.estado === "negativa"
                    ? "text-red-700"
                    : "text-zinc-700",
              )}
            >
              {etapa.rotulo}
            </span>
            <span className="sr-only">
              {etapa.estado === "feita"
                ? "etapa concluída"
                : etapa.estado === "atual"
                  ? "etapa atual"
                  : etapa.estado === "negativa"
                    ? "etapa encerrada"
                    : "etapa ainda não alcançada"}
            </span>
          </li>
        ))}
      </ol>

      <p
        className={cn(
          "mt-4 rounded-2xl border p-3 text-[13px] leading-relaxed",
          COR_DO_TOM.get(tom),
        )}
      >
        {instrucao}
      </p>

      {atual.status === "concluida" &&
        atual.resolucao_final === "troca" &&
        onPecaDaTrocaComProblema && (
          <button
            type="button"
            onClick={() => onPecaDaTrocaComProblema(atual.protocolo)}
            className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-2xl border border-zinc-100 px-3 text-left text-sm font-bold text-zinc-800"
          >
            <MessageCircle className="size-4 shrink-0 text-zinc-500" />A peça da
            troca veio com problema
          </button>
        )}

      {atual.mensagem_loja && (
        <div className="mt-3 flex gap-2.5 rounded-2xl bg-zinc-50 p-3">
          <MessageCircle className="mt-0.5 size-4 shrink-0 text-zinc-500" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-zinc-500">
              Mensagem da loja
            </p>
            <p className="whitespace-pre-line break-words text-[13px] leading-relaxed text-zinc-800">
              {atual.mensagem_loja}
            </p>
          </div>
        </div>
      )}

      {atual.codigo_postagem && atual.status === "aprovada" && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-zinc-100 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold text-zinc-500">
              Código de postagem (também é o rastreio)
            </p>
            <code className="block break-all font-mono text-sm font-black tracking-wide text-zinc-900">
              {atual.codigo_postagem}
            </code>
          </div>
          <button
            type="button"
            onClick={() =>
              void copiar(atual.codigo_postagem ?? "", "Código de postagem")
            }
            aria-label="Copiar código de postagem"
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600"
          >
            <Copy className="size-4" />
          </button>
          {atual.etiqueta_url && (
            <a
              href={atual.etiqueta_url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-zinc-900 px-3 text-xs font-bold text-white"
            >
              <ExternalLink className="size-3.5" />
              Etiqueta
            </a>
          )}
        </div>
      )}

      {linkDeRastreio(atual.codigo_rastreio ?? "") &&
        atual.status === "em_transito" && (
          <a
            href={linkDeRastreio(atual.codigo_rastreio ?? "")}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 flex min-h-11 items-center gap-2 rounded-2xl border border-zinc-100 px-3 text-sm font-bold text-zinc-800"
          >
            <Truck className="size-4 text-zinc-500" />
            Rastrear devolução
            <span className="ml-auto font-mono text-xs text-zinc-500">
              {atual.codigo_rastreio}
            </span>
          </a>
        )}

      <dl className="mt-4 space-y-1 border-t border-dashed border-zinc-200 pt-3 text-[13px]">
        {atual.itens.map((item, indice) => (
          <div key={item.id} className="flex justify-between gap-3">
            <dt className="min-w-0 break-words text-zinc-600">
              <span className="line-clamp-2">
                {item.quantidade}× {item.product_name || "Produto"}
                {item.variant_id &&
                  rotulosDasVariacoes[
                    item.order_item_id || item.variant_id
                  ] && (
                    <span
                      data-testid="variacao-do-item-devolvido"
                      className="block break-words text-xs text-zinc-500"
                    >
                      {
                        rotulosDasVariacoes[
                          item.order_item_id || item.variant_id
                        ]
                      }
                    </span>
                  )}
              </span>
              {item.condicao === "ausente" && (
                <span className="block text-xs text-zinc-500">
                  Não recebido pela loja
                </span>
              )}
            </dt>
            <dd className="shrink-0 font-semibold tabular-nums text-zinc-900">
              {formatarReais((centavosPorLinha.at(indice) ?? 0) / 100)}
            </dd>
          </div>
        ))}
        {!semReembolso && atual.valor_frete_ida > 0 && (
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-600">Frete de ida</dt>
            <dd className="font-semibold tabular-nums text-zinc-900">
              {formatarReais(atual.valor_frete_ida)}
            </dd>
          </div>
        )}
        {!concluidaSemReembolso && (
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-600">
              {valorReembolso !== null ? "Reembolso" : "Valor"}
            </dt>
            <dd className="font-bold tabular-nums text-zinc-900">
              {formatarReais(valorReembolso ?? valorTotal)}
            </dd>
          </div>
        )}
        {reembolsoAjustado && (
          <div>
            <dt className="sr-only">Sobre o valor do reembolso</dt>
            <dd className="text-xs leading-relaxed text-zinc-600">
              O valor final do reembolso foi definido pela loja. Em caso de
              dúvida, fale com a loja.
            </dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt className="text-zinc-600">
            {atual.resolucao_final ? "Resolvido com" : "Como resolver"}
          </dt>
          <dd className="text-right font-semibold text-zinc-900">
            {rotuloResolucao(resolucao)}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-zinc-600">Forma de devolver</dt>
          <dd className="text-right font-semibold text-zinc-900">
            {rotuloMetodo(atual.metodo_retorno)}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-zinc-600">Solicitada em</dt>
          <dd className="font-semibold tabular-nums text-zinc-900">
            {formatarDia(atual.created_at)}
          </dd>
        </div>
      </dl>

      {podeConfirmarPostagemDaEtiqueta && (
        <button
          type="button"
          onClick={() => void informarEnvio()}
          disabled={enviando !== null}
          className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-zinc-900 text-sm font-bold text-white transition-all active:scale-[0.98] disabled:opacity-50"
        >
          {enviando === "envio" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Truck className="size-4" />
          )}
          Já postei o pacote
        </button>
      )}

      {acoes.includes("informar_envio") && !codigoDaEtiqueta && (
        <form
          className="mt-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void informarEnvio();
          }}
        >
          <label
            htmlFor={`rastreio-devolucao-${atual.id}`}
            className="text-xs font-bold text-zinc-500"
          >
            Já postou? Informe o código de rastreio
          </label>
          <div className="flex gap-2">
            <input
              id={`rastreio-devolucao-${atual.id}`}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.toUpperCase())}
              maxLength={40}
              autoCapitalize="characters"
              autoComplete="off"
              placeholder="Ex.: AB123456789BR"
              className="h-12 min-w-0 flex-1 rounded-2xl border border-zinc-200 px-3 font-mono text-sm uppercase text-zinc-900 outline-none placeholder:normal-case placeholder:text-zinc-400 focus:border-zinc-900"
            />
            <button
              type="submit"
              disabled={enviando !== null}
              className="flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-zinc-900 px-4 text-sm font-bold text-white transition-all active:scale-95 disabled:opacity-50"
            >
              {enviando === "envio" && (
                <Loader2 className="size-4 animate-spin" />
              )}
              Enviar
            </button>
          </div>
        </form>
      )}

      {erro &&
        (envioJaAvancou ? (
          <p role="status" className="mt-3 text-sm font-semibold text-zinc-700">
            Essa devolução já avançou; veja o status acima.
          </p>
        ) : (
          <p role="alert" className="mt-3 text-sm font-semibold text-red-700">
            {erro.texto}
          </p>
        ))}

      {acoes.includes("cancelar") && (
        <button
          type="button"
          onClick={() => setConfirmandoCancelar(true)}
          disabled={enviando !== null}
          className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:opacity-50"
        >
          {enviando === "cancelar" && (
            <Loader2 className="size-4 animate-spin" />
          )}
          Cancelar devolução
        </button>
      )}

      {cancelamentoDependeDaLoja(atual) && (
        <p
          data-testid="cancelar-devolucao-fale-com-a-loja"
          className="mt-3 text-center text-xs leading-relaxed text-zinc-600"
        >
          Se precisar cancelar, fale com a loja.
        </p>
      )}

      <AlertDialog
        open={confirmandoCancelar && podeCancelar}
        onOpenChange={setConfirmandoCancelar}
      >
        <AlertDialogContent overlayClassName="z-[130]" className="z-[130]">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar esta devolução?</AlertDialogTitle>
            <AlertDialogDescription>
              Se mudar de ideia, você pode pedir de novo enquanto o prazo
              estiver aberto.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">
              Manter devolução
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11 bg-red-600 text-white hover:bg-red-700"
              disabled={enviando !== null}
              onClick={() => void cancelar()}
            >
              Sim, cancelar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {outrasDoPedido}
    </div>
  );
}
