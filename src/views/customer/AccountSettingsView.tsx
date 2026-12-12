import { PrivacidadeEMeusDados } from "@/components/account/PrivacidadeEMeusDados";
import { Button } from "@/components/ui/button";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { marcarOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { cpfValido, formatarCpf, somenteDigitosDoCpf } from "@/lib/cpf";
import {
  gravarCpfDaConta,
  gravarPerfilDaConta,
  lerCpfDaConta,
  mensagemFalhaCpf,
} from "@/lib/cpf-da-conta";
import { descartarPendenteDaConta } from "@/lib/cpf-pendente-do-cadastro";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { passkeyLigadoNestaLoja } from "@/lib/passkey-login";
import { comTipoDaExtensao, ehImagem } from "@/lib/recusa-de-foto";
import { supabase } from "@/lib/supabase";
import {
  MENSAGEM_TELEFONE_ESTRANGEIRO,
  celularBrasileiroCompleto,
  digitosDoTelefoneDoCampo,
  telefoneEstrangeiroNaEntrada,
} from "@/lib/telefone-br";
import {
  MENSAGEM_SENHA_LONGA,
  senhaPassaDoTetoDoServidor,
} from "@/lib/teto-da-senha";
import {
  PREDEFINED_AVATARS,
  compressImage,
  getPredefinedAvatarSvg,
  mensagemDaFalhaDeImagem,
} from "@/utils/avatars";
import { PrazoEsgotado, comPrazo } from "@/utils/com-prazo";
import {
  CAPA_PADRAO_URL,
  PREDEFINED_COVERS,
  compressCoverImage,
  getPredefinedCoverSvg,
} from "@/utils/covers";
import { haptic } from "@/utils/haptic";
import {
  formatarWhatsAppDigitando,
  formatarWhatsAppParaExibicao,
} from "@/utils/telefone";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  Trash2,
  UploadCloud,
  User,
} from "lucide-react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import "./perfil-desktop.css";
import "./conta-desktop.css";

const SecaoPasskey = lazy(() =>
  import("@/components/account/SecaoPasskey").then((m) => ({
    default: m.SecaoPasskey,
  })),
);

// Linguagem "Tinta" (redesenho de 23/10/2026): cor só pelas variáveis do tema.
const ROTULO_MONO =
  "font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground";
const ROTULO_CAMPO = "block text-[13px] font-semibold text-foreground";
// A mesma frase no aviso (toast) e embaixo do campo WhatsApp.
const MENSAGEM_WHATSAPP_INVALIDO =
  "Informe DDD + 9 + 8 dígitos, por exemplo (34) 99999-8888.";
// 16 px no celular (abaixo disso o iPhone dá zoom ao focar o campo).
const CAMPO =
  "h-[52px] rounded-[14px] border border-input bg-muted/40 px-3.5 text-base font-medium text-foreground shadow-none transition-colors placeholder:text-muted-foreground/60 focus-visible:bg-background disabled:cursor-not-allowed disabled:opacity-60 md:text-[15px] dark:bg-muted dark:placeholder:text-muted-foreground dark:focus-visible:bg-card";

// `preservarDigitado`: releitura automática depois de um salvamento sem
// resposta. Campo que a pessoa mexeu depois do clique fica como ela deixou (e
// continua rascunho); só o banco manda no resto.
// `limparAvisoIncerto`: conferência pedida pela pessoa ("Conferir dados de
// novo") — quando der certo, limpa o aviso de salvamento incerto.
type OpcoesDeCarga = {
  preservarDigitado?: boolean;
  limparAvisoIncerto?: boolean;
};

// Iniciais do cartão de identidade (primeira e última palavra do nome).
function iniciaisDoNome(nome: string): string {
  const palavras = nome.trim().split(/\s+/).filter(Boolean);
  if (palavras.length === 0) return "";
  const primeira = Array.from(palavras[0])[0] ?? "";
  const ultima =
    palavras.length > 1
      ? (Array.from(palavras[palavras.length - 1])[0] ?? "")
      : "";
  return (primeira + ultima).toLocaleUpperCase("pt-BR");
}

// Limpa "+55" e zero de tronco como o checkout. Se mesmo limpo passar de 11
// dígitos, devolve o texto cru (o Salvar recusa), para não inventar número.
function mascararWhatsappDaConta(novo: string, anterior: string): string {
  // Como no checkout, conserva o código do país enquanto é digitado.
  const texto = novo.trim();
  if (/^\+5{0,2}$/.test(texto)) return texto;
  // Com parênteses, (55) é DDD também em colagens com dígitos a mais.
  const digitos = texto.startsWith("(55)")
    ? texto.replace(/\D/g, "")
    : digitosDoTelefoneDoCampo(novo, anterior);
  // Sem dígitos, conserva o texto para o Salvar não confundir com exclusão.
  return digitos.length === 0 || digitos.length > 11
    ? novo
    : formatarWhatsAppDigitando(digitos);
}

