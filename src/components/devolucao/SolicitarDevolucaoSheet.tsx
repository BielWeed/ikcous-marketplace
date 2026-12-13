import { MiniaturaDoItemDevolvido } from "@/components/devolucao/MiniaturaDoItemDevolvido";
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle,
  ChevronLeft,
  Copy,
  Loader2,
  MapPin,
  Minus,
  Plus,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useAlturaDoTeclado } from "@/hooks/useAlturaDoTeclado";
import { useCarenciaDeToque } from "@/hooks/useCarenciaDeToque";
import type {
  DadosDaSolicitacao,
  Desfecho,
  DevolucaoDoCliente,
} from "@/hooks/useDevolucaoCliente";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { sessionStorageSeguro } from "@/lib/armazenamento-seguro";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { copiarParaClipboard } from "@/lib/copiar-para-clipboard";
import {
  GRUPOS_DE_MOTIVO,
  MAXIMO_DE_FOTOS,
  TAMANHO_MAXIMO_DA_FOTO,
  TIPOS_DE_FOTO,
  avisoDasCategoriasSemTroca,
  devolveFreteDeIda,
  enderecoParaDevolver,
  erroDaResolucao,
  erroDoMotivo,
  erroDosItens,
  explicacaoMetodo,
  explicacaoResolucao,
  formatarDia,
  formatarDiaDoPrazoCurto,
  formatarReais,
  fotosObrigatorias,
  porqueMotivoIndisponivel,
  resolucoesPermitidas,
  rotuloMetodo,
  rotuloMotivo,
  rotuloResolucao,
  selecaoPossivel,
  tipoPrevisto,
  valorDaSelecao,
} from "@/lib/devolucao";
import { imagemAbre } from "@/lib/imagem-abre";
import {
  type RascunhoDaDevolucao,
  lerRascunhoDaDevolucao,
  limparRascunhoDaDevolucao,
  salvarRascunhoDaDevolucao,
} from "@/lib/rascunho-da-devolucao";
import { converterHeicParaJpeg, ehHeic } from "@/lib/recusa-de-foto";
import { redimensionarImagem } from "@/lib/redimensiona-imagem";
import { AVISO_FALHA_LEITURA_DEVOLUCAO } from "@/lib/texto-devolucao-indisponivel";
import { cn } from "@/lib/utils";
import type {
  ElegibilidadeDevolucao,
  MetodoDevolucao,
  MotivoDevolucao,
  ResolucaoDevolucao,
  ResultadoSolicitacao,
} from "@/types/devolucao";
import { haptic } from "@/utils/haptic";

interface SolicitarDevolucaoSheetProps {
  readonly aberto: boolean;
  readonly onAbertoMudou: (aberto: boolean) => void;
  readonly elegibilidade: ElegibilidadeDevolucao;
  readonly elegibilidadeDesatualizada?: DevolucaoDoCliente["elegibilidadeDesatualizada"];
  readonly recarregarElegibilidade?: () => Promise<void>;
  /**
   * Pedido da folha. Com ele (e a conta em `userId`), o rascunho fica guardado
   * na aba (`src/lib/rascunho-da-devolucao.ts`) e a folha reabre preenchida se
   * o celular descartar a aba enquanto a cliente escolhe as fotos. Sem ele, a
   * folha funciona como sempre, só na memória.
   */
  readonly orderId?: string;
  readonly userId: string;
  readonly enderecoDaLoja: string | null;
  readonly horarioDaLoja: string | null;
  readonly solicitar: (
    dados: DadosDaSolicitacao,
  ) => Promise<Desfecho<ResultadoSolicitacao>>;
  readonly enviarFoto: (
    arquivo: File,
    userId: string,
  ) => Promise<Desfecho<string>>;
  /** Apaga fotos já enviadas que não vão ser usadas (melhor esforço). */
  readonly descartarFotos?: (caminhos: readonly string[]) => Promise<void>;
  /**
   * Cor/tamanho de cada linha do pedido ("Cor Azul · Tamanho P"), por
   * `order_item_id`. A elegibilidade do servidor não traz a variação; sem isto
   * duas linhas do mesmo produto aparecem idênticas. Opcional: sem o mapa (ou
   * sem a linha nele), a folha mostra só o nome, como sempre.
   */
  readonly rotulosDosItens?: Readonly<Record<string, string>>;
  /**
   * O pedido teve desconto (cupom). O preço de cada item da elegibilidade já
   * vem com o desconto e arredondado por unidade, e o servidor fecha o valor
   * da devolução com o proporcional acumulado (20261405400000): a soma daqui
   * pode diferir alguns centavos do que ele grava. Com desconto, a revisão diz
   * "valor estimado" e explica; sem (ou sem a informação), nada muda.
   */
  readonly pedidoComDesconto?: boolean;
  /**
   * Frete que a cliente pagou no pedido, em reais. A revisão só promete o
   * frete de volta quando ele existiu (> 0): retirada na loja e frete grátis
   * (R$ 0) não têm frete a devolver, e sem o valor a folha não promete nada.
   */
  readonly freteDoPedido?: number;
}

type Passo = 1 | 2 | 3 | 4;

/** O que há a perder ao fechar a folha: nada, o que ela preencheu, ou um
 * pedido que já está sendo enviado (esse não se descarta: já está em voo). */
type EstadoDoRascunho = "nenhum" | "preenchido" | "enviando";

const TITULO_DO_PASSO = new Map<Passo, string>([
  [1, "O que vai voltar?"],
  [2, "Por que vai devolver?"],
  [3, "Como resolver"],
  [4, "Confira e confirme"],
]);

interface FotoEscolhida {
  chave: string;
  arquivo: File;
  previa: string;
  /** Caminho no bucket depois de enviada (reenvio não sobe de novo). */
  caminho: string | null;
}

const previaDe = (arquivo: File) =>
  typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
    ? URL.createObjectURL(arquivo)
    : "";

/**
 * Prepara e valida a foto (mesmas regras de `enviarFoto`, que segue conferindo
 * ao enviar). Quando chega HEIC/HEIF (iPhone), tenta decodificar e converter
 * para JPEG no aparelho; se o aparelho não decodificar HEIC (Android), mantém
 * a recusa amigável atual e nunca deixa o HEIC cru seguir.
 */
async function prepararFotoDaDevolucao(
  arquivo: File,
): Promise<
  { arquivo: File; recusa: null } | { arquivo: null; recusa: string }
> {
  let pronta = arquivo;
  let jaDecodificada = false;
  if (ehHeic(arquivo)) {
    const convertida = await converterHeicParaJpeg(arquivo);
    if (!convertida) {
      return {
        arquivo: null,
        recusa: `A foto "${arquivo.name}" não é JPG, PNG ou WEBP. Escolha outra.`,
      };
    }
    pronta = convertida;
    jaDecodificada = true;
  }
  if (!TIPOS_DE_FOTO.includes(pronta.type)) {
    return {
      arquivo: null,
      recusa: `A foto "${arquivo.name}" não é JPG, PNG ou WEBP. Escolha outra.`,
    };
  }
  if (!jaDecodificada && !(await imagemAbre(pronta))) {
    return {
      arquivo: null,
      recusa: `A foto "${arquivo.name}" não abre neste aparelho. Escolha outra.`,
    };
  }
  if (
    pronta.size > TAMANHO_MAXIMO_DA_FOTO &&
    (await redimensionarImagem(pronta)).size > TAMANHO_MAXIMO_DA_FOTO
  ) {
    return {
      arquivo: null,
      recusa: `A foto "${arquivo.name}" passa de 5 MB. Escolha uma menor.`,
    };
  }
  return { arquivo: pronta, recusa: null };
}

const soltarPrevia = (previa: string) => {
  if (previa && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(previa);
  }
};

