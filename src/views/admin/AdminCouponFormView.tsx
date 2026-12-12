import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { CupomNaoEncontrado } from "@/components/admin/coupons/CupomNaoEncontrado";
import { QuemPodeUsarOCupom } from "@/components/admin/coupons/QuemPodeUsarOCupom";
import {
  CAMPO,
  FOCO,
  INTERRUPTOR,
  PRIMARIO,
  SECUNDARIO,
  Selo,
} from "@/components/admin/coupons/apresentacao";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useCoupons } from "@/hooks/useCoupons";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  codigoDoCupomParaSalvar,
  normalizarCodigoDoCupom,
} from "@/lib/codigo-do-cupom";
import {
  AVISO_CUPOM_PODE_COBRIR_A_COMPRA,
  AVISO_CUPOM_PODE_COBRIR_E_LOJA_SO_NO_APP,
  cupomPodeCobrirACompraInteira,
} from "@/lib/cupom-que-cobre-a-compra";
import { porcentagem } from "@/lib/cupons-do-checkout";
import { mensagemDeErroDeSessaoDoPainel } from "@/lib/erro-de-sessao-do-painel";
import { AVISO_CODIGO_DO_CUPOM_REPETIDO } from "@/lib/erro-do-cupom";
import { parseValorBR } from "@/lib/financeiro";
import { lerLimiteDeUsosDoCupom } from "@/lib/limite-de-usos-do-cupom";
import { formasNaEntregaOferecidas } from "@/lib/loja-se-preparando";
import { pluralizar } from "@/lib/pluralizar";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  ehConsultaSemResposta,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { arredondarParaCentavos, cn, formatCurrency } from "@/lib/utils";
import type { ClienteDoCupom, Coupon, View } from "@/types";
import { camposQueMudaram } from "@/utils/campos-mexidos-do-produto";
import { haptic } from "@/utils/haptic";
import { rotuloDoCupom } from "@/utils/status-do-cupom";
import {
  dataEscolhidaParaValidade,
  validadeParaDataDoInput,
} from "@/utils/validade-do-cupom";
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  Percent,
  Save,
  Shuffle,
  Ticket,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import "@/components/admin/coupons/cupons-desktop.css";

interface AdminCouponFormViewProps {
  couponId?: string;
  onNavigate: (view: View, id?: string) => void;
  onSetDirty?: (dirty: boolean) => void;
}

/**
 * O que a tela decide mandar, na mesma forma para o formulário e para o que ela
 * leu ao abrir (`camposQueMudaram` compara os dois). Validade vazia vira `null`
 * aqui: `undefined` seria lido como "não mexi" e limpar a validade não gravaria.
 */
function remendoDoCupom(c: Partial<Coupon>, code: string) {
  return {
    code,
    type: c.type,
    value: c.value ?? 0,
    minPurchase: c.minPurchase ?? 0,
    usageLimit: c.usageLimit ?? 0,
    validUntil: c.validUntil ?? null,
    active: c.active,
  };
}

const LIMITE_DO_CODIGO_DO_CUPOM = 40;

const AVISO_VALIDADE_INCOMPLETA =
  "Digite a validade com o ano completo, ex.: 31/12/2027";

/**
 * Campos que o salvar pode recusar. Cada recusa vira, além do aviso passageiro
 * (toast), um texto fixo junto do campo, o campo marcado (`aria-invalid`) e o
 * foco nele: quem usa só o teclado, ou perdeu o aviso de 4 segundos, sabe qual
 * dos campos está errado. Mesmo molde do aviso da validade.
 */
type CampoDoCupom =
  | "code"
  | "value"
  | "minPurchase"
  | "usageLimit"
  | "clientes";

function idDoCampo(campo: CampoDoCupom): string {
  switch (campo) {
    case "code":
      return "coupon-code";
    case "value":
      return "coupon-value";
    case "minPurchase":
      return "coupon-min-purchase";
    case "usageLimit":
      return "coupon-usage-limit";
    case "clientes":
      return "coupon-clientes-busca";
  }
}

/** Região "Quem pode usar": destino do foco quando a busca de clientes está travada. */
const ID_DA_REGIAO_DE_CLIENTES = "coupon-quem-pode-usar";

const idDoErro = (campo: CampoDoCupom) => `${idDoCampo(campo)}-erro`;

const AVISO_NUMERO_INCOMPLETO =
  "Número incompleto: termine de digitar ou apague o campo.";

/**
 * No campo numérico, texto pela metade ("1e", "-") pode deixar o value vazio
 * com `validity.badInput`; confira o navegador NA HORA de salvar. Campos de
 * texto são validados pelo conteúdo, não pela conversão nativa do navegador.
 */
const CAMPOS_DE_NUMERO: readonly CampoDoCupom[] = ["value", "minPurchase"];

const numeroDigitadoIncompleto = (campo: CampoDoCupom): boolean =>
  (document.getElementById(idDoCampo(campo)) as HTMLInputElement | null)
    ?.validity?.badInput === true;