export function AccountSettingsView() {
  const { user, profile, fetchProfile, updateProfile, updatePassword } =
    useAuth();
  const contaAtualIdRef = useRef<string | null>(user?.id ?? null);
  // A identidade muda a cada edição. Uma resposta tardia só pode liberar
  // o rascunho que realmente foi enviado naquela tentativa.
  // No rascunho, null nos dígitos é texto inválido; "" é exclusão.
  const rascunhoCpfRef = useRef<{
    contaId: string;
    digitos: string | null;
  } | null>(null);
  useEffect(() => {
    contaAtualIdRef.current = user?.id ?? null;
    return () => {
      // A continuação antiga também perde a dona quando a tela desmonta.
      contaAtualIdRef.current = null;
      rascunhoCpfRef.current = null;
    };
  }, [user?.id]);
  const [loading, setLoading] = useState(false);
  const salvandoRef = useRef(false);
  const contaComCpfNoEnvioRef = useRef<string | null>(null);
  const rodadaSalvarRef = useRef(0);
  const releituraPendenteRef = useRef<{
    contaId: string;
    rodada: number;
    relerCampos: boolean;
  } | null>(null);
  const [prefixoSalvamentoIncerto, setPrefixoSalvamentoIncerto] = useState<
    string | null
  >(null);
  const avisoIncertoRodadaRef = useRef(0);
  const [avisoDeReleitura, setAvisoDeReleitura] = useState<{
    contaId: string;
    atualizando: boolean;
  } | null>(null);
  const cargaRef = useRef(0);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passkeyLigado, setPasskeyLigado] = useState(false);
  useEffect(() => {
    if (!user) {
      setPasskeyLigado(false);
      return;
    }
    let ativa = true;
    void passkeyLigadoNestaLoja().then((ligado) => {
      if (ativa) setPasskeyLigado(ligado);
    });
    return () => {
      ativa = false;
    };
  }, [user]);
  const atualizandoSenhaRef = useRef(false);
  const [activeTab, setActiveTab] = useState<"profile" | "security">("profile");
  // "Privacidade e meus dados" é uma seção desta tela (sem rota): trocar de
  // seção não desmonta o componente, então nome, WhatsApp, CPF, senha e a aba
  // escolhida continuam onde estavam quando a pessoa volta.
  const [secao, setSecao] = useState<"conta" | "privacidade">("conta");
  const raizRef = useRef<HTMLDivElement>(null);
  const secaoPrivacidadeRef = useRef<HTMLDivElement>(null);
  const linhaPrivacidadeRef = useRef<HTMLButtonElement>(null);
  const secaoAnteriorRef = useRef(secao);
  const rolagemAntesRef = useRef(0);
  // Trocar de seção troca o conteúdo debaixo dos dedos: o botão clicado some e
  // o foco cairia no <body>, e a tela ficaria rolada no ponto do link. Aqui o
  // foco vai ao título da seção nova (ou volta à linha de onde a pessoa saiu) e
  // o contêiner de rolagem (<main id="conteudo">) sobe ao topo, voltando depois
  // para onde estava. Só reage à TROCA: montar a tela não mexe em nada.
  useEffect(() => {
    if (secaoAnteriorRef.current === secao) return;
    secaoAnteriorRef.current = secao;
    const rolagem = raizRef.current?.closest("main");
    if (secao === "privacidade") {
      if (rolagem) rolagem.scrollTop = 0;
      const alvo =
        document.getElementById("privacidade-titulo") ??
        secaoPrivacidadeRef.current;
      if (alvo) {
        if (!alvo.hasAttribute("tabindex")) alvo.setAttribute("tabindex", "-1");
        alvo.focus({ preventScroll: true });
      }
    } else {
      if (rolagem) rolagem.scrollTop = rolagemAntesRef.current;
      linhaPrivacidadeRef.current?.focus({ preventScroll: true });
    }
  }, [secao]);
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

  // O Voltar do celular fecha só a janela de foto, a de capa ou a seção
  // "Privacidade" (cada uma com a sua entrada de histórico); a Conta fica.
  useVoltarFechaAFolha(isAvatarModalOpen, () => setIsAvatarModalOpen(false));
  useVoltarFechaAFolha(isCoverModalOpen, () => setIsCoverModalOpen(false));
  useVoltarFechaAFolha(secao === "privacidade", () => setSecao("conta"));

  useEffect(() => {
    // O envio antigo não pode prender os controles da conta que entrou.
    atualizandoAvatarRef.current = false;
    atualizandoCapaRef.current = false;
    setIsUpdatingAvatar(false);
    setIsUpdatingCover(false);
    setAvisoDeReleitura(null);
    setPrefixoSalvamentoIncerto(null);
  }, [user?.id]);

  const openAvatarModal = () => {
    setModalTab("avatars");
    setIsAvatarModalOpen(true);
    haptic.light();
  };

  const aguardarImagem = async (
    operacao: Promise<boolean>,
    contaDonaId: string | null,
  ) => {
    try {
      return await comPrazo(operacao, 20_000, undefined, () =>
        relerDepoisDoPrazo(contaDonaId, false),
      );
    } catch (erro) {
      if (!(erro instanceof PrazoEsgotado)) throw erro;
      relerDepoisDoPrazo(contaDonaId, false);
      return false;
    }
  };

  const handleSelectPredefinedAvatar = async (avatar: any) => {
    if (atualizandoAvatarRef.current) return;
    atualizandoAvatarRef.current = true;
    const contaDonaId = contaAtualIdRef.current;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;
    setIsUpdatingAvatar(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("foto-de-perfil");
    try {
      const svgUrl = getPredefinedAvatarSvg(
        avatar.emoji,
        avatar.start,
        avatar.end,
      );
      const success = await aguardarImagem(
        updateProfile({ avatar_url: svgUrl }),
        contaDonaId,
      );
      if (!contaAindaEhDona()) return;
      if (success) {
        toast.success("Avatar atualizado com sucesso!");
        setIsAvatarModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaEhDona()) return;
      console.error("Error setting avatar:", error);
      toast.error("Erro ao salvar avatar.");
    } finally {
      desmarcar();
      if (contaAindaEhDona()) {
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      }
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!user) return;
    const contaDonaId = user.id;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;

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
    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        if (!contaAindaEhDona()) return;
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
          if (!contaAindaEhDona()) return;
          const success = await aguardarImagem(
            updateProfile({ avatar_url: compressed }, contaDonaId),
            contaDonaId,
          );
          if (!contaAindaEhDona()) return;
          if (success) {
            toast.success("Foto de perfil atualizada!");
            setIsAvatarModalOpen(false);
          }
        } catch (error) {
          if (!contaAindaEhDona()) return;
          console.error("Error uploading photo:", error);
          toast.error(
            mensagemDaFalhaDeImagem(error, "Erro ao processar foto."),
          );
        } finally {
          desmarcar();
          if (contaAindaEhDona()) {
            atualizandoAvatarRef.current = false;
            setIsUpdatingAvatar(false);
          }
        }
      };
      reader.onerror = () => {
        if (!contaAindaEhDona()) return;
        toast.error("Erro ao ler o arquivo.");
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      };
      reader.onabort = () => {
        if (!contaAindaEhDona()) return;
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      };
      reader.readAsDataURL(comTipoDaExtensao(file));
    } catch (error) {
      if (!contaAindaEhDona()) return;
      console.error("Error uploading photo:", error);
      toast.error("Erro ao processar foto.");
      atualizandoAvatarRef.current = false;
      setIsUpdatingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!user || atualizandoAvatarRef.current) return;
    const contaDonaId = user.id;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;

    atualizandoAvatarRef.current = true;
    setIsUpdatingAvatar(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("foto-de-perfil");
    try {
      const success = await aguardarImagem(
        updateProfile({ avatar_url: "REMOVE" }),
        contaDonaId,
      );
      if (!contaAindaEhDona()) return;
      if (success) {
        toast.success("Foto de perfil removida.");
        setIsAvatarModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaEhDona()) return;
      console.error("Error removing avatar:", error);
      toast.error("Erro ao remover avatar.");
    } finally {
      desmarcar();
      if (contaAindaEhDona()) {
        atualizandoAvatarRef.current = false;
        setIsUpdatingAvatar(false);
      }
    }
  };

  const handleSelectPredefinedCover = async (cover: any) => {
    if (atualizandoCapaRef.current) return;
    atualizandoCapaRef.current = true;
    const contaDonaId = contaAtualIdRef.current;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;
    setIsUpdatingCover(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("capa-de-perfil");
    try {
      const svgUrl = getPredefinedCoverSvg(
        cover.start,
        cover.end,
        cover.patternType,
      );
      const success = await aguardarImagem(
        updateProfile({ cover_url: svgUrl }),
        contaDonaId,
      );
      if (!contaAindaEhDona()) return;
      if (success) {
        toast.success("Capa de perfil atualizada!");
        setIsCoverModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaEhDona()) return;
      console.error("Error setting cover:", error);
      toast.error("Erro ao salvar capa.");
    } finally {
      desmarcar();
      if (contaAindaEhDona()) {
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      }
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!user) return;
    const contaDonaId = user.id;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;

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
    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        if (!contaAindaEhDona()) return;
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
          if (!contaAindaEhDona()) return;
          const success = await aguardarImagem(
            updateProfile({ cover_url: compressed }, contaDonaId),
            contaDonaId,
          );
          if (!contaAindaEhDona()) return;
          if (success) {
            toast.success("Capa de perfil personalizada atualizada!");
            setIsCoverModalOpen(false);
          }
        } catch (error) {
          if (!contaAindaEhDona()) return;
          console.error("Error uploading cover:", error);
          toast.error(
            mensagemDaFalhaDeImagem(error, "Erro ao processar imagem."),
          );
        } finally {
          desmarcar();
          if (contaAindaEhDona()) {
            atualizandoCapaRef.current = false;
            setIsUpdatingCover(false);
          }
        }
      };
      reader.onerror = () => {
        if (!contaAindaEhDona()) return;
        toast.error("Erro ao ler arquivo.");
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      };
      reader.onabort = () => {
        if (!contaAindaEhDona()) return;
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      };
      reader.readAsDataURL(comTipoDaExtensao(file));
    } catch (error) {
      if (!contaAindaEhDona()) return;
      console.error("Error uploading cover:", error);
      toast.error("Erro ao processar imagem.");
      atualizandoCapaRef.current = false;
      setIsUpdatingCover(false);
    }
  };

  const handleRemoveCover = async () => {
    if (!user || atualizandoCapaRef.current) return;
    const contaDonaId = user.id;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;

    atualizandoCapaRef.current = true;
    setIsUpdatingCover(true);
    haptic.light();
    const desmarcar = marcarOperacaoSensivel("capa-de-perfil");
    try {
      const success = await aguardarImagem(
        updateProfile({ cover_url: "REMOVE" }),
        contaDonaId,
      );
      if (!contaAindaEhDona()) return;
      if (success) {
        toast.success("Capa de perfil removida.");
        setIsCoverModalOpen(false);
      }
    } catch (error) {
      if (!contaAindaEhDona()) return;
      console.error("Error removing cover:", error);
      toast.error("Erro ao remover capa.");
    } finally {
      desmarcar();
      if (contaAindaEhDona()) {
        atualizandoCapaRef.current = false;
        setIsUpdatingCover(false);
      }
    }
  };

  const [profileData, setProfileData] = useState({
    name: "",
    phone: "",
    email: "",
  });
  const [profileDataOriginal, setProfileDataOriginal] = useState(profileData);
  // O telefone que a tela mostra AGORA: o salvamento lê por aqui, depois dos
  // `await`, se a pessoa digitou outro número enquanto o envio estava no ar.
  const telefoneAtualRef = useRef(profileData.phone);
  useEffect(() => {
    telefoneAtualRef.current = profileData.phone;
  });

  // CONTA-01: a carga do perfil tem três estados OBSERVÁVEIS, não só
  // "chegou dado válido". Antes desta correção o `useEffect` abaixo só
  // tratava `if (data && !error)`, sem nenhum `else` — em falha de rede o
  // formulário renderizava vazio como se o cadastro estivesse vazio de
  // verdade, com o botão Salvar já clicável, e salvar apagava o nome e o
  // WhatsApp reais (o `COALESCE` do banco não protege contra string vazia).
  const [profileLoadState, setProfileLoadState] = useState<
    "loading" | "loaded" | "error"
  >("loading");

  // CONTA-07 (auditoria de 26/08/2026) — a fonte da verdade do WhatsApp
  // enquanto a pessoa não mexeu no campo é O BANCO, nunca o valor mostrado
  // na tela. `formatarWhatsApp` (@/utils/telefone) TRUNCA para 11 dígitos de
  // propósito — é a mesma regra que o rastreio de pedido exige — então um
  // WhatsApp de 13 dígitos (ex.: "+55 34 99999-8888" cadastrado sem o app
  // barrar) virava, só de CARREGAR a tela, um número de 11 dígitos válido
  // pela validação — e se a pessoa salvasse só o nome, o número mutilado
  // regravava por cima do real, com "sucesso". Este flag marca se a PESSOA
  // editou o campo; só então `profileData.phone` (mascarado, já truncado) é
  // o valor correto para mandar à RPC.
  //
  // CONTA-08 (mesma auditoria) — a gravação parar de mentir não bastava: a
  // EXIBIÇÃO na carga usava a mesma `formatarWhatsApp` truncada, então a
  // pessoa que só queria CONFERIR o WhatsApp via um número de 11 dígitos
  // que não era o gravado, sem nenhum sinal de que aquilo estava truncado.
  // `carregarPerfil` (abaixo) usa `formatarWhatsAppParaExibicao`, que só
  // mascara quando o valor gravado cabe na máscara.
  const [whatsappEditado, setWhatsappEditado] = useState(false);

  // O CPF MORA NA CONTA (23/09/2026): campo OPCIONAL, fora de
  // `profileData` de propósito — pedido do dono é "estado só em memória do
  // componente (não no AuthContext profile)": `profile` do AuthContext é
  // global (várias telas leem), e o CPF é sensível o bastante para não
  // precisar viajar por um contexto que ninguém mais consome. `cpfOriginal`
  // guarda os DÍGITOS que a conta já tinha (para "só grava se mudou" e para
  // "limpar" funcionar: campo vazio ≠ original com dígitos É uma mudança).
  const [cpf, setCpf] = useState("");
  const [cpfOriginal, setCpfOriginal] = useState("");
  const [cpfErro, setCpfErro] = useState(false);

  // O que a tela mostrou por último SEM digitação da pessoa: o cadastro que a
  // leitura trouxe do banco, ou o que foi enviado no clique de Salvar. As
  // releituras automáticas (depois de um salvamento sem resposta) usam isto
  // para separar o que a pessoa digitou DEPOIS do clique — os campos seguem
  // editáveis enquanto o envio espera — do que ela não tocou: só este último
  // recebe o valor do banco, como o caminho de sucesso já faz.
  const ultimoMostradoRef = useRef<{
    name: string;
    phone: string;
  } | null>(null);

  // Nome em branco não salva (14/10/2026): o `COALESCE(p_full_name, full_name)`
  // do banco só protege contra NULL — '' passa e apagava o nome público dela
  // com "sucesso". A recusa mora aqui, junto do campo.
  const [nomeErro, setNomeErro] = useState(false);

  // WhatsApp inválido: marca o campo, mostra a frase embaixo e foca nele (como
  // o Nome acima), além do toast. Limpa assim que a pessoa volta a digitar.
  const [whatsappErro, setWhatsappErro] = useState<string | null>(null);

  const [passwordData, setPasswordData] = useState({
    newPassword: "",
    confirmPassword: "",
  });

  const digitosCpfAtual = somenteDigitosDoCpf(cpf);
  const edicaoPendente =
    (profileLoadState === "loaded" &&
      (profileData.name !== profileDataOriginal.name ||
        profileData.phone !== profileDataOriginal.phone)) ||
    digitosCpfAtual !== cpfOriginal ||
    (cpf !== "" && digitosCpfAtual === "") ||
    passwordData.newPassword !== "" ||
    passwordData.confirmPassword !== "";
  const recargaBloqueada = edicaoPendente || loading || updatingPassword;

  // A atualização espera o rascunho ou o salvamento; sair da tela libera a marca.
  useEffect(() => {
    if (!recargaBloqueada) return;
    return marcarOperacaoSensivel("edicao-da-conta");
  }, [recargaBloqueada]);

  const userId = user?.id;
  const userEmail = user?.email;
  // O e-mail da sessão pode mudar com a MESMA conta aberta (a loja corrige o
  // cadastro): ele não pode recriar `carregarPerfil`, senão a releitura do
  // cadastro apagaria nome, WhatsApp e CPF que a cliente já digitou. A carga lê
  // por aqui, e o efeito logo abaixo só atualiza o campo de e-mail.
  const emailDaSessaoRef = useRef(userEmail);
  useEffect(() => {
    emailDaSessaoRef.current = userEmail;
  });
  const carregarPerfil = useCallback(
    async (opcoes?: OpcoesDeCarga) => {
      if (!userId) return;
      const rodada = ++cargaRef.current;
      const rodadaDoAvisoIncerto = avisoIncertoRodadaRef.current;
      const atual = () =>
        rodada === cargaRef.current && contaAtualIdRef.current === userId;
      setProfileLoadState("loading");
      try {
        const { data, error } = await comPrazo(
          Promise.resolve((supabase as any).rpc("get_my_complete_profile")),
          15_000,
        );
        if (!atual()) return;

        if (error || !data) {
          console.error("Error fetching profile:", error);
          setProfileLoadState("error");
          return;
        }

        const profile = (data as any)[0];
        if (!profile) {
          setProfileLoadState("error");
          return;
        }

        const dadosCarregados = {
          name: profile.full_name || "",
          phone: formatarWhatsAppParaExibicao(profile.whatsapp || ""),
          email: emailDaSessaoRef.current || "",
        };
        // Só a releitura automática preserva o digitado depois do clique.
        const base = opcoes?.preservarDigitado
          ? ultimoMostradoRef.current
          : null;
        const telefonePreservado =
          !!base && telefoneAtualRef.current !== base.phone;
        setProfileData((p) => ({
          ...dadosCarregados,
          name: base && p.name !== base.name ? p.name : dadosCarregados.name,
          phone: telefonePreservado ? p.phone : dadosCarregados.phone,
        }));
        setProfileDataOriginal(dadosCarregados);
        // Toda carga é um cadastro "não editado" de novo — inclusive ao
        // tentar de novo depois de um erro. Exceto o número que a pessoa digitou
        // depois do clique: ele ainda não foi enviado e segue como "editado".
        if (!telefonePreservado) setWhatsappEditado(false);

        // CPF é lido À PARTE, por RPC própria (`get_my_cpf`) e em try/catch
        // PRÓPRIO — nunca no mesmo bloco do perfil principal: uma resposta
        // inesperada aqui (rede, formato) não pode reprovar a carga de
        // nome/WhatsApp, que já chegou com sucesso. `lerCpfDaConta` já é
        // best-effort (nunca lança), mas o `typeof` abaixo é a mesma cautela
        // para o formato do valor.
        //
        // Consulta do CPF que FALHA (prazo, rede, recusa) não é "conta sem CPF":
        // tratá-la como vazio mostrava o campo em branco e liberado, e o Salvar
        // comparava o CPF com esse vazio inventado (mostrava sucesso sem gravar
        // CPF, ou deixava digitar por cima do real sem a pessoa saber). Falha
        // vira o mesmo estado de erro do prazo esgotado: formulário travado,
        // aviso e "Tentar de novo". Só `ok: true` diz o que a conta tem.
        let digitosCpf: string;
        try {
          const resultadoCpf = await lerCpfDaConta();
          if (!atual()) return;
          if (
            !resultadoCpf.ok ||
            (resultadoCpf.cpf !== null && typeof resultadoCpf.cpf !== "string")
          ) {
            setProfileLoadState("error");
            return;
          }
          digitosCpf = resultadoCpf.cpf ?? "";
        } catch (erroCpf) {
          if (!atual()) return;
          console.error("Error fetching CPF:", erroCpf);
          setProfileLoadState("error");
          return;
        }
        // Qualquer releitura pode atualizar o que sabemos do banco, mas só
        // troca o campo se não houver edição ainda sem confirmação desta conta.
        const rascunhoCpf = rascunhoCpfRef.current;
        if (
          rascunhoCpf?.contaId !== userId ||
          rascunhoCpf.digitos === digitosCpf
        ) {
          rascunhoCpfRef.current = null;
          setCpf(formatarCpf(digitosCpf).formatado);
          setCpfErro(false);
        }
        setCpfOriginal(digitosCpf);
        ultimoMostradoRef.current = {
          name: dadosCarregados.name,
          phone: dadosCarregados.phone,
        };

        setProfileLoadState("loaded");
        if (
          opcoes?.limparAvisoIncerto &&
          rodadaDoAvisoIncerto === avisoIncertoRodadaRef.current
        ) {
          setPrefixoSalvamentoIncerto(null);
        }
      } catch {
        if (atual()) setProfileLoadState("error");
      }
    },
    [userId],
  );

  useEffect(() => {
    carregarPerfil();
  }, [carregarPerfil]);

  // E-mail novo da mesma conta: troca só o e-mail, sem tocar no que foi digitado.
  useEffect(() => {
    const email = userEmail || "";
    const comEmail = (p: { name: string; phone: string; email: string }) =>
      p.email === email ? p : { ...p, email };
    setProfileData(comEmail);
    setProfileDataOriginal(comEmail);
  }, [userEmail]);

  const relerDepoisDoPrazo = (
    contaDonaId: string | null,
    relerCampos = true,
    prefixo = "",
  ) => {
    if (contaAtualIdRef.current !== contaDonaId || !contaDonaId) return;
    avisoIncertoRodadaRef.current += 1;
    setPrefixoSalvamentoIncerto(prefixo);
    toast.warning(
      `${prefixo}Não deu para confirmar: o dado pode ter sido salvo. Estamos conferindo sua conta; confira antes de tentar de novo.`,
    );
    // Uma resposta antiga não pode trocar o campo enquanto um novo CPF é salvo.
    // Junta os avisos da mesma rodada numa única conferência, depois do envio.
    if (salvandoRef.current) {
      const pendente = releituraPendenteRef.current;
      const mesmaRodada =
        pendente?.contaId === contaDonaId &&
        pendente.rodada === rodadaSalvarRef.current;
      releituraPendenteRef.current = {
        contaId: contaDonaId,
        rodada: rodadaSalvarRef.current,
        relerCampos: relerCampos || (mesmaRodada && pendente.relerCampos),
      };
      return;
    }
    // Foto/capa não alteram nome, telefone ou CPF: preserva o rascunho deles.
    if (relerCampos) void carregarPerfil({ preservarDigitado: true });
    // O contexto também pode estar aguardando a rede. Nunca prende os controles.
    void comPrazo(Promise.resolve(fetchProfile()), 15_000).catch(() => {});
  };

  const relerPerfilExibido = async () => {
    try {
      return await comPrazo(fetchProfile(), 15_000);
    } catch {
      return false;
    }
  };

  const tentarAtualizarPerfilExibido = async (contaId: string) => {
    if (contaAtualIdRef.current !== contaId || salvandoRef.current) return;
    const rodada = rodadaSalvarRef.current;
    setAvisoDeReleitura({ contaId, atualizando: true });
    const releu = await relerPerfilExibido();
    if (
      contaAtualIdRef.current !== contaId ||
      rodadaSalvarRef.current !== rodada
    ) {
      return;
    }
    setAvisoDeReleitura(releu ? null : { contaId, atualizando: false });
  };

  const handleUpdateProfile = async () => {
    if (!user || salvandoRef.current) return;
    const contaDonaId = user.id;
    const contaAindaEhDona = () => contaAtualIdRef.current === contaDonaId;

    // Camada 2 de defesa do CONTA-01: mesmo que o botão tivesse sido
    // clicado com a carga ainda não terminada (bug futuro na trava de UI
    // abaixo, ou o `disabled` sendo contornado por fora), esta função se
    // recusa a mandar `profileData` derivado de uma carga que não
    // aconteceu — nunca sobrescreve o cadastro real com o estado inicial
    // vazio.
    if (profileLoadState !== "loaded") {
      toast.error("Aguarde os dados carregarem antes de salvar.", {
        description: "Ainda não conseguimos confirmar seus dados atuais.",
      });
      return;
    }

    // O nome é aparado antes de tudo: só espaços conta como vazio, e o que vai
    // para o banco nunca leva espaço nas pontas. Vazio é recusado aqui — a RPC
    // não é chamada e o aviso de sucesso não aparece. Nome só de caracteres
    // invisíveis (U+200B, U+2800, U+3164...) também é vazio: o `trim()` não os
    // tira, e o nome ficaria em branco no Perfil e nas avaliações.
    const nomeAparado = profileData.name.trim();
    if (!nomeTemConteudoVisivel(nomeAparado)) {
      setNomeErro(true);
      // Quem rolou a tela até o botão não vê a mensagem inline: o aviso
      // visível e o foco no campo levam a pessoa até ela (mesmo padrão do
      // CPF, que também avisa por toast). Vale para o perfil antigo com
      // nome vazio que só queria trocar o telefone — continua bloqueado,
      // mas agora com aviso.
      toast.error("Informe seu nome");
      document.getElementById("full_name")?.focus();
      return;
    }
    setNomeErro(false);

    // A validação só se aplica ao que a PESSOA digitou. Um WhatsApp inválido
    // que já estava salvo (dado legado) não pode travar a troca do nome —
    // ele nem vai ser reenviado (ver `p_whatsapp` abaixo). A régua é a do
    // checkout (celular completo), que puxa este número já preenchido.
    //
    // "Editado" é campo TOCADO; o que vai (e o que se valida) é o campo que
    // MUDOU: por dígitos, contra o número com que a tela abriu ou foi salva por
    // último. Quem mexe no telefone e o devolve ao mesmo número não o reenvia —
    // outro aparelho pode ter gravado um telefone novo nesse meio tempo.
    const telefoneComparavel = profileData.phone.replace(/[^\d+]/g, "");
    const whatsappMudou =
      whatsappEditado &&
      telefoneComparavel !== profileDataOriginal.phone.replace(/[^\d+]/g, "");
    if (
      whatsappEditado &&
      profileData.phone !== "" &&
      (whatsappMudou || telefoneComparavel === "")
    ) {
      const digitosWhatsapp = profileData.phone.replace(/\D/g, "");
      // A máscara já tirou o código do país. Não deixe a validação
      // reinterpretar um DDD 55 que ganhou dígitos demais.
      if (
        digitosWhatsapp.length !== 11 ||
        !celularBrasileiroCompleto(digitosWhatsapp)
      ) {
        setWhatsappErro(MENSAGEM_WHATSAPP_INVALIDO);
        toast.error("WhatsApp inválido", {
          description: MENSAGEM_WHATSAPP_INVALIDO,
        });
        document.getElementById("phone")?.focus();
        return;
      }
    }
    setWhatsappErro(null);

    // CPF é OPCIONAL: campo vazio nunca bloqueia. Preenchido e inválido
    // marca erro NO CAMPO — mesma régua (`cpfValido`) do cadastro e do
    // checkout — e não chega a chamar a RPC.
    if (cpf !== "" && !cpfValido(digitosCpfAtual)) {
      setCpfErro(true);
      toast.error("CPF inválido", {
        description: "Confira os números ou deixe o campo em branco.",
      });
      return;
    }
    setCpfErro(false);
    // "Só grava se mudou" (pedido do dono): campo vazio quando a conta já
    // tinha CPF TAMBÉM é uma mudança — é o caminho de limpar.
    const cpfMudou =
      rascunhoCpfRef.current?.contaId === contaDonaId &&
      digitosCpfAtual !== cpfOriginal;

    // Como o WhatsApp e o CPF, o nome só vai quando ELA o editou: os dados são
    // lidos uma vez ao abrir a tela, e outro aparelho pode ter trocado o nome
    // desde então -- reenviar o do formulário o devolveria ao antigo.
    const nomeMudou = nomeAparado !== profileDataOriginal.name.trim();

    const perfilEnviado = profileData;
    const rascunhoCpfEnviado = rascunhoCpfRef.current;
    ultimoMostradoRef.current = {
      name: profileData.name,
      phone: profileData.phone,
    };
    const rodadaSalvar = ++rodadaSalvarRef.current;
    // A leitura que já estava no ar também perde a vez para o novo salvamento.
    ++cargaRef.current;
    salvandoRef.current = true;
    // O clique já fixa o CPF que a segunda chamada vai gravar. Protege a
    // volta ao original desde aqui, mas só se este envio inclui CPF.
    contaComCpfNoEnvioRef.current = cpfMudou ? contaDonaId : null;
    let cpfPodeTerSidoGravado = false;
    setLoading(true);
    setPrefixoSalvamentoIncerto(null);
    setAvisoDeReleitura(null);
    const desmarcar = marcarOperacaoSensivel("salvar-conta");
    try {
      // `update_my_profile_secure` faz `whatsapp = COALESCE(p_whatsapp,
      // whatsapp)` (SECURITY DEFINER, supabase/migrations) — mandar `null`
      // quando o campo não foi editado faz o banco PRESERVAR o valor real
      // que já estava salvo, em vez de regravar por cima com o que a tela
      // mostra (que pode estar truncado/mascarado por `formatarWhatsApp`).
      const resultado = await gravarPerfilDaConta(
        {
          p_full_name: nomeMudou ? nomeAparado : null,
          p_whatsapp: whatsappMudou ? perfilEnviado.phone : null,
        },
        contaDonaId,
        () => relerDepoisDoPrazo(contaDonaId),
      );

      if (!contaAindaEhDona()) return;
      if (!resultado.ok) {
        if (resultado.motivo === "prazo_esgotado") {
          relerDepoisDoPrazo(contaDonaId);
          return;
        }
        if (resultado.motivo === "conta_trocada") {
          toast.error(mensagemFalhaCpf(resultado.motivo));
          return;
        }
        if (resultado.motivo === "sem_sessao") {
          toast.error(
            "Entre de novo na sua conta para salvar as alterações do perfil.",
          );
          return;
        }
        throw resultado;
      }

      // O nome já foi salvo, mas uma edição feita durante o envio fica na tela.
      setProfileDataOriginal({ ...perfilEnviado, name: nomeAparado });
      // O WhatsApp enviado já está no banco: a marca de "editado" volta a
      // desligada, senão o próximo salvamento (só do nome, por exemplo)
      // mandaria de novo este número, já velho, por cima do que outro
      // aparelho tenha gravado. Se a pessoa digitou outro número durante o
      // envio, a marca fica ligada para ele ir no próximo salvamento.
      if (telefoneAtualRef.current === perfilEnviado.phone) {
        setWhatsappEditado(false);
      }
      setProfileData((p) =>
        p.name === perfilEnviado.name ? { ...p, name: nomeAparado } : p,
      );

      if (cpfMudou) {
        if (!contaAindaEhDona()) return;
        let prefixo = "";
        if (nomeMudou && whatsappMudou) {
          prefixo = "Seu nome e seu WhatsApp foram salvos. ";
        } else if (nomeMudou) {
          prefixo = "Seu nome foi salvo. ";
        } else if (whatsappMudou) {
          prefixo = "Seu WhatsApp foi salvo. ";
        }
        const confirmarRascunhoCpf = () => {
          if (
            contaAindaEhDona() &&
            rascunhoCpfRef.current === rascunhoCpfEnviado
          ) {
            rascunhoCpfRef.current = null;
          }
        };
        const resultadoCpf = await gravarCpfDaConta(
          digitosCpfAtual,
          contaDonaId,
          (confirmou) => {
            if (confirmou) confirmarRascunhoCpf();
            relerDepoisDoPrazo(contaDonaId, true, prefixo);
          },
        );
        contaComCpfNoEnvioRef.current = null;
        cpfPodeTerSidoGravado =
          resultadoCpf.ok || resultadoCpf.motivo === "prazo_esgotado";
        // CPF gravado (ou limpo) AQUI vale mais que o do cadastro: o
        // pendente não pode voltar depois e sobrescrever. Vale mesmo que a
        // sessão tenha virado outra conta — o servidor gravou na conta dona.
        if (resultadoCpf.ok) descartarPendenteDaConta(contaDonaId);
        if (!contaAindaEhDona()) return;
        if (!resultadoCpf.ok) {
          if (resultadoCpf.motivo === "prazo_esgotado") {
            relerDepoisDoPrazo(contaDonaId, true, prefixo);
            return;
          }
          const avisoCpf =
            prefixo && resultadoCpf.motivo === "conta_trocada"
              ? "A conta mudou durante a operação: o CPF não foi salvo. Confira a conta e tente de novo."
              : mensagemFalhaCpf(resultadoCpf.motivo);
          toast.error(prefixo + avisoCpf);
          // O resto do perfil (nome/WhatsApp) JÁ foi salvo com sucesso —
          // não desfaz; só o CPF fica pendente para uma nova tentativa.
          // O nome novo já está no banco: atualiza o Perfil/cabeçalho também
          // (menos se a sessão virou outra conta: o contexto já é dela).
          if (resultadoCpf.motivo !== "conta_trocada")
            await comPrazo(Promise.resolve(fetchProfile()), 15_000);
          return;
        }
        confirmarRascunhoCpf();
        if (rascunhoCpfRef.current?.digitos === digitosCpfAtual) {
          rascunhoCpfRef.current = null;
        }
        if (!rascunhoCpfRef.current) {
          setCpf(formatarCpf(digitosCpfAtual).formatado);
        }
        setCpfOriginal(digitosCpfAtual);
      }

      // A gravação está confirmada; só a atualização da tela pode falhar.
      const releu = await relerPerfilExibido();
      if (!contaAindaEhDona()) return;

      if (releu) {
        toast.success("Perfil atualizado com sucesso");
      } else {
        setAvisoDeReleitura({ contaId: contaDonaId, atualizando: false });
      }
    } catch (error) {
      if (!contaAindaEhDona()) return;
      if (error instanceof PrazoEsgotado) {
        relerDepoisDoPrazo(contaDonaId);
        return;
      }
      console.error("Update error:", error);
      toast.error("Erro ao atualizar perfil");
    } finally {
      desmarcar();
      salvandoRef.current = false;
      contaComCpfNoEnvioRef.current = null;
      // Se o CPF não chegou a ser enviado ou foi recusado, voltar ao valor
      // original cancela a edição. Um CPF diferente segue como rascunho.
      if (
        cpfMudou &&
        !cpfPodeTerSidoGravado &&
        rascunhoCpfRef.current?.contaId === contaDonaId &&
        rascunhoCpfRef.current.digitos === cpfOriginal
      ) {
        rascunhoCpfRef.current = null;
      }
      const releitura = releituraPendenteRef.current;
      releituraPendenteRef.current = null;
      if (contaAindaEhDona()) {
        setLoading(false);
        if (
          releitura?.contaId === contaDonaId &&
          releitura.rodada === rodadaSalvar &&
          rodadaSalvar === rodadaSalvarRef.current
        ) {
          if (releitura.relerCampos) {
            void carregarPerfil({ preservarDigitado: true });
          }
          void comPrazo(Promise.resolve(fetchProfile()), 15_000).catch(
            () => {},
          );
        }
      }
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (atualizandoSenhaRef.current) return;
    if (passwordData.newPassword !== passwordData.confirmPassword) {
      toast.error("As senhas não coincidem");
      return;
    }

    if (passwordData.newPassword.trim() === "") {
      toast.error("A senha não pode ser só espaços. Use letras ou números.");
      return;
    }

    // Mesma regra do GoTrue (8) — ver conserto irmão em AuthView.tsx.
    if (passwordData.newPassword.length < 8) {
      toast.error("A senha deve ter pelo menos 8 caracteres");
      return;
    }

    // E o teto do servidor: mais de 72 BYTES (acento conta 2) volta 400. Aqui
    // o aviso é toast, como o do mínimo logo acima (a tela não tem mensagem
    // fixa embaixo do campo).
    if (senhaPassaDoTetoDoServidor(passwordData.newPassword)) {
      toast.error(MENSAGEM_SENHA_LONGA);
      return;
    }

    atualizandoSenhaRef.current = true;
    setUpdatingPassword(true);
    try {
      // A mensagem por causa (senha fraca, senha repetida, sessão pedindo
      // login de novo etc.) já é traduzida dentro de `updatePassword`
      // (AuthContext.tsx) — inclusive o toast de sucesso e o de erro. Chamar
      // `supabase.auth.updateUser` direto aqui duplicava essa tradução e
      // deixava a mensagem crua do GoTrue (`error.message` em inglês)
      // vazar para quem só quer trocar a senha.
      const success = await updatePassword(passwordData.newPassword);
      if (success) {
        setPasswordData({ newPassword: "", confirmPassword: "" });
      }
    } catch (error) {
      // `updatePassword` (AuthContext.tsx) não tem try/catch próprio em
      // volta de `supabase.auth.updateUser`: se o PUT no GoTrue tiver
      // sucesso — a senha JÁ trocou no servidor — e só a gravação da
      // sessão nova no storage falhar depois (ex.: `QuotaExceededError` do
      // `localStorage`, comum no Safari/iOS com a cota cheia), a promessa
      // REJEITA mesmo assim. Sem este `catch`, a rejeição virava promessa
      // não tratada (React não trata o retorno de um handler de evento) e
      // a pessoa não via nada — nem sucesso, nem erro — com a senha antiga
      // já morta.
      //
      // A frase não pode dizer "não foi possível alterar": mentiria no
      // caso em que a senha já mudou. Ela também não pode mandar "entrar
      // novamente": a pessoa está LOGADA em Conta > Segurança, e sair é o
      // movimento mais arriscado possível nesse estado — além de tirá-la da
      // única tela onde a senha nova, ainda preenchida no formulário,
      // continua visível.
      //
      // A saída verificada: tocar em "Atualizar Senha" de novo, com os
      // campos como estão, resolve a ambiguidade em UMA tentativa, sem sair
      // da conta e sem digitar nada. Confirmado nas duas pontas — doc do
      // Supabase ("A user that is updating their password must use a
      // different password than the one currently used") e
      // @supabase/auth-js@2.110.1 (GoTrueClient.js:2829-2833: erro do
      // servidor lança ANTES de `_saveSession`, então a segunda tentativa
      // não pode cair no mesmo erro de storage) — e `AuthContext.tsx` já
      // traduz `same_password` para "A nova senha precisa ser diferente da
      // senha atual.": se a troca já tinha acontecido, é essa confirmação
      // que a pessoa vê; se não tinha, a troca acontece agora.
      console.error("Erro inesperado ao trocar senha:", error);
      toast.error("Não conseguimos confirmar se a sua senha foi alterada.", {
        description:
          "Toque em Atualizar Senha de novo, sem mudar os campos: se aparecer que a nova senha precisa ser diferente da atual, é porque a troca já deu certo. Se precisar entrar de novo, use a senha nova — e, se ela não funcionar, a antiga.",
        duration: 10000,
      });
    } finally {
      atualizandoSenhaRef.current = false;
      setUpdatingPassword(false);
    }
  };

  if (!user) return null;

  // O cartão mostra o nome JÁ SALVO (não o que está sendo digitado).
  const nomeSalvo = profileDataOriginal.name.trim();
  const iniciais = iniciaisDoNome(nomeSalvo);
  const nomeDoCartao = nomeSalvo || user.email || "";

  return (
    <div
      ref={raizRef}
      data-perfil-desktop="conta"
      className="pb-customer min-h-full bg-background"
    >
      <div
        data-perfil-peca="grade"
        className="mx-auto max-w-md space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:grid lg:max-w-none lg:grid-cols-[280px_1fr] lg:items-start lg:gap-8 lg:space-y-0"
      >
        {secao === "privacidade" ? (
          <div
            ref={secaoPrivacidadeRef}
            data-perfil-peca="privacidade"
            tabIndex={-1}
            className="space-y-4 outline-none lg:col-span-2 lg:mx-auto lg:w-full lg:max-w-2xl"
          >
            <button
              type="button"
              onClick={() => setSecao("conta")}
              aria-label="Voltar para Conta"
              className="-ml-2 inline-flex h-11 items-center gap-1 rounded-xl pl-1 pr-3 text-[15px] font-semibold text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
              Conta
            </button>
            {/* Privacidade e meus dados (LGPD): pedir a exclusão da conta ou a
                correção do e-mail. O app só registra o pedido; a loja atende. */}
            <PrivacidadeEMeusDados
              userId={user.id}
              emailAtual={user.email ?? ""}
            />
          </div>
        ) : (
          <>
            {/* Cabeçalho */}
            <header
              data-perfil-peca="titulo"
              className="space-y-1 lg:col-start-1 lg:row-start-1"
            >
              <p className={ROTULO_MONO}>
                Conta · {activeTab === "profile" ? "Perfil" : "Segurança"}
              </p>
              <h1 className="text-[28px] font-bold leading-8 tracking-tight text-foreground">
                Sua conta
              </h1>
              <p className="text-[15px] text-muted-foreground">
                Perfil e segurança de acesso.
              </p>
            </header>

            {/* Abas: controle segmentado */}
            <div
              role="tablist"
              aria-label="Seções da conta"
              className="flex w-full rounded-[14px] bg-muted p-1 lg:sticky lg:top-24 lg:col-start-1 lg:row-start-2 lg:flex-col lg:self-start"
            >
              {(
                [
                  ["profile", "Perfil"],
                  ["security", "Segurança"],
                ] as const
              ).map(([aba, rotulo]) => (
                <button
                  key={aba}
                  type="button"
                  role="tab"
                  id={`aba-conta-${aba}`}
                  aria-controls={`painel-conta-${aba}`}
                  aria-selected={activeTab === aba}
                  onClick={() => setActiveTab(aba)}
                  className={`flex h-11 flex-1 items-center justify-center rounded-[10px] text-[15px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900/50 lg:flex-none ${
                    activeTab === aba
                      ? "bg-foreground text-background"
                      : "text-foreground/70 hover:text-foreground"
                  }`}
                >
                  {aba === "profile" ? (
                    <User
                      data-conta-icone=""
                      className="hidden"
                      aria-hidden="true"
                    />
                  ) : (
                    <Lock
                      data-conta-icone=""
                      className="hidden"
                      aria-hidden="true"
                    />
                  )}
                  {rotulo}
                </button>
              ))}
            </div>

            {activeTab === "profile" ? (
              <motion.section
                key="profile-tab"
                id="painel-conta-profile"
                role="tabpanel"
                aria-labelledby="aba-conta-profile"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.15 }}
                className="space-y-5 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:min-w-0 lg:rounded-3xl lg:border lg:border-border lg:p-6"
              >
                <h2 data-conta-titulo-painel="" className="hidden">
                  Dados do perfil
                </h2>
                {/* Cartão de identidade: foto e capa se trocam pelos links */}
                <div
                  data-perfil-peca="conta-identidade"
                  className="flex items-center gap-4 rounded-[18px] border border-border bg-muted/30 p-4"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="Alterar foto de perfil"
                    className={`relative flex size-16 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[20px] outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      !profile?.avatar_url && iniciais
                        ? "bg-foreground text-background"
                        : "bg-muted text-muted-foreground"
                    }`}
                    onClick={openAvatarModal}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openAvatarModal();
                      }
                    }}
                  >
                    {profile?.avatar_url ? (
                      <ImagemComFallback
                        src={profile.avatar_url}
                        alt="Sua foto de perfil"
                        className="size-full object-cover"
                        fallback={
                          iniciais ? (
                            <span
                              aria-hidden="true"
                              className="flex size-full items-center justify-center bg-foreground text-xl font-semibold tracking-tight text-background"
                            >
                              {iniciais}
                            </span>
                          ) : (
                            <User className="size-7" aria-hidden="true" />
                          )
                        }
                      />
                    ) : iniciais ? (
                      <span
                        aria-hidden="true"
                        className="text-xl font-semibold tracking-tight"
                      >
                        {iniciais}
                      </span>
                    ) : (
                      <User className="size-7" aria-hidden="true" />
                    )}
                    {isUpdatingAvatar && (
                      <div className="absolute inset-0 flex items-center justify-center bg-background/80">
                        <Loader2 className="size-4 animate-spin text-muted-foreground" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-semibold text-foreground">
                      {nomeDoCartao}
                    </p>
                    <div className="flex flex-wrap gap-x-4">
                      <button
                        type="button"
                        onClick={openAvatarModal}
                        className="min-h-11 text-[13px] font-semibold text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Alterar foto
                      </button>
                      <button
                        type="button"
                        title="Alterar capa de fundo"
                        onClick={() => {
                          setIsCoverModalOpen(true);
                          haptic.light();
                        }}
                        className="min-h-11 text-[13px] font-semibold text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Alterar capa
                      </button>
                    </div>
                  </div>
                </div>

                <form
                  id="form-perfil"
                  noValidate
                  className="space-y-4 lg:max-w-lg"
                  onSubmit={(evento) => {
                    evento.preventDefault();
                    void handleUpdateProfile();
                  }}
                >
                  {prefixoSalvamentoIncerto !== null && (
                    <div
                      role="alert"
                      className="space-y-2 rounded-[14px] border border-border p-4 text-sm"
                    >
                      <p>
                        {prefixoSalvamentoIncerto}
                        Não deu para confirmar: o dado pode ter sido salvo.
                        Confira os dados antes de tentar salvar de novo.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={profileLoadState === "loading" || loading}
                        onClick={() =>
                          void carregarPerfil({ limparAvisoIncerto: true })
                        }
                      >
                        Conferir dados de novo
                      </Button>
                    </div>
                  )}
                  {avisoDeReleitura && avisoDeReleitura.contaId === userId && (
                    <div className="space-y-2 rounded-[14px] border border-border p-4 text-sm">
                      <p role="status">
                        Salvamos, mas ainda não conseguimos atualizar o que
                        aparece aqui.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={loading || avisoDeReleitura.atualizando}
                        onClick={() =>
                          void tentarAtualizarPerfilExibido(
                            avisoDeReleitura.contaId,
                          )
                        }
                      >
                        {avisoDeReleitura.atualizando
                          ? "Atualizando…"
                          : "Atualizar"}
                      </Button>
                    </div>
                  )}
                  {profileLoadState === "loading" && (
                    <div className="flex items-center justify-center gap-2 rounded-[14px] border border-border py-6">
                      <Loader2 className="size-4 animate-spin text-muted-foreground" />
                      <p className="text-[13px] font-semibold text-muted-foreground">
                        Carregando seus dados...
                      </p>
                    </div>
                  )}

                  {profileLoadState === "error" && (
                    <div className="flex flex-col items-center gap-3 rounded-[14px] border border-red-300 p-4 text-center">
                      <AlertTriangle
                        className="size-4 text-red-600 dark:text-red-400"
                        aria-hidden="true"
                      />
                      <p className="text-sm font-semibold text-red-600 dark:text-red-400">
                        Não conseguimos carregar seus dados de perfil.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void carregarPerfil()}
                        className="h-11 rounded-xl border-solid px-4 text-[13px] font-semibold"
                      >
                        Tentar de novo
                      </Button>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="full_name" className={ROTULO_CAMPO}>
                      Nome completo
                    </label>
                    <Input
                      id="full_name"
                      name="full_name"
                      autoComplete="name"
                      maxLength={120}
                      value={profileData.name}
                      disabled={profileLoadState !== "loaded"}
                      onChange={(e) => {
                        setProfileData((p) => ({
                          ...p,
                          name: e.target.value,
                        }));
                        if (nomeErro) setNomeErro(false);
                      }}
                      aria-invalid={nomeErro}
                      aria-describedby={nomeErro ? "full_name-erro" : undefined}
                      className={CAMPO}
                    />
                    {nomeErro && (
                      <p
                        id="full_name-erro"
                        role="alert"
                        className="text-xs font-semibold text-red-600 dark:text-red-400"
                      >
                        Informe seu nome
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="phone" className={ROTULO_CAMPO}>
                      WhatsApp
                    </label>
                    <Input
                      id="phone"
                      name="phone"
                      autoComplete="tel"
                      inputMode="numeric"
                      value={profileData.phone}
                      disabled={profileLoadState !== "loaded"}
                      onChange={(e) => {
                        if (telefoneEstrangeiroNaEntrada(e.target.value)) {
                          setWhatsappErro(MENSAGEM_TELEFONE_ESTRANGEIRO);
                          return;
                        }
                        setWhatsappEditado(true);
                        if (whatsappErro) setWhatsappErro(null);
                        setProfileData((p) => ({
                          ...p,
                          phone: mascararWhatsappDaConta(
                            e.target.value,
                            p.phone,
                          ),
                        }));
                      }}
                      aria-invalid={whatsappErro !== null}
                      aria-describedby={whatsappErro ? "phone-erro" : undefined}
                      className={CAMPO}
                      placeholder="(00) 00000-0000"
                    />
                    {whatsappErro && (
                      <p
                        id="phone-erro"
                        className="text-xs font-semibold text-red-600 dark:text-red-400"
                      >
                        {whatsappErro}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="cpf" className={ROTULO_CAMPO}>
                      CPF{" "}
                      <span className="font-normal text-muted-foreground">
                        opcional
                      </span>
                    </label>
                    <Input
                      id="cpf"
                      name="cpf"
                      autoComplete="off"
                      inputMode="numeric"
                      value={cpf}
                      disabled={profileLoadState !== "loaded"}
                      onChange={(e) => {
                        const bruto = e.target.value;
                        const { limpo, formatado } = formatarCpf(bruto);
                        const digitos =
                          limpo === "" && bruto !== "" ? null : limpo;
                        rascunhoCpfRef.current =
                          userId &&
                          (digitos !== cpfOriginal ||
                            contaComCpfNoEnvioRef.current === userId)
                            ? { contaId: userId, digitos }
                            : null;
                        setCpf(formatado || bruto);
                        if (cpfErro) setCpfErro(false);
                      }}
                      aria-invalid={cpfErro}
                      aria-describedby={cpfErro ? "cpf-erro" : undefined}
                      className={CAMPO}
                      placeholder="000.000.000-00"
                    />
                    {cpfErro && (
                      <p
                        id="cpf-erro"
                        className="text-xs font-semibold text-red-600 dark:text-red-400"
                      >
                        CPF inválido. Confira os números ou deixe em branco.
                      </p>
                    )}
                  </div>
                </form>

                {/* Linha-link: abre a seção de privacidade (sem rota). */}
                <button
                  ref={linhaPrivacidadeRef}
                  data-conta-privacidade=""
                  type="button"
                  onClick={() => {
                    rolagemAntesRef.current =
                      raizRef.current?.closest("main")?.scrollTop ?? 0;
                    setSecao("privacidade");
                  }}
                  className="flex h-14 w-full items-center justify-between rounded-[14px] border border-solid border-input px-4 text-left text-[15px] font-semibold text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Privacidade e meus dados
                  <ChevronRight
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </motion.section>
            ) : (
              <motion.section
                key="security-tab"
                id="painel-conta-security"
                role="tabpanel"
                aria-labelledby="aba-conta-security"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.15 }}
                className="space-y-5 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:min-w-0 lg:rounded-3xl lg:border lg:border-border lg:p-6"
              >
                <h2 data-conta-titulo-painel="" className="hidden">
                  Alterar senha
                </h2>
                {/* Dica de segurança: atenção em âmbar, sem fundo pintado */}
                <div
                  data-conta-aviso-seguranca=""
                  className="flex items-start gap-3 rounded-[14px] border border-border p-3.5"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  <div className="space-y-0.5">
                    <p className="text-[13px] font-semibold text-foreground">
                      Dica de Segurança
                    </p>
                    <p className="text-[13px] leading-normal text-muted-foreground">
                      Evite reutilizar senhas de outros sites para proteção da
                      conta.
                    </p>
                  </div>
                </div>

                <form
                  id="form-senha"
                  onSubmit={handleChangePassword}
                  action="#"
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <label htmlFor="email" className={ROTULO_CAMPO}>
                      E-mail (login)
                    </label>
                    <div className="relative">
                      <Input
                        id="email"
                        name="email"
                        autoComplete="email"
                        value={user.email ?? ""}
                        disabled
                        className={`${CAMPO} pr-10`}
                      />
                      <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">
                        <Lock className="size-3.5" aria-hidden="true" />
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="new_password" className={ROTULO_CAMPO}>
                      Nova senha
                    </label>
                    <Input
                      id="new_password"
                      name="new_password"
                      type="password"
                      autoComplete="new-password"
                      value={passwordData.newPassword}
                      // Travado durante o envio: o que vale é a senha que JÁ
                      // foi enviada; editar agora seria limpo no fim e o
                      // aviso de sucesso falaria de outra senha.
                      disabled={updatingPassword}
                      onChange={(e) =>
                        setPasswordData((d) => ({
                          ...d,
                          newPassword: e.target.value,
                        }))
                      }
                      className={CAMPO}
                      placeholder="Mínimo 8 caracteres"
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="confirm_password" className={ROTULO_CAMPO}>
                      Confirmar nova senha
                    </label>
                    <Input
                      id="confirm_password"
                      name="confirm_password"
                      type="password"
                      autoComplete="new-password"
                      value={passwordData.confirmPassword}
                      disabled={updatingPassword}
                      onChange={(e) =>
                        setPasswordData((d) => ({
                          ...d,
                          confirmPassword: e.target.value,
                        }))
                      }
                      className={CAMPO}
                      placeholder="Repita a nova senha"
                      required
                    />
                  </div>
                </form>

                {passkeyLigado && user && (
                  <Suspense fallback={null}>
                    <SecaoPasskey />
                  </Suspense>
                )}
              </motion.section>
            )}

            {/* Footer simple info */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.2 }}
              data-perfil-peca="selo-de-seguranca"
              className="text-center lg:col-start-2"
            >
              <div className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1">
                <CheckCircle2
                  className="size-3.5 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Sua conta está protegida
                </span>
              </div>
            </motion.div>

            {/* Botão principal, fixo acima da navegação inferior. Na aba
                Segurança ele é o botão de envio do formulário de senha. */}
            <div className="bottom-docked-navigation sticky z-20 -mx-4 border-t border-border bg-background/95 px-4 pb-2.5 pt-3 backdrop-blur sm:-mx-6 sm:px-6 md:bottom-[104px] lg:bottom-0 lg:col-start-2 lg:mx-0 lg:rounded-3xl lg:border-0">
              {activeTab === "profile" ? (
                <Button
                  type="submit"
                  form="form-perfil"
                  disabled={loading || profileLoadState !== "loaded"}
                  className="flex h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-[15px] font-semibold text-background transition-all hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    "Salvar alterações"
                  )}
                </Button>
              ) : (
                <Button
                  type="submit"
                  form="form-senha"
                  disabled={updatingPassword}
                  className="flex h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-[15px] font-semibold text-background transition-all hover:bg-foreground/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {updatingPassword ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <span>Atualizar Senha</span>
                  )}
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      <Dialog open={isAvatarModalOpen} onOpenChange={setIsAvatarModalOpen}>
        <DialogContent
          data-perfil-desktop="dialogo"
          data-perfil-peca="avatar"
          overlayClassName="z-[130]"
          className="z-[130] max-h-[85dvh] max-w-xs overflow-y-auto overflow-x-hidden rounded-[2.5rem] border border-zinc-100 bg-white p-6 shadow-premium dark:border-border dark:bg-card dark:text-foreground sm:max-w-md dark:[&>button[data-slot=dialog-close]]:text-foreground dark:[&>button[data-slot=dialog-close]]:opacity-100"
        >
          <DialogHeader>
            <DialogTitle className="text-center text-[11px] font-black uppercase tracking-wider text-zinc-900 dark:text-foreground">
              Escolher Avatar ou Foto
            </DialogTitle>
            <DialogDescription className="sr-only">
              Escolha um avatar predefinido ou envie sua própria foto para
              personalizar seu perfil.
            </DialogDescription>
          </DialogHeader>

          {/* Modal Tab Selector */}
          <div className="relative z-10 my-2 flex w-full rounded-xl bg-zinc-100/80 p-1 shadow-inner dark:bg-muted">
            <button
              type="button"
              aria-pressed={modalTab === "avatars"}
              onClick={() => {
                setModalTab("avatars");
                haptic.light();
              }}
              className={`relative min-h-11 flex-1 rounded-lg py-2 text-sm font-bold outline-none transition-all focus-visible:ring-2 focus-visible:ring-zinc-900/50 dark:focus-visible:ring-ring ${
                modalTab === "avatars"
                  ? "text-zinc-900 dark:text-foreground"
                  : "text-zinc-500 hover:text-zinc-900 dark:text-muted-foreground dark:hover:text-foreground"
              }`}
            >
              {modalTab === "avatars" && (
                <motion.div
                  layoutId="modalTabBackground"
                  className="absolute inset-0 rounded-lg border border-zinc-200/40 bg-white shadow-sm dark:border-border dark:bg-card"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
              <span className="relative z-10 flex items-center justify-center gap-1.5">
                <User className="size-3.5" />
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
              className={`relative min-h-11 flex-1 rounded-lg py-2 text-sm font-bold outline-none transition-all focus-visible:ring-2 focus-visible:ring-zinc-900/50 dark:focus-visible:ring-ring ${
                modalTab === "upload"
                  ? "text-zinc-900 dark:text-foreground"
                  : "text-zinc-500 hover:text-zinc-900 dark:text-muted-foreground dark:hover:text-foreground"
              }`}
            >
              {modalTab === "upload" && (
                <motion.div
                  layoutId="modalTabBackground"
                  className="absolute inset-0 rounded-lg border border-zinc-200/40 bg-white shadow-sm dark:border-border dark:bg-card"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
              )}
              <span className="relative z-10 flex items-center justify-center gap-1.5">
                <Camera className="size-3.5" />
                Foto Própria
              </span>
            </button>
          </div>

          <div className="relative space-y-4 py-2">
            {isUpdatingAvatar && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center space-y-2 rounded-[2rem] bg-white/85">
                <Loader2 className="size-6 animate-spin text-zinc-900" />
                <span className="animate-pulse text-[10px] font-black uppercase tracking-wider text-zinc-500 dark:animate-none dark:text-zinc-900">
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
                    <p className="mb-3 text-center text-[9px] font-black uppercase tracking-[0.2em] text-zinc-400 dark:text-muted-foreground">
                      Avatares Prontos
                    </p>
                    <div className="scrollbar-thin grid max-h-[250px] select-none grid-cols-4 gap-3 overflow-y-auto pr-1">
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
                            whileHover={{ scale: 1.08 }}
                            whileTap={{ scale: 0.95 }}
                            aria-pressed={isSelected}
                            disabled={isUpdatingAvatar}
                            onClick={() => handleSelectPredefinedAvatar(avatar)}
                            className={`group relative flex aspect-square cursor-pointer items-center justify-center overflow-hidden rounded-2xl border-2 transition-all duration-300 ${
                              isSelected
                                ? "scale-105 border-zinc-950 shadow-lg"
                                : "border-transparent shadow-sm hover:border-zinc-200/50"
                            }`}
                            style={{
                              background: `linear-gradient(135deg, ${avatar.start}, ${avatar.end})`,
                              boxShadow: isSelected
                                ? `0 0 14px ${avatar.start}66, 0 4px 12px rgba(0,0,0,0.12)`
                                : undefined,
                            }}
                            aria-label={avatar.label}
                            title={avatar.label}
                          >
                            {/* Animated Emoji on Hover */}
                            <motion.span
                              className="select-none text-4xl drop-shadow-sm filter"
                              initial={{ y: 0 }}
                              whileHover={{ y: [0, -6, 0] }}
                              transition={{ duration: 0.4, ease: "easeOut" }}
                            >
                              {avatar.emoji}
                            </motion.span>

                            {/* Selected Checkmark Badge */}
                            {isSelected && (
                              <motion.div
                                initial={{ scale: 0 }}
                                animate={{ scale: 1 }}
                                className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full border border-white bg-emerald-500 shadow-sm"
                              >
                                <Check className="size-2.5 stroke-[3.5] text-white" />
                              </motion.div>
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
                    <p className="mb-3 text-center text-[9px] font-black uppercase tracking-[0.2em] text-zinc-400 dark:text-muted-foreground">
                      Sua Foto de Perfil
                    </p>

                    {profile?.avatar_url &&
                    !profile.avatar_url.includes("data:image/svg+xml") ? (
                      /* High fidelity preview of custom photo */
                      <div className="flex flex-col items-center justify-center space-y-4 py-2">
                        <div className="group relative">
                          <div className="flex size-28 items-center justify-center overflow-hidden rounded-full border-4 border-white bg-zinc-100 shadow-xl">
                            <ImagemComFallback
                              src={profile.avatar_url}
                              alt="Foto customizada"
                              className="size-full object-cover duration-300 animate-in fade-in"
                              fallback={
                                iniciais ? (
                                  <span
                                    aria-hidden="true"
                                    className="text-3xl font-semibold tracking-tight text-zinc-600"
                                  >
                                    {iniciais}
                                  </span>
                                ) : (
                                  <User
                                    aria-hidden="true"
                                    className="size-10 text-zinc-500"
                                  />
                                )
                              }
                            />
                          </div>
                          <div className="absolute -bottom-1 -right-1 flex size-8 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition-colors hover:bg-primary/90">
                            <label
                              htmlFor="account-avatar-upload-icon"
                              className="relative flex size-full cursor-pointer items-center justify-center rounded-full focus-within:ring-2 focus-within:ring-ring"
                            >
                              <input
                                id="account-avatar-upload-icon"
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

                        <p className="text-center text-[10px] font-semibold leading-relaxed text-zinc-600 dark:text-muted-foreground">
                          Esta foto é exibida publicamente na loja.
                          <br />
                          Você pode trocá-la ou removê-la a qualquer momento.
                        </p>

                        <div className="flex w-full flex-col gap-2">
                          <label
                            htmlFor="account-avatar-upload-button"
                            className="relative w-full rounded-xl focus-within:ring-2 focus-within:ring-ring"
                          >
                            <input
                              id="account-avatar-upload-button"
                              name="avatar"
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={handlePhotoUpload}
                              disabled={isUpdatingAvatar}
                            />
                            <span className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-sm transition-all hover:bg-primary/90 active:scale-95">
                              <Camera className="size-3.5" />
                              Escolher Outra Foto
                            </span>
                          </label>
                          <Button
                            variant="outline"
                            onClick={handleRemoveAvatar}
                            disabled={isUpdatingAvatar}
                            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-solid border-red-100 text-sm font-bold text-red-600 transition-colors hover:border-red-200 hover:bg-red-50/50"
                          >
                            <Trash2 className="size-3.5" />
                            Remover Foto
                          </Button>
                        </div>
                      </div>
                    ) : (
                      /* Interactive drag and drop style upload area */
                      <div className="space-y-4">
                        <label
                          htmlFor="avatar_file_input"
                          className="relative block cursor-pointer rounded-[2rem] focus-within:ring-2 focus-within:ring-ring"
                        >
                          <span className="sr-only">Fazer upload de foto</span>
                          <input
                            id="avatar_file_input"
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={handlePhotoUpload}
                            disabled={isUpdatingAvatar}
                          />
                          <motion.div
                            whileHover={{ scale: 1.01, borderColor: "#71717a" }}
                            whileTap={{ scale: 0.99 }}
                            className="flex cursor-pointer flex-col items-center justify-center space-y-3 rounded-[2rem] border-2 border-dashed border-zinc-200 bg-zinc-50/50 p-8 text-center transition-colors hover:border-zinc-300 dark:bg-muted"
                          >
                            <div className="flex size-12 items-center justify-center rounded-2xl border border-zinc-100 bg-white text-zinc-400 shadow-sm">
                              <UploadCloud className="size-6 text-zinc-500" />
                            </div>
                            <div className="space-y-1">
                              <p className="text-xs font-bold text-zinc-700 dark:text-foreground">
                                Enviar foto do dispositivo
                              </p>
                              <p className="px-4 text-[10px] font-semibold leading-normal text-zinc-600 dark:text-muted-foreground">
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
                            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-solid border-red-100 text-sm font-bold text-red-600 transition-colors hover:border-red-200 hover:bg-red-50/50"
                          >
                            <Trash2 className="size-3.5" />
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
          overlayClassName="z-[130]"
          className="z-[130] mx-auto max-h-[85dvh] w-[90%] max-w-sm overflow-y-auto overflow-x-hidden rounded-[2.5rem] border border-zinc-100 bg-white p-6 text-slate-800 shadow-2xl"
        >
          <DialogHeader className="space-y-1.5">
            <DialogTitle className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-slate-800">
              <span className="size-1.5 animate-pulse rounded-full bg-secondary" />
              Capa de Fundo
            </DialogTitle>
            <DialogDescription className="text-[10px] leading-relaxed text-slate-500">
              Personalize a capa do seu perfil com gradientes premium ou uma
              imagem de sua preferência.
            </DialogDescription>
          </DialogHeader>

          {/* Live Preview Banner */}
          <div
            data-perfil-peca="previa-da-capa"
            className="group relative mb-2 mt-3 h-20 w-full overflow-hidden rounded-2xl border border-zinc-100 shadow-inner"
          >
            <ImagemComFallback
              src={profile?.cover_url || CAPA_PADRAO_URL}
              alt="Capa de Perfil"
              className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
              fallback={
                profile?.cover_url && profile.cover_url !== CAPA_PADRAO_URL ? (
                  <img
                    src={CAPA_PADRAO_URL}
                    alt="Capa de Perfil"
                    className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                ) : (
                  <div aria-hidden="true" className="size-full bg-zinc-100" />
                )
              }
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-black/30" />
            <div className="absolute inset-0 flex flex-col justify-between p-2.5">
              <span className="self-start rounded-md border border-white/5 bg-white/5 px-2 py-0.5 text-[8px] font-black uppercase tracking-widest text-white/70 backdrop-blur-md">
                Pré-visualização Real
              </span>
              <div className="mt-auto flex items-center gap-2 self-start">
                <div className="flex size-6 items-center justify-center overflow-hidden rounded-lg border border-white/20 bg-white/10 text-[10px] backdrop-blur-sm">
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
                    <User aria-hidden="true" className="size-3 text-white/85" />
                  )}
                </div>
                <div className="leading-none">
                  <p className="max-w-[120px] truncate text-[9px] font-black text-white">
                    {profileData.name || "Seu Nome"}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Tabs navigation */}
          <div className="my-3.5 flex rounded-2xl border border-zinc-100 bg-zinc-50/50 p-1">
            <button
              type="button"
              aria-pressed={coverModalTab === "presets"}
              onClick={() => {
                setCoverModalTab("presets");
                haptic.light();
              }}
              className={`min-h-11 flex-1 rounded-xl py-2 text-sm font-bold transition-all ${
                coverModalTab === "presets"
                  ? "bg-primary text-primary-foreground shadow-md"
                  : "text-slate-500 hover:text-slate-800"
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
              className={`min-h-11 flex-1 rounded-xl py-2 text-sm font-bold transition-all ${
                coverModalTab === "upload"
                  ? "bg-primary text-primary-foreground shadow-md"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Enviar Foto
            </button>
          </div>

          <div className="flex min-h-[160px] flex-col justify-between">
            {coverModalTab === "presets" ? (
              <div className="scrollbar-thin scrollbar-thumb-zinc-800 scrollbar-track-transparent -mr-1.5 max-h-[220px] overflow-y-auto pr-1.5">
                <div className="grid grid-cols-3 gap-2 pb-1">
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
                        whileHover={{ scale: 1.04 }}
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        key={cover.id}
                        aria-pressed={isSelected || isDefault}
                        onClick={() => handleSelectPredefinedCover(cover)}
                        disabled={isUpdatingCover}
                        className={`group relative flex aspect-[16/10] flex-col justify-end overflow-hidden rounded-xl border-2 p-1.5 transition-all active:scale-95 ${
                          isSelected || isDefault
                            ? "scale-98 border-primary bg-zinc-50/30 shadow-[0_0_12px_rgba(24,24,27,0.3)]"
                            : "border-zinc-100 bg-zinc-50/30 hover:border-zinc-300"
                        }`}
                        title={cover.label}
                      >
                        <img
                          src={svgPreview}
                          alt={cover.label}
                          className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent transition-opacity group-hover:opacity-75" />

                        <span className="relative z-10 w-full truncate text-[7px] font-black uppercase tracking-wider text-white/95">
                          {cover.label}
                        </span>

                        {(isSelected || isDefault) && (
                          <div className="absolute inset-0 flex items-center justify-center bg-secondary/10 backdrop-blur-[0.5px]">
                            <div className="flex size-5 items-center justify-center rounded-full border border-white/25 bg-secondary shadow-lg">
                              <Check className="size-3 text-white" />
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
                  htmlFor="cover_file_input"
                  className="relative w-full rounded-2xl focus-within:ring-2 focus-within:ring-ring"
                >
                  <span className="sr-only">Fazer upload de foto de capa</span>
                  <input
                    id="cover_file_input"
                    type="file"
                    accept="image/*"
                    onChange={handleCoverUpload}
                    disabled={isUpdatingCover}
                    className="sr-only"
                  />
                  <motion.div
                    whileHover={{
                      scale: 1.01,
                    }}
                    whileTap={{ scale: 0.99 }}
                    data-perfil-peca="envio-da-capa"
                    className="flex cursor-pointer flex-col items-center justify-center space-y-3 rounded-2xl border-2 border-dashed border-zinc-100 bg-zinc-50/10 p-6 text-center transition-colors hover:border-primary/25 hover:bg-primary/[0.04]"
                  >
                    <div className="flex size-10 items-center justify-center rounded-xl border border-zinc-100 bg-zinc-50 text-primary-legivel">
                      <UploadCloud className="size-5 text-primary-legivel" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-700">
                        Escolher Imagem do Dispositivo
                      </p>
                      <p className="px-4 text-[10px] font-bold uppercase leading-normal tracking-tight text-zinc-600">
                        Formatos aceitos: JPEG e PNG. A imagem será ajustada
                        para a proporção ideal.
                      </p>
                    </div>
                  </motion.div>
                </label>
              </div>
            )}

            <div className="mt-4 flex gap-2 border-t border-zinc-100 pt-3.5">
              {profile?.cover_url && (
                <motion.div whileTap={{ scale: 0.97 }} className="flex-1">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleRemoveCover}
                    disabled={isUpdatingCover}
                    className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border-zinc-100 bg-transparent text-sm font-bold text-red-500 shadow-none transition-all hover:border-red-500/30 hover:bg-red-500/5"
                  >
                    <Trash2 className="size-3.5" />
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
                  className="flex min-h-11 w-full items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-md transition-all hover:bg-primary/90"
                >
                  {isUpdatingCover ? (
                    <>
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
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
