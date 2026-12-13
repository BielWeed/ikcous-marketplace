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
import { AddressList } from "@/components/ui/custom/AddressList";
import { BotaoWhatsapp } from "@/components/ui/custom/BotaoWhatsapp";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { OrderList } from "@/components/ui/custom/OrderList";
import { ProfileSkeleton } from "@/components/ui/custom/Skeletons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAddresses } from "@/hooks/useAddresses";
import { useAuth } from "@/hooks/useAuth";
import { useOrders } from "@/hooks/useOrders";
import { useReleituraDosEnderecosAoVoltar } from "@/hooks/useReleituraDosEnderecosAoVoltar";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import {
  TIPOS_DE_POLITICA,
  type TipoDePolitica,
  nomeDaPolitica,
  viewDaPolitica,
} from "@/lib/nomes-das-politicas";
import type { View } from "@/types";
import {
  PREDEFINED_AVATARS,
  compressImage,
  getPredefinedAvatarSvg,
  mensagemDaFalhaDeImagem,
} from "@/utils/avatars";
import {
  CAPA_PADRAO_URL,
  PREDEFINED_COVERS,
  compressCoverImage,
  getPredefinedCoverSvg,
} from "@/utils/covers";
import { AnimatePresence, motion } from "framer-motion";
import {
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileText,
  Loader2,
  LockKeyhole,
  LogOut,
  type LucideIcon,
  Plus,
  RotateCcw,
  Shield,
  Store,
  Trash2,
  UploadCloud,
  User,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.05,
      delayChildren: 0.05,
    },
  },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 15 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      type: "spring",
      stiffness: 260,
      damping: 24,
    },
  },
} as const;

import { useStore } from "@/contexts/StoreContext";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { AVISO_DE_PEDIDOS_SALVOS } from "@/lib/aviso-de-pedidos-salvos";
import { mesAnoNoFusoDaLoja } from "@/lib/data-da-loja";
import { lojaTemWhatsapp } from "@/lib/loja-tem-whatsapp";
import { numeroDoPedido } from "@/lib/numero-do-pedido";
import { podeRetomarPagamento } from "@/lib/pode-retomar-pagamento";
import { primeiraLetra } from "@/lib/primeira-letra";
import { comTipoDaExtensao, ehImagem } from "@/lib/recusa-de-foto";
import { limparTelefoneBrasileiro } from "@/lib/telefone-br";
import { comPrazo } from "@/utils/com-prazo";
import { haptic } from "@/utils/haptic";
import { formatarWhatsAppParaExibicao } from "@/utils/telefone";
import "./perfil-desktop.css";
import "./conta-desktop.css";

// Texto guardado na conta no cadastro (`user_metadata`): só vale string com
// conteúdo; qualquer outra coisa vira "sem valor" e a tela cai no próximo plano.
function textoDoCadastro(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

// Rótulo mono de seção, cartão e cabeçalho de seção do Perfil (linguagem Tinta).
const ROTULO =
  "font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground";
const CARTAO = "rounded-[18px] border border-border bg-background";
const CABECALHO = "flex min-h-11 items-center justify-between gap-3";

// Linha de atalho do cartão "Conta" (Segurança e conta, Sobre a loja): alvo de
// toque de 64 px, título, descrição e seta.
function LinhaDoMenu({
  titulo,
  descricao,
  icone: Icone,
  onClick,
}: {
  titulo: string;
  descricao: string;
  icone: LucideIcon;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50"
    >
      <span data-conta-icone="" className="hidden" aria-hidden="true">
        <Icone size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-foreground">
          {titulo}
        </span>
        <span className="block text-sm text-muted-foreground">{descricao}</span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-5 shrink-0 text-muted-foreground"
      />
    </button>
  );
}

const ICONE_DA_POLITICA = new Map<TipoDePolitica, LucideIcon>([
  ["termos", FileText],
  ["privacidade", LockKeyhole],
  ["trocas", RotateCcw],
]);

function descricaoDaPolitica(tipo: TipoDePolitica): string {
  switch (tipo) {
    case "termos":
      return "Regras para usar a loja";
    case "privacidade":
      return "Como cuidamos dos seus dados";
    case "trocas":
      return "Prazos e como pedir";
  }
}

// Releitura automática após falha passageira (rede oscilou ou 401/5xx): tenta
// UMA vez só o que falhou, depois de 4 s ou no evento "online" do navegador
// (o que vier primeiro). Em falha permanente, para e mantém o "Tentar de novo".
const ATRASO_RELEITURA_AUTOMATICA_MS = 4_000;

function useReleituraUnicaAposFalha({
  contaId,
  ativo,
  emErro,
  emEpisodioDeFalha = emErro,
  ocupado = false,
  reler,
}: {
  contaId: string | undefined;
  ativo: boolean;
  emErro: boolean;
  emEpisodioDeFalha?: boolean;
  ocupado?: boolean;
  reler: () => void;
}) {
  const relerRef = useRef(reler);
  useEffect(() => {
    relerRef.current = reler;
  });

  // Lembra se a tentativa automática DESTE episódio de falha (nesta conta) já
  // foi gasta — pelo disparo automático ou por um "Tentar de novo" manual.
  // Limpa quando a leitura se corrige ou quando a conta muda.
  const episodioGastoRef = useRef<{
    conta: string | undefined;
    gasto: boolean;
  }>({ conta: contaId, gasto: false });

  const cancelarAgendamentoRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (episodioGastoRef.current.conta !== contaId) {
      episodioGastoRef.current = { conta: contaId, gasto: false };
    }
    if (!emEpisodioDeFalha) {
      episodioGastoRef.current.gasto = false;
    }
    if (
      !contaId ||
      !ativo ||
      !emErro ||
      ocupado ||
      episodioGastoRef.current.gasto
    ) {
      return;
    }

    let cancelado = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ouvindoVisibilidade = false;

    function limpar() {
      cancelado = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", aoAcionar);
      }
      if (ouvindoVisibilidade && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", aoFicarVisivel);
        ouvindoVisibilidade = false;
      }
      if (cancelarAgendamentoRef.current === limpar) {
        cancelarAgendamentoRef.current = null;
      }
    }

    function dispararAgora() {
      if (cancelado) return;
      limpar();
      episodioGastoRef.current = { conta: contaId, gasto: true };
      relerRef.current();
    }

    function aoFicarVisivel() {
      if (cancelado) return;
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      dispararAgora();
    }

    function aoAcionar() {
      if (cancelado) return;
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (typeof window !== "undefined") {
          window.removeEventListener("online", aoAcionar);
        }
        if (!ouvindoVisibilidade) {
          ouvindoVisibilidade = true;
          document.addEventListener("visibilitychange", aoFicarVisivel);
        }
        return;
      }
      dispararAgora();
    }

    cancelarAgendamentoRef.current = limpar;
    timer = setTimeout(aoAcionar, ATRASO_RELEITURA_AUTOMATICA_MS);
    if (typeof window !== "undefined") {
      window.addEventListener("online", aoAcionar);
    }

    return limpar;
  }, [contaId, ativo, emErro, emEpisodioDeFalha, ocupado]);

  return () => {
    cancelarAgendamentoRef.current?.();
    episodioGastoRef.current = { conta: contaId, gasto: true };
  };
}

interface ProfileViewProps {
  onNavigate: (view: View, id?: string) => void;
  /** A aba fica montada escondida; `true` quando é a aba visível. */
  isActive?: boolean;
  /**
   * Atalho do cartão "Pedidos em Andamento" para voltar ao pagamento de um
   * pedido ainda não pago. Mesma porta do detalhe do pedido; sem ela, o botão
   * não aparece.
   */
  onRetomarPagamento?: (orderId: string) => void;
}