// O texto preserva vírgula e milhar até o parser: type="number" pode perder
// a vírgula antes de o onFlush receber "1.200,00". Sem máscara para não
// arredondar/descartar as casas excedentes que o Salvar precisa recusar.
function dinheiroParaEditar(valor: number | undefined): string {
  return Number.isFinite(valor) && valor !== 0
    ? (valor ?? 0).toLocaleString("pt-BR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : "";
}

// Só as bordas podem ter espaços. Não transforme "1 200,00" em outro número
// removendo um caractere que a pessoa digitou no meio do dinheiro. O prefixo
// "R$ " (colado de um valor formatado) sai antes, como no EstornoCard.
function dinheiroDoTexto(texto: string): number {
  const limpo = texto.trim().replace(/^R\$\s*/i, "");
  return /\s/.test(limpo) ? Number.NaN : (parseValorBR(limpo) ?? Number.NaN);
}

// Só número monetário com 3+ casas depois da vírgula (ou notação científica no
// número cru): texto com "e" ("sem", "zero", "10 reais") segue para a mensagem
// de valor inválido; "1e2"/"1e-3" viram NaN no parseValorBR e também são
// recusados lá.
function dinheiroComMaisDeDuasCasas(
  textoDigitado: string | null,
  numero: number,
): boolean {
  if (textoDigitado === null) {
    if (!Number.isFinite(numero)) return false;
    const texto = String(numero);
    return texto.includes("e") || (texto.split(".")[1] ?? "").length > 2;
  }
  const limpo = textoDigitado.trim().replace(/^R\$\s*/i, "");
  const partes = limpo.split(",");
  if (partes.length !== 2) return false;
  const [inteira = "", decimal = ""] = partes;
  if (!/^\d{3,}$/.test(decimal)) return false;
  if (/^\d+$/.test(inteira)) return true;
  const grupos = inteira.split(".");
  return (
    grupos.length > 1 &&
    /^\d{1,3}$/.test(grupos[0] ?? "") &&
    grupos.slice(1).every((g) => /^\d{3}$/.test(g))
  );
}

function ErroDoCampo({
  id,
  mensagem,
}: {
  readonly id: string;
  readonly mensagem: string | null;
}) {
  if (!mensagem) return null;
  return (
    <p id={id} role="alert" className="text-xs font-medium text-red-300">
      {mensagem}
    </p>
  );
}

/** O banco recusou por falta de permissão (42501): administradora rebaixada. */
function semPermissaoDeAdmin(erro: unknown): boolean {
  return (erro as { code?: string } | null)?.code === "42501";
}

function mesmoIdDeCupom(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

export const AdminCouponFormView = memo(function AdminCouponFormView(
  props: AdminCouponFormViewProps,
) {
  // Outra identidade começa vazia, inclusive os campos com debounce e a lista
  // de clientes. A desmontagem também invalida as respostas do cupom anterior.
  return <FormularioDoCupom key={props.couponId ?? "novo"} {...props} />;
});

function FormularioDoCupom({
  couponId,
  onNavigate,
  onSetDirty,
}: AdminCouponFormViewProps) {
  const {
    coupons,
    loading,
    erroDaListagem,
    addCoupon,
    updateCoupon,
    alcanceSuportado,
    alcanceSondado,
    listarClientesDoCupom,
    definirClientesDoCupom,
    buscarClientesParaCupom,
    refreshCoupons,
  } = useCoupons(true, true);
  const isOffline = useOnlineStatus();
  const { config } = useStore();
  // Nenhuma forma "na retirada/entrega" ligada: a loja só recebe pelo app, e
  // um cupom que zera a compra deixa a cliente sem caminho para fechar.
  // `formasNaEntregaOferecidas`: a loja nova que ainda não confirmou o
  // pagamento na entrega (20261655000000) também não o oferece (lote 746).
  const lojaSoRecebePeloApp = formasNaEntregaOferecidas(config).length === 0;
  const [isSubmitting, setIsSubmitting] = useState(false);
  // ADMIN-060 (o mesmo do formulário de produto): a lojista pode sair da tela
  // durante o "Salvando…" (internet lenta). Quando a gravação termina, só a
  // tela ainda montada leva à lista de cupons e zera o aviso de "alterações
  // não salvas" — senão ela era puxada de volta e o aviso da tela em que
  // estava agora sumia.
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  const {
    registro: registroDeRascunho,
    temRascunhoPendente,
    descarregarRascunhos,
    limparRascunhos,
  } = useRascunhosBufferizados();
  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  });
  const [previaAberta, setPreviaAberta] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia?.("(min-width: 1280px)").matches === true,
  );
  // null = ainda não editado: exibe o valor carregado sem alterar seus centavos.
  // Inválido permanece visível e vira NaN; só no mínimo vazio significa zero.
  const [textoValorFixo, setTextoValorFixo] = useState<string | null>(null);
  const [textoMinimo, setTextoMinimo] = useState<string | null>(null);
  const [textoLimite, setTextoLimite] = useState<string | null>(null);
  const codigoDigitadoRef = useRef<string | null>(null);
  const valorDigitadoRef = useRef<string | null>(null);
  const minimoDigitadoRef = useRef<string | null>(null);
  const limiteDigitadoRef = useRef<string | null>(null);
  // Validade que já passou: pergunta antes de salvar (como o editor de banner).
  const [confirmarVencido, setConfirmarVencido] = useState(false);
  useVoltarFechaAFolha(
    confirmarVencido,
    () => setConfirmarVencido(false),
    true,
  );
  const vencidoConfirmadoRef = useRef(false);
  const salvandoRef = useRef(false);
  // Texto do campo de data enquanto a data digitada ainda está incompleta.
  const [rascunhoValidade, setRascunhoValidade] = useState<string | null>(null);
  // Data digitada que a tela não entendeu NÃO vira "sem validade": barra o
  // salvar. O aviso ao lado do campo só aparece ao sair dele ou ao tentar
  // salvar, para não piscar enquanto ela ainda digita o ano.
  const campoValidadeRef = useRef<HTMLInputElement>(null);
  const [avisarValidade, setAvisarValidade] = useState(false);
  // Espelha `validity.badInput` para habilitar "Limpar validade" sem ler o ref
  // no render; `limpezaValidade` remonta o `<input type="date">` ao limpar para
  // apagar o texto parcial mantido pelo navegador quando `value` já era "".
  const [validadeIncompletaNoCampo, setValidadeIncompletaNoCampo] =
    useState(false);
  const [limpezaValidade, setLimpezaValidade] = useState(0);
  // Vale o que o campo diz NA HORA: o navegador deixa o value vazio (com
  // `badInput`) em 31/02 ou em dia e mês sem ano, e nem sempre dispara evento.
  const validadeDigitadaNaoEntendida = () =>
    rascunhoValidade !== null ||
    campoValidadeRef.current?.validity?.badInput === true;
  const previaBotaoRef = useRef<HTMLButtonElement>(null);

  // A última recusa do salvar, no campo que a causou (uma por vez: o salvar
  // para na primeira). Some ao editar o campo e a cada novo "Salvar".
  const [erroDeCampo, setErroDeCampo] = useState<{
    campo: CampoDoCupom;
    mensagem: string;
  } | null>(null);
  const erroDe = (campo: CampoDoCupom): string | null =>
    erroDeCampo?.campo === campo ? erroDeCampo.mensagem : null;
  const limparErroDe = (campo: CampoDoCupom) =>
    setErroDeCampo((atual) => (atual?.campo === campo ? null : atual));
  // Só o campo marcado ganha `aria-invalid` e aponta para o texto do erro.
  const ariaDoErro = (campo: CampoDoCupom) =>
    erroDe(campo)
      ? { "aria-invalid": true as const, "aria-describedby": idDoErro(campo) }
      : {};
  const recusarCampo = (campo: CampoDoCupom, mensagem: string) => {
    setErroDeCampo({ campo, mensagem });
    toast.error(mensagem);
    // A busca de clientes fica travada enquanto a lista carrega ou falha:
    // nesse caso o foco vai para a região inteira.
    const alvo = document.getElementById(idDoCampo(campo));
    const foco =
      alvo && !(alvo as HTMLInputElement).disabled
        ? alvo
        : campo === "clientes"
          ? document.getElementById(ID_DA_REGIAO_DE_CLIENTES)
          : null;
    foco?.focus();
  };

  const [formData, setFormData] = useState<Partial<Coupon>>({
    code: "",
    type: "percentage",
    value: 0,
    active: true,
    usageLimit: 0,
    minPurchase: 0,
    alcance: "codigo",
  });

  const [initialData, setInitialData] = useState<Partial<Coupon>>({
    code: "",
    type: "percentage",
    value: 0,
    active: true,
    usageLimit: 0,
    minPurchase: 0,
    alcance: "codigo",
  });

  const textoDoLimite = textoLimite ?? String(formData.usageLimit || "");
  const cupomPodeZerar = cupomPodeCobrirACompraInteira(formData);
  const valorDoCupom = formData.value ?? 0;
  const avisarCupomFixoSemMinimo =
    lojaSoRecebePeloApp &&
    formData.type === "fixed" &&
    Number.isFinite(valorDoCupom) &&
    valorDoCupom > 0 &&
    (formData.minPurchase ?? 0) === 0;
  const limiteDeUsos = lerLimiteDeUsosDoCupom(textoDoLimite);

  // Laudo 0109 (A4): a decisão editar×criar MORAVA na lista carregada
  // (`coupons.find`) — o fetch falhou, o salvamento virava INSERT, a
  // constraint de código único recusava, e trocando o código para
  // "destravar" nascia um SEGUNDO cupom com o antigo vivo. O couponId
  // existe na rota e é ELE quem decide.
  const isEditing = Boolean(couponId);

  // Frente B (28/09/2026): as contas de um cupom exclusivo. Carregadas do
  // servidor ao editar; gravadas DEPOIS do cupom (falha fechada: exclusivo
  // sem lista vale para ninguém).
  const [clientes, setClientes] = useState<ClienteDoCupom[]>([]);
  const [clientesIniciais, setClientesIniciais] = useState<string[]>([]);
  // Estado EXPLÍCITO da lista gravada (revisão, B2): enquanto ela não
  // carregou, `[]` NÃO é "ninguém" — editar e salvar ficam travados, senão o
  // salvar trocaria a lista real por uma vazia/parcial sem aviso.
  const [listaDoExclusivo, setListaDoExclusivo] = useState<
    "nao_se_aplica" | "carregando" | "ok" | "falhou"
  >("nao_se_aplica");
  const [tentativaDaLista, setTentativaDaLista] = useState(0);
  const [cupomCarregadoParaId, setCupomCarregadoParaId] = useState<
    string | null
  >(null);
  const editingCoupon = couponId
    ? coupons.find((c) => mesmoIdDeCupom(c.id, couponId))
    : null;
  const cupomNaoEncontrado =
    isEditing &&
    !loading &&
    !erroDaListagem &&
    !editingCoupon &&
    cupomCarregadoParaId !== couponId;

  // Laudo 0109 (A5): o efeito antigo dependia de `[couponId, coupons]` e
  // fazia `setFormData(data)` sem guarda — abrir o form, digitar rápido e a
  // resposta do fetch chegar (nova array em `coupons`) apagava o que o
  // lojista tinha digitado, em rede de celular. Duas travas: (1) inicializa
  // UMA vez por cupom (ref abaixo); (2) o que o lojista JÁ digitou —
  // diferente do estado vazio de partida — vence, e o resto vem do banco.
  const cupomInicializadoRef = useRef<string | null>(null);
  // O cupom como o BANCO estava quando a tela o leu (antes da mesclagem com o
  // que ela já digitou): é contra ele que o salvar vê o que ela mexeu.
  const lidoAoAbrirRef = useRef<
    (Partial<Coupon> & Pick<Coupon, "type" | "value">) | null
  >(null);
  useEffect(() => {
    if (!couponId || coupons.length === 0) return;
    if (cupomInicializadoRef.current === couponId) return;
    const editing = coupons.find((c) => mesmoIdDeCupom(c.id, couponId));
    if (!editing) return;
    const carregado = {
      code: editing.code,
      type: editing.type,
      value: editing.value,
      minPurchase: editing.minPurchase || 0,
      usageLimit: editing.usageLimit || 0,
      validUntil: editing.validUntil,
      active: editing.active,
      alcance: editing.alcance ?? "codigo",
    };
    const mesclado = {
      code: formData.code !== "" ? formData.code : carregado.code,
      type: formData.type !== "percentage" ? formData.type : carregado.type,
      value: Number(formData.value) !== 0 ? formData.value : carregado.value,
      minPurchase:
        Number(formData.minPurchase) !== 0
          ? formData.minPurchase
          : carregado.minPurchase,
      // Edições do limite ficam no rascunho de texto, não no dado carregado.
      usageLimit: carregado.usageLimit,
      validUntil:
        formData.validUntil !== undefined
          ? formData.validUntil
          : carregado.validUntil,
      active: formData.active !== true ? formData.active : carregado.active,
      alcance:
        formData.alcance !== "codigo" ? formData.alcance : carregado.alcance,
    };
    lidoAoAbrirRef.current = carregado;
    setFormData(mesclado);
    // `initialData` recebe o que o BANCO tinha (`carregado`), nunca o
    // MESCLADO: tudo que o compara com o formulário (o alcance a enviar, a
    // validade que pede confirmação, o código que não se renomeia, o aviso de
    // "descartar") pergunta "o que ela mudou em relação ao banco?". Com o
    // mesclado, o que ela escolheu ANTES de a carga chegar virava "estado
    // inicial" e sumia dessas perguntas: o cupom público seguia público
    // enquanto a lista de clientes era gravada.
    setInitialData(carregado);
    cupomInicializadoRef.current = couponId;
    setCupomCarregadoParaId(couponId);
    // `formData` entra de propósito: a mesclagem precisa do que o lojista
    // já digitou nesta tela antes da carga chegar.
  }, [couponId, coupons, formData]);

  // Lista do exclusivo: depende só de VALORES (id e alcance gravado) — um
  // array novo de `coupons` (o fetch do hook chegando) não cancela a carga.
  const alcanceGravado = editingCoupon?.alcance;
  const idDoCupomEditado = editingCoupon?.id;
  useEffect(() => {
    if (
      !idDoCupomEditado ||
      !alcanceSuportado ||
      alcanceGravado !== "exclusivo"
    ) {
      // O alcance deixou de ser exclusivo (inclusive o otimista revertido de
      // um salvar que falhou) ou o banco desta loja nem tem o "quem pode
      // usar": a lista não se aplica e nada fica travado (revisão, 2ª
      // rodada, R2-b).
      setListaDoExclusivo("nao_se_aplica");
      return;
    }
    let vivo = true;
    setListaDoExclusivo("carregando");
    listarClientesDoCupom(idDoCupomEditado)
      .then((lista) => {
        if (!vivo) return;
        setClientes(lista);
        setClientesIniciais(lista.map((c) => c.id).sort());
        setListaDoExclusivo("ok");
      })
      .catch((erro) => {
        if (!vivo) return;
        setListaDoExclusivo("falhou");
        // Administradora rebaixada: o banco recusa a lista (42501). Dizer o
        // motivo real — "tente de novo" não resolveria.
        toast.error(
          semPermissaoDeAdmin(erro)
            ? "Sua conta não tem mais permissão de administrador para ver os clientes deste cupom."
            : "Não foi possível carregar os clientes deste cupom.",
        );
      });
    return () => {
      vivo = false;
    };
  }, [
    idDoCupomEditado,
    alcanceGravado,
    alcanceSuportado,
    listarClientesDoCupom,
    tentativaDaLista,
  ]);
  const listaTravada =
    listaDoExclusivo === "carregando" || listaDoExclusivo === "falhou";

  const idsDosClientes = clientes.map((c) => c.id).sort();
  const clientesMudaram =
    idsDosClientes.join(",") !== clientesIniciais.join(",");

  // Código difícil de adivinhar para cupom exclusivo/secreto (sem 0/O/1/I).
  function gerarCodigo(): void {
    const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint32Array(8);
    crypto.getRandomValues(bytes);
    const codigo = Array.from(bytes, (b) => letras[b % letras.length]).join("");
    codigoDigitadoRef.current = null;
    setFormData((prev) => ({ ...prev, code: codigo }));
  }

  // Track form dirty state to prevent accidental discards
  const isDirty =
    temRascunhoPendente ||
    rascunhoValidade !== null ||
    isSubmitting ||
    (formData.code || "") !== (initialData.code || "") ||
    formData.type !== initialData.type ||
    Number(formData.value) !== Number(initialData.value) ||
    formData.active !== initialData.active ||
    limiteDeUsos !== initialData.usageLimit ||
    Number(formData.minPurchase) !== Number(initialData.minPurchase) ||
    formData.validUntil !== initialData.validUntil ||
    formData.alcance !== initialData.alcance ||
    clientesMudaram;

  useEffect(() => {
    onSetDirtyRef.current?.(cupomNaoEncontrado ? false : isDirty);
  }, [cupomNaoEncontrado, isDirty]);

  useEffect(() => () => onSetDirtyRef.current?.(false), []);

  const handleSubmit = async () => {
    if (salvandoRef.current) return;
    salvandoRef.current = true;
    try {
      // "Salvar mesmo assim" vale só para ESTA chamada: lida e zerada antes de
      // qualquer retorno antecipado.
      const jaConfirmouVencido = vencidoConfirmadoRef.current;
      vencidoConfirmadoRef.current = false;
      if (isOffline) {
        toast.error("Sem conexão com a internet", {
          description:
            "Você precisa estar online para salvar ou alterar cupons.",
        });
        return;
      }

      // Nova tentativa: a recusa anterior sai; se esta também falhar, entra a nova.
      descarregarRascunhos();
      setErroDeCampo(null);

      const cleanCode = codigoDoCupomParaSalvar(
        codigoDigitadoRef.current ?? formData.code,
        initialData.code,
      );
      if (!cleanCode) {
        recusarCampo("code", "O código do cupom é obrigatório.");
        return;
      }
      if (
        cleanCode !== initialData.code &&
        Array.from(cleanCode).length > LIMITE_DO_CODIGO_DO_CUPOM
      ) {
        recusarCampo(
          "code",
          `Use um código com até ${LIMITE_DO_CODIGO_DO_CUPOM} caracteres.`,
        );
        return;
      }
      const codigoNormalizado = normalizarCodigoDoCupom(cleanCode);
      if (
        (!isEditing || cleanCode !== initialData.code) &&
        coupons.some(
          (cupom) =>
            !mesmoIdDeCupom(cupom.id, couponId) &&
            normalizarCodigoDoCupom(cupom.code) === codigoNormalizado,
        )
      ) {
        recusarCampo("code", AVISO_CODIGO_DO_CUPOM_REPETIDO);
        return;
      }

      for (const campo of CAMPOS_DE_NUMERO) {
        if (numeroDigitadoIncompleto(campo)) {
          recusarCampo(campo, AVISO_NUMERO_INCOMPLETO);
          return;
        }
      }

      const percentual = formData.type === "percentage";
      const valorVivo = valorDigitadoRef.current;
      const textoValorEfetivo =
        !percentual && valorVivo !== null ? valorVivo : textoValorFixo;
      const value =
        valorVivo !== null
          ? percentual
            ? Number(valorVivo)
            : Number.isFinite(formData.value) &&
                valorVivo === dinheiroParaEditar(formData.value)
              ? (formData.value ?? 0)
              : dinheiroDoTexto(valorVivo)
          : (formData.value ?? 0);
      const minimoVivo = minimoDigitadoRef.current;
      const textoMinimoEfetivo = minimoVivo !== null ? minimoVivo : textoMinimo;
      const minPurchase =
        minimoVivo !== null
          ? Number.isFinite(formData.minPurchase) &&
            minimoVivo === dinheiroParaEditar(formData.minPurchase)
            ? (formData.minPurchase ?? 0)
            : minimoVivo.trim() === ""
              ? 0
              : dinheiroDoTexto(minimoVivo)
          : (formData.minPurchase ?? 0);

      if (value <= 0) {
        recusarCampo("value", "O valor do desconto deve ser maior que zero.");
        return;
      }

      if (formData.type === "percentage" && value > 100) {
        recusarCampo(
          "value",
          "O valor do desconto em porcentagem não pode ser maior que 100%.",
        );
        return;
      }

      // Desconto fixo é dinheiro: o servidor o usa cru, então 7,505 deixava o
      // total 1 centavo fora da conta da ficha. Confere o TEXTO do número (em
      // ponto flutuante 7.505 * 100 dá 750.4999...). Cupom já salvo que ela não
      // mexeu no valor nem no tipo não é barrado por isso.
      const lido = lidoAoAbrirRef.current ?? initialData;
      const valorIntocado =
        isEditing && value === lido.value && formData.type === lido.type;
      if (
        formData.type === "fixed" &&
        !valorIntocado &&
        dinheiroComMaisDeDuasCasas(textoValorEfetivo, value)
      ) {
        recusarCampo(
          "value",
          "O desconto fixo precisa ter no máximo 2 casas depois da vírgula.",
        );
        return;
      }

      if (!Number.isFinite(value)) {
        recusarCampo("value", "Digite um valor de desconto válido.");
        return;
      }

      if (minPurchase < 0) {
        recusarCampo(
          "minPurchase",
          "O valor mínimo de compra não pode ser negativo.",
        );
        return;
      }

      // O mínimo também é dinheiro: com 49,991 a cliente via "Faltam R$ 0,00" e
      // não conseguia usar o cupom. Mesma conferência do TEXTO do número do
      // desconto fixo, valendo para qualquer tipo de cupom. Cupom já salvo cujo
      // mínimo ela não mexeu não é barrado por isso.
      const minimoIntocado =
        isEditing && minPurchase === (lido.minPurchase ?? 0);
      if (
        !minimoIntocado &&
        dinheiroComMaisDeDuasCasas(textoMinimoEfetivo, minPurchase)
      ) {
        recusarCampo(
          "minPurchase",
          "O mínimo de compra precisa ter no máximo 2 casas depois da vírgula.",
        );
        return;
      }

      if (!Number.isFinite(minPurchase)) {
        recusarCampo(
          "minPurchase",
          "Digite um mínimo de compra válido (0 = sem mínimo).",
        );
        return;
      }

      // O clique em Salvar pode chegar antes de o campo enviar o texto ao pai.
      const usageLimit = lerLimiteDeUsosDoCupom(
        limiteDigitadoRef.current ?? textoDoLimite,
      );
      if (usageLimit === "formato") {
        recusarCampo(
          "usageLimit",
          "Digite só números inteiros, por exemplo 1000 ou 1.000.",
        );
        return;
      }
      if (usageLimit === "teto") {
        recusarCampo("usageLimit", "O limite de uso pode ir até 2.000.000.000");
        return;
      }

      const alcance = formData.alcance ?? "codigo";
      if (listaTravada) {
        recusarCampo(
          "clientes",
          listaDoExclusivo === "carregando"
            ? "Aguarde: a lista de clientes deste cupom ainda está carregando."
            : "A lista de clientes deste cupom não carregou. Tente carregar de novo antes de salvar.",
        );
        return;
      }
      if (
        alcanceSuportado &&
        alcance === "exclusivo" &&
        clientes.length === 0
      ) {
        recusarCampo(
          "clientes",
          "Escolha pelo menos um cliente para o cupom exclusivo.",
        );
        return;
      }

      // Validade digitada e não entendida (ano de 2 dígitos, 31/02, sem ano):
      // salvar assim gravava o cupom SEM validade, ou mantinha a antiga, com
      // aviso de sucesso. Barra aqui; apagar o campo de propósito segue valendo.
      if (validadeDigitadaNaoEntendida()) {
        setValidadeIncompletaNoCampo(
          campoValidadeRef.current?.validity?.badInput === true,
        );
        setAvisarValidade(true);
        toast.error(AVISO_VALIDADE_INCOMPLETA);
        campoValidadeRef.current?.focus();
        return;
      }

      // Validade escolhida que já passou: o cupom nasceria vencido. Quem não
      // mexeu na data (cupom que já estava vencido) não é perguntada de novo.
      if (
        formData.validUntil &&
        formData.validUntil !== initialData.validUntil &&
        new Date(formData.validUntil).getTime() < Date.now() &&
        !jaConfirmouVencido
      ) {
        setConfirmarVencido(true);
        return;
      }

      const { alcance: _alcance, ...semAlcance } = formData;
      // O alcance só vai quando MUDOU (ou é cupom novo que não é secreto) —
      // salvar continua funcionando com o banco de antes da migration
      // 20261208000000 para quem não mexe nele. Banco sem a coluna: o bloco
      // nem aparece, nada de alcance e nada de lista.
      const alcanceMudou =
        alcanceSuportado && alcance !== (initialData.alcance ?? "codigo");
      // Edição manda SÓ o que ela mexeu em relação ao que a tela leu: a tela
      // pode estar aberta há tempo, e o que ela não tocou (ativo, limite,
      // validade...) pode ter sido mudado em outro aparelho — mandar o
      // formulário inteiro desfazia isso e a tela dizia "Cupom atualizado".
      // Cupom novo manda tudo.
      const remendoAtual = remendoDoCupom(
        { ...formData, value, minPurchase, usageLimit },
        cleanCode,
      );
      const { validUntil: validadeMexida, ...mexidos } = couponId
        ? camposQueMudaram(remendoAtual, remendoDoCupom(lido, lido.code ?? ""))
        : {};
      // Tipo e valor do desconto são UM par (R$ 50 não é 50%): o que ela
      // confirmou na tela. Se qualquer um mudou, vão os dois — mandar só um
      // deixava o outro aparelho ter trocado o tipo e o banco virava um
      // desconto que ninguém escolheu. Nenhum mudou: nenhum vai.
      const descontoMexido = "type" in mexidos || "value" in mexidos;
      const dataToSubmit: Partial<Coupon> = couponId
        ? {
            ...mexidos,
            ...(descontoMexido && remendoAtual.type !== undefined
              ? { type: remendoAtual.type, value: remendoAtual.value }
              : {}),
            // `null` = ela limpou a validade: a chave vai (com `undefined`) e o
            // hook grava vazio de verdade; chave ausente = não mexe.
            ...(validadeMexida !== undefined
              ? { validUntil: validadeMexida ?? undefined }
              : {}),
            ...(alcanceMudou ? { alcance } : {}),
          }
        : {
            ...semAlcance,
            value,
            minPurchase,
            usageLimit,
            code: cleanCode,
            ...(alcanceMudou ? { alcance } : {}),
          };

      setIsSubmitting(true);
      let idSalvo: string | null = null;
      try {
        if (couponId) {
          // Laudo 0109 (A4): cupom da rota que o fetch não trouxe (falha de
          // rede ou id inexistente) NÃO salva — nem como INSERT (o defeito
          // antigo), nem como UPDATE cego com os zeros de partida por cima
          // das regras reais do cupom. A tela conta o que acontece.
          const lidoAoAbrir = lidoAoAbrirRef.current;
          if (!editingCoupon || !lidoAoAbrir) {
            toast.error(
              loading
                ? "Aguarde: os dados do cupom ainda estão carregando."
                : "Não foi possível carregar os dados deste cupom. Recarregue a página antes de salvar.",
            );
            return;
          }
          // O hook só confirma o salvamento depois das regras E da lista.
          // Em falha parcial, os campos e o estado sujo ficam para nova tentativa.
          const clientesParaSalvar =
            alcanceSuportado &&
            alcance === "exclusivo" &&
            (clientesMudaram || alcanceMudou)
              ? idsDosClientes
              : alcanceMudou &&
                  initialData.alcance === "exclusivo" &&
                  clientesIniciais.length > 0
                ? []
                : undefined;
          // Nada mudou em relação ao que a tela leu: sem pedido vazio ao banco.
          if (
            clientesParaSalvar === undefined &&
            Object.keys(dataToSubmit).length === 0
          ) {
            limparRascunhos();
            onSetDirtyRef.current?.(false);
            onNavigate("admin-coupons");
            return;
          }
          // A lista que a tela leu ao abrir pode ter mudado em outro aparelho
          // (o celular acrescentou uma cliente enquanto o computador estava
          // aberto). O banco apaga quem não está na lista enviada, então gravar
          // a lista antiga desfazia a mudança de lá e a tela dizia "Cupom
          // atualizado". Relê ANTES de gravar qualquer coisa (nem as regras
          // vão, para não deixar salvo só um pedaço). Só vale para a lista que a
          // tela de fato leu (`ok`) e para uma lista que fica: esvaziar ao sair
          // do exclusivo é a intenção dela, e a lista deixa de valer.
          if (
            clientesParaSalvar !== undefined &&
            clientesParaSalvar.length > 0 &&
            listaDoExclusivo === "ok"
          ) {
            let doBanco: ClienteDoCupom[];
            try {
              doBanco = await aguardarComPrazo(
                listarClientesDoCupom(editingCoupon.id),
                PRAZO_DA_CONSULTA_DO_PAINEL_MS,
                () => erroDeConsultaSemResposta(),
              );
            } catch (erroDaLeitura) {
              console.error(
                "Erro ao conferir os clientes do cupom:",
                erroDaLeitura,
              );
              recusarCampo(
                "clientes",
                "Não deu para conferir a lista de clientes deste cupom agora. Nada foi salvo e o que você mexeu continua na tela. Toque em Salvar Cupom de novo.",
              );
              return;
            }
            const idsDoBanco = doBanco.map((c) => c.id).sort();
            if (idsDoBanco.join(",") !== clientesIniciais.join(",")) {
              // Junta as duas mãos: o que o banco tem agora, menos quem ELA
              // tirou, mais quem ELA acrescentou. Ela confere e salva de novo.
              const jaTinha = new Set(clientesIniciais);
              const tiradosPorEla = new Set(
                clientesIniciais.filter((id) => !idsDosClientes.includes(id)),
              );
              const noBanco = new Set(idsDoBanco);
              setClientes([
                ...doBanco.filter((c) => !tiradosPorEla.has(c.id)),
                ...clientes.filter(
                  (c) => !jaTinha.has(c.id) && !noBanco.has(c.id),
                ),
              ]);
              setClientesIniciais(idsDoBanco);
              recusarCampo(
                "clientes",
                "A lista de clientes deste cupom mudou em outro aparelho. Nada foi salvo. Juntamos o que mudou lá com o que você mexeu aqui: confira a lista e toque em Salvar Cupom de novo.",
              );
              return;
            }
          }
          if (descontoMexido) {
            if (
              cupomInicializadoRef.current !== couponId ||
              lidoAoAbrirRef.current !== lidoAoAbrir ||
              dataToSubmit.type === undefined ||
              dataToSubmit.value === undefined
            ) {
              toast.error(
                "Não foi possível conferir o desconto deste cupom. Recarregue antes de salvar.",
              );
              return;
            }
            const desconto = {
              type: dataToSubmit.type,
              value: dataToSubmit.value,
            };
            const resultado = await updateCoupon(
              editingCoupon.id,
              dataToSubmit,
              clientesParaSalvar,
              {
                original: { type: lidoAoAbrir.type, value: lidoAoAbrir.value },
                // Se só a lista falhar, a próxima tentativa não regrava
                // o desconto que o banco já confirmou.
                aoGravar: () => {
                  if (lidoAoAbrirRef.current === lidoAoAbrir) {
                    lidoAoAbrirRef.current = { ...lidoAoAbrir, ...desconto };
                  }
                },
              },
            );
            if (resultado) {
              if (lidoAoAbrirRef.current !== lidoAoAbrir) return;
              const atual = resultado.descontoNaoGravado;
              if (atual) {
                const descontoAtual = { type: atual.type, value: atual.value };
                lidoAoAbrirRef.current = { ...lidoAoAbrir, ...descontoAtual };
                setInitialData((anterior) => ({
                  ...anterior,
                  ...descontoAtual,
                }));
                setFormData((anterior) => ({ ...anterior, ...descontoAtual }));
                setTextoValorFixo(null);
                valorDigitadoRef.current = null;
                recusarCampo(
                  "value",
                  "Este cupom foi alterado em outro aparelho. Nada foi salvo. Mostramos o desconto atual; confira os valores e salve de novo.",
                );
              } else {
                toast.error(
                  atual === null
                    ? "Este cupom não está mais disponível. Nada foi salvo."
                    : "Não foi possível conferir o desconto atual. Nada foi salvo. Tente salvar de novo.",
                );
              }
              return;
            }
          } else if (clientesParaSalvar !== undefined) {
            await updateCoupon(
              editingCoupon.id,
              dataToSubmit,
              clientesParaSalvar,
            );
          } else {
            await updateCoupon(editingCoupon.id, dataToSubmit);
          }
          idSalvo = editingCoupon.id;
        } else {
          const criado = await addCoupon(
            dataToSubmit as Required<Omit<Coupon, "id" | "usageCount">>,
          );
          idSalvo = criado?.id ?? null;
        }

        // 2º passo (frente B): a lista do exclusivo. Falha aqui NUNCA abre o
        // cupom — exclusivo sem lista vale para ninguém — mas a tela avisa.
        if (
          idSalvo &&
          !couponId &&
          alcanceSuportado &&
          alcance === "exclusivo"
        ) {
          try {
            await definirClientesDoCupom(idSalvo, idsDosClientes);
          } catch (erro) {
            console.error("Erro ao gravar os clientes do cupom:", erro);
            if (ehConsultaSemResposta(erro)) {
              toast.error(
                "Sem resposta da rede. Confira a lista de clientes deste cupom antes de tentar de novo.",
              );
              void refreshCoupons(true, false);
            } else {
              // 42501 mantém o aviso de permissão de admin; sessão vencida
              // (401/PGRST301/PGRST303/JWT expired) manda entrar de novo.
              toast.error("O cupom foi salvo, mas a lista de clientes não.", {
                description: semPermissaoDeAdmin(erro)
                  ? "Ninguém consegue usar este cupom até a lista ser salva. Sua conta não tem mais permissão de administrador: entre de novo e abra o cupom para salvar a lista."
                  : mensagemDeErroDeSessaoDoPainel(erro)
                    ? "Ninguém consegue usar este cupom até a lista ser salva. Sua sessão expirou. Entre de novo e salve a lista de clientes do cupom."
                    : "Ninguém consegue usar este cupom até a lista ser salva. Abra o cupom e salve de novo.",
                duration: 10000,
              });
            }
          }
        }

        // Saiu da tela durante o salvar: o cupom foi salvo (o hook já avisou),
        // mas a navegação e o aviso de "não salvo" agora são de outra tela.
        if (!montadoRef.current) return;
        limparRascunhos();
        onSetDirtyRef.current?.(false); // Reset dirty state before navigating
        onNavigate("admin-coupons");
      } catch (error) {
        console.error("Erro ao salvar cupom:", error);
        // Laudo 0109 (A12): o toast ficou no hook (useCoupons avisa com
        // mensagemDeErroDoCupom, que diz o motivo real — "código já existe",
        // por exemplo). O aviso genérico daqui empilhava por cima e escondia
        // o motivo.
      } finally {
        setIsSubmitting(false);
      }
    } finally {
      salvandoRef.current = false;
    }
  };

  // Trocar o tipo muda o que o valor pode ser (100% de teto): a recusa antiga
  // do valor sai.
  const escolherTipo = (type: Coupon["type"]) => {
    if (isOffline || isSubmitting) return;
    limparErroDe("value");
    const valorAtual =
      valorDigitadoRef.current !== null
        ? formData.type === "percentage"
          ? Number(valorDigitadoRef.current)
          : dinheiroDoTexto(valorDigitadoRef.current)
        : formData.value;
    if (type !== formData.type) {
      setTextoValorFixo(null);
      valorDigitadoRef.current = null;
    }
    // Para R$ Fixo o campo mostra o valor em centavos (12,56): grava o mesmo
    // número, senão 12.555 do % ficava guardado e o Salvar recusava as casas.
    const value =
      type === "fixed" &&
      formData.type !== "fixed" &&
      typeof valorAtual === "number" &&
      Number.isFinite(valorAtual)
        ? arredondarParaCentavos(valorAtual)
        : valorAtual;
    setFormData({ ...formData, type, value });
  };

  const handleCancel = () => {
    haptic.light();
    onNavigate("admin-coupons");
  };

  const rotuloDaPrevia =
    isEditing && (!editingCoupon || cupomInicializadoRef.current !== couponId)
      ? null
      : formData.active &&
          (typeof limiteDeUsos !== "number" || rascunhoValidade !== null)
        ? null
        : rotuloDoCupom({
            active: Boolean(formData.active),
            validUntil: formData.validUntil,
            usageLimit: typeof limiteDeUsos === "number" ? limiteDeUsos : null,
            usageCount: editingCoupon?.usageCount,
          });
  const previaEstaAtiva = rotuloDaPrevia === "Ativo";

  if (cupomNaoEncontrado) {
    return <CupomNaoEncontrado onVoltar={() => onNavigate("admin-coupons")} />;
  }

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunho}>
      <div className="pb-admin relative min-h-screen bg-admin-bg font-sans text-zinc-400 lg:pb-12">
        <div className="sticky top-0 z-20 bg-admin-bg/95 px-5 py-4 backdrop-blur-xl">
          <div className="cupons-largura mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 lg:max-w-none [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:normal-case [&_h1]:tracking-tight">
            <AdminPageHeader
              titulo={`${isEditing ? "Editar" : "Novo"} ${NOMES_DO_PAINEL["admin-coupon-form"].toLowerCase()}`}
            />
            <button
              type="button"
              onClick={handleCancel}
              disabled={isSubmitting}
              className={SECUNDARIO}
            >
              Cancelar
            </button>
          </div>
        </div>
        {/* Enter / "Concluir" do teclado salva a partir dos campos do cupom,
            nunca da busca de cliente. Sem <form>: dentro dele as chaves do
            Radix criam um input escondido a mais. */}
        <div
          role="presentation"
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            const alvo = e.target as HTMLInputElement;
            if (alvo.tagName !== "INPUT") return;
            if (alvo.type !== "text" && alvo.type !== "number") return;
            e.preventDefault();
            // Sem o cupom carregado, o handleSubmit explica o motivo.
            if (isOffline || isSubmitting) return;
            void handleSubmit();
          }}
          className="cupons-largura cupom-formulario mx-auto max-w-xl space-y-7 px-5 py-4 lg:max-w-none"
        >
          {isOffline && (
            <div
              role="status"
              className="flex items-start gap-3 rounded-[20px] border border-orange-300/20 bg-orange-300/5 p-4"
            >
              <AlertTriangle
                aria-hidden="true"
                className="size-5 shrink-0 text-orange-300"
              />
              <div className="text-left">
                <p className="text-sm font-bold text-zinc-50">
                  Modo Offline Ativo
                </p>
                <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                  Criação e edição de cupons estão temporariamente
                  desabilitadas.
                </p>
              </div>
            </div>
          )}

          {isSubmitting && (
            <p
              role="status"
              className="rounded-[20px] border border-sky-300/20 bg-sky-300/5 p-4 text-sm leading-relaxed text-sky-300"
            >
              Salvando alterações... Aguarde a confirmação. Todos os controles e
              Cancelar estão indisponíveis.
            </p>
          )}
          {isEditing && !editingCoupon && (
            <p
              role="status"
              className="rounded-[20px] border border-sky-300/20 bg-sky-300/5 p-4 text-sm leading-relaxed text-zinc-300"
            >
              {loading
                ? "Aguarde: os dados do cupom ainda estão carregando."
                : "Não foi possível carregar os dados deste cupom. Recarregue a página antes de salvar."}
            </p>
          )}
          <div className="cupom-formulario-layout space-y-7 lg:space-y-0">
            <div className="cupom-previa">
              <button
                type="button"
                aria-expanded={previaAberta}
                aria-controls="coupon-preview"
                ref={previaBotaoRef}
                onClick={() => setPreviaAberta(!previaAberta)}
                className={`cupom-previa-botao flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-solid border-violet-200/15 bg-gradient-to-br from-[#2C2838] to-admin-raised px-3.5 py-3 text-left text-sm text-zinc-50 ${FOCO}`}
              >
                <span className="min-w-0 break-words">
                  {formData.code ? (
                    <>
                      <span className="break-all">{formData.code}</span> ·{" "}
                      {formData.type === "percentage"
                        ? porcentagem(Number(formData.value || 0))
                        : formatCurrency(Number(formData.value || 0))}{" "}
                      · mín. {formatCurrency(formData.minPurchase || 0)}
                    </>
                  ) : (
                    "Prévia · código e desconto a preencher"
                  )}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0 text-zinc-400",
                    previaAberta && "rotate-180",
                  )}
                />
              </button>
              {previaAberta && (
                <div id="coupon-preview" className="mt-3 space-y-3">
                  <div className="cupom-previa-cartao space-y-4 rounded-[24px] border border-violet-200/20 bg-gradient-to-br from-[#2C2838] to-admin-raised p-5 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-bold text-zinc-400">
                        <Selo
                          icone={
                            formData.type === "percentage" ? Percent : Wallet
                          }
                          matiz={
                            formData.type === "percentage"
                              ? "#BAA0FF"
                              : "#73BFFF"
                          }
                        />
                        PRÉVIA DO CUPOM
                      </span>
                      {rotuloDaPrevia && (
                        <span
                          className={cn(
                            "rounded-full border px-3 py-1 text-xs font-bold",
                            previaEstaAtiva
                              ? "border-emerald-300/20 bg-emerald-300/10 text-emerald-300"
                              : "border-admin-border-strong bg-white/5 text-zinc-400",
                          )}
                        >
                          {rotuloDaPrevia}
                        </span>
                      )}
                    </div>
                    <p className="break-all text-2xl font-bold uppercase text-zinc-50">
                      {formData.code || "CUPOMEXEMPLO"}
                    </p>
                    <div className="flex flex-wrap items-end justify-between gap-4 border-t border-admin-border pt-3">
                      <div>
                        <p className="text-xs text-zinc-400">Desconto</p>
                        <p className="mt-1 text-3xl font-bold tabular-nums text-zinc-50">
                          {formData.type === "percentage"
                            ? `${porcentagem(Number(formData.value || 0))} OFF`
                            : formatCurrency(Number(formData.value || 0))}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-zinc-400">Mínimo Compra</p>
                        <p className="mt-1 text-lg font-bold tabular-nums text-zinc-50">
                          {formatCurrency(formData.minPurchase || 0)}
                        </p>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviaAberta(false);
                      previaBotaoRef.current?.focus();
                    }}
                    className={SECUNDARIO}
                  >
                    Recolher prévia
                  </button>
                  <p className="text-xs text-zinc-400">
                    Visualização em tempo real do cupom
                  </p>
                </div>
              )}
            </div>

            <div className="cupom-formulario-campos space-y-7 xl:grid xl:grid-cols-2 xl:items-start xl:gap-6 xl:space-y-0">
              <section
                aria-labelledby="coupon-identification"
                className="cupom-formulario-secao cupom-formulario-principal space-y-3"
              >
                <h2
                  id="coupon-identification"
                  className="flex items-center gap-2.5 text-lg font-bold text-zinc-50"
                >
                  <Selo icone={Ticket} matiz="#FF91B9" />
                  Identificação
                </h2>
                <Label htmlFor="coupon-code" className="text-sm text-zinc-400">
                  Código do Cupom
                </Label>
                <div className="cupom-campo-codigo flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <LocalBufferedInput
                      id="coupon-code"
                      name="code"
                      autoComplete="off"
                      value={formData.code || ""}
                      onValorVivo={(val) => {
                        codigoDigitadoRef.current = val;
                      }}
                      onInput={() => limparErroDe("code")}
                      {...ariaDoErro("code")}
                      onFlush={(val) =>
                        setFormData((prev) => ({
                          ...prev,
                          code: codigoDoCupomParaSalvar(val, initialData.code),
                        }))
                      }
                      placeholder="EX: VERAO10"
                      normalizarAoSair={(val) =>
                        codigoDoCupomParaSalvar(val, initialData.code)
                      }
                      useShadcn={true}
                      disabled={isOffline || isSubmitting}
                      className={CAMPO}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      limparErroDe("code");
                      gerarCodigo();
                    }}
                    disabled={isOffline || isSubmitting}
                    className={`${SECUNDARIO} min-h-12`}
                  >
                    <Shuffle
                      aria-hidden="true"
                      className="size-5 text-violet-300"
                    />
                    Gerar
                  </button>
                </div>
                <ErroDoCampo id={idDoErro("code")} mensagem={erroDe("code")} />
                {!formData.code && (
                  <p className="text-xs text-zinc-400">
                    Código vazio · digite ou gere um código.
                  </p>
                )}
                <div className="cupom-config-ativacao flex items-center justify-between gap-3">
                  <Label
                    htmlFor="coupon-active"
                    className="text-sm font-semibold text-zinc-50"
                  >
                    Ativar?
                  </Label>
                  <span className="ml-auto text-xs text-zinc-400">
                    Ativação manual
                  </span>
                  <Switch
                    id="coupon-active"
                    checked={formData.active}
                    disabled={isOffline || isSubmitting}
                    onCheckedChange={(checked) =>
                      setFormData({ ...formData, active: checked })
                    }
                    className={INTERRUPTOR}
                  />
                </div>
              </section>

              <section
                aria-labelledby="coupon-discount"
                className="cupom-formulario-secao cupom-formulario-principal space-y-3"
              >
                <h2
                  id="coupon-discount"
                  className="flex items-center gap-2.5 text-lg font-bold text-zinc-50"
                >
                  <Selo icone={Percent} matiz="#BAA0FF" />
                  Tipo de Desconto
                </h2>
                <div
                  className="cupom-formulario-par grid grid-cols-2 gap-3"
                  role="group"
                  aria-label="Tipo de Desconto"
                >
                  <button
                    type="button"
                    aria-pressed={formData.type === "percentage"}
                    onClick={() => escolherTipo("percentage")}
                    disabled={isOffline || isSubmitting}
                    className={cn(
                      `${SECUNDARIO} min-h-12`,
                      formData.type === "percentage" &&
                        !isOffline &&
                        !isSubmitting &&
                        "border-[#F5C542] bg-[#F5C542]/10",
                    )}
                  >
                    <Percent
                      aria-hidden="true"
                      className="size-5 shrink-0 text-violet-300"
                    />
                    % Percentual
                  </button>
                  <button
                    type="button"
                    aria-pressed={formData.type === "fixed"}
                    onClick={() => escolherTipo("fixed")}
                    disabled={isOffline || isSubmitting}
                    className={cn(
                      `${SECUNDARIO} min-h-12`,
                      formData.type === "fixed" &&
                        !isOffline &&
                        !isSubmitting &&
                        "border-[#F5C542] bg-[#F5C542]/10",
                    )}
                  >
                    <Wallet
                      aria-hidden="true"
                      className="size-5 shrink-0 text-sky-300"
                    />
                    R$ Fixo
                  </button>
                </div>
                <div className="space-y-1.5">
                  <Label
                    htmlFor="coupon-value"
                    className="text-sm text-zinc-400"
                  >
                    {formData.type === "percentage"
                      ? "Valor (%)"
                      : "Valor (R$)"}
                  </Label>
                  <LocalBufferedInput
                    id="coupon-value"
                    name="value"
                    type={formData.type === "percentage" ? "number" : "text"}
                    inputMode={
                      formData.type === "fixed" ? "decimal" : undefined
                    }
                    autoComplete="off"
                    min={0}
                    max={formData.type === "percentage" ? 100 : undefined}
                    value={
                      formData.type === "percentage"
                        ? formData.value || ""
                        : (textoValorFixo ?? dinheiroParaEditar(formData.value))
                    }
                    onValorVivo={(val) => {
                      valorDigitadoRef.current = val;
                    }}
                    onInput={() => limparErroDe("value")}
                    {...ariaDoErro("value")}
                    onFlush={(val) => {
                      const percentual = formData.type === "percentage";
                      // Foco/Tab devolve o texto arredondado de exibição, não uma
                      // edição: preserve o número original (inclusive legado).
                      if (
                        !percentual &&
                        Number.isFinite(formData.value) &&
                        val === dinheiroParaEditar(formData.value)
                      )
                        return;
                      if (!percentual) setTextoValorFixo(val);
                      setFormData((prev) => ({
                        ...prev,
                        value: percentual ? Number(val) : dinheiroDoTexto(val),
                      }));
                    }}
                    useShadcn={true}
                    disabled={isOffline || isSubmitting}
                    className={CAMPO}
                    placeholder="EX: 15"
                  />
                  <ErroDoCampo
                    id={idDoErro("value")}
                    mensagem={erroDe("value")}
                  />
                </div>
              </section>

              <section
                aria-labelledby="coupon-limits"
                className="cupom-formulario-secao cupom-formulario-pareavel space-y-3 xl:col-span-2"
              >
                <h2
                  id="coupon-limits"
                  className="flex items-center gap-2.5 text-lg font-bold text-zinc-50"
                >
                  <Selo icone={Users} matiz="#73BFFF" />
                  Limites
                </h2>
                <div className="cupom-formulario-par grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="coupon-min-purchase"
                      className="text-sm text-zinc-400"
                    >
                      Mínimo de Compra
                    </Label>
                    <LocalBufferedInput
                      id="coupon-min-purchase"
                      name="minPurchase"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={
                        textoMinimo ?? dinheiroParaEditar(formData.minPurchase)
                      }
                      onValorVivo={(val) => {
                        minimoDigitadoRef.current = val;
                      }}
                      onInput={() => limparErroDe("minPurchase")}
                      {...ariaDoErro("minPurchase")}
                      onFlush={(val) => {
                        if (
                          Number.isFinite(formData.minPurchase) &&
                          val === dinheiroParaEditar(formData.minPurchase)
                        )
                          return;
                        setTextoMinimo(val);
                        setFormData((prev) => ({
                          ...prev,
                          minPurchase:
                            val.trim() === "" ? 0 : dinheiroDoTexto(val),
                        }));
                      }}
                      useShadcn={true}
                      disabled={isOffline || isSubmitting}
                      className={CAMPO}
                      placeholder="EX: 50"
                    />
                    <ErroDoCampo
                      id={idDoErro("minPurchase")}
                      mensagem={erroDe("minPurchase")}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="coupon-usage-limit"
                      className="text-sm text-zinc-400"
                    >
                      Limite de Uso
                    </Label>
                    <LocalBufferedInput
                      id="coupon-usage-limit"
                      name="usageLimit"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={textoDoLimite}
                      onInput={(e) => {
                        limiteDigitadoRef.current = e.currentTarget.value;
                        limparErroDe("usageLimit");
                      }}
                      {...ariaDoErro("usageLimit")}
                      onFlush={(val) => {
                        // Sair sem digitar não substitui o valor vindo do banco.
                        if (val === limiteDigitadoRef.current)
                          setTextoLimite(val);
                      }}
                      useShadcn={true}
                      disabled={isOffline || isSubmitting}
                      placeholder="0 = Ilimitado"
                      className={CAMPO}
                    />
                    <ErroDoCampo
                      id={idDoErro("usageLimit")}
                      mensagem={erroDe("usageLimit")}
                    />
                  </div>
                </div>

                <p className="text-xs text-zinc-400">
                  0 = sem mínimo. Limite total do cupom · 0 = Ilimitado.
                </p>
                {isEditing && editingCoupon && (
                  <p className="text-xs leading-relaxed text-zinc-400">
                    {pluralizar(
                      editingCoupon.usageCount ?? 0,
                      "utilização acumulada",
                      "utilizações acumuladas",
                    )}
                    . O contador não pode ser editado e permanece ao alterar o
                    limite.
                  </p>
                )}
              </section>

              {/* CUPOM QUE COBRE A COMPRA INTEIRA (dono, 14/10/2026): aviso, nunca
                bloqueio — o cupom salva normalmente. Mais forte quando a loja
                só recebe pelo app: aí a cliente NÃO consegue fechar. */}
              {(cupomPodeZerar || avisarCupomFixoSemMinimo) && (
                <div
                  role="note"
                  data-testid="aviso-cupom-cobre-a-compra"
                  className="cupom-formulario-aviso flex items-start gap-3 rounded-[20px] border border-orange-300/20 bg-orange-300/5 p-4 xl:col-span-2"
                >
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 size-5 shrink-0 text-orange-300"
                  />
                  <p className="text-sm leading-relaxed text-orange-200">
                    {avisarCupomFixoSemMinimo && !cupomPodeZerar
                      ? `Sem valor mínimo e com frete grátis, uma compra de até ${formatCurrency(valorDoCupom)} pode ficar em R$ 0,00. Com total zero, o pedido só fecha na entrega local ou na retirada, com uma forma de pagamento habilitada para essa opção; para envio por transportadora, defina um valor mínimo acima do desconto.`
                      : lojaSoRecebePeloApp
                        ? AVISO_CUPOM_PODE_COBRIR_E_LOJA_SO_NO_APP
                        : AVISO_CUPOM_PODE_COBRIR_A_COMPRA}
                  </p>
                </div>
              )}

              {/* Validity date */}
              <section
                aria-labelledby="coupon-validity"
                className="cupom-formulario-secao cupom-formulario-pareavel space-y-3 xl:col-span-2"
              >
                <h2
                  id="coupon-validity"
                  className="flex items-center gap-2.5 text-lg font-bold text-zinc-50"
                >
                  <Selo icone={Calendar} matiz="#FFA45C" />
                  Validade
                </h2>
                <Label
                  htmlFor="coupon-valid-until"
                  className="text-sm text-zinc-400"
                >
                  Validade (Opcional)
                </Label>
                <div className="cupom-campo-validade relative lg:max-w-sm">
                  <Calendar
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-sky-300"
                  />
                  <Input
                    key={limpezaValidade}
                    id="coupon-valid-until"
                    name="validUntil"
                    type="date"
                    autoComplete="off"
                    value={
                      rascunhoValidade ??
                      validadeParaDataDoInput(formData.validUntil)
                    }
                    ref={campoValidadeRef}
                    aria-invalid={avisarValidade || undefined}
                    aria-describedby={
                      avisarValidade
                        ? "coupon-valid-until-erro coupon-valid-until-dica"
                        : "coupon-valid-until-dica"
                    }
                    disabled={isOffline || isSubmitting}
                    onInput={(e) => {
                      const incompleta =
                        e.currentTarget.validity?.badInput === true;
                      setValidadeIncompletaNoCampo(incompleta);
                      if (
                        !incompleta &&
                        !e.currentTarget.value &&
                        rascunhoValidade === null
                      ) {
                        setAvisarValidade(false);
                      }
                    }}
                    onKeyUp={(e) =>
                      setValidadeIncompletaNoCampo(
                        e.currentTarget.validity?.badInput === true,
                      )
                    }
                    onBlur={() => {
                      const incompleta =
                        campoValidadeRef.current?.validity?.badInput === true;
                      setValidadeIncompletaNoCampo(incompleta);
                      setAvisarValidade(
                        rascunhoValidade !== null || incompleta,
                      );
                    }}
                    onChange={(e) => {
                      if (!e.target.value) {
                        const incompleta = e.target.validity?.badInput === true;
                        setValidadeIncompletaNoCampo(incompleta);
                        setRascunhoValidade(null);
                        // Vazio com `badInput` = data incompleta, não "sem
                        // validade": o aviso continua se já estava na tela.
                        if (!incompleta) {
                          setAvisarValidade(false);
                        }
                        setFormData({ ...formData, validUntil: undefined });
                        return;
                      }
                      const validade = dataEscolhidaParaValidade(
                        e.target.value,
                      );
                      if (validade) {
                        setValidadeIncompletaNoCampo(false);
                        setRascunhoValidade(null);
                        setAvisarValidade(false);
                        setFormData({
                          ...formData,
                          validUntil: validade,
                        });
                        return;
                      }
                      // Digitando com o teclado: "0002-11-03" (ano com 1
                      // dígito) ainda não é data. Guarda o texto para o campo
                      // não ser esvaziado no meio da digitação; a validade só
                      // é gravada quando a data fica válida.
                      setValidadeIncompletaNoCampo(
                        e.target.validity?.badInput === true,
                      );
                      setRascunhoValidade(e.target.value);
                    }}
                    className={`${CAMPO} pl-10`}
                  />
                </div>
                <p
                  id="coupon-valid-until-dica"
                  className="text-xs text-zinc-400"
                >
                  Até 23:59 do dia escolhido, no horário de Brasília.
                </p>
                <button
                  type="button"
                  disabled={
                    isOffline ||
                    isSubmitting ||
                    (!formData.validUntil &&
                      rascunhoValidade === null &&
                      !validadeIncompletaNoCampo &&
                      !avisarValidade)
                  }
                  onClick={() => {
                    if (campoValidadeRef.current) {
                      campoValidadeRef.current.value = "";
                    }
                    setLimpezaValidade((n) => n + 1);
                    setValidadeIncompletaNoCampo(false);
                    setRascunhoValidade(null);
                    setAvisarValidade(false);
                    setFormData({ ...formData, validUntil: undefined });
                  }}
                  className={SECUNDARIO}
                >
                  <X aria-hidden="true" className="size-4 text-zinc-400" />
                  Limpar validade
                </button>
                {avisarValidade && (
                  <p
                    id="coupon-valid-until-erro"
                    role="alert"
                    className="text-xs font-medium text-red-300"
                  >
                    {AVISO_VALIDADE_INCOMPLETA}
                  </p>
                )}
              </section>

              {/* Quem pode usar (frente B). Banco sem a coluna: escondido. */}
              {alcanceSondado && !alcanceSuportado && (
                <p
                  role="note"
                  className="rounded-[20px] border border-sky-300/20 bg-sky-300/5 p-4 text-sm leading-relaxed text-zinc-300 xl:col-span-2"
                >
                  <strong className="block text-zinc-50">
                    Somente os campos básicos
                  </strong>
                  As opções de público estão indisponíveis. Código, desconto,
                  limites e validade continuam disponíveis.
                </p>
              )}
              {alcanceSuportado && (
                <div className="cupom-formulario-secao sm:col-span-2 xl:col-span-2">
                  <QuemPodeUsarOCupom
                    alcance={formData.alcance ?? "codigo"}
                    onAlcance={(alcance) => {
                      limparErroDe("clientes");
                      setFormData((prev) => ({ ...prev, alcance }));
                    }}
                    clientes={clientes}
                    onClientes={(lista) => {
                      limparErroDe("clientes");
                      setClientes(lista);
                    }}
                    carregandoClientes={listaDoExclusivo === "carregando"}
                    falhaAoCarregar={listaDoExclusivo === "falhou"}
                    onCarregarDeNovo={() => {
                      limparErroDe("clientes");
                      setTentativaDaLista((n) => n + 1);
                    }}
                    buscarClientes={buscarClientesParaCupom}
                    semLimiteNemValidade={
                      !formData.validUntil && limiteDeUsos === 0
                    }
                    semLimiteDeUso={limiteDeUsos === 0}
                    desabilitado={isOffline || isSubmitting}
                    erro={erroDe("clientes")}
                    regiaoId={ID_DA_REGIAO_DE_CLIENTES}
                    erroId={idDoErro("clientes")}
                  />
                </div>
              )}
            </div>
          </div>
          <AcaoDaBarra aria-label="Ações do cupom" exibirComTeclado>
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={
                isOffline || isSubmitting || (isEditing && !editingCoupon)
              }
              className={`${PRIMARIO} admin-barra-principal h-auto w-full lg:ml-auto lg:w-72`}
            >
              <Save aria-hidden="true" className="size-5" />
              {isSubmitting ? "Salvando..." : "Salvar Cupom"}
            </Button>
          </AcaoDaBarra>
        </div>
        <AlertDialog
          open={confirmarVencido}
          onOpenChange={(open) => !open && setConfirmarVencido(false)}
        >
          <AlertDialogContent className="cupom-dialogo max-w-md rounded-3xl border border-admin-border bg-admin-surface">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-lg font-black uppercase tracking-tight text-white">
                Essa data já passou
              </AlertDialogTitle>
              <AlertDialogDescription className="text-xs text-zinc-400">
                A validade escolhida já passou, então o cupom nasceria vencido e
                ninguém conseguiria usar. Salvar mesmo assim?
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="mt-4 gap-2">
              <AlertDialogCancel className="min-h-11 rounded-xl border-0 bg-admin-raised px-4 py-2 text-xs font-bold text-zinc-200 hover:bg-admin-hover hover:text-white dark:bg-admin-raised dark:hover:bg-admin-hover">
                Voltar e ajustar
              </AlertDialogCancel>
              <AlertDialogAction
                disabled={isOffline || isSubmitting}
                onClick={() => {
                  if (salvandoRef.current || isOffline || isSubmitting) return;
                  vencidoConfirmadoRef.current = true;
                  setConfirmarVencido(false);
                  handleSubmit();
                }}
                className="min-h-11 rounded-xl border-0 bg-white px-4 py-2 text-xs font-bold text-black ring-1 ring-inset ring-admin-border-strong hover:bg-white"
              >
                Salvar mesmo assim
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </RascunhosBufferizados.Provider>
  );
}