/**
 * Pedido de devolução/troca do cliente: folha de baixo no celular, diálogo
 * centralizado a partir de 640px. Quatro passos — itens, motivo (+ fotos),
 * resolução e forma de devolver, revisão com a nota legal — e a tela de
 * protocolo (Decreto 7.962/2013: confirmação imediata, no mesmo canal).
 *
 * O que a tela oferece é o espelho do que a RPC aceita (`src/lib/devolucao`);
 * quando mesmo assim ela recusa, a mensagem do servidor aparece como veio.
 */
export function SolicitarDevolucaoSheet(props: SolicitarDevolucaoSheetProps) {
  const { aberto, onAbertoMudou, orderId, userId } = props;
  const podeSolicitar = props.elegibilidade.pode;
  // A aba voltou de um descarte (ou recarregou) com um rascunho DESTA conta e
  // DESTE pedido: a folha reabre e o fluxo o restaura. Se o pedido não aceita
  // mais devolução (já existe uma em andamento, o prazo acabou), o rascunho
  // não serve para nada e sai. Uma conferência por pedido e conta.
  const rascunhoConferidoRef = useRef<string | null>(null);
  useEffect(() => {
    if (!orderId) return;
    const quem = `${userId}:${orderId}`;
    if (rascunhoConferidoRef.current === quem) return;
    rascunhoConferidoRef.current = quem;
    const armazenamento = sessionStorageSeguro();
    if (!lerRascunhoDaDevolucao(armazenamento, userId, orderId)) return;
    if (!podeSolicitar) {
      limparRascunhoDaDevolucao(armazenamento, userId, orderId);
      return;
    }
    onAbertoMudou(true);
  }, [orderId, userId, podeSolicitar, onAbertoMudou]);
  const origemRef = useRef<HTMLElement | null>(null);
  // O conteúdo da folha é desmontado ao fechar: o que a cliente preencheu some
  // junto. Quem sabe se há algo preenchido é o fluxo (ele avisa por esta ref);
  // aqui, por toque fora, Esc ou X, fechar com rascunho vira uma pergunta.
  const rascunhoRef = useRef<EstadoDoRascunho>("nenhum");
  const [pergunta, setPergunta] = useState<EstadoDoRascunho>("nenhum");
  const botaoDeContinuarRef = useRef<HTMLButtonElement>(null);
  const focoAnteriorRef = useRef<HTMLElement | null>(null);
  // O teclado do celular se SOBREPÕE à página: a folha sobe acima dele e cabe
  // na área visível, para o "Continuar" do rodapé não ficar escondido. Vai por
  // variável CSS lida só nas classes do celular. Com teclado aberto o modo
  // centralizado `sm:` é adiado para `lg:` — senão, no celular deitado
  // (>= 640px), `sm:bottom-auto` e `sm:max-h-[85dvh]` anulavam a subida.
  const { altura: teclado, alturaVisivel } = useAlturaDoTeclado();
  // Ao focar a caixa de texto, traz ela à vista dentro do corpo que rola (o
  // teclado leva um tempo para abrir: o segundo efeito refaz a rolagem).
  useEffect(() => {
    if (!aberto) return;
    let timer: number | undefined;
    const aoFocar = (evento: FocusEvent) => {
      const alvo = evento.target;
      if (!(alvo instanceof HTMLElement) || alvo.tagName !== "TEXTAREA") return;
      if (!alvo.closest('[data-testid="folha-devolucao"]')) return;
      window.clearTimeout(timer);
      // `?.`: o jsdom dos testes não tem a função.
      timer = window.setTimeout(
        () => alvo.scrollIntoView?.({ block: "nearest" }),
        150,
      );
    };
    document.addEventListener("focusin", aoFocar);
    return () => {
      document.removeEventListener("focusin", aoFocar);
      window.clearTimeout(timer);
    };
  }, [aberto]);
  useEffect(() => {
    if (!aberto || teclado === 0) return;
    const ativo = document.activeElement;
    if (!(ativo instanceof HTMLElement) || ativo.tagName !== "TEXTAREA") return;
    if (!ativo.closest('[data-testid="folha-devolucao"]')) return;
    ativo.scrollIntoView?.({ block: "nearest" });
  }, [aberto, teclado]);
  const pedirParaMudar = (abrir: boolean) => {
    if (!abrir && rascunhoRef.current !== "nenhum") {
      if (pergunta === "nenhum") {
        focoAnteriorRef.current =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
      }
      setPergunta(rascunhoRef.current);
      return;
    }
    onAbertoMudou(abrir);
  };
  // O fluxo informa o que há a perder. Se a pergunta "estamos enviando" está
  // na tela e o envio termina, ela some sozinha e deixa ver o resultado.
  const aoMudarRascunho = useCallback((estado: EstadoDoRascunho) => {
    rascunhoRef.current = estado;
    setPergunta((atual) =>
      atual === "enviando" && estado !== "enviando" ? "nenhum" : atual,
    );
  }, []);
  const continuarNaFolha = () => {
    setPergunta("nenhum");
  };
  // O Voltar do aparelho faz o MESMO que o botão de fechar: sem rascunho fecha
  // a folha; com rascunho faz a pergunta e a folha continua aberta (`false`
  // devolve a entrada que o Voltar consumiu). Com a pergunta na tela, Voltar é
  // "Continuar preenchendo".
  useVoltarFechaAFolha(aberto, () => {
    if (pergunta !== "nenhum") {
      continuarNaFolha();
      return false;
    }
    const vaiPerguntar = rascunhoRef.current !== "nenhum";
    pedirParaMudar(false);
    return !vaiPerguntar;
  });
  // A pergunta aparece DENTRO da folha (não em portal): o AlertDialog fica em
  // z-50 e a folha em z-[130], e o guardião do clique pós-fecho do sheet.tsx
  // engole o clique de quem está fora do conteúdo — lá a tela travava.
  useEffect(() => {
    if (pergunta !== "nenhum") {
      botaoDeContinuarRef.current?.focus();
    } else {
      focoAnteriorRef.current?.focus();
      focoAnteriorRef.current = null;
    }
  }, [pergunta]);
  return (
    <Sheet open={aberto} onOpenChange={pedirParaMudar}>
      <SheetContent
        onOpenAutoFocus={() => {
          origemRef.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
        }}
        onCloseAutoFocus={(evento) => {
          if (!origemRef.current?.isConnected) return;
          evento.preventDefault();
          origemRef.current.focus();
        }}
        side="bottom"
        gavetaNoComputador={false}
        data-testid="folha-devolucao"
        // Esc dentro da pergunta volta a preencher, em vez de pedir de novo.
        onEscapeKeyDown={(evento) => {
          if (pergunta !== "nenhum") {
            evento.preventDefault();
            continuarNaFolha();
          }
        }}
        style={
          teclado > 0
            ? ({
                "--teclado-da-folha": `${teclado}px`,
                "--altura-da-folha": `calc(${alturaVisivel}px - 1rem)`,
              } as CSSProperties)
            : undefined
        }
        className={cn(
          "bottom-[var(--teclado-da-folha,0px)] mx-auto flex max-h-[min(92dvh,var(--altura-da-folha,92dvh))] flex-col gap-0 rounded-t-3xl bg-background p-0 text-foreground",
          teclado === 0
            ? "sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[85dvh] sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:border sm:data-[state=closed]:slide-out-to-left-1/2 sm:data-[state=open]:slide-in-from-left-1/2"
            : "lg:inset-x-auto lg:bottom-auto lg:left-1/2 lg:top-1/2 lg:max-h-[85dvh] lg:w-full lg:max-w-lg lg:-translate-x-1/2 lg:-translate-y-1/2 lg:rounded-3xl lg:border lg:data-[state=closed]:slide-out-to-left-1/2 lg:data-[state=open]:slide-in-from-left-1/2",
        )}
      >
        {/* `contents`: não muda o layout; `inert` tira o fluxo do toque, do
            foco e do leitor de tela enquanto a pergunta está por cima. */}
        <div className="contents" inert={pergunta !== "nenhum"}>
          <FluxoDaDevolucao {...props} aoMudarRascunho={aoMudarRascunho} />
        </div>
        {pergunta !== "nenhum" && (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="descartar-devolucao-titulo"
            aria-describedby="descartar-devolucao-texto"
            data-testid="descartar-devolucao"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-5 rounded-[inherit] bg-background p-6 text-center"
          >
            <div className="space-y-2">
              <h2
                id="descartar-devolucao-titulo"
                className="text-lg font-black tracking-tight text-foreground"
              >
                {pergunta === "enviando"
                  ? "Estamos enviando o seu pedido"
                  : "Descartar o que você preencheu?"}
              </h2>
              <p
                id="descartar-devolucao-texto"
                className="text-sm text-foreground/70"
              >
                {pergunta === "enviando"
                  ? "Aguarde um instante: o pedido já está sendo registrado. Quando terminar, você vê o protocolo aqui."
                  : "Se sair agora, o que você marcou e escreveu neste pedido, e as fotos escolhidas, serão perdidos."}
              </p>
            </div>
            <div className="flex w-full max-w-xs flex-col gap-2">
              <button
                ref={botaoDeContinuarRef}
                type="button"
                onClick={continuarNaFolha}
                className="h-12 rounded-2xl bg-primary text-sm font-bold text-primary-foreground"
              >
                {pergunta === "enviando" ? "Aguardar" : "Continuar preenchendo"}
              </button>
              {pergunta === "preenchido" && (
                <button
                  type="button"
                  onClick={() => {
                    rascunhoRef.current = "nenhum";
                    if (orderId) {
                      limparRascunhoDaDevolucao(
                        sessionStorageSeguro(),
                        userId,
                        orderId,
                      );
                    }
                    setPergunta("nenhum");
                    onAbertoMudou(false);
                  }}
                  className="h-12 rounded-2xl border border-border text-sm font-bold text-red-600 dark:text-red-400"
                >
                  Descartar
                </button>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

const AVISO_DE_FOTOS_PERDIDAS =
  "O app recarregou e as fotos não ficam guardadas. Escolha as fotos de novo.";

interface InicioDoFluxo {
  passo: Passo;
  marcados: ReadonlyMap<string, number>;
  motivo: MotivoDevolucao | null;
  detalhe: string;
  resolucao: ResolucaoDevolucao | null;
  metodo: MetodoDevolucao | null;
  fotosPerdidas: number;
}

/**
 * Como a folha começa: do zero, ou do rascunho que a aba guardou. O rascunho é
 * conferido com a elegibilidade de AGORA (item que não pode mais voltar, forma
 * de devolver que saiu, motivo cujo prazo venceu) e a folha recua até o
 * primeiro passo que não passaria no "Continuar" — com as fotos perdidas, no
 * máximo o passo das fotos, para a cliente ver o aviso e escolher de novo.
 */
function inicioDoFluxo(
  elegibilidade: ElegibilidadeDevolucao,
  rascunho: RascunhoDaDevolucao | null,
): InicioDoFluxo {
  const { itens, janelas, politica, prazos, metodos } = elegibilidade;
  const disponiveis = itens.filter((item) => item.disponivel > 0);
  // Um item só, com uma unidade: já vem marcado — é o caso mais comum.
  const unico = disponiveis.length === 1 ? disponiveis[0] : null;
  const marcadosPadrao = new Map(
    unico && unico.disponivel === 1 ? [[unico.order_item_id, 1]] : [],
  );
  const metodoPadrao = metodos.length === 1 ? metodos[0] : null;
  if (!rascunho) {
    return {
      passo: 1,
      marcados: marcadosPadrao,
      motivo: null,
      detalhe: "",
      resolucao: null,
      metodo: metodoPadrao,
      fotosPerdidas: 0,
    };
  }
  const marcados = new Map(rascunho.itens);
  const metodo =
    rascunho.metodo && metodos.includes(rascunho.metodo)
      ? rascunho.metodo
      : metodoPadrao;
  const { motivo, detalhe, resolucao } = rascunho;
  const ateOnde: Passo = erroDosItens(selecaoPossivel(itens, marcados))
    ? 1
    : erroDoMotivo({
          motivo,
          detalhe,
          quantidadeDeFotos: 0,
          janelas,
          prazos,
          politica,
        })
      ? 2
      : erroDaResolucao({
            resolucao,
            metodo,
            permitidas: resolucoesPermitidas(motivo, janelas, politica),
            metodos,
          })
        ? 3
        : 4;
  const passo = Math.min(
    rascunho.passo,
    ateOnde,
    rascunho.fotos > 0 ? 2 : 4,
  ) as Passo;
  return {
    passo,
    marcados,
    motivo,
    detalhe,
    resolucao,
    metodo,
    fotosPerdidas: rascunho.fotos,
  };
}

function FluxoDaDevolucao({
  onAbertoMudou,
  elegibilidade,
  elegibilidadeDesatualizada,
  recarregarElegibilidade,
  orderId,
  userId,
  enderecoDaLoja,
  horarioDaLoja,
  solicitar,
  enviarFoto,
  descartarFotos,
  rotulosDosItens,
  pedidoComDesconto = false,
  freteDoPedido,
  aoMudarRascunho,
}: SolicitarDevolucaoSheetProps & {
  readonly aoMudarRascunho: (estado: EstadoDoRascunho) => void;
}) {
  const { itens, janelas, politica, prazos, metodos } = elegibilidade;
  const textoDaPolitica = politica.texto_politica?.trim();
  const itensDisponiveis = itens.filter((item) => item.disponivel > 0);

  // Lido UMA vez, ao abrir: o rascunho que a aba guardou para esta conta e
  // este pedido (a folha reabre sozinha quando ele existe).
  const [inicio] = useState(() =>
    inicioDoFluxo(
      elegibilidade,
      orderId
        ? lerRascunhoDaDevolucao(sessionStorageSeguro(), userId, orderId)
        : null,
    ),
  );
  const [passo, setPasso] = useState<Passo>(inicio.passo);
  // "Confirmar devolução" nasce no lugar do "Continuar", sob o dedo.
  const toqueCedo = useCarenciaDeToque(passo);
  // Texto da região de status só para leitor de tela: troca de passo e foto
  // adicionada não mudam o foco, então ninguém as ouviria.
  const [anuncio, setAnuncio] = useState("");
  const [avisoSemTrocaVisto, setAvisoSemTrocaVisto] = useState<string | null>(
    null,
  );
  const [marcados, setMarcados] = useState<ReadonlyMap<string, number>>(
    inicio.marcados,
  );
  // O que vale é o marcado conferido com a disponibilidade de AGORA: item que
  // sumiu da lista (outra devolução consumiu) não fica preso, invisível, no
  // resumo e no envio — é o que a cliente vê que vai.
  const selecao = selecaoPossivel(itens, marcados);
  const [motivo, setMotivo] = useState<MotivoDevolucao | null>(inicio.motivo);
  const [detalhe, setDetalhe] = useState(inicio.detalhe);
  const [fotos, setFotos] = useState<FotoEscolhida[]>([]);
  // Duas conferências podem acabar antes do mesmo redesenho. A reserva de
  // vagas é síncrona, sem colocar avisos no atualizador de estado do React.
  const chavesDasFotos = useRef(new Set<string>());
  const [resolucao, setResolucao] = useState<ResolucaoDevolucao | null>(
    inicio.resolucao,
  );
  const [metodo, setMetodo] = useState<MetodoDevolucao | null>(inicio.metodo);
  const [erro, setErro] = useState<string | null>(
    inicio.fotosPerdidas > 0 ? AVISO_DE_FOTOS_PERDIDAS : null,
  );
  const [enviando, setEnviando] = useState(false);
  const [progresso, setProgresso] = useState("");
  // Fotos escolhidas que ainda estão sendo conferidas (o ref espelha o valor
  // atual para `confirmar`, que pode rodar antes do React redesenhar).
  const [preparando, setPreparando] = useState(0);
  const preparandoRef = useRef(0);
  const [resultado, setResultado] = useState<ResultadoSolicitacao | null>(null);
  const entradaDeFotoRef = useRef<HTMLInputElement>(null);
  const areaRolavelRef = useRef<HTMLDivElement>(null);
  const avisoRef = useRef<HTMLParagraphElement>(null);
  const fotosRef = useRef(fotos);

  // A área rolável é a MESMA nos 4 passos e guarda a posição: cada passo novo
  // (indo ou voltando) começa do topo.
  useEffect(() => {
    if (passo && areaRolavelRef.current) areaRolavelRef.current.scrollTop = 0;
  }, [passo]);
  // O aviso é o último filho da área rolável e some para baixo da dobra: ao
  // surgir (ou mudar o texto), rola até ele e leva o foco, menos quando a
  // pessoa está digitando num campo (não rouba o teclado).
  useEffect(() => {
    const aviso = avisoRef.current;
    if (!erro || !aviso) return;
    const reduzir =
      typeof globalThis.matchMedia === "function" &&
      globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
    aviso.scrollIntoView?.({
      block: "nearest",
      behavior: reduzir ? "auto" : "smooth",
    });
    const ativo = document.activeElement;
    const digitando =
      ativo instanceof HTMLInputElement
        ? ativo.type !== "radio" && ativo.type !== "checkbox"
        : ativo instanceof HTMLTextAreaElement;
    if (!digitando) aviso.focus({ preventScroll: true });
  }, [erro]);

  useEffect(() => {
    fotosRef.current = fotos;
  }, [fotos]);
  // Fotos que subiram e não foram usadas viram lixo no bucket. Duas guardas:
  // (1) se a solicitação foi aceita, as fotos são da devolução e ficam;
  // (2) se a tela fecha com o envio EM ANDAMENTO, não se apaga nada na hora: a
  // solicitação pode estar gravando justamente esses caminhos. Quando o envio
  // termina (`finally` de `confirmar`) com a tela já fechada e sem aceite, a
  // limpeza é feita ali. Se a RPC gravou mesmo assim e a resposta se perdeu, a
  // política de DELETE do banco recusa apagar foto que uma devolução usa.
  const concluidoRef = useRef(false);
  const enviandoRef = useRef(false);
  const desmontadaRef = useRef(false);
  const descartarRef = useRef(descartarFotos);
  useEffect(() => {
    descartarRef.current = descartarFotos;
  }, [descartarFotos]);
  // As prévias são URLs de objeto: soltam a memória quando a folha fecha.
  useEffect(() => {
    // O StrictMode desmonta e remonta de mentira em dev: reabre a flag.
    desmontadaRef.current = false;
    return () => {
      desmontadaRef.current = true;
      for (const foto of fotosRef.current) soltarPrevia(foto.previa);
      if (concluidoRef.current || enviandoRef.current) return;
      const enviadas = fotosRef.current.flatMap((f) =>
        f.caminho ? [f.caminho] : [],
      );
      if (enviadas.length > 0) void descartarRef.current?.(enviadas);
    };
  }, []);

  // Há algo a perder? Item marcado além do que já vinha marcado, motivo,
  // texto, fotos ou resolução (desmarcar o que já vinha marcado não é
  // trabalho). Pedido já aceito (protocolo na tela) não tem o que perder, e
  // pedido em envio não se descarta: já está em voo.
  // A base é o que a folha marca SOZINHA (nunca o rascunho restaurado: o que
  // a cliente marcou antes de a aba recarregar continua sendo trabalho dela).
  const selecaoInicialRef = useRef<ReadonlyMap<string, number> | null>(null);
  if (selecaoInicialRef.current === null) {
    selecaoInicialRef.current = selecaoPossivel(
      itens,
      inicioDoFluxo(elegibilidade, null).marcados,
    );
  }
  const selecaoMudou = Array.from(selecao).some(
    ([id, qtd]) => selecaoInicialRef.current?.get(id) !== qtd,
  );
  const temRascunho =
    selecaoMudou ||
    motivo !== null ||
    detalhe.trim() !== "" ||
    fotos.length > 0 ||
    resolucao !== null;
  const estadoDoRascunho: EstadoDoRascunho = resultado
    ? "nenhum"
    : enviando
      ? "enviando"
      : temRascunho
        ? "preenchido"
        : "nenhum";
  useEffect(() => {
    aoMudarRascunho(estadoDoRascunho);
    return () => aoMudarRascunho("nenhum");
  }, [estadoDoRascunho, aoMudarRascunho]);
  // Texto, motivo ou foto escolhida só existem nesta folha: recarregar o app
  // (atualização obrigatória, ao ir para segundo plano) apagaria tudo. A
  // atualização espera enquanto houver rascunho ou envio em curso.
  useEffect(() => {
    if (estadoDoRascunho === "nenhum") return;
    return marcarOperacaoSensivel("rascunho-de-devolucao");
  }, [estadoDoRascunho]);
  // F5, recarregar ou fechar a aba também apagam o rascunho (fotos e texto não
  // vão para o armazenamento): enquanto houver algo a perder, o navegador pede
  // confirmação. Pedido aceito, descartado ou folha fechada: sem aviso.
  useEffect(() => {
    if (estadoDoRascunho === "nenhum") return;
    const avisarAntesDeSair = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", avisarAntesDeSair);
    return () => window.removeEventListener("beforeunload", avisarAntesDeSair);
  }, [estadoDoRascunho]);
  // O celular pode DESCARTAR a aba enquanto a câmera/galeria está aberta, e aí
  // nem o aviso acima aparece: ao voltar, a página recarrega. O rascunho (sem
  // as fotos) fica guardado na aba a cada mudança e a folha reabre com ele.
  // Pedido aceito ou nada a perder: sai do armazenamento. O envio recusado
  // mantém (a cliente ainda vai tentar de novo).
  useEffect(() => {
    if (!orderId) return;
    const armazenamento = sessionStorageSeguro();
    if (resultado || !temRascunho) {
      limparRascunhoDaDevolucao(armazenamento, userId, orderId);
      return;
    }
    salvarRascunhoDaDevolucao(armazenamento, userId, orderId, {
      passo,
      itens: Array.from(selecaoPossivel(itens, marcados)),
      motivo,
      detalhe,
      resolucao,
      metodo,
      fotos: fotos.length,
    });
  }, [
    orderId,
    userId,
    resultado,
    temRascunho,
    passo,
    itens,
    marcados,
    motivo,
    detalhe,
    resolucao,
    metodo,
    fotos.length,
  ]);

  const tipo = motivo ? tipoPrevisto(motivo, janelas) : null;
  const bloqueioDaDevolucao = elegibilidade.pode
    ? null
    : (elegibilidade.motivo_bloqueio ??
      "Devolução ou troca indisponível para este pedido.");
  const bloqueioDoMotivo =
    motivo && !tipo ? porqueMotivoIndisponivel(motivo, prazos) : null;
  const permitidas = resolucoesPermitidas(motivo, janelas, politica);
  const exigeFotos = fotosObrigatorias(motivo, politica);
  // A troca de política recusa no banco o item de categoria "sem troca": a
  // cliente fica sabendo aqui, antes de preencher o resto.
  const avisoSemTroca = avisoDasCategoriasSemTroca(tipo, politica);
  // A resposta não diz a categoria de cada item. Se a regra mudou enquanto
  // ela revisava, mostra a restrição na escolha de novo, sem apagar o rascunho
  // nem impedir para sempre trocas de itens de outras categorias.
  if (
    passo === 4 &&
    avisoSemTroca &&
    avisoSemTroca !== avisoSemTrocaVisto &&
    !elegibilidadeDesatualizada &&
    !enviando &&
    !resultado
  ) {
    setPasso(2);
  }
  const avisoDeLeitura =
    elegibilidadeDesatualizada === "falha"
      ? AVISO_FALHA_LEITURA_DEVOLUCAO
      : elegibilidadeDesatualizada === "conferindo"
        ? "Conferindo o prazo de devolução…"
        : null;
  const valor = valorDaSelecao(itens, selecao);
  const enderecoParaEntregar = enderecoParaDevolver(politica, enderecoDaLoja);

  // Motivo novo pode tirar do ar a resolução já escolhida (ex.: troca de
  // política não aceita reembolso) — a escolha velha não pode sobreviver.
  const resolucaoValida =
    resolucao && permitidas.includes(resolucao) ? resolucao : null;
  const bloqueioDaResolucao =
    passo === 4 && resolucao && !resolucaoValida
      ? "A solução escolhida não está mais disponível. Volte para escolher outra."
      : null;
  const aviso =
    avisoDeLeitura ??
    bloqueioDaDevolucao ??
    bloqueioDoMotivo ??
    bloqueioDaResolucao ??
    erro;
  // O frete é dinheiro: o servidor só o devolve quando a solução é o
  // reembolso (troca e vale não geram `order_refunds`).
  const comFrete =
    resolucaoValida === "reembolso" && devolveFreteDeIda(tipo, itens, selecao);

  function erroDoPasso(p: Passo): string | null {
    if (p === 1) return erroDosItens(selecao);
    if (p === 2) {
      return erroDoMotivo({
        motivo,
        detalhe,
        quantidadeDeFotos: fotos.length,
        janelas,
        prazos,
        politica,
      });
    }
    if (p === 3) {
      return erroDaResolucao({
        resolucao: resolucaoValida,
        metodo,
        permitidas,
        metodos,
      });
    }
    return null;
  }

  function avancar() {
    if (elegibilidadeDesatualizada) return;
    const problema = erroDoPasso(passo);
    setErro(problema);
    if (problema) {
      haptic.light();
      return;
    }
    if (passo === 2) setAvisoSemTrocaVisto(avisoSemTroca);
    if (passo < 4) irParaOPasso((passo + 1) as Passo);
  }

  function irParaOPasso(novo: Passo) {
    setPasso(novo);
    setAnuncio(`Passo ${novo} de 4: ${TITULO_DO_PASSO.get(novo)}`);
  }

  function voltar() {
    setErro(null);
    if (passo > 1) irParaOPasso((passo - 1) as Passo);
  }

  function mudarQuantidade(orderItemId: string, qtd: number) {
    setMarcados((antes) => {
      const proxima = new Map(selecaoPossivel(itens, antes));
      if (qtd <= 0) proxima.delete(orderItemId);
      else proxima.set(orderItemId, qtd);
      return proxima;
    });
    setErro(null);
  }

  async function adicionarFotos(lista: FileList | null) {
    if (!lista || lista.length === 0) return;
    const escolhidas = Array.from(lista);
    if (entradaDeFotoRef.current) entradaDeFotoRef.current.value = "";
    const vagas = () => MAXIMO_DE_FOTOS - chavesDasFotos.current.size;
    // Conferir a foto demora: até ela entrar na lista, confirmar mandaria o
    // pedido sem ela. O contador sobe aqui e só desce no `finally`, depois do
    // `setFotos` (os dois entram no mesmo lote e o botão não pisca liberado).
    preparandoRef.current += 1;
    setPreparando(preparandoRef.current);
    try {
      // A foto ruim é barrada aqui, com o nome dela; as outras da escolha entram.
      const aceitas: File[] = [];
      let conferidas = 0;
      for (const arquivo of escolhidas) {
        if (desmontadaRef.current) return;
        if (aceitas.length >= vagas()) break;
        const preparada = await prepararFotoDaDevolucao(arquivo);
        conferidas += 1;
        if (preparada.recusa !== null) toast.error(preparada.recusa);
        else aceitas.push(preparada.arquivo);
      }
      if (desmontadaRef.current) return;
      const novas = aceitas.slice(0, vagas()).map((arquivo) => ({
        chave: `${arquivo.name}-${arquivo.size}-${Math.random()}`,
        arquivo,
        previa: previaDe(arquivo),
        caminho: null,
      }));
      for (const foto of novas) chavesDasFotos.current.add(foto.chave);
      setFotos((antes) => [...antes, ...novas]);
      if (novas.length > 0)
        setAnuncio(
          `Foto adicionada: ${chavesDasFotos.current.size} de ${MAXIMO_DE_FOTOS}.`,
        );
      const sobras =
        escolhidas.length - conferidas + aceitas.length - novas.length;
      if (sobras > 0) {
        toast.info(
          `${sobras} ${sobras === 1 ? "foto ficou" : "fotos ficaram"} de fora. Envie no máximo ${MAXIMO_DE_FOTOS} fotos.`,
        );
      }
      setErro(null);
    } finally {
      preparandoRef.current -= 1;
      setPreparando(preparandoRef.current);
    }
  }

  function removerFoto(chave: string) {
    if (!chavesDasFotos.current.delete(chave)) return;
    // Foto que já subiu e o cliente tirou da lista: apaga do bucket. Fora do
    // setState (o atualizador tem de ser puro; o React o roda duas vezes em dev).
    const jaEnviada = fotos.find((f) => f.chave === chave)?.caminho;
    if (jaEnviada) void descartarFotos?.([jaEnviada]);
    setAnuncio("");
    setFotos((antes) => {
      const alvo = antes.find((f) => f.chave === chave);
      if (alvo) soltarPrevia(alvo.previa);
      return antes.filter((f) => f.chave !== chave);
    });
  }

  async function confirmar() {
    if (
      elegibilidadeDesatualizada ||
      bloqueioDaDevolucao ||
      enviando ||
      enviandoRef.current ||
      preparandoRef.current > 0
    )
      return;
    if (!motivo || !resolucaoValida || !metodo) return;
    // Cinto e suspensório: o teto já é aplicado ao entrar na lista, mas o que
    // vai ao servidor é conferido de novo aqui (ele recusa mais de 6).
    if (fotos.length > MAXIMO_DE_FOTOS) {
      setErro(`Envie no máximo ${MAXIMO_DE_FOTOS} fotos.`);
      return;
    }
    enviandoRef.current = true;
    setEnviando(true);
    setErro(null);
    const caminhos: string[] = [];
    try {
      for (const [indice, foto] of fotos.entries()) {
        if (foto.caminho) {
          caminhos.push(foto.caminho);
          continue;
        }
        setProgresso(
          `Enviando ${fotos.length === 1 ? "foto" : "fotos"} (${indice + 1} de ${fotos.length})…`,
        );
        const envio = await enviarFoto(foto.arquivo, userId);
        if (!envio.ok) {
          setErro(envio.erro);
          return;
        }
        caminhos.push(envio.valor);
        setFotos((antes) =>
          antes.map((f) =>
            f.chave === foto.chave ? { ...f, caminho: envio.valor } : f,
          ),
        );
      }

      setProgresso("Registrando o pedido…");
      const desfecho = await solicitar({
        itens: Array.from(selecao.entries())
          .filter(([, qtd]) => qtd > 0)
          .map(([order_item_id, quantidade]) => ({
            order_item_id,
            quantidade,
          })),
        motivo,
        detalhe,
        resolucao: resolucaoValida,
        metodo,
        fotos: caminhos,
      });
      if (!desfecho.ok) {
        setErro(desfecho.erro);
        return;
      }
      haptic.medium();
      concluidoRef.current = true;
      setResultado(desfecho.valor);
    } finally {
      enviandoRef.current = false;
      // A tela fechou durante o envio e o pedido não foi aceito: a limpeza de
      // desmontagem se absteve (havia envio em andamento), então é feita aqui.
      if (desmontadaRef.current && !concluidoRef.current && caminhos.length > 0)
        void descartarRef.current?.(caminhos);
      setEnviando(false);
      setProgresso("");
    }
  }

  if (resultado) {
    return (
      <Sucesso resultado={resultado} onFechar={() => onAbertoMudou(false)} />
    );
  }

  return (
    <>
      <SheetHeader className="shrink-0 border-b border-border/50 px-5 pb-3 pr-12 pt-5">
        <p className="text-[11px] font-semibold text-muted-foreground">
          Devolução ou troca · Passo {passo} de 4
        </p>
        <SheetTitle className="text-lg font-black tracking-tight text-foreground">
          {TITULO_DO_PASSO.get(passo)}
        </SheetTitle>
        <SheetDescription className="sr-only">
          Pedido de devolução ou troca de produtos deste pedido.
        </SheetDescription>
        <p role="status" className="sr-only">
          {anuncio}
        </p>
        <div className="mt-1 flex gap-1" aria-hidden>
          {[1, 2, 3, 4].map((p) => (
            <span
              key={p}
              className={cn(
                "h-1 flex-1 rounded-full",
                p <= passo ? "bg-foreground" : "bg-border",
              )}
            />
          ))}
        </div>
      </SheetHeader>

      <div
        ref={areaRolavelRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4"
      >
        {passo === 1 && (
          <>
            <Prazos elegibilidade={elegibilidade} />
            <div className="space-y-2.5" data-testid="passo-itens">
              {itensDisponiveis.map((item) => {
                const qtd = selecao.get(item.order_item_id) ?? 0;
                const nome = item.product_name || "Produto";
                const variacao = rotulosDosItens?.[item.order_item_id];
                // Nome do botão para o leitor de tela: duas linhas do mesmo
                // produto só se distinguem pela variação.
                const nomeNoBotao = variacao ? `${nome} (${variacao})` : nome;
                return (
                  <div
                    key={item.order_item_id}
                    className={cn(
                      "flex flex-wrap items-center gap-3 rounded-2xl border p-3 transition-colors",
                      qtd > 0
                        ? "border-foreground bg-muted/50"
                        : "border-border/50 bg-background",
                    )}
                  >
                    <div className="size-14 shrink-0 overflow-hidden rounded-xl border border-border/50 bg-muted/50">
                      {item.image_url && (
                        <MiniaturaDoItemDevolvido
                          key={item.image_url}
                          url={item.image_url}
                          className="size-full object-cover"
                        />
                      )}
                    </div>
                    {/* Letra grande: o contador desce de linha antes de o nome
                        virar uma coluna de uma ou duas letras. */}
                    <div className="min-w-[min(100%,3.25rem)] flex-1">
                      <p className="line-clamp-2 break-words text-sm font-bold text-foreground">
                        {nome}
                      </p>
                      {variacao && (
                        <p
                          data-testid="variacao-do-item-elegivel"
                          className="break-words text-xs font-semibold text-foreground/80"
                        >
                          {variacao}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {formatarReais(item.valor_unitario)} · pode devolver{" "}
                        {item.disponivel}
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Diminuir ${nomeNoBotao}`}
                        disabled={qtd === 0}
                        onClick={() =>
                          mudarQuantidade(item.order_item_id, qtd - 1)
                        }
                        className="flex size-[min(2.75rem,17vw)] items-center justify-center rounded-xl border border-border text-foreground/80 transition-colors active:scale-95 disabled:opacity-40"
                      >
                        <Minus className="size-4" />
                      </button>
                      <span
                        className="w-6 text-center text-sm font-black tabular-nums"
                        aria-live="polite"
                      >
                        {qtd}
                      </span>
                      <button
                        type="button"
                        aria-label={`Aumentar ${nomeNoBotao}`}
                        disabled={qtd >= item.disponivel}
                        onClick={() =>
                          mudarQuantidade(item.order_item_id, qtd + 1)
                        }
                        className="flex size-[min(2.75rem,17vw)] items-center justify-center rounded-xl border border-border text-foreground/80 transition-colors active:scale-95 disabled:opacity-40"
                      >
                        <Plus className="size-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {passo === 2 && (
          <div className="space-y-4" data-testid="passo-motivo">
            {GRUPOS_DE_MOTIVO.map((grupo) => (
              <fieldset key={grupo.titulo} className="space-y-2">
                <legend className="mb-1 text-xs font-bold text-muted-foreground">
                  {grupo.titulo}
                </legend>
                {grupo.motivos.map((m) => {
                  const disponivel = tipoPrevisto(m, janelas) !== null;
                  return (
                    <OpcaoDeRadio
                      key={m}
                      nome="motivo"
                      valor={m}
                      marcado={motivo === m}
                      desabilitado={!disponivel}
                      titulo={rotuloMotivo(m)}
                      explicacao={
                        disponivel
                          ? undefined
                          : porqueMotivoIndisponivel(m, prazos)
                      }
                      onEscolher={() => {
                        setMotivo(m);
                        setErro(null);
                      }}
                    />
                  );
                })}
              </fieldset>
            ))}

            {avisoSemTroca && (
              <p
                data-testid="aviso-categorias-sem-troca"
                className="rounded-2xl bg-muted/50 p-3 text-xs leading-relaxed text-foreground/70"
              >
                {avisoSemTroca}
              </p>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="devolucao-detalhe"
                className="text-xs font-bold text-muted-foreground"
              >
                {motivo === "outro"
                  ? "Conte o que aconteceu"
                  : "Quer contar mais? (opcional)"}
              </label>
              <textarea
                id="devolucao-detalhe"
                value={detalhe}
                maxLength={1000}
                rows={3}
                onChange={(e) => setDetalhe(e.target.value)}
                placeholder="Ex.: a costura abriu na primeira lavagem."
                className="w-full rounded-2xl border border-border bg-background p-3 text-sm text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-foreground"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-muted-foreground">
                  Fotos{" "}
                  {exigeFotos ? (
                    <span className="text-red-700 dark:text-red-400">
                      (obrigatório para problema no produto)
                    </span>
                  ) : (
                    "(opcional)"
                  )}
                </p>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {fotos.length}/{MAXIMO_DE_FOTOS}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {fotos.map((foto, indice) => {
                  const qual =
                    fotos.length > 1 ? ` ${indice + 1} de ${fotos.length}` : "";
                  return (
                    <div
                      key={foto.chave}
                      className="relative aspect-square overflow-hidden rounded-xl border border-border/50 bg-muted"
                    >
                      {foto.previa && (
                        <img
                          src={foto.previa}
                          alt={`Foto escolhida${qual}`}
                          className="size-full object-cover"
                        />
                      )}
                      <button
                        type="button"
                        aria-label={`Remover foto${qual}`}
                        onClick={() => removerFoto(foto.chave)}
                        className="absolute right-0 top-0 flex size-11 items-center justify-center text-white"
                      >
                        <span className="flex size-8 items-center justify-center rounded-full bg-black/60">
                          <X className="size-4" />
                        </span>
                      </button>
                    </div>
                  );
                })}
                {fotos.length < MAXIMO_DE_FOTOS && (
                  <button
                    type="button"
                    onClick={() => entradaDeFotoRef.current?.click()}
                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-muted-foreground/30 text-xs font-bold text-foreground/70 transition-colors hover:border-muted-foreground/60 active:scale-95"
                  >
                    <Camera className="size-5" />
                    Adicionar
                  </button>
                )}
              </div>
              <input
                ref={entradaDeFotoRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                multiple
                data-testid="entrada-fotos-devolucao"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => void adicionarFotos(e.target.files)}
              />
            </div>
          </div>
        )}

        {passo === 3 && (
          <div className="space-y-5" data-testid="passo-resolucao">
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-bold text-muted-foreground">
                Como prefere resolver?
              </legend>
              {tipo === "troca" && (
                <p className="rounded-2xl bg-muted/50 p-3 text-xs leading-relaxed text-foreground/70">
                  {prazos.arrependimento_ate
                    ? "O prazo de arrependimento terminou. Você pode solicitar uma troca. Se a loja oferecer vale-troca, essa opção aparece abaixo."
                    : "Você pode solicitar uma troca. Se a loja oferecer vale-troca, essa opção aparece abaixo."}
                </p>
              )}
              {permitidas.map((r) => (
                <OpcaoDeRadio
                  key={r}
                  nome="resolucao"
                  valor={r}
                  marcado={resolucaoValida === r}
                  titulo={rotuloResolucao(r)}
                  explicacao={explicacaoResolucao(r)}
                  onEscolher={() => {
                    setResolucao(r);
                    setErro(null);
                  }}
                />
              ))}
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-bold text-muted-foreground">
                Como o produto volta para a loja?
              </legend>
              {metodos.map((m) => (
                <OpcaoDeRadio
                  key={m}
                  nome="metodo"
                  valor={m}
                  marcado={metodo === m}
                  titulo={rotuloMetodo(m)}
                  explicacao={explicacaoMetodo(m)}
                  onEscolher={() => {
                    setMetodo(m);
                    setErro(null);
                  }}
                >
                  {m === "envio_proprio" && (
                    <span className="mt-2 flex gap-2 rounded-xl bg-muted/50 p-2.5 text-xs text-foreground/70">
                      <MapPin className="mt-0.5 size-3.5 shrink-0" />
                      <span>
                        {enderecoParaEntregar
                          ? `Envie para: ${enderecoParaEntregar}`
                          : "Peça o endereço de envio à loja."}
                      </span>
                    </span>
                  )}
                  {m === "entrega_na_loja" &&
                    (enderecoParaEntregar || horarioDaLoja) && (
                      <span className="mt-2 flex gap-2 rounded-xl bg-muted/50 p-2.5 text-xs text-foreground/70">
                        <MapPin className="mt-0.5 size-3.5 shrink-0" />
                        <span>
                          {enderecoParaEntregar}
                          {enderecoParaEntregar && horarioDaLoja && <br />}
                          {horarioDaLoja && `Horário: ${horarioDaLoja}`}
                        </span>
                      </span>
                    )}
                </OpcaoDeRadio>
              ))}
            </fieldset>
          </div>
        )}

        {passo === 4 && motivo && (
          <div className="space-y-4" data-testid="passo-revisao">
            <div className="space-y-2 rounded-2xl border border-border/50 p-4">
              {itens
                .filter((item) => (selecao.get(item.order_item_id) ?? 0) > 0)
                .map((item) => (
                  <div
                    key={item.order_item_id}
                    className="flex justify-between gap-3 text-sm"
                  >
                    <span className="line-clamp-2 min-w-0 break-words text-foreground/80">
                      {selecao.get(item.order_item_id)}× {item.product_name}
                      {rotulosDosItens?.[item.order_item_id] && (
                        <span
                          data-testid="variacao-do-item-na-revisao"
                          className="block break-words text-xs text-muted-foreground"
                        >
                          {rotulosDosItens[item.order_item_id]}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-bold tabular-nums">
                      {formatarReais(
                        (selecao.get(item.order_item_id) ?? 0) *
                          item.valor_unitario,
                      )}
                    </span>
                  </div>
                ))}
              <div className="border-t border-dashed border-border pt-2">
                <LinhaDeRevisao rotulo="Motivo" valor={rotuloMotivo(motivo)} />
                {resolucaoValida && (
                  <LinhaDeRevisao
                    rotulo="Resolução"
                    valor={rotuloResolucao(resolucaoValida)}
                  />
                )}
                {metodo && (
                  <LinhaDeRevisao
                    rotulo="Devolução"
                    valor={rotuloMetodo(metodo)}
                  />
                )}
                {fotos.length > 0 && (
                  <LinhaDeRevisao
                    rotulo="Fotos"
                    valor={`${fotos.length} ${fotos.length === 1 ? "foto" : "fotos"}`}
                  />
                )}
                <LinhaDeRevisao
                  rotulo={
                    pedidoComDesconto
                      ? "Valor estimado dos itens"
                      : "Valor dos itens"
                  }
                  valor={formatarReais(valor)}
                />
                {pedidoComDesconto && (
                  <p className="pt-0.5 text-xs leading-relaxed text-muted-foreground">
                    Com o cupom, o valor final é calculado com o desconto
                    proporcional e pode variar alguns centavos.
                  </p>
                )}
              </div>
            </div>

            <NotaLegal
              tipo={tipo}
              comFrete={comFrete}
              freteDoPedido={freteDoPedido}
              prazoArrependimento={politica.prazo_arrependimento_dias}
              prazoAte={
                tipo === "arrependimento"
                  ? prazos.arrependimento_ate
                  : tipo === "vicio"
                    ? prazos.vicio_ate
                    : prazos.troca_ate
              }
            />

            {textoDaPolitica && (
              <details className="rounded-2xl bg-muted/50 p-3 text-xs text-foreground/70">
                <summary className="cursor-pointer font-bold text-foreground/80">
                  Ler a política de trocas da loja
                </summary>
                <p className="mt-2 whitespace-pre-line break-words leading-relaxed">
                  {textoDaPolitica}
                </p>
              </details>
            )}
          </div>
        )}

        {aviso && (
          <p
            ref={avisoRef}
            role="alert"
            tabIndex={-1}
            className="flex gap-2 rounded-2xl border border-red-100 bg-red-50 p-3 text-sm font-semibold text-red-700 outline-none"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            {aviso}
          </p>
        )}
        {elegibilidadeDesatualizada === "falha" && recarregarElegibilidade && (
          <button
            type="button"
            className="min-h-11 rounded-xl bg-muted px-3 text-sm font-semibold"
            onClick={() => void recarregarElegibilidade()}
          >
            Tentar de novo
          </button>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap gap-2 border-t border-border/50 bg-background px-5 pb-[calc(0.75rem+var(--safe-area-bottom,env(safe-area-inset-bottom,0px)))] pt-3">
        {passo > 1 && (
          <button
            type="button"
            onClick={voltar}
            disabled={enviando}
            className="flex h-[min(3rem,64px)] items-center justify-center gap-1 rounded-2xl border border-border px-[min(1rem,16px)] text-[length:min(0.875rem,5vw)] font-bold leading-[1.43] text-foreground/80 transition-all active:scale-95 disabled:opacity-50"
          >
            <ChevronLeft className="size-4" />
            Voltar
          </button>
        )}
        {passo < 4 ? (
          <button
            type="button"
            onClick={avancar}
            disabled={Boolean(
              elegibilidadeDesatualizada || bloqueioDaDevolucao,
            )}
            className="flex h-[min(3rem,64px)] flex-1 items-center justify-center rounded-2xl bg-primary text-[length:min(0.875rem,5vw)] font-bold leading-[1.43] text-primary-foreground transition-all active:scale-[0.98]"
          >
            Continuar
          </button>
        ) : (
          <button
            type="button"
            onClick={(evento) => {
              if (!toqueCedo(evento)) void confirmar();
            }}
            disabled={
              enviando ||
              preparando > 0 ||
              Boolean(
                elegibilidadeDesatualizada ||
                  bloqueioDaDevolucao ||
                  bloqueioDoMotivo ||
                  bloqueioDaResolucao,
              )
            }
            className="flex h-[min(3rem,64px)] flex-1 items-center justify-center gap-2 rounded-2xl bg-primary text-[length:min(0.875rem,5vw)] font-bold leading-[1.43] text-primary-foreground transition-all active:scale-[0.98] disabled:opacity-60"
          >
            {(enviando || preparando > 0) && (
              <Loader2 className="size-4 animate-spin" />
            )}
            {enviando
              ? progresso || "Enviando…"
              : preparando > 0
                ? "Preparando a foto…"
                : "Confirmar devolução"}
          </button>
        )}
      </div>
    </>
  );
}

function Prazos({
  elegibilidade,
}: Readonly<{ elegibilidade: ElegibilidadeDevolucao }>) {
  const { prazos, janelas, politica } = elegibilidade;
  const linhas: Array<{
    rotulo: string;
    ate: string;
    aberta: boolean;
    dataCurta?: boolean;
  }> = [];
  if (prazos.arrependimento_ate) {
    linhas.push({
      rotulo: `Desistir da compra (${politica.prazo_arrependimento_dias} dias)`,
      ate: prazos.arrependimento_ate,
      aberta: janelas.arrependimento,
    });
  }
  if (prazos.troca_ate) {
    linhas.push({
      rotulo: "Troca",
      ate: prazos.troca_ate,
      aberta: janelas.troca,
      dataCurta: true,
    });
  }
  if (prazos.vicio_ate) {
    linhas.push({
      rotulo: "Problema no produto",
      ate: prazos.vicio_ate,
      aberta: janelas.vicio,
    });
  }
  if (linhas.length === 0) return null;
  return (
    <ul className="space-y-1.5 rounded-2xl bg-muted/50 p-3" aria-label="Prazos">
      {linhas.map((linha) => (
        <li
          key={linha.rotulo}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs"
        >
          <span className="min-w-min flex-1 text-foreground/70">
            {linha.rotulo}
          </span>{" "}
          <time
            dateTime={linha.ate}
            className={cn(
              "ml-auto font-bold tabular-nums",
              linha.aberta
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-muted-foreground line-through",
            )}
          >
            até{" "}
            {linha.dataCurta
              ? formatarDiaDoPrazoCurto(linha.ate)
              : formatarDia(linha.ate)}
            {!linha.aberta && <span className="sr-only"> (encerrado)</span>}
          </time>
        </li>
      ))}
    </ul>
  );
}

function OpcaoDeRadio({
  nome,
  valor,
  marcado,
  desabilitado = false,
  titulo,
  explicacao,
  onEscolher,
  children,
}: Readonly<{
  nome: string;
  valor: string;
  marcado: boolean;
  desabilitado?: boolean;
  titulo: string;
  explicacao?: string;
  onEscolher: () => void;
  children?: ReactNode;
}>) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer gap-3 rounded-2xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-ring/20",
        marcado
          ? "border-foreground bg-muted/50"
          : "border-border/50 bg-background",
        desabilitado && "cursor-not-allowed opacity-50",
      )}
    >
      <input
        type="radio"
        name={nome}
        value={valor}
        checked={marcado}
        disabled={desabilitado}
        onChange={onEscolher}
        className="sr-only"
      />
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
          marcado
            ? "border-foreground bg-foreground text-background"
            : "border-muted-foreground/30",
        )}
      >
        {marcado && <Check className="size-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-foreground">
          {titulo}
        </span>
        {explicacao && (
          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
            {explicacao}
          </span>
        )}
        {children}
      </span>
    </label>
  );
}

function LinhaDeRevisao({
  rotulo,
  valor,
}: Readonly<{ rotulo: string; valor: string }>) {
  return (
    <div className="flex justify-between gap-3 py-0.5 text-sm">
      <span className="text-muted-foreground">{rotulo}</span>
      <span className="text-right font-semibold text-foreground">{valor}</span>
    </div>
  );
}

function NotaLegal({
  tipo,
  comFrete,
  freteDoPedido,
  prazoArrependimento,
  prazoAte,
}: Readonly<{
  tipo: ReturnType<typeof tipoPrevisto>;
  comFrete: boolean;
  freteDoPedido: number | undefined;
  prazoArrependimento: number;
  prazoAte: string | null;
}>) {
  const ate = prazoAte ? ` (até ${formatarDia(prazoAte)})` : "";
  let texto: string;
  if (tipo === "arrependimento") {
    texto = `Compra pela internet pode ser desfeita em até ${prazoArrependimento} dias da entrega, sem precisar explicar o motivo (Código de Defesa do Consumidor, art. 49)${ate}.`;
  } else if (tipo === "vicio") {
    texto = `Produto com problema tem garantia legal (Código de Defesa do Consumidor, arts. 18 e 26)${ate}: a loja confere e resolve com troca, reembolso ou vale.`;
  } else {
    texto = `Troca por tamanho ou gosto segue a política da loja${ate}.`;
  }
  // Frete R$ 0 (retirada, grátis) não tem o que devolver: nenhuma frase de
  // frete. Valor desconhecido com o pedido voltando inteiro: não promete.
  const fretePago = freteDoPedido !== undefined && freteDoPedido > 0;
  const semFrete = freteDoPedido === 0 || (comFrete && !fretePago);
  const frete =
    (tipo === "arrependimento" || tipo === "vicio") && !semFrete
      ? comFrete
        ? " Como o pedido inteiro é reembolsado, o frete que você pagou também é devolvido."
        : " O frete de ida só é devolvido quando o pedido inteiro é reembolsado; peça trocada ou que virou vale-troca não entra nessa conta."
      : "";
  return (
    <p className="rounded-2xl border border-emerald-100 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900">
      {texto}
      {frete}
    </p>
  );
}

function Sucesso({
  resultado,
  onFechar,
}: Readonly<{ resultado: ResultadoSolicitacao; onFechar: () => void }>) {
  async function copiar() {
    const ok = await copiarParaClipboard(resultado.protocolo);
    if (ok) toast.success("Protocolo copiado!");
    else toast.error("Não foi possível copiar. Anote o protocolo.");
  }
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto overscroll-contain px-6 pb-[calc(1.25rem+var(--safe-area-bottom,env(safe-area-inset-bottom,0px)))] pt-8 text-center"
      data-testid="devolucao-sucesso"
    >
      <div className="flex size-14 items-center justify-center rounded-full bg-emerald-50">
        <CheckCircle className="size-7 text-emerald-700" />
      </div>
      <SheetTitle className="text-xl font-black tracking-tight text-foreground">
        Pedido de devolução enviado
      </SheetTitle>
      <SheetDescription className="text-sm leading-relaxed text-foreground/70">
        Guarde o protocolo. A resposta da loja aparece aqui no pedido e nas suas
        notificações.
      </SheetDescription>
      <button
        type="button"
        onClick={() => void copiar()}
        className="mt-1 flex min-h-11 items-center gap-2 rounded-2xl border border-border bg-muted/50 px-4 py-2 font-mono text-lg font-black tracking-wider text-foreground"
        aria-label={`Copiar protocolo ${resultado.protocolo}`}
      >
        {resultado.protocolo}
        <Copy className="size-4 text-muted-foreground" />
      </button>
      <button
        type="button"
        onClick={onFechar}
        className="mt-3 flex h-12 w-full items-center justify-center rounded-2xl bg-primary text-sm font-bold text-primary-foreground transition-all active:scale-[0.98]"
      >
        Fechar
      </button>
    </div>
  );
}
