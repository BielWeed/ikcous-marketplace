import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AvisoDaLojaSemDados } from "@/components/admin/AvisoDaLojaSemDados";
import { ContatoDaLoja } from "@/components/admin/minha-loja/ContatoDaLoja";
import { DadosDaEmpresa } from "@/components/admin/minha-loja/DadosDaEmpresa";
import {
  EnderecoDaLoja,
  type MudancaDoEndereco,
} from "@/components/admin/minha-loja/EnderecoDaLoja";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { BusinessHoursSection } from "@/components/admin/settings/BusinessHoursSection";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { LimiteDePedaco } from "@/components/ui/custom/LimiteDePedaco";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useAuth } from "@/hooks/useAuth";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useRascunhoDeTexto } from "@/hooks/useRascunhoDeTexto";
import { useTelaDeComputador } from "@/hooks/useTelaDeComputador";
import { mensagemDeErroDoPainel } from "@/lib/erro-do-painel";
import { modoDaEntregaNaCidade } from "@/lib/guarda-de-frete";
import {
  type ChaveDosSeisPassos,
  alcanceAoMudarOCepDaLoja,
  entradaDosSeisPassos,
  seisPassosDaLojaPronta,
} from "@/lib/loja-pronta";
import { descricaoDaLojaParaHtml, textoDaLoja } from "@/lib/texto-da-loja";
import { formatCurrency } from "@/lib/utils";
import { lazyRetentavel } from "@/utils/lazyRetentavel";
import { AlertTriangle, RefreshCw, Save } from "lucide-react";
import {
  Suspense,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import "./minha-loja-desktop.css";

import type { View } from "@/types";

// Tela "Minha loja" do painel (antes "Sobre a Loja", pedido do dono de
// 20/09/2026; renomeada no painel simples de 09/10/2026): concentra O QUE a
// página pública "Sobre a Loja" (AboutStoreView) exibe — marca (nome/logo),
// endereço que alimenta o mapa, horário e descrição, mais o CONTATO (WhatsApp
// e a mensagem de compartilhar, que antes moravam na tela "Atendimento" — hoje
// só um apelido desta, `secaoInicial="contato"`). Direção B (lote-b 12/09):
// blocos numerados todos abertos, nada desmonta ao digitar. No topo, "Falta
// preencher" lista o que os seis passos da loja pronta ainda pedem aqui.
//
// Um botão coordena os cinco pontos de gravação, sem juntar seus pacotes:
// cada editor valida e grava SÓ seus campos. A marca vem antes do endereço;
// ambos passam pela mesma linha/RPC e nunca podem salvar em paralelo.
// Endereço e descrição continuam juntos, como antes. O endereço só entra no
// pacote quando alterado. Falhas não limpam rascunhos nem anunciam Tudo salvo.
export interface EditorDeMinhaLoja {
  readonly alterado: boolean;
  readonly salvar: () => Promise<boolean>;
}
export type SituacaoDaMarca =
  | "pronta"
  | "enviando"
  | "conferindo"
  | "pendente"
  | "conflito";

function campoHabilitado(el: HTMLElement): boolean {
  if ("disabled" in el && (el as HTMLInputElement).disabled) return false;
  return !el.closest("fieldset:disabled");
}
type ChaveDeSalvamento =
  | "marca"
  | "endereco"
  | "contato"
  | "empresa"
  | "horario";
/** Blocos de Minha loja a que um link (ou o "Falta preencher") leva. */
const INDICE_DA_LOJA = [
  ["marca", "Marca da loja", "Marca"],
  ["endereco", "Endereço da loja", "Endereço"],
  ["horario", "Horário de atendimento", "Horário"],
  ["descricao", "Descrição da loja", "Descrição"],
  ["contato", "Contato", "Contato"],
  ["empresa", "Dados da empresa", "Empresa"],
] as const;

type BlocoDeMinhaLoja = (typeof INDICE_DA_LOJA)[number][0];

/** Em que bloco mora cada passo da loja pronta que esta tela cuida. */
const BLOCO_DO_PASSO = new Map<ChaveDosSeisPassos, BlocoDeMinhaLoja>([
  ["marca", "marca"],
  ["endereco", "endereco"],
  ["whatsapp", "contato"],
]);

interface AdminAboutStoreViewProps {
  /** Atalho do aviso de entrega local para a tela de Frete. */
  onNavigate: (view: View) => void;
  active?: boolean;
  onSetDirty?: (dirty: boolean) => void;
  /**
   * Abre a tela já no bloco: rola até ele e põe o foco no título. O antigo
   * Atendimento (`admin-whatsapp-config`) é apelido desta tela nessa seção.
   */
  secaoInicial?: "contato";
  /** Voltar do aparelho com a folha de modelos do Contato aberta. */
  onSetBackOverride?: (fn: (() => void) | null) => void;
}

const IdentitySettingsSection = lazyRetentavel(() =>
  import("@/components/admin/settings/IdentitySettingsSection").then(
    (module) => ({ default: module.IdentitySettingsSection }),
  ),
);

// Cabeçalho dos blocos (mesmo desenho do BlocoNumerado da tela Atendimento —
// local a este arquivo de propósito, como lá).
function BlocoNumerado({
  bloco,
  numero,
  titulo,
  descricao,
  refDoTitulo,
  alterado = false,
  erro,
  children,
}: {
  readonly bloco: BlocoDeMinhaLoja;
  readonly numero: string;
  readonly titulo: string;
  readonly descricao: string;
  readonly alterado?: boolean;
  readonly erro?: string;
  /** Para levar o foco ao título (secaoInicial, "Falta preencher"). */
  readonly refDoTitulo?: (titulo: HTMLHeadingElement | null) => void;
  readonly children: React.ReactNode;
}) {
  const idDoTitulo = `bloco-sobre-a-loja-${numero}`;

  return (
    <section
      id={`bloco-de-minha-loja-${bloco}`}
      aria-labelledby={idDoTitulo}
      data-minha-loja-bloco={bloco}
      className="admin-glass rounded-2xl border border-admin-border p-4 shadow-2xl sm:p-6 lg:min-w-0 xl:self-start"
    >
      <div className="flex items-center gap-3">
        <span
          data-numero
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-admin-gold/20 bg-admin-gold/10 text-[13px] font-black text-admin-gold"
        >
          {numero}
        </span>
        <h2
          id={idDoTitulo}
          ref={refDoTitulo}
          tabIndex={-1}
          className="scroll-mt-4 rounded text-[15px] font-black tracking-tight text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-gold"
        >
          {titulo}
        </h2>
        {alterado && (
          <span className="ml-auto shrink-0 rounded-full bg-white/5 px-2 py-1 text-[11px] font-bold text-zinc-300">
            <span aria-hidden="true">● </span>Alterado
          </span>
        )}
      </div>
      <p
        data-minha-loja-intro=""
        className="mt-1.5 text-[13px] leading-snug text-zinc-400"
      >
        {descricao}
      </p>
      <div data-minha-loja-corpo="" className="mt-5">
        {children}
      </div>
      {alterado && erro && (
        <p role="alert" className="mt-3 text-sm font-semibold text-red-400">
          {erro}
        </p>
      )}
    </section>
  );
}

export const AdminAboutStoreView = memo(function AdminAboutStoreView({
  onNavigate,
  active = true,
  onSetDirty,
  secaoInicial,
  onSetBackOverride,
}: AdminAboutStoreViewProps) {
  const { config, updateConfig, isLoaded, configIndisponivel, refresh } =
    useStore();
  // A leitura da config falhou e não há cópia no aparelho: `config` é a de
  // fábrica, e "falta preencher" nela seria mentira. `=== true`: contexto sem
  // o campo lê como "não falhou".
  const configFalhou = configIndisponivel === true;
  const isOffline = useOnlineStatus();
  const usuario = useAuth().user?.id ?? "";

  // Descrição: baseline do config, dirty por diff (mesmo molde do editor de
  // horário: dado que chega só atualiza editor puro). A descrição gravada é
  // HTML simples — o editor mostra o texto pelo INVERSO do mesmo módulo que
  // converte no save (ida e volta exata; sem isto, micro-diferenças deixavam
  // o botão Salvar eternamente habilitado). O endereço tem baseline e dirty
  // próprios, dentro do EnderecoDaLoja (`mudancaEndereco`).
  const baselineDescricao = textoDaLoja(config.storeDescription);
  const [descricao, setDescricao] = useState(baselineDescricao);
  const [mudancaEndereco, setMudancaEndereco] =
    useState<MudancaDoEndereco | null>(null);
  const [enderecoSalvo, setEnderecoSalvo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [salvandoTudo, setSalvandoTudo] = useState(false);
  const editores = useRef(new Map<ChaveDeSalvamento, EditorDeMinhaLoja>());
  const operacao = useRef<object | null>(null);
  const botaoSalvar = useRef<HTMLButtonElement>(null);
  const formulario = useRef<HTMLFieldSetElement>(null);
  const devolverFoco = useRef(false);
  const registrarMarca = useCallback((editor: EditorDeMinhaLoja) => {
    editores.current.set("marca", editor);
  }, []);
  const registrarContato = useCallback((editor: EditorDeMinhaLoja) => {
    editores.current.set("contato", editor);
  }, []);
  const registrarEmpresa = useCallback((editor: EditorDeMinhaLoja) => {
    editores.current.set("empresa", editor);
  }, []);
  const registrarHorario = useCallback((editor: EditorDeMinhaLoja) => {
    editores.current.set("horario", editor);
  }, []);
  const [errosDeSalvar, setErrosDeSalvar] = useState<
    Partial<Record<ChaveDeSalvamento, string>>
  >({});
  const [identidadePendente, setIdentidadePendente] = useState(false);
  const [situacaoDaMarca, setSituacaoDaMarca] =
    useState<SituacaoDaMarca>("pronta");
  const situacaoAnteriorDaMarca = useRef<SituacaoDaMarca>("pronta");
  useEffect(() => {
    const anterior = situacaoAnteriorDaMarca.current;
    situacaoAnteriorDaMarca.current = situacaoDaMarca;
    if (
      situacaoDaMarca === "enviando" ||
      situacaoDaMarca === "conferindo" ||
      (situacaoDaMarca === "pronta" &&
        (anterior === "pendente" || anterior === "conflito"))
    ) {
      setErrosDeSalvar((anteriores) => {
        if (!anteriores.marca) return anteriores;
        const { marca: _marca, ...proximo } = anteriores;
        return proximo;
      });
    }
  }, [situacaoDaMarca]);
  const [horarioPendente, setHorarioPendente] = useState(false);
  const [contatoPendente, setContatoPendente] = useState(false);
  const [empresaPendente, setEmpresaPendente] = useState(false);
  const [enderecoRascunhoPendente, setEnderecoRascunhoPendente] =
    useState(false);
  const {
    registro: registroDeRascunhos,
    descarregarRascunhos,
    limparRascunhos,
  } = useRascunhosBufferizados();
  const lerEnderecoAoVivoRef = useRef<(() => MudancaDoEndereco) | null>(null);
  const lifecycle = useRef({ mounted: true, active, usuario, serial: 0 });
  if (
    (lifecycle.current.active && !active) ||
    lifecycle.current.usuario !== usuario
  )
    lifecycle.current.serial++;
  lifecycle.current.active = active;
  lifecycle.current.usuario = usuario;
  useEffect(() => {
    // A fila pertence à tela ativa e ao administrador que a iniciou.
    setSaving(false);
    setSalvandoTudo(false);
    setEnderecoSalvo(false);
    operacao.current = null;
  }, [active, usuario]);
  // O que o lojista tem NA TELA vs o que o banco mandou por último: a
  // sincronização de incoming só sobrescreve se ele NÃO digitou desde a
  // última sincronização. O guarda é um REF, não o formDirty derivado: na
  // hidratação assíncrona (config vazio → fetch completa), o formDirty vira
  // true no MESMO render em que o baseline novo chega — e um guarda por
  // formDirty pulava a sincronização para sempre (campos presos vazios e
  // botão Salvar habilitado sem edição — 1ª execução real, 20/09/2026).
  const usuarioEditou = useRef(false);
  const lastIncoming = useRef(config.storeDescription ?? "");
  const enderecoAlterado =
    (mudancaEndereco?.alterado ?? false) || enderecoRascunhoPendente;
  // Endereço alterado mas incompleto: o Salvar espera (o motivo está à vista
  // no bloco do endereço). Com rascunho ainda no buffer, o Salvar segue livre
  // para descarregar e conferir o valor vivo antes de validar.
  const enderecoPrecisaCompletar =
    (mudancaEndereco?.alterado ?? false) &&
    !enderecoRascunhoPendente &&
    mudancaEndereco?.motivo != null;
  const removendoEndereco =
    (mudancaEndereco?.alterado ?? false) &&
    !enderecoRascunhoPendente &&
    !enderecoPrecisaCompletar &&
    mudancaEndereco?.valores == null;
  const modoDeEntrega = modoDaEntregaNaCidade(config);
  const remocaoBloqueada = removendoEndereco && modoDeEntrega !== "entrego";
  const descricaoEditada = descricao !== baselineDescricao;
  const formDirty = enderecoAlterado || descricaoEditada;
  useEffect(() => {
    // A assinatura é do config BRUTO (snake que o banco entrega via
    // mapConfig) — a MESMA forma do lastIncoming inicial, nunca texto
    // decodificado comparado com bruto.
    const assinatura = config.storeDescription ?? "";
    if (assinatura === lastIncoming.current) return;
    lastIncoming.current = assinatura;
    if (!usuarioEditou.current && !saving) {
      setDescricao(baselineDescricao);
    }
  }, [baselineDescricao, config.storeDescription, saving]);
  // A descrição é texto longo: se o celular descarta a aba no meio (ela foi
  // tirar uma foto), o rascunho guardado ao ocultar a aba volta como oferta.
  const { apagarRascunho: apagarRascunhoDaDescricao } = useRascunhoDeTexto({
    nome: "sobre-a-loja",
    userId: usuario || undefined,
    texto: descricao,
    salvo: baselineDescricao,
    pronto: isLoaded && !configFalhou,
    ativo: active,
    aoRestaurar: (texto) => {
      usuarioEditou.current = texto !== baselineDescricao;
      setDescricao(texto);
    },
  });
  const onSetDirtyRef = useRef(onSetDirty);
  useLayoutEffect(() => {
    onSetDirtyRef.current = onSetDirty;
  });
  const dirty =
    formDirty ||
    enderecoRascunhoPendente ||
    saving ||
    salvandoTudo ||
    identidadePendente ||
    horarioPendente ||
    contatoPendente ||
    empresaPendente;
  useEffect(() => {
    onSetDirtyRef.current?.(dirty);
  }, [dirty]);
  useEffect(() => () => onSetDirtyRef.current?.(false), []);

  const usuarioAnteriorRef = useRef(usuario);
  const [geracaoDaConta, setGeracaoDaConta] = useState(0);
  useEffect(() => {
    const anterior = usuarioAnteriorRef.current;
    usuarioAnteriorRef.current = usuario;
    if (anterior !== "" && anterior !== usuario) {
      usuarioEditou.current = false;
      setDescricao(baselineDescricao);
      setMudancaEndereco(null);
      setEnderecoRascunhoPendente(false);
      limparRascunhos();
      setSituacaoDaMarca("pronta");
      setErrosDeSalvar({});
      setGeracaoDaConta((g) => g + 1);
    }
  }, [usuario, baselineDescricao, limparRascunhos]);
  useEffect(() => {
    const life = lifecycle.current;
    life.mounted = true;
    return () => {
      life.mounted = false;
      life.serial++;
    };
  }, []);

  // Prévia do mapa com o que está DIGITADO (não o salvo): a mesma cascata
  // da página pública — endereço → CEP do frete → cidade/UF.
  const local = [config.storeCity?.trim(), config.storeState?.trim()]
    .filter(Boolean)
    .join(", ");
  const queryPrevia =
    mudancaEndereco?.valores?.storeAddress ||
    ((removendoEndereco && !remocaoBloqueada) || config.storeAddress === ""
      ? ""
      : config.storeAddress?.trim() || config.originCep?.trim() || local);

  const marcaEnviando = situacaoDaMarca === "enviando";
  const marcaConferindo = situacaoDaMarca === "conferindo";
  const marcaOcupada = marcaEnviando || marcaConferindo;
  const marcaPrecisaResolver =
    situacaoDaMarca === "pendente" || situacaoDaMarca === "conflito";

  const blocos = [
    {
      chave: "marca",
      rotulo: "Marca",
      alterado: identidadePendente && !marcaOcupada && !marcaPrecisaResolver,
    },
    {
      chave: "endereco",
      rotulo: "Endereço e descrição",
      alterado: formDirty && (!remocaoBloqueada || descricaoEditada),
    },
    { chave: "contato", rotulo: "Contato", alterado: contatoPendente },
    { chave: "empresa", rotulo: "Dados da empresa", alterado: empresaPendente },
    { chave: "horario", rotulo: "Horário", alterado: horarioPendente },
  ] as const;
  const alterados = blocos.filter((bloco) => bloco.alterado);

  async function salvarTudo() {
    if (
      operacao.current ||
      !active ||
      isOffline ||
      !isLoaded ||
      // Leitura falha DEPOIS de a lojista já ter editado algo: o formulário
      // trava, mas a alteração pendente continua contada e gravaria (a
      // identidade legal vai com os três campos) por cima dos dados reais.
      configFalhou ||
      marcaOcupada ||
      !alterados.length
    )
      return;
    descarregarRascunhos();
    const pedido = {};
    operacao.current = pedido;
    const isCurrent = () =>
      operacao.current === pedido &&
      lifecycle.current.mounted &&
      lifecycle.current.active &&
      lifecycle.current.usuario === usuario;
    setSalvandoTudo(true);
    setErrosDeSalvar({});
    try {
      for (const bloco of alterados) {
        if (!isCurrent()) return;
        let salvou = false;
        try {
          // Consulta o registro atual, não uma função capturada antes do save anterior.
          salvou =
            bloco.chave === "endereco"
              ? await handleSubmit()
              : await (editores.current.get(bloco.chave)?.salvar() ??
                  Promise.resolve(false));
        } catch {
          // Um bloco com falha não impede a tentativa dos outros.
        }
        if (!isCurrent()) return;
        if (!salvou) {
          setErrosDeSalvar((anteriores) => ({
            ...anteriores,
            [bloco.chave]: `Não foi possível salvar ${bloco.rotulo.toLowerCase()}. Confira o bloco e tente novamente.`,
          }));
        }
      }
    } finally {
      if (isCurrent()) {
        operacao.current = null;
        devolverFoco.current = true;
        setSalvandoTudo(false);
      }
    }
  }

  async function handleSubmit(): Promise<boolean> {
    if (saving || !active || isOffline) return false;
    const mudancaAtual = lerEnderecoAoVivoRef.current?.() ?? mudancaEndereco;
    const enderecoAlteradoAtual = mudancaAtual?.alterado ?? false;
    const enderecoPrecisaCompletarAtual =
      enderecoAlteradoAtual && mudancaAtual?.motivo != null;
    const removendoEnderecoAtual =
      enderecoAlteradoAtual &&
      !enderecoPrecisaCompletarAtual &&
      mudancaAtual?.valores == null;
    const remocaoBloqueadaAtual =
      removendoEnderecoAtual && modoDeEntrega !== "entrego";
    const formDirtyAtual = enderecoAlteradoAtual || descricaoEditada;
    if (!formDirtyAtual) return true;
    if (enderecoPrecisaCompletarAtual) return false;
    if (remocaoBloqueadaAtual && !descricaoEditada) return false;
    const life = lifecycle.current;
    const serial = ++life.serial;
    const isCurrent = () =>
      life.mounted && life.active && life.serial === serial;
    // Uma chamada só: descrição + (se mexeu) as quatro colunas do endereço.
    const enderecoParaGravar = enderecoAlteradoAtual
      ? (mudancaAtual?.valores ?? null)
      : null;
    // O alcance "só perto da loja" é uma CÓPIA dos 5 primeiros números do CEP:
    // se o CEP mudou, ele vai junto, NESTA mesma chamada (nunca antes do
    // Salvar). Alcance vazio, lista ou faixa não são tocados.
    const alcanceNovo = enderecoParaGravar
      ? alcanceAoMudarOCepDaLoja(
          config.originCep,
          enderecoParaGravar.originCep,
          config.localCepRange,
        )
      : null;
    // A descrição só vai quando a lojista a editou NESTA tela: salvar só o
    // endereço com ela junto reenviava o texto velho (ou null) por cima da
    // descrição que outro aparelho gravou antes.
    const retirarEndereco = removendoEnderecoAtual && !remocaoBloqueadaAtual;
    setSaving(true);
    try {
      const success = await updateConfig(
        {
          ...(enderecoParaGravar ?? {}),
          ...(retirarEndereco && { storeAddress: "" }),
          ...(alcanceNovo !== null && { localCepRange: alcanceNovo }),
          ...(descricaoEditada && {
            storeDescription: descricaoDaLojaParaHtml(descricao) || null,
          }),
        },
        { isCurrent, silent: true },
      );
      if (!isCurrent()) return false;
      if (success) {
        // Re-sincroniza o formulário com o que foi GRAVADO (o baseline vem
        // do config, que o updateConfig atualiza; sem isto, qualquer
        // diferença de normalização deixava o botão habilitado para sempre).
        // O endereço se re-sincroniza sozinho pelo config que chega.
        usuarioEditou.current = false;
        if (descricaoEditada) {
          setDescricao(textoDaLoja(descricaoDaLojaParaHtml(descricao)));
          apagarRascunhoDaDescricao();
        }
        if (enderecoParaGravar || retirarEndereco)
          setEnderecoSalvo(!retirarEndereco);
        // Este resultado confirma só o pacote de endereço e descrição.
        toast.success(
          remocaoBloqueadaAtual
            ? "Descrição salva"
            : alcanceNovo === null
              ? "Endereço e descrição salvos"
              : `Endereço e descrição salvos. Sua entrega acompanhou o novo CEP: CEPs que começam com ${alcanceNovo}.`,
        );
        return true;
      }
      // silent:true suprime TODOS os toasts de dentro do updateConfig —
      // inclusive o de falha. A falha tem de ser avisada AQUI, com o
      // rascunho preservado (o lojista não perde o texto nem acha que
      // salvou).
      toast.error(
        "Não foi possível confirmar que as alterações foram salvas. O texto foi preservado — tente novamente.",
      );
      return false;
    } catch (e) {
      if (isCurrent())
        toast.error(
          `${mensagemDeErroDoPainel(e, "salvar")} O texto foi preservado.`,
        );
      return false;
    } finally {
      if (isCurrent()) setSaving(false);
    }
  }

  // Títulos dos blocos que o "Falta preencher" e a `secaoInicial` alcançam.
  const titulos = useRef(new Map<BlocoDeMinhaLoja, HTMLElement>());
  const indice = useRef<HTMLElement>(null);
  const noComputador = useTelaDeComputador();
  const [secaoVisivel, setSecaoVisivel] = useState<BlocoDeMinhaLoja>(
    secaoInicial ?? "marca",
  );

  useEffect(() => {
    const barra = indice.current;
    const rolagem = barra?.closest(".admin-scroll-container");
    if (!noComputador || !active || !barra || !rolagem) return;

    let frame = 0;
    function atualizar() {
      frame = 0;
      if (!barra || !rolagem) return;

      let atual: BlocoDeMinhaLoja = "marca";
      const limite = barra.getBoundingClientRect().bottom + 24;
      for (const [bloco] of INDICE_DA_LOJA) {
        const titulo = titulos.current.get(bloco);
        if (titulo && titulo.getBoundingClientRect().top <= limite)
          atual = bloco;
      }
      // O último bloco pode ser curto demais para alcançar o índice.
      const max = rolagem.scrollHeight - rolagem.clientHeight;
      if (max > 0 && rolagem.scrollTop >= max - 2) atual = "empresa";
      setSecaoVisivel(atual);
    }
    function aoRolar() {
      if (!frame) frame = globalThis.requestAnimationFrame(atualizar);
    }
    rolagem.addEventListener("scroll", aoRolar, { passive: true });
    return () => {
      rolagem.removeEventListener("scroll", aoRolar);
      if (frame) globalThis.cancelAnimationFrame(frame);
    };
  }, [active, noComputador]);
  const guardarTitulo =
    (bloco: BlocoDeMinhaLoja) => (titulo: HTMLHeadingElement | null) => {
      if (titulo) titulos.current.set(bloco, titulo);
      else titulos.current.delete(bloco);
    };
  const irAoBloco = useCallback(
    (bloco: BlocoDeMinhaLoja) => {
      const titulo = titulos.current.get(bloco);
      if (!titulo) return;
      setSecaoVisivel(bloco);
      titulo.scrollIntoView?.({
        block: "start",
        behavior: noComputador ? "instant" : "auto",
      });
      // O foco leva o leitor de tela junto; a rolagem já foi feita acima.
      titulo.focus({ preventScroll: true });
    },
    [noComputador],
  );
  const focarRecuperacaoDaMarca = useCallback(() => {
    const caixa = formulario.current?.querySelector<HTMLElement>(
      "[data-identidade-recuperacao]",
    );
    if (!caixa) {
      irAoBloco("marca");
      return;
    }
    setSecaoVisivel("marca");
    caixa.scrollIntoView?.({
      block: "center",
      behavior: noComputador ? "instant" : "auto",
    });
    const acao =
      caixa.querySelector<HTMLButtonElement>(
        "[data-identidade-recuperacao-acao]:not(:disabled)",
      ) ?? caixa.querySelector<HTMLButtonElement>("button:not(:disabled)");
    (acao ?? caixa).focus({ preventScroll: true });
  }, [irAoBloco, noComputador]);
  useEffect(() => {
    if (salvandoTudo || !devolverFoco.current || !active) return;
    devolverFoco.current = false;
    // Só depois do commit que reabilita o fieldset: focus() não alcança
    // campo desabilitado, inclusive na validação de blocos mais adiante na fila.
    const campoComErro =
      [
        ...(formulario.current?.querySelectorAll<HTMLElement>(
          '[aria-invalid="true"]',
        ) ?? []),
      ].find(campoHabilitado) ??
      (errosDeSalvar.contato
        ? formulario.current?.querySelector<HTMLElement>("#settings-whatsapp")
        : null);
    if (campoComErro) {
      campoComErro.scrollIntoView?.({
        block: "center",
        behavior: noComputador ? "instant" : "auto",
      });
      campoComErro.focus({ preventScroll: true });
      return;
    }
    if (
      errosDeSalvar.marca &&
      formulario.current?.querySelector("[data-identidade-recuperacao]")
    ) {
      focarRecuperacaoDaMarca();
      return;
    }
    botaoSalvar.current?.focus();
  }, [
    salvandoTudo,
    active,
    errosDeSalvar,
    focarRecuperacaoDaMarca,
    noComputador,
  ]);
  useEffect(() => {
    if (secaoInicial === "contato" && active) irAoBloco("contato");
  }, [secaoInicial, active, irAoBloco]);

  // "Falta preencher": os passos da loja pronta que moram NESTA tela (marca,
  // endereço, WhatsApp) e ainda estão pendentes. Mesma função dos seis passos
  // do Início — o que não é desta tela (recebe, entrega, produto) fica de fora,
  // por isso os fatos do resto entram neutros.
  const passosAqui = seisPassosDaLojaPronta(
    entradaDosSeisPassos(config, {
      pixOk: false,
      formasNaEntrega: [],
      produtos: [],
      configCarregando: !isLoaded || configFalhou,
      produtosCarregando: false,
      entrega: "pendente",
    }),
  ).filter(
    (passo) =>
      passo.destino === "admin-about-store" && passo.estado === "pendente",
  );

  const taxaLocal = config.localDeliveryFee;
  const mostrarAvisoDeFrete =
    active && enderecoSalvo && !configFalhou && modoDeEntrega !== "so_retiro";
  let avisoDeFrete = "";
  if (mostrarAvisoDeFrete) {
    if (config.entregaConfirmada === false) {
      avisoDeFrete =
        "A entrega na sua cidade ainda não aparece para as clientes. Confirme ou ajuste em Revisar frete.";
    } else {
      const taxa =
        typeof taxaLocal === "number" && Number.isFinite(taxaLocal)
          ? `Entrega local: taxa-base de ${formatCurrency(taxaLocal)}. `
          : "";
      avisoDeFrete = `${taxa}Confira o alcance da entrega em Revisar frete.`;
    }
  }

  const soResolverMarca =
    !salvandoTudo &&
    !marcaOcupada &&
    alterados.length === 0 &&
    marcaPrecisaResolver;
  const statusDaBarra = salvandoTudo
    ? "Salvando…"
    : marcaEnviando
      ? "Enviando imagem da marca…"
      : marcaConferindo
        ? "Conferindo marca…"
        : alterados.length
          ? `${alterados.length} ${alterados.length === 1 ? "alteração" : "alterações"} para salvar`
          : situacaoDaMarca === "pendente"
            ? "Marca aguarda confirmação"
            : situacaoDaMarca === "conflito"
              ? "Conflito na marca"
              : remocaoBloqueada
                ? "Endereço mantido para retirada"
                : "Tudo salvo";
  const detalheDaBarra = marcaOcupada
    ? ["Marca", ...alterados.map((bloco) => bloco.rotulo)].join(" · ")
    : alterados.length > 0
      ? [
          ...alterados.map((bloco) => bloco.rotulo),
          ...(situacaoDaMarca === "pendente"
            ? ["Marca aguarda confirmação"]
            : situacaoDaMarca === "conflito"
              ? ["Conflito na marca"]
              : []),
        ].join(" · ")
      : marcaPrecisaResolver
        ? "Resolva no bloco 1 antes de salvar"
        : null;
  const textoDoBotao = salvandoTudo
    ? "Salvando…"
    : marcaEnviando
      ? "Enviando imagem…"
      : marcaConferindo
        ? "Conferindo marca…"
        : alterados.length
          ? "Salvar alterações"
          : situacaoDaMarca === "pendente"
            ? "Conferir marca"
            : situacaoDaMarca === "conflito"
              ? "Resolver conflito da marca"
              : "Nada para salvar";
  const botaoDesabilitado = soResolverMarca
    ? !active || configFalhou
    : !isLoaded ||
      configFalhou ||
      isOffline ||
      salvandoTudo ||
      marcaOcupada ||
      !alterados.length;

  return (
    <RascunhosBufferizados.Provider value={registroDeRascunhos}>
      <div
        data-porta-ajustes="loja"
        className="pb-admin relative min-h-screen bg-admin-bg font-sans text-zinc-400 lg:pb-12"
      >
        <header
          data-ajuste-topo=""
          className="admin-topo-cabecalho mx-auto flex h-[76px] w-full max-w-4xl items-center justify-between gap-3 px-5 lg:max-w-none lg:px-6"
        >
          <div className="min-w-0 [&_h1]:normal-case [&_h1]:tracking-tight [&_h1_span]:not-italic">
            <span data-minha-loja-sobretitulo="">Ajustes / Identidade</span>
            <AdminPageHeader titulo={NOMES_DO_PAINEL["admin-about-store"]} />
            <p data-minha-loja-subtitulo="">
              Edite o que a loja mostra e como os clientes entram em contato.
            </p>
          </div>
        </header>

        <nav
          ref={indice}
          data-minha-loja-indice=""
          aria-label="Seções de Minha loja"
        >
          <ul>
            {INDICE_DA_LOJA.map(([bloco, rotulo, curto], i) => (
              <li key={bloco}>
                <button
                  type="button"
                  aria-label={rotulo}
                  aria-controls={`bloco-de-minha-loja-${bloco}`}
                  aria-current={secaoVisivel === bloco ? "location" : undefined}
                  onClick={() => irAoBloco(bloco)}
                >
                  <span aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  {curto}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {/* Fora do fieldset de propósito: ele fica travado com a leitura
          falha, e o "Tentar de novo" do aviso tem de seguir ativo. */}
        {isLoaded && configFalhou && (
          <div className="mx-auto max-w-4xl px-4 pt-4 lg:max-w-none lg:px-6">
            <AvisoDaLojaSemDados
              onTentarDeNovo={() => void refresh({ onlyConfig: true })}
            />
          </div>
        )}

        <span
          data-aviso-de-frete
          role="status"
          aria-live="polite"
          className="sr-only"
        >
          {avisoDeFrete}
        </span>

        {/* Com a leitura da config falha (`configFalhou`) a tela mostra a
          config de FÁBRICA: gravar dela apagaria os dados reais (a identidade
          legal, por exemplo, vai com os três campos juntos). Trava tudo até
          a leitura funcionar. */}
        <div data-ajuste-loja-grade="">
          <fieldset
            data-ajuste-loja-formulario=""
            ref={formulario}
            disabled={salvandoTudo || !active || configFalhou}
            className="mx-auto min-w-0 max-w-4xl space-y-4 px-4 pt-4 lg:max-w-none lg:px-6 xl:grid xl:grid-cols-2 xl:gap-6 xl:space-y-0"
          >
            {isOffline && (
              <div className="flex select-none items-center gap-3 rounded-2xl border border-red-500/20 bg-red-500/10 p-4 text-xs font-bold uppercase tracking-wider text-red-400 duration-300 animate-in fade-in slide-in-from-top-2 xl:col-span-2">
                <AlertTriangle className="size-5 shrink-0 animate-pulse text-red-500" />
                <span>
                  Você está offline. O salvamento das configurações está
                  desabilitado até restabelecer a rede.
                </span>
              </div>
            )}

            {mostrarAvisoDeFrete && (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-admin-gold/20 bg-admin-gold/5 p-3 xl:col-span-2">
                <AlertTriangle
                  className="size-5 shrink-0 text-admin-gold"
                  aria-hidden="true"
                />
                <p
                  aria-hidden="true"
                  className="min-w-0 flex-1 text-sm leading-relaxed text-white"
                >
                  {avisoDeFrete}
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate("admin-shipping")}
                  className="flex min-h-11 items-center rounded-xl border border-solid border-admin-gold/30 bg-admin-bg px-4 text-sm font-bold text-admin-gold transition-colors hover:border-admin-gold/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Revisar frete
                </button>
              </div>
            )}

            {passosAqui.length > 0 && (
              <div
                data-falta-preencher
                className="flex flex-wrap items-center gap-2 rounded-2xl border border-admin-gold/20 bg-admin-gold/5 p-3 xl:col-span-2"
              >
                <span className="text-sm font-bold text-white">
                  Falta preencher:
                </span>{" "}
                {passosAqui.map((passo) => (
                  <button
                    key={passo.chave}
                    type="button"
                    onClick={() => {
                      const bloco = BLOCO_DO_PASSO.get(passo.chave);
                      if (bloco) irAoBloco(bloco);
                    }}
                    className="flex min-h-11 items-center rounded-xl border border-solid border-admin-gold/30 bg-admin-bg px-4 text-sm font-bold text-admin-gold transition-colors hover:border-admin-gold/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {passo.rotulo}
                  </button>
                ))}
              </div>
            )}

            <BlocoNumerado
              bloco="marca"
              numero="1"
              titulo="Marca da loja"
              alterado={identidadePendente}
              erro={errosDeSalvar.marca}
              descricao="Nome e logo que aparecem no app inteiro — inclusive na página Sobre a Loja."
              refDoTitulo={guardarTitulo("marca")}
            >
              <LimiteDePedaco pedacos={[IdentitySettingsSection]}>
                <Suspense
                  fallback={
                    <p className="text-sm text-zinc-400">
                      Carregando identidade…
                    </p>
                  }
                >
                  <IdentitySettingsSection
                    active={active}
                    onRegistrarSalvamento={registrarMarca}
                    onDirtyChange={setIdentidadePendente}
                    onSituacaoChange={setSituacaoDaMarca}
                    onNavigate={onNavigate}
                  />
                </Suspense>
              </LimiteDePedaco>
            </BlocoNumerado>

            <BlocoNumerado
              bloco="endereco"
              numero="2"
              titulo="Endereço da loja"
              alterado={enderecoAlterado}
              erro={errosDeSalvar.endereco}
              descricao="Digite o CEP e complete o número: a rua, o bairro e a cidade vêm sozinhos. É o endereço do mapa da página Sobre a Loja e de onde saem as entregas."
              refDoTitulo={guardarTitulo("endereco")}
            >
              <EnderecoDaLoja
                key={geracaoDaConta}
                originCep={config.originCep}
                storeAddress={config.storeAddress}
                storeCity={config.storeCity}
                storeState={config.storeState}
                disabled={saving || !active}
                remocaoBloqueada={remocaoBloqueada}
                onMudou={setMudancaEndereco}
                onRascunhoMudou={setEnderecoRascunhoPendente}
                lerMudancaAoVivoRef={lerEnderecoAoVivoRef}
              />
              {queryPrevia && (
                <div
                  data-minha-loja-mapa=""
                  className="mt-4 overflow-hidden rounded-2xl border border-admin-border"
                >
                  <div className="relative h-40 w-full">
                    {/* credentialless: mantido mesmo sem o COEP do app (removido do
                      vercel.json em 26/09/2026 — decisão do dono, travava o Card
                      Payment Brick). Sem o COEP do app o frame do Google não
                      corre mais risco de ser barrado por causa dele; o atributo
                      fica porque é inofensivo aqui — o mapa não usa cookie
                      nosso — e continua carregando num contexto efêmero. */}
                    <iframe
                      title="Prévia do mapa da página Sobre a Loja"
                      src={`https://maps.google.com/maps?q=${encodeURIComponent(queryPrevia)}&z=15&output=embed`}
                      loading="lazy"
                      credentialless=""
                      className="pointer-events-none absolute left-0 top-[-56px] block h-[calc(100%+56px)] w-full border-0"
                    />
                    {/* Etiqueta sobre o mapa do cliente: cores fixas (branco/cinza),
                      senão o tema do painel inverte o fundo e some o contraste. */}
                    <p
                      data-tema-fixo=""
                      className="absolute bottom-2 left-2 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-zinc-500 shadow-sm"
                    >
                      Prévia do que o cliente vê
                    </p>
                  </div>
                </div>
              )}
            </BlocoNumerado>

            <BlocoNumerado
              bloco="horario"
              numero="3"
              titulo="Horário de atendimento"
              refDoTitulo={guardarTitulo("horario")}
              alterado={horarioPendente}
              erro={errosDeSalvar.horario}
              descricao="Aparece na página Sobre a Loja e no rodapé da página inicial. Em branco, não aparece."
            >
              <BusinessHoursSection
                active={active}
                onRegistrarSalvamento={registrarHorario}
                onDirtyChange={setHorarioPendente}
              />
            </BlocoNumerado>

            <BlocoNumerado
              bloco="descricao"
              numero="4"
              titulo="Descrição da loja"
              refDoTitulo={guardarTitulo("descricao")}
              alterado={descricao !== baselineDescricao}
              erro={errosDeSalvar.endereco}
              descricao="A história da marca, abaixo do mapa na página Sobre a Loja. Deixe uma linha em branco entre os parágrafos."
            >
              <label
                htmlFor="store-description"
                className="text-sm text-zinc-300"
              >
                Sobre a loja
              </label>
              <textarea
                id="store-description"
                aria-describedby="store-description-ajuda"
                value={descricao}
                disabled={saving || !active}
                onChange={(event) => {
                  const valor = event.target.value;
                  usuarioEditou.current = valor !== baselineDescricao;
                  setDescricao(valor);
                }}
                rows={5}
                maxLength={4000}
                placeholder="Conte a história da loja, o que vende e o que a diferencia…"
                className="mt-2 w-full rounded-xl border border-admin-border bg-black/50 px-3.5 py-3 text-sm leading-relaxed text-white"
              />
              <p
                data-minha-loja-ajuda-descricao=""
                id="store-description-ajuda"
                className="mt-1.5 text-[11px] text-zinc-500"
              >
                Texto simples, sem negrito nem imagens. Até 4.000 caracteres.{" "}
                <span>{descricao.length}/4000</span>
              </p>
            </BlocoNumerado>

            <BlocoNumerado
              bloco="contato"
              numero="5"
              titulo="Contato"
              alterado={contatoPendente}
              erro={errosDeSalvar.contato}
              descricao="O WhatsApp da loja — o MESMO número do botão da página Sobre a Loja, da finalização da compra, dos pedidos e do perfil — e a mensagem que vai junto quando alguém compartilha um produto."
              refDoTitulo={guardarTitulo("contato")}
            >
              <ContatoDaLoja
                key={geracaoDaConta}
                ativa={active}
                onRegistrarSalvamento={registrarContato}
                onDirtyChange={setContatoPendente}
                onSetBackOverride={onSetBackOverride}
              />
            </BlocoNumerado>

            <BlocoNumerado
              bloco="empresa"
              numero="6"
              titulo="Dados da empresa (opcional)"
              refDoTitulo={guardarTitulo("empresa")}
              alterado={empresaPendente}
              erro={errosDeSalvar.empresa}
              descricao="Razão social, CNPJ ou CPF e e-mail de atendimento. Quem compra lê nos Termos, na Política de Privacidade e no rodapé do app. Em branco, nada aparece."
            >
              <DadosDaEmpresa
                key={geracaoDaConta}
                onRegistrarSalvamento={registrarEmpresa}
                onDirtyChange={setEmpresaPendente}
              />
            </BlocoNumerado>

            <p className="px-2 pb-2 text-[11px] leading-relaxed text-zinc-500 xl:col-span-2">
              Quer ver o resultado? Abra o Perfil do app e toque em "Sobre a
              Loja" — a página mostra exatamente o que está salvo aqui.
            </p>
          </fieldset>
        </div>
        <AcaoDaBarra ativa={active} aria-label="Ações de Minha loja">
          <div data-ajuste-loja-acoes="" className="w-full min-w-0 lg:px-6">
            <div
              role="status"
              aria-live="polite"
              className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs"
            >
              <span
                className={
                  alterados.length ||
                  marcaOcupada ||
                  marcaPrecisaResolver ||
                  remocaoBloqueada
                    ? "font-bold text-zinc-200"
                    : "font-bold text-emerald-500"
                }
              >
                {statusDaBarra}
              </span>
              {detalheDaBarra && (
                <span className="text-zinc-400">{detalheDaBarra}</span>
              )}
            </div>
            <button
              ref={botaoSalvar}
              type="button"
              onClick={() => {
                if (soResolverMarca) {
                  if (active && !configFalhou) focarRecuperacaoDaMarca();
                  return;
                }
                void salvarTudo();
              }}
              aria-disabled={botaoDesabilitado}
              className="admin-barra-principal flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-foreground px-5 text-sm font-bold text-background transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {salvandoTudo || marcaOcupada ? (
                <RefreshCw aria-hidden="true" className="size-4 animate-spin" />
              ) : alterados.length > 0 ? (
                <Save aria-hidden="true" className="size-4" />
              ) : marcaPrecisaResolver ? (
                <AlertTriangle aria-hidden="true" className="size-4" />
              ) : null}
              {textoDoBotao}
            </button>
          </div>
        </AcaoDaBarra>
      </div>
    </RascunhosBufferizados.Provider>
  );
});