export function ProfileView({
  onNavigate,
  isActive = true,
  onRetomarPagamento,
}: ProfileViewProps) {
  const {
    session,
    user,
    profile,
    fetchProfile,
    logout,
    isAdmin,
    adminStatus,
    lojistaSemConfirmacao,
    tentarVerificarAdminDeNovo,
    loading: authLoading,
    updateProfile,
  } = useAuth();
  // Conta que tocou em "Tentar de novo": o cartão fica na tela enquanto a
  // resposta não vem, em vez de sumir por 3 s.
  const [conferindoAcessoDe, setConferindoAcessoDe] = useState<string | null>(
    null,
  );
  const conferindoAcesso =
    !!user && conferindoAcessoDe === user.id && adminStatus === "unknown";
  const {
    addresses,
    fetchAddresses,
    deleteAddress,
    loading: addressesLoading,
    erroAoCarregar,
  } = useAddresses();
  const {
    orders,
    fetchUserOrders,
    ordersLoadError,
    loading: ordersLoading,
  } = useOrders(true, false);
  const montadoRef = useRef(true);
  const avatarReaderRef = useRef<FileReader | null>(null);
  const coverReaderRef = useRef<FileReader | null>(null);
  const contaAtualIdRef = useRef<string | undefined>(user?.id);
  const geracaoSessaoRef = useRef(0);
  const contaAindaAtiva = (contaDonaId: string | undefined, geracao: number) =>
    montadoRef.current &&
    contaAtualIdRef.current === contaDonaId &&
    geracaoSessaoRef.current === geracao;

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      avatarReaderRef.current?.abort?.();
      avatarReaderRef.current = null;
      coverReaderRef.current?.abort?.();
      coverReaderRef.current = null;
    };
  }, []);

  // "Encerrar sessão" espera a limpeza do aviso (push) da conta, até 3 s: sem
  // reação na tela a pessoa tocava de novo e a saída rodava duas vezes. O ref
  // barra o segundo toque no mesmo instante (o estado só muda no render).
  const [saindo, setSaindo] = useState(false);
  const saidaEmCursoRef = useRef(false);
  const encerrarSessao = async () => {
    if (saidaEmCursoRef.current) return;
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    saidaEmCursoRef.current = true;
    setSaindo(true);
    try {
      await logout();
    } catch (err) {
      // `logout` não costuma lançar (a falha do servidor vira toast lá dentro);
      // se lançar, que não vire erro solto do clique.
      if (contaAindaAtiva(contaDonaId, geracao)) {
        console.error("[Profile] Erro ao encerrar a sessão:", err);
      }
    } finally {
      // Normalmente a tela sai de cena com a sessão; se continuar montada
      // na mesma conta e geração (a saída falhou), o botão volta a servir.
      if (contaAindaAtiva(contaDonaId, geracao)) {
        saidaEmCursoRef.current = false;
        setSaindo(false);
      }
    }
  };
  // "Encerrar sessão" só pede a confirmação; quem encerra é o "Sim, sair".
  const [confirmandoSaida, setConfirmandoSaida] = useState(false);
  const { config } = useStore();
  const [isOrdersExpanded, setIsOrdersExpanded] = useState(false);
  const [isAddressesExpanded, setIsAddressesExpanded] = useState(false);

  const origemDaFotoRef = useRef<HTMLElement | null>(null);
  const devolverFocoDaFoto = (event: Event) => {
    event.preventDefault();
    origemDaFotoRef.current?.focus();
  };
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false);
  const atualizandoAvatarRef = useRef(false);
  const [modalTab, setModalTab] = useState<"avatars" | "upload">("avatars");

  const [isCoverModalOpen, setIsCoverModalOpen] = useState(false);
  const [isUpdatingCover, setIsUpdatingCover] = useState(false);
  const atualizandoCapaRef = useRef(false);
  const [coverModalTab, setCoverModalTab] = useState<"presets" | "upload">(
    "presets",
  );

  useEffect(() => {
    const contaAnterior = contaAtualIdRef.current;
    contaAtualIdRef.current = user?.id;
    if (contaAnterior !== user?.id) {
      geracaoSessaoRef.current += 1;
      // O envio antigo não pode abortar nem travar os controles da conta nova.
      avatarReaderRef.current?.abort?.();
      avatarReaderRef.current = null;
      coverReaderRef.current?.abort?.();
      coverReaderRef.current = null;
      atualizandoAvatarRef.current = false;
      atualizandoCapaRef.current = false;
      saidaEmCursoRef.current = false;
      setIsUpdatingAvatar(false);
      setIsUpdatingCover(false);
      setSaindo(false);
    }
  }, [user?.id]);

  // O Voltar do celular fecha só a janela aberta (foto, capa ou a pergunta de
  // sair) e a tela de Perfil fica: cada uma ganha a sua entrada de histórico.
  useVoltarFechaAFolha(isAvatarModalOpen, () => setIsAvatarModalOpen(false));
  useVoltarFechaAFolha(isCoverModalOpen, () => setIsCoverModalOpen(false));
  useVoltarFechaAFolha(confirmandoSaida, () => setConfirmandoSaida(false));

  const openAvatarModal = () => {
    origemDaFotoRef.current = document.activeElement as HTMLElement | null;
    setModalTab("avatars");
    setIsAvatarModalOpen(true);
    haptic.light();
  };

  const handleSelectPredefinedAvatar = async (avatar: any) => {
    if (atualizandoAvatarRef.current) return;
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    atualizandoAvatarRef.current = true;
    setIsUpdatingAvatar(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("foto-de-perfil");
    try {
      const svgUrl = getPredefinedAvatarSvg(
        avatar.emoji,
        avatar.start,
        avatar.end,
      );
      const success = await updateProfile({ avatar_url: svgUrl }, contaDonaId);
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      if (success) {
        toast.success("Avatar atualizado com sucesso!");
        setIsAvatarModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      console.error("Error setting avatar:", error);
      toast.error("Erro ao salvar avatar.");
    } finally {
      desmarcar();
      if (contaAindaAtiva(contaDonaId, geracao)) {
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      }
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    const file = e.target.files?.[0];
    // Sem zerar, escolher a MESMA foto de novo não dispara nada.
    e.target.value = "";
    if (!file) return;

    if (!ehImagem(file)) {
      toast.error("Por favor, selecione um arquivo de imagem.");
      return;
    }

    if (atualizandoAvatarRef.current) return;
    atualizandoAvatarRef.current = true;
    setIsUpdatingAvatar(true);
    haptic.light();
    let reader: FileReader | null = null;
    try {
      avatarReaderRef.current?.abort?.();
      const leitor = new FileReader();
      reader = leitor;
      avatarReaderRef.current = leitor;
      leitor.onload = async (event) => {
        if (avatarReaderRef.current === leitor) avatarReaderRef.current = null;
        if (!contaAindaAtiva(contaDonaId, geracao)) return;
        const base64 = event.target?.result as string;
        if (!base64) {
          toast.error("Erro ao ler a imagem.");
          atualizandoAvatarRef.current = false;
          setIsUpdatingAvatar(false);
          return;
        }

        const desmarcar = marcarOperacaoSensivel("foto-de-perfil");
        try {
          const compressed = await compressImage(base64, 200, 200);
          if (!contaAindaAtiva(contaDonaId, geracao)) return;
          const success = await updateProfile(
            { avatar_url: compressed },
            contaDonaId,
          );
          if (!contaAindaAtiva(contaDonaId, geracao)) return;
          if (success) {
            toast.success("Foto de perfil atualizada!");
            setIsAvatarModalOpen(false);
          }
        } catch (error) {
          if (!contaAindaAtiva(contaDonaId, geracao)) return;
          console.error("Error uploading photo:", error);
          toast.error(
            mensagemDaFalhaDeImagem(error, "Erro ao processar foto."),
          );
        } finally {
          desmarcar();
          if (contaAindaAtiva(contaDonaId, geracao)) {
            atualizandoAvatarRef.current = false;
            setIsUpdatingAvatar(false);
          }
        }
      };
      leitor.onerror = () => {
        if (avatarReaderRef.current === leitor) avatarReaderRef.current = null;
        if (!contaAindaAtiva(contaDonaId, geracao)) return;
        toast.error("Erro ao ler o arquivo.");
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      };
      leitor.onabort = () => {
        if (avatarReaderRef.current === leitor) avatarReaderRef.current = null;
        if (!contaAindaAtiva(contaDonaId, geracao)) return;
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      };
      leitor.readAsDataURL(comTipoDaExtensao(file));
    } catch (error) {
      if (reader && avatarReaderRef.current === reader) {
        avatarReaderRef.current = null;
      }
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      console.error("Error uploading photo:", error);
      toast.error("Erro ao processar foto.");
      atualizandoAvatarRef.current = false;
      setIsUpdatingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (atualizandoAvatarRef.current) return;
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    atualizandoAvatarRef.current = true;
    setIsUpdatingAvatar(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("foto-de-perfil");
    try {
      const success = await updateProfile(
        { avatar_url: "REMOVE" },
        contaDonaId,
      );
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      if (success) {
        toast.success("Foto de perfil removida.");
        setIsAvatarModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      console.error("Error removing avatar:", error);
      toast.error("Erro ao remover avatar.");
    } finally {
      desmarcar();
      if (contaAindaAtiva(contaDonaId, geracao)) {
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      }
    }
  };

  const handleSelectPredefinedCover = async (cover: any) => {
    if (atualizandoCapaRef.current) return;
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    atualizandoCapaRef.current = true;
    setIsUpdatingCover(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("capa-de-perfil");
    try {
      const svgUrl = getPredefinedCoverSvg(
        cover.start,
        cover.end,
        cover.patternType,
      );
      const success = await updateProfile({ cover_url: svgUrl }, contaDonaId);
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      if (success) {
        toast.success("Capa de perfil atualizada!");
        setIsCoverModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      console.error("Error setting cover:", error);
      toast.error("Erro ao salvar capa.");
    } finally {
      desmarcar();
      if (contaAindaAtiva(contaDonaId, geracao)) {
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      }
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    const file = e.target.files?.[0];
    // Sem zerar, escolher a MESMA foto de novo não dispara nada.
    e.target.value = "";
    if (!file) return;

    if (!ehImagem(file)) {
      toast.error("Selecione um arquivo de imagem.");
      return;
    }

    if (atualizandoCapaRef.current) return;
    atualizandoCapaRef.current = true;
    setIsUpdatingCover(true);
    haptic.light();
    let reader: FileReader | null = null;
    try {
      coverReaderRef.current?.abort?.();
      const leitor = new FileReader();
      reader = leitor;
      coverReaderRef.current = leitor;
      leitor.onload = async (event) => {
        if (coverReaderRef.current === leitor) coverReaderRef.current = null;
        if (!contaAindaAtiva(contaDonaId, geracao)) return;
        const base64 = event.target?.result as string;
        if (!base64) {
          toast.error("Erro ao ler imagem.");
          atualizandoCapaRef.current = false;
          setIsUpdatingCover(false);
          return;
        }

        const desmarcar = marcarOperacaoSensivel("capa-de-perfil");
        try {
          const compressed = await compressCoverImage(base64);
          if (!contaAindaAtiva(contaDonaId, geracao)) return;
          const success = await updateProfile(
            { cover_url: compressed },
            contaDonaId,
          );
          if (!contaAindaAtiva(contaDonaId, geracao)) return;
          if (success) {
            toast.success("Capa de perfil personalizada atualizada!");
            setIsCoverModalOpen(false);
          }
        } catch (error) {
          if (!contaAindaAtiva(contaDonaId, geracao)) return;
          console.error("Error uploading cover:", error);
          toast.error(
            mensagemDaFalhaDeImagem(error, "Erro ao processar imagem."),
          );
        } finally {
          desmarcar();
          if (contaAindaAtiva(contaDonaId, geracao)) {
            atualizandoCapaRef.current = false;
            setIsUpdatingCover(false);
          }
        }
      };
      leitor.onerror = () => {
        if (coverReaderRef.current === leitor) coverReaderRef.current = null;
        if (!contaAindaAtiva(contaDonaId, geracao)) return;
        toast.error("Erro ao ler arquivo.");
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      };
      leitor.onabort = () => {
        if (coverReaderRef.current === leitor) coverReaderRef.current = null;
        if (!contaAindaAtiva(contaDonaId, geracao)) return;
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      };
      leitor.readAsDataURL(comTipoDaExtensao(file));
    } catch (error) {
      if (reader && coverReaderRef.current === reader) {
        coverReaderRef.current = null;
      }
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      console.error("Error uploading cover:", error);
      toast.error("Erro ao processar imagem.");
      atualizandoCapaRef.current = false;
      setIsUpdatingCover(false);
    }
  };

  const handleRemoveCover = async () => {
    if (atualizandoCapaRef.current) return;
    const contaDonaId = user?.id;
    const geracao = geracaoSessaoRef.current;
    atualizandoCapaRef.current = true;
    setIsUpdatingCover(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("capa-de-perfil");
    try {
      const success = await updateProfile({ cover_url: "REMOVE" }, contaDonaId);
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      if (success) {
        toast.success("Capa de perfil removida.");
        setIsCoverModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaAtiva(contaDonaId, geracao)) return;
      console.error("Error removing cover:", error);
      toast.error("Erro ao remover capa.");
    } finally {
      desmarcar();
      if (contaAindaAtiva(contaDonaId, geracao)) {
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      }
    }
  };

  // Enquanto o perfil não chega, o nome pode vir da conta. O telefone do
  // cadastro não acompanha as edições do perfil e não confirma o WhatsApp.
  const nomeDoCadastro = textoDoCadastro(user?.user_metadata?.full_name);
  const profileName = useMemo(() => {
    if (!user) return "Seu Nome";
    return (
      profile?.full_name ||
      nomeDoCadastro ||
      user.user_metadata?.name ||
      user.email?.split("@")[0] ||
      "Seu Nome"
    );
  }, [user, profile, nomeDoCadastro]);

  const handleWhatsAppSupport = (orderId: string) => {
    const message = `Olá! Tenho uma dúvida sobre meu pedido #${numeroDoPedido(orderId)}.`;
    let phone = limparTelefoneBrasileiro(config.whatsappNumber);
    if (phone.length === 11 || phone.length === 10) {
      phone = `55${phone}`;
    }
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    abrirWhatsapp(url);
    haptic.light();
  };

  // Laudo 31/08 (C1): mesma régua do ProductView e do OrderDetailsView —
  // sem número configurado, o botão de WhatsApp do pedido some em vez de
  // abrir `wa.me/` sem destinatário.
  const lojaTemWhatsappAgora = lojaTemWhatsapp(config.whatsappNumber);

  // Depende do ID da conta, não do objeto `user` (que pode mudar de identidade
  // a cada render sem a conta mudar).
  const usuarioId = user?.id;
  useEffect(() => {
    if (usuarioId) fetchAddresses();
  }, [usuarioId, fetchAddresses, authLoading, onNavigate]);
  // A aba fica montada no fundo: outro aparelho pode ter mudado a lista de
  // endereços enquanto ela estava escondida ou o app em segundo plano.
  useReleituraDosEnderecosAoVoltar(user?.id, isActive, fetchAddresses);

  // Pede o perfil ao abrir a aba; após falhar, tenta UMA vez sozinho (abaixo)
  // e depois só repete se a pessoa pedir ou voltar à aba. Uma resposta antiga
  // não muda o aviso da conta atual.
  const semPerfil = !profile;
  const [tentativaDoPerfil, setTentativaDoPerfil] = useState(0);
  const [estadoDoBotaoDePerfil, setEstadoDoBotaoDePerfil] = useState<{
    conta: string;
    estado: "falha" | "tentando";
  } | null>(null);
  const estadoDoBotaoDaConta =
    usuarioId && estadoDoBotaoDePerfil?.conta === usuarioId
      ? estadoDoBotaoDePerfil.estado
      : null;
  const tentarPerfilDeNovo = () => {
    if (!usuarioId) return;
    setEstadoDoBotaoDePerfil({
      conta: usuarioId,
      estado: "tentando",
    });
    setTentativaDoPerfil((tentativa) => tentativa + 1);
  };
  useEffect(() => {
    if (!usuarioId || authLoading || !isActive || !semPerfil) return;
    let ativa = true;
    // Na retentativa manual, preserve o botão para não perder o foco.
    setEstadoDoBotaoDePerfil((anterior) =>
      anterior?.conta === usuarioId && anterior.estado === "tentando"
        ? anterior
        : null,
    );
    void comPrazo(Promise.resolve(fetchProfile()), 15_000)
      .catch(() => false)
      .then((carregou) => {
        if (ativa) {
          setEstadoDoBotaoDePerfil(
            carregou ? null : { conta: usuarioId, estado: "falha" },
          );
        }
      });
    return () => {
      ativa = false;
    };
  }, [
    usuarioId,
    authLoading,
    isActive,
    semPerfil,
    fetchProfile,
    tentativaDoPerfil,
  ]);

  // Sem sessão, o login só aparece quando o Perfil é a aba VISÍVEL (o botão
  // Sair, ou o visitante que toca em Perfil). A aba fica montada escondida
  // depois da primeira visita: se a sessão acabar por outro motivo (outra
  // aba, token revogado) enquanto a pessoa está num produto ou no carrinho,
  // ela não pode ser levada ao login sem explicação.
  useEffect(() => {
    if (!user && !authLoading && isActive) onNavigate("auth");
  }, [user, authLoading, isActive, onNavigate]);

  // `useOrders` não busca ao montar: só lê o cache do aparelho, que só a
  // busca grava, e cada tela tem a SUA cópia da lista. Sem esta chamada o
  // cartão "Pedidos em Andamento" some logo depois do login (o logout apaga o
  // cache) — defeito do print de 25/09/2026. Busca de novo sempre que a aba
  // volta a ser a visível: ela fica montada escondida, e a busca feita em
  // Meus Pedidos não chega nesta cópia. Silenciosa: cartão secundário.
  useEffect(() => {
    if (user && isActive) fetchUserOrders(true);
  }, [user, isActive, fetchUserOrders]);

  // Falha passageira (rede oscilou ou 401/5xx) com a aba visível e a mesma
  // conta: relê UMA única vez só o que falhou, pelos mesmos métodos do botão
  // "Tentar de novo", em 4 s ou quando o navegador voltar online.
  const podeRelerAutomaticamente =
    Boolean(usuarioId) && !authLoading && isActive && session !== null;
  const cancelarReleituraDeEnderecos = useReleituraUnicaAposFalha({
    contaId: usuarioId,
    ativo: podeRelerAutomaticamente,
    emErro: Boolean(erroAoCarregar),
    ocupado: Boolean(addressesLoading),
    reler: () => {
      void fetchAddresses();
    },
  });
  const cancelarReleituraDoPerfil = useReleituraUnicaAposFalha({
    contaId: usuarioId,
    ativo: podeRelerAutomaticamente,
    emErro: semPerfil && estadoDoBotaoDaConta === "falha",
    emEpisodioDeFalha: semPerfil && estadoDoBotaoDaConta !== null,
    reler: tentarPerfilDeNovo,
  });
  const cancelarReleituraDePedidos = useReleituraUnicaAposFalha({
    contaId: usuarioId,
    ativo: podeRelerAutomaticamente,
    emErro: Boolean(ordersLoadError),
    ocupado: Boolean(ordersLoading),
    reler: () => {
      void fetchUserOrders(true);
    },
  });

  const activeOrders = useMemo(() => {
    return orders.filter((o) =>
      ["pending", "processing", "shipping"].includes(o.status),
    );
  }, [orders]);

  // "Cliente desde mês/ano": só com a data de criação que a conta JÁ traz no
  // contexto de auth, no calendário da loja; sem ela (ou ilegível) o selo some.
  const clienteDesde = useMemo(() => {
    const bruto = user?.created_at ?? profile?.created_at;
    return mesAnoNoFusoDaLoja(bruto, "curto");
  }, [user, profile]);
  const whatsapp = String(profile?.whatsapp ?? "").trim();

  if (authLoading) {
    return <ProfileSkeleton />;
  }

  if (!user) {
    return null;
  }

  return (
    <div
      data-perfil-desktop="perfil"
      className="pb-customer min-h-full bg-background text-foreground"
    >
      <div
        data-perfil-peca="capa"
        className="relative h-[120px] w-full overflow-hidden bg-muted lg:rounded-3xl"
      >
        <ImagemComFallback
          src={profile?.cover_url || CAPA_PADRAO_URL}
          alt="Capa de Perfil"
          className="size-full object-cover"
          fallback={
            profile?.cover_url && profile.cover_url !== CAPA_PADRAO_URL ? (
              <img
                src={CAPA_PADRAO_URL}
                alt="Capa de Perfil"
                className="size-full object-cover"
              />
            ) : (
              <div aria-hidden="true" className="size-full bg-muted" />
            )
          }
        />

        {/* Trocar capa: chip com texto (antes era só um ícone) */}
        <button
          type="button"
          onClick={() => {
            origemDaFotoRef.current =
              document.activeElement as HTMLElement | null;
            setIsCoverModalOpen(true);
            haptic.light();
          }}
          className="absolute right-4 top-4 z-10 flex h-11 items-center gap-2 rounded-full bg-background/90 px-4 text-sm font-semibold text-foreground backdrop-blur-md transition-colors hover:bg-background"
          title="Alterar capa de fundo"
          aria-label="Alterar capa de fundo"
        >
          <Camera aria-hidden="true" className="size-4" />
          Alterar capa
        </button>
      </div>

      <motion.div
        variants={containerVariants}
        initial="hidden"
        animate="visible"
        data-perfil-peca="grade"
        className="mx-auto max-w-md space-y-7 px-4 lg:grid lg:max-w-none lg:grid-cols-[280px_1fr] lg:gap-8 lg:space-y-0 lg:pb-8"
      >
        {/* Cabeçalho: avatar sobreposto à capa, nome e e-mail legíveis */}
        <motion.div
          variants={itemVariants}
          data-perfil-peca="identidade"
          className="relative z-10 -mt-11 lg:col-span-2"
        >
          <div data-perfil-peca="foto-e-desde" className="flex items-end gap-4">
            <button
              type="button"
              data-perfil-peca="foto"
              aria-label="Trocar foto de perfil"
              onClick={openAvatarModal}
              className="relative block size-[88px] shrink-0 cursor-pointer rounded-[28px] focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <span className="flex size-full items-center justify-center overflow-hidden rounded-[28px] border-4 border-solid border-background bg-muted">
                {profile?.avatar_url ? (
                  <ImagemComFallback
                    src={profile.avatar_url}
                    alt="Sua foto de perfil"
                    className="size-full object-cover duration-300 animate-in fade-in"
                    fallback={
                      <span
                        aria-hidden="true"
                        className="text-4xl font-bold text-muted-foreground"
                      >
                        {primeiraLetra(String(profileName))}
                      </span>
                    }
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="text-4xl font-bold text-muted-foreground"
                  >
                    {primeiraLetra(String(profileName))}
                  </span>
                )}
                {isUpdatingAvatar && (
                  <span className="absolute inset-0 flex items-center justify-center rounded-[28px] bg-background/80">
                    <Loader2 className="size-6 animate-spin text-muted-foreground" />
                  </span>
                )}
              </span>
              {/* Emblema sempre visível (no celular não existe hover) */}
              <span
                aria-hidden="true"
                className="absolute -bottom-1 -right-1 flex size-8 items-center justify-center rounded-full border-2 border-solid border-background bg-foreground text-background"
              >
                <Camera className="size-4" />
              </span>
            </button>
            {clienteDesde && (
              <span
                data-perfil-peca="desde"
                className={`${ROTULO} mb-2 min-w-0 break-words`}
              >
                Cliente desde {clienteDesde}
              </span>
            )}
          </div>

          <h1 className="mt-4 break-words text-[26px] font-bold leading-8 tracking-tight text-foreground">
            {profileName}
          </h1>
          <p
            data-perfil-peca="email"
            className="mt-1 break-all text-sm text-muted-foreground"
          >
            {user.email}
          </p>

          {(isAdmin || lojistaSemConfirmacao || conferindoAcesso) && (
            <div
              data-perfil-peca="painel"
              className="mt-5 flex items-center justify-between gap-3 rounded-[20px] bg-foreground p-3 text-background"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 items-center justify-center rounded-full bg-background/10"
                >
                  <Shield className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-base font-bold leading-tight">
                    Modo admin
                  </p>
                  <p role="status" className="text-sm text-background/70">
                    {isAdmin
                      ? "Painel de controle ativo"
                      : "Não deu para confirmar seu acesso. Confira a internet."}
                  </p>
                </div>
              </div>
              <Button
                disabled={!isAdmin && !lojistaSemConfirmacao}
                onClick={() => {
                  if (isAdmin) {
                    onNavigate("admin-dashboard");
                    return;
                  }
                  setConferindoAcessoDe(user.id);
                  tentarVerificarAdminDeNovo();
                }}
                className="h-11 shrink-0 rounded-xl bg-background px-4 text-sm font-semibold text-foreground hover:bg-background/90"
              >
                {isAdmin
                  ? "Acessar painel"
                  : lojistaSemConfirmacao
                    ? "Tentar de novo"
                    : "Verificando..."}
              </Button>
            </div>
          )}
        </motion.div>

        {/* Seções condicionais levam initial/animate próprios: montam após o
            container pai e, herdando variantes, podem ficar presas em opacity: 0. */}
        {ordersLoadError && orders.length === 0 && (
          <motion.section
            variants={itemVariants}
            initial="hidden"
            animate="visible"
            data-perfil-peca="pedidos-erro"
            className="space-y-3 rounded-3xl border border-border p-6 lg:col-start-2 lg:min-w-0"
          >
            <p role="status" className="text-sm text-muted-foreground">
              Não conseguimos carregar seus pedidos agora.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                cancelarReleituraDePedidos();
                void fetchUserOrders(true);
              }}
            >
              Tentar de novo
            </Button>
          </motion.section>
        )}

        {ordersLoadError && activeOrders.length > 0 && (
          <p
            role="status"
            data-perfil-peca="pedidos-aviso"
            className="text-sm text-muted-foreground lg:col-start-2 lg:min-w-0"
          >
            {AVISO_DE_PEDIDOS_SALVOS}
          </p>
        )}

        {/* Pedidos em andamento: o que o cliente mais quer ver vem primeiro */}
        {activeOrders.length > 0 && (
          <motion.section
            variants={itemVariants}
            initial="hidden"
            animate="visible"
            data-perfil-peca="pedidos"
            className="lg:col-start-2 lg:min-w-0 lg:rounded-3xl lg:border lg:border-border lg:p-6"
          >
            <div className={CABECALHO}>
              <h2 className={`${ROTULO} flex items-center gap-2`}>
                Pedidos em andamento
              </h2>
              <span
                data-testid="contagem-em-andamento"
                className="flex size-7 items-center justify-center rounded-full bg-muted text-sm font-bold text-foreground"
              >
                {activeOrders.length}
              </span>
            </div>
            <div className="mt-1">
              <OrderList
                orders={
                  isOrdersExpanded ? activeOrders : activeOrders.slice(0, 1)
                }
                onNavigate={onNavigate}
                acoesDoPerfil={(order) => ({
                  retomarPagamento:
                    onRetomarPagamento &&
                    podeRetomarPagamento({
                      status: order.status,
                      paymentStatus: order.paymentStatus,
                      logado: !!user,
                      expiraEm: order.expiraEm,
                    }) ? (
                      <Button
                        onClick={() => onRetomarPagamento(order.id)}
                        aria-label={`Retomar pagamento do pedido #${numeroDoPedido(order.id)}`}
                        className="relative z-10 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-base font-semibold text-background hover:bg-foreground/90"
                      >
                        <CreditCard className="size-4" aria-hidden="true" />
                        Retomar pagamento
                      </Button>
                    ) : null,
                  contato: lojaTemWhatsappAgora ? (
                    <BotaoWhatsapp
                      somenteIcone
                      onClick={() => handleWhatsAppSupport(order.id)}
                      aria-label={`Falar pelo WhatsApp sobre o pedido #${numeroDoPedido(order.id)}`}
                      title="WhatsApp"
                      className="relative z-10 border border-solid border-border bg-background text-emerald-700 shadow-none hover:bg-muted active:bg-muted dark:text-emerald-400"
                    />
                  ) : null,
                })}
              />
            </div>
            {activeOrders.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setIsOrdersExpanded(!isOrdersExpanded);
                  haptic.light();
                }}
                className="mt-2 flex h-11 w-full items-center justify-center gap-1 text-base font-semibold text-muted-foreground hover:text-foreground"
              >
                {isOrdersExpanded
                  ? "Ver menos"
                  : `Ver mais (${activeOrders.length - 1} ${
                      activeOrders.length - 1 === 1 ? "outro" : "outros"
                    })`}
                <ChevronDown
                  aria-hidden="true"
                  className={`size-4 transition-transform ${isOrdersExpanded ? "rotate-180" : ""}`}
                />
              </button>
            )}
          </motion.section>
        )}

        {/* Meus dados: o que a conta já tem; Editar abre Segurança e conta */}
        <motion.section
          variants={itemVariants}
          data-perfil-peca="dados"
          className="lg:col-start-2 lg:min-w-0 lg:rounded-3xl lg:border lg:border-border lg:p-6"
        >
          <div className={CABECALHO}>
            <h2 className={ROTULO}>Meus dados</h2>
            <button
              type="button"
              onClick={() => onNavigate("account-settings")}
              className="flex h-11 items-center px-1 text-[15px] font-semibold text-foreground"
            >
              Editar
            </button>
          </div>
          <div className={`${CARTAO} mt-1 divide-y divide-border px-4`}>
            <div className="py-3.5">
              <p className={ROTULO}>Nome completo</p>
              <p className="mt-1 break-words text-[15px] text-foreground">
                {profileName}
              </p>
            </div>
            {!profile ? (
              <div className="py-3.5">
                <p className={ROTULO}>WhatsApp</p>
                <p
                  role="status"
                  className="mt-1 text-[15px] text-muted-foreground"
                >
                  {estadoDoBotaoDaConta === "falha"
                    ? "Não conseguimos confirmar seu WhatsApp"
                    : "Carregando…"}
                </p>
                {estadoDoBotaoDaConta !== null && (
                  <button
                    type="button"
                    aria-disabled={estadoDoBotaoDaConta === "tentando"}
                    onClick={() => {
                      if (estadoDoBotaoDaConta !== "falha") return;
                      cancelarReleituraDoPerfil();
                      tentarPerfilDeNovo();
                    }}
                    className="min-h-11 text-[15px] font-semibold text-foreground underline"
                  >
                    Tentar de novo
                  </button>
                )}
              </div>
            ) : whatsapp ? (
              <div className="py-3.5">
                <p className={ROTULO}>WhatsApp</p>
                <p className="mt-1 text-[15px] text-foreground">
                  {formatarWhatsAppParaExibicao(whatsapp)}
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate("account-settings")}
                className="flex min-h-11 w-full items-center justify-between gap-3 py-3.5 text-left"
              >
                <span>
                  <span className={`${ROTULO} block`}>WhatsApp</span>
                  <span className="mt-1 block text-[15px] text-muted-foreground">
                    Adicionar WhatsApp
                  </span>
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted-foreground"
                />
              </button>
            )}
            <div className="py-3.5">
              <p className={ROTULO}>E-mail</p>
              <p className="mt-1 break-all text-[15px] text-foreground">
                {user.email}
              </p>
            </div>
          </div>
        </motion.section>

        {/* Endereços de entrega: carregando, erro, vazio ou lista */}
        <motion.section
          variants={itemVariants}
          data-perfil-peca="enderecos"
          className="lg:col-start-2 lg:min-w-0 lg:rounded-3xl lg:border lg:border-border lg:p-6"
        >
          <div className={CABECALHO}>
            <h2 className={ROTULO}>Endereços de entrega</h2>
            <Button
              onClick={() => onNavigate("address-form")}
              className="h-11 gap-1 rounded-xl bg-transparent px-2 text-[15px] font-semibold text-foreground hover:bg-muted"
            >
              <Plus aria-hidden="true" className="size-4" />
              Novo
            </Button>
          </div>
          <div className={`${CARTAO} mt-1 px-4 py-1`}>
            {addressesLoading && addresses.length === 0 ? (
              <div
                role="status"
                aria-busy="true"
                className="animate-pulse space-y-4 py-3"
              >
                <span className="sr-only">Carregando endereços</span>
                {[0, 1].map((i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="size-12 shrink-0 rounded-[14px] bg-muted" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-full rounded bg-muted" />
                      <div className="h-3 w-2/5 rounded bg-muted" />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <>
                {erroAoCarregar && (
                  <div
                    role="alert"
                    className="my-3 rounded-2xl border border-red-300 p-4 text-red-600 dark:text-red-400"
                  >
                    <p className="text-base">
                      Não conseguimos carregar seus endereços agora.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        cancelarReleituraDeEnderecos();
                        void fetchAddresses();
                      }}
                      disabled={addressesLoading}
                      className="mt-3 min-h-11 rounded-xl border border-solid border-red-300 bg-background px-4 text-sm font-semibold text-red-600 hover:bg-muted disabled:opacity-50 dark:text-red-400"
                    >
                      Tentar de novo
                    </button>
                  </div>
                )}
                {(addresses.length > 0 || !erroAoCarregar) && (
                  <AddressList
                    addresses={addresses}
                    compact={!isAddressesExpanded}
                    showMaps
                    onAdd={() => onNavigate("address-form")}
                    onEdit={(addr) => {
                      onNavigate("address-form", addr.id);
                    }}
                    onDelete={deleteAddress}
                  />
                )}
                {addresses.length > 0 && (
                  <div className="border-t border-border">
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddressesExpanded(!isAddressesExpanded);
                        haptic.light();
                      }}
                      className="flex h-11 w-full items-center justify-center gap-1 text-base font-semibold text-muted-foreground hover:text-foreground"
                    >
                      {isAddressesExpanded
                        ? "Ver menos detalhes"
                        : "Ver detalhes dos endereços"}
                      <ChevronDown
                        aria-hidden="true"
                        className={`size-4 transition-transform ${isAddressesExpanded ? "rotate-180" : ""}`}
                      />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </motion.section>

        {/* Conta. "Sobre a loja" — a marca do lojista assinante (peça 24;
            ordem do dono, 14/09): logo ABAIXO de Segurança e conta, no mesmo
            cartão, visível a TODOS os usuários (não mora em isAdmin nem em
            outro ramo condicional). */}
        <motion.section
          variants={itemVariants}
          data-perfil-peca="menu"
          className="lg:sticky lg:top-24 lg:col-start-1 lg:row-span-4 lg:row-start-2 lg:self-start"
        >
          <div className={CABECALHO}>
            <h2 className={ROTULO}>Conta</h2>
          </div>
          <div
            className={`${CARTAO} mt-1 divide-y divide-border overflow-hidden`}
          >
            <LinhaDoMenu
              titulo="Segurança e conta"
              descricao="Alterar senha e dados pessoais"
              icone={Shield}
              onClick={() => onNavigate("account-settings")}
            />
            <LinhaDoMenu
              titulo="Sobre a loja"
              descricao="A loja por trás deste app"
              icone={Store}
              onClick={() => onNavigate("about-store")}
            />
            {/* Termos, Privacidade e Trocas: no Início só aparecem no fim da
                lista de produtos; quem tem conta passa por aqui. */}
            {TIPOS_DE_POLITICA.map((tipo) => (
              <LinhaDoMenu
                key={tipo}
                titulo={nomeDaPolitica(tipo)}
                descricao={descricaoDaPolitica(tipo)}
                icone={ICONE_DA_POLITICA.get(tipo) ?? FileText}
                onClick={() => onNavigate(viewDaPolitica(tipo))}
              />
            ))}
          </div>
        </motion.section>

        {/* Encerrar sessão — botão PRÓPRIO no fim do perfil (ordem do dono,
            14/09): a ação destrutiva fica separada das navegações. */}
        <motion.div
          variants={itemVariants}
          data-perfil-peca="saida"
          className="lg:col-start-2 lg:min-w-0"
        >
          <button
            type="button"
            onClick={() => setConfirmandoSaida(true)}
            disabled={saindo}
            className="flex h-[52px] w-full items-center justify-center gap-2 rounded-2xl border border-solid border-red-300 bg-background text-base font-semibold text-red-600 transition-colors hover:bg-muted disabled:opacity-60 dark:text-red-400"
          >
            <LogOut aria-hidden="true" className="size-4" />
            {saindo ? "Saindo…" : "Encerrar sessão"}
            <span className="sr-only">. Sair da sua conta</span>
          </button>
        </motion.div>
      </motion.div>

      <AlertDialog open={confirmandoSaida} onOpenChange={setConfirmandoSaida}>
        <AlertDialogContent
          data-perfil-desktop="dialogo"
          data-perfil-peca="confirmacao"
          overlayClassName="z-[130]"
          className="z-[130] sm:max-w-sm"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Sair da sua conta?</AlertDialogTitle>
            <AlertDialogDescription>
              Para ver seus pedidos de novo, você vai precisar entrar outra vez.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">
              Continuar na conta
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={() => void encerrarSessao()}
            >
              Sim, sair
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Custom Avatar Sheet/Dialog Modal */}
      <Dialog open={isAvatarModalOpen} onOpenChange={setIsAvatarModalOpen}>
        <DialogContent
          data-perfil-desktop="dialogo"
          data-perfil-peca="avatar"
          onCloseAutoFocus={devolverFocoDaFoto}
          overlayClassName="z-[130]"
          className="z-[130] max-h-[85dvh] max-w-xs overflow-y-auto overflow-x-hidden rounded-[18px] border border-border bg-background p-5 text-foreground sm:max-w-md"
        >
          <DialogHeader>
            <DialogTitle className="text-center text-base font-bold tracking-tight text-foreground">
              Escolher Avatar ou Foto
            </DialogTitle>
            <DialogDescription className="sr-only">
              Escolha um avatar predefinido ou envie sua própria foto para
              personalizar seu perfil.
            </DialogDescription>
          </DialogHeader>

          {/* Modal Tab Selector */}
          <div className="relative z-10 my-2 flex w-full rounded-xl bg-muted p-1">
            <button
              type="button"
              aria-pressed={modalTab === "avatars"}
              onClick={() => {
                setModalTab("avatars");
                haptic.light();
              }}
              className={`relative min-h-11 flex-1 rounded-lg py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900/50 ${
                modalTab === "avatars"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {modalTab === "avatars" && (
                <motion.div
                  layoutId="modalTabBackground"
                  className="absolute inset-0 rounded-lg border border-solid border-border bg-background"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
              <span className="relative z-10 flex items-center justify-center gap-1.5">
                <User className="size-4" />
                Avatares
              </span>
            </button>
            <button
              type="button"
              aria-pressed={modalTab === "upload"}
              onClick={() => {
                setModalTab("upload");
                haptic.light();
              }}
              className={`relative min-h-11 flex-1 rounded-lg py-2 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900/50 ${
                modalTab === "upload"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {modalTab === "upload" && (
                <motion.div
                  layoutId="modalTabBackground"
                  className="absolute inset-0 rounded-lg border border-solid border-border bg-background"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
              <span className="relative z-10 flex items-center justify-center gap-1.5">
                <Camera className="size-4" />
                Foto Própria
              </span>
            </button>
          </div>

          <div className="relative space-y-4 py-2">
            {isUpdatingAvatar && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center space-y-2 rounded-2xl bg-background/85">
                <Loader2 className="size-6 animate-spin text-foreground" />
                <span className="animate-pulse text-sm font-semibold text-muted-foreground">
                  Atualizando...
                </span>
              </div>
            )}

            <AnimatePresence mode="wait">
              {modalTab === "avatars" ? (
                <motion.div
                  key="avatars-tab"
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 10 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4"
                >
                  <div>
                    <p className={`${ROTULO} mb-3 text-center`}>
                      Avatares Prontos
                    </p>
                    <div className="grid max-h-[250px] select-none grid-cols-4 gap-3 overflow-y-auto p-1">
                      {PREDEFINED_AVATARS.map((avatar) => {
                        const svgUrl = getPredefinedAvatarSvg(
                          avatar.emoji,
                          avatar.start,
                          avatar.end,
                        );
                        const isSelected = profile?.avatar_url === svgUrl;
                        return (
                          <motion.button
                            key={avatar.id}
                            type="button"
                            whileTap={{ scale: 0.95 }}
                            aria-pressed={isSelected}
                            disabled={isUpdatingAvatar}
                            onClick={() => handleSelectPredefinedAvatar(avatar)}
                            className={`relative flex aspect-square cursor-pointer items-center justify-center overflow-hidden rounded-2xl border-2 border-solid transition-colors ${
                              isSelected
                                ? "border-foreground"
                                : "border-transparent hover:border-border"
                            }`}
                            style={{
                              background: `linear-gradient(135deg, ${avatar.start}, ${avatar.end})`,
                            }}
                            aria-label={avatar.label}
                            title={avatar.label}
                          >
                            <span className="select-none text-4xl">
                              {avatar.emoji}
                            </span>

                            {/* Selected Checkmark Badge */}
                            {isSelected && (
                              <div className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-foreground text-background">
                                <Check className="size-3 stroke-[3.5]" />
                              </div>
                            )}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="upload-tab"
                  initial={{ opacity: 0, x: 10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4"
                >
                  <div>
                    <p className={`${ROTULO} mb-3 text-center`}>
                      Sua Foto de Perfil
                    </p>

                    {profile?.avatar_url &&
                    !profile.avatar_url.includes("data:image/svg+xml") ? (
                      /* High fidelity preview of custom photo */
                      <div className="flex flex-col items-center justify-center space-y-4 py-2">
                        <div className="relative">
                          <div className="flex size-28 items-center justify-center overflow-hidden rounded-full border-4 border-solid border-background bg-muted">
                            <ImagemComFallback
                              src={profile.avatar_url}
                              alt="Foto customizada"
                              className="size-full object-cover duration-300 animate-in fade-in"
                              fallback={
                                <span
                                  aria-hidden="true"
                                  className="text-4xl font-bold text-muted-foreground"
                                >
                                  {primeiraLetra(String(profileName))}
                                </span>
                              }
                            />
                          </div>
                          <div className="absolute -bottom-2 -right-2 flex size-11 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-colors hover:bg-foreground/90">
                            <label
                              htmlFor="profile-avatar-upload-icon"
                              className="relative flex size-full cursor-pointer items-center justify-center rounded-full focus-within:ring-2 focus-within:ring-ring"
                            >
                              <input
                                id="profile-avatar-upload-icon"
                                name="avatar"
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                onChange={handlePhotoUpload}
                                disabled={isUpdatingAvatar}
                              />
                              <span className="sr-only">
                                Trocar foto de perfil
                              </span>
                              <Camera className="size-4" />
                            </label>
                          </div>
                        </div>

                        <p className="text-center text-xs font-medium leading-relaxed text-muted-foreground">
                          Esta foto é exibida publicamente na loja.
                          <br />
                          Você pode trocá-la ou removê-la a qualquer momento.
                        </p>

                        <div className="flex w-full flex-col gap-2">
                          <label
                            htmlFor="profile-avatar-upload-button"
                            className="relative w-full rounded-2xl focus-within:ring-2 focus-within:ring-ring"
                          >
                            <input
                              id="profile-avatar-upload-button"
                              name="avatar"
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={handlePhotoUpload}
                              disabled={isUpdatingAvatar}
                            />
                            <span className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-sm font-semibold text-background transition-colors hover:bg-foreground/90">
                              <Camera className="size-4" />
                              Escolher Outra Foto
                            </span>
                          </label>
                          <Button
                            variant="outline"
                            onClick={handleRemoveAvatar}
                            disabled={isUpdatingAvatar}
                            className="flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border border-solid border-red-300 bg-background text-sm font-semibold text-red-600 transition-colors hover:bg-muted dark:text-red-400"
                          >
                            <Trash2 className="size-4" />
                            Remover Foto
                          </Button>
                        </div>
                      </div>
                    ) : (
                      /* Interactive drag and drop style upload area */
                      <div className="space-y-4">
                        <label
                          htmlFor="avatar_file_input_profile"
                          className="relative block cursor-pointer rounded-[18px] focus-within:ring-2 focus-within:ring-ring"
                        >
                          <span className="sr-only">Fazer upload de foto</span>
                          <input
                            id="avatar_file_input_profile"
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={handlePhotoUpload}
                            disabled={isUpdatingAvatar}
                          />
                          <motion.div
                            whileTap={{ scale: 0.99 }}
                            className="flex cursor-pointer flex-col items-center justify-center space-y-3 rounded-[18px] border-2 border-dashed border-border bg-muted/30 p-8 text-center transition-colors hover:border-foreground/40"
                          >
                            <div className="flex size-12 items-center justify-center rounded-[14px] border border-solid border-border bg-background text-foreground">
                              <UploadCloud className="size-6" />
                            </div>
                            <div className="space-y-1">
                              <p className="text-sm font-semibold text-foreground">
                                Enviar foto do dispositivo
                              </p>
                              <p className="px-4 text-xs leading-normal text-muted-foreground">
                                Selecione uma imagem para fazer upload. Ela será
                                redimensionada automaticamente.
                              </p>
                            </div>
                          </motion.div>
                        </label>

                        {profile?.avatar_url && (
                          <Button
                            variant="outline"
                            onClick={handleRemoveAvatar}
                            disabled={isUpdatingAvatar}
                            className="flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border border-solid border-red-300 bg-background text-sm font-semibold text-red-600 transition-colors hover:bg-muted dark:text-red-400"
                          >
                            <Trash2 className="size-4" />
                            Remover Avatar Atual
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </DialogContent>
      </Dialog>

      {/* Custom Cover Sheet/Dialog Modal */}
      <Dialog open={isCoverModalOpen} onOpenChange={setIsCoverModalOpen}>
        <DialogContent
          data-perfil-desktop="dialogo"
          data-perfil-peca="editar-capa"
          onCloseAutoFocus={devolverFocoDaFoto}
          overlayClassName="z-[130]"
          className="z-[130] mx-auto max-h-[85dvh] w-[90%] max-w-sm overflow-y-auto overflow-x-hidden rounded-[18px] border border-border bg-background p-5 text-foreground"
        >
          <DialogHeader className="space-y-1.5">
            <DialogTitle className="text-base font-bold tracking-tight text-foreground">
              Capa de Fundo
            </DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
              Personalize a capa do seu perfil com gradientes premium ou uma
              imagem de sua preferência.
            </DialogDescription>
          </DialogHeader>

          {/* Live Preview Banner */}
          <div
            data-perfil-peca="previa-da-capa"
            className="relative mb-2 mt-3 h-20 w-full overflow-hidden rounded-2xl border border-border"
          >
            <ImagemComFallback
              src={profile?.cover_url || CAPA_PADRAO_URL}
              alt="Capa de Perfil"
              className="size-full object-cover"
              fallback={
                profile?.cover_url && profile.cover_url !== CAPA_PADRAO_URL ? (
                  <img
                    src={CAPA_PADRAO_URL}
                    alt="Capa de Perfil"
                    className="size-full object-cover"
                  />
                ) : (
                  <div aria-hidden="true" className="size-full bg-muted" />
                )
              }
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-black/30" />
            <div className="absolute inset-0 flex flex-col justify-between p-2.5">
              <span className="self-start rounded-md bg-black/40 px-2 py-0.5 text-xs font-medium text-white backdrop-blur-md">
                Pré-visualização Real
              </span>
              <div className="mt-auto flex items-center gap-2 self-start">
                <div className="flex size-6 items-center justify-center overflow-hidden rounded-lg border border-white/20 bg-white/10 backdrop-blur-sm">
                  {profile?.avatar_url ? (
                    <ImagemComFallback
                      src={profile.avatar_url}
                      alt="Avatar"
                      className="size-full object-cover"
                      fallback={
                        <User
                          aria-hidden="true"
                          className="size-3 text-white/85"
                        />
                      }
                    />
                  ) : (
                    <User className="size-3 text-white/85" />
                  )}
                </div>
                <p className="max-w-[160px] truncate text-xs font-semibold leading-none text-white">
                  {profileName}
                </p>
              </div>
            </div>
          </div>

          {/* Tabs navigation */}
          <div className="my-3.5 flex rounded-xl bg-muted p-1">
            <button
              type="button"
              aria-pressed={coverModalTab === "presets"}
              onClick={() => {
                setCoverModalTab("presets");
                haptic.light();
              }}
              className={`min-h-11 flex-1 rounded-lg text-sm font-semibold transition-colors ${
                coverModalTab === "presets"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Gradientes
            </button>
            <button
              type="button"
              aria-pressed={coverModalTab === "upload"}
              onClick={() => {
                setCoverModalTab("upload");
                haptic.light();
              }}
              className={`min-h-11 flex-1 rounded-lg text-sm font-semibold transition-colors ${
                coverModalTab === "upload"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Enviar Foto
            </button>
          </div>

          <div className="flex min-h-[160px] flex-col justify-between">
            {coverModalTab === "presets" ? (
              <div className="max-h-[220px] overflow-y-auto">
                <div className="grid grid-cols-3 gap-2 p-1">
                  {PREDEFINED_COVERS.map((cover) => {
                    const svgPreview = getPredefinedCoverSvg(
                      cover.start,
                      cover.end,
                      cover.patternType,
                    );
                    const isSelected = profile?.cover_url === svgPreview;
                    const isDefault =
                      !profile?.cover_url && cover.id === "sunset";

                    return (
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        key={cover.id}
                        aria-pressed={isSelected || isDefault}
                        onClick={() => handleSelectPredefinedCover(cover)}
                        disabled={isUpdatingCover}
                        className={`relative flex aspect-[16/10] flex-col justify-end overflow-hidden rounded-xl border-2 border-solid p-1.5 transition-colors ${
                          isSelected || isDefault
                            ? "border-foreground"
                            : "border-border hover:border-foreground/40"
                        }`}
                        title={cover.label}
                      >
                        <img
                          src={svgPreview}
                          alt={cover.label}
                          className="absolute inset-0 size-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />

                        <span className="relative z-10 w-full truncate text-xs font-semibold text-white">
                          {cover.label}
                        </span>

                        {(isSelected || isDefault) && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/10">
                            <div className="flex size-6 items-center justify-center rounded-full bg-foreground text-background">
                              <Check className="size-3.5" />
                            </div>
                          </div>
                        )}
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center py-2">
                <label
                  htmlFor="cover_file_input_profile"
                  className="relative w-full rounded-[18px] focus-within:ring-2 focus-within:ring-ring"
                >
                  <span className="sr-only">Fazer upload de foto de capa</span>
                  <input
                    id="cover_file_input_profile"
                    type="file"
                    accept="image/*"
                    onChange={handleCoverUpload}
                    disabled={isUpdatingCover}
                    className="sr-only"
                  />
                  <motion.div
                    whileTap={{ scale: 0.99 }}
                    className="flex cursor-pointer flex-col items-center justify-center space-y-3 rounded-[18px] border-2 border-dashed border-border bg-muted/30 p-6 text-center transition-colors hover:border-foreground/40"
                  >
                    <div className="flex size-10 items-center justify-center rounded-[14px] border border-solid border-border bg-background text-foreground">
                      <UploadCloud className="size-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">
                        Escolher Imagem do Dispositivo
                      </p>
                      <p className="px-4 text-xs leading-normal text-muted-foreground">
                        Formatos aceitos: JPEG e PNG. A imagem será ajustada
                        para a proporção ideal.
                      </p>
                    </div>
                  </motion.div>
                </label>
              </div>
            )}

            <div className="mt-4 flex gap-2 border-t border-border pt-4">
              {profile?.cover_url && (
                <motion.div whileTap={{ scale: 0.97 }} className="flex-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRemoveCover}
                    disabled={isUpdatingCover}
                    className="flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-solid border-red-300 bg-background text-sm font-semibold text-red-600 shadow-none transition-colors hover:bg-muted dark:text-red-400"
                  >
                    <Trash2 className="size-4" />
                    Remover
                  </Button>
                </motion.div>
              )}
              <motion.div whileTap={{ scale: 0.97 }} className="flex-1">
                <Button
                  type="button"
                  onClick={() => {
                    setIsCoverModalOpen(false);
                    haptic.light();
                  }}
                  disabled={isUpdatingCover}
                  className="flex h-11 w-full items-center justify-center rounded-2xl bg-foreground text-sm font-semibold text-background transition-colors hover:bg-foreground/90"
                >
                  {isUpdatingCover ? (
                    <>
                      <Loader2 className="mr-1.5 size-4 animate-spin" />
                      Salvando...
                    </>
                  ) : (
                    "Fechar"
                  )}
                </Button>
              </motion.div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
