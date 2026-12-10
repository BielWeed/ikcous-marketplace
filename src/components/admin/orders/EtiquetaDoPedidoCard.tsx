import { Skeleton } from "@/components/ui/skeleton";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import {
  cpfValido,
  formatarCpfEnquantoDigita,
  mascararCpf,
  somenteDigitos,
} from "@/lib/cpf-do-destinatario";
import {
  type ElegibilidadeDaEtiqueta,
  IDS_QUE_EXIGEM_AGENCIA_DE_COLETA,
  type PedidoParaEtiqueta,
  deveAvisarCancelamentoComEtiquetaPaga,
  elegibilidadeDaEtiqueta,
  freteEfetivoDoPedido,
  motivoDoStatusSemEtiqueta,
  situacaoDaCompraPeloHistorico,
  statusDaEtiquetaCancelada,
  statusDaEtiquetaConfirmaCompra,
} from "@/lib/elegibilidade-da-etiqueta";
import {
  codigoDeRastreioTemLetraOuDigito,
  normalizarCodigoDeRastreio,
} from "@/lib/link-de-rastreio";
import { mensagemAmigavelErroEdgeFunction } from "@/lib/mensagens-erro";
import {
  MENSAGEM_COMPRA_DA_ETIQUETA_SEM_RESPOSTA,
  PRAZO_DA_COMPRA_DA_ETIQUETA_MS,
  PRAZO_DA_CONSULTA_DO_RASTREIO_MS,
  PRAZO_DE_LER_O_CORPO_DO_ERRO_MS,
  aguardarComPrazo,
  ehConexaoCaiuSemResposta,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { supabase } from "@/lib/supabase";
import { formatCurrency } from "@/lib/utils";
import { haptic } from "@/utils/haptic";
import {
  AlertCircle,
  Barcode,
  CheckCircle2,
  ExternalLink,
  PackageCheck,
  RefreshCw,
} from "lucide-react";
import { memo, useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * Card "Etiqueta de envio" da FICHA DO PEDIDO — migração de Admin > Frete
 * (onde morava o antigo `EtiquetasEnvioCard`, com busca global de pedido)
 * para dentro de `OrderDetail.tsx`: aqui o pedido já está escolhido (é o da
 * ficha aberta), então não existe busca nem `<select>` — só o pedido
 * corrente.
 *
 * A régua de "pode gerar etiqueta pelo app?" mora em
 * `src/lib/elegibilidade-da-etiqueta.ts` (função pura, testada à parte).
 * Este componente só busca o pedido, decide a fase da UI e fala com a edge
 * `melhor-envio-etiqueta` (admin-only) — que é quem grava
 * `shipping_label_id`/`shipping_label_url`/`tracking_code` no pedido de
 * verdade; este card NUNCA escreve direto na tabela.
 *
 * CONFIRMAÇÃO EXPLÍCITA OBRIGATÓRIA: a etiqueta usa o SALDO da conta do
 * lojista no Melhor Envio. O primeiro clique em "Gerar etiqueta" só ABRE a
 * confirmação; a geração só sai no clique em "Confirmar e gerar".
 */

type CargaFase = "carregando" | "erro" | "vazio" | "ok";
type CompraFase = "ocioso" | "consultando" | "confirmar" | "gerando";
type ServicosFase =
  | "ocioso"
  | "carregando"
  | "ok"
  | "sem_chave"
  | "vazio"
  | "erro";

interface ServicoMelhorEnvioOpcao {
  codigo: string;
  transportadora: string;
  servico: string;
}

const CODIGO_SERVICO_ME_VALIDO = /^\d+$/;

function rotuloDoServicoME(s: ServicoMelhorEnvioOpcao): string {
  return s.transportadora ? `${s.transportadora} — ${s.servico}` : s.servico;
}

function filtrarServicosParaEtiqueta(
  brutos: unknown,
): ServicoMelhorEnvioOpcao[] {
  if (!Array.isArray(brutos)) return [];
  const vistos = new Set<string>();
  const saida: ServicoMelhorEnvioOpcao[] = [];
  for (const item of brutos) {
    if (!item || typeof item !== "object") continue;
    const { codigo, transportadora, servico } = item as Record<string, unknown>;
    const id = typeof codigo === "string" ? codigo.trim() : "";
    const nome = typeof servico === "string" ? servico.trim() : "";
    const empresa =
      typeof transportadora === "string" ? transportadora.trim() : "";
    if (
      !CODIGO_SERVICO_ME_VALIDO.test(id) ||
      IDS_QUE_EXIGEM_AGENCIA_DE_COLETA.has(id) ||
      !nome ||
      vistos.has(id)
    ) {
      continue;
    }
    vistos.add(id);
    saida.push({ codigo: id, transportadora: empresa, servico: nome });
  }
  return saida;
}

const MENSAGEM_COMPRA_DA_ETIQUETA_NAO_CONFIRMADA =
  "Não foi possível confirmar a compra da etiqueta. Confira o pedido antes de tentar de novo.";

// PRAZOS DAS OUTRAS ESPERAS DO CARTÃO (27/11/2026): rede "pendurada" conecta e
// não responde. "Salvar CPF" ficava em "Salvando…" para sempre (e a trava por
// pedido deixava o clique mudo ao voltar para a ficha); a leitura do pedido
// deixava o esqueleto cinza sem "Tentar de novo". Os mesmos prazos que o cartão
// já pratica: a edge que grava, o da compra (30 s); ler, o do rastreio (15 s,
// por consulta). Só encerram a ESPERA DA TELA: o CPF pode ter sido gravado.
const PRAZO_DE_SALVAR_O_CPF_MS = PRAZO_DA_COMPRA_DA_ETIQUETA_MS;
const PRAZO_DA_LEITURA_DO_PEDIDO_MS = PRAZO_DA_CONSULTA_DO_RASTREIO_MS;
// Estourou o "Salvar CPF" e a releitura disse o que achou (repetir é seguro: a
// edge grava o mesmo CPF de novo).
const MENSAGEM_CPF_AINDA_NAO_APARECE =
  "Sem resposta da rede e o CPF ainda não aparece no pedido. Toque em Salvar CPF para tentar de novo.";
const MENSAGEM_CPF_SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se o CPF foi salvo. Confira o pedido ou toque em Salvar CPF de novo.";

interface MensagemResultado {
  // `sem_resposta`: não houve resposta conclusiva. A etiqueta pode ter sido
  // comprada (ver handleGerarEtiqueta).
  tipo: "sucesso" | "already" | "erro" | "sem_resposta";
  texto: string;
}

interface EtiquetaDoPedidoCardProps {
  orderId: string;
  active?: boolean;
  isOffline: boolean;
  /**
   * Leva o `orderId` da resposta JUNTO com o código — 2ª rodada da revisão
   * Opus sobre aadbf4c: com `key={order.id}` no card (OrderDetail.tsx), a
   * instância de A é DESMONTADA ao trocar para B, e uma resposta atrasada de
   * A ainda chama este callback (a função em si sobrevive na closure do
   * `fetch` em voo, mesmo com o componente que a criou já desmontado). Quem
   * CONSOME o callback (OrderDetail, que não desmonta ao trocar de pedido)
   * tem que validar o `orderId` recebido contra o pedido que está mostrando
   * AGORA — o card não pode garantir isso sozinho depois de desmontado.
   */
  onTrackingAtualizado?: (orderId: string, codigo: string) => void;
  /**
   * O código de rastreio que a LINHA da ficha (OrderDetail) mostra agora.
   * `onTrackingAtualizado` só leva o código do cartão para a ficha; sem esta
   * via de volta, quem corrige o código na linha seguia vendo o antigo aqui.
   * Só uma MUDANÇA dele é aplicada (a leitura do pedido ao abrir continua
   * sendo a verdade do primeiro desenho).
   */
  trackingCodeDaFicha?: string;
  /**
   * Status e pagamento do pedido que a FICHA mostra agora. O cartão lê o
   * pedido uma vez por `orderId`; sem isto, cancelar ou concluir o pedido na
   * própria ficha deixava o cartão oferecendo "Gerar etiqueta". Só uma
   * MUDANÇA deles refaz a leitura (em silêncio, sem remontar: o CPF digitado,
   * a confirmação aberta e a compra em voo ficam como estão). Ausentes (quem
   * monta o cartão sem a ficha): nunca relê por conta própria.
   */
  status?: string | null;
  paymentStatus?: string | null;
  /**
   * Vínculo da etiqueta que a FICHA mostra agora (`Order.shippingLabelId`/
   * `shippingLabelUrl`, vindos da lista ao vivo). A edge grava o id e depois a
   * url sem mexer em status nem pagamento: com a ficha do mesmo pedido aberta
   * em dois aparelhos, o que não gerou seguia oferecendo "Gerar etiqueta".
   * Uma MUDANÇA deles relê o pedido em silêncio, como a de status/pagamento.
   * `undefined` e `null` valem "sem etiqueta"; ausentes: nunca relê.
   */
  shippingLabelIdDaFicha?: string | null;
  shippingLabelUrlDaFicha?: string | null;
}

/**
 * `silencioso`: releitura por mudança de status na ficha -- o cartão não pisca
 * em "carregando" nem troca o que está na tela por um erro; só aplica o pedido
 * novo. Sem a opção (ou com o evento do clique em "Tentar de novo") é a
 * leitura de sempre.
 */
interface OpcoesDeLeitura {
  silencioso?: boolean;
}

/**
 * A edge recusa pedido cancelado/entregue/devolvido com o status CRU em
 * inglês (`erroDePedidoParaEtiqueta`: Pedido com status "cancelled" não gera
 * etiqueta de envio.). Devolve o texto em português da elegibilidade, ou
 * `null` se a mensagem for outra (aí vale a frase do servidor).
 */
function traducaoDaRecusaPorStatus(mensagem: string): string | null {
  const casou =
    /^Pedido com status "([^"]*)" não (?:gera etiqueta de envio|recebe alteração de CPF)\./.exec(
      mensagem,
    );
  if (!casou) return null;
  const motivo = motivoDoStatusSemEtiqueta(casou[1]);
  // A recusa após montar o carrinho também pode trazer uma orientação.
  return motivo ? motivo + mensagem.slice(casou[0].length) : null;
}

