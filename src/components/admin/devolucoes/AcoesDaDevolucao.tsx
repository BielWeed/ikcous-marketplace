import {
  AlertTriangle,
  Check,
  Loader2,
  PackageCheck,
  RotateCcw,
  Tag,
  Truck,
  Unlock,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  LocalBufferedInput,
  LocalBufferedTextarea,
} from "@/components/admin/LocalBufferedInput";
import { CHAVE_DO_PAINEL } from "@/components/admin/chaveDoPainel";
import {
  PecaEntregueNaTroca,
  type PecaEscolhidaNaTroca,
} from "@/components/admin/devolucoes/PecaEntregueNaTroca";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { Switch } from "@/components/ui/switch";
import type { FichaDaDevolucao } from "@/hooks/useDevolucoesAdmin";
import { useRotulosDasVariacoes } from "@/hooks/useRotulosDasVariacoes";
import { instanteDoCampoDoBanner } from "@/lib/datas-do-banner";
import {
  CONDICOES,
  acoesDoLojista,
  centavosDosItensQueNaoVieram,
  formatarReais,
  paraCentavos,
  podeLiberarVinculoReverso,
  reestocarPorPadrao,
  resolucoesDaConclusao,
  rotuloCondicao,
  rotuloResolucao,
} from "@/lib/devolucao";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { TEXTO_ITEM_ESPERANDO_TAMANHO } from "@/lib/pecas-sem-tamanho";
import {
  RPC_DO_REEMBOLSO_R1,
  chamarRpcDoR1,
  lerReembolsosESaldo,
} from "@/lib/reembolso-em-duvida";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import type {
  CondicaoItemDevolvido,
  DevolucaoDetalhe,
  ItemDevolvido,
  ResolucaoDevolucao,
} from "@/types/devolucao";

import { FolhaDaOrigemDoReembolso } from "./FolhaDaOrigemDoReembolso";

type Modo = "aprovar" | "recusar" | "concluir" | "reprovar" | null;

interface Inspecao {
  condicao: CondicaoItemDevolvido | null;
  reestocar: boolean;
}

export const BOTAO_PRINCIPAL =
  "flex min-h-11 items-center justify-center gap-2 rounded-xl bg-foreground px-4 text-[11px] font-black uppercase tracking-widest text-background transition-all hover:opacity-90 active:scale-95 disabled:opacity-50";
export const BOTAO_SECUNDARIO =
  "flex min-h-11 items-center justify-center gap-2 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-[11px] font-bold text-zinc-200 transition-all hover:bg-white/10 active:scale-95 disabled:opacity-50";
const BOTAO_PERIGO =
  "flex min-h-11 items-center justify-center gap-2 rounded-xl border border-solid border-red-500/30 bg-red-500/10 px-4 text-[11px] font-bold text-red-300 transition-all hover:bg-red-500/20 active:scale-95 disabled:opacity-50";
const CAMPO =
  "w-full rounded-xl border border-admin-border bg-zinc-950 p-3 text-sm text-white placeholder:text-zinc-600 focus:border-admin-gold focus:outline-none";
const ROTULO =
  "mb-1.5 block text-[11px] font-black uppercase tracking-[0.2em] text-zinc-500";
/** Troca com TODOS os itens "Não veio": nada voltou para trocar (LOTE-776). */
export const TROCA_SEM_PECA_QUE_VOLTOU =
  "Nenhuma peça voltou: não dá para trocar. Use Reprovar ou marque o que chegou.";

/** O pedido foi pago pelo app? Se foi, o reembolso volta pelo Mercado Pago
 * enquanto o pagamento tiver até 180 dias; depois disso o servidor registra
 * como manual (a tela não recebe a data do pagamento, então fala das duas). */
export function pagoPeloApp(detalhe: DevolucaoDetalhe): boolean {
  const p = detalhe.pedido;
  return (
    p?.payment_method === "online" &&
    (p.payment_status === "pago" || p.payment_status === "pago_apos_expirar")
  );
}

/** Nome do item na tela e no leitor de tela: duas linhas do mesmo produto em
 * cores/tamanhos diferentes só se distinguem pela variação ("Camiseta (Cor
 * Azul · Tamanho P)"). Sem variação lida, o nome é o de sempre. */
const nomeComVariacao = (
  item: {
    product_name: string | null;
    variant_id: string | null;
    order_item_id: string;
  },
  rotulos: Readonly<Record<string, string>>,
  padrao: string,
) => {
  const nome = item.product_name || padrao;
  const chave = item.order_item_id || item.variant_id;
  // eslint-disable-next-line security/detect-object-injection -- a chave é o id (UUID) do item do pedido, nunca texto digitado
  const rotulo = chave ? rotulos[chave] : undefined;
  return rotulo ? `${nome} (${rotulo})` : nome;
};

/** Confirmação em linha (mesmo desenho da etiqueta de ida): aviso + "Confirmar"
 * + "Cancelar". Quem chama decide o que a confirmação dispara. */
function ConfirmacaoDaAcao({
  testId,
  aviso,
  rotuloConfirmar,
  ocupado,
  carregando,
  onConfirmar,
  onCancelar,
}: Readonly<{
  testId: string;
  aviso: string;
  rotuloConfirmar: string;
  ocupado: boolean;
  carregando: ReactNode;
  onConfirmar: () => void;
  onCancelar: () => void;
}>) {
  const avisoId = useId();
  const cancelarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelarRef.current?.focus();
  }, []);

  return (
    <div
      role="group"
      aria-labelledby={avisoId}
      data-testid={testId}
      className="space-y-3 rounded-xl border border-admin-border bg-admin-surface p-3"
    >
      <p
        id={avisoId}
        className="flex items-start gap-2 text-xs font-medium leading-snug text-amber-400"
      >
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>{aviso}</span>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={ocupado}
          onClick={onConfirmar}
          className={cn(BOTAO_PRINCIPAL, "flex-1")}
        >
          {carregando ?? <Check className="size-4" />}
          {rotuloConfirmar}
        </button>
        <button
          type="button"
          disabled={ocupado}
          ref={cancelarRef}
          onClick={onCancelar}
          className={BOTAO_SECUNDARIO}
        >
          Cancelar
        </button>
      </div>
    </div>
  );
}

