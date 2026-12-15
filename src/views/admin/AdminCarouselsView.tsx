import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AvisoDaLojaSemDados } from "@/components/admin/AvisoDaLojaSemDados";
import { CartaoDaVitrine } from "@/components/admin/vitrines/CartaoDaVitrine";
import { FolhaEditarVitrine } from "@/components/admin/vitrines/FolhaEditarVitrine";
import { FolhaNovaVitrine } from "@/components/admin/vitrines/FolhaNovaVitrine";
import {
  QUANTIDADE_PADRAO,
  type SecaoDaHome,
  tituloExibido,
} from "@/components/admin/vitrines/tipos";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";
import { useStore } from "@/contexts/StoreContext";
import { useCarenciaDeToque } from "@/hooks/useCarenciaDeToque";
import { useConteudoAteASaida } from "@/hooks/useConteudoAteASaida";
import { useFocoAposExcluir } from "@/hooks/useFocoAposExcluir";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useProducts } from "@/hooks/useProducts";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  type LayoutDeOfertas,
  normalizarLayoutDeOfertas,
} from "@/lib/layout-de-ofertas";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import {
  destaquesDaVitrine,
  foraDaFaixaAutomatica,
  fraseDoQueFicouFora,
  lancamentosDaVitrine,
  ofertasDaVitrine,
  produtosAVenda,
} from "@/lib/vitrine-do-painel";
import type { View } from "@/types";
import { Reorder } from "framer-motion";
import {
  HelpCircle,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import "./portas-de-ajustes-desktop.css";

interface AdminCarouselsViewProps {
  onNavigate: (view: View) => void;
  active?: boolean;
  onSetDirty?: (dirty: boolean) => void;
  onSetBackOverride?: (fn: (() => void) | null) => void;
}

/** Uma linha do diálogo de restaurar; `chave` é estável e única por linha. */
interface EfeitoDeRestaurar {
  chave: string;
  texto: string;
}

/** "Some a vitrine X" / "Somem as N vitrines personalizadas", sem encher a tela. */
function efeitosDeRestaurar(
  secoes: readonly SecaoDaHome[],
): EfeitoDeRestaurar[] {
  const efeitos: EfeitoDeRestaurar[] = [];
  const personalizadas = secoes.filter((s) => s.isCustom);
  if (personalizadas.length > 0 && personalizadas.length <= 3) {
    // A chave leva o id: duas vitrines com o mesmo nome são duas linhas.
    for (const s of personalizadas) {
      efeitos.push({
        chave: `some-${s.id}`,
        texto: `Some a vitrine "${tituloExibido(s)}"`,
      });
    }
  } else if (personalizadas.length > 3) {
    efeitos.push({
      chave: "somem-personalizadas",
      texto: `Somem as ${personalizadas.length} vitrines personalizadas`,
    });
  }
  if (secoes.some((s) => (s.productIds?.length ?? 0) > 0)) {
    efeitos.push({
      chave: "produtos-escolhidos",
      texto:
        "As escolhas manuais são removidas das vitrines. Os produtos continuam no catálogo.",
    });
  }
  efeitos.push({
    chave: "voltam-ao-original",
    texto:
      "Nomes, quantidades, ordem e visibilidade voltam ao original; layouts voltam a Padrão",
  });
  return efeitos;
}

/**
 * Os ids escolhidos que ainda existem no catálogo. Produto excluído continua
 * na lista gravada da vitrine, mas não está na loja: não conta nem entra na
 * numeração. `existentes` nulo = catálogo ainda sem ler: não filtra (senão a
 * lista zerava).
 */
function soOsQueExistem(
  ids: readonly string[] | undefined,
  existentes: ReadonlySet<string> | null,
): string[] {
  const escolhidos = ids ?? [];
  return existentes
    ? escolhidos.filter((id) => existentes.has(id))
    : [...escolhidos];
}

/**
 * Gera um código `custom_<ms>` único para uma abertura de "Nova vitrine",
 * sem repetir o anterior nem colidir com alguma vitrine já gravada.
 */
function gerarCodigoDeVitrine(
  secoes: readonly SecaoDaHome[],
  ultimoNumero: number,
): { codigo: string; numero: number } {
  let numero = Math.max(Date.now(), ultimoNumero + 1);
  while (secoes.some((s) => s.id === `custom_${numero}`)) {
    numero += 1;
  }
  return { codigo: `custom_${numero}`, numero };
}

export const AdminCarouselsView = memo(function AdminCarouselsView({
  onNavigate: _onNavigate,
  onSetDirty,
  onSetBackOverride,
}: AdminCarouselsViewProps) {
  const {
    config,
    updateConfig,
    loadingProducts,
    catalogoErro,
    fetchProducts,
    configIndisponivel,
    refresh,
  } = useStore();
  // A leitura da config falhou e não há cópia no aparelho: `homeSections` cai
  // nas 3 vitrines de fábrica, e gravar qualquer coisa a partir delas
  // substituiria as vitrines reais (e os produtos escolhidos) da loja. Tudo que
  // grava fica travado até a leitura funcionar. `=== true`: contexto sem o
  // campo lê como "não falhou".
  const configFalhou = configIndisponivel === true;
  const { products } = useProducts();
  // Lista vazia por não ter lido ainda (ou por erro) não é "loja sem produtos".
  const catalogoFora =
    products.length === 0 && (loadingProducts || catalogoErro);
  const idsDoCatalogo = useMemo(
    () =>
      catalogoFora || products.length === 0
        ? null
        : new Set(products.map((p) => p.id)),
    [catalogoFora, products],
  );
  const isOffline = useOnlineStatus();

  // Painéis e diálogos
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showAddVitrineModal, setShowAddVitrineModal] = useState(false);
  const [newVitrineTitle, setNewVitrineTitle] = useState("");
  // O Voltar do aparelho fecha só a folha de nova vitrine, como o botão Fechar
  // (o nome digitado continua guardado). A folha de editar tem desvio próprio.
  useVoltarFechaAFolha(showAddVitrineModal, () =>
    setShowAddVitrineModal(false),
  );
  // A folha segue montada até a animação de saída terminar (fechar não pode
  // fazê-la sumir seca); `showAddVitrineModal` continua sendo o estado real.
  const { chave: novaVitrineMontada, abertura: aberturaDaNovaVitrine } =
    useConteudoAteASaida(showAddVitrineModal ? "aberta" : null);
  const [criandoVitrine, setCriandoVitrine] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [confirmarRestaurar, setConfirmarRestaurar] = useState(false);
  useVoltarFechaAFolha(
    confirmarRestaurar,
    () => setConfirmarRestaurar(false),
    true,
  );
  const [vitrineParaAutomatico, setVitrineParaAutomatico] = useState<
    string | null
  >(null);
  const [anuncioDaOrdem, setAnuncioDaOrdem] = useState("");
  const [vitrineParaExcluir, setVitrineParaExcluir] =
    useState<SecaoDaHome | null>(null);
  const foco = useFocoAposExcluir();
  const gatilhoDaNovaVitrine = useRef<HTMLButtonElement | null>(null);
  const gatilhoDaEdicao = useRef<HTMLButtonElement | null>(null);
  const codigoDaNovaVitrineRef = useRef<string | null>(null);
  const ultimoNumeroDeVitrineRef = useRef(0);

  const abrirEdicao = useCallback((id: string, gatilho: HTMLButtonElement) => {
    gatilhoDaEdicao.current = gatilho;
    setEditingSectionId(id);
  }, []);

  const restaurarFocoDaFolha = (
    evento: Event,
    gatilho: HTMLButtonElement | null,
  ) => {
    evento.preventDefault();
    // A edição pode ceder lugar à confirmação de exclusão ou de modo automático.
    if (
      document.activeElement?.closest(
        '[role="alertdialog"][data-state="open"], [role="dialog"][data-state="open"]',
      )
    )
      return;
    if (gatilho?.isConnected && !gatilho.disabled) {
      gatilho.focus({ preventScroll: true });
    } else {
      foco.propsDoTitulo.ref.current?.focus({ preventScroll: true });
    }
  };

  const defaultHomeSections = useMemo<SecaoDaHome[]>(
    () => [
      {
        id: "new_arrivals",
        title: "Últimos Lançamentos",
        active: true,
        maxItems: 6,
        productIds: [],
        isCustom: false,
      },
      {
        id: "offers",
        title: "Ofertas Imperdíveis",
        active: true,
        maxItems: 6,
        productIds: [],
        isCustom: false,
      },
      {
        id: "bestsellers",
        title: "Destaques em Alta",
        active: true,
        maxItems: 6,
        productIds: [],
        isCustom: false,
      },
    ],
    [],
  );

  const homeSections = useMemo(() => {
    return config.homeSections ?? defaultHomeSections;
  }, [config.homeSections, defaultHomeSections]);

  const [salvandoVitrines, setSalvandoVitrines] = useState(false);
  const gravacaoEmAndamentoRef = useRef<{
    chave: string;
    promessa: Promise<boolean>;
    renomeandoSectionId?: string;
  } | null>(null);
  const [ordemArrastada, setOrdemArrastada] = useState<SecaoDaHome[] | null>(
    null,
  );
  const [salvandoOrdem, setSalvandoOrdem] = useState(false);
  const ordemArrastadaRef = useRef<SecaoDaHome[] | null>(null);

  // Tecla Esc fecha a ajuda. O painel de edição e os diálogos de confirmação
  // são do Radix e já fecham sozinhos com Esc.
  useEffect(() => {
    if (!showHelpModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowHelpModal(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showHelpModal]);

  /**
   * Devolve `true` só quando a gravação foi confirmada.
   *
   * Antes o `updateConfig` engolia a falha e devolvia normalmente, então esta
   * função chamava `onSetDirty(false)` e anunciava "Vitrines salvas com
   * sucesso!" em cima de uma gravação que não aconteceu — e a vitrine sumia da
   * lista no próximo carregamento (ADMIN-010, #94).
   */
  const handleUpdateHomeSections = (
    updated: typeof homeSections,
    showToast = false,
    renomeandoSectionId?: string,
  ): Promise<boolean> => {
    // Última defesa: com a leitura da loja falha `updated` nasce da lista de
    // fábrica e gravaria por cima das vitrines reais.
    if (configFalhou) return Promise.resolve(false);
    // Toda ação substitui a MESMA lista no banco. Travas por vitrine ou só
    // por estado React deixam duas gravações sair sobre a mesma base antiga.
    const chave = JSON.stringify(updated);
    const emAndamento = gravacaoEmAndamentoRef.current;
    if (emAndamento) {
      // O blur pode repetir o nome que o debounce já está gravando: Concluir
      // precisa aguardar essa confirmação, sem duplicar nem anunciar falha.
      return emAndamento.chave === chave
        ? emAndamento.promessa
        : Promise.resolve(false);
    }

    // Uma gravação iniciada no meio de um arrasto cancela só o seu preview.
    // Ao soltar, não pode sobrar uma ordem montada antes da confirmação.
    if (ordemArrastadaRef.current) {
      ordemArrastadaRef.current = null;
      setOrdemArrastada(null);
    }
    setSalvandoVitrines(true);
    // Registra a trava antes de chamar a rede, inclusive se ela lançar erro
    // síncrono. Não há duas respostas concorrentes para publicar fora de ordem.
    const promessa = Promise.resolve().then(async () => {
      try {
        // O toast de erro sai de dentro do `updateConfig`; não duplicar aqui.
        // Caça 27/11 (20261643000000): `updated` sai SEMPRE de `homeSections`
        // deste mesmo render, que é `config.homeSections` (ou a de fábrica,
        // quando a loja nunca salvou: vai `undefined`). O banco recusa se
        // outro aparelho já mudou as vitrines, em vez de desfazer em silêncio
        // o que ele acabou de mudar; aviso e releitura saem do `updateConfig`.
        const salvou = await updateConfig(
          { homeSections: updated },
          { vistos: { homeSections: config.homeSections } },
        );
        if (!salvou) return false;
        onSetDirty?.(false);
        if (showToast) {
          toast.success("Vitrines salvas com sucesso!");
        }
        return true;
      } catch (error) {
        console.error("Erro ao atualizar as vitrines:", error);
        toast.error("Erro ao salvar ordem das vitrines.");
        return false;
      } finally {
        gravacaoEmAndamentoRef.current = null;
        setSalvandoVitrines(false);
      }
    });
    gravacaoEmAndamentoRef.current = {
      chave,
      promessa,
      renomeandoSectionId,
    };
    return promessa;
  };

  const handleToggleSectionActive = (sectionId: string) => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para alterar a visibilidade.",
      });
      return;
    }
    const updated = homeSections.map((s) =>
      s.id === sectionId ? { ...s, active: !s.active } : s,
    );
    handleUpdateHomeSections(updated, false);
  };

  // Devolve `true` quando o nome já está gravado (inclusive "nada mudou"): o
  // painel de edição só fecha por "Concluir" com isso confirmado.
  const handleRenameSection = async (
    sectionId: string,
    newTitle: string,
  ): Promise<boolean> => {
    if (configFalhou) return false;
    if (!nomeTemConteudoVisivel(newTitle)) {
      toast.error("Informe um título para a vitrine");
      return false;
    }
    // O campo de nome grava ao sair dele, mesmo sem ter mudado nada: sem este
    // corte, abrir e fechar o painel regravava a vitrine (e, sem internet,
    // reclamava de uma edição que ninguém fez). Quando outra gravação de outro
    // campo está em voo, `title === newTitle` continua sendo um no-op.
    if (
      gravacaoEmAndamentoRef.current?.renomeandoSectionId !== sectionId &&
      homeSections.find((s) => s.id === sectionId)?.title === newTitle
    ) {
      return true;
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para renomear as vitrines.",
      });
      return false;
    }
    const updated = homeSections.map((s) =>
      s.id === sectionId ? { ...s, title: newTitle } : s,
    );
    return handleUpdateHomeSections(updated, false, sectionId);
  };

  // A loja corta a vitrine em `maximo` DEPOIS de tirar os pausados: o que passa
  // disso fica gravado, mas só aparece se algum dos primeiros for pausado.
  const avisarSePassouDoMaximo = (escolhidos: number, maximo: number) => {
    if (escolhidos <= maximo) return;
    toast.info(`Esta vitrine mostra até ${maximo} produtos`, {
      description: `Os marcados depois do ${maximo}º só aparecem na loja se algum dos primeiros for pausado.`,
    });
  };

  const handleUpdateMaxItems = (sectionId: string, maxItems: number) => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    const atual = homeSections.find((s) => s.id === sectionId);
    if ((atual?.maxItems ?? QUANTIDADE_PADRAO) === maxItems) {
      return;
    }
    if (isOffline) {
      toast.error("Sem conexão", { description: "Você precisa estar online." });
      return;
    }
    const updated = homeSections.map((s) =>
      s.id === sectionId ? { ...s, maxItems } : s,
    );
    void handleUpdateHomeSections(updated, false).then((salvou) => {
      if (salvou) {
        avisarSePassouDoMaximo(
          soOsQueExistem(atual?.productIds, idsDoCatalogo).length,
          maxItems,
        );
      }
    });
  };

  const handleUpdateLayout = (sectionId: string, layout: LayoutDeOfertas) => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    const atual = homeSections.find((s) => s.id === sectionId);
    if (normalizarLayoutDeOfertas(atual?.layout) === layout) return;
    if (isOffline) {
      toast.error("Sem conexão", { description: "Você precisa estar online." });
      return;
    }
    const updated = homeSections.map((s) =>
      s.id === sectionId ? { ...s, layout } : s,
    );
    handleUpdateHomeSections(updated, false);
  };

  const moveSection = (index: number, direction: "up" | "down") => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para reordenar.",
      });
      return;
    }
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= homeSections.length) return;

    const updated = [...homeSections];
    const temp = updated[index];
    updated[index] = updated[targetIndex];
    updated[targetIndex] = temp;

    setAnuncioDaOrdem("");
    void handleUpdateHomeSections(updated, false).then((salvou) => {
      if (salvou) {
        setAnuncioDaOrdem(
          `Vitrine ${tituloExibido(temp)} agora é a ${targetIndex + 1}ª de ${updated.length}`,
        );
      }
    });
  };

  // ── Arrastar para reordenar ───────────────────────────────────────────
  // Enquanto o dedo arrasta, a ordem nova vive só na tela (`ordemArrastada`);
  // grava UMA vez, ao soltar, pelo mesmo `handleUpdateHomeSections` das setas.
  // Depois da gravação a tela volta a ler `homeSections`: se gravou, é a ordem
  // nova; se falhou, é a ordem antiga — sem remendo de "desfazer".
  //
  // O `updateConfig` não é otimista: entre soltar e o banco confirmar,
  // `homeSections` ainda está na ordem ANTIGA enquanto a tela mostra a nova.
  // Qualquer outra gravação nessa janela (seta, liga/desliga, painel, nova
  // vitrine) montaria a lista sobre a ordem velha e desfaria o arrasto em
  // silêncio. Por isso TODA gravação trava a lista até a confirmação: o
  // que está na tela volta a ser a base de toda gravação.
  const secoesNaLista = ordemArrastada ?? homeSections;
  // Depois da seta, a vitrine vizinha fica sob o mesmo dedo.
  const toqueCedoNaLista = useCarenciaDeToque(
    secoesNaLista.map((s) => s.id).join(),
  );

  const handleReordenando = (novaOrdem: SecaoDaHome[]) => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    ordemArrastadaRef.current = novaOrdem;
    setOrdemArrastada(novaOrdem);
  };

  const handleSoltou = async () => {
    if (gravacaoEmAndamentoRef.current) return;
    const novaOrdem = ordemArrastadaRef.current;
    ordemArrastadaRef.current = null;
    if (!novaOrdem) return;
    if (configFalhou) {
      setOrdemArrastada(null);
      return;
    }

    // A ordem vem do arrasto, mas o CONTEÚDO vem das vitrines de agora, por
    // id: uma mudança confirmada durante o arrasto (desligar, renomear) não
    // pode ser desfeita pelas cópias guardadas no primeiro `onReorder`.
    const porId = new Map(homeSections.map((s) => [s.id, s]));
    const reordenada: SecaoDaHome[] = [];
    for (const item of novaOrdem) {
      const atual = porId.get(item.id);
      if (atual) reordenada.push(atual);
    }
    if (
      reordenada.length !== homeSections.length ||
      new Set(reordenada.map((s) => s.id)).size !== homeSections.length
    ) {
      // Lista incompleta/duplicada (uma vitrine surgiu ou sumiu no meio do
      // arrasto): não grava, e a tela volta ao que está salvo.
      setOrdemArrastada(null);
      return;
    }

    const mudou = reordenada.some((s, i) => s.id !== homeSections.at(i)?.id);
    if (!mudou) {
      setOrdemArrastada(null);
      return;
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet", {
        description: "Você precisa estar online para reordenar.",
      });
      setOrdemArrastada(null);
      return;
    }
    setSalvandoOrdem(true);
    try {
      await handleUpdateHomeSections(reordenada, false);
    } finally {
      setOrdemArrastada(null);
      setSalvandoOrdem(false);
    }
  };

  const proximoCodigoDeVitrine = () => {
    const { codigo, numero } = gerarCodigoDeVitrine(
      homeSections,
      ultimoNumeroDeVitrineRef.current,
    );
    ultimoNumeroDeVitrineRef.current = numero;
    return codigo;
  };

  const abrirNovaVitrine = (gatilho: HTMLButtonElement) => {
    gatilhoDaNovaVitrine.current = gatilho;
    codigoDaNovaVitrineRef.current = proximoCodigoDeVitrine();
    setShowAddVitrineModal(true);
  };

  const handleAddCustomVitrine = async () => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    const newId = codigoDaNovaVitrineRef.current ?? proximoCodigoDeVitrine();
    codigoDaNovaVitrineRef.current = newId;
    // Resposta perdida: o servidor já aceitou na tentativa anterior e a
    // releitura trouxe esta vitrine. Fecha sem gravar uma cópia.
    if (homeSections.some((s) => s.id === newId)) {
      codigoDaNovaVitrineRef.current = null;
      setNewVitrineTitle("");
      setShowAddVitrineModal(false);
      return;
    }
    if (!nomeTemConteudoVisivel(newVitrineTitle)) {
      toast.error("Informe um título para a vitrine");
      return;
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet");
      return;
    }

    const newSection = {
      id: newId,
      title: newVitrineTitle.trim(),
      active: true,
      isCustom: true,
      maxItems: 6,
      productIds: [],
    };

    const updated = [...homeSections, newSection];
    // Só limpa o título e fecha o painel se a vitrine foi mesmo gravada. Antes
    // isso acontecia incondicionalmente: o admin via o modal fechar, o campo
    // esvaziar, e a vitrine não existia (ADMIN-010, #94).
    setCriandoVitrine(true);
    const salvou = await handleUpdateHomeSections(updated, true);
    setCriandoVitrine(false);
    if (!salvou) return;
    codigoDaNovaVitrineRef.current = null;
    setNewVitrineTitle("");
    setShowAddVitrineModal(false);
  };

  const handleDeleteVitrine = async (sectionId: string) => {
    if (configFalhou) return;
    if (isOffline) {
      toast.error("Sem conexão com a internet");
      return;
    }
    const updated = homeSections.filter((s) => s.id !== sectionId);
    await handleUpdateHomeSections(updated, true);
  };

  const handleResetDefaultVitrines = async () => {
    if (configFalhou) return;
    if (isOffline) {
      toast.error("Sem conexão com a internet");
      return;
    }
    await handleUpdateHomeSections(defaultHomeSections, true);
  };

  // Preview products for each vitrine section (respeitando a ordem exata de seleção de curadoria)
  //
  // Este bloco estava DEPOIS de `handleToggleProductInCuration`, que o usa. Em
  // tempo de execução funcionava (a função só roda depois do render), mas o
  // React Compiler não consegue provar isso e desistia de compilar o arquivo —
  // três erros `react-hooks/preserve-manual-memoization`, que travavam o hook
  // de pre-commit para qualquer um que tocasse nesta tela. Mover é reordenação
  // pura: nenhuma dependência mudou.
  const catalogoParaVitrines = useMemo(() => {
    // Só o que a loja mostra: produto pausado não conta nem aparece aqui.
    const aVenda = produtosAVenda(products);
    const productMap = new Map(aVenda.map((p) => [p.id, p]));
    return {
      productMap,
      faixas: {
        offers: ofertasDaVitrine(aVenda),
        bestsellers: destaquesDaVitrine(aVenda),
        lancamentos: lancamentosDaVitrine(aVenda),
      },
      fora: {
        offers: fraseDoQueFicouFora(foraDaFaixaAutomatica("ofertas", aVenda)),
        bestsellers: fraseDoQueFicouFora(
          foraDaFaixaAutomatica("destaques", aVenda),
        ),
        lancamentos: fraseDoQueFicouFora(
          foraDaFaixaAutomatica("lancamentos", aVenda),
        ),
      },
    };
  }, [products]);

  const previewProducts = useMemo(() => {
    const map: Record<string, typeof products> = {};
    const { productMap, faixas } = catalogoParaVitrines;

    homeSections.forEach((sec) => {
      const max = sec.maxItems ?? QUANTIDADE_PADRAO;
      if (sec.productIds && sec.productIds.length > 0) {
        // Manual curated products preserving exact selection order
        map[sec.id] = sec.productIds
          .map((id) => productMap.get(id))
          .filter((p): p is (typeof products)[0] => Boolean(p))
          .slice(0, max);
      } else if (sec.id === "offers") {
        map[sec.id] = faixas.offers.slice(0, max);
      } else if (sec.id === "bestsellers") {
        map[sec.id] = faixas.bestsellers.slice(0, max);
      } else {
        // new_arrivals or default custom — a MESMA regra da loja
        // (lancamentosDaVitrine, src/lib/vitrine-do-painel.ts): só produto à
        // venda e com foto, mais novo primeiro. Item 15 do laudo de 29/08: o
        // preview ordenava só por data e a lojista montava a vitrine vendo uma
        // ordem que a loja não mostrava.
        map[sec.id] = faixas.lancamentos.slice(0, max);
      }
    });

    return map;
  }, [homeSections, catalogoParaVitrines]);

  // "Ficaram de fora desta faixa: 2 esgotados, 1 sem foto": só nas vitrines
  // AUTOMÁTICAS (a escolhida à mão mostra tudo o que a lojista escolheu). Sem
  // este aviso o destaque que esgota some e a lojista acha que o app quebrou.
  const foraDasFaixas = useMemo(() => {
    const map: Record<string, string | null> = {};
    const { fora } = catalogoParaVitrines;
    homeSections.forEach((sec) => {
      if (sec.productIds && sec.productIds.length > 0) return;
      map[sec.id] =
        sec.id === "offers"
          ? fora.offers
          : sec.id === "bestsellers"
            ? fora.bestsellers
            : fora.lancamentos;
    });
    return map;
  }, [homeSections, catalogoParaVitrines]);

  const handleToggleProductInCuration = async (
    sectionId: string,
    productId: string,
  ) => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    const atual = homeSections.find((sec) => sec.id === sectionId);
    if (!atual) return;
    const eraManual = (atual.productIds?.length ?? 0) > 0;
    // A lista gravada fica CRUA: o catálogo desta tela pode ser parcial (cai
    // na vista pública, sem pausados, se a consulta do painel falhar) e podar
    // aqui apagaria produto pausado da vitrine para sempre. Id de produto
    // excluído na lista é inofensivo — a loja já o ignora; só a CONTAGEM e a
    // numeração mostradas ao lojista passam por `soOsQueExistem`.
    const initialIds = eraManual
      ? (atual.productIds ?? [])
      : (previewProducts[atual.id] || []).map((p) => p.id);
    const exists = initialIds.includes(productId);
    const newIds = exists
      ? initialIds.filter((id) => id !== productId)
      : [...initialIds, productId];
    if (!eraManual && newIds.length === 0) return;
    if (isOffline) {
      toast.error("Sem conexão com a internet");
      return;
    }
    const updated = homeSections.map((sec) =>
      sec.id === sectionId ? { ...sec, productIds: newIds } : sec,
    );
    const nova = updated.find((sec) => sec.id === sectionId);
    // A pergunta "voltar ao automático?" olha o que a lojista VÊ, não a lista
    // crua: se só sobrou id de produto excluído, gravar essa lista faria a
    // vitrine sumir da loja (a loja a trata como escolhida e a filtra a vazio).
    // Catálogo sem ler (`idsDoCatalogo` nulo): `soOsQueExistem` não filtra, então
    // a lista nunca é tratada como vazia por falta de leitura.
    if (
      nova?.productIds &&
      soOsQueExistem(nova.productIds, idsDoCatalogo).length === 0 &&
      eraManual
    ) {
      setVitrineParaAutomatico(sectionId);
      setEditingSectionId(null);
      return;
    }
    const salvou = await handleUpdateHomeSections(updated, false);
    if (salvou && nova?.productIds?.includes(productId)) {
      avisarSePassouDoMaximo(
        soOsQueExistem(nova.productIds, idsDoCatalogo).length,
        nova.maxItems ?? QUANTIDADE_PADRAO,
      );
    }
  };

  /** "Automático": a loja volta a escolher sozinha (lista de produtos vazia). */
  const handleVoltarAoAutomatico = async (sectionId: string) => {
    if (configFalhou) return;
    const atual = homeSections.find((s) => s.id === sectionId);
    if (!atual || (atual.productIds?.length ?? 0) === 0) return;
    if (isOffline) {
      toast.error("Sem conexão com a internet");
      return;
    }
    await handleUpdateHomeSections(
      homeSections.map((s) =>
        s.id === sectionId ? { ...s, productIds: [] } : s,
      ),
      false,
    );
  };

  /**
   * "Escolher": fixa os produtos que a loja mostra hoje como ponto de partida
   * — o mesmo que o primeiro toque num produto já fazia — para a lojista tirar
   * e pôr a partir dali.
   */
  const handleEscolherManualmente = async (sectionId: string) => {
    if (gravacaoEmAndamentoRef.current || configFalhou) return;
    const atual = homeSections.find((s) => s.id === sectionId);
    if (!atual || (atual.productIds?.length ?? 0) > 0) return;
    const idsHoje = (previewProducts[sectionId] || []).map((p) => p.id);
    if (idsHoje.length === 0 && catalogoFora) {
      toast.info("Os produtos ainda não carregaram", {
        description: "Espere carregar ou toque em Tentar de novo na tela.",
      });
      return;
    }
    if (idsHoje.length === 0) {
      toast.info("Nenhum produto aparece nesta vitrine agora", {
        description:
          products.length > 0
            ? "Toque em um produto da lista abaixo para escolher."
            : "Cadastre produtos para poder escolhê-los aqui.",
      });
      return;
    }
    if (isOffline) {
      toast.error("Sem conexão com a internet");
      return;
    }
    await handleUpdateHomeSections(
      homeSections.map((s) =>
        s.id === sectionId ? { ...s, productIds: idsHoje } : s,
      ),
      false,
    );
  };

  const activeVitrinesCount = useMemo(
    () => homeSections.filter((sec) => sec.active).length,
    [homeSections],
  );

  const totalProductsInActiveVitrines = useMemo(() => {
    let count = 0;
    homeSections.forEach((sec) => {
      if (sec.active) {
        const items = previewProducts[sec.id] || [];
        count += items.length;
      }
    });
    return count;
  }, [homeSections, previewProducts]);

  const vitrinesNaLoja = homeSections.filter(
    (sec) => sec.active && (previewProducts[sec.id]?.length ?? 0) > 0,
  );

  // Vitrine aberta no painel de edição
  const secaoEmEdicao = useMemo(() => {
    if (!editingSectionId) return null;
    return homeSections.find((s) => s.id === editingSectionId) ?? null;
  }, [editingSectionId, homeSections]);

  // Ao fechar, a folha de editar segue montada com a ÚLTIMA vitrine (achada
  // pelo id, sempre atual) até a saída animar; `secaoEmEdicao` continua sendo o estado real.
  const { chave: idDaSecaoExibida, abertura: aberturaDaEdicao } =
    useConteudoAteASaida(secaoEmEdicao?.id);
  const secaoExibida = idDaSecaoExibida
    ? (homeSections.find((s) => s.id === idDaSecaoExibida) ?? null)
    : null;

  const fecharFolha = useCallback(() => setEditingSectionId(null), []);
  const folhaAberta = secaoEmEdicao !== null;
  // A folha de editar e as confirmações "Voltar ao automático?" / "Excluir a
  // vitrine?" são mutuamente exclusivas e trocam entre si no mesmo tick.
  // Compartilhar a mesma entrada de histórico evita `history.back()` +
  // `pushState()` no mesmo tick e faz o Voltar fechar só a camada aberta.
  const camadaDeEdicaoAberta =
    folhaAberta ||
    vitrineParaAutomatico !== null ||
    vitrineParaExcluir !== null;
  const fecharCamadaDeEdicao = useCallback(() => {
    if (vitrineParaAutomatico !== null) {
      setVitrineParaAutomatico(null);
    } else if (vitrineParaExcluir !== null) {
      setVitrineParaExcluir(null);
    } else {
      setEditingSectionId(null);
    }
  }, [vitrineParaAutomatico, vitrineParaExcluir]);
  useVoltarFechaAFolha(camadaDeEdicaoAberta, fecharCamadaDeEdicao, true);

  const jaFechouPeloVoltarRef = useRef(false);
  useEffect(() => {
    if (camadaDeEdicaoAberta) {
      jaFechouPeloVoltarRef.current = false;
      onSetBackOverride?.(() => () => {
        if (jaFechouPeloVoltarRef.current) return;
        jaFechouPeloVoltarRef.current = true;
        fecharCamadaDeEdicao();
      });
    } else {
      onSetBackOverride?.(null);
    }
    return () => onSetBackOverride?.(null);
  }, [camadaDeEdicaoAberta, onSetBackOverride, fecharCamadaDeEdicao]);

  const idsEmExibicaoNaEdicao = useMemo(() => {
    if (!secaoExibida) return [];
    if (secaoExibida.productIds && secaoExibida.productIds.length > 0) {
      return soOsQueExistem(secaoExibida.productIds, idsDoCatalogo);
    }
    // Modo automático: os que aparecem são os calculados em previewProducts
    return (previewProducts[secaoExibida.id] || []).map((p) => p.id);
  }, [secaoExibida, previewProducts, idsDoCatalogo]);

  // O que o diálogo "Voltar ao automático?" diz que será removido: só os
  // produtos que a lojista vê (o id de produto excluído não conta).
  const escolhidosParaAutomatico = soOsQueExistem(
    homeSections.find((s) => s.id === vitrineParaAutomatico)?.productIds,
    idsDoCatalogo,
  ).length;

  return (
    <div
      data-porta-ajustes="vitrines"
      className="pb-admin relative h-auto w-full max-w-full overflow-x-hidden bg-admin-bg font-sans text-zinc-400 selection:bg-admin-gold/30 selection:text-white"
    >
      <div
        data-ajuste-vitrines-grade=""
        className="relative z-10 mx-auto max-w-5xl space-y-4 p-4 lg:max-w-7xl lg:space-y-6 lg:p-6"
      >
        <div data-ajuste-topo="">
          <p data-ajuste-so-desktop="" data-ajuste-vitrine-sobretitulo="">
            Vitrine da loja
          </p>
          <div className="flex items-center justify-between gap-3">
            <AdminPageHeader
              titulo={NOMES_DO_PAINEL["admin-carousels"]}
              propsDoTitulo={foco.propsDoTitulo}
              acoes={
                <>
                  <button
                    type="button"
                    onClick={() => setShowHelpModal(true)}
                    aria-label="Ajuda"
                    title="Ajuda"
                    className="group flex min-h-11 min-w-11 items-center justify-center rounded-[12px]"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-9 items-center justify-center rounded-[12px] border border-admin-border bg-zinc-900 text-zinc-300 transition-colors group-hover:text-white"
                    >
                      <HelpCircle className="size-[17px]" />
                    </span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="Mais ações"
                        title="Mais ações"
                        disabled={salvandoVitrines || configFalhou}
                        className="group flex min-h-11 min-w-11 items-center justify-center rounded-[12px]"
                      >
                        <span
                          aria-hidden="true"
                          className="flex size-9 items-center justify-center rounded-[12px] border border-admin-border bg-zinc-900 text-zinc-300 transition-colors group-hover:text-white"
                        >
                          <MoreHorizontal className="size-[17px]" />
                        </span>
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="min-w-56 rounded-2xl border-admin-border bg-zinc-900 p-1.5 text-zinc-200"
                    >
                      <DropdownMenuItem
                        onSelect={() => setConfirmarRestaurar(true)}
                        className="gap-2.5 rounded-[12px] px-3 py-2.5 text-[13.5px] font-semibold focus:bg-white/5 focus:text-white"
                      >
                        <RotateCcw className="size-4 text-zinc-400" />
                        Restaurar padrão
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              }
            />
          </div>
          <p className="mt-2 text-[13px] leading-snug text-zinc-400">
            Carrosséis da página inicial, na ordem do cliente.
          </p>
        </div>

        <div
          data-ajuste-vitrines-resumo=""
          className="flex flex-col gap-3 sm:flex-row sm:items-stretch"
        >
          <div
            data-ajuste-vitrines-numeros=""
            className="grid flex-1 grid-cols-2 overflow-hidden rounded-[20px] border border-admin-border bg-zinc-900/40"
          >
            <div className="px-4 py-3.5">
              <b className="block text-[22px] font-extrabold tabular-nums tracking-tight text-white">
                {activeVitrinesCount}
                <small className="ml-0.5 text-sm font-semibold text-zinc-500">
                  <span data-ajuste-vitrine-fracao="">
                    /{homeSections.length}
                  </span>
                  <span data-ajuste-so-desktop="" data-ajuste-vitrine-de="">
                    {" de "}
                    {homeSections.length}
                  </span>
                </small>
              </b>
              <span className="text-xs font-medium text-zinc-400">
                ligadas na loja
              </span>
            </div>
            <div className="border-l border-admin-border px-4 py-3.5">
              <b className="block text-[22px] font-extrabold tabular-nums tracking-tight text-white">
                {catalogoFora ? "—" : totalProductsInActiveVitrines}
              </b>
              <span className="text-xs font-medium text-zinc-400">
                produtos em exibição
              </span>
            </div>
          </div>
          <button
            type="button"
            data-ajuste-vitrine-novo=""
            onClick={(evento) => abrirNovaVitrine(evento.currentTarget)}
            disabled={salvandoVitrines || configFalhou}
            className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-foreground px-6 text-[14.5px] font-extrabold text-background transition-all hover:opacity-90 active:scale-[0.99] disabled:opacity-60 sm:h-auto sm:w-56"
          >
            <Plus className="size-[18px] stroke-[2.5]" />
            Nova vitrine
          </button>
        </div>

        {configFalhou && (
          <AvisoDaLojaSemDados
            onTentarDeNovo={() => void refresh({ onlyConfig: true })}
          />
        )}

        {catalogoFora && (
          <div
            role={catalogoErro ? "alert" : "status"}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/40 px-3 py-2 text-xs text-amber-400"
          >
            <p className="min-w-0 flex-1">
              {catalogoErro
                ? "Não deu para carregar os produtos. Os números abaixo podem estar incompletos."
                : "Carregando produtos…"}
            </p>
            {catalogoErro && (
              <button
                type="button"
                onClick={() => void fetchProducts()}
                className="min-h-11 rounded-lg px-3 font-semibold underline"
              >
                Tentar de novo
              </button>
            )}
          </div>
        )}

        {salvandoOrdem ? (
          <p role="status" className="px-1 text-xs font-medium text-zinc-400">
            Salvando ordem…
          </p>
        ) : null}

        <Reorder.Group
          as="div"
          data-ajuste-vitrines-lista=""
          axis="y"
          aria-busy={salvandoVitrines}
          values={secoesNaLista}
          onReorder={handleReordenando}
          className="flex flex-col gap-2.5 lg:gap-4"
        >
          <div data-ajuste-so-desktop="" data-ajuste-vitrines-titulo="">
            <h2>Ordem na página inicial</h2>
            <p>Arraste ou use as setas para mudar a posição.</p>
          </div>
          {secoesNaLista.map((sec, index) => (
            <CartaoDaVitrine
              key={sec.id}
              secao={sec}
              indice={index}
              total={secoesNaLista.length}
              produtosEmExibicao={previewProducts[sec.id] ?? []}
              foraDaFaixa={foraDasFaixas[sec.id] ?? null}
              escolhidos={soOsQueExistem(sec.productIds, idsDoCatalogo).length}
              aoAbrir={abrirEdicao}
              aoAlternarAtiva={handleToggleSectionActive}
              aoMover={moveSection}
              aoSoltar={handleSoltou}
              aoAlterarLayout={handleUpdateLayout}
              travado={salvandoVitrines || configFalhou}
              catalogoFora={catalogoFora}
              toqueCedo={toqueCedoNaLista}
            />
          ))}
        </Reorder.Group>
        <aside data-ajuste-so-desktop="" data-ajuste-vitrines-ordem="">
          <h2>Ordem na loja</h2>
          {configFalhou ? (
            <p>A ordem não está disponível no momento.</p>
          ) : catalogoFora ? (
            <p>A ordem fica disponível quando o catálogo carregar.</p>
          ) : vitrinesNaLoja.length > 0 ? (
            <>
              <ol>
                {vitrinesNaLoja.map((secao) => (
                  <li key={secao.id}>{tituloExibido(secao)}</li>
                ))}
              </ol>
              <p>Vitrines ocultas ou sem produtos não aparecem no app.</p>
            </>
          ) : (
            <p>Nenhuma vitrine em exibição.</p>
          )}
        </aside>
      </div>

      {/* Painel: nova vitrine */}
      {novaVitrineMontada !== null && (
        <FolhaNovaVitrine
          key={aberturaDaNovaVitrine}
          aberta={showAddVitrineModal}
          titulo={newVitrineTitle}
          aoMudarTitulo={setNewVitrineTitle}
          aoCriar={handleAddCustomVitrine}
          aoFechar={() => setShowAddVitrineModal(false)}
          aoRestaurarFoco={(evento) =>
            restaurarFocoDaFolha(evento, gatilhoDaNovaVitrine.current)
          }
          criando={criandoVitrine || salvandoVitrines || configFalhou}
        />
      )}

      {/* Painel: editar vitrine (nome, quantidade e produtos) */}
      {secaoExibida && (
        <FolhaEditarVitrine
          key={aberturaDaEdicao}
          aberta={secaoEmEdicao !== null}
          secao={secaoExibida}
          posicao={homeSections.findIndex((s) => s.id === secaoExibida.id) + 1}
          produtos={products}
          idsEmExibicao={idsEmExibicaoNaEdicao}
          travado={salvandoVitrines || configFalhou}
          aoFechar={fecharFolha}
          aoRestaurarFoco={(evento) =>
            restaurarFocoDaFolha(evento, gatilhoDaEdicao.current)
          }
          aoRenomear={(titulo) => handleRenameSection(secaoExibida.id, titulo)}
          aoMudarQuantidade={(quantidade) =>
            handleUpdateMaxItems(secaoExibida.id, quantidade)
          }
          aoAlternarProduto={(idDoProduto) =>
            handleToggleProductInCuration(secaoExibida.id, idDoProduto)
          }
          aoVoltarAoAutomatico={() => {
            if (gravacaoEmAndamentoRef.current) return;
            if (!secaoExibida.productIds?.length) return;
            setVitrineParaAutomatico(secaoExibida.id);
            setEditingSectionId(null);
          }}
          aoEscolherManualmente={() =>
            handleEscolherManualmente(secaoExibida.id)
          }
          aoPedirExclusao={
            secaoExibida.isCustom
              ? () => {
                  if (gravacaoEmAndamentoRef.current) return;
                  // O painel fecha ANTES do diálogo abrir: o clique no
                  // diálogo (portal fora do painel) seria engolido pelo
                  // guardião do clique fora da folha.
                  setVitrineParaExcluir(secaoExibida);
                  setEditingSectionId(null);
                }
              : undefined
          }
        />
      )}

      <p role="status" aria-live="polite" className="sr-only">
        {anuncioDaOrdem}
      </p>
      <AlertDialog
        open={vitrineParaAutomatico !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setVitrineParaAutomatico(null);
        }}
      >
        <AlertDialogContent
          data-ajuste-vitrine-confirmacao="automatico"
          className="max-w-md rounded-3xl border border-admin-border bg-zinc-950"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Voltar ao automático?</AlertDialogTitle>
            <AlertDialogDescription>
              {escolhidosParaAutomatico === 0 && vitrineParaAutomatico !== null
                ? "Os produtos desta lista já foram excluídos da loja. Voltar ao automático limpa a lista e a loja volta a escolher sozinha."
                : `Voltar ao automático remove ${escolhidosParaAutomatico} ${
                    escolhidosParaAutomatico === 1 ? "produto" : "produtos"
                  } da lista que você escolheu. Sem produtos escolhidos, a loja volta a escolher sozinha.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="border-solid"
              onClick={() => setEditingSectionId(vitrineParaAutomatico)}
            >
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={salvandoVitrines || configFalhou}
              onClick={() => {
                if (vitrineParaAutomatico)
                  void handleVoltarAoAutomatico(vitrineParaAutomatico);
              }}
            >
              Voltar ao automático
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmação: restaurar as vitrines de fábrica */}
      <AlertDialog
        open={confirmarRestaurar}
        onOpenChange={setConfirmarRestaurar}
      >
        <AlertDialogContent
          data-ajuste-vitrine-confirmacao="restaurar"
          className="max-w-md rounded-3xl border border-admin-border bg-zinc-950"
        >
          <AlertDialogHeader>
            <div className="flex size-11 items-center justify-center rounded-[14px] bg-rose-500/10 text-rose-400">
              <RotateCcw className="size-5" />
            </div>
            <AlertDialogTitle className="mt-2 text-lg font-extrabold tracking-tight text-white">
              Voltar às 3 vitrines de fábrica?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[13.5px] leading-relaxed text-zinc-400">
              A loja volta a mostrar Lançamentos, Ofertas e Destaques,
              escolhidos automaticamente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="space-y-1.5">
            {efeitosDeRestaurar(homeSections).map((efeito) => (
              <li
                key={efeito.chave}
                className="flex items-center gap-2 text-[13px] text-zinc-300"
              >
                <span
                  aria-hidden="true"
                  className="h-0.5 w-3 shrink-0 rounded bg-rose-400"
                />
                {efeito.texto}
              </li>
            ))}
          </ul>
          <AlertDialogFooter className="mt-2 gap-2">
            <AlertDialogCancel className="h-11 rounded-[14px] border-0 bg-zinc-900 px-5 text-sm font-bold text-zinc-300 hover:bg-zinc-800 hover:text-white">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={salvandoVitrines || configFalhou}
              onClick={handleResetDefaultVitrines}
              className="h-11 rounded-[14px] border-0 bg-red-600 px-5 text-sm font-bold text-white hover:bg-red-700"
            >
              Restaurar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmação: excluir uma vitrine personalizada */}
      <AlertDialog
        open={vitrineParaExcluir !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setVitrineParaExcluir(null);
        }}
      >
        <AlertDialogContent
          {...foco.dialogo}
          data-ajuste-confirmar-exclusao=""
          data-ajuste-vitrine-confirmacao="excluir"
          className="max-w-md rounded-3xl border border-admin-border bg-zinc-950"
        >
          <AlertDialogHeader>
            <div className="flex size-11 items-center justify-center rounded-[14px] bg-rose-500/10 text-rose-400">
              <Trash2 className="size-5" />
            </div>
            <AlertDialogTitle className="mt-2 text-lg font-extrabold tracking-tight text-white">
              Excluir a vitrine "
              {vitrineParaExcluir ? tituloExibido(vitrineParaExcluir) : ""}"?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[13.5px] leading-relaxed text-zinc-400">
              Ela some da loja e não dá para desfazer. Os produtos continuam no
              catálogo; só deixam de estar nesta vitrine.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-2 gap-2">
            <AlertDialogCancel
              onClick={() => {
                // Desistiu: volta ao painel de onde pediu a exclusão.
                if (vitrineParaExcluir) {
                  setEditingSectionId(vitrineParaExcluir.id);
                }
              }}
              className="h-11 rounded-[14px] border-0 bg-zinc-900 px-5 text-sm font-bold text-zinc-300 hover:bg-zinc-800 hover:text-white"
            >
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={salvandoVitrines || configFalhou}
              onClick={() => {
                foco.marcarExclusao();
                if (vitrineParaExcluir) {
                  handleDeleteVitrine(vitrineParaExcluir.id);
                }
              }}
              className="h-11 rounded-[14px] border-0 bg-red-600 px-5 text-sm font-bold text-white hover:bg-red-700"
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Modal de Ajuda */}
      <AdminHelpModal
        fecharAoVoltar
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        title={`Como usar as ${NOMES_DO_PAINEL["admin-carousels"]}`}
      >
        <div className="space-y-3 text-xs leading-relaxed text-zinc-400">
          <p>
            Esta tela permite organizar a exibição dos carrosséis de produtos na
            página inicial do aplicativo. Toque em uma vitrine para editar.
          </p>
          <div className="space-y-2">
            <h4 className="border-l-2 border-admin-gold pl-2 text-[11px] font-black uppercase tracking-wider text-white">
              Recursos Avançados
            </h4>
            <ul className="list-disc space-y-1 pl-4 text-zinc-400">
              <li>
                <strong>Nova vitrine:</strong> Crie seções personalizadas com
                seus próprios títulos.
              </li>
              <li>
                <strong>Escolher produtos:</strong> Escolha manualmente quais
                produtos específicos aparecem em cada vitrine.
              </li>
              <li>
                <strong>Quantidade:</strong> Altere quantos produtos são
                exibidos (4, 6, 8 ou 10).
              </li>
              <li>
                <strong>Reordenar:</strong> Segure e arraste a alça de pontinhos
                do cartão, ou use as setas, para alterar qual vitrine aparece
                primeiro na Home.
              </li>
              <li>
                <strong>Restaurar padrão:</strong> No menu de três pontinhos;
                pergunta antes de apagar.
              </li>
            </ul>
          </div>
        </div>
      </AdminHelpModal>
    </div>
  );
});