// ── Travas de reentrada em escopo de MÓDULO (não de instância/useRef) ──────
// Precisam sobreviver ao desmonte/remonte do card via `key={order.id}`
// (OrderDetail.tsx): sem isso, o caso A→B→A com a compra de A ainda em voo
// ganha uma instância NOVA (Set vazio) ao voltar para A, e um segundo
// "Confirmar e gerar" para A passaria despercebido — comprando a etiqueta
// DUAS vezes. Isolado por `orderId` (não um `boolean` único): o voo de A
// nunca trava o primeiro clique genuíno em B, nem a conclusão de A libera um
// voo de B que ainda está rodando. Cada `add` no clique é desfeito no
// `finally` da PRÓPRIA invocação — nunca fica preso em erro/exceção.
const geracaoDaEtiquetaEmVoo = new Set<string>();
const cpfEmVoo = new Set<string>();
const rastreioEmVoo = new Set<string>();

/**
 * SÓ PARA TESTE: o módulo é importado uma vez e as travas acima persistem
 * entre `it()` do mesmo arquivo (o dynamic import do componente é cacheado).
 * Chamar no `afterEach`/`beforeEach` da suíte — nunca em código de produção.
 */
export function _resetTravasDeReentranciaParaTeste(): void {
  geracaoDaEtiquetaEmVoo.clear();
  cpfEmVoo.clear();
  rastreioEmVoo.clear();
}

interface PrecoDaEtiqueta {
  precoEtiqueta: number;
  fretePago: number;
}

function lerPrecoDaEtiqueta(corpo: object): PrecoDaEtiqueta | undefined {
  const { code, precoEtiqueta, fretePago } = corpo as Record<string, unknown>;
  if (
    code === "preco_acima_do_frete" &&
    typeof precoEtiqueta === "number" &&
    Number.isSafeInteger(precoEtiqueta) &&
    precoEtiqueta >= 0 &&
    typeof fretePago === "number" &&
    Number.isSafeInteger(fretePago) &&
    fretePago >= 0
  ) {
    return { precoEtiqueta, fretePago };
  }
}

/**
 * Contrato do supabase-js v2 (mesmo padrão do card que este substitui): erro
 * fora de 2xx chega com `data: null` e o corpo de verdade em
 * `error.context` (um Response). `resgate: true` = a etiqueta já
 * existe/está paga ou o estado é indeterminado — a tela NUNCA reapresenta o
 * botão de compra nesses casos, só refaz a leitura do pedido.
 */
async function mensagemDeErroInvocacao(
  err: unknown,
  opcoes: { mensagemGenerica: string },
): Promise<{
  mensagem: string;
  resgate: boolean;
  precisaCpf: boolean;
  precisaEscolherServico: boolean;
  precoDaEtiqueta?: PrecoDaEtiqueta;
}> {
  try {
    const corpo = await (
      err as { context?: { json?: () => unknown } }
    )?.context?.json?.();
    if (
      corpo &&
      typeof corpo === "object" &&
      "error" in corpo &&
      (corpo as { error: unknown }).error
    ) {
      return {
        mensagem: String((corpo as { error: unknown }).error),
        resgate: (corpo as { resgate?: unknown }).resgate === true,
        // A edge respondeu 400 com `precisa_cpf: true` (tela desatualizada —
        // o pedido perdeu o CPF entre a leitura e o clique, ou é uma aba
        // velha): recarregar o pedido cai sozinho no estado `precisa_cpf`.
        precisaCpf: (corpo as { precisa_cpf?: unknown }).precisa_cpf === true,
        precisaEscolherServico:
          (corpo as { precisa_escolher_servico?: unknown })
            .precisa_escolher_servico === true,
        precoDaEtiqueta: lerPrecoDaEtiqueta(corpo),
      };
    }
  } catch {
    // Corpo ilegível: segue para a mensagem genérica.
  }
  return {
    mensagem: mensagemAmigavelErroEdgeFunction(err as Error, opcoes),
    resgate: false,
    precisaCpf: false,
    precisaEscolherServico: false,
  };
}