const lerHistoricoDoCaixa = () =>
  supabase.rpc("fin_caixa_historico", { p_limite: 1 });

/**
 * As ações do lojista para o status ATUAL da devolução — a lista vem de
 * `acoesDoLojista` (espelho da máquina de estados das RPCs). Montado com
 * `key` = id + status: mudou o status, o formulário renasce limpo.
 */
export function AcoesDaDevolucao({
  ficha,
  detalhe,
  onSujoMudou,
  onResolucaoMudou,
  esperaTamanho,
}: Readonly<{
  ficha: FichaDaDevolucao;
  detalhe: DevolucaoDetalhe;
  onSujoMudou: (sujo: boolean) => void;
  /** Resolução escolhida na conclusão (oculta frete de ida na ficha em vale/troca). */
  onResolucaoMudou?: (resolucao: ResolucaoDevolucao | null) => void;
  /**
   * O item que voltou sem variação e espera a lojista escolher o tamanho
   * (20261642000000): a ficha sabe (lê as peças pendentes do pedido).
   */
  esperaTamanho?: (item: ItemDevolvido) => boolean;
}>) {
  const acoes = acoesDoLojista(detalhe);
  const resolucoes = resolucoesDaConclusao(detalhe.tipo);
  // Prefixo do id de cada chave "Voltar ao estoque": o texto ao lado liga a chave.
  const idDoReestoque = useId();
  // O texto que diz por que "Concluir devolução" está desligado na troca.
  const idDaTrocaSemPeca = useId();
  // Qual cor/tamanho cada linha devolvida é: o item só guarda o id da variação.
  const itensParaRotular = useMemo(
    () =>
      detalhe.itens.map((item) => ({
        id: item.order_item_id ?? undefined,
        variantId: item.variant_id ?? undefined,
      })),
    [detalhe.itens],
  );
  const rotulosDasVariacoes = useRotulosDasVariacoes(itensParaRotular, true);
  // O que o servidor ainda deixa devolver deste pedido (a mesma conta que ele
  // faz ao concluir). `null` = ainda não lido, ou ilegível: aí vale o padrão.
  const [disponivel, setDisponivel] = useState<number | null>(null);
  const [modo, setModo] = useState<Modo>(null);
  const [mensagem, setMensagem] = useState("");
  const [coletaEm, setColetaEm] = useState("");
  const [motivo, setMotivo] = useState("");
  // Na etiqueta reversa o código de postagem é o rastreio dos Correios. Gerar a
  // etiqueta NÃO muda o status (a `key` não troca, o formulário não renasce):
  // o código chega depois, na ficha relida. Por isso o campo guarda só o que a
  // lojista DIGITOU (`null` = não mexeu) e segue o código de postagem — o
  // mesmo molde do valor do reembolso. Sem isto o campo ficava vazio e o
  // "Marcar a caminho" gravava rastreio nulo: a cliente perdia o "Rastrear".
  const codigoPadrao =
    detalhe.metodo_retorno === "etiqueta_reversa"
      ? (detalhe.codigo_postagem ?? "")
      : "";
  const [codigoDigitado, setCodigoDigitado] = useState<string | null>(null);
  const codigo = codigoDigitado ?? codigoPadrao;
  const [inspecao, setInspecao] = useState<ReadonlyMap<string, Inspecao>>(
    () =>
      new Map(
        detalhe.itens.map((item) => [
          item.id,
          { condicao: null, reestocar: false },
        ]),
      ),
  );
  const [resolucao, setResolucao] = useState<ResolucaoDevolucao>(
    resolucoes.includes(detalhe.resolucao_desejada)
      ? detalhe.resolucao_desejada
      : resolucoes[0],
  );
  // Item marcado "Não veio" não voltou: a ficha traz o preço de cada item (já
  // com o cupom rateado), então o valor sugerido desconta a PARTE dele no
  // `valor_itens` do servidor (e não `quantidade x preço` solto, que com cupom
  // difere do servidor em centavos: ver `centavosDosItensQueNaoVieram`).
  // "Danificada" fica no valor cheio (devolver tudo pode ser legítimo) e só
  // ganha aviso. O desconto nunca passa de `valor_itens`: nunca abaixo de zero.
  const itensComCondicao = (condicao: CondicaoItemDevolvido) =>
    detalhe.itens.filter(
      (item) => inspecao.get(item.id)?.condicao === condicao,
    );
  const itensAusentes = itensComCondicao("ausente");
  const itensDanificados = itensComCondicao("danificada");
  const centavosDosItens = paraCentavos(detalhe.valor_itens);
  const centavosAusentes = centavosDosItensQueNaoVieram(
    centavosDosItens,
    detalhe.itens,
    itensAusentes,
  );
  // Na TROCA vale o mesmo: a peça entregue se oferece, se sugere e se compara
  // só com o que voltou (o item ainda sem condição conta como voltou).
  const itensQueVoltaram = detalhe.itens.filter(
    (item) => inspecao.get(item.id)?.condicao !== "ausente",
  );
  const nenhumaPecaVoltou = itensQueVoltaram.length === 0;
  // A solicitação só guarda frete se a cobertura do pedido for integral,
  // inclusive somando outras devoluções válidas. A inspeção confirma se todas
  // as unidades desta solicitação voltaram ("Não veio" exclui a linha) — e,
  // pela regra da casa (20261658000000), o frete de ida só volta com reembolso,
  // nunca em vale-troca nem em troca.
  const todosOsItensVoltaram =
    detalhe.itens.length > 0 &&
    detalhe.itens.every((item) => {
      const condicao = inspecao.get(item.id)?.condicao;
      return !!condicao && condicao !== "ausente";
    });
  const centavosFrete = paraCentavos(detalhe.valor_frete_ida);
  const freteIncluido =
    resolucao === "reembolso" && todosOsItensVoltaram ? centavosFrete : 0;
  const sugeridoCheio = centavosDosItens - centavosAusentes + freteIncluido;
  const saldoEmCentavos = disponivel === null ? null : paraCentavos(disponivel);
  const limitadoAoSaldo =
    saldoEmCentavos !== null && saldoEmCentavos < sugeridoCheio;
  const valorPadrao = (
    (limitadoAoSaldo ? saldoEmCentavos : sugeridoCheio) / 100
  ).toFixed(2);
  // O valor digitado não pode subir sozinho, mesmo se era igual à sugestão.
  const editouValor = useRef(false);
  const [valorDigitado, setValorDigitado] = useState<string | null>(null);
  const valorDigitadoRef = useRef<string | null>(null);
  const valor = valorDigitado ?? valorPadrao;
  const [observacao, setObservacao] = useState("");
  const observacaoRef = useRef("");
  const atualizarValorDigitado = (proximo: string) => {
    if (!editouValor.current) return;
    valorDigitadoRef.current = proximo;
    setValorDigitado(proximo);
  };
  const atualizarObservacao = (proxima: string) => {
    observacaoRef.current = proxima;
    setObservacao(proxima);
  };
  const [conclusaoPorFora, setConclusaoPorFora] = useState<
    Parameters<FichaDaDevolucao["concluir"]>[0] | null
  >(null);
  // Na troca, as peças que a loja entrega (saem do estoque ao concluir, 20261683000000).
  const [pecasEntregues, setPecasEntregues] = useState<
    readonly PecaEscolhidaNaTroca[]
  >([]);
  const [erro, setErro] = useState<string | null>(null);
  // Achado 1 (rodada 6c, revisão de risco, DINHEIRO): a confirmação precisa
  // estar amarrada ao `me_reverse_id` atual, não só a um `boolean` solto —
  // senão marcar a caixa para o vínculo A, liberar A, e a MESMA ficha ganhar
  // um vínculo B novo por baixo (ex.: "Gerar código de postagem" comprando
  // de novo com o checkout indeterminado, sem a tela remontar — `key` é
  // `id:status`, e o status não muda) reaparecia com a caixa JÁ marcada e o
  // botão JÁ habilitado para B, sem ninguém ter conferido "Meus envios" para
  // ELE. `confirmadoPara` guarda o id que foi conferido; `confirmado` só é
  // `true` quando esse id ainda é o vínculo preso na tela.
  const [confirmadoPara, setConfirmadoPara] = useState<string | null>(null);
  const confirmado = confirmadoPara === detalhe.me_reverse_id;
  // Achados 2 e 6 (caçada de 26/10/2026): o mesmo padrão da etiqueta de ida
  // (EtiquetaDoPedidoCard) — o 1º toque só ABRE a confirmação, a ação sai no
  // "Confirmar". Comprar o código com o saldo do Melhor Envio e marcar como
  // recebida não têm volta num toque só.
  const [confirmando, setConfirmando] = useState<
    "etiqueta" | "recebida" | "desfazer" | null
  >(null);
  const gerarCodigoRef = useRef<HTMLButtonElement>(null);
  const marcarRecebidaRef = useRef<HTMLButtonElement>(null);
  const desfazerRef = useRef<HTMLButtonElement>(null);
  const devolverFoco = useRef<"etiqueta" | "recebida" | "desfazer" | null>(
    null,
  );
  const [rodadaDoFoco, setRodadaDoFoco] = useState(0);
  const {
    registro: registroDeRascunhos,
    temRascunhoPendente: temRascunhoBufferizado,
    descarregarRascunhos,
  } = useRascunhosBufferizados({ propagarAoPai: true });
  const ocupado = ficha.emVoo !== null;

  function cancelarConfirmacao() {
    devolverFoco.current = confirmando;
    setConfirmando(null);
  }

  async function confirmarAcao(executar: () => Promise<boolean>) {
    const origem = confirmando;
    setConfirmando(null);
    try {
      if ((await executar()) !== false) return;
    } catch {
      // Uma rejeição também não deve deixar quem usa teclado sem foco.
    }
    devolverFoco.current = origem;
    setRodadaDoFoco((rodada) => rodada + 1);
  }

  useEffect(() => {
    if (ocupado || devolverFoco.current === null) return;
    const origem =
      devolverFoco.current === "etiqueta"
        ? gerarCodigoRef
        : devolverFoco.current === "desfazer"
          ? desfazerRef
          : marcarRecebidaRef;
    devolverFoco.current = null;
    const botao = origem.current;
    // Se a pessoa já seguiu para outro controle durante a espera, não a interrompa.
    if (
      confirmando === null &&
      botao &&
      botao.ownerDocument.activeElement === botao.ownerDocument.body
    ) {
      botao.focus();
    }
  }, [confirmando, ocupado, rodadaDoFoco]);

  const sujo =
    temRascunhoBufferizado ||
    mensagem.trim() !== "" ||
    coletaEm !== "" ||
    motivo.trim() !== "" ||
    codigo.trim() !== codigoPadrao ||
    observacao.trim() !== "" ||
    valorDigitado !== null ||
    pecasEntregues.length > 0 ||
    Array.from(inspecao.values()).some((i) => i.condicao !== null);

  useEffect(() => {
    onSujoMudou(sujo);
  }, [sujo, onSujoMudou]);
  useEffect(() => () => onSujoMudou(false), [onSujoMudou]);
  useEffect(() => {
    if (!onResolucaoMudou) return;
    onResolucaoMudou(
      detalhe.status === "recebida" && modo === "concluir" ? resolucao : null,
    );
  }, [detalhe.status, modo, resolucao, onResolucaoMudou]);
  useEffect(() => () => onResolucaoMudou?.(null), [onResolucaoMudou]);

  const aguardaConclusao = detalhe.status === "recebida";
  // Relê o saldo quando a ficha relê (objeto `detalhe` novo). Falha ou forma
  // inesperada não muda nada: o servidor continua sendo a guarda.
  useEffect(() => {
    if (!aguardaConclusao) return;
    let vale = true;
    void (async () => {
      try {
        const { data, error } = await chamarRpcDoR1(
          supabase,
          RPC_DO_REEMBOLSO_R1.saldo,
          { p_order_id: detalhe.order_id },
        );
        const lido = error ? null : lerReembolsosESaldo(data);
        if (vale && lido) setDisponivel(lido.disponivel);
      } catch {
        // Sem leitura: fica o valor padrão.
      }
    })();
    return () => {
      vale = false;
    };
  }, [aguardaConclusao, detalhe]);

  if (acoes.length === 0) return null;

  // O mesmo aviso no reembolso, no vale e na troca. No reembolso ele fala do
  // valor sugerido (e do frete de ida); no vale, só do valor sugerido (frete
  // de ida só volta com reembolso); na troca, da diferença de preço, que
  // compara a peça entregue só com o que voltou (o frete não entra nela).
  const avisoDosItensForaDoValor = (naTroca: boolean) =>
    (itensAusentes.length > 0 || itensDanificados.length > 0) && (
      <div
        data-testid="aviso-item-fora-do-valor"
        role="status"
        className="space-y-1 text-xs font-medium leading-snug text-amber-400"
      >
        {itensAusentes.length > 0 && (
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              {`Você marcou ${itensAusentes.map((item) => nomeComVariacao(item, rotulosDasVariacoes, "Produto")).join(", ")} como "Não veio": ${naTroca ? "a diferença da troca" : "o valor sugerido"} já desconta ${formatarReais(centavosAusentes / 100)} ${itensAusentes.length > 1 ? "desses itens" : "desse item"}.`}
              {resolucao === "reembolso" &&
                centavosFrete > 0 &&
                " Frete não incluído: nem todos os itens voltaram."}
            </span>
          </p>
        )}
        {itensDanificados.length > 0 && (
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              {naTroca
                ? `Você marcou ${itensDanificados.map((item) => nomeComVariacao(item, rotulosDasVariacoes, "Produto")).join(", ")} como "Danificada": a diferença da troca conta o valor cheio. Confira se deve trocar tudo.`
                : `Você marcou ${itensDanificados.map((item) => nomeComVariacao(item, rotulosDasVariacoes, "Produto")).join(", ")} como "Danificada": o valor sugerido continua cheio. Confira se deve devolver tudo.`}
            </span>
          </p>
        )}
      </div>
    );

  function escolherModo(novo: Modo) {
    setErro(null);
    setModo((atual) => (atual === novo ? null : novo));
  }

  async function aprovar() {
    // O campo é horário de BRASÍLIA, o mesmo que a cliente vê; nunca o fuso do
    // aparelho (num computador em UTC, 10:00 virava 07:00 para a cliente).
    // Vazio continua valendo: a lojista combina a coleta depois.
    const quando = coletaEm ? instanteDoCampoDoBanner(coletaEm) : null;
    if (coletaEm && quando === null) {
      setErro(
        "Não deu para ler o dia e hora da coleta. Escolha de novo no calendário.",
      );
      return;
    }
    // Coleta que já passou avisaria o cliente de um dia que ficou para trás.
    // 5 min de folga: o relógio do aparelho nunca é exato.
    if (quando !== null && Date.parse(quando) < Date.now() - 5 * 60_000) {
      setErro("Escolha um dia e hora da coleta que ainda não passaram.");
      return;
    }
    setErro(null);
    await ficha.aprovar({ mensagem, coletaEm: quando });
  }

  async function recusar() {
    if (!nomeTemConteudoVisivel(motivo)) {
      setErro("Explique ao cliente o motivo da recusa.");
      return;
    }
    await ficha.recusar(motivo);
  }

  async function reprovar() {
    if (!nomeTemConteudoVisivel(motivo)) {
      setErro("Explique ao cliente por que o produto não foi aceito.");
      return;
    }
    await ficha.reprovar(motivo);
  }

  function mudarCondicao(itemId: string, condicao: CondicaoItemDevolvido) {
    setErro(null);
    // Entrar ou sair do "Não veio" muda o que voltou: a peça escolhida antes
    // (quantidade sugerida, produto oferecido) ficou velha. A lojista escolhe
    // de novo; a tela não ajusta sozinha uma escolha que era dela.
    const eraAusente = inspecao.get(itemId)?.condicao === "ausente";
    if (eraAusente !== (condicao === "ausente") && pecasEntregues.length > 0) {
      setPecasEntregues([]);
      if (resolucao === "troca") {
        setErro(
          "Você mudou o que voltou: escolha de novo a peça que a cliente leva.",
        );
      }
    }
    setInspecao((antes) => {
      const proxima = new Map(antes);
      proxima.set(itemId, {
        condicao,
        reestocar: reestocarPorPadrao(condicao),
      });
      return proxima;
    });
  }

  function mudarReestoque(itemId: string, reestocar: boolean) {
    setInspecao((antes) => {
      const atual = antes.get(itemId);
      if (!atual) return antes;
      const proxima = new Map(antes);
      proxima.set(itemId, { ...atual, reestocar });
      return proxima;
    });
  }

  async function concluir() {
    descarregarRascunhos();
    const itens = detalhe.itens.map((item) => {
      const i = inspecao.get(item.id);
      return {
        item_id: item.id,
        condicao: i?.condicao ?? null,
        reestocar: !!i?.reestocar && i?.condicao !== "ausente",
      };
    });
    if (itens.some((i) => i.condicao === null)) {
      setErro("Informe a condição de cada item recebido.");
      return;
    }
    const valorAtual = valorDigitadoRef.current ?? valorPadrao;
    const valorNumero = Number(valorAtual);
    if (
      resolucao === "reembolso" &&
      (!Number.isFinite(valorNumero) || valorNumero <= 0)
    ) {
      setErro("Informe o valor do reembolso.");
      return;
    }
    // Tudo "Não veio": o servidor aceitaria a troca e a peça sairia do estoque
    // sem nada ter voltado. O botão já fica desligado; esta é a segunda trava.
    if (resolucao === "troca" && nenhumaPecaVoltou) {
      setErro(TROCA_SEM_PECA_QUE_VOLTOU);
      return;
    }
    // O servidor recusa a troca sem a peça entregue; aqui a lojista sabe antes.
    if (resolucao === "troca" && pecasEntregues.length === 0) {
      setErro("Escolha a peça que a cliente leva na troca.");
      return;
    }
    const conclusao = {
      resolucao,
      itens: itens.map((i) => ({
        item_id: i.item_id,
        condicao: i.condicao as CondicaoItemDevolvido,
        reestocar: i.reestocar,
      })),
      valorReembolso: resolucao === "reembolso" ? valorNumero : null,
      observacao: observacaoRef.current,
      // Todas as peças, na ordem escolhida (o servidor aceita até 20 e soma
      // as do mesmo produto e tamanho; a tela já não repete o par).
      ...(resolucao === "troca"
        ? {
            entregues: pecasEntregues.map((peca) => ({
              product_id: peca.product_id,
              variant_id: peca.variant_id,
              quantidade: peca.quantidade,
            })),
          }
        : {}),
    };
    if (resolucao === "reembolso") {
      const peloApp = pagoPeloApp(detalhe);
      if (detalhe.pedido && !peloApp) {
        setErro(null);
        setConclusaoPorFora(conclusao);
        return;
      }
      const texto = peloApp
        ? `Devolver ${formatarReais(valorNumero)} ao cliente pelo Mercado Pago? O dinheiro sai da sua conta do Mercado Pago e não dá para desfazer. Se o pagamento tiver mais de 180 dias, o Mercado Pago não devolve: o app só registra e você devolve em mãos ou por PIX.`
        : `Registrar o reembolso de ${formatarReais(valorNumero)}? Confira a forma de devolução do dinheiro antes de confirmar.`;
      if (!globalThis.confirm(texto)) return;
    }
    setErro(null);
    await ficha.concluir(conclusao);
  }

  async function liberarVinculoPreso() {
    // Achado 1 (rodada 6c): reseta a confirmação depois de QUALQUER
    // resultado — sucesso ou erro (recusa 22023, 42501, o que for). Uma
    // recusa não muda `me_reverse_id` (o vínculo continua o mesmo), então o
    // vínculo pelo id sozinho não bastaria aqui: sem este reset explícito, a
    // caixa continuaria marcada e o botão habilitado para tentar de novo sem
    // reconfirmar.
    try {
      await ficha.liberarVinculoReverso();
    } finally {
      setConfirmadoPara(null);
    }
  }

  const girando = (qual: FichaDaDevolucao["emVoo"]) =>
    ficha.emVoo === qual ? <Loader2 className="size-4 animate-spin" /> : null;

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <section
        data-testid="acoes-devolucao"
        className="space-y-4 rounded-2xl border border-admin-gold/20 bg-zinc-950/40 p-4 shadow-2xl backdrop-blur-2xl sm:p-6"
      >
        <h3 className="text-[11px] font-black uppercase tracking-[0.2em] text-admin-gold">
          Próximo passo
        </h3>

        {detalhe.status === "solicitada" && (
          <>
            <p className="text-xs leading-relaxed text-zinc-400">
              O cliente espera a sua resposta. Aprovar envia as instruções; a
              recusa precisa de motivo — ele fica registrado e o cliente vê.
            </p>
            <div data-devolucoes-opcoes="" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-devolucoes-opcao-principal=""
                aria-pressed={modo === "aprovar"}
                onClick={() => escolherModo("aprovar")}
                className={cn(
                  BOTAO_SECUNDARIO,
                  modo === "aprovar" &&
                    "border-solid border-foreground text-foreground",
                )}
              >
                <Check className="size-4" />
                Aprovar
              </button>
              <button
                type="button"
                aria-pressed={modo === "recusar"}
                onClick={() => escolherModo("recusar")}
                className={cn(
                  BOTAO_PERIGO,
                  modo === "recusar" && "border-red-400/60",
                )}
              >
                <X className="size-4" />
                Recusar
              </button>
            </div>

            {modo === "aprovar" && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="devolucao-mensagem" className={ROTULO}>
                    Instruções para o cliente (opcional)
                  </label>
                  <LocalBufferedTextarea
                    id="devolucao-mensagem"
                    value={mensagem}
                    onFlush={setMensagem}
                    maxLength={1000}
                    rows={3}
                    placeholder="Ex.: embale com a etiqueta e traga a nota fiscal."
                    className={CAMPO}
                  />
                </div>
                {detalhe.metodo_retorno === "coleta" && (
                  <div>
                    <label htmlFor="devolucao-coleta" className={ROTULO}>
                      Dia e hora da coleta (horário de Brasília)
                    </label>
                    <LocalBufferedInput
                      id="devolucao-coleta"
                      type="datetime-local"
                      value={coletaEm}
                      onFlush={setColetaEm}
                      className={cn(CAMPO, "h-11 py-0")}
                    />
                  </div>
                )}
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void aprovar()}
                  className={cn(BOTAO_PRINCIPAL, "w-full")}
                >
                  {girando("decidir")}
                  Confirmar aprovação
                </button>
              </div>
            )}

            {modo === "recusar" && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="devolucao-recusa" className={ROTULO}>
                    Motivo da recusa (o cliente vê)
                  </label>
                  <LocalBufferedTextarea
                    id="devolucao-recusa"
                    value={motivo}
                    onFlush={setMotivo}
                    maxLength={1000}
                    rows={3}
                    placeholder="Ex.: o produto foi personalizado sob encomenda."
                    className={CAMPO}
                  />
                </div>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void recusar()}
                  className={cn(BOTAO_PERIGO, "w-full")}
                >
                  {girando("decidir")}
                  Recusar devolução
                </button>
              </div>
            )}
          </>
        )}

        {(detalhe.status === "aprovada" ||
          detalhe.status === "em_transito") && (
          <div className="space-y-3">
            {acoes.includes("gerar_etiqueta") && (
              <div className="space-y-2 rounded-xl border border-admin-border bg-zinc-950/40 p-3">
                <p className="text-xs leading-relaxed text-zinc-400">
                  {detalhe.codigo_postagem
                    ? // Achado A2: código já existe, só falta a DC-e (R6) — a
                      // edge trata este caminho sem cobrar de novo.
                      "O código de postagem já saiu, mas a declaração de conteúdo (DC-e) não veio do Melhor Envio ainda. Busque de novo: não gera compra nova."
                    : "O pedido saiu por etiqueta do Melhor Envio: gere o código de postagem reversa. O cliente leva o pacote a uma agência dos Correios com ele."}
                </p>
                {confirmando === "etiqueta" ? (
                  <ConfirmacaoDaAcao
                    testId="confirmar-etiqueta-reversa"
                    aviso="A etiqueta é comprada com o saldo da SUA conta no Melhor Envio."
                    rotuloConfirmar="Confirmar e gerar"
                    ocupado={ocupado}
                    carregando={girando("etiqueta")}
                    onConfirmar={() =>
                      void confirmarAcao(ficha.gerarEtiquetaReversa)
                    }
                    onCancelar={cancelarConfirmacao}
                  />
                ) : (
                  <button
                    ref={detalhe.codigo_postagem ? undefined : gerarCodigoRef}
                    type="button"
                    disabled={ocupado}
                    onClick={() => {
                      // Só quem COMPRA pede confirmação: com o código já gravado
                      // o botão apenas busca a DC-e e "não gera compra nova".
                      if (detalhe.codigo_postagem) {
                        void ficha.gerarEtiquetaReversa();
                      } else {
                        setConfirmando("etiqueta");
                      }
                    }}
                    className={cn(BOTAO_PRINCIPAL, "w-full")}
                  >
                    {girando("etiqueta") ?? <Tag className="size-4" />}
                    {detalhe.codigo_postagem
                      ? "Buscar DC-e / conferir código"
                      : "Gerar código de postagem"}
                  </button>
                )}
                {/* A recusa fica aqui até a próxima tentativa: o toast some
                  enquanto a lojista confere o carrinho do Melhor Envio. */}
                {ficha.avisoDaEtiqueta && (
                  <div
                    role="alert"
                    data-testid="aviso-da-etiqueta-reversa"
                    className="space-y-1"
                  >
                    <p className="flex items-start gap-2 text-xs font-bold leading-relaxed text-red-300">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                      {ficha.avisoDaEtiqueta.titulo}
                    </p>
                    {ficha.avisoDaEtiqueta.detalhe && (
                      <p className="break-words pl-5 text-[11px] leading-relaxed text-zinc-400">
                        Detalhe do Melhor Envio: {ficha.avisoDaEtiqueta.detalhe}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {acoes.includes("marcar_em_transito") && (
              <div className="space-y-2">
                <label htmlFor="devolucao-rastreio" className={ROTULO}>
                  Código de rastreio (opcional)
                </label>
                <div className="flex gap-2">
                  <div className="min-w-0 flex-1">
                    <LocalBufferedInput
                      id="devolucao-rastreio"
                      value={codigo}
                      onFlush={(v) => {
                        // Sair do campo sem mexer devolve o padrão (não "trava"
                        // o vazio): o código gerado depois ainda preenche.
                        const digitado = v.toUpperCase();
                        setCodigoDigitado(
                          digitado === codigoPadrao ? null : digitado,
                        );
                      }}
                      maxLength={40}
                      autoComplete="off"
                      placeholder="AB123456789BR"
                      className={cn(CAMPO, "h-11 py-0 font-mono uppercase")}
                    />
                  </div>
                  <button
                    type="button"
                    disabled={ocupado}
                    onClick={() => void ficha.marcarEmTransito(codigo)}
                    className={cn(BOTAO_SECUNDARIO, "shrink-0")}
                  >
                    {girando("registrar") ?? <Truck className="size-4" />}
                    Marcar a caminho
                  </button>
                </div>
              </div>
            )}

            {acoes.includes("marcar_recebida") &&
              (confirmando === "recebida" ? (
                <ConfirmacaoDaAcao
                  testId="confirmar-recebida"
                  aviso="Confirma que o produto já chegou na loja? Depois disso a devolução vai para a conferência dos itens e não volta para “a caminho”."
                  rotuloConfirmar="Confirmar recebimento"
                  ocupado={ocupado}
                  carregando={girando("registrar")}
                  onConfirmar={() => void confirmarAcao(ficha.marcarRecebida)}
                  onCancelar={cancelarConfirmacao}
                />
              ) : (
                <button
                  ref={marcarRecebidaRef}
                  type="button"
                  disabled={ocupado}
                  onClick={() => setConfirmando("recebida")}
                  className={cn(BOTAO_PRINCIPAL, "w-full")}
                >
                  {girando("registrar") ?? <PackageCheck className="size-4" />}
                  Marcar como recebida
                </button>
              ))}
          </div>
        )}

        {podeLiberarVinculoReverso(detalhe) && (
          <div
            data-testid="liberar-vinculo-reverso"
            className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3"
          >
            <p className="text-xs leading-relaxed text-zinc-300">
              O vínculo desta devolução com o envio reverso no Melhor Envio (id{" "}
              <span className="font-mono text-amber-300">
                {detalhe.me_reverse_id}
              </span>
              ) está preso sem código de postagem — o cliente não consegue
              cancelar sozinho enquanto isso durar.
            </p>
            <p className="text-xs font-bold leading-relaxed text-amber-200">
              Antes de liberar: abra "Meus envios" na conta do Melhor Envio da
              loja e procure esse id.{" "}
              <span className="font-black">
                Se ele aparecer como PAGO, NÃO libere aqui
              </span>{" "}
              — cancele o envio direto no Melhor Envio. Soltar um vínculo que já
              foi pago pode abrir uma SEGUNDA compra na próxima vez que o código
              for gerado; a checagem em "Meus envios" é a única proteção (a RPC
              também recusa sozinha se o pagamento já tiver sido confirmado, mas
              nem sempre há esse marcador gravado).
            </p>
            <label className="flex min-h-11 items-start gap-2 text-[11px] font-bold text-zinc-300">
              <input
                type="checkbox"
                checked={confirmado}
                onChange={(e) =>
                  setConfirmadoPara(
                    e.target.checked ? detalhe.me_reverse_id : null,
                  )
                }
                className="mt-0.5 size-5 shrink-0 accent-foreground"
              />
              Conferi em Meus envios que este envio NÃO foi pago.
            </label>
            <button
              type="button"
              disabled={ocupado || !confirmado}
              onClick={() => void liberarVinculoPreso()}
              className={cn(BOTAO_SECUNDARIO, "w-full")}
            >
              {girando("liberar_vinculo") ?? <Unlock className="size-4" />}
              Liberar vínculo preso
            </button>
          </div>
        )}

        {detalhe.status === "recebida" && (
          <>
            <p className="text-xs leading-relaxed text-zinc-400">
              Confira cada item. O que voltou em condição de venda pode voltar
              ao estoque; a resolução fecha a devolução.
            </p>
            <div data-devolucoes-opcoes="" className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-devolucoes-opcao-principal=""
                aria-pressed={modo === "concluir"}
                onClick={() => escolherModo("concluir")}
                className={cn(
                  BOTAO_SECUNDARIO,
                  modo === "concluir" &&
                    "border-solid border-foreground text-foreground",
                )}
              >
                <Check className="size-4" />
                Concluir
              </button>
              <button
                type="button"
                aria-pressed={modo === "reprovar"}
                onClick={() => escolherModo("reprovar")}
                className={cn(
                  BOTAO_PERIGO,
                  modo === "reprovar" && "border-red-400/60",
                )}
              >
                <X className="size-4" />
                Reprovar
              </button>
            </div>

            {detalhe.origem === "loja" &&
              (confirmando === "desfazer" ? (
                <ConfirmacaoDaAcao
                  testId="confirmar-desfazer-registro"
                  aviso="Só para registro feito no pedido ou no item errado. O histórico fica guardado, estoque e dinheiro não mudam, e a cliente com conta recebe um aviso sem recusa. Se registrar de novo, o prazo é conferido pela data de hoje e pode já ter acabado."
                  rotuloConfirmar="Desfazer registro"
                  ocupado={ocupado}
                  carregando={girando("desfazer_registro")}
                  onConfirmar={() => void confirmarAcao(ficha.desfazerRegistro)}
                  onCancelar={cancelarConfirmacao}
                />
              ) : (
                <button
                  type="button"
                  ref={desfazerRef}
                  disabled={ocupado}
                  onClick={() => setConfirmando("desfazer")}
                  className={cn(BOTAO_SECUNDARIO, "w-full")}
                >
                  {girando("desfazer_registro") ?? (
                    <RotateCcw className="size-4" />
                  )}
                  Registrei errado
                </button>
              ))}

            {modo === "concluir" && (
              <div className="space-y-4" data-testid="form-concluir">
                {detalhe.itens.map((item) => {
                  const i = inspecao.get(item.id);
                  return (
                    <div
                      key={item.id}
                      className="space-y-2 rounded-xl border border-admin-border bg-zinc-950/40 p-3"
                    >
                      <p className="truncate text-xs font-bold text-white">
                        {item.quantidade}× {item.product_name || "Produto"}
                      </p>
                      {item.variant_id &&
                        rotulosDasVariacoes[
                          item.order_item_id || item.variant_id
                        ] && (
                          <p
                            data-testid="variacao-do-item-a-conferir"
                            className="break-words text-[11px] text-zinc-400"
                          >
                            {
                              rotulosDasVariacoes[
                                item.order_item_id || item.variant_id
                              ]
                            }
                          </p>
                        )}
                      <div
                        role="group"
                        aria-label={`Condição de ${nomeComVariacao(item, rotulosDasVariacoes, "item")}`}
                        className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
                      >
                        {CONDICOES.map((c) => (
                          <button
                            key={c}
                            type="button"
                            aria-pressed={i?.condicao === c}
                            onClick={() => mudarCondicao(item.id, c)}
                            className={cn(
                              "min-h-11 rounded-lg border px-2 text-[11px] font-bold transition-colors",
                              i?.condicao === c
                                ? "border-solid border-foreground bg-admin-hover text-foreground"
                                : "border-admin-border text-zinc-400 hover:text-white",
                            )}
                          >
                            {rotuloCondicao(c)}
                          </button>
                        ))}
                      </div>
                      <div className="flex min-h-11 items-center justify-between gap-3">
                        <label
                          htmlFor={`${idDoReestoque}-${item.id}`}
                          className="flex min-h-11 flex-1 cursor-pointer items-center text-[11px] text-zinc-400"
                        >
                          Voltar ao estoque
                          {item.reestocado_em
                            ? esperaTamanho?.(item)
                              ? ` (${TEXTO_ITEM_ESPERANDO_TAMANHO})`
                              : " (já voltou)"
                            : ""}
                        </label>
                        <Switch
                          id={`${idDoReestoque}-${item.id}`}
                          checked={!!i?.reestocar && i?.condicao !== "ausente"}
                          disabled={!i?.condicao || i.condicao === "ausente"}
                          aria-label={`Voltar ${nomeComVariacao(item, rotulosDasVariacoes, "item")} ao estoque`}
                          onCheckedChange={(v) => mudarReestoque(item.id, v)}
                          className={CHAVE_DO_PAINEL}
                        />
                      </div>
                    </div>
                  );
                })}

                <fieldset>
                  <legend className={ROTULO}>Resolução</legend>
                  <div className="grid grid-cols-3 gap-1.5">
                    {resolucoes.map((r) => (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={resolucao === r}
                        onClick={() => {
                          setErro(null);
                          setResolucao(r);
                        }}
                        className={cn(
                          "min-h-11 rounded-lg border px-2 text-[11px] font-bold transition-colors",
                          resolucao === r
                            ? "border-solid border-foreground bg-admin-hover text-foreground"
                            : "border-admin-border text-zinc-400 hover:text-white",
                        )}
                      >
                        {rotuloResolucao(r)}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-500">
                    Escolhido na abertura:{" "}
                    {rotuloResolucao(detalhe.resolucao_desejada)}
                  </p>
                  {resolucao === "vale" && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
                      Ao concluir, crie o vale (um cupom, por exemplo) e mande
                      ao cliente. O app não cria sozinho.
                    </p>
                  )}
                </fieldset>

                {resolucao === "troca" &&
                  (nenhumaPecaVoltou ? (
                    <p
                      id={idDaTrocaSemPeca}
                      data-testid="troca-sem-peca-que-voltou"
                      className="flex items-start gap-2 text-xs font-medium leading-snug text-amber-400"
                    >
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                      {TROCA_SEM_PECA_QUE_VOLTOU}
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      <RascunhosBufferizados.Provider value={null}>
                        <PecaEntregueNaTroca
                          itens={itensQueVoltaram}
                          valorDevolvido={
                            (centavosDosItens - centavosAusentes) / 100
                          }
                          escolhidas={pecasEntregues}
                          onEscolher={(pecas) => {
                            setErro(null);
                            setPecasEntregues(pecas);
                          }}
                          ocupado={ocupado}
                        />
                      </RascunhosBufferizados.Provider>
                      {avisoDosItensForaDoValor(true)}
                    </div>
                  ))}

                {/* Vale: sem campo (o app não emite o vale), mas com o número
                  para o cupom — desconta o "Não veio", nunca soma o frete de
                  ida (só volta com reembolso) e para no saldo do pedido. */}
                {resolucao === "vale" && (
                  <div className="space-y-1.5">
                    <p
                      data-testid="valor-sugerido-do-vale"
                      className="text-[11px] leading-relaxed text-zinc-500"
                    >
                      <span className="font-bold text-white">
                        Valor sugerido do vale:{" "}
                        <span className="tabular-nums">
                          {formatarReais(Number(valorPadrao))}
                        </span>
                      </span>
                      .
                      {limitadoAoSaldo &&
                        ` O valor sugerido é o que ainda pode ser devolvido deste pedido (${formatarReais(disponivel ?? 0)}).`}
                    </p>
                    {avisoDosItensForaDoValor(false)}
                  </div>
                )}

                {resolucao === "reembolso" && (
                  <div className="space-y-1.5">
                    <label htmlFor="devolucao-valor" className={ROTULO}>
                      Valor do reembolso
                    </label>
                    <LocalBufferedInput
                      id="devolucao-valor"
                      mask="currency"
                      inputMode="numeric"
                      value={valor}
                      onInput={() => {
                        editouValor.current = true;
                      }}
                      onFlush={atualizarValorDigitado}
                      normalizarAoSair={(texto) => {
                        if (editouValor.current) return texto;
                        // O saldo pode chegar enquanto o campo está em foco.
                        return formatarReais(Number(valorPadrao)).replace(
                          /^R\$\s*/,
                          "",
                        );
                      }}
                      className={cn(CAMPO, "h-11 py-0 tabular-nums")}
                    />
                    <p className="text-[11px] leading-relaxed text-zinc-500">
                      Itens {formatarReais(detalhe.valor_itens)}
                      {valorDigitado === null &&
                        freteIncluido > 0 &&
                        ` + frete de ida ${formatarReais(freteIncluido / 100)} (o pedido inteiro foi reembolsado)`}
                      .{" "}
                      {pagoPeloApp(detalhe)
                        ? "O dinheiro volta ao cliente pelo Mercado Pago (PIX ou cartão) se o pagamento tiver até 180 dias; depois disso você devolve em mãos ou por PIX e o app registra a saída."
                        : "Pedido pago fora do app: devolva o dinheiro à cliente antes de concluir. O app só registra a saída."}
                      {limitadoAoSaldo &&
                        ` O valor sugerido é o que ainda pode ser devolvido deste pedido (${formatarReais(disponivel ?? 0)}).`}
                    </p>
                    {avisoDosItensForaDoValor(false)}
                  </div>
                )}

                <div>
                  <label htmlFor="devolucao-observacao" className={ROTULO}>
                    Observação da inspeção (opcional)
                  </label>
                  <LocalBufferedTextarea
                    id="devolucao-observacao"
                    value={observacao}
                    onFlush={atualizarObservacao}
                    maxLength={1000}
                    rows={2}
                    className={CAMPO}
                  />
                </div>

                <p className="text-xs leading-relaxed text-zinc-400">
                  As peças marcadas em &quot;Voltar ao estoque&quot; voltam
                  sozinhas ao concluir: não some essas na mão. Na troca, a peça
                  entregue também sai sozinha: não lance como venda no balcão.
                </p>

                <button
                  type="button"
                  disabled={
                    ocupado || (resolucao === "troca" && nenhumaPecaVoltou)
                  }
                  aria-describedby={
                    resolucao === "troca" && nenhumaPecaVoltou
                      ? idDaTrocaSemPeca
                      : undefined
                  }
                  onClick={() => void concluir()}
                  className={cn(BOTAO_PRINCIPAL, "w-full")}
                >
                  {girando("concluir")}
                  Concluir devolução
                </button>
              </div>
            )}

            {modo === "reprovar" && (
              <div className="space-y-3">
                <div>
                  <label htmlFor="devolucao-reprovar" className={ROTULO}>
                    Por que o produto não foi aceito (o cliente com conta vê no
                    app)
                  </label>
                  <LocalBufferedTextarea
                    id="devolucao-reprovar"
                    value={motivo}
                    onFlush={setMotivo}
                    maxLength={1000}
                    rows={3}
                    placeholder="Ex.: o produto voltou com sinais de uso e sem etiqueta."
                    className={CAMPO}
                  />
                </div>
                <button
                  type="button"
                  disabled={ocupado}
                  onClick={() => void reprovar()}
                  className={cn(BOTAO_PERIGO, "w-full")}
                >
                  {girando("reprovar")}
                  Reprovar na inspeção
                </button>
              </div>
            )}
          </>
        )}

        <FolhaDaOrigemDoReembolso
          aberta={
            conclusaoPorFora !== null &&
            conclusaoPorFora.valorReembolso !== null
          }
          valor={conclusaoPorFora?.valorReembolso ?? 0}
          pedidoId={detalhe.order_id}
          cliente={detalhe.pedido?.customer_name}
          lerHistoricoDoCaixa={lerHistoricoDoCaixa}
          onFechar={() => setConclusaoPorFora(null)}
          // Fecha a folha ANTES de gravar: concluir muda a situação da devolução,
          // que recria este painel (a `key` na ficha), e uma folha desmontada
          // aberta deixa a entrada dela sobrando no histórico do celular.
          onEscolher={(origemSaida) => {
            const dados = conclusaoPorFora;
            setConclusaoPorFora(null);
            return dados
              ? ficha.concluir({ ...dados, origemSaida })
              : Promise.resolve();
          }}
        />

        {erro && (
          <p
            role="alert"
            className="flex items-start gap-2 text-xs font-bold text-red-300"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            {erro}
          </p>
        )}
      </section>
    </RascunhosBufferizados.Provider>
  );
}
