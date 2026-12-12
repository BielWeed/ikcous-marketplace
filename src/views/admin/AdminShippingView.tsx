import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AvisoDaLojaSemDados } from "@/components/admin/AvisoDaLojaSemDados";
import {
  normalizarNumeroMototaxi,
  numeroParaOCampo,
  soDigitos,
} from "@/components/admin/minha-loja/contato";
import { HistoricoCotacoesSection } from "@/components/admin/settings/HistoricoCotacoesCard";
import {
  type ConfigDoProvedor,
  NOME_DO_PROVEDOR,
  PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR,
  type ProvedorFrete,
  type SalvamentoDasTransportadoras,
  TransportadorasSection,
  emailDeContatoValido,
} from "@/components/admin/settings/TransportadorasCard";
import { EstrategiaNacionalBloco } from "@/components/admin/shipping/EstrategiaNacionalBloco";
import { FreteGratisBloco } from "@/components/admin/shipping/FreteGratisBloco";
import { FreteLocalBloco } from "@/components/admin/shipping/FreteLocalBloco";
import { FreteNacionalBloco } from "@/components/admin/shipping/FreteNacionalBloco";
import { PainelRecolhivel } from "@/components/admin/shipping/PainelRecolhivel";
import { PreviaDoFrete } from "@/components/admin/shipping/PreviaDoFrete";
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { lerContatoMototaxi, useMototaxi } from "@/hooks/useMototaxi";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  AVISO_DO_FRETE,
  transportadoraFicaSemPagamento,
  transportadoraVendeForaDaCidade,
} from "@/lib/aviso-transportadora-sem-pagamento";
import { erroDaFaixaDeCepLocal } from "@/lib/cep-local";
import { formatarCepDaLoja } from "@/lib/endereco-da-loja";
import {
  erroDoFormularioNacional,
  estrategiaTemAlcanceEditavel,
  resumoDaEstrategiaNacional,
} from "@/lib/estrategias-de-frete";
import { faixaDeCepReconhecida } from "@/lib/faixa-de-cep";
import {
  DIAS_DA_ENTREGA_PROPRIA_PADRAO,
  type ModoDaEntregaNaCidade,
  diasDaEntregaPropria,
  listaComRetirada,
  modoDaEntregaNaCidade,
  retiradaLigadaNaLista,
} from "@/lib/guarda-de-frete";
import {
  ENQUANTO_NAO_CONFIRMAR_A_ENTREGA,
  alcanceAoMudarOCepDaLoja,
  cepCompleto,
  confirmacaoAoSalvarAEntrega,
  resumoDoAlcance,
  textoDaEntregaAConfirmar,
} from "@/lib/loja-pronta";
import { usePagamentoPeloApp } from "@/lib/pagamento-pelo-app-no-painel";
import { ehConsultaSemResposta } from "@/lib/prazo-da-requisicao";
import {
  FRETE_GRATIS_SEMPRE,
  type PresetFreteGratis,
  presetDoConfig,
  valorDeFreteEmCentavos,
  valorDoPreset,
} from "@/lib/presets-de-frete-gratis";
import { reais, situacaoDaEntrega } from "@/lib/status-da-entrega";
import type { EstrategiaDeFreteNacional, StoreConfig, View } from "@/types";
import { haptic } from "@/utils/haptic";
import {
  AlertCircle,
  Check,
  Gift,
  HelpCircle,
  House,
  MapPin,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Truck,
} from "lucide-react";
import {
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import "./frete-desktop.css";
import "./ajustes-venda-desktop.css";

/**
 * O prazo digitado como número, ou o padrão (1) se o campo está vazio. Texto
 * fora de 0 a 30 nem entra no campo (`aceitarDias`), então aqui só sobra
 * vazio ou número válido — `diasDaEntregaPropria` é a rede de segurança.
 */
function diasDoTexto(texto: string): number {
  return texto.trim() === ""
    ? DIAS_DA_ENTREGA_PROPRIA_PADRAO
    : diasDaEntregaPropria(Number(texto));
}

/** Só inteiro de 0 a 30 (ou vazio, para quem apaga para digitar de novo). */
function aceitarDias(texto: string): boolean {
  return /^\d{0,2}$/.test(texto) && (texto === "" || Number(texto) <= 30);
}

// ── O formulário e o "retrato" do que ele tinha ao ser sincronizado ───────
// O Salvar manda SÓ o que a lojista mexeu NESTE aparelho: o que difere do
// retrato, que é sempre o ÚLTIMO CONFIG QUE A TELA CONHECEU DO BANCO (ao abrir,
// a cada config que chega, e o que o último Salvar gravou). Quem manda tudo
// regrava, com o valor velho que a tela ainda tem, o que OUTRO aparelho acabou
// de mudar — a loja ficava com a regra do último Salvar, sem aviso. A mesma
// régua (`camposLocaisMexidos`) vale na mesclagem e no Salvar: se divergissem,
// a tela mostraria uma coisa, o Salvar não mandaria nada e a loja cobraria outra.
interface FormularioLocal {
  preset: PresetFreteGratis;
  acimaDe: number;
  shippingCoverage: "local" | "national";
  localDeliveryFee: number;
  localCepRange: string;
  modo: ModoDaEntregaNaCidade;
  diasDaEntrega: string;
}
interface FormularioNacional {
  estrategia: EstrategiaDeFreteNacional;
  minimo: number;
  tipoDesconto: "percentual" | "fixo" | null;
  valorDesconto: number;
  alcance: "mais_barata" | "todas";
}

function formularioLocalDoConfig(config: StoreConfig): FormularioLocal {
  const minSalvo = Number(config.freeShippingMin ?? 0);
  const presetSalvo = presetDoConfig(minSalvo);
  return {
    preset: presetSalvo,
    acimaDe: presetSalvo === "acima_de_valor" ? minSalvo : 0,
    shippingCoverage: (config.shippingCoverage || "national") as
      | "local"
      | "national",
    localDeliveryFee: Number(config.localDeliveryFee ?? 10),
    localCepRange: config.localCepRange || "",
    modo: modoDaEntregaNaCidade(config),
    diasDaEntrega: String(diasDaEntregaPropria(config.localDeliveryDays)),
  };
}

function formularioNacionalDoConfig(config: StoreConfig): FormularioNacional {
  return {
    estrategia: config.nationalShippingStrategy,
    minimo: config.nationalShippingMin,
    tipoDesconto: config.nationalDiscountType,
    valorDesconto: config.nationalDiscountValue,
    alcance: config.nationalBenefitScope,
  };
}

function nacionalMudou(a: FormularioNacional, b: FormularioNacional): boolean {
  return (
    a.estrategia !== b.estrategia ||
    a.minimo !== b.minimo ||
    a.tipoDesconto !== b.tipoDesconto ||
    a.valorDesconto !== b.valorDesconto ||
    a.alcance !== b.alcance
  );
}

/** Quais dos cinco campos da regra de fora da cidade diferem da base. */
interface CamposNacionaisMexidos {
  estrategia: boolean;
  minimo: boolean;
  tipoDesconto: boolean;
  valorDesconto: boolean;
  alcance: boolean;
}

/**
 * O Salvar manda só os campos que ela mexeu, exceto os que são uma resposta só:
 * tipo e valor do desconto viajam juntos, inclusive na mesclagem com config novo.
 * "Mexeu" = o que ela deixou na tela difere da base (o retrato). Ao trocar a
 * ESTRATÉGIA, vão também os campos que ela exige (mínimo no "acima de valor";
 * tipo e valor no desconto), mesmo iguais à base: outro aparelho pode tê-los
 * mudado. Os valores ajustados que diferem da base também vão, para limpar o
 * mínimo/desconto ao sair da estratégia. Com a estratégia intacta, comparar o
 * valor ajustado com a base acusaria diferença falsa (ex.: config sem o campo)
 * e regravaria valor que ela nunca viu.
 * `gravar` é o formulário já ajustado (centavos, zeros fora da estratégia); a
 * mesclagem passa o próprio formulário, pois ali só vale o que ela digitou.
 * Sem base (a tela nunca sincronizou) vale tudo, como sempre foi.
 */
function camposNacionaisMexidos(
  atual: FormularioNacional,
  base: FormularioNacional | null,
  gravar: FormularioNacional = atual,
): CamposNacionaisMexidos {
  if (!base) {
    return {
      estrategia: true,
      minimo: true,
      tipoDesconto: true,
      valorDesconto: true,
      alcance: true,
    };
  }
  const trocouEstrategia = atual.estrategia !== base.estrategia;
  const mexeuDesconto =
    atual.tipoDesconto !== base.tipoDesconto ||
    atual.valorDesconto !== base.valorDesconto ||
    (trocouEstrategia &&
      (atual.estrategia === "desconto_na_mais_barata" ||
        gravar.tipoDesconto !== base.tipoDesconto ||
        gravar.valorDesconto !== base.valorDesconto));
  return {
    estrategia: trocouEstrategia,
    minimo:
      atual.minimo !== base.minimo ||
      (trocouEstrategia &&
        (atual.estrategia === "acima_de_valor" ||
          gravar.minimo !== base.minimo)),
    tipoDesconto: mexeuDesconto,
    valorDesconto: mexeuDesconto,
    alcance: atual.alcance !== base.alcance,
  };
}

/**
 * Chegou um config novo (o outro aparelho gravou) com a regra de fora da cidade
 * em edição: cada campo que ela NÃO mexeu acompanha o config novo; o que ela
 * mexeu fica (mesma régua da mesclagem local). Sem isto a tela seguiria
 * mostrando, e o Salvar mandando, o valor velho dos campos que ela nunca tocou.
 */
function mesclarFormularioNacional(
  atual: FormularioNacional,
  retrato: FormularioNacional,
  novo: FormularioNacional,
  descartarMinimo: boolean,
): FormularioNacional {
  const mexeu = camposNacionaisMexidos(atual, retrato);
  return {
    estrategia:
      mexeu.estrategia && !descartarMinimo ? atual.estrategia : novo.estrategia,
    minimo: mexeu.minimo && !descartarMinimo ? atual.minimo : novo.minimo,
    tipoDesconto: mexeu.tipoDesconto ? atual.tipoDesconto : novo.tipoDesconto,
    valorDesconto: mexeu.valorDesconto
      ? atual.valorDesconto
      : novo.valorDesconto,
    alcance: mexeu.alcance ? atual.alcance : novo.alcance,
  };
}

function mesmoFormularioLocal(a: FormularioLocal, b: FormularioLocal): boolean {
  return (
    a.preset === b.preset &&
    a.acimaDe === b.acimaDe &&
    a.shippingCoverage === b.shippingCoverage &&
    Object.is(a.localDeliveryFee, b.localDeliveryFee) &&
    a.localCepRange === b.localCepRange &&
    a.modo === b.modo &&
    a.diasDaEntrega === b.diasDaEntrega
  );
}

/** Quais respostas do formulário local diferem da base (o retrato). */
interface CamposLocaisMexidos {
  gratis: boolean;
  cobertura: boolean;
  taxa: boolean;
  alcance: boolean;
  modo: boolean;
  dias: boolean;
}

/**
 * A régua única de "ela mexeu". "Frete grátis" é uma resposta só: o valor do
 * "acima de" só conta quando a opção ativa é "acima de um valor" (senão ela
 * teria só passado por ali, e o número que o campo ganhou não é resposta dela).
 * Sem base (a tela nunca sincronizou) vale tudo, como sempre foi.
 */
function camposLocaisMexidos(
  atual: FormularioLocal,
  base: FormularioLocal | null,
): CamposLocaisMexidos {
  if (!base) {
    return {
      gratis: true,
      cobertura: true,
      taxa: true,
      alcance: true,
      modo: true,
      dias: true,
    };
  }
  return {
    gratis:
      atual.preset !== base.preset ||
      (atual.preset === "acima_de_valor" && atual.acimaDe !== base.acimaDe),
    cobertura: atual.shippingCoverage !== base.shippingCoverage,
    taxa: !Object.is(atual.localDeliveryFee, base.localDeliveryFee),
    alcance: atual.localCepRange !== base.localCepRange,
    modo: atual.modo !== base.modo,
    dias: diasDoTexto(atual.diasDaEntrega) !== diasDoTexto(base.diasDaEntrega),
  };
}

/**
 * Chegou um config novo (o outro aparelho gravou) com o formulário em edição.
 * Cada resposta que ela NÃO mexeu acompanha o config novo; a que ela mexeu
 * fica como está. Quem chama passa o config novo a ser o retrato em TODOS os
 * campos: dali em diante "mexeu" = "a tela difere do banco", inclusive o
 * campo que ela voltou ao valor de antes.
 */
function mesclarFormularioLocal(
  atual: FormularioLocal,
  retrato: FormularioLocal,
  novo: FormularioLocal,
): FormularioLocal {
  const mexeu = camposLocaisMexidos(atual, retrato);
  return {
    preset: mexeu.gratis ? atual.preset : novo.preset,
    acimaDe: mexeu.gratis ? atual.acimaDe : novo.acimaDe,
    shippingCoverage: mexeu.cobertura
      ? atual.shippingCoverage
      : novo.shippingCoverage,
    localDeliveryFee: mexeu.taxa
      ? atual.localDeliveryFee
      : novo.localDeliveryFee,
    localCepRange: mexeu.alcance ? atual.localCepRange : novo.localCepRange,
    modo: mexeu.modo ? atual.modo : novo.modo,
    diasDaEntrega: mexeu.dias ? atual.diasDaEntrega : novo.diasDaEntrega,
  };
}

const ORDEM_DE_EXIBICAO: readonly ProvedorFrete[] = [
  "melhor_envio",
  "superfrete",
  "frenet",
];

interface AdminShippingViewProps {
  onNavigate?: (view: View, id?: string) => void;
  active?: boolean;
  onSetDirty?: (dirty: boolean) => void;
  /**
   * Qual painel nasce aberto — usada pela rota `admin-shipping-national`
   * (T4/23/09/2026 unificação, pedido do dono): links, F5 e Voltar antigos
   * continuam abrindo a mesma tela de Frete, com "Fora da cidade" já
   * expandido em vez de uma tela própria. Ausente = os painéis nascem
   * todos fechados (entrada normal por "admin-shipping").
   */
  painelInicial?: "local" | "nacional";
}

function avisarSalvamentoParcial(
  partesSalvas: readonly string[],
  pendencia: string,
) {
  toast.error(
    `Salvamos ${partesSalvas.join(" e ")}, mas ${pendencia}. Toque em Tentar de novo.`,
  );
}

function normalizarWhatsappDoCampoMototaxi(valor: string): string | null {
  const digitado = valor.trim();
  const digitos = soDigitos(digitado);
  if (digitado.includes("+")) {
    // Com "+" explícito, não confundir um código de país estrangeiro com DDD.
    if (!/^\+55[\d\s().-]*$/.test(digitado) || !/^55\d{10,11}$/.test(digitos)) {
      return null;
    }
  }
  // A limpeza da loja é mais permissiva: aqui só pode tirar um zero de
  // discagem, nunca operadora, zeros internacionais, letras ou excedentes.
  if (/^0[1-9]\d{9,10}$/.test(digitos) && /^[\d\s().-]+$/.test(digitado)) {
    return normalizarNumeroMototaxi(numeroParaOCampo(digitado));
  }
  return normalizarNumeroMototaxi(digitado);
}

/** Perguntas da entrega; o contrato de gravação continua o mesmo. */
export const AdminShippingView = memo(function AdminShippingView({
  onNavigate,
  active,
  onSetDirty,
  painelInicial,
}: Readonly<AdminShippingViewProps>) {
  const { config, isLoaded, updateConfig, configIndisponivel, refresh } =
    useStore();
  // A leitura da config falhou e não há cópia no aparelho: `config` é a de
  // fábrica. Mexer numa resposta de "Fora da região" manda os cinco campos
  // juntos lidos DELA por cima da regra de verdade, então os campos que gravam
  // config e o Salvar ficam travados até a leitura funcionar. `=== true`:
  // contexto sem o campo lê como "não falhou".
  const configFalhou = configIndisponivel === true;
  const isOffline = useOnlineStatus();
  const mototaxi = useMototaxi(active);
  const [{ base: baseMototaxi, contato: contatoMototaxi }, setEdicaoMototaxi] =
    useState(() => {
      const vazio = { whatsapp: "", nome: "" };
      return { base: vazio, contato: vazio };
    });
  useEffect(() => {
    if (mototaxi.config) {
      const atual = {
        whatsapp: mototaxi.config.whatsapp ?? "",
        nome: mototaxi.config.nome ?? "",
      };
      // A base é o contato que a lojista viu antes de mexer, não o que o
      // hook pode ter relido enquanto o rascunho ainda está na tela.
      setEdicaoMototaxi((edicao) =>
        edicao.contato.whatsapp === edicao.base.whatsapp &&
        edicao.contato.nome === edicao.base.nome
          ? { base: atual, contato: atual }
          : edicao,
      );
    }
  }, [mototaxi.config]);
  const mototaxiPendente =
    contatoMototaxi.whatsapp !== baseMototaxi.whatsapp ||
    contatoMototaxi.nome !== baseMototaxi.nome;
  const whatsappMototaxi = normalizarWhatsappDoCampoMototaxi(
    contatoMototaxi.whatsapp,
  );
  const erroMototaxi = !!contatoMototaxi.whatsapp.trim() && !whatsappMototaxi;

  const [showHelpModal, setShowHelpModal] = useState(false);
  useVoltarFechaAFolha(showHelpModal, () => setShowHelpModal(false), true);
  const [isSaving, setIsSaving] = useState(false);
  const salvandoRef = useRef(false);
  const sincronizacaoSuspensaRef = useRef(false);
  const montadoRef = useRef(true);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [falhaAoSalvar, setFalhaAoSalvar] = useState(false);

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      if (scrollTimerRef.current !== null) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

  const agendarScrollParaElemento = useCallback((id: string) => {
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current);
    }
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      if (!montadoRef.current) return;
      document
        .getElementById(id)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }, []);
  const [recusaDaFaixa, setRecusaDaFaixa] = useState<{ faixa: string } | null>(
    null,
  );

  useEffect(() => {
    if (!recusaDaFaixa) return;
    // O painel já abriu neste render. Abra também o texto livre antes do foco.
    const campo = document.getElementById("local-cep-range");
    const detalhes = campo?.closest("details");
    if (detalhes) detalhes.open = true;
    campo?.focus();
  }, [recusaDaFaixa]);

  // Painéis recolhíveis (pedido do dono, 23/09/2026): todos nascem
  // FECHADOS, exceto "Fora da cidade" quando a entrada veio pela rota
  // `admin-shipping-national` (compatibilidade com link/F5/Voltar antigos).
  const [painelAberto, setPainelAberto] = useState({
    local: false,
    nacional: painelInicial === "nacional",
    transportadoras: false,
    estrategiasLocais: false,
    etiquetas: false,
    consultas: false,
  });
  // `switch` explícito (não `{ ...prev, [chave]: ... }`): indexação
  // dinâmica por variável dispara `security/detect-object-injection` do
  // eslint, mesmo com `chave` tipada — o teto do lint reprova warning novo.
  const alternarPainel = useCallback((chave: keyof typeof painelAberto) => {
    setPainelAberto((prev) => {
      switch (chave) {
        case "local":
          return { ...prev, local: !prev.local };
        case "nacional":
          return { ...prev, nacional: !prev.nacional };
        case "transportadoras":
          return { ...prev, transportadoras: !prev.transportadoras };
        case "estrategiasLocais":
          return { ...prev, estrategiasLocais: !prev.estrategiasLocais };
        case "etiquetas":
          return { ...prev, etiquetas: !prev.etiquetas };
        case "consultas":
          return { ...prev, consultas: !prev.consultas };
        default:
          return prev;
      }
    });
  }, []);

  const [abaGratis, setAbaGratis] = useState<"local" | "nacional">("local");
  const [acaoTransportadoras, setAcaoTransportadoras] =
    useState<SalvamentoDasTransportadoras | null>(null);
  const registrarSalvarTransportadoras = useCallback(
    (acao: SalvamentoDasTransportadoras) => setAcaoTransportadoras(acao),
    [],
  );
  const [escolhidos, setEscolhidos] = useState<readonly ProvedorFrete[] | null>(
    null,
  );
  const escolhaTransportadorasMudou = useCallback(
    (lista: readonly ProvedorFrete[]) => setEscolhidos(lista),
    [],
  );
  const abrirRegiao = useCallback(() => {
    setPainelAberto((prev) => ({ ...prev, local: true }));
    agendarScrollParaElemento("painel-frete-local");
  }, [agendarScrollParaElemento]);
  const abrirTransportadoras = useCallback(() => {
    setPainelAberto((prev) => ({ ...prev, nacional: true }));
    agendarScrollParaElemento("painel-frete-nacional");
  }, [agendarScrollParaElemento]);

  // ── Formulário LOCAL (herdado, intacto) ───────────────────────────────
  const [formData, setFormData] = useState<FormularioLocal>({
    preset: "desligado",
    acimaDe: 0,
    shippingCoverage: "national",
    localDeliveryFee: 10,
    localCepRange: "",
    modo: "entrego",
    diasDaEntrega: String(DIAS_DA_ENTREGA_PROPRIA_PADRAO),
  });
  // O CEP da loja com que o formulário foi montado: "Só perto da loja" é uma
  // CÓPIA dos 5 primeiros números dele, e o Salvar a regrava se Minha loja
  // mudou o CEP enquanto esta tela estava aberta.
  const cepDoFormularioRef = useRef<string | null | undefined>(undefined);

  // ── Formulário NACIONAL (T4, herdado de AdminShippingNationalView) ───
  const [formDataNacional, setFormDataNacional] = useState<FormularioNacional>({
    estrategia: "desligado",
    minimo: 0,
    tipoDesconto: null,
    valorDesconto: 0,
    alcance: "mais_barata",
  });
  const [minimoNacionalDescartado, setMinimoNacionalDescartado] =
    useState(false);
  // O retrato de cada metade: o formulário como saiu do config (ou do último
  // Salvar). O Salvar manda só o que difere dele; ver `FormularioLocal`.
  const retratoLocalRef = useRef<FormularioLocal | null>(null);
  const retratoNacionalRef = useRef<FormularioNacional | null>(null);
  // O formulário de AGORA, para o efeito de sincronização mesclar sem depender
  // dele (o efeito roda quando o config muda, não a cada tecla).
  const formDataRef = useRef(formData);
  const formDataNacionalRef = useRef(formDataNacional);
  useEffect(() => {
    formDataRef.current = formData;
  }, [formData]);
  useEffect(() => {
    formDataNacionalRef.current = formDataNacional;
  }, [formDataNacional]);

  // Qualquer edição nova limpa o aviso de falha do save anterior — "Tentar
  // de novo" não deve continuar aceso depois que a lojista já mexeu de
  // novo no formulário.
  const atualizarFormData = useCallback(
    (atualizar: (prev: typeof formData) => typeof formData) => {
      setFalhaAoSalvar(false);
      setFormData(atualizar);
    },
    [],
  );
  const atualizarFormDataNacional = useCallback(
    (atualizar: (prev: typeof formDataNacional) => typeof formDataNacional) => {
      setFalhaAoSalvar(false);
      setFormDataNacional(atualizar);
    },
    [],
  );

  // Leitura da credencial de transportadora — ver comentário original
  // (AdminShippingView-126): a edge devolve só o formato pronto, nunca o
  // token.
  const [ligadosSalvos, setLigadosSalvos] = useState<
    ReadonlySet<ProvedorFrete>
  >(() => new Set());
  const [provedoresSalvos, setProvedoresSalvos] = useState<
    ReadonlyMap<ProvedorFrete, ConfigDoProvedor>
  >(() => new Map());
  const [credsErro, setCredsErro] = useState(false);
  // A leitura das transportadoras JÁ chegou ao menos uma vez? Antes disso as
  // listas vazias são "ainda não sei", não "nenhuma ligada".
  const [credsLidas, setCredsLidas] = useState(false);
  const [transportadorasEmLeitura, setTransportadorasEmLeitura] =
    useState(false);

  // A seção de Transportadoras avisa a cada leitura confirmada dela (ao
  // montar e depois de cada salvar): a faixa e "Fora da cidade" passam a
  // contar o que acabou de ser salvo, sem recarregar a tela.
  const onLigadosDasTransportadorasMudou = useCallback(
    (
      ligados: readonly ProvedorFrete[],
      provedores: ReadonlyMap<ProvedorFrete, ConfigDoProvedor>,
    ) => {
      setCredsErro(false);
      setCredsLidas(true);
      setLigadosSalvos(new Set(ligados));
      setProvedoresSalvos(provedores);
    },
    [],
  );
  // Token digitado e não salvo numa transportadora: entra na guarda de
  // navegação da tela (onSetDirty), mas não no botão Salvar do cabeçalho —
  // a chave tem o Salvar do próprio cartão.
  const [transportadorasPendentes, marcarTransportadorasPendentes] =
    useState(false);

  // ── Sincronização LOCAL (achado 3 da auditoria, intacta) ──────────────
  const jaSincronizouRef = useRef(false);
  const isFormDirtyRef = useRef(false);

  useEffect(() => {
    if (isLoaded && config) {
      const retrato = retratoLocalRef.current;
      if (jaSincronizouRef.current && sincronizacaoSuspensaRef.current) {
        return;
      }
      const novo = formularioLocalDoConfig(config);
      if (jaSincronizouRef.current && isFormDirtyRef.current && retrato) {
        // Em edição: o que ela não mexeu acompanha o config (que pode ter vindo
        // do outro aparelho); o que ela digitou fica. Sem isto o formulário
        // seguiria mostrando o valor velho e nunca "fecharia" com o config.
        const mesclado = mesclarFormularioLocal(
          formDataRef.current,
          retrato,
          novo,
        );
        // O retrato é o config novo em TODOS os campos (não só nos que ela não
        // mexeu): o que sobrar diferente na tela é edição dela e vai no Salvar.
        retratoLocalRef.current = novo;
        setFormData((prev) =>
          mesmoFormularioLocal(prev, mesclado) ? prev : mesclado,
        );
        return;
      }
      jaSincronizouRef.current = true;
      cepDoFormularioRef.current = config.originCep;
      retratoLocalRef.current = novo;
      setFormData(novo);
    }
  }, [isLoaded, config, active]);

  // ── Sincronização NACIONAL (T4, mesma guarda, ref própria) ────────────
  const jaSincronizouNacionalRef = useRef(false);
  const isFormDirtyNacionalRef = useRef(false);

  useEffect(() => {
    if (isLoaded && config) {
      const retrato = retratoNacionalRef.current;
      if (
        jaSincronizouNacionalRef.current &&
        sincronizacaoSuspensaRef.current
      ) {
        return;
      }
      const novo = formularioNacionalDoConfig(config);
      if (
        jaSincronizouNacionalRef.current &&
        isFormDirtyNacionalRef.current &&
        retrato
      ) {
        // Campo a campo, como no local: o que ela não mexeu acompanha o config
        // (que pode ter vindo do outro aparelho); o que ela digitou fica. O
        // retrato vira o config novo em TODOS os campos: o que sobrar diferente
        // na tela é edição dela e vai no Salvar.
        const atual = formDataNacionalRef.current;
        // O mínimo pertence à estratégia na qual foi digitado. Não o
        // transfere para uma regra que mudou no outro aparelho.
        const descartarMinimo =
          novo.estrategia !== retrato.estrategia &&
          !Object.is(atual.minimo, retrato.minimo);
        const mesclado = mesclarFormularioNacional(
          atual,
          retrato,
          novo,
          descartarMinimo,
        );
        if (descartarMinimo) setMinimoNacionalDescartado(true);
        retratoNacionalRef.current = novo;
        setFormDataNacional((prev) =>
          nacionalMudou(prev, mesclado) ? mesclado : prev,
        );
        return;
      }
      jaSincronizouNacionalRef.current = true;
      retratoNacionalRef.current = novo;
      setFormDataNacional(novo);
    }
  }, [isLoaded, config, active]);

  // ── Estado por provedor (F10, EMENDA R2, intacto) ─────────────────────
  const provedoresNacional = useMemo(
    () =>
      ORDEM_DE_EXIBICAO.map((p) => {
        const salvo = provedoresSalvos.get(p);
        const temChave = salvo?.tem_chave ?? false;
        const incompleta =
          temChave &&
          PROVEDORES_QUE_EXIGEM_EMAIL_PARA_SALVAR.has(p) &&
          !emailDeContatoValido(salvo?.contato_email);
        return {
          provider: p,
          nome: NOME_DO_PROVEDOR.get(p) ?? p,
          estado: incompleta
            ? ("incompleta" as const)
            : (escolhidos ?? [...ligadosSalvos]).includes(p) && temChave
              ? ("ligado" as const)
              : temChave
                ? ("chave_salva" as const)
                : ("sem_chave" as const),
        };
      }),
    [ligadosSalvos, provedoresSalvos, escolhidos],
  );
  const nomesLigados = useMemo(
    () =>
      provedoresNacional
        .filter((p) => p.estado === "ligado")
        .map((p) => p.nome),
    [provedoresNacional],
  );

  // Transportadora vendendo + pagamento pelo app desligado = o cliente de
  // outra cidade só descobre no ÚLTIMO passo do checkout, e o lojista nunca
  // (14/10/2026). Mesma régua da faixa acima para "transportadora ligada" (a
  // leitura que falhou NÃO chuta) e o estado do pagamento pelo app é o do
  // PAINEL — o retrato do boot mais o eco que Ajustes recebe do servidor —,
  // nunca só o boot: aviso falso é pior que aviso nenhum.
  const pagamentoPeloAppLigado = usePagamentoPeloApp();
  const avisarTransportadoraSemPagamento = transportadoraFicaSemPagamento({
    transportadoraVende: transportadoraVendeForaDaCidade({
      cobertura: formData.shippingCoverage,
      nomesLigados: credsErro ? null : nomesLigados,
    }),
    pagamentoPeloAppLigado,
  });

  const promocaoNacionalSemTransportadora =
    active !== false &&
    isLoaded &&
    !!config &&
    !configFalhou &&
    credsLidas &&
    !credsErro &&
    !transportadorasEmLeitura &&
    formData.shippingCoverage === "national" &&
    formDataNacional.estrategia === "por_produto" &&
    nomesLigados.length === 0;
  const avisarPromocaoNacionalSemPagamento =
    formData.modo !== "so_retiro" &&
    promocaoNacionalSemTransportadora &&
    !pagamentoPeloAppLigado;
  const promocaoNacionalComPagamento =
    promocaoNacionalSemTransportadora && pagamentoPeloAppLigado;
  const avisarPromocaoNacionalComPagamento =
    formData.modo !== "so_retiro" && promocaoNacionalComPagamento;
  const resumoDaPromocaoNacional =
    "Fora da sua região, só pedidos com produto marcado têm entrega";

  const resumoPainelLocal = `${formData.modo === "so_retiro" ? "Só retirada na loja · qualquer cliente pode buscar" : formData.modo === "entrego_e_retiro" ? "Você entrega ou o cliente retira" : "Você entrega"}${formData.modo === "so_retiro" ? "" : cepCompleto(config?.originCep) ? ` · ${resumoDoAlcance(config?.originCep, formData.localCepRange)}` : " · até onde, depende do CEP da loja"}`;
  const resumoPainelNacional =
    formData.shippingCoverage === "local"
      ? "Não vende fora da sua região"
      : credsErro || !credsLidas
        ? "Não deu para confirmar as transportadoras"
        : nomesLigados.length
          ? `${nomesLigados.join(" e ")} ${nomesLigados.length === 1 ? "cota" : "cotam"} o frete na hora`
          : formData.modo === "so_retiro"
            ? "Quem é de fora pode retirar na loja"
            : avisarPromocaoNacionalSemPagamento
              ? "A promoção pode aparecer, mas não finaliza sem pagamento pelo app"
              : avisarPromocaoNacionalComPagamento
                ? resumoDaPromocaoNacional
                : "Nenhuma transportadora ligada: quem é de fora não compra";
  const resumoGratisLocal =
    formData.preset === "desligado"
      ? "não dá"
      : formData.preset === "sempre"
        ? "sempre"
        : formData.preset === "por_produto"
          ? "produtos marcados"
          : `acima de R$ ${reais(formData.acimaDe)}`;

  // ── Dirty check LOCAL (intacto) ────────────────────────────────────────
  const isFormDirtyLocal = useMemo(() => {
    if (!config) return false;
    const minAtual = Number(config.freeShippingMin ?? 0);
    if (formData.preset !== presetDoConfig(minAtual)) return true;
    if (formData.preset === "acima_de_valor" && formData.acimaDe !== minAtual)
      return true;
    if (formData.shippingCoverage !== (config.shippingCoverage || "national"))
      return true;
    if (formData.localDeliveryFee !== Number(config.localDeliveryFee ?? 10))
      return true;
    if (formData.localCepRange !== (config.localCepRange || "")) return true;
    if (formData.modo !== modoDaEntregaNaCidade(config)) return true;
    if (
      diasDoTexto(formData.diasDaEntrega) !==
      diasDaEntregaPropria(config.localDeliveryDays)
    )
      return true;
    return false;
  }, [formData, config]);

  // Retirada (as duas respostas com ela) exige o endereço da loja. É a MESMA
  // fonte que o bloco lê (`config.storeAddress`): o eco do Realtime não traz o
  // endereço, e nesse instante a tela trata como "sem endereço" e NÃO deixa
  // gravar uma retirada nova — melhor recusar do que gravar retirada que a
  // cliente não consegue usar. Quem já tinha a retirada ligada e só mexe em
  // outra coisa não é barrado (o modo não mudou).
  const temEnderecoDaLoja = (config?.storeAddress ?? "").trim() !== "";
  const retiradaSemEndereco =
    !!config &&
    formData.modo !== "entrego" &&
    formData.modo !== modoDaEntregaNaCidade(config) &&
    !temEnderecoDaLoja;

  // "Só retiro" sem o CEP completo da loja: a edge e as RPCs recusam toda
  // compra (origin_cep vazio). Vale também para a loja que JÁ está nesse modo:
  // o salvar fica travado enquanto o modo resultante for "Só retiro".
  const soRetiroSemCep =
    !!config && formData.modo === "so_retiro" && !cepCompleto(config.originCep);

  // ── Dirty check NACIONAL (T4, herdado) ─────────────────────────────────
  const isFormDirtyNacional = useMemo(() => {
    if (!config) return false;
    return (
      formDataNacional.estrategia !== config.nationalShippingStrategy ||
      formDataNacional.minimo !== config.nationalShippingMin ||
      formDataNacional.tipoDesconto !== config.nationalDiscountType ||
      formDataNacional.valorDesconto !== config.nationalDiscountValue ||
      formDataNacional.alcance !== config.nationalBenefitScope
    );
  }, [formDataNacional, config]);

  const regrasMudaram = isFormDirtyLocal || isFormDirtyNacional;
  const isFormDirty =
    regrasMudaram || !!acaoTransportadoras?.mudou || mototaxiPendente;
  const soMototaxiPendente =
    mototaxiPendente && !regrasMudaram && !acaoTransportadoras?.mudou;
  // Valida o mesmo valor em centavos que será gravado.
  const acimaDeAjustado = valorDeFreteEmCentavos(formData.acimaDe);
  const minimoLocalReservado =
    formData.preset === "acima_de_valor" &&
    acimaDeAjustado === FRETE_GRATIS_SEMPRE;
  const erroLocal = minimoLocalReservado
    ? "R$ 0,01 é reservado para 'Sempre grátis'. Use outro valor ou escolha 'Sempre grátis'."
    : formData.preset === "acima_de_valor" && acimaDeAjustado <= 0
      ? "Escreva o valor. Para não dar frete grátis, escolha a primeira opção."
      : null;

  // Cada metade atualiza SÓ o próprio ref — é o que a guarda de
  // sincronização de cada metade lê.
  useEffect(() => {
    isFormDirtyRef.current = isFormDirtyLocal;
  }, [isFormDirtyLocal]);
  useEffect(() => {
    isFormDirtyNacionalRef.current = isFormDirtyNacional;
  }, [isFormDirtyNacional]);
  useEffect(() => {
    // Libera só depois de comparar o formulário com o config confirmado.
    if (!isSaving) sincronizacaoSuspensaRef.current = false;
  }, [isSaving]);

  // Um sinal só sai para o pai (gate de navegação do App) — ele nunca soube
  // que existiam duas metades. O token não salvo das Transportadoras soma
  // aqui também (H5): sair da tela não descarta a chave digitada em silêncio.
  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  });
  const dirty = isFormDirty || transportadorasPendentes;
  useEffect(() => {
    onSetDirtyRef.current?.(dirty);
  }, [dirty]);
  useEffect(() => () => onSetDirtyRef.current?.(false), []);

  // ── Estratégia nacional: escolher e validar (T4, herdado) ──────────────
  const escolherEstrategiaNacional = useCallback(
    (nova: EstrategiaDeFreteNacional) => {
      haptic.light();
      atualizarFormDataNacional((prev) => {
        const eraDesligado = prev.estrategia === "desligado";
        const novaTemAlcance = estrategiaTemAlcanceEditavel(nova);
        return {
          ...prev,
          estrategia: nova,
          alcance:
            eraDesligado && novaTemAlcance ? "mais_barata" : prev.alcance,
        };
      });
    },
    [atualizarFormDataNacional],
  );

  const erroCentavosNacional = useMemo(() => {
    const centavos = (valor: number) => Math.round((Number(valor) || 0) * 100);
    if (
      formDataNacional.estrategia === "acima_de_valor" &&
      centavos(formDataNacional.minimo) <= 0
    ) {
      return "Informe um valor mínimo maior que R$ 0 para o grátis acima de um valor.";
    }
    if (
      formDataNacional.estrategia === "desconto_na_mais_barata" &&
      formDataNacional.tipoDesconto === "fixo" &&
      centavos(formDataNacional.valorDesconto) <= 0
    ) {
      return "Informe um valor de desconto maior que R$ 0.";
    }
    return null;
  }, [formDataNacional]);

  const erroNacional = useMemo(
    () =>
      erroDoFormularioNacional({
        estrategia: formDataNacional.estrategia,
        minimo: formDataNacional.minimo,
        tipoDesconto: formDataNacional.tipoDesconto,
        valorDesconto: formDataNacional.valorDesconto,
      }) ?? erroCentavosNacional,
    [formDataNacional, erroCentavosNacional],
  );

  const abrirEIrParaEstrategiaNacional = useCallback(() => {
    setPainelAberto((prev) => ({ ...prev, estrategiasLocais: true }));
    setAbaGratis("nacional");
    agendarScrollParaElemento("painel-frete-gratis");
  }, [agendarScrollParaElemento]);

  const configDaPrevia = config
    ? {
        ...config,
        freeShippingMin: valorDoPreset(formData.preset, formData.acimaDe),
        shippingCoverage: formData.shippingCoverage,
        // NaN (texto que não é dinheiro) não vai para a prévia.
        localDeliveryFee: Number.isNaN(formData.localDeliveryFee)
          ? config.localDeliveryFee
          : formData.localDeliveryFee,
        localDeliveryDays: diasDoTexto(formData.diasDaEntrega),
        localDeliveryEnabled: formData.modo !== "so_retiro",
        localCepRange: formData.localCepRange,
        enabledShippingMethods: listaComRetirada(
          config.enabledShippingMethods,
          formData.modo !== "entrego",
        ),
        nationalShippingStrategy: formDataNacional.estrategia,
        nationalShippingMin: formDataNacional.minimo,
        nationalDiscountType: formDataNacional.tipoDesconto,
        nationalDiscountValue: formDataNacional.valorDesconto,
        nationalBenefitScope: formDataNacional.alcance,
      }
    : null;

  const {
    faltaCep,
    entregaPorConfirmar,
    faltaTransportadora,
    faltaEndereco,
    faltaAlcance,
    alcanceCurto,
    confirmarTransportadoras,
    pendencias,
  } = situacaoDaEntrega(
    configDaPrevia,
    credsErro || !credsLidas ? null : nomesLigados,
    avisarTransportadoraSemPagamento,
  );

  // ── Salvar — LOCAL e NACIONAL na MESMA ação (pedido do dono, 23/09) ───
  const handleSave = async (confirmouAEntrega?: unknown) => {
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para salvar as configurações.",
      });
      return;
    }
    // Segunda trava (a primeira é o botão desabilitado): com a leitura falha
    // a tela mostra a config de FÁBRICA e gravar dela apagaria a de verdade.
    if (configFalhou) return;
    if (salvandoRef.current || erroMototaxi) return;
    if (!soMototaxiPendente && erroLocal) {
      setPainelAberto((prev) => ({ ...prev, estrategiasLocais: true }));
      setAbaGratis("local");
      return;
    }
    if (!soMototaxiPendente && erroNacional) {
      // Segunda trava (a primeira é o botão desabilitado): se algo chamar
      // handleSave mesmo assim, o painel com o erro abre e ganha foco em
      // vez de a tela fingir que salvou.
      abrirEIrParaEstrategiaNacional();
      return;
    }

    if (!soMototaxiPendente && retiradaSemEndereco) {
      // Antes do `setIsSaving`: recusar não pode deixar a tela em "Salvando…".
      toast.error("Cadastre o endereço da loja em Minha loja", {
        description: "Sem endereço, o cliente não sabe onde retirar.",
      });
      return;
    }

    if (!soMototaxiPendente && soRetiroSemCep) {
      toast.error("Cadastre o CEP da loja em Minha loja", {
        description:
          "Para vender só com retirada, a loja precisa do CEP. Ou escolha outra forma de entrega.",
      });
      return;
    }

    // Texto que não é dinheiro chega aqui como NaN (ver `valorDoTexto` em
    // FreteLocalBloco): gravar 0 seria entrega grátis sem aviso. Não salva.
    if (
      !soMototaxiPendente &&
      formData.modo !== "so_retiro" &&
      Number.isNaN(formData.localDeliveryFee)
    ) {
      toast.error("Confira o valor da entrega.", {
        description:
          "Escreva só números, como 7,50. Para entrega grátis, deixe o campo vazio.",
      });
      return;
    }

    // O campo aceita digitar "-3" e o `Math.max(0, …)` de baixo gravava 0 =
    // entrega grátis, sem aviso. Valor negativo não salva.
    if (
      !soMototaxiPendente &&
      formData.modo !== "so_retiro" &&
      formData.localDeliveryFee < 0
    ) {
      toast.error("O valor da entrega não pode ser negativo.", {
        description:
          "Digite 0 ou mais. Para entrega grátis, deixe o campo vazio.",
      });
      return;
    }

    const retiradaMudou =
      (formData.modo !== "entrego") !==
      retiradaLigadaNaLista(config?.enabledShippingMethods);
    // O alcance "só perto da loja" é uma cópia do CEP: se Minha loja o mudou
    // desde que o formulário abriu, o Salvar leva o alcance junto. Limite
    // conhecido: um alcance escrito de propósito IGUAL aos 5 primeiros números
    // do CEP antigo (ex.: "38500") é indistinguível do automático e também
    // acompanha o CEP novo.
    const alcanceAntes = formData.localCepRange;
    const alcance =
      alcanceAoMudarOCepDaLoja(
        cepDoFormularioRef.current,
        config?.originCep,
        formData.localCepRange,
      ) ?? formData.localCepRange;

    const ehDesconto =
      formDataNacional.estrategia === "desconto_na_mais_barata";
    const nacionalAjustado = {
      estrategia: formDataNacional.estrategia,
      minimo:
        formDataNacional.estrategia === "acima_de_valor" || ehDesconto
          ? valorDeFreteEmCentavos(Math.max(0, formDataNacional.minimo))
          : 0,
      tipoDesconto: ehDesconto ? formDataNacional.tipoDesconto : null,
      valorDesconto: ehDesconto
        ? valorDeFreteEmCentavos(Math.max(0, formDataNacional.valorDesconto))
        : 0,
      alcance: formDataNacional.alcance,
    };

    // O que ela mexeu NESTE aparelho (difere do retrato). Sem retrato (nunca
    // sincronizou) vale tudo, como sempre foi. A regra de fora da cidade também
    // vai campo a campo: o valor que a tela ainda tem de um campo que ela não
    // mexeu pode já ser velho (o outro aparelho o mudou) e não pode ser regravado.
    const retratoLocal = retratoLocalRef.current;
    const retratoNacional = retratoNacionalRef.current;
    const mexeu = {
      // O alcance entra já com o ajuste ao CEP novo da loja (o que será gravado).
      ...camposLocaisMexidos(
        { ...formData, localCepRange: alcance },
        retratoLocal,
      ),
      nacional: camposNacionaisMexidos(
        formDataNacional,
        retratoNacional,
        nacionalAjustado,
      ),
    };
    // A mesma diferença usada para gravar poupa quem só mexeu no preço ou
    // no prazo de uma faixa antiga inválida. Ao religar, ela volta a valer.
    const religouEntrega =
      retratoLocal?.modo === "so_retiro" && formData.modo !== "so_retiro";
    if (
      regrasMudaram &&
      (mexeu.alcance || religouEntrega) &&
      alcance.trim() !== "" &&
      !faixaDeCepReconhecida(alcance)
    ) {
      setRecusaDaFaixa({ faixa: alcance });
      setPainelAberto((prev) => ({ ...prev, local: true }));
      return;
    }

    setRecusaDaFaixa(null);

    // Só chega aqui com valor inválido se o campo está ESCONDIDO ("Só
    // retirada": as duas travas acima não valem). Virar R$ 0 seria entrega
    // grátis sem aviso e perderia o valor de antes: o valor gravado fica, o
    // formulário volta a ele e a lojista é avisada.
    const taxaDescartada =
      regrasMudaram &&
      mexeu.taxa &&
      (Number.isNaN(formData.localDeliveryFee) ||
        formData.localDeliveryFee < 0);
    const taxaGravada = Number(config?.localDeliveryFee ?? 10);
    // Centavos inteiros e teto da coluna numeric(10,2): mesmo valor enviado e gravado.
    const taxaAjustada = valorDeFreteEmCentavos(
      Math.max(0, formData.localDeliveryFee),
    );
    const regrasParaGravar: Partial<StoreConfig> = {
      ...(mexeu.gratis
        ? { freeShippingMin: valorDoPreset(formData.preset, acimaDeAjustado) }
        : {}),
      ...(mexeu.cobertura
        ? { shippingCoverage: formData.shippingCoverage }
        : {}),
      ...(mexeu.taxa && !taxaDescartada
        ? {
            localDeliveryFee: taxaAjustada,
          }
        : {}),
      ...(mexeu.alcance ? { localCepRange: alcance } : {}),
      ...(mexeu.modo
        ? {
            localDeliveryEnabled: formData.modo !== "so_retiro",
            ...(retiradaMudou
              ? {
                  enabledShippingMethods: listaComRetirada(
                    config?.enabledShippingMethods,
                    formData.modo !== "entrego",
                  ),
                }
              : {}),
          }
        : {}),
      ...(mexeu.dias
        ? { localDeliveryDays: diasDoTexto(formData.diasDaEntrega) }
        : {}),
      ...(mexeu.nacional.estrategia
        ? { nationalShippingStrategy: nacionalAjustado.estrategia }
        : {}),
      ...(mexeu.nacional.minimo
        ? { nationalShippingMin: nacionalAjustado.minimo }
        : {}),
      ...(mexeu.nacional.tipoDesconto
        ? { nationalDiscountType: nacionalAjustado.tipoDesconto }
        : {}),
      ...(mexeu.nacional.valorDesconto
        ? { nationalDiscountValue: nacionalAjustado.valorDesconto }
        : {}),
      ...(mexeu.nacional.alcance
        ? { nationalBenefitScope: nacionalAjustado.alcance }
        : {}),
    };
    // Nada mexido além do que já está no config (o formulário só "difere" por
    // causa de uma mudança que veio de fora): não há o que gravar.
    const gravaRegras =
      regrasMudaram && Object.keys(regrasParaGravar).length > 0;
    const confirmacaoEntrega = confirmacaoAoSalvarAEntrega(config);
    // Loja nova (`entregaConfirmada === false`): a entrega só liga com CEP
    // completo (`!faltaCep`), ao salvar as regras ou por toque nos botões
    // "Confirmar". Sem CEP, as regras continuam salvando normalmente, mas a
    // confirmação não é enviada. Salvar só o mototáxi ou as transportadoras não
    // liga nada que a lojista não pediu. Fora de `gravaRegras`, exige a entrega
    // local apta (CEP válido, modo com entrega local, faixa válida e sem erro
    // nas regras).
    const tocouEmConfirmar = confirmouAEntrega === true || !isFormDirty;
    const entregaProntaParaConfirmar =
      !regrasMudaram &&
      !faltaCep &&
      formData.modo !== "so_retiro" &&
      !faltaAlcance &&
      !erroLocal &&
      !erroNacional &&
      !retiradaSemEndereco &&
      !soRetiroSemCep &&
      !Number.isNaN(formData.localDeliveryFee) &&
      formData.localDeliveryFee >= 0;
    const confirmarEntregaNoSalvar =
      confirmacaoEntrega.entregaConfirmada === true &&
      !faltaCep &&
      (gravaRegras || (tocouEmConfirmar && entregaProntaParaConfirmar));
    const payloadConfig: Partial<StoreConfig> = {
      ...(gravaRegras ? regrasParaGravar : {}),
      ...(confirmarEntregaNoSalvar ? confirmacaoEntrega : {}),
    };
    const gravaConfig = Object.keys(payloadConfig).length > 0;
    if (
      !gravaConfig &&
      !mototaxiPendente &&
      !acaoTransportadoras?.mudou &&
      !regrasMudaram
    ) {
      return;
    }

    // Valida só a faixa que este Salvar gravaria, não uma faixa antiga que
    // ficou intocada enquanto a lojista ajustava outra regra.
    if (gravaRegras && mexeu.alcance) {
      const erroDaFaixa = erroDaFaixaDeCepLocal(alcance);
      if (erroDaFaixa) {
        setRecusaDaFaixa({ faixa: alcance });
        setPainelAberto((prev) => ({ ...prev, local: true }));
        toast.error(
          erroDaFaixa === "digitos-demais"
            ? "Confira a faixa de CEP: use até 8 dígitos por CEP."
            : "Confira a faixa de CEP: use números, sem letras, e separe início e fim com vírgula: 01310-000, 01399-999.",
        );
        return;
      }
    }

    sincronizacaoSuspensaRef.current = true;
    setIsSaving(true);
    haptic.medium();
    salvandoRef.current = true;
    try {
      // Se esta gravação falhar, PARA AQUI (ADMIN-010, #94). O toast de
      // erro sai de dentro do `updateConfig`.
      let mototaxiSalvoNestaRodada = false;
      if (mototaxiPendente) {
        let atual: typeof baseMototaxi;
        try {
          const lido = await lerContatoMototaxi();
          atual = { whatsapp: lido?.whatsapp ?? "", nome: lido?.nome ?? "" };
        } catch {
          if (!montadoRef.current) return;
          setFalhaAoSalvar(true);
          toast.error(
            "Não deu para conferir o contato do mototáxi. Tente de novo.",
          );
          return;
        }
        if (!montadoRef.current) return;
        const mudouWhatsapp = atual.whatsapp !== baseMototaxi.whatsapp;
        const mudouNome = atual.nome !== baseMototaxi.nome;
        if (mudouWhatsapp || mudouNome) {
          setEdicaoMototaxi({
            base: atual,
            contato: {
              whatsapp: mudouWhatsapp
                ? atual.whatsapp
                : contatoMototaxi.whatsapp,
              nome: mudouNome ? atual.nome : contatoMototaxi.nome,
            },
          });
          toast.warning(
            "O contato do mototáxi foi alterado em outro aparelho. Confira o número e salve de novo.",
          );
          return;
        }
        const salvouMototaxi = await mototaxi.salvar({
          ...contatoMototaxi,
          whatsapp: whatsappMototaxi,
        });
        if (!montadoRef.current) return;
        if (!salvouMototaxi) {
          setFalhaAoSalvar(true);
          toast.error("Não foi possível salvar o mototáxi. Tente de novo.");
          return;
        }
        mototaxiSalvoNestaRodada = true;
        const salvo = {
          whatsapp: whatsappMototaxi ?? "",
          nome: contatoMototaxi.nome.trim(),
        };
        setEdicaoMototaxi({ base: salvo, contato: salvo });
      }
      // Loja pronta (20261652000000): salvar o Frete ou confirmar a entrega
      // grava `entregaConfirmada: true` no mesmo pedido, só quando a loja nova
      // ainda não confirmou. Fora do `regrasParaGravar`: não é regra de frete.
      const salvou = !gravaConfig
        ? true
        : await updateConfig(payloadConfig, { silentSuccess: true });
      if (!montadoRef.current) return;
      if (!salvou) {
        haptic.error();
        setFalhaAoSalvar(true);
        if (mototaxiSalvoNestaRodada)
          avisarSalvamentoParcial(
            ["o contato do mototáxi"],
            gravaRegras
              ? "não deu para confirmar as regras de frete"
              : "não deu para confirmar a entrega na cidade",
          );
        return;
      }

      // O retrato passa a ser o que acabou de ser gravado, só nas respostas que
      // foram: as outras seguem iguais ao retrato (e ao config que chegou).
      if (gravaRegras && retratoLocal) {
        retratoLocalRef.current = {
          ...retratoLocal,
          ...(mexeu.gratis
            ? { preset: formData.preset, acimaDe: acimaDeAjustado }
            : {}),
          ...(mexeu.cobertura
            ? { shippingCoverage: formData.shippingCoverage }
            : {}),
          ...(mexeu.taxa && !taxaDescartada
            ? { localDeliveryFee: taxaAjustada }
            : {}),
          ...(mexeu.alcance ? { localCepRange: alcance } : {}),
          ...(mexeu.modo ? { modo: formData.modo } : {}),
          ...(mexeu.dias ? { diasDaEntrega: formData.diasDaEntrega } : {}),
        };
      }
      if (gravaRegras) {
        // Só os campos enviados viram o salvo; os outros seguem como o retrato
        // (a tela não sabe o que o banco tem neles além disso).
        retratoNacionalRef.current = retratoNacional
          ? {
              estrategia: mexeu.nacional.estrategia
                ? nacionalAjustado.estrategia
                : retratoNacional.estrategia,
              minimo: mexeu.nacional.minimo
                ? nacionalAjustado.minimo
                : retratoNacional.minimo,
              tipoDesconto: mexeu.nacional.tipoDesconto
                ? nacionalAjustado.tipoDesconto
                : retratoNacional.tipoDesconto,
              valorDesconto: mexeu.nacional.valorDesconto
                ? nacionalAjustado.valorDesconto
                : retratoNacional.valorDesconto,
              alcance: mexeu.nacional.alcance
                ? nacionalAjustado.alcance
                : retratoNacional.alcance,
            }
          : nacionalAjustado;
      }
      if (taxaDescartada) {
        // O valor inválido não foi gravado: o campo (escondido) volta ao que
        // está valendo, senão ficaria "diferente do salvo" para sempre e,
        // ao voltar para "Eu entrego", apareceria vazio (= entrega grátis).
        if (retratoLocalRef.current) {
          retratoLocalRef.current = {
            ...retratoLocalRef.current,
            localDeliveryFee: taxaGravada,
          };
        }
        setFormData((prev) =>
          Object.is(prev.localDeliveryFee, formData.localDeliveryFee)
            ? { ...prev, localDeliveryFee: taxaGravada }
            : prev,
        );
      }

      // Normaliza só o formulário enviado; preserva edições feitas na espera.
      // O config confirmado passa a ser a referência do dirty check.
      setFormDataNacional((atual) =>
        atual.estrategia === formDataNacional.estrategia &&
        atual.minimo === formDataNacional.minimo &&
        atual.tipoDesconto === formDataNacional.tipoDesconto &&
        atual.valorDesconto === formDataNacional.valorDesconto &&
        atual.alcance === formDataNacional.alcance
          ? nacionalAjustado
          : atual,
      );
      if (acimaDeAjustado !== formData.acimaDe) {
        // O valor arredondado/limitado é o que ficou gravado: o campo o mostra.
        setFormData((prev) =>
          prev.acimaDe === formData.acimaDe
            ? { ...prev, acimaDe: acimaDeAjustado }
            : prev,
        );
      }
      if (
        gravaRegras &&
        mexeu.taxa &&
        !taxaDescartada &&
        taxaAjustada !== formData.localDeliveryFee
      ) {
        // O valor arredondado/limitado é o que ficou gravado: o campo o acompanha,
        // mas preserva edições feitas durante o await e não toca em negativo descartado.
        setFormData((prev) =>
          Object.is(prev.localDeliveryFee, formData.localDeliveryFee)
            ? { ...prev, localDeliveryFee: taxaAjustada }
            : prev,
        );
      }
      if (alcance !== alcanceAntes) {
        // O alcance foi regravado: o formulário o acompanha, senão ficaria
        // "diferente do salvo" para sempre — mas só se o campo ainda é o de
        // antes do Salvar (os campos seguem editáveis enquanto salva).
        setFormData((prev) =>
          prev.localCepRange === alcanceAntes
            ? { ...prev, localCepRange: alcance }
            : prev,
        );
      }
      if (acaoTransportadoras?.mudou) {
        const salvouTransportadoras = await acaoTransportadoras.salvar();
        if (!montadoRef.current) return;
        if (!salvouTransportadoras) {
          setFalhaAoSalvar(true);
          const partesSalvas = [];
          if (mototaxiSalvoNestaRodada)
            partesSalvas.push("o contato do mototáxi");
          if (gravaRegras) partesSalvas.push("as regras");
          else if (confirmarEntregaNoSalvar)
            partesSalvas.push("a entrega na cidade");
          if (partesSalvas.length)
            avisarSalvamentoParcial(partesSalvas, "as transportadoras não");
          else
            toast.error(
              "As transportadoras não foram salvas. Toque em Tentar de novo.",
            );
          return;
        }
      }
      if (!montadoRef.current) return;
      setFalhaAoSalvar(false);
      // A guarda acompanha o dirty check e os tokens pendentes pelo efeito.
      haptic.success();
      if (taxaDescartada)
        toast.success("Regras de frete salvas!", {
          description: `O valor da entrega que estava no campo não valia e não foi trocado: continua ${taxaGravada === 0 ? "grátis" : `R$ ${reais(taxaGravada)}`}.`,
        });
      else if (regrasMudaram && gravaRegras)
        toast.success("Regras de frete salvas!");
      else if (regrasMudaram)
        // A tela difere do banco, mas nada dela a gravar: o que difere é de
        // outro aparelho. Mandar a tela regravaria o que ela nunca viu; dizer
        // "salvas" seria mentira.
        toast.error("Nada foi salvo: outro aparelho mudou o frete.", {
          description:
            "A tela está diferente do que a loja tem hoje. Saia do Frete e entre de novo para ver o que está valendo.",
        });
      else if (mototaxiSalvoNestaRodada)
        toast.success(
          confirmarEntregaNoSalvar
            ? "Contato do mototáxi salvo e entrega ligada!"
            : "Contato do mototáxi salvo",
        );
      else if (confirmarEntregaNoSalvar)
        toast.success("Entrega na cidade confirmada e ligada!");
    } catch (err) {
      console.error("[AdminShippingView] Error saving configs:", err);
      if (!montadoRef.current) return;
      haptic.error();
      setFalhaAoSalvar(true);
      // Cada gravação com prazo explica o que pode ter sido gravado.
      toast.error(
        err instanceof Error && ehConsultaSemResposta(err)
          ? err.message
          : "Erro ao salvar as configurações.",
      );
    } finally {
      salvandoRef.current = false;
      if (montadoRef.current) setIsSaving(false);
    }
  };

  // ── Botão Salvar do cabeçalho — 4 estados + confirmação da loja nova ──
  const confirmarEntregaDisponivel = entregaPorConfirmar && !faltaAlcance;
  const temAcaoNoTopo = isFormDirty || confirmarEntregaDisponivel;
  const estadoSalvar: "limpo" | "confirmar" | "pendente" | "salvando" | "erro" =
    isSaving
      ? "salvando"
      : falhaAoSalvar && temAcaoNoTopo && isFormDirty
        ? "erro"
        : isFormDirty
          ? "pendente"
          : confirmarEntregaDisponivel
            ? "confirmar"
            : "limpo";
  const podeClicarSalvar =
    !isSaving &&
    !isOffline &&
    !configFalhou &&
    temAcaoNoTopo &&
    !erroMototaxi &&
    (soMototaxiPendente ||
      (!erroLocal && !erroNacional && !retiradaSemEndereco && !soRetiroSemCep));

  // Por que o Salvar está cinza quando o erro mora em "Na sua região" — painel
  // que fecha com erro dentro. A mesma ordem de `podeClicarSalvar`: o mototáxi
  // sempre trava; retirada sem endereço e só-retirada sem CEP só travam quando
  // há outra mudança junto (o mototáxi sozinho salva). Sem mudança pendente nem
  // confirmação pendente o botão já diz "Salvo" e o aviso "Antes de vender"
  // cobre a falta.
  const motivoSalvarTravado = !temAcaoNoTopo
    ? null
    : erroMototaxi
      ? 'Falta corrigir o WhatsApp do mototáxi em "Na sua região" para salvar.'
      : soMototaxiPendente
        ? null
        : retiradaSemEndereco
          ? 'Falta o endereço da loja para a retirada. Cadastre em Minha loja ou mude a forma de entrega em "Na sua região" para salvar.'
          : soRetiroSemCep
            ? 'Falta o CEP da loja para vender só com retirada. Cadastre em Minha loja ou mude a forma de entrega em "Na sua região" para salvar.'
            : null;

  // Map (não Record indexado por variável): indexação dinâmica dispara
  // `security/detect-object-injection` do eslint e o teto do lint reprova
  // warning novo — mesmo padrão de `PONTO_TOM` em primitivas-direcao-d.tsx.
  const BOTAO_SALVAR_POR_ESTADO = new Map<
    typeof estadoSalvar,
    { estilo: string; rotulo: string; icone: ReactNode }
  >([
    [
      "limpo",
      {
        estilo:
          "border border-solid border-admin-border bg-transparent text-[hsl(var(--admin-text-soft))]",
        rotulo: "Salvo",
        icone: <Check className="size-3.5" />,
      },
    ],
    [
      "confirmar",
      {
        estilo: "bg-foreground text-background shadow-lg hover:opacity-90",
        rotulo: "Confirmar entrega",
        icone: <Check className="size-3.5" />,
      },
    ],
    [
      "pendente",
      {
        estilo: "bg-foreground text-background shadow-lg hover:opacity-90",
        rotulo: "Salvar",
        icone: <Save className="size-3.5" />,
      },
    ],
    [
      "salvando",
      {
        estilo: "bg-foreground text-background opacity-70",
        rotulo: "Salvando…",
        icone: <RefreshCw className="size-3.5 animate-spin" />,
      },
    ],
    [
      "erro",
      {
        estilo: "bg-[#BE123C] text-white hover:bg-[#BE123C]",
        rotulo: "Tentar de novo",
        icone: <RefreshCw className="size-3.5" />,
      },
    ],
  ]);
  const infoBotaoSalvar = BOTAO_SALVAR_POR_ESTADO.get(estadoSalvar)!;

  const botaoSalvar = (
    <div aria-live="polite" className="flex shrink-0 items-center">
      <button
        type="button"
        disabled={!podeClicarSalvar}
        style={
          estadoSalvar === "erro"
            ? { backgroundColor: "#BE123C", color: "#fff" }
            : undefined
        }
        onClick={handleSave}
        className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-extrabold transition-all active:scale-95 disabled:pointer-events-none disabled:opacity-50 ${infoBotaoSalvar.estilo}`}
      >
        {infoBotaoSalvar.icone}
        {infoBotaoSalvar.rotulo}
      </button>
    </div>
  );

  const selo = isOffline
    ? "Sem internet"
    : confirmarTransportadoras
      ? "A confirmar"
      : pendencias === 0
        ? "Pronta para vender"
        : pendencias === 1
          ? "Falta 1 coisa para vender"
          : `Faltam ${pendencias} coisas`;

  return (
    <div
      data-frete-painel=""
      className="pb-admin min-h-screen bg-admin-bg text-zinc-100"
    >
      <div className="sticky top-0 z-30 bg-admin-bg/90 px-4 py-3 backdrop-blur-md sm:px-6">
        <header
          data-frete-cabecalho=""
          className="mx-auto max-w-4xl rounded-[20px] border border-admin-border bg-admin-surface p-4 lg:grid lg:max-w-none lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-6"
        >
          <div className="flex items-center gap-1">
            <span data-quatro-so-desktop="" data-quatro-sobretitulo="">
              Operação da loja
            </span>
            <h1 className="min-w-0 break-words text-2xl font-black uppercase italic tracking-tight">
              {NOMES_DO_PAINEL["admin-shipping"]}
            </h1>
            <button
              type="button"
              title="Ajuda e explicação desta tela"
              aria-label="Ajuda e explicação desta tela"
              data-frete-ajuda=""
              onClick={() => setShowHelpModal(true)}
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-[hsl(var(--admin-text-soft))]"
            >
              <HelpCircle aria-hidden="true" className="size-5" />
              <span aria-hidden="true" data-frete-ajuda-rotulo="">
                Ajuda
              </span>
            </button>
          </div>
          <p data-frete-descricao-desktop="">
            Configure a entrega local, a retirada e os envios nacionais.
          </p>
          <div
            data-frete-acoes=""
            className="mt-2 flex flex-wrap items-center justify-between gap-2 lg:mt-0 lg:gap-4"
          >
            <span
              role="status"
              className={`rounded-full border border-admin-border px-2.5 py-1 text-xs font-bold ${pendencias || confirmarTransportadoras ? "text-amber-300" : "text-emerald-300"}`}
            >
              {selo}
            </span>
            {botaoSalvar}
          </div>
          {(erroLocal || erroNacional) && (
            <p className="mt-2 text-xs text-red-300 lg:col-span-2">
              {minimoLocalReservado
                ? erroLocal
                : "Corrija o valor em Frete grátis para salvar."}
            </p>
          )}
          {motivoSalvarTravado && (
            <p className="mt-2 text-xs text-red-300 lg:col-span-2">
              {motivoSalvarTravado}
            </p>
          )}
        </header>
      </div>
      <main
        data-frete-conteudo=""
        className="mx-auto max-w-4xl space-y-4 p-4 sm:px-6 lg:max-w-none xl:space-y-0"
      >
        {!isLoaded ? (
          <div aria-busy="true" className="animate-pulse space-y-4">
            <div className="h-72 rounded-[20px] bg-admin-raised" />
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-24 rounded-[20px] bg-admin-raised" />
            ))}
          </div>
        ) : (
          <>
            {configFalhou && (
              <AvisoDaLojaSemDados
                onTentarDeNovo={() => void refresh({ onlyConfig: true })}
              />
            )}
            {isOffline && (
              <p
                role="status"
                className="rounded-xl border border-admin-border bg-admin-surface p-3 text-[12.5px] text-zinc-400"
              >
                <b>Sem internet.</b> Você pode olhar tudo, mas precisa estar
                online para salvar.
              </p>
            )}
            <h2
              data-frete-titulo-secao=""
              data-quatro-titulo-previa-movel=""
              className="pt-2 text-[11px] font-extrabold uppercase tracking-[0.2em] text-[hsl(var(--admin-text-soft))]"
            >
              <span aria-hidden="true" data-frete-marcador="">
                {"• "}
              </span>
              Como fica para o cliente
            </h2>
            {configDaPrevia && (
              <PreviaDoFrete
                config={configDaPrevia}
                nomesLigados={credsErro || !credsLidas ? null : nomesLigados}
                pendente={isFormDirty}
                pagamentoPeloAppLigado={pagamentoPeloAppLigado}
                promocaoNacionalComPagamento={
                  avisarPromocaoNacionalComPagamento
                }
                promocaoNacionalSemPagamento={
                  avisarPromocaoNacionalSemPagamento
                }
              />
            )}
            {pendencias > 0 && (
              <section aria-label="Antes de vender" className="space-y-3">
                <h2
                  data-frete-titulo-secao=""
                  className="pt-2 text-[11px] font-extrabold uppercase tracking-[0.2em] text-[hsl(var(--admin-text-soft))]"
                >
                  <span aria-hidden="true" data-frete-marcador="">
                    {"• "}
                  </span>
                  Antes de vender
                </h2>
                {faltaEndereco && (
                  <AvisoDaEntrega
                    titulo="Falta o endereço da retirada"
                    detalhe="O cliente precisa saber onde buscar. Cadastre o endereço da loja."
                    botao="Abrir Minha loja"
                    onClick={
                      onNavigate
                        ? () => onNavigate("admin-about-store")
                        : undefined
                    }
                  />
                )}
                {faltaAlcance && (
                  <AvisoDaEntrega
                    titulo="Confira até onde você entrega"
                    detalhe="A faixa escrita não tem números: nenhum CEP recebe a entrega local."
                    botao="Ver Na sua região"
                    onClick={abrirRegiao}
                  />
                )}
                {alcanceCurto && (
                  <AvisoDaEntrega
                    titulo="Confirme até onde você entrega"
                    detalhe={`Hoje a entrega local vale só para ${resumoDoAlcance(configDaPrevia?.originCep, configDaPrevia?.localCepRange)}. Abra "Na sua região" para confirmar "Perto da loja" ou escolher outros CEPs.`}
                    botao="Ver Na sua região"
                    onClick={abrirRegiao}
                  />
                )}
                {faltaCep && (
                  <AvisoDaEntrega
                    titulo="Falta o CEP de onde você envia"
                    detalhe="Sem ele nenhum frete é calculado e ninguém finaliza a compra."
                    botao="Cadastrar em Minha loja"
                    onClick={
                      onNavigate
                        ? () => onNavigate("admin-about-store")
                        : undefined
                    }
                  />
                )}
                {entregaPorConfirmar && (
                  <AvisoDaEntrega
                    titulo="Falta confirmar a entrega na sua região"
                    detalhe={`${textoDaEntregaAConfirmar(configDaPrevia ?? {})} Alcance atual: ${resumoDoAlcance(configDaPrevia?.originCep, configDaPrevia?.localCepRange)}. ${ENQUANTO_NAO_CONFIRMAR_A_ENTREGA}`}
                    botao={
                      faltaAlcance
                        ? "Ver Na sua região"
                        : isSaving
                          ? "Confirmando…"
                          : "Confirmar e ligar entrega"
                    }
                    desabilitado={!faltaAlcance && !podeClicarSalvar}
                    onClick={
                      faltaAlcance
                        ? () => {
                            setPainelAberto((prev) => ({
                              ...prev,
                              local: true,
                            }));
                            agendarScrollParaElemento("painel-frete-local");
                          }
                        : () => {
                            void handleSave(true);
                          }
                    }
                    acaoAdicional={
                      faltaAlcance
                        ? undefined
                        : {
                            botao: "Ver Na sua região",
                            onClick: () => {
                              setPainelAberto((prev) => ({
                                ...prev,
                                local: true,
                              }));
                              agendarScrollParaElemento("painel-frete-local");
                            },
                          }
                    }
                  />
                )}
                {avisarPromocaoNacionalSemPagamento && (
                  <AvisoDaEntrega
                    titulo="O frete grátis por produto pode aparecer fora da sua região, mas a cliente não consegue finalizar sem pagamento pelo app."
                    detalhe="Ative o pagamento pelo app ou desative a promoção nacional. Para entregar fora da sua região pedidos sem nenhum produto com frete grátis, ligue também uma transportadora."
                    botao="Ver pagamento pelo app"
                    onClick={
                      onNavigate
                        ? () => onNavigate("admin-settings", "pagamentos")
                        : undefined
                    }
                    acaoAdicional={{
                      botao: "Configurar transportadoras",
                      onClick: abrirTransportadoras,
                    }}
                  />
                )}
                {faltaTransportadora && !avisarPromocaoNacionalSemPagamento && (
                  <AvisoDaEntrega
                    titulo={
                      avisarPromocaoNacionalComPagamento
                        ? resumoDaPromocaoNacional
                        : "Ninguém de fora da sua região compra"
                    }
                    detalhe={
                      avisarPromocaoNacionalComPagamento
                        ? "Ligue uma transportadora para entregar também os pedidos sem produto marcado."
                        : "Nenhuma transportadora está ligada. Se só vende perto, tudo bem."
                    }
                    botao="Ligar transportadora"
                    onClick={abrirTransportadoras}
                  />
                )}
                {avisarTransportadoraSemPagamento && (
                  <div data-aviso-transportadora-sem-pagamento="">
                    <AvisoDaEntrega
                      titulo={AVISO_DO_FRETE.titulo}
                      detalhe={AVISO_DO_FRETE.detalhe}
                      botao="Ver pagamento pelo app"
                      onClick={
                        onNavigate
                          ? () => onNavigate("admin-settings", "pagamentos")
                          : undefined
                      }
                    />
                  </div>
                )}
              </section>
            )}
            <h2
              data-frete-titulo-secao=""
              className="pt-2 text-[11px] font-extrabold uppercase tracking-[0.2em] text-[hsl(var(--admin-text-soft))]"
            >
              <span aria-hidden="true" data-frete-marcador="">
                {"• "}
              </span>
              O que você escolhe
            </h2>
            <section
              aria-label="De onde sai"
              className={`flex flex-wrap items-center gap-3 rounded-[20px] border bg-admin-surface p-4 ${faltaCep ? "border-amber-500/40" : "border-admin-border"}`}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-admin-raised text-admin-gold">
                <MapPin aria-hidden="true" className="size-5" />
              </span>
              <div className="min-w-[150px] flex-1 break-words">
                <h3 className="text-[15px] font-extrabold">De onde sai</h3>
                <p className="text-[13px] text-[hsl(var(--admin-text-soft))]">
                  {faltaCep
                    ? "Sem CEP: nenhum frete é calculado"
                    : [
                        `CEP ${formatarCepDaLoja(config?.originCep)}`,
                        [config?.storeCity, config?.storeState]
                          .filter(Boolean)
                          .join("/"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("admin-about-store")}
                  className="min-h-11 rounded-xl border border-solid border-admin-border bg-admin-raised px-3 text-[13px] font-bold"
                >
                  {faltaCep ? "Cadastrar" : "Alterar"}
                </button>
              )}
            </section>
            <PainelRecolhivel
              id="painel-frete-local"
              titulo="Na sua região"
              icone={House}
              resumo={resumoPainelLocal}
              aberta={painelAberto.local}
              onToggle={() => alternarPainel("local")}
            >
              <FreteLocalBloco
                mostrarCabecalho={false}
                valor={formData.localDeliveryFee}
                onValor={(valor) =>
                  atualizarFormData((prev) => ({
                    ...prev,
                    localDeliveryFee: valor,
                  }))
                }
                faixa={formData.localCepRange}
                faixaRecusada={recusaDaFaixa?.faixa}
                onFaixa={(faixa) =>
                  atualizarFormData((prev) => ({
                    ...prev,
                    localCepRange: faixa,
                  }))
                }
                coverage={formData.shippingCoverage}
                cidade={config?.storeCity}
                uf={config?.storeState}
                semOrigem={!config?.originCep}
                cepDaLoja={config?.originCep}
                desabilitado={isOffline || configFalhou}
                modo={formData.modo}
                onModo={(modo) =>
                  atualizarFormData((prev) => ({ ...prev, modo }))
                }
                dias={formData.diasDaEntrega}
                onDias={(diasDaEntrega) => {
                  const aceito = aceitarDias(diasDaEntrega);
                  if (aceito)
                    atualizarFormData((prev) => ({ ...prev, diasDaEntrega }));
                  return aceito;
                }}
                enderecoDaLoja={config?.storeAddress}
                onNavigate={onNavigate}
                nomesLigados={credsErro || !credsLidas ? null : nomesLigados}
                pagamentoPeloAppLigado={pagamentoPeloAppLigado}
                promocaoNacionalComPagamento={promocaoNacionalComPagamento}
              />
              <fieldset
                disabled={isOffline || isSaving || !mototaxi.config}
                className="mt-6 space-y-4 border-t border-admin-border pt-5"
              >
                <legend className="text-sm font-bold text-zinc-200">
                  Mototáxi{" "}
                  <span className="ml-2 text-xs font-normal text-zinc-500">
                    opcional
                  </span>
                </legend>
                <p className="text-xs text-zinc-500">
                  Quem faz as entregas para você. O número fica só no painel.
                </p>
                <div className="space-y-1.5">
                  <label
                    htmlFor="mototaxi-whatsapp"
                    className="flex items-center gap-2 text-xs text-zinc-400"
                  >
                    <IconeWhatsapp className="size-4 text-emerald-400" />{" "}
                    WhatsApp do mototáxi
                  </label>
                  <input
                    id="mototaxi-whatsapp"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    value={contatoMototaxi.whatsapp}
                    aria-invalid={erroMototaxi}
                    aria-describedby={
                      erroMototaxi ? "mototaxi-erro" : undefined
                    }
                    onChange={(e) => {
                      setFalhaAoSalvar(false);
                      const whatsapp = e.target.value;
                      setEdicaoMototaxi((edicao) => ({
                        ...edicao,
                        contato: { ...edicao.contato, whatsapp },
                      }));
                    }}
                    className="min-h-11 w-full rounded-xl border border-admin-border bg-admin-surface px-3 text-sm text-zinc-100 disabled:opacity-50"
                    placeholder="(11) 98765-4321"
                  />
                  {erroMototaxi && (
                    <p
                      id="mototaxi-erro"
                      role="alert"
                      className="text-xs text-amber-300"
                    >
                      Informe DDD e número brasileiros válidos. Exemplo: (11)
                      98765-4321.
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="mototaxi-nome"
                    className="text-xs text-zinc-400"
                  >
                    Nome dele (opcional)
                  </label>
                  <input
                    id="mototaxi-nome"
                    type="text"
                    autoComplete="off"
                    maxLength={80}
                    value={contatoMototaxi.nome}
                    onChange={(e) => {
                      setFalhaAoSalvar(false);
                      const nome = e.target.value;
                      setEdicaoMototaxi((edicao) => ({
                        ...edicao,
                        contato: { ...edicao.contato, nome },
                      }));
                    }}
                    className="min-h-11 w-full rounded-xl border border-admin-border bg-admin-surface px-3 text-sm text-zinc-100 disabled:opacity-50"
                  />
                </div>
                <p className="text-xs text-zinc-500">
                  No pedido de entrega local aparece “Enviar ao mototáxi”, com a
                  mensagem pronta.
                </p>
              </fieldset>
              {mototaxi.erro && (
                <div role="alert" className="mt-3 text-xs text-amber-300">
                  Não foi possível carregar o mototáxi.{" "}
                  <button
                    type="button"
                    onClick={mototaxi.recarregar}
                    className="min-h-11 underline"
                  >
                    Tentar carregar de novo
                  </button>
                </div>
              )}
            </PainelRecolhivel>
            <PainelRecolhivel
              id="painel-frete-nacional"
              titulo="Fora da sua região"
              icone={Truck}
              resumo={
                transportadorasPendentes
                  ? `${resumoPainelNacional} · chave digitada — falta salvar`
                  : resumoPainelNacional
              }
              aberta={painelAberto.nacional}
              onToggle={() => alternarPainel("nacional")}
            >
              <FreteNacionalBloco
                coverage={formData.shippingCoverage}
                onCoverage={(shippingCoverage) =>
                  atualizarFormData((prev) => ({ ...prev, shippingCoverage }))
                }
                desabilitado={isOffline || configFalhou}
              >
                <TransportadorasSection
                  active={active}
                  onErroMudou={setCredsErro}
                  onLeituraPendenteMudou={setTransportadorasEmLeitura}
                  onDirtyMudou={marcarTransportadorasPendentes}
                  onLigadosMudou={onLigadosDasTransportadorasMudou}
                  onSalvarMudou={registrarSalvarTransportadoras}
                  onEscolhaMudou={escolhaTransportadorasMudou}
                  desabilitado={isOffline}
                />
              </FreteNacionalBloco>
            </PainelRecolhivel>
            <PainelRecolhivel
              id="painel-frete-gratis"
              titulo="Frete grátis"
              icone={Gift}
              resumo={`Na região: ${resumoGratisLocal} · Fora: ${resumoDaEstrategiaNacional(configDaPrevia ?? config)}`}
              aberta={painelAberto.estrategiasLocais}
              onToggle={() => alternarPainel("estrategiasLocais")}
              comPendencia={!!erroLocal || !!erroNacional}
            >
              <div
                role="tablist"
                aria-label="Onde dar frete grátis"
                className="mb-4 flex rounded-full bg-admin-bg p-1"
              >
                {(["local", "nacional"] as const).map((aba) => (
                  <button
                    key={aba}
                    type="button"
                    role="tab"
                    id={`aba-gratis-${aba}`}
                    aria-controls={`gratis-${aba}`}
                    aria-selected={abaGratis === aba}
                    tabIndex={abaGratis === aba ? 0 : -1}
                    onClick={() => setAbaGratis(aba)}
                    onKeyDown={(evento) => {
                      if (
                        evento.altKey ||
                        evento.ctrlKey ||
                        evento.metaKey ||
                        evento.shiftKey
                      )
                        return;
                      let destino: typeof aba;
                      switch (evento.key) {
                        case "ArrowLeft":
                        case "ArrowRight":
                          destino = aba === "local" ? "nacional" : "local";
                          break;
                        case "Home":
                          destino = "local";
                          break;
                        case "End":
                          destino = "nacional";
                          break;
                        default:
                          return;
                      }
                      evento.preventDefault();
                      setAbaGratis(destino);
                      evento.currentTarget.parentElement
                        ?.querySelector<HTMLButtonElement>(
                          `#aba-gratis-${destino}`,
                        )
                        ?.focus();
                    }}
                    className={`min-h-11 min-w-0 flex-1 rounded-full px-2 text-xs font-bold ${abaGratis === aba ? "border border-solid border-foreground bg-admin-hover text-foreground" : "text-zinc-300"}`}
                  >
                    {aba === "local" ? "Na sua região" : "Fora da região"}
                    {(aba === "local" ? erroLocal : erroNacional) && (
                      <span className="block text-red-300">
                        Corrija o valor
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div
                role="tabpanel"
                id="gratis-local"
                aria-labelledby="aba-gratis-local"
                hidden={abaGratis !== "local"}
              >
                <FreteGratisBloco
                  mostrarCabecalho={false}
                  preset={formData.preset}
                  acimaDe={formData.acimaDe}
                  onEscolher={(preset) => {
                    haptic.light();
                    atualizarFormData((prev) => ({
                      ...prev,
                      preset,
                      acimaDe:
                        preset === "acima_de_valor" && prev.acimaDe === 0
                          ? 100
                          : prev.acimaDe,
                    }));
                  }}
                  onAcimaDe={(acimaDe) =>
                    atualizarFormData((prev) => ({ ...prev, acimaDe }))
                  }
                  desabilitado={isOffline || configFalhou}
                />
              </div>
              <div
                role="tabpanel"
                id="gratis-nacional"
                aria-labelledby="aba-gratis-nacional"
                hidden={abaGratis !== "nacional"}
              >
                <EstrategiaNacionalBloco
                  mostrarCabecalho={false}
                  estrategia={formDataNacional.estrategia}
                  minimo={formDataNacional.minimo}
                  tipoDesconto={formDataNacional.tipoDesconto}
                  valorDesconto={formDataNacional.valorDesconto}
                  alcance={formDataNacional.alcance}
                  onEscolherEstrategia={escolherEstrategiaNacional}
                  onMinimo={(minimo) => {
                    setMinimoNacionalDescartado(false);
                    atualizarFormDataNacional((prev) => ({ ...prev, minimo }));
                  }}
                  onTipoDesconto={(tipoDesconto) =>
                    atualizarFormDataNacional((prev) => ({
                      ...prev,
                      tipoDesconto,
                    }))
                  }
                  onValorDesconto={(valorDesconto) =>
                    atualizarFormDataNacional((prev) => ({
                      ...prev,
                      valorDesconto,
                    }))
                  }
                  onAlcance={(alcance) =>
                    atualizarFormDataNacional((prev) => ({
                      ...prev,
                      alcance,
                    }))
                  }
                  desabilitado={isOffline || configFalhou}
                />
                {(minimoNacionalDescartado || erroNacional) && (
                  <p role="alert" className="mt-2 text-[12.5px] text-red-300">
                    {minimoNacionalDescartado &&
                      "A estratégia de frete foi alterada em outro aparelho; revise o valor mínimo antes de salvar."}
                    {minimoNacionalDescartado && erroNacional && <br />}
                    {erroNacional}
                  </p>
                )}
              </div>
            </PainelRecolhivel>
            <PainelRecolhivel
              id="painel-frete-avancado"
              titulo="Avançado"
              icone={SlidersHorizontal}
              resumo="Consultas de frete e etiquetas de envio"
              aberta={painelAberto.consultas}
              onToggle={() => alternarPainel("consultas")}
            >
              <h3 className="text-sm font-bold">Consultas de frete</h3>
              <p className="mb-3 text-[12.5px] text-[hsl(var(--admin-text-soft))]">
                As últimas cotações feitas para os seus clientes.
              </p>
              {painelAberto.consultas && <HistoricoCotacoesSection />}
              <h3 className="mt-5 text-sm font-bold">Etiquetas de envio</h3>
              <p className="mt-2 text-[12.5px] text-[hsl(var(--admin-text-soft))]">
                Ficam no próprio pedido: abra Pedidos, toque no pedido e use
                “Etiqueta de envio”.
              </p>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("admin-orders")}
                  className="mt-2 min-h-11 rounded-xl border border-solid border-admin-border px-3 text-xs font-bold"
                >
                  Abrir Pedidos
                </button>
              )}
            </PainelRecolhivel>
            <p className="text-xs leading-relaxed text-[hsl(var(--admin-text-soft))]">
              Mexeu em algo? Toque em Salvar, no alto. A chave de cada
              transportadora é salva dentro dela.
            </p>
          </>
        )}
      </main>
      <AdminHelpModal
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title="Ajuda — Entrega e frete"
      >
        <p>
          Em Na sua região, escolha como você entrega ou oferece retirada. Em
          Fora da sua região, escolha se vende por transportadora e toque no
          nome dela para conectar a chave.
        </p>
        <p>
          Frete grátis reúne as regras da sua região e de fora em abas
          separadas. O preço fora da região vem da transportadora, cotado na
          hora — não há taxa fixa.
        </p>
        <p>
          O CEP e o endereço de onde sai são cadastrados em Minha loja.
          Consultas e etiquetas ficam em Avançado.
        </p>
        <p>
          Toque em Salvar no topo para gravar as regras e quem está ligado. A
          chave de acesso é salva dentro da folha da transportadora.
        </p>
      </AdminHelpModal>
    </div>
  );
});