export const EtiquetaDoPedidoCard = memo(function EtiquetaDoPedidoCard({
  orderId,
  active = true,
  isOffline,
  onTrackingAtualizado,
  trackingCodeDaFicha,
  status,
  paymentStatus,
  shippingLabelIdDaFicha,
  shippingLabelUrlDaFicha,
}: Readonly<EtiquetaDoPedidoCardProps>) {
  const [cargaFase, setCargaFase] = useState<CargaFase>("carregando");
  const [pedido, setPedido] = useState<PedidoParaEtiqueta | null>(null);
  const [compraFase, setCompraFase] = useState<CompraFase>("ocioso");
  const [precoPendente, setPrecoPendente] = useState<PrecoDaEtiqueta>();
  const [mensagemResultado, setMensagemResultado] =
    useState<MensagemResultado | null>(null);
  const [consultandoRastreio, setConsultandoRastreio] = useState(false);
  // Campo de CPF do destinatário (estado "precisa_cpf") — texto DIGITADO
  // (com máscara), erro persistente da validação/salvamento, e trava de
  // clique duplo separada da de "Confirmar e gerar".
  const [cpfInput, setCpfInput] = useState("");
  const [cpfErro, setCpfErro] = useState<{
    mensagem: string;
    origem: "validacao" | "servidor";
  } | null>(null);
  const cpfErroId = useId();
  const [cpfSalvando, setCpfSalvando] = useState(false);
  // Seletor de serviço do Melhor Envio para pedido com `free-shipping-promo`
  // (estado `escolher_servico`): carregado sob demanda via `calculate-shipping`
  // só quando o pedido cai nesse estado — pedidos comuns nunca disparam isto.
  const [servicosFase, setServicosFase] = useState<ServicosFase>("ocioso");
  const [servicosDisponiveis, setServicosDisponiveis] = useState<
    ServicoMelhorEnvioOpcao[]
  >([]);
  const [servicosDaLoja, setServicosDaLoja] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [servicosErro, setServicosErro] = useState<string | null>(null);
  const [servicoEscolhidoId, setServicoEscolhidoId] = useState("");
  const selectServicoId = useId();
  const geracaoServicosRef = useRef(0);

  // Teclado e leitor de tela: o botão "Gerar etiqueta" SAI da tela quando a
  // confirmação abre (e a confirmação sai quando se cancela), então o foco
  // precisava ser mandado de propósito -- sem isso ele caía no corpo da
  // página e o aviso de custo não era lido. Só um CLIQUE da pessoa move o
  // foco (o ref abaixo guarda para onde): carregar o card, reler o pedido ou
  // a compra terminar nunca tiram o foco de onde ela estava. O foco vai para
  // "Cancelar" (o lado seguro), NUNCA para "Confirmar e gerar" (gasta saldo).
  const focoPendenteRef = useRef<"cancelar" | "gerar" | null>(null);
  const cancelarBtnRef = useRef<HTMLButtonElement>(null);
  const gerarBtnRef = useRef<HTMLButtonElement>(null);
  const tituloDaConfirmacaoId = useId();
  const detalhesDaConfirmacaoId = useId();

  // Guarda de geração (mesmo padrão do card antigo, src/hooks/useOnlineStatus.ts):
  // descarta a resposta de uma consulta em voo se o `orderId` mudou antes
  // dela resolver — sem isso, uma resposta lenta do pedido ANTERIOR podia
  // sobrescrever o pedido NOVO já na tela. Isto protege só o `fetchPedido`.
  const geracaoRef = useRef(0);

  // Espelho SEMPRE atual do `orderId` — mas escrito num `useEffect` COM
  // CLEANUP, não no corpo do render. 2ª rodada da revisão Opus sobre
  // aadbf4c: com `key={order.id}` (OrderDetail.tsx), trocar de A para B
  // DESMONTA a instância de A — ela nunca mais renderiza, então uma escrita
  // no corpo do render (`orderIdAtualRef.current = orderId`) NUNCA rodaria
  // de novo para marcá-la como obsoleta, e `orderIdAtualRef.current` desta
  // instância ficaria PARADO em "A" para sempre. A resposta atrasada de A
  // bateria `orderIdAtualRef.current !== orderIdDoClique` como FALSO (A ===
  // A) e passaria pela guarda — exatamente o vazamento que o comentário
  // anterior (errado) dizia que não acontecia. O cleanup do efeito É o único
  // gancho que roda no desmonte: zera para `null`, e `null !== "A"` volta a
  // ser verdadeiro. Compatível com StrictMode (que desmonta/remonta uma vez
  // a mais em dev): o efeito reescreve o valor certo ao remontar.
  const orderIdAtualRef = useRef<string | null>(orderId);
  useEffect(() => {
    orderIdAtualRef.current = orderId;
    return () => {
      orderIdAtualRef.current = null;
    };
  }, [orderId]);

  // Devolve a linha que a tela aplicou, ou `null` quando não aplicou nada
  // (falhou, estourou o prazo, pedido sumiu, ou outra leitura passou na frente).
  const fetchPedido = useCallback(
    async (opcoes?: OpcoesDeLeitura): Promise<PedidoParaEtiqueta | null> => {
      const silencioso = opcoes?.silencioso === true;
      const minhaGeracao = ++geracaoRef.current;
      if (!silencioso) setCargaFase("carregando");
      // Falha da releitura silenciosa: mantém a tela, a não ser que ainda não
      // houvesse nada para mostrar (a 1ª leitura foi atropelada por esta).
      const falhou = () =>
        silencioso
          ? setCargaFase((atual) => (atual === "carregando" ? "erro" : atual))
          : setCargaFase("erro");
      try {
        // Prazo: estourou = a falha comum da leitura (o `catch`), com
        // "Tentar de novo"; a resposta tardia é descartada. Não grava nada.
        const { data, error } = await aguardarComPrazo(
          Promise.resolve(
            supabase
              .from("marketplace_orders")
              .select(
                "id, status, payment_status, shipping, shipping_cost, tracking_code, shipping_label_id, shipping_label_url, notes, customer_data->>shipping_option_id, customer_data->>cpf",
              )
              .eq("id", orderId)
              .maybeSingle(),
          ),
          PRAZO_DA_LEITURA_DO_PEDIDO_MS,
          () => erroDeConsultaSemResposta(),
        );
        if (geracaoRef.current !== minhaGeracao) return null;
        if (error) {
          console.error("[EtiquetaDoPedido] Erro ao carregar o pedido:", error);
          falhou();
          return null;
        }
        if (!data) {
          setCargaFase("vazio");
          return null;
        }
        const linha = data as unknown as PedidoParaEtiqueta;
        // A leitura é separada: falha no histórico não tira a URL de quem já
        // pode imprimir, nem transforma um id reservado em compra confirmada.
        let situacaoDaCompra: PedidoParaEtiqueta["situacao_da_compra"];
        if (linha.shipping_label_id) {
          try {
            // Estourou = a mesma falha de leitura do histórico (abaixo).
            const { data: eventos, error: eventosError } =
              await aguardarComPrazo(
                Promise.resolve(
                  supabase
                    .from("order_shipping_events")
                    .select(
                      "event_type, payload, error_message, created_at, tracking_code",
                    )
                    .eq("order_id", orderId),
                ),
                PRAZO_DA_LEITURA_DO_PEDIDO_MS,
                () => erroDeConsultaSemResposta(),
              );
            if (geracaoRef.current !== minhaGeracao) return null;
            if (eventosError) {
              console.error(
                "[EtiquetaDoPedido] Erro ao ler o histórico de envio:",
                eventosError,
              );
            } else {
              situacaoDaCompra = situacaoDaCompraPeloHistorico(
                eventos,
                linha.shipping_label_id,
              );
            }
          } catch (errEventos) {
            if (geracaoRef.current !== minhaGeracao) return null;
            console.error(
              "[EtiquetaDoPedido] Exceção ao ler o histórico de envio:",
              errEventos,
            );
          }
        }
        setPedido((anterior) => ({
          ...linha,
          situacao_da_compra:
            anterior &&
            anterior.shipping_label_id === linha.shipping_label_id &&
            (anterior.situacao_da_compra === "cancelada" ||
              (anterior.situacao_da_compra === "confirmada" &&
                situacaoDaCompra !== "cancelada"))
              ? anterior.situacao_da_compra
              : situacaoDaCompra,
        }));
        setCargaFase("ok");
        return linha;
      } catch (err) {
        if (geracaoRef.current !== minhaGeracao) return null;
        console.error("[EtiquetaDoPedido] Exceção ao carregar o pedido:", err);
        falhou();
        return null;
      }
    },
    [orderId],
  );

  // Troca de pedido: zera a fase de compra e a mensagem persistente ANTES de
  // buscar — o pedido antigo não pode continuar na tela com o rótulo do
  // pedido novo por um instante.
  useEffect(() => {
    focoPendenteRef.current = null;
    geracaoServicosRef.current += 1;
    setCompraFase("ocioso");
    setPrecoPendente(undefined);
    setMensagemResultado(null);
    setPedido(null);
    setCpfInput("");
    setCpfErro(null);
    setCpfSalvando(false);
    setConsultandoRastreio(false);
    setServicosFase("ocioso");
    setServicosDisponiveis([]);
    setServicosDaLoja(new Set());
    setServicosErro(null);
    setServicoEscolhidoId("");
    fetchPedido();
  }, [fetchPedido]);

  // Cancelar/concluir o pedido na ficha (ou o pagamento mudar), ou a etiqueta
  // sair em OUTRO aparelho (id/url novos na lista ao vivo): relê, para o cartão
  // parar de oferecer a etiqueta que a edge vai recusar -- ou o botão de
  // compra de uma etiqueta que já existe. A 1ª leitura (e a troca de pedido)
  // já é feita pelo efeito acima -- aqui só entra uma MUDANÇA do MESMO pedido.
  //
  // COMPRA DESTE APARELHO EM VOO: a edge grava o id na reivindicação (antes de
  // pagar) e a url só no fim, então o id chega pela lista ao vivo no meio da
  // compra. Reler aí derrubava o quadro "Gerando…" e a leitura antiga
  // podia terminar depois do resultado da compra
  // e apagar a url/o rastreio. Durante o voo o id/url NÃO avançam no
  // "último visto": quando a compra termina (`emVoo` muda, o efeito reavalia) a
  // diferença ainda está lá e a releitura sai uma vez, sem perder a mudança.
  // Status/pagamento seguem relendo em voo (a resposta da compra não se perde).
  const etiquetaId = shippingLabelIdDaFicha ?? null;
  const etiquetaUrl = shippingLabelUrlDaFicha ?? null;
  const emVoo = compraFase === "gerando";
  const ultimaLeituraDaFichaRef = useRef({
    orderId,
    status,
    paymentStatus,
    etiquetaId,
    etiquetaUrl,
  });
  useEffect(() => {
    const anterior = ultimaLeituraDaFichaRef.current;
    const mesmoPedido = anterior.orderId === orderId;
    ultimaLeituraDaFichaRef.current = {
      orderId,
      status,
      paymentStatus,
      etiquetaId: emVoo && mesmoPedido ? anterior.etiquetaId : etiquetaId,
      etiquetaUrl: emVoo && mesmoPedido ? anterior.etiquetaUrl : etiquetaUrl,
    };
    if (!mesmoPedido) return;
    const mudouStatus =
      anterior.status !== status || anterior.paymentStatus !== paymentStatus;
    const mudouEtiqueta =
      anterior.etiquetaId !== etiquetaId ||
      anterior.etiquetaUrl !== etiquetaUrl;
    if (!mudouStatus && !(mudouEtiqueta && !emVoo)) return;
    void fetchPedido({ silencioso: true });
  }, [
    orderId,
    status,
    paymentStatus,
    etiquetaId,
    etiquetaUrl,
    emVoo,
    fetchPedido,
  ]);

  // O código salvo/apagado na linha da ficha chega aqui. Pedido ainda não lido
  // (`null`): nada a aplicar, a leitura que vem já traz o código gravado.
  useEffect(() => {
    if (trackingCodeDaFicha === undefined) return;
    setPedido((prev) =>
      prev && (prev.tracking_code ?? "") !== trackingCodeDaFicha
        ? { ...prev, tracking_code: trackingCodeDaFicha || null }
        : prev,
    );
  }, [trackingCodeDaFicha]);

  const elegibilidade: ElegibilidadeDaEtiqueta | null = pedido
    ? elegibilidadeDaEtiqueta(pedido)
    : null;
  const precisaEscolherServico = elegibilidade?.estado === "escolher_servico";
  const podeGerar =
    elegibilidade?.estado === "disponivel" || precisaEscolherServico;
  const etiquetaCancelada = pedido?.situacao_da_compra === "cancelada";
  // A ficha pode saber do cancelamento antes da releitura do cartão.
  const pedidoCancelado =
    status === "cancelled" || pedido?.status === "cancelled";

  const carregarServicosMelhorEnvio = useCallback(async () => {
    const orderIdDaCarga = orderId;
    if (isOffline) return;
    const minhaGeracao = ++geracaoServicosRef.current;
    setServicosFase("carregando");
    setServicosErro(null);
    setServicoEscolhidoId("");
    try {
      const { data: cfgData, error: cfgError } = await aguardarComPrazo(
        supabase.functions.invoke("calculate-shipping", {
          body: { action: "ler_configuracao_frete" },
        }),
        PRAZO_DA_CONSULTA_DO_RASTREIO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (
        geracaoServicosRef.current !== minhaGeracao ||
        orderIdAtualRef.current !== orderIdDaCarga
      ) {
        return;
      }
      if (cfgError || !cfgData?.success) {
        const msg = cfgError
          ? mensagemAmigavelErroEdgeFunction(cfgError as Error, {
              mensagemGenerica:
                "Não foi possível verificar a configuração do Melhor Envio. Tente de novo.",
              mensagemSessaoOuPermissao: true,
            })
          : typeof cfgData?.error === "string" && cfgData.error
            ? cfgData.error
            : "Não foi possível verificar a configuração do Melhor Envio. Tente de novo.";
        setServicosErro(msg);
        setServicosFase("erro");
        return;
      }
      const meConfig = cfgData.provedores?.melhor_envio as
        | { tem_chave?: unknown; servicos?: unknown }
        | undefined;
      if (meConfig?.tem_chave !== true) {
        setServicosDisponiveis([]);
        setServicosDaLoja(new Set());
        setServicosFase("sem_chave");
        return;
      }
      const salvosDaLoja = new Set<string>(
        Array.isArray(meConfig.servicos)
          ? meConfig.servicos
              .map((c: unknown) => (typeof c === "string" ? c.trim() : ""))
              .filter((c) => CODIGO_SERVICO_ME_VALIDO.test(c))
          : [],
      );

      const { data: listaData, error: listaError } = await aguardarComPrazo(
        supabase.functions.invoke("calculate-shipping", {
          body: { action: "list_services", provider: "melhor_envio" },
        }),
        PRAZO_DA_CONSULTA_DO_RASTREIO_MS,
        () => erroDeConsultaSemResposta(),
      );
      if (
        geracaoServicosRef.current !== minhaGeracao ||
        orderIdAtualRef.current !== orderIdDaCarga
      ) {
        return;
      }
      if (
        listaError ||
        !listaData?.success ||
        !Array.isArray(listaData.servicos)
      ) {
        const msg = listaError
          ? mensagemAmigavelErroEdgeFunction(listaError as Error, {
              mensagemGenerica:
                "Não foi possível carregar os serviços do Melhor Envio. Tente de novo.",
              mensagemSessaoOuPermissao: true,
            })
          : typeof listaData?.error === "string" && listaData.error
            ? listaData.error
            : "Não foi possível carregar os serviços do Melhor Envio. Tente de novo.";
        setServicosErro(msg);
        setServicosFase("erro");
        return;
      }

      const filtrados = filtrarServicosParaEtiqueta(listaData.servicos);
      if (filtrados.length === 0) {
        setServicosDisponiveis([]);
        setServicosDaLoja(new Set());
        setServicosFase("vazio");
        return;
      }
      setServicosDisponiveis(filtrados);
      setServicosDaLoja(salvosDaLoja);
      setServicosFase("ok");
    } catch (err) {
      if (
        geracaoServicosRef.current !== minhaGeracao ||
        orderIdAtualRef.current !== orderIdDaCarga
      ) {
        return;
      }
      console.error(
        "[EtiquetaDoPedido] Erro ao carregar serviços do Melhor Envio:",
        err,
      );
      setServicosErro(
        ehConsultaSemResposta(err) || ehConexaoCaiuSemResposta(err)
          ? "A rede não respondeu ao buscar os serviços do Melhor Envio. Tente de novo."
          : mensagemAmigavelErroEdgeFunction(err as Error, {
              mensagemGenerica:
                "Não foi possível carregar os serviços do Melhor Envio. Tente de novo.",
              mensagemSessaoOuPermissao: true,
            }),
      );
      setServicosFase("erro");
    }
  }, [orderId, isOffline]);

  useEffect(() => {
    if (
      cargaFase !== "ok" ||
      !precisaEscolherServico ||
      isOffline ||
      servicosFase !== "ocioso"
    ) {
      return;
    }
    void carregarServicosMelhorEnvio();
  }, [
    cargaFase,
    precisaEscolherServico,
    isOffline,
    servicosFase,
    carregarServicosMelhorEnvio,
  ]);

  const executarEtiqueta = useCallback(
    async (modo: "consultar" | "comprar") => {
      const orderIdDoClique = orderId;
      if (isOffline || !pedido) return;
      const modoConsulta = modo === "consultar";
      const servicoIdDoClique = precisaEscolherServico
        ? servicoEscolhidoId
        : null;
      if (precisaEscolherServico) {
        if (
          !servicoIdDoClique ||
          !CODIGO_SERVICO_ME_VALIDO.test(servicoIdDoClique) ||
          IDS_QUE_EXIGEM_AGENCIA_DE_COLETA.has(servicoIdDoClique)
        ) {
          return;
        }
        // No pedido sem serviço do checkout, comprar SÓ depois de o valor real
        // ter voltado do servidor e a lojista ter confirmado o preço exato.
        if (!modoConsulta && !precoPendente) return;
      }
      // Compra deste pedido ainda em voo (ex.: lojista saiu e voltou para a
      // ficha no meio da geração): não invoca de novo e AVISA — o clique mudo
      // deixava o lojista sem saber se algo aconteceu (ressalva da revisão).
      if (geracaoDaEtiquetaEmVoo.has(orderIdDoClique)) {
        toast.info(
          "A compra da etiqueta deste pedido ainda está em andamento — aguarde alguns segundos e reabra o pedido.",
        );
        return;
      }
      geracaoDaEtiquetaEmVoo.add(orderIdDoClique);
      setCompraFase(modoConsulta ? "consultando" : "gerando");
      setMensagemResultado(null);
      haptic.medium();
      // A chamada de compra, guardada fora do `try` para o `catch` do estouro
      // poder ouvir a resposta TARDIA dela (só para reler, nunca para aplicar).
      let invocacao: Promise<unknown> | undefined;
      const fim = marcarOperacaoSensivel("compra-de-etiqueta");
      const avisarCompraNaoConfirmada = () => {
        const texto = modoConsulta
          ? "Não foi possível consultar o valor da etiqueta agora. Confira o pedido ou tente de novo."
          : MENSAGEM_COMPRA_DA_ETIQUETA_NAO_CONFIRMADA;
        setMensagemResultado({ tipo: "sem_resposta", texto });
        setCompraFase(modoConsulta ? "ocioso" : "confirmar");
        haptic.error();
        toast.warning(texto, { duration: 15_000 });
        // A releitura não compra nem mantém a trava da tela se a rede pendurar.
        void fetchPedido({ silencioso: true });
      };
      try {
        // PRAZO DA ESPERA DA TELA (não da compra): rede que conecta e não
        // responde deixava "Gerando…" para sempre, com a trava do pedido presa.
        // Na consulta de valor (`modoConsulta`), `aceitoAte: 0` garante que a
        // edge devolva 409 `preco_acima_do_frete` com o preço real do Melhor
        // Envio e remova o item do carrinho sem debitar saldo.
        const corpo: Record<string, unknown> = {
          action: "gerar_etiqueta",
          orderId: orderIdDoClique,
          ...(servicoIdDoClique ? { serviceId: servicoIdDoClique } : {}),
          ...(modoConsulta
            ? { aceitoAte: 0 }
            : precoPendente
              ? { aceitoAte: precoPendente.precoEtiqueta }
              : {}),
        };
        const pedidoDeCompra = supabase.functions.invoke(
          "melhor-envio-etiqueta",
          { body: corpo },
        );
        invocacao = pedidoDeCompra;
        const { data, error } = await aguardarComPrazo(
          pedidoDeCompra,
          PRAZO_DA_COMPRA_DA_ETIQUETA_MS,
          () =>
            erroDeConsultaSemResposta(MENSAGEM_COMPRA_DA_ETIQUETA_SEM_RESPOSTA),
        );
        // A ficha pode ter trocado de pedido enquanto a compra estava em voo
        // (5-20 s) — a resposta de A não pode aparecer sobre B, nem sucesso
        // nem erro: nenhum `setState`, nenhum toast, nenhum callback daqui
        // pra baixo.
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        if (error) throw error;
        const labelId = data?.label_id;
        if (
          data?.success !== true ||
          typeof labelId !== "string" ||
          labelId.trim() === ""
        ) {
          avisarCompraNaoConfirmada();
          return;
        }

        setPedido((prev) =>
          prev
            ? {
                ...prev,
                shipping_label_id: labelId,
                shipping_label_url: data.label_url ?? prev.shipping_label_url,
                tracking_code: data.tracking_code ?? prev.tracking_code,
                situacao_da_compra:
                  data.already !== true
                    ? "confirmada"
                    : labelId === prev.shipping_label_id
                      ? prev.situacao_da_compra
                      : undefined,
              }
            : prev,
        );
        setPrecoPendente(undefined);
        setMensagemResultado({
          tipo: data?.already ? "already" : "sucesso",
          texto: data?.already
            ? "Este pedido já tinha etiqueta — nada foi comprado de novo."
            : "Etiqueta gerada e vinculada ao pedido!",
        });
        setCompraFase("ocioso");
        haptic.success();
        toast.success(
          data?.already
            ? "Este pedido já tinha etiqueta gerada — nada foi comprado de novo."
            : "Etiqueta gerada com sucesso!",
        );
        // Sempre relê, também no `already`: a etiqueta pode ter sido cancelada
        // no Melhor Envio sem nenhum evento ao vivo avisar esta tela.
        void fetchPedido({ silencioso: true });
        if (data?.tracking_code) {
          onTrackingAtualizado?.(orderIdDoClique, String(data.tracking_code));
        }
      } catch (err) {
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        // A conexão que CAI no meio (FunctionsFetchError: iPhone trocando de
        // app) é tão incerta quanto o prazo: a edge pode ter comprado.
        const estourou = ehConsultaSemResposta(err);
        if (estourou || ehConexaoCaiuSemResposta(err)) {
          // REGRA DE OURO DA COMPRA: estourou o prazo, a etiqueta PODE ter sido
          // comprada (e o saldo gasto). A tela NÃO diz que deu certo nem que
          // falhou. Solta o que era só da tela (a confirmação e a trava, no
          // `finally`) e relê o pedido no servidor: se a etiqueta existe, o card
          // cai em "emitida"/"conferindo"; se não, a lojista pode tentar de novo
          // -- sem compra dupla, porque a edge reivindica o pedido
          // (`shipping_label_id` NULL -> id, uma linha só vence) e a 2ª chamada
          // devolve `already: true`.
          // A resposta TARDIA da chamada abandonada nunca é aplicada (nem
          // "gerada!", nem rastreio, nem erro): ela só dispara outra releitura,
          // e quem mostra o estado é o servidor.
          console.error("[EtiquetaDoPedido] Compra sem resposta:", err);
          const avisoSemResposta = modoConsulta
            ? "Sem resposta da rede ao consultar o valor da etiqueta. Confira sua conexão e tente de novo."
            : MENSAGEM_COMPRA_DA_ETIQUETA_SEM_RESPOSTA;
          setPrecoPendente(undefined);
          setMensagemResultado({
            tipo: "sem_resposta",
            texto: avisoSemResposta,
          });
          setCompraFase("ocioso");
          haptic.error();
          toast.warning(avisoSemResposta, {
            duration: 15_000,
          });
          void fetchPedido({ silencioso: true });
          // Só o estouro deixa uma chamada em voo; a que caiu já terminou.
          if (estourou) {
            const reler = () => {
              if (orderIdAtualRef.current === orderIdDoClique) {
                void fetchPedido({ silencioso: true });
              }
            };
            void invocacao?.then(reler, reler);
          }
          return;
        }
        // A invocação já terminou ao receber o erro HTTP, mas o corpo pode
        // continuar pendurado. Não espere por ele além do prazo de leitura.
        const falha = await aguardarComPrazo(
          mensagemDeErroInvocacao(err, {
            mensagemGenerica:
              "Não foi possível falar com o servidor de etiquetas. Tente de novo.",
          }),
          PRAZO_DE_LER_O_CORPO_DO_ERRO_MS,
          () => new Error("corpo do erro sem resposta"),
        ).catch(() => null);
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        if (!falha) {
          avisarCompraNaoConfirmada();
          return;
        }
        const {
          mensagem: mensagemDoServidor,
          resgate,
          precisaCpf,
          precisaEscolherServico: precisaEscolherServicoDaEdge,
          precoDaEtiqueta,
        } = falha;
        if (precoDaEtiqueta && !resgate && !precisaCpf) {
          setPrecoPendente(precoDaEtiqueta);
          focoPendenteRef.current = "cancelar";
          setCompraFase("confirmar");
          return;
        }
        console.error("[EtiquetaDoPedido] Erro na geração:", err);
        // Recusa por status (pedido cancelado/entregue/devolvido depois que a
        // tela leu o pedido): o servidor diz o status cru em inglês -- a
        // lojista lê o mesmo motivo que o cartão mostraria com a tela em dia.
        const motivoPorStatus = traducaoDaRecusaPorStatus(mensagemDoServidor);
        const detalhe = motivoPorStatus ?? mensagemDoServidor;
        setMensagemResultado({ tipo: "erro", texto: detalhe });
        if (resgate || precisaCpf || motivoPorStatus) {
          // A etiqueta já existe/está paga (ou o estado é indeterminado): a
          // releitura do pedido traz o `shipping_label_id` de verdade e a UI
          // cai em "emitida" sozinha — nunca reapresenta o botão de compra.
          // `precisaCpf`: a edge recusou por falta/invalidez de CPF (tela
          // desatualizada) — a releitura cai sozinha no estado `precisa_cpf`.
          // `motivoPorStatus`: pedido que deixou de ser elegível -- a releitura
          // cai em "indisponível" e o botão de compra some.
          // `fetchPedido` aqui é o da MESMA renderização deste handler — ligado
          // ao `orderIdDoClique` (a checagem acima já provou que ele ainda é o
          // pedido atual); chamar sem essa checagem buscaria o pedido ERRADO
          // se a ficha já tivesse trocado. A leitura tem prazo próprio: rede
          // pendurada cai no erro com "Tentar de novo" e solta a trava abaixo.
          await fetchPedido();
          if (orderIdAtualRef.current !== orderIdDoClique) return;
          setPrecoPendente(undefined);
          setCompraFase("ocioso");
        } else if (modoConsulta || precisaEscolherServicoDaEdge) {
          setPrecoPendente(undefined);
          setCompraFase("ocioso");
        } else {
          setCompraFase("confirmar");
        }
        haptic.error();
        toast.error(detalhe);
      } finally {
        geracaoDaEtiquetaEmVoo.delete(orderIdDoClique);
        fim();
      }
    },
    [
      isOffline,
      pedido,
      orderId,
      precisaEscolherServico,
      servicoEscolhidoId,
      onTrackingAtualizado,
      fetchPedido,
      precoPendente,
    ],
  );

  const handleConsultarValorDaEtiqueta = useCallback(() => {
    void executarEtiqueta("consultar");
  }, [executarEtiqueta]);

  const handleGerarEtiqueta = useCallback(() => {
    void executarEtiqueta("comprar");
  }, [executarEtiqueta]);

  const handleSalvarCpf = useCallback(async () => {
    const orderIdDoClique = orderId;
    if (isOffline || !pedido) return;
    // Salvamento deste pedido ainda em voo (lojista saiu e voltou para a
    // ficha no meio dele): não invoca de novo e AVISA, como o "Gerar
    // etiqueta" — o clique mudo deixava a lojista sem saber o que houve.
    if (cpfEmVoo.has(orderIdDoClique)) {
      toast.info(
        "O CPF deste pedido ainda está sendo salvo — aguarde alguns segundos e reabra o pedido.",
      );
      return;
    }
    const digitos = somenteDigitos(cpfInput);
    if (!cpfValido(digitos)) {
      setCpfErro({
        mensagem: "CPF inválido — confira os números e tente de novo.",
        origem: "validacao",
      });
      return;
    }
    cpfEmVoo.add(orderIdDoClique);
    // A trava sai UMA vez só: no estouro (antes da releitura) ou no `finally`.
    // Sem o marcador, o `finally` apagaria a trava de um salvamento NOVO do
    // mesmo pedido começado (em outra montagem do cartão) durante a releitura.
    let travaSolta = false;
    const soltarTrava = () => {
      if (travaSolta) return;
      travaSolta = true;
      cpfEmVoo.delete(orderIdDoClique);
    };
    setCpfSalvando(true);
    setCpfErro(null);
    haptic.medium();
    // Guardada fora do `try` para o estouro ouvir a resposta TARDIA (só relê).
    let invocacao: Promise<unknown> | undefined;
    try {
      const pedidoDoCpf = supabase.functions.invoke("melhor-envio-etiqueta", {
        body: {
          action: "definir_cpf_destinatario",
          orderId: orderIdDoClique,
          cpf: digitos,
        },
      });
      invocacao = pedidoDoCpf;
      const { error } = await aguardarComPrazo(
        pedidoDoCpf,
        PRAZO_DE_SALVAR_O_CPF_MS,
        () => erroDeConsultaSemResposta(MENSAGEM_CPF_SEM_RESPOSTA),
      );
      // Ficha trocou de pedido enquanto salvava — a resposta de A não pode
      // mexer no CPF/estado que a tela está mostrando de B.
      if (orderIdAtualRef.current !== orderIdDoClique) return;
      if (error) throw error;
      setCpfInput("");
      haptic.success();
      toast.success("CPF salvo!");
      // Relê o pedido: com o CPF gravado, a elegibilidade sai sozinha de
      // "precisa_cpf" e vira "disponivel" (ou o que já era antes, se algo
      // mudou no meio tempo) — sem gambiarra de estado local otimista.
      // O `fetchPedido` chamado aqui é o da MESMA renderização (ligado ao
      // `orderIdDoClique`) — a checagem acima já provou que ainda é o
      // pedido atual.
      await fetchPedido();
    } catch (err) {
      if (orderIdAtualRef.current !== orderIdDoClique) return;
      const estourou = ehConsultaSemResposta(err);
      if (estourou || ehConexaoCaiuSemResposta(err)) {
        // Estourou (ou a conexão caiu no meio): a edge PODE ter gravado.
        // Solta a trava (repetir grava o mesmo CPF), relê o pedido COM prazo
        // e diz o que o servidor mostra — nunca "salvo" nem "falhou" no chute.
        console.error("[EtiquetaDoPedido] CPF sem resposta:", err);
        soltarTrava();
        const relido = await fetchPedido({ silencioso: true });
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        // A resposta tardia da chamada abandonada nunca é aplicada: só relê.
        if (estourou) {
          const reler = () => {
            if (orderIdAtualRef.current === orderIdDoClique) {
              void fetchPedido({ silencioso: true });
            }
          };
          void invocacao?.then(reler, reler);
        }
        if (relido && somenteDigitos(relido.cpf ?? "") === digitos) {
          setCpfInput("");
          haptic.success();
          toast.success("CPF salvo!");
          return;
        }
        const aviso = relido
          ? MENSAGEM_CPF_AINDA_NAO_APARECE
          : MENSAGEM_CPF_SEM_RESPOSTA;
        setCpfErro({ mensagem: aviso, origem: "servidor" });
        haptic.error();
        toast.warning(aviso, { duration: 15_000 });
        return;
      }
      console.error("[EtiquetaDoPedido] Erro ao salvar CPF:", err);
      // A invocação terminou com erro HTTP, mas o corpo pode ficar pendurado:
      // passou do prazo de leitura, vale a frase genérica.
      const generica =
        "Não foi possível falar com o servidor de etiquetas. Tente de novo.";
      const { mensagem } = await aguardarComPrazo(
        mensagemDeErroInvocacao(err, { mensagemGenerica: generica }),
        PRAZO_DE_LER_O_CORPO_DO_ERRO_MS,
        () => new Error("corpo do erro sem resposta"),
      ).catch(() => ({ mensagem: generica }));
      if (orderIdAtualRef.current !== orderIdDoClique) return;
      const motivoPorStatus = traducaoDaRecusaPorStatus(mensagem);
      const detalhe = motivoPorStatus ?? mensagem;
      setCpfErro({ mensagem: detalhe, origem: "servidor" });
      if (motivoPorStatus) {
        // Pedido mudou em outro aparelho: relê para sair de "precisa_cpf".
        await fetchPedido();
        if (orderIdAtualRef.current !== orderIdDoClique) return;
      }
      haptic.error();
      toast.error(detalhe);
    } finally {
      soltarTrava();
      // `cpfSalvando` é um `boolean` ÚNICO (não isolado por pedido, como o
      // `Set` acima) — só zera se ainda for o pedido que estava salvando;
      // senão apagaria o `true` de um salvamento genuíno de OUTRO pedido
      // que começou depois da troca.
      if (orderIdAtualRef.current === orderIdDoClique) setCpfSalvando(false);
    }
  }, [isOffline, pedido, cpfInput, orderId, fetchPedido]);

  const handleConsultarRastreio = useCallback(
    async (modo: "rastreio" | "conferencia" = "rastreio") => {
      const orderIdDoClique = orderId;
      if (isOffline || rastreioEmVoo.has(orderIdDoClique)) return;
      rastreioEmVoo.add(orderIdDoClique);
      setConsultandoRastreio(true);
      try {
        // Leitura: com a rede pendurada o botão nunca soltava. Estourou, a resposta
        // tardia é descartada (o servidor pode até ter gravado o código; o
        // próximo toque ou a próxima leitura do pedido o traz).
        const { data, error } = await aguardarComPrazo(
          supabase.functions.invoke("melhor-envio-etiqueta", {
            body: { action: "consultar_rastreio", orderId: orderIdDoClique },
          }),
          PRAZO_DA_CONSULTA_DO_RASTREIO_MS,
          () => erroDeConsultaSemResposta(),
        );
        // Ficha trocou de pedido durante a consulta — o rastreio de A não
        // pode pintar B. `onTrackingAtualizado` agora leva o `orderIdDoClique`
        // junto: mesmo que esta checagem falhe por algum caminho não previsto,
        // o consumidor (OrderDetail) valida de novo, sozinho, contra o pedido
        // que está mostrando — defesa nas DUAS pontas.
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        if (error) throw error;
        if (data?.rastreio_preservado === true) {
          const pedidoRelido = await fetchPedido({ silencioso: true });
          if (orderIdAtualRef.current !== orderIdDoClique) return;
          if (!pedidoRelido) {
            toast.info(
              "Não foi possível recarregar o pedido agora. Tente novamente.",
            );
            return;
          }
          const codigoSalvo = pedidoRelido.tracking_code ?? "";
          // A ficha pode ainda mostrar um código mais velho que o do cartão:
          // repassa sempre o salvo; o aviso só sai se mudou o que a lojista via.
          onTrackingAtualizado?.(orderIdDoClique, codigoSalvo);
          if (codigoSalvo === (pedido?.tracking_code ?? "")) return;
          toast.info(
            "O rastreio foi alterado em outro aparelho. Mostrando o que está salvo agora.",
          );
          return;
        }
        // O código do provedor pode vir preenchido sem uma nova gravação.
        const codigoDoProvedor =
          typeof data?.tracking_code === "string"
            ? normalizarCodigoDeRastreio(data.tracking_code)
            : "";
        const rastreioConfirmado =
          codigoDeRastreioTemLetraOuDigito(codigoDoProvedor);
        const atualizado =
          rastreioConfirmado && data?.rastreio_atualizado !== false;
        const cancelada = statusDaEtiquetaCancelada(data?.status_etiqueta);
        const confirmado =
          !cancelada &&
          (rastreioConfirmado ||
            statusDaEtiquetaConfirmaCompra(data?.status_etiqueta));
        const etiquetaDaConsulta =
          data?.label_id === undefined
            ? pedido?.shipping_label_id
            : data.label_id;
        if (etiquetaDaConsulta !== pedido?.shipping_label_id) {
          void fetchPedido({ silencioso: true });
          return;
        }
        if (rastreioConfirmado) {
          onTrackingAtualizado?.(orderIdDoClique, codigoDoProvedor);
        }
        setPedido((prev) => {
          if (!prev || etiquetaDaConsulta !== prev.shipping_label_id) {
            return prev;
          }
          return {
            ...prev,
            tracking_code: rastreioConfirmado
              ? codigoDoProvedor
              : prev.tracking_code,
            situacao_da_compra: cancelada
              ? "cancelada"
              : confirmado && prev.situacao_da_compra !== "cancelada"
                ? "confirmada"
                : prev.situacao_da_compra,
          };
        });
        if (cancelada) {
          toast.info("A etiqueta está cancelada no Melhor Envio.");
        } else if (modo === "conferencia" && confirmado) {
          toast.success("Etiqueta confirmada no Melhor Envio!");
        } else if (atualizado) {
          toast.success("Rastreio atualizado!");
        } else if (rastreioConfirmado) {
          toast.info("O código de rastreio já está atualizado.");
        } else if (modo === "conferencia") {
          void fetchPedido({ silencioso: true });
          // Sem código NÃO é prova de que não foi paga: só diz a verdade e
          // deixa o vínculo como está (soltar abriria a compra dupla).
          toast.info(
            "O Melhor Envio ainda não confirmou esta etiqueta. Confira em Meus envios, na sua conta do Melhor Envio, ou toque em Conferir de novo daqui a pouco.",
          );
        } else {
          toast.info(
            "A transportadora ainda não publicou o código. Tente novamente mais tarde.",
          );
        }
      } catch (err) {
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        if (ehConsultaSemResposta(err) || ehConexaoCaiuSemResposta(err)) {
          toast.error(
            modo === "conferencia"
              ? "Não deu para conferir a etiqueta agora: a rede não respondeu. Toque em Conferir de novo daqui a pouco."
              : "Não deu para atualizar o rastreio: a rede não respondeu. Tente de novo em instantes.",
          );
          return;
        }
        console.error("[EtiquetaDoPedido] Erro ao consultar rastreio:", err);
        const { mensagem } = await mensagemDeErroInvocacao(err, {
          mensagemGenerica:
            "Não foi possível falar com o servidor de etiquetas. Tente de novo.",
        });
        if (orderIdAtualRef.current !== orderIdDoClique) return;
        toast.error(mensagem);
      } finally {
        rastreioEmVoo.delete(orderIdDoClique);
        if (orderIdAtualRef.current === orderIdDoClique) {
          setConsultandoRastreio(false);
        }
      }
    },
    [
      isOffline,
      orderId,
      onTrackingAtualizado,
      fetchPedido,
      pedido?.shipping_label_id,
      pedido?.tracking_code,
    ],
  );

  const abrirConfirmacao = useCallback(() => {
    setPrecoPendente(undefined);
    setMensagemResultado(null);
    focoPendenteRef.current = "cancelar";
    setCompraFase("confirmar");
  }, []);

  const cancelarConfirmacao = useCallback(() => {
    setPrecoPendente(undefined);
    focoPendenteRef.current = "gerar";
    setCompraFase("ocioso");
  }, []);

  // A ficha continua montada em outra aba (ou o pedido deixou de poder gerar
  // em outro aparelho), mas a confirmação não pode consumir o Voltar nem
  // reabrir sozinha quando a pessoa voltar à ficha.
  if ((!active || !podeGerar) && compraFase === "confirmar") {
    setCompraFase("ocioso");
    setPrecoPendente(undefined);
  }
  useVoltarFechaAFolha(
    active && podeGerar && compraFase === "confirmar",
    cancelarConfirmacao,
    true,
  );

  // Roda depois do desenho: o botão novo já existe quando o foco é pedido.
  useEffect(() => {
    const destino = focoPendenteRef.current;
    if (destino === "cancelar" && compraFase === "confirmar") {
      focoPendenteRef.current = null;
      cancelarBtnRef.current?.focus();
    } else if (destino === "gerar" && compraFase === "ocioso") {
      focoPendenteRef.current = null;
      gerarBtnRef.current?.focus();
    }
  }, [compraFase]);

  // Redesenho da ficha (08/10/2026): o card vira UMA LINHA da lista de envio
  // (a casca com borda mora em OrderDetail; aqui só o conteúdo da linha). A
  // lógica, os botões e os estados são os mesmos — só a casca, a tipografia
  // (nada abaixo de 12px, sem caixa alta espaçada) e o estado "indisponível"
  // mudaram: o aviso âmbar grande virou rótulo + motivo cinza na mesma linha.
  const indisponivel =
    cargaFase === "ok" && pedido && elegibilidade?.estado === "indisponivel"
      ? elegibilidade
      : null;

  const precoParaComprar = precoPendente
    ? formatCurrency(precoPendente.precoEtiqueta / 100)
    : null;

  const servicosPrioritarios = servicosDisponiveis.filter((s) =>
    servicosDaLoja.has(s.codigo),
  );
  const outrosServicos = servicosDisponiveis.filter(
    (s) => !servicosDaLoja.has(s.codigo),
  );
  const servicoSelecionado = precisaEscolherServico
    ? (servicosDisponiveis.find((s) => s.codigo === servicoEscolhidoId) ?? null)
    : null;
  const nomeDoServicoConfirmacao =
    elegibilidade?.estado === "disponivel"
      ? elegibilidade.servico
      : servicoSelecionado
        ? rotuloDoServicoME(servicoSelecionado)
        : `Melhor Envio (serviço ${servicoEscolhidoId})`;
  const mostrarConfirmacao =
    (elegibilidade?.estado === "disponivel" &&
      (compraFase === "confirmar" || compraFase === "gerando")) ||
    (precisaEscolherServico &&
      servicosFase === "ok" &&
      Boolean(precoPendente) &&
      (compraFase === "confirmar" || compraFase === "gerando"));

  return (
    <div id="etiqueta-do-pedido" className="space-y-3 px-4 py-3.5">
      {/* O motivo é o que o SISTEMA devolveu (instruções como "confirme o
          pagamento" ou "gere no site da SuperFrete"): aparece INTEIRO, quebrando
          linha — nunca cortado, porque toque no celular não mostra `title`.
          O rótulo "Etiqueta de envio" substitui o antigo prefixo "Etiqueta pelo
          app indisponível —". */}
      <div
        data-testid={indisponivel ? "etiqueta-indisponivel" : undefined}
        className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
      >
        <h3 className="shrink-0 text-sm font-medium text-zinc-200">
          Etiqueta de envio
        </h3>
        {indisponivel && (
          <p className="min-w-0 flex-1 basis-48 text-xs leading-relaxed text-zinc-400">
            {indisponivel.motivo}
          </p>
        )}
      </div>

      {cargaFase === "carregando" && (
        <Skeleton className="h-10 w-full rounded-xl bg-white/5" />
      )}

      {cargaFase === "erro" && (
        <div className="rounded-xl border border-admin-border bg-admin-surface p-3 text-center text-sm font-medium text-red-400">
          Não foi possível carregar os dados da etiqueta.{" "}
          <button
            type="button"
            onClick={() => void fetchPedido()}
            className="font-semibold underline hover:no-underline"
          >
            Tentar de novo
          </button>
        </div>
      )}

      {cargaFase === "vazio" && (
        <p className="text-sm text-zinc-400">Pedido não encontrado.</p>
      )}

      {cargaFase === "ok" && pedido && elegibilidade && (
        <div className="space-y-2.5">
          {pedidoCancelado &&
            deveAvisarCancelamentoComEtiquetaPaga({
              ...pedido,
              status: "cancelled",
            }) && (
              <p
                role="alert"
                className="rounded-xl border border-admin-border bg-admin-surface px-3 py-2 text-sm font-medium leading-snug text-amber-400"
              >
                Confira no Melhor Envio se ainda é possível cancelar a etiqueta
                e solicitar o reembolso.
              </p>
            )}

          {mensagemResultado?.tipo === "erro" && (
            <p
              data-testid="erro-etiqueta"
              className="rounded-xl border border-admin-border bg-admin-surface px-3 py-2 text-sm font-medium leading-snug text-red-400 duration-200 animate-in fade-in"
            >
              {mensagemResultado.texto}
            </p>
          )}

          {mensagemResultado?.tipo === "sem_resposta" && podeGerar && (
            <p
              data-testid="etiqueta-sem-resposta"
              role="status"
              className="rounded-xl border border-admin-border bg-admin-surface px-3 py-2 text-sm font-medium leading-snug text-amber-400 duration-200 animate-in fade-in"
            >
              {mensagemResultado.texto}
            </p>
          )}

          {elegibilidade.estado === "emitida" && etiquetaCancelada && (
            <div className="rounded-xl border border-admin-border bg-admin-surface p-3 duration-200 animate-in fade-in">
              <p
                role="status"
                className="flex items-start gap-2 text-sm font-medium leading-snug text-amber-400"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                <span>Etiqueta cancelada no Melhor Envio</span>
              </p>
            </div>
          )}

          {elegibilidade.estado === "emitida" && !etiquetaCancelada && (
            <div className="space-y-3 rounded-xl border border-admin-border bg-admin-surface p-3 duration-200 animate-in fade-in">
              <div className="flex items-center gap-2 text-sm font-medium text-emerald-400">
                <CheckCircle2 className="size-4 shrink-0" />
                <span>
                  {mensagemResultado?.tipo === "sucesso"
                    ? "Etiqueta gerada e vinculada ao pedido!"
                    : mensagemResultado?.tipo === "already"
                      ? "Este pedido já tinha etiqueta — nada foi comprado de novo."
                      : "Etiqueta emitida"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-admin-border bg-black/40 px-3 py-2">
                <div className="min-w-0">
                  <span className="block text-xs text-zinc-400">
                    Código de rastreio
                  </span>
                  <span
                    className="block break-all font-mono text-sm font-medium text-white"
                    data-testid="codigo-rastreio"
                  >
                    {pedido.tracking_code ||
                      "Ainda sem código — atualize depois da postagem"}
                  </span>
                </div>
                <Barcode className="size-4 shrink-0 text-zinc-400" />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {pedidoCancelado ? (
                  <p className="text-sm font-medium text-amber-400">
                    Pedido cancelado — não postar
                  </p>
                ) : pedido.shipping_label_url ? (
                  <a
                    href={pedido.shipping_label_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 items-center gap-1.5 rounded-xl border border-solid border-admin-border-strong bg-admin-raised px-3 text-sm font-medium text-foreground transition-colors hover:bg-admin-hover active:scale-95"
                  >
                    <ExternalLink className="size-4" />
                    <span>Abrir etiqueta</span>
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleConsultarRastreio()}
                  disabled={consultandoRastreio || isOffline}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl border border-solid border-admin-border bg-white/5 px-3 text-sm font-medium text-zinc-300 transition-colors hover:text-white active:scale-95 disabled:opacity-40"
                >
                  <RefreshCw
                    className={`size-4 ${consultandoRastreio ? "animate-spin" : ""}`}
                  />
                  <span>Atualizar rastreio</span>
                </button>
              </div>

              <p className="text-xs leading-snug text-zinc-400">
                Reimpressão ou cancelamento: pela sua conta no Melhor Envio.
              </p>
            </div>
          )}

          {elegibilidade.estado === "conferindo" && (
            <div
              data-testid="etiqueta-conferindo"
              className="space-y-3 rounded-xl border border-admin-border bg-admin-surface p-3 duration-200 animate-in fade-in"
            >
              <p className="flex items-start gap-2 text-sm font-medium leading-snug text-amber-400">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                <span>
                  Conferindo a etiqueta no Melhor Envio
                  <span className="mt-1 block font-normal text-zinc-300">
                    O pagamento da etiqueta não teve resposta clara do Melhor
                    Envio: ela pode ter sido paga ou não. Este pedido continua
                    ligado à etiqueta {pedido.shipping_label_id} para não
                    comprar duas vezes.
                  </span>
                </span>
              </p>
              <button
                type="button"
                onClick={() => handleConsultarRastreio("conferencia")}
                disabled={consultandoRastreio || isOffline}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-solid border-admin-border bg-white/5 px-4 text-sm font-medium text-zinc-300 transition-colors hover:text-white active:scale-95 disabled:opacity-40"
              >
                <RefreshCw
                  className={`size-4 ${consultandoRastreio ? "animate-spin" : ""}`}
                />
                <span>Conferir de novo</span>
              </button>
              <p className="text-xs leading-snug text-zinc-400">
                Confira também em Meus envios, na sua conta do Melhor Envio.
              </p>
            </div>
          )}

          {elegibilidade.estado === "precisa_cpf" && (
            <div
              data-testid="precisa-cpf"
              className="space-y-3 rounded-xl border border-admin-border bg-admin-surface p-3 duration-200 animate-in fade-in"
            >
              <p className="flex items-start gap-2 text-sm font-medium leading-snug text-amber-400">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                <span>
                  O Melhor Envio exige o CPF do destinatário para emitir a
                  etiqueta.
                  {elegibilidade.cpfInvalido && (
                    <span className="mt-1 block font-normal text-zinc-300">
                      O CPF salvo neste pedido é inválido — corrija abaixo.
                    </span>
                  )}
                </span>
              </p>
              <div className="space-y-2">
                <label
                  htmlFor="cpf-destinatario"
                  className="block text-xs text-zinc-300"
                >
                  CPF do destinatário
                </label>
                <input
                  id="cpf-destinatario"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="000.000.000-00"
                  value={cpfInput}
                  aria-invalid={cpfErro ? true : undefined}
                  aria-describedby={cpfErro ? cpfErroId : undefined}
                  disabled={cpfSalvando || isOffline}
                  onChange={(e) => {
                    setCpfInput(formatarCpfEnquantoDigita(e.target.value));
                    setCpfErro(null);
                  }}
                  className="h-11 w-full rounded-xl border border-admin-border bg-black/40 px-3 font-mono text-sm font-medium text-white outline-none focus:border-admin-gold/50 disabled:opacity-40"
                />
                {cpfErro && (
                  <p
                    id={cpfErroId}
                    role={cpfErro.origem === "validacao" ? "alert" : undefined}
                    data-testid="erro-cpf"
                    className="text-sm font-medium leading-snug text-red-400"
                  >
                    {cpfErro.mensagem}
                  </p>
                )}
                <button
                  type="button"
                  onClick={handleSalvarCpf}
                  disabled={cpfSalvando || isOffline}
                  className="flex h-11 items-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-all hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
                >
                  {cpfSalvando ? (
                    <RefreshCw className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-4" />
                  )}
                  <span>{cpfSalvando ? "Salvando…" : "Salvar CPF"}</span>
                </button>
              </div>
            </div>
          )}

          {elegibilidade.estado === "escolher_servico" && (
            <>
              {isOffline && servicosFase === "ocioso" && (
                <p
                  data-testid="servicos-offline"
                  className="rounded-xl border border-admin-border bg-admin-surface px-3 py-2.5 text-xs leading-relaxed text-zinc-400"
                >
                  Sem conexão — reconecte para carregar os serviços do Melhor
                  Envio e ver o valor da etiqueta.
                </p>
              )}

              {servicosFase === "carregando" && (
                <div
                  data-testid="carregando-servicos-etiqueta"
                  className="space-y-2 rounded-xl border border-admin-border bg-admin-surface p-3"
                >
                  <p className="text-xs text-zinc-400">
                    Carregando serviços do Melhor Envio…
                  </p>
                  <Skeleton className="h-11 w-full rounded-xl bg-white/5" />
                </div>
              )}

              {servicosFase === "sem_chave" && (
                <p
                  data-testid="etiqueta-sem-chave-me"
                  className="rounded-xl border border-admin-border bg-admin-surface px-3 py-2.5 text-xs leading-relaxed text-zinc-400"
                >
                  Este pedido saiu com frete grátis e sem serviço escolhido no
                  checkout. Conecte sua conta do Melhor Envio em Ajustes →
                  Entrega e frete para escolher o serviço e gerar a etiqueta por
                  aqui, ou gere no site da sua transportadora.
                </p>
              )}

              {servicosFase === "vazio" && (
                <div
                  data-testid="etiqueta-sem-servicos-me"
                  className="space-y-2 rounded-xl border border-admin-border bg-admin-surface p-3 text-xs leading-relaxed text-zinc-400"
                >
                  <p>
                    Nenhum serviço do Melhor Envio disponível para etiqueta pelo
                    app (transportadoras que exigem agência de coleta só saem no
                    site do Melhor Envio).
                  </p>
                  <button
                    type="button"
                    disabled={isOffline}
                    onClick={() => void carregarServicosMelhorEnvio()}
                    className="font-semibold text-zinc-200 underline hover:no-underline disabled:opacity-40"
                  >
                    Tentar de novo
                  </button>
                </div>
              )}

              {servicosFase === "erro" && (
                <div
                  data-testid="erro-servicos-etiqueta"
                  className="rounded-xl border border-admin-border bg-admin-surface p-3 text-center text-sm font-medium text-red-400"
                >
                  {servicosErro ??
                    "Não foi possível carregar os serviços do Melhor Envio."}{" "}
                  <button
                    type="button"
                    disabled={isOffline}
                    onClick={() => void carregarServicosMelhorEnvio()}
                    className="font-semibold underline hover:no-underline disabled:opacity-40"
                  >
                    Tentar de novo
                  </button>
                </div>
              )}

              {servicosFase === "ok" && (
                <div
                  data-testid="seletor-servico-etiqueta"
                  className="space-y-2.5 rounded-xl border border-admin-border bg-admin-surface p-3 duration-200 animate-in fade-in"
                >
                  <p className="text-xs leading-relaxed text-zinc-300">
                    Este pedido saiu com frete grátis e sem transportadora
                    escolhida no checkout. Escolha o serviço do Melhor Envio
                    para ver o valor da etiqueta antes de comprar.
                  </p>
                  <div className="space-y-1.5">
                    <label
                      htmlFor={selectServicoId}
                      className="block text-xs text-zinc-300"
                    >
                      Serviço do Melhor Envio
                    </label>
                    <select
                      id={selectServicoId}
                      value={servicoEscolhidoId}
                      disabled={
                        compraFase === "consultando" ||
                        compraFase === "gerando" ||
                        isOffline
                      }
                      onChange={(e) => {
                        focoPendenteRef.current = null;
                        setServicoEscolhidoId(e.target.value);
                        setPrecoPendente(undefined);
                        setMensagemResultado(null);
                        if (compraFase === "confirmar") {
                          setCompraFase("ocioso");
                        }
                      }}
                      className="h-11 w-full rounded-xl border border-admin-border bg-black/40 px-3 text-sm font-medium text-white outline-none focus:border-admin-gold/50 disabled:opacity-40"
                    >
                      <option value="" className="bg-zinc-900 text-white">
                        Escolha um serviço…
                      </option>
                      {servicosPrioritarios.length > 0 &&
                      outrosServicos.length > 0 ? (
                        <>
                          <optgroup
                            label="Serviços usados na loja"
                            className="bg-zinc-900 text-zinc-300"
                          >
                            {servicosPrioritarios.map((s) => (
                              <option
                                key={s.codigo}
                                value={s.codigo}
                                className="bg-zinc-900 text-white"
                              >
                                {rotuloDoServicoME(s)}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup
                            label="Outros serviços do Melhor Envio"
                            className="bg-zinc-900 text-zinc-300"
                          >
                            {outrosServicos.map((s) => (
                              <option
                                key={s.codigo}
                                value={s.codigo}
                                className="bg-zinc-900 text-white"
                              >
                                {rotuloDoServicoME(s)}
                              </option>
                            ))}
                          </optgroup>
                        </>
                      ) : (
                        servicosDisponiveis.map((s) => (
                          <option
                            key={s.codigo}
                            value={s.codigo}
                            className="bg-zinc-900 text-white"
                          >
                            {rotuloDoServicoME(s)}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  {(compraFase === "ocioso" ||
                    compraFase === "consultando") && (
                    <button
                      ref={gerarBtnRef}
                      type="button"
                      onClick={handleConsultarValorDaEtiqueta}
                      disabled={
                        !servicoEscolhidoId ||
                        compraFase === "consultando" ||
                        isOffline
                      }
                      className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-all hover:opacity-90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40"
                    >
                      {compraFase === "consultando" ? (
                        <RefreshCw className="size-4 animate-spin" />
                      ) : (
                        <PackageCheck className="size-4" />
                      )}
                      <span>
                        {compraFase === "consultando"
                          ? "Consultando valor…"
                          : "Ver valor da etiqueta"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {elegibilidade.estado === "disponivel" && compraFase === "ocioso" && (
            <button
              ref={gerarBtnRef}
              type="button"
              onClick={abrirConfirmacao}
              disabled={isOffline}
              className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-all hover:opacity-90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40"
            >
              <PackageCheck className="size-4" />
              <span>Gerar etiqueta</span>
            </button>
          )}

          {mostrarConfirmacao && (
            <div
              role="alertdialog"
              aria-labelledby={tituloDaConfirmacaoId}
              aria-describedby={detalhesDaConfirmacaoId}
              className="space-y-3 rounded-xl border border-admin-border bg-admin-surface p-3 duration-200 animate-in fade-in"
            >
              <p className="flex items-start gap-2 text-sm font-medium leading-snug text-amber-400">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                <span>
                  <span id={tituloDaConfirmacaoId}>
                    {precoPendente
                      ? precisaEscolherServico && precoPendente.fretePago === 0
                        ? `A etiqueta custa ${precoParaComprar} e será paga com o saldo da SUA conta no Melhor Envio (este pedido teve frete grátis). Comprar mesmo assim?`
                        : `A etiqueta custa ${precoParaComprar}, e a cliente pagou ${formatCurrency(precoPendente.fretePago / 100)} de frete. Comprar mesmo assim?`
                      : "A etiqueta é comprada com o saldo da SUA conta no Melhor Envio."}
                  </span>
                  <span id={detalhesDaConfirmacaoId} className="block">
                    <span className="mt-1 block font-normal text-zinc-300">
                      Serviço: {nomeDoServicoConfirmacao}
                    </span>
                    {!precoPendente && (
                      <span className="mt-1 block font-normal text-zinc-300">
                        Frete pago pelo cliente:{" "}
                        {formatCurrency(freteEfetivoDoPedido(pedido))}
                      </span>
                    )}
                    <span
                      data-testid="cpf-mascarado"
                      className="mt-1 block font-normal text-zinc-300"
                    >
                      CPF do destinatário: {mascararCpf(pedido.cpf)}
                    </span>
                  </span>
                </span>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleGerarEtiqueta}
                  disabled={compraFase === "gerando" || isOffline}
                  className="flex h-11 items-center gap-1.5 rounded-xl bg-foreground px-4 text-sm font-semibold text-background transition-all hover:opacity-90 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
                >
                  {compraFase === "gerando" ? (
                    <RefreshCw className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-4" />
                  )}
                  <span>
                    {compraFase === "gerando"
                      ? "Gerando…"
                      : precoParaComprar
                        ? `Comprar por ${precoParaComprar}`
                        : "Confirmar e gerar"}
                  </span>
                </button>
                <button
                  ref={cancelarBtnRef}
                  type="button"
                  onClick={cancelarConfirmacao}
                  disabled={compraFase === "gerando"}
                  className="h-11 rounded-xl px-3 text-sm font-medium text-zinc-300 transition-colors hover:text-white disabled:opacity-40"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