function AvisoDaEntrega({
  titulo,
  detalhe,
  botao,
  desabilitado = false,
  onClick,
  acaoAdicional,
}: {
  readonly titulo: string;
  readonly detalhe: string;
  readonly botao: string;
  readonly desabilitado?: boolean;
  readonly onClick?: () => void;
  readonly acaoAdicional?: { botao: string; onClick: () => void };
}) {
  const acoes = [{ botao, onClick, desabilitado }];
  if (acaoAdicional) acoes.push({ ...acaoAdicional, desabilitado: false });
  const acoesVisiveis = acoes.filter((acao) => acao.onClick);
  return (
    <div
      role="status"
      data-frete-aviso=""
      className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 p-3 text-amber-300"
    >
      <p className="flex items-start gap-2 text-[13px] font-bold">
        <AlertCircle aria-hidden="true" className="size-[18px] shrink-0" />
        {titulo}
      </p>
      <p className="mt-1 text-[12.5px]">{detalhe}</p>
      {acoesVisiveis.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {acoesVisiveis.map(({ botao: rotulo, onClick, desabilitado }) => (
            <button
              key={rotulo}
              type="button"
              disabled={desabilitado}
              onClick={onClick}
              className="min-h-11 rounded-lg border border-solid border-amber-500/30 px-3 text-xs font-bold disabled:pointer-events-none disabled:opacity-50"
            >
              {rotulo}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
